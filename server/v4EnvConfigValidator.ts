/**
 * AtithiOps V4 — Fail-Closed Production Environment & Secret Schema Validator
 *
 * Guarantees:
 *   1. ZERO module-import side effects (never reads `process.env` at import time).
 *   2. Fail-closed production validation of distinct >= 32-byte non-placeholder
 *      cryptographic secrets for Session, Cookie Session, HMAC, and CSRF.
 *   3. Cross-key secret reuse detection using in-memory SHA-256 comparison
 *      without ever storing, returning, or printing secret values.
 *   4. Strict `DATABASE_URL` validation requiring TLS (`sslmode=require|verify-ca|verify-full`
 *      or `PGSSLMODE`) in production and rejecting placeholder/empty credentials.
 *   5. Strict `ALLOWED_ORIGINS` validation requiring exact HTTPS origins in production
 *      and rejecting wildcards (`*`), paths, queries, fragments, userinfo, and `null`.
 *   6. Explicit status reporting for all 5 optional external rails:
 *      `RazorpayX`, `EPFO/ESIC`, `SMS/OTP`, `eKYC`, `GST/Tally` — strictly key names
 *      and readiness statuses only, NEVER secret values.
 */

import crypto from 'node:crypto';

export const DEFAULT_MIN_SECRET_BYTES = 32;
export const STRICT_PG_SSL_MODES = new Set(['require', 'verify-ca', 'verify-full']);
export const INSECURE_PG_SSL_MODES = new Set(['disable', 'allow', 'prefer', 'no-verify']);

export type RuntimeEnvMode = 'production' | 'development' | 'test';
export type ValidationSeverity = 'error' | 'warn';

export type RequiredSecretSlotId = 'session' | 'cookie' | 'hmac' | 'csrf';

export type OptionalRailId =
  | 'RAZORPAYX'
  | 'EPFO_ESIC'
  | 'SMS_OTP'
  | 'EKYC'
  | 'GST_TALLY';

export type OptionalRailStatus =
  | 'DISABLED_UNCONFIGURED'
  | 'PARTIALLY_CONFIGURED'
  | 'CONFIGURED';

export type EnvValidationCode =
  | 'INVALID_NODE_ENV'
  | 'VITE_SECRET_KEY_FORBIDDEN'
  | 'SECRET_MISSING'
  | 'SECRET_TOO_SHORT'
  | 'SECRET_PLACEHOLDER'
  | 'SECRET_LOW_ENTROPY'
  | 'SECRET_REUSED'
  | 'DATABASE_URL_MISSING'
  | 'DATABASE_URL_INVALID'
  | 'DATABASE_PASSWORD_MISSING'
  | 'DATABASE_PASSWORD_PLACEHOLDER'
  | 'DATABASE_SSL_REQUIRED'
  | 'DATABASE_SSL_INSECURE'
  | 'ALLOWED_ORIGINS_MISSING'
  | 'ALLOWED_ORIGINS_WILDCARD_FORBIDDEN'
  | 'ALLOWED_ORIGINS_INVALID_URL'
  | 'ALLOWED_ORIGINS_NOT_EXACT_ORIGIN'
  | 'ALLOWED_ORIGINS_HTTP_FORBIDDEN'
  | 'ALLOWED_ORIGINS_DUPLICATE'
  | 'RAIL_PARTIALLY_CONFIGURED'
  | 'RAIL_PLACEHOLDER_SECRET'
  | 'RAIL_INVALID_FORMAT';

export interface EnvValidationIssue {
  readonly level: ValidationSeverity;
  readonly code: EnvValidationCode;
  readonly key: string;
  readonly message: string;
}

export interface RequiredSecretSpec {
  readonly slot: RequiredSecretSlotId;
  readonly label: string;
  readonly primaryEnvKey: string;
  readonly aliasEnvKeys: readonly string[];
}

export const REQUIRED_SECRET_SPECS: readonly RequiredSecretSpec[] = Object.freeze([
  {
    slot: 'session',
    label: 'Session Signing Secret',
    primaryEnvKey: 'SESSION_SECRET',
    aliasEnvKeys: [],
  },
  {
    slot: 'cookie',
    label: 'Cookie Session Secret',
    primaryEnvKey: 'PRODUCT_SESSION_SECRET',
    aliasEnvKeys: ['COOKIE_SECRET'],
  },
  {
    slot: 'hmac',
    label: 'HMAC Signing Secret',
    primaryEnvKey: 'OTP_HMAC_SECRET',
    aliasEnvKeys: ['HMAC_SECRET', 'AUDIT_HMAC_SECRET'],
  },
  {
    slot: 'csrf',
    label: 'CSRF Protection Secret',
    primaryEnvKey: 'CSRF_SECRET',
    aliasEnvKeys: ['CSRF_HMAC_SECRET'],
  },
]);

export const ADDITIONAL_SECRET_ENV_KEYS: readonly string[] = Object.freeze([
  'ADMIN_MFA_ENC_KEY',
  'OVERRIDE_SIGNING_SECRET',
  'QR_SIGNING_SECRET',
  'SERVER_KYC_PEPPER',
  'INTERNAL_API_TOKEN',
  'GM25_WEBHOOK_SECRET',
  'GM25_RATE_LIMIT_SALT',
  'GM25_METRICS_TOKEN',
  'RAZORPAY_KEY_SECRET',
  'RAZORPAY_WEBHOOK_SECRET',
  'RAZORPAY_PAYMENTS_WEBHOOK_SECRET',
  'RAZORPAYX_KEY_SECRET',
  'RAZORPAYX_WEBHOOK_SECRET',
  'EPFO_ESIC_CLIENT_SECRET',
  'DIGILOCKER_CLIENT_SECRET',
  'WHATSAPP_APP_SECRET',
  'WHATSAPP_ACCESS_TOKEN',
]);

export interface ExternalRailSpec {
  readonly railId: OptionalRailId;
  readonly displayName: string;
  readonly requiredEnvKeys: readonly string[];
  readonly indicatorEnvKeys: readonly string[];
  readonly optionalEnvKeys: readonly string[];
  readonly secretEnvKeys: readonly string[];
  readonly legalSignOffEnvKey: string;
}

export const EXTERNAL_RAIL_SPECS: readonly ExternalRailSpec[] = Object.freeze([
  {
    railId: 'RAZORPAYX',
    displayName: 'RazorpayX',
    requiredEnvKeys: [
      'RAZORPAYX_KEY_ID',
      'RAZORPAYX_KEY_SECRET',
      'RAZORPAYX_ACCOUNT_NUMBER',
    ],
    indicatorEnvKeys: [
      'RAZORPAYX_KEY_ID',
      'RAZORPAYX_KEY_SECRET',
      'RAZORPAYX_ACCOUNT_NUMBER',
      'RAZORPAYX_WEBHOOK_SECRET',
    ],
    optionalEnvKeys: ['RAZORPAYX_WEBHOOK_SECRET'],
    secretEnvKeys: ['RAZORPAYX_KEY_SECRET', 'RAZORPAYX_WEBHOOK_SECRET'],
    legalSignOffEnvKey: 'PROVIDER_LEGAL_SIGNOFF_RAZORPAYX_DBT',
  },
  {
    railId: 'EPFO_ESIC',
    displayName: 'EPFO/ESIC',
    requiredEnvKeys: [
      'EPFO_ESIC_CLIENT_ID',
      'EPFO_ESIC_CLIENT_SECRET',
      'EPFO_ESTABLISHMENT_CODE',
    ],
    indicatorEnvKeys: [
      'EPFO_ESIC_CLIENT_ID',
      'EPFO_ESIC_CLIENT_SECRET',
      'EPFO_ESTABLISHMENT_CODE',
      'ESIC_EMPLOYER_CODE',
    ],
    optionalEnvKeys: ['ESIC_EMPLOYER_CODE'],
    secretEnvKeys: ['EPFO_ESIC_CLIENT_SECRET'],
    legalSignOffEnvKey: 'PROVIDER_LEGAL_SIGNOFF_EPFO_ESIC',
  },
  {
    railId: 'SMS_OTP',
    displayName: 'SMS/OTP',
    requiredEnvKeys: [
      'SMS_OTP_PROVIDER_KEY',
      'SMS_OTP_SENDER_ID',
      'OTP_HMAC_SECRET',
    ],
    // OTP_HMAC_SECRET is shared with core HMAC slot; only treat SMS_OTP as active/partial
    // when SMS delivery env keys are present so disabled SMS/OTP stays DISABLED_UNCONFIGURED.
    indicatorEnvKeys: ['SMS_OTP_PROVIDER_KEY', 'SMS_OTP_SENDER_ID'],
    optionalEnvKeys: [],
    secretEnvKeys: ['SMS_OTP_PROVIDER_KEY', 'OTP_HMAC_SECRET'],
    legalSignOffEnvKey: 'PROVIDER_LEGAL_SIGNOFF_SMS_OTP',
  },
  {
    railId: 'EKYC',
    displayName: 'eKYC',
    requiredEnvKeys: ['DIGILOCKER_CLIENT_ID', 'DIGILOCKER_CLIENT_SECRET'],
    indicatorEnvKeys: ['DIGILOCKER_CLIENT_ID', 'DIGILOCKER_CLIENT_SECRET'],
    optionalEnvKeys: ['SERVER_KYC_PEPPER'],
    secretEnvKeys: ['DIGILOCKER_CLIENT_SECRET', 'SERVER_KYC_PEPPER'],
    legalSignOffEnvKey: 'PROVIDER_LEGAL_SIGNOFF_DIGILOCKER_EKYC',
  },
  {
    railId: 'GST_TALLY',
    displayName: 'GST/Tally',
    requiredEnvKeys: ['GST_TALLY_PROVIDER_KEY', 'GST_TALLY_GSTIN'],
    indicatorEnvKeys: ['GST_TALLY_PROVIDER_KEY', 'GST_TALLY_GSTIN'],
    optionalEnvKeys: [],
    secretEnvKeys: ['GST_TALLY_PROVIDER_KEY'],
    legalSignOffEnvKey: 'PROVIDER_LEGAL_SIGNOFF_GST_TALLY',
  },
]);

export interface SecretSlotReport {
  readonly slot: RequiredSecretSlotId;
  readonly label: string;
  readonly resolvedEnvKey: string | null;
  readonly valid: boolean;
  readonly byteLengthPresent: boolean;
  readonly meetsMinBytes: boolean;
}

export interface DatabaseConfigReport {
  readonly configured: boolean;
  readonly valid: boolean;
  readonly sslRequired: boolean;
  readonly sslSatisfied: boolean;
  readonly sslMode: string | null;
  readonly hostPresent: boolean;
}

export interface AllowedOriginsReport {
  readonly configured: boolean;
  readonly valid: boolean;
  readonly origins: readonly string[];
}

export interface ExternalRailReport {
  readonly railId: OptionalRailId;
  readonly displayName: string;
  readonly status: OptionalRailStatus;
  readonly enabled: boolean;
  readonly configuredKeys: readonly string[];
  readonly missingKeys: readonly string[];
  readonly placeholderKeys: readonly string[];
  readonly legalSignOffPresent: boolean;
}

export interface EnvValidationOptions {
  readonly mode?: RuntimeEnvMode;
  readonly minSecretBytes?: number;
  readonly requireDatabaseInDev?: boolean;
}

export interface EnvValidationReport {
  readonly valid: boolean;
  readonly mode: RuntimeEnvMode;
  readonly minSecretBytes: number;
  readonly secrets: readonly SecretSlotReport[];
  readonly database: DatabaseConfigReport;
  readonly allowedOrigins: AllowedOriginsReport;
  readonly externalRails: readonly ExternalRailReport[];
  readonly errors: readonly EnvValidationIssue[];
  readonly warnings: readonly EnvValidationIssue[];
  readonly summary: string;
}

const PLACEHOLDER_EXACT_OR_TOKEN_RE =
  /^(changeme|change[_-]?me|placeholder|todo|tbd|fixme|replace[_-]?me|set[_-]?me|your[_-].*|<.*>|\$\{.*\}|example|sample|dummy|fake|default|secret|password|passwd|insecure|dev[_-]?only|local[_-]?dev|test[_-]?secret|dev[_-]?secret|null|undefined|none|empty)$/i;

const PLACEHOLDER_SUBSTRING_RE =
  /(changeme|replace_me|replace-me|placeholder|your_secret|your-secret|example_secret|dummy_secret)/i;

const GSTIN_FORMAT_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export function isPlaceholderSecretValue(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return true;
  if (PLACEHOLDER_EXACT_OR_TOKEN_RE.test(trimmed)) return true;
  if (PLACEHOLDER_SUBSTRING_RE.test(trimmed)) return true;
  return false;
}

function hasLowEntropySecret(trimmed: string): boolean {
  // Single repeated character (e.g., "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")
  if (/^(.)\1+$/.test(trimmed)) return true;
  // Fewer than 6 distinct characters in a >= 32-byte key signals synthetic padding
  const uniqueChars = new Set(trimmed).size;
  if (uniqueChars < 6) return true;
  // Strictly ascending/descending ASCII runs of length >= 24
  let monotonicRun = 1;
  for (let i = 1; i < trimmed.length; i += 1) {
    const diff = trimmed.charCodeAt(i) - trimmed.charCodeAt(i - 1);
    if (diff === 1 || diff === -1) {
      monotonicRun += 1;
      if (monotonicRun >= 24) return true;
    } else {
      monotonicRun = 1;
    }
  }
  return false;
}

function resolveMode(
  env: Record<string, string | undefined>,
  explicitMode?: RuntimeEnvMode
): { mode: RuntimeEnvMode; invalidRawNodeEnv: boolean } {
  if (explicitMode) {
    return { mode: explicitMode, invalidRawNodeEnv: false };
  }
  const raw = env.NODE_ENV?.trim().toLowerCase();
  if (!raw || raw === 'development' || raw === 'dev') {
    return { mode: 'development', invalidRawNodeEnv: false };
  }
  if (raw === 'test') {
    return { mode: 'test', invalidRawNodeEnv: false };
  }
  if (raw === 'production' || raw === 'prod') {
    return { mode: 'production', invalidRawNodeEnv: false };
  }
  return { mode: 'production', invalidRawNodeEnv: true };
}

function resolveSecretSlotKey(
  env: Record<string, string | undefined>,
  spec: RequiredSecretSpec
): { envKey: string | null; value: string | null } {
  const candidates = [spec.primaryEnvKey, ...spec.aliasEnvKeys];
  for (const key of candidates) {
    const raw = env[key];
    if (typeof raw === 'string' && raw.trim().length > 0) {
      return { envKey: key, value: raw.trim() };
    }
  }
  return { envKey: null, value: null };
}

function sha256DigestHex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function parseTruthiness(raw: string | undefined): boolean {
  if (typeof raw !== 'string') return false;
  const v = raw.trim().toLowerCase();
  return v === 'true' || v === '1' || v === 'approved' || v === 'yes';
}

function validateDatabaseConfig(
  env: Record<string, string | undefined>,
  mode: RuntimeEnvMode,
  requireDatabaseInDev: boolean,
  issues: EnvValidationIssue[]
): DatabaseConfigReport {
  const isProd = mode === 'production';
  const rawDbUrl = env.DATABASE_URL?.trim() ?? '';
  const rawPgSslMode = env.PGSSLMODE?.trim().toLowerCase() ?? '';

  if (!rawDbUrl) {
    issues.push({
      level: isProd || requireDatabaseInDev ? 'error' : 'warn',
      code: 'DATABASE_URL_MISSING',
      key: 'DATABASE_URL',
      message: isProd
        ? 'DATABASE_URL must be configured in production.'
        : 'DATABASE_URL is not configured; PostgreSQL persistence is unavailable.',
    });
    return {
      configured: false,
      valid: !isProd && !requireDatabaseInDev,
      sslRequired: isProd,
      sslSatisfied: false,
      sslMode: rawPgSslMode || null,
      hostPresent: false,
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawDbUrl);
  } catch {
    issues.push({
      level: 'error',
      code: 'DATABASE_URL_INVALID',
      key: 'DATABASE_URL',
      message: 'DATABASE_URL is not a valid connection URL (value redacted).',
    });
    return {
      configured: true,
      valid: false,
      sslRequired: isProd,
      sslSatisfied: false,
      sslMode: rawPgSslMode || null,
      hostPresent: false,
    };
  }

  const protocolValid = parsed.protocol === 'postgres:' || parsed.protocol === 'postgresql:';
  const hostname = parsed.hostname.trim();
  const dbName = parsed.pathname.replace(/^\/+/, '').trim();
  if (!protocolValid || !hostname || !dbName) {
    issues.push({
      level: 'error',
      code: 'DATABASE_URL_INVALID',
      key: 'DATABASE_URL',
      message:
        'DATABASE_URL must use postgres:// or postgresql:// with a valid host and database name.',
    });
    return {
      configured: true,
      valid: false,
      sslRequired: isProd,
      sslSatisfied: false,
      sslMode: rawPgSslMode || null,
      hostPresent: Boolean(hostname),
    };
  }

  let valid = true;

  // Reject missing or placeholder DB password without ever printing credentials
  const decodedPassword = parsed.password ? decodeURIComponent(parsed.password) : '';
  if (isProd && !decodedPassword.trim()) {
    valid = false;
    issues.push({
      level: 'error',
      code: 'DATABASE_PASSWORD_MISSING',
      key: 'DATABASE_URL',
      message: 'DATABASE_URL must include a non-empty password in production.',
    });
  } else if (decodedPassword.trim() && isPlaceholderSecretValue(decodedPassword)) {
    valid = false;
    issues.push({
      level: 'error',
      code: 'DATABASE_PASSWORD_PLACEHOLDER',
      key: 'DATABASE_URL',
      message: 'DATABASE_URL password uses a forbidden placeholder value.',
    });
  }

  const urlSslMode = parsed.searchParams.get('sslmode')?.trim().toLowerCase() ?? '';
  const urlSslFlag = parsed.searchParams.get('ssl')?.trim().toLowerCase() ?? '';
  const effectiveSslMode = urlSslMode || rawPgSslMode || null;

  const urlHasExplicitInsecureSsl =
    (urlSslMode !== '' && INSECURE_PG_SSL_MODES.has(urlSslMode)) ||
    urlSslFlag === 'false' ||
    urlSslFlag === '0';

  const envHasExplicitInsecureSsl =
    !urlSslMode && rawPgSslMode !== '' && INSECURE_PG_SSL_MODES.has(rawPgSslMode);

  const sslSatisfied =
    !urlHasExplicitInsecureSsl &&
    !envHasExplicitInsecureSsl &&
    ((urlSslMode !== '' && STRICT_PG_SSL_MODES.has(urlSslMode)) ||
      (rawPgSslMode !== '' && STRICT_PG_SSL_MODES.has(rawPgSslMode)));

  if (isProd) {
    if (urlHasExplicitInsecureSsl || envHasExplicitInsecureSsl) {
      valid = false;
      issues.push({
        level: 'error',
        code: 'DATABASE_SSL_INSECURE',
        key: 'DATABASE_URL',
        message:
          'DATABASE_URL disables or downgrades TLS/SSL; production requires sslmode=require, verify-ca, or verify-full.',
      });
    } else if (!sslSatisfied) {
      valid = false;
      issues.push({
        level: 'error',
        code: 'DATABASE_SSL_REQUIRED',
        key: 'DATABASE_URL',
        message:
          'Production DATABASE_URL requires TLS (set ?sslmode=require|verify-ca|verify-full or PGSSLMODE=require).',
      });
    }
  } else if (urlHasExplicitInsecureSsl || envHasExplicitInsecureSsl) {
    issues.push({
      level: 'warn',
      code: 'DATABASE_SSL_INSECURE',
      key: 'DATABASE_URL',
      message: 'Non-production DATABASE_URL has TLS disabled.',
    });
  }

  return {
    configured: true,
    valid,
    sslRequired: isProd,
    sslSatisfied,
    sslMode: effectiveSslMode,
    hostPresent: true,
  };
}

function validateAllowedOriginsConfig(
  env: Record<string, string | undefined>,
  mode: RuntimeEnvMode,
  issues: EnvValidationIssue[]
): AllowedOriginsReport {
  const isProd = mode === 'production';
  const raw = env.ALLOWED_ORIGINS?.trim() ?? '';

  if (!raw) {
    issues.push({
      level: isProd ? 'error' : 'warn',
      code: 'ALLOWED_ORIGINS_MISSING',
      key: 'ALLOWED_ORIGINS',
      message: isProd
        ? 'ALLOWED_ORIGINS must be configured with exact HTTPS origin URLs in production.'
        : 'ALLOWED_ORIGINS is empty; browser mutation origin allowlist is unset.',
    });
    return {
      configured: false,
      valid: !isProd,
      origins: [],
    };
  }

  const parts = raw
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  if (parts.length === 0) {
    issues.push({
      level: 'error',
      code: 'ALLOWED_ORIGINS_MISSING',
      key: 'ALLOWED_ORIGINS',
      message: 'ALLOWED_ORIGINS contains no origin entries.',
    });
    return {
      configured: false,
      valid: false,
      origins: [],
    };
  }

  const validOrigins: string[] = [];
  const seen = new Set<string>();
  let allValid = true;

  for (const entry of parts) {
    if (entry.includes('*')) {
      allValid = false;
      issues.push({
        level: 'error',
        code: 'ALLOWED_ORIGINS_WILDCARD_FORBIDDEN',
        key: 'ALLOWED_ORIGINS',
        message: 'Wildcard "*" entries are strictly forbidden in ALLOWED_ORIGINS.',
      });
      continue;
    }

    if (entry.toLowerCase() === 'null') {
      allValid = false;
      issues.push({
        level: 'error',
        code: 'ALLOWED_ORIGINS_INVALID_URL',
        key: 'ALLOWED_ORIGINS',
        message: 'Origin "null" is forbidden in ALLOWED_ORIGINS.',
      });
      continue;
    }

    let parsed: URL;
    try {
      parsed = new URL(entry);
    } catch {
      allValid = false;
      issues.push({
        level: 'error',
        code: 'ALLOWED_ORIGINS_INVALID_URL',
        key: 'ALLOWED_ORIGINS',
        message: 'ALLOWED_ORIGINS contains an unparseable origin URL.',
      });
      continue;
    }

    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      allValid = false;
      issues.push({
        level: 'error',
        code: 'ALLOWED_ORIGINS_INVALID_URL',
        key: 'ALLOWED_ORIGINS',
        message: `Unsupported protocol "${parsed.protocol}" in ALLOWED_ORIGINS.`,
      });
      continue;
    }

    if (isProd && parsed.protocol !== 'https:') {
      allValid = false;
      issues.push({
        level: 'error',
        code: 'ALLOWED_ORIGINS_HTTP_FORBIDDEN',
        key: 'ALLOWED_ORIGINS',
        message: `Insecure HTTP origin "${parsed.origin}" is forbidden in production ALLOWED_ORIGINS; use exact HTTPS URLs.`,
      });
      continue;
    }

    // Exact origin only: no userinfo, no path/trailing-slash, no query, no hash
    const hasEmbeddedCreds = parsed.username !== '' || parsed.password !== '';
    const hasPathQueryHash =
      parsed.pathname !== '/' ||
      parsed.search !== '' ||
      parsed.hash !== '' ||
      entry.toLowerCase() !== parsed.origin.toLowerCase();

    if (hasEmbeddedCreds || hasPathQueryHash || parsed.origin === 'null') {
      allValid = false;
      issues.push({
        level: 'error',
        code: 'ALLOWED_ORIGINS_NOT_EXACT_ORIGIN',
        key: 'ALLOWED_ORIGINS',
        message: `Entry "${parsed.origin}" in ALLOWED_ORIGINS must be an exact origin with no path, trailing slash, query, hash, or credentials.`,
      });
      continue;
    }

    const normalized = parsed.origin.toLowerCase();
    if (seen.has(normalized)) {
      allValid = false;
      issues.push({
        level: 'error',
        code: 'ALLOWED_ORIGINS_DUPLICATE',
        key: 'ALLOWED_ORIGINS',
        message: `Duplicate origin "${normalized}" in ALLOWED_ORIGINS.`,
      });
      continue;
    }

    seen.add(normalized);
    validOrigins.push(normalized);
  }

  return {
    configured: true,
    valid: allValid && validOrigins.length > 0,
    origins: validOrigins,
  };
}

function validateExternalRails(
  env: Record<string, string | undefined>,
  mode: RuntimeEnvMode,
  issues: EnvValidationIssue[]
): ExternalRailReport[] {
  const isProd = mode === 'production';
  const reports: ExternalRailReport[] = [];

  for (const spec of EXTERNAL_RAIL_SPECS) {
    const configuredKeys: string[] = [];
    const missingKeys: string[] = [];
    const placeholderKeys: string[] = [];

    const indicatorActivated = spec.indicatorEnvKeys.some((k) => {
      const v = env[k];
      return typeof v === 'string' && v.trim().length > 0;
    });

    const legalSignOffPresent = parseTruthiness(env[spec.legalSignOffEnvKey]);

    if (!indicatorActivated && !legalSignOffPresent) {
      reports.push({
        railId: spec.railId,
        displayName: spec.displayName,
        status: 'DISABLED_UNCONFIGURED',
        enabled: false,
        configuredKeys: [],
        missingKeys: [...spec.requiredEnvKeys],
        placeholderKeys: [],
        legalSignOffPresent: false,
      });
      continue;
    }

    for (const key of spec.requiredEnvKeys) {
      const raw = env[key]?.trim() ?? '';
      if (!raw) {
        missingKeys.push(key);
      } else if (isPlaceholderSecretValue(raw)) {
        placeholderKeys.push(key);
      } else {
        configuredKeys.push(key);
      }
    }

    for (const optKey of spec.optionalEnvKeys) {
      const raw = env[optKey]?.trim() ?? '';
      if (!raw) continue;
      if (isPlaceholderSecretValue(raw)) {
        placeholderKeys.push(optKey);
      } else {
        configuredKeys.push(optKey);
      }
    }

    if (placeholderKeys.length > 0) {
      issues.push({
        level: 'error',
        code: 'RAIL_PLACEHOLDER_SECRET',
        key: placeholderKeys[0],
        message: `${spec.displayName} rail has placeholder value(s) for: ${placeholderKeys.join(', ')}.`,
      });
    }

    if (spec.railId === 'GST_TALLY') {
      const rawGstin = env.GST_TALLY_GSTIN?.trim().toUpperCase() ?? '';
      if (rawGstin && !isPlaceholderSecretValue(rawGstin) && !GSTIN_FORMAT_RE.test(rawGstin)) {
        issues.push({
          level: 'error',
          code: 'RAIL_INVALID_FORMAT',
          key: 'GST_TALLY_GSTIN',
          message: 'GST_TALLY_GSTIN does not match valid 15-character Indian GSTIN format.',
        });
      }
    }

    const ready = missingKeys.length === 0 && placeholderKeys.length === 0;
    const status: OptionalRailStatus = ready ? 'CONFIGURED' : 'PARTIALLY_CONFIGURED';

    if (status === 'PARTIALLY_CONFIGURED') {
      issues.push({
        level: isProd ? 'error' : 'warn',
        code: 'RAIL_PARTIALLY_CONFIGURED',
        key: spec.railId,
        message: `${spec.displayName} rail is partially configured; missing keys: ${missingKeys.join(', ') || 'none'}.`,
      });
    }

    reports.push({
      railId: spec.railId,
      displayName: spec.displayName,
      status,
      enabled: ready,
      configuredKeys,
      missingKeys,
      placeholderKeys,
      legalSignOffPresent,
    });
  }

  return reports;
}

export class EnvConfigValidationError extends Error {
  readonly report: EnvValidationReport;

  constructor(report: EnvValidationReport) {
    const errorCodes = report.errors.map((e) => `${e.key}:${e.code}`).join(', ');
    super(`ENV_CONFIG_INVALID (${report.mode}): ${errorCodes}`);
    this.name = 'EnvConfigValidationError';
    this.report = report;
  }
}

export function formatEnvValidationSummary(report: Omit<EnvValidationReport, 'summary'>): string {
  const railLine = report.externalRails
    .map((r) => `${r.displayName}=${r.status}`)
    .join(', ');
  return [
    `EnvValidation[mode=${report.mode}, valid=${String(report.valid)}, errors=${report.errors.length}, warnings=${report.warnings.length}]`,
    `DB[configured=${String(report.database.configured)}, sslSatisfied=${String(report.database.sslSatisfied)}]`,
    `Origins[count=${report.allowedOrigins.origins.length}, valid=${String(report.allowedOrigins.valid)}]`,
    `Rails[${railLine}]`,
  ].join(' | ');
}

/**
 * Validates startup environment configuration fail-closed without side effects.
 * Never logs, stores, or interpolates any raw secret value.
 */
export function validateEnvConfig(
  env: Record<string, string | undefined> = process.env,
  options: EnvValidationOptions = {}
): EnvValidationReport {
  const { mode, invalidRawNodeEnv } = resolveMode(env, options.mode);
  const isProd = mode === 'production';
  const minSecretBytes = Math.max(
    DEFAULT_MIN_SECRET_BYTES,
    options.minSecretBytes ?? DEFAULT_MIN_SECRET_BYTES
  );
  const requireDatabaseInDev = options.requireDatabaseInDev ?? false;

  const issues: EnvValidationIssue[] = [];

  if (invalidRawNodeEnv) {
    issues.push({
      level: 'error',
      code: 'INVALID_NODE_ENV',
      key: 'NODE_ENV',
      message: 'NODE_ENV has an unrecognized value; fail-closed production enforcement applied.',
    });
  }

  // Reject any server secret mistakenly duplicated onto VITE_* browser env vars
  for (const key of Object.keys(env)) {
    if (
      key.startsWith('VITE_') &&
      /(SECRET|TOKEN|PASSWORD|PEPPER|PRIVATE_KEY|HMAC|CSRF)/i.test(key) &&
      (env[key]?.trim().length ?? 0) > 0
    ) {
      issues.push({
        level: 'error',
        code: 'VITE_SECRET_KEY_FORBIDDEN',
        key,
        message: `Forbidden browser-exposed secret key "${key}" detected.`,
      });
    }
  }

  const secretReports: SecretSlotReport[] = [];
  const digestToEnvKeys = new Map<string, string[]>();

  const registerDigest = (envKey: string, value: string): void => {
    const digest = sha256DigestHex(value);
    const existing = digestToEnvKeys.get(digest) ?? [];
    if (!existing.includes(envKey)) {
      existing.push(envKey);
      digestToEnvKeys.set(digest, existing);
    }
  };

  for (const spec of REQUIRED_SECRET_SPECS) {
    const resolved = resolveSecretSlotKey(env, spec);
    if (!resolved.envKey || resolved.value === null) {
      issues.push({
        level: isProd ? 'error' : 'warn',
        code: 'SECRET_MISSING',
        key: spec.primaryEnvKey,
        message: isProd
          ? `Required ${spec.label} (${spec.primaryEnvKey}) is missing.`
          : `Optional in ${mode}: ${spec.label} (${spec.primaryEnvKey}) is unset.`,
      });
      secretReports.push({
        slot: spec.slot,
        label: spec.label,
        resolvedEnvKey: null,
        valid: !isProd,
        byteLengthPresent: false,
        meetsMinBytes: false,
      });
      continue;
    }

    const byteLen = Buffer.byteLength(resolved.value, 'utf8');
    let slotValid = true;

    if (isPlaceholderSecretValue(resolved.value)) {
      slotValid = false;
      issues.push({
        level: 'error',
        code: 'SECRET_PLACEHOLDER',
        key: resolved.envKey,
        message: `${spec.label} (${resolved.envKey}) uses a forbidden placeholder value.`,
      });
    } else if (byteLen < minSecretBytes) {
      if (isProd) slotValid = false;
      issues.push({
        level: isProd ? 'error' : 'warn',
        code: 'SECRET_TOO_SHORT',
        key: resolved.envKey,
        message: `${spec.label} (${resolved.envKey}) must be at least ${minSecretBytes} bytes.`,
      });
    } else if (hasLowEntropySecret(resolved.value)) {
      if (isProd) slotValid = false;
      issues.push({
        level: isProd ? 'error' : 'warn',
        code: 'SECRET_LOW_ENTROPY',
        key: resolved.envKey,
        message: `${spec.label} (${resolved.envKey}) lacks sufficient character entropy.`,
      });
    }

    registerDigest(resolved.envKey, resolved.value);

    // Also inspect any simultaneously populated alias keys so alias reuse cannot hide
    for (const candidateKey of [spec.primaryEnvKey, ...spec.aliasEnvKeys]) {
      if (candidateKey === resolved.envKey) continue;
      const aliasRaw = env[candidateKey]?.trim() ?? '';
      if (aliasRaw) {
        registerDigest(candidateKey, aliasRaw);
      }
    }

    secretReports.push({
      slot: spec.slot,
      label: spec.label,
      resolvedEnvKey: resolved.envKey,
      valid: slotValid,
      byteLengthPresent: true,
      meetsMinBytes: byteLen >= minSecretBytes,
    });
  }

  // Validate any additional populated cryptographic keys for placeholders / reuse
  for (const extraKey of ADDITIONAL_SECRET_ENV_KEYS) {
    const raw = env[extraKey]?.trim() ?? '';
    if (!raw) continue;
    if (isPlaceholderSecretValue(raw)) {
      issues.push({
        level: 'error',
        code: 'SECRET_PLACEHOLDER',
        key: extraKey,
        message: `Secret key ${extraKey} uses a forbidden placeholder value.`,
      });
      continue;
    }
    registerDigest(extraKey, raw);
  }

  // Detect any shared secret material across distinct env keys (ZERO secret material leaked)
  const reusedKeysSet = new Set<string>();
  for (const keys of digestToEnvKeys.values()) {
    if (keys.length > 1) {
      for (const k of keys) reusedKeysSet.add(k);
      const sorted = [...keys].sort();
      issues.push({
        level: 'error',
        code: 'SECRET_REUSED',
        key: sorted.join(','),
        message: `Distinct secret env keys must NOT share identical values: ${sorted.join(', ')}.`,
      });
    }
  }

  const finalizedSecretReports = secretReports.map((s) =>
    s.resolvedEnvKey && reusedKeysSet.has(s.resolvedEnvKey)
      ? { ...s, valid: false }
      : s
  );

  const database = validateDatabaseConfig(env, mode, requireDatabaseInDev, issues);
  const allowedOrigins = validateAllowedOriginsConfig(env, mode, issues);
  const externalRails = validateExternalRails(env, mode, issues);

  const errors = issues.filter((i) => i.level === 'error');
  const warnings = issues.filter((i) => i.level === 'warn');
  const valid = errors.length === 0;

  const baseReport: Omit<EnvValidationReport, 'summary'> = {
    valid,
    mode,
    minSecretBytes,
    secrets: finalizedSecretReports,
    database,
    allowedOrigins,
    externalRails,
    errors,
    warnings,
  };

  return {
    ...baseReport,
    summary: formatEnvValidationSummary(baseReport),
  };
}

/**
 * Fail-closed startup assertion. Throws `EnvConfigValidationError` if configuration is invalid.
 */
export function assertStartupEnvConfig(
  env: Record<string, string | undefined> = process.env,
  options: EnvValidationOptions = {}
): EnvValidationReport {
  const report = validateEnvConfig(env, options);
  if (!report.valid) {
    throw new EnvConfigValidationError(report);
  }
  return report;
}
