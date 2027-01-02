/**
 * AtithiOps GM25 Agency Vault — privacy & session-scope guards (CPO #008 P0).
 *
 * Pure, framework-free helpers shared by the three AgencyVault compliance panels
 * (`AgencyVaultPfEsicPanel`, `AgencyVaultLicencesPanel`, `AgencyVaultInsurancePanel`)
 * so the panels cannot drift apart on the three confirmed P0s:
 *
 *   1. PII FLASH — raw Aadhaar / UAN / PAN / phone numbers must never be written
 *      into a controlled `<input value>`. `evaluateMaskedRefInput` runs the
 *      canonical `detectRawCompliancePii` guard BEFORE any controlled-state
 *      update and returns an EMPTY value for rejected input, so the raw string
 *      can never reach the DOM (not even for a single render).
 *   2. CROSS-USER / CROSS-ROLE CACHE COLLISION — every compliance resource key
 *      is scoped by the authenticated user id AND role (plus tenant), so two
 *      identities inside one tenant can never reuse each other's cached rows.
 *   3. STALE SHARED-DEVICE STATE — panels reset cursor, form, notice and error
 *      state whenever the session identity changes (token, user id, tenant id,
 *      role). `agencyVaultSessionResetSignature` folds those four inputs into
 *      one comparable signature so the reset can never miss a change.
 */

import type { ClientSessionUser } from '../../../domain/productApiClient';
import { detectRawCompliancePii } from './complianceShared';

/** Scope part used when a session identity is not (yet) known. */
export const ANON_AGENCY_VAULT_SCOPE = 'anon';

export interface AgencyVaultSessionScope {
  /** Authenticated user id (`ClientSessionUser.sub`), or `anon`. */
  userId: string;
  /** Authenticated role (`ClientSessionUser.role`), or `anon`. */
  role: string;
  /** Authenticated tenant id (`ClientSessionUser.tenantId`), or `anon`. */
  tenantId: string;
}

function normalizeScopePart(value: string | null | undefined): string {
  const trimmed = (value ?? '').trim();
  return trimmed || ANON_AGENCY_VAULT_SCOPE;
}

/**
 * Identity scope of the current session.
 *
 * NOTE: the session user's identifier field is `sub` (see `ClientSessionUser`);
 * it is the authenticated user id and is always part of every scope.
 */
export function agencyVaultSessionScope(
  authUser?: ClientSessionUser | null
): AgencyVaultSessionScope {
  return {
    userId: normalizeScopePart(authUser?.sub),
    role: normalizeScopePart(authUser?.role),
    tenantId: normalizeScopePart(authUser?.tenantId),
  };
}

/**
 * Identity-scoped resource cache key.
 *
 * The user id AND the role are always embedded, so:
 *   - two different users inside the same tenant never share a cache entry;
 *   - the same user acting under a different role never reuses a cache entry
 *     that was populated under the previous role.
 */
export function agencyVaultResourceKey(
  scope: AgencyVaultSessionScope,
  resource: string,
  cursor?: string | null
): string {
  return `${resource}|u:${scope.userId}|r:${scope.role}|t:${scope.tenantId}|c:${cursor ?? ''}`;
}

/**
 * Single comparable signature of the whole session identity.
 *
 * Changes whenever the auth token, the user id, the tenant id or the role
 * changes — i.e. exactly the shared-device handover cases.
 */
export function agencyVaultSessionResetSignature(
  authToken: string | null | undefined,
  authUser?: ClientSessionUser | null
): string {
  const scope = agencyVaultSessionScope(authUser);
  const token = (authToken ?? '').trim();
  return `${token || 'anon-token'}|u:${scope.userId}|r:${scope.role}|t:${scope.tenantId}`;
}

export interface MaskedRefGuardOptions {
  /** Local masked-reference format check (e.g. `UAN-1A2B`). */
  formatPattern: RegExp;
  /** Message shown when the format check fails. */
  formatErrorMessage: string;
  /** Message shown when the masked reference passes the local format check. */
  successMessage?: string | null;
}

export interface MaskedRefGuardResult {
  /** Value that is SAFE to place in the controlled input. Never raw PII. */
  value: string;
  /** Message to surface, or `null` when there is nothing to report. */
  message: string | null;
  /** True only when the masked reference passed the local format check. */
  valid: boolean;
  /** True when the raw compliance PII guard rejected the input. */
  piiBlocked: boolean;
}

/**
 * PII-safe evaluation of a masked-reference text field.
 *
 * The raw compliance PII guard runs FIRST — before any controlled-state update —
 * and rejected input is replaced by an empty string, so a raw UAN, Aadhaar, PAN
 * or phone number never reaches `<input value>`.
 */
export function evaluateMaskedRefInput(
  raw: string,
  options: MaskedRefGuardOptions
): MaskedRefGuardResult {
  const trimmed = raw.trim();

  // 1. PII guard first: raw statutory identifiers are blocked outright.
  const piiError = detectRawCompliancePii(trimmed);
  if (piiError) {
    return { value: '', message: piiError, valid: false, piiBlocked: true };
  }

  // 2. Empty input clears the field and reports nothing.
  if (!trimmed) {
    return { value: '', message: null, valid: false, piiBlocked: false };
  }

  const normalized = trimmed.toUpperCase();

  // 3. Masked-reference format check.
  if (!options.formatPattern.test(normalized)) {
    return {
      value: normalized,
      message: options.formatErrorMessage,
      valid: false,
      piiBlocked: false,
    };
  }

  return {
    value: normalized,
    message: options.successMessage ?? null,
    valid: true,
    piiBlocked: false,
  };
}
