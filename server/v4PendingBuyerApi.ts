/**
 * AtithiOps V4 — Hardened Pending Buyer Endpoints (`/api/v1/pending/buyer/*`)
 *
 * Implements the 7 BUYER INTEGRATION_PENDING read endpoints behind strict
 * fail-closed security controls:
 *   - GET /api/v1/pending/buyer/today-shifts            (buyer.home.today-shifts)
 *   - GET /api/v1/pending/buyer/shift-feed              (buyer.home.shift-feed)
 *   - GET /api/v1/pending/buyer/gate/checkouts          (buyer.gate.checkouts)
 *   - GET /api/v1/pending/buyer/gate/supervisor-pad     (buyer.gate.supervisor-pad)
 *   - GET /api/v1/pending/buyer/invoices/payment-status (buyer.invoices.payment-status)
 *   - GET /api/v1/pending/buyer/compliance/records      (buyer.compliance.records)
 *   - GET /api/v1/pending/buyer/compliance/muster-archive (buyer.compliance.muster-archive)
 *
 * Security & Correctness Invariants:
 *   - Zero external dependencies beyond `node:http`.
 *   - Strict 401 UNAUTHENTICATED when session is absent or malformed.
 *   - Strict 403 FORBIDDEN for WORKER, AGENCY, SYSTEM, or any role outside {BUYER, ADMIN}.
 *   - Strict 405 METHOD_NOT_ALLOWED on any non-GET method.
 *   - Strict 503 DB_UNAVAILABLE when `pool` is null/absent or unreachable;
 *     503 DB_ROLE_UNSAFE if current DB role has `rolsuper` or `rolbypassrls`.
 *   - Forced transaction-local isolation: `SET LOCAL ROLE app_runtime`,
 *     `app.tenant_id`, and `app.user_id` via parameterized `set_config(...)`.
 *   - Property-scoped BUYER authorization against `atithi_product_v1.users.property_id`.
 *   - 100% static SQL strings with positional `$1, $2...` parameters only.
 *   - Unsigned BigInt decimal-string serialization for all `*_paise` fields.
 *   - Opaque base64url keyset pagination (`limit` default 25, max 100).
 *   - Zero raw PII (phone, email, Aadhaar, PAN, password hash, raw coordinates) returned.
 */

import type { IncomingMessage, ServerResponse } from 'node:http';

const PENDING_BUYER_PREFIX = '/api/v1/pending/buyer/';
const DB_ROLE_CACHE_TTL_MS = 60_000;
const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;

const STRICT_UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-7][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PG_TIMESTAMPTZ_REGEX =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}(?::?\d{2})?)$/;

export const PENDING_BUYER_ROUTES = {
  TODAY_SHIFTS: '/api/v1/pending/buyer/today-shifts',
  SHIFT_FEED: '/api/v1/pending/buyer/shift-feed',
  GATE_CHECKOUTS: '/api/v1/pending/buyer/gate/checkouts',
  GATE_SUPERVISOR_PAD: '/api/v1/pending/buyer/gate/supervisor-pad',
  INVOICES_PAYMENT_STATUS: '/api/v1/pending/buyer/invoices/payment-status',
  COMPLIANCE_RECORDS: '/api/v1/pending/buyer/compliance/records',
  COMPLIANCE_MUSTER_ARCHIVE: '/api/v1/pending/buyer/compliance/muster-archive',
} as const;

export type PendingBuyerScreenKey =
  | 'buyer.home.today-shifts'
  | 'buyer.home.shift-feed'
  | 'buyer.gate.checkouts'
  | 'buyer.gate.supervisor-pad'
  | 'buyer.invoices.payment-status'
  | 'buyer.compliance.records'
  | 'buyer.compliance.muster-archive';

export interface DbQueryResult<R extends Record<string, unknown> = Record<string, unknown>> {
  readonly rows: readonly R[];
  readonly rowCount?: number | null;
}

export interface DbClient {
  query<R extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values?: readonly unknown[]
  ): Promise<DbQueryResult<R>>;
  release(err?: Error | boolean): void;
}

export interface QueryablePool {
  connect(): Promise<DbClient>;
  query<R extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values?: readonly unknown[]
  ): Promise<DbQueryResult<R>>;
}

export interface PendingBuyerSession {
  readonly userId: string;
  readonly tenantId: string;
  readonly role: string;
  readonly propertyId?: string | null;
}

export type PendingBuyerAuthenticate = (
  req: IncomingMessage
) => Promise<PendingBuyerSession | null | undefined> | PendingBuyerSession | null | undefined;

export interface PendingBuyerApiDeps {
  readonly authenticate: PendingBuyerAuthenticate;
  readonly pool: QueryablePool | null | undefined;
  readonly txRole?: 'app_runtime';
}

interface KeysetCursor {
  readonly v: string;
  readonly id: string;
}

const verifiedRoleCache = new WeakMap<
  QueryablePool,
  { isSafe: boolean; checkedAtMs: number }
>();

export function clearPendingBuyerRoleCache(pool: QueryablePool): void {
  verifiedRoleCache.delete(pool);
}

function sendJson(
  res: ServerResponse,
  status: number,
  payload: unknown,
  extraHeaders?: Readonly<Record<string, string>>
): void {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Cache-Control': 'no-store',
    'Content-Length': body.length,
    ...(extraHeaders ?? {}),
  });
  res.end(body);
}

function sendOk<T>(res: ServerResponse, status: number, data: T): void {
  sendJson(res, status, { ok: true, data });
}

function sendErr(
  res: ServerResponse,
  status: number,
  code: string,
  error: string,
  extraHeaders?: Readonly<Record<string, string>>
): void {
  sendJson(res, status, { ok: false, error, code }, extraHeaders);
}

function sanitizeDbCode(err: unknown, fallback = 'UNKNOWN_ERROR'): string {
  const raw =
    typeof err === 'object' && err !== null && 'code' in err
      ? (err as { code?: unknown }).code
      : undefined;
  return typeof raw === 'string' && /^[A-Z0-9_]{1,32}$/i.test(raw) ? raw : fallback;
}

export function toUnsignedPaiseString(raw: unknown, field = 'amount_paise'): string {
  if (typeof raw === 'bigint') {
    if (raw < 0n) throw new Error(`NEGATIVE_PAISE:${field}`);
    return raw.toString(10);
  }
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || !Number.isSafeInteger(raw) || raw < 0) {
      throw new Error(`UNSAFE_NUMBER_PAISE:${field}`);
    }
    return String(raw);
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) {
      throw new Error(`INVALID_PAISE_STRING:${field}`);
    }
    return BigInt(trimmed).toString(10);
  }
  throw new Error(`INVALID_PAISE_TYPE:${field}`);
}

function encodeCursor(timestampText: string, id: string): string {
  const payload: KeysetCursor = {
    v: timestampText,
    id: id.toLowerCase(),
  };
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

function decodeCursor(
  rawCursor: string
): { ok: true; cursor: KeysetCursor } | { ok: false } {
  if (!rawCursor || rawCursor.length > 256 || !/^[A-Za-z0-9_-]+$/.test(rawCursor)) {
    return { ok: false };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(rawCursor, 'base64url').toString('utf8'));
  } catch {
    return { ok: false };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false };
  }
  const obj = parsed as Record<string, unknown>;
  if (typeof obj.v !== 'string' || typeof obj.id !== 'string') {
    return { ok: false };
  }
  if (!PG_TIMESTAMPTZ_REGEX.test(obj.v) || !STRICT_UUID_REGEX.test(obj.id)) {
    return { ok: false };
  }
  return { ok: true, cursor: { v: obj.v, id: obj.id.toLowerCase() } };
}

function parsePaginationParams(
  searchParams: URLSearchParams
):
  | { ok: true; limit: number; cursor: KeysetCursor | null }
  | { ok: false; code: 'INVALID_LIMIT' | 'INVALID_CURSOR'; error: string } {
  let limit = DEFAULT_LIMIT;
  const rawLimit = searchParams.get('limit')?.trim();
  if (rawLimit !== undefined && rawLimit !== '') {
    if (!/^\d+$/.test(rawLimit)) {
      return { ok: false, code: 'INVALID_LIMIT', error: 'limit must be a positive integer' };
    }
    const parsed = Number(rawLimit);
    if (!Number.isSafeInteger(parsed) || parsed < 1) {
      return { ok: false, code: 'INVALID_LIMIT', error: 'limit must be at least 1' };
    }
    limit = Math.min(parsed, MAX_LIMIT);
  }

  const rawCursor = searchParams.get('cursor')?.trim();
  let cursor: KeysetCursor | null = null;
  if (rawCursor) {
    const decoded = decodeCursor(rawCursor);
    if (!decoded.ok) {
      return { ok: false, code: 'INVALID_CURSOR', error: 'Invalid pagination cursor' };
    }
    cursor = decoded.cursor;
  }

  return { ok: true, limit, cursor };
}

function getIstDayBoundsIso(nowMs = Date.now()): { dayStartIso: string; dayEndIso: string; istDate: string } {
  const istOffsetMs = 330 * 60 * 1000;
  const shifted = new Date(nowMs + istOffsetMs);
  const year = shifted.getUTCFullYear();
  const month = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const day = String(shifted.getUTCDate()).padStart(2, '0');
  const istDate = `${year}-${month}-${day}`;
  const startMs = Date.UTC(year, shifted.getUTCMonth(), shifted.getUTCDate()) - istOffsetMs;
  const endMs = startMs + 24 * 60 * 60 * 1000;
  return {
    dayStartIso: new Date(startMs).toISOString(),
    dayEndIso: new Date(endMs).toISOString(),
    istDate,
  };
}

async function ensureRestrictedDbRole(
  pool: QueryablePool,
  txRole?: 'app_runtime'
): Promise<'ok' | 'unsafe' | 'unavailable'> {
  const nowMs = Date.now();
  const cached = verifiedRoleCache.get(pool);
  if (cached && cached.isSafe && nowMs - cached.checkedAtMs < DB_ROLE_CACHE_TTL_MS) {
    return 'ok';
  }
  try {
    let row: { rolsuper?: unknown; rolbypassrls?: unknown } | undefined;
    if (txRole === 'app_runtime') {
      const client = await pool.connect();
      let releaseErr: Error | undefined;
      try {
        await client.query('BEGIN');
        await client.query('SET LOCAL ROLE app_runtime');
        const q = await client.query<{ rolsuper?: unknown; rolbypassrls?: unknown }>(
          'SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user LIMIT 1'
        );
        row = q.rows[0];
        await client.query('COMMIT');
      } catch {
        try {
          await client.query('ROLLBACK');
        } catch (rbErr) {
          const safeCode = sanitizeDbCode(rbErr, 'ROLLBACK_FAILED');
          releaseErr = rbErr instanceof Error ? rbErr : new Error(safeCode);
          console.warn(`[pending-buyer] ensureRestrictedDbRole rollback failed code=${safeCode}`);
        }
        return 'unavailable';
      } finally {
        client.release(releaseErr);
      }
    } else {
      const q = await pool.query<{ rolsuper?: unknown; rolbypassrls?: unknown }>(
        'SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user LIMIT 1'
      );
      row = q.rows[0];
    }

    if (!row || typeof row.rolsuper !== 'boolean' || typeof row.rolbypassrls !== 'boolean') {
      verifiedRoleCache.set(pool, { isSafe: false, checkedAtMs: nowMs });
      return 'unsafe';
    }
    const isSafe = !row.rolsuper && !row.rolbypassrls;
    verifiedRoleCache.set(pool, { isSafe, checkedAtMs: nowMs });
    return isSafe ? 'ok' : 'unsafe';
  } catch {
    return 'unavailable';
  }
}

async function withIsolatedTenantTx<T>(
  pool: QueryablePool,
  session: { tenantId: string; userId: string },
  txRole: 'app_runtime' | undefined,
  fn: (client: DbClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  let releaseErr: Error | undefined;
  try {
    await client.query('BEGIN');
    if (txRole === 'app_runtime') {
      await client.query('SET LOCAL ROLE app_runtime');
    }
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [session.tenantId]);
    await client.query("SELECT set_config('app.user_id', $1, true)", [session.userId]);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (rbErr) {
      const safeCode = sanitizeDbCode(rbErr, 'ROLLBACK_FAILED');
      releaseErr = rbErr instanceof Error ? rbErr : new Error(safeCode);
      console.warn(`[pending-buyer] transaction rollback failed code=${safeCode}`);
    }
    throw err;
  } finally {
    client.release(releaseErr);
  }
}

async function resolveBuyerScope(
  client: DbClient,
  session: { tenantId: string; userId: string; role: 'BUYER' | 'ADMIN'; sessionPropertyId: string | null },
  requestedPropertyId: string | null
): Promise<
  | { ok: true; buyerUserId: string | null; propertyId: string | null }
  | { ok: false; code: string; error: string }
> {
  if (session.role === 'ADMIN') {
    return {
      ok: true,
      buyerUserId: null,
      propertyId: requestedPropertyId,
    };
  }

  const userRes = await client.query<{ property_id?: unknown; active?: unknown }>(
    `SELECT property_id, active
       FROM atithi_product_v1.users
      WHERE tenant_id = $1::uuid
        AND id = $2::uuid
      LIMIT 1`,
    [session.tenantId, session.userId]
  );

  const userRow = userRes.rows[0];
  if (!userRow || userRow.active !== true) {
    return { ok: false, code: 'FORBIDDEN', error: 'Buyer account is inactive or missing' };
  }

  const dbPropertyId =
    typeof userRow.property_id === 'string' && STRICT_UUID_REGEX.test(userRow.property_id)
      ? userRow.property_id.toLowerCase()
      : null;

  const boundPropertyId = dbPropertyId ?? session.sessionPropertyId;
  if (
    dbPropertyId &&
    session.sessionPropertyId &&
    dbPropertyId !== session.sessionPropertyId
  ) {
    return { ok: false, code: 'PROPERTY_SCOPE_MISMATCH', error: 'Session property binding mismatch' };
  }

  if (requestedPropertyId && boundPropertyId && requestedPropertyId !== boundPropertyId) {
    return {
      ok: false,
      code: 'PROPERTY_SCOPE_MISMATCH',
      error: 'Requested property is outside buyer property scope',
    };
  }

  return {
    ok: true,
    buyerUserId: session.userId,
    propertyId: requestedPropertyId ?? boundPropertyId,
  };
}

function resolveRouteScreenKey(pathname: string): PendingBuyerScreenKey | null {
  switch (pathname) {
    case PENDING_BUYER_ROUTES.TODAY_SHIFTS:
      return 'buyer.home.today-shifts';
    case PENDING_BUYER_ROUTES.SHIFT_FEED:
      return 'buyer.home.shift-feed';
    case PENDING_BUYER_ROUTES.GATE_CHECKOUTS:
      return 'buyer.gate.checkouts';
    case PENDING_BUYER_ROUTES.GATE_SUPERVISOR_PAD:
      return 'buyer.gate.supervisor-pad';
    case PENDING_BUYER_ROUTES.INVOICES_PAYMENT_STATUS:
      return 'buyer.invoices.payment-status';
    case PENDING_BUYER_ROUTES.COMPLIANCE_RECORDS:
      return 'buyer.compliance.records';
    case PENDING_BUYER_ROUTES.COMPLIANCE_MUSTER_ARCHIVE:
      return 'buyer.compliance.muster-archive';
    default:
      return null;
  }
}

export async function handlePendingBuyerRequest(
  req: IncomingMessage,
  res: ServerResponse,
  deps: PendingBuyerApiDeps
): Promise<boolean> {
  const urlObj = new URL(req.url ?? '/', 'http://localhost');
  const pathname = urlObj.pathname;

  if (!pathname.startsWith(PENDING_BUYER_PREFIX)) {
    return false;
  }

  const screenKey = resolveRouteScreenKey(pathname);
  if (!screenKey) {
    sendErr(res, 404, 'NOT_FOUND', 'Pending buyer route not found');
    return true;
  }

  if (req.method !== 'GET') {
    sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET is allowed for pending buyer endpoints', {
      Allow: 'GET',
    });
    return true;
  }

  let rawSession: PendingBuyerSession | null | undefined;
  try {
    rawSession = await deps.authenticate(req);
  } catch {
    rawSession = null;
  }

  if (
    !rawSession ||
    typeof rawSession.tenantId !== 'string' ||
    typeof rawSession.userId !== 'string' ||
    !STRICT_UUID_REGEX.test(rawSession.tenantId) ||
    !STRICT_UUID_REGEX.test(rawSession.userId)
  ) {
    sendErr(res, 401, 'UNAUTHENTICATED', 'Valid authenticated session is required');
    return true;
  }

  if (rawSession.role !== 'BUYER' && rawSession.role !== 'ADMIN') {
    sendErr(res, 403, 'FORBIDDEN', 'Only BUYER or ADMIN roles may access buyer endpoints');
    return true;
  }

  const tenantId = rawSession.tenantId.toLowerCase();
  const userId = rawSession.userId.toLowerCase();
  const role: 'BUYER' | 'ADMIN' = rawSession.role;
  const rawSessionProp = rawSession.propertyId;
  if (
    rawSessionProp !== undefined &&
    rawSessionProp !== null &&
    (typeof rawSessionProp !== 'string' || !STRICT_UUID_REGEX.test(rawSessionProp))
  ) {
    sendErr(res, 401, 'UNAUTHENTICATED', 'Session property claim is malformed');
    return true;
  }
  const sessionPropertyId = rawSessionProp ? rawSessionProp.toLowerCase() : null;

  const rawPropertyParam = urlObj.searchParams.get('propertyId')?.trim();
  let requestedPropertyId: string | null = null;
  if (rawPropertyParam) {
    if (!STRICT_UUID_REGEX.test(rawPropertyParam)) {
      sendErr(res, 400, 'INVALID_PROPERTY_ID', 'propertyId must be a valid UUID');
      return true;
    }
    requestedPropertyId = rawPropertyParam.toLowerCase();
  }

  const pagination = parsePaginationParams(urlObj.searchParams);
  if (!pagination.ok) {
    sendErr(res, 400, pagination.code, pagination.error);
    return true;
  }

  const pool = deps.pool;
  if (!pool) {
    sendErr(res, 503, 'DB_UNAVAILABLE', 'Database pool is not configured');
    return true;
  }

  const roleStatus = await ensureRestrictedDbRole(pool, deps.txRole);
  if (roleStatus === 'unsafe') {
    sendErr(res, 503, 'DB_ROLE_UNSAFE', 'Database role must not have superuser or BYPASSRLS');
    return true;
  }
  if (roleStatus === 'unavailable') {
    sendErr(res, 503, 'DB_UNAVAILABLE', 'Database role probe failed');
    return true;
  }

  const { limit, cursor } = pagination;
  const cursorV = cursor ? cursor.v : null;
  const cursorId = cursor ? cursor.id : null;

  try {
    const outcome = await withIsolatedTenantTx(
      pool,
      { tenantId, userId },
      deps.txRole,
      async (client) => {
        const scope = await resolveBuyerScope(
          client,
          { tenantId, userId, role, sessionPropertyId },
          requestedPropertyId
        );
        if (!scope.ok) {
          return { kind: 'FORBIDDEN' as const, code: scope.code, error: scope.error };
        }

        if (screenKey === 'buyer.home.today-shifts') {
          const { dayStartIso, dayEndIso, istDate } = getIstDayBoundsIso();
          const q = await client.query(
            `SELECT b.id,
                    b.property_id,
                    b.title,
                    b.role_code,
                    b.headcount::int AS headcount,
                    b.status,
                    b.starts_at::text AS starts_at_text,
                    b.ends_at::text AS ends_at_text,
                    COALESCE(agg.assigned_count, 0)::int AS assigned_count,
                    COALESCE(agg.checked_in_count, 0)::int AS checked_in_count,
                    COALESCE(agg.checked_out_count, 0)::int AS checked_out_count
               FROM atithi_product_v1.bookings b
               LEFT JOIN LATERAL (
                 SELECT COUNT(DISTINCT CASE WHEN a.status IN ('OFFERED', 'ACCEPTED') THEN a.id END)::int AS assigned_count,
                        COUNT(DISTINCT CASE WHEN ae.event_type = 'CHECK_IN' THEN a.id END)::int AS checked_in_count,
                        COUNT(DISTINCT CASE WHEN ae.event_type = 'CHECK_OUT' THEN a.id END)::int AS checked_out_count
                   FROM atithi_product_v1.assignments a
                   LEFT JOIN atithi_product_v1.attendance_events ae
                     ON ae.tenant_id = a.tenant_id
                    AND ae.booking_id = a.booking_id
                    AND ae.assignment_id = a.id
                  WHERE a.tenant_id = b.tenant_id
                    AND a.booking_id = b.id
               ) agg ON true
              WHERE b.tenant_id = $1::uuid
                AND ($2::uuid IS NULL OR b.buyer_user_id = $2::uuid)
                AND ($3::uuid IS NULL OR b.property_id = $3::uuid)
                AND b.ends_at >= $4::timestamptz
                AND b.starts_at < $5::timestamptz
                AND ($6::timestamptz IS NULL OR (b.starts_at, b.id) > ($6::timestamptz, $7::uuid))
              ORDER BY b.starts_at ASC, b.id ASC
              LIMIT $8::int`,
            [
              tenantId,
              scope.buyerUserId,
              scope.propertyId,
              dayStartIso,
              dayEndIso,
              cursorV,
              cursorId,
              limit + 1,
            ]
          );

          const hasMore = q.rows.length > limit;
          const page = hasMore ? q.rows.slice(0, limit) : q.rows;
          const last = page[page.length - 1];
          const nextCursor =
            hasMore && last
              ? encodeCursor(String(last.starts_at_text), String(last.id))
              : null;

          return {
            kind: 'OK' as const,
            data: {
              screenKey,
              istDate,
              limit,
              hasMore,
              nextCursor,
              items: page.map((r) => ({
                bookingId: String(r.id).toLowerCase(),
                propertyId: String(r.property_id).toLowerCase(),
                title: String(r.title),
                roleCode: String(r.role_code),
                headcount: Number(r.headcount ?? 0),
                status: String(r.status),
                startsAt: String(r.starts_at_text),
                endsAt: String(r.ends_at_text),
                assignedCount: Number(r.assigned_count ?? 0),
                checkedInCount: Number(r.checked_in_count ?? 0),
                checkedOutCount: Number(r.checked_out_count ?? 0),
              })),
            },
          };
        }

        if (screenKey === 'buyer.home.shift-feed') {
          const q = await client.query(
            `SELECT b.id,
                    b.property_id,
                    b.title,
                    b.role_code,
                    b.headcount::int AS headcount,
                    b.status,
                    b.starts_at::text AS starts_at_text,
                    b.ends_at::text AS ends_at_text,
                    b.created_at::text AS created_at_text,
                    COALESCE(agg.checked_in_count, 0)::int AS checked_in_count,
                    COALESCE(agg.checked_out_count, 0)::int AS checked_out_count
               FROM atithi_product_v1.bookings b
               LEFT JOIN LATERAL (
                 SELECT COUNT(DISTINCT CASE WHEN ae.event_type = 'CHECK_IN' THEN ae.assignment_id END)::int AS checked_in_count,
                        COUNT(DISTINCT CASE WHEN ae.event_type = 'CHECK_OUT' THEN ae.assignment_id END)::int AS checked_out_count
                   FROM atithi_product_v1.attendance_events ae
                  WHERE ae.tenant_id = b.tenant_id
                    AND ae.booking_id = b.id
               ) agg ON true
              WHERE b.tenant_id = $1::uuid
                AND ($2::uuid IS NULL OR b.buyer_user_id = $2::uuid)
                AND ($3::uuid IS NULL OR b.property_id = $3::uuid)
                AND ($4::timestamptz IS NULL OR (b.created_at, b.id) < ($4::timestamptz, $5::uuid))
              ORDER BY b.created_at DESC, b.id DESC
              LIMIT $6::int`,
            [tenantId, scope.buyerUserId, scope.propertyId, cursorV, cursorId, limit + 1]
          );

          const hasMore = q.rows.length > limit;
          const page = hasMore ? q.rows.slice(0, limit) : q.rows;
          const last = page[page.length - 1];
          const nextCursor =
            hasMore && last
              ? encodeCursor(String(last.created_at_text), String(last.id))
              : null;

          return {
            kind: 'OK' as const,
            data: {
              screenKey,
              limit,
              hasMore,
              nextCursor,
              items: page.map((r) => ({
                bookingId: String(r.id).toLowerCase(),
                propertyId: String(r.property_id).toLowerCase(),
                title: String(r.title),
                roleCode: String(r.role_code),
                headcount: Number(r.headcount ?? 0),
                status: String(r.status),
                startsAt: String(r.starts_at_text),
                endsAt: String(r.ends_at_text),
                createdAt: String(r.created_at_text),
                checkedInCount: Number(r.checked_in_count ?? 0),
                checkedOutCount: Number(r.checked_out_count ?? 0),
              })),
            },
          };
        }

        if (screenKey === 'buyer.gate.checkouts') {
          const q = await client.query(
            `SELECT ae.id,
                    ae.booking_id,
                    b.property_id,
                    ae.assignment_id,
                    a.seat_no::int AS seat_no,
                    a.worker_id,
                    ae.event_type,
                    ae.recorded_at::text AS recorded_at_text
               FROM atithi_product_v1.attendance_events ae
               JOIN atithi_product_v1.assignments a
                 ON a.tenant_id = ae.tenant_id
                AND a.booking_id = ae.booking_id
                AND a.id = ae.assignment_id
               JOIN atithi_product_v1.bookings b
                 ON b.tenant_id = ae.tenant_id
                AND b.id = ae.booking_id
              WHERE ae.tenant_id = $1::uuid
                AND ($2::uuid IS NULL OR b.buyer_user_id = $2::uuid)
                AND ($3::uuid IS NULL OR b.property_id = $3::uuid)
                AND ae.event_type IN ('CHECK_IN', 'CHECK_OUT')
                AND ($4::timestamptz IS NULL OR (ae.recorded_at, ae.id) < ($4::timestamptz, $5::uuid))
              ORDER BY ae.recorded_at DESC, ae.id DESC
              LIMIT $6::int`,
            [tenantId, scope.buyerUserId, scope.propertyId, cursorV, cursorId, limit + 1]
          );

          const hasMore = q.rows.length > limit;
          const page = hasMore ? q.rows.slice(0, limit) : q.rows;
          const last = page[page.length - 1];
          const nextCursor =
            hasMore && last
              ? encodeCursor(String(last.recorded_at_text), String(last.id))
              : null;

          return {
            kind: 'OK' as const,
            data: {
              screenKey,
              limit,
              hasMore,
              nextCursor,
              items: page.map((r) => ({
                eventId: String(r.id).toLowerCase(),
                bookingId: String(r.booking_id).toLowerCase(),
                propertyId: String(r.property_id).toLowerCase(),
                assignmentId: String(r.assignment_id).toLowerCase(),
                seatNo: Number(r.seat_no ?? 0),
                workerId: String(r.worker_id).toLowerCase(),
                eventType: String(r.event_type),
                recordedAt: String(r.recorded_at_text),
              })),
            },
          };
        }

        if (screenKey === 'buyer.gate.supervisor-pad') {
          const q = await client.query(
            `SELECT b.id,
                    b.property_id,
                    b.title,
                    b.role_code,
                    b.headcount::int AS headcount,
                    b.status AS booking_status,
                    b.starts_at::text AS starts_at_text,
                    b.ends_at::text AS ends_at_text,
                    COALESCE(agg.checked_in_count, 0)::int AS checked_in_count,
                    COALESCE(agg.checked_out_count, 0)::int AS checked_out_count,
                    fsc.status AS close_status,
                    COALESCE(fsc.approved_headcount, 0)::int AS approved_headcount
               FROM atithi_product_v1.bookings b
               LEFT JOIN LATERAL (
                 SELECT COUNT(DISTINCT CASE WHEN ae.event_type = 'CHECK_IN' THEN ae.assignment_id END)::int AS checked_in_count,
                        COUNT(DISTINCT CASE WHEN ae.event_type = 'CHECK_OUT' THEN ae.assignment_id END)::int AS checked_out_count
                   FROM atithi_product_v1.attendance_events ae
                  WHERE ae.tenant_id = b.tenant_id
                    AND ae.booking_id = b.id
               ) agg ON true
               LEFT JOIN LATERAL (
                 SELECT fc.status, fc.approved_headcount
                   FROM atithi_product_v1.finance_shift_closes fc
                  WHERE fc.tenant_id = b.tenant_id
                    AND fc.booking_id = b.id
                  ORDER BY fc.created_at DESC, fc.id DESC
                  LIMIT 1
               ) fsc ON true
              WHERE b.tenant_id = $1::uuid
                AND ($2::uuid IS NULL OR b.buyer_user_id = $2::uuid)
                AND ($3::uuid IS NULL OR b.property_id = $3::uuid)
                AND ($4::timestamptz IS NULL OR (b.starts_at, b.id) < ($4::timestamptz, $5::uuid))
              ORDER BY b.starts_at DESC, b.id DESC
              LIMIT $6::int`,
            [tenantId, scope.buyerUserId, scope.propertyId, cursorV, cursorId, limit + 1]
          );

          const hasMore = q.rows.length > limit;
          const page = hasMore ? q.rows.slice(0, limit) : q.rows;
          const last = page[page.length - 1];
          const nextCursor =
            hasMore && last
              ? encodeCursor(String(last.starts_at_text), String(last.id))
              : null;

          return {
            kind: 'OK' as const,
            data: {
              screenKey,
              limit,
              hasMore,
              nextCursor,
              items: page.map((r) => {
                const checkedInCount = Number(r.checked_in_count ?? 0);
                const checkedOutCount = Number(r.checked_out_count ?? 0);
                return {
                  bookingId: String(r.id).toLowerCase(),
                  propertyId: String(r.property_id).toLowerCase(),
                  title: String(r.title),
                  roleCode: String(r.role_code),
                  headcount: Number(r.headcount ?? 0),
                  bookingStatus: String(r.booking_status),
                  startsAt: String(r.starts_at_text),
                  endsAt: String(r.ends_at_text),
                  checkedInCount,
                  checkedOutCount,
                  onFloorCount: Math.max(0, checkedInCount - checkedOutCount),
                  closeStatus: r.close_status ? String(r.close_status) : null,
                  approvedHeadcount: Number(r.approved_headcount ?? 0),
                };
              }),
            },
          };
        }

        if (screenKey === 'buyer.invoices.payment-status') {
          const q = await client.query(
            `SELECT gi.id,
                    gi.booking_id,
                    b.property_id,
                    gi.invoice_number,
                    gi.fy_code,
                    gi.sac_code,
                    gi.taxable_paise::text AS taxable_paise,
                    gi.gst_paise::text AS gst_paise,
                    gi.total_paise::text AS total_paise,
                    gi.issue_date::text AS issue_date_text,
                    gi.created_at::text AS created_at_text,
                    COALESCE(adj.credit_note_paise, 0)::text AS credit_note_paise,
                    COALESCE(adj.debit_note_paise, 0)::text AS debit_note_paise,
                    COALESCE(fsc.status, 'PENDING') AS payment_status
               FROM atithi_product_v1.gst_invoices gi
               LEFT JOIN atithi_product_v1.bookings b
                 ON b.tenant_id = gi.tenant_id
                AND b.id = gi.booking_id
               LEFT JOIN LATERAL (
                 SELECT COALESCE(SUM(CASE WHEN n.note_kind = 'CN' THEN n.amount_paise ELSE 0 END), 0) AS credit_note_paise,
                        COALESCE(SUM(CASE WHEN n.note_kind = 'DN' THEN n.amount_paise ELSE 0 END), 0) AS debit_note_paise
                   FROM atithi_product_v1.gst_adjustment_notes n
                  WHERE n.tenant_id = gi.tenant_id
                    AND n.invoice_id = gi.id
               ) adj ON true
               LEFT JOIN LATERAL (
                 SELECT fc.status
                   FROM atithi_product_v1.finance_shift_closes fc
                  WHERE fc.tenant_id = gi.tenant_id
                    AND fc.booking_id = gi.booking_id
                  ORDER BY fc.created_at DESC, fc.id DESC
                  LIMIT 1
               ) fsc ON true
              WHERE gi.tenant_id = $1::uuid
                AND ($2::uuid IS NULL OR gi.org_user_id = $2::uuid OR b.buyer_user_id = $2::uuid)
                AND ($3::uuid IS NULL OR b.property_id = $3::uuid)
                AND ($4::timestamptz IS NULL OR (gi.created_at, gi.id) < ($4::timestamptz, $5::uuid))
              ORDER BY gi.created_at DESC, gi.id DESC
              LIMIT $6::int`,
            [tenantId, scope.buyerUserId, scope.propertyId, cursorV, cursorId, limit + 1]
          );

          const hasMore = q.rows.length > limit;
          const page = hasMore ? q.rows.slice(0, limit) : q.rows;
          const last = page[page.length - 1];
          const nextCursor =
            hasMore && last
              ? encodeCursor(String(last.created_at_text), String(last.id))
              : null;

          return {
            kind: 'OK' as const,
            data: {
              screenKey,
              limit,
              hasMore,
              nextCursor,
              items: page.map((r) => ({
                invoiceId: String(r.id).toLowerCase(),
                bookingId: r.booking_id ? String(r.booking_id).toLowerCase() : null,
                propertyId: r.property_id ? String(r.property_id).toLowerCase() : null,
                invoiceNumber: String(r.invoice_number),
                fyCode: String(r.fy_code),
                sacCode: String(r.sac_code),
                taxable_paise: toUnsignedPaiseString(r.taxable_paise, 'taxable_paise'),
                gst_paise: toUnsignedPaiseString(r.gst_paise, 'gst_paise'),
                total_paise: toUnsignedPaiseString(r.total_paise, 'total_paise'),
                credit_note_paise: toUnsignedPaiseString(r.credit_note_paise ?? '0', 'credit_note_paise'),
                debit_note_paise: toUnsignedPaiseString(r.debit_note_paise ?? '0', 'debit_note_paise'),
                issueDate: String(r.issue_date_text),
                paymentStatus: String(r.payment_status),
                createdAt: String(r.created_at_text),
              })),
            },
          };
        }

        if (screenKey === 'buyer.compliance.records') {
          const q = await client.query(
            `SELECT d.id,
                    d.agency_user_id,
                    d.doc_type,
                    d.ref_masked,
                    d.expiry_date::text AS expiry_date_text,
                    COALESCE(rev.decision, d.status) AS effective_status,
                    d.created_at::text AS created_at_text
               FROM atithi_product_v1.agency_compliance_docs d
               LEFT JOIN LATERAL (
                 SELECT r.decision
                   FROM atithi_product_v1.agency_compliance_doc_reviews r
                  WHERE r.tenant_id = d.tenant_id
                    AND r.doc_id = d.id
                  ORDER BY r.reviewed_at DESC, r.id DESC
                  LIMIT 1
               ) rev ON true
              WHERE d.tenant_id = $1::uuid
                AND (
                  ($2::uuid IS NULL AND $3::uuid IS NULL)
                  OR EXISTS (
                    SELECT 1
                      FROM atithi_product_v1.bookings b
                      JOIN atithi_product_v1.shift_quotes sq
                        ON sq.tenant_id = b.tenant_id
                       AND sq.booking_id = b.id
                     WHERE b.tenant_id = d.tenant_id
                       AND sq.agency_user_id = d.agency_user_id
                       AND ($2::uuid IS NULL OR b.buyer_user_id = $2::uuid)
                       AND ($3::uuid IS NULL OR b.property_id = $3::uuid)
                  )
                )
                AND ($4::timestamptz IS NULL OR (d.created_at, d.id) < ($4::timestamptz, $5::uuid))
              ORDER BY d.created_at DESC, d.id DESC
              LIMIT $6::int`,
            [tenantId, scope.buyerUserId, scope.propertyId, cursorV, cursorId, limit + 1]
          );

          const hasMore = q.rows.length > limit;
          const page = hasMore ? q.rows.slice(0, limit) : q.rows;
          const last = page[page.length - 1];
          const nextCursor =
            hasMore && last
              ? encodeCursor(String(last.created_at_text), String(last.id))
              : null;

          return {
            kind: 'OK' as const,
            data: {
              screenKey,
              limit,
              hasMore,
              nextCursor,
              items: page.map((r) => ({
                docId: String(r.id).toLowerCase(),
                agencyUserId: String(r.agency_user_id).toLowerCase(),
                docType: String(r.doc_type),
                refMasked: String(r.ref_masked),
                expiryDate: String(r.expiry_date_text),
                effectiveStatus: String(r.effective_status),
                createdAt: String(r.created_at_text),
              })),
            },
          };
        }

        // buyer.compliance.muster-archive
        const q = await client.query(
          `SELECT fsc.id,
                  fsc.booking_id,
                  b.property_id,
                  b.title,
                  b.role_code,
                  fsc.approved_headcount::int AS approved_headcount,
                  fsc.verified_completed_count::int AS verified_completed_count,
                  fsc.attendance_evidence_fingerprint,
                  fsc.status,
                  fsc.created_at::text AS created_at_text
             FROM atithi_product_v1.finance_shift_closes fsc
             JOIN atithi_product_v1.bookings b
               ON b.tenant_id = fsc.tenant_id
              AND b.id = fsc.booking_id
            WHERE fsc.tenant_id = $1::uuid
              AND ($2::uuid IS NULL OR b.buyer_user_id = $2::uuid)
              AND ($3::uuid IS NULL OR b.property_id = $3::uuid)
              AND ($4::timestamptz IS NULL OR (fsc.created_at, fsc.id) < ($4::timestamptz, $5::uuid))
            ORDER BY fsc.created_at DESC, fsc.id DESC
            LIMIT $6::int`,
          [tenantId, scope.buyerUserId, scope.propertyId, cursorV, cursorId, limit + 1]
        );

        const hasMore = q.rows.length > limit;
        const page = hasMore ? q.rows.slice(0, limit) : q.rows;
        const last = page[page.length - 1];
        const nextCursor =
          hasMore && last
            ? encodeCursor(String(last.created_at_text), String(last.id))
            : null;

        return {
          kind: 'OK' as const,
          data: {
            screenKey,
            limit,
            hasMore,
            nextCursor,
            items: page.map((r) => ({
              musterId: String(r.id).toLowerCase(),
              bookingId: String(r.booking_id).toLowerCase(),
              propertyId: String(r.property_id).toLowerCase(),
              title: String(r.title),
              roleCode: String(r.role_code),
              approvedHeadcount: Number(r.approved_headcount ?? 0),
              verifiedCompletedCount:
                r.verified_completed_count === null || r.verified_completed_count === undefined
                  ? null
                  : Number(r.verified_completed_count),
              evidenceFingerprint: r.attendance_evidence_fingerprint
                ? String(r.attendance_evidence_fingerprint)
                : null,
              status: String(r.status),
              createdAt: String(r.created_at_text),
            })),
          },
        };
      }
    );

    if (outcome.kind === 'FORBIDDEN') {
      sendErr(res, 403, outcome.code, outcome.error);
      return true;
    }

    sendOk(res, 200, outcome.data);
    return true;
  } catch (err) {
    const safeCode = sanitizeDbCode(err, 'INTERNAL_ERROR');
    console.error(`[pending-buyer] query failed route=${screenKey} code=${safeCode}`);
    sendErr(res, 500, 'INTERNAL_ERROR', 'Unable to process pending buyer request');
    return true;
  }
}
