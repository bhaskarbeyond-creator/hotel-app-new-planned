/**
 * AtithiOps V4 — Pure Zero-Dependency API Response Envelope & PII Egress Validator
 *
 * Security & Contract Invariants:
 *   - Rejects accidental leaks of raw sensitive fields (`passwordHash`, `password_hash`,
 *     `aadhaar`, `aadhar`, `pan`, `pan_number`, `otp`, `secret`, `tokenHash`, `apiKey`,
 *     `upi_id`, `bank_account_no`) at any nesting depth using case-insensitive,
 *     segment-aware compound key inspection.
 *   - Enforces strict 4-role allowlist ONLY (`ADMIN`, `BUYER`, `AGENCY`, `WORKER`) —
 *     hard fails on `SYSTEM`, `OPERATOR`, or any unknown role value.
 *   - Rejects unsafe floating-point or raw numeric money values on any `*_paise` / `*Paise`
 *     key (requires non-negative `bigint` or unsigned integer string `/^(?:0|[1-9]\d*)$/`).
 *   - Enforces consistent JSON envelope (`{ ok: boolean, requestId: string, data | error }`)
 *     and fails closed with structured violation paths.
 */

export type AllowedV4Role = 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER';

export type ApiSchemaViolationCode =
  | 'INVALID_ENVELOPE'
  | 'PII_OR_SECRET_KEY_LEAK'
  | 'FORBIDDEN_ROLE'
  | 'UNSAFE_PAISE_VALUE'
  | 'CIRCULAR_REFERENCE'
  | 'MAX_DEPTH_EXCEEDED';

export interface ApiSchemaViolation {
  path: string;
  code: ApiSchemaViolationCode;
  message: string;
}

export interface ApiResponseValidationResult {
  ok: boolean;
  violations: ApiSchemaViolation[];
}

export type ApiSuccessEnvelope<T = unknown> = {
  ok: true;
  requestId: string;
  data: T;
};

export type ApiErrorEnvelope<E = unknown> = {
  ok: false;
  requestId: string;
  error: E;
};

export type ApiEnvelope<T = unknown, E = unknown> =
  | ApiSuccessEnvelope<T>
  | ApiErrorEnvelope<E>;

export class ApiResponseSchemaError extends Error {
  readonly code = 'API_RESPONSE_SCHEMA_VIOLATION' as const;
  readonly violations: readonly ApiSchemaViolation[];

  constructor(violations: readonly ApiSchemaViolation[]) {
    const summary = violations.map((v) => `${v.path} [${v.code}]`).join('; ');
    super(`API response failed fail-closed schema validation: ${summary}`);
    this.name = 'ApiResponseSchemaError';
    this.violations = violations;
  }
}

const ALLOWED_ROLES = new Set<string>(['ADMIN', 'BUYER', 'AGENCY', 'WORKER']);
const UNSIGNED_INT_STRING_RE = /^(?:0|[1-9]\d*)$/;
const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]/;
const MAX_TRAVERSAL_DEPTH = 32;

const BANNED_SINGLE_SEGMENTS = new Set<string>([
  'aadhaar',
  'aadhar',
  'pan',
  'otp',
  'secret',
]);

const BANNED_TRAILING_SEGMENTS = new Set<string>([
  'password',
  'upi',
  'secret',
]);

const BANNED_ADJACENT_SEQUENCES: readonly (readonly string[])[] = [
  ['password', 'hash'],
  ['token', 'hash'],
  ['api', 'key'],
  ['upi', 'id'],
  ['bank', 'account', 'no'],
  ['bank', 'account', 'number'],
  ['pan', 'number'],
  ['pan', 'no'],
  ['otp', 'code'],
];

const BANNED_NORMALIZED_COMPACT_KEYS = new Set<string>([
  'passwordhash',
  'tokenhash',
  'apikey',
  'upiid',
  'bankaccountno',
  'bankaccountnumber',
  'pannumber',
]);

export function splitKeySegments(key: string): string[] {
  const spaced = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2');
  return spaced
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function hasAdjacentSequence(segments: readonly string[], seq: readonly string[]): boolean {
  if (segments.length < seq.length) return false;
  for (let i = 0; i <= segments.length - seq.length; i += 1) {
    let matched = true;
    for (let j = 0; j < seq.length; j += 1) {
      if (segments[i + j] !== seq[j]) {
        matched = false;
        break;
      }
    }
    if (matched) return true;
  }
  return false;
}

export function isSensitiveFieldKey(key: string): boolean {
  const segments = splitKeySegments(key);
  if (segments.length === 0) return false;

  for (const seg of segments) {
    if (BANNED_SINGLE_SEGMENTS.has(seg)) {
      return true;
    }
  }

  const lastSeg = segments[segments.length - 1];
  if (BANNED_TRAILING_SEGMENTS.has(lastSeg)) {
    return true;
  }

  for (const seq of BANNED_ADJACENT_SEQUENCES) {
    if (hasAdjacentSequence(segments, seq)) {
      return true;
    }
  }

  const compact = segments.join('');
  if (BANNED_NORMALIZED_COMPACT_KEYS.has(compact)) {
    return true;
  }

  return false;
}

function isRoleKey(segments: readonly string[]): boolean {
  if (segments.length === 0) return false;
  const last = segments[segments.length - 1];
  if (last === 'role' || last === 'roles') return true;
  if (hasAdjacentSequence(segments, ['role', 'code'])) return true;
  return false;
}

function isPaiseMoneyKey(segments: readonly string[]): boolean {
  if (segments.length === 0) return false;
  return segments[segments.length - 1] === 'paise';
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function validateRoleValue(
  value: unknown,
  path: string,
  isPluralKey: boolean,
  violations: ApiSchemaViolation[]
): void {
  if (value === undefined) return;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      const item = value[i];
      if (typeof item !== 'string' || !ALLOWED_ROLES.has(item)) {
        violations.push({
          path: `${path}[${i}]`,
          code: 'FORBIDDEN_ROLE',
          message: `Role "${String(item)}" is outside the strict 4-role allowlist (ADMIN, BUYER, AGENCY, WORKER).`,
        });
      }
    }
    return;
  }
  if (isPluralKey) {
    violations.push({
      path,
      code: 'FORBIDDEN_ROLE',
      message: 'Plural roles field must be an array of strict 4-role enum strings.',
    });
    return;
  }
  if (typeof value !== 'string' || !ALLOWED_ROLES.has(value)) {
    violations.push({
      path,
      code: 'FORBIDDEN_ROLE',
      message: `Role "${String(value)}" is outside the strict 4-role allowlist (ADMIN, BUYER, AGENCY, WORKER).`,
    });
  }
}

function validatePaiseValue(
  value: unknown,
  path: string,
  violations: ApiSchemaViolation[]
): void {
  if (typeof value === 'bigint') {
    if (value < 0n) {
      violations.push({
        path,
        code: 'UNSAFE_PAISE_VALUE',
        message: 'Paise bigint value must be non-negative.',
      });
    }
    return;
  }
  if (typeof value === 'string') {
    if (!UNSIGNED_INT_STRING_RE.test(value)) {
      violations.push({
        path,
        code: 'UNSAFE_PAISE_VALUE',
        message: `Paise string "${value}" must match unsigned integer pattern /^(?:0|[1-9]\\d*)$/.`,
      });
    }
    return;
  }
  violations.push({
    path,
    code: 'UNSAFE_PAISE_VALUE',
    message: `Paise field requires unsigned integer string or bigint; received ${value === null ? 'null' : typeof value}.`,
  });
}

function inspectNestedValue(
  value: unknown,
  path: string,
  depth: number,
  seenObjects: WeakSet<object>,
  violations: ApiSchemaViolation[]
): void {
  if (depth > MAX_TRAVERSAL_DEPTH) {
    violations.push({
      path,
      code: 'MAX_DEPTH_EXCEEDED',
      message: `Payload nesting depth exceeded maximum (${MAX_TRAVERSAL_DEPTH}).`,
    });
    return;
  }

  if (value === null || typeof value !== 'object') {
    return;
  }

  if (seenObjects.has(value)) {
    violations.push({
      path,
      code: 'CIRCULAR_REFERENCE',
      message: 'Circular object reference detected inside response payload.',
    });
    return;
  }
  seenObjects.add(value);

  try {
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i += 1) {
        inspectNestedValue(value[i], `${path}[${i}]`, depth + 1, seenObjects, violations);
      }
      return;
    }

    if (!isPlainRecord(value)) {
      return;
    }

    for (const key of Object.keys(value)) {
      const childPath = `${path}.${key}`;
      const childVal = value[key];

      if (isSensitiveFieldKey(key)) {
        violations.push({
          path: childPath,
          code: 'PII_OR_SECRET_KEY_LEAK',
          message: `Forbidden raw sensitive key "${key}" detected in API response.`,
        });
      }

      const segments = splitKeySegments(key);
      if (isRoleKey(segments)) {
        validateRoleValue(
          childVal,
          childPath,
          segments[segments.length - 1] === 'roles',
          violations
        );
      }

      if (isPaiseMoneyKey(segments) && childVal !== undefined) {
        validatePaiseValue(childVal, childPath, violations);
      }

      if (childVal !== null && typeof childVal === 'object') {
        inspectNestedValue(childVal, childPath, depth + 1, seenObjects, violations);
      }
    }
  } finally {
    seenObjects.delete(value);
  }
}

function validateEnvelopeShape(
  payload: unknown,
  violations: ApiSchemaViolation[]
): void {
  if (!isPlainRecord(payload)) {
    violations.push({
      path: '$',
      code: 'INVALID_ENVELOPE',
      message: 'Response payload must be a plain JSON object.',
    });
    return;
  }

  if (typeof payload.ok !== 'boolean') {
    violations.push({
      path: '$.ok',
      code: 'INVALID_ENVELOPE',
      message: 'Envelope must include boolean `ok`.',
    });
  }

  if (
    typeof payload.requestId !== 'string' ||
    payload.requestId.trim().length === 0 ||
    payload.requestId.length > 128 ||
    /[\s]/.test(payload.requestId) ||
    CONTROL_CHARS_RE.test(payload.requestId)
  ) {
    violations.push({
      path: '$.requestId',
      code: 'INVALID_ENVELOPE',
      message: 'Envelope must include a valid non-empty single-token `requestId` string.',
    });
  }

  const hasData = Object.prototype.hasOwnProperty.call(payload, 'data') && payload.data !== undefined;
  const hasError = Object.prototype.hasOwnProperty.call(payload, 'error') && payload.error !== undefined;

  if (payload.ok === true) {
    if (!hasData) {
      violations.push({
        path: '$.data',
        code: 'INVALID_ENVELOPE',
        message: 'Success envelope (`ok: true`) must include `data`.',
      });
    }
    if (hasError) {
      violations.push({
        path: '$.error',
        code: 'INVALID_ENVELOPE',
        message: 'Success envelope (`ok: true`) must not include `error`.',
      });
    }
  } else if (payload.ok === false) {
    if (!hasError || payload.error === null) {
      violations.push({
        path: '$.error',
        code: 'INVALID_ENVELOPE',
        message: 'Error envelope (`ok: false`) must include non-null `error`.',
      });
    } else if (typeof payload.error === 'string') {
      if (payload.error.trim().length === 0) {
        violations.push({
          path: '$.error',
          code: 'INVALID_ENVELOPE',
          message: 'Error string must be non-empty.',
        });
      }
    } else if (isPlainRecord(payload.error)) {
      const errCode = payload.error.code;
      if (typeof errCode !== 'string' || errCode.trim().length === 0) {
        violations.push({
          path: '$.error.code',
          code: 'INVALID_ENVELOPE',
          message: 'Structured error object must include non-empty string `code`.',
        });
      }
    } else {
      violations.push({
        path: '$.error',
        code: 'INVALID_ENVELOPE',
        message: 'Error payload must be a non-empty string or structured error object.',
      });
    }
    if (hasData) {
      violations.push({
        path: '$.data',
        code: 'INVALID_ENVELOPE',
        message: 'Error envelope (`ok: false`) must not include `data`.',
      });
    }
  }

  for (const key of Object.keys(payload)) {
    if (key !== 'ok' && key !== 'requestId' && key !== 'data' && key !== 'error') {
      violations.push({
        path: `$.${key}`,
        code: 'INVALID_ENVELOPE',
        message: `Unexpected top-level envelope key "${key}"; allowed keys are ok, requestId, data | error.`,
      });
    }
  }
}

/**
 * Validates an API JSON response payload fail-closed against:
 *   1. Consistent envelope contract (`{ ok, requestId, data | error }`)
 *   2. Zero leaked raw PII / secret keys at any depth
 *   3. Strict 4-role allowlist (`ADMIN`, `BUYER`, `AGENCY`, `WORKER`)
 *   4. Safe unsigned BigInt or integer-string `*_paise` / `*Paise` money values
 */
export function validateApiResponseEnvelope(payload: unknown): ApiResponseValidationResult {
  const violations: ApiSchemaViolation[] = [];
  validateEnvelopeShape(payload, violations);

  if (isPlainRecord(payload)) {
    const seen = new WeakSet<object>();
    inspectNestedValue(payload, '$', 0, seen, violations);
  }

  return {
    ok: violations.length === 0,
    violations,
  };
}

/**
 * Asserts API response envelope validity and throws `ApiResponseSchemaError` fail-closed on violation.
 */
export function assertValidApiResponseEnvelope<T = unknown>(payload: T): T {
  const result = validateApiResponseEnvelope(payload);
  if (!result.ok) {
    throw new ApiResponseSchemaError(result.violations);
  }
  return payload;
}
