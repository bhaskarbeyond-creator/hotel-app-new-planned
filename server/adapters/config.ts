import {
  PROVIDER_IDS,
  type ProviderConfigStatus,
  type ProviderId,
  type ProviderRequirementSpec,
  type ProviderStatus,
} from './types';

/**
 * Rejects common placeholder/template strings regardless of casing.
 */
export const PLACEHOLDER_SECRET_REGEX = /^(changeme|placeholder|todo|your[_-].*|<.*>)$/i;

export const PROVIDER_REQUIREMENTS: Readonly<Record<ProviderId, ProviderRequirementSpec>> = {
  RAZORPAY_PAYMENTS: {
    providerId: 'RAZORPAY_PAYMENTS',
    displayName: 'Razorpay Payments (Buyer Escrow / Invoicing)',
    requiredEnvKeys: [
      'RAZORPAY_KEY_ID',
      'RAZORPAY_KEY_SECRET',
      'RAZORPAY_PAYMENTS_WEBHOOK_SECRET',
    ],
    legalSignOffEnvKey: 'PROVIDER_LEGAL_SIGNOFF_RAZORPAY_PAYMENTS',
    payoutRail: 'NOT_APPLICABLE',
  },
  RAZORPAYX_DBT: {
    providerId: 'RAZORPAYX_DBT',
    displayName: 'RazorpayX Direct Bank Transfer (Worker DBT)',
    requiredEnvKeys: [
      'RAZORPAYX_KEY_ID',
      'RAZORPAYX_KEY_SECRET',
      'RAZORPAYX_ACCOUNT_NUMBER',
    ],
    legalSignOffEnvKey: 'PROVIDER_LEGAL_SIGNOFF_RAZORPAYX_DBT',
    payoutRail: 'DIRECT_BANK_DBT',
  },
  META_WHATSAPP: {
    providerId: 'META_WHATSAPP',
    displayName: 'Meta WhatsApp Cloud API',
    requiredEnvKeys: [
      'WHATSAPP_ACCESS_TOKEN',
      'WHATSAPP_PHONE_NUMBER_ID',
      'WHATSAPP_APP_SECRET',
      'WHATSAPP_WEBHOOK_VERIFY_TOKEN',
    ],
    legalSignOffEnvKey: 'PROVIDER_LEGAL_SIGNOFF_META_WHATSAPP',
    payoutRail: 'NOT_APPLICABLE',
  },
  DIGILOCKER_EKYC: {
    providerId: 'DIGILOCKER_EKYC',
    displayName: 'DigiLocker eKYC Gateway',
    requiredEnvKeys: ['DIGILOCKER_CLIENT_ID', 'DIGILOCKER_CLIENT_SECRET'],
    legalSignOffEnvKey: 'PROVIDER_LEGAL_SIGNOFF_DIGILOCKER_EKYC',
    payoutRail: 'NOT_APPLICABLE',
  },
  SMS_OTP: {
    providerId: 'SMS_OTP',
    displayName: 'DLT / SMS OTP Delivery Gateway',
    requiredEnvKeys: ['SMS_OTP_PROVIDER_KEY', 'SMS_OTP_SENDER_ID', 'OTP_HMAC_SECRET'],
    legalSignOffEnvKey: 'PROVIDER_LEGAL_SIGNOFF_SMS_OTP',
    payoutRail: 'NOT_APPLICABLE',
  },
  GST_TALLY: {
    providerId: 'GST_TALLY',
    displayName: 'GSTN / Tally E-Invoice Bridge',
    requiredEnvKeys: ['GST_TALLY_PROVIDER_KEY', 'GST_TALLY_GSTIN'],
    legalSignOffEnvKey: 'PROVIDER_LEGAL_SIGNOFF_GST_TALLY',
    payoutRail: 'NOT_APPLICABLE',
  },
};

export function isPlaceholderOrEmptyValue(raw: unknown): boolean {
  if (typeof raw !== 'string') return true;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return true;
  return PLACEHOLDER_SECRET_REGEX.test(trimmed);
}

/**
 * Guard against reading any `VITE_*` browser-exposed key as a backend provider secret.
 */
export function assertNoViteSecretKey(envKey: string): void {
  if (typeof envKey !== 'string' || envKey.trim().length === 0) {
    throw new Error('INVALID_ENV_KEY');
  }
  if (envKey.trim().toUpperCase().startsWith('VITE_')) {
    throw new Error(`VITE_SECRET_KEY_FORBIDDEN: ${envKey}`);
  }
}

export interface SecretReadResult {
  readonly present: boolean;
  readonly value: string | null;
  readonly rejectedPlaceholder: boolean;
}

export function readServerSecretEnv(
  env: Record<string, string | undefined>,
  envKey: string
): SecretReadResult {
  assertNoViteSecretKey(envKey);
  const raw = env[envKey];
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    return { present: false, value: null, rejectedPlaceholder: false };
  }
  const trimmed = raw.trim();
  if (PLACEHOLDER_SECRET_REGEX.test(trimmed)) {
    return { present: false, value: null, rejectedPlaceholder: true };
  }
  return { present: true, value: trimmed, rejectedPlaceholder: false };
}

function isLegalSignOffApproved(
  env: Record<string, string | undefined>,
  legalSignOffKey: string
): boolean {
  const read = readServerSecretEnv(env, legalSignOffKey);
  if (!read.present || !read.value) return false;
  const normalized = read.value.toLowerCase();
  return normalized === 'true' || normalized === '1' || normalized === 'approved';
}

export function resolvePaymentProviderMode(
  env: Record<string, string | undefined> = process.env
): string {
  const raw = readServerSecretEnv(env, 'PAYMENT_PROVIDER');
  if (!raw.present || !raw.value) return 'UNCONFIGURED';
  return raw.value.toUpperCase();
}

export function evaluateProviderConfig(
  providerId: ProviderId,
  env: Record<string, string | undefined> = process.env
): ProviderConfigStatus {
  const spec = PROVIDER_REQUIREMENTS[providerId];
  const missingEnvKeys: string[] = [];
  const rejectedPlaceholderKeys: string[] = [];

  for (const key of spec.requiredEnvKeys) {
    const read = readServerSecretEnv(env, key);
    if (read.rejectedPlaceholder) {
      rejectedPlaceholderKeys.push(key);
    } else if (!read.present) {
      missingEnvKeys.push(key);
    }
  }

  const credentialsPresent =
    missingEnvKeys.length === 0 && rejectedPlaceholderKeys.length === 0;
  const legalSignOffPresent = isLegalSignOffApproved(env, spec.legalSignOffEnvKey);
  const paymentProviderMode = resolvePaymentProviderMode(env);

  let status: ProviderStatus;
  if (!credentialsPresent) {
    status = 'NOT_CONFIGURED';
  } else if (!legalSignOffPresent) {
    status = 'CONFIGURED_UNVERIFIED';
  } else if (
    (providerId === 'RAZORPAY_PAYMENTS' || providerId === 'RAZORPAYX_DBT') &&
    paymentProviderMode === 'UNCONFIGURED'
  ) {
    status = 'CONFIGURED_UNVERIFIED';
  } else {
    status = 'CONFIGURED_UNVERIFIED';
  }

  return {
    providerId,
    status,
    credentialsPresent,
    legalSignOffPresent,
    paymentProviderMode,
    missingEnvKeys,
    rejectedPlaceholderKeys,
    invariants: {
      workerFeePaise: 0,
      workerWalletAllowed: false,
      payoutRail: spec.payoutRail,
    },
  };
}

export function evaluateAllProvidersConfig(
  env: Record<string, string | undefined> = process.env
): Readonly<Record<ProviderId, ProviderConfigStatus>> {
  const out = {} as Record<ProviderId, ProviderConfigStatus>;
  for (const id of PROVIDER_IDS) {
    out[id] = evaluateProviderConfig(id, env);
  }
  return out;
}
