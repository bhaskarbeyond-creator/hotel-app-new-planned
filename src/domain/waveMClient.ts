/**
 * AtithiOps V14.64 — Pure browser client for Wave M Read-Only Readiness Views
 * (`/api/v1/readiness-views/*` covering `O-01`, `A-01`, `C4`, `E-10`, `M1`, `M4`).
 *
 * Zero Node / DB / server imports. All 2xx payloads fail closed through `zod/mini`.
 */

import * as z from 'zod/mini';
import { pilotOpsFetch, type PilotOpsResult } from './pilotOpsClient';
import { buildKeysetQueryString, type KeysetQueryParams } from './waveCClient';

export const READINESS_VIEWS_LIVE_BADGE = 'LIVE PG16';
export const READINESS_VIEWS_OFFLINE_BADGE = 'PREVIEW / OFFLINE — sign in for live PG16';

const nonEmptyStr = z.string().check(z.minLength(1));
const nonNegInt = z.number().check(z.int(), z.minimum(0));

export const tenantSummaryResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  generatedAt: nonEmptyStr,
  usersByRole: z.object({
    buyer: nonNegInt,
    agency: nonNegInt,
    worker: nonNegInt,
    admin: nonNegInt,
  }),
  bookingsCount: nonNegInt,
  activeCitiesCount: nonNegInt,
  cityLaunchCount: nonNegInt,
});
export type TenantSummaryResponse = z.infer<typeof tenantSummaryResponseSchema>;

export const complianceVaultItemSchema = z.object({
  docId: nonEmptyStr,
  agencyUserId: nonEmptyStr,
  docType: nonEmptyStr,
  refMasked: nonEmptyStr,
  expiryDate: nonEmptyStr,
  verificationStatus: nonEmptyStr,
  istStatus: z.enum(['VALID', 'EXPIRING_SOON', 'EXPIRED']),
  createdAt: nonEmptyStr,
});
export type ComplianceVaultItem = z.infer<typeof complianceVaultItemSchema>;

export const complianceVaultResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  generatedAt: nonEmptyStr,
  note: nonEmptyStr,
  items: z.array(complianceVaultItemSchema),
  nextCursor: z.nullable(z.string()),
});
export type ComplianceVaultResponse = z.infer<typeof complianceVaultResponseSchema>;

export const standbyBenchItemSchema = z.object({
  poolId: nonEmptyStr,
  ownerAgencyId: z.nullable(nonEmptyStr),
  workerLabelMasked: nonEmptyStr,
  roleName: nonEmptyStr,
  priorityRank: nonNegInt,
  availabilityStatus: nonEmptyStr,
  activeClaimStatus: z.nullable(nonEmptyStr),
  activeClaimBookingId: z.nullable(nonEmptyStr),
  updatedAt: nonEmptyStr,
});
export type StandbyBenchItem = z.infer<typeof standbyBenchItemSchema>;

export const standbyBenchResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  generatedAt: nonEmptyStr,
  counts: z.object({
    ready: nonNegInt,
    assigned: nonNegInt,
    unavailable: nonNegInt,
    activeClaimed: nonNegInt,
  }),
  items: z.array(standbyBenchItemSchema),
  nextCursor: z.nullable(z.string()),
});
export type StandbyBenchResponse = z.infer<typeof standbyBenchResponseSchema>;

export const monthlyCloseResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  generatedAt: nonEmptyStr,
  note: nonEmptyStr,
  gstInvoices: z.object({
    count: nonNegInt,
    taxablePaise: nonNegInt,
    gstPaise: nonNegInt,
    totalPaise: nonNegInt,
    minFy: z.nullable(z.string()),
    maxFy: z.nullable(z.string()),
  }),
  gstAdjustmentNotes: z.object({
    total: nonNegInt,
    creditNotes: nonNegInt,
    debitNotes: nonNegInt,
  }),
  financeShiftCloses: z.object({
    submitted: nonNegInt,
    financeApproved: nonNegInt,
    disputed: nonNegInt,
  }),
  policyApprovals: z.object({
    approved: nonNegInt,
    rejected: nonNegInt,
  }),
});
export type MonthlyCloseResponse = z.infer<typeof monthlyCloseResponseSchema>;

export const marketplaceGatesResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  generatedAt: nonEmptyStr,
  verifiedAgencyDocsCount: nonNegInt,
  expiredAgencyDocsCount: nonNegInt,
  activeAssignmentsCount: nonNegInt,
  approvedPoliciesCount: nonNegInt,
  pilotEnabledCitiesCount: nonNegInt,
});
export type MarketplaceGatesResponse = z.infer<typeof marketplaceGatesResponseSchema>;

export const ecoComplianceResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  generatedAt: nonEmptyStr,
  workerFeeInvariant: z.literal('DB_ENFORCED_ZERO'),
  noSelfReferralCheck: z.literal('DB_ENFORCED'),
  closedSystemCreditsOnly: z.literal(true),
  caLegalOpinionStatus: z.literal('PENDING_EXTERNAL'),
  disputeCount: nonNegInt,
  invoiceCount: nonNegInt,
});
export type EcoComplianceResponse = z.infer<typeof ecoComplianceResponseSchema>;

export function fetchTenantSummary(
  authToken: string,
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<TenantSummaryResponse>> {
  return pilotOpsFetch(
    '/api/v1/readiness-views/admin/tenant-summary',
    tenantSummaryResponseSchema,
    { authToken, fetchImpl }
  );
}

export function fetchComplianceVault(
  authToken: string,
  params: KeysetQueryParams = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<ComplianceVaultResponse>> {
  const qs = buildKeysetQueryString({
    sort: params.sort,
    dir: params.dir,
    limit: params.limit,
    cursor: params.cursor,
  });
  return pilotOpsFetch(
    `/api/v1/readiness-views/agency/compliance-vault${qs}`,
    complianceVaultResponseSchema,
    { authToken, fetchImpl }
  );
}

export function fetchStandbyBench(
  authToken: string,
  params: KeysetQueryParams = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<StandbyBenchResponse>> {
  const qs = buildKeysetQueryString({
    sort: params.sort,
    dir: params.dir,
    limit: params.limit,
    cursor: params.cursor,
  });
  return pilotOpsFetch(
    `/api/v1/readiness-views/agency/standby-bench${qs}`,
    standbyBenchResponseSchema,
    { authToken, fetchImpl }
  );
}

export function fetchMonthlyClose(
  authToken: string,
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<MonthlyCloseResponse>> {
  return pilotOpsFetch(
    '/api/v1/readiness-views/admin/monthly-close',
    monthlyCloseResponseSchema,
    { authToken, fetchImpl }
  );
}

export function fetchMarketplaceGates(
  authToken: string,
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<MarketplaceGatesResponse>> {
  return pilotOpsFetch(
    '/api/v1/readiness-views/admin/marketplace-gates',
    marketplaceGatesResponseSchema,
    { authToken, fetchImpl }
  );
}

export function fetchEcoCompliance(
  authToken: string,
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<EcoComplianceResponse>> {
  return pilotOpsFetch(
    '/api/v1/readiness-views/admin/eco-compliance',
    ecoComplianceResponseSchema,
    { authToken, fetchImpl }
  );
}
