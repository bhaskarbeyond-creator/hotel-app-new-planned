/**
 * AtithiOps V4 — Pending Worker Operations Read API (`/api/v1/pending/worker/*`)
 *
 * Implements all 7 missing WORKER `INTEGRATION_PENDING` endpoints:
 *   1. GET /api/v1/pending/worker/scan/offline-queue   (`worker.scan.offline-queue`)
 *   2. GET /api/v1/pending/worker/scan/receipts        (`worker.scan.receipts`)
 *   3. GET /api/v1/pending/worker/scan/fallback        (`worker.scan.fallback`)
 *   4. GET /api/v1/pending/worker/scan/history         (`worker.scan.history`)
 *   5. GET /api/v1/pending/worker/earnings/statements  (`worker.earnings.statements`)
 *   6. GET /api/v1/pending/worker/earnings/zero-fee    (`worker.earnings.zero-fee`)
 *   7. GET /api/v1/pending/worker/earnings/status      (`worker.earnings.status`)
 *
 * Security & Financial Invariants:
 *   - Zero third-party dependencies in pending handlers; shared internal response safety.
 *   - Fail-closed `401 UNAUTHENTICATED`, `403 FORBIDDEN` for `ADMIN`/`BUYER`/`AGENCY`/`SYSTEM`,
 *     strictly `WORKER`-only and self-scoped to `principal.userId`.
 *   - Strictly read-only `GET`; non-GET returns `405 METHOD_NOT_ALLOWED` with `Allow: GET`.
 *   - Fail-closed `503 DB_UNAVAILABLE` and `503 DB_ROLE_UNSAFE` (`!rolsuper && !rolbypassrls`).
 *   - All DB transactions execute `BEGIN`, `SET LOCAL ROLE app_runtime`, and `set_config('app.tenant_id', $1, true)`.
 *   - Parameterized SQL (`$1, $2, ...`) only; keyset pagination `1..100` (default `25`).
 *   - Permanent `worker_fee_paise: '0'` (`₹0` worker fee), `NO_WORKER_WALLET`, `DIRECT_BANK_DBT`,
 *     and unsigned integer decimal-string / `BigInt` paise precision.
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import { parsePendingLimit } from './v4PendingPagination';
import { pendingSafeText, isPendingDbUnavailable, pendingMaskedAccount, pendingTicketReference } from './v4PendingReadSafety';
import { setMethodAllowHeader } from './v4MethodAllowHeader';

export const PENDING_WORKER_PREFIX = '/api/v1/pending/worker/' as const;
export const PENDING_WORKER_DEFAULT_LIMIT = 25 as const;
export const PENDING_WORKER_MAX_LIMIT = 100 as const;

export const PENDING_WORKER_DESTINATIONS = {
  'scan/offline-queue': 'worker.scan.offline-queue',
  'scan/receipts': 'worker.scan.receipts',
  'scan/fallback': 'worker.scan.fallback',
  'scan/history': 'worker.scan.history',
  'earnings/statements': 'worker.earnings.statements',
  'earnings/zero-fee': 'worker.earnings.zero-fee',
  'earnings/status': 'worker.earnings.status',
} as const;

export type PendingWorkerSubpath = keyof typeof PENDING_WORKER_DESTINATIONS;

export interface PendingWorkerQueryResult<
  R extends Record<string, unknown> = Record<string, unknown>,
> {
  rows: R[];
}

export interface PendingWorkerDbClient {
  query<R extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values?: unknown[]
  ): Promise<PendingWorkerQueryResult<R>>;
  release(err?: Error): void;
}

export interface PendingWorkerDbPool {
  connect(): Promise<PendingWorkerDbClient>;
}

export interface PendingWorkerPrincipal {
  userId: string;
  tenantId: string;
  role: string;
}

export type PendingWorkerAuthOutcome =
  | { ok: true; principal: PendingWorkerPrincipal }
  | { ok: false; status?: 401 | 403; code?: string; error?: string }
  | PendingWorkerPrincipal
  | null
  | undefined;

export interface PendingWorkerApiDeps {
  authenticate: (
    req: IncomingMessage
  ) => PendingWorkerAuthOutcome | Promise<PendingWorkerAuthOutcome>;
  pool: PendingWorkerDbPool | null;
  txRole: string | undefined;
}

const STRICT_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-7][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const UNSIGNED_INT_STRING_RE = /^(?:0|[1-9]\d*)$/;
const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]/;

class RuntimeRoleError extends Error {}
class RuntimeUnavailableError extends Error {}

class KeysetCursorError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'KeysetCursorError';
    this.code = code;
  }
}

class WorkerFeeInvariantError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkerFeeInvariantError';
  }
}

function sendJson(
  res: ServerResponse,
  status: number,
  payload: unknown,
  extraHeaders?: Record<string, string>
): void {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Cache-Control': 'no-store',
    'Content-Length': String(body.length),
    ...extraHeaders,
  });
  res.end(body);
}

function sendOk(res: ServerResponse, data: Record<string, unknown>): void {
  sendJson(res, 200, { ok: true, data });
}

function sendErr(
  res: ServerResponse,
  status: number,
  code: string,
  error: string,
  extraHeaders?: Record<string, string>
): void {
  sendJson(res, status, { ok: false, code, error }, extraHeaders);
}

function toIsoTimestamp(val: unknown): string {
  if (val instanceof Date) return val.toISOString();
  return String(val ?? '');
}

function toUnsignedPaiseString(raw: unknown, fieldName: string): string {
  if (typeof raw === 'bigint') {
    if (raw < 0n) {
      throw new WorkerFeeInvariantError(`Negative BigInt paise rejected for ${fieldName}`);
    }
    return raw.toString(10);
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!UNSIGNED_INT_STRING_RE.test(trimmed)) {
      throw new WorkerFeeInvariantError(
        `Invalid unsigned integer paise string "${raw}" for ${fieldName}`
      );
    }
    return trimmed;
  }
  if (typeof raw === 'number') {
    if (!Number.isSafeInteger(raw) || raw < 0) {
      throw new WorkerFeeInvariantError(
        `Unsafe or negative numeric paise value for ${fieldName}`
      );
    }
    return BigInt(raw).toString(10);
  }
  throw new WorkerFeeInvariantError(`Missing or unsupported paise type for ${fieldName}`);
}

function assertZeroWorkerFeePaise(rawFee: unknown): '0' {
  const feeStr = toUnsignedPaiseString(rawFee, 'worker_fee_paise');
  if (feeStr !== '0') {
    throw new WorkerFeeInvariantError(
      `Zero-fee invariant violated: expected worker_fee_paise === '0', got '${feeStr}'`
    );
  }
  return '0';
}

interface ParsedKeyset {
  limit: number;
  cursor: { ts: string; id: string } | null;
}

const CURSOR_TS_RE =
  /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}(?::?\d{2})?)$/;

function isValidCursorTimestamp(ts: string): boolean {
  if (!CURSOR_TS_RE.test(ts)) return false;
  const normalized = ts
    .replace(' ', 'T')
    .replace(/([+-]\d{2})$/, '$1:00')
    .replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
  return !Number.isNaN(Date.parse(normalized));
}

function parseKeysetQuery(params: URLSearchParams):
  | { ok: true; value: ParsedKeyset }
  | { ok: false; code: string; error: string } {
  // [V4-PENDING-PAGINATION] This was the outlier: WORKER answered `400 INVALID_PAGINATION` for a limit above
  // the ceiling while BUYER and AGENCY (and the canonical helpers in server/keyset.ts and
  // server/v4PaginationCursorCodec.ts) clamped to 100 under `INVALID_LIMIT`. Now all three surfaces share one
  // parser, so `?limit=101` yields a 100-row page here exactly as it does on the other two, and a malformed
  // limit yields `400 INVALID_LIMIT`. Clamping can only ever return fewer rows than requested, so this cannot
  // widen a read scope; the ceiling itself is unchanged (still 100) and the shared parser rejects signs,
  // spaces, decimals and exponents just as `POSITIVE_DIGITS_RE` used to. Cursor validation below is
  // intentionally NOT shared: WORKER
  // keyset cursors carry a different payload from BUYER/AGENCY.
  const limitRes = parsePendingLimit(params.get('limit'), {
    defaultLimit: PENDING_WORKER_DEFAULT_LIMIT,
    maxLimit: PENDING_WORKER_MAX_LIMIT,
  });
  if (!limitRes.ok) {
    return { ok: false, code: limitRes.code, error: limitRes.error };
  }
  const limit = limitRes.limit;

  const rawCursor = params.get('cursor');
  if (rawCursor === null || rawCursor === '') {
    return { ok: true, value: { limit, cursor: null } };
  }
  if (rawCursor.length > 512) {
    return { ok: false, code: 'INVALID_CURSOR', error: 'Pagination cursor exceeds maximum length' };
  }

  try {
    const decoded = Buffer.from(rawCursor, 'base64url').toString('utf8');
    const obj = JSON.parse(decoded) as { ts?: unknown; id?: unknown };
    if (
      !obj ||
      typeof obj !== 'object' ||
      typeof obj.ts !== 'string' ||
      obj.ts.trim().length === 0 ||
      CONTROL_CHARS_RE.test(obj.ts) ||
      !isValidCursorTimestamp(obj.ts) ||
      typeof obj.id !== 'string' ||
      !STRICT_UUID_RE.test(obj.id)
    ) {
      return { ok: false, code: 'INVALID_CURSOR', error: 'Invalid pagination cursor payload' };
    }
    return {
      ok: true,
      value: {
        limit,
        cursor: { ts: obj.ts, id: obj.id.toLowerCase() },
      },
    };
  } catch {
    return { ok: false, code: 'INVALID_CURSOR', error: 'Malformed pagination cursor' };
  }
}

function encodeCursor(ts: string, id: string): string {
  return Buffer.from(JSON.stringify({ ts, id }), 'utf8').toString('base64url');
}

async function resolvePrincipal(
  req: IncomingMessage,
  res: ServerResponse,
  deps: PendingWorkerApiDeps
): Promise<PendingWorkerPrincipal | null> {
  if (typeof deps?.authenticate !== 'function') {
    sendErr(res, 401, 'UNAUTHENTICATED', 'Authentication handler is not configured');
    return null;
  }

  let outcome: PendingWorkerAuthOutcome;
  try {
    outcome = await deps.authenticate(req);
  } catch {
    sendErr(res, 401, 'UNAUTHENTICATED', 'Valid worker session required');
    return null;
  }

  if (!outcome) {
    sendErr(res, 401, 'UNAUTHENTICATED', 'Valid worker session required');
    return null;
  }

  let rawPrincipal: PendingWorkerPrincipal | undefined;
  if ('ok' in outcome) {
    if (!outcome.ok) {
      const status = outcome.status === 403 ? 403 : 401;
      const code = status === 403 ? 'FORBIDDEN' : 'UNAUTHENTICATED';
      sendErr(res, status, code, 'Authentication required');
      return null;
    }
    rawPrincipal = outcome.principal;
  } else {
    rawPrincipal = outcome;
  }

  if (
    !rawPrincipal ||
    typeof rawPrincipal.userId !== 'string' ||
    typeof rawPrincipal.tenantId !== 'string' ||
    typeof rawPrincipal.role !== 'string' ||
    !STRICT_UUID_RE.test(rawPrincipal.userId) ||
    !STRICT_UUID_RE.test(rawPrincipal.tenantId)
  ) {
    sendErr(res, 401, 'UNAUTHENTICATED', 'Valid authenticated worker principal required');
    return null;
  }

  return {
    userId: rawPrincipal.userId.toLowerCase(),
    tenantId: rawPrincipal.tenantId.toLowerCase(),
    role: rawPrincipal.role,
  };
}

async function ensureSafeRuntimePool(
  res: ServerResponse,
  deps: PendingWorkerApiDeps
): Promise<PendingWorkerDbPool | null> {
  if (!deps.pool) {
    sendErr(res, 503, 'DB_UNAVAILABLE', 'Database pool is unavailable');
    return null;
  }

  if (deps.txRole !== 'app_runtime') {
    sendErr(
      res,
      503,
      'DB_ROLE_UNSAFE',
      'Database transaction role must be locked to app_runtime'
    );
    return null;
  }

  return deps.pool;
}

async function withWorkerRuntimeTx<T>(
  pool: PendingWorkerDbPool,
  tenantId: string,
  userId: string,
  fn: (client: PendingWorkerDbClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect().catch(() => { throw new RuntimeUnavailableError(); });
  let releaseErr: Error | undefined;
  try {
    await client.query('BEGIN READ ONLY');
    try { await client.query('SET LOCAL ROLE app_runtime'); }
    catch { throw new RuntimeRoleError(); }
    const { rows } = await client.query('SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user LIMIT 1');
    if (rows[0]?.rolsuper !== false || rows[0]?.rolbypassrls !== false) throw new RuntimeRoleError();
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
    await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (rbErr) {
      releaseErr = rbErr instanceof Error ? rbErr : new Error('ROLLBACK_FAILED');
    }
    throw err;
  } finally {
    client.release(releaseErr);
  }
}

function buildPageMetadata<T extends { createdAtCursor: string; id: string }>(
  rows: readonly T[],
  limit: number
): { items: T[]; nextCursor: string | null } {
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows.slice();
  const last = items[items.length - 1];
  return {
    items,
    nextCursor: hasMore && last ? encodeCursor(last.createdAtCursor, last.id) : null,
  };
}

export async function handlePendingWorkerRequest(
  req: IncomingMessage,
  res: ServerResponse,
  deps: PendingWorkerApiDeps
): Promise<boolean> {
  const rawUrl = req.url ?? '/';
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl, 'http://127.0.0.1');
  } catch {
    sendErr(res, 400, 'INVALID_URL', 'Malformed request URL');
    return true;
  }

  const pathname = parsedUrl.pathname;
  if (!pathname.startsWith(PENDING_WORKER_PREFIX)) {
    return false;
  }

  const subPath = pathname.slice(PENDING_WORKER_PREFIX.length).replace(/\/+$/, '');
  const isKnownRoute = Object.prototype.hasOwnProperty.call(
    PENDING_WORKER_DESTINATIONS,
    subPath
  );

  // 1. Strict Fail-Closed Authentication (401 UNAUTHENTICATED)
  const principal = await resolvePrincipal(req, res, deps);
  if (!principal) {
    return true;
  }

  // 2. Route Match Check (404 NOT_FOUND)
  if (!isKnownRoute) {
    sendErr(res, 404, 'NOT_FOUND', 'Pending worker route not found');
    return true;
  }
  const routeKey = subPath as PendingWorkerSubpath;
  const destinationId = PENDING_WORKER_DESTINATIONS[routeKey];

  // 3. Method Check (405 METHOD_NOT_ALLOWED)
  const method = (req.method ?? 'GET').toUpperCase();
  if (method !== 'GET') {
    setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
      sendErr(
      res,
      405,
      'METHOD_NOT_ALLOWED',
      'Pending worker endpoints only support GET',
      { Allow: 'GET' }
    );
    return true;
  }

  // 4. Strict WORKER-only RBAC (ADMIN / BUYER / AGENCY / SYSTEM -> 403 FORBIDDEN)
  if (principal.role !== 'WORKER') {
    sendErr(
      res,
      403,
      'FORBIDDEN',
      'Pending worker endpoints are strictly restricted to authenticated WORKER accounts'
    );
    return true;
  }

  // 5. Strict Self-Scope Lock against horizontal workerId / workerUserId / userId spoofing
  for (const paramKey of ['workerId', 'workerUserId', 'userId']) {
    const requested = parsedUrl.searchParams.get(paramKey);
    if (requested !== null) {
      const normalized = requested.trim().toLowerCase();
      if (!STRICT_UUID_RE.test(normalized)) {
        sendErr(res, 400, 'INVALID_QUERY', `${paramKey} must be a valid UUID`);
        return true;
      }
      if (normalized !== principal.userId) {
        sendErr(
          res,
          403,
          'FORBIDDEN',
          'Cross-worker access is forbidden; endpoints are strictly self-scoped'
        );
        return true;
      }
    }
  }

  // 6. Keyset Pagination Validation (1..100, default 25)
  const keysetRes = parseKeysetQuery(parsedUrl.searchParams);
  if (!keysetRes.ok) {
    sendErr(res, 400, keysetRes.code, keysetRes.error);
    return true;
  }
  const { limit, cursor } = keysetRes.value;

  // 7. Fail-Closed Pool & Restricted `app_runtime` Role Guard (503 DB_UNAVAILABLE / 503 DB_ROLE_UNSAFE)
  const pool = await ensureSafeRuntimePool(res, deps);
  if (!pool) {
    return true;
  }

  try {
    const data = await withWorkerRuntimeTx(pool, principal.tenantId, principal.userId, async (client) => {
      const baseValues: unknown[] = [principal.tenantId, principal.userId, cursor?.ts ?? null, cursor?.id ?? null, limit + 1];

      if (routeKey === 'scan/offline-queue') {
        const q = await client.query<{
          id: string;
          booking_id: string | null;
          assignment_id: string | null;
          event_kind: string;
          status_tag: string;
          coarse_zone: string | null;
          receipt_sha256: string | null;
          created_at: Date | string;
          created_at_cursor: string;
        }>(
          `SELECT id, booking_id, assignment_id, event_kind, status_tag,
                  coarse_zone, receipt_sha256, created_at, created_at::text AS created_at_cursor
             FROM atithi_product_v1.shift_execution_events
            WHERE tenant_id = $1::uuid
              AND worker_user_id = $2::uuid
              AND event_kind = 'SCAN_OFFLINE_QUEUED'
              AND ($3::timestamptz IS NULL OR (created_at, id) < ($3::timestamptz, $4::uuid))
            ORDER BY created_at DESC, id DESC
            LIMIT $5::int`,
          baseValues
        );

        const mapped = q.rows.map((r) => ({
          id: String(r.id),
          bookingId: r.booking_id ? String(r.booking_id) : null,
          assignmentId: r.assignment_id ? String(r.assignment_id) : null,
          eventKind: String(r.event_kind),
          statusTag: String(r.status_tag),
          coarseZone: pendingSafeText(r.coarse_zone),
          receiptSha256: r.receipt_sha256 ? String(r.receipt_sha256) : null,
          createdAt: toIsoTimestamp(r.created_at),
          createdAtCursor: String(r.created_at_cursor ?? toIsoTimestamp(r.created_at)),
        }));
        const page = buildPageMetadata(mapped, limit);
        return {
          destinationId,
          workerUserId: principal.userId,
          items: page.items.map(({ createdAtCursor: _c, ...rest }) => rest),
          nextCursor: page.nextCursor,
          limit,
          defaultLimit: PENDING_WORKER_DEFAULT_LIMIT,
          maxLimit: PENDING_WORKER_MAX_LIMIT,
        };
      }

      if (routeKey === 'scan/receipts' || routeKey === 'scan/history') {
        const q = await client.query<{
          id: string;
          assignment_id: string;
          booking_id: string;
          event_type: string;
          recorded_at: Date | string;
          created_at_cursor: string;
        }>(
          `SELECT ae.id, ae.assignment_id, ae.booking_id, ae.event_type,
                  ae.recorded_at, ae.recorded_at::text AS created_at_cursor
             FROM atithi_product_v1.attendance_events ae
             JOIN atithi_product_v1.assignments a
               ON a.tenant_id = ae.tenant_id AND a.booking_id = ae.booking_id AND a.id = ae.assignment_id
             JOIN atithi_product_v1.workers w
               ON w.tenant_id = a.tenant_id AND w.id = a.worker_id
            WHERE ae.tenant_id = $1::uuid
              AND w.user_id = $2::uuid
              AND ($3::timestamptz IS NULL OR (ae.recorded_at, ae.id) < ($3::timestamptz, $4::uuid))
            ORDER BY ae.recorded_at DESC, ae.id DESC
            LIMIT $5::int`,
          baseValues
        );

        const mapped = q.rows.map((r) => ({
          id: String(r.id),
          assignmentId: String(r.assignment_id),
          bookingId: String(r.booking_id),
          eventType: String(r.event_type),
          recordedAt: toIsoTimestamp(r.recorded_at),
          createdAtCursor: String(r.created_at_cursor ?? toIsoTimestamp(r.recorded_at)),
        }));
        const page = buildPageMetadata(mapped, limit);
        return {
          destinationId,
          workerUserId: principal.userId,
          items: page.items.map(({ createdAtCursor: _c, ...rest }) => rest),
          nextCursor: page.nextCursor,
          limit,
          defaultLimit: PENDING_WORKER_DEFAULT_LIMIT,
          maxLimit: PENDING_WORKER_MAX_LIMIT,
        };
      }

      if (routeKey === 'scan/fallback') {
        const q = await client.query<{
          id: string;
          ticket_ref: string;
          category: string;
          event_kind: string;
          safe_summary: string;
          fee_paise: unknown;
          created_at: Date | string;
          created_at_cursor: string;
        }>(
          `SELECT id, ticket_ref, category, event_kind, safe_summary,
                  fee_paise::text AS fee_paise, created_at,
                  created_at::text AS created_at_cursor
             FROM atithi_product_v1.support_ticket_events
            WHERE tenant_id = $1::uuid
              AND worker_user_id = $2::uuid
              AND category = 'SCAN_FALLBACK'
              AND ($3::timestamptz IS NULL OR (created_at, id) < ($3::timestamptz, $4::uuid))
            ORDER BY created_at DESC, id DESC
            LIMIT $5::int`,
          baseValues
        );

        const mapped = q.rows.map((r) => ({
          id: String(r.id),
          ticketRef: pendingTicketReference(r.ticket_ref),
          category: String(r.category),
          eventKind: String(r.event_kind),
          safeSummary: pendingSafeText(r.safe_summary),
          workerFeePaise: assertZeroWorkerFeePaise(r.fee_paise),
          createdAt: toIsoTimestamp(r.created_at),
          createdAtCursor: String(r.created_at_cursor ?? toIsoTimestamp(r.created_at)),
        }));
        const page = buildPageMetadata(mapped, limit);
        return {
          destinationId,
          workerUserId: principal.userId,
          items: page.items.map(({ createdAtCursor: _c, ...rest }) => rest),
          nextCursor: page.nextCursor,
          limit,
          defaultLimit: PENDING_WORKER_DEFAULT_LIMIT,
          maxLimit: PENDING_WORKER_MAX_LIMIT,
        };
      }

      // Remaining 3 routes read self-scoped Direct Bank DBT trackers from `worker_payout_trackers`
      const q = await client.query<{
        id: string;
        shift_close_id: string | null;
        bank_account_masked: string;
        upi_handle_masked: string | null;
        gross_amount_paise: unknown;
        worker_fee_paise: unknown;
        bonus_paise: unknown;
        status: string;
        utr_masked: string | null;
        created_at: Date | string;
        updated_at: Date | string;
        created_at_cursor: string;
      }>(
        `SELECT id, shift_close_id, bank_account_masked, upi_handle_masked,
                gross_amount_paise::text AS gross_amount_paise,
                worker_fee_paise::text AS worker_fee_paise,
                bonus_paise::text AS bonus_paise,
                status, utr_masked, created_at, updated_at,
                created_at::text AS created_at_cursor
           FROM atithi_product_v1.worker_payout_trackers
          WHERE tenant_id = $1::uuid
            AND worker_id = $2::uuid
            AND ($3::timestamptz IS NULL OR (created_at, id) < ($3::timestamptz, $4::uuid))
          ORDER BY created_at DESC, id DESC
          LIMIT $5::int`,
        baseValues
      );

      const mapped = q.rows.map((r) => {
        const grossPaise = toUnsignedPaiseString(r.gross_amount_paise, 'gross_amount_paise');
        const bonusPaise = toUnsignedPaiseString(r.bonus_paise, 'bonus_paise');
        const workerFeePaise = assertZeroWorkerFeePaise(r.worker_fee_paise);
        const netPayoutPaise = (BigInt(grossPaise) + BigInt(bonusPaise)).toString(10);

        return {
          id: String(r.id),
          shiftCloseId: r.shift_close_id ? String(r.shift_close_id) : null,
          bankAccountMasked: pendingMaskedAccount(r.bank_account_masked),
          upiHandleMasked: pendingMaskedAccount(r.upi_handle_masked),
          grossAmountPaise: grossPaise,
          bonusPaise,
          worker_fee_paise: workerFeePaise,
          netPayoutPaise,
          status: String(r.status),
          utrMasked: pendingMaskedAccount(r.utr_masked),
          createdAt: toIsoTimestamp(r.created_at),
          updatedAt: toIsoTimestamp(r.updated_at),
          createdAtCursor: String(r.created_at_cursor ?? toIsoTimestamp(r.created_at)),
        };
      });

      const page = buildPageMetadata(mapped, limit);
      const cleanItems = page.items.map(({ createdAtCursor: _c, ...rest }) => rest);

      if (routeKey === 'earnings/zero-fee') {
        const pageGross = page.items.reduce((acc, item) => acc + BigInt(item.grossAmountPaise), 0n);
        const pageBonus = page.items.reduce((acc, item) => acc + BigInt(item.bonusPaise), 0n);
        const pageNet = pageGross + pageBonus;

        return {
          destinationId,
          workerUserId: principal.userId,
          worker_fee_paise: '0' as const,
          zeroFeeForever: true,
          directDbtOnly: true,
          walletModel: 'NO_WORKER_WALLET' as const,
          settlementRail: 'DIRECT_BANK_DBT' as const,
          totalsScope: 'PAGE' as const,
          totals: {
            grossAmountPaise: pageGross.toString(10),
            bonusPaise: pageBonus.toString(10),
            worker_fee_paise: '0' as const,
            netPayoutPaise: pageNet.toString(10),
          },
          items: cleanItems,
          nextCursor: page.nextCursor,
          limit,
          defaultLimit: PENDING_WORKER_DEFAULT_LIMIT,
          maxLimit: PENDING_WORKER_MAX_LIMIT,
        };
      }

      return {
        destinationId,
        workerUserId: principal.userId,
        worker_fee_paise: '0' as const,
        walletModel: 'NO_WORKER_WALLET' as const,
        settlementRail: 'DIRECT_BANK_DBT' as const,
        items: cleanItems,
        nextCursor: page.nextCursor,
        limit,
        defaultLimit: PENDING_WORKER_DEFAULT_LIMIT,
        maxLimit: PENDING_WORKER_MAX_LIMIT,
      };
    });

    sendOk(res, data);
    return true;
  } catch (err) {
    if (err instanceof RuntimeRoleError) {
      sendErr(res, 503, 'DB_ROLE_UNSAFE', 'Database runtime role is not restricted');
      return true;
    }
    if (err instanceof RuntimeUnavailableError || isPendingDbUnavailable(err)) {
      sendErr(res, 503, 'DB_UNAVAILABLE', 'Database pool is unavailable');
      return true;
    }
    if (err instanceof WorkerFeeInvariantError) {
      sendErr(res, 500, 'WORKER_FEE_INVARIANT_VIOLATION', 'Invalid persisted worker payment data');
      return true;
    }
    if (err instanceof KeysetCursorError) {
      sendErr(res, 400, err.code, err.message);
      return true;
    }
    const pgCode =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code ?? '')
        : '';
    if (pgCode === '22007' || pgCode === '22008' || pgCode === '22P02') {
      sendErr(res, 400, 'INVALID_CURSOR', 'Invalid keyset pagination cursor');
      return true;
    }
    if (pgCode === '42501') {
      sendErr(res, 403, 'FORBIDDEN', 'Database row-level security check failed');
      return true;
    }
    sendErr(res, 500, 'INTERNAL_ERROR', 'Unable to execute pending worker query');
    return true;
  }
}
