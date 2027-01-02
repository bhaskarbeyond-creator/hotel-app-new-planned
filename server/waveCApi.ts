/**
 * AtithiOps V14.53 — Wave C Hardened Marketplace Ops Router (`/api/v1/marketplace/*`)
 *
 * Security & Concurrency Guarantees:
 *   - Durable product session ONLY (`verifyProductSessionToken` + `isSessionActive`); else 401.
 *   - 60s TTL restricted DB role guard (`!rolsuper && !rolbypassrls` -> 503 DB_ROLE_UNSAFE).
 *   - Forced-RLS tenant-scoped transactions (`withTenantTx`).
 *   - Strict allowlist base64url keyset pagination (`server/keyset.ts`).
 *   - Atomic `pg_advisory_xact_lock` compliance verification (`409 COMPLIANCE_EXPIRED` if no valid IST-verified doc).
 *   - PG16 `EXCLUDE USING gist` cross-agency worker shift overlap (`23P01` -> `409 WORKER_SHIFT_CONFLICT`).
 *   - Partial unique standby claim index (`23505` -> `409 STANDBY_ALREADY_CLAIMED`).
 *   - All `DATE` reads cast with `::text` + local-calendar `parseIsoDate`.
 *   - Append-only `marketplace_audit_log` written inside each mutation transaction.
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
  computeEffectiveKycStatus,
  getIstIsoDate,
  parseIsoDate,
} from './pilotOpsApi';
import {
  authenticateProductRequest,
  type ProductApiContext,
  type ProductRole,
} from './productApi';
import { containsObviousRawPii } from './waveBApi';
import { setMethodAllowHeader } from './v4MethodAllowHeader';

const MARKETPLACE_PREFIX = '/api/v1/marketplace/';
const MAX_BODY_BYTES = 128 * 1024;
const CONTROL_CHARS_REGEX = /[\u0000-\u001F\u007F]/;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
export const MASKED_COMPLIANCE_REF_REGEX = /^[A-Z]{2,4}-[0-9A-F]{4,8}$/;
export const WAVE_C_DB_ROLE_CACHE_TTL_MS = 60_000;

export type QuoteStatus = 'DRAFT' | 'SENT' | 'ACCEPTED' | 'DECLINED' | 'EXPIRED';
export type ComplianceDocType =
  | 'FSSAI'
  | 'LABOUR_LICENSE'
  | 'GST_REG'
  | 'POLICE_VERIFICATION'
  | 'INSURANCE';
export type ComplianceDocStatus = 'PENDING' | 'VERIFIED' | 'REJECTED';
export type AssignmentStatus = 'ACTIVE' | 'CONFIRMED' | 'RELEASED' | 'CANCELLED';
export type StandbyClaimStatus = 'CLAIMED' | 'RELEASED';

export interface WaveCApiContext {
  pool: QueryablePool | null;
  productApiCtx: ProductApiContext;
  txRole?: 'app_runtime';
}

interface WaveCPrincipal {
  userId: string;
  tenantId: string;
  role: ProductRole;
}

const verifiedRoleCache = new WeakMap<
  QueryablePool,
  { isSafe: boolean; checkedAtMs: number }
>();

export function clearWaveCRestrictedDbRoleCacheForPool(pool: QueryablePool): void {
  verifiedRoleCache.delete(pool);
}

const uuidSchema = z.string().check(z.refine((v) => STRICT_UUID_REGEX.test(v)));

function isValidIsoDate(raw: string): boolean {
  if (!ISO_DATE_REGEX.test(raw)) return false;
  const [y, m, d] = raw.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function isValidIsoTimestamp(raw: string): boolean {
  const ms = Date.parse(raw);
  return Number.isFinite(ms);
}

const optionalNotesSchema = z.optional(
  z.nullable(
    z.string().check(
      z.maxLength(300),
      z.refine((v) => !CONTROL_CHARS_REGEX.test(v))
    )
  )
);

const quoteCreateSchema = z.strictObject({
  bookingId: uuidSchema,
  agencyUserId: z.optional(uuidSchema),
  quotedRatePaise: z.number().check(z.int(), z.minimum(1), z.maximum(1_000_000_000)),
  headcount: z.number().check(z.int(), z.minimum(1), z.maximum(10_000)),
  validUntil: z.optional(z.nullable(z.string().check(z.refine(isValidIsoTimestamp)))),
  notes: optionalNotesSchema,
});

const complianceDocCreateSchema = z.strictObject({
  agencyUserId: z.optional(uuidSchema),
  docType: z.enum(['FSSAI', 'LABOUR_LICENSE', 'GST_REG', 'POLICE_VERIFICATION', 'INSURANCE']),
  refMasked: z.string().check(z.refine((v) => MASKED_COMPLIANCE_REF_REGEX.test(v))),
  expiryDate: z.string().check(z.refine(isValidIsoDate)),
  status: z.optional(z.enum(['PENDING', 'VERIFIED', 'REJECTED'])),
});

const complianceDocReviewSchema = z.strictObject({
  decision: z.enum(['VERIFIED', 'REJECTED']),
  reviewNote: z.optional(
    z.nullable(
      z.string().check(
        z.maxLength(500),
        z.refine((v) => !CONTROL_CHARS_REGEX.test(v))
      )
    )
  ),
});

const assignmentCreateSchema = z.strictObject({
  bookingId: uuidSchema,
  agencyUserId: z.optional(uuidSchema),
  workerUserId: uuidSchema,
  shiftStart: z.string().check(z.refine(isValidIsoTimestamp)),
  shiftEnd: z.string().check(z.refine(isValidIsoTimestamp)),
  status: z.optional(z.enum(['ACTIVE', 'CONFIRMED'])),
});

const standbyClaimCreateSchema = z.strictObject({
  standbyPoolId: uuidSchema,
  bookingId: uuidSchema,
});

const QUOTES_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'q.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
  quotedRatePaise: { sqlExpr: 'q.quoted_rate_paise', pgType: 'bigint', defaultDir: 'desc' },
  status: { sqlExpr: 'q.status', pgType: 'text', defaultDir: 'asc' },
};

const COMPLIANCE_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'd.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
  expiryDate: { sqlExpr: 'd.expiry_date', pgType: 'date', defaultDir: 'asc' },
  docType: { sqlExpr: 'd.doc_type', pgType: 'text', defaultDir: 'asc' },
};

const ASSIGNMENTS_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'a.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
  shiftStart: { sqlExpr: 'a.shift_start', pgType: 'timestamptz', defaultDir: 'asc' },
  status: { sqlExpr: 'a.status', pgType: 'text', defaultDir: 'asc' },
};

const CLAIMS_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'c.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
  status: { sqlExpr: 'c.status', pgType: 'text', defaultDir: 'asc' },
};

const AUDIT_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'created_at', pgType: 'timestamptz', defaultDir: 'desc' },
  entityType: { sqlExpr: 'entity_type', pgType: 'text', defaultDir: 'asc' },
  action: { sqlExpr: 'action', pgType: 'text', defaultDir: 'asc' },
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
  ctx: WaveCApiContext
): Promise<WaveCPrincipal | null> {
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
  return { userId: auth.claims.sub, tenantId: auth.claims.tenantId, role: auth.claims.role };
}

async function ensureRestrictedDbRole(
  pool: QueryablePool,
  txRole?: 'app_runtime'
): Promise<'ok' | 'unsafe' | 'unavailable'> {
  const nowMs = Date.now();
  const cached = verifiedRoleCache.get(pool);
  if (cached && cached.isSafe && nowMs - cached.checkedAtMs < WAVE_C_DB_ROLE_CACHE_TTL_MS) {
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
          console.warn(`[wave-c-api] ensureRestrictedDbRole rollback failed code=${safeCode}`);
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
  ctx: WaveCApiContext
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
  if (pgCode === '23P01') {
    return {
      status: 409,
      code: 'WORKER_SHIFT_CONFLICT',
      error: 'Worker already has an overlapping active shift assignment',
    };
  }
  if (pgCode === '23505') {
    return {
      status: 409,
      code: 'STANDBY_ALREADY_CLAIMED',
      error: 'Standby pool member is already actively claimed',
    };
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

async function appendAuditLog(
  client: { query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> },
  entry: {
    tenantId: string;
    actorUserId: string;
    entityType: string;
    entityId: string;
    action: string;
    metadata?: Record<string, unknown>;
  }
): Promise<void> {
  await client.query(
    `INSERT INTO atithi_product_v1.marketplace_audit_log
       (id, tenant_id, actor_user_id, entity_type, entity_id, action, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [
      crypto.randomUUID(),
      entry.tenantId,
      entry.actorUserId,
      entry.entityType,
      entry.entityId,
      entry.action,
      JSON.stringify(entry.metadata ?? {}),
    ]
  );
}

/**
 * Checks whether an agency has at least one VERIFIED compliance doc valid on the current
 * `Asia/Kolkata` business date. Serializes concurrent reads/inserts via a tenant-scoped
 * transaction advisory lock (`pg_advisory_xact_lock`) because `app_runtime` holds
 * `SELECT, INSERT` only on `agency_compliance_docs` (no `UPDATE` privilege for `FOR UPDATE`).
 */
async function acquireAgencyComplianceLock(
  client: { query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> },
  tenantId: string,
  agencyUserId: string
): Promise<void> {
  await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
    `${tenantId}:${agencyUserId.toLowerCase()}`,
  ]);
}

async function hasValidIstComplianceDoc(
  client: { query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> },
  tenantId: string,
  agencyUserId: string,
  todayIst: string
): Promise<boolean> {
  await acquireAgencyComplianceLock(client, tenantId, agencyUserId);
  const q = await client.query(
    `SELECT d.id,
            COALESCE(r.decision, d.status) AS status,
            d.expiry_date::text AS expiry_date
     FROM atithi_product_v1.agency_compliance_docs d
     LEFT JOIN LATERAL (
       SELECT rev.decision
       FROM atithi_product_v1.agency_compliance_doc_reviews rev
       WHERE rev.tenant_id = d.tenant_id
         AND rev.doc_id = d.id
       ORDER BY rev.created_at DESC, rev.id DESC
       LIMIT 1
     ) r ON TRUE
     WHERE d.agency_user_id = $1`,
    [agencyUserId]
  );
  return q.rows.some((r) => {
    const status = String(r.review_decision ?? r.status);
    const exp = parseIsoDate(r.expiry_date);
    return status === 'VERIFIED' && isValidIsoDate(exp) && exp >= todayIst;
  });
}

/** Legacy v1 clients accept numeric paise. Never coerce an unchecked bigint. */
function checkedQuotePaiseString(raw: unknown): string {
  const text = typeof raw === 'number' && Number.isSafeInteger(raw) ? String(raw) : raw;
  if (typeof text !== 'string' || !/^[1-9][0-9]{0,9}$/.test(text) || BigInt(text) > 1_000_000_000n) {
    throw new RangeError('QUOTE_RATE_OUT_OF_RANGE');
  }
  return text;
}

export function checkedLegacyQuotePaise(raw: unknown): number { return Number(checkedQuotePaiseString(raw)); }

function mapQuoteRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    bookingId: String(row.booking_id),
    agencyUserId: String(row.agency_user_id),
    quotedRatePaise: checkedLegacyQuotePaise(row.quoted_rate_paise),
    headcount: Number(row.headcount),
    status: String(row.status) as QuoteStatus,
    validUntil: row.valid_until == null ? null : parseIsoTimestamp(row.valid_until),
    notes: row.notes == null ? null : String(row.notes),
    createdAt: parseIsoTimestamp(row.created_at),
    updatedAt: parseIsoTimestamp(row.updated_at),
  };
}

function mapComplianceDocRow(row: Record<string, unknown>, now: Date, role?: ProductRole) {
  const expiryDate = parseIsoDate(row.expiry_date);
  const storedStatus = String(row.status) as ComplianceDocStatus;
  const reviewDecision = row.review_decision == null ? null : (String(row.review_decision) as ComplianceDocStatus);
  const resolvedDecision = reviewDecision ?? storedStatus;
  const effectiveStatus = computeEffectiveKycStatus(
    resolvedDecision === 'VERIFIED' ? 'VERIFIED' : resolvedDecision === 'REJECTED' ? 'REJECTED' : 'PENDING',
    expiryDate,
    now
  );
  if (role === 'BUYER') {
    return {
      id: String(row.id),
      docType: String(row.doc_type) as ComplianceDocType,
      expiryDate,
      status: storedStatus,
      effectiveStatus,
    };
  }
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    agencyUserId: String(row.agency_user_id),
    ...(row.submitted_by_user_id != null
      ? { submittedByUserId: String(row.submitted_by_user_id) }
      : {}),
    docType: String(row.doc_type) as ComplianceDocType,
    refMasked: String(row.ref_masked),
    expiryDate,
    status: storedStatus,
    ...(reviewDecision ? { latestReviewDecision: reviewDecision } : {}),
    effectiveStatus,
    createdAt: parseIsoTimestamp(row.created_at),
  };
}

function mapAssignmentRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    bookingId: String(row.booking_id),
    agencyUserId: String(row.agency_user_id),
    workerUserId: String(row.worker_user_id),
    shiftStart: parseIsoTimestamp(row.shift_start),
    shiftEnd: parseIsoTimestamp(row.shift_end),
    status: String(row.status) as AssignmentStatus,
    createdAt: parseIsoTimestamp(row.created_at),
    updatedAt: parseIsoTimestamp(row.updated_at),
  };
}

function mapStandbyClaimRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    standbyPoolId: String(row.standby_pool_id),
    bookingId: String(row.booking_id),
    claimedByUserId: String(row.claimed_by_user_id),
    status: String(row.status) as StandbyClaimStatus,
    createdAt: parseIsoTimestamp(row.created_at),
  };
}

function mapAuditRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    actorUserId: String(row.actor_user_id),
    entityType: String(row.entity_type),
    entityId: String(row.entity_id),
    action: String(row.action),
    metadata:
      row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
        ? (row.metadata as Record<string, unknown>)
        : {},
    createdAt: parseIsoTimestamp(row.created_at),
  };
}

function cursorValueForRow(
  sortKey: string,
  row: Record<string, unknown>,
  map: Record<string, string>
): string {
  const col = map[sortKey] ?? 'created_at';
  const raw = row[col];
  if (raw instanceof Date) {
    throw new Error(`Timestamp cursor column "${col}" must be selected as ::text to preserve microseconds`);
  }
  return String(raw ?? '');
}

export async function handleWaveCRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: WaveCApiContext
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
  if (!pathname.startsWith(MARKETPLACE_PREFIX)) {
    return false;
  }

  const principal = await resolveProductPrincipal(req, res, ctx);
  if (!principal) {
    return true;
  }

  const quotedRateV2 = pathname === '/api/v1/marketplace/v2/quotes';
  const subPath = quotedRateV2 ? 'quotes' : pathname.slice(MARKETPLACE_PREFIX.length);
  if (quotedRateV2 && method !== 'GET') {
    setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
    sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Versioned quote projection is read-only');
    return true;
  }
  const segments = subPath.split('/').filter(Boolean);
  const resource = segments[0];
  const seg1 = segments[1];
  const seg2 = segments[2];

  const txCtx = {
    tenantId: principal.tenantId,
    ...(ctx.txRole ? { role: ctx.txRole } : {}),
  };

  try {
    // -----------------------------------------------------------------------
    // 1. /api/v1/marketplace/quotes (+ /:id/accept)
    // -----------------------------------------------------------------------
    if (resource === 'quotes' && seg1 === undefined) {
      if (principal.role === 'WORKER') {
        sendErr(res, 403, 'FORBIDDEN', 'Role not permitted to access shift quotes');
        return true;
      }

      if (method === 'GET') {
        const keyset = parseKeysetParams(parsedUrl.searchParams, QUOTES_SORT_ALLOWLIST, 'createdAt');
        if (!keyset.ok) {
          sendErr(res, 400, keyset.code, keyset.error);
          return true;
        }
        const statusFilter = parsedUrl.searchParams.get('status')?.trim().toUpperCase() || null;
        if (
          statusFilter &&
          !['DRAFT', 'SENT', 'ACCEPTED', 'DECLINED', 'EXPIRED'].includes(statusFilter)
        ) {
          sendErr(res, 400, 'INVALID_STATUS', 'Invalid quote status filter');
          return true;
        }

        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const rows = await runKeysetQuery(keyset.params.cursor !== null, () =>
          withTenantTx(pool, txCtx, async (client) => {
            let buyerPropertyId: string | null = null;
            if (principal.role === 'BUYER') {
              const uq = await client.query(
                `SELECT property_id FROM atithi_product_v1.users WHERE id = $1 LIMIT 1`,
                [principal.userId]
              );
              buyerPropertyId = uq.rows[0]?.property_id ? String(uq.rows[0].property_id) : null;
            }
            const params: unknown[] = [statusFilter];
            let scopeSql = 'TRUE';
            if (principal.role === 'AGENCY') {
              params.push(principal.userId);
              scopeSql = `q.agency_user_id = $${params.length}`;
            } else if (principal.role === 'BUYER') {
              params.push(principal.userId, buyerPropertyId);
              scopeSql = `(b.buyer_user_id = $${params.length - 1} OR ($${params.length}::uuid IS NOT NULL AND b.property_id = $${params.length}::uuid))`;
            }
            const ks = buildKeysetClause(keyset.params, 'q.id', params.length + 1);
            params.push(...ks.values, keyset.params.limit + 1);
            const q = await client.query(
              `SELECT q.id, q.tenant_id, q.booking_id, q.agency_user_id, q.quoted_rate_paise, q.headcount,
                      q.status, q.valid_until, q.notes, q.created_at, q.created_at::text AS created_at_cursor,
                      q.updated_at
               FROM atithi_product_v1.shift_quotes q
               JOIN atithi_product_v1.bookings b
                 ON b.tenant_id = q.tenant_id AND b.id = q.booking_id
               WHERE ($1::text IS NULL OR q.status = $1::text)
                 AND ${scopeSql}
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
                quotedRatePaise: 'quoted_rate_paise',
                status: 'status',
              }),
              String(page[page.length - 1].id)
            )
          : null;
        sendOk(res, 200, { items: quotedRateV2 ? page.map((row) => ({
          id: String(row.id), headcount: Number(row.headcount), status: String(row.status),
          quotedRatePaise: checkedQuotePaiseString(row.quoted_rate_paise),
          createdAt: parseIsoTimestamp(row.created_at),
        })) : page.map(mapQuoteRow), nextCursor });
        return true;
      }

      if (method === 'POST') {
        if (principal.role !== 'AGENCY' && principal.role !== 'ADMIN') {
          sendErr(res, 403, 'FORBIDDEN', 'Only agencies or admins can create shift quotes');
          return true;
        }
        const bodyRes = await readJsonBody(req);
        if (!bodyRes.ok) {
          sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
          return true;
        }
        const parsed = quoteCreateSchema.safeParse(bodyRes.value);
        if (!parsed.success) {
          sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid shift quote payload');
          return true;
        }
        const input = parsed.data;
        const cleanNotes =
          input.notes === undefined || input.notes === null ? null : input.notes.trim() || null;
        if (cleanNotes !== null && containsObviousRawPii(cleanNotes)) {
          sendErr(res, 400, 'NOTES_CONTAIN_PII', 'Notes must not contain raw PII identifiers');
          return true;
        }
        const targetAgencyId =
          principal.role === 'AGENCY' ? principal.userId : (input.agencyUserId ?? '').toLowerCase();
        if (!targetAgencyId) {
          sendErr(res, 400, 'AGENCY_REQUIRED', 'agencyUserId is required for admin quote creation');
          return true;
        }

        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const txResult = await withTenantTx(pool, txCtx, async (client) => {
          const bq = await client.query(
            `SELECT id FROM atithi_product_v1.bookings WHERE id = $1 LIMIT 1`,
            [input.bookingId.toLowerCase()]
          );
          if (bq.rows.length === 0) return { kind: 'booking_not_found' as const };
          const id = crypto.randomUUID();
          const ins = await client.query(
            `INSERT INTO atithi_product_v1.shift_quotes
               (id, tenant_id, booking_id, agency_user_id, quoted_rate_paise, headcount, status, valid_until, notes)
             VALUES ($1, $2, $3, $4, $5, $6, 'SENT', $7, $8)
             RETURNING id, tenant_id, booking_id, agency_user_id, quoted_rate_paise, headcount, status, valid_until, notes, created_at, updated_at`,
            [
              id,
              principal.tenantId,
              input.bookingId.toLowerCase(),
              targetAgencyId,
              input.quotedRatePaise,
              input.headcount,
              input.validUntil ?? null,
              cleanNotes,
            ]
          );
          await appendAuditLog(client, {
            tenantId: principal.tenantId,
            actorUserId: principal.userId,
            entityType: 'QUOTE',
            entityId: id,
            action: 'QUOTE_CREATED',
            metadata: { bookingId: input.bookingId.toLowerCase(), headcount: input.headcount },
          });
          return { kind: 'ok' as const, row: ins.rows[0] };
        });

        if (txResult.kind === 'booking_not_found') {
          sendErr(res, 404, 'BOOKING_NOT_FOUND', 'Booking not found in tenant');
          return true;
        }
        sendOk(res, 201, mapQuoteRow(txResult.row));
        return true;
      }

      setMethodAllowHeader(res, ['GET', 'POST']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }

    if (resource === 'quotes' && seg1 !== undefined && seg2 === 'accept') {
      if (method !== 'POST') {
        setMethodAllowHeader(res, ['POST']); // RFC 9110 15.5.6
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
        return true;
      }
      if (principal.role !== 'BUYER' && principal.role !== 'ADMIN') {
        sendErr(res, 403, 'FORBIDDEN', 'Only buyers or admins can accept shift quotes');
        return true;
      }
      const quoteId = safeDecodeUuid(seg1);
      if (!quoteId) {
        sendErr(res, 400, 'INVALID_ID', 'Invalid quote identifier');
        return true;
      }
      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;
      const todayIst = getIstIsoDate();

      const txResult = await withTenantTx(pool, txCtx, async (client) => {
        const cur = await client.query(
          `SELECT q.id, q.booking_id, q.agency_user_id, q.status, q.valid_until,
                  b.buyer_user_id, b.property_id
           FROM atithi_product_v1.shift_quotes q
           JOIN atithi_product_v1.bookings b
             ON b.tenant_id = q.tenant_id AND b.id = q.booking_id
           WHERE q.id = $1
           FOR UPDATE OF q`,
          [quoteId]
        );
        if (cur.rows.length === 0) return { kind: 'not_found' as const };
        const quote = cur.rows[0];

        if (principal.role === 'BUYER') {
          const uq = await client.query(
            `SELECT property_id FROM atithi_product_v1.users WHERE id = $1 LIMIT 1`,
            [principal.userId]
          );
          const buyerPropertyId = uq.rows[0]?.property_id ? String(uq.rows[0].property_id) : null;
          const ownsBooking =
            String(quote.buyer_user_id).toLowerCase() === principal.userId.toLowerCase();
          const matchesProp =
            buyerPropertyId !== null &&
            String(quote.property_id).toLowerCase() === buyerPropertyId.toLowerCase();
          if (!ownsBooking && !matchesProp) {
            return { kind: 'forbidden' as const };
          }
        }

        const currentStatus = String(quote.status);
        if (currentStatus !== 'DRAFT' && currentStatus !== 'SENT') {
          return { kind: 'invalid_transition' as const };
        }
        if (quote.valid_until != null && Date.parse(parseIsoTimestamp(quote.valid_until)) < Date.now()) {
          return { kind: 'quote_expired' as const };
        }

        const compliant = await hasValidIstComplianceDoc(
          client,
          principal.tenantId,
          String(quote.agency_user_id),
          todayIst
        );
        if (!compliant) {
          return { kind: 'compliance_expired' as const };
        }

        const upd = await client.query(
          `UPDATE atithi_product_v1.shift_quotes
           SET status = 'ACCEPTED', updated_at = now()
           WHERE id = $1
           RETURNING id, tenant_id, booking_id, agency_user_id, quoted_rate_paise, headcount, status, valid_until, notes, created_at, updated_at`,
          [quoteId]
        );
        await appendAuditLog(client, {
          tenantId: principal.tenantId,
          actorUserId: principal.userId,
          entityType: 'QUOTE',
          entityId: quoteId,
          action: 'QUOTE_ACCEPTED',
          metadata: { agencyUserId: String(quote.agency_user_id), bookingId: String(quote.booking_id) },
        });
        return { kind: 'ok' as const, row: upd.rows[0] };
      });

      if (txResult.kind === 'not_found') {
        sendErr(res, 404, 'NOT_FOUND', 'Quote not found');
        return true;
      }
      if (txResult.kind === 'forbidden') {
        sendErr(res, 403, 'FORBIDDEN', 'Not permitted to accept this quote');
        return true;
      }
      if (txResult.kind === 'invalid_transition') {
        sendErr(res, 409, 'INVALID_TRANSITION', 'Quote cannot be accepted in its current status');
        return true;
      }
      if (txResult.kind === 'quote_expired') {
        sendErr(res, 409, 'QUOTE_EXPIRED', 'Quote validity window has expired');
        return true;
      }
      if (txResult.kind === 'compliance_expired') {
        sendErr(
          res,
          409,
          'COMPLIANCE_EXPIRED',
          'Agency lacks a verified, non-expired IST compliance document'
        );
        return true;
      }
      sendOk(res, 200, mapQuoteRow(txResult.row));
      return true;
    }

    // -----------------------------------------------------------------------
    // 2. /api/v1/marketplace/compliance-docs
    // -----------------------------------------------------------------------
    if (resource === 'compliance-docs' && seg1 === undefined) {
      if (principal.role === 'WORKER') {
        sendErr(res, 403, 'FORBIDDEN', 'Role not permitted to access agency compliance docs');
        return true;
      }

      if (method === 'GET') {
        const keyset = parseKeysetParams(
          parsedUrl.searchParams,
          COMPLIANCE_SORT_ALLOWLIST,
          'createdAt'
        );
        if (!keyset.ok) {
          sendErr(res, 400, keyset.code, keyset.error);
          return true;
        }
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;
        const now = new Date();

        const rows = await runKeysetQuery(keyset.params.cursor !== null, () =>
          withTenantTx(pool, txCtx, async (client) => {
            const params: unknown[] = [];
            let scopeSql = 'TRUE';
            if (principal.role === 'AGENCY') {
              params.push(principal.userId);
              scopeSql = `d.agency_user_id = $${params.length}`;
            } else if (principal.role === 'BUYER') {
              const uq = await client.query(
                `SELECT property_id FROM atithi_product_v1.users WHERE id = $1 LIMIT 1`,
                [principal.userId]
              );
              const buyerPropertyId = uq.rows[0]?.property_id
                ? String(uq.rows[0].property_id)
                : null;
              params.push(principal.userId, buyerPropertyId);
              const buyerIdx = params.length - 1;
              const propIdx = params.length;
              scopeSql = `(
                EXISTS (
                  SELECT 1
                  FROM atithi_product_v1.shift_quotes q
                  JOIN atithi_product_v1.bookings b
                    ON b.tenant_id = q.tenant_id AND b.id = q.booking_id
                  WHERE q.tenant_id = d.tenant_id
                    AND q.agency_user_id = d.agency_user_id
                    AND q.status IN ('SENT', 'ACCEPTED')
                    AND (b.buyer_user_id = $${buyerIdx} OR ($${propIdx}::uuid IS NOT NULL AND b.property_id = $${propIdx}::uuid))
                )
                OR EXISTS (
                  SELECT 1
                  FROM atithi_product_v1.worker_shift_assignments a
                  JOIN atithi_product_v1.bookings b
                    ON b.tenant_id = a.tenant_id AND b.id = a.booking_id
                  WHERE a.tenant_id = d.tenant_id
                    AND a.agency_user_id = d.agency_user_id
                    AND a.status IN ('ACTIVE', 'CONFIRMED')
                    AND (b.buyer_user_id = $${buyerIdx} OR ($${propIdx}::uuid IS NOT NULL AND b.property_id = $${propIdx}::uuid))
                )
              )`;
            }
            const ks = buildKeysetClause(keyset.params, 'd.id', params.length + 1);
            params.push(...ks.values, keyset.params.limit + 1);
            const projectionSql =
              principal.role === 'BUYER'
                ? `d.id, d.doc_type, d.expiry_date::text AS expiry_date, d.status,
                   r.decision AS review_decision, d.created_at::text AS created_at_cursor`
                : `d.id, d.tenant_id, d.agency_user_id, d.submitted_by_user_id, d.doc_type, d.ref_masked,
                   d.expiry_date::text AS expiry_date, d.status, r.decision AS review_decision,
                   d.created_at, d.created_at::text AS created_at_cursor`;
            const q = await client.query(
              `SELECT ${projectionSql}
               FROM atithi_product_v1.agency_compliance_docs d
               LEFT JOIN LATERAL (
                 SELECT rev.decision
                 FROM atithi_product_v1.agency_compliance_doc_reviews rev
                 WHERE rev.tenant_id = d.tenant_id
                   AND rev.doc_id = d.id
                 ORDER BY rev.created_at DESC, rev.id DESC
                 LIMIT 1
               ) r ON TRUE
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
                expiryDate: 'expiry_date',
                docType: 'doc_type',
              }),
              String(page[page.length - 1].id)
            )
          : null;
        sendOk(res, 200, {
          items: page.map((r) => mapComplianceDocRow(r, now, principal.role)),
          nextCursor,
        });
        return true;
      }

      if (method === 'POST') {
        if (principal.role !== 'AGENCY' && principal.role !== 'ADMIN') {
          sendErr(res, 403, 'FORBIDDEN', 'Only agencies or admins can submit compliance docs');
          return true;
        }
        const bodyRes = await readJsonBody(req);
        if (!bodyRes.ok) {
          sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
          return true;
        }
        const rawRef = bodyRes.value.refMasked;
        if (typeof rawRef !== 'string' || !MASKED_COMPLIANCE_REF_REGEX.test(rawRef)) {
          sendErr(
            res,
            400,
            'INVALID_MASKED_REF',
            'Compliance reference must match masked format (e.g. FSS-1A2B3C)'
          );
          return true;
        }
        const parsed = complianceDocCreateSchema.safeParse(bodyRes.value);
        if (!parsed.success) {
          sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid compliance document payload');
          return true;
        }
        const input = parsed.data;
        const targetAgencyId =
          principal.role === 'AGENCY' ? principal.userId : (input.agencyUserId ?? '').toLowerCase();
        if (!targetAgencyId) {
          sendErr(res, 400, 'AGENCY_REQUIRED', 'agencyUserId is required for admin submissions');
          return true;
        }
        // Maker != Checker: submitting/uploading a compliance document ALWAYS starts as PENDING.
        // No caller (including an ADMIN) may self-verify during creation.
        const effectiveStoredStatus: ComplianceDocStatus = 'PENDING';

        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;
        const now = new Date();

        const row = await withTenantTx(pool, txCtx, async (client) => {
          await acquireAgencyComplianceLock(client, principal.tenantId, targetAgencyId);
          const id = crypto.randomUUID();
          const ins = await client.query(
            `INSERT INTO atithi_product_v1.agency_compliance_docs
               (id, tenant_id, agency_user_id, submitted_by_user_id, doc_type, ref_masked, expiry_date, status)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
             RETURNING id, tenant_id, agency_user_id, submitted_by_user_id, doc_type, ref_masked,
                       expiry_date::text AS expiry_date, status, created_at`,
            [
              id,
              principal.tenantId,
              targetAgencyId,
              principal.userId,
              input.docType,
              input.refMasked,
              input.expiryDate,
              effectiveStoredStatus,
            ]
          );
          await appendAuditLog(client, {
            tenantId: principal.tenantId,
            actorUserId: principal.userId,
            entityType: 'COMPLIANCE_DOC',
            entityId: id,
            action: 'COMPLIANCE_DOC_RECORDED',
            metadata: { docType: input.docType, status: effectiveStoredStatus },
          });
          return ins.rows[0];
        });

        sendOk(res, 201, mapComplianceDocRow(row, now, principal.role));
        return true;
      }

      setMethodAllowHeader(res, ['GET', 'POST']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }

    // 2b. POST /api/v1/marketplace/compliance-docs/:id/review (ADMIN ONLY, Maker != Checker)
    if (resource === 'compliance-docs' && seg1 !== undefined && seg2 === 'review' && segments.length === 3) {
      if (method !== 'POST') {
        setMethodAllowHeader(res, ['POST']); // RFC 9110 15.5.6
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
        return true;
      }
      if (principal.role !== 'ADMIN') {
        sendErr(res, 403, 'FORBIDDEN', 'Only admins can review agency compliance docs');
        return true;
      }
      const docId = safeDecodeUuid(seg1);
      if (!docId) {
        sendErr(res, 400, 'INVALID_ID', 'Invalid compliance document identifier');
        return true;
      }
      const bodyRes = await readJsonBody(req);
      if (!bodyRes.ok) {
        sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
        return true;
      }
      const parsed = complianceDocReviewSchema.safeParse(bodyRes.value);
      if (!parsed.success) {
        sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid compliance review payload');
        return true;
      }
      const reviewNote = parsed.data.reviewNote?.trim() || null;
      if (reviewNote && containsObviousRawPii(reviewNote)) {
        sendErr(res, 400, 'PII_NOT_ALLOWED', 'Review note must not contain raw PII');
        return true;
      }

      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;
      const now = new Date();

      const txResult = await withTenantTx(pool, txCtx, async (client) => {
        const docQ = await client.query(
          `SELECT id, tenant_id, agency_user_id, submitted_by_user_id, doc_type, ref_masked,
                  expiry_date::text AS expiry_date, status, created_at
           FROM atithi_product_v1.agency_compliance_docs
           WHERE id = $1
           LIMIT 1`,
          [docId]
        );
        if (docQ.rows.length === 0) return { kind: 'not_found' as const };
        const doc = docQ.rows[0];
        const agencyUserId = String(doc.agency_user_id);
        const submittedByUserId =
          doc.submitted_by_user_id == null ? null : String(doc.submitted_by_user_id);
        const reviewerId = principal.userId.toLowerCase();

        await acquireAgencyComplianceLock(client, principal.tenantId, agencyUserId);

        if (
          reviewerId === agencyUserId.toLowerCase() ||
          (submittedByUserId !== null && reviewerId === submittedByUserId.toLowerCase())
        ) {
          return { kind: 'maker_checker' as const };
        }

        const reviewId = crypto.randomUUID();
        const revIns = await client.query(
          `INSERT INTO atithi_product_v1.agency_compliance_doc_reviews
             (id, tenant_id, doc_id, decision, reviewer_user_id, review_note)
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING id, tenant_id, doc_id, decision, reviewer_user_id, review_note, created_at`,
          [reviewId, principal.tenantId, docId, parsed.data.decision, principal.userId, reviewNote]
        );
        await appendAuditLog(client, {
          tenantId: principal.tenantId,
          actorUserId: principal.userId,
          entityType: 'COMPLIANCE_DOC',
          entityId: docId,
          action: 'COMPLIANCE_DOC_REVIEWED',
          metadata: {
            docType: String(doc.doc_type),
            decision: parsed.data.decision,
            reviewId,
          },
        });
        return {
          kind: 'ok' as const,
          doc: { ...doc, review_decision: parsed.data.decision },
          review: revIns.rows[0],
        };
      });

      if (txResult.kind === 'not_found') {
        sendErr(res, 404, 'NOT_FOUND', 'Compliance document not found');
        return true;
      }
      if (txResult.kind === 'maker_checker') {
        sendErr(
          res,
          403,
          'MAKER_CHECKER_REQUIRED',
          'Reviewer must differ from the agency and submitting user'
        );
        return true;
      }

      const mappedDoc = mapComplianceDocRow(txResult.doc, now, principal.role);
      sendOk(res, 201, {
        ...mappedDoc,
        review: {
          id: String(txResult.review.id),
          docId: String(txResult.review.doc_id),
          decision: String(txResult.review.decision) as 'VERIFIED' | 'REJECTED',
          reviewerUserId: String(txResult.review.reviewer_user_id),
          reviewNote: txResult.review.review_note == null ? null : String(txResult.review.review_note),
          createdAt: parseIsoTimestamp(txResult.review.created_at),
        },
      });
      return true;
    }

    // -----------------------------------------------------------------------
    // 3. /api/v1/marketplace/assignments (+ /:id/release)
    // -----------------------------------------------------------------------
    if (resource === 'assignments' && seg1 === undefined) {
      if (method === 'GET') {
        const keyset = parseKeysetParams(
          parsedUrl.searchParams,
          ASSIGNMENTS_SORT_ALLOWLIST,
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
            let buyerPropertyId: string | null = null;
            if (principal.role === 'BUYER') {
              const uq = await client.query(
                `SELECT property_id FROM atithi_product_v1.users WHERE id = $1 LIMIT 1`,
                [principal.userId]
              );
              buyerPropertyId = uq.rows[0]?.property_id ? String(uq.rows[0].property_id) : null;
            }
            const params: unknown[] = [];
            let scopeSql = 'TRUE';
            if (principal.role === 'WORKER') {
              params.push(principal.userId);
              scopeSql = `a.worker_user_id = $${params.length}`;
            } else if (principal.role === 'AGENCY') {
              params.push(principal.userId);
              scopeSql = `a.agency_user_id = $${params.length}`;
            } else if (principal.role === 'BUYER') {
              params.push(principal.userId, buyerPropertyId);
              scopeSql = `(b.buyer_user_id = $${params.length - 1} OR ($${params.length}::uuid IS NOT NULL AND b.property_id = $${params.length}::uuid))`;
            }
            const ks = buildKeysetClause(keyset.params, 'a.id', params.length + 1);
            params.push(...ks.values, keyset.params.limit + 1);
            const q = await client.query(
              `SELECT a.id, a.tenant_id, a.booking_id, a.agency_user_id, a.worker_user_id,
                      a.shift_start, a.shift_start::text AS shift_start_cursor, a.shift_end, a.status,
                      a.created_at, a.created_at::text AS created_at_cursor, a.updated_at
               FROM atithi_product_v1.worker_shift_assignments a
               JOIN atithi_product_v1.bookings b
                 ON b.tenant_id = a.tenant_id AND b.id = a.booking_id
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
                shiftStart: 'shift_start_cursor',
                status: 'status',
              }),
              String(page[page.length - 1].id)
            )
          : null;
        sendOk(res, 200, { items: page.map(mapAssignmentRow), nextCursor });
        return true;
      }

      if (method === 'POST') {
        if (principal.role !== 'AGENCY' && principal.role !== 'ADMIN') {
          sendErr(res, 403, 'FORBIDDEN', 'Only agencies or admins can assign workers');
          return true;
        }
        const bodyRes = await readJsonBody(req);
        if (!bodyRes.ok) {
          sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
          return true;
        }
        const parsed = assignmentCreateSchema.safeParse(bodyRes.value);
        if (!parsed.success) {
          sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid assignment payload');
          return true;
        }
        const input = parsed.data;
        if (Date.parse(input.shiftEnd) <= Date.parse(input.shiftStart)) {
          sendErr(res, 400, 'INVALID_SHIFT_WINDOW', 'shiftEnd must be strictly after shiftStart');
          return true;
        }
        const targetAgencyId =
          principal.role === 'AGENCY' ? principal.userId : (input.agencyUserId ?? '').toLowerCase();
        if (!targetAgencyId) {
          sendErr(res, 400, 'AGENCY_REQUIRED', 'agencyUserId is required for admin assignments');
          return true;
        }

        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;
        const todayIst = getIstIsoDate();

        const txResult = await withTenantTx(pool, txCtx, async (client) => {
          const bookingId = input.bookingId.toLowerCase();
          const workerUserId = input.workerUserId.toLowerCase();

          // Compliance gate runs BEFORE accepted-quote check so expired agencies always receive 409 COMPLIANCE_EXPIRED
          const compliant = await hasValidIstComplianceDoc(
            client,
            principal.tenantId,
            targetAgencyId,
            todayIst
          );
          if (!compliant) {
            return { kind: 'compliance_expired' as const };
          }

          // Non-ADMIN agencies may only assign workers on bookings with an ACCEPTED quote of their own
          if (principal.role !== 'ADMIN') {
            const acceptedQuote = await client.query(
              `SELECT id
               FROM atithi_product_v1.shift_quotes
               WHERE booking_id = $1 AND agency_user_id = $2 AND status = 'ACCEPTED'
               LIMIT 1`,
              [bookingId, targetAgencyId]
            );
            if (acceptedQuote.rows.length === 0) {
              return { kind: 'quote_not_accepted' as const };
            }
          }

          // Worker must exist in the same tenant with role = 'WORKER'
          const workerRow = await client.query(
            `SELECT id, role
             FROM atithi_product_v1.users
             WHERE id = $1
             LIMIT 1`,
            [workerUserId]
          );
          if (workerRow.rows.length === 0) {
            return { kind: 'worker_not_found' as const };
          }
          if (String(workerRow.rows[0].role) !== 'WORKER') {
            return { kind: 'invalid_worker_role' as const };
          }
          // P0 3A: atomic cumulative headcount cap. Serialize all assignment writes for
          // (tenant, booking, agency) under a transaction-scoped advisory lock so concurrent
          // POSTs cannot both pass the count check. Applies to ADMIN too (no bypass).
          const occupiesSlot = (input.status ?? 'ACTIVE') === 'ACTIVE' || (input.status ?? 'ACTIVE') === 'CONFIRMED';
          if (occupiesSlot) {
            await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [
              `assignment-headcount|${principal.tenantId}|${bookingId}|${targetAgencyId}`,
            ]);
            const capRes = await client.query<{ cap: number | null }>(
              `SELECT COALESCE(
                  (SELECT q.headcount
                     FROM atithi_product_v1.shift_quotes q
                    WHERE q.tenant_id = $1::uuid AND q.booking_id = $2::uuid
                      AND q.agency_user_id = $3::uuid AND q.status = 'ACCEPTED'
                    ORDER BY q.updated_at DESC, q.id DESC
                    LIMIT 1),
                  CASE WHEN $4::text = 'ADMIN' THEN
                    (SELECT b.headcount FROM atithi_product_v1.bookings b
                      WHERE b.tenant_id = $1::uuid AND b.id = $2::uuid LIMIT 1)
                  END
                )::int AS cap`,
              [principal.tenantId, bookingId, targetAgencyId, principal.role]
            );
            const cap = Number(capRes.rows[0]?.cap ?? 0);
            const usedRes = await client.query<{ used: number }>(
              `SELECT COUNT(*)::int AS used
                 FROM atithi_product_v1.worker_shift_assignments
                WHERE tenant_id = $1::uuid AND booking_id = $2::uuid
                  AND agency_user_id = $3::uuid AND status IN ('ACTIVE', 'CONFIRMED')`,
              [principal.tenantId, bookingId, targetAgencyId]
            );
            const used = Number(usedRes.rows[0]?.used ?? 0);
            if (used + 1 > cap) {
              return { kind: 'headcount_exceeded' as const, cap, used };
            }
          }
          const id = crypto.randomUUID();
          const ins = await client.query(
            `INSERT INTO atithi_product_v1.worker_shift_assignments
               (id, tenant_id, booking_id, agency_user_id, worker_user_id, shift_start, shift_end, status)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
             RETURNING id, tenant_id, booking_id, agency_user_id, worker_user_id, shift_start, shift_end, status, created_at, updated_at`,
            [
              id,
              principal.tenantId,
              bookingId,
              targetAgencyId,
              workerUserId,
              input.shiftStart,
              input.shiftEnd,
              input.status ?? 'ACTIVE',
            ]
          );
          await appendAuditLog(client, {
            tenantId: principal.tenantId,
            actorUserId: principal.userId,
            entityType: 'ASSIGNMENT',
            entityId: id,
            action: 'ASSIGNMENT_CREATED',
            metadata: {
              bookingId,
              agencyUserId: targetAgencyId,
              workerUserId,
            },
          });
          return { kind: 'ok' as const, row: ins.rows[0] };
        });

        if (txResult.kind === 'quote_not_accepted') {
          sendErr(
            res,
            403,
            'QUOTE_NOT_ACCEPTED',
            'Agency requires an accepted quote for this booking before assigning workers'
          );
          return true;
        }
        if (txResult.kind === 'headcount_exceeded') {
          sendErr(
            res,
            409,
            'HEADCOUNT_EXCEEDED',
            `Assignment would exceed accepted headcount (cap=${txResult.cap}, assigned=${txResult.used})`
          );
          return true;
        }
        if (txResult.kind === 'worker_not_found') {
          sendErr(res, 404, 'WORKER_NOT_FOUND', 'Worker account not found in tenant');
          return true;
        }
        if (txResult.kind === 'invalid_worker_role') {
          sendErr(res, 400, 'INVALID_WORKER', 'Assigned user must have role WORKER');
          return true;
        }
        if (txResult.kind === 'compliance_expired') {
          sendErr(
            res,
            409,
            'COMPLIANCE_EXPIRED',
            'Agency lacks a verified, non-expired IST compliance document'
          );
          return true;
        }
        sendOk(res, 201, mapAssignmentRow(txResult.row));
        return true;
      }

      setMethodAllowHeader(res, ['GET', 'POST']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }

    if (resource === 'assignments' && seg1 !== undefined && seg2 === 'release') {
      if (method !== 'POST') {
        setMethodAllowHeader(res, ['POST']); // RFC 9110 15.5.6
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
        return true;
      }
      if (principal.role !== 'AGENCY' && principal.role !== 'ADMIN') {
        sendErr(res, 403, 'FORBIDDEN', 'Only agencies or admins can release assignments');
        return true;
      }
      const assignmentId = safeDecodeUuid(seg1);
      if (!assignmentId) {
        sendErr(res, 400, 'INVALID_ID', 'Invalid assignment identifier');
        return true;
      }
      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const txResult = await withTenantTx(pool, txCtx, async (client) => {
        const cur = await client.query(
          `SELECT id, agency_user_id, status
           FROM atithi_product_v1.worker_shift_assignments
           WHERE id = $1
           FOR UPDATE`,
          [assignmentId]
        );
        if (cur.rows.length === 0) return { kind: 'not_found' as const };
        const row = cur.rows[0];
        if (
          principal.role === 'AGENCY' &&
          String(row.agency_user_id).toLowerCase() !== principal.userId.toLowerCase()
        ) {
          return { kind: 'forbidden' as const };
        }
        const st = String(row.status);
        if (st === 'RELEASED' || st === 'CANCELLED') {
          return { kind: 'invalid_transition' as const };
        }
        const upd = await client.query(
          `UPDATE atithi_product_v1.worker_shift_assignments
           SET status = 'RELEASED', updated_at = now()
           WHERE id = $1
           RETURNING id, tenant_id, booking_id, agency_user_id, worker_user_id, shift_start, shift_end, status, created_at, updated_at`,
          [assignmentId]
        );
        await appendAuditLog(client, {
          tenantId: principal.tenantId,
          actorUserId: principal.userId,
          entityType: 'ASSIGNMENT',
          entityId: assignmentId,
          action: 'ASSIGNMENT_RELEASED',
        });
        return { kind: 'ok' as const, row: upd.rows[0] };
      });

      if (txResult.kind === 'not_found') {
        sendErr(res, 404, 'NOT_FOUND', 'Assignment not found');
        return true;
      }
      if (txResult.kind === 'forbidden') {
        sendErr(res, 403, 'FORBIDDEN', 'Not permitted to release this assignment');
        return true;
      }
      if (txResult.kind === 'invalid_transition') {
        sendErr(res, 409, 'INVALID_TRANSITION', 'Assignment is already released or cancelled');
        return true;
      }
      sendOk(res, 200, mapAssignmentRow(txResult.row));
      return true;
    }

    // -----------------------------------------------------------------------
    // 4. /api/v1/marketplace/standby-claims (+ /:id/release)
    // -----------------------------------------------------------------------
    if (resource === 'standby-claims' && seg1 === undefined) {
      if (principal.role === 'WORKER') {
        sendErr(res, 403, 'FORBIDDEN', 'Role not permitted to access standby claims');
        return true;
      }

      if (method === 'GET') {
        const keyset = parseKeysetParams(
          parsedUrl.searchParams,
          CLAIMS_SORT_ALLOWLIST,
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
            if (principal.role === 'AGENCY') {
              params.push(principal.userId);
              scopeSql = `c.claimed_by_user_id = $${params.length}`;
            } else if (principal.role === 'BUYER') {
              const uq = await client.query(
                `SELECT property_id FROM atithi_product_v1.users WHERE id = $1 LIMIT 1`,
                [principal.userId]
              );
              const buyerPropertyId = uq.rows[0]?.property_id ? String(uq.rows[0].property_id) : null;
              params.push(principal.userId, buyerPropertyId);
              scopeSql = `(b.buyer_user_id = $${params.length - 1} OR ($${params.length}::uuid IS NOT NULL AND b.property_id = $${params.length}::uuid))`;
            }
            const ks = buildKeysetClause(keyset.params, 'c.id', params.length + 1);
            params.push(...ks.values, keyset.params.limit + 1);
            const q = await client.query(
              `SELECT c.id, c.tenant_id, c.standby_pool_id, c.booking_id, c.claimed_by_user_id,
                      c.status, c.created_at, c.created_at::text AS created_at_cursor
               FROM atithi_product_v1.standby_claims c
               JOIN atithi_product_v1.bookings b
                 ON b.tenant_id = c.tenant_id AND b.id = c.booking_id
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
        sendOk(res, 200, { items: page.map(mapStandbyClaimRow), nextCursor });
        return true;
      }

      if (method === 'POST') {
        if (principal.role !== 'AGENCY' && principal.role !== 'ADMIN') {
          sendErr(res, 403, 'FORBIDDEN', 'Only owning agencies or admins can claim standby pool members');
          return true;
        }
        const bodyRes = await readJsonBody(req);
        if (!bodyRes.ok) {
          sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
          return true;
        }
        const parsed = standbyClaimCreateSchema.safeParse(bodyRes.value);
        if (!parsed.success) {
          sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid standby claim payload');
          return true;
        }
        const input = parsed.data;
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const txResult = await withTenantTx(pool, txCtx, async (client) => {
          const standbyPoolId = input.standbyPoolId.toLowerCase();
          const bookingId = input.bookingId.toLowerCase();
          const sp = await client.query(
            `SELECT id, owner_agency_id
             FROM atithi_product_v1.agency_standby_pool
             WHERE id = $1
             LIMIT 1`,
            [standbyPoolId]
          );
          if (
            sp.rows.length === 0 ||
            (principal.role === 'AGENCY' &&
              String(sp.rows[0].owner_agency_id).toLowerCase() !== principal.userId.toLowerCase())
          ) {
            // Return 404 for both unknown and rival-owned standby pool IDs to prevent probing
            return { kind: 'not_found' as const };
          }

          const id = crypto.randomUUID();
          const ins = await client.query(
            `INSERT INTO atithi_product_v1.standby_claims
               (id, tenant_id, standby_pool_id, booking_id, claimed_by_user_id, status)
             VALUES ($1, $2, $3, $4, $5, 'CLAIMED')
             RETURNING id, tenant_id, standby_pool_id, booking_id, claimed_by_user_id, status, created_at`,
            [id, principal.tenantId, standbyPoolId, bookingId, principal.userId]
          );
          await appendAuditLog(client, {
            tenantId: principal.tenantId,
            actorUserId: principal.userId,
            entityType: 'STANDBY_CLAIM',
            entityId: id,
            action: 'STANDBY_CLAIMED',
            metadata: { standbyPoolId, bookingId },
          });
          return { kind: 'ok' as const, row: ins.rows[0] };
        });

        if (txResult.kind === 'not_found') {
          sendErr(res, 404, 'NOT_FOUND', 'Standby pool member not found');
          return true;
        }
        sendOk(res, 201, mapStandbyClaimRow(txResult.row));
        return true;
      }

      setMethodAllowHeader(res, ['GET', 'POST']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }

    if (resource === 'standby-claims' && seg1 !== undefined && seg2 === 'release') {
      if (method !== 'POST') {
        setMethodAllowHeader(res, ['POST']); // RFC 9110 15.5.6
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
        return true;
      }
      if (principal.role === 'WORKER') {
        sendErr(res, 403, 'FORBIDDEN', 'Role not permitted to release standby claims');
        return true;
      }
      const claimId = safeDecodeUuid(seg1);
      if (!claimId) {
        sendErr(res, 400, 'INVALID_ID', 'Invalid standby claim identifier');
        return true;
      }
      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const txResult = await withTenantTx(pool, txCtx, async (client) => {
        const cur = await client.query(
          `SELECT id, claimed_by_user_id, status
           FROM atithi_product_v1.standby_claims
           WHERE id = $1
           FOR UPDATE`,
          [claimId]
        );
        if (cur.rows.length === 0) return { kind: 'not_found' as const };
        const row = cur.rows[0];
        if (
          principal.role !== 'ADMIN' &&
          String(row.claimed_by_user_id).toLowerCase() !== principal.userId.toLowerCase()
        ) {
          return { kind: 'forbidden' as const };
        }
        if (String(row.status) === 'RELEASED') {
          return { kind: 'invalid_transition' as const };
        }
        const upd = await client.query(
          `UPDATE atithi_product_v1.standby_claims
           SET status = 'RELEASED'
           WHERE id = $1
           RETURNING id, tenant_id, standby_pool_id, booking_id, claimed_by_user_id, status, created_at`,
          [claimId]
        );
        await appendAuditLog(client, {
          tenantId: principal.tenantId,
          actorUserId: principal.userId,
          entityType: 'STANDBY_CLAIM',
          entityId: claimId,
          action: 'STANDBY_RELEASED',
        });
        return { kind: 'ok' as const, row: upd.rows[0] };
      });

      if (txResult.kind === 'not_found') {
        sendErr(res, 404, 'NOT_FOUND', 'Standby claim not found');
        return true;
      }
      if (txResult.kind === 'forbidden') {
        sendErr(res, 403, 'FORBIDDEN', 'Not permitted to release this standby claim');
        return true;
      }
      if (txResult.kind === 'invalid_transition') {
        sendErr(res, 409, 'INVALID_TRANSITION', 'Standby claim is already released');
        return true;
      }
      sendOk(res, 200, mapStandbyClaimRow(txResult.row));
      return true;
    }

    // -----------------------------------------------------------------------
    // 5. GET /api/v1/marketplace/audit-log (ADMIN ONLY, keyset paginated)
    // -----------------------------------------------------------------------
    if (resource === 'audit-log' && seg1 === undefined) {
      if (method !== 'GET') {
        setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
        return true;
      }
      if (principal.role !== 'ADMIN') {
        sendErr(res, 403, 'FORBIDDEN', 'Admin role required for marketplace audit log');
        return true;
      }
      const keyset = parseKeysetParams(
        parsedUrl.searchParams,
        AUDIT_SORT_ALLOWLIST,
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
          const ks = buildKeysetClause(keyset.params, 'id', 1);
          const params = [...ks.values, keyset.params.limit + 1];
          const q = await client.query(
            `SELECT id, tenant_id, actor_user_id, entity_type, entity_id, action, metadata,
                    created_at, created_at::text AS created_at_cursor
             FROM atithi_product_v1.marketplace_audit_log
             WHERE ${ks.predicateSql}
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
              entityType: 'entity_type',
              action: 'action',
            }),
            String(page[page.length - 1].id)
          )
        : null;
      sendOk(res, 200, { items: page.map(mapAuditRow), nextCursor });
      return true;
    }

    sendErr(res, 404, 'NOT_FOUND', 'Marketplace endpoint not found');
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
