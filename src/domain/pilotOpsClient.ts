/**
 * AtithiOps V14.51 — Pure browser client for `/api/v1/pilot-ops/*` routes.
 * Zero Node / DB / server imports (keeps dist/ completely clean).
 * Honest mode reporting: never silently simulates persistence on 401/503/network failures.
 */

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
  workerLabelMasked: string;
  roleName: string;
  priorityRank: number;
  availabilityStatus: 'READY' | 'ASSIGNED' | 'UNAVAILABLE';
  swapReason: string | null;
  updatedAt: string;
}

export type PilotOpsResult<T> =
  | { ok: true; mode: 'LIVE'; status: number; data: T }
  | { ok: false; mode: 'OFFLINE' | 'ERROR'; status: number; code: string; error: string };

export const LIVE_BADGE_LABEL = 'LIVE PG16';
export const OFFLINE_BADGE_LABEL = 'PREVIEW / OFFLINE — sign in to save';

function buildHeaders(authToken?: string | null, hasJsonBody?: boolean): HeadersInit {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (hasJsonBody) {
    headers['Content-Type'] = 'application/json';
  }
  if (authToken && authToken.trim().length > 0) {
    headers.Authorization = `Bearer ${authToken.trim()}`;
  }
  return headers;
}

export async function pilotOpsFetch<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH';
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

  let res: Response;
  try {
    res = await fetchFn(path, {
      method: options.method ?? 'GET',
      headers: buildHeaders(options.authToken, options.body !== undefined),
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
    return {
      ok: true,
      mode: 'LIVE',
      status: res.status,
      data: (parsed as { data: T }).data,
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

export function listDpdpConsents(authToken?: string | null) {
  return pilotOpsFetch<DpdpConsentRecord[]>('/api/v1/pilot-ops/dpdp-consents', { authToken });
}

export function createDpdpConsent(
  body: {
    purpose: string;
    granted: boolean;
    requestType: 'CONSENT' | 'WITHDRAW' | 'EXPORT';
    locale: 'en' | 'te' | 'hi';
    policyVersion: string;
  },
  authToken?: string | null
) {
  return pilotOpsFetch<DpdpConsentRecord>('/api/v1/pilot-ops/dpdp-consents', {
    method: 'POST',
    authToken,
    body,
  });
}

export function listWorkerKycDocs(authToken?: string | null) {
  return pilotOpsFetch<WorkerKycRecord[]>('/api/v1/pilot-ops/worker-kyc', { authToken });
}

export function createWorkerKycDoc(
  body: { docType: 'AADHAAR' | 'PAN'; last4Masked: string; expiryDate: string },
  authToken?: string | null
) {
  return pilotOpsFetch<WorkerKycRecord>('/api/v1/pilot-ops/worker-kyc', {
    method: 'POST',
    authToken,
    body,
  });
}

export function listShiftAlerts(authToken?: string | null) {
  return pilotOpsFetch<ShiftAlertRecord[]>('/api/v1/pilot-ops/shift-alerts', { authToken });
}

export function createShiftAlert(
  body: {
    shiftRef: string;
    alertType: 'RUNNING_LATE' | 'CANNOT_MAKE_IT' | 'SOS_STANDBY';
    etaMinutes?: number | null;
    note?: string | null;
  },
  authToken?: string | null
) {
  return pilotOpsFetch<ShiftAlertRecord>('/api/v1/pilot-ops/shift-alerts', {
    method: 'POST',
    authToken,
    body,
  });
}

export function updateShiftAlertStatus(
  id: string,
  body: { status: 'ACKNOWLEDGED' | 'RESOLVED'; note?: string | null },
  authToken?: string | null
) {
  return pilotOpsFetch<ShiftAlertRecord>(`/api/v1/pilot-ops/shift-alerts/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    authToken,
    body,
  });
}

export function listStandbyPool(authToken?: string | null) {
  return pilotOpsFetch<StandbyPoolRecord[]>('/api/v1/pilot-ops/standby-pool', { authToken });
}
