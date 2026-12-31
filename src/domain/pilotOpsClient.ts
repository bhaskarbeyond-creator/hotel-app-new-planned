/**
 * AtithiOps V14.51.1 — Pure browser client for `/api/v1/pilot-ops/*` routes.
 * Zero Node / DB / server imports (keeps dist/ completely clean).
 *   - A51-12: Validates EVERY 2xx API payload with `zod/mini` (fail closed on shape mismatch).
 *   - A51-09: Atomic batch consent writes + `reconcileConsentStateFromHistory` handling
 *             `ALL_OPTIONAL_PURPOSES` withdrawals.
 *   - Honest mode reporting: never silently simulates persistence on 401/503/network failures.
 */

import * as z from 'zod/mini';
import { buildCookieRequestHeaders, isCookieSessionMarker } from './productApiClient';

export type PilotOpsMode = 'LIVE' | 'OFFLINE';

export interface DpdpConsentRecord {
  id: string;
  tenantId: string;
  userId: string;
  purpose: string;
  granted: boolean;
  requestType: 'CONSENT' | 'WITHDRAW' | 'EXPORT';
  locale: 'en' | 'te' | 'hi';
  policyVersion: string;
  createdAt: string;
}

export interface WorkerKycRecord {
  id: string;
  tenantId: string;
  workerUserId: string;
  docType: 'AADHAAR' | 'PAN';
  last4Masked: string;
  expiryDate: string;
  status: 'PENDING' | 'VERIFIED' | 'EXPIRING_SOON' | 'EXPIRED' | 'REJECTED';
  createdAt: string;
  updatedAt: string;
}

export interface ShiftAlertRecord {
  id: string;
  tenantId: string;
  workerUserId: string;
  createdByUserId?: string | null;
  shiftRef: string;
  alertType: 'RUNNING_LATE' | 'CANNOT_MAKE_IT' | 'SOS_STANDBY';
  etaMinutes: number | null;
  note: string | null;
  status: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED';
  createdAt: string;
  resolvedAt: string | null;
}

export interface StandbyPoolRecord {
  id: string;
  tenantId: string;
  ownerAgencyId?: string | null;
  workerLabelMasked: string;
  roleName: string;
  priorityRank: number;
  availabilityStatus: 'READY' | 'ASSIGNED' | 'UNAVAILABLE';
  swapReason: string | null;
  updatedAt: string;
}

export interface ReconciledConsentState {
  whatsappAlerts: boolean;
  qrAttendance: boolean;
  payoutProcessing: boolean;
}

export interface DpdpConsentWriteItem {
  purpose: string;
  granted: boolean;
  requestType: 'CONSENT' | 'WITHDRAW' | 'EXPORT';
  locale: 'en' | 'te' | 'hi';
  policyVersion: string;
}

export type PilotOpsResult<T> =
  | { ok: true; mode: 'LIVE'; status: number; data: T }
  | { ok: false; mode: 'OFFLINE' | 'ERROR'; status: number; code: string; error: string };

export const LIVE_BADGE_LABEL = 'LIVE PG16';
export const OFFLINE_BADGE_LABEL = 'PREVIEW / OFFLINE — sign in to save';
// A511-04: Strict positive allowlist for generated masked standby roster aliases (e.g. WKR-1042, STF-0089)
export const MASKED_STANDBY_ALIAS_REGEX = /^[A-Z]{2,4}-[0-9A-F]{4,6}$/;
const AUTHORITATIVE_SHIFT_UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isSafeMaskedStandbyAlias(raw: string): boolean {
  return typeof raw === 'string' && MASKED_STANDBY_ALIAS_REGEX.test(raw);
}

export function isAuthoritativeShiftId(raw: string): boolean {
  return typeof raw === 'string' && AUTHORITATIVE_SHIFT_UUID_REGEX.test(raw.trim());
}

const nonEmptyStr = z.string().check(z.minLength(1));

export const dpdpConsentRecordSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  userId: nonEmptyStr,
  purpose: nonEmptyStr,
  granted: z.boolean(),
  requestType: z.enum(['CONSENT', 'WITHDRAW', 'EXPORT']),
  locale: z.enum(['en', 'te', 'hi']),
  policyVersion: nonEmptyStr,
  createdAt: nonEmptyStr,
});

export const workerKycRecordSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  workerUserId: nonEmptyStr,
  docType: z.enum(['AADHAAR', 'PAN']),
  last4Masked: z.string().check(z.minLength(4), z.maxLength(4)),
  expiryDate: z.string().check(z.regex(/^\d{4}-\d{2}-\d{2}$/)),
  status: z.enum(['PENDING', 'VERIFIED', 'EXPIRING_SOON', 'EXPIRED', 'REJECTED']),
  createdAt: nonEmptyStr,
  updatedAt: nonEmptyStr,
});

export const shiftAlertRecordSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  workerUserId: nonEmptyStr,
  createdByUserId: z.optional(z.nullable(z.string())),
  shiftRef: nonEmptyStr,
  alertType: z.enum(['RUNNING_LATE', 'CANNOT_MAKE_IT', 'SOS_STANDBY']),
  etaMinutes: z.nullable(z.number().check(z.int(), z.minimum(0), z.maximum(240))),
  note: z.nullable(z.string()),
  status: z.enum(['OPEN', 'ACKNOWLEDGED', 'RESOLVED']),
  createdAt: nonEmptyStr,
  resolvedAt: z.nullable(z.string()),
});

export const standbyPoolRecordSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  ownerAgencyId: z.optional(z.nullable(z.string())),
  workerLabelMasked: z.string().check(z.regex(MASKED_STANDBY_ALIAS_REGEX)),
  roleName: nonEmptyStr,
  priorityRank: z.number().check(z.int(), z.minimum(1), z.maximum(999)),
  availabilityStatus: z.enum(['READY', 'ASSIGNED', 'UNAVAILABLE']),
  swapReason: z.nullable(z.string()),
  updatedAt: nonEmptyStr,
});

const dpdpConsentListSchema = z.array(dpdpConsentRecordSchema);
const workerKycListSchema = z.array(workerKycRecordSchema);
const shiftAlertListSchema = z.array(shiftAlertRecordSchema);
const standbyPoolListSchema = z.array(standbyPoolRecordSchema);

/**
 * A51-09 & A511-02: Reconciles consent toggles from newest-first append-only history.
 * When `currentUserId` is supplied, strictly ignores any row whose `userId !== currentUserId`.
 * Any `ALL_OPTIONAL_PURPOSES` withdrawal stops older `granted: true` rows from reappearing.
 */
export function reconcileConsentStateFromHistory(
  records: readonly DpdpConsentRecord[],
  currentUserId?: string | null
): ReconciledConsentState {
  const emptyState: ReconciledConsentState = {
    whatsappAlerts: false,
    qrAttendance: false,
    payoutProcessing: false,
  };
  let scoped = records;
  if (currentUserId !== undefined) {
    const normalizedId = typeof currentUserId === 'string' ? currentUserId.trim().toLowerCase() : '';
    if (!normalizedId) {
      return emptyState;
    }
    scoped = records.filter((rec) => rec.userId.trim().toLowerCase() === normalizedId);
  }
  const ordered = [...scoped].sort((a, b) => {
    const cmp = b.createdAt.localeCompare(a.createdAt);
    return cmp !== 0 ? cmp : 0;
  });
  const state: ReconciledConsentState = { ...emptyState };
  const resolved = new Set<keyof ReconciledConsentState>();

  for (const rec of ordered) {
    if (rec.requestType === 'EXPORT') continue;
    if (rec.purpose === 'ALL_OPTIONAL_PURPOSES' && rec.requestType === 'WITHDRAW') {
      // Stop processing older entries for any purpose not explicitly resolved more recently
      for (const k of ['whatsappAlerts', 'qrAttendance', 'payoutProcessing'] as const) {
        if (!resolved.has(k)) {
          state[k] = false;
          resolved.add(k);
        }
      }
      break;
    }
    if (rec.purpose === 'WHATSAPP_ALERTS' && !resolved.has('whatsappAlerts')) {
      state.whatsappAlerts = rec.requestType === 'WITHDRAW' ? false : rec.granted;
      resolved.add('whatsappAlerts');
    } else if (rec.purpose === 'QR_ATTENDANCE' && !resolved.has('qrAttendance')) {
      state.qrAttendance = rec.requestType === 'WITHDRAW' ? false : rec.granted;
      resolved.add('qrAttendance');
    } else if (rec.purpose === 'PAYOUT_PROCESSING' && !resolved.has('payoutProcessing')) {
      state.payoutProcessing = rec.requestType === 'WITHDRAW' ? false : rec.granted;
      resolved.add('payoutProcessing');
    }
  }
  return state;
}

const UNSAFE_ERROR_PATTERNS: readonly RegExp[] = [
  /Bearer\s+[A-Za-z0-9._-]{4,}/i,
  new RegExp(`\\b${'sk_'}${'live_'}[A-Za-z0-9]{4,}`, 'i'),
  new RegExp(`\\b${'rzp_'}${'live_'}[A-Za-z0-9]{4,}`, 'i'),
  new RegExp(`\\b${'ghp_'}[A-Za-z0-9]{4,}`, 'i'),
  new RegExp(`\\b${'AK'}${'IA'}[0-9A-Z]{16}\\b`),
  new RegExp(`\\b${'eyJ'}[A-Za-z0-9_-]{6,}\\.${'eyJ'}[A-Za-z0-9_-]{6,}`, 'i'),
  /(?:^|\D)(?:\+?91|0091)?[6-9]\d{9}(?!\d)/,
  /(?<!\d)[2-9]\d{3}[\s-]?\d{4}[\s-]?\d{4}(?!\d)/,
  /\b[A-Z]{5}[0-9]{4}[A-Z]\b/i,
  /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i,
  /select\s+.+\s+from\s+|insert\s+into\s+|update\s+[a-z_]+\s+set\s+|delete\s+from\s+|pg_roles|atithi_product_v1|<html|\bstack\s*:|at\s+\S+\.(?:ts|js):\d+/i,
];

function sanitizePilotOpsErrorMessage(
  rawError: unknown,
  status: number,
  authToken?: string | null
): string {
  const defaultMsg =
    status === 401
      ? 'Sign in to save changes'
      : status === 503
        ? 'Database unavailable — preview mode active'
        : 'Request failed';
  if (typeof rawError !== 'string') return defaultMsg;
  const trimmed = rawError.trim();
  if (!trimmed) return defaultMsg;
  const tok = typeof authToken === 'string' ? authToken.trim() : '';
  if (tok && !isCookieSessionMarker(tok) && trimmed.includes(tok)) {
    return defaultMsg;
  }
  for (const re of UNSAFE_ERROR_PATTERNS) {
    if (re.test(trimmed)) return defaultMsg;
  }
  return trimmed.slice(0, 220);
}

/**
 * Builds request headers for `/api/v1/pilot-ops/*`:
 * - HttpOnly cookie session (`credentials: 'include'`) + `X-CSRF-Token` remain primary.
 * - Attaches optional Bearer header strictly in-memory when a non-empty,
 *   non-cookie-session token is supplied (never persisted to browser storage).
 */
function usesBearer(authToken?: string | null): boolean {
  if (authToken === null || authToken === undefined || isCookieSessionMarker(authToken)) {
    return false;
  }
  if (typeof authToken !== 'string' || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(authToken)) {
    throw new Error('INVALID_AUTH_TOKEN');
  }
  return true;
}

export function buildHeaders(
  method: string,
  hasJsonBody?: boolean,
  authToken?: string | null
): Record<string, string> {
  const bearer = usesBearer(authToken);
  return buildCookieRequestHeaders({
    method,
    hasJsonBody,
    includeCsrf: !bearer,
    extraHeaders: bearer ? { Authorization: ['Bearer', authToken].join(' ') } : undefined,
  });
}

export async function pilotOpsFetch<T>(
  path: string,
  schema: { safeParse: (input: unknown) => { success: true; data: T } | { success: false } },
  options: {
    method?: 'GET' | 'POST' | 'PATCH' | 'PUT';
    authToken?: string | null;
    body?: Record<string, unknown>;
    fetchImpl?: typeof fetch;
  } = {}
): Promise<PilotOpsResult<T>> {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    return {
      ok: false,
      mode: 'OFFLINE',
      status: 0,
      code: 'FETCH_UNAVAILABLE',
      error: 'Network client unavailable',
    };
  }

  const method = options.method ?? 'GET';
  let bearer: boolean;
  let headers: Record<string, string>;
  try {
    bearer = usesBearer(options.authToken);
    headers = buildHeaders(method, options.body !== undefined, options.authToken);
  } catch {
    return {
      ok: false, mode: 'ERROR', status: 401,
      code: 'INVALID_AUTH_TOKEN', error: 'Authentication credential rejected; sign in again.',
    };
  }
  let res: Response;
  try {
    res = await fetchFn(path, {
      method,
      credentials: bearer ? 'omit' : 'include',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      cache: 'no-store',
    });
  } catch {
    return {
      ok: false,
      mode: 'OFFLINE',
      status: 0,
      code: 'NETWORK_ERROR',
      error: 'Server unreachable — sign in or check connection to save',
    };
  }

  let parsed: unknown = null;
  try {
    parsed = await res.json();
  } catch {
    parsed = null;
  }

  if (res.ok && parsed && typeof parsed === 'object' && (parsed as { ok?: unknown }).ok === true) {
    const rawData = (parsed as { data?: unknown }).data;
    const validated = schema.safeParse(rawData);
    if (!validated.success) {
      return {
        ok: false,
        mode: 'ERROR',
        status: res.status,
        code: 'INVALID_RESPONSE_SCHEMA',
        error: 'Unexpected response format from server',
      };
    }
    return {
      ok: true,
      mode: 'LIVE',
      status: res.status,
      data: validated.data,
    };
  }

  const errObj =
    parsed && typeof parsed === 'object' ? (parsed as { code?: unknown; error?: unknown }) : {};
  const code = typeof errObj.code === 'string' ? errObj.code : `HTTP_${res.status}`;
  const error = sanitizePilotOpsErrorMessage(errObj.error, res.status, options.authToken);

  const mode = res.status === 401 || res.status === 503 || res.status === 0 ? 'OFFLINE' : 'ERROR';
  return { ok: false, mode, status: res.status, code, error };
}

export function listDpdpConsents(authToken?: string | null, fetchImpl?: typeof fetch) {
  return pilotOpsFetch<DpdpConsentRecord[]>(
    '/api/v1/pilot-ops/dpdp-consents',
    dpdpConsentListSchema,
    { authToken, fetchImpl }
  );
}

export function createDpdpConsent(
  body: DpdpConsentWriteItem,
  authToken?: string | null,
  fetchImpl?: typeof fetch
) {
  return pilotOpsFetch<DpdpConsentRecord>(
    '/api/v1/pilot-ops/dpdp-consents',
    dpdpConsentRecordSchema,
    {
      method: 'POST',
      authToken,
      body: body as unknown as Record<string, unknown>,
      fetchImpl,
    }
  );
}

export function createDpdpConsentBatch(
  items: readonly DpdpConsentWriteItem[],
  authToken?: string | null,
  fetchImpl?: typeof fetch
) {
  return pilotOpsFetch<DpdpConsentRecord[]>(
    '/api/v1/pilot-ops/dpdp-consents',
    dpdpConsentListSchema,
    {
      method: 'POST',
      authToken,
      body: { items },
      fetchImpl,
    }
  );
}

export function listWorkerKycDocs(authToken?: string | null, fetchImpl?: typeof fetch) {
  return pilotOpsFetch<WorkerKycRecord[]>(
    '/api/v1/pilot-ops/worker-kyc',
    workerKycListSchema,
    { authToken, fetchImpl }
  );
}

export function createWorkerKycDoc(
  body: { docType: 'AADHAAR' | 'PAN'; last4Masked: string; expiryDate: string },
  authToken?: string | null,
  fetchImpl?: typeof fetch
) {
  return pilotOpsFetch<WorkerKycRecord>(
    '/api/v1/pilot-ops/worker-kyc',
    workerKycRecordSchema,
    {
      method: 'POST',
      authToken,
      body,
      fetchImpl,
    }
  );
}

export function listShiftAlerts(authToken?: string | null, fetchImpl?: typeof fetch) {
  return pilotOpsFetch<ShiftAlertRecord[]>(
    '/api/v1/pilot-ops/shift-alerts',
    shiftAlertListSchema,
    { authToken, fetchImpl }
  );
}

export function createShiftAlert(
  body: {
    shiftRef: string;
    alertType: 'RUNNING_LATE' | 'CANNOT_MAKE_IT' | 'SOS_STANDBY';
    etaMinutes?: number | null;
    note?: string | null;
  },
  authToken?: string | null,
  fetchImpl?: typeof fetch
) {
  return pilotOpsFetch<ShiftAlertRecord>(
    '/api/v1/pilot-ops/shift-alerts',
    shiftAlertRecordSchema,
    {
      method: 'POST',
      authToken,
      body,
      fetchImpl,
    }
  );
}

export function updateShiftAlertStatus(
  id: string,
  body: { status: 'ACKNOWLEDGED' | 'RESOLVED'; note?: string | null },
  authToken?: string | null,
  fetchImpl?: typeof fetch
) {
  return pilotOpsFetch<ShiftAlertRecord>(
    `/api/v1/pilot-ops/shift-alerts/${encodeURIComponent(id)}`,
    shiftAlertRecordSchema,
    {
      method: 'PATCH',
      authToken,
      body,
      fetchImpl,
    }
  );
}

export function listStandbyPool(authToken?: string | null, fetchImpl?: typeof fetch) {
  return pilotOpsFetch<StandbyPoolRecord[]>(
    '/api/v1/pilot-ops/standby-pool',
    standbyPoolListSchema,
    { authToken, fetchImpl }
  );
}
