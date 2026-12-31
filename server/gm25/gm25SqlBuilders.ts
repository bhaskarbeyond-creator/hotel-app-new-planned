/**
 * AtithiOps V4 — GM25 Pure Parameterized PostgreSQL 16 SQL Builders
 *
 * Security & Concurrency Guarantees:
 *   - Pure parameterized (`$1..$N`) SQL query builders returning `{ text, values }`:
 *     ZERO caller value interpolation inside SQL text!
 *   - Mandatory `tenant_id = $...` predicate on EVERY tenant-owned SELECT / INSERT / UPDATE.
 *   - Optimistic CAS locking (`AND version = $...`) on mid-event seat swaps.
 *   - Idempotent `ON CONFLICT (...) DO NOTHING` inserts on webhook, public intake,
 *     hash-chained ledger, and supervised recovery writes.
 *   - Strict decimal-string / BigInt paise binding (rejects JS `Number`, floats, NaN,
 *     and scientific notation fail-closed) + immutable `worker_fee_paise = 0` invariant.
 */

import type {
  Gm25LedgerEventInsert,
  Gm25PublicIntakeInsert,
  Gm25SeatSwapCasUpdateInput,
  Gm25SupervisedRecoveryInsert,
  Gm25WebhookIdempotencyInsert,
  PaiseDecimalString,
  ParameterizedSqlQuery,
} from './gm25PgStoreInterfaces';

export type Gm25SqlBuilderErrorCode =
  | 'INVALID_TENANT_ID'
  | 'INVALID_PAISE_AMOUNT'
  | 'WORKER_FEE_FORBIDDEN'
  | 'INVALID_CAS_VERSION'
  | 'INVALID_SEQUENCE'
  | 'INVALID_HASH'
  | 'INVALID_TIMESTAMP'
  | 'SELF_SUPERVISION_FORBIDDEN'
  | 'WORKER_CONSENT_REQUIRED'
  | 'UNMASKED_PII_REJECTED'
  | 'INVALID_INPUT';

export class Gm25SqlBuilderError extends Error {
  readonly code: Gm25SqlBuilderErrorCode;

  constructor(code: Gm25SqlBuilderErrorCode, message: string) {
    super(message);
    this.name = 'Gm25SqlBuilderError';
    this.code = code;
  }
}

const STRICT_UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-7][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;
const SIGNED_DECIMAL_INT_REGEX = /^-?\d{1,20}$/;
const UNSIGNED_DECIMAL_INT_REGEX = /^\d{1,20}$/;
const ISO_TS_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;

// Raw PII detection for public intake & recovery notes
const RAW_MOBILE_REGEX = /(?:\+91[-\s]?)?[6-9]\d{9}\b/;
const RAW_12_DIGIT_REGEX = /\b\d{4}[-\s]?\d{4}[-\s]?\d{4}\b|\b\d{12}\b/;
const RAW_PAN_REGEX = /\b[A-Z]{5}\d{4}[A-Z]\b/i;
const RAW_UNMASKED_EMAIL_REGEX = /\b[A-Z0-9._%+-]{3,}@[A-Z0-9.-]+\.[A-Z]{2,}\b/i;

function assertTenantUuid(tenantId: unknown): string {
  if (typeof tenantId !== 'string' || !STRICT_UUID_REGEX.test(tenantId.trim())) {
    throw new Gm25SqlBuilderError(
      'INVALID_TENANT_ID',
      'Mandatory tenant_id must be a valid RFC-4122/9562 UUID (v1-v7)'
    );
  }
  return tenantId.trim().toLowerCase();
}

function assertNonEmptyText(
  value: unknown,
  fieldName: string,
  maxLength = 256
): string {
  if (typeof value !== 'string') {
    throw new Gm25SqlBuilderError('INVALID_INPUT', `${fieldName} must be a non-empty string`);
  }
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > maxLength) {
    throw new Gm25SqlBuilderError(
      'INVALID_INPUT',
      `${fieldName} must be between 1 and ${maxLength} characters`
    );
  }
  if (trimmed.includes('\u0000')) {
    throw new Gm25SqlBuilderError('INVALID_INPUT', `${fieldName} must not contain NUL bytes`);
  }
  return trimmed;
}

function assertSha256Hex(value: unknown, fieldName: string): string {
  if (typeof value !== 'string' || !SHA256_HEX_REGEX.test(value.trim().toLowerCase())) {
    throw new Gm25SqlBuilderError(
      'INVALID_HASH',
      `${fieldName} must be a 64-character lowercase SHA-256 hex digest`
    );
  }
  return value.trim().toLowerCase();
}

function assertIsoTimestamp(value: unknown, fieldName: string): string {
  if (typeof value !== 'string') {
    throw new Gm25SqlBuilderError('INVALID_TIMESTAMP', `${fieldName} must be an ISO-8601 string`);
  }
  const trimmed = value.trim();
  if (!ISO_TS_REGEX.test(trimmed) || !Number.isFinite(Date.parse(trimmed))) {
    throw new Gm25SqlBuilderError(
      'INVALID_TIMESTAMP',
      `${fieldName} must be a valid ISO-8601 timestamp with explicit timezone`
    );
  }
  return trimmed;
}

function assertSafeEpochMs(value: unknown, fieldName: string): string {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Gm25SqlBuilderError(
      'INVALID_TIMESTAMP',
      `${fieldName} must be a non-negative safe integer epoch millisecond`
    );
  }
  return BigInt(value).toString();
}

/**
 * Strictly binds a monetary paise value as an exact PostgreSQL BIGINT decimal string.
 * Rejects JS `Number` (including integers/floats/NaN/Infinity), decimal points, and
 * scientific notation fail-closed.
 */
export function bindPaiseDecimalString(
  amount: unknown,
  fieldName = 'amountPaise',
  options: { readonly allowNegative?: boolean } = {}
): PaiseDecimalString {
  const allowNegative = options.allowNegative ?? false;
  if (typeof amount === 'bigint') {
    if ((!allowNegative && amount < 0n) || amount < -9223372036854775808n || amount > 9223372036854775807n) {
      throw new Gm25SqlBuilderError(
        'INVALID_PAISE_AMOUNT',
        `${fieldName} outside allowed PostgreSQL BIGINT range`
      );
    }
    return amount.toString() as PaiseDecimalString;
  }
  if (typeof amount === 'string') {
    // Reject whitespace padding, floats, scientific notation, underscores, or hex
    const pattern = allowNegative ? SIGNED_DECIMAL_INT_REGEX : UNSIGNED_DECIMAL_INT_REGEX;
    if (!pattern.test(amount)) {
      throw new Gm25SqlBuilderError(
        'INVALID_PAISE_AMOUNT',
        `${fieldName} string must be an exact decimal integer in paise (no floats, whitespace, or exponent notation)`
      );
    }
    return bindPaiseDecimalString(BigInt(amount), fieldName, options);
  }
  throw new Gm25SqlBuilderError(
    'INVALID_PAISE_AMOUNT',
    `${fieldName} must be a bigint or exact integer decimal string (JS Number rejected)`
  );
}

function assertZeroWorkerFee(value: unknown): '0' {
  let bound: PaiseDecimalString;
  try {
    bound = bindPaiseDecimalString(value, 'workerFeePaise', { allowNegative: false });
  } catch {
    throw new Gm25SqlBuilderError(
      'WORKER_FEE_FORBIDDEN',
      'Zero-fee worker invariant violated: workerFeePaise must strictly equal 0n or "0"'
    );
  }
  if (bound !== '0') {
    throw new Gm25SqlBuilderError(
      'WORKER_FEE_FORBIDDEN',
      'Zero-fee worker invariant violated: workerFeePaise must strictly equal 0n or "0"'
    );
  }
  return '0';
}

function assertNoRawPii(text: string, fieldName: string): void {
  if (
    RAW_MOBILE_REGEX.test(text) ||
    RAW_12_DIGIT_REGEX.test(text) ||
    RAW_PAN_REGEX.test(text)
  ) {
    throw new Gm25SqlBuilderError(
      'UNMASKED_PII_REJECTED',
      `${fieldName} must not contain raw unmasked mobile, Aadhaar/UAN, or PAN identifiers`
    );
  }
}

/**
 * Verifies SQL placeholder hygiene: every `$k` placeholder in `query.text` must
 * be strictly contiguous `$1..$N` matching `query.values.length`.
 */
export function assertContiguousPlaceholders(query: ParameterizedSqlQuery): void {
  const matches = Array.from(query.text.matchAll(/\$(\d+)/g)).map((m) => Number(m[1]));
  const uniqueSorted = Array.from(new Set(matches)).sort((a, b) => a - b);
  if (uniqueSorted.length !== query.values.length) {
    throw new Gm25SqlBuilderError(
      'INVALID_INPUT',
      `Placeholder count (${uniqueSorted.length}) does not match values length (${query.values.length})`
    );
  }
  for (let i = 0; i < uniqueSorted.length; i += 1) {
    if (uniqueSorted[i] !== i + 1) {
      throw new Gm25SqlBuilderError(
        'INVALID_INPUT',
        `Non-contiguous SQL placeholder $${uniqueSorted[i]} at index ${i}`
      );
    }
  }
}

function freezeQuery(
  text: string,
  values: ReadonlyArray<string | number | boolean | null>
): ParameterizedSqlQuery {
  const q: ParameterizedSqlQuery = Object.freeze({
    text: text.trim(),
    values: Object.freeze([...values]),
  });
  assertContiguousPlaceholders(q);
  return q;
}

// ── 1. WEBHOOK IDEMPOTENCY SQL BUILDERS ──

export function buildInsertWebhookIdempotencySql(
  input: Gm25WebhookIdempotencyInsert
): ParameterizedSqlQuery {
  const tenantId = assertTenantUuid(input.tenantId);
  const webhookId = assertNonEmptyText(input.webhookId, 'webhookId', 128);
  const provider = assertNonEmptyText(input.provider, 'provider', 32);
  const eventType = assertNonEmptyText(input.eventType, 'eventType', 64);
  const utrReference = assertNonEmptyText(input.utrReference, 'utrReference', 128);
  const idempotencyKey = assertNonEmptyText(input.idempotencyKey, 'idempotencyKey', 128);
  const amountPaise = bindPaiseDecimalString(input.amountPaise, 'amountPaise', {
    allowNegative: false,
  });
  const workerFeePaise = assertZeroWorkerFee(input.workerFeePaise);
  const payloadSha256 = assertSha256Hex(input.payloadSha256, 'payloadSha256');
  const status = input.status === 'PROCESSED' || input.status === 'REJECTED' ? input.status : null;
  if (!status) {
    throw new Gm25SqlBuilderError('INVALID_INPUT', 'Invalid webhook status');
  }
  const receivedAtIso = assertIsoTimestamp(input.receivedAtIso, 'receivedAtIso');

  const text = `
INSERT INTO public.gm25_webhook_idempotency (
  tenant_id,
  webhook_id,
  provider,
  event_type,
  utr_reference,
  idempotency_key,
  amount_paise,
  worker_fee_paise,
  payload_sha256,
  status,
  received_at
)
VALUES ($1, $2, $3, $4, $5, $6, $7::BIGINT, $8::BIGINT, $9, $10, $11::TIMESTAMPTZ)
ON CONFLICT (tenant_id, provider, utr_reference, idempotency_key) DO NOTHING
RETURNING
  tenant_id,
  webhook_id,
  provider,
  event_type,
  utr_reference,
  idempotency_key,
  amount_paise::TEXT AS amount_paise,
  worker_fee_paise::TEXT AS worker_fee_paise,
  payload_sha256,
  status,
  received_at;
`;

  return freezeQuery(text, [
    tenantId,
    webhookId,
    provider,
    eventType,
    utrReference,
    idempotencyKey,
    amountPaise,
    workerFeePaise,
    payloadSha256,
    status,
    receivedAtIso,
  ]);
}

export function buildFindWebhookByUtrOrKeySql(
  tenantIdInput: string,
  utrReferenceInput: string,
  idempotencyKeyInput: string
): ParameterizedSqlQuery {
  const tenantId = assertTenantUuid(tenantIdInput);
  const utrReference = assertNonEmptyText(utrReferenceInput, 'utrReference', 128);
  const idempotencyKey = assertNonEmptyText(idempotencyKeyInput, 'idempotencyKey', 128);

  const text = `
SELECT
  tenant_id,
  webhook_id,
  provider,
  event_type,
  utr_reference,
  idempotency_key,
  amount_paise::TEXT AS amount_paise,
  worker_fee_paise::TEXT AS worker_fee_paise,
  payload_sha256,
  status,
  received_at
FROM public.gm25_webhook_idempotency
WHERE tenant_id = $1
  AND (utr_reference = $2 OR idempotency_key = $3)
ORDER BY received_at DESC
LIMIT 1;
`;

  return freezeQuery(text, [tenantId, utrReference, idempotencyKey]);
}

// ── 2. PUBLIC INTAKE SUBMISSIONS SQL BUILDERS ──

export function buildInsertPublicIntakeSql(
  input: Gm25PublicIntakeInsert
): ParameterizedSqlQuery {
  const intakeId = assertNonEmptyText(input.intakeId, 'intakeId', 128);
  const submissionType =
    input.submissionType === 'DEMO_REQUEST' || input.submissionType === 'SUPPORT_TICKET'
      ? input.submissionType
      : null;
  if (!submissionType) {
    throw new Gm25SqlBuilderError('INVALID_INPUT', 'Invalid public intake submissionType');
  }
  const requesterRole = assertNonEmptyText(input.requesterRole, 'requesterRole', 24);
  const organizationName = assertNonEmptyText(input.organizationName, 'organizationName', 160);
  const cityCode = assertNonEmptyText(input.cityCode, 'cityCode', 16).toUpperCase();
  const contactPhoneMasked = assertNonEmptyText(input.contactPhoneMasked, 'contactPhoneMasked', 32);
  assertNoRawPii(contactPhoneMasked, 'contactPhoneMasked');
  if (!/[X*]{4,}/.test(contactPhoneMasked)) {
    throw new Gm25SqlBuilderError(
      'UNMASKED_PII_REJECTED',
      'contactPhoneMasked must be pre-masked (e.g. +91-XXXXXX3210)'
    );
  }

  let contactEmailMasked: string | null = null;
  if (input.contactEmailMasked !== null) {
    const email = assertNonEmptyText(input.contactEmailMasked, 'contactEmailMasked', 128);
    if (RAW_UNMASKED_EMAIL_REGEX.test(email) && !email.includes('***')) {
      throw new Gm25SqlBuilderError(
        'UNMASKED_PII_REJECTED',
        'contactEmailMasked must be masked with *** before storage'
      );
    }
    contactEmailMasked = email;
  }

  const contactHashSha256 = assertSha256Hex(input.contactHashSha256, 'contactHashSha256');
  const summaryNote = assertNonEmptyText(input.summaryNote, 'summaryNote', 500);
  assertNoRawPii(summaryNote, 'summaryNote');
  const locale = assertNonEmptyText(input.locale, 'locale', 8).toLowerCase();
  const idempotencyKey = assertNonEmptyText(input.idempotencyKey, 'idempotencyKey', 128);
  const submittedAtIso = assertIsoTimestamp(input.submittedAtIso, 'submittedAtIso');

  const text = `
INSERT INTO public.gm25_public_intake_submissions (
  intake_id,
  submission_type,
  requester_role,
  organization_name,
  city_code,
  contact_phone_masked,
  contact_email_masked,
  contact_hash_sha256,
  summary_note,
  locale,
  idempotency_key,
  submitted_at
)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::TIMESTAMPTZ)
ON CONFLICT (idempotency_key) DO NOTHING
RETURNING
  intake_id,
  submission_type,
  requester_role,
  organization_name,
  city_code,
  contact_phone_masked,
  contact_email_masked,
  contact_hash_sha256,
  summary_note,
  locale,
  idempotency_key,
  submitted_at;
`;

  return freezeQuery(text, [
    intakeId,
    submissionType,
    requesterRole,
    organizationName,
    cityCode,
    contactPhoneMasked,
    contactEmailMasked,
    contactHashSha256,
    summaryNote,
    locale,
    idempotencyKey,
    submittedAtIso,
  ]);
}

export function buildFindPublicIntakeByKeySql(idempotencyKeyInput: string): ParameterizedSqlQuery {
  const idempotencyKey = assertNonEmptyText(idempotencyKeyInput, 'idempotencyKey', 128);
  const text = `
SELECT
  intake_id,
  submission_type,
  requester_role,
  organization_name,
  city_code,
  contact_phone_masked,
  contact_email_masked,
  contact_hash_sha256,
  summary_note,
  locale,
  idempotency_key,
  submitted_at
FROM public.gm25_public_intake_submissions
WHERE idempotency_key = $1
LIMIT 1;
`;
  return freezeQuery(text, [idempotencyKey]);
}

// ── 3. APPEND-ONLY HASH-CHAINED EVENT LEDGER SQL BUILDERS ──

export function buildAppendLedgerEventSql(
  input: Gm25LedgerEventInsert
): ParameterizedSqlQuery {
  const tenantId = assertTenantUuid(input.tenantId);
  const eventId = assertNonEmptyText(input.eventId, 'eventId', 128);
  const bookingId = assertNonEmptyText(input.bookingId, 'bookingId', 128);
  if (!Number.isSafeInteger(input.seq) || input.seq < 1) {
    throw new Gm25SqlBuilderError(
      'INVALID_SEQUENCE',
      'Ledger seq must be a positive safe integer (>= 1)'
    );
  }
  const eventType = assertNonEmptyText(input.eventType, 'eventType', 64);
  const actorUserId = assertNonEmptyText(input.actorUserId, 'actorUserId', 128);
  const actorRole = assertNonEmptyText(input.actorRole, 'actorRole', 32);
  const prevHash = assertSha256Hex(input.prevHash, 'prevHash');
  const payloadHash = assertSha256Hex(input.payloadHash, 'payloadHash');
  const amountDeltaPaise = bindPaiseDecimalString(input.amountDeltaPaise, 'amountDeltaPaise', {
    allowNegative: true,
  });
  const workerFeePaise = assertZeroWorkerFee(input.workerFeePaise);
  const occurredAtIso = assertIsoTimestamp(input.occurredAtIso, 'occurredAtIso');

  const text = `
INSERT INTO public.gm25_event_ledger_chain (
  tenant_id,
  event_id,
  booking_id,
  seq,
  event_type,
  actor_user_id,
  actor_role,
  prev_hash,
  payload_hash,
  amount_delta_paise,
  worker_fee_paise,
  occurred_at
)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::BIGINT, $11::BIGINT, $12::TIMESTAMPTZ)
ON CONFLICT (tenant_id, booking_id, seq) DO NOTHING
RETURNING
  tenant_id,
  event_id,
  booking_id,
  seq,
  event_type,
  actor_user_id,
  actor_role,
  prev_hash,
  payload_hash,
  amount_delta_paise::TEXT AS amount_delta_paise,
  worker_fee_paise::TEXT AS worker_fee_paise,
  occurred_at;
`;

  return freezeQuery(text, [
    tenantId,
    eventId,
    bookingId,
    input.seq,
    eventType,
    actorUserId,
    actorRole,
    prevHash,
    payloadHash,
    amountDeltaPaise,
    workerFeePaise,
    occurredAtIso,
  ]);
}

export function buildListLedgerEventsByBookingSql(
  tenantIdInput: string,
  bookingIdInput: string,
  afterSeq = 0
): ParameterizedSqlQuery {
  const tenantId = assertTenantUuid(tenantIdInput);
  const bookingId = assertNonEmptyText(bookingIdInput, 'bookingId', 128);
  if (!Number.isSafeInteger(afterSeq) || afterSeq < 0) {
    throw new Gm25SqlBuilderError(
      'INVALID_SEQUENCE',
      'afterSeq must be a non-negative safe integer'
    );
  }

  const text = `
SELECT
  tenant_id,
  event_id,
  booking_id,
  seq,
  event_type,
  actor_user_id,
  actor_role,
  prev_hash,
  payload_hash,
  amount_delta_paise::TEXT AS amount_delta_paise,
  worker_fee_paise::TEXT AS worker_fee_paise,
  occurred_at
FROM public.gm25_event_ledger_chain
WHERE tenant_id = $1
  AND booking_id = $2
  AND seq > $3
ORDER BY seq ASC;
`;

  return freezeQuery(text, [tenantId, bookingId, afterSeq]);
}

export function buildGetLatestLedgerHeadSql(
  tenantIdInput: string,
  bookingIdInput: string
): ParameterizedSqlQuery {
  const tenantId = assertTenantUuid(tenantIdInput);
  const bookingId = assertNonEmptyText(bookingIdInput, 'bookingId', 128);

  const text = `
SELECT
  tenant_id,
  event_id,
  booking_id,
  seq,
  event_type,
  actor_user_id,
  actor_role,
  prev_hash,
  payload_hash,
  amount_delta_paise::TEXT AS amount_delta_paise,
  worker_fee_paise::TEXT AS worker_fee_paise,
  occurred_at
FROM public.gm25_event_ledger_chain
WHERE tenant_id = $1
  AND booking_id = $2
ORDER BY seq DESC
LIMIT 1;
`;

  return freezeQuery(text, [tenantId, bookingId]);
}

// ── 4. SUPERVISED OFFLINE RECOVERY SQL BUILDERS ──

export function buildInsertSupervisedRecoverySql(
  input: Gm25SupervisedRecoveryInsert
): ParameterizedSqlQuery {
  const tenantId = assertTenantUuid(input.tenantId);
  const recoveryId = assertNonEmptyText(input.recoveryId, 'recoveryId', 128);
  const idempotencyKey = assertNonEmptyText(input.idempotencyKey, 'idempotencyKey', 128);
  const workerUserId = assertNonEmptyText(input.workerUserId, 'workerUserId', 128);
  const assignmentId = assertNonEmptyText(input.assignmentId, 'assignmentId', 128);
  const supervisorUserId = assertNonEmptyText(input.supervisorUserId, 'supervisorUserId', 128);

  if (workerUserId.toLowerCase() === supervisorUserId.toLowerCase()) {
    throw new Gm25SqlBuilderError(
      'SELF_SUPERVISION_FORBIDDEN',
      'Maker != Checker: workerUserId cannot equal supervisorUserId on supervised recovery'
    );
  }

  const supervisorRole = assertNonEmptyText(input.supervisorRole, 'supervisorRole', 32);
  const approvalId = assertNonEmptyText(input.approvalId, 'approvalId', 128);
  const recoveryReason = assertNonEmptyText(input.recoveryReason, 'recoveryReason', 300);
  if (recoveryReason.length < 5) {
    throw new Gm25SqlBuilderError(
      'INVALID_INPUT',
      'recoveryReason must be at least 5 characters'
    );
  }
  assertNoRawPii(recoveryReason, 'recoveryReason');

  const queuedAtClientMs = assertSafeEpochMs(input.queuedAtClientMs, 'queuedAtClientMs');
  const approvedAtServerMs = assertSafeEpochMs(input.approvedAtServerMs, 'approvedAtServerMs');
  const committedAtServerMs = assertSafeEpochMs(input.committedAtServerMs, 'committedAtServerMs');

  const maxSkew = input.maxAllowedFutureSkewMs ?? 30_000;
  if (!Number.isSafeInteger(maxSkew) || maxSkew < 0) {
    throw new Gm25SqlBuilderError(
      'INVALID_INPUT',
      'maxAllowedFutureSkewMs must be a non-negative integer'
    );
  }
  if (
    input.queuedAtClientMs > input.committedAtServerMs + maxSkew ||
    input.approvedAtServerMs > input.committedAtServerMs + maxSkew
  ) {
    throw new Gm25SqlBuilderError(
      'INVALID_TIMESTAMP',
      'Client or approval timestamp exceeds server clock skew bound'
    );
  }

  const text = `
INSERT INTO public.gm25_supervised_offline_recoveries (
  tenant_id,
  recovery_id,
  idempotency_key,
  worker_user_id,
  assignment_id,
  supervisor_user_id,
  supervisor_role,
  approval_id,
  recovery_reason,
  queued_at_client_ms,
  approved_at_server_ms,
  committed_at_server_ms,
  status
)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::BIGINT, $11::BIGINT, $12::BIGINT, 'RECOVERED')
ON CONFLICT (tenant_id, idempotency_key) DO NOTHING
RETURNING
  tenant_id,
  recovery_id,
  idempotency_key,
  worker_user_id,
  assignment_id,
  supervisor_user_id,
  supervisor_role,
  approval_id,
  recovery_reason,
  queued_at_client_ms::TEXT AS queued_at_client_ms,
  approved_at_server_ms::TEXT AS approved_at_server_ms,
  committed_at_server_ms::TEXT AS committed_at_server_ms,
  status;
`;

  return freezeQuery(text, [
    tenantId,
    recoveryId,
    idempotencyKey,
    workerUserId,
    assignmentId,
    supervisorUserId,
    supervisorRole,
    approvalId,
    recoveryReason,
    queuedAtClientMs,
    approvedAtServerMs,
    committedAtServerMs,
  ]);
}

export function buildFindSupervisedRecoveryByKeySql(
  tenantIdInput: string,
  idempotencyKeyInput: string
): ParameterizedSqlQuery {
  const tenantId = assertTenantUuid(tenantIdInput);
  const idempotencyKey = assertNonEmptyText(idempotencyKeyInput, 'idempotencyKey', 128);

  const text = `
SELECT
  tenant_id,
  recovery_id,
  idempotency_key,
  worker_user_id,
  assignment_id,
  supervisor_user_id,
  supervisor_role,
  approval_id,
  recovery_reason,
  queued_at_client_ms::TEXT AS queued_at_client_ms,
  approved_at_server_ms::TEXT AS approved_at_server_ms,
  committed_at_server_ms::TEXT AS committed_at_server_ms,
  status
FROM public.gm25_supervised_offline_recoveries
WHERE tenant_id = $1
  AND idempotency_key = $2
LIMIT 1;
`;

  return freezeQuery(text, [tenantId, idempotencyKey]);
}

// ── 5. MID-EVENT SEAT SWAP CAS COORDINATOR SQL BUILDERS ──

export function buildGetSeatAssignmentForCasSql(
  tenantIdInput: string,
  assignmentIdInput: string
): ParameterizedSqlQuery {
  const tenantId = assertTenantUuid(tenantIdInput);
  const assignmentId = assertNonEmptyText(assignmentIdInput, 'assignmentId', 128);

  const text = `
SELECT
  tenant_id,
  id AS assignment_id,
  booking_id,
  seat_no,
  worker_user_id,
  replaced_by_assignment_id,
  swap_request_id,
  status,
  version,
  worker_fee_paise::TEXT AS worker_fee_paise,
  updated_at
FROM public.gm25_seat_swap_cas
WHERE tenant_id = $1
  AND id = $2
LIMIT 1;
`;

  return freezeQuery(text, [tenantId, assignmentId]);
}

export function buildUpdateSeatSwapCasSql(
  input: Gm25SeatSwapCasUpdateInput
): ParameterizedSqlQuery {
  const tenantId = assertTenantUuid(input.tenantId);
  const assignmentId = assertNonEmptyText(input.assignmentId, 'assignmentId', 128);
  const bookingId = assertNonEmptyText(input.bookingId, 'bookingId', 128);
  if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 0) {
    throw new Gm25SqlBuilderError(
      'INVALID_CAS_VERSION',
      'expectedVersion must be a non-negative safe integer for optimistic CAS lock'
    );
  }
  const incomingWorkerUserId = assertNonEmptyText(
    input.incomingWorkerUserId,
    'incomingWorkerUserId',
    128
  );
  const replacementAssignmentId = assertNonEmptyText(
    input.replacementAssignmentId,
    'replacementAssignmentId',
    128
  );
  const swapRequestId = assertNonEmptyText(input.swapRequestId, 'swapRequestId', 128);
  if (input.workerConsentRecorded !== true) {
    throw new Gm25SqlBuilderError(
      'WORKER_CONSENT_REQUIRED',
      'Incoming worker consent must be recorded before applying CAS seat swap'
    );
  }
  const workerFeePaise = assertZeroWorkerFee(input.workerFeePaise);
  const updatedAtIso = assertIsoTimestamp(input.updatedAtIso, 'updatedAtIso');

  const text = `
UPDATE public.gm25_seat_swap_cas
SET
  status = 'SWAPPED_OUT',
  worker_user_id = $1,
  replaced_by_assignment_id = $2,
  swap_request_id = $3,
  worker_fee_paise = $4::BIGINT,
  version = version + 1,
  updated_at = $5::TIMESTAMPTZ
WHERE tenant_id = $6
  AND id = $7
  AND booking_id = $8
  AND version = $9
  AND status IN ('BOOKED', 'CHECKED_IN')
RETURNING
  tenant_id,
  id AS assignment_id,
  booking_id,
  seat_no,
  worker_user_id,
  replaced_by_assignment_id,
  swap_request_id,
  status,
  version,
  worker_fee_paise::TEXT AS worker_fee_paise,
  updated_at;
`;

  return freezeQuery(text, [
    incomingWorkerUserId,
    replacementAssignmentId,
    swapRequestId,
    workerFeePaise,
    updatedAtIso,
    tenantId,
    assignmentId,
    bookingId,
    input.expectedVersion,
  ]);
}
