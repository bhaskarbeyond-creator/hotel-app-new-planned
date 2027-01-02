/**
 * AtithiOps V14.66 — Wave O Onboarding, Venue Config, Specialist Licences & Worker Locale Preferences
 * (`B-00`, `B-01`, `B-04`, `A-00`, `A-03`, `W-00`) mounted under `/api/v1/onboarding/*`.
 *
 * Security & Compliance Guarantees:
 *   - PACK-W96 cookie-auth parity: `authenticateProductRequest` (HttpOnly `__Host-ao_session` cookie +
 *     strict same-Origin/CSRF on mutations -> 403, Bearer fallback); missing/invalid/revoked -> 401.
 *   - 60s TTL restricted DB role guard (`!rolsuper && !rolbypassrls` -> 503 DB_ROLE_UNSAFE).
 *   - Forced-RLS tenant-scoped transactions (`withTenantTx`).
 *   - Strict RBAC:
 *       * /profile              -> BUYER/AGENCY own, ADMIN read/verify; WORKER -> 403; VERIFIED/REJECTED strictly ADMIN-only.
 *       * /venues, /venues/:id  -> BUYER own / ADMIN; AGENCY/WORKER -> 403; row_version optimistic lock -> 409 VERSION_CONFLICT.
 *       * /specialist-licences  -> AGENCY own / ADMIN; BUYER/WORKER -> 403; strict masked ref + dynamic IST expiry status.
 *       * /locale               -> any authenticated role, strictly own (tenant_id, user_id) row.
 *   - Microsecond-safe keyset cursors (`created_at::text`) & `expiry_date::text`.
 *   - ZERO raw Aadhaar/PAN/GSTIN/phone/email/exact GPS (`containsWaveOPii`).
 *   - ₹0 worker fee forever; ZERO worker wallet/balance columns.
 */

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

const WAVE_O_PREFIX = '/api/v1/onboarding/';
const MAX_BODY_BYTES = 16 * 1024;
const CONTROL_CHARS_REGEX = /[\u0000-\u001F\u007F]/;
const EMAIL_REGEX = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const EXACT_GPS_PAIR_REGEX = /-?\d{1,3}\.\d{3,}\s*,\s*-?\d{1,3}\.\d{3,}/;
const RAW_GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const RAW_PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const RAW_AADHAAR_REGEX = /^\d{12}$/;
const TAX_REF_MASKED_REGEX = /^[A-Z0-9-]{4,20}$/;
const ZONE_CODE_REGEX = /^[A-Z0-9_-]{2,24}$/;
const LICENCE_REF_MASKED_REGEX = /^[A-Z]{2,4}-[0-9A-F]{4,8}$/;
const ISO_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

export const WAVE_O_DB_ROLE_CACHE_TTL_MS = 60_000;

export const PROFILE_KINDS = ['BUYER', 'AGENCY'] as const;
export type ProfileKind = (typeof PROFILE_KINDS)[number];

export const PLAN_TIERS = ['PAY_PER_EVENT', 'STARTER_15'] as const;
export type PlanTier = (typeof PLAN_TIERS)[number];

export const PROFILE_STATUSES = ['DRAFT', 'SUBMITTED', 'VERIFIED', 'REJECTED'] as const;
export type ProfileStatus = (typeof PROFILE_STATUSES)[number];

export const LICENCE_CATEGORIES = ['BARTENDER', 'FSSAI_FOOD', 'FIRE_SAFETY', 'FIRST_AID'] as const;
export type LicenceCategory = (typeof LICENCE_CATEGORIES)[number];

export const LICENCE_STATUSES = ['PENDING', 'VERIFIED', 'REJECTED'] as const;
export type LicenceStatus = (typeof LICENCE_STATUSES)[number];

export const SUPPORTED_LOCALES = ['en', 'te', 'hi'] as const;
export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];

export interface WaveOApiContext {
  pool: QueryablePool | null;
  productApiCtx: ProductApiContext;
  txRole?: 'app_runtime';
}

interface WaveOPrincipal {
  userId: string;
  tenantId: string;
  role: ProductRole;
}

const verifiedRoleCache = new WeakMap<
  QueryablePool,
  { isSafe: boolean; checkedAtMs: number }
>();

export function clearWaveORestrictedDbRoleCacheForPool(pool: QueryablePool): void {
  verifiedRoleCache.delete(pool);
}

export function containsWaveOPii(raw: string): boolean {
  return (
    CONTROL_CHARS_REGEX.test(raw) ||
    containsObviousRawPii(raw) ||
    EMAIL_REGEX.test(raw) ||
    EXACT_GPS_PAIR_REGEX.test(raw)
  );
}

export function isValidTaxRefMasked(value: string): boolean {
  if (!TAX_REF_MASKED_REGEX.test(value)) return false;
  if (RAW_GSTIN_REGEX.test(value)) return false;
  if (RAW_PAN_REGEX.test(value)) return false;
  if (RAW_AADHAAR_REGEX.test(value)) return false;
  return true;
}

export function isValidIsoCalendarDate(raw: string): boolean {
  const m = ISO_DATE_REGEX.exec(raw);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

const uuidSchema = z.string().check(z.refine((v) => STRICT_UUID_REGEX.test(v)));

const putProfileSchema = z.object({
  userId: z.optional(uuidSchema),
  profileKind: z.optional(z.enum(PROFILE_KINDS)),
  planTier: z.enum(PLAN_TIERS),
  orgLabel: z.string().check(z.minLength(1), z.maxLength(120)),
  taxRefMasked: z.optional(z.nullable(z.string().check(z.maxLength(20)))),
  status: z.enum(PROFILE_STATUSES),
  expectedRowVersion: z.optional(z.number().check(z.int(), z.minimum(0))),
});

const createVenueSchema = z.object({
  buyerUserId: z.optional(uuidSchema),
  venueLabel: z.string().check(z.minLength(1), z.maxLength(120)),
  zoneCode: z.string().check(z.refine((v) => ZONE_CODE_REGEX.test(v))),
  radiusMeters: z.number().check(z.int(), z.minimum(50), z.maximum(1000)),
  active: z.optional(z.boolean()),
});

const patchVenueSchema = z.object({
  expectedRowVersion: z.number().check(z.int(), z.minimum(1)),
  venueLabel: z.optional(z.string().check(z.minLength(1), z.maxLength(120))),
  zoneCode: z.optional(z.string().check(z.refine((v) => ZONE_CODE_REGEX.test(v)))),
  radiusMeters: z.optional(z.number().check(z.int(), z.minimum(50), z.maximum(1000))),
  active: z.optional(z.boolean()),
});

const createLicenceSchema = z.object({
  agencyUserId: z.optional(uuidSchema),
  licenceCategory: z.enum(LICENCE_CATEGORIES),
  refMasked: z.string().check(z.refine((v) => LICENCE_REF_MASKED_REGEX.test(v))),
  expiryDate: z.string().check(z.refine((v) => isValidIsoCalendarDate(v))),
  status: z.optional(z.enum(LICENCE_STATUSES)),
});

const putLocaleSchema = z.object({
  locale: z.enum(SUPPORTED_LOCALES),
});

const VENUE_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'v.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
};

const LICENCE_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'sl.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
  expiryDate: { sqlExpr: 'sl.expiry_date', pgType: 'date', defaultDir: 'asc' },
};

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

function sendOk<T>(res: ServerResponse, status: number, data: T): void {
  sendJson(res, status, { ok: true, data });
}

function sendErr(res: ServerResponse, status: number, code: string, error: string): void {
  sendJson(res, status, { ok: false, error, code });
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BODY_BYTES) {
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
  ctx: WaveOApiContext
): Promise<WaveOPrincipal | null> {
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
  if (cached && now - cached.checkedAtMs < WAVE_O_DB_ROLE_CACHE_TTL_MS) {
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
          console.warn(`[waveOApi] DB role check ROLLBACK failed code=${safeCode}`);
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
  ctx: WaveOApiContext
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
  if (pgCode === '23505') return { status: 409, code: 'CONFLICT', error: 'Record already exists' };
  if (pgCode === '23503') return { status: 400, code: 'INVALID_REFERENCE', error: 'Referenced record not found in tenant' };
  if (pgCode === '23514' || pgCode === '22P02') {
    return { status: 400, code: 'VALIDATION_FAILED', error: 'Input failed database constraint check' };
  }
  return { status: 500, code: 'INTERNAL_ERROR', error: 'Database operation failed' };
}

function formatProfileRow(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    tenantId: String(r.tenant_id),
    userId: String(r.user_id),
    profileKind: String(r.profile_kind) as ProfileKind,
    planTier: String(r.plan_tier) as PlanTier,
    orgLabel: String(r.org_label),
    taxRefMasked: r.tax_ref_masked == null ? null : String(r.tax_ref_masked),
    status: String(r.status) as ProfileStatus,
    rowVersion: Number(r.row_version),
    createdAt: String(r.created_at_text),
    updatedAt: String(r.updated_at_text),
  };
}

function formatVenueRow(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    tenantId: String(r.tenant_id),
    buyerUserId: String(r.buyer_user_id),
    venueLabel: String(r.venue_label),
    zoneCode: String(r.zone_code),
    radiusMeters: Number(r.radius_meters),
    active: Boolean(r.active),
    rowVersion: Number(r.row_version),
    createdAt: String(r.created_at_text),
    updatedAt: String(r.updated_at_text),
  };
}

function formatLicenceRow(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    tenantId: String(r.tenant_id),
    agencyUserId: String(r.agency_user_id),
    licenceCategory: String(r.licence_category) as LicenceCategory,
    refMasked: String(r.ref_masked),
    expiryDate: String(r.expiry_date_text),
    istStatus: String(r.ist_expiry_state) as 'VALID' | 'EXPIRING_SOON' | 'EXPIRED',
    status: String(r.status) as LicenceStatus,
    createdAt: String(r.created_at_text),
  };
}

export async function handleWaveORequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: WaveOApiContext
): Promise<boolean> {
  const rawUrl = req.url ?? '/';
  const parsed = new URL(rawUrl, 'http://127.0.0.1');
  const pathname = parsed.pathname;
  if (!pathname.startsWith(WAVE_O_PREFIX)) return false;

  const method = (req.method ?? 'GET').toUpperCase();
  const subpath = pathname.slice(WAVE_O_PREFIX.length);

  // Match route shape first for clean 404 vs 405
  const venuePatchMatch = /^venues\/([^/]+)$/.exec(subpath);
  const isProfile = subpath === 'profile';
  const isVenues = subpath === 'venues';
  const isVenueItem = Boolean(venuePatchMatch);
  const isLicences = subpath === 'specialist-licences';
  const isLocale = subpath === 'locale';

  if (!isProfile && !isVenues && !isVenueItem && !isLicences && !isLocale) {
    sendErr(res, 404, 'NOT_FOUND', 'Onboarding endpoint not found');
    return true;
  }

  if (isProfile && method !== 'GET' && method !== 'PUT') {
    setMethodAllowHeader(res, ['GET', 'PUT']); // RFC 9110 15.5.6
    sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET and PUT are supported for /profile');
    return true;
  }
  if (isVenues && method !== 'GET' && method !== 'POST') {
    setMethodAllowHeader(res, ['GET', 'POST']); // RFC 9110 15.5.6
    sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET and POST are supported for /venues');
    return true;
  }
  if (isVenueItem && method !== 'PATCH') {
    setMethodAllowHeader(res, ['PATCH']); // RFC 9110 15.5.6
    sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only PATCH is supported for /venues/:id');
    return true;
  }
  if (isLicences && method !== 'GET' && method !== 'POST') {
    setMethodAllowHeader(res, ['GET', 'POST']); // RFC 9110 15.5.6
    sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET and POST are supported for /specialist-licences');
    return true;
  }
  if (isLocale && method !== 'GET' && method !== 'PUT') {
    setMethodAllowHeader(res, ['GET', 'PUT']); // RFC 9110 15.5.6
    sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET and PUT are supported for /locale');
    return true;
  }

  const principal = await resolveProductPrincipal(req, res, ctx);
  if (!principal) {
    // Response (401 or 403 CSRF/Origin) already written by resolveProductPrincipal.
    return true;
  }

  // ── /api/v1/onboarding/profile ────────────────────────────────────────────
  if (isProfile) {
    if (principal.role === 'WORKER') {
      sendErr(res, 403, 'FORBIDDEN', 'Worker role cannot access organization onboarding profiles');
      return true;
    }

    if (method === 'GET') {
      const qUserId = parsed.searchParams.get('userId');
      const qKind = parsed.searchParams.get('profileKind');
      if (qUserId && !STRICT_UUID_REGEX.test(qUserId)) {
        sendErr(res, 400, 'VALIDATION_FAILED', 'Invalid userId query parameter');
        return true;
      }
      if (qKind && qKind !== 'BUYER' && qKind !== 'AGENCY') {
        sendErr(res, 400, 'VALIDATION_FAILED', 'Invalid profileKind query parameter');
        return true;
      }
      if (principal.role !== 'ADMIN') {
        if (qUserId && qUserId.toLowerCase() !== principal.userId) {
          sendErr(res, 403, 'FORBIDDEN', 'Cannot read another user onboarding profile');
          return true;
        }
        if (qKind && qKind !== principal.role) {
          sendErr(res, 403, 'FORBIDDEN', 'profileKind must match signed-in role');
          return true;
        }
      }

      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      try {
        const result = await withTenantTx(
          pool,
          { tenantId: principal.tenantId, role: ctx.txRole },
          async (c) => {
            const conds: string[] = ['tenant_id = $1'];
            const values: unknown[] = [principal.tenantId];
            if (principal.role !== 'ADMIN') {
              values.push(principal.userId, principal.role);
              conds.push(`user_id = $${values.length - 1}`, `profile_kind = $${values.length}`);
            } else {
              if (qUserId) {
                values.push(qUserId.toLowerCase());
                conds.push(`user_id = $${values.length}`);
              }
              if (qKind) {
                values.push(qKind);
                conds.push(`profile_kind = $${values.length}`);
              }
            }
            const q = await c.query(
              `SELECT id, tenant_id, user_id, profile_kind, plan_tier, org_label, tax_ref_masked,
                      status, row_version,
                      created_at::text AS created_at_text,
                      updated_at::text AS updated_at_text
               FROM atithi_product_v1.onboarding_profiles
               WHERE ${conds.join(' AND ')}
               ORDER BY updated_at DESC, id DESC
               LIMIT 100`,
              values
            );
            const profiles = q.rows.map((row) => formatProfileRow(row as Record<string, unknown>));
            return {
              source: 'PG16_LIVE' as const,
              profile:
                principal.role !== 'ADMIN' || (qUserId && qKind)
                  ? profiles[0] ?? null
                  : profiles[0] ?? null,
              profiles,
            };
          }
        );
        sendOk(res, 200, result);
      } catch (err) {
        const mapped = mapPgError(err);
        sendErr(res, mapped.status, mapped.code, mapped.error);
      }
      return true;
    }

    // PUT /api/v1/onboarding/profile
    let body: Record<string, unknown>;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      if (err instanceof PayloadTooLargeError) {
        sendErr(res, 413, 'PAYLOAD_TOO_LARGE', err.message);
      } else {
        sendErr(res, 400, 'INVALID_JSON', 'Request body must be valid JSON object');
      }
      return true;
    }

    const parsedBody = putProfileSchema.safeParse(body);
    if (!parsedBody.success) {
      sendErr(res, 400, 'VALIDATION_FAILED', 'Invalid onboarding profile payload');
      return true;
    }

    const input = parsedBody.data;
    const orgLabel = input.orgLabel.trim();
    if (orgLabel.length < 1 || orgLabel.length > 120 || containsWaveOPii(orgLabel)) {
      sendErr(res, 400, 'PII_OR_INVALID_TEXT', 'orgLabel must not contain control chars, raw PII, email, or GPS');
      return true;
    }

    const rawTax = input.taxRefMasked === undefined || input.taxRefMasked === null
      ? null
      : input.taxRefMasked.trim();
    const taxRefMasked = rawTax === '' ? null : rawTax;
    if (taxRefMasked !== null && !isValidTaxRefMasked(taxRefMasked)) {
      sendErr(res, 400, 'INVALID_TAX_REF_MASKED', 'taxRefMasked must be a masked 4–20 char code (not raw GSTIN/PAN/Aadhaar)');
      return true;
    }

    const targetUserId =
      principal.role === 'ADMIN'
        ? (input.userId ? input.userId.toLowerCase() : principal.userId)
        : principal.userId;
    const targetKind: ProfileKind =
      principal.role === 'ADMIN'
        ? input.profileKind ?? 'BUYER'
        : (principal.role as ProfileKind);

    if (principal.role !== 'ADMIN') {
      if (input.userId && input.userId.toLowerCase() !== principal.userId) {
        sendErr(res, 403, 'FORBIDDEN', 'Cannot modify another user onboarding profile');
        return true;
      }
      if (input.profileKind && input.profileKind !== principal.role) {
        sendErr(res, 403, 'FORBIDDEN', 'profileKind must match signed-in role');
        return true;
      }
      if (input.status === 'VERIFIED' || input.status === 'REJECTED') {
        sendErr(res, 403, 'ADMIN_ONLY_STATUS', 'Only ADMIN may set profile status to VERIFIED or REJECTED');
        return true;
      }
    }

    const pool = await requireSafePool(res, ctx);
    if (!pool) return true;

    try {
      const outcome = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (c) => {
          const existing = await c.query(
            `SELECT id, row_version
             FROM atithi_product_v1.onboarding_profiles
             WHERE tenant_id = $1 AND user_id = $2 AND profile_kind = $3
             LIMIT 1`,
            [principal.tenantId, targetUserId, targetKind]
          );

          if (existing.rows.length === 0) {
            if (input.expectedRowVersion !== undefined && input.expectedRowVersion > 0) {
              return { conflict: true as const };
            }
            const inserted = await c.query(
              `INSERT INTO atithi_product_v1.onboarding_profiles
                 (tenant_id, user_id, profile_kind, plan_tier, org_label, tax_ref_masked, status, row_version)
               VALUES ($1, $2, $3, $4, $5, $6, $7, 1)
               RETURNING id, tenant_id, user_id, profile_kind, plan_tier, org_label, tax_ref_masked,
                         status, row_version,
                         created_at::text AS created_at_text,
                         updated_at::text AS updated_at_text`,
              [
                principal.tenantId,
                targetUserId,
                targetKind,
                input.planTier,
                orgLabel,
                taxRefMasked,
                input.status,
              ]
            );
            return {
              conflict: false as const,
              created: true as const,
              profile: formatProfileRow(inserted.rows[0] as Record<string, unknown>),
            };
          }

          if (input.expectedRowVersion === undefined || input.expectedRowVersion < 1) {
            return { conflict: true as const };
          }

          const updated = await c.query(
            `UPDATE atithi_product_v1.onboarding_profiles
             SET plan_tier = $4,
                 org_label = $5,
                 tax_ref_masked = $6,
                 status = $7,
                 row_version = row_version + 1,
                 updated_at = now()
             WHERE tenant_id = $1
               AND user_id = $2
               AND profile_kind = $3
               AND row_version = $8
             RETURNING id, tenant_id, user_id, profile_kind, plan_tier, org_label, tax_ref_masked,
                       status, row_version,
                       created_at::text AS created_at_text,
                       updated_at::text AS updated_at_text`,
            [
              principal.tenantId,
              targetUserId,
              targetKind,
              input.planTier,
              orgLabel,
              taxRefMasked,
              input.status,
              input.expectedRowVersion,
            ]
          );
          if (updated.rows.length === 0) {
            return { conflict: true as const };
          }
          return {
            conflict: false as const,
            created: false as const,
            profile: formatProfileRow(updated.rows[0] as Record<string, unknown>),
          };
        }
      );

      if (outcome.conflict) {
        sendErr(res, 409, 'VERSION_CONFLICT', 'Profile row_version mismatch; refresh and retry');
        return true;
      }
      sendOk(res, outcome.created ? 201 : 200, {
        source: 'PG16_LIVE' as const,
        profile: outcome.profile,
      });
    } catch (err) {
      const mapped = mapPgError(err);
      sendErr(res, mapped.status, mapped.code, mapped.error);
    }
    return true;
  }

  // ── /api/v1/onboarding/venues ─────────────────────────────────────────────
  if (isVenues) {
    if (principal.role !== 'BUYER' && principal.role !== 'ADMIN') {
      sendErr(res, 403, 'FORBIDDEN', 'Only BUYER or ADMIN may access venue geofence configs');
      return true;
    }

    if (method === 'GET') {
      const keyset = parseKeysetParams(
        parsed.searchParams,
        VENUE_SORT_ALLOWLIST,
        'createdAt'
      );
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
            const conds: string[] = ['v.tenant_id = $1'];
            if (principal.role !== 'ADMIN') {
              baseValues.push(principal.userId);
              conds.push(`v.buyer_user_id = $${baseValues.length}`);
            }
            const clause = buildKeysetClause(
              keyset.params,
              'v.id',
              baseValues.length + 1
            );
            if (clause.predicateSql && clause.predicateSql !== 'TRUE') {
              conds.push(clause.predicateSql);
            }

            const q = await runKeysetQuery(Boolean(keyset.params.cursor), () =>
              c.query(
                `SELECT v.id, v.tenant_id, v.buyer_user_id, v.venue_label, v.zone_code,
                        v.radius_meters, v.active, v.row_version,
                        v.created_at::text AS created_at_text,
                        v.updated_at::text AS updated_at_text
                 FROM atithi_product_v1.venue_geofence_configs v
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
                ? encodeKeysetCursor(
                    keyset.params.sortKey,
                    cursorValueForRow(keyset.params.sortKey, last, { createdAt: 'created_at_text' }),
                    String(last.id)
                  )
                : null;
            return {
              source: 'PG16_LIVE' as const,
              items: page.map((r) => formatVenueRow(r as Record<string, unknown>)),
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

    // POST /api/v1/onboarding/venues
    let body: Record<string, unknown>;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      if (err instanceof PayloadTooLargeError) {
        sendErr(res, 413, 'PAYLOAD_TOO_LARGE', err.message);
      } else {
        sendErr(res, 400, 'INVALID_JSON', 'Request body must be valid JSON object');
      }
      return true;
    }
    const parsedBody = createVenueSchema.safeParse(body);
    if (!parsedBody.success) {
      sendErr(res, 400, 'VALIDATION_FAILED', 'Invalid venue geofence config payload');
      return true;
    }
    const input = parsedBody.data;
    const venueLabel = input.venueLabel.trim();
    if (venueLabel.length < 1 || venueLabel.length > 120 || containsWaveOPii(venueLabel)) {
      sendErr(res, 400, 'PII_OR_INVALID_TEXT', 'venueLabel must not contain control chars, raw PII, email, or GPS');
      return true;
    }
    if (principal.role !== 'ADMIN' && input.buyerUserId && input.buyerUserId.toLowerCase() !== principal.userId) {
      sendErr(res, 403, 'FORBIDDEN', 'Cannot create venue config for another buyer');
      return true;
    }
    const targetBuyerId =
      principal.role === 'ADMIN'
        ? (input.buyerUserId ? input.buyerUserId.toLowerCase() : principal.userId)
        : principal.userId;

    const pool = await requireSafePool(res, ctx);
    if (!pool) return true;

    try {
      const venue = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (c) => {
          const q = await c.query(
            `INSERT INTO atithi_product_v1.venue_geofence_configs
               (tenant_id, buyer_user_id, venue_label, zone_code, radius_meters, active, row_version)
             VALUES ($1, $2, $3, $4, $5, $6, 1)
             RETURNING id, tenant_id, buyer_user_id, venue_label, zone_code,
                       radius_meters, active, row_version,
                       created_at::text AS created_at_text,
                       updated_at::text AS updated_at_text`,
            [
              principal.tenantId,
              targetBuyerId,
              venueLabel,
              input.zoneCode,
              input.radiusMeters,
              input.active ?? true,
            ]
          );
          return formatVenueRow(q.rows[0] as Record<string, unknown>);
        }
      );
      sendOk(res, 201, { source: 'PG16_LIVE' as const, venue });
    } catch (err) {
      const mapped = mapPgError(err);
      sendErr(res, mapped.status, mapped.code, mapped.error);
    }
    return true;
  }

  // ── PATCH /api/v1/onboarding/venues/:id ───────────────────────────────────
  if (isVenueItem && venuePatchMatch) {
    if (principal.role !== 'BUYER' && principal.role !== 'ADMIN') {
      sendErr(res, 403, 'FORBIDDEN', 'Only BUYER or ADMIN may update venue geofence configs');
      return true;
    }
    const venueId = venuePatchMatch[1];
    if (!STRICT_UUID_REGEX.test(venueId)) {
      sendErr(res, 400, 'INVALID_ID', 'Venue ID must be a valid UUID');
      return true;
    }

    let body: Record<string, unknown>;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      if (err instanceof PayloadTooLargeError) {
        sendErr(res, 413, 'PAYLOAD_TOO_LARGE', err.message);
      } else {
        sendErr(res, 400, 'INVALID_JSON', 'Request body must be valid JSON object');
      }
      return true;
    }
    const parsedBody = patchVenueSchema.safeParse(body);
    if (!parsedBody.success) {
      sendErr(res, 400, 'VALIDATION_FAILED', 'Invalid venue update payload (expectedRowVersion required)');
      return true;
    }
    const input = parsedBody.data;
    const venueLabel = input.venueLabel === undefined ? undefined : input.venueLabel.trim();
    if (
      venueLabel !== undefined &&
      (venueLabel.length < 1 || venueLabel.length > 120 || containsWaveOPii(venueLabel))
    ) {
      sendErr(res, 400, 'PII_OR_INVALID_TEXT', 'venueLabel must not contain control chars, raw PII, email, or GPS');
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
          const checkVals: unknown[] = [principal.tenantId, venueId.toLowerCase()];
          if (principal.role !== 'ADMIN') {
            checkVals.push(principal.userId);
            checkConds.push(`buyer_user_id = $${checkVals.length}`);
          }
          const exists = await c.query(
            `SELECT id, row_version FROM atithi_product_v1.venue_geofence_configs
             WHERE ${checkConds.join(' AND ')} LIMIT 1`,
            checkVals
          );
          if (exists.rows.length === 0) {
            return { kind: 'NOT_FOUND' as const };
          }

          const sets: string[] = ['row_version = row_version + 1', 'updated_at = now()'];
          const vals: unknown[] = [principal.tenantId, venueId.toLowerCase(), input.expectedRowVersion];
          let idx = 4;
          if (venueLabel !== undefined) {
            sets.push(`venue_label = $${idx++}`);
            vals.push(venueLabel);
          }
          if (input.zoneCode !== undefined) {
            sets.push(`zone_code = $${idx++}`);
            vals.push(input.zoneCode);
          }
          if (input.radiusMeters !== undefined) {
            sets.push(`radius_meters = $${idx++}`);
            vals.push(input.radiusMeters);
          }
          if (input.active !== undefined) {
            sets.push(`active = $${idx++}`);
            vals.push(input.active);
          }
          let extraWhere = '';
          if (principal.role !== 'ADMIN') {
            extraWhere = ` AND buyer_user_id = $${idx++}`;
            vals.push(principal.userId);
          }

          const updated = await c.query(
            `UPDATE atithi_product_v1.venue_geofence_configs
             SET ${sets.join(', ')}
             WHERE tenant_id = $1 AND id = $2 AND row_version = $3${extraWhere}
             RETURNING id, tenant_id, buyer_user_id, venue_label, zone_code,
                       radius_meters, active, row_version,
                       created_at::text AS created_at_text,
                       updated_at::text AS updated_at_text`,
            vals
          );
          if (updated.rows.length === 0) {
            return { kind: 'CONFLICT' as const };
          }
          return {
            kind: 'OK' as const,
            venue: formatVenueRow(updated.rows[0] as Record<string, unknown>),
          };
        }
      );

      if (outcome.kind === 'NOT_FOUND') {
        sendErr(res, 404, 'NOT_FOUND', 'Venue config not found');
      } else if (outcome.kind === 'CONFLICT') {
        sendErr(res, 409, 'VERSION_CONFLICT', 'Venue row_version mismatch; refresh and retry');
      } else {
        sendOk(res, 200, { source: 'PG16_LIVE' as const, venue: outcome.venue });
      }
    } catch (err) {
      const mapped = mapPgError(err);
      sendErr(res, mapped.status, mapped.code, mapped.error);
    }
    return true;
  }

  // ── /api/v1/onboarding/specialist-licences ────────────────────────────────
  if (isLicences) {
    if (principal.role !== 'AGENCY' && principal.role !== 'ADMIN') {
      sendErr(res, 403, 'FORBIDDEN', 'Only AGENCY or ADMIN may access specialist licences');
      return true;
    }

    if (method === 'GET') {
      const keyset = parseKeysetParams(
        parsed.searchParams,
        LICENCE_SORT_ALLOWLIST,
        'createdAt'
      );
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
            const conds: string[] = ['sl.tenant_id = $1'];
            if (principal.role !== 'ADMIN') {
              baseValues.push(principal.userId);
              conds.push(`sl.agency_user_id = $${baseValues.length}`);
            }
            const clause = buildKeysetClause(
              keyset.params,
              'sl.id',
              baseValues.length + 1
            );
            if (clause.predicateSql && clause.predicateSql !== 'TRUE') {
              conds.push(clause.predicateSql);
            }

            const q = await runKeysetQuery(Boolean(keyset.params.cursor), () =>
              c.query(
                `WITH ist_today AS (SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date AS d)
                 SELECT sl.id, sl.tenant_id, sl.agency_user_id, sl.licence_category,
                        sl.ref_masked,
                        sl.expiry_date::text AS expiry_date_text,
                        sl.status,
                        sl.created_at::text AS created_at_text,
                        CASE
                          WHEN sl.expiry_date < ist_today.d THEN 'EXPIRED'
                          WHEN sl.expiry_date <= ist_today.d + 30 THEN 'EXPIRING_SOON'
                          ELSE 'VALID'
                        END AS ist_expiry_state
                 FROM atithi_product_v1.specialist_licences sl
                 CROSS JOIN ist_today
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
                ? encodeKeysetCursor(
                    keyset.params.sortKey,
                    cursorValueForRow(keyset.params.sortKey, last, {
                      createdAt: 'created_at_text',
                      expiryDate: 'expiry_date_text',
                    }),
                    String(last.id)
                  )
                : null;
            return {
              source: 'PG16_LIVE' as const,
              items: page.map((r) => formatLicenceRow(r as Record<string, unknown>)),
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

    // POST /api/v1/onboarding/specialist-licences
    let body: Record<string, unknown>;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      if (err instanceof PayloadTooLargeError) {
        sendErr(res, 413, 'PAYLOAD_TOO_LARGE', err.message);
      } else {
        sendErr(res, 400, 'INVALID_JSON', 'Request body must be valid JSON object');
      }
      return true;
    }
    const parsedBody = createLicenceSchema.safeParse(body);
    if (!parsedBody.success) {
      sendErr(res, 400, 'VALIDATION_FAILED', 'Invalid specialist licence payload (masked ref /^[A-Z]{2,4}-[0-9A-F]{4,8}$/ and valid ISO date required)');
      return true;
    }
    const input = parsedBody.data;
    if (principal.role !== 'ADMIN') {
      if (input.agencyUserId && input.agencyUserId.toLowerCase() !== principal.userId) {
        sendErr(res, 403, 'FORBIDDEN', 'Cannot submit specialist licence for another agency');
        return true;
      }
      if (input.status && input.status !== 'PENDING') {
        sendErr(res, 403, 'ADMIN_ONLY_STATUS', 'Only ADMIN may create a licence as VERIFIED or REJECTED');
        return true;
      }
    }
    const targetAgencyId =
      principal.role === 'ADMIN'
        ? (input.agencyUserId ? input.agencyUserId.toLowerCase() : principal.userId)
        : principal.userId;
    const status: LicenceStatus = principal.role === 'ADMIN' ? (input.status ?? 'PENDING') : 'PENDING';

    const pool = await requireSafePool(res, ctx);
    if (!pool) return true;

    try {
      const licence = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (c) => {
          const q = await c.query(
            `WITH ist_today AS (SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date AS d),
             ins AS (
               INSERT INTO atithi_product_v1.specialist_licences
                 (tenant_id, agency_user_id, licence_category, ref_masked, expiry_date, status)
               VALUES ($1, $2, $3, $4, $5::date, $6)
               RETURNING id, tenant_id, agency_user_id, licence_category, ref_masked,
                         expiry_date, expiry_date::text AS expiry_date_text,
                         status, created_at::text AS created_at_text
             )
             SELECT ins.id, ins.tenant_id, ins.agency_user_id, ins.licence_category,
                    ins.ref_masked, ins.expiry_date_text, ins.status, ins.created_at_text,
                    CASE
                      WHEN ins.expiry_date < ist_today.d THEN 'EXPIRED'
                      WHEN ins.expiry_date <= ist_today.d + 30 THEN 'EXPIRING_SOON'
                      ELSE 'VALID'
                    END AS ist_expiry_state
             FROM ins CROSS JOIN ist_today`,
            [
              principal.tenantId,
              targetAgencyId,
              input.licenceCategory,
              input.refMasked,
              input.expiryDate,
              status,
            ]
          );
          return formatLicenceRow(q.rows[0] as Record<string, unknown>);
        }
      );
      sendOk(res, 201, { source: 'PG16_LIVE' as const, licence });
    } catch (err) {
      const mapped = mapPgError(err);
      sendErr(res, mapped.status, mapped.code, mapped.error);
    }
    return true;
  }

  // ── /api/v1/onboarding/locale ─────────────────────────────────────────────
  if (isLocale) {
    if (method === 'GET') {
      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;
      try {
        const result = await withTenantTx(
          pool,
          { tenantId: principal.tenantId, role: ctx.txRole },
          async (c) => {
            const q = await c.query(
              `SELECT locale, updated_at::text AS updated_at_text
               FROM atithi_product_v1.user_locale_preferences
               WHERE tenant_id = $1 AND user_id = $2
               LIMIT 1`,
              [principal.tenantId, principal.userId]
            );
            const row = q.rows[0] as { locale?: unknown; updated_at_text?: unknown } | undefined;
            return {
              source: 'PG16_LIVE' as const,
              userId: principal.userId,
              locale: (row ? String(row.locale) : 'en') as SupportedLocale,
              updatedAt: row ? String(row.updated_at_text) : null,
            };
          }
        );
        sendOk(res, 200, result);
      } catch (err) {
        const mapped = mapPgError(err);
        sendErr(res, mapped.status, mapped.code, mapped.error);
      }
      return true;
    }

    // PUT /api/v1/onboarding/locale
    let body: Record<string, unknown>;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      if (err instanceof PayloadTooLargeError) {
        sendErr(res, 413, 'PAYLOAD_TOO_LARGE', err.message);
      } else {
        sendErr(res, 400, 'INVALID_JSON', 'Request body must be valid JSON object');
      }
      return true;
    }
    const parsedBody = putLocaleSchema.safeParse(body);
    if (!parsedBody.success) {
      sendErr(res, 400, 'VALIDATION_FAILED', "locale must be one of 'en', 'te', 'hi'");
      return true;
    }

    const pool = await requireSafePool(res, ctx);
    if (!pool) return true;

    try {
      const result = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (c) => {
          const q = await c.query(
            `INSERT INTO atithi_product_v1.user_locale_preferences (tenant_id, user_id, locale, updated_at)
             VALUES ($1, $2, $3, now())
             ON CONFLICT (tenant_id, user_id)
             DO UPDATE SET locale = EXCLUDED.locale, updated_at = now()
             RETURNING locale, updated_at::text AS updated_at_text`,
            [principal.tenantId, principal.userId, parsedBody.data.locale]
          );
          const row = q.rows[0] as { locale: string; updated_at_text: string };
          return {
            source: 'PG16_LIVE' as const,
            userId: principal.userId,
            locale: row.locale as SupportedLocale,
            updatedAt: row.updated_at_text,
          };
        }
      );
      sendOk(res, 200, result);
    } catch (err) {
      const mapped = mapPgError(err);
      sendErr(res, mapped.status, mapped.code, mapped.error);
    }
    return true;
  }

  return false;
}
