import crypto from 'node:crypto';

/**
 * AtithiOps V4 Attendance Clock-In/Out Hours-Dispute State Machine & Evidence Guard
 *
 * State Machine:
 *   OPEN -> AGENCY_REVIEW -> EVIDENCE_SUBMITTED -> RESOLVED_PAID | RESOLVED_UPHELD | ESCALATED_ADMIN
 *   ESCALATED_ADMIN -> RESOLVED_PAID | RESOLVED_UPHELD
 *
 * Invariants:
 *   - Pure Node built-ins only (`node:crypto`). Zero external dependencies.
 *   - INR BigInt paise ONLY — zero float math on money; ₹0 worker fee invariant; no wallet.
 *   - Strictly 4 actor roles (`ADMIN | BUYER | AGENCY | WORKER`).
 *   - Uses Map / Set / Object.hasOwn ONLY — NEVER `key in obj`.
 *   - Strict ISO-8601 UTC date parser rejecting Feb 31, non-leap Feb 29, and T24:00.
 *   - Strict `typeof x === 'boolean'` checking.
 *   - Hash-input IDs forbid `|` and ASCII control characters.
 *   - Blocks unilateral BUYER wage cuts without SHA-256 evidence + dual-control maker!==checker,
 *     and requires ADMIN + verified MFA for >2h (>120 min) adjustments.
 */

export type SystemActorRole = 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER';

export type DisputeState =
  | 'OPEN'
  | 'AGENCY_REVIEW'
  | 'EVIDENCE_SUBMITTED'
  | 'RESOLVED_PAID'
  | 'RESOLVED_UPHELD'
  | 'ESCALATED_ADMIN';

export type DisputeWarningFlag = 'FILING_SLA_48H_EXCEEDED';

export type AttendanceDisputeErrorCode =
  | 'UNAUTHORIZED_ACTOR_ROLE'
  | 'INVALID_STATE_TRANSITION'
  | 'INVALID_IDENTIFIER'
  | 'INVALID_TIMESTAMP'
  | 'INVALID_BOOLEAN_FLAG'
  | 'INVALID_DURATION_MINUTES'
  | 'NEGATIVE_PAYOUT_PROHIBITED'
  | 'WORKER_FEE_PROHIBITED'
  | 'EVIDENCE_HASH_REQUIRED'
  | 'UNILATERAL_BUYER_CUT_BLOCKED'
  | 'MAKER_CHECKER_VIOLATION'
  | 'ADMIN_MFA_REQUIRED_FOR_GT_2H';

export class AttendanceDisputeError extends Error {
  readonly code: AttendanceDisputeErrorCode;

  constructor(code: AttendanceDisputeErrorCode, message: string) {
    super(message);
    this.name = 'AttendanceDisputeError';
    this.code = code;
  }
}

export const SYSTEM_ACTOR_ROLES: readonly SystemActorRole[] = Object.freeze([
  'ADMIN',
  'BUYER',
  'AGENCY',
  'WORKER',
]);

export const FILING_SLA_HOURS = 48;
export const ADMIN_MFA_THRESHOLD_MINUTES = 120; // > 2 hours
const FILING_SLA_MS = FILING_SLA_HOURS * 60 * 60 * 1000;

const ALLOWED_ROLE_SET: ReadonlySet<string> = new Set(SYSTEM_ACTOR_ROLES);
const ALLOWED_STATE_TRANSITIONS: ReadonlyMap<
  DisputeState,
  ReadonlySet<DisputeState>
> = new Map([
  ['OPEN', new Set<DisputeState>(['AGENCY_REVIEW', 'ESCALATED_ADMIN'])],
  [
    'AGENCY_REVIEW',
    new Set<DisputeState>(['EVIDENCE_SUBMITTED', 'ESCALATED_ADMIN']),
  ],
  [
    'EVIDENCE_SUBMITTED',
    new Set<DisputeState>([
      'RESOLVED_PAID',
      'RESOLVED_UPHELD',
      'ESCALATED_ADMIN',
    ]),
  ],
  [
    'ESCALATED_ADMIN',
    new Set<DisputeState>(['RESOLVED_PAID', 'RESOLVED_UPHELD']),
  ],
  ['RESOLVED_PAID', new Set<DisputeState>()],
  ['RESOLVED_UPHELD', new Set<DisputeState>()],
]);

const UTC_ISO_REGEX =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?Z$/;
const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/i;
const FORBIDDEN_ID_CHARS_REGEX = /[|\u0000-\u001F\u007F]/;

export interface AttendanceDisputeTransitionInput {
  readonly disputeId: string;
  readonly shiftId: string;
  readonly workerRefId: string;
  readonly currentState: DisputeState;
  readonly targetState: DisputeState;
  readonly shiftEndUtcIso: string;
  readonly filedAtUtcIso: string;
  readonly transitionedAtUtcIso: string;
  readonly claimedMinutes: number;
  readonly proposedApprovedMinutes: number;
  readonly hourlyRatePaise: bigint;
  readonly workerFeePaise?: bigint;
  readonly evidenceSha256?: string | null;
  readonly makerRole: SystemActorRole;
  readonly makerUserId: string;
  readonly checkerRole: SystemActorRole;
  readonly checkerUserId: string;
  readonly checkerMfaVerified: boolean;
  readonly metadata?: Readonly<Record<string, string>>;
}

export interface AttendanceDisputeTransitionResult {
  readonly disputeId: string;
  readonly shiftId: string;
  readonly workerRefId: string;
  readonly previousState: DisputeState;
  readonly nextState: DisputeState;
  readonly lateFilingSlaBreached: boolean;
  readonly warningFlags: readonly DisputeWarningFlag[];
  readonly claimedMinutes: number;
  readonly approvedMinutes: number;
  readonly adjustmentMinutes: number;
  readonly claimedPayoutPaise: bigint;
  readonly approvedPayoutPaise: bigint;
  readonly payoutDeltaPaise: bigint;
  readonly workerFeePaise: 0n;
  readonly walletCustodyHeld: false;
  readonly evidenceSha256: string | null;
  readonly metadataCount: number;
  readonly disputeReceiptSha256: string;
}

function assertRole(role: unknown, label: string): SystemActorRole {
  if (typeof role !== 'string' || !ALLOWED_ROLE_SET.has(role)) {
    throw new AttendanceDisputeError(
      'UNAUTHORIZED_ACTOR_ROLE',
      `${label} must be strictly one of ADMIN | BUYER | AGENCY | WORKER.`
    );
  }
  return role as SystemActorRole;
}

function assertCleanId(value: unknown, label: string): string {
  if (typeof value !== 'string') {
    throw new AttendanceDisputeError(
      'INVALID_IDENTIFIER',
      `${label} must be a non-empty string.`
    );
  }
  const trimmed = value.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > 128 ||
    FORBIDDEN_ID_CHARS_REGEX.test(trimmed)
  ) {
    throw new AttendanceDisputeError(
      'INVALID_IDENTIFIER',
      `${label} cannot be empty or contain "|" or ASCII control characters.`
    );
  }
  return trimmed;
}

function assertStrictBoolean(value: unknown, label: string): boolean {
  if (typeof value !== 'boolean') {
    throw new AttendanceDisputeError(
      'INVALID_BOOLEAN_FLAG',
      `${label} must strictly be a boolean value.`
    );
  }
  return value;
}

function parseStrictUtcIso(
  raw: unknown,
  label: string
): { ms: number; iso: string } {
  if (typeof raw !== 'string') {
    throw new AttendanceDisputeError(
      'INVALID_TIMESTAMP',
      `${label} must be a strict UTC ISO-8601 string.`
    );
  }
  const trimmed = raw.trim();
  const match = UTC_ISO_REGEX.exec(trimmed);
  if (!match) {
    throw new AttendanceDisputeError(
      'INVALID_TIMESTAMP',
      `${label} must match YYYY-MM-DDTHH:mm:ss(.sss)Z.`
    );
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);

  if (hour > 23 || minute > 59 || second > 59) {
    throw new AttendanceDisputeError(
      'INVALID_TIMESTAMP',
      `${label} contains an out-of-range time component (e.g. T24:00).`
    );
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    throw new AttendanceDisputeError(
      'INVALID_TIMESTAMP',
      `${label} contains a non-existent calendar date.`
    );
  }
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms)) {
    throw new AttendanceDisputeError(
      'INVALID_TIMESTAMP',
      `${label} could not be parsed.`
    );
  }
  return { ms, iso: new Date(ms).toISOString() };
}

function sanitizeMetadata(
  metadata?: Readonly<Record<string, string>>
): Map<string, string> {
  const safe = new Map<string, string>();
  if (metadata === undefined) return safe;
  if (metadata === null || typeof metadata !== 'object' || Array.isArray(metadata)) {
    throw new AttendanceDisputeError(
      'INVALID_IDENTIFIER',
      'metadata must be a plain key-value object.'
    );
  }
  const dict = metadata as Record<string, unknown>;
  for (const key of Object.keys(dict).sort()) {
    if (!Object.hasOwn(dict, key)) {
      continue;
    }
    const cleanKey = assertCleanId(key, 'metadata key');
    const cleanVal = assertCleanId(dict[key], `metadata[${cleanKey}]`);
    // ',' and '=' are delimiters in the receipt canonical form. Allowing them lets distinct maps collide.
    if (/[,=]/.test(cleanKey) || /[,=]/.test(cleanVal)) {
      throw new AttendanceDisputeError(
        'INVALID_IDENTIFIER',
        `metadata[${cleanKey}] must not contain receipt delimiters ',' or '='.`
      );
    }
    safe.set(cleanKey, cleanVal);
  }
  return safe;
}

export function transitionAttendanceDispute(
  input: AttendanceDisputeTransitionInput
): AttendanceDisputeTransitionResult {
  if (
    input === null ||
    typeof input !== 'object' ||
    !Object.hasOwn(input, 'currentState') ||
    !Object.hasOwn(input, 'targetState')
  ) {
    throw new AttendanceDisputeError(
      'INVALID_STATE_TRANSITION',
      'Transition input must provide own currentState and targetState properties.'
    );
  }

  const allowedTargets = ALLOWED_STATE_TRANSITIONS.get(input.currentState);
  if (!allowedTargets || !allowedTargets.has(input.targetState)) {
    throw new AttendanceDisputeError(
      'INVALID_STATE_TRANSITION',
      `Illegal attendance dispute transition from "${String(input.currentState)}" to "${String(input.targetState)}".`
    );
  }

  const disputeId = assertCleanId(input.disputeId, 'disputeId');
  const shiftId = assertCleanId(input.shiftId, 'shiftId');
  const workerRefId = assertCleanId(input.workerRefId, 'workerRefId');
  const makerRole = assertRole(input.makerRole, 'makerRole');
  const checkerRole = assertRole(input.checkerRole, 'checkerRole');
  const makerUserId = assertCleanId(input.makerUserId, 'makerUserId');
  const checkerUserId = assertCleanId(input.checkerUserId, 'checkerUserId');
  const checkerMfaVerified = assertStrictBoolean(
    input.checkerMfaVerified,
    'checkerMfaVerified'
  );

  const shiftEnd = parseStrictUtcIso(input.shiftEndUtcIso, 'shiftEndUtcIso');
  const filedAt = parseStrictUtcIso(input.filedAtUtcIso, 'filedAtUtcIso');
  const transitionedAt = parseStrictUtcIso(
    input.transitionedAtUtcIso,
    'transitionedAtUtcIso'
  );

  if (filedAt.ms < shiftEnd.ms || transitionedAt.ms < filedAt.ms) {
    throw new AttendanceDisputeError(
      'INVALID_TIMESTAMP',
      'Timestamps must satisfy shiftEndUtcIso <= filedAtUtcIso <= transitionedAtUtcIso.'
    );
  }

  if (
    typeof input.claimedMinutes !== 'number' ||
    !Number.isInteger(input.claimedMinutes) ||
    input.claimedMinutes <= 0
  ) {
    throw new AttendanceDisputeError(
      'INVALID_DURATION_MINUTES',
      'claimedMinutes must be a positive integer.'
    );
  }

  if (
    typeof input.proposedApprovedMinutes !== 'number' ||
    !Number.isInteger(input.proposedApprovedMinutes)
  ) {
    throw new AttendanceDisputeError(
      'INVALID_DURATION_MINUTES',
      'proposedApprovedMinutes must be an integer.'
    );
  }
  if (input.proposedApprovedMinutes < 0) {
    throw new AttendanceDisputeError(
      'NEGATIVE_PAYOUT_PROHIBITED',
      'Negative approved minutes or negative worker payout balances are prohibited.'
    );
  }

  if (typeof input.hourlyRatePaise !== 'bigint' || input.hourlyRatePaise <= 0n) {
    throw new AttendanceDisputeError(
      'NEGATIVE_PAYOUT_PROHIBITED',
      'hourlyRatePaise must be a strictly positive INR BigInt paise amount.'
    );
  }

  if (input.workerFeePaise !== undefined) {
    if (typeof input.workerFeePaise !== 'bigint' || input.workerFeePaise !== 0n) {
      throw new AttendanceDisputeError(
        'WORKER_FEE_PROHIBITED',
        'Worker fee invariant violated: workerFeePaise must strictly equal 0n.'
      );
    }
  }

  let normalizedEvidenceHash: string | null = null;
  if (input.evidenceSha256 !== undefined && input.evidenceSha256 !== null) {
    const cleanedHash = assertCleanId(input.evidenceSha256, 'evidenceSha256');
    if (!SHA256_HEX_REGEX.test(cleanedHash)) {
      throw new AttendanceDisputeError(
        'EVIDENCE_HASH_REQUIRED',
        'evidenceSha256 must be a valid 64-character SHA-256 hex digest.'
      );
    }
    normalizedEvidenceHash = cleanedHash.toLowerCase();
  }

  if (input.targetState === 'EVIDENCE_SUBMITTED' && !normalizedEvidenceHash) {
    throw new AttendanceDisputeError(
      'EVIDENCE_HASH_REQUIRED',
      'Transitioning to EVIDENCE_SUBMITTED requires a valid SHA-256 evidence digest.'
    );
  }

  const claimedPayoutPaise =
    (BigInt(input.claimedMinutes) * input.hourlyRatePaise) / 60n;
  const approvedPayoutPaise =
    (BigInt(input.proposedApprovedMinutes) * input.hourlyRatePaise) / 60n;
  const payoutDeltaPaise = approvedPayoutPaise - claimedPayoutPaise;
  const adjustmentMinutes = Math.abs(
    input.claimedMinutes - input.proposedApprovedMinutes
  );

  // Dual-control and evidence protection on wage reductions or terminal resolution:
  const isWageReduction = payoutDeltaPaise < 0n;
  const isResolving =
    input.targetState === 'RESOLVED_PAID' ||
    input.targetState === 'RESOLVED_UPHELD';

  if (isWageReduction) {
    if (!normalizedEvidenceHash) {
      throw new AttendanceDisputeError(
        'EVIDENCE_HASH_REQUIRED',
        'Wage reductions cannot proceed without an immutable SHA-256 evidence digest.'
      );
    }
    if (makerRole === 'BUYER' && checkerRole === 'BUYER') {
      throw new AttendanceDisputeError(
        'UNILATERAL_BUYER_CUT_BLOCKED',
        'Unilateral BUYER wage cuts are prohibited; independent AGENCY or ADMIN review is required.'
      );
    }
    // Wage reductions need independent AGENCY or ADMIN review, whatever the maker's role.
    if (checkerRole !== 'AGENCY' && checkerRole !== 'ADMIN') {
      throw new AttendanceDisputeError(
        'UNILATERAL_BUYER_CUT_BLOCKED',
        'Wage reductions require AGENCY or ADMIN checker review; BUYER checker approval is not sufficient.'
      );
    }
  }

  if (isResolving || isWageReduction) {
    // NFKC before case-folding so compatibility forms cannot pass as a distinct checker identity.
    if (makerUserId.normalize('NFKC').toLowerCase() === checkerUserId.normalize('NFKC').toLowerCase()) {
      throw new AttendanceDisputeError(
        'MAKER_CHECKER_VIOLATION',
        'Dual-control invariant violated: makerUserId and checkerUserId must differ.'
      );
    }
  }

  if (
    adjustmentMinutes > ADMIN_MFA_THRESHOLD_MINUTES &&
    (isResolving || isWageReduction)
  ) {
    if (checkerRole !== 'ADMIN' || !checkerMfaVerified) {
      throw new AttendanceDisputeError(
        'ADMIN_MFA_REQUIRED_FOR_GT_2H',
        'Adjustments exceeding 2 hours require ADMIN checker role with verified MFA step-up.'
      );
    }
  }

  const safeMetadata = sanitizeMetadata(input.metadata);
  const lateFilingSlaBreached = filedAt.ms - shiftEnd.ms > FILING_SLA_MS;
  const warningFlags: DisputeWarningFlag[] = [];
  if (lateFilingSlaBreached) {
    warningFlags.push('FILING_SLA_48H_EXCEEDED');
  }

  const metaCanonical = Array.from(safeMetadata.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join(',');

  const canonical = [
    disputeId,
    shiftId,
    workerRefId,
    input.currentState,
    input.targetState,
    shiftEnd.iso,
    filedAt.iso,
    transitionedAt.iso,
    String(lateFilingSlaBreached),
    String(input.claimedMinutes),
    String(input.proposedApprovedMinutes),
    input.hourlyRatePaise.toString(),
    claimedPayoutPaise.toString(),
    approvedPayoutPaise.toString(),
    payoutDeltaPaise.toString(),
    'WORKER_FEE:0',
    'WALLET_CUSTODY:false',
    normalizedEvidenceHash ?? 'NO_EVIDENCE',
    `${makerRole}:${makerUserId}`,
    `${checkerRole}:${checkerUserId}:MFA=${checkerMfaVerified}`,
    metaCanonical,
  ].join('|');

  const disputeReceiptSha256 = crypto
    .createHash('sha256')
    .update(canonical, 'utf8')
    .digest('hex');

  return Object.freeze({
    disputeId,
    shiftId,
    workerRefId,
    previousState: input.currentState,
    nextState: input.targetState,
    lateFilingSlaBreached,
    warningFlags: Object.freeze(warningFlags),
    claimedMinutes: input.claimedMinutes,
    approvedMinutes: input.proposedApprovedMinutes,
    adjustmentMinutes,
    claimedPayoutPaise,
    approvedPayoutPaise,
    payoutDeltaPaise,
    workerFeePaise: 0n,
    walletCustodyHeld: false,
    evidenceSha256: normalizedEvidenceHash,
    metadataCount: safeMetadata.size,
    disputeReceiptSha256,
  });
}
