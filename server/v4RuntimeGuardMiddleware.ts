/**
 * AtithiOps V4 — Single-Line Plug-In Runtime Security Guard Middleware
 *
 * Pure zero-dependency `node:http` + `node:crypto` runtime adapter composing:
 *   1. Fail-closed request-head safety validation (non-destructive to `req` stream):
 *      - Oversized URL (`414 URI_TOO_LONG`)
 *      - Oversized / excessive headers (`431 REQUEST_HEADER_FIELDS_TOO_LARGE`)
 *      - Oversized or malformed `Content-Length` (`413 PAYLOAD_TOO_LARGE` / `400 INVALID_CONTENT_LENGTH`)
 *      - Null-byte (`\x00`, `%00`) rejection (`400 NULL_BYTE_REJECTED`)
 *      - BiDi / Trojan-Source override rejection (`400 BIDI_CONTROL_REJECTED`)
 *      - Homograph / mixed-script `Host` & `Origin` spoofing rejection (`400 HOMOGRAPH_HOST_REJECTED`)
 *      - Prototype pollution (`__proto__`, `constructor`, `prototype`) URL/query blocking (`400 PROTOTYPE_POLLUTION_REJECTED`)
 *      - Full pass-through for valid Indic UTF-8 (`en`, `te`, `hi`, `ta`, `kn`), CORS preflight, and cookies.
 *   2. Hardened security headers on every response + `X-Powered-By` removal (including `writeHead` hooks):
 *      - `X-Content-Type-Options: nosniff`
 *      - `X-Frame-Options: DENY`
 *      - `Referrer-Policy: strict-origin-when-cross-origin`
 *      - `Strict-Transport-Security: max-age=31536000; includeSubDomains`
 *   3. `X-Request-Id` safe echo or CSPRNG UUID generation.
 *   4. Strict fail-closed JSON error envelope `{ ok: false, error, requestId }` and sensitive PII/SQL/stack scrubber.
 *   5. Optional `readGuardedJsonBody(req, res)` enforcing byte limits, JSON depth, BiDi, null bytes, and `__proto__` blocking.
 */

import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

export const DEFAULT_MAX_URL_LENGTH = 8_192;
export const DEFAULT_MAX_HEADER_COUNT = 100;
export const DEFAULT_MAX_SINGLE_HEADER_BYTES = 8_192;
export const DEFAULT_MAX_TOTAL_HEADER_BYTES = 16_384;
export const DEFAULT_MAX_BODY_BYTES = 1_048_576; // 1 MiB
export const DEFAULT_MAX_JSON_DEPTH = 16;

const SAFE_REQUEST_ID_RE = /^[A-Za-z0-9._:-]{8,128}$/;
const INTEGER_STRING_RE = /^\d+$/;
const BIDI_CONTROL_RE = /[\u202A-\u202E\u2066-\u2069\u200E\u200F\u061C]/;
const ENCODED_BIDI_RE = /%E2%80%(?:AA|AB|AC|AD|AE|8E|8F)|%E2%81%(?:A6|A7|A8|A9)|%D8%9C/i;
const FORBIDDEN_PROTO_KEY_RE = /(?:^|[^A-Za-z0-9_])(?:__proto__|constructor|prototype)(?:$|[^A-Za-z0-9_])/i;
const FORBIDDEN_PROTO_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const NON_ASCII_RE = /[^\u0020-\u007E]/;
const CYRILLIC_OR_GREEK_RE = /[\u0370-\u03FF\u0400-\u052F]/;
const PUNYCODE_LABEL_RE = /(?:^|\.)xn--/i;

const HOOKED_RESPONSES = new WeakSet<ServerResponse>();

export interface V4RuntimeGuardOptions {
  readonly maxUrlLength?: number;
  readonly maxHeaderCount?: number;
  readonly maxSingleHeaderBytes?: number;
  readonly maxTotalHeaderBytes?: number;
  readonly maxBodyBytes?: number;
  readonly maxJsonDepth?: number;
  readonly referrerPolicy?: string;
  readonly hstsHeader?: string | false;
  readonly blockPunycodeHosts?: boolean;
}

export interface V4ErrorEnvelope {
  readonly ok: false;
  readonly error: string;
  readonly requestId: string;
}

export type GuardedJsonBodyResult =
  | { readonly ok: true; readonly value: unknown; readonly rawText: string }
  | { readonly ok: false; readonly error: string; readonly requestId: string };

/**
 * Scrubs raw secrets, Bearer tokens, credentials, PII (emails, +91 phones, PAN, Aadhaar),
 * stack frames, and SQL hints from any string before diagnostics or logging.
 */
export function scrubSensitiveErrorText(input: string): string {
  return input
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/=]+/gi, 'Bearer [REDACTED]')
    .replace(/\b(?:rzp|sk)_(?:test|live)_[A-Za-z0-9]+/g, '[REDACTED_PROVIDER_KEY]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[REDACTED_EMAIL]')
    .replace(/\+?91[\s-]?[6-9]\d{4}[\s-]?\d{5}\b/g, '[REDACTED_PHONE]')
    .replace(/\b[A-Z]{5}[0-9]{4}[A-Z]\b/gi, '[REDACTED_PAN]')
    .replace(/\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g, '[REDACTED_AADHAAR]')
    .replace(/\b(?:SQLSTATE|SELECT\s+.+\s+FROM|INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM)\b[^.\n]*/gi, '[REDACTED_SQL]')
    .replace(/\bat\s+[\w$.<>]+\s+\([^)]+:\d+:\d+\)/g, '[REDACTED_FRAME]')
    .replace(/\/(?:app|home|Users|var|usr|srv)\/[^\s"'`]+/g, '[REDACTED_PATH]');
}

/**
 * Validates incoming X-Request-Id (rejects CRLF, whitespace, null bytes, BiDi, encoded control chars)
 * or generates a fresh server UUID.
 */
export function resolveOrGenerateRequestId(req: IncomingMessage): string {
  const raw = req.headers['x-request-id'];
  const candidate = Array.isArray(raw) ? undefined : raw?.trim();
  if (
    typeof candidate === 'string' &&
    SAFE_REQUEST_ID_RE.test(candidate) &&
    !/[\r\n\0]/.test(candidate) &&
    !/(?:%0d|%0a|%00)/i.test(candidate) &&
    !BIDI_CONTROL_RE.test(candidate)
  ) {
    return candidate;
  }
  return crypto.randomUUID();
}

function applyBaselineSecurityHeaders(
  res: ServerResponse,
  requestId: string,
  options: V4RuntimeGuardOptions,
): void {
  const referrerPolicy = options.referrerPolicy ?? 'strict-origin-when-cross-origin';
  const hstsValue =
    options.hstsHeader === false
      ? null
      : (options.hstsHeader ?? 'max-age=31536000; includeSubDomains');

  res.removeHeader('X-Powered-By');
  res.setHeader('X-Request-Id', requestId);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', referrerPolicy);
  if (hstsValue) {
    res.setHeader('Strict-Transport-Security', hstsValue);
  }

  if (HOOKED_RESPONSES.has(res)) {
    return;
  }
  HOOKED_RESPONSES.add(res);

  const originalSetHeader = res.setHeader.bind(res);
  res.setHeader = ((name: string, value: number | string | readonly string[]) => {
    if (name.toLowerCase() === 'x-powered-by') {
      return res;
    }
    return originalSetHeader(name, value);
  }) as ServerResponse['setHeader'];

  const originalWriteHead = res.writeHead.bind(res) as (
    ...args: unknown[]
  ) => ServerResponse;
  const wrappedWriteHead = (
    statusCode: number,
    statusMessageOrHeaders?: unknown,
    maybeHeaders?: unknown,
  ): ServerResponse => {
    res.removeHeader('X-Powered-By');

    const sanitizeHeaderMap = (hdrs: unknown): unknown => {
      if (!hdrs || typeof hdrs !== 'object' || Array.isArray(hdrs)) {
        return hdrs;
      }
      const cleaned: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(hdrs as Record<string, unknown>)) {
        if (k.toLowerCase() !== 'x-powered-by') {
          cleaned[k] = v;
        }
      }
      return cleaned;
    };

    if (typeof statusMessageOrHeaders === 'string') {
      return originalWriteHead(
        statusCode,
        statusMessageOrHeaders,
        sanitizeHeaderMap(maybeHeaders),
      );
    }
    if (statusMessageOrHeaders !== undefined) {
      return originalWriteHead(statusCode, sanitizeHeaderMap(statusMessageOrHeaders));
    }
    return originalWriteHead(statusCode);
  };
  res.writeHead = wrappedWriteHead as ServerResponse['writeHead'];
}

export function sendGuardedError(
  res: ServerResponse,
  status: number,
  errorCode: string,
  requestId: string,
): void {
  if (res.writableEnded || res.headersSent) {
    return;
  }
  const safeCode = /^[A-Z][A-Z0-9_]{1,63}$/.test(errorCode) ? errorCode : 'REQUEST_REJECTED';
  const payloadObj: V4ErrorEnvelope = {
    ok: false,
    error: safeCode,
    requestId,
  };
  const body = Buffer.from(JSON.stringify(payloadObj), 'utf8');
  // 413/414 rejections mean the client may still be streaming an oversized request;
  // close the connection so the socket never wedges on a rejected keep-alive stream.
  const headers: Record<string, string | number> = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': body.length,
  };
  if (status === 413 || status === 414) {
    headers['Connection'] = 'close';
  }
  res.writeHead(status, headers);
  res.end(body);
}

function hasNullOrBidi(raw: string): 'NULL_BYTE_REJECTED' | 'BIDI_CONTROL_REJECTED' | null {
  if (raw.includes('\u0000') || raw.includes('%00')) {
    return 'NULL_BYTE_REJECTED';
  }
  if (BIDI_CONTROL_RE.test(raw) || ENCODED_BIDI_RE.test(raw)) {
    return 'BIDI_CONTROL_REJECTED';
  }
  return null;
}

function isSuspiciousHostValue(rawHost: string, blockPunycode: boolean): boolean {
  const hostWithoutPort = rawHost.trim().replace(/^\[[^\]]+\](:\d+)?$/, 'ipv6').split(':')[0] ?? '';
  if (!hostWithoutPort) {
    return true;
  }
  if (NON_ASCII_RE.test(hostWithoutPort) || CYRILLIC_OR_GREEK_RE.test(hostWithoutPort)) {
    return true;
  }
  if (blockPunycode && PUNYCODE_LABEL_RE.test(hostWithoutPort)) {
    return true;
  }
  return false;
}

function safeDecodeUrlForInspection(rawUrl: string): string {
  try {
    return decodeURIComponent(rawUrl);
  } catch {
    // Partially malformed percent-encoding still checked against raw string
    return rawUrl;
  }
}

/**
 * Synchronous, non-destructive request guard adapter for `server/index.ts`.
 * Returns `true` when safe to proceed, or `false` after writing a fail-closed
 * JSON error envelope `{ ok: false, error, requestId }`.
 */
export function applyV4RuntimeGuards(
  req: IncomingMessage,
  res: ServerResponse,
  options: V4RuntimeGuardOptions = {},
): boolean {
  const requestId = resolveOrGenerateRequestId(req);
  applyBaselineSecurityHeaders(res, requestId, options);

  const maxUrlLength = options.maxUrlLength ?? DEFAULT_MAX_URL_LENGTH;
  const maxHeaderCount = options.maxHeaderCount ?? DEFAULT_MAX_HEADER_COUNT;
  const maxSingleHeaderBytes = options.maxSingleHeaderBytes ?? DEFAULT_MAX_SINGLE_HEADER_BYTES;
  const maxTotalHeaderBytes = options.maxTotalHeaderBytes ?? DEFAULT_MAX_TOTAL_HEADER_BYTES;
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const blockPunycodeHosts = options.blockPunycodeHosts ?? true;

  // 1. Validate URL length, null bytes, BiDi overrides, and prototype-pollution query keys
  const rawUrl = req.url ?? '/';
  if (rawUrl.length > maxUrlLength) {
    sendGuardedError(res, 414, 'URI_TOO_LONG', requestId);
    return false;
  }

  const rawUrlCheck = hasNullOrBidi(rawUrl);
  if (rawUrlCheck) {
    sendGuardedError(res, 400, rawUrlCheck, requestId);
    return false;
  }

  const decodedUrl = safeDecodeUrlForInspection(rawUrl);
  const decodedUrlCheck = hasNullOrBidi(decodedUrl);
  if (decodedUrlCheck) {
    sendGuardedError(res, 400, decodedUrlCheck, requestId);
    return false;
  }

  // Flag Cyrillic/Greek mixed-script spoofing in URL while preserving Indic UTF-8 (en/te/hi/ta/kn)
  if (CYRILLIC_OR_GREEK_RE.test(decodedUrl)) {
    sendGuardedError(res, 400, 'HOMOGRAPH_URL_REJECTED', requestId);
    return false;
  }

  if (FORBIDDEN_PROTO_KEY_RE.test(decodedUrl)) {
    sendGuardedError(res, 400, 'PROTOTYPE_POLLUTION_REJECTED', requestId);
    return false;
  }

  // 2. Inspect headers for oversized counts/sizes, null bytes, BiDi, and homograph Host/Origin
  const headerEntries = Object.entries(req.headers);
  if (headerEntries.length > maxHeaderCount) {
    sendGuardedError(res, 431, 'REQUEST_HEADER_FIELDS_TOO_LARGE', requestId);
    return false;
  }

  let totalHeaderBytes = 0;
  for (const [name, rawVal] of headerEntries) {
    if (rawVal === undefined) continue;
    const values = Array.isArray(rawVal) ? rawVal : [rawVal];
    for (const val of values) {
      const entryBytes = Buffer.byteLength(name, 'utf8') + Buffer.byteLength(val, 'utf8');
      totalHeaderBytes += entryBytes;
      if (entryBytes > maxSingleHeaderBytes || totalHeaderBytes > maxTotalHeaderBytes) {
        sendGuardedError(res, 431, 'REQUEST_HEADER_FIELDS_TOO_LARGE', requestId);
        return false;
      }

      const headerViolation = hasNullOrBidi(val);
      if (headerViolation) {
        sendGuardedError(res, 400, headerViolation, requestId);
        return false;
      }

      const lowerName = name.toLowerCase();
      if (lowerName === 'host' || lowerName === 'x-forwarded-host') {
        if (isSuspiciousHostValue(val, blockPunycodeHosts)) {
          sendGuardedError(res, 400, 'HOMOGRAPH_HOST_REJECTED', requestId);
          return false;
        }
      }
      if (lowerName === 'origin' && val !== 'null') {
        try {
          const parsedOrigin = new URL(val);
          if (isSuspiciousHostValue(parsedOrigin.hostname, blockPunycodeHosts)) {
            sendGuardedError(res, 400, 'HOMOGRAPH_ORIGIN_REJECTED', requestId);
            return false;
          }
        } catch {
          sendGuardedError(res, 400, 'INVALID_ORIGIN_HEADER', requestId);
          return false;
        }
      }
    }
  }

  // 3. Enforce strict Content-Length bounds before downstream stream buffering
  const rawContentLength = req.headers['content-length'];
  if (rawContentLength !== undefined) {
    if (Array.isArray(rawContentLength)) {
      sendGuardedError(res, 400, 'INVALID_CONTENT_LENGTH', requestId);
      return false;
    }
    const trimmedLen = rawContentLength.trim();
    if (!INTEGER_STRING_RE.test(trimmedLen)) {
      sendGuardedError(res, 400, 'INVALID_CONTENT_LENGTH', requestId);
      return false;
    }
    const declaredBytes = Number(trimmedLen);
    if (!Number.isSafeInteger(declaredBytes) || declaredBytes < 0) {
      sendGuardedError(res, 400, 'INVALID_CONTENT_LENGTH', requestId);
      return false;
    }
    if (declaredBytes > maxBodyBytes) {
      sendGuardedError(res, 413, 'PAYLOAD_TOO_LARGE', requestId);
      return false;
    }
  }

  return true;
}

function inspectParsedJsonSafety(
  node: unknown,
  depth: number,
  maxDepth: number,
): 'JSON_DEPTH_EXCEEDED' | 'PROTOTYPE_POLLUTION_REJECTED' | 'NULL_BYTE_REJECTED' | 'BIDI_CONTROL_REJECTED' | null {
  if (depth > maxDepth) {
    return 'JSON_DEPTH_EXCEEDED';
  }
  if (typeof node === 'string') {
    if (node.includes('\u0000')) return 'NULL_BYTE_REJECTED';
    if (BIDI_CONTROL_RE.test(node)) return 'BIDI_CONTROL_REJECTED';
    return null;
  }
  if (node === null || typeof node !== 'object') {
    return null;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      const err = inspectParsedJsonSafety(item, depth + 1, maxDepth);
      if (err) return err;
    }
    return null;
  }
  for (const key of Object.keys(node)) {
    if (FORBIDDEN_PROTO_KEYS.has(key.toLowerCase())) {
      return 'PROTOTYPE_POLLUTION_REJECTED';
    }
    if (key.includes('\u0000')) return 'NULL_BYTE_REJECTED';
    if (BIDI_CONTROL_RE.test(key)) return 'BIDI_CONTROL_REJECTED';
    const err = inspectParsedJsonSafety(
      (node as Record<string, unknown>)[key],
      depth + 1,
      maxDepth,
    );
    if (err) return err;
  }
  return null;
}

/**
 * Inspects a raw JSON string payload against prototype pollution (`__proto__`,
 * `constructor`, `prototype`), null bytes, BiDi overrides, and nesting depth while
 * cleanly permitting valid Indic UTF-8 (`en/te/hi/ta/kn`).
 */
export function parseGuardedJsonText(
  rawText: string,
  options: V4RuntimeGuardOptions = {},
): { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly status: number; readonly error: string } {
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const maxJsonDepth = options.maxJsonDepth ?? DEFAULT_MAX_JSON_DEPTH;

  if (Buffer.byteLength(rawText, 'utf8') > maxBodyBytes) {
    return { ok: false, status: 413, error: 'PAYLOAD_TOO_LARGE' };
  }
  if (rawText.includes('\u0000') || /\\u0000/i.test(rawText)) {
    return { ok: false, status: 400, error: 'NULL_BYTE_REJECTED' };
  }
  if (BIDI_CONTROL_RE.test(rawText) || /\\u(?:202[a-e]|206[6-9]|200[ef]|061c)/i.test(rawText)) {
    return { ok: false, status: 400, error: 'BIDI_CONTROL_REJECTED' };
  }
  if (/"(?:__proto__|constructor|prototype)"\s*:/i.test(rawText)) {
    return { ok: false, status: 400, error: 'PROTOTYPE_POLLUTION_REJECTED' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, status: 400, error: 'INVALID_JSON_PAYLOAD' };
  }

  const deepCheck = inspectParsedJsonSafety(parsed, 0, maxJsonDepth);
  if (deepCheck) {
    return { ok: false, status: 400, error: deepCheck };
  }

  return { ok: true, value: parsed };
}

/**
 * Stream-safe JSON body reader enforcing runtime size caps, null bytes, BiDi,
 * and `__proto__` blocking before returning parsed JSON to handlers.
 */
export function readGuardedJsonBody(
  req: IncomingMessage,
  res: ServerResponse,
  options: V4RuntimeGuardOptions = {},
): Promise<GuardedJsonBodyResult> {
  const requestId =
    typeof res.getHeader('X-Request-Id') === 'string'
      ? (res.getHeader('X-Request-Id') as string)
      : resolveOrGenerateRequestId(req);
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;

  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    req.on('data', (chunk: Buffer) => {
      if (settled) return;
      totalBytes += chunk.length;
      if (totalBytes > maxBodyBytes) {
        settled = true;
        req.resume();
        sendGuardedError(res, 413, 'PAYLOAD_TOO_LARGE', requestId);
        resolve({ ok: false, error: 'PAYLOAD_TOO_LARGE', requestId });
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      const rawText = Buffer.concat(chunks).toString('utf8');
      if (!rawText.trim()) {
        resolve({ ok: true, value: {}, rawText });
        return;
      }
      const checked = parseGuardedJsonText(rawText, options);
      if (!checked.ok) {
        sendGuardedError(res, checked.status, checked.error, requestId);
        resolve({ ok: false, error: checked.error, requestId });
        return;
      }
      resolve({ ok: true, value: checked.value, rawText });
    });

    req.on('error', () => {
      if (settled) return;
      settled = true;
      sendGuardedError(res, 400, 'REQUEST_STREAM_ERROR', requestId);
      resolve({ ok: false, error: 'REQUEST_STREAM_ERROR', requestId });
    });
  });
}

/**
 * Fail-closed catch-all error responder guaranteeing zero raw stack traces,
 * SQLSTATE internals, or PII leak in HTTP responses.
 */
export function sendFailClosedServerError(
  res: ServerResponse,
  requestId: string,
  err?: unknown,
): { readonly scrubbedDiagnostic: string } {
  const rawMessage = err instanceof Error ? err.message : String(err ?? 'INTERNAL_ERROR');
  const scrubbedDiagnostic = scrubSensitiveErrorText(rawMessage);
  sendGuardedError(res, 500, 'INTERNAL_ERROR', requestId);
  return { scrubbedDiagnostic };
}
