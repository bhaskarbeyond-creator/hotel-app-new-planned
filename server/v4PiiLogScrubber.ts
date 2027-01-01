/**
 * Zero-Dependency DPDP-Compliant PII & Secret Log Scrubber
 *
 * Redacts all 8 sensitive categories from structured logs, errors, and audit notes:
 *   1. Aadhaar-like 12-digit IDs (spaced, hyphenated, or contiguous)
 *   2. Indian PAN ([A-Z]{5}\d{4}[A-Z])
 *   3. Indian phone numbers (+91 / 91 / 0 / 10-digit starting 6-9)
 *   4. Email addresses
 *   5. Raw UPI handles (name@bank)
 *   6. Bearer / Basic / raw 3-segment JWT tokens
 *   7. API keys & provider/webhook secrets (rzp_*, sk_*, pk_*, AIza*, AKIA*, whsec_*, ghp_*, etc.)
 *   8. Exact lat/lng & DMS GPS coordinates
 *
 * Preserves:
 *   - Safe masked values (e.g. `****1234`, `XXXX-XXXX-1234`)
 *   - Canonical UUIDs
 *   - BigInt paise amounts & `*_paise` / `*Paise` integer strings
 *   - HTTP status codes & ordinary version/metric numbers
 *
 * Server-only module: zero external dependencies, circular-reference safe.
 */

export type RedactionCategory =
  | 'AADHAAR'
  | 'PAN'
  | 'PHONE'
  | 'EMAIL'
  | 'UPI'
  | 'TOKEN'
  | 'API_KEY'
  | 'GPS'
  | 'SECRET';

export interface ScrubStats {
  totalRedactions: number;
  byCategory: Record<RedactionCategory, number>;
}

export interface ScrubOptions {
  readonly maxDepth?: number;
}

const DEFAULT_MAX_DEPTH = 32;

// Safe pattern guards
const UUID_EXACT_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SAFE_MASKED_VALUE_RE =
  /^(?:\*{3,}[A-Za-z0-9]{2,6}|X{3,}(?:[-\s]?X{3,})+[-\s]?[A-Za-z0-9]{2,6}|x{3,}[-\s]?x{3,}[-\s]?\d{2,6}|\*{2,4}@[a-zA-Z0-9]+)$/i;
const PAISE_KEY_RE = /(?:_?paise|Paise|amount_paise|amountPaise)$/;
const UNSIGNED_INT_STRING_RE = /^(?:0|[1-9]\d*)$/;

// Key classifiers
// Segment-aware: matches exact keys AND compound keys whose `_`/`-`-delimited segments
// contain a secret-indicating word (e.g. `session_secret`, `csrf_secret`, `signing_secret`,
// `audit_hmac_secret`, `webhook_secret`, `access_token`). Anchored exact-only matching let
// compound secret key names leak their values unredacted.
const ALWAYS_SECRET_KEY_RE =
  /(?:^|[_-])(?:api[_-]?key|x[_-]api[_-]?key|key[_-]?secret|private[_-]?key|webhook[_-]?secret|client[_-]?secret|access[_-]?token|refresh[_-]?token|id[_-]?token|secret|token|password|passcode|pin|otp|bearer|authorization|cookie|hmac)(?:$|[_-])/i;
const PII_KEY_RE =
  /^(?:aadhaar|aadhar|uan|pan|pan_?no|pan_?number|phone|mobile|phone_?number|mobile_?number|email|email_?address|upi|upi_?id|vpa)$/i;
const GPS_KEY_RE =
  /^(?:lat|latitude|lng|lon|longitude|gps_?lat|gps_?lng|geo_?lat|geo_?lng|exact_?lat|exact_?lng)$/i;
const GPS_COORDS_CONTAINER_KEY_RE = /^(?:gps|coords|coordinates|location|geo)$/i;

// Value regexes (ordered carefully to prevent overlapping mismatches & false positives)
const BEARER_HEADER_RE = /\b(Bearer|Basic)\s+[A-Za-z0-9\-._~+/]+=*/gi;
const RAW_JWT_RE = /\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\b/g;
const PROVIDER_API_KEY_RE =
  /\b(?:(?:rzp|sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{6,}|whsec_[A-Za-z0-9]{8,}|AIza[0-9A-Za-z_-]{16,}|AKIA[0-9A-Z]{16}|(?:ghp|gho|ghu|ghs)_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,}|xox[baprs]-[A-Za-z0-9-]{10,})\b/g;
const INLINE_KEY_VALUE_SECRET_RE =
  /(?<![A-Za-z0-9])((?:[A-Za-z0-9]+[_-])*(?:api[_-]?key|x[_-]api[_-]?key|client[_-]?secret|key[_-]?secret|private[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|webhook[_-]?secret|secret|password|token|passcode|pin|otp|bearer|authorization|cookie|hmac)["']?\s*[:=]\s*)(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s,;}\]]+)/gi;
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const UPI_HANDLE_RE =
  /(?<![A-Za-z0-9._%+-])[A-Za-z0-9][A-Za-z0-9._-]{1,}@[A-Za-z][A-Za-z0-9]{1,}\b/g;
const GPS_DMS_RE =
  /\b\d{1,3}°\s*\d{1,2}['′]\s*\d{1,2}(?:\.\d+)?["″]?\s*[NSEW]\b/gi;
const GPS_PAIR_RE =
  /(?<![\d.-])-?(?:[1-8]?\d|90)\.\d{4,}\s*,\s*-?(?:1[0-7]\d|180|\d?\d)\.\d{4,}(?![\d.])/g;
const GPS_NAMED_RE =
  /\b((?:lat|latitude|lng|lon|longitude)\s*[:=]\s*)-?\d{1,3}\.\d{3,}\b/gi;
const INLINE_PAN_RE = /\b[A-Z]{5}\d{4}[A-Z]\b/gi;
const INLINE_AADHAAR_RE =
  /(?<![A-Za-z0-9-])\d{4}(?:[\s-]\d{4}[\s-]\d{4}|\d{8})(?![A-Za-z0-9-])/g;
const INLINE_INDIAN_PHONE_RE =
  /(?<![A-Za-z0-9-])(?:\+?91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}(?![A-Za-z0-9-])/g;

function createEmptyStats(): ScrubStats {
  return {
    totalRedactions: 0,
    byCategory: {
      AADHAAR: 0,
      PAN: 0,
      PHONE: 0,
      EMAIL: 0,
      UPI: 0,
      TOKEN: 0,
      API_KEY: 0,
      GPS: 0,
      SECRET: 0,
    },
  };
}

function recordHit(stats: ScrubStats | undefined, category: RedactionCategory): void {
  if (!stats) return;
  stats.totalRedactions += 1;
  stats.byCategory[category] += 1;
}

/**
 * Redacts all 8 PII/secret/GPS categories inside a single free-form string
 * while preserving safe masked identifiers (`****1234`), UUIDs, BigInt paise
 * strings, and HTTP status codes.
 */
export function scrubLogString(input: string, stats?: ScrubStats): string {
  if (!input) return input;

  // Fast-path preserve canonical UUID or safe masked strings
  const trimmed = input.trim();
  if (UUID_EXACT_RE.test(trimmed) || SAFE_MASKED_VALUE_RE.test(trimmed)) {
    return input;
  }

  let out = input;

  // Temporarily protect explicit `*_paise=<digits>` tokens so long BigInt paise in logs never trip Aadhaar/phone rules
  const protectedPaiseTokens: string[] = [];
  out = out.replace(
    /\b([a-zA-Z0-9_]*paise\s*[:=]\s*)(\d+)\b/gi,
    (_full, prefix: string, digits: string) => {
      const idx = protectedPaiseTokens.length;
      protectedPaiseTokens.push(`${prefix}${digits}`);
      return `__AO_PAISE_SAFE_${idx}__`;
    }
  );

  // 1. Bearer / Basic & raw JWT tokens
  out = out.replace(BEARER_HEADER_RE, (_full, scheme: string) => {
    recordHit(stats, 'TOKEN');
    return `${scheme} [REDACTED_TOKEN]`;
  });
  out = out.replace(RAW_JWT_RE, () => {
    recordHit(stats, 'TOKEN');
    return '[REDACTED_TOKEN]';
  });

  // 2. Provider API keys & inline key=secret tokens
  out = out.replace(PROVIDER_API_KEY_RE, () => {
    recordHit(stats, 'API_KEY');
    return '[REDACTED_API_KEY]';
  });
  out = out.replace(INLINE_KEY_VALUE_SECRET_RE, (full, prefix: string) => {
    if (full.includes('[REDACTED_')) return full;
    recordHit(stats, 'API_KEY');
    return `${prefix}[REDACTED_API_KEY]`;
  });

  // 3. Emails (must run BEFORE UPI handles so user@domain.tld isn't labeled UPI)
  out = out.replace(EMAIL_RE, () => {
    recordHit(stats, 'EMAIL');
    return '[REDACTED_EMAIL]';
  });

  // 4. Raw UPI handles (name@bank without TLD)
  out = out.replace(UPI_HANDLE_RE, () => {
    recordHit(stats, 'UPI');
    return '[REDACTED_UPI]';
  });

  // 5. Exact GPS coordinates (DMS, lat,lng pairs, and named lat/lng=)
  out = out.replace(GPS_DMS_RE, () => {
    recordHit(stats, 'GPS');
    return '[REDACTED_GPS]';
  });
  out = out.replace(GPS_PAIR_RE, () => {
    recordHit(stats, 'GPS');
    return '[REDACTED_GPS]';
  });
  out = out.replace(GPS_NAMED_RE, (_full, prefix: string) => {
    recordHit(stats, 'GPS');
    return `${prefix}[REDACTED_GPS]`;
  });

  // 6. PAN
  out = out.replace(INLINE_PAN_RE, () => {
    recordHit(stats, 'PAN');
    return '[REDACTED_PAN]';
  });

  // 7. Aadhaar 12-digit numbers (spaced, hyphenated, or contiguous)
  out = out.replace(INLINE_AADHAAR_RE, () => {
    recordHit(stats, 'AADHAAR');
    return '[REDACTED_AADHAAR]';
  });

  // 8. Indian mobile numbers
  out = out.replace(INLINE_INDIAN_PHONE_RE, () => {
    recordHit(stats, 'PHONE');
    return '[REDACTED_PHONE]';
  });

  // Restore protected inline paise tokens verbatim
  if (protectedPaiseTokens.length > 0) {
    out = out.replace(/__AO_PAISE_SAFE_(\d+)__/g, (_full, idxStr: string) => {
      const idx = parseInt(idxStr, 10);
      return protectedPaiseTokens[idx] ?? '';
    });
  }

  return out;
}

function scrubBySensitiveKey(
  key: string,
  value: unknown,
  stats: ScrubStats
): { handled: boolean; scrubbedValue?: unknown } {
  if (ALWAYS_SECRET_KEY_RE.test(key)) {
    recordHit(stats, key.toLowerCase().includes('token') ? 'TOKEN' : 'API_KEY');
    return { handled: true, scrubbedValue: '[REDACTED_SECRET]' };
  }

  if (GPS_KEY_RE.test(key)) {
    if (value === null || value === undefined) {
      return { handled: true, scrubbedValue: value };
    }
    recordHit(stats, 'GPS');
    return { handled: true, scrubbedValue: '[REDACTED_GPS]' };
  }

  if (PII_KEY_RE.test(key)) {
    if (value === null || value === undefined) {
      return { handled: true, scrubbedValue: value };
    }
    if (typeof value === 'string' && SAFE_MASKED_VALUE_RE.test(value.trim())) {
      return { handled: true, scrubbedValue: value };
    }
    const lowerKey = key.toLowerCase();
    if (lowerKey.includes('pan')) {
      recordHit(stats, 'PAN');
      return { handled: true, scrubbedValue: '[REDACTED_PAN]' };
    }
    if (lowerKey.includes('aadhaar') || lowerKey.includes('aadhar') || lowerKey === 'uan') {
      recordHit(stats, 'AADHAAR');
      return { handled: true, scrubbedValue: '[REDACTED_AADHAAR]' };
    }
    if (lowerKey.includes('email')) {
      recordHit(stats, 'EMAIL');
      return { handled: true, scrubbedValue: '[REDACTED_EMAIL]' };
    }
    if (lowerKey.includes('upi') || lowerKey === 'vpa') {
      recordHit(stats, 'UPI');
      return { handled: true, scrubbedValue: '[REDACTED_UPI]' };
    }
    recordHit(stats, 'PHONE');
    return { handled: true, scrubbedValue: '[REDACTED_PHONE]' };
  }

  return { handled: false };
}

function scrubRecursive(
  value: unknown,
  enclosingKey: string | null,
  ancestors: WeakSet<object>,
  depth: number,
  maxDepth: number,
  stats: ScrubStats
): unknown {
  if (value === null || value === undefined) return value;

  if (typeof value === 'bigint') {
    return value.toString();
  }

  if (typeof value === 'boolean') return value;

  if (typeof value === 'number') {
    if (enclosingKey && GPS_KEY_RE.test(enclosingKey)) {
      recordHit(stats, 'GPS');
      return '[REDACTED_GPS]';
    }
    if (enclosingKey && PII_KEY_RE.test(enclosingKey)) {
      recordHit(stats, 'PHONE');
      return '[REDACTED_PII]';
    }
    return value;
  }

  if (typeof value === 'string') {
    if (enclosingKey && PAISE_KEY_RE.test(enclosingKey)) {
      const trimmed = value.trim();
      if (UNSIGNED_INT_STRING_RE.test(trimmed)) {
        return value;
      }
    }
    return scrubLogString(value, stats);
  }

  if (typeof value === 'function' || typeof value === 'symbol') {
    return `[${typeof value}]`;
  }

  if (depth >= maxDepth) {
    return '[MAX_DEPTH_TRUNCATED]';
  }

  const obj = value as object;
  if (ancestors.has(obj)) {
    return '[Circular]';
  }

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? 'Invalid Date' : value.toISOString();
  }

  ancestors.add(obj);
  try {
    if (value instanceof Error) {
      const out: Record<string, unknown> = {
        name: value.name,
        message: scrubLogString(value.message, stats),
      };
      if (typeof value.stack === 'string') {
        out.stack = scrubLogString(value.stack, stats);
      }
      const errCause = (value as { cause?: unknown }).cause;
      if (errCause !== undefined) {
        out.cause = scrubRecursive(errCause, 'cause', ancestors, depth + 1, maxDepth, stats);
      }
      for (const [k, v] of Object.entries(value)) {
        const byKey = scrubBySensitiveKey(k, v, stats);
        out[k] = byKey.handled
          ? byKey.scrubbedValue
          : scrubRecursive(v, k, ancestors, depth + 1, maxDepth, stats);
      }
      return out;
    }

    if (Array.isArray(value)) {
      if (
        enclosingKey &&
        GPS_COORDS_CONTAINER_KEY_RE.test(enclosingKey) &&
        value.length === 2 &&
        typeof value[0] === 'number' &&
        typeof value[1] === 'number'
      ) {
        recordHit(stats, 'GPS');
        return ['[REDACTED_GPS]', '[REDACTED_GPS]'];
      }
      return value.map((item) =>
        scrubRecursive(item, null, ancestors, depth + 1, maxDepth, stats)
      );
    }

    if (value instanceof Map) {
      const out: Record<string, unknown> = {};
      for (const [rawK, rawV] of value.entries()) {
        const k = scrubLogString(String(rawK), stats);
        const byKey = scrubBySensitiveKey(k, rawV, stats);
        out[k] = byKey.handled
          ? byKey.scrubbedValue
          : scrubRecursive(rawV, k, ancestors, depth + 1, maxDepth, stats);
      }
      return out;
    }

    if (value instanceof Set) {
      return Array.from(value.values()).map((item) =>
        scrubRecursive(item, null, ancestors, depth + 1, maxDepth, stats)
      );
    }

    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const safeKey = scrubLogString(k, stats);
      const byKey = scrubBySensitiveKey(k, v, stats);
      if (byKey.handled) {
        out[safeKey] = byKey.scrubbedValue;
      } else {
        out[safeKey] = scrubRecursive(v, k, ancestors, depth + 1, maxDepth, stats);
      }
    }
    return out;
  } finally {
    ancestors.delete(obj);
  }
}

/**
 * Deeply scrubs structured log objects, arrays, nested Errors, Maps, Sets, and circular objects.
 */
export function scrubStructuredLog<T = unknown>(
  payload: T,
  options: ScrubOptions = {}
): { scrubbed: unknown; stats: ScrubStats } {
  const maxDepth =
    typeof options.maxDepth === 'number' && Number.isSafeInteger(options.maxDepth) && options.maxDepth > 0
      ? options.maxDepth
      : DEFAULT_MAX_DEPTH;
  const stats = createEmptyStats();
  const ancestors = new WeakSet<object>();
  const scrubbed = scrubRecursive(payload, null, ancestors, 0, maxDepth, stats);
  return { scrubbed, stats };
}

/**
 * Convenience helper returning only the deeply scrubbed structured payload.
 */
export function redactPiiForLog(payload: unknown, options: ScrubOptions = {}): unknown {
  return scrubStructuredLog(payload, options).scrubbed;
}
