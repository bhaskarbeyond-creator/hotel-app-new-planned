/**
 * AtithiOps V15.10 — Wave V4-09C/D-BATCH3: Final Worker Operations Router
 *
 * Mounted under `/api/v1/final-ops/worker/*`:
 *   - GET  /api/v1/final-ops/worker/overview
 *   - GET  /api/v1/final-ops/worker/shift-ops
 *   - POST /api/v1/final-ops/worker/shift-ops
 *   - GET  /api/v1/final-ops/worker/availability
 *   - POST /api/v1/final-ops/worker/availability
 *   - GET  /api/v1/final-ops/worker/qualifications
 *   - POST /api/v1/final-ops/worker/qualifications
 *   - GET  /api/v1/final-ops/worker/support-tickets
 *   - POST /api/v1/final-ops/worker/support-tickets
 *   - GET  /api/v1/final-ops/worker/preferences
 *   - POST /api/v1/final-ops/worker/preferences
 *   - GET  /api/v1/final-ops/worker/past-shifts
 *
 * Security & Policy Invariants:
 *   - Strict role gate: ONLY `WORKER` (own-scope only) and `ADMIN` (tenant oversight). `BUYER`/`AGENCY` -> `403`.
 *   - Strict own-scope lock for `WORKER`: any `?workerUserId` or body target differing from `principal.userId` -> `403 CROSS_WORKER_FORBIDDEN`.
 *   - Restricted DB role guard (`!rolsuper && !rolbypassrls`, 60s WeakMap cache) + fail-closed `503 DB_UNAVAILABLE` when `pool` is null.
 *   - Opaque keyset pagination (`DEFAULT_KEYSET_LIMIT = 25`, `MAX_KEYSET_LIMIT = 100`) on all list endpoints.
 *   - Zero raw PII / phone / email / Aadhaar / PAN / bank account / exact GPS coordinates.
 *   - Permanent Rs. 0 worker fee (`workerFeePaise: 0`), NO worker wallet (`walletModel: 'NO_WORKER_WALLET'`),
 *     and direct bank DBT (`settlementRail: 'DIRECT_BANK_DBT'`).
 */

import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import * as z from 'zod/mini';
import { STRICT_UUID_REGEX, withTenantTx, type QueryablePool } from './db';
import {
  DEFAULT_KEYSET_LIMIT,
  MAX_KEYSET_LIMIT,
  buildKeysetClause,
  encodeKeysetCursor,
  parseKeysetParams,
  type KeysetColumnSpec,
} from './keyset';
import {
  ProductApiError,
  assertSafeAuditReason,
  authenticateProductRequest,
  type ProductApiContext,
  type ProductRole,
} from './productApi';
import { parseIsoDate } from './waveBApi';
import { containsTrustPiiOrExactGps, TRUST_CONTROL_CHARS_REGEX } from './waveDApi';

export const V4_FINAL_WORKER_OPS_PREFIX = '/api/v1/final-ops/worker/';
export const V4_WORKER_FEE_PAISE = 0 as const;
export const V4_WALLET_MODEL = 'NO_WORKER_WALLET' as const;
export const V4_SETTLEMENT_RAIL = 'DIRECT_BANK_DBT' as const;
export const WORKER_OPS_ROLE_CACHE_TTL_MS = 60_000;

const MAX_BODY_BYTES = 32 * 1024;
const IDEMPOTENCY_KEY_REGEX = /^[A-Za-z0-9._:-]{1,128}$/;
const CODE_TOKEN_REGEX = /^[A-Z0-9_.:-]{2,48}$/;
const QUAL_CODE_REGEX = /^[A-Z0-9_.:-]{2,64}$/;
const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;
const TICKET_REF_REGEX = /^WKSUP-[A-Z0-9-]{4,32}$/;
const CITY_CODE_REGEX = /^[A-Z0-9_-]{2,16}$/;

export interface V4FinalWorkerOpsContext {
  pool: QueryablePool | null;
  productApiCtx: ProductApiContext;
  txRole?: 'app_runtime';
}

interface WorkerOpsPrincipal {
  userId: string;
  tenantId: string;
  role: ProductRole;
}

const verifiedRoleCache = new WeakMap<
  QueryablePool,
  { isSafe: boolean; checkedAtMs: number }
>();

export function clearWorkerOpsRestrictedDbRoleCacheForPool(pool: QueryablePool): void {
  verifiedRoleCache.delete(pool);
}

export const WORKER_POLICY_SUMMARY = {
  workerFeePaise: V4_WORKER_FEE_PAISE,
  walletModel: V4_WALLET_MODEL,
  settlementRail: V4_SETTLEMENT_RAIL,
  zeroFeeForever: true,
} as const;

const uuidSchema = z.string().check(z.refine((v) => STRICT_UUID_REGEX.test(v)));
const isoDateSchema = z.string().check(z.refine((v) => Boolean(parseIsoDate(v))));
const idempotencyKeySchema = z.string().check(z.refine((v) => IDEMPOTENCY_KEY_REGEX.test(v)));

const boundedSafeString = (min: number, max: number) =>
  z.string().check(
    z.minLength(min),
    z.maxLength(max),
    z.refine((v) => v.trim().length >= min && !TRUST_CONTROL_CHARS_REGEX.test(v))
  );

const shiftOpCreateSchema = z.strictObject({
  workerUserId: z.optional(uuidSchema),
  bookingId: z.optional(z.nullable(uuidSchema)),
  assignmentId: z.optional(z.nullable(uuidSchema)),
  eventKind: z.enum([
    'REPORTING_ACK',
    'CHECKLIST_DONE',
    'BREAK_START',
    'BREAK_END',
    'SUMMARY_CONFIRM',
    'CAPTAIN_PING',
    'SCAN_OFFLINE_QUEUED',
    'SCAN_FALLBACK_DESK',
    'SCAN_RECEIPT_VIEW',
  ]),
  checklistCode: z.optional(z.nullable(z.string().check(z.refine((v) => CODE_TOKEN_REGEX.test(v))))),
  statusTag: z.enum(['LOGGED', 'VERIFIED', 'QUEUED', 'ESCALATED', 'ACKNOWLEDGED']),
  coarseZone: z.optional(z.nullable(boundedSafeString(2, 64))),
  receiptSha256: z.optional(z.nullable(z.string().check(z.refine((v) => SHA256_HEX_REGEX.test(v))))),
  safeNote: z.optional(z.nullable(boundedSafeString(1, 240))),
  idempotencyKey: idempotencyKeySchema,
});

const availabilityCreateSchema = z.strictObject({
  workerUserId: z.optional(uuidSchema),
  eventKind: z.enum([
    'AVAILABILITY_SLOT',
    'REMINDER_PREF',
    'CANCELLATION_ACK',
    'LATE_ARRIVAL_NOTE',
    'SAFE_RETURN_NOTE',
  ]),
  shiftDate: z.optional(z.nullable(isoDateSchema)),
  windowCode: z.enum(['MORNING', 'AFTERNOON', 'EVENING', 'NIGHT', 'ANY', 'LATE_SHIFT']),
  cityCode: z.string().check(z.refine((v) => CITY_CODE_REGEX.test(v))),
  isAvailable: z.optional(z.boolean()),
  safeNote: z.optional(z.nullable(boundedSafeString(1, 240))),
  bookingId: z.optional(z.nullable(uuidSchema)),
  idempotencyKey: idempotencyKeySchema,
});

const qualificationCreateSchema = z.strictObject({
  workerUserId: z.optional(uuidSchema),
  recordKind: z.enum(['BADGE_EARNED', 'TRAINING_COMPLETED', 'CONDUCT_CHARTER_ACK', 'RIGHTS_ACK']),
  code: z.string().check(z.refine((v) => QUAL_CODE_REGEX.test(v))),
  locale: z.optional(z.enum(['en', 'te', 'hi'])),
  status: z.enum(['VERIFIED', 'ACKNOWLEDGED', 'ACTIVE']),
  milestoneCount: z.optional(z.number().check(z.int(), z.minimum(0), z.maximum(100_000))),
  evidenceSha256: z.optional(z.nullable(z.string().check(z.refine((v) => SHA256_HEX_REGEX.test(v))))),
  idempotencyKey: idempotencyKeySchema,
});

const supportTicketCreateSchema = z.strictObject({
  workerUserId: z.optional(uuidSchema),
  ticketRef: z.string().check(z.refine((v) => TICKET_REF_REGEX.test(v))),
  category: z.enum(['TRUST_ESCALATION', 'SCAN_FALLBACK', 'SHIFT_REPORTING', 'SAFETY_HELP', 'FAQ_ESCALATION']),
  eventKind: z.enum(['OPENED', 'WORKER_NOTE', 'CAPTAIN_RESPONSE', 'CLOSED']),
  safeSummary: boundedSafeString(3, 280),
  feePaise: z.optional(z.number().check(z.int(), z.minimum(0), z.maximum(0))),
  idempotencyKey: idempotencyKeySchema,
});

const preferenceCreateSchema = z.strictObject({
  workerUserId: z.optional(uuidSchema),
  locale: z.enum(['en', 'te', 'hi']),
  preferredCity: z.string().check(z.refine((v) => CITY_CODE_REGEX.test(v))),
  preferredRole: z.enum([
    'BANQUET_SERVER',
    'STEWARD',
    'KITCHEN_HELPER',
    'HOUSEKEEPING',
    'CAPTAIN',
    'ALL',
  ]),
  notifyOffers: z.boolean(),
  notifyReminders: z.boolean(),
  notifyPayouts: z.boolean(),
  notifySafety: z.boolean(),
  idempotencyKey: idempotencyKeySchema,
});

const CREATED_AT_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'created_at', pgType: 'timestamptz', defaultDir: 'desc' },
};

const PAST_SHIFT_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'b.ends_at', pgType: 'timestamptz', defaultDir: 'desc' },
};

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
  sendJson(res, status, {
    ok: true,
    ...WORKER_POLICY_SUMMARY,
    ...payload,
  });
}

function sendErr(res: ServerResponse, status: number, code: string, error: string): void {
  sendJson(res, status, { ok: false, code, error });
}

function toIso(val: unknown): string {
  if (val instanceof Date) return val.toISOString();
  return String(val ?? '');
}

function validateOptionalSafeText(
  raw: string | null | undefined,
  maxLen: number
): { ok: true; text: string | null } | { ok: false; code: string; error: string } {
  if (raw === null || raw === undefined) return { ok: true, text: null };
  if (TRUST_CONTROL_CHARS_REGEX.test(raw)) {
    return { ok: false, code: 'INVALID_TEXT', error: 'Text must not contain control characters' };
  }
  let clean: string;
  try {
    clean = assertSafeAuditReason(raw);
  } catch (err) {
    if (err instanceof ProductApiError) {
      return { ok: false, code: err.code, error: err.message };
    }
    return { ok: false, code: 'NOTES_CONTAIN_PII', error: 'Text must not contain PII or blocked links' };
  }
  if (clean.length < 1 || clean.length > maxLen) {
    return { ok: false, code: 'INVALID_TEXT', error: `Text must be 1-${maxLen} safe characters` };
  }
  if (containsTrustPiiOrExactGps(clean, true)) {
    return {
      ok: false,
      code: 'NOTES_CONTAIN_PII',
      error: 'Text must not contain raw PII identifiers or exact GPS coordinates',
    };
  }
  return { ok: true, text: clean };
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
      req.resume();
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

async function resolveWorkerOpsPrincipal(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: V4FinalWorkerOpsContext
): Promise<WorkerOpsPrincipal | null> {
  if (!ctx.productApiCtx.productSessionSecret) {
    sendErr(res, 401, 'UNAUTHORIZED', 'Verified product session required');
    return null;
  }
  const auth = await authenticateProductRequest(req, ctx.productApiCtx);
  if (!auth.ok) {
    if (auth.status === 403) {
      sendErr(res, 403, auth.error, auth.reason ?? 'Cross-origin or CSRF validation failed');
      return null;
    }
    sendErr(res, 401, auth.error, auth.reason ?? 'Verified product session required');
    return null;
  }

  const principal: WorkerOpsPrincipal = {
    userId: auth.claims.sub.toLowerCase(),
    tenantId: auth.claims.tenantId.toLowerCase(),
    role: auth.claims.role,
  };

  if (principal.role !== 'WORKER' && principal.role !== 'ADMIN') {
    sendErr(res, 403, 'FORBIDDEN', 'Worker operations routes are restricted to WORKER or ADMIN roles');
    return null;
  }

  return principal;
}

function resolveTargetWorkerUserId(
  principal: WorkerOpsPrincipal,
  requestedWorkerUserId: string | undefined | null
):
  | { ok: true; workerUserId: string | null }
  | { ok: false; status: number; code: string; error: string } {
  const trimmed = typeof requestedWorkerUserId === 'string' ? requestedWorkerUserId.trim().toLowerCase() : '';
  if (trimmed.length > 0 && !STRICT_UUID_REGEX.test(trimmed)) {
    return { ok: false, status: 400, code: 'INVALID_WORKER_ID', error: 'workerUserId must be a valid UUID' };
  }
  if (principal.role === 'WORKER') {
    if (trimmed.length > 0 && trimmed !== principal.userId) {
      return {
        ok: false,
        status: 403,
        code: 'CROSS_WORKER_FORBIDDEN',
        error: 'WORKER role is strictly locked to its own authenticated user scope',
      };
    }
    return { ok: true, workerUserId: principal.userId };
  }
  // ADMIN may view tenant-wide (null) or filter/act for a specific workerUserId in query/body
  return { ok: true, workerUserId: trimmed.length > 0 ? trimmed : null };
}

async function ensureRestrictedDbRole(
  pool: QueryablePool,
  txRole?: 'app_runtime'
): Promise<'ok' | 'unsafe' | 'unavailable'> {
  const nowMs = Date.now();
  const cached = verifiedRoleCache.get(pool);
  if (cached && cached.isSafe && nowMs - cached.checkedAtMs < WORKER_OPS_ROLE_CACHE_TTL_MS) {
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
          `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user LIMIT 1`
        );
        row = q.rows[0] as { rolsuper?: unknown; rolbypassrls?: unknown } | undefined;
        await client.query('COMMIT');
      } catch (err) {
        const failCode =
          typeof err === 'object' && err !== null && 'code' in err
            ? String((err as { code?: unknown }).code)
            : '';
        console.error('[v4FinalWorkerOps] transaction failed code=' + (/^[A-Za-z0-9_]{1,32}$/.test(failCode) ? failCode : 'UNKNOWN'));
        try {
          await client.query('ROLLBACK');
        } catch (rbErr) {
          const rbCode =
            typeof rbErr === 'object' && rbErr !== null && 'code' in rbErr
              ? String((rbErr as { code?: unknown }).code)
              : '';
          console.error('[v4FinalWorkerOps] rollback failed code=' + (/^[A-Za-z0-9_]{1,32}$/.test(rbCode) ? rbCode : 'UNKNOWN'));
        }
        return 'unavailable';
      } finally {
        client.release();
      }
    } else {
      const q = await pool.query(
        `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user LIMIT 1`
      );
      row = q.rows[0] as { rolsuper?: unknown; rolbypassrls?: unknown } | undefined;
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
  ctx: V4FinalWorkerOpsContext
): Promise<QueryablePool | null> {
  if (!ctx.pool) {
    sendErr(res, 503, 'DB_UNAVAILABLE', 'PostgreSQL persistence unavailable');
    return null;
  }
  const roleState = await ensureRestrictedDbRole(ctx.pool, ctx.txRole);
  if (roleState === 'unsafe') {
    sendErr(
      res,
      503,
      'DB_ROLE_UNSAFE',
      'Database connection role must be non-superuser without BYPASSRLS'
    );
    return null;
  }
  if (roleState === 'unavailable') {
    sendErr(res, 503, 'DB_UNAVAILABLE', 'PostgreSQL persistence unavailable');
    return null;
  }
  return ctx.pool;
}

function mapPgError(err: unknown): { status: number; code: string; error: string } {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const pgCode = String((err as { code?: unknown }).code ?? '');
    if (pgCode === '23505') {
      return { status: 409, code: 'DUPLICATE_EVENT', error: 'Duplicate event or idempotency key conflict' };
    }
    if (pgCode === '23503' || pgCode === '23514' || pgCode === '22P02' || pgCode === '22007') {
      return { status: 400, code: 'VALIDATION_FAILED', error: 'Database constraint check failed' };
    }
    if (pgCode === '42501') {
      return { status: 403, code: 'RLS_FORBIDDEN', error: 'Tenant isolation check failed' };
    }
  }
  return { status: 500, code: 'INTERNAL_ERROR', error: 'Internal server error' };
}

export async function handleV4FinalWorkerOpsRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: V4FinalWorkerOpsContext
): Promise<boolean> {
  const fullUrl = req.url ?? '/';
  const qIndex = fullUrl.indexOf('?');
  const pathname = qIndex >= 0 ? fullUrl.slice(0, qIndex) : fullUrl;
  if (!pathname.startsWith(V4_FINAL_WORKER_OPS_PREFIX)) {
    return false;
  }

  const params = new URLSearchParams(qIndex >= 0 ? fullUrl.slice(qIndex + 1) : '');
  const method = (req.method ?? 'GET').toUpperCase();

  try {
    const principal = await resolveWorkerOpsPrincipal(req, res, ctx);
    if (!principal) return true;

    const pool = await requireSafePool(res, ctx);
    if (!pool) return true;

    const subPath = pathname.slice(V4_FINAL_WORKER_OPS_PREFIX.length).replace(/\/+$/, '');

    // -----------------------------------------------------------------------
    // 1. GET /api/v1/final-ops/worker/overview
    // -----------------------------------------------------------------------
    if (method === 'GET' && subPath === 'overview') {
      const target = resolveTargetWorkerUserId(principal, params.get('workerUserId'));
      if (!target.ok) {
        sendErr(res, target.status, target.code, target.error);
        return true;
      }

      const data = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          const workerFilter = target.workerUserId ? 'AND worker_user_id = $2::uuid' : '';
          const userFilter = target.workerUserId ? 'AND user_id = $2::uuid' : '';
          const baseValues: unknown[] = target.workerUserId
            ? [principal.tenantId, target.workerUserId]
            : [principal.tenantId];

          const [shiftCnt, availCnt, qualCnt, ticketCnt, prefRes] = await Promise.all([
            client.query<{ cnt: number }>(
              `SELECT COUNT(*)::int AS cnt FROM atithi_product_v1.shift_execution_events WHERE tenant_id = $1 ${workerFilter}`,
              baseValues
            ),
            client.query<{ cnt: number }>(
              `SELECT COUNT(*)::int AS cnt FROM atithi_product_v1.worker_availability_events WHERE tenant_id = $1 ${workerFilter}`,
              baseValues
            ),
            client.query<{ cnt: number }>(
              `SELECT COUNT(*)::int AS cnt FROM atithi_product_v1.worker_qualification_events WHERE tenant_id = $1 ${workerFilter}`,
              baseValues
            ),
            client.query<{ cnt: number }>(
              `SELECT COUNT(*)::int AS cnt FROM atithi_product_v1.support_ticket_events WHERE tenant_id = $1 ${workerFilter}`,
              baseValues
            ),
            client.query<{
              locale: string;
              preferred_city: string;
              preferred_role: string;
              version_no: number;
            }>(
              `SELECT locale, preferred_city, preferred_role, version_no
                 FROM atithi_product_v1.user_preference_versions
                WHERE tenant_id = $1 ${userFilter}
                ORDER BY version_no DESC, created_at DESC
                LIMIT 1`,
              baseValues
            ),
          ]);

          const latestPref = prefRes.rows[0] ?? null;
          return {
            scopeRole: principal.role,
            workerUserId: target.workerUserId,
            counts: {
              shiftEvents: Number(shiftCnt.rows[0]?.cnt ?? 0),
              availabilityEvents: Number(availCnt.rows[0]?.cnt ?? 0),
              qualificationEvents: Number(qualCnt.rows[0]?.cnt ?? 0),
              supportTicketEvents: Number(ticketCnt.rows[0]?.cnt ?? 0),
            },
            latestPreferences: latestPref
              ? {
                  locale: String(latestPref.locale),
                  preferredCity: String(latestPref.preferred_city),
                  preferredRole: String(latestPref.preferred_role),
                  versionNo: Number(latestPref.version_no),
                }
              : null,
          };
        }
      );

      sendOk(res, 200, data);
      return true;
    }

    // -----------------------------------------------------------------------
    // 2. GET / POST /api/v1/final-ops/worker/shift-ops
    // -----------------------------------------------------------------------
    if (subPath === 'shift-ops' && method === 'GET') {
      const target = resolveTargetWorkerUserId(principal, params.get('workerUserId'));
      if (!target.ok) {
        sendErr(res, target.status, target.code, target.error);
        return true;
      }
      const keyset = parseKeysetParams(params, CREATED_AT_SORT_ALLOWLIST, 'createdAt');
      if (!keyset.ok) {
        sendErr(res, 400, keyset.code, keyset.error);
        return true;
      }

      const result = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          const conditions = ['tenant_id = $1'];
          const values: unknown[] = [principal.tenantId];
          let nextIdx = 2;
          if (target.workerUserId) {
            conditions.push(`worker_user_id = $${nextIdx}::uuid`);
            values.push(target.workerUserId);
            nextIdx += 1;
          }
          const ks = buildKeysetClause(keyset.params, 'id', nextIdx);
          if (ks.predicateSql !== 'TRUE') {
            conditions.push(ks.predicateSql);
            values.push(...ks.values);
            nextIdx += ks.values.length;
          }
          values.push(keyset.params.limit + 1);

          const resRows = await client.query<{
            id: string;
            worker_user_id: string;
            booking_id: string | null;
            assignment_id: string | null;
            event_kind: string;
            checklist_code: string | null;
            status_tag: string;
            coarse_zone: string | null;
            receipt_sha256: string | null;
            safe_note: string | null;
            created_at: Date | string;
          }>(
            `SELECT id, worker_user_id, booking_id, assignment_id, event_kind, checklist_code,
                    status_tag, coarse_zone, receipt_sha256, safe_note, created_at
               FROM atithi_product_v1.shift_execution_events
              WHERE ${conditions.join(' AND ')}
              ${ks.orderBySql}
              LIMIT $${nextIdx}`,
            values
          );

          const hasMore = resRows.rows.length > keyset.params.limit;
          const sliced = hasMore ? resRows.rows.slice(0, keyset.params.limit) : resRows.rows;
          const last = sliced[sliced.length - 1];
          return {
            items: sliced.map((r) => ({
              id: String(r.id),
              workerUserId: String(r.worker_user_id),
              bookingId: r.booking_id ? String(r.booking_id) : null,
              assignmentId: r.assignment_id ? String(r.assignment_id) : null,
              eventKind: String(r.event_kind),
              checklistCode: r.checklist_code ? String(r.checklist_code) : null,
              statusTag: String(r.status_tag),
              coarseZone: r.coarse_zone ? String(r.coarse_zone) : null,
              receiptSha256: r.receipt_sha256 ? String(r.receipt_sha256) : null,
              safeNote: r.safe_note ? String(r.safe_note) : null,
              createdAt: toIso(r.created_at),
            })),
            nextCursor:
              hasMore && last
                ? encodeKeysetCursor('createdAt', toIso(last.created_at), String(last.id))
                : null,
            limit: keyset.params.limit,
            defaultLimit: DEFAULT_KEYSET_LIMIT,
            maxLimit: MAX_KEYSET_LIMIT,
          };
        }
      );

      sendOk(res, 200, result);
      return true;
    }

    if (subPath === 'shift-ops' && method === 'POST') {
      const bodyRes = await readJsonBody(req);
      if (!bodyRes.ok) {
        sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
        return true;
      }
      const parsed = shiftOpCreateSchema.safeParse(bodyRes.value);
      if (!parsed.success) {
        sendErr(res, 400, 'VALIDATION_FAILED', 'Invalid shift execution payload');
        return true;
      }
      const target = resolveTargetWorkerUserId(principal, parsed.data.workerUserId);
      if (!target.ok) {
        sendErr(res, target.status, target.code, target.error);
        return true;
      }
      const targetWorkerId = target.workerUserId ?? principal.userId;

      const cleanZone = validateOptionalSafeText(parsed.data.coarseZone, 64);
      if (!cleanZone.ok) {
        sendErr(res, 400, cleanZone.code, cleanZone.error);
        return true;
      }
      const cleanNote = validateOptionalSafeText(parsed.data.safeNote, 240);
      if (!cleanNote.ok) {
        sendErr(res, 400, cleanNote.code, cleanNote.error);
        return true;
      }

      const item = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          const ins = await client.query<{
            id: string;
            worker_user_id: string;
            booking_id: string | null;
            assignment_id: string | null;
            event_kind: string;
            checklist_code: string | null;
            status_tag: string;
            coarse_zone: string | null;
            receipt_sha256: string | null;
            safe_note: string | null;
            created_at: Date | string;
          }>(
            `INSERT INTO atithi_product_v1.shift_execution_events (
               tenant_id, id, worker_user_id, booking_id, assignment_id, event_kind,
               checklist_code, status_tag, coarse_zone, receipt_sha256, safe_note, idempotency_key
             ) VALUES (
               $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6,
               $7, $8, $9, $10, $11, $12
             )
             ON CONFLICT (tenant_id, worker_user_id, idempotency_key)
             DO UPDATE SET idempotency_key = EXCLUDED.idempotency_key
             WHERE false
             RETURNING id, worker_user_id, booking_id, assignment_id, event_kind,
                       checklist_code, status_tag, coarse_zone, receipt_sha256, safe_note, created_at`,
            [
              principal.tenantId,
              crypto.randomUUID(),
              targetWorkerId,
              parsed.data.bookingId ?? null,
              parsed.data.assignmentId ?? null,
              parsed.data.eventKind,
              parsed.data.checklistCode ?? null,
              parsed.data.statusTag,
              cleanZone.text,
              parsed.data.receiptSha256 ?? null,
              cleanNote.text,
              parsed.data.idempotencyKey,
            ]
          );
          if (ins.rows.length > 0) return ins.rows[0];
          const existing = await client.query<typeof ins.rows[0]>(
            `SELECT id, worker_user_id, booking_id, assignment_id, event_kind,
                    checklist_code, status_tag, coarse_zone, receipt_sha256, safe_note, created_at
               FROM atithi_product_v1.shift_execution_events
              WHERE tenant_id = $1 AND worker_user_id = $2::uuid AND idempotency_key = $3
              LIMIT 1`,
            [principal.tenantId, targetWorkerId, parsed.data.idempotencyKey]
          );
          return existing.rows[0];
        }
      );

      sendOk(res, 201, {
        item: {
          id: String(item.id),
          workerUserId: String(item.worker_user_id),
          bookingId: item.booking_id ? String(item.booking_id) : null,
          assignmentId: item.assignment_id ? String(item.assignment_id) : null,
          eventKind: String(item.event_kind),
          checklistCode: item.checklist_code ? String(item.checklist_code) : null,
          statusTag: String(item.status_tag),
          coarseZone: item.coarse_zone ? String(item.coarse_zone) : null,
          receiptSha256: item.receipt_sha256 ? String(item.receipt_sha256) : null,
          safeNote: item.safe_note ? String(item.safe_note) : null,
          createdAt: toIso(item.created_at),
        },
      });
      return true;
    }

    // -----------------------------------------------------------------------
    // 3. GET / POST /api/v1/final-ops/worker/availability
    // -----------------------------------------------------------------------
    if (subPath === 'availability' && method === 'GET') {
      const target = resolveTargetWorkerUserId(principal, params.get('workerUserId'));
      if (!target.ok) {
        sendErr(res, target.status, target.code, target.error);
        return true;
      }
      const keyset = parseKeysetParams(params, CREATED_AT_SORT_ALLOWLIST, 'createdAt');
      if (!keyset.ok) {
        sendErr(res, 400, keyset.code, keyset.error);
        return true;
      }

      const result = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          const conditions = ['tenant_id = $1'];
          const values: unknown[] = [principal.tenantId];
          let nextIdx = 2;
          if (target.workerUserId) {
            conditions.push(`worker_user_id = $${nextIdx}::uuid`);
            values.push(target.workerUserId);
            nextIdx += 1;
          }
          const ks = buildKeysetClause(keyset.params, 'id', nextIdx);
          if (ks.predicateSql !== 'TRUE') {
            conditions.push(ks.predicateSql);
            values.push(...ks.values);
            nextIdx += ks.values.length;
          }
          values.push(keyset.params.limit + 1);

          const resRows = await client.query<{
            id: string;
            worker_user_id: string;
            event_kind: string;
            shift_date_text: string | null;
            window_code: string;
            city_code: string;
            is_available: boolean;
            safe_note: string | null;
            booking_id: string | null;
            created_at: Date | string;
          }>(
            `SELECT id, worker_user_id, event_kind, shift_date::text AS shift_date_text,
                    window_code, city_code, is_available, safe_note, booking_id, created_at
               FROM atithi_product_v1.worker_availability_events
              WHERE ${conditions.join(' AND ')}
              ${ks.orderBySql}
              LIMIT $${nextIdx}`,
            values
          );

          const hasMore = resRows.rows.length > keyset.params.limit;
          const sliced = hasMore ? resRows.rows.slice(0, keyset.params.limit) : resRows.rows;
          const last = sliced[sliced.length - 1];
          return {
            items: sliced.map((r) => ({
              id: String(r.id),
              workerUserId: String(r.worker_user_id),
              eventKind: String(r.event_kind),
              shiftDate: r.shift_date_text ? String(r.shift_date_text) : null,
              windowCode: String(r.window_code),
              cityCode: String(r.city_code),
              isAvailable: Boolean(r.is_available),
              safeNote: r.safe_note ? String(r.safe_note) : null,
              bookingId: r.booking_id ? String(r.booking_id) : null,
              createdAt: toIso(r.created_at),
            })),
            nextCursor:
              hasMore && last
                ? encodeKeysetCursor('createdAt', toIso(last.created_at), String(last.id))
                : null,
            limit: keyset.params.limit,
            defaultLimit: DEFAULT_KEYSET_LIMIT,
            maxLimit: MAX_KEYSET_LIMIT,
          };
        }
      );

      sendOk(res, 200, result);
      return true;
    }

    if (subPath === 'availability' && method === 'POST') {
      const bodyRes = await readJsonBody(req);
      if (!bodyRes.ok) {
        sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
        return true;
      }
      const parsed = availabilityCreateSchema.safeParse(bodyRes.value);
      if (!parsed.success) {
        sendErr(res, 400, 'VALIDATION_FAILED', 'Invalid availability payload');
        return true;
      }
      const target = resolveTargetWorkerUserId(principal, parsed.data.workerUserId);
      if (!target.ok) {
        sendErr(res, target.status, target.code, target.error);
        return true;
      }
      const targetWorkerId = target.workerUserId ?? principal.userId;

      const cleanNote = validateOptionalSafeText(parsed.data.safeNote, 240);
      if (!cleanNote.ok) {
        sendErr(res, 400, cleanNote.code, cleanNote.error);
        return true;
      }

      const row = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          const id = crypto.randomUUID();
          await client.query(
            `INSERT INTO atithi_product_v1.worker_availability_events (
               tenant_id, id, worker_user_id, event_kind, shift_date, window_code,
               city_code, is_available, safe_note, booking_id, idempotency_key
             ) VALUES (
               $1::uuid, $2::uuid, $3::uuid, $4, $5::date, $6,
               $7, $8, $9, $10::uuid, $11
             )
             ON CONFLICT (tenant_id, worker_user_id, idempotency_key) DO NOTHING`,
            [
              principal.tenantId,
              id,
              targetWorkerId,
              parsed.data.eventKind,
              parsed.data.shiftDate ?? null,
              parsed.data.windowCode,
              parsed.data.cityCode,
              parsed.data.isAvailable ?? true,
              cleanNote.text,
              parsed.data.bookingId ?? null,
              parsed.data.idempotencyKey,
            ]
          );
          const fetched = await client.query<{
            id: string;
            worker_user_id: string;
            event_kind: string;
            shift_date_text: string | null;
            window_code: string;
            city_code: string;
            is_available: boolean;
            safe_note: string | null;
            booking_id: string | null;
            created_at: Date | string;
          }>(
            `SELECT id, worker_user_id, event_kind, shift_date::text AS shift_date_text,
                    window_code, city_code, is_available, safe_note, booking_id, created_at
               FROM atithi_product_v1.worker_availability_events
              WHERE tenant_id = $1 AND worker_user_id = $2::uuid AND idempotency_key = $3
              LIMIT 1`,
            [principal.tenantId, targetWorkerId, parsed.data.idempotencyKey]
          );
          return fetched.rows[0];
        }
      );

      sendOk(res, 201, {
        item: {
          id: String(row.id),
          workerUserId: String(row.worker_user_id),
          eventKind: String(row.event_kind),
          shiftDate: row.shift_date_text ? String(row.shift_date_text) : null,
          windowCode: String(row.window_code),
          cityCode: String(row.city_code),
          isAvailable: Boolean(row.is_available),
          safeNote: row.safe_note ? String(row.safe_note) : null,
          bookingId: row.booking_id ? String(row.booking_id) : null,
          createdAt: toIso(row.created_at),
        },
      });
      return true;
    }

    // -----------------------------------------------------------------------
    // 4. GET / POST /api/v1/final-ops/worker/qualifications
    // -----------------------------------------------------------------------
    if (subPath === 'qualifications' && method === 'GET') {
      const target = resolveTargetWorkerUserId(principal, params.get('workerUserId'));
      if (!target.ok) {
        sendErr(res, target.status, target.code, target.error);
        return true;
      }
      const keyset = parseKeysetParams(params, CREATED_AT_SORT_ALLOWLIST, 'createdAt');
      if (!keyset.ok) {
        sendErr(res, 400, keyset.code, keyset.error);
        return true;
      }

      const result = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          const conditions = ['tenant_id = $1'];
          const values: unknown[] = [principal.tenantId];
          let nextIdx = 2;
          if (target.workerUserId) {
            conditions.push(`worker_user_id = $${nextIdx}::uuid`);
            values.push(target.workerUserId);
            nextIdx += 1;
          }
          const ks = buildKeysetClause(keyset.params, 'id', nextIdx);
          if (ks.predicateSql !== 'TRUE') {
            conditions.push(ks.predicateSql);
            values.push(...ks.values);
            nextIdx += ks.values.length;
          }
          values.push(keyset.params.limit + 1);

          const resRows = await client.query<{
            id: string;
            worker_user_id: string;
            record_kind: string;
            code: string;
            locale: string;
            status: string;
            milestone_count: number;
            evidence_sha256: string | null;
            created_at: Date | string;
          }>(
            `SELECT id, worker_user_id, record_kind, code, locale, status,
                    milestone_count, evidence_sha256, created_at
               FROM atithi_product_v1.worker_qualification_events
              WHERE ${conditions.join(' AND ')}
              ${ks.orderBySql}
              LIMIT $${nextIdx}`,
            values
          );

          const hasMore = resRows.rows.length > keyset.params.limit;
          const sliced = hasMore ? resRows.rows.slice(0, keyset.params.limit) : resRows.rows;
          const last = sliced[sliced.length - 1];
          return {
            items: sliced.map((r) => ({
              id: String(r.id),
              workerUserId: String(r.worker_user_id),
              recordKind: String(r.record_kind),
              code: String(r.code),
              locale: String(r.locale),
              status: String(r.status),
              milestoneCount: Number(r.milestone_count),
              evidenceSha256: r.evidence_sha256 ? String(r.evidence_sha256) : null,
              createdAt: toIso(r.created_at),
            })),
            nextCursor:
              hasMore && last
                ? encodeKeysetCursor('createdAt', toIso(last.created_at), String(last.id))
                : null,
            limit: keyset.params.limit,
            defaultLimit: DEFAULT_KEYSET_LIMIT,
            maxLimit: MAX_KEYSET_LIMIT,
          };
        }
      );

      sendOk(res, 200, result);
      return true;
    }

    if (subPath === 'qualifications' && method === 'POST') {
      const bodyRes = await readJsonBody(req);
      if (!bodyRes.ok) {
        sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
        return true;
      }
      const parsed = qualificationCreateSchema.safeParse(bodyRes.value);
      if (!parsed.success) {
        sendErr(res, 400, 'VALIDATION_FAILED', 'Invalid qualification payload');
        return true;
      }
      if (principal.role === 'WORKER' && parsed.data.recordKind === 'BADGE_EARNED') {
        sendErr(
          res,
          403,
          'ADMIN_REQUIRED_FOR_BADGE',
          'Verified skill badges are granted by ADMIN verification only'
        );
        return true;
      }
      const target = resolveTargetWorkerUserId(principal, parsed.data.workerUserId);
      if (!target.ok) {
        sendErr(res, target.status, target.code, target.error);
        return true;
      }
      const targetWorkerId = target.workerUserId ?? principal.userId;

      const row = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          await client.query(
            `INSERT INTO atithi_product_v1.worker_qualification_events (
               tenant_id, id, worker_user_id, record_kind, code, locale, status,
               milestone_count, evidence_sha256, idempotency_key
             ) VALUES (
               $1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8, $9, $10
             )
             ON CONFLICT (tenant_id, worker_user_id, idempotency_key) DO NOTHING`,
            [
              principal.tenantId,
              crypto.randomUUID(),
              targetWorkerId,
              parsed.data.recordKind,
              parsed.data.code,
              parsed.data.locale ?? 'en',
              parsed.data.status,
              parsed.data.milestoneCount ?? 0,
              parsed.data.evidenceSha256 ?? null,
              parsed.data.idempotencyKey,
            ]
          );
          const fetched = await client.query<{
            id: string;
            worker_user_id: string;
            record_kind: string;
            code: string;
            locale: string;
            status: string;
            milestone_count: number;
            evidence_sha256: string | null;
            created_at: Date | string;
          }>(
            `SELECT id, worker_user_id, record_kind, code, locale, status,
                    milestone_count, evidence_sha256, created_at
               FROM atithi_product_v1.worker_qualification_events
              WHERE tenant_id = $1 AND worker_user_id = $2::uuid AND idempotency_key = $3
              LIMIT 1`,
            [principal.tenantId, targetWorkerId, parsed.data.idempotencyKey]
          );
          return fetched.rows[0];
        }
      );

      sendOk(res, 201, {
        item: {
          id: String(row.id),
          workerUserId: String(row.worker_user_id),
          recordKind: String(row.record_kind),
          code: String(row.code),
          locale: String(row.locale),
          status: String(row.status),
          milestoneCount: Number(row.milestone_count),
          evidenceSha256: row.evidence_sha256 ? String(row.evidence_sha256) : null,
          createdAt: toIso(row.created_at),
        },
      });
      return true;
    }

    // -----------------------------------------------------------------------
    // 5. GET / POST /api/v1/final-ops/worker/support-tickets (Rs.0 fee enforced)
    // -----------------------------------------------------------------------
    if (subPath === 'support-tickets' && method === 'GET') {
      const target = resolveTargetWorkerUserId(principal, params.get('workerUserId'));
      if (!target.ok) {
        sendErr(res, target.status, target.code, target.error);
        return true;
      }
      const keyset = parseKeysetParams(params, CREATED_AT_SORT_ALLOWLIST, 'createdAt');
      if (!keyset.ok) {
        sendErr(res, 400, keyset.code, keyset.error);
        return true;
      }

      const result = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          const conditions = ['tenant_id = $1'];
          const values: unknown[] = [principal.tenantId];
          let nextIdx = 2;
          if (target.workerUserId) {
            conditions.push(`worker_user_id = $${nextIdx}::uuid`);
            values.push(target.workerUserId);
            nextIdx += 1;
          }
          const ks = buildKeysetClause(keyset.params, 'id', nextIdx);
          if (ks.predicateSql !== 'TRUE') {
            conditions.push(ks.predicateSql);
            values.push(...ks.values);
            nextIdx += ks.values.length;
          }
          values.push(keyset.params.limit + 1);

          const resRows = await client.query<{
            id: string;
            worker_user_id: string;
            ticket_ref: string;
            category: string;
            event_kind: string;
            actor_role: string;
            safe_summary: string;
            fee_paise: number;
            created_at: Date | string;
          }>(
            `SELECT id, worker_user_id, ticket_ref, category, event_kind, actor_role,
                    safe_summary, fee_paise, created_at
               FROM atithi_product_v1.support_ticket_events
              WHERE ${conditions.join(' AND ')}
              ${ks.orderBySql}
              LIMIT $${nextIdx}`,
            values
          );

          const hasMore = resRows.rows.length > keyset.params.limit;
          const sliced = hasMore ? resRows.rows.slice(0, keyset.params.limit) : resRows.rows;
          const last = sliced[sliced.length - 1];
          return {
            items: sliced.map((r) => ({
              id: String(r.id),
              workerUserId: String(r.worker_user_id),
              ticketRef: String(r.ticket_ref),
              category: String(r.category),
              eventKind: String(r.event_kind),
              actorRole: String(r.actor_role),
              safeSummary: String(r.safe_summary),
              feePaise: 0,
              createdAt: toIso(r.created_at),
            })),
            nextCursor:
              hasMore && last
                ? encodeKeysetCursor('createdAt', toIso(last.created_at), String(last.id))
                : null,
            limit: keyset.params.limit,
            defaultLimit: DEFAULT_KEYSET_LIMIT,
            maxLimit: MAX_KEYSET_LIMIT,
          };
        }
      );

      sendOk(res, 200, result);
      return true;
    }

    if (subPath === 'support-tickets' && method === 'POST') {
      const bodyRes = await readJsonBody(req);
      if (!bodyRes.ok) {
        sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
        return true;
      }
      const parsed = supportTicketCreateSchema.safeParse(bodyRes.value);
      if (!parsed.success) {
        sendErr(res, 400, 'VALIDATION_FAILED', 'Invalid support ticket payload (fee must be 0)');
        return true;
      }
      if (
        principal.role === 'WORKER' &&
        (parsed.data.eventKind === 'CAPTAIN_RESPONSE' || parsed.data.eventKind === 'CLOSED')
      ) {
        sendErr(
          res,
          403,
          'ADMIN_REQUIRED_FOR_RESOLUTION',
          'Support ticket responses and closures are restricted to ADMIN oversight'
        );
        return true;
      }
      const target = resolveTargetWorkerUserId(principal, parsed.data.workerUserId);
      if (!target.ok) {
        sendErr(res, target.status, target.code, target.error);
        return true;
      }
      const targetWorkerId = target.workerUserId ?? principal.userId;

      const cleanSummary = validateOptionalSafeText(parsed.data.safeSummary, 280);
      if (!cleanSummary.ok || !cleanSummary.text) {
        sendErr(
          res,
          400,
          cleanSummary.ok ? 'INVALID_TEXT' : cleanSummary.code,
          cleanSummary.ok ? 'Summary required' : cleanSummary.error
        );
        return true;
      }

      const actorRole = principal.role === 'ADMIN' ? 'ADMIN' : 'WORKER';
      const row = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          await client.query(
            `INSERT INTO atithi_product_v1.support_ticket_events (
               tenant_id, id, worker_user_id, ticket_ref, category, event_kind,
               actor_role, safe_summary, fee_paise, idempotency_key
             ) VALUES (
               $1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8, 0, $9
             )
             ON CONFLICT (tenant_id, worker_user_id, idempotency_key) DO NOTHING`,
            [
              principal.tenantId,
              crypto.randomUUID(),
              targetWorkerId,
              parsed.data.ticketRef,
              parsed.data.category,
              parsed.data.eventKind,
              actorRole,
              cleanSummary.text,
              parsed.data.idempotencyKey,
            ]
          );
          const fetched = await client.query<{
            id: string;
            worker_user_id: string;
            ticket_ref: string;
            category: string;
            event_kind: string;
            actor_role: string;
            safe_summary: string;
            fee_paise: number;
            created_at: Date | string;
          }>(
            `SELECT id, worker_user_id, ticket_ref, category, event_kind, actor_role,
                    safe_summary, fee_paise, created_at
               FROM atithi_product_v1.support_ticket_events
              WHERE tenant_id = $1 AND worker_user_id = $2::uuid AND idempotency_key = $3
              LIMIT 1`,
            [principal.tenantId, targetWorkerId, parsed.data.idempotencyKey]
          );
          return fetched.rows[0];
        }
      );

      sendOk(res, 201, {
        item: {
          id: String(row.id),
          workerUserId: String(row.worker_user_id),
          ticketRef: String(row.ticket_ref),
          category: String(row.category),
          eventKind: String(row.event_kind),
          actorRole: String(row.actor_role),
          safeSummary: String(row.safe_summary),
          feePaise: 0,
          createdAt: toIso(row.created_at),
        },
      });
      return true;
    }

    // -----------------------------------------------------------------------
    // 6. GET / POST /api/v1/final-ops/worker/preferences
    // -----------------------------------------------------------------------
    if (subPath === 'preferences' && method === 'GET') {
      const target = resolveTargetWorkerUserId(principal, params.get('workerUserId'));
      if (!target.ok) {
        sendErr(res, target.status, target.code, target.error);
        return true;
      }
      const keyset = parseKeysetParams(params, CREATED_AT_SORT_ALLOWLIST, 'createdAt');
      if (!keyset.ok) {
        sendErr(res, 400, keyset.code, keyset.error);
        return true;
      }

      const result = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          const conditions = ['tenant_id = $1'];
          const values: unknown[] = [principal.tenantId];
          let nextIdx = 2;
          if (target.workerUserId) {
            conditions.push(`user_id = $${nextIdx}::uuid`);
            values.push(target.workerUserId);
            nextIdx += 1;
          }
          const ks = buildKeysetClause(keyset.params, 'id', nextIdx);
          if (ks.predicateSql !== 'TRUE') {
            conditions.push(ks.predicateSql);
            values.push(...ks.values);
            nextIdx += ks.values.length;
          }
          values.push(keyset.params.limit + 1);

          const resRows = await client.query<{
            id: string;
            user_id: string;
            version_no: number;
            locale: string;
            preferred_city: string;
            preferred_role: string;
            notify_offers: boolean;
            notify_reminders: boolean;
            notify_payouts: boolean;
            notify_safety: boolean;
            created_at: Date | string;
          }>(
            `SELECT id, user_id, version_no, locale, preferred_city, preferred_role,
                    notify_offers, notify_reminders, notify_payouts, notify_safety, created_at
               FROM atithi_product_v1.user_preference_versions
              WHERE ${conditions.join(' AND ')}
              ${ks.orderBySql}
              LIMIT $${nextIdx}`,
            values
          );

          const hasMore = resRows.rows.length > keyset.params.limit;
          const sliced = hasMore ? resRows.rows.slice(0, keyset.params.limit) : resRows.rows;
          const last = sliced[sliced.length - 1];
          return {
            items: sliced.map((r) => ({
              id: String(r.id),
              userId: String(r.user_id),
              versionNo: Number(r.version_no),
              locale: String(r.locale),
              preferredCity: String(r.preferred_city),
              preferredRole: String(r.preferred_role),
              notifyOffers: Boolean(r.notify_offers),
              notifyReminders: Boolean(r.notify_reminders),
              notifyPayouts: Boolean(r.notify_payouts),
              notifySafety: Boolean(r.notify_safety),
              createdAt: toIso(r.created_at),
            })),
            nextCursor:
              hasMore && last
                ? encodeKeysetCursor('createdAt', toIso(last.created_at), String(last.id))
                : null,
            limit: keyset.params.limit,
            defaultLimit: DEFAULT_KEYSET_LIMIT,
            maxLimit: MAX_KEYSET_LIMIT,
          };
        }
      );

      sendOk(res, 200, result);
      return true;
    }

    if (subPath === 'preferences' && method === 'POST') {
      const bodyRes = await readJsonBody(req);
      if (!bodyRes.ok) {
        sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
        return true;
      }
      const parsed = preferenceCreateSchema.safeParse(bodyRes.value);
      if (!parsed.success) {
        sendErr(res, 400, 'VALIDATION_FAILED', 'Invalid user preferences payload');
        return true;
      }
      const target = resolveTargetWorkerUserId(principal, parsed.data.workerUserId);
      if (!target.ok) {
        sendErr(res, target.status, target.code, target.error);
        return true;
      }
      const targetUserId = target.workerUserId ?? principal.userId;

      const row = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          // P1 3C: serialize preference version numbering per tenant+worker before MAX()+1.
          await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [
            `user-preference-version|${principal.tenantId}|${targetUserId}`,
          ]);
          const seqRes = await client.query<{ next_ver: number }>(
            `SELECT COALESCE(MAX(version_no), 0)::int + 1 AS next_ver
               FROM atithi_product_v1.user_preference_versions
              WHERE tenant_id = $1 AND user_id = $2::uuid`,
            [principal.tenantId, targetUserId]
          );
          const nextVer = Number(seqRes.rows[0]?.next_ver ?? 1);

          await client.query(
            `INSERT INTO atithi_product_v1.user_preference_versions (
               tenant_id, id, user_id, version_no, locale, preferred_city, preferred_role,
               notify_offers, notify_reminders, notify_payouts, notify_safety, idempotency_key
             ) VALUES (
               $1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8, $9, $10, $11, $12
             )
             ON CONFLICT (tenant_id, user_id, idempotency_key) DO NOTHING`,
            [
              principal.tenantId,
              crypto.randomUUID(),
              targetUserId,
              nextVer,
              parsed.data.locale,
              parsed.data.preferredCity,
              parsed.data.preferredRole,
              parsed.data.notifyOffers,
              parsed.data.notifyReminders,
              parsed.data.notifyPayouts,
              parsed.data.notifySafety,
              parsed.data.idempotencyKey,
            ]
          );

          const fetched = await client.query<{
            id: string;
            user_id: string;
            version_no: number;
            locale: string;
            preferred_city: string;
            preferred_role: string;
            notify_offers: boolean;
            notify_reminders: boolean;
            notify_payouts: boolean;
            notify_safety: boolean;
            created_at: Date | string;
          }>(
            `SELECT id, user_id, version_no, locale, preferred_city, preferred_role,
                    notify_offers, notify_reminders, notify_payouts, notify_safety, created_at
               FROM atithi_product_v1.user_preference_versions
              WHERE tenant_id = $1 AND user_id = $2::uuid AND idempotency_key = $3
              LIMIT 1`,
            [principal.tenantId, targetUserId, parsed.data.idempotencyKey]
          );
          return fetched.rows[0];
        }
      );

      sendOk(res, 201, {
        item: {
          id: String(row.id),
          userId: String(row.user_id),
          versionNo: Number(row.version_no),
          locale: String(row.locale),
          preferredCity: String(row.preferred_city),
          preferredRole: String(row.preferred_role),
          notifyOffers: Boolean(row.notify_offers),
          notifyReminders: Boolean(row.notify_reminders),
          notifyPayouts: Boolean(row.notify_payouts),
          notifySafety: Boolean(row.notify_safety),
          createdAt: toIso(row.created_at),
        },
      });
      return true;
    }

    // -----------------------------------------------------------------------
    // 7. GET /api/v1/final-ops/worker/past-shifts (read-only own-scope history)
    // -----------------------------------------------------------------------
    if (subPath === 'past-shifts' && method === 'GET') {
      const target = resolveTargetWorkerUserId(principal, params.get('workerUserId'));
      if (!target.ok) {
        sendErr(res, target.status, target.code, target.error);
        return true;
      }
      const keyset = parseKeysetParams(params, PAST_SHIFT_SORT_ALLOWLIST, 'createdAt');
      if (!keyset.ok) {
        sendErr(res, 400, keyset.code, keyset.error);
        return true;
      }

      const result = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          const conditions = [
            'a.tenant_id = $1',
            "a.status IN ('ACCEPTED', 'REPLACED')",
          ];
          const values: unknown[] = [principal.tenantId];
          let nextIdx = 2;
          if (target.workerUserId) {
            conditions.push(`w.user_id = $${nextIdx}::uuid`);
            values.push(target.workerUserId);
            nextIdx += 1;
          }
          const ks = buildKeysetClause(keyset.params, 'a.id', nextIdx);
          if (ks.predicateSql !== 'TRUE') {
            conditions.push(ks.predicateSql);
            values.push(...ks.values);
            nextIdx += ks.values.length;
          }
          values.push(keyset.params.limit + 1);

          const resRows = await client.query<{
            id: string;
            booking_id: string;
            title: string;
            role_code: string;
            status: string;
            starts_at: Date | string;
            ends_at: Date | string;
          }>(
            `SELECT a.id, b.id AS booking_id, b.title, b.role_code, b.status, b.starts_at, b.ends_at
               FROM atithi_product_v1.assignments a
               JOIN atithi_product_v1.bookings b
                 ON b.tenant_id = a.tenant_id AND b.id = a.booking_id
               JOIN atithi_product_v1.workers w
                 ON w.tenant_id = a.tenant_id AND w.id = a.worker_id
              WHERE ${conditions.join(' AND ')}
              ${ks.orderBySql}
              LIMIT $${nextIdx}`,
            values
          );

          const hasMore = resRows.rows.length > keyset.params.limit;
          const sliced = hasMore ? resRows.rows.slice(0, keyset.params.limit) : resRows.rows;
          const last = sliced[sliced.length - 1];
          return {
            items: sliced.map((r) => ({
              assignmentId: String(r.id),
              bookingId: String(r.booking_id),
              title: String(r.title),
              roleCode: String(r.role_code),
              bookingStatus: String(r.status),
              startsAt: toIso(r.starts_at),
              endsAt: toIso(r.ends_at),
              workerFeePaise: 0,
              settlementRail: V4_SETTLEMENT_RAIL,
            })),
            nextCursor:
              hasMore && last
                ? encodeKeysetCursor('createdAt', toIso(last.ends_at), String(last.id))
                : null,
            limit: keyset.params.limit,
            defaultLimit: DEFAULT_KEYSET_LIMIT,
            maxLimit: MAX_KEYSET_LIMIT,
          };
        }
      );

      sendOk(res, 200, result);
      return true;
    }

    sendErr(res, 404, 'NOT_FOUND', 'Worker final-ops route not found');
    return true;
  } catch (err) {
    const mapped = mapPgError(err);
    sendErr(res, mapped.status, mapped.code, mapped.error);
    return true;
  }
}
