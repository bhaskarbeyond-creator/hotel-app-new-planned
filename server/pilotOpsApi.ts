/**
 * AtithiOps V14.51 — Wave A Additive Pilot #001 API Router (`/api/v1/pilot-ops/*`)
 *
 * Security & Integrity Guarantees:
 *   - Fail-closed session auth reusing `verifyProductSessionToken` + durable `isSessionActive`
 *     (plus fallback verification for engine HMAC session tokens when `sub` is a strict UUID).
 *     ZERO edits to frozen `server/auth.ts` or `server/productApi.ts`.
 *   - Never reads `tenantId` or `userId` from client headers or body for scoping.
 *   - Deny-by-default RBAC on every route.
 *   - Strict `zod/mini` (`z.strictObject`) validation on every body and param.
 *   - Fail-closed `400 INVALID_MASKED_KYC` rejecting full Aadhaar/PAN, dotted/spaced/hyphenated,
 *     Devanagari digits, or any non-4-char value without ever echoing raw input.
 *   - Every DB query runs inside `withTenantTx` with `app.tenant_id` (forced RLS).
 *   - Returns honest `503 DB_UNAVAILABLE` when PostgreSQL pool is absent (zero fake persistence).
 *   - Consistent `{ ok: true, data }` / `{ ok: false, error, code }` envelope; zero SQL/stack leaks.
 */

import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import * as z from 'zod/mini';
import { STRICT_UUID_REGEX, withTenantTx, type QueryablePool } from './db';
import { authenticateRequest } from './auth';
import {
  hashToken,
  verifyProductSessionToken,
  type ProductApiContext,
  type ProductRole,
} from './productApi';

const PILOT_OPS_PREFIX = '/api/v1/pilot-ops/';
const MAX_BODY_BYTES = 256 * 1024;
const CONTROL_CHARS_REGEX = /[\u0000-\u001F\u007F]/;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const AADHAAR_LAST4_REGEX = /^[0-9]{4}$/;
const PAN_LAST4_REGEX = /^[0-9]{3}[A-Za-z]$/;

export type PilotOpsRole = ProductRole;

export interface PilotOpsPrincipal {
  userId: string;
  tenantId: string;
  role: PilotOpsRole;
}

export interface PilotOpsApiContext {
  pool: QueryablePool | null;
  productApiCtx: ProductApiContext;
  engineSessionSecret: string;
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
  workerLabelMasked: string;
  roleName: string;
  priorityRank: number;
  availabilityStatus: 'READY' | 'ASSIGNED' | 'UNAVAILABLE';
  swapReason: string | null;
  updatedAt: string;
}

const VALID_PRODUCT_ROLES: ReadonlySet<string> = new Set<PilotOpsRole>([
  'BUYER',
  'AGENCY',
  'WORKER',
  'ADMIN',
]);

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

const dpdpCreateSchema = z.strictObject({
  purpose: nonEmptyCleanText(80),
  granted: z.boolean(),
  requestType: z.enum(['CONSENT', 'WITHDRAW', 'EXPORT']),
  locale: z.enum(['en', 'te', 'hi']),
  policyVersion: nonEmptyCleanText(32),
});

const kycCreateSchema = z.strictObject({
  docType: z.enum(['AADHAAR', 'PAN']),
  last4Masked: z.string(),
  expiryDate: z.string().check(z.refine((v) => isValidIsoDate(v))),
  workerUserId: z.optional(uuidString),
});

const shiftAlertCreateSchema = z.strictObject({
  shiftRef: nonEmptyCleanText(64),
  alertType: z.enum(['RUNNING_LATE', 'CANNOT_MAKE_IT', 'SOS_STANDBY']),
  etaMinutes: z.optional(z.nullable(z.number().check(z.int(), z.minimum(0), z.maximum(240)))),
  note: optionalCleanNote(200),
});

const shiftAlertPatchSchema = z.strictObject({
  status: z.enum(['ACKNOWLEDGED', 'RESOLVED']),
  note: optionalCleanNote(200),
});

const standbyCreateSchema = z.strictObject({
  workerLabelMasked: nonEmptyCleanText(64),
  roleName: nonEmptyCleanText(64),
  priorityRank: z.number().check(z.int(), z.minimum(1), z.maximum(999)),
  availabilityStatus: z.optional(z.enum(['READY', 'ASSIGNED', 'UNAVAILABLE'])),
  swapReason: optionalCleanNote(200),
});

const standbyPatchSchema = z.strictObject({
  availabilityStatus: z.optional(z.enum(['READY', 'ASSIGNED', 'UNAVAILABLE'])),
  priorityRank: z.optional(z.number().check(z.int(), z.minimum(1), z.maximum(999))),
  swapReason: optionalCleanNote(200),
});

const ALLOWED_ALERT_TRANSITIONS: Readonly<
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

function getIstIsoDate(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function deriveInitialKycStatus(
  expiryDate: string,
  now: Date = new Date()
): 'PENDING' | 'EXPIRING_SOON' | 'EXPIRED' {
  const todayIst = getIstIsoDate(now);
  if (expiryDate < todayIst) return 'EXPIRED';
  const [ty, tm, td] = todayIst.split('-').map(Number);
  const [ey, em, ed] = expiryDate.split('-').map(Number);
  const todayMs = Date.UTC(ty, tm - 1, td);
  const expMs = Date.UTC(ey, em - 1, ed);
  const diffDays = Math.floor((expMs - todayMs) / (24 * 60 * 60 * 1000));
  if (diffDays <= 30) return 'EXPIRING_SOON';
  return 'PENDING';
}

export function isStrictMaskedKycLast4(docType: 'AADHAAR' | 'PAN', value: string): boolean {
  if (typeof value !== 'string' || value.length !== 4) return false;
  if (docType === 'AADHAAR') return AADHAAR_LAST4_REGEX.test(value);
  return PAN_LAST4_REGEX.test(value);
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

async function resolvePrincipal(
  req: IncomingMessage,
  ctx: PilotOpsApiContext
): Promise<PilotOpsPrincipal | null> {
  const token = extractBearerToken(req);
  if (!token) return null;

  const nowSec = Math.floor(Date.now() / 1000);
  if (ctx.productApiCtx.productSessionSecret) {
    const prodClaims = verifyProductSessionToken(token, ctx.productApiCtx.productSessionSecret, nowSec);
    if (prodClaims) {
      const active = await ctx.productApiCtx.repository.isSessionActive(
        prodClaims.tenantId,
        prodClaims.jti,
        hashToken(token),
        prodClaims.role,
        nowSec
      );
      if (!active) return null;
      return {
        userId: prodClaims.sub,
        tenantId: prodClaims.tenantId,
        role: prodClaims.role,
      };
    }
  }

  if (ctx.engineSessionSecret) {
    const engineClaims = authenticateRequest(req, { secret: ctx.engineSessionSecret, nowSec });
    if (
      engineClaims &&
      VALID_PRODUCT_ROLES.has(engineClaims.role) &&
      STRICT_UUID_REGEX.test(engineClaims.sub)
    ) {
      return {
        userId: engineClaims.sub.toLowerCase(),
        tenantId: engineClaims.tenantId,
        role: engineClaims.role as PilotOpsRole,
      };
    }
  }

  return null;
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
  if (pgCode === '23505') {
    return { status: 409, code: 'CONFLICT', error: 'Record already exists' };
  }
  return { status: 500, code: 'INTERNAL_ERROR', error: 'Unable to complete database operation' };
}

function parseIsoTimestamp(val: unknown): string {
  if (val instanceof Date) return val.toISOString();
  return String(val ?? '');
}

function parseIsoDate(val: unknown): string {
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  const str = String(val ?? '');
  return str.length >= 10 ? str.slice(0, 10) : str;
}

function hasRoles(principal: PilotOpsPrincipal, allowed: readonly PilotOpsRole[]): boolean {
  return allowed.includes(principal.role);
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

  // Authenticate strictly via Bearer session token before any route logic
  const principal = await resolvePrincipal(req, ctx);
  if (!principal) {
    sendErr(res, 401, 'UNAUTHORIZED', 'Authentication required');
    return true;
  }

  const resource = segments[0];
  const rawId = segments[1];
  const txCtx = {
    tenantId: principal.tenantId,
    ...(ctx.txRole ? { role: ctx.txRole } : {}),
  };

  try {
    // -----------------------------------------------------------------------
    // 1. /api/v1/pilot-ops/dpdp-consents (L1/L2 — append-only)
    // -----------------------------------------------------------------------
    if (resource === 'dpdp-consents' && rawId === undefined) {
      if (method === 'GET') {
        if (!ctx.pool) {
          sendErr(res, 503, 'DB_UNAVAILABLE', 'Database persistence unavailable');
          return true;
        }
        const rows = await withTenantTx(ctx.pool, txCtx, async (client) => {
          if (principal.role === 'ADMIN') {
            const q = await client.query(
              `SELECT id, tenant_id, user_id, purpose, granted, request_type, locale, policy_version, created_at
               FROM atithi_product_v1.dpdp_consents
               ORDER BY created_at DESC
               LIMIT 100`
            );
            return q.rows;
          }
          const q = await client.query(
            `SELECT id, tenant_id, user_id, purpose, granted, request_type, locale, policy_version, created_at
             FROM atithi_product_v1.dpdp_consents
             WHERE user_id = $1
             ORDER BY created_at DESC
             LIMIT 100`,
            [principal.userId]
          );
          return q.rows;
        });
        const data: DpdpConsentRow[] = rows.map((r) => ({
          id: String(r.id),
          tenantId: String(r.tenant_id),
          userId: String(r.user_id),
          purpose: String(r.purpose),
          granted: Boolean(r.granted),
          requestType: r.request_type as DpdpConsentRow['requestType'],
          locale: r.locale as DpdpConsentRow['locale'],
          policyVersion: String(r.policy_version),
          createdAt: parseIsoTimestamp(r.created_at),
        }));
        sendOk(res, 200, data);
        return true;
      }

      if (method === 'POST') {
        const bodyRes = await readJsonBody(req);
        if (!bodyRes.ok) {
          sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
          return true;
        }
        const parsed = dpdpCreateSchema.safeParse(bodyRes.value);
        if (!parsed.success) {
          sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid DPDP consent payload');
          return true;
        }
        if (!ctx.pool) {
          sendErr(res, 503, 'DB_UNAVAILABLE', 'Database persistence unavailable');
          return true;
        }
        const id = crypto.randomUUID();
        const input = parsed.data;
        const row = await withTenantTx(ctx.pool, txCtx, async (client) => {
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
          return q.rows[0];
        });
        const data: DpdpConsentRow = {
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
        sendOk(res, 201, data);
        return true;
      }

      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }

    // -----------------------------------------------------------------------
    // 2. /api/v1/pilot-ops/worker-kyc (W-05 — masked last-4 ONLY)
    // -----------------------------------------------------------------------
    if (resource === 'worker-kyc' && rawId === undefined) {
      if (!hasRoles(principal, ['WORKER', 'AGENCY', 'ADMIN'])) {
        sendErr(res, 403, 'FORBIDDEN', 'Role not permitted to access worker KYC metadata');
        return true;
      }

      if (method === 'GET') {
        if (!ctx.pool) {
          sendErr(res, 503, 'DB_UNAVAILABLE', 'Database persistence unavailable');
          return true;
        }
        const rows = await withTenantTx(ctx.pool, txCtx, async (client) => {
          if (principal.role === 'WORKER') {
            const q = await client.query(
              `SELECT id, tenant_id, worker_user_id, doc_type, last4_masked, expiry_date, status, created_at, updated_at
               FROM atithi_product_v1.worker_kyc_docs
               WHERE worker_user_id = $1
               ORDER BY created_at DESC
               LIMIT 100`,
              [principal.userId]
            );
            return q.rows;
          }
          const q = await client.query(
            `SELECT id, tenant_id, worker_user_id, doc_type, last4_masked, expiry_date, status, created_at, updated_at
             FROM atithi_product_v1.worker_kyc_docs
             ORDER BY created_at DESC
             LIMIT 100`
          );
          return q.rows;
        });
        const data: WorkerKycDocRow[] = rows.map((r) => ({
          id: String(r.id),
          tenantId: String(r.tenant_id),
          workerUserId: String(r.worker_user_id),
          docType: r.doc_type as WorkerKycDocRow['docType'],
          last4Masked: String(r.last4_masked),
          expiryDate: parseIsoDate(r.expiry_date),
          status: r.status as WorkerKycDocRow['status'],
          createdAt: parseIsoTimestamp(r.created_at),
          updatedAt: parseIsoTimestamp(r.updated_at),
        }));
        sendOk(res, 200, data);
        return true;
      }

      if (method === 'POST') {
        const bodyRes = await readJsonBody(req);
        if (!bodyRes.ok) {
          sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
          return true;
        }
        // Fail-closed masked last-4 check before schema errors so all overlength/raw IDs return INVALID_MASKED_KYC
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
        const normalizedLast4 =
          input.docType === 'PAN' ? input.last4Masked.toUpperCase() : input.last4Masked;
        const targetWorkerId =
          principal.role === 'WORKER'
            ? principal.userId
            : (input.workerUserId ?? principal.userId).toLowerCase();
        const derivedStatus = deriveInitialKycStatus(input.expiryDate);

        if (!ctx.pool) {
          sendErr(res, 503, 'DB_UNAVAILABLE', 'Database persistence unavailable');
          return true;
        }
        const id = crypto.randomUUID();
        const row = await withTenantTx(ctx.pool, txCtx, async (client) => {
          const q = await client.query(
            `INSERT INTO atithi_product_v1.worker_kyc_docs
               (tenant_id, id, worker_user_id, doc_type, last4_masked, expiry_date, status)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             RETURNING id, tenant_id, worker_user_id, doc_type, last4_masked, expiry_date, status, created_at, updated_at`,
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
          return q.rows[0];
        });
        const data: WorkerKycDocRow = {
          id: String(row.id),
          tenantId: String(row.tenant_id),
          workerUserId: String(row.worker_user_id),
          docType: row.doc_type as WorkerKycDocRow['docType'],
          last4Masked: String(row.last4_masked),
          expiryDate: parseIsoDate(row.expiry_date),
          status: row.status as WorkerKycDocRow['status'],
          createdAt: parseIsoTimestamp(row.created_at),
          updatedAt: parseIsoTimestamp(row.updated_at),
        };
        sendOk(res, 201, data);
        return true;
      }

      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }

    // -----------------------------------------------------------------------
    // 3. /api/v1/pilot-ops/shift-alerts & /:id (W-10)
    // -----------------------------------------------------------------------
    if (resource === 'shift-alerts' && rawId === undefined) {
      if (method === 'GET') {
        if (!ctx.pool) {
          sendErr(res, 503, 'DB_UNAVAILABLE', 'Database persistence unavailable');
          return true;
        }
        const rows = await withTenantTx(ctx.pool, txCtx, async (client) => {
          if (principal.role === 'WORKER') {
            const q = await client.query(
              `SELECT id, tenant_id, worker_user_id, shift_ref, alert_type, eta_minutes, note, status, created_at, resolved_at
               FROM atithi_product_v1.shift_alerts
               WHERE worker_user_id = $1
               ORDER BY created_at DESC
               LIMIT 100`,
              [principal.userId]
            );
            return q.rows;
          }
          const q = await client.query(
            `SELECT id, tenant_id, worker_user_id, shift_ref, alert_type, eta_minutes, note, status, created_at, resolved_at
             FROM atithi_product_v1.shift_alerts
             ORDER BY created_at DESC
             LIMIT 100`
          );
          return q.rows;
        });
        const data: ShiftAlertRow[] = rows.map((r) => ({
          id: String(r.id),
          tenantId: String(r.tenant_id),
          workerUserId: String(r.worker_user_id),
          shiftRef: String(r.shift_ref),
          alertType: r.alert_type as ShiftAlertRow['alertType'],
          etaMinutes: r.eta_minutes === null ? null : Number(r.eta_minutes),
          note: r.note === null ? null : String(r.note),
          status: r.status as ShiftAlertRow['status'],
          createdAt: parseIsoTimestamp(r.created_at),
          resolvedAt: r.resolved_at === null ? null : parseIsoTimestamp(r.resolved_at),
        }));
        sendOk(res, 200, data);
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
        const parsed = shiftAlertCreateSchema.safeParse(bodyRes.value);
        if (!parsed.success) {
          sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid shift alert payload');
          return true;
        }
        if (!ctx.pool) {
          sendErr(res, 503, 'DB_UNAVAILABLE', 'Database persistence unavailable');
          return true;
        }
        const input = parsed.data;
        const id = crypto.randomUUID();
        const row = await withTenantTx(ctx.pool, txCtx, async (client) => {
          const q = await client.query(
            `INSERT INTO atithi_product_v1.shift_alerts
               (tenant_id, id, worker_user_id, shift_ref, alert_type, eta_minutes, note, status)
             VALUES ($1, $2, $3, $4, $5, $6, $7, 'OPEN')
             RETURNING id, tenant_id, worker_user_id, shift_ref, alert_type, eta_minutes, note, status, created_at, resolved_at`,
            [
              principal.tenantId,
              id,
              principal.userId,
              input.shiftRef.trim(),
              input.alertType,
              input.etaMinutes ?? null,
              input.note === undefined ? null : input.note,
            ]
          );
          return q.rows[0];
        });
        const data: ShiftAlertRow = {
          id: String(row.id),
          tenantId: String(row.tenant_id),
          workerUserId: String(row.worker_user_id),
          shiftRef: String(row.shift_ref),
          alertType: row.alert_type as ShiftAlertRow['alertType'],
          etaMinutes: row.eta_minutes === null ? null : Number(row.eta_minutes),
          note: row.note === null ? null : String(row.note),
          status: row.status as ShiftAlertRow['status'],
          createdAt: parseIsoTimestamp(row.created_at),
          resolvedAt: row.resolved_at === null ? null : parseIsoTimestamp(row.resolved_at),
        };
        sendOk(res, 201, data);
        return true;
      }

      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }

    if (resource === 'shift-alerts' && rawId !== undefined) {
      if (method !== 'PATCH') {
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
      if (!ctx.pool) {
        sendErr(res, 503, 'DB_UNAVAILABLE', 'Database persistence unavailable');
        return true;
      }
      const input = parsed.data;
      const result = await withTenantTx(ctx.pool, txCtx, async (client) => {
        const cur = await client.query(
          `SELECT status FROM atithi_product_v1.shift_alerts WHERE id = $1 FOR UPDATE`,
          [id]
        );
        if (cur.rows.length === 0) return { kind: 'not_found' as const };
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
           RETURNING id, tenant_id, worker_user_id, shift_ref, alert_type, eta_minutes, note, status, created_at, resolved_at`,
          [input.status, input.note ?? null, id]
        );
        return { kind: 'ok' as const, row: upd.rows[0] };
      });
      if (result.kind === 'not_found') {
        sendErr(res, 404, 'NOT_FOUND', 'Shift alert not found');
        return true;
      }
      if (result.kind === 'invalid_transition') {
        sendErr(res, 409, 'INVALID_STATUS_TRANSITION', 'Requested alert transition is not permitted');
        return true;
      }
      const r = result.row;
      const data: ShiftAlertRow = {
        id: String(r.id),
        tenantId: String(r.tenant_id),
        workerUserId: String(r.worker_user_id),
        shiftRef: String(r.shift_ref),
        alertType: r.alert_type as ShiftAlertRow['alertType'],
        etaMinutes: r.eta_minutes === null ? null : Number(r.eta_minutes),
        note: r.note === null ? null : String(r.note),
        status: r.status as ShiftAlertRow['status'],
        createdAt: parseIsoTimestamp(r.created_at),
        resolvedAt: r.resolved_at === null ? null : parseIsoTimestamp(r.resolved_at),
      };
      sendOk(res, 200, data);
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
        if (!ctx.pool) {
          sendErr(res, 503, 'DB_UNAVAILABLE', 'Database persistence unavailable');
          return true;
        }
        const rows = await withTenantTx(ctx.pool, txCtx, async (client) => {
          const q = await client.query(
            `SELECT id, tenant_id, worker_label_masked, role_name, priority_rank, availability_status, swap_reason, updated_at
             FROM atithi_product_v1.agency_standby_pool
             ORDER BY priority_rank ASC, updated_at DESC
             LIMIT 100`
          );
          return q.rows;
        });
        const data: StandbyPoolRow[] = rows.map((r) => ({
          id: String(r.id),
          tenantId: String(r.tenant_id),
          workerLabelMasked: String(r.worker_label_masked),
          roleName: String(r.role_name),
          priorityRank: Number(r.priority_rank),
          availabilityStatus: r.availability_status as StandbyPoolRow['availabilityStatus'],
          swapReason: r.swap_reason === null ? null : String(r.swap_reason),
          updatedAt: parseIsoTimestamp(r.updated_at),
        }));
        sendOk(res, 200, data);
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
        const parsed = standbyCreateSchema.safeParse(bodyRes.value);
        if (!parsed.success) {
          sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid standby pool payload');
          return true;
        }
        if (!ctx.pool) {
          sendErr(res, 503, 'DB_UNAVAILABLE', 'Database persistence unavailable');
          return true;
        }
        const input = parsed.data;
        const id = crypto.randomUUID();
        const row = await withTenantTx(ctx.pool, txCtx, async (client) => {
          const q = await client.query(
            `INSERT INTO atithi_product_v1.agency_standby_pool
               (tenant_id, id, worker_label_masked, role_name, priority_rank, availability_status, swap_reason)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             RETURNING id, tenant_id, worker_label_masked, role_name, priority_rank, availability_status, swap_reason, updated_at`,
            [
              principal.tenantId,
              id,
              input.workerLabelMasked.trim(),
              input.roleName.trim(),
              input.priorityRank,
              input.availabilityStatus ?? 'READY',
              input.swapReason === undefined ? null : input.swapReason,
            ]
          );
          return q.rows[0];
        });
        const data: StandbyPoolRow = {
          id: String(row.id),
          tenantId: String(row.tenant_id),
          workerLabelMasked: String(row.worker_label_masked),
          roleName: String(row.role_name),
          priorityRank: Number(row.priority_rank),
          availabilityStatus: row.availability_status as StandbyPoolRow['availabilityStatus'],
          swapReason: row.swap_reason === null ? null : String(row.swap_reason),
          updatedAt: parseIsoTimestamp(row.updated_at),
        };
        sendOk(res, 201, data);
        return true;
      }

      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }

    if (resource === 'standby-pool' && rawId !== undefined) {
      if (method !== 'PATCH') {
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
      if (!ctx.pool) {
        sendErr(res, 503, 'DB_UNAVAILABLE', 'Database persistence unavailable');
        return true;
      }
      const row = await withTenantTx(ctx.pool, txCtx, async (client) => {
        const upd = await client.query(
          `UPDATE atithi_product_v1.agency_standby_pool
           SET availability_status = COALESCE($1, availability_status),
               priority_rank = COALESCE($2, priority_rank),
               swap_reason = CASE WHEN $3::boolean THEN $4 ELSE swap_reason END,
               updated_at = now()
           WHERE id = $5
           RETURNING id, tenant_id, worker_label_masked, role_name, priority_rank, availability_status, swap_reason, updated_at`,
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
      const data: StandbyPoolRow = {
        id: String(row.id),
        tenantId: String(row.tenant_id),
        workerLabelMasked: String(row.worker_label_masked),
        roleName: String(row.role_name),
        priorityRank: Number(row.priority_rank),
        availabilityStatus: row.availability_status as StandbyPoolRow['availabilityStatus'],
        swapReason: row.swap_reason === null ? null : String(row.swap_reason),
        updatedAt: parseIsoTimestamp(row.updated_at),
      };
      sendOk(res, 200, data);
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
