/**
 * AtithiOps V4 — Zero-Dependency DBT/UTR Payout Reconciliation Anomaly & Alert Engine
 *
 * Security & Financial Invariants:
 *   1. Strictly INR `BigInt` paise ONLY — zero float math.
 *   2. Zero external imports outside `node:*`.
 *   3. Uses `Map` / `Set` / `Object.hasOwn` ONLY — NEVER `key in obj`.
 *   4. Strict UTC ISO-8601 timestamp parser via `Date.UTC` — zero lenient date coercion.
 *   5. Strictly 4 roles (`ADMIN`, `BUYER`, `AGENCY`, `WORKER`) — zero legacy roles.
 *   6. Masks all bank account numbers, IFSC codes, and PAN literals to last 4 chars ONLY.
 *   7. Detects `WORKER_FEE_NONZERO` (P0), `DUPLICATE_UTR` (P0), `AMOUNT_MISMATCH` (P0),
 *      `BANK_BOUNCE_CAP_REACHED` (P1), `STUCK_INITIATED_GT_4H` (P1), `ORPHAN_WEBHOOK_EVENT` (P2),
 *      sorted by severity with deterministic SHA-256 dedupe fingerprints.
 */

import crypto from 'node:crypto';

export const PAYOUT_ALERT_SCHEMA_VERSION = '1' as const;
export const PAYOUT_ALERT_DOMAIN_TAG = 'ATITHIOPS_V4_PAYOUT_ALERTS_V1' as const;

export const ALLOWED_ROLES = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'] as const;
export type PlatformRole = (typeof ALLOWED_ROLES)[number];

export type AlertSeverity = 'P0' | 'P1' | 'P2';
export type PayoutAlertRuleCode =
  | 'WORKER_FEE_NONZERO'
  | 'DUPLICATE_UTR'
  | 'AMOUNT_MISMATCH'
  | 'BANK_BOUNCE_CAP_REACHED'
  | 'STUCK_INITIATED_GT_4H'
  | 'ORPHAN_WEBHOOK_EVENT';

export type PayoutStatus = 'INITIATED' | 'PROCESSING' | 'SETTLED' | 'FAILED' | 'BOUNCED';
export type WebhookEventStatus = 'PROCESSING' | 'SETTLED' | 'FAILED' | 'BOUNCED';

export const STUCK_INITIATED_THRESHOLD_MS = 4 * 3_600_000; // 4 hours
export const DEFAULT_BANK_BOUNCE_CAP = 3 as const;

const SEVERITY_BY_RULE: ReadonlyMap<PayoutAlertRuleCode, AlertSeverity> = new Map([
  ['WORKER_FEE_NONZERO', 'P0'],
  ['DUPLICATE_UTR', 'P0'],
  ['AMOUNT_MISMATCH', 'P0'],
  ['BANK_BOUNCE_CAP_REACHED', 'P1'],
  ['STUCK_INITIATED_GT_4H', 'P1'],
  ['ORPHAN_WEBHOOK_EVENT', 'P2'],
]);

const SEVERITY_RANK: ReadonlyMap<AlertSeverity, number> = new Map([
  ['P0', 0],
  ['P1', 1],
  ['P2', 2],
]);

const VALID_ROLES_SET = new Set<string>(ALLOWED_ROLES);
const VALID_PAYOUT_STATUS_SET = new Set<string>(['INITIATED', 'PROCESSING', 'SETTLED', 'FAILED', 'BOUNCED']);
const VALID_WEBHOOK_STATUS_SET = new Set<string>(['PROCESSING', 'SETTLED', 'FAILED', 'BOUNCED']);

const UTC_ISO_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/;
const CONTROL_CHARS_RE = /[\r\n\0\x00-\x1f\x7f]/;
const RAW_PAN_RE = /\b[A-Z]{5}[0-9]{4}[A-Z]\b/g;
const RAW_IFSC_RE = /\b[A-Z]{4}0[A-Z0-9]{6}\b/g;
const RAW_BANK_RE = /\b\d{9,18}\b/g;

export class PayoutAlertGuardError extends Error {
  readonly code: 'MALFORMED_INPUT' | 'UNAUTHORIZED_ROLE' | 'INVALID_TIMESTAMP' | 'INVALID_MONEY_AMOUNT';

  constructor(
    code: 'MALFORMED_INPUT' | 'UNAUTHORIZED_ROLE' | 'INVALID_TIMESTAMP' | 'INVALID_MONEY_AMOUNT',
    message: string,
  ) {
    super(message);
    this.name = 'PayoutAlertGuardError';
    this.code = code;
  }
}

export interface PayoutLedgerRecord {
  readonly payoutId: string;
  readonly tenantId: string;
  readonly payeeRole: string;
  readonly status: PayoutStatus;
  readonly initiatedAtUtcIso: string;
  readonly expectedNetPaise: bigint;
  readonly workerFeeOrDeductionPaise: bigint;
  readonly settledAmountPaise?: bigint | null;
  readonly utrReference?: string | null;
  readonly bounceRetryCount: number;
  readonly maxBounceRetries?: number;
  readonly bankAccountNumber?: string | null;
  readonly ifscCode?: string | null;
  readonly payeePan?: string | null;
}

export interface BankWebhookEvent {
  readonly webhookEventId: string;
  readonly payoutId: string;
  readonly eventStatus: WebhookEventStatus;
  readonly receivedAtUtcIso: string;
  readonly reportedAmountPaise?: bigint | null;
  readonly utrReference?: string | null;
}

export interface EvaluatePayoutAlertsInput {
  readonly asOfUtcIso: string;
  readonly payouts: readonly PayoutLedgerRecord[];
  readonly webhooks: readonly BankWebhookEvent[];
}

export interface ReconciliationAlert {
  readonly ruleCode: PayoutAlertRuleCode;
  readonly severity: AlertSeverity;
  readonly tenantId: string;
  readonly targetId: string;
  readonly maskedIdentifiers: {
    readonly accountLast4: string | null;
    readonly ifscLast4: string | null;
    readonly panLast4: string | null;
    readonly utrLast4: string | null;
  };
  readonly message: string;
  readonly fingerprintSha256: string;
}

export interface PayoutReconciliationAlertReport {
  readonly schemaVersion: typeof PAYOUT_ALERT_SCHEMA_VERSION;
  readonly domainTag: typeof PAYOUT_ALERT_DOMAIN_TAG;
  readonly asOfUtcIso: string;
  readonly cleanReconciled: boolean;
  readonly totalPayoutsScanned: number;
  readonly totalWebhooksScanned: number;
  readonly alertCounts: {
    readonly P0: number;
    readonly P1: number;
    readonly P2: number;
    readonly total: number;
  };
  readonly alerts: readonly ReconciliationAlert[];
  readonly reportDigestSha256: string;
}

/**
 * Masks any sensitive identifier (bank account, IFSC, PAN, UTR) to last 4 chars ONLY.
 */
export function maskLastFour(raw: string | null | undefined): string | null {
  if (raw === undefined || raw === null) return null;
  const cleaned = String(raw).replace(CONTROL_CHARS_RE, '').trim().toUpperCase();
  if (cleaned.length === 0) return null;
  if (cleaned.length <= 4) return '****';
  return `${'*'.repeat(Math.min(8, cleaned.length - 4))}${cleaned.slice(-4)}`;
}

function scrubAlertMessage(raw: string): string {
  return raw
    .replace(RAW_IFSC_RE, (m) => maskLastFour(m) ?? '****')
    .replace(RAW_PAN_RE, (m) => maskLastFour(m) ?? '****')
    .replace(RAW_BANK_RE, (m) => maskLastFour(m) ?? '****');
}

function daysInMonthUtc(year: number, month1To12: number): number {
  return new Date(Date.UTC(year, month1To12, 0)).getUTCDate();
}

/**
 * Strict UTC ISO-8601 timestamp parser via `Date.UTC` calendar validation.
 */
export function parseStrictUtcIsoMs(iso: unknown, field: string): { iso: string; ms: number } {
  if (typeof iso !== 'string' || CONTROL_CHARS_RE.test(iso)) {
    throw new PayoutAlertGuardError('INVALID_TIMESTAMP', `${field} must be a strict UTC ISO-8601 string.`);
  }
  const match = UTC_ISO_RE.exec(iso);
  if (!match) {
    throw new PayoutAlertGuardError(
      'INVALID_TIMESTAMP',
      `${field} must strictly match YYYY-MM-DDTHH:mm:ss(.sss)?Z.`,
    );
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const millis = match[7] ? Number(match[7].padEnd(3, '0')) : 0;

  if (month < 1 || month > 12 || day < 1 || day > daysInMonthUtc(year, month)) {
    throw new PayoutAlertGuardError('INVALID_TIMESTAMP', `${field} contains invalid calendar date.`);
  }
  if (hour > 23 || minute > 59 || second > 59) {
    throw new PayoutAlertGuardError('INVALID_TIMESTAMP', `${field} contains invalid clock time.`);
  }

  const ms = Date.UTC(year, month - 1, day, hour, minute, second, millis);
  return { iso: new Date(ms).toISOString(), ms };
}

function assertSafeNonEmptyId(value: unknown, field: string): string {
  if (typeof value !== 'string' || CONTROL_CHARS_RE.test(value)) {
    throw new PayoutAlertGuardError('MALFORMED_INPUT', `${field} must be a safe string without control chars.`);
  }
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 128) {
    throw new PayoutAlertGuardError('MALFORMED_INPUT', `${field} length must be 1..128 characters.`);
  }
  return trimmed;
}

function assertNonNegativeBigInt(value: unknown, field: string): bigint {
  if (typeof value !== 'bigint' || value < 0n) {
    throw new PayoutAlertGuardError('INVALID_MONEY_AMOUNT', `${field} must be a non-negative BigInt paise amount.`);
  }
  return value;
}

function computeFingerprintSha256(parts: readonly string[]): string {
  const hash = crypto.createHash('sha256');
  hash.update(PAYOUT_ALERT_DOMAIN_TAG, 'utf8');
  for (const part of parts) {
    hash.update('\0', 'utf8');
    hash.update(part, 'utf8');
  }
  return hash.digest('hex');
}

function canonicalSort(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    return typeof value === 'bigint' ? value.toString(10) : value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalSort(item));
  }
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    if (!Object.hasOwn(value as object, key)) continue;
    const item = (value as Record<string, unknown>)[key];
    if (item !== undefined) {
      out[key] = canonicalSort(item);
    }
  }
  return out;
}

/**
 * Evaluates all DBT/UTR payouts and webhook events for P0/P1/P2 anomalies with
 * Map/Set prototype-safety, strict UTC timestamps, BigInt paise parity, and
 * last-4 masked identifiers.
 */
export function evaluatePayoutReconciliationAlerts(
  input: EvaluatePayoutAlertsInput,
): PayoutReconciliationAlertReport {
  if (!input || typeof input !== 'object') {
    throw new PayoutAlertGuardError('MALFORMED_INPUT', 'Evaluation input payload is required.');
  }
  if (!Array.isArray(input.payouts) || !Array.isArray(input.webhooks)) {
    throw new PayoutAlertGuardError('MALFORMED_INPUT', 'payouts and webhooks must be arrays.');
  }

  const asOf = parseStrictUtcIsoMs(input.asOfUtcIso, 'asOfUtcIso');

  const payoutById = new Map<string, PayoutLedgerRecord>();
  const utrToPayoutIds = new Map<string, Set<string>>();
  const dedupedAlerts = new Map<string, ReconciliationAlert>();

  const registerAlert = (
    ruleCode: PayoutAlertRuleCode,
    tenantId: string,
    targetId: string,
    dedupeKeyParts: readonly string[],
    rawMessage: string,
    maskedIdentifiers: ReconciliationAlert['maskedIdentifiers'],
  ): void => {
    const severity = SEVERITY_BY_RULE.get(ruleCode) ?? 'P0';
    const fingerprintSha256 = computeFingerprintSha256([ruleCode, tenantId, targetId, ...dedupeKeyParts]);
    if (!dedupedAlerts.has(fingerprintSha256)) {
      dedupedAlerts.set(fingerprintSha256, {
        ruleCode,
        severity,
        tenantId,
        targetId,
        maskedIdentifiers,
        message: scrubAlertMessage(rawMessage),
        fingerprintSha256,
      });
    }
  };

  for (const p of input.payouts) {
    if (!p || typeof p !== 'object') {
      throw new PayoutAlertGuardError('MALFORMED_INPUT', 'Malformed payout record.');
    }
    const payoutId = assertSafeNonEmptyId(p.payoutId, 'payout.payoutId');
    const tenantId = assertSafeNonEmptyId(p.tenantId, 'payout.tenantId');
    if (!VALID_ROLES_SET.has(p.payeeRole)) {
      throw new PayoutAlertGuardError(
        'UNAUTHORIZED_ROLE',
        'Unsupported payeeRole; only ADMIN, BUYER, AGENCY, WORKER allowed.',
      );
    }
    if (!VALID_PAYOUT_STATUS_SET.has(p.status)) {
      throw new PayoutAlertGuardError('MALFORMED_INPUT', 'Unsupported payout status.');
    }

    const initiated = parseStrictUtcIsoMs(p.initiatedAtUtcIso, `payout(${payoutId}).initiatedAtUtcIso`);
    const expectedNetPaise = assertNonNegativeBigInt(p.expectedNetPaise, 'expectedNetPaise');
    const workerFeeOrDeductionPaise = assertNonNegativeBigInt(
      p.workerFeeOrDeductionPaise,
      'workerFeeOrDeductionPaise',
    );
    const settledAmountPaise =
      p.settledAmountPaise === undefined || p.settledAmountPaise === null
        ? null
        : assertNonNegativeBigInt(p.settledAmountPaise, 'settledAmountPaise');

    if (!Number.isSafeInteger(p.bounceRetryCount) || p.bounceRetryCount < 0) {
      throw new PayoutAlertGuardError('MALFORMED_INPUT', 'bounceRetryCount must be a non-negative integer.');
    }
    const bounceCap = p.maxBounceRetries ?? DEFAULT_BANK_BOUNCE_CAP;
    if (!Number.isSafeInteger(bounceCap) || bounceCap < 1) {
      throw new PayoutAlertGuardError('MALFORMED_INPUT', 'maxBounceRetries must be >= 1.');
    }

    // A duplicate payoutId would silently overwrite the earlier record, so webhooks could be
    // reconciled against the wrong ledger row. Fail closed instead.
    if (payoutById.has(payoutId)) {
      throw new PayoutAlertGuardError('MALFORMED_INPUT', 'Duplicate payoutId in payout ledger.');
    }
    payoutById.set(payoutId, p);

    const utrClean =
      typeof p.utrReference === 'string' && p.utrReference.trim().length > 0
        ? p.utrReference.trim().toUpperCase()
        : null;
    if (utrClean) {
      let setForUtr = utrToPayoutIds.get(utrClean);
      if (!setForUtr) {
        setForUtr = new Set<string>();
        utrToPayoutIds.set(utrClean, setForUtr);
      }
      setForUtr.add(payoutId);
    }

    const masked: ReconciliationAlert['maskedIdentifiers'] = {
      accountLast4: maskLastFour(p.bankAccountNumber),
      ifscLast4: maskLastFour(p.ifscCode),
      panLast4: maskLastFour(p.payeePan),
      utrLast4: maskLastFour(utrClean),
    };

    // Rule 1: WORKER_FEE_NONZERO (P0)
    if (p.payeeRole === 'WORKER' && workerFeeOrDeductionPaise > 0n) {
      registerAlert(
        'WORKER_FEE_NONZERO',
        tenantId,
        payoutId,
        [workerFeeOrDeductionPaise.toString(10)],
        `P0 violation: non-zero fee/deduction (${workerFeeOrDeductionPaise.toString(10)} paise) on WORKER payout ${payoutId} acct ${masked.accountLast4 ?? '****'}.`,
        masked,
      );
    }

    // Rule 2: AMOUNT_MISMATCH vs settledAmountPaise (P0)
    if (settledAmountPaise !== null && settledAmountPaise !== expectedNetPaise) {
      const delta =
        settledAmountPaise > expectedNetPaise
          ? settledAmountPaise - expectedNetPaise
          : expectedNetPaise - settledAmountPaise;
      registerAlert(
        'AMOUNT_MISMATCH',
        tenantId,
        payoutId,
        ['LEDGER', expectedNetPaise.toString(10), settledAmountPaise.toString(10)],
        `P0 amount mismatch on payout ${payoutId}: expected ${expectedNetPaise.toString(10)} paise vs settled ${settledAmountPaise.toString(10)} paise (delta=${delta.toString(10)}).`,
        masked,
      );
    }

    // Rule 3: BANK_BOUNCE_CAP_REACHED (P1)
    if (p.bounceRetryCount >= bounceCap) {
      registerAlert(
        'BANK_BOUNCE_CAP_REACHED',
        tenantId,
        payoutId,
        [String(p.bounceRetryCount), String(bounceCap)],
        `P1 bank bounce cap reached (${p.bounceRetryCount}/${bounceCap}) on payout ${payoutId} acct ${masked.accountLast4 ?? '****'} IFSC ${masked.ifscLast4 ?? '****'}.`,
        masked,
      );
    }

    // Rule 4: STUCK_INITIATED_GT_4H (P1)
    if ((p.status === 'INITIATED' || p.status === 'PROCESSING') && asOf.ms - initiated.ms > STUCK_INITIATED_THRESHOLD_MS) {
      const elapsedMinutes = Math.floor((asOf.ms - initiated.ms) / 60_000);
      registerAlert(
        'STUCK_INITIATED_GT_4H',
        tenantId,
        payoutId,
        [p.status, String(elapsedMinutes)],
        `P1 payout ${payoutId} stuck in ${p.status} for ${elapsedMinutes}m (>240m) acct ${masked.accountLast4 ?? '****'}.`,
        masked,
      );
    }
  }

  // Scan webhooks
  for (const wh of input.webhooks) {
    if (!wh || typeof wh !== 'object') {
      throw new PayoutAlertGuardError('MALFORMED_INPUT', 'Malformed webhook event.');
    }
    const webhookEventId = assertSafeNonEmptyId(wh.webhookEventId, 'webhook.webhookEventId');
    const payoutId = assertSafeNonEmptyId(wh.payoutId, 'webhook.payoutId');
    if (!VALID_WEBHOOK_STATUS_SET.has(wh.eventStatus)) {
      throw new PayoutAlertGuardError('MALFORMED_INPUT', 'Invalid webhook status.');
    }
    parseStrictUtcIsoMs(wh.receivedAtUtcIso, `webhook(${webhookEventId}).receivedAtUtcIso`);

    const whUtr =
      typeof wh.utrReference === 'string' && wh.utrReference.trim().length > 0
        ? wh.utrReference.trim().toUpperCase()
        : null;

    // Rule 5: ORPHAN_WEBHOOK_EVENT (P2) — Map.has() is prototype-key safe!
    if (!payoutById.has(payoutId)) {
      registerAlert(
        'ORPHAN_WEBHOOK_EVENT',
        'UNMATCHED_TENANT',
        webhookEventId,
        [payoutId, wh.eventStatus],
        `P2 orphan bank webhook ${webhookEventId} (${wh.eventStatus}) references unknown payoutId '${payoutId}'.`,
        {
          accountLast4: null,
          ifscLast4: null,
          panLast4: null,
          utrLast4: maskLastFour(whUtr),
        },
      );
      continue;
    }

    const matchedPayout = payoutById.get(payoutId)!;
    if (whUtr) {
      let setForUtr = utrToPayoutIds.get(whUtr);
      if (!setForUtr) {
        setForUtr = new Set<string>();
        utrToPayoutIds.set(whUtr, setForUtr);
      }
      setForUtr.add(payoutId);
    }

    if (wh.reportedAmountPaise !== undefined && wh.reportedAmountPaise !== null) {
      const whAmt = assertNonNegativeBigInt(wh.reportedAmountPaise, 'webhook.reportedAmountPaise');
      if (whAmt !== matchedPayout.expectedNetPaise) {
        const masked: ReconciliationAlert['maskedIdentifiers'] = {
          accountLast4: maskLastFour(matchedPayout.bankAccountNumber),
          ifscLast4: maskLastFour(matchedPayout.ifscCode),
          panLast4: maskLastFour(matchedPayout.payeePan),
          utrLast4: maskLastFour(whUtr ?? matchedPayout.utrReference),
        };
        registerAlert(
          'AMOUNT_MISMATCH',
          matchedPayout.tenantId,
          payoutId,
          ['WEBHOOK', matchedPayout.expectedNetPaise.toString(10), whAmt.toString(10)],
          `P0 webhook amount mismatch on payout ${payoutId}: expected ${matchedPayout.expectedNetPaise.toString(10)} paise vs bank webhook ${whAmt.toString(10)} paise.`,
          masked,
        );
      }
    }
  }

  // Rule 6: DUPLICATE_UTR (P0) across distinct payout IDs
  for (const [utr, idSet] of utrToPayoutIds.entries()) {
    if (idSet.size > 1) {
      const sortedIds = [...idSet].sort();
      const utrMasked = maskLastFour(utr) ?? '****';
      registerAlert(
        'DUPLICATE_UTR',
        'MULTI_PAYOUT',
        sortedIds.join(','),
        [utr],
        `P0 duplicate UTR (${utrMasked}) detected across ${sortedIds.length} payouts: ${sortedIds.join(', ')}.`,
        {
          accountLast4: null,
          ifscLast4: null,
          panLast4: null,
          utrLast4: utrMasked,
        },
      );
    }
  }

  const alerts = [...dedupedAlerts.values()].sort((a, b) => {
    const sevDiff = (SEVERITY_RANK.get(a.severity) ?? 9) - (SEVERITY_RANK.get(b.severity) ?? 9);
    if (sevDiff !== 0) return sevDiff;
    const ruleDiff = a.ruleCode.localeCompare(b.ruleCode);
    if (ruleDiff !== 0) return ruleDiff;
    const targetDiff = a.targetId.localeCompare(b.targetId);
    if (targetDiff !== 0) return targetDiff;
    return a.fingerprintSha256.localeCompare(b.fingerprintSha256);
  });

  let p0 = 0;
  let p1 = 0;
  let p2 = 0;
  for (const alert of alerts) {
    if (alert.severity === 'P0') p0 += 1;
    else if (alert.severity === 'P1') p1 += 1;
    else p2 += 1;
  }

  const body = {
    schemaVersion: PAYOUT_ALERT_SCHEMA_VERSION,
    domainTag: PAYOUT_ALERT_DOMAIN_TAG,
    asOfUtcIso: asOf.iso,
    cleanReconciled: alerts.length === 0,
    totalPayoutsScanned: input.payouts.length,
    totalWebhooksScanned: input.webhooks.length,
    alertCounts: {
      P0: p0,
      P1: p1,
      P2: p2,
      total: alerts.length,
    },
    alerts,
  };

  const reportDigestSha256 = crypto
    .createHash('sha256')
    .update(PAYOUT_ALERT_DOMAIN_TAG, 'utf8')
    .update('\0', 'utf8')
    .update(JSON.stringify(canonicalSort(body)), 'utf8')
    .digest('hex');

  return {
    ...body,
    reportDigestSha256,
  };
}
