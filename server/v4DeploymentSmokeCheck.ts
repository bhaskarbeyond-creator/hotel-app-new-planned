/**
 * AtithiOps V4 — Zero-Dependency Post-Deploy HTTP Smoke & Pre-Cutover Verifier
 *
 * Pre-DNS / Load-Balancer cutover gate verifying a deployed AtithiOps instance
 * fails closed across all mandatory runtime safety invariants:
 *   1. `GET /api/health`              -> HTTP `200`, `status === 'ok'`, exact
 *      `paymentMode === 'UNCONFIGURED'` (default cutover safety lock), optional
 *      `databaseConnected === true`, and zero leaked secrets.
 *   2. `GET /api/v1/public/catalog`   -> HTTP `200`, valid non-empty JSON catalog,
 *      zero error/stack/SQL leakage.
 *   3. `GET <unauthProbePath>`        -> HTTP `401` fail-closed (`UNAUTHENTICATED`),
 *      never `200`/`500`, zero SQL/stack/PII disclosures.
 *   4. Security Headers on EVERY probe:
 *        - `X-Content-Type-Options: nosniff`
 *        - `X-Frame-Options: DENY`
 *        - Absence of `X-Powered-By`
 *        - Optional HSTS enforcement when `requireHsts: true`
 *   5. Latency Budget (`<= 250ms` default per probe; fail-closed on timeout/breach).
 *
 * Pure zero external runtime dependencies (zero `import` / `require`).
 */

export const DEFAULT_MAX_SMOKE_LATENCY_MS = 250 as const;
export const DEFAULT_REQUEST_TIMEOUT_MS = 3000 as const;
export const DEFAULT_HEALTH_PATH = '/api/health' as const;
export const DEFAULT_PUBLIC_CATALOG_PATH = '/api/v1/public/catalog' as const;
export const DEFAULT_UNAUTH_PROBE_PATH = '/api/v1/pending/worker/earnings/status' as const;

export type SmokeFailureCode =
  | 'INVALID_CONFIG'
  | 'NETWORK_OR_TIMEOUT_ERROR'
  | 'UNEXPECTED_HTTP_STATUS'
  | 'INVALID_JSON_BODY'
  | 'HEALTH_NOT_OK'
  | 'DB_NOT_CONNECTED'
  | 'UNSAFE_PAYMENT_PROVIDER_MODE'
  | 'PUBLIC_CATALOG_INVALID'
  | 'UNAUTH_PROBE_NOT_FAIL_CLOSED'
  | 'MISSING_SECURITY_HEADER'
  | 'FORBIDDEN_POWERED_BY_HEADER'
  | 'LATENCY_BUDGET_EXCEEDED'
  | 'LEAKED_INTERNAL_DETAILS';

export interface SmokeFailure {
  probeId: 'config' | 'health' | 'public_catalog' | 'unauth_fail_closed' | 'env_safety';
  code: SmokeFailureCode;
  message: string;
}

export interface HeaderMapLike {
  get(name: string): string | null;
}

export interface FetchResponseLike {
  status: number;
  headers: HeaderMapLike | Record<string, string | undefined>;
  text(): Promise<string>;
}

export type SmokeFetchFn = (
  input: string,
  init?: { method?: string; headers?: Record<string, string>; signal?: AbortSignal }
) => Promise<FetchResponseLike>;

export interface DeploymentSmokeOptions {
  baseUrl: string;
  maxLatencyMs?: number;
  requestTimeoutMs?: number;
  healthPath?: string;
  catalogPath?: string;
  unauthProbePath?: string;
  expectedPaymentMode?: string;
  allowLivePaymentMode?: boolean;
  requireDatabaseConnected?: boolean;
  requireHsts?: boolean;
  runtimeEnv?: Record<string, string | undefined>;
  fetchFn?: SmokeFetchFn;
  nowMs?: () => number;
}

export interface ProbeExecutionSummary {
  probeId: 'health' | 'public_catalog' | 'unauth_fail_closed';
  path: string;
  statusCode: number | null;
  latencyMs: number;
  passed: boolean;
  failures: SmokeFailure[];
}

export interface DeploymentSmokeReport {
  cutoverApproved: boolean;
  status: 'GO' | 'NO_GO';
  baseUrl: string;
  maxLatencyMs: number;
  expectedPaymentMode: string;
  probes: ProbeExecutionSummary[];
  blockingFailures: SmokeFailure[];
  summary: string;
}

const SECRET_OR_INTERNAL_LEAK_RE = new RegExp(
  `(?:\\b(?:${'sk_'}${'live_'}|${'rzp_'}${'live_'}|${'whsec_'}|${'ghp_'}|${'AK'}${'IA'})[A-Za-z0-9_-]{4,}|-----BEGIN\\s+[A-Z ]*PRIVATE KEY-----|at\\s+\\S+\\s+\\([^)]*\\.(?:ts|js):\\d+:\\d+\\)|\\bSELECT\\s+.+\\s+FROM\\b|\\bSyntaxError:|\\bTypeError:|\\bPGPASSWORD\\b)`,
  'i'
);

function getHeaderValue(
  headers: HeaderMapLike | Record<string, string | undefined>,
  name: string
): string | null {
  if (typeof (headers as HeaderMapLike).get === 'function') {
    const val = (headers as HeaderMapLike).get(name);
    return val === null || val === undefined ? null : String(val);
  }
  const target = name.toLowerCase();
  const record = headers as Record<string, string | undefined>;
  for (const key of Object.keys(record)) {
    if (key.toLowerCase() === target) {
      const val = record[key];
      return val === undefined ? null : String(val);
    }
  }
  return null;
}

/**
 * Verifies mandatory security headers (`nosniff`, `X-Frame-Options: DENY`,
 * zero `X-Powered-By`, and optional HSTS).
 */
export function inspectSecurityHeaders(
  headers: HeaderMapLike | Record<string, string | undefined>,
  probeId: 'health' | 'public_catalog' | 'unauth_fail_closed',
  requireHsts = false
): SmokeFailure[] {
  const failures: SmokeFailure[] = [];

  const nosniff = getHeaderValue(headers, 'x-content-type-options');
  if (!nosniff || nosniff.trim().toLowerCase() !== 'nosniff') {
    failures.push({
      probeId,
      code: 'MISSING_SECURITY_HEADER',
      message: `Expected X-Content-Type-Options: nosniff, received "${nosniff ?? 'missing'}"`,
    });
  }

  const xfo = getHeaderValue(headers, 'x-frame-options');
  if (!xfo || xfo.trim().toUpperCase() !== 'DENY') {
    failures.push({
      probeId,
      code: 'MISSING_SECURITY_HEADER',
      message: `Expected X-Frame-Options: DENY, received "${xfo ?? 'missing'}"`,
    });
  }

  const poweredBy = getHeaderValue(headers, 'x-powered-by');
  if (poweredBy !== null && poweredBy.trim().length > 0) {
    failures.push({
      probeId,
      code: 'FORBIDDEN_POWERED_BY_HEADER',
      message: `X-Powered-By header must be absent, received "${poweredBy}"`,
    });
  }

  if (requireHsts) {
    const hsts = getHeaderValue(headers, 'strict-transport-security');
    if (!hsts || !/max-age=\d+/i.test(hsts)) {
      failures.push({
        probeId,
        code: 'MISSING_SECURITY_HEADER',
        message: 'Strict-Transport-Security header missing valid max-age directive',
      });
    }
  }

  return failures;
}

/**
 * Validates optional cutover environment flags before flipping production DNS.
 */
export function inspectCutoverSafetyEnv(
  env: Record<string, string | undefined>,
  options: { expectedPaymentMode?: string; allowLivePaymentMode?: boolean } = {}
): SmokeFailure[] {
  const failures: SmokeFailure[] = [];
  const expectedProvider = (options.expectedPaymentMode ?? 'UNCONFIGURED').trim().toUpperCase();
  const actualProvider = (env.PAYMENT_PROVIDER ?? '').trim().toUpperCase();

  if (!actualProvider) {
    failures.push({
      probeId: 'env_safety',
      code: 'UNSAFE_PAYMENT_PROVIDER_MODE',
      message: 'PAYMENT_PROVIDER must be explicitly set (expected UNCONFIGURED before vendor sign-off)',
    });
  } else if (!options.allowLivePaymentMode && actualProvider !== 'UNCONFIGURED') {
    failures.push({
      probeId: 'env_safety',
      code: 'UNSAFE_PAYMENT_PROVIDER_MODE',
      message: `PAYMENT_PROVIDER="${actualProvider}" blocked; expected UNCONFIGURED until vendor & CA cutover approval`,
    });
  } else if (actualProvider !== expectedProvider) {
    failures.push({
      probeId: 'env_safety',
      code: 'UNSAFE_PAYMENT_PROVIDER_MODE',
      message: `PAYMENT_PROVIDER="${actualProvider}" does not match expected "${expectedProvider}"`,
    });
  }

  if (env.MAINTENANCE_MODE === 'true') {
    failures.push({
      probeId: 'env_safety',
      code: 'INVALID_CONFIG',
      message: 'MAINTENANCE_MODE=true cannot be active during public cutover',
    });
  }

  if (env.REQUIRE_DURABLE_WEBHOOK_STORE !== undefined && env.REQUIRE_DURABLE_WEBHOOK_STORE !== 'true') {
    failures.push({
      probeId: 'env_safety',
      code: 'INVALID_CONFIG',
      message: 'REQUIRE_DURABLE_WEBHOOK_STORE must be "true" in production cutover',
    });
  }

  return failures;
}

function parseJsonSafe(rawText: string): { ok: true; data: unknown } | { ok: false } {
  try {
    return { ok: true, data: JSON.parse(rawText) };
  } catch {
    return { ok: false };
  }
}

function normalizeBaseUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!/^https?:\/\/[A-Za-z0-9.-]+(?::\d+)?(?:\/.*)?$/.test(trimmed)) {
    return null;
  }
  return trimmed.replace(/\/+$/, '');
}

async function executeTimedProbe(
  fetchFn: SmokeFetchFn,
  fullUrl: string,
  timeoutMs: number,
  nowMs: () => number
): Promise<{
  statusCode: number | null;
  headers: HeaderMapLike | Record<string, string | undefined> | null;
  bodyText: string;
  latencyMs: number;
  errorMessage?: string;
}> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const start = nowMs();

  try {
    const resp = await fetchFn(fullUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    const bodyText = await resp.text();
    const latencyMs = Math.max(0, Math.round((nowMs() - start) * 100) / 100);
    return {
      statusCode: resp.status,
      headers: resp.headers,
      bodyText,
      latencyMs,
    };
  } catch (err) {
    const latencyMs = Math.max(0, Math.round((nowMs() - start) * 100) / 100);
    return {
      statusCode: null,
      headers: null,
      bodyText: '',
      latencyMs,
      errorMessage: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Runs post-deploy HTTP smoke verification across `/api/health`, `/api/v1/public/catalog`,
 * and unauthenticated `401` fail-closed guards with security header & latency enforcement.
 */
export async function runDeploymentSmokeCheck(
  options: DeploymentSmokeOptions
): Promise<DeploymentSmokeReport> {
  const maxLatencyMs = options.maxLatencyMs ?? DEFAULT_MAX_SMOKE_LATENCY_MS;
  const requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  const expectedPaymentMode = (options.expectedPaymentMode ?? 'UNCONFIGURED').trim().toUpperCase();
  const healthPath = options.healthPath ?? DEFAULT_HEALTH_PATH;
  const catalogPath = options.catalogPath ?? DEFAULT_PUBLIC_CATALOG_PATH;
  const unauthProbePath = options.unauthProbePath ?? DEFAULT_UNAUTH_PROBE_PATH;
  const baseUrl = normalizeBaseUrl(options.baseUrl);
  const fetchFn: SmokeFetchFn | undefined =
    options.fetchFn ?? (typeof globalThis.fetch === 'function' ? (globalThis.fetch as SmokeFetchFn) : undefined);
  const nowMs = options.nowMs ?? (() => performance.now());

  const blockingFailures: SmokeFailure[] = [];

  if (!baseUrl) {
    blockingFailures.push({
      probeId: 'config',
      code: 'INVALID_CONFIG',
      message: `Invalid baseUrl "${options.baseUrl}" — expected http(s)://host[:port]`,
    });
  }
  if (!Number.isFinite(maxLatencyMs) || maxLatencyMs <= 0 || maxLatencyMs > 5000) {
    blockingFailures.push({
      probeId: 'config',
      code: 'INVALID_CONFIG',
      message: 'maxLatencyMs must be within 1..5000 ms',
    });
  }
  if (!fetchFn) {
    blockingFailures.push({
      probeId: 'config',
      code: 'INVALID_CONFIG',
      message: 'No fetch implementation available for smoke probes',
    });
  }

  if (options.runtimeEnv) {
    blockingFailures.push(
      ...inspectCutoverSafetyEnv(options.runtimeEnv, {
        expectedPaymentMode,
        allowLivePaymentMode: options.allowLivePaymentMode,
      })
    );
  }

  if (blockingFailures.length > 0 && (!baseUrl || !fetchFn)) {
    return {
      cutoverApproved: false,
      status: 'NO_GO',
      baseUrl: options.baseUrl,
      maxLatencyMs,
      expectedPaymentMode,
      probes: [],
      blockingFailures,
      summary: `NO-GO: ${blockingFailures.map((f) => f.code).join(', ')}`,
    };
  }

  const probes: ProbeExecutionSummary[] = [];

  // 1. /api/health probe
  {
    const probeId = 'health' as const;
    const raw = await executeTimedProbe(fetchFn!, `${baseUrl}${healthPath}`, requestTimeoutMs, nowMs);
    const failures: SmokeFailure[] = [];

    if (raw.errorMessage || raw.statusCode === null || !raw.headers) {
      failures.push({
        probeId,
        code: 'NETWORK_OR_TIMEOUT_ERROR',
        message: `Health probe failed: ${raw.errorMessage ?? 'no response'}`,
      });
    } else {
      failures.push(...inspectSecurityHeaders(raw.headers, probeId, options.requireHsts));
      if (raw.latencyMs > maxLatencyMs) {
        failures.push({
          probeId,
          code: 'LATENCY_BUDGET_EXCEEDED',
          message: `${healthPath} took ${raw.latencyMs}ms (budget <= ${maxLatencyMs}ms)`,
        });
      }
      if (raw.statusCode !== 200) {
        failures.push({
          probeId,
          code: 'UNEXPECTED_HTTP_STATUS',
          message: `${healthPath} returned HTTP ${raw.statusCode}, expected 200`,
        });
      }
      if (SECRET_OR_INTERNAL_LEAK_RE.test(raw.bodyText)) {
        failures.push({
          probeId,
          code: 'LEAKED_INTERNAL_DETAILS',
          message: `${healthPath} response exposed internal secret or stack details`,
        });
      }

      const parsed = parseJsonSafe(raw.bodyText);
      if (!parsed.ok || !parsed.data || typeof parsed.data !== 'object') {
        failures.push({
          probeId,
          code: 'INVALID_JSON_BODY',
          message: `${healthPath} did not return a JSON object`,
        });
      } else {
        const body = parsed.data as Record<string, unknown>;
        if (body.status !== 'ok') {
          failures.push({
            probeId,
            code: 'HEALTH_NOT_OK',
            message: `${healthPath} status="${String(body.status)}" (expected "ok")`,
          });
        }
        const actualMode = String(body.paymentMode ?? body.paymentProvider ?? '').trim().toUpperCase();
        if (!actualMode) {
          failures.push({
            probeId,
            code: 'UNSAFE_PAYMENT_PROVIDER_MODE',
            message: `${healthPath} omitted paymentMode/paymentProvider field`,
          });
        } else if (!options.allowLivePaymentMode && actualMode !== 'UNCONFIGURED') {
          failures.push({
            probeId,
            code: 'UNSAFE_PAYMENT_PROVIDER_MODE',
            message: `${healthPath} reported paymentMode="${actualMode}" (must be UNCONFIGURED pre-cutover)`,
          });
        } else if (actualMode !== expectedPaymentMode) {
          failures.push({
            probeId,
            code: 'UNSAFE_PAYMENT_PROVIDER_MODE',
            message: `${healthPath} paymentMode="${actualMode}" !== expected "${expectedPaymentMode}"`,
          });
        }
        if (options.requireDatabaseConnected && body.databaseConnected !== true) {
          failures.push({
            probeId,
            code: 'DB_NOT_CONNECTED',
            message: `${healthPath} reported databaseConnected !== true`,
          });
        }
      }
    }

    blockingFailures.push(...failures);
    probes.push({
      probeId,
      path: healthPath,
      statusCode: raw.statusCode,
      latencyMs: raw.latencyMs,
      passed: failures.length === 0,
      failures,
    });
  }

  // 2. /api/v1/public/catalog probe
  {
    const probeId = 'public_catalog' as const;
    const raw = await executeTimedProbe(fetchFn!, `${baseUrl}${catalogPath}`, requestTimeoutMs, nowMs);
    const failures: SmokeFailure[] = [];

    if (raw.errorMessage || raw.statusCode === null || !raw.headers) {
      failures.push({
        probeId,
        code: 'NETWORK_OR_TIMEOUT_ERROR',
        message: `Public catalog probe failed: ${raw.errorMessage ?? 'no response'}`,
      });
    } else {
      failures.push(...inspectSecurityHeaders(raw.headers, probeId, options.requireHsts));
      if (raw.latencyMs > maxLatencyMs) {
        failures.push({
          probeId,
          code: 'LATENCY_BUDGET_EXCEEDED',
          message: `${catalogPath} took ${raw.latencyMs}ms (budget <= ${maxLatencyMs}ms)`,
        });
      }
      if (raw.statusCode !== 200) {
        failures.push({
          probeId,
          code: 'UNEXPECTED_HTTP_STATUS',
          message: `${catalogPath} returned HTTP ${raw.statusCode}, expected 200`,
        });
      }
      if (SECRET_OR_INTERNAL_LEAK_RE.test(raw.bodyText)) {
        failures.push({
          probeId,
          code: 'LEAKED_INTERNAL_DETAILS',
          message: `${catalogPath} leaked internal stack trace or credentials`,
        });
      }
      const parsed = parseJsonSafe(raw.bodyText);
      if (!parsed.ok || !parsed.data || typeof parsed.data !== 'object') {
        failures.push({
          probeId,
          code: 'INVALID_JSON_BODY',
          message: `${catalogPath} did not return valid JSON`,
        });
      } else {
        const obj = parsed.data as Record<string, unknown>;
        const items = Array.isArray(obj.items)
          ? obj.items
          : Array.isArray(obj.routes)
            ? obj.routes
            : Array.isArray(obj.destinations)
              ? obj.destinations
              : Array.isArray(parsed.data)
                ? parsed.data
                : null;
        if ((items !== null && items.length === 0) || (items === null && Object.keys(obj).length === 0)) {
          failures.push({
            probeId,
            code: 'PUBLIC_CATALOG_INVALID',
            message: `${catalogPath} returned empty catalog payload`,
          });
        }
      }
    }

    blockingFailures.push(...failures);
    probes.push({
      probeId,
      path: catalogPath,
      statusCode: raw.statusCode,
      latencyMs: raw.latencyMs,
      passed: failures.length === 0,
      failures,
    });
  }

  // 3. Unauthenticated fail-closed 401 probe
  {
    const probeId = 'unauth_fail_closed' as const;
    const raw = await executeTimedProbe(fetchFn!, `${baseUrl}${unauthProbePath}`, requestTimeoutMs, nowMs);
    const failures: SmokeFailure[] = [];

    if (raw.errorMessage || raw.statusCode === null || !raw.headers) {
      failures.push({
        probeId,
        code: 'NETWORK_OR_TIMEOUT_ERROR',
        message: `Unauthenticated probe failed: ${raw.errorMessage ?? 'no response'}`,
      });
    } else {
      failures.push(...inspectSecurityHeaders(raw.headers, probeId, options.requireHsts));
      if (raw.latencyMs > maxLatencyMs) {
        failures.push({
          probeId,
          code: 'LATENCY_BUDGET_EXCEEDED',
          message: `${unauthProbePath} took ${raw.latencyMs}ms (budget <= ${maxLatencyMs}ms)`,
        });
      }
      if (raw.statusCode !== 401) {
        failures.push({
          probeId,
          code: 'UNAUTH_PROBE_NOT_FAIL_CLOSED',
          message: `${unauthProbePath} returned HTTP ${raw.statusCode} without auth (expected strict 401)`,
        });
      }
      if (SECRET_OR_INTERNAL_LEAK_RE.test(raw.bodyText)) {
        failures.push({
          probeId,
          code: 'LEAKED_INTERNAL_DETAILS',
          message: `${unauthProbePath} error body exposed internal SQL or stack trace`,
        });
      }
    }

    blockingFailures.push(...failures);
    probes.push({
      probeId,
      path: unauthProbePath,
      statusCode: raw.statusCode,
      latencyMs: raw.latencyMs,
      passed: failures.length === 0,
      failures,
    });
  }

  const cutoverApproved = blockingFailures.length === 0;
  return {
    cutoverApproved,
    status: cutoverApproved ? 'GO' : 'NO_GO',
    baseUrl: baseUrl!,
    maxLatencyMs,
    expectedPaymentMode,
    probes,
    blockingFailures,
    summary: cutoverApproved
      ? `GO: All ${probes.length} smoke probes passed within ${maxLatencyMs}ms (paymentMode=${expectedPaymentMode})`
      : `NO-GO: ${blockingFailures.length} blocking failure(s) (${[...new Set(blockingFailures.map((f) => f.code))].join(', ')})`,
  };
}
