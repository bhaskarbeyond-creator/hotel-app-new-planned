/**
 * AtithiOps V14.45 — Structured Server Logger (`pino` + `pino-http`)
 *
 * Server-only module. Never import from frontend `src/` bundles.
 * - Strict PII & credential redaction paths (both top-level and nested `*.` keys)
 * - Honors safe inbound `x-request-id` matching `/^[a-zA-Z0-9._-]{1,64}$/` or generates UUID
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
  '*.bankAccount',
  '*.pan',
  '*.aadhaar',
  '*.otp',
];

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

/** Creates a structured JSON Pino logger with strict PII/secret redaction. */
export function createLogger(options: CreateLoggerOptions = {}): Logger {
  const level = options.level ?? process.env.LOG_LEVEL ?? 'info';
  const baseConfig: pino.LoggerOptions = {
    level,
    name: options.name ?? 'atithiops-server',
    redact: {
      paths: REDACT_PATHS,
      censor: '[REDACTED]',
    },
    timestamp: pino.stdTimeFunctions.isoTime,
  };

  if (options.destination) {
    return pino(baseConfig, options.destination);
  }
  return pino(baseConfig);
}

/** Creates a `pino-http` middleware honoring safe `x-request-id` values and redacting sensitive headers/fields. */
export function createRequestLoggerMiddleware(
  options: CreateRequestLoggerOptions = {}
): HttpLogger<IncomingMessage, ServerResponse> {
  const logger = options.logger ?? createLogger(options);

  return pinoHttp<IncomingMessage, ServerResponse>({
    logger,
    genReqId: (req, res) => {
      const requestId = resolveRequestId(req.headers['x-request-id']);
      if (typeof res.setHeader === 'function') {
        res.setHeader('x-request-id', requestId);
      }
      return requestId;
    },
  });
}
