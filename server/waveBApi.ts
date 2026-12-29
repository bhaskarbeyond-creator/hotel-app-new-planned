/**
 * AtithiOps V14.52 — Wave B Hardened API Router (`/api/v1/pilot-ops/command-centre/*` & `/shift-closes`)
 *
 * Security & Integrity Guarantees (matching `server/pilotOpsApi.ts`):
 *   - Durable product session ONLY (`verifyProductSessionToken` + `isSessionActive`);
 *     bare engine tokens rejected with `401 UNAUTHORIZED`.
 *   - 60s TTL restricted DB role guard (`!rolsuper && !rolbypassrls` -> `503 DB_ROLE_UNSAFE`).
 *   - Strict `zod/mini` payload validation + sanitized error responses.
 *   - Tenant-scoped forced-RLS transactions (`withTenantTx`).
 *   - `GET /api/v1/pilot-ops/command-centre/summary` is strictly `ADMIN`-only (`403` otherwise).
 *   - `POST /api/v1/pilot-ops/shift-closes` allows only `ADMIN` to set `FINANCE_APPROVED`
 *     (`BUYER` & `AGENCY` get `403 FORBIDDEN_STATUS_FOR_ROLE`) and rejects obvious raw PII (10+ digits / PAN) in `notes`.
 */

import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import * as z from 'zod/mini';
import { STRICT_UUID_REGEX, withTenantTx, type QueryablePool } from './db';
import {
  hashToken,
  verifyProductSessionToken,
  type ProductApiContext,
  type ProductRole,
} from './productApi';
import { getIstIsoDate, parseIsoDate } from './pilotOpsApi';
export { parseIsoDate };

const SUMMARY_PATH = '/api/v1/pilot-ops/command-centre/summary';
const SHIFT_CLOSES_PATH = '/api/v1/pilot-ops/shift-closes';
const MAX_BODY_BYTES = 128 * 1024;
const CONTROL_CHARS_REGEX = /[\u0000-\u001F\u007F]/;
const INVISIBLE_FORMAT_REGEX = /[\p{Cf}\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/gu;
const DECIMAL_ZERO_BASES = [
  0x0030, // ASCII 0-9
  0x0660, // Arabic-Indic
  0x06f0, // Extended Arabic-Indic
  0x07c0, // NKo
  0x0966, // Devanagari ०-९
  0x09e6, // Bengali
  0x0a66, // Gurmukhi
  0x0ae6, // Gujarati
  0x0b66, // Oriya
  0x0be6, // Tamil
  0x0c66, // Telugu ౦-౯ (U+0C66..U+0C6F)
  0x0ce6, // Kannada
  0x0d66, // Malayalam
  0x0de6, // Sinhala Lith
  0x0e50, // Thai
  0x0ed0, // Lao
  0x0f20, // Tibetan
  0x1040, // Myanmar
  0x17e0, // Khmer
  0x1810, // Mongolian
  0xff10, // Fullwidth
] as const;

function normalizeForPiiScan(raw: string): string {
  const nfkc = raw.normalize('NFKC').replace(INVISIBLE_FORMAT_REGEX, '');
  let out = '';
  for (const ch of nfkc) {
    const cp = ch.codePointAt(0);
    if (cp === undefined) continue;
    let mapped = ch;
    for (const base of DECIMAL_ZERO_BASES) {
      if (cp >= base && cp <= base + 9) {
        mapped = String(cp - base);
        break;
      }
    }
    out += mapped;
  }
  return out;
}

const PAN_PATTERN_REGEX = /\b[A-Za-z]{5}[0-9]{4}[A-Za-z]\b/;
const TEN_PLUS_DIGITS_SEP_REGEX = /(?:[0-9][\s.-]*){10,}/;

export const WAVE_B_DB_ROLE_CACHE_TTL_MS = 60_000;

export type ShiftCloseStatus = 'SUBMITTED' | 'FINANCE_APPROVED' | 'DISPUTED';
export type ShiftCloseActorRole = 'BUYER' | 'AGENCY' | 'ADMIN';

export interface WaveBApiContext {
  pool: QueryablePool | null;
  productApiCtx: ProductApiContext;
  txRole?: 'app_runtime';
}

export interface CommandCentreSummary {
  source: 'PG16_LIVE';
  generatedAt: string;
  istDate: string;
  bookings: {
    total: number;
    open: number;
    allocated: number;
    inProgress: number;
    reconciling: number;
    closed: number;
    cancelled: number;
  };
  shiftAlerts: {
    total: number;
    open: number;
    acknowledged: number;
    resolved: number;
    sosOpen: number;
  };
  workerKyc: {
    total: number;
    pending: number;
    verified: number;
    expiringSoon: number;
    expired: number;
    rejected: number;
  };
  standbyPool: {
    total: number;
    ready: number;
    assigned: number;
    unavailable: number;
  };
  dpdpConsents: {
    total: number;
    consents: number;
    withdrawals: number;
    exports: number;
  };
  financeShiftCloses: {
    total: number;
    submitted: number;
    financeApproved: number;
    disputed: number;
  };
}

export interface FinanceShiftCloseRow {
  id: string;
  tenantId: string;
  bookingId: string;
  closedByUserId: string;
  actorRole: ShiftCloseActorRole;
  approvedHeadcount: number;
  status: ShiftCloseStatus;
  notes: string | null;
  createdAt: string;
}

interface WaveBPrincipal {
  userId: string;
  tenantId: string;
  role: ProductRole;
}

const verifiedRoleCache = new WeakMap<
  QueryablePool,
  { isSafe: boolean; checkedAtMs: number }
>();

export function clearWaveBRestrictedDbRoleCacheForPool(pool: QueryablePool): void {
  verifiedRoleCache.delete(pool);
}

const uuidSchema = z.string().check(z.refine((v) => STRICT_UUID_REGEX.test(v)));

const shiftCloseCreateSchema = z.strictObject({
  bookingId: uuidSchema,
  approvedHeadcount: z.number().check(z.int(), z.minimum(0), z.maximum(10_000)),
  status: z.enum(['SUBMITTED', 'FINANCE_APPROVED', 'DISPUTED']),
  notes: z.optional(
    z.nullable(
      z.string().check(
        z.maxLength(300),
        z.refine((v) => !CONTROL_CHARS_REGEX.test(v))
      )
    )
  ),
});

/**
 * Rejects obvious raw PII (10+ ASCII/Telugu/Devanagari/Unicode digits with optional separators, or PAN format)
 * inside free-text notes after NFKC normalization and invisible format-character stripping.
 */
export function containsObviousRawPii(raw: string): boolean {
  if (!raw) return false;
  const normalized = normalizeForPiiScan(raw);
  if (PAN_PATTERN_REGEX.test(normalized)) return true;
  if (TEN_PLUS_DIGITS_SEP_REGEX.test(normalized)) return true;
  return false;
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

function sendOk<T>(res: ServerResponse, status: number, data: T): void {
  sendJson(res, status, { ok: true, data });
}

function sendErr(res: ServerResponse, status: number, code: string, error: string): void {
  sendJson(res, status, { ok: false, error, code });
}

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

function extractBearerToken(req: IncomingMessage): string | null {
  const rawHeader = Array.isArray(req.headers.authorization)
    ? req.headers.authorization[0]
    : req.headers.authorization;
  if (!rawHeader || typeof rawHeader !== 'string' || !rawHeader.startsWith('Bearer ')) {
    return null;
  }
  const token = rawHeader.slice('Bearer '.length).trim();
  return token.length > 0 ? token : null;
}

async function resolveProductPrincipal(
  req: IncomingMessage,
  ctx: WaveBApiContext
): Promise<WaveBPrincipal | null> {
  const token = extractBearerToken(req);
  if (!token || !ctx.productApiCtx.productSessionSecret) return null;

  const nowSec = Math.floor(Date.now() / 1000);
  const claims = verifyProductSessionToken(token, ctx.productApiCtx.productSessionSecret, nowSec);
  if (!claims) return null;

  const active = await ctx.productApiCtx.repository.isSessionActive(
    claims.tenantId,
    claims.jti,
    hashToken(token),
    claims.role,
    nowSec
  );
  if (!active) return null;

  return {
    userId: claims.sub,
    tenantId: claims.tenantId,
    role: claims.role,
  };
}

async function ensureRestrictedDbRole(
  pool: QueryablePool,
  txRole?: 'app_runtime'
): Promise<'ok' | 'unsafe' | 'unavailable'> {
  const nowMs = Date.now();
  const cached = verifiedRoleCache.get(pool);
  if (cached && cached.isSafe && nowMs - cached.checkedAtMs < WAVE_B_DB_ROLE_CACHE_TTL_MS) {
    return 'ok';
  }
  try {
    let row: { rolsuper?: unknown; rolbypassrls?: unknown } | undefined;
    if (txRole === 'app_runtime') {
      const client = await pool.connect();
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
        } catch {
          // ignore rollback error during probe
        }
        return 'unavailable';
      } finally {
        client.release();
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
  ctx: WaveBApiContext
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
  if (pgCode === '23514') {
    return { status: 400, code: 'CHECK_CONSTRAINT_FAILED', error: 'Submitted record violates schema constraints' };
  }
  if (pgCode === '22P02') {
    return { status: 400, code: 'INVALID_INPUT', error: 'Invalid input format' };
  }
  if (pgCode === '42501') {
    return { status: 403, code: 'FORBIDDEN', error: 'Operation not permitted' };
  }
  if (pgCode === '23503') {
    return { status: 400, code: 'FOREIGN_KEY_VIOLATION', error: 'Referenced record does not exist in tenant' };
  }
  if (pgCode === '23505') {
    return { status: 409, code: 'CONFLICT', error: 'Record already exists' };
  }
  return { status: 500, code: 'INTERNAL_ERROR', error: 'Unable to complete database operation' };
}

function parseIsoTimestamp(val: unknown): string {
  if (val instanceof Date) return val.toISOString();
  return String(val ?? '');
}

function num(val: unknown): number {
  const n = Number(val ?? 0);
  return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : 0;
}

function mapShiftCloseRow(row: Record<string, unknown>): FinanceShiftCloseRow {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    bookingId: String(row.booking_id),
    closedByUserId: String(row.closed_by_user_id),
    actorRole: row.actor_role as ShiftCloseActorRole,
    approvedHeadcount: num(row.approved_headcount),
    status: row.status as ShiftCloseStatus,
    notes: row.notes == null ? null : String(row.notes),
    createdAt: parseIsoTimestamp(row.created_at),
  };
}

/**
 * Handles Wave B routes under `/api/v1/pilot-ops/`.
 * Returns `false` if the request path does not belong to Wave B.
 */
export async function handleWaveBRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: WaveBApiContext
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

  if (pathname !== SUMMARY_PATH && pathname !== SHIFT_CLOSES_PATH) {
    return false;
  }

  // Strictly require verified durable product session
  const principal = await resolveProductPrincipal(req, ctx);
  if (!principal) {
    sendErr(res, 401, 'UNAUTHORIZED', 'Verified product session required');
    return true;
  }

  const txCtx = {
    tenantId: principal.tenantId,
    ...(ctx.txRole ? { role: ctx.txRole } : {}),
  };

  try {
    // -----------------------------------------------------------------------
    // 1. GET /api/v1/pilot-ops/command-centre/summary (ADMIN ONLY)
    // -----------------------------------------------------------------------
    if (pathname === SUMMARY_PATH) {
      if (method !== 'GET') {
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
        return true;
      }
      if (principal.role !== 'ADMIN') {
        sendErr(res, 403, 'FORBIDDEN', 'Admin role required for command centre summary');
        return true;
      }
      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const now = new Date();
      const istDate = getIstIsoDate(now);

      const summary = await withTenantTx<CommandCentreSummary>(pool, txCtx, async (client) => {
        const bookingsQ = await client.query(
          `SELECT
             COUNT(*)::int AS total,
             COUNT(*) FILTER (WHERE status = 'OPEN')::int AS open,
             COUNT(*) FILTER (WHERE status = 'ALLOCATED')::int AS allocated,
             COUNT(*) FILTER (WHERE status = 'IN_PROGRESS')::int AS in_progress,
             COUNT(*) FILTER (WHERE status = 'RECONCILING')::int AS reconciling,
             COUNT(*) FILTER (WHERE status = 'CLOSED')::int AS closed,
             COUNT(*) FILTER (WHERE status = 'CANCELLED')::int AS cancelled
           FROM atithi_product_v1.bookings`
        );
        const alertsQ = await client.query(
          `SELECT
             COUNT(*)::int AS total,
             COUNT(*) FILTER (WHERE status = 'OPEN')::int AS open,
             COUNT(*) FILTER (WHERE status = 'ACKNOWLEDGED')::int AS acknowledged,
             COUNT(*) FILTER (WHERE status = 'RESOLVED')::int AS resolved,
             COUNT(*) FILTER (WHERE status = 'OPEN' AND alert_type = 'SOS_STANDBY')::int AS sos_open
           FROM atithi_product_v1.shift_alerts`
        );
        const kycQ = await client.query(
          `SELECT
             COUNT(*)::int AS total,
             COUNT(*) FILTER (WHERE k.status = 'REJECTED')::int AS rejected,
             COUNT(*) FILTER (WHERE k.status <> 'REJECTED' AND k.expiry_date < tz.today_ist)::int AS expired_ist,
             COUNT(*) FILTER (
               WHERE k.status <> 'REJECTED'
                 AND k.expiry_date >= tz.today_ist
                 AND k.expiry_date <= tz.today_ist + 30
             )::int AS expiring_soon_ist,
             COUNT(*) FILTER (
               WHERE k.status = 'VERIFIED'
                 AND k.expiry_date > tz.today_ist + 30
             )::int AS verified,
             COUNT(*) FILTER (
               WHERE k.status NOT IN ('REJECTED', 'VERIFIED')
                 AND k.expiry_date > tz.today_ist + 30
             )::int AS pending
           FROM atithi_product_v1.worker_kyc_docs k
           CROSS JOIN (SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date AS today_ist) tz`
        );
        const standbyQ = await client.query(
          `SELECT
             COUNT(*)::int AS total,
             COUNT(*) FILTER (WHERE availability_status = 'READY')::int AS ready,
             COUNT(*) FILTER (WHERE availability_status = 'ASSIGNED')::int AS assigned,
             COUNT(*) FILTER (WHERE availability_status = 'UNAVAILABLE')::int AS unavailable
           FROM atithi_product_v1.agency_standby_pool`
        );
        const dpdpQ = await client.query(
          `SELECT
             COUNT(*)::int AS total,
             COUNT(*) FILTER (WHERE request_type = 'CONSENT')::int AS consents,
             COUNT(*) FILTER (WHERE request_type = 'WITHDRAW')::int AS withdrawals,
             COUNT(*) FILTER (WHERE request_type = 'EXPORT')::int AS exports
           FROM atithi_product_v1.dpdp_consents`
        );
        const closesQ = await client.query(
          `SELECT
             COUNT(*)::int AS total,
             COUNT(*) FILTER (WHERE status = 'SUBMITTED')::int AS submitted,
             COUNT(*) FILTER (WHERE status = 'FINANCE_APPROVED')::int AS finance_approved,
             COUNT(*) FILTER (WHERE status = 'DISPUTED')::int AS disputed
           FROM atithi_product_v1.finance_shift_closes`
        );

        const b = bookingsQ.rows[0] ?? {};
        const a = alertsQ.rows[0] ?? {};
        const k = kycQ.rows[0] ?? {};
        const s = standbyQ.rows[0] ?? {};
        const d = dpdpQ.rows[0] ?? {};
        const c = closesQ.rows[0] ?? {};

        return {
          source: 'PG16_LIVE',
          generatedAt: now.toISOString(),
          istDate,
          bookings: {
            total: num(b.total),
            open: num(b.open),
            allocated: num(b.allocated),
            inProgress: num(b.in_progress),
            reconciling: num(b.reconciling),
            closed: num(b.closed),
            cancelled: num(b.cancelled),
          },
          shiftAlerts: {
            total: num(a.total),
            open: num(a.open),
            acknowledged: num(a.acknowledged),
            resolved: num(a.resolved),
            sosOpen: num(a.sos_open),
          },
          workerKyc: {
            total: num(k.total),
            pending: num(k.pending),
            verified: num(k.verified),
            expiringSoon: num(k.expiring_soon_ist),
            expired: num(k.expired_ist),
            rejected: num(k.rejected),
          },
          standbyPool: {
            total: num(s.total),
            ready: num(s.ready),
            assigned: num(s.assigned),
            unavailable: num(s.unavailable),
          },
          dpdpConsents: {
            total: num(d.total),
            consents: num(d.consents),
            withdrawals: num(d.withdrawals),
            exports: num(d.exports),
          },
          financeShiftCloses: {
            total: num(c.total),
            submitted: num(c.submitted),
            financeApproved: num(c.finance_approved),
            disputed: num(c.disputed),
          },
        };
      });

      sendOk(res, 200, summary);
      return true;
    }

    // -----------------------------------------------------------------------
    // 2. GET / POST /api/v1/pilot-ops/shift-closes (BUYER, AGENCY, ADMIN)
    // -----------------------------------------------------------------------
    if (pathname === SHIFT_CLOSES_PATH) {
      if (
        principal.role !== 'BUYER' &&
        principal.role !== 'AGENCY' &&
        principal.role !== 'ADMIN'
      ) {
        sendErr(res, 403, 'FORBIDDEN', 'Role not permitted to access finance shift closes');
        return true;
      }

      if (method === 'GET') {
        const rawBookingId = parsedUrl.searchParams.get('bookingId');
        let bookingFilter: string | null = null;
        if (rawBookingId !== null && rawBookingId.trim() !== '') {
          const normalized = rawBookingId.trim().toLowerCase();
          if (!STRICT_UUID_REGEX.test(normalized)) {
            sendErr(res, 400, 'INVALID_BOOKING_ID', 'bookingId query parameter must be a valid UUID');
            return true;
          }
          bookingFilter = normalized;
        }
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const rows = await withTenantTx(pool, txCtx, async (client) => {
          if (principal.role === 'ADMIN') {
            const q = await client.query(
              `SELECT id, tenant_id, booking_id, closed_by_user_id, actor_role, approved_headcount, status, notes, created_at
               FROM atithi_product_v1.finance_shift_closes
               WHERE ($1::uuid IS NULL OR booking_id = $1::uuid)
               ORDER BY created_at DESC
               LIMIT 100`,
              [bookingFilter]
            );
            return q.rows;
          }
          if (principal.role === 'BUYER') {
            const uq = await client.query(
              `SELECT property_id FROM atithi_product_v1.users WHERE id = $1 LIMIT 1`,
              [principal.userId]
            );
            const buyerPropertyId = uq.rows[0]?.property_id ?? null;
            const q = await client.query(
              `SELECT sc.id, sc.tenant_id, sc.booking_id, sc.closed_by_user_id, sc.actor_role, sc.approved_headcount, sc.status, sc.notes, sc.created_at
               FROM atithi_product_v1.finance_shift_closes sc
               JOIN atithi_product_v1.bookings b
                 ON b.tenant_id = sc.tenant_id AND b.id = sc.booking_id
               WHERE ($1::uuid IS NULL OR sc.booking_id = $1::uuid)
                 AND (
                   b.buyer_user_id = $2
                   OR ($3::uuid IS NOT NULL AND b.property_id = $3::uuid)
                 )
               ORDER BY sc.created_at DESC
               LIMIT 100`,
              [bookingFilter, principal.userId, buyerPropertyId]
            );
            return q.rows;
          }
          // AGENCY: bookings owned by agency tenant with an active assignment for this agency (or self-submitted row)
          const q = await client.query(
            `SELECT sc.id, sc.tenant_id, sc.booking_id, sc.closed_by_user_id, sc.actor_role, sc.approved_headcount, sc.status, sc.notes, sc.created_at
             FROM atithi_product_v1.finance_shift_closes sc
             JOIN atithi_product_v1.bookings b
               ON b.tenant_id = sc.tenant_id AND b.id = sc.booking_id
             WHERE ($1::uuid IS NULL OR sc.booking_id = $1::uuid)
               AND b.agency_tenant_id = $2
               AND (
                 sc.closed_by_user_id = $3
                 OR EXISTS (
                   SELECT 1
                   FROM atithi_product_v1.assignments a
                   JOIN atithi_product_v1.workers w
                     ON w.tenant_id = a.tenant_id AND w.id = a.worker_id
                   WHERE a.tenant_id = b.tenant_id
                     AND a.booking_id = b.id
                     AND w.agency_id = $3
                     AND a.status IN ('OFFERED', 'ACCEPTED')
                 )
               )
             ORDER BY sc.created_at DESC
             LIMIT 100`,
            [bookingFilter, principal.tenantId, principal.userId]
          );
          return q.rows;
        });
        sendOk(res, 200, rows.map(mapShiftCloseRow));
        return true;
      }

      if (method === 'POST') {
        const bodyRes = await readJsonBody(req);
        if (!bodyRes.ok) {
          sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
          return true;
        }
        const parsed = shiftCloseCreateSchema.safeParse(bodyRes.value);
        if (!parsed.success) {
          sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid finance shift close payload');
          return true;
        }
        const input = parsed.data;

        // Wave B.1 strict separation of duties: only ADMIN may set FINANCE_APPROVED
        if (principal.role !== 'ADMIN' && input.status === 'FINANCE_APPROVED') {
          sendErr(
            res,
            403,
            'FORBIDDEN_STATUS_FOR_ROLE',
            'Only ADMIN may approve FINANCE_APPROVED shift closes'
          );
          return true;
        }

        const cleanNotes =
          input.notes === undefined || input.notes === null ? null : input.notes.trim() || null;
        if (cleanNotes !== null && containsObviousRawPii(cleanNotes)) {
          sendErr(
            res,
            400,
            'NOTES_CONTAIN_PII',
            'Notes must not contain raw phone numbers, Aadhaar, or PAN identifiers'
          );
          return true;
        }

        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const bookingId = input.bookingId.toLowerCase();
        const txResult = await withTenantTx(pool, txCtx, async (client) => {
          const bq = await client.query(
            `SELECT id, buyer_user_id, property_id, agency_tenant_id
             FROM atithi_product_v1.bookings
             WHERE id = $1
             LIMIT 1`,
            [bookingId]
          );
          if (bq.rows.length === 0) {
            return { kind: 'not_found' as const };
          }
          const booking = bq.rows[0];

          if (principal.role === 'BUYER') {
            const uq = await client.query(
              `SELECT property_id FROM atithi_product_v1.users WHERE id = $1 LIMIT 1`,
              [principal.userId]
            );
            const buyerPropertyId = uq.rows[0]?.property_id ?? null;
            const ownsBooking =
              String(booking.buyer_user_id).toLowerCase() === principal.userId.toLowerCase();
            const matchesProperty =
              buyerPropertyId !== null &&
              String(booking.property_id).toLowerCase() === String(buyerPropertyId).toLowerCase();
            if (!ownsBooking && !matchesProperty) {
              return { kind: 'forbidden' as const };
            }
          } else if (principal.role === 'AGENCY') {
            if (
              !booking.agency_tenant_id ||
              String(booking.agency_tenant_id).toLowerCase() !== principal.tenantId.toLowerCase()
            ) {
              return { kind: 'forbidden' as const };
            }
            const assignCheck = await client.query(
              `SELECT 1
               FROM atithi_product_v1.assignments a
               JOIN atithi_product_v1.workers w
                 ON w.tenant_id = a.tenant_id AND w.id = a.worker_id
               WHERE a.booking_id = $1
                 AND w.agency_id = $2
                 AND a.status IN ('OFFERED', 'ACCEPTED')
               LIMIT 1`,
              [bookingId, principal.userId]
            );
            if (assignCheck.rows.length === 0) {
              return { kind: 'forbidden' as const };
            }
          }

          const id = crypto.randomUUID();
          const ins = await client.query(
            `INSERT INTO atithi_product_v1.finance_shift_closes
               (id, tenant_id, booking_id, closed_by_user_id, actor_role, approved_headcount, status, notes)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
             RETURNING id, tenant_id, booking_id, closed_by_user_id, actor_role, approved_headcount, status, notes, created_at`,
            [
              id,
              principal.tenantId,
              bookingId,
              principal.userId,
              principal.role,
              input.approvedHeadcount,
              input.status,
              cleanNotes,
            ]
          );

          let payoutTrackersQueued = 0;
          let reconciliation: {
            approvedHeadcount: number;
            alreadyQueuedCount: number;
            remainingSlotsBeforeClose: number;
            eligibleWorkerCount: number;
            verifiedAttendanceCount: number;
            unverifiedExcludedCount: number;
            excessAssignmentsExcluded: number;
            headcountShortfall: number;
          } | null = null;

          if (principal.role === 'ADMIN' && input.status === 'FINANCE_APPROVED') {
            const tblCheck = await client.query(
              `SELECT
                 to_regclass('atithi_product_v1.worker_payout_trackers') AS trackers_tbl,
                 to_regclass('atithi_product_v1.shift_quotes') AS quotes_tbl,
                 to_regclass('atithi_product_v1.worker_shift_assignments') AS wsa_tbl,
                 to_regclass('atithi_product_v1.attendance_events') AS attendance_tbl`
            );
            const tblRow = tblCheck.rows[0] as
              | {
                  trackers_tbl?: string | null;
                  quotes_tbl?: string | null;
                  wsa_tbl?: string | null;
                  attendance_tbl?: string | null;
                }
              | undefined;
            if (tblRow?.trackers_tbl) {
              // Serialize concurrent FINANCE_APPROVED closes for the same booking so
              // cumulative approvedHeadcount cap cannot race.
              await client.query(
                `SELECT pg_advisory_xact_lock(hashtextextended($1 || ':' || $2, 0))`,
                [principal.tenantId, bookingId]
              );

              const queuedRes = await client.query(
                `SELECT COUNT(*)::int AS cnt
                 FROM atithi_product_v1.worker_payout_trackers
                 WHERE tenant_id = $1 AND booking_id = $2`,
                [principal.tenantId, bookingId]
              );
              const alreadyQueuedCount = Number(queuedRes.rows[0]?.cnt ?? 0);
              const remainingSlots = Math.max(0, input.approvedHeadcount - alreadyQueuedCount);

              const hasAttendanceTable = Boolean(tblRow.attendance_tbl);
              const hasCheckInExpr = hasAttendanceTable
                ? `EXISTS (
                     SELECT 1
                     FROM atithi_product_v1.attendance_events ae
                     WHERE ae.tenant_id = a.tenant_id
                       AND ae.booking_id = a.booking_id
                       AND ae.assignment_id = a.id
                       AND ae.event_type = 'CHECK_IN'
                   )`
                : `false`;
              const hasCheckOutExpr = hasAttendanceTable
                ? `EXISTS (
                     SELECT 1
                     FROM atithi_product_v1.attendance_events ae
                     WHERE ae.tenant_id = a.tenant_id
                       AND ae.booking_id = a.booking_id
                       AND ae.assignment_id = a.id
                       AND ae.event_type = 'CHECK_OUT'
                   )`
                : `false`;
              // Note: `atithi_product_v1.attendance_events` stores check-in time in `recorded_at`.
              const firstCheckInExpr = hasAttendanceTable
                ? `(
                     SELECT MIN(ae.recorded_at)
                     FROM atithi_product_v1.attendance_events ae
                     WHERE ae.tenant_id = a.tenant_id
                       AND ae.booking_id = a.booking_id
                       AND ae.assignment_id = a.id
                       AND ae.event_type = 'CHECK_IN'
                   )`
                : `NULL::timestamptz`;

              const wsaUnionSql = tblRow.wsa_tbl
                ? `UNION ALL
                   SELECT
                     wsa.worker_user_id AS worker_id,
                     wsa.agency_user_id,
                     false AS has_check_in,
                     false AS has_check_out,
                     NULL::timestamptz AS first_check_in_at
                   FROM atithi_product_v1.worker_shift_assignments wsa
                   WHERE wsa.tenant_id = $1
                     AND wsa.booking_id = $2
                     AND wsa.status IN ('ACTIVE', 'CONFIRMED')`
                : '';

              const quotesJoinSql = tblRow.quotes_tbl
                ? `LEFT JOIN atithi_product_v1.shift_quotes sq
                     ON sq.tenant_id = $1
                    AND sq.booking_id = $2
                    AND sq.agency_user_id = er.agency_user_id
                    AND sq.status = 'ACCEPTED'`
                : '';
              const quoteAggExpr = tblRow.quotes_tbl
                ? `GREATEST(0, COALESCE(MAX(sq.quoted_rate_paise), 0))::bigint`
                : `0::bigint`;

              const eligibleCteSql = `
                WITH eligible_raw AS (
                  SELECT
                    w.user_id AS worker_id,
                    w.agency_id AS agency_user_id,
                    ${hasCheckInExpr} AS has_check_in,
                    ${hasCheckOutExpr} AS has_check_out,
                    ${firstCheckInExpr} AS first_check_in_at
                  FROM atithi_product_v1.assignments a
                  JOIN atithi_product_v1.workers w
                    ON w.tenant_id = a.tenant_id AND w.id = a.worker_id
                  WHERE a.tenant_id = $1
                    AND a.booking_id = $2
                    AND a.status = 'ACCEPTED'
                    AND w.user_id IS NOT NULL
                  ${wsaUnionSql}
                ),
                eligible_ranked AS (
                  SELECT
                    er.worker_id,
                    BOOL_OR(er.has_check_in) AS has_check_in,
                    BOOL_OR(er.has_check_out) AS has_check_out,
                    MIN(er.first_check_in_at) AS first_check_in_at,
                    EXISTS (
                      SELECT 1
                      FROM atithi_product_v1.worker_payout_trackers existing
                      WHERE existing.tenant_id = $1
                        AND existing.booking_id = $2
                        AND existing.worker_id = er.worker_id
                    ) AS already_queued,
                    ${quoteAggExpr} AS gross_amount_paise
                  FROM eligible_raw er
                  ${quotesJoinSql}
                  GROUP BY er.worker_id
                )
              `;

              const statsRes = await client.query(
                `${eligibleCteSql}
                 SELECT
                   COUNT(*)::int AS eligible_worker_count,
                   COUNT(*) FILTER (WHERE has_check_in AND has_check_out)::int AS verified_attendance_count,
                   COUNT(*) FILTER (WHERE NOT has_check_in)::int AS unverified_excluded_count,
                   COUNT(*) FILTER (WHERE ${hasAttendanceTable ? 'has_check_in AND ' : ''}NOT already_queued)::int AS new_payable_count
                 FROM eligible_ranked`,
                [principal.tenantId, bookingId]
              );
              const eligibleWorkerCount = Number(statsRes.rows[0]?.eligible_worker_count ?? 0);
              const verifiedAttendanceCount = Number(statsRes.rows[0]?.verified_attendance_count ?? 0);
              const unverifiedExcludedCount = hasAttendanceTable
                ? Number(statsRes.rows[0]?.unverified_excluded_count ?? 0)
                : 0;
              const newPayableCount = Number(statsRes.rows[0]?.new_payable_count ?? 0);

              if (remainingSlots > 0) {
                const insertSql = `
                  ${eligibleCteSql}
                  INSERT INTO atithi_product_v1.worker_payout_trackers
                    (tenant_id, worker_id, shift_close_id, booking_id, bank_account_masked, gross_amount_paise, worker_fee_paise, status)
                  SELECT
                    $1,
                    r.worker_id,
                    $3,
                    $2,
                    '****0000',
                    r.gross_amount_paise,
                    0,
                    'SCHEDULED_SANDBOX'
                  FROM eligible_ranked r
                  WHERE ${hasAttendanceTable ? 'r.has_check_in = true AND ' : ''}NOT r.already_queued
                  ORDER BY
                    (r.has_check_in AND r.has_check_out) DESC,
                    r.has_check_in DESC,
                    r.first_check_in_at ASC NULLS LAST,
                    r.worker_id ASC
                  LIMIT $4
                  ON CONFLICT (tenant_id, worker_id, booking_id) WHERE booking_id IS NOT NULL DO NOTHING
                `;

                const trackerIns = await client.query(insertSql, [
                  principal.tenantId,
                  bookingId,
                  id,
                  remainingSlots,
                ]);
                payoutTrackersQueued = Number(trackerIns.rowCount ?? 0);
              }

              const totalQueuedAfter = alreadyQueuedCount + payoutTrackersQueued;
              reconciliation = {
                approvedHeadcount: input.approvedHeadcount,
                alreadyQueuedCount,
                remainingSlotsBeforeClose: remainingSlots,
                eligibleWorkerCount,
                verifiedAttendanceCount,
                unverifiedExcludedCount,
                excessAssignmentsExcluded: Math.max(0, newPayableCount - remainingSlots),
                headcountShortfall: Math.max(0, input.approvedHeadcount - totalQueuedAfter),
              };
            } else {
              reconciliation = {
                approvedHeadcount: input.approvedHeadcount,
                alreadyQueuedCount: 0,
                remainingSlotsBeforeClose: input.approvedHeadcount,
                eligibleWorkerCount: 0,
                verifiedAttendanceCount: 0,
                unverifiedExcludedCount: 0,
                excessAssignmentsExcluded: 0,
                headcountShortfall: input.approvedHeadcount,
              };
            }
          }

          return { kind: 'ok' as const, row: ins.rows[0], payoutTrackersQueued, reconciliation };
        });

        if (txResult.kind === 'not_found') {
          sendErr(res, 404, 'BOOKING_NOT_FOUND', 'Booking not found in tenant');
          return true;
        }
        if (txResult.kind === 'forbidden') {
          sendErr(res, 403, 'FORBIDDEN', 'Not permitted to close this booking');
          return true;
        }

        sendOk(res, 201, {
          ...mapShiftCloseRow(txResult.row),
          payoutTrackersQueued: txResult.payoutTrackersQueued,
          ...(txResult.reconciliation ? { reconciliation: txResult.reconciliation } : {}),
        });
        return true;
      }

      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }

    return false;
  } catch (err) {
    const mapped = mapPgError(err);
    sendErr(res, mapped.status, mapped.code, mapped.error);
    return true;
  }
}
