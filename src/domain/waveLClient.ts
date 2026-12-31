/**
 * AtithiOps V14.63 — Pure browser client for Wave L Read-Only Ops Views
 * (`/api/v1/ops-views/*` covering `O-02`, `O-04`, `B9`, `C5`, `L3`, `J2`).
 *
 * Zero Node / DB / server imports. All 2xx payloads fail closed through `zod/mini`.
 */

import * as z from 'zod/mini';
import { pilotOpsFetch, type PilotOpsResult } from './pilotOpsClient';
import { buildKeysetQueryString, type KeysetQueryParams } from './waveCClient';

export const OPS_VIEWS_LIVE_BADGE = 'LIVE PG16';
export const OPS_VIEWS_OFFLINE_BADGE = 'PREVIEW / OFFLINE — sign in for live PG16';

const nonEmptyStr = z.string().check(z.minLength(1));
const nonNegInt = z.number().check(z.int(), z.minimum(0));

export const liveRosterItemSchema = z.object({
  assignmentId: nonEmptyStr,
  bookingId: nonEmptyStr,
  bookingTitle: nonEmptyStr,
  roleCode: nonEmptyStr,
  bookingStatus: nonEmptyStr,
  agencyUserId: nonEmptyStr,
  workerUserId: nonEmptyStr,
  assignmentStatus: nonEmptyStr,
  shiftStart: nonEmptyStr,
  shiftEnd: nonEmptyStr,
  openShiftAlertsCount: nonNegInt,
});
export type LiveRosterItem = z.infer<typeof liveRosterItemSchema>;

export const liveRosterResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  generatedAt: nonEmptyStr,
  totalOpenShiftAlertsCount: nonNegInt,
  items: z.array(liveRosterItemSchema),
  nextCursor: z.nullable(z.string()),
});
export type LiveRosterResponse = z.infer<typeof liveRosterResponseSchema>;

export const fraudMonitorResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  generatedAt: nonEmptyStr,
  disqualifiedDisputesCount: nonNegInt,
  openCriticalGrievancesCount: nonNegInt,
  expiredKycDocsCount: nonNegInt,
  failedOutboxCount: nonNegInt,
  selfReferralBlockedCheck: z.literal('DB_ENFORCED'),
  workerFeeInvariant: z.literal('DB_ENFORCED_ZERO'),
});
export type FraudMonitorResponse = z.infer<typeof fraudMonitorResponseSchema>;

export const eventQuoteItemSchema = z.object({
  quoteId: nonEmptyStr,
  bookingId: nonEmptyStr,
  bookingTitle: nonEmptyStr,
  roleCode: nonEmptyStr,
  agencyUserId: nonEmptyStr,
  quotedRatePaise: nonNegInt,
  headcount: nonNegInt,
  estimatedTotalPaise: nonNegInt,
  status: nonEmptyStr,
  createdAt: nonEmptyStr,
});
export type EventQuoteItem = z.infer<typeof eventQuoteItemSchema>;

export const eventQuotesResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  generatedAt: nonEmptyStr,
  items: z.array(eventQuoteItemSchema),
  nextCursor: z.nullable(z.string()),
});
export type EventQuotesResponse = z.infer<typeof eventQuotesResponseSchema>;

export const agencyAlertItemSchema = z.object({
  alertId: nonEmptyStr,
  shiftRef: nonEmptyStr,
  alertType: nonEmptyStr,
  etaMinutes: z.nullable(nonNegInt),
  status: nonEmptyStr,
  createdAt: nonEmptyStr,
});
export type AgencyAlertItem = z.infer<typeof agencyAlertItemSchema>;

export const agencyAlertsResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  generatedAt: nonEmptyStr,
  items: z.array(agencyAlertItemSchema),
  nextCursor: z.nullable(z.string()),
});
export type AgencyAlertsResponse = z.infer<typeof agencyAlertsResponseSchema>;

export const statutoryRegisterResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  generatedAt: nonEmptyStr,
  disclaimer: nonEmptyStr,
  gstInvoicesCount: nonNegInt,
  gstFyRange: z.object({
    minFy: z.nullable(z.string()),
    maxFy: z.nullable(z.string()),
  }),
  approvedPolicies: z.array(
    z.object({
      policyKey: nonEmptyStr,
      latestApprovedVersion: nonNegInt,
    })
  ),
  dpdpConsentsCount: nonNegInt,
  dpdpLegalHoldCount: nonNegInt,
  poshAcknowledgementsCount: nonNegInt,
});
export type StatutoryRegisterResponse = z.infer<typeof statutoryRegisterResponseSchema>;

export const preprodGatesResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  generatedAt: nonEmptyStr,
  cityLaunchCounts: z.object({
    darkCount: nonNegInt,
    pilotOnlyCount: nonNegInt,
    generalCount: nonNegInt,
  }),
  policyApprovalsCount: nonNegInt,
  opsRecordsTotalCount: nonNegInt,
  opsRecordsByResource: z.array(
    z.object({
      resourceKey: nonEmptyStr,
      count: nonNegInt,
    })
  ),
  externalGatesPending: z.array(nonEmptyStr),
});
export type PreprodGatesResponse = z.infer<typeof preprodGatesResponseSchema>;

function formatExactInrFromPaiseBigInt(paise: number | bigint): string {
  const wholePaise =
    typeof paise === 'bigint'
      ? paise
      : Number.isFinite(paise)
        ? BigInt(Number.isInteger(paise) ? paise : Math.round(paise))
        : 0n;
  const sign = wholePaise < 0n ? '-' : '';
  const absPaise = wholePaise < 0n ? -wholePaise : wholePaise;
  const rupeesStr = (absPaise / 100n).toString();
  const remPaiseStr = (absPaise % 100n).toString().padStart(2, '0');
  const groupedRupees =
    rupeesStr.length <= 3
      ? rupeesStr
      : `${rupeesStr.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${rupeesStr.slice(-3)}`;
  return `${sign}₹${groupedRupees}.${remPaiseStr}`;
}

export function formatInrPaise(paise: number | bigint): string {
  return formatExactInrFromPaiseBigInt(paise);
}

export function fetchLiveRoster(
  authToken: string,
  params: KeysetQueryParams = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<LiveRosterResponse>> {
  const qs = buildKeysetQueryString({
    sort: params.sort,
    dir: params.dir,
    limit: params.limit,
    cursor: params.cursor,
  });
  return pilotOpsFetch(`/api/v1/ops-views/admin/live-roster${qs}`, liveRosterResponseSchema, {
    authToken,
    fetchImpl,
  });
}

export function fetchFraudMonitor(
  authToken: string,
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<FraudMonitorResponse>> {
  return pilotOpsFetch('/api/v1/ops-views/admin/fraud-monitor', fraudMonitorResponseSchema, {
    authToken,
    fetchImpl,
  });
}

export function fetchEventQuotes(
  authToken: string,
  params: KeysetQueryParams = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<EventQuotesResponse>> {
  const qs = buildKeysetQueryString({
    sort: params.sort,
    dir: params.dir,
    limit: params.limit,
    cursor: params.cursor,
  });
  return pilotOpsFetch(`/api/v1/ops-views/buyer/event-quotes${qs}`, eventQuotesResponseSchema, {
    authToken,
    fetchImpl,
  });
}

export function fetchAgencyAttendanceAlerts(
  authToken: string,
  params: KeysetQueryParams = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<AgencyAlertsResponse>> {
  const qs = buildKeysetQueryString({
    sort: params.sort,
    dir: params.dir,
    limit: params.limit,
    cursor: params.cursor,
  });
  return pilotOpsFetch(
    `/api/v1/ops-views/agency/attendance-alerts${qs}`,
    agencyAlertsResponseSchema,
    { authToken, fetchImpl }
  );
}

export function fetchStatutoryRegister(
  authToken: string,
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<StatutoryRegisterResponse>> {
  return pilotOpsFetch(
    '/api/v1/ops-views/admin/statutory-register',
    statutoryRegisterResponseSchema,
    { authToken, fetchImpl }
  );
}

export function fetchPreprodGates(
  authToken: string,
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<PreprodGatesResponse>> {
  return pilotOpsFetch('/api/v1/ops-views/admin/preprod-gates', preprodGatesResponseSchema, {
    authToken,
    fetchImpl,
  });
}
