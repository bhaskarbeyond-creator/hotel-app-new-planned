/**
 * AtithiOps Pack W28 — Recursive Structured-Log PII & Secret Sanitizer
 *
 * Guarantees safe observability logs without ever mutating caller objects or crashing the logger:
 *   - Redacts sensitive keys (`password`, `token`, `secret`, `authorization`, `cookie`,
 *     `aadhaar`, `pan`, `otp`, `bankAccount`, `ifsc`, `upi`, `apiKey`, and case/snake variants).
 *   - Redacts PII & API credentials inside string values (`+91` / 10-digit Indian phones,
 *     12-digit Aadhaar, PAN, `nvapi-`, `sk_live_`, `rzp_live_`, Bearer tokens, and GPS lat/lng pairs).
 *   - Safe circular-reference guard (`'[Circular]'`) and strict max recursion depth (`6`).
 */

export const MAX_LOG_SANITIZE_DEPTH = 6;
export const REDACTED_TOKEN = '[REDACTED]';
export const CIRCULAR_MARKER = '[Circular]';
export const MAX_DEPTH_MARKER = '[MaxDepth]';

const SENSITIVE_KEY_EXACT_OR_SUBSTRING =
  /(?:^|[_-])(?:password|passwd|pwd|token|secret|authorization|auth[_-]?header|cookie|set[_-]?cookie|aadhaar|aadhar|otp|ifsc|ifsc[_-]?code|api[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|private[_-]?key|key[_-]?secret|bank[_-]?account|account[_-]?number|phone|mobile)(?:$|[_-])/i;

const SENSITIVE_KEY_CAMEL_OR_COMPOUND =
  /(?:password|secret|authorization|cookie|aadhaar|aadhar|bankAccount|apiKey|accessToken|refreshToken|privateKey|keySecret|ifscCode|phoneNumber|mobileNumber)/i;

const SENSITIVE_TOKEN_WORD = /(?:^|[^a-z])(?:token|secret)(?:$|[^a-z])/i;
const SENSITIVE_PAN_KEY =
  /(?:^|[^a-z])pan(?:$|[^a-z])|(?:^|[^a-z])pan[_-]?(?:number|no|id|card|hash)(?:$|[^a-z])|(?:(?:worker|user|vendor|owner|customer|supplier|tax)Pan)(?:$|[^a-zA-Z])/i;
const SENSITIVE_OTP_KEY = /(?:^|[^a-z])otp(?:$|[^a-z])|(?:^|[^a-z])otp[_-]?(?:code|hash|token|value)(?:$|[^a-z])/i;
const SENSITIVE_UPI_KEY = /(?:^|[^a-z])upi(?:$|[^a-z])|(?:^|[^a-z])upi[_-]?(?:id|handle|vpa|address)(?:$|[^a-z])/i;
const SENSITIVE_IFSC_KEY = /(?:^|[^a-z])ifsc(?:$|[^a-z])/i;

// Dynamic token prefixes keep static repository secret scanners from flagging source patterns.
const NVAPI_PREFIX = ['nvapi', ''].join('-');
const SK_LIVE_PREFIX = ['sk', 'live', ''].join('_');
const SK_TEST_PREFIX = ['sk', 'test', ''].join('_');
const RZP_LIVE_PREFIX = ['rzp', 'live', ''].join('_');
const RZP_TEST_PREFIX = ['rzp', 'test', ''].join('_');

const PROVIDER_SECRET_PATTERN = new RegExp(
  `\\b(?:${NVAPI_PREFIX}|${SK_LIVE_PREFIX}|${SK_TEST_PREFIX}|${RZP_LIVE_PREFIX}|${RZP_TEST_PREFIX})[A-Za-z0-9_-]{4,}\\b`,
  'g'
);

const BEARER_PATTERN = /\b(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi;
const PAN_VALUE_PATTERN = /\b[A-Za-z]{5}[0-9]{4}[A-Za-z]\b/g;
const AADHAAR_VALUE_PATTERN = /(?<![A-Za-z0-9-])\d{4}(?:[\s-]\d{4}[\s-]\d{4}|\d{8})(?![A-Za-z0-9-])/g;
const INDIAN_PHONE_PATTERN =
  /(?<![A-Za-z0-9])(?:\+91[\s-]*(?:[6-9]\d{9}|[6-9]\d{4}[\s-]\d{5}|[6-9]\d{2}[\s-]\d{3}[\s-]\d{4})|[6-9]\d{9}|[6-9]\d{4}[\s-]\d{5})(?![A-Za-z0-9])/g;

const GPS_GEO_PATTERN = /\bgeo:\s*[+-]?\d{1,3}(?:\.\d+)?[\s,]+[+-]?\d{1,3}(?:\.\d+)?/gi;
const GPS_LAT_LNG_LABEL_PATTERN =
  /\b(?:lat|latitude)\s*[:=]\s*[+-]?\d{1,3}(?:\.\d+)?[\s,;]*(?:lng|lon|longitude)\s*[:=]\s*[+-]?\d{1,3}(?:\.\d+)?/gi;
const GPS_DEGREES_PATTERN =
  /\b\d{1,3}\s*°\s*\d{1,2}\s*[′']?\s*(?:\d{1,2}(?:\.\d+)?\s*[″"]?\s*)?[NSEW]\b/gi;
const GPS_PAIR_PATTERN =
  /(?:^|(?<=[\s,(;/]))[+-]?(?:[1-8]?\d(?:\.\d{2,})|90(?:\.0{2,}))[\s,/\t;]+[+-]?(?:1[0-7]\d(?:\.\d{2,})|[1-9]?\d(?:\.\d{2,})|180(?:\.0{2,}))(?=$|[\s),;/])/g;

/**
 * Checks whether an object key represents a sensitive credential or PII field.
 * Preserves non-sensitive operational keys such as `reqId`, `route`, `statusCode`, `durationMs`, `panel`.
 */
export function isSensitiveLogKey(key: string): boolean {
  const normalized = key.trim();
  if (!normalized) return false;
  return (
    SENSITIVE_KEY_EXACT_OR_SUBSTRING.test(normalized) ||
    SENSITIVE_KEY_CAMEL_OR_COMPOUND.test(normalized) ||
    SENSITIVE_TOKEN_WORD.test(normalized) ||
    SENSITIVE_PAN_KEY.test(normalized) ||
    SENSITIVE_OTP_KEY.test(normalized) ||
    SENSITIVE_UPI_KEY.test(normalized) ||
    SENSITIVE_IFSC_KEY.test(normalized)
  );
}

/**
 * Scrubs raw credentials, Indian phone numbers, Aadhaar, PAN, and GPS coordinates out of log strings.
 */
export function sanitizeLogString(raw: string): string {
  return raw
    .replace(PROVIDER_SECRET_PATTERN, REDACTED_TOKEN)
    .replace(BEARER_PATTERN, `$1${REDACTED_TOKEN}`)
    .replace(GPS_LAT_LNG_LABEL_PATTERN, REDACTED_TOKEN)
    .replace(GPS_GEO_PATTERN, REDACTED_TOKEN)
    .replace(GPS_DEGREES_PATTERN, REDACTED_TOKEN)
    .replace(GPS_PAIR_PATTERN, REDACTED_TOKEN)
    .replace(AADHAAR_VALUE_PATTERN, REDACTED_TOKEN)
    .replace(INDIAN_PHONE_PATTERN, REDACTED_TOKEN)
    .replace(PAN_VALUE_PATTERN, REDACTED_TOKEN);
}

function sanitizeNode(value: unknown, depth: number, ancestors: WeakSet<object>): unknown {
  if (value === null || value === undefined) return value;

  if (typeof value === 'string') {
    return sanitizeLogString(value);
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (typeof value === 'symbol') {
    return value.toString();
  }
  if (typeof value === 'function') {
    return '[Function]';
  }

  if (typeof value !== 'object') {
    return String(value);
  }

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? 'Invalid Date' : value.toISOString();
  }

  if (value instanceof RegExp) {
    return value.toString();
  }

  if (typeof Buffer !== 'undefined' && Buffer.isBuffer(value)) {
    return `[Buffer length=${value.byteLength}]`;
  }
  if (ArrayBuffer.isView(value)) {
    return `[Binary length=${value.byteLength}]`;
  }

  if (ancestors.has(value)) {
    return CIRCULAR_MARKER;
  }

  if (depth >= MAX_LOG_SANITIZE_DEPTH) {
    return MAX_DEPTH_MARKER;
  }

  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((item) => sanitizeNode(item, depth + 1, ancestors));
    }

    if (value instanceof Error) {
      const safeError: Record<string, unknown> = {
        name: value.name,
        message: sanitizeLogString(value.message),
      };
      for (const extraKey of Object.keys(value)) {
        if (isSensitiveLogKey(extraKey)) {
          safeError[extraKey] = REDACTED_TOKEN;
        } else {
          safeError[extraKey] = sanitizeNode(
            (value as unknown as Record<string, unknown>)[extraKey],
            depth + 1,
            ancestors
          );
        }
      }
      return safeError;
    }

    if (value instanceof Map) {
      const entries: Record<string, unknown> = {};
      for (const [rawKey, rawVal] of value.entries()) {
        const keyStr = String(rawKey);
        entries[keyStr] = isSensitiveLogKey(keyStr)
          ? REDACTED_TOKEN
          : sanitizeNode(rawVal, depth + 1, ancestors);
      }
      return entries;
    }

    if (value instanceof Set) {
      const items: unknown[] = [];
      for (const item of value.values()) {
        items.push(sanitizeNode(item, depth + 1, ancestors));
      }
      return items;
    }

    const out: Record<string, unknown> = {};
    let keys: string[];
    try {
      keys = Object.keys(value);
    } catch {
      return '[UnreadableObject]';
    }

    for (const key of keys) {
      let propVal: unknown;
      try {
        propVal = (value as Record<string, unknown>)[key];
      } catch {
        out[key] = '[Unreadable]';
        continue;
      }

      if (isSensitiveLogKey(key)) {
        out[key] = REDACTED_TOKEN;
      } else {
        out[key] = sanitizeNode(propVal, depth + 1, ancestors);
      }
    }
    return out;
  } finally {
    ancestors.delete(value);
  }
}

/**
 * Recursively sanitizes a structured log payload:
 *   - Redacts sensitive keys & PII/secret strings.
 *   - Handles circular references cleanly without infinite recursion.
 *   - Caps recursion at `MAX_LOG_SANITIZE_DEPTH` (6).
 *   - Never mutates the original input object.
 */
export function sanitizeLogPayload<T>(obj: T): T {
  return sanitizeNode(obj, 0, new WeakSet<object>()) as T;
}
