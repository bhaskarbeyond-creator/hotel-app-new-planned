/**
 * AtithiOps V14.69 — Pure browser client for Wave R Shell & Auth Operations API
 * (`/api/wave-r/*`: shell context, scrubbed error reports, health gate, offline queue policy,
 * masked OTP request/verify, tenant/role context switcher, and draft-safe session status).
 *
 * Zero Node / DB / server imports. All 2xx payloads fail closed through `zod/mini`.
 * Zero auth tokens or raw OTP values ever persisted in browser storage.
 */

import * as z from 'zod/mini';
import { pilotOpsFetch, type PilotOpsResult } from './pilotOpsClient';
import { buildKeysetQueryString, type KeysetQueryParams } from './waveCClient';

export const SHELL_AUTH_LIVE_BADGE = 'LIVE PG16';
export const SHELL_AUTH_OFFLINE_BADGE = 'PREVIEW / OFFLINE — sign in for live PG16';

const nonEmptyStr = z.string().check(z.minLength(1));
const nonNegInt = z.number().check(z.int(), z.minimum(0));

export const otpChannelSchema = z.enum(['PHONE', 'EMAIL']);
export type OtpChannel = z.infer<typeof otpChannelSchema>;

export const contextRoleCodeSchema = z.enum(['ADMIN', 'BUYER', 'AGENCY', 'WORKER', 'OPERATOR']);
export type ContextRoleCode = z.infer<typeof contextRoleCodeSchema>;

export const shellContextSchema = z.object({
  source: z.literal('PG16_LIVE'),
  tenantId: nonEmptyStr,
  userId: nonEmptyStr,
  role: nonEmptyStr,
  displayLabel: nonEmptyStr,
  unreadNotificationCount: nonNegInt,
  maintenanceMode: z.boolean(),
  serverTimeUtc: nonEmptyStr,
  serverTimeIst: nonEmptyStr,
});
export type ShellContext = z.infer<typeof shellContextSchema>;

export const clientErrorItemSchema = z.object({
  id: nonEmptyStr,
  errorRef: nonEmptyStr,
  routeKey: nonEmptyStr,
  errorCode: nonEmptyStr,
  scrubbedMessage: nonEmptyStr,
  userAgentFamily: nonEmptyStr,
  createdAt: nonEmptyStr,
});
export type ClientErrorItem = z.infer<typeof clientErrorItemSchema>;

export const clientErrorListSchema = z.object({
  source: z.literal('PG16_LIVE'),
  items: z.array(clientErrorItemSchema),
  nextCursor: z.nullable(z.string()),
});
export type ClientErrorList = z.infer<typeof clientErrorListSchema>;

export const createClientErrorResponseSchema = z.object({
  errorRef: nonEmptyStr,
  routeKey: nonEmptyStr,
  errorCode: nonEmptyStr,
  scrubbedMessage: nonEmptyStr,
  userAgentFamily: nonEmptyStr,
  createdAt: nonEmptyStr,
});
export type CreateClientErrorResponse = z.infer<typeof createClientErrorResponseSchema>;

export const healthGateSchema = z.object({
  status: z.enum(['READY', 'DEGRADED']),
  dbOk: z.boolean(),
  maintenanceMode: z.boolean(),
  schemaReady: z.boolean(),
  checkedAtUtc: nonEmptyStr,
  checkedAtIst: nonEmptyStr,
});
export type HealthGatePayload = z.infer<typeof healthGateSchema>;

export const offlineQueueStatusSchema = z.object({
  allowlist: z.array(z.literal('CLOCK_QR')),
  maxQueueItems: nonNegInt,
  maxTokenTtlMinutes: nonNegInt,
  maxRetryAttempts: nonNegInt,
  syncWindowSec: nonNegInt,
  storageBackend: z.literal('INDEXED_DB_OWNER_SCOPED'),
  authTokensPersisted: z.literal(false),
  workerFeePaise: z.literal(0),
  serverTimeUtc: nonEmptyStr,
});
export type OfflineQueueStatus = z.infer<typeof offlineQueueStatusSchema>;

export const otpRequestResponseSchema = z.object({
  challengeId: nonEmptyStr,
  channel: otpChannelSchema,
  maskedDestination: nonEmptyStr,
  cooldownUntil: nonEmptyStr,
  expiresAt: nonEmptyStr,
  sandboxMode: z.literal(true),
});
export type OtpRequestResponse = z.infer<typeof otpRequestResponseSchema>;

export const otpVerifyResponseSchema = z.object({
  challengeId: nonEmptyStr,
  status: z.literal('VERIFIED'),
  maskedDestination: nonEmptyStr,
  verifiedAt: nonEmptyStr,
  sandboxMode: z.literal(true),
});
export type OtpVerifyResponse = z.infer<typeof otpVerifyResponseSchema>;

export const roleContextItemSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  roleCode: contextRoleCodeSchema,
  displayLabel: nonEmptyStr,
  isActive: z.boolean(),
  createdAt: nonEmptyStr,
});
export type RoleContextItem = z.infer<typeof roleContextItemSchema>;

export const roleContextListSchema = z.object({
  source: z.literal('PG16_LIVE'),
  currentTenantId: nonEmptyStr,
  currentRole: nonEmptyStr,
  items: z.array(roleContextItemSchema),
});
export type RoleContextList = z.infer<typeof roleContextListSchema>;

export const switchContextResponseSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  roleCode: contextRoleCodeSchema,
  displayLabel: nonEmptyStr,
  switchedAt: nonEmptyStr,
  tokenPersistedInBrowser: z.literal(false),
});
export type SwitchContextResponse = z.infer<typeof switchContextResponseSchema>;

export const sessionStatusSchema = z.object({
  source: z.literal('PG16_LIVE'),
  hasActiveMeta: z.boolean(),
  sessionMetaId: z.nullable(z.string()),
  roleCode: nonEmptyStr,
  expiresAt: nonEmptyStr,
  secondsRemaining: nonNegInt,
  lastSeenAt: z.nullable(z.string()),
  draftSafeInMemoryOnly: z.literal(true),
});
export type SessionStatusPayload = z.infer<typeof sessionStatusSchema>;

export const reauthPingResponseSchema = z.object({
  acknowledged: z.literal(true),
  sessionMetaId: nonEmptyStr,
  draftSafeInMemoryOnly: z.literal(true),
  expiresAt: nonEmptyStr,
  secondsRemaining: nonNegInt,
  serverTimeUtc: nonEmptyStr,
  serverTimeIst: nonEmptyStr,
});
export type ReauthPingResponse = z.infer<typeof reauthPingResponseSchema>;

export function fetchShellContext(
  authToken?: string | null,
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<ShellContext>> {
  return pilotOpsFetch('/api/wave-r/shell-context', shellContextSchema, {
    authToken,
    fetchImpl,
  });
}

export function fetchClientErrors(
  authToken?: string | null,
  params: KeysetQueryParams = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<ClientErrorList>> {
  const qs = buildKeysetQueryString(params);
  return pilotOpsFetch(`/api/wave-r/client-errors${qs}`, clientErrorListSchema, {
    authToken,
    fetchImpl,
  });
}

export function submitClientError(
  authToken: string | null | undefined,
  input: {
    routeKey: string;
    errorCode: string;
    message: string;
    userAgentFamily?: string;
  },
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<CreateClientErrorResponse>> {
  return pilotOpsFetch('/api/wave-r/client-errors', createClientErrorResponseSchema, {
    method: 'POST',
    authToken,
    body: input,
    fetchImpl,
  });
}

export async function fetchHealthGate(
  authToken?: string | null,
  fetchImpl?: typeof fetch
): Promise<
  | { ok: true; status: number; data: HealthGatePayload }
  | { ok: false; status: number; code: string; error: string; data: HealthGatePayload | null }
> {
  const fn = fetchImpl ?? globalThis.fetch;
  if (typeof fn !== 'function') {
    return { ok: false, status: 0, code: 'FETCH_UNAVAILABLE', error: 'Network unavailable', data: null };
  }
  try {
    const res = await fn('/api/wave-r/health-gate', {
      method: 'GET',
      headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
      cache: 'no-store',
    });
    const parsed = (await res.json()) as {
      ok?: unknown;
      code?: unknown;
      error?: unknown;
      data?: unknown;
    };
    const dataCheck = healthGateSchema.safeParse(parsed?.data);
    if (res.ok && parsed?.ok === true && dataCheck.success) {
      return { ok: true, status: res.status, data: dataCheck.data };
    }
    return {
      ok: false,
      status: res.status,
      code: typeof parsed?.code === 'string' ? parsed.code : `HTTP_${res.status}`,
      error: typeof parsed?.error === 'string' ? parsed.error : 'Service readiness check degraded',
      data: dataCheck.success ? dataCheck.data : null,
    };
  } catch {
    return {
      ok: false,
      status: 0,
      code: 'NETWORK_ERROR',
      error: 'Health gate unreachable',
      data: null,
    };
  }
}

export function fetchOfflineQueueStatus(
  authToken?: string | null,
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<OfflineQueueStatus>> {
  return pilotOpsFetch('/api/wave-r/offline-queue-status', offlineQueueStatusSchema, {
    authToken,
    fetchImpl,
  });
}

export function requestOtpChallenge(
  input: { channel: OtpChannel; destination: string; tenantId?: string },
  authToken?: string | null,
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<OtpRequestResponse>> {
  return pilotOpsFetch('/api/wave-r/auth/otp-request', otpRequestResponseSchema, {
    method: 'POST',
    authToken,
    body: input,
    fetchImpl,
  });
}

export function verifyOtpChallenge(
  input: { challengeId: string; otp: string; tenantId?: string },
  authToken?: string | null,
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<OtpVerifyResponse>> {
  return pilotOpsFetch('/api/wave-r/auth/otp-verify', otpVerifyResponseSchema, {
    method: 'POST',
    authToken,
    body: input,
    fetchImpl,
  });
}

export function fetchRoleContexts(
  authToken?: string | null,
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<RoleContextList>> {
  return pilotOpsFetch('/api/wave-r/auth/contexts', roleContextListSchema, {
    authToken,
    fetchImpl,
  });
}

export function switchRoleContext(
  authToken: string | null | undefined,
  input: { tenantId: string; roleCode: ContextRoleCode },
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<SwitchContextResponse>> {
  return pilotOpsFetch('/api/wave-r/auth/switch-context', switchContextResponseSchema, {
    method: 'POST',
    authToken,
    body: input,
    fetchImpl,
  });
}

export function fetchSessionStatus(
  authToken?: string | null,
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<SessionStatusPayload>> {
  return pilotOpsFetch('/api/wave-r/auth/session-status', sessionStatusSchema, {
    authToken,
    fetchImpl,
  });
}

export function sendReauthPing(
  authToken?: string | null,
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<ReauthPingResponse>> {
  return pilotOpsFetch('/api/wave-r/auth/reauth-ping', reauthPingResponseSchema, {
    method: 'POST',
    authToken,
    body: {},
    fetchImpl,
  });
}
