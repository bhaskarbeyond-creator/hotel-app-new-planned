/**
 * V4 External Vendor Credential Gatekeeper (Zero-Dependency, Fail-Closed).
 * Guards all 5 external operational integrations:
 *   - RAZORPAYX_PAYOUT
 *   - EPFO_ESIC_FILING
 *   - WHATSAPP_SMS_OTP
 *   - EKYC_VERIFICATION
 *   - GST_TALLY_SYNC
 *
 * Guarantees:
 *   1. Missing or placeholder credentials / webhook secrets -> 503 PROVIDER_UNCONFIGURED
 *   2. Sandbox keys or sandbox flags in NODE_ENV=production -> 503 SANDBOX_KEY_IN_PROD
 *   3. Synthetic/fake UTR, TRRN, ESIC challan, or GST IRN generation blocked when unconfigured
 *   4. Zero raw secret values ever appear in error payloads, gate outputs, or logs
 */

export type ExternalVendorProvider =
  | 'RAZORPAYX_PAYOUT'
  | 'EPFO_ESIC_FILING'
  | 'WHATSAPP_SMS_OTP'
  | 'EKYC_VERIFICATION'
  | 'GST_TALLY_SYNC';

export type ExternalReferenceKind =
  | 'UTR'
  | 'TRRN'
  | 'ESIC_CHALLAN'
  | 'OTP_RECEIPT'
  | 'EKYC_REF'
  | 'GST_IRN';

export type VendorGateFailureCode =
  | 'PROVIDER_UNCONFIGURED'
  | 'SANDBOX_KEY_IN_PROD'
  | 'FAKE_REFERENCE_BLOCKED';

export interface VendorEnvSpec {
  readonly provider: ExternalVendorProvider;
  readonly displayName: string;
  readonly requiredCredentialKeys: readonly string[];
  readonly requiredWebhookKeys: readonly string[];
  readonly secretValueKeys: readonly string[];
  readonly sandboxBooleanFlags: readonly string[];
  readonly sandboxKeyPrefixes: readonly string[];
  readonly requiredLiveKeyPrefix?: Readonly<{ key: string; prefix: string }>;
  readonly blockedSyntheticRefs: readonly ExternalReferenceKind[];
}

export type EnvRecord = Readonly<Record<string, string | undefined>>;

export interface VendorGateSuccess {
  readonly ok: true;
  readonly status: 200;
  readonly code: 'PROVIDER_READY';
  readonly provider: ExternalVendorProvider;
  readonly environmentMode: 'PRODUCTION' | 'SANDBOX' | 'NON_PROD_LIVE';
  readonly allowRealExecution: true;
  readonly allowSyntheticReference: false;
  readonly configuredKeys: readonly string[];
  readonly message: string;
}

export interface VendorGateFailure {
  readonly ok: false;
  readonly status: 503;
  readonly code: VendorGateFailureCode;
  readonly provider: ExternalVendorProvider;
  readonly missingKeys: readonly string[];
  readonly placeholderKeys: readonly string[];
  readonly flaggedKeys: readonly string[];
  readonly allowRealExecution: false;
  readonly allowSyntheticReference: false;
  readonly message: string;
}

export type VendorGateResult = VendorGateSuccess | VendorGateFailure;

export interface VendorHttpErrorPayload {
  readonly status: 503;
  readonly headers: {
    readonly 'Cache-Control': 'no-store';
    readonly 'Content-Type': 'application/json';
  };
  readonly body: {
    readonly error: VendorGateFailureCode;
    readonly code: VendorGateFailureCode;
    readonly provider: ExternalVendorProvider;
    readonly missingKeys: readonly string[];
    readonly placeholderKeys: readonly string[];
    readonly flaggedKeys: readonly string[];
    readonly message: string;
  };
}

export interface VendorAuditSummary {
  readonly nodeEnv: string;
  readonly allReady: boolean;
  readonly readyCount: number;
  readonly blockedCount: number;
  readonly providers: Readonly<Record<ExternalVendorProvider, VendorGateResult>>;
}

export const ALL_EXTERNAL_VENDOR_PROVIDERS: readonly ExternalVendorProvider[] =
  Object.freeze([
    'RAZORPAYX_PAYOUT',
    'EPFO_ESIC_FILING',
    'WHATSAPP_SMS_OTP',
    'EKYC_VERIFICATION',
    'GST_TALLY_SYNC',
  ]);

export const VENDOR_ENV_SPECS: Readonly<
  Record<ExternalVendorProvider, VendorEnvSpec>
> = Object.freeze({
  RAZORPAYX_PAYOUT: Object.freeze({
    provider: 'RAZORPAYX_PAYOUT',
    displayName: 'RazorpayX Payouts',
    requiredCredentialKeys: Object.freeze([
      'RAZORPAYX_KEY_ID',
      'RAZORPAYX_KEY_SECRET',
      'RAZORPAYX_ACCOUNT_NUMBER',
    ]),
    requiredWebhookKeys: Object.freeze(['RAZORPAY_WEBHOOK_SECRET']),
    secretValueKeys: Object.freeze([
      'RAZORPAYX_KEY_SECRET',
      'RAZORPAY_WEBHOOK_SECRET',
    ]),
    sandboxBooleanFlags: Object.freeze([
      'RAZORPAYX_SANDBOX_MODE',
      'PAYMENT_PROVIDER_MODE',
    ]),
    sandboxKeyPrefixes: Object.freeze(['rzp_test_', 'rzpx_test_', 'sandbox_']),
    requiredLiveKeyPrefix: Object.freeze({
      key: 'RAZORPAYX_KEY_ID',
      prefix: 'rzp_live_',
    }),
    blockedSyntheticRefs: Object.freeze(['UTR'] as const),
  }),
  EPFO_ESIC_FILING: Object.freeze({
    provider: 'EPFO_ESIC_FILING',
    displayName: 'EPFO / ESIC Statutory Filing',
    requiredCredentialKeys: Object.freeze([
      'EPFO_ESTABLISHMENT_ID',
      'EPFO_API_CLIENT_ID',
      'EPFO_API_CLIENT_SECRET',
      'ESIC_EMPLOYER_CODE',
    ]),
    requiredWebhookKeys: Object.freeze(['EPFO_WEBHOOK_SECRET']),
    secretValueKeys: Object.freeze([
      'EPFO_API_CLIENT_SECRET',
      'EPFO_WEBHOOK_SECRET',
    ]),
    sandboxBooleanFlags: Object.freeze([
      'EPFO_SANDBOX_MODE',
      'ESIC_SANDBOX_MODE',
    ]),
    sandboxKeyPrefixes: Object.freeze(['epfo_test_', 'esic_test_', 'uat_']),
    blockedSyntheticRefs: Object.freeze(['TRRN', 'ESIC_CHALLAN'] as const),
  }),
  WHATSAPP_SMS_OTP: Object.freeze({
    provider: 'WHATSAPP_SMS_OTP',
    displayName: 'WhatsApp Cloud & SMS OTP',
    requiredCredentialKeys: Object.freeze([
      'WHATSAPP_ACCESS_TOKEN',
      'WHATSAPP_PHONE_NUMBER_ID',
      'SMS_OTP_API_KEY',
    ]),
    requiredWebhookKeys: Object.freeze([
      'WHATSAPP_APP_SECRET',
      'WHATSAPP_WEBHOOK_VERIFY_TOKEN',
    ]),
    secretValueKeys: Object.freeze([
      'WHATSAPP_ACCESS_TOKEN',
      'SMS_OTP_API_KEY',
      'WHATSAPP_APP_SECRET',
      'WHATSAPP_WEBHOOK_VERIFY_TOKEN',
    ]),
    sandboxBooleanFlags: Object.freeze([
      'WHATSAPP_SANDBOX_MODE',
      'SMS_OTP_SANDBOX_MODE',
    ]),
    sandboxKeyPrefixes: Object.freeze(['wa_test_', 'sms_test_', 'sandbox_']),
    blockedSyntheticRefs: Object.freeze(['OTP_RECEIPT'] as const),
  }),
  EKYC_VERIFICATION: Object.freeze({
    provider: 'EKYC_VERIFICATION',
    displayName: 'Worker eKYC Verification',
    requiredCredentialKeys: Object.freeze([
      'EKYC_PROVIDER_API_KEY',
      'EKYC_PROVIDER_API_SECRET',
      'EKYC_AGENCY_CODE',
    ]),
    requiredWebhookKeys: Object.freeze(['EKYC_WEBHOOK_SECRET']),
    secretValueKeys: Object.freeze([
      'EKYC_PROVIDER_API_KEY',
      'EKYC_PROVIDER_API_SECRET',
      'EKYC_WEBHOOK_SECRET',
    ]),
    sandboxBooleanFlags: Object.freeze(['EKYC_SANDBOX_MODE']),
    sandboxKeyPrefixes: Object.freeze(['ekyc_test_', 'kyc_sandbox_', 'test_']),
    blockedSyntheticRefs: Object.freeze(['EKYC_REF'] as const),
  }),
  GST_TALLY_SYNC: Object.freeze({
    provider: 'GST_TALLY_SYNC',
    displayName: 'GSTN GSP & Tally Ledger Sync',
    requiredCredentialKeys: Object.freeze([
      'GSTN_GSP_CLIENT_ID',
      'GSTN_GSP_CLIENT_SECRET',
      'GSTN_TAXPAYER_GSTIN',
      'TALLY_CONNECTOR_TOKEN',
    ]),
    requiredWebhookKeys: Object.freeze(['GSTN_WEBHOOK_SECRET']),
    secretValueKeys: Object.freeze([
      'GSTN_GSP_CLIENT_SECRET',
      'TALLY_CONNECTOR_TOKEN',
      'GSTN_WEBHOOK_SECRET',
    ]),
    sandboxBooleanFlags: Object.freeze([
      'GSTN_SANDBOX_MODE',
      'TALLY_SANDBOX_MODE',
    ]),
    sandboxKeyPrefixes: Object.freeze(['gst_test_', 'gsp_sandbox_', 'tally_test_']),
    blockedSyntheticRefs: Object.freeze(['GST_IRN'] as const),
  }),
});

const PLACEHOLDER_PATTERNS: readonly RegExp[] = [
  /^changeme$/i,
  /^replace[_-]?me/i,
  /^replace[_-]?with/i,
  /^your[_-]/i,
  /^placeholder/i,
  /^example([_-]|$)/i,
  /^dummy([_-]|$)/i,
  /^mock([_-]|$)/i,
  /^fake([_-]|$)/i,
  /^sample([_-]|$)/i,
  /^todo$/i,
  /^tbd$/i,
  /^x{4,}$/i,
  /^0{6,}$/,
  /^<[^>]+>$/,
  /^\$\{[^}]+\}$/,
];

export function isPlaceholderCredential(
  rawValue: string | undefined,
  options?: { isSecret?: boolean }
): boolean {
  if (typeof rawValue !== 'string') return false;
  const trimmed = rawValue.trim();
  if (!trimmed) return false;
  for (const pattern of PLACEHOLDER_PATTERNS) {
    if (pattern.test(trimmed)) return true;
  }
  const lower = trimmed.toLowerCase();
  if (
    lower.includes('placeholder') ||
    lower.includes('changeme') ||
    lower.includes('replace_with') ||
    lower.includes('mock_sandbox')
  ) {
    return true;
  }
  if (options?.isSecret && trimmed.length < 8) {
    return true;
  }
  return false;
}

function getProviderSpec(provider: ExternalVendorProvider): VendorEnvSpec {
  const spec = VENDOR_ENV_SPECS[provider];
  if (!spec) {
    throw new RangeError(`Unknown external vendor provider: ${String(provider)}`);
  }
  return spec;
}

function isProductionEnv(env: EnvRecord): boolean {
  const raw = typeof env.NODE_ENV === 'string' ? env.NODE_ENV.trim().toLowerCase() : '';
  return raw === 'production';
}

function isTruthyFlag(rawValue: string | undefined): boolean {
  if (typeof rawValue !== 'string') return false;
  const normalized = rawValue.trim().toLowerCase();
  return (
    normalized === '1' ||
    normalized === 'true' ||
    normalized === 'yes' ||
    normalized === 'on' ||
    normalized === 'mock_sandbox' ||
    normalized === 'sandbox'
  );
}

export function evaluateVendorCredentialGate(
  provider: ExternalVendorProvider,
  env: EnvRecord
): VendorGateResult {
  const spec = getProviderSpec(provider);
  const allRequired = [...spec.requiredCredentialKeys, ...spec.requiredWebhookKeys];
  const secretSet = new Set(spec.secretValueKeys);

  const missingKeys: string[] = [];
  const placeholderKeys: string[] = [];
  const configuredKeys: string[] = [];

  for (const key of allRequired) {
    const raw = env[key];
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    if (!trimmed) {
      missingKeys.push(key);
      continue;
    }
    if (isPlaceholderCredential(trimmed, { isSecret: secretSet.has(key) })) {
      placeholderKeys.push(key);
      continue;
    }
    configuredKeys.push(key);
  }

  if (missingKeys.length > 0 || placeholderKeys.length > 0) {
    return Object.freeze({
      ok: false,
      status: 503,
      code: 'PROVIDER_UNCONFIGURED',
      provider,
      missingKeys: Object.freeze(missingKeys),
      placeholderKeys: Object.freeze(placeholderKeys),
      flaggedKeys: Object.freeze([]),
      allowRealExecution: false,
      allowSyntheticReference: false,
      message: `${spec.displayName} is unconfigured; real execution and synthetic references are blocked until valid credentials are provisioned.`,
    });
  }

  const flaggedKeys: string[] = [];

  for (const flagKey of spec.sandboxBooleanFlags) {
    if (isTruthyFlag(env[flagKey])) {
      flaggedKeys.push(flagKey);
    }
  }

  if (
    provider === 'WHATSAPP_SMS_OTP' &&
    isProductionEnv(env) &&
    typeof env.WHATSAPP_PRODUCTION_ENABLED === 'string' &&
    env.WHATSAPP_PRODUCTION_ENABLED.trim().toLowerCase() === 'false'
  ) {
    flaggedKeys.push('WHATSAPP_PRODUCTION_ENABLED');
  }

  for (const key of allRequired) {
    const lowerVal = (env[key] ?? '').trim().toLowerCase();
    for (const prefix of spec.sandboxKeyPrefixes) {
      if (lowerVal.startsWith(prefix)) {
        flaggedKeys.push(key);
        break;
      }
    }
  }

  const isProd = isProductionEnv(env);
  if (isProd && spec.requiredLiveKeyPrefix) {
    const { key, prefix } = spec.requiredLiveKeyPrefix;
    const val = (env[key] ?? '').trim();
    if (!val.startsWith(prefix) && !flaggedKeys.includes(key)) {
      flaggedKeys.push(key);
    }
  }

  if (isProd && flaggedKeys.length > 0) {
    return Object.freeze({
      ok: false,
      status: 503,
      code: 'SANDBOX_KEY_IN_PROD',
      provider,
      missingKeys: Object.freeze([]),
      placeholderKeys: Object.freeze([]),
      flaggedKeys: Object.freeze(flaggedKeys),
      allowRealExecution: false,
      allowSyntheticReference: false,
      message: `${spec.displayName} rejected sandbox configuration in production environment.`,
    });
  }

  return Object.freeze({
    ok: true,
    status: 200,
    code: 'PROVIDER_READY',
    provider,
    environmentMode: isProd
      ? 'PRODUCTION'
      : flaggedKeys.length > 0
        ? 'SANDBOX'
        : 'NON_PROD_LIVE',
    allowRealExecution: true,
    allowSyntheticReference: false,
    configuredKeys: Object.freeze(configuredKeys),
    message: `${spec.displayName} credentials verified.`,
  });
}

export function guardSyntheticReferenceGeneration(input: {
  provider: ExternalVendorProvider;
  referenceKind: ExternalReferenceKind;
  env: EnvRecord;
  isSyntheticFallback?: boolean;
}): VendorGateResult {
  const spec = getProviderSpec(input.provider);
  const gate = evaluateVendorCredentialGate(input.provider, input.env);
  if (!gate.ok) {
    return gate;
  }

  if (input.isSyntheticFallback !== false && spec.blockedSyntheticRefs.includes(input.referenceKind)) {
    return Object.freeze({
      ok: false,
      status: 503,
      code: 'FAKE_REFERENCE_BLOCKED',
      provider: input.provider,
      missingKeys: Object.freeze([]),
      placeholderKeys: Object.freeze([]),
      flaggedKeys: Object.freeze([input.referenceKind]),
      allowRealExecution: false,
      allowSyntheticReference: false,
      message: `Synthetic ${input.referenceKind} generation is disabled for ${spec.displayName}; only upstream provider receipts are permitted.`,
    });
  }

  return gate;
}

export function buildVendorGateHttpError(
  failure: VendorGateFailure
): VendorHttpErrorPayload {
  return Object.freeze({
    status: 503,
    headers: Object.freeze({
      'Cache-Control': 'no-store' as const,
      'Content-Type': 'application/json' as const,
    }),
    body: Object.freeze({
      error: failure.code,
      code: failure.code,
      provider: failure.provider,
      missingKeys: failure.missingKeys,
      placeholderKeys: failure.placeholderKeys,
      flaggedKeys: failure.flaggedKeys,
      message: failure.message,
    }),
  });
}

export function auditAllVendorCredentialGates(env: EnvRecord): VendorAuditSummary {
  const providers = {} as Record<ExternalVendorProvider, VendorGateResult>;
  let readyCount = 0;

  for (const provider of ALL_EXTERNAL_VENDOR_PROVIDERS) {
    const res = evaluateVendorCredentialGate(provider, env);
    providers[provider] = res;
    if (res.ok) readyCount += 1;
  }

  return Object.freeze({
    nodeEnv: typeof env.NODE_ENV === 'string' && env.NODE_ENV.trim() ? env.NODE_ENV.trim() : 'unset',
    allReady: readyCount === ALL_EXTERNAL_VENDOR_PROVIDERS.length,
    readyCount,
    blockedCount: ALL_EXTERNAL_VENDOR_PROVIDERS.length - readyCount,
    providers: Object.freeze(providers),
  });
}

export function redactSensitiveGateOutput(rawMessage: string, env: EnvRecord): string {
  let scrubbed = rawMessage;
  for (const provider of ALL_EXTERNAL_VENDOR_PROVIDERS) {
    const spec = VENDOR_ENV_SPECS[provider];
    for (const key of [...spec.requiredCredentialKeys, ...spec.requiredWebhookKeys]) {
      const val = typeof env[key] === 'string' ? env[key]!.trim() : '';
      if (val.length >= 6 && scrubbed.includes(val)) {
        scrubbed = scrubbed.split(val).join(`[REDACTED:${key}]`);
      }
    }
  }
  return scrubbed;
}
