/**
 * AtithiOps V14.9 — Transactional Payout Outbox & Retry Scheduler (Anti-Delay Payment Engine)
 *
 * Pure, deterministic state machine guaranteeing ZERO dropped or double-sent DBT payouts:
 *   PENDING -> DISPATCHING -> SUCCEEDED (terminal, UTR stored)
 *   PENDING -> DISPATCHING -> RETRY_WAIT (exponential backoff) -> DISPATCHING ...
 *   RETRY_WAIT -> DEAD_LETTER (after maxAttempts, alerts Finance Ops SLA escalation)
 *
 * Invariants:
 *   - Idempotency key prevents duplicate bank/UPI payout dispatch
 *   - Exponential backoff caps at 1 hour (preventing retry storms & delayed settlement)
 *   - SLA breach flag fires whenever an approved payout stays unsettled > 4 hours
 */

export type OutboxStatus = 'PENDING' | 'DISPATCHING' | 'RETRY_WAIT' | 'SUCCEEDED' | 'DEAD_LETTER';
export type DbtPayoutChannel = 'UPI' | 'IMPS' | 'NEFT' | 'BANK_TRANSFER';
export type DbtPayoutMode = 'DBT' | 'DIRECT_BANK';

export const ALLOWED_DBT_CHANNELS: ReadonlySet<DbtPayoutChannel> = new Set<DbtPayoutChannel>([
  'UPI',
  'IMPS',
  'NEFT',
  'BANK_TRANSFER',
]);

export const ALLOWED_DBT_MODES: ReadonlySet<DbtPayoutMode> = new Set<DbtPayoutMode>([
  'DBT',
  'DIRECT_BANK',
]);

export interface PayoutOutboxJob {
  id: string;
  tenantId: string;
  idempotencyKey: string;
  amountPaise: number;
  /** Permanent ₹0 worker fee invariant: worker-side fee deduction is strictly prohibited. */
  workerFeePaise: 0;
  channel: DbtPayoutChannel;
  /** Direct-bank DBT settlement mode (worker wallets are strictly prohibited). */
  mode?: DbtPayoutMode;
  status: OutboxStatus;
  attempts: number;
  maxAttempts: number;
  createdAtMs: number;
  nextAttemptAtMs: number;
  /** Recorded on first dispatch claim for end-to-end latency auditing. */
  firstDispatchedAtMs?: number;
  /** Recorded when job is claimed for dispatch so settledAtMs/failureAtMs can never be backdated before dispatch. */
  lastDispatchedAtMs?: number;
  /** Monotonic watermark of the latest state transition timestamp. */
  lastEventAtMs?: number;
  /** Permanently latched when any transition occurs past the 4-hour SLA window. */
  slaBreachedAtMs?: number;
  /** Recorded when job transitions to SUCCEEDED so historical SLA breaches are preserved forever. */
  settledAtMs?: number;
  providerUtr?: string;
  lastError?: string;
}

export const PAYOUT_SLA_BREACH_MS = 4 * 60 * 60 * 1000; // 4 hours
const BASE_BACKOFF_MS = 30_000; // 30s
const MAX_BACKOFF_MS = 60 * 60 * 1000; // 1h

function assertValidTimestampMs(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${label} must be a non-negative safe integer timestamp (ms)`);
  }
  return value;
}

export function computeNextBackoffMs(attemptNumber: number): number {
  if (typeof attemptNumber !== 'number' || !Number.isFinite(attemptNumber)) {
    throw new RangeError('attemptNumber must be a finite number');
  }
  const exp = Math.max(0, Math.min(20, Math.floor(attemptNumber) - 1));
  return Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** exp);
}

function assertPositiveSafePaise(amountPaise: unknown): number {
  if (typeof amountPaise !== 'number' || !Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
    throw new RangeError('amountPaise must be a positive safe integer');
  }
  return amountPaise;
}

function assertZeroWorkerFeeValue(workerFeePaise: unknown): 0 {
  if (
    typeof workerFeePaise !== 'number' ||
    !Number.isSafeInteger(workerFeePaise) ||
    workerFeePaise !== 0
  ) {
    throw new RangeError(
      `ZERO_WORKER_FEE_INVARIANT_VIOLATED: workerFeePaise must be 0, received ${String(workerFeePaise)}`
    );
  }
  return 0;
}

function assertAllowedDbtChannel(channel: unknown): DbtPayoutChannel {
  if (typeof channel !== 'string' || !ALLOWED_DBT_CHANNELS.has(channel as DbtPayoutChannel)) {
    const normalized = String(channel).toUpperCase();
    if (normalized.includes('WALLET')) {
      throw new RangeError(
        `WORKER_WALLET_PROHIBITED: payout channel '${String(channel)}' is forbidden; direct-bank DBT only (UPI, IMPS, NEFT, BANK_TRANSFER)`
      );
    }
    throw new RangeError(
      `Unsupported payout channel '${String(channel)}' (allowed: UPI, IMPS, NEFT, BANK_TRANSFER)`
    );
  }
  return channel as DbtPayoutChannel;
}

function assertAllowedDbtMode(mode: unknown): DbtPayoutMode {
  if (mode === undefined) {
    return 'DBT';
  }
  if (typeof mode !== 'string' || !ALLOWED_DBT_MODES.has(mode as DbtPayoutMode)) {
    const normalized = String(mode).toUpperCase();
    if (normalized.includes('WALLET')) {
      throw new RangeError(
        `WORKER_WALLET_PROHIBITED: payout mode '${String(mode)}' is forbidden; direct-bank DBT only (DBT, DIRECT_BANK)`
      );
    }
    throw new RangeError(
      `Unsupported payout mode '${String(mode)}' (allowed: DBT, DIRECT_BANK)`
    );
  }
  return mode as DbtPayoutMode;
}

function assertJobDbtAndZeroFeeInvariants(job: PayoutOutboxJob): void {
  assertPositiveSafePaise(job.amountPaise);
  if (job.workerFeePaise !== undefined) {
    assertZeroWorkerFeeValue(job.workerFeePaise);
  }
  assertAllowedDbtChannel(job.channel);
  if (job.mode !== undefined) {
    assertAllowedDbtMode(job.mode);
  }
}

export function createOutboxJob(params: {
  id: string;
  tenantId: string;
  idempotencyKey: string;
  amountPaise: number;
  workerFeePaise?: 0;
  channel: DbtPayoutChannel;
  mode?: DbtPayoutMode;
  nowMs: number;
  maxAttempts?: number;
}): PayoutOutboxJob {
  const amountPaise = assertPositiveSafePaise(params.amountPaise);
  const workerFeePaise =
    params.workerFeePaise === undefined ? 0 : assertZeroWorkerFeeValue(params.workerFeePaise);
  const channel = assertAllowedDbtChannel(params.channel);
  const mode = assertAllowedDbtMode(params.mode);
  const nowMs = assertValidTimestampMs(params.nowMs, 'nowMs');
  if (
    typeof params.id !== 'string' ||
    !params.id.trim() ||
    typeof params.idempotencyKey !== 'string' ||
    !params.idempotencyKey.trim() ||
    typeof params.tenantId !== 'string' ||
    !params.tenantId.trim()
  ) {
    throw new RangeError('id, tenantId, and idempotencyKey are required');
  }
  const maxAttempts = params.maxAttempts ?? 5;
  if (typeof maxAttempts !== 'number' || !Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 12) {
    throw new RangeError('maxAttempts must be an integer between 1 and 12');
  }
  return {
    id: params.id.trim(),
    tenantId: params.tenantId.trim(),
    idempotencyKey: params.idempotencyKey.trim(),
    amountPaise,
    workerFeePaise,
    channel,
    mode,
    status: 'PENDING',
    attempts: 0,
    maxAttempts,
    createdAtMs: nowMs,
    nextAttemptAtMs: nowMs,
    lastEventAtMs: nowMs,
  };
}

function computeMonotonicMinMs(job: PayoutOutboxJob): number {
  const created = assertValidTimestampMs(job.createdAtMs, 'job.createdAtMs');
  const lastDispatched =
    job.lastDispatchedAtMs !== undefined ? assertValidTimestampMs(job.lastDispatchedAtMs, 'job.lastDispatchedAtMs') : created;
  const lastEvent =
    job.lastEventAtMs !== undefined ? assertValidTimestampMs(job.lastEventAtMs, 'job.lastEventAtMs') : created;
  return Math.max(created, lastDispatched, lastEvent);
}

function latchSlaBreachMs(job: PayoutOutboxJob, eventAtMs: number): number | undefined {
  if (job.slaBreachedAtMs !== undefined) {
    return assertValidTimestampMs(job.slaBreachedAtMs, 'job.slaBreachedAtMs');
  }
  return eventAtMs - job.createdAtMs > PAYOUT_SLA_BREACH_MS ? eventAtMs : undefined;
}

export function claimOutboxJobForDispatch(job: PayoutOutboxJob, nowMs: number): { ok: boolean; job: PayoutOutboxJob; reason?: string } {
  assertJobDbtAndZeroFeeInvariants(job);
  const validNow = assertValidTimestampMs(nowMs, 'nowMs');
  assertValidTimestampMs(job.nextAttemptAtMs, 'job.nextAttemptAtMs');
  const minTs = computeMonotonicMinMs(job);
  if (validNow < minTs) {
    throw new RangeError('nowMs cannot precede job.lastEventAtMs (monotonic timestamp invariant)');
  }
  if (job.status !== 'PENDING' && job.status !== 'RETRY_WAIT') {
    return { ok: false, job, reason: `Cannot dispatch job in terminal/active status '${job.status}'.` };
  }
  if (validNow < job.nextAttemptAtMs) {
    return { ok: false, job, reason: 'Backoff window has not elapsed yet.' };
  }
  return {
    ok: true,
    job: {
      ...job,
      workerFeePaise: 0,
      status: 'DISPATCHING',
      attempts: job.attempts + 1,
      firstDispatchedAtMs: job.firstDispatchedAtMs ?? validNow,
      lastDispatchedAtMs: validNow,
      lastEventAtMs: validNow,
      slaBreachedAtMs: latchSlaBreachMs(job, validNow),
    },
  };
}

const UNICODE_WHITESPACE_REGEX =
  /[\s\u000B\u0085\u00A0\u00AD\u034F\u061C\u115F\u1160\u180E\u2007-\u200F\u2028-\u202F\u205F\u2060\u2061-\u2069\u3000\u3164\uFE0F\uFEFF]+/g;
const ASCII_CONTROL_REGEX = /[\u0000-\u001F\u007F]/;
const NEL_WHITESPACE_REGEX = /\u0085/;
const UNPAIRED_SURROGATE_REGEX = /(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])/;
const STRICT_BANK_UTR_REGEX = /^(?=.*[A-Za-z0-9])[A-Za-z0-9\-_]{6,}$/;

function stripUtrWhitespace(utr: string): string {
  if (typeof utr !== 'string') return '';
  return utr.replace(UNICODE_WHITESPACE_REGEX, '');
}

/** Shared V14.20 UTR normalizer aligned 1:1 with PostgreSQL uq_payout_outbox_norm_utr. */
export function normalizeBankUtr(utr: string): string {
  return stripUtrWhitespace(utr).toUpperCase();
}

/**
 * Validates raw UTR before case-folding so expanding characters like 'ßßß' (3 cp -> 6 after .toUpperCase())
 * cannot bypass the PostgreSQL char_length >= 6 invariant, rejects NUL/ASCII controls, U+0085, and
 * unpaired UTF-16 surrogates, and requires strict ASCII bank UTR characters (/^(?=.*[A-Za-z0-9])[A-Za-z0-9\-_]{6,}$/).
 */
function validateBankUtr(rawUtr: unknown): { ok: boolean; normalized: string; reason?: string } {
  if (typeof rawUtr !== 'string') {
    return { ok: false, normalized: '', reason: 'missing bank UTR' };
  }
  if (ASCII_CONTROL_REGEX.test(rawUtr)) {
    return { ok: false, normalized: '', reason: 'bank UTR must not contain NUL or ASCII control characters' };
  }
  if (NEL_WHITESPACE_REGEX.test(rawUtr)) {
    return { ok: false, normalized: '', reason: 'bank UTR must not contain U+0085 (NEL) control/whitespace character' };
  }
  if (UNPAIRED_SURROGATE_REGEX.test(rawUtr)) {
    return { ok: false, normalized: '', reason: 'bank UTR must not contain unpaired UTF-16 surrogates' };
  }
  const stripped = stripUtrWhitespace(rawUtr);
  if (!stripped) {
    return { ok: false, normalized: '', reason: 'missing bank UTR' };
  }
  if (Array.from(stripped).length < 6) {
    return { ok: false, normalized: '', reason: 'bank UTR must contain at least 6 non-whitespace code points' };
  }
  if (!STRICT_BANK_UTR_REGEX.test(stripped)) {
    return {
      ok: false,
      normalized: '',
      reason: 'bank UTR must contain at least one ASCII alphanumeric character and only [A-Za-z0-9_-]',
    };
  }
  return { ok: true, normalized: stripped.toUpperCase() };
}

export function recordOutboxSuccess(
  job: PayoutOutboxJob,
  providerUtr: string,
  settledAtMs: number
): PayoutOutboxJob {
  assertJobDbtAndZeroFeeInvariants(job);
  if (job.status !== 'DISPATCHING') {
    throw new Error(`Cannot mark job SUCCEEDED from status '${job.status}'`);
  }
  if (typeof providerUtr !== 'string') {
    throw new RangeError('providerUtr is required when marking payout SUCCEEDED');
  }
  const utrCheck = validateBankUtr(providerUtr);
  if (!utrCheck.ok) {
    throw new RangeError(`Invalid providerUtr when marking payout SUCCEEDED: ${utrCheck.reason}`);
  }
  const minSettledAtMs = computeMonotonicMinMs(job);
  const validSettledAtMs = assertValidTimestampMs(settledAtMs, 'settledAtMs');
  if (validSettledAtMs < minSettledAtMs) {
    throw new RangeError('settledAtMs cannot precede job.lastDispatchedAtMs / job.lastEventAtMs / job.createdAtMs');
  }
  return {
    ...job,
    workerFeePaise: 0,
    status: 'SUCCEEDED',
    providerUtr: providerUtr.trim(),
    settledAtMs: validSettledAtMs,
    lastEventAtMs: validSettledAtMs,
    slaBreachedAtMs: latchSlaBreachMs(job, validSettledAtMs),
    lastError: undefined,
  };
}

export function recordOutboxFailure(job: PayoutOutboxJob, errorMessage: string, nowMs: number): PayoutOutboxJob {
  assertJobDbtAndZeroFeeInvariants(job);
  const validNow = assertValidTimestampMs(nowMs, 'nowMs');
  const minTs = computeMonotonicMinMs(job);
  if (validNow < minTs) {
    throw new RangeError('nowMs cannot precede job.lastDispatchedAtMs / job.lastEventAtMs / job.createdAtMs');
  }
  if (job.status !== 'DISPATCHING') {
    throw new Error(`Cannot mark job failed from status '${job.status}'`);
  }
  const slaBreachedAtMs = latchSlaBreachMs(job, validNow);
  if (job.attempts >= job.maxAttempts) {
    return {
      ...job,
      workerFeePaise: 0,
      status: 'DEAD_LETTER',
      lastEventAtMs: validNow,
      slaBreachedAtMs,
      lastError: errorMessage,
    };
  }
  const backoff = computeNextBackoffMs(job.attempts);
  if (!Number.isSafeInteger(validNow + backoff)) {
    throw new RangeError('nextAttemptAtMs overflow');
  }
  return {
    ...job,
    workerFeePaise: 0,
    status: 'RETRY_WAIT',
    nextAttemptAtMs: validNow + backoff,
    lastEventAtMs: validNow,
    slaBreachedAtMs,
    lastError: errorMessage,
  };
}

/**
 * Checks whether a payout breached the 4-hour SLA.
 * Once slaBreachedAtMs is latched on any transition, returns true forever.
 */
export function isPayoutSlaBreached(job: PayoutOutboxJob, nowMs: number): boolean {
  const validNow = assertValidTimestampMs(nowMs, 'nowMs');
  const validCreated = assertValidTimestampMs(job.createdAtMs, 'job.createdAtMs');
  if (job.slaBreachedAtMs !== undefined) {
    assertValidTimestampMs(job.slaBreachedAtMs, 'job.slaBreachedAtMs');
    return true;
  }
  if (job.status === 'SUCCEEDED') {
    if (job.settledAtMs === undefined) {
      // Fail-closed: SUCCEEDED without settledAtMs cannot erase SLA breach visibility
      return true;
    }
    const validSettled = assertValidTimestampMs(job.settledAtMs, 'job.settledAtMs');
    return validSettled - validCreated > PAYOUT_SLA_BREACH_MS;
  }
  return validNow - validCreated > PAYOUT_SLA_BREACH_MS;
}

/** Daily bank/settlement reconciliation matcher — flags ₹0.01 drift, duplicate UTRs, duplicate keys, and invalid rows! */
export function reconcileSettlementBatch(
  ledgerEntries: Array<{ idempotencyKey: string; amountPaise: number }>,
  bankSettlements: Array<{ idempotencyKey: string; amountPaise: number; utr: string }>
): {
  balanced: boolean;
  missingInBank: string[];
  missingInLedger: string[];
  duplicateUtrs: string[];
  duplicateLedgerKeys: string[];
  duplicateBankKeys: string[];
  invalidEntries: string[];
  amountMismatches: Array<{ idempotencyKey: string; ledgerPaise: number; bankPaise: number; diffPaise: number }>;
} {
  const ledgerMap = new Map<string, number>();
  const bankMap = new Map<string, number>();
  const seenUtrs = new Set<string>();
  const duplicateUtrs: string[] = [];
  const duplicateLedgerKeys: string[] = [];
  const duplicateBankKeys: string[] = [];
  const invalidEntries: string[] = [];

  for (let i = 0; i < ledgerEntries.length; i++) {
    const l = ledgerEntries[i];
    const key = typeof l?.idempotencyKey === 'string' ? l.idempotencyKey.trim() : '';
    if (!key) {
      invalidEntries.push(`ledger[${i}]: missing idempotencyKey`);
      continue;
    }
    if (!Number.isSafeInteger(l.amountPaise) || l.amountPaise <= 0) {
      invalidEntries.push(`ledger[${i}](${key}): amountPaise must be a positive safe integer`);
      continue;
    }
    if (ledgerMap.has(key)) {
      duplicateLedgerKeys.push(key);
      continue;
    }
    ledgerMap.set(key, l.amountPaise);
  }

  for (let i = 0; i < bankSettlements.length; i++) {
    const b = bankSettlements[i];
    const key = typeof b?.idempotencyKey === 'string' ? b.idempotencyKey.trim() : '';
    const utrCheck = validateBankUtr(b?.utr);
    if (!key) {
      invalidEntries.push(`bank[${i}]: missing idempotencyKey`);
      continue;
    }
    if (!utrCheck.ok) {
      invalidEntries.push(`bank[${i}](${key}): ${utrCheck.reason}`);
      continue;
    }
    const utr = utrCheck.normalized;
    if (!Number.isSafeInteger(b.amountPaise) || b.amountPaise <= 0) {
      invalidEntries.push(`bank[${i}](${key}): amountPaise must be a positive safe integer`);
      continue;
    }
    if (seenUtrs.has(utr)) {
      duplicateUtrs.push(utr);
    } else {
      seenUtrs.add(utr);
    }
    if (bankMap.has(key)) {
      duplicateBankKeys.push(key);
      continue;
    }
    bankMap.set(key, b.amountPaise);
  }

  const missingInBank: string[] = [];
  const missingInLedger: string[] = [];
  const amountMismatches: Array<{ idempotencyKey: string; ledgerPaise: number; bankPaise: number; diffPaise: number }> = [];

  for (const [k, lAmt] of ledgerMap) {
    if (!bankMap.has(k)) {
      missingInBank.push(k);
    } else {
      const bAmt = bankMap.get(k)!;
      if (lAmt !== bAmt) {
        amountMismatches.push({ idempotencyKey: k, ledgerPaise: lAmt, bankPaise: bAmt, diffPaise: lAmt - bAmt });
      }
    }
  }
  for (const k of bankMap.keys()) {
    if (!ledgerMap.has(k)) missingInLedger.push(k);
  }

  return {
    balanced:
      missingInBank.length === 0 &&
      missingInLedger.length === 0 &&
      duplicateUtrs.length === 0 &&
      duplicateLedgerKeys.length === 0 &&
      duplicateBankKeys.length === 0 &&
      invalidEntries.length === 0 &&
      amountMismatches.length === 0,
    missingInBank,
    missingInLedger,
    duplicateUtrs,
    duplicateLedgerKeys,
    duplicateBankKeys,
    invalidEntries,
    amountMismatches,
  };
}
