/**
 * AtithiOps V4 — GM25 Zero-Side-Effect Bootstrap Composition Root
 * (Single-Call Runtime Wiring · Fail-Closed Routing · Validated X-Request-Id · PII/Secret Scrubbing · Idempotent Shutdown)
 *
 * Security & Lifecycle Guarantees:
 *   1. ZERO side effects on module import: no auto-listen, no global timers, no reading `process.env` at top level.
 *   2. Explicit dependency injection `{ env, pool, now, logger }` with ZERO hardcoded secrets or fallback tokens.
 *   3. Fail-closed HTTP dispatch:
 *      - `GET /api/v1/gm25/livez`  -> 200 alive (even when completely unconfigured)
 *      - `GET /api/v1/gm25/readyz` -> 200 ONLY when DB pool + webhook secret + rate-limit salt are all configured; else 503
 *      - `GET /api/v1/gm25/metrics` -> 503 METRICS_TOKEN_UNCONFIGURED if unset; 403 FORBIDDEN on bad/missing token; 200 on timing-safe match
 *      - `POST /api/v1/public/demo-requests` & `/support-tickets` -> 503 DB_UNCONFIGURED when pool absent
 *      - `POST /api/v1/webhooks/razorpayx-settlement` -> 503 WEBHOOK_SECRET_UNCONFIGURED when secret absent
 *   4. Validates and propagates `X-Request-Id` across every route; rejects CRLF/injection headers fail-closed (400).
 *   5. Scrubs all logs and error responses through `gm25PiiScrubberMiddleware`, `gm25Observability`, and active env secret redaction.
 *   6. Idempotent `shutdown()` hook safe across repeated and concurrent calls without throwing.
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  MIN_HEALTH_SECRET_LENGTH,
  handleGm25LivezRequest,
  handleGm25ReadyzRequest,
  handleGuardedGm25MetricsRequest,
  type Gm25HealthAndMetricsEnv,
} from './gm25HealthAndMetricsGuard';
import {
  Gm25ObservabilityError,
  createGm25ObservabilityCollector,
  createGm25StructuredLogger,
  resolveRequestCorrelationId,
  sanitizeObservabilityText,
  sanitizeObservabilityValue,
  type Gm25MetricsSnapshot,
  type ObservabilityCollector,
  type ObservabilityCollectorOptions,
  type StructuredLogRecord,
  type StructuredLogger,
} from './gm25Observability';
import { Gm25PgHistoricalUtrAdapter } from './gm25PgHistoricalUtrAdapter';
import {
  Gm25PgRepositoryError,
  createGm25PgRepositories,
  isGm25PgRepositoryError,
  type PgPoolLike,
} from './gm25PgRepositories';
import {
  createGm25PiiScrubberMiddleware,
  scrubGm25Payload,
  scrubGm25Text,
} from './gm25PiiScrubberMiddleware';
import {
  GM25_PUBLIC_DEMO_ROUTE,
  GM25_PUBLIC_SUPPORT_ROUTE,
  createGm25PublicIntakeRoutes,
  type Gm25PublicIntakeRepository,
} from './gm25PublicIntakeRoutes';
import type { Gm25RateLimitGuardOptions } from './gm25RateLimitGuard';
import { resolveWebhookSecretFromEnv } from './gm25WebhookMiddleware';
import {
  GM25_RAZORPAYX_WEBHOOK_ROUTE,
  createGm25WebhookRoutes,
  type Gm25WebhookSettlementRepository,
} from './gm25WebhookRoutes';

export const GM25_BOOTSTRAP_ROUTES = Object.freeze({
  LIVEZ: '/api/v1/gm25/livez',
  READYZ: '/api/v1/gm25/readyz',
  METRICS: '/api/v1/gm25/metrics',
  PUBLIC_DEMO: GM25_PUBLIC_DEMO_ROUTE,
  PUBLIC_SUPPORT: GM25_PUBLIC_SUPPORT_ROUTE,
  WEBHOOK_RAZORPAYX: GM25_RAZORPAYX_WEBHOOK_ROUTE,
} as const);

export const DEFAULT_GM25_SERVICE_NAME = 'atithiops-gm25' as const;
export const SERVICE_SHUTTING_DOWN_CODE = 'SERVICE_SHUTTING_DOWN' as const;

const CONTROL_CHAR_RE = /[\r\n\0\x00-\x1f\x7f]/;

export interface Gm25BootstrapEnv extends Gm25HealthAndMetricsEnv {
  RAZORPAYX_WEBHOOK_SECRET?: string;
}

export interface Gm25BootstrapPoolLike extends PgPoolLike {
  end?: () => Promise<void> | void;
}

export interface Gm25OptionalEpfoEsicAdapter {
  handleRequest?: (req: IncomingMessage, res: ServerResponse) => Promise<boolean> | boolean;
  shutdown?: () => Promise<void> | void;
}

export type Gm25BootstrapLoggerSink = (jsonLine: string, record: StructuredLogRecord) => void;

export interface Gm25BootstrapDeps {
  readonly env?: Gm25BootstrapEnv;
  readonly pool?: Gm25BootstrapPoolLike | null;
  readonly now?: () => number;
  readonly nowMs?: () => number;
  readonly logger?: StructuredLogger | Gm25BootstrapLoggerSink;
  readonly service?: string;
  readonly tenantId?: string;
  readonly setTenantRlsContext?: boolean;
  readonly uptimeSecFn?: () => number;
  readonly pingDb?: () => Promise<boolean> | boolean;
  readonly minTokenLength?: number;
  readonly minSecretLength?: number;
  readonly requireMetricsTokenInAllModes?: boolean;
  readonly requireWebhookRepository?: boolean;
  readonly maxSkewMs?: number;
  readonly signatureHeaderName?: string;
  readonly verifyCsrfToken?: (token: string, req: IncomingMessage) => boolean;
  readonly rateLimitOptions?: Omit<Gm25RateLimitGuardOptions, 'env' | 'nowMs'>;
  readonly collectorOptions?: Omit<ObservabilityCollectorOptions, 'service' | 'logger' | 'nowMs'>;
  readonly closePoolOnShutdown?: boolean;
  readonly onShutdown?: () => Promise<void> | void;
  readonly onAuditLog?: (scrubbedSnapshot: Record<string, unknown>) => void;
  readonly epfoEsicAdapter?: Gm25OptionalEpfoEsicAdapter | null;
  readonly generateId?: (prefix: string) => string;
}

export interface Gm25Runtime {
  readonly service: string;
  readonly routes: typeof GM25_BOOTSTRAP_ROUTES;
  readonly logger: StructuredLogger;
  readonly collector: ObservabilityCollector;
  readonly scrubber: ReturnType<typeof createGm25PiiScrubberMiddleware>;
  readonly repositories: ReturnType<typeof createGm25PgRepositories> & {
    readonly historicalUtr: Gm25PgHistoricalUtrAdapter;
  };
  readonly epfoEsicAdapter: Gm25OptionalEpfoEsicAdapter | null;
  readonly capabilities: Readonly<{
    readonly dbConfigured: boolean;
    readonly webhookSecretConfigured: boolean;
    readonly rateLimitSaltConfigured: boolean;
    readonly metricsTokenConfigured: boolean;
    readonly epfoEsicAdapterAttached: boolean;
    readonly expressMountSupported: true;
  }>;
  handleRequest(
    req: IncomingMessage & { rawBody?: string | Buffer; body?: unknown },
    res: ServerResponse
  ): Promise<boolean>;
  createHttpHandler(): (
    req: IncomingMessage & { rawBody?: string | Buffer; body?: unknown },
    res: ServerResponse
  ) => Promise<void>;
  toExpressMiddleware(): (
    req: IncomingMessage & { rawBody?: string | Buffer; body?: unknown },
    res: ServerResponse,
    next: (err?: unknown) => void
  ) => void;
  getMetricsSnapshot(): Gm25MetricsSnapshot;
  isShutDown(): boolean;
  shutdown(): Promise<void>;
}

function normalizePathname(url: string | undefined): string {
  if (!url) return '/';
  const qIdx = url.indexOf('?');
  return qIdx >= 0 ? url.slice(0, qIdx) : url;
}

function collectActiveRuntimeSecrets(env: Gm25BootstrapEnv): string[] {
  const candidates = new Set<string>();
  const sensitiveEnvKeys = [
    'GM25_METRICS_TOKEN',
    'GM25_WEBHOOK_SECRET',
    'RAZORPAYX_WEBHOOK_SECRET',
    'GM25_RATE_LIMIT_SALT',
    'DATABASE_URL',
  ];

  for (const key of sensitiveEnvKeys) {
    const val = env[key];
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (trimmed.length >= 6) {
        candidates.add(trimmed);
      }
    }
  }

  // Sort longest-first so compound connection strings/secrets redact completely before substrings
  return Array.from(candidates).sort((a, b) => b.length - a.length);
}

function redactConfiguredSecretsText(input: string, activeSecrets: readonly string[]): string {
  let scrubbed = sanitizeObservabilityText(scrubGm25Text(input));
  for (const secret of activeSecrets) {
    if (scrubbed.includes(secret)) {
      scrubbed = scrubbed.split(secret).join('[REDACTED_SECRET]');
    }
  }
  return scrubbed;
}

function scrubRuntimeValue<T>(
  value: T,
  activeSecrets: readonly string[],
  seen: WeakSet<object> = new WeakSet()
): T {
  const firstPass = sanitizeObservabilityValue(scrubGm25Payload(value));
  if (activeSecrets.length === 0) {
    return firstPass;
  }

  const walk = (node: unknown): unknown => {
    if (typeof node === 'string') {
      return redactConfiguredSecretsText(node, activeSecrets);
    }
    if (node === null || node === undefined || typeof node !== 'object') {
      return node;
    }
    if (node instanceof Date || node instanceof RegExp) {
      return node;
    }
    if (seen.has(node)) {
      return '[Circular]';
    }
    seen.add(node);

    if (Array.isArray(node)) {
      return node.map((item) => walk(item));
    }

    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      out[k] = walk(v);
    }
    return out;
  };

  return walk(firstPass) as T;
}

function scrubThrownError(err: unknown, activeSecrets: readonly string[]): Error {
  if (isGm25PgRepositoryError(err)) {
    const cleanMsg = redactConfiguredSecretsText(err.message, activeSecrets);
    return new Gm25PgRepositoryError(err.status, err.code, cleanMsg);
  }
  if (err instanceof Error) {
    const cleanMsg = redactConfiguredSecretsText(err.message, activeSecrets);
    const sanitized = new Error(cleanMsg || 'Request processing failed.');
    sanitized.name = err.name || 'Error';
    return sanitized;
  }
  const cleanMsg = redactConfiguredSecretsText(String(err ?? 'Unknown error'), activeSecrets);
  return new Error(cleanMsg || 'Request processing failed.');
}

function hasSufficientSecret(value: unknown, minLength: number): boolean {
  if (typeof value !== 'string') {
    return false;
  }
  const trimmed = value.trim();
  if (trimmed.length < minLength || CONTROL_CHAR_RE.test(trimmed)) {
    return false;
  }
  return new Set(trimmed).size >= 4;
}

function hasConfiguredWebhookSecret(env: Gm25BootstrapEnv, minLength: number): boolean {
  const rzpx = resolveWebhookSecretFromEnv(env, 'RAZORPAYX_WEBHOOK_SECRET');
  const gm25 = resolveWebhookSecretFromEnv(env, 'GM25_WEBHOOK_SECRET');
  return hasSufficientSecret(rzpx, minLength) || hasSufficientSecret(gm25, minLength);
}

function writeJsonNoStore(
  res: ServerResponse,
  status: number,
  body: Record<string, unknown>,
  correlationId?: string
): void {
  if (correlationId && typeof (res as { setHeader?: unknown }).setHeader === 'function') {
    res.setHeader('X-Request-Id', correlationId);
  }
  if (!res.headersSent) {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...(correlationId ? { 'X-Request-Id': correlationId } : {}),
    });
    res.end(JSON.stringify(body));
  }
}

/**
 * Wraps `ServerResponse` cleanly so every route guarantees `X-Request-Id` header propagation
 * (even on minimal test mock responses without `setHeader`) and captures the emitted HTTP status code.
 */
function instrumentResponseForCorrelation(
  res: ServerResponse,
  correlationId: string
): { instrumentedRes: ServerResponse; getStatusCode: () => number } {
  let capturedStatus = 200;

  if (typeof (res as { setHeader?: unknown }).setHeader === 'function') {
    res.setHeader('X-Request-Id', correlationId);
  }

  const originalWriteHead = res.writeHead.bind(res) as (
    statusCode: number,
    statusMessageOrHeaders?: string | Record<string, string | string[] | number>,
    headers?: Record<string, string | string[] | number>
  ) => ServerResponse;

  const instrumentedRes = new Proxy(res, {
    get(target, prop, receiver) {
      if (prop === 'writeHead') {
        return (
          statusCode: number,
          statusMessageOrHeaders?: string | Record<string, string | string[] | number>,
          maybeHeaders?: Record<string, string | string[] | number>
        ) => {
          capturedStatus = statusCode;
          if (typeof statusMessageOrHeaders === 'string') {
            const mergedHeaders = {
              'X-Request-Id': correlationId,
              ...(maybeHeaders ?? {}),
            };
            return originalWriteHead(statusCode, statusMessageOrHeaders, mergedHeaders);
          }
          const mergedHeaders = {
            'X-Request-Id': correlationId,
            ...(statusMessageOrHeaders ?? {}),
          };
          return originalWriteHead(statusCode, mergedHeaders);
        };
      }
      const val = Reflect.get(target, prop, receiver);
      return typeof val === 'function' ? val.bind(target) : val;
    },
  });

  return {
    instrumentedRes,
    getStatusCode: () => capturedStatus,
  };
}

function createScrubbedLoggerAdapter(
  provided: Gm25BootstrapDeps['logger'],
  service: string,
  nowFn: () => number,
  activeSecrets: readonly string[]
): StructuredLogger {
  if (typeof provided === 'function' || provided === undefined) {
    const rawSink = provided ?? (() => {});
    return createGm25StructuredLogger({
      service,
      nowMs: nowFn,
      sink: (jsonLine, record) => {
        const cleanRecord = scrubRuntimeValue(record, activeSecrets);
        const cleanJson = JSON.stringify(cleanRecord);
        rawSink(cleanJson, cleanRecord);
      },
    });
  }

  const wrapLogger = (inner: StructuredLogger): StructuredLogger => ({
    correlationId: inner.correlationId,
    log(level, event, message, fields, err) {
      const cleanMessage = redactConfiguredSecretsText(String(message ?? ''), activeSecrets);
      const cleanFields =
        fields !== undefined ? scrubRuntimeValue(fields, activeSecrets) : undefined;
      const cleanErr = err !== undefined ? scrubRuntimeValue(err, activeSecrets) : undefined;
      return inner.log(level, event, cleanMessage, cleanFields, cleanErr);
    },
    debug(event, message, fields) {
      return this.log('debug', event, message, fields);
    },
    info(event, message, fields) {
      return this.log('info', event, message, fields);
    },
    warn(event, message, fields, err) {
      return this.log('warn', event, message, fields, err);
    },
    error(event, message, err, fields) {
      return this.log('error', event, message, fields, err);
    },
    withCorrelation(correlationId: string) {
      return wrapLogger(inner.withCorrelation(correlationId));
    },
    forRequestHeaders(headers) {
      return wrapLogger(inner.forRequestHeaders(headers));
    },
  });

  return wrapLogger(provided);
}

/**
 * Single-call zero-side-effect composition root wiring all shipped GM25 backend modules.
 */
export function createGm25Runtime(deps: Gm25BootstrapDeps = {}): Gm25Runtime {
  // Read process.env ONLY at runtime creation when caller omits explicit `deps.env`
  const env: Gm25BootstrapEnv =
    deps.env !== undefined ? { ...deps.env } : { ...(process.env as Gm25BootstrapEnv) };

  const service = deps.service ?? DEFAULT_GM25_SERVICE_NAME;
  const nowFn = deps.now ?? deps.nowMs ?? (() => Date.now());
  const pool = deps.pool ?? null;
  const poolConfigured = Boolean(pool && typeof pool.query === 'function');
  const minSecretLength = deps.minSecretLength ?? MIN_HEALTH_SECRET_LENGTH;
  const minTokenLength = deps.minTokenLength ?? MIN_HEALTH_SECRET_LENGTH;
  const activeSecrets = collectActiveRuntimeSecrets(env);

  const logger = createScrubbedLoggerAdapter(deps.logger, service, nowFn, activeSecrets);

  const collector = createGm25ObservabilityCollector({
    ...deps.collectorOptions,
    service,
    logger,
    nowMs: nowFn,
  });

  const emitAudit = (snapshot: Record<string, unknown>) => {
    const cleanSnapshot = scrubRuntimeValue(snapshot, activeSecrets);
    logger.info('GM25_AUDIT_EVENT', 'GM25 scrubbed route audit snapshot.', cleanSnapshot);
    deps.onAuditLog?.(cleanSnapshot);
  };

  const scrubber = createGm25PiiScrubberMiddleware({
    onAuditLog: emitAudit,
  });

  const pgRepos = createGm25PgRepositories(pool, {
    tenantId: deps.tenantId,
    setTenantRlsContext: deps.setTenantRlsContext,
    nowMs: nowFn,
    generateId: deps.generateId,
  });

  const historicalUtr = new Gm25PgHistoricalUtrAdapter(pool, {
    bindTenantRlsOnWrite: deps.setTenantRlsContext ?? false,
  });

  // Wrap repositories so any raw driver errors containing PII/credentials are scrubbed fail-closed
  const guardedPublicRepo: Gm25PublicIntakeRepository | null = poolConfigured
    ? {
        async saveDemoRequest(input, projection) {
          try {
            return await pgRepos.publicIntake.saveDemoRequest(input, projection);
          } catch (err) {
            throw scrubThrownError(err, activeSecrets);
          }
        },
        async saveSupportTicket(input, projection) {
          try {
            return await pgRepos.publicIntake.saveSupportTicket(input, projection);
          } catch (err) {
            throw scrubThrownError(err, activeSecrets);
          }
        },
      }
    : null;

  const guardedWebhookRepo: Gm25WebhookSettlementRepository | null = poolConfigured
    ? {
        async recordSettlementWebhook(entry) {
          try {
            return await pgRepos.webhookSettlement.recordSettlementWebhook(entry);
          } catch (err) {
            throw scrubThrownError(err, activeSecrets);
          }
        },
      }
    : null;

  const publicIntakeRoutes = createGm25PublicIntakeRoutes({
    repository: guardedPublicRepo,
    bucketSalt: typeof env.GM25_RATE_LIMIT_SALT === 'string' ? env.GM25_RATE_LIMIT_SALT : undefined,
    nowMs: nowFn,
    verifyCsrfToken: deps.verifyCsrfToken,
    rateLimitOptions: {
      ...deps.rateLimitOptions,
      env,
    },
    onAuditLog: emitAudit,
  });

  const webhookRoutes = createGm25WebhookRoutes({
    env,
    repository: guardedWebhookRepo,
    requireRepository: deps.requireWebhookRepository ?? true,
    maxSkewMs: deps.maxSkewMs,
    signatureHeaderName: deps.signatureHeaderName,
    nowMs: nowFn,
    onAuditLog: emitAudit,
  });

  const epfoEsicAdapter = deps.epfoEsicAdapter ?? null;

  let shutDown = false;
  let shutdownPromise: Promise<void> | null = null;

  const isWebhookSecretReady = () => hasConfiguredWebhookSecret(env, minSecretLength);
  const isRateLimitSaltReady = () => hasSufficientSecret(env.GM25_RATE_LIMIT_SALT, minSecretLength);
  const isMetricsTokenReady = () => hasSufficientSecret(env.GM25_METRICS_TOKEN, minTokenLength);

  async function handleRequest(
    req: IncomingMessage & { rawBody?: string | Buffer; body?: unknown },
    res: ServerResponse
  ): Promise<boolean> {
    const startMs = nowFn();
    const pathname = normalizePathname(req.url);

    // 1. Validate or CSPRNG-generate X-Request-Id fail-closed BEFORE any route runs
    let correlationId: string;
    try {
      correlationId = resolveRequestCorrelationId(req.headers ?? {}).correlationId;
    } catch (err) {
      const code = err instanceof Gm25ObservabilityError ? err.code : 'INVALID_CORRELATION_ID';
      logger.warn('GM25_CORRELATION_ID_REJECTED', 'Rejected invalid or unsafe X-Request-Id.', {
        pathname,
        code,
      });
      writeJsonNoStore(res, 400, {
        error: code,
        message: 'Invalid or unsafe X-Request-Id header.',
      });
      const elapsedMs = Math.max(0, nowFn() - startMs);
      collector.recordObservation({
        route: pathname,
        statusCode: 400,
        latencyMs: elapsedMs,
      });
      return true;
    }

    const reqLogger = logger.withCorrelation(correlationId);
    const { instrumentedRes, getStatusCode } = instrumentResponseForCorrelation(res, correlationId);
    let handled = false;

    try {
      if (
        handleGm25LivezRequest(req, instrumentedRes, {
          uptimeSecFn: deps.uptimeSecFn,
        })
      ) {
        handled = true;
      } else if (
        await handleGm25ReadyzRequest(req, instrumentedRes, {
          env,
          minSecretLength,
          isDbConfigured: () => !shutDown && poolConfigured,
          pingDb: !shutDown && poolConfigured ? deps.pingDb : undefined,
          isWebhookSecretConfigured: isWebhookSecretReady,
          isRateLimitSaltConfigured: isRateLimitSaltReady,
        })
      ) {
        handled = true;
      } else if (
        handleGuardedGm25MetricsRequest(req, instrumentedRes, collector, {
          env,
          minTokenLength,
          requireTokenInAllModes: deps.requireMetricsTokenInAllModes ?? true,
        })
      ) {
        handled = true;
      } else if (
        pathname === GM25_PUBLIC_DEMO_ROUTE ||
        pathname === GM25_PUBLIC_SUPPORT_ROUTE ||
        pathname === GM25_RAZORPAYX_WEBHOOK_ROUTE
      ) {
        if (shutDown) {
          reqLogger.warn('GM25_REQUEST_REJECTED_SHUTDOWN', 'Rejected request while runtime shutting down.', {
            pathname,
          });
          writeJsonNoStore(
            instrumentedRes,
            503,
            {
              error: SERVICE_SHUTTING_DOWN_CODE,
              message: 'Service is shutting down; request rejected fail-closed.',
            },
            correlationId
          );
          handled = true;
        } else if (await publicIntakeRoutes.handleRequest(req, instrumentedRes)) {
          handled = true;
        } else if (await webhookRoutes.handleRequest(req, instrumentedRes)) {
          handled = true;
        }
      } else if (
        epfoEsicAdapter?.handleRequest &&
        (await epfoEsicAdapter.handleRequest(req, instrumentedRes))
      ) {
        handled = true;
      }
    } catch (err) {
      handled = true;
      const scrubbedErr = scrubRuntimeValue(err, activeSecrets);
      const safeErr = scrubThrownError(err, activeSecrets);
      reqLogger.error(
        'GM25_BOOTSTRAP_UNHANDLED_ERROR',
        'Unhandled exception while dispatching GM25 route.',
        scrubbedErr,
        { pathname }
      );
      if (!instrumentedRes.headersSent) {
        writeJsonNoStore(
          instrumentedRes,
          500,
          {
            error: 'INTERNAL_SERVER_ERROR',
            message: safeErr.message,
          },
          correlationId
        );
      }
    }

    if (handled) {
      const elapsedMs = Math.max(0, nowFn() - startMs);
      const statusCode = getStatusCode();
      collector.recordObservation({
        route: pathname,
        statusCode: statusCode >= 100 && statusCode <= 599 ? statusCode : 500,
        latencyMs: elapsedMs,
        correlationId,
      });
    }

    return handled;
  }

  function createHttpHandler() {
    return async function gm25HttpHandler(
      req: IncomingMessage & { rawBody?: string | Buffer; body?: unknown },
      res: ServerResponse
    ): Promise<void> {
      const handled = await handleRequest(req, res);
      if (!handled) {
        let correlationId: string | undefined;
        try {
          correlationId = resolveRequestCorrelationId(req.headers ?? {}).correlationId;
        } catch {
          correlationId = undefined;
        }
        writeJsonNoStore(
          res,
          404,
          {
            error: 'NOT_FOUND',
            message: 'Requested GM25 endpoint was not found.',
          },
          correlationId
        );
      }
    };
  }

  function toExpressMiddleware() {
    return function gm25ExpressMiddleware(
      req: IncomingMessage & { rawBody?: string | Buffer; body?: unknown },
      res: ServerResponse,
      next: (err?: unknown) => void
    ): void {
      void handleRequest(req, res)
        .then((handled) => {
          if (!handled) {
            next();
          }
        })
        .catch((err) => {
          next(scrubThrownError(err, activeSecrets));
        });
    };
  }

  function shutdown(): Promise<void> {
    if (shutdownPromise) {
      return shutdownPromise;
    }

    shutDown = true;
    shutdownPromise = (async () => {
      logger.info('GM25_RUNTIME_SHUTDOWN', 'GM25 runtime shutting down cleanly.');

      if (epfoEsicAdapter?.shutdown) {
        try {
          await Promise.resolve(epfoEsicAdapter.shutdown());
        } catch (err) {
          logger.warn(
            'GM25_EPFO_SHUTDOWN_ERROR',
            'Error closing optional EPFO/ESIC adapter during shutdown.',
            undefined,
            scrubRuntimeValue(err, activeSecrets)
          );
        }
      }

      if (deps.onShutdown) {
        try {
          await Promise.resolve(deps.onShutdown());
        } catch (err) {
          logger.warn(
            'GM25_ON_SHUTDOWN_ERROR',
            'Error executing onShutdown hook.',
            undefined,
            scrubRuntimeValue(err, activeSecrets)
          );
        }
      }

      if ((deps.closePoolOnShutdown ?? true) && pool && typeof pool.end === 'function') {
        try {
          await Promise.resolve(pool.end());
        } catch (err) {
          logger.warn(
            'GM25_POOL_END_ERROR',
            'Error closing PostgreSQL pool during shutdown.',
            undefined,
            scrubRuntimeValue(err, activeSecrets)
          );
        }
      }
    })();

    return shutdownPromise;
  }

  return Object.freeze({
    service,
    routes: GM25_BOOTSTRAP_ROUTES,
    logger,
    collector,
    scrubber,
    repositories: Object.freeze({
      ...pgRepos,
      historicalUtr,
    }),
    epfoEsicAdapter,
    capabilities: Object.freeze({
      dbConfigured: poolConfigured,
      webhookSecretConfigured: isWebhookSecretReady(),
      rateLimitSaltConfigured: isRateLimitSaltReady(),
      metricsTokenConfigured: isMetricsTokenReady(),
      epfoEsicAdapterAttached: Boolean(epfoEsicAdapter),
      expressMountSupported: true as const,
    }),
    handleRequest,
    createHttpHandler,
    toExpressMiddleware,
    getMetricsSnapshot: () => collector.buildMetricsSnapshot(),
    isShutDown: () => shutDown,
    shutdown,
  });
}
