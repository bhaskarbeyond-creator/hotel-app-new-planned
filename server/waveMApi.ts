/**
 * AtithiOps V14.64 — Wave M Read-Only Tenant, Compliance Vault, Standby Bench,
 * Monthly Close & Marketplace Gate Read-Views (`O-01`, `A-01`, `C4`, `E-10`, `M1`, `M4`)
 * mounted under `/api/v1/readiness-views/*`.
 *
 * Security & Compliance Guarantees:
 *   - Strictly READ-ONLY `GET` endpoints (non-GET -> 405 METHOD_NOT_ALLOWED).
 *   - ZERO new migrations — reads exclusively from existing forced-RLS tables in 001..013.
 *   - PACK-W96 cookie-auth parity: `authenticateProductRequest` (HttpOnly `__Host-ao_session` cookie +
 *     strict same-Origin/CSRF on mutations -> 403, Bearer fallback); missing/invalid/revoked -> 401.
 *   - Strict role isolation (`ADMIN` for O-01/E-10/M1/M4, `AGENCY` own-only / `ADMIN` for A-01/C4).
 *   - 60s TTL restricted DB role guard (`!rolsuper && !rolbypassrls` -> 503 DB_ROLE_UNSAFE).
 *   - Forced-RLS tenant-scoped transactions (`withTenantTx`).
 *   - Microsecond-safe keyset cursors (`created_at::text`, `updated_at::text`) & `::text` for all DATE columns.
 *   - Zero fabricated counts, zero raw PII/GPS, `₹0` worker fee invariant.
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

const WAVE_M_PREFIX = '/api/v1/readiness-views/';
export const WAVE_M_DB_ROLE_CACHE_TTL_MS = 60_000;
export const COMPLIANCE_VAULT_NOTE =
  'PAN/binary document verification pending external KYC';
export const MONTHLY_CLOSE_NOTE =
  'CA export pack sign-off pending external review';

export interface WaveMApiContext {
  pool: QueryablePool | null;
  productApiCtx: ProductApiContext;
  txRole?: 'app_runtime';
}

interface WaveMPrincipal {
  userId: string;
  tenantId: string;
  role: ProductRole;
}

const verifiedRoleCache = new WeakMap<
  QueryablePool,
  { isSafe: boolean; checkedAtMs: number }
>();

export function clearWaveMRestrictedDbRoleCacheForPool(pool: QueryablePool): void {
  verifiedRoleCache.delete(pool);
}

const COMPLIANCE_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'cd.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
  expiryDate: { sqlExpr: 'cd.expiry_date', pgType: 'date', defaultDir: 'asc' },
};

const STANDBY_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  updatedAt: { sqlExpr: 'p.updated_at', pgType: 'timestamptz', defaultDir: 'desc' },
  priorityRank: { sqlExpr: 'p.priority_rank', pgType: 'int', defaultDir: 'asc' },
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
  ctx: WaveMApiContext
): Promise<WaveMPrincipal | null> {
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
  if (cached && now - cached.checkedAtMs < WAVE_M_DB_ROLE_CACHE_TTL_MS) {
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
          console.warn(`[waveMApi] DB role check ROLLBACK failed code=${safeCode}`);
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
  ctx: WaveMApiContext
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
  return { status: 500, code: 'INTERNAL_ERROR', error: 'Unable to compute readiness read-view' };
}

export async function handleWaveMRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: WaveMApiContext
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
  if (!pathname.startsWith(WAVE_M_PREFIX)) {
    return false;
  }

  const principal = await resolveProductPrincipal(req, res, ctx);
  if (!principal) {
    // Response (401 or 403 CSRF/Origin) already written by resolveProductPrincipal.
    return true;
  }

  const subPath = pathname.slice(WAVE_M_PREFIX.length);
  const segments = subPath.split('/').filter(Boolean);
  const scope = segments[0] ?? '';
  const resource = segments[1] ?? '';

  const isTenantSummary =
    segments.length === 2 && scope === 'admin' && resource === 'tenant-summary';
  const isComplianceVault =
    segments.length === 2 && scope === 'agency' && resource === 'compliance-vault';
  const isStandbyBench =
    segments.length === 2 && scope === 'agency' && resource === 'standby-bench';
  const isMonthlyClose =
    segments.length === 2 && scope === 'admin' && resource === 'monthly-close';
  const isMarketplaceGates =
    segments.length === 2 && scope === 'admin' && resource === 'marketplace-gates';
  const isEcoCompliance =
    segments.length === 2 && scope === 'admin' && resource === 'eco-compliance';

  const known =
    isTenantSummary ||
    isComplianceVault ||
    isStandbyBench ||
    isMonthlyClose ||
    isMarketplaceGates ||
    isEcoCompliance;

  if (!known) {
    sendErr(res, 404, 'NOT_FOUND', 'Readiness view route not found');
    return true;
  }

  if (method !== 'GET') {
    setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
    sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Readiness view endpoints are strictly read-only GET');
    return true;
  }

  if (scope === 'admin' && principal.role !== 'ADMIN') {
    sendErr(res, 403, 'FORBIDDEN', 'Admin readiness views are restricted to ADMIN role');
    return true;
  }
  if (scope === 'agency' && principal.role !== 'AGENCY' && principal.role !== 'ADMIN') {
    sendErr(res, 403, 'FORBIDDEN', 'Agency readiness views require AGENCY or ADMIN role');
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
    // 1. GET /api/v1/readiness-views/admin/tenant-summary (O-01)
    if (isTenantSummary) {
      const data = await withTenantTx(pool, txCtx, async (client) => {
        const [usersQ, bookingsQ, citiesQ] = await Promise.all([
          client.query(
            `SELECT role, COUNT(*)::int AS cnt
             FROM atithi_product_v1.users
             GROUP BY role`
          ),
          client.query(`SELECT COUNT(*)::int AS cnt FROM atithi_product_v1.bookings`),
          client.query(
            `SELECT
               COUNT(*)::int AS total_cnt,
               COUNT(*) FILTER (WHERE launch_enabled = true)::int AS active_cnt
             FROM atithi_product_v1.city_launch_configs`
          ),
        ]);

        const usersByRole = { buyer: 0, agency: 0, worker: 0, admin: 0 };
        for (const r of usersQ.rows) {
          const role = String(r.role);
          const cnt = toSafeInt(r.cnt);
          if (role === 'BUYER') usersByRole.buyer = cnt;
          else if (role === 'AGENCY') usersByRole.agency = cnt;
          else if (role === 'WORKER') usersByRole.worker = cnt;
          else if (role === 'ADMIN') usersByRole.admin = cnt;
        }

        return {
          source: 'PG16_LIVE' as const,
          generatedAt,
          usersByRole,
          bookingsCount: toSafeInt(bookingsQ.rows[0]?.cnt),
          activeCitiesCount: toSafeInt(citiesQ.rows[0]?.active_cnt),
          cityLaunchCount: toSafeInt(citiesQ.rows[0]?.total_cnt),
        };
      });
      sendOk(res, data);
      return true;
    }

    // 2. GET /api/v1/readiness-views/agency/compliance-vault (A-01)
    if (isComplianceVault) {
      const keyset = parseKeysetParams(
        parsedUrl.searchParams,
        COMPLIANCE_SORT_ALLOWLIST,
        'createdAt'
      );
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
            scopeSql = `cd.agency_user_id = $${params.length}::uuid`;
          }
          const ks = buildKeysetClause(keyset.params, 'cd.id', params.length + 1);
          params.push(...ks.values, keyset.params.limit + 1);

          const q = await client.query(
            `WITH ist_today AS (
               SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date AS d
             )
             SELECT cd.id,
                    cd.agency_user_id,
                    cd.doc_type,
                    cd.ref_masked,
                    cd.expiry_date::text AS expiry_date_text,
                    cd.status AS verification_status,
                    CASE
                      WHEN cd.expiry_date < ist_today.d THEN 'EXPIRED'
                      WHEN cd.expiry_date <= ist_today.d + 30 THEN 'EXPIRING_SOON'
                      ELSE 'VALID'
                    END AS ist_expiry_state,
                    cd.created_at::text AS created_at_cursor
             FROM atithi_product_v1.agency_compliance_docs cd, ist_today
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
                  expiryDate: 'expiry_date_text',
                }),
                String(page[page.length - 1].id)
              )
            : null;

          return {
            source: 'PG16_LIVE' as const,
            generatedAt,
            note: COMPLIANCE_VAULT_NOTE,
            items: page.map((r) => ({
              docId: String(r.id),
              agencyUserId: String(r.agency_user_id),
              docType: String(r.doc_type),
              refMasked: String(r.ref_masked),
              expiryDate: String(r.expiry_date_text),
              verificationStatus: String(r.verification_status),
              istStatus: String(r.ist_expiry_state) as 'VALID' | 'EXPIRING_SOON' | 'EXPIRED',
              createdAt: String(r.created_at_cursor),
            })),
            nextCursor,
          };
        })
      );
      sendOk(res, data);
      return true;
    }

    // 3. GET /api/v1/readiness-views/agency/standby-bench (C4)
    if (isStandbyBench) {
      const keyset = parseKeysetParams(
        parsedUrl.searchParams,
        STANDBY_SORT_ALLOWLIST,
        'updatedAt'
      );
      if (!keyset.ok) {
        sendErr(res, 400, keyset.code, keyset.error);
        return true;
      }

      const data = await runKeysetQuery(keyset.params.cursor !== null, () =>
        withTenantTx(pool, txCtx, async (client) => {
          const scopeParams: unknown[] = [];
          let scopeSql = 'TRUE';
          if (principal.role === 'AGENCY') {
            scopeParams.push(principal.userId);
            scopeSql = `p.owner_agency_id = $${scopeParams.length}::uuid`;
          }

          const countsQ = await client.query(
            `SELECT
               COUNT(*) FILTER (WHERE p.availability_status = 'READY')::int AS ready_cnt,
               COUNT(*) FILTER (WHERE p.availability_status = 'ASSIGNED')::int AS assigned_cnt,
               COUNT(*) FILTER (WHERE p.availability_status = 'UNAVAILABLE')::int AS unavailable_cnt,
               COUNT(sc.id)::int AS active_claimed_cnt
             FROM atithi_product_v1.agency_standby_pool p
             LEFT JOIN atithi_product_v1.standby_claims sc
               ON sc.tenant_id = p.tenant_id
              AND sc.standby_pool_id = p.id
              AND sc.status = 'CLAIMED'
             WHERE ${scopeSql}`,
            scopeParams
          );

          const params: unknown[] = [...scopeParams];
          const ks = buildKeysetClause(keyset.params, 'p.id', params.length + 1);
          params.push(...ks.values, keyset.params.limit + 1);

          const q = await client.query(
            `SELECT p.id,
                    p.owner_agency_id,
                    p.worker_label_masked,
                    p.role_name,
                    p.priority_rank,
                    p.availability_status,
                    p.updated_at::text AS updated_at_cursor,
                    sc.id AS active_claim_id,
                    sc.booking_id AS active_claim_booking_id,
                    sc.status AS active_claim_status
             FROM atithi_product_v1.agency_standby_pool p
             LEFT JOIN atithi_product_v1.standby_claims sc
               ON sc.tenant_id = p.tenant_id
              AND sc.standby_pool_id = p.id
              AND sc.status = 'CLAIMED'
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
                  updatedAt: 'updated_at_cursor',
                  priorityRank: 'priority_rank',
                }),
                String(page[page.length - 1].id)
              )
            : null;

          const c = countsQ.rows[0] ?? {};
          return {
            source: 'PG16_LIVE' as const,
            generatedAt,
            counts: {
              ready: toSafeInt(c.ready_cnt),
              assigned: toSafeInt(c.assigned_cnt),
              unavailable: toSafeInt(c.unavailable_cnt),
              activeClaimed: toSafeInt(c.active_claimed_cnt),
            },
            items: page.map((r) => ({
              poolId: String(r.id),
              ownerAgencyId: r.owner_agency_id == null ? null : String(r.owner_agency_id),
              workerLabelMasked: String(r.worker_label_masked),
              roleName: String(r.role_name),
              priorityRank: toSafeInt(r.priority_rank),
              availabilityStatus: String(r.availability_status),
              activeClaimStatus: r.active_claim_status == null ? null : String(r.active_claim_status),
              activeClaimBookingId:
                r.active_claim_booking_id == null ? null : String(r.active_claim_booking_id),
              updatedAt: String(r.updated_at_cursor),
            })),
            nextCursor,
          };
        })
      );
      sendOk(res, data);
      return true;
    }

    // 4. GET /api/v1/readiness-views/admin/monthly-close (E-10)
    if (isMonthlyClose) {
      const data = await withTenantTx(pool, txCtx, async (client) => {
        const [invQ, notesQ, closesQ, polQ] = await Promise.all([
          client.query(
            `SELECT
               COUNT(*)::int AS cnt,
               COALESCE(SUM(taxable_paise), 0)::bigint AS taxable_sum,
               COALESCE(SUM(gst_paise), 0)::bigint AS gst_sum,
               COALESCE(SUM(total_paise), 0)::bigint AS total_sum,
               MIN(fy_code) AS min_fy,
               MAX(fy_code) AS max_fy
             FROM atithi_product_v1.gst_invoices`
          ),
          client.query(
            `SELECT
               COUNT(*)::int AS total_cnt,
               COUNT(*) FILTER (WHERE note_kind = 'CN')::int AS cn_cnt,
               COUNT(*) FILTER (WHERE note_kind = 'DN')::int AS dn_cnt
             FROM atithi_product_v1.gst_adjustment_notes`
          ),
          client.query(
            `SELECT
               COUNT(*) FILTER (WHERE status = 'SUBMITTED')::int AS submitted_cnt,
               COUNT(*) FILTER (WHERE status = 'FINANCE_APPROVED')::int AS approved_cnt,
               COUNT(*) FILTER (WHERE status = 'DISPUTED')::int AS disputed_cnt
             FROM atithi_product_v1.finance_shift_closes`
          ),
          client.query(
            `SELECT
               COUNT(*) FILTER (WHERE decision = 'APPROVED')::int AS approved_cnt,
               COUNT(*) FILTER (WHERE decision = 'REJECTED')::int AS rejected_cnt
             FROM atithi_product_v1.policy_approvals`
          ),
        ]);

        const i = invQ.rows[0] ?? {};
        const n = notesQ.rows[0] ?? {};
        const f = closesQ.rows[0] ?? {};
        const p = polQ.rows[0] ?? {};

        return {
          source: 'PG16_LIVE' as const,
          generatedAt,
          note: MONTHLY_CLOSE_NOTE,
          gstInvoices: {
            count: toSafeInt(i.cnt),
            taxablePaise: toSafeInt(i.taxable_sum),
            gstPaise: toSafeInt(i.gst_sum),
            totalPaise: toSafeInt(i.total_sum),
            minFy: i.min_fy ? String(i.min_fy) : null,
            maxFy: i.max_fy ? String(i.max_fy) : null,
          },
          gstAdjustmentNotes: {
            total: toSafeInt(n.total_cnt),
            creditNotes: toSafeInt(n.cn_cnt),
            debitNotes: toSafeInt(n.dn_cnt),
          },
          financeShiftCloses: {
            submitted: toSafeInt(f.submitted_cnt),
            financeApproved: toSafeInt(f.approved_cnt),
            disputed: toSafeInt(f.disputed_cnt),
          },
          policyApprovals: {
            approved: toSafeInt(p.approved_cnt),
            rejected: toSafeInt(p.rejected_cnt),
          },
        };
      });
      sendOk(res, data);
      return true;
    }

    // 5. GET /api/v1/readiness-views/admin/marketplace-gates (M1)
    if (isMarketplaceGates) {
      const data = await withTenantTx(pool, txCtx, async (client) => {
        const [docsQ, assignQ, polQ, cityQ] = await Promise.all([
          client.query(
            `WITH ist_today AS (
               SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date AS d
             )
             SELECT
               COUNT(*) FILTER (
                 WHERE status = 'VERIFIED' AND expiry_date >= ist_today.d
               )::int AS verified_cnt,
               COUNT(*) FILTER (
                 WHERE expiry_date < ist_today.d
               )::int AS expired_cnt
             FROM atithi_product_v1.agency_compliance_docs, ist_today`
          ),
          client.query(
            `SELECT COUNT(*)::int AS cnt
             FROM atithi_product_v1.worker_shift_assignments
             WHERE status IN ('ACTIVE', 'CONFIRMED')`
          ),
          client.query(
            `SELECT COUNT(*)::int AS cnt
             FROM atithi_product_v1.policy_approvals
             WHERE decision = 'APPROVED'`
          ),
          client.query(
            `SELECT COUNT(*)::int AS cnt
             FROM atithi_product_v1.city_launch_configs
             WHERE launch_enabled = true`
          ),
        ]);

        return {
          source: 'PG16_LIVE' as const,
          generatedAt,
          verifiedAgencyDocsCount: toSafeInt(docsQ.rows[0]?.verified_cnt),
          expiredAgencyDocsCount: toSafeInt(docsQ.rows[0]?.expired_cnt),
          activeAssignmentsCount: toSafeInt(assignQ.rows[0]?.cnt),
          approvedPoliciesCount: toSafeInt(polQ.rows[0]?.cnt),
          pilotEnabledCitiesCount: toSafeInt(cityQ.rows[0]?.cnt),
        };
      });
      sendOk(res, data);
      return true;
    }

    // 6. GET /api/v1/readiness-views/admin/eco-compliance (M4)
    if (isEcoCompliance) {
      const data = await withTenantTx(pool, txCtx, async (client) => {
        const [dispQ, invQ] = await Promise.all([
          client.query(`SELECT COUNT(*)::int AS cnt FROM atithi_product_v1.dispute_cases`),
          client.query(`SELECT COUNT(*)::int AS cnt FROM atithi_product_v1.gst_invoices`),
        ]);

        return {
          source: 'PG16_LIVE' as const,
          generatedAt,
          workerFeeInvariant: 'DB_ENFORCED_ZERO' as const,
          noSelfReferralCheck: 'DB_ENFORCED' as const,
          closedSystemCreditsOnly: true as const,
          caLegalOpinionStatus: 'PENDING_EXTERNAL' as const,
          disputeCount: toSafeInt(dispQ.rows[0]?.cnt),
          invoiceCount: toSafeInt(invQ.rows[0]?.cnt),
        };
      });
      sendOk(res, data);
      return true;
    }

    sendErr(res, 404, 'NOT_FOUND', 'Readiness view route not found');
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
