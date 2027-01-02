/**
 * AtithiOps V15.04 — Wave V4-08H.1 (1/2): Safety, SOS, Incidents, Worker Appeals & DPDP Router
 *
 * Mounted under `/api/v1/safety/*`:
 *   - GET  /api/v1/safety/summary
 *   - GET  /api/v1/safety/incidents
 *   - POST /api/v1/safety/incidents
 *   - POST /api/v1/safety/incidents/:id/propose
 *   - POST /api/v1/safety/incidents/:id/decide
 *   - GET  /api/v1/safety/sos
 *   - POST /api/v1/safety/sos
 *   - POST /api/v1/safety/sos/:id/ack           (immediate ack — NEVER waits for MFA)
 *   - GET  /api/v1/safety/appeals
 *   - POST /api/v1/safety/appeals
 *   - POST /api/v1/safety/appeals/:id/propose
 *   - POST /api/v1/safety/appeals/:id/decide
 *   - GET  /api/v1/safety/dpdp
 *   - POST /api/v1/safety/dpdp/consents
 *   - POST /api/v1/safety/dpdp/requests
 *   - POST /api/v1/safety/dpdp/requests/:id/decide
 *
 * Security & Compliance Guarantees:
 *   - Cookie + Origin + CSRF OR verified Bearer authentication via `authenticateProductRequest`.
 *   - 60s TTL restricted DB role guard (`!rolsuper && !rolbypassrls` -> `503 DB_ROLE_UNSAFE`).
 *   - Forced-RLS tenant-scoped transactions (`withTenantTx`).
 *   - Booking ownership verification whenever `bookingId` is supplied.
 *   - 4-role visibility isolation (`WORKER` own only, `BUYER` venue summary without raw PII,
 *     `AGENCY` assigned worker safety escalation, `ADMIN` full oversight).
 *   - Immediate SOS acknowledgement NEVER waits for MFA.
 *   - `ADMIN` terminal decisions (incidents `CLOSED`, appeals `UPHELD`/`DISMISSED`, DPDP terminal)
 *     require 5-min single-use action-bound MFA step-up (`server/adminMfa.ts`) + Maker != Checker
 *     + `expectedRowVersion` CAS (`409 VERSION_CONFLICT`).
 *   - M3 `k>=5` band-only supply density (`<5`, `5-9`, `10-14`, `15+`, or `UNKNOWN`), zero exact GPS,
 *     zero raw Aadhaar/PAN/phone/email, and Rs. 0 worker fee forever.
 */

import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import * as z from 'zod/mini';
import {
  AdminMfaError,
  STEP_UP_TTL_SEC,
  buildStepUpIntentDigest,
  createInMemoryAdminMfaService,
  hashOpaqueToken,
  resolveAdminMfaKeyMaterial,
  type AdminMfaService,
} from './adminMfa';
import { STRICT_UUID_REGEX, withTenantTx, type QueryablePool } from './db';
import {
  buildKeysetClause,
  encodeKeysetCursor,
  parseKeysetParams,
  type KeysetColumnSpec,
} from './keyset';
import { getIstIsoDate } from './pilotOpsApi';
import {
  ProductApiError,
  assertSafeAuditReason,
  authenticateProductRequest,
  headerValue,
  type ProductApiContext,
  type ProductRole,
} from './productApi';
import { parseIsoDate } from './waveBApi';
import {
  containsTrustPiiOrExactGps,
  MASKED_INCIDENT_REF_REGEX,
  normalizeTrustSafetyText,
  TRUST_CONTROL_CHARS_REGEX,
} from './waveDApi';
import { applyKAnonymityBucket, K_ANONYMITY_MIN_K, type SupplyDensityBand } from './waveSApi';
import { setMethodAllowHeader } from './v4MethodAllowHeader';
import {
  SOS_MIN_K_ANONYMITY,
  suppressSosIncidentBands,
  type SosIncidentBandInputRow,
} from './v4SafetySosContract';

const SAFETY_PREFIX = '/api/v1/safety/';
const MAX_BODY_BYTES = 32 * 1024;
export const SAFETY_DB_ROLE_CACHE_TTL_MS = 60_000;
export const SAFETY_STEP_UP_ACTION = 'SAFETY_TERMINAL_DECIDE' as const;
export const SAFETY_STEP_UP_TTL_SEC = STEP_UP_TTL_SEC;

const IDEMPOTENCY_KEY_REGEX = /^[A-Za-z0-9._:-]{1,128}$/;

export type SafetyZoneBand = SupplyDensityBand | 'UNKNOWN';

export interface SafetySosApiContext {
  pool: QueryablePool | null;
  productApiCtx: ProductApiContext;
  txRole?: 'app_runtime';
}

interface SafetyPrincipal {
  userId: string;
  tenantId: string;
  role: ProductRole;
  sessionDigest: string;
}

const verifiedRoleCache = new WeakMap<
  QueryablePool,
  { isSafe: boolean; checkedAtMs: number }
>();

export function clearSafetyRestrictedDbRoleCacheForPool(pool: QueryablePool): void {
  verifiedRoleCache.delete(pool);
}

/**
 * Pure M3 k>=5 zone density summarizer: returns strictly coarse bands
 * (`<5`, `5-9`, `10-14`, `15+`, or `UNKNOWN` when suppressed/unavailable).
 */
export function summarizeSafetyZoneBand(rawCount: number | null | undefined): {
  band: SafetyZoneBand;
  suppressed: boolean;
} {
  if (rawCount === null || rawCount === undefined || !Number.isFinite(rawCount) || rawCount < 0) {
    return { band: 'UNKNOWN', suppressed: true };
  }
  return applyKAnonymityBucket(rawCount, K_ANONYMITY_MIN_K);
}

export interface SuppressedCohortCell {
  count: number | null;
  band: { band: SafetyZoneBand; suppressed: boolean };
}

/**
 * Complementary suppression across an additive group/partition so that any
 * primary-suppressed count (< minK) can never be recovered by subtracting
 * sibling counts from a known or derived total.
 */
export function applyComplementarySuppressionGroup(
  rawCounts: readonly number[],
  minK = K_ANONYMITY_MIN_K
): SuppressedCohortCell[] {
  // The v4 contract fixes k at SOS_MIN_K_ANONYMITY (5). Both call sites pass K_ANONYMITY_MIN_K (5).
  // Any other k would silently diverge from the contract, so it fails closed instead.
  if (minK !== SOS_MIN_K_ANONYMITY) {
    throw new Error('SOS_SUPPRESSION_K_MUST_MATCH_CONTRACT');
  }
  // Same input sanitation as the previous in-file implementation: non-finite or negative -> 0, truncate.
  const sanitized = rawCounts.map((raw) => (Number.isFinite(raw) && raw >= 0 ? Math.trunc(raw) : 0));
  // Band decision and complementary suppression are delegated to the v4 contract. The output is
  // mapped back to the existing cell vocabulary (`<5` for primary, `UNKNOWN` for complementary),
  // and raw counts are kept only for visible cells. Equivalence is pinned in safetySosApi.test.ts.
  const rows: SosIncidentBandInputRow[] = sanitized.map((count, i) => ({ id: String(i), count }));
  const decided = suppressSosIncidentBands(rows);
  return decided.map((row, i): SuppressedCohortCell => {
    if (!row.suppressed) {
      return {
        count: sanitized[i],
        band: { band: row.band as SupplyDensityBand, suppressed: false },
      };
    }
    if (row.suppressionReason === 'COMPLEMENTARY') {
      return { count: null, band: { band: 'UNKNOWN', suppressed: true } };
    }
    return { count: null, band: { band: '<5', suppressed: true } };
  });
}

export function validateSafeSafetyText(
  raw: unknown,
  minLen = 3,
  maxLen = 300
): { ok: true; text: string } | { ok: false; code: string; error: string } {
  if (typeof raw !== 'string') {
    return { ok: false, code: 'INVALID_TEXT', error: `Text must be ${minLen}-${maxLen} safe characters` };
  }
  if (TRUST_CONTROL_CHARS_REGEX.test(raw)) {
    return { ok: false, code: 'INVALID_TEXT', error: 'Text must not contain control characters' };
  }
  let safeText: string;
  try {
    safeText = assertSafeAuditReason(raw);
  } catch (err) {
    if (err instanceof ProductApiError) {
      return { ok: false, code: err.code, error: err.message };
    }
    return { ok: false, code: 'NOTES_CONTAIN_PII', error: 'Text must not contain raw PII or blocked links' };
  }
  const normalized = normalizeTrustSafetyText(safeText);
  if (
    safeText.length < minLen ||
    safeText.length > maxLen ||
    TRUST_CONTROL_CHARS_REGEX.test(normalized)
  ) {
    return {
      ok: false,
      code: 'INVALID_TEXT',
      error: `Text must be ${minLen}-${maxLen} safe characters`,
    };
  }
  if (containsTrustPiiOrExactGps(safeText, true)) {
    return {
      ok: false,
      code: 'NOTES_CONTAIN_PII',
      error: 'Text must not contain raw PII identifiers or exact GPS coordinates',
    };
  }
  return { ok: true, text: safeText };
}

const uuidSchema = z.string().check(z.refine((v) => STRICT_UUID_REGEX.test(v)));
const isoDateSchema = z.string().check(z.refine((v) => Boolean(parseIsoDate(v))));
const boundedString = (min: number, max: number) =>
  z.string().check(
    z.minLength(min),
    z.maxLength(max),
    z.refine((v) => v.trim().length >= min && !TRUST_CONTROL_CHARS_REGEX.test(v))
  );

const incidentCreateSchema = z.strictObject({
  bookingId: z.optional(z.nullable(uuidSchema)),
  refMasked: z.string().check(z.refine((v) => MASKED_INCIDENT_REF_REGEX.test(v))),
  category: z.enum(['INJURY', 'PROPERTY', 'HARASSMENT', 'NO_SHOW_SAFETY', 'OTHER']),
  summary: boundedString(3, 300),
  idempotencyKey: z.string().check(z.refine((v) => IDEMPOTENCY_KEY_REGEX.test(v))),
});

const proposeSchema = z.strictObject({
  expectedRowVersion: z.number().check(z.int(), z.minimum(1), z.maximum(1_000_000)),
  reason: boundedString(5, 300),
});

const incidentDecideSchema = z.strictObject({
  decision: z.enum(['CLOSED']),
  expectedRowVersion: z.number().check(z.int(), z.minimum(1), z.maximum(1_000_000)),
  proposalEventId: uuidSchema,
  reason: boundedString(5, 300),
});

const sosCreateSchema = z.strictObject({
  bookingId: z.optional(z.nullable(uuidSchema)),
  coarseZone: boundedString(2, 64),
  idempotencyKey: z.string().check(z.refine((v) => IDEMPOTENCY_KEY_REGEX.test(v))),
});

const sosAckSchema = z.strictObject({
  reason: boundedString(3, 300),
});

const appealCreateSchema = z.strictObject({
  bookingId: z.optional(z.nullable(uuidSchema)),
  appealKind: z.enum(['RATING', 'PUNCTUALITY', 'NO_SHOW_FLAG']),
  reason: boundedString(5, 300),
});

const appealDecideSchema = z.strictObject({
  decision: z.enum(['UPHELD', 'DISMISSED']),
  expectedRowVersion: z.number().check(z.int(), z.minimum(1), z.maximum(1_000_000)),
  proposalEventId: uuidSchema,
  reason: boundedString(5, 300),
});

const dpdpConsentSchema = z.strictObject({
  purpose: boundedString(2, 80),
  granted: z.boolean(),
  requestType: z.enum(['CONSENT', 'WITHDRAW', 'EXPORT']),
  locale: z.enum(['en', 'te', 'hi']),
  policyVersion: z.string().check(z.refine((v) => /^[A-Za-z0-9._-]{1,32}$/.test(v))),
});

const dpdpRequestCreateSchema = z.strictObject({
  requestKind: z.enum(['EXPORT', 'ERASURE']),
  reasonNote: boundedString(5, 250),
  legalHold: z.optional(z.boolean()),
  statutoryRetentionUntil: z.optional(z.nullable(isoDateSchema)),
});

const dpdpRequestDecideSchema = z.strictObject({
  expectedRowVersion: z.number().check(z.int(), z.minimum(1), z.maximum(1_000_000)),
  status: z.enum(['VERIFIED', 'BLOCKED_LEGAL_HOLD', 'BLOCKED_RETENTION', 'COMPLETED', 'REJECTED']),
  legalHold: z.optional(z.boolean()),
  statutoryRetentionUntil: z.optional(z.nullable(isoDateSchema)),
  summary: boundedString(5, 250),
});

const INCIDENT_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'i.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
  status: { sqlExpr: 'i.status', pgType: 'text', defaultDir: 'asc' },
};

const SOS_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 's.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
  status: { sqlExpr: 's.status', pgType: 'text', defaultDir: 'asc' },
};

const APPEAL_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'wa.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
  status: { sqlExpr: 'wa.status', pgType: 'text', defaultDir: 'asc' },
};

const DPDP_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'created_at', pgType: 'timestamptz', defaultDir: 'desc' },
  status: { sqlExpr: 'status', pgType: 'text', defaultDir: 'asc' },
};

class KeysetCursorError extends Error {
  constructor() {
    super('Invalid pagination cursor');
  }
}

class SafetyRollbackSignal extends Error {
  readonly failure: { status: number; code: string; error: string };
  constructor(status: number, code: string, error: string) {
    super(code);
    this.failure = { status, code, error };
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

function sendOk(res: ServerResponse, status: number, payload: Record<string, unknown>): void {
  sendJson(res, status, { ok: true, ...payload });
}

function sendErr(res: ServerResponse, status: number, code: string, error: string): void {
  sendJson(res, status, { ok: false, code, error });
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

function safeDecodeUuid(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const decoded = decodeURIComponent(raw);
    return STRICT_UUID_REGEX.test(decoded) ? decoded.toLowerCase() : null;
  } catch {
    return null;
  }
}

function toIso(val: unknown): string {
  if (val instanceof Date) return val.toISOString();
  return String(val ?? '');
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

function getOrInitAdminMfaService(ctx: ProductApiContext): AdminMfaService {
  if (ctx.adminMfaService) return ctx.adminMfaService;
  const keyMaterial = resolveAdminMfaKeyMaterial({
    encKey: ctx.adminMfaEncKey,
    productSessionSecret: ctx.productSessionSecret,
    nodeEnv: ctx.nodeEnv,
  });
  const created = ctx.adminMfaServiceFactory
    ? ctx.adminMfaServiceFactory(keyMaterial)
    : createInMemoryAdminMfaService({ keyMaterial });
  ctx.adminMfaService = created;
  return created;
}

async function resolvePrincipal(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: SafetySosApiContext
): Promise<SafetyPrincipal | null> {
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
  const sessionDigest =
    auth.authMethod === 'cookie' && auth.cookieSession
      ? auth.cookieSession.sessionDigest
      : auth.tokenHash;
  return {
    userId: auth.claims.sub.toLowerCase(),
    tenantId: auth.claims.tenantId.toLowerCase(),
    role: auth.claims.role,
    sessionDigest,
  };
}

async function ensureRestrictedDbRole(
  pool: QueryablePool,
  txRole?: 'app_runtime'
): Promise<'ok' | 'unsafe' | 'unavailable'> {
  const nowMs = Date.now();
  const cached = verifiedRoleCache.get(pool);
  if (cached && cached.isSafe && nowMs - cached.checkedAtMs < SAFETY_DB_ROLE_CACHE_TTL_MS) {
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
        console.error('[safetySos] transaction failed code=' + (/^[A-Za-z0-9_]{1,32}$/.test(failCode) ? failCode : 'UNKNOWN'));
        try {
          await client.query('ROLLBACK');
        } catch (rbErr) {
          const rbCode =
            typeof rbErr === 'object' && rbErr !== null && 'code' in rbErr
              ? String((rbErr as { code?: unknown }).code)
              : '';
          console.error('[safetySos] rollback failed code=' + (/^[A-Za-z0-9_]{1,32}$/.test(rbCode) ? rbCode : 'UNKNOWN'));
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
  ctx: SafetySosApiContext
): Promise<QueryablePool | null> {
  if (!ctx.pool) {
    sendErr(res, 503, 'DB_UNAVAILABLE', 'Database persistence unavailable');
    return null;
  }
  const roleState = await ensureRestrictedDbRole(ctx.pool, ctx.txRole);
  if (roleState === 'unsafe') {
    sendErr(res, 503, 'DB_ROLE_UNSAFE', 'Database connection role must be non-superuser without BYPASSRLS');
    return null;
  }
  if (roleState === 'unavailable') {
    sendErr(res, 503, 'DB_UNAVAILABLE', 'Database persistence unavailable');
    return null;
  }
  return ctx.pool;
}

type QueryClient = { query: QueryablePool['query'] };

async function loadCallerProfile(
  client: QueryClient,
  principal: SafetyPrincipal
): Promise<{ active: boolean; propertyId: string | null }> {
  const uRes = await client.query(
    `SELECT property_id, active
       FROM atithi_product_v1.users
      WHERE tenant_id = $1 AND id = $2
      LIMIT 1`,
    [principal.tenantId, principal.userId]
  );
  if (uRes.rows.length === 0) {
    return { active: principal.role !== 'BUYER', propertyId: null };
  }
  const row = uRes.rows[0] as { property_id?: unknown; active?: unknown };
  if (row.active === false) {
    return { active: false, propertyId: null };
  }
  return {
    active: true,
    propertyId: row.property_id ? String(row.property_id).toLowerCase() : null,
  };
}

async function verifySafetyBookingAccess(
  client: QueryClient,
  principal: SafetyPrincipal,
  bookingId: string
): Promise<'ok' | 'not_found' | 'forbidden'> {
  const bRes = await client.query(
    `SELECT id, buyer_user_id, property_id
       FROM atithi_product_v1.bookings
      WHERE tenant_id = $1 AND id = $2
      LIMIT 1`,
    [principal.tenantId, bookingId]
  );
  if (bRes.rows.length === 0) {
    return 'not_found';
  }
  if (principal.role === 'ADMIN') {
    return 'ok';
  }
  const booking = bRes.rows[0] as { buyer_user_id?: unknown; property_id?: unknown };
  if (principal.role === 'BUYER') {
    if (String(booking.buyer_user_id ?? '').toLowerCase() === principal.userId) {
      return 'ok';
    }
    const profile = await loadCallerProfile(client, principal);
    if (
      profile.active &&
      profile.propertyId &&
      String(booking.property_id ?? '').toLowerCase() === profile.propertyId
    ) {
      return 'ok';
    }
    return 'forbidden';
  }
  if (principal.role === 'WORKER') {
    const q = await client.query(
      `SELECT 1
         FROM atithi_product_v1.worker_shift_assignments
        WHERE tenant_id = $1
          AND booking_id = $2
          AND worker_user_id = $3
          AND status IN ('ACTIVE', 'CONFIRMED')
       UNION ALL
       SELECT 1
         FROM atithi_product_v1.assignments a
         JOIN atithi_product_v1.workers w
           ON w.tenant_id = a.tenant_id AND w.id = a.worker_id
        WHERE a.tenant_id = $1
          AND a.booking_id = $2
          AND w.user_id = $3
          AND a.status = 'ACCEPTED'
       LIMIT 1`,
      [principal.tenantId, bookingId, principal.userId]
    );
    return q.rows.length > 0 ? 'ok' : 'forbidden';
  }
  if (principal.role === 'AGENCY') {
    const q = await client.query(
      `SELECT 1
         FROM atithi_product_v1.worker_shift_assignments
        WHERE tenant_id = $1
          AND booking_id = $2
          AND agency_user_id = $3
          AND status IN ('ACTIVE', 'CONFIRMED')
       UNION ALL
       SELECT 1
         FROM atithi_product_v1.assignments a
         JOIN atithi_product_v1.workers w
           ON w.tenant_id = a.tenant_id AND w.id = a.worker_id
        WHERE a.tenant_id = $1
          AND a.booking_id = $2
          AND w.agency_id = $3
          AND a.status = 'ACCEPTED'
       LIMIT 1`,
      [principal.tenantId, bookingId, principal.userId]
    );
    return q.rows.length > 0 ? 'ok' : 'forbidden';
  }
  return 'forbidden';
}

async function verifyAgencyWorkerBookingAccess(
  client: QueryClient,
  principal: SafetyPrincipal,
  bookingId: string,
  workerUserId: string
): Promise<boolean> {
  const q = await client.query(
    `SELECT 1
       FROM atithi_product_v1.worker_shift_assignments
      WHERE tenant_id = $1
        AND booking_id = $2
        AND agency_user_id = $3
        AND worker_user_id = $4
        AND status IN ('ACTIVE', 'CONFIRMED')
     UNION ALL
     SELECT 1
       FROM atithi_product_v1.assignments a
       JOIN atithi_product_v1.workers w
         ON w.tenant_id = a.tenant_id AND w.id = a.worker_id
      WHERE a.tenant_id = $1
        AND a.booking_id = $2
        AND w.agency_id = $3
        AND w.user_id = $4
        AND a.status = 'ACCEPTED'
     LIMIT 1`,
    [principal.tenantId, bookingId, principal.userId, workerUserId.toLowerCase()]
  );
  return q.rows.length > 0;
}

async function verifyAndConsumeAdminMfaStepUp(
  req: IncomingMessage,
  ctx: SafetySosApiContext,
  principal: SafetyPrincipal,
  targetId: string,
  pathname: string,
  body: Record<string, unknown>,
  txClient: QueryClient,
  nowMs?: number
): Promise<
  | { ok: true; mfaGrantId: string | null }
  | { ok: false; status: number; code: string; error: string }
> {
  if (ctx.productApiCtx.enforceAdminMfaStepUp === false) {
    return { ok: true, mfaGrantId: null };
  }
  const stepUpToken = (
    headerValue(req, 'x-mfa-step-up') ??
    headerValue(req, 'x-step-up-token') ??
    ''
  ).trim();
  if (!stepUpToken) {
    return {
      ok: false,
      status: 403,
      code: 'MFA_STEP_UP_REQUIRED',
      error: '5-minute single-use action-bound MFA step-up grant is required for this terminal safety decision.',
    };
  }
  try {
    const mfaService = getOrInitAdminMfaService(ctx.productApiCtx);
    const intentDigest = buildStepUpIntentDigest({
      tenantId: principal.tenantId,
      userId: principal.userId,
      action: SAFETY_STEP_UP_ACTION,
      method: 'POST',
      path: pathname,
      targetId: targetId.toLowerCase(),
      body,
    });
    await mfaService.consumeActionStepUp({
      tenantId: principal.tenantId,
      userId: principal.userId,
      sessionDigest: principal.sessionDigest,
      intentDigest,
      stepUpToken,
      nowMs: nowMs ?? ctx.productApiCtx.nowMs(),
      txClient: txClient as Parameters<AdminMfaService['consumeActionStepUp']>[0]['txClient'],
    });
    return { ok: true, mfaGrantId: hashOpaqueToken(stepUpToken) };
  } catch (err) {
    if (err instanceof AdminMfaError) {
      return { ok: false, status: err.status, code: err.code, error: err.message };
    }
    return {
      ok: false,
      status: 403,
      code: 'STEP_UP_INVALID',
      error: 'Step-up grant verification failed.',
    };
  }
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
  if (pgCode === '23505') {
    return { status: 409, code: 'CONFLICT_DUPLICATE', error: 'Resource conflict detected; refresh and retry' };
  }
  if (pgCode === '23503') {
    return { status: 404, code: 'NOT_FOUND', error: 'Referenced resource not found in tenant' };
  }
  if (pgCode === '23514') {
    if (constraint === 'chk_safety_case_events_maker_checker') {
      return {
        status: 403,
        code: 'SELF_APPROVAL_FORBIDDEN',
        error: 'Maker-checker rule: proposer cannot decide their own safety submission',
      };
    }
    return { status: 400, code: 'VALIDATION_FAILED', error: 'Input violates schema constraints' };
  }
  if (pgCode === '22P02' || pgCode === '22007') {
    return { status: 400, code: 'VALIDATION_FAILED', error: 'Malformed identifier or timestamp' };
  }
  if (pgCode === '42501') {
    return { status: 403, code: 'FORBIDDEN', error: 'Tenant security policy denied operation' };
  }
  return { status: 500, code: 'INTERNAL_SERVER_ERROR', error: 'Unexpected safety operation failure' };
}

function mapIncidentRow(r: Record<string, unknown>, role: ProductRole) {
  const pendingProposalId = r.pending_proposal_event_id ? String(r.pending_proposal_event_id) : null;
  const pendingProposerId = r.pending_proposer_user_id ? String(r.pending_proposer_user_id) : null;
  return {
    id: String(r.id),
    tenantId: String(r.tenant_id),
    bookingId: r.booking_id ? String(r.booking_id) : null,
    reporterUserId: role === 'ADMIN' || role === 'WORKER' ? String(r.reporter_user_id) : null,
    refMasked: String(r.ref_masked),
    category: String(r.category),
    status: String(r.status),
    summary: String(r.summary),
    rowVersion: Number(r.row_version ?? 1),
    pendingProposalEventId: pendingProposalId,
    pendingProposerUserId: role === 'ADMIN' ? pendingProposerId : null,
    lastEventKind: r.last_event_kind ? String(r.last_event_kind) : null,
    createdAt: toIso(r.created_at),
    updatedAt: toIso(r.updated_at),
  };
}

function mapSosRow(r: Record<string, unknown>, role: ProductRole) {
  const ackCount = Number(r.ack_count ?? 0);
  return {
    id: String(r.id),
    tenantId: String(r.tenant_id),
    workerUserId: role === 'ADMIN' || role === 'WORKER' ? String(r.worker_user_id) : null,
    bookingId: r.booking_id ? String(r.booking_id) : null,
    coarseZone: String(r.coarse_zone),
    status: String(r.status),
    acknowledged: ackCount > 0,
    ackCount,
    ackedAt: r.acked_at ? toIso(r.acked_at) : null,
    ackReason: r.ack_reason ? String(r.ack_reason) : null,
    createdAt: toIso(r.created_at),
  };
}

function mapAppealRow(r: Record<string, unknown>, role: ProductRole) {
  return {
    id: String(r.id),
    tenantId: String(r.tenant_id),
    workerUserId: String(r.worker_user_id),
    bookingId: r.booking_id ? String(r.booking_id) : null,
    appealKind: String(r.appeal_kind),
    status: String(r.status),
    reason: String(r.reason),
    resolutionNote: r.resolution_note ? String(r.resolution_note) : null,
    rowVersion: Number(r.row_version ?? 1),
    pendingProposalEventId: r.pending_proposal_event_id ? String(r.pending_proposal_event_id) : null,
    pendingProposerUserId:
      role === 'ADMIN' && r.pending_proposer_user_id ? String(r.pending_proposer_user_id) : null,
    createdAt: toIso(r.created_at),
    updatedAt: toIso(r.updated_at),
  };
}

export async function handleSafetySosRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: SafetySosApiContext
): Promise<boolean> {
  const rawUrl = req.url ?? '/';
  const parsedUrl = new URL(rawUrl, 'http://127.0.0.1');
  const pathname = parsedUrl.pathname;
  if (!pathname.startsWith(SAFETY_PREFIX)) {
    return false;
  }

  const subPath = pathname.slice(SAFETY_PREFIX.length);
  const parts = subPath.split('/').filter(Boolean);
  const resource = parts[0] ?? '';
  const seg1 = parts[1];
  const seg2 = parts[2];
  const seg3 = parts[3];
  const method = (req.method ?? 'GET').toUpperCase();

  try {
    const principal = await resolvePrincipal(req, res, ctx);
    if (!principal) return true;

    const txOpts = {
      tenantId: principal.tenantId,
      ...(ctx.txRole ? { role: ctx.txRole } : {}),
    };

    // -------------------------------------------------------------------------
    // 1. GET /api/v1/safety/summary (4-role scoped + M3 k>=5 band-only zones)
    // -------------------------------------------------------------------------
    if (resource === 'summary' && seg1 === undefined) {
      if (method !== 'GET') {
        setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET is allowed for safety summary');
        return true;
      }
      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const summary = await withTenantTx(pool, txOpts, async (client) => {
        const profile = await loadCallerProfile(client, principal);
        if (!profile.active) {
          return null;
        }

        let incScope = 'TRUE';
        const incParams: unknown[] = [principal.tenantId];
        let sosScope = 'TRUE';
        const sosParams: unknown[] = [principal.tenantId];

        if (principal.role === 'WORKER') {
          incParams.push(principal.userId);
          incScope = `i.reporter_user_id = $${incParams.length}`;
          sosParams.push(principal.userId);
          sosScope = `s.worker_user_id = $${sosParams.length}`;
        } else if (principal.role === 'BUYER') {
          incParams.push(principal.userId, profile.propertyId);
          incScope = `i.booking_id IS NOT NULL AND EXISTS (
            SELECT 1 FROM atithi_product_v1.bookings b
             WHERE b.tenant_id = i.tenant_id AND b.id = i.booking_id
               AND (b.buyer_user_id = $2 OR ($3::uuid IS NOT NULL AND b.property_id = $3::uuid))
          )`;
          sosParams.push(principal.userId, profile.propertyId);
          sosScope = `s.booking_id IS NOT NULL AND EXISTS (
            SELECT 1 FROM atithi_product_v1.bookings b
             WHERE b.tenant_id = s.tenant_id AND b.id = s.booking_id
               AND (b.buyer_user_id = $2 OR ($3::uuid IS NOT NULL AND b.property_id = $3::uuid))
          )`;
        } else if (principal.role === 'AGENCY') {
          incParams.push(principal.userId);
          incScope = `i.booking_id IS NOT NULL AND (
            EXISTS (
              SELECT 1 FROM atithi_product_v1.worker_shift_assignments a
               WHERE a.tenant_id = i.tenant_id
                 AND a.booking_id = i.booking_id
                 AND a.agency_user_id = $2
                 AND a.worker_user_id = i.reporter_user_id
                 AND a.status IN ('ACTIVE', 'CONFIRMED')
            ) OR EXISTS (
              SELECT 1 FROM atithi_product_v1.assignments a
              JOIN atithi_product_v1.workers w ON w.tenant_id = a.tenant_id AND w.id = a.worker_id
               WHERE a.tenant_id = i.tenant_id
                 AND a.booking_id = i.booking_id
                 AND w.agency_id = $2
                 AND w.user_id = i.reporter_user_id
                 AND a.status = 'ACCEPTED'
            )
          )`;
          sosParams.push(principal.userId);
          sosScope = `s.booking_id IS NOT NULL AND (
            EXISTS (
              SELECT 1 FROM atithi_product_v1.worker_shift_assignments a
               WHERE a.tenant_id = s.tenant_id
                 AND a.booking_id = s.booking_id
                 AND a.agency_user_id = $2
                 AND a.worker_user_id = s.worker_user_id
                 AND a.status IN ('ACTIVE', 'CONFIRMED')
            ) OR EXISTS (
              SELECT 1 FROM atithi_product_v1.assignments a
              JOIN atithi_product_v1.workers w ON w.tenant_id = a.tenant_id AND w.id = a.worker_id
               WHERE a.tenant_id = s.tenant_id
                 AND a.booking_id = s.booking_id
                 AND w.agency_id = $2
                 AND w.user_id = s.worker_user_id
                 AND a.status = 'ACCEPTED'
            )
          )`;
        }

        const incStats = await client.query(
          `SELECT
             COUNT(*) FILTER (WHERE i.status = 'OPEN')::int AS open_cnt,
             COUNT(*) FILTER (WHERE i.status = 'UNDER_REVIEW')::int AS review_cnt,
             COUNT(*) FILTER (WHERE i.status = 'CLOSED')::int AS closed_cnt
           FROM atithi_product_v1.incident_reports i
          WHERE i.tenant_id = $1 AND ${incScope}`,
          incParams
        );

        const sosStats = await client.query(
          `SELECT
             COUNT(*)::int AS total_cnt,
             COUNT(*) FILTER (WHERE EXISTS (
               SELECT 1 FROM atithi_product_v1.safety_case_events e
                WHERE e.tenant_id = s.tenant_id AND e.sos_id = s.id AND e.event_kind = 'SOS_ACKED'
             ))::int AS acked_cnt
           FROM atithi_product_v1.sos_events s
          WHERE s.tenant_id = $1 AND ${sosScope}`,
          sosParams
        );

        let openAppeals = 0;
        if (principal.role === 'WORKER' || principal.role === 'ADMIN') {
          const apRes = await client.query(
            `SELECT COUNT(*) FILTER (WHERE status IN ('SUBMITTED', 'UNDER_REVIEW'))::int AS open_cnt
               FROM atithi_product_v1.worker_appeals
              WHERE tenant_id = $1
                AND ($2::uuid IS NULL OR worker_user_id = $2::uuid)`,
            [principal.tenantId, principal.role === 'WORKER' ? principal.userId : null]
          );
          openAppeals = Number((apRes.rows[0] as { open_cnt?: unknown } | undefined)?.open_cnt ?? 0);
        }

        let poshAcknowledged: boolean | null = null;
        if (principal.role === 'WORKER') {
          const pRes = await client.query(
            `SELECT 1 FROM atithi_product_v1.posh_acknowledgements
              WHERE tenant_id = $1 AND worker_user_id = $2
              LIMIT 1`,
            [principal.tenantId, principal.userId]
          );
          poshAcknowledged = pRes.rows.length > 0;
        }

        const dpdpRes = await client.query(
          `SELECT COUNT(*) FILTER (WHERE status IN ('REQUESTED', 'VERIFIED'))::int AS pending_cnt
             FROM atithi_product_v1.dpdp_requests
            WHERE tenant_id = $1
              AND ($2::uuid IS NULL OR requester_user_id = $2::uuid)`,
          [principal.tenantId, principal.role === 'ADMIN' ? null : principal.userId]
        );

        let zoneSupplyBands: Array<{ zoneCode: string; band: SafetyZoneBand; suppressed: boolean }> = [];
        if (principal.role !== 'WORKER') {
          let zRes: { rows: Array<Record<string, unknown>> };
          if (principal.role === 'BUYER') {
            zRes = await client.query(
              `SELECT
                 vgc.zone_code,
                 COUNT(DISTINCT wsa.worker_user_id)::int AS raw_worker_count
                FROM atithi_product_v1.venue_geofence_configs vgc
                JOIN atithi_product_v1.users vu
                  ON vu.tenant_id = vgc.tenant_id AND vu.id = vgc.buyer_user_id
                LEFT JOIN atithi_product_v1.bookings b
                  ON b.tenant_id = vgc.tenant_id
                 AND (
                   b.venue_config_id = vgc.id
                   OR (
                     b.venue_config_id IS NULL
                     AND (
                       (vgc.property_id IS NOT NULL AND b.property_id = vgc.property_id)
                       OR (vgc.property_id IS NULL AND vu.property_id IS NOT NULL AND b.property_id = vu.property_id)
                       OR (vgc.property_id IS NULL AND vu.property_id IS NULL AND b.buyer_user_id = vgc.buyer_user_id)
                     )
                   )
                 )
                LEFT JOIN atithi_product_v1.worker_shift_assignments wsa
                  ON wsa.tenant_id = b.tenant_id
                 AND wsa.booking_id = b.id
                 AND wsa.status IN ('ACTIVE', 'CONFIRMED')
               WHERE vgc.tenant_id = $1
                 AND vgc.active = true
                 AND (
                   ($3::uuid IS NOT NULL AND COALESCE(vgc.property_id, vu.property_id) = $3::uuid)
                   OR ($3::uuid IS NULL AND vgc.buyer_user_id = $2)
                 )
               GROUP BY vgc.zone_code
               ORDER BY vgc.zone_code ASC
               LIMIT 50`,
              [principal.tenantId, principal.userId, profile.propertyId]
            );
          } else if (principal.role === 'AGENCY') {
            zRes = await client.query(
              `SELECT
                 vgc.zone_code,
                 COUNT(DISTINCT wsa.worker_user_id)::int AS raw_worker_count
                FROM atithi_product_v1.venue_geofence_configs vgc
                JOIN atithi_product_v1.bookings b
                  ON b.tenant_id = vgc.tenant_id
                 AND (
                   b.venue_config_id = vgc.id
                   OR (
                     b.venue_config_id IS NULL
                     AND (
                       (vgc.property_id IS NOT NULL AND b.property_id = vgc.property_id)
                       OR (vgc.property_id IS NULL AND b.buyer_user_id = vgc.buyer_user_id)
                     )
                   )
                 )
                JOIN atithi_product_v1.worker_shift_assignments wsa
                  ON wsa.tenant_id = b.tenant_id
                 AND wsa.booking_id = b.id
                 AND wsa.agency_user_id = $2
                 AND wsa.status IN ('ACTIVE', 'CONFIRMED')
               WHERE vgc.tenant_id = $1
                 AND vgc.active = true
               GROUP BY vgc.zone_code
               ORDER BY vgc.zone_code ASC
               LIMIT 50`,
              [principal.tenantId, principal.userId]
            );
          } else {
            zRes = await client.query(
              `SELECT
                 vgc.zone_code,
                 COUNT(DISTINCT wsa.worker_user_id)::int AS raw_worker_count
                FROM atithi_product_v1.venue_geofence_configs vgc
                LEFT JOIN atithi_product_v1.bookings b
                  ON b.tenant_id = vgc.tenant_id
                 AND (
                   b.venue_config_id = vgc.id
                   OR (
                     b.venue_config_id IS NULL
                     AND (
                       (vgc.property_id IS NOT NULL AND b.property_id = vgc.property_id)
                       OR (vgc.property_id IS NULL AND b.buyer_user_id = vgc.buyer_user_id)
                     )
                   )
                 )
                LEFT JOIN atithi_product_v1.worker_shift_assignments wsa
                  ON wsa.tenant_id = b.tenant_id
                 AND wsa.booking_id = b.id
                 AND wsa.status IN ('ACTIVE', 'CONFIRMED')
               WHERE vgc.tenant_id = $1 AND vgc.active = true
               GROUP BY vgc.zone_code
               ORDER BY vgc.zone_code ASC
               LIMIT 50`,
              [principal.tenantId]
            );
          }
          zoneSupplyBands = zRes.rows.map((row) => {
            const parsedCount =
              row.raw_worker_count === null || row.raw_worker_count === undefined
                ? null
                : Number(row.raw_worker_count);
            const rawCount = parsedCount !== null && parsedCount > 0 ? parsedCount : null;
            const bucket = summarizeSafetyZoneBand(rawCount);
            return {
              zoneCode: String(row.zone_code),
              band: bucket.band,
              suppressed: bucket.suppressed,
            };
          });
        }

        const openIncidentsRaw = Number((incStats.rows[0] as { open_cnt?: unknown } | undefined)?.open_cnt ?? 0);
        const underReviewIncidentsRaw = Number((incStats.rows[0] as { review_cnt?: unknown } | undefined)?.review_cnt ?? 0);
        const closedIncidentsRaw = Number((incStats.rows[0] as { closed_cnt?: unknown } | undefined)?.closed_cnt ?? 0);
        const totalSosRaw = Number((sosStats.rows[0] as { total_cnt?: unknown } | undefined)?.total_cnt ?? 0);
        const ackedSosRaw = Number((sosStats.rows[0] as { acked_cnt?: unknown } | undefined)?.acked_cnt ?? 0);
        const unackedSosRaw = Math.max(0, totalSosRaw - ackedSosRaw);
        const pendingDpdpRequestsRaw = Number((dpdpRes.rows[0] as { pending_cnt?: unknown } | undefined)?.pending_cnt ?? 0);

        const suppressBelowK = (count: number): number | null =>
          count >= K_ANONYMITY_MIN_K ? count : null;

        const [openIncCell, underReviewIncCell, closedIncCell] =
          applyComplementarySuppressionGroup(
            [openIncidentsRaw, underReviewIncidentsRaw, closedIncidentsRaw],
            K_ANONYMITY_MIN_K
          );
        const [ackedSosCell, unackedSosCell, totalSosCell] =
          applyComplementarySuppressionGroup(
            [ackedSosRaw, unackedSosRaw, totalSosRaw],
            K_ANONYMITY_MIN_K
          );

        return {
          role: principal.role,
          zeroWorkerFee: true as const,
          exactGpsExposed: false as const,
          rawPiiExposed: false as const,
          minK: K_ANONYMITY_MIN_K,
          openIncidents: openIncCell.count,
          underReviewIncidents: underReviewIncCell.count,
          closedIncidents: closedIncCell.count,
          totalSos: totalSosCell.count,
          ackedSos: ackedSosCell.count,
          unackedSos: unackedSosCell.count,
          openAppeals: suppressBelowK(openAppeals),
          pendingDpdpRequests: suppressBelowK(pendingDpdpRequestsRaw),
          cohortBands: {
            openIncidents: openIncCell.band,
            underReviewIncidents: underReviewIncCell.band,
            closedIncidents: closedIncCell.band,
            totalSos: totalSosCell.band,
            ackedSos: ackedSosCell.band,
            unackedSos: unackedSosCell.band,
            openAppeals: applyKAnonymityBucket(openAppeals, K_ANONYMITY_MIN_K),
            pendingDpdpRequests: applyKAnonymityBucket(pendingDpdpRequestsRaw, K_ANONYMITY_MIN_K),
          },
          poshAcknowledged,
          zoneSupplyBands,
        };
      });

      if (!summary) {
        sendErr(res, 403, 'FORBIDDEN', 'Account is inactive');
        return true;
      }
      sendOk(res, 200, { summary });
      return true;
    }

    // -------------------------------------------------------------------------
    // 2. Incidents: GET/POST /api/v1/safety/incidents + /:id/propose + /:id/decide
    // -------------------------------------------------------------------------
    if (resource === 'incidents' && seg1 === undefined) {
      if (method === 'GET') {
        const keyset = parseKeysetParams(parsedUrl.searchParams, INCIDENT_SORT_ALLOWLIST, 'createdAt');
        if (!keyset.ok) {
          sendErr(res, 400, keyset.code, keyset.error);
          return true;
        }
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const out = await runKeysetQuery(keyset.params.cursor !== null, () =>
          withTenantTx(pool, txOpts, async (client) => {
            const profile = await loadCallerProfile(client, principal);
            if (!profile.active) return { forbidden: true as const, rows: [] as Array<Record<string, unknown>> };
            const params: unknown[] = [principal.tenantId];
            let scopeSql = 'TRUE';
            if (principal.role === 'WORKER') {
              params.push(principal.userId);
              scopeSql = `i.reporter_user_id = $${params.length}`;
            } else if (principal.role === 'BUYER') {
              params.push(principal.userId, profile.propertyId);
              scopeSql = `i.booking_id IS NOT NULL AND EXISTS (
                SELECT 1 FROM atithi_product_v1.bookings b
                 WHERE b.tenant_id = i.tenant_id AND b.id = i.booking_id
                   AND (b.buyer_user_id = $2 OR ($3::uuid IS NOT NULL AND b.property_id = $3::uuid))
              )`;
            } else if (principal.role === 'AGENCY') {
              params.push(principal.userId);
              scopeSql = `i.booking_id IS NOT NULL AND (
                EXISTS (
                  SELECT 1 FROM atithi_product_v1.worker_shift_assignments a
                   WHERE a.tenant_id = i.tenant_id
                     AND a.booking_id = i.booking_id
                     AND a.agency_user_id = $2
                     AND a.worker_user_id = i.reporter_user_id
                     AND a.status IN ('ACTIVE', 'CONFIRMED')
                ) OR EXISTS (
                  SELECT 1 FROM atithi_product_v1.assignments a
                  JOIN atithi_product_v1.workers w ON w.tenant_id = a.tenant_id AND w.id = a.worker_id
                   WHERE a.tenant_id = i.tenant_id
                     AND a.booking_id = i.booking_id
                     AND w.agency_id = $2
                     AND w.user_id = i.reporter_user_id
                     AND a.status = 'ACCEPTED'
                )
              )`;
            }
            const ks = buildKeysetClause(keyset.params, 'i.id', params.length + 1);
            params.push(...ks.values, keyset.params.limit + 1);
            const q = await client.query(
              `SELECT i.id, i.tenant_id, i.booking_id, i.reporter_user_id, i.ref_masked,
                      i.category, i.status, i.summary, i.row_version,
                      i.created_at, i.created_at::text AS created_at_cursor, i.updated_at,
                      (SELECT e.id FROM atithi_product_v1.safety_case_events e
                        WHERE e.tenant_id = i.tenant_id AND e.incident_id = i.id
                          AND e.event_kind = 'PROPOSAL_SUBMITTED'
                          AND (e.mfa_grant_id IS NULL OR e.mfa_grant_id = 'case_rv:' || lpad(i.row_version::text, 10, '0'))
                        ORDER BY
                          CASE
                            WHEN e.mfa_grant_id ~ '^case_rv:[0-9]{1,12}$'
                              THEN substring(e.mfa_grant_id FROM 9)::bigint
                            ELSE 0
                          END DESC,
                          e.created_at DESC,
                          e.id DESC LIMIT 1) AS pending_proposal_event_id,
                      (SELECT e.actor_user_id FROM atithi_product_v1.safety_case_events e
                        WHERE e.tenant_id = i.tenant_id AND e.incident_id = i.id
                          AND e.event_kind = 'PROPOSAL_SUBMITTED'
                          AND (e.mfa_grant_id IS NULL OR e.mfa_grant_id = 'case_rv:' || lpad(i.row_version::text, 10, '0'))
                        ORDER BY
                          CASE
                            WHEN e.mfa_grant_id ~ '^case_rv:[0-9]{1,12}$'
                              THEN substring(e.mfa_grant_id FROM 9)::bigint
                            ELSE 0
                          END DESC,
                          e.created_at DESC,
                          e.id DESC LIMIT 1) AS pending_proposer_user_id,
                      (SELECT e.event_kind FROM atithi_product_v1.safety_case_events e
                        WHERE e.tenant_id = i.tenant_id AND e.incident_id = i.id
                        ORDER BY
                          CASE
                            WHEN e.mfa_grant_id ~ '^case_rv:[0-9]{1,12}$'
                              THEN substring(e.mfa_grant_id FROM 9)::bigint
                            ELSE 0
                          END DESC,
                          e.created_at DESC,
                          e.id DESC LIMIT 1) AS last_event_kind
                 FROM atithi_product_v1.incident_reports i
                WHERE i.tenant_id = $1
                  AND ${scopeSql}
                  AND ${ks.predicateSql}
                ${ks.orderBySql}
                LIMIT $${params.length}`,
              params
            );
            return { forbidden: false as const, rows: q.rows as Array<Record<string, unknown>> };
          })
        );

        if (out.forbidden) {
          sendErr(res, 403, 'FORBIDDEN', 'Account is inactive');
          return true;
        }
        const hasMore = out.rows.length > keyset.params.limit;
        const page = hasMore ? out.rows.slice(0, keyset.params.limit) : out.rows;
        const nextCursor = hasMore
          ? encodeKeysetCursor(
              keyset.params.sortKey,
              String(page[page.length - 1][keyset.params.sortKey === 'createdAt' ? 'created_at_cursor' : 'status']),
              String(page[page.length - 1].id)
            )
          : null;
        sendOk(res, 200, {
          items: page.map((r) => mapIncidentRow(r, principal.role)),
          nextCursor,
        });
        return true;
      }

      if (method === 'POST') {
        const bodyRes = await readJsonBody(req);
        if (!bodyRes.ok) {
          sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
          return true;
        }
        const parsed = incidentCreateSchema.safeParse(bodyRes.value);
        if (!parsed.success) {
          sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid incident report payload');
          return true;
        }
        const cleanSummary = validateSafeSafetyText(parsed.data.summary, 3, 300);
        if (!cleanSummary.ok) {
          sendErr(res, 400, cleanSummary.code, cleanSummary.error);
          return true;
        }
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const txOut = await withTenantTx(pool, txOpts, async (client) => {
          const bookingId = parsed.data.bookingId ? parsed.data.bookingId.toLowerCase() : null;
          const existing = await client.query(
            `SELECT id, tenant_id, booking_id, reporter_user_id, ref_masked, category, status, summary, row_version, created_at, updated_at
               FROM atithi_product_v1.incident_reports
              WHERE tenant_id = $1 AND idempotency_key = $2
              LIMIT 1`,
            [principal.tenantId, parsed.data.idempotencyKey]
          );
          if (existing.rows.length > 0) {
            const row = existing.rows[0] as Record<string, unknown>;
            if (String(row.reporter_user_id).toLowerCase() !== principal.userId) {
              return { kind: 'conflict' as const };
            }
            return { kind: 'replayed' as const, row };
          }
          if (bookingId) {
            const access = await verifySafetyBookingAccess(client, principal, bookingId);
            if (access === 'not_found') return { kind: 'booking_not_found' as const };
            if (access === 'forbidden') return { kind: 'booking_forbidden' as const };
          }
          const incidentId = crypto.randomUUID();
          const ins = await client.query(
            `INSERT INTO atithi_product_v1.incident_reports
               (id, tenant_id, booking_id, reporter_user_id, ref_masked, category, status, summary, idempotency_key, row_version)
             VALUES ($1, $2, $3, $4, $5, $6, 'OPEN', $7, $8, 1)
             RETURNING id, tenant_id, booking_id, reporter_user_id, ref_masked, category, status, summary, row_version, created_at, updated_at`,
            [
              incidentId,
              principal.tenantId,
              bookingId,
              principal.userId,
              parsed.data.refMasked,
              parsed.data.category,
              cleanSummary.text,
              parsed.data.idempotencyKey,
            ]
          );
          await client.query(
            `INSERT INTO atithi_product_v1.safety_case_events
               (tenant_id, id, incident_id, actor_user_id, event_kind, reason)
             VALUES ($1, $2, $3, $4, 'REPORTED', $5)`,
            [principal.tenantId, crypto.randomUUID(), incidentId, principal.userId, cleanSummary.text]
          );
          return { kind: 'created' as const, row: ins.rows[0] as Record<string, unknown> };
        });

        if (txOut.kind === 'conflict') {
          sendErr(res, 409, 'IDEMPOTENCY_CONFLICT', 'Idempotency key is already in use by another account');
          return true;
        }
        if (txOut.kind === 'booking_not_found') {
          sendErr(res, 404, 'BOOKING_NOT_FOUND', 'Referenced booking not found in tenant');
          return true;
        }
        if (txOut.kind === 'booking_forbidden') {
          sendErr(res, 403, 'FORBIDDEN', 'Not authorized to report an incident for this booking');
          return true;
        }
        const replayed = txOut.kind === 'replayed';
        sendOk(res, replayed ? 200 : 201, {
          incident: mapIncidentRow(txOut.row, principal.role),
          replayed,
        });
        return true;
      }

      setMethodAllowHeader(res, ['GET', 'POST']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }

    if (resource === 'incidents' && seg1 !== undefined && (seg2 === 'propose' || seg2 === 'decide') && seg3 === undefined) {
      if (method !== 'POST') {
        setMethodAllowHeader(res, ['POST']); // RFC 9110 15.5.6
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only POST is allowed');
        return true;
      }
      if (principal.role !== 'ADMIN') {
        sendErr(res, 403, 'FORBIDDEN', 'Only ADMIN may propose or commit incident closure decisions');
        return true;
      }
      const incidentId = safeDecodeUuid(seg1);
      if (!incidentId) {
        sendErr(res, 400, 'INVALID_ID', 'Invalid incident identifier');
        return true;
      }
      const bodyRes = await readJsonBody(req);
      if (!bodyRes.ok) {
        sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
        return true;
      }
      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      if (seg2 === 'propose') {
        const parsed = proposeSchema.safeParse(bodyRes.value);
        if (!parsed.success) {
          sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid incident proposal payload');
          return true;
        }
        const cleanReason = validateSafeSafetyText(parsed.data.reason, 5, 300);
        if (!cleanReason.ok) {
          sendErr(res, 400, cleanReason.code, cleanReason.error);
          return true;
        }

        const out = await withTenantTx(pool, txOpts, async (client) => {
          const cur = await client.query(
            `SELECT id, status, row_version FROM atithi_product_v1.incident_reports
              WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
            [principal.tenantId, incidentId]
          );
          if (cur.rows.length === 0) return { kind: 'not_found' as const };
          const row = cur.rows[0] as Record<string, unknown>;
          if (String(row.status) === 'CLOSED') return { kind: 'closed' as const };
          if (Number(row.row_version) !== parsed.data.expectedRowVersion) {
            return { kind: 'conflict' as const };
          }
          const upd = await client.query(
            `UPDATE atithi_product_v1.incident_reports
                SET status = 'UNDER_REVIEW',
                    row_version = row_version + 1,
                    updated_at = now()
              WHERE tenant_id = $1 AND id = $2 AND row_version = $3
              RETURNING id, tenant_id, booking_id, reporter_user_id, ref_masked, category, status, summary, row_version, created_at, updated_at`,
            [principal.tenantId, incidentId, parsed.data.expectedRowVersion]
          );
          if (upd.rows.length === 0) return { kind: 'conflict' as const };
          const proposalEventId = crypto.randomUUID();
          const updatedRow = upd.rows[0] as Record<string, unknown>;
          const proposalVersionTag = `case_rv:${String(Math.max(1, Math.trunc(Number(updatedRow.row_version)))).padStart(10, '0')}`;
          await client.query(
            `INSERT INTO atithi_product_v1.safety_case_events
               (tenant_id, id, incident_id, actor_user_id, event_kind, reason, mfa_grant_id)
             VALUES ($1, $2, $3, $4, 'PROPOSAL_SUBMITTED', $5, $6)`,
            [principal.tenantId, proposalEventId, incidentId, principal.userId, cleanReason.text, proposalVersionTag]
          );
          return { kind: 'ok' as const, proposalEventId, row: updatedRow };
        });

        if (out.kind === 'not_found') {
          sendErr(res, 404, 'NOT_FOUND', 'Incident not found');
          return true;
        }
        if (out.kind === 'closed') {
          sendErr(res, 409, 'CASE_CLOSED', 'Incident is already closed');
          return true;
        }
        if (out.kind === 'conflict') {
          sendErr(res, 409, 'VERSION_CONFLICT', 'Incident was modified concurrently; refresh and retry');
          return true;
        }
        sendOk(res, 200, {
          proposalEventId: out.proposalEventId,
          proposerUserId: principal.userId,
          incident: mapIncidentRow(out.row, principal.role),
        });
        return true;
      }

      // seg2 === 'decide' (ADMIN terminal close -> requires Maker!=Checker + 5-min MFA step-up)
      const parsed = incidentDecideSchema.safeParse(bodyRes.value);
      if (!parsed.success) {
        sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid incident terminal decision payload');
        return true;
      }
      const cleanReason = validateSafeSafetyText(parsed.data.reason, 5, 300);
      if (!cleanReason.ok) {
        sendErr(res, 400, cleanReason.code, cleanReason.error);
        return true;
      }

      let out:
        | { kind: 'ok'; decisionEventId: string; mfaGrantId: string | null; row: Record<string, unknown> }
        | { kind: 'err'; status: number; code: string; error: string };
      try {
        out = await withTenantTx(pool, txOpts, async (client) => {
          const cur = await client.query(
            `SELECT id, status, row_version FROM atithi_product_v1.incident_reports
              WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
            [principal.tenantId, incidentId]
          );
          if (cur.rows.length === 0) {
            return { kind: 'err' as const, status: 404, code: 'NOT_FOUND', error: 'Incident not found' };
          }
          const inc = cur.rows[0] as Record<string, unknown>;
          if (String(inc.status) === 'CLOSED') {
            return { kind: 'err' as const, status: 409, code: 'CASE_CLOSED', error: 'Incident is already closed' };
          }
          if (Number(inc.row_version) !== parsed.data.expectedRowVersion) {
            return {
              kind: 'err' as const,
              status: 409,
              code: 'VERSION_CONFLICT',
              error: 'Incident was modified concurrently; refresh and retry',
            };
          }

          const latestPropQ = await client.query(
            `SELECT id, actor_user_id, mfa_grant_id FROM atithi_product_v1.safety_case_events
              WHERE tenant_id = $1
                AND incident_id = $2
                AND event_kind = 'PROPOSAL_SUBMITTED'
              ORDER BY
                CASE
                  WHEN mfa_grant_id ~ '^case_rv:[0-9]{1,12}$'
                    THEN substring(mfa_grant_id FROM 9)::bigint
                  ELSE 0
                END DESC,
                created_at DESC,
                id DESC
              LIMIT 1`,
            [principal.tenantId, incidentId]
          );
          if (latestPropQ.rows.length === 0) {
            return {
              kind: 'err' as const,
              status: 404,
              code: 'PROPOSAL_NOT_FOUND',
              error: 'Matching safety proposal event not found',
            };
          }
          const latestProp = latestPropQ.rows[0] as {
            id: unknown;
            actor_user_id: unknown;
            mfa_grant_id?: unknown;
          };
          const propVersionMatch =
            typeof latestProp.mfa_grant_id === 'string'
              ? /^case_rv:(\d{1,12})$/.exec(latestProp.mfa_grant_id.trim())
              : null;
          if (propVersionMatch) {
            const boundVersion = Number(propVersionMatch[1]);
            if (boundVersion !== Number(inc.row_version)) {
              return {
                kind: 'err' as const,
                status: 409,
                code: 'PROPOSAL_SUPERSEDED',
                error: 'Latest proposal is not bound to the current case version; submit a fresh proposal',
              };
            }
          }
          const requestedPropId = parsed.data.proposalEventId.toLowerCase();
          if (String(latestProp.id).toLowerCase() !== requestedPropId) {
            const priorPropQ = await client.query(
              `SELECT id FROM atithi_product_v1.safety_case_events
                WHERE tenant_id = $1
                  AND id = $2
                  AND incident_id = $3
                  AND event_kind = 'PROPOSAL_SUBMITTED'
                LIMIT 1`,
              [principal.tenantId, requestedPropId, incidentId]
            );
            if (priorPropQ.rows.length > 0) {
              return {
                kind: 'err' as const,
                status: 409,
                code: 'PROPOSAL_SUPERSEDED',
                error: 'This proposal was superseded by a newer proposal; refresh and decide the latest proposal',
              };
            }
            return {
              kind: 'err' as const,
              status: 404,
              code: 'PROPOSAL_NOT_FOUND',
              error: 'Matching safety proposal event not found',
            };
          }
          const proposerUserId = String(latestProp.actor_user_id).toLowerCase();
          if (proposerUserId === principal.userId) {
            return {
              kind: 'err' as const,
              status: 403,
              code: 'SELF_APPROVAL_FORBIDDEN',
              error: 'Maker-checker rule: proposer cannot decide their own safety submission',
            };
          }

          const decideIntentBody = {
            decision: parsed.data.decision,
            expectedRowVersion: parsed.data.expectedRowVersion,
            proposalEventId: requestedPropId,
            reason: bodyRes.value.reason,
          };
          const mfaRes = await verifyAndConsumeAdminMfaStepUp(
            req,
            ctx,
            principal,
            incidentId,
            pathname,
            decideIntentBody,
            client
          );
          if (!mfaRes.ok) {
            return { kind: 'err' as const, status: mfaRes.status, code: mfaRes.code, error: mfaRes.error };
          }

          const upd = await client.query(
            `UPDATE atithi_product_v1.incident_reports
                SET status = 'CLOSED',
                    row_version = row_version + 1,
                    updated_at = now()
              WHERE tenant_id = $1 AND id = $2 AND row_version = $3
              RETURNING id, tenant_id, booking_id, reporter_user_id, ref_masked, category, status, summary, row_version, created_at, updated_at`,
            [principal.tenantId, incidentId, parsed.data.expectedRowVersion]
          );
          if (upd.rows.length === 0) {
            throw new SafetyRollbackSignal(409, 'VERSION_CONFLICT', 'Incident was modified concurrently; refresh and retry');
          }

          const decisionEventId = crypto.randomUUID();
          await client.query(
            `INSERT INTO atithi_product_v1.safety_case_events
               (tenant_id, id, incident_id, proposal_event_id, proposer_user_id, actor_user_id, event_kind, reason, mfa_grant_id)
             VALUES ($1, $2, $3, $4, $5, $6, 'DECISION_COMMITTED', $7, $8)`,
            [
              principal.tenantId,
              decisionEventId,
              incidentId,
              parsed.data.proposalEventId.toLowerCase(),
              proposerUserId,
              principal.userId,
              cleanReason.text,
              mfaRes.mfaGrantId,
            ]
          );
          return {
            kind: 'ok' as const,
            decisionEventId,
            mfaGrantId: mfaRes.mfaGrantId,
            row: upd.rows[0] as Record<string, unknown>,
          };
        });
      } catch (err) {
        if (err instanceof SafetyRollbackSignal) {
          sendErr(res, err.failure.status, err.failure.code, err.failure.error);
          return true;
        }
        throw err;
      }

      if (out.kind === 'err') {
        sendErr(res, out.status, out.code, out.error);
        return true;
      }
      sendOk(res, 200, {
        decisionEventId: out.decisionEventId,
        mfaGrantId: out.mfaGrantId,
        incident: mapIncidentRow(out.row, principal.role),
      });
      return true;
    }

    // -------------------------------------------------------------------------
    // 3. SOS: GET/POST /api/v1/safety/sos + POST /api/v1/safety/sos/:id/ack (NO MFA!)
    // -------------------------------------------------------------------------
    if (resource === 'sos' && seg1 === undefined) {
      if (method === 'GET') {
        const keyset = parseKeysetParams(parsedUrl.searchParams, SOS_SORT_ALLOWLIST, 'createdAt');
        if (!keyset.ok) {
          sendErr(res, 400, keyset.code, keyset.error);
          return true;
        }
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const out = await runKeysetQuery(keyset.params.cursor !== null, () =>
          withTenantTx(pool, txOpts, async (client) => {
            const profile = await loadCallerProfile(client, principal);
            if (!profile.active) return { forbidden: true as const, rows: [] as Array<Record<string, unknown>> };
            const params: unknown[] = [principal.tenantId];
            let scopeSql = 'TRUE';
            if (principal.role === 'WORKER') {
              params.push(principal.userId);
              scopeSql = `s.worker_user_id = $${params.length}`;
            } else if (principal.role === 'BUYER') {
              params.push(principal.userId, profile.propertyId);
              scopeSql = `s.booking_id IS NOT NULL AND EXISTS (
                SELECT 1 FROM atithi_product_v1.bookings b
                 WHERE b.tenant_id = s.tenant_id AND b.id = s.booking_id
                   AND (b.buyer_user_id = $2 OR ($3::uuid IS NOT NULL AND b.property_id = $3::uuid))
              )`;
            } else if (principal.role === 'AGENCY') {
              params.push(principal.userId);
              scopeSql = `s.booking_id IS NOT NULL AND (
                EXISTS (
                  SELECT 1 FROM atithi_product_v1.worker_shift_assignments a
                   WHERE a.tenant_id = s.tenant_id
                     AND a.booking_id = s.booking_id
                     AND a.agency_user_id = $2
                     AND a.worker_user_id = s.worker_user_id
                     AND a.status IN ('ACTIVE', 'CONFIRMED')
                ) OR EXISTS (
                  SELECT 1 FROM atithi_product_v1.assignments a
                  JOIN atithi_product_v1.workers w ON w.tenant_id = a.tenant_id AND w.id = a.worker_id
                   WHERE a.tenant_id = s.tenant_id
                     AND a.booking_id = s.booking_id
                     AND w.agency_id = $2
                     AND w.user_id = s.worker_user_id
                     AND a.status = 'ACCEPTED'
                )
              )`;
            }
            const ks = buildKeysetClause(keyset.params, 's.id', params.length + 1);
            params.push(...ks.values, keyset.params.limit + 1);
            const q = await client.query(
              `SELECT s.id, s.tenant_id, s.worker_user_id, s.booking_id, s.coarse_zone, s.status,
                      s.created_at, s.created_at::text AS created_at_cursor,
                      (SELECT COUNT(*)::int FROM atithi_product_v1.safety_case_events e
                        WHERE e.tenant_id = s.tenant_id AND e.sos_id = s.id
                          AND e.event_kind = 'SOS_ACKED') AS ack_count,
                      (SELECT e.created_at FROM atithi_product_v1.safety_case_events e
                        WHERE e.tenant_id = s.tenant_id AND e.sos_id = s.id
                          AND e.event_kind = 'SOS_ACKED'
                        ORDER BY e.created_at DESC, e.id DESC LIMIT 1) AS acked_at,
                      (SELECT e.reason FROM atithi_product_v1.safety_case_events e
                        WHERE e.tenant_id = s.tenant_id AND e.sos_id = s.id
                          AND e.event_kind = 'SOS_ACKED'
                        ORDER BY e.created_at DESC, e.id DESC LIMIT 1) AS ack_reason
                 FROM atithi_product_v1.sos_events s
                WHERE s.tenant_id = $1
                  AND ${scopeSql}
                  AND ${ks.predicateSql}
                ${ks.orderBySql}
                LIMIT $${params.length}`,
              params
            );
            return { forbidden: false as const, rows: q.rows as Array<Record<string, unknown>> };
          })
        );

        if (out.forbidden) {
          sendErr(res, 403, 'FORBIDDEN', 'Account is inactive');
          return true;
        }
        const hasMore = out.rows.length > keyset.params.limit;
        const page = hasMore ? out.rows.slice(0, keyset.params.limit) : out.rows;
        const nextCursor = hasMore
          ? encodeKeysetCursor(
              keyset.params.sortKey,
              String(page[page.length - 1][keyset.params.sortKey === 'createdAt' ? 'created_at_cursor' : 'status']),
              String(page[page.length - 1].id)
            )
          : null;
        sendOk(res, 200, { items: page.map((r) => mapSosRow(r, principal.role)), nextCursor });
        return true;
      }

      if (method === 'POST') {
        if (principal.role !== 'WORKER') {
          sendErr(res, 403, 'FORBIDDEN', 'Only workers can trigger SOS alerts');
          return true;
        }
        const bodyRes = await readJsonBody(req);
        if (!bodyRes.ok) {
          sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
          return true;
        }
        const parsed = sosCreateSchema.safeParse(bodyRes.value);
        if (!parsed.success) {
          sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid SOS payload');
          return true;
        }
        const cleanZone = validateSafeSafetyText(parsed.data.coarseZone, 2, 64);
        if (!cleanZone.ok) {
          sendErr(res, 400, 'INVALID_COARSE_ZONE', 'Coarse zone must not contain raw PII or exact GPS coordinates');
          return true;
        }
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const txOut = await withTenantTx(pool, txOpts, async (client) => {
          const bookingId = parsed.data.bookingId ? parsed.data.bookingId.toLowerCase() : null;
          const existing = await client.query(
            `SELECT id, tenant_id, worker_user_id, booking_id, coarse_zone, status, created_at
               FROM atithi_product_v1.sos_events
              WHERE tenant_id = $1 AND idempotency_key = $2
              LIMIT 1`,
            [principal.tenantId, parsed.data.idempotencyKey]
          );
          if (existing.rows.length > 0) {
            const row = existing.rows[0] as Record<string, unknown>;
            if (String(row.worker_user_id).toLowerCase() !== principal.userId) {
              return { kind: 'conflict' as const };
            }
            return { kind: 'replayed' as const, row };
          }
          if (bookingId) {
            const access = await verifySafetyBookingAccess(client, principal, bookingId);
            if (access === 'not_found') return { kind: 'booking_not_found' as const };
            if (access === 'forbidden') return { kind: 'booking_forbidden' as const };
          }
          const ins = await client.query(
            `INSERT INTO atithi_product_v1.sos_events
               (id, tenant_id, worker_user_id, booking_id, coarse_zone, status, idempotency_key)
             VALUES ($1, $2, $3, $4, $5, 'TRIGGERED', $6)
             RETURNING id, tenant_id, worker_user_id, booking_id, coarse_zone, status, created_at`,
            [
              crypto.randomUUID(),
              principal.tenantId,
              principal.userId,
              bookingId,
              cleanZone.text,
              parsed.data.idempotencyKey,
            ]
          );
          return { kind: 'created' as const, row: ins.rows[0] as Record<string, unknown> };
        });

        if (txOut.kind === 'conflict') {
          sendErr(res, 409, 'IDEMPOTENCY_CONFLICT', 'Idempotency key is already in use by another account');
          return true;
        }
        if (txOut.kind === 'booking_not_found') {
          sendErr(res, 404, 'BOOKING_NOT_FOUND', 'Referenced booking not found in tenant');
          return true;
        }
        if (txOut.kind === 'booking_forbidden') {
          sendErr(res, 403, 'FORBIDDEN', 'Not authorized to trigger SOS for this booking');
          return true;
        }
        const replayed = txOut.kind === 'replayed';
        sendOk(res, replayed ? 200 : 201, {
          sos: mapSosRow(txOut.row, principal.role),
          replayed,
        });
        return true;
      }

      setMethodAllowHeader(res, ['GET', 'POST']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }

    if (resource === 'sos' && seg1 !== undefined && seg2 === 'ack' && seg3 === undefined) {
      if (method !== 'POST') {
        setMethodAllowHeader(res, ['POST']); // RFC 9110 15.5.6
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only POST is allowed for SOS ack');
        return true;
      }
      // Immediate SOS ack NEVER checks MFA and NEVER requires ADMIN-only (ADMIN/BUYER/AGENCY responders ack immediately)
      if (principal.role === 'WORKER') {
        sendErr(res, 403, 'FORBIDDEN', 'Workers cannot acknowledge their own SOS alerts');
        return true;
      }
      const sosId = safeDecodeUuid(seg1);
      if (!sosId) {
        sendErr(res, 400, 'INVALID_ID', 'Invalid SOS identifier');
        return true;
      }
      const bodyRes = await readJsonBody(req);
      if (!bodyRes.ok) {
        sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
        return true;
      }
      const parsed = sosAckSchema.safeParse(bodyRes.value);
      if (!parsed.success) {
        sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid SOS ack payload');
        return true;
      }
      const cleanReason = validateSafeSafetyText(parsed.data.reason, 3, 300);
      if (!cleanReason.ok) {
        sendErr(res, 400, cleanReason.code, cleanReason.error);
        return true;
      }
      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const ackOut = await withTenantTx(pool, txOpts, async (client) => {
        const sQ = await client.query(
          `SELECT id, tenant_id, worker_user_id, booking_id, coarse_zone, status, created_at
             FROM atithi_product_v1.sos_events
            WHERE tenant_id = $1 AND id = $2
            LIMIT 1`,
          [principal.tenantId, sosId]
        );
        if (sQ.rows.length === 0) return { kind: 'not_found' as const };
        const sos = sQ.rows[0] as Record<string, unknown>;
        const bookingId = sos.booking_id ? String(sos.booking_id).toLowerCase() : null;
        if (principal.role !== 'ADMIN') {
          if (!bookingId) return { kind: 'forbidden' as const };
          if (principal.role === 'AGENCY') {
            const sosWorkerId = sos.worker_user_id ? String(sos.worker_user_id).toLowerCase() : null;
            if (!sosWorkerId) return { kind: 'forbidden' as const };
            const allowedAgency = await verifyAgencyWorkerBookingAccess(client, principal, bookingId, sosWorkerId);
            if (!allowedAgency) return { kind: 'forbidden' as const };
          } else {
            const access = await verifySafetyBookingAccess(client, principal, bookingId);
            if (access !== 'ok') return { kind: 'forbidden' as const };
          }
        }
        const ackEventId = crypto.randomUUID();
        const ev = await client.query(
          `INSERT INTO atithi_product_v1.safety_case_events
             (tenant_id, id, sos_id, actor_user_id, event_kind, reason)
           VALUES ($1, $2, $3, $4, 'SOS_ACKED', $5)
           RETURNING id, created_at`,
          [principal.tenantId, ackEventId, sosId, principal.userId, cleanReason.text]
        );
        return {
          kind: 'ok' as const,
          ackEventId,
          ackedAt: toIso((ev.rows[0] as { created_at: unknown }).created_at),
          sos,
        };
      });

      if (ackOut.kind === 'not_found') {
        sendErr(res, 404, 'NOT_FOUND', 'SOS event not found');
        return true;
      }
      if (ackOut.kind === 'forbidden') {
        sendErr(res, 403, 'FORBIDDEN', 'Not authorized to acknowledge this SOS event');
        return true;
      }
      sendOk(res, 200, {
        ackEventId: ackOut.ackEventId,
        sosId,
        acknowledged: true,
        mfaRequired: false,
        ackedAt: ackOut.ackedAt,
        ackReason: cleanReason.text,
      });
      return true;
    }

    // -------------------------------------------------------------------------
    // 4. Worker Appeals: GET/POST /api/v1/safety/appeals + /:id/propose + /:id/decide
    // -------------------------------------------------------------------------
    if (resource === 'appeals' && seg1 === undefined) {
      if (principal.role !== 'WORKER' && principal.role !== 'ADMIN') {
        sendErr(res, 403, 'FORBIDDEN', 'Worker appeals are restricted to workers and admins');
        return true;
      }
      if (method === 'GET') {
        const keyset = parseKeysetParams(parsedUrl.searchParams, APPEAL_SORT_ALLOWLIST, 'createdAt');
        if (!keyset.ok) {
          sendErr(res, 400, keyset.code, keyset.error);
          return true;
        }
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const rows = await runKeysetQuery(keyset.params.cursor !== null, () =>
          withTenantTx(pool, txOpts, async (client) => {
            const params: unknown[] = [principal.tenantId];
            let scopeSql = 'TRUE';
            if (principal.role === 'WORKER') {
              params.push(principal.userId);
              scopeSql = `wa.worker_user_id = $${params.length}`;
            }
            const ks = buildKeysetClause(keyset.params, 'wa.id', params.length + 1);
            params.push(...ks.values, keyset.params.limit + 1);
            const q = await client.query(
              `SELECT wa.id, wa.tenant_id, wa.worker_user_id, wa.booking_id, wa.appeal_kind,
                      wa.status, wa.reason, wa.resolution_note, wa.row_version,
                      wa.created_at, wa.created_at::text AS created_at_cursor, wa.updated_at,
                      (SELECT e.id FROM atithi_product_v1.safety_case_events e
                        WHERE e.tenant_id = wa.tenant_id AND e.appeal_id = wa.id
                          AND e.event_kind = 'PROPOSAL_SUBMITTED'
                          AND (e.mfa_grant_id IS NULL OR e.mfa_grant_id = 'case_rv:' || lpad(wa.row_version::text, 10, '0'))
                        ORDER BY
                          CASE
                            WHEN e.mfa_grant_id ~ '^case_rv:[0-9]{1,12}$'
                              THEN substring(e.mfa_grant_id FROM 9)::bigint
                            ELSE 0
                          END DESC,
                          e.created_at DESC,
                          e.id DESC LIMIT 1) AS pending_proposal_event_id,
                      (SELECT e.actor_user_id FROM atithi_product_v1.safety_case_events e
                        WHERE e.tenant_id = wa.tenant_id AND e.appeal_id = wa.id
                          AND e.event_kind = 'PROPOSAL_SUBMITTED'
                          AND (e.mfa_grant_id IS NULL OR e.mfa_grant_id = 'case_rv:' || lpad(wa.row_version::text, 10, '0'))
                        ORDER BY
                          CASE
                            WHEN e.mfa_grant_id ~ '^case_rv:[0-9]{1,12}$'
                              THEN substring(e.mfa_grant_id FROM 9)::bigint
                            ELSE 0
                          END DESC,
                          e.created_at DESC,
                          e.id DESC LIMIT 1) AS pending_proposer_user_id
                 FROM atithi_product_v1.worker_appeals wa
                WHERE wa.tenant_id = $1
                  AND ${scopeSql}
                  AND ${ks.predicateSql}
                ${ks.orderBySql}
                LIMIT $${params.length}`,
              params
            );
            return q.rows as Array<Record<string, unknown>>;
          })
        );
        const hasMore = rows.length > keyset.params.limit;
        const page = hasMore ? rows.slice(0, keyset.params.limit) : rows;
        const nextCursor = hasMore
          ? encodeKeysetCursor(
              keyset.params.sortKey,
              String(page[page.length - 1][keyset.params.sortKey === 'createdAt' ? 'created_at_cursor' : 'status']),
              String(page[page.length - 1].id)
            )
          : null;
        sendOk(res, 200, { items: page.map((r) => mapAppealRow(r, principal.role)), nextCursor });
        return true;
      }

      if (method === 'POST') {
        if (principal.role !== 'WORKER') {
          sendErr(res, 403, 'FORBIDDEN', 'Only workers can submit fairness appeals');
          return true;
        }
        const bodyRes = await readJsonBody(req);
        if (!bodyRes.ok) {
          sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
          return true;
        }
        const parsed = appealCreateSchema.safeParse(bodyRes.value);
        if (!parsed.success) {
          sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid appeal payload');
          return true;
        }
        const cleanReason = validateSafeSafetyText(parsed.data.reason, 5, 300);
        if (!cleanReason.ok) {
          sendErr(res, 400, cleanReason.code, cleanReason.error);
          return true;
        }
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const out = await withTenantTx(pool, txOpts, async (client) => {
          const bookingId = parsed.data.bookingId ? parsed.data.bookingId.toLowerCase() : null;
          if (bookingId) {
            const access = await verifySafetyBookingAccess(client, principal, bookingId);
            if (access === 'not_found') return { kind: 'booking_not_found' as const };
            if (access === 'forbidden') return { kind: 'booking_forbidden' as const };
          }
          const appealId = crypto.randomUUID();
          const ins = await client.query(
            `INSERT INTO atithi_product_v1.worker_appeals
               (id, tenant_id, worker_user_id, booking_id, appeal_kind, status, reason, row_version)
             VALUES ($1, $2, $3, $4, $5, 'SUBMITTED', $6, 1)
             RETURNING id, tenant_id, worker_user_id, booking_id, appeal_kind, status, reason, resolution_note, row_version, created_at, updated_at`,
            [appealId, principal.tenantId, principal.userId, bookingId, parsed.data.appealKind, cleanReason.text]
          );
          await client.query(
            `INSERT INTO atithi_product_v1.safety_case_events
               (tenant_id, id, appeal_id, actor_user_id, event_kind, reason)
             VALUES ($1, $2, $3, $4, 'REPORTED', $5)`,
            [principal.tenantId, crypto.randomUUID(), appealId, principal.userId, cleanReason.text]
          );
          return { kind: 'ok' as const, row: ins.rows[0] as Record<string, unknown> };
        });

        if (out.kind === 'booking_not_found') {
          sendErr(res, 404, 'BOOKING_NOT_FOUND', 'Referenced booking not found in tenant');
          return true;
        }
        if (out.kind === 'booking_forbidden') {
          sendErr(res, 403, 'FORBIDDEN', 'Not authorized to submit an appeal for this booking');
          return true;
        }
        sendOk(res, 201, { appeal: mapAppealRow(out.row, principal.role) });
        return true;
      }

      setMethodAllowHeader(res, ['GET', 'POST']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }

    if (resource === 'appeals' && seg1 !== undefined && (seg2 === 'propose' || seg2 === 'decide') && seg3 === undefined) {
      if (method !== 'POST') {
        setMethodAllowHeader(res, ['POST']); // RFC 9110 15.5.6
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only POST is allowed');
        return true;
      }
      if (principal.role !== 'ADMIN') {
        sendErr(res, 403, 'FORBIDDEN', 'Only ADMIN may propose or commit appeal decisions');
        return true;
      }
      const appealId = safeDecodeUuid(seg1);
      if (!appealId) {
        sendErr(res, 400, 'INVALID_ID', 'Invalid appeal identifier');
        return true;
      }
      const bodyRes = await readJsonBody(req);
      if (!bodyRes.ok) {
        sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
        return true;
      }
      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      if (seg2 === 'propose') {
        const parsed = proposeSchema.safeParse(bodyRes.value);
        if (!parsed.success) {
          sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid appeal proposal payload');
          return true;
        }
        const cleanReason = validateSafeSafetyText(parsed.data.reason, 5, 300);
        if (!cleanReason.ok) {
          sendErr(res, 400, cleanReason.code, cleanReason.error);
          return true;
        }

        const out = await withTenantTx(pool, txOpts, async (client) => {
          const cur = await client.query(
            `SELECT id, status, row_version FROM atithi_product_v1.worker_appeals
              WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
            [principal.tenantId, appealId]
          );
          if (cur.rows.length === 0) return { kind: 'not_found' as const };
          const row = cur.rows[0] as Record<string, unknown>;
          if (row.status === 'UPHELD' || row.status === 'DISMISSED') return { kind: 'closed' as const };
          if (Number(row.row_version) !== parsed.data.expectedRowVersion) return { kind: 'conflict' as const };

          const upd = await client.query(
            `UPDATE atithi_product_v1.worker_appeals
                SET status = 'UNDER_REVIEW',
                    row_version = row_version + 1,
                    updated_at = now()
              WHERE tenant_id = $1 AND id = $2 AND row_version = $3
              RETURNING id, tenant_id, worker_user_id, booking_id, appeal_kind, status, reason, resolution_note, row_version, created_at, updated_at`,
            [principal.tenantId, appealId, parsed.data.expectedRowVersion]
          );
          if (upd.rows.length === 0) return { kind: 'conflict' as const };
          const proposalEventId = crypto.randomUUID();
          const updatedRow = upd.rows[0] as Record<string, unknown>;
          const proposalVersionTag = `case_rv:${String(Math.max(1, Math.trunc(Number(updatedRow.row_version)))).padStart(10, '0')}`;
          await client.query(
            `INSERT INTO atithi_product_v1.safety_case_events
               (tenant_id, id, appeal_id, actor_user_id, event_kind, reason, mfa_grant_id)
             VALUES ($1, $2, $3, $4, 'PROPOSAL_SUBMITTED', $5, $6)`,
            [principal.tenantId, proposalEventId, appealId, principal.userId, cleanReason.text, proposalVersionTag]
          );
          return { kind: 'ok' as const, proposalEventId, row: updatedRow };
        });

        if (out.kind === 'not_found') {
          sendErr(res, 404, 'NOT_FOUND', 'Appeal not found');
          return true;
        }
        if (out.kind === 'closed') {
          sendErr(res, 409, 'APPEAL_CLOSED', 'Appeal is already resolved');
          return true;
        }
        if (out.kind === 'conflict') {
          sendErr(res, 409, 'VERSION_CONFLICT', 'Appeal was modified concurrently; refresh and retry');
          return true;
        }
        sendOk(res, 200, {
          proposalEventId: out.proposalEventId,
          proposerUserId: principal.userId,
          appeal: mapAppealRow(out.row, principal.role),
        });
        return true;
      }

      const parsed = appealDecideSchema.safeParse(bodyRes.value);
      if (!parsed.success) {
        sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid appeal terminal decision payload');
        return true;
      }
      const cleanReason = validateSafeSafetyText(parsed.data.reason, 5, 300);
      if (!cleanReason.ok) {
        sendErr(res, 400, cleanReason.code, cleanReason.error);
        return true;
      }

      let out:
        | { kind: 'ok'; decisionEventId: string; mfaGrantId: string | null; row: Record<string, unknown> }
        | { kind: 'err'; status: number; code: string; error: string };
      try {
        out = await withTenantTx(pool, txOpts, async (client) => {
          const cur = await client.query(
            `SELECT id, status, row_version FROM atithi_product_v1.worker_appeals
              WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
            [principal.tenantId, appealId]
          );
          if (cur.rows.length === 0) {
            return { kind: 'err' as const, status: 404, code: 'NOT_FOUND', error: 'Appeal not found' };
          }
          const ap = cur.rows[0] as Record<string, unknown>;
          if (ap.status === 'UPHELD' || ap.status === 'DISMISSED') {
            return { kind: 'err' as const, status: 409, code: 'APPEAL_CLOSED', error: 'Appeal is already resolved' };
          }
          if (Number(ap.row_version) !== parsed.data.expectedRowVersion) {
            return { kind: 'err' as const, status: 409, code: 'VERSION_CONFLICT', error: 'Appeal version conflict' };
          }

          const latestPropQ = await client.query(
            `SELECT id, actor_user_id, mfa_grant_id FROM atithi_product_v1.safety_case_events
              WHERE tenant_id = $1
                AND appeal_id = $2
                AND event_kind = 'PROPOSAL_SUBMITTED'
              ORDER BY
                CASE
                  WHEN mfa_grant_id ~ '^case_rv:[0-9]{1,12}$'
                    THEN substring(mfa_grant_id FROM 9)::bigint
                  ELSE 0
                END DESC,
                created_at DESC,
                id DESC
              LIMIT 1`,
            [principal.tenantId, appealId]
          );
          if (latestPropQ.rows.length === 0) {
            return { kind: 'err' as const, status: 404, code: 'PROPOSAL_NOT_FOUND', error: 'Proposal event not found' };
          }
          const latestProp = latestPropQ.rows[0] as {
            id: unknown;
            actor_user_id: unknown;
            mfa_grant_id?: unknown;
          };
          const propVersionMatch =
            typeof latestProp.mfa_grant_id === 'string'
              ? /^case_rv:(\d{1,12})$/.exec(latestProp.mfa_grant_id.trim())
              : null;
          if (propVersionMatch) {
            const boundVersion = Number(propVersionMatch[1]);
            if (boundVersion !== Number(ap.row_version)) {
              return {
                kind: 'err' as const,
                status: 409,
                code: 'PROPOSAL_SUPERSEDED',
                error: 'Latest proposal is not bound to the current case version; submit a fresh proposal',
              };
            }
          }
          const requestedPropId = parsed.data.proposalEventId.toLowerCase();
          if (String(latestProp.id).toLowerCase() !== requestedPropId) {
            const priorPropQ = await client.query(
              `SELECT id FROM atithi_product_v1.safety_case_events
                WHERE tenant_id = $1
                  AND id = $2
                  AND appeal_id = $3
                  AND event_kind = 'PROPOSAL_SUBMITTED'
                LIMIT 1`,
              [principal.tenantId, requestedPropId, appealId]
            );
            if (priorPropQ.rows.length > 0) {
              return {
                kind: 'err' as const,
                status: 409,
                code: 'PROPOSAL_SUPERSEDED',
                error: 'This proposal was superseded by a newer proposal; refresh and decide the latest proposal',
              };
            }
            return { kind: 'err' as const, status: 404, code: 'PROPOSAL_NOT_FOUND', error: 'Proposal event not found' };
          }
          const proposerUserId = String(latestProp.actor_user_id).toLowerCase();
          if (proposerUserId === principal.userId) {
            return {
              kind: 'err' as const,
              status: 403,
              code: 'SELF_APPROVAL_FORBIDDEN',
              error: 'Maker-checker rule: proposer cannot decide their own appeal proposal',
            };
          }

          const decideIntentBody = {
            decision: parsed.data.decision,
            expectedRowVersion: parsed.data.expectedRowVersion,
            proposalEventId: requestedPropId,
            reason: bodyRes.value.reason,
          };
          const mfaRes = await verifyAndConsumeAdminMfaStepUp(
            req,
            ctx,
            principal,
            appealId,
            pathname,
            decideIntentBody,
            client
          );
          if (!mfaRes.ok) {
            return { kind: 'err' as const, status: mfaRes.status, code: mfaRes.code, error: mfaRes.error };
          }

          const upd = await client.query(
            `UPDATE atithi_product_v1.worker_appeals
                SET status = $3,
                    resolution_note = $4,
                    row_version = row_version + 1,
                    updated_at = now()
              WHERE tenant_id = $1 AND id = $2 AND row_version = $5
              RETURNING id, tenant_id, worker_user_id, booking_id, appeal_kind, status, reason, resolution_note, row_version, created_at, updated_at`,
            [principal.tenantId, appealId, parsed.data.decision, cleanReason.text, parsed.data.expectedRowVersion]
          );
          if (upd.rows.length === 0) {
            throw new SafetyRollbackSignal(409, 'VERSION_CONFLICT', 'Appeal was modified concurrently; refresh and retry');
          }

          const decisionEventId = crypto.randomUUID();
          await client.query(
            `INSERT INTO atithi_product_v1.safety_case_events
               (tenant_id, id, appeal_id, proposal_event_id, proposer_user_id, actor_user_id, event_kind, reason, mfa_grant_id)
             VALUES ($1, $2, $3, $4, $5, $6, 'DECISION_COMMITTED', $7, $8)`,
            [
              principal.tenantId,
              decisionEventId,
              appealId,
              parsed.data.proposalEventId.toLowerCase(),
              proposerUserId,
              principal.userId,
              cleanReason.text,
              mfaRes.mfaGrantId,
            ]
          );
          return {
            kind: 'ok' as const,
            decisionEventId,
            mfaGrantId: mfaRes.mfaGrantId,
            row: upd.rows[0] as Record<string, unknown>,
          };
        });
      } catch (err) {
        if (err instanceof SafetyRollbackSignal) {
          sendErr(res, err.failure.status, err.failure.code, err.failure.error);
          return true;
        }
        throw err;
      }

      if (out.kind === 'err') {
        sendErr(res, out.status, out.code, out.error);
        return true;
      }
      sendOk(res, 200, {
        decisionEventId: out.decisionEventId,
        mfaGrantId: out.mfaGrantId,
        appeal: mapAppealRow(out.row, principal.role),
      });
      return true;
    }

    // -------------------------------------------------------------------------
    // 5. DPDP Consents & Requests (/api/v1/safety/dpdp*)
    // -------------------------------------------------------------------------
    if (resource === 'dpdp' && seg1 === undefined) {
      if (method !== 'GET') {
        setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET is allowed');
        return true;
      }
      const keyset = parseKeysetParams(parsedUrl.searchParams, DPDP_SORT_ALLOWLIST, 'createdAt');
      if (!keyset.ok) {
        sendErr(res, 400, keyset.code, keyset.error);
        return true;
      }
      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const data = await runKeysetQuery(keyset.params.cursor !== null, () =>
        withTenantTx(pool, txOpts, async (client) => {
          const consentsQ = await client.query(
            `SELECT id, tenant_id, user_id, purpose, granted, request_type, locale, policy_version, created_at
               FROM atithi_product_v1.dpdp_consents
              WHERE tenant_id = $1
                AND ($2::uuid IS NULL OR user_id = $2::uuid)
              ORDER BY created_at DESC, id DESC
              LIMIT 50`,
            [principal.tenantId, principal.role === 'ADMIN' ? null : principal.userId]
          );

          const params: unknown[] = [principal.tenantId];
          let scopeSql = 'TRUE';
          if (principal.role !== 'ADMIN') {
            params.push(principal.userId);
            scopeSql = `requester_user_id = $${params.length}`;
          }
          const ks = buildKeysetClause(keyset.params, 'id', params.length + 1);
          params.push(...ks.values, keyset.params.limit + 1);
          const reqQ = await client.query(
            `SELECT id, tenant_id, requester_user_id, request_kind, status, legal_hold,
                    statutory_retention_until::text AS statutory_retention_until_text,
                    reason_note, row_version, created_at, created_at::text AS created_at_cursor, updated_at
               FROM atithi_product_v1.dpdp_requests
              WHERE tenant_id = $1
                AND ${scopeSql}
                AND ${ks.predicateSql}
              ${ks.orderBySql}
              LIMIT $${params.length}`,
            params
          );
          const rows = reqQ.rows as Array<Record<string, unknown>>;
          const hasMore = rows.length > keyset.params.limit;
          const page = hasMore ? rows.slice(0, keyset.params.limit) : rows;
          return {
            consents: (consentsQ.rows as Array<Record<string, unknown>>).map((c) => ({
              id: String(c.id),
              userId: String(c.user_id),
              purpose: String(c.purpose),
              granted: Boolean(c.granted),
              requestType: String(c.request_type),
              locale: String(c.locale),
              policyVersion: String(c.policy_version),
              createdAt: toIso(c.created_at),
            })),
            requests: page.map((r) => ({
              id: String(r.id),
              requesterUserId: String(r.requester_user_id),
              requestKind: String(r.request_kind),
              status: String(r.status),
              legalHold: Boolean(r.legal_hold),
              statutoryRetentionUntil: r.statutory_retention_until_text ? String(r.statutory_retention_until_text) : null,
              reasonNote: String(r.reason_note),
              rowVersion: Number(r.row_version),
              createdAt: toIso(r.created_at),
              updatedAt: toIso(r.updated_at),
            })),
            nextCursor: hasMore
              ? encodeKeysetCursor(
                  keyset.params.sortKey,
                  String(page[page.length - 1][keyset.params.sortKey === 'createdAt' ? 'created_at_cursor' : 'status']),
                  String(page[page.length - 1].id)
                )
              : null,
          };
        })
      );

      sendOk(res, 200, { ...data, zeroWorkerFee: true });
      return true;
    }

    if (resource === 'dpdp' && seg1 === 'consents' && seg2 === undefined) {
      if (method !== 'POST') {
        setMethodAllowHeader(res, ['POST']); // RFC 9110 15.5.6
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only POST is allowed');
        return true;
      }
      const bodyRes = await readJsonBody(req);
      if (!bodyRes.ok) {
        sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
        return true;
      }
      const parsed = dpdpConsentSchema.safeParse(bodyRes.value);
      if (!parsed.success) {
        sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid DPDP consent payload');
        return true;
      }
      const cleanPurpose = validateSafeSafetyText(parsed.data.purpose, 2, 80);
      if (!cleanPurpose.ok) {
        sendErr(res, 400, cleanPurpose.code, cleanPurpose.error);
        return true;
      }
      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const consent = await withTenantTx(pool, txOpts, async (client) => {
        const ins = await client.query(
          `INSERT INTO atithi_product_v1.dpdp_consents
             (tenant_id, id, user_id, purpose, granted, request_type, locale, policy_version)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           RETURNING id, tenant_id, user_id, purpose, granted, request_type, locale, policy_version, created_at`,
          [
            principal.tenantId,
            crypto.randomUUID(),
            principal.userId,
            cleanPurpose.text,
            parsed.data.granted,
            parsed.data.requestType,
            parsed.data.locale,
            parsed.data.policyVersion,
          ]
        );
        return ins.rows[0] as Record<string, unknown>;
      });

      sendOk(res, 201, {
        consent: {
          id: String(consent.id),
          userId: String(consent.user_id),
          purpose: String(consent.purpose),
          granted: Boolean(consent.granted),
          requestType: String(consent.request_type),
          locale: String(consent.locale),
          policyVersion: String(consent.policy_version),
          createdAt: toIso(consent.created_at),
        },
      });
      return true;
    }

    if (resource === 'dpdp' && seg1 === 'requests' && seg2 === undefined) {
      if (method !== 'POST') {
        setMethodAllowHeader(res, ['POST']); // RFC 9110 15.5.6
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only POST is allowed');
        return true;
      }
      const bodyRes = await readJsonBody(req);
      if (!bodyRes.ok) {
        sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
        return true;
      }
      const parsed = dpdpRequestCreateSchema.safeParse(bodyRes.value);
      if (!parsed.success) {
        sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid DPDP request payload');
        return true;
      }
      const cleanReason = validateSafeSafetyText(parsed.data.reasonNote, 5, 250);
      if (!cleanReason.ok) {
        sendErr(res, 400, cleanReason.code, cleanReason.error);
        return true;
      }
      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const reqRow = await withTenantTx(pool, txOpts, async (client) => {
        const reqId = crypto.randomUUID();
        const ins = await client.query(
          `INSERT INTO atithi_product_v1.dpdp_requests
             (id, tenant_id, requester_user_id, request_kind, status, legal_hold, statutory_retention_until, reason_note, row_version)
           VALUES ($1, $2, $3, $4, 'REQUESTED', $5, $6::date, $7, 1)
           RETURNING id, tenant_id, requester_user_id, request_kind, status, legal_hold,
                     statutory_retention_until::text AS statutory_retention_until_text,
                     reason_note, row_version, created_at, updated_at`,
          [
            reqId,
            principal.tenantId,
            principal.userId,
            parsed.data.requestKind,
            Boolean(parsed.data.legalHold),
            parsed.data.statutoryRetentionUntil ?? null,
            cleanReason.text,
          ]
        );
        await client.query(
          `INSERT INTO atithi_product_v1.dpdp_request_outcomes
             (id, tenant_id, request_id, actor_user_id, outcome_status, summary)
           VALUES ($1, $2, $3, $4, 'REQUESTED', $5)`,
          [crypto.randomUUID(), principal.tenantId, reqId, principal.userId, cleanReason.text]
        );
        return ins.rows[0] as Record<string, unknown>;
      });

      sendOk(res, 201, {
        request: {
          id: String(reqRow.id),
          requesterUserId: String(reqRow.requester_user_id),
          requestKind: String(reqRow.request_kind),
          status: String(reqRow.status),
          legalHold: Boolean(reqRow.legal_hold),
          statutoryRetentionUntil: reqRow.statutory_retention_until_text
            ? String(reqRow.statutory_retention_until_text)
            : null,
          reasonNote: String(reqRow.reason_note),
          rowVersion: Number(reqRow.row_version),
          createdAt: toIso(reqRow.created_at),
          updatedAt: toIso(reqRow.updated_at),
        },
      });
      return true;
    }

    if (resource === 'dpdp' && seg1 === 'requests' && seg2 !== undefined && seg3 === 'decide') {
      if (method !== 'POST') {
        setMethodAllowHeader(res, ['POST']); // RFC 9110 15.5.6
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only POST is allowed');
        return true;
      }
      if (principal.role !== 'ADMIN') {
        sendErr(res, 403, 'FORBIDDEN', 'Only ADMIN may decide DPDP requests');
        return true;
      }
      const dpdpId = safeDecodeUuid(seg2);
      if (!dpdpId) {
        sendErr(res, 400, 'INVALID_ID', 'Invalid DPDP request identifier');
        return true;
      }
      const bodyRes = await readJsonBody(req);
      if (!bodyRes.ok) {
        sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
        return true;
      }
      const parsed = dpdpRequestDecideSchema.safeParse(bodyRes.value);
      if (!parsed.success) {
        sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid DPDP decision payload');
        return true;
      }
      const cleanSummary = validateSafeSafetyText(parsed.data.summary, 5, 250);
      if (!cleanSummary.ok) {
        sendErr(res, 400, cleanSummary.code, cleanSummary.error);
        return true;
      }
      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      let out:
        | { kind: 'ok'; mfaGrantId: string | null; row: Record<string, unknown> }
        | { kind: 'err'; status: number; code: string; error: string };

      try {
        out = await withTenantTx(pool, txOpts, async (client) => {
          const cur = await client.query(
            `SELECT id, requester_user_id, request_kind, status, legal_hold,
                    statutory_retention_until::text AS statutory_retention_until_text, row_version
               FROM atithi_product_v1.dpdp_requests
              WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
            [principal.tenantId, dpdpId]
          );
          if (cur.rows.length === 0) {
            return { kind: 'err' as const, status: 404, code: 'NOT_FOUND', error: 'DPDP request not found' };
          }
          const rec = cur.rows[0] as Record<string, unknown>;
          if (String(rec.requester_user_id).toLowerCase() === principal.userId) {
            return {
              kind: 'err' as const,
              status: 403,
              code: 'SELF_APPROVAL_FORBIDDEN',
              error: 'Maker-checker rule: requester cannot approve their own DPDP request',
            };
          }
          if (rec.status === 'COMPLETED' || rec.status === 'REJECTED') {
            return { kind: 'err' as const, status: 409, code: 'REQUEST_CLOSED', error: 'DPDP request already closed' };
          }
          if (Number(rec.row_version) !== parsed.data.expectedRowVersion) {
            return { kind: 'err' as const, status: 409, code: 'VERSION_CONFLICT', error: 'Version conflict' };
          }

          const existingLegalHold = Boolean(rec.legal_hold);
          const existingRetention = rec.statutory_retention_until_text
            ? String(rec.statutory_retention_until_text)
            : null;
          const effectiveLegalHold =
            parsed.data.legalHold !== undefined ? parsed.data.legalHold : existingLegalHold;
          const effectiveRetention =
            parsed.data.statutoryRetentionUntil !== undefined
              ? parsed.data.statutoryRetentionUntil
              : existingRetention;
          const todayIst = getIstIsoDate(new Date(ctx.productApiCtx.nowMs()));

          if (String(rec.request_kind) === 'ERASURE' && parsed.data.status === 'COMPLETED') {
            if (existingLegalHold && parsed.data.legalHold === false) {
              return {
                kind: 'err' as const,
                status: 409,
                code: 'MIXED_HOLD_RELEASE_FORBIDDEN',
                error: 'Cannot release an active legal hold while completing erasure; lift legal hold in a non-terminal step first',
              };
            }
            if (
              existingRetention !== null &&
              parsed.data.statutoryRetentionUntil !== undefined &&
              (parsed.data.statutoryRetentionUntil === null ||
                parsed.data.statutoryRetentionUntil < existingRetention)
            ) {
              return {
                kind: 'err' as const,
                status: 409,
                code: 'MIXED_HOLD_RELEASE_FORBIDDEN',
                error: 'Cannot clear or shorten a statutory retention deadline while completing erasure; update it in a non-terminal step first',
              };
            }
            if (effectiveLegalHold) {
              return { kind: 'err' as const, status: 409, code: 'LEGAL_HOLD_ACTIVE', error: 'Legal hold blocks erasure completion' };
            }
            if (effectiveRetention && effectiveRetention >= todayIst) {
              return {
                kind: 'err' as const,
                status: 409,
                code: 'STATUTORY_RETENTION_ACTIVE',
                error: 'Statutory retention period blocks erasure completion',
              };
            }
          }

          let mfaGrantId: string | null = null;
          if (parsed.data.status === 'COMPLETED' || parsed.data.status === 'REJECTED') {
            const mfaRes = await verifyAndConsumeAdminMfaStepUp(
              req,
              ctx,
              principal,
              dpdpId,
              pathname,
              bodyRes.value,
              client
            );
            if (!mfaRes.ok) {
              return { kind: 'err' as const, status: mfaRes.status, code: mfaRes.code, error: mfaRes.error };
            }
            mfaGrantId = mfaRes.mfaGrantId;
          }

          const upd = await client.query(
            `UPDATE atithi_product_v1.dpdp_requests
                SET status = $3,
                    legal_hold = $4,
                    statutory_retention_until = $5::date,
                    row_version = row_version + 1,
                    updated_at = now()
              WHERE tenant_id = $1 AND id = $2 AND row_version = $6
              RETURNING id, tenant_id, requester_user_id, request_kind, status, legal_hold,
                        statutory_retention_until::text AS statutory_retention_until_text,
                        reason_note, row_version, created_at, updated_at`,
            [
              principal.tenantId,
              dpdpId,
              parsed.data.status,
              effectiveLegalHold,
              effectiveRetention,
              parsed.data.expectedRowVersion,
            ]
          );
          if (upd.rows.length === 0) {
            throw new SafetyRollbackSignal(409, 'VERSION_CONFLICT', 'DPDP request modified concurrently');
          }
          await client.query(
            `INSERT INTO atithi_product_v1.dpdp_request_outcomes
               (id, tenant_id, request_id, actor_user_id, outcome_status, summary)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [crypto.randomUUID(), principal.tenantId, dpdpId, principal.userId, parsed.data.status, cleanSummary.text]
          );
          return { kind: 'ok' as const, mfaGrantId, row: upd.rows[0] as Record<string, unknown> };
        });
      } catch (err) {
        if (err instanceof SafetyRollbackSignal) {
          sendErr(res, err.failure.status, err.failure.code, err.failure.error);
          return true;
        }
        throw err;
      }

      if (out.kind === 'err') {
        sendErr(res, out.status, out.code, out.error);
        return true;
      }
      sendOk(res, 200, {
        mfaGrantId: out.mfaGrantId,
        request: {
          id: String(out.row.id),
          requesterUserId: String(out.row.requester_user_id),
          requestKind: String(out.row.request_kind),
          status: String(out.row.status),
          legalHold: Boolean(out.row.legal_hold),
          statutoryRetentionUntil: out.row.statutory_retention_until_text
            ? String(out.row.statutory_retention_until_text)
            : null,
          reasonNote: String(out.row.reason_note),
          rowVersion: Number(out.row.row_version),
          createdAt: toIso(out.row.created_at),
          updatedAt: toIso(out.row.updated_at),
        },
      });
      return true;
    }

    sendErr(res, 404, 'NOT_FOUND', 'Safety route not found');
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
