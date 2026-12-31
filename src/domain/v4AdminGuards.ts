/**
 * AtithiOps V4 — Pack W68 Shared ADMIN Domain & Action-Bound MFA Step-Up Guards
 *
 * Security & Compliance Guarantees:
 *   - Pure TypeScript (zero React / DOM / Node dependencies, zero browser storage).
 *   - Enforces strictly 4 canonical roles (ADMIN, BUYER, AGENCY, WORKER).
 *   - Fail-closed client preflight blocking raw Aadhaar, PAN, tokens, OTPs & exact GPS in audit reasons.
 *   - Action-and-body-bound MFA step-up builders matching server `buildStepUpIntentDigest` so
 *     `ADMIN_USER_STATUS` and `ADMIN_USER_ROLE` send exact `{ active, reason }` / `{ role, reason }` payloads.
 *   - Masked step-up preview (`maskStepUpTokenPreview`) prevents full bearer token leakage in DOM markup.
 *   - Works seamlessly with cookie auth (`credentials: 'include'` + `X-CSRF-Token`) and `X-MFA-Step-Up`.
 */

import {
  buildCookieRequestHeaders,
  updateAdminUserRole,
  updateAdminUserStatus,
  validateMfaStepUpResponse,
  validateMfaVerifyResponse,
  type ClientAdminUserMutationResponse,
  type ClientSessionUser,
  type ClientUserRole,
} from './productApiClient';

export const CANONICAL_ADMIN_ROLES: readonly ClientUserRole[] = [
  'BUYER',
  'AGENCY',
  'WORKER',
  'ADMIN',
] as const;

const CANONICAL_ROLE_SET: ReadonlySet<string> = new Set(CANONICAL_ADMIN_ROLES);
const STRICT_UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const CONTROL_CHARS_REGEX = /[\u0000-\u001F\u007F]/;
const BEARER_REGEX = /\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/i;
const JWT_LIKE_REGEX = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\b/;
const PAN_REGEX = /\b[A-Z]{5}\d{4}[A-Z]\b/i;
const AADHAAR_REGEX = /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/;
const EXACT_GPS_PAIR_REGEX = /-?\d{1,3}\.\d{3,}\s*,\s*-?\d{1,3}\.\d{3,}/;
const SECRET_KV_REGEX = /\b(otp|code|pin|token|password|passwd|secret|api_key|apikey)\s*[:=]\s*[^\s&;,]+/i;

export const ADMIN_MFA_STEP_UP_PATH_RESET = '/api/v1/auth/mfa/enroll' as const;

export const ADMIN_STEP_UP_PROMPT_ERROR_CODES: ReadonlySet<string> = new Set([
  'MFA_STEP_UP_REQUIRED',
  'MFA_CHALLENGE_REQUIRED',
  'STEP_UP_INTENT_MISMATCH',
  'STEP_UP_TOKEN_INVALID',
  'STEP_UP_INVALID',
]);

export const ADMIN_STEP_UP_ENROLL_ERROR_CODES: ReadonlySet<string> = new Set([
  'MFA_NOT_ENROLLED',
  'MFA_ENROLLMENT_REQUIRED',
]);

export const ADMIN_CONTROL_PLACEHOLDERS = {
  tenantCode: 'DECCAN_PEARL_01',
  displayName: 'Deccan Pearl Hospitality',
  tenantReason: 'Onboarding verified hospitality workspace',
  flagReason: 'Approved staged rollout verification',
} as const;

export type AdminStepUpMintInput =
  | {
      action: 'MFA_RESET';
      actorUserId?: string | null;
    }
  | {
      action: 'ADMIN_USER_STATUS';
      targetUserId: string;
      active: boolean;
      reason: string;
    }
  | {
      action: 'ADMIN_USER_ROLE';
      targetUserId: string;
      role: ClientUserRole;
      reason: string;
    };

export interface AdminStepUpMintPayload {
  action: 'MFA_RESET' | 'ADMIN_USER_STATUS' | 'ADMIN_USER_ROLE';
  method: 'POST';
  path: string;
  targetId?: string;
  body: Record<string, unknown>;
}

export type AdminReasonValidationResult =
  | { ok: true; reason: string }
  | {
      ok: false;
      code: 'INVALID_REASON' | 'REASON_SENSITIVE_DATA_REJECTED';
      message: string;
    };

export function isValidAdminUuid(raw: unknown): boolean {
  return typeof raw === 'string' && STRICT_UUID_REGEX.test(raw.trim());
}

export function assertCanonicalAdminRole(raw: unknown): ClientUserRole {
  if (typeof raw !== 'string') {
    throw new Error('INVALID_ROLE');
  }
  const normalized = raw.trim().toUpperCase();
  if (!CANONICAL_ROLE_SET.has(normalized)) {
    throw new Error('INVALID_ROLE');
  }
  return normalized as ClientUserRole;
}

export function canAccessAdminControlTab(authUser: ClientSessionUser | null | undefined): boolean {
  return Boolean(authUser && authUser.role === 'ADMIN');
}

export function validateAdminMutationReason(raw: unknown): AdminReasonValidationResult {
  if (typeof raw !== 'string') {
    return {
      ok: false,
      code: 'INVALID_REASON',
      message: 'Please enter a reason of at least 5 characters (max 500).',
    };
  }
  if (CONTROL_CHARS_REGEX.test(raw)) {
    return {
      ok: false,
      code: 'REASON_SENSITIVE_DATA_REJECTED',
      message: 'Audit reason contains unsupported control characters.',
    };
  }
  const trimmed = raw.trim();
  if (trimmed.length < 5 || trimmed.length > 500) {
    return {
      ok: false,
      code: 'INVALID_REASON',
      message: 'Please enter a reason of at least 5 characters (max 500).',
    };
  }
  if (
    BEARER_REGEX.test(trimmed) ||
    JWT_LIKE_REGEX.test(trimmed) ||
    PAN_REGEX.test(trimmed) ||
    AADHAAR_REGEX.test(trimmed) ||
    EXACT_GPS_PAIR_REGEX.test(trimmed) ||
    SECRET_KV_REGEX.test(trimmed)
  ) {
    return {
      ok: false,
      code: 'REASON_SENSITIVE_DATA_REJECTED',
      message: 'Audit reason cannot include Aadhaar, PAN, tokens, passwords, exact GPS, or OTP values.',
    };
  }
  return { ok: true, reason: trimmed };
}

export function checkAdminUserTargetGuard(input: {
  actorUserId?: string | null;
  actorTenantId?: string | null;
  targetUserId: string;
  targetTenantId?: string | null;
  mode: 'status' | 'role';
  currentRole?: ClientUserRole;
  nextRole?: ClientUserRole;
}):
  | { ok: true }
  | {
      ok: false;
      code:
        | 'INVALID_TARGET_ID'
        | 'CROSS_TENANT_FORBIDDEN'
        | 'SELF_SUSPEND_FORBIDDEN'
        | 'SELF_ROLE_CHANGE_FORBIDDEN'
        | 'ROLE_UNCHANGED';
      message: string;
    } {
  if (!isValidAdminUuid(input.targetUserId)) {
    return {
      ok: false,
      code: 'INVALID_TARGET_ID',
      message: 'Target user identifier must be a valid UUID.',
    };
  }
  if (
    input.actorTenantId &&
    input.targetTenantId &&
    input.actorTenantId.trim().toLowerCase() !== input.targetTenantId.trim().toLowerCase()
  ) {
    return {
      ok: false,
      code: 'CROSS_TENANT_FORBIDDEN',
      message: 'Cross-tenant user administration is blocked.',
    };
  }
  const normalizedTarget = input.targetUserId.trim().toLowerCase();
  const normalizedActor = input.actorUserId?.trim().toLowerCase() ?? '';
  if (normalizedActor && normalizedActor === normalizedTarget) {
    if (input.mode === 'status') {
      return {
        ok: false,
        code: 'SELF_SUSPEND_FORBIDDEN',
        message: 'Action blocked: you cannot suspend or reactivate your own account.',
      };
    }
    return {
      ok: false,
      code: 'SELF_ROLE_CHANGE_FORBIDDEN',
      message: 'Action blocked: you cannot change your own role.',
    };
  }
  if (input.mode === 'role' && input.nextRole) {
    assertCanonicalAdminRole(input.nextRole);
    if (input.currentRole && input.currentRole === input.nextRole) {
      return {
        ok: false,
        code: 'ROLE_UNCHANGED',
        message: 'Select a different role before confirming.',
      };
    }
  }
  return { ok: true };
}

export function buildAdminStepUpMintRequest(
  input: AdminStepUpMintInput
): { ok: true; payload: AdminStepUpMintPayload } | { ok: false; code: string; message: string } {
  if (input.action === 'MFA_RESET') {
    const actorId = input.actorUserId?.trim();
    return {
      ok: true,
      payload: {
        action: 'MFA_RESET',
        method: 'POST',
        path: ADMIN_MFA_STEP_UP_PATH_RESET,
        ...(actorId && isValidAdminUuid(actorId) ? { targetId: actorId.toLowerCase() } : {}),
        body: {},
      },
    };
  }

  if (!isValidAdminUuid(input.targetUserId)) {
    return {
      ok: false,
      code: 'INVALID_TARGET_ID',
      message: 'A valid target user UUID is required to bind this MFA step-up grant.',
    };
  }
  const normalizedTargetId = input.targetUserId.trim().toLowerCase();
  const reasonCheck = validateAdminMutationReason(input.reason);
  if (!reasonCheck.ok) {
    return reasonCheck;
  }

  if (input.action === 'ADMIN_USER_STATUS') {
    return {
      ok: true,
      payload: {
        action: 'ADMIN_USER_STATUS',
        method: 'POST',
        path: `/api/v1/admin/users/${encodeURIComponent(normalizedTargetId)}/status`,
        targetId: normalizedTargetId,
        body: {
          active: Boolean(input.active),
          reason: reasonCheck.reason,
        },
      },
    };
  }

  let validatedRole: ClientUserRole;
  try {
    validatedRole = assertCanonicalAdminRole(input.role);
  } catch {
    return {
      ok: false,
      code: 'INVALID_ROLE',
      message: 'Select a valid role (BUYER, AGENCY, WORKER, or ADMIN).',
    };
  }

  return {
    ok: true,
    payload: {
      action: 'ADMIN_USER_ROLE',
      method: 'POST',
      path: `/api/v1/admin/users/${encodeURIComponent(normalizedTargetId)}/role`,
      targetId: normalizedTargetId,
      body: {
        role: validatedRole,
        reason: reasonCheck.reason,
      },
    },
  };
}

export function maskStepUpTokenPreview(rawToken: string | null | undefined): string {
  const clean = (rawToken ?? '').trim();
  if (clean.length <= 8) return '[REDACTED]';
  return `su_••••${clean.slice(-4)}`;
}

export function isStepUpPromptRequiredError(code: string | null | undefined): boolean {
  return typeof code === 'string' && ADMIN_STEP_UP_PROMPT_ERROR_CODES.has(code.trim().toUpperCase());
}

export function formatAdminStepUpErrorMessage(errorCode: string, fallbackMessage?: string): string {
  switch (errorCode) {
    case 'LAST_ADMIN_PROTECTED':
      return 'Action blocked: this account is the last active administrator in your tenant.';
    case 'SELF_SUSPEND_FORBIDDEN':
      return 'Action blocked: you cannot suspend your own account.';
    case 'SELF_ROLE_CHANGE_FORBIDDEN':
      return 'Action blocked: you cannot change your own role.';
    case 'INVALID_REASON':
      return 'Please enter a reason of at least 5 characters (max 500).';
    case 'REASON_SENSITIVE_DATA_REJECTED':
      return 'Audit reason cannot include Aadhaar, PAN, tokens, passwords, exact GPS, or OTP values.';
    case 'INVALID_ROLE':
      return 'Select a valid role (BUYER, AGENCY, WORKER, or ADMIN).';
    case 'USER_NOT_FOUND':
      return 'This user account could not be found in your tenant.';
    case 'MFA_STEP_UP_REQUIRED':
      return 'Action-bound MFA confirmation is required for this admin change.';
    case 'MFA_CHALLENGE_REQUIRED':
    case 'STEP_UP_INVALID':
      return 'Verify your session with a 6-digit authenticator code to authorize this action.';
    case 'MFA_ENROLLMENT_REQUIRED':
    case 'MFA_NOT_ENROLLED':
      return 'Enroll TOTP MFA in Admin Security / MFA before performing step-up protected actions.';
    case 'STEP_UP_INTENT_MISMATCH':
      return 'MFA step-up grant did not match the exact action payload. Confirm again with a fresh step-up grant.';
    case 'STEP_UP_TOKEN_INVALID':
      return 'MFA step-up grant expired or was already used. Confirm again to issue a fresh grant.';
    case 'MFA_LOCKED':
      return 'MFA verification is temporarily locked due to repeated invalid attempts.';
    case 'INVALID_MFA_CODE':
      return 'Invalid 6-digit authenticator code. Check your authenticator clock and retry.';
    case 'CSRF_INVALID':
    case 'ORIGIN_FORBIDDEN':
      return 'Security token check failed. Refresh the page or sign in again.';
    case 'FORBIDDEN':
      return 'Administrator permissions are required for this action.';
    default:
      return fallbackMessage || errorCode || 'Unable to update user account.';
  }
}

export type AdminStepUpExecutionResult =
  | {
      ok: true;
      data: ClientAdminUserMutationResponse;
      usedStepUp: boolean;
    }
  | {
      ok: false;
      status: number;
      error: string;
      message: string;
      needsStepUpPrompt: boolean;
      needsTotpVerify: boolean;
      needsMfaEnrollment: boolean;
    };

function readJsonErrorFields(payload: unknown, status: number): { code: string; message?: string } {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { code: `HTTP_${status}` };
  }
  const rec = payload as Record<string, unknown>;
  const code =
    typeof rec.error === 'string' && rec.error.trim() ? rec.error.trim() : `HTTP_${status}`;
  const message =
    typeof rec.reason === 'string' && rec.reason.trim()
      ? rec.reason.trim()
      : typeof rec.message === 'string' && rec.message.trim()
        ? rec.message.trim()
        : undefined;
  return { code, message };
}

export type AdminUserStepUpMutationInput = (
  | {
      mode: 'status';
      targetUserId: string;
      active: boolean;
      reason: string;
    }
  | {
      mode: 'role';
      targetUserId: string;
      role: ClientUserRole;
      currentRole?: ClientUserRole;
      reason: string;
    }
) & {
  actorUserId?: string | null;
  actorTenantId?: string | null;
  targetTenantId?: string | null;
  totpCode?: string;
  stepUpToken?: string;
  signal?: AbortSignal;
};

export async function executeAdminUserMutationWithStepUp(
  input: AdminUserStepUpMutationInput,
  deps?: { fetchImpl?: typeof fetch; baseUrl?: string }
): Promise<AdminStepUpExecutionResult> {
  const targetGuard = checkAdminUserTargetGuard({
    actorUserId: input.actorUserId,
    actorTenantId: input.actorTenantId,
    targetUserId: input.targetUserId,
    targetTenantId: input.targetTenantId,
    mode: input.mode,
    currentRole: input.mode === 'role' ? input.currentRole : undefined,
    nextRole: input.mode === 'role' ? input.role : undefined,
  });
  if (!targetGuard.ok) {
    return {
      ok: false,
      status: 400,
      error: targetGuard.code,
      message: targetGuard.message,
      needsStepUpPrompt: false,
      needsTotpVerify: false,
      needsMfaEnrollment: false,
    };
  }

  const reasonCheck = validateAdminMutationReason(input.reason);
  if (!reasonCheck.ok) {
    return {
      ok: false,
      status: 400,
      error: reasonCheck.code,
      message: reasonCheck.message,
      needsStepUpPrompt: false,
      needsTotpVerify: false,
      needsMfaEnrollment: false,
    };
  }

  const mintReqRes = buildAdminStepUpMintRequest(
    input.mode === 'status'
      ? {
          action: 'ADMIN_USER_STATUS',
          targetUserId: input.targetUserId,
          active: input.active,
          reason: reasonCheck.reason,
        }
      : {
          action: 'ADMIN_USER_ROLE',
          targetUserId: input.targetUserId,
          role: input.role,
          reason: reasonCheck.reason,
        }
  );
  if (!mintReqRes.ok) {
    return {
      ok: false,
      status: 400,
      error: mintReqRes.code,
      message: mintReqRes.message,
      needsStepUpPrompt: false,
      needsTotpVerify: false,
      needsMfaEnrollment: false,
    };
  }

  const baseUrl = deps?.baseUrl ?? '';
  const doFetch = deps?.fetchImpl ?? globalThis.fetch;

  const failFromCode = (
    status: number,
    code: string,
    rawMessage?: string,
    overrides?: { needsStepUpPrompt?: boolean; needsTotpVerify?: boolean }
  ): AdminStepUpExecutionResult => {
    const needsEnroll = ADMIN_STEP_UP_ENROLL_ERROR_CODES.has(code);
    const needsChallenge = code === 'MFA_CHALLENGE_REQUIRED' || code === 'STEP_UP_INVALID';
    const needsStepUp =
      overrides?.needsStepUpPrompt ??
      (!needsEnroll && (isStepUpPromptRequiredError(code) || needsChallenge));
    return {
      ok: false,
      status,
      error: code,
      message: formatAdminStepUpErrorMessage(code, rawMessage),
      needsStepUpPrompt: needsStepUp,
      needsTotpVerify: overrides?.needsTotpVerify ?? needsChallenge,
      needsMfaEnrollment: needsEnroll,
    };
  };

  // Optional 1: Verify TOTP first if caller entered a 6-digit code
  const trimmedTotp = input.totpCode?.trim() ?? '';
  if (trimmedTotp) {
    const verifyRes = await doFetch(`${baseUrl}/api/v1/auth/mfa/verify`, {
      method: 'POST',
      credentials: 'include',
      headers: buildCookieRequestHeaders({ method: 'POST', includeCsrf: true, hasJsonBody: true }),
      body: JSON.stringify({ code: trimmedTotp }),
      signal: input.signal,
    });
    const verifyPayload: unknown = await verifyRes.json().catch(() => null);
    if (!verifyRes.ok) {
      const err = readJsonErrorFields(verifyPayload, verifyRes.status);
      return failFromCode(verifyRes.status, err.code, err.message, {
        needsStepUpPrompt: true,
        needsTotpVerify: true,
      });
    }
    const parsedVerify = validateMfaVerifyResponse(verifyPayload);
    if (!parsedVerify.ok) {
      return failFromCode(verifyRes.status, 'INVALID_RESPONSE_SCHEMA', parsedVerify.reason, {
        needsStepUpPrompt: true,
        needsTotpVerify: true,
      });
    }
  }

  let stepUpToken = input.stepUpToken?.trim() ?? '';

  const mintActionStepUp = async (): Promise<
    { ok: true; token: string } | { ok: false; failure: AdminStepUpExecutionResult }
  > => {
    const stepRes = await doFetch(`${baseUrl}/api/v1/auth/mfa/step-up`, {
      method: 'POST',
      credentials: 'include',
      headers: buildCookieRequestHeaders({ method: 'POST', includeCsrf: true, hasJsonBody: true }),
      body: JSON.stringify(mintReqRes.payload),
      signal: input.signal,
    });
    const stepPayload: unknown = await stepRes.json().catch(() => null);
    if (!stepRes.ok) {
      const err = readJsonErrorFields(stepPayload, stepRes.status);
      return {
        ok: false,
        failure: failFromCode(stepRes.status, err.code, err.message),
      };
    }
    const parsedStepUp = validateMfaStepUpResponse(stepPayload);
    if (!parsedStepUp.ok) {
      return {
        ok: false,
        failure: failFromCode(stepRes.status, 'INVALID_RESPONSE_SCHEMA', parsedStepUp.reason),
      };
    }
    return { ok: true, token: parsedStepUp.value.stepUpToken };
  };

  if (!stepUpToken && trimmedTotp) {
    const minted = await mintActionStepUp();
    if (!minted.ok) return minted.failure;
    stepUpToken = minted.token;
  }

  const runMutation = async (tokenOverride?: string) => {
    if (!deps?.fetchImpl && !baseUrl) {
      // Standard productApiClient call preserves browser signal + Zod schema checks
      return input.mode === 'status'
        ? updateAdminUserStatus(
            input.targetUserId,
            { active: input.active, reason: reasonCheck.reason },
            { signal: input.signal, stepUpToken: tokenOverride }
          )
        : updateAdminUserRole(
            input.targetUserId,
            { role: input.role, reason: reasonCheck.reason },
            { signal: input.signal, stepUpToken: tokenOverride }
          );
    }

    const res = await doFetch(`${baseUrl}${mintReqRes.payload.path}`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        ...buildCookieRequestHeaders({ method: 'POST', includeCsrf: true, hasJsonBody: true }),
        ...(tokenOverride ? { 'X-MFA-Step-Up': tokenOverride } : {}),
      },
      body: JSON.stringify(mintReqRes.payload.body),
      signal: input.signal,
    });
    if (!res.ok) {
      const errPayload: unknown = await res.json().catch(() => null);
      const err = readJsonErrorFields(errPayload, res.status);
      return { ok: false as const, status: res.status, error: err.code, message: err.message };
    }
    const payload: unknown = await res.json().catch(() => null);
    return {
      ok: true as const,
      data: payload as ClientAdminUserMutationResponse,
    };
  };

  const firstAttempt = await runMutation(stepUpToken || undefined);
  if (firstAttempt.ok) {
    return {
      ok: true,
      data: firstAttempt.data,
      usedStepUp: Boolean(stepUpToken),
    };
  }

  // If step-up wasn't supplied yet and server requires it, try auto-minting action-bound grant once
  // (succeeds seamlessly when session MFA is already VERIFIED; otherwise requests 6-digit TOTP or enrollment).
  if (!stepUpToken && isStepUpPromptRequiredError(firstAttempt.error)) {
    const minted = await mintActionStepUp();
    if (!minted.ok) return minted.failure;

    const retryAttempt = await runMutation(minted.token);
    if (retryAttempt.ok) {
      return {
        ok: true,
        data: retryAttempt.data,
        usedStepUp: true,
      };
    }
    return failFromCode(retryAttempt.status, retryAttempt.error, retryAttempt.message);
  }

  return failFromCode(firstAttempt.status, firstAttempt.error, firstAttempt.message);
}
