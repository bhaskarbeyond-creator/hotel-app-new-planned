/**
 * AtithiOps V4 — GM25 Metrics Auth Guard + Liveness/Readiness Health Handlers
 * (Remediates W147 #3 · Fail-Closed 503/403 · crypto.timingSafeEqual · Zero Secret Leaks · Cache-Control: no-store)
 *
 * Security Invariants:
 *   1. `GET /api/v1/gm25/metrics` requires a valid operator token matching `GM25_METRICS_TOKEN`
 *      (read strictly from injected `env` or `process.env` with >= 16 chars & minimum entropy;
 *       NEVER falls back to a hardcoded secret).
 *   2. Missing/unconfigured token fails closed with `503 { error: 'METRICS_TOKEN_UNCONFIGURED' }`.
 *   3. Missing, malformed, or wrong token fails closed with `403 { error: 'FORBIDDEN' }`,
 *      verified via `crypto.timingSafeEqual` safely on any length without throwing `RangeError`
 *      and with zero plaintext token/secret leakage in bodies or headers.
 *   4. `GET /api/v1/gm25/livez` returns `200 { status: 'alive', uptimeSec }` with zero DB/secret deps.
 *   5. `GET /api/v1/gm25/readyz` checks DB, webhook signing secret, and rate-limit salt and
 *      returns `200` ONLY when all three pass; otherwise `503 { status: 'not_ready', checks }`
 *      with zero secret values exposed.
 */

import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  Gm25ObservabilityError,
  handleGm25MetricsRequest,
  resolveRequestCorrelationId,
  type ObservabilityCollector,
} from './gm25Observability';

export const MIN_METRICS_TOKEN_LENGTH = 16;
export const MIN_HEALTH_SECRET_LENGTH = 16;
export const METRICS_TOKEN_UNCONFIGURED_CODE = 'METRICS_TOKEN_UNCONFIGURED' as const;

const CONTROL_CHAR_RE = /[\r\n\0\x00-\x1f\x7f]/;

export interface Gm25HealthAndMetricsEnv {
  NODE_ENV?: string;
  GM25_METRICS_TOKEN?: string;
  GM25_WEBHOOK_SECRET?: string;
  GM25_RATE_LIMIT_SALT?: string;
  DATABASE_URL?: string;
  [key: string]: string | undefined;
}

export interface Gm25MetricsAuthOptions {
  readonly env?: Gm25HealthAndMetricsEnv;
  readonly tokenEnvKey?: string;
  readonly minTokenLength?: number;
  readonly requireTokenInAllModes?: boolean;
}

export type Gm25MetricsAuthDecision =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly status: 403 | 503;
      readonly body: {
        readonly error: 'FORBIDDEN' | typeof METRICS_TOKEN_UNCONFIGURED_CODE;
        readonly message: string;
      };
    };

export interface Gm25LivenessOptions {
  readonly uptimeSecFn?: () => number;
}

export interface Gm25LivezBody {
  readonly status: 'alive';
  readonly uptimeSec: number;
}

export interface Gm25ReadyzChecks {
  readonly db: boolean;
  readonly webhookSecret: boolean;
  readonly rateLimitSalt: boolean;
}

export interface Gm25ReadyzResult {
  readonly status: 200 | 503;
  readonly body: {
    readonly status: 'ready' | 'not_ready';
    readonly checks: Gm25ReadyzChecks;
  };
}

export interface Gm25ReadinessOptions {
  readonly env?: Gm25HealthAndMetricsEnv;
  readonly webhookSecretEnvKey?: string;
  readonly rateLimitSaltEnvKey?: string;
  readonly databaseUrlEnvKey?: string;
  readonly minSecretLength?: number;
  readonly isDbConfigured?: boolean | (() => boolean);
  readonly pingDb?: () => Promise<boolean> | boolean;
  readonly isWebhookSecretConfigured?: boolean | (() => boolean);
  readonly isRateLimitSaltConfigured?: boolean | (() => boolean);
}

function hasMinimumSecretEntropy(secret: string, minLength: number): boolean {
  if (secret.length < minLength || CONTROL_CHAR_RE.test(secret)) {
    return false;
  }
  const uniqueChars = new Set(secret);
  return uniqueChars.size >= 4;
}

function hasConfiguredEnvSecret(
  env: Gm25HealthAndMetricsEnv,
  envKey: string,
  minLength: number
): boolean {
  const raw = env?.[envKey];
  if (typeof raw !== 'string') {
    return false;
  }
  const trimmed = raw.trim();
  return hasMinimumSecretEntropy(trimmed, minLength);
}

/**
 * Resolves the configured `GM25_METRICS_TOKEN` from injected `env` or `process.env`.
 * Returns `null` when missing, whitespace, under minimum length/entropy, or unsafe.
 * NEVER uses a hardcoded fallback secret.
 */
export function resolveMetricsTokenFromEnv(
  env?: Gm25HealthAndMetricsEnv,
  options: { tokenEnvKey?: string; minTokenLength?: number } = {}
): string | null {
  const source = env ?? (process.env as Gm25HealthAndMetricsEnv);
  const key = options.tokenEnvKey ?? 'GM25_METRICS_TOKEN';
  const minLength = options.minTokenLength ?? MIN_METRICS_TOKEN_LENGTH;
  const raw = source?.[key];
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  if (!hasMinimumSecretEntropy(trimmed, minLength)) {
    return null;
  }
  return trimmed;
}

/**
 * Constant-time token verification backed by `crypto.timingSafeEqual`.
 * Handles arbitrary length mismatches safely via fixed-size SHA-256 digests so
 * `RangeError` is never thrown and expected token length is not leaked by early length return.
 */
export function timingSafeVerifyToken(expectedToken: string, candidateToken: string): boolean {
  if (
    typeof expectedToken !== 'string' ||
    typeof candidateToken !== 'string' ||
    expectedToken.length === 0 ||
    candidateToken.length === 0 ||
    CONTROL_CHAR_RE.test(candidateToken)
  ) {
    return false;
  }

  const expectedDigest = crypto.createHash('sha256').update(expectedToken, 'utf8').digest();
  const candidateDigest = crypto.createHash('sha256').update(candidateToken, 'utf8').digest();
  return crypto.timingSafeEqual(expectedDigest, candidateDigest);
}

function readSingleSafeHeader(
  headers: Record<string, string | string[] | undefined>,
  headerName: string
): { found: boolean; valid: boolean; value: string | null } {
  const target = headerName.toLowerCase();
  let matched: string | string[] | undefined;
  let seenCount = 0;

  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) {
      seenCount += 1;
      matched = v;
    }
  }

  if (seenCount === 0 || matched === undefined) {
    return { found: false, valid: true, value: null };
  }
  if (seenCount > 1 || Array.isArray(matched) || typeof matched !== 'string') {
    return { found: true, valid: false, value: null };
  }
  if (CONTROL_CHAR_RE.test(matched)) {
    return { found: true, valid: false, value: null };
  }
  return { found: true, valid: true, value: matched };
}

/**
 * Extracts a candidate operator metrics token from `Authorization: Bearer <token>`
 * or `X-Metrics-Token: <token>`. Returns `null` on missing, ambiguous, or malformed headers.
 */
export function extractCandidateMetricsToken(
  headers: Record<string, string | string[] | undefined>
): string | null {
  const authHeader = readSingleSafeHeader(headers, 'authorization');
  const tokenHeader = readSingleSafeHeader(headers, 'x-metrics-token');

  if (!authHeader.valid || !tokenHeader.valid) {
    return null;
  }

  let bearerCandidate: string | null = null;
  if (authHeader.found && authHeader.value !== null) {
    const match = /^Bearer\s+(\S+)$/i.exec(authHeader.value.trim());
    if (!match) {
      return null;
    }
    bearerCandidate = match[1];
  }

  let customCandidate: string | null = null;
  if (tokenHeader.found && tokenHeader.value !== null) {
    const trimmed = tokenHeader.value.trim();
    if (trimmed.length === 0 || /\s/.test(trimmed)) {
      return null;
    }
    customCandidate = trimmed;
  }

  if (bearerCandidate !== null && customCandidate !== null) {
    return bearerCandidate === customCandidate ? bearerCandidate : null;
  }

  return bearerCandidate ?? customCandidate;
}

/**
 * Pure fail-closed auth evaluator for `GET /api/v1/gm25/metrics`.
 */
export function evaluateGm25MetricsAuth(
  headers: Record<string, string | string[] | undefined>,
  options: Gm25MetricsAuthOptions = {}
): Gm25MetricsAuthDecision {
  const env = options.env ?? (process.env as Gm25HealthAndMetricsEnv);
  const configuredToken = resolveMetricsTokenFromEnv(env, {
    tokenEnvKey: options.tokenEnvKey,
    minTokenLength: options.minTokenLength,
  });

  const isProd = String(env?.NODE_ENV ?? '').trim().toLowerCase() === 'production';
  const requireTokenInAllModes = options.requireTokenInAllModes ?? true;

  if (!configuredToken) {
    if (isProd || requireTokenInAllModes) {
      return {
        ok: false,
        status: 503,
        body: {
          error: METRICS_TOKEN_UNCONFIGURED_CODE,
          message: 'Metrics endpoint disabled: GM25_METRICS_TOKEN is not configured.',
        },
      };
    }
    return {
      ok: false,
      status: 503,
      body: {
        error: METRICS_TOKEN_UNCONFIGURED_CODE,
        message: 'Metrics endpoint disabled: GM25_METRICS_TOKEN is not configured.',
      },
    };
  }

  const candidate = extractCandidateMetricsToken(headers);
  if (!candidate || !timingSafeVerifyToken(configuredToken, candidate)) {
    return {
      ok: false,
      status: 403,
      body: {
        error: 'FORBIDDEN',
        message: 'Access denied.',
      },
    };
  }

  return { ok: true };
}

function writeJsonNoStore(
  res: ServerResponse,
  status: number,
  body: Record<string, unknown>,
  correlationId?: string
): void {
  if (correlationId) {
    res.setHeader('X-Request-Id', correlationId);
  }
  if (!res.headersSent) {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(JSON.stringify(body));
  }
}

/**
 * Auth-guarded `GET /api/v1/gm25/metrics` HTTP handler.
 * Returns `false` if path does not match `/api/v1/gm25/metrics`.
 */
export function handleGuardedGm25MetricsRequest(
  req: Pick<IncomingMessage, 'method' | 'url' | 'headers'>,
  res: ServerResponse,
  collector: ObservabilityCollector,
  options: Gm25MetricsAuthOptions = {}
): boolean {
  const pathname = (req.url ?? '').split('?')[0] ?? '';
  if (pathname !== '/api/v1/gm25/metrics') {
    return false;
  }

  const headers = req.headers ?? {};
  let correlationId: string;
  try {
    correlationId = resolveRequestCorrelationId(headers).correlationId;
  } catch (err) {
    const code = err instanceof Gm25ObservabilityError ? err.code : 'INVALID_CORRELATION_ID';
    writeJsonNoStore(res, 400, {
      error: code,
      message: 'Invalid or unsafe X-Request-Id header.',
    });
    return true;
  }

  const auth = evaluateGm25MetricsAuth(headers, options);
  if (!auth.ok) {
    writeJsonNoStore(res, auth.status, auth.body as unknown as Record<string, unknown>, correlationId);
    return true;
  }

  if ((req.method ?? 'GET').toUpperCase() !== 'GET') {
    writeJsonNoStore(
      res,
      405,
      {
        error: 'METHOD_NOT_ALLOWED',
        message: 'GET required for read-only metrics endpoint.',
      },
      correlationId
    );
    return true;
  }

  return handleGm25MetricsRequest(req, res, collector);
}

/**
 * Pure process liveness payload builder (zero secrets, zero external/DB deps).
 */
export function evaluateGm25Livez(options: Gm25LivenessOptions = {}): Gm25LivezBody {
  const rawUptime = options.uptimeSecFn ? options.uptimeSecFn() : process.uptime();
  const uptimeSec =
    typeof rawUptime === 'number' && Number.isFinite(rawUptime) && rawUptime >= 0
      ? Math.floor(rawUptime * 1000) / 1000
      : 0;

  return Object.freeze({
    status: 'alive',
    uptimeSec,
  });
}

/**
 * Separate `GET /api/v1/gm25/livez` process liveness handler.
 * Returns `false` if path does not match `/api/v1/gm25/livez`.
 */
export function handleGm25LivezRequest(
  req: Pick<IncomingMessage, 'method' | 'url' | 'headers'>,
  res: ServerResponse,
  options: Gm25LivenessOptions = {}
): boolean {
  const pathname = (req.url ?? '').split('?')[0] ?? '';
  if (pathname !== '/api/v1/gm25/livez') {
    return false;
  }

  let correlationId: string;
  try {
    correlationId = resolveRequestCorrelationId(req.headers ?? {}).correlationId;
  } catch (err) {
    const code = err instanceof Gm25ObservabilityError ? err.code : 'INVALID_CORRELATION_ID';
    writeJsonNoStore(res, 400, {
      error: code,
      message: 'Invalid or unsafe X-Request-Id header.',
    });
    return true;
  }

  if ((req.method ?? 'GET').toUpperCase() !== 'GET') {
    writeJsonNoStore(
      res,
      405,
      {
        error: 'METHOD_NOT_ALLOWED',
        message: 'GET required for liveness probe.',
      },
      correlationId
    );
    return true;
  }

  const body = evaluateGm25Livez(options);
  writeJsonNoStore(res, 200, body as unknown as Record<string, unknown>, correlationId);
  return true;
}

function resolveBooleanCheck(
  override: boolean | (() => boolean) | undefined,
  fallbackCheck: () => boolean
): boolean {
  if (typeof override === 'boolean') {
    return override;
  }
  if (typeof override === 'function') {
    try {
      return Boolean(override());
    } catch {
      return false;
    }
  }
  return fallbackCheck();
}

/**
 * Evaluates readiness across DB, webhook signing secret, and rate-limit salt fail-closed.
 * Never leaks secret values, connection strings, or internal exception stacks.
 */
export async function evaluateGm25Readyz(
  options: Gm25ReadinessOptions = {}
): Promise<Gm25ReadyzResult> {
  const env = options.env ?? (process.env as Gm25HealthAndMetricsEnv);
  const minLength = options.minSecretLength ?? MIN_HEALTH_SECRET_LENGTH;
  const dbKey = options.databaseUrlEnvKey ?? 'DATABASE_URL';
  const webhookKey = options.webhookSecretEnvKey ?? 'GM25_WEBHOOK_SECRET';
  const saltKey = options.rateLimitSaltEnvKey ?? 'GM25_RATE_LIMIT_SALT';

  let dbReady = resolveBooleanCheck(options.isDbConfigured, () => {
    const raw = env?.[dbKey];
    return typeof raw === 'string' && raw.trim().length > 0 && !CONTROL_CHAR_RE.test(raw);
  });

  if (options.pingDb) {
    try {
      dbReady = Boolean(await options.pingDb());
    } catch {
      dbReady = false;
    }
  }

  const webhookSecretReady = resolveBooleanCheck(options.isWebhookSecretConfigured, () =>
    hasConfiguredEnvSecret(env, webhookKey, minLength)
  );

  const rateLimitSaltReady = resolveBooleanCheck(options.isRateLimitSaltConfigured, () =>
    hasConfiguredEnvSecret(env, saltKey, minLength)
  );

  const checks: Gm25ReadyzChecks = Object.freeze({
    db: dbReady,
    webhookSecret: webhookSecretReady,
    rateLimitSalt: rateLimitSaltReady,
  });

  const allReady = checks.db && checks.webhookSecret && checks.rateLimitSalt;
  return Object.freeze({
    status: allReady ? 200 : 503,
    body: Object.freeze({
      status: allReady ? 'ready' : 'not_ready',
      checks,
    }),
  });
}

/**
 * Separate `GET /api/v1/gm25/readyz` readiness handler.
 * Returns `false` if path does not match `/api/v1/gm25/readyz`.
 */
export async function handleGm25ReadyzRequest(
  req: Pick<IncomingMessage, 'method' | 'url' | 'headers'>,
  res: ServerResponse,
  options: Gm25ReadinessOptions = {}
): Promise<boolean> {
  const pathname = (req.url ?? '').split('?')[0] ?? '';
  if (pathname !== '/api/v1/gm25/readyz') {
    return false;
  }

  let correlationId: string;
  try {
    correlationId = resolveRequestCorrelationId(req.headers ?? {}).correlationId;
  } catch (err) {
    const code = err instanceof Gm25ObservabilityError ? err.code : 'INVALID_CORRELATION_ID';
    writeJsonNoStore(res, 400, {
      error: code,
      message: 'Invalid or unsafe X-Request-Id header.',
    });
    return true;
  }

  if ((req.method ?? 'GET').toUpperCase() !== 'GET') {
    writeJsonNoStore(
      res,
      405,
      {
        error: 'METHOD_NOT_ALLOWED',
        message: 'GET required for readiness probe.',
      },
      correlationId
    );
    return true;
  }

  const readiness = await evaluateGm25Readyz(options);
  writeJsonNoStore(
    res,
    readiness.status,
    readiness.body as unknown as Record<string, unknown>,
    correlationId
  );
  return true;
}

/**
 * Combined dispatcher for `/api/v1/gm25/livez`, `/api/v1/gm25/readyz`, and guarded `/api/v1/gm25/metrics`.
 */
export async function handleGm25HealthAndMetricsRoutes(
  req: Pick<IncomingMessage, 'method' | 'url' | 'headers'>,
  res: ServerResponse,
  deps: {
    collector: ObservabilityCollector;
    metricsAuth?: Gm25MetricsAuthOptions;
    livez?: Gm25LivenessOptions;
    readyz?: Gm25ReadinessOptions;
  }
): Promise<boolean> {
  if (handleGm25LivezRequest(req, res, deps.livez)) {
    return true;
  }
  if (await handleGm25ReadyzRequest(req, res, deps.readyz)) {
    return true;
  }
  return handleGuardedGm25MetricsRequest(req, res, deps.collector, deps.metricsAuth);
}
