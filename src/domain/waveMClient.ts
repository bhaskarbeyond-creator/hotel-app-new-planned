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

/**
 * [PF-ESIC-UI-CONTAINMENT] Destination-scoped vault reads for the three GM25 agency vault panels.
 *
 * These panels previously called the GENERIC, unfiltered readiness-views vault
 * (`/api/v1/readiness-views/agency/compliance-vault` / `fetchComplianceDocs`) and then filtered
 * doc types CLIENT-SIDE, after server-side pagination. That is a second leak on top of the SQL
 * cross-bucket leak fixed in server/v4PendingAgencyApi.ts: a 25-row page of mixed doc types was
 * filtered in the browser, so (a) PF/ESIC chrome could render LABOUR_LICENSE / GST_REG rows, and
 * (b) a genuine licence or policy could silently vanish past page 1, making "no documents" look
 * like a fact about the agency when it was an artifact of pagination.
 *
 * Each panel now binds to its own destination route — /api/v1/pending/agency/vault/{bucket} —
 * where the doc_type allowlist is a BOUND SQL predicate server-side (`d.doc_type = ANY($3::text[])`),
 * so pagination, RBAC, tenant scoping and the empty-bucket containment all stay authoritative.
 */
export const PENDING_AGENCY_VAULT_BUCKETS = ['pf-esic', 'licences', 'insurance'] as const;
export type PendingAgencyVaultBucket = (typeof PENDING_AGENCY_VAULT_BUCKETS)[number];

export const PENDING_AGENCY_VAULT_DESTINATION_BY_BUCKET: Record<PendingAgencyVaultBucket, string> = {
  'pf-esic': 'agency.vault.pf-esic',
  licences: 'agency.vault.licences',
  insurance: 'agency.vault.insurance',
};

const pendingAgencyVaultDocRowSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  agencyUserId: nonEmptyStr,
  docType: nonEmptyStr,
  refMasked: nonEmptyStr,
  expiryDate: nonEmptyStr,
  storedStatus: nonEmptyStr,
  latestReviewDecision: z.nullable(nonEmptyStr),
  validityStatus: nonEmptyStr,
  isCurrentlyValid: z.boolean(),
  daysRemaining: z.nullable(z.number()),
  createdAt: nonEmptyStr,
});

const pendingAgencyVaultBodySchema = z.object({
  ok: z.literal(true),
  data: z.object({
    destinationId: nonEmptyStr,
    items: z.array(pendingAgencyVaultDocRowSchema),
    hasMore: z.boolean(),
    nextCursor: z.nullable(z.string()),
  }),
});

const pendingAgencyVaultPageItemSchema = z.object({
  id: nonEmptyStr,
  docId: nonEmptyStr,
  tenantId: nonEmptyStr,
  agencyUserId: nonEmptyStr,
  docType: nonEmptyStr,
  refMasked: nonEmptyStr,
  expiryDate: nonEmptyStr,
  verificationStatus: nonEmptyStr,
  status: nonEmptyStr,
  istStatus: nonEmptyStr,
  effectiveStatus: nonEmptyStr,
  latestReviewDecision: z.nullable(nonEmptyStr),
  isCurrentlyValid: z.boolean(),
  daysRemaining: z.nullable(z.number()),
  createdAt: nonEmptyStr,
});


export type PendingAgencyVaultItem = {
  id: string;
  docId: string;
  tenantId: string;
  agencyUserId: string;
  docType: string;
  refMasked: string;
  expiryDate: string;
  /** Stored submission state (vault naming). */
  verificationStatus: string;
  /** Stored submission state (document naming, used by the insurance panel). */
  status: string;
  /** Server-classified validity: VALID | EXPIRING_SOON | EXPIRED | PENDING_REVIEW | REJECTED. */
  istStatus: string;
  effectiveStatus: string;
  latestReviewDecision: string | null;
  isCurrentlyValid: boolean;
  daysRemaining: number | null;
  createdAt: string;
};

export type PendingAgencyVaultPage = {
  destinationId: string;
  items: PendingAgencyVaultItem[];
  hasMore: boolean;
  nextCursor: string | null;
};

export const pendingAgencyVaultPageSchema = z.object({
  destinationId: nonEmptyStr,
  items: z.array(pendingAgencyVaultPageItemSchema),
  hasMore: z.boolean(),
  nextCursor: z.nullable(z.string()),
});

function toPendingAgencyVaultPage(body: {
  ok: true;
  data: {
    destinationId: string;
    items: Array<z.infer<typeof pendingAgencyVaultDocRowSchema>>;
    hasMore: boolean;
    nextCursor: string | null;
  };
}): PendingAgencyVaultPage {
  return {
    destinationId: body.data.destinationId,
    hasMore: body.data.hasMore,
    nextCursor: body.data.nextCursor,
    items: body.data.items.map((row) => ({
      id: row.id,
      docId: row.id,
      tenantId: row.tenantId,
      agencyUserId: row.agencyUserId,
      docType: row.docType,
      refMasked: row.refMasked,
      expiryDate: row.expiryDate,
      verificationStatus: row.storedStatus,
      status: row.storedStatus,
      istStatus: row.validityStatus,
      effectiveStatus: row.validityStatus,
      latestReviewDecision: row.latestReviewDecision,
      isCurrentlyValid: row.isCurrentlyValid,
      daysRemaining: row.daysRemaining,
      createdAt: row.createdAt,
    })),
  };
}

export function fetchPendingAgencyVault(
  authToken: string,
  bucket: PendingAgencyVaultBucket,
  params: KeysetQueryParams = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<PendingAgencyVaultPage>> {
  // Unknown buckets are refused locally: never build a URL that could reach another destination's
  // allowlist, and never let a typo degrade into an unfiltered vault read.
  if (!PENDING_AGENCY_VAULT_BUCKETS.includes(bucket)) {
    return Promise.resolve({
      ok: false,
      mode: 'ERROR',
      status: 0,
      code: 'UNKNOWN_VAULT_BUCKET',
      error: 'Unknown vault bucket; no unfiltered compliance read is permitted.',
    });
  }
  const qs = buildKeysetQueryString({ limit: params.limit, cursor: params.cursor });
  return pilotOpsFetch(
    `/api/v1/pending/agency/vault/${bucket}${qs}`,
    pendingAgencyVaultBodySchema,
    { authToken, fetchImpl }
  ).then((res) => (res.ok ? { ...res, data: toPendingAgencyVaultPage(res.data) } : res));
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
