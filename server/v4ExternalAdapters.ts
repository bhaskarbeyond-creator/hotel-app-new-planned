/**
 * Fail-closed External & Legal-Gated Adapter Registry (9 integration categories).
 *
 * Categories:
 *   1. RAZORPAYX_DBT      — Payment / RazorpayX Direct Benefit Transfer payouts
 *   2. SMS_OTP            — SMS / OTP transactional verification gateway
 *   3. WHATSAPP_BUSINESS  — WhatsApp Business Cloud API
 *   4. AADHAAR_EKYC       — Aadhaar / eKYC identity verification provider
 *   5. PAN_VERIFICATION   — PAN statutory tax verification provider
 *   6. GST_TALLY_FILING   — GST / Tally live return & voucher filing
 *   7. DPDP_LEGAL_EXPORT  — DPDP consent & legal data-principal export
 *   8. PUSH_FCM           — Firebase Cloud Messaging push dispatch
 *   9. EMAIL_SMTP         — Transactional SMTP email relay
 *
 * Security invariants:
 *   - Unconfigured (or blank/placeholder-configured) adapters ALWAYS fail closed with
 *     HTTP 503 `{ ok: false, error: 'PROVIDER_NOT_CONFIGURED', provider, live: false, requiresEnv }`.
 *   - NEVER returns synthetic 200 mocks when credentials are absent or unimplemented.
 *   - NEVER echoes env secret values or raw Aadhaar / PAN / OTP / bank tokens in responses.
 *   - Strictly scoped to the 4 authenticated application roles (ADMIN, BUYER, AGENCY, WORKER).
 */
import type { IncomingMessage, ServerResponse } from 'node:http';

export const EXTERNAL_ADAPTER_KEYS = [
  'RAZORPAYX_DBT',
  'SMS_OTP',
  'WHATSAPP_BUSINESS',
  'AADHAAR_EKYC',
  'PAN_VERIFICATION',
  'GST_TALLY_FILING',
  'DPDP_LEGAL_EXPORT',
  'PUSH_FCM',
  'EMAIL_SMTP',
] as const;

export type ExternalAdapterKey = (typeof EXTERNAL_ADAPTER_KEYS)[number];
export type ExternalAdapterEnv = Readonly<Record<string, string | undefined>>;

export interface ExternalAdapterSpec {
  readonly key: ExternalAdapterKey;
  readonly category: string;
  readonly provider: string;
  readonly requiresEnv: readonly string[];
  readonly legalGated: boolean;
  readonly description: string;
}

export interface ProviderNotConfiguredBody {
  readonly ok: false;
  readonly error: 'PROVIDER_NOT_CONFIGURED';
  readonly provider: string;
  readonly adapterKey: ExternalAdapterKey;
  readonly live: false;
  readonly requiresEnv: readonly string[];
}

export interface ProviderNotConfiguredResponse {
  readonly status: 503;
  readonly body: ProviderNotConfiguredBody;
}

export interface ExternalAdapterStatus {
  readonly key: ExternalAdapterKey;
  readonly category: string;
  readonly provider: string;
  readonly configured: boolean;
  readonly live: boolean;
  readonly legalGated: boolean;
  readonly requiresEnv: readonly string[];
}

export interface ExternalAdapterExecutionResult {
  readonly status: number;
  readonly body: Record<string, unknown>;
}

export const EXTERNAL_ADAPTER_SPECS: Readonly<Record<ExternalAdapterKey, ExternalAdapterSpec>> = {
  RAZORPAYX_DBT: {
    key: 'RAZORPAYX_DBT',
    category: 'Payment / RazorpayX DBT',
    provider: 'razorpayx_dbt',
    requiresEnv: ['RAZORPAYX_KEY_ID', 'RAZORPAYX_KEY_SECRET', 'RAZORPAYX_ACCOUNT_NUMBER'],
    legalGated: true,
    description: 'RazorpayX Direct Benefit Transfer payout and reconciliation rail.',
  },
  SMS_OTP: {
    key: 'SMS_OTP',
    category: 'SMS / OTP',
    provider: 'sms_otp_gateway',
    requiresEnv: ['SMS_PROVIDER_API_KEY', 'SMS_SENDER_ID', 'OTP_HMAC_SECRET'],
    legalGated: true,
    description: 'Transactional DLT-registered SMS and OTP challenge delivery.',
  },
  WHATSAPP_BUSINESS: {
    key: 'WHATSAPP_BUSINESS',
    category: 'WhatsApp Business API',
    provider: 'whatsapp_cloud_api',
    requiresEnv: ['WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_APP_SECRET'],
    legalGated: false,
    description: 'Meta WhatsApp Business Cloud API template notifications and webhooks.',
  },
  AADHAAR_EKYC: {
    key: 'AADHAAR_EKYC',
    category: 'Aadhaar / eKYC',
    provider: 'aadhaar_ekyc_gateway',
    requiresEnv: ['EKYC_PROVIDER_API_KEY', 'EKYC_PROVIDER_SECRET', 'SERVER_KYC_PEPPER'],
    legalGated: true,
    description: 'UIDAI-compliant masked eKYC verification (tokenized digest only).',
  },
  PAN_VERIFICATION: {
    key: 'PAN_VERIFICATION',
    category: 'PAN verification',
    provider: 'pan_verification_gateway',
    requiresEnv: ['PAN_VERIFICATION_API_KEY', 'PAN_VERIFICATION_SECRET', 'SERVER_KYC_PEPPER'],
    legalGated: true,
    description: 'NSDL/Protean PAN statutory status verification (tokenized digest only).',
  },
  GST_TALLY_FILING: {
    key: 'GST_TALLY_FILING',
    category: 'GST / Tally live filing',
    provider: 'gst_tally_filing',
    requiresEnv: ['GST_FILING_API_KEY', 'GST_FILING_CLIENT_ID', 'GST_FILING_CLIENT_SECRET'],
    legalGated: true,
    description: 'GSP/IRP GST e-invoicing and live Tally ledger filing bridge.',
  },
  DPDP_LEGAL_EXPORT: {
    key: 'DPDP_LEGAL_EXPORT',
    category: 'DPDP consent / legal export',
    provider: 'dpdp_legal_export',
    requiresEnv: ['DPDP_DPO_EMAIL', 'DPDP_EXPORT_SIGNING_SECRET'],
    legalGated: true,
    description: 'DPDP data-principal consent archive and signed legal export pipeline.',
  },
  PUSH_FCM: {
    key: 'PUSH_FCM',
    category: 'Push / FCM',
    provider: 'fcm_push',
    requiresEnv: ['FCM_PROJECT_ID', 'FCM_CLIENT_EMAIL', 'FCM_PRIVATE_KEY'],
    legalGated: false,
    description: 'Firebase Cloud Messaging mobile push dispatch.',
  },
  EMAIL_SMTP: {
    key: 'EMAIL_SMTP',
    category: 'Email SMTP',
    provider: 'email_smtp',
    requiresEnv: ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS'],
    legalGated: false,
    description: 'Authenticated transactional SMTP email relay.',
  },
};

const EXACT_PLACEHOLDER_VALUES = new Set([
  'changeme',
  'change-me',
  'change_me',
  'replace_me',
  'replace-me',
  'placeholder',
  'your_key_here',
  'your-key-here',
  'your_token_here',
  'your_secret_here',
  'todo',
  'tbd',
  'none',
  'null',
  'undefined',
  'dummy',
  'sample',
  'example',
  'test_key',
  'test-key',
  'mock',
  'fake',
  'disabled',
  'unconfigured',
  'unset',
  'xxx',
  'xxxx',
  '0000',
]);

const PLACEHOLDER_PREFIXES = [
  'your_',
  'your-',
  'replace_',
  'replace-',
  'placeholder',
  'changeme',
  'change_me',
  'change-me',
  'dummy_',
  'dummy-',
  'mock_',
  'mock-',
  'fake_',
  'fake-',
  'sample_',
  'example_',
] as const;

const SENSITIVE_FIELD_NAMES = new Set([
  'aadhaar',
  'aadhaarnumber',
  'aadhaartoken',
  'uid',
  'pan',
  'pannumber',
  'otp',
  'otpcode',
  'pin',
  'banktoken',
  'bankaccount',
  'accountnumber',
  'ifsc',
  'upi',
  'apikey',
  'api_key',
  'secret',
  'keysecret',
  'clientsecret',
  'accesstoken',
  'access_token',
  'refreshtoken',
  'privatekey',
  'private_key',
  'password',
  'passwd',
  'smtppass',
  'hmacsecret',
  'signingsecret',
  'pepper',
  'token',
  'authorization',
  // [V4-REDACT-ALIAS] Measured gap (server/v4ExternalMockContracts.test.ts T2-04, recorded in
  // docs/INTEGRATION_PENDING_19_TRIAGE.md §4.1): DLT / eKYC vendor payloads carry the Aadhaar under
  // `uidNumber` and the contact number under `mobile`, and the pre-fix denylist had neither, so the
  // only thing protecting them was the value-level Aadhaar pattern. Key normalisation at
  // redactSensitiveAdapterFields() lowercases and strips non-alphanumerics, so these entries also
  // cover `uid_number`, `UID Number`, `Mobile-Number`, `mobile_no` and `MSISDN`.
  'uidnumber',
  'uidno',
  'mobile',
  'mobilenumber',
  'mobno',
  'msisdn',
]);

const AADHAAR_PATTERN = /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g;
const PAN_PATTERN = /\b[A-Z]{5}\d{4}[A-Z]\b/gi;
const BEARER_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/gi;
/**
 * [V4-REDACT-URL] Measured gap (server/v4ExternalMockContracts.test.ts T5-04): the denylist above
 * drops a key literally named `token`, but an invite / OAuth / eKYC link embeds the secret as a
 * QUERY PARAMETER — `...?token=ao_sut_…`, `?access_token=…` — so the key never reached the denylist
 * and a single logged URL leaked a live credential. Only the PARAMETER VALUE is removed; the
 * parameter name and the rest of the URL survive, so the log line is still diagnosable.
 * Deliberately conservative: `?key=`/`?id=` are left alone (routinely non-secret), and the match
 * stops at `&`, `#`, whitespace or a quote so one secret cannot swallow the remainder of a line.
 */
const URL_SECRET_PARAM_PATTERN =
  /([?&](?:access[_-]?token|refresh[_-]?token|id[_-]?token|client[_-]?secret|token|otp|password|passwd|secret|api[_-]?key|signature|auth)=)[^&#\s"'<>]*/gi;

function isKnownAdapterKey(key: string): key is ExternalAdapterKey {
  return Object.prototype.hasOwnProperty.call(EXTERNAL_ADAPTER_SPECS, key);
}

/**
 * Returns `true` only when an environment variable holds a non-empty, non-placeholder string.
 */
export function isNonPlaceholderEnvValue(raw: string | undefined): boolean {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;

  if (/^<[^>]+>$/.test(trimmed) || /^\$\{[^}]+\}$/.test(trimmed) || /^\{\{[^}]+\}\}$/.test(trimmed)) {
    return false;
  }

  const lower = trimmed.toLowerCase();
  if (EXACT_PLACEHOLDER_VALUES.has(lower)) {
    return false;
  }
  for (const prefix of PLACEHOLDER_PREFIXES) {
    if (lower.startsWith(prefix)) {
      return false;
    }
  }
  if (/^x{3,}$/i.test(trimmed) || /^\*+$/.test(trimmed)) {
    return false;
  }

  return true;
}

export function getExternalAdapterSpec(key: ExternalAdapterKey): ExternalAdapterSpec {
  if (!isKnownAdapterKey(key)) {
    throw new Error(`Unknown external adapter key: ${String(key)}`);
  }
  return EXTERNAL_ADAPTER_SPECS[key];
}

export function getMissingAdapterEnvVars(
  key: ExternalAdapterKey,
  env: ExternalAdapterEnv = process.env
): readonly string[] {
  if (!isKnownAdapterKey(key)) {
    return [];
  }
  const spec = EXTERNAL_ADAPTER_SPECS[key];
  return spec.requiresEnv.filter((varName) => !isNonPlaceholderEnvValue(env[varName]));
}

export function isExternalAdapterConfigured(
  key: ExternalAdapterKey,
  env: ExternalAdapterEnv = process.env
): boolean {
  if (!isKnownAdapterKey(key)) {
    return false;
  }
  return getMissingAdapterEnvVars(key, env).length === 0;
}

export function getExternalAdapterStatus(
  key: ExternalAdapterKey,
  env: ExternalAdapterEnv = process.env
): ExternalAdapterStatus {
  const spec = getExternalAdapterSpec(key);
  const configured = isExternalAdapterConfigured(key, env);
  return {
    key: spec.key,
    category: spec.category,
    provider: spec.provider,
    configured,
    live: configured,
    legalGated: spec.legalGated,
    requiresEnv: [...spec.requiresEnv],
  };
}

export function listExternalAdapterStatuses(
  env: ExternalAdapterEnv = process.env
): readonly ExternalAdapterStatus[] {
  return EXTERNAL_ADAPTER_KEYS.map((key) => getExternalAdapterStatus(key, env));
}

export function buildProviderNotConfiguredPayload(
  key: ExternalAdapterKey
): ProviderNotConfiguredResponse {
  const spec = getExternalAdapterSpec(key);
  return {
    status: 503,
    body: {
      ok: false,
      error: 'PROVIDER_NOT_CONFIGURED',
      provider: spec.provider,
      adapterKey: spec.key,
      live: false,
      requiresEnv: [...spec.requiresEnv],
    },
  };
}

/**
 * Strips raw Aadhaar, PAN, OTP, bank tokens, and secret fields recursively so no
 * adapter response ever echoes sensitive credentials or unmasked PII.
 */
export function redactSensitiveAdapterFields(
  value: unknown,
  envValuesToRedact: readonly string[] = []
): unknown {
  if (typeof value === 'string') {
    let scrubbed = value
      .replace(AADHAAR_PATTERN, '[REDACTED_AADHAAR]')
      .replace(PAN_PATTERN, '[REDACTED_PAN]')
      .replace(BEARER_PATTERN, 'Bearer [REDACTED]')
      .replace(URL_SECRET_PARAM_PATTERN, '$1[REDACTED]');
    for (const secretVal of envValuesToRedact) {
      if (secretVal.length >= 4 && scrubbed.includes(secretVal)) {
        scrubbed = scrubbed.split(secretVal).join('[REDACTED_SECRET]');
      }
    }
    return scrubbed;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveAdapterFields(item, envValuesToRedact));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [rawKey, entryVal] of Object.entries(value as Record<string, unknown>)) {
      const normalizedKey = rawKey.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (SENSITIVE_FIELD_NAMES.has(rawKey.toLowerCase()) || SENSITIVE_FIELD_NAMES.has(normalizedKey)) {
        continue;
      }
      out[rawKey] = redactSensitiveAdapterFields(entryVal, envValuesToRedact);
    }
    return out;
  }
  return value;
}

export function sendProviderNotConfigured(
  res: ServerResponse,
  key: ExternalAdapterKey
): ProviderNotConfiguredResponse {
  const response = buildProviderNotConfiguredPayload(key);
  res.statusCode = response.status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(JSON.stringify(response.body));
  return response;
}

export type ExternalAdapterLiveExecutor = (
  input: Readonly<Record<string, unknown>>,
  spec: ExternalAdapterSpec
) => Promise<ExternalAdapterExecutionResult> | ExternalAdapterExecutionResult;

export interface ExternalAdapterRegistry {
  readonly keys: readonly ExternalAdapterKey[];
  readonly isConfigured: (key: ExternalAdapterKey) => boolean;
  readonly getStatus: (key: ExternalAdapterKey) => ExternalAdapterStatus;
  readonly listStatuses: () => readonly ExternalAdapterStatus[];
  readonly invoke: (
    key: ExternalAdapterKey,
    input?: Readonly<Record<string, unknown>>,
    liveExecutor?: ExternalAdapterLiveExecutor
  ) => Promise<ExternalAdapterExecutionResult>;
  readonly handleHttpRequest: (
    _req: IncomingMessage,
    res: ServerResponse,
    key: ExternalAdapterKey,
    input?: Readonly<Record<string, unknown>>,
    liveExecutor?: ExternalAdapterLiveExecutor
  ) => Promise<boolean>;
}

/**
 * Instantiates a fail-closed External Adapter Registry bound to `env`.
 * When any adapter is unconfigured OR no live transport executor is registered,
 * `invoke` and `handleHttpRequest` strictly fail closed with HTTP 503 `PROVIDER_NOT_CONFIGURED`.
 */
export function createExternalAdapterRegistry(
  env: ExternalAdapterEnv = process.env
): ExternalAdapterRegistry {
  const collectConfiguredEnvValues = (key: ExternalAdapterKey): string[] => {
    const spec = getExternalAdapterSpec(key);
    const values: string[] = [];
    for (const varName of spec.requiresEnv) {
      const val = env[varName]?.trim();
      if (val) values.push(val);
    }
    return values;
  };

  return {
    keys: EXTERNAL_ADAPTER_KEYS,
    isConfigured: (key) => isExternalAdapterConfigured(key, env),
    getStatus: (key) => getExternalAdapterStatus(key, env),
    listStatuses: () => listExternalAdapterStatuses(env),
    async invoke(key, input = {}, liveExecutor) {
      if (!isExternalAdapterConfigured(key, env) || typeof liveExecutor !== 'function') {
        const failClosed = buildProviderNotConfiguredPayload(key);
        return {
          status: failClosed.status,
          body: failClosed.body as unknown as Record<string, unknown>,
        };
      }
      const spec = getExternalAdapterSpec(key);
      const safeInput = redactSensitiveAdapterFields(input) as Record<string, unknown>;
      const rawResult = await liveExecutor(safeInput, spec);
      const sanitizedBody = redactSensitiveAdapterFields(
        rawResult.body,
        collectConfiguredEnvValues(key)
      ) as Record<string, unknown>;
      return {
        status: rawResult.status,
        body: sanitizedBody,
      };
    },
    async handleHttpRequest(_req, res, key, input = {}, liveExecutor) {
      const result = await this.invoke(key, input, liveExecutor);
      res.statusCode = result.status;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.end(JSON.stringify(result.body));
      return true;
    },
  };
}
