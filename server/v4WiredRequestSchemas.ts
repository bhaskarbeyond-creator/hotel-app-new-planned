/**
 * AtithiOps V4 — Zero-Dependency Runtime Request Payload Schema Validators
 *
 * Fail-closed validators for 9 core operational mutation endpoints:
 *   1. bookings               (`validateCreateBookingRequest`)
 *   2. shift-quotes           (`validateCreateShiftQuoteRequest`)
 *   3. attendance-checkin     (`validateAttendanceCheckInRequest`)
 *   4. standby-callouts       (`validateCreateStandbyCalloutRequest`)
 *   5. approvals-decision     (`validateApprovalDecisionRequest`)
 *   6. dispute-creation       (`validateCreateDisputeRequest`)
 *   7. compliance-doc-upload  (`validateComplianceDocUploadRequest`)
 *   8. invoice-export         (`validateInvoiceExportRequest`)
 *   9. webhook-subscription   (`validateWebhookSubscriptionRequest`)
 *
 * Security & Contract Invariants:
 *   - Pure zero external dependencies (zero `import` / `require`).
 *   - Strict UUIDv4, calendar-checked ISO-8601 date/timestamp, unsigned BigInt paise string,
 *     Indian E.164 phone (`+91[6-9]\d{9}`), and bounded pagination (`limit 1..100`, default 25).
 *   - Strict 4-role allowlist ONLY (`ADMIN | BUYER | AGENCY | WORKER` — hard fails `SYSTEM`/`OPERATOR`).
 *   - Safe text validator rejects raw Aadhaar, PAN, OTP, Bearer tokens, JWTs, and control chars.
 *   - Rejects unknown fields and prototype-pollution keys fail-closed (`UNKNOWN_FIELD`).
 */

export const ALLOWED_FOUR_ROLES = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'] as const;
export type AllowedFourRole = (typeof ALLOWED_FOUR_ROLES)[number];

export const DEFAULT_PAGINATION_LIMIT = 25 as const;
export const MAX_PAGINATION_LIMIT = 100 as const;

export type WiredSchemaEndpoint =
  | 'bookings'
  | 'shift-quotes'
  | 'attendance-checkin'
  | 'standby-callouts'
  | 'approvals-decision'
  | 'dispute-creation'
  | 'compliance-doc-upload'
  | 'invoice-export'
  | 'webhook-subscription';

export type SchemaIssueCode =
  | 'INVALID_OBJECT'
  | 'UNKNOWN_FIELD'
  | 'MISSING_FIELD'
  | 'INVALID_UUID_V4'
  | 'INVALID_ISO_DATE'
  | 'INVALID_ISO_TIMESTAMP'
  | 'INVALID_PAISE_STRING'
  | 'INVALID_INDIAN_PHONE'
  | 'FORBIDDEN_ROLE'
  | 'UNSAFE_PII_OR_TEXT'
  | 'INVALID_PAGINATION'
  | 'INVALID_ENUM'
  | 'INVALID_RANGE'
  | 'INVALID_TYPE'
  | 'INVALID_URL'
  | 'INVARIANT_VIOLATION';

export interface SchemaIssue {
  field: string;
  code: SchemaIssueCode;
  message: string;
}

export type ValidationResult<T> =
  | { ok: true; data: T }
  | { ok: false; issues: SchemaIssue[] };

const UUID_V4_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_TIMESTAMP_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|([+-])(\d{2}):(\d{2}))$/;
const UNSIGNED_PAISE_STRING_RE = /^(?:0|[1-9]\d*)$/;
const INDIAN_E164_PHONE_RE = /^\+91[6-9]\d{9}$/;
const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]/;
const CITY_CODE_RE = /^[A-Z0-9_-]{2,16}$/;
const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9._:-]{8,128}$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const EVENT_TOKEN_RE = /^[a-z0-9._-]{3,64}$/;
const SIGNING_KEY_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

const FORBIDDEN_ROLES = new Set<string>(['SYSTEM', 'OPERATOR']);
const ALLOWED_ROLE_SET = new Set<string>(ALLOWED_FOUR_ROLES);
const BANNED_PROTOTYPE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

// PII & credential detectors for fail-closed safe text sanitization
const AADHAAR_12_RE = /(?<!\d)\d{4}[\s-]?\d{4}[\s-]?\d{4}(?!\d)/;
const PAN_RE = /\b[A-Z]{5}\d{4}[A-Z]\b/i;
const OTP_TAGGED_RE =
  /\b(?:otp|one[- ]?time[- ]?(?:pass(?:word|code)?|pin)|verification[- ]?code|passcode)\b\s*[:=#-]?\s*\d{4,8}\b/i;
const OTP_STANDALONE_6_RE = /(?<!\d)\d{6}(?!\d)/;
const BEARER_RE = /\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/i;
const JWT_LIKE_RE = new RegExp(`\\b${'eyJ'}[A-Za-z0-9_-]{8,}\\.${'eyJ'}[A-Za-z0-9_-]{8,}`, 'i');
const KEY_PREFIX_RE = new RegExp(
  `\\b(?:${'sk_'}${'live_'}|${'rzp_'}${'live_'}|${'ghp_'}|${'AK'}${'IA'})[A-Za-z0-9]{6,}\\b`,
  'i'
);

function foldIndicAndZeroWidth(raw: string): string {
  return raw
    .normalize('NFKC')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF\u00AD]/g, '')
    .replace(/[\u0966-\u096F]/g, (c) => String(c.charCodeAt(0) - 0x0966))
    .replace(/[\u0C66-\u0C6F]/g, (c) => String(c.charCodeAt(0) - 0x0c66));
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function checkAllowedKeys(
  obj: Record<string, unknown>,
  allowedKeys: ReadonlySet<string>,
  issues: SchemaIssue[]
): void {
  for (const key of Object.keys(obj)) {
    if (BANNED_PROTOTYPE_KEYS.has(key) || !allowedKeys.has(key)) {
      issues.push({
        field: key,
        code: 'UNKNOWN_FIELD',
        message: `Unexpected or disallowed field "${key}".`,
      });
    }
  }
}

export function validateUuidV4(
  value: unknown,
  field: string,
  issues: SchemaIssue[]
): string | null {
  if (value === undefined || value === null) {
    issues.push({ field, code: 'MISSING_FIELD', message: `${field} is required.` });
    return null;
  }
  if (typeof value !== 'string' || !UUID_V4_RE.test(value)) {
    issues.push({
      field,
      code: 'INVALID_UUID_V4',
      message: `${field} must be a valid RFC-4122 UUIDv4 string.`,
    });
    return null;
  }
  return value.toLowerCase();
}

export function validateIsoDate(
  value: unknown,
  field: string,
  issues: SchemaIssue[]
): string | null {
  if (value === undefined || value === null) {
    issues.push({ field, code: 'MISSING_FIELD', message: `${field} is required.` });
    return null;
  }
  if (typeof value !== 'string') {
    issues.push({
      field,
      code: 'INVALID_ISO_DATE',
      message: `${field} must be an ISO-8601 date string (YYYY-MM-DD).`,
    });
    return null;
  }
  const m = ISO_DATE_RE.exec(value);
  if (!m) {
    issues.push({
      field,
      code: 'INVALID_ISO_DATE',
      message: `${field} must match YYYY-MM-DD.`,
    });
    return null;
  }
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    issues.push({
      field,
      code: 'INVALID_ISO_DATE',
      message: `${field} "${value}" is not a valid calendar date.`,
    });
    return null;
  }
  return value;
}

export function validateIsoTimestamp(
  value: unknown,
  field: string,
  issues: SchemaIssue[]
): string | null {
  if (value === undefined || value === null) {
    issues.push({ field, code: 'MISSING_FIELD', message: `${field} is required.` });
    return null;
  }
  if (typeof value !== 'string') {
    issues.push({
      field,
      code: 'INVALID_ISO_TIMESTAMP',
      message: `${field} must be an ISO-8601 timestamp string.`,
    });
    return null;
  }
  const m = ISO_TIMESTAMP_RE.exec(value);
  if (!m) {
    issues.push({
      field,
      code: 'INVALID_ISO_TIMESTAMP',
      message: `${field} must be a valid ISO-8601 timestamp with explicit timezone (Z or ±HH:MM).`,
    });
    return null;
  }
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const min = Number(m[5]);
  const sec = Number(m[6]);
  const tzSign = m[8];
  const tzHour = m[10] ? Number(m[10]) : 0;
  const tzMin = m[11] ? Number(m[11]) : 0;

  const calendarCheck = new Date(Date.UTC(year, month - 1, day));
  if (
    calendarCheck.getUTCFullYear() !== year ||
    calendarCheck.getUTCMonth() !== month - 1 ||
    calendarCheck.getUTCDate() !== day ||
    hour > 23 ||
    min > 59 ||
    sec > 59 ||
    (tzSign !== 'Z' && (tzHour > 23 || tzMin > 59))
  ) {
    issues.push({
      field,
      code: 'INVALID_ISO_TIMESTAMP',
      message: `${field} "${value}" contains out-of-range calendar or time fields.`,
    });
    return null;
  }

  if (Number.isNaN(Date.parse(value))) {
    issues.push({
      field,
      code: 'INVALID_ISO_TIMESTAMP',
      message: `${field} could not be parsed as an ISO-8601 timestamp.`,
    });
    return null;
  }
  return value;
}

export function validateUnsignedPaiseString(
  value: unknown,
  field: string,
  issues: SchemaIssue[],
  options: { allowZero?: boolean; exactZeroOnly?: boolean } = {}
): string | null {
  if (value === undefined || value === null) {
    issues.push({ field, code: 'MISSING_FIELD', message: `${field} is required.` });
    return null;
  }
  if (typeof value !== 'string') {
    issues.push({
      field,
      code: 'INVALID_PAISE_STRING',
      message: `${field} must be an unsigned decimal integer string (never a raw JS number or float).`,
    });
    return null;
  }
  if (!UNSIGNED_PAISE_STRING_RE.test(value)) {
    issues.push({
      field,
      code: 'INVALID_PAISE_STRING',
      message: `${field} must match unsigned integer pattern /^(?:0|[1-9]\\d*)$/.`,
    });
    return null;
  }
  const big = BigInt(value);
  if (options.exactZeroOnly && big !== 0n) {
    issues.push({
      field,
      code: 'INVARIANT_VIOLATION',
      message: `${field} must strictly equal "0" (₹0 worker fee forever).`,
    });
    return null;
  }
  if (options.allowZero === false && big === 0n) {
    issues.push({
      field,
      code: 'INVALID_PAISE_STRING',
      message: `${field} must be strictly greater than "0".`,
    });
    return null;
  }
  return value;
}

export function validateIndianE164Phone(
  value: unknown,
  field: string,
  issues: SchemaIssue[]
): string | null {
  if (value === undefined || value === null) {
    issues.push({ field, code: 'MISSING_FIELD', message: `${field} is required.` });
    return null;
  }
  if (typeof value !== 'string' || !INDIAN_E164_PHONE_RE.test(value)) {
    issues.push({
      field,
      code: 'INVALID_INDIAN_PHONE',
      message: `${field} must be a valid Indian E.164 mobile number (+91[6-9]XXXXXXXXX).`,
    });
    return null;
  }
  return value;
}

export function validateFourRole<T extends AllowedFourRole = AllowedFourRole>(
  value: unknown,
  field: string,
  issues: SchemaIssue[],
  subset?: readonly T[]
): T | null {
  if (value === undefined || value === null) {
    issues.push({ field, code: 'MISSING_FIELD', message: `${field} is required.` });
    return null;
  }
  if (typeof value !== 'string') {
    issues.push({
      field,
      code: 'FORBIDDEN_ROLE',
      message: `${field} must be one of ADMIN | BUYER | AGENCY | WORKER.`,
    });
    return null;
  }
  if (FORBIDDEN_ROLES.has(value) || !ALLOWED_ROLE_SET.has(value)) {
    issues.push({
      field,
      code: 'FORBIDDEN_ROLE',
      message: `Role "${value}" is forbidden; strictly allowed roles are ADMIN, BUYER, AGENCY, WORKER.`,
    });
    return null;
  }
  if (subset && !subset.includes(value as T)) {
    issues.push({
      field,
      code: 'FORBIDDEN_ROLE',
      message: `Role "${value}" is not permitted for this operation (allowed: ${subset.join(', ')}).`,
    });
    return null;
  }
  return value as T;
}

export function containsRawPiiOrSecret(raw: string): boolean {
  const folded = foldIndicAndZeroWidth(raw);
  return (
    AADHAAR_12_RE.test(folded) ||
    PAN_RE.test(folded) ||
    OTP_TAGGED_RE.test(folded) ||
    OTP_STANDALONE_6_RE.test(folded) ||
    BEARER_RE.test(folded) ||
    JWT_LIKE_RE.test(folded) ||
    KEY_PREFIX_RE.test(folded)
  );
}

export function validateSafeText(
  value: unknown,
  field: string,
  issues: SchemaIssue[],
  options: { min: number; max: number; optional?: boolean }
): string | null | undefined {
  if (value === undefined || value === null) {
    if (options.optional) return undefined;
    issues.push({ field, code: 'MISSING_FIELD', message: `${field} is required.` });
    return null;
  }
  if (typeof value !== 'string') {
    issues.push({ field, code: 'INVALID_TYPE', message: `${field} must be a string.` });
    return null;
  }
  const trimmed = value.trim();
  if (CONTROL_CHARS_RE.test(value)) {
    issues.push({
      field,
      code: 'UNSAFE_PII_OR_TEXT',
      message: `${field} must not contain control characters.`,
    });
    return null;
  }
  if (trimmed.length < options.min || trimmed.length > options.max) {
    issues.push({
      field,
      code: 'INVALID_RANGE',
      message: `${field} length must be between ${options.min} and ${options.max} characters.`,
    });
    return null;
  }
  if (containsRawPiiOrSecret(trimmed)) {
    issues.push({
      field,
      code: 'UNSAFE_PII_OR_TEXT',
      message: `${field} rejected: raw Aadhaar, PAN, OTP, Bearer token, or credential fragments are forbidden.`,
    });
    return null;
  }
  return trimmed;
}

export interface BoundedPagination {
  limit: number;
  cursor?: string;
}

export function validatePaginationParams(
  rawLimit: unknown,
  rawCursor: unknown,
  issues: SchemaIssue[]
): BoundedPagination {
  let limit: number = DEFAULT_PAGINATION_LIMIT;
  if (rawLimit !== undefined) {
    if (
      typeof rawLimit !== 'number' ||
      !Number.isInteger(rawLimit) ||
      rawLimit < 1 ||
      rawLimit > MAX_PAGINATION_LIMIT
    ) {
      issues.push({
        field: 'limit',
        code: 'INVALID_PAGINATION',
        message: `limit must be an integer between 1 and ${MAX_PAGINATION_LIMIT}.`,
      });
    } else {
      limit = rawLimit;
    }
  }

  let cursor: string | undefined;
  if (rawCursor !== undefined) {
    if (
      typeof rawCursor !== 'string' ||
      rawCursor.trim().length === 0 ||
      rawCursor.length > 512 ||
      CONTROL_CHARS_RE.test(rawCursor)
    ) {
      issues.push({
        field: 'cursor',
        code: 'INVALID_PAGINATION',
        message: 'cursor must be a non-empty string up to 512 characters without control chars.',
      });
    } else {
      cursor = rawCursor;
    }
  }

  return cursor !== undefined ? { limit, cursor } : { limit };
}

function validateSafeIntRange(
  value: unknown,
  field: string,
  min: number,
  max: number,
  issues: SchemaIssue[]
): number | null {
  if (value === undefined || value === null) {
    issues.push({ field, code: 'MISSING_FIELD', message: `${field} is required.` });
    return null;
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    issues.push({
      field,
      code: 'INVALID_RANGE',
      message: `${field} must be an integer between ${min} and ${max}.`,
    });
    return null;
  }
  return value;
}

function validateBoolean(
  value: unknown,
  field: string,
  issues: SchemaIssue[]
): boolean | null {
  if (value === undefined || value === null) {
    issues.push({ field, code: 'MISSING_FIELD', message: `${field} is required.` });
    return null;
  }
  if (typeof value !== 'boolean') {
    issues.push({ field, code: 'INVALID_TYPE', message: `${field} must be a boolean.` });
    return null;
  }
  return value;
}

function validateEnum<T extends string>(
  value: unknown,
  field: string,
  allowed: readonly T[],
  issues: SchemaIssue[]
): T | null {
  if (value === undefined || value === null) {
    issues.push({ field, code: 'MISSING_FIELD', message: `${field} is required.` });
    return null;
  }
  if (typeof value !== 'string' || !allowed.includes(value as T)) {
    issues.push({
      field,
      code: 'INVALID_ENUM',
      message: `${field} must be one of: ${allowed.join(', ')}.`,
    });
    return null;
  }
  return value as T;
}

function validatePatternToken(
  value: unknown,
  field: string,
  pattern: RegExp,
  label: string,
  issues: SchemaIssue[]
): string | null {
  if (value === undefined || value === null) {
    issues.push({ field, code: 'MISSING_FIELD', message: `${field} is required.` });
    return null;
  }
  if (typeof value !== 'string' || !pattern.test(value)) {
    issues.push({
      field,
      code: 'INVALID_TYPE',
      message: `${field} must match valid ${label} format.`,
    });
    return null;
  }
  return value;
}

function isPrivateOrBlockedHostname(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '[::1]' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (
      a === 127 ||
      a === 10 ||
      a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    ) {
      return true;
    }
  }
  return false;
}

function validateHttpsWebhookUrl(
  value: unknown,
  field: string,
  issues: SchemaIssue[]
): string | null {
  if (value === undefined || value === null) {
    issues.push({ field, code: 'MISSING_FIELD', message: `${field} is required.` });
    return null;
  }
  if (typeof value !== 'string' || value.length > 512 || CONTROL_CHARS_RE.test(value)) {
    issues.push({ field, code: 'INVALID_URL', message: `${field} must be a valid HTTPS URL.` });
    return null;
  }
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:' || !parsed.hostname || parsed.username || parsed.password) {
      issues.push({
        field,
        code: 'INVALID_URL',
        message: `${field} must use https:// with no embedded credentials.`,
      });
      return null;
    }
    if (isPrivateOrBlockedHostname(parsed.hostname)) {
      issues.push({
        field,
        code: 'INVALID_URL',
        message: `${field} targets a disallowed private or loopback host.`,
      });
      return null;
    }
    return parsed.toString();
  } catch {
    issues.push({ field, code: 'INVALID_URL', message: `${field} is malformed.` });
    return null;
  }
}

// ---------------------------------------------------------------------------
// 9 Endpoint Request DTOs & Validators
// ---------------------------------------------------------------------------

export interface CreateBookingRequest {
  propertyId: string;
  buyerUserId: string;
  actorRole: 'BUYER' | 'ADMIN';
  cityCode: string;
  roleCategory: 'BANQUET_SERVER' | 'STEWARD' | 'KITCHEN_HELPER' | 'HOUSEKEEPING' | 'CAPTAIN';
  headcount: number;
  shiftDate: string;
  startsAt: string;
  endsAt: string;
  offeredRatePaise: string;
  workerFeePaise: '0';
  contactPhone: string;
  notes?: string;
  idempotencyKey: string;
}

const BOOKING_KEYS = new Set([
  'propertyId',
  'buyerUserId',
  'actorRole',
  'cityCode',
  'roleCategory',
  'headcount',
  'shiftDate',
  'startsAt',
  'endsAt',
  'offeredRatePaise',
  'workerFeePaise',
  'contactPhone',
  'notes',
  'idempotencyKey',
]);

export function validateCreateBookingRequest(
  rawBody: unknown
): ValidationResult<CreateBookingRequest> {
  if (!isPlainRecord(rawBody)) {
    return { ok: false, issues: [{ field: '$', code: 'INVALID_OBJECT', message: 'Request body must be a plain JSON object.' }] };
  }
  const issues: SchemaIssue[] = [];
  checkAllowedKeys(rawBody, BOOKING_KEYS, issues);

  const propertyId = validateUuidV4(rawBody.propertyId, 'propertyId', issues);
  const buyerUserId = validateUuidV4(rawBody.buyerUserId, 'buyerUserId', issues);
  const actorRole = validateFourRole<'BUYER' | 'ADMIN'>(rawBody.actorRole, 'actorRole', issues, ['BUYER', 'ADMIN']);
  const cityCode = validatePatternToken(rawBody.cityCode, 'cityCode', CITY_CODE_RE, 'city code', issues);
  const roleCategory = validateEnum(
    rawBody.roleCategory,
    'roleCategory',
    ['BANQUET_SERVER', 'STEWARD', 'KITCHEN_HELPER', 'HOUSEKEEPING', 'CAPTAIN'] as const,
    issues
  );
  const headcount = validateSafeIntRange(rawBody.headcount, 'headcount', 1, 500, issues);
  const shiftDate = validateIsoDate(rawBody.shiftDate, 'shiftDate', issues);
  const startsAt = validateIsoTimestamp(rawBody.startsAt, 'startsAt', issues);
  const endsAt = validateIsoTimestamp(rawBody.endsAt, 'endsAt', issues);
  if (startsAt && endsAt && Date.parse(endsAt) <= Date.parse(startsAt)) {
    issues.push({ field: 'endsAt', code: 'INVALID_RANGE', message: 'endsAt must be strictly after startsAt.' });
  }
  const offeredRatePaise = validateUnsignedPaiseString(rawBody.offeredRatePaise, 'offeredRatePaise', issues, { allowZero: false });
  const workerFeePaise = validateUnsignedPaiseString(rawBody.workerFeePaise, 'workerFeePaise', issues, { exactZeroOnly: true });
  const contactPhone = validateIndianE164Phone(rawBody.contactPhone, 'contactPhone', issues);
  const notes = validateSafeText(rawBody.notes, 'notes', issues, { min: 1, max: 240, optional: true });
  const idempotencyKey = validatePatternToken(rawBody.idempotencyKey, 'idempotencyKey', IDEMPOTENCY_KEY_RE, 'idempotencyKey', issues);

  if (issues.length > 0) return { ok: false, issues };
  return {
    ok: true,
    data: {
      propertyId: propertyId!,
      buyerUserId: buyerUserId!,
      actorRole: actorRole!,
      cityCode: cityCode!,
      roleCategory: roleCategory!,
      headcount: headcount!,
      shiftDate: shiftDate!,
      startsAt: startsAt!,
      endsAt: endsAt!,
      offeredRatePaise: offeredRatePaise!,
      workerFeePaise: workerFeePaise as '0',
      contactPhone: contactPhone!,
      ...(notes ? { notes } : {}),
      idempotencyKey: idempotencyKey!,
    },
  };
}

export interface CreateShiftQuoteRequest {
  bookingId: string;
  agencyUserId: string;
  actorRole: 'AGENCY' | 'ADMIN';
  quotedRatePaise: string;
  workerFeePaise: '0';
  committedHeadcount: number;
  validUntil: string;
  notes?: string;
  idempotencyKey: string;
}

const SHIFT_QUOTE_KEYS = new Set([
  'bookingId',
  'agencyUserId',
  'actorRole',
  'quotedRatePaise',
  'workerFeePaise',
  'committedHeadcount',
  'validUntil',
  'notes',
  'idempotencyKey',
]);

export function validateCreateShiftQuoteRequest(
  rawBody: unknown
): ValidationResult<CreateShiftQuoteRequest> {
  if (!isPlainRecord(rawBody)) {
    return { ok: false, issues: [{ field: '$', code: 'INVALID_OBJECT', message: 'Request body must be a plain JSON object.' }] };
  }
  const issues: SchemaIssue[] = [];
  checkAllowedKeys(rawBody, SHIFT_QUOTE_KEYS, issues);

  const bookingId = validateUuidV4(rawBody.bookingId, 'bookingId', issues);
  const agencyUserId = validateUuidV4(rawBody.agencyUserId, 'agencyUserId', issues);
  const actorRole = validateFourRole<'AGENCY' | 'ADMIN'>(rawBody.actorRole, 'actorRole', issues, ['AGENCY', 'ADMIN']);
  const quotedRatePaise = validateUnsignedPaiseString(rawBody.quotedRatePaise, 'quotedRatePaise', issues, { allowZero: false });
  const workerFeePaise = validateUnsignedPaiseString(rawBody.workerFeePaise, 'workerFeePaise', issues, { exactZeroOnly: true });
  const committedHeadcount = validateSafeIntRange(rawBody.committedHeadcount, 'committedHeadcount', 1, 500, issues);
  const validUntil = validateIsoTimestamp(rawBody.validUntil, 'validUntil', issues);
  const notes = validateSafeText(rawBody.notes, 'notes', issues, { min: 1, max: 240, optional: true });
  const idempotencyKey = validatePatternToken(rawBody.idempotencyKey, 'idempotencyKey', IDEMPOTENCY_KEY_RE, 'idempotencyKey', issues);

  if (issues.length > 0) return { ok: false, issues };
  return {
    ok: true,
    data: {
      bookingId: bookingId!,
      agencyUserId: agencyUserId!,
      actorRole: actorRole!,
      quotedRatePaise: quotedRatePaise!,
      workerFeePaise: workerFeePaise as '0',
      committedHeadcount: committedHeadcount!,
      validUntil: validUntil!,
      ...(notes ? { notes } : {}),
      idempotencyKey: idempotencyKey!,
    },
  };
}

export interface AttendanceCheckInRequest {
  assignmentId: string;
  bookingId: string;
  qrJti: string;
  actorId: string;
  actorRole: 'WORKER' | 'BUYER' | 'ADMIN';
  eventType: 'CHECK_IN' | 'CHECK_OUT';
  recordedAt: string;
  coarseZone?: string;
  idempotencyKey: string;
}

const ATTENDANCE_CHECKIN_KEYS = new Set([
  'assignmentId',
  'bookingId',
  'qrJti',
  'actorId',
  'actorRole',
  'eventType',
  'recordedAt',
  'coarseZone',
  'idempotencyKey',
]);

export function validateAttendanceCheckInRequest(
  rawBody: unknown
): ValidationResult<AttendanceCheckInRequest> {
  if (!isPlainRecord(rawBody)) {
    return { ok: false, issues: [{ field: '$', code: 'INVALID_OBJECT', message: 'Request body must be a plain JSON object.' }] };
  }
  const issues: SchemaIssue[] = [];
  checkAllowedKeys(rawBody, ATTENDANCE_CHECKIN_KEYS, issues);

  const assignmentId = validateUuidV4(rawBody.assignmentId, 'assignmentId', issues);
  const bookingId = validateUuidV4(rawBody.bookingId, 'bookingId', issues);
  const qrJti = validateUuidV4(rawBody.qrJti, 'qrJti', issues);
  const actorId = validateUuidV4(rawBody.actorId, 'actorId', issues);
  const actorRole = validateFourRole<'WORKER' | 'BUYER' | 'ADMIN'>(rawBody.actorRole, 'actorRole', issues, ['WORKER', 'BUYER', 'ADMIN']);
  const eventType = validateEnum(rawBody.eventType, 'eventType', ['CHECK_IN', 'CHECK_OUT'] as const, issues);
  const recordedAt = validateIsoTimestamp(rawBody.recordedAt, 'recordedAt', issues);
  const coarseZone = validateSafeText(rawBody.coarseZone, 'coarseZone', issues, { min: 2, max: 64, optional: true });
  const idempotencyKey = validatePatternToken(rawBody.idempotencyKey, 'idempotencyKey', IDEMPOTENCY_KEY_RE, 'idempotencyKey', issues);

  if (issues.length > 0) return { ok: false, issues };
  return {
    ok: true,
    data: {
      assignmentId: assignmentId!,
      bookingId: bookingId!,
      qrJti: qrJti!,
      actorId: actorId!,
      actorRole: actorRole!,
      eventType: eventType!,
      recordedAt: recordedAt!,
      ...(coarseZone ? { coarseZone } : {}),
      idempotencyKey: idempotencyKey!,
    },
  };
}

export interface CreateStandbyCalloutRequest {
  bookingId: string;
  standbyPoolId: string;
  requestedByUserId: string;
  actorRole: 'BUYER' | 'AGENCY' | 'ADMIN';
  headcountNeeded: number;
  reportingBy: string;
  contactPhone: string;
  reason: string;
  idempotencyKey: string;
}

const STANDBY_CALLOUT_KEYS = new Set([
  'bookingId',
  'standbyPoolId',
  'requestedByUserId',
  'actorRole',
  'headcountNeeded',
  'reportingBy',
  'contactPhone',
  'reason',
  'idempotencyKey',
]);

export function validateCreateStandbyCalloutRequest(
  rawBody: unknown
): ValidationResult<CreateStandbyCalloutRequest> {
  if (!isPlainRecord(rawBody)) {
    return { ok: false, issues: [{ field: '$', code: 'INVALID_OBJECT', message: 'Request body must be a plain JSON object.' }] };
  }
  const issues: SchemaIssue[] = [];
  checkAllowedKeys(rawBody, STANDBY_CALLOUT_KEYS, issues);

  const bookingId = validateUuidV4(rawBody.bookingId, 'bookingId', issues);
  const standbyPoolId = validateUuidV4(rawBody.standbyPoolId, 'standbyPoolId', issues);
  const requestedByUserId = validateUuidV4(rawBody.requestedByUserId, 'requestedByUserId', issues);
  const actorRole = validateFourRole<'BUYER' | 'AGENCY' | 'ADMIN'>(rawBody.actorRole, 'actorRole', issues, ['BUYER', 'AGENCY', 'ADMIN']);
  const headcountNeeded = validateSafeIntRange(rawBody.headcountNeeded, 'headcountNeeded', 1, 50, issues);
  const reportingBy = validateIsoTimestamp(rawBody.reportingBy, 'reportingBy', issues);
  const contactPhone = validateIndianE164Phone(rawBody.contactPhone, 'contactPhone', issues);
  const reason = validateSafeText(rawBody.reason, 'reason', issues, { min: 3, max: 240 });
  const idempotencyKey = validatePatternToken(rawBody.idempotencyKey, 'idempotencyKey', IDEMPOTENCY_KEY_RE, 'idempotencyKey', issues);

  if (issues.length > 0) return { ok: false, issues };
  return {
    ok: true,
    data: {
      bookingId: bookingId!,
      standbyPoolId: standbyPoolId!,
      requestedByUserId: requestedByUserId!,
      actorRole: actorRole!,
      headcountNeeded: headcountNeeded!,
      reportingBy: reportingBy!,
      contactPhone: contactPhone!,
      reason: reason!,
      idempotencyKey: idempotencyKey!,
    },
  };
}

export interface ApprovalDecisionRequest {
  approvalId: string;
  decidedByUserId: string;
  actorRole: 'ADMIN' | 'BUYER';
  decision: 'APPROVED' | 'REJECTED' | 'REVISION_REQUESTED';
  decidedAt: string;
  reason: string;
  mfaStepUpId?: string;
  idempotencyKey: string;
}

const APPROVAL_DECISION_KEYS = new Set([
  'approvalId',
  'decidedByUserId',
  'actorRole',
  'decision',
  'decidedAt',
  'reason',
  'mfaStepUpId',
  'idempotencyKey',
]);

export function validateApprovalDecisionRequest(
  rawBody: unknown
): ValidationResult<ApprovalDecisionRequest> {
  if (!isPlainRecord(rawBody)) {
    return { ok: false, issues: [{ field: '$', code: 'INVALID_OBJECT', message: 'Request body must be a plain JSON object.' }] };
  }
  const issues: SchemaIssue[] = [];
  checkAllowedKeys(rawBody, APPROVAL_DECISION_KEYS, issues);

  const approvalId = validateUuidV4(rawBody.approvalId, 'approvalId', issues);
  const decidedByUserId = validateUuidV4(rawBody.decidedByUserId, 'decidedByUserId', issues);
  const actorRole = validateFourRole<'ADMIN' | 'BUYER'>(rawBody.actorRole, 'actorRole', issues, ['ADMIN', 'BUYER']);
  const decision = validateEnum(rawBody.decision, 'decision', ['APPROVED', 'REJECTED', 'REVISION_REQUESTED'] as const, issues);
  const decidedAt = validateIsoTimestamp(rawBody.decidedAt, 'decidedAt', issues);
  const reason = validateSafeText(rawBody.reason, 'reason', issues, { min: 3, max: 280 });
  const mfaStepUpId =
    rawBody.mfaStepUpId !== undefined
      ? validateUuidV4(rawBody.mfaStepUpId, 'mfaStepUpId', issues) ?? undefined
      : undefined;
  const idempotencyKey = validatePatternToken(rawBody.idempotencyKey, 'idempotencyKey', IDEMPOTENCY_KEY_RE, 'idempotencyKey', issues);

  if (issues.length > 0) return { ok: false, issues };
  return {
    ok: true,
    data: {
      approvalId: approvalId!,
      decidedByUserId: decidedByUserId!,
      actorRole: actorRole!,
      decision: decision!,
      decidedAt: decidedAt!,
      reason: reason!,
      ...(mfaStepUpId ? { mfaStepUpId } : {}),
      idempotencyKey: idempotencyKey!,
    },
  };
}

export interface CreateDisputeRequest {
  bookingId: string;
  raisedByUserId: string;
  actorRole: AllowedFourRole;
  category: 'HEADCOUNT_MISMATCH' | 'ATTENDANCE_PROOF' | 'PAYOUT_DELAY' | 'NO_SHOW' | 'SAFETY';
  disputedAmountPaise: string;
  incidentDate: string;
  summary: string;
  contactPhone: string;
  idempotencyKey: string;
}

const DISPUTE_CREATE_KEYS = new Set([
  'bookingId',
  'raisedByUserId',
  'actorRole',
  'category',
  'disputedAmountPaise',
  'incidentDate',
  'summary',
  'contactPhone',
  'idempotencyKey',
]);

export function validateCreateDisputeRequest(
  rawBody: unknown
): ValidationResult<CreateDisputeRequest> {
  if (!isPlainRecord(rawBody)) {
    return { ok: false, issues: [{ field: '$', code: 'INVALID_OBJECT', message: 'Request body must be a plain JSON object.' }] };
  }
  const issues: SchemaIssue[] = [];
  checkAllowedKeys(rawBody, DISPUTE_CREATE_KEYS, issues);

  const bookingId = validateUuidV4(rawBody.bookingId, 'bookingId', issues);
  const raisedByUserId = validateUuidV4(rawBody.raisedByUserId, 'raisedByUserId', issues);
  const actorRole = validateFourRole(rawBody.actorRole, 'actorRole', issues);
  const category = validateEnum(
    rawBody.category,
    'category',
    ['HEADCOUNT_MISMATCH', 'ATTENDANCE_PROOF', 'PAYOUT_DELAY', 'NO_SHOW', 'SAFETY'] as const,
    issues
  );
  const disputedAmountPaise = validateUnsignedPaiseString(rawBody.disputedAmountPaise, 'disputedAmountPaise', issues, { allowZero: true });
  const incidentDate = validateIsoDate(rawBody.incidentDate, 'incidentDate', issues);
  const summary = validateSafeText(rawBody.summary, 'summary', issues, { min: 5, max: 400 });
  const contactPhone = validateIndianE164Phone(rawBody.contactPhone, 'contactPhone', issues);
  const idempotencyKey = validatePatternToken(rawBody.idempotencyKey, 'idempotencyKey', IDEMPOTENCY_KEY_RE, 'idempotencyKey', issues);

  if (issues.length > 0) return { ok: false, issues };
  return {
    ok: true,
    data: {
      bookingId: bookingId!,
      raisedByUserId: raisedByUserId!,
      actorRole: actorRole!,
      category: category!,
      disputedAmountPaise: disputedAmountPaise!,
      incidentDate: incidentDate!,
      summary: summary!,
      contactPhone: contactPhone!,
      idempotencyKey: idempotencyKey!,
    },
  };
}

export interface ComplianceDocUploadRequest {
  agencyUserId: string;
  uploadedByUserId: string;
  actorRole: 'AGENCY' | 'ADMIN';
  docType: 'GST_CERT' | 'EPFO_CHALLAN' | 'ESIC_CHALLAN' | 'PSARA_LICENCE' | 'LABOUR_LICENCE';
  docSha256: string;
  issuedDate: string;
  expiresDate: string;
  maskedRef: string;
  idempotencyKey: string;
}

const COMPLIANCE_DOC_KEYS = new Set([
  'agencyUserId',
  'uploadedByUserId',
  'actorRole',
  'docType',
  'docSha256',
  'issuedDate',
  'expiresDate',
  'maskedRef',
  'idempotencyKey',
]);

export function validateComplianceDocUploadRequest(
  rawBody: unknown
): ValidationResult<ComplianceDocUploadRequest> {
  if (!isPlainRecord(rawBody)) {
    return { ok: false, issues: [{ field: '$', code: 'INVALID_OBJECT', message: 'Request body must be a plain JSON object.' }] };
  }
  const issues: SchemaIssue[] = [];
  checkAllowedKeys(rawBody, COMPLIANCE_DOC_KEYS, issues);

  const agencyUserId = validateUuidV4(rawBody.agencyUserId, 'agencyUserId', issues);
  const uploadedByUserId = validateUuidV4(rawBody.uploadedByUserId, 'uploadedByUserId', issues);
  const actorRole = validateFourRole<'AGENCY' | 'ADMIN'>(rawBody.actorRole, 'actorRole', issues, ['AGENCY', 'ADMIN']);
  const docType = validateEnum(
    rawBody.docType,
    'docType',
    ['GST_CERT', 'EPFO_CHALLAN', 'ESIC_CHALLAN', 'PSARA_LICENCE', 'LABOUR_LICENCE'] as const,
    issues
  );
  const docSha256 = validatePatternToken(rawBody.docSha256, 'docSha256', SHA256_HEX_RE, 'lowercase SHA-256 hex', issues);
  const issuedDate = validateIsoDate(rawBody.issuedDate, 'issuedDate', issues);
  const expiresDate = validateIsoDate(rawBody.expiresDate, 'expiresDate', issues);
  if (issuedDate && expiresDate && expiresDate <= issuedDate) {
    issues.push({ field: 'expiresDate', code: 'INVALID_RANGE', message: 'expiresDate must be strictly after issuedDate.' });
  }
  const maskedRef = validateSafeText(rawBody.maskedRef, 'maskedRef', issues, { min: 4, max: 32 });
  const idempotencyKey = validatePatternToken(rawBody.idempotencyKey, 'idempotencyKey', IDEMPOTENCY_KEY_RE, 'idempotencyKey', issues);

  if (issues.length > 0) return { ok: false, issues };
  return {
    ok: true,
    data: {
      agencyUserId: agencyUserId!,
      uploadedByUserId: uploadedByUserId!,
      actorRole: actorRole!,
      docType: docType!,
      docSha256: docSha256!,
      issuedDate: issuedDate!,
      expiresDate: expiresDate!,
      maskedRef: maskedRef!,
      idempotencyKey: idempotencyKey!,
    },
  };
}

export interface InvoiceExportRequest {
  tenantId: string;
  requestedByUserId: string;
  actorRole: 'ADMIN' | 'BUYER' | 'AGENCY';
  format: 'PDF' | 'CSV' | 'JSON';
  periodStartDate: string;
  periodEndDate: string;
  limit: number;
  cursor?: string;
  includeGstBreakdown: boolean;
  idempotencyKey: string;
}

const INVOICE_EXPORT_KEYS = new Set([
  'tenantId',
  'requestedByUserId',
  'actorRole',
  'format',
  'periodStartDate',
  'periodEndDate',
  'limit',
  'cursor',
  'includeGstBreakdown',
  'idempotencyKey',
]);

export function validateInvoiceExportRequest(
  rawBody: unknown
): ValidationResult<InvoiceExportRequest> {
  if (!isPlainRecord(rawBody)) {
    return { ok: false, issues: [{ field: '$', code: 'INVALID_OBJECT', message: 'Request body must be a plain JSON object.' }] };
  }
  const issues: SchemaIssue[] = [];
  checkAllowedKeys(rawBody, INVOICE_EXPORT_KEYS, issues);

  const tenantId = validateUuidV4(rawBody.tenantId, 'tenantId', issues);
  const requestedByUserId = validateUuidV4(rawBody.requestedByUserId, 'requestedByUserId', issues);
  const actorRole = validateFourRole<'ADMIN' | 'BUYER' | 'AGENCY'>(rawBody.actorRole, 'actorRole', issues, ['ADMIN', 'BUYER', 'AGENCY']);
  const format = validateEnum(rawBody.format, 'format', ['PDF', 'CSV', 'JSON'] as const, issues);
  const periodStartDate = validateIsoDate(rawBody.periodStartDate, 'periodStartDate', issues);
  const periodEndDate = validateIsoDate(rawBody.periodEndDate, 'periodEndDate', issues);
  if (periodStartDate && periodEndDate && periodEndDate < periodStartDate) {
    issues.push({
      field: 'periodEndDate',
      code: 'INVALID_RANGE',
      message: 'periodEndDate must be on or after periodStartDate.',
    });
  }
  const pagination = validatePaginationParams(rawBody.limit, rawBody.cursor, issues);
  const includeGstBreakdown = validateBoolean(rawBody.includeGstBreakdown, 'includeGstBreakdown', issues);
  const idempotencyKey = validatePatternToken(rawBody.idempotencyKey, 'idempotencyKey', IDEMPOTENCY_KEY_RE, 'idempotencyKey', issues);

  if (issues.length > 0) return { ok: false, issues };
  return {
    ok: true,
    data: {
      tenantId: tenantId!,
      requestedByUserId: requestedByUserId!,
      actorRole: actorRole!,
      format: format!,
      periodStartDate: periodStartDate!,
      periodEndDate: periodEndDate!,
      limit: pagination.limit,
      ...(pagination.cursor ? { cursor: pagination.cursor } : {}),
      includeGstBreakdown: includeGstBreakdown!,
      idempotencyKey: idempotencyKey!,
    },
  };
}

export interface WebhookSubscriptionRequest {
  tenantId: string;
  createdByUserId: string;
  actorRole: 'ADMIN';
  targetUrl: string;
  eventTypes: string[];
  signingKeyId: string;
  active: boolean;
  contactPhone: string;
  idempotencyKey: string;
}

const WEBHOOK_SUBSCRIPTION_KEYS = new Set([
  'tenantId',
  'createdByUserId',
  'actorRole',
  'targetUrl',
  'eventTypes',
  'signingKeyId',
  'active',
  'contactPhone',
  'idempotencyKey',
]);

export function validateWebhookSubscriptionRequest(
  rawBody: unknown
): ValidationResult<WebhookSubscriptionRequest> {
  if (!isPlainRecord(rawBody)) {
    return { ok: false, issues: [{ field: '$', code: 'INVALID_OBJECT', message: 'Request body must be a plain JSON object.' }] };
  }
  const issues: SchemaIssue[] = [];
  checkAllowedKeys(rawBody, WEBHOOK_SUBSCRIPTION_KEYS, issues);

  const tenantId = validateUuidV4(rawBody.tenantId, 'tenantId', issues);
  const createdByUserId = validateUuidV4(rawBody.createdByUserId, 'createdByUserId', issues);
  const actorRole = validateFourRole<'ADMIN'>(rawBody.actorRole, 'actorRole', issues, ['ADMIN']);
  const targetUrl = validateHttpsWebhookUrl(rawBody.targetUrl, 'targetUrl', issues);

  let validEventTypes: string[] = [];
  if (rawBody.eventTypes === undefined || rawBody.eventTypes === null) {
    issues.push({ field: 'eventTypes', code: 'MISSING_FIELD', message: 'eventTypes is required.' });
  } else if (
    !Array.isArray(rawBody.eventTypes) ||
    rawBody.eventTypes.length < 1 ||
    rawBody.eventTypes.length > 20
  ) {
    issues.push({
      field: 'eventTypes',
      code: 'INVALID_RANGE',
      message: 'eventTypes must contain between 1 and 20 valid event tokens.',
    });
  } else {
    const dedup = new Set<string>();
    for (let i = 0; i < rawBody.eventTypes.length; i += 1) {
      const ev = rawBody.eventTypes[i];
      if (typeof ev !== 'string' || !EVENT_TOKEN_RE.test(ev)) {
        issues.push({
          field: `eventTypes[${i}]`,
          code: 'INVALID_ENUM',
          message: 'Each eventType must match /^[a-z0-9._-]{3,64}$/.',
        });
      } else {
        dedup.add(ev);
      }
    }
    validEventTypes = [...dedup];
  }

  const signingKeyId = validatePatternToken(rawBody.signingKeyId, 'signingKeyId', SIGNING_KEY_ID_RE, 'signingKeyId', issues);
  const active = validateBoolean(rawBody.active, 'active', issues);
  const contactPhone = validateIndianE164Phone(rawBody.contactPhone, 'contactPhone', issues);
  const idempotencyKey = validatePatternToken(rawBody.idempotencyKey, 'idempotencyKey', IDEMPOTENCY_KEY_RE, 'idempotencyKey', issues);

  if (issues.length > 0) return { ok: false, issues };
  return {
    ok: true,
    data: {
      tenantId: tenantId!,
      createdByUserId: createdByUserId!,
      actorRole: actorRole!,
      targetUrl: targetUrl!,
      eventTypes: validEventTypes,
      signingKeyId: signingKeyId!,
      active: active!,
      contactPhone: contactPhone!,
      idempotencyKey: idempotencyKey!,
    },
  };
}

export const WIRED_MUTATION_REQUEST_VALIDATORS: Readonly<
  Record<WiredSchemaEndpoint, (rawBody: unknown) => ValidationResult<unknown>>
> = {
  bookings: validateCreateBookingRequest,
  'shift-quotes': validateCreateShiftQuoteRequest,
  'attendance-checkin': validateAttendanceCheckInRequest,
  'standby-callouts': validateCreateStandbyCalloutRequest,
  'approvals-decision': validateApprovalDecisionRequest,
  'dispute-creation': validateCreateDisputeRequest,
  'compliance-doc-upload': validateComplianceDocUploadRequest,
  'invoice-export': validateInvoiceExportRequest,
  'webhook-subscription': validateWebhookSubscriptionRequest,
};

export function validateWiredEndpointRequest(
  endpoint: WiredSchemaEndpoint,
  rawBody: unknown
): ValidationResult<unknown> {
  const fn = WIRED_MUTATION_REQUEST_VALIDATORS[endpoint];
  return fn(rawBody);
}
