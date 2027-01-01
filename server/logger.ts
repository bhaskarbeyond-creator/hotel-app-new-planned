/**
 * AtithiOps V14.46.1 — Hardened Structured Server Logger (`pino` + `pino-http`)
 *
 * Server-only module. Never import from frontend `src/` bundles.
 * - Mandatory deep-redaction proxy wrapping EVERY logger instance (including injected loggers) (P1-04)
 * - Case-insensitive sensitive key detection + Error/message/arg string sanitization (A-04)
 * - Always sets `x-request-id` response header on every response even for upstream-provided IDs (P2-03)
 */

import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import pino, { type DestinationStream, type Logger } from 'pino';
import { pinoHttp, type HttpLogger } from 'pino-http';

export const REQUEST_ID_REGEX = /^[a-zA-Z0-9._-]{1,64}$/;

export const REDACT_PATHS: string[] = [
  'req.headers.authorization',
  'req.headers.cookie',
  'authorization',
  'cookie',
  'token',
  'secret',
  'password',
  'keySecret',
  'accessToken',
  'apiKey',
  'privateKey',
  'phone',
  'mobile',
  'bankAccount',
  'pan',
  'aadhaar',
  'otp',
  '*.token',
  '*.secret',
  '*.password',
  '*.keySecret',
  '*.accessToken',
  '*.apiKey',
  '*.privateKey',
  '*.phone',
  '*.mobile',
  '*.bankAccount',
  '*.pan',
  '*.aadhaar',
  '*.otp',
];

const SENSITIVE_KEY_REGEX =
  /(token|secret|password|authorization|cookie|key[_-]?secret|access[_-]?token|api[_-]?key|private[_-]?key|phone|mobile|bank[_-]?account|aadhaar|otp|pin)/i;
const SENSITIVE_PAN_REGEX =
  /(?:^|[^a-zA-Z])pan(?:$|[^a-zA-Z])|(?:pan(?:number|no|id|card)|(?:worker|user|vendor|owner|customer|supplier|tax)pan)/i;

const COOKIE_HEADER_PATTERN = /\b((?:Set-)?Cookie\s*:\s*)[^\r\n]+/gi;
const BEARER_PATTERN = /Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi;
const BASIC_AUTH_PATTERN = /Basic\s+[A-Za-z0-9+/=]{8,}/gi;
const JSON_SECRET_PATTERN =
  /(["'](?:token|secret|password|authorization|cookie|key[_-]?secret|access[_-]?token|api[_-]?key|private[_-]?key|otp|pin|aadhaar|bank[_-]?account|pan|phone|mobile)["']\s*:\s*)(["'])[^"']*\2/gi;
const JSON_NUMERIC_SECRET_PATTERN =
  /(["'](?:token|secret|password|otp|pin|aadhaar|bank[_-]?account|phone|mobile)["']\s*:\s*)-?\d+(?:\.\d+)?/gi;
const ESCAPED_JSON_SECRET_PATTERN =
  /(\\"(?:token|secret|password|authorization|cookie|key[_-]?secret|access[_-]?token|api[_-]?key|private[_-]?key|otp|pin|aadhaar|bank[_-]?account|pan|phone|mobile)\\"\s*:\s*\\")[^"]*?(\\")/gi;
const ESCAPED_JSON_NUMERIC_SECRET_PATTERN =
  /(\\"(?:token|secret|password|otp|pin|aadhaar|bank[_-]?account|phone|mobile)\\"\s*:\s*)-?\d+(?:\.\d+)?/gi;
const KEY_VALUE_SECRET_PATTERN =
  /((?:token|secret|password|authorization|cookie|key[_-]?secret|access[_-]?token|api[_-]?key|private[_-]?key|otp|pin|aadhaar|bank[_-]?account)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi;
const PROVIDER_KEY_PATTERN = /\b(?:rzp_(?:test|live)_[A-Za-z0-9]+|sk_(?:test|live)_[A-Za-z0-9]+)\b/g;
const PAN_VALUE_PATTERN = /\b[a-zA-Z]{5}[0-9]{4}[a-zA-Z]\b/gi;
const INDIAN_PHONE_PATTERN = /(?<![A-Za-z0-9])(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?![A-Za-z0-9])/g;
const AADHAAR_VALUE_PATTERN = /(?<![A-Za-z0-9-])\d{4}(?:[ ]\d{4}[ ]\d{4}|\d{8})(?![A-Za-z0-9-])/g;

const LOG_METHODS = new Set(['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'silent']);
const WRAPPED_LOGGERS = new WeakSet<object>();

function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY_REGEX.test(key) || SENSITIVE_PAN_REGEX.test(key);
}

const MAX_JSON_REDACT_DEPTH = 3;
const REDACTED_ENCODED_PAYLOAD = '[REDACTED_ENCODED_PAYLOAD]';
const UNICODE_ESCAPE_PATTERN = /\\u[0-9a-fA-F]{4}/;
const MULTI_LAYER_ESCAPED_QUOTE_PATTERN = /\\\\"/;

function redactEmbeddedJson(input: string, depth: number): string {
  let out = '';
  let i = 0;
  while (i < input.length) {
    const ch = input[i];
    if (ch !== '{' && ch !== '[') {
      out += ch;
      i += 1;
      continue;
    }

    const open = ch;
    const close = open === '{' ? '}' : ']';
    let stack = 1;
    let inString = false;
    let escaped = false;
    let j = i + 1;
    while (j < input.length && stack > 0) {
      const c = input[j];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (c === '\\') {
          escaped = true;
        } else if (c === '"') {
          inString = false;
        }
      } else if (c === '"') {
        inString = true;
      } else if (c === open) {
        stack += 1;
      } else if (c === close) {
        stack -= 1;
      }
      j += 1;
    }

    if (stack === 0) {
      const candidate = input.slice(i, j);
      try {
        const parsed: unknown = JSON.parse(candidate);
        if (parsed && typeof parsed === 'object') {
          out += JSON.stringify(redactDeep(parsed, new WeakSet(), depth + 1));
          i = j;
          continue;
        }
      } catch (parseErr) {
        if (!(parseErr instanceof SyntaxError)) {
          return REDACTED_ENCODED_PAYLOAD;
        }
        // Malformed or partial JSON fragment — advance to regex scrubber fallback
        out += ch;
        i += 1;
        continue;
      }
    }

    out += ch;
    i += 1;
  }
  return out;
}

/** Redacts Cookie headers, bearer/basic tokens, serialized JSON secrets (failing closed with [REDACTED_ENCODED_PAYLOAD] on Unicode-escaped JSON payloads, multi-layer escaped quotes, or >=3 decoding rounds), numeric OTP/PIN fallbacks, key-value secrets, provider keys, PANs (any case), Aadhaar, and Indian phone numbers inside free-form strings. */
export function sanitizeLogString(input: string, jsonDepth = 0): string {
  const hasJsonDelimiters = input.includes('{') || input.includes('[');
  const hasJsonLikePayload = hasJsonDelimiters || /\\"|"\s*:/.test(input);
  if (
    MULTI_LAYER_ESCAPED_QUOTE_PATTERN.test(input) ||
    (hasJsonLikePayload && UNICODE_ESCAPE_PATTERN.test(input))
  ) {
    return REDACTED_ENCODED_PAYLOAD;
  }

  let working = input;

  if (hasJsonDelimiters || input.trimStart().startsWith('"')) {
    if (jsonDepth >= MAX_JSON_REDACT_DEPTH) {
      return REDACTED_ENCODED_PAYLOAD;
    }
    const trimmed = working.trim();
    let shouldScanEmbeddedJson = hasJsonDelimiters;
    if (trimmed.startsWith('{') || trimmed.startsWith('[') || trimmed.startsWith('"')) {
      try {
        const parsed: unknown = JSON.parse(trimmed);
        if (parsed && typeof parsed === 'object') {
          return JSON.stringify(redactDeep(parsed, new WeakSet(), jsonDepth + 1));
        }
        if (typeof parsed === 'string') {
          return JSON.stringify(sanitizeLogString(parsed, jsonDepth + 1));
        }
      } catch (parseErr) {
        if (!(parseErr instanceof SyntaxError)) {
          return REDACTED_ENCODED_PAYLOAD;
        }
        shouldScanEmbeddedJson = hasJsonDelimiters;
      }
    }
    if (shouldScanEmbeddedJson) {
      working = redactEmbeddedJson(working, jsonDepth);
    }
  }

  return working
    .replace(COOKIE_HEADER_PATTERN, '$1[REDACTED]')
    .replace(BEARER_PATTERN, 'Bearer [REDACTED]')
    .replace(BASIC_AUTH_PATTERN, 'Basic [REDACTED]')
    .replace(JSON_SECRET_PATTERN, '$1$2[REDACTED]$2')
    .replace(JSON_NUMERIC_SECRET_PATTERN, '$1[REDACTED]')
    .replace(ESCAPED_JSON_SECRET_PATTERN, '$1[REDACTED]$2')
    .replace(ESCAPED_JSON_NUMERIC_SECRET_PATTERN, '$1[REDACTED]')
    .replace(KEY_VALUE_SECRET_PATTERN, '$1[REDACTED]')
    .replace(PROVIDER_KEY_PATTERN, '[REDACTED_KEY]')
    .replace(PAN_VALUE_PATTERN, '[REDACTED_PAN]')
    .replace(INDIAN_PHONE_PATTERN, '[REDACTED_PHONE]')
    .replace(AADHAAR_VALUE_PATTERN, '[REDACTED_AADHAAR]');
}

/**
 * Recursively redacts sensitive keys and string secret/PII patterns at any object/array depth.
 * Sanitizes Error `message` and `stack`. Guards against circular references without throwing.
 */
export function redactDeep<T>(
  value: T,
  seen: WeakSet<object> = new WeakSet(),
  jsonDepth = 0
): T {
  if (typeof value === 'string') {
    return sanitizeLogString(value, jsonDepth) as unknown as T;
  }
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (value instanceof Date || value instanceof RegExp) {
    return value;
  }
  if (seen.has(value as object)) {
    return '[Circular]' as unknown as T;
  }
  seen.add(value as object);

  if (Array.isArray(value)) {
    return value.map((item) => redactDeep(item, seen, jsonDepth)) as unknown as T;
  }

  if (value instanceof Error) {
    return {
      name: value.name,
      message: sanitizeLogString(value.message, jsonDepth),
      stack: typeof value.stack === 'string' ? sanitizeLogString(value.stack, jsonDepth) : undefined,
    } as unknown as T;
  }

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (isSensitiveKey(k)) {
      out[k] = '[REDACTED]';
    } else {
      out[k] = redactDeep(v, seen, jsonDepth);
    }
  }
  return out as T;
}

/**
 * Wraps any Pino logger instance (including externally injected loggers) so every
 * emitted log call and child logger passes arguments through `redactDeep`.
 */
export function wrapLoggerWithDeepRedaction(baseLogger: Logger): Logger {
  if (WRAPPED_LOGGERS.has(baseLogger as object)) {
    return baseLogger;
  }

  const proxy = new Proxy(baseLogger, {
    get(target, prop, receiver) {
      if (prop === 'child') {
        return (...args: Parameters<Logger['child']>) => {
          const sanitizedArgs = args.map((arg) => redactDeep(arg)) as Parameters<Logger['child']>;
          const child = Reflect.apply(target.child, target, sanitizedArgs) as unknown as Logger;
          return wrapLoggerWithDeepRedaction(child);
        };
      }

      if (typeof prop === 'string' && LOG_METHODS.has(prop)) {
        const method = Reflect.get(target, prop, target);
        if (typeof method === 'function') {
          return (...args: unknown[]) => {
            const sanitizedArgs = args.map((arg) => redactDeep(arg));
            return Reflect.apply(method, target, sanitizedArgs);
          };
        }
      }

      const value = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });

  WRAPPED_LOGGERS.add(proxy as object);
  return proxy;
}

export interface CreateLoggerOptions {
  readonly level?: string;
  readonly name?: string;
  readonly destination?: DestinationStream;
}

export interface CreateRequestLoggerOptions extends CreateLoggerOptions {
  readonly logger?: Logger;
}

/** Accepts a safe inbound `x-request-id` or generates a fresh UUID v4. */
export function resolveRequestId(raw: unknown): string {
  const candidate = Array.isArray(raw) ? raw[0] : raw;
  if (typeof candidate === 'string' && REQUEST_ID_REGEX.test(candidate)) {
    return candidate;
  }
  return crypto.randomUUID();
}

/** Creates a structured JSON Pino logger with mandatory recursive deep PII/secret redaction. */
export function createLogger(options: CreateLoggerOptions = {}): Logger {
  const level = options.level ?? process.env.LOG_LEVEL ?? 'info';
  const baseConfig: pino.LoggerOptions = {
    level,
    name: options.name ?? 'atithiops-server',
    redact: {
      paths: REDACT_PATHS,
      censor: '[REDACTED]',
    },
    formatters: {
      log(object) {
        return redactDeep(object);
      },
    },
    timestamp: pino.stdTimeFunctions.isoTime,
  };

  const instance = options.destination ? pino(baseConfig, options.destination) : pino(baseConfig);
  return wrapLoggerWithDeepRedaction(instance);
}

/**
 * Creates a `pino-http` middleware honoring safe `x-request-id` values,
 * ALWAYS setting `x-request-id` on the response header (even when upstream provided one),
 * and ALWAYS wrapping the logger (even injected instances) with `redactDeep`.
 */
export function createRequestLoggerMiddleware(
  options: CreateRequestLoggerOptions = {}
): HttpLogger<IncomingMessage, ServerResponse> {
  const safeLogger = options.logger
    ? wrapLoggerWithDeepRedaction(options.logger)
    : createLogger(options);

  const inner = pinoHttp<IncomingMessage, ServerResponse>({
    logger: safeLogger,
    genReqId: (req, res) => {
      const requestId = resolveRequestId(req.headers['x-request-id']);
      if (typeof res.setHeader === 'function') {
        res.setHeader('x-request-id', requestId);
      }
      return requestId;
    },
    serializers: {
      req(req) {
        return redactDeep(req);
      },
      res(res) {
        return redactDeep(res);
      },
    },
  });

  const wrapped = ((req: IncomingMessage, res: ServerResponse, next?: (err?: unknown) => void) => {
    const existingId = (req as unknown as { id?: unknown }).id;
    const requestId = resolveRequestId(existingId ?? req.headers['x-request-id']);
    (req as unknown as { id: string }).id = requestId;
    if (typeof res.setHeader === 'function') {
      res.setHeader('x-request-id', requestId);
    }
    return inner(req, res, next as () => void);
  }) as HttpLogger<IncomingMessage, ServerResponse>;

  Object.defineProperty(wrapped, 'logger', {
    get: () => safeLogger,
    enumerable: true,
  });

  return wrapped;
}
