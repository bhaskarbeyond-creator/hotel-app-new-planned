/**
 * AtithiOps V14.96 — Wave V4-08E.1 (1/2): Authoritative Scheduling Calendar & Change-Control API
 *
 * Mounted under:
 *   - GET   /api/v1/schedule/calendar
 *   - POST  /api/v1/bookings/:id/schedule-changes
 *   - PATCH /api/v1/schedule/changes/:id
 *
 * Security & Compliance Guarantees:
 *   - Cookie session (`__Host-ao_session` + strict Origin + session-bound CSRF) OR Bearer token compat via `authenticateProductRequest`.
 *   - 60s TTL restricted DB role guard (`!rolsuper && !rolbypassrls` -> 503 DB_ROLE_UNSAFE).
 *   - Forced-RLS tenant-scoped transactions (`withTenantTx`).
 *   - Strict 4-role isolation on calendar reads (`ADMIN`, `BUYER`, `AGENCY`, `WORKER`).
 *   - Structured audit reason validation (`assertSafeAuditReason` + <=250 chars + GPS check).
 *   - Maker != Checker approval on schedule changes + optimistic version locking (`expectedBookingVersion` & `expectedRowVersion`).
 *   - PG `23P01` GiST overlap exclusion (`excl_assignment_worker_overlap`) mapped deterministically to `409 SCHEDULE_OVERLAP`.
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import * as z from 'zod/mini';
import { STRICT_UUID_REGEX, withTenantTx, type QueryablePool } from './db';
import { setMethodAllowHeader } from './v4MethodAllowHeader';
import {
  buildKeysetClause,
  encodeKeysetCursor,
  parseKeysetParams,
  type KeysetColumnSpec,
} from './keyset';
import {
  assertSafeAuditReason,
  authenticateProductRequest,
  ProductApiError,
  type ProductApiContext,
  type ProductRole,
} from './productApi';

const DEFAULT_CALENDAR_LIMIT = 50;
const MAX_BODY_BYTES = 16 * 1024;
const MAX_CALENDAR_RANGE_MS = 31 * 24 * 60 * 60 * 1000;
const DB_ROLE_CACHE_TTL_MS = 60_000;

const CONTROL_CHARS_REGEX = /[\u0000-\u001F\u007F-\u009F]/;
const UNICODE_DIGIT_REGEX = /\p{Nd}/gu;
const EXACT_GPS_PAIR_REGEX = /-?\d{1,3}\.\d{3,}\s*[,;\s/|]+\s*-?\d{1,3}\.\d{3,}/;
const UPI_HANDLE_REGEX =
  /\b[a-z0-9._-]{2,}@(?:upi|ybl|okaxis|okhdfcbank|oksbi|okicici|paytm|ibl|axl|apl|ikwik|pingpay|jio|waicici|wahdfcbank|wasbi|waaxis)\b/i;
const OFF_APP_LINK_REGEX =
  /\b(?:https?:\/\/|wa\.me\/|t\.me\/|chat\.whatsapp\.com\/|api\.whatsapp\.com\/)/i;
const ISO_TIMESTAMP_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

function foldSchedulingReasonForScan(raw: string): string {
  return raw
    .normalize('NFKC')
    .replace(/\p{Cf}/gu, '')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(UNICODE_DIGIT_REGEX, (ch) => {
      const cp = ch.codePointAt(0);
      if (cp === undefined || (cp >= 0x30 && cp <= 0x39)) return ch;
      let zero = cp;
      while (zero > 0 && /^\p{Nd}$/u.test(String.fromCodePoint(zero - 1))) {
        zero -= 1;
      }
      return String((cp - zero) % 10);
    });
}

const CALENDAR_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  startsAt: { sqlExpr: 'b.starts_at', pgType: 'timestamptz', defaultDir: 'asc' },
};

export interface SchedulingApiContext {
  pool: QueryablePool | null;
  productApiCtx: ProductApiContext;
  txRole?: 'app_runtime';
}

interface SchedulingPrincipal {
  userId: string;
  tenantId: string;
  role: ProductRole;
}

const verifiedRoleCache = new WeakMap<
  QueryablePool,
  { isSafe: boolean; checkedAtMs: number }
>();

export function clearSchedulingRestrictedDbRoleCacheForPool(pool: QueryablePool): void {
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

const isoTimestampSchema = z.string().check(
  z.refine((v) => parseIsoTimestamp(v) !== null)
);

const createScheduleChangeSchema = z.object({
  startsAt: isoTimestampSchema,
  endsAt: isoTimestampSchema,
  reason: z.string().check(z.minLength(1), z.maxLength(500)),
  expectedBookingVersion: z.number().check(z.int(), z.minimum(1)),
});

const decideScheduleChangeSchema = z.object({
  status: z.enum(['APPROVED', 'REJECTED']),
  expectedRowVersion: z.number().check(z.int(), z.minimum(1)),
});

async function readJsonBody(
  req: IncomingMessage
): Promise<
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; status: number; code: string; error: string }
> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BODY_BYTES) {
      return { ok: false, status: 413, code: 'PAYLOAD_TOO_LARGE', error: 'Request body exceeds limit' };
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) {
    return { ok: false, status: 400, code: 'INVALID_JSON', error: 'Request body is required' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, status: 400, code: 'INVALID_JSON', error: 'Request body must be valid JSON' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, status: 400, code: 'INVALID_JSON', error: 'Request body must be a JSON object' };
  }
  const proto = Object.getPrototypeOf(parsed);
  if (proto !== Object.prototype && proto !== null) {
    return { ok: false, status: 400, code: 'INVALID_JSON', error: 'Invalid JSON object prototype' };
  }
  return { ok: true, value: parsed as Record<string, unknown> };
}

async function resolveSchedulingPrincipal(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: SchedulingApiContext
): Promise<SchedulingPrincipal | null> {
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
          console.warn(`[scheduling-api] ensureRestrictedDbRole rollback failed code=${safeCode}`);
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
  ctx: SchedulingApiContext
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
  if (typeof err === 'object' && err && 'code' in err && err.code === '23514' &&
      'constraint' in err && err.constraint === 'wave_c_booking_quota') {
    return { status: 409, code: 'QUOTA_EXCEEDED', error: 'Tenant booking quota exceeded' };
  }
  const pgCode =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code ?? '')
      : '';
  const pgConstraint =
    typeof err === 'object' && err !== null && 'constraint' in err
      ? String((err as { constraint?: unknown }).constraint ?? '')
      : '';

  if (pgCode === '23P01') {
    return {
      status: 409,
      code: 'SCHEDULE_OVERLAP',
      error: 'Schedule change overlaps an active shift assignment for one or more workers',
    };
  }
  if (pgCode === '23505') {
    if (pgConstraint === 'uq_pending_schedule_change') {
      return {
        status: 409,
        code: 'PENDING_SCHEDULE_CHANGE_EXISTS',
        error: 'A pending schedule change already exists for this booking',
      };
    }
    return { status: 409, code: 'CONFLICT', error: 'Conflicting record already exists' };
  }
  if (pgCode === '23514') {
    return { status: 400, code: 'CHECK_CONSTRAINT_FAILED', error: 'Submitted record violates schema constraints' };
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
  if (pgCode === '23503') {
    return { status: 400, code: 'FOREIGN_KEY_VIOLATION', error: 'Referenced record does not exist in tenant' };
  }
  return { status: 500, code: 'INTERNAL_ERROR', error: 'Unable to complete database operation' };
}

function formatScheduleChangeRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    bookingId: String(row.booking_id),
    requestedByUserId: String(row.requested_by_user_id),
    fieldName: String(row.field_name),
    proposedValue: String(row.proposed_value),
    proposedStartAt: row.proposed_start_at_text ? String(row.proposed_start_at_text) : null,
    proposedEndAt: row.proposed_end_at_text ? String(row.proposed_end_at_text) : null,
    expectedBookingVersion:
      row.expected_booking_version !== null && row.expected_booking_version !== undefined
        ? Number(row.expected_booking_version)
        : null,
    reason: String(row.reason),
    status: String(row.status) as 'SUBMITTED' | 'APPROVED' | 'REJECTED',
    decidedByUserId: row.decided_by_user_id ? String(row.decided_by_user_id) : null,
    rowVersion: Number(row.row_version),
    createdAt: String(row.created_at_text ?? ''),
    updatedAt: String(row.updated_at_text ?? ''),
  };
}

export async function handleSchedulingRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: SchedulingApiContext
): Promise<boolean> {
  const fullUrl = req.url ?? '/';
  const qIndex = fullUrl.indexOf('?');
  const pathname = qIndex >= 0 ? fullUrl.slice(0, qIndex) : fullUrl;
  const searchParams = new URLSearchParams(qIndex >= 0 ? fullUrl.slice(qIndex + 1) : '');
  const method = (req.method ?? 'GET').toUpperCase();

  const isCalendarRoute = pathname === '/api/v1/schedule/calendar';
  const createChangeMatch = /^\/api\/v1\/bookings\/([^/]+)\/schedule-changes$/.exec(pathname);
  const patchChangeMatch = /^\/api\/v1\/schedule\/changes\/([^/]+)$/.exec(pathname);

  if (!isCalendarRoute && !createChangeMatch && !patchChangeMatch) {
    return false;
  }

  // Enforce method before or alongside auth cleanly
  if (isCalendarRoute && method !== 'GET') {
    setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
    sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
    return true;
  }
  if (createChangeMatch && method !== 'POST') {
    setMethodAllowHeader(res, ['POST']); // RFC 9110 15.5.6
    sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
    return true;
  }
  if (patchChangeMatch && method !== 'PATCH') {
    setMethodAllowHeader(res, ['PATCH']); // RFC 9110 15.5.6
    sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
    return true;
  }

  const principal = await resolveSchedulingPrincipal(req, res, ctx);
  if (!principal) return true;

  // ── 1. GET /api/v1/schedule/calendar ──────────────────────────────────────
  if (isCalendarRoute) {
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
    if (toParsed.ms - fromParsed.ms > MAX_CALENDAR_RANGE_MS) {
      sendErr(
        res,
        400,
        'DATE_RANGE_TOO_LARGE',
        'Calendar query range cannot exceed 31 days'
      );
      return true;
    }

    const rawPropertyId = searchParams.get('propertyId')?.trim();
    let propertyIdFilter: string | null = null;
    if (rawPropertyId) {
      if (!STRICT_UUID_REGEX.test(rawPropertyId)) {
        sendErr(res, 400, 'INVALID_PROPERTY_ID', 'propertyId must be a valid UUID');
        return true;
      }
      propertyIdFilter = rawPropertyId.toLowerCase();
    }

    const keyset = parseKeysetParams(searchParams, CALENDAR_SORT_ALLOWLIST, 'startsAt');
    if (!keyset.ok) {
      sendErr(res, 400, keyset.code, keyset.error);
      return true;
    }
    const rawLimit = searchParams.get('limit')?.trim();
    const limit = rawLimit ? keyset.params.limit : DEFAULT_CALENDAR_LIMIT;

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

          let assignedCountSql = `(
            SELECT COUNT(*)::int
              FROM atithi_product_v1.assignments a_cnt
             WHERE a_cnt.tenant_id = b.tenant_id
               AND a_cnt.booking_id = b.id
               AND a_cnt.status IN ('OFFERED', 'ACCEPTED')
          )`;
          let myAssignmentSelectSql = `NULL::uuid AS my_assignment_id, NULL::text AS my_assignment_status`;
          let agencyParamIdx: number | null = null;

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
            const buyerPropertyId = buyer.property_id ? String(buyer.property_id).toLowerCase() : null;
            values.push(principal.userId);
            const buyerParamIdx = values.length;
            if (buyerPropertyId) {
              values.push(buyerPropertyId);
              const propParamIdx = values.length;
              conds.push(`(b.buyer_user_id = $${buyerParamIdx}::uuid OR b.property_id = $${propParamIdx}::uuid)`);
            } else {
              conds.push(`b.buyer_user_id = $${buyerParamIdx}::uuid`);
            }
          } else if (principal.role === 'AGENCY') {
            values.push(principal.userId);
            agencyParamIdx = values.length;
            conds.push(`(
              EXISTS (
                SELECT 1
                  FROM atithi_product_v1.assignments a
                  JOIN atithi_product_v1.workers w
                    ON w.tenant_id = a.tenant_id AND w.id = a.worker_id
                 WHERE a.tenant_id = b.tenant_id
                   AND a.booking_id = b.id
                   AND a.status IN ('OFFERED', 'ACCEPTED')
                   AND w.agency_id = $${agencyParamIdx}::uuid
              )
              OR EXISTS (
                SELECT 1
                  FROM atithi_product_v1.worker_shift_assignments wsa
                 WHERE wsa.tenant_id = b.tenant_id
                   AND wsa.booking_id = b.id
                   AND wsa.agency_user_id = $${agencyParamIdx}::uuid
                   AND wsa.status IN ('ACTIVE', 'CONFIRMED')
              )
              OR EXISTS (
                SELECT 1
                  FROM atithi_product_v1.shift_quotes sq
                 WHERE sq.tenant_id = b.tenant_id
                   AND sq.booking_id = b.id
                   AND sq.agency_user_id = $${agencyParamIdx}::uuid
                   AND sq.status = 'ACCEPTED'
              )
            )`);
            assignedCountSql = `(
              SELECT COUNT(*)::int
                FROM atithi_product_v1.assignments a_cnt
                JOIN atithi_product_v1.workers w_cnt
                  ON w_cnt.tenant_id = a_cnt.tenant_id AND w_cnt.id = a_cnt.worker_id
               WHERE a_cnt.tenant_id = b.tenant_id
                 AND a_cnt.booking_id = b.id
                 AND a_cnt.status IN ('OFFERED', 'ACCEPTED')
                 AND w_cnt.agency_id = $${agencyParamIdx}::uuid
            )`;
          } else if (principal.role === 'WORKER') {
            values.push(principal.userId);
            const workerParamIdx = values.length;
            conds.push(`EXISTS (
              SELECT 1
                FROM atithi_product_v1.assignments a
                JOIN atithi_product_v1.workers w
                  ON w.tenant_id = a.tenant_id AND w.id = a.worker_id
               WHERE a.tenant_id = b.tenant_id
                 AND a.booking_id = b.id
                 AND a.status IN ('OFFERED', 'ACCEPTED')
                 AND w.user_id = $${workerParamIdx}::uuid
            )`);
            assignedCountSql = `(
              SELECT COUNT(*)::int
                FROM atithi_product_v1.assignments a_cnt
                JOIN atithi_product_v1.workers w_cnt
                  ON w_cnt.tenant_id = a_cnt.tenant_id AND w_cnt.id = a_cnt.worker_id
               WHERE a_cnt.tenant_id = b.tenant_id
                 AND a_cnt.booking_id = b.id
                 AND a_cnt.status IN ('OFFERED', 'ACCEPTED')
                 AND w_cnt.user_id = $${workerParamIdx}::uuid
            )`;
            myAssignmentSelectSql = `(
              SELECT a_my.id
                FROM atithi_product_v1.assignments a_my
                JOIN atithi_product_v1.workers w_my
                  ON w_my.tenant_id = a_my.tenant_id AND w_my.id = a_my.worker_id
               WHERE a_my.tenant_id = b.tenant_id
                 AND a_my.booking_id = b.id
                 AND a_my.status IN ('OFFERED', 'ACCEPTED')
                 AND w_my.user_id = $${workerParamIdx}::uuid
               ORDER BY a_my.created_at DESC, a_my.id DESC
               LIMIT 1
            ) AS my_assignment_id,
            (
              SELECT a_my.status
                FROM atithi_product_v1.assignments a_my
                JOIN atithi_product_v1.workers w_my
                  ON w_my.tenant_id = a_my.tenant_id AND w_my.id = a_my.worker_id
               WHERE a_my.tenant_id = b.tenant_id
                 AND a_my.booking_id = b.id
                 AND a_my.status IN ('OFFERED', 'ACCEPTED')
                 AND w_my.user_id = $${workerParamIdx}::uuid
               ORDER BY a_my.created_at DESC, a_my.id DESC
               LIMIT 1
            ) AS my_assignment_status`;
          }

          const clause = buildKeysetClause(keyset.params, 'b.id', values.length + 1);
          if (clause.predicateSql && clause.predicateSql !== 'TRUE') {
            conds.push(clause.predicateSql);
          }

          const pendingJoinSql =
            principal.role === 'WORKER'
              ? ''
              : `LEFT JOIN LATERAL (
                   SELECT bc.id AS pending_change_id,
                          bc.proposed_start_at::text AS pending_start_at_text,
                          bc.proposed_end_at::text AS pending_end_at_text,
                          bc.expected_booking_version AS pending_expected_booking_version,
                          bc.reason AS pending_reason,
                          bc.requested_by_user_id AS pending_requested_by_user_id,
                          bc.row_version AS pending_row_version,
                          bc.created_at::text AS pending_created_at_text
                     FROM atithi_product_v1.booking_corrections bc
                    WHERE bc.tenant_id = b.tenant_id
                      AND bc.booking_id = b.id
                      AND bc.field_name = 'SHIFT_TIME'
                      AND bc.status = 'SUBMITTED'
                      AND bc.expected_booking_version IS NOT NULL
                    ORDER BY bc.created_at DESC, bc.id DESC
                    LIMIT 1
                 ) pc ON true`;

          const pendingColsSql =
            principal.role === 'WORKER'
              ? `NULL::uuid AS pending_change_id,
                 NULL::text AS pending_start_at_text,
                 NULL::text AS pending_end_at_text,
                 NULL::int AS pending_expected_booking_version,
                 NULL::text AS pending_reason,
                 NULL::uuid AS pending_requested_by_user_id,
                 NULL::int AS pending_row_version,
                 NULL::text AS pending_created_at_text`
              : principal.role === 'AGENCY' && agencyParamIdx !== null
                ? `pc.pending_change_id,
                   pc.pending_start_at_text,
                   pc.pending_end_at_text,
                   pc.pending_expected_booking_version,
                   CASE WHEN pc.pending_requested_by_user_id = $${agencyParamIdx}::uuid
                        THEN pc.pending_reason
                        ELSE NULL::text END AS pending_reason,
                   CASE WHEN pc.pending_requested_by_user_id = $${agencyParamIdx}::uuid
                        THEN pc.pending_requested_by_user_id
                        ELSE NULL::uuid END AS pending_requested_by_user_id,
                   pc.pending_row_version,
                   pc.pending_created_at_text`
                : `pc.pending_change_id,
                   pc.pending_start_at_text,
                   pc.pending_end_at_text,
                   pc.pending_expected_booking_version,
                   pc.pending_reason,
                   pc.pending_requested_by_user_id,
                   pc.pending_row_version,
                   pc.pending_created_at_text`;

          const queryParams = [...values, ...clause.values, limit + 1];
          const limitIdx = queryParams.length;
          const q = await c.query(
            `SELECT b.id, b.tenant_id, b.property_id, b.title, b.role_code, b.headcount,
                    b.status, b.row_version,
                    b.starts_at::text AS starts_at_text,
                    b.ends_at::text AS ends_at_text,
                    ${assignedCountSql} AS assigned_count,
                    ${myAssignmentSelectSql},
                    ${pendingColsSql}
               FROM atithi_product_v1.bookings b
               ${pendingJoinSql}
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

          const isApproverRole = principal.role === 'ADMIN' || principal.role === 'BUYER';
          const items = page.map((r) => {
            const row = r as Record<string, unknown>;
            const hasPending = Boolean(row.pending_change_id);
            const rawRequestedBy =
              row.pending_requested_by_user_id !== null &&
              row.pending_requested_by_user_id !== undefined
                ? String(row.pending_requested_by_user_id).toLowerCase()
                : null;
            const canViewPendingMeta =
              isApproverRole || (rawRequestedBy !== null && rawRequestedBy === principal.userId);
            return {
              bookingId: String(row.id),
              propertyId: String(row.property_id),
              title: String(row.title),
              roleCode: String(row.role_code),
              headcount: Number(row.headcount),
              startsAt: String(row.starts_at_text ?? ''),
              endsAt: String(row.ends_at_text ?? ''),
              status: String(row.status),
              rowVersion: Number(row.row_version),
              assignedCount: Number(row.assigned_count ?? 0),
              myAssignmentId: row.my_assignment_id ? String(row.my_assignment_id) : null,
              myAssignmentStatus: row.my_assignment_status ? String(row.my_assignment_status) : null,
              pendingScheduleChange: hasPending
                ? {
                    id: String(row.pending_change_id),
                    proposedStartAt: row.pending_start_at_text ? String(row.pending_start_at_text) : null,
                    proposedEndAt: row.pending_end_at_text ? String(row.pending_end_at_text) : null,
                    expectedBookingVersion:
                      row.pending_expected_booking_version !== null &&
                      row.pending_expected_booking_version !== undefined
                        ? Number(row.pending_expected_booking_version)
                        : null,
                    reason: canViewPendingMeta
                      ? String(row.pending_reason ?? '')
                      : 'Redacted pending review',
                    status: 'SUBMITTED' as const,
                    requestedByUserId:
                      canViewPendingMeta && rawRequestedBy ? rawRequestedBy : 'REDACTED',
                    rowVersion: Number(row.pending_row_version),
                    createdAt: String(row.pending_created_at_text ?? ''),
                  }
                : null,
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

      if (result.kind === 'FORBIDDEN') {
        sendErr(res, 403, 'FORBIDDEN', 'Account is not authorized to view calendar');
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

  // ── 2. POST /api/v1/bookings/:id/schedule-changes ─────────────────────────
  if (createChangeMatch) {
    if (principal.role !== 'ADMIN' && principal.role !== 'BUYER' && principal.role !== 'AGENCY') {
      sendErr(res, 403, 'FORBIDDEN', 'Workers cannot request booking schedule changes');
      return true;
    }

    const bookingIdRaw = createChangeMatch[1];
    if (!STRICT_UUID_REGEX.test(bookingIdRaw)) {
      sendErr(res, 400, 'INVALID_ID', 'Booking ID must be a valid UUID');
      return true;
    }
    const bookingId = bookingIdRaw.toLowerCase();

    const bodyResult = await readJsonBody(req);
    if (!bodyResult.ok) {
      sendErr(res, bodyResult.status, bodyResult.code, bodyResult.error);
      return true;
    }

    const parsedBody = createScheduleChangeSchema.safeParse(bodyResult.value);
    if (!parsedBody.success) {
      sendErr(
        res,
        400,
        'VALIDATION_FAILED',
        'startsAt, endsAt, reason, and positive integer expectedBookingVersion are required'
      );
      return true;
    }

    const startsParsed = parseIsoTimestamp(parsedBody.data.startsAt)!;
    const endsParsed = parseIsoTimestamp(parsedBody.data.endsAt)!;
    if (endsParsed.ms <= startsParsed.ms) {
      sendErr(res, 400, 'INVALID_DATE_RANGE', 'endsAt must be strictly after startsAt');
      return true;
    }

    if (CONTROL_CHARS_REGEX.test(parsedBody.data.reason)) {
      sendErr(
        res,
        400,
        'INVALID_REASON',
        'Schedule change reason must not contain control characters'
      );
      return true;
    }

    let safeReason: string;
    try {
      safeReason = assertSafeAuditReason(parsedBody.data.reason);
    } catch (err) {
      if (err instanceof ProductApiError) {
        sendErr(res, err.status, err.code, err.message);
        return true;
      }
      sendErr(res, 400, 'INVALID_REASON', 'Invalid schedule change reason');
      return true;
    }

    const foldedReason = foldSchedulingReasonForScan(safeReason);
    if (safeReason.length > 250 || CONTROL_CHARS_REGEX.test(safeReason)) {
      sendErr(
        res,
        400,
        'INVALID_REASON',
        'Schedule change reason must be between 5 and 250 safe characters'
      );
      return true;
    }
    if (
      EXACT_GPS_PAIR_REGEX.test(foldedReason) ||
      UPI_HANDLE_REGEX.test(foldedReason) ||
      OFF_APP_LINK_REGEX.test(foldedReason)
    ) {
      sendErr(
        res,
        400,
        'REASON_SENSITIVE_DATA_REJECTED',
        'Schedule change reason must not contain GPS coordinates, UPI handles, or off-app links'
      );
      return true;
    }

    const proposedValue = `${startsParsed.iso}..${endsParsed.iso}`.slice(0, 120);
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
            property_id: string;
            status: string;
            row_version: number;
          }>(
            `SELECT id, buyer_user_id, property_id, status, row_version
               FROM atithi_product_v1.bookings
              WHERE tenant_id = $1 AND id = $2
              FOR UPDATE`,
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
            const buyerPropertyId = buyer?.property_id ? String(buyer.property_id).toLowerCase() : null;
            const ownsBooking = String(booking.buyer_user_id).toLowerCase() === principal.userId;
            const ownsProperty =
              buyerPropertyId !== null &&
              String(booking.property_id).toLowerCase() === buyerPropertyId;
            if (!buyer || !buyer.active || (!ownsBooking && !ownsProperty)) {
              return { kind: 'FORBIDDEN' as const };
            }
          } else if (principal.role === 'AGENCY') {
            const allocRes = await c.query(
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
                         AND w.agency_id = $3
                         AND a.status IN ('OFFERED', 'ACCEPTED')
                    )
                    OR EXISTS (
                      SELECT 1
                        FROM atithi_product_v1.worker_shift_assignments wsa
                       WHERE wsa.tenant_id = b.tenant_id
                         AND wsa.booking_id = b.id
                         AND wsa.agency_user_id = $3
                         AND wsa.status IN ('ACTIVE', 'CONFIRMED')
                    )
                    OR EXISTS (
                      SELECT 1
                        FROM atithi_product_v1.shift_quotes sq
                       WHERE sq.tenant_id = b.tenant_id
                         AND sq.booking_id = b.id
                         AND sq.agency_user_id = $3
                         AND sq.status = 'ACCEPTED'
                    )
                  )
                LIMIT 1`,
              [principal.tenantId, bookingId, principal.userId]
            );
            if (allocRes.rows.length === 0) {
              return { kind: 'AGENCY_NOT_ASSIGNED' as const };
            }
          }

          if (booking.status === 'CLOSED' || booking.status === 'CANCELLED') {
            return { kind: 'BOOKING_TERMINAL' as const };
          }
          if (Number(booking.row_version) !== parsedBody.data.expectedBookingVersion) {
            return { kind: 'VERSION_CONFLICT' as const };
          }

          const ins = await c.query(
            `INSERT INTO atithi_product_v1.booking_corrections (
               tenant_id, booking_id, requested_by_user_id, field_name,
               proposed_value, proposed_start_at, proposed_end_at, expected_booking_version,
               reason, status, row_version
             )
             VALUES ($1, $2, $3, 'SHIFT_TIME', $4, $5::timestamptz, $6::timestamptz, $7, $8, 'SUBMITTED', 1)
             RETURNING id, tenant_id, booking_id, requested_by_user_id, field_name,
                       proposed_value,
                       proposed_start_at::text AS proposed_start_at_text,
                       proposed_end_at::text AS proposed_end_at_text,
                       expected_booking_version,
                       reason, status, decided_by_user_id, row_version,
                       created_at::text AS created_at_text,
                       updated_at::text AS updated_at_text`,
            [
              principal.tenantId,
              bookingId,
              principal.userId,
              proposedValue,
              startsParsed.iso,
              endsParsed.iso,
              parsedBody.data.expectedBookingVersion,
              safeReason,
            ]
          );

          return {
            kind: 'OK' as const,
            item: formatScheduleChangeRow(ins.rows[0] as Record<string, unknown>),
          };
        }
      );

      if (outcome.kind === 'NOT_FOUND') {
        sendErr(res, 404, 'NOT_FOUND', 'Booking not found in tenant');
      } else if (outcome.kind === 'FORBIDDEN') {
        sendErr(res, 403, 'FORBIDDEN', 'Cannot request schedule change for another buyer booking');
      } else if (outcome.kind === 'AGENCY_NOT_ASSIGNED') {
        sendErr(res, 403, 'AGENCY_NOT_ASSIGNED', 'Agency is not assigned to this booking');
      } else if (outcome.kind === 'BOOKING_TERMINAL') {
        sendErr(res, 409, 'BOOKING_TERMINAL', 'Cannot modify schedule of a closed or cancelled booking');
      } else if (outcome.kind === 'VERSION_CONFLICT') {
        sendErr(res, 409, 'VERSION_CONFLICT', 'Booking version conflict; refresh and retry');
      } else {
        sendOk(res, 201, { source: 'PG16_LIVE', item: outcome.item });
      }
    } catch (err) {
      const mapped = mapPgError(err);
      sendErr(res, mapped.status, mapped.code, mapped.error);
    }
    return true;
  }

  // ── 3. PATCH /api/v1/schedule/changes/:id ─────────────────────────────────
  if (patchChangeMatch) {
    if (principal.role !== 'ADMIN' && principal.role !== 'BUYER') {
      sendErr(res, 403, 'FORBIDDEN', 'Only ADMIN or owning BUYER may decide schedule changes');
      return true;
    }

    const changeIdRaw = patchChangeMatch[1];
    if (!STRICT_UUID_REGEX.test(changeIdRaw)) {
      sendErr(res, 400, 'INVALID_ID', 'Schedule change ID must be a valid UUID');
      return true;
    }
    const changeId = changeIdRaw.toLowerCase();

    const bodyResult = await readJsonBody(req);
    if (!bodyResult.ok) {
      sendErr(res, bodyResult.status, bodyResult.code, bodyResult.error);
      return true;
    }

    const parsedBody = decideScheduleChangeSchema.safeParse(bodyResult.value);
    if (!parsedBody.success) {
      sendErr(res, 400, 'VALIDATION_FAILED', 'status (APPROVED|REJECTED) and expectedRowVersion required');
      return true;
    }

    const pool = await requireSafePool(res, ctx);
    if (!pool) return true;

    try {
      const outcome = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (c) => {
          const curRes = await c.query(
            `SELECT bc.id, bc.tenant_id, bc.booking_id, bc.requested_by_user_id, bc.field_name,
                    bc.proposed_value,
                    bc.proposed_start_at::text AS proposed_start_at_text,
                    bc.proposed_end_at::text AS proposed_end_at_text,
                    bc.expected_booking_version, bc.reason, bc.status, bc.decided_by_user_id,
                    bc.row_version,
                    bc.created_at::text AS created_at_text,
                    bc.updated_at::text AS updated_at_text,
                    b.buyer_user_id, b.property_id, b.status AS booking_status,
                    b.row_version AS booking_row_version
               FROM atithi_product_v1.booking_corrections bc
               JOIN atithi_product_v1.bookings b
                 ON b.tenant_id = bc.tenant_id AND b.id = bc.booking_id
              WHERE bc.tenant_id = $1 AND bc.id = $2
              FOR UPDATE OF bc, b`,
            [principal.tenantId, changeId]
          );
          if (curRes.rows.length === 0) {
            return { kind: 'NOT_FOUND' as const };
          }
          const row = curRes.rows[0] as Record<string, unknown>;
          if (
            String(row.field_name) !== 'SHIFT_TIME' ||
            !row.proposed_start_at_text ||
            !row.proposed_end_at_text
          ) {
            return { kind: 'NOT_FOUND' as const };
          }

          if (principal.role === 'BUYER') {
            const uRes = await c.query<{ property_id: string | null; active: boolean }>(
              `SELECT property_id, active
                 FROM atithi_product_v1.users
                WHERE tenant_id = $1 AND id = $2
                LIMIT 1`,
              [principal.tenantId, principal.userId]
            );
            const buyer = uRes.rows[0];
            const buyerPropertyId = buyer?.property_id ? String(buyer.property_id).toLowerCase() : null;
            const ownsBooking = String(row.buyer_user_id).toLowerCase() === principal.userId;
            const ownsProperty =
              buyerPropertyId !== null &&
              String(row.property_id).toLowerCase() === buyerPropertyId;
            if (!buyer || !buyer.active || (!ownsBooking && !ownsProperty)) {
              return { kind: 'FORBIDDEN' as const };
            }
          }

          if (String(row.requested_by_user_id).toLowerCase() === principal.userId) {
            return { kind: 'SELF_APPROVAL' as const };
          }
          if (String(row.status) !== 'SUBMITTED') {
            return { kind: 'ALREADY_DECIDED' as const };
          }
          if (Number(row.row_version) !== parsedBody.data.expectedRowVersion) {
            return { kind: 'VERSION_CONFLICT' as const };
          }

          let updatedBooking: {
            id: string;
            startsAt: string;
            endsAt: string;
            rowVersion: number;
          } | null = null;

          if (parsedBody.data.status === 'APPROVED') {
            const bookingStatus = String(row.booking_status);
            if (bookingStatus === 'CLOSED' || bookingStatus === 'CANCELLED') {
              return { kind: 'BOOKING_TERMINAL' as const };
            }
            if (
              row.expected_booking_version !== null &&
              row.expected_booking_version !== undefined &&
              Number(row.booking_row_version) !== Number(row.expected_booking_version)
            ) {
              return { kind: 'BOOKING_VERSION_CONFLICT' as const };
            }

            // Updating bookings.starts_at/ends_at fires trg_bookings_resync_assignment_schedules,
            // which re-evaluates excl_assignment_worker_overlap (SQLSTATE 23P01 on any worker overlap).
            const bUpd = await c.query(
              `UPDATE atithi_product_v1.bookings
                  SET starts_at = $3::timestamptz,
                      ends_at = $4::timestamptz,
                      row_version = row_version + 1
                WHERE tenant_id = $1 AND id = $2
                RETURNING id, starts_at::text AS starts_at_text, ends_at::text AS ends_at_text, row_version`,
              [
                principal.tenantId,
                String(row.booking_id),
                String(row.proposed_start_at_text),
                String(row.proposed_end_at_text),
              ]
            );
            const bRow = bUpd.rows[0] as Record<string, unknown>;
            updatedBooking = {
              id: String(bRow.id),
              startsAt: String(bRow.starts_at_text ?? ''),
              endsAt: String(bRow.ends_at_text ?? ''),
              rowVersion: Number(bRow.row_version),
            };
          }

          const updRes = await c.query(
            `UPDATE atithi_product_v1.booking_corrections
                SET status = $3,
                    decided_by_user_id = $4,
                    row_version = row_version + 1,
                    updated_at = now()
              WHERE tenant_id = $1 AND id = $2
              RETURNING id, tenant_id, booking_id, requested_by_user_id, field_name,
                        proposed_value,
                        proposed_start_at::text AS proposed_start_at_text,
                        proposed_end_at::text AS proposed_end_at_text,
                        expected_booking_version,
                        reason, status, decided_by_user_id, row_version,
                        created_at::text AS created_at_text,
                        updated_at::text AS updated_at_text`,
            [principal.tenantId, changeId, parsedBody.data.status, principal.userId]
          );

          return {
            kind: 'OK' as const,
            item: formatScheduleChangeRow(updRes.rows[0] as Record<string, unknown>),
            booking: updatedBooking,
          };
        }
      );

      if (outcome.kind === 'NOT_FOUND') {
        sendErr(res, 404, 'NOT_FOUND', 'Schedule change request not found in tenant');
      } else if (outcome.kind === 'FORBIDDEN') {
        sendErr(res, 403, 'FORBIDDEN', 'Cannot decide schedule change for another buyer booking');
      } else if (outcome.kind === 'SELF_APPROVAL') {
        sendErr(
          res,
          403,
          'SELF_APPROVAL_FORBIDDEN',
          'Maker cannot approve or reject their own schedule change request'
        );
      } else if (outcome.kind === 'ALREADY_DECIDED') {
        sendErr(res, 409, 'ALREADY_DECIDED', 'Schedule change request has already been decided');
      } else if (outcome.kind === 'VERSION_CONFLICT') {
        sendErr(res, 409, 'VERSION_CONFLICT', 'Schedule change version conflict; refresh and retry');
      } else if (outcome.kind === 'BOOKING_TERMINAL') {
        sendErr(res, 409, 'BOOKING_TERMINAL', 'Cannot apply schedule change to a closed or cancelled booking');
      } else if (outcome.kind === 'BOOKING_VERSION_CONFLICT') {
        sendErr(
          res,
          409,
          'BOOKING_VERSION_CONFLICT',
          'Target booking version changed since this schedule change was proposed'
        );
      } else {
        sendOk(res, 200, {
          source: 'PG16_LIVE',
          item: outcome.item,
          booking: outcome.booking,
        });
      }
    } catch (err) {
      const mapped = mapPgError(err);
      sendErr(res, mapped.status, mapped.code, mapped.error);
    }
    return true;
  }

  return false;
}
