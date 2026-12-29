/**
 * AtithiOps V4-08EXT-REV2 — Fail-Closed External Provider Adapter Contracts
 *
 * Platform Financial & Compliance Invariants:
 *   - ₹0 worker fee forever (`workerFeePaise: 0`).
 *   - Direct bank DBT only for worker settlements (`DIRECT_BANK_DBT`); ZERO worker wallets.
 *   - ZERO `VITE_*` environment variables ever read for provider secrets.
 *   - Strict fail-closed `503 PROVIDER_NOT_CONFIGURED` until valid server env secrets
 *     AND legal sign-off are present AND a live vendor adapter is explicitly enabled.
 */

export const PROVIDER_IDS = [
  'RAZORPAY_PAYMENTS',
  'RAZORPAYX_DBT',
  'META_WHATSAPP',
  'DIGILOCKER_EKYC',
  'SMS_OTP',
  'GST_TALLY',
] as const;

export type ProviderId = (typeof PROVIDER_IDS)[number];

export const PROVIDER_STATUSES = [
  'NOT_CONFIGURED',
  'CONFIGURED_UNVERIFIED',
  'VERIFIED_CONNECTED',
  'DEGRADED',
] as const;

export type ProviderStatus = (typeof PROVIDER_STATUSES)[number];

export type ProviderPayoutRail = 'DIRECT_BANK_DBT' | 'NOT_APPLICABLE';

export interface PlatformProviderInvariants {
  readonly workerFeePaise: 0;
  readonly workerWalletAllowed: false;
  readonly payoutRail: ProviderPayoutRail;
}

export interface ProviderRequirementSpec {
  readonly providerId: ProviderId;
  readonly displayName: string;
  readonly requiredEnvKeys: readonly string[];
  readonly legalSignOffEnvKey: string;
  readonly payoutRail: ProviderPayoutRail;
}

export interface ProviderConfigStatus {
  readonly providerId: ProviderId;
  readonly status: ProviderStatus;
  readonly credentialsPresent: boolean;
  readonly legalSignOffPresent: boolean;
  readonly paymentProviderMode: string;
  readonly missingEnvKeys: readonly string[];
  readonly rejectedPlaceholderKeys: readonly string[];
  readonly invariants: PlatformProviderInvariants;
}

export interface ProviderDispatchFailure {
  readonly ok: false;
  readonly status: 503;
  readonly code: 'PROVIDER_NOT_CONFIGURED';
  readonly providerId: ProviderId;
  readonly providerStatus: ProviderStatus;
  readonly error: string;
  readonly missingEnvKeys: readonly string[];
  readonly rejectedPlaceholderKeys: readonly string[];
  readonly legalSignOffPresent: boolean;
  readonly outboundCalled: false;
  readonly workerFeePaise: 0;
  readonly workerWalletAllowed: false;
}

export interface ProviderDispatchSuccess<T = unknown> {
  readonly ok: true;
  readonly status: 200 | 201 | 202;
  readonly providerId: ProviderId;
  readonly providerStatus: 'VERIFIED_CONNECTED';
  readonly data: T;
  readonly outboundCalled: boolean;
  readonly workerFeePaise: 0;
  readonly workerWalletAllowed: false;
}

export type ProviderOperationResult<T = unknown> =
  | ProviderDispatchSuccess<T>
  | ProviderDispatchFailure;

export interface ProviderInvocationContext {
  readonly operation: string;
  readonly tenantId?: string;
  readonly workerFeePaise?: number;
  readonly settlementRail?: string;
  readonly useWorkerWallet?: boolean;
  readonly payload?: unknown;
}

export interface ExternalProviderAdapter {
  readonly providerId: ProviderId;
  getStatus(env?: Record<string, string | undefined>): ProviderConfigStatus;
  isConfigured(env?: Record<string, string | undefined>): boolean;
  isReady(env?: Record<string, string | undefined>): boolean;
  invokeFailClosed<T = unknown>(
    context: ProviderInvocationContext,
    env?: Record<string, string | undefined>
  ): Promise<ProviderOperationResult<T>>;
}
