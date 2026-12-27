/**
 * AtithiOps V14.65 — Pure browser client for Wave N Read-Only Final Views
 * (`/api/v1/final-views/*` covering `O-09`, `C7`, `E-07`, `E-08`, `E3`, `E5`).
 *
 * Zero Node / DB / server imports. All 2xx payloads fail closed through `zod/mini`.
 */

import * as z from 'zod/mini';
import { pilotOpsFetch, type PilotOpsResult } from './pilotOpsClient';
import { buildKeysetQueryString, type KeysetQueryParams } from './waveCClient';

export const FINAL_VIEWS_LIVE_BADGE = 'LIVE PG16';
export const FINAL_VIEWS_OFFLINE_BADGE = 'PREVIEW / OFFLINE — sign in for live PG16';

const nonEmptyStr = z.string().check(z.minLength(1));
const nonNegInt = z.number().check(z.int(), z.minimum(0));

export const handoverManifestResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  generatedAt: nonEmptyStr,
  note: nonEmptyStr,
  bookingsCount: nonNegInt,
  invoicesCount: nonNegInt,
  policiesApprovedCount: nonNegInt,
  citiesCount: nonNegInt,
  disputesCount: nonNegInt,
  opsRecordsCount: nonNegInt,
});
export type HandoverManifestResponse = z.infer<typeof handoverManifestResponseSchema>;

export const agencyPayoutLedgerItemSchema = z.object({
  quoteId: nonEmptyStr,
  bookingId: nonEmptyStr,
  bookingTitle: nonEmptyStr,
  bookingStatus: nonEmptyStr,
  agencyUserId: nonEmptyStr,
  quotedRatePaise: nonNegInt,
  headcount: nonNegInt,
  estimatedTotalPaise: nonNegInt,
  latestShiftCloseStatus: z.nullable(nonEmptyStr),
  createdAt: nonEmptyStr,
});
export type AgencyPayoutLedgerItem = z.infer<typeof agencyPayoutLedgerItemSchema>;

export const agencyPayoutLedgerResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  generatedAt: nonEmptyStr,
  note: nonEmptyStr,
  items: z.array(agencyPayoutLedgerItemSchema),
  nextCursor: z.nullable(z.string()),
});
export type AgencyPayoutLedgerResponse = z.infer<typeof agencyPayoutLedgerResponseSchema>;

export const commercialSolverResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  generatedAt: nonEmptyStr,
  invoiceCount: nonNegInt,
  acceptedQuotesCount: nonNegInt,
  totalTaxablePaise: nonNegInt,
  totalGstPaise: nonNegInt,
  totalBilledPaise: nonNegInt,
  quotedTotalPaise: nonNegInt,
  workerFeePaise: z.literal(0),
});
export type CommercialSolverResponse = z.infer<typeof commercialSolverResponseSchema>;

export const utrReconciliationResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  generatedAt: nonEmptyStr,
  note: nonEmptyStr,
  payoutOutboxAccessible: z.boolean(),
  payoutOutbox: z.object({
    pending: nonNegInt,
    dispatching: nonNegInt,
    retryWait: nonNegInt,
    succeeded: nonNegInt,
    deadLetter: nonNegInt,
    withUtrCount: nonNegInt,
  }),
  financeShiftCloses: z.object({
    submitted: nonNegInt,
    financeApproved: nonNegInt,
    disputed: nonNegInt,
  }),
});
export type UtrReconciliationResponse = z.infer<typeof utrReconciliationResponseSchema>;

export const threeWayMatchStatusSchema = z.enum([
  'MATCHED',
  'MISSING_QUOTE',
  'MISSING_CLOSE',
  'MISSING_INVOICE',
  'HEADCOUNT_VARIANCE',
]);
export type ThreeWayMatchStatus = z.infer<typeof threeWayMatchStatusSchema>;

export const threeWayMatchItemSchema = z.object({
  bookingId: nonEmptyStr,
  bookingTitle: nonEmptyStr,
  bookingStatus: nonEmptyStr,
  bookedHeadcount: nonNegInt,
  acceptedQuoteCount: nonNegInt,
  quotedHeadcount: nonNegInt,
  quotedTotalPaise: nonNegInt,
  latestShiftCloseStatus: z.nullable(nonEmptyStr),
  approvedHeadcount: z.nullable(nonNegInt),
  invoiceCount: nonNegInt,
  invoicedTotalPaise: nonNegInt,
  matchStatus: threeWayMatchStatusSchema,
  createdAt: nonEmptyStr,
});
export type ThreeWayMatchItem = z.infer<typeof threeWayMatchItemSchema>;

export const threeWayMatchResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  generatedAt: nonEmptyStr,
  items: z.array(threeWayMatchItemSchema),
  nextCursor: z.nullable(z.string()),
});
export type ThreeWayMatchResponse = z.infer<typeof threeWayMatchResponseSchema>;

export const batchReadinessResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  generatedAt: nonEmptyStr,
  financeApprovedCount: nonNegInt,
  financeApprovedHeadcountTotal: nonNegInt,
  submittedPendingCount: nonNegInt,
  disputedCount: nonNegInt,
  executionStatus: z.literal('PENDING_EXTERNAL_RAZORPAYX'),
});
export type BatchReadinessResponse = z.infer<typeof batchReadinessResponseSchema>;

export function fetchHandoverManifest(
  authToken: string,
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<HandoverManifestResponse>> {
  return pilotOpsFetch(
    '/api/v1/final-views/admin/handover-manifest',
    handoverManifestResponseSchema,
    { authToken, fetchImpl }
  );
}

export function fetchAgencyPayoutLedger(
  authToken: string,
  params: KeysetQueryParams = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<AgencyPayoutLedgerResponse>> {
  const qs = buildKeysetQueryString({
    sort: params.sort,
    dir: params.dir,
    limit: params.limit,
    cursor: params.cursor,
  });
  return pilotOpsFetch(
    `/api/v1/final-views/agency/payout-ledger${qs}`,
    agencyPayoutLedgerResponseSchema,
    { authToken, fetchImpl }
  );
}

export function fetchCommercialSolver(
  authToken: string,
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<CommercialSolverResponse>> {
  return pilotOpsFetch(
    '/api/v1/final-views/admin/commercial-solver',
    commercialSolverResponseSchema,
    { authToken, fetchImpl }
  );
}

export function fetchUtrReconciliation(
  authToken: string,
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<UtrReconciliationResponse>> {
  return pilotOpsFetch(
    '/api/v1/final-views/admin/utr-reconciliation',
    utrReconciliationResponseSchema,
    { authToken, fetchImpl }
  );
}

export function fetchThreeWayMatch(
  authToken: string,
  params: KeysetQueryParams = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<ThreeWayMatchResponse>> {
  const qs = buildKeysetQueryString({
    sort: params.sort,
    dir: params.dir,
    limit: params.limit,
    cursor: params.cursor,
  });
  return pilotOpsFetch(
    `/api/v1/final-views/admin/three-way-match${qs}`,
    threeWayMatchResponseSchema,
    { authToken, fetchImpl }
  );
}

export function fetchBatchReadiness(
  authToken: string,
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<BatchReadinessResponse>> {
  return pilotOpsFetch(
    '/api/v1/final-views/admin/batch-readiness',
    batchReadinessResponseSchema,
    { authToken, fetchImpl }
  );
}
