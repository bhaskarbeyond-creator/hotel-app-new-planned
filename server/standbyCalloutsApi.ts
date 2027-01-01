/**
 * AtithiOps V15.07 — Wave V4-08H.2: Standby Callouts, Worker Response, Atomic Promotion & Zones API
 *
 * Mounted under `/api/v1/standby-callouts/*`:
 *   - GET  /api/v1/standby-callouts/batches
 *   - POST /api/v1/standby-callouts/batches
 *   - GET  /api/v1/standby-callouts/batches/:id
 *   - POST /api/v1/standby-callouts/batches/:id/cancel
 *   - GET  /api/v1/standby-callouts/offers/mine
 *   - POST /api/v1/standby-callouts/offers/:id/respond
 *   - POST /api/v1/standby-callouts/offers/:id/promote
 *   - GET  /api/v1/standby-callouts/zones
 *   - GET  /api/v1/standby-callouts/reliability?view=captains|coverage|partners|feedback|sla|tier
 *
 * Security & Concurrency Guarantees:
 *   - Cookie session (`__Host-ao_session` + strict Origin + CSRF) OR Bearer token via `authenticateProductRequest`.
 *   - 60s TTL restricted DB role guard (`!rolsuper && !rolbypassrls` -> `503 DB_ROLE_UNSAFE`).
 *   - Forced-RLS tenant-scoped transactions (`withTenantTx`).
 *   - Reuses `lockSwapResourcesInOrder()` from `server/standbyReplacementApi.ts` inside `POST /offers/:id/promote`.
 *   - Zero `FOR UPDATE` on append-only `032_` tables (serialized with per-batch `pg_advisory_xact_lock` + 033b partial unique indexes).
 *   - Fail closed on external dispatch channels (`WHATSAPP_TEMPLATE`, `SMS_TEMPLATE`, `VOICE_IVR`) via `server/adapters` -> `503 PROVIDER_NOT_CONFIGURED`.
 *   - Zero PII exposure, Rs. 0 worker fee forever, keyset pagination `(created_at, id)` (`1..100`).
 */

import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import * as z from 'zod/mini';
import { getProviderAdapter } from './adapters/index';
import { STRICT_UUID_REGEX, withTenantTx, type QueryablePool } from './db';
import {
  buildKeysetClause,
  encodeKeysetCursor,
  parseKeysetParams,
  type KeysetColumnSpec,
} from './keyset';
import {
  assertSafeAuditReason,
  authenticateProductRequest,
  headerValue,
  ProductApiError,
  type ProductApiContext,
  type ProductRole,
} from './productApi';
import { lockSwapResourcesInOrder } from './standbyReplacementApi';
import { handleTeamReliabilityRequest, maskEntityAlias } from './teamReliabilityApi';
import { applyKAnonymityBucket, K_ANONYMITY_MIN_K } from './waveSApi';

const CALLOUTS_PREFIX = '/api/v1/standby-callouts/';
const MAX_BODY_BYTES = 16 * 1024;
const DB_ROLE_CACHE_TTL_MS = 60_000;
const ZONE_CODE_REGEX = /^[A-Z0-9_-]{2,24}$/;
const IDEMPOTENCY_KEY_REGEX = /^[A-Za-z0-9._:-]{1,128}$/;

export const CALLOUT_TRIGGER_CODES = [
  'NO_SHOW_SHORTFALL',
  'LAST_MINUTE_DROPOUT',
  'AGENCY_ESCALATION',
  'MANUAL_FILL',
] as const;
export type CalloutTriggerCode = (typeof CALLOUT_TRIGGER_CODES)[number];

export const CALLOUT_CHANNEL_CODES = [
  'IN_APP',
  'SMS_TEMPLATE',
  'WHATSAPP_TEMPLATE',
  'VOICE_IVR',
] as const;
export type CalloutChannelCode = (typeof CALLOUT_CHANNEL_CODES)[number];

export interface StandbyCalloutsApiContext {
  pool: QueryablePool | null;
  productApiCtx: ProductApiContext;
  txRole?: 'app_runtime';
}

interface CalloutPrincipal {
  userId: string;
  tenantId: string;
  role: ProductRole;
}

const verifiedRoleCache = new WeakMap<
  QueryablePool,
  { isSafe: boolean; checkedAtMs: number }
>();

export function clearCalloutsRoleCacheForPool(pool: QueryablePool): void {
  verifiedRoleCache.delete(pool);
}

const BATCH_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'scb.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
};

const OFFER_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'sco.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
};

const ZONE_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'vgc.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
};

const uuidField = z.string().check(z.refine((v) => STRICT_UUID_REGEX.test(v)));

const createBatchSchema = z.strictObject({
  bookingId: uuidField,
  originalAssignmentId: z.optional(z.nullable(uuidField)),
  triggerCode: z.enum(CALLOUT_TRIGGER_CODES),
  channelCode: z.enum(CALLOUT_CHANNEL_CODES),
  zoneCode: z.optional(
    z.nullable(z.string().check(z.refine((v) => ZONE_CODE_REGEX.test(v.trim().toUpperCase()))))
  ),
  requestedHeadcount: z.number().check(z.int(), z.minimum(1), z.maximum(500)),
  expiresInMinutes: z.optional(z.number().check(z.int(), z.minimum(5), z.maximum(720))),
  candidateLimit: z.optional(z.number().check(z.int(), z.minimum(1), z.maximum(50))),
  candidateWorkerIds: z.optional(z.array(uuidField).check(z.minLength(1), z.maxLength(50))),
});

const respondOfferSchema = z.strictObject({
  decision: z.enum(['ACCEPT', 'DECLINE']),
});

const promoteOfferSchema = z.strictObject({
  originalAssignmentId: z.optional(z.nullable(uuidField)),
  expectedBookingVersion: z.optional(z.number().check(z.int(), z.minimum(1))),
  expectedAssignmentVersion: z.optional(z.number().check(z.int(), z.minimum(1))),
  reason: z.optional(z.string().check(z.minLength(5), z.maxLength(240))),
});

const cancelBatchSchema = z.strictObject({
  reasonCode: z.optional(z.enum(['ADMIN_CANCELLED', 'AGENCY_CANCELLED'])),
});

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  if (res.headersSent) return;
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

function sendOk(res: ServerResponse, status: number, payload: Record<string, unknown>): void {
  sendJson(res, status, { ok: true, ...payload });
}

function sendErr(res: ServerResponse, status: number, code: string, error: string): void {
  sendJson(res, status, { ok: false, code, error });
}

async function readJsonBody(
  req: IncomingMessage
): Promise<{ ok: true; value: unknown } | { ok: false; status: number; code: string; error: string }> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BODY_BYTES) {
      return { ok: false, status: 413, code: 'PAYLOAD_TOO_LARGE', error: 'Request payload too large' };
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return { ok: true, value: {} };
  try {
    return { ok: true, value: JSON.parse(raw) };
  } catch {
    return { ok: false, status: 400, code: 'INVALID_JSON', error: 'Malformed JSON body' };
  }
}

async function resolvePrincipal(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: StandbyCalloutsApiContext
): Promise<CalloutPrincipal | null> {
  try {
    const auth = await authenticateProductRequest(req, ctx.productApiCtx);
    if (!auth.ok) {
      sendErr(res, auth.status, auth.error, auth.reason ?? 'Authentication required');
      return null;
    }
    return {
      userId: auth.claims.sub.toLowerCase(),
      tenantId: auth.claims.tenantId.toLowerCase(),
      role: auth.claims.role,
    };
  } catch (err) {
    if (err instanceof ProductApiError) {
      sendErr(res, err.status, err.code, err.message);
      return null;
    }
    sendErr(res, 401, 'UNAUTHORIZED', 'Authentication required');
    return null;
  }
}

async function requireSafePool(
  res: ServerResponse,
  ctx: StandbyCalloutsApiContext
): Promise<QueryablePool | null> {
  if (!ctx.pool) {
    sendErr(res, 503, 'DB_UNAVAILABLE', 'PostgreSQL persistence is not configured');
    return null;
  }
  const now = ctx.productApiCtx.nowMs();
  const cached = verifiedRoleCache.get(ctx.pool);
  if (cached && now - cached.checkedAtMs < DB_ROLE_CACHE_TTL_MS) {
    if (!cached.isSafe) {
      sendErr(res, 503, 'DB_ROLE_UNSAFE', 'PostgreSQL runtime role must satisfy !rolsuper AND !rolbypassrls');
      return null;
    }
    return ctx.pool;
  }

  try {
    const r = await ctx.pool.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
      `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user LIMIT 1`
    );
    const row = r.rows[0];
    const isSafe = Boolean(row && !row.rolsuper && !row.rolbypassrls);
    verifiedRoleCache.set(ctx.pool, { isSafe, checkedAtMs: now });
    if (!isSafe) {
      sendErr(res, 503, 'DB_ROLE_UNSAFE', 'PostgreSQL runtime role must satisfy !rolsuper AND !rolbypassrls');
      return null;
    }
    return ctx.pool;
  } catch {
    sendErr(res, 503, 'DB_UNAVAILABLE', 'Unable to verify PostgreSQL runtime role safety');
    return null;
  }
}

function mapPgError(err: unknown): { status: number; code: string; error: string } {
  const e = err as { code?: string; constraint?: string; message?: string };
  if (e?.code === '23P01') {
    return { status: 409, code: 'SCHEDULE_OVERLAP', error: 'Worker already holds an overlapping active shift assignment' };
  }
  if (e?.code === '23505') {
    if (e.constraint === 'uq_h2_batch_terminal') {
      return { status: 409, code: 'BATCH_ALREADY_TERMINAL', error: 'Callout batch has already reached a terminal state' };
    }
    if (e.constraint === 'uq_h2_offer_decision' || e.constraint === 'uq_h2_offer_terminal') {
      return { status: 409, code: 'OFFER_ALREADY_DECIDED', error: 'Callout offer has already been decided or promoted' };
    }
    return { status: 409, code: 'DUPLICATE_CONFLICT', error: 'Conflicting record already exists' };
  }
  if (e?.code === '23503') {
    return { status: 404, code: 'NOT_FOUND', error: 'Referenced booking, assignment, pool, or offer does not exist in tenant' };
  }
  if (e?.code === '22P02') {
    return { status: 400, code: 'INVALID_ID', error: 'Invalid UUID syntax' };
  }
  if (e?.code === '42501') {
    return { status: 403, code: 'FORBIDDEN', error: 'Operation denied by database policy' };
  }
  return { status: 500, code: 'INTERNAL_ERROR', error: 'Unexpected standby callout error' };
}

function computeDigestHex(secret: string, input: string): string {
  return crypto.createHmac('sha256', secret || 'callout-hmac-v1').update(input).digest('hex');
}

function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

// PACK-W62: canonical per-tenant/per-batch advisory-lock key. This MUST stay
// byte-identical to the expression inside
// atithi_product_v1.guard_standby_callout_event_transition() (033g):
//   pg_advisory_xact_lock(hashtextextended('standby_callout_batch:' || tenant_id::text || ':' || batch_id::text, 0))
// so API transactions and the DB trigger serialize on the SAME 64-bit lock
// (single int8 form; the old 2x hashtext int4 form hashed to different keys).
function calloutBatchAdvisoryKey(tenantId: string, batchId: string): string {
  return `standby_callout_batch:${tenantId.toLowerCase()}:${batchId.toLowerCase()}`;
}


export async function handleStandbyCalloutsRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: StandbyCalloutsApiContext
): Promise<boolean> {
  const rawUrl = req.url ?? '/';
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl, 'http://127.0.0.1');
  } catch {
    sendErr(res, 400, 'INVALID_URL', 'Invalid request URL');
    return true;
  }

  const pathname = parsedUrl.pathname;
  if (!pathname.startsWith(CALLOUTS_PREFIX)) {
    return false;
  }

  if (pathname === '/api/v1/standby-callouts/reliability') {
    return handleTeamReliabilityRequest(req, res, ctx, parsedUrl);
  }

  const method = req.method ?? 'GET';
  const isBatchesCollection = pathname === '/api/v1/standby-callouts/batches';
  const batchDetailMatch = pathname.match(/^\/api\/v1\/standby-callouts\/batches\/([^/]+)$/);
  const batchCancelMatch = pathname.match(/^\/api\/v1\/standby-callouts\/batches\/([^/]+)\/cancel$/);
  const isOffersMine = pathname === '/api/v1/standby-callouts/offers/mine';
  const offerActionMatch = pathname.match(/^\/api\/v1\/standby-callouts\/offers\/([^/]+)\/(respond|promote)$/);
  const isZones = pathname === '/api/v1/standby-callouts/zones';

  if (!isBatchesCollection && !batchDetailMatch && !batchCancelMatch && !isOffersMine && !offerActionMatch && !isZones) {
    return false;
  }

  const principal = await resolvePrincipal(req, res, ctx);
  if (!principal) return true;

  const nowMs = ctx.productApiCtx.nowMs();
  const nowIso = new Date(nowMs).toISOString();
  const txCtx = { tenantId: principal.tenantId, ...(ctx.txRole ? { role: ctx.txRole } : {}) };

  // ── 1. GET /api/v1/standby-callouts/batches ───────────────────────────────
  if (isBatchesCollection && method === 'GET') {
    if (principal.role === 'WORKER') {
      sendErr(res, 403, 'FORBIDDEN', 'Workers must use /api/v1/standby-callouts/offers/mine');
      return true;
    }

    const keyset = parseKeysetParams(parsedUrl.searchParams, BATCH_SORT_ALLOWLIST, 'createdAt');
    if (!keyset.ok) {
      sendErr(res, 400, keyset.code, keyset.error);
      return true;
    }

    const bookingIdParam = parsedUrl.searchParams.get('bookingId')?.trim().toLowerCase() || null;
    if (bookingIdParam && !STRICT_UUID_REGEX.test(bookingIdParam)) {
      sendErr(res, 400, 'INVALID_ID', 'bookingId must be a valid UUID');
      return true;
    }

    const pool = await requireSafePool(res, ctx);
    if (!pool) return true;

    try {
      const outcome = await withTenantTx(pool, txCtx, async (c) => {
        let buyerPropertyId: string | null = null;
        if (principal.role === 'BUYER') {
          const uRes = await c.query<{ property_id: string | null; active: boolean }>(
            `SELECT property_id, active FROM atithi_product_v1.users WHERE tenant_id = $1 AND id = $2 LIMIT 1`,
            [principal.tenantId, principal.userId]
          );
          const u = uRes.rows[0];
          if (!u || !u.active) return { kind: 'FORBIDDEN' as const };
          buyerPropertyId = u.property_id ? String(u.property_id).toLowerCase() : null;
        }

        const params: unknown[] = [principal.tenantId, bookingIdParam];
        let scopeSql = 'TRUE';
        if (principal.role === 'BUYER') {
          params.push(principal.userId, buyerPropertyId);
          scopeSql = `(b.buyer_user_id = $${params.length - 1} OR ($${params.length}::uuid IS NOT NULL AND b.property_id = $${params.length}::uuid))`;
        } else if (principal.role === 'AGENCY') {
          params.push(principal.userId);
          scopeSql = `(
            scb.initiated_by_user_id = $${params.length}
            OR EXISTS (
              SELECT 1 FROM atithi_product_v1.shift_quotes sq
               WHERE sq.tenant_id = scb.tenant_id
                 AND sq.booking_id = scb.booking_id
                 AND sq.agency_user_id = $${params.length}
                 AND sq.status = 'ACCEPTED'
            )
            OR EXISTS (
              SELECT 1 FROM atithi_product_v1.standby_callout_offers sco
              JOIN atithi_product_v1.workers w ON w.tenant_id = sco.tenant_id AND w.id = sco.worker_id
              WHERE sco.tenant_id = scb.tenant_id AND sco.batch_id = scb.id AND w.agency_id = $${params.length}
            )
          )`;
        }

        const ks = buildKeysetClause(keyset.params, 'scb.id', params.length + 1);
        params.push(...ks.values, keyset.params.limit + 1);

        const q = await c.query(
          `SELECT scb.id, scb.tenant_id, scb.booking_id, scb.original_assignment_id,
                  scb.initiated_by_user_id, scb.trigger_code, scb.initial_status_code,
                  scb.requested_headcount, scb.candidate_count,
                  scb.expires_at::text AS expires_at_text,
                  scb.created_at::text AS created_at_text,
                  b.title AS booking_title, b.role_code, b.starts_at::text AS starts_at_text,
                  term.event_code AS terminal_event_code,
                  COALESCE(ev_agg.accepted_count, 0)::int AS accepted_count,
                  COALESCE(ev_agg.declined_count, 0)::int AS declined_count,
                  COALESCE(ev_agg.promoted_count, 0)::int AS promoted_count
             FROM atithi_product_v1.standby_callout_batches scb
             JOIN atithi_product_v1.bookings b
               ON b.tenant_id = scb.tenant_id AND b.id = scb.booking_id
             LEFT JOIN LATERAL (
               SELECT sce.event_code
                 FROM atithi_product_v1.standby_callout_events sce
                WHERE sce.tenant_id = scb.tenant_id
                  AND sce.batch_id = scb.id
                  AND sce.event_code IN ('BATCH_FILLED', 'BATCH_CANCELLED', 'BATCH_TIMED_OUT')
                ORDER BY sce.created_at DESC, sce.id DESC
                LIMIT 1
             ) term ON true
             LEFT JOIN LATERAL (
               SELECT COUNT(*) FILTER (WHERE sce.event_code = 'OFFER_ACCEPTED')::int AS accepted_count,
                      COUNT(*) FILTER (WHERE sce.event_code = 'OFFER_DECLINED')::int AS declined_count,
                      COUNT(*) FILTER (WHERE sce.event_code = 'CLAIM_PROMOTED')::int AS promoted_count
                 FROM atithi_product_v1.standby_callout_events sce
                WHERE sce.tenant_id = scb.tenant_id
                  AND sce.batch_id = scb.id
             ) ev_agg ON true
            WHERE scb.tenant_id = $1
              AND ($2::uuid IS NULL OR scb.booking_id = $2::uuid)
              AND ${scopeSql}
              AND ${ks.predicateSql}
            ${ks.orderBySql}
            LIMIT $${params.length}`,
          params
        );

        const hasMore = q.rows.length > keyset.params.limit;
        const page = hasMore ? q.rows.slice(0, keyset.params.limit) : q.rows;
        const last = page[page.length - 1] as Record<string, unknown> | undefined;
        const nextCursor =
          hasMore && last
            ? encodeKeysetCursor('createdAt', String(last.created_at_text ?? ''), String(last.id))
            : null;

        return {
          kind: 'OK' as const,
          items: page.map((r) => {
            const term = r.terminal_event_code ? String(r.terminal_event_code) : null;
            const expMs = Date.parse(String(r.expires_at_text ?? ''));
            const status =
              term === 'BATCH_FILLED'
                ? 'FILLED'
                : term === 'BATCH_CANCELLED'
                  ? 'CANCELLED'
                  : term === 'BATCH_TIMED_OUT'
                    ? 'TIMED_OUT'
                    : Number.isFinite(expMs) && nowMs > expMs
                      ? 'TIMED_OUT'
                      : 'DISPATCHED';
            return {
              id: String(r.id).toLowerCase(),
              tenantId: String(r.tenant_id).toLowerCase(),
              bookingId: String(r.booking_id).toLowerCase(),
              bookingTitle: String(r.booking_title ?? ''),
              roleCode: String(r.role_code ?? ''),
              startsAt: String(r.starts_at_text ?? ''),
              originalAssignmentId: r.original_assignment_id ? String(r.original_assignment_id).toLowerCase() : null,
              initiatedByUserId: String(r.initiated_by_user_id).toLowerCase(),
              triggerCode: String(r.trigger_code),
              status,
              requestedHeadcount: Number(r.requested_headcount),
              candidateCount: Number(r.candidate_count),
              acceptedCount: Number(r.accepted_count ?? 0),
              declinedCount: Number(r.declined_count ?? 0),
              promotedCount: Number(r.promoted_count ?? 0),
              expiresAt: String(r.expires_at_text ?? ''),
              createdAt: String(r.created_at_text ?? ''),
              workerFeePaise: 0,
            };
          }),
          nextCursor,
        };
      });

      if (outcome.kind === 'FORBIDDEN') {
        sendErr(res, 403, 'FORBIDDEN', 'Account is inactive or not authorized');
        return true;
      }
      sendOk(res, 200, { items: outcome.items, nextCursor: outcome.nextCursor, asOf: nowIso });
    } catch (err) {
      const mapped = mapPgError(err);
      sendErr(res, mapped.status, mapped.code, mapped.error);
    }
    return true;
  }

  // ── 2. POST /api/v1/standby-callouts/batches ──────────────────────────────
  if (isBatchesCollection && method === 'POST') {
    if (principal.role !== 'AGENCY' && principal.role !== 'ADMIN') {
      sendErr(res, 403, 'FORBIDDEN', 'Only agencies or admins may launch standby callout batches');
      return true;
    }

    const bodyRes = await readJsonBody(req);
    if (!bodyRes.ok) {
      sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
      return true;
    }
    const parsed = createBatchSchema.safeParse(bodyRes.value);
    if (!parsed.success) {
      sendErr(res, 400, 'VALIDATION_FAILED', 'Invalid callout batch payload');
      return true;
    }
    const input = parsed.data;

    // Fail closed with 503 PROVIDER_NOT_CONFIGURED for non-in-app external dispatch channels
    if (input.channelCode !== 'IN_APP') {
      const providerId = input.channelCode === 'WHATSAPP_TEMPLATE' ? 'META_WHATSAPP' : 'SMS_OTP';
      const failure = await getProviderAdapter(providerId).invokeFailClosed({
        operation: `STANDBY_CALLOUT_${input.channelCode}`,
        tenantId: principal.tenantId,
        workerFeePaise: 0,
        useWorkerWallet: false,
      });
      sendJson(res, 503, failure);
      return true;
    }

    const rawIdemKey = headerValue(req, 'idempotency-key')?.trim() || null;
    if (rawIdemKey && !IDEMPOTENCY_KEY_REGEX.test(rawIdemKey)) {
      sendErr(res, 400, 'INVALID_IDEMPOTENCY_KEY', 'Idempotency-Key header format is invalid');
      return true;
    }

    const pool = await requireSafePool(res, ctx);
    if (!pool) return true;

    const bookingId = input.bookingId.toLowerCase();
    const origAsgId = input.originalAssignmentId ? input.originalAssignmentId.toLowerCase() : null;
    const zoneCode = input.zoneCode ? input.zoneCode.trim().toUpperCase() : null;
    const expiresMinutes = input.expiresInMinutes ?? 60;
    const expiresAtIso = new Date(nowMs + expiresMinutes * 60_000).toISOString();
    const explicitCandidates = input.candidateWorkerIds
      ? Array.from(new Set(input.candidateWorkerIds.map((id) => id.toLowerCase())))
      : null;

    const idemDigest = sha256Hex(
      JSON.stringify({
        tenantId: principal.tenantId,
        actor: principal.userId,
        key: rawIdemKey ?? crypto.randomUUID(),
        bookingId,
        origAsgId,
        triggerCode: input.triggerCode,
        zoneCode,
      })
    );

    try {
      const outcome = await withTenantTx(pool, txCtx, async (c) => {
        if (rawIdemKey) {
          const existingBatch = await c.query(
            `SELECT id, booking_id, original_assignment_id, trigger_code,
                    requested_headcount, candidate_count, expires_at::text AS expires_at_text,
                    created_at::text AS created_at_text
               FROM atithi_product_v1.standby_callout_batches
              WHERE tenant_id = $1 AND idempotency_digest = $2
              LIMIT 1`,
            [principal.tenantId, idemDigest]
          );
          if (existingBatch.rows[0]) {
            const r = existingBatch.rows[0];
            return {
              kind: 'REPLAY' as const,
              batch: {
                id: String(r.id).toLowerCase(),
                bookingId: String(r.booking_id).toLowerCase(),
                triggerCode: String(r.trigger_code),
                requestedHeadcount: Number(r.requested_headcount),
                candidateCount: Number(r.candidate_count),
                expiresAt: String(r.expires_at_text),
                createdAt: String(r.created_at_text),
              },
            };
          }
        }

        const bRes = await c.query<{ id: string; status: string }>(
          `SELECT id, status
             FROM atithi_product_v1.bookings
            WHERE tenant_id = $1 AND id = $2::uuid
            FOR UPDATE`,
          [principal.tenantId, bookingId]
        );
        const booking = bRes.rows[0];
        if (!booking) return { kind: 'BOOKING_NOT_FOUND' as const };
        if (booking.status === 'CLOSED' || booking.status === 'CANCELLED') {
          return { kind: 'BOOKING_TERMINAL' as const };
        }

        if (origAsgId) {
          const aRes = await c.query<{ id: string; booking_id: string }>(
            `SELECT id, booking_id FROM atithi_product_v1.assignments WHERE tenant_id = $1 AND id = $2::uuid LIMIT 1`,
            [principal.tenantId, origAsgId]
          );
          const asg = aRes.rows[0];
          if (!asg || String(asg.booking_id).toLowerCase() !== bookingId) {
            return { kind: 'ASSIGNMENT_NOT_FOUND' as const };
          }
        }

        // Select eligible standby pool / active workers belonging to agency (or tenant for ADMIN)
        const candLimit = input.candidateLimit ?? 15;
        let candidateRows: Array<{
          pool_id: string | null;
          worker_id: string;
          priority_rank: number;
          phone_hash: string;
          user_id: string | null;
        }> = [];

        if (explicitCandidates && explicitCandidates.length > 0) {
          // Hoisted so the SQL template only interpolates a bare-identifier static
          // ternary between two literal fragments (audit-clean, no behavior change).
          const isAgencyScope = principal.role === 'AGENCY';
          const wRes = await c.query<{
            worker_id: string;
            agency_id: string | null;
            phone_hash: string;
            user_id: string | null;
            pool_id: string | null;
            priority_rank: number | null;
          }>(
            `SELECT w.id AS worker_id, w.agency_id, w.phone_hash, w.user_id,
                    asp.id AS pool_id, asp.priority_rank
               FROM atithi_product_v1.workers w
               LEFT JOIN atithi_product_v1.agency_standby_pool asp
                 ON asp.tenant_id = w.tenant_id
                AND asp.worker_id = w.id
                AND asp.availability_status = 'READY'
              WHERE w.tenant_id = $1
                AND w.active = true
                AND w.id = ANY($2::uuid[])
                ${isAgencyScope ? 'AND w.agency_id = $3::uuid' : ''}
              ORDER BY COALESCE(asp.priority_rank, 999) ASC, w.id ASC`,
            isAgencyScope
              ? [principal.tenantId, explicitCandidates, principal.userId]
              : [principal.tenantId, explicitCandidates]
          );
          candidateRows = wRes.rows.map((r, idx) => ({
            pool_id: r.pool_id ? String(r.pool_id).toLowerCase() : null,
            worker_id: String(r.worker_id).toLowerCase(),
            priority_rank: r.priority_rank ? Number(r.priority_rank) : idx + 1,
            phone_hash: String(r.phone_hash),
            user_id: r.user_id ? String(r.user_id).toLowerCase() : null,
          }));
        } else {
          const poolParams: unknown[] = [principal.tenantId, zoneCode, candLimit];
          let agencySql = '';
          if (principal.role === 'AGENCY') {
            poolParams.push(principal.userId);
            agencySql = `AND asp.owner_agency_id = $${poolParams.length}`;
          }
          const pRes = await c.query<{
            pool_id: string;
            worker_id: string;
            priority_rank: number;
            phone_hash: string;
            user_id: string | null;
          }>(
            `SELECT asp.id AS pool_id, asp.worker_id, asp.priority_rank, w.phone_hash, w.user_id
               FROM atithi_product_v1.agency_standby_pool asp
               JOIN atithi_product_v1.workers w
                 ON w.tenant_id = asp.tenant_id AND w.id = asp.worker_id
              WHERE asp.tenant_id = $1
                AND asp.availability_status = 'READY'
                AND asp.worker_id IS NOT NULL
                AND w.active = true
                AND ($2::text IS NULL OR asp.zone_code = $2::text)
                ${agencySql}
              ORDER BY asp.priority_rank ASC, asp.id ASC
              LIMIT $3`,
            poolParams
          );
          candidateRows = pRes.rows.map((r) => ({
            pool_id: String(r.pool_id).toLowerCase(),
            worker_id: String(r.worker_id).toLowerCase(),
            priority_rank: Number(r.priority_rank),
            phone_hash: String(r.phone_hash),
            user_id: r.user_id ? String(r.user_id).toLowerCase() : null,
          }));
        }

        if (candidateRows.length === 0) {
          return { kind: 'NO_CANDIDATES' as const };
        }

        // Prevent self-dispatch (Maker != Checker)
        candidateRows = candidateRows.filter((cRow) => cRow.user_id !== principal.userId);
        if (candidateRows.length === 0) {
          return { kind: 'NO_CANDIDATES' as const };
        }

        const batchId = crypto.randomUUID();
        const insBatch = await c.query(
          `INSERT INTO atithi_product_v1.standby_callout_batches (
             tenant_id, id, booking_id, original_assignment_id, initiated_by_user_id,
             trigger_code, initial_status_code, requested_headcount, candidate_count,
             idempotency_digest, expires_at
           )
           VALUES ($1, $2, $3, $4, $5, $6, 'DISPATCHED', $7, $8, $9, $10::timestamptz)
           RETURNING id, created_at::text AS created_at_text`,
          [
            principal.tenantId,
            batchId,
            bookingId,
            origAsgId,
            principal.userId,
            input.triggerCode,
            input.requestedHeadcount,
            candidateRows.length,
            idemDigest,
            expiresAtIso,
          ]
        );

        await c.query(
          `INSERT INTO atithi_product_v1.standby_callout_events (
             tenant_id, id, batch_id, offer_id, actor_user_id, event_code, reason_code
           )
           VALUES ($1, $2, $3, NULL, $4, 'BATCH_CREATED', 'INITIAL_DISPATCH')`,
          [principal.tenantId, crypto.randomUUID(), batchId, principal.userId]
        );

        const hmacSecret = ctx.productApiCtx.productSessionSecret || 'callout-contact-hmac';
        const createdOffers: Array<{ id: string; workerAlias: string; priorityRank: number }> = [];
        for (const cand of candidateRows) {
          const offerId = crypto.randomUUID();
          const contactDigest = computeDigestHex(hmacSecret, `${principal.tenantId}|${cand.worker_id}|${cand.phone_hash}`);
          const tokenDigest = sha256Hex(`${offerId}:${crypto.randomBytes(24).toString('hex')}`);

          await c.query(
            `INSERT INTO atithi_product_v1.standby_callout_offers (
               tenant_id, id, batch_id, booking_id, standby_pool_id, worker_id,
               standby_claim_id, priority_rank, channel_code, offer_status_code,
               contact_hmac_digest, token_sha256_digest, expires_at
             )
             VALUES ($1, $2, $3, $4, $5, $6, NULL, $7, 'IN_APP', 'SENT', $8, $9, $10::timestamptz)`,
            [
              principal.tenantId,
              offerId,
              batchId,
              bookingId,
              cand.pool_id,
              cand.worker_id,
              cand.priority_rank,
              contactDigest,
              tokenDigest,
              expiresAtIso,
            ]
          );

          await c.query(
            `INSERT INTO atithi_product_v1.standby_callout_events (
               tenant_id, id, batch_id, offer_id, actor_user_id, event_code, reason_code
             )
             VALUES ($1, $2, $3, $4, $5, 'OFFER_SENT', 'INITIAL_DISPATCH')`,
            [principal.tenantId, crypto.randomUUID(), batchId, offerId, principal.userId]
          );

          createdOffers.push({
            id: offerId,
            workerAlias: maskEntityAlias('WRK', cand.worker_id),
            priorityRank: cand.priority_rank,
          });
        }

        await c.query(
          `INSERT INTO atithi_product_v1.audit_events
             (tenant_id, id, actor_id, action, target_type, target_id, metadata_json)
           VALUES ($1, $2, $3, 'STANDBY_CALLOUT_BATCH_CREATED', 'standby_callout_batch', $4, $5::jsonb)`,
          [
            principal.tenantId,
            crypto.randomUUID(),
            principal.userId,
            batchId,
            JSON.stringify({
              bookingId,
              triggerCode: input.triggerCode,
              channelCode: input.channelCode,
              candidateCount: createdOffers.length,
            }),
          ]
        );

        return {
          kind: 'CREATED' as const,
          batch: {
            id: batchId,
            bookingId,
            originalAssignmentId: origAsgId,
            triggerCode: input.triggerCode,
            channelCode: input.channelCode,
            status: 'DISPATCHED',
            requestedHeadcount: input.requestedHeadcount,
            candidateCount: createdOffers.length,
            expiresAt: expiresAtIso,
            createdAt: String(insBatch.rows[0]?.created_at_text ?? nowIso),
            workerFeePaise: 0,
          },
          offers: createdOffers,
        };
      });

      if (outcome.kind === 'REPLAY') {
        sendOk(res, 200, { item: outcome.batch, idempotentReplay: true });
      } else if (outcome.kind === 'BOOKING_NOT_FOUND') {
        sendErr(res, 404, 'BOOKING_NOT_FOUND', 'Booking not found in tenant');
      } else if (outcome.kind === 'ASSIGNMENT_NOT_FOUND') {
        sendErr(res, 404, 'ASSIGNMENT_NOT_FOUND', 'Original assignment not found for booking');
      } else if (outcome.kind === 'BOOKING_TERMINAL') {
        sendErr(res, 409, 'BOOKING_TERMINAL', 'Cannot dispatch standby callouts on a closed or cancelled booking');
      } else if (outcome.kind === 'NO_CANDIDATES') {
        sendErr(res, 409, 'NO_STANDBY_CANDIDATES', 'No eligible READY standby candidates found for scope');
      } else {
        sendOk(res, 201, { item: outcome.batch, offers: outcome.offers });
      }
    } catch (err) {
      const mapped = mapPgError(err);
      sendErr(res, mapped.status, mapped.code, mapped.error);
    }
    return true;
  }

  // ── 3. GET /api/v1/standby-callouts/batches/:id ───────────────────────────
  if (batchDetailMatch && method === 'GET') {
    if (principal.role === 'WORKER') {
      sendErr(res, 403, 'FORBIDDEN', 'Workers must use /api/v1/standby-callouts/offers/mine');
      return true;
    }
    const batchId = batchDetailMatch[1].toLowerCase();
    if (!STRICT_UUID_REGEX.test(batchId)) {
      sendErr(res, 400, 'INVALID_ID', 'Invalid batch UUID');
      return true;
    }

    const pool = await requireSafePool(res, ctx);
    if (!pool) return true;

    try {
      const outcome = await withTenantTx(pool, txCtx, async (c) => {
        const bRes = await c.query(
          `SELECT scb.id, scb.tenant_id, scb.booking_id, scb.original_assignment_id,
                  scb.initiated_by_user_id, scb.trigger_code, scb.requested_headcount,
                  scb.candidate_count, scb.expires_at::text AS expires_at_text,
                  scb.created_at::text AS created_at_text,
                  b.buyer_user_id, b.property_id, b.title AS booking_title, b.role_code
             FROM atithi_product_v1.standby_callout_batches scb
             JOIN atithi_product_v1.bookings b
               ON b.tenant_id = scb.tenant_id AND b.id = scb.booking_id
            WHERE scb.tenant_id = $1 AND scb.id = $2::uuid
            LIMIT 1`,
          [principal.tenantId, batchId]
        );
        const bRow = bRes.rows[0];
        if (!bRow) return { kind: 'NOT_FOUND' as const };

        if (principal.role === 'BUYER') {
          const uRes = await c.query<{ property_id: string | null; active: boolean }>(
            `SELECT property_id, active FROM atithi_product_v1.users WHERE tenant_id = $1 AND id = $2 LIMIT 1`,
            [principal.tenantId, principal.userId]
          );
          const u = uRes.rows[0];
          const buyerProp = u?.property_id ? String(u.property_id).toLowerCase() : null;
          const bookingProp = bRow.property_id ? String(bRow.property_id).toLowerCase() : null;
          if (!u?.active || (String(bRow.buyer_user_id).toLowerCase() !== principal.userId && (!buyerProp || buyerProp !== bookingProp))) {
            return { kind: 'FORBIDDEN' as const };
          }
        } else if (principal.role === 'AGENCY' && String(bRow.initiated_by_user_id).toLowerCase() !== principal.userId) {
          const accessRes = await c.query(
            `SELECT 1 FROM atithi_product_v1.standby_callout_offers sco
             JOIN atithi_product_v1.workers w ON w.tenant_id = sco.tenant_id AND w.id = sco.worker_id
             WHERE sco.tenant_id = $1 AND sco.batch_id = $2::uuid AND w.agency_id = $3::uuid
             LIMIT 1`,
            [principal.tenantId, batchId, principal.userId]
          );
          if (accessRes.rows.length === 0) return { kind: 'FORBIDDEN' as const };
        }

        const offersRes = await c.query(
          `SELECT sco.id, sco.worker_id, sco.standby_pool_id, sco.standby_claim_id,
                  sco.priority_rank, sco.channel_code, sco.offer_status_code,
                  sco.expires_at::text AS expires_at_text,
                  sco.created_at::text AS created_at_text,
                  asp.zone_code,
                  latest.event_code AS latest_event_code
             FROM atithi_product_v1.standby_callout_offers sco
             LEFT JOIN atithi_product_v1.agency_standby_pool asp
               ON asp.tenant_id = sco.tenant_id AND asp.id = sco.standby_pool_id
             LEFT JOIN LATERAL (
               SELECT sce.event_code
                 FROM atithi_product_v1.standby_callout_events sce
                WHERE sce.tenant_id = sco.tenant_id AND sce.offer_id = sco.id
                ORDER BY sce.created_at DESC, sce.id DESC
                LIMIT 1
             ) latest ON true
            WHERE sco.tenant_id = $1 AND sco.batch_id = $2::uuid
            ORDER BY sco.priority_rank ASC, sco.id ASC`,
          [principal.tenantId, batchId]
        );

        const eventsRes = await c.query(
          `SELECT id, offer_id, event_code, reason_code, created_at::text AS created_at_text
             FROM atithi_product_v1.standby_callout_events
            WHERE tenant_id = $1 AND batch_id = $2::uuid
            ORDER BY created_at DESC, id DESC
            LIMIT 100`,
          [principal.tenantId, batchId]
        );

        const terminalEv = eventsRes.rows.find((e) =>
          ['BATCH_FILLED', 'BATCH_CANCELLED', 'BATCH_TIMED_OUT'].includes(String(e.event_code))
        );
        const batchStatus = terminalEv
          ? String(terminalEv.event_code).replace('BATCH_', '')
          : nowMs > Date.parse(String(bRow.expires_at_text ?? ''))
            ? 'TIMED_OUT'
            : 'DISPATCHED';

        return {
          kind: 'OK' as const,
          item: {
            id: String(bRow.id).toLowerCase(),
            bookingId: String(bRow.booking_id).toLowerCase(),
            bookingTitle: String(bRow.booking_title ?? ''),
            roleCode: String(bRow.role_code ?? ''),
            originalAssignmentId: bRow.original_assignment_id ? String(bRow.original_assignment_id).toLowerCase() : null,
            triggerCode: String(bRow.trigger_code),
            status: batchStatus,
            requestedHeadcount: Number(bRow.requested_headcount),
            candidateCount: Number(bRow.candidate_count),
            expiresAt: String(bRow.expires_at_text),
            createdAt: String(bRow.created_at_text),
            workerFeePaise: 0,
            offers: offersRes.rows.map((o) => ({
              id: String(o.id).toLowerCase(),
              workerId: String(o.worker_id).toLowerCase(),
              workerAlias: maskEntityAlias('WRK', String(o.worker_id)),
              standbyPoolId: o.standby_pool_id ? String(o.standby_pool_id).toLowerCase() : null,
              standbyClaimId: o.standby_claim_id ? String(o.standby_claim_id).toLowerCase() : null,
              zoneCode: o.zone_code ? String(o.zone_code) : null,
              priorityRank: Number(o.priority_rank),
              channelCode: String(o.channel_code),
              derivedStatus: o.latest_event_code ? String(o.latest_event_code) : String(o.offer_status_code),
              expiresAt: String(o.expires_at_text),
              createdAt: String(o.created_at_text),
              canPromote: String(o.latest_event_code ?? '') === 'OFFER_ACCEPTED' && batchStatus === 'DISPATCHED',
            })),
            events: eventsRes.rows.map((e) => ({
              id: String(e.id).toLowerCase(),
              offerId: e.offer_id ? String(e.offer_id).toLowerCase() : null,
              eventCode: String(e.event_code),
              reasonCode: String(e.reason_code),
              createdAt: String(e.created_at_text),
            })),
          },
        };
      });

      if (outcome.kind === 'NOT_FOUND') {
        sendErr(res, 404, 'NOT_FOUND', 'Callout batch not found in tenant');
      } else if (outcome.kind === 'FORBIDDEN') {
        sendErr(res, 403, 'FORBIDDEN', 'Account is not authorized to view this callout batch');
      } else {
        sendOk(res, 200, { item: outcome.item, asOf: nowIso });
      }
    } catch (err) {
      const mapped = mapPgError(err);
      sendErr(res, mapped.status, mapped.code, mapped.error);
    }
    return true;
  }

  // ── 4. POST /api/v1/standby-callouts/batches/:id/cancel ───────────────────
  if (batchCancelMatch && method === 'POST') {
    if (principal.role !== 'AGENCY' && principal.role !== 'ADMIN') {
      sendErr(res, 403, 'FORBIDDEN', 'Only agencies or admins may cancel callout batches');
      return true;
    }
    const batchId = batchCancelMatch[1].toLowerCase();
    if (!STRICT_UUID_REGEX.test(batchId)) {
      sendErr(res, 400, 'INVALID_ID', 'Invalid batch UUID');
      return true;
    }
    const bodyRes = await readJsonBody(req);
    if (!bodyRes.ok) {
      sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
      return true;
    }
    const parsed = cancelBatchSchema.safeParse(bodyRes.value);
    if (!parsed.success) {
      sendErr(res, 400, 'VALIDATION_FAILED', 'Invalid cancel batch payload');
      return true;
    }
    const reasonCode =
      parsed.data.reasonCode ?? (principal.role === 'ADMIN' ? 'ADMIN_CANCELLED' : 'AGENCY_CANCELLED');

    const pool = await requireSafePool(res, ctx);
    if (!pool) return true;

    try {
      const outcome = await withTenantTx(pool, txCtx, async (c) => {
        await c.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [
          calloutBatchAdvisoryKey(principal.tenantId, batchId),
        ]);

        const bRes = await c.query(
          `SELECT id, booking_id, initiated_by_user_id
             FROM atithi_product_v1.standby_callout_batches
            WHERE tenant_id = $1 AND id = $2::uuid
            LIMIT 1`,
          [principal.tenantId, batchId]
        );
        const batch = bRes.rows[0];
        if (!batch) return { kind: 'NOT_FOUND' as const };
        if (principal.role === 'AGENCY' && String(batch.initiated_by_user_id).toLowerCase() !== principal.userId) {
          return { kind: 'FORBIDDEN' as const };
        }

        const termRes = await c.query(
          `SELECT event_code FROM atithi_product_v1.standby_callout_events
            WHERE tenant_id = $1 AND batch_id = $2::uuid
              AND event_code IN ('BATCH_FILLED', 'BATCH_CANCELLED', 'BATCH_TIMED_OUT')
            LIMIT 1`,
          [principal.tenantId, batchId]
        );
        if (termRes.rows.length > 0) {
          return { kind: 'ALREADY_TERMINAL' as const };
        }

        await c.query(
          `INSERT INTO atithi_product_v1.standby_callout_events (
             tenant_id, id, batch_id, offer_id, actor_user_id, event_code, reason_code
           )
           VALUES ($1, $2, $3, NULL, $4, 'BATCH_CANCELLED', $5)`,
          [principal.tenantId, crypto.randomUUID(), batchId, principal.userId, reasonCode]
        );

        // Supersede open undecided offers and record zero-penalty standby timeout/supersede signals
        const openOffers = await c.query<{ id: string; worker_id: string }>(
          `SELECT sco.id, sco.worker_id
             FROM atithi_product_v1.standby_callout_offers sco
            WHERE sco.tenant_id = $1 AND sco.batch_id = $2::uuid
              AND NOT EXISTS (
                SELECT 1 FROM atithi_product_v1.standby_callout_events sce
                 WHERE sce.tenant_id = sco.tenant_id AND sce.offer_id = sco.id
                   AND sce.event_code IN ('OFFER_ACCEPTED', 'OFFER_DECLINED', 'OFFER_EXPIRED', 'OFFER_SUPERSEDED', 'CLAIM_PROMOTED')
              )`,
          [principal.tenantId, batchId]
        );

        for (const off of openOffers.rows) {
          await c.query(
            `INSERT INTO atithi_product_v1.standby_callout_events (
               tenant_id, id, batch_id, offer_id, actor_user_id, event_code, reason_code
             )
             VALUES ($1, $2, $3, $4, $5, 'OFFER_SUPERSEDED', $6)`,
            [principal.tenantId, crypto.randomUUID(), batchId, off.id, principal.userId, reasonCode]
          );
          await c.query(
            `INSERT INTO atithi_product_v1.reliability_signal_events (
               tenant_id, id, worker_id, booking_id, callout_batch_id, callout_offer_id,
               actor_user_id, signal_code, source_code, evidence_sha256_digest, weight_bps
             )
             VALUES ($1, $2, $3, $4, $5, $6, $7, 'STANDBY_TIMEOUT', 'STANDBY_CALLOUT', $8, 0)`,
            [
              principal.tenantId,
              crypto.randomUUID(),
              off.worker_id,
              batch.booking_id,
              batchId,
              off.id,
              principal.userId,
              sha256Hex(`cancel:${batchId}:${off.id}:${nowIso}`),
            ]
          );
        }

        return {
          kind: 'CANCELLED' as const,
          supersededOffersCount: openOffers.rows.length,
        };
      });

      if (outcome.kind === 'NOT_FOUND') {
        sendErr(res, 404, 'NOT_FOUND', 'Callout batch not found in tenant');
      } else if (outcome.kind === 'FORBIDDEN') {
        sendErr(res, 403, 'FORBIDDEN', 'Only the initiating agency or an admin may cancel this batch');
      } else if (outcome.kind === 'ALREADY_TERMINAL') {
        sendErr(res, 409, 'BATCH_ALREADY_TERMINAL', 'Callout batch has already reached a terminal state');
      } else {
        sendOk(res, 200, {
          batchId,
          status: 'CANCELLED',
          supersededOffersCount: outcome.supersededOffersCount,
        });
      }
    } catch (err) {
      const mapped = mapPgError(err);
      sendErr(res, mapped.status, mapped.code, mapped.error);
    }
    return true;
  }

  // ── 5. GET /api/v1/standby-callouts/offers/mine ───────────────────────────
  if (isOffersMine && method === 'GET') {
    if (principal.role !== 'WORKER') {
      sendErr(res, 403, 'FORBIDDEN', 'Only signed-in workers may access their standby offers');
      return true;
    }

    const keyset = parseKeysetParams(parsedUrl.searchParams, OFFER_SORT_ALLOWLIST, 'createdAt');
    if (!keyset.ok) {
      sendErr(res, 400, keyset.code, keyset.error);
      return true;
    }

    const pool = await requireSafePool(res, ctx);
    if (!pool) return true;

    try {
      const outcome = await withTenantTx(pool, txCtx, async (c) => {
        const params: unknown[] = [principal.tenantId, principal.userId];
        const ks = buildKeysetClause(keyset.params, 'sco.id', params.length + 1);
        params.push(...ks.values, keyset.params.limit + 1);

        const q = await c.query(
          `SELECT sco.id, sco.batch_id, sco.booking_id, sco.priority_rank,
                  sco.channel_code, sco.offer_status_code,
                  sco.expires_at::text AS expires_at_text,
                  sco.created_at::text AS created_at_text,
                  b.title AS booking_title, b.role_code,
                  b.starts_at::text AS starts_at_text, b.ends_at::text AS ends_at_text,
                  asp.zone_code,
                  latest.event_code AS latest_event_code,
                  batch_term.event_code AS batch_terminal_event
             FROM atithi_product_v1.standby_callout_offers sco
             JOIN atithi_product_v1.workers w
               ON w.tenant_id = sco.tenant_id AND w.id = sco.worker_id
             JOIN atithi_product_v1.bookings b
               ON b.tenant_id = sco.tenant_id AND b.id = sco.booking_id
             LEFT JOIN atithi_product_v1.agency_standby_pool asp
               ON asp.tenant_id = sco.tenant_id AND asp.id = sco.standby_pool_id
             LEFT JOIN LATERAL (
               SELECT sce.event_code
                 FROM atithi_product_v1.standby_callout_events sce
                WHERE sce.tenant_id = sco.tenant_id AND sce.offer_id = sco.id
                ORDER BY sce.created_at DESC, sce.id DESC
                LIMIT 1
             ) latest ON true
             LEFT JOIN LATERAL (
               SELECT sce.event_code
                 FROM atithi_product_v1.standby_callout_events sce
                WHERE sce.tenant_id = sco.tenant_id AND sce.batch_id = sco.batch_id
                  AND sce.event_code IN ('BATCH_FILLED', 'BATCH_CANCELLED', 'BATCH_TIMED_OUT')
                ORDER BY sce.created_at DESC, sce.id DESC
                LIMIT 1
             ) batch_term ON true
            WHERE sco.tenant_id = $1
              AND w.user_id = $2::uuid
              AND ${ks.predicateSql}
            ${ks.orderBySql}
            LIMIT $${params.length}`,
          params
        );

        const hasMore = q.rows.length > keyset.params.limit;
        const page = hasMore ? q.rows.slice(0, keyset.params.limit) : q.rows;
        const last = page[page.length - 1] as Record<string, unknown> | undefined;
        const nextCursor =
          hasMore && last
            ? encodeKeysetCursor('createdAt', String(last.created_at_text ?? ''), String(last.id))
            : null;

        return {
          items: page.map((r) => {
            const latestEv = r.latest_event_code ? String(r.latest_event_code) : null;
            const batchTerm = r.batch_terminal_event ? String(r.batch_terminal_event) : null;
            const expired = nowMs > Date.parse(String(r.expires_at_text ?? ''));
            const canRespond =
              !batchTerm &&
              !expired &&
              (!latestEv || latestEv === 'OFFER_SENT' || latestEv === 'OFFER_DELIVERED');
            return {
              id: String(r.id).toLowerCase(),
              batchId: String(r.batch_id).toLowerCase(),
              bookingId: String(r.booking_id).toLowerCase(),
              bookingTitle: String(r.booking_title ?? ''),
              roleCode: String(r.role_code ?? ''),
              startsAt: String(r.starts_at_text ?? ''),
              endsAt: String(r.ends_at_text ?? ''),
              zoneCode: r.zone_code ? String(r.zone_code) : null,
              priorityRank: Number(r.priority_rank),
              channelCode: String(r.channel_code),
              derivedStatus: latestEv ?? String(r.offer_status_code),
              canRespond,
              expiresAt: String(r.expires_at_text),
              createdAt: String(r.created_at_text),
              workerFeePaise: 0,
            };
          }),
          nextCursor,
        };
      });

      sendOk(res, 200, { items: outcome.items, nextCursor: outcome.nextCursor, asOf: nowIso });
    } catch (err) {
      const mapped = mapPgError(err);
      sendErr(res, mapped.status, mapped.code, mapped.error);
    }
    return true;
  }

  // ── 6. POST /api/v1/standby-callouts/offers/:id/respond & /promote ───────
  if (offerActionMatch && method === 'POST') {
    const offerId = offerActionMatch[1].toLowerCase();
    const action = offerActionMatch[2];
    if (!STRICT_UUID_REGEX.test(offerId)) {
      sendErr(res, 400, 'INVALID_ID', 'Invalid offer UUID');
      return true;
    }

    const bodyRes = await readJsonBody(req);
    if (!bodyRes.ok) {
      sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
      return true;
    }

    // 6a. WORKER respond (ACCEPT | DECLINE with zero reliability penalty on DECLINE)
    if (action === 'respond') {
      if (principal.role !== 'WORKER') {
        sendErr(res, 403, 'FORBIDDEN', 'Only the invited worker may accept or decline a standby callout offer');
        return true;
      }
      const parsed = respondOfferSchema.safeParse(bodyRes.value);
      if (!parsed.success) {
        sendErr(res, 400, 'VALIDATION_FAILED', 'decision must be ACCEPT or DECLINE');
        return true;
      }

      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      try {
        const outcome = await withTenantTx(pool, txCtx, async (c) => {
          const offRes = await c.query(
            `SELECT sco.id, sco.batch_id, sco.booking_id, sco.worker_id,
                    sco.expires_at::text AS expires_at_text,
                    scb.initiated_by_user_id,
                    w.user_id AS worker_user_id
               FROM atithi_product_v1.standby_callout_offers sco
               JOIN atithi_product_v1.standby_callout_batches scb
                 ON scb.tenant_id = sco.tenant_id AND scb.id = sco.batch_id
               JOIN atithi_product_v1.workers w
                 ON w.tenant_id = sco.tenant_id AND w.id = sco.worker_id
              WHERE sco.tenant_id = $1 AND sco.id = $2::uuid
              LIMIT 1`,
            [principal.tenantId, offerId]
          );
          const off = offRes.rows[0];
          if (!off) return { kind: 'NOT_FOUND' as const };
          if (!off.worker_user_id || String(off.worker_user_id).toLowerCase() !== principal.userId) {
            return { kind: 'FORBIDDEN' as const };
          }
          if (String(off.initiated_by_user_id).toLowerCase() === principal.userId) {
            return { kind: 'MAKER_CHECKER_REQUIRED' as const };
          }

          await c.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [
            calloutBatchAdvisoryKey(principal.tenantId, String(off.batch_id).toLowerCase()),
          ]);

          const termBatch = await c.query(
            `SELECT 1 FROM atithi_product_v1.standby_callout_events
              WHERE tenant_id = $1 AND batch_id = $2::uuid
                AND event_code IN ('BATCH_FILLED', 'BATCH_CANCELLED', 'BATCH_TIMED_OUT')
              LIMIT 1`,
            [principal.tenantId, off.batch_id]
          );
          if (termBatch.rows.length > 0) {
            return { kind: 'BATCH_ALREADY_TERMINAL' as const };
          }

          const existingDecision = await c.query(
            `SELECT 1 FROM atithi_product_v1.standby_callout_events
              WHERE tenant_id = $1 AND offer_id = $2::uuid
                AND event_code IN ('OFFER_ACCEPTED', 'OFFER_DECLINED', 'OFFER_EXPIRED', 'OFFER_SUPERSEDED')
              LIMIT 1`,
            [principal.tenantId, offerId]
          );
          if (existingDecision.rows.length > 0) {
            return { kind: 'OFFER_ALREADY_DECIDED' as const };
          }

          if (nowMs > Date.parse(String(off.expires_at_text ?? ''))) {
            return { kind: 'OFFER_EXPIRED' as const };
          }

          const eventCode = parsed.data.decision === 'ACCEPT' ? 'OFFER_ACCEPTED' : 'OFFER_DECLINED';
          const reasonCode = parsed.data.decision === 'ACCEPT' ? 'WORKER_ACCEPTED' : 'WORKER_DECLINED';
          const signalCode = parsed.data.decision === 'ACCEPT' ? 'STANDBY_ACCEPTED' : 'STANDBY_DECLINED';
          const weightBps = parsed.data.decision === 'ACCEPT' ? 150 : 0;

          await c.query(
            `INSERT INTO atithi_product_v1.standby_callout_events (
               tenant_id, id, batch_id, offer_id, actor_user_id, event_code, reason_code
             )
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [principal.tenantId, crypto.randomUUID(), off.batch_id, offerId, principal.userId, eventCode, reasonCode]
          );

          await c.query(
            `INSERT INTO atithi_product_v1.reliability_signal_events (
               tenant_id, id, worker_id, booking_id, callout_batch_id, callout_offer_id,
               actor_user_id, signal_code, source_code, evidence_sha256_digest, weight_bps
             )
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'STANDBY_CALLOUT', $9, $10)`,
            [
              principal.tenantId,
              crypto.randomUUID(),
              off.worker_id,
              off.booking_id,
              off.batch_id,
              offerId,
              principal.userId,
              signalCode,
              sha256Hex(`respond:${offerId}:${eventCode}:${nowIso}`),
              weightBps,
            ]
          );

          return {
            kind: 'OK' as const,
            offerId,
            batchId: String(off.batch_id).toLowerCase(),
            eventCode,
            weightBps,
          };
        });

        if (outcome.kind === 'NOT_FOUND') {
          sendErr(res, 404, 'NOT_FOUND', 'Standby offer not found in tenant');
        } else if (outcome.kind === 'FORBIDDEN') {
          sendErr(res, 403, 'FORBIDDEN', 'Only the targeted worker may respond to this standby offer');
        } else if (outcome.kind === 'MAKER_CHECKER_REQUIRED') {
          sendErr(res, 403, 'MAKER_CHECKER_REQUIRED', 'Batch initiator cannot respond to their own callout offer');
        } else if (outcome.kind === 'BATCH_ALREADY_TERMINAL') {
          sendErr(res, 409, 'BATCH_ALREADY_TERMINAL', 'Callout batch is already closed');
        } else if (outcome.kind === 'OFFER_ALREADY_DECIDED') {
          sendErr(res, 409, 'OFFER_ALREADY_DECIDED', 'Standby offer has already been responded to');
        } else if (outcome.kind === 'OFFER_EXPIRED') {
          sendErr(res, 409, 'OFFER_EXPIRED', 'Standby offer response window has expired');
        } else {
          sendOk(res, 200, {
            offerId: outcome.offerId,
            batchId: outcome.batchId,
            status: outcome.eventCode,
            weightBps: outcome.weightBps,
            workerFeePaise: 0,
          });
        }
      } catch (err) {
        const mapped = mapPgError(err);
        sendErr(res, mapped.status, mapped.code, mapped.error);
      }
      return true;
    }

    // 6b. AGENCY / ADMIN promote accepted offer atomically via lockSwapResourcesInOrder
    if (principal.role !== 'AGENCY' && principal.role !== 'ADMIN') {
      sendErr(res, 403, 'FORBIDDEN', 'Only agencies or admins may promote accepted standby offers');
      return true;
    }
    const parsed = promoteOfferSchema.safeParse(bodyRes.value);
    if (!parsed.success) {
      sendErr(res, 400, 'VALIDATION_FAILED', 'Invalid offer promote payload');
      return true;
    }
    let cleanReason = 'Standby replacement promoted from accepted callout offer';
    if (parsed.data.reason) {
      try {
        cleanReason = assertSafeAuditReason(parsed.data.reason);
      } catch (err) {
        if (err instanceof ProductApiError) {
          sendErr(res, err.status, err.code, err.message);
          return true;
        }
        sendErr(res, 400, 'INVALID_REASON', 'Invalid audit reason');
        return true;
      }
    }

    const pool = await requireSafePool(res, ctx);
    if (!pool) return true;

    try {
      const outcome = await withTenantTx(pool, txCtx, async (c) => {
        const hintRes = await c.query<{
          offer_id: string;
          batch_id: string;
          booking_id: string;
          standby_pool_id: string | null;
          worker_id: string;
          standby_claim_id: string | null;
          batch_orig_asg_id: string | null;
          initiated_by_user_id: string;
          requested_headcount: number;
        }>(
          `SELECT sco.id AS offer_id, sco.batch_id, sco.booking_id, sco.standby_pool_id,
                  sco.worker_id, sco.standby_claim_id,
                  scb.original_assignment_id AS batch_orig_asg_id,
                  scb.initiated_by_user_id, scb.requested_headcount
             FROM atithi_product_v1.standby_callout_offers sco
             JOIN atithi_product_v1.standby_callout_batches scb
               ON scb.tenant_id = sco.tenant_id AND scb.id = sco.batch_id
            WHERE sco.tenant_id = $1 AND sco.id = $2::uuid
            LIMIT 1`,
          [principal.tenantId, offerId]
        );
        const hint = hintRes.rows[0];
        if (!hint) return { kind: 'NOT_FOUND' as const };

        const batchId = String(hint.batch_id).toLowerCase();
        const bookingId = String(hint.booking_id).toLowerCase();
        const repWorkerId = String(hint.worker_id).toLowerCase();
        const targetOrigAsgId =
          (parsed.data.originalAssignmentId ?? hint.batch_orig_asg_id)?.toLowerCase() || null;

        if (!targetOrigAsgId) {
          return { kind: 'ORIGINAL_ASSIGNMENT_REQUIRED' as const };
        }

        await c.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [
          calloutBatchAdvisoryKey(principal.tenantId, batchId),
        ]);

        const origWorkerHint = await c.query<{ worker_id: string }>(
          `SELECT worker_id FROM atithi_product_v1.assignments WHERE tenant_id = $1 AND id = $2::uuid LIMIT 1`,
          [principal.tenantId, targetOrigAsgId]
        );
        const hintWorkerIds = [
          repWorkerId,
          ...(origWorkerHint.rows[0]?.worker_id ? [String(origWorkerHint.rows[0].worker_id).toLowerCase()] : []),
        ];

        const locked = await lockSwapResourcesInOrder(c, {
          tenantId: principal.tenantId,
          bookingId,
          hintWorkerIds,
          hintPoolId: hint.standby_pool_id ? String(hint.standby_pool_id).toLowerCase() : null,
          hintClaimId: hint.standby_claim_id ? String(hint.standby_claim_id).toLowerCase() : null,
          originalAssignmentId: targetOrigAsgId,
          includeQrGrants: false,
        });

        if (!locked.booking) return { kind: 'BOOKING_NOT_FOUND' as const };
        if (locked.booking.status === 'CLOSED' || locked.booking.status === 'CANCELLED') {
          return { kind: 'BOOKING_TERMINAL' as const };
        }

        const originalAsg = locked.bookingAssignments.find(
          (a) => String(a.id).toLowerCase() === targetOrigAsgId
        );
        if (!originalAsg) return { kind: 'ORIGINAL_ASSIGNMENT_NOT_FOUND' as const };

        const repWorker = locked.workersById.get(repWorkerId) ?? null;
        const origWorker = locked.workersById.get(String(originalAsg.worker_id).toLowerCase()) ?? null;
        if (principal.role === 'AGENCY') {
          if (!repWorker || repWorker.agency_id !== principal.userId || !origWorker || origWorker.agency_id !== principal.userId) {
            return { kind: 'FORBIDDEN' as const };
          }
        }

        if (
          parsed.data.expectedBookingVersion !== undefined &&
          Number(locked.booking.row_version) !== parsed.data.expectedBookingVersion
        ) {
          return { kind: 'VERSION_CONFLICT' as const };
        }
        if (
          parsed.data.expectedAssignmentVersion !== undefined &&
          Number(originalAsg.row_version) !== parsed.data.expectedAssignmentVersion
        ) {
          return { kind: 'VERSION_CONFLICT' as const };
        }

        // Verify worker accepted offer and neither offer nor batch is terminated
        const evRes = await c.query<{
          accepted_at: string | null;
          has_terminal_offer: boolean;
          has_terminal_batch: boolean;
          promoted_in_batch: number;
        }>(
          `SELECT
             MAX(created_at::text) FILTER (WHERE offer_id = $2::uuid AND event_code = 'OFFER_ACCEPTED') AS accepted_at,
             BOOL_OR(offer_id = $2::uuid AND event_code IN ('CLAIM_PROMOTED', 'OFFER_DECLINED', 'OFFER_EXPIRED', 'OFFER_SUPERSEDED')) AS has_terminal_offer,
             BOOL_OR(event_code IN ('BATCH_FILLED', 'BATCH_CANCELLED', 'BATCH_TIMED_OUT')) AS has_terminal_batch,
             COUNT(*) FILTER (WHERE event_code = 'CLAIM_PROMOTED')::int AS promoted_in_batch
           FROM atithi_product_v1.standby_callout_events
          WHERE tenant_id = $1 AND batch_id = $3::uuid`,
          [principal.tenantId, offerId, batchId]
        );
        const ev = evRes.rows[0];
        if (!ev?.accepted_at) return { kind: 'WORKER_ACCEPT_REQUIRED' as const };
        if (ev.has_terminal_offer) return { kind: 'OFFER_ALREADY_TERMINAL' as const };
        if (ev.has_terminal_batch) return { kind: 'BATCH_ALREADY_TERMINAL' as const };

        // A promotion consumes capacity ONLY after a real, distinct consented swap
        // can be persisted. All validation precedes claim creation to avoid orphan claims.
        if (originalAsg.has_attendance || !['OFFERED', 'ACCEPTED'].includes(originalAsg.status) ||
            !repWorker?.active || !repWorker.verified || !repWorker.user_id || !repWorker.agency_id ||
            repWorker.user_id === principal.userId || repWorkerId === String(originalAsg.worker_id).toLowerCase() ||
            repWorker.user_id === origWorker?.user_id) {
          return { kind: 'REPLACEMENT_NOT_ELIGIBLE' as const };
        }
        if (locked.bookingAssignments.some(a => ['OFFERED', 'ACCEPTED'].includes(a.status) &&
            (String(a.worker_id).toLowerCase() === repWorkerId ||
             locked.workersById.get(String(a.worker_id).toLowerCase())?.user_id === repWorker.user_id))) {
          return { kind: 'REPLACEMENT_NOT_ELIGIBLE' as const };
        }
        let activeClaimId = hint.standby_claim_id ? String(hint.standby_claim_id).toLowerCase() : null;
        if (!activeClaimId && hint.standby_pool_id) {
          const existingClaim = locked.claimRows.find(
            cl => cl.standby_pool_id === String(hint.standby_pool_id).toLowerCase() && cl.status === 'CLAIMED'
          );
          activeClaimId = existingClaim?.id ?? null;
        }
        if (activeClaimId && !locked.claimRows.some(cl => cl.id === activeClaimId &&
            cl.status === 'CLAIMED' && cl.booking_id === bookingId)) {
          return { kind: 'CLAIM_UNAVAILABLE' as const };
        }
        if (locked.swapRows.some(s => ['REQUESTED', 'OFFERED', 'CONSENTED'].includes(String(s.status)) &&
            (String(s.original_assignment_id).toLowerCase() === targetOrigAsgId ||
             String(s.replacement_worker_id).toLowerCase() === repWorkerId ||
             (activeClaimId !== null && String(s.standby_claim_id).toLowerCase() === activeClaimId)))) {
          return { kind: 'SWAP_ALREADY_ACTIVE' as const };
        }
        if (!activeClaimId && hint.standby_pool_id) {
          activeClaimId = crypto.randomUUID();
          await c.query(
            `INSERT INTO atithi_product_v1.standby_claims
               (id, tenant_id, standby_pool_id, booking_id, claimed_by_user_id, status, row_version)
             VALUES ($1, $2, $3, $4, $5, 'CLAIMED', 1)`,
            [activeClaimId, principal.tenantId, hint.standby_pool_id, bookingId, principal.userId]
          );
        }

        const swapRequestId = crypto.randomUUID();
        await c.query(
          `INSERT INTO atithi_product_v1.worker_swap_requests (
             tenant_id, id, booking_id, original_assignment_id, standby_claim_id,
             replacement_worker_id, requested_by_user_id, decided_by_user_id,
             consented_at, reason, status, expected_booking_version,
             expected_assignment_version, row_version, expires_at
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::timestamptz, $10, 'CONSENTED', $11, $12, 1, $13::timestamptz)`,
          [
            principal.tenantId, swapRequestId, bookingId, targetOrigAsgId, activeClaimId,
            repWorkerId, principal.userId, repWorker.user_id, ev.accepted_at, cleanReason,
            Number(locked.booking.row_version), Number(originalAsg.row_version),
            new Date(nowMs + 2 * 60 * 60_000).toISOString(),
          ]
        );

        await c.query(
          `INSERT INTO atithi_product_v1.standby_callout_events (
             tenant_id, id, batch_id, offer_id, actor_user_id, event_code, reason_code
           )
           VALUES ($1, $2, $3, $4, $5, 'CLAIM_PROMOTED', 'WORKER_ACCEPTED')`,
          [principal.tenantId, crypto.randomUUID(), batchId, offerId, principal.userId]
        );

        await c.query(
          `INSERT INTO atithi_product_v1.reliability_signal_events (
             tenant_id, id, worker_id, booking_id, assignment_id, callout_batch_id, callout_offer_id,
             actor_user_id, signal_code, source_code, evidence_sha256_digest, weight_bps
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'STANDBY_FULFILLED', 'STANDBY_CALLOUT', $9, 250)`,
          [
            principal.tenantId,
            crypto.randomUUID(),
            repWorkerId,
            bookingId,
            // Promotion creates a consented swap, not the replacement assignment.
            // 033b_ requires (tenant, assignment, worker) to match: never link
            // the replacement worker's signal to the original worker's assignment.
            null,
            batchId,
            offerId,
            principal.userId,
            sha256Hex(`promote:${offerId}:${targetOrigAsgId}:${nowIso}`),
          ]
        );

        const nextPromotedCount = Number(ev.promoted_in_batch ?? 0) + 1;
        let batchFilledNow = false;
        if (nextPromotedCount >= Number(hint.requested_headcount)) {
          await c.query(
            `INSERT INTO atithi_product_v1.standby_callout_events (
               tenant_id, id, batch_id, offer_id, actor_user_id, event_code, reason_code
             )
             VALUES ($1, $2, $3, NULL, $4, 'BATCH_FILLED', 'QUORUM_MET')`,
            [principal.tenantId, crypto.randomUUID(), batchId, principal.userId]
          );
          batchFilledNow = true;
        }

        return {
          kind: 'PROMOTED' as const,
          offerId,
          batchId,
          claimId: activeClaimId,
          swapRequestId,
          batchFilledNow,
        };
      });

      if (outcome.kind === 'NOT_FOUND') {
        sendErr(res, 404, 'NOT_FOUND', 'Standby offer not found in tenant');
      } else if (outcome.kind === 'ORIGINAL_ASSIGNMENT_REQUIRED') {
        sendErr(res, 400, 'ORIGINAL_ASSIGNMENT_REQUIRED', 'originalAssignmentId is required to promote standby offer');
      } else if (outcome.kind === 'BOOKING_NOT_FOUND' || outcome.kind === 'ORIGINAL_ASSIGNMENT_NOT_FOUND') {
        sendErr(res, 404, 'NOT_FOUND', 'Referenced booking or assignment not found in tenant');
      } else if (outcome.kind === 'BOOKING_TERMINAL') {
        sendErr(res, 409, 'BOOKING_TERMINAL', 'Booking is closed or cancelled');
      } else if (outcome.kind === 'FORBIDDEN') {
        sendErr(res, 403, 'FORBIDDEN', 'Agency does not own both original and replacement workers');
      } else if (outcome.kind === 'VERSION_CONFLICT') {
        sendErr(res, 409, 'VERSION_CONFLICT', 'Booking or assignment row version changed; refresh and retry');
      } else if (outcome.kind === 'REPLACEMENT_NOT_ELIGIBLE') {
        sendErr(res, 409, 'REPLACEMENT_NOT_ELIGIBLE', 'Assignment or replacement worker is not eligible');
      } else if (outcome.kind === 'CLAIM_UNAVAILABLE') {
        sendErr(res, 409, 'CLAIM_UNAVAILABLE', 'Standby claim belongs to another booking or is no longer active');
      } else if (outcome.kind === 'SWAP_ALREADY_ACTIVE') {
        sendErr(res, 409, 'SWAP_ALREADY_ACTIVE', 'A conflicting swap already exists; no capacity was consumed');
      } else if (outcome.kind === 'WORKER_ACCEPT_REQUIRED') {
        sendErr(res, 409, 'WORKER_ACCEPT_REQUIRED', 'Worker must accept offer before promotion');
      } else if (outcome.kind === 'OFFER_ALREADY_TERMINAL') {
        sendErr(res, 409, 'OFFER_ALREADY_DECIDED', 'Standby offer has already been promoted or closed');
      } else if (outcome.kind === 'BATCH_ALREADY_TERMINAL') {
        sendErr(res, 409, 'BATCH_ALREADY_TERMINAL', 'Callout batch has already reached terminal state');
      } else {
        sendOk(res, 200, {
          offerId: outcome.offerId,
          batchId: outcome.batchId,
          standbyClaimId: outcome.claimId,
          swapRequestId: outcome.swapRequestId,
          batchStatus: outcome.batchFilledNow ? 'FILLED' : 'DISPATCHED',
          workerFeePaise: 0,
        });
      }
    } catch (err) {
      const mapped = mapPgError(err);
      sendErr(res, mapped.status, mapped.code, mapped.error);
    }
    return true;
  }

  // ── 7. GET /api/v1/standby-callouts/zones ─────────────────────────────────
  if (isZones && method === 'GET') {
    if (principal.role === 'WORKER') {
      sendErr(res, 403, 'FORBIDDEN', 'Standby zone readiness is restricted to ADMIN, BUYER, and AGENCY');
      return true;
    }

    const keyset = parseKeysetParams(parsedUrl.searchParams, ZONE_SORT_ALLOWLIST, 'createdAt');
    if (!keyset.ok) {
      sendErr(res, 400, keyset.code, keyset.error);
      return true;
    }

    const pool = await requireSafePool(res, ctx);
    if (!pool) return true;

    try {
      const outcome = await withTenantTx(pool, txCtx, async (c) => {
        const params: unknown[] = [principal.tenantId];
        let scopeSql = 'vgc.active = true';
        if (principal.role === 'BUYER') {
          const uRes = await c.query<{ property_id: string | null; active: boolean }>(
            `SELECT property_id, active FROM atithi_product_v1.users WHERE tenant_id = $1 AND id = $2 LIMIT 1`,
            [principal.tenantId, principal.userId]
          );
          const u = uRes.rows[0];
          if (!u || !u.active) return { kind: 'FORBIDDEN' as const };
          params.push(principal.userId, u.property_id ? String(u.property_id).toLowerCase() : null);
          scopeSql += ` AND (vgc.buyer_user_id = $${params.length - 1} OR ($${params.length}::uuid IS NOT NULL AND vgc.property_id = $${params.length}::uuid))`;
        }
        const agencyPoolFilter =
          principal.role === 'AGENCY'
            ? (() => {
                params.push(principal.userId);
                return `AND asp.owner_agency_id = $${params.length}`;
              })()
            : '';

        const ks = buildKeysetClause(keyset.params, 'vgc.id', params.length + 1);
        params.push(...ks.values, keyset.params.limit + 1);

        const q = await c.query(
          `SELECT vgc.id, vgc.zone_code, vgc.venue_label, vgc.radius_meters,
                  vgc.created_at::text AS created_at_text,
                  COUNT(asp.id) FILTER (WHERE asp.availability_status = 'READY' ${agencyPoolFilter})::int AS ready_count,
                  COUNT(asp.id) FILTER (WHERE asp.availability_status = 'ASSIGNED' ${agencyPoolFilter})::int AS assigned_count
             FROM atithi_product_v1.venue_geofence_configs vgc
             LEFT JOIN atithi_product_v1.agency_standby_pool asp
               ON asp.tenant_id = vgc.tenant_id AND asp.zone_code = vgc.zone_code
            WHERE vgc.tenant_id = $1
              AND ${scopeSql}
              AND ${ks.predicateSql}
            GROUP BY vgc.id, vgc.zone_code, vgc.venue_label, vgc.radius_meters, vgc.created_at
            ${ks.orderBySql}
            LIMIT $${params.length}`,
          params
        );

        const hasMore = q.rows.length > keyset.params.limit;
        const page = hasMore ? q.rows.slice(0, keyset.params.limit) : q.rows;
        const last = page[page.length - 1] as Record<string, unknown> | undefined;
        const nextCursor =
          hasMore && last
            ? encodeKeysetCursor('createdAt', String(last.created_at_text ?? ''), String(last.id))
            : null;

        return {
          kind: 'OK' as const,
          items: page.map((r) => {
            const ready = Number(r.ready_count ?? 0);
            const assigned = Number(r.assigned_count ?? 0);
            const readyBucket =
              ready === 0
                ? { band: 'NONE' as const, suppressed: false }
                : applyKAnonymityBucket(ready, K_ANONYMITY_MIN_K);
            return {
              id: String(r.id).toLowerCase(),
              zoneCode: String(r.zone_code),
              venueLabel: String(r.venue_label),
              radiusMeters: Number(r.radius_meters),
              readyBand: readyBucket.band,
              suppressed: readyBucket.suppressed,
              readyCount: ready >= K_ANONYMITY_MIN_K || ready === 0 ? ready : null,
              assignedCount: assigned >= K_ANONYMITY_MIN_K || assigned === 0 ? assigned : null,
              createdAt: String(r.created_at_text),
            };
          }),
          nextCursor,
        };
      });

      if (outcome.kind === 'FORBIDDEN') {
        sendErr(res, 403, 'FORBIDDEN', 'Account is inactive or not authorized');
        return true;
      }
      sendOk(res, 200, {
        items: outcome.items,
        nextCursor: outcome.nextCursor,
        kAnonymityMinK: K_ANONYMITY_MIN_K,
        asOf: nowIso,
      });
    } catch (err) {
      const mapped = mapPgError(err);
      sendErr(res, mapped.status, mapped.code, mapped.error);
    }
    return true;
  }

  return false;
}
