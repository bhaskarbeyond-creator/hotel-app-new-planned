/**
 * AtithiOps V14.58 — Pure browser client for Wave H Option D Metadata-Driven CRUD Engine
 * (`/api/v1/ops-engine/*`).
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

export const OPS_ENGINE_LIVE_BADGE = 'LIVE PG16';
export const OPS_ENGINE_OFFLINE_BADGE = 'PREVIEW / OFFLINE — sign in for live PG16';

export const OPS_RECORD_STATUSES = ['DRAFT', 'ACTIVE', 'PAUSED', 'ARCHIVED'] as const;
export type OpsRecordStatus = (typeof OPS_RECORD_STATUSES)[number];

export const OPS_RECORD_PRIORITIES = ['LOW', 'NORMAL', 'HIGH'] as const;
export type OpsRecordPriority = (typeof OPS_RECORD_PRIORITIES)[number];

const nonEmptyStr = z.string().check(z.minLength(1));
const posInt = z.number().check(z.int(), z.minimum(1));

export const opsResourceMetaSchema = z.object({
  resourceKey: nonEmptyStr,
  screenId: nonEmptyStr,
  label: nonEmptyStr,
  canWrite: z.boolean(),
  allowedStatuses: z.array(z.enum(OPS_RECORD_STATUSES)),
  defaultOwnerScoped: z.boolean(),
});
export type OpsResourceMeta = z.infer<typeof opsResourceMetaSchema>;

export const opsResourceCatalogSchema = z.object({
  items: z.array(opsResourceMetaSchema),
});
export type OpsResourceCatalog = z.infer<typeof opsResourceCatalogSchema>;

export const opsRecordSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  resourceKey: nonEmptyStr,
  screenId: nonEmptyStr,
  ownerUserId: nonEmptyStr,
  title: nonEmptyStr,
  recordStatus: z.enum(OPS_RECORD_STATUSES),
  priority: z.enum(OPS_RECORD_PRIORITIES),
  payload: z.record(z.string(), z.unknown()),
  rowVersion: posInt,
  createdAt: nonEmptyStr,
  updatedAt: nonEmptyStr,
});
export type OpsRecord = z.infer<typeof opsRecordSchema>;

export const opsRecordPageSchema = makeKeysetPageSchema(opsRecordSchema);

export interface OpsRecordQueryParams extends KeysetQueryParams {
  status?: OpsRecordStatus | '' | null;
  q?: string | null;
}

function buildOpsRecordQueryString(params: OpsRecordQueryParams = {}): string {
  const base = buildKeysetQueryString({
    sort: params.sort,
    dir: params.dir,
    limit: params.limit,
    cursor: params.cursor,
    status: params.status || undefined,
  });
  const q = params.q?.trim();
  if (!q) return base;
  return `${base ? `${base}&` : '?'}q=${encodeURIComponent(q)}`;
}

export function fetchOpsResources(
  authToken: string,
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<OpsResourceCatalog>> {
  return pilotOpsFetch('/api/v1/ops-engine/resources', opsResourceCatalogSchema, {
    authToken,
    fetchImpl,
  });
}

export function fetchOpsRecords(
  authToken: string,
  resourceKey: string,
  params: OpsRecordQueryParams = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<KeysetPage<OpsRecord>>> {
  return pilotOpsFetch(
    `/api/v1/ops-engine/${encodeURIComponent(resourceKey)}${buildOpsRecordQueryString(params)}`,
    opsRecordPageSchema,
    { authToken, fetchImpl }
  );
}

export function createOpsRecord(
  authToken: string,
  resourceKey: string,
  payload: {
    title: string;
    recordStatus?: OpsRecordStatus;
    priority?: OpsRecordPriority;
    payload?: Record<string, unknown>;
  },
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<OpsRecord>> {
  return pilotOpsFetch(
    `/api/v1/ops-engine/${encodeURIComponent(resourceKey)}`,
    opsRecordSchema,
    {
      method: 'POST',
      authToken,
      body: payload,
      fetchImpl,
    }
  );
}

export function patchOpsRecord(
  authToken: string,
  resourceKey: string,
  id: string,
  payload: {
    rowVersion: number;
    title?: string;
    recordStatus?: OpsRecordStatus;
    priority?: OpsRecordPriority;
    payload?: Record<string, unknown>;
  },
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<OpsRecord>> {
  return pilotOpsFetch(
    `/api/v1/ops-engine/${encodeURIComponent(resourceKey)}/${encodeURIComponent(id)}`,
    opsRecordSchema,
    {
      method: 'PATCH',
      authToken,
      body: payload,
      fetchImpl,
    }
  );
}
