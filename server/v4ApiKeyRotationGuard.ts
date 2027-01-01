/**
 * AtithiOps V4 — Partner, Agency & Webhook API Key Lifecycle & Zero-Downtime Dual-Key Rotation Guard
 *
 * Security & Compliance Guarantees:
 *   - Stores SHA-256 key hash + short masked display prefix ONLY (zero raw secret storage)
 *   - Constant-time hash comparison via `crypto.timingSafeEqual`
 *   - Strict zero-downtime dual-key rotation grace window (`> 0` and `<= 7 days`)
 *   - Immediate hard kill on `REVOKED` status (bypasses any remaining grace window)
 *   - Least-privilege scope allowlist checked exclusively via `Object.hasOwn` / `Set` / `Map`
 *     (zero `in` operator usage; immune to prototype pollution keys)
 *   - Strict 4-role model (`ADMIN|BUYER|AGENCY|WORKER` only — rejects `SYSTEM`/`OPERATOR`)
 *   - Maker-checker governance (`ADMIN` + MFA step-up + `makerId !== checkerId`)
 *   - Strict ISO-8601 UTC timestamp parser with calendar-rollover rejection
 *   - Deterministic SHA-256 audit receipt hash for every lifecycle mutation
 *
 * Uses Node built-ins only (`node:crypto`). Zero third-party dependencies.
 */

import crypto from 'node:crypto';

export const ALLOWED_FOUR_ROLES = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'] as const;
export type AllowedFourRole = (typeof ALLOWED_FOUR_ROLES)[number];

export const API_KEY_STATUSES = ['ACTIVE', 'ROTATING', 'REVOKED', 'EXPIRED'] as const;
export type ApiKeyStatus = (typeof API_KEY_STATUSES)[number];

export const MAX_ROTATION_GRACE_HOURS = 7 * 24; // 168 hours = 7 days
export const MAX_ROTATION_GRACE_MS = MAX_ROTATION_GRACE_HOURS * 60 * 60 * 1000;
export const MIN_RAW_KEY_LENGTH = 32;
export const MAX_MFA_AGE_MS = 15 * 60 * 1000;

export type ApiKeyGuardErrorCode =
  | 'INVALID_INPUT'
  | 'INVALID_TIMESTAMP'
  | 'FORBIDDEN_ROLE'
  | 'MFA_STEP_UP_REQUIRED'
  | 'MAKER_CHECKER_VIOLATION'
  | 'INVALID_SCOPE'
  | 'GRACE_WINDOW_EXCEEDED'
  | 'INVALID_STATE_TRANSITION';

export type ApiKeyVerifyFailureCode =
  | 'INVALID_INPUT'
  | 'INVALID_TIMESTAMP'
  | 'INVALID_SCOPE'
  | 'KEY_NOT_FOUND'
  | 'KEY_REVOKED'
  | 'KEY_EXPIRED'
  | 'GRACE_WINDOW_EXPIRED'
  | 'TENANT_MISMATCH'
  | 'SCOPE_DENIED';

/**
 * Null-prototype frozen scope registry so `Object.hasOwn` never resolves `Object.prototype` keys.
 */
export const LEAST_PRIVILEGE_SCOPE_ALLOWLIST: Readonly<Record<string, string>> = Object.freeze(
  Object.assign(Object.create(null) as Record<string, string>, {
    'webhooks:deliver': 'Sign and deliver outbound tenant webhook events',
    'webhooks:read': 'Inspect outbound webhook delivery ledger status',
    'shifts:read': 'Read buyer/agency hospitality shift rosters',
    'shifts:write': 'Create and update buyer shift requests',
    'attendance:sync': 'Submit verified shift attendance check-in/out records',
    'invoices:read': 'Read GST/Tally hospitality billing summaries',
    'payouts:read': 'Read DBT worker payout settlement status',
    'catalog:read': 'Read public hospitality staffing catalog',
  })
);

const ALLOWED_ROLE_SET = new Set<string>(ALLOWED_FOUR_ROLES);
const IDENT_RE = /^[A-Za-z0-9._:-]{3,96}$/;
const CONTROL_OR_SPACE_RE = /[\u0000-\u0020\u007F]/;
const STRICT_UTC_ISO_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{3}))?Z$/;

export interface GovernanceApprovalInput {
  makerId: string;
  makerRole: string;
  checkerId: string;
  checkerRole: string;
  checkerMfaVerified: boolean;
  checkerMfaVerifiedAtUtc?: string;
}

export interface ApiKeyRecord {
  readonly keyId: string;
  readonly tenantId: string;
  readonly ownerRole: AllowedFourRole;
  readonly maskedPrefix: string;
  readonly keyHashSha256: string;
  readonly scopes: readonly string[];
  readonly status: ApiKeyStatus;
  readonly createdAtUtc: string;
  readonly expiresAtUtc: string;
  readonly graceEndsAtUtc: string | null;
  readonly revokedAtUtc: string | null;
  readonly revokedReason: string | null;
  readonly rotatedFromKeyId: string | null;
  readonly rotatedToKeyId: string | null;
}

export interface ApiKeyAuditReceipt {
  readonly action: 'ISSUE' | 'ROTATE' | 'REVOKE';
  readonly keyId: string;
  readonly relatedKeyId: string | null;
  readonly tenantId: string;
  readonly ownerRole: AllowedFourRole;
  readonly makerId: string;
  readonly checkerId: string;
  readonly timestampUtc: string;
  readonly scopes: readonly string[];
  readonly receiptHashSha256: string;
}

export interface IssueApiKeyInput {
  keyId: string;
  tenantId: string;
  ownerRole: string;
  rawKey: string;
  scopes: readonly string[];
  nowUtc: string;
  expiresAtUtc: string;
  governance: GovernanceApprovalInput;
}

export interface RotateApiKeyInput {
  newKeyId: string;
  newRawKey: string;
  scopes?: readonly string[];
  nowUtc: string;
  graceHours: number;
  newExpiresAtUtc: string;
  governance: GovernanceApprovalInput;
}

export interface RevokeApiKeyInput {
  nowUtc: string;
  reason: string;
  governance: GovernanceApprovalInput;
}

export interface VerifyApiKeyInput {
  candidateRawKey: string;
  tenantId: string;
  requiredScope: string;
  nowUtc: string;
}

export type VerifyApiKeyResult =
  | { ok: true; matchedKeyId: string; status: 'ACTIVE' | 'ROTATING'; ownerRole: AllowedFourRole }
  | { ok: false; code: ApiKeyVerifyFailureCode; reason: string };

export class ApiKeyRotationGuardError extends Error {
  readonly code: ApiKeyGuardErrorCode;

  constructor(code: ApiKeyGuardErrorCode, message: string) {
    super(message);
    this.name = 'ApiKeyRotationGuardError';
    this.code = code;
  }
}

/**
 * Parses a strict ISO-8601 UTC timestamp (`YYYY-MM-DDTHH:mm:ss(.sss)?Z`) and rejects calendar rollover.
 */
export function parseStrictUtcIsoTimestamp(raw: string): number {
  if (typeof raw !== 'string') {
    throw new ApiKeyRotationGuardError('INVALID_TIMESTAMP', 'Timestamp must be a strict UTC ISO-8601 string');
  }
  const match = STRICT_UTC_ISO_RE.exec(raw.trim());
  if (!match) {
    throw new ApiKeyRotationGuardError(
      'INVALID_TIMESTAMP',
      'Timestamp must match strict UTC ISO-8601 format (YYYY-MM-DDTHH:mm:ssZ)'
    );
  }
  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const day = Number.parseInt(match[3], 10);
  const hour = Number.parseInt(match[4], 10);
  const minute = Number.parseInt(match[5], 10);
  const second = Number.parseInt(match[6], 10);
  const ms = match[7] ? Number.parseInt(match[7], 10) : 0;

  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
    throw new ApiKeyRotationGuardError('INVALID_TIMESTAMP', 'Out-of-range calendar or clock component');
  }

  const epochMs = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  const check = new Date(epochMs);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day ||
    check.getUTCHours() !== hour ||
    check.getUTCMinutes() !== minute ||
    check.getUTCSeconds() !== second
  ) {
    throw new ApiKeyRotationGuardError('INVALID_TIMESTAMP', 'Invalid calendar date rollover rejected');
  }
  return epochMs;
}

export function computeApiKeySha256(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey, 'utf8').digest('hex');
}

export function buildMaskedKeyPrefix(rawKey: string): string {
  if (typeof rawKey !== 'string' || rawKey.length < MIN_RAW_KEY_LENGTH || CONTROL_OR_SPACE_RE.test(rawKey)) {
    throw new ApiKeyRotationGuardError(
      'INVALID_INPUT',
      `rawKey must be at least ${MIN_RAW_KEY_LENGTH} characters without whitespace or control characters`
    );
  }
  return `${rawKey.slice(0, 6)}****`;
}

export function verifySha256TimingSafe(candidateRawKey: string, storedSha256Hex: string): boolean {
  if (
    typeof candidateRawKey !== 'string' ||
    candidateRawKey.length < MIN_RAW_KEY_LENGTH ||
    !/^[0-9a-f]{64}$/i.test(storedSha256Hex)
  ) {
    return false;
  }
  const candidateBuf = Buffer.from(computeApiKeySha256(candidateRawKey), 'hex');
  const storedBuf = Buffer.from(storedSha256Hex.toLowerCase(), 'hex');
  if (candidateBuf.length !== storedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(candidateBuf, storedBuf);
}

export function validateLeastPrivilegeScopes(scopes: readonly string[]): readonly string[] {
  if (!Array.isArray(scopes) || scopes.length === 0) {
    throw new ApiKeyRotationGuardError('INVALID_SCOPE', 'At least one least-privilege scope is required');
  }
  const unique = new Set<string>();
  for (const rawScope of scopes) {
    if (typeof rawScope !== 'string' || !Object.hasOwn(LEAST_PRIVILEGE_SCOPE_ALLOWLIST, rawScope)) {
      throw new ApiKeyRotationGuardError(
        'INVALID_SCOPE',
        `Scope "${String(rawScope)}" is not in the least-privilege allowlist`
      );
    }
    unique.add(rawScope);
  }
  return Object.freeze(Array.from(unique).sort());
}

function assertAllowedFourRole(rawRole: string, contextLabel: string): AllowedFourRole {
  const normalized = typeof rawRole === 'string' ? rawRole.trim().toUpperCase() : '';
  if (!ALLOWED_ROLE_SET.has(normalized)) {
    throw new ApiKeyRotationGuardError(
      'FORBIDDEN_ROLE',
      `${contextLabel} is not an allowed role; only ADMIN|BUYER|AGENCY|WORKER permitted`
    );
  }
  return normalized as AllowedFourRole;
}

function assertAdminCheckerGovernance(gov: GovernanceApprovalInput, nowMs: number): void {
  if (!gov || !IDENT_RE.test(gov.makerId) || !IDENT_RE.test(gov.checkerId)) {
    throw new ApiKeyRotationGuardError('INVALID_INPUT', 'Valid makerId and checkerId identifiers are required');
  }
  const makerRole = assertAllowedFourRole(gov.makerRole, 'makerRole');
  const checkerRole = assertAllowedFourRole(gov.checkerRole, 'checkerRole');

  if (makerRole !== 'ADMIN' || checkerRole !== 'ADMIN') {
    throw new ApiKeyRotationGuardError(
      'FORBIDDEN_ROLE',
      'Key issuance, rotation, and revocation require ADMIN maker and ADMIN checker'
    );
  }
  // Case- and whitespace-variant IDs are the same actor for four-eyes purposes.
  if (gov.makerId.trim().toLowerCase() === gov.checkerId.trim().toLowerCase()) {
    throw new ApiKeyRotationGuardError(
      'MAKER_CHECKER_VIOLATION',
      'Four-eyes separation violated: makerId and checkerId must be distinct'
    );
  }
  if (gov.checkerMfaVerified !== true) {
    throw new ApiKeyRotationGuardError('MFA_STEP_UP_REQUIRED', 'Checker MFA step-up verification is required');
  }
  // The step-up timestamp is mandatory: an omitted timestamp would let a stale step-up count as fresh.
  if (gov.checkerMfaVerifiedAtUtc === undefined || gov.checkerMfaVerifiedAtUtc === null) {
    throw new ApiKeyRotationGuardError('MFA_STEP_UP_REQUIRED', 'Checker MFA verification timestamp is required');
  }
  const mfaMs = parseStrictUtcIsoTimestamp(gov.checkerMfaVerifiedAtUtc);
  if (mfaMs > nowMs || nowMs - mfaMs > MAX_MFA_AGE_MS) {
    throw new ApiKeyRotationGuardError('MFA_STEP_UP_REQUIRED', 'Checker MFA verification is stale or in the future');
  }
}

export function buildDeterministicAuditReceipt(params: {
  action: 'ISSUE' | 'ROTATE' | 'REVOKE';
  keyId: string;
  relatedKeyId: string | null;
  tenantId: string;
  ownerRole: AllowedFourRole;
  makerId: string;
  checkerId: string;
  timestampUtc: string;
  scopes: readonly string[];
}): ApiKeyAuditReceipt {
  const canonicalScopes = [...params.scopes].sort().join(',');
  const canonicalLine = [
    params.action,
    params.keyId,
    params.relatedKeyId ?? '-',
    params.tenantId,
    params.ownerRole,
    params.makerId,
    params.checkerId,
    params.timestampUtc,
    canonicalScopes,
  ].join('|');

  const receiptHashSha256 = crypto.createHash('sha256').update(canonicalLine, 'utf8').digest('hex');
  return Object.freeze({
    action: params.action,
    keyId: params.keyId,
    relatedKeyId: params.relatedKeyId,
    tenantId: params.tenantId,
    ownerRole: params.ownerRole,
    makerId: params.makerId,
    checkerId: params.checkerId,
    timestampUtc: params.timestampUtc,
    scopes: Object.freeze([...params.scopes].sort()),
    receiptHashSha256,
  });
}

/**
 * Issues a new API key record storing ONLY its SHA-256 hash and masked display prefix.
 */
export function issueApiKeyRecord(input: IssueApiKeyInput): {
  record: ApiKeyRecord;
  auditReceipt: ApiKeyAuditReceipt;
} {
  if (!IDENT_RE.test(input.keyId) || !IDENT_RE.test(input.tenantId)) {
    throw new ApiKeyRotationGuardError('INVALID_INPUT', 'keyId and tenantId must be valid identifiers');
  }
  const ownerRole = assertAllowedFourRole(input.ownerRole, 'ownerRole');
  const nowMs = parseStrictUtcIsoTimestamp(input.nowUtc);
  const expiresMs = parseStrictUtcIsoTimestamp(input.expiresAtUtc);
  if (expiresMs <= nowMs) {
    throw new ApiKeyRotationGuardError('INVALID_TIMESTAMP', 'expiresAtUtc must be strictly after nowUtc');
  }

  assertAdminCheckerGovernance(input.governance, nowMs);
  const scopes = validateLeastPrivilegeScopes(input.scopes);
  const maskedPrefix = buildMaskedKeyPrefix(input.rawKey);
  const keyHashSha256 = computeApiKeySha256(input.rawKey);

  const record: ApiKeyRecord = Object.freeze({
    keyId: input.keyId,
    tenantId: input.tenantId,
    ownerRole,
    maskedPrefix,
    keyHashSha256,
    scopes,
    status: 'ACTIVE',
    createdAtUtc: input.nowUtc,
    expiresAtUtc: input.expiresAtUtc,
    graceEndsAtUtc: null,
    revokedAtUtc: null,
    revokedReason: null,
    rotatedFromKeyId: null,
    rotatedToKeyId: null,
  });

  const auditReceipt = buildDeterministicAuditReceipt({
    action: 'ISSUE',
    keyId: record.keyId,
    relatedKeyId: null,
    tenantId: record.tenantId,
    ownerRole: record.ownerRole,
    makerId: input.governance.makerId,
    checkerId: input.governance.checkerId,
    timestampUtc: input.nowUtc,
    scopes: record.scopes,
  });

  return { record, auditReceipt };
}

/**
 * Rotates an ACTIVE key into a dual-key overlap period with strict `<= 7 days` grace cap.
 */
export function rotateApiKeyPair(
  currentRecord: ApiKeyRecord,
  input: RotateApiKeyInput
): {
  previousRecord: ApiKeyRecord;
  nextRecord: ApiKeyRecord;
  auditReceipt: ApiKeyAuditReceipt;
} {
  if (currentRecord.status !== 'ACTIVE') {
    throw new ApiKeyRotationGuardError(
      'INVALID_STATE_TRANSITION',
      `Only ACTIVE keys can rotate (current status: ${currentRecord.status})`
    );
  }
  if (!IDENT_RE.test(input.newKeyId) || input.newKeyId === currentRecord.keyId) {
    throw new ApiKeyRotationGuardError('INVALID_INPUT', 'newKeyId must be valid and distinct from current keyId');
  }

  const nowMs = parseStrictUtcIsoTimestamp(input.nowUtc);
  assertAdminCheckerGovernance(input.governance, nowMs);

  if (!Number.isFinite(input.graceHours) || input.graceHours <= 0 || input.graceHours > MAX_ROTATION_GRACE_HOURS) {
    throw new ApiKeyRotationGuardError(
      'GRACE_WINDOW_EXCEEDED',
      `Rotation graceHours must be > 0 and <= ${MAX_ROTATION_GRACE_HOURS} (7 days)`
    );
  }

  const graceMs = Math.round(input.graceHours * 60 * 60 * 1000);
  if (graceMs > MAX_ROTATION_GRACE_MS) {
    throw new ApiKeyRotationGuardError('GRACE_WINDOW_EXCEEDED', 'Rotation grace window exceeds 7 days');
  }

  const graceEndsMs = nowMs + graceMs;
  const graceEndsAtUtc = new Date(graceEndsMs).toISOString();
  const newExpiresMs = parseStrictUtcIsoTimestamp(input.newExpiresAtUtc);
  if (newExpiresMs <= graceEndsMs) {
    throw new ApiKeyRotationGuardError(
      'INVALID_TIMESTAMP',
      'newExpiresAtUtc must extend past the rotation grace window'
    );
  }

  const maskedPrefix = buildMaskedKeyPrefix(input.newRawKey);
  const keyHashSha256 = computeApiKeySha256(input.newRawKey);
  if (keyHashSha256 === currentRecord.keyHashSha256) {
    throw new ApiKeyRotationGuardError('INVALID_INPUT', 'Rotated key material must be distinct from previous key');
  }

  const scopes = input.scopes ? validateLeastPrivilegeScopes(input.scopes) : currentRecord.scopes;
  // Rotation is a key swap, not a privilege grant: the new key may not widen the current scopes.
  const currentScopeSet = new Set(currentRecord.scopes);
  for (const scope of scopes) {
    if (!currentScopeSet.has(scope)) {
      throw new ApiKeyRotationGuardError(
        'INVALID_SCOPE',
        'Rotation may not widen scopes beyond the current key'
      );
    }
  }

  const previousRecord: ApiKeyRecord = Object.freeze({
    ...currentRecord,
    status: 'ROTATING',
    graceEndsAtUtc,
    rotatedToKeyId: input.newKeyId,
  });

  const nextRecord: ApiKeyRecord = Object.freeze({
    keyId: input.newKeyId,
    tenantId: currentRecord.tenantId,
    ownerRole: currentRecord.ownerRole,
    maskedPrefix,
    keyHashSha256,
    scopes,
    status: 'ACTIVE',
    createdAtUtc: input.nowUtc,
    expiresAtUtc: input.newExpiresAtUtc,
    graceEndsAtUtc: null,
    revokedAtUtc: null,
    revokedReason: null,
    rotatedFromKeyId: currentRecord.keyId,
    rotatedToKeyId: null,
  });

  const auditReceipt = buildDeterministicAuditReceipt({
    action: 'ROTATE',
    keyId: nextRecord.keyId,
    relatedKeyId: previousRecord.keyId,
    tenantId: nextRecord.tenantId,
    ownerRole: nextRecord.ownerRole,
    makerId: input.governance.makerId,
    checkerId: input.governance.checkerId,
    timestampUtc: input.nowUtc,
    scopes: nextRecord.scopes,
  });

  return { previousRecord, nextRecord, auditReceipt };
}

/**
 * Immediately revokes an API key (kills even inside an active rotation grace window).
 */
export function revokeApiKeyImmediately(
  record: ApiKeyRecord,
  input: RevokeApiKeyInput
): {
  record: ApiKeyRecord;
  auditReceipt: ApiKeyAuditReceipt;
} {
  if (record.status === 'REVOKED') {
    throw new ApiKeyRotationGuardError('INVALID_STATE_TRANSITION', 'API key is already REVOKED');
  }
  const nowMs = parseStrictUtcIsoTimestamp(input.nowUtc);
  assertAdminCheckerGovernance(input.governance, nowMs);

  const cleanReason = typeof input.reason === 'string' ? input.reason.trim() : '';
  if (cleanReason.length < 4 || cleanReason.length > 200) {
    throw new ApiKeyRotationGuardError('INVALID_INPUT', 'Revocation reason must be 4..200 characters');
  }

  const revoked: ApiKeyRecord = Object.freeze({
    ...record,
    status: 'REVOKED',
    graceEndsAtUtc: null,
    revokedAtUtc: input.nowUtc,
    revokedReason: cleanReason,
  });

  const auditReceipt = buildDeterministicAuditReceipt({
    action: 'REVOKE',
    keyId: revoked.keyId,
    relatedKeyId: revoked.rotatedFromKeyId ?? revoked.rotatedToKeyId,
    tenantId: revoked.tenantId,
    ownerRole: revoked.ownerRole,
    makerId: input.governance.makerId,
    checkerId: input.governance.checkerId,
    timestampUtc: input.nowUtc,
    scopes: revoked.scopes,
  });

  return { record: revoked, auditReceipt };
}

/**
 * Verifies a presented API key against a tenant keyring fail-closed using constant-time SHA-256 comparison.
 */
export function verifyPresentedApiKey(records: readonly ApiKeyRecord[], input: VerifyApiKeyInput): VerifyApiKeyResult {
  if (typeof input.candidateRawKey !== 'string' || input.candidateRawKey.length < MIN_RAW_KEY_LENGTH) {
    return { ok: false, code: 'INVALID_INPUT', reason: 'Candidate API key missing or malformed' };
  }
  if (!IDENT_RE.test(input.tenantId)) {
    return { ok: false, code: 'INVALID_INPUT', reason: 'Malformed tenantId' };
  }
  if (typeof input.requiredScope !== 'string' || !Object.hasOwn(LEAST_PRIVILEGE_SCOPE_ALLOWLIST, input.requiredScope)) {
    return {
      ok: false,
      code: 'INVALID_SCOPE',
      reason: `Scope "${String(input.requiredScope)}" rejected by allowlist`,
    };
  }

  let nowMs: number;
  try {
    nowMs = parseStrictUtcIsoTimestamp(input.nowUtc);
  } catch (err) {
    return {
      ok: false,
      code: 'INVALID_TIMESTAMP',
      reason: err instanceof Error ? err.message : 'Invalid timestamp',
    };
  }

  // Constant-time scan across all keyring entries without early break on hash compare
  let matched: ApiKeyRecord | null = null;
  for (const entry of records) {
    if (verifySha256TimingSafe(input.candidateRawKey, entry.keyHashSha256)) {
      matched = entry;
    }
  }

  if (!matched) {
    return { ok: false, code: 'KEY_NOT_FOUND', reason: 'Presented API key does not match any active hash' };
  }
  if (matched.status === 'REVOKED') {
    return { ok: false, code: 'KEY_REVOKED', reason: 'API key was hard-revoked' };
  }
  if (matched.status === 'EXPIRED') {
    return { ok: false, code: 'KEY_EXPIRED', reason: 'API key is marked EXPIRED' };
  }

  const expiresMs = parseStrictUtcIsoTimestamp(matched.expiresAtUtc);
  if (nowMs >= expiresMs) {
    return { ok: false, code: 'KEY_EXPIRED', reason: 'API key TTL expired' };
  }

  if (matched.status === 'ROTATING') {
    if (!matched.graceEndsAtUtc) {
      return { ok: false, code: 'GRACE_WINDOW_EXPIRED', reason: 'Rotating key missing grace window end' };
    }
    const graceEndMs = parseStrictUtcIsoTimestamp(matched.graceEndsAtUtc);
    if (nowMs > graceEndMs) {
      return { ok: false, code: 'GRACE_WINDOW_EXPIRED', reason: 'Dual-key rotation grace window elapsed' };
    }
  }

  if (matched.tenantId !== input.tenantId) {
    return { ok: false, code: 'TENANT_MISMATCH', reason: 'API key does not belong to target tenantId' };
  }

  const scopeSet = new Set(matched.scopes);
  if (!scopeSet.has(input.requiredScope)) {
    return { ok: false, code: 'SCOPE_DENIED', reason: `Key lacks required scope "${input.requiredScope}"` };
  }

  return {
    ok: true,
    matchedKeyId: matched.keyId,
    status: matched.status,
    ownerRole: matched.ownerRole,
  };
}
