/**
 * AtithiOps V14.62 — Pure browser client for Wave K Live Portal Read-Views
 * (`/api/v1/portals/*` covering `B1`, `B4`, `B11`, `C1`, `C8`, `W-01`, `W-02`, `W-08`).
 *
 * Zero Node / DB / server imports. All 2xx payloads fail closed through `zod/mini`.
 */

import * as z from 'zod/mini';
import { pilotOpsFetch, type PilotOpsResult } from './pilotOpsClient';
import { buildKeysetQueryString, type KeysetQueryParams } from './waveCClient';

export const PORTAL_LIVE_BADGE = 'LIVE PG16';
export const PORTAL_OFFLINE_BADGE = 'PREVIEW / OFFLINE — sign in for live PG16';

const nonEmptyStr = z.string().check(z.minLength(1));
const nonNegInt = z.number().check(z.int(), z.minimum(0));

export const buyerBanquetItemSchema = z.object({
  bookingId: nonEmptyStr,
  propertyId: nonEmptyStr,
  title: nonEmptyStr,
  roleCode: nonEmptyStr,
  headcount: nonNegInt,
  status: nonEmptyStr,
  startsAt: nonEmptyStr,
  endsAt: nonEmptyStr,
  acceptedQuotesCount: nonNegInt,
  openShiftAlertsCount: nonNegInt,
});
export type BuyerBanquetItem = z.infer<typeof buyerBanquetItemSchema>;

export const buyerBanquetsResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  generatedAt: nonEmptyStr,
  items: z.array(buyerBanquetItemSchema),
  nextCursor: z.nullable(z.string()),
});
export type BuyerBanquetsResponse = z.infer<typeof buyerBanquetsResponseSchema>;

export const buyerFillItemSchema = z.object({
  bookingId: nonEmptyStr,
  title: nonEmptyStr,
  roleCode: nonEmptyStr,
  status: nonEmptyStr,
  startsAt: nonEmptyStr,
  requestedHeadcount: nonNegInt,
  filledCount: nonNegInt,
  releasedCount: nonNegInt,
  shortfallCount: nonNegInt,
  fillPct: nonNegInt,
});
export type BuyerFillItem = z.infer<typeof buyerFillItemSchema>;

export const buyerFillResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  generatedAt: nonEmptyStr,
  items: z.array(buyerFillItemSchema),
  nextCursor: z.nullable(z.string()),
});
export type BuyerFillResponse = z.infer<typeof buyerFillResponseSchema>;

export const agencyReliabilityItemSchema = z.object({
  agencyUserId: nonEmptyStr,
  agencyDisplayName: nonEmptyStr,
  acceptedQuotesCount: nonNegInt,
  activeConfirmedAssignmentsCount: nonNegInt,
  openDisputesCount: nonNegInt,
  closedDisputesCount: nonNegInt,
});
export type AgencyReliabilityItem = z.infer<typeof agencyReliabilityItemSchema>;

export const agencyReliabilityResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  generatedAt: nonEmptyStr,
  note: nonEmptyStr,
  items: z.array(agencyReliabilityItemSchema),
});
export type AgencyReliabilityResponse = z.infer<typeof agencyReliabilityResponseSchema>;

export const agencyBookingItemSchema = z.object({
  bookingId: nonEmptyStr,
  propertyId: nonEmptyStr,
  title: nonEmptyStr,
  roleCode: nonEmptyStr,
  headcount: nonNegInt,
  status: nonEmptyStr,
  startsAt: nonEmptyStr,
  endsAt: nonEmptyStr,
  quotesCount: nonNegInt,
  activeAssignedCount: nonNegInt,
});
export type AgencyBookingItem = z.infer<typeof agencyBookingItemSchema>;

export const agencyBookingsResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  generatedAt: nonEmptyStr,
  items: z.array(agencyBookingItemSchema),
  nextCursor: z.nullable(z.string()),
});
export type AgencyBookingsResponse = z.infer<typeof agencyBookingsResponseSchema>;

export const agencyRepeatItemSchema = z.object({
  propertyId: nonEmptyStr,
  totalBookingsCount: nonNegInt,
  closedBookingsCount: nonNegInt,
  totalQuotesCount: nonNegInt,
  acceptedQuotesCount: nonNegInt,
  isRepeatProperty: z.boolean(),
});
export type AgencyRepeatItem = z.infer<typeof agencyRepeatItemSchema>;

export const agencyRepeatResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  generatedAt: nonEmptyStr,
  items: z.array(agencyRepeatItemSchema),
});
export type AgencyRepeatResponse = z.infer<typeof agencyRepeatResponseSchema>;

export const workerShiftItemSchema = z.object({
  assignmentId: nonEmptyStr,
  bookingId: nonEmptyStr,
  bookingTitle: nonEmptyStr,
  roleCode: nonEmptyStr,
  bookingStatus: nonEmptyStr,
  assignmentStatus: nonEmptyStr,
  shiftStart: nonEmptyStr,
  shiftEnd: nonEmptyStr,
  workerFeePaise: z.literal(0),
});
export type WorkerShiftItem = z.infer<typeof workerShiftItemSchema>;

export const workerShiftsResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  generatedAt: nonEmptyStr,
  workerFeePaise: z.literal(0),
  items: z.array(workerShiftItemSchema),
  nextCursor: z.nullable(z.string()),
});
export type WorkerShiftsResponse = z.infer<typeof workerShiftsResponseSchema>;

export const workerShiftDetailSchema = z.object({
  source: z.literal('PG16_LIVE'),
  generatedAt: nonEmptyStr,
  assignmentId: nonEmptyStr,
  bookingId: nonEmptyStr,
  propertyId: nonEmptyStr,
  bookingTitle: nonEmptyStr,
  roleCode: nonEmptyStr,
  headcount: nonNegInt,
  bookingStatus: nonEmptyStr,
  assignmentStatus: nonEmptyStr,
  shiftStart: nonEmptyStr,
  shiftEnd: nonEmptyStr,
  workerFeePaise: z.literal(0),
  venueNote: nonEmptyStr,
  createdAt: nonEmptyStr,
});
export type WorkerShiftDetail = z.infer<typeof workerShiftDetailSchema>;

export const workerEarningsSummarySchema = z.object({
  source: z.literal('PG16_LIVE'),
  generatedAt: nonEmptyStr,
  totalAssignmentsCount: nonNegInt,
  activeCount: nonNegInt,
  confirmedCount: nonNegInt,
  releasedCount: nonNegInt,
  cancelledCount: nonNegInt,
  completedShiftsCount: nonNegInt,
  walletBalanceSupported: z.literal(false),
  workerFeePaise: z.literal(0),
  note: nonEmptyStr,
});
export type WorkerEarningsSummary = z.infer<typeof workerEarningsSummarySchema>;

export function fetchBuyerBanquets(
  authToken: string,
  params: KeysetQueryParams = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<BuyerBanquetsResponse>> {
  const qs = buildKeysetQueryString({
    sort: params.sort,
    dir: params.dir,
    limit: params.limit,
    cursor: params.cursor,
  });
  return pilotOpsFetch(`/api/v1/portals/buyer/banquets${qs}`, buyerBanquetsResponseSchema, {
    authToken,
    fetchImpl,
  });
}

export function fetchBuyerFillStatus(
  authToken: string,
  params: KeysetQueryParams = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<BuyerFillResponse>> {
  const qs = buildKeysetQueryString({
    sort: params.sort,
    dir: params.dir,
    limit: params.limit,
    cursor: params.cursor,
  });
  return pilotOpsFetch(`/api/v1/portals/buyer/fill-status${qs}`, buyerFillResponseSchema, {
    authToken,
    fetchImpl,
  });
}

export function fetchBuyerAgencyReliability(
  authToken: string,
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<AgencyReliabilityResponse>> {
  return pilotOpsFetch(
    '/api/v1/portals/buyer/agency-reliability',
    agencyReliabilityResponseSchema,
    { authToken, fetchImpl }
  );
}

export function fetchAgencyBookings(
  authToken: string,
  params: KeysetQueryParams = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<AgencyBookingsResponse>> {
  const qs = buildKeysetQueryString({
    sort: params.sort,
    dir: params.dir,
    limit: params.limit,
    cursor: params.cursor,
  });
  return pilotOpsFetch(`/api/v1/portals/agency/bookings${qs}`, agencyBookingsResponseSchema, {
    authToken,
    fetchImpl,
  });
}

export function fetchAgencyRepeatMetrics(
  authToken: string,
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<AgencyRepeatResponse>> {
  return pilotOpsFetch('/api/v1/portals/agency/repeat-metrics', agencyRepeatResponseSchema, {
    authToken,
    fetchImpl,
  });
}

export function fetchWorkerShifts(
  authToken: string,
  params: KeysetQueryParams = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<WorkerShiftsResponse>> {
  const qs = buildKeysetQueryString({
    sort: params.sort,
    dir: params.dir,
    limit: params.limit,
    cursor: params.cursor,
  });
  return pilotOpsFetch(`/api/v1/portals/worker/shifts${qs}`, workerShiftsResponseSchema, {
    authToken,
    fetchImpl,
  });
}

export function fetchWorkerShiftDetail(
  authToken: string,
  assignmentId: string,
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<WorkerShiftDetail>> {
  return pilotOpsFetch(
    `/api/v1/portals/worker/shifts/${encodeURIComponent(assignmentId)}`,
    workerShiftDetailSchema,
    { authToken, fetchImpl }
  );
}

export function fetchWorkerEarningsSummary(
  authToken: string,
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<WorkerEarningsSummary>> {
  return pilotOpsFetch('/api/v1/portals/worker/earnings-summary', workerEarningsSummarySchema, {
    authToken,
    fetchImpl,
  });
}
