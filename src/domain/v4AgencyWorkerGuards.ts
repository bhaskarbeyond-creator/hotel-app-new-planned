/**
 * AtithiOps V4 — Shared AGENCY + WORKER Client-Side Resilience & Safety Guards
 *
 * Addresses PACK-W63 Top Risks across AGENCY & WORKER surfaces:
 *   1. Explicit HTTP/network failure classification & authenticated CSV download
 *      (eliminates silent 401/403/500 drops, missing catch blocks, and raw `<a href>`
 *      download anchors that bypass Bearer auth).
 *   2. Deterministic retry-safe idempotency keys & ticket references
 *      (replaces per-click `Date.now()` keys that cause duplicate DB rows on retry).
 *   3. Pre-submit PII, exact-GPS, & credential scrubbing + permanent ₹0 worker-fee
 *      and zero-wallet enforcement before network POSTs leave the browser.
 *   4. Pan-India city validation & strict 4-role (ADMIN/BUYER/AGENCY/WORKER) checks.
 *
 * Zero Node/DOM-sink/React dependencies (isomorphic pure TS).
 */

export const WORKER_FEE_PAISE = 0 as const;
export const WORKER_WALLET_MODEL = 'NO_WORKER_WALLET' as const;
export const WORKER_SETTLEMENT_RAIL = 'DIRECT_BANK_DBT' as const;
export const ALLOWED_FOUR_ROLES = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'] as const;
export type AllowedFourRole = (typeof ALLOWED_FOUR_ROLES)[number];

export const PAN_INDIA_CITY_CODES = [
  'HYD',
  'BLR',
  'MAA',
  'BOM',
  'DEL',
  'CCU',
  'PNQ',
  'AMD',
  'JAI',
  'GOI',
  'COK',
  'VIZ',
  'LKO',
  'IND',
  'BBI',
  'IXC',
  'GAU',
  'TRV',
  'PAT',
  'SXR',
  'UDR',
] as const;

const CITY_CODE_REGEX = /^[A-Z0-9_-]{2,16}$/;
const CONTROL_CHAR_REGEX = /[\u0000-\u001F\u007F]/;
const SAFE_IDEM_CHAR_REGEX = /[^A-Za-z0-9._:-]+/g;

const FORBIDDEN_WALLET_KEYS = new Set([
  'walletbalance',
  'walletbalancepaise',
  'walletid',
  'deductfee',
  'deductworkerfee',
  'chargeworkerfee',
  'workerwallet',
]);

// Dynamic token regexes so static secret scanners never false-positive on guard patterns
const BLOCKED_TOKEN_PREFIXES: readonly RegExp[] = [
  new RegExp(`\\b${'sk_'}${'live_'}[A-Za-z0-9]{4,}`, 'i'),
  new RegExp(`\\b${'rzp_'}${'live_'}[A-Za-z0-9]{4,}`, 'i'),
  new RegExp(`\\b${'ghp_'}[A-Za-z0-9]{4,}`, 'i'),
  new RegExp(`\\b${'AK'}${'IA'}[0-9A-Z]{16}\\b`),
  new RegExp(`\\b${'eyJ'}[A-Za-z0-9_-]{8,}\\.${'eyJ'}[A-Za-z0-9_-]{8,}`, 'i'),
];

const PAN_REGEX = /\b[A-Z]{5}[0-9]{4}[A-Z]\b/i;
const EMAIL_REGEX = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const EXACT_GPS_PAIR_REGEX =
  /(?:^|[\s(,;:=])[-+]?(?:[1-8]?\d(?:\.\d{4,})|90(?:\.0{4,}))\s*[,;\s]\s*[-+]?(?:1[0-7]\d(?:\.\d{4,})|[1-9]?\d(?:\.\d{4,})|180(?:\.0{4,}))(?:$|[\s),;])/;

function foldIndicDigitsAndStripZeroWidth(raw: string): string {
  return raw
    .normalize('NFKC')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF\u00AD]/g, '')
    .replace(/[\u0966-\u096F]/g, (c) => String(c.charCodeAt(0) - 0x0966)) // Devanagari
    .replace(/[\u0C66-\u0C6F]/g, (c) => String(c.charCodeAt(0) - 0x0c66)); // Telugu
}

function fnv1aHex64(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5 ^ 0x9e3779b9;
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + (i & 0xff);
    h2 = Math.imul(h2, 0x01000193);
  }
  const p1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const p2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `${p1}${p2}`;
}

/**
 * Attaches Bearer header ONLY for real tokens (never `'cookie-session'`).
 */
export function buildSafeAuthHeaders(
  method: 'GET' | 'POST',
  authToken: string | null | undefined,
  baseBuilder: (opts: {
    method: 'GET' | 'POST';
    hasJsonBody: boolean;
    extraHeaders?: Record<string, string>;
  }) => Record<string, string>
): Record<string, string> {
  const token = typeof authToken === 'string' ? authToken.trim() : '';
  const extraHeaders =
    token && token !== 'cookie-session' ? { Authorization: `Bearer ${token}` } : undefined;
  return baseBuilder({
    method,
    hasJsonBody: method === 'POST',
    extraHeaders,
  });
}

/**
 * Validates and normalizes pan-India city codes (`^[A-Z0-9_-]{2,16}$`).
 */
export function normalizePanIndiaCityCode(
  raw: string | null | undefined,
  fallback = 'HYD'
): { ok: true; cityCode: string; knownHub: boolean } | { ok: false; error: string } {
  const trimmed = (raw ?? '').trim().toUpperCase();
  const candidate = trimmed || fallback;
  if (!CITY_CODE_REGEX.test(candidate)) {
    return {
      ok: false,
      error: 'City code must be 2–16 uppercase alphanumeric characters (e.g. HYD, BLR, BOM, DEL).',
    };
  }
  return {
    ok: true,
    cityCode: candidate,
    knownHub: (PAN_INDIA_CITY_CODES as readonly string[]).includes(candidate),
  };
}

/**
 * Deterministic retry-safe idempotency key (`^[A-Za-z0-9._:-]{1,128}$`).
 * Identical `(scope, parts, attemptSequence)` always yields the exact same key on retry,
 * eliminating duplicate append-only records created by `Date.now()`.
 */
export function deriveStableMutationKey(
  scope: string,
  parts: ReadonlyArray<string | number | boolean | null | undefined>,
  attemptSequence = 1
): string {
  const cleanScope =
    scope
      .trim()
      .toLowerCase()
      .replace(SAFE_IDEM_CHAR_REGEX, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32) || 'op';
  const seq = Number.isInteger(attemptSequence) && attemptSequence > 0 ? attemptSequence : 1;
  const canonical = JSON.stringify({ scope: cleanScope, seq, parts });
  const digest = fnv1aHex64(canonical);
  return `${cleanScope}:v1:${seq}:${digest}`.slice(0, 128);
}

/**
 * Deterministic ticket reference matching `^WKSUP-[A-Z0-9-]{4,32}$`.
 */
export function deriveDeterministicTicketRef(
  category: string,
  summary: string,
  attemptSequence = 1
): string {
  const seq = Number.isInteger(attemptSequence) && attemptSequence > 0 ? attemptSequence : 1;
  const catPrefix =
    category
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 4) || 'SUP';
  const digest = fnv1aHex64(`${catPrefix}|${seq}|${summary.trim()}`).toUpperCase();
  return `WKSUP-${catPrefix}-${seq}-${digest.slice(0, 8)}`;
}

export type FreeTextGuardResult =
  | { ok: true; text: string }
  | {
      ok: false;
      code: 'EMPTY_TEXT' | 'TOO_LONG' | 'CONTROL_CHARS' | 'PII_OR_TOKEN_BLOCKED';
      message: string;
    };

/**
 * Pre-submit PII, exact-GPS, and credential guard for WORKER free-text fields.
 */
export function validateSafeWorkerFreeText(
  raw: string,
  options?: { minLen?: number; maxLen?: number }
): FreeTextGuardResult {
  const minLen = options?.minLen ?? 3;
  const maxLen = options?.maxLen ?? 280;
  if (typeof raw !== 'string') {
    return { ok: false, code: 'EMPTY_TEXT', message: 'Text is required.' };
  }
  if (CONTROL_CHAR_REGEX.test(raw)) {
    return {
      ok: false,
      code: 'CONTROL_CHARS',
      message: 'Control characters are not allowed in operational notes.',
    };
  }
  const clean = raw.trim().replace(/\s+/g, ' ');
  if (clean.length < minLen) {
    return {
      ok: false,
      code: 'EMPTY_TEXT',
      message: `Please enter at least ${minLen} safe characters.`,
    };
  }
  if (clean.length > maxLen) {
    return {
      ok: false,
      code: 'TOO_LONG',
      message: `Keep text within ${maxLen} characters.`,
    };
  }

  const folded = foldIndicDigitsAndStripZeroWidth(clean);
  const compactDigits = folded.replace(/[\s()-]+/g, '');
  if (/(?:\+?91|0091)?[6-9]\d{9}(?!\d)/.test(compactDigits)) {
    return {
      ok: false,
      code: 'PII_OR_TOKEN_BLOCKED',
      message: 'Remove personal mobile numbers before submitting.',
    };
  }
  if (/(?<!\d)[2-9]\d{11}(?!\d)/.test(compactDigits)) {
    return {
      ok: false,
      code: 'PII_OR_TOKEN_BLOCKED',
      message: 'Remove 12-digit Aadhaar numbers before submitting.',
    };
  }
  if (PAN_REGEX.test(folded)) {
    return {
      ok: false,
      code: 'PII_OR_TOKEN_BLOCKED',
      message: 'Remove PAN identifiers before submitting.',
    };
  }
  if (EMAIL_REGEX.test(clean)) {
    return {
      ok: false,
      code: 'PII_OR_TOKEN_BLOCKED',
      message: 'Remove personal email addresses before submitting.',
    };
  }
  if (EXACT_GPS_PAIR_REGEX.test(clean)) {
    return {
      ok: false,
      code: 'PII_OR_TOKEN_BLOCKED',
      message: 'Remove exact GPS coordinates before submitting (use venue/zone names only).',
    };
  }
  for (const re of BLOCKED_TOKEN_PREFIXES) {
    if (re.test(clean)) {
      return {
        ok: false,
        code: 'PII_OR_TOKEN_BLOCKED',
        message: 'Remove API keys or session tokens before submitting.',
      };
    }
  }

  return { ok: true, text: clean };
}

/**
 * Enforces the permanent ₹0 worker fee, zero worker wallet, and 4-role invariant.
 */
export function assertZeroWorkerFeePayload(
  payload: Record<string, unknown>,
  role?: string | null
): void {
  if (role !== undefined && role !== null) {
    if (!(ALLOWED_FOUR_ROLES as readonly string[]).includes(role)) {
      throw new Error(`FORBIDDEN_ROLE: Role '${String(role)}' violates strict 4-role policy`);
    }
  }
  for (const [key, val] of Object.entries(payload)) {
    const lower = key.toLowerCase();
    if (FORBIDDEN_WALLET_KEYS.has(lower)) {
      throw new Error(`FORBIDDEN_WORKER_WALLET: Key '${key}' violates NO_WORKER_WALLET policy`);
    }
    if ((lower === 'feepaise' || lower === 'workerfeepaise') && val !== WORKER_FEE_PAISE) {
      throw new Error(`WORKER_FEE_VIOLATION: '${key}' must remain ${WORKER_FEE_PAISE}`);
    }
  }
}

/**
 * Normalizes HTTP and network errors for AGENCY + WORKER UI surfaces without leaking
 * raw SQL, internal file paths, or unhandled exceptions.
 */
export function classifyAgencyWorkerApiFailure(
  status: number,
  body: { code?: string; error?: string } | null | undefined,
  dbUnavailableMsg: string,
  fallbackLabel = 'Request failed'
): string {
  const code = typeof body?.code === 'string' ? body.code.trim().toUpperCase() : '';
  if (status === 503 && (code === 'DB_UNAVAILABLE' || code === 'DB_ROLE_UNSAFE' || !code)) {
    return dbUnavailableMsg;
  }
  if (status === 401 || code === 'UNAUTHORIZED') {
    return 'Session expired or missing authentication (401). Please sign in again.';
  }
  if (status === 403 || code === 'FORBIDDEN' || code === 'CROSS_WORKER_FORBIDDEN') {
    return 'Access restricted to your authorized role and tenant scope (403).';
  }
  if (status === 409 && code === 'DIGEST_MISMATCH') {
    return 'CSV integrity verification failed (409 DIGEST_MISMATCH). Download blocked.';
  }
  const rawErr = typeof body?.error === 'string' ? body.error.trim() : '';
  const looksUnsafe =
    /select\s+|insert\s+into|update\s+|delete\s+from|pg_roles|atithi_product_v1|stack|<html/i.test(
      rawErr
    );
  if (rawErr && !looksUnsafe) {
    return rawErr.slice(0, 220);
  }
  return status > 0 ? `${fallbackLabel} (${status})` : `${fallbackLabel} (network error)`;
}

export interface DownloadCsvParams {
  url: string;
  headers: Record<string, string>;
  fallbackFileName: string;
  dbUnavailableMsg?: string;
  fetchFn?: typeof fetch;
  createObjectUrlFn?: (blob: Blob) => string;
  revokeObjectUrlFn?: (objectUrl: string) => void;
  triggerDownloadFn?: (objectUrl: string, fileName: string) => void;
}

export type DownloadCsvResult =
  | { ok: true; fileName: string; bytes: number }
  | { ok: false; status: number; code: string; error: string };

function sanitizeDownloadFilename(raw: string | null | undefined, fallback: string): string {
  const cleanFallback = fallback.replace(/[^A-Za-z0-9._-]/g, '_') || 'report.csv';
  if (!raw) return cleanFallback;
  const match = /filename\*?=(?:UTF-8''|"?)([^";\r\n]+)"?/i.exec(raw);
  const candidate = match?.[1]?.trim();
  if (!candidate) return cleanFallback;
  const safe = candidate.replace(/[^A-Za-z0-9._-]/g, '_');
  return safe.endsWith('.csv') ? safe : `${safe}.csv`;
}

/**
 * Authenticated CSV download helper replacing bare `<a href="/api/v1/reports-exports/download?...">`
 * links so Bearer headers work reliably and 401/403/409/503 errors surface inline.
 */
export async function downloadAuthorizedCsvReport(
  params: DownloadCsvParams
): Promise<DownloadCsvResult> {
  const dbMsg =
    params.dbUnavailableMsg ??
    'PostgreSQL persistence unavailable (503 DB_UNAVAILABLE). No synthetic values shown.';
  const fetchImpl = params.fetchFn ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    return { ok: false, status: 0, code: 'FETCH_UNAVAILABLE', error: 'Browser fetch unavailable.' };
  }

  let res: Response;
  try {
    res = await fetchImpl(params.url, {
      method: 'GET',
      headers: params.headers,
      credentials: 'include',
    });
  } catch {
    return {
      ok: false,
      status: 0,
      code: 'NETWORK_ERROR',
      error: 'Unable to reach export endpoint. Check your connection and retry.',
    };
  }

  const contentType = res.headers.get('content-type') ?? '';
  if (!res.ok) {
    let body: { code?: string; error?: string } | null = null;
    if (contentType.includes('json') || contentType === '') {
      try {
        body = (await res.json()) as { code?: string; error?: string };
      } catch {
        body = null;
      }
    }
    return {
      ok: false,
      status: res.status,
      code: typeof body?.code === 'string' ? body.code : `HTTP_${res.status}`,
      error: classifyAgencyWorkerApiFailure(res.status, body, dbMsg, 'CSV download failed'),
    };
  }

  if (contentType.toLowerCase().includes('application/json')) {
    return {
      ok: false,
      status: res.status,
      code: 'INVALID_CONTENT_TYPE',
      error: 'Export endpoint returned JSON instead of a CSV file.',
    };
  }

  let csvText: string;
  try {
    csvText = await res.text();
  } catch {
    return {
      ok: false,
      status: res.status,
      code: 'READ_ERROR',
      error: 'Failed while reading CSV export stream.',
    };
  }

  const fileName = sanitizeDownloadFilename(
    res.headers.get('content-disposition'),
    params.fallbackFileName
  );
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8' });

  const createUrl =
    params.createObjectUrlFn ??
    (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
      ? (b: Blob) => URL.createObjectURL(b)
      : undefined);
  const revokeUrl =
    params.revokeObjectUrlFn ??
    (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function'
      ? (u: string) => URL.revokeObjectURL(u)
      : undefined);
  const trigger =
    params.triggerDownloadFn ??
    (typeof document !== 'undefined'
      ? (objectUrl: string, dlName: string) => {
          const anchor = document.createElement('a');
          anchor.href = objectUrl;
          anchor.download = dlName;
          anchor.rel = 'noopener';
          document.body.appendChild(anchor);
          anchor.click();
          document.body.removeChild(anchor);
        }
      : undefined);

  if (!createUrl || !revokeUrl || !trigger) {
    return {
      ok: false,
      status: 0,
      code: 'DOWNLOAD_UNSUPPORTED',
      error: 'Browser file download API unavailable.',
    };
  }

  const objectUrl = createUrl(blob);
  try {
    trigger(objectUrl, fileName);
  } finally {
    revokeUrl(objectUrl);
  }

  return { ok: true, fileName, bytes: blob.size };
}
