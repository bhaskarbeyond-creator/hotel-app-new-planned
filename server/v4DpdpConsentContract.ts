/**
 * AtithiOps V14.84 — Pack W36 Standalone DPDP Consent Ledger & Retention Legal-Hold Contract
 *
 * Pre-production DPDP Rule 3 / Section 8 policy contract:
 *   - `dpdpCounselApproved: false` (honest pre-production flag — never claims live legal sign-off).
 *   - `assertConsentActive`: fails closed (`403 CONSENT_REQUIRED` / `403 CONSENT_WITHDRAWN`) on
 *     missing, withdrawn, expired, purpose-mismatched, cross-user, or cross-tenant consent.
 *   - `evaluateErasureEligibility`: preserves records under legal hold (`LEGAL_HOLD_ACTIVE`) or
 *     statutory/active retention (`RETENTION_ACTIVE`) while permitting erasure only for eligible
 *     personal profile records (`ERASURE_ELIGIBLE`).
 *   - Zero raw PII fields persisted or modeled.
 */

export const DPDP_LEGAL_REVIEW_STATUS = {
  dpdpCounselApproved: false as const,
  reviewStage: 'PENDING_LEGAL_COUNSEL_SIGNOFF' as const,
  disclaimer:
    'Pre-production DPDP policy baseline only (dpdpCounselApproved: false). Statutory retention durations and Rule 3 notices require formal legal sign-off before live launch.',
} as const;

export const STATUTORY_RETENTION_RECORD_TYPES = new Set([
  'TAX_LEDGER',
  'GST_INVOICE',
  'FINANCIAL_POSTING',
  'PAYROLL_LEDGER',
  'TDS_ENTRY',
  'SETTLEMENT_BATCH',
  'AUDIT_IMMUTABLE_LOG',
]);

export const ERASABLE_PERSONAL_RECORD_TYPES = new Set([
  'WORKER_PROFILE',
  'BUYER_CONTACT_PROFILE',
  'USER_PROFILE',
  'MARKETING_PREFERENCE',
  'SESSION_METADATA',
]);

export interface DpdpConsentRecord {
  id?: string | null;
  tenantId?: string | null;
  tenant_id?: string | null;
  userId?: string | null;
  user_id?: string | null;
  purpose?: string | null;
  purposes?: readonly string[] | null;
  granted?: boolean | null;
  withdrawnAtMs?: number | null;
  withdrawn_at_ms?: number | null;
  withdrawnAt?: number | string | Date | null;
  withdrawn_at?: number | string | Date | null;
  expiresAtMs?: number | null;
  expires_at_ms?: number | null;
  expiresAt?: number | string | Date | null;
  expires_at?: number | string | Date | null;
}

export interface AssertConsentActiveInput {
  consentRecord: DpdpConsentRecord | null | undefined;
  requiredPurpose: string;
  tenantId: string;
  userId: string;
  nowMs?: number;
}

export type AssertConsentActiveResult =
  | {
      ok: true;
      status: 200;
      tenantId: string;
      userId: string;
      purpose: string;
      dpdpCounselApproved: false;
      disclaimer: string;
    }
  | {
      ok: false;
      status: 403;
      error: 'CONSENT_REQUIRED' | 'CONSENT_WITHDRAWN';
      reason:
        | 'MISSING_RECORD'
        | 'TENANT_MISMATCH'
        | 'USER_MISMATCH'
        | 'NOT_GRANTED'
        | 'WITHDRAWN'
        | 'PURPOSE_MISMATCH'
        | 'EXPIRED';
      message: string;
      dpdpCounselApproved: false;
      disclaimer: string;
    };

export interface EvaluateErasureEligibilityInput {
  recordType: string;
  hasLegalHold: boolean;
  retentionExpiresAtMs?: number | null;
  nowMs?: number;
}

export type ErasureDecisionReason =
  | 'LEGAL_HOLD_ACTIVE'
  | 'RETENTION_ACTIVE'
  | 'UNCLASSIFIED_RECORD_TYPE'
  | 'ERASURE_ELIGIBLE';

export interface EvaluateErasureEligibilityResult {
  ok: boolean;
  recordType: string;
  statutoryCategory: boolean;
  erasable: boolean;
  action: 'PRESERVE' | 'DELETE_OR_ANONYMIZE';
  reason: ErasureDecisionReason;
  message: string;
  dpdpCounselApproved: false;
  disclaimer: string;
}

function normalizeId(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed.toLowerCase() : null;
}

function parseTimestampMs(val: number | string | Date | null | undefined): number | null {
  if (val === null || val === undefined) return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : Number.NaN;
  if (val instanceof Date) {
    const ms = val.getTime();
    return Number.isFinite(ms) ? ms : Number.NaN;
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return null;
    const ms = Date.parse(trimmed);
    return Number.isFinite(ms) ? ms : Number.NaN;
  }
  return Number.NaN;
}

/**
 * Verifies an active, unwithdrawn, unexpired, tenant- and user-scoped DPDP consent record
 * for the requested processing purpose. Fails closed with HTTP 403.
 */
export function assertConsentActive(
  input: AssertConsentActiveInput
): AssertConsentActiveResult {
  const { consentRecord } = input;
  if (!consentRecord || typeof consentRecord !== 'object' || Array.isArray(consentRecord)) {
    return {
      ok: false,
      status: 403,
      error: 'CONSENT_REQUIRED',
      reason: 'MISSING_RECORD',
      message: 'Active DPDP consent record is required for this operation.',
      dpdpCounselApproved: false,
      disclaimer: DPDP_LEGAL_REVIEW_STATUS.disclaimer,
    };
  }

  const expectedTenant = normalizeId(input.tenantId);
  const recordTenant = normalizeId(consentRecord.tenantId ?? consentRecord.tenant_id);
  if (!expectedTenant || !recordTenant || recordTenant !== expectedTenant) {
    return {
      ok: false,
      status: 403,
      error: 'CONSENT_REQUIRED',
      reason: 'TENANT_MISMATCH',
      message: 'DPDP consent record does not match the active tenant.',
      dpdpCounselApproved: false,
      disclaimer: DPDP_LEGAL_REVIEW_STATUS.disclaimer,
    };
  }

  const expectedUser = normalizeId(input.userId);
  const recordUser = normalizeId(consentRecord.userId ?? consentRecord.user_id);
  if (!expectedUser || !recordUser || recordUser !== expectedUser) {
    return {
      ok: false,
      status: 403,
      error: 'CONSENT_REQUIRED',
      reason: 'USER_MISMATCH',
      message: 'DPDP consent record does not belong to the target principal.',
      dpdpCounselApproved: false,
      disclaimer: DPDP_LEGAL_REVIEW_STATUS.disclaimer,
    };
  }

  const withdrawnRaw =
    consentRecord.withdrawnAtMs ??
    consentRecord.withdrawn_at_ms ??
    consentRecord.withdrawnAt ??
    consentRecord.withdrawn_at;
  if (withdrawnRaw !== null && withdrawnRaw !== undefined) {
    return {
      ok: false,
      status: 403,
      error: 'CONSENT_WITHDRAWN',
      reason: 'WITHDRAWN',
      message: 'DPDP consent has been withdrawn by the data principal.',
      dpdpCounselApproved: false,
      disclaimer: DPDP_LEGAL_REVIEW_STATUS.disclaimer,
    };
  }

  if (consentRecord.granted === false) {
    return {
      ok: false,
      status: 403,
      error: 'CONSENT_REQUIRED',
      reason: 'NOT_GRANTED',
      message: 'DPDP consent has not been granted.',
      dpdpCounselApproved: false,
      disclaimer: DPDP_LEGAL_REVIEW_STATUS.disclaimer,
    };
  }

  const requiredPurpose =
    typeof input.requiredPurpose === 'string' ? input.requiredPurpose.trim() : '';
  const singlePurpose =
    typeof consentRecord.purpose === 'string' ? consentRecord.purpose.trim() : '';
  const multiPurposes = Array.isArray(consentRecord.purposes)
    ? consentRecord.purposes.map((p) => (typeof p === 'string' ? p.trim() : '')).filter(Boolean)
    : [];
  const hasPurpose =
    Boolean(requiredPurpose) &&
    (singlePurpose === requiredPurpose || multiPurposes.includes(requiredPurpose));

  if (!hasPurpose) {
    return {
      ok: false,
      status: 403,
      error: 'CONSENT_REQUIRED',
      reason: 'PURPOSE_MISMATCH',
      message: 'DPDP consent does not cover the requested processing purpose.',
      dpdpCounselApproved: false,
      disclaimer: DPDP_LEGAL_REVIEW_STATUS.disclaimer,
    };
  }

  const nowMs =
    typeof input.nowMs === 'number' && Number.isFinite(input.nowMs) ? input.nowMs : Date.now();
  const expiresRaw =
    consentRecord.expiresAtMs ??
    consentRecord.expires_at_ms ??
    consentRecord.expiresAt ??
    consentRecord.expires_at;

  if (expiresRaw !== null && expiresRaw !== undefined) {
    const expiresMs = parseTimestampMs(expiresRaw);
    if (expiresMs === null || Number.isNaN(expiresMs) || nowMs >= expiresMs) {
      return {
        ok: false,
        status: 403,
        error: 'CONSENT_REQUIRED',
        reason: 'EXPIRED',
        message: 'DPDP consent record has expired.',
        dpdpCounselApproved: false,
        disclaimer: DPDP_LEGAL_REVIEW_STATUS.disclaimer,
      };
    }
  }

  return {
    ok: true,
    status: 200,
    tenantId: recordTenant,
    userId: recordUser,
    purpose: requiredPurpose,
    dpdpCounselApproved: false,
    disclaimer: DPDP_LEGAL_REVIEW_STATUS.disclaimer,
  };
}

/**
 * Evaluates DPDP erasure eligibility while preserving records under active legal hold or
 * statutory financial/tax/GST/payroll retention windows.
 */
export function evaluateErasureEligibility(
  input: EvaluateErasureEligibilityInput
): EvaluateErasureEligibilityResult {
  const normalizedType =
    typeof input.recordType === 'string' ? input.recordType.trim().toUpperCase() : '';
  const nowMs =
    typeof input.nowMs === 'number' && Number.isFinite(input.nowMs) ? input.nowMs : Date.now();
  const isStatutory = STATUTORY_RETENTION_RECORD_TYPES.has(normalizedType);
  const isKnownPersonal = ERASABLE_PERSONAL_RECORD_TYPES.has(normalizedType);

  if (input.hasLegalHold === true) {
    return {
      ok: true,
      recordType: normalizedType,
      statutoryCategory: isStatutory,
      erasable: false,
      action: 'PRESERVE',
      reason: 'LEGAL_HOLD_ACTIVE',
      message: 'Erasure blocked: an active legal hold requires record preservation.',
      dpdpCounselApproved: false,
      disclaimer: DPDP_LEGAL_REVIEW_STATUS.disclaimer,
    };
  }

  if (!isStatutory && !isKnownPersonal) {
    return {
      ok: false,
      recordType: normalizedType,
      statutoryCategory: false,
      erasable: false,
      action: 'PRESERVE',
      reason: 'UNCLASSIFIED_RECORD_TYPE',
      message: 'Erasure blocked fail-closed: unclassified recordType requires explicit retention classification.',
      dpdpCounselApproved: false,
      disclaimer: DPDP_LEGAL_REVIEW_STATUS.disclaimer,
    };
  }

  const hasExplicitExpiry =
    input.retentionExpiresAtMs !== null && input.retentionExpiresAtMs !== undefined;
  const validExpiryMs =
    hasExplicitExpiry &&
    typeof input.retentionExpiresAtMs === 'number' &&
    Number.isFinite(input.retentionExpiresAtMs)
      ? input.retentionExpiresAtMs
      : null;

  if (isStatutory) {
    // Statutory tax/GST/financial/payroll records fail closed as RETENTION_ACTIVE unless an explicit past expiry is provided.
    if (!hasExplicitExpiry || validExpiryMs === null || nowMs < validExpiryMs) {
      return {
        ok: true,
        recordType: normalizedType,
        statutoryCategory: true,
        erasable: false,
        action: 'PRESERVE',
        reason: 'RETENTION_ACTIVE',
        message: `Statutory retention active for ${normalizedType}; deletion blocked.`,
        dpdpCounselApproved: false,
        disclaimer: DPDP_LEGAL_REVIEW_STATUS.disclaimer,
      };
    }
  } else if (hasExplicitExpiry && (validExpiryMs === null || nowMs < validExpiryMs)) {
    return {
      ok: true,
      recordType: normalizedType,
      statutoryCategory: false,
      erasable: false,
      action: 'PRESERVE',
      reason: 'RETENTION_ACTIVE',
      message: `Minimum retention window still active for ${normalizedType}.`,
      dpdpCounselApproved: false,
      disclaimer: DPDP_LEGAL_REVIEW_STATUS.disclaimer,
    };
  }

  return {
    ok: true,
    recordType: normalizedType,
    statutoryCategory: isStatutory,
    erasable: true,
    action: 'DELETE_OR_ANONYMIZE',
    reason: 'ERASURE_ELIGIBLE',
    message: `${normalizedType} is eligible for DPDP erasure or anonymization.`,
    dpdpCounselApproved: false,
    disclaimer: DPDP_LEGAL_REVIEW_STATUS.disclaimer,
  };
}
