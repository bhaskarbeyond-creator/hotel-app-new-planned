/**
 * AtithiOps V14.54 — Pure browser client for Wave D Worker Trust & Safety (`/api/v1/trust/*`).
 * Zero Node / DB / server imports. All 2xx payloads fail closed through `zod/mini`.
 * Zero wallet/balance fields, zero raw signature images transmitted.
 */

import * as z from 'zod/mini';
import { pilotOpsFetch, type PilotOpsResult } from './pilotOpsClient';
import { buildKeysetQueryString, makeKeysetPageSchema, type KeysetPage, type KeysetQueryParams } from './waveCClient';

export const TRUST_LIVE_BADGE = 'LIVE PG16';
export const TRUST_OFFLINE_BADGE = 'PREVIEW / OFFLINE — sign in for live PG16';
export const MASKED_INCIDENT_REF_REGEX = /^[A-Z]{2,4}-[0-9A-F]{4,8}$/;
export const SHA256_LOWER_HEX_REGEX = /^[0-9a-f]{64}$/;

const nonEmptyStr = z.string().check(z.minLength(1));
const nonNegInt = z.number().check(z.int(), z.minimum(0));

export const workerPassportSchema = z.object({
  source: z.literal('PG16_LIVE'),
  workerUserId: nonEmptyStr,
  zeroWorkerFee: z.literal(true),
  activeAssignments: nonNegInt,
  completedShifts: nonNegInt,
  openGrievances: nonNegInt,
  poshAcknowledged: z.boolean(),
  latestPoshPolicyVersion: z.nullable(z.string()),
  latestPoshAckAt: z.nullable(z.string()),
});
export type WorkerPassport = z.infer<typeof workerPassportSchema>;

export const payoutStatusMirrorSchema = z.object({
  source: z.literal('PG16_LIVE'),
  mode: z.literal('STATUS_MIRROR_NO_WALLET'),
  bookingStatuses: z.array(
    z.object({
      bookingId: nonEmptyStr,
      bookingStatus: nonEmptyStr,
      payoutReadinessStatus: nonEmptyStr,
      createdAt: nonEmptyStr,
    })
  ),
  outboxStatuses: z.array(
    z.object({
      id: nonEmptyStr,
      status: nonEmptyStr,
      channel: nonEmptyStr,
      createdAt: nonEmptyStr,
      settledAt: z.nullable(z.string()),
    })
  ),
});
export type PayoutStatusMirror = z.infer<typeof payoutStatusMirrorSchema>;

export const grievanceRecordSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  workerUserId: nonEmptyStr,
  category: z.enum(['PAY_DELAY', 'SAFETY', 'MISCONDUCT', 'SHIFT_DISPUTE', 'OTHER']),
  severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']),
  status: z.enum(['OPEN', 'TRIAGED', 'RESOLVED', 'CLOSED']),
  summary: nonEmptyStr,
  slaDueAt: nonEmptyStr,
  rowVersion: z.number().check(z.int(), z.minimum(1)),
  createdAt: nonEmptyStr,
  updatedAt: nonEmptyStr,
});
export type GrievanceRecord = z.infer<typeof grievanceRecordSchema>;

export const incidentRecordSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  bookingId: z.nullable(z.string()),
  reporterUserId: nonEmptyStr,
  refMasked: z.string().check(z.refine((v) => MASKED_INCIDENT_REF_REGEX.test(v))),
  category: z.enum(['INJURY', 'PROPERTY', 'HARASSMENT', 'NO_SHOW_SAFETY', 'OTHER']),
  status: z.enum(['OPEN', 'UNDER_REVIEW', 'CLOSED']),
  summary: nonEmptyStr,
  idempotencyKey: nonEmptyStr,
  createdAt: nonEmptyStr,
  updatedAt: nonEmptyStr,
});
export type IncidentRecord = z.infer<typeof incidentRecordSchema>;

export const sosRecordSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  workerUserId: nonEmptyStr,
  bookingId: z.nullable(z.string()),
  coarseZone: nonEmptyStr,
  status: z.enum(['TRIGGERED', 'BROADCAST']),
  idempotencyKey: nonEmptyStr,
  createdAt: nonEmptyStr,
});
export type SosRecord = z.infer<typeof sosRecordSchema>;

export const poshAckRecordSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  workerUserId: nonEmptyStr,
  policyVersion: nonEmptyStr,
  ackSha256: z.string().check(z.refine((v) => SHA256_LOWER_HEX_REGEX.test(v))),
  locale: z.enum(['en', 'te', 'hi']),
  createdAt: nonEmptyStr,
});
export type PoshAckRecord = z.infer<typeof poshAckRecordSchema>;

export const grievancePageSchema = makeKeysetPageSchema(grievanceRecordSchema);
export const incidentPageSchema = makeKeysetPageSchema(incidentRecordSchema);
export const sosPageSchema = makeKeysetPageSchema(sosRecordSchema);
export const poshAckPageSchema = makeKeysetPageSchema(poshAckRecordSchema);

export async function sha256HexClient(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function fetchWorkerPassport(authToken: string, fetchImpl?: typeof fetch): Promise<PilotOpsResult<WorkerPassport>> {
  return pilotOpsFetch('/api/v1/trust/passport', workerPassportSchema, { authToken, fetchImpl });
}

export function fetchPayoutStatusMirror(authToken: string, fetchImpl?: typeof fetch): Promise<PilotOpsResult<PayoutStatusMirror>> {
  return pilotOpsFetch('/api/v1/trust/payout-status', payoutStatusMirrorSchema, { authToken, fetchImpl });
}

export function fetchGrievances(
  authToken: string,
  params: KeysetQueryParams = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<KeysetPage<GrievanceRecord>>> {
  return pilotOpsFetch(`/api/v1/trust/grievances${buildKeysetQueryString(params)}`, grievancePageSchema, {
    authToken,
    fetchImpl,
  });
}

export function createGrievance(
  authToken: string,
  payload: { category: GrievanceRecord['category']; severity: GrievanceRecord['severity']; summary: string },
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<GrievanceRecord>> {
  return pilotOpsFetch('/api/v1/trust/grievances', grievanceRecordSchema, {
    method: 'POST',
    authToken,
    body: payload,
    fetchImpl,
  });
}

export function fetchIncidents(
  authToken: string,
  params: KeysetQueryParams = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<KeysetPage<IncidentRecord>>> {
  return pilotOpsFetch(`/api/v1/trust/incidents${buildKeysetQueryString(params)}`, incidentPageSchema, {
    authToken,
    fetchImpl,
  });
}

export function fetchSosEvents(
  authToken: string,
  params: KeysetQueryParams = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<KeysetPage<SosRecord>>> {
  return pilotOpsFetch(`/api/v1/trust/sos${buildKeysetQueryString(params)}`, sosPageSchema, {
    authToken,
    fetchImpl,
  });
}

export function triggerSosEvent(
  authToken: string,
  payload: { coarseZone: string; bookingId?: string | null; idempotencyKey: string },
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<SosRecord>> {
  return pilotOpsFetch('/api/v1/trust/sos', sosRecordSchema, {
    method: 'POST',
    authToken,
    body: payload,
    fetchImpl,
  });
}

export function fetchPoshAcks(
  authToken: string,
  params: KeysetQueryParams = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<KeysetPage<PoshAckRecord>>> {
  return pilotOpsFetch(`/api/v1/trust/posh-ack${buildKeysetQueryString(params)}`, poshAckPageSchema, {
    authToken,
    fetchImpl,
  });
}

export function submitPoshAck(
  authToken: string,
  payload: { policyVersion: string; ackSha256: string; locale: 'en' | 'te' | 'hi' },
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<PoshAckRecord>> {
  return pilotOpsFetch('/api/v1/trust/posh-ack', poshAckRecordSchema, {
    method: 'POST',
    authToken,
    body: payload,
    fetchImpl,
  });
}
