/**
 * AtithiOps V4 — Zero-Dependency DPDP Act 2023 DSAR Workflow Guard & State Machine
 *
 * Enforces:
 *   1. Strict State Machine:
 *      SUBMITTED -> IDENTITY_PENDING -> IDENTITY_VERIFIED -> PROCESSING ->
 *      COMPLETED | LEGAL_HOLD_PARTIAL | REJECTED
 *   2. SLA Deadlines: 72h acknowledgement & 30d resolution tracking.
 *   3. Statutory Indian Retention Carve-Out: Tax / GST / EPFO / ESIC / Payroll /
 *      Audit ledgers stay retained as pseudonymized legal-hold records while
 *      contact, biometric, Aadhaar/PAN, bank, and UPI PII are redacted.
 *   4. Strict 4-Role RBAC (ADMIN, BUYER, AGENCY, WORKER ONLY — zero SYSTEM/OPERATOR):
 *      - WORKER / AGENCY act as self-request makers.
 *      - ADMIN / BUYER with recent MFA step-up act as checkers (maker !== checker).
 *   5. Duplicate request idempotency, malformed input rejection, PII scrubbing on
 *      all audit/log payloads, and deterministic canonical SHA-256 receipt digests.
 */

import crypto from 'node:crypto';

export const DPDP_DSAR_SCHEMA_VERSION = '1' as const;
export const DPDP_DSAR_DOMAIN_TAG = 'ATITHIOPS_V4_DPDP_DSAR_RECEIPT_V1' as const;

export const ALLOWED_DSAR_ROLES = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'] as const;
export const MAKER_DSAR_ROLES = ['WORKER', 'AGENCY'] as const;
export const CHECKER_DSAR_ROLES = ['ADMIN', 'BUYER'] as const;

export type DsarRole = (typeof ALLOWED_DSAR_ROLES)[number];
export type DsarRequestType = 'ACCESS' | 'CORRECTION' | 'ERASURE' | 'GRIEVANCE';
export type DsarState =
  | 'SUBMITTED'
  | 'IDENTITY_PENDING'
  | 'IDENTITY_VERIFIED'
  | 'PROCESSING'
  | 'COMPLETED'
  | 'LEGAL_HOLD_PARTIAL'
  | 'REJECTED';

export type RedactablePiiCategory =
  | 'CONTACT_PHONE_EMAIL'
  | 'BIOMETRIC_KYC_BLOB'
  | 'BANK_ACCOUNT_IFSC'
  | 'UPI_HANDLE'
  | 'PROFILE_ADDRESS';

export type StatutoryLedgerCategory =
  | 'GST_INVOICE_LEDGER'
  | 'TDS_TAX_LEDGER'
  | 'EPFO_ESIC_LEDGER'
  | 'PAYROLL_SETTLEMENT_LEDGER'
  | 'IMMUTABLE_AUDIT_LEDGER';

export const ALL_REDACTABLE_PII_CATEGORIES: readonly RedactablePiiCategory[] = [
  'CONTACT_PHONE_EMAIL',
  'BIOMETRIC_KYC_BLOB',
  'BANK_ACCOUNT_IFSC',
  'UPI_HANDLE',
  'PROFILE_ADDRESS',
];

export const ACK_SLA_HOURS = 72 as const;
export const RESOLUTION_SLA_DAYS = 30 as const;
export const MFA_STEP_UP_MAX_AGE_SECONDS = 900 as const;

export type DsarErrorCode =
  | 'MALFORMED_INPUT'
  | 'UNAUTHORIZED_ROLE'
  | 'MAKER_NOT_ALLOWED'
  | 'CHECKER_NOT_ALLOWED'
  | 'MAKER_CHECKER_CONFLICT'
  | 'MFA_STEP_UP_REQUIRED'
  | 'MFA_STEP_UP_EXPIRED'
  | 'INVALID_STATE_TRANSITION'
  | 'IDEMPOTENCY_CONFLICT'
  | 'RECEIPT_INTEGRITY_FAILED'
  | 'STATUTORY_RETENTION_REQUIRES_LEGAL_HOLD'
  | 'PII_REDACTION_INCOMPLETE'
  | 'NOT_FOUND';

export class DsarWorkflowError extends Error {
  readonly code: DsarErrorCode;

  constructor(code: DsarErrorCode, message: string) {
    super(message);
    this.name = 'DsarWorkflowError';
    this.code = code;
  }
}

export interface DsarActor {
  readonly actorId: string;
  readonly role: string;
  readonly tenantId: string;
  readonly mfaStepUpVerified?: boolean;
  readonly mfaVerifiedAtIso?: string;
}

export interface StatutoryRetentionRecord {
  readonly category: StatutoryLedgerCategory;
  readonly statutoryAct: string;
  readonly retentionYears: number;
  readonly pseudonymizedRef: string;
}

export interface CreateDsarRequestInput {
  readonly requestId: string;
  readonly idempotencyKey: string;
  readonly tenantId: string;
  readonly subjectPseudoId: string;
  readonly requestType: DsarRequestType;
  readonly maker: DsarActor;
  readonly summaryNote: string;
  readonly statutoryHoldCategories?: readonly StatutoryLedgerCategory[];
  readonly submittedAtIso: string;
}

export interface TransitionDsarInput {
  readonly targetState: Exclude<DsarState, 'SUBMITTED'>;
  readonly checker: DsarActor;
  readonly transitionedAtIso: string;
  readonly reasonNote: string;
  readonly redactedPiiCategories?: readonly RedactablePiiCategory[];
  readonly statutoryLedgers?: readonly StatutoryRetentionRecord[];
  readonly exportBundleDigestSha256?: string;
}

export interface DsarAuditEntry {
  readonly seq: number;
  readonly actorId: string;
  readonly actorRole: DsarRole;
  readonly fromState: DsarState | 'NONE';
  readonly toState: DsarState;
  readonly occurredAtIso: string;
  readonly scrubbedSummary: string;
  readonly mfaStepUpUsed: boolean;
}

export interface DsarSlaStatus {
  readonly ackDeadlineIso: string;
  readonly resolutionDeadlineIso: string;
  readonly ackElapsedHours: number;
  readonly resolutionElapsedDays: number;
  readonly ackBreached: boolean;
  readonly resolutionBreached: boolean;
  readonly slaVerdict: 'ON_TRACK' | 'ACK_SLA_BREACH' | 'RESOLUTION_SLA_BREACH' | 'BOTH_BREACHED';
}

export interface DsarRequestRecord {
  readonly schemaVersion: typeof DPDP_DSAR_SCHEMA_VERSION;
  readonly requestId: string;
  readonly idempotencyKey: string;
  readonly tenantId: string;
  readonly subjectPseudoId: string;
  readonly requestType: DsarRequestType;
  readonly state: DsarState;
  readonly makerActorId: string;
  readonly makerRole: DsarRole;
  readonly checkerActorId: string | null;
  readonly checkerRole: DsarRole | null;
  readonly submittedAtIso: string;
  readonly acknowledgedAtIso: string | null;
  readonly resolvedAtIso: string | null;
  readonly updatedAtIso: string;
  readonly ackDeadlineIso: string;
  readonly resolutionDeadlineIso: string;
  readonly statutoryHoldCategories: readonly StatutoryLedgerCategory[];
  readonly statutoryLedgersRetained: readonly StatutoryRetentionRecord[];
  readonly redactedPiiCategories: readonly RedactablePiiCategory[];
  readonly exportBundleDigestSha256: string | null;
  readonly auditLog: readonly DsarAuditEntry[];
  readonly receiptSha256: string;
}

export interface SubmitDsarOutcome {
  readonly created: boolean;
  readonly idempotentReplay: boolean;
  readonly record: DsarRequestRecord;
}

const VALID_ROLES_SET = new Set<string>(ALLOWED_DSAR_ROLES);
const MAKER_ROLES_SET = new Set<string>(MAKER_DSAR_ROLES);
const CHECKER_ROLES_SET = new Set<string>(CHECKER_DSAR_ROLES);
const VALID_REQUEST_TYPES = new Set<DsarRequestType>(['ACCESS', 'CORRECTION', 'ERASURE', 'GRIEVANCE']);
const VALID_STATUTORY_CATEGORIES = new Set<StatutoryLedgerCategory>([
  'GST_INVOICE_LEDGER',
  'TDS_TAX_LEDGER',
  'EPFO_ESIC_LEDGER',
  'PAYROLL_SETTLEMENT_LEDGER',
  'IMMUTABLE_AUDIT_LEDGER',
]);
const VALID_REDACT_CATEGORIES = new Set<RedactablePiiCategory>(ALL_REDACTABLE_PII_CATEGORIES);

const ALLOWED_TRANSITIONS: Readonly<Record<DsarState, readonly DsarState[]>> = {
  SUBMITTED: ['IDENTITY_PENDING'],
  IDENTITY_PENDING: ['IDENTITY_VERIFIED', 'REJECTED'],
  IDENTITY_VERIFIED: ['PROCESSING', 'REJECTED'],
  PROCESSING: ['COMPLETED', 'LEGAL_HOLD_PARTIAL', 'REJECTED'],
  COMPLETED: [],
  LEGAL_HOLD_PARTIAL: [],
  REJECTED: [],
};

const SAFE_TOKEN_RE = /^[A-Za-z0-9._:-]{3,96}$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;
const CONTROL_CHARS_RE = /[\r\n\0\x00-\x1f\x7f]/;

// PII scrubbing matchers
const AADHAAR_RE = /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g;
const PAN_RE = /\b[A-Z]{5}[0-9]{4}[A-Z]\b/g;
const IFSC_RE = /\b[A-Z]{4}0[A-Z0-9]{6}\b/g;
const UPI_RE =
  /\b[A-Za-z0-9._-]{2,}@(?:okicici|okaxis|oksbi|okhdfcbank|ybl|ibl|axl|paytm|upi|apl|icici|sbi|hdfcbank)\b/gi;
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const IN_PHONE_RE = /(?:\+?91[\s-]?)?\b[6-9]\d{9}\b/g;
const BANK_ACCT_RE = /\b\d{9,18}\b/g;

const SENSITIVE_FIELD_KEY_RE =
  /^(?:aadhaar|pan|phone|mobile|email|upi|vpa|bank|account|ifsc|biometric|address|fullName|secret|token)$/i;

export function scrubPiiText(raw: string): string {
  return raw
    .replace(CONTROL_CHARS_RE, ' ')
    .replace(AADHAAR_RE, '[REDACTED_AADHAAR]')
    .replace(PAN_RE, '[REDACTED_PAN]')
    .replace(IFSC_RE, '[REDACTED_IFSC]')
    .replace(UPI_RE, '[REDACTED_UPI]')
    .replace(EMAIL_RE, '[REDACTED_EMAIL]')
    .replace(IN_PHONE_RE, '[REDACTED_PHONE]')
    .replace(BANK_ACCT_RE, '[REDACTED_BANK_ACCT]')
    .trim();
}

export function scrubAuditPayload<T>(payload: T): T {
  if (payload === null || payload === undefined) {
    return payload;
  }
  if (typeof payload === 'string') {
    return scrubPiiText(payload) as unknown as T;
  }
  if (Array.isArray(payload)) {
    return payload.map((item) => scrubAuditPayload(item)) as unknown as T;
  }
  if (typeof payload === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(payload as Record<string, unknown>)) {
      const value = (payload as Record<string, unknown>)[key];
      if (SENSITIVE_FIELD_KEY_RE.test(key)) {
        out[key] = '[REDACTED_FIELD]';
      } else {
        out[key] = scrubAuditPayload(value);
      }
    }
    return out as T;
  }
  return payload;
}

export function containsRawPii(text: string): boolean {
  AADHAAR_RE.lastIndex = 0;
  PAN_RE.lastIndex = 0;
  IFSC_RE.lastIndex = 0;
  UPI_RE.lastIndex = 0;
  EMAIL_RE.lastIndex = 0;
  IN_PHONE_RE.lastIndex = 0;
  BANK_ACCT_RE.lastIndex = 0;
  return (
    AADHAAR_RE.test(text) ||
    PAN_RE.test(text) ||
    IFSC_RE.test(text) ||
    UPI_RE.test(text) ||
    EMAIL_RE.test(text) ||
    IN_PHONE_RE.test(text) ||
    BANK_ACCT_RE.test(text)
  );
}

function assertSafeIdentifier(value: unknown, field: string): string {
  if (typeof value !== 'string' || !SAFE_TOKEN_RE.test(value.trim())) {
    throw new DsarWorkflowError('MALFORMED_INPUT', `${field} must match safe identifier pattern.`);
  }
  return value.trim();
}

const STRICT_ISO_TS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

function assertIsoTimestampMs(value: unknown, field: string): { iso: string; ms: number } {
  // Strict ISO-8601 shape first: Date.parse alone accepts non-ISO strings such as "1" or "March 1 2027".
  if (typeof value !== 'string' || CONTROL_CHARS_RE.test(value) || !STRICT_ISO_TS_RE.test(value)) {
    throw new DsarWorkflowError('MALFORMED_INPUT', `${field} must be a valid ISO-8601 timestamp string.`);
  }
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) {
    throw new DsarWorkflowError('MALFORMED_INPUT', `${field} is not a parseable ISO-8601 date.`);
  }
  return { iso: new Date(ms).toISOString(), ms };
}

function assertRole(role: unknown, context: string): DsarRole {
  if (typeof role !== 'string' || !VALID_ROLES_SET.has(role)) {
    throw new DsarWorkflowError(
      'UNAUTHORIZED_ROLE',
      `Role '${String(role)}' is rejected for ${context}; only ADMIN, BUYER, AGENCY, WORKER are permitted.`,
    );
  }
  return role as DsarRole;
}

function canonicalSort(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalSort(item));
  }
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    const item = (value as Record<string, unknown>)[key];
    if (item !== undefined) {
      out[key] = canonicalSort(item);
    }
  }
  return out;
}

function computeReceiptSha256(recordWithoutDigest: Omit<DsarRequestRecord, 'receiptSha256'>): string {
  const canonicalJson = JSON.stringify(canonicalSort(recordWithoutDigest));
  return crypto
    .createHash('sha256')
    .update(DPDP_DSAR_DOMAIN_TAG, 'utf8')
    .update('\0', 'utf8')
    .update(canonicalJson, 'utf8')
    .digest('hex');
}

export function verifyDsarReceiptHash(record: DsarRequestRecord): boolean {
  if (!record || !SHA256_HEX_RE.test(record.receiptSha256)) {
    return false;
  }
  const { receiptSha256, ...body } = record;
  const expected = computeReceiptSha256(body);
  return crypto.timingSafeEqual(Buffer.from(expected, 'utf8'), Buffer.from(receiptSha256, 'utf8'));
}

export function evaluateDsarSla(record: DsarRequestRecord, asOfIso: string): DsarSlaStatus {
  const asOf = assertIsoTimestampMs(asOfIso, 'asOfIso');
  const submittedMs = Date.parse(record.submittedAtIso);
  const ackDeadlineMs = Date.parse(record.ackDeadlineIso);
  const resolutionDeadlineMs = Date.parse(record.resolutionDeadlineIso);

  const ackCheckMs = record.acknowledgedAtIso ? Date.parse(record.acknowledgedAtIso) : asOf.ms;
  const resolveCheckMs = record.resolvedAtIso ? Date.parse(record.resolvedAtIso) : asOf.ms;

  const ackElapsedHours = Math.max(0, Math.round(((ackCheckMs - submittedMs) / 3_600_000) * 100) / 100);
  const resolutionElapsedDays = Math.max(
    0,
    Math.round(((resolveCheckMs - submittedMs) / 86_400_000) * 100) / 100,
  );

  const ackBreached = ackCheckMs > ackDeadlineMs;
  const resolutionBreached = resolveCheckMs > resolutionDeadlineMs;

  let slaVerdict: DsarSlaStatus['slaVerdict'] = 'ON_TRACK';
  if (ackBreached && resolutionBreached) {
    slaVerdict = 'BOTH_BREACHED';
  } else if (ackBreached) {
    slaVerdict = 'ACK_SLA_BREACH';
  } else if (resolutionBreached) {
    slaVerdict = 'RESOLUTION_SLA_BREACH';
  }

  return {
    ackDeadlineIso: record.ackDeadlineIso,
    resolutionDeadlineIso: record.resolutionDeadlineIso,
    ackElapsedHours,
    resolutionElapsedDays,
    ackBreached,
    resolutionBreached,
    slaVerdict,
  };
}

/**
 * Creates a new DPDP DSAR request in `SUBMITTED` state or safely replays an
 * identical idempotent submission. Only `WORKER` or `AGENCY` makers allowed.
 */
export function submitDsarRequest(
  input: CreateDsarRequestInput,
  registryByKey?: Map<string, DsarRequestRecord>,
): SubmitDsarOutcome {
  if (!input || typeof input !== 'object') {
    throw new DsarWorkflowError('MALFORMED_INPUT', 'DSAR submission payload must be an object.');
  }

  const requestId = assertSafeIdentifier(input.requestId, 'requestId');
  const idempotencyKey = assertSafeIdentifier(input.idempotencyKey, 'idempotencyKey');
  const tenantId = assertSafeIdentifier(input.tenantId, 'tenantId');
  const subjectPseudoId = assertSafeIdentifier(input.subjectPseudoId, 'subjectPseudoId');

  if (!VALID_REQUEST_TYPES.has(input.requestType)) {
    throw new DsarWorkflowError('MALFORMED_INPUT', `Invalid requestType '${String(input.requestType)}'.`);
  }

  if (!input.maker || typeof input.maker !== 'object') {
    throw new DsarWorkflowError('MALFORMED_INPUT', 'maker actor metadata is required.');
  }
  const makerActorId = assertSafeIdentifier(input.maker.actorId, 'maker.actorId');
  const makerTenantId = assertSafeIdentifier(input.maker.tenantId, 'maker.tenantId');
  if (makerTenantId !== tenantId) {
    throw new DsarWorkflowError('MALFORMED_INPUT', 'Maker tenantId must match DSAR tenantId.');
  }

  const makerRole = assertRole(input.maker.role, 'maker');
  if (!MAKER_ROLES_SET.has(makerRole)) {
    throw new DsarWorkflowError(
      'MAKER_NOT_ALLOWED',
      `Role '${makerRole}' cannot submit self-service DSAR requests; only WORKER or AGENCY makers allowed.`,
    );
  }

  if (typeof input.summaryNote !== 'string' || input.summaryNote.trim().length < 3 || input.summaryNote.length > 500) {
    throw new DsarWorkflowError('MALFORMED_INPUT', 'summaryNote must be a string between 3 and 500 characters.');
  }
  const scrubbedSummary = scrubPiiText(input.summaryNote);

  const submitted = assertIsoTimestampMs(input.submittedAtIso, 'submittedAtIso');
  const ackDeadlineIso = new Date(submitted.ms + ACK_SLA_HOURS * 3_600_000).toISOString();
  const resolutionDeadlineIso = new Date(submitted.ms + RESOLUTION_SLA_DAYS * 86_400_000).toISOString();

  const holdCategories: StatutoryLedgerCategory[] = [];
  if (input.statutoryHoldCategories !== undefined) {
    if (!Array.isArray(input.statutoryHoldCategories)) {
      throw new DsarWorkflowError('MALFORMED_INPUT', 'statutoryHoldCategories must be an array.');
    }
    for (const cat of input.statutoryHoldCategories) {
      if (!VALID_STATUTORY_CATEGORIES.has(cat)) {
        throw new DsarWorkflowError('MALFORMED_INPUT', `Invalid statutory hold category '${String(cat)}'.`);
      }
      if (!holdCategories.includes(cat)) {
        holdCategories.push(cat);
      }
    }
    holdCategories.sort();
  }

  const compositeIdemKey = `${tenantId}:${subjectPseudoId}:${idempotencyKey}`;
  if (registryByKey && registryByKey.has(compositeIdemKey)) {
    const existing = registryByKey.get(compositeIdemKey)!;
    if (
      existing.requestId !== requestId ||
      existing.requestType !== input.requestType ||
      existing.makerActorId !== makerActorId ||
      JSON.stringify(existing.statutoryHoldCategories) !== JSON.stringify(holdCategories)
    ) {
      throw new DsarWorkflowError(
        'IDEMPOTENCY_CONFLICT',
        `Idempotency key '${idempotencyKey}' already bound to incompatible DSAR payload.`,
      );
    }
    return {
      created: false,
      idempotentReplay: true,
      record: existing,
    };
  }

  const body: Omit<DsarRequestRecord, 'receiptSha256'> = {
    schemaVersion: DPDP_DSAR_SCHEMA_VERSION,
    requestId,
    idempotencyKey,
    tenantId,
    subjectPseudoId,
    requestType: input.requestType,
    state: 'SUBMITTED',
    makerActorId,
    makerRole,
    checkerActorId: null,
    checkerRole: null,
    submittedAtIso: submitted.iso,
    acknowledgedAtIso: null,
    resolvedAtIso: null,
    updatedAtIso: submitted.iso,
    ackDeadlineIso,
    resolutionDeadlineIso,
    statutoryHoldCategories: holdCategories,
    statutoryLedgersRetained: [],
    redactedPiiCategories: [],
    exportBundleDigestSha256: null,
    auditLog: [
      {
        seq: 1,
        actorId: makerActorId,
        actorRole: makerRole,
        fromState: 'NONE',
        toState: 'SUBMITTED',
        occurredAtIso: submitted.iso,
        scrubbedSummary,
        mfaStepUpUsed: false,
      },
    ],
  };

  const record: DsarRequestRecord = {
    ...body,
    receiptSha256: computeReceiptSha256(body),
  };

  if (registryByKey) {
    registryByKey.set(compositeIdemKey, record);
  }

  return {
    created: true,
    idempotentReplay: false,
    record,
  };
}

/**
 * Transitions an existing DSAR record with strict state machine, 4-role RBAC,
 * maker !== checker, MFA step-up recency, statutory retention carve-out, and
 * scrubbed audit trail guarantees.
 */
export function transitionDsarWorkflow(
  current: DsarRequestRecord,
  input: TransitionDsarInput,
): DsarRequestRecord {
  if (!current || typeof current !== 'object' || !input || typeof input !== 'object') {
    throw new DsarWorkflowError('MALFORMED_INPUT', 'Current DSAR record and transition payload are required.');
  }

  // Integrity first: never re-seal a record whose receipt no longer matches its content.
  if (!verifyDsarReceiptHash(current)) {
    throw new DsarWorkflowError(
      'RECEIPT_INTEGRITY_FAILED',
      `DSAR '${String(current.requestId)}' receipt does not match its content; transition refused.`,
    );
  }

  const allowedNext: readonly DsarState[] = Object.prototype.hasOwnProperty.call(ALLOWED_TRANSITIONS, current.state)
    ? ALLOWED_TRANSITIONS[current.state]
    : [];
  if (!allowedNext.includes(input.targetState)) {
    throw new DsarWorkflowError(
      'INVALID_STATE_TRANSITION',
      `Transition '${current.state}' -> '${input.targetState}' is forbidden.`,
    );
  }

  if (!input.checker || typeof input.checker !== 'object') {
    throw new DsarWorkflowError('MALFORMED_INPUT', 'checker actor metadata is required.');
  }

  const checkerActorId = assertSafeIdentifier(input.checker.actorId, 'checker.actorId');
  const checkerTenantId = assertSafeIdentifier(input.checker.tenantId, 'checker.tenantId');
  if (checkerTenantId !== current.tenantId) {
    throw new DsarWorkflowError('MALFORMED_INPUT', 'Checker tenantId does not match DSAR tenantId.');
  }

  const checkerRole = assertRole(input.checker.role, 'checker');
  if (!CHECKER_ROLES_SET.has(checkerRole)) {
    throw new DsarWorkflowError(
      'CHECKER_NOT_ALLOWED',
      `Role '${checkerRole}' cannot approve/transition DSAR state; ADMIN or BUYER required.`,
    );
  }

  if (checkerActorId.toLowerCase() === current.makerActorId.toLowerCase()) {
    throw new DsarWorkflowError(
      'MAKER_CHECKER_CONFLICT',
      `Maker '${current.makerActorId}' cannot act as checker on their own DSAR request.`,
    );
  }

  const transitioned = assertIsoTimestampMs(input.transitionedAtIso, 'transitionedAtIso');
  if (transitioned.ms < Date.parse(current.updatedAtIso)) {
    throw new DsarWorkflowError('MALFORMED_INPUT', 'transitionedAtIso cannot precede current updatedAtIso.');
  }

  if (input.checker.mfaStepUpVerified !== true || !input.checker.mfaVerifiedAtIso) {
    throw new DsarWorkflowError(
      'MFA_STEP_UP_REQUIRED',
      'Checker action requires mfaStepUpVerified === true and a recent mfaVerifiedAtIso.',
    );
  }
  const mfaAt = assertIsoTimestampMs(input.checker.mfaVerifiedAtIso, 'checker.mfaVerifiedAtIso');
  const mfaAgeSeconds = (transitioned.ms - mfaAt.ms) / 1000;
  if (mfaAgeSeconds < 0 || mfaAgeSeconds > MFA_STEP_UP_MAX_AGE_SECONDS) {
    throw new DsarWorkflowError(
      'MFA_STEP_UP_EXPIRED',
      `Checker MFA step-up expired or post-dated (ageSeconds=${Math.round(mfaAgeSeconds)}).`,
    );
  }

  if (typeof input.reasonNote !== 'string' || input.reasonNote.trim().length < 3 || input.reasonNote.length > 500) {
    throw new DsarWorkflowError('MALFORMED_INPUT', 'reasonNote must be between 3 and 500 characters.');
  }
  const scrubbedReason = scrubPiiText(input.reasonNote);

  let redactedPiiCategories = current.redactedPiiCategories;
  let statutoryLedgersRetained = current.statutoryLedgersRetained;
  let exportBundleDigestSha256 = current.exportBundleDigestSha256;

  if (input.targetState === 'COMPLETED' && current.requestType === 'ACCESS') {
    if (!input.exportBundleDigestSha256 || !SHA256_HEX_RE.test(input.exportBundleDigestSha256)) {
      throw new DsarWorkflowError(
        'MALFORMED_INPUT',
        'ACCESS completion requires a valid 64-hex exportBundleDigestSha256.',
      );
    }
    exportBundleDigestSha256 = input.exportBundleDigestSha256.toLowerCase();
  }

  if (
    current.requestType === 'ERASURE' &&
    (input.targetState === 'COMPLETED' || input.targetState === 'LEGAL_HOLD_PARTIAL')
  ) {
    const hasStatutoryHold =
      current.statutoryHoldCategories.length > 0 ||
      (Array.isArray(input.statutoryLedgers) && input.statutoryLedgers.length > 0);

    if (hasStatutoryHold && input.targetState === 'COMPLETED') {
      throw new DsarWorkflowError(
        'STATUTORY_RETENTION_REQUIRES_LEGAL_HOLD',
        'Cannot transition ERASURE with active statutory GST/EPFO/tax/audit ledgers to COMPLETED; use LEGAL_HOLD_PARTIAL.',
      );
    }

    const incomingRedacted = input.redactedPiiCategories ?? [];
    for (const cat of incomingRedacted) {
      if (!VALID_REDACT_CATEGORIES.has(cat)) {
        throw new DsarWorkflowError('MALFORMED_INPUT', `Unknown PII redaction category '${String(cat)}'.`);
      }
    }
    const redactedSet = new Set(incomingRedacted);
    for (const requiredCat of ALL_REDACTABLE_PII_CATEGORIES) {
      if (!redactedSet.has(requiredCat)) {
        throw new DsarWorkflowError(
          'PII_REDACTION_INCOMPLETE',
          `ERASURE finalization requires redacting '${requiredCat}' before completion.`,
        );
      }
    }
    redactedPiiCategories = [...redactedSet].sort();

    if (input.targetState === 'LEGAL_HOLD_PARTIAL') {
      if (!Array.isArray(input.statutoryLedgers) || input.statutoryLedgers.length === 0) {
        throw new DsarWorkflowError(
          'MALFORMED_INPUT',
          'LEGAL_HOLD_PARTIAL requires pseudonymized statutoryLedgers records.',
        );
      }
      const validatedLedgers: StatutoryRetentionRecord[] = [];
      for (const rec of input.statutoryLedgers) {
        if (
          !rec ||
          !VALID_STATUTORY_CATEGORIES.has(rec.category) ||
          typeof rec.statutoryAct !== 'string' ||
          rec.statutoryAct.trim().length < 3 ||
          !Number.isSafeInteger(rec.retentionYears) ||
          rec.retentionYears < 1 ||
          rec.retentionYears > 15 ||
          !SAFE_TOKEN_RE.test(rec.pseudonymizedRef)
        ) {
          throw new DsarWorkflowError(
            'MALFORMED_INPUT',
            'Each statutory ledger hold record requires valid category, act, retentionYears (1..15), and safe pseudonymizedRef.',
          );
        }
        if (containsRawPii(rec.pseudonymizedRef) || containsRawPii(rec.statutoryAct)) {
          throw new DsarWorkflowError(
            'MALFORMED_INPUT',
            'Statutory retention metadata must stay strictly pseudonymized with zero raw PII.',
          );
        }
        validatedLedgers.push({
          category: rec.category,
          statutoryAct: scrubPiiText(rec.statutoryAct),
          retentionYears: rec.retentionYears,
          pseudonymizedRef: rec.pseudonymizedRef.trim(),
        });
      }
      const retainedCategories = new Set(validatedLedgers.map((l) => l.category));
      const uncovered = current.statutoryHoldCategories.filter((cat) => !retainedCategories.has(cat));
      if (uncovered.length > 0) {
        throw new DsarWorkflowError(
          'STATUTORY_RETENTION_REQUIRES_LEGAL_HOLD',
          `LEGAL_HOLD_PARTIAL must retain a pseudonymized ledger for every declared statutory hold; missing: ${uncovered.join(', ')}.`,
        );
      }
      statutoryLedgersRetained = validatedLedgers.sort((a, b) => a.category.localeCompare(b.category));
    }
  }

  const acknowledgedAtIso =
    current.acknowledgedAtIso ?? (input.targetState === 'IDENTITY_PENDING' ? transitioned.iso : null);
  const isTerminal =
    input.targetState === 'COMPLETED' ||
    input.targetState === 'LEGAL_HOLD_PARTIAL' ||
    input.targetState === 'REJECTED';
  const resolvedAtIso = isTerminal ? transitioned.iso : null;

  const nextAudit: DsarAuditEntry = {
    seq: current.auditLog.length + 1,
    actorId: checkerActorId,
    actorRole: checkerRole,
    fromState: current.state,
    toState: input.targetState,
    occurredAtIso: transitioned.iso,
    scrubbedSummary: scrubbedReason,
    mfaStepUpUsed: true,
  };

  const { receiptSha256: _prevReceipt, ...currentWithoutDigest } = current;

  const nextBody: Omit<DsarRequestRecord, 'receiptSha256'> = {
    ...currentWithoutDigest,
    state: input.targetState,
    checkerActorId,
    checkerRole,
    acknowledgedAtIso,
    resolvedAtIso,
    updatedAtIso: transitioned.iso,
    statutoryLedgersRetained,
    redactedPiiCategories,
    exportBundleDigestSha256,
    auditLog: [...current.auditLog, nextAudit],
  };

  return {
    ...nextBody,
    receiptSha256: computeReceiptSha256(nextBody),
  };
}
