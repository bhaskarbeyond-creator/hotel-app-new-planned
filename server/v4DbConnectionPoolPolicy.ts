/**
 * AtithiOps V4 — PostgreSQL 16 + PgBouncer Transaction-Pooling Safety & RLS GUC Bleed Guard
 *
 * Security & Reliability Guarantees:
 *   - Validates PG16 connection pool bounds (`max <= 100`, `0 <= min <= max`)
 *   - Enforces fail-closed query/lock/idle-in-tx timeout budgets:
 *       * `statementTimeoutMs`: 1,000..30,000 ms
 *       * `lockTimeoutMs`: 500..10,000 ms
 *       * `idleInTransactionTimeoutMs`: 1,000..60,000 ms
 *   - Enforces TLS (`sslMode` strictly `verify-full` or `verify-ca` in `production`)
 *     while allowing relaxed TLS only when `env === 'development'`
 *   - Strict boolean checks (`typeof x === 'boolean'`) for pool safety flags
 *   - Scans SQL snippets for PgBouncer transaction-mode RLS bleed & session state leaks:
 *       * Rejects session-scoped `SET app.tenant_id|role|user_id` without `LOCAL`
 *       * Rejects `set_config('app....', ..., false)` (requires `true` for transaction-local)
 *       * Rejects `LISTEN`/`NOTIFY` and session-scoped `pg_advisory_lock` (requires `pg_advisory_xact_lock`)
 *   - Uses `Map`/`Set`/`Object.hasOwn` ONLY (zero `key in obj` operator usage)
 *   - Never echoes DSN passwords/credentials in validation errors or deterministic SHA-256 receipts
 *
 * Uses Node built-ins only (`node:crypto`). Zero third-party dependencies.
 */

import crypto from 'node:crypto';

export const ALLOWED_ENVS: Readonly<Record<string, 'production' | 'staging' | 'development'>> = Object.freeze(
  Object.assign(Object.create(null) as Record<string, 'production' | 'staging' | 'development'>, {
    production: 'production',
    staging: 'staging',
    development: 'development',
  })
);

export const ALLOWED_SSL_MODES: Readonly<Record<string, 'verify-full' | 'verify-ca' | 'require' | 'prefer' | 'disable'>> =
  Object.freeze(
    Object.assign(
      Object.create(null) as Record<string, 'verify-full' | 'verify-ca' | 'require' | 'prefer' | 'disable'>,
      {
        'verify-full': 'verify-full',
        'verify-ca': 'verify-ca',
        require: 'require',
        prefer: 'prefer',
        disable: 'disable',
      }
    )
  );

export const ALLOWED_TENANT_GUCS: Readonly<Record<string, boolean>> = Object.freeze(
  Object.assign(Object.create(null) as Record<string, boolean>, {
    'app.tenant_id': true,
    'app.role': true,
    'app.user_id': true,
  })
);

export const STRICT_PROD_SSL_MODES = new Set<string>(['verify-full', 'verify-ca']);

export const POOL_BOUNDS = Object.freeze({
  minFloor: 0,
  maxCeiling: 100,
  statementTimeoutMinMs: 1_000,
  statementTimeoutMaxMs: 30_000,
  lockTimeoutMinMs: 500,
  lockTimeoutMaxMs: 10_000,
  idleInTxTimeoutMinMs: 1_000,
  idleInTxTimeoutMaxMs: 60_000,
});

export type PoolPolicyViolationCode =
  | 'INVALID_ENV'
  | 'INVALID_SSL_MODE'
  | 'WEAK_PRODUCTION_TLS'
  | 'INVALID_BOOLEAN_FLAG'
  | 'PREPARED_STATEMENTS_UNSAFE_FOR_TX_POOL'
  | 'POOL_SIZE_OUT_OF_RANGE'
  | 'TIMEOUT_OUT_OF_RANGE'
  | 'INVALID_DSN'
  | 'UNSAFE_SESSION_GUC_SET'
  | 'UNSAFE_SESSION_SET_CONFIG'
  | 'UNSAFE_LISTEN_NOTIFY'
  | 'UNSAFE_SESSION_ADVISORY_LOCK'
  | 'UNKNOWN_TENANT_GUC';

export interface PoolConfigInput {
  env: string;
  dsn?: string;
  max: number;
  min: number;
  statementTimeoutMs: number;
  lockTimeoutMs: number;
  idleInTransactionTimeoutMs: number;
  sslMode: string;
  pgBouncerTransactionMode: boolean;
  allowPreparedStatements: boolean;
}

export interface PolicyViolation {
  readonly code: PoolPolicyViolationCode;
  readonly severity: 'CRITICAL' | 'HIGH' | 'MEDIUM';
  readonly field: string;
  readonly message: string;
}

export interface PoolConfigValidationResult {
  readonly valid: boolean;
  readonly redactedTarget: string | null;
  readonly violations: readonly PolicyViolation[];
  readonly configReceiptSha256: string;
}

export interface SqlBleedScanResult {
  readonly safe: boolean;
  readonly violations: readonly PolicyViolation[];
}

/**
 * Redacts embedded credentials and query-string password parameters from any DSN-like string.
 */
export function redactDsnSecrets(raw: string): string {
  return String(raw ?? '')
    .replace(/([a-z][a-z0-9+.-]*:\/\/)([^/\s:@]+):([^/\s@]+)@/gi, '$1[REDACTED]:[REDACTED]@')
    .replace(/([a-z][a-z0-9+.-]*:\/\/)([^/\s@]+)@/gi, '$1[REDACTED]@')
    .replace(/\b(password|passwd|pwd|secret|token)\s*=\s*([^\s;&]+)/gi, '$1=[REDACTED]');
}

/**
 * Validates a PostgreSQL/PgBouncer DSN without ever echoing credentials or raw invalid passwords in errors.
 */
export function parseAndRedactPgDsn(rawDsn: string):
  | { ok: true; redactedTarget: string; querySslMode: string | null }
  | { ok: false; reason: string } {
  if (typeof rawDsn !== 'string' || rawDsn.trim().length === 0) {
    return { ok: false, reason: 'Empty database DSN string' };
  }
  const trimmed = rawDsn.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    // Deliberately avoid forwarding parser error strings that might echo embedded DSN passwords
    return { ok: false, reason: 'Malformed PostgreSQL DSN syntax (credentials redacted)' };
  }

  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    return {
      ok: false,
      reason: `Unsupported database protocol "${parsed.protocol}" (expected postgres: or postgresql:)`,
    };
  }
  if (!parsed.hostname) {
    return { ok: false, reason: 'Missing database hostname in DSN' };
  }
  const dbName = parsed.pathname.replace(/^\/+/, '');
  if (!dbName) {
    return { ok: false, reason: 'Missing database name in DSN path' };
  }

  const portPart = parsed.port ? `:${parsed.port}` : '';
  const querySslMode = parsed.searchParams.get('sslmode');
  return {
    ok: true,
    redactedTarget: `${parsed.protocol}//${parsed.hostname.toLowerCase()}${portPart}/${dbName}`,
    querySslMode,
  };
}

/**
 * Looks up whether a tenant session GUC key is allowlisted via `Object.hasOwn` (immune to prototype keys).
 */
export function isAllowedTenantGuc(gucName: string): boolean {
  return typeof gucName === 'string' && Object.hasOwn(ALLOWED_TENANT_GUCS, gucName.trim());
}

/**
 * Validates PG16 connection pool & PgBouncer configuration fail-closed.
 */
// Config values can be attacker- or operator-supplied strings, including DSN-shaped text with a
// password. Only short, plain identifier-like values are echoed; anything else is redacted.
function safeEchoToken(value: unknown): string {
  return typeof value === 'string' && /^[A-Za-z0-9_.-]{1,32}$/.test(value)
    ? value
    : '[REDACTED_INVALID_VALUE]';
}

export function validateDbPoolPolicy(config: PoolConfigInput): PoolConfigValidationResult {
  const violations: PolicyViolation[] = [];
  const pushViolation = (
    code: PoolPolicyViolationCode,
    severity: PolicyViolation['severity'],
    field: string,
    message: string
  ) => {
    violations.push(Object.freeze({ code, severity, field, message }));
  };

  const hasValidEnv = typeof config.env === 'string' && Object.hasOwn(ALLOWED_ENVS, config.env);
  const envValue = hasValidEnv ? ALLOWED_ENVS[config.env] : null;
  if (!envValue) {
    pushViolation('INVALID_ENV', 'CRITICAL', 'env', `Unsupported runtime environment "${safeEchoToken(config.env)}"`);
  }

  const hasValidSsl = typeof config.sslMode === 'string' && Object.hasOwn(ALLOWED_SSL_MODES, config.sslMode);
  const sslValue = hasValidSsl ? ALLOWED_SSL_MODES[config.sslMode] : null;
  if (!sslValue) {
    pushViolation('INVALID_SSL_MODE', 'CRITICAL', 'sslMode', `Invalid PostgreSQL sslMode "${safeEchoToken(config.sslMode)}"`);
  } else if (envValue === 'production' && !STRICT_PROD_SSL_MODES.has(sslValue)) {
    pushViolation(
      'WEAK_PRODUCTION_TLS',
      'CRITICAL',
      'sslMode',
      `Production requires sslMode verify-full or verify-ca (received "${sslValue}")`
    );
  } else if (envValue === 'staging' && !STRICT_PROD_SSL_MODES.has(sslValue) && sslValue !== 'require') {
    pushViolation(
      'WEAK_PRODUCTION_TLS',
      'HIGH',
      'sslMode',
      `Staging requires sslMode verify-full, verify-ca, or require (received "${sslValue}")`
    );
  }

  if (typeof config.pgBouncerTransactionMode !== 'boolean') {
    pushViolation('INVALID_BOOLEAN_FLAG', 'HIGH', 'pgBouncerTransactionMode', 'pgBouncerTransactionMode must be a boolean');
  }
  if (typeof config.allowPreparedStatements !== 'boolean') {
    pushViolation('INVALID_BOOLEAN_FLAG', 'HIGH', 'allowPreparedStatements', 'allowPreparedStatements must be a boolean');
  }
  if (config.pgBouncerTransactionMode === true && config.allowPreparedStatements === true) {
    pushViolation(
      'PREPARED_STATEMENTS_UNSAFE_FOR_TX_POOL',
      'HIGH',
      'allowPreparedStatements',
      'Named prepared statements must be disabled when pgBouncerTransactionMode is true'
    );
  }

  if (
    !Number.isInteger(config.max) ||
    config.max < 1 ||
    config.max > POOL_BOUNDS.maxCeiling ||
    !Number.isInteger(config.min) ||
    config.min < POOL_BOUNDS.minFloor ||
    config.min > config.max
  ) {
    pushViolation(
      'POOL_SIZE_OUT_OF_RANGE',
      'HIGH',
      'min/max',
      `Pool bounds invalid (require 0 <= min <= max <= ${POOL_BOUNDS.maxCeiling})`
    );
  }

  if (
    !Number.isInteger(config.statementTimeoutMs) ||
    config.statementTimeoutMs < POOL_BOUNDS.statementTimeoutMinMs ||
    config.statementTimeoutMs > POOL_BOUNDS.statementTimeoutMaxMs
  ) {
    pushViolation(
      'TIMEOUT_OUT_OF_RANGE',
      'HIGH',
      'statementTimeoutMs',
      `statementTimeoutMs must be integer in ${POOL_BOUNDS.statementTimeoutMinMs}..${POOL_BOUNDS.statementTimeoutMaxMs}`
    );
  }

  if (
    !Number.isInteger(config.lockTimeoutMs) ||
    config.lockTimeoutMs < POOL_BOUNDS.lockTimeoutMinMs ||
    config.lockTimeoutMs > POOL_BOUNDS.lockTimeoutMaxMs
  ) {
    pushViolation(
      'TIMEOUT_OUT_OF_RANGE',
      'HIGH',
      'lockTimeoutMs',
      `lockTimeoutMs must be integer in ${POOL_BOUNDS.lockTimeoutMinMs}..${POOL_BOUNDS.lockTimeoutMaxMs}`
    );
  }

  if (
    !Number.isInteger(config.idleInTransactionTimeoutMs) ||
    config.idleInTransactionTimeoutMs < POOL_BOUNDS.idleInTxTimeoutMinMs ||
    config.idleInTransactionTimeoutMs > POOL_BOUNDS.idleInTxTimeoutMaxMs
  ) {
    pushViolation(
      'TIMEOUT_OUT_OF_RANGE',
      'HIGH',
      'idleInTransactionTimeoutMs',
      `idleInTransactionTimeoutMs must be integer in ${POOL_BOUNDS.idleInTxTimeoutMinMs}..${POOL_BOUNDS.idleInTxTimeoutMaxMs}`
    );
  }

  let redactedTarget: string | null = null;
  if (config.dsn !== undefined) {
    const parsedDsn = parseAndRedactPgDsn(config.dsn);
    if (!parsedDsn.ok) {
      pushViolation('INVALID_DSN', 'CRITICAL', 'dsn', redactDsnSecrets(parsedDsn.reason));
    } else {
      redactedTarget = parsedDsn.redactedTarget;
      if (parsedDsn.querySslMode && sslValue && parsedDsn.querySslMode !== sslValue) {
        pushViolation(
          'INVALID_SSL_MODE',
          'HIGH',
          'dsn.sslmode',
          `DSN sslmode "${parsedDsn.querySslMode}" conflicts with pool sslMode "${sslValue}"`
        );
      }
    }
  }

  const valid = violations.length === 0;
  const canonicalReceiptInput = [
    valid ? 'VALID' : 'INVALID',
    envValue ?? 'INVALID_ENV',
    sslValue ?? 'INVALID_SSL',
    String(config.min),
    String(config.max),
    String(config.statementTimeoutMs),
    String(config.lockTimeoutMs),
    String(config.idleInTransactionTimeoutMs),
    String(config.pgBouncerTransactionMode),
    String(config.allowPreparedStatements),
    redactedTarget ?? 'NO_DSN',
    violations.map((v) => `${v.code}:${v.field}`).sort().join(','),
  ].join('|');

  const configReceiptSha256 = crypto.createHash('sha256').update(canonicalReceiptInput, 'utf8').digest('hex');

  return Object.freeze({
    valid,
    redactedTarget,
    violations: Object.freeze(violations),
    configReceiptSha256,
  });
}

function stripSqlComments(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--.*$/gm, ' ');
}

/**
 * Scans SQL statements for PgBouncer transaction-pooling tenant bleed or session-bound locking primitives.
 */
export function scanSqlForPoolingBleed(rawSql: string): SqlBleedScanResult {
  const violations: PolicyViolation[] = [];
  if (typeof rawSql !== 'string' || rawSql.trim().length === 0) {
    return Object.freeze({ safe: true, violations: Object.freeze([]) });
  }

  const sql = stripSqlComments(rawSql);

  // 1. Detect `SET [SESSION] app.<key> ...` without `SET LOCAL app.<key> ...`
  const setGucRe = /\bSET\s+(?:(LOCAL|SESSION)\s+)?(app\.[A-Za-z0-9_]+)(?:\s*=|\s+TO\b)/gi;
  let match: RegExpExecArray | null = setGucRe.exec(sql);
  while (match !== null) {
    const scopeKw = match[1] ? match[1].toUpperCase() : 'SESSION_DEFAULT';
    const gucName = match[2];
    if (!isAllowedTenantGuc(gucName)) {
      violations.push(
        Object.freeze({
          code: 'UNKNOWN_TENANT_GUC',
          severity: 'HIGH',
          field: 'sql',
          message: 'Unrecognized tenant GUC name for SET statement',
        })
      );
    }
    if (scopeKw !== 'LOCAL') {
      violations.push(
        Object.freeze({
          code: 'UNSAFE_SESSION_GUC_SET',
          severity: 'CRITICAL',
          field: 'sql',
          message: `Session-scoped SET ${gucName} leaks across PgBouncer transactions; use SET LOCAL ${gucName}`,
        })
      );
    }
    match = setGucRe.exec(sql);
  }

  // 2. Detect `set_config('app....', <expr>, false)` (3rd argument must strictly be `true`)
  const setConfigRe = /\bset_config\s*\(\s*'([^']+)'\s*,[^,]+,\s*([^)]+)\)/gi;
  let cfgMatch: RegExpExecArray | null = setConfigRe.exec(sql);
  while (cfgMatch !== null) {
    const gucName = cfgMatch[1].trim();
    const isLocalArg = cfgMatch[2].trim().toLowerCase();
    if (gucName.startsWith('app.') && !isAllowedTenantGuc(gucName)) {
      violations.push(
        Object.freeze({
          code: 'UNKNOWN_TENANT_GUC',
          severity: 'HIGH',
          field: 'sql',
          message: 'Unrecognized tenant GUC name for set_config()',
        })
      );
    }
    if (gucName.startsWith('app.') && isLocalArg !== 'true') {
      violations.push(
        Object.freeze({
          code: 'UNSAFE_SESSION_SET_CONFIG',
          severity: 'CRITICAL',
          field: 'sql',
          message: `set_config('${gucName}', ..., ${isLocalArg}) must pass is_local=true under PgBouncer`,
        })
      );
    }
    cfgMatch = setConfigRe.exec(sql);
  }

  // 3. Detect LISTEN / NOTIFY statements (session-bound)
  if (/\b(?:LISTEN|NOTIFY)\s+[A-Za-z_][A-Za-z0-9_]*/i.test(sql)) {
    violations.push(
      Object.freeze({
        code: 'UNSAFE_LISTEN_NOTIFY',
        severity: 'HIGH',
        field: 'sql',
        message: 'LISTEN/NOTIFY relies on persistent session affinity incompatible with PgBouncer transaction mode',
      })
    );
  }

  // 4. Detect session-level pg_advisory_lock* while permitting pg_advisory_xact_lock*
  if (/\bpg_(?:try_)?advisory_lock(?:_shared)?\s*\(/i.test(sql)) {
    violations.push(
      Object.freeze({
        code: 'UNSAFE_SESSION_ADVISORY_LOCK',
        severity: 'CRITICAL',
        field: 'sql',
        message: 'Session-scoped pg_advisory_lock*() leaks under PgBouncer; use pg_advisory_xact_lock*()',
      })
    );
  }

  return Object.freeze({
    safe: violations.length === 0,
    violations: Object.freeze(violations),
  });
}
