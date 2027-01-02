/**
 * AtithiOps V14.98 — Wave V4-08E.3 (1/2): Standby Pool, Atomic Replacements & Hardened Quote-Submit API
 *
 * Mounted under:
 *   - GET  /api/v1/swap-requests
 *   - POST /api/v1/swap-requests
 *   - GET  /api/v1/swap-requests/:id
 *   - POST /api/v1/swap-requests/:id/consent
 *   - POST /api/v1/swap-requests/:id/apply
 *   - POST /api/v1/swap-requests/:id/cancel
 *   - POST /api/v1/quotes
 *   - POST /api/v1/bookings/:id/quotes
 *
 * Security & Concurrency Guarantees:
 *   - Cookie session (`__Host-ao_session` + strict Origin + session-bound CSRF) OR Bearer token compat via `authenticateProductRequest`.
 *   - 60s TTL restricted DB role guard (`!rolsuper && !rolbypassrls` -> 503 DB_ROLE_UNSAFE).
 *   - Forced-RLS tenant-scoped transactions (`withTenantTx`).
 *   - Strict monotonic 9-step lock order on every swap mutation to prevent AB-BA deadlocks.
 *   - Zero `FOR UPDATE` on SELECT/INSERT-only tables (`users`, `attendance_events`, `idempotency_keys`, `audit_events`).
 *   - Two-party swap consent flow: AGENCY/ADMIN proposes -> incoming WORKER explicitly consents -> AGENCY/ADMIN applies atomically.
 *   - Replacement assignment preserves original seat_no, sets `replaces_id`, enforces Rs. 0 worker fee (`workerFeePaise: 0`),
 *     expires unconsumed `qr_grants`, and maps PG16 GiST exclusion `23P01` to `409 SCHEDULE_OVERLAP`.
 *   - Hardened `POST /api/v1/quotes` & `POST /api/v1/bookings/:id/quotes`: mandatory `Idempotency-Key` (409 on payload mismatch),
 *     server-derived `agencyUserId` for AGENCY (403 on spoof), capacity guard (`409 BOOKING_OVERSUBSCRIBED`),
 *     and duplicate active quote guard (`409 DUPLICATE_ACTIVE_QUOTE`).
 */

import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import * as z from 'zod/mini';
import { STRICT_UUID_REGEX, withTenantTx, type QueryablePool } from './db';
import { exactNonNegativeLegacyPaise } from './legacyMoney';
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
import { containsObviousRawPii } from './waveBApi';
import { setMethodAllowHeader } from './v4MethodAllowHeader';

const DEFAULT_SWAP_LIMIT = 50;
const MAX_BODY_BYTES = 16 * 1024;
const DB_ROLE_CACHE_TTL_MS = 60_000;
const DEFAULT_CONSENT_TTL_MINUTES = 120;
const MIN_CONSENT_TTL_MINUTES = 5;
const MAX_CONSENT_TTL_MINUTES = 72 * 60;

const CONTROL_CHARS_REGEX = /[\u0000-\u001F\u007F]/;
const EXACT_GPS_PAIR_REGEX = /-?\d{1,3}\.\d{3,}\s*,\s*-?\d{1,3}\.\d{3,}/;
const ISO_TIMESTAMP_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

export const SWAP_LOCK_ORDER = [
  'bookings',
  'shift_quotes',
  'assignments',
  'worker_identity_advisory_locks',
  'workers',
  'agency_standby_pool',
  'standby_claims',
  'worker_swap_requests',
  'qr_grants',
] as const;

export type SwapRequestStatus =
  | 'REQUESTED'
  | 'OFFERED'
  | 'CONSENTED'
  | 'APPLIED'
  | 'REJECTED'
  | 'CANCELLED'
  | 'EXPIRED';

export const ALLOWED_SWAP_TRANSITIONS: Readonly<Record<SwapRequestStatus, ReadonlySet<SwapRequestStatus>>> = {
  REQUESTED: new Set<SwapRequestStatus>(['OFFERED', 'CONSENTED', 'REJECTED', 'CANCELLED', 'EXPIRED']),
  OFFERED: new Set<SwapRequestStatus>(['CONSENTED', 'REJECTED', 'CANCELLED', 'EXPIRED']),
  CONSENTED: new Set<SwapRequestStatus>(['APPLIED', 'CANCELLED', 'EXPIRED']),
  APPLIED: new Set<SwapRequestStatus>(),
  REJECTED: new Set<SwapRequestStatus>(),
  CANCELLED: new Set<SwapRequestStatus>(),
  EXPIRED: new Set<SwapRequestStatus>(),
};

const SWAP_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'wsr.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
};

export interface StandbyReplacementApiContext {
  pool: QueryablePool | null;
  productApiCtx: ProductApiContext;
  txRole?: 'app_runtime';
}

interface SwapPrincipal {
  userId: string;
  tenantId: string;
  role: ProductRole;
}

export interface WorkerIdentityLockInput {
  tenantId: string;
  workerId: string;
  userId?: string | null;
  phoneHash?: string | null;
}

/**
 * Computes deduplicated, lexicographically sorted worker-identity lock keys
 * matching the canonical `schedule_worker_key` scheme (`USER:` / `PHONE:`) from migration 029.
 */
export function buildSortedWorkerIdentityLockKeys(
  entries: readonly WorkerIdentityLockInput[]
): string[] {
  const keys = new Set<string>();
  for (const entry of entries) {
    const tid = entry.tenantId.trim().toLowerCase();
    const wid = entry.workerId.trim().toLowerCase();
    const uid = entry.userId ? entry.userId.trim().toLowerCase() : null;
    const ph = entry.phoneHash ? entry.phoneHash.trim().toLowerCase() : null;
    if (!tid || (!wid && !uid && !ph)) continue;
    const workerKey = uid ? `USER:${uid}` : `PHONE:${ph || wid}`;
    keys.add(`${tid}|${workerKey}`);
  }
  return Array.from(keys).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

export interface QuoteFingerprintInput {
  bookingId: string;
  agencyUserId: string;
  quotedRatePaise: number;
  headcount: number;
  validUntil: string | null;
  notes: string | null;
}

/**
 * Computes canonical SHA-256 request fingerprint for idempotent quote submission.
 */
export function computeQuoteRequestFingerprint(input: QuoteFingerprintInput): string {
  const canonical = JSON.stringify({
    bookingId: input.bookingId.trim().toLowerCase(),
    agencyUserId: input.agencyUserId.trim().toLowerCase(),
    quotedRatePaise: input.quotedRatePaise,
    headcount: input.headcount,
    validUntil: input.validUntil,
    notes: input.notes,
  });
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}

class SwapTxRollbackOutcome<T> extends Error {
  readonly outcome: T;
  constructor(outcome: T) {
    super('SWAP_TX_ROLLBACK');
    this.outcome = outcome;
  }
}

async function runSwapTx<T extends { kind: string }>(
  pool: QueryablePool,
  txCtx: { tenantId: string; role?: 'app_runtime' },
  fn: (client: Parameters<typeof withTenantTx>[2] extends (c: infer C) => unknown ? C : never) => Promise<T>
): Promise<T> {
  try {
    return await withTenantTx(pool, txCtx, async (client) => {
      const outcome = await fn(client);
      if (outcome.kind !== 'OK' && outcome.kind !== 'CREATED' && outcome.kind !== 'REPLAY') {
        throw new SwapTxRollbackOutcome(outcome);
      }
      return outcome;
    });
  } catch (err) {
    if (err instanceof SwapTxRollbackOutcome) {
      return err.outcome as T;
    }
    throw err;
  }
}

const verifiedRoleCache = new WeakMap<
  QueryablePool,
  { isSafe: boolean; checkedAtMs: number }
>();

export function clearStandbyReplacementRestrictedDbRoleCacheForPool(pool: QueryablePool): void {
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
  const dt = new Date(ms);
  if (Number.isNaN(dt.getTime())) return null;
  return { iso: dt.toISOString(), ms };
}

function toIsoStringOrNull(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (raw instanceof Date) return raw.toISOString();
  const s = String(raw).trim();
  if (!s) return null;
  const parsed = Date.parse(s);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : s;
}

const uuidSchema = z.string().check(z.refine((v) => STRICT_UUID_REGEX.test(v)));

const isoTimestampSchema = z.string().check(
  z.refine((v) => parseIsoTimestamp(v) !== null)
);

const createSwapRequestSchema = z.strictObject({
  bookingId: uuidSchema,
  originalAssignmentId: uuidSchema,
  replacementWorkerId: z.optional(uuidSchema),
  standbyClaimId: z.optional(uuidSchema),
  standbyPoolId: z.optional(uuidSchema),
  reason: z.string().check(z.minLength(5), z.maxLength(250)),
  expectedBookingVersion: z.number().check(z.int(), z.minimum(1)),
  expectedAssignmentVersion: z.number().check(z.int(), z.minimum(1)),
  expiresInMinutes: z.optional(
    z.number().check(z.int(), z.minimum(MIN_CONSENT_TTL_MINUTES), z.maximum(MAX_CONSENT_TTL_MINUTES))
  ),
  expiresAt: z.optional(isoTimestampSchema),
});

const consentSwapRequestSchema = z.strictObject({
  decision: z.optional(z.enum(['CONSENT', 'REJECT'])),
  expectedRowVersion: z.number().check(z.int(), z.minimum(1)),
});

const applySwapRequestSchema = z.strictObject({
  expectedRowVersion: z.number().check(z.int(), z.minimum(1)),
  expectedBookingVersion: z.optional(z.number().check(z.int(), z.minimum(1))),
  expectedAssignmentVersion: z.optional(z.number().check(z.int(), z.minimum(1))),
});

const cancelSwapRequestSchema = z.strictObject({
  expectedRowVersion: z.number().check(z.int(), z.minimum(1)),
  reason: z.optional(z.string().check(z.minLength(5), z.maxLength(250))),
});

const submitQuoteSchema = z.strictObject({
  bookingId: z.optional(uuidSchema),
  agencyUserId: z.optional(uuidSchema),
  quotedRatePaise: z.number().check(z.int(), z.minimum(1), z.maximum(1_000_000_000)),
  headcount: z.number().check(z.int(), z.minimum(1), z.maximum(500)),
  validUntil: z.optional(z.nullable(isoTimestampSchema)),
  notes: z.optional(
    z.nullable(
      z.string().check(
        z.maxLength(300),
        z.refine((v) => !CONTROL_CHARS_REGEX.test(v))
      )
    )
  ),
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

function getHeaderSingle(req: IncomingMessage, name: string): string | null {
  const raw = req.headers[name.toLowerCase()];
  if (typeof raw === 'string') return raw;
  if (Array.isArray(raw) && raw.length > 0 && typeof raw[0] === 'string') return raw[0];
  return null;
}

async function resolvePrincipal(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: StandbyReplacementApiContext
): Promise<SwapPrincipal | null> {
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
          console.warn(`[standby-replacement] ensureRestrictedDbRole rollback failed code=${safeCode}`);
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
  ctx: StandbyReplacementApiContext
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
  const constraint =
    typeof err === 'object' && err !== null && 'constraint' in err
      ? String((err as { constraint?: unknown }).constraint ?? '')
      : '';

  if (pgCode === '23P01') {
    return {
      status: 409,
      code: 'SCHEDULE_OVERLAP',
      error: 'Replacement worker already has an overlapping scheduled assignment',
    };
  }
  if (pgCode === '23505') {
    if (constraint === 'uq_shift_quotes_active_booking_agency') {
      return {
        status: 409,
        code: 'DUPLICATE_ACTIVE_QUOTE',
        error: 'An active shift quote already exists for this agency and booking',
      };
    }
    if (
      constraint === 'uq_worker_swap_requests_active_original' ||
      constraint === 'uq_worker_swap_requests_active_claim'
    ) {
      return {
        status: 409,
        code: 'SWAP_ALREADY_IN_PROGRESS',
        error: 'An active swap request already exists for this assignment or standby claim',
      };
    }
    if (constraint === 'uq_product_active_assignment_seat') {
      return {
        status: 409,
        code: 'SEAT_ALREADY_OCCUPIED',
        error: 'Target booking seat is already occupied by an active assignment',
      };
    }
    return {
      status: 409,
      code: 'CONFLICT',
      error: 'Resource conflict detected; refresh and retry',
    };
  }
  if (
    pgCode.startsWith('08') ||
    pgCode === '57P01' ||
    pgCode === '57P02' ||
    pgCode === '57P03' ||
    pgCode === '53300'
  ) {
    return { status: 503, code: 'DB_UNAVAILABLE', error: 'Database persistence unavailable' };
  }
  if (pgCode === '42501') {
    return { status: 403, code: 'FORBIDDEN', error: 'Operation not permitted by tenant policy' };
  }
  if (pgCode === '23503') {
    return { status: 404, code: 'NOT_FOUND', error: 'Referenced record not found in tenant' };
  }
  if (pgCode === '23514') {
    if (constraint === 'chk_worker_swap_requests_maker_checker') {
      return {
        status: 403,
        code: 'MAKER_CHECKER_REQUIRED',
        error: 'Requester and decider must be distinct users',
      };
    }
    return { status: 400, code: 'VALIDATION_FAILED', error: 'Submitted values violate schema constraints' };
  }
  if (pgCode === '22P02' || pgCode === '22007') {
    return { status: 400, code: 'INVALID_INPUT', error: 'Invalid identifier or timestamp parameter' };
  }
  return { status: 500, code: 'INTERNAL_ERROR', error: 'Database operation failed' };
}

function validateSafeReason(raw: string): { ok: true; reason: string } | { ok: false; code: string; error: string } {
  let safeReason: string;
  try {
    safeReason = assertSafeAuditReason(raw);
  } catch (err) {
    if (err instanceof ProductApiError) {
      return { ok: false, code: err.code, error: err.message };
    }
    return { ok: false, code: 'INVALID_REASON', error: 'Reason must be safe text without raw PII' };
  }
  if (
    safeReason.length > 250 ||
    CONTROL_CHARS_REGEX.test(safeReason) ||
    EXACT_GPS_PAIR_REGEX.test(safeReason)
  ) {
    return {
      ok: false,
      code: 'INVALID_REASON',
      error: 'Reason must be between 5 and 250 safe characters without GPS coordinates',
    };
  }
  return { ok: true, reason: safeReason };
}

interface SwapRowViewContext {
  principal?: SwapPrincipal;
  nowMs?: number;
  replacementWorkerUserId?: string | null;
  replacementWorkerName?: string | null;
  bookingTitle?: string | null;
  roleCode?: string | null;
  startsAt?: string | null;
  endsAt?: string | null;
  seatNo?: number | null;
  venueLabel?: string | null;
  zoneCode?: string | null;
}

function formatSwapRequestRow(row: Record<string, unknown>, viewCtx?: SwapRowViewContext) {
  const status = String(row.status) as SwapRequestStatus;
  const requestedByUserId = String(row.requested_by_user_id);
  const expiresAt = toIsoStringOrNull(row.expires_at_text ?? row.expires_at) ?? '';
  const replacementWorkerUserIdRaw =
    row.replacement_worker_user_id !== undefined
      ? row.replacement_worker_user_id
      : viewCtx?.replacementWorkerUserId;
  const replacementWorkerUserId = replacementWorkerUserIdRaw
    ? String(replacementWorkerUserIdRaw).toLowerCase()
    : null;
  const replacementWorkerNameRaw =
    row.replacement_worker_name !== undefined
      ? row.replacement_worker_name
      : viewCtx?.replacementWorkerName;
  const bookingTitleRaw = row.booking_title !== undefined ? row.booking_title : viewCtx?.bookingTitle;
  const roleCodeRaw = row.role_code !== undefined ? row.role_code : viewCtx?.roleCode;
  const startsAtRaw =
    row.booking_starts_at_text ?? row.booking_starts_at ?? viewCtx?.startsAt ?? null;
  const endsAtRaw = row.booking_ends_at_text ?? row.booking_ends_at ?? viewCtx?.endsAt ?? null;
  const seatNoRaw = row.original_seat_no !== undefined ? row.original_seat_no : viewCtx?.seatNo;
  const venueLabelRaw = row.venue_label !== undefined ? row.venue_label : viewCtx?.venueLabel;
  const zoneCodeRaw = row.zone_code !== undefined ? row.zone_code : viewCtx?.zoneCode;

  const expiresAtMs = expiresAt ? Date.parse(expiresAt) : NaN;
  const viewerNowMs = viewCtx?.nowMs ?? Date.now();
  const canConsent = Boolean(
    viewCtx?.principal &&
      viewCtx.principal.role === 'WORKER' &&
      (status === 'REQUESTED' || status === 'OFFERED') &&
      replacementWorkerUserId !== null &&
      replacementWorkerUserId === viewCtx.principal.userId &&
      requestedByUserId.toLowerCase() !== viewCtx.principal.userId &&
      Number.isFinite(expiresAtMs) &&
      expiresAtMs > viewerNowMs
  );

  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    bookingId: String(row.booking_id),
    originalAssignmentId: String(row.original_assignment_id),
    standbyClaimId: row.standby_claim_id ? String(row.standby_claim_id) : null,
    replacementWorkerId: String(row.replacement_worker_id),
    replacementAssignmentId: row.replacement_assignment_id ? String(row.replacement_assignment_id) : null,
    requestedByUserId,
    decidedByUserId: row.decided_by_user_id ? String(row.decided_by_user_id) : null,
    consentedAt: toIsoStringOrNull(row.consented_at_text ?? row.consented_at),
    reason: String(row.reason),
    status,
    expectedBookingVersion: Number(row.expected_booking_version),
    expectedAssignmentVersion: Number(row.expected_assignment_version),
    rowVersion: Number(row.row_version),
    expiresAt,
    createdAt: toIsoStringOrNull(row.created_at_text ?? row.created_at) ?? '',
    updatedAt: toIsoStringOrNull(row.updated_at_text ?? row.updated_at) ?? '',
    workerFeePaise: 0 as const,
    replacementWorkerUserId,
    replacementWorkerName: replacementWorkerNameRaw ? String(replacementWorkerNameRaw) : null,
    bookingTitle: bookingTitleRaw ? String(bookingTitleRaw) : null,
    roleCode: roleCodeRaw ? String(roleCodeRaw) : null,
    startsAt: toIsoStringOrNull(startsAtRaw),
    endsAt: toIsoStringOrNull(endsAtRaw),
    seatNo: seatNoRaw != null && Number.isFinite(Number(seatNoRaw)) ? Number(seatNoRaw) : null,
    venueLabel: venueLabelRaw ? String(venueLabelRaw) : null,
    zoneCode: zoneCodeRaw ? String(zoneCodeRaw) : null,
    canConsent,
  };
}

function formatQuoteRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    bookingId: String(row.booking_id),
    agencyUserId: String(row.agency_user_id),
    quotedRatePaise: exactNonNegativeLegacyPaise(row.quoted_rate_paise),
    headcount: Number(row.headcount),
    status: String(row.status),
    validUntil: toIsoStringOrNull(row.valid_until_text ?? row.valid_until),
    notes: row.notes == null ? null : String(row.notes),
    rowVersion: Number(row.row_version ?? 1),
    createdAt: toIsoStringOrNull(row.created_at_text ?? row.created_at) ?? '',
    updatedAt: toIsoStringOrNull(row.updated_at_text ?? row.updated_at) ?? '',
  };
}

async function acquireSortedWorkerIdentityLocks(
  client: { query: (sql: string, params?: unknown[]) => Promise<unknown> },
  entries: readonly WorkerIdentityLockInput[]
): Promise<string[]> {
  const keys = buildSortedWorkerIdentityLockKeys(entries);
  for (const key of keys) {
    await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [key]);
  }
  return keys;
}

interface LockedAssignmentRow {
  id: string;
  booking_id: string;
  seat_no: number;
  worker_id: string;
  status: string;
  replaces_id: string | null;
  row_version: number;
  scheduled_start_at_text: string | null;
  scheduled_end_at_text: string | null;
  schedule_worker_key: string | null;
  schedule_blocks: boolean;
  has_attendance: boolean;
}

interface LockedWorkerRow {
  id: string;
  user_id: string | null;
  phone_hash: string;
  agency_id: string | null;
  display_name: string;
  verified: boolean;
  active: boolean;
}

interface LockedPoolRow {
  id: string;
  owner_agency_id: string | null;
  worker_id: string | null;
  worker_label_masked: string;
  availability_status: string;
}

interface LockedClaimRow {
  id: string;
  standby_pool_id: string;
  booking_id: string;
  claimed_by_user_id: string;
  status: string;
  row_version: number;
}

interface LockedBookingRow {
  id: string;
  buyer_user_id: string;
  property_id: string;
  title?: string | null;
  role_code?: string | null;
  headcount: number;
  starts_at_text: string;
  ends_at_text: string;
  status: string;
  row_version: number;
}

/**
 * Executes the strict 9-step lock order inside a forced-RLS tenant transaction:
 *   1. bookings FOR UPDATE
 *   2. shift_quotes FOR UPDATE
 *   3. assignments FOR UPDATE (with correlated EXISTS attendance check)
 *   4. sorted worker-identity pg_advisory_xact_lock
 *   5. workers FOR UPDATE
 *   6. agency_standby_pool FOR UPDATE
 *   7. standby_claims FOR UPDATE
 *   8. worker_swap_requests FOR UPDATE
 *   9. qr_grants FOR UPDATE (when expiring unconsumed grants)
 */
export async function lockSwapResourcesInOrder(
  client: { query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }> },
  params: {
    tenantId: string;
    bookingId: string;
    hintWorkerIds: readonly string[];
    hintPoolId: string | null;
    hintClaimId: string | null;
    originalAssignmentId: string;
    includeQrGrants: boolean;
  }
) {
  // Step 0 (hint userIds & phoneHashes for worker locks before locking workers rows in Step 5)
  const uniqueWorkerHints = Array.from(
    new Set(params.hintWorkerIds.map((w) => w.toLowerCase()).filter(Boolean))
  ).sort();
  const hintIdentityMap = new Map<string, { userId: string | null; phoneHash: string | null }>();
  if (uniqueWorkerHints.length > 0) {
    const wHintRes = await client.query(
      `SELECT id, user_id, phone_hash
         FROM atithi_product_v1.workers
        WHERE tenant_id = $1 AND id = ANY($2::uuid[])`,
      [params.tenantId, uniqueWorkerHints]
    );
    for (const r of wHintRes.rows) {
      hintIdentityMap.set(String(r.id).toLowerCase(), {
        userId: r.user_id ? String(r.user_id).toLowerCase() : null,
        phoneHash: r.phone_hash ? String(r.phone_hash).toLowerCase() : null,
      });
    }
  }

  // Step 1: bookings FOR UPDATE
  const bookingRes = await client.query(
    `SELECT id, buyer_user_id, property_id, title, role_code, headcount,
            starts_at::text AS starts_at_text,
            ends_at::text AS ends_at_text,
            status, row_version
       FROM atithi_product_v1.bookings
      WHERE tenant_id = $1 AND id = $2::uuid
      FOR UPDATE`,
    [params.tenantId, params.bookingId]
  );
  const booking = (bookingRes.rows[0] as unknown as LockedBookingRow | undefined) ?? null;

  // Step 2: shift_quotes FOR UPDATE
  const quotesRes = await client.query(
    `SELECT id, agency_user_id, headcount, status, row_version
       FROM atithi_product_v1.shift_quotes
      WHERE tenant_id = $1 AND booking_id = $2::uuid
      ORDER BY id
      FOR UPDATE`,
    [params.tenantId, params.bookingId]
  );

  // Step 3: assignments FOR UPDATE (correlated EXISTS on attendance_events; NEVER FOR UPDATE attendance_events)
  const asgRes = await client.query(
    `SELECT a.id, a.booking_id, a.seat_no, a.worker_id, a.status, a.replaces_id, a.row_version,
            a.scheduled_start_at::text AS scheduled_start_at_text,
            a.scheduled_end_at::text AS scheduled_end_at_text,
            a.schedule_worker_key,
            a.schedule_blocks,
            EXISTS (
              SELECT 1
                FROM atithi_product_v1.attendance_events ae
               WHERE ae.tenant_id = a.tenant_id
                 AND ae.assignment_id = a.id
            ) AS has_attendance
       FROM atithi_product_v1.assignments a
      WHERE a.tenant_id = $1 AND a.booking_id = $2::uuid
      ORDER BY a.id
      FOR UPDATE OF a`,
    [params.tenantId, params.bookingId]
  );
  const bookingAssignments = asgRes.rows as unknown as LockedAssignmentRow[];

  // Step 4: sorted worker-identity advisory locks
  const lockInputs: WorkerIdentityLockInput[] = uniqueWorkerHints.map((workerId) => {
    const hint = hintIdentityMap.get(workerId);
    return {
      tenantId: params.tenantId,
      workerId,
      userId: hint?.userId ?? null,
      phoneHash: hint?.phoneHash ?? null,
    };
  });
  await acquireSortedWorkerIdentityLocks(client, lockInputs);

  // Step 5: workers FOR UPDATE (collect both hinted workers and all booking assignment workers)
  const allWorkerIds = Array.from(
    new Set([
      ...uniqueWorkerHints,
      ...bookingAssignments.map((a) => String(a.worker_id).toLowerCase()),
    ])
  ).sort();
  const workersById = new Map<string, LockedWorkerRow>();
  if (allWorkerIds.length > 0) {
    const wRes = await client.query(
      `SELECT id, user_id, phone_hash, agency_id, display_name, verified, active
         FROM atithi_product_v1.workers
        WHERE tenant_id = $1 AND id = ANY($2::uuid[])
        ORDER BY id
        FOR UPDATE`,
      [params.tenantId, allWorkerIds]
    );
    for (const r of wRes.rows) {
      const row: LockedWorkerRow = {
        id: String(r.id).toLowerCase(),
        user_id: r.user_id ? String(r.user_id).toLowerCase() : null,
        phone_hash: r.phone_hash ? String(r.phone_hash).toLowerCase() : '',
        agency_id: r.agency_id ? String(r.agency_id).toLowerCase() : null,
        display_name: String(r.display_name),
        verified: Boolean(r.verified),
        active: Boolean(r.active),
      };
      workersById.set(row.id, row);
    }
  }

  // Step 6: agency_standby_pool FOR UPDATE
  const poolRows: LockedPoolRow[] = [];
  if (params.hintPoolId || allWorkerIds.length > 0) {
    const pRes = await client.query(
      `SELECT id, owner_agency_id, worker_id, worker_label_masked, availability_status
         FROM atithi_product_v1.agency_standby_pool
        WHERE tenant_id = $1
          AND (
            ($2::uuid IS NOT NULL AND id = $2::uuid)
            OR worker_id = ANY($3::uuid[])
          )
        ORDER BY id
        FOR UPDATE`,
      [params.tenantId, params.hintPoolId, allWorkerIds]
    );
    for (const r of pRes.rows) {
      poolRows.push({
        id: String(r.id).toLowerCase(),
        owner_agency_id: r.owner_agency_id ? String(r.owner_agency_id).toLowerCase() : null,
        worker_id: r.worker_id ? String(r.worker_id).toLowerCase() : null,
        worker_label_masked: String(r.worker_label_masked),
        availability_status: String(r.availability_status),
      });
    }
  }

  // Step 7: standby_claims FOR UPDATE
  const claimRows: LockedClaimRow[] = [];
  const poolIdsForClaims = Array.from(
    new Set([
      ...(params.hintPoolId ? [params.hintPoolId] : []),
      ...poolRows.map((p) => p.id),
    ])
  ).sort();
  if (params.hintClaimId || poolIdsForClaims.length > 0) {
    const cRes = await client.query(
      `SELECT id, standby_pool_id, booking_id, claimed_by_user_id, status, row_version
         FROM atithi_product_v1.standby_claims
        WHERE tenant_id = $1
          AND (
            ($2::uuid IS NOT NULL AND id = $2::uuid)
            OR standby_pool_id = ANY($3::uuid[])
          )
        ORDER BY id
        FOR UPDATE`,
      [params.tenantId, params.hintClaimId, poolIdsForClaims]
    );
    for (const r of cRes.rows) {
      claimRows.push({
        id: String(r.id).toLowerCase(),
        standby_pool_id: String(r.standby_pool_id).toLowerCase(),
        booking_id: String(r.booking_id).toLowerCase(),
        claimed_by_user_id: String(r.claimed_by_user_id).toLowerCase(),
        status: String(r.status),
        row_version: Number(r.row_version ?? 1),
      });
    }
  }

  // Step 8: worker_swap_requests FOR UPDATE
  const swapRes = await client.query(
    `SELECT id, tenant_id, booking_id, original_assignment_id, standby_claim_id,
            replacement_worker_id, replacement_assignment_id, requested_by_user_id,
            decided_by_user_id, consented_at::text AS consented_at_text,
            reason, status, expected_booking_version, expected_assignment_version,
            row_version, expires_at::text AS expires_at_text,
            created_at::text AS created_at_text, updated_at::text AS updated_at_text
       FROM atithi_product_v1.worker_swap_requests
      WHERE tenant_id = $1
        AND (
          booking_id = $2::uuid
          OR original_assignment_id = $3::uuid
          OR ($4::uuid IS NOT NULL AND standby_claim_id = $4::uuid)
        )
      ORDER BY id
      FOR UPDATE`,
    [params.tenantId, params.bookingId, params.originalAssignmentId, params.hintClaimId]
  );

  // Step 9: qr_grants FOR UPDATE (only when applying swap to expire unconsumed grants)
  let lockedQrGrantCount = 0;
  if (params.includeQrGrants) {
    const qrRes = await client.query(
      `SELECT jti, consumed_at, expires_at
         FROM atithi_product_v1.qr_grants
        WHERE tenant_id = $1 AND assignment_id = $2::uuid
        ORDER BY jti
        FOR UPDATE`,
      [params.tenantId, params.originalAssignmentId]
    );
    lockedQrGrantCount = qrRes.rows.length;
  }

  return {
    booking,
    quotes: quotesRes.rows,
    bookingAssignments,
    workersById,
    poolRows,
    claimRows,
    swapRows: swapRes.rows,
    lockedQrGrantCount,
  };
}

async function hasOtherOverlappingAssignment(
  client: { query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> },
  params: {
    tenantId: string;
    bookingId: string;
    workerId: string;
    workerUserId: string | null;
    workerPhoneHash: string | null;
    startsAt: string;
    endsAt: string;
  }
): Promise<boolean> {
  const scheduleKey = params.workerUserId
    ? `USER:${params.workerUserId.toLowerCase()}`
    : params.workerPhoneHash
      ? `PHONE:${params.workerPhoneHash.toLowerCase()}`
      : `PHONE:${params.workerId.toLowerCase()}`;
  const res = await client.query(
    `SELECT 1
       FROM atithi_product_v1.assignments a
      WHERE a.tenant_id = $1
        AND a.booking_id <> $2::uuid
        AND a.schedule_worker_key = $3
        AND a.schedule_blocks = true
        AND a.status IN ('OFFERED', 'ACCEPTED')
        AND a.scheduled_end_at > $4::timestamptz
        AND a.scheduled_start_at < $5::timestamptz
      LIMIT 1`,
    [params.tenantId, params.bookingId, scheduleKey, params.startsAt, params.endsAt]
  );
  return res.rows.length > 0;
}

export async function handleStandbyReplacementRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: StandbyReplacementApiContext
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

  const isSwapCollection = pathname === '/api/v1/swap-requests';
  const swapDetailMatch = pathname.match(/^\/api\/v1\/swap-requests\/([^/]+)$/);
  const swapActionMatch = pathname.match(/^\/api\/v1\/swap-requests\/([^/]+)\/(consent|apply|cancel)$/);
  const isQuotesRoot = pathname === '/api/v1/quotes';
  const bookingQuotesMatch = pathname.match(/^\/api\/v1\/bookings\/([^/]+)\/quotes$/);

  if (!isSwapCollection && !swapDetailMatch && !swapActionMatch && !isQuotesRoot && !bookingQuotesMatch) {
    return false;
  }

  // Method enforcement before auth only? No, authenticate first on matched paths just like other Wave E routers.
  const principal = await resolvePrincipal(req, res, ctx);
  if (!principal) {
    return true;
  }

  const nowMs = ctx.productApiCtx.nowMs();
  const nowIso = new Date(nowMs).toISOString();
  const txCtx = { tenantId: principal.tenantId, ...(ctx.txRole ? { role: ctx.txRole } : {}) };

  // ── 1. GET /api/v1/swap-requests ───────────────────────────────────────────
  if (isSwapCollection && method === 'GET') {
    const keyset = parseKeysetParams(parsedUrl.searchParams, SWAP_SORT_ALLOWLIST, 'createdAt');
    if (!keyset.ok) {
      sendErr(res, 400, keyset.code, keyset.error);
      return true;
    }

    const bookingIdParam = parsedUrl.searchParams.get('bookingId')?.trim() || null;
    if (bookingIdParam && !STRICT_UUID_REGEX.test(bookingIdParam)) {
      sendErr(res, 400, 'INVALID_ID', 'bookingId must be a valid UUID');
      return true;
    }
    const statusParam = parsedUrl.searchParams.get('status')?.trim().toUpperCase() || null;
    if (
      statusParam &&
      !['REQUESTED', 'OFFERED', 'CONSENTED', 'APPLIED', 'REJECTED', 'CANCELLED', 'EXPIRED'].includes(statusParam)
    ) {
      sendErr(res, 400, 'INVALID_STATUS', 'Invalid swap request status filter');
      return true;
    }

    const pool = await requireSafePool(res, ctx);
    if (!pool) return true;

    try {
      const result = await withTenantTx(pool, txCtx, async (c) => {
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

        const params: unknown[] = [
          principal.tenantId,
          bookingIdParam ? bookingIdParam.toLowerCase() : null,
          statusParam,
        ];
        let scopeSql = 'TRUE';
        if (principal.role === 'BUYER') {
          params.push(principal.userId, buyerPropertyId);
          scopeSql = `(b.buyer_user_id = $${params.length - 1} OR ($${params.length}::uuid IS NOT NULL AND b.property_id = $${params.length}::uuid))`;
        } else if (principal.role === 'AGENCY') {
          params.push(principal.userId);
          scopeSql = `(
            wsr.requested_by_user_id = $${params.length}
            OR EXISTS (
              SELECT 1 FROM atithi_product_v1.assignments oa
              JOIN atithi_product_v1.workers ow ON ow.tenant_id = oa.tenant_id AND ow.id = oa.worker_id
              WHERE oa.tenant_id = wsr.tenant_id AND oa.id = wsr.original_assignment_id AND ow.agency_id = $${params.length}
            )
            OR EXISTS (
              SELECT 1 FROM atithi_product_v1.workers rw
              WHERE rw.tenant_id = wsr.tenant_id AND rw.id = wsr.replacement_worker_id AND rw.agency_id = $${params.length}
            )
          )`;
        } else if (principal.role === 'WORKER') {
          params.push(principal.userId);
          scopeSql = `(
            EXISTS (
              SELECT 1 FROM atithi_product_v1.workers rw
              WHERE rw.tenant_id = wsr.tenant_id AND rw.id = wsr.replacement_worker_id AND rw.user_id = $${params.length}
            )
            OR EXISTS (
              SELECT 1 FROM atithi_product_v1.assignments oa
              JOIN atithi_product_v1.workers ow ON ow.tenant_id = oa.tenant_id AND ow.id = oa.worker_id
              WHERE oa.tenant_id = wsr.tenant_id AND oa.id = wsr.original_assignment_id AND ow.user_id = $${params.length}
            )
          )`;
        }

        const ks = buildKeysetClause(keyset.params, 'wsr.id', params.length + 1);
        params.push(...ks.values, keyset.params.limit + 1);

        const q = await c.query(
          `SELECT wsr.id, wsr.tenant_id, wsr.booking_id, wsr.original_assignment_id,
                  wsr.standby_claim_id, wsr.replacement_worker_id, wsr.replacement_assignment_id,
                  wsr.requested_by_user_id, wsr.decided_by_user_id,
                  wsr.consented_at::text AS consented_at_text,
                  wsr.reason, wsr.status, wsr.expected_booking_version, wsr.expected_assignment_version,
                  wsr.row_version, wsr.expires_at::text AS expires_at_text,
                  wsr.created_at::text AS created_at_text,
                  wsr.updated_at::text AS updated_at_text,
                  b.title AS booking_title,
                  b.role_code,
                  b.starts_at::text AS booking_starts_at_text,
                  b.ends_at::text AS booking_ends_at_text,
                  oa.seat_no AS original_seat_no,
                  rw.user_id AS replacement_worker_user_id,
                  rw.display_name AS replacement_worker_name,
                  v.venue_label,
                  v.zone_code
             FROM atithi_product_v1.worker_swap_requests wsr
             JOIN atithi_product_v1.bookings b
               ON b.tenant_id = wsr.tenant_id AND b.id = wsr.booking_id
             LEFT JOIN atithi_product_v1.assignments oa
               ON oa.tenant_id = wsr.tenant_id AND oa.id = wsr.original_assignment_id
             LEFT JOIN atithi_product_v1.workers rw
               ON rw.tenant_id = wsr.tenant_id AND rw.id = wsr.replacement_worker_id
             LEFT JOIN LATERAL (
               SELECT vc.venue_label, vc.zone_code
                 FROM atithi_product_v1.venue_geofence_configs vc
                WHERE vc.tenant_id = b.tenant_id
                  AND (
                    (b.venue_config_id IS NOT NULL AND vc.id = b.venue_config_id)
                    OR (b.venue_config_id IS NULL AND vc.property_id = b.property_id AND vc.active = true)
                  )
                ORDER BY (vc.id = b.venue_config_id) DESC NULLS LAST, vc.updated_at DESC, vc.id DESC
                LIMIT 1
             ) v ON true
            WHERE wsr.tenant_id = $1
              AND ($2::uuid IS NULL OR wsr.booking_id = $2::uuid)
              AND ($3::text IS NULL OR wsr.status = $3::text)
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
          items: page.map((r) => formatSwapRequestRow(r as Record<string, unknown>, { principal, nowMs })),
          nextCursor,
        };
      });

      if (result.kind === 'FORBIDDEN') {
        sendErr(res, 403, 'FORBIDDEN', 'Account is not authorized to view swap requests');
        return true;
      }
      sendOk(res, 200, { items: result.items, nextCursor: result.nextCursor, asOf: nowIso });
    } catch (err) {
      const mapped = mapPgError(err);
      sendErr(res, mapped.status, mapped.code, mapped.error);
    }
    return true;
  }

  // ── 2. POST /api/v1/swap-requests ──────────────────────────────────────────
  if (isSwapCollection && method === 'POST') {
    if (principal.role !== 'AGENCY' && principal.role !== 'ADMIN') {
      sendErr(res, 403, 'FORBIDDEN', 'Only agencies or admins may request worker replacements');
      return true;
    }

    const bodyRes = await readJsonBody(req);
    if (!bodyRes.ok) {
      sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
      return true;
    }
    const parsed = createSwapRequestSchema.safeParse(bodyRes.value);
    if (!parsed.success) {
      sendErr(
        res,
        400,
        'VALIDATION_FAILED',
        'bookingId, originalAssignmentId, reason, expectedBookingVersion, and expectedAssignmentVersion are required'
      );
      return true;
    }
    const input = parsed.data;
    if (!input.replacementWorkerId && !input.standbyClaimId && !input.standbyPoolId) {
      sendErr(
        res,
        400,
        'REPLACEMENT_WORKER_REQUIRED',
        'Specify replacementWorkerId, standbyClaimId, or standbyPoolId'
      );
      return true;
    }

    const reasonCheck = validateSafeReason(input.reason);
    if (!reasonCheck.ok) {
      sendErr(res, 400, reasonCheck.code, reasonCheck.error);
      return true;
    }

    let expiresAtIso: string;
    if (input.expiresAt) {
      const exp = parseIsoTimestamp(input.expiresAt)!;
      if (exp.ms <= nowMs + MIN_CONSENT_TTL_MINUTES * 60_000 - 1_000 || exp.ms > nowMs + MAX_CONSENT_TTL_MINUTES * 60_000) {
        sendErr(
          res,
          400,
          'INVALID_EXPIRES_AT',
          'expiresAt must be between 5 minutes and 72 hours in the future'
        );
        return true;
      }
      expiresAtIso = exp.iso;
    } else {
      const ttlMin = input.expiresInMinutes ?? DEFAULT_CONSENT_TTL_MINUTES;
      expiresAtIso = new Date(nowMs + ttlMin * 60_000).toISOString();
    }

    const bookingId = input.bookingId.toLowerCase();
    const originalAssignmentId = input.originalAssignmentId.toLowerCase();
    const explicitReplacementWorkerId = input.replacementWorkerId?.toLowerCase() ?? null;
    const explicitClaimId = input.standbyClaimId?.toLowerCase() ?? null;
    const explicitPoolId = input.standbyPoolId?.toLowerCase() ?? null;

    const pool = await requireSafePool(res, ctx);
    if (!pool) return true;

    try {
      const outcome = await runSwapTx(pool, txCtx, async (c) => {
        // Pre-lock hint lookup (unlocked) to gather original worker ID & standby links for deterministic Step 4 locks
        const origHint = await c.query<{ worker_id: string }>(
          `SELECT worker_id
             FROM atithi_product_v1.assignments
            WHERE tenant_id = $1 AND id = $2::uuid`,
          [principal.tenantId, originalAssignmentId]
        );
        const origWorkerHintId = origHint.rows[0]?.worker_id
          ? String(origHint.rows[0].worker_id).toLowerCase()
          : null;

        let resolvedHintPoolId = explicitPoolId;
        if (explicitClaimId && !resolvedHintPoolId) {
          const clHint = await c.query<{ standby_pool_id: string }>(
            `SELECT standby_pool_id
               FROM atithi_product_v1.standby_claims
              WHERE tenant_id = $1 AND id = $2::uuid`,
            [principal.tenantId, explicitClaimId]
          );
          if (clHint.rows[0]?.standby_pool_id) {
            resolvedHintPoolId = String(clHint.rows[0].standby_pool_id).toLowerCase();
          }
        }

        let resolvedHintWorkerId = explicitReplacementWorkerId;
        if (!resolvedHintWorkerId && resolvedHintPoolId) {
          const poolHint = await c.query<{ worker_id: string | null }>(
            `SELECT worker_id
               FROM atithi_product_v1.agency_standby_pool
              WHERE tenant_id = $1 AND id = $2::uuid`,
            [principal.tenantId, resolvedHintPoolId]
          );
          if (poolHint.rows[0]?.worker_id) {
            resolvedHintWorkerId = String(poolHint.rows[0].worker_id).toLowerCase();
          }
        }

        const hintWorkerIds = [
          ...(origWorkerHintId ? [origWorkerHintId] : []),
          ...(resolvedHintWorkerId ? [resolvedHintWorkerId] : []),
        ];

        const locked = await lockSwapResourcesInOrder(c, {
          tenantId: principal.tenantId,
          bookingId,
          hintWorkerIds,
          hintPoolId: resolvedHintPoolId,
          hintClaimId: explicitClaimId,
          originalAssignmentId,
          includeQrGrants: false,
        });

        if (!locked.booking) {
          return { kind: 'NOT_FOUND' as const };
        }
        if (locked.booking.status === 'CLOSED' || locked.booking.status === 'CANCELLED') {
          return { kind: 'BOOKING_TERMINAL' as const };
        }

        const originalAsg = locked.bookingAssignments.find(
          (a) => String(a.id).toLowerCase() === originalAssignmentId
        );
        if (!originalAsg) {
          return { kind: 'ASSIGNMENT_NOT_FOUND' as const };
        }
        if (originalAsg.has_attendance) {
          return { kind: 'ATTENDANCE_RECORDED_LOCKED' as const };
        }
        if (originalAsg.status !== 'OFFERED' && originalAsg.status !== 'ACCEPTED') {
          return { kind: 'ASSIGNMENT_NOT_REPLACEABLE' as const };
        }

        if (
          Number(locked.booking.row_version) !== input.expectedBookingVersion ||
          Number(originalAsg.row_version) !== input.expectedAssignmentVersion
        ) {
          return { kind: 'STALE_VERSION' as const };
        }

        // Validate standby claim & pool if supplied
        let claimRow: LockedClaimRow | null = null;
        if (explicitClaimId) {
          claimRow = locked.claimRows.find((r) => r.id === explicitClaimId) ?? null;
          if (!claimRow) {
            return { kind: 'STANDBY_CLAIM_NOT_FOUND' as const };
          }
          if (claimRow.booking_id !== bookingId) {
            return { kind: 'STANDBY_CLAIM_MISMATCH' as const };
          }
          if (claimRow.status !== 'CLAIMED') {
            return { kind: 'STANDBY_CLAIM_NOT_ACTIVE' as const };
          }
          if (explicitPoolId && claimRow.standby_pool_id !== explicitPoolId) {
            return { kind: 'STANDBY_POOL_MISMATCH' as const };
          }
        }

        const targetPoolId = claimRow ? claimRow.standby_pool_id : explicitPoolId;
        let poolRow: LockedPoolRow | null = null;
        if (targetPoolId) {
          poolRow = locked.poolRows.find((p) => p.id === targetPoolId) ?? null;
          if (!poolRow) {
            return { kind: 'STANDBY_POOL_NOT_FOUND' as const };
          }
          if (
            principal.role === 'AGENCY' &&
            poolRow.owner_agency_id &&
            poolRow.owner_agency_id !== principal.userId
          ) {
            return { kind: 'FORBIDDEN' as const, detail: 'Standby pool member belongs to another agency' };
          }
          if (poolRow.availability_status === 'UNAVAILABLE' || (!claimRow && poolRow.availability_status !== 'READY')) {
            return { kind: 'STANDBY_NOT_READY' as const };
          }
        }

        let targetReplacementWorkerId = explicitReplacementWorkerId;
        if (poolRow?.worker_id) {
          if (targetReplacementWorkerId && targetReplacementWorkerId !== poolRow.worker_id) {
            return { kind: 'STANDBY_WORKER_MISMATCH' as const };
          }
          targetReplacementWorkerId = poolRow.worker_id;
        }
        if (!targetReplacementWorkerId) {
          return { kind: 'REPLACEMENT_WORKER_REQUIRED' as const };
        }

        const originalWorker = locked.workersById.get(String(originalAsg.worker_id).toLowerCase()) ?? null;
        const replacementWorker = locked.workersById.get(targetReplacementWorkerId) ?? null;
        if (!replacementWorker) {
          return { kind: 'WORKER_NOT_FOUND' as const };
        }

        if (principal.role === 'AGENCY') {
          if (!originalWorker || originalWorker.agency_id !== principal.userId) {
            return {
              kind: 'FORBIDDEN' as const,
              detail: 'Agency may only replace assignments belonging to its own agency',
            };
          }
          if (replacementWorker.agency_id !== principal.userId) {
            return {
              kind: 'FORBIDDEN' as const,
              detail: 'Agency may only propose replacement workers owned by its own agency',
            };
          }
        }

        if (
          replacementWorker.id === String(originalAsg.worker_id).toLowerCase() ||
          (originalWorker?.user_id && replacementWorker.user_id === originalWorker.user_id)
        ) {
          return { kind: 'SAME_WORKER_SWAP' as const };
        }

        if (!replacementWorker.active || !replacementWorker.verified || !replacementWorker.agency_id || !replacementWorker.user_id) {
          return { kind: 'WORKER_NOT_ELIGIBLE' as const };
        }

        // Plain SELECT on `users` (app_runtime lacks UPDATE on users)
        const agencyUserRes = await c.query<{ role: string; active: boolean }>(
          `SELECT role, active FROM atithi_product_v1.users WHERE tenant_id = $1 AND id = $2::uuid LIMIT 1`,
          [principal.tenantId, replacementWorker.agency_id]
        );
        const agencyUser = agencyUserRes.rows[0];
        if (!agencyUser || agencyUser.role !== 'AGENCY' || !agencyUser.active) {
          return { kind: 'WORKER_NOT_ELIGIBLE' as const };
        }

        const workerUserRes = await c.query<{ role: string; active: boolean }>(
          `SELECT role, active FROM atithi_product_v1.users WHERE tenant_id = $1 AND id = $2::uuid LIMIT 1`,
          [principal.tenantId, replacementWorker.user_id]
        );
        const workerUser = workerUserRes.rows[0];
        if (!workerUser || workerUser.role !== 'WORKER' || !workerUser.active) {
          return { kind: 'WORKER_NOT_ELIGIBLE' as const };
        }

        // Reject if replacement worker already holds an active assignment on this booking
        const alreadyOnBooking = locked.bookingAssignments.some((a) => {
          if (a.status !== 'OFFERED' && a.status !== 'ACCEPTED') return false;
          const aWorker = locked.workersById.get(String(a.worker_id).toLowerCase());
          return (
            String(a.worker_id).toLowerCase() === replacementWorker.id ||
            (replacementWorker.user_id !== null && aWorker?.user_id === replacementWorker.user_id)
          );
        });
        if (alreadyOnBooking) {
          return { kind: 'DUPLICATE_WORKER_IN_BOOKING' as const };
        }

        // Sweep expired open swap requests for this assignment/claim before checking active uniqueness
        const expiredSwapIds = locked.swapRows
          .filter((s) => {
            const st = String(s.status);
            if (st !== 'REQUESTED' && st !== 'OFFERED' && st !== 'CONSENTED') return false;
            const expIso = toIsoStringOrNull(s.expires_at_text);
            return !expIso || Date.parse(expIso) <= nowMs;
          })
          .map((s) => String(s.id).toLowerCase());
        if (expiredSwapIds.length > 0) {
          await c.query(
            `UPDATE atithi_product_v1.worker_swap_requests
                SET status = 'EXPIRED',
                    row_version = row_version + 1,
                    updated_at = $3::timestamptz
              WHERE tenant_id = $1
                AND id = ANY($2::uuid[])
                AND status IN ('REQUESTED', 'OFFERED', 'CONSENTED')`,
            [principal.tenantId, expiredSwapIds, nowIso]
          );
          for (const s of locked.swapRows) {
            if (expiredSwapIds.includes(String(s.id).toLowerCase())) {
              s.status = 'EXPIRED';
            }
          }
        }

        // Reject if active swap request already open for originalAssignmentId or standbyClaimId
        const hasActiveSwap = locked.swapRows.some((s) => {
          const st = String(s.status);
          if (st !== 'REQUESTED' && st !== 'OFFERED' && st !== 'CONSENTED') return false;
          if (String(s.original_assignment_id).toLowerCase() === originalAssignmentId) return true;
          if (claimRow && s.standby_claim_id && String(s.standby_claim_id).toLowerCase() === claimRow.id) {
            return true;
          }
          return false;
        });
        if (hasActiveSwap) {
          return { kind: 'SWAP_ALREADY_IN_PROGRESS' as const };
        }

        // Precheck overlapping active assignment across other bookings
        const overlaps = await hasOtherOverlappingAssignment(c, {
          tenantId: principal.tenantId,
          bookingId,
          workerId: replacementWorker.id,
          workerUserId: replacementWorker.user_id,
          workerPhoneHash: replacementWorker.phone_hash,
          startsAt: locked.booking.starts_at_text,
          endsAt: locked.booking.ends_at_text,
        });
        if (overlaps) {
          return { kind: 'SCHEDULE_OVERLAP' as const };
        }

        const swapId = crypto.randomUUID();
        const insRes = await c.query(
          `INSERT INTO atithi_product_v1.worker_swap_requests (
             tenant_id, id, booking_id, original_assignment_id, standby_claim_id,
             replacement_worker_id, requested_by_user_id, reason, status,
             expected_booking_version, expected_assignment_version, row_version,
             expires_at, created_at, updated_at
           )
           VALUES (
             $1, $2, $3, $4, $5,
             $6, $7, $8, 'OFFERED',
             $9, $10, 1,
             $11::timestamptz, $12::timestamptz, $12::timestamptz
           )
           RETURNING id, tenant_id, booking_id, original_assignment_id, standby_claim_id,
                     replacement_worker_id, replacement_assignment_id, requested_by_user_id,
                     decided_by_user_id, consented_at::text AS consented_at_text,
                     reason, status, expected_booking_version, expected_assignment_version,
                     row_version, expires_at::text AS expires_at_text,
                     created_at::text AS created_at_text, updated_at::text AS updated_at_text`,
          [
            principal.tenantId,
            swapId,
            bookingId,
            originalAssignmentId,
            claimRow ? claimRow.id : null,
            replacementWorker.id,
            principal.userId,
            reasonCheck.reason,
            input.expectedBookingVersion,
            input.expectedAssignmentVersion,
            expiresAtIso,
            nowIso,
          ]
        );

        await c.query(
          `INSERT INTO atithi_product_v1.audit_events
             (tenant_id, id, actor_id, action, target_type, target_id, metadata_json)
           VALUES ($1, $2, $3, 'SWAP_REQUESTED', 'worker_swap_request', $4, $5::jsonb)`,
          [
            principal.tenantId,
            crypto.randomUUID(),
            principal.userId,
            swapId,
            JSON.stringify({
              bookingId,
              originalAssignmentId,
              replacementWorkerId: replacementWorker.id,
              standbyClaimId: claimRow ? claimRow.id : null,
              reason: reasonCheck.reason,
              workerFeePaise: 0,
            }),
          ]
        );

        return {
          kind: 'OK' as const,
          item: formatSwapRequestRow(insRes.rows[0], {
            principal,
            nowMs,
            replacementWorkerUserId: replacementWorker.user_id,
            replacementWorkerName: replacementWorker.display_name,
            bookingTitle: locked.booking.title ?? null,
            roleCode: locked.booking.role_code ?? null,
            startsAt: locked.booking.starts_at_text,
            endsAt: locked.booking.ends_at_text,
            seatNo: Number(originalAsg.seat_no),
          }),
        };
      });

      if (outcome.kind === 'NOT_FOUND') {
        sendErr(res, 404, 'NOT_FOUND', 'Booking not found in tenant');
      } else if (outcome.kind === 'ASSIGNMENT_NOT_FOUND') {
        sendErr(res, 404, 'ASSIGNMENT_NOT_FOUND', 'Original assignment not found for booking');
      } else if (outcome.kind === 'WORKER_NOT_FOUND') {
        sendErr(res, 404, 'WORKER_NOT_FOUND', 'Replacement worker not found in tenant');
      } else if (outcome.kind === 'STANDBY_CLAIM_NOT_FOUND') {
        sendErr(res, 404, 'STANDBY_CLAIM_NOT_FOUND', 'Standby claim not found in tenant');
      } else if (outcome.kind === 'STANDBY_POOL_NOT_FOUND') {
        sendErr(res, 404, 'STANDBY_POOL_NOT_FOUND', 'Standby pool record not found in tenant');
      } else if (outcome.kind === 'FORBIDDEN') {
        sendErr(res, 403, 'FORBIDDEN', outcome.detail);
      } else if (outcome.kind === 'BOOKING_TERMINAL') {
        sendErr(res, 409, 'BOOKING_TERMINAL', 'Cannot propose replacement on a closed or cancelled booking');
      } else if (outcome.kind === 'ATTENDANCE_RECORDED_LOCKED') {
        sendErr(res, 409, 'ATTENDANCE_RECORDED_LOCKED', 'Cannot replace an assignment that already has attendance recorded');
      } else if (outcome.kind === 'ASSIGNMENT_NOT_REPLACEABLE') {
        sendErr(res, 409, 'ASSIGNMENT_NOT_REPLACEABLE', 'Assignment is not in OFFERED or ACCEPTED state');
      } else if (outcome.kind === 'STALE_VERSION') {
        sendErr(res, 409, 'STALE_VERSION', 'Booking or assignment version changed; refresh and retry');
      } else if (outcome.kind === 'STANDBY_CLAIM_MISMATCH' || outcome.kind === 'STANDBY_POOL_MISMATCH' || outcome.kind === 'STANDBY_WORKER_MISMATCH') {
        sendErr(res, 400, outcome.kind, 'Standby claim/pool reference does not match booking or worker');
      } else if (outcome.kind === 'STANDBY_CLAIM_NOT_ACTIVE' || outcome.kind === 'STANDBY_NOT_READY') {
        sendErr(res, 409, outcome.kind, 'Standby pool member is not active or ready for assignment');
      } else if (outcome.kind === 'REPLACEMENT_WORKER_REQUIRED' || outcome.kind === 'SAME_WORKER_SWAP') {
        sendErr(res, 400, outcome.kind, 'Distinct eligible replacement worker is required');
      } else if (outcome.kind === 'WORKER_NOT_ELIGIBLE') {
        sendErr(res, 409, 'WORKER_NOT_ELIGIBLE', 'Replacement worker must be verified, active, linked to a worker account and active agency');
      } else if (outcome.kind === 'DUPLICATE_WORKER_IN_BOOKING') {
        sendErr(res, 409, 'DUPLICATE_WORKER_IN_BOOKING', 'Replacement worker already holds an active seat on this booking');
      } else if (outcome.kind === 'SWAP_ALREADY_IN_PROGRESS') {
        sendErr(res, 409, 'SWAP_ALREADY_IN_PROGRESS', 'An active swap request already exists for this assignment or standby claim');
      } else if (outcome.kind === 'SCHEDULE_OVERLAP') {
        sendErr(res, 409, 'SCHEDULE_OVERLAP', 'Replacement worker already has an overlapping scheduled shift');
      } else {
        sendOk(res, 201, { item: outcome.item });
      }
    } catch (err) {
      const mapped = mapPgError(err);
      sendErr(res, mapped.status, mapped.code, mapped.error);
    }
    return true;
  }

  // ── 3. GET /api/v1/swap-requests/:id ───────────────────────────────────────
  if (swapDetailMatch) {
    if (method !== 'GET') {
      setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET is allowed on swap request detail');
      return true;
    }
    const swapIdRaw = swapDetailMatch[1];
    if (!STRICT_UUID_REGEX.test(swapIdRaw)) {
      sendErr(res, 400, 'INVALID_ID', 'Swap request ID must be a valid UUID');
      return true;
    }
    const swapId = swapIdRaw.toLowerCase();
    const pool = await requireSafePool(res, ctx);
    if (!pool) return true;

    try {
      const outcome = await withTenantTx(pool, txCtx, async (c) => {
        const resQ = await c.query(
          `SELECT wsr.id, wsr.tenant_id, wsr.booking_id, wsr.original_assignment_id,
                  wsr.standby_claim_id, wsr.replacement_worker_id, wsr.replacement_assignment_id,
                  wsr.requested_by_user_id, wsr.decided_by_user_id,
                  wsr.consented_at::text AS consented_at_text,
                  wsr.reason, wsr.status, wsr.expected_booking_version, wsr.expected_assignment_version,
                  wsr.row_version, wsr.expires_at::text AS expires_at_text,
                  wsr.created_at::text AS created_at_text, wsr.updated_at::text AS updated_at_text,
                  b.buyer_user_id, b.property_id,
                  b.title AS booking_title,
                  b.role_code,
                  b.starts_at::text AS booking_starts_at_text,
                  b.ends_at::text AS booking_ends_at_text,
                  oa.seat_no AS original_seat_no,
                  ow.agency_id AS original_agency_id, ow.user_id AS original_worker_user_id,
                  rw.agency_id AS replacement_agency_id, rw.user_id AS replacement_worker_user_id,
                  rw.display_name AS replacement_worker_name,
                  v.venue_label,
                  v.zone_code
             FROM atithi_product_v1.worker_swap_requests wsr
             JOIN atithi_product_v1.bookings b ON b.tenant_id = wsr.tenant_id AND b.id = wsr.booking_id
             JOIN atithi_product_v1.assignments oa ON oa.tenant_id = wsr.tenant_id AND oa.id = wsr.original_assignment_id
             JOIN atithi_product_v1.workers ow ON ow.tenant_id = oa.tenant_id AND ow.id = oa.worker_id
             JOIN atithi_product_v1.workers rw ON rw.tenant_id = wsr.tenant_id AND rw.id = wsr.replacement_worker_id
             LEFT JOIN LATERAL (
               SELECT vc.venue_label, vc.zone_code
                 FROM atithi_product_v1.venue_geofence_configs vc
                WHERE vc.tenant_id = b.tenant_id
                  AND (
                    (b.venue_config_id IS NOT NULL AND vc.id = b.venue_config_id)
                    OR (b.venue_config_id IS NULL AND vc.property_id = b.property_id AND vc.active = true)
                  )
                ORDER BY (vc.id = b.venue_config_id) DESC NULLS LAST, vc.updated_at DESC, vc.id DESC
                LIMIT 1
             ) v ON true
            WHERE wsr.tenant_id = $1 AND wsr.id = $2::uuid
            LIMIT 1`,
          [principal.tenantId, swapId]
        );
        if (resQ.rows.length === 0) return { kind: 'NOT_FOUND' as const };
        const row = resQ.rows[0] as Record<string, unknown>;

        if (principal.role === 'BUYER') {
          const uRes = await c.query<{ property_id: string | null; active: boolean }>(
            `SELECT property_id, active FROM atithi_product_v1.users WHERE tenant_id = $1 AND id = $2 LIMIT 1`,
            [principal.tenantId, principal.userId]
          );
          const buyer = uRes.rows[0];
          const buyerProp = buyer?.property_id ? String(buyer.property_id).toLowerCase() : null;
          const ownsBooking = String(row.buyer_user_id).toLowerCase() === principal.userId;
          const ownsProp = buyerProp !== null && String(row.property_id).toLowerCase() === buyerProp;
          if (!buyer || !buyer.active || (!ownsBooking && !ownsProp)) {
            return { kind: 'FORBIDDEN' as const };
          }
        } else if (principal.role === 'AGENCY') {
          const owns =
            String(row.requested_by_user_id).toLowerCase() === principal.userId ||
            (row.original_agency_id && String(row.original_agency_id).toLowerCase() === principal.userId) ||
            (row.replacement_agency_id && String(row.replacement_agency_id).toLowerCase() === principal.userId);
          if (!owns) return { kind: 'FORBIDDEN' as const };
        } else if (principal.role === 'WORKER') {
          const owns =
            (row.replacement_worker_user_id &&
              String(row.replacement_worker_user_id).toLowerCase() === principal.userId) ||
            (row.original_worker_user_id &&
              String(row.original_worker_user_id).toLowerCase() === principal.userId);
          if (!owns) return { kind: 'FORBIDDEN' as const };
        }

        return { kind: 'OK' as const, item: formatSwapRequestRow(row, { principal, nowMs }) };
      });

      if (outcome.kind === 'NOT_FOUND') {
        sendErr(res, 404, 'NOT_FOUND', 'Swap request not found in tenant');
      } else if (outcome.kind === 'FORBIDDEN') {
        sendErr(res, 403, 'FORBIDDEN', 'Account is not authorized to view this swap request');
      } else {
        sendOk(res, 200, { item: outcome.item });
      }
    } catch (err) {
      const mapped = mapPgError(err);
      sendErr(res, mapped.status, mapped.code, mapped.error);
    }
    return true;
  }

  // ── 4. POST /api/v1/swap-requests/:id/(consent|apply|cancel) ───────────────
  if (swapActionMatch) {
    if (method !== 'POST') {
      setMethodAllowHeader(res, ['POST']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only POST is allowed on swap action endpoints');
      return true;
    }
    const swapIdRaw = swapActionMatch[1];
    const action = swapActionMatch[2] as 'consent' | 'apply' | 'cancel';
    if (!STRICT_UUID_REGEX.test(swapIdRaw)) {
      sendErr(res, 400, 'INVALID_ID', 'Swap request ID must be a valid UUID');
      return true;
    }
    const swapId = swapIdRaw.toLowerCase();

    const bodyRes = await readJsonBody(req);
    if (!bodyRes.ok) {
      sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
      return true;
    }

    // 4a. /consent — incoming WORKER ONLY
    if (action === 'consent') {
      if (principal.role !== 'WORKER') {
        sendErr(res, 403, 'FORBIDDEN', 'Only the incoming worker may consent to or reject a swap request');
        return true;
      }
      const parsed = consentSwapRequestSchema.safeParse(bodyRes.value);
      if (!parsed.success) {
        sendErr(res, 400, 'VALIDATION_FAILED', 'expectedRowVersion and optional decision (CONSENT|REJECT) are required');
        return true;
      }
      const decision = parsed.data.decision ?? 'CONSENT';

      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      try {
        const outcome = await runSwapTx(pool, txCtx, async (c) => {
          const hintRes = await c.query<{
            booking_id: string;
            original_assignment_id: string;
            replacement_worker_id: string;
            standby_claim_id: string | null;
          }>(
            `SELECT booking_id, original_assignment_id, replacement_worker_id, standby_claim_id
               FROM atithi_product_v1.worker_swap_requests
              WHERE tenant_id = $1 AND id = $2::uuid`,
            [principal.tenantId, swapId]
          );
          if (hintRes.rows.length === 0) {
            return { kind: 'NOT_FOUND' as const };
          }
          const hint = hintRes.rows[0];
          const origHint = await c.query<{ worker_id: string }>(
            `SELECT worker_id FROM atithi_product_v1.assignments WHERE tenant_id = $1 AND id = $2::uuid`,
            [principal.tenantId, String(hint.original_assignment_id)]
          );
          const hintWorkerIds = [
            String(hint.replacement_worker_id).toLowerCase(),
            ...(origHint.rows[0]?.worker_id ? [String(origHint.rows[0].worker_id).toLowerCase()] : []),
          ];

          const locked = await lockSwapResourcesInOrder(c, {
            tenantId: principal.tenantId,
            bookingId: String(hint.booking_id).toLowerCase(),
            hintWorkerIds,
            hintPoolId: null,
            hintClaimId: hint.standby_claim_id ? String(hint.standby_claim_id).toLowerCase() : null,
            originalAssignmentId: String(hint.original_assignment_id).toLowerCase(),
            includeQrGrants: false,
          });

          const swap = locked.swapRows.find((r) => String(r.id).toLowerCase() === swapId);
          if (!swap) {
            return { kind: 'NOT_FOUND' as const };
          }
          const repWorker = locked.workersById.get(String(swap.replacement_worker_id).toLowerCase()) ?? null;
          if (!repWorker || repWorker.user_id !== principal.userId) {
            return { kind: 'FORBIDDEN' as const, detail: 'Only the named replacement worker may decide this swap offer' };
          }
          if (String(swap.requested_by_user_id).toLowerCase() === principal.userId) {
            return { kind: 'MAKER_CHECKER_REQUIRED' as const };
          }

          const curStatus = String(swap.status) as SwapRequestStatus;
          if (curStatus !== 'REQUESTED' && curStatus !== 'OFFERED') {
            return { kind: 'INVALID_STATE_TRANSITION' as const };
          }

          const expIso = toIsoStringOrNull(swap.expires_at_text);
          if (!expIso || nowMs > Date.parse(expIso)) {
            return { kind: 'CONSENT_EXPIRED' as const };
          }
          if (Number(swap.row_version) !== parsed.data.expectedRowVersion) {
            return { kind: 'STALE_VERSION' as const };
          }

          const nextStatus: SwapRequestStatus = decision === 'CONSENT' ? 'CONSENTED' : 'REJECTED';
          const updRes = await c.query(
            `UPDATE atithi_product_v1.worker_swap_requests
                SET status = $3,
                    decided_by_user_id = $4,
                    consented_at = CASE WHEN $3 = 'CONSENTED' THEN $5::timestamptz ELSE NULL END,
                    row_version = row_version + 1,
                    updated_at = $5::timestamptz
              WHERE tenant_id = $1 AND id = $2::uuid AND row_version = $6
              RETURNING id, tenant_id, booking_id, original_assignment_id, standby_claim_id,
                        replacement_worker_id, replacement_assignment_id, requested_by_user_id,
                        decided_by_user_id, consented_at::text AS consented_at_text,
                        reason, status, expected_booking_version, expected_assignment_version,
                        row_version, expires_at::text AS expires_at_text,
                        created_at::text AS created_at_text, updated_at::text AS updated_at_text`,
            [principal.tenantId, swapId, nextStatus, principal.userId, nowIso, parsed.data.expectedRowVersion]
          );
          if (updRes.rows.length === 0) {
            return { kind: 'STALE_VERSION' as const };
          }

          await c.query(
            `INSERT INTO atithi_product_v1.audit_events
               (tenant_id, id, actor_id, action, target_type, target_id, metadata_json)
             VALUES ($1, $2, $3, $4, 'worker_swap_request', $5, $6::jsonb)`,
            [
              principal.tenantId,
              crypto.randomUUID(),
              principal.userId,
              nextStatus === 'CONSENTED' ? 'SWAP_CONSENTED' : 'SWAP_REJECTED',
              swapId,
              JSON.stringify({
                bookingId: String(swap.booking_id),
                originalAssignmentId: String(swap.original_assignment_id),
                replacementWorkerId: String(swap.replacement_worker_id),
                decision,
              }),
            ]
          );

          const originalAsgConsent = locked.bookingAssignments.find(
            (a) => String(a.id).toLowerCase() === String(swap.original_assignment_id).toLowerCase()
          );
          return {
            kind: 'OK' as const,
            item: formatSwapRequestRow(updRes.rows[0], {
              principal,
              nowMs,
              replacementWorkerUserId: repWorker.user_id,
              replacementWorkerName: repWorker.display_name,
              bookingTitle: locked.booking?.title ?? null,
              roleCode: locked.booking?.role_code ?? null,
              startsAt: locked.booking?.starts_at_text ?? null,
              endsAt: locked.booking?.ends_at_text ?? null,
              seatNo: originalAsgConsent ? Number(originalAsgConsent.seat_no) : null,
            }),
          };
        });

        if (outcome.kind === 'NOT_FOUND') {
          sendErr(res, 404, 'NOT_FOUND', 'Swap request not found in tenant');
        } else if (outcome.kind === 'FORBIDDEN') {
          sendErr(res, 403, 'FORBIDDEN', outcome.detail);
        } else if (outcome.kind === 'MAKER_CHECKER_REQUIRED') {
          sendErr(res, 403, 'MAKER_CHECKER_REQUIRED', 'Requester cannot consent to their own swap request');
        } else if (outcome.kind === 'CONSENT_EXPIRED') {
          sendErr(res, 409, 'CONSENT_EXPIRED', 'Swap request consent window has expired');
        } else if (outcome.kind === 'STALE_VERSION') {
          sendErr(res, 409, 'STALE_VERSION', 'Swap request version changed; refresh and retry');
        } else if (outcome.kind === 'INVALID_STATE_TRANSITION') {
          sendErr(res, 409, 'INVALID_STATE_TRANSITION', 'Swap request is no longer awaiting worker consent');
        } else {
          sendOk(res, 200, { item: outcome.item });
        }
      } catch (err) {
        const mapped = mapPgError(err);
        sendErr(res, mapped.status, mapped.code, mapped.error);
      }
      return true;
    }

    // 4b. /apply — AGENCY or ADMIN atomic replacement execution
    if (action === 'apply') {
      if (principal.role !== 'AGENCY' && principal.role !== 'ADMIN') {
        sendErr(res, 403, 'FORBIDDEN', 'Only agencies or admins may apply consented swap replacements');
        return true;
      }
      const parsed = applySwapRequestSchema.safeParse(bodyRes.value);
      if (!parsed.success) {
        sendErr(res, 400, 'VALIDATION_FAILED', 'Positive integer expectedRowVersion is required');
        return true;
      }
      const input = parsed.data;

      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      try {
        const outcome = await runSwapTx(pool, txCtx, async (c) => {
          const hintRes = await c.query<{
            booking_id: string;
            original_assignment_id: string;
            replacement_worker_id: string;
            standby_claim_id: string | null;
          }>(
            `SELECT booking_id, original_assignment_id, replacement_worker_id, standby_claim_id
               FROM atithi_product_v1.worker_swap_requests
              WHERE tenant_id = $1 AND id = $2::uuid`,
            [principal.tenantId, swapId]
          );
          if (hintRes.rows.length === 0) {
            return { kind: 'NOT_FOUND' as const };
          }
          const hint = hintRes.rows[0];
          const origHint = await c.query<{ worker_id: string }>(
            `SELECT worker_id FROM atithi_product_v1.assignments WHERE tenant_id = $1 AND id = $2::uuid`,
            [principal.tenantId, String(hint.original_assignment_id)]
          );
          let resolvedPoolId: string | null = null;
          if (hint.standby_claim_id) {
            const clHint = await c.query<{ standby_pool_id: string }>(
              `SELECT standby_pool_id FROM atithi_product_v1.standby_claims WHERE tenant_id = $1 AND id = $2::uuid`,
              [principal.tenantId, String(hint.standby_claim_id)]
            );
            resolvedPoolId = clHint.rows[0]?.standby_pool_id
              ? String(clHint.rows[0].standby_pool_id).toLowerCase()
              : null;
          }

          const hintWorkerIds = [
            String(hint.replacement_worker_id).toLowerCase(),
            ...(origHint.rows[0]?.worker_id ? [String(origHint.rows[0].worker_id).toLowerCase()] : []),
          ];

          const locked = await lockSwapResourcesInOrder(c, {
            tenantId: principal.tenantId,
            bookingId: String(hint.booking_id).toLowerCase(),
            hintWorkerIds,
            hintPoolId: resolvedPoolId,
            hintClaimId: hint.standby_claim_id ? String(hint.standby_claim_id).toLowerCase() : null,
            originalAssignmentId: String(hint.original_assignment_id).toLowerCase(),
            includeQrGrants: true,
          });

          const swap = locked.swapRows.find((r) => String(r.id).toLowerCase() === swapId);
          if (!swap) {
            return { kind: 'NOT_FOUND' as const };
          }

          const originalAsgId = String(swap.original_assignment_id).toLowerCase();
          const repWorkerId = String(swap.replacement_worker_id).toLowerCase();
          const originalAsg = locked.bookingAssignments.find(
            (a) => String(a.id).toLowerCase() === originalAsgId
          );
          const originalWorker = originalAsg
            ? locked.workersById.get(String(originalAsg.worker_id).toLowerCase()) ?? null
            : null;
          const repWorker = locked.workersById.get(repWorkerId) ?? null;

          if (principal.role === 'AGENCY') {
            if (!originalWorker || originalWorker.agency_id !== principal.userId) {
              return { kind: 'FORBIDDEN' as const, detail: 'Agency does not own original worker assignment' };
            }
            if (!repWorker || repWorker.agency_id !== principal.userId) {
              return { kind: 'FORBIDDEN' as const, detail: 'Agency does not own replacement worker' };
            }
          }

          const swapStatus = String(swap.status) as SwapRequestStatus;
          if (swapStatus === 'REQUESTED' || swapStatus === 'OFFERED') {
            return { kind: 'WORKER_CONSENT_REQUIRED' as const };
          }
          if (swapStatus !== 'CONSENTED' || !swap.consented_at_text) {
            return { kind: 'INVALID_STATE_TRANSITION' as const };
          }

          const expIso = toIsoStringOrNull(swap.expires_at_text);
          if (!expIso || nowMs > Date.parse(expIso)) {
            return { kind: 'CONSENT_EXPIRED' as const };
          }
          if (Number(swap.row_version) !== input.expectedRowVersion) {
            return { kind: 'STALE_VERSION' as const };
          }

          if (!locked.booking) {
            return { kind: 'NOT_FOUND' as const };
          }
          if (locked.booking.status === 'CLOSED' || locked.booking.status === 'CANCELLED') {
            return { kind: 'BOOKING_TERMINAL' as const };
          }
          const expectedBookingVer =
            input.expectedBookingVersion ?? Number(swap.expected_booking_version);
          if (Number(locked.booking.row_version) !== expectedBookingVer) {
            return { kind: 'STALE_VERSION' as const };
          }

          if (!originalAsg) {
            return { kind: 'ASSIGNMENT_NOT_FOUND' as const };
          }
          if (originalAsg.has_attendance) {
            return { kind: 'ATTENDANCE_RECORDED_LOCKED' as const };
          }
          if (originalAsg.status !== 'OFFERED' && originalAsg.status !== 'ACCEPTED') {
            return { kind: 'ASSIGNMENT_NOT_REPLACEABLE' as const };
          }
          const expectedAsgVer =
            input.expectedAssignmentVersion ?? Number(swap.expected_assignment_version);
          if (Number(originalAsg.row_version) !== expectedAsgVer) {
            return { kind: 'STALE_VERSION' as const };
          }

          if (!repWorker || !repWorker.active || !repWorker.verified || !repWorker.agency_id || !repWorker.user_id) {
            return { kind: 'WORKER_NOT_ELIGIBLE' as const };
          }

          // Ensure replacement worker does not already occupy another active seat on this booking
          const alreadyOnBooking = locked.bookingAssignments.some((a) => {
            if (String(a.id).toLowerCase() === originalAsgId) return false;
            if (a.status !== 'OFFERED' && a.status !== 'ACCEPTED') return false;
            const aWorker = locked.workersById.get(String(a.worker_id).toLowerCase());
            return (
              String(a.worker_id).toLowerCase() === repWorker.id ||
              (repWorker.user_id !== null && aWorker?.user_id === repWorker.user_id)
            );
          });
          if (alreadyOnBooking) {
            return { kind: 'DUPLICATE_WORKER_IN_BOOKING' as const };
          }

          // Precheck overlap across other bookings (GiST excl_assignment_worker_overlap also backs this atomically)
          const overlaps = await hasOtherOverlappingAssignment(c, {
            tenantId: principal.tenantId,
            bookingId: String(locked.booking.id).toLowerCase(),
            workerId: repWorker.id,
            workerUserId: repWorker.user_id,
            workerPhoneHash: repWorker.phone_hash,
            startsAt: locked.booking.starts_at_text,
            endsAt: locked.booking.ends_at_text,
          });
          if (overlaps) {
            return { kind: 'SCHEDULE_OVERLAP' as const };
          }

          // Step 9 action: expire unconsumed QR grants belonging to original assignment
          const qrExpireRes = await c.query(
            `UPDATE atithi_product_v1.qr_grants
                SET expires_at = LEAST(expires_at, $3::timestamptz)
              WHERE tenant_id = $1
                AND assignment_id = $2::uuid
                AND consumed_at IS NULL
                AND expires_at > $3::timestamptz`,
            [principal.tenantId, originalAsgId, nowIso]
          );
          const expiredQrGrantsCount = Number(qrExpireRes.rowCount ?? 0);

          // CAS mark original assignment REPLACED (releases unique active seat & schedule_blocks)
          const replOrigRes = await c.query(
            `UPDATE atithi_product_v1.assignments
                SET status = 'REPLACED',
                    schedule_blocks = false,
                    row_version = row_version + 1
              WHERE tenant_id = $1
                AND id = $2::uuid
                AND row_version = $3
                AND status IN ('OFFERED', 'ACCEPTED')
              RETURNING id`,
            [principal.tenantId, originalAsgId, Number(originalAsg.row_version)]
          );
          if (replOrigRes.rows.length === 0) {
            return { kind: 'STALE_VERSION' as const };
          }

          // Insert replacement assignment on exact same seat_no with replaces_id link
          const newAsgId = crypto.randomUUID();
          const insAsgRes = await c.query(
            `INSERT INTO atithi_product_v1.assignments (
               tenant_id, id, booking_id, seat_no, worker_id, status, replaces_id, row_version
             )
             VALUES ($1, $2, $3, $4, $5, 'ACCEPTED', $6, 1)
             RETURNING id, tenant_id, booking_id, seat_no, worker_id, status, replaces_id, row_version,
                       scheduled_start_at::text AS scheduled_start_at_text,
                       scheduled_end_at::text AS scheduled_end_at_text,
                       schedule_worker_key, schedule_blocks, created_at::text AS created_at_text`,
            [
              principal.tenantId,
              newAsgId,
              String(locked.booking.id).toLowerCase(),
              Number(originalAsg.seat_no),
              repWorker.id,
              originalAsgId,
            ]
          );
          const newAsg = insAsgRes.rows[0] as Record<string, unknown>;

          // Update linked standby_claims version & mark agency_standby_pool ASSIGNED
          if (swap.standby_claim_id) {
            const claimId = String(swap.standby_claim_id).toLowerCase();
            await c.query(
              `UPDATE atithi_product_v1.standby_claims
                  SET row_version = row_version + 1
                WHERE tenant_id = $1 AND id = $2::uuid`,
              [principal.tenantId, claimId]
            );
            const clRow = locked.claimRows.find((r) => r.id === claimId);
            if (clRow) {
              await c.query(
                `UPDATE atithi_product_v1.agency_standby_pool
                    SET availability_status = 'ASSIGNED',
                        swap_reason = $3,
                        updated_at = $4::timestamptz
                  WHERE tenant_id = $1 AND id = $2::uuid`,
                [principal.tenantId, clRow.standby_pool_id, String(swap.reason).slice(0, 200), nowIso]
              );
            }
          } else {
            await c.query(
              `UPDATE atithi_product_v1.agency_standby_pool
                  SET availability_status = 'ASSIGNED',
                      swap_reason = $3,
                      updated_at = $4::timestamptz
                WHERE tenant_id = $1 AND worker_id = $2::uuid AND availability_status = 'READY'`,
              [principal.tenantId, repWorker.id, String(swap.reason).slice(0, 200), nowIso]
            );
          }

          // Mark swap request APPLIED (preserve decided_by_user_id from consenting worker for Maker != Checker)
          const updSwapRes = await c.query(
            `UPDATE atithi_product_v1.worker_swap_requests
                SET status = 'APPLIED',
                    replacement_assignment_id = $3,
                    row_version = row_version + 1,
                    updated_at = $4::timestamptz
              WHERE tenant_id = $1
                AND id = $2::uuid
                AND row_version = $5
                AND status = 'CONSENTED'
              RETURNING id, tenant_id, booking_id, original_assignment_id, standby_claim_id,
                        replacement_worker_id, replacement_assignment_id, requested_by_user_id,
                        decided_by_user_id, consented_at::text AS consented_at_text,
                        reason, status, expected_booking_version, expected_assignment_version,
                        row_version, expires_at::text AS expires_at_text,
                        created_at::text AS created_at_text, updated_at::text AS updated_at_text`,
            [principal.tenantId, swapId, newAsgId, nowIso, Number(swap.row_version)]
          );
          if (updSwapRes.rows.length === 0) {
            return { kind: 'STALE_VERSION' as const };
          }

          // Bump bookings.row_version
          const bUpd = await c.query<{ row_version: number }>(
            `UPDATE atithi_product_v1.bookings
                SET row_version = row_version + 1
              WHERE tenant_id = $1 AND id = $2::uuid
              RETURNING row_version`,
            [principal.tenantId, String(locked.booking.id).toLowerCase()]
          );

          await c.query(
            `INSERT INTO atithi_product_v1.audit_events
               (tenant_id, id, actor_id, action, target_type, target_id, metadata_json)
             VALUES ($1, $2, $3, 'SWAP_APPLIED', 'worker_swap_request', $4, $5::jsonb)`,
            [
              principal.tenantId,
              crypto.randomUUID(),
              principal.userId,
              swapId,
              JSON.stringify({
                bookingId: String(locked.booking.id).toLowerCase(),
                originalAssignmentId: originalAsgId,
                replacementAssignmentId: newAsgId,
                originalWorkerId: String(originalAsg.worker_id).toLowerCase(),
                replacementWorkerId: repWorker.id,
                standbyClaimId: swap.standby_claim_id ? String(swap.standby_claim_id).toLowerCase() : null,
                appliedByUserId: principal.userId,
                expiredQrGrantsCount,
                workerFeePaise: 0,
                reason: String(swap.reason),
              }),
            ]
          );

          return {
            kind: 'OK' as const,
            item: formatSwapRequestRow(updSwapRes.rows[0], {
              principal,
              nowMs,
              replacementWorkerUserId: repWorker.user_id,
              replacementWorkerName: repWorker.display_name,
              bookingTitle: locked.booking.title ?? null,
              roleCode: locked.booking.role_code ?? null,
              startsAt: locked.booking.starts_at_text,
              endsAt: locked.booking.ends_at_text,
              seatNo: Number(originalAsg.seat_no),
            }),
            replacementAssignment: {
              id: String(newAsg.id),
              tenantId: String(newAsg.tenant_id),
              bookingId: String(newAsg.booking_id),
              seatNo: Number(newAsg.seat_no),
              workerId: String(newAsg.worker_id),
              status: String(newAsg.status),
              replacesId: newAsg.replaces_id ? String(newAsg.replaces_id) : null,
              rowVersion: Number(newAsg.row_version),
              workerFeePaise: 0 as const,
              createdAt: toIsoStringOrNull(newAsg.created_at_text) ?? nowIso,
            },
            bookingRowVersion: Number(bUpd.rows[0]?.row_version ?? Number(locked.booking.row_version) + 1),
            expiredQrGrantsCount,
          };
        });

        if (outcome.kind === 'NOT_FOUND') {
          sendErr(res, 404, 'NOT_FOUND', 'Swap request or booking not found in tenant');
        } else if (outcome.kind === 'ASSIGNMENT_NOT_FOUND') {
          sendErr(res, 404, 'ASSIGNMENT_NOT_FOUND', 'Original assignment not found in booking');
        } else if (outcome.kind === 'FORBIDDEN') {
          sendErr(res, 403, 'FORBIDDEN', outcome.detail);
        } else if (outcome.kind === 'WORKER_CONSENT_REQUIRED') {
          sendErr(res, 409, 'WORKER_CONSENT_REQUIRED', 'Incoming worker must explicitly consent before replacement can be applied');
        } else if (outcome.kind === 'CONSENT_EXPIRED') {
          sendErr(res, 409, 'CONSENT_EXPIRED', 'Swap request consent window has expired');
        } else if (outcome.kind === 'STALE_VERSION') {
          sendErr(res, 409, 'STALE_VERSION', 'Swap, booking, or assignment version changed; refresh and retry');
        } else if (outcome.kind === 'BOOKING_TERMINAL') {
          sendErr(res, 409, 'BOOKING_TERMINAL', 'Cannot apply replacement on a closed or cancelled booking');
        } else if (outcome.kind === 'ATTENDANCE_RECORDED_LOCKED') {
          sendErr(res, 409, 'ATTENDANCE_RECORDED_LOCKED', 'Cannot replace an assignment that already has attendance recorded');
        } else if (outcome.kind === 'ASSIGNMENT_NOT_REPLACEABLE') {
          sendErr(res, 409, 'ASSIGNMENT_NOT_REPLACEABLE', 'Original assignment is no longer replaceable');
        } else if (outcome.kind === 'WORKER_NOT_ELIGIBLE') {
          sendErr(res, 409, 'WORKER_NOT_ELIGIBLE', 'Replacement worker is no longer eligible');
        } else if (outcome.kind === 'DUPLICATE_WORKER_IN_BOOKING') {
          sendErr(res, 409, 'DUPLICATE_WORKER_IN_BOOKING', 'Replacement worker already holds an active seat on this booking');
        } else if (outcome.kind === 'SCHEDULE_OVERLAP') {
          sendErr(res, 409, 'SCHEDULE_OVERLAP', 'Replacement worker already has an overlapping scheduled assignment');
        } else if (outcome.kind === 'INVALID_STATE_TRANSITION') {
          sendErr(res, 409, 'INVALID_STATE_TRANSITION', 'Swap request cannot be applied from its current state');
        } else {
          sendOk(res, 200, {
            item: outcome.item,
            replacementAssignment: outcome.replacementAssignment,
            bookingRowVersion: outcome.bookingRowVersion,
            expiredQrGrantsCount: outcome.expiredQrGrantsCount,
          });
        }
      } catch (err) {
        const mapped = mapPgError(err);
        sendErr(res, mapped.status, mapped.code, mapped.error);
      }
      return true;
    }

    // 4c. /cancel — AGENCY own or ADMIN
    if (principal.role !== 'AGENCY' && principal.role !== 'ADMIN') {
      sendErr(res, 403, 'FORBIDDEN', 'Only agencies or admins may cancel swap requests');
      return true;
    }
    const parsed = cancelSwapRequestSchema.safeParse(bodyRes.value);
    if (!parsed.success) {
      sendErr(res, 400, 'VALIDATION_FAILED', 'Positive integer expectedRowVersion is required');
      return true;
    }
    let cancelReason = 'Cancelled by authorized operator';
    if (parsed.data.reason !== undefined) {
      const reasonCheck = validateSafeReason(parsed.data.reason);
      if (!reasonCheck.ok) {
        sendErr(res, 400, reasonCheck.code, reasonCheck.error);
        return true;
      }
      cancelReason = reasonCheck.reason;
    }

    const pool = await requireSafePool(res, ctx);
    if (!pool) return true;

    try {
      const outcome = await runSwapTx(pool, txCtx, async (c) => {
        const hintRes = await c.query<{
          booking_id: string;
          original_assignment_id: string;
          replacement_worker_id: string;
          standby_claim_id: string | null;
        }>(
          `SELECT booking_id, original_assignment_id, replacement_worker_id, standby_claim_id
             FROM atithi_product_v1.worker_swap_requests
            WHERE tenant_id = $1 AND id = $2::uuid`,
          [principal.tenantId, swapId]
        );
        if (hintRes.rows.length === 0) {
          return { kind: 'NOT_FOUND' as const };
        }
        const hint = hintRes.rows[0];
        const origHint = await c.query<{ worker_id: string }>(
          `SELECT worker_id FROM atithi_product_v1.assignments WHERE tenant_id = $1 AND id = $2::uuid`,
          [principal.tenantId, String(hint.original_assignment_id)]
        );
        const hintWorkerIds = [
          String(hint.replacement_worker_id).toLowerCase(),
          ...(origHint.rows[0]?.worker_id ? [String(origHint.rows[0].worker_id).toLowerCase()] : []),
        ];

        const locked = await lockSwapResourcesInOrder(c, {
          tenantId: principal.tenantId,
          bookingId: String(hint.booking_id).toLowerCase(),
          hintWorkerIds,
          hintPoolId: null,
          hintClaimId: hint.standby_claim_id ? String(hint.standby_claim_id).toLowerCase() : null,
          originalAssignmentId: String(hint.original_assignment_id).toLowerCase(),
          includeQrGrants: false,
        });

        const swap = locked.swapRows.find((r) => String(r.id).toLowerCase() === swapId);
        if (!swap) {
          return { kind: 'NOT_FOUND' as const };
        }

        const originalAsg = locked.bookingAssignments.find(
          (a) => String(a.id).toLowerCase() === String(swap.original_assignment_id).toLowerCase()
        );
        const originalWorker = originalAsg
          ? locked.workersById.get(String(originalAsg.worker_id).toLowerCase()) ?? null
          : null;
        const repWorker = locked.workersById.get(String(swap.replacement_worker_id).toLowerCase()) ?? null;

        if (principal.role === 'AGENCY') {
          const owns =
            String(swap.requested_by_user_id).toLowerCase() === principal.userId ||
            originalWorker?.agency_id === principal.userId ||
            repWorker?.agency_id === principal.userId;
          if (!owns) {
            return { kind: 'FORBIDDEN' as const };
          }
        }

        const curStatus = String(swap.status) as SwapRequestStatus;
        if (!ALLOWED_SWAP_TRANSITIONS[curStatus].has('CANCELLED')) {
          return { kind: 'INVALID_STATE_TRANSITION' as const };
        }
        if (Number(swap.row_version) !== parsed.data.expectedRowVersion) {
          return { kind: 'STALE_VERSION' as const };
        }

        // Preserve chk_worker_swap_requests_maker_checker (decided_by_user_id IS NULL OR decided_by_user_id <> requested_by_user_id)
        const nextDecidedBy =
          principal.userId !== String(swap.requested_by_user_id).toLowerCase()
            ? principal.userId
            : swap.decided_by_user_id
              ? String(swap.decided_by_user_id).toLowerCase()
              : null;

        const updRes = await c.query(
          `UPDATE atithi_product_v1.worker_swap_requests
              SET status = 'CANCELLED',
                  decided_by_user_id = $3,
                  row_version = row_version + 1,
                  updated_at = $4::timestamptz
            WHERE tenant_id = $1 AND id = $2::uuid AND row_version = $5
            RETURNING id, tenant_id, booking_id, original_assignment_id, standby_claim_id,
                      replacement_worker_id, replacement_assignment_id, requested_by_user_id,
                      decided_by_user_id, consented_at::text AS consented_at_text,
                      reason, status, expected_booking_version, expected_assignment_version,
                      row_version, expires_at::text AS expires_at_text,
                      created_at::text AS created_at_text, updated_at::text AS updated_at_text`,
          [principal.tenantId, swapId, nextDecidedBy, nowIso, parsed.data.expectedRowVersion]
        );
        if (updRes.rows.length === 0) {
          return { kind: 'STALE_VERSION' as const };
        }

        await c.query(
          `INSERT INTO atithi_product_v1.audit_events
             (tenant_id, id, actor_id, action, target_type, target_id, metadata_json)
           VALUES ($1, $2, $3, 'SWAP_CANCELLED', 'worker_swap_request', $4, $5::jsonb)`,
          [
            principal.tenantId,
            crypto.randomUUID(),
            principal.userId,
            swapId,
            JSON.stringify({
              bookingId: String(swap.booking_id),
              previousStatus: curStatus,
              reason: cancelReason,
            }),
          ]
        );

        return {
          kind: 'OK' as const,
          item: formatSwapRequestRow(updRes.rows[0], {
            principal,
            nowMs,
            replacementWorkerUserId: repWorker?.user_id ?? null,
            replacementWorkerName: repWorker?.display_name ?? null,
            bookingTitle: locked.booking?.title ?? null,
            roleCode: locked.booking?.role_code ?? null,
            startsAt: locked.booking?.starts_at_text ?? null,
            endsAt: locked.booking?.ends_at_text ?? null,
            seatNo: originalAsg ? Number(originalAsg.seat_no) : null,
          }),
        };
      });

      if (outcome.kind === 'NOT_FOUND') {
        sendErr(res, 404, 'NOT_FOUND', 'Swap request not found in tenant');
      } else if (outcome.kind === 'FORBIDDEN') {
        sendErr(res, 403, 'FORBIDDEN', 'Agency does not own this swap request');
      } else if (outcome.kind === 'STALE_VERSION') {
        sendErr(res, 409, 'STALE_VERSION', 'Swap request version changed; refresh and retry');
      } else if (outcome.kind === 'INVALID_STATE_TRANSITION') {
        sendErr(res, 409, 'INVALID_STATE_TRANSITION', 'Swap request cannot be cancelled from its current status');
      } else {
        sendOk(res, 200, { item: outcome.item });
      }
    } catch (err) {
      const mapped = mapPgError(err);
      sendErr(res, mapped.status, mapped.code, mapped.error);
    }
    return true;
  }

  // ── 5. POST /api/v1/quotes & POST /api/v1/bookings/:id/quotes ─────────────
  if (isQuotesRoot || bookingQuotesMatch) {
    if (method !== 'POST') {
      setMethodAllowHeader(res, ['POST']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only POST is allowed for quote submission');
      return true;
    }
    if (principal.role !== 'AGENCY' && principal.role !== 'ADMIN') {
      sendErr(res, 403, 'FORBIDDEN', 'Only agencies or admins may submit shift quotes');
      return true;
    }

    const rawIdemKey = getHeaderSingle(req, 'idempotency-key')?.trim() ?? '';
    if (!rawIdemKey) {
      sendErr(res, 400, 'IDEMPOTENCY_KEY_REQUIRED', 'Idempotency-Key header is required');
      return true;
    }
    if (rawIdemKey.length > 128 || CONTROL_CHARS_REGEX.test(rawIdemKey)) {
      sendErr(res, 400, 'INVALID_IDEMPOTENCY_KEY', 'Idempotency-Key must be 1..128 safe characters');
      return true;
    }

    let pathBookingId: string | null = null;
    if (bookingQuotesMatch) {
      if (!STRICT_UUID_REGEX.test(bookingQuotesMatch[1])) {
        sendErr(res, 400, 'INVALID_ID', 'Booking ID must be a valid UUID');
        return true;
      }
      pathBookingId = bookingQuotesMatch[1].toLowerCase();
    }

    const bodyRes = await readJsonBody(req);
    if (!bodyRes.ok) {
      sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
      return true;
    }
    const parsed = submitQuoteSchema.safeParse(bodyRes.value);
    if (!parsed.success) {
      sendErr(res, 400, 'VALIDATION_FAILED', 'Invalid shift quote payload');
      return true;
    }
    const input = parsed.data;

    const targetBookingId = pathBookingId ?? (input.bookingId ? input.bookingId.toLowerCase() : '');
    if (!targetBookingId) {
      sendErr(res, 400, 'BOOKING_ID_REQUIRED', 'bookingId is required');
      return true;
    }
    if (pathBookingId && input.bookingId && input.bookingId.toLowerCase() !== pathBookingId) {
      sendErr(res, 400, 'BOOKING_ID_MISMATCH', 'Body bookingId does not match URL booking ID');
      return true;
    }

    // AGENCY actor derives agency_user_id from verified session; reject any spoofed agencyUserId
    if (principal.role === 'AGENCY' && input.agencyUserId && input.agencyUserId.toLowerCase() !== principal.userId) {
      sendErr(res, 403, 'FORBIDDEN', 'Agency cannot submit quotes on behalf of another agency');
      return true;
    }
    const targetAgencyUserId =
      principal.role === 'AGENCY' ? principal.userId : (input.agencyUserId?.toLowerCase() ?? '');
    if (!targetAgencyUserId) {
      sendErr(res, 400, 'AGENCY_REQUIRED', 'agencyUserId is required when admin submits a quote');
      return true;
    }

    const cleanNotes =
      input.notes === undefined || input.notes === null ? null : input.notes.trim() || null;
    if (cleanNotes !== null && (containsObviousRawPii(cleanNotes) || EXACT_GPS_PAIR_REGEX.test(cleanNotes))) {
      sendErr(res, 400, 'NOTES_CONTAIN_PII', 'Notes must not contain raw PII or exact GPS coordinates');
      return true;
    }

    const validUntilIso = input.validUntil ? parseIsoTimestamp(input.validUntil)!.iso : null;
    const fingerprint = computeQuoteRequestFingerprint({
      bookingId: targetBookingId,
      agencyUserId: targetAgencyUserId,
      quotedRatePaise: input.quotedRatePaise,
      headcount: input.headcount,
      validUntil: validUntilIso,
      notes: cleanNotes,
    });
    const operation = 'POST /api/v1/quotes';

    const pool = await requireSafePool(res, ctx);
    if (!pool) return true;

    try {
      const outcome = await withTenantTx(pool, txCtx, async (c) => {
        // Serialize concurrent retries sharing the same idempotency key
        await c.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [
          `quote-idem|${principal.tenantId}|${principal.userId}|${rawIdemKey}`,
        ]);

        const idemRes = await c.query<{
          request_fingerprint: string;
          response_status: number;
          response_body: Record<string, unknown>;
        }>(
          `SELECT request_fingerprint, response_status, response_body
             FROM atithi_product_v1.idempotency_keys
            WHERE tenant_id = $1 AND actor_id = $2 AND operation = $3 AND idempotency_key = $4`,
          [principal.tenantId, principal.userId, operation, rawIdemKey]
        );
        if (idemRes.rows.length > 0) {
          const rec = idemRes.rows[0];
          if (String(rec.request_fingerprint) !== fingerprint) {
            return { kind: 'IDEMPOTENCY_CONFLICT' as const };
          }
          return {
            kind: 'REPLAY' as const,
            payload: rec.response_body,
          };
        }

        if (principal.role === 'ADMIN') {
          const agRes = await c.query<{ role: string; active: boolean }>(
            `SELECT role, active FROM atithi_product_v1.users WHERE tenant_id = $1 AND id = $2::uuid LIMIT 1`,
            [principal.tenantId, targetAgencyUserId]
          );
          const ag = agRes.rows[0];
          if (!ag || ag.role !== 'AGENCY' || !ag.active) {
            return { kind: 'AGENCY_NOT_FOUND' as const };
          }
        }

        // Step 1: bookings FOR UPDATE
        const bRes = await c.query<{
          id: string;
          headcount: number;
          status: string;
        }>(
          `SELECT id, headcount, status
             FROM atithi_product_v1.bookings
            WHERE tenant_id = $1 AND id = $2::uuid
            FOR UPDATE`,
          [principal.tenantId, targetBookingId]
        );
        if (bRes.rows.length === 0) {
          return { kind: 'BOOKING_NOT_FOUND' as const };
        }
        const booking = bRes.rows[0];
        if (booking.status === 'CLOSED' || booking.status === 'CANCELLED') {
          return { kind: 'BOOKING_TERMINAL' as const };
        }

        // Step 2: shift_quotes FOR UPDATE
        const qRes = await c.query<{
          id: string;
          agency_user_id: string;
          headcount: number;
          status: string;
        }>(
          `SELECT id, agency_user_id, headcount, status
             FROM atithi_product_v1.shift_quotes
            WHERE tenant_id = $1 AND booking_id = $2::uuid
            ORDER BY id
            FOR UPDATE`,
          [principal.tenantId, targetBookingId]
        );

        let acceptedHeadcount = 0;
        for (const existing of qRes.rows) {
          const st = String(existing.status);
          const sameAgency = String(existing.agency_user_id).toLowerCase() === targetAgencyUserId;
          if (sameAgency && (st === 'DRAFT' || st === 'SENT' || st === 'ACCEPTED')) {
            return { kind: 'DUPLICATE_ACTIVE_QUOTE' as const };
          }
          if (st === 'ACCEPTED') {
            acceptedHeadcount += Number(existing.headcount);
          }
        }

        const bookingHeadcount = Number(booking.headcount);
        if (input.headcount > bookingHeadcount || acceptedHeadcount + input.headcount > bookingHeadcount) {
          return { kind: 'BOOKING_OVERSUBSCRIBED' as const };
        }

        const quoteId = crypto.randomUUID();
        const insQ = await c.query(
          `INSERT INTO atithi_product_v1.shift_quotes (
             id, tenant_id, booking_id, agency_user_id, quoted_rate_paise,
             headcount, status, valid_until, notes, row_version, created_at, updated_at
           )
           VALUES ($1, $2, $3, $4, $5, $6, 'SENT', $7::timestamptz, $8, 1, $9::timestamptz, $9::timestamptz)
           RETURNING id, tenant_id, booking_id, agency_user_id, quoted_rate_paise, headcount,
                     status, valid_until::text AS valid_until_text, notes, row_version,
                     created_at::text AS created_at_text, updated_at::text AS updated_at_text`,
          [
            quoteId,
            principal.tenantId,
            targetBookingId,
            targetAgencyUserId,
            input.quotedRatePaise,
            input.headcount,
            validUntilIso,
            cleanNotes,
            nowIso,
          ]
        );
        const item = formatQuoteRow(insQ.rows[0]);
        const responseBody = { ok: true, item };

        await c.query(
          `INSERT INTO atithi_product_v1.audit_events
             (tenant_id, id, actor_id, action, target_type, target_id, metadata_json)
           VALUES ($1, $2, $3, 'QUOTE_SUBMITTED', 'shift_quote', $4, $5::jsonb)`,
          [
            principal.tenantId,
            crypto.randomUUID(),
            principal.userId,
            quoteId,
            JSON.stringify({
              bookingId: targetBookingId,
              agencyUserId: targetAgencyUserId,
              headcount: input.headcount,
              quotedRatePaise: input.quotedRatePaise,
            }),
          ]
        );

        await c.query(
          `INSERT INTO atithi_product_v1.idempotency_keys
             (tenant_id, actor_id, operation, idempotency_key, request_fingerprint, response_status, response_body)
           VALUES ($1, $2, $3, $4, $5, 201, $6::jsonb)`,
          [
            principal.tenantId,
            principal.userId,
            operation,
            rawIdemKey,
            fingerprint,
            JSON.stringify(responseBody),
          ]
        );

        return { kind: 'CREATED' as const, item };
      });

      if (outcome.kind === 'IDEMPOTENCY_CONFLICT') {
        sendErr(res, 409, 'IDEMPOTENCY_CONFLICT', 'Idempotency-Key was reused with a different payload');
      } else if (outcome.kind === 'REPLAY') {
        const storedItem =
          outcome.payload && typeof outcome.payload === 'object' && 'item' in outcome.payload
            ? (outcome.payload as { item: unknown }).item
            : outcome.payload;
        sendOk(res, 200, { item: storedItem, idempotentReplay: true });
      } else if (outcome.kind === 'AGENCY_NOT_FOUND') {
        sendErr(res, 404, 'AGENCY_NOT_FOUND', 'Target agency user not found or inactive in tenant');
      } else if (outcome.kind === 'BOOKING_NOT_FOUND') {
        sendErr(res, 404, 'BOOKING_NOT_FOUND', 'Booking not found in tenant');
      } else if (outcome.kind === 'BOOKING_TERMINAL') {
        sendErr(res, 409, 'BOOKING_TERMINAL', 'Cannot submit quote for a closed or cancelled booking');
      } else if (outcome.kind === 'DUPLICATE_ACTIVE_QUOTE') {
        sendErr(res, 409, 'DUPLICATE_ACTIVE_QUOTE', 'Agency already has an active quote on this booking');
      } else if (outcome.kind === 'BOOKING_OVERSUBSCRIBED') {
        sendErr(res, 409, 'BOOKING_OVERSUBSCRIBED', 'Quoted headcount exceeds remaining booking capacity');
      } else {
        sendOk(res, 201, { item: outcome.item });
      }
    } catch (err) {
      const mapped = mapPgError(err);
      sendErr(res, mapped.status, mapped.code, mapped.error);
    }
    return true;
  }

  return false;
}
