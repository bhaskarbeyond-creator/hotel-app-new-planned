/**
 * AtithiOps GM25 Agency Vault — privacy & session-scope guards (CPO #008 P0).
 *
 * Pure, framework-free helpers shared by the three AgencyVault compliance panels
 * (`AgencyVaultPfEsicPanel`, `AgencyVaultLicencesPanel`, `AgencyVaultInsurancePanel`)
 * so the panels cannot drift apart on the three confirmed P0s:
 *
 *   1. PII FLASH — raw Aadhaar / UAN / PAN / phone numbers must never be written
 *      into a controlled `<input value>`. `evaluateMaskedRefInput` runs the raw
 *      PII guard BEFORE any controlled-state update and returns an EMPTY value for
 *      rejected input, so the raw string can never reach the DOM (not even for a
 *      single render).
 *   2. CROSS-USER / CROSS-ROLE CACHE COLLISION — every compliance resource key
 *      is scoped by the authenticated user id AND role (plus tenant), so two
 *      identities inside one tenant can never reuse each other's cached rows.
 *   3. STALE SHARED-DEVICE STATE — panels reset cursor, form, notice and error
 *      state whenever the session identity changes (token, user id, tenant id,
 *      role). `agencyVaultSessionResetSignature` folds those four inputs into
 *      one comparable signature so the reset can never miss a change.
 *
 * The PII guard is Unicode-hardened on purpose: a masked-reference field is
 * operator-typed free text, so a raw statutory identifier can be smuggled in
 * through compatibility forms (full-width digits/letters), format characters
 * that render no ink (zero-width space/joiner, BOM, bidi marks, soft hyphen) or non-ASCII
 * decimal digits (Arabic-Indic, Devanagari, mathematical bold). Everything is
 * therefore canonicalised BEFORE detection, and the canonical form — never the
 * raw input — is what reaches the controlled input value.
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

// ---------------------------------------------------------------------------
// Unicode-hardened raw PII detection
// ---------------------------------------------------------------------------

/** Format characters: zero-width space/joiner, BOM, bidi marks, soft hyphen, … */
const CF_FORMAT_CHAR_RE = /\p{Cf}/gu;
/** Any Unicode decimal digit (ASCII, Arabic-Indic, Devanagari, mathematical, …). */
const ND_DECIMAL_DIGIT_RE = /\p{Nd}/u;
/**
 * A digit run whose groups are joined by whitespace, hyphen, underscore or a
 * combining mark — the separators an operator (or an obfuscation attempt) uses to
 * break one raw identifier into pieces.
 */
const GROUPED_DIGIT_RUN_RE = /[0-9][0-9\s\-_\p{M}]*/gu;

/** Minimum digit count that can carry a raw 10-digit phone / statutory id. */
const RAW_STATUTORY_DIGIT_MIN = 10;

const RAW_GROUPED_DIGIT_MESSAGE =
  'Full numeric statutory IDs (10+ digits) are strictly blocked; enter masked last-4 format only.';

/**
 * Folds one non-ASCII decimal digit to its ASCII equivalent.
 *
 * The numeric value of a Unicode decimal digit is its code point minus the code
 * point of the zero of the same decimal set (U+0660 ARABIC-INDIC DIGIT ZERO is
 * '0', U+0966 DEVANAGARI DIGIT ZERO is '0', and so on).
 */
function foldDecimalDigitToAscii(digit: string): string {
  const codePoint = digit.codePointAt(0);
  if (codePoint === undefined) return digit;
  let zero = codePoint;
  while (zero > 0) {
    const previous = String.fromCodePoint(zero - 1);
    if (!ND_DECIMAL_DIGIT_RE.test(previous)) break;
    zero -= 1;
  }
  const value = codePoint - zero;
  return value >= 0 && value <= 9 ? String.fromCharCode(48 + value) : digit;
}

/**
 * Canonical form of a masked-reference candidate.
 *
 *   1. NFKC — folds compatibility forms (full-width digits/letters/hyphen, …).
 *   2. Strips `\p{Cf}` format characters (zero-width space/joiner, BOM, bidi
 *      marks, soft hyphen, word joiner, …) that would otherwise hide digits.
 *   3. Folds non-ASCII `\p{Nd}` decimal digits to ASCII `0-9`.
 *
 * The canonical form is the ONLY form that is ever detected against or written
 * into the controlled input, so an obfuscated raw identifier cannot survive.
 */
export function canonicalizeCompliancePiiCandidate(raw: string): string {
  let canonical = typeof raw === 'string' ? raw : '';
  // `normalize` only throws for an unknown form, and "NFKC" is always known, so
  // this call cannot swallow a runtime error. Lone surrogates are returned
  // unchanged by the specification rather than raising.
  canonical = canonical.normalize('NFKC');
  canonical = canonical.replace(CF_FORMAT_CHAR_RE, '');
  canonical = canonical.replace(/\p{Nd}/gu, (digit) => foldDecimalDigitToAscii(digit));
  return canonical;
}

/**
 * Finds a grouped digit run that carries a raw statutory id.
 *
 * The run may be prefixed ("uan=98765 43210", "ref:1234 5678 9012") and its
 * groups may be separated by whitespace, hyphen, underscore or a combining mark.
 */
function findGroupedRawDigitRun(canonical: string): string | null {
  GROUPED_DIGIT_RUN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = GROUPED_DIGIT_RUN_RE.exec(canonical)) !== null) {
    const run = match[0];
    const digitCount = (run.match(/[0-9]/g) ?? []).length;
    if (digitCount >= RAW_STATUTORY_DIGIT_MIN) return run;
    if (run.length === 0) GROUPED_DIGIT_RUN_RE.lastIndex += 1;
  }
  return null;
}

/**
 * Raw PII guard for the AgencyVault masked-reference fields.
 *
 * Runs the canonical compliance detector on the canonicalised input and, in
 * addition, blocks any grouped digit run that carries a raw 10-digit phone or
 * statutory id — including runs the plain detector cannot see because their
 * digits are split by separators or glued to a prefix.
 */
export function detectRawAgencyVaultPii(raw: string): string | null {
  const canonical = canonicalizeCompliancePiiCandidate(raw);
  const shared = detectRawCompliancePii(canonical);
  if (shared) return shared;
  if (findGroupedRawDigitRun(canonical) !== null) return RAW_GROUPED_DIGIT_MESSAGE;
  return null;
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
 * or phone number never reaches `<input value>`. The value that is written back
 * is the canonicalised form, so compatibility characters and format characters
 * that render no ink never reach the controlled input either.
 */
export function evaluateMaskedRefInput(
  raw: string,
  options: MaskedRefGuardOptions
): MaskedRefGuardResult {
  const canonical = canonicalizeCompliancePiiCandidate(raw).trim();

  // 1. PII guard first: raw statutory identifiers are blocked outright.
  const piiError = detectRawAgencyVaultPii(canonical);
  if (piiError) {
    return { value: '', message: piiError, valid: false, piiBlocked: true };
  }

  // 2. Empty input clears the field and reports nothing.
  if (!canonical) {
    return { value: '', message: null, valid: false, piiBlocked: false };
  }

  const normalized = canonical.toUpperCase();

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
