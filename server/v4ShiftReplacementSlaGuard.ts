/**
 * AtithiOps V4 — Zero-Dependency Shift No-Show & Replacement SLA Guard
 *
 * Financial & Compliance Invariants:
 *   1. Strictly INR `BigInt` paise ONLY — zero float math.
 *   2. Permanent INR 0 Worker Fee / Penalty Invariant:
 *      - Worker wages are NEVER reduced (`workerDeductionPaise: 0n` ALWAYS).
 *      - Any attempt to pass `workerPenaltyPaise > 0n`, `deductFromWorkerWages: true`,
 *        or target `WORKER` throws `WORKER_PENALTY_FORBIDDEN`.
 *      - Every SLA credit is strictly a B2B Buyer <-> Agency invoice adjustment.
 *   3. Escalation Tiers: `EARLY_NOTICE`, `T_MINUS_120M`, `T_MINUS_60M`,
 *      `T_MINUS_15M`, `POST_START_NO_SHOW`.
 *   4. Unfilled-seat double-billing prevention: adjusts Buyer/Hotel invoice down
 *      for unfilled seat-minutes in exact BigInt paise.
 *   5. Strictly 4 roles (`ADMIN`, `BUYER`, `AGENCY`, `WORKER`), zero external
 *      dependencies outside `node:*`, idempotency conflict protection, and
 *      deterministic canonical SHA-256 receipts.
 */

import crypto from 'node:crypto';

export const SHIFT_SLA_SCHEMA_VERSION = '1' as const;
export const SHIFT_SLA_DOMAIN_TAG = 'ATITHIOPS_V4_SHIFT_SLA_V1' as const;

export const ALLOWED_ROLES = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'] as const;
export type PlatformRole = (typeof ALLOWED_ROLES)[number];

export type SlaEscalationTier =
  | 'EARLY_NOTICE'
  | 'T_MINUS_120M'
  | 'T_MINUS_60M'
  | 'T_MINUS_15M'
  | 'POST_START_NO_SHOW';

export const TIER_CREDIT_BPS: Readonly<Record<SlaEscalationTier, bigint>> = {
  EARLY_NOTICE: 0n,
  T_MINUS_120M: 500n, // 5.00%
  T_MINUS_60M: 1000n, // 10.00%
  T_MINUS_15M: 1500n, // 15.00%
  POST_START_NO_SHOW: 2500n, // 25.00%
};

export const BPS_DENOMINATOR = 10_000n;
export const DEFAULT_MAX_CREDIT_CAP_BPS = 2500n; // max 25% of gross booked invoice

const VALID_ROLES_SET = new Set<string>(ALLOWED_ROLES);
const ADJUDICATOR_ROLES_SET = new Set<string>(['ADMIN', 'BUYER']);
const SAFE_ID_RE = /^[A-Za-z0-9._:-]{3,80}$/;
const CONTROL_CHARS_RE = /[\r\n\0\x00-\x1f\x7f]/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

export type ShiftSlaErrorCode =
  | 'MALFORMED_INPUT'
  | 'UNAUTHORIZED_ROLE'
  | 'ADJUDICATOR_NOT_ALLOWED'
  | 'WORKER_PENALTY_FORBIDDEN'
  | 'INVALID_SHIFT_METRICS'
  | 'INVALID_MONEY_AMOUNT'
  | 'IDEMPOTENCY_CONFLICT';

export class ShiftSlaGuardError extends Error {
  readonly code: ShiftSlaErrorCode;

  constructor(code: ShiftSlaErrorCode, message: string) {
    super(message);
    this.name = 'ShiftSlaGuardError';
    this.code = code;
  }
}

export interface ShiftReplacementSlaInput {
  readonly shiftId: string;
  readonly idempotencyKey: string;
  readonly tenantId: string;
  readonly actorRole: string;
  readonly actorId: string;
  readonly shiftStartIso: string;
  readonly noticeOrCheckinIso: string;
  readonly scheduledSeats: number;
  readonly unfilledSeats: number;
  readonly scheduledShiftMinutes: number;
  readonly unfilledMinutesPerSeat: number;
  readonly perSeatShiftPaise: bigint;
  readonly replacementArrivedOnTime: boolean;
  readonly maxAgencySlaCreditCapPaise?: bigint;
  readonly targetCreditRole?: string;
  readonly workerPenaltyPaise?: bigint;
  readonly deductFromWorkerWages?: boolean;
}

export interface ShiftSlaReceipt {
  readonly schemaVersion: typeof SHIFT_SLA_SCHEMA_VERSION;
  readonly domainTag: typeof SHIFT_SLA_DOMAIN_TAG;
  readonly shiftId: string;
  readonly idempotencyKey: string;
  readonly tenantId: string;
  readonly actorRole: 'ADMIN' | 'BUYER';
  readonly actorId: string;
  readonly creditTargetRole: 'AGENCY';
  readonly shiftStartIso: string;
  readonly noticeOrCheckinIso: string;
  readonly leadMinutesBeforeStart: number;
  readonly escalationTier: SlaEscalationTier;
  readonly slaBreached: boolean;
  readonly replacementArrivedOnTime: boolean;
  readonly scheduledSeats: number;
  readonly unfilledSeats: number;
  readonly scheduledShiftMinutes: number;
  readonly unfilledMinutesPerSeat: number;
  readonly grossBookedInvoicePaise: bigint;
  readonly hotelBillingAdjustmentPaise: bigint;
  readonly adjustedHotelInvoicePaise: bigint;
  readonly rawAgencySlaCreditPaise: bigint;
  readonly agencySlaCreditPaise: bigint;
  readonly creditCapped: boolean;
  readonly agencyNetPayableAfterCreditPaise: bigint;
  readonly workerDeductionPaise: 0n;
  readonly receiptSha256: string;
}

export interface EvaluateShiftSlaOutcome {
  readonly created: boolean;
  readonly idempotentReplay: boolean;
  readonly receipt: ShiftSlaReceipt;
}

function assertSafeId(value: unknown, field: string): string {
  if (typeof value !== 'string' || !SAFE_ID_RE.test(value.trim())) {
    throw new ShiftSlaGuardError('MALFORMED_INPUT', `${field} must match safe identifier pattern.`);
  }
  return value.trim();
}

const STRICT_ISO_TS_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;

function safeEcho(raw: unknown): string {
  return String(raw).replace(/[\x00-\x1f\x7f]/g, '').slice(0, 32);
}

function parseIsoMs(iso: unknown, field: string): number {
  if (typeof iso !== 'string' || CONTROL_CHARS_RE.test(iso)) {
    throw new ShiftSlaGuardError('MALFORMED_INPUT', `${field} must be a valid ISO-8601 timestamp.`);
  }
  // Date.parse accepted "2027" and other partial or impossible dates. Require a full
  // timestamp with a real calendar date before computing the lead time.
  const m = STRICT_ISO_TS_RE.exec(iso.trim());
  const probe = m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : null;
  if (
    !m ||
    !probe ||
    probe.getUTCFullYear() !== Number(m[1]) ||
    probe.getUTCMonth() !== Number(m[2]) - 1 ||
    probe.getUTCDate() !== Number(m[3])
  ) {
    throw new ShiftSlaGuardError('MALFORMED_INPUT', `${field} must be a valid ISO-8601 timestamp.`);
  }
  const ms = Date.parse(iso.trim());
  if (!Number.isFinite(ms)) {
    throw new ShiftSlaGuardError('MALFORMED_INPUT', `${field} is not parseable as ISO-8601.`);
  }
  return ms;
}

function roundHalfUpBigIntDiv(numerator: bigint, denominator: bigint): bigint {
  return (numerator + denominator / 2n) / denominator;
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
    const val = (value as Record<string, unknown>)[key];
    if (val !== undefined) {
      out[key] = canonicalSort(val);
    }
  }
  return out;
}

function computeSlaReceiptSha256(body: Omit<ShiftSlaReceipt, 'receiptSha256'>): string {
  const canonicalJson = JSON.stringify(canonicalSort(body));
  return crypto
    .createHash('sha256')
    .update(SHIFT_SLA_DOMAIN_TAG, 'utf8')
    .update('\0', 'utf8')
    .update(canonicalJson, 'utf8')
    .digest('hex');
}

export function verifyShiftSlaReceiptHash(receipt: ShiftSlaReceipt): boolean {
  if (!receipt || typeof receipt.receiptSha256 !== 'string' || !SHA256_HEX_RE.test(receipt.receiptSha256)) {
    return false;
  }
  if (receipt.workerDeductionPaise !== 0n || receipt.creditTargetRole !== 'AGENCY') {
    return false;
  }
  const { receiptSha256, ...body } = receipt;
  const expected = computeSlaReceiptSha256(body);
  return crypto.timingSafeEqual(Buffer.from(expected, 'utf8'), Buffer.from(receiptSha256, 'utf8'));
}

export function classifyEscalationTier(leadMinutesBeforeStart: number): SlaEscalationTier {
  if (leadMinutesBeforeStart > 120) return 'EARLY_NOTICE';
  if (leadMinutesBeforeStart > 60) return 'T_MINUS_120M';
  if (leadMinutesBeforeStart > 15) return 'T_MINUS_60M';
  if (leadMinutesBeforeStart >= 0) return 'T_MINUS_15M';
  return 'POST_START_NO_SHOW';
}

/**
 * Evaluates no-show / replacement SLA tier, prevents unfilled-seat double-billing
 * on hotel invoices, computes capped B2B Agency SLA credit, and enforces permanent
 * ₹0 worker penalty invariant.
 */
export function evaluateShiftReplacementSla(
  input: ShiftReplacementSlaInput,
  registryByKey?: Map<string, ShiftSlaReceipt>,
): EvaluateShiftSlaOutcome {
  if (!input || typeof input !== 'object') {
    throw new ShiftSlaGuardError('MALFORMED_INPUT', 'SLA evaluation input object is required.');
  }

  // 1. Permanent ₹0 worker penalty guard (checked first, fail-closed)
  // Fail closed: any value other than an absent flag or literal false is refused.
  // A truthy string such as "true" previously slipped past the === true check.
  if (
    (input.deductFromWorkerWages !== undefined && input.deductFromWorkerWages !== false) ||
    input.targetCreditRole === 'WORKER' ||
    (input.workerPenaltyPaise !== undefined && input.workerPenaltyPaise !== 0n)
  ) {
    throw new ShiftSlaGuardError(
      'WORKER_PENALTY_FORBIDDEN',
      'Worker wage deductions or penalties are strictly forbidden (permanent INR 0 worker fee invariant).',
    );
  }

  if (input.targetCreditRole !== undefined && input.targetCreditRole !== 'AGENCY') {
    throw new ShiftSlaGuardError(
      'ADJUDICATOR_NOT_ALLOWED',
      `SLA credit target must be strictly 'AGENCY' (received '${input.targetCreditRole}').`,
    );
  }

  const shiftId = assertSafeId(input.shiftId, 'shiftId');
  const idempotencyKey = assertSafeId(input.idempotencyKey, 'idempotencyKey');
  const tenantId = assertSafeId(input.tenantId, 'tenantId');
  const actorId = assertSafeId(input.actorId, 'actorId');

  // 2. Strict 4-role validation
  if (!VALID_ROLES_SET.has(input.actorRole)) {
    throw new ShiftSlaGuardError(
      'UNAUTHORIZED_ROLE',
      `Role '${safeEcho(input.actorRole)}' is rejected; only ADMIN, BUYER, AGENCY, WORKER allowed.`,
    );
  }
  if (!ADJUDICATOR_ROLES_SET.has(input.actorRole)) {
    throw new ShiftSlaGuardError(
      'ADJUDICATOR_NOT_ALLOWED',
      `Role '${safeEcho(input.actorRole)}' cannot adjudicate replacement SLA credits; ADMIN or BUYER required.`,
    );
  }
  const actorRole = input.actorRole as 'ADMIN' | 'BUYER';

  // 3. Validate seat counts, shift minutes, and BigInt money amounts
  if (!Number.isSafeInteger(input.scheduledSeats) || input.scheduledSeats <= 0) {
    throw new ShiftSlaGuardError('INVALID_SHIFT_METRICS', 'scheduledSeats must be a positive integer.');
  }
  if (
    !Number.isSafeInteger(input.unfilledSeats) ||
    input.unfilledSeats < 0 ||
    input.unfilledSeats > input.scheduledSeats
  ) {
    throw new ShiftSlaGuardError(
      'INVALID_SHIFT_METRICS',
      'unfilledSeats must be between 0 and scheduledSeats.',
    );
  }
  if (!Number.isSafeInteger(input.scheduledShiftMinutes) || input.scheduledShiftMinutes <= 0) {
    throw new ShiftSlaGuardError('INVALID_SHIFT_METRICS', 'scheduledShiftMinutes must be positive.');
  }
  if (
    !Number.isSafeInteger(input.unfilledMinutesPerSeat) ||
    input.unfilledMinutesPerSeat < 0 ||
    input.unfilledMinutesPerSeat > input.scheduledShiftMinutes
  ) {
    throw new ShiftSlaGuardError(
      'INVALID_SHIFT_METRICS',
      'unfilledMinutesPerSeat must be between 0 and scheduledShiftMinutes.',
    );
  }
  if (typeof input.perSeatShiftPaise !== 'bigint' || input.perSeatShiftPaise <= 0n) {
    throw new ShiftSlaGuardError('INVALID_MONEY_AMOUNT', 'perSeatShiftPaise must be a positive BigInt.');
  }
  if (
    input.maxAgencySlaCreditCapPaise !== undefined &&
    (typeof input.maxAgencySlaCreditCapPaise !== 'bigint' || input.maxAgencySlaCreditCapPaise < 0n)
  ) {
    throw new ShiftSlaGuardError('INVALID_MONEY_AMOUNT', 'maxAgencySlaCreditCapPaise must be non-negative BigInt.');
  }

  const startMs = parseIsoMs(input.shiftStartIso, 'shiftStartIso');
  const noticeMs = parseIsoMs(input.noticeOrCheckinIso, 'noticeOrCheckinIso');
  const leadMinutesBeforeStart = Math.floor((startMs - noticeMs) / 60_000);
  const escalationTier = classifyEscalationTier(leadMinutesBeforeStart);

  const grossBookedInvoicePaise = input.perSeatShiftPaise * BigInt(input.scheduledSeats);

  if (typeof input.replacementArrivedOnTime !== 'boolean') {
    throw new ShiftSlaGuardError(
      'MALFORMED_INPUT',
      'replacementArrivedOnTime must be a boolean.',
    );
  }

  // On-time replacement guarantees 0 unfilled hours and 0 SLA penalty
  if (input.replacementArrivedOnTime && (input.unfilledSeats > 0 || input.unfilledMinutesPerSeat > 0)) {
    throw new ShiftSlaGuardError(
      'INVALID_SHIFT_METRICS',
      'replacementArrivedOnTime === true requires unfilledSeats === 0 and unfilledMinutesPerSeat === 0.',
    );
  }

  const hotelBillingAdjustmentPaise = input.replacementArrivedOnTime
    ? 0n
    : roundHalfUpBigIntDiv(
        input.perSeatShiftPaise * BigInt(input.unfilledSeats) * BigInt(input.unfilledMinutesPerSeat),
        BigInt(input.scheduledShiftMinutes),
      );

  const adjustedHotelInvoicePaise = grossBookedInvoicePaise - hotelBillingAdjustmentPaise;
  const slaBreached = !input.replacementArrivedOnTime && hotelBillingAdjustmentPaise > 0n && escalationTier !== 'EARLY_NOTICE';

  const tierBps = slaBreached ? TIER_CREDIT_BPS[escalationTier] : 0n;
  const rawAgencySlaCreditPaise = slaBreached
    ? roundHalfUpBigIntDiv(hotelBillingAdjustmentPaise * tierBps, BPS_DENOMINATOR)
    : 0n;

  const builtInCapPaise = roundHalfUpBigIntDiv(grossBookedInvoicePaise * DEFAULT_MAX_CREDIT_CAP_BPS, BPS_DENOMINATOR);
  const effectiveCapPaise =
    input.maxAgencySlaCreditCapPaise !== undefined && input.maxAgencySlaCreditCapPaise < builtInCapPaise
      ? input.maxAgencySlaCreditCapPaise
      : builtInCapPaise;

  const creditCapped = rawAgencySlaCreditPaise > effectiveCapPaise;
  const agencySlaCreditPaise = creditCapped ? effectiveCapPaise : rawAgencySlaCreditPaise;
  const agencyNetPayableAfterCreditPaise =
    adjustedHotelInvoicePaise > agencySlaCreditPaise ? adjustedHotelInvoicePaise - agencySlaCreditPaise : 0n;

  const body: Omit<ShiftSlaReceipt, 'receiptSha256'> = {
    schemaVersion: SHIFT_SLA_SCHEMA_VERSION,
    domainTag: SHIFT_SLA_DOMAIN_TAG,
    shiftId,
    idempotencyKey,
    tenantId,
    actorRole,
    actorId,
    creditTargetRole: 'AGENCY',
    shiftStartIso: new Date(startMs).toISOString(),
    noticeOrCheckinIso: new Date(noticeMs).toISOString(),
    leadMinutesBeforeStart,
    escalationTier,
    slaBreached,
    replacementArrivedOnTime: input.replacementArrivedOnTime,
    scheduledSeats: input.scheduledSeats,
    unfilledSeats: input.unfilledSeats,
    scheduledShiftMinutes: input.scheduledShiftMinutes,
    unfilledMinutesPerSeat: input.unfilledMinutesPerSeat,
    grossBookedInvoicePaise,
    hotelBillingAdjustmentPaise,
    adjustedHotelInvoicePaise,
    rawAgencySlaCreditPaise,
    agencySlaCreditPaise,
    creditCapped,
    agencyNetPayableAfterCreditPaise,
    workerDeductionPaise: 0n,
  };

  const receipt: ShiftSlaReceipt = {
    ...body,
    receiptSha256: computeSlaReceiptSha256(body),
  };

  const compositeKey = `${tenantId}:${shiftId}:${idempotencyKey}`;
  if (registryByKey && registryByKey.has(compositeKey)) {
    const existing = registryByKey.get(compositeKey)!;
    if (existing.receiptSha256 !== receipt.receiptSha256) {
      throw new ShiftSlaGuardError(
        'IDEMPOTENCY_CONFLICT',
        `Idempotency key '${idempotencyKey}' already bound to a different SLA calculation payload.`,
      );
    }
    return {
      created: false,
      idempotentReplay: true,
      receipt: existing,
    };
  }

  if (registryByKey) {
    registryByKey.set(compositeKey, receipt);
  }

  return {
    created: true,
    idempotentReplay: false,
    receipt,
  };
}
