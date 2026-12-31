/**
 * AtithiOps V14.84 — Pack W45 Fail-Closed Production Environment Startup Guard
 *
 * Validates critical runtime environment invariants before accepting traffic:
 *   1. Fails closed without a valid `postgres://` / `postgresql://` `DATABASE_URL`.
 *   2. Refuses `postgres` or other superuser database roles in runtime `DATABASE_URL`.
 *   3. Refuses missing, weak (< 32 chars / low-entropy), or placeholder `SESSION_SECRET`.
 *   4. Refuses active `DEBUG` or `DEV_WORKBENCH` flags when `NODE_ENV=production`.
 *   5. NEVER echoes or leaks secret values, credentials, or raw DSNs in error messages.
 */

export const MIN_SESSION_SECRET_LENGTH = 32;
export const MIN_SECRET_UNIQUE_CHARS = 8;

const FORBIDDEN_DB_SUPERUSERS = new Set([
  'postgres',
  'pgadmin',
  'rdsadmin',
  'supabase_admin',
  'cloudsqlsuperuser',
  'azure_superuser',
  'root',
  'admin',
]);

const PLACEHOLDER_SECRET_SUBSTRINGS = [
  'changeme',
  'placeholder',
  'replace_me',
  'replace-with',
  'your_secret',
  'your-secret',
  'example',
  'default_secret',
  'dev_secret',
  'dev-secret',
  'test_secret',
  'test-secret',
  'demo_secret',
  'demo-secret',
  'insecure',
  'todo',
  '12345678',
  'abcdefgh',
];

export type StartupViolationCode =
  | 'DATABASE_URL_MISSING'
  | 'DATABASE_URL_INVALID'
  | 'SUPERUSER_DSN_FORBIDDEN'
  | 'SESSION_SECRET_MISSING'
  | 'WEAK_SESSION_SECRET'
  | 'PLACEHOLDER_SESSION_SECRET'
  | 'DEBUG_FLAG_FORBIDDEN_IN_PROD'
  | 'DEV_WORKBENCH_FORBIDDEN_IN_PROD';

export interface StartupInvariantViolation {
  code: StartupViolationCode;
  envKey: string;
  message: string;
}

export type StartupGuardResult =
  | {
      ok: true;
      nodeEnv: string;
      checkedInvariants: readonly string[];
    }
  | {
      ok: false;
      error: 'PROD_STARTUP_INVARIANT_FAILED';
      nodeEnv: string;
      violations: StartupInvariantViolation[];
      message: string;
    };

function isFlagEnabled(raw: string | undefined): boolean {
  if (typeof raw !== 'string') return false;
  const normalized = raw.trim().toLowerCase();
  if (!normalized) return false;
  return !['0', 'false', 'off', 'no'].includes(normalized);
}

function classifySecretWeakness(secret: string | undefined): StartupViolationCode | null {
  if (typeof secret !== 'string' || secret.trim().length === 0) {
    return 'SESSION_SECRET_MISSING';
  }
  const trimmed = secret.trim();
  const lower = trimmed.toLowerCase();

  for (const needle of PLACEHOLDER_SECRET_SUBSTRINGS) {
    if (lower.includes(needle)) {
      return 'PLACEHOLDER_SESSION_SECRET';
    }
  }

  if (trimmed.length < MIN_SESSION_SECRET_LENGTH) {
    return 'WEAK_SESSION_SECRET';
  }

  if (new Set(trimmed).size < MIN_SECRET_UNIQUE_CHARS) {
    return 'WEAK_SESSION_SECRET';
  }

  return null;
}

/**
 * Validates all production environment startup invariants without ever leaking
 * secret values or DSN credentials in returned violations or messages.
 */
export function validateProdEnvStartup(
  env: Readonly<Record<string, string | undefined>>
): StartupGuardResult {
  const safeEnv = env && typeof env === 'object' ? env : {};
  const nodeEnv = String(safeEnv.NODE_ENV ?? '').trim() || 'unset';
  const isProd = nodeEnv.toLowerCase() === 'production';
  const violations: StartupInvariantViolation[] = [];

  // 1 & 2. DATABASE_URL presence, URL validity, and non-superuser role check
  const rawDsn = typeof safeEnv.DATABASE_URL === 'string' ? safeEnv.DATABASE_URL.trim() : '';
  if (!rawDsn) {
    violations.push({
      code: 'DATABASE_URL_MISSING',
      envKey: 'DATABASE_URL',
      message: 'DATABASE_URL is required for durable PostgreSQL persistence.',
    });
  } else {
    let parsedUrl: URL | null = null;
    try {
      parsedUrl = new URL(rawDsn);
    } catch {
      parsedUrl = null;
    }

    if (
      !parsedUrl ||
      (parsedUrl.protocol !== 'postgres:' && parsedUrl.protocol !== 'postgresql:') ||
      !parsedUrl.hostname
    ) {
      violations.push({
        code: 'DATABASE_URL_INVALID',
        envKey: 'DATABASE_URL',
        message: 'DATABASE_URL must be a valid postgres:// or postgresql:// connection URI.',
      });
    } else {
      let decodedUser = '';
      try {
        decodedUser = decodeURIComponent(parsedUrl.username || '').trim().toLowerCase();
      } catch {
        decodedUser = (parsedUrl.username || '').trim().toLowerCase();
      }

      if (!decodedUser || FORBIDDEN_DB_SUPERUSERS.has(decodedUser)) {
        violations.push({
          code: 'SUPERUSER_DSN_FORBIDDEN',
          envKey: 'DATABASE_URL',
          message:
            'DATABASE_URL must use a least-privilege runtime database role (postgres/superuser DSN forbidden).',
        });
      }
    }
  }

  // 3. SESSION_SECRET strength & placeholder check (never echo secret value)
  const secretIssue = classifySecretWeakness(safeEnv.SESSION_SECRET);
  if (secretIssue === 'SESSION_SECRET_MISSING') {
    violations.push({
      code: 'SESSION_SECRET_MISSING',
      envKey: 'SESSION_SECRET',
      message: 'SESSION_SECRET is required and cannot be empty.',
    });
  } else if (secretIssue === 'PLACEHOLDER_SESSION_SECRET') {
    violations.push({
      code: 'PLACEHOLDER_SESSION_SECRET',
      envKey: 'SESSION_SECRET',
      message: 'SESSION_SECRET matches a forbidden placeholder pattern; provide a CSPRNG secret.',
    });
  } else if (secretIssue === 'WEAK_SESSION_SECRET') {
    violations.push({
      code: 'WEAK_SESSION_SECRET',
      envKey: 'SESSION_SECRET',
      message: `SESSION_SECRET must be at least ${MIN_SESSION_SECRET_LENGTH} characters with >= ${MIN_SECRET_UNIQUE_CHARS} distinct characters.`,
    });
  }

  // 4. DEBUG / DEV_WORKBENCH flags forbidden in NODE_ENV=production
  if (isProd) {
    if (isFlagEnabled(safeEnv.DEBUG)) {
      violations.push({
        code: 'DEBUG_FLAG_FORBIDDEN_IN_PROD',
        envKey: 'DEBUG',
        message: 'DEBUG must not be enabled when NODE_ENV=production.',
      });
    }

    for (const devKey of ['DEV_WORKBENCH', 'VITE_DEV_WORKBENCH', 'ENABLE_DEV_WORKBENCH'] as const) {
      if (isFlagEnabled(safeEnv[devKey])) {
        violations.push({
          code: 'DEV_WORKBENCH_FORBIDDEN_IN_PROD',
          envKey: devKey,
          message: `${devKey} must not be enabled when NODE_ENV=production.`,
        });
      }
    }
  }

  if (violations.length > 0) {
    const summaryCodes = violations.map((v) => `${v.code}(${v.envKey})`).join(', ');
    return {
      ok: false,
      error: 'PROD_STARTUP_INVARIANT_FAILED',
      nodeEnv,
      violations,
      message: `Startup blocked by ${violations.length} security invariant violation(s): ${summaryCodes}.`,
    };
  }

  return {
    ok: true,
    nodeEnv,
    checkedInvariants: [
      'DATABASE_URL_PRESENT',
      'NON_SUPERUSER_RUNTIME_DSN',
      'STRONG_SESSION_SECRET',
      'PROD_DEBUG_AND_WORKBENCH_DISABLED',
    ],
  };
}

/**
 * Throws a sanitized Error (never containing secret values or DSN credentials) when any
 * startup invariant fails.
 */
export function assertProdEnvStartupOrThrow(
  env: Readonly<Record<string, string | undefined>>
): void {
  const result = validateProdEnvStartup(env);
  if (!result.ok) {
    const err = new Error(result.message);
    err.name = result.error;
    throw err;
  }
}
