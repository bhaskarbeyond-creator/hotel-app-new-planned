/**
 * AtithiOps V14.60 — Pure browser client for Wave I Disputes, 55/45 Recovery Split,
 * Arbitration SLA & Worker Fairness Appeals (`/api/v1/disputes/*`).
 *
 * Zero Node / DB / server imports. All 2xx payloads fail closed through `zod/mini`.
 */

import * as z from 'zod/mini';
import { pilotOpsFetch, type PilotOpsResult } from './pilotOpsClient';
import {
  buildKeysetQueryString,
  makeKeysetPageSchema,
  type KeysetPage,
  type KeysetQueryParams,
} from './waveCClient';

export const DISPUTES_LIVE_BADGE = 'LIVE PG16';
export const DISPUTES_OFFLINE_BADGE = 'PREVIEW / OFFLINE — sign in for live PG16';

export const DISPUTE_KINDS = ['SHORTFALL', 'ATTENDANCE', 'QUALITY', 'INVOICE', 'OTHER'] as const;
export type DisputeKind = (typeof DISPUTE_KINDS)[number];

export const DISPUTE_STATUSES = ['OPEN', 'UNDER_REVIEW', 'ARBITRATION', 'CLOSED'] as const;
export type DisputeStatus = (typeof DISPUTE_STATUSES)[number];

export const DISPUTE_EVENT_TYPES = ['OPENED', 'EVIDENCE_ATTACHED', 'ESCALATED', 'CLOSED'] as const;
export type DisputeEventType = (typeof DISPUTE_EVENT_TYPES)[number];

export const APPEAL_KINDS = ['RATING', 'PUNCTUALITY', 'NO_SHOW_FLAG'] as const;
export type AppealKind = (typeof APPEAL_KINDS)[number];

export const APPEAL_STATUSES = ['SUBMITTED', 'UNDER_REVIEW', 'UPHELD', 'DISMISSED'] as const;
export type AppealStatus = (typeof APPEAL_STATUSES)[number];

const nonEmptyStr = z.string().check(z.minLength(1));
const posInt = z.number().check(z.int(), z.minimum(1));
const nonNegInt = z.number().check(z.int(), z.minimum(0));

export const recoverySplitSchema = z.object({
  claimedPaise: nonNegInt,
  disqualified: z.boolean(),
  buyerPct: z.literal(55),
  agencyPct: z.literal(45),
  buyerPaise: nonNegInt,
  agencyPaise: nonNegInt,
  workerPaise: z.literal(0),
});
export type RecoverySplit = z.infer<typeof recoverySplitSchema>;

export const disputeCaseSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  bookingId: z.nullable(z.string()),
  openedByUserId: nonEmptyStr,
  disputeKind: z.enum(DISPUTE_KINDS),
  status: z.enum(DISPUTE_STATUSES),
  claimedPaise: nonNegInt,
  workerFeeDeductionPaise: z.literal(0),
  disqualifiedZeroFee: z.boolean(),
  recoverySplitBuyerPct: z.literal(55),
  recoverySplitAgencyPct: z.literal(45),
  evidenceSha256: z.nullable(z.string()),
  summary: nonEmptyStr,
  slaDueAt: nonEmptyStr,
  rowVersion: posInt,
  createdAt: nonEmptyStr,
  updatedAt: nonEmptyStr,
  split: recoverySplitSchema,
});
export type DisputeCase = z.infer<typeof disputeCaseSchema>;

export const disputeCasePageSchema = makeKeysetPageSchema(disputeCaseSchema);

export const disputeEventSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  disputeId: nonEmptyStr,
  actorUserId: nonEmptyStr,
  eventType: z.enum(DISPUTE_EVENT_TYPES),
  note: z.string(),
  createdAt: nonEmptyStr,
});
export type DisputeEvent = z.infer<typeof disputeEventSchema>;

export const disputeEventsListSchema = z.object({
  items: z.array(disputeEventSchema),
});

export const disputeSplitResponseSchema = z.object({
  caseId: nonEmptyStr,
  status: z.enum(DISPUTE_STATUSES),
  disqualifiedZeroFee: z.boolean(),
  workerFeeDeductionPaise: z.literal(0),
  claimedPaise: nonNegInt,
  disqualified: z.boolean(),
  buyerPct: z.literal(55),
  agencyPct: z.literal(45),
  buyerPaise: nonNegInt,
  agencyPaise: nonNegInt,
  workerPaise: z.literal(0),
});
export type DisputeSplitResponse = z.infer<typeof disputeSplitResponseSchema>;

export const workerAppealSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  workerUserId: nonEmptyStr,
  bookingId: z.nullable(z.string()),
  appealKind: z.enum(APPEAL_KINDS),
  status: z.enum(APPEAL_STATUSES),
  reason: nonEmptyStr,
  resolutionNote: z.nullable(z.string()),
  rowVersion: posInt,
  createdAt: nonEmptyStr,
  updatedAt: nonEmptyStr,
});
export type WorkerAppeal = z.infer<typeof workerAppealSchema>;

export const workerAppealPageSchema = makeKeysetPageSchema(workerAppealSchema);

export interface DisputeCaseQueryParams extends KeysetQueryParams {
  status?: DisputeStatus | '' | null;
  kind?: DisputeKind | '' | null;
}

export interface WorkerAppealQueryParams extends KeysetQueryParams {
  status?: AppealStatus | '' | null;
}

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

export function formatInrFromPaise(paise: number | bigint): string {
  return formatExactInrFromPaiseBigInt(paise);
}

export function fetchDisputeCases(
  authToken: string,
  params: DisputeCaseQueryParams = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<KeysetPage<DisputeCase>>> {
  const qs = buildKeysetQueryString({
    sort: params.sort,
    dir: params.dir,
    limit: params.limit,
    cursor: params.cursor,
    status: params.status || undefined,
  });
  const fullQs = params.kind
    ? `${qs ? `${qs}&` : '?'}kind=${encodeURIComponent(params.kind)}`
    : qs;
  return pilotOpsFetch(`/api/v1/disputes/cases${fullQs}`, disputeCasePageSchema, {
    authToken,
    fetchImpl,
  });
}

export function createDisputeCase(
  authToken: string,
  payload: {
    bookingId?: string | null;
    disputeKind: DisputeKind;
    claimedPaise: number;
    workerFeeDeductionPaise?: number;
    disqualifiedZeroFee?: boolean;
    evidenceSha256?: string | null;
    summary: string;
  },
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<DisputeCase>> {
  return pilotOpsFetch('/api/v1/disputes/cases', disputeCaseSchema, {
    method: 'POST',
    authToken,
    body: payload,
    fetchImpl,
  });
}

export function patchDisputeCase(
  authToken: string,
  id: string,
  payload: {
    rowVersion: number;
    status?: DisputeStatus;
    evidenceSha256?: string | null;
    disqualifiedZeroFee?: boolean;
    note?: string;
  },
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<DisputeCase>> {
  return pilotOpsFetch(`/api/v1/disputes/cases/${encodeURIComponent(id)}`, disputeCaseSchema, {
    method: 'PATCH',
    authToken,
    body: payload,
    fetchImpl,
  });
}

export function fetchDisputeEvents(
  authToken: string,
  caseId: string,
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<{ items: DisputeEvent[] }>> {
  return pilotOpsFetch(
    `/api/v1/disputes/cases/${encodeURIComponent(caseId)}/events`,
    disputeEventsListSchema,
    { authToken, fetchImpl }
  );
}

export function fetchDisputeSplit(
  authToken: string,
  caseId: string,
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<DisputeSplitResponse>> {
  return pilotOpsFetch(
    `/api/v1/disputes/cases/${encodeURIComponent(caseId)}/split`,
    disputeSplitResponseSchema,
    { authToken, fetchImpl }
  );
}

export function fetchWorkerAppeals(
  authToken: string,
  params: WorkerAppealQueryParams = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<KeysetPage<WorkerAppeal>>> {
  const qs = buildKeysetQueryString({
    sort: params.sort,
    dir: params.dir,
    limit: params.limit,
    cursor: params.cursor,
    status: params.status || undefined,
  });
  return pilotOpsFetch(`/api/v1/disputes/appeals${qs}`, workerAppealPageSchema, {
    authToken,
    fetchImpl,
  });
}

export function createWorkerAppeal(
  authToken: string,
  payload: {
    bookingId?: string | null;
    appealKind: AppealKind;
    reason: string;
  },
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<WorkerAppeal>> {
  return pilotOpsFetch('/api/v1/disputes/appeals', workerAppealSchema, {
    method: 'POST',
    authToken,
    body: payload,
    fetchImpl,
  });
}

export function patchWorkerAppeal(
  authToken: string,
  id: string,
  payload: {
    rowVersion: number;
    status: 'UNDER_REVIEW' | 'UPHELD' | 'DISMISSED';
    resolutionNote?: string | null;
  },
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<WorkerAppeal>> {
  return pilotOpsFetch(`/api/v1/disputes/appeals/${encodeURIComponent(id)}`, workerAppealSchema, {
    method: 'PATCH',
    authToken,
    body: payload,
    fetchImpl,
  });
}
