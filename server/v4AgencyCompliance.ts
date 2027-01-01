/**
 * Agency Compliance Document Review FSM & Expired/Rejected Agency Dispatch Guard (`PACK-W42`).
 *
 * Pure domain contract covering:
 *   1. Compliance review state machine: `SUBMITTED -> UNDER_REVIEW -> APPROVED | REJECTED | EXPIRED`.
 *      - Strict role isolation (`ADMIN`, `BUYER`, `AGENCY`, `WORKER` only; reviewer must be `ADMIN`).
 *      - Enforces Maker != Checker (`submittedByUserId !== reviewerUserId`) on terminal review decisions.
 *      - Enforces tenant isolation (`actorTenantId === doc.tenantId`) and optimistic `version` CAS.
 *   2. Shift dispatch eligibility gate (`assertAgencyDispatchEligible`, `evaluateAgencyDispatchEligibility`):
 *      - Blocks `EXPIRED`, `REJECTED`, IST-past-expiry, unapproved (`SUBMITTED`/`UNDER_REVIEW`),
 *        or missing compliance docs from shift dispatch.
 *   3. Raw PII / bank token shield (`assertSafeComplianceMetadata`, `detectRawPiiOrBankTokens`):
 *      - Rejects raw Aadhaar, PAN, IFSC, unmasked bank account numbers, bank tokens, and UPI handles
 *        anywhere in compliance metadata keys or string values.
 */

export const COMPLIANCE_ALLOWED_ROLES = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'] as const;
export type ComplianceAppRole = (typeof COMPLIANCE_ALLOWED_ROLES)[number];

export const AGENCY_COMPLIANCE_STATUSES = [
  'SUBMITTED',
  'UNDER_REVIEW',
  'APPROVED',
  'REJECTED',
  'EXPIRED',
] as const;

export type AgencyComplianceStatus = (typeof AGENCY_COMPLIANCE_STATUSES)[number];

export const AGENCY_COMPLIANCE_TRANSITIONS: Readonly<
  Record<AgencyComplianceStatus, readonly AgencyComplianceStatus[]>
> = {
  SUBMITTED: ['UNDER_REVIEW', 'EXPIRED'],
  UNDER_REVIEW: ['APPROVED', 'REJECTED', 'EXPIRED'],
  APPROVED: ['EXPIRED'],
  REJECTED: [],
  EXPIRED: [],
};

export type ComplianceMetadataRecord = Readonly<Record<string, unknown>>;

export interface AgencyComplianceDocument {
  readonly id: string;
  readonly tenantId: string;
  readonly agencyId: string;
  readonly docType: string;
  readonly status: AgencyComplianceStatus;
  readonly expiryDateIst: string;
  readonly submittedByUserId: string;
  readonly reviewedByUserId?: string | null;
  readonly reviewNote?: string | null;
  readonly version: number;
  readonly metadata: ComplianceMetadataRecord;
}

export class AgencyComplianceError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'AgencyComplianceError';
    this.status = status;
    this.code = code;
  }
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const FORBIDDEN_METADATA_KEY_NAMES = new Set([
  'aadhaar',
  'aadhaarnumber',
  'aadhaarno',
  'aadhaartoken',
  'uid',
  'pan',
  'pannumber',
  'panno',
  'pantoken',
  'banktoken',
  'bankaccount',
  'bankaccountnumber',
  'accountnumber',
  'acctno',
  'ifsc',
  'ifsccode',
  'iban',
  'routingnumber',
  'upi',
  'upihandle',
  'vpa',
  'cardnumber',
  'cvv',
  'otp',
  'accesstoken',
  'refreshtoken',
  'apikey',
  'secret',
]);

const RAW_AADHAAR_RE = /(?<!\d)\d{4}(?:[\s-]?\d{4}){2}(?!\d)/;
const RAW_PAN_RE = /\b[A-Za-z]{5}\d{4}[A-Za-z]\b/;
const RAW_IFSC_RE = /\b[A-Z]{4}0[A-Z0-9]{6}\b/;
const RAW_BANK_TOKEN_RE = /\b(?:bank_tok|bacc|fa|acct|card_tok|tok_live)_[A-Za-z0-9]{4,}\b/i;
const RAW_UNMASKED_BANK_ACCT_RE = /(?<!\d)\d{9,18}(?!\d)/;
const RAW_UPI_HANDLE_RE =
  /\b[A-Za-z0-9._-]{2,64}@(?:ybl|okhdfcbank|okicici|oksbi|okaxis|upi|ibl|axl|paytm|icici|hdfcbank|sbi|yapl|rapl|airtel|jio|kotak|indus|federal)\b/i;
const RAW_BEARER_RE = /\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/i;

function normalizeKeyName(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Splits a metadata key into lowercase word segments (camelCase + separator boundaries)
 * so fused keys like `userAadhaarNumber` yield the segment `aadhaar`.
 */
function splitKeySegments(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

/**
 * Formats an instant into `YYYY-MM-DD` in `Asia/Kolkata` (IST).
 */
export function getCurrentIstDateString(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/**
 * Recursively detects raw Aadhaar, PAN, IFSC, UPI, bank account numbers, or
 * bank tokens inside compliance metadata keys and values. Returns finding labels only.
 */
export function detectRawPiiOrBankTokens(
  node: unknown,
  pathPrefix = ''
): readonly string[] {
  const findings: string[] = [];

  if (typeof node === 'string') {
    if (RAW_AADHAAR_RE.test(node)) findings.push(`RAW_AADHAAR at ${pathPrefix || 'root'}`);
    if (RAW_PAN_RE.test(node)) findings.push(`RAW_PAN at ${pathPrefix || 'root'}`);
    if (RAW_IFSC_RE.test(node)) findings.push(`RAW_IFSC at ${pathPrefix || 'root'}`);
    if (RAW_BANK_TOKEN_RE.test(node)) findings.push(`RAW_BANK_TOKEN at ${pathPrefix || 'root'}`);
    if (RAW_UNMASKED_BANK_ACCT_RE.test(node)) findings.push(`RAW_BANK_ACCOUNT at ${pathPrefix || 'root'}`);
    if (RAW_UPI_HANDLE_RE.test(node)) findings.push(`RAW_UPI_HANDLE at ${pathPrefix || 'root'}`);
    if (RAW_BEARER_RE.test(node)) findings.push(`RAW_BEARER_TOKEN at ${pathPrefix || 'root'}`);
    return findings;
  }

  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i += 1) {
      findings.push(...detectRawPiiOrBankTokens(node[i], `${pathPrefix}[${i}]`));
    }
    return findings;
  }

  if (isPlainObject(node)) {
    for (const [key, val] of Object.entries(node)) {
      const nextPath = pathPrefix ? `${pathPrefix}.${key}` : key;
      const norm = normalizeKeyName(key);
      // Fail-closed: fused keys like `userAadhaarNumber` must be rejected via segment
      // matching (not just exact normalized-name matches).
      const segs = splitKeySegments(key);
      const prefixMatch =
        FORBIDDEN_METADATA_KEY_NAMES.has(norm) ||
        segs.some(
          (seg) =>
            FORBIDDEN_METADATA_KEY_NAMES.has(seg) ||
            [...FORBIDDEN_METADATA_KEY_NAMES]
              .filter((forbidden) => forbidden.length >= 7)
              .some((forbidden) => seg.startsWith(forbidden)),
        );
      if (prefixMatch) {
        findings.push(`FORBIDDEN_SENSITIVE_KEY:${key} at ${nextPath}`);
      }
      findings.push(...detectRawPiiOrBankTokens(val, nextPath));
    }
  }

  return findings;
}

/**
 * Validates that compliance metadata is a plain object containing zero raw
 * Aadhaar, PAN, bank account numbers, or bank tokens.
 */
export function assertSafeComplianceMetadata(
  metadata: unknown
): ComplianceMetadataRecord {
  if (!isPlainObject(metadata)) {
    throw new AgencyComplianceError(
      400,
      'INVALID_COMPLIANCE_METADATA',
      'Compliance metadata must be a JSON object'
    );
  }
  const findings = detectRawPiiOrBankTokens(metadata);
  if (findings.length > 0) {
    throw new AgencyComplianceError(
      400,
      'COMPLIANCE_METADATA_PII_FORBIDDEN',
      `Compliance metadata contains prohibited PII or bank tokens: ${findings.join('; ')}`
    );
  }
  return metadata;
}

export interface SubmitComplianceDocInput {
  readonly id: string;
  readonly tenantId: string;
  readonly agencyId: string;
  readonly docType: string;
  readonly expiryDateIst: string;
  readonly actorRole: string;
  readonly actorUserId: string;
  readonly actorTenantId: string;
  readonly metadata?: unknown;
}

/**
 * Creates a new compliance document in initial `SUBMITTED` state after enforcing
 * role/tenant isolation, valid IST `YYYY-MM-DD` expiry, and PII-free metadata.
 */
export function submitAgencyComplianceDoc(
  input: SubmitComplianceDocInput
): AgencyComplianceDocument {
  if (!COMPLIANCE_ALLOWED_ROLES.includes(input.actorRole as ComplianceAppRole)) {
    throw new AgencyComplianceError(403, 'FORBIDDEN', 'Invalid application role');
  }
  if (input.actorRole !== 'AGENCY' && input.actorRole !== 'ADMIN') {
    throw new AgencyComplianceError(
      403,
      'FORBIDDEN',
      'Only AGENCY or ADMIN may submit agency compliance documents'
    );
  }
  if (!input.actorTenantId || input.actorTenantId !== input.tenantId) {
    throw new AgencyComplianceError(403, 'CROSS_TENANT_FORBIDDEN', 'Cross-tenant submission rejected');
  }
  if (!ISO_DATE_RE.test(input.expiryDateIst)) {
    throw new AgencyComplianceError(
      400,
      'INVALID_EXPIRY_DATE',
      'expiryDateIst must use YYYY-MM-DD format'
    );
  }
  if (!input.docType || input.docType.trim().length < 2) {
    throw new AgencyComplianceError(400, 'INVALID_DOC_TYPE', 'docType is required');
  }
  const safeMetadata = assertSafeComplianceMetadata(input.metadata ?? {});

  return {
    id: input.id,
    tenantId: input.tenantId,
    agencyId: input.agencyId,
    docType: input.docType.trim(),
    status: 'SUBMITTED',
    expiryDateIst: input.expiryDateIst,
    submittedByUserId: input.actorUserId,
    reviewedByUserId: null,
    reviewNote: null,
    version: 1,
    metadata: safeMetadata,
  };
}

export interface TransitionComplianceDocInput {
  readonly doc: AgencyComplianceDocument;
  readonly nextStatus: AgencyComplianceStatus;
  readonly actorRole: string;
  readonly actorUserId: string;
  readonly actorTenantId: string;
  readonly expectedVersion?: number;
  readonly reviewNote?: string;
  readonly metadataPatch?: ComplianceMetadataRecord;
  readonly todayIst?: string;
}

/**
 * Advances an agency compliance document through the locked review FSM:
 * `SUBMITTED -> UNDER_REVIEW -> APPROVED | REJECTED | EXPIRED`.
 */
export function transitionAgencyComplianceDoc(
  input: TransitionComplianceDocInput
): AgencyComplianceDocument {
  const { doc, nextStatus } = input;

  if (!COMPLIANCE_ALLOWED_ROLES.includes(input.actorRole as ComplianceAppRole)) {
    throw new AgencyComplianceError(403, 'FORBIDDEN', 'Invalid application role');
  }
  if (!input.actorTenantId || input.actorTenantId !== doc.tenantId) {
    throw new AgencyComplianceError(403, 'CROSS_TENANT_FORBIDDEN', 'Cross-tenant review rejected');
  }
  if (input.expectedVersion !== undefined && input.expectedVersion !== doc.version) {
    throw new AgencyComplianceError(
      409,
      'VERSION_CONFLICT',
      `Expected version ${input.expectedVersion}, found ${doc.version}`
    );
  }

  const allowedNext = AGENCY_COMPLIANCE_TRANSITIONS[doc.status];
  if (!allowedNext || !allowedNext.includes(nextStatus)) {
    throw new AgencyComplianceError(
      409,
      'INVALID_COMPLIANCE_TRANSITION',
      `Transition ${doc.status} -> ${nextStatus} is not permitted`
    );
  }

  // Review transitions require ADMIN role; automated EXPIRED sweep may run under ADMIN.
  if (input.actorRole !== 'ADMIN') {
    throw new AgencyComplianceError(
      403,
      'FORBIDDEN',
      `Role ${input.actorRole} cannot transition compliance document to ${nextStatus}`
    );
  }

  if (
    (nextStatus === 'APPROVED' || nextStatus === 'REJECTED') &&
    doc.submittedByUserId === input.actorUserId
  ) {
    throw new AgencyComplianceError(
      409,
      'MAKER_CHECKER_VIOLATION',
      'Reviewer cannot approve or reject a document they submitted'
    );
  }

  const todayIst = input.todayIst ?? getCurrentIstDateString();
  if (nextStatus === 'APPROVED' && doc.expiryDateIst < todayIst) {
    throw new AgencyComplianceError(
      409,
      'COMPLIANCE_EXPIRED',
      'Cannot approve a compliance document whose IST expiry date has already passed'
    );
  }

  if (nextStatus === 'REJECTED' && (!input.reviewNote || input.reviewNote.trim().length < 3)) {
    throw new AgencyComplianceError(
      400,
      'REVIEW_NOTE_REQUIRED',
      'Rejection requires a non-empty reviewNote'
    );
  }

  const mergedMetadata = input.metadataPatch
    ? assertSafeComplianceMetadata({ ...doc.metadata, ...input.metadataPatch })
    : assertSafeComplianceMetadata(doc.metadata);

  if (input.reviewNote) {
    assertSafeComplianceMetadata({ reviewNote: input.reviewNote });
  }

  return {
    ...doc,
    status: nextStatus,
    reviewedByUserId: input.actorUserId,
    reviewNote: input.reviewNote !== undefined ? input.reviewNote.trim() : doc.reviewNote ?? null,
    version: doc.version + 1,
    metadata: mergedMetadata,
  };
}

export interface DispatchEligibilityResult {
  readonly eligible: boolean;
  readonly statusCode: 200 | 403 | 409;
  readonly errorCode:
    | null
    | 'COMPLIANCE_MISSING'
    | 'COMPLIANCE_EXPIRED'
    | 'AGENCY_COMPLIANCE_REJECTED'
    | 'COMPLIANCE_PENDING_REVIEW';
  readonly activeApprovedDocId: string | null;
  readonly todayIst: string;
}

/**
 * Evaluates whether an agency holds at least one `APPROVED`, IST-non-expired
 * compliance document in `tenantId`, strictly blocking `EXPIRED` and `REJECTED` agencies.
 */
export function evaluateAgencyDispatchEligibility(params: {
  readonly tenantId: string;
  readonly agencyId: string;
  readonly docs: readonly AgencyComplianceDocument[];
  readonly todayIst?: string;
}): DispatchEligibilityResult {
  const todayIst = params.todayIst ?? getCurrentIstDateString();
  const scopedDocs = params.docs.filter(
    (d) => d.tenantId === params.tenantId && d.agencyId === params.agencyId
  );

  if (scopedDocs.length === 0) {
    return {
      eligible: false,
      statusCode: 409,
      errorCode: 'COMPLIANCE_MISSING',
      activeApprovedDocId: null,
      todayIst,
    };
  }

  // Latest-state safety: an agency with an active APPROVED & non-expired doc is eligible
  // ONLY if its newest versioned doc is not REJECTED/EXPIRED, or if an active valid APPROVED doc exists.
  const activeApproved = scopedDocs.find(
    (d) => d.status === 'APPROVED' && d.expiryDateIst >= todayIst
  );
  const hasRejected = scopedDocs.some((d) => d.status === 'REJECTED');
  const hasExpired = scopedDocs.some(
    (d) => d.status === 'EXPIRED' || d.expiryDateIst < todayIst
  );

  if (activeApproved && !hasRejected) {
    return {
      eligible: true,
      statusCode: 200,
      errorCode: null,
      activeApprovedDocId: activeApproved.id,
      todayIst,
    };
  }

  if (hasRejected) {
    return {
      eligible: false,
      statusCode: 403,
      errorCode: 'AGENCY_COMPLIANCE_REJECTED',
      activeApprovedDocId: null,
      todayIst,
    };
  }

  if (hasExpired) {
    return {
      eligible: false,
      statusCode: 409,
      errorCode: 'COMPLIANCE_EXPIRED',
      activeApprovedDocId: null,
      todayIst,
    };
  }

  return {
    eligible: false,
    statusCode: 409,
    errorCode: 'COMPLIANCE_PENDING_REVIEW',
    activeApprovedDocId: null,
    todayIst,
  };
}

/**
 * Throws `AgencyComplianceError` (`403` / `409`) whenever an agency lacks a valid,
 * non-expired `APPROVED` compliance document in `tenantId`.
 */
export function assertAgencyDispatchEligible(params: {
  readonly tenantId: string;
  readonly agencyId: string;
  readonly docs: readonly AgencyComplianceDocument[];
  readonly todayIst?: string;
}): string {
  const res = evaluateAgencyDispatchEligibility(params);
  if (!res.eligible || !res.activeApprovedDocId) {
    throw new AgencyComplianceError(
      res.statusCode,
      res.errorCode ?? 'COMPLIANCE_EXPIRED',
      `Agency ${params.agencyId} blocked from shift dispatch (${res.errorCode ?? 'COMPLIANCE_EXPIRED'})`
    );
  }
  return res.activeApprovedDocId;
}
