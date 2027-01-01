/**
 * AtithiOps V4 — Zero-Dependency Pan-India Agency Statutory Compliance & Auto-Dispatch Gate Engine
 *
 * Statutory Coverage:
 *   - PSARA (Private Security Agencies Regulation Act)
 *   - FSSAI (Food Safety and Standards Authority of India)
 *   - SHOPS_ESTABLISHMENT (State Shops & Establishments Act)
 *   - EPFO (Employees' Provident Fund Organisation)
 *   - ESIC (Employees' State Insurance Corporation)
 *   - WC_INSURANCE (Workmen's Compensation Policy)
 *   - GL_INSURANCE (Commercial General Liability Insurance)
 *
 * Guarantees:
 *   - Deterministic IST calendar expiry buckets (`VALID | EXPIRING_30D | EXPIRING_7D | EXPIRED`).
 *   - Strict fail-closed auto-dispatch block when ANY mandatory statutory document is
 *     expired, unverified/rejected, missing, or belongs to a different tenant/agency.
 *   - Enforces masked document references (rejects raw Aadhaar, PAN, or unmasked mobile numbers).
 */

export const MANDATORY_STATUTORY_DOCS = [
  'PSARA',
  'FSSAI',
  'SHOPS_ESTABLISHMENT',
  'EPFO',
  'ESIC',
  'WC_INSURANCE',
  'GL_INSURANCE',
] as const;

export type StatutoryDocType = (typeof MANDATORY_STATUTORY_DOCS)[number];
export type StatutoryVerificationStatus = 'VERIFIED' | 'PENDING' | 'REJECTED';
export type ComplianceExpiryBucket = 'VALID' | 'EXPIRING_30D' | 'EXPIRING_7D' | 'EXPIRED';

export interface AgencyStatutoryDocument {
  readonly docId: string;
  readonly tenantId: string;
  readonly agencyId: string;
  readonly docType: StatutoryDocType;
  readonly refMasked: string;
  readonly stateCode: string;
  readonly expiryDate: string; // YYYY-MM-DD (IST)
  readonly verificationStatus: StatutoryVerificationStatus;
}

export interface EvaluatedStatutoryDoc {
  readonly docId: string;
  readonly docType: StatutoryDocType;
  readonly refMasked: string;
  readonly stateCode: string;
  readonly expiryDate: string;
  readonly verificationStatus: StatutoryVerificationStatus;
  readonly bucket: ComplianceExpiryBucket;
  readonly daysRemaining: number;
  readonly isDispatchValid: boolean;
}

export type DispatchBlockReasonCode =
  | 'DISPATCH_ALLOWED'
  | 'TENANT_MISMATCH'
  | 'AGENCY_MISMATCH'
  | 'RAW_PII_IN_REFERENCE'
  | 'INVALID_DOCUMENT'
  | 'EXPIRED_MANDATORY_STATUTORY_DOC'
  | 'UNVERIFIED_MANDATORY_STATUTORY_DOC'
  | 'MISSING_MANDATORY_STATUTORY_DOC';

export interface AgencyDispatchComplianceResult {
  readonly tenantId: string;
  readonly agencyId: string;
  readonly todayIst: string;
  readonly dispatchAllowed: boolean;
  readonly blockReason: DispatchBlockReasonCode;
  readonly evaluatedDocs: readonly EvaluatedStatutoryDoc[];
  readonly missingDocTypes: readonly StatutoryDocType[];
  readonly expiredDocTypes: readonly StatutoryDocType[];
  readonly expiring7dDocTypes: readonly StatutoryDocType[];
  readonly expiring30dDocTypes: readonly StatutoryDocType[];
  readonly unverifiedDocTypes: readonly StatutoryDocType[];
  readonly alertSeverity: 'NONE' | 'WARN' | 'CRITICAL' | 'BLOCKED';
}

export interface EvaluateDispatchOptions {
  readonly expectedTenantId: string;
  readonly expectedAgencyId: string;
  readonly nowMs: number;
  readonly mandatoryDocTypes?: readonly StatutoryDocType[];
}

const IST_OFFSET_MS = 19_800_000; // UTC+05:30
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const STATE_CODE_RE = /^[A-Z]{2}$/;
const RAW_AADHAAR_RE = /(?<![A-Za-z0-9-])\d{4}(?:[\s-]\d{4}[\s-]\d{4}|\d{8})(?![A-Za-z0-9-])/;
const RAW_PAN_RE = /\b(?!XXXXX)[A-Z]{5}\d{4}[A-Z]\b/i;
const RAW_INDIAN_MOBILE_RE = /(?<![A-Za-z0-9-])(?:\+?91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}(?![A-Za-z0-9-])/;

export function formatIstCalendarDate(nowMs: number): string {
  if (!Number.isFinite(nowMs) || nowMs < 0) {
    throw new Error('INVALID_TIMESTAMP: nowMs must be finite non-negative epoch ms');
  }
  return new Date(nowMs + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * Validates strict real calendar `YYYY-MM-DD` (rejects impossible dates like `2026-02-30`).
 */
export function parseStrictCalendarDateMs(isoDate: string): number | null {
  const m = ISO_DATE_RE.exec(isoDate);
  if (!m) return null;
  const year = Number.parseInt(m[1], 10);
  const month = Number.parseInt(m[2], 10);
  const day = Number.parseInt(m[3], 10);
  const utcMs = Date.UTC(year, month - 1, day);
  const check = new Date(utcMs);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return utcMs;
}

/**
 * Classifies statutory expiry against current IST calendar date into:
 * `VALID` (>30d), `EXPIRING_30D` (8..30d), `EXPIRING_7D` (0..7d), or `EXPIRED` (<0d).
 */
export function classifyExpiryBucket(
  expiryDate: string,
  todayIst: string,
  verificationStatus: StatutoryVerificationStatus = 'VERIFIED'
): {
  readonly bucket: ComplianceExpiryBucket;
  readonly daysRemaining: number;
  readonly isDispatchValid: boolean;
} {
  const expMs = parseStrictCalendarDateMs(expiryDate);
  const todayMs = parseStrictCalendarDateMs(todayIst);
  if (expMs === null || todayMs === null) {
    return { bucket: 'EXPIRED', daysRemaining: -1, isDispatchValid: false };
  }

  const daysRemaining = Math.floor((expMs - todayMs) / 86_400_000);

  if (verificationStatus === 'REJECTED' || daysRemaining < 0) {
    return { bucket: 'EXPIRED', daysRemaining, isDispatchValid: false };
  }
  const isVerified = verificationStatus === 'VERIFIED';

  if (daysRemaining <= 7) {
    return { bucket: 'EXPIRING_7D', daysRemaining, isDispatchValid: isVerified };
  }
  if (daysRemaining <= 30) {
    return { bucket: 'EXPIRING_30D', daysRemaining, isDispatchValid: isVerified };
  }
  return { bucket: 'VALID', daysRemaining, isDispatchValid: isVerified };
}

function containsRawPiiInRef(refMasked: string): boolean {
  return (
    RAW_AADHAAR_RE.test(refMasked) ||
    RAW_PAN_RE.test(refMasked) ||
    RAW_INDIAN_MOBILE_RE.test(refMasked)
  );
}

/**
 * Evaluates all submitted agency statutory documents and computes deterministic expiry buckets
 * plus a strict fail-closed auto-dispatch eligibility decision.
 */
export function evaluateAgencyDispatchCompliance(
  docs: readonly AgencyStatutoryDocument[],
  options: EvaluateDispatchOptions
): AgencyDispatchComplianceResult {
  const todayIst = formatIstCalendarDate(options.nowMs);
  const expectedTenant = options.expectedTenantId.trim().toLowerCase();
  const expectedAgency = options.expectedAgencyId.trim().toLowerCase();
  const mandatoryTypes = options.mandatoryDocTypes ?? MANDATORY_STATUTORY_DOCS;
  const mandatorySet = new Set<StatutoryDocType>(mandatoryTypes);

  const failQuick = (
    blockReason: DispatchBlockReasonCode,
    evaluatedDocs: readonly EvaluatedStatutoryDoc[] = []
  ): AgencyDispatchComplianceResult => ({
    tenantId: expectedTenant,
    agencyId: expectedAgency,
    todayIst,
    dispatchAllowed: false,
    blockReason,
    evaluatedDocs,
    missingDocTypes: [...mandatoryTypes],
    expiredDocTypes: [],
    expiring7dDocTypes: [],
    expiring30dDocTypes: [],
    unverifiedDocTypes: [],
    alertSeverity: 'BLOCKED',
  });

  if (!expectedTenant || !expectedAgency || !Array.isArray(docs)) {
    return failQuick('INVALID_DOCUMENT');
  }

  const evaluatedDocs: EvaluatedStatutoryDoc[] = [];
  const bestDocByType = new Map<StatutoryDocType, EvaluatedStatutoryDoc>();

  for (const doc of docs) {
    if (!doc || typeof doc !== 'object') {
      return failQuick('INVALID_DOCUMENT', evaluatedDocs);
    }
    if (
      typeof doc.tenantId !== 'string' ||
      typeof doc.agencyId !== 'string' ||
      typeof doc.docId !== 'string' ||
      typeof doc.refMasked !== 'string'
    ) {
      return failQuick('INVALID_DOCUMENT', evaluatedDocs);
    }
    if (doc.tenantId.trim().toLowerCase() !== expectedTenant) {
      return failQuick('TENANT_MISMATCH', evaluatedDocs);
    }
    if (doc.agencyId.trim().toLowerCase() !== expectedAgency) {
      return failQuick('AGENCY_MISMATCH', evaluatedDocs);
    }
    if (
      !doc.docId.trim() ||
      !doc.refMasked.trim() ||
      !STATE_CODE_RE.test(doc.stateCode) ||
      !MANDATORY_STATUTORY_DOCS.includes(doc.docType) ||
      parseStrictCalendarDateMs(doc.expiryDate) === null
    ) {
      return failQuick('INVALID_DOCUMENT', evaluatedDocs);
    }
    if (containsRawPiiInRef(doc.refMasked)) {
      return failQuick('RAW_PII_IN_REFERENCE', evaluatedDocs);
    }

    const classified = classifyExpiryBucket(doc.expiryDate, todayIst, doc.verificationStatus);
    const evaluated: EvaluatedStatutoryDoc = {
      docId: doc.docId.trim(),
      docType: doc.docType,
      refMasked: doc.refMasked.trim(),
      stateCode: doc.stateCode,
      expiryDate: doc.expiryDate,
      verificationStatus: doc.verificationStatus,
      bucket: classified.bucket,
      daysRemaining: classified.daysRemaining,
      isDispatchValid: classified.isDispatchValid,
    };
    evaluatedDocs.push(evaluated);

    // If an agency has multiple filings for the same statutory docType,
    // retain the dispatch-valid filing with highest daysRemaining (or best candidate).
    const prev = bestDocByType.get(doc.docType);
    if (
      !prev ||
      (evaluated.isDispatchValid && !prev.isDispatchValid) ||
      (evaluated.isDispatchValid === prev.isDispatchValid &&
        evaluated.daysRemaining > prev.daysRemaining)
    ) {
      bestDocByType.set(doc.docType, evaluated);
    }
  }

  const missingDocTypes: StatutoryDocType[] = [];
  const expiredDocTypes: StatutoryDocType[] = [];
  const expiring7dDocTypes: StatutoryDocType[] = [];
  const expiring30dDocTypes: StatutoryDocType[] = [];
  const unverifiedDocTypes: StatutoryDocType[] = [];

  for (const reqType of mandatoryTypes) {
    const doc = bestDocByType.get(reqType);
    if (!doc) {
      missingDocTypes.push(reqType);
      continue;
    }
    if (doc.bucket === 'EXPIRED') {
      expiredDocTypes.push(reqType);
    } else if (doc.verificationStatus !== 'VERIFIED') {
      unverifiedDocTypes.push(reqType);
    } else if (doc.bucket === 'EXPIRING_7D') {
      expiring7dDocTypes.push(reqType);
    } else if (doc.bucket === 'EXPIRING_30D') {
      expiring30dDocTypes.push(reqType);
    }
  }

  // Also flag non-mandatory submitted docs that are expiring in output summary
  for (const ev of evaluatedDocs) {
    if (mandatorySet.has(ev.docType)) continue;
    if (ev.bucket === 'EXPIRING_7D' && !expiring7dDocTypes.includes(ev.docType)) {
      expiring7dDocTypes.push(ev.docType);
    } else if (ev.bucket === 'EXPIRING_30D' && !expiring30dDocTypes.includes(ev.docType)) {
      expiring30dDocTypes.push(ev.docType);
    }
  }

  let blockReason: DispatchBlockReasonCode = 'DISPATCH_ALLOWED';
  if (expiredDocTypes.length > 0) {
    blockReason = 'EXPIRED_MANDATORY_STATUTORY_DOC';
  } else if (missingDocTypes.length > 0) {
    blockReason = 'MISSING_MANDATORY_STATUTORY_DOC';
  } else if (unverifiedDocTypes.length > 0) {
    blockReason = 'UNVERIFIED_MANDATORY_STATUTORY_DOC';
  }

  const dispatchAllowed = blockReason === 'DISPATCH_ALLOWED';
  const alertSeverity = !dispatchAllowed
    ? 'BLOCKED'
    : expiring7dDocTypes.length > 0
      ? 'CRITICAL'
      : expiring30dDocTypes.length > 0
        ? 'WARN'
        : 'NONE';

  return {
    tenantId: expectedTenant,
    agencyId: expectedAgency,
    todayIst,
    dispatchAllowed,
    blockReason,
    evaluatedDocs,
    missingDocTypes,
    expiredDocTypes,
    expiring7dDocTypes,
    expiring30dDocTypes,
    unverifiedDocTypes,
    alertSeverity,
  };
}
