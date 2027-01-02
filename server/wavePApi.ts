/**
 * AtithiOps V14.67 — Wave P Core Operating Loop API
 * (`B2`, `B7`, `B8`, `A-02`, `B-03`, `C9`) mounted under `/api/v1/core-ops/*`.
 *
 * Security & Compliance Guarantees:
 *   - PACK-W96 cookie-auth parity: `authenticateProductRequest` (HttpOnly `__Host-ao_session` cookie +
 *     strict same-Origin/CSRF on mutations -> 403, Bearer fallback); missing/invalid/revoked -> 401.
 *   - 60s TTL restricted DB role guard (`!rolsuper && !rolbypassrls` -> 503 DB_ROLE_UNSAFE).
 *   - Forced-RLS tenant-scoped transactions (`withTenantTx`).
 *   - Strict RBAC & maker-checker:
 *       * POST /bookings                  -> BUYER (property-scoped) or ADMIN; AGENCY/WORKER -> 403.
 *       * GET/POST /overtime, PATCH /:id  -> BUYER/AGENCY/ADMIN (WORKER -> 403); approve/reject ADMIN or owning BUYER, no self-approval (403), row_version lock (409 VERSION_CONFLICT), terminal once decided (409 ALREADY_DECIDED).
 *       * GET/POST /corrections, PATCH /:id -> BUYER/AGENCY/ADMIN (WORKER -> 403); approve/reject ADMIN or owning BUYER, maker-checker (403 SELF_APPROVAL_FORBIDDEN), row_version lock (409 VERSION_CONFLICT), terminal once decided (409 ALREADY_DECIDED).
 *       * GET/POST /roster-imports        -> AGENCY/ADMIN (BUYER/WORKER -> 403); max 500 rows, strict positive allowlist /^[A-Z]{2,4}-[0-9A-F]{4,6}$/, inserts valid masked aliases into agency_standby_pool + append-only roster_import_batches row in the same forced-RLS tx.
 *       * GET/POST /buyer-delegations, PATCH /:id -> BUYER (own only) / ADMIN; AGENCY/WORKER -> 403; row_version lock.
 *       * GET/POST /agency-permissions, PATCH /:id -> AGENCY (own only) / ADMIN; BUYER/WORKER -> 403; row_version lock.
 *   - Microsecond-safe keyset cursors (`created_at::text`).
 *   - ZERO raw Aadhaar/PAN/OTP/phone/email/exact GPS (`containsWavePPii`).
 *   - ₹0 worker fee forever; ZERO worker wallets.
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

const WAVE_P_PREFIX = '/api/v1/core-ops/';
const MAX_BODY_BYTES = 16 * 1024;
const MAX_ROSTER_BODY_BYTES = 128 * 1024;
const MAX_ROSTER_ROWS = 500;
const CONTROL_CHARS_REGEX = /[\u0000-\u001F\u007F]/;
const EMAIL_REGEX = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const EXACT_GPS_PAIR_REGEX = /-?\d{1,3}\.\d{3,}\s*,\s*-?\d{1,3}\.\d{3,}/;
export const MASKED_ALIAS_REGEX = /^[A-Z]{2,4}-[0-9A-F]{4,6}$/;
const ROLE_CODE_REGEX = /^[A-Z0-9_-]{1,40}$/;

export const WAVE_P_DB_ROLE_CACHE_TTL_MS = 60_000;

export const DECISION_STATUSES = ['APPROVED', 'REJECTED'] as const;
export type DecisionStatus = (typeof DECISION_STATUSES)[number];

export const CORRECTION_FIELDS = ['HEADCOUNT', 'SHIFT_TIME', 'ROLE_CODE', 'TITLE'] as const;
export type CorrectionField = (typeof CORRECTION_FIELDS)[number];

export const BUYER_DELEGATION_SCOPES = [
  'CREATE_EVENT',
  'VIEW_QUOTES',
  'APPROVE_OVERTIME',
  'GATE_QR',
] as const;
export type BuyerDelegationScope = (typeof BUYER_DELEGATION_SCOPES)[number];

export const AGENCY_PERMISSION_SCOPES = [
  'MANAGE_ROSTER',
  'SUBMIT_QUOTES',
  'STANDBY_DESK',
  'COMPLIANCE_READ',
] as const;
export type AgencyPermissionScope = (typeof AGENCY_PERMISSION_SCOPES)[number];

export interface WavePApiContext {
  pool: QueryablePool | null;
  productApiCtx: ProductApiContext;
  txRole?: 'app_runtime';
}

interface WavePPrincipal {
  userId: string;
  tenantId: string;
  role: ProductRole;
}

const verifiedRoleCache = new WeakMap<
  QueryablePool,
  { isSafe: boolean; checkedAtMs: number }
>();

export function clearWavePRestrictedDbRoleCacheForPool(pool: QueryablePool): void {
  verifiedRoleCache.delete(pool);
}

export function containsWavePPii(raw: string): boolean {
  return (
    CONTROL_CHARS_REGEX.test(raw) ||
    containsObviousRawPii(raw) ||
    EMAIL_REGEX.test(raw) ||
    EXACT_GPS_PAIR_REGEX.test(raw)
  );
}

export function isValidMaskedAlias(value: string): boolean {
  return MASKED_ALIAS_REGEX.test(value);
}

const uuidSchema = z.string().check(z.refine((v) => STRICT_UUID_REGEX.test(v)));

const isoTimestampSchema = z.string().check(
  z.refine((v) => {
    if (CONTROL_CHARS_REGEX.test(v)) return false;
    const ms = Date.parse(v);
    return Number.isFinite(ms);
  })
);

const createBookingSchema = z.object({
  title: z.string().check(z.minLength(3), z.maxLength(120)),
  roleCode: z.string().check(z.minLength(1), z.maxLength(40)),
  headcount: z.number().check(z.int(), z.minimum(1), z.maximum(500)),
  startsAt: isoTimestampSchema,
  endsAt: isoTimestampSchema,
  propertyId: z.optional(uuidSchema),
  buyerUserId: z.optional(uuidSchema),
});

const createOvertimeSchema = z.object({
  bookingId: uuidSchema,
  extraMinutes: z.number().check(z.int(), z.minimum(1), z.maximum(480)),
  breakMinutes: z.optional(z.number().check(z.int(), z.minimum(0), z.maximum(120))),
  reason: z.string().check(z.minLength(1), z.maxLength(250)),
});

const decideSchema = z.object({
  status: z.enum(DECISION_STATUSES),
  expectedRowVersion: z.number().check(z.int(), z.minimum(1)),
});

const createCorrectionSchema = z.object({
  bookingId: uuidSchema,
  fieldName: z.enum(CORRECTION_FIELDS),
  proposedValue: z.string().check(z.minLength(1), z.maxLength(120)),
  reason: z.string().check(z.minLength(1), z.maxLength(250)),
});

const rosterImportSchema = z.object({
  agencyUserId: z.optional(uuidSchema),
  rows: z.array(z.unknown()).check(z.minLength(1), z.maxLength(MAX_ROSTER_ROWS)),
});

const createBuyerDelegationSchema = z.object({
  ownerBuyerUserId: z.optional(uuidSchema),
  delegateLabelMasked: z.string().check(z.refine((v) => MASKED_ALIAS_REGEX.test(v))),
  permissionScope: z.enum(BUYER_DELEGATION_SCOPES),
  active: z.optional(z.boolean()),
});

const patchBuyerDelegationSchema = z.object({
  expectedRowVersion: z.number().check(z.int(), z.minimum(1)),
  permissionScope: z.optional(z.enum(BUYER_DELEGATION_SCOPES)),
  active: z.optional(z.boolean()),
});

const createAgencyPermissionSchema = z.object({
  agencyUserId: z.optional(uuidSchema),
  staffLabelMasked: z.string().check(z.refine((v) => MASKED_ALIAS_REGEX.test(v))),
  permissionScope: z.enum(AGENCY_PERMISSION_SCOPES),
  active: z.optional(z.boolean()),
});

const patchAgencyPermissionSchema = z.object({
  expectedRowVersion: z.number().check(z.int(), z.minimum(1)),
  permissionScope: z.optional(z.enum(AGENCY_PERMISSION_SCOPES)),
  active: z.optional(z.boolean()),
});

function makeCreatedAtAllowlist(alias: string): Readonly<Record<string, KeysetColumnSpec>> {
  return {
    createdAt: { sqlExpr: `${alias}.created_at`, pgType: 'timestamptz', defaultDir: 'desc' },
  };
}

const OT_SORT_ALLOWLIST = makeCreatedAtAllowlist('ot');
const CORR_SORT_ALLOWLIST = makeCreatedAtAllowlist('bc');
const ROSTER_SORT_ALLOWLIST = makeCreatedAtAllowlist('rb');
const DELEGATION_SORT_ALLOWLIST = makeCreatedAtAllowlist('bd');
const AGENCY_PERM_SORT_ALLOWLIST = makeCreatedAtAllowlist('ap');

class KeysetCursorError extends Error {
  constructor() {
    super('Invalid pagination cursor');
  }
}

class PayloadTooLargeError extends Error {
  constructor() {
    super('Request body too large');
  }
}

class InvalidJsonError extends Error {
  constructor() {
    super('Invalid JSON payload');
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
  req: IncomingMessage,
  maxBytes = MAX_BODY_BYTES
): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new PayloadTooLargeError();
    }
    chunks.push(buf);
  }
  if (total === 0) throw new InvalidJsonError();
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new InvalidJsonError();
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new InvalidJsonError();
  }
  return parsed as Record<string, unknown>;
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
  ctx: WavePApiContext
): Promise<WavePPrincipal | null> {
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
  if (cached && now - cached.checkedAtMs < WAVE_P_DB_ROLE_CACHE_TTL_MS) {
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
          console.warn(`[wavePApi] DB role check ROLLBACK failed code=${safeCode}`);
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
  ctx: WavePApiContext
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
  if (typeof err === 'object' && err && 'code' in err && err.code === '23514' &&
      'constraint' in err && err.constraint === 'wave_c_booking_quota') {
    return { status: 409, code: 'QUOTA_EXCEEDED', error: 'Tenant booking quota exceeded' };
  }
  const pgCode =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code ?? '')
      : '';
  if (pgCode === '23505') return { status: 409, code: 'CONFLICT', error: 'Record already exists' };
  if (pgCode === '23503') {
    return { status: 400, code: 'INVALID_REFERENCE', error: 'Referenced record not found in tenant' };
  }
  if (pgCode === '23514' || pgCode === '22P02') {
    return { status: 400, code: 'VALIDATION_FAILED', error: 'Input failed database constraint check' };
  }
  return { status: 500, code: 'INTERNAL_ERROR', error: 'Database operation failed' };
}

function formatBookingRow(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    tenantId: String(r.tenant_id),
    buyerUserId: String(r.buyer_user_id),
    propertyId: String(r.property_id),
    title: String(r.title),
    roleCode: String(r.role_code),
    headcount: Number(r.headcount),
    startsAt: String(r.starts_at_text),
    endsAt: String(r.ends_at_text),
    status: String(r.status),
    rowVersion: Number(r.row_version),
    createdAt: String(r.created_at_text),
  };
}

function formatOvertimeRow(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    tenantId: String(r.tenant_id),
    bookingId: String(r.booking_id),
    requestedByUserId: String(r.requested_by_user_id),
    extraMinutes: Number(r.extra_minutes),
    breakMinutes: Number(r.break_minutes),
    reason: String(r.reason),
    status: String(r.status) as 'SUBMITTED' | 'APPROVED' | 'REJECTED',
    approvedByUserId: r.approved_by_user_id == null ? null : String(r.approved_by_user_id),
    rowVersion: Number(r.row_version),
    createdAt: String(r.created_at_text),
    updatedAt: String(r.updated_at_text),
  };
}

function formatCorrectionRow(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    tenantId: String(r.tenant_id),
    bookingId: String(r.booking_id),
    requestedByUserId: String(r.requested_by_user_id),
    fieldName: String(r.field_name) as CorrectionField,
    proposedValue: String(r.proposed_value),
    reason: String(r.reason),
    status: String(r.status) as 'SUBMITTED' | 'APPROVED' | 'REJECTED',
    decidedByUserId: r.decided_by_user_id == null ? null : String(r.decided_by_user_id),
    rowVersion: Number(r.row_version),
    createdAt: String(r.created_at_text),
    updatedAt: String(r.updated_at_text),
  };
}

function formatRosterBatchRow(r: Record<string, unknown>) {
  const aliasesRaw = r.accepted_aliases;
  const acceptedAliases = Array.isArray(aliasesRaw)
    ? aliasesRaw.map((v) => String(v))
    : [];
  return {
    id: String(r.id),
    tenantId: String(r.tenant_id),
    agencyUserId: String(r.agency_user_id),
    totalRows: Number(r.total_rows),
    acceptedRows: Number(r.accepted_rows),
    rejectedRows: Number(r.rejected_rows),
    acceptedAliases,
    status: String(r.status) as 'COMPLETED' | 'PARTIAL',
    createdAt: String(r.created_at_text),
  };
}

function formatBuyerDelegationRow(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    tenantId: String(r.tenant_id),
    ownerBuyerUserId: String(r.owner_buyer_user_id),
    delegateLabelMasked: String(r.delegate_label_masked),
    permissionScope: String(r.permission_scope) as BuyerDelegationScope,
    active: Boolean(r.active),
    rowVersion: Number(r.row_version),
    createdAt: String(r.created_at_text),
    updatedAt: String(r.updated_at_text),
  };
}

function formatAgencyPermissionRow(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    tenantId: String(r.tenant_id),
    agencyUserId: String(r.agency_user_id),
    staffLabelMasked: String(r.staff_label_masked),
    permissionScope: String(r.permission_scope) as AgencyPermissionScope,
    active: Boolean(r.active),
    rowVersion: Number(r.row_version),
    createdAt: String(r.created_at_text),
    updatedAt: String(r.updated_at_text),
  };
}

export async function handleWavePRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: WavePApiContext
): Promise<boolean> {
  const rawUrl = req.url ?? '/';
  const parsed = new URL(rawUrl, 'http://127.0.0.1');
  const pathname = parsed.pathname;
  if (!pathname.startsWith(WAVE_P_PREFIX)) return false;

  const method = (req.method ?? 'GET').toUpperCase();
  const subpath = pathname.slice(WAVE_P_PREFIX.length);

  const overtimeItemMatch = /^overtime\/([^/]+)$/.exec(subpath);
  const correctionItemMatch = /^corrections\/([^/]+)$/.exec(subpath);
  const delegationItemMatch = /^buyer-delegations\/([^/]+)$/.exec(subpath);
  const agencyPermItemMatch = /^agency-permissions\/([^/]+)$/.exec(subpath);

  const isBookings = subpath === 'bookings';
  const isOvertime = subpath === 'overtime';
  const isOvertimeItem = Boolean(overtimeItemMatch);
  const isCorrections = subpath === 'corrections';
  const isCorrectionItem = Boolean(correctionItemMatch);
  const isRosterImports = subpath === 'roster-imports';
  const isBuyerDelegations = subpath === 'buyer-delegations';
  const isBuyerDelegationItem = Boolean(delegationItemMatch);
  const isAgencyPermissions = subpath === 'agency-permissions';
  const isAgencyPermissionItem = Boolean(agencyPermItemMatch);

  if (
    !isBookings &&
    !isOvertime &&
    !isOvertimeItem &&
    !isCorrections &&
    !isCorrectionItem &&
    !isRosterImports &&
    !isBuyerDelegations &&
    !isBuyerDelegationItem &&
    !isAgencyPermissions &&
    !isAgencyPermissionItem
  ) {
    sendErr(res, 404, 'NOT_FOUND', 'Core ops endpoint not found');
    return true;
  }

  if (isBookings && method !== 'POST') {
    setMethodAllowHeader(res, ['POST']); // RFC 9110 15.5.6
    sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only POST is supported for /bookings');
    return true;
  }
  if ((isOvertime || isCorrections || isRosterImports || isBuyerDelegations || isAgencyPermissions) && method !== 'GET' && method !== 'POST') {
    setMethodAllowHeader(res, ['GET', 'POST']); // RFC 9110 15.5.6
    sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET and POST are supported');
    return true;
  }
  if ((isOvertimeItem || isCorrectionItem || isBuyerDelegationItem || isAgencyPermissionItem) && method !== 'PATCH') {
    setMethodAllowHeader(res, ['PATCH']); // RFC 9110 15.5.6
    sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only PATCH is supported');
    return true;
  }

  const principal = await resolveProductPrincipal(req, res, ctx);
  if (!principal) {
    // Response (401 or 403 CSRF/Origin) already written by resolveProductPrincipal.
    return true;
  }

  // ── POST /api/v1/core-ops/bookings (`B2`) ─────────────────────────────────
  if (isBookings) {
    if (principal.role !== 'BUYER' && principal.role !== 'ADMIN') {
      sendErr(res, 403, 'FORBIDDEN', 'Only BUYER or ADMIN may create bookings');
      return true;
    }
    let body: Record<string, unknown>;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      if (err instanceof PayloadTooLargeError) {
        sendErr(res, 413, 'PAYLOAD_TOO_LARGE', err.message);
      } else {
        sendErr(res, 400, 'INVALID_JSON', 'Request body must be a valid JSON object');
      }
      return true;
    }

    const parsedBody = createBookingSchema.safeParse(body);
    if (!parsedBody.success) {
      sendErr(res, 400, 'VALIDATION_FAILED', 'Invalid booking payload');
      return true;
    }
    const input = parsedBody.data;
    const title = input.title.trim();
    const roleCode = input.roleCode.trim().toUpperCase();
    if (title.length < 3 || title.length > 120 || containsWavePPii(title)) {
      sendErr(res, 400, 'PII_OR_INVALID_TEXT', 'title must be 3–120 chars without raw PII, email, or GPS');
      return true;
    }
    if (!ROLE_CODE_REGEX.test(roleCode) || containsWavePPii(roleCode)) {
      sendErr(res, 400, 'VALIDATION_FAILED', 'roleCode must match /^[A-Z0-9_-]{1,40}$/');
      return true;
    }
    const startMs = Date.parse(input.startsAt);
    const endMs = Date.parse(input.endsAt);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
      sendErr(res, 400, 'INVALID_TIME_RANGE', 'endsAt must be strictly after startsAt');
      return true;
    }
    if (principal.role !== 'ADMIN' && input.buyerUserId && input.buyerUserId.toLowerCase() !== principal.userId) {
      sendErr(res, 403, 'FORBIDDEN', 'Cannot create booking for another buyer');
      return true;
    }

    const pool = await requireSafePool(res, ctx);
    if (!pool) return true;

    try {
      const outcome = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (c) => {
          const targetBuyerId =
            principal.role === 'ADMIN' && input.buyerUserId
              ? input.buyerUserId.toLowerCase()
              : principal.userId;

          const userRes = await c.query(
            `SELECT property_id FROM atithi_product_v1.users WHERE tenant_id = $1 AND id = $2 LIMIT 1`,
            [principal.tenantId, targetBuyerId]
          );
          if (userRes.rows.length === 0) {
            return { kind: 'ERR' as const, status: 400, code: 'INVALID_REFERENCE', error: 'Buyer user not found in tenant' };
          }
          const userPropId = userRes.rows[0]?.property_id
            ? String(userRes.rows[0].property_id).toLowerCase()
            : null;

          let resolvedPropertyId: string | null = null;
          if (principal.role === 'ADMIN') {
            resolvedPropertyId = input.propertyId ? input.propertyId.toLowerCase() : userPropId;
            if (!resolvedPropertyId) {
              return { kind: 'ERR' as const, status: 400, code: 'PROPERTY_ID_REQUIRED', error: 'propertyId is required when buyer has no assigned property' };
            }
          } else {
            if (!userPropId) {
              return { kind: 'ERR' as const, status: 403, code: 'PROPERTY_NOT_ASSIGNED', error: 'Buyer account has no assigned property' };
            }
            if (input.propertyId && input.propertyId.toLowerCase() !== userPropId) {
              return { kind: 'ERR' as const, status: 403, code: 'PROPERTY_MISMATCH', error: 'propertyId must match buyer assigned property' };
            }
            resolvedPropertyId = userPropId;
          }

          const bookingId = crypto.randomUUID();
          const ins = await c.query(
            `INSERT INTO atithi_product_v1.bookings
               (tenant_id, id, buyer_user_id, property_id, title, role_code, headcount, starts_at, ends_at, status, row_version)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8::timestamptz, $9::timestamptz, 'OPEN', 1)
             RETURNING id, tenant_id, buyer_user_id, property_id, title, role_code, headcount,
                       starts_at::text AS starts_at_text, ends_at::text AS ends_at_text,
                       status, row_version, created_at::text AS created_at_text`,
            [
              principal.tenantId,
              bookingId,
              targetBuyerId,
              resolvedPropertyId,
              title,
              roleCode,
              input.headcount,
              new Date(startMs).toISOString(),
              new Date(endMs).toISOString(),
            ]
          );
          return { kind: 'OK' as const, booking: formatBookingRow(ins.rows[0] as Record<string, unknown>) };
        }
      );

      if (outcome.kind === 'ERR') {
        sendErr(res, outcome.status, outcome.code, outcome.error);
      } else {
        sendOk(res, 201, { source: 'PG16_LIVE' as const, booking: outcome.booking });
      }
    } catch (err) {
      const mapped = mapPgError(err);
      sendErr(res, mapped.status, mapped.code, mapped.error);
    }
    return true;
  }

  // ── /api/v1/core-ops/overtime (`B7`) ──────────────────────────────────────
  if (isOvertime) {
    if (principal.role === 'WORKER') {
      sendErr(res, 403, 'FORBIDDEN', 'Worker role cannot access overtime adjustments');
      return true;
    }

    if (method === 'GET') {
      const keyset = parseKeysetParams(parsed.searchParams, OT_SORT_ALLOWLIST, 'createdAt');
      if (!keyset.ok) {
        sendErr(res, 400, keyset.code, keyset.error);
        return true;
      }
      const limit = Math.min(keyset.params.limit, 50);
      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      try {
        const result = await withTenantTx(
          pool,
          { tenantId: principal.tenantId, role: ctx.txRole },
          async (c) => {
            const baseValues: unknown[] = [principal.tenantId];
            const conds: string[] = ['ot.tenant_id = $1'];
            if (principal.role === 'BUYER') {
              baseValues.push(principal.userId);
              conds.push(`b.buyer_user_id = $${baseValues.length}`);
            } else if (principal.role === 'AGENCY') {
              baseValues.push(principal.userId);
              conds.push(`ot.requested_by_user_id = $${baseValues.length}`);
            }
            const clause = buildKeysetClause(keyset.params, 'ot.id', baseValues.length + 1);
            if (clause.predicateSql && clause.predicateSql !== 'TRUE') {
              conds.push(clause.predicateSql);
            }
            const q = await runKeysetQuery(Boolean(keyset.params.cursor), () =>
              c.query(
                `SELECT ot.id, ot.tenant_id, ot.booking_id, ot.requested_by_user_id,
                        ot.extra_minutes, ot.break_minutes, ot.reason, ot.status,
                        ot.approved_by_user_id, ot.row_version,
                        ot.created_at::text AS created_at_text,
                        ot.updated_at::text AS updated_at_text
                 FROM atithi_product_v1.overtime_adjustments ot
                 JOIN atithi_product_v1.bookings b
                   ON b.tenant_id = ot.tenant_id AND b.id = ot.booking_id
                 WHERE ${conds.join(' AND ')}
                 ${clause.orderBySql}
                 LIMIT $${baseValues.length + clause.values.length + 1}`,
                [...baseValues, ...clause.values, limit + 1]
              )
            );
            const hasMore = q.rows.length > limit;
            const page = hasMore ? q.rows.slice(0, limit) : q.rows;
            const last = page[page.length - 1] as Record<string, unknown> | undefined;
            const nextCursor =
              hasMore && last
                ? encodeKeysetCursor(keyset.params.sortKey, String(last.created_at_text ?? ''), String(last.id))
                : null;
            return {
              source: 'PG16_LIVE' as const,
              items: page.map((r) => formatOvertimeRow(r as Record<string, unknown>)),
              nextCursor,
            };
          }
        );
        sendOk(res, 200, result);
      } catch (err) {
        if (err instanceof KeysetCursorError) {
          sendErr(res, 400, 'INVALID_CURSOR', err.message);
        } else {
          const mapped = mapPgError(err);
          sendErr(res, mapped.status, mapped.code, mapped.error);
        }
      }
      return true;
    }

    // POST /overtime
    let body: Record<string, unknown>;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      sendErr(res, err instanceof PayloadTooLargeError ? 413 : 400, err instanceof PayloadTooLargeError ? 'PAYLOAD_TOO_LARGE' : 'INVALID_JSON', 'Invalid JSON body');
      return true;
    }
    const parsedBody = createOvertimeSchema.safeParse(body);
    if (!parsedBody.success) {
      sendErr(res, 400, 'VALIDATION_FAILED', 'Invalid overtime adjustment payload');
      return true;
    }
    const input = parsedBody.data;
    const reason = input.reason.trim();
    if (reason.length < 1 || reason.length > 250 || containsWavePPii(reason)) {
      sendErr(res, 400, 'PII_OR_INVALID_TEXT', 'reason must not contain control chars, raw PII, email, or GPS');
      return true;
    }

    const pool = await requireSafePool(res, ctx);
    if (!pool) return true;

    try {
      const outcome = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (c) => {
          const bRes = await c.query(
            `SELECT buyer_user_id FROM atithi_product_v1.bookings WHERE tenant_id = $1 AND id = $2 LIMIT 1`,
            [principal.tenantId, input.bookingId.toLowerCase()]
          );
          if (bRes.rows.length === 0) {
            return { kind: 'NOT_FOUND' as const };
          }
          if (
            principal.role === 'BUYER' &&
            String(bRes.rows[0].buyer_user_id).toLowerCase() !== principal.userId
          ) {
            return { kind: 'FORBIDDEN' as const };
          }
          const ins = await c.query(
            `INSERT INTO atithi_product_v1.overtime_adjustments
               (tenant_id, booking_id, requested_by_user_id, extra_minutes, break_minutes, reason, status, row_version)
             VALUES ($1, $2, $3, $4, $5, $6, 'SUBMITTED', 1)
             RETURNING id, tenant_id, booking_id, requested_by_user_id,
                       extra_minutes, break_minutes, reason, status, approved_by_user_id, row_version,
                       created_at::text AS created_at_text, updated_at::text AS updated_at_text`,
            [
              principal.tenantId,
              input.bookingId.toLowerCase(),
              principal.userId,
              input.extraMinutes,
              input.breakMinutes ?? 0,
              reason,
            ]
          );
          return { kind: 'OK' as const, item: formatOvertimeRow(ins.rows[0] as Record<string, unknown>) };
        }
      );
      if (outcome.kind === 'NOT_FOUND') {
        sendErr(res, 404, 'NOT_FOUND', 'Booking not found in tenant');
      } else if (outcome.kind === 'FORBIDDEN') {
        sendErr(res, 403, 'FORBIDDEN', 'Cannot request overtime for another buyer booking');
      } else {
        sendOk(res, 201, { source: 'PG16_LIVE' as const, item: outcome.item });
      }
    } catch (err) {
      const mapped = mapPgError(err);
      sendErr(res, mapped.status, mapped.code, mapped.error);
    }
    return true;
  }

  // ── PATCH /api/v1/core-ops/overtime/:id (`B7`) ────────────────────────────
  if (isOvertimeItem && overtimeItemMatch) {
    if (principal.role !== 'BUYER' && principal.role !== 'ADMIN') {
      sendErr(res, 403, 'FORBIDDEN', 'Only ADMIN or owning BUYER may decide overtime adjustments');
      return true;
    }
    const itemId = overtimeItemMatch[1];
    if (!STRICT_UUID_REGEX.test(itemId)) {
      sendErr(res, 400, 'INVALID_ID', 'Overtime adjustment ID must be a valid UUID');
      return true;
    }
    let body: Record<string, unknown>;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      sendErr(res, err instanceof PayloadTooLargeError ? 413 : 400, err instanceof PayloadTooLargeError ? 'PAYLOAD_TOO_LARGE' : 'INVALID_JSON', 'Invalid JSON body');
      return true;
    }
    const parsedBody = decideSchema.safeParse(body);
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
          const cur = await c.query(
            `SELECT ot.id, ot.requested_by_user_id, ot.status, ot.row_version, b.buyer_user_id
             FROM atithi_product_v1.overtime_adjustments ot
             JOIN atithi_product_v1.bookings b
               ON b.tenant_id = ot.tenant_id AND b.id = ot.booking_id
             WHERE ot.tenant_id = $1 AND ot.id = $2
             FOR UPDATE`,
            [principal.tenantId, itemId.toLowerCase()]
          );
          if (cur.rows.length === 0) return { kind: 'NOT_FOUND' as const };
          const row = cur.rows[0];
          if (
            principal.role === 'BUYER' &&
            String(row.buyer_user_id).toLowerCase() !== principal.userId
          ) {
            return { kind: 'FORBIDDEN' as const };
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
          const upd = await c.query(
            `UPDATE atithi_product_v1.overtime_adjustments
             SET status = $3,
                 approved_by_user_id = $4,
                 row_version = row_version + 1,
                 updated_at = now()
             WHERE tenant_id = $1 AND id = $2 AND status = 'SUBMITTED' AND row_version = $5
             RETURNING id, tenant_id, booking_id, requested_by_user_id,
                       extra_minutes, break_minutes, reason, status, approved_by_user_id, row_version,
                       created_at::text AS created_at_text, updated_at::text AS updated_at_text`,
            [
              principal.tenantId,
              itemId.toLowerCase(),
              parsedBody.data.status,
              principal.userId,
              parsedBody.data.expectedRowVersion,
            ]
          );
          if (upd.rows.length === 0) return { kind: 'VERSION_CONFLICT' as const };
          return { kind: 'OK' as const, item: formatOvertimeRow(upd.rows[0] as Record<string, unknown>) };
        }
      );
      if (outcome.kind === 'NOT_FOUND') sendErr(res, 404, 'NOT_FOUND', 'Overtime adjustment not found');
      else if (outcome.kind === 'FORBIDDEN') sendErr(res, 403, 'FORBIDDEN', 'Only owning BUYER or ADMIN may decide');
      else if (outcome.kind === 'SELF_APPROVAL') sendErr(res, 403, 'SELF_APPROVAL_FORBIDDEN', 'Requester cannot self-approve overtime');
      else if (outcome.kind === 'ALREADY_DECIDED') sendErr(res, 409, 'ALREADY_DECIDED', 'Overtime adjustment is already finalized');
      else if (outcome.kind === 'VERSION_CONFLICT') sendErr(res, 409, 'VERSION_CONFLICT', 'Row version mismatch; refresh and retry');
      else sendOk(res, 200, { source: 'PG16_LIVE' as const, item: outcome.item });
    } catch (err) {
      const mapped = mapPgError(err);
      sendErr(res, mapped.status, mapped.code, mapped.error);
    }
    return true;
  }

  // ── /api/v1/core-ops/corrections (`B8`) ───────────────────────────────────
  if (isCorrections) {
    if (principal.role === 'WORKER') {
      sendErr(res, 403, 'FORBIDDEN', 'Worker role cannot access booking corrections');
      return true;
    }

    if (method === 'GET') {
      const keyset = parseKeysetParams(parsed.searchParams, CORR_SORT_ALLOWLIST, 'createdAt');
      if (!keyset.ok) {
        sendErr(res, 400, keyset.code, keyset.error);
        return true;
      }
      const limit = Math.min(keyset.params.limit, 50);
      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      try {
        const result = await withTenantTx(
          pool,
          { tenantId: principal.tenantId, role: ctx.txRole },
          async (c) => {
            const baseValues: unknown[] = [principal.tenantId];
            const conds: string[] = ['bc.tenant_id = $1'];
            if (principal.role === 'BUYER') {
              baseValues.push(principal.userId);
              conds.push(`b.buyer_user_id = $${baseValues.length}`);
            } else if (principal.role === 'AGENCY') {
              baseValues.push(principal.userId);
              conds.push(`bc.requested_by_user_id = $${baseValues.length}`);
            }
            const clause = buildKeysetClause(keyset.params, 'bc.id', baseValues.length + 1);
            if (clause.predicateSql && clause.predicateSql !== 'TRUE') {
              conds.push(clause.predicateSql);
            }
            const q = await runKeysetQuery(Boolean(keyset.params.cursor), () =>
              c.query(
                `SELECT bc.id, bc.tenant_id, bc.booking_id, bc.requested_by_user_id,
                        bc.field_name, bc.proposed_value, bc.reason, bc.status,
                        bc.decided_by_user_id, bc.row_version,
                        bc.created_at::text AS created_at_text,
                        bc.updated_at::text AS updated_at_text
                 FROM atithi_product_v1.booking_corrections bc
                 JOIN atithi_product_v1.bookings b
                   ON b.tenant_id = bc.tenant_id AND b.id = bc.booking_id
                 WHERE ${conds.join(' AND ')}
                 ${clause.orderBySql}
                 LIMIT $${baseValues.length + clause.values.length + 1}`,
                [...baseValues, ...clause.values, limit + 1]
              )
            );
            const hasMore = q.rows.length > limit;
            const page = hasMore ? q.rows.slice(0, limit) : q.rows;
            const last = page[page.length - 1] as Record<string, unknown> | undefined;
            const nextCursor =
              hasMore && last
                ? encodeKeysetCursor(keyset.params.sortKey, String(last.created_at_text ?? ''), String(last.id))
                : null;
            return {
              source: 'PG16_LIVE' as const,
              items: page.map((r) => formatCorrectionRow(r as Record<string, unknown>)),
              nextCursor,
            };
          }
        );
        sendOk(res, 200, result);
      } catch (err) {
        if (err instanceof KeysetCursorError) sendErr(res, 400, 'INVALID_CURSOR', err.message);
        else {
          const mapped = mapPgError(err);
          sendErr(res, mapped.status, mapped.code, mapped.error);
        }
      }
      return true;
    }

    // POST /corrections
    let body: Record<string, unknown>;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      sendErr(res, err instanceof PayloadTooLargeError ? 413 : 400, err instanceof PayloadTooLargeError ? 'PAYLOAD_TOO_LARGE' : 'INVALID_JSON', 'Invalid JSON body');
      return true;
    }
    const parsedBody = createCorrectionSchema.safeParse(body);
    if (!parsedBody.success) {
      sendErr(res, 400, 'VALIDATION_FAILED', 'Invalid booking correction payload');
      return true;
    }
    const input = parsedBody.data;
    const proposedValue = input.proposedValue.trim();
    const reason = input.reason.trim();
    if (
      proposedValue.length < 1 ||
      proposedValue.length > 120 ||
      containsWavePPii(proposedValue) ||
      reason.length < 1 ||
      reason.length > 250 ||
      containsWavePPii(reason)
    ) {
      sendErr(res, 400, 'PII_OR_INVALID_TEXT', 'proposedValue and reason must not contain control chars, raw PII, email, or GPS');
      return true;
    }

    const pool = await requireSafePool(res, ctx);
    if (!pool) return true;

    try {
      const outcome = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (c) => {
          const bRes = await c.query(
            `SELECT buyer_user_id FROM atithi_product_v1.bookings WHERE tenant_id = $1 AND id = $2 LIMIT 1`,
            [principal.tenantId, input.bookingId.toLowerCase()]
          );
          if (bRes.rows.length === 0) return { kind: 'NOT_FOUND' as const };
          if (
            principal.role === 'BUYER' &&
            String(bRes.rows[0].buyer_user_id).toLowerCase() !== principal.userId
          ) {
            return { kind: 'FORBIDDEN' as const };
          }
          if (principal.role === 'AGENCY') {
            const assignRes = await c.query(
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
              [principal.tenantId, input.bookingId.toLowerCase(), principal.userId]
            );
            if (assignRes.rows.length === 0) {
              return { kind: 'AGENCY_NOT_ASSIGNED' as const };
            }
          }
          const ins = await c.query(
            `INSERT INTO atithi_product_v1.booking_corrections
               (tenant_id, booking_id, requested_by_user_id, field_name, proposed_value, reason, status, row_version)
             VALUES ($1, $2, $3, $4, $5, $6, 'SUBMITTED', 1)
             RETURNING id, tenant_id, booking_id, requested_by_user_id,
                       field_name, proposed_value, reason, status, decided_by_user_id, row_version,
                       created_at::text AS created_at_text, updated_at::text AS updated_at_text`,
            [
              principal.tenantId,
              input.bookingId.toLowerCase(),
              principal.userId,
              input.fieldName,
              proposedValue,
              reason,
            ]
          );
          return { kind: 'OK' as const, item: formatCorrectionRow(ins.rows[0] as Record<string, unknown>) };
        }
      );
      if (outcome.kind === 'NOT_FOUND') sendErr(res, 404, 'NOT_FOUND', 'Booking not found in tenant');
      else if (outcome.kind === 'FORBIDDEN') sendErr(res, 403, 'FORBIDDEN', 'Cannot request correction for another buyer booking');
      else if (outcome.kind === 'AGENCY_NOT_ASSIGNED') sendErr(res, 403, 'AGENCY_NOT_ASSIGNED', 'Agency is not assigned to this booking');
      else sendOk(res, 201, { source: 'PG16_LIVE' as const, item: outcome.item });
    } catch (err) {
      const mapped = mapPgError(err);
      sendErr(res, mapped.status, mapped.code, mapped.error);
    }
    return true;
  }

  // ── PATCH /api/v1/core-ops/corrections/:id (`B8` maker-checker) ───────────
  if (isCorrectionItem && correctionItemMatch) {
    if (principal.role !== 'BUYER' && principal.role !== 'ADMIN') {
      sendErr(res, 403, 'FORBIDDEN', 'Only ADMIN or owning BUYER may decide booking corrections');
      return true;
    }
    const itemId = correctionItemMatch[1];
    if (!STRICT_UUID_REGEX.test(itemId)) {
      sendErr(res, 400, 'INVALID_ID', 'Correction ID must be a valid UUID');
      return true;
    }
    let body: Record<string, unknown>;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      sendErr(res, err instanceof PayloadTooLargeError ? 413 : 400, err instanceof PayloadTooLargeError ? 'PAYLOAD_TOO_LARGE' : 'INVALID_JSON', 'Invalid JSON body');
      return true;
    }
    const parsedBody = decideSchema.safeParse(body);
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
          const cur = await c.query(
            `SELECT bc.id, bc.requested_by_user_id, bc.status, bc.row_version, b.buyer_user_id
             FROM atithi_product_v1.booking_corrections bc
             JOIN atithi_product_v1.bookings b
               ON b.tenant_id = bc.tenant_id AND b.id = bc.booking_id
             WHERE bc.tenant_id = $1 AND bc.id = $2
             FOR UPDATE`,
            [principal.tenantId, itemId.toLowerCase()]
          );
          if (cur.rows.length === 0) return { kind: 'NOT_FOUND' as const };
          const row = cur.rows[0];
          if (
            principal.role === 'BUYER' &&
            String(row.buyer_user_id).toLowerCase() !== principal.userId
          ) {
            return { kind: 'FORBIDDEN' as const };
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
          const upd = await c.query(
            `UPDATE atithi_product_v1.booking_corrections
             SET status = $3,
                 decided_by_user_id = $4,
                 row_version = row_version + 1,
                 updated_at = now()
             WHERE tenant_id = $1 AND id = $2 AND status = 'SUBMITTED' AND row_version = $5
             RETURNING id, tenant_id, booking_id, requested_by_user_id,
                       field_name, proposed_value, reason, status, decided_by_user_id, row_version,
                       created_at::text AS created_at_text, updated_at::text AS updated_at_text`,
            [
              principal.tenantId,
              itemId.toLowerCase(),
              parsedBody.data.status,
              principal.userId,
              parsedBody.data.expectedRowVersion,
            ]
          );
          if (upd.rows.length === 0) return { kind: 'VERSION_CONFLICT' as const };
          return { kind: 'OK' as const, item: formatCorrectionRow(upd.rows[0] as Record<string, unknown>) };
        }
      );
      if (outcome.kind === 'NOT_FOUND') sendErr(res, 404, 'NOT_FOUND', 'Booking correction not found');
      else if (outcome.kind === 'FORBIDDEN') sendErr(res, 403, 'FORBIDDEN', 'Only owning BUYER or ADMIN may decide');
      else if (outcome.kind === 'SELF_APPROVAL') sendErr(res, 403, 'SELF_APPROVAL_FORBIDDEN', 'Maker-checker violation: requester cannot decide their own correction');
      else if (outcome.kind === 'ALREADY_DECIDED') sendErr(res, 409, 'ALREADY_DECIDED', 'Booking correction is already finalized');
      else if (outcome.kind === 'VERSION_CONFLICT') sendErr(res, 409, 'VERSION_CONFLICT', 'Row version mismatch; refresh and retry');
      else sendOk(res, 200, { source: 'PG16_LIVE' as const, item: outcome.item });
    } catch (err) {
      const mapped = mapPgError(err);
      sendErr(res, mapped.status, mapped.code, mapped.error);
    }
    return true;
  }

  // ── /api/v1/core-ops/roster-imports (`A-02`) ──────────────────────────────
  if (isRosterImports) {
    if (principal.role !== 'AGENCY' && principal.role !== 'ADMIN') {
      sendErr(res, 403, 'FORBIDDEN', 'Only AGENCY or ADMIN may access roster imports');
      return true;
    }

    if (method === 'GET') {
      const keyset = parseKeysetParams(parsed.searchParams, ROSTER_SORT_ALLOWLIST, 'createdAt');
      if (!keyset.ok) {
        sendErr(res, 400, keyset.code, keyset.error);
        return true;
      }
      const limit = Math.min(keyset.params.limit, 50);
      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      try {
        const result = await withTenantTx(
          pool,
          { tenantId: principal.tenantId, role: ctx.txRole },
          async (c) => {
            const baseValues: unknown[] = [principal.tenantId];
            const conds: string[] = ['rb.tenant_id = $1'];
            if (principal.role !== 'ADMIN') {
              baseValues.push(principal.userId);
              conds.push(`rb.agency_user_id = $${baseValues.length}`);
            }
            const clause = buildKeysetClause(keyset.params, 'rb.id', baseValues.length + 1);
            if (clause.predicateSql && clause.predicateSql !== 'TRUE') {
              conds.push(clause.predicateSql);
            }
            const q = await runKeysetQuery(Boolean(keyset.params.cursor), () =>
              c.query(
                `SELECT rb.id, rb.tenant_id, rb.agency_user_id, rb.total_rows, rb.accepted_rows,
                        rb.rejected_rows, rb.accepted_aliases, rb.status,
                        rb.created_at::text AS created_at_text
                 FROM atithi_product_v1.roster_import_batches rb
                 WHERE ${conds.join(' AND ')}
                 ${clause.orderBySql}
                 LIMIT $${baseValues.length + clause.values.length + 1}`,
                [...baseValues, ...clause.values, limit + 1]
              )
            );
            const hasMore = q.rows.length > limit;
            const page = hasMore ? q.rows.slice(0, limit) : q.rows;
            const last = page[page.length - 1] as Record<string, unknown> | undefined;
            const nextCursor =
              hasMore && last
                ? encodeKeysetCursor(keyset.params.sortKey, String(last.created_at_text ?? ''), String(last.id))
                : null;
            return {
              source: 'PG16_LIVE' as const,
              items: page.map((r) => formatRosterBatchRow(r as Record<string, unknown>)),
              nextCursor,
            };
          }
        );
        sendOk(res, 200, result);
      } catch (err) {
        if (err instanceof KeysetCursorError) sendErr(res, 400, 'INVALID_CURSOR', err.message);
        else {
          const mapped = mapPgError(err);
          sendErr(res, mapped.status, mapped.code, mapped.error);
        }
      }
      return true;
    }

    // POST /roster-imports
    let body: Record<string, unknown>;
    try {
      body = await readJsonBody(req, MAX_ROSTER_BODY_BYTES);
    } catch (err) {
      sendErr(res, err instanceof PayloadTooLargeError ? 413 : 400, err instanceof PayloadTooLargeError ? 'PAYLOAD_TOO_LARGE' : 'INVALID_JSON', 'Invalid roster import payload');
      return true;
    }
    const parsedBody = rosterImportSchema.safeParse(body);
    if (!parsedBody.success) {
      sendErr(res, 400, 'VALIDATION_FAILED', `rows must be an array of 1–${MAX_ROSTER_ROWS} items`);
      return true;
    }
    if (
      principal.role !== 'ADMIN' &&
      parsedBody.data.agencyUserId &&
      parsedBody.data.agencyUserId.toLowerCase() !== principal.userId
    ) {
      sendErr(res, 403, 'FORBIDDEN', 'Cannot import roster for another agency');
      return true;
    }
    const targetAgencyId =
      principal.role === 'ADMIN' && parsedBody.data.agencyUserId
        ? parsedBody.data.agencyUserId.toLowerCase()
        : principal.userId;

    const accepted: Array<{ alias: string; roleName: string; priorityRank: number }> = [];
    const seenAliases = new Set<string>();
    let rejectedCount = 0;

    for (const rawRow of parsedBody.data.rows) {
      if (!rawRow || typeof rawRow !== 'object' || Array.isArray(rawRow)) {
        rejectedCount += 1;
        continue;
      }
      const r = rawRow as Record<string, unknown>;
      const alias = typeof r.alias === 'string' ? r.alias.trim() : '';
      const roleName = typeof r.roleName === 'string' ? r.roleName.trim() : '';
      const rank = typeof r.priorityRank === 'number' ? r.priorityRank : Number.NaN;

      if (
        !isValidMaskedAlias(alias) ||
        seenAliases.has(alias) ||
        roleName.length < 1 ||
        roleName.length > 64 ||
        containsWavePPii(roleName) ||
        !Number.isInteger(rank) ||
        rank < 1 ||
        rank > 999
      ) {
        rejectedCount += 1;
        continue;
      }
      seenAliases.add(alias);
      accepted.push({ alias, roleName, priorityRank: rank });
    }

    const totalRows = parsedBody.data.rows.length;
    const acceptedAliases = accepted.map((a) => a.alias);
    const batchStatus: 'COMPLETED' | 'PARTIAL' = rejectedCount === 0 ? 'COMPLETED' : 'PARTIAL';

    const pool = await requireSafePool(res, ctx);
    if (!pool) return true;

    try {
      const batch = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (c) => {
          for (const row of accepted) {
            await c.query(
              `INSERT INTO atithi_product_v1.agency_standby_pool
                 (tenant_id, id, owner_agency_id, worker_label_masked, role_name, priority_rank, availability_status)
               VALUES ($1, $2, $3, $4, $5, $6, 'READY')`,
              [
                principal.tenantId,
                crypto.randomUUID(),
                targetAgencyId,
                row.alias,
                row.roleName,
                row.priorityRank,
              ]
            );
          }
          const ins = await c.query(
            `INSERT INTO atithi_product_v1.roster_import_batches
               (tenant_id, agency_user_id, total_rows, accepted_rows, rejected_rows, accepted_aliases, status)
             VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)
             RETURNING id, tenant_id, agency_user_id, total_rows, accepted_rows, rejected_rows,
                       accepted_aliases, status, created_at::text AS created_at_text`,
            [
              principal.tenantId,
              targetAgencyId,
              totalRows,
              accepted.length,
              rejectedCount,
              JSON.stringify(acceptedAliases),
              batchStatus,
            ]
          );
          return formatRosterBatchRow(ins.rows[0] as Record<string, unknown>);
        }
      );
      sendOk(res, 201, { source: 'PG16_LIVE' as const, batch });
    } catch (err) {
      const mapped = mapPgError(err);
      sendErr(res, mapped.status, mapped.code, mapped.error);
    }
    return true;
  }

  // ── /api/v1/core-ops/buyer-delegations (`B-03`) ───────────────────────────
  if (isBuyerDelegations) {
    if (principal.role !== 'BUYER' && principal.role !== 'ADMIN') {
      sendErr(res, 403, 'FORBIDDEN', 'Only BUYER or ADMIN may access buyer delegations');
      return true;
    }

    if (method === 'GET') {
      const keyset = parseKeysetParams(parsed.searchParams, DELEGATION_SORT_ALLOWLIST, 'createdAt');
      if (!keyset.ok) {
        sendErr(res, 400, keyset.code, keyset.error);
        return true;
      }
      const limit = Math.min(keyset.params.limit, 50);
      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      try {
        const result = await withTenantTx(
          pool,
          { tenantId: principal.tenantId, role: ctx.txRole },
          async (c) => {
            const baseValues: unknown[] = [principal.tenantId];
            const conds: string[] = ['bd.tenant_id = $1'];
            if (principal.role !== 'ADMIN') {
              baseValues.push(principal.userId);
              conds.push(`bd.owner_buyer_user_id = $${baseValues.length}`);
            }
            const clause = buildKeysetClause(keyset.params, 'bd.id', baseValues.length + 1);
            if (clause.predicateSql && clause.predicateSql !== 'TRUE') {
              conds.push(clause.predicateSql);
            }
            const q = await runKeysetQuery(Boolean(keyset.params.cursor), () =>
              c.query(
                `SELECT bd.id, bd.tenant_id, bd.owner_buyer_user_id, bd.delegate_label_masked,
                        bd.permission_scope, bd.active, bd.row_version,
                        bd.created_at::text AS created_at_text,
                        bd.updated_at::text AS updated_at_text
                 FROM atithi_product_v1.buyer_delegations bd
                 WHERE ${conds.join(' AND ')}
                 ${clause.orderBySql}
                 LIMIT $${baseValues.length + clause.values.length + 1}`,
                [...baseValues, ...clause.values, limit + 1]
              )
            );
            const hasMore = q.rows.length > limit;
            const page = hasMore ? q.rows.slice(0, limit) : q.rows;
            const last = page[page.length - 1] as Record<string, unknown> | undefined;
            const nextCursor =
              hasMore && last
                ? encodeKeysetCursor(keyset.params.sortKey, String(last.created_at_text ?? ''), String(last.id))
                : null;
            return {
              source: 'PG16_LIVE' as const,
              items: page.map((r) => formatBuyerDelegationRow(r as Record<string, unknown>)),
              nextCursor,
            };
          }
        );
        sendOk(res, 200, result);
      } catch (err) {
        if (err instanceof KeysetCursorError) sendErr(res, 400, 'INVALID_CURSOR', err.message);
        else {
          const mapped = mapPgError(err);
          sendErr(res, mapped.status, mapped.code, mapped.error);
        }
      }
      return true;
    }

    // POST /buyer-delegations
    let body: Record<string, unknown>;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      sendErr(res, err instanceof PayloadTooLargeError ? 413 : 400, err instanceof PayloadTooLargeError ? 'PAYLOAD_TOO_LARGE' : 'INVALID_JSON', 'Invalid JSON body');
      return true;
    }
    const parsedBody = createBuyerDelegationSchema.safeParse(body);
    if (!parsedBody.success) {
      sendErr(res, 400, 'VALIDATION_FAILED', 'Invalid delegation payload (masked label /^[A-Z]{2,4}-[0-9A-F]{4,6}$/ required)');
      return true;
    }
    const input = parsedBody.data;
    if (
      principal.role !== 'ADMIN' &&
      input.ownerBuyerUserId &&
      input.ownerBuyerUserId.toLowerCase() !== principal.userId
    ) {
      sendErr(res, 403, 'FORBIDDEN', 'Cannot create delegation for another buyer');
      return true;
    }
    const ownerId =
      principal.role === 'ADMIN' && input.ownerBuyerUserId
        ? input.ownerBuyerUserId.toLowerCase()
        : principal.userId;
    const pool = await requireSafePool(res, ctx);
    if (!pool) return true;

    try {
      const item = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (c) => {
          const ins = await c.query(
            `INSERT INTO atithi_product_v1.buyer_delegations
               (tenant_id, owner_buyer_user_id, delegate_label_masked, permission_scope, active, row_version)
             VALUES ($1, $2, $3, $4, $5, 1)
             RETURNING id, tenant_id, owner_buyer_user_id, delegate_label_masked, permission_scope, active, row_version,
                       created_at::text AS created_at_text, updated_at::text AS updated_at_text`,
            [principal.tenantId, ownerId, input.delegateLabelMasked, input.permissionScope, input.active ?? true]
          );
          return formatBuyerDelegationRow(ins.rows[0] as Record<string, unknown>);
        }
      );
      sendOk(res, 201, { source: 'PG16_LIVE' as const, item });
    } catch (err) {
      const mapped = mapPgError(err);
      sendErr(res, mapped.status, mapped.code, mapped.error);
    }
    return true;
  }

  // ── PATCH /api/v1/core-ops/buyer-delegations/:id (`B-03`) ─────────────────
  if (isBuyerDelegationItem && delegationItemMatch) {
    if (principal.role !== 'BUYER' && principal.role !== 'ADMIN') {
      sendErr(res, 403, 'FORBIDDEN', 'Only BUYER or ADMIN may update buyer delegations');
      return true;
    }
    const itemId = delegationItemMatch[1];
    if (!STRICT_UUID_REGEX.test(itemId)) {
      sendErr(res, 400, 'INVALID_ID', 'Delegation ID must be a valid UUID');
      return true;
    }
    let body: Record<string, unknown>;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      sendErr(res, err instanceof PayloadTooLargeError ? 413 : 400, err instanceof PayloadTooLargeError ? 'PAYLOAD_TOO_LARGE' : 'INVALID_JSON', 'Invalid JSON body');
      return true;
    }
    const parsedBody = patchBuyerDelegationSchema.safeParse(body);
    if (!parsedBody.success) {
      sendErr(res, 400, 'VALIDATION_FAILED', 'expectedRowVersion is required');
      return true;
    }
    const pool = await requireSafePool(res, ctx);
    if (!pool) return true;

    try {
      const outcome = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (c) => {
          const checkConds = ['tenant_id = $1', 'id = $2'];
          const checkVals: unknown[] = [principal.tenantId, itemId.toLowerCase()];
          if (principal.role !== 'ADMIN') {
            checkVals.push(principal.userId);
            checkConds.push(`owner_buyer_user_id = $${checkVals.length}`);
          }
          const exists = await c.query(
            `SELECT id FROM atithi_product_v1.buyer_delegations WHERE ${checkConds.join(' AND ')} LIMIT 1`,
            checkVals
          );
          if (exists.rows.length === 0) return { kind: 'NOT_FOUND' as const };

          const sets = ['row_version = row_version + 1', 'updated_at = now()'];
          const vals: unknown[] = [principal.tenantId, itemId.toLowerCase(), parsedBody.data.expectedRowVersion];
          let idx = 4;
          if (parsedBody.data.permissionScope !== undefined) {
            sets.push(`permission_scope = $${idx++}`);
            vals.push(parsedBody.data.permissionScope);
          }
          if (parsedBody.data.active !== undefined) {
            sets.push(`active = $${idx++}`);
            vals.push(parsedBody.data.active);
          }
          let extra = '';
          if (principal.role !== 'ADMIN') {
            extra = ` AND owner_buyer_user_id = $${idx++}`;
            vals.push(principal.userId);
          }
          const upd = await c.query(
            `UPDATE atithi_product_v1.buyer_delegations
             SET ${sets.join(', ')}
             WHERE tenant_id = $1 AND id = $2 AND row_version = $3${extra}
             RETURNING id, tenant_id, owner_buyer_user_id, delegate_label_masked, permission_scope, active, row_version,
                       created_at::text AS created_at_text, updated_at::text AS updated_at_text`,
            vals
          );
          if (upd.rows.length === 0) return { kind: 'CONFLICT' as const };
          return { kind: 'OK' as const, item: formatBuyerDelegationRow(upd.rows[0] as Record<string, unknown>) };
        }
      );
      if (outcome.kind === 'NOT_FOUND') sendErr(res, 404, 'NOT_FOUND', 'Delegation not found');
      else if (outcome.kind === 'CONFLICT') sendErr(res, 409, 'VERSION_CONFLICT', 'Row version mismatch; refresh and retry');
      else sendOk(res, 200, { source: 'PG16_LIVE' as const, item: outcome.item });
    } catch (err) {
      const mapped = mapPgError(err);
      sendErr(res, mapped.status, mapped.code, mapped.error);
    }
    return true;
  }

  // ── /api/v1/core-ops/agency-permissions (`C9`) ────────────────────────────
  if (isAgencyPermissions) {
    if (principal.role !== 'AGENCY' && principal.role !== 'ADMIN') {
      sendErr(res, 403, 'FORBIDDEN', 'Only AGENCY or ADMIN may access agency staff permissions');
      return true;
    }

    if (method === 'GET') {
      const keyset = parseKeysetParams(parsed.searchParams, AGENCY_PERM_SORT_ALLOWLIST, 'createdAt');
      if (!keyset.ok) {
        sendErr(res, 400, keyset.code, keyset.error);
        return true;
      }
      const limit = Math.min(keyset.params.limit, 50);
      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      try {
        const result = await withTenantTx(
          pool,
          { tenantId: principal.tenantId, role: ctx.txRole },
          async (c) => {
            const baseValues: unknown[] = [principal.tenantId];
            const conds: string[] = ['ap.tenant_id = $1'];
            if (principal.role !== 'ADMIN') {
              baseValues.push(principal.userId);
              conds.push(`ap.agency_user_id = $${baseValues.length}`);
            }
            const clause = buildKeysetClause(keyset.params, 'ap.id', baseValues.length + 1);
            if (clause.predicateSql && clause.predicateSql !== 'TRUE') {
              conds.push(clause.predicateSql);
            }
            const q = await runKeysetQuery(Boolean(keyset.params.cursor), () =>
              c.query(
                `SELECT ap.id, ap.tenant_id, ap.agency_user_id, ap.staff_label_masked,
                        ap.permission_scope, ap.active, ap.row_version,
                        ap.created_at::text AS created_at_text,
                        ap.updated_at::text AS updated_at_text
                 FROM atithi_product_v1.agency_staff_permissions ap
                 WHERE ${conds.join(' AND ')}
                 ${clause.orderBySql}
                 LIMIT $${baseValues.length + clause.values.length + 1}`,
                [...baseValues, ...clause.values, limit + 1]
              )
            );
            const hasMore = q.rows.length > limit;
            const page = hasMore ? q.rows.slice(0, limit) : q.rows;
            const last = page[page.length - 1] as Record<string, unknown> | undefined;
            const nextCursor =
              hasMore && last
                ? encodeKeysetCursor(keyset.params.sortKey, String(last.created_at_text ?? ''), String(last.id))
                : null;
            return {
              source: 'PG16_LIVE' as const,
              items: page.map((r) => formatAgencyPermissionRow(r as Record<string, unknown>)),
              nextCursor,
            };
          }
        );
        sendOk(res, 200, result);
      } catch (err) {
        if (err instanceof KeysetCursorError) sendErr(res, 400, 'INVALID_CURSOR', err.message);
        else {
          const mapped = mapPgError(err);
          sendErr(res, mapped.status, mapped.code, mapped.error);
        }
      }
      return true;
    }

    // POST /agency-permissions
    let body: Record<string, unknown>;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      sendErr(res, err instanceof PayloadTooLargeError ? 413 : 400, err instanceof PayloadTooLargeError ? 'PAYLOAD_TOO_LARGE' : 'INVALID_JSON', 'Invalid JSON body');
      return true;
    }
    const parsedBody = createAgencyPermissionSchema.safeParse(body);
    if (!parsedBody.success) {
      sendErr(res, 400, 'VALIDATION_FAILED', 'Invalid permission payload (masked label /^[A-Z]{2,4}-[0-9A-F]{4,6}$/ required)');
      return true;
    }
    const input = parsedBody.data;
    if (
      principal.role !== 'ADMIN' &&
      input.agencyUserId &&
      input.agencyUserId.toLowerCase() !== principal.userId
    ) {
      sendErr(res, 403, 'FORBIDDEN', 'Cannot create permission for another agency');
      return true;
    }
    const agencyId =
      principal.role === 'ADMIN' && input.agencyUserId
        ? input.agencyUserId.toLowerCase()
        : principal.userId;
    const pool = await requireSafePool(res, ctx);
    if (!pool) return true;

    try {
      const item = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (c) => {
          const ins = await c.query(
            `INSERT INTO atithi_product_v1.agency_staff_permissions
               (tenant_id, agency_user_id, staff_label_masked, permission_scope, active, row_version)
             VALUES ($1, $2, $3, $4, $5, 1)
             RETURNING id, tenant_id, agency_user_id, staff_label_masked, permission_scope, active, row_version,
                       created_at::text AS created_at_text, updated_at::text AS updated_at_text`,
            [principal.tenantId, agencyId, input.staffLabelMasked, input.permissionScope, input.active ?? true]
          );
          return formatAgencyPermissionRow(ins.rows[0] as Record<string, unknown>);
        }
      );
      sendOk(res, 201, { source: 'PG16_LIVE' as const, item });
    } catch (err) {
      const mapped = mapPgError(err);
      sendErr(res, mapped.status, mapped.code, mapped.error);
    }
    return true;
  }

  // ── PATCH /api/v1/core-ops/agency-permissions/:id (`C9`) ──────────────────
  if (isAgencyPermissionItem && agencyPermItemMatch) {
    if (principal.role !== 'AGENCY' && principal.role !== 'ADMIN') {
      sendErr(res, 403, 'FORBIDDEN', 'Only AGENCY or ADMIN may update agency staff permissions');
      return true;
    }
    const itemId = agencyPermItemMatch[1];
    if (!STRICT_UUID_REGEX.test(itemId)) {
      sendErr(res, 400, 'INVALID_ID', 'Permission ID must be a valid UUID');
      return true;
    }
    let body: Record<string, unknown>;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      sendErr(res, err instanceof PayloadTooLargeError ? 413 : 400, err instanceof PayloadTooLargeError ? 'PAYLOAD_TOO_LARGE' : 'INVALID_JSON', 'Invalid JSON body');
      return true;
    }
    const parsedBody = patchAgencyPermissionSchema.safeParse(body);
    if (!parsedBody.success) {
      sendErr(res, 400, 'VALIDATION_FAILED', 'expectedRowVersion is required');
      return true;
    }
    const pool = await requireSafePool(res, ctx);
    if (!pool) return true;

    try {
      const outcome = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (c) => {
          const checkConds = ['tenant_id = $1', 'id = $2'];
          const checkVals: unknown[] = [principal.tenantId, itemId.toLowerCase()];
          if (principal.role !== 'ADMIN') {
            checkVals.push(principal.userId);
            checkConds.push(`agency_user_id = $${checkVals.length}`);
          }
          const exists = await c.query(
            `SELECT id FROM atithi_product_v1.agency_staff_permissions WHERE ${checkConds.join(' AND ')} LIMIT 1`,
            checkVals
          );
          if (exists.rows.length === 0) return { kind: 'NOT_FOUND' as const };

          const sets = ['row_version = row_version + 1', 'updated_at = now()'];
          const vals: unknown[] = [principal.tenantId, itemId.toLowerCase(), parsedBody.data.expectedRowVersion];
          let idx = 4;
          if (parsedBody.data.permissionScope !== undefined) {
            sets.push(`permission_scope = $${idx++}`);
            vals.push(parsedBody.data.permissionScope);
          }
          if (parsedBody.data.active !== undefined) {
            sets.push(`active = $${idx++}`);
            vals.push(parsedBody.data.active);
          }
          let extra = '';
          if (principal.role !== 'ADMIN') {
            extra = ` AND agency_user_id = $${idx++}`;
            vals.push(principal.userId);
          }
          const upd = await c.query(
            `UPDATE atithi_product_v1.agency_staff_permissions
             SET ${sets.join(', ')}
             WHERE tenant_id = $1 AND id = $2 AND row_version = $3${extra}
             RETURNING id, tenant_id, agency_user_id, staff_label_masked, permission_scope, active, row_version,
                       created_at::text AS created_at_text, updated_at::text AS updated_at_text`,
            vals
          );
          if (upd.rows.length === 0) return { kind: 'CONFLICT' as const };
          return { kind: 'OK' as const, item: formatAgencyPermissionRow(upd.rows[0] as Record<string, unknown>) };
        }
      );
      if (outcome.kind === 'NOT_FOUND') sendErr(res, 404, 'NOT_FOUND', 'Permission record not found');
      else if (outcome.kind === 'CONFLICT') sendErr(res, 409, 'VERSION_CONFLICT', 'Row version mismatch; refresh and retry');
      else sendOk(res, 200, { source: 'PG16_LIVE' as const, item: outcome.item });
    } catch (err) {
      const mapped = mapPgError(err);
      sendErr(res, mapped.status, mapped.code, mapped.error);
    }
    return true;
  }

  return false;
}
