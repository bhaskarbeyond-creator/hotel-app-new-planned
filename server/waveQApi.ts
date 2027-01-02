/**
 * AtithiOps V14.68 — Wave Q Day-One Operations API
 * Mounted under `/api/v1/day-one/*`:
 *   - GET/POST  /api/v1/day-one/swaps                          (AGENCY own / ADMIN; BUYER/WORKER -> 403)
 *   - GET       /api/v1/day-one/notifications                  (all authenticated roles, strictly caller-scoped)
 *   - POST      /api/v1/day-one/notifications/read             (all authenticated roles, ownership-checked)
 *   - GET/POST  /api/v1/day-one/ratings                        (all authenticated roles; self-rating 400, duplicate 409)
 *   - GET       /api/v1/day-one/accounting-export/invoices     (ADMIN only — Tally-compatible CSV JSON for I3)
 *
 * Security & Compliance Guarantees:
 *   - Durable product session ONLY, resolved by `authenticateProductRequest` (PACK-W95 cookie-auth
 *     parity): HttpOnly `__Host-ao_session` cookie session with strict same-Origin + session-bound
 *     `X-CSRF-Token` on both mutation routes (swaps POST, ratings POST -> 403 ORIGIN_FORBIDDEN /
 *     CSRF_INVALID), plus an optional `Authorization: Bearer <product-v1 token>` fallback.
 *     Missing/malformed/expired/revoked sessions fail closed (401).
 *   - 60s TTL restricted DB role guard (`!rolsuper && !rolbypassrls` -> 503 DB_ROLE_UNSAFE).
 *   - Forced-RLS tenant-scoped transactions (`withTenantTx`).
 *   - Atomic shift swap inside single tx with `pg_advisory_xact_lock`, IST compliance expiry gate,
 *     GiST overlap exclusion (`23P01` -> `409 WORKER_SHIFT_CONFLICT`, full rollback keeps old shift active),
 *     and append-only `shift_swaps` audit record.
 *   - Microsecond-safe keyset cursors (`created_at::text`).
 *   - ZERO raw Aadhaar/PAN/OTP/phone/email/exact GPS (`containsWaveQPii`).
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

const WAVE_Q_PREFIX = '/api/v1/day-one/';
const MAX_BODY_BYTES = 16 * 1024;
const CONTROL_CHARS_REGEX = /[\u0000-\u001F\u007F]/;
const EMAIL_REGEX = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const EXACT_GPS_PAIR_REGEX = /-?\d{1,3}\.\d{3,}\s*,\s*-?\d{1,3}\.\d{3,}/;
const FY_CODE_REGEX = /^[0-9]{2}-[0-9]{2}$/;

export const WAVE_Q_DB_ROLE_CACHE_TTL_MS = 60_000;
export const TALLY_EXPORT_NOTE = 'Tally-compatible CSV export — live API sync pending';

export const NOTIFICATION_KINDS = ['SHIFT_ALERT', 'OUTBOX', 'DPDP_REQUEST'] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export interface WaveQApiContext {
  pool: QueryablePool | null;
  productApiCtx: ProductApiContext;
  txRole?: 'app_runtime';
}

interface WaveQPrincipal {
  userId: string;
  tenantId: string;
  role: ProductRole;
}

const verifiedRoleCache = new WeakMap<
  QueryablePool,
  { isSafe: boolean; checkedAtMs: number }
>();

export function clearWaveQRestrictedDbRoleCacheForPool(pool: QueryablePool): void {
  verifiedRoleCache.delete(pool);
}

export function containsWaveQPii(raw: string): boolean {
  return (
    CONTROL_CHARS_REGEX.test(raw) ||
    containsObviousRawPii(raw) ||
    EMAIL_REGEX.test(raw) ||
    EXACT_GPS_PAIR_REGEX.test(raw)
  );
}

const uuidSchema = z.string().check(z.refine((v) => STRICT_UUID_REGEX.test(v)));

const createSwapSchema = z.object({
  releasedAssignmentId: uuidSchema,
  replacementWorkerUserId: uuidSchema,
  reason: z.string().check(z.minLength(1), z.maxLength(250)),
});

const markNotificationReadSchema = z.object({
  itemKind: z.enum(NOTIFICATION_KINDS),
  itemId: uuidSchema,
});

const createRatingSchema = z.object({
  bookingId: uuidSchema,
  rateeUserId: uuidSchema,
  score: z.number().check(z.int(), z.minimum(1), z.maximum(5)),
  note: z.optional(z.string().check(z.maxLength(200))),
});

function makeCreatedAtAllowlist(alias: string): Readonly<Record<string, KeysetColumnSpec>> {
  return {
    createdAt: { sqlExpr: `${alias}.created_at`, pgType: 'timestamptz', defaultDir: 'desc' },
  };
}

const SWAP_SORT_ALLOWLIST = makeCreatedAtAllowlist('sw');
const RATING_SORT_ALLOWLIST = makeCreatedAtAllowlist('sr');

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

class SwapDomainError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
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
 * PACK-W95: Cookie-auth parity with `server/attendanceCoverageApi.ts` / `server/waveKApi.ts`.
 *
 * Delegates to `authenticateProductRequest`: HttpOnly `__Host-ao_session` cookie session (strict
 * same-Origin + session-bound CSRF on the swaps/ratings POSTs) OR an optional
 * `Authorization: Bearer` fallback, with durable session state (revoked / idle-timed-out /
 * absolutely-expired / deactivated user / role-changed) revalidated on every request.
 *
 * Fail-closed: returns `null` AFTER writing the response (403 for CSRF/Origin, 401 otherwise).
 */
async function resolveProductPrincipal(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: WaveQApiContext
): Promise<WaveQPrincipal | null> {
  if (!ctx.productApiCtx.productSessionSecret) {
    sendErr(res, 401, 'UNAUTHORIZED', 'Valid durable product session required');
    return null;
  }
  const auth = await authenticateProductRequest(req, ctx.productApiCtx);
  if (!auth.ok) {
    if (auth.status === 403) {
      sendErr(res, 403, auth.error, auth.reason ?? 'Cross-origin or CSRF check failed');
      return null;
    }
    sendErr(res, 401, auth.error, auth.reason ?? 'Valid durable product session required');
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
  if (cached && now - cached.checkedAtMs < WAVE_Q_DB_ROLE_CACHE_TTL_MS) {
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
          console.warn(`[waveQApi] DB role check ROLLBACK failed code=${safeCode}`);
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
  ctx: WaveQApiContext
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

function getPgCode(err: unknown): string {
  return typeof err === 'object' && err !== null && 'code' in err
    ? String((err as { code?: unknown }).code ?? '')
    : '';
}

function mapPgError(err: unknown): { status: number; code: string; error: string } {
  const pgCode = getPgCode(err);
  if (pgCode === '23P01') {
    return {
      status: 409,
      code: 'WORKER_SHIFT_CONFLICT',
      error: 'Replacement worker already has an overlapping shift',
    };
  }
  if (pgCode === '23505') return { status: 409, code: 'CONFLICT', error: 'Record already exists' };
  if (pgCode === '23503') {
    return { status: 400, code: 'INVALID_REFERENCE', error: 'Referenced record not found in tenant' };
  }
  if (pgCode === '23514' || pgCode === '22P02') {
    return { status: 400, code: 'VALIDATION_FAILED', error: 'Input failed database constraint check' };
  }
  return { status: 500, code: 'INTERNAL_ERROR', error: 'Database operation failed' };
}

function formatSwapRow(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    tenantId: String(r.tenant_id),
    bookingId: String(r.booking_id),
    releasedAssignmentId: String(r.released_assignment_id),
    replacementAssignmentId: String(r.replacement_assignment_id),
    initiatedByUserId: String(r.initiated_by_user_id),
    reason: String(r.reason),
    createdAt: String(r.created_at_text),
  };
}

function formatRatingRow(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    tenantId: String(r.tenant_id),
    bookingId: String(r.booking_id),
    raterUserId: String(r.rater_user_id),
    rateeUserId: String(r.ratee_user_id),
    score: Number(r.score),
    note: r.note == null ? null : String(r.note),
    createdAt: String(r.created_at_text),
  };
}

function parseReadLimit(raw: string | null, fallback = 50, max = 100): number {
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) return fallback;
  return Math.min(n, max);
}

const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

export function parseNonNegBigInt(raw: unknown, fieldName: string): bigint {
  const s = typeof raw === 'bigint' ? raw.toString() : String(raw ?? '').trim();
  if (!/^[0-9]+$/.test(s)) {
    throw new SwapDomainError(500, 'INVALID_PAISE_VALUE', `Invalid integer value for ${fieldName}`);
  }
  return BigInt(s);
}

export function bigIntToExactSafeNumber(value: bigint, fieldName: string): number {
  if (value < 0n || value > MAX_SAFE_BIGINT) {
    throw new SwapDomainError(
      422,
      'PAISE_PRECISION_OVERFLOW',
      `Exported ${fieldName} exceeds safe integer precision bound`
    );
  }
  return Number(value);
}

export function computeAccountingExportRowAmounts(row: Record<string, unknown>): {
  gstRateBps: number;
  taxablePaise: number;
  gstPaise: number;
  totalPaise: number;
} {
  const docKind = String(row.doc_kind);
  const storedRateRaw = row.gst_rate_bps;
  const storedRate =
    storedRateRaw !== null && storedRateRaw !== undefined && String(storedRateRaw).trim() !== ''
      ? parseNonNegBigInt(storedRateRaw, 'gst_rate_bps')
      : null;

  if (docKind === 'INV') {
    const taxable = parseNonNegBigInt(row.taxable_paise, 'taxable_paise');
    const gst = parseNonNegBigInt(row.gst_paise, 'gst_paise');
    const total = parseNonNegBigInt(row.total_paise, 'total_paise');
    if (taxable + gst !== total) {
      throw new SwapDomainError(
        500,
        'INVOICE_TOTAL_MISMATCH',
        'Invoice taxable + gst does not equal total'
      );
    }
    const gstRateBps =
      storedRate !== null
        ? storedRate
        : taxable > 0n
          ? (gst * 10_000n + taxable / 2n) / taxable
          : 0n;
    return {
      gstRateBps: bigIntToExactSafeNumber(gstRateBps, 'gstRateBps'),
      taxablePaise: bigIntToExactSafeNumber(taxable, 'taxablePaise'),
      gstPaise: bigIntToExactSafeNumber(gst, 'gstPaise'),
      totalPaise: bigIntToExactSafeNumber(total, 'totalPaise'),
    };
  }

  const total = parseNonNegBigInt(row.total_paise, 'total_paise');
  const invTaxable = parseNonNegBigInt(row.inv_taxable_paise, 'inv_taxable_paise');
  const invGst = parseNonNegBigInt(row.inv_gst_paise, 'inv_gst_paise');
  const invTotal = parseNonNegBigInt(row.inv_total_paise, 'inv_total_paise');
  if (invTaxable + invGst !== invTotal) {
    throw new SwapDomainError(
      500,
      'INVOICE_TOTAL_MISMATCH',
      'Parent invoice taxable + gst does not equal total'
    );
  }
  const gst = invTotal > 0n ? (total * invGst + invTotal / 2n) / invTotal : 0n;
  const taxable = total - gst;
  const gstRateBps =
    storedRate !== null
      ? storedRate
      : invTaxable > 0n
        ? (invGst * 10_000n + invTaxable / 2n) / invTaxable
        : 0n;
  return {
    gstRateBps: bigIntToExactSafeNumber(gstRateBps, 'gstRateBps'),
    taxablePaise: bigIntToExactSafeNumber(taxable, 'taxablePaise'),
    gstPaise: bigIntToExactSafeNumber(gst, 'gstPaise'),
    totalPaise: bigIntToExactSafeNumber(total, 'totalPaise'),
  };
}

async function verifyBookingParticipant(
  c: { query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> },
  tenantId: string,
  bookingId: string,
  booking: { buyer_user_id: string; property_id: string },
  userId: string,
  role: ProductRole
): Promise<boolean> {
  if (role === 'BUYER') {
    if (String(booking.buyer_user_id).toLowerCase() === userId) {
      return true;
    }
    const callerQ = await c.query(
      `SELECT property_id
       FROM atithi_product_v1.users
       WHERE tenant_id = $1 AND id = $2
       LIMIT 1`,
      [tenantId, userId]
    );
    const callerPropId = (callerQ.rows[0] as { property_id?: string | null } | undefined)?.property_id;
    return (
      callerPropId != null &&
      String(callerPropId).toLowerCase() === String(booking.property_id).toLowerCase()
    );
  }
  if (role === 'AGENCY') {
    const agQ = await c.query(
      `SELECT 1
       WHERE EXISTS (
         SELECT 1 FROM atithi_product_v1.worker_shift_assignments
         WHERE tenant_id = $1 AND booking_id = $2 AND agency_user_id = $3
           AND status IN ('ACTIVE', 'CONFIRMED')
       ) OR EXISTS (
         SELECT 1 FROM atithi_product_v1.shift_quotes
         WHERE tenant_id = $1 AND booking_id = $2 AND agency_user_id = $3
           AND status = 'ACCEPTED'
       ) OR EXISTS (
         SELECT 1 FROM atithi_product_v1.assignments a
         JOIN atithi_product_v1.workers w ON w.tenant_id = a.tenant_id AND w.id = a.worker_id
         WHERE a.tenant_id = $1 AND a.booking_id = $2 AND w.agency_id = $3
           AND a.status = 'ACCEPTED'
       )`,
      [tenantId, bookingId, userId]
    );
    return agQ.rows.length > 0;
  }
  if (role === 'WORKER') {
    const wkQ = await c.query(
      `SELECT 1
       WHERE EXISTS (
         SELECT 1 FROM atithi_product_v1.worker_shift_assignments
         WHERE tenant_id = $1 AND booking_id = $2 AND worker_user_id = $3
           AND status IN ('ACTIVE', 'CONFIRMED')
       ) OR EXISTS (
         SELECT 1 FROM atithi_product_v1.assignments a
         JOIN atithi_product_v1.workers w ON w.tenant_id = a.tenant_id AND w.id = a.worker_id
         WHERE a.tenant_id = $1 AND a.booking_id = $2 AND w.user_id = $3
           AND a.status = 'ACCEPTED'
       )`,
      [tenantId, bookingId, userId]
    );
    return wkQ.rows.length > 0;
  }
  return false;
}

export async function handleWaveQRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: WaveQApiContext
): Promise<boolean> {
  const rawUrl = req.url ?? '/';
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl, 'http://127.0.0.1');
  } catch {
    return false;
  }
  const pathname = parsedUrl.pathname;
  if (!pathname.startsWith(WAVE_Q_PREFIX)) return false;

  const method = (req.method ?? 'GET').toUpperCase();
  const subpath = pathname.slice(WAVE_Q_PREFIX.length);

  // Known Wave Q routes check so unknown subpaths still fall through cleanly
  const isKnownRoute =
    subpath === 'swaps' ||
    subpath === 'notifications' ||
    subpath === 'notifications/read' ||
    subpath === 'ratings' ||
    subpath === 'accounting-export/invoices';
  if (!isKnownRoute) return false;

  // PACK-W95: cookie session + optional Bearer fallback. Runs AFTER the known-route fallthrough and
  // BEFORE RBAC/pool access, so an unauthenticated or CSRF-less cookie mutation is rejected without
  // touching PostgreSQL and without leaking which swap/rating routes exist.
  const principal = await resolveProductPrincipal(req, res, ctx);
  if (!principal) return true;

  // ── 1. /api/v1/day-one/swaps (AGENCY own / ADMIN) ─────────────────────────
  if (subpath === 'swaps') {
    if (principal.role !== 'AGENCY' && principal.role !== 'ADMIN') {
      sendErr(res, 403, 'FORBIDDEN', 'Only AGENCY or ADMIN may manage shift swaps');
      return true;
    }

    if (method === 'GET') {
      const keyset = parseKeysetParams(parsedUrl.searchParams, SWAP_SORT_ALLOWLIST, 'createdAt');
      if (!keyset.ok) {
        sendErr(res, 400, 'INVALID_QUERY', keyset.error);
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
            const values: unknown[] = [principal.tenantId];
            let whereSql = `sw.tenant_id = $1`;
            if (principal.role === 'AGENCY') {
              values.push(principal.userId);
              whereSql += ` AND (sw.initiated_by_user_id = $${values.length} OR EXISTS (
                SELECT 1 FROM atithi_product_v1.worker_shift_assignments wa
                WHERE wa.tenant_id = sw.tenant_id
                  AND wa.id = sw.released_assignment_id
                  AND wa.agency_user_id = $${values.length}
              ))`;
            }
            const clause = buildKeysetClause(keyset.params, 'sw.id', values.length + 1);
            values.push(...clause.values);
            if (clause.predicateSql) whereSql += ` AND ${clause.predicateSql}`;
            values.push(limit + 1);

            const q = await runKeysetQuery(Boolean(keyset.params.cursor), () =>
              c.query(
                `SELECT
                   sw.id,
                   sw.tenant_id,
                   sw.booking_id,
                   sw.released_assignment_id,
                   sw.replacement_assignment_id,
                   sw.initiated_by_user_id,
                   sw.reason,
                   sw.created_at::text AS created_at_text
                 FROM atithi_product_v1.shift_swaps sw
                 WHERE ${whereSql}
                 ${clause.orderBySql}
                 LIMIT $${values.length}`,
                values
              )
            );
            const rows = q.rows as Record<string, unknown>[];
            const hasMore = rows.length > limit;
            const page = hasMore ? rows.slice(0, limit) : rows;
            const items = page.map(formatSwapRow);
            const nextCursor =
              hasMore && page.length > 0
                ? encodeKeysetCursor(
                    keyset.params.sortKey,
                    String(page[page.length - 1].created_at_text),
                    String(page[page.length - 1].id)
                  )
                : null;
            return { items, nextCursor };
          }
        );
        sendOk(res, 200, { source: 'PG16_LIVE', ...result });
      } catch (err) {
        if (err instanceof KeysetCursorError) {
          sendErr(res, 400, 'INVALID_CURSOR', err.message);
          return true;
        }
        const mapped = mapPgError(err);
        sendErr(res, mapped.status, mapped.code, mapped.error);
      }
      return true;
    }

    if (method === 'POST') {
      let body: Record<string, unknown>;
      try {
        body = await readJsonBody(req);
      } catch (err) {
        if (err instanceof PayloadTooLargeError) {
          sendErr(res, 413, 'PAYLOAD_TOO_LARGE', err.message);
          return true;
        }
        sendErr(res, 400, 'INVALID_JSON', 'Request body must be a valid JSON object');
        return true;
      }
      const parsed = createSwapSchema.safeParse(body);
      if (!parsed.success) {
        sendErr(res, 400, 'VALIDATION_FAILED', 'Invalid shift swap payload');
        return true;
      }
      const input = parsed.data;
      const reasonTrimmed = input.reason.trim();
      if (!reasonTrimmed || containsWaveQPii(reasonTrimmed)) {
        sendErr(res, 400, 'RAW_PII_NOT_ALLOWED', 'Reason must not be empty or contain raw PII/control chars');
        return true;
      }
      const releasedId = input.releasedAssignmentId.toLowerCase();
      const replacementWorkerId = input.replacementWorkerUserId.toLowerCase();

      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      try {
        const result = await withTenantTx(
          pool,
          { tenantId: principal.tenantId, role: ctx.txRole },
          async (c) => {
            // 1. Lock the existing assignment FOR UPDATE
            const curQ = await c.query(
              `SELECT id, tenant_id, booking_id, agency_user_id, worker_user_id, shift_start, shift_end, status
               FROM atithi_product_v1.worker_shift_assignments
               WHERE tenant_id = $1 AND id = $2
               FOR UPDATE`,
              [principal.tenantId, releasedId]
            );
            const cur = curQ.rows[0] as
              | {
                  id: string;
                  tenant_id: string;
                  booking_id: string;
                  agency_user_id: string;
                  worker_user_id: string;
                  shift_start: unknown;
                  shift_end: unknown;
                  status: string;
                }
              | undefined;
            if (!cur) {
              throw new SwapDomainError(404, 'ASSIGNMENT_NOT_FOUND', 'Assignment not found in tenant');
            }
            const agencyUserId = String(cur.agency_user_id).toLowerCase();
            if (principal.role === 'AGENCY' && agencyUserId !== principal.userId) {
              throw new SwapDomainError(403, 'FORBIDDEN', 'Agency may only swap its own assignments');
            }
            if (cur.status !== 'ACTIVE' && cur.status !== 'CONFIRMED') {
              throw new SwapDomainError(
                409,
                'ASSIGNMENT_NOT_ACTIVE',
                'Only ACTIVE or CONFIRMED assignments may be swapped'
              );
            }

            // 2. Serialize swaps/assignments per tenant + agency
            await c.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
              `${principal.tenantId}:${agencyUserId}`,
            ]);

            // 3. Enforce non-expired compliance doc in IST
            const compQ = await c.query(
              `SELECT 1
               FROM atithi_product_v1.agency_compliance_docs
               WHERE tenant_id = $1
                 AND agency_user_id = $2
                 AND expiry_date >= (now() AT TIME ZONE 'Asia/Kolkata')::date
                 AND status <> 'REJECTED'
               LIMIT 1`,
              [principal.tenantId, agencyUserId]
            );
            if (compQ.rows.length === 0) {
              throw new SwapDomainError(
                409,
                'COMPLIANCE_EXPIRED',
                'Agency has no valid non-expired compliance document'
              );
            }

            // 4. Reject same-worker swap
            if (replacementWorkerId === String(cur.worker_user_id).toLowerCase()) {
              throw new SwapDomainError(400, 'SAME_WORKER', 'Replacement worker must differ from released worker');
            }

            // 5. Verify replacement worker exists in tenant with role WORKER
            const workerQ = await c.query(
              `SELECT id FROM atithi_product_v1.users
               WHERE tenant_id = $1 AND id = $2 AND role = 'WORKER'
               LIMIT 1`,
              [principal.tenantId, replacementWorkerId]
            );
            if (workerQ.rows.length === 0) {
              throw new SwapDomainError(
                404,
                'WORKER_NOT_FOUND',
                'Replacement worker not found in tenant'
              );
            }

            // 6. Release old assignment
            const relQ = await c.query(
              `UPDATE atithi_product_v1.worker_shift_assignments
               SET status = 'RELEASED', updated_at = now()
               WHERE tenant_id = $1 AND id = $2 AND status IN ('ACTIVE', 'CONFIRMED')
               RETURNING id`,
              [principal.tenantId, releasedId]
            );
            if (relQ.rows.length === 0) {
              throw new SwapDomainError(409, 'ASSIGNMENT_NOT_ACTIVE', 'Assignment is no longer active');
            }

            // 7. Insert replacement assignment (GiST overlap constraint raises 23P01 -> full rollback!)
            const newAssignId = crypto.randomUUID();
            await c.query(
              `INSERT INTO atithi_product_v1.worker_shift_assignments
                 (id, tenant_id, booking_id, agency_user_id, worker_user_id, shift_start, shift_end, status)
               VALUES ($1, $2, $3, $4, $5, $6, $7, 'CONFIRMED')`,
              [
                newAssignId,
                principal.tenantId,
                cur.booking_id,
                agencyUserId,
                replacementWorkerId,
                cur.shift_start,
                cur.shift_end,
              ]
            );

            // 8. Append immutable swap audit row
            const swapId = crypto.randomUUID();
            const swapQ = await c.query(
              `INSERT INTO atithi_product_v1.shift_swaps
                 (id, tenant_id, booking_id, released_assignment_id, replacement_assignment_id, initiated_by_user_id, reason)
               VALUES ($1, $2, $3, $4, $5, $6, $7)
               RETURNING
                 id, tenant_id, booking_id, released_assignment_id,
                 replacement_assignment_id, initiated_by_user_id, reason,
                 created_at::text AS created_at_text`,
              [
                swapId,
                principal.tenantId,
                cur.booking_id,
                releasedId,
                newAssignId,
                principal.userId,
                reasonTrimmed,
              ]
            );

            return {
              source: 'PG16_LIVE' as const,
              releasedAssignmentId: releasedId,
              replacementAssignmentId: newAssignId,
              swap: formatSwapRow(swapQ.rows[0] as Record<string, unknown>),
            };
          }
        );
        sendOk(res, 201, result);
      } catch (err) {
        if (err instanceof SwapDomainError) {
          sendErr(res, err.status, err.code, err.message);
          return true;
        }
        const mapped = mapPgError(err);
        sendErr(res, mapped.status, mapped.code, mapped.error);
      }
      return true;
    }

    setMethodAllowHeader(res, ['GET', 'POST']); // RFC 9110 15.5.6
    sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
    return true;
  }

  // ── 2. /api/v1/day-one/notifications (any authenticated role) ─────────────
  if (subpath === 'notifications') {
    if (method !== 'GET') {
      setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }
    const kindParam = (parsedUrl.searchParams.get('kind') ?? 'ALL').toUpperCase();
    if (
      kindParam !== 'ALL' &&
      kindParam !== 'SHIFT_ALERT' &&
      kindParam !== 'OUTBOX' &&
      kindParam !== 'DPDP_REQUEST'
    ) {
      sendErr(res, 400, 'INVALID_QUERY', 'Invalid notification kind filter');
      return true;
    }
    const unreadOnly = parsedUrl.searchParams.get('unreadOnly') === 'true';
    const limit = parseReadLimit(parsedUrl.searchParams.get('limit'), 50, 100);

    const pool = await requireSafePool(res, ctx);
    if (!pool) return true;

    try {
      const result = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (c) => {
          const params: unknown[] = [principal.tenantId, principal.userId];
          let alertScopeSql: string;
          let outboxScopeSql: string;
          let dpdpScopeSql: string;

          if (principal.role === 'ADMIN') {
            alertScopeSql = 'TRUE';
            outboxScopeSql = 'TRUE';
            dpdpScopeSql = 'TRUE';
          } else if (principal.role === 'WORKER') {
            alertScopeSql = 'sa.worker_user_id = $2';
            outboxScopeSql = 'no.recipient_user_id = $2';
            dpdpScopeSql = 'dr.requester_user_id = $2';
          } else if (principal.role === 'BUYER') {
            alertScopeSql = `(sa.created_by_user_id = $2 OR EXISTS (
              SELECT 1 FROM atithi_product_v1.bookings b
              WHERE b.tenant_id = sa.tenant_id
                AND b.id::text = sa.shift_ref
                AND b.buyer_user_id = $2
            ))`;
            outboxScopeSql = 'no.recipient_user_id = $2';
            dpdpScopeSql = 'dr.requester_user_id = $2';
          } else {
            // AGENCY
            alertScopeSql = `(sa.created_by_user_id = $2 OR EXISTS (
              SELECT 1 FROM atithi_product_v1.worker_shift_assignments wa
              WHERE wa.tenant_id = sa.tenant_id
                AND wa.booking_id::text = sa.shift_ref
                AND wa.agency_user_id = $2
            ))`;
            outboxScopeSql = 'no.recipient_user_id = $2';
            dpdpScopeSql = 'dr.requester_user_id = $2';
          }

          const baseCte = `
            WITH combined AS (
              SELECT
                'SHIFT_ALERT'::text AS item_kind,
                sa.id AS item_id,
                (sa.alert_type || ' · ' || sa.shift_ref) AS title,
                sa.status AS status,
                CASE
                  WHEN sa.alert_type = 'SOS_STANDBY' THEN 'HIGH'
                  WHEN sa.alert_type = 'CANNOT_MAKE_IT' THEN 'MEDIUM'
                  ELSE 'INFO'
                END AS severity,
                (nr.read_at IS NOT NULL) AS is_read,
                nr.read_at::text AS read_at_text,
                sa.created_at AS sort_ts,
                sa.created_at::text AS created_at_text
              FROM atithi_product_v1.shift_alerts sa
              LEFT JOIN atithi_product_v1.notification_reads nr
                ON nr.tenant_id = sa.tenant_id
               AND nr.user_id = $2
               AND nr.item_kind = 'SHIFT_ALERT'
               AND nr.item_id = sa.id
              WHERE sa.tenant_id = $1 AND ${alertScopeSql}

              UNION ALL

              SELECT
                'OUTBOX'::text AS item_kind,
                no.id AS item_id,
                (no.template_key || ' · ' || no.purpose) AS title,
                no.status AS status,
                CASE WHEN no.status = 'FAILED' THEN 'MEDIUM' ELSE 'INFO' END AS severity,
                (nr.read_at IS NOT NULL) AS is_read,
                nr.read_at::text AS read_at_text,
                no.created_at AS sort_ts,
                no.created_at::text AS created_at_text
              FROM atithi_product_v1.notification_outbox no
              LEFT JOIN atithi_product_v1.notification_reads nr
                ON nr.tenant_id = no.tenant_id
               AND nr.user_id = $2
               AND nr.item_kind = 'OUTBOX'
               AND nr.item_id = no.id
              WHERE no.tenant_id = $1 AND ${outboxScopeSql}

              UNION ALL

              SELECT
                'DPDP_REQUEST'::text AS item_kind,
                dr.id AS item_id,
                ('DPDP · ' || dr.request_kind) AS title,
                dr.status AS status,
                'INFO'::text AS severity,
                (nr.read_at IS NOT NULL) AS is_read,
                nr.read_at::text AS read_at_text,
                dr.created_at AS sort_ts,
                dr.created_at::text AS created_at_text
              FROM atithi_product_v1.dpdp_requests dr
              LEFT JOIN atithi_product_v1.notification_reads nr
                ON nr.tenant_id = dr.tenant_id
               AND nr.user_id = $2
               AND nr.item_kind = 'DPDP_REQUEST'
               AND nr.item_id = dr.id
              WHERE dr.tenant_id = $1 AND ${dpdpScopeSql}
            )
          `;

          const unreadQ = await c.query(
            `${baseCte} SELECT COUNT(*)::int AS unread_count FROM combined WHERE NOT is_read`,
            params
          );
          const unreadCount = Number(
            (unreadQ.rows[0] as { unread_count?: unknown } | undefined)?.unread_count ?? 0
          );

          const filterClauses: string[] = [];
          const listParams = [...params];
          if (kindParam !== 'ALL') {
            listParams.push(kindParam);
            filterClauses.push(`item_kind = $${listParams.length}`);
          }
          if (unreadOnly) {
            filterClauses.push(`NOT is_read`);
          }
          listParams.push(limit);
          const whereClause =
            filterClauses.length > 0 ? `WHERE ${filterClauses.join(' AND ')}` : '';

          const listQ = await c.query(
            `${baseCte}
             SELECT item_kind, item_id, title, status, severity, is_read, read_at_text, created_at_text
             FROM combined
             ${whereClause}
             ORDER BY sort_ts DESC, item_id DESC
             LIMIT $${listParams.length}`,
            listParams
          );
          const items = (listQ.rows as Record<string, unknown>[]).map((r) => ({
            itemKind: String(r.item_kind) as NotificationKind,
            itemId: String(r.item_id),
            title: String(r.title),
            status: String(r.status),
            severity: String(r.severity) as 'HIGH' | 'MEDIUM' | 'INFO',
            read: Boolean(r.is_read),
            readAt: r.read_at_text == null ? null : String(r.read_at_text),
            createdAt: String(r.created_at_text),
          }));

          return { items, unreadCount };
        }
      );
      sendOk(res, 200, { source: 'PG16_LIVE', ...result });
    } catch (err) {
      const mapped = mapPgError(err);
      sendErr(res, mapped.status, mapped.code, mapped.error);
    }
    return true;
  }

  // ── 3. /api/v1/day-one/notifications/read (any authenticated role) ────────
  if (subpath === 'notifications/read') {
    if (method !== 'POST') {
      setMethodAllowHeader(res, ['POST']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }
    let body: Record<string, unknown>;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      if (err instanceof PayloadTooLargeError) {
        sendErr(res, 413, 'PAYLOAD_TOO_LARGE', err.message);
        return true;
      }
      sendErr(res, 400, 'INVALID_JSON', 'Request body must be a valid JSON object');
      return true;
    }
    const parsed = markNotificationReadSchema.safeParse(body);
    if (!parsed.success) {
      sendErr(res, 400, 'VALIDATION_FAILED', 'Invalid notification read payload');
      return true;
    }
    const itemKind = parsed.data.itemKind;
    const itemId = parsed.data.itemId.toLowerCase();

    const pool = await requireSafePool(res, ctx);
    if (!pool) return true;

    try {
      const found = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (c) => {
          // Verify item exists AND is visible to this caller (prevents cross-user ID probing)
          let existsQ;
          if (itemKind === 'SHIFT_ALERT') {
            if (principal.role === 'ADMIN') {
              existsQ = await c.query(
                `SELECT 1 FROM atithi_product_v1.shift_alerts WHERE tenant_id = $1 AND id = $2 LIMIT 1`,
                [principal.tenantId, itemId]
              );
            } else if (principal.role === 'WORKER') {
              existsQ = await c.query(
                `SELECT 1 FROM atithi_product_v1.shift_alerts
                 WHERE tenant_id = $1 AND id = $2 AND worker_user_id = $3 LIMIT 1`,
                [principal.tenantId, itemId, principal.userId]
              );
            } else if (principal.role === 'BUYER') {
              existsQ = await c.query(
                `SELECT 1 FROM atithi_product_v1.shift_alerts sa
                 WHERE sa.tenant_id = $1 AND sa.id = $2
                   AND (sa.created_by_user_id = $3 OR EXISTS (
                     SELECT 1 FROM atithi_product_v1.bookings b
                     WHERE b.tenant_id = sa.tenant_id
                       AND b.id::text = sa.shift_ref
                       AND b.buyer_user_id = $3
                   ))
                 LIMIT 1`,
                [principal.tenantId, itemId, principal.userId]
              );
            } else {
              existsQ = await c.query(
                `SELECT 1 FROM atithi_product_v1.shift_alerts sa
                 WHERE sa.tenant_id = $1 AND sa.id = $2
                   AND (sa.created_by_user_id = $3 OR EXISTS (
                     SELECT 1 FROM atithi_product_v1.worker_shift_assignments wa
                     WHERE wa.tenant_id = sa.tenant_id
                       AND wa.booking_id::text = sa.shift_ref
                       AND wa.agency_user_id = $3
                   ))
                 LIMIT 1`,
                [principal.tenantId, itemId, principal.userId]
              );
            }
          } else if (itemKind === 'OUTBOX') {
            existsQ =
              principal.role === 'ADMIN'
                ? await c.query(
                    `SELECT 1 FROM atithi_product_v1.notification_outbox WHERE tenant_id = $1 AND id = $2 LIMIT 1`,
                    [principal.tenantId, itemId]
                  )
                : await c.query(
                    `SELECT 1 FROM atithi_product_v1.notification_outbox
                     WHERE tenant_id = $1 AND id = $2 AND recipient_user_id = $3 LIMIT 1`,
                    [principal.tenantId, itemId, principal.userId]
                  );
          } else {
            existsQ =
              principal.role === 'ADMIN'
                ? await c.query(
                    `SELECT 1 FROM atithi_product_v1.dpdp_requests WHERE tenant_id = $1 AND id = $2 LIMIT 1`,
                    [principal.tenantId, itemId]
                  )
                : await c.query(
                    `SELECT 1 FROM atithi_product_v1.dpdp_requests
                     WHERE tenant_id = $1 AND id = $2 AND requester_user_id = $3 LIMIT 1`,
                    [principal.tenantId, itemId, principal.userId]
                  );
          }
          if (existsQ.rows.length === 0) return false;

          await c.query(
            `INSERT INTO atithi_product_v1.notification_reads (tenant_id, user_id, item_kind, item_id)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (tenant_id, user_id, item_kind, item_id) DO NOTHING`,
            [principal.tenantId, principal.userId, itemKind, itemId]
          );
          return true;
        }
      );
      if (!found) {
        sendErr(res, 404, 'NOTIFICATION_NOT_FOUND', 'Notification not found or not accessible');
        return true;
      }
      sendOk(res, 200, { source: 'PG16_LIVE', itemKind, itemId, read: true });
    } catch (err) {
      const mapped = mapPgError(err);
      sendErr(res, mapped.status, mapped.code, mapped.error);
    }
    return true;
  }

  // ── 4. /api/v1/day-one/ratings (any authenticated role) ───────────────────
  if (subpath === 'ratings') {
    if (method === 'GET') {
      const keyset = parseKeysetParams(parsedUrl.searchParams, RATING_SORT_ALLOWLIST, 'createdAt');
      if (!keyset.ok) {
        sendErr(res, 400, 'INVALID_QUERY', keyset.error);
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
            const values: unknown[] = [principal.tenantId];
            let whereSql = `sr.tenant_id = $1`;
            if (principal.role !== 'ADMIN') {
              values.push(principal.userId);
              whereSql += ` AND (sr.rater_user_id = $${values.length} OR sr.ratee_user_id = $${values.length})`;
            }
            const clause = buildKeysetClause(keyset.params, 'sr.id', values.length + 1);
            values.push(...clause.values);
            if (clause.predicateSql) whereSql += ` AND ${clause.predicateSql}`;
            values.push(limit + 1);

            const q = await runKeysetQuery(Boolean(keyset.params.cursor), () =>
              c.query(
                `SELECT
                   sr.id, sr.tenant_id, sr.booking_id, sr.rater_user_id,
                   sr.ratee_user_id, sr.score, sr.note,
                   sr.created_at::text AS created_at_text
                 FROM atithi_product_v1.shift_ratings sr
                 WHERE ${whereSql}
                 ${clause.orderBySql}
                 LIMIT $${values.length}`,
                values
              )
            );
            const rows = q.rows as Record<string, unknown>[];
            const hasMore = rows.length > limit;
            const page = hasMore ? rows.slice(0, limit) : rows;
            const items = page.map(formatRatingRow);
            const nextCursor =
              hasMore && page.length > 0
                ? encodeKeysetCursor(
                    keyset.params.sortKey,
                    String(page[page.length - 1].created_at_text),
                    String(page[page.length - 1].id)
                  )
                : null;
            return { items, nextCursor };
          }
        );
        sendOk(res, 200, { source: 'PG16_LIVE', ...result });
      } catch (err) {
        if (err instanceof KeysetCursorError) {
          sendErr(res, 400, 'INVALID_CURSOR', err.message);
          return true;
        }
        const mapped = mapPgError(err);
        sendErr(res, mapped.status, mapped.code, mapped.error);
      }
      return true;
    }

    if (method === 'POST') {
      let body: Record<string, unknown>;
      try {
        body = await readJsonBody(req);
      } catch (err) {
        if (err instanceof PayloadTooLargeError) {
          sendErr(res, 413, 'PAYLOAD_TOO_LARGE', err.message);
          return true;
        }
        sendErr(res, 400, 'INVALID_JSON', 'Request body must be a valid JSON object');
        return true;
      }
      const parsed = createRatingSchema.safeParse(body);
      if (!parsed.success) {
        sendErr(res, 400, 'VALIDATION_FAILED', 'Invalid rating payload');
        return true;
      }
      const bookingId = parsed.data.bookingId.toLowerCase();
      const rateeUserId = parsed.data.rateeUserId.toLowerCase();
      if (rateeUserId === principal.userId) {
        sendErr(res, 400, 'SELF_RATING_FORBIDDEN', 'Users cannot rate themselves');
        return true;
      }
      const noteClean =
        parsed.data.note === undefined ? null : parsed.data.note.trim() || null;
      if (noteClean !== null && containsWaveQPii(noteClean)) {
        sendErr(res, 400, 'RAW_PII_NOT_ALLOWED', 'Note must not contain raw PII or control characters');
        return true;
      }

      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      try {
        const item = await withTenantTx(
          pool,
          { tenantId: principal.tenantId, role: ctx.txRole },
          async (c) => {
            const bQ = await c.query(
              `SELECT buyer_user_id, property_id, status, ends_at::text AS ends_at_text
               FROM atithi_product_v1.bookings
               WHERE tenant_id = $1 AND id = $2
               LIMIT 1`,
              [principal.tenantId, bookingId]
            );
            if (bQ.rows.length === 0) {
              throw new SwapDomainError(404, 'BOOKING_NOT_FOUND', 'Booking not found in tenant');
            }
            const booking = bQ.rows[0] as {
              buyer_user_id: string;
              property_id: string;
              status: string;
              ends_at_text: string;
            };

            if (booking.status === 'CANCELLED') {
              throw new SwapDomainError(
                409,
                'BOOKING_CANCELLED',
                'Cancelled bookings cannot be rated'
              );
            }

            // Enforce participation before/or alongside completion so non-participants still fail 403 FORBIDDEN cleanly
            if (principal.role !== 'ADMIN') {
              const participated = await verifyBookingParticipant(
                c,
                principal.tenantId,
                bookingId,
                booking,
                principal.userId,
                principal.role
              );
              if (!participated) {
                throw new SwapDomainError(
                  403,
                  'FORBIDDEN',
                  'Only verified booking participants or ADMIN may submit ratings for this booking'
                );
              }
            }

            const endsAtMs = Date.parse(booking.ends_at_text);
            const hasEndedWindow =
              Number.isFinite(endsAtMs) &&
              endsAtMs <= Date.now() &&
              (booking.status === 'ALLOCATED' || booking.status === 'IN_PROGRESS');
            let shiftCompleted =
              booking.status === 'RECONCILING' ||
              booking.status === 'CLOSED' ||
              hasEndedWindow;
            if (!shiftCompleted && booking.status !== 'OPEN') {
              const scQ = await c.query(
                `SELECT 1
                 FROM atithi_product_v1.finance_shift_closes
                 WHERE tenant_id = $1 AND booking_id = $2
                 LIMIT 1`,
                [principal.tenantId, bookingId]
              );
              shiftCompleted = scQ.rows.length > 0;
            }
            if (!shiftCompleted) {
              throw new SwapDomainError(
                409,
                'SHIFT_NOT_COMPLETED',
                'Ratings can only be submitted after shift completion or reconciliation'
              );
            }

            const uQ = await c.query(
              `SELECT role FROM atithi_product_v1.users WHERE tenant_id = $1 AND id = $2 LIMIT 1`,
              [principal.tenantId, rateeUserId]
            );
            if (uQ.rows.length === 0) {
              throw new SwapDomainError(404, 'RATEE_NOT_FOUND', 'Ratee user not found in tenant');
            }
            const rateeRole = String((uQ.rows[0] as { role: string }).role) as ProductRole;
            if (rateeRole !== 'ADMIN') {
              const rateeParticipated = await verifyBookingParticipant(
                c,
                principal.tenantId,
                bookingId,
                booking,
                rateeUserId,
                rateeRole
              );
              if (!rateeParticipated) {
                throw new SwapDomainError(
                  403,
                  'RATEE_NOT_PARTICIPANT',
                  'Ratee user did not participate in this booking'
                );
              }
            }
            const ins = await c.query(
              `INSERT INTO atithi_product_v1.shift_ratings
                 (id, tenant_id, booking_id, rater_user_id, ratee_user_id, score, note)
               VALUES ($1, $2, $3, $4, $5, $6, $7)
               RETURNING
                 id, tenant_id, booking_id, rater_user_id, ratee_user_id, score, note,
                 created_at::text AS created_at_text`,
              [
                crypto.randomUUID(),
                principal.tenantId,
                bookingId,
                principal.userId,
                rateeUserId,
                parsed.data.score,
                noteClean,
              ]
            );
            return formatRatingRow(ins.rows[0] as Record<string, unknown>);
          }
        );
        sendOk(res, 201, { source: 'PG16_LIVE', item });
      } catch (err) {
        if (err instanceof SwapDomainError) {
          sendErr(res, err.status, err.code, err.message);
          return true;
        }
        const pgCode = getPgCode(err);
        if (pgCode === '23505') {
          sendErr(res, 409, 'ALREADY_RATED', 'You have already rated this user for this booking');
          return true;
        }
        const mapped = mapPgError(err);
        sendErr(res, mapped.status, mapped.code, mapped.error);
      }
      return true;
    }

    setMethodAllowHeader(res, ['GET', 'POST']); // RFC 9110 15.5.6
    sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
    return true;
  }

  // ── 5. /api/v1/day-one/accounting-export/invoices (ADMIN only — I3) ───────
  if (subpath === 'accounting-export/invoices') {
    if (method !== 'GET') {
      setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }
    if (principal.role !== 'ADMIN') {
      sendErr(res, 403, 'FORBIDDEN', 'Only ADMIN may export accounting invoice rows');
      return true;
    }
    const fyCodeRaw = parsedUrl.searchParams.get('fyCode');
    const fyCode = fyCodeRaw && fyCodeRaw.trim() ? fyCodeRaw.trim() : null;
    if (fyCode !== null && !FY_CODE_REGEX.test(fyCode)) {
      sendErr(res, 400, 'INVALID_QUERY', 'fyCode must match NN-NN (e.g. 26-27)');
      return true;
    }

    const pool = await requireSafePool(res, ctx);
    if (!pool) return true;

    try {
      const rows = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (c) => {
          const params: unknown[] = [principal.tenantId];
          let fyFilterInv = '';
          let fyFilterNote = '';
          if (fyCode !== null) {
            params.push(fyCode);
            fyFilterInv = ` AND gi.fy_code = $${params.length}`;
            fyFilterNote = ` AND gn.fy_code = $${params.length}`;
          }
          const q = await c.query(
            `SELECT *
             FROM (
               SELECT
                 'INV'::text AS doc_kind,
                 gi.id AS row_id,
                 gi.fy_code,
                 gi.invoice_number,
                 gi.issue_date::text AS issue_date_text,
                 gi.sac_code,
                 gi.gst_rate_bps::text AS gst_rate_bps,
                 gi.taxable_paise::text AS taxable_paise,
                 gi.gst_paise::text AS gst_paise,
                 gi.total_paise::text AS total_paise,
                 gi.taxable_paise::text AS inv_taxable_paise,
                 gi.gst_paise::text AS inv_gst_paise,
                 gi.total_paise::text AS inv_total_paise,
                 NULL::text AS reference_invoice_number,
                 NULL::text AS reason
               FROM atithi_product_v1.gst_invoices gi
               WHERE gi.tenant_id = $1${fyFilterInv}

               UNION ALL

               SELECT
                 gn.note_kind AS doc_kind,
                 gn.id AS row_id,
                 gn.fy_code,
                 gn.note_number AS invoice_number,
                 gn.issue_date::text AS issue_date_text,
                 gi.sac_code,
                 gi.gst_rate_bps::text AS gst_rate_bps,
                 NULL::text AS taxable_paise,
                 NULL::text AS gst_paise,
                 gn.amount_paise::text AS total_paise,
                 gi.taxable_paise::text AS inv_taxable_paise,
                 gi.gst_paise::text AS inv_gst_paise,
                 gi.total_paise::text AS inv_total_paise,
                 gi.invoice_number AS reference_invoice_number,
                 gn.reason
               FROM atithi_product_v1.gst_adjustment_notes gn
               JOIN atithi_product_v1.gst_invoices gi
                 ON gi.tenant_id = gn.tenant_id
                AND gi.id = gn.invoice_id
               WHERE gn.tenant_id = $1${fyFilterNote}
             ) exported
             ORDER BY issue_date_text ASC, invoice_number ASC, row_id ASC`,
            params
          );
          return (q.rows as Record<string, unknown>[]).map((r) => {
            const amounts = computeAccountingExportRowAmounts(r);
            return {
              docKind: String(r.doc_kind) as 'INV' | 'CN' | 'DN',
              fyCode: String(r.fy_code),
              invoiceNumber: String(r.invoice_number),
              issueDate: String(r.issue_date_text),
              sacCode: String(r.sac_code),
              gstRateBps: amounts.gstRateBps,
              taxablePaise: amounts.taxablePaise,
              gstPaise: amounts.gstPaise,
              totalPaise: amounts.totalPaise,
              referenceInvoiceNumber:
                r.reference_invoice_number == null ? null : String(r.reference_invoice_number),
              reason: r.reason == null ? null : String(r.reason),
            };
          });
        }
      );
      sendOk(res, 200, {
        source: 'DB_QUERY',
        note: TALLY_EXPORT_NOTE,
        workerFeePaise: 0,
        rowCount: rows.length,
        rows,
      });
    } catch (err) {
      if (err instanceof SwapDomainError) {
        sendErr(res, err.status, err.code, err.message);
        return true;
      }
      const mapped = mapPgError(err);
      sendErr(res, mapped.status, mapped.code, mapped.error);
    }
    return true;
  }

  return false;
}
