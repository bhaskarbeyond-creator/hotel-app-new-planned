/**
 * AtithiOps V14.51.1 — Pure browser client for `/api/v1/pilot-ops/*` routes.
 * Zero Node / DB / server imports (keeps dist/ completely clean).
 *   - A51-12: Validates EVERY 2xx API payload with `zod/mini` (fail closed on shape mismatch).
 *   - A51-09: Atomic batch consent writes + `reconcileConsentStateFromHistory` handling
 *             `ALL_OPTIONAL_PURPOSES` withdrawals.
 *   - Honest mode reporting: never silently simulates persistence on 401/503/network failures.
 */

import * as z from 'zod/mini';
import { buildCookieRequestHeaders, COOKIE_SESSION_MARKER } from './productApiClient';

export type PilotOpsMode = 'LIVE' | 'OFFLINE';

/**
 * PACK-W136 (P1): Bearer and HttpOnly-cookie authentication are MUTUALLY EXCLUSIVE per request.
 *   - `authToken` null / undefined / COOKIE_SESSION_MARKER  → cookie mode: credentials 'include' + X-CSRF-Token on mutations.
 *   - `authToken` = explicit Bearer token                    → bearer mode: credentials 'omit' + Authorization header, NO cookie
 *                                                             or CSRF header is ever sent.
 *   - `authToken` malformed (empty, whitespace, embedded spaces, illegal charset) → fail closed with
 *                                                             PILOT_OPS_AUTH_ERROR_CODE. Never falls back to cookie or anonymous.
 */
export const PILOT_OPS_AUTH_ERROR_CODE = 'INVALID_BEARER_TOKEN' as const;
// RFC 6750 b64token-style charset. Any whitespace, quote, comma, or control character is rejected.
const BEARER_TOKEN_PATTERN = /^[A-Za-z0-9._~+/-]+=*$/;

export type PilotOpsAuthResolution =
  | { ok: true; mode: 'COOKIE'; credentials: 'include' }
  | { ok: true; mode: 'BEARER'; credentials: 'omit'; bearerToken: string }
  | { ok: false; code: typeof PILOT_OPS_AUTH_ERROR_CODE; error: string };

export function resolvePilotOpsAuth(authToken?: string | null): PilotOpsAuthResolution {
  if (authToken === undefined || authToken === null || authToken === COOKIE_SESSION_MARKER) {
    return { ok: true, mode: 'COOKIE', credentials: 'include' };
  }
  if (typeof authToken !== 'string' || !BEARER_TOKEN_PATTERN.test(authToken)) {
    return {
      ok: false,
      code: PILOT_OPS_AUTH_ERROR_CODE,
      error: 'Malformed bearer token rejected; request not sent',
    };
  }
  return { ok: true, mode: 'BEARER', credentials: 'omit', bearerToken: authToken };
}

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

function buildHeaders(
  method: string,
  hasJsonBody?: boolean
): HeadersInit {
  return buildCookieRequestHeaders({
    method,
    hasJsonBody,
  });
}

// Bearer mode: deliberately NO X-CSRF-Token and NO cookie. Mutually exclusive with cookie mode.
function buildBearerHeaders(bearerToken: string, hasJsonBody?: boolean): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    Authorization: `Bearer ${bearerToken}`,
  };
  if (hasJsonBody) {
    headers['Content-Type'] = 'application/json';
  }
  return headers;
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
  // Fail closed before any network I/O when an explicit Bearer token is malformed.
  const auth = resolvePilotOpsAuth(options.authToken);
  if (!auth.ok) {
    return { ok: false, mode: 'ERROR', status: 0, code: auth.code, error: auth.error };
  }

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
  const hasJsonBody = options.body !== undefined;
  let res: Response;
  try {
    res = await fetchFn(path, {
      method,
      credentials: auth.credentials,
      headers:
        auth.mode === 'BEARER'
          ? buildBearerHeaders(auth.bearerToken, hasJsonBody)
          : buildHeaders(method, hasJsonBody),
      body: hasJsonBody ? JSON.stringify(options.body) : undefined,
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
  const error =
    typeof errObj.error === 'string'
      ? errObj.error
      : res.status === 401
        ? 'Sign in to save changes'
        : res.status === 503
          ? 'Database unavailable — preview mode active'
          : 'Request failed';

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
