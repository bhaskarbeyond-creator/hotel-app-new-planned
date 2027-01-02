/**
 * AtithiOps V14.73.0 — Wave U / U.2 Granular ADMIN Controls & Live Feature-Flag API
 * Mounted under `/api/wave-u/*`:
 *   - GET   /api/wave-u/admin/tenants
 *   - POST  /api/wave-u/admin/tenants
 *   - PATCH /api/wave-u/admin/tenants/:id/status
 *   - GET   /api/wave-u/admin/feature-flags
 *   - GET   /api/wave-u/admin/feature-flags/check?key=<flag_key>
 *   - POST  /api/wave-u/admin/feature-flags/propose
 *   - POST  /api/wave-u/admin/feature-flags/:id/decide
 *   - GET   /api/wave-u/admin/control-audit
 *
 * Security & Compliance Guarantees:
 *   - Every route strictly requires authenticated `ADMIN` role (`401` / `403`).
 *   - NO runtime RBAC editor, NO SUPER_ADMIN break-glass.
 *   - Maker-checker enforced server-side on feature flag decisions (`requested_by === principal.userId` -> `403 SELF_APPROVAL_FORBIDDEN`).
 *   - Forced-RLS tenant-scoped transactions (`withTenantTx`).
 *   - 60s TTL restricted DB role guard (`!rolsuper && !rolbypassrls` -> `503 DB_ROLE_UNSAFE`).
 *   - PII scrubber on `reason` (strips tokens, emails, phones, PAN/Aadhaar, OTP, exact GPS, control chars).
 *   - Keyset pagination on list endpoints.
 *   - ₹0 worker fee forever; ZERO worker wallets.
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import * as z from 'zod/mini';
import { STRICT_UUID_REGEX, withTenantTx, type QueryablePool } from './db';
import { setMethodAllowHeader } from './v4MethodAllowHeader';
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

const WAVE_U_PREFIX = '/api/wave-u/';
const MAX_BODY_BYTES = 16 * 1024;
export const WAVE_U_DB_ROLE_CACHE_TTL_MS = 60_000;

export const TENANT_BUSINESS_TYPES = [
  'HOTEL',
  'BANQUET',
  'CATERER',
  'EVENT_COMPANY',
  'AGENCY',
] as const;
export type TenantBusinessType = (typeof TENANT_BUSINESS_TYPES)[number];

export const TENANT_LIFECYCLE_STATUSES = [
  'PROVISIONED',
  'ACTIVE',
  'SUSPENDED',
  'ARCHIVED',
] as const;
export type TenantLifecycleStatus = (typeof TENANT_LIFECYCLE_STATUSES)[number];

export const FLAG_DECISIONS = ['APPROVE', 'REJECT'] as const;
export type FlagDecision = (typeof FLAG_DECISIONS)[number];

export const TENANT_CODE_REGEX = /^[A-Z0-9_-]{3,32}$/;
export const FLAG_KEY_REGEX = /^[a-z][a-z0-9_]{2,48}$/;

export const DEFAULT_BOOTSTRAP_FEATURE_FLAGS = [
  'multi_hotel_bidding',
  'roster_blasts',
  'dpdp_auto_export',
] as const;

const CONTROL_CHARS_REGEX = /[\u0000-\u001F\u007F]/g;
const BEARER_REGEX = /\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/gi;
const JWT_LIKE_REGEX = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\b/g;
const EMAIL_REGEX = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PAN_REGEX = /\b[A-Z]{5}\d{4}[A-Z]\b/gi;
const AADHAAR_REGEX = /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g;
const PHONE_IN_REGEX = /(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}\b/g;
const TEN_DIGIT_REGEX = /\b\d{10}\b/g;
const EXACT_GPS_PAIR_REGEX = /-?\d{1,3}\.\d{3,}\s*,\s*-?\d{1,3}\.\d{3,}/g;
const OTP_KV_REGEX = /\b(otp|code|pin|token|api_key|apikey)\s*[:=]\s*[^\s&;,]+/gi;

const MAX_REASON_LENGTH = 240;

const TENANT_TRANSITION_MATRIX: Readonly<Record<TenantLifecycleStatus, readonly TenantLifecycleStatus[]>> = {
  PROVISIONED: ['ACTIVE', 'ARCHIVED'],
  ACTIVE: ['SUSPENDED', 'ARCHIVED'],
  SUSPENDED: ['ACTIVE', 'ARCHIVED'],
  ARCHIVED: [],
};

/**
 * Pure transition validator for O-01 tenant lifecycle.
 * `ARCHIVED` is strictly terminal.
 */
export function isValidTenantTransition(
  from: TenantLifecycleStatus,
  to: TenantLifecycleStatus
): boolean {
  return TENANT_TRANSITION_MATRIX[from].includes(to);
}

export function validateTenantCode(raw: string): boolean {
  return TENANT_CODE_REGEX.test(raw);
}

export function validateFlagKey(raw: string): boolean {
  return FLAG_KEY_REGEX.test(raw);
}

/**
 * Scrubs raw PII, secrets, tokens, emails, phones, PAN/Aadhaar, OTPs, and exact GPS from admin audit reasons.
 */
export function scrubAdminReason(raw: string): string {
  const cleaned = String(raw ?? '')
    .replace(CONTROL_CHARS_REGEX, ' ')
    .replace(BEARER_REGEX, 'Bearer [REDACTED]')
    .replace(JWT_LIKE_REGEX, '[JWT_REDACTED]')
    .replace(EMAIL_REGEX, '[EMAIL_REDACTED]')
    .replace(PAN_REGEX, '[PAN_REDACTED]')
    .replace(AADHAAR_REGEX, '[AADHAAR_REDACTED]')
    .replace(PHONE_IN_REGEX, '[PHONE_REDACTED]')
    .replace(TEN_DIGIT_REGEX, '[PHONE_REDACTED]')
    .replace(EXACT_GPS_PAIR_REGEX, '[GPS_REDACTED]')
    .replace(OTP_KV_REGEX, '$1=[REDACTED]')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > MAX_REASON_LENGTH ? cleaned.slice(0, MAX_REASON_LENGTH) : cleaned;
}

export interface WaveUApiContext {
  pool: QueryablePool | null;
  productApiCtx: ProductApiContext;
  txRole?: 'app_runtime';
}

interface WaveUPrincipal {
  userId: string;
  tenantId: string;
  role: ProductRole;
}

const verifiedRoleCache = new WeakMap<
  QueryablePool,
  { isSafe: boolean; checkedAtMs: number }
>();

export function clearWaveURestrictedDbRoleCacheForPool(pool: QueryablePool): void {
  verifiedRoleCache.delete(pool);
}

export interface FeatureFlagQueryableClient {
  query(text: string, values?: unknown[]): Promise<{ rows: unknown[] }>;
}

export interface TenantFeatureFlagState {
  exists: boolean;
  enabled: boolean;
  changeStatus: string | null;
}

/**
 * Transaction-scoped RLS-safe feature flag state lookup.
 * Caller MUST pass a PoolClient obtained inside `withTenantTx` so RLS applies cleanly
 * and no session-level `SET ROLE` can ever leak.
 * Fail-closed: returns `{ exists: false, enabled: false, changeStatus: null }`
 * if the table is missing (isolated legacy harnesses) or no row exists.
 */
export async function getTenantFeatureFlagState(
  client: FeatureFlagQueryableClient,
  tenantId: string,
  flagKey: string
): Promise<TenantFeatureFlagState> {
  if (!STRICT_UUID_REGEX.test(tenantId) || !FLAG_KEY_REGEX.test(flagKey)) {
    return { exists: false, enabled: false, changeStatus: null };
  }
  const tblQ = await client.query(
    `SELECT to_regclass('atithi_product_v1.tenant_feature_flags') AS tbl`
  );
  const tblRow = tblQ.rows[0] as { tbl?: unknown } | undefined;
  if (!tblRow || !tblRow.tbl) {
    return { exists: false, enabled: false, changeStatus: null };
  }
  const flagQ = await client.query(
    `SELECT enabled, change_status
     FROM atithi_product_v1.tenant_feature_flags
     WHERE tenant_id = $1 AND flag_key = $2
     LIMIT 1`,
    [tenantId.toLowerCase(), flagKey]
  );
  const row = flagQ.rows[0] as { enabled?: unknown; change_status?: unknown } | undefined;
  if (!row) {
    return { exists: false, enabled: false, changeStatus: null };
  }
  return {
    exists: true,
    enabled: row.enabled === true,
    changeStatus: row.change_status != null ? String(row.change_status) : null,
  };
}

/**
 * Fail-closed transaction-scoped boolean check for a tenant feature flag.
 * Returns `false` if the table is absent, no row exists, or `enabled` is not `true`.
 */
export async function isTenantFeatureEnabled(
  client: FeatureFlagQueryableClient,
  tenantId: string,
  flagKey: string
): Promise<boolean> {
  const state = await getTenantFeatureFlagState(client, tenantId, flagKey);
  return state.enabled;
}

const TENANT_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'tl.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
};

const FLAG_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  updatedAt: { sqlExpr: 'tf.updated_at', pgType: 'timestamptz', defaultDir: 'desc' },
};

const AUDIT_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'ac.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
};

const createTenantSchema = z.object({
  tenantCode: z.string().check(z.refine((v) => TENANT_CODE_REGEX.test(v))),
  displayName: z.string().check(z.minLength(2), z.maxLength(120)),
  businessType: z.enum(TENANT_BUSINESS_TYPES),
  reason: z.string().check(z.minLength(3), z.maxLength(400)),
  bootstrapAdminUserId: z.optional(z.string().check(z.refine((v) => STRICT_UUID_REGEX.test(v)))),
  bootstrapRoleContextLabel: z.optional(z.string().check(z.minLength(1), z.maxLength(80))),
});

const patchTenantStatusSchema = z.object({
  status: z.enum(TENANT_LIFECYCLE_STATUSES),
  expectedRowVersion: z.number().check(z.int(), z.minimum(1)),
  reason: z.string().check(z.minLength(3), z.maxLength(400)),
});

const proposeFlagSchema = z.object({
  flagKey: z.string().check(z.refine((v) => FLAG_KEY_REGEX.test(v))),
  pendingEnabled: z.boolean(),
  reason: z.string().check(z.minLength(3), z.maxLength(400)),
});

const decideFlagSchema = z.object({
  decision: z.enum(FLAG_DECISIONS),
  expectedRowVersion: z.optional(z.number().check(z.int(), z.minimum(1))),
  reason: z.string().check(z.minLength(3), z.maxLength(400)),
});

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

class KeysetCursorError extends Error {
  constructor() {
    super('Invalid pagination cursor');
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

function sendOk(res: ServerResponse, status: number, data: unknown): void {
  sendJson(res, status, { ok: true, data });
}

function sendErr(
  res: ServerResponse,
  status: number,
  code: string,
  error: string,
  extra?: Record<string, unknown>
): void {
  sendJson(res, status, { ok: false, code, error, ...(extra ?? {}) });
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BODY_BYTES) throw new PayloadTooLargeError();
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) throw new InvalidJsonError();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new InvalidJsonError();
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new InvalidJsonError();
  }
  return parsed as Record<string, unknown>;
}

async function resolveAdminPrincipal(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: WaveUApiContext
): Promise<WaveUPrincipal | null> {
  if (!ctx.productApiCtx.productSessionSecret) {
    sendErr(res, 401, 'AUTH_REQUIRED', 'Sign in as ADMIN to access admin controls');
    return null;
  }
  const auth = await authenticateProductRequest(req, ctx.productApiCtx);
  if (!auth.ok) {
    if (auth.status === 403) {
      sendErr(res, 403, auth.error, auth.reason ?? 'Cross-origin or CSRF check failed');
      return null;
    }
    const msg =
      auth.error === 'SESSION_IDLE_TIMEOUT'
        ? 'Session expired due to inactivity'
        : auth.error === 'SESSION_EXPIRED'
          ? 'Session exceeded maximum 8-hour lifetime'
          : auth.error === 'TOKEN_REVOKED'
            ? 'Session has been revoked or expired'
            : 'Sign in as ADMIN to access admin controls';
    sendErr(res, 401, 'AUTH_REQUIRED', msg);
    return null;
  }
  const role = auth.claims.role as ProductRole;
  if (role !== 'ADMIN') {
    sendErr(res, 403, 'FORBIDDEN', 'Only ADMIN may access Wave U admin controls');
    return null;
  }
  return {
    userId: auth.claims.sub.toLowerCase(),
    tenantId: auth.claims.tenantId.toLowerCase(),
    role,
  };
}

async function requireSafePool(
  res: ServerResponse,
  ctx: WaveUApiContext
): Promise<QueryablePool | null> {
  if (!ctx.pool) {
    sendErr(res, 503, 'DATABASE_UNAVAILABLE', 'Database connection is not configured');
    return null;
  }
  const now = Date.now();
  const cached = verifiedRoleCache.get(ctx.pool);
  if (cached && now - cached.checkedAtMs < WAVE_U_DB_ROLE_CACHE_TTL_MS) {
    if (!cached.isSafe) {
      sendErr(res, 503, 'DB_ROLE_UNSAFE', 'Database role must be non-superuser with no BYPASSRLS');
      return null;
    }
    return ctx.pool;
  }
  const roleQ = await ctx.pool.query(
    `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user LIMIT 1`
  );
  const row = roleQ.rows[0] as { rolsuper?: boolean; rolbypassrls?: boolean } | undefined;
  const isSafe = Boolean(row && !row.rolsuper && !row.rolbypassrls);
  verifiedRoleCache.set(ctx.pool, { isSafe, checkedAtMs: now });
  if (!isSafe) {
    sendErr(res, 503, 'DB_ROLE_UNSAFE', 'Database role must be non-superuser with no BYPASSRLS');
    return null;
  }
  return ctx.pool;
}

function mapTenantRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    tenantCode: String(row.tenant_code),
    displayName: String(row.display_name),
    businessType: String(row.business_type) as TenantBusinessType,
    status: String(row.status) as TenantLifecycleStatus,
    reason: String(row.reason),
    rowVersion: Number(row.row_version),
    createdBy: String(row.created_by),
    updatedBy: String(row.updated_by),
    createdAt: String(row.created_at_text ?? row.created_at),
    updatedAt: String(row.updated_at_text ?? row.updated_at),
  };
}

function mapFlagRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    flagKey: String(row.flag_key),
    enabled: Boolean(row.enabled),
    pendingEnabled: row.pending_enabled === null || row.pending_enabled === undefined ? null : Boolean(row.pending_enabled),
    changeStatus: String(row.change_status) as 'STABLE' | 'PENDING_APPROVAL',
    requestedBy: row.requested_by ? String(row.requested_by) : null,
    approvedBy: row.approved_by ? String(row.approved_by) : null,
    reason: String(row.reason),
    rowVersion: Number(row.row_version),
    updatedAt: String(row.updated_at_text ?? row.updated_at),
  };
}

function mapAuditRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    entityType: String(row.entity_type) as 'TENANT_LIFECYCLE' | 'FEATURE_FLAG',
    entityId: String(row.entity_id),
    action: String(row.action),
    actorUserId: String(row.actor_user_id),
    beforeJson: row.before_json ?? null,
    afterJson: row.after_json,
    reason: String(row.reason),
    createdAt: String(row.created_at_text ?? row.created_at),
  };
}

function mapPgError(err: unknown): { status: number; code: string; error: string } {
  const code = typeof err === 'object' && err && 'code' in err ? String((err as { code: unknown }).code) : '';
  if (code === '23505') return { status: 409, code: 'CONFLICT_DUPLICATE', error: 'A record with this unique key already exists' };
  if (code === '23514' || code === '22P02') return { status: 400, code: 'VALIDATION_FAILED', error: 'Input violates schema constraints' };
  if (code === '42501') return { status: 403, code: 'FORBIDDEN', error: 'Insufficient database privileges' };
  if (code === 'P0001') return { status: 409, code: 'IMMUTABLE_RECORD', error: 'Record mutation is forbidden' };
  return { status: 500, code: 'INTERNAL_ERROR', error: 'Unexpected admin control error' };
}

export async function handleWaveURequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: WaveUApiContext
): Promise<boolean> {
  const rawUrl = req.url ?? '/';
  const parsedUrl = new URL(rawUrl, 'http://127.0.0.1');
  const pathname = parsedUrl.pathname;
  if (!pathname.startsWith(WAVE_U_PREFIX)) {
    return false;
  }
  const subpath = pathname.slice(WAVE_U_PREFIX.length);
  const method = (req.method ?? 'GET').toUpperCase();

  try {
    const principal = await resolveAdminPrincipal(req, res, ctx);
    if (!principal) return true;

    const txOpts = { tenantId: principal.tenantId, role: ctx.txRole };

    // ── GET/POST /api/wave-u/admin/tenants ─────────────────────────────────
    if (subpath === 'admin/tenants') {
      if (method === 'GET') {
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const kp = parseKeysetParams(parsedUrl.searchParams, TENANT_SORT_ALLOWLIST, 'createdAt');
        if (!kp.ok) throw new KeysetCursorError();

        const data = await withTenantTx(pool, txOpts, async (c) => {
          const ks = buildKeysetClause(kp.params, 'tl.id', 2);
          const allParams: unknown[] = [principal.tenantId, ...ks.values, kp.params.limit + 1];
          const limitIdx = allParams.length;
          const q = await c.query(
            `SELECT tl.id, tl.tenant_id, tl.tenant_code, tl.display_name, tl.business_type,
                    tl.status, tl.reason, tl.row_version, tl.created_by, tl.updated_by,
                    tl.created_at::text AS created_at_text, tl.updated_at::text AS updated_at_text
             FROM atithi_product_v1.tenant_lifecycle_records tl
             WHERE tl.tenant_id = $1 AND ${ks.predicateSql}
             ${ks.orderBySql}
             LIMIT $${limitIdx}`,
            allParams
          );
          const rows = q.rows as Record<string, unknown>[];
          const hasMore = rows.length > kp.params.limit;
          const slice = hasMore ? rows.slice(0, kp.params.limit) : rows;
          const items = slice.map(mapTenantRow);
          const last = slice[slice.length - 1];
          const nextCursor =
            hasMore && last
              ? encodeKeysetCursor(kp.params.sortKey, String(last.created_at_text), String(last.id))
              : null;
          return { items, nextCursor };
        });
        sendOk(res, 200, data);
        return true;
      }

      if (method === 'POST') {
        const body = await readJsonBody(req);
        const parsed = createTenantSchema.safeParse(body);
        if (!parsed.success) {
          sendErr(res, 400, 'VALIDATION_FAILED', 'Valid tenantCode, displayName, businessType, and reason are required');
          return true;
        }
        const cleanName = scrubAdminReason(parsed.data.displayName).slice(0, 120);
        const cleanReason = scrubAdminReason(parsed.data.reason);
        if (cleanName.length < 2 || cleanReason.length < 3) {
          sendErr(res, 400, 'VALIDATION_FAILED', 'displayName and reason must remain meaningful after PII scrubbing');
          return true;
        }

        const cleanContextLabel =
          (parsed.data.bootstrapRoleContextLabel
            ? scrubAdminReason(parsed.data.bootstrapRoleContextLabel).slice(0, 80)
            : '') || 'Provisioned Admin Context';
        const bootstrapAdminUserId = parsed.data.bootstrapAdminUserId
          ? parsed.data.bootstrapAdminUserId.toLowerCase()
          : null;

        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const created = await withTenantTx(pool, txOpts, async (c) => {
          let hasRoleCtxTable = false;
          if (bootstrapAdminUserId) {
            const userQ = await c.query(
              `SELECT 1 FROM atithi_product_v1.users WHERE tenant_id = $1 AND id = $2 LIMIT 1`,
              [principal.tenantId, bootstrapAdminUserId]
            );
            if (userQ.rows.length === 0) {
              return { kind: 'INVALID_BOOTSTRAP_USER' as const };
            }
            const tblQ = await c.query(
              `SELECT to_regclass('atithi_product_v1.tenant_role_contexts') IS NOT NULL AS has_ctx`
            );
            hasRoleCtxTable = Boolean((tblQ.rows[0] as { has_ctx?: unknown } | undefined)?.has_ctx);
          }

          const ins = await c.query(
            `INSERT INTO atithi_product_v1.tenant_lifecycle_records
               (tenant_id, tenant_code, display_name, business_type, status, reason, row_version, created_by, updated_by)
             VALUES ($1, $2, $3, $4, 'PROVISIONED', $5, 1, $6, $6)
             RETURNING id, tenant_id, tenant_code, display_name, business_type, status, reason,
                       row_version, created_by, updated_by,
                       created_at::text AS created_at_text, updated_at::text AS updated_at_text`,
            [
              principal.tenantId,
              parsed.data.tenantCode,
              cleanName,
              parsed.data.businessType,
              cleanReason,
              principal.userId,
            ]
          );
          const item = mapTenantRow(ins.rows[0] as Record<string, unknown>);
          await c.query(
            `INSERT INTO atithi_product_v1.admin_control_audit_log
               (tenant_id, entity_type, entity_id, action, actor_user_id, before_json, after_json, reason)
             VALUES ($1, 'TENANT_LIFECYCLE', $2, 'PROVISION', $3, NULL, $4::jsonb, $5)`,
            [principal.tenantId, item.id, principal.userId, JSON.stringify(item), cleanReason]
          );

          const bootstrapRes = await c.query(
            `INSERT INTO atithi_product_v1.tenant_feature_flags
               (tenant_id, flag_key, enabled, pending_enabled, change_status, requested_by, approved_by, reason, row_version)
             SELECT
               $1,
               fk,
               false,
               NULL,
               'STABLE',
               NULL,
               NULL,
               $2,
               1
             FROM unnest($3::text[]) AS fk
             ON CONFLICT (tenant_id, flag_key) DO NOTHING
             RETURNING flag_key`,
            [
              principal.tenantId,
              'Fail-closed default flag on tenant provision',
              [...DEFAULT_BOOTSTRAP_FEATURE_FLAGS],
            ]
          );
          const insertedKeys = (bootstrapRes.rows as Array<{ flag_key: unknown }>).map((r) =>
            String(r.flag_key)
          );
          const bootstrappedFlagsCount = insertedKeys.length;

          if (insertedKeys.length > 0) {
            await c.query(
              `INSERT INTO atithi_product_v1.admin_control_audit_log
                 (tenant_id, entity_type, entity_id, action, actor_user_id, before_json, after_json, reason)
               VALUES ($1, 'FEATURE_FLAG', $2, 'BOOTSTRAP_FLAGS', $3, NULL, $4::jsonb, $5)`,
              [
                principal.tenantId,
                item.id,
                principal.userId,
                JSON.stringify({
                  bootstrappedKeys: insertedKeys,
                  enabled: false,
                }),
                'Transactional fail-closed feature flag bootstrap',
              ]
            );
          }

          let bootstrappedRoleContext = false;
          if (bootstrapAdminUserId && hasRoleCtxTable) {
            const roleCtxRes = await c.query(
              `INSERT INTO atithi_product_v1.tenant_role_contexts
                 (tenant_id, user_id, role_code, display_label, is_active)
               VALUES ($1, $2, 'ADMIN', $3, true)
               ON CONFLICT (tenant_id, user_id, role_code) DO NOTHING
               RETURNING role_code`,
              [principal.tenantId, bootstrapAdminUserId, cleanContextLabel]
            );
            if (roleCtxRes.rows.length > 0) {
              bootstrappedRoleContext = true;
              await c.query(
                `INSERT INTO atithi_product_v1.admin_control_audit_log
                   (tenant_id, entity_type, entity_id, action, actor_user_id, before_json, after_json, reason)
                 VALUES ($1, 'TENANT_LIFECYCLE', $2, 'BOOTSTRAP_ROLE_CONTEXT', $3, NULL, $4::jsonb, $5)`,
                [
                  principal.tenantId,
                  item.id,
                  principal.userId,
                  JSON.stringify({
                    userId: bootstrapAdminUserId,
                    roleCode: 'ADMIN',
                    displayLabel: cleanContextLabel,
                    isActive: true,
                  }),
                  'Transactional admin role context bootstrap',
                ]
              );
            }
          }

          return {
            kind: 'OK' as const,
            item,
            bootstrappedFlagsCount,
            bootstrappedRoleContext,
          };
        });

        if (created.kind === 'INVALID_BOOTSTRAP_USER') {
          sendErr(res, 404, 'USER_NOT_FOUND', 'bootstrapAdminUserId was not found in this tenant');
          return true;
        }

        sendOk(res, 201, {
          item: created.item,
          tenant: created.item,
          bootstrappedFlagsCount: created.bootstrappedFlagsCount,
          bootstrappedRoleContext: created.bootstrappedRoleContext,
        });
        return true;
      }

      setMethodAllowHeader(res, ['GET', 'POST']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET and POST are allowed');
      return true;
    }

    // ── PATCH /api/wave-u/admin/tenants/:id/status ─────────────────────────
    const tenantStatusMatch = /^admin\/tenants\/([^/]+)\/status$/.exec(subpath);
    if (tenantStatusMatch) {
      if (method !== 'PATCH') {
        setMethodAllowHeader(res, ['PATCH']); // RFC 9110 15.5.6
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only PATCH is allowed');
        return true;
      }
      const tenantRecordId = tenantStatusMatch[1];
      if (!STRICT_UUID_REGEX.test(tenantRecordId)) {
        sendErr(res, 400, 'INVALID_ID', 'Tenant lifecycle record ID must be a valid UUID');
        return true;
      }
      const body = await readJsonBody(req);
      const parsed = patchTenantStatusSchema.safeParse(body);
      if (!parsed.success) {
        sendErr(res, 400, 'VALIDATION_FAILED', 'status, expectedRowVersion, and reason are required');
        return true;
      }
      const cleanReason = scrubAdminReason(parsed.data.reason);
      if (cleanReason.length < 3) {
        sendErr(res, 400, 'VALIDATION_FAILED', 'reason must be at least 3 chars after PII scrubbing');
        return true;
      }

      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const outcome = await withTenantTx(pool, txOpts, async (c) => {
        const curQ = await c.query(
          `SELECT id, tenant_id, tenant_code, display_name, business_type, status, reason,
                  row_version, created_by, updated_by,
                  created_at::text AS created_at_text, updated_at::text AS updated_at_text
           FROM atithi_product_v1.tenant_lifecycle_records
           WHERE tenant_id = $1 AND id = $2
           FOR UPDATE`,
          [principal.tenantId, tenantRecordId.toLowerCase()]
        );
        if (curQ.rows.length === 0) return { kind: 'NOT_FOUND' as const };
        const before = mapTenantRow(curQ.rows[0] as Record<string, unknown>);
        if (before.rowVersion !== parsed.data.expectedRowVersion) {
          return { kind: 'VERSION_CONFLICT' as const, currentVersion: before.rowVersion };
        }
        if (!isValidTenantTransition(before.status, parsed.data.status)) {
          return { kind: 'INVALID_TRANSITION' as const, from: before.status, to: parsed.data.status };
        }
        const upd = await c.query(
          `UPDATE atithi_product_v1.tenant_lifecycle_records
           SET status = $3,
               reason = $4,
               updated_by = $5,
               row_version = row_version + 1,
               updated_at = now()
           WHERE tenant_id = $1 AND id = $2 AND row_version = $6
           RETURNING id, tenant_id, tenant_code, display_name, business_type, status, reason,
                     row_version, created_by, updated_by,
                     created_at::text AS created_at_text, updated_at::text AS updated_at_text`,
          [
            principal.tenantId,
            before.id,
            parsed.data.status,
            cleanReason,
            principal.userId,
            parsed.data.expectedRowVersion,
          ]
        );
        if (upd.rows.length === 0) {
          return { kind: 'VERSION_CONFLICT' as const, currentVersion: before.rowVersion };
        }
        const after = mapTenantRow(upd.rows[0] as Record<string, unknown>);
        await c.query(
          `INSERT INTO atithi_product_v1.admin_control_audit_log
             (tenant_id, entity_type, entity_id, action, actor_user_id, before_json, after_json, reason)
           VALUES ($1, 'TENANT_LIFECYCLE', $2, $3, $4, $5::jsonb, $6::jsonb, $7)`,
          [
            principal.tenantId,
            after.id,
            `STATUS_${before.status}_TO_${after.status}`,
            principal.userId,
            JSON.stringify(before),
            JSON.stringify(after),
            cleanReason,
          ]
        );
        return { kind: 'OK' as const, item: after };
      });

      if (outcome.kind === 'NOT_FOUND') {
        sendErr(res, 404, 'NOT_FOUND', 'Tenant lifecycle record not found');
      } else if (outcome.kind === 'VERSION_CONFLICT') {
        sendErr(res, 409, 'VERSION_CONFLICT', 'Row version mismatch; refresh and retry', {
          currentVersion: outcome.currentVersion,
        });
      } else if (outcome.kind === 'INVALID_TRANSITION') {
        sendErr(
          res,
          409,
          'INVALID_TRANSITION',
          `Cannot transition tenant from ${outcome.from} to ${outcome.to}`
        );
      } else {
        sendOk(res, 200, { item: outcome.item });
      }
      return true;
    }

    // ── GET /api/wave-u/admin/feature-flags ────────────────────────────────
    if (subpath === 'admin/feature-flags') {
      if (method !== 'GET') {
        setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET is allowed');
        return true;
      }
      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const kp = parseKeysetParams(parsedUrl.searchParams, FLAG_SORT_ALLOWLIST, 'updatedAt');
      if (!kp.ok) throw new KeysetCursorError();

      const data = await withTenantTx(pool, txOpts, async (c) => {
        const ks = buildKeysetClause(kp.params, 'tf.id', 2);
        const allParams: unknown[] = [principal.tenantId, ...ks.values, kp.params.limit + 1];
        const limitIdx = allParams.length;
        const q = await c.query(
          `SELECT tf.id, tf.tenant_id, tf.flag_key, tf.enabled, tf.pending_enabled,
                  tf.change_status, tf.requested_by, tf.approved_by, tf.reason, tf.row_version,
                  tf.updated_at::text AS updated_at_text
           FROM atithi_product_v1.tenant_feature_flags tf
           WHERE tf.tenant_id = $1 AND ${ks.predicateSql}
           ${ks.orderBySql}
           LIMIT $${limitIdx}`,
          allParams
        );
        const rows = q.rows as Record<string, unknown>[];
        const hasMore = rows.length > kp.params.limit;
        const slice = hasMore ? rows.slice(0, kp.params.limit) : rows;
        const items = slice.map(mapFlagRow);
        const last = slice[slice.length - 1];
        const nextCursor =
          hasMore && last
            ? encodeKeysetCursor(kp.params.sortKey, String(last.updated_at_text), String(last.id))
            : null;
        return { items, nextCursor };
      });
      sendOk(res, 200, data);
      return true;
    }

    // ── GET /api/wave-u/admin/feature-flags/check?key=<flag_key> ───────────
    if (subpath === 'admin/feature-flags/check') {
      if (method !== 'GET') {
        setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET is allowed');
        return true;
      }
      const flagKey = (parsedUrl.searchParams.get('key') ?? '').trim();
      if (!FLAG_KEY_REGEX.test(flagKey)) {
        sendErr(
          res,
          400,
          'VALIDATION_FAILED',
          'Query parameter key must match ^[a-z][a-z0-9_]{2,48}$'
        );
        return true;
      }
      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const state = await withTenantTx(pool, txOpts, async (c) => {
        return getTenantFeatureFlagState(c, principal.tenantId, flagKey);
      });
      sendOk(res, 200, {
        flagKey,
        enabled: state.enabled,
        exists: state.exists,
        changeStatus: state.changeStatus,
      });
      return true;
    }

    // ── POST /api/wave-u/admin/feature-flags/propose ───────────────────────
    if (subpath === 'admin/feature-flags/propose') {
      if (method !== 'POST') {
        setMethodAllowHeader(res, ['POST']); // RFC 9110 15.5.6
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only POST is allowed');
        return true;
      }
      const body = await readJsonBody(req);
      const parsed = proposeFlagSchema.safeParse(body);
      if (!parsed.success) {
        sendErr(res, 400, 'VALIDATION_FAILED', 'Valid flagKey, pendingEnabled boolean, and reason are required');
        return true;
      }
      const cleanReason = scrubAdminReason(parsed.data.reason);
      if (cleanReason.length < 3) {
        sendErr(res, 400, 'VALIDATION_FAILED', 'reason must be at least 3 chars after PII scrubbing');
        return true;
      }

      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const item = await withTenantTx(pool, txOpts, async (c) => {
        const existingQ = await c.query(
          `SELECT id, tenant_id, flag_key, enabled, pending_enabled, change_status,
                  requested_by, approved_by, reason, row_version,
                  updated_at::text AS updated_at_text
           FROM atithi_product_v1.tenant_feature_flags
           WHERE tenant_id = $1 AND flag_key = $2
           FOR UPDATE`,
          [principal.tenantId, parsed.data.flagKey]
        );
        const before =
          existingQ.rows.length > 0 ? mapFlagRow(existingQ.rows[0] as Record<string, unknown>) : null;

        let savedRow: Record<string, unknown>;
        if (!before) {
          const ins = await c.query(
            `INSERT INTO atithi_product_v1.tenant_feature_flags
               (tenant_id, flag_key, enabled, pending_enabled, change_status, requested_by, approved_by, reason, row_version)
             VALUES ($1, $2, false, $3, 'PENDING_APPROVAL', $4, NULL, $5, 1)
             RETURNING id, tenant_id, flag_key, enabled, pending_enabled, change_status,
                       requested_by, approved_by, reason, row_version, updated_at::text AS updated_at_text`,
            [
              principal.tenantId,
              parsed.data.flagKey,
              parsed.data.pendingEnabled,
              principal.userId,
              cleanReason,
            ]
          );
          savedRow = ins.rows[0] as Record<string, unknown>;
        } else {
          const upd = await c.query(
            `UPDATE atithi_product_v1.tenant_feature_flags
             SET pending_enabled = $3,
                 change_status = 'PENDING_APPROVAL',
                 requested_by = $4,
                 reason = $5,
                 row_version = row_version + 1,
                 updated_at = now()
             WHERE tenant_id = $1 AND id = $2
             RETURNING id, tenant_id, flag_key, enabled, pending_enabled, change_status,
                       requested_by, approved_by, reason, row_version, updated_at::text AS updated_at_text`,
            [
              principal.tenantId,
              before.id,
              parsed.data.pendingEnabled,
              principal.userId,
              cleanReason,
            ]
          );
          savedRow = upd.rows[0] as Record<string, unknown>;
        }

        const after = mapFlagRow(savedRow);
        await c.query(
          `INSERT INTO atithi_product_v1.admin_control_audit_log
             (tenant_id, entity_type, entity_id, action, actor_user_id, before_json, after_json, reason)
           VALUES ($1, 'FEATURE_FLAG', $2, 'PROPOSE_CHANGE', $3, $4::jsonb, $5::jsonb, $6)`,
          [
            principal.tenantId,
            after.id,
            principal.userId,
            before ? JSON.stringify(before) : null,
            JSON.stringify(after),
            cleanReason,
          ]
        );
        return after;
      });

      sendOk(res, 200, { item });
      return true;
    }

    // ── POST /api/wave-u/admin/feature-flags/:id/decide ────────────────────
    const flagDecideMatch = /^admin\/feature-flags\/([^/]+)\/decide$/.exec(subpath);
    if (flagDecideMatch) {
      if (method !== 'POST') {
        setMethodAllowHeader(res, ['POST']); // RFC 9110 15.5.6
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only POST is allowed');
        return true;
      }
      const flagId = flagDecideMatch[1];
      if (!STRICT_UUID_REGEX.test(flagId)) {
        sendErr(res, 400, 'INVALID_ID', 'Feature flag ID must be a valid UUID');
        return true;
      }
      const body = await readJsonBody(req);
      const parsed = decideFlagSchema.safeParse(body);
      if (!parsed.success) {
        sendErr(res, 400, 'VALIDATION_FAILED', 'decision (APPROVE|REJECT) and reason are required');
        return true;
      }
      const cleanReason = scrubAdminReason(parsed.data.reason);
      if (cleanReason.length < 3) {
        sendErr(res, 400, 'VALIDATION_FAILED', 'reason must be at least 3 chars after PII scrubbing');
        return true;
      }

      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const outcome = await withTenantTx(pool, txOpts, async (c) => {
        const curQ = await c.query(
          `SELECT id, tenant_id, flag_key, enabled, pending_enabled, change_status,
                  requested_by, approved_by, reason, row_version,
                  updated_at::text AS updated_at_text
           FROM atithi_product_v1.tenant_feature_flags
           WHERE tenant_id = $1 AND id = $2
           FOR UPDATE`,
          [principal.tenantId, flagId.toLowerCase()]
        );
        if (curQ.rows.length === 0) return { kind: 'NOT_FOUND' as const };
        const before = mapFlagRow(curQ.rows[0] as Record<string, unknown>);

        if (before.changeStatus !== 'PENDING_APPROVAL' || before.pendingEnabled === null) {
          return { kind: 'NOT_PENDING' as const };
        }
        if (
          parsed.data.expectedRowVersion !== undefined &&
          before.rowVersion !== parsed.data.expectedRowVersion
        ) {
          return { kind: 'VERSION_CONFLICT' as const, currentVersion: before.rowVersion };
        }
        if (before.requestedBy && before.requestedBy.toLowerCase() === principal.userId) {
          return { kind: 'SELF_APPROVAL' as const };
        }

        const nextEnabled =
          parsed.data.decision === 'APPROVE' ? before.pendingEnabled : before.enabled;
        const upd = await c.query(
          `UPDATE atithi_product_v1.tenant_feature_flags
           SET enabled = $3,
               pending_enabled = NULL,
               change_status = 'STABLE',
               approved_by = $4,
               reason = $5,
               row_version = row_version + 1,
               updated_at = now()
           WHERE tenant_id = $1 AND id = $2
           RETURNING id, tenant_id, flag_key, enabled, pending_enabled, change_status,
                     requested_by, approved_by, reason, row_version, updated_at::text AS updated_at_text`,
          [principal.tenantId, before.id, nextEnabled, principal.userId, cleanReason]
        );
        const after = mapFlagRow(upd.rows[0] as Record<string, unknown>);
        await c.query(
          `INSERT INTO atithi_product_v1.admin_control_audit_log
             (tenant_id, entity_type, entity_id, action, actor_user_id, before_json, after_json, reason)
           VALUES ($1, 'FEATURE_FLAG', $2, $3, $4, $5::jsonb, $6::jsonb, $7)`,
          [
            principal.tenantId,
            after.id,
            parsed.data.decision === 'APPROVE' ? 'APPROVE_CHANGE' : 'REJECT_CHANGE',
            principal.userId,
            JSON.stringify(before),
            JSON.stringify(after),
            cleanReason,
          ]
        );
        return { kind: 'OK' as const, item: after };
      });

      if (outcome.kind === 'NOT_FOUND') {
        sendErr(res, 404, 'NOT_FOUND', 'Feature flag not found');
      } else if (outcome.kind === 'NOT_PENDING') {
        sendErr(res, 409, 'NOT_PENDING', 'Feature flag has no pending approval change');
      } else if (outcome.kind === 'VERSION_CONFLICT') {
        sendErr(res, 409, 'VERSION_CONFLICT', 'Row version mismatch; refresh and retry', {
          currentVersion: outcome.currentVersion,
        });
      } else if (outcome.kind === 'SELF_APPROVAL') {
        sendErr(
          res,
          403,
          'SELF_APPROVAL_FORBIDDEN',
          'Maker-checker rule: requester cannot approve or reject their own feature flag proposal'
        );
      } else {
        sendOk(res, 200, { item: outcome.item });
      }
      return true;
    }

    // ── GET /api/wave-u/admin/control-audit ────────────────────────────────
    if (subpath === 'admin/control-audit') {
      if (method !== 'GET') {
        setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET is allowed');
        return true;
      }
      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const kp = parseKeysetParams(parsedUrl.searchParams, AUDIT_SORT_ALLOWLIST, 'createdAt');
      if (!kp.ok) throw new KeysetCursorError();

      const data = await withTenantTx(pool, txOpts, async (c) => {
        const ks = buildKeysetClause(kp.params, 'ac.id', 2);
        const allParams: unknown[] = [principal.tenantId, ...ks.values, kp.params.limit + 1];
        const limitIdx = allParams.length;
        const q = await c.query(
          `SELECT ac.id, ac.tenant_id, ac.entity_type, ac.entity_id, ac.action,
                  ac.actor_user_id, ac.before_json, ac.after_json, ac.reason,
                  ac.created_at::text AS created_at_text
           FROM atithi_product_v1.admin_control_audit_log ac
           WHERE ac.tenant_id = $1 AND ${ks.predicateSql}
           ${ks.orderBySql}
           LIMIT $${limitIdx}`,
          allParams
        );
        const rows = q.rows as Record<string, unknown>[];
        const hasMore = rows.length > kp.params.limit;
        const slice = hasMore ? rows.slice(0, kp.params.limit) : rows;
        const items = slice.map(mapAuditRow);
        const last = slice[slice.length - 1];
        const nextCursor =
          hasMore && last
            ? encodeKeysetCursor(kp.params.sortKey, String(last.created_at_text), String(last.id))
            : null;
        return { items, nextCursor };
      });
      sendOk(res, 200, data);
      return true;
    }

    return false;
  } catch (err) {
    if (err instanceof PayloadTooLargeError) {
      sendErr(res, 413, 'PAYLOAD_TOO_LARGE', 'Request body exceeds maximum size');
      return true;
    }
    if (err instanceof InvalidJsonError) {
      sendErr(res, 400, 'INVALID_JSON', 'Request body must be valid JSON');
      return true;
    }
    if (err instanceof KeysetCursorError) {
      sendErr(res, 400, 'INVALID_CURSOR', 'Invalid pagination cursor');
      return true;
    }
    const mapped = mapPgError(err);
    sendErr(res, mapped.status, mapped.code, mapped.error);
    return true;
  }
}
