/**
 * AtithiOps V14.67 — Pure browser client for Wave P Core Operating Loop API
 * (`/api/v1/core-ops/*` covering `B2`, `B7`, `B8`, `A-02`, `B-03`, `C9`).
 *
 * Zero Node / DB / server imports. All 2xx payloads fail closed through `zod/mini`.
 */

import * as z from 'zod/mini';
import { pilotOpsFetch, type PilotOpsResult } from './pilotOpsClient';
import { buildKeysetQueryString, type KeysetQueryParams } from './waveCClient';

export const CORE_OPS_LIVE_BADGE = 'LIVE PG16';
export const CORE_OPS_OFFLINE_BADGE = 'PREVIEW / OFFLINE — sign in for live PG16';
export const MASKED_ALIAS_PATTERN = /^[A-Z]{2,4}-[0-9A-F]{4,6}$/;

const nonEmptyStr = z.string().check(z.minLength(1));
const posInt = z.number().check(z.int(), z.minimum(1));
const nonNegInt = z.number().check(z.int(), z.minimum(0));

export const decisionStatusSchema = z.enum(['APPROVED', 'REJECTED']);
export const workflowStatusSchema = z.enum(['SUBMITTED', 'APPROVED', 'REJECTED']);
export const correctionFieldSchema = z.enum(['HEADCOUNT', 'SHIFT_TIME', 'ROLE_CODE', 'TITLE']);
export const buyerDelegationScopeSchema = z.enum([
  'CREATE_EVENT',
  'VIEW_QUOTES',
  'APPROVE_OVERTIME',
  'GATE_QR',
]);
export const agencyPermissionScopeSchema = z.enum([
  'MANAGE_ROSTER',
  'SUBMIT_QUOTES',
  'STANDBY_DESK',
  'COMPLIANCE_READ',
]);

export const coreBookingSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  buyerUserId: nonEmptyStr,
  propertyId: nonEmptyStr,
  title: nonEmptyStr,
  roleCode: nonEmptyStr,
  headcount: z.number().check(z.int(), z.minimum(1), z.maximum(500)),
  startsAt: nonEmptyStr,
  endsAt: nonEmptyStr,
  status: nonEmptyStr,
  rowVersion: posInt,
  createdAt: nonEmptyStr,
});
export type CoreBooking = z.infer<typeof coreBookingSchema>;

export const createBookingResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  booking: coreBookingSchema,
});

export const overtimeItemSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  bookingId: nonEmptyStr,
  requestedByUserId: nonEmptyStr,
  extraMinutes: z.number().check(z.int(), z.minimum(1), z.maximum(480)),
  breakMinutes: z.number().check(z.int(), z.minimum(0), z.maximum(120)),
  reason: nonEmptyStr,
  status: workflowStatusSchema,
  approvedByUserId: z.nullable(z.string()),
  rowVersion: posInt,
  createdAt: nonEmptyStr,
  updatedAt: nonEmptyStr,
});
export type OvertimeItem = z.infer<typeof overtimeItemSchema>;

export const overtimeListResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  items: z.array(overtimeItemSchema),
  nextCursor: z.nullable(z.string()),
});
export type OvertimeListResponse = z.infer<typeof overtimeListResponseSchema>;

export const overtimeSingleResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  item: overtimeItemSchema,
});

export const correctionItemSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  bookingId: nonEmptyStr,
  requestedByUserId: nonEmptyStr,
  fieldName: correctionFieldSchema,
  proposedValue: nonEmptyStr,
  reason: nonEmptyStr,
  status: workflowStatusSchema,
  decidedByUserId: z.nullable(z.string()),
  rowVersion: posInt,
  createdAt: nonEmptyStr,
  updatedAt: nonEmptyStr,
});
export type CorrectionItem = z.infer<typeof correctionItemSchema>;

export const correctionListResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  items: z.array(correctionItemSchema),
  nextCursor: z.nullable(z.string()),
});
export type CorrectionListResponse = z.infer<typeof correctionListResponseSchema>;

export const correctionSingleResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  item: correctionItemSchema,
});

export const rosterBatchSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  agencyUserId: nonEmptyStr,
  totalRows: z.number().check(z.int(), z.minimum(1), z.maximum(500)),
  acceptedRows: nonNegInt,
  rejectedRows: nonNegInt,
  acceptedAliases: z.array(z.string()),
  status: z.enum(['COMPLETED', 'PARTIAL']),
  createdAt: nonEmptyStr,
});
export type RosterBatch = z.infer<typeof rosterBatchSchema>;

export const rosterBatchListResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  items: z.array(rosterBatchSchema),
  nextCursor: z.nullable(z.string()),
});
export type RosterBatchListResponse = z.infer<typeof rosterBatchListResponseSchema>;

export const rosterBatchSingleResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  batch: rosterBatchSchema,
});

export const buyerDelegationItemSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  ownerBuyerUserId: nonEmptyStr,
  delegateLabelMasked: nonEmptyStr,
  permissionScope: buyerDelegationScopeSchema,
  active: z.boolean(),
  rowVersion: posInt,
  createdAt: nonEmptyStr,
  updatedAt: nonEmptyStr,
});
export type BuyerDelegationItem = z.infer<typeof buyerDelegationItemSchema>;

export const buyerDelegationListResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  items: z.array(buyerDelegationItemSchema),
  nextCursor: z.nullable(z.string()),
});
export type BuyerDelegationListResponse = z.infer<typeof buyerDelegationListResponseSchema>;

export const buyerDelegationSingleResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  item: buyerDelegationItemSchema,
});

export const agencyPermissionItemSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  agencyUserId: nonEmptyStr,
  staffLabelMasked: nonEmptyStr,
  permissionScope: agencyPermissionScopeSchema,
  active: z.boolean(),
  rowVersion: posInt,
  createdAt: nonEmptyStr,
  updatedAt: nonEmptyStr,
});
export type AgencyPermissionItem = z.infer<typeof agencyPermissionItemSchema>;

export const agencyPermissionListResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  items: z.array(agencyPermissionItemSchema),
  nextCursor: z.nullable(z.string()),
});
export type AgencyPermissionListResponse = z.infer<typeof agencyPermissionListResponseSchema>;

export const agencyPermissionSingleResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  item: agencyPermissionItemSchema,
});

export function createCoreBooking(
  authToken: string,
  payload: {
    title: string;
    roleCode: string;
    headcount: number;
    startsAt: string;
    endsAt: string;
    propertyId?: string;
  },
  fetchImpl?: typeof fetch
) {
  return pilotOpsFetch('/api/v1/core-ops/bookings', createBookingResponseSchema, {
    method: 'POST',
    authToken,
    body: payload,
    fetchImpl,
  });
}

export function fetchOvertimeAdjustments(
  authToken: string,
  params: KeysetQueryParams = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<OvertimeListResponse>> {
  const qs = buildKeysetQueryString(params);
  return pilotOpsFetch(`/api/v1/core-ops/overtime${qs}`, overtimeListResponseSchema, {
    authToken,
    fetchImpl,
  });
}

export function createOvertimeAdjustment(
  authToken: string,
  payload: { bookingId: string; extraMinutes: number; breakMinutes: number; reason: string },
  fetchImpl?: typeof fetch
) {
  return pilotOpsFetch('/api/v1/core-ops/overtime', overtimeSingleResponseSchema, {
    method: 'POST',
    authToken,
    body: payload,
    fetchImpl,
  });
}

export function decideOvertimeAdjustment(
  authToken: string,
  id: string,
  payload: { status: 'APPROVED' | 'REJECTED'; expectedRowVersion: number },
  fetchImpl?: typeof fetch
) {
  return pilotOpsFetch(
    `/api/v1/core-ops/overtime/${encodeURIComponent(id)}`,
    overtimeSingleResponseSchema,
    { method: 'PATCH', authToken, body: payload, fetchImpl }
  );
}

export function fetchBookingCorrections(
  authToken: string,
  params: KeysetQueryParams = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<CorrectionListResponse>> {
  const qs = buildKeysetQueryString(params);
  return pilotOpsFetch(`/api/v1/core-ops/corrections${qs}`, correctionListResponseSchema, {
    authToken,
    fetchImpl,
  });
}

export function createBookingCorrection(
  authToken: string,
  payload: {
    bookingId: string;
    fieldName: 'HEADCOUNT' | 'SHIFT_TIME' | 'ROLE_CODE' | 'TITLE';
    proposedValue: string;
    reason: string;
  },
  fetchImpl?: typeof fetch
) {
  return pilotOpsFetch('/api/v1/core-ops/corrections', correctionSingleResponseSchema, {
    method: 'POST',
    authToken,
    body: payload,
    fetchImpl,
  });
}

export function decideBookingCorrection(
  authToken: string,
  id: string,
  payload: { status: 'APPROVED' | 'REJECTED'; expectedRowVersion: number },
  fetchImpl?: typeof fetch
) {
  return pilotOpsFetch(
    `/api/v1/core-ops/corrections/${encodeURIComponent(id)}`,
    correctionSingleResponseSchema,
    { method: 'PATCH', authToken, body: payload, fetchImpl }
  );
}

export function fetchRosterImportBatches(
  authToken: string,
  params: KeysetQueryParams = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<RosterBatchListResponse>> {
  const qs = buildKeysetQueryString(params);
  return pilotOpsFetch(`/api/v1/core-ops/roster-imports${qs}`, rosterBatchListResponseSchema, {
    authToken,
    fetchImpl,
  });
}

export function submitRosterImportBatch(
  authToken: string,
  rows: Array<{ alias: string; roleName: string; priorityRank: number }>,
  fetchImpl?: typeof fetch
) {
  return pilotOpsFetch('/api/v1/core-ops/roster-imports', rosterBatchSingleResponseSchema, {
    method: 'POST',
    authToken,
    body: { rows },
    fetchImpl,
  });
}

export function fetchBuyerDelegations(
  authToken: string,
  params: KeysetQueryParams = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<BuyerDelegationListResponse>> {
  const qs = buildKeysetQueryString(params);
  return pilotOpsFetch(
    `/api/v1/core-ops/buyer-delegations${qs}`,
    buyerDelegationListResponseSchema,
    { authToken, fetchImpl }
  );
}

export function createBuyerDelegation(
  authToken: string,
  payload: {
    delegateLabelMasked: string;
    permissionScope: 'CREATE_EVENT' | 'VIEW_QUOTES' | 'APPROVE_OVERTIME' | 'GATE_QR';
    active?: boolean;
  },
  fetchImpl?: typeof fetch
) {
  return pilotOpsFetch('/api/v1/core-ops/buyer-delegations', buyerDelegationSingleResponseSchema, {
    method: 'POST',
    authToken,
    body: payload,
    fetchImpl,
  });
}

export function updateBuyerDelegation(
  authToken: string,
  id: string,
  payload: {
    expectedRowVersion: number;
    permissionScope?: 'CREATE_EVENT' | 'VIEW_QUOTES' | 'APPROVE_OVERTIME' | 'GATE_QR';
    active?: boolean;
  },
  fetchImpl?: typeof fetch
) {
  return pilotOpsFetch(
    `/api/v1/core-ops/buyer-delegations/${encodeURIComponent(id)}`,
    buyerDelegationSingleResponseSchema,
    { method: 'PATCH', authToken, body: payload, fetchImpl }
  );
}

export function fetchAgencyPermissions(
  authToken: string,
  params: KeysetQueryParams = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<AgencyPermissionListResponse>> {
  const qs = buildKeysetQueryString(params);
  return pilotOpsFetch(
    `/api/v1/core-ops/agency-permissions${qs}`,
    agencyPermissionListResponseSchema,
    { authToken, fetchImpl }
  );
}

export function createAgencyPermission(
  authToken: string,
  payload: {
    staffLabelMasked: string;
    permissionScope: 'MANAGE_ROSTER' | 'SUBMIT_QUOTES' | 'STANDBY_DESK' | 'COMPLIANCE_READ';
    active?: boolean;
  },
  fetchImpl?: typeof fetch
) {
  return pilotOpsFetch('/api/v1/core-ops/agency-permissions', agencyPermissionSingleResponseSchema, {
    method: 'POST',
    authToken,
    body: payload,
    fetchImpl,
  });
}

export function updateAgencyPermission(
  authToken: string,
  id: string,
  payload: {
    expectedRowVersion: number;
    permissionScope?: 'MANAGE_ROSTER' | 'SUBMIT_QUOTES' | 'STANDBY_DESK' | 'COMPLIANCE_READ';
    active?: boolean;
  },
  fetchImpl?: typeof fetch
) {
  return pilotOpsFetch(
    `/api/v1/core-ops/agency-permissions/${encodeURIComponent(id)}`,
    agencyPermissionSingleResponseSchema,
    { method: 'PATCH', authToken, body: payload, fetchImpl }
  );
}
