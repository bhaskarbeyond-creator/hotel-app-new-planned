/**
 * AtithiOps V4 — Authoritative GM25 PII / GPS / Secret Scrubber Middleware
 * (Recursive Sanitizer · Circular-Reference Safe · Strings / Nested Objects / Arrays / Errors)
 *
 * Redacts strictly before logging or returning diagnostic/error payloads:
 *   1. Authorization Bearer tokens & Cookie / Set-Cookie session tokens
 *   2. Decimal & DMS latitude/longitude GPS coordinates
 *   3. Email addresses
 *   4. Indian PAN identifiers (`AAAAA9999A`)
 *   5. Aadhaar 12-digit / 4-4-4 identifiers
 *   6. Indian mobile numbers (`+91` / 10-digit)
 *   7. Sensitive object keys & circular references (without throwing)
 */

import type { IncomingMessage, ServerResponse } from 'node:http';

const COOKIE_OR_SESSION_HEADER_RE =
  /\b((?:Set-)?Cookie\s*[:=]\s*)[^\r\n;]+(?:;\s*[^\r\n]+)*/gi;
const SESSION_COOKIE_PAIR_RE =
  /\b((?:atithi_session|atithi_csrf|__Host-[A-Za-z0-9_-]+|sessionid|connect\.sid|JSESSIONID)\s*=\s*)[^\s;,"']+/gi;
const BEARER_TOKEN_RE = /\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi;
const JWT_TOKEN_RE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;

// DMS coordinates e.g. 17°41'12.5"N 83°13'06.6"E or 28° 36' 50" N, 77° 12' 32" E
const DMS_GPS_PAIR_RE =
  /\b\d{1,3}°\s*\d{1,2}['′]\s*(?:\d{1,2}(?:\.\d+)?["″]?)?\s*[NSns][\s,;/-]*\d{1,3}°\s*\d{1,2}['′]\s*(?:\d{1,2}(?:\.\d+)?["″]?)?\s*[EWew]\b/g;

// Labeled GPS fields or decimal lat/lng coordinate pairs (-90..90, -180..180 with >=3 decimals)
const LABELED_GPS_RE =
  /\b(?:lat(?:itude)?|lng|lon(?:gitude)?|gps|coords?)\s*[:=]\s*[-+]?(?:[1-8]?\d(?:\.\d+)?|90(?:\.0+)?)(?:[\s,;]+(?:lng|lon(?:gitude)?)?\s*[:=]?\s*[-+]?(?:1[0-7]\d|\d{1,2})(?:\.\d+)?)?/gi;
const DECIMAL_GPS_PAIR_RE =
  /(?<![A-Za-z0-9.])-?(?:[1-8]?\d\.\d{3,8})\s*(?:°\s*[NS])?[\s,;]+-?(?:1[0-7]\d|\d{1,2})\.\d{3,8}(?:\s*°\s*[EW])?(?![A-Za-z0-9.])/gi;

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,24}\b/g;
const PAN_RE = /\b[A-Za-z]{5}[0-9]{4}[A-Za-z]\b/g;
// Run Aadhaar (12 digits / 4-4-4) BEFORE 10-digit Indian phone regex!
const AADHAAR_RE = /(?<![A-Za-z0-9-])\d{4}(?:[\s-]\d{4}[\s-]\d{4}|\d{8})(?![A-Za-z0-9-])/g;
const INDIAN_MOBILE_RE =
  /(?<![A-Za-z0-9])(?:\+?91[\s-]*)?[6-9]\d{4}[\s-]?\d{5}(?![A-Za-z0-9])/g;

const SENSITIVE_KEY_NAME_RE =
  /^(?:authorization|cookie|set-cookie|token|accesstoken|access_token|refreshtoken|refresh_token|secret|password|apikey|api_key|privatekey|private_key|aadhaar|aadhar|pan|pannumber|pan_number|phone|phonenumber|phone_number|mobile|mobilenumber|mobile_number|email|emailaddress|email_address|otp|pin|lat|lng|lon|latitude|longitude|gps|coordinates|locationcoords)$/i;

export interface ScrubbedErrorRepresentation {
  name: string;
  message: string;
  stack?: string;
  cause?: unknown;
}

/**
 * Scrubs raw PII (Indian mobile, Aadhaar, PAN, email), decimal/DMS GPS coordinates,
 * Authorization Bearer / JWT tokens, and Cookie / Set-Cookie session tokens from a string.
 */
export function scrubGm25Text(input: string): string {
  if (typeof input !== 'string' || input.length === 0) {
    return input;
  }

  return input
    .replace(COOKIE_OR_SESSION_HEADER_RE, '$1[REDACTED_COOKIE]')
    .replace(SESSION_COOKIE_PAIR_RE, '$1[REDACTED_COOKIE]')
    .replace(BEARER_TOKEN_RE, 'Bearer [REDACTED_TOKEN]')
    .replace(JWT_TOKEN_RE, '[REDACTED_JWT]')
    .replace(DMS_GPS_PAIR_RE, '[REDACTED_GPS]')
    .replace(LABELED_GPS_RE, '[REDACTED_GPS]')
    .replace(DECIMAL_GPS_PAIR_RE, '[REDACTED_GPS]')
    .replace(EMAIL_RE, '[REDACTED_EMAIL]')
    .replace(PAN_RE, '[REDACTED_PAN]')
    .replace(AADHAAR_RE, '[REDACTED_AADHAAR]')
    .replace(INDIAN_MOBILE_RE, '[REDACTED_PHONE]');
}

/**
 * Recursively scrubs strings, arrays, nested objects, and Error instances (`message`, `stack`, `cause`).
 * Guards against circular object/array references cleanly by emitting `'[Circular]'`.
 */
export function scrubGm25Payload<T>(
  value: T,
  seen: WeakSet<object> = new WeakSet()
): T {
  if (typeof value === 'string') {
    return scrubGm25Text(value) as unknown as T;
  }
  if (
    value === null ||
    value === undefined ||
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    typeof value === 'bigint'
  ) {
    return value;
  }
  if (value instanceof Date || value instanceof RegExp) {
    return value;
  }
  if (typeof value !== 'object') {
    return value;
  }

  const obj = value as unknown as object;
  if (seen.has(obj)) {
    return '[Circular]' as unknown as T;
  }
  seen.add(obj);

  if (Array.isArray(value)) {
    return value.map((item) => scrubGm25Payload(item, seen)) as unknown as T;
  }

  if (value instanceof Error) {
    const outErr: ScrubbedErrorRepresentation = {
      name: value.name || 'Error',
      message: scrubGm25Text(value.message || ''),
      ...(typeof value.stack === 'string' ? { stack: scrubGm25Text(value.stack) } : {}),
      ...('cause' in value && (value as { cause?: unknown }).cause !== undefined
        ? { cause: scrubGm25Payload((value as { cause?: unknown }).cause, seen) }
        : {}),
    };
    return outErr as unknown as T;
  }

  const result: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY_NAME_RE.test(key)) {
      if (val !== null && typeof val === 'object' && seen.has(val as object)) {
        result[key] = '[Circular]';
      } else {
        result[key] = '[REDACTED]';
      }
      continue;
    }
    result[key] = scrubGm25Payload(val, seen);
  }
  return result as T;
}

/**
 * Formats an authoritative scrubbed error payload safe for logs and HTTP client diagnostics.
 */
export function buildScrubbedErrorResponse(params: {
  status: number;
  code: string;
  err: unknown;
  includeStack?: boolean;
}): {
  status: number;
  body: {
    error: string;
    message: string;
    detail?: unknown;
  };
} {
  const scrubbedErr = scrubGm25Payload(params.err);
  if (params.err instanceof Error) {
    const rep = scrubbedErr as unknown as ScrubbedErrorRepresentation;
    return {
      status: params.status,
      body: {
        error: params.code,
        message: rep.message || 'Request failed.',
        ...(params.includeStack && rep.stack ? { detail: rep.stack } : {}),
      },
    };
  }
  const message =
    typeof scrubbedErr === 'string'
      ? scrubbedErr
      : 'Unexpected server error.';
  return {
    status: params.status,
    body: {
      error: params.code,
      message,
    },
  };
}

/**
 * Middleware helper wrapping request headers/logging snapshots and unhandled error responses
 * so no PII, GPS coordinates, Bearer tokens, or Cookie tokens ever leak to logs or clients.
 */
export function createGm25PiiScrubberMiddleware(options: {
  onAuditLog?: (scrubbedSnapshot: Record<string, unknown>) => void;
} = {}) {
  return {
    sanitizeLogRecord<T>(record: T): T {
      const scrubbed = scrubGm25Payload(record);
      if (options.onAuditLog && typeof scrubbed === 'object' && scrubbed !== null) {
        options.onAuditLog(scrubbed as unknown as Record<string, unknown>);
      }
      return scrubbed;
    },
    sanitizeRequestMetadata(req: Pick<IncomingMessage, 'method' | 'url' | 'headers'>) {
      return scrubGm25Payload({
        method: req.method ?? 'UNKNOWN',
        url: req.url ?? '',
        headers: req.headers,
      });
    },
    sendScrubbedError(
      res: ServerResponse,
      status: number,
      code: string,
      err: unknown
    ): void {
      const payload = buildScrubbedErrorResponse({ status, code, err });
      if (!res.headersSent) {
        res.writeHead(payload.status, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(payload.body));
      }
    },
  };
}
