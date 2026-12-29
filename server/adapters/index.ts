import {
  PROVIDER_IDS,
  type ExternalProviderAdapter,
  type ProviderConfigStatus,
  type ProviderDispatchFailure,
  type ProviderId,
  type ProviderInvocationContext,
  type ProviderOperationResult,
} from './types';
import {
  PLACEHOLDER_SECRET_REGEX,
  PROVIDER_REQUIREMENTS,
  assertNoViteSecretKey,
  evaluateAllProvidersConfig,
  evaluateProviderConfig,
  isPlaceholderOrEmptyValue,
  readServerSecretEnv,
  resolvePaymentProviderMode,
} from './config';

export {
  PROVIDER_IDS,
  PLACEHOLDER_SECRET_REGEX,
  PROVIDER_REQUIREMENTS,
  assertNoViteSecretKey,
  evaluateAllProvidersConfig,
  evaluateProviderConfig,
  isPlaceholderOrEmptyValue,
  readServerSecretEnv,
  resolvePaymentProviderMode,
};
export * from './types';

export function assertPlatformPaymentInvariants(context: ProviderInvocationContext): void {
  if (context.workerFeePaise !== undefined && context.workerFeePaise !== 0) {
    throw new Error('PLATFORM_INVARIANT_VIOLATION: WORKER_FEE_MUST_BE_ZERO');
  }
  if (context.useWorkerWallet === true) {
    throw new Error('PLATFORM_INVARIANT_VIOLATION: WORKER_WALLET_FORBIDDEN');
  }
  if (
    context.settlementRail !== undefined &&
    context.settlementRail.trim().toUpperCase() !== 'DIRECT_BANK_DBT'
  ) {
    throw new Error('PLATFORM_INVARIANT_VIOLATION: DIRECT_BANK_DBT_ONLY');
  }
}

export function buildProviderNotConfiguredFailure(
  statusSnapshot: ProviderConfigStatus,
  customMessage?: string
): ProviderDispatchFailure {
  const missingList =
    statusSnapshot.missingEnvKeys.length > 0
      ? ` missing=${statusSnapshot.missingEnvKeys.join(',')}`
      : '';
  const placeholderList =
    statusSnapshot.rejectedPlaceholderKeys.length > 0
      ? ` placeholder=${statusSnapshot.rejectedPlaceholderKeys.join(',')}`
      : '';
  const legalNote = !statusSnapshot.legalSignOffPresent ? ' legal_sign_off=MISSING' : '';

  return {
    ok: false,
    status: 503,
    code: 'PROVIDER_NOT_CONFIGURED',
    providerId: statusSnapshot.providerId,
    providerStatus: statusSnapshot.status,
    error:
      customMessage ??
      `External provider ${statusSnapshot.providerId} is not configured for live dispatch.${missingList}${placeholderList}${legalNote}`,
    missingEnvKeys: statusSnapshot.missingEnvKeys,
    rejectedPlaceholderKeys: statusSnapshot.rejectedPlaceholderKeys,
    legalSignOffPresent: statusSnapshot.legalSignOffPresent,
    outboundCalled: false,
    workerFeePaise: 0,
    workerWalletAllowed: false,
  };
}

class FailClosedProviderAdapter implements ExternalProviderAdapter {
  readonly providerId: ProviderId;

  constructor(providerId: ProviderId) {
    this.providerId = providerId;
  }

  getStatus(env: Record<string, string | undefined> = process.env): ProviderConfigStatus {
    return evaluateProviderConfig(this.providerId, env);
  }

  isConfigured(env: Record<string, string | undefined> = process.env): boolean {
    const snap = this.getStatus(env);
    return snap.credentialsPresent && snap.legalSignOffPresent;
  }

  isReady(env: Record<string, string | undefined> = process.env): boolean {
    const snap = this.getStatus(env);
    return snap.status === 'VERIFIED_CONNECTED' && snap.credentialsPresent && snap.legalSignOffPresent;
  }

  async invokeFailClosed<T = unknown>(
    context: ProviderInvocationContext,
    env: Record<string, string | undefined> = process.env
  ): Promise<ProviderOperationResult<T>> {
    // Enforce zero worker fee, zero worker wallet, and direct bank DBT before any provider check.
    assertPlatformPaymentInvariants(context);

    // Fail closed with zero outbound network calls for all 6 providers in V4-08EXT-REV2.
    const snap = this.getStatus(env);
    return buildProviderNotConfiguredFailure(snap);
  }
}

export const PROVIDER_ADAPTERS: Readonly<Record<ProviderId, ExternalProviderAdapter>> = {
  RAZORPAY_PAYMENTS: new FailClosedProviderAdapter('RAZORPAY_PAYMENTS'),
  RAZORPAYX_DBT: new FailClosedProviderAdapter('RAZORPAYX_DBT'),
  META_WHATSAPP: new FailClosedProviderAdapter('META_WHATSAPP'),
  DIGILOCKER_EKYC: new FailClosedProviderAdapter('DIGILOCKER_EKYC'),
  SMS_OTP: new FailClosedProviderAdapter('SMS_OTP'),
  GST_TALLY: new FailClosedProviderAdapter('GST_TALLY'),
};

export function getProviderAdapter(providerId: ProviderId): ExternalProviderAdapter {
  return PROVIDER_ADAPTERS[providerId];
}

export function getAllProviderStatuses(
  env: Record<string, string | undefined> = process.env
): readonly ProviderConfigStatus[] {
  const byId = evaluateAllProvidersConfig(env);
  return PROVIDER_IDS.map((id) => byId[id]);
}
