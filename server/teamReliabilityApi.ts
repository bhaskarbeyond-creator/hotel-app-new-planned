/**
 * AtithiOps V15.07 — Wave V4-08H.2: Team Lead & Agency Reliability Read API
 *
 * Mounted via `server/standbyCalloutsApi.ts`:
 *   - GET /api/v1/standby-callouts/reliability?view=captains|coverage|partners|feedback|sla|tier
 *
 * Security, Privacy & M3 Fairness Guarantees:
 *   - Cookie session (`__Host-ao_session` + strict Origin + CSRF) OR Bearer token via `authenticateProductRequest`.
 *   - 60s TTL restricted DB role guard (`!rolsuper && !rolbypassrls` -> `503 DB_ROLE_UNSAFE`).
 *   - Forced-RLS tenant-scoped read transactions (`withTenantTx`).
 *   - M3 `k >= 5` suppression on all cohort metrics & scores (`UNKNOWN`/`INSUFFICIENT_SAMPLE` never rendered as `0`).
 *   - `STANDBY_DECLINED` & `STANDBY_TIMEOUT` remain strictly zero-penalty (`weight_bps = 0`).
 *   - Keyset pagination `(created_at, id)` (`limit` clamped `1..100`).
 *   - Zero raw phone, email, Aadhaar, PAN, exact GPS, or raw notes in responses (masked aliases only).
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
  ProductApiError,
  type ProductApiContext,
  type ProductRole,
} from './productApi';
import { applyKAnonymityBucket, K_ANONYMITY_MIN_K, type SupplyDensityBand } from './waveSApi';
import { setMethodAllowHeader } from './v4MethodAllowHeader';

export const RELIABILITY_VIEWS = [
  'captains',
  'coverage',
  'partners',
  'feedback',
  'sla',
  'tier',
] as const;
export type ReliabilityView = (typeof RELIABILITY_VIEWS)[number];

export type ReliabilityDataState = 'NO_DATA' | 'INSUFFICIENT_SAMPLE' | 'SUFFICIENT';
export type ReliabilityStandingTier =
  | 'UNRATED_INSUFFICIENT_SAMPLE'
  | 'GOLD_STANDING'
  | 'SILVER_STANDING'
  | 'WATCHLIST';

export interface ReliabilityApiContext {
  pool: QueryablePool | null;
  productApiCtx: ProductApiContext;
  txRole?: 'app_runtime';
}

interface ReliabilityPrincipal {
  userId: string;
  tenantId: string;
  role: ProductRole;
}

const DB_ROLE_CACHE_TTL_MS = 60_000;
const ZONE_CODE_REGEX = /^[A-Z0-9_-]{2,24}$/;

const verifiedRoleCache = new WeakMap<
  QueryablePool,
  { isSafe: boolean; checkedAtMs: number }
>();

export function clearReliabilityRoleCacheForPool(pool: QueryablePool): void {
  verifiedRoleCache.delete(pool);
}

const CAPTAIN_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'btl.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
};

const COVERAGE_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'vgc.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
};

const PARTNER_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'op.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
};

const FEEDBACK_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'b.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
};

export interface CohortMetricSummary {
  dataState: ReliabilityDataState;
  suppressed: boolean;
  cohortBand: SupplyDensityBand | 'NONE';
  sampleSize: number | null;
  value: number | null;
}

/**
 * Pure M3 k>=5 cohort aggregator guaranteeing unknown/insufficient != zero.
 * Never coerces NULL or k<5 sample metrics into 0.
 */
export function summarizeCohortMetric(
  rawSampleSize: number | null | undefined,
  rawValue: number | null | undefined
): CohortMetricSummary {
  if (
    rawSampleSize === null ||
    rawSampleSize === undefined ||
    !Number.isFinite(rawSampleSize) ||
    rawSampleSize < 0
  ) {
    return {
      dataState: 'NO_DATA',
      suppressed: false,
      cohortBand: 'NONE',
      sampleSize: null,
      value: null,
    };
  }
  const n = Math.trunc(rawSampleSize);
  if (n === 0) {
    return {
      dataState: 'NO_DATA',
      suppressed: false,
      cohortBand: 'NONE',
      sampleSize: 0,
      value: null,
    };
  }
  const bucket = applyKAnonymityBucket(n, K_ANONYMITY_MIN_K);
  if (n < K_ANONYMITY_MIN_K) {
    return {
      dataState: 'INSUFFICIENT_SAMPLE',
      suppressed: true,
      cohortBand: '<5',
      sampleSize: null,
      value: null,
    };
  }
  const cleanValue =
    rawValue !== null && rawValue !== undefined && Number.isFinite(rawValue)
      ? Math.round(rawValue)
      : null;
  return {
    dataState: cleanValue === null ? 'NO_DATA' : 'SUFFICIENT',
    suppressed: false,
    cohortBand: bucket.band,
    sampleSize: n,
    value: cleanValue,
  };
}

export function classifyStandingTier(
  slaRateBps: number | null,
  sampleSize: number | null
): ReliabilityStandingTier {
  if (sampleSize === null || sampleSize < K_ANONYMITY_MIN_K || slaRateBps === null) {
    return 'UNRATED_INSUFFICIENT_SAMPLE';
  }
  if (slaRateBps >= 9500) return 'GOLD_STANDING';
  if (slaRateBps >= 8500) return 'SILVER_STANDING';
  return 'WATCHLIST';
}

export function maskEntityAlias(prefix: 'WRK' | 'AGN', id: string | null | undefined): string {
  if (!id) return `${prefix}-0000`;
  const hex = id.replace(/-/g, '').slice(-4).toUpperCase();
  return `${prefix}-${hex.padStart(4, '0')}`;
}

export function isViewAllowedForRole(role: ProductRole, view: ReliabilityView): boolean {
  if (role === 'ADMIN') return true;
  if (role === 'WORKER') return false;
  if (role === 'BUYER') {
    return view === 'captains' || view === 'coverage' || view === 'partners' || view === 'feedback';
  }
  if (role === 'AGENCY') {
    return view === 'captains' || view === 'coverage' || view === 'feedback' || view === 'sla' || view === 'tier';
  }
  return false;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  if (res.headersSent) return;
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

function sendOk(res: ServerResponse, payload: Record<string, unknown>): void {
  sendJson(res, 200, { ok: true, ...payload });
}

function sendErr(res: ServerResponse, status: number, code: string, error: string): void {
  sendJson(res, status, { ok: false, code, error });
}

async function resolvePrincipal(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ReliabilityApiContext
): Promise<ReliabilityPrincipal | null> {
  try {
    const auth = await authenticateProductRequest(req, ctx.productApiCtx);
    if (!auth.ok) {
      sendErr(res, auth.status, auth.error, auth.reason ?? 'Authentication required');
      return null;
    }
    return {
      userId: auth.claims.sub.toLowerCase(),
      tenantId: auth.claims.tenantId.toLowerCase(),
      role: auth.claims.role,
    };
  } catch (err) {
    if (err instanceof ProductApiError) {
      sendErr(res, err.status, err.code, err.message);
      return null;
    }
    sendErr(res, 401, 'UNAUTHORIZED', 'Authentication required');
    return null;
  }
}

async function requireSafePool(
  res: ServerResponse,
  ctx: ReliabilityApiContext
): Promise<QueryablePool | null> {
  if (!ctx.pool) {
    sendErr(res, 503, 'DB_UNAVAILABLE', 'PostgreSQL persistence is not configured');
    return null;
  }
  const now = ctx.productApiCtx.nowMs();
  const cached = verifiedRoleCache.get(ctx.pool);
  if (cached && now - cached.checkedAtMs < DB_ROLE_CACHE_TTL_MS) {
    if (!cached.isSafe) {
      sendErr(res, 503, 'DB_ROLE_UNSAFE', 'PostgreSQL runtime role must satisfy !rolsuper AND !rolbypassrls');
      return null;
    }
    return ctx.pool;
  }

  try {
    const r = await ctx.pool.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
      `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user LIMIT 1`
    );
    const row = r.rows[0];
    const isSafe = Boolean(row && !row.rolsuper && !row.rolbypassrls);
    verifiedRoleCache.set(ctx.pool, { isSafe, checkedAtMs: now });
    if (!isSafe) {
      sendErr(res, 503, 'DB_ROLE_UNSAFE', 'PostgreSQL runtime role must satisfy !rolsuper AND !rolbypassrls');
      return null;
    }
    return ctx.pool;
  } catch {
    sendErr(res, 503, 'DB_UNAVAILABLE', 'Unable to verify PostgreSQL runtime role safety');
    return null;
  }
}

function mapPgError(err: unknown): { status: number; code: string; error: string } {
  const e = err as { code?: string; message?: string };
  if (e?.code === '22P02') {
    return { status: 400, code: 'INVALID_ID', error: 'Invalid UUID syntax' };
  }
  if (e?.code === '42501') {
    return { status: 403, code: 'FORBIDDEN', error: 'Operation denied by row-level policy' };
  }
  return { status: 500, code: 'INTERNAL_ERROR', error: 'Unexpected reliability service error' };
}

export async function handleTeamReliabilityRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ReliabilityApiContext,
  parsedUrl: URL
): Promise<boolean> {
  if ((req.method ?? 'GET') !== 'GET') {
    setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6 - /api/v1/team-reliability is a read-only view
    sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET is allowed on /reliability');
    return true;
  }

  const rawView = (parsedUrl.searchParams.get('view') ?? 'captains').trim().toLowerCase();
  if (!RELIABILITY_VIEWS.includes(rawView as ReliabilityView)) {
    sendErr(
      res,
      400,
      'INVALID_VIEW',
      `view must be one of: ${RELIABILITY_VIEWS.join(', ')}`
    );
    return true;
  }
  const view = rawView as ReliabilityView;

  const zoneFilterRaw = parsedUrl.searchParams.get('zoneCode')?.trim().toUpperCase() || null;
  if (zoneFilterRaw && !ZONE_CODE_REGEX.test(zoneFilterRaw)) {
    sendErr(res, 400, 'INVALID_ZONE_CODE', 'zoneCode must match ^[A-Z0-9_-]{2,24}$');
    return true;
  }

  const principal = await resolvePrincipal(req, res, ctx);
  if (!principal) return true;

  if (!isViewAllowedForRole(principal.role, view)) {
    sendErr(
      res,
      403,
      'FORBIDDEN',
      `Role ${principal.role} is not authorized for reliability view '${view}'`
    );
    return true;
  }

  const sortSpec =
    view === 'coverage'
      ? COVERAGE_SORT_ALLOWLIST
      : view === 'partners'
        ? PARTNER_SORT_ALLOWLIST
        : view === 'feedback'
          ? FEEDBACK_SORT_ALLOWLIST
          : CAPTAIN_SORT_ALLOWLIST;
  const keyset = parseKeysetParams(parsedUrl.searchParams, sortSpec, 'createdAt');
  if (!keyset.ok) {
    sendErr(res, 400, keyset.code, keyset.error);
    return true;
  }

  const pool = await requireSafePool(res, ctx);
  if (!pool) return true;

  const nowIso = new Date(ctx.productApiCtx.nowMs()).toISOString();
  const txCtx = { tenantId: principal.tenantId, ...(ctx.txRole ? { role: ctx.txRole } : {}) };

  try {
    const data = await withTenantTx(pool, txCtx, async (c) => {
      let buyerPropertyId: string | null = null;
      if (principal.role === 'BUYER') {
        const uRes = await c.query<{ property_id: string | null; active: boolean }>(
          `SELECT property_id, active
             FROM atithi_product_v1.users
            WHERE tenant_id = $1 AND id = $2
            LIMIT 1`,
          [principal.tenantId, principal.userId]
        );
        const u = uRes.rows[0];
        if (!u || !u.active) return { kind: 'FORBIDDEN' as const };
        buyerPropertyId = u.property_id ? String(u.property_id).toLowerCase() : null;
      }

      if (view === 'captains') {
        const params: unknown[] = [principal.tenantId];
        let scopeSql = 'TRUE';
        if (principal.role === 'BUYER') {
          params.push(principal.userId, buyerPropertyId);
          scopeSql = `(b.buyer_user_id = $${params.length - 1} OR ($${params.length}::uuid IS NOT NULL AND b.property_id = $${params.length}::uuid))`;
        } else if (principal.role === 'AGENCY') {
          params.push(principal.userId);
          scopeSql = `(
            btl.assigned_by_user_id = $${params.length}
            OR EXISTS (
              SELECT 1 FROM atithi_product_v1.workers w
               WHERE w.tenant_id = btl.tenant_id
                 AND w.user_id = btl.worker_id
                 AND w.agency_id = $${params.length}
            )
            OR EXISTS (
              SELECT 1 FROM atithi_product_v1.shift_quotes sq
               WHERE sq.tenant_id = btl.tenant_id
                 AND sq.booking_id = btl.booking_id
                 AND sq.agency_user_id = $${params.length}
                 AND sq.status = 'ACCEPTED'
            )
          )`;
        }
        if (zoneFilterRaw) {
          params.push(zoneFilterRaw);
          scopeSql += ` AND v.zone_code = $${params.length}`;
        }

        const ks = buildKeysetClause(keyset.params, 'btl.id', params.length + 1);
        params.push(...ks.values, keyset.params.limit + 1);

        const q = await c.query(
          `SELECT btl.id, btl.booking_id, btl.worker_id, btl.status, btl.is_cold_start,
                  btl.booster_unlocked, btl.created_at::text AS created_at_text,
                  b.title AS booking_title, b.role_code, b.starts_at::text AS starts_at_text,
                  COALESCE(tlo.lead_opt_in, false) AS lead_opt_in,
                  v.zone_code, v.venue_label,
                  COALESCE(rstats.rating_count, 0)::int AS rating_count,
                  rstats.avg_score_x100::int AS avg_score_x100,
                  COALESCE(sigstats.signal_count, 0)::int AS signal_count,
                  COALESCE(sigstats.net_weight_bps, 0)::int AS net_weight_bps
             FROM atithi_product_v1.booking_team_leads btl
             JOIN atithi_product_v1.bookings b
               ON b.tenant_id = btl.tenant_id AND b.id = btl.booking_id
             LEFT JOIN atithi_product_v1.team_lead_opt_ins tlo
               ON tlo.tenant_id = btl.tenant_id AND tlo.worker_id = btl.worker_id
             LEFT JOIN LATERAL (
               SELECT vc.zone_code, vc.venue_label
                 FROM atithi_product_v1.venue_geofence_configs vc
                WHERE vc.tenant_id = b.tenant_id
                  AND (
                    (b.venue_config_id IS NOT NULL AND vc.id = b.venue_config_id)
                    OR (b.venue_config_id IS NULL AND vc.property_id = b.property_id AND vc.active = true)
                  )
                ORDER BY (vc.id = b.venue_config_id) DESC NULLS LAST, vc.updated_at DESC, vc.id DESC
                LIMIT 1
             ) v ON true
             LEFT JOIN LATERAL (
               SELECT COUNT(*)::int AS rating_count,
                      ROUND(AVG(sr.score) * 100)::int AS avg_score_x100
                 FROM atithi_product_v1.shift_ratings sr
                WHERE sr.tenant_id = btl.tenant_id
                  AND btl.worker_id IS NOT NULL
                  AND sr.ratee_user_id = btl.worker_id
             ) rstats ON true
             LEFT JOIN LATERAL (
               SELECT COUNT(*) FILTER (
                        WHERE rse.signal_code NOT IN ('STANDBY_DECLINED', 'STANDBY_TIMEOUT')
                      )::int AS signal_count,
                      COALESCE(SUM(
                        CASE
                          WHEN rse.signal_code IN ('STANDBY_DECLINED', 'STANDBY_TIMEOUT') THEN 0
                          ELSE rse.weight_bps
                        END
                      ), 0)::int AS net_weight_bps
                 FROM atithi_product_v1.reliability_signal_events rse
                 JOIN atithi_product_v1.workers w
                   ON w.tenant_id = rse.tenant_id AND w.id = rse.worker_id
                WHERE rse.tenant_id = btl.tenant_id
                  AND btl.worker_id IS NOT NULL
                  AND w.user_id = btl.worker_id
             ) sigstats ON true
            WHERE btl.tenant_id = $1
              AND ${scopeSql}
              AND ${ks.predicateSql}
            ${ks.orderBySql}
            LIMIT $${params.length}`,
          params
        );

        const hasMore = q.rows.length > keyset.params.limit;
        const page = hasMore ? q.rows.slice(0, keyset.params.limit) : q.rows;
        const last = page[page.length - 1] as Record<string, unknown> | undefined;
        const nextCursor =
          hasMore && last
            ? encodeKeysetCursor('createdAt', String(last.created_at_text ?? ''), String(last.id))
            : null;

        return {
          kind: 'OK' as const,
          items: page.map((r) => {
            const ratingMetric = summarizeCohortMetric(
              Number(r.rating_count ?? 0),
              r.avg_score_x100 !== null && r.avg_score_x100 !== undefined ? Number(r.avg_score_x100) : null
            );
            const signalMetric = summarizeCohortMetric(
              Number(r.signal_count ?? 0),
              r.net_weight_bps !== null && r.net_weight_bps !== undefined ? Number(r.net_weight_bps) : null
            );
            return {
              id: String(r.id).toLowerCase(),
              bookingId: String(r.booking_id).toLowerCase(),
              bookingTitle: String(r.booking_title ?? ''),
              roleCode: String(r.role_code ?? ''),
              startsAt: String(r.starts_at_text ?? ''),
              workerAlias: maskEntityAlias('WRK', r.worker_id ? String(r.worker_id) : null),
              status: String(r.status),
              leadOptIn: Boolean(r.lead_opt_in),
              isColdStart: Boolean(r.is_cold_start),
              boosterUnlocked: Boolean(r.booster_unlocked),
              zoneCode: r.zone_code ? String(r.zone_code) : null,
              venueLabel: r.venue_label ? String(r.venue_label) : null,
              ratingSummary: ratingMetric,
              signalSummary: signalMetric,
              createdAt: String(r.created_at_text ?? ''),
            };
          }),
          nextCursor,
        };
      }

      if (view === 'coverage') {
        const params: unknown[] = [principal.tenantId];
        let scopeSql = 'vgc.active = true';
        if (principal.role === 'BUYER') {
          params.push(principal.userId, buyerPropertyId);
          scopeSql += ` AND (vgc.buyer_user_id = $${params.length - 1} OR ($${params.length}::uuid IS NOT NULL AND vgc.property_id = $${params.length}::uuid))`;
        }
        if (zoneFilterRaw) {
          params.push(zoneFilterRaw);
          scopeSql += ` AND vgc.zone_code = $${params.length}`;
        }
        const agencyPoolFilter =
          principal.role === 'AGENCY'
            ? (() => {
                params.push(principal.userId);
                return `AND asp.owner_agency_id = $${params.length}`;
              })()
            : '';
        const ks = buildKeysetClause(keyset.params, 'vgc.id', params.length + 1);
        params.push(...ks.values, keyset.params.limit + 1);

        const q = await c.query(
          `SELECT vgc.id, vgc.venue_label, vgc.zone_code, vgc.radius_meters,
                  vgc.property_id, vgc.created_at::text AS created_at_text,
                  COALESCE(pool_agg.ready_count, 0)::int AS standby_ready_count,
                  COALESCE(lead_agg.total_bookings, 0)::int AS total_bookings,
                  COALESCE(lead_agg.lead_covered_bookings, 0)::int AS lead_covered_bookings
             FROM atithi_product_v1.venue_geofence_configs vgc
             LEFT JOIN LATERAL (
               SELECT COUNT(*) FILTER (
                        WHERE asp.availability_status = 'READY'
                          ${agencyPoolFilter}
                      )::int AS ready_count
                 FROM atithi_product_v1.agency_standby_pool asp
                WHERE asp.tenant_id = vgc.tenant_id
                  AND asp.zone_code = vgc.zone_code
             ) pool_agg ON true
             LEFT JOIN LATERAL (
               SELECT COUNT(DISTINCT b.id)::int AS total_bookings,
                      COUNT(DISTINCT btl.booking_id) FILTER (
                        WHERE btl.status IN ('ASSIGNED', 'BACKUP_ACTIVATED', 'COMPLETED')
                      )::int AS lead_covered_bookings
                 FROM atithi_product_v1.bookings b
                 LEFT JOIN atithi_product_v1.booking_team_leads btl
                   ON btl.tenant_id = b.tenant_id AND btl.booking_id = b.id
                WHERE b.tenant_id = vgc.tenant_id
                  AND b.status <> 'CANCELLED'
                  AND (
                    b.venue_config_id = vgc.id
                    OR (b.venue_config_id IS NULL AND vgc.property_id IS NOT NULL AND b.property_id = vgc.property_id)
                  )
             ) lead_agg ON true
            WHERE vgc.tenant_id = $1
              AND ${scopeSql}
              AND ${ks.predicateSql}
            ${ks.orderBySql}
            LIMIT $${params.length}`,
          params
        );

        const hasMore = q.rows.length > keyset.params.limit;
        const page = hasMore ? q.rows.slice(0, keyset.params.limit) : q.rows;
        const last = page[page.length - 1] as Record<string, unknown> | undefined;
        const nextCursor =
          hasMore && last
            ? encodeKeysetCursor('createdAt', String(last.created_at_text ?? ''), String(last.id))
            : null;

        return {
          kind: 'OK' as const,
          items: page.map((r) => {
            const totalBookings = Number(r.total_bookings ?? 0);
            const covered = Number(r.lead_covered_bookings ?? 0);
            const standbyReady = Number(r.standby_ready_count ?? 0);
            const coverageRateBps =
              totalBookings > 0 ? Math.round((covered / totalBookings) * 10000) : null;
            return {
              id: String(r.id).toLowerCase(),
              zoneCode: String(r.zone_code),
              venueLabel: String(r.venue_label),
              radiusMeters: Number(r.radius_meters),
              standbyBand: standbyReady === 0 ? 'NONE' : applyKAnonymityBucket(standbyReady, K_ANONYMITY_MIN_K).band,
              standbySuppressed: standbyReady > 0 && standbyReady < K_ANONYMITY_MIN_K,
              leadCoverageSummary: summarizeCohortMetric(totalBookings, coverageRateBps),
              createdAt: String(r.created_at_text ?? ''),
            };
          }),
          nextCursor,
        };
      }

      if (view === 'partners') {
        const params: unknown[] = [principal.tenantId];
        const ks = buildKeysetClause(keyset.params, 'op.id', params.length + 1);
        params.push(...ks.values, keyset.params.limit + 1);

        const q = await c.query(
          `SELECT op.id, op.user_id AS agency_user_id, op.org_label, op.plan_tier,
                  op.status AS onboarding_status, op.created_at::text AS created_at_text,
                  COALESCE(qstats.quote_count, 0)::int AS quote_count,
                  COALESCE(qstats.accepted_quotes, 0)::int AS accepted_quotes,
                  COALESCE(dstats.verified_docs, 0)::int AS verified_docs
             FROM atithi_product_v1.onboarding_profiles op
             LEFT JOIN LATERAL (
               SELECT COUNT(*)::int AS quote_count,
                      COUNT(*) FILTER (WHERE sq.status = 'ACCEPTED')::int AS accepted_quotes
                 FROM atithi_product_v1.shift_quotes sq
                WHERE sq.tenant_id = op.tenant_id
                  AND sq.agency_user_id = op.user_id
             ) qstats ON true
             LEFT JOIN LATERAL (
               SELECT COUNT(*) FILTER (WHERE acd.status = 'VERIFIED')::int AS verified_docs
                 FROM atithi_product_v1.agency_compliance_docs acd
                WHERE acd.tenant_id = op.tenant_id
                  AND acd.agency_user_id = op.user_id
             ) dstats ON true
            WHERE op.tenant_id = $1
              AND op.profile_kind = 'AGENCY'
              AND ${ks.predicateSql}
            ${ks.orderBySql}
            LIMIT $${params.length}`,
          params
        );

        const hasMore = q.rows.length > keyset.params.limit;
        const page = hasMore ? q.rows.slice(0, keyset.params.limit) : q.rows;
        const last = page[page.length - 1] as Record<string, unknown> | undefined;
        const nextCursor =
          hasMore && last
            ? encodeKeysetCursor('createdAt', String(last.created_at_text ?? ''), String(last.id))
            : null;

        return {
          kind: 'OK' as const,
          items: page.map((r) => {
            const quoteCount = Number(r.quote_count ?? 0);
            const accepted = Number(r.accepted_quotes ?? 0);
            const acceptanceRateBps = quoteCount > 0 ? Math.round((accepted / quoteCount) * 10000) : null;
            const slaSummary = summarizeCohortMetric(quoteCount, acceptanceRateBps);
            return {
              id: String(r.id).toLowerCase(),
              agencyAlias: maskEntityAlias('AGN', String(r.agency_user_id)),
              orgLabel: String(r.org_label),
              planTier: String(r.plan_tier),
              verificationStatus: String(r.onboarding_status),
              verifiedDocsCount: Number(r.verified_docs ?? 0),
              standingTier: classifyStandingTier(slaSummary.value, slaSummary.sampleSize),
              acceptanceSummary: slaSummary,
              createdAt: String(r.created_at_text ?? ''),
            };
          }),
          nextCursor,
        };
      }

      if (view === 'feedback') {
        const params: unknown[] = [principal.tenantId];
        let scopeSql = 'TRUE';
        if (principal.role === 'BUYER') {
          params.push(principal.userId, buyerPropertyId);
          scopeSql = `(b.buyer_user_id = $${params.length - 1} OR ($${params.length}::uuid IS NOT NULL AND b.property_id = $${params.length}::uuid))`;
        } else if (principal.role === 'AGENCY') {
          params.push(principal.userId);
          scopeSql = `EXISTS (
            SELECT 1 FROM atithi_product_v1.shift_quotes sq
             WHERE sq.tenant_id = b.tenant_id
               AND sq.booking_id = b.id
               AND sq.agency_user_id = $${params.length}
               AND sq.status = 'ACCEPTED'
          )`;
        }
        const ks = buildKeysetClause(keyset.params, 'b.id', params.length + 1);
        params.push(...ks.values, keyset.params.limit + 1);

        const q = await c.query(
          `SELECT b.id, b.title, b.role_code, b.starts_at::text AS starts_at_text,
                  b.created_at::text AS created_at_text,
                  COUNT(sr.id)::int AS rating_count,
                  ROUND(AVG(sr.score) * 100)::int AS avg_score_x100
             FROM atithi_product_v1.bookings b
             LEFT JOIN atithi_product_v1.shift_ratings sr
               ON sr.tenant_id = b.tenant_id AND sr.booking_id = b.id
            WHERE b.tenant_id = $1
              AND ${scopeSql}
              AND ${ks.predicateSql}
            GROUP BY b.id, b.title, b.role_code, b.starts_at, b.created_at
            ${ks.orderBySql}
            LIMIT $${params.length}`,
          params
        );

        const hasMore = q.rows.length > keyset.params.limit;
        const page = hasMore ? q.rows.slice(0, keyset.params.limit) : q.rows;
        const last = page[page.length - 1] as Record<string, unknown> | undefined;
        const nextCursor =
          hasMore && last
            ? encodeKeysetCursor('createdAt', String(last.created_at_text ?? ''), String(last.id))
            : null;

        return {
          kind: 'OK' as const,
          items: page.map((r) => ({
            id: String(r.id).toLowerCase(),
            bookingTitle: String(r.title),
            roleCode: String(r.role_code),
            startsAt: String(r.starts_at_text ?? ''),
            feedbackSummary: summarizeCohortMetric(
              Number(r.rating_count ?? 0),
              r.avg_score_x100 !== null && r.avg_score_x100 !== undefined ? Number(r.avg_score_x100) : null
            ),
            createdAt: String(r.created_at_text ?? ''),
          })),
          nextCursor,
        };
      }

      // view === 'sla' or view === 'tier' (AGENCY self-scoped, ADMIN full tenant)
      const params: unknown[] = [principal.tenantId];
      let agencyScopeFilter = '';
      if (principal.role === 'AGENCY') {
        params.push(principal.userId);
        agencyScopeFilter = `AND w.agency_id = $${params.length}`;
      }

      const slaRes = await c.query<{
        total_signals: number;
        positive_or_show_signals: number;
        callout_batches_total: number;
        callout_filled_total: number;
        zero_penalty_declines_timeouts: number;
        verified_docs_count: number;
      }>(
        `SELECT
           (SELECT COUNT(*) FILTER (
                     WHERE rse.signal_code NOT IN ('STANDBY_DECLINED', 'STANDBY_TIMEOUT')
                   )::int
              FROM atithi_product_v1.reliability_signal_events rse
              JOIN atithi_product_v1.workers w
                ON w.tenant_id = rse.tenant_id AND w.id = rse.worker_id
             WHERE rse.tenant_id = $1 ${agencyScopeFilter}) AS total_signals,
           (SELECT COUNT(*) FILTER (
                     WHERE rse.signal_code IN ('CONFIRMED_SHOW', 'ON_TIME_CHECKIN', 'STANDBY_ACCEPTED', 'STANDBY_FULFILLED')
                   )::int
              FROM atithi_product_v1.reliability_signal_events rse
              JOIN atithi_product_v1.workers w
                ON w.tenant_id = rse.tenant_id AND w.id = rse.worker_id
             WHERE rse.tenant_id = $1 ${agencyScopeFilter}) AS positive_or_show_signals,
           (SELECT COUNT(*)::int
              FROM atithi_product_v1.standby_callout_batches scb
             WHERE scb.tenant_id = $1
               ${principal.role === 'AGENCY' ? 'AND scb.initiated_by_user_id = $2' : ''}) AS callout_batches_total,
           (SELECT COUNT(*)::int
              FROM atithi_product_v1.standby_callout_events sce
              JOIN atithi_product_v1.standby_callout_batches scb
                ON scb.tenant_id = sce.tenant_id AND scb.id = sce.batch_id
             WHERE sce.tenant_id = $1
               AND sce.event_code = 'BATCH_FILLED'
               ${principal.role === 'AGENCY' ? 'AND scb.initiated_by_user_id = $2' : ''}) AS callout_filled_total,
           (SELECT COUNT(*) FILTER (
                     WHERE rse.signal_code IN ('STANDBY_DECLINED', 'STANDBY_TIMEOUT') AND rse.weight_bps = 0
                   )::int
              FROM atithi_product_v1.reliability_signal_events rse
              JOIN atithi_product_v1.workers w
                ON w.tenant_id = rse.tenant_id AND w.id = rse.worker_id
             WHERE rse.tenant_id = $1 ${agencyScopeFilter}) AS zero_penalty_declines_timeouts,
           (SELECT COUNT(*) FILTER (WHERE acd.status = 'VERIFIED')::int
              FROM atithi_product_v1.agency_compliance_docs acd
             WHERE acd.tenant_id = $1
               ${principal.role === 'AGENCY' ? 'AND acd.agency_user_id = $2' : ''}) AS verified_docs_count`,
        params
      );

      const agg = slaRes.rows[0] ?? {
        total_signals: 0,
        positive_or_show_signals: 0,
        callout_batches_total: 0,
        callout_filled_total: 0,
        zero_penalty_declines_timeouts: 0,
        verified_docs_count: 0,
      };
      const totalSignals = Number(agg.total_signals ?? 0);
      const posSignals = Number(agg.positive_or_show_signals ?? 0);
      const slaRateBps = totalSignals > 0 ? Math.round((posSignals / totalSignals) * 10000) : null;
      const slaMetric = summarizeCohortMetric(totalSignals, slaRateBps);

      const batchTotal = Number(agg.callout_batches_total ?? 0);
      const batchFilled = Number(agg.callout_filled_total ?? 0);
      const calloutFillBps = batchTotal > 0 ? Math.round((batchFilled / batchTotal) * 10000) : null;
      const calloutMetric = summarizeCohortMetric(batchTotal, calloutFillBps);

      return {
        kind: 'OK' as const,
        summary: {
          scopeRole: principal.role,
          standingTier: classifyStandingTier(slaMetric.value, slaMetric.sampleSize),
          slaScoreSummary: slaMetric,
          calloutFillSummary: calloutMetric,
          zeroPenaltyStandbyEvents: Number(agg.zero_penalty_declines_timeouts ?? 0),
          verifiedComplianceDocsCount: Number(agg.verified_docs_count ?? 0),
          kAnonymityMinK: K_ANONYMITY_MIN_K,
          workerFeePaise: 0,
        },
        items: [],
        nextCursor: null,
      };
    });

    if (data.kind === 'FORBIDDEN') {
      sendErr(res, 403, 'FORBIDDEN', 'Account is inactive or not permitted in tenant');
      return true;
    }

    sendOk(res, {
      view,
      kAnonymityMinK: K_ANONYMITY_MIN_K,
      asOf: nowIso,
      ...('summary' in data ? { summary: data.summary } : {}),
      items: data.items,
      nextCursor: data.nextCursor,
    });
  } catch (err) {
    const mapped = mapPgError(err);
    sendErr(res, mapped.status, mapped.code, mapped.error);
  }
  return true;
}
