import crypto from 'node:crypto';

/**
 * AtithiOps V4 Tamper-Evident Opaque Cursor Codec (Approval Queue Pagination)
 *
 * Invariants:
 *   - Pure Node built-ins only (`node:crypto`). Zero external dependencies.
 *   - Base64url payload paired with truncated 128-bit (16-byte) HMAC-SHA256 MAC tag.
 *   - Runtime-injected HMAC secret ONLY (minimum 16 chars; zero hardcoded secrets).
 *   - Zero raw PII stored inside cursor payloads (opaque createdAtUtcIso, id, sortDir, filterDigest).
 *   - Uses Map / Set / Object.hasOwn ONLY — NEVER `key in obj`.
 *   - Zero swallowed catches.
 */

export type CursorSortDir = 'asc' | 'desc';

export type CursorCodecErrorCode =
  | 'INVALID_HMAC_SECRET'
  | 'INVALID_TIMESTAMP'
  | 'INVALID_IDENTIFIER'
  | 'INVALID_SORT_DIR'
  | 'INVALID_FILTER_DIGEST'
  | 'INVALID_PAGE_LIMIT'
  | 'MALFORMED_CURSOR'
  | 'INVALID_CURSOR_MAC'
  | 'CURSOR_SORT_MISMATCH'
  | 'CURSOR_FILTER_MISMATCH';

export class CursorCodecError extends Error {
  readonly code: CursorCodecErrorCode;

  constructor(
    code: CursorCodecErrorCode,
    message: string,
    options?: { cause?: unknown }
  ) {
    super(message, options);
    this.name = 'CursorCodecError';
    this.code = code;
  }
}

export const MIN_PAGE_LIMIT = 1;
export const DEFAULT_PAGE_LIMIT = 25;
export const MAX_PAGE_LIMIT = 100;
const TRUNCATED_MAC_BYTES = 16; // 128-bit HMAC-SHA256 tag -> 22 base64url chars
const MIN_HMAC_SECRET_CHARS = 16;

const BASE64URL_SEGMENT_REGEX = /^[A-Za-z0-9_-]+$/;
const UTC_ISO_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const CALENDAR_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const FORBIDDEN_ID_CHARS_REGEX = /[|\u0000-\u001F\u007F]/;

const ALLOWED_PAYLOAD_KEYS: ReadonlySet<string> = new Set([
  'v',
  't',
  'id',
  'd',
  'f',
]);

export interface ApprovalQueueCursorPayload {
  readonly createdAtUtcIso: string;
  readonly id: string;
  readonly sortDir: CursorSortDir;
  readonly filterDigest: string;
}

export interface EncodeApprovalQueueCursorInput {
  readonly createdAtUtcIso: string;
  readonly id: string;
  readonly sortDir: CursorSortDir;
  readonly filterDigest: string;
  readonly hmacSecret: string;
}

export interface DecodeApprovalQueueCursorInput {
  readonly cursor: string;
  readonly hmacSecret: string;
  readonly expectedSortDir: CursorSortDir;
  readonly expectedFilterDigest: string;
}

function assertValidHmacSecret(secret: unknown): string {
  if (typeof secret !== 'string' || secret.length < MIN_HMAC_SECRET_CHARS) {
    throw new CursorCodecError(
      'INVALID_HMAC_SECRET',
      `Runtime HMAC secret must be a string of at least ${MIN_HMAC_SECRET_CHARS} characters.`
    );
  }
  // P2 fix: enforce minimum entropy — reject trivially weak secrets (all same char, sequential, etc.)
  const uniqueChars = new Set(secret);
  if (uniqueChars.size < 4) {
    throw new CursorCodecError(
      'INVALID_HMAC_SECRET',
      `Runtime HMAC secret must contain at least 4 distinct characters.`
    );
  }
  // Reject common weak patterns: all same char, all digits, all alphanumeric-only sequence
  if (/^[0-9]+$/.test(secret) || /^[a-z]+$/.test(secret) || /^[A-Z]+$/.test(secret)) {
    throw new CursorCodecError(
      'INVALID_HMAC_SECRET',
      `Runtime HMAC secret must not be composed of a single character class.`
    );
  }
  return secret;
}

function assertCleanToken(
  value: unknown,
  code: CursorCodecErrorCode,
  label: string,
  maxLength = 128
): string {
  if (typeof value !== 'string') {
    throw new CursorCodecError(code, `${label} must be a non-empty string.`);
  }
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > maxLength) {
    throw new CursorCodecError(
      code,
      `${label} must be between 1 and ${maxLength} characters.`
    );
  }
  if (FORBIDDEN_ID_CHARS_REGEX.test(trimmed)) {
    throw new CursorCodecError(
      code,
      `${label} contains forbidden "|" delimiter or ASCII control characters.`
    );
  }
  return trimmed;
}

function parseStrictUtcIso(raw: unknown, label: string): string {
  if (typeof raw !== 'string') {
    throw new CursorCodecError(
      'INVALID_TIMESTAMP',
      `${label} must be a strict UTC ISO-8601 string.`
    );
  }
  const trimmed = raw.trim();
  if (!UTC_ISO_REGEX.test(trimmed)) {
    throw new CursorCodecError(
      'INVALID_TIMESTAMP',
      `${label} must match YYYY-MM-DDTHH:mm:ss(.sss)Z.`
    );
  }
  const cal = CALENDAR_DATE_REGEX.exec(trimmed.slice(0, 10));
  if (!cal) {
    throw new CursorCodecError(
      'INVALID_TIMESTAMP',
      `${label} contains invalid date format.`
    );
  }
  const year = Number(cal[1]);
  const month = Number(cal[2]);
  const day = Number(cal[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    throw new CursorCodecError(
      'INVALID_TIMESTAMP',
      `${label} contains a non-existent calendar date.`
    );
  }
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms)) {
    throw new CursorCodecError(
      'INVALID_TIMESTAMP',
      `${label} could not be parsed.`
    );
  }
  return new Date(ms).toISOString();
}

function assertSortDir(value: unknown): CursorSortDir {
  if (value !== 'asc' && value !== 'desc') {
    throw new CursorCodecError(
      'INVALID_SORT_DIR',
      'sortDir must strictly be "asc" or "desc".'
    );
  }
  return value;
}

function computeTruncatedMac(payloadB64: string, hmacSecret: string): Buffer {
  const fullMac = crypto
    .createHmac('sha256', hmacSecret)
    .update(payloadB64, 'utf8')
    .digest();
  return fullMac.subarray(0, TRUNCATED_MAC_BYTES);
}

/**
 * Computes a deterministic filter digest for queue scope + active query filters.
 */
export function computeQueueFilterDigest(
  filters: Readonly<Record<string, string | number | boolean | null | undefined>>
): string {
  if (filters === null || typeof filters !== 'object' || Array.isArray(filters)) {
    throw new CursorCodecError(
      'INVALID_FILTER_DIGEST',
      'Queue filter map must be a plain key-value object.'
    );
  }
  const obj = filters as Record<string, unknown>;
  const sortedEntries: string[] = [];
  for (const key of Object.keys(obj).sort()) {
    if (!Object.hasOwn(obj, key)) {
      continue;
    }
    const cleanKey = assertCleanToken(
      key,
      'INVALID_FILTER_DIGEST',
      'filter key',
      64
    );
    const rawVal = obj[key];
    // P2 fix: null/undefined values are included in the digest as explicit
    // sentinels so that {status:null} and {} produce DIFFERENT digests,
    // preventing cross-filter cursor replay.
    if (rawVal === undefined) {
      sortedEntries.push(`${cleanKey}=<undefined>`);
      continue;
    }
    if (rawVal === null) {
      sortedEntries.push(`${cleanKey}=<null>`);
      continue;
    }
    const cleanVal = assertCleanToken(
      String(rawVal),
      'INVALID_FILTER_DIGEST',
      `filter[${cleanKey}]`,
      128
    );
    sortedEntries.push(`${cleanKey}=${cleanVal}`);
  }
  return crypto
    .createHash('sha256')
    .update(sortedEntries.join('&'), 'utf8')
    .digest('hex')
    .slice(0, 32);
}

/**
 * Validates and strictly clamps a queue page limit to `1..100`.
 */
export function clampApprovalQueueLimit(
  rawLimit: number | string | null | undefined,
  defaultLimit = DEFAULT_PAGE_LIMIT
): number {
  if (rawLimit === undefined || rawLimit === null || rawLimit === '') {
    return Math.max(MIN_PAGE_LIMIT, Math.min(MAX_PAGE_LIMIT, defaultLimit));
  }
  let numeric: number;
  if (typeof rawLimit === 'string') {
    const trimmed = rawLimit.trim();
    if (!/^-?\d+$/.test(trimmed)) {
      throw new CursorCodecError(
        'INVALID_PAGE_LIMIT',
        'Page limit must be a valid integer.'
      );
    }
    numeric = Number(trimmed);
  } else if (typeof rawLimit === 'number') {
    numeric = rawLimit;
  } else {
    throw new CursorCodecError(
      'INVALID_PAGE_LIMIT',
      'Page limit must be an integer or numeric string.'
    );
  }

  if (!Number.isFinite(numeric) || !Number.isInteger(numeric)) {
    throw new CursorCodecError(
      'INVALID_PAGE_LIMIT',
      'Page limit must be a finite integer.'
    );
  }

  if (numeric < MIN_PAGE_LIMIT) {
    return MIN_PAGE_LIMIT;
  }
  if (numeric > MAX_PAGE_LIMIT) {
    return MAX_PAGE_LIMIT;
  }
  return numeric;
}

export function encodeApprovalQueueCursor(
  input: EncodeApprovalQueueCursorInput
): string {
  const hmacSecret = assertValidHmacSecret(input.hmacSecret);
  const createdAtUtcIso = parseStrictUtcIso(
    input.createdAtUtcIso,
    'createdAtUtcIso'
  );
  const id = assertCleanToken(input.id, 'INVALID_IDENTIFIER', 'id', 128);
  const sortDir = assertSortDir(input.sortDir);
  const filterDigest = assertCleanToken(
    input.filterDigest,
    'INVALID_FILTER_DIGEST',
    'filterDigest',
    128
  );

  // Deterministic property ordering ensures identical inputs emit byte-for-byte identical cursors.
  const payloadJson = JSON.stringify({
    v: 1,
    t: createdAtUtcIso,
    id,
    d: sortDir,
    f: filterDigest,
  });

  const payloadB64 = Buffer.from(payloadJson, 'utf8').toString('base64url');
  const tagB64 = computeTruncatedMac(payloadB64, hmacSecret).toString(
    'base64url'
  );
  return `${payloadB64}.${tagB64}`;
}

export function decodeApprovalQueueCursor(
  input: DecodeApprovalQueueCursorInput
): ApprovalQueueCursorPayload {
  const hmacSecret = assertValidHmacSecret(input.hmacSecret);
  const expectedSortDir = assertSortDir(input.expectedSortDir);
  const expectedFilterDigest = assertCleanToken(
    input.expectedFilterDigest,
    'INVALID_FILTER_DIGEST',
    'expectedFilterDigest',
    128
  );

  if (typeof input.cursor !== 'string' || input.cursor.length > 512) {
    throw new CursorCodecError(
      'MALFORMED_CURSOR',
      'Cursor must be a valid base64url token string.'
    );
  }
  const trimmedCursor = input.cursor.trim();
  const dotIdx = trimmedCursor.indexOf('.');
  if (
    dotIdx <= 0 ||
    dotIdx !== trimmedCursor.lastIndexOf('.') ||
    dotIdx === trimmedCursor.length - 1
  ) {
    throw new CursorCodecError(
      'MALFORMED_CURSOR',
      'Cursor must contain exact payload.mac segments.'
    );
  }

  const payloadB64 = trimmedCursor.slice(0, dotIdx);
  const tagB64 = trimmedCursor.slice(dotIdx + 1);

  if (
    !BASE64URL_SEGMENT_REGEX.test(payloadB64) ||
    !BASE64URL_SEGMENT_REGEX.test(tagB64)
  ) {
    throw new CursorCodecError(
      'MALFORMED_CURSOR',
      'Cursor segments must be strictly base64url-encoded.'
    );
  }

  const actualPayloadBuf = Buffer.from(payloadB64, 'base64url');
  const actualTagBuf = Buffer.from(tagB64, 'base64url');
  const expectedTagBuf = computeTruncatedMac(payloadB64, hmacSecret);
  if (
    actualTagBuf.length !== expectedTagBuf.length ||
    actualTagBuf.toString('base64url') !== tagB64 ||
    !crypto.timingSafeEqual(actualTagBuf, expectedTagBuf)
  ) {
    throw new CursorCodecError(
      'INVALID_CURSOR_MAC',
      'Cursor MAC verification failed.'
    );
  }
  if (actualPayloadBuf.toString('base64url') !== payloadB64) {
    throw new CursorCodecError(
      'MALFORMED_CURSOR',
      'Non-canonical base64url payload encoding rejected.'
    );
  }

  let parsedUnknown: unknown;
  try {
    parsedUnknown = JSON.parse(actualPayloadBuf.toString('utf8'));
  } catch (err) {
    throw new CursorCodecError(
      'MALFORMED_CURSOR',
      'Verified cursor payload is not valid JSON.',
      { cause: err }
    );
  }

  if (
    parsedUnknown === null ||
    typeof parsedUnknown !== 'object' ||
    Array.isArray(parsedUnknown)
  ) {
    throw new CursorCodecError(
      'MALFORMED_CURSOR',
      'Decoded cursor payload must be a plain object.'
    );
  }

  const payloadObj = parsedUnknown as Record<string, unknown>;
  for (const key of Object.keys(payloadObj)) {
    if (!Object.hasOwn(payloadObj, key) || !ALLOWED_PAYLOAD_KEYS.has(key)) {
      throw new CursorCodecError(
        'MALFORMED_CURSOR',
        'Cursor payload contains unexpected fields.'
      );
    }
  }
  for (const reqKey of ALLOWED_PAYLOAD_KEYS) {
    if (!Object.hasOwn(payloadObj, reqKey)) {
      throw new CursorCodecError(
        'MALFORMED_CURSOR',
        `Cursor payload missing required field "${reqKey}".`
      );
    }
  }

  if (payloadObj['v'] !== 1) {
    throw new CursorCodecError(
      'MALFORMED_CURSOR',
      'Unsupported cursor schema version.'
    );
  }

  const createdAtUtcIso = parseStrictUtcIso(
    payloadObj['t'],
    'cursor.createdAtUtcIso'
  );
  const id = assertCleanToken(
    payloadObj['id'],
    'INVALID_IDENTIFIER',
    'cursor.id',
    128
  );
  const sortDir = assertSortDir(payloadObj['d']);
  const filterDigest = assertCleanToken(
    payloadObj['f'],
    'INVALID_FILTER_DIGEST',
    'cursor.filterDigest',
    128
  );

  if (sortDir !== expectedSortDir) {
    throw new CursorCodecError(
      'CURSOR_SORT_MISMATCH',
      'Cursor sort direction does not match active query sortDir.'
    );
  }
  if (filterDigest !== expectedFilterDigest) {
    throw new CursorCodecError(
      'CURSOR_FILTER_MISMATCH',
      'Cursor filterDigest does not match active query filters.'
    );
  }

  return Object.freeze({
    createdAtUtcIso,
    id,
    sortDir,
    filterDigest,
  });
}
