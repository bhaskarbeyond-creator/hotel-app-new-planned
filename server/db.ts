import pg from 'pg';
import type { Pool as PoolType, PoolClient, PoolConfig } from 'pg';

const { Pool } = pg;

// RFC-4122 / RFC-9562 UUID versions 1-7 (rejects 36 hyphens and invalid version/variant nibbles)
export const STRICT_UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-7][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const DEFAULT_QUERY_TIMEOUT_MS = 3_000;

export interface PgPoolConfig {
  connectionString?: string;
  max?: number;
  idleTimeoutMillis?: number;
  connectionTimeoutMillis?: number;
  queryTimeoutMillis?: number;
  sslMode?: string;
}

export interface PgHealthResult {
  ok: boolean;
  latencyMs: number;
  version?: string;
}

export interface TenantTxContext {
  tenantId: string;
  role?: 'app_runtime';
}

export interface QueryablePool {
  connect(): Promise<PoolClient>;
  query<R extends pg.QueryResultRow = pg.QueryResultRow>(
    text: string,
    values?: unknown[]
  ): Promise<pg.QueryResult<R>>;
  end(): Promise<void>;
}

/**
 * Creates a PostgreSQL 16 connection pool from `config.connectionString` or `process.env.DATABASE_URL`.
 * Never hardcodes credentials and never logs connection strings.
 */
export function createPgPool(config?: PgPoolConfig): PoolType {
  const connectionString = config?.connectionString ?? process.env.DATABASE_URL ?? '';
  if (!connectionString || !connectionString.trim()) {
    throw new Error('DATABASE_URL_REQUIRED');
  }

  const sslMode = (config?.sslMode ?? process.env.PGSSLMODE ?? '').toLowerCase();
  const queryTimeoutMs = config?.queryTimeoutMillis ?? DEFAULT_QUERY_TIMEOUT_MS;
  const poolConfig: PoolConfig = {
    connectionString,
    max: config?.max ?? 10,
    idleTimeoutMillis: config?.idleTimeoutMillis ?? 30_000,
    connectionTimeoutMillis: config?.connectionTimeoutMillis ?? 5_000,
    query_timeout: queryTimeoutMs,
    statement_timeout: queryTimeoutMs,
    ...(sslMode === 'require' ? { ssl: { rejectUnauthorized: true } } : {}),
  };

  const pool = new Pool(poolConfig);
  // P1-02: Prevent idle-client disconnects from crashing Node; never log connection strings or raw error messages.
  pool.on('error', (err) => {
    const rawCode =
      typeof err === 'object' && err !== null && 'code' in err
        ? (err as { code?: unknown }).code
        : undefined;
    const safeCode =
      typeof rawCode === 'string' && /^[A-Z0-9_]{1,32}$/i.test(rawCode)
        ? rawCode
        : 'UNKNOWN_ERROR';
    console.error(`[pg-pool] idle client error code=${safeCode}`);
  });
  return pool;
}

/**
 * Runs a callback inside an atomic tenant-scoped PostgreSQL transaction.
 * Fails closed if `ctx.tenantId` is not a valid strict UUID (v1-v7).
 * Sets `app.tenant_id` with transaction-local scope (`is_local = true`).
 */
export async function withTenantTx<T>(
  pool: Pick<QueryablePool, 'connect'>,
  ctx: TenantTxContext,
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  if (!ctx || typeof ctx.tenantId !== 'string' || !STRICT_UUID_REGEX.test(ctx.tenantId)) {
    throw new Error('INVALID_TENANT_ID');
  }

  const client = await pool.connect();
  let releaseErr: Error | undefined;
  try {
    await client.query('BEGIN');
    if (ctx.role === 'app_runtime') {
      await client.query('SET LOCAL ROLE app_runtime');
    }
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [ctx.tenantId]);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (rbErr) {
      // P2-01: Mark uncertain/poisoned client so pg destroys it instead of returning it to the pool.
      releaseErr = rbErr instanceof Error ? rbErr : new Error('ROLLBACK_FAILED');
    }
    throw err;
  } finally {
    client.release(releaseErr);
  }
}

export interface PgHealthOptions {
  timeoutMs?: number;
}

/**
 * Probes PostgreSQL connectivity and latency with a bounded timeout (default 3,000 ms)
 * without ever leaking credentials or raw errors.
 */
export async function checkPgHealth(
  pool: Pick<QueryablePool, 'query'>,
  options?: PgHealthOptions
): Promise<PgHealthResult> {
  const startedAt = Date.now();
  const requestedTimeout = options?.timeoutMs;
  const timeoutMs =
    typeof requestedTimeout === 'number' &&
    Number.isFinite(requestedTimeout) &&
    requestedTimeout > 0
      ? Math.min(requestedTimeout, 30_000)
      : DEFAULT_QUERY_TIMEOUT_MS;

  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  try {
    const queryPromise = pool.query<{ version: string }>('SELECT version() AS version');
    // Prevent unhandled late rejection if timeout wins the race; log only sanitized error code
    queryPromise.catch((lateErr: unknown) => {
      if (!timedOut) return;
      const rawCode =
        typeof lateErr === 'object' && lateErr !== null && 'code' in lateErr
          ? (lateErr as { code?: unknown }).code
          : undefined;
      const safeCode =
        typeof rawCode === 'string' && /^[A-Z0-9_]{1,32}$/i.test(rawCode)
          ? rawCode
          : 'UNKNOWN_ERROR';
      console.warn(`[pg-health] late query rejection after timeout code=${safeCode}`);
    });

    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        reject(new Error('PG_HEALTH_TIMEOUT'));
      }, timeoutMs);
    });

    const res = await Promise.race([queryPromise, timeoutPromise]);
    const latencyMs = Math.max(0, Date.now() - startedAt);
    const version = res.rows[0]?.version;
    return {
      ok: true,
      latencyMs,
      ...(typeof version === 'string' && version.length > 0 ? { version } : {}),
    };
  } catch {
    return {
      ok: false,
      latencyMs: Math.max(0, Date.now() - startedAt),
    };
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}
