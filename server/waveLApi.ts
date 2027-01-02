/**
 * AtithiOps V14.63 — Wave L Operator Admin, Buyer Quote Cost, Agency Variance &
 * Statutory/Gate Read-Views (`O-02`, `O-04`, `B9`, `C5`, `L3`, `J2`)
 * mounted under `/api/v1/ops-views/*`.
 *
 * Security & Compliance Guarantees:
 *   - Strictly READ-ONLY `GET` endpoints (non-GET -> 405 METHOD_NOT_ALLOWED).
 *   - ZERO new migrations — reads exclusively from existing forced-RLS tables in 001..013.
 *   - PACK-W96 cookie-auth parity: `authenticateProductRequest` (HttpOnly `__Host-ao_session` cookie +
 *     strict same-Origin/CSRF on mutations -> 403, Bearer fallback); missing/invalid/revoked -> 401.
 *   - Strict role isolation (`ADMIN` for O-02/O-04/L3/J2, `BUYER`/`ADMIN` for B9, `AGENCY`/`ADMIN` for C5).
 *   - 60s TTL restricted DB role guard (`!rolsuper && !rolbypassrls` -> 503 DB_ROLE_UNSAFE).
 *   - Forced-RLS tenant-scoped transactions (`withTenantTx`).
 *   - Microsecond-safe keyset cursors (`created_at::text`, `shift_start::text`).
 *   - Zero fabricated risk scores, zero raw PII/GPS, `₹0` worker fee invariant.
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

const WAVE_L_PREFIX = '/api/v1/ops-views/';
export const WAVE_L_DB_ROLE_CACHE_TTL_MS = 60_000;
export const STATUTORY_REGISTER_DISCLAIMER =
  'Legal/CA statutory sign-off pending external review';
export const EXTERNAL_GATES_PENDING = [
  'CA_LEGAL_OPINION',
  'RAZORPAYX_TEST',
  'WHATSAPP_COEXISTENCE',
  'TRAI_DLT',
  'VAPT',
] as const;

export interface WaveLApiContext {
  pool: QueryablePool | null;
  productApiCtx: ProductApiContext;
  txRole?: 'app_runtime';
}

interface WaveLPrincipal {
  userId: string;
  tenantId: string;
  role: ProductRole;
}

const verifiedRoleCache = new WeakMap<
  QueryablePool,
  { isSafe: boolean; checkedAtMs: number }
>();

export function clearWaveLRestrictedDbRoleCacheForPool(pool: QueryablePool): void {
  verifiedRoleCache.delete(pool);
}

const ROSTER_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  shiftStart: { sqlExpr: 'wsa.shift_start', pgType: 'timestamptz', defaultDir: 'asc' },
  createdAt: { sqlExpr: 'wsa.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
};

const QUOTE_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'q.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
  quotedRatePaise: { sqlExpr: 'q.quoted_rate_paise', pgType: 'bigint', defaultDir: 'desc' },
};

const ALERT_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'sa.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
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
 * PACK-W96: cookie-auth parity with waveKApi.ts (PACK-W81) and waveE/F/D (PACK-W94).
 * Delegates to `authenticateProductRequest`: HttpOnly `__Host-ao_session` cookie sessions
 * (strict same-Origin + session-bound CSRF on state-changing methods) plus Bearer fallback.
 * Fail-closed: writes 403 (ORIGIN_FORBIDDEN / CSRF_INVALID) or 401 and returns null.
 */
async function resolveProductPrincipal(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: WaveLApiContext
): Promise<WaveLPrincipal | null> {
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
  if (cached && now - cached.checkedAtMs < WAVE_L_DB_ROLE_CACHE_TTL_MS) {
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
          console.warn(`[waveLApi] DB role check ROLLBACK failed code=${safeCode}`);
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
  ctx: WaveLApiContext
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
  return { status: 500, code: 'INTERNAL_ERROR', error: 'Unable to compute ops read-view' };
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

export async function handleWaveLRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: WaveLApiContext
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
  if (!pathname.startsWith(WAVE_L_PREFIX)) {
    return false;
  }

  const principal = await resolveProductPrincipal(req, res, ctx);
  if (!principal) {
    // Response (401 or 403 CSRF/Origin) already written by resolveProductPrincipal.
    return true;
  }

  const subPath = pathname.slice(WAVE_L_PREFIX.length);
  const segments = subPath.split('/').filter(Boolean);
  const scope = segments[0] ?? '';
  const resource = segments[1] ?? '';

  const isLiveRoster = segments.length === 2 && scope === 'admin' && resource === 'live-roster';
  const isFraudMonitor = segments.length === 2 && scope === 'admin' && resource === 'fraud-monitor';
  const isEventQuotes = segments.length === 2 && scope === 'buyer' && resource === 'event-quotes';
  const isAgencyAlerts =
    segments.length === 2 && scope === 'agency' && resource === 'attendance-alerts';
  const isStatutory =
    segments.length === 2 && scope === 'admin' && resource === 'statutory-register';
  const isPreprodGates =
    segments.length === 2 && scope === 'admin' && resource === 'preprod-gates';

  const known =
    isLiveRoster ||
    isFraudMonitor ||
    isEventQuotes ||
    isAgencyAlerts ||
    isStatutory ||
    isPreprodGates;

  if (!known) {
    sendErr(res, 404, 'NOT_FOUND', 'Ops read-view route not found');
    return true;
  }

  if (method !== 'GET') {
    setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
    sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Ops read-view endpoints are strictly read-only GET');
    return true;
  }

  if (scope === 'admin' && principal.role !== 'ADMIN') {
    sendErr(res, 403, 'FORBIDDEN', 'Admin ops views are restricted to ADMIN role');
    return true;
  }
  if (scope === 'buyer' && principal.role !== 'BUYER' && principal.role !== 'ADMIN') {
    sendErr(res, 403, 'FORBIDDEN', 'Buyer event quotes view requires BUYER or ADMIN role');
    return true;
  }
  if (scope === 'agency' && principal.role !== 'AGENCY' && principal.role !== 'ADMIN') {
    sendErr(res, 403, 'FORBIDDEN', 'Agency attendance alerts view requires AGENCY or ADMIN role');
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
    // 1. GET /api/v1/ops-views/admin/live-roster (O-02)
    if (isLiveRoster) {
      const keyset = parseKeysetParams(parsedUrl.searchParams, ROSTER_SORT_ALLOWLIST, 'shiftStart');
      if (!keyset.ok) {
        sendErr(res, 400, keyset.code, keyset.error);
        return true;
      }

      const data = await runKeysetQuery(keyset.params.cursor !== null, () =>
        withTenantTx(pool, txCtx, async (client) => {
          const ks = buildKeysetClause(keyset.params, 'wsa.id', 1);
          const params: unknown[] = [...ks.values, keyset.params.limit + 1];

          const q = await client.query(
            `SELECT wsa.id,
                    wsa.booking_id,
                    b.title AS booking_title,
                    b.role_code,
                    b.status AS booking_status,
                    wsa.agency_user_id,
                    wsa.worker_user_id,
                    wsa.status AS assignment_status,
                    wsa.shift_start::text AS shift_start_text,
                    wsa.shift_end::text AS shift_end_text,
                    wsa.shift_start::text AS shift_start_cursor,
                    wsa.created_at::text AS created_at_cursor,
                    COALESCE(al.open_alerts_count, 0)::int AS open_alerts_count
             FROM atithi_product_v1.worker_shift_assignments wsa
             JOIN atithi_product_v1.bookings b ON b.id = wsa.booking_id
             LEFT JOIN (
               SELECT shift_ref, COUNT(*)::int AS open_alerts_count
               FROM atithi_product_v1.shift_alerts
               WHERE status = 'OPEN'
               GROUP BY shift_ref
             ) al ON al.shift_ref = wsa.booking_id::text
             WHERE wsa.status IN ('ACTIVE', 'CONFIRMED')
               AND ${ks.predicateSql}
             ${ks.orderBySql}
             LIMIT $${params.length}`,
            params
          );

          const openAlertsQ = await client.query(
            `SELECT COUNT(*)::int AS total_open_alerts FROM atithi_product_v1.shift_alerts WHERE status = 'OPEN'`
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
            totalOpenShiftAlertsCount: toSafeInt(openAlertsQ.rows[0]?.total_open_alerts),
            items: page.map((r) => ({
              assignmentId: String(r.id),
              bookingId: String(r.booking_id),
              bookingTitle: String(r.booking_title),
              roleCode: String(r.role_code),
              bookingStatus: String(r.booking_status),
              agencyUserId: String(r.agency_user_id),
              workerUserId: String(r.worker_user_id),
              assignmentStatus: String(r.assignment_status),
              shiftStart: String(r.shift_start_text),
              shiftEnd: String(r.shift_end_text),
              openShiftAlertsCount: toSafeInt(r.open_alerts_count),
            })),
            nextCursor,
          };
        })
      );
      sendOk(res, data);
      return true;
    }

    // 2. GET /api/v1/ops-views/admin/fraud-monitor (O-04)
    if (isFraudMonitor) {
      const data = await withTenantTx(pool, txCtx, async (client) => {
        const dispQ = await client.query(
          `SELECT COUNT(*)::int AS cnt FROM atithi_product_v1.dispute_cases WHERE disqualified_zero_fee = true`
        );
        const grvQ = await client.query(
          `SELECT COUNT(*)::int AS cnt FROM atithi_product_v1.worker_grievances WHERE severity = 'CRITICAL' AND status IN ('OPEN', 'TRIAGED')`
        );
        const kycQ = await client.query(
          `SELECT COUNT(*)::int AS cnt
           FROM atithi_product_v1.worker_kyc_docs
           WHERE status = 'EXPIRED' OR expiry_date < (now() AT TIME ZONE 'Asia/Kolkata')::date`
        );
        const outboxQ = await client.query(
          `SELECT COUNT(*)::int AS cnt FROM atithi_product_v1.notification_outbox WHERE status = 'FAILED'`
        );

        return {
          source: 'PG16_LIVE' as const,
          generatedAt,
          disqualifiedDisputesCount: toSafeInt(dispQ.rows[0]?.cnt),
          openCriticalGrievancesCount: toSafeInt(grvQ.rows[0]?.cnt),
          expiredKycDocsCount: toSafeInt(kycQ.rows[0]?.cnt),
          failedOutboxCount: toSafeInt(outboxQ.rows[0]?.cnt),
          selfReferralBlockedCheck: 'DB_ENFORCED' as const,
          workerFeeInvariant: 'DB_ENFORCED_ZERO' as const,
        };
      });
      sendOk(res, data);
      return true;
    }

    // 3. GET /api/v1/ops-views/buyer/event-quotes (B9)
    if (isEventQuotes) {
      const keyset = parseKeysetParams(parsedUrl.searchParams, QUOTE_SORT_ALLOWLIST, 'createdAt');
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
          const ks = buildKeysetClause(keyset.params, 'q.id', params.length + 1);
          params.push(...ks.values, keyset.params.limit + 1);

          const q = await client.query(
            `SELECT q.id,
                    q.booking_id,
                    b.title AS booking_title,
                    b.role_code,
                    q.agency_user_id,
                    q.quoted_rate_paise,
                    q.headcount,
                    q.status,
                    q.created_at::text AS created_at_cursor
             FROM atithi_product_v1.shift_quotes q
             JOIN atithi_product_v1.bookings b ON b.id = q.booking_id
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
                  quotedRatePaise: 'quoted_rate_paise',
                }),
                String(page[page.length - 1].id)
              )
            : null;

          return {
            source: 'PG16_LIVE' as const,
            generatedAt,
            items: page.map((r) => {
              const quotedRatePaise = toSafeInt(r.quoted_rate_paise);
              const headcount = toSafeInt(r.headcount);
              const estimatedTotalPaise = quotedRatePaise * headcount;
              if (!Number.isSafeInteger(estimatedTotalPaise)) {
                throw new Error('Quote estimate exceeded safe integer bounds');
              }
              return {
                quoteId: String(r.id),
                bookingId: String(r.booking_id),
                bookingTitle: String(r.booking_title),
                roleCode: String(r.role_code),
                agencyUserId: String(r.agency_user_id),
                quotedRatePaise,
                headcount,
                estimatedTotalPaise,
                status: String(r.status),
                createdAt: String(r.created_at_cursor),
              };
            }),
            nextCursor,
          };
        })
      );
      sendOk(res, data);
      return true;
    }

    // 4. GET /api/v1/ops-views/agency/attendance-alerts (C5)
    if (isAgencyAlerts) {
      const keyset = parseKeysetParams(parsedUrl.searchParams, ALERT_SORT_ALLOWLIST, 'createdAt');
      if (!keyset.ok) {
        sendErr(res, 400, keyset.code, keyset.error);
        return true;
      }

      const data = await runKeysetQuery(keyset.params.cursor !== null, () =>
        withTenantTx(pool, txCtx, async (client) => {
          const params: unknown[] = [];
          let scopeSql = 'TRUE';
          if (principal.role === 'AGENCY') {
            params.push(principal.userId);
            scopeSql = `EXISTS (
              SELECT 1 FROM atithi_product_v1.worker_shift_assignments wsa
              WHERE wsa.booking_id::text = sa.shift_ref
                AND wsa.agency_user_id = $${params.length}::uuid
                AND wsa.status IN ('ACTIVE', 'CONFIRMED')
            )`;
          }
          const ks = buildKeysetClause(keyset.params, 'sa.id', params.length + 1);
          params.push(...ks.values, keyset.params.limit + 1);

          const q = await client.query(
            `SELECT sa.id,
                    sa.shift_ref,
                    sa.alert_type,
                    sa.eta_minutes,
                    sa.status,
                    sa.created_at::text AS created_at_cursor
             FROM atithi_product_v1.shift_alerts sa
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
                }),
                String(page[page.length - 1].id)
              )
            : null;

          return {
            source: 'PG16_LIVE' as const,
            generatedAt,
            items: page.map((r) => ({
              alertId: String(r.id),
              shiftRef: String(r.shift_ref),
              alertType: String(r.alert_type),
              etaMinutes:
                r.eta_minutes === null || r.eta_minutes === undefined
                  ? null
                  : toSafeInt(r.eta_minutes),
              status: String(r.status),
              createdAt: String(r.created_at_cursor),
            })),
            nextCursor,
          };
        })
      );
      sendOk(res, data);
      return true;
    }

    // 5. GET /api/v1/ops-views/admin/statutory-register (L3)
    if (isStatutory) {
      const data = await withTenantTx(pool, txCtx, async (client) => {
        const invQ = await client.query(
          `SELECT COUNT(*)::int AS cnt, MIN(fy_code) AS min_fy, MAX(fy_code) AS max_fy
           FROM atithi_product_v1.gst_invoices`
        );
        const polQ = await client.query(
          `SELECT policy_key, MAX(version)::int AS latest_approved_version
           FROM atithi_product_v1.policy_approvals
           WHERE decision = 'APPROVED'
           GROUP BY policy_key
           ORDER BY policy_key ASC`
        );
        const consentQ = await client.query(
          `SELECT COUNT(*)::int AS cnt FROM atithi_product_v1.dpdp_consents`
        );
        const holdQ = await client.query(
          `SELECT COUNT(*)::int AS cnt FROM atithi_product_v1.dpdp_requests WHERE legal_hold = true OR status = 'BLOCKED_LEGAL_HOLD'`
        );
        const poshQ = await client.query(
          `SELECT COUNT(*)::int AS cnt FROM atithi_product_v1.posh_acknowledgements`
        );

        return {
          source: 'PG16_LIVE' as const,
          generatedAt,
          disclaimer: STATUTORY_REGISTER_DISCLAIMER,
          gstInvoicesCount: toSafeInt(invQ.rows[0]?.cnt),
          gstFyRange: {
            minFy: invQ.rows[0]?.min_fy ? String(invQ.rows[0].min_fy) : null,
            maxFy: invQ.rows[0]?.max_fy ? String(invQ.rows[0].max_fy) : null,
          },
          approvedPolicies: polQ.rows.map((r) => ({
            policyKey: String(r.policy_key),
            latestApprovedVersion: toSafeInt(r.latest_approved_version),
          })),
          dpdpConsentsCount: toSafeInt(consentQ.rows[0]?.cnt),
          dpdpLegalHoldCount: toSafeInt(holdQ.rows[0]?.cnt),
          poshAcknowledgementsCount: toSafeInt(poshQ.rows[0]?.cnt),
        };
      });
      sendOk(res, data);
      return true;
    }

    // 6. GET /api/v1/ops-views/admin/preprod-gates (J2)
    if (isPreprodGates) {
      const data = await withTenantTx(pool, txCtx, async (client) => {
        const cityQ = await client.query(
          `SELECT COUNT(*) FILTER (WHERE pilot_tier = 'DARK')::int AS dark_count,
                  COUNT(*) FILTER (WHERE pilot_tier = 'PILOT_ONLY')::int AS pilot_count,
                  COUNT(*) FILTER (WHERE pilot_tier = 'GENERAL')::int AS general_count
           FROM atithi_product_v1.city_launch_configs`
        );
        const polQ = await client.query(
          `SELECT COUNT(*)::int AS cnt FROM atithi_product_v1.policy_approvals`
        );
        const opsQ = await client.query(
          `SELECT resource_key, COUNT(*)::int AS cnt
           FROM atithi_product_v1.ops_resource_records
           GROUP BY resource_key
           ORDER BY resource_key ASC`
        );
        const opsTotal = opsQ.rows.reduce((sum, r) => sum + toSafeInt(r.cnt), 0);

        return {
          source: 'PG16_LIVE' as const,
          generatedAt,
          cityLaunchCounts: {
            darkCount: toSafeInt(cityQ.rows[0]?.dark_count),
            pilotOnlyCount: toSafeInt(cityQ.rows[0]?.pilot_count),
            generalCount: toSafeInt(cityQ.rows[0]?.general_count),
          },
          policyApprovalsCount: toSafeInt(polQ.rows[0]?.cnt),
          opsRecordsTotalCount: opsTotal,
          opsRecordsByResource: opsQ.rows.map((r) => ({
            resourceKey: String(r.resource_key),
            count: toSafeInt(r.cnt),
          })),
          externalGatesPending: [...EXTERNAL_GATES_PENDING],
        };
      });
      sendOk(res, data);
      return true;
    }

    sendErr(res, 404, 'NOT_FOUND', 'Ops read-view route not found');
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
