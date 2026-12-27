/**
 * AtithiOps V14.45.1 — Hardened Structured Server Logger (`pino` + `pino-http`)
 *
 * Server-only module. Never import from frontend `src/` bundles.
 * - Recursive deep redaction (`redactDeep`) masking sensitive keys at any depth including arrays (P1-04)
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
  '*.phone',
  '*.mobile',
  '*.bankAccount',
  '*.pan',
  '*.aadhaar',
  '*.otp',
];

const SENSITIVE_KEY_REGEX =
  /(token|secret|password|authorization|cookie|keysecret|accesstoken|phone|mobile|bankaccount|aadhaar|otp)/i;
const SENSITIVE_PAN_REGEX = /(?:^|[^a-z])pan(?:$|[^a-z])|[a-z]Pan(?:$|Number|No|Id)/;

function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY_REGEX.test(key) || SENSITIVE_PAN_REGEX.test(key);
}

/**
 * Recursively redacts sensitive keys at any object/array depth.
 * Guards against circular references without throwing.
 */
export function redactDeep<T>(value: T, seen: WeakSet<object> = new WeakSet()): T {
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
    return value.map((item) => redactDeep(item, seen)) as unknown as T;
  }

  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message,
      stack: value.stack,
    } as unknown as T;
  }

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (isSensitiveKey(k)) {
      out[k] = '[REDACTED]';
    } else {
      out[k] = redactDeep(v, seen);
    }
  }
  return out as T;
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

/** Creates a structured JSON Pino logger with recursive deep PII/secret redaction. */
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

  if (options.destination) {
    return pino(baseConfig, options.destination);
  }
  return pino(baseConfig);
}

/**
 * Creates a `pino-http` middleware honoring safe `x-request-id` values,
 * ALWAYS setting `x-request-id` on the response header (even when upstream provided one),
 * and recursively redacting sensitive headers/fields.
 */
export function createRequestLoggerMiddleware(
  options: CreateRequestLoggerOptions = {}
): HttpLogger<IncomingMessage, ServerResponse> {
  const logger = options.logger ?? createLogger(options);

  const inner = pinoHttp<IncomingMessage, ServerResponse>({
    logger,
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
    get: () => inner.logger,
    enumerable: true,
  });

  return wrapped;
}
