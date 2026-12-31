/**
 * AtithiOps V14.53 — Pure browser client for Wave C Marketplace Ops (`/api/v1/marketplace/*`).
 * Zero Node / DB / server imports. All 2xx payloads fail closed through `zod/mini`.
 */

import * as z from 'zod/mini';
import { pilotOpsFetch, type PilotOpsResult } from './pilotOpsClient';

export const MARKETPLACE_LIVE_BADGE = 'LIVE PG16';
export const MARKETPLACE_OFFLINE_BADGE = 'PREVIEW / OFFLINE — sign in for live PG16';
export const MASKED_COMPLIANCE_REF_REGEX = /^[A-Z]{2,4}-[0-9A-F]{4,8}$/;

export interface KeysetQueryParams {
  sort?: string;
  dir?: 'asc' | 'desc';
  limit?: number;
  cursor?: string | null;
  status?: string | null;
}

export function buildKeysetQueryString(params: KeysetQueryParams = {}): string {
  const sp = new URLSearchParams();
  if (params.sort) sp.set('sort', params.sort);
  if (params.dir) sp.set('dir', params.dir);
  if (typeof params.limit === 'number' && Number.isSafeInteger(params.limit) && params.limit > 0) {
    sp.set('limit', String(Math.min(params.limit, 100)));
  }
  if (params.cursor) sp.set('cursor', params.cursor);
  if (params.status) sp.set('status', params.status);
  const qs = sp.toString();
  return qs ? `?${qs}` : '';
}

const nonEmptyStr = z.string().check(z.minLength(1));
const positiveInt = z.number().check(z.int(), z.minimum(1));

export const shiftQuoteRecordSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  bookingId: nonEmptyStr,
  agencyUserId: nonEmptyStr,
  quotedRatePaise: positiveInt,
  headcount: positiveInt,
  status: z.enum(['DRAFT', 'SENT', 'ACCEPTED', 'DECLINED', 'EXPIRED']),
  validUntil: z.nullable(z.string()),
  notes: z.nullable(z.string()),
  createdAt: nonEmptyStr,
  updatedAt: nonEmptyStr,
});

export type ShiftQuoteRecord = z.infer<typeof shiftQuoteRecordSchema>;

const complianceDocBaseFields = {
  id: nonEmptyStr,
  docType: z.enum(['FSSAI', 'LABOUR_LICENSE', 'GST_REG', 'POLICE_VERIFICATION', 'INSURANCE']),
  expiryDate: z.string().check(z.regex(/^\d{4}-\d{2}-\d{2}$/)),
  status: z.enum(['PENDING', 'VERIFIED', 'REJECTED']),
  effectiveStatus: z.enum(['PENDING', 'VERIFIED', 'EXPIRING_SOON', 'EXPIRED', 'REJECTED']),
};

const complianceDocMaskedRefSchema = z
  .string()
  .check(z.refine((v) => MASKED_COMPLIANCE_REF_REGEX.test(v)));

/** Strict ADMIN / AGENCY compliance document record returned by server/waveCApi.ts. */
export const complianceDocFullRecordSchema = z.object({
  ...complianceDocBaseFields,
  tenantId: nonEmptyStr,
  agencyUserId: nonEmptyStr,
  submittedByUserId: z.optional(nonEmptyStr),
  refMasked: complianceDocMaskedRefSchema,
  latestReviewDecision: z.optional(z.enum(['PENDING', 'VERIFIED', 'REJECTED'])),
  createdAt: nonEmptyStr,
});

export type FullComplianceDocRecord = z.infer<typeof complianceDocFullRecordSchema>;

/**
 * Privacy-projected BUYER compliance record returned by server/waveCApi.ts:489-497,
 * which intentionally omits tenantId, agencyUserId, refMasked, and createdAt.
 */
export const complianceDocBuyerProjectionSchema = z.strictObject({
  ...complianceDocBaseFields,
});

export type BuyerComplianceDocRecord = z.infer<typeof complianceDocBuyerProjectionSchema>;

/**
 * Shared compliance document schema supporting both full ADMIN/AGENCY records and
 * BUYER-scoped privacy projections without weakening either shape (rejects partial
 * ADMIN/AGENCY records or unmasked refMasked tokens).
 */
const complianceDocRecordRuntimeSchema = z
  .object({
    ...complianceDocBaseFields,
    tenantId: z.optional(nonEmptyStr),
    agencyUserId: z.optional(nonEmptyStr),
    submittedByUserId: z.optional(nonEmptyStr),
    refMasked: z.optional(complianceDocMaskedRefSchema),
    latestReviewDecision: z.optional(z.enum(['PENDING', 'VERIFIED', 'REJECTED'])),
    createdAt: z.optional(nonEmptyStr),
  })
  .check(
    z.refine(
      (rec) => {
        const hasTenant = rec.tenantId !== undefined;
        const hasAgency = rec.agencyUserId !== undefined;
        const hasRef = rec.refMasked !== undefined;
        const hasCreated = rec.createdAt !== undefined;
        const hasFullAdminOrAgencyFields = hasTenant && hasAgency && hasRef && hasCreated;
        const isBuyerPrivacyProjection =
          !hasTenant &&
          !hasAgency &&
          !hasRef &&
          !hasCreated &&
          rec.submittedByUserId === undefined &&
          rec.latestReviewDecision === undefined;
        return hasFullAdminOrAgencyFields || isBuyerPrivacyProjection;
      },
      {
        message:
          'Compliance doc record must include all ADMIN/AGENCY fields (tenantId, agencyUserId, refMasked, createdAt) or omit all privileged fields for BUYER privacy projection.',
      }
    )
  );

export type ComplianceDocRecord = FullComplianceDocRecord;
export type ComplianceDocAnyRecord = FullComplianceDocRecord | BuyerComplianceDocRecord;

export const complianceDocRecordSchema: z.ZodMiniType<ComplianceDocRecord> =
  complianceDocRecordRuntimeSchema as unknown as z.ZodMiniType<ComplianceDocRecord>;

export function isFullComplianceDocRecord(
  record: ComplianceDocAnyRecord
): record is FullComplianceDocRecord {
  const candidate = record as Partial<FullComplianceDocRecord>;
  return (
    typeof candidate.tenantId === 'string' &&
    typeof candidate.agencyUserId === 'string' &&
    typeof candidate.refMasked === 'string' &&
    typeof candidate.createdAt === 'string'
  );
}

export const workerAssignmentRecordSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  bookingId: nonEmptyStr,
  agencyUserId: nonEmptyStr,
  workerUserId: nonEmptyStr,
  shiftStart: nonEmptyStr,
  shiftEnd: nonEmptyStr,
  status: z.enum(['ACTIVE', 'CONFIRMED', 'RELEASED', 'CANCELLED']),
  createdAt: nonEmptyStr,
  updatedAt: nonEmptyStr,
});

export type WorkerAssignmentRecord = z.infer<typeof workerAssignmentRecordSchema>;

export const standbyClaimRecordSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  standbyPoolId: nonEmptyStr,
  bookingId: nonEmptyStr,
  claimedByUserId: nonEmptyStr,
  status: z.enum(['CLAIMED', 'RELEASED']),
  createdAt: nonEmptyStr,
});

export type StandbyClaimRecord = z.infer<typeof standbyClaimRecordSchema>;

export const marketplaceAuditRecordSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  actorUserId: nonEmptyStr,
  entityType: nonEmptyStr,
  entityId: nonEmptyStr,
  action: nonEmptyStr,
  metadata: z.record(z.string(), z.unknown()),
  createdAt: nonEmptyStr,
});

export type MarketplaceAuditRecord = z.infer<typeof marketplaceAuditRecordSchema>;

export function makeKeysetPageSchema<T extends z.ZodMiniType>(itemSchema: T) {
  return z.object({
    items: z.array(itemSchema),
    nextCursor: z.nullable(z.string()),
  });
}

export const shiftQuotePageSchema = makeKeysetPageSchema(shiftQuoteRecordSchema);
export const complianceDocPageSchema = makeKeysetPageSchema(complianceDocRecordSchema);
export const workerAssignmentPageSchema = makeKeysetPageSchema(workerAssignmentRecordSchema);
export const standbyClaimPageSchema = makeKeysetPageSchema(standbyClaimRecordSchema);
export const marketplaceAuditPageSchema = makeKeysetPageSchema(marketplaceAuditRecordSchema);

export interface KeysetPage<T> {
  items: T[];
  nextCursor: string | null;
}

export function fetchShiftQuotes(
  authToken: string,
  params: KeysetQueryParams = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<KeysetPage<ShiftQuoteRecord>>> {
  return pilotOpsFetch(
    `/api/v1/marketplace/quotes${buildKeysetQueryString(params)}`,
    shiftQuotePageSchema,
    { authToken, fetchImpl }
  );
}

export function acceptShiftQuote(
  quoteId: string,
  authToken: string,
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<ShiftQuoteRecord>> {
  return pilotOpsFetch(
    `/api/v1/marketplace/quotes/${encodeURIComponent(quoteId)}/accept`,
    shiftQuoteRecordSchema,
    { method: 'POST', authToken, fetchImpl }
  );
}

export function fetchComplianceDocs(
  authToken: string,
  params: KeysetQueryParams = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<KeysetPage<ComplianceDocRecord>>> {
  return pilotOpsFetch(
    `/api/v1/marketplace/compliance-docs${buildKeysetQueryString(params)}`,
    complianceDocPageSchema,
    { authToken, fetchImpl }
  );
}

export function fetchWorkerAssignments(
  authToken: string,
  params: KeysetQueryParams = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<KeysetPage<WorkerAssignmentRecord>>> {
  return pilotOpsFetch(
    `/api/v1/marketplace/assignments${buildKeysetQueryString(params)}`,
    workerAssignmentPageSchema,
    { authToken, fetchImpl }
  );
}

export function releaseWorkerAssignment(
  assignmentId: string,
  authToken: string,
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<WorkerAssignmentRecord>> {
  return pilotOpsFetch(
    `/api/v1/marketplace/assignments/${encodeURIComponent(assignmentId)}/release`,
    workerAssignmentRecordSchema,
    { method: 'POST', authToken, fetchImpl }
  );
}

export function fetchStandbyClaims(
  authToken: string,
  params: KeysetQueryParams = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<KeysetPage<StandbyClaimRecord>>> {
  return pilotOpsFetch(
    `/api/v1/marketplace/standby-claims${buildKeysetQueryString(params)}`,
    standbyClaimPageSchema,
    { authToken, fetchImpl }
  );
}

export function releaseStandbyClaim(
  claimId: string,
  authToken: string,
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<StandbyClaimRecord>> {
  return pilotOpsFetch(
    `/api/v1/marketplace/standby-claims/${encodeURIComponent(claimId)}/release`,
    standbyClaimRecordSchema,
    { method: 'POST', authToken, fetchImpl }
  );
}

export function fetchMarketplaceAuditLog(
  authToken: string,
  params: KeysetQueryParams = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<KeysetPage<MarketplaceAuditRecord>>> {
  return pilotOpsFetch(
    `/api/v1/marketplace/audit-log${buildKeysetQueryString(params)}`,
    marketplaceAuditPageSchema,
    { authToken, fetchImpl }
  );
}
