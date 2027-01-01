import crypto from 'node:crypto';

export const ALLOWED_DPDP_ROLES = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'] as const;
export type AllowedDpdpRole = (typeof ALLOWED_DPDP_ROLES)[number];

export const ALLOWED_DPDP_LOCALES = ['en', 'te', 'hi', 'ta', 'kn'] as const;
export type AllowedDpdpLocale = (typeof ALLOWED_DPDP_LOCALES)[number];

export const STATUTORY_RETENTION_CATEGORIES = [
  'PAYROLL_LEDGER',
  'GST_INVOICE',
  'EPFO_FILING',
  'ESIC_FILING',
  'TDS_STATUTORY',
] as const;
export type StatutoryRetentionCategory = (typeof STATUTORY_RETENTION_CATEGORIES)[number];

export type DpdpErrorCode =
  | 'INVALID_INPUT'
  | 'FORBIDDEN_ROLE'
  | 'RAW_PII_REJECTED'
  | 'DIGEST_MISMATCH'
  | 'CONSENT_REQUIRED'
  | 'CONSENT_NOT_FOUND'
  | 'CONSENT_ALREADY_WITHDRAWN'
  | 'INVALID_TIMESTAMP';

export type ConsentDenialReason =
  | 'MISSING_CONSENT'
  | 'CONSENT_WITHDRAWN'
  | 'CONSENT_EXPIRED'
  | 'PURPOSE_MISMATCH'
  | 'ROLE_MISMATCH'
  | 'DIGEST_INVALID'
  | 'ERASURE_TOMBSTONED';

export interface ConsentGrantInput {
  tenantId: string;
  principalId: string;
  principalRole: AllowedDpdpRole;
  purposeCode: string;
  noticeVersion: string;
  locale: AllowedDpdpLocale;
  grantedAtIso: string;
  expiresAtIso?: string;
  consentDigest?: string;
}

export interface VerifiedConsentGrant {
  grantId: string;
  tenantId: string;
  principalId: string;
  principalRole: AllowedDpdpRole;
  purposeCode: string;
  noticeVersion: string;
  locale: AllowedDpdpLocale;
  grantedAtIso: string;
  expiresAtIso: string | null;
  withdrawnAtIso: string | null;
  consentDigest: string;
}

export interface PurposeCheckInput {
  tenantId: string;
  principalId: string;
  principalRole: AllowedDpdpRole;
  purposeCode: string;
  nowIso?: string;
}

export interface PurposeCheckResult {
  allowed: boolean;
  httpStatus: 200 | 403;
  code: 'OK' | 'CONSENT_REQUIRED';
  reason?: ConsentDenialReason;
  grantId?: string;
  message: string;
}

export interface ErasureDataRecordInput {
  datasetKey: string;
  statutoryCategory: StatutoryRetentionCategory | null;
  retainedUntilIso?: string;
  legalBasis?: string;
  nonStatutoryPiiFields: readonly string[];
}

export interface ErasureRequestInput {
  tenantId: string;
  principalId: string;
  principalRole: AllowedDpdpRole;
  requestedAtIso: string;
  records: readonly ErasureDataRecordInput[];
}

export interface StatutoryLockReceiptItem {
  datasetKey: string;
  category: StatutoryRetentionCategory;
  retainedUntilIso: string;
  legalBasis: string;
  status: 'STATUTORY_RETENTION_LOCKED';
}

export interface ErasureTombstoneReceipt {
  tombstoneId: string;
  tenantId: string;
  principalId: string;
  principalRole: AllowedDpdpRole;
  erasedAtIso: string;
  activeConsentsRevokedCount: number;
  redactedNonStatutoryFields: string[];
  statutoryRetentionLocks: StatutoryLockReceiptItem[];
  expiredStatutoryErasedDatasets: string[];
  zeroRawPiiRetained: true;
  tombstoneDigest: string;
}

export interface TombstoneVerificationResult {
  ok: boolean;
  code: 'OK' | 'DIGEST_MISMATCH' | 'RAW_PII_REJECTED' | 'INVALID_INPUT' | 'FORBIDDEN_ROLE';
  message: string;
}

export class DpdpConsentError extends Error {
  readonly httpStatus: 400 | 403 | 404 | 409;
  readonly code: DpdpErrorCode;
  readonly reason?: ConsentDenialReason;

  constructor(
    httpStatus: 400 | 403 | 404 | 409,
    code: DpdpErrorCode,
    message: string,
    reason?: ConsentDenialReason
  ) {
    super(message);
    this.name = 'DpdpConsentError';
    this.httpStatus = httpStatus;
    this.code = code;
    this.reason = reason;
  }
}

const STRICT_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-7][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PURPOSE_CODE_RE = /^[A-Z][A-Z0-9_]{2,63}$/;
const NOTICE_VERSION_RE = /^v?\d+\.\d+(?:\.\d+)?(?:-[A-Za-z0-9.]+)?$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;
const ISO_TS_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|([+-])(\d{2}):(\d{2}))$/;
const DATASET_KEY_RE = /^[A-Za-z0-9._:-]{2,80}$/;

const ALLOWED_ROLE_SET = new Set<string>(ALLOWED_DPDP_ROLES);
const ALLOWED_LOCALE_SET = new Set<string>(ALLOWED_DPDP_LOCALES);
const STATUTORY_CATEGORY_SET = new Set<string>(STATUTORY_RETENTION_CATEGORIES);

const BANNED_PII_KEY_SEGMENTS = new Set([
  'aadhaar',
  'aadhar',
  'pan',
  'otp',
  'password',
  'secret',
  'token',
  'phone',
  'mobile',
  'email',
  'bank',
  'upi',
]);

const RAW_PII_VALUE_PATTERNS: readonly RegExp[] = [
  /(?<!\d)\d{4}[\s-]?\d{4}[\s-]?\d{4}(?!\d)/, // 12-digit Aadhaar
  /\b[A-Z]{5}\d{4}[A-Z]\b/i, // PAN
  /\+\d{1,3}[6-9]\d{9}\b/, // E.164 phone
  /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i, // Email
  /\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/i, // Bearer token
  /\b(?:otp|pin|passcode)\s*[:=#-]?\s*\d{4,8}\b/i, // Tagged OTP
];

function splitSegments(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function assertZeroRawPii(value: unknown, path: string, seen = new WeakSet<object>()): void {
  if (value === null || value === undefined) return;
  if (typeof value === 'string') {
    if (STRICT_UUID_RE.test(value) || SHA256_HEX_RE.test(value)) {
      return;
    }
    for (const pat of RAW_PII_VALUE_PATTERNS) {
      if (pat.test(value)) {
        throw new DpdpConsentError(
          400,
          'RAW_PII_REJECTED',
          `Raw PII or secret material detected inside DPDP ledger field "${path}".`
        );
      }
    }
    return;
  }
  if (typeof value !== 'object') return;
  if (seen.has(value)) {
    throw new DpdpConsentError(400, 'INVALID_INPUT', `Circular reference at ${path}.`);
  }
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i += 1) {
        assertZeroRawPii(value[i], `${path}[${i}]`, seen);
      }
      return;
    }
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const segs = splitSegments(k);
      // Fail-closed: a fused segment like `aadhaarnumber` (from `myAadhaarNumber`) must
      // still be rejected even though it is not an exact banned-segment match.
      if (
        segs.some(
          (s) =>
            BANNED_PII_KEY_SEGMENTS.has(s) ||
            [...BANNED_PII_KEY_SEGMENTS].some((banned) => s.startsWith(banned))
        )
      ) {
        throw new DpdpConsentError(
          400,
          'RAW_PII_REJECTED',
          `Raw PII field key "${k}" cannot be stored inside DPDP consent/tombstone ledger.`
        );
      }
      assertZeroRawPii(v, `${path}.${k}`, seen);
    }
  } finally {
    seen.delete(value);
  }
}

function validateUuid(val: unknown, field: string): string {
  if (typeof val !== 'string' || !STRICT_UUID_RE.test(val)) {
    throw new DpdpConsentError(400, 'INVALID_INPUT', `${field} must be a valid RFC-4122 UUID.`);
  }
  return val.toLowerCase();
}

function validateRole(val: unknown, field: string): AllowedDpdpRole {
  if (typeof val !== 'string' || !ALLOWED_ROLE_SET.has(val)) {
    throw new DpdpConsentError(
      403,
      'FORBIDDEN_ROLE',
      `${field} "${String(val)}" is forbidden; allowed roles are ADMIN | BUYER | AGENCY | WORKER (zero SYSTEM).`
    );
  }
  return val as AllowedDpdpRole;
}

function validateIsoTimestamp(val: unknown, field: string): { iso: string; ms: number } {
  if (typeof val !== 'string') {
    throw new DpdpConsentError(400, 'INVALID_TIMESTAMP', `${field} must be an ISO-8601 timestamp.`);
  }
  const m = ISO_TS_RE.exec(val);
  if (!m) {
    throw new DpdpConsentError(
      400,
      'INVALID_TIMESTAMP',
      `${field} must include explicit timezone (Z or ±HH:MM).`
    );
  }
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const min = Number(m[5]);
  const sec = Number(m[6]);
  const cal = new Date(Date.UTC(year, month - 1, day));
  if (
    cal.getUTCFullYear() !== year ||
    cal.getUTCMonth() !== month - 1 ||
    cal.getUTCDate() !== day ||
    hour > 23 ||
    min > 59 ||
    sec > 59
  ) {
    throw new DpdpConsentError(400, 'INVALID_TIMESTAMP', `${field} has invalid date/time values.`);
  }
  const ms = Date.parse(val);
  if (!Number.isFinite(ms)) {
    throw new DpdpConsentError(400, 'INVALID_TIMESTAMP', `${field} could not be parsed.`);
  }
  return { iso: val, ms };
}

function constantTimeHexMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a.toLowerCase(), 'hex');
  const bufB = Buffer.from(b.toLowerCase(), 'hex');
  if (bufA.length !== 32 || bufB.length !== 32) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Computes canonical SHA-256 `consentDigest` containing ZERO raw PII.
 */
export function computeConsentDigest(input: {
  tenantId: string;
  principalId: string;
  principalRole: AllowedDpdpRole;
  purposeCode: string;
  noticeVersion: string;
  locale: AllowedDpdpLocale;
  grantedAtIso: string;
  expiresAtIso?: string | null;
}): string {
  const canonical = JSON.stringify([
    input.tenantId.toLowerCase(),
    input.principalId.toLowerCase(),
    input.principalRole,
    input.purposeCode,
    input.noticeVersion,
    input.locale,
    input.grantedAtIso,
    input.expiresAtIso ?? null,
  ]);
  return crypto.createHash('sha256').update(`DPDP2023_CONSENT:${canonical}`, 'utf8').digest('hex');
}

/**
 * Computes canonical SHA-256 `tombstoneDigest` binding erasure & statutory retention locks.
 */
export function computeErasureTombstoneDigest(
  receipt: Omit<ErasureTombstoneReceipt, 'tombstoneDigest'>
): string {
  const sortedRedacted = [...receipt.redactedNonStatutoryFields].sort();
  const sortedLocks = [...receipt.statutoryRetentionLocks]
    .slice()
    .sort((a, b) => a.datasetKey.localeCompare(b.datasetKey))
    .map((l) => [l.datasetKey, l.category, l.retainedUntilIso, l.legalBasis, l.status]);
  const sortedExpired = [...receipt.expiredStatutoryErasedDatasets].sort();

  const canonical = JSON.stringify([
    receipt.tombstoneId,
    receipt.tenantId,
    receipt.principalId,
    receipt.principalRole,
    receipt.erasedAtIso,
    receipt.activeConsentsRevokedCount,
    sortedRedacted,
    sortedLocks,
    sortedExpired,
    receipt.zeroRawPiiRetained,
  ]);

  return crypto
    .createHash('sha256')
    .update(`DPDP2023_TOMBSTONE:${canonical}`, 'utf8')
    .digest('hex');
}

function defaultStatutoryLegalBasis(category: StatutoryRetentionCategory): string {
  switch (category) {
    case 'GST_INVOICE':
      return 'CGST Act Sec. 36 — mandatory 72-month invoice retention';
    case 'EPFO_FILING':
      return 'EPF & MP Act 1952 — mandatory statutory provident fund audit retention';
    case 'ESIC_FILING':
      return 'ESI Act 1948 — mandatory statutory contribution record retention';
    case 'TDS_STATUTORY':
      return 'Income Tax Act 1961 — mandatory TDS filing retention';
    case 'PAYROLL_LEDGER':
      return 'Code on Wages / DPDP Act Sec. 17(1) — statutory payroll ledger retention';
  }
}

export class DpdpConsentLedger {
  private readonly grants = new Map<string, VerifiedConsentGrant>();
  private readonly tombstonesByPrincipal = new Map<string, ErasureTombstoneReceipt[]>();
  private readonly nowIso: () => string;

  constructor(options: { nowIso?: () => string } = {}) {
    this.nowIso = options.nowIso ?? (() => new Date().toISOString());
  }

  private principalScopeKey(tenantId: string, principalId: string): string {
    return JSON.stringify([tenantId, principalId]);
  }

  recordConsentGrant(input: ConsentGrantInput): VerifiedConsentGrant {
    if (!input || typeof input !== 'object') {
      throw new DpdpConsentError(400, 'INVALID_INPUT', 'Consent grant payload is required.');
    }
    assertZeroRawPii(input, 'consentGrant');

    const tenantId = validateUuid(input.tenantId, 'tenantId');
    const principalId = validateUuid(input.principalId, 'principalId');
    const principalRole = validateRole(input.principalRole, 'principalRole');

    if (typeof input.purposeCode !== 'string' || !PURPOSE_CODE_RE.test(input.purposeCode)) {
      throw new DpdpConsentError(
        400,
        'INVALID_INPUT',
        'purposeCode must match uppercase token /^[A-Z][A-Z0-9_]{2,63}$/.'
      );
    }

    if (typeof input.noticeVersion !== 'string' || !NOTICE_VERSION_RE.test(input.noticeVersion)) {
      throw new DpdpConsentError(
        400,
        'INVALID_INPUT',
        'noticeVersion must be a valid semantic notice version (e.g. v2.1.0).'
      );
    }

    if (typeof input.locale !== 'string' || !ALLOWED_LOCALE_SET.has(input.locale)) {
      throw new DpdpConsentError(
        400,
        'INVALID_INPUT',
        `locale must be one of: ${ALLOWED_DPDP_LOCALES.join(', ')}.`
      );
    }

    const granted = validateIsoTimestamp(input.grantedAtIso, 'grantedAtIso');
    let expiresAtIso: string | null = null;
    if (input.expiresAtIso !== undefined) {
      const expires = validateIsoTimestamp(input.expiresAtIso, 'expiresAtIso');
      if (expires.ms <= granted.ms) {
        throw new DpdpConsentError(
          400,
          'INVALID_INPUT',
          'expiresAtIso must be strictly after grantedAtIso.'
        );
      }
      expiresAtIso = expires.iso;
    }

    const expectedDigest = computeConsentDigest({
      tenantId,
      principalId,
      principalRole,
      purposeCode: input.purposeCode,
      noticeVersion: input.noticeVersion,
      locale: input.locale,
      grantedAtIso: granted.iso,
      expiresAtIso,
    });

    if (input.consentDigest !== undefined) {
      if (
        typeof input.consentDigest !== 'string' ||
        !SHA256_HEX_RE.test(input.consentDigest) ||
        !constantTimeHexMatch(input.consentDigest, expectedDigest)
      ) {
        throw new DpdpConsentError(
          400,
          'DIGEST_MISMATCH',
          'Provided consentDigest failed SHA-256 verification.'
        );
      }
    }

    const grantId = crypto.randomUUID();
    const record: VerifiedConsentGrant = {
      grantId,
      tenantId,
      principalId,
      principalRole,
      purposeCode: input.purposeCode,
      noticeVersion: input.noticeVersion,
      locale: input.locale,
      grantedAtIso: granted.iso,
      expiresAtIso,
      withdrawnAtIso: null,
      consentDigest: expectedDigest,
    };

    this.grants.set(grantId, record);
    return { ...record };
  }

  /**
   * Simulates or records right-to-withdrawal for a specific `(tenantId, principalId, purposeCode)`.
   */
  withdrawConsent(input: {
    tenantId: string;
    principalId: string;
    principalRole: AllowedDpdpRole;
    purposeCode: string;
    withdrawnAtIso?: string;
  }): VerifiedConsentGrant[] {
    const tenantId = validateUuid(input.tenantId, 'tenantId');
    const principalId = validateUuid(input.principalId, 'principalId');
    const principalRole = validateRole(input.principalRole, 'principalRole');
    if (typeof input.purposeCode !== 'string' || !PURPOSE_CODE_RE.test(input.purposeCode)) {
      throw new DpdpConsentError(400, 'INVALID_INPUT', 'Invalid purposeCode.');
    }
    const withdrawn = validateIsoTimestamp(input.withdrawnAtIso ?? this.nowIso(), 'withdrawnAtIso');

    const matching = [...this.grants.values()].filter(
      (g) =>
        g.tenantId === tenantId &&
        g.principalId === principalId &&
        g.principalRole === principalRole &&
        g.purposeCode === input.purposeCode
    );

    if (matching.length === 0) {
      throw new DpdpConsentError(
        404,
        'CONSENT_NOT_FOUND',
        `No consent grant found for purpose "${input.purposeCode}".`
      );
    }

    const active = matching.filter((g) => g.withdrawnAtIso === null);
    if (active.length === 0) {
      throw new DpdpConsentError(
        409,
        'CONSENT_ALREADY_WITHDRAWN',
        `Consent for purpose "${input.purposeCode}" was already withdrawn.`
      );
    }

    const updated: VerifiedConsentGrant[] = [];
    for (const grant of active) {
      const grantedMs = Date.parse(grant.grantedAtIso);
      if (withdrawn.ms < grantedMs) {
        throw new DpdpConsentError(
          400,
          'INVALID_TIMESTAMP',
          'withdrawnAtIso cannot precede grantedAtIso.'
        );
      }
      grant.withdrawnAtIso = withdrawn.iso;
      updated.push({ ...grant });
    }
    return updated;
  }

  /**
   * Checks strict purpose limitation without throwing. Fails closed on missing, expired,
   * withdrawn, tampered, or erased consents.
   */
  checkPurposePermitted(query: PurposeCheckInput): PurposeCheckResult {
    const tenantId = validateUuid(query.tenantId, 'tenantId');
    const principalId = validateUuid(query.principalId, 'principalId');
    const principalRole = validateRole(query.principalRole, 'principalRole');

    if (typeof query.purposeCode !== 'string' || !PURPOSE_CODE_RE.test(query.purposeCode)) {
      throw new DpdpConsentError(400, 'INVALID_INPUT', 'Invalid purposeCode.');
    }

    const now = validateIsoTimestamp(query.nowIso ?? this.nowIso(), 'nowIso');

    // Erasure tombstone revokes non-statutory processing immediately
    const tombstones =
      this.tombstonesByPrincipal.get(this.principalScopeKey(tenantId, principalId)) ?? [];
    if (tombstones.some((t) => Date.parse(t.erasedAtIso) <= now.ms)) {
      return {
        allowed: false,
        httpStatus: 403,
        code: 'CONSENT_REQUIRED',
        reason: 'ERASURE_TOMBSTONED',
        message: 'Processing denied: principal has an active DPDP erasure tombstone.',
      };
    }

    const tenantPrincipalGrants = [...this.grants.values()].filter(
      (g) => g.tenantId === tenantId && g.principalId === principalId
    );

    if (tenantPrincipalGrants.length === 0) {
      return {
        allowed: false,
        httpStatus: 403,
        code: 'CONSENT_REQUIRED',
        reason: 'MISSING_CONSENT',
        message: `No verified DPDP consent grant exists for purpose "${query.purposeCode}".`,
      };
    }

    const purposeGrants = tenantPrincipalGrants.filter(
      (g) => g.purposeCode === query.purposeCode
    );
    if (purposeGrants.length === 0) {
      return {
        allowed: false,
        httpStatus: 403,
        code: 'CONSENT_REQUIRED',
        reason: 'PURPOSE_MISMATCH',
        message: `Existing consent grants do not cover requested purpose "${query.purposeCode}".`,
      };
    }

    const roleMatched = purposeGrants.filter((g) => g.principalRole === principalRole);
    if (roleMatched.length === 0) {
      return {
        allowed: false,
        httpStatus: 403,
        code: 'CONSENT_REQUIRED',
        reason: 'ROLE_MISMATCH',
        message: `No consent grant matches principalRole "${principalRole}".`,
      };
    }

    // Check most recent grants first
    const ordered = roleMatched
      .slice()
      .sort((a, b) => Date.parse(b.grantedAtIso) - Date.parse(a.grantedAtIso));

    let lastDenial: ConsentDenialReason = 'MISSING_CONSENT';
    for (const grant of ordered) {
      const recomputed = computeConsentDigest({
        tenantId: grant.tenantId,
        principalId: grant.principalId,
        principalRole: grant.principalRole,
        purposeCode: grant.purposeCode,
        noticeVersion: grant.noticeVersion,
        locale: grant.locale,
        grantedAtIso: grant.grantedAtIso,
        expiresAtIso: grant.expiresAtIso,
      });

      if (!constantTimeHexMatch(grant.consentDigest, recomputed)) {
        lastDenial = 'DIGEST_INVALID';
        continue;
      }

      if (grant.withdrawnAtIso !== null && Date.parse(grant.withdrawnAtIso) <= now.ms) {
        lastDenial = 'CONSENT_WITHDRAWN';
        continue;
      }

      if (grant.expiresAtIso !== null && Date.parse(grant.expiresAtIso) <= now.ms) {
        lastDenial = 'CONSENT_EXPIRED';
        continue;
      }

      return {
        allowed: true,
        httpStatus: 200,
        code: 'OK',
        grantId: grant.grantId,
        message: `Verified DPDP consent active for purpose "${query.purposeCode}".`,
      };
    }

    return {
      allowed: false,
      httpStatus: 403,
      code: 'CONSENT_REQUIRED',
      reason: lastDenial,
      message: `DPDP consent rejected for purpose "${query.purposeCode}" (${lastDenial}).`,
    };
  }

  /**
   * Fails closed by throwing `DpdpConsentError(403, 'CONSENT_REQUIRED', ...)` if purpose is not permitted.
   */
  assertPurposePermitted(query: PurposeCheckInput): VerifiedConsentGrant {
    const check = this.checkPurposePermitted(query);
    if (!check.allowed || !check.grantId) {
      throw new DpdpConsentError(
        403,
        'CONSENT_REQUIRED',
        check.message,
        check.reason ?? 'MISSING_CONSENT'
      );
    }
    const grant = this.grants.get(check.grantId);
    if (!grant) {
      throw new DpdpConsentError(403, 'CONSENT_REQUIRED', 'Consent grant missing.', 'MISSING_CONSENT');
    }
    return { ...grant };
  }

  /**
   * Executes a DPDP Section 12 erasure request:
   *   - Revokes all active non-withdrawn consent grants for the principal in the tenant.
   *   - Redacts all non-statutory PII fields across submitted datasets.
   *   - Enforces statutory retention locks (`PAYROLL_LEDGER`, `GST_INVOICE`, `EPFO_FILING`,
   *     `ESIC_FILING`, `TDS_STATUTORY`) whenever `retainedUntilIso > requestedAtIso`.
   *   - Returns a cryptographically digested, PII-free `ErasureTombstoneReceipt`.
   */
  executeErasureRequest(input: ErasureRequestInput): ErasureTombstoneReceipt {
    if (!input || typeof input !== 'object') {
      throw new DpdpConsentError(400, 'INVALID_INPUT', 'Erasure request payload is required.');
    }
    assertZeroRawPii(input, 'erasureRequest');

    const tenantId = validateUuid(input.tenantId, 'tenantId');
    const principalId = validateUuid(input.principalId, 'principalId');
    const principalRole = validateRole(input.principalRole, 'principalRole');
    const erasedAt = validateIsoTimestamp(input.requestedAtIso, 'requestedAtIso');

    if (!Array.isArray(input.records)) {
      throw new DpdpConsentError(400, 'INVALID_INPUT', 'records must be an array.');
    }

    const redactedSet = new Set<string>();
    const statutoryLocks: StatutoryLockReceiptItem[] = [];
    const expiredStatutoryErasedDatasets: string[] = [];

    for (let i = 0; i < input.records.length; i += 1) {
      const rec = input.records[i];
      if (!rec || typeof rec !== 'object' || typeof rec.datasetKey !== 'string' || !DATASET_KEY_RE.test(rec.datasetKey)) {
        throw new DpdpConsentError(400, 'INVALID_INPUT', `Invalid datasetKey at records[${i}].`);
      }

      if (!Array.isArray(rec.nonStatutoryPiiFields)) {
        throw new DpdpConsentError(400, 'INVALID_INPUT', `nonStatutoryPiiFields must be an array at records[${i}].`);
      }

      for (const fieldName of rec.nonStatutoryPiiFields) {
        if (typeof fieldName !== 'string' || fieldName.trim().length === 0 || fieldName.length > 64) {
          throw new DpdpConsentError(400, 'INVALID_INPUT', `Invalid field name in nonStatutoryPiiFields at records[${i}].`);
        }
        redactedSet.add(`${rec.datasetKey}:${fieldName.trim()}`);
      }

      if (rec.statutoryCategory !== null) {
        if (!STATUTORY_CATEGORY_SET.has(rec.statutoryCategory)) {
          throw new DpdpConsentError(
            400,
            'INVALID_INPUT',
            `Unknown statutoryCategory "${String(rec.statutoryCategory)}" at records[${i}].`
          );
        }
        if (!rec.retainedUntilIso) {
          throw new DpdpConsentError(
            400,
            'INVALID_INPUT',
            `retainedUntilIso is required for statutory record "${rec.datasetKey}".`
          );
        }
        const retainUntil = validateIsoTimestamp(rec.retainedUntilIso, `records[${i}].retainedUntilIso`);
        if (retainUntil.ms > erasedAt.ms) {
          statutoryLocks.push({
            datasetKey: rec.datasetKey,
            category: rec.statutoryCategory,
            retainedUntilIso: retainUntil.iso,
            legalBasis:
              typeof rec.legalBasis === 'string' && rec.legalBasis.trim().length > 0
                ? rec.legalBasis.trim()
                : defaultStatutoryLegalBasis(rec.statutoryCategory),
            status: 'STATUTORY_RETENTION_LOCKED',
          });
        } else {
          expiredStatutoryErasedDatasets.push(rec.datasetKey);
        }
      }
    }

    // Revoke all remaining active consents for this principal in this tenant
    let revokedCount = 0;
    for (const grant of this.grants.values()) {
      if (
        grant.tenantId === tenantId &&
        grant.principalId === principalId &&
        grant.withdrawnAtIso === null
      ) {
        grant.withdrawnAtIso = erasedAt.iso;
        revokedCount += 1;
      }
    }

    const baseReceipt: Omit<ErasureTombstoneReceipt, 'tombstoneDigest'> = {
      tombstoneId: crypto.randomUUID(),
      tenantId,
      principalId,
      principalRole,
      erasedAtIso: erasedAt.iso,
      activeConsentsRevokedCount: revokedCount,
      redactedNonStatutoryFields: [...redactedSet].sort(),
      statutoryRetentionLocks: statutoryLocks,
      expiredStatutoryErasedDatasets: expiredStatutoryErasedDatasets.sort(),
      zeroRawPiiRetained: true,
    };

    const receipt: ErasureTombstoneReceipt = {
      ...baseReceipt,
      tombstoneDigest: computeErasureTombstoneDigest(baseReceipt),
    };

    const scopeKey = this.principalScopeKey(tenantId, principalId);
    const list = this.tombstonesByPrincipal.get(scopeKey) ?? [];
    list.push(receipt);
    this.tombstonesByPrincipal.set(scopeKey, list);

    return {
      ...receipt,
      redactedNonStatutoryFields: [...receipt.redactedNonStatutoryFields],
      statutoryRetentionLocks: receipt.statutoryRetentionLocks.map((l) => ({ ...l })),
      expiredStatutoryErasedDatasets: [...receipt.expiredStatutoryErasedDatasets],
    };
  }

  /**
   * Verifies an `ErasureTombstoneReceipt` fail-closed against tampering, forbidden roles,
   * and accidental raw PII leakage.
   */
  verifyErasureTombstoneReceipt(receipt: ErasureTombstoneReceipt): TombstoneVerificationResult {
    try {
      if (!receipt || typeof receipt !== 'object') {
        return { ok: false, code: 'INVALID_INPUT', message: 'Tombstone receipt object required.' };
      }
      assertZeroRawPii(receipt, 'tombstoneReceipt');
      validateUuid(receipt.tombstoneId, 'tombstoneId');
      validateUuid(receipt.tenantId, 'tenantId');
      validateUuid(receipt.principalId, 'principalId');
      validateRole(receipt.principalRole, 'principalRole');
      validateIsoTimestamp(receipt.erasedAtIso, 'erasedAtIso');

      if (receipt.zeroRawPiiRetained !== true) {
        return {
          ok: false,
          code: 'RAW_PII_REJECTED',
          message: 'Tombstone receipt must confirm zeroRawPiiRetained === true.',
        };
      }

      if (typeof receipt.tombstoneDigest !== 'string' || !SHA256_HEX_RE.test(receipt.tombstoneDigest)) {
        return {
          ok: false,
          code: 'DIGEST_MISMATCH',
          message: 'Tombstone receipt contains malformed SHA-256 digest.',
        };
      }

      const { tombstoneDigest, ...base } = receipt;
      const expectedDigest = computeErasureTombstoneDigest(base);
      if (!constantTimeHexMatch(tombstoneDigest, expectedDigest)) {
        return {
          ok: false,
          code: 'DIGEST_MISMATCH',
          message: 'Tombstone receipt SHA-256 digest verification failed (possible tampering).',
        };
      }

      return {
        ok: true,
        code: 'OK',
        message: 'Erasure tombstone receipt verified with intact statutory retention locks.',
      };
    } catch (err) {
      if (err instanceof DpdpConsentError) {
        const mappedCode =
          err.code === 'FORBIDDEN_ROLE'
            ? 'FORBIDDEN_ROLE'
            : err.code === 'RAW_PII_REJECTED'
              ? 'RAW_PII_REJECTED'
              : 'INVALID_INPUT';
        return { ok: false, code: mappedCode, message: err.message };
      }
      return { ok: false, code: 'INVALID_INPUT', message: 'Invalid tombstone receipt.' };
    }
  }
}
