/**
 * AtithiOps V14.62 — Wave K Live Portal Read-Views (`B1`, `B4`, `B11`, `C1`, `C8`,
 * `W-01`, `W-02`, `W-08`) mounted under `/api/v1/portals/*`.
 *
 * Security & Compliance Guarantees:
 *   - Strictly READ-ONLY `GET` endpoints (non-GET -> 405 METHOD_NOT_ALLOWED).
 *   - ZERO new migrations — reads exclusively from existing forced-RLS tables in 001..013.
 *   - Durable product session ONLY, resolved by `authenticateProductRequest` (PACK-W81 cookie-auth parity):
 *       * HttpOnly `__Host-ao_session` cookie session (browser BUYER/AGENCY/WORKER/ADMIN sessions), with
 *         strict same-Origin + session-bound `X-CSRF-Token` verification on any state-changing method
 *         (-> 403 ORIGIN_FORBIDDEN / CSRF_INVALID), and
 *       * optional `Authorization: Bearer <product-v1 token>` fallback for non-browser API clients.
 *       Missing, malformed, expired, idle-timed-out, role-changed or revoked sessions fail closed (401).
 *   - Strict role isolation (`BUYER`/`ADMIN`, `AGENCY`/`ADMIN`, `WORKER`/`ADMIN`); cross-role -> 403.
 *   - 60s TTL restricted DB role guard (`!rolsuper && !rolbypassrls` -> 503 DB_ROLE_UNSAFE).
 *   - Forced-RLS tenant-scoped transactions (`withTenantTx`).
 *   - Microsecond-safe keyset cursors (`created_at::text`, `starts_at::text`, `shift_start::text`).
 *   - Zero fabricated ratings/rupees/wallets, `workerFeePaise: 0`, `walletBalanceSupported: false`,
 *     zero raw GPS/PII/other worker identifiers.
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import { withTenantTx, type QueryablePool } from './db';
import { setMethodAllowHeader } from './v4MethodAllowHeader';
import {
  buildKeysetClause,
  encodeKeysetCursor,
  parseKeysetParams,
  type KeysetColumnSpec,
} from './keyset';
import {
  authenticateProductRequest,
  type ProductApiContext,
  type ProductRole,
} from './productApi';

const WAVE_K_PREFIX = '/api/v1/portals/';
export const WAVE_K_DB_ROLE_CACHE_TTL_MS = 60_000;
export const WORKER_EARNINGS_NOTE =
  'Disbursement amounts & FY TDS threshold tracking pending live RazorpayX/CA';
export const WORKER_SHIFT_VENUE_NOTE =
  'Coarse venue briefing only — exact gate pass issued separately before shift';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface WaveKApiContext {
  pool: QueryablePool | null;
  productApiCtx: ProductApiContext;
  txRole?: 'app_runtime';
}

interface WaveKPrincipal {
  userId: string;
  tenantId: string;
  role: ProductRole;
}

const verifiedRoleCache = new WeakMap<
  QueryablePool,
  { isSafe: boolean; checkedAtMs: number }
>();

export function clearWaveKRestrictedDbRoleCacheForPool(pool: QueryablePool): void {
  verifiedRoleCache.delete(pool);
}

const BOOKING_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'b.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
  startsAt: { sqlExpr: 'b.starts_at', pgType: 'timestamptz', defaultDir: 'asc' },
  status: { sqlExpr: 'b.status', pgType: 'text', defaultDir: 'asc' },
};

const WORKER_SHIFT_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  shiftStart: { sqlExpr: 'wsa.shift_start', pgType: 'timestamptz', defaultDir: 'asc' },
  createdAt: { sqlExpr: 'wsa.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
};

class KeysetCursorError extends Error {
  constructor() {
    super('Invalid pagination cursor');
  }
}

async function runKeysetQuery<T>(hasCursor: boolean, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    const pgCode =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code ?? '')
        : '';
    if (hasCursor && pgCode === '22007') {
      throw new KeysetCursorError();
    }
    throw err;
  }
}

function toSafeInt(val: unknown): number {
  const n = Number(val ?? 0);
  if (!Number.isSafeInteger(n)) {
    throw new Error('SQL integer aggregate exceeded safe integer bounds');
  }
  return n;
}

function parseIsoTimestamp(val: unknown): string {
  if (val instanceof Date) return val.toISOString();
  return String(val ?? '');
}

function cursorValueForRow(
  sortKey: string,
  row: Record<string, unknown>,
  map: Record<string, string>
): string {
  const col = map[sortKey] ?? 'created_at_cursor';
  const raw = row[col];
  if (raw instanceof Date) {
    throw new Error(`Timestamp cursor column "${col}" must be selected as ::text to preserve microseconds`);
  }
  return String(raw ?? '');
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Cache-Control': 'no-store',
    'Content-Length': body.length,
  });
  res.end(body);
}

function sendOk<T>(res: ServerResponse, data: T): void {
  sendJson(res, 200, { ok: true, data });
}

function sendErr(res: ServerResponse, status: number, code: string, error: string): void {
  sendJson(res, status, { ok: false, error, code });
}

/**
 * PACK-W81: Cookie-auth parity with `server/attendanceCoverageApi.ts`.
 *
 * Delegates entirely to `authenticateProductRequest`, which accepts BOTH the HttpOnly
 * `__Host-ao_session` product cookie session (strict same-Origin + session-bound CSRF on
 * state-changing methods) and an optional `Authorization: Bearer` fallback, and which
 * re-validates durable session state (revoked / idle-timed-out / absolutely-expired /
 * deactivated user / role-changed) against the repository on every request.
 *
 * Fail-closed contract: returns `null` after writing the response — `403` for CSRF/Origin
 * rejections, `401` for every other unauthenticated outcome. Never falls back to an
 * unauthenticated principal.
 */
async function resolveProductPrincipal(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: WaveKApiContext
): Promise<WaveKPrincipal | null> {
  if (!ctx.productApiCtx.productSessionSecret) {
    sendErr(res, 401, 'UNAUTHORIZED', 'Verified product session required');
    return null;
  }
  const auth = await authenticateProductRequest(req, ctx.productApiCtx);
  if (!auth.ok) {
    if (auth.status === 403) {
      sendErr(res, 403, auth.error, auth.reason ?? 'Cross-origin or CSRF check failed');
      return null;
    }
    sendErr(res, 401, auth.error, auth.reason ?? 'Verified product session required');
    return null;
  }
  return {
    userId: auth.claims.sub.toLowerCase(),
    tenantId: auth.claims.tenantId.toLowerCase(),
    role: auth.claims.role,
  };
}

async function ensureRestrictedDbRole(
  pool: QueryablePool,
  txRole?: 'app_runtime'
): Promise<boolean> {
  const now = Date.now();
  const cached = verifiedRoleCache.get(pool);
  if (cached && now - cached.checkedAtMs < WAVE_K_DB_ROLE_CACHE_TTL_MS) {
    return cached.isSafe;
  }
  try {
    let row: { rolsuper?: unknown; rolbypassrls?: unknown } | undefined;
    if (txRole === 'app_runtime') {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('SET LOCAL ROLE app_runtime');
        const q = await client.query(
          `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user LIMIT 1`
        );
        row = q.rows[0] as { rolsuper?: unknown; rolbypassrls?: unknown } | undefined;
        await client.query('COMMIT');
      } catch {
        try {
          await client.query('ROLLBACK');
        } catch (rbErr: unknown) {
          const rawCode =
            typeof rbErr === 'object' && rbErr !== null && 'code' in rbErr
              ? (rbErr as { code?: unknown }).code
              : undefined;
          const safeCode =
            typeof rawCode === 'string' && /^[A-Z0-9_]{1,32}$/i.test(rawCode)
              ? rawCode
              : 'UNKNOWN_ERROR';
          console.warn(`[waveKApi] DB role check ROLLBACK failed code=${safeCode}`);
        }
        return false;
      } finally {
        client.release();
      }
    } else {
      const q = await pool.query(
        `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user LIMIT 1`
      );
      row = q.rows[0] as { rolsuper?: unknown; rolbypassrls?: unknown } | undefined;
    }
    const isSafe = Boolean(row && row.rolsuper === false && row.rolbypassrls === false);
    verifiedRoleCache.set(pool, { isSafe, checkedAtMs: now });
    return isSafe;
  } catch {
    return false;
  }
}

async function requireSafePool(
  res: ServerResponse,
  ctx: WaveKApiContext
): Promise<QueryablePool | null> {
  if (!ctx.pool) {
    sendErr(res, 503, 'DATABASE_UNAVAILABLE', 'PostgreSQL database is not configured');
    return null;
  }
  const safe = await ensureRestrictedDbRole(ctx.pool, ctx.txRole);
  if (!safe) {
    sendErr(res, 503, 'DB_ROLE_UNSAFE', 'Database connection must use a restricted non-superuser role');
    return null;
  }
  return ctx.pool;
}

function mapPgError(err: unknown): { status: number; code: string; error: string } {
  const pgCode =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code ?? '')
      : '';
  if (pgCode === '42501') {
    return { status: 403, code: 'FORBIDDEN', error: 'Database permission denied' };
  }
  return { status: 500, code: 'INTERNAL_ERROR', error: 'Unable to load portal read-view' };
}

function isAllowedRole(role: ProductRole, allowed: readonly ProductRole[]): boolean {
  return allowed.includes(role);
}

async function lookupBuyerPropertyId(
  client: { query: (sql: string, params?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }> },
  userId: string
): Promise<string | null> {
  const q = await client.query(
    `SELECT property_id FROM atithi_product_v1.users WHERE id = $1::uuid LIMIT 1`,
    [userId]
  );
  const val = q.rows[0]?.property_id;
  return val ? String(val) : null;
}

export async function handleWaveKRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: WaveKApiContext
): Promise<boolean> {
  const method = req.method ?? 'GET';
  const rawUrl = req.url ?? '/';
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl, 'http://127.0.0.1');
  } catch {
    sendErr(res, 400, 'INVALID_URL', 'Invalid request URL');
    return true;
  }
  const pathname = parsedUrl.pathname;
  if (!pathname.startsWith(WAVE_K_PREFIX)) {
    return false;
  }

  // PACK-W81: cookie session or Bearer fallback; resolver already answered on failure.
  // Runs BEFORE the 405 method guard so a cookie-authenticated state-changing request lacking
  // Origin/CSRF is rejected 403 (never silently treated as a read-only 405).
  const principal = await resolveProductPrincipal(req, res, ctx);
  if (!principal) return true;

  const subPath = pathname.slice(WAVE_K_PREFIX.length);
  const segments = subPath.split('/').filter(Boolean);
  const portal = segments[0] ?? '';
  const resource = segments[1] ?? '';
  const resourceId = segments[2] ?? '';

  const isBuyerBanquets = segments.length === 2 && portal === 'buyer' && resource === 'banquets';
  const isBuyerFill = segments.length === 2 && portal === 'buyer' && resource === 'fill-status';
  const isBuyerReliability =
    segments.length === 2 && portal === 'buyer' && resource === 'agency-reliability';
  const isAgencyBookings = segments.length === 2 && portal === 'agency' && resource === 'bookings';
  const isAgencyRepeat =
    segments.length === 2 && portal === 'agency' && resource === 'repeat-metrics';
  const isWorkerShifts = segments.length === 2 && portal === 'worker' && resource === 'shifts';
  const isWorkerShiftDetail =
    segments.length === 3 && portal === 'worker' && resource === 'shifts';
  const isWorkerEarnings =
    segments.length === 2 && portal === 'worker' && resource === 'earnings-summary';

  const known =
    isBuyerBanquets ||
    isBuyerFill ||
    isBuyerReliability ||
    isAgencyBookings ||
    isAgencyRepeat ||
    isWorkerShifts ||
    isWorkerShiftDetail ||
    isWorkerEarnings;

  if (!known) {
    sendErr(res, 404, 'NOT_FOUND', 'Portal read-view route not found');
    return true;
  }

  if (method !== 'GET') {
    setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
    sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Portal read-view endpoints are strictly read-only GET');
    return true;
  }

  if (portal === 'buyer' && !isAllowedRole(principal.role, ['BUYER', 'ADMIN'])) {
    sendErr(res, 403, 'FORBIDDEN', 'Buyer portal views require BUYER or ADMIN role');
    return true;
  }
  if (portal === 'agency' && !isAllowedRole(principal.role, ['AGENCY', 'ADMIN'])) {
    sendErr(res, 403, 'FORBIDDEN', 'Agency portal views require AGENCY or ADMIN role');
    return true;
  }
  if (portal === 'worker' && !isAllowedRole(principal.role, ['WORKER', 'ADMIN'])) {
    sendErr(res, 403, 'FORBIDDEN', 'Worker portal views require WORKER or ADMIN role');
    return true;
  }

  if (isWorkerShiftDetail && !UUID_RE.test(resourceId)) {
    sendErr(res, 400, 'INVALID_ID', 'Shift assignment ID must be a valid UUID');
    return true;
  }

  const pool = await requireSafePool(res, ctx);
  if (!pool) return true;

  const txCtx = {
    tenantId: principal.tenantId,
    ...(ctx.txRole ? { role: ctx.txRole } : {}),
  };
  const generatedAt = new Date().toISOString();

  try {
    // 1. GET /api/v1/portals/buyer/banquets (B1)
    if (isBuyerBanquets) {
      const keyset = parseKeysetParams(parsedUrl.searchParams, BOOKING_SORT_ALLOWLIST, 'startsAt');
      if (!keyset.ok) {
        sendErr(res, 400, keyset.code, keyset.error);
        return true;
      }

      const data = await runKeysetQuery(keyset.params.cursor !== null, () =>
        withTenantTx(pool, txCtx, async (client) => {
          const params: unknown[] = [];
          let scopeSql = 'TRUE';
          if (principal.role === 'BUYER') {
            const propId = await lookupBuyerPropertyId(client, principal.userId);
            params.push(principal.userId);
            if (propId) {
              params.push(propId);
              scopeSql = `(b.buyer_user_id = $${params.length - 1}::uuid OR b.property_id = $${params.length}::uuid)`;
            } else {
              scopeSql = `b.buyer_user_id = $${params.length}::uuid`;
            }
          }
          const ks = buildKeysetClause(keyset.params, 'b.id', params.length + 1);
          params.push(...ks.values, keyset.params.limit + 1);

          const q = await client.query(
            `SELECT b.id,
                    b.property_id,
                    b.title,
                    b.role_code,
                    b.headcount,
                    b.status,
                    b.starts_at::text AS starts_at_text,
                    b.ends_at::text AS ends_at_text,
                    b.created_at::text AS created_at_cursor,
                    b.starts_at::text AS starts_at_cursor,
                    COALESCE(qt.accepted_quotes_count, 0)::int AS accepted_quotes_count,
                    COALESCE(al.open_alerts_count, 0)::int AS open_alerts_count
             FROM atithi_product_v1.bookings b
             LEFT JOIN (
               SELECT booking_id, COUNT(*)::int AS accepted_quotes_count
               FROM atithi_product_v1.shift_quotes
               WHERE status = 'ACCEPTED'
               GROUP BY booking_id
             ) qt ON qt.booking_id = b.id
             LEFT JOIN (
               SELECT shift_ref, COUNT(*)::int AS open_alerts_count
               FROM atithi_product_v1.shift_alerts
               WHERE status = 'OPEN'
               GROUP BY shift_ref
             ) al ON al.shift_ref = b.id::text
             WHERE ${scopeSql}
               AND ${ks.predicateSql}
             ${ks.orderBySql}
             LIMIT $${params.length}`,
            params
          );

          const hasMore = q.rows.length > keyset.params.limit;
          const page = hasMore ? q.rows.slice(0, keyset.params.limit) : q.rows;
          const nextCursor = hasMore
            ? encodeKeysetCursor(
                keyset.params.sortKey,
                cursorValueForRow(keyset.params.sortKey, page[page.length - 1], {
                  createdAt: 'created_at_cursor',
                  startsAt: 'starts_at_cursor',
                  status: 'status',
                }),
                String(page[page.length - 1].id)
              )
            : null;

          return {
            source: 'PG16_LIVE' as const,
            generatedAt,
            items: page.map((r) => ({
              bookingId: String(r.id),
              propertyId: String(r.property_id),
              title: String(r.title),
              roleCode: String(r.role_code),
              headcount: toSafeInt(r.headcount),
              status: String(r.status),
              startsAt: String(r.starts_at_text),
              endsAt: String(r.ends_at_text),
              acceptedQuotesCount: toSafeInt(r.accepted_quotes_count),
              openShiftAlertsCount: toSafeInt(r.open_alerts_count),
            })),
            nextCursor,
          };
        })
      );
      sendOk(res, data);
      return true;
    }

    // 2. GET /api/v1/portals/buyer/fill-status (B4)
    if (isBuyerFill) {
      const keyset = parseKeysetParams(parsedUrl.searchParams, BOOKING_SORT_ALLOWLIST, 'startsAt');
      if (!keyset.ok) {
        sendErr(res, 400, keyset.code, keyset.error);
        return true;
      }

      const data = await runKeysetQuery(keyset.params.cursor !== null, () =>
        withTenantTx(pool, txCtx, async (client) => {
          const params: unknown[] = [];
          let scopeSql = 'TRUE';
          if (principal.role === 'BUYER') {
            const propId = await lookupBuyerPropertyId(client, principal.userId);
            params.push(principal.userId);
            if (propId) {
              params.push(propId);
              scopeSql = `(b.buyer_user_id = $${params.length - 1}::uuid OR b.property_id = $${params.length}::uuid)`;
            } else {
              scopeSql = `b.buyer_user_id = $${params.length}::uuid`;
            }
          }
          const ks = buildKeysetClause(keyset.params, 'b.id', params.length + 1);
          params.push(...ks.values, keyset.params.limit + 1);

          const q = await client.query(
            `SELECT b.id,
                    b.title,
                    b.role_code,
                    b.status,
                    b.headcount,
                    b.starts_at::text AS starts_at_text,
                    b.created_at::text AS created_at_cursor,
                    b.starts_at::text AS starts_at_cursor,
                    COALESCE(asg.filled_count, 0)::int AS filled_count,
                    COALESCE(asg.released_count, 0)::int AS released_count
             FROM atithi_product_v1.bookings b
             LEFT JOIN (
               SELECT booking_id,
                      COUNT(*) FILTER (WHERE status IN ('ACTIVE', 'CONFIRMED'))::int AS filled_count,
                      COUNT(*) FILTER (WHERE status = 'RELEASED')::int AS released_count
               FROM atithi_product_v1.worker_shift_assignments
               GROUP BY booking_id
             ) asg ON asg.booking_id = b.id
             WHERE ${scopeSql}
               AND ${ks.predicateSql}
             ${ks.orderBySql}
             LIMIT $${params.length}`,
            params
          );

          const hasMore = q.rows.length > keyset.params.limit;
          const page = hasMore ? q.rows.slice(0, keyset.params.limit) : q.rows;
          const nextCursor = hasMore
            ? encodeKeysetCursor(
                keyset.params.sortKey,
                cursorValueForRow(keyset.params.sortKey, page[page.length - 1], {
                  createdAt: 'created_at_cursor',
                  startsAt: 'starts_at_cursor',
                  status: 'status',
                }),
                String(page[page.length - 1].id)
              )
            : null;

          return {
            source: 'PG16_LIVE' as const,
            generatedAt,
            items: page.map((r) => {
              const requested = toSafeInt(r.headcount);
              const filled = toSafeInt(r.filled_count);
              return {
                bookingId: String(r.id),
                title: String(r.title),
                roleCode: String(r.role_code),
                status: String(r.status),
                startsAt: String(r.starts_at_text),
                requestedHeadcount: requested,
                filledCount: filled,
                releasedCount: toSafeInt(r.released_count),
                shortfallCount: Math.max(0, requested - filled),
                fillPct: Math.min(100, Math.round((filled / Math.max(1, requested)) * 100)),
              };
            }),
            nextCursor,
          };
        })
      );
      sendOk(res, data);
      return true;
    }

    // 3. GET /api/v1/portals/buyer/agency-reliability (B11)
    if (isBuyerReliability) {
      const data = await withTenantTx(pool, txCtx, async (client) => {
        const params: unknown[] = [];
        let bookingScopeSql = 'TRUE';
        if (principal.role === 'BUYER') {
          const propId = await lookupBuyerPropertyId(client, principal.userId);
          params.push(principal.userId);
          if (propId) {
            params.push(propId);
            bookingScopeSql = `(b.buyer_user_id = $${params.length - 1}::uuid OR b.property_id = $${params.length}::uuid)`;
          } else {
            bookingScopeSql = `b.buyer_user_id = $${params.length}::uuid`;
          }
        }

        const q = await client.query(
          `WITH scoped_bookings AS (
             SELECT b.id FROM atithi_product_v1.bookings b WHERE ${bookingScopeSql}
           ),
           agency_ids AS (
             SELECT DISTINCT q.agency_user_id
             FROM atithi_product_v1.shift_quotes q
             JOIN scoped_bookings sb ON sb.id = q.booking_id
             UNION
             SELECT DISTINCT w.agency_user_id
             FROM atithi_product_v1.worker_shift_assignments w
             JOIN scoped_bookings sb ON sb.id = w.booking_id
           )
           SELECT a.agency_user_id,
                  COALESCE(u.display_name, 'Agency') AS agency_display_name,
                  COALESCE((
                    SELECT COUNT(*)::int FROM atithi_product_v1.shift_quotes q
                    JOIN scoped_bookings sb ON sb.id = q.booking_id
                    WHERE q.agency_user_id = a.agency_user_id AND q.status = 'ACCEPTED'
                  ), 0) AS accepted_quotes_count,
                  COALESCE((
                    SELECT COUNT(*)::int FROM atithi_product_v1.worker_shift_assignments w
                    JOIN scoped_bookings sb ON sb.id = w.booking_id
                    WHERE w.agency_user_id = a.agency_user_id AND w.status IN ('ACTIVE', 'CONFIRMED')
                  ), 0) AS active_assignments_count,
                  COALESCE((
                    SELECT COUNT(DISTINCT d.id)::int FROM atithi_product_v1.dispute_cases d
                    JOIN scoped_bookings sb ON sb.id = d.booking_id
                    WHERE d.status IN ('OPEN', 'UNDER_REVIEW', 'ARBITRATION')
                      AND (
                        EXISTS (
                          SELECT 1 FROM atithi_product_v1.shift_quotes q
                          WHERE q.booking_id = d.booking_id AND q.agency_user_id = a.agency_user_id AND q.status = 'ACCEPTED'
                        )
                        OR EXISTS (
                          SELECT 1 FROM atithi_product_v1.worker_shift_assignments w
                          WHERE w.booking_id = d.booking_id AND w.agency_user_id = a.agency_user_id
                        )
                      )
                  ), 0) AS open_disputes_count,
                  COALESCE((
                    SELECT COUNT(DISTINCT d.id)::int FROM atithi_product_v1.dispute_cases d
                    JOIN scoped_bookings sb ON sb.id = d.booking_id
                    WHERE d.status = 'CLOSED'
                      AND (
                        EXISTS (
                          SELECT 1 FROM atithi_product_v1.shift_quotes q
                          WHERE q.booking_id = d.booking_id AND q.agency_user_id = a.agency_user_id AND q.status = 'ACCEPTED'
                        )
                        OR EXISTS (
                          SELECT 1 FROM atithi_product_v1.worker_shift_assignments w
                          WHERE w.booking_id = d.booking_id AND w.agency_user_id = a.agency_user_id
                        )
                      )
                  ), 0) AS closed_disputes_count
           FROM agency_ids a
           LEFT JOIN atithi_product_v1.users u ON u.id = a.agency_user_id
           ORDER BY active_assignments_count DESC, accepted_quotes_count DESC, a.agency_user_id ASC`,
          params
        );

        return {
          source: 'PG16_LIVE' as const,
          generatedAt,
          note: 'Raw operational counts only — no star ratings or composite scores',
          items: q.rows.map((r) => ({
            agencyUserId: String(r.agency_user_id),
            agencyDisplayName: String(r.agency_display_name),
            acceptedQuotesCount: toSafeInt(r.accepted_quotes_count),
            activeConfirmedAssignmentsCount: toSafeInt(r.active_assignments_count),
            openDisputesCount: toSafeInt(r.open_disputes_count),
            closedDisputesCount: toSafeInt(r.closed_disputes_count),
          })),
        };
      });
      sendOk(res, data);
      return true;
    }

    // 4. GET /api/v1/portals/agency/bookings (C1)
    if (isAgencyBookings) {
      const keyset = parseKeysetParams(parsedUrl.searchParams, BOOKING_SORT_ALLOWLIST, 'startsAt');
      if (!keyset.ok) {
        sendErr(res, 400, keyset.code, keyset.error);
        return true;
      }

      const data = await runKeysetQuery(keyset.params.cursor !== null, () =>
        withTenantTx(pool, txCtx, async (client) => {
          const params: unknown[] = [];
          let scopeSql = 'TRUE';
          let agencyFilterSql = 'TRUE';
          if (principal.role === 'AGENCY') {
            params.push(principal.userId);
            const pIdx = params.length;
            scopeSql = `(
              EXISTS (SELECT 1 FROM atithi_product_v1.shift_quotes sq WHERE sq.booking_id = b.id AND sq.agency_user_id = $${pIdx}::uuid)
              OR EXISTS (SELECT 1 FROM atithi_product_v1.worker_shift_assignments wa WHERE wa.booking_id = b.id AND wa.agency_user_id = $${pIdx}::uuid)
            )`;
            agencyFilterSql = `agency_user_id = $${pIdx}::uuid`;
          }
          const ks = buildKeysetClause(keyset.params, 'b.id', params.length + 1);
          params.push(...ks.values, keyset.params.limit + 1);

          const q = await client.query(
            `SELECT b.id,
                    b.property_id,
                    b.title,
                    b.role_code,
                    b.headcount,
                    b.status,
                    b.starts_at::text AS starts_at_text,
                    b.ends_at::text AS ends_at_text,
                    b.created_at::text AS created_at_cursor,
                    b.starts_at::text AS starts_at_cursor,
                    COALESCE((SELECT COUNT(*)::int FROM atithi_product_v1.shift_quotes q WHERE q.booking_id = b.id AND ${agencyFilterSql}), 0) AS quotes_count,
                    COALESCE((SELECT COUNT(*)::int FROM atithi_product_v1.worker_shift_assignments w WHERE w.booking_id = b.id AND w.status IN ('ACTIVE', 'CONFIRMED') AND ${agencyFilterSql}), 0) AS assigned_count
             FROM atithi_product_v1.bookings b
             WHERE ${scopeSql}
               AND ${ks.predicateSql}
             ${ks.orderBySql}
             LIMIT $${params.length}`,
            params
          );

          const hasMore = q.rows.length > keyset.params.limit;
          const page = hasMore ? q.rows.slice(0, keyset.params.limit) : q.rows;
          const nextCursor = hasMore
            ? encodeKeysetCursor(
                keyset.params.sortKey,
                cursorValueForRow(keyset.params.sortKey, page[page.length - 1], {
                  createdAt: 'created_at_cursor',
                  startsAt: 'starts_at_cursor',
                  status: 'status',
                }),
                String(page[page.length - 1].id)
              )
            : null;

          return {
            source: 'PG16_LIVE' as const,
            generatedAt,
            items: page.map((r) => ({
              bookingId: String(r.id),
              propertyId: String(r.property_id),
              title: String(r.title),
              roleCode: String(r.role_code),
              headcount: toSafeInt(r.headcount),
              status: String(r.status),
              startsAt: String(r.starts_at_text),
              endsAt: String(r.ends_at_text),
              quotesCount: toSafeInt(r.quotes_count),
              activeAssignedCount: toSafeInt(r.assigned_count),
            })),
            nextCursor,
          };
        })
      );
      sendOk(res, data);
      return true;
    }

    // 5. GET /api/v1/portals/agency/repeat-metrics (C8)
    if (isAgencyRepeat) {
      const data = await withTenantTx(pool, txCtx, async (client) => {
        const params: unknown[] = [];
        let quoteAgencySql = 'TRUE';
        if (principal.role === 'AGENCY') {
          params.push(principal.userId);
          quoteAgencySql = `q.agency_user_id = $${params.length}::uuid`;
        }

        const q = await client.query(
          `SELECT b.property_id,
                  COUNT(DISTINCT b.id)::int AS total_bookings_count,
                  COUNT(DISTINCT b.id) FILTER (WHERE b.status = 'CLOSED')::int AS closed_bookings_count,
                  COUNT(q.id)::int AS total_quotes_count,
                  COUNT(q.id) FILTER (WHERE q.status = 'ACCEPTED')::int AS accepted_quotes_count
           FROM atithi_product_v1.shift_quotes q
           JOIN atithi_product_v1.bookings b ON b.id = q.booking_id
           WHERE ${quoteAgencySql}
           GROUP BY b.property_id
           ORDER BY total_bookings_count DESC, b.property_id ASC`,
          params
        );

        return {
          source: 'PG16_LIVE' as const,
          generatedAt,
          items: q.rows.map((r) => {
            const totalBookingsCount = toSafeInt(r.total_bookings_count);
            return {
              propertyId: String(r.property_id),
              totalBookingsCount,
              closedBookingsCount: toSafeInt(r.closed_bookings_count),
              totalQuotesCount: toSafeInt(r.total_quotes_count),
              acceptedQuotesCount: toSafeInt(r.accepted_quotes_count),
              isRepeatProperty: totalBookingsCount > 1,
            };
          }),
        };
      });
      sendOk(res, data);
      return true;
    }

    // 6. GET /api/v1/portals/worker/shifts (W-01)
    if (isWorkerShifts) {
      const keyset = parseKeysetParams(
        parsedUrl.searchParams,
        WORKER_SHIFT_SORT_ALLOWLIST,
        'shiftStart'
      );
      if (!keyset.ok) {
        sendErr(res, 400, keyset.code, keyset.error);
        return true;
      }

      const data = await runKeysetQuery(keyset.params.cursor !== null, () =>
        withTenantTx(pool, txCtx, async (client) => {
          const params: unknown[] = [];
          let scopeSql = 'TRUE';
          if (principal.role === 'WORKER') {
            params.push(principal.userId);
            scopeSql = `wsa.worker_user_id = $${params.length}::uuid`;
          }
          const ks = buildKeysetClause(keyset.params, 'wsa.id', params.length + 1);
          params.push(...ks.values, keyset.params.limit + 1);

          const q = await client.query(
            `SELECT wsa.id,
                    wsa.booking_id,
                    b.title AS booking_title,
                    b.role_code,
                    b.status AS booking_status,
                    wsa.status AS assignment_status,
                    wsa.shift_start::text AS shift_start_text,
                    wsa.shift_end::text AS shift_end_text,
                    wsa.shift_start::text AS shift_start_cursor,
                    wsa.created_at::text AS created_at_cursor
             FROM atithi_product_v1.worker_shift_assignments wsa
             JOIN atithi_product_v1.bookings b ON b.id = wsa.booking_id
             WHERE ${scopeSql}
               AND ${ks.predicateSql}
             ${ks.orderBySql}
             LIMIT $${params.length}`,
            params
          );

          const hasMore = q.rows.length > keyset.params.limit;
          const page = hasMore ? q.rows.slice(0, keyset.params.limit) : q.rows;
          const nextCursor = hasMore
            ? encodeKeysetCursor(
                keyset.params.sortKey,
                cursorValueForRow(keyset.params.sortKey, page[page.length - 1], {
                  shiftStart: 'shift_start_cursor',
                  createdAt: 'created_at_cursor',
                }),
                String(page[page.length - 1].id)
              )
            : null;

          return {
            source: 'PG16_LIVE' as const,
            generatedAt,
            workerFeePaise: 0 as const,
            items: page.map((r) => ({
              assignmentId: String(r.id),
              bookingId: String(r.booking_id),
              bookingTitle: String(r.booking_title),
              roleCode: String(r.role_code),
              bookingStatus: String(r.booking_status),
              assignmentStatus: String(r.assignment_status),
              shiftStart: String(r.shift_start_text),
              shiftEnd: String(r.shift_end_text),
              workerFeePaise: 0 as const,
            })),
            nextCursor,
          };
        })
      );
      sendOk(res, data);
      return true;
    }

    // 7. GET /api/v1/portals/worker/shifts/:assignmentId (W-02)
    if (isWorkerShiftDetail) {
      const data = await withTenantTx(pool, txCtx, async (client) => {
        const params: unknown[] = [resourceId];
        let ownerSql = '';
        if (principal.role === 'WORKER') {
          params.push(principal.userId);
          ownerSql = `AND wsa.worker_user_id = $${params.length}::uuid`;
        }
        const q = await client.query(
          `SELECT wsa.id,
                  wsa.booking_id,
                  b.property_id,
                  b.title AS booking_title,
                  b.role_code,
                  b.headcount,
                  b.status AS booking_status,
                  wsa.status AS assignment_status,
                  wsa.shift_start::text AS shift_start_text,
                  wsa.shift_end::text AS shift_end_text,
                  wsa.created_at
           FROM atithi_product_v1.worker_shift_assignments wsa
           JOIN atithi_product_v1.bookings b ON b.id = wsa.booking_id
           WHERE wsa.id = $1::uuid ${ownerSql}
           LIMIT 1`,
          params
        );
        const r = q.rows[0];
        if (!r) return null;
        return {
          source: 'PG16_LIVE' as const,
          generatedAt,
          assignmentId: String(r.id),
          bookingId: String(r.booking_id),
          propertyId: String(r.property_id),
          bookingTitle: String(r.booking_title),
          roleCode: String(r.role_code),
          headcount: toSafeInt(r.headcount),
          bookingStatus: String(r.booking_status),
          assignmentStatus: String(r.assignment_status),
          shiftStart: String(r.shift_start_text),
          shiftEnd: String(r.shift_end_text),
          workerFeePaise: 0 as const,
          venueNote: WORKER_SHIFT_VENUE_NOTE,
          createdAt: parseIsoTimestamp(r.created_at),
        };
      });
      if (!data) {
        sendErr(res, 404, 'NOT_FOUND', 'Shift assignment not found');
        return true;
      }
      sendOk(res, data);
      return true;
    }

    // 8. GET /api/v1/portals/worker/earnings-summary (W-08)
    if (isWorkerEarnings) {
      const data = await withTenantTx(pool, txCtx, async (client) => {
        const params: unknown[] = [];
        let scopeSql = 'TRUE';
        if (principal.role === 'WORKER') {
          params.push(principal.userId);
          scopeSql = `wsa.worker_user_id = $${params.length}::uuid`;
        }
        const q = await client.query(
          `SELECT COUNT(*)::int AS total_count,
                  COUNT(*) FILTER (WHERE wsa.status = 'ACTIVE')::int AS active_count,
                  COUNT(*) FILTER (WHERE wsa.status = 'CONFIRMED')::int AS confirmed_count,
                  COUNT(*) FILTER (WHERE wsa.status = 'RELEASED')::int AS released_count,
                  COUNT(*) FILTER (WHERE wsa.status = 'CANCELLED')::int AS cancelled_count,
                  COUNT(*) FILTER (WHERE wsa.status IN ('ACTIVE', 'CONFIRMED') AND b.status = 'CLOSED')::int AS completed_shifts_count
           FROM atithi_product_v1.worker_shift_assignments wsa
           JOIN atithi_product_v1.bookings b ON b.id = wsa.booking_id
           WHERE ${scopeSql}`,
          params
        );
        const r = q.rows[0] ?? {};
        return {
          source: 'PG16_LIVE' as const,
          generatedAt,
          totalAssignmentsCount: toSafeInt(r.total_count),
          activeCount: toSafeInt(r.active_count),
          confirmedCount: toSafeInt(r.confirmed_count),
          releasedCount: toSafeInt(r.released_count),
          cancelledCount: toSafeInt(r.cancelled_count),
          completedShiftsCount: toSafeInt(r.completed_shifts_count),
          walletBalanceSupported: false as const,
          workerFeePaise: 0 as const,
          note: WORKER_EARNINGS_NOTE,
        };
      });
      sendOk(res, data);
      return true;
    }

    sendErr(res, 404, 'NOT_FOUND', 'Portal read-view route not found');
    return true;
  } catch (err) {
    if (err instanceof KeysetCursorError) {
      sendErr(res, 400, 'INVALID_CURSOR', 'Invalid pagination cursor');
      return true;
    }
    const mapped = mapPgError(err);
    sendErr(res, mapped.status, mapped.code, mapped.error);
    return true;
  }
}
