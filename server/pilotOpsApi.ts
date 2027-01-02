/**
 * AtithiOps V14.51.1 — Wave A Hardened Pilot #001 API Router (`/api/v1/pilot-ops/*`)
 *
 * Security & Integrity Guarantees (A51-03..A51-06, A51-09, A51-11, A51-14):
 *   - A51-03: Verifies connected DB role is restricted (`!rolsuper && !rolbypassrls`),
 *             cached per pool, failing closed with `503 DB_ROLE_UNSAFE`.
 *   - A51-04: Requires a verified durable **product session** resolved by `authenticateProductRequest`
 *             (PACK-W81 cookie-auth parity): HttpOnly `__Host-ao_session` cookie session with strict
 *             same-Origin + session-bound `X-CSRF-Token` on every mutation (-> 403 ORIGIN_FORBIDDEN /
 *             CSRF_INVALID) plus an optional `Authorization: Bearer <product-v1 token>` fallback.
 *             Bare engine tokens, and missing/expired/revoked sessions, are rejected `401 UNAUTHORIZED` /
 *             `401 TOKEN_REVOKED`.
 *   - A51-05: Workers access only their own KYC records; agencies/admins creating KYC
 *             verify `worker_user_id` exists in `atithi_product_v1.users` in the same tenant;
 *             agencies read only workers scoped to `workers.agency_id`.
 *   - A51-06: `owner_agency_id` ownership scoping on `agency_standby_pool`; safe `shift_ref`
 *             regex; explicit `shift_alerts` transition matrix returning `409 INVALID_TRANSITION`.
 *   - A51-09: Atomic batch `POST /api/v1/pilot-ops/dpdp-consents` (`{ items: [...] }`) in one
 *             transaction so multi-purpose consent updates succeed or roll back atomically.
 *   - A51-11: Dynamically recomputes effective KYC status (`EXPIRED` / `EXPIRING_SOON`) against
 *             `Asia/Kolkata` date on `GET` without needing `UPDATE` privileges.
 *   - A51-14: Rejects `worker_label_masked` > 48 chars, 10+ consecutive digits, PAN patterns, or `@`.
 */

import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import * as z from 'zod/mini';
import { STRICT_UUID_REGEX, withTenantTx, type QueryablePool } from './db';
import { setMethodAllowHeader } from './v4MethodAllowHeader';
import {
  authenticateProductRequest,
  type ProductApiContext,
  type ProductRole,
} from './productApi';

const PILOT_OPS_PREFIX = '/api/v1/pilot-ops/';
const MAX_BODY_BYTES = 256 * 1024;
const CONTROL_CHARS_REGEX = /[\u0000-\u001F\u007F]/;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const AADHAAR_LAST4_REGEX = /^[0-9]{4}$/;
const PAN_LAST4_REGEX = /^[0-9]{3}[A-Za-z]$/;
// A511-04: Strict positive allowlist for masked standby aliases (e.g. WKR-1042, STF-0089)
export const MASKED_STANDBY_ALIAS_REGEX = /^[A-Z]{2,4}-[0-9A-F]{4,6}$/;
export const DB_ROLE_CACHE_TTL_MS = 60_000;

export type PilotOpsRole = ProductRole;

export interface PilotOpsPrincipal {
  userId: string;
  tenantId: string;
  role: PilotOpsRole;
}

export interface PilotOpsApiContext {
  pool: QueryablePool | null;
  productApiCtx: ProductApiContext;
  txRole?: 'app_runtime';
}

export interface DpdpConsentRow {
  id: string;
  tenantId: string;
  userId: string;
  purpose: string;
  granted: boolean;
  requestType: 'CONSENT' | 'WITHDRAW' | 'EXPORT';
  locale: 'en' | 'te' | 'hi';
  policyVersion: string;
  createdAt: string;
}

export interface WorkerKycDocRow {
  id: string;
  tenantId: string;
  workerUserId: string;
  docType: 'AADHAAR' | 'PAN';
  last4Masked: string;
  expiryDate: string;
  status: 'PENDING' | 'VERIFIED' | 'EXPIRING_SOON' | 'EXPIRED' | 'REJECTED';
  createdAt: string;
  updatedAt: string;
}

export interface ShiftAlertRow {
  id: string;
  tenantId: string;
  workerUserId: string;
  createdByUserId: string | null;
  shiftRef: string;
  alertType: 'RUNNING_LATE' | 'CANNOT_MAKE_IT' | 'SOS_STANDBY';
  etaMinutes: number | null;
  note: string | null;
  status: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED';
  createdAt: string;
  resolvedAt: string | null;
}

export interface StandbyPoolRow {
  id: string;
  tenantId: string;
  ownerAgencyId: string | null;
  workerLabelMasked: string;
  roleName: string;
  priorityRank: number;
  availabilityStatus: 'READY' | 'ASSIGNED' | 'UNAVAILABLE';
  swapReason: string | null;
  updatedAt: string;
}

// Per-pool TTL cache for restricted DB role verification (A51-03, A511-05)
const verifiedRestrictedRoleCache = new WeakMap<
  QueryablePool,
  { isSafe: boolean; checkedAtMs: number }
>();

export function clearRestrictedDbRoleCacheForPool(pool: QueryablePool): void {
  verifiedRestrictedRoleCache.delete(pool);
}

const nonEmptyCleanText = (maxLen: number) =>
  z.string().check(
    z.minLength(1),
    z.maxLength(maxLen),
    z.refine((v) => v.trim().length > 0 && !CONTROL_CHARS_REGEX.test(v))
  );

const optionalCleanNote = (maxLen: number) =>
  z.optional(
    z.nullable(
      z.string().check(
        z.maxLength(maxLen),
        z.refine((v) => !CONTROL_CHARS_REGEX.test(v))
      )
    )
  );

const uuidString = z.string().check(z.refine((v) => STRICT_UUID_REGEX.test(v)));

const dpdpItemSchema = z.strictObject({
  purpose: nonEmptyCleanText(80),
  granted: z.boolean(),
  requestType: z.enum(['CONSENT', 'WITHDRAW', 'EXPORT']),
  locale: z.enum(['en', 'te', 'hi']),
  policyVersion: nonEmptyCleanText(32),
});

const dpdpBatchSchema = z.strictObject({
  items: z.array(dpdpItemSchema).check(z.minLength(1), z.maxLength(10)),
});

const kycCreateSchema = z.strictObject({
  docType: z.enum(['AADHAAR', 'PAN']),
  last4Masked: z.string(),
  expiryDate: z.string().check(z.refine((v) => isValidIsoDate(v))),
  workerUserId: z.optional(uuidString),
  // PACK-W96: optional client idempotency key; bounded charset, no PII-bearing free text.
  idempotencyKey: z.optional(z.string().check(z.refine((v) => /^[A-Za-z0-9._:-]{1,128}$/.test(v)))),
});

const shiftAlertCreateSchema = z.strictObject({
  shiftRef: uuidString,
  alertType: z.enum(['RUNNING_LATE', 'CANNOT_MAKE_IT', 'SOS_STANDBY']),
  etaMinutes: z.optional(z.nullable(z.number().check(z.int(), z.minimum(0), z.maximum(240)))),
  note: optionalCleanNote(200),
});

const shiftAlertPatchSchema = z.strictObject({
  status: z.enum(['OPEN', 'ACKNOWLEDGED', 'RESOLVED']),
  note: optionalCleanNote(200),
});

const standbyCreateSchema = z.strictObject({
  workerLabelMasked: z.string().check(z.refine((v) => MASKED_STANDBY_ALIAS_REGEX.test(v))),
  roleName: nonEmptyCleanText(64),
  priorityRank: z.number().check(z.int(), z.minimum(1), z.maximum(999)),
  availabilityStatus: z.optional(z.enum(['READY', 'ASSIGNED', 'UNAVAILABLE'])),
  swapReason: optionalCleanNote(200),
  ownerAgencyId: z.optional(uuidString),
});

const standbyPatchSchema = z.strictObject({
  availabilityStatus: z.optional(z.enum(['READY', 'ASSIGNED', 'UNAVAILABLE'])),
  priorityRank: z.optional(z.number().check(z.int(), z.minimum(1), z.maximum(999))),
  swapReason: optionalCleanNote(200),
});

export const ALLOWED_ALERT_TRANSITIONS: Readonly<
  Record<ShiftAlertRow['status'], ReadonlySet<ShiftAlertRow['status']>>
> = {
  OPEN: new Set(['ACKNOWLEDGED', 'RESOLVED']),
  ACKNOWLEDGED: new Set(['RESOLVED']),
  RESOLVED: new Set([]),
};

function isValidIsoDate(raw: string): boolean {
  if (!ISO_DATE_REGEX.test(raw)) return false;
  const [yStr, mStr, dStr] = raw.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function getIstIsoDate(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/**
 * Computes effective KYC status against the current `Asia/Kolkata` business date.
 * Never overrides `REJECTED`; dynamically flags `EXPIRED` and `EXPIRING_SOON` (<= 30 days).
 */
export function computeEffectiveKycStatus(
  storedStatus: WorkerKycDocRow['status'],
  expiryDate: string,
  now: Date = new Date()
): WorkerKycDocRow['status'] {
  if (storedStatus === 'REJECTED') return 'REJECTED';
  if (!isValidIsoDate(expiryDate)) return storedStatus;
  const todayIst = getIstIsoDate(now);
  if (expiryDate < todayIst) return 'EXPIRED';
  const [ty, tm, td] = todayIst.split('-').map(Number);
  const [ey, em, ed] = expiryDate.split('-').map(Number);
  const diffDays = Math.floor(
    (Date.UTC(ey, em - 1, ed) - Date.UTC(ty, tm - 1, td)) / (24 * 60 * 60 * 1000)
  );
  if (diffDays <= 30) return 'EXPIRING_SOON';
  return storedStatus === 'VERIFIED' ? 'VERIFIED' : 'PENDING';
}

export function isStrictMaskedKycLast4(docType: 'AADHAAR' | 'PAN', value: string): boolean {
  if (typeof value !== 'string' || value.length !== 4) return false;
  if (docType === 'AADHAAR') return AADHAAR_LAST4_REGEX.test(value);
  return PAN_LAST4_REGEX.test(value);
}

/**
 * A511-04: Strict positive allowlist for generated masked standby roster aliases
 * (e.g. `WKR-1042`, `STF-0089`). Rejects spaces, lowercase, Devanagari digits, PAN,
 * Aadhaar, phones, emails, and unmasked names.
 */
export function isSafeMaskedStandbyLabel(raw: string): boolean {
  if (typeof raw !== 'string') return false;
  return MASKED_STANDBY_ALIAS_REGEX.test(raw);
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
): Promise<{ ok: true; value: Record<string, unknown> } | { ok: false; status: number; code: string; error: string }> {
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
 * PACK-W81: Cookie-auth parity with `server/attendanceCoverageApi.ts`.
 *
 * A51-04 still demands a verified durable product session (`product-v1`) — but it is now
 * resolved by `authenticateProductRequest`, which accepts BOTH the HttpOnly
 * `__Host-ao_session` product cookie session used by the BUYER/AGENCY/WORKER browser
 * portals (strict same-Origin + session-bound `X-CSRF-Token` on every state-changing
 * method) and an optional `Authorization: Bearer` fallback for API clients.
 *
 * Fail-closed contract: returns `null` after writing the response — `403` for CSRF/Origin
 * rejections, `401` (`UNAUTHORIZED` / `TOKEN_REVOKED` / `SESSION_IDLE_TIMEOUT` /
 * `SESSION_EXPIRED`) for every other unauthenticated outcome. Bare engine session tokens
 * are still NEVER accepted: they fail product-token verification before any fallback.
 */
async function resolveProductPrincipal(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: PilotOpsApiContext
): Promise<PilotOpsPrincipal | null> {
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
    userId: auth.claims.sub,
    tenantId: auth.claims.tenantId,
    role: auth.claims.role,
  };
}

/**
 * A51-03 & A511-05: Verifies the connected PostgreSQL role is neither SUPERUSER nor BYPASSRLS.
 * Cached per pool instance with a short TTL (`60_000` ms) so post-startup privilege escalation
 * is detected and fails closed with `503 DB_ROLE_UNSAFE`.
 */
async function ensureRestrictedDbRole(
  pool: QueryablePool,
  txRole?: 'app_runtime'
): Promise<'ok' | 'unsafe' | 'unavailable'> {
  const nowMs = Date.now();
  const cached = verifiedRestrictedRoleCache.get(pool);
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
          console.warn(`[pilot-ops] ensureRestrictedDbRole rollback failed code=${safeCode}`);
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
      verifiedRestrictedRoleCache.set(pool, { isSafe: false, checkedAtMs: nowMs });
      return 'unsafe';
    }
    const isSafe = !row.rolsuper && !row.rolbypassrls;
    verifiedRestrictedRoleCache.set(pool, { isSafe, checkedAtMs: nowMs });
    return isSafe ? 'ok' : 'unsafe';
  } catch {
    return 'unavailable';
  }
}

function safeDecodeUuidParam(rawParam: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawParam);
  } catch {
    return null;
  }
  return STRICT_UUID_REGEX.test(decoded) ? decoded.toLowerCase() : null;
}

function mapPilotOpsPgError(err: unknown): { status: number; code: string; error: string } {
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

export function parseIsoDate(val: unknown): string {
  if (val instanceof Date) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, '0');
    const d = String(val.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const str = String(val ?? '');
  return str.length >= 10 ? str.slice(0, 10) : str;
}

function hasRoles(principal: PilotOpsPrincipal, allowed: readonly PilotOpsRole[]): boolean {
  return allowed.includes(principal.role);
}

function mapConsentRow(row: Record<string, unknown>): DpdpConsentRow {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    userId: String(row.user_id),
    purpose: String(row.purpose),
    granted: Boolean(row.granted),
    requestType: row.request_type as DpdpConsentRow['requestType'],
    locale: row.locale as DpdpConsentRow['locale'],
    policyVersion: String(row.policy_version),
    createdAt: parseIsoTimestamp(row.created_at),
  };
}

function mapKycRow(row: Record<string, unknown>): WorkerKycDocRow {
  const expiryDate = parseIsoDate(row.expiry_date);
  const storedStatus = row.status as WorkerKycDocRow['status'];
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    workerUserId: String(row.worker_user_id),
    docType: row.doc_type as WorkerKycDocRow['docType'],
    last4Masked: String(row.last4_masked),
    expiryDate,
    status: computeEffectiveKycStatus(storedStatus, expiryDate),
    createdAt: parseIsoTimestamp(row.created_at),
    updatedAt: parseIsoTimestamp(row.updated_at),
  };
}

function mapShiftAlertRow(row: Record<string, unknown>): ShiftAlertRow {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    workerUserId: String(row.worker_user_id),
    createdByUserId: row.created_by_user_id == null ? null : String(row.created_by_user_id),
    shiftRef: String(row.shift_ref),
    alertType: row.alert_type as ShiftAlertRow['alertType'],
    etaMinutes: row.eta_minutes === null ? null : Number(row.eta_minutes),
    note: row.note === null ? null : String(row.note),
    status: row.status as ShiftAlertRow['status'],
    createdAt: parseIsoTimestamp(row.created_at),
    resolvedAt: row.resolved_at === null ? null : parseIsoTimestamp(row.resolved_at),
  };
}

function mapStandbyRow(row: Record<string, unknown>): StandbyPoolRow {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    ownerAgencyId: row.owner_agency_id == null ? null : String(row.owner_agency_id),
    workerLabelMasked: String(row.worker_label_masked),
    roleName: String(row.role_name),
    priorityRank: Number(row.priority_rank),
    availabilityStatus: row.availability_status as StandbyPoolRow['availabilityStatus'],
    swapReason: row.swap_reason === null ? null : String(row.swap_reason),
    updatedAt: parseIsoTimestamp(row.updated_at),
  };
}

async function requireSafePool(
  res: ServerResponse,
  ctx: PilotOpsApiContext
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

/**
 * Handles all `/api/v1/pilot-ops/*` routes.
 * Returns `true` if the path belongs to pilot-ops and a response was sent, else `false`.
 */
export async function handlePilotOpsRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: PilotOpsApiContext
): Promise<boolean> {
  const method = req.method ?? 'GET';
  const rawUrl = req.url ?? '/';
  let pathname = '/';
  try {
    pathname = new URL(rawUrl, 'http://127.0.0.1').pathname;
  } catch {
    pathname = rawUrl.split('?')[0] || '/';
  }

  if (!pathname.startsWith(PILOT_OPS_PREFIX)) {
    return false;
  }

  const subPath = pathname.slice(PILOT_OPS_PREFIX.length);
  const segments = subPath.split('/').filter(Boolean);

  if (segments.length === 0 || segments.length > 2) {
    sendErr(res, 404, 'NOT_FOUND', 'Endpoint not found');
    return true;
  }

  // A51-04 / PACK-W81: cookie session + optional Bearer fallback via authenticateProductRequest.
  // Runs BEFORE route dispatch, so a cookie-authenticated mutation lacking a valid Origin or
  // X-CSRF-Token is rejected 403 without touching the pool, and revoked sessions are rejected
  // 401 before any handler reads req.body.
  const principal = await resolveProductPrincipal(req, res, ctx);
  if (!principal) return true;

  const resource = segments[0];
  const rawId = segments[1];
  const txCtx = {
    tenantId: principal.tenantId,
    ...(ctx.txRole ? { role: ctx.txRole } : {}),
  };

  try {
    // -----------------------------------------------------------------------
    // 1. /api/v1/pilot-ops/dpdp-consents (L1/L2 — append-only, atomic batch)
    // -----------------------------------------------------------------------
    if (resource === 'dpdp-consents' && rawId === undefined) {
      if (method === 'GET') {
        // A511-02: Strictly default to req.session.userId (even for ADMIN) unless explicit ?userId=<uuid> is passed.
        let parsedUrl: URL;
        try {
          parsedUrl = new URL(rawUrl, 'http://127.0.0.1');
        } catch {
          sendErr(res, 400, 'INVALID_URL', 'Invalid request URL');
          return true;
        }
        const rawUserFilter = parsedUrl.searchParams.get('userId');
        let targetUserId = principal.userId;
        if (rawUserFilter !== null && rawUserFilter.trim() !== '') {
          const normalized = rawUserFilter.trim().toLowerCase();
          if (!STRICT_UUID_REGEX.test(normalized)) {
            sendErr(res, 400, 'INVALID_USER_ID', 'userId query parameter must be a valid UUID');
            return true;
          }
          if (principal.role !== 'ADMIN' && normalized !== principal.userId.toLowerCase()) {
            sendErr(res, 403, 'FORBIDDEN', 'Cannot query consent records for another user');
            return true;
          }
          targetUserId = normalized;
        }
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;
        const rows = await withTenantTx(pool, txCtx, async (client) => {
          const q = await client.query(
            `SELECT id, tenant_id, user_id, purpose, granted, request_type, locale, policy_version, created_at
             FROM atithi_product_v1.dpdp_consents
             WHERE user_id = $1
             ORDER BY created_at DESC
             LIMIT 100`,
            [targetUserId]
          );
          return q.rows;
        });
        sendOk(res, 200, rows.map(mapConsentRow));
        return true;
      }

      if (method === 'POST') {
        const bodyRes = await readJsonBody(req);
        if (!bodyRes.ok) {
          sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
          return true;
        }
        const isBatch = 'items' in bodyRes.value;
        let itemsToInsert: Array<z.infer<typeof dpdpItemSchema>>;
        if (isBatch) {
          const parsedBatch = dpdpBatchSchema.safeParse(bodyRes.value);
          if (!parsedBatch.success) {
            sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid DPDP consent batch payload');
            return true;
          }
          itemsToInsert = parsedBatch.data.items;
        } else {
          const parsedSingle = dpdpItemSchema.safeParse(bodyRes.value);
          if (!parsedSingle.success) {
            sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid DPDP consent payload');
            return true;
          }
          itemsToInsert = [parsedSingle.data];
        }

        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        // A51-09: Insert all items atomically inside one transaction
        const inserted = await withTenantTx(pool, txCtx, async (client) => {
          const out: Record<string, unknown>[] = [];
          for (const input of itemsToInsert) {
            const id = crypto.randomUUID();
            const q = await client.query(
              `INSERT INTO atithi_product_v1.dpdp_consents
                 (tenant_id, id, user_id, purpose, granted, request_type, locale, policy_version)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
               RETURNING id, tenant_id, user_id, purpose, granted, request_type, locale, policy_version, created_at`,
              [
                principal.tenantId,
                id,
                principal.userId,
                input.purpose.trim(),
                input.granted,
                input.requestType,
                input.locale,
                input.policyVersion.trim(),
              ]
            );
            out.push(q.rows[0]);
          }
          return out;
        });

        const mapped = inserted.map(mapConsentRow);
        sendOk(res, 201, isBatch ? mapped : mapped[0]);
        return true;
      }

      setMethodAllowHeader(res, ['GET', 'POST']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }

    // -----------------------------------------------------------------------
    // 2. /api/v1/pilot-ops/worker-kyc (W-05 — masked last-4 ONLY, no UPDATE)
    // -----------------------------------------------------------------------
    if (resource === 'worker-kyc' && rawId === undefined) {
      if (!hasRoles(principal, ['WORKER', 'AGENCY', 'ADMIN'])) {
        sendErr(res, 403, 'FORBIDDEN', 'Role not permitted to access worker KYC metadata');
        return true;
      }

      if (method === 'GET') {
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;
        const rows = await withTenantTx(pool, txCtx, async (client) => {
          if (principal.role === 'WORKER') {
            const q = await client.query(
              `SELECT id, tenant_id, worker_user_id, doc_type, last4_masked, expiry_date::text AS expiry_date, status, created_at, updated_at
               FROM atithi_product_v1.worker_kyc_docs
               WHERE worker_user_id = $1
               ORDER BY created_at DESC
               LIMIT 100`,
              [principal.userId]
            );
            return q.rows;
          }
          if (principal.role === 'AGENCY') {
            // A51-05: Agency only reads KYC rows for workers belonging to their agency roster
            const q = await client.query(
              `SELECT k.id, k.tenant_id, k.worker_user_id, k.doc_type, k.last4_masked, k.expiry_date::text AS expiry_date, k.status, k.created_at, k.updated_at
               FROM atithi_product_v1.worker_kyc_docs k
               WHERE EXISTS (
                 SELECT 1 FROM atithi_product_v1.workers w
                 WHERE w.tenant_id = k.tenant_id
                   AND w.user_id = k.worker_user_id
                   AND w.agency_id = $1
               )
               ORDER BY k.created_at DESC
               LIMIT 100`,
              [principal.userId]
            );
            return q.rows;
          }
          const q = await client.query(
            `SELECT id, tenant_id, worker_user_id, doc_type, last4_masked, expiry_date::text AS expiry_date, status, created_at, updated_at
             FROM atithi_product_v1.worker_kyc_docs
             ORDER BY created_at DESC
             LIMIT 100`
          );
          return q.rows;
        });
        sendOk(res, 200, rows.map(mapKycRow));
        return true;
      }

      if (method === 'POST') {
        const bodyRes = await readJsonBody(req);
        if (!bodyRes.ok) {
          sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
          return true;
        }
        // Fail-closed masked last-4 check before schema errors (never echo raw input)
        const rawDocType = bodyRes.value.docType;
        const rawLast4 = bodyRes.value.last4Masked;
        if (
          (rawDocType === 'AADHAAR' || rawDocType === 'PAN') &&
          (typeof rawLast4 !== 'string' || !isStrictMaskedKycLast4(rawDocType, rawLast4))
        ) {
          sendErr(res, 400, 'INVALID_MASKED_KYC', 'Only strict masked last 4 characters are permitted');
          return true;
        }
        const parsed = kycCreateSchema.safeParse(bodyRes.value);
        if (!parsed.success) {
          sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid worker KYC metadata payload');
          return true;
        }
        const input = parsed.data;
        if (!isStrictMaskedKycLast4(input.docType, input.last4Masked)) {
          sendErr(res, 400, 'INVALID_MASKED_KYC', 'Only strict masked last 4 characters are permitted');
          return true;
        }

        // A51-05: Workers may only submit for their own worker_user_id
        if (
          principal.role === 'WORKER' &&
          input.workerUserId !== undefined &&
          input.workerUserId.toLowerCase() !== principal.userId
        ) {
          sendErr(res, 403, 'FORBIDDEN', 'Workers may only submit KYC metadata for themselves');
          return true;
        }

        const targetWorkerId =
          principal.role === 'WORKER'
            ? principal.userId
            : (input.workerUserId ?? '').toLowerCase();

        if (!targetWorkerId) {
          sendErr(res, 400, 'INVALID_PAYLOAD', 'workerUserId is required for agency or admin submissions');
          return true;
        }

        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const normalizedLast4 =
          input.docType === 'PAN' ? input.last4Masked.toUpperCase() : input.last4Masked;
        const derivedStatus = computeEffectiveKycStatus('PENDING', input.expiryDate);

        const txResult = await withTenantTx(pool, txCtx, async (client) => {
          // A51-05: Verify target worker user exists in same tenant (and belongs to agency roster if AGENCY)
          if (principal.role === 'AGENCY' || principal.role === 'ADMIN') {
            const userCheck = await client.query(
              `SELECT id, role FROM atithi_product_v1.users
               WHERE id = $1 AND active = true`,
              [targetWorkerId]
            );
            if (userCheck.rows.length === 0) {
              return { kind: 'not_found' as const };
            }
            if (userCheck.rows[0].role !== 'WORKER') {
              return { kind: 'forbidden' as const };
            }
            if (principal.role === 'AGENCY') {
              const scopeCheck = await client.query(
                `SELECT 1 FROM atithi_product_v1.workers
                 WHERE user_id = $1 AND agency_id = $2
                 LIMIT 1`,
                [targetWorkerId, principal.userId]
              );
              if (scopeCheck.rows.length === 0) {
                return { kind: 'forbidden' as const };
              }
            }
          }

          const id = crypto.randomUUID();
          const q = await client.query(
            `INSERT INTO atithi_product_v1.worker_kyc_docs
               (tenant_id, id, worker_user_id, doc_type, last4_masked, expiry_date, status)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             RETURNING id, tenant_id, worker_user_id, doc_type, last4_masked, expiry_date::text AS expiry_date, status, created_at, updated_at`,
            [
              principal.tenantId,
              id,
              targetWorkerId,
              input.docType,
              normalizedLast4,
              input.expiryDate,
              derivedStatus,
            ]
          );
          return { kind: 'ok' as const, row: q.rows[0] };
        });

        if (txResult.kind === 'not_found') {
          sendErr(res, 404, 'WORKER_NOT_FOUND', 'Target worker not found in tenant');
          return true;
        }
        if (txResult.kind === 'forbidden') {
          sendErr(res, 403, 'FORBIDDEN', 'Not permitted to submit KYC metadata for this worker');
          return true;
        }

        sendOk(res, 201, mapKycRow(txResult.row));
        return true;
      }

      setMethodAllowHeader(res, ['GET', 'POST']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }

    // -----------------------------------------------------------------------
    // 3. /api/v1/pilot-ops/shift-alerts & /:id (W-10)
    // -----------------------------------------------------------------------
    if (resource === 'shift-alerts' && rawId === undefined) {
      if (method === 'GET') {
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;
        const rows = await withTenantTx(pool, txCtx, async (client) => {
          if (principal.role === 'ADMIN') {
            const q = await client.query(
              `SELECT id, tenant_id, worker_user_id, created_by_user_id, shift_ref, alert_type, eta_minutes, note, status, created_at, resolved_at
               FROM atithi_product_v1.shift_alerts
               ORDER BY created_at DESC
               LIMIT 100`
            );
            return q.rows;
          }
          if (principal.role === 'WORKER') {
            // A511-01: Workers only read alerts for bookings they are actively assigned to
            const q = await client.query(
              `SELECT sa.id, sa.tenant_id, sa.worker_user_id, sa.created_by_user_id, sa.shift_ref, sa.alert_type, sa.eta_minutes, sa.note, sa.status, sa.created_at, sa.resolved_at
               FROM atithi_product_v1.shift_alerts sa
               WHERE sa.worker_user_id = $1
                 AND EXISTS (
                   SELECT 1
                   FROM atithi_product_v1.bookings b
                   JOIN atithi_product_v1.assignments a
                     ON a.tenant_id = b.tenant_id AND a.booking_id = b.id
                   JOIN atithi_product_v1.workers w
                     ON w.tenant_id = a.tenant_id AND w.id = a.worker_id
                   WHERE b.tenant_id = sa.tenant_id
                     AND b.id::text = sa.shift_ref
                     AND w.user_id = $1
                     AND a.status IN ('OFFERED', 'ACCEPTED')
                 )
               ORDER BY sa.created_at DESC
               LIMIT 100`,
              [principal.userId]
            );
            return q.rows;
          }
          if (principal.role === 'BUYER') {
            // A511-01: Buyers only read alerts for their own bookings or assigned property_id
            const uq = await client.query(
              `SELECT property_id FROM atithi_product_v1.users WHERE id = $1 LIMIT 1`,
              [principal.userId]
            );
            const buyerPropertyId = uq.rows[0]?.property_id ?? null;
            const q = await client.query(
              `SELECT sa.id, sa.tenant_id, sa.worker_user_id, sa.created_by_user_id, sa.shift_ref, sa.alert_type, sa.eta_minutes, sa.note, sa.status, sa.created_at, sa.resolved_at
               FROM atithi_product_v1.shift_alerts sa
               WHERE EXISTS (
                 SELECT 1
                 FROM atithi_product_v1.bookings b
                 WHERE b.tenant_id = sa.tenant_id
                   AND b.id::text = sa.shift_ref
                   AND (
                     b.buyer_user_id = $1
                     OR ($2::uuid IS NOT NULL AND b.property_id = $2::uuid)
                   )
               )
               ORDER BY sa.created_at DESC
               LIMIT 100`,
              [principal.userId, buyerPropertyId]
            );
            return q.rows;
          }
          // AGENCY: only alerts for bookings assigned to their tenant AND workers belonging to their agency roster
          const q = await client.query(
            `SELECT sa.id, sa.tenant_id, sa.worker_user_id, sa.created_by_user_id, sa.shift_ref, sa.alert_type, sa.eta_minutes, sa.note, sa.status, sa.created_at, sa.resolved_at
             FROM atithi_product_v1.shift_alerts sa
             WHERE EXISTS (
               SELECT 1
               FROM atithi_product_v1.bookings b
               JOIN atithi_product_v1.workers w
                 ON w.tenant_id = b.tenant_id
                AND w.user_id = sa.worker_user_id
               WHERE b.tenant_id = sa.tenant_id
                 AND b.id::text = sa.shift_ref
                 AND b.agency_tenant_id = $2
                 AND w.agency_id = $1
             )
             ORDER BY sa.created_at DESC
             LIMIT 100`,
            [principal.userId, principal.tenantId]
          );
          return q.rows;
        });
        sendOk(res, 200, rows.map(mapShiftAlertRow));
        return true;
      }

      if (method === 'POST') {
        if (!hasRoles(principal, ['WORKER', 'ADMIN'])) {
          sendErr(res, 403, 'FORBIDDEN', 'Only workers or admins can submit shift alerts');
          return true;
        }
        const bodyRes = await readJsonBody(req);
        if (!bodyRes.ok) {
          sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
          return true;
        }
        // A511-01: Reject demo placeholder shift references (e.g. BK-2601) and non-UUID refs immediately
        const rawShiftRef = bodyRes.value.shiftRef;
        if (typeof rawShiftRef !== 'string' || !STRICT_UUID_REGEX.test(rawShiftRef)) {
          sendErr(res, 400, 'INVALID_SHIFT_REF', 'Shift reference must be an authoritative booking UUID');
          return true;
        }
        const parsed = shiftAlertCreateSchema.safeParse(bodyRes.value);
        if (!parsed.success) {
          sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid shift alert payload');
          return true;
        }
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;
        const input = parsed.data;
        const bookingId = input.shiftRef.toLowerCase();
        const txResult = await withTenantTx(pool, txCtx, async (client) => {
          const bCheck = await client.query(
            `SELECT id FROM atithi_product_v1.bookings WHERE id = $1 LIMIT 1`,
            [bookingId]
          );
          if (bCheck.rows.length === 0) {
            return { kind: 'not_found' as const };
          }
          if (principal.role === 'WORKER') {
            const assignCheck = await client.query(
              `SELECT 1
               FROM atithi_product_v1.assignments a
               JOIN atithi_product_v1.workers w
                 ON w.tenant_id = a.tenant_id AND w.id = a.worker_id
               WHERE a.booking_id = $1
                 AND w.user_id = $2
                 AND a.status IN ('OFFERED', 'ACCEPTED')
               LIMIT 1`,
              [bookingId, principal.userId]
            );
            if (assignCheck.rows.length === 0) {
              return { kind: 'forbidden' as const };
            }
          }
          const id = crypto.randomUUID();
          const q = await client.query(
            `INSERT INTO atithi_product_v1.shift_alerts
               (tenant_id, id, worker_user_id, created_by_user_id, shift_ref, alert_type, eta_minutes, note, status)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'OPEN')
             RETURNING id, tenant_id, worker_user_id, created_by_user_id, shift_ref, alert_type, eta_minutes, note, status, created_at, resolved_at`,
            [
              principal.tenantId,
              id,
              principal.userId,
              principal.userId,
              bookingId,
              input.alertType,
              input.etaMinutes ?? null,
              input.note === undefined ? null : input.note,
            ]
          );
          return { kind: 'ok' as const, row: q.rows[0] };
        });
        if (txResult.kind === 'not_found') {
          sendErr(res, 404, 'SHIFT_NOT_FOUND', 'Authoritative booking not found in tenant');
          return true;
        }
        if (txResult.kind === 'forbidden') {
          sendErr(res, 403, 'FORBIDDEN', 'Worker is not assigned to this shift');
          return true;
        }
        sendOk(res, 201, mapShiftAlertRow(txResult.row));
        return true;
      }

      setMethodAllowHeader(res, ['GET', 'POST']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }

    if (resource === 'shift-alerts' && rawId !== undefined) {
      if (method !== 'PATCH') {
        setMethodAllowHeader(res, ['PATCH']); // RFC 9110 15.5.6
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
        return true;
      }
      if (!hasRoles(principal, ['BUYER', 'AGENCY', 'ADMIN'])) {
        sendErr(res, 403, 'FORBIDDEN', 'Role not permitted to update shift alerts');
        return true;
      }
      const id = safeDecodeUuidParam(rawId);
      if (!id) {
        sendErr(res, 400, 'INVALID_ID', 'Invalid shift alert identifier');
        return true;
      }
      const bodyRes = await readJsonBody(req);
      if (!bodyRes.ok) {
        sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
        return true;
      }
      const parsed = shiftAlertPatchSchema.safeParse(bodyRes.value);
      if (!parsed.success) {
        sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid shift alert update payload');
        return true;
      }
      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;
      const input = parsed.data;
      const result = await withTenantTx(pool, txCtx, async (client) => {
        const cur = await client.query(
          `SELECT status, shift_ref, worker_user_id FROM atithi_product_v1.shift_alerts WHERE id = $1 FOR UPDATE`,
          [id]
        );
        if (cur.rows.length === 0) return { kind: 'not_found' as const };
        const rowShiftRef = String(cur.rows[0].shift_ref);
        const rowWorkerUserId = String(cur.rows[0].worker_user_id);

        // A511-01: Enforce buyer/agency ownership scope on PATCH (ADMIN stays tenant-wide)
        if (principal.role === 'BUYER') {
          const uq = await client.query(
            `SELECT property_id FROM atithi_product_v1.users WHERE id = $1 LIMIT 1`,
            [principal.userId]
          );
          const buyerPropertyId = uq.rows[0]?.property_id ?? null;
          const scope = await client.query(
            `SELECT 1 FROM atithi_product_v1.bookings b
             WHERE b.id::text = $1
               AND (
                 b.buyer_user_id = $2
                 OR ($3::uuid IS NOT NULL AND b.property_id = $3::uuid)
               )
             LIMIT 1`,
            [rowShiftRef, principal.userId, buyerPropertyId]
          );
          if (scope.rows.length === 0) return { kind: 'forbidden' as const };
        } else if (principal.role === 'AGENCY') {
          const scope = await client.query(
            `SELECT 1
             FROM atithi_product_v1.bookings b
             JOIN atithi_product_v1.workers w
               ON w.tenant_id = b.tenant_id AND w.user_id = $3
             WHERE b.id::text = $1
               AND b.agency_tenant_id = $4
               AND w.agency_id = $2
             LIMIT 1`,
            [rowShiftRef, principal.userId, rowWorkerUserId, principal.tenantId]
          );
          if (scope.rows.length === 0) return { kind: 'forbidden' as const };
        }

        const currentStatus = cur.rows[0].status as ShiftAlertRow['status'];
        if (!ALLOWED_ALERT_TRANSITIONS[currentStatus].has(input.status)) {
          return { kind: 'invalid_transition' as const };
        }
        const upd = await client.query(
          `UPDATE atithi_product_v1.shift_alerts
           SET status = $1,
               note = COALESCE($2, note),
               resolved_at = CASE WHEN $1 = 'RESOLVED' THEN now() ELSE resolved_at END
           WHERE id = $3
           RETURNING id, tenant_id, worker_user_id, created_by_user_id, shift_ref, alert_type, eta_minutes, note, status, created_at, resolved_at`,
          [input.status, input.note ?? null, id]
        );
        return { kind: 'ok' as const, row: upd.rows[0] };
      });
      if (result.kind === 'not_found') {
        sendErr(res, 404, 'NOT_FOUND', 'Shift alert not found');
        return true;
      }
      if (result.kind === 'forbidden') {
        sendErr(res, 403, 'FORBIDDEN', 'Not permitted to update this shift alert');
        return true;
      }
      if (result.kind === 'invalid_transition') {
        sendErr(res, 409, 'INVALID_TRANSITION', 'Requested alert transition is not permitted');
        return true;
      }
      sendOk(res, 200, mapShiftAlertRow(result.row));
      return true;
    }

    // -----------------------------------------------------------------------
    // 4. /api/v1/pilot-ops/standby-pool & /:id (C2/C4)
    // -----------------------------------------------------------------------
    if (resource === 'standby-pool' && rawId === undefined) {
      if (method === 'GET') {
        if (!hasRoles(principal, ['BUYER', 'AGENCY', 'ADMIN'])) {
          sendErr(res, 403, 'FORBIDDEN', 'Role not permitted to view standby pool');
          return true;
        }
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;
        const rows = await withTenantTx(pool, txCtx, async (client) => {
          if (principal.role === 'AGENCY') {
            // A51-06: Agencies only see their own standby entries
            const q = await client.query(
              `SELECT id, tenant_id, owner_agency_id, worker_label_masked, role_name, priority_rank, availability_status, swap_reason, updated_at
               FROM atithi_product_v1.agency_standby_pool
               WHERE owner_agency_id = $1
               ORDER BY priority_rank ASC, updated_at DESC
               LIMIT 100`,
              [principal.userId]
            );
            return q.rows;
          }
          const q = await client.query(
            `SELECT id, tenant_id, owner_agency_id, worker_label_masked, role_name, priority_rank, availability_status, swap_reason, updated_at
             FROM atithi_product_v1.agency_standby_pool
             ORDER BY priority_rank ASC, updated_at DESC
             LIMIT 100`
          );
          return q.rows;
        });
        sendOk(res, 200, rows.map(mapStandbyRow));
        return true;
      }

      if (method === 'POST') {
        if (!hasRoles(principal, ['AGENCY', 'ADMIN'])) {
          sendErr(res, 403, 'FORBIDDEN', 'Only agencies or admins can add standby pool members');
          return true;
        }
        const bodyRes = await readJsonBody(req);
        if (!bodyRes.ok) {
          sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
          return true;
        }
        const rawLabel = bodyRes.value.workerLabelMasked;
        if (typeof rawLabel !== 'string' || !isSafeMaskedStandbyLabel(rawLabel)) {
          sendErr(
            res,
            400,
            'INVALID_STANDBY_LABEL',
            'Standby alias must match masked format (e.g. WKR-1042 or STF-0089)'
          );
          return true;
        }
        const parsed = standbyCreateSchema.safeParse(bodyRes.value);
        if (!parsed.success) {
          sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid standby pool payload');
          return true;
        }
        const input = parsed.data;
        if (!isSafeMaskedStandbyLabel(input.workerLabelMasked)) {
          sendErr(
            res,
            400,
            'INVALID_STANDBY_LABEL',
            'Standby alias must match masked format (e.g. WKR-1042 or STF-0089)'
          );
          return true;
        }
        // A511-07: ADMIN must specify an active AGENCY user within the same tenant
        if (principal.role === 'ADMIN' && !input.ownerAgencyId) {
          sendErr(res, 400, 'OWNER_AGENCY_REQUIRED', 'ownerAgencyId is required when creating standby entries as admin');
          return true;
        }
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;
        const ownerAgencyId =
          principal.role === 'ADMIN'
            ? input.ownerAgencyId!.toLowerCase()
            : principal.userId;
        const id = crypto.randomUUID();
        const txResult = await withTenantTx(pool, txCtx, async (client) => {
          if (principal.role === 'ADMIN') {
            const agencyCheck = await client.query(
              `SELECT id, role FROM atithi_product_v1.users WHERE id = $1 AND active = true LIMIT 1`,
              [ownerAgencyId]
            );
            if (agencyCheck.rows.length === 0) {
              return { kind: 'agency_not_found' as const };
            }
            if (agencyCheck.rows[0].role !== 'AGENCY') {
              return { kind: 'invalid_agency' as const };
            }
          }
          const q = await client.query(
            `INSERT INTO atithi_product_v1.agency_standby_pool
               (tenant_id, id, owner_agency_id, worker_label_masked, role_name, priority_rank, availability_status, swap_reason)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
             RETURNING id, tenant_id, owner_agency_id, worker_label_masked, role_name, priority_rank, availability_status, swap_reason, updated_at`,
            [
              principal.tenantId,
              id,
              ownerAgencyId,
              input.workerLabelMasked,
              input.roleName.trim(),
              input.priorityRank,
              input.availabilityStatus ?? 'READY',
              input.swapReason === undefined ? null : input.swapReason,
            ]
          );
          return { kind: 'ok' as const, row: q.rows[0] };
        });
        if (txResult.kind === 'agency_not_found') {
          sendErr(res, 404, 'AGENCY_NOT_FOUND', 'Target owner agency not found in tenant');
          return true;
        }
        if (txResult.kind === 'invalid_agency') {
          sendErr(res, 400, 'INVALID_OWNER_AGENCY', 'ownerAgencyId must refer to an active AGENCY user');
          return true;
        }
        sendOk(res, 201, mapStandbyRow(txResult.row));
        return true;
      }

      setMethodAllowHeader(res, ['GET', 'POST']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }

    if (resource === 'standby-pool' && rawId !== undefined) {
      if (method !== 'PATCH') {
        setMethodAllowHeader(res, ['PATCH']); // RFC 9110 15.5.6
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
        return true;
      }
      if (!hasRoles(principal, ['AGENCY', 'ADMIN'])) {
        sendErr(res, 403, 'FORBIDDEN', 'Only agencies or admins can update standby pool members');
        return true;
      }
      const id = safeDecodeUuidParam(rawId);
      if (!id) {
        sendErr(res, 400, 'INVALID_ID', 'Invalid standby pool identifier');
        return true;
      }
      const bodyRes = await readJsonBody(req);
      if (!bodyRes.ok) {
        sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
        return true;
      }
      const parsed = standbyPatchSchema.safeParse(bodyRes.value);
      if (!parsed.success) {
        sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid standby pool update payload');
        return true;
      }
      const input = parsed.data;
      if (
        input.availabilityStatus === undefined &&
        input.priorityRank === undefined &&
        input.swapReason === undefined
      ) {
        sendErr(res, 400, 'INVALID_PAYLOAD', 'At least one update field is required');
        return true;
      }
      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;
      const row = await withTenantTx(pool, txCtx, async (client) => {
        if (principal.role === 'AGENCY') {
          const upd = await client.query(
            `UPDATE atithi_product_v1.agency_standby_pool
             SET availability_status = COALESCE($1, availability_status),
                 priority_rank = COALESCE($2, priority_rank),
                 swap_reason = CASE WHEN $3::boolean THEN $4 ELSE swap_reason END,
                 updated_at = now()
             WHERE id = $5 AND owner_agency_id = $6
             RETURNING id, tenant_id, owner_agency_id, worker_label_masked, role_name, priority_rank, availability_status, swap_reason, updated_at`,
            [
              input.availabilityStatus ?? null,
              input.priorityRank ?? null,
              input.swapReason !== undefined,
              input.swapReason ?? null,
              id,
              principal.userId,
            ]
          );
          return upd.rows[0] ?? null;
        }
        const upd = await client.query(
          `UPDATE atithi_product_v1.agency_standby_pool
           SET availability_status = COALESCE($1, availability_status),
               priority_rank = COALESCE($2, priority_rank),
               swap_reason = CASE WHEN $3::boolean THEN $4 ELSE swap_reason END,
               updated_at = now()
           WHERE id = $5
           RETURNING id, tenant_id, owner_agency_id, worker_label_masked, role_name, priority_rank, availability_status, swap_reason, updated_at`,
          [
            input.availabilityStatus ?? null,
            input.priorityRank ?? null,
            input.swapReason !== undefined,
            input.swapReason ?? null,
            id,
          ]
        );
        return upd.rows[0] ?? null;
      });
      if (!row) {
        sendErr(res, 404, 'NOT_FOUND', 'Standby pool member not found');
        return true;
      }
      sendOk(res, 200, mapStandbyRow(row));
      return true;
    }

    sendErr(res, 404, 'NOT_FOUND', 'Endpoint not found');
    return true;
  } catch (err) {
    const mapped = mapPilotOpsPgError(err);
    sendErr(res, mapped.status, mapped.code, mapped.error);
    return true;
  }
}
