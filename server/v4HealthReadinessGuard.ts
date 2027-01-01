import type { QueryablePool } from './db';

export type HealthProbeName = 'livez' | 'readyz' | 'startupz';

export type HealthFailureCode =
  | 'DRAINING'
  | 'STARTUP_INCOMPLETE'
  | 'MEMORY_PRESSURE'
  | 'DB_TIMEOUT'
  | 'DB_UNAVAILABLE'
  | 'MIGRATION_MISMATCH'
  | 'LIVENESS_FAILED';

export type HealthProbePayload =
  | {
      ok: true;
      probe: HealthProbeName;
      status: 'OK';
    }
  | {
      ok: false;
      probe: HealthProbeName;
      status: 'UNAVAILABLE';
      code: HealthFailureCode;
    };

export interface HealthRequestLike {
  method?: string;
  url?: string;
}

export interface HealthResponseLike {
  statusCode: number;
  headersSent?: boolean;
  writableEnded?: boolean;
  setHeader(name: string, value: string): unknown;
  end(chunk?: string): unknown;
}

export interface MemoryUsageSnapshot {
  rss: number;
  heapUsed: number;
}

export interface SignalSourceLike {
  on(event: 'SIGTERM', listener: () => void): unknown;
  off?(event: 'SIGTERM', listener: () => void): unknown;
  removeListener?(event: 'SIGTERM', listener: () => void): unknown;
}

export interface HealthReadinessGuardOptions {
  /** Optional PostgreSQL pool used for bounded DB ping & default migration lookup. */
  pool?: Pick<QueryablePool, 'query'>;
  /** Optional custom DB ping callback receiving an AbortSignal bounded by `dbPingTimeoutMs`. */
  pingDb?: (signal: AbortSignal) => Promise<boolean | void>;
  /** Fail closed if DB ping is missing; defaults to `true` when `pool` or `pingDb` is supplied. */
  requireDb?: boolean;
  /** Bounded timeout in ms for DB ping (`1..30000`, default `2000`). */
  dbPingTimeoutMs?: number;
  /** Expected schema migration identifier/version; enables migration check on `/readyz` & `/startupz`. */
  expectedMigrationVersion?: string | number;
  /** Custom migration lookup callback; falls back to `pool.query(migrationQuery)` if `pool` is present. */
  getAppliedMigrationVersion?: (
    signal: AbortSignal
  ) => Promise<string | number | null | undefined>;
  /** SQL query returning `{ version }` row when `pool` is used for migration verification. */
  migrationQuery?: string;
  /** Bounded timeout in ms for migration verification (`1..30000`, defaults to `dbPingTimeoutMs`). */
  migrationTimeoutMs?: number;
  /** Maximum resident set size in bytes before returning 503 (`null` disables check, default `1 GiB`). */
  maxRssBytes?: number | null;
  /** Maximum V8 heapUsed in bytes before returning 503 (`null` disables check, default `768 MiB`). */
  maxHeapUsedBytes?: number | null;
  /** Injectable memory reader for deterministic testing; defaults to `process.memoryUsage`. */
  getMemoryUsage?: () => MemoryUsageSnapshot;
  /** Initial startup gate state; defaults to `true` unless `startupCheck` is supplied. */
  initialStartupComplete?: boolean;
  /** Optional async startup completion check evaluated on `/startupz` (and `/readyz`). */
  startupCheck?: (signal: AbortSignal) => Promise<boolean>;
  /** Optional liveness check evaluated on `/livez`. */
  livenessCheck?: () => boolean | Promise<boolean>;
  /** Whether `/livez` also returns synchronous 503 while draining (default `false`). */
  failLivezOnDrain?: boolean;
  /** Register synchronous `SIGTERM` drain listener on `signalSource` (default `true`). */
  attachSigterm?: boolean;
  /** Signal source (defaults to `process`). */
  signalSource?: SignalSourceLike;
  /** Optional internal failure notification hook (never receives secrets or stack traces). */
  onProbeFailure?: (event: { probe: HealthProbeName; code: HealthFailureCode }) => void;
}

export interface HealthReadinessGuard {
  livez(req: HealthRequestLike, res: HealthResponseLike): void | Promise<void>;
  readyz(req: HealthRequestLike, res: HealthResponseLike): void | Promise<void>;
  startupz(req: HealthRequestLike, res: HealthResponseLike): void | Promise<void>;
  handleRequest(req: HealthRequestLike, res: HealthResponseLike): boolean | Promise<boolean>;
  beginDrain(): void;
  isDraining(): boolean;
  markStartupComplete(): void;
  isStartupComplete(): boolean;
  dispose(): void;
}

const DEFAULT_DB_PING_TIMEOUT_MS = 2_000;
const MAX_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_RSS_BYTES = 1024 * 1024 * 1024; // 1 GiB
const DEFAULT_MAX_HEAP_USED_BYTES = 768 * 1024 * 1024; // 768 MiB
const DEFAULT_MIGRATION_QUERY =
  'SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1';

class ProbeTimeoutError extends Error {
  constructor() {
    super('PROBE_TIMEOUT');
    this.name = 'ProbeTimeoutError';
  }
}

function clampTimeoutMs(value: number | undefined, fallback: number, label: string): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new RangeError(`INVALID_${label}`);
  }
  return Math.min(Math.trunc(value), MAX_TIMEOUT_MS);
}

function validateMemoryLimit(
  value: number | null | undefined,
  fallback: number,
  label: string
): number | null {
  if (value === undefined) return fallback;
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new RangeError(`INVALID_${label}`);
  }
  return value;
}

function normalizeMethod(req: HealthRequestLike | undefined): string {
  const raw = typeof req?.method === 'string' ? req.method.trim().toUpperCase() : 'GET';
  return raw.length > 0 ? raw : 'GET';
}

function normalizePath(url: string | undefined): string {
  if (typeof url !== 'string' || url.length === 0) return '';
  const queryIdx = url.indexOf('?');
  return queryIdx >= 0 ? url.slice(0, queryIdx) : url;
}

function writeProbeJson(
  res: HealthResponseLike,
  method: string,
  statusCode: number,
  payload: HealthProbePayload | { ok: false; status: 'METHOD_NOT_ALLOWED' },
  extraHeaders?: Record<string, string>
): void {
  if (res.headersSent || res.writableEnded) {
    return;
  }
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (extraHeaders) {
    for (const [key, value] of Object.entries(extraHeaders)) {
      res.setHeader(key, value);
    }
  }
  if (method === 'HEAD') {
    res.end();
    return;
  }
  res.end(JSON.stringify(payload));
}

function sendOk(res: HealthResponseLike, method: string, probe: HealthProbeName): void {
  writeProbeJson(res, method, 200, {
    ok: true,
    probe,
    status: 'OK',
  });
}

function sendUnavailable(
  res: HealthResponseLike,
  method: string,
  probe: HealthProbeName,
  code: HealthFailureCode,
  onProbeFailure?: (event: { probe: HealthProbeName; code: HealthFailureCode }) => void
): void {
  if (onProbeFailure) {
    try {
      onProbeFailure({ probe, code });
    } catch (err) {
      const hookCode =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      console.error('[v4HealthReadinessGuard] onProbeFailure hook failed code=' + (/^[A-Za-z0-9_]{1,32}$/.test(hookCode) ? hookCode : 'UNKNOWN'));
    }
  }
  writeProbeJson(res, method, 503, {
    ok: false,
    probe,
    status: 'UNAVAILABLE',
    code,
  });
}

async function runBounded<T>(
  timeoutMs: number,
  fn: (signal: AbortSignal) => Promise<T>
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timeoutFired = false;
  try {
    const operationPromise = Promise.resolve().then(() => fn(controller.signal));
    // Log only a sanitized error code for late rejections if the timeout wins the race
    operationPromise.catch((lateErr: unknown) => {
      if (!timeoutFired) return;
      const rawCode =
        typeof lateErr === 'object' && lateErr !== null && 'code' in lateErr
          ? (lateErr as { code?: unknown }).code
          : undefined;
      const safeCode =
        typeof rawCode === 'string' && /^[A-Za-z0-9_]{1,32}$/.test(rawCode)
          ? rawCode
          : 'UNKNOWN';
      console.error('[v4HealthReadinessGuard] probe late rejection code=' + safeCode);
    });

    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        timeoutFired = true;
        controller.abort(new ProbeTimeoutError());
        reject(new ProbeTimeoutError());
      }, timeoutMs);
    });

    return await Promise.race([operationPromise, timeoutPromise]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export function createHealthReadinessGuard(
  options: HealthReadinessGuardOptions = {}
): HealthReadinessGuard {
  const dbPingTimeoutMs = clampTimeoutMs(
    options.dbPingTimeoutMs,
    DEFAULT_DB_PING_TIMEOUT_MS,
    'DB_PING_TIMEOUT_MS'
  );
  const migrationTimeoutMs = clampTimeoutMs(
    options.migrationTimeoutMs,
    dbPingTimeoutMs,
    'MIGRATION_TIMEOUT_MS'
  );
  const maxRssBytes = validateMemoryLimit(
    options.maxRssBytes,
    DEFAULT_MAX_RSS_BYTES,
    'MAX_RSS_BYTES'
  );
  const maxHeapUsedBytes = validateMemoryLimit(
    options.maxHeapUsedBytes,
    DEFAULT_MAX_HEAP_USED_BYTES,
    'MAX_HEAP_USED_BYTES'
  );

  const expectedMigration =
    options.expectedMigrationVersion !== undefined
      ? String(options.expectedMigrationVersion).trim()
      : undefined;
  if (expectedMigration !== undefined && expectedMigration.length === 0) {
    throw new RangeError('INVALID_EXPECTED_MIGRATION_VERSION');
  }

  const migrationQuery = options.migrationQuery?.trim() || DEFAULT_MIGRATION_QUERY;
  const requireDb = options.requireDb ?? Boolean(options.pool || options.pingDb);
  const getMemoryUsage = options.getMemoryUsage ?? (() => process.memoryUsage());
  const failLivezOnDrain = options.failLivezOnDrain === true;
  const onProbeFailure = options.onProbeFailure;

  let draining = false;
  let startupComplete = options.initialStartupComplete ?? (options.startupCheck ? false : true);
  let disposed = false;

  const beginDrain = (): void => {
    draining = true;
  };

  const attachSigterm = options.attachSigterm ?? true;
  const signalSource: SignalSourceLike = options.signalSource ?? process;
  const sigtermListener = (): void => {
    beginDrain();
  };

  if (attachSigterm && typeof signalSource?.on === 'function') {
    signalSource.on('SIGTERM', sigtermListener);
  }

  const checkMemoryOk = (): boolean => {
    try {
      const snapshot = getMemoryUsage();
      if (
        !snapshot ||
        typeof snapshot.rss !== 'number' ||
        typeof snapshot.heapUsed !== 'number' ||
        !Number.isFinite(snapshot.rss) ||
        !Number.isFinite(snapshot.heapUsed) ||
        snapshot.rss < 0 ||
        snapshot.heapUsed < 0
      ) {
        return false;
      }
      if (maxRssBytes !== null && snapshot.rss >= maxRssBytes) {
        return false;
      }
      if (maxHeapUsedBytes !== null && snapshot.heapUsed >= maxHeapUsedBytes) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  };

  const checkDbAndMigrations = async (): Promise<HealthFailureCode | null> => {
    const dbProbeFn: ((signal: AbortSignal) => Promise<boolean | void>) | null =
      options.pingDb ??
      (options.pool
        ? async () => {
            await options.pool!.query('SELECT 1 AS ok');
            return true;
          }
        : null);

    if (requireDb) {
      if (!dbProbeFn) {
        return 'DB_UNAVAILABLE';
      }
      try {
        const result = await runBounded(dbPingTimeoutMs, dbProbeFn);
        if (result === false) {
          return 'DB_UNAVAILABLE';
        }
      } catch (err) {
        return err instanceof ProbeTimeoutError ? 'DB_TIMEOUT' : 'DB_UNAVAILABLE';
      }
    }

    if (expectedMigration !== undefined) {
      const migrationLookupFn:
        | ((signal: AbortSignal) => Promise<string | number | null | undefined>)
        | null =
        options.getAppliedMigrationVersion ??
        (options.pool
          ? async () => {
              const res = await options.pool!.query<{ version?: unknown }>(migrationQuery);
              const raw = res?.rows?.[0]?.version;
              if (typeof raw === 'string' || typeof raw === 'number') {
                return raw;
              }
              return null;
            }
          : null);

      if (!migrationLookupFn) {
        return 'MIGRATION_MISMATCH';
      }

      try {
        const applied = await runBounded(migrationTimeoutMs, migrationLookupFn);
        if (applied === null || applied === undefined) {
          return 'MIGRATION_MISMATCH';
        }
        const normalizedApplied = String(applied).trim();
        if (normalizedApplied.length === 0 || normalizedApplied !== expectedMigration) {
          return 'MIGRATION_MISMATCH';
        }
      } catch (err) {
        return err instanceof ProbeTimeoutError ? 'DB_TIMEOUT' : 'DB_UNAVAILABLE';
      }
    }

    return null;
  };

  const rejectWrongMethodIfNeeded = (
    req: HealthRequestLike,
    res: HealthResponseLike
  ): { allowed: boolean; method: string } => {
    const method = normalizeMethod(req);
    if (method !== 'GET' && method !== 'HEAD') {
      writeProbeJson(
        res,
        method,
        405,
        { ok: false, status: 'METHOD_NOT_ALLOWED' },
        { Allow: 'GET, HEAD' }
      );
      return { allowed: false, method };
    }
    return { allowed: true, method };
  };

  const livez = (req: HealthRequestLike, res: HealthResponseLike): void | Promise<void> => {
    const { allowed, method } = rejectWrongMethodIfNeeded(req, res);
    if (!allowed) return;

    if (failLivezOnDrain && draining) {
      sendUnavailable(res, method, 'livez', 'DRAINING', onProbeFailure);
      return;
    }

    if (!options.livenessCheck) {
      sendOk(res, method, 'livez');
      return;
    }

    return (async () => {
      try {
        const alive = await options.livenessCheck!();
        if (alive) {
          sendOk(res, method, 'livez');
        } else {
          sendUnavailable(res, method, 'livez', 'LIVENESS_FAILED', onProbeFailure);
        }
      } catch {
        sendUnavailable(res, method, 'livez', 'LIVENESS_FAILED', onProbeFailure);
      }
    })();
  };

  const readyz = (req: HealthRequestLike, res: HealthResponseLike): void | Promise<void> => {
    const { allowed, method } = rejectWrongMethodIfNeeded(req, res);
    if (!allowed) return;

    // Synchronous fail-closed drain guard before yielding to any async work
    if (draining) {
      sendUnavailable(res, method, 'readyz', 'DRAINING', onProbeFailure);
      return;
    }

    if (!startupComplete && !options.startupCheck) {
      sendUnavailable(res, method, 'readyz', 'STARTUP_INCOMPLETE', onProbeFailure);
      return;
    }

    if (!checkMemoryOk()) {
      sendUnavailable(res, method, 'readyz', 'MEMORY_PRESSURE', onProbeFailure);
      return;
    }

    return (async () => {
      if (!startupComplete && options.startupCheck) {
        try {
          const started = await runBounded(dbPingTimeoutMs, options.startupCheck);
          if (!started) {
            sendUnavailable(res, method, 'readyz', 'STARTUP_INCOMPLETE', onProbeFailure);
            return;
          }
          startupComplete = true;
        } catch {
          sendUnavailable(res, method, 'readyz', 'STARTUP_INCOMPLETE', onProbeFailure);
          return;
        }
      }

      if (draining) {
        sendUnavailable(res, method, 'readyz', 'DRAINING', onProbeFailure);
        return;
      }

      const dbOrMigrationFailure = await checkDbAndMigrations();
      if (dbOrMigrationFailure) {
        sendUnavailable(res, method, 'readyz', dbOrMigrationFailure, onProbeFailure);
        return;
      }

      // Re-verify synchronous drain & memory state right before responding 200
      if (draining) {
        sendUnavailable(res, method, 'readyz', 'DRAINING', onProbeFailure);
        return;
      }
      if (!checkMemoryOk()) {
        sendUnavailable(res, method, 'readyz', 'MEMORY_PRESSURE', onProbeFailure);
        return;
      }

      sendOk(res, method, 'readyz');
    })();
  };

  const startupz = (req: HealthRequestLike, res: HealthResponseLike): void | Promise<void> => {
    const { allowed, method } = rejectWrongMethodIfNeeded(req, res);
    if (!allowed) return;

    if (draining) {
      sendUnavailable(res, method, 'startupz', 'DRAINING', onProbeFailure);
      return;
    }

    if (!startupComplete && !options.startupCheck) {
      sendUnavailable(res, method, 'startupz', 'STARTUP_INCOMPLETE', onProbeFailure);
      return;
    }

    if (!checkMemoryOk()) {
      sendUnavailable(res, method, 'startupz', 'MEMORY_PRESSURE', onProbeFailure);
      return;
    }

    return (async () => {
      if (!startupComplete && options.startupCheck) {
        try {
          const ok = await runBounded(dbPingTimeoutMs, options.startupCheck);
          if (!ok) {
            sendUnavailable(res, method, 'startupz', 'STARTUP_INCOMPLETE', onProbeFailure);
            return;
          }
          startupComplete = true;
        } catch {
          sendUnavailable(res, method, 'startupz', 'STARTUP_INCOMPLETE', onProbeFailure);
          return;
        }
      }

      if (draining) {
        sendUnavailable(res, method, 'startupz', 'DRAINING', onProbeFailure);
        return;
      }

      const dbOrMigrationFailure = await checkDbAndMigrations();
      if (dbOrMigrationFailure) {
        sendUnavailable(res, method, 'startupz', dbOrMigrationFailure, onProbeFailure);
        return;
      }

      if (!checkMemoryOk()) {
        sendUnavailable(res, method, 'startupz', 'MEMORY_PRESSURE', onProbeFailure);
        return;
      }

      sendOk(res, method, 'startupz');
    })();
  };

  const handleRequest = (
    req: HealthRequestLike,
    res: HealthResponseLike
  ): boolean | Promise<boolean> => {
    const path = normalizePath(req.url);
    if (path === '/livez') {
      const pending = livez(req, res);
      return pending ? pending.then(() => true) : true;
    }
    if (path === '/readyz') {
      const pending = readyz(req, res);
      return pending ? pending.then(() => true) : true;
    }
    if (path === '/startupz') {
      const pending = startupz(req, res);
      return pending ? pending.then(() => true) : true;
    }
    return false;
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    if (attachSigterm && signalSource) {
      if (typeof signalSource.off === 'function') {
        signalSource.off('SIGTERM', sigtermListener);
      } else if (typeof signalSource.removeListener === 'function') {
        signalSource.removeListener('SIGTERM', sigtermListener);
      }
    }
  };

  return {
    livez,
    readyz,
    startupz,
    handleRequest,
    beginDrain,
    isDraining: () => draining,
    markStartupComplete: () => {
      startupComplete = true;
    },
    isStartupComplete: () => startupComplete,
    dispose,
  };
}
