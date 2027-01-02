/**
 * AtithiOps V14.60 — Wave I Disputes, Recovery Split 55/45, Arbitration SLA & Worker Appeals
 * (`/api/v1/disputes/*`)
 *
 * Security & Compliance Guarantees:
 *   - Durable product session ONLY (`verifyProductSessionToken` + `isSessionActive`); else 401.
 *   - 60s TTL restricted DB role guard (`!rolsuper && !rolbypassrls` -> 503 DB_ROLE_UNSAFE).
 *   - Forced-RLS tenant-scoped transactions (`withTenantTx`).
 *   - ₹0 worker fee forever (`workerFeeDeductionPaise` != 0 -> 400 WORKER_FEE_FORBIDDEN + DB CHECK).
 *   - Deterministic integer paise 55/45 split (`buyerPaise + agencyPaise === claimedPaise`, `workerPaise: 0`).
 *   - Append-only `dispute_events` timeline; NO DELETE endpoints.
 *   - Optimistic locking (`row_version`) -> `409 VERSION_CONFLICT`; terminal states -> `409 CASE_CLOSED` / `409 APPEAL_CLOSED`.
 *   - `created_at::text` preserves PG16 microsecond precision in keyset cursors.
 *   - SQLSTATE `22007` mapped to `400 INVALID_CURSOR` strictly inside cursor-bearing list queries.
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
  authenticateProductRequest,
  type ProductApiContext,
  type ProductRole,
} from './productApi';
import { containsObviousRawPii } from './waveBApi';
import { setMethodAllowHeader } from './v4MethodAllowHeader';

const WAVE_I_PREFIX = '/api/v1/disputes/';
const MAX_BODY_BYTES = 16 * 1024;
const CONTROL_CHARS_REGEX = /[\u0000-\u001F\u007F]/;
const EMAIL_REGEX = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const EXACT_GPS_PAIR_REGEX = /-?\d{1,3}\.\d{3,}\s*,\s*-?\d{1,3}\.\d{3,}/;
const SHA256_LOWER_HEX_REGEX = /^[0-9a-f]{64}$/;
const MAX_CLAIMED_PAISE = 100_000_000;
const SLA_WINDOW_HOURS = 72;

export const WAVE_I_DB_ROLE_CACHE_TTL_MS = 60_000;

export const DISPUTE_KINDS = ['SHORTFALL', 'ATTENDANCE', 'QUALITY', 'INVOICE', 'OTHER'] as const;
export type DisputeKind = (typeof DISPUTE_KINDS)[number];

export const DISPUTE_STATUSES = ['OPEN', 'UNDER_REVIEW', 'ARBITRATION', 'CLOSED'] as const;
export type DisputeStatus = (typeof DISPUTE_STATUSES)[number];

export const DISPUTE_EVENT_TYPES = ['OPENED', 'EVIDENCE_ATTACHED', 'ESCALATED', 'CLOSED'] as const;
export type DisputeEventType = (typeof DISPUTE_EVENT_TYPES)[number];

export const APPEAL_KINDS = ['RATING', 'PUNCTUALITY', 'NO_SHOW_FLAG'] as const;
export type AppealKind = (typeof APPEAL_KINDS)[number];

export const APPEAL_STATUSES = ['SUBMITTED', 'UNDER_REVIEW', 'UPHELD', 'DISMISSED'] as const;
export type AppealStatus = (typeof APPEAL_STATUSES)[number];

export interface RecoverySplitResult {
  claimedPaise: number;
  disqualified: boolean;
  buyerPct: 55;
  agencyPct: 45;
  buyerPaise: number;
  agencyPaise: number;
  workerPaise: 0;
}

/**
 * Pure deterministic 55/45 recovery split in integer paise.
 * Guarantees `buyerPaise + agencyPaise === claimedPaise` when not disqualified,
 * `0 / 0 / 0` when disqualified under zero-fee rules, and `workerPaise === 0` ALWAYS.
 */
export function computeRecoverySplit5545(
  claimedPaise: number,
  disqualified: boolean
): RecoverySplitResult {
  if (!Number.isInteger(claimedPaise) || claimedPaise < 0 || claimedPaise > MAX_CLAIMED_PAISE) {
    throw new RangeError('claimedPaise must be a finite integer between 0 and 100000000');
  }
  if (disqualified) {
    return {
      claimedPaise,
      disqualified: true,
      buyerPct: 55,
      agencyPct: 45,
      buyerPaise: 0,
      agencyPaise: 0,
      workerPaise: 0,
    };
  }
  // Exact integer half-up rounding without floating-point drift
  const buyerPaise = Math.floor((claimedPaise * 55 + 50) / 100);
  const agencyPaise = claimedPaise - buyerPaise;
  return {
    claimedPaise,
    disqualified: false,
    buyerPct: 55,
    agencyPct: 45,
    buyerPaise,
    agencyPaise,
    workerPaise: 0,
  };
}

export interface WaveIApiContext {
  pool: QueryablePool | null;
  productApiCtx: ProductApiContext;
  txRole?: 'app_runtime';
}

interface WaveIPrincipal {
  userId: string;
  tenantId: string;
  role: ProductRole;
}

const verifiedRoleCache = new WeakMap<
  QueryablePool,
  { isSafe: boolean; checkedAtMs: number }
>();

export function clearWaveIRestrictedDbRoleCacheForPool(pool: QueryablePool): void {
  verifiedRoleCache.delete(pool);
}

export function containsWaveIPii(raw: string): boolean {
  return (
    containsObviousRawPii(raw) ||
    EMAIL_REGEX.test(raw) ||
    EXACT_GPS_PAIR_REGEX.test(raw)
  );
}

const uuidSchema = z.string().check(z.refine((v) => STRICT_UUID_REGEX.test(v)));
const sha256Schema = z.string().check(z.refine((v) => SHA256_LOWER_HEX_REGEX.test(v)));
const summarySchema = z.string().check(
  z.minLength(1),
  z.maxLength(300),
  z.refine((v) => v.trim().length > 0 && !CONTROL_CHARS_REGEX.test(v))
);
const optionalNoteSchema = z.string().check(
  z.maxLength(300),
  z.refine((v) => !CONTROL_CHARS_REGEX.test(v))
);

export const createCaseSchema = z.strictObject({
  bookingId: z.optional(z.nullable(uuidSchema)),
  disputeKind: z.enum(DISPUTE_KINDS),
  claimedPaise: z.number().check(z.int(), z.minimum(0), z.maximum(MAX_CLAIMED_PAISE)),
  workerFeeDeductionPaise: z.optional(
    z.number().check(
      z.refine((v) => {
        try {
          exactNonNegativeLegacyPaise(v);
          return true;
        } catch {
          return false;
        }
      })
    )
  ),
  disqualifiedZeroFee: z.optional(z.boolean()),
  evidenceSha256: z.optional(z.nullable(sha256Schema)),
  summary: summarySchema,
});

export const patchCaseSchema = z.strictObject({
  rowVersion: z.number().check(z.int(), z.minimum(1), z.maximum(1_000_000)),
  status: z.optional(z.enum(DISPUTE_STATUSES)),
  evidenceSha256: z.optional(z.nullable(sha256Schema)),
  disqualifiedZeroFee: z.optional(z.boolean()),
  workerFeeDeductionPaise: z.optional(
    z.number().check(
      z.refine((v) => {
        try {
          exactNonNegativeLegacyPaise(v);
          return true;
        } catch {
          return false;
        }
      })
    )
  ),
  note: z.optional(optionalNoteSchema),
});

const createAppealSchema = z.strictObject({
  bookingId: z.optional(z.nullable(uuidSchema)),
  appealKind: z.enum(APPEAL_KINDS),
  reason: summarySchema,
});

const patchAppealSchema = z.strictObject({
  rowVersion: z.number().check(z.int(), z.minimum(1), z.maximum(1_000_000)),
  status: z.enum(['UNDER_REVIEW', 'UPHELD', 'DISMISSED']),
  resolutionNote: z.optional(z.nullable(optionalNoteSchema)),
});

const CASE_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'created_at', pgType: 'timestamptz', defaultDir: 'desc' },
  slaDueAt: { sqlExpr: 'sla_due_at', pgType: 'timestamptz', defaultDir: 'asc' },
  status: { sqlExpr: 'status', pgType: 'text', defaultDir: 'asc' },
};

const APPEAL_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'created_at', pgType: 'timestamptz', defaultDir: 'desc' },
  status: { sqlExpr: 'status', pgType: 'text', defaultDir: 'asc' },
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

async function resolveProductPrincipal(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: WaveIApiContext
): Promise<WaveIPrincipal | null> {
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
    sendErr(res, 401, 'UNAUTHORIZED', auth.reason ?? 'Verified product session required');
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
  if (cached && now - cached.checkedAtMs < WAVE_I_DB_ROLE_CACHE_TTL_MS) {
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
          console.warn(`[waveIApi] DB role check ROLLBACK failed code=${safeCode}`);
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
  ctx: WaveIApiContext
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
  if (pgCode === '23514' || pgCode === '22P02') {
    return { status: 400, code: 'INVALID_INPUT', error: 'Input violates database validation rules' };
  }
  if (pgCode === '23503') {
    return { status: 400, code: 'FOREIGN_KEY_VIOLATION', error: 'Referenced record not found in tenant' };
  }
  if (pgCode === '23505') {
    return { status: 409, code: 'CONFLICT', error: 'Record already exists' };
  }
  if (pgCode === '42501') {
    return { status: 403, code: 'FORBIDDEN', error: 'Database permission denied' };
  }
  return { status: 500, code: 'INTERNAL_ERROR', error: 'Unable to complete database operation' };
}

function parseIsoTimestamp(val: unknown): string {
  if (val instanceof Date) return val.toISOString();
  return String(val ?? '');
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

function mapCaseRow(row: Record<string, unknown>) {
  const claimedPaise = exactNonNegativeLegacyPaise(row.claimed_paise);
  const disqualifiedZeroFee = Boolean(row.disqualified_zero_fee);
  const split = computeRecoverySplit5545(claimedPaise, disqualifiedZeroFee);
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    bookingId: row.booking_id ? String(row.booking_id) : null,
    openedByUserId: String(row.opened_by_user_id),
    disputeKind: String(row.dispute_kind) as DisputeKind,
    status: String(row.status) as DisputeStatus,
    claimedPaise,
    workerFeeDeductionPaise: exactNonNegativeLegacyPaise(row.worker_fee_deduction_paise),
    disqualifiedZeroFee,
    recoverySplitBuyerPct: Number(row.recovery_split_buyer_pct),
    recoverySplitAgencyPct: Number(row.recovery_split_agency_pct),
    evidenceSha256: row.evidence_sha256 ? String(row.evidence_sha256) : null,
    summary: String(row.summary),
    slaDueAt: parseIsoTimestamp(row.sla_due_at),
    rowVersion: Number(row.row_version),
    createdAt: parseIsoTimestamp(row.created_at),
    updatedAt: parseIsoTimestamp(row.updated_at),
    split,
  };
}

function mapEventRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    disputeId: String(row.dispute_id),
    actorUserId: String(row.actor_user_id),
    eventType: String(row.event_type) as DisputeEventType,
    note: String(row.note ?? ''),
    createdAt: parseIsoTimestamp(row.created_at),
  };
}

function mapAppealRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    workerUserId: String(row.worker_user_id),
    bookingId: row.booking_id ? String(row.booking_id) : null,
    appealKind: String(row.appeal_kind) as AppealKind,
    status: String(row.status) as AppealStatus,
    reason: String(row.reason),
    resolutionNote: row.resolution_note ? String(row.resolution_note) : null,
    rowVersion: Number(row.row_version),
    createdAt: parseIsoTimestamp(row.created_at),
    updatedAt: parseIsoTimestamp(row.updated_at),
  };
}

function isNonZeroWorkerFeeInput(raw: Record<string, unknown>): boolean {
  if (!Object.prototype.hasOwnProperty.call(raw, 'workerFeeDeductionPaise')) return false;
  const val = raw.workerFeeDeductionPaise;
  if (val === undefined || val === null) return false;
  return val !== 0;
}

export async function handleWaveIRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: WaveIApiContext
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
  const isWaveIPath =
    pathname === '/api/v1/disputes/cases' ||
    pathname.startsWith('/api/v1/disputes/cases/') ||
    pathname === '/api/v1/disputes/appeals' ||
    pathname.startsWith('/api/v1/disputes/appeals/');
  if (!isWaveIPath) {
    return false;
  }

  const principal = await resolveProductPrincipal(req, res, ctx);
  if (!principal) {
    return true;
  }

  const subPath = pathname.slice(WAVE_I_PREFIX.length);
  const segments = subPath.split('/').filter(Boolean);
  const seg0 = segments[0];
  const seg1 = segments[1];
  const seg2 = segments[2];

  const txCtx = {
    tenantId: principal.tenantId,
    ...(ctx.txRole ? { role: ctx.txRole } : {}),
  };

  try {
    // ── /api/v1/disputes/cases ───────────────────────────────────────────
    if (seg0 === 'cases') {
      if (principal.role === 'WORKER') {
        sendErr(res, 403, 'FORBIDDEN', 'Workers cannot access buyer/agency dispute cases; use worker appeals');
        return true;
      }

      // GET / POST /api/v1/disputes/cases
      if (seg1 === undefined) {
        if (method === 'GET') {
          const keyset = parseKeysetParams(parsedUrl.searchParams, CASE_SORT_ALLOWLIST, 'createdAt');
          if (!keyset.ok) {
            sendErr(res, 400, keyset.code, keyset.error);
            return true;
          }
          const statusFilter = parsedUrl.searchParams.get('status')?.trim() || '';
          if (statusFilter && !(DISPUTE_STATUSES as readonly string[]).includes(statusFilter)) {
            sendErr(res, 400, 'INVALID_STATUS', 'Unsupported dispute status filter');
            return true;
          }
          const kindFilter = parsedUrl.searchParams.get('kind')?.trim() || '';
          if (kindFilter && !(DISPUTE_KINDS as readonly string[]).includes(kindFilter)) {
            sendErr(res, 400, 'INVALID_KIND', 'Unsupported dispute kind filter');
            return true;
          }

          const pool = await requireSafePool(res, ctx);
          if (!pool) return true;

          const rows = await runKeysetQuery(keyset.params.cursor !== null, () =>
            withTenantTx(pool, txCtx, async (client) => {
              const params: unknown[] = [];
              const clauses: string[] = [];
              if (principal.role !== 'ADMIN') {
                params.push(principal.userId);
                clauses.push(`opened_by_user_id = $${params.length}`);
              }
              if (statusFilter) {
                params.push(statusFilter);
                clauses.push(`status = $${params.length}`);
              }
              if (kindFilter) {
                params.push(kindFilter);
                clauses.push(`dispute_kind = $${params.length}`);
              }
              const ks = buildKeysetClause(keyset.params, 'id', params.length + 1);
              params.push(...ks.values, keyset.params.limit + 1);
              const wherePrefix = clauses.length > 0 ? `${clauses.join(' AND ')} AND ` : '';
              const q = await client.query(
                `SELECT id, tenant_id, booking_id, opened_by_user_id, dispute_kind, status,
                        claimed_paise, worker_fee_deduction_paise, disqualified_zero_fee,
                        recovery_split_buyer_pct, recovery_split_agency_pct, evidence_sha256,
                        summary, sla_due_at, sla_due_at::text AS sla_due_at_cursor,
                        row_version, created_at, created_at::text AS created_at_cursor, updated_at
                 FROM atithi_product_v1.dispute_cases
                 WHERE ${wherePrefix}${ks.predicateSql}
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
                  status: 'status',
                }),
                String(page[page.length - 1].id)
              )
            : null;
          sendOk(res, 200, { items: page.map(mapCaseRow), nextCursor });
          return true;
        }

        if (method === 'POST') {
          const bodyRes = await readJsonBody(req);
          if (!bodyRes.ok) {
            sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
            return true;
          }
          if (isNonZeroWorkerFeeInput(bodyRes.value)) {
            sendErr(
              res,
              400,
              'WORKER_FEE_FORBIDDEN',
              'Worker fee deductions are permanently forbidden (₹0 worker fee forever)'
            );
            return true;
          }
          const parsed = createCaseSchema.safeParse(bodyRes.value);
          if (!parsed.success) {
            sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid dispute case payload');
            return true;
          }
          const input = parsed.data;
          if (input.disqualifiedZeroFee === true && principal.role !== 'ADMIN') {
            sendErr(
              res,
              403,
              'FORBIDDEN',
              'Only ADMIN can set zero-fee disqualification when opening a dispute'
            );
            return true;
          }
          if (input.disqualifiedZeroFee === true) {
            sendErr(
              res,
              403,
              'MAKER_CHECKER_REQUIRED',
              'Maker != Checker: zero-fee disqualification cannot be self-approved when opening a dispute'
            );
            return true;
          }
          const cleanSummary = input.summary.trim();
          if (containsWaveIPii(cleanSummary)) {
            sendErr(res, 400, 'SUMMARY_CONTAINS_PII', 'summary must not contain raw PII or exact GPS coordinates');
            return true;
          }

          const pool = await requireSafePool(res, ctx);
          if (!pool) return true;

          const row = await withTenantTx(pool, txCtx, async (client) => {
            const caseId = crypto.randomUUID();
            const bookingId = input.bookingId ? input.bookingId.toLowerCase() : null;
            const evidenceSha = input.evidenceSha256 ?? null;
            const disqualified = input.disqualifiedZeroFee === true;

            const ins = await client.query(
              `INSERT INTO atithi_product_v1.dispute_cases
                 (id, tenant_id, booking_id, opened_by_user_id, dispute_kind, status,
                  claimed_paise, worker_fee_deduction_paise, disqualified_zero_fee,
                  recovery_split_buyer_pct, recovery_split_agency_pct, evidence_sha256,
                  summary, sla_due_at, row_version)
               VALUES ($1, $2, $3, $4, $5, 'OPEN', $6, 0, $7, 55, 45, $8, $9, now() + interval '${SLA_WINDOW_HOURS} hours', 1)
               RETURNING id, tenant_id, booking_id, opened_by_user_id, dispute_kind, status,
                         claimed_paise, worker_fee_deduction_paise, disqualified_zero_fee,
                         recovery_split_buyer_pct, recovery_split_agency_pct, evidence_sha256,
                         summary, sla_due_at, row_version, created_at, updated_at`,
              [
                caseId,
                principal.tenantId,
                bookingId,
                principal.userId,
                input.disputeKind,
                input.claimedPaise,
                disqualified,
                evidenceSha,
                cleanSummary,
              ]
            );
            await client.query(
              `INSERT INTO atithi_product_v1.dispute_events
                 (id, tenant_id, dispute_id, actor_user_id, event_type, note)
               VALUES ($1, $2, $3, $4, 'OPENED', $5)`,
              [
                crypto.randomUUID(),
                principal.tenantId,
                caseId,
                principal.userId,
                evidenceSha ? 'Dispute opened with SHA-256 evidence digest' : 'Dispute opened',
              ]
            );
            return ins.rows[0];
          });

          sendOk(res, 201, mapCaseRow(row));
          return true;
        }

        setMethodAllowHeader(res, ['GET', 'POST']); // RFC 9110 15.5.6
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
        return true;
      }

      if (!STRICT_UUID_REGEX.test(seg1)) {
        sendErr(res, 400, 'INVALID_ID', 'Invalid dispute case UUID');
        return true;
      }
      const caseId = seg1.toLowerCase();

      // PATCH /api/v1/disputes/cases/:id
      if (seg2 === undefined) {
        if (method !== 'PATCH') {
          setMethodAllowHeader(res, ['PATCH']); // RFC 9110 15.5.6
          sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
          return true;
        }
        const bodyRes = await readJsonBody(req);
        if (!bodyRes.ok) {
          sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
          return true;
        }
        if (isNonZeroWorkerFeeInput(bodyRes.value)) {
          sendErr(
            res,
            400,
            'WORKER_FEE_FORBIDDEN',
            'Worker fee deductions are permanently forbidden (₹0 worker fee forever)'
          );
          return true;
        }
        const parsed = patchCaseSchema.safeParse(bodyRes.value);
        if (!parsed.success) {
          sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid dispute update payload');
          return true;
        }
        const input = parsed.data;
        const cleanNote = input.note !== undefined ? input.note.trim() : '';
        if (cleanNote && containsWaveIPii(cleanNote)) {
          sendErr(res, 400, 'NOTE_CONTAINS_PII', 'note must not contain raw PII or exact GPS coordinates');
          return true;
        }
        if (
          principal.role !== 'ADMIN' &&
          (input.status === 'ARBITRATION' ||
            input.status === 'CLOSED' ||
            input.disqualifiedZeroFee !== undefined)
        ) {
          sendErr(
            res,
            403,
            'FORBIDDEN',
            'Only ADMIN can escalate to ARBITRATION, close disputes, or toggle zero-fee disqualification'
          );
          return true;
        }

        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const txRes = await withTenantTx(pool, txCtx, async (client) => {
          const curParams: unknown[] = [caseId];
          let ownerSql = '';
          if (principal.role !== 'ADMIN') {
            curParams.push(principal.userId);
            ownerSql = ` AND opened_by_user_id = $${curParams.length}`;
          }
          const curQ = await client.query(
            `SELECT id, opened_by_user_id, status, evidence_sha256, disqualified_zero_fee, row_version
             FROM atithi_product_v1.dispute_cases
             WHERE id = $1${ownerSql}
             FOR UPDATE`,
            curParams
          );
          if (curQ.rows.length === 0) return { kind: 'not_found' as const };
          const cur = curQ.rows[0];
          const curStatus = String(cur.status) as DisputeStatus;
          if (curStatus === 'CLOSED') {
            return { kind: 'closed' as const };
          }
          if (Number(cur.row_version) !== input.rowVersion) {
            return { kind: 'version_conflict' as const };
          }
          const openedByUserId = String(cur.opened_by_user_id).toLowerCase();
          if (
            (input.status === 'CLOSED' || input.disqualifiedZeroFee !== undefined) &&
            openedByUserId === principal.userId.toLowerCase()
          ) {
            return { kind: 'maker_checker_required' as const };
          }

          const nextStatus = input.status ?? curStatus;
          const nextEvidence =
            input.evidenceSha256 !== undefined
              ? input.evidenceSha256
              : cur.evidence_sha256
                ? String(cur.evidence_sha256)
                : null;
          const nextDisqualified =
            input.disqualifiedZeroFee !== undefined
              ? input.disqualifiedZeroFee
              : Boolean(cur.disqualified_zero_fee);

          const updQ = await client.query(
            `UPDATE atithi_product_v1.dispute_cases
             SET status = $1,
                 evidence_sha256 = $2,
                 disqualified_zero_fee = $3,
                 row_version = row_version + 1,
                 updated_at = now()
             WHERE id = $4 AND row_version = $5
             RETURNING id, tenant_id, booking_id, opened_by_user_id, dispute_kind, status,
                       claimed_paise, worker_fee_deduction_paise, disqualified_zero_fee,
                       recovery_split_buyer_pct, recovery_split_agency_pct, evidence_sha256,
                       summary, sla_due_at, row_version, created_at, updated_at`,
            [nextStatus, nextEvidence, nextDisqualified, caseId, input.rowVersion]
          );
          if (updQ.rows.length === 0) {
            return { kind: 'version_conflict' as const };
          }

          let eventType: DisputeEventType;
          if (nextStatus === 'CLOSED') {
            eventType = 'CLOSED';
          } else if (nextStatus === 'ARBITRATION' && curStatus !== 'ARBITRATION') {
            eventType = 'ESCALATED';
          } else if (input.evidenceSha256 !== undefined) {
            eventType = 'EVIDENCE_ATTACHED';
          } else {
            eventType = 'ESCALATED';
          }

          await client.query(
            `INSERT INTO atithi_product_v1.dispute_events
               (id, tenant_id, dispute_id, actor_user_id, event_type, note)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [
              crypto.randomUUID(),
              principal.tenantId,
              caseId,
              principal.userId,
              eventType,
              cleanNote || `Dispute updated (${nextStatus})`,
            ]
          );
          return { kind: 'ok' as const, row: updQ.rows[0] };
        });

        if (txRes.kind === 'not_found') {
          sendErr(res, 404, 'NOT_FOUND', 'Dispute case not found');
          return true;
        }
        if (txRes.kind === 'closed') {
          sendErr(res, 409, 'CASE_CLOSED', 'Closed dispute cases are terminal and cannot be modified');
          return true;
        }
        if (txRes.kind === 'version_conflict') {
          sendErr(res, 409, 'VERSION_CONFLICT', 'Dispute case was modified concurrently');
          return true;
        }
        if (txRes.kind === 'maker_checker_required') {
          sendErr(
            res,
            403,
            'MAKER_CHECKER_REQUIRED',
            'Maker != Checker: requester cannot approve zero-fee disqualification or manually close their own dispute'
          );
          return true;
        }
        sendOk(res, 200, mapCaseRow(txRes.row));
        return true;
      }

      // GET /api/v1/disputes/cases/:id/events
      if (seg2 === 'events' && segments.length === 3) {
        if (method !== 'GET') {
          setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
          sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
          return true;
        }
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const out = await withTenantTx(pool, txCtx, async (client) => {
          const checkParams: unknown[] = [caseId];
          let ownerSql = '';
          if (principal.role !== 'ADMIN') {
            checkParams.push(principal.userId);
            ownerSql = ` AND opened_by_user_id = $${checkParams.length}`;
          }
          const exists = await client.query(
            `SELECT id FROM atithi_product_v1.dispute_cases WHERE id = $1${ownerSql} LIMIT 1`,
            checkParams
          );
          if (exists.rows.length === 0) return null;
          const evQ = await client.query(
            `SELECT id, tenant_id, dispute_id, actor_user_id, event_type, note, created_at
             FROM atithi_product_v1.dispute_events
             WHERE dispute_id = $1
             ORDER BY created_at ASC, id ASC`,
            [caseId]
          );
          return evQ.rows;
        });

        if (!out) {
          sendErr(res, 404, 'NOT_FOUND', 'Dispute case not found');
          return true;
        }
        sendOk(res, 200, { items: out.map(mapEventRow) });
        return true;
      }

      // GET /api/v1/disputes/cases/:id/split
      if (seg2 === 'split' && segments.length === 3) {
        if (method !== 'GET') {
          setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
          sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
          return true;
        }
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const caseRow = await withTenantTx(pool, txCtx, async (client) => {
          const params: unknown[] = [caseId];
          let ownerSql = '';
          if (principal.role !== 'ADMIN') {
            params.push(principal.userId);
            ownerSql = ` AND opened_by_user_id = $${params.length}`;
          }
          const q = await client.query(
            `SELECT id, status, claimed_paise, worker_fee_deduction_paise, disqualified_zero_fee
             FROM atithi_product_v1.dispute_cases
             WHERE id = $1${ownerSql}
             LIMIT 1`,
            params
          );
          return q.rows[0] ?? null;
        });

        if (!caseRow) {
          sendErr(res, 404, 'NOT_FOUND', 'Dispute case not found');
          return true;
        }
        const split = computeRecoverySplit5545(
          exactNonNegativeLegacyPaise(caseRow.claimed_paise),
          Boolean(caseRow.disqualified_zero_fee)
        );
        sendOk(res, 200, {
          caseId: String(caseRow.id),
          status: String(caseRow.status) as DisputeStatus,
          disqualifiedZeroFee: Boolean(caseRow.disqualified_zero_fee),
          workerFeeDeductionPaise: exactNonNegativeLegacyPaise(caseRow.worker_fee_deduction_paise),
          ...split,
        });
        return true;
      }

      sendErr(res, 404, 'NOT_FOUND', 'Dispute route not found');
      return true;
    }

    // ── /api/v1/disputes/appeals ─────────────────────────────────────────
    if (seg0 === 'appeals') {
      if (principal.role !== 'WORKER' && principal.role !== 'ADMIN') {
        sendErr(res, 403, 'FORBIDDEN', 'Worker appeals are restricted to WORKER and ADMIN roles');
        return true;
      }

      if (seg1 === undefined) {
        if (method === 'GET') {
          const keyset = parseKeysetParams(parsedUrl.searchParams, APPEAL_SORT_ALLOWLIST, 'createdAt');
          if (!keyset.ok) {
            sendErr(res, 400, keyset.code, keyset.error);
            return true;
          }
          const statusFilter = parsedUrl.searchParams.get('status')?.trim() || '';
          if (statusFilter && !(APPEAL_STATUSES as readonly string[]).includes(statusFilter)) {
            sendErr(res, 400, 'INVALID_STATUS', 'Unsupported appeal status filter');
            return true;
          }

          const pool = await requireSafePool(res, ctx);
          if (!pool) return true;

          const rows = await runKeysetQuery(keyset.params.cursor !== null, () =>
            withTenantTx(pool, txCtx, async (client) => {
              const params: unknown[] = [];
              const clauses: string[] = [];
              if (principal.role === 'WORKER') {
                params.push(principal.userId);
                clauses.push(`worker_user_id = $${params.length}`);
              }
              if (statusFilter) {
                params.push(statusFilter);
                clauses.push(`status = $${params.length}`);
              }
              const ks = buildKeysetClause(keyset.params, 'id', params.length + 1);
              params.push(...ks.values, keyset.params.limit + 1);
              const wherePrefix = clauses.length > 0 ? `${clauses.join(' AND ')} AND ` : '';
              const q = await client.query(
                `SELECT id, tenant_id, worker_user_id, booking_id, appeal_kind, status,
                        reason, resolution_note, row_version,
                        created_at, created_at::text AS created_at_cursor, updated_at
                 FROM atithi_product_v1.worker_appeals
                 WHERE ${wherePrefix}${ks.predicateSql}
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
          sendOk(res, 200, { items: page.map(mapAppealRow), nextCursor });
          return true;
        }

        if (method === 'POST') {
          if (principal.role !== 'WORKER') {
            sendErr(res, 403, 'FORBIDDEN', 'Only WORKER role can submit worker fairness appeals');
            return true;
          }
          const bodyRes = await readJsonBody(req);
          if (!bodyRes.ok) {
            sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
            return true;
          }
          const parsed = createAppealSchema.safeParse(bodyRes.value);
          if (!parsed.success) {
            sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid worker appeal payload');
            return true;
          }
          const input = parsed.data;
          const cleanReason = input.reason.trim();
          if (containsWaveIPii(cleanReason)) {
            sendErr(res, 400, 'REASON_CONTAINS_PII', 'reason must not contain raw PII or exact GPS coordinates');
            return true;
          }

          const pool = await requireSafePool(res, ctx);
          if (!pool) return true;

          const row = await withTenantTx(pool, txCtx, async (client) => {
            const ins = await client.query(
              `INSERT INTO atithi_product_v1.worker_appeals
                 (id, tenant_id, worker_user_id, booking_id, appeal_kind, status, reason, row_version)
               VALUES ($1, $2, $3, $4, $5, 'SUBMITTED', $6, 1)
               RETURNING id, tenant_id, worker_user_id, booking_id, appeal_kind, status,
                         reason, resolution_note, row_version, created_at, updated_at`,
              [
                crypto.randomUUID(),
                principal.tenantId,
                principal.userId,
                input.bookingId ? input.bookingId.toLowerCase() : null,
                input.appealKind,
                cleanReason,
              ]
            );
            return ins.rows[0];
          });

          sendOk(res, 201, mapAppealRow(row));
          return true;
        }

        setMethodAllowHeader(res, ['GET', 'POST']); // RFC 9110 15.5.6
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
        return true;
      }

      // PATCH /api/v1/disputes/appeals/:id
      if (seg2 !== undefined) {
        sendErr(res, 404, 'NOT_FOUND', 'Appeal route not found');
        return true;
      }
      if (method !== 'PATCH') {
        setMethodAllowHeader(res, ['PATCH']); // RFC 9110 15.5.6
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
        return true;
      }
      if (principal.role !== 'ADMIN') {
        sendErr(res, 403, 'FORBIDDEN', 'Only ADMIN role can review or resolve worker appeals');
        return true;
      }
      if (!STRICT_UUID_REGEX.test(seg1)) {
        sendErr(res, 400, 'INVALID_ID', 'Invalid appeal UUID');
        return true;
      }
      const bodyRes = await readJsonBody(req);
      if (!bodyRes.ok) {
        sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
        return true;
      }
      const parsed = patchAppealSchema.safeParse(bodyRes.value);
      if (!parsed.success) {
        sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid appeal update payload');
        return true;
      }
      const input = parsed.data;
      const cleanNote =
        typeof input.resolutionNote === 'string' ? input.resolutionNote.trim() : null;
      if (cleanNote && containsWaveIPii(cleanNote)) {
        sendErr(
          res,
          400,
          'NOTE_CONTAINS_PII',
          'resolutionNote must not contain raw PII or exact GPS coordinates'
        );
        return true;
      }
      if (input.status === 'UPHELD' || input.status === 'DISMISSED') {
        sendErr(
          res,
          409,
          'USE_AUTHORITATIVE_SAFETY_ROUTE',
          'Terminal worker appeal decisions require POST /api/v1/safety/appeals/:id/propose and /:id/decide with Maker!=Checker, 5-minute MFA step-up, and safety audit ledger'
        );
        return true;
      }

      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const appealId = seg1.toLowerCase();
      const txRes = await withTenantTx(pool, txCtx, async (client) => {
        const curQ = await client.query(
          `SELECT id, status, resolution_note, row_version
           FROM atithi_product_v1.worker_appeals
           WHERE id = $1
           FOR UPDATE`,
          [appealId]
        );
        if (curQ.rows.length === 0) return { kind: 'not_found' as const };
        const cur = curQ.rows[0];
        const curStatus = String(cur.status) as AppealStatus;
        if (curStatus === 'UPHELD' || curStatus === 'DISMISSED') {
          return { kind: 'closed' as const };
        }
        if (Number(cur.row_version) !== input.rowVersion) {
          return { kind: 'version_conflict' as const };
        }
        const nextNote =
          input.resolutionNote !== undefined
            ? cleanNote
            : cur.resolution_note
              ? String(cur.resolution_note)
              : null;

        const updQ = await client.query(
          `UPDATE atithi_product_v1.worker_appeals
           SET status = $1,
               resolution_note = $2,
               row_version = row_version + 1,
               updated_at = now()
           WHERE id = $3 AND row_version = $4
           RETURNING id, tenant_id, worker_user_id, booking_id, appeal_kind, status,
                     reason, resolution_note, row_version, created_at, updated_at`,
          [input.status, nextNote, appealId, input.rowVersion]
        );
        if (updQ.rows.length === 0) {
          return { kind: 'version_conflict' as const };
        }
        return { kind: 'ok' as const, row: updQ.rows[0] };
      });

      if (txRes.kind === 'not_found') {
        sendErr(res, 404, 'NOT_FOUND', 'Worker appeal not found');
        return true;
      }
      if (txRes.kind === 'closed') {
        sendErr(res, 409, 'APPEAL_CLOSED', 'Resolved worker appeals are terminal and cannot be modified');
        return true;
      }
      if (txRes.kind === 'version_conflict') {
        sendErr(res, 409, 'VERSION_CONFLICT', 'Worker appeal was modified concurrently');
        return true;
      }
      sendOk(res, 200, mapAppealRow(txRes.row));
      return true;
    }

    sendErr(res, 404, 'NOT_FOUND', 'Dispute route not found');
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
