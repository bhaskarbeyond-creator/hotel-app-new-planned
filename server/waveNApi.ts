/**
 * AtithiOps V14.65 — Wave N Read-Only Final Views: Handover Manifest, Agency Payout
 * Ledger, Commercial Solver, UTR Reconciliation, 3-Way Match & Batch Readiness
 * (`O-09`, `C7`, `E-07`, `E-08`, `E3`, `E5`) mounted under `/api/v1/final-views/*`.
 *
 * Security & Compliance Guarantees:
 *   - Strictly READ-ONLY `GET` endpoints (non-GET -> 405 METHOD_NOT_ALLOWED).
 *   - ZERO new migrations — reads exclusively from existing forced-RLS tables in 001..013.
 *   - PACK-W96 cookie-auth parity: `authenticateProductRequest` (HttpOnly `__Host-ao_session` cookie +
 *     strict same-Origin/CSRF on mutations -> 403, Bearer fallback); missing/invalid/revoked -> 401.
 *   - Strict role isolation (`ADMIN` for O-09/E-07/E-08/E3/E5, `AGENCY` own-only / `ADMIN` for C7).
 *   - 60s TTL restricted DB role guard (`!rolsuper && !rolbypassrls` -> 503 DB_ROLE_UNSAFE).
 *   - Forced-RLS tenant-scoped transactions (`withTenantTx`).
 *   - Microsecond-safe keyset cursors (`created_at::text`) & sanitized errors.
 *   - Zero payout execution, `₹0` worker fee invariant, zero raw PII/GPS.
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

const WAVE_N_PREFIX = '/api/v1/final-views/';
export const WAVE_N_DB_ROLE_CACHE_TTL_MS = 60_000;
export const HANDOVER_MANIFEST_NOTE = 'ZIP export & runbook download pending';
export const AGENCY_PAYOUT_LEDGER_NOTE = 'UTR bank statements pending live RazorpayX';
export const UTR_RECON_NOTE = 'Bank statement UTR feed pending live RazorpayX';

export interface WaveNApiContext {
  pool: QueryablePool | null;
  productApiCtx: ProductApiContext;
  txRole?: 'app_runtime';
}

interface WaveNPrincipal {
  userId: string;
  tenantId: string;
  role: ProductRole;
}

const verifiedRoleCache = new WeakMap<
  QueryablePool,
  { isSafe: boolean; checkedAtMs: number }
>();

export function clearWaveNRestrictedDbRoleCacheForPool(pool: QueryablePool): void {
  verifiedRoleCache.delete(pool);
}

const PAYOUT_LEDGER_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'q.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
  quotedRatePaise: { sqlExpr: 'q.quoted_rate_paise', pgType: 'bigint', defaultDir: 'desc' },
};

const THREE_WAY_MATCH_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'b.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
};

export type ThreeWayMatchStatus =
  | 'MATCHED'
  | 'MISSING_QUOTE'
  | 'MISSING_CLOSE'
  | 'MISSING_INVOICE'
  | 'HEADCOUNT_VARIANCE';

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
    if (hasCursor && (pgCode === '22007' || pgCode === '22008' || pgCode === '22P02')) {
      throw new KeysetCursorError();
    }
    throw err;
  }
}

function toSafeInt(val: unknown): number {
  const n = Number(val ?? 0);
  if (!Number.isSafeInteger(n) || n < 0) {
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
    throw new Error(`Timestamp/date cursor column "${col}" must be selected as ::text`);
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
  ctx: WaveNApiContext
): Promise<WaveNPrincipal | null> {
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
  if (cached && now - cached.checkedAtMs < WAVE_N_DB_ROLE_CACHE_TTL_MS) {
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
          console.warn(`[waveNApi] DB role check ROLLBACK failed code=${safeCode}`);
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
  ctx: WaveNApiContext
): Promise<QueryablePool | null> {
  if (!ctx.pool) {
    sendErr(res, 503, 'DATABASE_UNAVAILABLE', 'PostgreSQL database is not configured');
    return null;
  }
  const safe = await ensureRestrictedDbRole(ctx.pool, ctx.txRole);
  if (!safe) {
    sendErr(
      res,
      503,
      'DB_ROLE_UNSAFE',
      'Database connection must use a restricted non-superuser role'
    );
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
  return { status: 500, code: 'INTERNAL_ERROR', error: 'Unable to compute final read-view' };
}

export async function handleWaveNRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: WaveNApiContext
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
  if (!pathname.startsWith(WAVE_N_PREFIX)) {
    return false;
  }

  const principal = await resolveProductPrincipal(req, res, ctx);
  if (!principal) {
    // Response (401 or 403 CSRF/Origin) already written by resolveProductPrincipal.
    return true;
  }

  const subPath = pathname.slice(WAVE_N_PREFIX.length);
  const segments = subPath.split('/').filter(Boolean);
  const scope = segments[0] ?? '';
  const resource = segments[1] ?? '';

  const isHandoverManifest =
    segments.length === 2 && scope === 'admin' && resource === 'handover-manifest';
  const isPayoutLedger =
    segments.length === 2 && scope === 'agency' && resource === 'payout-ledger';
  const isCommercialSolver =
    segments.length === 2 && scope === 'admin' && resource === 'commercial-solver';
  const isUtrRecon =
    segments.length === 2 && scope === 'admin' && resource === 'utr-reconciliation';
  const isThreeWayMatch =
    segments.length === 2 && scope === 'admin' && resource === 'three-way-match';
  const isBatchReadiness =
    segments.length === 2 && scope === 'admin' && resource === 'batch-readiness';

  const known =
    isHandoverManifest ||
    isPayoutLedger ||
    isCommercialSolver ||
    isUtrRecon ||
    isThreeWayMatch ||
    isBatchReadiness;

  if (!known) {
    sendErr(res, 404, 'NOT_FOUND', 'Final view route not found');
    return true;
  }

  if (method !== 'GET') {
    setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
    sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Final view endpoints are strictly read-only GET');
    return true;
  }

  if (scope === 'admin' && principal.role !== 'ADMIN') {
    sendErr(res, 403, 'FORBIDDEN', 'Admin final views are restricted to ADMIN role');
    return true;
  }
  if (scope === 'agency' && principal.role !== 'AGENCY' && principal.role !== 'ADMIN') {
    sendErr(res, 403, 'FORBIDDEN', 'Agency final views require AGENCY or ADMIN role');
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
    // 1. GET /api/v1/final-views/admin/handover-manifest (O-09)
    if (isHandoverManifest) {
      const data = await withTenantTx(pool, txCtx, async (client) => {
        const [bookingsQ, invoicesQ, policiesQ, citiesQ, disputesQ, opsQ] = await Promise.all([
          client.query(`SELECT COUNT(*)::int AS cnt FROM atithi_product_v1.bookings`),
          client.query(`SELECT COUNT(*)::int AS cnt FROM atithi_product_v1.gst_invoices`),
          client.query(
            `SELECT COUNT(*)::int AS cnt
             FROM atithi_product_v1.policy_approvals
             WHERE decision = 'APPROVED'`
          ),
          client.query(`SELECT COUNT(*)::int AS cnt FROM atithi_product_v1.city_launch_configs`),
          client.query(`SELECT COUNT(*)::int AS cnt FROM atithi_product_v1.dispute_cases`),
          client.query(`SELECT COUNT(*)::int AS cnt FROM atithi_product_v1.ops_resource_records`),
        ]);

        return {
          source: 'PG16_LIVE' as const,
          generatedAt,
          note: HANDOVER_MANIFEST_NOTE,
          bookingsCount: toSafeInt(bookingsQ.rows[0]?.cnt),
          invoicesCount: toSafeInt(invoicesQ.rows[0]?.cnt),
          policiesApprovedCount: toSafeInt(policiesQ.rows[0]?.cnt),
          citiesCount: toSafeInt(citiesQ.rows[0]?.cnt),
          disputesCount: toSafeInt(disputesQ.rows[0]?.cnt),
          opsRecordsCount: toSafeInt(opsQ.rows[0]?.cnt),
        };
      });
      sendOk(res, data);
      return true;
    }

    // 2. GET /api/v1/final-views/agency/payout-ledger (C7)
    if (isPayoutLedger) {
      const keyset = parseKeysetParams(
        parsedUrl.searchParams,
        PAYOUT_LEDGER_SORT_ALLOWLIST,
        'createdAt'
      );
      if (!keyset.ok) {
        sendErr(res, 400, keyset.code, keyset.error);
        return true;
      }

      const data = await runKeysetQuery(keyset.params.cursor !== null, () =>
        withTenantTx(pool, txCtx, async (client) => {
          const params: unknown[] = [];
          let scopeSql = `q.status = 'ACCEPTED'`;
          if (principal.role === 'AGENCY') {
            params.push(principal.userId);
            scopeSql += ` AND q.agency_user_id = $${params.length}::uuid`;
          }
          const ks = buildKeysetClause(keyset.params, 'q.id', params.length + 1);
          params.push(...ks.values, keyset.params.limit + 1);

          const q = await client.query(
            `SELECT q.id,
                    q.booking_id,
                    b.title AS booking_title,
                    b.status AS booking_status,
                    q.agency_user_id,
                    q.quoted_rate_paise,
                    q.headcount,
                    (q.quoted_rate_paise * q.headcount)::bigint AS estimated_total_paise,
                    lc.status AS latest_shift_close_status,
                    q.created_at::text AS created_at_cursor
             FROM atithi_product_v1.shift_quotes q
             JOIN atithi_product_v1.bookings b
               ON b.tenant_id = q.tenant_id
              AND b.id = q.booking_id
             LEFT JOIN LATERAL (
               SELECT fsc.status
               FROM atithi_product_v1.finance_shift_closes fsc
               WHERE fsc.tenant_id = q.tenant_id
                 AND fsc.booking_id = q.booking_id
               ORDER BY fsc.created_at DESC, fsc.id DESC
               LIMIT 1
             ) lc ON true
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
            note: AGENCY_PAYOUT_LEDGER_NOTE,
            items: page.map((r) => ({
              quoteId: String(r.id),
              bookingId: String(r.booking_id),
              bookingTitle: String(r.booking_title),
              bookingStatus: String(r.booking_status),
              agencyUserId: String(r.agency_user_id),
              quotedRatePaise: toSafeInt(r.quoted_rate_paise),
              headcount: toSafeInt(r.headcount),
              estimatedTotalPaise: toSafeInt(r.estimated_total_paise),
              latestShiftCloseStatus:
                r.latest_shift_close_status == null
                  ? null
                  : String(r.latest_shift_close_status),
              createdAt: String(r.created_at_cursor),
            })),
            nextCursor,
          };
        })
      );
      sendOk(res, data);
      return true;
    }

    // 3. GET /api/v1/final-views/admin/commercial-solver (E-07)
    if (isCommercialSolver) {
      const data = await withTenantTx(pool, txCtx, async (client) => {
        const [invQ, quoteQ] = await Promise.all([
          client.query(
            `SELECT
               COUNT(*)::int AS cnt,
               COALESCE(SUM(taxable_paise), 0)::bigint AS taxable_sum,
               COALESCE(SUM(gst_paise), 0)::bigint AS gst_sum,
               COALESCE(SUM(total_paise), 0)::bigint AS total_sum
             FROM atithi_product_v1.gst_invoices`
          ),
          client.query(
            `SELECT
               COUNT(*)::int AS cnt,
               COALESCE(SUM(quoted_rate_paise * headcount), 0)::bigint AS quoted_sum
             FROM atithi_product_v1.shift_quotes
             WHERE status = 'ACCEPTED'`
          ),
        ]);

        const inv = invQ.rows[0] ?? {};
        const qt = quoteQ.rows[0] ?? {};

        return {
          source: 'PG16_LIVE' as const,
          generatedAt,
          invoiceCount: toSafeInt(inv.cnt),
          acceptedQuotesCount: toSafeInt(qt.cnt),
          totalTaxablePaise: toSafeInt(inv.taxable_sum),
          totalGstPaise: toSafeInt(inv.gst_sum),
          totalBilledPaise: toSafeInt(inv.total_sum),
          quotedTotalPaise: toSafeInt(qt.quoted_sum),
          workerFeePaise: 0 as const,
        };
      });
      sendOk(res, data);
      return true;
    }

    // 4. GET /api/v1/final-views/admin/utr-reconciliation (E-08)
    if (isUtrRecon) {
      const data = await withTenantTx(pool, txCtx, async (client) => {
        const closesQ = await client.query(
          `SELECT
             COUNT(*) FILTER (WHERE status = 'SUBMITTED')::int AS submitted_cnt,
             COUNT(*) FILTER (WHERE status = 'FINANCE_APPROVED')::int AS approved_cnt,
             COUNT(*) FILTER (WHERE status = 'DISPUTED')::int AS disputed_cnt
           FROM atithi_product_v1.finance_shift_closes`
        );

        // Safely inspect atithi_v14.payout_outbox only if table exists & current role has SELECT
        let payoutOutboxAccessible = false;
        const payoutOutbox = {
          pending: 0,
          dispatching: 0,
          retryWait: 0,
          succeeded: 0,
          deadLetter: 0,
          withUtrCount: 0,
        };

        const privQ = await client.query(
          `SELECT CASE
             WHEN to_regclass('atithi_v14.payout_outbox') IS NOT NULL
              AND has_table_privilege(current_user, 'atithi_v14.payout_outbox', 'SELECT')
             THEN true
             ELSE false
           END AS can_select`
        );

        if (privQ.rows[0]?.can_select === true) {
          payoutOutboxAccessible = true;
          const poQ = await client.query(
            `SELECT
               COUNT(*) FILTER (WHERE status = 'PENDING')::int AS pending_cnt,
               COUNT(*) FILTER (WHERE status = 'DISPATCHING')::int AS dispatching_cnt,
               COUNT(*) FILTER (WHERE status = 'RETRY_WAIT')::int AS retry_wait_cnt,
               COUNT(*) FILTER (WHERE status = 'SUCCEEDED')::int AS succeeded_cnt,
               COUNT(*) FILTER (WHERE status = 'DEAD_LETTER')::int AS dead_letter_cnt,
               COUNT(*) FILTER (
                 WHERE provider_utr IS NOT NULL AND btrim(provider_utr) <> ''
               )::int AS with_utr_cnt
             FROM atithi_v14.payout_outbox`
          );
          const po = poQ.rows[0] ?? {};
          payoutOutbox.pending = toSafeInt(po.pending_cnt);
          payoutOutbox.dispatching = toSafeInt(po.dispatching_cnt);
          payoutOutbox.retryWait = toSafeInt(po.retry_wait_cnt);
          payoutOutbox.succeeded = toSafeInt(po.succeeded_cnt);
          payoutOutbox.deadLetter = toSafeInt(po.dead_letter_cnt);
          payoutOutbox.withUtrCount = toSafeInt(po.with_utr_cnt);
        }

        const f = closesQ.rows[0] ?? {};
        return {
          source: 'PG16_LIVE' as const,
          generatedAt,
          note: UTR_RECON_NOTE,
          payoutOutboxAccessible,
          payoutOutbox,
          financeShiftCloses: {
            submitted: toSafeInt(f.submitted_cnt),
            financeApproved: toSafeInt(f.approved_cnt),
            disputed: toSafeInt(f.disputed_cnt),
          },
        };
      });
      sendOk(res, data);
      return true;
    }

    // 5. GET /api/v1/final-views/admin/three-way-match (E3)
    if (isThreeWayMatch) {
      const keyset = parseKeysetParams(
        parsedUrl.searchParams,
        THREE_WAY_MATCH_SORT_ALLOWLIST,
        'createdAt'
      );
      if (!keyset.ok) {
        sendErr(res, 400, keyset.code, keyset.error);
        return true;
      }

      const data = await runKeysetQuery(keyset.params.cursor !== null, () =>
        withTenantTx(pool, txCtx, async (client) => {
          const ks = buildKeysetClause(keyset.params, 'b.id', 1);
          const params: unknown[] = [...ks.values, keyset.params.limit + 1];

          const q = await client.query(
            `SELECT b.id AS booking_id,
                    b.title AS booking_title,
                    b.status AS booking_status,
                    b.headcount AS booked_headcount,
                    b.created_at::text AS created_at_cursor,
                    q_agg.accepted_quote_count,
                    q_agg.quoted_headcount,
                    q_agg.quoted_total_paise,
                    fsc_latest.status AS latest_shift_close_status,
                    fsc_latest.approved_headcount,
                    inv_agg.invoice_count,
                    inv_agg.invoiced_total_paise
             FROM atithi_product_v1.bookings b
             LEFT JOIN LATERAL (
               SELECT COUNT(*)::int AS accepted_quote_count,
                      COALESCE(SUM(q.headcount), 0)::int AS quoted_headcount,
                      COALESCE(SUM(q.quoted_rate_paise * q.headcount), 0)::bigint AS quoted_total_paise
               FROM atithi_product_v1.shift_quotes q
               WHERE q.tenant_id = b.tenant_id
                 AND q.booking_id = b.id
                 AND q.status = 'ACCEPTED'
             ) q_agg ON true
             LEFT JOIN LATERAL (
               SELECT fsc.status, fsc.approved_headcount
               FROM atithi_product_v1.finance_shift_closes fsc
               WHERE fsc.tenant_id = b.tenant_id
                 AND fsc.booking_id = b.id
               ORDER BY fsc.created_at DESC, fsc.id DESC
               LIMIT 1
             ) fsc_latest ON true
             LEFT JOIN LATERAL (
               SELECT COUNT(*)::int AS invoice_count,
                      COALESCE(SUM(inv.total_paise), 0)::bigint AS invoiced_total_paise
               FROM atithi_product_v1.gst_invoices inv
               WHERE inv.tenant_id = b.tenant_id
                 AND inv.booking_id = b.id
             ) inv_agg ON true
             WHERE ${ks.predicateSql}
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
                String(page[page.length - 1].booking_id)
              )
            : null;

          return {
            source: 'PG16_LIVE' as const,
            generatedAt,
            items: page.map((r) => {
              const bookedHeadcount = toSafeInt(r.booked_headcount);
              const acceptedQuoteCount = toSafeInt(r.accepted_quote_count);
              const quotedHeadcount = toSafeInt(r.quoted_headcount);
              const quotedTotalPaise = toSafeInt(r.quoted_total_paise);
              const invoiceCount = toSafeInt(r.invoice_count);
              const invoicedTotalPaise = toSafeInt(r.invoiced_total_paise);
              const latestShiftCloseStatus =
                r.latest_shift_close_status == null
                  ? null
                  : String(r.latest_shift_close_status);
              const approvedHeadcount =
                r.approved_headcount == null ? null : toSafeInt(r.approved_headcount);

              let matchStatus: ThreeWayMatchStatus;
              if (acceptedQuoteCount === 0) {
                matchStatus = 'MISSING_QUOTE';
              } else if (
                latestShiftCloseStatus !== 'FINANCE_APPROVED' ||
                approvedHeadcount === null
              ) {
                matchStatus = 'MISSING_CLOSE';
              } else if (invoiceCount === 0) {
                matchStatus = 'MISSING_INVOICE';
              } else if (
                approvedHeadcount !== bookedHeadcount ||
                quotedHeadcount !== bookedHeadcount
              ) {
                matchStatus = 'HEADCOUNT_VARIANCE';
              } else {
                matchStatus = 'MATCHED';
              }

              return {
                bookingId: String(r.booking_id),
                bookingTitle: String(r.booking_title),
                bookingStatus: String(r.booking_status),
                bookedHeadcount,
                acceptedQuoteCount,
                quotedHeadcount,
                quotedTotalPaise,
                latestShiftCloseStatus,
                approvedHeadcount,
                invoiceCount,
                invoicedTotalPaise,
                matchStatus,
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

    // 6. GET /api/v1/final-views/admin/batch-readiness (E5)
    if (isBatchReadiness) {
      const data = await withTenantTx(pool, txCtx, async (client) => {
        const q = await client.query(
          `SELECT
             COUNT(*) FILTER (WHERE status = 'FINANCE_APPROVED')::int AS approved_cnt,
             COALESCE(SUM(approved_headcount) FILTER (WHERE status = 'FINANCE_APPROVED'), 0)::int AS approved_headcount_total,
             COUNT(*) FILTER (WHERE status = 'SUBMITTED')::int AS submitted_cnt,
             COUNT(*) FILTER (WHERE status = 'DISPUTED')::int AS disputed_cnt
           FROM atithi_product_v1.finance_shift_closes`
        );
        const r = q.rows[0] ?? {};
        return {
          source: 'PG16_LIVE' as const,
          generatedAt,
          financeApprovedCount: toSafeInt(r.approved_cnt),
          financeApprovedHeadcountTotal: toSafeInt(r.approved_headcount_total),
          submittedPendingCount: toSafeInt(r.submitted_cnt),
          disputedCount: toSafeInt(r.disputed_cnt),
          executionStatus: 'PENDING_EXTERNAL_RAZORPAYX' as const,
        };
      });
      sendOk(res, data);
      return true;
    }

    sendErr(res, 404, 'NOT_FOUND', 'Final view route not found');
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
