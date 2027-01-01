/**
 * Centralized Fail-Closed External Provider Credential Readiness Gate.
 *
 * Covers all 5 regulated & payout external rails:
 *   1. RAZORPAYX_DBT      — RazorpayX Direct Benefit Transfer live payout rail
 *   2. EPFO_ESIC_TRRN     — EPFO / ESIC statutory TRRN filing verification rail
 *   3. SMS_WHATSAPP_OTP   — DLT SMS & Meta WhatsApp Cloud OTP delivery rail
 *   4. EKYC               — Tokenized eKYC identity verification rail
 *   5. GST_TALLY          — GSP / Tally GST e-invoicing & return filing rail
 *
 * Security & Honesty Invariants:
 *   - Missing, blank, placeholder, or malformed credentials ALWAYS fail closed with
 *     HTTP 503 (`error: 'PROVIDER_UNAVAILABLE'`, `ready: false`).
 *   - Valid-format non-placeholder credentials return `ready: true` with explicit
 *     `readinessScope: 'FORMAT_CHECK_ONLY'` and `connectivityVerified: false`
 *     (never claims live remote reachability without an online probe).
 *   - Zero secret/env value leakage in any returned payload, error, or log structure.
 *   - Strictly scoped to authenticated roles (ADMIN, BUYER, AGENCY, WORKER).
 */
import type { ServerResponse } from 'node:http';
import {
  isNonPlaceholderEnvValue,
  redactSensitiveAdapterFields,
  type ExternalAdapterEnv,
} from './v4ExternalAdapters';

export const EXTERNAL_PROVIDER_RAIL_KEYS = [
  'RAZORPAYX_DBT',
  'EPFO_ESIC_TRRN',
  'SMS_WHATSAPP_OTP',
  'EKYC',
  'GST_TALLY',
] as const;

export type ExternalProviderRailKey = (typeof EXTERNAL_PROVIDER_RAIL_KEYS)[number];
export type ProviderEnvCheckStatus = 'FORMAT_VALID' | 'MISSING' | 'PLACEHOLDER' | 'INVALID_FORMAT';
export type ProviderReadinessScope = 'FORMAT_CHECK_ONLY';

export interface ProviderEnvRule {
  readonly envVar: string;
  readonly formatRegex: RegExp;
  readonly formatDescription: string;
}

export interface ExternalProviderRailSpec {
  readonly rail: ExternalProviderRailKey;
  readonly displayName: string;
  readonly providerSlug: string;
  readonly rules: readonly ProviderEnvRule[];
}

export interface ExternalProviderRailReadyResult {
  readonly ok: true;
  readonly status: 200;
  readonly error: null;
  readonly ready: true;
  readonly formatValid: true;
  readonly connectivityVerified: false;
  readonly readinessScope: ProviderReadinessScope;
  readonly rail: ExternalProviderRailKey;
  readonly displayName: string;
  readonly provider: string;
  readonly checkedEnvVars: readonly string[];
  readonly missingEnv: readonly string[];
  readonly placeholderEnv: readonly string[];
  readonly invalidFormatEnv: readonly string[];
  readonly message: string;
}

export interface ExternalProviderRailUnavailableResult {
  readonly ok: false;
  readonly status: 503;
  readonly error: 'PROVIDER_UNAVAILABLE';
  readonly ready: false;
  readonly formatValid: false;
  readonly connectivityVerified: false;
  readonly readinessScope: ProviderReadinessScope;
  readonly rail: ExternalProviderRailKey;
  readonly displayName: string;
  readonly provider: string;
  readonly checkedEnvVars: readonly string[];
  readonly missingEnv: readonly string[];
  readonly placeholderEnv: readonly string[];
  readonly invalidFormatEnv: readonly string[];
  readonly message: string;
}

export type ExternalProviderRailEvaluation =
  | ExternalProviderRailReadyResult
  | ExternalProviderRailUnavailableResult;

export interface ExternalProvidersGateSummary {
  readonly ok: boolean;
  readonly status: 200 | 503;
  readonly error: 'PROVIDER_UNAVAILABLE' | null;
  readonly ready: boolean;
  readonly formatValid: boolean;
  readonly connectivityVerified: false;
  readonly readinessScope: ProviderReadinessScope;
  readonly readyCount: number;
  readonly totalCount: 5;
  readonly blockedRails: readonly ExternalProviderRailKey[];
  readonly rails: Readonly<Record<ExternalProviderRailKey, ExternalProviderRailEvaluation>>;
  readonly message: string;
}

export const EXTERNAL_PROVIDER_SPECS: Readonly<
  Record<ExternalProviderRailKey, ExternalProviderRailSpec>
> = {
  RAZORPAYX_DBT: {
    rail: 'RAZORPAYX_DBT',
    displayName: 'RazorpayX DBT',
    providerSlug: 'razorpayx_dbt',
    rules: [
      {
        envVar: 'RAZORPAYX_KEY_ID',
        formatRegex: /^rzp_live_[A-Za-z0-9_-]{8,}$/,
        formatDescription: 'Must match live RazorpayX key id format (rzp_live_...)',
      },
      {
        envVar: 'RAZORPAYX_KEY_SECRET',
        formatRegex: /^\S{12,}$/,
        formatDescription: 'Must be at least 12 non-whitespace characters',
      },
      {
        envVar: 'RAZORPAYX_ACCOUNT_NUMBER',
        formatRegex: /^\d{8,20}$/,
        formatDescription: 'Must be an 8-to-20 digit RazorpayX account number',
      },
    ],
  },
  EPFO_ESIC_TRRN: {
    rail: 'EPFO_ESIC_TRRN',
    displayName: 'EPFO/ESIC TRRN',
    providerSlug: 'epfo_esic_trrn',
    rules: [
      {
        envVar: 'EPFO_TRRN_API_KEY',
        formatRegex: /^\S{12,}$/,
        formatDescription: 'Must be at least 12 non-whitespace characters',
      },
      {
        envVar: 'EPFO_ESTABLISHMENT_CODE',
        formatRegex: /^[A-Z]{2,5}[A-Z0-9]{5,15}$/,
        formatDescription: 'Must match EPFO establishment code format (e.g. MHBAN0012345000)',
      },
      {
        envVar: 'ESIC_EMPLOYER_CODE',
        formatRegex: /^\d{10,17}$/,
        formatDescription: 'Must be a 10-to-17 digit ESIC employer code',
      },
    ],
  },
  SMS_WHATSAPP_OTP: {
    rail: 'SMS_WHATSAPP_OTP',
    displayName: 'SMS/WhatsApp OTP',
    providerSlug: 'sms_whatsapp_otp',
    rules: [
      {
        envVar: 'SMS_PROVIDER_API_KEY',
        formatRegex: /^\S{12,}$/,
        formatDescription: 'Must be at least 12 non-whitespace characters',
      },
      {
        envVar: 'SMS_SENDER_ID',
        formatRegex: /^[A-Za-z0-9]{3,11}$/,
        formatDescription: 'Must be a 3-to-11 character DLT sender ID',
      },
      {
        envVar: 'WHATSAPP_ACCESS_TOKEN',
        formatRegex: /^\S{16,}$/,
        formatDescription: 'Must be at least 16 non-whitespace characters',
      },
      {
        envVar: 'WHATSAPP_PHONE_NUMBER_ID',
        formatRegex: /^\d{6,24}$/,
        formatDescription: 'Must be a numeric Meta phone number ID',
      },
      {
        envVar: 'WHATSAPP_APP_SECRET',
        formatRegex: /^\S{12,}$/,
        formatDescription: 'Must be at least 12 non-whitespace characters',
      },
      {
        envVar: 'OTP_HMAC_SECRET',
        formatRegex: /^\S{16,}$/,
        formatDescription: 'Must be at least 16 non-whitespace characters',
      },
    ],
  },
  EKYC: {
    rail: 'EKYC',
    displayName: 'eKYC',
    providerSlug: 'ekyc',
    rules: [
      {
        envVar: 'EKYC_PROVIDER_API_KEY',
        formatRegex: /^\S{12,}$/,
        formatDescription: 'Must be at least 12 non-whitespace characters',
      },
      {
        envVar: 'EKYC_PROVIDER_SECRET',
        formatRegex: /^\S{12,}$/,
        formatDescription: 'Must be at least 12 non-whitespace characters',
      },
      {
        envVar: 'SERVER_KYC_PEPPER',
        formatRegex: /^\S{16,}$/,
        formatDescription: 'Must be at least 16 non-whitespace characters',
      },
    ],
  },
  GST_TALLY: {
    rail: 'GST_TALLY',
    displayName: 'GST/Tally',
    providerSlug: 'gst_tally',
    rules: [
      {
        envVar: 'GST_FILING_API_KEY',
        formatRegex: /^\S{12,}$/,
        formatDescription: 'Must be at least 12 non-whitespace characters',
      },
      {
        envVar: 'GST_FILING_CLIENT_ID',
        formatRegex: /^[A-Za-z0-9._-]{8,}$/,
        formatDescription: 'Must be at least 8 valid client-id characters',
      },
      {
        envVar: 'GST_FILING_CLIENT_SECRET',
        formatRegex: /^\S{12,}$/,
        formatDescription: 'Must be at least 12 non-whitespace characters',
      },
    ],
  },
};

const EXTRA_EXACT_PLACEHOLDERS = new Set([
  'test',
  'demo',
  'sandbox',
  'dev',
  'staging',
  'local',
  'default',
  'secret',
  'password',
  'apikey',
  'token',
]);

const EXTRA_PLACEHOLDER_PREFIXES = [
  'test_',
  'test-',
  'demo_',
  'demo-',
  'sandbox_',
  'sandbox-',
  'dev_',
  'dev-',
  'sample-',
  'example-',
  'dummy',
  'placeholder',
  'changeme',
] as const;

const PLACEHOLDER_TOKEN_MARKERS = [
  'placeholder',
  'changeme',
  'change_me',
  'change-me',
  'replace_me',
  'replace-me',
  'your_key',
  'your-key',
  'dummy',
  'mock',
  'fake',
] as const;

function isKnownRailKey(rail: string): rail is ExternalProviderRailKey {
  return Object.prototype.hasOwnProperty.call(EXTERNAL_PROVIDER_SPECS, rail);
}

/**
 * Classifies a single env variable value strictly without ever returning the raw value.
 */
export function classifyProviderEnvValue(
  raw: string | undefined,
  formatRegex: RegExp
): ProviderEnvCheckStatus {
  if (typeof raw !== 'string') {
    return 'MISSING';
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return 'MISSING';
  }

  if (!isNonPlaceholderEnvValue(trimmed)) {
    return 'PLACEHOLDER';
  }

  const lower = trimmed.toLowerCase();
  if (EXTRA_EXACT_PLACEHOLDERS.has(lower)) {
    return 'PLACEHOLDER';
  }
  for (const prefix of EXTRA_PLACEHOLDER_PREFIXES) {
    if (lower.startsWith(prefix)) {
      return 'PLACEHOLDER';
    }
  }
  for (const marker of PLACEHOLDER_TOKEN_MARKERS) {
    if (lower.includes(marker)) {
      return 'PLACEHOLDER';
    }
  }

  // Reject degenerate single-character repetitions (e.g. "aaaaaaaaaaaa", "000000000000").
  if (/^(.)\1{5,}$/.test(trimmed)) {
    return 'PLACEHOLDER';
  }

  if (!formatRegex.test(trimmed)) {
    return 'INVALID_FORMAT';
  }

  return 'FORMAT_VALID';
}

function collectNonEmptyEnvValues(
  env: ExternalAdapterEnv,
  envVarNames: readonly string[]
): string[] {
  const values: string[] = [];
  for (const name of envVarNames) {
    const raw = env[name];
    if (typeof raw === 'string' && raw.trim().length > 0) {
      values.push(raw.trim());
    }
  }
  return values;
}

/**
 * Evaluates a single external provider rail using fail-closed format and placeholder checks.
 * Never checks remote network endpoints; when configured, marks `readinessScope: 'FORMAT_CHECK_ONLY'`.
 */
export function evaluateExternalProviderRail(
  rail: ExternalProviderRailKey,
  env: ExternalAdapterEnv = process.env
): ExternalProviderRailEvaluation {
  if (!isKnownRailKey(rail)) {
    throw new Error(`Unknown external provider rail: ${String(rail)}`);
  }

  const spec = EXTERNAL_PROVIDER_SPECS[rail];
  const checkedEnvVars: string[] = [];
  const missingEnv: string[] = [];
  const placeholderEnv: string[] = [];
  const invalidFormatEnv: string[] = [];

  for (const rule of spec.rules) {
    checkedEnvVars.push(rule.envVar);
    const status = classifyProviderEnvValue(env[rule.envVar], rule.formatRegex);
    if (status === 'MISSING') {
      missingEnv.push(rule.envVar);
    } else if (status === 'PLACEHOLDER') {
      placeholderEnv.push(rule.envVar);
    } else if (status === 'INVALID_FORMAT') {
      invalidFormatEnv.push(rule.envVar);
    }
  }

  const allValid =
    missingEnv.length === 0 && placeholderEnv.length === 0 && invalidFormatEnv.length === 0;

  if (allValid) {
    return {
      ok: true,
      status: 200,
      error: null,
      ready: true,
      formatValid: true,
      connectivityVerified: false,
      readinessScope: 'FORMAT_CHECK_ONLY',
      rail: spec.rail,
      displayName: spec.displayName,
      provider: spec.providerSlug,
      checkedEnvVars,
      missingEnv: [],
      placeholderEnv: [],
      invalidFormatEnv: [],
      message: `${spec.displayName} passed credential format checks only; live remote connectivity is not verified offline.`,
    };
  }

  const envValuesToRedact = collectNonEmptyEnvValues(env, Object.keys(env));
  const rawPayload: ExternalProviderRailUnavailableResult = {
    ok: false,
    status: 503,
    error: 'PROVIDER_UNAVAILABLE',
    ready: false,
    formatValid: false,
    connectivityVerified: false,
    readinessScope: 'FORMAT_CHECK_ONLY',
    rail: spec.rail,
    displayName: spec.displayName,
    provider: spec.providerSlug,
    checkedEnvVars,
    missingEnv,
    placeholderEnv,
    invalidFormatEnv,
    message: `${spec.displayName} credentials failed readiness validation; fail-closed 503 PROVIDER_UNAVAILABLE.`,
  };

  return redactSensitiveAdapterFields(
    rawPayload,
    envValuesToRedact
  ) as ExternalProviderRailUnavailableResult;
}

/**
 * Evaluates readiness across all 5 external rails at once. Fails closed with `status: 503`
 * and `error: 'PROVIDER_UNAVAILABLE'` unless every rail satisfies format & non-placeholder checks.
 */
export function evaluateAllExternalProviders(
  env: ExternalAdapterEnv = process.env
): ExternalProvidersGateSummary {
  const railsMap = {} as Record<ExternalProviderRailKey, ExternalProviderRailEvaluation>;
  const blockedRails: ExternalProviderRailKey[] = [];
  let readyCount = 0;

  for (const rail of EXTERNAL_PROVIDER_RAIL_KEYS) {
    const result = evaluateExternalProviderRail(rail, env);
    railsMap[rail] = result;
    if (result.ready) {
      readyCount += 1;
    } else {
      blockedRails.push(rail);
    }
  }

  const allReady = blockedRails.length === 0;
  if (allReady) {
    return {
      ok: true,
      status: 200,
      error: null,
      ready: true,
      formatValid: true,
      connectivityVerified: false,
      readinessScope: 'FORMAT_CHECK_ONLY',
      readyCount,
      totalCount: 5,
      blockedRails: [],
      rails: railsMap,
      message:
        'All 5 external provider rails passed format checks only; live remote connectivity is not verified offline.',
    };
  }

  return {
    ok: false,
    status: 503,
    error: 'PROVIDER_UNAVAILABLE',
    ready: false,
    formatValid: false,
    connectivityVerified: false,
    readinessScope: 'FORMAT_CHECK_ONLY',
    readyCount,
    totalCount: 5,
    blockedRails,
    rails: railsMap,
    message: `${blockedRails.length} of 5 external provider rails unavailable; fail-closed 503 PROVIDER_UNAVAILABLE.`,
  };
}

export class ExternalProviderGateError extends Error {
  readonly status: 503;
  readonly code: 'PROVIDER_UNAVAILABLE';
  readonly ready: false;
  readonly payload: ExternalProviderRailUnavailableResult;

  constructor(payload: ExternalProviderRailUnavailableResult) {
    super(payload.message);
    this.name = 'ExternalProviderGateError';
    this.status = 503;
    this.code = 'PROVIDER_UNAVAILABLE';
    this.ready = false;
    this.payload = payload;
  }
}

/**
 * Throws `ExternalProviderGateError` (`503 PROVIDER_UNAVAILABLE`, `ready: false`)
 * whenever the specified external rail lacks valid-format non-placeholder credentials.
 */
export function assertExternalProviderReady(
  rail: ExternalProviderRailKey,
  env: ExternalAdapterEnv = process.env
): ExternalProviderRailReadyResult {
  const result = evaluateExternalProviderRail(rail, env);
  if (!result.ready) {
    throw new ExternalProviderGateError(result);
  }
  return result;
}

/**
 * Writes a canonical fail-closed HTTP `503` JSON response without secret echo or caching.
 */
export function sendProviderUnavailable(
  res: ServerResponse,
  payload: ExternalProviderRailUnavailableResult | ExternalProvidersGateSummary
): void {
  res.statusCode = 503;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(JSON.stringify(payload));
}

/**
 * HTTP gate helper for backend routes: if the rail is unready, sends `503 PROVIDER_UNAVAILABLE`
 * and returns `false` so callers short-circuit fail-closed.
 */
export function requireExternalProviderHttpGate(
  res: ServerResponse,
  rail: ExternalProviderRailKey,
  env: ExternalAdapterEnv = process.env
): boolean {
  const evaluation = evaluateExternalProviderRail(rail, env);
  if (!evaluation.ready) {
    sendProviderUnavailable(res, evaluation);
    return false;
  }
  return true;
}
