import { createHash } from 'node:crypto';

export type AtithiRole = 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER';
export type GateValue = boolean | 'unknown' | 'unverified';
export type LaunchDecision = 'GO' | 'NO_GO';
export type BlockerCategory =
  | 'TECHNICAL'
  | 'EXTERNAL_VENDOR'
  | 'LEGAL_COMPLIANCE'
  | 'GOVERNANCE';

export interface LaunchGateApproval {
  actorId: string;
  role: string;
  mfaGrantId: string;
  mfaStepUpAtUtc: string;
  approvedAtUtc: string;
  evidenceRef?: string;
}

export interface LaunchGateInput {
  releaseTag: string;
  evaluatedAtUtc: string;
  makerId: string;
  makerRole: string;
  remoteCi3of3Green: GateValue;
  pg16LiveGreen: GateValue;
  prodP0Count: number;
  prodP1Count: number;
  openApiFindingsCount: number;
  wcagViolationsCount: number;
  protectedBlobsIntact: GateValue;
  rlsEvidenceAttested: GateValue;
  externalVendorsProvisioned: GateValue;
  legalDpdpSignedOff: GateValue;
  nativeLocale5of5SignedOff: GateValue;
  pilotDrRestoreVerified: GateValue;
  approvals: ReadonlyArray<LaunchGateApproval>;
}

export interface LaunchBlocker {
  code: string;
  category: BlockerCategory;
  gate: string;
  message: string;
}

export interface VerifiedApprovalSummary {
  actorIdMasked: string;
  role: 'ADMIN';
  mfaGrantIdMasked: string;
  mfaAgeSeconds: number;
  approvedAtUtc: string;
}

export interface LaunchGateEvaluation {
  releaseTag: string;
  evaluatedAtUtc: string;
  decision: LaunchDecision;
  readyForProduction: boolean;
  totalChecks: number;
  passedChecks: number;
  blockerCounts: {
    TECHNICAL: number;
    EXTERNAL_VENDOR: number;
    LEGAL_COMPLIANCE: number;
    GOVERNANCE: number;
  };
  blockers: ReadonlyArray<LaunchBlocker>;
  verifiedApprovals: ReadonlyArray<VerifiedApprovalSummary>;
  certificateSha256: string;
}

const ALLOWED_ROLES = new Set<string>(['ADMIN', 'BUYER', 'AGENCY', 'WORKER']);
const REQUIRED_ADMIN_APPROVALS = 2;
const MFA_MAX_AGE_MS = 15 * 60 * 1000;
const UTC_ISO_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/;

export function parseStrictUtcIsoMs(value: unknown): number | null {
  if (typeof value !== 'string') {
    return null;
  }
  const match = UTC_ISO_RE.exec(value);
  if (match === null) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const ms = match[7] !== undefined ? Number(match[7].padEnd(3, '0')) : 0;

  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return null;
  }

  const epochMs = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  const dt = new Date(epochMs);
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() + 1 !== month ||
    dt.getUTCDate() !== day ||
    dt.getUTCHours() !== hour ||
    dt.getUTCMinutes() !== minute ||
    dt.getUTCSeconds() !== second ||
    dt.getUTCMilliseconds() !== ms
  ) {
    return null;
  }
  return epochMs;
}

function maskTail4(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return '****';
  }
  if (trimmed.length <= 4) {
    return '*'.repeat(trimmed.length);
  }
  return `****${trimmed.slice(-4)}`;
}

function isStrictTrue(val: unknown): boolean {
  return val === true;
}

function isNonNegativeIntZero(val: unknown): boolean {
  return typeof val === 'number' && Number.isInteger(val) && val === 0;
}

// Case-folded identity key for maker/checker comparisons. Identity is case-insensitive
// here, so `USR-1` and `usr-1` are the same person for dual-control purposes.
function canonicalActorKey(actorId: string): string {
  return actorId.trim().toLowerCase();
}

function validateNonEmptyString(val: unknown): string | null {
  if (typeof val !== 'string') {
    return null;
  }
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeGateState(val: unknown): string {
  if (val === true) return 'true';
  if (val === false) return 'false';
  if (typeof val === 'string') return val;
  return 'invalid';
}

function canonicalizeCertificatePayload(
  input: LaunchGateInput,
  decision: LaunchDecision,
  blockers: ReadonlyArray<LaunchBlocker>,
  verifiedApprovals: ReadonlyArray<VerifiedApprovalSummary>,
): string {
  const canonical = {
    schema: 'atithiops.v4.launch_gate_certificate',
    releaseTag: typeof input.releaseTag === 'string' ? input.releaseTag.trim() : '',
    evaluatedAtUtc: typeof input.evaluatedAtUtc === 'string' ? input.evaluatedAtUtc.trim() : '',
    makerIdMasked:
      typeof input.makerId === 'string' ? maskTail4(input.makerId) : '****',
    makerRole: typeof input.makerRole === 'string' ? input.makerRole.trim() : '',
    gates: {
      remoteCi3of3Green: normalizeGateState(input.remoteCi3of3Green),
      pg16LiveGreen: normalizeGateState(input.pg16LiveGreen),
      prodP0Count: Number.isFinite(input.prodP0Count) ? input.prodP0Count : 'invalid',
      prodP1Count: Number.isFinite(input.prodP1Count) ? input.prodP1Count : 'invalid',
      openApiFindingsCount: Number.isFinite(input.openApiFindingsCount)
        ? input.openApiFindingsCount
        : 'invalid',
      wcagViolationsCount: Number.isFinite(input.wcagViolationsCount)
        ? input.wcagViolationsCount
        : 'invalid',
      protectedBlobsIntact: normalizeGateState(input.protectedBlobsIntact),
      rlsEvidenceAttested: normalizeGateState(input.rlsEvidenceAttested),
      externalVendorsProvisioned: normalizeGateState(input.externalVendorsProvisioned),
      legalDpdpSignedOff: normalizeGateState(input.legalDpdpSignedOff),
      nativeLocale5of5SignedOff: normalizeGateState(input.nativeLocale5of5SignedOff),
      pilotDrRestoreVerified: normalizeGateState(input.pilotDrRestoreVerified),
    },
    decision,
    blockers: blockers.map((b) => ({
      code: b.code,
      category: b.category,
      gate: b.gate,
    })),
    verifiedApprovals: verifiedApprovals.map((a) => ({
      actorIdMasked: a.actorIdMasked,
      role: a.role,
      mfaGrantIdMasked: a.mfaGrantIdMasked,
      mfaAgeSeconds: a.mfaAgeSeconds,
      approvedAtUtc: a.approvedAtUtc,
    })),
  };
  return JSON.stringify(canonical);
}

export function evaluateProductionLaunchGate(
  input: LaunchGateInput,
): LaunchGateEvaluation {
  const blockers: LaunchBlocker[] = [];
  let passedChecks = 0;
  const totalChecks = 14; // 12 technical/vendor/legal gates + maker identity + dual-control approvals

  const releaseTag = validateNonEmptyString(input.releaseTag) ?? 'UNSPECIFIED_RELEASE';
  const evaluatedAtMs = parseStrictUtcIsoMs(input.evaluatedAtUtc);
  if (evaluatedAtMs === null) {
    blockers.push({
      code: 'INVALID_EVALUATION_TIMESTAMP',
      category: 'TECHNICAL',
      gate: 'evaluatedAtUtc',
      message: 'Evaluation timestamp must be a valid strict UTC ISO-8601 string.',
    });
  }

  const checkBoolGate = (
    gate: string,
    val: GateValue,
    code: string,
    category: BlockerCategory,
    description: string,
  ): void => {
    if (isStrictTrue(val)) {
      passedChecks += 1;
      return;
    }
    const stateLabel =
      val === 'unknown' || val === 'unverified' ? ` (${val})` : ' (false)';
    blockers.push({
      code,
      category,
      gate,
      message: `${description} failed or unverified${stateLabel}.`,
    });
  };

  const checkZeroCountGate = (
    gate: string,
    val: number,
    code: string,
    description: string,
  ): void => {
    if (isNonNegativeIntZero(val)) {
      passedChecks += 1;
      return;
    }
    blockers.push({
      code,
      category: 'TECHNICAL',
      gate,
      message: `${description} must be 0 (observed: ${String(val)}).`,
    });
  };

  // 1-12: Release, security, vendor, legal, locale, and DR gates
  checkBoolGate(
    'remoteCi3of3Green',
    input.remoteCi3of3Green,
    'REMOTE_CI_NOT_GREEN',
    'TECHNICAL',
    'Remote GitHub CI 3/3 (verify, postgres16, e2e)',
  );
  checkBoolGate(
    'pg16LiveGreen',
    input.pg16LiveGreen,
    'PG16_LIVE_NOT_GREEN',
    'TECHNICAL',
    'PostgreSQL 16 live verification suites',
  );
  checkZeroCountGate(
    'prodP0Count',
    input.prodP0Count,
    'PROD_P0_OPEN',
    'Production P0 blockers count',
  );
  checkZeroCountGate(
    'prodP1Count',
    input.prodP1Count,
    'PROD_P1_OPEN',
    'Production P1 findings count',
  );
  checkZeroCountGate(
    'openApiFindingsCount',
    input.openApiFindingsCount,
    'OPENAPI_FINDINGS_OPEN',
    'OpenAPI 3.1 contract findings count',
  );
  checkZeroCountGate(
    'wcagViolationsCount',
    input.wcagViolationsCount,
    'WCAG_VIOLATIONS_OPEN',
    'WCAG 2.1 AA accessibility violations count',
  );
  checkBoolGate(
    'protectedBlobsIntact',
    input.protectedBlobsIntact,
    'PROTECTED_BLOBS_COMPROMISED',
    'TECHNICAL',
    'Protected immutable audit & manifest blobs integrity',
  );
  checkBoolGate(
    'rlsEvidenceAttested',
    input.rlsEvidenceAttested,
    'RLS_EVIDENCE_UNATTESTED',
    'TECHNICAL',
    'PostgreSQL FORCE RLS multi-tenant isolation attestation',
  );
  checkBoolGate(
    'externalVendorsProvisioned',
    input.externalVendorsProvisioned,
    'EXTERNAL_VENDORS_UNPROVISIONED',
    'EXTERNAL_VENDOR',
    'External vendor integrations (KYC/GSTIN/Bank/SMS/IRN) provisioning',
  );
  checkBoolGate(
    'legalDpdpSignedOff',
    input.legalDpdpSignedOff,
    'LEGAL_DPDP_SIGNOFF_MISSING',
    'LEGAL_COMPLIANCE',
    'DPDP Act 2023 & Indian labour/tax legal sign-off',
  );
  checkBoolGate(
    'nativeLocale5of5SignedOff',
    input.nativeLocale5of5SignedOff,
    'NATIVE_LOCALE_SIGNOFF_MISSING',
    'LEGAL_COMPLIANCE',
    'Native human linguistic sign-off across all 5 supported locales',
  );
  checkBoolGate(
    'pilotDrRestoreVerified',
    input.pilotDrRestoreVerified,
    'PILOT_DR_RESTORE_UNVERIFIED',
    'TECHNICAL',
    'Pilot disaster-recovery backup & restore drill verification',
  );

  // 13: Maker identity & role validation (4 roles ONLY)
  const makerId = validateNonEmptyString(input.makerId);
  const makerRole = validateNonEmptyString(input.makerRole);
  if (makerId === null || makerRole === null || !ALLOWED_ROLES.has(makerRole)) {
    blockers.push({
      code: 'INVALID_MAKER_IDENTITY',
      category: 'GOVERNANCE',
      gate: 'makerRole',
      message: 'Release maker must have a non-empty ID and an allowed AtithiOps role.',
    });
  } else {
    passedChecks += 1;
  }

  // 14: Dual-control governance (2 distinct ADMIN checkers with fresh MFA & maker !== checker)
  const seenCheckers = new Set<string>();
  const verifiedApprovals: VerifiedApprovalSummary[] = [];
  const approvals = Array.isArray(input.approvals) ? input.approvals : [];

  for (let idx = 0; idx < approvals.length; idx += 1) {
    const approval = approvals[idx];
    const actorId = validateNonEmptyString(approval?.actorId);
    const role = validateNonEmptyString(approval?.role);
    const mfaGrantId = validateNonEmptyString(approval?.mfaGrantId);
    const mfaStepUpMs = parseStrictUtcIsoMs(approval?.mfaStepUpAtUtc);
    const approvedAtMs = parseStrictUtcIsoMs(approval?.approvedAtUtc);

    if (actorId === null) {
      blockers.push({
        code: 'APPROVAL_ACTOR_MISSING',
        category: 'GOVERNANCE',
        gate: `approvals[${idx}].actorId`,
        message: 'Approval entry is missing a valid checker actorId.',
      });
      continue;
    }

    if (role === null || !ALLOWED_ROLES.has(role) || role !== 'ADMIN') {
      blockers.push({
        code: 'APPROVER_ROLE_NOT_ADMIN',
        category: 'GOVERNANCE',
        gate: `approvals[${idx}].role`,
        message: `Approver ${maskTail4(actorId)} holds non-ADMIN or disallowed role.`,
      });
      continue;
    }

    if (makerId !== null && canonicalActorKey(actorId) === canonicalActorKey(makerId)) {
      blockers.push({
        code: 'SELF_APPROVAL_FORBIDDEN',
        category: 'GOVERNANCE',
        gate: `approvals[${idx}].actorId`,
        message: `Maker ${maskTail4(actorId)} cannot act as launch checker (maker !== checker).`,
      });
      continue;
    }

    if (seenCheckers.has(canonicalActorKey(actorId))) {
      blockers.push({
        code: 'DUPLICATE_CHECKER_FORBIDDEN',
        category: 'GOVERNANCE',
        gate: `approvals[${idx}].actorId`,
        message: `Duplicate checker approval detected for ${maskTail4(actorId)}.`,
      });
      continue;
    }

    if (mfaGrantId === null || mfaStepUpMs === null || approvedAtMs === null) {
      blockers.push({
        code: 'MFA_STEP_UP_MISSING_OR_INVALID',
        category: 'GOVERNANCE',
        gate: `approvals[${idx}].mfaStepUpAtUtc`,
        message: `Approver ${maskTail4(actorId)} is missing a valid MFA step-up grant or timestamp.`,
      });
      continue;
    }

    if (mfaStepUpMs > approvedAtMs || approvedAtMs - mfaStepUpMs > MFA_MAX_AGE_MS) {
      blockers.push({
        code: 'MFA_STEP_UP_EXPIRED',
        category: 'GOVERNANCE',
        gate: `approvals[${idx}].mfaStepUpAtUtc`,
        message: `Approver ${maskTail4(actorId)} MFA step-up exceeded the 15-minute freshness window.`,
      });
      continue;
    }

    if (
      evaluatedAtMs !== null &&
      (approvedAtMs > evaluatedAtMs || evaluatedAtMs - mfaStepUpMs > MFA_MAX_AGE_MS)
    ) {
      blockers.push({
        code: 'MFA_STEP_UP_STALE_AT_EVALUATION',
        category: 'GOVERNANCE',
        gate: `approvals[${idx}].mfaStepUpAtUtc`,
        message: `Approver ${maskTail4(actorId)} MFA step-up is stale relative to evaluation timestamp.`,
      });
      continue;
    }

    seenCheckers.add(canonicalActorKey(actorId));
    verifiedApprovals.push({
      actorIdMasked: maskTail4(actorId),
      role: 'ADMIN',
      mfaGrantIdMasked: maskTail4(mfaGrantId),
      mfaAgeSeconds: Math.floor((approvedAtMs - mfaStepUpMs) / 1000),
      approvedAtUtc: approval.approvedAtUtc.trim(),
    });
  }

  if (verifiedApprovals.length < REQUIRED_ADMIN_APPROVALS) {
    blockers.push({
      code: 'INSUFFICIENT_DUAL_CONTROL_APPROVALS',
      category: 'GOVERNANCE',
      gate: 'approvals',
      message: `Requires ${REQUIRED_ADMIN_APPROVALS} distinct ADMIN checkers with valid MFA step-up (verified: ${verifiedApprovals.length}).`,
    });
  } else {
    passedChecks += 1;
  }

  const blockerCounts = {
    TECHNICAL: 0,
    EXTERNAL_VENDOR: 0,
    LEGAL_COMPLIANCE: 0,
    GOVERNANCE: 0,
  };
  for (const b of blockers) {
    if (Object.hasOwn(blockerCounts, b.category)) {
      blockerCounts[b.category] += 1;
    }
  }

  const decision: LaunchDecision = blockers.length === 0 ? 'GO' : 'NO_GO';
  const canonicalPayload = canonicalizeCertificatePayload(
    input,
    decision,
    blockers,
    verifiedApprovals,
  );
  const certificateSha256 = createHash('sha256')
    .update(canonicalPayload, 'utf8')
    .digest('hex');

  return {
    releaseTag,
    evaluatedAtUtc:
      typeof input.evaluatedAtUtc === 'string' ? input.evaluatedAtUtc.trim() : '',
    decision,
    readyForProduction: decision === 'GO',
    totalChecks,
    passedChecks,
    blockerCounts,
    blockers,
    verifiedApprovals,
    certificateSha256,
  };
}

export function verifyLaunchGateCertificate(
  input: LaunchGateInput,
  evaluation: LaunchGateEvaluation,
): boolean {
  const recomputed = evaluateProductionLaunchGate(input);
  if (recomputed.decision !== evaluation.decision) {
    return false;
  }
  if (recomputed.readyForProduction !== evaluation.readyForProduction) {
    return false;
  }
  if (recomputed.blockers.length !== evaluation.blockers.length) {
    return false;
  }
  if (recomputed.certificateSha256 !== evaluation.certificateSha256) {
    return false;
  }
  return true;
}
