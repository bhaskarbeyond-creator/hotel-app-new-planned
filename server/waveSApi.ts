import { exactLegacyPaise, safeMaskedPaymentId } from './legacyMoney';
/**
 * AtithiOps V14.70 — Wave S Final Six Operational Screens API
 * Mounted under `/api/wave-s/*`:
 *   - GET  /api/wave-s/worker/payout-tracker              (W-06 — WORKER own / ADMIN, ₹0 fee, masked last-4)
 *   - GET  /api/wave-s/agency/roster-blasts               (C10  — AGENCY own / ADMIN, keyset paginated)
 *   - POST /api/wave-s/agency/roster-blasts               (C10  — AGENCY / ADMIN, sandbox queued, zero raw phone)
 *   - POST /api/wave-s/agency/roster-blasts/:id/respond   (C10  — owning AGENCY / recipient WORKER / ADMIN, atomic counts)
 *   - GET  /api/wave-s/marketplace/bidding-discovery      (M2   — city-launch fail-closed gate)
 *   - GET  /api/wave-s/marketplace/supply-density         (M3   — coarse zone k-anonymity >= 5, zero GPS)
 *   - GET  /api/wave-s/dpdp/requests/:id/export-bundle    (L2   — ADMIN / requester, scrubbed manifest only)
 *   - POST /api/wave-s/dpdp/requests/:id/erasure-dry-run  (L2   — ADMIN / requester, read-only hold/retention verdict)
 *   - GET  /api/wave-s/integrations/razorpay-sandbox      (I2   — ADMIN only, booleans ONLY, zero secret values)
 *   - GET  /api/wave-s/integrations/webhook-events        (I2   — ADMIN only, sanitized append-only metadata)
 *
 * Security & Compliance Guarantees:
 *   - ₹0 worker fee forever (`workerFeePaise: 0`). ZERO worker wallets/balances.
 *   - ZERO raw phone numbers, emails, PAN, Aadhaar, bank numbers, tokens, secrets, webhook payloads, or exact GPS.
 *   - Strict k-anonymity (`>= 5`) band-only output on M3 supply density buckets (`<5`, `5-9`, `10-14`, `15+`; zero exact worker counts).
 *   - Durable product session ONLY, resolved by `authenticateProductRequest` (PACK-W95 cookie-auth parity):
 *     HttpOnly `__Host-ao_session` cookie session with strict same-Origin + session-bound
 *     `X-CSRF-Token` on the 3 mutation routes (-> 403 ORIGIN_FORBIDDEN / CSRF_INVALID), plus an
 *     optional `Authorization: Bearer <product-v1 token>` fallback. Missing/malformed/expired/revoked
 *     sessions fail closed (401).
 *   - 60s TTL restricted DB role guard (`!rolsuper && !rolbypassrls` -> 503 DB_ROLE_UNSAFE).
 *   - Forced-RLS tenant-scoped transactions (`withTenantTx`).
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
import { getTenantFeatureFlagState } from './waveUApi';
import { setMethodAllowHeader } from './v4MethodAllowHeader';

const WAVE_S_PREFIX = '/api/wave-s/';
const MAX_BODY_BYTES = 32 * 1024;
const CONTROL_CHARS_REGEX = /[\u0000-\u001F\u007F]/g;
const CITY_CODE_REGEX = /^[A-Z]{2,8}$/;
const TEMPLATE_CODE_REGEX = /^[a-z0-9_.-]{3,64}$/;
const MASKED_LAST4_REGEX = /^\*{4}[0-9A-Za-z]{4}$/;
const RAW_EMAIL_REGEX = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const RAW_PHONE_DIGITS_REGEX = /\d[\d\s-]{8,}\d/;
const RAW_PAN_REGEX = /\b[A-Z]{5}\d{4}[A-Z]\b/i;

export const WAVE_S_DB_ROLE_CACHE_TTL_MS = 60_000;
export const K_ANONYMITY_MIN_K = 5;
export const BLAST_RESPONSE_VALUES = ['CONFIRMED', 'DECLINED'] as const;
export type BlastResponseValue = (typeof BLAST_RESPONSE_VALUES)[number];

export type ErasureDryRunVerdict =
  | 'LEGAL_HOLD_ACTIVE'
  | 'STATUTORY_RETENTION_ACTIVE'
  | 'ELIGIBLE_FOR_REVIEW';

export interface WaveSApiContext {
  pool: QueryablePool | null;
  productApiCtx: ProductApiContext;
  txRole?: 'app_runtime';
}

interface WaveSPrincipal {
  userId: string;
  tenantId: string;
  role: ProductRole;
}

const verifiedRoleCache = new WeakMap<
  QueryablePool,
  { isSafe: boolean; checkedAtMs: number }
>();

export function clearWaveSRestrictedDbRoleCacheForPool(pool: QueryablePool): void {
  verifiedRoleCache.delete(pool);
}

export type SupplyDensityBand = '<5' | '5-9' | '10-14' | '15+';

/**
 * Pure k-anonymity band suppressor (`M3`): NEVER returns exact worker counts.
 * Counts strictly below `minK` (default 5) return `{ band: '<5', suppressed: true }`.
 * Higher counts map to coarse rounded bands (`'5-9'`, `'10-14'`, `'15+'`) to prevent
 * repeated-query differencing leaks.
 */
export function applyKAnonymityBucket(
  rawCount: number,
  minK: number = K_ANONYMITY_MIN_K
): { band: SupplyDensityBand; suppressed: boolean } {
  const safeMin = Math.max(5, Math.floor(minK));
  const safeCount = Number.isFinite(rawCount) && rawCount > 0 ? Math.floor(rawCount) : 0;
  if (safeCount < safeMin) {
    return { band: '<5', suppressed: true };
  }
  if (safeCount <= 9) {
    return { band: '5-9', suppressed: false };
  }
  if (safeCount <= 14) {
    return { band: '10-14', suppressed: false };
  }
  return { band: '15+', suppressed: false };
}

/**
 * Pure read-only erasure dry-run evaluator (`L2`).
 */
export function evaluateErasureDryRunVerdict(input: {
  legalHold: boolean;
  statutoryRetentionUntil: string | null;
  todayIso?: string;
}): ErasureDryRunVerdict {
  if (input.legalHold) return 'LEGAL_HOLD_ACTIVE';
  if (input.statutoryRetentionUntil) {
    const retentionDate = input.statutoryRetentionUntil.slice(0, 10);
    const today = (input.todayIso ?? new Date().toISOString()).slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(retentionDate) && retentionDate >= today) {
      return 'STATUTORY_RETENTION_ACTIVE';
    }
  }
  return 'ELIGIBLE_FOR_REVIEW';
}

/**
 * Validates strictly masked last-4 bank/UTR format (`****1234`).
 */
export function isValidMaskedLast4(value: string): boolean {
  return MASKED_LAST4_REGEX.test(value);
}

/**
 * Rejects accidental raw phone, email, or PAN values in roster blast aliases (`C10`).
 */
export function hasRawPiiInAlias(alias: string): boolean {
  const cleaned = alias.replace(CONTROL_CHARS_REGEX, '').trim();
  if (!cleaned) return true;
  if (RAW_EMAIL_REGEX.test(cleaned)) return true;
  if (RAW_PHONE_DIGITS_REGEX.test(cleaned)) return true;
  if (RAW_PAN_REGEX.test(cleaned)) return true;
  return false;
}

/**
 * Derives coarse city prefix from a zone code (e.g. `VIZ_BEACH` -> `VIZ`).
 */
function deriveCityCodeFromZone(zoneCode: string): string {
  const m = /^([A-Z]{2,8})[-_]/.exec(zoneCode.toUpperCase());
  return m ? m[1] : 'GEN';
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function toIsoString(val: unknown): string {
  if (val instanceof Date) return val.toISOString();
  return String(val ?? '');
}

const uuidSchema = z.string().check(z.refine((v) => STRICT_UUID_REGEX.test(v)));

const createBlastRecipientSchema = z.object({
  workerAlias: z.string().check(z.minLength(2), z.maxLength(48)),
  workerId: z.optional(z.nullable(uuidSchema)),
});

const createRosterBlastSchema = z.object({
  templateCode: z.string().check(z.refine((v) => TEMPLATE_CODE_REGEX.test(v))),
  shiftRequestId: z.optional(z.nullable(uuidSchema)),
  recipients: z.array(createBlastRecipientSchema).check(z.minLength(1), z.maxLength(100)),
});

const respondRosterBlastSchema = z.object({
  recipientId: uuidSchema,
  response: z.enum(BLAST_RESPONSE_VALUES),
});

const PAYOUT_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'wpt.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
};

const BLAST_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'rb.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
};

const WEBHOOK_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  receivedAt: { sqlExpr: 'cwe.received_at', pgType: 'timestamptz', defaultDir: 'desc' },
};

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

/**
 * PACK-W95: Cookie-auth parity with `server/attendanceCoverageApi.ts` / `server/waveKApi.ts`.
 *
 * Delegates to `authenticateProductRequest`, which accepts BOTH the HttpOnly `__Host-ao_session`
 * product cookie session (strict same-Origin + session-bound CSRF on every state-changing method,
 * including the 3 Wave S mutations: roster-blast create, blast respond, erasure dry-run) and an
 * optional `Authorization: Bearer` fallback, re-validating durable session state (revoked /
 * idle-timed-out / absolutely-expired / deactivated user / role-changed) on every request.
 *
 * Fail-closed: returns `null` AFTER writing the response — 403 for CSRF/Origin rejections, 401 for
 * every other unauthenticated outcome. There is no unauthenticated fallthrough.
 */
async function resolvePrincipal(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: WaveSApiContext
): Promise<WaveSPrincipal | null> {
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
  if (cached && now - cached.checkedAtMs < WAVE_S_DB_ROLE_CACHE_TTL_MS) {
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
          console.warn(`[waveSApi] DB role check ROLLBACK failed code=${safeCode}`);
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

function mapPgError(err: unknown): { status: number; code: string; error: string } {
  const pgCode = err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code ?? '') : '';
  switch (pgCode) {
    case '23505':
      return { status: 409, code: 'RESOURCE_CONFLICT', error: 'Resource conflict' };
    case '23503':
      return { status: 404, code: 'REFERENCE_NOT_FOUND', error: 'Referenced resource not found' };
    case '23514':
      return { status: 400, code: 'CONSTRAINT_VIOLATION', error: 'Invalid input constraint' };
    case '22P02':
      return { status: 400, code: 'INVALID_IDENTIFIER', error: 'Invalid identifier format' };
    case '42501':
      return { status: 403, code: 'ACCESS_DENIED', error: 'Access denied' };
    default:
      return { status: 500, code: 'INTERNAL_ERROR', error: 'Unexpected server error' };
  }
}

function envConfigured(name: string): boolean {
  return typeof process.env[name] === 'string' && process.env[name]!.trim().length > 0;
}

export async function handleWaveSRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: WaveSApiContext
): Promise<boolean> {
  const rawUrl = req.url ?? '/';
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl, 'http://127.0.0.1');
  } catch {
    return false;
  }
  const pathname = parsedUrl.pathname;
  if (!pathname.startsWith(WAVE_S_PREFIX)) return false;

  const method = (req.method ?? 'GET').toUpperCase();
  const subPath = pathname.slice(WAVE_S_PREFIX.length);

  try {
    // ── Route matching & method guards ────────────────────────────────────────
    const blastRespondMatch = /^agency\/roster-blasts\/([^/]+)\/respond$/.exec(subPath);
    const dpdpExportMatch = /^dpdp\/requests\/([^/]+)\/export-bundle$/.exec(subPath);
    const dpdpDryRunMatch = /^dpdp\/requests\/([^/]+)\/erasure-dry-run$/.exec(subPath);

    const isKnown =
      subPath === 'worker/payout-tracker' ||
      subPath === 'agency/roster-blasts' ||
      Boolean(blastRespondMatch) ||
      subPath === 'marketplace/bidding-discovery' ||
      subPath === 'marketplace/supply-density' ||
      Boolean(dpdpExportMatch) ||
      Boolean(dpdpDryRunMatch) ||
      subPath === 'integrations/razorpay-sandbox' ||
      subPath === 'integrations/webhook-events';

    if (!isKnown) {
      sendErr(res, 404, 'NOT_FOUND', 'Wave S endpoint not found');
      return true;
    }

    // Require DB for all Wave S routes except fail-closed 503 check
    if (!ctx.pool) {
      // Authenticate first on protected routes only if bearer is absent? Returning 503 cleanly when offline matches Wave Q/R.
      sendErr(res, 503, 'DB_UNAVAILABLE', 'Database connection is unavailable');
      return true;
    }

    // Method checks before auth where exact path matches.
    // [V4-ALLOW-R1] RFC 9110 §15.5.6: this single combined guard covers nine route families whose accepted
    // verbs differ, so `Allow` is resolved from the SAME predicates that produce the 405 instead of unioning
    // them (a union would advertise verbs a given family does not implement). Rows are one-for-one with the
    // original clauses; `server/v4RouterMethodAllowContract.test.ts` R6 pins the table.
    const routeAllowedMethods: readonly string[] | null =
      subPath === 'worker/payout-tracker' ? ['GET'] :
      subPath === 'agency/roster-blasts' ? ['GET', 'POST'] :
      blastRespondMatch ? ['POST'] :
      subPath === 'marketplace/bidding-discovery' ? ['GET'] :
      subPath === 'marketplace/supply-density' ? ['GET'] :
      dpdpExportMatch ? ['GET'] :
      dpdpDryRunMatch ? ['POST'] :
      subPath === 'integrations/razorpay-sandbox' ? ['GET'] :
      subPath === 'integrations/webhook-events' ? ['GET'] :
      null;

    if (routeAllowedMethods !== null && !routeAllowedMethods.includes(method)) {
      setMethodAllowHeader(res, routeAllowedMethods);
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'HTTP method not allowed for this route');
      return true;
    }

    // PACK-W95: cookie session or Bearer fallback; the resolver already answered on failure.
    // Placed AFTER the 405 method gate so unsupported methods stay 405, and BEFORE the DB role
    // guard, RBAC and any pool query, so a cookie mutation lacking Origin/CSRF is rejected 403
    // without touching PostgreSQL.
    const principal = await resolvePrincipal(req, res, ctx);
    if (!principal) return true;

    const roleSafe = await ensureRestrictedDbRole(ctx.pool, ctx.txRole);
    if (!roleSafe) {
      sendErr(res, 503, 'DB_ROLE_UNSAFE', 'Database role must be non-superuser and non-bypassrls');
      return true;
    }

    // ── W-06: GET /api/wave-s/worker/payout-tracker ───────────────────────────
    if (subPath === 'worker/payout-tracker' && method === 'GET') {
      if (principal.role !== 'WORKER' && principal.role !== 'ADMIN') {
        sendErr(res, 403, 'FORBIDDEN', 'WORKER or ADMIN role required');
        return true;
      }

      const keyset = parseKeysetParams(parsedUrl.searchParams, PAYOUT_SORT_ALLOWLIST, 'createdAt');
      if (!keyset.ok) {
        sendErr(res, 400, keyset.code, keyset.error);
        return true;
      }

      const requestedWorkerId = parsedUrl.searchParams.get('workerId')?.trim() || null;
      if (requestedWorkerId && !STRICT_UUID_REGEX.test(requestedWorkerId)) {
        sendErr(res, 400, 'INVALID_WORKER_ID', 'workerId must be a valid UUID');
        return true;
      }

      const params: unknown[] = [principal.tenantId];
      const filters: string[] = ['wpt.tenant_id = $1'];
      if (principal.role === 'WORKER') {
        params.push(principal.userId);
        filters.push(`wpt.worker_id = $${params.length}`);
      } else if (requestedWorkerId) {
        params.push(requestedWorkerId.toLowerCase());
        filters.push(`wpt.worker_id = $${params.length}`);
      }

      const clause = buildKeysetClause(keyset.params, 'wpt.id', params.length + 1);
      params.push(...clause.values);
      const limitPlusOne = keyset.params.limit + 1;
      params.push(limitPlusOne);
      if (clause.predicateSql) {
        filters.push(clause.predicateSql);
      }

      const rows = await withTenantTx(
        ctx.pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          const colCheck = await client.query(
            `SELECT 1
             FROM information_schema.columns
             WHERE table_schema = 'atithi_product_v1'
               AND table_name = 'worker_payout_trackers'
               AND column_name = 'bonus_paise'
             LIMIT 1`
          );
          const bonusSelectSql =
            colCheck.rows.length > 0
              ? 'COALESCE(wpt.bonus_paise, 0)::bigint AS bonus_paise'
              : '0::bigint AS bonus_paise';
          const sql = `
            SELECT
              wpt.id,
              wpt.worker_id,
              wpt.shift_close_id,
              wpt.bank_account_masked,
              wpt.upi_handle_masked,
              wpt.gross_amount_paise,
              wpt.worker_fee_paise,
              ${bonusSelectSql},
              wpt.status,
              wpt.utr_masked,
              wpt.created_at,
              wpt.updated_at
            FROM atithi_product_v1.worker_payout_trackers wpt
            WHERE ${filters.join(' AND ')}
            ${clause.orderBySql}
            LIMIT $${params.length}
          `;
          const result = await client.query(sql, params);
          return result.rows as Array<Record<string, unknown>>;
        }
      );

      const hasMore = rows.length > keyset.params.limit;
      const pageRows = hasMore ? rows.slice(0, keyset.params.limit) : rows;
      const last = pageRows[pageRows.length - 1];
      const nextCursor =
        hasMore && last
          ? encodeKeysetCursor('createdAt', toIsoString(last.created_at), String(last.id))
          : null;

      sendOk(res, 200, {
        source: 'PG16_LIVE',
        liveSettlementEnabled: false,
        workerFeePaise: 0,
        items: pageRows.map((r) => ({
          id: String(r.id),
          workerId: String(r.worker_id),
          shiftCloseId: r.shift_close_id ? String(r.shift_close_id) : null,
          bankAccountMasked: String(r.bank_account_masked),
          upiHandleMasked: safeMaskedPaymentId(r.upi_handle_masked),
          grossAmountPaise: exactLegacyPaise(r.gross_amount_paise),
          bonusPaise: exactLegacyPaise(r.bonus_paise ?? 0),
          workerFeePaise: 0,
          status: String(r.status),
          utrMasked: safeMaskedPaymentId(r.utr_masked),
          createdAt: toIsoString(r.created_at),
          updatedAt: toIsoString(r.updated_at),
        })),
        nextCursor,
      });
      return true;
    }

    // ── C10: GET /api/wave-s/agency/roster-blasts ─────────────────────────────
    if (subPath === 'agency/roster-blasts' && method === 'GET') {
      if (principal.role !== 'AGENCY' && principal.role !== 'ADMIN') {
        sendErr(res, 403, 'FORBIDDEN', 'AGENCY or ADMIN role required');
        return true;
      }

      const keyset = parseKeysetParams(parsedUrl.searchParams, BLAST_SORT_ALLOWLIST, 'createdAt');
      if (!keyset.ok) {
        sendErr(res, 400, keyset.code, keyset.error);
        return true;
      }

      const params: unknown[] = [principal.tenantId];
      const filters: string[] = ['rb.tenant_id = $1'];
      if (principal.role === 'AGENCY') {
        params.push(principal.userId);
        filters.push(`rb.agency_id = $${params.length}`);
      }

      const clause = buildKeysetClause(keyset.params, 'rb.id', params.length + 1);
      params.push(...clause.values);
      params.push(keyset.params.limit + 1);
      if (clause.predicateSql) {
        filters.push(clause.predicateSql);
      }

      const payload = await withTenantTx(
        ctx.pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          const blastsRes = await client.query(
            `
              SELECT
                rb.id,
                rb.agency_id,
                rb.shift_request_id,
                rb.template_code,
                rb.status,
                rb.total_recipients,
                rb.confirmed_count,
                rb.declined_count,
                rb.created_by,
                rb.created_at
              FROM atithi_product_v1.roster_blasts rb
              WHERE ${filters.join(' AND ')}
              ${clause.orderBySql}
              LIMIT $${params.length}
            `,
            params
          );
          const blastRows = blastsRes.rows as Array<Record<string, unknown>>;
          const hasMore = blastRows.length > keyset.params.limit;
          const pageRows = hasMore ? blastRows.slice(0, keyset.params.limit) : blastRows;
          const blastIds = pageRows.map((b) => String(b.id));

          const recipientsByBlast = new Map<string, Array<Record<string, unknown>>>();
          if (blastIds.length > 0) {
            const recRes = await client.query(
              `
                SELECT
                  rbr.id,
                  rbr.blast_id,
                  rbr.worker_alias,
                  rbr.worker_id,
                  rbr.delivery_status,
                  rbr.response_status,
                  rbr.responded_at,
                  rbr.created_at
                FROM atithi_product_v1.roster_blast_recipients rbr
                WHERE rbr.tenant_id = $1 AND rbr.blast_id = ANY($2::uuid[])
                ORDER BY rbr.created_at ASC, rbr.id ASC
              `,
              [principal.tenantId, blastIds]
            );
            for (const row of recRes.rows as Array<Record<string, unknown>>) {
              const bid = String(row.blast_id);
              const list = recipientsByBlast.get(bid) ?? [];
              list.push({
                id: String(row.id),
                workerAlias: String(row.worker_alias),
                workerId: row.worker_id ? String(row.worker_id) : null,
                deliveryStatus: String(row.delivery_status),
                responseStatus: String(row.response_status),
                respondedAt: row.responded_at ? toIsoString(row.responded_at) : null,
                createdAt: toIsoString(row.created_at),
              });
              recipientsByBlast.set(bid, list);
            }
          }

          const last = pageRows[pageRows.length - 1];
          const nextCursor =
            hasMore && last
              ? encodeKeysetCursor('createdAt', toIsoString(last.created_at), String(last.id))
              : null;

          return {
            source: 'PG16_LIVE' as const,
            liveDispatchEnabled: false as const,
            items: pageRows.map((b) => ({
              id: String(b.id),
              agencyId: String(b.agency_id),
              shiftRequestId: b.shift_request_id ? String(b.shift_request_id) : null,
              templateCode: String(b.template_code),
              status: String(b.status),
              totalRecipients: Number(b.total_recipients),
              confirmedCount: Number(b.confirmed_count),
              declinedCount: Number(b.declined_count),
              createdBy: String(b.created_by),
              createdAt: toIsoString(b.created_at),
              recipients: recipientsByBlast.get(String(b.id)) ?? [],
            })),
            nextCursor,
          };
        }
      );

      sendOk(res, 200, payload);
      return true;
    }

    // ── C10: POST /api/wave-s/agency/roster-blasts ────────────────────────────
    if (subPath === 'agency/roster-blasts' && method === 'POST') {
      if (principal.role !== 'AGENCY' && principal.role !== 'ADMIN') {
        sendErr(res, 403, 'FORBIDDEN', 'AGENCY or ADMIN role required');
        return true;
      }

      const rawBody = await readJsonBody(req);
      const parsed = createRosterBlastSchema.safeParse(rawBody);
      if (!parsed.success) {
        sendErr(res, 400, 'INVALID_INPUT', 'Invalid roster blast payload');
        return true;
      }

      for (const r of parsed.data.recipients) {
        if (hasRawPiiInAlias(r.workerAlias)) {
          sendErr(
            res,
            400,
            'RAW_PII_REJECTED',
            'Recipient aliases must not contain raw phone numbers, emails, or PAN'
          );
          return true;
        }
      }

      const created = await withTenantTx(
        ctx.pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          const blastRes = await client.query(
            `
              INSERT INTO atithi_product_v1.roster_blasts (
                tenant_id, agency_id, shift_request_id, template_code,
                status, total_recipients, confirmed_count, declined_count, created_by
              ) VALUES ($1, $2, $3, $4, 'QUEUED_SANDBOX', $5, 0, 0, $6)
              RETURNING id, agency_id, shift_request_id, template_code, status,
                        total_recipients, confirmed_count, declined_count, created_by, created_at
            `,
            [
              principal.tenantId,
              principal.userId,
              parsed.data.shiftRequestId ?? null,
              parsed.data.templateCode,
              parsed.data.recipients.length,
              principal.userId,
            ]
          );
          const blast = blastRes.rows[0] as Record<string, unknown>;
          const blastId = String(blast.id);

          const recipients: Array<Record<string, unknown>> = [];
          for (const rec of parsed.data.recipients) {
            const aliasClean = rec.workerAlias.replace(CONTROL_CHARS_REGEX, '').trim();
            const rRes = await client.query(
              `
                INSERT INTO atithi_product_v1.roster_blast_recipients (
                  tenant_id, blast_id, worker_alias, worker_id, delivery_status, response_status
                ) VALUES ($1, $2, $3, $4, 'QUEUED_SANDBOX', 'PENDING')
                RETURNING id, worker_alias, worker_id, delivery_status, response_status, responded_at, created_at
              `,
              [principal.tenantId, blastId, aliasClean, rec.workerId ?? null]
            );
            const rRow = rRes.rows[0] as Record<string, unknown>;
            recipients.push({
              id: String(rRow.id),
              workerAlias: String(rRow.worker_alias),
              workerId: rRow.worker_id ? String(rRow.worker_id) : null,
              deliveryStatus: String(rRow.delivery_status),
              responseStatus: String(rRow.response_status),
              respondedAt: rRow.responded_at ? toIsoString(rRow.responded_at) : null,
              createdAt: toIsoString(rRow.created_at),
            });
          }

          return {
            id: blastId,
            agencyId: String(blast.agency_id),
            shiftRequestId: blast.shift_request_id ? String(blast.shift_request_id) : null,
            templateCode: String(blast.template_code),
            status: String(blast.status),
            totalRecipients: Number(blast.total_recipients),
            confirmedCount: Number(blast.confirmed_count),
            declinedCount: Number(blast.declined_count),
            createdBy: String(blast.created_by),
            createdAt: toIsoString(blast.created_at),
            liveDispatchEnabled: false,
            recipients,
          };
        }
      );

      sendOk(res, 201, created);
      return true;
    }

    // ── C10: POST /api/wave-s/agency/roster-blasts/:id/respond ────────────────
    if (blastRespondMatch && method === 'POST') {
      const blastId = decodeURIComponent(blastRespondMatch[1]);
      if (!STRICT_UUID_REGEX.test(blastId)) {
        sendErr(res, 400, 'INVALID_ID', 'Invalid blast id');
        return true;
      }

      const rawBody = await readJsonBody(req);
      const parsed = respondRosterBlastSchema.safeParse(rawBody);
      if (!parsed.success) {
        sendErr(res, 400, 'INVALID_INPUT', 'Invalid roster blast response payload');
        return true;
      }

      const result = await withTenantTx(
        ctx.pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          const blastRes = await client.query(
            `
              SELECT id, agency_id, status, total_recipients, confirmed_count, declined_count
              FROM atithi_product_v1.roster_blasts
              WHERE tenant_id = $1 AND id = $2
              FOR UPDATE
            `,
            [principal.tenantId, blastId]
          );
          if (blastRes.rows.length === 0) {
            return { kind: 'NOT_FOUND' as const };
          }
          const blast = blastRes.rows[0] as Record<string, unknown>;
          const agencyOwnerId = String(blast.agency_id).toLowerCase();

          const recRes = await client.query(
            `
              SELECT id, worker_alias, worker_id, delivery_status, response_status
              FROM atithi_product_v1.roster_blast_recipients
              WHERE tenant_id = $1 AND blast_id = $2 AND id = $3
              FOR UPDATE
            `,
            [principal.tenantId, blastId, parsed.data.recipientId]
          );
          if (recRes.rows.length === 0) {
            return { kind: 'RECIPIENT_NOT_FOUND' as const };
          }
          const rec = recRes.rows[0] as Record<string, unknown>;
          const recWorkerId = rec.worker_id ? String(rec.worker_id).toLowerCase() : null;

          const allowed =
            principal.role === 'ADMIN' ||
            (principal.role === 'AGENCY' && agencyOwnerId === principal.userId) ||
            (principal.role === 'WORKER' && recWorkerId !== null && recWorkerId === principal.userId);
          if (!allowed) {
            return { kind: 'FORBIDDEN' as const };
          }

          if (String(rec.response_status) !== 'PENDING') {
            return { kind: 'ALREADY_RESPONDED' as const };
          }

          const updatedRecRes = await client.query(
            `
              UPDATE atithi_product_v1.roster_blast_recipients
              SET response_status = $1, responded_at = now()
              WHERE tenant_id = $2 AND blast_id = $3 AND id = $4
              RETURNING id, worker_alias, worker_id, delivery_status, response_status, responded_at
            `,
            [parsed.data.response, principal.tenantId, blastId, parsed.data.recipientId]
          );
          const updatedRec = updatedRecRes.rows[0] as Record<string, unknown>;

          const totalRecipients = Number(blast.total_recipients);
          const nextConfirmed =
            Number(blast.confirmed_count) + (parsed.data.response === 'CONFIRMED' ? 1 : 0);
          const nextDeclined =
            Number(blast.declined_count) + (parsed.data.response === 'DECLINED' ? 1 : 0);
          const nextStatus =
            nextConfirmed + nextDeclined >= totalRecipients
              ? 'COMPLETED'
              : nextConfirmed + nextDeclined > 0
                ? 'PARTIAL'
                : 'QUEUED_SANDBOX';

          const updatedBlastRes = await client.query(
            `
              UPDATE atithi_product_v1.roster_blasts
              SET confirmed_count = $1, declined_count = $2, status = $3
              WHERE tenant_id = $4 AND id = $5
              RETURNING id, status, total_recipients, confirmed_count, declined_count
            `,
            [nextConfirmed, nextDeclined, nextStatus, principal.tenantId, blastId]
          );
          const updatedBlast = updatedBlastRes.rows[0] as Record<string, unknown>;

          return {
            kind: 'OK' as const,
            data: {
              blast: {
                id: String(updatedBlast.id),
                status: String(updatedBlast.status),
                totalRecipients: Number(updatedBlast.total_recipients),
                confirmedCount: Number(updatedBlast.confirmed_count),
                declinedCount: Number(updatedBlast.declined_count),
              },
              recipient: {
                id: String(updatedRec.id),
                workerAlias: String(updatedRec.worker_alias),
                workerId: updatedRec.worker_id ? String(updatedRec.worker_id) : null,
                deliveryStatus: String(updatedRec.delivery_status),
                responseStatus: String(updatedRec.response_status),
                respondedAt: updatedRec.responded_at ? toIsoString(updatedRec.responded_at) : null,
              },
            },
          };
        }
      );

      if (result.kind === 'NOT_FOUND') {
        sendErr(res, 404, 'BLAST_NOT_FOUND', 'Roster blast not found');
        return true;
      }
      if (result.kind === 'RECIPIENT_NOT_FOUND') {
        sendErr(res, 404, 'RECIPIENT_NOT_FOUND', 'Recipient not found in blast');
        return true;
      }
      if (result.kind === 'FORBIDDEN') {
        sendErr(res, 403, 'FORBIDDEN', 'Not authorized to respond to this blast recipient');
        return true;
      }
      if (result.kind === 'ALREADY_RESPONDED') {
        sendErr(res, 409, 'ALREADY_RESPONDED', 'Recipient has already responded');
        return true;
      }

      sendOk(res, 200, result.data);
      return true;
    }

    // ── M2: GET /api/wave-s/marketplace/bidding-discovery ─────────────────────
    if (subPath === 'marketplace/bidding-discovery' && method === 'GET') {
      const cityCode = (parsedUrl.searchParams.get('cityCode') ?? 'VIZ').trim().toUpperCase();
      if (!CITY_CODE_REGEX.test(cityCode)) {
        sendErr(res, 400, 'INVALID_CITY_CODE', 'cityCode must match ^[A-Z]{2,8}$');
        return true;
      }

      const data = await withTenantTx(
        ctx.pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          const flagState = await getTenantFeatureFlagState(
            client,
            principal.tenantId,
            'multi_hotel_bidding'
          );
          if (flagState.exists && !flagState.enabled) {
            return {
              source: 'PG16_LIVE' as const,
              cityCode,
              cityName: null,
              cityLive: false as const,
              featureEnabled: false as const,
              pilotTier: 'DARK',
              reason: 'FEATURE_DISABLED' as const,
              listings: [] as Array<Record<string, unknown>>,
            };
          }

          const featureEnabled: boolean | null = flagState.exists ? true : null;

          const cityRes = await client.query(
            `
              SELECT city_code, city_name, launch_enabled, pilot_tier
              FROM atithi_product_v1.city_launch_configs
              WHERE tenant_id = $1 AND city_code = $2
              LIMIT 1
            `,
            [principal.tenantId, cityCode]
          );
          const city = cityRes.rows[0] as Record<string, unknown> | undefined;
          if (!city || city.launch_enabled !== true) {
            return {
              source: 'PG16_LIVE' as const,
              cityCode,
              cityName: city ? String(city.city_name) : null,
              cityLive: false as const,
              featureEnabled,
              pilotTier: city ? String(city.pilot_tier) : 'DARK',
              reason: 'CITY_NOT_LIVE' as const,
              listings: [] as Array<Record<string, unknown>>,
            };
          }

          const slotsRes = await client.query(
            `
              SELECT id, slot_type, title, active, starts_at, ends_at
              FROM atithi_product_v1.approved_ad_slots
              WHERE tenant_id = $1
                AND active = true
                AND now() BETWEEN starts_at AND ends_at
              ORDER BY starts_at DESC, id DESC
              LIMIT 50
            `,
            [principal.tenantId]
          );
          const listings = (slotsRes.rows as Array<Record<string, unknown>>).map((s) => ({
            id: String(s.id),
            slotType: String(s.slot_type),
            title: String(s.title),
            active: Boolean(s.active),
            startsAt: toIsoString(s.starts_at),
            endsAt: toIsoString(s.ends_at),
          }));

          return {
            source: 'PG16_LIVE' as const,
            cityCode,
            cityName: String(city.city_name),
            cityLive: true as const,
            featureEnabled,
            pilotTier: String(city.pilot_tier),
            reason: null,
            listings,
          };
        }
      );

      sendOk(res, 200, data);
      return true;
    }

    // ── M3: GET /api/wave-s/marketplace/supply-density ────────────────────────
    if (subPath === 'marketplace/supply-density' && method === 'GET') {
      if (
        principal.role !== 'BUYER' &&
        principal.role !== 'AGENCY' &&
        principal.role !== 'ADMIN'
      ) {
        sendErr(res, 403, 'FORBIDDEN', 'BUYER, AGENCY, or ADMIN role required');
        return true;
      }

      const cityFilterRaw = parsedUrl.searchParams.get('cityCode')?.trim().toUpperCase() || null;
      if (cityFilterRaw && !CITY_CODE_REGEX.test(cityFilterRaw)) {
        sendErr(res, 400, 'INVALID_CITY_CODE', 'cityCode must match ^[A-Z]{2,8}$');
        return true;
      }

      const buckets = await withTenantTx(
        ctx.pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          const resRows = await client.query(
            `
              SELECT
                vgc.zone_code,
                COUNT(DISTINCT vgc.id) AS active_venue_count,
                COUNT(DISTINCT wsa.worker_user_id) AS raw_worker_count
              FROM atithi_product_v1.venue_geofence_configs vgc
              LEFT JOIN atithi_product_v1.bookings b
                ON b.tenant_id = vgc.tenant_id
               AND b.buyer_user_id = vgc.buyer_user_id
              LEFT JOIN atithi_product_v1.worker_shift_assignments wsa
                ON wsa.tenant_id = b.tenant_id
               AND wsa.booking_id = b.id
               AND wsa.status IN ('ACTIVE', 'CONFIRMED')
              WHERE vgc.tenant_id = $1 AND vgc.active = true
              GROUP BY vgc.zone_code
              ORDER BY vgc.zone_code ASC
              LIMIT 100
            `,
            [principal.tenantId]
          );

          return (resRows.rows as Array<Record<string, unknown>>)
            .map((row) => {
              const zoneCode = String(row.zone_code);
              const cityCode = deriveCityCodeFromZone(zoneCode);
              const rawWorkerCount = Number(row.raw_worker_count ?? 0);
              const kBucket = applyKAnonymityBucket(rawWorkerCount, K_ANONYMITY_MIN_K);
              return {
                cityCode,
                zoneCode,
                activeVenueCount: Number(row.active_venue_count ?? 0),
                band: kBucket.band,
                suppressed: kBucket.suppressed,
              };
            })
            .filter((b) => (cityFilterRaw ? b.cityCode === cityFilterRaw : true));
        }
      );

      sendOk(res, 200, {
        source: 'PG16_LIVE',
        minK: K_ANONYMITY_MIN_K,
        exactGpsExposed: false,
        cityFilter: cityFilterRaw,
        buckets,
      });
      return true;
    }

    // ── L2: GET /api/wave-s/dpdp/requests/:id/export-bundle ───────────────────
    if (dpdpExportMatch && method === 'GET') {
      const requestId = decodeURIComponent(dpdpExportMatch[1]);
      if (!STRICT_UUID_REGEX.test(requestId)) {
        sendErr(res, 400, 'INVALID_ID', 'Invalid DPDP request id');
        return true;
      }

      const out = await withTenantTx(
        ctx.pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          const reqRes = await client.query(
            `
              SELECT
                id, requester_user_id, request_kind, status,
                legal_hold, statutory_retention_until, reason_note,
                created_at, updated_at
              FROM atithi_product_v1.dpdp_requests
              WHERE tenant_id = $1 AND id = $2
              LIMIT 1
            `,
            [principal.tenantId, requestId]
          );
          if (reqRes.rows.length === 0) return { kind: 'NOT_FOUND' as const };
          const row = reqRes.rows[0] as Record<string, unknown>;
          const requesterId = String(row.requester_user_id).toLowerCase();
          if (principal.role !== 'ADMIN' && requesterId !== principal.userId) {
            return { kind: 'FORBIDDEN' as const };
          }

          const consentCountRes = await client.query(
            `SELECT COUNT(*)::int AS cnt FROM atithi_product_v1.dpdp_consents WHERE tenant_id = $1 AND user_id = $2`,
            [principal.tenantId, requesterId]
          );
          const localeCountRes = await client.query(
            `SELECT COUNT(*)::int AS cnt FROM atithi_product_v1.user_locale_preferences WHERE tenant_id = $1 AND user_id = $2`,
            [principal.tenantId, requesterId]
          );
          const payoutCountRes = await client.query(
            `SELECT COUNT(*)::int AS cnt FROM atithi_product_v1.worker_payout_trackers WHERE tenant_id = $1 AND worker_id = $2`,
            [principal.tenantId, requesterId]
          );

          const collections = [
            { table: 'dpdp_consents', recordCount: Number((consentCountRes.rows[0] as { cnt?: unknown })?.cnt ?? 0), scrubbed: true },
            { table: 'user_locale_preferences', recordCount: Number((localeCountRes.rows[0] as { cnt?: unknown })?.cnt ?? 0), scrubbed: true },
            { table: 'worker_payout_trackers', recordCount: Number((payoutCountRes.rows[0] as { cnt?: unknown })?.cnt ?? 0), scrubbed: true },
          ];
          const exportedAtUtc = new Date().toISOString();
          const manifestCore = JSON.stringify({
            requestId: String(row.id),
            requestKind: String(row.request_kind),
            status: String(row.status),
            collections,
          });

          return {
            kind: 'OK' as const,
            data: {
              source: 'PG16_LIVE' as const,
              requestId: String(row.id),
              requesterUserId: requesterId,
              requestKind: String(row.request_kind),
              status: String(row.status),
              legalHold: Boolean(row.legal_hold),
              statutoryRetentionUntil: row.statutory_retention_until
                ? String(row.statutory_retention_until).slice(0, 10)
                : null,
              reasonNote: String(row.reason_note),
              automatedExportPending: true as const,
              manifestSha256: sha256Hex(manifestCore),
              exportedAtUtc,
              collections,
            },
          };
        }
      );

      if (out.kind === 'NOT_FOUND') {
        sendErr(res, 404, 'DPDP_REQUEST_NOT_FOUND', 'DPDP request not found');
        return true;
      }
      if (out.kind === 'FORBIDDEN') {
        sendErr(res, 403, 'FORBIDDEN', 'Only ADMIN or the requester may export this bundle');
        return true;
      }

      sendOk(res, 200, out.data);
      return true;
    }

    // ── L2: POST /api/wave-s/dpdp/requests/:id/erasure-dry-run ────────────────
    if (dpdpDryRunMatch && method === 'POST') {
      const requestId = decodeURIComponent(dpdpDryRunMatch[1]);
      if (!STRICT_UUID_REGEX.test(requestId)) {
        sendErr(res, 400, 'INVALID_ID', 'Invalid DPDP request id');
        return true;
      }

      const out = await withTenantTx(
        ctx.pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          const reqRes = await client.query(
            `
              SELECT id, requester_user_id, request_kind, status, legal_hold, statutory_retention_until
              FROM atithi_product_v1.dpdp_requests
              WHERE tenant_id = $1 AND id = $2
              LIMIT 1
            `,
            [principal.tenantId, requestId]
          );
          if (reqRes.rows.length === 0) return { kind: 'NOT_FOUND' as const };
          const row = reqRes.rows[0] as Record<string, unknown>;
          const requesterId = String(row.requester_user_id).toLowerCase();
          if (principal.role !== 'ADMIN' && requesterId !== principal.userId) {
            return { kind: 'FORBIDDEN' as const };
          }

          const legalHold = Boolean(row.legal_hold);
          const statutoryRetentionUntil = row.statutory_retention_until
            ? String(row.statutory_retention_until).slice(0, 10)
            : null;
          const verdict = evaluateErasureDryRunVerdict({
            legalHold,
            statutoryRetentionUntil,
          });

          return {
            kind: 'OK' as const,
            data: {
              source: 'PG16_LIVE' as const,
              requestId: String(row.id),
              requestKind: String(row.request_kind),
              status: String(row.status),
              legalHold,
              statutoryRetentionUntil,
              verdict,
              dryRunOnly: true as const,
              automatedErasureEnabled: false as const,
              evaluatedAtUtc: new Date().toISOString(),
            },
          };
        }
      );

      if (out.kind === 'NOT_FOUND') {
        sendErr(res, 404, 'DPDP_REQUEST_NOT_FOUND', 'DPDP request not found');
        return true;
      }
      if (out.kind === 'FORBIDDEN') {
        sendErr(res, 403, 'FORBIDDEN', 'Only ADMIN or the requester may run erasure dry-run');
        return true;
      }

      sendOk(res, 200, out.data);
      return true;
    }

    // ── I2: GET /api/wave-s/integrations/razorpay-sandbox ─────────────────────
    if (subPath === 'integrations/razorpay-sandbox' && method === 'GET') {
      if (principal.role !== 'ADMIN') {
        sendErr(res, 403, 'FORBIDDEN', 'ADMIN role required');
        return true;
      }

      sendOk(res, 200, {
        source: 'ENV_FLAGS_ONLY',
        mode: 'SANDBOX_READ_ONLY',
        liveSettlementEnabled: false,
        razorpayKeyIdConfigured: envConfigured('RAZORPAY_KEY_ID'),
        razorpayKeySecretConfigured: envConfigured('RAZORPAY_KEY_SECRET'),
        razorpayWebhookSecretConfigured: envConfigured('RAZORPAY_WEBHOOK_SECRET'),
        razorpayPaymentsWebhookSecretConfigured: envConfigured('RAZORPAY_PAYMENTS_WEBHOOK_SECRET'),
        razorpayXKeyIdConfigured: envConfigured('RAZORPAYX_KEY_ID'),
        razorpayXKeySecretConfigured: envConfigured('RAZORPAYX_KEY_SECRET'),
        razorpayXAccountConfigured: envConfigured('RAZORPAYX_ACCOUNT_NUMBER'),
        whatsappTokenConfigured: envConfigured('WHATSAPP_ACCESS_TOKEN'),
        whatsappWebhookVerifyConfigured: envConfigured('WHATSAPP_WEBHOOK_VERIFY_TOKEN'),
        whatsappAppSecretConfigured: envConfigured('WHATSAPP_APP_SECRET'),
        checkedAtUtc: new Date().toISOString(),
      });
      return true;
    }

    // ── I2: GET /api/wave-s/integrations/webhook-events ───────────────────────
    if (subPath === 'integrations/webhook-events' && method === 'GET') {
      if (principal.role !== 'ADMIN') {
        sendErr(res, 403, 'FORBIDDEN', 'ADMIN role required');
        return true;
      }

      const keyset = parseKeysetParams(
        parsedUrl.searchParams,
        WEBHOOK_SORT_ALLOWLIST,
        'receivedAt'
      );
      if (!keyset.ok) {
        sendErr(res, 400, keyset.code, keyset.error);
        return true;
      }

      const params: unknown[] = [principal.tenantId];
      const filters: string[] = ['cwe.tenant_id = $1'];
      const clause = buildKeysetClause(keyset.params, 'cwe.id', params.length + 1);
      params.push(...clause.values);
      params.push(keyset.params.limit + 1);
      if (clause.predicateSql) {
        filters.push(clause.predicateSql);
      }

      const rows = await withTenantTx(
        ctx.pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          const r = await client.query(
            `
              SELECT
                cwe.id,
                cwe.provider,
                cwe.event_type,
                cwe.signature_verified,
                cwe.http_status,
                cwe.payload_sha256,
                cwe.received_at
              FROM atithi_product_v1.connector_webhook_events cwe
              WHERE ${filters.join(' AND ')}
              ${clause.orderBySql}
              LIMIT $${params.length}
            `,
            params
          );
          return r.rows as Array<Record<string, unknown>>;
        }
      );

      const hasMore = rows.length > keyset.params.limit;
      const pageRows = hasMore ? rows.slice(0, keyset.params.limit) : rows;
      const last = pageRows[pageRows.length - 1];
      const nextCursor =
        hasMore && last
          ? encodeKeysetCursor('receivedAt', toIsoString(last.received_at), String(last.id))
          : null;

      sendOk(res, 200, {
        source: 'PG16_LIVE',
        rawPayloadsStored: false,
        items: pageRows.map((r) => ({
          id: String(r.id),
          provider: String(r.provider),
          eventType: String(r.event_type),
          signatureVerified: Boolean(r.signature_verified),
          httpStatus: Number(r.http_status),
          payloadSha256: String(r.payload_sha256),
          receivedAt: toIsoString(r.received_at),
        })),
        nextCursor,
      });
      return true;
    }

    sendErr(res, 404, 'NOT_FOUND', 'Wave S endpoint not found');
    return true;
  } catch (err) {
    if (err instanceof PayloadTooLargeError) {
      sendErr(res, 413, 'PAYLOAD_TOO_LARGE', 'Request payload exceeds 32 KB limit');
      return true;
    }
    if (err instanceof InvalidJsonError) {
      sendErr(res, 400, 'INVALID_JSON', 'Request body must be a valid JSON object');
      return true;
    }
    const mapped = mapPgError(err);
    sendErr(res, mapped.status, mapped.code, mapped.error);
    return true;
  }
}
