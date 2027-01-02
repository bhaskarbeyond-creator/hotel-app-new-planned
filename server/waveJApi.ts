/**
 * AtithiOps V14.61 — Wave J Read-Only Finance Reconciliation & Ledger Reporting
 * (`/api/v1/finance-reports/*`)
 *
 * Security & Compliance Guarantees:
 *   - Strictly READ-ONLY `GET` endpoints (non-GET -> 405 METHOD_NOT_ALLOWED).
 *   - ZERO new migrations — reads exclusively from existing forced-RLS tables in 001..013.
 *   - PACK-W96 cookie-auth parity: `authenticateProductRequest` (HttpOnly `__Host-ao_session` cookie +
 *     strict same-Origin/CSRF on mutations -> 403, Bearer fallback); missing/invalid/revoked -> 401.
 *   - ADMIN-only access (`403 FORBIDDEN` for BUYER, AGENCY, WORKER).
 *   - 60s TTL restricted DB role guard (`!rolsuper && !rolbypassrls` -> 503 DB_ROLE_UNSAFE).
 *   - Forced-RLS tenant-scoped transactions (`withTenantTx`).
 *   - Every rupee/paise value is a real SQL aggregate (`source: 'PG16_LIVE'`), ZERO mock numbers.
 *   - `created_at::text` preserves PG16 microsecond precision in keyset cursors.
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import { withTenantTx, type QueryablePool } from './db';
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
import { computeRecoverySplit5545 } from './waveIApi';
import { setMethodAllowHeader } from './v4MethodAllowHeader';

const WAVE_J_PREFIX = '/api/v1/finance-reports/';
export const WAVE_J_DB_ROLE_CACHE_TTL_MS = 60_000;
export const STATUTORY_TAX_DISCLAIMER =
  'TDS/TCS statutory rates pending signed CA confirmation';
export const DEAD_LETTER_PAYOUT_NOTE =
  'Live RazorpayX payout execution pending';
export const TRIAL_BALANCE_NOTE =
  'Internal GST invoice sum check (taxable + gst === total)';

export function redactLastError(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  const masked = String(raw).replace(/\d{6,}/g, '[REDACTED]');
  return masked.length > 120 ? masked.slice(0, 120) : masked;
}

export interface WaveJApiContext {
  pool: QueryablePool | null;
  productApiCtx: ProductApiContext;
  txRole?: 'app_runtime';
}

interface WaveJPrincipal {
  userId: string;
  tenantId: string;
  role: ProductRole;
}

const verifiedRoleCache = new WeakMap<
  QueryablePool,
  { isSafe: boolean; checkedAtMs: number }
>();

export function clearWaveJRestrictedDbRoleCacheForPool(pool: QueryablePool): void {
  verifiedRoleCache.delete(pool);
}

const OUTBOX_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'created_at', pgType: 'timestamptz', defaultDir: 'desc' },
};

const BOOKING_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'b.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
  status: { sqlExpr: 'b.status', pgType: 'text', defaultDir: 'asc' },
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
 * PACK-W96: cookie-auth parity with waveKApi.ts (PACK-W81) and waveE/F/D (PACK-W94).
 * Delegates to `authenticateProductRequest`: HttpOnly `__Host-ao_session` cookie sessions
 * (strict same-Origin + session-bound CSRF on state-changing methods) plus Bearer fallback.
 * Fail-closed: writes 403 (ORIGIN_FORBIDDEN / CSRF_INVALID) or 401 and returns null.
 */
async function resolveProductPrincipal(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: WaveJApiContext
): Promise<WaveJPrincipal | null> {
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
  if (cached && now - cached.checkedAtMs < WAVE_J_DB_ROLE_CACHE_TTL_MS) {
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
          console.warn(`[waveJApi] DB role check ROLLBACK failed code=${safeCode}`);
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
  ctx: WaveJApiContext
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
  return { status: 500, code: 'INTERNAL_ERROR', error: 'Unable to compute finance report' };
}

const KNOWN_REPORT_ROUTES = new Set([
  'trial-balance',
  'deferred-schedule',
  'tax-breakdown',
  'dead-letter-review',
  'cashflow-reserve',
  'event-profitability',
]);

export async function handleWaveJRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: WaveJApiContext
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
  if (!pathname.startsWith(WAVE_J_PREFIX)) {
    return false;
  }

  const principal = await resolveProductPrincipal(req, res, ctx);
  if (!principal) {
    // Response (401 or 403 CSRF/Origin) already written by resolveProductPrincipal.
    return true;
  }

  const subPath = pathname.slice(WAVE_J_PREFIX.length);
  const segments = subPath.split('/').filter(Boolean);
  const route = segments[0] ?? '';

  if (segments.length !== 1 || !KNOWN_REPORT_ROUTES.has(route)) {
    sendErr(res, 404, 'NOT_FOUND', 'Finance report route not found');
    return true;
  }

  if (method !== 'GET') {
    setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
    sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Finance report endpoints are strictly read-only GET');
    return true;
  }

  if (principal.role !== 'ADMIN') {
    sendErr(res, 403, 'FORBIDDEN', 'Finance reconciliation reports are restricted to ADMIN role');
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
    // 1. GET /api/v1/finance-reports/trial-balance (E-01)
    if (route === 'trial-balance') {
      const data = await withTenantTx(pool, txCtx, async (client) => {
        const invQ = await client.query(
          `SELECT COALESCE(SUM(taxable_paise), 0) AS taxable_paise,
                  COALESCE(SUM(gst_paise), 0) AS gst_paise,
                  COALESCE(SUM(total_paise), 0) AS total_paise,
                  COUNT(*)::int AS invoice_count
           FROM atithi_product_v1.gst_invoices`
        );
        const notesQ = await client.query(
          `SELECT COALESCE(SUM(CASE WHEN note_kind = 'CN' THEN amount_paise ELSE 0 END), 0) AS credit_notes_paise,
                  COALESCE(SUM(CASE WHEN note_kind = 'DN' THEN amount_paise ELSE 0 END), 0) AS debit_notes_paise,
                  COUNT(*) FILTER (WHERE note_kind = 'CN')::int AS cn_count,
                  COUNT(*) FILTER (WHERE note_kind = 'DN')::int AS dn_count
           FROM atithi_product_v1.gst_adjustment_notes`
        );
        const credQ = await client.query(
          `SELECT COALESCE(SUM(CASE WHEN entry_kind = 'GRANT' THEN delta_paise ELSE 0 END), 0) AS grant_paise,
                  COALESCE(SUM(CASE WHEN entry_kind = 'CONSUME' THEN delta_paise ELSE 0 END), 0) AS consume_paise,
                  COALESCE(SUM(CASE WHEN entry_kind = 'EXPIRE' THEN delta_paise ELSE 0 END), 0) AS expire_paise
           FROM atithi_product_v1.service_credit_ledger`
        );
        const dispQ = await client.query(
          `SELECT COALESCE(SUM(claimed_paise), 0) AS claimed_paise,
                  COALESCE(SUM(worker_fee_deduction_paise), 0) AS worker_fee_deduction_paise,
                  COUNT(*)::int AS dispute_count
           FROM atithi_product_v1.dispute_cases`
        );

        const taxablePaise = toSafeInt(invQ.rows[0]?.taxable_paise);
        const gstPaise = toSafeInt(invQ.rows[0]?.gst_paise);
        const totalPaise = toSafeInt(invQ.rows[0]?.total_paise);
        const creditNotesPaise = toSafeInt(notesQ.rows[0]?.credit_notes_paise);
        const debitNotesPaise = toSafeInt(notesQ.rows[0]?.debit_notes_paise);
        const grantPaise = toSafeInt(credQ.rows[0]?.grant_paise);
        const consumePaise = toSafeInt(credQ.rows[0]?.consume_paise);
        const expirePaise = toSafeInt(credQ.rows[0]?.expire_paise);
        const disputeClaimedPaise = toSafeInt(dispQ.rows[0]?.claimed_paise);
        const workerFeeDeductionPaise = toSafeInt(dispQ.rows[0]?.worker_fee_deduction_paise);
        const gstTotalCheckPaise = taxablePaise + gstPaise;

        return {
          source: 'PG16_LIVE' as const,
          generatedAt,
          invoices: {
            count: toSafeInt(invQ.rows[0]?.invoice_count),
            taxablePaise,
            gstPaise,
            totalPaise,
          },
          adjustmentNotes: {
            creditNotesCount: toSafeInt(notesQ.rows[0]?.cn_count),
            debitNotesCount: toSafeInt(notesQ.rows[0]?.dn_count),
            creditNotesPaise,
            debitNotesPaise,
          },
          serviceCredits: {
            grantPaise,
            consumePaise,
            expirePaise,
            netSignedPaise: grantPaise + consumePaise + expirePaise,
          },
          disputes: {
            count: toSafeInt(dispQ.rows[0]?.dispute_count),
            claimedPaise: disputeClaimedPaise,
            workerFeeDeductionPaise,
          },
          gstTotalCheckPaise,
          balanced: gstTotalCheckPaise === totalPaise,
          balancedNote: TRIAL_BALANCE_NOTE,
          workerFeeZeroInvariant: workerFeeDeductionPaise === 0,
        };
      });
      sendOk(res, data);
      return true;
    }

    // 2. GET /api/v1/finance-reports/deferred-schedule (E-02)
    if (route === 'deferred-schedule') {
      const data = await withTenantTx(pool, txCtx, async (client) => {
        const schedQ = await client.query(
          `SELECT fy_code,
                  to_char(issue_date, 'YYYY-MM') AS issue_month,
                  COUNT(*)::int AS invoice_count,
                  COALESCE(SUM(taxable_paise), 0) AS taxable_paise,
                  COALESCE(SUM(gst_paise), 0) AS gst_paise,
                  COALESCE(SUM(total_paise), 0) AS total_paise
           FROM atithi_product_v1.gst_invoices
           GROUP BY fy_code, to_char(issue_date, 'YYYY-MM')
           ORDER BY fy_code DESC, issue_month DESC`
        );
        const openBookingsQ = await client.query(
          `SELECT COUNT(*)::int AS open_bookings_count
           FROM atithi_product_v1.bookings
           WHERE status IN ('OPEN', 'ALLOCATED', 'IN_PROGRESS', 'RECONCILING')`
        );
        return {
          source: 'PG16_LIVE' as const,
          generatedAt,
          openBookingsCount: toSafeInt(openBookingsQ.rows[0]?.open_bookings_count),
          items: schedQ.rows.map((r) => ({
            fyCode: String(r.fy_code),
            issueMonth: String(r.issue_month),
            invoiceCount: toSafeInt(r.invoice_count),
            taxablePaise: toSafeInt(r.taxable_paise),
            gstPaise: toSafeInt(r.gst_paise),
            totalPaise: toSafeInt(r.total_paise),
          })),
        };
      });
      sendOk(res, data);
      return true;
    }

    // 3. GET /api/v1/finance-reports/tax-breakdown (E-03)
    if (route === 'tax-breakdown') {
      const data = await withTenantTx(pool, txCtx, async (client) => {
        const q = await client.query(
          `SELECT sac_code,
                  gst_rate_bps,
                  COUNT(*)::int AS invoice_count,
                  COALESCE(SUM(taxable_paise), 0) AS taxable_paise,
                  COALESCE(SUM(gst_paise), 0) AS gst_paise
           FROM atithi_product_v1.gst_invoices
           GROUP BY sac_code, gst_rate_bps
           ORDER BY sac_code ASC, gst_rate_bps ASC NULLS LAST`
        );
        return {
          source: 'PG16_LIVE' as const,
          generatedAt,
          disclaimer: STATUTORY_TAX_DISCLAIMER,
          items: q.rows.map((r) => ({
            sacCode: String(r.sac_code),
            gstRateBps: r.gst_rate_bps === null || r.gst_rate_bps === undefined ? null : toSafeInt(r.gst_rate_bps),
            rateBucket:
              r.gst_rate_bps === null || r.gst_rate_bps === undefined
                ? 'UNSPECIFIED_PRE_V1457'
                : `${(toSafeInt(r.gst_rate_bps) / 100).toFixed(2)}%`,
            invoiceCount: toSafeInt(r.invoice_count),
            taxablePaise: toSafeInt(r.taxable_paise),
            gstPaise: toSafeInt(r.gst_paise),
          })),
        };
      });
      sendOk(res, data);
      return true;
    }

    // 4. GET /api/v1/finance-reports/dead-letter-review (E-06)
    if (route === 'dead-letter-review') {
      const keyset = parseKeysetParams(parsedUrl.searchParams, OUTBOX_SORT_ALLOWLIST, 'createdAt');
      if (!keyset.ok) {
        sendErr(res, 400, keyset.code, keyset.error);
        return true;
      }

      const data = await runKeysetQuery(keyset.params.cursor !== null, () =>
        withTenantTx(pool, txCtx, async (client) => {
          const ks = buildKeysetClause(keyset.params, 'id', 1);
          const params: unknown[] = [...ks.values, keyset.params.limit + 1];
          const notifQ = await client.query(
            `SELECT id, template_key, purpose, locale, status, attempts, max_attempts,
                    created_at, created_at::text AS created_at_cursor, updated_at
             FROM atithi_product_v1.notification_outbox
             WHERE status = 'FAILED'
               AND ${ks.predicateSql}
             ${ks.orderBySql}
             LIMIT $${params.length}`,
            params
          );

          // Safely inspect atithi_v14.payout_outbox only if table exists & current role has SELECT
          let payoutOutboxAccessible = false;
          let payoutDeadLetters: Array<{
            id: string;
            idempotencyKey: string;
            amountPaise: number;
            channel: string;
            attempts: number;
            maxAttempts: number;
            lastError: string | null;
            createdAt: string;
          }> = [];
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
              `SELECT id, idempotency_key, amount_paise, channel, attempts, max_attempts, last_error, created_at
               FROM atithi_v14.payout_outbox
               WHERE status = 'DEAD_LETTER'
               ORDER BY created_at DESC, id DESC
               LIMIT 50`
            );
            payoutDeadLetters = poQ.rows.map((r) => ({
              id: String(r.id),
              idempotencyKey: String(r.idempotency_key),
              amountPaise: toSafeInt(r.amount_paise),
              channel: String(r.channel),
              attempts: toSafeInt(r.attempts),
              maxAttempts: toSafeInt(r.max_attempts),
              lastError: redactLastError(r.last_error),
              createdAt: parseIsoTimestamp(r.created_at),
            }));
          }

          const hasMore = notifQ.rows.length > keyset.params.limit;
          const page = hasMore ? notifQ.rows.slice(0, keyset.params.limit) : notifQ.rows;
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
            note: DEAD_LETTER_PAYOUT_NOTE,
            payoutOutboxAccessible,
            items: page.map((r) => ({
              id: String(r.id),
              templateKey: String(r.template_key),
              purpose: String(r.purpose),
              locale: String(r.locale),
              status: String(r.status),
              attempts: toSafeInt(r.attempts),
              maxAttempts: toSafeInt(r.max_attempts),
              createdAt: parseIsoTimestamp(r.created_at),
              updatedAt: parseIsoTimestamp(r.updated_at),
            })),
            payoutDeadLetters,
            nextCursor,
          };
        })
      );
      sendOk(res, data);
      return true;
    }

    // 5. GET /api/v1/finance-reports/cashflow-reserve (E-11)
    if (route === 'cashflow-reserve') {
      const data = await withTenantTx(pool, txCtx, async (client) => {
        const invQ = await client.query(
          `SELECT COALESCE(SUM(total_paise), 0) AS invoice_total_paise FROM atithi_product_v1.gst_invoices`
        );
        const notesQ = await client.query(
          `SELECT COALESCE(SUM(CASE WHEN note_kind = 'DN' THEN amount_paise ELSE 0 END), 0) AS dn_paise,
                  COALESCE(SUM(CASE WHEN note_kind = 'CN' THEN amount_paise ELSE 0 END), 0) AS cn_paise
           FROM atithi_product_v1.gst_adjustment_notes`
        );
        const credQ = await client.query(
          `SELECT COALESCE(SUM(delta_paise), 0) AS net_credits_paise
           FROM atithi_product_v1.service_credit_ledger`
        );
        const dispQ = await client.query(
          `SELECT COALESCE(SUM(claimed_paise), 0) AS open_exposure_paise,
                  COUNT(*)::int AS open_exposure_count
           FROM atithi_product_v1.dispute_cases
           WHERE disqualified_zero_fee = false
             AND status IN ('OPEN', 'UNDER_REVIEW', 'ARBITRATION')`
        );
        const invoiceTotalPaise = toSafeInt(invQ.rows[0]?.invoice_total_paise);
        const debitNotesPaise = toSafeInt(notesQ.rows[0]?.dn_paise);
        const creditNotesPaise = toSafeInt(notesQ.rows[0]?.cn_paise);
        const netBilledPaise = invoiceTotalPaise + debitNotesPaise - creditNotesPaise;
        const outstandingCreditsLiabilityPaise = toSafeInt(credQ.rows[0]?.net_credits_paise);
        const openDisputeExposurePaise = toSafeInt(dispQ.rows[0]?.open_exposure_paise);

        return {
          source: 'PG16_LIVE' as const,
          generatedAt,
          invoiceTotalPaise,
          debitNotesPaise,
          creditNotesPaise,
          netBilledPaise,
          outstandingCreditsLiabilityPaise,
          openDisputeExposurePaise,
          openDisputeExposureCount: toSafeInt(dispQ.rows[0]?.open_exposure_count),
          note: 'Commercial ledger position only — live bank balance integration not connected',
        };
      });
      sendOk(res, data);
      return true;
    }

    // 6. GET /api/v1/finance-reports/event-profitability (E12)
    if (route === 'event-profitability') {
      const keyset = parseKeysetParams(parsedUrl.searchParams, BOOKING_SORT_ALLOWLIST, 'createdAt');
      if (!keyset.ok) {
        sendErr(res, 400, keyset.code, keyset.error);
        return true;
      }

      const data = await runKeysetQuery(keyset.params.cursor !== null, () =>
        withTenantTx(pool, txCtx, async (client) => {
          const ks = buildKeysetClause(keyset.params, 'b.id', 1);
          const params: unknown[] = [...ks.values, keyset.params.limit + 1];
          const q = await client.query(
            `SELECT b.id,
                    b.title,
                    b.role_code,
                    b.headcount,
                    b.status,
                    b.created_at,
                    b.created_at::text AS created_at_cursor,
                    COALESCE(inv.invoiced_paise, 0) AS invoiced_paise,
                    COALESCE(adj.dn_paise, 0) AS dn_paise,
                    COALESCE(adj.cn_paise, 0) AS cn_paise,
                    COALESCE(dsp.active_claimed_paise, 0) AS active_claimed_paise,
                    COALESCE(dsp.dispute_count, 0) AS dispute_count,
                    cls.latest_close_status,
                    cls.latest_approved_headcount
             FROM atithi_product_v1.bookings b
             LEFT JOIN (
               SELECT booking_id, SUM(total_paise) AS invoiced_paise
               FROM atithi_product_v1.gst_invoices
               WHERE booking_id IS NOT NULL
               GROUP BY booking_id
             ) inv ON inv.booking_id = b.id
             LEFT JOIN (
               SELECT gi.booking_id,
                      SUM(CASE WHEN n.note_kind = 'DN' THEN n.amount_paise ELSE 0 END) AS dn_paise,
                      SUM(CASE WHEN n.note_kind = 'CN' THEN n.amount_paise ELSE 0 END) AS cn_paise
               FROM atithi_product_v1.gst_adjustment_notes n
               JOIN atithi_product_v1.gst_invoices gi ON gi.id = n.invoice_id
               WHERE gi.booking_id IS NOT NULL
               GROUP BY gi.booking_id
             ) adj ON adj.booking_id = b.id
             LEFT JOIN (
               SELECT booking_id,
                      SUM(CASE WHEN disqualified_zero_fee = false THEN claimed_paise ELSE 0 END) AS active_claimed_paise,
                      COUNT(*)::int AS dispute_count
               FROM atithi_product_v1.dispute_cases
               WHERE booking_id IS NOT NULL
               GROUP BY booking_id
             ) dsp ON dsp.booking_id = b.id
             LEFT JOIN LATERAL (
               SELECT status AS latest_close_status,
                      approved_headcount AS latest_approved_headcount
               FROM atithi_product_v1.finance_shift_closes f
               WHERE f.booking_id = b.id
               ORDER BY f.created_at DESC, f.id DESC
               LIMIT 1
             ) cls ON true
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
                  status: 'status',
                }),
                String(page[page.length - 1].id)
              )
            : null;

          return {
            source: 'PG16_LIVE' as const,
            generatedAt,
            items: page.map((r) => {
              const invoicedPaise = toSafeInt(r.invoiced_paise);
              const debitNotesPaise = toSafeInt(r.dn_paise);
              const creditNotesPaise = toSafeInt(r.cn_paise);
              const claimedPaise = toSafeInt(r.active_claimed_paise);
              const split =
                claimedPaise <= 100_000_000
                  ? computeRecoverySplit5545(claimedPaise, claimedPaise === 0)
                  : (() => {
                      const buyerPaise = Math.floor((claimedPaise * 55 + 50) / 100);
                      return {
                        buyerPaise,
                        agencyPaise: claimedPaise - buyerPaise,
                        workerPaise: 0 as const,
                      };
                    })();
              return {
                bookingId: String(r.id),
                title: String(r.title),
                roleCode: String(r.role_code),
                headcount: toSafeInt(r.headcount),
                bookingStatus: String(r.status),
                invoicedPaise,
                debitNotesPaise,
                creditNotesPaise,
                netBilledPaise: invoicedPaise + debitNotesPaise - creditNotesPaise,
                disputeCount: toSafeInt(r.dispute_count),
                disputeClaimedPaise: claimedPaise,
                buyerRecoveryPaise: split.buyerPaise,
                agencyRecoveryPaise: split.agencyPaise,
                workerDeductionPaise: 0 as const,
                latestCloseStatus: r.latest_close_status ? String(r.latest_close_status) : null,
                latestApprovedHeadcount:
                  r.latest_approved_headcount === null || r.latest_approved_headcount === undefined
                    ? null
                    : toSafeInt(r.latest_approved_headcount),
                createdAt: parseIsoTimestamp(r.created_at),
              };
            }),
            nextCursor,
          };
        })
      );
      sendOk(res, data);
      return true;
    }

    sendErr(res, 404, 'NOT_FOUND', 'Finance report route not found');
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
