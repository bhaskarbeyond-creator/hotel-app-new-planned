import crypto from 'node:crypto';

/**
 * AtithiOps V4 B2B Buyer Credit-Line & Overdue Aging Guard
 *
 * Purpose:
 *   Protects worker direct-DBT payment timeliness by gating new B2B hotel/buyer
 *   shift bookings against approved credit lines and 30+ day overdue aging.
 *
 * Non-negotiable invariants:
 *   - Pure Node built-ins only (`node:crypto`). Zero external dependencies.
 *   - INR BigInt paise ONLY — zero float math or Number() conversions on money.
 *   - Zero wallet/custody of worker wages (`walletCustodyHeld === false`) and
 *     worker wages are never docked (`workerWageDeductionPaise === 0n`).
 *   - Strictly 4 actor roles (`ADMIN | BUYER | AGENCY | WORKER`).
 *   - Only bounded, MFA-verified dual-control ADMIN step-up overrides (`maker !== checker`)
 *     may bypass credit/aging blocks; SYSTEM/OPERATOR/non-ADMIN overrides always fail closed.
 *   - Zero secret/PII literals in errors, logs, or decision receipts.
 */

export type SystemActorRole = 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER';

export type BuyerCreditVerdict =
  | 'APPROVED'
  | 'APPROVED_VIA_OVERRIDE'
  | 'BLOCKED';

export type BuyerCreditBlockerCode =
  | 'CREDIT_LIMIT_EXCEEDED'
  | 'OVERDUE_GT_30_BLOCKED';

export type BuyerCreditGuardErrorCode =
  | 'UNAUTHORIZED_ACTOR_ROLE'
  | 'INVALID_BUYER_REF_ID'
  | 'INVALID_TIMESTAMP'
  | 'INVALID_MONETARY_AMOUNT'
  | 'NEGATIVE_MONETARY_AMOUNT'
  | 'UNAUTHORIZED_OVERRIDE_ROLE'
  | 'OVERRIDE_MFA_REQUIRED'
  | 'OVERRIDE_MAKER_CHECKER_VIOLATION'
  | 'OVERRIDE_INVALID_REASON'
  | 'OVERRIDE_NOT_YET_ACTIVE'
  | 'OVERRIDE_EXPIRED'
  | 'OVERRIDE_WINDOW_EXCEEDED';

export class BuyerCreditGuardError extends Error {
  readonly code: BuyerCreditGuardErrorCode;

  constructor(code: BuyerCreditGuardErrorCode, message: string) {
    super(message);
    this.name = 'BuyerCreditGuardError';
    this.code = code;
  }
}

export const SYSTEM_ACTOR_ROLES: readonly SystemActorRole[] = Object.freeze([
  'ADMIN',
  'BUYER',
  'AGENCY',
  'WORKER',
]);

/** Maximum allowed validity window for any ADMIN step-up override (24 hours). */
export const MAX_ADMIN_OVERRIDE_WINDOW_MS = 24 * 60 * 60 * 1000;

const UTC_ISO_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

export interface AgingBucketsPaise {
  readonly CURRENT: bigint;
  readonly DAYS_1_15: bigint;
  readonly DAYS_16_30: bigint;
  readonly OVERDUE_GT_30: bigint;
}

export interface AdminMfaStepUpOverride {
  readonly overrideRole: string;
  readonly mfaVerified: boolean;
  readonly makerUserId: string;
  readonly checkerUserId: string;
  readonly reasonCode: string;
  readonly issuedAtUtcIso: string;
  readonly expiresAtUtcIso: string;
}

export interface BuyerCreditEvaluationInput {
  readonly buyerRefId: string;
  readonly requestedByRole?: SystemActorRole;
  readonly asOfUtcIso: string;
  readonly approvedCreditLimitPaise: bigint;
  readonly activeUnpaidExposurePaise: bigint;
  readonly pendingShiftEstimatePaise: bigint;
  readonly agingBuckets: AgingBucketsPaise;
  readonly adminOverride?: AdminMfaStepUpOverride;
}

export interface BuyerCreditEvaluationResult {
  readonly buyerRefId: string;
  readonly asOfUtcIso: string;
  readonly verdict: BuyerCreditVerdict;
  readonly allowed: boolean;
  readonly overrideApplied: boolean;
  readonly approvedCreditLimitPaise: bigint;
  readonly activeUnpaidExposurePaise: bigint;
  readonly pendingShiftEstimatePaise: bigint;
  readonly projectedExposurePaise: bigint;
  readonly availableCreditPaise: bigint;
  readonly excessPaise: bigint;
  readonly overdueGt30Paise: bigint;
  readonly blockerCodes: readonly BuyerCreditBlockerCode[];
  readonly workerWageDeductionPaise: 0n;
  readonly walletCustodyHeld: false;
  readonly directDbtProtected: true;
  readonly decisionReceiptSha256: string;
}

/** '|' and control characters are the receipt delimiter and must not appear in IDs. */
const RECEIPT_DELIMITER_RE = /[|\r\n\0\x00-\x1f\x7f]/;

function assertNonEmptyId(
  value: unknown,
  code: BuyerCreditGuardErrorCode,
  label: string
): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new BuyerCreditGuardError(code, `Missing or empty ${label}.`);
  }
  if (RECEIPT_DELIMITER_RE.test(value)) {
    throw new BuyerCreditGuardError(code, `${label} contains forbidden delimiter or control characters.`);
  }
  return value.trim();
}

function assertNonNegativePaise(value: unknown, label: string): bigint {
  if (typeof value !== 'bigint') {
    throw new BuyerCreditGuardError(
      'INVALID_MONETARY_AMOUNT',
      `${label} must be an INR BigInt paise integer.`
    );
  }
  if (value < 0n) {
    throw new BuyerCreditGuardError(
      'NEGATIVE_MONETARY_AMOUNT',
      `${label} cannot be negative.`
    );
  }
  return value;
}

function parseStrictUtcIso(
  raw: unknown,
  label: string
): { ms: number; iso: string } {
  if (typeof raw !== 'string') {
    throw new BuyerCreditGuardError(
      'INVALID_TIMESTAMP',
      `${label} must be a strict UTC ISO-8601 timestamp.`
    );
  }
  const trimmed = raw.trim();
  if (!UTC_ISO_REGEX.test(trimmed)) {
    throw new BuyerCreditGuardError(
      'INVALID_TIMESTAMP',
      `${label} must be a strict UTC ISO-8601 timestamp.`
    );
  }
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms)) {
    throw new BuyerCreditGuardError(
      'INVALID_TIMESTAMP',
      `${label} could not be parsed as a valid timestamp.`
    );
  }
  const parsed = new Date(ms);
  const year = Number(trimmed.slice(0, 4));
  const month = Number(trimmed.slice(5, 7));
  const day = Number(trimmed.slice(8, 10));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    throw new BuyerCreditGuardError(
      'INVALID_TIMESTAMP',
      `${label} contains an invalid calendar date.`
    );
  }
  return { ms, iso: parsed.toISOString() };
}

function validateAdminOverride(
  override: AdminMfaStepUpOverride,
  asOfMs: number
): {
  makerUserId: string;
  checkerUserId: string;
  reasonCode: string;
  issuedAtUtcIso: string;
  expiresAtUtcIso: string;
} {
  if (override.overrideRole !== 'ADMIN') {
    throw new BuyerCreditGuardError(
      'UNAUTHORIZED_OVERRIDE_ROLE',
      'Only ADMIN role may authorize a buyer credit step-up override.'
    );
  }
  if (override.mfaVerified !== true) {
    throw new BuyerCreditGuardError(
      'OVERRIDE_MFA_REQUIRED',
      'ADMIN credit step-up override requires verified MFA.'
    );
  }
  const makerUserId = assertNonEmptyId(
    override.makerUserId,
    'OVERRIDE_MAKER_CHECKER_VIOLATION',
    'makerUserId'
  );
  const checkerUserId = assertNonEmptyId(
    override.checkerUserId,
    'OVERRIDE_MAKER_CHECKER_VIOLATION',
    'checkerUserId'
  );
  if (makerUserId.toLowerCase() === checkerUserId.toLowerCase()) {
    throw new BuyerCreditGuardError(
      'OVERRIDE_MAKER_CHECKER_VIOLATION',
      'Dual-control invariant violated: makerUserId and checkerUserId must differ.'
    );
  }
  const reasonCode = assertNonEmptyId(
    override.reasonCode,
    'OVERRIDE_INVALID_REASON',
    'reasonCode'
  );

  const issuedAt = parseStrictUtcIso(
    override.issuedAtUtcIso,
    'adminOverride.issuedAtUtcIso'
  );
  const expiresAt = parseStrictUtcIso(
    override.expiresAtUtcIso,
    'adminOverride.expiresAtUtcIso'
  );

  if (issuedAt.ms > asOfMs) {
    throw new BuyerCreditGuardError(
      'OVERRIDE_NOT_YET_ACTIVE',
      'ADMIN credit step-up override is not active yet.'
    );
  }
  if (expiresAt.ms <= asOfMs) {
    throw new BuyerCreditGuardError(
      'OVERRIDE_EXPIRED',
      'ADMIN credit step-up override has expired.'
    );
  }
  if (expiresAt.ms - issuedAt.ms > MAX_ADMIN_OVERRIDE_WINDOW_MS) {
    throw new BuyerCreditGuardError(
      'OVERRIDE_WINDOW_EXCEEDED',
      'ADMIN credit step-up override exceeds maximum 24-hour bound.'
    );
  }

  return {
    makerUserId,
    checkerUserId,
    reasonCode,
    issuedAtUtcIso: issuedAt.iso,
    expiresAtUtcIso: expiresAt.iso,
  };
}

export function evaluateBuyerCreditLimit(
  input: BuyerCreditEvaluationInput
): BuyerCreditEvaluationResult {
  if (
    input.requestedByRole !== undefined &&
    !SYSTEM_ACTOR_ROLES.includes(input.requestedByRole)
  ) {
    throw new BuyerCreditGuardError(
      'UNAUTHORIZED_ACTOR_ROLE',
      'Actor role is outside allowed roles (ADMIN | BUYER | AGENCY | WORKER).'
    );
  }

  const buyerRefId = assertNonEmptyId(
    input.buyerRefId,
    'INVALID_BUYER_REF_ID',
    'buyerRefId'
  );
  const asOf = parseStrictUtcIso(input.asOfUtcIso, 'asOfUtcIso');

  const approvedCreditLimitPaise = assertNonNegativePaise(
    input.approvedCreditLimitPaise,
    'approvedCreditLimitPaise'
  );
  const activeUnpaidExposurePaise = assertNonNegativePaise(
    input.activeUnpaidExposurePaise,
    'activeUnpaidExposurePaise'
  );
  const pendingShiftEstimatePaise = assertNonNegativePaise(
    input.pendingShiftEstimatePaise,
    'pendingShiftEstimatePaise'
  );

  if (!input.agingBuckets || typeof input.agingBuckets !== 'object') {
    throw new BuyerCreditGuardError(
      'INVALID_MONETARY_AMOUNT',
      'agingBuckets is required.'
    );
  }

  const currentPaise = assertNonNegativePaise(
    input.agingBuckets.CURRENT,
    'agingBuckets.CURRENT'
  );
  const days1To15Paise = assertNonNegativePaise(
    input.agingBuckets.DAYS_1_15,
    'agingBuckets.DAYS_1_15'
  );
  const days16To30Paise = assertNonNegativePaise(
    input.agingBuckets.DAYS_16_30,
    'agingBuckets.DAYS_16_30'
  );
  const overdueGt30Paise = assertNonNegativePaise(
    input.agingBuckets.OVERDUE_GT_30,
    'agingBuckets.OVERDUE_GT_30'
  );

  const projectedExposurePaise =
    activeUnpaidExposurePaise + pendingShiftEstimatePaise;
  const excessPaise =
    projectedExposurePaise > approvedCreditLimitPaise
      ? projectedExposurePaise - approvedCreditLimitPaise
      : 0n;
  const availableCreditPaise =
    approvedCreditLimitPaise > activeUnpaidExposurePaise
      ? approvedCreditLimitPaise - activeUnpaidExposurePaise
      : 0n;

  const blockerCodes: BuyerCreditBlockerCode[] = [];
  if (excessPaise > 0n) {
    blockerCodes.push('CREDIT_LIMIT_EXCEEDED');
  }
  if (overdueGt30Paise > 0n) {
    blockerCodes.push('OVERDUE_GT_30_BLOCKED');
  }
  blockerCodes.sort();

  const validatedOverride =
    input.adminOverride !== undefined
      ? validateAdminOverride(input.adminOverride, asOf.ms)
      : null;

  const hasBlockers = blockerCodes.length > 0;
  const overrideApplied = hasBlockers && validatedOverride !== null;
  const allowed = !hasBlockers || overrideApplied;
  const verdict: BuyerCreditVerdict = !hasBlockers
    ? 'APPROVED'
    : overrideApplied
      ? 'APPROVED_VIA_OVERRIDE'
      : 'BLOCKED';

  const canonical = [
    buyerRefId,
    asOf.iso,
    verdict,
    String(allowed),
    String(overrideApplied),
    approvedCreditLimitPaise.toString(),
    activeUnpaidExposurePaise.toString(),
    pendingShiftEstimatePaise.toString(),
    projectedExposurePaise.toString(),
    excessPaise.toString(),
    currentPaise.toString(),
    days1To15Paise.toString(),
    days16To30Paise.toString(),
    overdueGt30Paise.toString(),
    blockerCodes.join(','),
    validatedOverride
      ? `ADMIN:${validatedOverride.makerUserId}:${validatedOverride.checkerUserId}:${validatedOverride.reasonCode}:${validatedOverride.issuedAtUtcIso}:${validatedOverride.expiresAtUtcIso}`
      : 'NO_OVERRIDE',
    'WORKER_DEDUCTION:0',
    'WALLET_CUSTODY:false',
  ].join('|');

  const decisionReceiptSha256 = crypto
    .createHash('sha256')
    .update(canonical, 'utf8')
    .digest('hex');

  return Object.freeze({
    buyerRefId,
    asOfUtcIso: asOf.iso,
    verdict,
    allowed,
    overrideApplied,
    approvedCreditLimitPaise,
    activeUnpaidExposurePaise,
    pendingShiftEstimatePaise,
    projectedExposurePaise,
    availableCreditPaise,
    excessPaise,
    overdueGt30Paise,
    blockerCodes: Object.freeze(blockerCodes),
    workerWageDeductionPaise: 0n,
    walletCustodyHeld: false,
    directDbtProtected: true,
    decisionReceiptSha256,
  });
}
