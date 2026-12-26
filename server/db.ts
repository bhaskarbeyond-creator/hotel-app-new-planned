import pg from 'pg';
import type { Pool as PoolType, PoolClient, PoolConfig } from 'pg';

const { Pool } = pg;

// RFC-4122 / RFC-9562 UUID versions 1-7 (rejects 36 hyphens and invalid version/variant nibbles)
export const STRICT_UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-7][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface PgPoolConfig {
  connectionString?: string;
  max?: number;
  idleTimeoutMillis?: number;
  connectionTimeoutMillis?: number;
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
  const poolConfig: PoolConfig = {
    connectionString,
    max: config?.max ?? 10,
    idleTimeoutMillis: config?.idleTimeoutMillis ?? 30_000,
    connectionTimeoutMillis: config?.connectionTimeoutMillis ?? 5_000,
    ...(sslMode === 'require' ? { ssl: { rejectUnauthorized: true } } : {}),
  };

  return new Pool(poolConfig);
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
    } catch {
      // Preserve original error if rollback fails on a broken connection
    }
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Probes PostgreSQL connectivity and latency without ever leaking credentials or raw errors.
 */
export async function checkPgHealth(
  pool: Pick<QueryablePool, 'query'>
): Promise<PgHealthResult> {
  const startedAt = Date.now();
  try {
    const res = await pool.query<{ version: string }>('SELECT version() AS version');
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
  }
}
