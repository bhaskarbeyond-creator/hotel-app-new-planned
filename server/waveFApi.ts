/**
 * AtithiOps V14.56 — Wave F Hardened Governance, DPDP Export/Erasure,
 * Notification Outbox, Multi-City Launch Config & Maker-Checker Policy Approvals
 * (`/api/v1/governance/*`)
 *
 * Security & Compliance Guarantees:
 *   - PACK-W94 cookie-auth parity: `authenticateProductRequest` (HttpOnly `__Host-ao_session` cookie +
 *     strict same-Origin/CSRF on mutations -> 403, Bearer fallback); missing/invalid/revoked -> 401.
 *   - 60s TTL restricted DB role guard (`!rolsuper && !rolbypassrls` -> 503 DB_ROLE_UNSAFE).
 *   - Forced-RLS tenant-scoped transactions (`withTenantTx`).
 *   - DPDP erasure completion blocked by `legal_hold = true` (`409 LEGAL_HOLD_ACTIVE`)
 *     and `statutory_retention_until >= todayIST` (`409 STATUTORY_RETENTION_ACTIVE`).
 *   - Immutable `dpdp_request_outcomes` and `policy_approvals` append-only ledgers.
 *   - Notification outbox enforces latest granted `dpdp_consents` (`409 CONSENT_REQUIRED`)
 *     and atomic `FOR UPDATE SKIP LOCKED` claims (NO live WhatsApp dispatch).
 *   - Default-deny `city_launch_configs` (`launch_enabled = false`, `pilot_tier = 'DARK'`).
 *   - Maker-checker self-approval blocked in both API (`400 SELF_APPROVAL_FORBIDDEN`) and DB CHECK.
 *   - `::text` on all DATE fields and `created_at::text` / `updated_at::text` for microsecond cursors.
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
import { getIstIsoDate } from './pilotOpsApi';
import { containsObviousRawPii, parseIsoDate } from './waveBApi';
import { setMethodAllowHeader } from './v4MethodAllowHeader';

const GOVERNANCE_PREFIX = '/api/v1/governance/';
const MAX_BODY_BYTES = 64 * 1024;
const CONTROL_CHARS_REGEX = /[\u0000-\u001F\u007F]/;
const EMAIL_REGEX = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const TEMPLATE_KEY_REGEX = /^[a-z0-9_.-]{3,64}$/;
const POLICY_KEY_REGEX = /^[a-z0-9_.-]{3,64}$/;
const CITY_CODE_REGEX = /^[A-Z]{2,8}$/;
const SHA256_LOWER_HEX_REGEX = /^[0-9a-f]{64}$/;
const IDEMPOTENCY_KEY_REGEX = /^[A-Za-z0-9._:-]{1,128}$/;

export const DPDP_REQUEST_KINDS = ['EXPORT', 'ERASURE'] as const;
export const DPDP_REQUEST_STATUSES = [
  'REQUESTED',
  'VERIFIED',
  'BLOCKED_LEGAL_HOLD',
  'BLOCKED_RETENTION',
  'COMPLETED',
  'REJECTED',
] as const;
export const SUPPORTED_LOCALES = ['en', 'te', 'hi'] as const;
export const PILOT_TIERS = ['DARK', 'PILOT_ONLY', 'GENERAL'] as const;
export const POLICY_DECISIONS = ['APPROVED', 'REJECTED'] as const;

export const WAVE_F_DB_ROLE_CACHE_TTL_MS = 60_000;

export interface WaveFApiContext {
  pool: QueryablePool | null;
  productApiCtx: ProductApiContext;
  txRole?: 'app_runtime';
}

interface WaveFPrincipal {
  userId: string;
  tenantId: string;
  role: ProductRole;
}

const verifiedRoleCache = new WeakMap<
  QueryablePool,
  { isSafe: boolean; checkedAtMs: number }
>();

export function clearWaveFRestrictedDbRoleCacheForPool(pool: QueryablePool): void {
  verifiedRoleCache.delete(pool);
}

export function containsGovernancePii(raw: string): boolean {
  return containsObviousRawPii(raw) || EMAIL_REGEX.test(raw);
}

const uuidSchema = z.string().check(z.refine((v) => STRICT_UUID_REGEX.test(v)));
const isoDateSchema = z.string().check(z.refine((v) => Boolean(parseIsoDate(v))));
const boundedText = (max: number) =>
  z.string().check(
    z.minLength(1),
    z.maxLength(max),
    z.refine((v) => v.trim().length > 0 && !CONTROL_CHARS_REGEX.test(v))
  );

const dpdpCreateSchema = z.strictObject({
  requestKind: z.enum(DPDP_REQUEST_KINDS),
  reasonNote: boundedText(250),
  legalHold: z.optional(z.boolean()),
  statutoryRetentionUntil: z.optional(z.nullable(isoDateSchema)),
});

const dpdpPatchSchema = z.strictObject({
  rowVersion: z.number().check(z.int(), z.minimum(1)),
  status: z.enum(DPDP_REQUEST_STATUSES),
  legalHold: z.optional(z.boolean()),
  statutoryRetentionUntil: z.optional(z.nullable(isoDateSchema)),
  summary: boundedText(250),
});

const templateUpsertSchema = z.strictObject({
  templateKey: z.string().check(z.refine((v) => TEMPLATE_KEY_REGEX.test(v))),
  purpose: boundedText(64),
  locale: z.enum(SUPPORTED_LOCALES),
  bodyTemplate: boundedText(500),
  approved: z.optional(z.boolean()),
});

const outboxCreateSchema = z.strictObject({
  recipientUserId: uuidSchema,
  templateKey: z.string().check(z.refine((v) => TEMPLATE_KEY_REGEX.test(v))),
  purpose: boundedText(64),
  locale: z.enum(SUPPORTED_LOCALES),
  idempotencyKey: z.string().check(z.refine((v) => IDEMPOTENCY_KEY_REGEX.test(v))),
  maxAttempts: z.optional(z.number().check(z.int(), z.minimum(1), z.maximum(10))),
});

const outboxClaimSchema = z.strictObject({
  workerId: boundedText(128),
  limit: z.optional(z.number().check(z.int(), z.minimum(1), z.maximum(25))),
});

const cityUpsertSchema = z.strictObject({
  cityCode: z.string().check(z.refine((v) => CITY_CODE_REGEX.test(v))),
  cityName: boundedText(80),
  launchEnabled: z.optional(z.boolean()),
  pilotTier: z.optional(z.enum(PILOT_TIERS)),
});

const policyApprovalCreateSchema = z.strictObject({
  policyKey: z.string().check(z.refine((v) => POLICY_KEY_REGEX.test(v))),
  version: z.number().check(z.int(), z.minimum(1), z.maximum(1_000_000)),
  policySha256: z.string().check(z.refine((v) => SHA256_LOWER_HEX_REGEX.test(v))),
  makerUserId: z.optional(uuidSchema),
  decision: z.enum(POLICY_DECISIONS),
  effectiveDate: isoDateSchema,
});

const DPDP_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'created_at', pgType: 'timestamptz', defaultDir: 'desc' },
  status: { sqlExpr: 'status', pgType: 'text', defaultDir: 'asc' },
};

const TEMPLATE_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'created_at', pgType: 'timestamptz', defaultDir: 'desc' },
  templateKey: { sqlExpr: 'template_key', pgType: 'text', defaultDir: 'asc' },
};

const OUTBOX_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'created_at', pgType: 'timestamptz', defaultDir: 'desc' },
  status: { sqlExpr: 'status', pgType: 'text', defaultDir: 'asc' },
};

const CITY_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  updatedAt: { sqlExpr: 'updated_at', pgType: 'timestamptz', defaultDir: 'desc' },
  cityCode: { sqlExpr: 'city_code', pgType: 'text', defaultDir: 'asc' },
};

const POLICY_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'created_at', pgType: 'timestamptz', defaultDir: 'desc' },
  effectiveDate: { sqlExpr: 'effective_date', pgType: 'date', defaultDir: 'desc' },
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

/**
 * PACK-W94: cookie-auth parity with waveKApi.ts (PACK-W81).
 * Delegates to `authenticateProductRequest`: HttpOnly `__Host-ao_session` cookie sessions
 * (strict same-Origin + session-bound CSRF on state-changing methods) plus Bearer fallback.
 * Fail-closed: writes 403 (ORIGIN_FORBIDDEN / CSRF_INVALID) or 401 and returns null.
 */
async function resolveProductPrincipal(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: WaveFApiContext
): Promise<WaveFPrincipal | null> {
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
  if (cached && cached.isSafe && nowMs - cached.checkedAtMs < WAVE_F_DB_ROLE_CACHE_TTL_MS) {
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
          console.warn(`[wave-f-api] ensureRestrictedDbRole rollback failed code=${safeCode}`);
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
  ctx: WaveFApiContext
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
  if (pgCode === '23505') {
    return { status: 409, code: 'CONFLICT', error: 'Record already exists' };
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

function mapDpdpRequestRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    requesterUserId: String(row.requester_user_id),
    requestKind: String(row.request_kind) as (typeof DPDP_REQUEST_KINDS)[number],
    status: String(row.status) as (typeof DPDP_REQUEST_STATUSES)[number],
    legalHold: Boolean(row.legal_hold),
    statutoryRetentionUntil:
      row.statutory_retention_until == null ? null : String(row.statutory_retention_until),
    reasonNote: String(row.reason_note),
    rowVersion: Number(row.row_version),
    createdAt: parseIsoTimestamp(row.created_at),
    updatedAt: parseIsoTimestamp(row.updated_at),
  };
}

function mapTemplateRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    templateKey: String(row.template_key),
    purpose: String(row.purpose),
    locale: String(row.locale) as (typeof SUPPORTED_LOCALES)[number],
    bodyTemplate: String(row.body_template),
    approved: Boolean(row.approved),
    createdAt: parseIsoTimestamp(row.created_at),
    updatedAt: parseIsoTimestamp(row.updated_at),
  };
}

function mapOutboxRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    recipientUserId: String(row.recipient_user_id),
    templateKey: String(row.template_key),
    purpose: String(row.purpose),
    locale: String(row.locale) as (typeof SUPPORTED_LOCALES)[number],
    idempotencyKey: String(row.idempotency_key),
    status: String(row.status) as 'PENDING' | 'CLAIMED' | 'SENT' | 'FAILED' | 'CANCELLED',
    attempts: Number(row.attempts),
    maxAttempts: Number(row.max_attempts),
    leaseUntil: row.lease_until == null ? null : parseIsoTimestamp(row.lease_until),
    claimedBy: row.claimed_by == null ? null : String(row.claimed_by),
    createdAt: parseIsoTimestamp(row.created_at),
    updatedAt: parseIsoTimestamp(row.updated_at),
  };
}

function mapCityRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    cityCode: String(row.city_code),
    cityName: String(row.city_name),
    launchEnabled: Boolean(row.launch_enabled),
    pilotTier: String(row.pilot_tier) as (typeof PILOT_TIERS)[number],
    updatedByUserId: String(row.updated_by_user_id),
    updatedAt: parseIsoTimestamp(row.updated_at),
  };
}

function mapPolicyApprovalRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    policyKey: String(row.policy_key),
    version: Number(row.version),
    policySha256: String(row.policy_sha256),
    makerUserId: String(row.maker_user_id),
    checkerUserId: String(row.checker_user_id),
    decision: String(row.decision) as (typeof POLICY_DECISIONS)[number],
    effectiveDate: String(row.effective_date),
    createdAt: parseIsoTimestamp(row.created_at),
  };
}

export async function handleWaveFRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: WaveFApiContext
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
  if (!pathname.startsWith(GOVERNANCE_PREFIX)) {
    return false;
  }

  const principal = await resolveProductPrincipal(req, res, ctx);
  if (!principal) {
    // Response (401 or 403 CSRF/Origin) already written by resolveProductPrincipal.
    return true;
  }

  const subPath = pathname.slice(GOVERNANCE_PREFIX.length);
  const segments = subPath.split('/').filter(Boolean);
  const resource = segments[0];
  const seg1 = segments[1];

  const txCtx = {
    tenantId: principal.tenantId,
    ...(ctx.txRole ? { role: ctx.txRole } : {}),
  };

  try {
    // -----------------------------------------------------------------------
    // 1. GET / POST /api/v1/governance/dpdp-requests
    // -----------------------------------------------------------------------
    if (resource === 'dpdp-requests' && seg1 === undefined) {
      if (method === 'GET') {
        const keyset = parseKeysetParams(parsedUrl.searchParams, DPDP_SORT_ALLOWLIST, 'createdAt');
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
            if (principal.role !== 'ADMIN') {
              params.push(principal.userId);
              scopeSql = `requester_user_id = $${params.length}`;
            }
            const ks = buildKeysetClause(keyset.params, 'id', params.length + 1);
            params.push(...ks.values, keyset.params.limit + 1);
            const q = await client.query(
              `SELECT id, tenant_id, requester_user_id, request_kind, status,
                      legal_hold, statutory_retention_until::text AS statutory_retention_until,
                      reason_note, row_version, created_at, created_at::text AS created_at_cursor,
                      updated_at
               FROM atithi_product_v1.dpdp_requests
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
        sendOk(res, 200, { items: page.map(mapDpdpRequestRow), nextCursor });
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
          sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid DPDP request payload');
          return true;
        }
        const input = parsed.data;
        const cleanReason = input.reasonNote.trim();
        if (containsGovernancePii(cleanReason)) {
          sendErr(res, 400, 'NOTES_CONTAIN_PII', 'DPDP reason note must not contain raw PII');
          return true;
        }
        if (
          principal.role !== 'ADMIN' &&
          (input.legalHold === true || input.statutoryRetentionUntil != null)
        ) {
          sendErr(res, 403, 'FORBIDDEN', 'Only admins can set legal hold or statutory retention dates');
          return true;
        }
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const row = await withTenantTx(pool, txCtx, async (client) => {
          const requestId = crypto.randomUUID();
          const ins = await client.query(
            `INSERT INTO atithi_product_v1.dpdp_requests
               (id, tenant_id, requester_user_id, request_kind, status, legal_hold, statutory_retention_until, reason_note, row_version)
             VALUES ($1, $2, $3, $4, 'REQUESTED', $5, $6::date, $7, 1)
             RETURNING id, tenant_id, requester_user_id, request_kind, status,
                       legal_hold, statutory_retention_until::text AS statutory_retention_until,
                       reason_note, row_version, created_at, updated_at`,
            [
              requestId,
              principal.tenantId,
              principal.userId,
              input.requestKind,
              input.legalHold ?? false,
              input.statutoryRetentionUntil ?? null,
              cleanReason,
            ]
          );
          await client.query(
            `INSERT INTO atithi_product_v1.dpdp_request_outcomes
               (id, tenant_id, request_id, actor_user_id, outcome_status, summary)
             VALUES ($1, $2, $3, $4, 'REQUESTED', $5)`,
            [crypto.randomUUID(), principal.tenantId, requestId, principal.userId, cleanReason]
          );
          return ins.rows[0];
        });

        sendOk(res, 201, mapDpdpRequestRow(row));
        return true;
      }

      setMethodAllowHeader(res, ['GET', 'POST']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }

    // -----------------------------------------------------------------------
    // 2. PATCH /api/v1/governance/dpdp-requests/:id
    // -----------------------------------------------------------------------
    if (resource === 'dpdp-requests' && seg1 !== undefined && segments.length === 2) {
      if (method !== 'PATCH') {
        setMethodAllowHeader(res, ['PATCH']); // RFC 9110 15.5.6
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
        return true;
      }
      if (principal.role !== 'ADMIN') {
        sendErr(res, 403, 'FORBIDDEN', 'Only admins can update DPDP request status');
        return true;
      }
      if (!STRICT_UUID_REGEX.test(seg1)) {
        sendErr(res, 400, 'INVALID_ID', 'Invalid DPDP request UUID');
        return true;
      }
      const bodyRes = await readJsonBody(req);
      if (!bodyRes.ok) {
        sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
        return true;
      }
      const parsed = dpdpPatchSchema.safeParse(bodyRes.value);
      if (!parsed.success) {
        sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid DPDP request update payload');
        return true;
      }
      const input = parsed.data;
      const cleanSummary = input.summary.trim();
      if (containsGovernancePii(cleanSummary)) {
        sendErr(res, 400, 'NOTES_CONTAIN_PII', 'DPDP outcome summary must not contain raw PII');
        return true;
      }
      if (input.status === 'COMPLETED' || input.status === 'REJECTED') {
        sendErr(
          res,
          409,
          'USE_AUTHORITATIVE_SAFETY_ROUTE',
          'Terminal DPDP decisions require POST /api/v1/safety/dpdp/requests/:id/decide with Maker!=Checker and 5-minute MFA step-up'
        );
        return true;
      }
      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const todayIst = getIstIsoDate();
      const txRes = await withTenantTx(pool, txCtx, async (client) => {
        const curQ = await client.query(
          `SELECT id, request_kind, status, legal_hold,
                  statutory_retention_until::text AS statutory_retention_until,
                  row_version
           FROM atithi_product_v1.dpdp_requests
           WHERE id = $1
           FOR UPDATE`,
          [seg1.toLowerCase()]
        );
        if (curQ.rows.length === 0) return { kind: 'not_found' as const };
        const cur = curQ.rows[0];
        if (cur.status === 'COMPLETED' || cur.status === 'REJECTED') {
          return { kind: 'request_closed' as const };
        }
        if (Number(cur.row_version) !== input.rowVersion) {
          return { kind: 'version_conflict' as const };
        }
        const nextLegalHold = input.legalHold ?? Boolean(cur.legal_hold);
        const nextRetentionUntil =
          input.statutoryRetentionUntil !== undefined
            ? input.statutoryRetentionUntil
            : cur.statutory_retention_until == null
              ? null
              : String(cur.statutory_retention_until);

        const updQ = await client.query(
          `UPDATE atithi_product_v1.dpdp_requests
           SET status = $1,
               legal_hold = $2,
               statutory_retention_until = $3::date,
               row_version = row_version + 1,
               updated_at = now()
           WHERE id = $4 AND row_version = $5
           RETURNING id, tenant_id, requester_user_id, request_kind, status,
                     legal_hold, statutory_retention_until::text AS statutory_retention_until,
                     reason_note, row_version, created_at, updated_at`,
          [input.status, nextLegalHold, nextRetentionUntil, seg1.toLowerCase(), input.rowVersion]
        );
        if (updQ.rows.length === 0) return { kind: 'version_conflict' as const };

        await client.query(
          `INSERT INTO atithi_product_v1.dpdp_request_outcomes
             (id, tenant_id, request_id, actor_user_id, outcome_status, summary)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [crypto.randomUUID(), principal.tenantId, seg1.toLowerCase(), principal.userId, input.status, cleanSummary]
        );
        return { kind: 'ok' as const, row: updQ.rows[0] };
      });

      if (txRes.kind === 'not_found') {
        sendErr(res, 404, 'NOT_FOUND', 'DPDP request not found');
        return true;
      }
      if (txRes.kind === 'request_closed') {
        sendErr(res, 409, 'REQUEST_CLOSED', 'Closed DPDP requests cannot be modified');
        return true;
      }
      if (txRes.kind === 'version_conflict') {
        sendErr(res, 409, 'VERSION_CONFLICT', 'DPDP request was modified concurrently');
        return true;
      }
      sendOk(res, 200, mapDpdpRequestRow(txRes.row));
      return true;
    }

    // -----------------------------------------------------------------------
    // 3. GET / POST /api/v1/governance/templates
    // -----------------------------------------------------------------------
    if (resource === 'templates' && seg1 === undefined) {
      if (method === 'GET') {
        const keyset = parseKeysetParams(parsedUrl.searchParams, TEMPLATE_SORT_ALLOWLIST, 'createdAt');
        if (!keyset.ok) {
          sendErr(res, 400, keyset.code, keyset.error);
          return true;
        }
        const approvedOnly =
          principal.role !== 'ADMIN' || parsedUrl.searchParams.get('approvedOnly') === 'true';
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const rows = await runKeysetQuery(keyset.params.cursor !== null, () =>
          withTenantTx(pool, txCtx, async (client) => {
            const params: unknown[] = [];
            const scopeSql = approvedOnly ? 'approved = true' : 'TRUE';
            const ks = buildKeysetClause(keyset.params, 'id', params.length + 1);
            params.push(...ks.values, keyset.params.limit + 1);
            const q = await client.query(
              `SELECT id, tenant_id, template_key, purpose, locale, body_template, approved,
                      created_at, created_at::text AS created_at_cursor, updated_at
               FROM atithi_product_v1.notification_templates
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
                templateKey: 'template_key',
              }),
              String(page[page.length - 1].id)
            )
          : null;
        sendOk(res, 200, { items: page.map(mapTemplateRow), nextCursor });
        return true;
      }

      if (method === 'POST') {
        if (principal.role !== 'ADMIN') {
          sendErr(res, 403, 'FORBIDDEN', 'Only admins can manage notification templates');
          return true;
        }
        const bodyRes = await readJsonBody(req);
        if (!bodyRes.ok) {
          sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
          return true;
        }
        const parsed = templateUpsertSchema.safeParse(bodyRes.value);
        if (!parsed.success) {
          sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid notification template payload');
          return true;
        }
        const input = parsed.data;
        if (containsGovernancePii(input.purpose) || containsGovernancePii(input.bodyTemplate)) {
          sendErr(res, 400, 'NOTES_CONTAIN_PII', 'Template fields must not contain raw PII');
          return true;
        }
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const row = await withTenantTx(pool, txCtx, async (client) => {
          const q = await client.query(
            `INSERT INTO atithi_product_v1.notification_templates
               (id, tenant_id, template_key, purpose, locale, body_template, approved)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             ON CONFLICT (tenant_id, template_key, locale)
             DO UPDATE SET purpose = EXCLUDED.purpose,
                           body_template = EXCLUDED.body_template,
                           approved = EXCLUDED.approved,
                           updated_at = now()
             RETURNING id, tenant_id, template_key, purpose, locale, body_template, approved, created_at, updated_at`,
            [
              crypto.randomUUID(),
              principal.tenantId,
              input.templateKey,
              input.purpose.trim(),
              input.locale,
              input.bodyTemplate.trim(),
              input.approved ?? false,
            ]
          );
          return q.rows[0];
        });

        sendOk(res, 201, mapTemplateRow(row));
        return true;
      }

      setMethodAllowHeader(res, ['GET', 'POST']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }

    // -----------------------------------------------------------------------
    // 4. POST /api/v1/governance/outbox/claim (ADMIN only, FOR UPDATE SKIP LOCKED)
    // -----------------------------------------------------------------------
    if (resource === 'outbox' && seg1 === 'claim' && segments.length === 2) {
      if (method !== 'POST') {
        setMethodAllowHeader(res, ['POST']); // RFC 9110 15.5.6
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
        return true;
      }
      if (principal.role !== 'ADMIN') {
        sendErr(res, 403, 'FORBIDDEN', 'Only admins can claim notification outbox jobs');
        return true;
      }
      const bodyRes = await readJsonBody(req);
      if (!bodyRes.ok) {
        sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
        return true;
      }
      const parsed = outboxClaimSchema.safeParse(bodyRes.value);
      if (!parsed.success) {
        sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid outbox claim payload');
        return true;
      }
      const input = parsed.data;
      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const rows = await withTenantTx(pool, txCtx, async (client) => {
        await client.query(
          `UPDATE atithi_product_v1.notification_outbox
           SET status = 'FAILED',
               updated_at = now()
           WHERE status = 'CLAIMED'
             AND lease_until < now()
             AND attempts >= max_attempts`
        );

        const q = await client.query(
          `WITH candidates AS (
             SELECT id
             FROM atithi_product_v1.notification_outbox
             WHERE (
               status = 'PENDING'
               OR (status = 'CLAIMED' AND lease_until < now())
             )
               AND attempts < max_attempts
             ORDER BY created_at ASC, id ASC
             LIMIT $1
             FOR UPDATE SKIP LOCKED
           )
           UPDATE atithi_product_v1.notification_outbox o
           SET status = 'CLAIMED',
               attempts = o.attempts + 1,
               lease_until = now() + interval '5 minutes',
               claimed_by = $2,
               updated_at = now()
           FROM candidates c
           WHERE o.id = c.id
           RETURNING o.id, o.tenant_id, o.recipient_user_id, o.template_key, o.purpose, o.locale,
                     o.idempotency_key, o.status, o.attempts, o.max_attempts,
                     o.lease_until, o.claimed_by, o.created_at, o.updated_at`,
          [input.limit ?? 1, input.workerId.trim()]
        );
        return q.rows;
      });

      sendOk(res, 200, { items: rows.map(mapOutboxRow) });
      return true;
    }

    // -----------------------------------------------------------------------
    // 4b. GET /api/v1/governance/outbox/dead-letter (ADMIN only, FAILED queue)
    // -----------------------------------------------------------------------
    if (resource === 'outbox' && seg1 === 'dead-letter' && segments.length === 2) {
      if (method !== 'GET') {
        setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
        return true;
      }
      if (principal.role !== 'ADMIN') {
        sendErr(res, 403, 'FORBIDDEN', 'Only admins can inspect dead-letter notification jobs');
        return true;
      }
      const keyset = parseKeysetParams(parsedUrl.searchParams, OUTBOX_SORT_ALLOWLIST, 'createdAt');
      if (!keyset.ok) {
        sendErr(res, 400, keyset.code, keyset.error);
        return true;
      }
      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const { rows, failedCount } = await runKeysetQuery(keyset.params.cursor !== null, () =>
        withTenantTx(pool, txCtx, async (client) => {
          const params: unknown[] = [];
          const ks = buildKeysetClause(keyset.params, 'id', 1);
          params.push(...ks.values, keyset.params.limit + 1);
          const listQ = await client.query(
            `SELECT id, tenant_id, recipient_user_id, template_key, purpose, locale,
                    idempotency_key, status, attempts, max_attempts, lease_until, claimed_by,
                    created_at, created_at::text AS created_at_cursor, updated_at
             FROM atithi_product_v1.notification_outbox
             WHERE status = 'FAILED'
               AND ${ks.predicateSql}
             ${ks.orderBySql}
             LIMIT $${params.length}`,
            params
          );
          const countQ = await client.query(
            `SELECT COUNT(*)::int AS failed_count
             FROM atithi_product_v1.notification_outbox
             WHERE status = 'FAILED'`
          );
          return {
            rows: listQ.rows,
            failedCount: Number(countQ.rows[0]?.failed_count ?? 0),
          };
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
      sendOk(res, 200, { items: page.map(mapOutboxRow), nextCursor, failedCount });
      return true;
    }

    // -----------------------------------------------------------------------
    // 5. GET / POST /api/v1/governance/outbox (ADMIN only, DPDP consent gate)
    // -----------------------------------------------------------------------
    if (resource === 'outbox' && seg1 === undefined) {
      if (principal.role !== 'ADMIN') {
        sendErr(res, 403, 'FORBIDDEN', 'Only admins can view or enqueue notification outbox jobs');
        return true;
      }

      if (method === 'GET') {
        const keyset = parseKeysetParams(parsedUrl.searchParams, OUTBOX_SORT_ALLOWLIST, 'createdAt');
        if (!keyset.ok) {
          sendErr(res, 400, keyset.code, keyset.error);
          return true;
        }
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const rows = await runKeysetQuery(keyset.params.cursor !== null, () =>
          withTenantTx(pool, txCtx, async (client) => {
            const params: unknown[] = [];
            const ks = buildKeysetClause(keyset.params, 'id', 1);
            params.push(...ks.values, keyset.params.limit + 1);
            const q = await client.query(
              `SELECT id, tenant_id, recipient_user_id, template_key, purpose, locale,
                      idempotency_key, status, attempts, max_attempts, lease_until, claimed_by,
                      created_at, created_at::text AS created_at_cursor, updated_at
               FROM atithi_product_v1.notification_outbox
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
                status: 'status',
              }),
              String(page[page.length - 1].id)
            )
          : null;
        sendOk(res, 200, { items: page.map(mapOutboxRow), nextCursor });
        return true;
      }

      if (method === 'POST') {
        const bodyRes = await readJsonBody(req);
        if (!bodyRes.ok) {
          sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
          return true;
        }
        const parsed = outboxCreateSchema.safeParse(bodyRes.value);
        if (!parsed.success) {
          sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid notification outbox payload');
          return true;
        }
        const input = parsed.data;
        const recipientId = input.recipientUserId.toLowerCase();
        const cleanPurpose = input.purpose.trim();
        if (containsGovernancePii(cleanPurpose)) {
          sendErr(res, 400, 'NOTES_CONTAIN_PII', 'Outbox purpose must not contain raw PII');
          return true;
        }
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const txRes = await withTenantTx(pool, txCtx, async (client) => {
          const uq = await client.query(
            `SELECT id FROM atithi_product_v1.users WHERE id = $1 LIMIT 1`,
            [recipientId]
          );
          if (uq.rows.length === 0) return { kind: 'recipient_not_found' as const };

          const dupQ = await client.query(
            `SELECT id, tenant_id, recipient_user_id, template_key, purpose, locale,
                    idempotency_key, status, attempts, max_attempts, lease_until, claimed_by,
                    created_at, updated_at
             FROM atithi_product_v1.notification_outbox
             WHERE idempotency_key = $1
             LIMIT 1`,
            [input.idempotencyKey]
          );
          if (dupQ.rows.length > 0) {
            const existing = dupQ.rows[0];
            if (
              String(existing.recipient_user_id) !== recipientId ||
              String(existing.template_key) !== input.templateKey ||
              String(existing.purpose) !== cleanPurpose
            ) {
              return { kind: 'idempotency_conflict' as const };
            }
            return { kind: 'replayed' as const, row: existing };
          }

          // Strict latest DPDP consent check for (recipient, purpose)
          const consentQ = await client.query(
            `SELECT granted
             FROM atithi_product_v1.dpdp_consents
             WHERE user_id = $1
               AND purpose = $2
               AND request_type IN ('CONSENT', 'WITHDRAW')
             ORDER BY created_at DESC, id DESC
             LIMIT 1`,
            [recipientId, cleanPurpose]
          );
          if (consentQ.rows.length === 0 || consentQ.rows[0].granted !== true) {
            return { kind: 'consent_required' as const };
          }

          const ins = await client.query(
            `INSERT INTO atithi_product_v1.notification_outbox
               (id, tenant_id, recipient_user_id, template_key, purpose, locale, idempotency_key, status, attempts, max_attempts)
             VALUES ($1, $2, $3, $4, $5, $6, $7, 'PENDING', 0, $8)
             ON CONFLICT (tenant_id, idempotency_key) DO NOTHING
             RETURNING id, tenant_id, recipient_user_id, template_key, purpose, locale,
                       idempotency_key, status, attempts, max_attempts, lease_until, claimed_by,
                       created_at, updated_at`,
            [
              crypto.randomUUID(),
              principal.tenantId,
              recipientId,
              input.templateKey,
              cleanPurpose,
              input.locale,
              input.idempotencyKey,
              input.maxAttempts ?? 3,
            ]
          );
          if (ins.rows.length === 0) {
            return { kind: 'idempotency_conflict' as const };
          }
          return { kind: 'created' as const, row: ins.rows[0] };
        });

        if (txRes.kind === 'recipient_not_found') {
          sendErr(res, 404, 'RECIPIENT_NOT_FOUND', 'Recipient user not found in tenant');
          return true;
        }
        if (txRes.kind === 'consent_required') {
          sendErr(res, 409, 'CONSENT_REQUIRED', 'Latest granted DPDP consent is required before enqueueing notification');
          return true;
        }
        if (txRes.kind === 'idempotency_conflict') {
          sendErr(res, 409, 'IDEMPOTENCY_CONFLICT', 'Idempotency key was already used for a different notification');
          return true;
        }
        if (txRes.kind === 'replayed') {
          sendOk(res, 200, { ...mapOutboxRow(txRes.row), replayed: true });
          return true;
        }
        sendOk(res, 201, { ...mapOutboxRow(txRes.row), replayed: false });
        return true;
      }

      setMethodAllowHeader(res, ['GET', 'POST']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }

    // -----------------------------------------------------------------------
    // 6. GET / POST /api/v1/governance/cities (default-deny city launch config)
    // -----------------------------------------------------------------------
    if (resource === 'cities' && seg1 === undefined) {
      if (method === 'GET') {
        const keyset = parseKeysetParams(parsedUrl.searchParams, CITY_SORT_ALLOWLIST, 'updatedAt');
        if (!keyset.ok) {
          sendErr(res, 400, keyset.code, keyset.error);
          return true;
        }
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const rows = await runKeysetQuery(keyset.params.cursor !== null, () =>
          withTenantTx(pool, txCtx, async (client) => {
            const params: unknown[] = [];
            const ks = buildKeysetClause(keyset.params, 'id', 1);
            params.push(...ks.values, keyset.params.limit + 1);
            const q = await client.query(
              `SELECT id, tenant_id, city_code, city_name, launch_enabled, pilot_tier,
                      updated_by_user_id, updated_at, updated_at::text AS updated_at_cursor
               FROM atithi_product_v1.city_launch_configs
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
                updatedAt: 'updated_at_cursor',
                cityCode: 'city_code',
              }),
              String(page[page.length - 1].id)
            )
          : null;
        sendOk(res, 200, { items: page.map(mapCityRow), nextCursor });
        return true;
      }

      if (method === 'POST') {
        if (principal.role !== 'ADMIN') {
          sendErr(res, 403, 'FORBIDDEN', 'Only admins can update city launch configurations');
          return true;
        }
        const bodyRes = await readJsonBody(req);
        if (!bodyRes.ok) {
          sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
          return true;
        }
        const parsed = cityUpsertSchema.safeParse(bodyRes.value);
        if (!parsed.success) {
          sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid city launch config payload');
          return true;
        }
        const input = parsed.data;
        const cleanCityName = input.cityName.trim();
        if (containsGovernancePii(cleanCityName)) {
          sendErr(res, 400, 'NOTES_CONTAIN_PII', 'City name must not contain raw PII');
          return true;
        }
        const launchEnabled = input.launchEnabled ?? false;
        const pilotTier = input.pilotTier ?? 'DARK';
        if (launchEnabled && pilotTier === 'DARK') {
          sendErr(res, 400, 'INVALID_CITY_CONFIG', 'DARK cities cannot have launchEnabled=true');
          return true;
        }
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const row = await withTenantTx(pool, txCtx, async (client) => {
          const q = await client.query(
            `INSERT INTO atithi_product_v1.city_launch_configs
               (id, tenant_id, city_code, city_name, launch_enabled, pilot_tier, updated_by_user_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             ON CONFLICT (tenant_id, city_code)
             DO UPDATE SET city_name = EXCLUDED.city_name,
                           launch_enabled = EXCLUDED.launch_enabled,
                           pilot_tier = EXCLUDED.pilot_tier,
                           updated_by_user_id = EXCLUDED.updated_by_user_id,
                           updated_at = now()
             RETURNING id, tenant_id, city_code, city_name, launch_enabled, pilot_tier, updated_by_user_id, updated_at`,
            [
              crypto.randomUUID(),
              principal.tenantId,
              input.cityCode,
              cleanCityName,
              launchEnabled,
              pilotTier,
              principal.userId,
            ]
          );
          return q.rows[0];
        });

        sendOk(res, 201, mapCityRow(row));
        return true;
      }

      setMethodAllowHeader(res, ['GET', 'POST']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }

    // -----------------------------------------------------------------------
    // 7. GET / POST /api/v1/governance/policy-approvals (append-only maker-checker)
    // -----------------------------------------------------------------------
    if (resource === 'policy-approvals' && seg1 === undefined) {
      if (method === 'GET') {
        if (principal.role !== 'ADMIN') {
          sendErr(res, 403, 'FORBIDDEN', 'Policy approvals are restricted to ADMIN role');
          return true;
        }
        const keyset = parseKeysetParams(parsedUrl.searchParams, POLICY_SORT_ALLOWLIST, 'createdAt');
        if (!keyset.ok) {
          sendErr(res, 400, keyset.code, keyset.error);
          return true;
        }
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const rows = await runKeysetQuery(keyset.params.cursor !== null, () =>
          withTenantTx(pool, txCtx, async (client) => {
            const params: unknown[] = [];
            const ks = buildKeysetClause(keyset.params, 'id', 1);
            params.push(...ks.values, keyset.params.limit + 1);
            const q = await client.query(
              `SELECT id, tenant_id, policy_key, version, policy_sha256,
                      maker_user_id, checker_user_id, decision,
                      effective_date::text AS effective_date,
                      created_at, created_at::text AS created_at_cursor
               FROM atithi_product_v1.policy_approvals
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
                effectiveDate: 'effective_date',
              }),
              String(page[page.length - 1].id)
            )
          : null;
        sendOk(res, 200, { items: page.map(mapPolicyApprovalRow), nextCursor });
        return true;
      }

      if (method === 'POST') {
        if (principal.role !== 'ADMIN') {
          sendErr(res, 403, 'FORBIDDEN', 'Only admins can record policy approval decisions');
          return true;
        }
        const bodyRes = await readJsonBody(req);
        if (!bodyRes.ok) {
          sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
          return true;
        }
        const parsed = policyApprovalCreateSchema.safeParse(bodyRes.value);
        if (!parsed.success) {
          sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid policy approval payload');
          return true;
        }
        const input = parsed.data;
        const checkerUserId = principal.userId.toLowerCase();
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        let txRes:
          | { kind: 'proposal_not_found' }
          | { kind: 'proposal_hash_mismatch' }
          | { kind: 'proposal_maker_missing' }
          | { kind: 'forged_maker' }
          | { kind: 'self_approval' }
          | { kind: 'maker_not_found' }
          | { kind: 'invalid_maker_role' }
          | { kind: 'ok'; row: Record<string, unknown> };
        try {
          txRes = await withTenantTx(pool, txCtx, async (client) => {
            const pq = await client.query<{
              id?: unknown;
              policy_key?: unknown;
              version?: unknown;
              policy_sha256?: unknown;
              maker_user_id?: unknown;
            }>(
              `SELECT id, policy_key, version, policy_sha256, maker_user_id
               FROM atithi_product_v1.policy_proposals
               WHERE tenant_id = $1 AND policy_key = $2 AND version = $3
               LIMIT 1`,
              [principal.tenantId, input.policyKey, input.version]
            );
            if (pq.rows.length === 0) {
              return { kind: 'proposal_not_found' as const };
            }
            const proposal = pq.rows[0];
            const persistedSha256 =
              typeof proposal.policy_sha256 === 'string'
                ? proposal.policy_sha256.trim().toLowerCase()
                : '';
            if (persistedSha256 && persistedSha256 !== input.policySha256.toLowerCase()) {
              return { kind: 'proposal_hash_mismatch' as const };
            }
            const persistedMakerUserId =
              typeof proposal.maker_user_id === 'string'
                ? proposal.maker_user_id.trim().toLowerCase()
                : '';
            if (!STRICT_UUID_REGEX.test(persistedMakerUserId)) {
              return { kind: 'proposal_maker_missing' as const };
            }
            // A caller-supplied makerUserId is only a consistency assertion. It must match the
            // persisted maker from the proposal ledger; any other value is a forged maker.
            const claimedMakerUserId =
              typeof input.makerUserId === 'string' ? input.makerUserId.trim().toLowerCase() : undefined;
            if (claimedMakerUserId !== undefined && claimedMakerUserId !== persistedMakerUserId) {
              return { kind: 'forged_maker' as const };
            }
            const makerUserId = persistedMakerUserId;
            if (makerUserId === checkerUserId) {
              return { kind: 'self_approval' as const };
            }

            const uq = await client.query(
              `SELECT role FROM atithi_product_v1.users WHERE id = $1 LIMIT 1`,
              [makerUserId]
            );
            if (uq.rows.length === 0) return { kind: 'maker_not_found' as const };
            const makerRole = String(uq.rows[0].role);
            if (makerRole !== 'ADMIN' && makerRole !== 'BUYER') {
              return { kind: 'invalid_maker_role' as const };
            }

            const ins = await client.query(
              `INSERT INTO atithi_product_v1.policy_approvals
                 (id, tenant_id, policy_key, version, policy_sha256, maker_user_id, checker_user_id, decision, effective_date)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::date)
               RETURNING id, tenant_id, policy_key, version, policy_sha256,
                         maker_user_id, checker_user_id, decision,
                         effective_date::text AS effective_date, created_at`,
              [
                crypto.randomUUID(),
                principal.tenantId,
                input.policyKey,
                input.version,
                input.policySha256,
                makerUserId,
                checkerUserId,
                input.decision,
                input.effectiveDate,
              ]
            );
            return { kind: 'ok' as const, row: ins.rows[0] };
          });
        } catch (err) {
          const pgCode =
            typeof err === 'object' && err !== null && 'code' in err
              ? String((err as { code?: unknown }).code ?? '')
              : '';
          // Missing relation is a server-side schema fault, never a 404 for the caller's proposal.
          if (pgCode === '42P01') {
            sendErr(res, 503, 'SCHEMA_UNAVAILABLE', 'Policy proposal ledger is unavailable');
            return true;
          }
          // Duplicate (tenant, policy_key, version) decision is a conflict, not a server fault.
          if (pgCode === '23505') {
            sendErr(res, 409, 'CONFLICT', 'A decision already exists for this policy version');
            return true;
          }
          throw err;
        }

        if (txRes.kind === 'forged_maker') {
          sendErr(res, 400, 'FORGED_MAKER_REJECTED', 'makerUserId does not match the persisted policy proposal maker');
          return true;
        }
        if (txRes.kind === 'proposal_not_found') {
          sendErr(res, 404, 'PROPOSAL_NOT_FOUND', 'Persisted policy proposal not found');
          return true;
        }
        if (txRes.kind === 'proposal_hash_mismatch') {
          sendErr(res, 409, 'PROPOSAL_HASH_MISMATCH', 'Policy SHA-256 does not match persisted proposal');
          return true;
        }
        if (txRes.kind === 'proposal_maker_missing') {
          sendErr(res, 409, 'PROPOSAL_MAKER_MISSING', 'Persisted policy proposal is missing a valid makerUserId');
          return true;
        }
        if (txRes.kind === 'self_approval') {
          sendErr(res, 400, 'SELF_APPROVAL_FORBIDDEN', 'Checker cannot approve or reject their own policy proposal');
          return true;
        }
        if (txRes.kind === 'maker_not_found') {
          sendErr(res, 404, 'MAKER_NOT_FOUND', 'Maker user not found in tenant');
          return true;
        }
        if (txRes.kind === 'invalid_maker_role') {
          sendErr(res, 400, 'INVALID_MAKER_ROLE', 'Policy maker must hold ADMIN or BUYER role');
          return true;
        }
        sendOk(res, 201, mapPolicyApprovalRow(txRes.row));
        return true;
      }

      setMethodAllowHeader(res, ['GET', 'POST']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }

    sendErr(res, 404, 'NOT_FOUND', 'Governance endpoint not found');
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
