/**
 * AtithiOps V4 — Zero-Dependency Dispute & Appeal Evidence-Pack Verifier
 *
 * Security & Governance Guarantees:
 *   1. Cryptographic SHA-256 verification (`64` lowercase hex) of every attached evidence
 *      artifact, detecting digest format violations, payload tampering, and duplicate IDs.
 *   2. Strict cross-org Maker != Checker governance:
 *        - Maker MUST be `AGENCY` or `WORKER`
 *        - Checker MUST be `ADMIN` or `BUYER` with `checkerUserId !== makerUserId`
 *        - Valid Checker MFA step-up grant age (`0 <= ageSeconds <= 300`)
 *        - `SYSTEM` role strictly forbidden on both maker and checker sides
 *   3. Rejects raw PII (`aadhaar`, `pan`, `otp`, `upi`, Indian phone) in appeal notes.
 *   4. Validates exact `BigInt` paise adjustment amounts with strict `workerPlatformFeePaise === 0n`.
 */

import { createHash } from 'node:crypto';

export type MakerRole = 'AGENCY' | 'WORKER';
export type CheckerRole = 'ADMIN' | 'BUYER';
export type CheckerDecision = 'APPROVE' | 'REJECT';

export type EvidenceVerifierFindingCode =
  | 'INVALID_INPUT'
  | 'EMPTY_EVIDENCE_PACK'
  | 'DUPLICATE_ARTIFACT_ID'
  | 'INVALID_ARTIFACT_ID'
  | 'INVALID_DIGEST_FORMAT'
  | 'EVIDENCE_TAMPERED'
  | 'PACK_DIGEST_MISMATCH'
  | 'SYSTEM_ROLE_FORBIDDEN'
  | 'INVALID_MAKER_ROLE'
  | 'INVALID_CHECKER_ROLE'
  | 'MAKER_CHECKER_VIOLATION'
  | 'CROSS_TENANT_FORBIDDEN'
  | 'MFA_STEP_UP_REQUIRED'
  | 'MFA_STEP_UP_EXPIRED'
  | 'INVALID_DECISION'
  | 'RAW_PII_IN_APPEAL_NOTES'
  | 'INVALID_PAISE_AMOUNT'
  | 'WORKER_PLATFORM_FEE_FORBIDDEN';

export type PiiViolationCategory = 'AADHAAR' | 'PAN' | 'OTP' | 'UPI' | 'PHONE';

export interface EvidenceVerifierFinding {
  readonly code: EvidenceVerifierFindingCode;
  readonly field: string;
  readonly message: string;
}

export interface DisputeEvidenceArtifact {
  readonly artifactId: string;
  readonly sha256Hex: string;
  readonly mimeType?: string;
  /** Optional raw payload bytes/text; if present, SHA-256 digest MUST match `sha256Hex`. */
  readonly content?: string | Uint8Array;
  /** Optional expected manifest SHA-256; if present, `sha256Hex` MUST match it. */
  readonly expectedSha256Hex?: string;
}

export interface DisputeEvidencePackInput {
  readonly disputeId: string;
  readonly tenantId: string;
  readonly makerUserId: string;
  readonly makerRole: string;
  readonly makerTenantId?: string;
  readonly checkerUserId: string;
  readonly checkerRole: string;
  readonly checkerTenantId?: string;
  readonly checkerDecision: string;
  /** Elapsed age in seconds since checker's MFA step-up verification (must be 0..300). */
  readonly mfaStepUpAgeSeconds?: number;
  /** Alternative timestamp pair (epoch ms) used when `mfaStepUpAgeSeconds` is omitted. */
  readonly mfaVerifiedAtMs?: number;
  readonly evaluatedAtMs?: number;
  readonly appealNotes: string;
  readonly checkerNotes?: string;
  readonly adjustmentAmountPaise: bigint | string | number;
  readonly workerPlatformFeePaise: bigint | string | number;
  readonly maxAllowedAdjustmentPaise?: bigint | string | number;
  readonly artifacts: readonly DisputeEvidenceArtifact[];
  readonly expectedPackDigestSha256?: string;
}

export interface DisputeEvidencePackVerificationResult {
  readonly ok: boolean;
  readonly findings: readonly EvidenceVerifierFinding[];
  readonly verifiedArtifactCount: number;
  readonly packDigestSha256: string | null;
  readonly mfaAgeSeconds: number | null;
  readonly normalizedAmounts: {
    readonly adjustmentAmountPaise: string;
    readonly workerPlatformFeePaise: '0';
  } | null;
}

export const MAX_MFA_STEP_UP_AGE_SECONDS = 300;
export const SHA256_LOWER_HEX_RE = /^[0-9a-f]{64}$/;
export const ALLOWED_MAKER_ROLES: ReadonlySet<string> = new Set(['AGENCY', 'WORKER']);
export const ALLOWED_CHECKER_ROLES: ReadonlySet<string> = new Set(['ADMIN', 'BUYER']);
export const ALLOWED_DECISIONS: ReadonlySet<string> = new Set(['APPROVE', 'REJECT']);

const FORBIDDEN_ID_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_CHAR_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069]/;

// PII detectors for appeal / checker notes (masked variants like XXXX-XXXX-1234 or a***@upi are allowed)
const AADHAAR_RAW_RE = /(?<![A-Za-z0-9-])\d{4}(?:[\s-]\d{4}[\s-]\d{4}|\d{8})(?![A-Za-z0-9-])/;
const PAN_RAW_RE = /\b(?!XXXXX)[A-Z]{5}\d{4}[A-Z]\b/i;
const OTP_RAW_RE =
  /\b(?:(?:otp|one[- ]time[- ]password)(?:\s+(?:is|code|pin|was|number))*\s*[:=#-]?\s*\d{4,8}|\d{4,8}\s*otp)\b/i;
const UPI_RAW_RE = /\b(?![a-z0-9._-]*\*\*\*)[a-z0-9._-]{2,64}@[a-z]{2,32}\b/i;
const INDIAN_PHONE_RAW_RE =
  /(?<![A-Za-z0-9-])(?:\+?91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}(?![A-Za-z0-9-])/;

/**
 * Computes canonical lowercase SHA-256 hex digest for UTF-8 strings or binary bytes.
 */
export function computeSha256Hex(payload: string | Uint8Array): string {
  return createHash('sha256').update(payload).digest('hex');
}

/**
 * Strictly parses unsigned integer `BigInt` paise amounts (accepts `bigint`, safe integer
 * `number`, or decimal integer `string`; rejects floats, negatives, NaN, and non-digits).
 */
export function parseUnsignedBigIntPaise(
  raw: unknown,
  fieldName: string
):
  | { readonly ok: true; readonly value: bigint }
  | { readonly ok: false; readonly finding: EvidenceVerifierFinding } {
  if (typeof raw === 'bigint') {
    if (raw < 0n) {
      return {
        ok: false,
        finding: {
          code: 'INVALID_PAISE_AMOUNT',
          field: fieldName,
          message: `${fieldName} must be non-negative`,
        },
      };
    }
    return { ok: true, value: raw };
  }
  if (typeof raw === 'number') {
    if (!Number.isSafeInteger(raw) || raw < 0) {
      return {
        ok: false,
        finding: {
          code: 'INVALID_PAISE_AMOUNT',
          field: fieldName,
          message: `${fieldName} must be a non-negative safe integer`,
        },
      };
    }
    return { ok: true, value: BigInt(raw) };
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) {
      return {
        ok: false,
        finding: {
          code: 'INVALID_PAISE_AMOUNT',
          field: fieldName,
          message: `${fieldName} must be a canonical unsigned integer string`,
        },
      };
    }
    return { ok: true, value: BigInt(trimmed) };
  }
  return {
    ok: false,
    finding: {
      code: 'INVALID_PAISE_AMOUNT',
      field: fieldName,
      message: `${fieldName} must be a bigint or unsigned integer`,
    },
  };
}

/**
 * Scans free-text appeal/reviewer notes for raw unmasked PII (`AADHAAR`, `PAN`, `OTP`, `UPI`, `PHONE`).
 */
export function scanAppealTextForRawPii(
  text: string
): readonly { readonly category: PiiViolationCategory; readonly message: string }[] {
  if (typeof text !== 'string' || text.length === 0) return [];
  const hits: { category: PiiViolationCategory; message: string }[] = [];

  if (AADHAAR_RAW_RE.test(text)) {
    hits.push({ category: 'AADHAAR', message: 'Raw 12-digit Aadhaar identifier detected in notes' });
  }
  if (PAN_RAW_RE.test(text)) {
    hits.push({ category: 'PAN', message: 'Raw Indian PAN identifier detected in notes' });
  }
  if (OTP_RAW_RE.test(text)) {
    hits.push({ category: 'OTP', message: 'Raw OTP verification code detected in notes' });
  }
  if (UPI_RAW_RE.test(text)) {
    hits.push({ category: 'UPI', message: 'Raw UPI VPA handle detected in notes' });
  }
  if (INDIAN_PHONE_RAW_RE.test(text)) {
    hits.push({ category: 'PHONE', message: 'Raw 10-digit Indian phone number detected in notes' });
  }

  return hits;
}

function resolveMfaAgeSeconds(
  input: DisputeEvidencePackInput
):
  | { readonly ok: true; readonly ageSeconds: number }
  | { readonly ok: false; readonly finding: EvidenceVerifierFinding } {
  if (typeof input.mfaStepUpAgeSeconds === 'number') {
    const age = input.mfaStepUpAgeSeconds;
    if (!Number.isFinite(age) || age < 0) {
      return {
        ok: false,
        finding: {
          code: 'MFA_STEP_UP_REQUIRED',
          field: 'mfaStepUpAgeSeconds',
          message: 'MFA step-up grant age must be a finite non-negative number of seconds',
        },
      };
    }
    if (age > MAX_MFA_STEP_UP_AGE_SECONDS) {
      return {
        ok: false,
        finding: {
          code: 'MFA_STEP_UP_EXPIRED',
          field: 'mfaStepUpAgeSeconds',
          message: `MFA step-up grant expired (${age}s > ${MAX_MFA_STEP_UP_AGE_SECONDS}s limit)`,
        },
      };
    }
    return { ok: true, ageSeconds: age };
  }

  if (typeof input.mfaVerifiedAtMs === 'number' && typeof input.evaluatedAtMs === 'number') {
    if (!Number.isFinite(input.mfaVerifiedAtMs) || !Number.isFinite(input.evaluatedAtMs)) {
      return {
        ok: false,
        finding: {
          code: 'MFA_STEP_UP_REQUIRED',
          field: 'mfaVerifiedAtMs',
          message: 'MFA verification timestamps must be finite epoch milliseconds',
        },
      };
    }
    if (input.evaluatedAtMs < input.mfaVerifiedAtMs) {
      return {
        ok: false,
        finding: {
          code: 'MFA_STEP_UP_REQUIRED',
          field: 'mfaVerifiedAtMs',
          message: 'MFA verification timestamp cannot be in the future relative to server evaluation clock',
        },
      };
    }
    const ageSeconds = (input.evaluatedAtMs - input.mfaVerifiedAtMs) / 1000;
    if (ageSeconds > MAX_MFA_STEP_UP_AGE_SECONDS) {
      return {
        ok: false,
        finding: {
          code: 'MFA_STEP_UP_EXPIRED',
          field: 'mfaVerifiedAtMs',
          message: `MFA step-up grant expired (${ageSeconds}s > ${MAX_MFA_STEP_UP_AGE_SECONDS}s limit)`,
        },
      };
    }
    return { ok: true, ageSeconds };
  }

  return {
    ok: false,
    finding: {
      code: 'MFA_STEP_UP_REQUIRED',
      field: 'mfaStepUpAgeSeconds',
      message: 'Valid Checker MFA step-up grant (<= 300s) is required',
    },
  };
}

/**
 * Verifies a complete dispute/appeal evidence pack failing closed on any cryptographic,
 * RBAC/Maker!=Checker, MFA freshness, PII leakage, or BigInt paise fee violation.
 */
export function verifyDisputeEvidencePack(
  input: DisputeEvidencePackInput
): DisputeEvidencePackVerificationResult {
  const findings: EvidenceVerifierFinding[] = [];

  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    findings.push({
      code: 'INVALID_INPUT',
      field: 'pack',
      message: 'Evidence pack payload must be an object',
    });
    return {
      ok: false,
      findings,
      verifiedArtifactCount: 0,
      packDigestSha256: null,
      mfaAgeSeconds: null,
      normalizedAmounts: null,
    };
  }

  // 1. Validate core identifiers & roles (zero SYSTEM role; AGENCY/WORKER maker -> ADMIN/BUYER checker)
  if (typeof input.disputeId !== 'string' || input.disputeId.trim().length === 0) {
    findings.push({ code: 'INVALID_INPUT', field: 'disputeId', message: 'disputeId is required' });
  }
  if (typeof input.tenantId !== 'string' || input.tenantId.trim().length === 0) {
    findings.push({ code: 'INVALID_INPUT', field: 'tenantId', message: 'tenantId is required' });
  }

  const makerRole = typeof input.makerRole === 'string' ? input.makerRole.trim() : '';
  const checkerRole = typeof input.checkerRole === 'string' ? input.checkerRole.trim() : '';

  if (makerRole.toUpperCase() === 'SYSTEM') {
    findings.push({
      code: 'SYSTEM_ROLE_FORBIDDEN',
      field: 'makerRole',
      message: 'SYSTEM role is strictly forbidden in dispute governance',
    });
  } else if (!ALLOWED_MAKER_ROLES.has(makerRole)) {
    findings.push({
      code: 'INVALID_MAKER_ROLE',
      field: 'makerRole',
      message: 'Appeal maker role must be AGENCY or WORKER',
    });
  }

  if (checkerRole.toUpperCase() === 'SYSTEM') {
    findings.push({
      code: 'SYSTEM_ROLE_FORBIDDEN',
      field: 'checkerRole',
      message: 'SYSTEM role is strictly forbidden in dispute governance',
    });
  } else if (!ALLOWED_CHECKER_ROLES.has(checkerRole)) {
    findings.push({
      code: 'INVALID_CHECKER_ROLE',
      field: 'checkerRole',
      message: 'Appeal checker role must be ADMIN or BUYER',
    });
  }

  const makerUser = typeof input.makerUserId === 'string' ? input.makerUserId.trim() : '';
  const checkerUser = typeof input.checkerUserId === 'string' ? input.checkerUserId.trim() : '';
  if (!makerUser || !checkerUser) {
    findings.push({
      code: 'MAKER_CHECKER_VIOLATION',
      field: 'checkerUserId',
      message: 'Both makerUserId and checkerUserId are required',
    });
  } else if (makerUser.toLowerCase() === checkerUser.toLowerCase()) {
    findings.push({
      code: 'MAKER_CHECKER_VIOLATION',
      field: 'checkerUserId',
      message: 'Maker != Checker violation: checkerUserId must differ from makerUserId',
    });
  }

  const baseTenant = typeof input.tenantId === 'string' ? input.tenantId.trim().toLowerCase() : '';
  if (
    input.makerTenantId !== undefined &&
    input.makerTenantId.trim().toLowerCase() !== baseTenant
  ) {
    findings.push({
      code: 'CROSS_TENANT_FORBIDDEN',
      field: 'makerTenantId',
      message: 'Maker tenantId does not match dispute tenantId',
    });
  }
  if (
    input.checkerTenantId !== undefined &&
    input.checkerTenantId.trim().toLowerCase() !== baseTenant
  ) {
    findings.push({
      code: 'CROSS_TENANT_FORBIDDEN',
      field: 'checkerTenantId',
      message: 'Checker tenantId does not match dispute tenantId',
    });
  }

  const decision = typeof input.checkerDecision === 'string' ? input.checkerDecision.trim() : '';
  if (!ALLOWED_DECISIONS.has(decision)) {
    findings.push({
      code: 'INVALID_DECISION',
      field: 'checkerDecision',
      message: 'checkerDecision must be APPROVE or REJECT',
    });
  }

  // 2. Enforce Checker MFA step-up grant age <= 300s
  const mfaCheck = resolveMfaAgeSeconds(input);
  let mfaAgeSeconds: number | null = null;
  if (!mfaCheck.ok) {
    findings.push(mfaCheck.finding);
  } else {
    mfaAgeSeconds = mfaCheck.ageSeconds;
  }

  // 3. Reject raw PII in appeal & checker notes
  if (typeof input.appealNotes !== 'string' || input.appealNotes.trim().length === 0) {
    findings.push({
      code: 'INVALID_INPUT',
      field: 'appealNotes',
      message: 'appealNotes must be a non-empty string',
    });
  } else {
    if (CONTROL_CHAR_RE.test(input.appealNotes)) {
      findings.push({
        code: 'INVALID_INPUT',
        field: 'appealNotes',
        message: 'appealNotes contains disallowed control characters',
      });
    }
    for (const hit of scanAppealTextForRawPii(input.appealNotes)) {
      findings.push({
        code: 'RAW_PII_IN_APPEAL_NOTES',
        field: 'appealNotes',
        message: `${hit.category}: ${hit.message}`,
      });
    }
  }
  if (typeof input.checkerNotes === 'string' && input.checkerNotes.length > 0) {
    if (CONTROL_CHAR_RE.test(input.checkerNotes)) {
      findings.push({
        code: 'INVALID_INPUT',
        field: 'checkerNotes',
        message: 'checkerNotes contains disallowed control characters',
      });
    }
    for (const hit of scanAppealTextForRawPii(input.checkerNotes)) {
      findings.push({
        code: 'RAW_PII_IN_APPEAL_NOTES',
        field: 'checkerNotes',
        message: `${hit.category}: ${hit.message}`,
      });
    }
  }

  // 4. Validate BigInt paise adjustment amounts and workerPlatformFeePaise === 0n
  const adjRes = parseUnsignedBigIntPaise(input.adjustmentAmountPaise, 'adjustmentAmountPaise');
  const feeRes = parseUnsignedBigIntPaise(input.workerPlatformFeePaise, 'workerPlatformFeePaise');
  if (!adjRes.ok) findings.push(adjRes.finding);
  if (!feeRes.ok) {
    findings.push(feeRes.finding);
  } else if (feeRes.value !== 0n) {
    findings.push({
      code: 'WORKER_PLATFORM_FEE_FORBIDDEN',
      field: 'workerPlatformFeePaise',
      message: 'workerPlatformFeePaise must strictly equal 0n (₹0 worker fee invariant)',
    });
  }

  if (input.maxAllowedAdjustmentPaise !== undefined && adjRes.ok) {
    const capRes = parseUnsignedBigIntPaise(
      input.maxAllowedAdjustmentPaise,
      'maxAllowedAdjustmentPaise'
    );
    if (!capRes.ok) {
      findings.push(capRes.finding);
    } else if (adjRes.value > capRes.value) {
      findings.push({
        code: 'INVALID_PAISE_AMOUNT',
        field: 'adjustmentAmountPaise',
        message: 'adjustmentAmountPaise exceeds maxAllowedAdjustmentPaise',
      });
    }
  }

  // 5. Verify attached evidence artifacts (SHA-256 format, tamper detection, duplicate IDs)
  let verifiedArtifactCount = 0;
  let packDigestSha256: string | null = null;

  if (!Array.isArray(input.artifacts) || input.artifacts.length === 0) {
    findings.push({
      code: 'EMPTY_EVIDENCE_PACK',
      field: 'artifacts',
      message: 'Evidence pack must attach at least one verified artifact',
    });
  } else {
    const seenIds = new Set<string>();
    const canonicalEntries: string[] = [];

    for (let idx = 0; idx < input.artifacts.length; idx += 1) {
      const item = input.artifacts[idx];
      const fieldPrefix = `artifacts[${idx}]`;
      const rawId = typeof item?.artifactId === 'string' ? item.artifactId.trim() : '';
      const normId = rawId.toLowerCase();

      if (!rawId || CONTROL_CHAR_RE.test(rawId) || FORBIDDEN_ID_KEYS.has(normId)) {
        findings.push({
          code: 'INVALID_ARTIFACT_ID',
          field: `${fieldPrefix}.artifactId`,
          message: `Artifact at index ${idx} has missing or unsafe artifactId`,
        });
        continue;
      }

      if (seenIds.has(normId)) {
        findings.push({
          code: 'DUPLICATE_ARTIFACT_ID',
          field: `${fieldPrefix}.artifactId`,
          message: `Duplicate evidence artifactId "${rawId}" detected`,
        });
        continue;
      }
      seenIds.add(normId);

      const digest = typeof item.sha256Hex === 'string' ? item.sha256Hex : '';
      if (!SHA256_LOWER_HEX_RE.test(digest)) {
        findings.push({
          code: 'INVALID_DIGEST_FORMAT',
          field: `${fieldPrefix}.sha256Hex`,
          message: `Artifact "${rawId}" sha256Hex must be exactly 64 lowercase hex characters`,
        });
        continue;
      }

      let itemTampered = false;
      if (item.expectedSha256Hex !== undefined && item.expectedSha256Hex !== digest) {
        findings.push({
          code: 'EVIDENCE_TAMPERED',
          field: `${fieldPrefix}.sha256Hex`,
          message: `Artifact "${rawId}" digest mismatch against expected manifest hash`,
        });
        itemTampered = true;
      }
      if (item.content !== undefined) {
        const computed = computeSha256Hex(item.content);
        if (computed !== digest) {
          findings.push({
            code: 'EVIDENCE_TAMPERED',
            field: `${fieldPrefix}.content`,
            message: `Artifact "${rawId}" content SHA-256 digest mismatch (tampered payload)`,
          });
          itemTampered = true;
        }
      }

      if (!itemTampered) {
        verifiedArtifactCount += 1;
        canonicalEntries.push(`${normId}:${digest}`);
      }
    }

    if (canonicalEntries.length > 0) {
      canonicalEntries.sort();
      packDigestSha256 = computeSha256Hex(
        `${baseTenant}:${input.disputeId?.trim() ?? ''}:${canonicalEntries.join('|')}`
      );
      if (
        input.expectedPackDigestSha256 !== undefined &&
        input.expectedPackDigestSha256 !== packDigestSha256
      ) {
        findings.push({
          code: 'PACK_DIGEST_MISMATCH',
          field: 'expectedPackDigestSha256',
          message: 'Overall evidence pack digest mismatch',
        });
      }
    }
  }

  return {
    ok: findings.length === 0,
    findings,
    verifiedArtifactCount,
    packDigestSha256,
    mfaAgeSeconds,
    normalizedAmounts:
      adjRes.ok && feeRes.ok && feeRes.value === 0n
        ? {
            adjustmentAmountPaise: adjRes.value.toString(10),
            workerPlatformFeePaise: '0',
          }
        : null,
  };
}
