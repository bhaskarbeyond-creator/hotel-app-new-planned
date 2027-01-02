/**
 * AtithiOps V14.54 — Wave D Hardened Worker Trust & Safety Router (`/api/v1/trust/*`)
 *
 * Security & Privacy Guarantees:
 *   - PACK-W94 cookie-auth parity: `authenticateProductRequest` (HttpOnly `__Host-ao_session` cookie +
 *     strict same-Origin/CSRF on mutations -> 403, Bearer fallback); missing/invalid/revoked -> 401.
 *   - 60s TTL restricted DB role guard (`!rolsuper && !rolbypassrls` -> 503 DB_ROLE_UNSAFE).
 *   - Forced-RLS tenant-scoped transactions (`withTenantTx`).
 *   - Strict allowlist base64url keyset pagination (`server/keyset.ts`) with PG `::text` microsecond cursors.
 *   - SQLSTATE `22007` mapped to `INVALID_CURSOR` strictly inside cursor-bearing list queries.
 *   - `containsObviousRawPii` (phone / Aadhaar / PAN / email) + exact-GPS blocker on every free-text field.
 *   - ZERO wallet/balance fields, ZERO raw Aadhaar/PAN/phone/email, ZERO signature images stored.
 *   - Optimistic locking (`WHERE id = $1 AND row_version = $2`) on grievances -> `409 VERSION_CONFLICT`.
 *   - Append-only `grievance_events`, `sos_events`, `posh_acknowledgements`.
 */

import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import * as z from 'zod/mini';
import { STRICT_UUID_REGEX, withTenantTx, type QueryablePool } from './db';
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
import { containsObviousRawPii } from './waveBApi';
import { setMethodAllowHeader } from './v4MethodAllowHeader';

const TRUST_PREFIX = '/api/v1/trust/';
const MAX_BODY_BYTES = 64 * 1024;
export const TRUST_CONTROL_CHARS_REGEX = /[\u0000-\u001F\u007F-\u009F]/;
const INVISIBLE_FORMAT_REGEX = /[\p{Cf}\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/gu;
const DECIMAL_ZERO_BASES = [
  0x0030, 0x0660, 0x06f0, 0x07c0, 0x0966, 0x09e6, 0x0a66, 0x0ae6, 0x0b66, 0x0be6,
  0x0c66, 0x0ce6, 0x0d66, 0x0de6, 0x0e50, 0x0ed0, 0x0f20, 0x1040, 0x17e0, 0x1810, 0xff10,
] as const;
const EMAIL_REGEX = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const EXACT_GPS_REGEX = /(?:^|[^\d.])-?\d{1,3}\.\d{3,}\s*[,/]\s*-?\d{1,3}\.\d{3,}(?=$|[^\d.])/;
const IDEMPOTENCY_KEY_REGEX = /^[A-Za-z0-9._:-]{1,128}$/;
export const MASKED_INCIDENT_REF_REGEX = /^[A-Z]{2,4}-[0-9A-F]{4,8}$/;
export const SHA256_LOWER_HEX_REGEX = /^[0-9a-f]{64}$/;
export const WAVE_D_DB_ROLE_CACHE_TTL_MS = 60_000;

export type GrievanceCategory = 'PAY_DELAY' | 'SAFETY' | 'MISCONDUCT' | 'SHIFT_DISPUTE' | 'OTHER';
export type GrievanceSeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
export type GrievanceStatus = 'OPEN' | 'TRIAGED' | 'RESOLVED' | 'CLOSED';
export type IncidentCategory = 'INJURY' | 'PROPERTY' | 'HARASSMENT' | 'NO_SHOW_SAFETY' | 'OTHER';
export type IncidentStatus = 'OPEN' | 'UNDER_REVIEW' | 'CLOSED';
export type SosStatus = 'TRIGGERED' | 'BROADCAST';
export type TrustLocale = 'en' | 'te' | 'hi';

export interface WaveDApiContext {
  pool: QueryablePool | null;
  productApiCtx: ProductApiContext;
  txRole?: 'app_runtime';
}

interface WaveDPrincipal {
  userId: string;
  tenantId: string;
  role: ProductRole;
}

const verifiedRoleCache = new WeakMap<
  QueryablePool,
  { isSafe: boolean; checkedAtMs: number }
>();

export function clearWaveDRestrictedDbRoleCacheForPool(pool: QueryablePool): void {
  verifiedRoleCache.delete(pool);
}

const SLA_HOURS_BY_SEVERITY: Readonly<Record<GrievanceSeverity, number>> = {
  CRITICAL: 4,
  HIGH: 24,
  MEDIUM: 72,
  LOW: 168,
};

export function computeGrievanceSlaDueAt(severity: GrievanceSeverity, fromMs = Date.now()): string {
  return new Date(fromMs + SLA_HOURS_BY_SEVERITY[severity] * 3_600_000).toISOString();
}

export function normalizeTrustSafetyText(raw: string): string {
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
  return out.replace(/[\u2010-\u2015\u2212]/g, '-');
}

export function containsTrustPiiOrExactGps(raw: string, checkGps = false): boolean {
  const normalized = normalizeTrustSafetyText(raw);
  for (const candidate of [raw, normalized]) {
    if (containsObviousRawPii(candidate)) return true;
    if (EMAIL_REGEX.test(candidate)) return true;
    if (checkGps && EXACT_GPS_REGEX.test(candidate)) return true;
  }
  return false;
}

const uuidSchema = z.string().check(z.refine((v) => STRICT_UUID_REGEX.test(v)));
const boundedText300 = z.string().check(
  z.minLength(1),
  z.maxLength(300),
  z.refine((v) => v.trim().length > 0 && !TRUST_CONTROL_CHARS_REGEX.test(v))
);
const optionalNote300 = z.optional(
  z.nullable(
    z.string().check(
      z.maxLength(300),
      z.refine((v) => !TRUST_CONTROL_CHARS_REGEX.test(v))
    )
  )
);

const grievanceCreateSchema = z.strictObject({
  category: z.enum(['PAY_DELAY', 'SAFETY', 'MISCONDUCT', 'SHIFT_DISPUTE', 'OTHER']),
  severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']),
  summary: boundedText300,
});

const grievancePatchSchema = z.strictObject({
  rowVersion: z.number().check(z.int(), z.minimum(1), z.maximum(1_000_000)),
  status: z.optional(z.enum(['OPEN', 'TRIAGED', 'RESOLVED', 'CLOSED'])),
  severity: z.optional(z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'])),
  note: optionalNote300,
});

const incidentCreateSchema = z.strictObject({
  bookingId: z.optional(z.nullable(uuidSchema)),
  refMasked: z.string().check(z.refine((v) => MASKED_INCIDENT_REF_REGEX.test(v))),
  category: z.enum(['INJURY', 'PROPERTY', 'HARASSMENT', 'NO_SHOW_SAFETY', 'OTHER']),
  summary: boundedText300,
  idempotencyKey: z.string().check(z.refine((v) => IDEMPOTENCY_KEY_REGEX.test(v))),
});

const sosCreateSchema = z.strictObject({
  bookingId: z.optional(z.nullable(uuidSchema)),
  coarseZone: z.string().check(
    z.minLength(1),
    z.maxLength(64),
    z.refine((v) => v.trim().length > 0 && !TRUST_CONTROL_CHARS_REGEX.test(v))
  ),
  idempotencyKey: z.string().check(z.refine((v) => IDEMPOTENCY_KEY_REGEX.test(v))),
});

const poshAckCreateSchema = z.strictObject({
  policyVersion: z.string().check(
    z.minLength(1),
    z.maxLength(64),
    z.refine((v) => /^[A-Za-z0-9._-]{1,64}$/.test(v))
  ),
  ackSha256: z.string().check(z.refine((v) => SHA256_LOWER_HEX_REGEX.test(v))),
  locale: z.enum(['en', 'te', 'hi']),
});

const GRIEVANCE_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'created_at', pgType: 'timestamptz', defaultDir: 'desc' },
  slaDueAt: { sqlExpr: 'sla_due_at', pgType: 'timestamptz', defaultDir: 'asc' },
  severity: { sqlExpr: 'severity', pgType: 'text', defaultDir: 'asc' },
  status: { sqlExpr: 'status', pgType: 'text', defaultDir: 'asc' },
};

const INCIDENT_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'i.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
  status: { sqlExpr: 'i.status', pgType: 'text', defaultDir: 'asc' },
  category: { sqlExpr: 'i.category', pgType: 'text', defaultDir: 'asc' },
};

const SOS_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'created_at', pgType: 'timestamptz', defaultDir: 'desc' },
  status: { sqlExpr: 'status', pgType: 'text', defaultDir: 'asc' },
};

const POSH_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'created_at', pgType: 'timestamptz', defaultDir: 'desc' },
  policyVersion: { sqlExpr: 'policy_version', pgType: 'text', defaultDir: 'asc' },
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

/**
 * PACK-W94: cookie-auth parity with waveKApi.ts (PACK-W81).
 * Delegates to `authenticateProductRequest`: HttpOnly `__Host-ao_session` cookie sessions
 * (strict same-Origin + session-bound CSRF on state-changing methods) plus Bearer fallback.
 * Fail-closed: writes 403 (ORIGIN_FORBIDDEN / CSRF_INVALID) or 401 and returns null.
 */
async function resolveProductPrincipal(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: WaveDApiContext
): Promise<WaveDPrincipal | null> {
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
  if (cached && cached.isSafe && nowMs - cached.checkedAtMs < WAVE_D_DB_ROLE_CACHE_TTL_MS) {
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
          console.warn(`[wave-d-api] ensureRestrictedDbRole rollback failed code=${safeCode}`);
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
  ctx: WaveDApiContext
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
  if (pgCode === '23505') {
    return { status: 409, code: 'CONFLICT', error: 'Record already exists' };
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

function parseIsoTimestamp(val: unknown): string {
  if (val instanceof Date) return val.toISOString();
  return String(val ?? '');
}

function safeDecodeUuid(raw: string): string | null {
  try {
    const decoded = decodeURIComponent(raw);
    return STRICT_UUID_REGEX.test(decoded) ? decoded.toLowerCase() : null;
  } catch {
    return null;
  }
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

function mapGrievanceRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    workerUserId: String(row.worker_user_id),
    category: String(row.category) as GrievanceCategory,
    severity: String(row.severity) as GrievanceSeverity,
    status: String(row.status) as GrievanceStatus,
    summary: String(row.summary),
    slaDueAt: parseIsoTimestamp(row.sla_due_at),
    rowVersion: Number(row.row_version),
    createdAt: parseIsoTimestamp(row.created_at),
    updatedAt: parseIsoTimestamp(row.updated_at),
  };
}

function mapIncidentRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    bookingId: row.booking_id == null ? null : String(row.booking_id),
    reporterUserId: String(row.reporter_user_id),
    refMasked: String(row.ref_masked),
    category: String(row.category) as IncidentCategory,
    status: String(row.status) as IncidentStatus,
    summary: String(row.summary),
    idempotencyKey: String(row.idempotency_key),
    createdAt: parseIsoTimestamp(row.created_at),
    updatedAt: parseIsoTimestamp(row.updated_at),
  };
}

function mapSosRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    workerUserId: String(row.worker_user_id),
    bookingId: row.booking_id == null ? null : String(row.booking_id),
    coarseZone: String(row.coarse_zone),
    status: String(row.status) as SosStatus,
    idempotencyKey: String(row.idempotency_key),
    createdAt: parseIsoTimestamp(row.created_at),
  };
}

function mapPoshAckRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    workerUserId: String(row.worker_user_id),
    policyVersion: String(row.policy_version),
    ackSha256: String(row.ack_sha256),
    locale: String(row.locale) as TrustLocale,
    createdAt: parseIsoTimestamp(row.created_at),
  };
}

function derivePayoutReadinessStatus(bookingStatus: string): string {
  switch (bookingStatus) {
    case 'CLOSED':
      return 'ELIGIBLE_FOR_BATCH';
    case 'RECONCILING':
      return 'PENDING_RECONCILIATION';
    case 'IN_PROGRESS':
      return 'SHIFT_ACTIVE';
    case 'CANCELLED':
      return 'NOT_APPLICABLE';
    default:
      return 'NOT_STARTED';
  }
}

type WaveDQueryClient = { query: QueryablePool['query'] };

async function verifyWaveDBookingAccess(
  client: WaveDQueryClient,
  principal: WaveDPrincipal,
  bookingId: string
): Promise<'ok' | 'not_found' | 'forbidden'> {
  const bRes = await client.query(
    `SELECT id, buyer_user_id, property_id
     FROM atithi_product_v1.bookings
     WHERE tenant_id = $1 AND id = $2
     LIMIT 1`,
    [principal.tenantId, bookingId]
  );
  if (bRes.rows.length === 0) {
    return 'not_found';
  }
  if (principal.role === 'ADMIN') {
    return 'ok';
  }
  const booking = bRes.rows[0] as { buyer_user_id?: unknown; property_id?: unknown };
  if (principal.role === 'BUYER') {
    if (String(booking.buyer_user_id ?? '').toLowerCase() === principal.userId.toLowerCase()) {
      return 'ok';
    }
    const uq = await client.query(
      `SELECT property_id, active FROM atithi_product_v1.users WHERE tenant_id = $1 AND id = $2 LIMIT 1`,
      [principal.tenantId, principal.userId]
    );
    const uRow = uq.rows[0] as { property_id?: unknown; active?: unknown } | undefined;
    if (
      uRow &&
      uRow.active !== false &&
      uRow.property_id &&
      String(booking.property_id ?? '').toLowerCase() === String(uRow.property_id).toLowerCase()
    ) {
      return 'ok';
    }
    return 'forbidden';
  }
  if (principal.role === 'WORKER') {
    const q = await client.query(
      `SELECT 1
       FROM atithi_product_v1.worker_shift_assignments
       WHERE tenant_id = $1
         AND booking_id = $2
         AND worker_user_id = $3
         AND status IN ('ACTIVE', 'CONFIRMED')
       UNION ALL
       SELECT 1
       FROM atithi_product_v1.assignments a
       JOIN atithi_product_v1.workers w
         ON w.tenant_id = a.tenant_id AND w.id = a.worker_id
       WHERE a.tenant_id = $1
         AND a.booking_id = $2
         AND w.user_id = $3
         AND a.status = 'ACCEPTED'
       LIMIT 1`,
      [principal.tenantId, bookingId, principal.userId]
    );
    return q.rows.length > 0 ? 'ok' : 'forbidden';
  }
  if (principal.role === 'AGENCY') {
    const q = await client.query(
      `SELECT 1
       FROM atithi_product_v1.worker_shift_assignments
       WHERE tenant_id = $1
         AND booking_id = $2
         AND agency_user_id = $3
         AND status IN ('ACTIVE', 'CONFIRMED')
       UNION ALL
       SELECT 1
       FROM atithi_product_v1.assignments a
       JOIN atithi_product_v1.workers w
         ON w.tenant_id = a.tenant_id AND w.id = a.worker_id
       WHERE a.tenant_id = $1
         AND a.booking_id = $2
         AND w.agency_id = $3
         AND a.status = 'ACCEPTED'
       LIMIT 1`,
      [principal.tenantId, bookingId, principal.userId]
    );
    return q.rows.length > 0 ? 'ok' : 'forbidden';
  }
  return 'forbidden';
}

export async function handleWaveDRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: WaveDApiContext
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
  if (!pathname.startsWith(TRUST_PREFIX)) {
    return false;
  }

  const principal = await resolveProductPrincipal(req, res, ctx);
  if (!principal) {
    // Response (401 or 403 CSRF/Origin) already written by resolveProductPrincipal.
    return true;
  }

  const subPath = pathname.slice(TRUST_PREFIX.length);
  const segments = subPath.split('/').filter(Boolean);
  const resource = segments[0];
  const seg1 = segments[1];

  const txCtx = {
    tenantId: principal.tenantId,
    ...(ctx.txRole ? { role: ctx.txRole } : {}),
  };

  try {
    // -----------------------------------------------------------------------
    // 1. GET /api/v1/trust/passport (WORKER ONLY — own summary, NO balances)
    // -----------------------------------------------------------------------
    if (resource === 'passport' && seg1 === undefined) {
      if (method !== 'GET') {
        setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
        return true;
      }
      if (principal.role !== 'WORKER') {
        sendErr(res, 403, 'FORBIDDEN', 'Worker shift passport is restricted to worker accounts');
        return true;
      }
      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const summary = await withTenantTx(pool, txCtx, async (client) => {
        const assignQ = await client.query(
          `SELECT
             COUNT(*) FILTER (WHERE status IN ('ACTIVE', 'CONFIRMED'))::int AS active_assignments,
             COUNT(*) FILTER (WHERE status = 'RELEASED')::int AS released_assignments,
             COUNT(*) FILTER (WHERE status IN ('ACTIVE', 'CONFIRMED', 'RELEASED'))::int AS total_assignments
           FROM atithi_product_v1.worker_shift_assignments
           WHERE worker_user_id = $1`,
          [principal.userId]
        );
        const completedQ = await client.query(
          `SELECT COUNT(DISTINCT a.booking_id)::int AS completed_shifts
           FROM atithi_product_v1.worker_shift_assignments a
           JOIN atithi_product_v1.bookings b
             ON b.tenant_id = a.tenant_id AND b.id = a.booking_id
           WHERE a.worker_user_id = $1
             AND b.status = 'CLOSED'`,
          [principal.userId]
        );
        const grievanceQ = await client.query(
          `SELECT COUNT(*) FILTER (WHERE status IN ('OPEN', 'TRIAGED'))::int AS open_grievances
           FROM atithi_product_v1.worker_grievances
           WHERE worker_user_id = $1`,
          [principal.userId]
        );
        const poshQ = await client.query(
          `SELECT policy_version, created_at
           FROM atithi_product_v1.posh_acknowledgements
           WHERE worker_user_id = $1
           ORDER BY created_at DESC, id DESC
           LIMIT 1`,
          [principal.userId]
        );
        const poshRow = poshQ.rows[0];
        return {
          source: 'PG16_LIVE' as const,
          workerUserId: principal.userId,
          zeroWorkerFee: true as const,
          activeAssignments: Number(assignQ.rows[0]?.active_assignments ?? 0),
          completedShifts: Number(completedQ.rows[0]?.completed_shifts ?? 0),
          openGrievances: Number(grievanceQ.rows[0]?.open_grievances ?? 0),
          poshAcknowledged: Boolean(poshRow),
          latestPoshPolicyVersion: poshRow ? String(poshRow.policy_version) : null,
          latestPoshAckAt: poshRow ? parseIsoTimestamp(poshRow.created_at) : null,
        };
      });

      sendOk(res, 200, summary);
      return true;
    }

    // -----------------------------------------------------------------------
    // 2. GET /api/v1/trust/payout-status (read-only status strings, NO wallet)
    // -----------------------------------------------------------------------
    if (resource === 'payout-status' && seg1 === undefined) {
      if (method !== 'GET') {
        setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
        return true;
      }
      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const data = await withTenantTx(pool, txCtx, async (client) => {
        let bookingRows: Record<string, unknown>[];
        if (principal.role === 'WORKER') {
          const q = await client.query(
            `SELECT DISTINCT b.id, b.status AS booking_status, b.created_at
             FROM atithi_product_v1.bookings b
             JOIN atithi_product_v1.worker_shift_assignments a
               ON a.tenant_id = b.tenant_id AND a.booking_id = b.id
             WHERE a.worker_user_id = $1
             ORDER BY b.created_at DESC, b.id DESC
             LIMIT 50`,
            [principal.userId]
          );
          bookingRows = q.rows;
        } else if (principal.role === 'AGENCY') {
          const q = await client.query(
            `SELECT DISTINCT b.id, b.status AS booking_status, b.created_at
             FROM atithi_product_v1.bookings b
             JOIN atithi_product_v1.shift_quotes q
               ON q.tenant_id = b.tenant_id AND q.booking_id = b.id
             WHERE q.agency_user_id = $1
             ORDER BY b.created_at DESC, b.id DESC
             LIMIT 50`,
            [principal.userId]
          );
          bookingRows = q.rows;
        } else if (principal.role === 'BUYER') {
          const uq = await client.query(
            `SELECT property_id FROM atithi_product_v1.users WHERE id = $1 LIMIT 1`,
            [principal.userId]
          );
          const buyerPropertyId = uq.rows[0]?.property_id ? String(uq.rows[0].property_id) : null;
          const q = await client.query(
            `SELECT id, status AS booking_status, created_at
             FROM atithi_product_v1.bookings
             WHERE buyer_user_id = $1 OR ($2::uuid IS NOT NULL AND property_id = $2::uuid)
             ORDER BY created_at DESC, id DESC
             LIMIT 50`,
            [principal.userId, buyerPropertyId]
          );
          bookingRows = q.rows;
        } else {
          const q = await client.query(
            `SELECT id, status AS booking_status, created_at
             FROM atithi_product_v1.bookings
             ORDER BY created_at DESC, id DESC
             LIMIT 50`
          );
          bookingRows = q.rows;
        }

        let outboxStatuses: Array<{
          id: string;
          status: string;
          channel: string;
          createdAt: string;
          settledAt: string | null;
        }> = [];
        if (principal.role === 'ADMIN') {
          const oq = await client.query(
            `SELECT id, status, channel, created_at, settled_at
             FROM atithi_v14.payout_outbox
             ORDER BY created_at DESC, id DESC
             LIMIT 50`
          );
          outboxStatuses = oq.rows.map((r) => ({
            id: String(r.id),
            status: String(r.status),
            channel: String(r.channel),
            createdAt: parseIsoTimestamp(r.created_at),
            settledAt: r.settled_at == null ? null : parseIsoTimestamp(r.settled_at),
          }));
        }

        return {
          source: 'PG16_LIVE' as const,
          mode: 'STATUS_MIRROR_NO_WALLET' as const,
          bookingStatuses: bookingRows.map((r) => ({
            bookingId: String(r.id),
            bookingStatus: String(r.booking_status),
            payoutReadinessStatus: derivePayoutReadinessStatus(String(r.booking_status)),
            createdAt: parseIsoTimestamp(r.created_at),
          })),
          outboxStatuses,
        };
      });

      sendOk(res, 200, data);
      return true;
    }

    // -----------------------------------------------------------------------
    // 3. GET / POST / PATCH /api/v1/trust/grievances
    // -----------------------------------------------------------------------
    if (resource === 'grievances' && seg1 === undefined) {
      if (principal.role !== 'WORKER' && principal.role !== 'ADMIN') {
        sendErr(res, 403, 'FORBIDDEN', 'Grievances are restricted to workers and admins');
        return true;
      }

      if (method === 'GET') {
        const keyset = parseKeysetParams(
          parsedUrl.searchParams,
          GRIEVANCE_SORT_ALLOWLIST,
          'createdAt'
        );
        if (!keyset.ok) {
          sendErr(res, 400, keyset.code, keyset.error);
          return true;
        }
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const rows = await runKeysetQuery(keyset.params.cursor !== null, () =>
          withTenantTx(pool, txCtx, async (client) => {
            const params: unknown[] = [];
            let scopeSql = 'TRUE';
            if (principal.role === 'WORKER') {
              params.push(principal.userId);
              scopeSql = `worker_user_id = $${params.length}`;
            }
            const ks = buildKeysetClause(keyset.params, 'id', params.length + 1);
            params.push(...ks.values, keyset.params.limit + 1);
            const q = await client.query(
              `SELECT id, tenant_id, worker_user_id, category, severity, status, summary,
                      sla_due_at, sla_due_at::text AS sla_due_at_cursor,
                      row_version, created_at, created_at::text AS created_at_cursor, updated_at
               FROM atithi_product_v1.worker_grievances
               WHERE ${scopeSql}
                 AND ${ks.predicateSql}
               ${ks.orderBySql}
               LIMIT $${params.length}`,
              params
            );
            return q.rows;
          })
        );

        const hasMore = rows.length > keyset.params.limit;
        const page = hasMore ? rows.slice(0, keyset.params.limit) : rows;
        const nextCursor = hasMore
          ? encodeKeysetCursor(
              keyset.params.sortKey,
              cursorValueForRow(keyset.params.sortKey, page[page.length - 1], {
                createdAt: 'created_at_cursor',
                slaDueAt: 'sla_due_at_cursor',
                severity: 'severity',
                status: 'status',
              }),
              String(page[page.length - 1].id)
            )
          : null;
        sendOk(res, 200, { items: page.map(mapGrievanceRow), nextCursor });
        return true;
      }

      if (method === 'POST') {
        if (principal.role !== 'WORKER') {
          sendErr(res, 403, 'FORBIDDEN', 'Only workers can submit grievances');
          return true;
        }
        const bodyRes = await readJsonBody(req);
        if (!bodyRes.ok) {
          sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
          return true;
        }
        const parsed = grievanceCreateSchema.safeParse(bodyRes.value);
        if (!parsed.success) {
          sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid grievance payload');
          return true;
        }
        const input = parsed.data;
        const cleanSummary = input.summary.trim();
        if (containsTrustPiiOrExactGps(cleanSummary)) {
          sendErr(res, 400, 'NOTES_CONTAIN_PII', 'Grievance summary must not contain raw PII identifiers');
          return true;
        }
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;
        const slaDueAt = computeGrievanceSlaDueAt(input.severity);

        const row = await withTenantTx(pool, txCtx, async (client) => {
          const id = crypto.randomUUID();
          const ins = await client.query(
            `INSERT INTO atithi_product_v1.worker_grievances
               (id, tenant_id, worker_user_id, category, severity, status, summary, sla_due_at, row_version)
             VALUES ($1, $2, $3, $4, $5, 'OPEN', $6, $7, 1)
             RETURNING id, tenant_id, worker_user_id, category, severity, status, summary, sla_due_at, row_version, created_at, updated_at`,
            [id, principal.tenantId, principal.userId, input.category, input.severity, cleanSummary, slaDueAt]
          );
          await client.query(
            `INSERT INTO atithi_product_v1.grievance_events
               (id, tenant_id, grievance_id, actor_user_id, event_type, note)
             VALUES ($1, $2, $3, $4, 'GRIEVANCE_CREATED', $5)`,
            [crypto.randomUUID(), principal.tenantId, id, principal.userId, `Severity ${input.severity}`]
          );
          return ins.rows[0];
        });

        sendOk(res, 201, mapGrievanceRow(row));
        return true;
      }

      setMethodAllowHeader(res, ['GET', 'POST']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }

    if (resource === 'grievances' && seg1 !== undefined && segments.length === 2) {
      if (method !== 'PATCH') {
        setMethodAllowHeader(res, ['PATCH']); // RFC 9110 15.5.6
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
        return true;
      }
      if (principal.role !== 'WORKER' && principal.role !== 'ADMIN') {
        sendErr(res, 403, 'FORBIDDEN', 'Not permitted to update grievances');
        return true;
      }
      const grievanceId = safeDecodeUuid(seg1);
      if (!grievanceId) {
        sendErr(res, 400, 'INVALID_ID', 'Invalid grievance identifier');
        return true;
      }
      const bodyRes = await readJsonBody(req);
      if (!bodyRes.ok) {
        sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
        return true;
      }
      const parsed = grievancePatchSchema.safeParse(bodyRes.value);
      if (!parsed.success) {
        sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid grievance update payload');
        return true;
      }
      const input = parsed.data;
      const cleanNote = input.note === undefined || input.note === null ? null : input.note.trim() || null;
      if (cleanNote !== null && containsTrustPiiOrExactGps(cleanNote)) {
        sendErr(res, 400, 'NOTES_CONTAIN_PII', 'Grievance note must not contain raw PII identifiers');
        return true;
      }
      // Only ADMIN may triage, resolve, or close grievances
      if (principal.role !== 'ADMIN' && input.status !== undefined && input.status !== 'OPEN') {
        sendErr(res, 403, 'FORBIDDEN', 'Only admins can triage, resolve, or close grievances');
        return true;
      }
      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const txResult = await withTenantTx(pool, txCtx, async (client) => {
        const cur = await client.query(
          `SELECT id, worker_user_id, severity, status, sla_due_at, row_version
           FROM atithi_product_v1.worker_grievances
           WHERE id = $1
           FOR UPDATE`,
          [grievanceId]
        );
        if (cur.rows.length === 0) return { kind: 'not_found' as const };
        const existing = cur.rows[0];
        if (
          principal.role === 'WORKER' &&
          String(existing.worker_user_id).toLowerCase() !== principal.userId.toLowerCase()
        ) {
          return { kind: 'not_found' as const };
        }
        if (Number(existing.row_version) !== input.rowVersion) {
          return { kind: 'version_conflict' as const };
        }
        const currentStatus = String(existing.status) as GrievanceStatus;
        // P1-2: Workers cannot reopen or mutate RESOLVED / CLOSED grievances
        if (
          principal.role !== 'ADMIN' &&
          (currentStatus === 'RESOLVED' || currentStatus === 'CLOSED')
        ) {
          return { kind: 'invalid_transition' as const };
        }
        const nextStatus = input.status ?? currentStatus;
        const nextSeverity =
          principal.role === 'ADMIN'
            ? (input.severity ?? (String(existing.severity) as GrievanceSeverity))
            : (String(existing.severity) as GrievanceSeverity);
        const nextSlaDueAt =
          principal.role === 'ADMIN' && input.severity && input.severity !== String(existing.severity)
            ? computeGrievanceSlaDueAt(nextSeverity)
            : parseIsoTimestamp(existing.sla_due_at);

        const upd = await client.query(
          `UPDATE atithi_product_v1.worker_grievances
           SET status = $3,
               severity = $4,
               sla_due_at = $5,
               row_version = row_version + 1,
               updated_at = now()
           WHERE id = $1 AND row_version = $2
           RETURNING id, tenant_id, worker_user_id, category, severity, status, summary, sla_due_at, row_version, created_at, updated_at`,
          [grievanceId, input.rowVersion, nextStatus, nextSeverity, nextSlaDueAt]
        );
        if (upd.rows.length === 0) {
          return { kind: 'version_conflict' as const };
        }
        const eventType =
          nextStatus !== currentStatus ? `STATUS_${nextStatus}` : 'NOTE_ADDED';
        await client.query(
          `INSERT INTO atithi_product_v1.grievance_events
             (id, tenant_id, grievance_id, actor_user_id, event_type, note)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [crypto.randomUUID(), principal.tenantId, grievanceId, principal.userId, eventType, cleanNote]
        );
        return { kind: 'ok' as const, row: upd.rows[0] };
      });

      if (txResult.kind === 'not_found') {
        sendErr(res, 404, 'NOT_FOUND', 'Grievance not found');
        return true;
      }
      if (txResult.kind === 'invalid_transition') {
        sendErr(res, 409, 'INVALID_TRANSITION', 'Resolved or closed grievances cannot be reopened or modified by workers');
        return true;
      }
      if (txResult.kind === 'version_conflict') {
        sendErr(res, 409, 'VERSION_CONFLICT', 'Grievance was modified concurrently; refresh and retry');
        return true;
      }
      sendOk(res, 200, mapGrievanceRow(txResult.row));
      return true;
    }

    // -----------------------------------------------------------------------
    // 4. GET / POST /api/v1/trust/incidents (idempotent, agency-scoped)
    // -----------------------------------------------------------------------
    if (resource === 'incidents' && seg1 === undefined) {
      if (method === 'GET') {
        const keyset = parseKeysetParams(
          parsedUrl.searchParams,
          INCIDENT_SORT_ALLOWLIST,
          'createdAt'
        );
        if (!keyset.ok) {
          sendErr(res, 400, keyset.code, keyset.error);
          return true;
        }
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const rows = await runKeysetQuery(keyset.params.cursor !== null, () =>
          withTenantTx(pool, txCtx, async (client) => {
            const params: unknown[] = [];
            let scopeSql = 'TRUE';
            if (principal.role === 'WORKER') {
              params.push(principal.userId);
              scopeSql = `i.reporter_user_id = $${params.length}`;
            } else if (principal.role === 'AGENCY') {
              params.push(principal.userId);
              scopeSql = `i.booking_id IS NOT NULL AND (
                EXISTS (
                  SELECT 1
                  FROM atithi_product_v1.worker_shift_assignments a
                  WHERE a.tenant_id = i.tenant_id
                    AND a.booking_id = i.booking_id
                    AND a.agency_user_id = $${params.length}
                    AND a.worker_user_id = i.reporter_user_id
                    AND a.status IN ('ACTIVE', 'CONFIRMED')
                ) OR EXISTS (
                  SELECT 1
                  FROM atithi_product_v1.assignments a
                  JOIN atithi_product_v1.workers w
                    ON w.tenant_id = a.tenant_id AND w.id = a.worker_id
                  WHERE a.tenant_id = i.tenant_id
                    AND a.booking_id = i.booking_id
                    AND w.agency_id = $${params.length}
                    AND w.user_id = i.reporter_user_id
                    AND a.status = 'ACCEPTED'
                )
              )`;
            } else if (principal.role === 'BUYER') {
              const uq = await client.query(
                `SELECT property_id FROM atithi_product_v1.users WHERE id = $1 LIMIT 1`,
                [principal.userId]
              );
              const buyerPropertyId = uq.rows[0]?.property_id ? String(uq.rows[0].property_id) : null;
              params.push(principal.userId, buyerPropertyId);
              scopeSql = `(i.reporter_user_id = $${params.length - 1} OR (i.booking_id IS NOT NULL AND EXISTS (
                SELECT 1
                FROM atithi_product_v1.bookings b
                WHERE b.tenant_id = i.tenant_id
                  AND b.id = i.booking_id
                  AND (b.buyer_user_id = $${params.length - 1} OR ($${params.length}::uuid IS NOT NULL AND b.property_id = $${params.length}::uuid))
              )))`;
            }
            const ks = buildKeysetClause(keyset.params, 'i.id', params.length + 1);
            params.push(...ks.values, keyset.params.limit + 1);
            const q = await client.query(
              `SELECT i.id, i.tenant_id, i.booking_id, i.reporter_user_id, i.ref_masked,
                      i.category, i.status, i.summary, i.idempotency_key,
                      i.created_at, i.created_at::text AS created_at_cursor, i.updated_at
               FROM atithi_product_v1.incident_reports i
               WHERE ${scopeSql}
                 AND ${ks.predicateSql}
               ${ks.orderBySql}
               LIMIT $${params.length}`,
              params
            );
            return q.rows;
          })
        );

        const hasMore = rows.length > keyset.params.limit;
        const page = hasMore ? rows.slice(0, keyset.params.limit) : rows;
        const nextCursor = hasMore
          ? encodeKeysetCursor(
              keyset.params.sortKey,
              cursorValueForRow(keyset.params.sortKey, page[page.length - 1], {
                createdAt: 'created_at_cursor',
                status: 'status',
                category: 'category',
              }),
              String(page[page.length - 1].id)
            )
          : null;
        sendOk(res, 200, { items: page.map(mapIncidentRow), nextCursor });
        return true;
      }

      if (method === 'POST') {
        const bodyRes = await readJsonBody(req);
        if (!bodyRes.ok) {
          sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
          return true;
        }
        const rawRef = bodyRes.value.refMasked;
        if (typeof rawRef !== 'string' || !MASKED_INCIDENT_REF_REGEX.test(rawRef)) {
          sendErr(res, 400, 'INVALID_MASKED_REF', 'Incident reference must match masked format (e.g. INC-1A2B3C)');
          return true;
        }
        const parsed = incidentCreateSchema.safeParse(bodyRes.value);
        if (!parsed.success) {
          sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid incident report payload');
          return true;
        }
        const input = parsed.data;
        const cleanSummary = input.summary.trim();
        if (containsTrustPiiOrExactGps(cleanSummary, true)) {
          sendErr(res, 400, 'NOTES_CONTAIN_PII', 'Incident summary must not contain raw PII or exact GPS coordinates');
          return true;
        }
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const txResult = await withTenantTx(pool, txCtx, async (client) => {
          const bookingId = input.bookingId ? input.bookingId.toLowerCase() : null;
          const existingPre = await client.query(
            `SELECT id, tenant_id, booking_id, reporter_user_id, ref_masked, category, status, summary, idempotency_key, created_at, updated_at
             FROM atithi_product_v1.incident_reports
             WHERE tenant_id = $1
               AND idempotency_key = $2
             LIMIT 1`,
            [principal.tenantId, input.idempotencyKey]
          );
          if (existingPre.rows.length > 0) {
            const row = existingPre.rows[0] as Record<string, unknown>;
            if (String(row.reporter_user_id).toLowerCase() !== principal.userId.toLowerCase()) {
              return { kind: 'conflict' as const };
            }
            if (bookingId) {
              const access = await verifyWaveDBookingAccess(client, principal, bookingId);
              if (access === 'not_found') return { kind: 'booking_not_found' as const };
              if (access === 'forbidden') return { kind: 'booking_forbidden' as const };
            }
            return { kind: 'replayed' as const, row };
          }
          if (bookingId) {
            const access = await verifyWaveDBookingAccess(client, principal, bookingId);
            if (access === 'not_found') return { kind: 'booking_not_found' as const };
            if (access === 'forbidden') return { kind: 'booking_forbidden' as const };
          }
          const ins = await client.query(
            `INSERT INTO atithi_product_v1.incident_reports
               (id, tenant_id, booking_id, reporter_user_id, ref_masked, category, status, summary, idempotency_key)
             VALUES ($1, $2, $3, $4, $5, $6, 'OPEN', $7, $8)
             ON CONFLICT (tenant_id, idempotency_key) DO NOTHING
             RETURNING id, tenant_id, booking_id, reporter_user_id, ref_masked, category, status, summary, idempotency_key, created_at, updated_at`,
            [
              crypto.randomUUID(),
              principal.tenantId,
              bookingId,
              principal.userId,
              input.refMasked,
              input.category,
              cleanSummary,
              input.idempotencyKey,
            ]
          );
          if (ins.rows.length > 0) {
            return { kind: 'created' as const, row: ins.rows[0] };
          }
          // P1-1: Scope idempotency replay strictly to the caller (never return another user's row)
          const existing = await client.query(
            `SELECT id, tenant_id, booking_id, reporter_user_id, ref_masked, category, status, summary, idempotency_key, created_at, updated_at
             FROM atithi_product_v1.incident_reports
             WHERE idempotency_key = $1
               AND reporter_user_id = $2
             LIMIT 1`,
            [input.idempotencyKey, principal.userId]
          );
          if (existing.rows.length === 0) {
            return { kind: 'conflict' as const };
          }
          return { kind: 'replayed' as const, row: existing.rows[0] };
        });

        if (txResult.kind === 'conflict') {
          sendErr(res, 409, 'IDEMPOTENCY_CONFLICT', 'Idempotency key is already in use by another account');
          return true;
        }
        if (txResult.kind === 'booking_not_found') {
          sendErr(res, 404, 'BOOKING_NOT_FOUND', 'Referenced booking not found in tenant');
          return true;
        }
        if (txResult.kind === 'booking_forbidden') {
          sendErr(res, 403, 'FORBIDDEN', 'Not authorized to report an incident for this booking');
          return true;
        }
        const replayed = txResult.kind === 'replayed';
        sendOk(res, replayed ? 200 : 201, {
          ...mapIncidentRow(txResult.row),
          replayed,
        });
        return true;
      }

      setMethodAllowHeader(res, ['GET', 'POST']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }

    // -----------------------------------------------------------------------
    // 5. GET / POST /api/v1/trust/sos (worker-triggered, append-only, idempotent)
    // -----------------------------------------------------------------------
    if (resource === 'sos' && seg1 === undefined) {
      if (principal.role !== 'WORKER' && principal.role !== 'ADMIN') {
        sendErr(res, 403, 'FORBIDDEN', 'SOS events are restricted to workers and admins');
        return true;
      }

      if (method === 'GET') {
        const keyset = parseKeysetParams(parsedUrl.searchParams, SOS_SORT_ALLOWLIST, 'createdAt');
        if (!keyset.ok) {
          sendErr(res, 400, keyset.code, keyset.error);
          return true;
        }
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const rows = await runKeysetQuery(keyset.params.cursor !== null, () =>
          withTenantTx(pool, txCtx, async (client) => {
            const params: unknown[] = [];
            let scopeSql = 'TRUE';
            if (principal.role === 'WORKER') {
              params.push(principal.userId);
              scopeSql = `worker_user_id = $${params.length}`;
            }
            const ks = buildKeysetClause(keyset.params, 'id', params.length + 1);
            params.push(...ks.values, keyset.params.limit + 1);
            const q = await client.query(
              `SELECT id, tenant_id, worker_user_id, booking_id, coarse_zone, status, idempotency_key,
                      created_at, created_at::text AS created_at_cursor
               FROM atithi_product_v1.sos_events
               WHERE ${scopeSql}
                 AND ${ks.predicateSql}
               ${ks.orderBySql}
               LIMIT $${params.length}`,
              params
            );
            return q.rows;
          })
        );

        const hasMore = rows.length > keyset.params.limit;
        const page = hasMore ? rows.slice(0, keyset.params.limit) : rows;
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
        sendOk(res, 200, { items: page.map(mapSosRow), nextCursor });
        return true;
      }

      if (method === 'POST') {
        if (principal.role !== 'WORKER') {
          sendErr(res, 403, 'FORBIDDEN', 'Only workers can trigger SOS events');
          return true;
        }
        const bodyRes = await readJsonBody(req);
        if (!bodyRes.ok) {
          sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
          return true;
        }
        const parsed = sosCreateSchema.safeParse(bodyRes.value);
        if (!parsed.success) {
          sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid SOS event payload');
          return true;
        }
        const input = parsed.data;
        const cleanZone = input.coarseZone.trim();
        if (
          TRUST_CONTROL_CHARS_REGEX.test(normalizeTrustSafetyText(cleanZone)) ||
          containsTrustPiiOrExactGps(cleanZone, true)
        ) {
          sendErr(res, 400, 'INVALID_COARSE_ZONE', 'Coarse zone must not contain raw PII or exact GPS coordinates');
          return true;
        }
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const txResult = await withTenantTx(pool, txCtx, async (client) => {
          const bookingId = input.bookingId ? input.bookingId.toLowerCase() : null;
          const existingPre = await client.query(
            `SELECT id, tenant_id, worker_user_id, booking_id, coarse_zone, status, idempotency_key, created_at
             FROM atithi_product_v1.sos_events
             WHERE tenant_id = $1
               AND idempotency_key = $2
             LIMIT 1`,
            [principal.tenantId, input.idempotencyKey]
          );
          if (existingPre.rows.length > 0) {
            const row = existingPre.rows[0] as Record<string, unknown>;
            if (String(row.worker_user_id).toLowerCase() !== principal.userId.toLowerCase()) {
              return { kind: 'conflict' as const };
            }
            if (bookingId) {
              const access = await verifyWaveDBookingAccess(client, principal, bookingId);
              if (access === 'not_found') return { kind: 'booking_not_found' as const };
              if (access === 'forbidden') return { kind: 'booking_forbidden' as const };
            }
            return { kind: 'replayed' as const, row };
          }
          if (bookingId) {
            const access = await verifyWaveDBookingAccess(client, principal, bookingId);
            if (access === 'not_found') return { kind: 'booking_not_found' as const };
            if (access === 'forbidden') return { kind: 'booking_forbidden' as const };
          }
          const ins = await client.query(
            `INSERT INTO atithi_product_v1.sos_events
               (id, tenant_id, worker_user_id, booking_id, coarse_zone, status, idempotency_key)
             VALUES ($1, $2, $3, $4, $5, 'TRIGGERED', $6)
             ON CONFLICT (tenant_id, idempotency_key) DO NOTHING
             RETURNING id, tenant_id, worker_user_id, booking_id, coarse_zone, status, idempotency_key, created_at`,
            [crypto.randomUUID(), principal.tenantId, principal.userId, bookingId, cleanZone, input.idempotencyKey]
          );
          if (ins.rows.length > 0) {
            return { kind: 'created' as const, row: ins.rows[0] };
          }
          // P1-1: Scope idempotency replay strictly to the caller (never return another user's row)
          const existing = await client.query(
            `SELECT id, tenant_id, worker_user_id, booking_id, coarse_zone, status, idempotency_key, created_at
             FROM atithi_product_v1.sos_events
             WHERE idempotency_key = $1
               AND worker_user_id = $2
             LIMIT 1`,
            [input.idempotencyKey, principal.userId]
          );
          if (existing.rows.length === 0) {
            return { kind: 'conflict' as const };
          }
          return { kind: 'replayed' as const, row: existing.rows[0] };
        });

        if (txResult.kind === 'conflict') {
          sendErr(res, 409, 'IDEMPOTENCY_CONFLICT', 'Idempotency key is already in use by another account');
          return true;
        }
        if (txResult.kind === 'booking_not_found') {
          sendErr(res, 404, 'BOOKING_NOT_FOUND', 'Referenced booking not found in tenant');
          return true;
        }
        if (txResult.kind === 'booking_forbidden') {
          sendErr(res, 403, 'FORBIDDEN', 'Not authorized to trigger SOS for this booking');
          return true;
        }
        const replayed = txResult.kind === 'replayed';
        sendOk(res, replayed ? 200 : 201, {
          ...mapSosRow(txResult.row),
          replayed,
        });
        return true;
      }

      setMethodAllowHeader(res, ['GET', 'POST']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }

    // -----------------------------------------------------------------------
    // 6. GET / POST /api/v1/trust/posh-ack (append-only, hash only, principal-bound)
    // -----------------------------------------------------------------------
    if (resource === 'posh-ack' && seg1 === undefined) {
      if (principal.role !== 'WORKER' && principal.role !== 'ADMIN') {
        sendErr(res, 403, 'FORBIDDEN', 'PoSH acknowledgements are restricted to workers and admins');
        return true;
      }

      if (method === 'GET') {
        const keyset = parseKeysetParams(parsedUrl.searchParams, POSH_SORT_ALLOWLIST, 'createdAt');
        if (!keyset.ok) {
          sendErr(res, 400, keyset.code, keyset.error);
          return true;
        }
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const rows = await runKeysetQuery(keyset.params.cursor !== null, () =>
          withTenantTx(pool, txCtx, async (client) => {
            const params: unknown[] = [];
            let scopeSql = 'TRUE';
            if (principal.role === 'WORKER') {
              params.push(principal.userId);
              scopeSql = `worker_user_id = $${params.length}`;
            }
            const ks = buildKeysetClause(keyset.params, 'id', params.length + 1);
            params.push(...ks.values, keyset.params.limit + 1);
            const q = await client.query(
              `SELECT id, tenant_id, worker_user_id, policy_version, ack_sha256, locale,
                      created_at, created_at::text AS created_at_cursor
               FROM atithi_product_v1.posh_acknowledgements
               WHERE ${scopeSql}
                 AND ${ks.predicateSql}
               ${ks.orderBySql}
               LIMIT $${params.length}`,
              params
            );
            return q.rows;
          })
        );

        const hasMore = rows.length > keyset.params.limit;
        const page = hasMore ? rows.slice(0, keyset.params.limit) : rows;
        const nextCursor = hasMore
          ? encodeKeysetCursor(
              keyset.params.sortKey,
              cursorValueForRow(keyset.params.sortKey, page[page.length - 1], {
                createdAt: 'created_at_cursor',
                policyVersion: 'policy_version',
              }),
              String(page[page.length - 1].id)
            )
          : null;
        sendOk(res, 200, { items: page.map(mapPoshAckRow), nextCursor });
        return true;
      }

      if (method === 'POST') {
        if (principal.role !== 'WORKER') {
          sendErr(res, 403, 'FORBIDDEN', 'Only workers can submit PoSH acknowledgements');
          return true;
        }
        const bodyRes = await readJsonBody(req);
        if (!bodyRes.ok) {
          sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
          return true;
        }
        const parsed = poshAckCreateSchema.safeParse(bodyRes.value);
        if (!parsed.success) {
          sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid PoSH acknowledgement payload (expected 64-char lowercase SHA-256 hex)');
          return true;
        }
        const input = parsed.data;
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const row = await withTenantTx(pool, txCtx, async (client) => {
          const ins = await client.query(
            `INSERT INTO atithi_product_v1.posh_acknowledgements
               (id, tenant_id, worker_user_id, policy_version, ack_sha256, locale)
             VALUES ($1, $2, $3, $4, $5, $6)
             RETURNING id, tenant_id, worker_user_id, policy_version, ack_sha256, locale, created_at`,
            [crypto.randomUUID(), principal.tenantId, principal.userId, input.policyVersion, input.ackSha256, input.locale]
          );
          return ins.rows[0];
        });

        sendOk(res, 201, mapPoshAckRow(row));
        return true;
      }

      setMethodAllowHeader(res, ['GET', 'POST']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }

    sendErr(res, 404, 'NOT_FOUND', 'Trust endpoint not found');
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
