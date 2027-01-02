/**
 * AtithiOps V14.97 — Wave V4-08E.2 (1/2): Live Attendance Aggregates & Venue Coverage API
 *
 * Mounted under:
 *   - GET /api/v1/bookings/:id/attendance-summary
 *   - GET /api/v1/venues/coverage?from=&to=&propertyId=&cursor=&limit=50
 *
 * Security & Compliance Guarantees:
 *   - Cookie session (`__Host-ao_session` + strict Origin + session-bound CSRF) OR Bearer token compat via `authenticateProductRequest`.
 *   - 60s TTL restricted DB role guard (`!rolsuper && !rolbypassrls` -> 503 DB_ROLE_UNSAFE).
 *   - Forced-RLS tenant-scoped transactions (`withTenantTx`).
 *   - Strict 4-role RBAC:
 *       * /attendance-summary -> ADMIN (tenant), BUYER (own/property), AGENCY (own assignments/allocations), WORKER (own assignment ONLY; 403 on ?scope=booking).
 *       * /venues/coverage    -> ADMIN / BUYER / AGENCY; WORKER -> 403 FORBIDDEN.
 *   - M3 k>=5 band-only privacy (`applyKAnonymityBucket`) on sensitive worker counts in /venues/coverage.
 *   - "Unknown is not zero": unmapped zones remain NULL; missing ETAs / finance closes remain NULL.
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';
import { STRICT_UUID_REGEX, withTenantTx, type QueryablePool } from './db';
import {
  buildKeysetClause,
  encodeKeysetCursor,
  parseKeysetParams,
  type KeysetColumnSpec,
} from './keyset';
import {
  authenticateProductRequest,
  computeEvidenceFingerprint,
  type ProductApiContext,
  type ProductRole,
} from './productApi';
import { applyKAnonymityBucket, type SupplyDensityBand } from './waveSApi';
import { setMethodAllowHeader } from './v4MethodAllowHeader';

// Zod boundary schema for /api/v1/venues/coverage (static audit MISSING_ZOD_SCHEMA). Error codes unchanged.
const venueCoveragePropertyIdSchema = z.string().regex(STRICT_UUID_REGEX);

const DEFAULT_COVERAGE_LIMIT = 50;
const MAX_COVERAGE_RANGE_MS = 31 * 24 * 60 * 60 * 1000;
const DB_ROLE_CACHE_TTL_MS = 60_000;

const ISO_TIMESTAMP_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

const COVERAGE_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  startsAt: { sqlExpr: 'b.starts_at', pgType: 'timestamptz', defaultDir: 'asc' },
};

export interface AttendanceCoverageApiContext {
  pool: QueryablePool | null;
  productApiCtx: ProductApiContext;
  txRole?: 'app_runtime';
}

interface AttendancePrincipal {
  userId: string;
  tenantId: string;
  role: ProductRole;
}

export interface AttendanceSummaryRoleRow {
  roleCode: string;
  committed: number;
  offered: number;
  accepted: number;
  arrived: number;
  present: number;
  completed: number;
  shortfall: number;
  replacementEta: string | null;
  updatedAt: string;
}

export interface AttendanceSummaryFinanceClose {
  status: 'SUBMITTED' | 'FINANCE_APPROVED' | 'DISPUTED';
  approvedHeadcount: number;
  evidenceVerified: boolean;
}

export type VenueCoverageBand =
  | 'UNKNOWN'
  | 'SUPPRESSED'
  | 'FULL'
  | 'HIGH'
  | 'PARTIAL'
  | 'LOW';

export interface VenueCoverageItem {
  bookingId: string;
  propertyId: string;
  title: string;
  roleCode: string;
  startsAt: string;
  endsAt: string;
  bookingStatus: string;
  venueConfigId: string | null;
  venueLabel: string | null;
  zoneCode: string | null;
  radiusMeters: number | null;
  venueMapped: boolean;
  committedHeadcount: number | null;
  workerCounts: {
    assigned: { band: SupplyDensityBand; suppressed: boolean };
    arrived: { band: SupplyDensityBand; suppressed: boolean };
    present: { band: SupplyDensityBand; suppressed: boolean };
    completed: { band: SupplyDensityBand; suppressed: boolean };
    shortfall: { band: SupplyDensityBand; suppressed: boolean };
  };
  coverageBand: VenueCoverageBand;
  suppressed: boolean;
}

const verifiedRoleCache = new WeakMap<
  QueryablePool,
  { isSafe: boolean; checkedAtMs: number }
>();

export function clearAttendanceCoverageRestrictedDbRoleCacheForPool(pool: QueryablePool): void {
  verifiedRoleCache.delete(pool);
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

function sendOk(res: ServerResponse, status: number, payload: Record<string, unknown>): void {
  sendJson(res, status, { ok: true, ...payload });
}

function sendErr(res: ServerResponse, status: number, code: string, error: string): void {
  sendJson(res, status, { ok: false, error, code });
}

function parseIsoTimestamp(raw: string | null | undefined): { iso: string; ms: number } | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!ISO_TIMESTAMP_REGEX.test(trimmed)) return null;
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms)) return null;
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return null;
  return { iso: date.toISOString(), ms };
}

async function resolvePrincipal(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: AttendanceCoverageApiContext
): Promise<AttendancePrincipal | null> {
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
        const q = await client.query(
          `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`
        );
        row = q.rows[0];
        await client.query('COMMIT');
      } catch {
        try {
          await client.query('ROLLBACK');
        } catch (rbErr) {
          const safeCode =
            typeof rbErr === 'object' &&
            rbErr !== null &&
            'code' in rbErr &&
            typeof (rbErr as { code?: unknown }).code === 'string' &&
            /^[A-Z0-9_]{1,32}$/i.test((rbErr as { code: string }).code)
              ? (rbErr as { code: string }).code
              : 'ROLLBACK_FAILED';
          releaseErr = rbErr instanceof Error ? rbErr : new Error(safeCode);
          console.warn(`[attendance-coverage] ensureRestrictedDbRole rollback failed code=${safeCode}`);
        }
        return 'unavailable';
      } finally {
        client.release(releaseErr);
      }
    } else {
      const q = await pool.query(
        `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`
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

async function requireSafePool(
  res: ServerResponse,
  ctx: AttendanceCoverageApiContext
): Promise<QueryablePool | null> {
  if (!ctx.pool) {
    sendErr(res, 503, 'DB_UNAVAILABLE', 'Database persistence unavailable');
    return null;
  }
  const roleState = await ensureRestrictedDbRole(ctx.pool, ctx.txRole);
  if (roleState === 'unsafe') {
    sendErr(res, 503, 'DB_ROLE_UNSAFE', 'Database connection role is not restricted');
    return null;
  }
  if (roleState === 'unavailable') {
    sendErr(res, 503, 'DB_UNAVAILABLE', 'Database persistence unavailable');
    return null;
  }
  return ctx.pool;
}

function mapPgError(err: unknown): { status: number; code: string; error: string } {
  const pgCode =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code ?? '')
      : '';
  if (
    pgCode.startsWith('08') ||
    pgCode.startsWith('57P') ||
    pgCode === 'ECONNREFUSED' ||
    pgCode === 'ENOTFOUND' ||
    pgCode === 'ETIMEDOUT' ||
    pgCode === 'ECONNRESET'
  ) {
    return { status: 503, code: 'DB_UNAVAILABLE', error: 'Database persistence unavailable' };
  }
  if (pgCode === '22P02') {
    return { status: 400, code: 'INVALID_INPUT', error: 'Invalid input format' };
  }
  if (pgCode === '22007') {
    return { status: 400, code: 'INVALID_TIMESTAMP', error: 'Invalid timestamp format' };
  }
  if (pgCode === '42501') {
    return { status: 403, code: 'FORBIDDEN', error: 'Operation not permitted' };
  }
  return { status: 500, code: 'INTERNAL_ERROR', error: 'Unable to complete database operation' };
}

export function deriveVenueCoverageBand(input: {
  venueMapped: boolean;
  zoneCode: string | null;
  bookingStatus: string;
  committedHeadcount: number;
  arrivedCount: number;
}): { coverageBand: VenueCoverageBand; suppressed: boolean } {
  if (
    !input.venueMapped ||
    !input.zoneCode ||
    !input.zoneCode.trim() ||
    input.bookingStatus === 'CANCELLED' ||
    input.committedHeadcount <= 0
  ) {
    return {
      coverageBand: 'UNKNOWN',
      suppressed: false,
    };
  }
  const arrivedBucket = applyKAnonymityBucket(input.arrivedCount, 5);
  const committedBucket = applyKAnonymityBucket(input.committedHeadcount, 5);
  if (arrivedBucket.suppressed || committedBucket.suppressed) {
    return { coverageBand: 'SUPPRESSED', suppressed: true };
  }
  if (input.arrivedCount >= input.committedHeadcount) {
    return { coverageBand: 'FULL', suppressed: false };
  }
  if (input.arrivedCount * 100 >= input.committedHeadcount * 80) {
    return { coverageBand: 'HIGH', suppressed: false };
  }
  if (input.arrivedCount * 100 >= input.committedHeadcount * 50) {
    return { coverageBand: 'PARTIAL', suppressed: false };
  }
  return { coverageBand: 'LOW', suppressed: false };
}

export function computeRoleAggregateCounts(input: {
  committed: number;
  bookingStatus: string;
  assignments: ReadonlyArray<{ id: string; status: string }>;
  events: ReadonlyArray<{ assignmentId: string; eventType: string }>;
}): {
  committed: number;
  offered: number;
  accepted: number;
  arrived: number;
  present: number;
  completed: number;
  shortfall: number;
} {
  const activeAssignments = input.assignments.filter(
    (a) => a.status === 'OFFERED' || a.status === 'ACCEPTED'
  );
  const eligibleAttendanceSet = new Set(
    input.assignments
      .filter((a) => a.status === 'OFFERED' || a.status === 'ACCEPTED' || a.status === 'REPLACED')
      .map((a) => a.id.toLowerCase())
  );
  const offered = activeAssignments.length;
  const accepted = activeAssignments.filter((a) => a.status === 'ACCEPTED').length;

  const checkedIn = new Set<string>();
  const checkedOut = new Set<string>();
  for (const ev of input.events) {
    const aid = ev.assignmentId.toLowerCase();
    if (!eligibleAttendanceSet.has(aid)) continue;
    if (ev.eventType === 'CHECK_IN') checkedIn.add(aid);
    if (ev.eventType === 'CHECK_OUT') checkedOut.add(aid);
  }

  let arrived = 0;
  let present = 0;
  let completed = 0;
  for (const aid of checkedIn) {
    arrived += 1;
    if (checkedOut.has(aid)) completed += 1;
    else present += 1;
  }

  const shortfall =
    input.bookingStatus === 'CANCELLED' ? 0 : Math.max(0, input.committed - arrived);

  return {
    committed: input.committed,
    offered,
    accepted,
    arrived,
    present,
    completed,
    shortfall,
  };
}

export async function handleAttendanceCoverageRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: AttendanceCoverageApiContext
): Promise<boolean> {
  const fullUrl = req.url ?? '/';
  const qIndex = fullUrl.indexOf('?');
  const pathname = qIndex >= 0 ? fullUrl.slice(0, qIndex) : fullUrl;
  const searchParams = new URLSearchParams(qIndex >= 0 ? fullUrl.slice(qIndex + 1) : '');
  const method = (req.method ?? 'GET').toUpperCase();

  const attendanceSummaryMatch = /^\/api\/v1\/bookings\/([^/]+)\/attendance-summary$/.exec(
    pathname
  );
  const isVenueCoverageRoute = pathname === '/api/v1/venues/coverage';

  if (!attendanceSummaryMatch && !isVenueCoverageRoute) {
    return false;
  }

  if (method !== 'GET') {
    setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
    sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
    return true;
  }

  const principal = await resolvePrincipal(req, res, ctx);
  if (!principal) return true;

  // ── 1. GET /api/v1/bookings/:id/attendance-summary ─────────────────────────
  if (attendanceSummaryMatch) {
    const bookingIdRaw = attendanceSummaryMatch[1];
    if (!STRICT_UUID_REGEX.test(bookingIdRaw)) {
      sendErr(res, 400, 'INVALID_ID', 'Booking ID must be a valid UUID');
      return true;
    }
    const bookingId = bookingIdRaw.toLowerCase();

    const requestedScope = searchParams.get('scope')?.trim().toLowerCase();
    if (principal.role === 'WORKER' && requestedScope && requestedScope !== 'own') {
      sendErr(
        res,
        403,
        'FORBIDDEN',
        'Workers may only view their own booking attendance status'
      );
      return true;
    }

    const pool = await requireSafePool(res, ctx);
    if (!pool) return true;

    try {
      const outcome = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (c) => {
          const bRes = await c.query<{
            id: string;
            buyer_user_id: string;
            agency_tenant_id: string | null;
            property_id: string;
            role_code: string;
            headcount: number;
            status: string;
            row_version: number;
            created_at_text: string;
          }>(
            `SELECT id, buyer_user_id, agency_tenant_id, property_id, role_code, headcount, status, row_version,
                    created_at::text AS created_at_text
               FROM atithi_product_v1.bookings
              WHERE tenant_id = $1 AND id = $2
              LIMIT 1`,
            [principal.tenantId, bookingId]
          );
          if (bRes.rows.length === 0) {
            return { kind: 'NOT_FOUND' as const };
          }
          const booking = bRes.rows[0];

          if (principal.role === 'BUYER') {
            const uRes = await c.query<{ property_id: string | null; active: boolean }>(
              `SELECT property_id, active
                 FROM atithi_product_v1.users
                WHERE tenant_id = $1 AND id = $2
                LIMIT 1`,
              [principal.tenantId, principal.userId]
            );
            const buyer = uRes.rows[0];
            if (!buyer || !buyer.active) {
              return { kind: 'FORBIDDEN' as const };
            }
            const buyerPropId = buyer.property_id ? String(buyer.property_id).toLowerCase() : null;
            const ownsBooking = String(booking.buyer_user_id).toLowerCase() === principal.userId;
            const matchesProp =
              buyerPropId === null || String(booking.property_id).toLowerCase() === buyerPropId;
            if (!ownsBooking || !matchesProp) {
              return { kind: 'NOT_FOUND' as const };
            }
          } else if (principal.role === 'AGENCY') {
            const assocRes = await c.query(
              `SELECT 1
                 FROM atithi_product_v1.bookings b
                WHERE b.tenant_id = $1 AND b.id = $2
                  AND (
                    EXISTS (
                      SELECT 1
                        FROM atithi_product_v1.assignments a
                        JOIN atithi_product_v1.workers w
                          ON w.tenant_id = a.tenant_id AND w.id = a.worker_id
                       WHERE a.tenant_id = b.tenant_id
                         AND a.booking_id = b.id
                         AND a.status IN ('OFFERED', 'ACCEPTED')
                         AND w.agency_id = $3::uuid
                    )
                    OR EXISTS (
                      SELECT 1
                        FROM atithi_product_v1.worker_shift_assignments wsa
                       WHERE wsa.tenant_id = b.tenant_id
                         AND wsa.booking_id = b.id
                         AND wsa.agency_user_id = $3::uuid
                         AND wsa.status IN ('ACTIVE', 'CONFIRMED')
                    )
                    OR EXISTS (
                      SELECT 1
                        FROM atithi_product_v1.shift_quotes sq
                       WHERE sq.tenant_id = b.tenant_id
                         AND sq.booking_id = b.id
                         AND sq.agency_user_id = $3::uuid
                         AND sq.status = 'ACCEPTED'
                    )
                  )
                LIMIT 1`,
              [principal.tenantId, bookingId, principal.userId]
            );
            if (assocRes.rows.length === 0) {
              return { kind: 'NOT_FOUND' as const };
            }
          } else if (principal.role === 'WORKER') {
            const ownCheck = await c.query(
              `SELECT 1
                 FROM atithi_product_v1.assignments a
                 JOIN atithi_product_v1.workers w
                   ON w.tenant_id = a.tenant_id AND w.id = a.worker_id
                WHERE a.tenant_id = $1
                  AND a.booking_id = $2
                  AND a.status IN ('OFFERED', 'ACCEPTED')
                  AND w.user_id = $3::uuid
                LIMIT 1`,
              [principal.tenantId, bookingId, principal.userId]
            );
            if (ownCheck.rows.length === 0) {
              return { kind: 'NOT_FOUND' as const };
            }
          }

          // Fetch assignments and attendance events (scoped per role for row counts;
          // full booking assignments/events also needed for cryptographic finance evidence check when applicable)
          const [asgRes, evRes] = await Promise.all([
            c.query<{
              id: string;
              status: string;
              worker_user_id: string | null;
              worker_agency_id: string | null;
              created_at_text: string;
            }>(
              `SELECT a.id, a.status,
                      w.user_id AS worker_user_id,
                      w.agency_id AS worker_agency_id,
                      a.created_at::text AS created_at_text
                 FROM atithi_product_v1.assignments a
                 JOIN atithi_product_v1.workers w
                   ON w.tenant_id = a.tenant_id AND w.id = a.worker_id
                WHERE a.tenant_id = $1
                  AND a.booking_id = $2
                  AND a.status IN ('OFFERED', 'ACCEPTED', 'REPLACED')`,
              [principal.tenantId, bookingId]
            ),
            c.query<{
              id: string;
              assignment_id: string;
              event_type: string;
              recorded_at_text: string;
            }>(
              `SELECT id, assignment_id, event_type, recorded_at::text AS recorded_at_text
                 FROM atithi_product_v1.attendance_events
                WHERE tenant_id = $1 AND booking_id = $2`,
              [principal.tenantId, bookingId]
            ),
          ]);

          const allAssignments = asgRes.rows.map((r) => ({
            id: String(r.id).toLowerCase(),
            status: String(r.status),
            workerUserId: r.worker_user_id ? String(r.worker_user_id).toLowerCase() : null,
            workerAgencyId: r.worker_agency_id ? String(r.worker_agency_id).toLowerCase() : null,
            createdAtText: String(r.created_at_text ?? ''),
          }));
          const allEvents = evRes.rows.map((r) => ({
            id: String(r.id).toLowerCase(),
            assignmentId: String(r.assignment_id).toLowerCase(),
            eventType: String(r.event_type),
            recordedAtText: String(r.recorded_at_text ?? ''),
          }));

          const scopedAssignments =
            principal.role === 'WORKER'
              ? allAssignments.filter((a) => a.workerUserId === principal.userId)
              : principal.role === 'AGENCY'
                ? allAssignments.filter((a) => a.workerAgencyId === principal.userId)
                : allAssignments;

          const scopedAsgIds = new Set(scopedAssignments.map((a) => a.id));
          const scopedEvents =
            principal.role === 'ADMIN' || principal.role === 'BUYER'
              ? allEvents
              : allEvents.filter((e) => scopedAsgIds.has(e.assignmentId));

          const activeScopedCount = scopedAssignments.filter(
            (a) => a.status === 'OFFERED' || a.status === 'ACCEPTED'
          ).length;
          let committed = Number(booking.headcount);
          if (principal.role === 'WORKER') {
            committed = activeScopedCount;
          } else if (principal.role === 'AGENCY') {
            const qRes = await c.query<{ quoted_headcount: number }>(
              `SELECT COALESCE(SUM(headcount), 0)::int AS quoted_headcount
                 FROM atithi_product_v1.shift_quotes
                WHERE tenant_id = $1
                  AND booking_id = $2
                  AND agency_user_id = $3::uuid
                  AND status = 'ACCEPTED'`,
              [principal.tenantId, bookingId, principal.userId]
            );
            const quoted = Number(qRes.rows[0]?.quoted_headcount ?? 0);
            committed = Math.max(quoted, activeScopedCount);
          }

          const counts = computeRoleAggregateCounts({
            committed,
            bookingStatus: String(booking.status),
            assignments: scopedAssignments,
            events: scopedEvents,
          });

          let replacementEta: string | null = null;
          if (principal.role !== 'WORKER' && counts.shortfall > 0) {
            const etaRes = await c.query<{ eta_minutes: number | null }>(
              `SELECT eta_minutes
                 FROM atithi_product_v1.shift_alerts
                WHERE tenant_id = $1
                  AND shift_ref = $2
                  AND status IN ('OPEN', 'ACKNOWLEDGED')
                  AND eta_minutes IS NOT NULL
                ORDER BY eta_minutes ASC, created_at DESC
                LIMIT 1`,
              [principal.tenantId, bookingId]
            );
            const rawEta = etaRes.rows[0]?.eta_minutes;
            if (typeof rawEta === 'number' && Number.isFinite(rawEta)) {
              replacementEta = `${rawEta} min`;
            }
          }

          // Finance shift close + live evidence verification (never exposed to WORKER)
          let financeClose: AttendanceSummaryFinanceClose | null = null;
          let latestCloseTimestamp: string | null = null;
          if (principal.role !== 'WORKER') {
            const fcRes = await c.query<{
              status: string;
              closed_by_user_id: string;
              approved_headcount: number;
              verified_completed_count: number | null;
              attendance_as_of_text: string | null;
              attendance_evidence_fingerprint: string | null;
              created_at_text: string;
            }>(
              `SELECT status, closed_by_user_id, approved_headcount,
                      verified_completed_count,
                      attendance_as_of::text AS attendance_as_of_text,
                      attendance_evidence_fingerprint,
                      created_at::text AS created_at_text
                 FROM atithi_product_v1.finance_shift_closes
                WHERE tenant_id = $1 AND booking_id = $2
                ORDER BY created_at DESC, id DESC
                LIMIT 1`,
              [principal.tenantId, bookingId]
            );
            const fc = fcRes.rows[0];
            if (fc) {
              const canAgencySeeClose =
                principal.role !== 'AGENCY' ||
                (String(booking.agency_tenant_id ?? '').toLowerCase() === principal.tenantId &&
                  (String(fc.closed_by_user_id).toLowerCase() === principal.userId ||
                    scopedAssignments.length > 0));
              if (canAgencySeeClose) {
                latestCloseTimestamp = fc.created_at_text ? String(fc.created_at_text) : null;
                const liveAllCounts = computeRoleAggregateCounts({
                  committed: Number(booking.headcount),
                  bookingStatus: String(booking.status),
                  assignments: allAssignments,
                  events: allEvents,
                });
                const liveFingerprint = computeEvidenceFingerprint(allAssignments, allEvents);
                const hasCompleteEvidence =
                  fc.verified_completed_count !== null &&
                  fc.verified_completed_count !== undefined &&
                  Boolean(fc.attendance_as_of_text) &&
                  Boolean(fc.attendance_evidence_fingerprint);
                const evidenceVerified =
                  hasCompleteEvidence &&
                  Number(fc.approved_headcount) <= Number(fc.verified_completed_count) &&
                  Number(fc.verified_completed_count) === liveAllCounts.completed &&
                  String(fc.attendance_evidence_fingerprint) === liveFingerprint;

                financeClose = {
                  status: String(fc.status) as AttendanceSummaryFinanceClose['status'],
                  approvedHeadcount: Number(fc.approved_headcount),
                  evidenceVerified,
                };
              }
            }
          }

          const timestampCandidates = [
            String(booking.created_at_text ?? ''),
            ...scopedAssignments.map((a) => a.createdAtText),
            ...scopedEvents.map((e) => e.recordedAtText),
            ...(latestCloseTimestamp ? [latestCloseTimestamp] : []),
          ]
            .map((raw) => ({ raw, ms: Date.parse(raw) }))
            .filter((t) => Number.isFinite(t.ms));
          const maxTs =
            timestampCandidates.length > 0
              ? timestampCandidates.reduce((a, b) => (b.ms > a.ms ? b : a))
              : null;
          const updatedAt = maxTs
            ? new Date(maxTs.ms).toISOString()
            : new Date(ctx.productApiCtx.nowMs()).toISOString();

          const row: AttendanceSummaryRoleRow = {
            roleCode: String(booking.role_code),
            committed: counts.committed,
            offered: counts.offered,
            accepted: counts.accepted,
            arrived: counts.arrived,
            present: counts.present,
            completed: counts.completed,
            shortfall: counts.shortfall,
            replacementEta,
            updatedAt,
          };

          return {
            kind: 'OK' as const,
            source: 'PG16_LIVE' as const,
            asOf: new Date(ctx.productApiCtx.nowMs()).toISOString(),
            bookingId: String(booking.id).toLowerCase(),
            bookingVersion: Number(booking.row_version),
            rows: [row],
            financeClose,
          };
        }
      );

      if (outcome.kind === 'NOT_FOUND') {
        sendErr(res, 404, 'NOT_FOUND', 'Booking not found in tenant');
      } else if (outcome.kind === 'FORBIDDEN') {
        sendErr(res, 403, 'FORBIDDEN', 'Account is not authorized to view booking attendance');
      } else {
        sendOk(res, 200, {
          source: outcome.source,
          asOf: outcome.asOf,
          bookingId: outcome.bookingId,
          bookingVersion: outcome.bookingVersion,
          rows: outcome.rows,
          financeClose: outcome.financeClose,
        });
      }
    } catch (err) {
      const mapped = mapPgError(err);
      sendErr(res, mapped.status, mapped.code, mapped.error);
    }
    return true;
  }

  // ── 2. GET /api/v1/venues/coverage ─────────────────────────────────────────
  if (principal.role === 'WORKER') {
    sendErr(res, 403, 'FORBIDDEN', 'Workers cannot access venue coverage aggregates');
    return true;
  }

  const fromParsed = parseIsoTimestamp(searchParams.get('from'));
  const toParsed = parseIsoTimestamp(searchParams.get('to'));
  if (!fromParsed || !toParsed || toParsed.ms <= fromParsed.ms) {
    sendErr(
      res,
      400,
      'INVALID_DATE_RANGE',
      'Valid ISO-8601 "from" and "to" parameters with to > from are required'
    );
    return true;
  }
  if (toParsed.ms - fromParsed.ms > MAX_COVERAGE_RANGE_MS) {
    sendErr(
      res,
      400,
      'DATE_RANGE_TOO_LARGE',
      'Venue coverage query range cannot exceed 31 days'
    );
    return true;
  }

  const rawPropertyId = searchParams.get('propertyId')?.trim();
  let propertyIdFilter: string | null = null;
  if (rawPropertyId) {
    if (!venueCoveragePropertyIdSchema.safeParse(rawPropertyId).success) {
      sendErr(res, 400, 'INVALID_PROPERTY_ID', 'propertyId must be a valid UUID');
      return true;
    }
    propertyIdFilter = rawPropertyId.toLowerCase();
  }

  const keyset = parseKeysetParams(searchParams, COVERAGE_SORT_ALLOWLIST, 'startsAt');
  if (!keyset.ok) {
    sendErr(res, 400, keyset.code, keyset.error);
    return true;
  }
  const rawLimit = searchParams.get('limit')?.trim();
  const limit = rawLimit ? keyset.params.limit : DEFAULT_COVERAGE_LIMIT;

  const pool = await requireSafePool(res, ctx);
  if (!pool) return true;

  try {
    const result = await withTenantTx(
      pool,
      { tenantId: principal.tenantId, role: ctx.txRole },
      async (c) => {
        const values: unknown[] = [principal.tenantId, fromParsed.iso, toParsed.iso];
        const conds: string[] = [
          'b.tenant_id = $1',
          'b.ends_at > $2::timestamptz',
          'b.starts_at < $3::timestamptz',
        ];

        if (propertyIdFilter) {
          values.push(propertyIdFilter);
          conds.push(`b.property_id = $${values.length}::uuid`);
        }

        let agencyScopeJoinFilter = '';
        let committedExpr = 'b.headcount::int';

        if (principal.role === 'BUYER') {
          const uRes = await c.query<{ property_id: string | null; active: boolean }>(
            `SELECT property_id, active
               FROM atithi_product_v1.users
              WHERE tenant_id = $1 AND id = $2
              LIMIT 1`,
            [principal.tenantId, principal.userId]
          );
          const buyer = uRes.rows[0];
          if (!buyer || !buyer.active) {
            return { kind: 'FORBIDDEN' as const };
          }
          const buyerPropId = buyer.property_id ? String(buyer.property_id).toLowerCase() : null;
          values.push(principal.userId);
          const buyerIdx = values.length;
          conds.push(`b.buyer_user_id = $${buyerIdx}::uuid`);
          if (buyerPropId) {
            values.push(buyerPropId);
            const propIdx = values.length;
            conds.push(`b.property_id = $${propIdx}::uuid`);
          }
        } else if (principal.role === 'AGENCY') {
          values.push(principal.userId);
          const agencyIdx = values.length;
          conds.push(`(
            EXISTS (
              SELECT 1
                FROM atithi_product_v1.assignments a
                JOIN atithi_product_v1.workers w
                  ON w.tenant_id = a.tenant_id AND w.id = a.worker_id
               WHERE a.tenant_id = b.tenant_id
                 AND a.booking_id = b.id
                 AND a.status IN ('OFFERED', 'ACCEPTED')
                 AND w.agency_id = $${agencyIdx}::uuid
            )
            OR EXISTS (
              SELECT 1
                FROM atithi_product_v1.worker_shift_assignments wsa
               WHERE wsa.tenant_id = b.tenant_id
                 AND wsa.booking_id = b.id
                 AND wsa.agency_user_id = $${agencyIdx}::uuid
                 AND wsa.status IN ('ACTIVE', 'CONFIRMED')
            )
            OR EXISTS (
              SELECT 1
                FROM atithi_product_v1.shift_quotes sq
               WHERE sq.tenant_id = b.tenant_id
                 AND sq.booking_id = b.id
                 AND sq.agency_user_id = $${agencyIdx}::uuid
                 AND sq.status = 'ACCEPTED'
            )
          )`);
          agencyScopeJoinFilter = `AND w.agency_id = $${agencyIdx}::uuid`;
          committedExpr = `GREATEST(
            COALESCE((
              SELECT SUM(sq.headcount)::int
                FROM atithi_product_v1.shift_quotes sq
               WHERE sq.tenant_id = b.tenant_id
                 AND sq.booking_id = b.id
                 AND sq.agency_user_id = $${agencyIdx}::uuid
                 AND sq.status = 'ACCEPTED'
            ), 0),
            COALESCE(agg.assigned_count, 0)
          )::int`;
        }

        const clause = buildKeysetClause(keyset.params, 'b.id', values.length + 1);
        if (clause.predicateSql && clause.predicateSql !== 'TRUE') {
          conds.push(clause.predicateSql);
        }

        const queryParams = [...values, ...clause.values, limit + 1];
        const limitIdx = queryParams.length;

        const q = await c.query(
          `SELECT b.id, b.property_id, b.title, b.role_code, b.status,
                  b.starts_at::text AS starts_at_text,
                  b.ends_at::text AS ends_at_text,
                  v.id AS venue_config_id,
                  v.venue_label AS venue_label,
                  v.zone_code AS zone_code,
                  v.radius_meters AS radius_meters,
                  ${committedExpr} AS committed_headcount,
                  COALESCE(agg.assigned_count, 0)::int AS assigned_count,
                  COALESCE(agg.arrived_count, 0)::int AS arrived_count,
                  COALESCE(agg.present_count, 0)::int AS present_count,
                  COALESCE(agg.completed_count, 0)::int AS completed_count
             FROM atithi_product_v1.bookings b
             LEFT JOIN LATERAL (
               SELECT vc.id, vc.venue_label, vc.zone_code, vc.radius_meters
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
               SELECT COUNT(DISTINCT CASE WHEN a.status IN ('OFFERED', 'ACCEPTED') AND (b.status = 'CANCELLED' OR a.schedule_blocks) THEN a.id END)::int AS assigned_count,
                      COUNT(DISTINCT CASE WHEN ev.has_check_in THEN a.id END)::int AS arrived_count,
                      COUNT(DISTINCT CASE WHEN ev.has_check_in AND NOT ev.has_check_out THEN a.id END)::int AS present_count,
                      COUNT(DISTINCT CASE WHEN ev.has_check_in AND ev.has_check_out THEN a.id END)::int AS completed_count
                 FROM atithi_product_v1.assignments a
                 JOIN atithi_product_v1.workers w
                   ON w.tenant_id = a.tenant_id AND w.id = a.worker_id
                 LEFT JOIN LATERAL (
                   SELECT BOOL_OR(ae.event_type = 'CHECK_IN') AS has_check_in,
                          BOOL_OR(ae.event_type = 'CHECK_OUT') AS has_check_out
                     FROM atithi_product_v1.attendance_events ae
                    WHERE ae.tenant_id = a.tenant_id
                      AND ae.booking_id = a.booking_id
                      AND ae.assignment_id = a.id
                 ) ev ON true
                WHERE a.tenant_id = b.tenant_id
                  AND a.booking_id = b.id
                  AND a.status IN ('OFFERED', 'ACCEPTED', 'REPLACED')
                  ${agencyScopeJoinFilter}
             ) agg ON true
            WHERE ${conds.join(' AND ')}
            ${clause.orderBySql}
            LIMIT $${limitIdx}`,
          queryParams
        );

        const hasMore = q.rows.length > limit;
        const page = hasMore ? q.rows.slice(0, limit) : q.rows;
        const last = page[page.length - 1] as Record<string, unknown> | undefined;
        const nextCursor =
          hasMore && last
            ? encodeKeysetCursor(keyset.params.sortKey, String(last.starts_at_text ?? ''), String(last.id))
            : null;

        const items: VenueCoverageItem[] = page.map((raw) => {
          const r = raw as Record<string, unknown>;
          const bookingStatus = String(r.status);
          const committedHeadcount = Number(r.committed_headcount ?? 0);
          const assignedCount = Number(r.assigned_count ?? 0);
          const arrivedCount = Number(r.arrived_count ?? 0);
          const presentCount = Number(r.present_count ?? 0);
          const completedCount = Number(r.completed_count ?? 0);
          const shortfallCount =
            bookingStatus === 'CANCELLED' ? 0 : Math.max(0, committedHeadcount - arrivedCount);

          const venueConfigId = r.venue_config_id ? String(r.venue_config_id).toLowerCase() : null;
          const zoneCode = r.zone_code ? String(r.zone_code) : null;
          const venueMapped = venueConfigId !== null;
          const { coverageBand, suppressed } = deriveVenueCoverageBand({
            venueMapped,
            zoneCode,
            bookingStatus,
            committedHeadcount,
            arrivedCount,
          });

          const committedBucket = applyKAnonymityBucket(committedHeadcount, 5);

          return {
            bookingId: String(r.id).toLowerCase(),
            propertyId: String(r.property_id).toLowerCase(),
            title: String(r.title),
            roleCode: String(r.role_code),
            startsAt: String(r.starts_at_text ?? ''),
            endsAt: String(r.ends_at_text ?? ''),
            bookingStatus,
            venueConfigId,
            venueLabel: r.venue_label ? String(r.venue_label) : null,
            zoneCode,
            radiusMeters:
              r.radius_meters !== null && r.radius_meters !== undefined
                ? Number(r.radius_meters)
                : null,
            venueMapped,
            committedHeadcount: suppressed || committedBucket.suppressed ? null : committedHeadcount,
            committedHeadcountBand: committedBucket,
            workerCounts: {
              assigned: applyKAnonymityBucket(assignedCount, 5),
              arrived: applyKAnonymityBucket(arrivedCount, 5),
              present: applyKAnonymityBucket(presentCount, 5),
              completed: applyKAnonymityBucket(completedCount, 5),
              shortfall: applyKAnonymityBucket(shortfallCount, 5),
            },
            coverageBand,
            suppressed,
          };
        });

        return {
          kind: 'OK' as const,
          source: 'PG16_LIVE' as const,
          items,
          nextCursor,
          asOf: new Date(ctx.productApiCtx.nowMs()).toISOString(),
        };
      }
    );

    if (outcomeErrorOrForbidden(result)) {
      sendErr(res, 403, 'FORBIDDEN', 'Account is not authorized to view venue coverage');
      return true;
    }

    sendOk(res, 200, {
      source: result.source,
      items: result.items,
      nextCursor: result.nextCursor,
      asOf: result.asOf,
    });
  } catch (err) {
    const mapped = mapPgError(err);
    sendErr(res, mapped.status, mapped.code, mapped.error);
  }
  return true;
}

function outcomeErrorOrForbidden<T extends { kind: string }>(
  result: T
): result is Extract<T, { kind: 'FORBIDDEN' }> {
  return result.kind === 'FORBIDDEN';
}
