/**
 * AtithiOps V14.58 — Wave H Option D Metadata-Driven CRUD Engine Router
 * (`/api/v1/ops-engine/*`)
 *
 * Security & Compliance Guarantees:
 *   - Durable product session ONLY, resolved by `authenticateProductRequest` (PACK-W95 cookie-auth
 *     parity): HttpOnly `__Host-ao_session` cookie session with strict same-Origin + session-bound
 *     `X-CSRF-Token` on record mutations (-> 403 ORIGIN_FORBIDDEN / CSRF_INVALID), plus an optional
 *     `Authorization: Bearer <product-v1 token>` fallback. Missing/malformed/expired/revoked
 *     sessions fail closed (401) before the resource allowlist is consulted (no key enumeration).
 *   - 60s TTL restricted DB role guard (`!rolsuper && !rolbypassrls` -> 503 DB_ROLE_UNSAFE).
 *   - Forced-RLS tenant-scoped transactions (`withTenantTx`).
 *   - Explicit compile-time allowlist (`server/opsEngineConfig.ts`); unknown keys -> 404 RESOURCE_NOT_REGISTERED.
 *   - Recursive PII & forbidden-key filtering on `title` and every key/string inside `payload`.
 *   - Optimistic locking (`row_version`) -> `409 VERSION_CONFLICT`.
 *   - Append-only `ops_resource_audit` (`CREATED` / `UPDATED` / `ARCHIVED`); soft-archive only (no DELETE).
 *   - `created_at::text` preserves PG16 microsecond precision in keyset cursors.
 *   - SQLSTATE `22007` mapped to `400 INVALID_CURSOR` strictly inside cursor-bearing list queries.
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
import {
  OPS_RECORD_PRIORITIES,
  OPS_RECORD_STATUSES,
  getOpsResourceDefinition,
  getOpsResourcesForRole,
  type OpsRecordPriority,
  type OpsRecordStatus,
} from './opsEngineConfig';

const OPS_ENGINE_PREFIX = '/api/v1/ops-engine/';
const MAX_BODY_BYTES = 32 * 1024;
const MAX_PAYLOAD_JSON_BYTES = 4096;
const MAX_PAYLOAD_DEPTH = 5;
const MAX_PAYLOAD_KEYS = 40;
const MAX_PAYLOAD_STRING_LEN = 500;
const MAX_ARRAY_LEN = 25;
const CONTROL_CHARS_REGEX = /[\u0000-\u001F\u007F]/;
const EMAIL_REGEX = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const EXACT_GPS_PAIR_REGEX = /-?\d{1,3}\.\d{3,}\s*,\s*-?\d{1,3}\.\d{3,}/;

const FORBIDDEN_KEY_TOKENS = new Set([
  'phone',
  'phones',
  'mobile',
  'mobiles',
  'whatsapp',
  'aadhaar',
  'aadhar',
  'otp',
  'otps',
  'token',
  'tokens',
  'secret',
  'secrets',
  'password',
  'passwords',
  'passwd',
  'apikey',
  'wallet',
  'wallets',
  'balance',
  'balances',
  'iban',
  'bankaccount',
  'email',
  'emails',
  'latitude',
  'longitude',
  'gps',
  'coords',
  'coordinates',
  'pan',
  'panno',
  'pannumber',
  'upi',
  'upiid',
  'lat',
  'lng',
  'lon',
]);

const FORBIDDEN_TOKEN_PAIRS = new Set([
  'api:key',
  'bank:account',
  'pan:no',
  'pan:number',
  'upi:id',
  'wallet:balance',
]);

const HARMLESS_KEY_ALLOWLIST = new Set([
  'hotpot',
  'tokenized',
  'balancedload',
  'footprint',
  'secretary',
]);

const FORBIDDEN_COMPACT_SUBSTRINGS = [
  'phone',
  'mobile',
  'whatsapp',
  'email',
  'gps',
  'latitude',
  'longitude',
  'coords',
  'latlong',
  'token',
  'balance',
  'iban',
  'wallet',
  'aadhaar',
  'aadhar',
  'authtoken',
  'accesstoken',
  'refreshtoken',
  'sessiontoken',
  'idtoken',
  'otp',
  'bankaccount',
  'ifsc',
  'apikey',
  'secret',
  'password',
  'passwd',
  'creditcard',
  'cvv',
  'panno',
  'pannumber',
  'pancard',
  'panid',
] as const;

export const OPS_ENGINE_DB_ROLE_CACHE_TTL_MS = 60_000;

export interface OpsEngineApiContext {
  pool: QueryablePool | null;
  productApiCtx: ProductApiContext;
  txRole?: 'app_runtime';
}

interface OpsEnginePrincipal {
  userId: string;
  tenantId: string;
  role: ProductRole;
}

const verifiedRoleCache = new WeakMap<
  QueryablePool,
  { isSafe: boolean; checkedAtMs: number }
>();

export function clearOpsEngineRestrictedDbRoleCacheForPool(pool: QueryablePool): void {
  verifiedRoleCache.delete(pool);
}

function tokenizePayloadKey(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function escapeIlikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, '\\$&');
}

function isForbiddenPayloadKey(key: string): boolean {
  if (key === '__proto__' || key === 'constructor' || key === 'prototype') return true;
  const compact = key.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (HARMLESS_KEY_ALLOWLIST.has(compact)) return false;
  const tokens = tokenizePayloadKey(key);
  if (tokens.some((tok) => FORBIDDEN_KEY_TOKENS.has(tok))) return true;
  for (let i = 0; i < tokens.length - 1; i += 1) {
    if (FORBIDDEN_TOKEN_PAIRS.has(`${tokens[i]}:${tokens[i + 1]}`)) return true;
  }
  return FORBIDDEN_COMPACT_SUBSTRINGS.some((term) => compact.includes(term));
}

export function containsOpsPii(raw: string): boolean {
  return (
    containsObviousRawPii(raw) ||
    EMAIL_REGEX.test(raw) ||
    EXACT_GPS_PAIR_REGEX.test(raw)
  );
}

export function validateOpsPayload(
  payload: unknown
): { ok: true; value: Record<string, unknown> } | { ok: false; code: string; error: string } {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, code: 'INVALID_PAYLOAD', error: 'payload must be a plain JSON object' };
  }
  const proto = Object.getPrototypeOf(payload);
  if (proto !== Object.prototype && proto !== null) {
    return { ok: false, code: 'INVALID_PAYLOAD', error: 'Invalid payload object prototype' };
  }

  let serialized: string;
  try {
    serialized = JSON.stringify(payload);
  } catch {
    return { ok: false, code: 'INVALID_PAYLOAD', error: 'payload is not JSON-serializable' };
  }
  if (Buffer.byteLength(serialized, 'utf8') > MAX_PAYLOAD_JSON_BYTES) {
    return { ok: false, code: 'PAYLOAD_TOO_LARGE', error: 'payload exceeds 4 KB metadata limit' };
  }

  let totalKeys = 0;

  const visit = (node: unknown, depth: number): { ok: true } | { ok: false; code: string; error: string } => {
    if (depth > MAX_PAYLOAD_DEPTH) {
      return { ok: false, code: 'INVALID_PAYLOAD', error: 'payload nesting depth exceeds limit' };
    }
    if (node === null || typeof node === 'boolean') return { ok: true };
    if (typeof node === 'number') {
      if (!Number.isFinite(node)) {
        return { ok: false, code: 'INVALID_PAYLOAD', error: 'payload numbers must be finite' };
      }
      return { ok: true };
    }
    if (typeof node === 'string') {
      if (node.length > MAX_PAYLOAD_STRING_LEN || CONTROL_CHARS_REGEX.test(node)) {
        return { ok: false, code: 'INVALID_PAYLOAD', error: 'payload string exceeds bounds or contains control chars' };
      }
      if (containsOpsPii(node)) {
        return { ok: false, code: 'PAYLOAD_CONTAINS_PII', error: 'payload must not contain raw PII or exact GPS coordinates' };
      }
      return { ok: true };
    }
    if (Array.isArray(node)) {
      if (node.length > MAX_ARRAY_LEN) {
        return { ok: false, code: 'INVALID_PAYLOAD', error: 'payload array exceeds max length' };
      }
      for (const item of node) {
        const res = visit(item, depth + 1);
        if (!res.ok) return res;
      }
      return { ok: true };
    }
    if (typeof node === 'object') {
      const nodeProto = Object.getPrototypeOf(node);
      if (nodeProto !== Object.prototype && nodeProto !== null) {
        return { ok: false, code: 'INVALID_PAYLOAD', error: 'Invalid nested object prototype' };
      }
      const ownKeys = Object.getOwnPropertyNames(node);
      for (const k of ownKeys) {
        totalKeys += 1;
        if (totalKeys > MAX_PAYLOAD_KEYS) {
          return { ok: false, code: 'INVALID_PAYLOAD', error: 'payload exceeds maximum key count' };
        }
        if (!k.trim() || k.length > 64 || CONTROL_CHARS_REGEX.test(k)) {
          return { ok: false, code: 'INVALID_PAYLOAD', error: 'Invalid payload key format' };
        }
        if (isForbiddenPayloadKey(k)) {
          return { ok: false, code: 'FORBIDDEN_PAYLOAD_KEY', error: 'payload contains a prohibited sensitive or financial key' };
        }
        if (containsOpsPii(k)) {
          return { ok: false, code: 'PAYLOAD_CONTAINS_PII', error: 'payload keys must not contain raw PII' };
        }
        const res = visit((node as Record<string, unknown>)[k], depth + 1);
        if (!res.ok) return res;
      }
      return { ok: true };
    }
    return { ok: false, code: 'INVALID_PAYLOAD', error: 'Unsupported value type in payload' };
  };

  const check = visit(payload, 0);
  if (!check.ok) return check;
  return { ok: true, value: payload as Record<string, unknown> };
}

const titleSchema = z.string().check(
  z.minLength(1),
  z.maxLength(160),
  z.refine((v) => v.trim().length > 0 && !CONTROL_CHARS_REGEX.test(v))
);

const createRecordSchema = z.strictObject({
  title: titleSchema,
  recordStatus: z.optional(z.enum(OPS_RECORD_STATUSES)),
  priority: z.optional(z.enum(OPS_RECORD_PRIORITIES)),
  payload: z.optional(z.unknown()),
});

const patchRecordSchema = z.strictObject({
  rowVersion: z.number().check(z.int(), z.minimum(1), z.maximum(1_000_000)),
  title: z.optional(titleSchema),
  recordStatus: z.optional(z.enum(OPS_RECORD_STATUSES)),
  priority: z.optional(z.enum(OPS_RECORD_PRIORITIES)),
  payload: z.optional(z.unknown()),
});

const RECORD_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'created_at', pgType: 'timestamptz', defaultDir: 'desc' },
  updatedAt: { sqlExpr: 'updated_at', pgType: 'timestamptz', defaultDir: 'desc' },
  recordStatus: { sqlExpr: 'record_status', pgType: 'text', defaultDir: 'asc' },
  priority: { sqlExpr: 'priority', pgType: 'text', defaultDir: 'asc' },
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
 * PACK-W95: Cookie-auth parity with `server/attendanceCoverageApi.ts` / `server/waveKApi.ts`.
 *
 * Delegates to `authenticateProductRequest`: HttpOnly `__Host-ao_session` cookie session (strict
 * same-Origin + session-bound CSRF on every state-changing method — the ops-engine record create /
 * update / archive paths) OR an optional `Authorization: Bearer` fallback, with durable session
 * state (revoked / idle-timed-out / absolutely-expired / deactivated user / role-changed)
 * revalidated on every request.
 *
 * Fail-closed: returns `null` AFTER writing the response (403 for CSRF/Origin, 401 otherwise), and
 * runs before the compile-time resource allowlist so unauthenticated callers cannot enumerate
 * registered `resourceKey`s.
 */
async function resolveProductPrincipal(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: OpsEngineApiContext
): Promise<OpsEnginePrincipal | null> {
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
  if (cached && now - cached.checkedAtMs < OPS_ENGINE_DB_ROLE_CACHE_TTL_MS) {
    return cached.isSafe;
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
          `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user LIMIT 1`
        );
        row = q.rows[0] as { rolsuper?: unknown; rolbypassrls?: unknown } | undefined;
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
          console.warn(`[ops-engine] ensureRestrictedDbRole rollback failed code=${safeCode}`);
        }
        return false;
      } finally {
        client.release(releaseErr);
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
  ctx: OpsEngineApiContext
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

function mapRecordRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    resourceKey: String(row.resource_key),
    screenId: String(row.screen_id),
    ownerUserId: String(row.owner_user_id),
    title: String(row.title),
    recordStatus: String(row.record_status) as OpsRecordStatus,
    priority: String(row.priority) as OpsRecordPriority,
    payload:
      row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload)
        ? (row.payload as Record<string, unknown>)
        : {},
    rowVersion: Number(row.row_version),
    createdAt: parseIsoTimestamp(row.created_at),
    updatedAt: parseIsoTimestamp(row.updated_at),
  };
}

export async function handleOpsEngineRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: OpsEngineApiContext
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
  if (!pathname.startsWith(OPS_ENGINE_PREFIX)) {
    return false;
  }

  // PACK-W95: cookie session + optional Bearer fallback via authenticateProductRequest.
  // Intentionally the FIRST gate after the prefix check — ahead of the resource allowlist, RBAC and
  // any pool access — so anonymous traffic cannot enumerate registered resources and a cookie
  // mutation lacking Origin/CSRF is rejected 403 without touching PostgreSQL.
  const principal = await resolveProductPrincipal(req, res, ctx);
  if (!principal) return true;

  const subPath = pathname.slice(OPS_ENGINE_PREFIX.length);
  const segments = subPath.split('/').filter(Boolean);
  const seg0 = segments[0];
  const seg1 = segments[1];

  const txCtx = {
    tenantId: principal.tenantId,
    ...(ctx.txRole ? { role: ctx.txRole } : {}),
  };

  try {
    // 1. GET /api/v1/ops-engine/resources — caller-visible catalog
    if (seg0 === 'resources' && seg1 === undefined) {
      if (method !== 'GET') {
        setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
        return true;
      }
      const resources = getOpsResourcesForRole(principal.role).map((def) => ({
        resourceKey: def.resourceKey,
        screenId: def.screenId,
        label: def.label,
        canWrite: def.allowedWriteRoles.includes(principal.role),
        allowedStatuses: [...def.allowedStatuses],
        defaultOwnerScoped: def.defaultOwnerScoped,
      }));
      sendOk(res, 200, { items: resources });
      return true;
    }

    if (!seg0 || segments.length > 2) {
      sendErr(res, 404, 'RESOURCE_NOT_REGISTERED', 'Ops engine resource not found');
      return true;
    }

    const def = getOpsResourceDefinition(seg0);
    if (!def) {
      sendErr(res, 404, 'RESOURCE_NOT_REGISTERED', 'Ops engine resource is not registered');
      return true;
    }

    // 2. GET / POST /api/v1/ops-engine/:resourceKey
    if (seg1 === undefined) {
      if (method === 'GET') {
        if (!def.allowedReadRoles.includes(principal.role)) {
          sendErr(res, 403, 'FORBIDDEN', 'Role not permitted to read this resource');
          return true;
        }
        const keyset = parseKeysetParams(parsedUrl.searchParams, RECORD_SORT_ALLOWLIST, 'createdAt');
        if (!keyset.ok) {
          sendErr(res, 400, keyset.code, keyset.error);
          return true;
        }
        const statusFilter = parsedUrl.searchParams.get('status')?.trim() || '';
        if (
          statusFilter &&
          !(def.allowedStatuses as readonly string[]).includes(statusFilter)
        ) {
          sendErr(res, 400, 'INVALID_STATUS', 'Unsupported status filter');
          return true;
        }
        const searchQ = parsedUrl.searchParams.get('q')?.trim() || '';
        if (searchQ.length > 100 || CONTROL_CHARS_REGEX.test(searchQ)) {
          sendErr(res, 400, 'INVALID_SEARCH', 'Search query is invalid');
          return true;
        }

        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const rows = await runKeysetQuery(keyset.params.cursor !== null, () =>
          withTenantTx(pool, txCtx, async (client) => {
            const params: unknown[] = [def.resourceKey];
            const clauses: string[] = ['resource_key = $1'];
            if (def.defaultOwnerScoped && principal.role !== 'ADMIN') {
              params.push(principal.userId);
              clauses.push(`owner_user_id = $${params.length}`);
            }
            if (statusFilter) {
              params.push(statusFilter);
              clauses.push(`record_status = $${params.length}`);
            }
            if (searchQ) {
              params.push(`%${escapeIlikePattern(searchQ)}%`);
              clauses.push(`title ILIKE $${params.length} ESCAPE '\\'`);
            }
            const ks = buildKeysetClause(keyset.params, 'id', params.length + 1);
            params.push(...ks.values, keyset.params.limit + 1);
            const q = await client.query(
              `SELECT id, tenant_id, resource_key, screen_id, owner_user_id,
                      title, record_status, priority, payload, row_version,
                      created_at, created_at::text AS created_at_cursor,
                      updated_at, updated_at::text AS updated_at_cursor
               FROM atithi_product_v1.ops_resource_records
               WHERE ${clauses.join(' AND ')}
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
                updatedAt: 'updated_at_cursor',
                recordStatus: 'record_status',
                priority: 'priority',
              }),
              String(page[page.length - 1].id)
            )
          : null;
        sendOk(res, 200, { items: page.map(mapRecordRow), nextCursor });
        return true;
      }

      if (method === 'POST') {
        if (!def.allowedWriteRoles.includes(principal.role)) {
          sendErr(res, 403, 'FORBIDDEN', 'Role not permitted to create records for this resource');
          return true;
        }
        const bodyRes = await readJsonBody(req);
        if (!bodyRes.ok) {
          sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
          return true;
        }
        const parsed = createRecordSchema.safeParse(bodyRes.value);
        if (!parsed.success) {
          sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid ops record payload');
          return true;
        }
        const input = parsed.data;
        const cleanTitle = input.title.trim();
        if (containsOpsPii(cleanTitle)) {
          sendErr(res, 400, 'TITLE_CONTAINS_PII', 'title must not contain raw PII or exact GPS coordinates');
          return true;
        }
        const nextStatus: OpsRecordStatus = input.recordStatus ?? 'DRAFT';
        if (!def.allowedStatuses.includes(nextStatus)) {
          sendErr(res, 400, 'INVALID_STATUS', 'recordStatus is not allowed for this resource');
          return true;
        }
        const nextPriority: OpsRecordPriority = input.priority ?? 'NORMAL';
        const payloadCheck = validateOpsPayload(input.payload ?? {});
        if (!payloadCheck.ok) {
          sendErr(res, 400, payloadCheck.code, payloadCheck.error);
          return true;
        }

        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const row = await withTenantTx(pool, txCtx, async (client) => {
          const recordId = crypto.randomUUID();
          const ins = await client.query(
            `INSERT INTO atithi_product_v1.ops_resource_records
               (id, tenant_id, resource_key, screen_id, owner_user_id, title, record_status, priority, payload, row_version)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, 1)
             RETURNING id, tenant_id, resource_key, screen_id, owner_user_id,
                       title, record_status, priority, payload, row_version, created_at, updated_at`,
            [
              recordId,
              principal.tenantId,
              def.resourceKey,
              def.screenId,
              principal.userId,
              cleanTitle,
              nextStatus,
              nextPriority,
              JSON.stringify(payloadCheck.value),
            ]
          );
          await client.query(
            `INSERT INTO atithi_product_v1.ops_resource_audit
               (id, tenant_id, record_id, resource_key, actor_user_id, action)
             VALUES ($1, $2, $3, $4, $5, 'CREATED')`,
            [crypto.randomUUID(), principal.tenantId, recordId, def.resourceKey, principal.userId]
          );
          return ins.rows[0];
        });

        sendOk(res, 201, mapRecordRow(row));
        return true;
      }

      setMethodAllowHeader(res, ['GET', 'POST']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }

    // 3. PATCH /api/v1/ops-engine/:resourceKey/:id
    if (method !== 'PATCH') {
      setMethodAllowHeader(res, ['PATCH']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }
    if (!def.allowedWriteRoles.includes(principal.role)) {
      sendErr(res, 403, 'FORBIDDEN', 'Role not permitted to update records for this resource');
      return true;
    }
    if (!STRICT_UUID_REGEX.test(seg1)) {
      sendErr(res, 400, 'INVALID_ID', 'Invalid record UUID');
      return true;
    }
    const bodyRes = await readJsonBody(req);
    if (!bodyRes.ok) {
      sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
      return true;
    }
    const parsed = patchRecordSchema.safeParse(bodyRes.value);
    if (!parsed.success) {
      sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid ops record update payload');
      return true;
    }
    const input = parsed.data;
    const cleanTitle = input.title !== undefined ? input.title.trim() : undefined;
    if (cleanTitle !== undefined && containsOpsPii(cleanTitle)) {
      sendErr(res, 400, 'TITLE_CONTAINS_PII', 'title must not contain raw PII or exact GPS coordinates');
      return true;
    }
    if (input.recordStatus !== undefined && !def.allowedStatuses.includes(input.recordStatus)) {
      sendErr(res, 400, 'INVALID_STATUS', 'recordStatus is not allowed for this resource');
      return true;
    }
    let validatedPayload: Record<string, unknown> | undefined;
    if (input.payload !== undefined) {
      const payloadCheck = validateOpsPayload(input.payload);
      if (!payloadCheck.ok) {
        sendErr(res, 400, payloadCheck.code, payloadCheck.error);
        return true;
      }
      validatedPayload = payloadCheck.value;
    }

    const pool = await requireSafePool(res, ctx);
    if (!pool) return true;

    const recordId = seg1.toLowerCase();
    const txRes = await withTenantTx(pool, txCtx, async (client) => {
      const curParams: unknown[] = [recordId, def.resourceKey];
      let ownerSql = '';
      if (def.defaultOwnerScoped && principal.role !== 'ADMIN') {
        curParams.push(principal.userId);
        ownerSql = ` AND owner_user_id = $${curParams.length}`;
      }
      const curQ = await client.query(
        `SELECT id, title, record_status, priority, payload, row_version
         FROM atithi_product_v1.ops_resource_records
         WHERE id = $1 AND resource_key = $2${ownerSql}
         FOR UPDATE`,
        curParams
      );
      if (curQ.rows.length === 0) return { kind: 'not_found' as const };
      const cur = curQ.rows[0];
      if (String(cur.record_status) === 'ARCHIVED') {
        return { kind: 'archived' as const };
      }
      if (Number(cur.row_version) !== input.rowVersion) {
        return { kind: 'version_conflict' as const };
      }

      const nextTitle = cleanTitle ?? String(cur.title);
      const nextStatus = (input.recordStatus ?? String(cur.record_status)) as OpsRecordStatus;
      const nextPriority = (input.priority ?? String(cur.priority)) as OpsRecordPriority;
      const nextPayload =
        validatedPayload !== undefined
          ? validatedPayload
          : cur.payload && typeof cur.payload === 'object' && !Array.isArray(cur.payload)
            ? (cur.payload as Record<string, unknown>)
            : {};

      const updQ = await client.query(
        `UPDATE atithi_product_v1.ops_resource_records
         SET title = $1,
             record_status = $2,
             priority = $3,
             payload = $4::jsonb,
             row_version = row_version + 1,
             updated_at = now()
         WHERE id = $5 AND resource_key = $6 AND row_version = $7
         RETURNING id, tenant_id, resource_key, screen_id, owner_user_id,
                   title, record_status, priority, payload, row_version, created_at, updated_at`,
        [
          nextTitle,
          nextStatus,
          nextPriority,
          JSON.stringify(nextPayload),
          recordId,
          def.resourceKey,
          input.rowVersion,
        ]
      );
      if (updQ.rows.length === 0) {
        return { kind: 'version_conflict' as const };
      }

      const auditAction = nextStatus === 'ARCHIVED' ? 'ARCHIVED' : 'UPDATED';
      await client.query(
        `INSERT INTO atithi_product_v1.ops_resource_audit
           (id, tenant_id, record_id, resource_key, actor_user_id, action)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          crypto.randomUUID(),
          principal.tenantId,
          recordId,
          def.resourceKey,
          principal.userId,
          auditAction,
        ]
      );
      return { kind: 'ok' as const, row: updQ.rows[0] };
    });

    if (txRes.kind === 'not_found') {
      sendErr(res, 404, 'NOT_FOUND', 'Record not found');
      return true;
    }
    if (txRes.kind === 'archived') {
      sendErr(res, 409, 'RECORD_ARCHIVED', 'Archived records are terminal and cannot be modified');
      return true;
    }
    if (txRes.kind === 'version_conflict') {
      sendErr(res, 409, 'VERSION_CONFLICT', 'Record was modified concurrently');
      return true;
    }
    sendOk(res, 200, mapRecordRow(txRes.row));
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
