/**
 * AtithiOps V4 — Non-PII Governance Decision Receipt Presenter & Validator
 *
 * Addresses Wave C audit finding (`waveCBindingsClient.ts:165-170`) with an
 * honest-unknown, PII-free UI presenter contract:
 *   - Strictly preserves missing backend `decisionSha256` as `'UNKNOWN'`
 *     (NEVER fabricates a fake or fallback decision hash)
 *   - Strictly validates `decidedAtUtcIso` as UTC ISO-8601 (`YYYY-MM-DDTHH:mm:ss(.sss)?Z`)
 *   - Enforces `mfaStepUpExpiresAtUtcIso: null` when absent OR whenever role is `AGENCY`/`WORKER`
 *   - Case-normalizes maker vs checker comparison (`makerCheckerDistinct: boolean`)
 *   - Masks actor identifiers so emails, domains, and phone numbers never reach UI badges
 *   - Enforces strict 4-role allowlist (`ADMIN|BUYER|AGENCY|WORKER` only — rejects `SYSTEM`/`OPERATOR`)
 *   - `Map`/`Set`/`Object.hasOwn` ONLY (zero `key in obj` operator usage)
 *
 * Uses Node built-ins only (`node:crypto`). Zero third-party dependencies.
 */

import crypto from 'node:crypto';

export const ALLOWED_FOUR_ROLES: Readonly<Record<string, 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER'>> = Object.freeze(
  Object.assign(Object.create(null) as Record<string, 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER'>, {
    ADMIN: 'ADMIN',
    BUYER: 'BUYER',
    AGENCY: 'AGENCY',
    WORKER: 'WORKER',
  })
);
export type AllowedFourRole = 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER';

export const ALLOWED_OUTCOMES: Readonly<Record<string, 'APPROVED' | 'REJECTED' | 'ESCALATED' | 'PENDING'>> =
  Object.freeze(
    Object.assign(Object.create(null) as Record<string, 'APPROVED' | 'REJECTED' | 'ESCALATED' | 'PENDING'>, {
      APPROVED: 'APPROVED',
      REJECTED: 'REJECTED',
      ESCALATED: 'ESCALATED',
      PENDING: 'PENDING',
    })
  );
export type DecisionOutcome = 'APPROVED' | 'REJECTED' | 'ESCALATED' | 'PENDING';

const MFA_ELIGIBLE_ROLES = new Set<AllowedFourRole>(['ADMIN', 'BUYER']);
const STRICT_UTC_ISO_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{3}))?Z$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;
const IDENT_RE = /^[A-Za-z0-9._:@+-]{2,128}$/;

export type ReceiptPresenterErrorCode =
  | 'INVALID_INPUT'
  | 'INVALID_TIMESTAMP'
  | 'FORBIDDEN_ROLE'
  | 'INVALID_OUTCOME'
  | 'INVALID_DIGEST_FORMAT';

export interface BackendApprovalRowInput {
  receiptId: string;
  tenantId: string;
  actionType: string;
  outcome: string;
  makerId: string;
  makerRole: string;
  checkerId: string;
  checkerRole: string;
  decisionSha256?: string | null;
  decidedAtUtcIso: string;
  mfaStepUpExpiresAtUtcIso?: string | null;
}

export interface SafeDecisionReceiptView {
  readonly receiptId: string;
  readonly tenantId: string;
  readonly actionType: string;
  readonly outcome: DecisionOutcome;
  readonly makerBadge: string;
  readonly makerRole: AllowedFourRole;
  readonly checkerBadge: string;
  readonly checkerRole: AllowedFourRole;
  readonly makerCheckerDistinct: boolean;
  readonly decisionSha256: string | 'UNKNOWN';
  readonly digestVerified: boolean;
  readonly decidedAtUtcIso: string;
  readonly mfaStepUpExpiresAtUtcIso: string | null;
  readonly presenterEnvelopeSha256: string;
}

export type PresentReceiptResult =
  | { ok: true; receipt: SafeDecisionReceiptView }
  | { ok: false; code: ReceiptPresenterErrorCode; reason: string };

/**
 * Parses and validates strict UTC ISO-8601 timestamps (`YYYY-MM-DDTHH:mm:ss(.sss)?Z`),
 * rejecting timezone offsets and calendar rollovers.
 */
export function isValidStrictUtcIso(raw: string): boolean {
  if (typeof raw !== 'string') return false;
  const match = STRICT_UTC_ISO_RE.exec(raw.trim());
  if (!match) return false;

  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const day = Number.parseInt(match[3], 10);
  const hour = Number.parseInt(match[4], 10);
  const minute = Number.parseInt(match[5], 10);
  const second = Number.parseInt(match[6], 10);
  const ms = match[7] ? Number.parseInt(match[7], 10) : 0;

  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
    return false;
  }

  const epochMs = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  const check = new Date(epochMs);
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() + 1 === month &&
    check.getUTCDate() === day &&
    check.getUTCHours() === hour &&
    check.getUTCMinutes() === minute &&
    check.getUTCSeconds() === second
  );
}

/**
 * Irreversibly masks actor identifiers (emails, phone numbers, opaque IDs) for UI receipt badges.
 */
export function maskActorIdentifierForBadge(rawActorId: string, roleLabel: AllowedFourRole): string {
  const trimmed = typeof rawActorId === 'string' ? rawActorId.trim() : '';
  if (!trimmed) {
    return `${roleLabel}:UNKNOWN`;
  }
  const digestTag = crypto.createHash('sha256').update(trimmed.toLowerCase(), 'utf8').digest('hex').slice(0, 6);

  // Email address -> hash-tagged badge without domain or local-part leak
  if (trimmed.includes('@')) {
    const local = trimmed.slice(0, trimmed.indexOf('@'));
    const lead = local.slice(0, 1).replace(/[^A-Za-z0-9]/g, '') || 'u';
    return `${roleLabel}:${lead}***#${digestTag}`;
  }

  // Phone-like / dense numeric identifier (>= 6 digits) -> last 2 digits + digest tag
  const digitsOnly = trimmed.replace(/\D/g, '');
  if (digitsOnly.length >= 6) {
    return `${roleLabel}:***${digitsOnly.slice(-2)}#${digestTag}`;
  }

  // Short opaque ID -> keep at most 3 leading safe chars + masked suffix + digest tag
  const safeHead = trimmed.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 3) || 'id';
  return `${roleLabel}:${safeHead}***#${digestTag}`;
}

function resolveAllowedRole(rawRole: string): AllowedFourRole | null {
  if (typeof rawRole !== 'string') return null;
  const trimmed = rawRole.trim();
  if (!Object.hasOwn(ALLOWED_FOUR_ROLES, trimmed)) {
    return null;
  }
  return ALLOWED_FOUR_ROLES[trimmed];
}

function resolveAllowedOutcome(rawOutcome: string): DecisionOutcome | null {
  if (typeof rawOutcome !== 'string') return null;
  const trimmed = rawOutcome.trim();
  if (!Object.hasOwn(ALLOWED_OUTCOMES, trimmed)) {
    return null;
  }
  return ALLOWED_OUTCOMES[trimmed];
}

/**
 * Maps a backend governance approval row into a non-PII, honest-unknown UI receipt DTO.
 */
export function presentDecisionReceipt(row: BackendApprovalRowInput): PresentReceiptResult {
  if (
    !row ||
    typeof row.receiptId !== 'string' ||
    !IDENT_RE.test(row.receiptId.trim()) ||
    typeof row.tenantId !== 'string' ||
    !IDENT_RE.test(row.tenantId.trim()) ||
    typeof row.actionType !== 'string' ||
    row.actionType.trim().length < 2
  ) {
    return { ok: false, code: 'INVALID_INPUT', reason: 'Missing or malformed receiptId, tenantId, or actionType' };
  }

  if (
    typeof row.makerId !== 'string' ||
    row.makerId.trim().length < 2 ||
    typeof row.checkerId !== 'string' ||
    row.checkerId.trim().length < 2
  ) {
    return { ok: false, code: 'INVALID_INPUT', reason: 'Missing or malformed makerId / checkerId' };
  }

  const makerRole = resolveAllowedRole(row.makerRole);
  const checkerRole = resolveAllowedRole(row.checkerRole);
  if (!makerRole || !checkerRole) {
    return {
      ok: false,
      code: 'FORBIDDEN_ROLE',
      reason: 'Only ADMIN|BUYER|AGENCY|WORKER roles are permitted (SYSTEM/OPERATOR rejected)',
    };
  }

  const outcome = resolveAllowedOutcome(row.outcome);
  if (!outcome) {
    return { ok: false, code: 'INVALID_OUTCOME', reason: `Unsupported decision outcome "${String(row.outcome)}"` };
  }

  if (!isValidStrictUtcIso(row.decidedAtUtcIso)) {
    return {
      ok: false,
      code: 'INVALID_TIMESTAMP',
      reason: 'decidedAtUtcIso must be a valid strict UTC ISO-8601 timestamp',
    };
  }
  const decidedAtUtcIso = row.decidedAtUtcIso.trim();

  // Honest-unknown SHA-256 handling: never fabricate a hash when backend value is absent
  let decisionSha256: string | 'UNKNOWN' = 'UNKNOWN';
  let digestVerified = false;
  if (row.decisionSha256 !== undefined && row.decisionSha256 !== null) {
    const rawDigest = String(row.decisionSha256).trim();
    if (rawDigest.length === 0 || rawDigest.toUpperCase() === 'UNKNOWN') {
      decisionSha256 = 'UNKNOWN';
      digestVerified = false;
    } else if (SHA256_HEX_RE.test(rawDigest)) {
      decisionSha256 = rawDigest.toLowerCase();
      digestVerified = true;
    } else {
      return {
        ok: false,
        code: 'INVALID_DIGEST_FORMAT',
        reason: 'decisionSha256 must be 64-char hex SHA-256 or absent/UNKNOWN',
      };
    }
  }

  // MFA step-up expiry: strictly null for AGENCY/WORKER or when absent; strict UTC ISO if provided
  let mfaStepUpExpiresAtUtcIso: string | null = null;
  if (MFA_ELIGIBLE_ROLES.has(checkerRole) && row.mfaStepUpExpiresAtUtcIso !== undefined && row.mfaStepUpExpiresAtUtcIso !== null) {
    const mfaTrimmed = String(row.mfaStepUpExpiresAtUtcIso).trim();
    if (mfaTrimmed.length > 0) {
      if (!isValidStrictUtcIso(mfaTrimmed)) {
        return {
          ok: false,
          code: 'INVALID_TIMESTAMP',
          reason: 'mfaStepUpExpiresAtUtcIso must be a valid strict UTC ISO-8601 timestamp',
        };
      }
      mfaStepUpExpiresAtUtcIso = mfaTrimmed;
    }
  }

  const makerCheckerDistinct = row.makerId.trim().toLowerCase() !== row.checkerId.trim().toLowerCase();
  const makerBadge = maskActorIdentifierForBadge(row.makerId, makerRole);
  const checkerBadge = maskActorIdentifierForBadge(row.checkerId, checkerRole);

  const canonicalEnvelope = [
    row.receiptId.trim(),
    row.tenantId.trim(),
    row.actionType.trim(),
    outcome,
    makerBadge,
    makerRole,
    checkerBadge,
    checkerRole,
    String(makerCheckerDistinct),
    decisionSha256,
    decidedAtUtcIso,
    mfaStepUpExpiresAtUtcIso ?? 'NULL_MFA',
  ].join('|');

  const presenterEnvelopeSha256 = crypto.createHash('sha256').update(canonicalEnvelope, 'utf8').digest('hex');

  return {
    ok: true,
    receipt: Object.freeze({
      receiptId: row.receiptId.trim(),
      tenantId: row.tenantId.trim(),
      actionType: row.actionType.trim(),
      outcome,
      makerBadge,
      makerRole,
      checkerBadge,
      checkerRole,
      makerCheckerDistinct,
      decisionSha256,
      digestVerified,
      decidedAtUtcIso,
      mfaStepUpExpiresAtUtcIso,
      presenterEnvelopeSha256,
    }),
  };
}
