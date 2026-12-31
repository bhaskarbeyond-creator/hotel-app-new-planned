/**
 * AtithiOps V4 — GM25 Fail-Closed HTTP Core & BigInt Paise Wire Guard
 * (Pure TypeScript · Zero Float Money Parsing · Zero CSS · Fail-Closed Result Union)
 *
 * Security & Wire Invariants:
 *   1. Always sends `credentials: 'include'` (httpOnly cookie sessions).
 *   2. Requires non-empty `X-CSRF-Token` on ALL mutating requests (POST/PUT/PATCH/DELETE).
 *   3. Attaches CSPRNG `Idempotency-Key` (`crypto.randomUUID` or `crypto.getRandomValues`,
 *      zero weak PRNGs) on ALL mutating requests.
 *   4. Guards against stale out-of-order responses via `sessionGenRef` generation checks.
 *   5. Strictly parses BigInt paise from canonical base-10 integer strings (never float casts).
 */

const DECIMAL_UINT_RE = /^(?:0|[1-9]\d*)$/;
const SAFE_IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9_-]{16,96}$/;
const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface SessionGenRef {
  readonly current: number;
}

export interface MutableSessionGenRef extends SessionGenRef {
  bump(): number;
}

export function createSessionGenRef(initial = 1): MutableSessionGenRef {
  let gen = initial;
  return {
    get current() {
      return gen;
    },
    bump() {
      gen += 1;
      return gen;
    },
  };
}

export type Gm25ApiErrorKind =
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'CONFLICT'
  | 'SERVICE_UNAVAILABLE'
  | 'OFFLINE'
  | 'STALE_SESSION'
  | 'INVALID_RESPONSE'
  | 'HTTP_ERROR';

export interface Gm25ApiSuccess<T> {
  ok: true;
  status: number;
  data: T;
  idempotencyKey?: string;
}

export interface Gm25ApiFailure {
  ok: false;
  kind: Gm25ApiErrorKind;
  status: number;
  code: string;
  message: string;
  retryable: boolean;
  droppedStaleResponse?: boolean;
}

export type Gm25ApiResult<T> = Gm25ApiSuccess<T> | Gm25ApiFailure;

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface Gm25AdapterRequestContext {
  baseUrl?: string;
  csrfToken?: string | null;
  resolveCsrfToken?: () => string | null;
  sessionGenRef: SessionGenRef;
  fetchImpl?: FetchLike;
  idempotencyKey?: string;
}

export function readCsrfCookieIfBrowser(): string | null {
  if (typeof document === 'undefined' || typeof document.cookie !== 'string') {
    return null;
  }
  const cookies = document.cookie.split(';');
  for (const part of cookies) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const name = part.slice(0, eqIdx).trim();
    if (name === 'atithi_csrf' || name === 'XSRF-TOKEN') {
      const value = part.slice(eqIdx + 1).trim();
      try { return value ? decodeURIComponent(value) : null; } catch { return null; }
    }
  }
  return null;
}

/**
 * Generates a cryptographically strong Idempotency-Key via Web Crypto (`randomUUID` or `getRandomValues`).
 * Fails closed if CSPRNG is absent.
 */
export function generateCsprngIdempotencyKey(): string {
  const webCrypto = globalThis.crypto;
  if (!webCrypto) {
    throw new Error('CSPRNG_UNAVAILABLE: globalThis.crypto is required for Idempotency-Key.');
  }
  if (typeof webCrypto.randomUUID === 'function') {
    return `gm25_${webCrypto.randomUUID()}`;
  }
  if (typeof webCrypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    webCrypto.getRandomValues(bytes);
    let hex = '';
    for (let i = 0; i < bytes.length; i += 1) {
      hex += bytes[i].toString(16).padStart(2, '0');
    }
    return `gm25_${hex}`;
  }
  throw new Error('CSPRNG_UNAVAILABLE: crypto.randomUUID or crypto.getRandomValues is required.');
}

/**
 * Strictly parses a canonical non-negative decimal integer string into `bigint` paise.
 * Rejects numbers, floats, scientific notation, whitespace, signs, NaN/Infinity strings, and leading zeros.
 */
export function parseDecimalBigIntPaise(
  raw: unknown,
  fieldName: string
): { ok: true; value: bigint } | { ok: false; error: string } {
  if (typeof raw !== 'string') {
    return {
      ok: false,
      error: `${fieldName} must be a base-10 decimal string (received ${typeof raw}).`,
    };
  }
  if (!DECIMAL_UINT_RE.test(raw)) {
    return {
      ok: false,
      error: `${fieldName} is not a valid canonical non-negative integer string.`,
    };
  }
  return { ok: true, value: BigInt(raw) };
}

export function serializeDecimalBigIntPaise(value: bigint, fieldName: string): string {
  if (typeof value !== 'bigint' || value < 0n) {
    throw new RangeError(`${fieldName} must be non-negative bigint paise.`);
  }
  return value.toString(10);
}

function classifyHttpErrorKind(status: number): {
  kind: Gm25ApiErrorKind;
  defaultCode: string;
  retryable: boolean;
} {
  if (status === 401) {
    return { kind: 'UNAUTHENTICATED', defaultCode: 'UNAUTHENTICATED', retryable: false };
  }
  if (status === 403) {
    return { kind: 'FORBIDDEN', defaultCode: 'FORBIDDEN', retryable: false };
  }
  if (status === 409) {
    return { kind: 'CONFLICT', defaultCode: 'CONFLICT', retryable: false };
  }
  if (status === 429) {
    return { kind: 'HTTP_ERROR', defaultCode: 'RATE_LIMITED', retryable: true };
  }
  if (status === 503) {
    return { kind: 'SERVICE_UNAVAILABLE', defaultCode: 'SERVICE_UNAVAILABLE', retryable: true };
  }
  return { kind: 'HTTP_ERROR', defaultCode: `HTTP_${status}`, retryable: status >= 500 };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export interface Gm25RequestOptions<T> {
  method: HttpMethod;
  path: string;
  context: Gm25AdapterRequestContext;
  body?: unknown;
  extraHeaders?: Record<string, string>;
  validateResponse: (raw: unknown) => { ok: true; data: T } | { ok: false; code: string; message: string };
}

/**
 * Shared fail-closed HTTP JSON request executor enforcing cookies, CSRF, CSPRNG Idempotency-Key,
 * sessionGenRef stale-response protection, and strict runtime response validation.
 */
export async function gm25RequestJson<T>(
  options: Gm25RequestOptions<T>
): Promise<Gm25ApiResult<T>> {
  const { method, path, context, body, extraHeaders, validateResponse } = options;
  const fetchFn: FetchLike | undefined =
    context.fetchImpl ?? (typeof globalThis.fetch === 'function' ? globalThis.fetch : undefined);

  if (!fetchFn) {
    return {
      ok: false,
      kind: 'OFFLINE',
      status: 0,
      code: 'FETCH_UNAVAILABLE',
      message: 'Network fetch client is unavailable.',
      retryable: true,
    };
  }

  // Never forward session-bound tokens to an absolute path, cross-origin browser URL or injected credential header.
  if (!path.startsWith('/api/') || /[\\\r\n]/.test(path) ||
      (context.baseUrl && typeof location !== 'undefined' && (() => {
        try { return new URL(context.baseUrl, location.origin).origin !== location.origin; }
        catch { return true; }
      })()) || Object.keys(extraHeaders ?? {}).some((key) =>
        /^(authorization|cookie|x-csrf-token|idempotency-key|origin)$/i.test(key))) {
    return { ok: false, kind: 'FORBIDDEN', status: 403, code: 'UNSAFE_REQUEST',
      message: 'Unsafe API destination or credential header rejected.', retryable: false };
  }
  const capturedGen = context.sessionGenRef.current;
  const isMutating = MUTATING_METHODS.has(method);
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...extraHeaders,
  };

  let idempotencyKeyUsed: string | undefined;

  if (isMutating) {
    const resolvedCsrf =
      (context.resolveCsrfToken ? context.resolveCsrfToken() : context.csrfToken) ??
      readCsrfCookieIfBrowser();
    const csrfTrimmed = typeof resolvedCsrf === 'string' ? resolvedCsrf.trim() : '';
    if (!csrfTrimmed) {
      return {
        ok: false,
        kind: 'FORBIDDEN',
        status: 403,
        code: 'CSRF_TOKEN_REQUIRED',
        message: `Mutating ${method} request blocked: missing X-CSRF-Token.`,
        retryable: false,
      };
    }
    headers['X-CSRF-Token'] = csrfTrimmed;

    if (context.idempotencyKey !== undefined) {
      const customKey = context.idempotencyKey.trim();
      if (!SAFE_IDEMPOTENCY_KEY_RE.test(customKey)) {
        return {
          ok: false,
          kind: 'INVALID_RESPONSE',
          status: 0,
          code: 'INVALID_IDEMPOTENCY_KEY',
          message: 'Provided idempotencyKey does not match safe 16..96 token format.',
          retryable: false,
        };
      }
      idempotencyKeyUsed = customKey;
    } else {
      try {
        idempotencyKeyUsed = generateCsprngIdempotencyKey();
      } catch (err) {
        return {
          ok: false,
          kind: 'FORBIDDEN',
          status: 0,
          code: 'CSPRNG_UNAVAILABLE',
          message: 'Cryptographic request key unavailable.',
          retryable: false,
        };
      }
    }
    headers['Idempotency-Key'] = idempotencyKeyUsed;
  }

  let serializedBody: string | undefined;
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    try { serializedBody = JSON.stringify(body); }
    catch { return { ok: false, kind: 'INVALID_RESPONSE', status: 0, code: 'INVALID_REQUEST_BODY',
      message: 'Request must be serializable JSON; encode paise as decimal strings.', retryable: false }; }
  }

  const base = context.baseUrl ? context.baseUrl.replace(/\/+$/, '') : '';
  const url = `${base}${path}`;

  let response: Response;
  try {
    response = await fetchFn(url, {
      method,
      credentials: 'include',
      redirect: 'error',
      headers,
      body: serializedBody,
    });
  } catch (err) {
    if (context.sessionGenRef.current !== capturedGen) {
      return {
        ok: false,
        kind: 'STALE_SESSION',
        status: 0,
        code: 'STALE_SESSION_DROPPED',
        message: 'Dropped failed request from superseded session generation.',
        retryable: false,
        droppedStaleResponse: true,
      };
    }
    return {
      ok: false,
      kind: 'OFFLINE',
      status: 0,
      code: 'NETWORK_OFFLINE',
      message: 'Network connection unavailable.',
      retryable: true,
    };
  }

  if (context.sessionGenRef.current !== capturedGen) {
    return {
      ok: false,
      kind: 'STALE_SESSION',
      status: response.status,
      code: 'STALE_SESSION_DROPPED',
      message: 'Dropped late HTTP response because session generation changed mid-flight.',
      retryable: false,
      droppedStaleResponse: true,
    };
  }

  let parsedBody: unknown = null;
  let rawText = '';
  try {
    rawText = await response.text();
    if (context.sessionGenRef.current !== capturedGen) {
      return {
        ok: false,
        kind: 'STALE_SESSION',
        status: response.status,
        code: 'STALE_SESSION_DROPPED',
        message: 'Dropped late response body because session generation changed mid-read.',
        retryable: false,
        droppedStaleResponse: true,
      };
    }
    parsedBody = rawText.trim().length > 0 ? JSON.parse(rawText) : null;
  } catch {
    if (context.sessionGenRef.current !== capturedGen) {
      return { ok: false, kind: 'STALE_SESSION', status: response.status,
        code: 'STALE_SESSION_DROPPED', message: 'Dropped superseded response.', retryable: false, droppedStaleResponse: true };
    }
    if (!response.ok) {
      const meta = classifyHttpErrorKind(response.status);
      return {
        ok: false,
        kind: meta.kind,
        status: response.status,
        code: meta.defaultCode,
        message: `HTTP ${response.status} non-JSON response.`,
        retryable: meta.retryable,
      };
    }
    return {
      ok: false,
      kind: 'INVALID_RESPONSE',
      status: response.status,
      code: 'INVALID_JSON',
      message: 'Server returned invalid JSON on 2xx response.',
      retryable: false,
    };
  }

  if (!response.ok) {
    const meta = classifyHttpErrorKind(response.status);
    const bodyObj = isPlainRecord(parsedBody) ? parsedBody : null;
    const nestedErr = bodyObj && isPlainRecord(bodyObj.error) ? bodyObj.error : null;
    const errCode =
      (nestedErr && typeof nestedErr.code === 'string' && nestedErr.code) ||
      (bodyObj && typeof bodyObj.code === 'string' && bodyObj.code) ||
      meta.defaultCode;
    // Treat remote messages as untrusted; render a bounded status message rather than echoed PII.
    const safeCode = /^[A-Z][A-Z0-9_]{0,63}$/.test(errCode) ? errCode : meta.defaultCode;
    const errMsg = `Request failed with HTTP ${response.status}.`;

    return {
      ok: false,
      kind: meta.kind,
      status: response.status,
      code: safeCode,
      message: errMsg,
      retryable: meta.retryable,
    };
  }

  const validated = validateResponse(parsedBody);
  if (!validated.ok) {
    return {
      ok: false,
      kind: 'INVALID_RESPONSE',
      status: response.status,
      code: validated.code,
      message: validated.message,
      retryable: false,
    };
  }

  return {
    ok: true,
    status: response.status,
    data: validated.data,
    ...(idempotencyKeyUsed ? { idempotencyKey: idempotencyKeyUsed } : {}),
  };
}
