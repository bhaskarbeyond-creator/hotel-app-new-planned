/**
 * AtithiOps V14.56 — Pure browser client for Wave F Governance, DPDP Export/Erasure,
 * Notification Templates & Outbox, Multi-City Launch Config & Maker-Checker Approvals
 * (`/api/v1/governance/*`).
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

export const GOVERNANCE_LIVE_BADGE = 'LIVE PG16';
export const GOVERNANCE_OFFLINE_BADGE = 'PREVIEW / OFFLINE — sign in for live PG16';

export const DPDP_REQUEST_KINDS = ['EXPORT', 'ERASURE'] as const;
export type DpdpRequestKind = (typeof DPDP_REQUEST_KINDS)[number];

export const DPDP_REQUEST_STATUSES = [
  'REQUESTED',
  'VERIFIED',
  'BLOCKED_LEGAL_HOLD',
  'BLOCKED_RETENTION',
  'COMPLETED',
  'REJECTED',
] as const;
export type DpdpRequestStatus = (typeof DPDP_REQUEST_STATUSES)[number];

export const SUPPORTED_LOCALES = ['en', 'te', 'hi'] as const;
export type GovernanceLocale = (typeof SUPPORTED_LOCALES)[number];

export const OUTBOX_STATUSES = ['PENDING', 'CLAIMED', 'SENT', 'FAILED', 'CANCELLED'] as const;
export type OutboxStatus = (typeof OUTBOX_STATUSES)[number];

export const PILOT_TIERS = ['DARK', 'PILOT_ONLY', 'GENERAL'] as const;
export type PilotTier = (typeof PILOT_TIERS)[number];

export const POLICY_DECISIONS = ['APPROVED', 'REJECTED'] as const;
export type PolicyDecision = (typeof POLICY_DECISIONS)[number];

const nonEmptyStr = z.string().check(z.minLength(1));
const nonNegInt = z.number().check(z.int(), z.minimum(0));
const posInt = z.number().check(z.int(), z.minimum(1));
const isoDateStr = z.string().check(z.regex(/^\d{4}-\d{2}-\d{2}$/));
const sha256HexStr = z.string().check(z.regex(/^[0-9a-f]{64}$/));
const keyPatternStr = z.string().check(z.regex(/^[a-z0-9_.-]{3,64}$/));
const cityCodeStr = z.string().check(z.regex(/^[A-Z]{2,8}$/));

export const dpdpRequestSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  requesterUserId: nonEmptyStr,
  requestKind: z.enum(DPDP_REQUEST_KINDS),
  status: z.enum(DPDP_REQUEST_STATUSES),
  legalHold: z.boolean(),
  statutoryRetentionUntil: z.nullable(isoDateStr),
  reasonNote: nonEmptyStr,
  rowVersion: posInt,
  createdAt: nonEmptyStr,
  updatedAt: nonEmptyStr,
});
export type DpdpRequestRecord = z.infer<typeof dpdpRequestSchema>;

export const notificationTemplateSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  templateKey: keyPatternStr,
  purpose: nonEmptyStr,
  locale: z.enum(SUPPORTED_LOCALES),
  bodyTemplate: nonEmptyStr,
  approved: z.boolean(),
  createdAt: nonEmptyStr,
  updatedAt: nonEmptyStr,
});
export type NotificationTemplateRecord = z.infer<typeof notificationTemplateSchema>;

export const notificationOutboxSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  recipientUserId: nonEmptyStr,
  templateKey: keyPatternStr,
  purpose: nonEmptyStr,
  locale: z.enum(SUPPORTED_LOCALES),
  idempotencyKey: nonEmptyStr,
  status: z.enum(OUTBOX_STATUSES),
  attempts: nonNegInt,
  maxAttempts: posInt,
  leaseUntil: z.nullable(nonEmptyStr),
  claimedBy: z.nullable(nonEmptyStr),
  createdAt: nonEmptyStr,
  updatedAt: nonEmptyStr,
});
export type NotificationOutboxRecord = z.infer<typeof notificationOutboxSchema>;

export const notificationOutboxMutationSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  recipientUserId: nonEmptyStr,
  templateKey: keyPatternStr,
  purpose: nonEmptyStr,
  locale: z.enum(SUPPORTED_LOCALES),
  idempotencyKey: nonEmptyStr,
  status: z.enum(OUTBOX_STATUSES),
  attempts: nonNegInt,
  maxAttempts: posInt,
  leaseUntil: z.nullable(nonEmptyStr),
  claimedBy: z.nullable(nonEmptyStr),
  createdAt: nonEmptyStr,
  updatedAt: nonEmptyStr,
  replayed: z.boolean(),
});
export type NotificationOutboxMutationRecord = z.infer<typeof notificationOutboxMutationSchema>;

export const outboxClaimResponseSchema = z.object({
  items: z.array(notificationOutboxSchema),
});
export type OutboxClaimResponse = z.infer<typeof outboxClaimResponseSchema>;

export const cityLaunchConfigSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  cityCode: cityCodeStr,
  cityName: nonEmptyStr,
  launchEnabled: z.boolean(),
  pilotTier: z.enum(PILOT_TIERS),
  updatedByUserId: nonEmptyStr,
  updatedAt: nonEmptyStr,
});
export type CityLaunchConfigRecord = z.infer<typeof cityLaunchConfigSchema>;

export const policyApprovalSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  policyKey: keyPatternStr,
  version: posInt,
  policySha256: sha256HexStr,
  makerUserId: nonEmptyStr,
  checkerUserId: nonEmptyStr,
  decision: z.enum(POLICY_DECISIONS),
  effectiveDate: isoDateStr,
  createdAt: nonEmptyStr,
});
export type PolicyApprovalRecord = z.infer<typeof policyApprovalSchema>;

export const dpdpRequestPageSchema = makeKeysetPageSchema(dpdpRequestSchema);
export const notificationTemplatePageSchema = makeKeysetPageSchema(notificationTemplateSchema);
export const notificationOutboxPageSchema = makeKeysetPageSchema(notificationOutboxSchema);
export const deadLetterOutboxPageSchema = z.object({
  items: z.array(notificationOutboxSchema),
  nextCursor: z.nullable(z.string()),
  failedCount: nonNegInt,
});
export type DeadLetterOutboxPage = z.infer<typeof deadLetterOutboxPageSchema>;
export const cityLaunchConfigPageSchema = makeKeysetPageSchema(cityLaunchConfigSchema);
export const policyApprovalPageSchema = makeKeysetPageSchema(policyApprovalSchema);

export function fetchDpdpRequests(
  authToken: string,
  params: KeysetQueryParams = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<KeysetPage<DpdpRequestRecord>>> {
  return pilotOpsFetch(
    `/api/v1/governance/dpdp-requests${buildKeysetQueryString(params)}`,
    dpdpRequestPageSchema,
    { authToken, fetchImpl }
  );
}

export function createDpdpRequest(
  authToken: string,
  payload: {
    requestKind: DpdpRequestKind;
    reasonNote: string;
    legalHold?: boolean;
    statutoryRetentionUntil?: string | null;
  },
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<DpdpRequestRecord>> {
  return pilotOpsFetch('/api/v1/governance/dpdp-requests', dpdpRequestSchema, {
    method: 'POST',
    authToken,
    body: payload,
    fetchImpl,
  });
}

export function patchDpdpRequest(
  authToken: string,
  id: string,
  payload: {
    rowVersion: number;
    status: DpdpRequestStatus;
    legalHold?: boolean;
    statutoryRetentionUntil?: string | null;
    summary: string;
  },
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<DpdpRequestRecord>> {
  return pilotOpsFetch(
    `/api/v1/governance/dpdp-requests/${encodeURIComponent(id)}`,
    dpdpRequestSchema,
    {
      method: 'PATCH',
      authToken,
      body: payload,
      fetchImpl,
    }
  );
}

export function fetchNotificationTemplates(
  authToken: string,
  params: KeysetQueryParams & { approvedOnly?: boolean } = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<KeysetPage<NotificationTemplateRecord>>> {
  const base = buildKeysetQueryString(params);
  const suffix = params.approvedOnly
    ? `${base ? `${base}&` : '?'}approvedOnly=true`
    : base;
  return pilotOpsFetch(
    `/api/v1/governance/templates${suffix}`,
    notificationTemplatePageSchema,
    { authToken, fetchImpl }
  );
}

export function upsertNotificationTemplate(
  authToken: string,
  payload: {
    templateKey: string;
    purpose: string;
    locale: GovernanceLocale;
    bodyTemplate: string;
    approved?: boolean;
  },
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<NotificationTemplateRecord>> {
  return pilotOpsFetch('/api/v1/governance/templates', notificationTemplateSchema, {
    method: 'POST',
    authToken,
    body: payload,
    fetchImpl,
  });
}

export function fetchNotificationOutbox(
  authToken: string,
  params: KeysetQueryParams = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<KeysetPage<NotificationOutboxRecord>>> {
  return pilotOpsFetch(
    `/api/v1/governance/outbox${buildKeysetQueryString(params)}`,
    notificationOutboxPageSchema,
    { authToken, fetchImpl }
  );
}

export function fetchDeadLetterOutbox(
  authToken: string,
  params: KeysetQueryParams = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<DeadLetterOutboxPage>> {
  return pilotOpsFetch(
    `/api/v1/governance/outbox/dead-letter${buildKeysetQueryString(params)}`,
    deadLetterOutboxPageSchema,
    { authToken, fetchImpl }
  );
}

export function enqueueNotificationOutbox(
  authToken: string,
  payload: {
    recipientUserId: string;
    templateKey: string;
    purpose: string;
    locale: GovernanceLocale;
    idempotencyKey: string;
    maxAttempts?: number;
  },
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<NotificationOutboxMutationRecord>> {
  return pilotOpsFetch('/api/v1/governance/outbox', notificationOutboxMutationSchema, {
    method: 'POST',
    authToken,
    body: payload,
    fetchImpl,
  });
}

export function claimNotificationOutbox(
  authToken: string,
  payload: {
    workerId: string;
    limit?: number;
  },
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<OutboxClaimResponse>> {
  return pilotOpsFetch('/api/v1/governance/outbox/claim', outboxClaimResponseSchema, {
    method: 'POST',
    authToken,
    body: payload,
    fetchImpl,
  });
}

export function fetchCityLaunchConfigs(
  authToken: string,
  params: KeysetQueryParams = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<KeysetPage<CityLaunchConfigRecord>>> {
  return pilotOpsFetch(
    `/api/v1/governance/cities${buildKeysetQueryString(params)}`,
    cityLaunchConfigPageSchema,
    { authToken, fetchImpl }
  );
}

export function upsertCityLaunchConfig(
  authToken: string,
  payload: {
    cityCode: string;
    cityName: string;
    launchEnabled?: boolean;
    pilotTier?: PilotTier;
  },
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<CityLaunchConfigRecord>> {
  return pilotOpsFetch('/api/v1/governance/cities', cityLaunchConfigSchema, {
    method: 'POST',
    authToken,
    body: payload,
    fetchImpl,
  });
}

export function fetchPolicyApprovals(
  authToken: string,
  params: KeysetQueryParams = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<KeysetPage<PolicyApprovalRecord>>> {
  return pilotOpsFetch(
    `/api/v1/governance/policy-approvals${buildKeysetQueryString(params)}`,
    policyApprovalPageSchema,
    { authToken, fetchImpl }
  );
}

export function createPolicyApproval(
  authToken: string,
  payload: {
    policyKey: string;
    version: number;
    policySha256: string;
    makerUserId: string;
    decision: PolicyDecision;
    effectiveDate: string;
  },
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<PolicyApprovalRecord>> {
  return pilotOpsFetch('/api/v1/governance/policy-approvals', policyApprovalSchema, {
    method: 'POST',
    authToken,
    body: payload,
    fetchImpl,
  });
}
