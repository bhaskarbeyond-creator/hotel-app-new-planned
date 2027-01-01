/**
 * AtithiOps V4 — Strict Request Safety & Payload Sanitization Guard
 *
 * Pure, zero-dependency request hardening helper (`tsc --noEmit` & Node-ready):
 *   1. Prototype pollution defense: detects/rejects (or strips in `strip` mode) own keys
 *      `__proto__`, `constructor`, `prototype` and non-plain object prototypes -> `400`.
 *   2. DoS bounds: enforces raw UTF-8 body byte limit (`413 PAYLOAD_TOO_LARGE`), header count
 *      and byte caps (`400` / `413`), max JSON nesting depth (`400 EXCESSIVE_JSON_DEPTH`),
 *      max array length, and max total visited node count (`413 PAYLOAD_TOO_LARGE`).
 *   3. Injection & homograph control defense: rejects null bytes (`\0`), C0/C1 control chars,
 *      BiDi override/spoofing characters (`\u202A-\u202E`, `\u2066-\u2069`, `\u200E`, `\u200F`,
 *      `\u061C`), zero-width space/BOM (`\u200B`, `\u2060`, `\uFEFF`), and mixed-script
 *      Cyrillic/fullwidth homograph characters in identifiers (`400`).
 *   4. Pan-India L10n safe: preserves valid Telugu, Hindi, Tamil, and Kannada UTF-8 text
 *      (including Indic vowel signs and legitimate Indic ZWJ `\u200D` / ZWNJ `\u200C` in notes)
 *      completely unchanged.
 */

export type RequestSafetyErrorCode =
  | 'INVALID_JSON'
  | 'PAYLOAD_TOO_LARGE'
  | 'EXCESSIVE_JSON_DEPTH'
  | 'PROTOTYPE_POLLUTION_REJECTED'
  | 'NULL_BYTE_INJECTION'
  | 'CONTROL_OR_HOMOGRAPH_CHAR'
  | 'HEADER_LIMIT_EXCEEDED'
  | 'INVALID_HEADER';

export interface RequestSafetyOptions {
  readonly maxBodyBytes?: number;
  readonly maxDepth?: number;
  readonly maxNodes?: number;
  readonly maxArrayLength?: number;
  readonly maxStringLength?: number;
  readonly maxKeyLength?: number;
  readonly maxHeaderCount?: number;
  readonly maxHeaderValueBytes?: number;
  readonly prototypePolicy?: 'reject' | 'strip';
  /** Allow `\n`, `\r`, `\t` in string values (e.g., notes). Identifiers always forbid them. */
  readonly allowMultilineWhitespace?: boolean;
}

export type RequestSafetyResult<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false;
      readonly httpStatus: 400 | 413;
      readonly code: RequestSafetyErrorCode;
      readonly message: string;
    };

export const DEFAULT_MAX_BODY_BYTES = 1024 * 1024; // 1 MB
export const DEFAULT_MAX_JSON_DEPTH = 16;
export const DEFAULT_MAX_JSON_NODES = 10_000;
export const DEFAULT_MAX_ARRAY_LENGTH = 1_000;
export const DEFAULT_MAX_STRING_LENGTH = 16_384;
export const DEFAULT_MAX_KEY_LENGTH = 128;
export const DEFAULT_MAX_HEADER_COUNT = 64;
export const DEFAULT_MAX_HEADER_VALUE_BYTES = 8_192;

const FORBIDDEN_PROTO_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);

// Null byte check
const NULL_BYTE_RE = /\u0000/;

// Strict control chars excluding \t (0x09), \n (0x0A), \r (0x0D)
const DISALLOWED_CONTROL_MULTILINE_RE = /[\u0001-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/;

// Strict control chars including \t, \n, \r (for headers, keys, identifiers)
const DISALLOWED_CONTROL_STRICT_RE = /[\u0001-\u001F\u007F-\u009F]/;

// Unicode BiDi overrides, directional isolates/marks & stealth spoofing zero-width chars
// Preserves Indic ZWJ (\u200D) and ZWNJ (\u200C) used legitimately in Indian scripts.
const DANGEROUS_UNICODE_CONTROL_RE =
  /[\u061C\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/;

// Cyrillic + Greek blocks and Fullwidth ASCII forms used in homograph spoofing of
// ASCII identifiers (Greek Α U+0391 / Μ U+039C visually impersonate Latin letters).
const IDENTIFIER_HOMOGRAPH_RE = /[\u0370-\u03FF\u0400-\u04FF\uFF01-\uFF5E]/;

const textEncoder = new TextEncoder();

export function utf8ByteLength(text: string): number {
  return textEncoder.encode(text).byteLength;
}

function fail<T>(
  httpStatus: 400 | 413,
  code: RequestSafetyErrorCode,
  message: string
): RequestSafetyResult<T> {
  return Object.freeze({ ok: false, httpStatus, code, message });
}

function ok<T>(value: T): RequestSafetyResult<T> {
  return Object.freeze({ ok: true, value });
}

/**
 * Validates a single plain string for null bytes, control chars, and Unicode BiDi/spoof controls.
 * Preserves Telugu, Hindi, Tamil, Kannada UTF-8 text unchanged when clean.
 */
export function validateSafeString(
  raw: unknown,
  options: {
    readonly maxLength?: number;
    readonly allowMultilineWhitespace?: boolean;
    readonly rejectHomographs?: boolean;
    readonly fieldLabel?: string;
  } = {}
): RequestSafetyResult<string> {
  const field = options.fieldLabel ?? 'string';
  if (typeof raw !== 'string') {
    return fail(400, 'INVALID_JSON', `${field} must be a string`);
  }
  const maxLength = options.maxLength ?? DEFAULT_MAX_STRING_LENGTH;
  if (raw.length > maxLength) {
    return fail(413, 'PAYLOAD_TOO_LARGE', `${field} exceeds maximum allowed length`);
  }
  if (NULL_BYTE_RE.test(raw)) {
    return fail(400, 'NULL_BYTE_INJECTION', `${field} contains forbidden null byte`);
  }
  const ctrlRe = options.allowMultilineWhitespace
    ? DISALLOWED_CONTROL_MULTILINE_RE
    : DISALLOWED_CONTROL_STRICT_RE;
  if (ctrlRe.test(raw) || DANGEROUS_UNICODE_CONTROL_RE.test(raw)) {
    return fail(
      400,
      'CONTROL_OR_HOMOGRAPH_CHAR',
      `${field} contains forbidden control or BiDi spoofing characters`
    );
  }
  if (options.rejectHomographs && IDENTIFIER_HOMOGRAPH_RE.test(raw)) {
    return fail(
      400,
      'CONTROL_OR_HOMOGRAPH_CHAR',
      `${field} contains disallowed homograph script characters`
    );
  }
  return ok(raw);
}

/**
 * Strict identifier validator (booking IDs, codes, header keys, routes).
 * Disallows newlines, tabs, null bytes, BiDi controls, ZWNJ/ZWJ, and Cyrillic/fullwidth homographs.
 */
export function validateSafeIdentifier(
  raw: unknown,
  maxLength = DEFAULT_MAX_KEY_LENGTH,
  fieldLabel = 'identifier'
): RequestSafetyResult<string> {
  const base = validateSafeString(raw, {
    maxLength,
    allowMultilineWhitespace: false,
    rejectHomographs: true,
    fieldLabel,
  });
  if (!base.ok) return base;
  if (/[\u200C\u200D]/.test(base.value)) {
    return fail(
      400,
      'CONTROL_OR_HOMOGRAPH_CHAR',
      `${fieldLabel} must not contain zero-width joiner characters`
    );
  }
  return base;
}

/**
 * Validates HTTP request headers against count limits, byte caps, prototype-polluting names,
 * null bytes, and control/BiDi injection.
 */
export function sanitizeRequestHeaders(
  rawHeaders: Readonly<Record<string, string | readonly string[] | undefined>>,
  options: Pick<RequestSafetyOptions, 'maxHeaderCount' | 'maxHeaderValueBytes'> = {}
): RequestSafetyResult<Readonly<Record<string, string | readonly string[]>>> {
  if (!rawHeaders || typeof rawHeaders !== 'object' || Array.isArray(rawHeaders)) {
    return fail(400, 'INVALID_HEADER', 'Headers must be a plain record');
  }

  const maxCount = options.maxHeaderCount ?? DEFAULT_MAX_HEADER_COUNT;
  const maxValBytes = options.maxHeaderValueBytes ?? DEFAULT_MAX_HEADER_VALUE_BYTES;
  const headerKeys = Object.getOwnPropertyNames(rawHeaders);

  if (headerKeys.length > maxCount) {
    return fail(413, 'HEADER_LIMIT_EXCEEDED', 'Too many HTTP headers in request');
  }

  const clean = Object.create(null) as Record<string, string | readonly string[]>;

  for (const key of headerKeys) {
    if (FORBIDDEN_PROTO_KEYS.has(key.toLowerCase())) {
      return fail(400, 'PROTOTYPE_POLLUTION_REJECTED', 'Forbidden prototype key in headers');
    }
    const keyRes = validateSafeIdentifier(key, 128, 'header name');
    if (!keyRes.ok) {
      return fail(
        keyRes.httpStatus,
        keyRes.code === 'PAYLOAD_TOO_LARGE' ? 'HEADER_LIMIT_EXCEEDED' : 'INVALID_HEADER',
        keyRes.message
      );
    }

    const val = rawHeaders[key];
    if (val === undefined) continue;

    if (typeof val === 'string') {
      if (utf8ByteLength(val) > maxValBytes) {
        return fail(413, 'HEADER_LIMIT_EXCEEDED', `Header "${key}" value exceeds byte limit`);
      }
      const valCheck = validateSafeString(val, {
        maxLength: maxValBytes,
        allowMultilineWhitespace: false,
        fieldLabel: `header "${key}"`,
      });
      if (!valCheck.ok) return valCheck;
      clean[key] = valCheck.value;
    } else if (Array.isArray(val)) {
      if (val.length > 16) {
        return fail(413, 'HEADER_LIMIT_EXCEEDED', `Header "${key}" array exceeds max items`);
      }
      const arrOut: string[] = [];
      for (const item of val) {
        if (typeof item !== 'string') {
          return fail(400, 'INVALID_HEADER', `Header "${key}" must contain string values`);
        }
        if (utf8ByteLength(item) > maxValBytes) {
          return fail(413, 'HEADER_LIMIT_EXCEEDED', `Header "${key}" item exceeds byte limit`);
        }
        const itemCheck = validateSafeString(item, {
          maxLength: maxValBytes,
          allowMultilineWhitespace: false,
          fieldLabel: `header "${key}"`,
        });
        if (!itemCheck.ok) return itemCheck;
        arrOut.push(itemCheck.value);
      }
      clean[key] = Object.freeze(arrOut);
    } else {
      return fail(400, 'INVALID_HEADER', `Header "${key}" has unsupported value type`);
    }
  }

  return ok(Object.freeze(clean));
}

/**
 * Recursively (with strict explicit depth & node budget) validates and rebuilds
 * a parsed JSON value into a prototype-safe structure free of null bytes,
 * control chars, BiDi overrides, and deep-nesting DoS.
 */
export function sanitizeJsonValue<T = unknown>(
  value: unknown,
  options: RequestSafetyOptions = {}
): RequestSafetyResult<T> {
  const maxDepth = options.maxDepth ?? DEFAULT_MAX_JSON_DEPTH;
  const maxNodes = options.maxNodes ?? DEFAULT_MAX_JSON_NODES;
  const maxArrayLength = options.maxArrayLength ?? DEFAULT_MAX_ARRAY_LENGTH;
  const maxStringLength = options.maxStringLength ?? DEFAULT_MAX_STRING_LENGTH;
  const maxKeyLength = options.maxKeyLength ?? DEFAULT_MAX_KEY_LENGTH;
  const prototypePolicy = options.prototypePolicy ?? 'reject';
  const allowMultilineWhitespace = options.allowMultilineWhitespace !== false;

  let visitedNodes = 0;

  function visit(node: unknown, depth: number): RequestSafetyResult<unknown> {
    if (depth > maxDepth) {
      return fail(
        400,
        'EXCESSIVE_JSON_DEPTH',
        `JSON nesting depth exceeds maximum allowed depth (${maxDepth})`
      );
    }
    visitedNodes += 1;
    if (visitedNodes > maxNodes) {
      return fail(
        413,
        'PAYLOAD_TOO_LARGE',
        `JSON structure exceeds maximum allowed node budget (${maxNodes})`
      );
    }

    if (node === null || typeof node === 'boolean') {
      return ok(node);
    }

    if (typeof node === 'number') {
      if (!Number.isFinite(node)) {
        return fail(400, 'INVALID_JSON', 'Non-finite numeric values are not permitted');
      }
      return ok(node);
    }

    if (typeof node === 'string') {
      return validateSafeString(node, {
        maxLength: maxStringLength,
        allowMultilineWhitespace,
        rejectHomographs: false,
        fieldLabel: 'value',
      });
    }

    if (Array.isArray(node)) {
      if (node.length > maxArrayLength) {
        return fail(
          413,
          'PAYLOAD_TOO_LARGE',
          `Array length exceeds maximum allowed (${maxArrayLength})`
        );
      }
      const nextDepth = depth + 1;
      if (nextDepth > maxDepth && node.length > 0) {
        return fail(
          400,
          'EXCESSIVE_JSON_DEPTH',
          `JSON nesting depth exceeds maximum allowed depth (${maxDepth})`
        );
      }
      const cleanArr: unknown[] = [];
      for (let i = 0; i < node.length; i += 1) {
        const itemRes = visit(node[i], nextDepth);
        if (!itemRes.ok) return itemRes;
        cleanArr.push(itemRes.value);
      }
      return ok(cleanArr);
    }

    if (typeof node === 'object') {
      const proto = Object.getPrototypeOf(node);
      if (proto !== Object.prototype && proto !== null) {
        return fail(
          400,
          'PROTOTYPE_POLLUTION_REJECTED',
          'Non-plain object prototype rejected'
        );
      }

      const ownKeys = Object.getOwnPropertyNames(node);
      const nextDepth = depth + 1;
      if (nextDepth > maxDepth && ownKeys.length > 0) {
        return fail(
          400,
          'EXCESSIVE_JSON_DEPTH',
          `JSON nesting depth exceeds maximum allowed depth (${maxDepth})`
        );
      }

      const cleanObj = Object.create(null) as Record<string, unknown>;
      for (const key of ownKeys) {
        if (FORBIDDEN_PROTO_KEYS.has(key)) {
          if (prototypePolicy === 'reject') {
            return fail(
              400,
              'PROTOTYPE_POLLUTION_REJECTED',
              `Forbidden key "${key}" rejected`
            );
          }
          continue; // 'strip' mode drops forbidden key cleanly
        }

        const keyRes = validateSafeIdentifier(key, maxKeyLength, `key "${key}"`);
        if (!keyRes.ok) return keyRes;

        const propVal = (node as Record<string, unknown>)[key];
        const valRes = visit(propVal, nextDepth);
        if (!valRes.ok) return valRes;

        Object.defineProperty(cleanObj, key, {
          value: valRes.value,
          enumerable: true,
          writable: true,
          configurable: true,
        });
      }
      return ok(cleanObj);
    }

    return fail(400, 'INVALID_JSON', 'Unsupported value type in JSON payload');
  }

  return visit(value, 0) as RequestSafetyResult<T>;
}

/**
 * Parses a raw UTF-8 JSON body string with upfront byte-size rejection (`413`),
 * safe parsing, prototype pollution defense, nesting depth caps, and string sanitization.
 */
export function parseAndSanitizeJsonBody<T = unknown>(
  rawBody: string,
  options: RequestSafetyOptions = {}
): RequestSafetyResult<T> {
  if (typeof rawBody !== 'string') {
    return fail(400, 'INVALID_JSON', 'Request body must be a UTF-8 string');
  }

  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  if (utf8ByteLength(rawBody) > maxBodyBytes) {
    return fail(413, 'PAYLOAD_TOO_LARGE', `Request body exceeds ${maxBodyBytes} byte cap`);
  }

  const trimmed = rawBody.trim();
  if (!trimmed) {
    return fail(400, 'INVALID_JSON', 'Request body must not be empty');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return fail(400, 'INVALID_JSON', 'Malformed JSON request body');
  }

  return sanitizeJsonValue<T>(parsed, options);
}
