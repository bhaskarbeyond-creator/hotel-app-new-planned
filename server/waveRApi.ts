/**
 * AtithiOps V14.69 — Wave R Shell & Auth Operations API
 * Mounted under `/api/wave-r/*`:
 *   - GET  /api/wave-r/shell-context         (X-01 — auth required)
 *   - POST /api/wave-r/client-errors         (X-02 — auth required, scrubbed & append-only)
 *   - GET  /api/wave-r/client-errors         (X-02 — ADMIN only, keyset paginated)
 *   - GET  /api/wave-r/health-gate           (X-03 — public readiness, zero secrets)
 *   - GET  /api/wave-r/offline-queue-status  (X-04 — public CLOCK_QR allowlist metadata)
 *   - POST /api/wave-r/auth/otp-request      (A1   — masked last-4 + SHA-256 digest + 60s cooldown)
 *   - POST /api/wave-r/auth/otp-verify       (A2   — timingSafeEqual SHA-256 + expiry + lockout)
 *   - GET  /api/wave-r/auth/contexts         (A3   — auth required, caller-only active contexts)
 *   - POST /api/wave-r/auth/switch-context   (A3   — auth required, 403 if unassigned)
 *   - GET  /api/wave-r/auth/session-status   (A4   — auth required, expiry metadata only)
 *   - POST /api/wave-r/auth/reauth-ping      (A4   — auth required, draft-safe ping)
 *
 * Security & Compliance Guarantees:
 *   - ZERO plaintext OTP, bearer tokens, passwords, raw email/phone, PAN/Aadhaar, or exact GPS
 *     stored in DB, returned in responses, or logged.
 *   - 60s TTL restricted DB role guard (`!rolsuper && !rolbypassrls` -> 503 DB_ROLE_UNSAFE).
 *   - Forced-RLS tenant-scoped transactions (`withTenantTx`).
 *   - `crypto.timingSafeEqual` on SHA-256 hex buffers for OTP verification.
 *   - ₹0 worker fee forever; ZERO worker wallets.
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
  hashToken,
  verifyProductSessionToken,
  type ProductApiContext,
  type ProductRole,
} from './productApi';

const WAVE_R_PREFIX = '/api/wave-r/';
const MAX_BODY_BYTES = 16 * 1024;
const CONTROL_CHARS_REGEX = /[\u0000-\u001F\u007F]/g;
const BEARER_REGEX = /\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/gi;
const NON_BEARER_AUTH_REGEX = /\bAuthorization:\s*(?:token|basic|apikey|api-key|digest)\s+\S+/gi;
const API_KEY_HEADER_REGEX = /\bX-Api-Key:\s*\S+/gi;
const SECRET_KV_REGEX = /(?<![A-Za-z-])(token|api_key|api-key|apikey)\s*[:=]\s*[^\s&;,]+/gi;
const JWT_LIKE_REGEX = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\b/g;
const EMAIL_REGEX = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PAN_REGEX = /\b[A-Z]{5}\d{4}[A-Z]\b/gi;
const AADHAAR_REGEX = /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g;
const PHONE_IN_REGEX = /(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}\b/g;
const TEN_DIGIT_REGEX = /\b\d{10}\b/g;
const EXACT_GPS_PAIR_REGEX = /-?\d{1,3}\.\d{3,}\s*,\s*-?\d{1,3}\.\d{3,}/g;
const OTP_KV_REGEX = /\b(otp|code|pin)\s*[:=]\s*\d{4,8}\b/gi;
const OTP_SIX_DIGIT_REGEX = /^[0-9]{6}$/;

export const WAVE_R_DB_ROLE_CACHE_TTL_MS = 60_000;
export const OTP_COOLDOWN_SECONDS = 60;
export const OTP_TTL_SECONDS = 300;
export const OTP_MAX_ATTEMPTS = 5;
export const MAX_SCRUBBED_ERROR_LENGTH = 240;

export const OFFLINE_QUEUE_POLICY = {
  allowlist: ['CLOCK_QR'] as const,
  maxQueueItems: 100,
  maxTokenTtlMinutes: 15,
  maxRetryAttempts: 3,
  syncWindowSec: 900,
  storageBackend: 'INDEXED_DB_OWNER_SCOPED' as const,
  authTokensPersisted: false as const,
  workerFeePaise: 0 as const,
} as const;

export const OTP_CHANNELS = ['PHONE', 'EMAIL'] as const;
export type OtpChannel = (typeof OTP_CHANNELS)[number];

export const CONTEXT_ROLE_CODES = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'] as const;
export type ContextRoleCode = (typeof CONTEXT_ROLE_CODES)[number];

export interface WaveRApiContext {
  pool: QueryablePool | null;
  productApiCtx: ProductApiContext;
  txRole?: 'app_runtime';
  maintenanceMode?: boolean;
}

interface WaveRPrincipal {
  userId: string;
  tenantId: string;
  role: ProductRole;
  expSec: number;
}

const verifiedRoleCache = new WeakMap<
  QueryablePool,
  { isSafe: boolean; checkedAtMs: number }
>();

export function clearWaveRRestrictedDbRoleCacheForPool(pool: QueryablePool): void {
  verifiedRoleCache.delete(pool);
}

const DEV_TEST_OTP_HMAC_FALLBACK = 'atithi-dev-only-otp-hmac-key-not-for-prod';

/**
 * Resolves the keyed HMAC-SHA256 secret for OTP digests and cooldown keys.
 * Fails closed (returns null -> 503 OTP_SECRET_MISSING) in production when neither
 * OTP_HMAC_SECRET nor SESSION_SECRET is configured.
 */
export function resolveOtpHmacSecret(): string | null {
  const configured = process.env.OTP_HMAC_SECRET?.trim() || process.env.SESSION_SECRET?.trim();
  if (configured && configured.length > 0) return configured;
  if (process.env.NODE_ENV === 'production') return null;
  return DEV_TEST_OTP_HMAC_FALLBACK;
}

/**
 * Normalizes an OTP destination without losing uniqueness for cooldown keying:
 *   - PHONE: digits only (E.164 canonical digits)
 *   - EMAIL: trimmed lowercase
 */
export function normalizeOtpDestination(channel: OtpChannel, rawDestination: string): string {
  const trimmed = rawDestination.trim();
  if (channel === 'PHONE') {
    return trimmed.replace(/\D/g, '');
  }
  return trimmed.toLowerCase();
}

/**
 * Computes lowercase 64-char keyed HMAC-SHA256 hex digest for an OTP code.
 */
export function hashOtpDigest(otp: string, secret?: string): string {
  const key = secret ?? resolveOtpHmacSecret();
  if (!key) {
    throw new Error('OTP_SECRET_MISSING');
  }
  return crypto.createHmac('sha256', key).update(otp, 'utf8').digest('hex');
}

/**
 * Computes lowercase 64-char keyed HMAC-SHA256 cooldown key from tenant + channel + FULL normalized destination.
 * Prevents cooldown collisions across distinct phones/emails sharing the same masked last-4 suffix
 * while storing zero raw phone numbers or email addresses.
 */
export function computeCooldownKey(
  tenantId: string,
  channel: OtpChannel,
  normalizedDestination: string,
  secret?: string
): string {
  const key = secret ?? resolveOtpHmacSecret();
  if (!key) {
    throw new Error('OTP_SECRET_MISSING');
  }
  const canonical = normalizeOtpDestination(channel, normalizedDestination);
  return crypto
    .createHmac('sha256', key)
    .update(`${tenantId.toLowerCase()}:${channel}:${canonical}`, 'utf8')
    .digest('hex');
}

/**
 * Computes lowercase 64-char SHA-256 hex digest.
 */
export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

/**
 * Constant-time comparison for two 64-char SHA-256 hex digests.
 */
export function safeEqualSha256Hex(aHex: string, bHex: string): boolean {
  if (!/^[0-9a-f]{64}$/i.test(aHex) || !/^[0-9a-f]{64}$/i.test(bHex)) {
    return false;
  }
  const bufA = Buffer.from(aHex.toLowerCase(), 'utf8');
  const bufB = Buffer.from(bHex.toLowerCase(), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Masks phone or email destination strictly to last-4 characters (`****1234`).
 * Never stores or exposes raw phone numbers, email local parts, or email domains.
 */
export function maskOtpDestination(channel: OtpChannel, rawDestination: string): string | null {
  const trimmed = rawDestination.trim();
  if (!trimmed) return null;
  if (channel === 'PHONE') {
    const digits = trimmed.replace(/\D/g, '');
    if (digits.length < 10 || digits.length > 15) return null;
    return `****${digits.slice(-4)}`;
  }
  // EMAIL: validate minimal RFC shape, mask strictly to last-4 non-whitespace chars before domain
  // so neither local address nor domain can leak in DB or API responses.
  if (!/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(trimmed)) return null;
  const alnum = trimmed.replace(/[^A-Za-z0-9]/g, '');
  if (alnum.length < 4) return null;
  return `****${alnum.slice(-4).toLowerCase()}`;
}

/**
 * Server-side scrubber for client error reports (`X-02`).
 * Strips Bearer tokens, JWTs, emails, 10-digit phones, PAN/Aadhaar patterns, OTP k/v pairs,
 * exact GPS pairs, and control chars; collapses whitespace and truncates to 240 chars.
 */
export function scrubClientErrorMessage(raw: string): string {
  const cleaned = String(raw ?? '')
    .replace(CONTROL_CHARS_REGEX, ' ')
    .replace(BEARER_REGEX, 'Bearer [REDACTED]')
    .replace(NON_BEARER_AUTH_REGEX, 'Authorization: [REDACTED]')
    .replace(API_KEY_HEADER_REGEX, 'X-Api-Key: [REDACTED]')
    .replace(SECRET_KV_REGEX, '$1=[REDACTED]')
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

  if (!cleaned) return 'Client runtime error (details redacted)';
  return cleaned.length > MAX_SCRUBBED_ERROR_LENGTH
    ? cleaned.slice(0, MAX_SCRUBBED_ERROR_LENGTH)
    : cleaned;
}

function sanitizeTokenField(raw: string, fallback: string, maxLen: number): string {
  const cleaned = raw
    .replace(CONTROL_CHARS_REGEX, '')
    .replace(/[^A-Za-z0-9_.:/\- ]/g, '')
    .trim()
    .slice(0, maxLen);
  return cleaned.length > 0 ? cleaned : fallback;
}

function formatIstIso(date: Date): string {
  const istMs = date.getTime() + 330 * 60 * 1000;
  return new Date(istMs).toISOString().replace('Z', '+05:30');
}

function isMaintenanceActive(ctx: WaveRApiContext): boolean {
  if (typeof ctx.maintenanceMode === 'boolean') return ctx.maintenanceMode;
  return process.env.MAINTENANCE_MODE === 'true';
}

const uuidSchema = z.string().check(z.refine((v) => STRICT_UUID_REGEX.test(v)));

const createClientErrorSchema = z.object({
  routeKey: z.string().check(z.minLength(1), z.maxLength(120)),
  errorCode: z.string().check(z.minLength(1), z.maxLength(64)),
  message: z.string().check(z.minLength(1), z.maxLength(2000)),
  userAgentFamily: z.optional(z.string().check(z.minLength(1), z.maxLength(64))),
});

const otpRequestSchema = z.object({
  channel: z.enum(OTP_CHANNELS),
  destination: z.string().check(z.minLength(4), z.maxLength(160)),
  tenantId: z.optional(uuidSchema),
});

const otpVerifySchema = z.object({
  challengeId: uuidSchema,
  otp: z.string().check(z.refine((v) => OTP_SIX_DIGIT_REGEX.test(v))),
  tenantId: z.optional(uuidSchema),
});

const switchContextSchema = z.object({
  tenantId: uuidSchema,
  roleCode: z.enum(CONTEXT_ROLE_CODES),
});

const ERROR_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'er.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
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

function extractBearerToken(req: IncomingMessage): string | null {
  const rawHeader = Array.isArray(req.headers.authorization)
    ? req.headers.authorization[0]
    : req.headers.authorization;
  if (!rawHeader || typeof rawHeader !== 'string' || !rawHeader.startsWith('Bearer ')) {
    return null;
  }
  const token = rawHeader.slice('Bearer '.length).trim();
  return token.length > 0 ? token : null;
}

async function resolveProductPrincipal(
  req: IncomingMessage,
  ctx: WaveRApiContext
): Promise<WaveRPrincipal | null> {
  const token = extractBearerToken(req);
  if (!token || !ctx.productApiCtx.productSessionSecret) return null;
  const nowSec = Math.floor(Date.now() / 1000);
  const claims = verifyProductSessionToken(token, ctx.productApiCtx.productSessionSecret, nowSec);
  if (!claims) return null;
  const active = await ctx.productApiCtx.repository.isSessionActive(
    claims.tenantId,
    claims.jti,
    hashToken(token),
    claims.role,
    nowSec
  );
  if (!active) return null;
  return {
    userId: claims.sub.toLowerCase(),
    tenantId: claims.tenantId.toLowerCase(),
    role: claims.role,
    expSec: claims.exp,
  };
}

async function ensureRestrictedDbRole(
  pool: QueryablePool,
  txRole?: 'app_runtime'
): Promise<boolean> {
  const now = Date.now();
  const cached = verifiedRoleCache.get(pool);
  if (cached && now - cached.checkedAtMs < WAVE_R_DB_ROLE_CACHE_TTL_MS) {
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
        } catch {
          // ignore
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
  ctx: WaveRApiContext
): Promise<QueryablePool | null> {
  if (!ctx.pool) {
    sendErr(res, 503, 'DATABASE_UNAVAILABLE', 'PostgreSQL database is not configured');
    return null;
  }
  const safe = await ensureRestrictedDbRole(ctx.pool, ctx.txRole);
  if (!safe) {
    sendErr(
      res,
      503,
      'DB_ROLE_UNSAFE',
      'Database connection must use a restricted non-superuser role'
    );
    return null;
  }
  return ctx.pool;
}

function getPgCode(err: unknown): string {
  return typeof err === 'object' && err !== null && 'code' in err
    ? String((err as { code?: unknown }).code ?? '')
    : '';
}

function mapPgError(err: unknown): { status: number; code: string; error: string } {
  const pgCode = getPgCode(err);
  if (pgCode === '23505') return { status: 409, code: 'CONFLICT', error: 'Record already exists' };
  if (pgCode === '23503') {
    return { status: 400, code: 'INVALID_REFERENCE', error: 'Referenced record does not exist' };
  }
  if (pgCode === '23514' || pgCode === '22P02' || pgCode === '22007' || pgCode === '22008') {
    return { status: 400, code: 'VALIDATION_FAILED', error: 'Invalid input value' };
  }
  if (pgCode === '42501') {
    return { status: 403, code: 'FORBIDDEN', error: 'Database permission denied' };
  }
  return { status: 500, code: 'INTERNAL_ERROR', error: 'Request failed safely' };
}

function buildErrorRef(): string {
  return `ERR-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
}

export async function handleWaveRRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: WaveRApiContext
): Promise<boolean> {
  const rawUrl = req.url ?? '/';
  const parsedUrl = new URL(rawUrl, 'http://127.0.0.1');
  const pathname = parsedUrl.pathname;
  if (!pathname.startsWith(WAVE_R_PREFIX)) return false;

  const subpath = pathname.slice(WAVE_R_PREFIX.length);
  const method = (req.method ?? 'GET').toUpperCase();

  try {
    // ── X-03: Public Maintenance & 503 Gate ─────────────────────────────────
    if (subpath === 'health-gate') {
      if (method !== 'GET') {
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET is allowed');
        return true;
      }
      const now = new Date();
      const maintenanceMode = isMaintenanceActive(ctx);
      let dbOk = false;
      let schemaReady = false;

      if (ctx.pool) {
        try {
          await ctx.pool.query('SELECT 1');
          dbOk = true;
          const schemaCheck = await ctx.pool.query(
            `SELECT COUNT(*)::int AS cnt
             FROM information_schema.tables
             WHERE table_schema = 'atithi_product_v1'
               AND table_name = ANY($1::text[])`,
            [['client_error_reports', 'auth_otp_challenges', 'tenant_role_contexts', 'auth_sessions_meta']]
          );
          const cnt = Number((schemaCheck.rows[0] as { cnt?: unknown } | undefined)?.cnt ?? 0);
          schemaReady = cnt === 4;
        } catch {
          dbOk = false;
          schemaReady = false;
        }
      }

      const payload = {
        status: !maintenanceMode && dbOk ? 'READY' : 'DEGRADED',
        dbOk,
        maintenanceMode,
        schemaReady,
        checkedAtUtc: now.toISOString(),
        checkedAtIst: formatIstIso(now),
      };

      if (maintenanceMode) {
        sendJson(res, 503, {
          ok: false,
          code: 'MAINTENANCE_ACTIVE',
          error: 'System is temporarily in maintenance mode',
          data: payload,
        });
        return true;
      }
      if (!ctx.pool) {
        sendJson(res, 503, {
          ok: false,
          code: 'DATABASE_UNAVAILABLE',
          error: 'PostgreSQL database is not configured',
          data: payload,
        });
        return true;
      }
      if (!dbOk) {
        sendJson(res, 503, {
          ok: false,
          code: 'DB_UNREACHABLE',
          error: 'Database readiness check failed',
          data: payload,
        });
        return true;
      }
      sendOk(res, 200, payload);
      return true;
    }

    // ── X-04: Public Offline Queue Policy Metadata ──────────────────────────
    if (subpath === 'offline-queue-status') {
      if (method !== 'GET') {
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET is allowed');
        return true;
      }
      sendOk(res, 200, {
        ...OFFLINE_QUEUE_POLICY,
        allowlist: [...OFFLINE_QUEUE_POLICY.allowlist],
        serverTimeUtc: new Date().toISOString(),
      });
      return true;
    }

    // ── A1: OTP Request (masked last-4, SHA-256 digest, 60s cooldown) ───────
    if (subpath === 'auth/otp-request') {
      if (method !== 'POST') {
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only POST is allowed');
        return true;
      }
      const body = await readJsonBody(req);
      const parsed = otpRequestSchema.safeParse(body);
      if (!parsed.success) {
        sendErr(res, 400, 'VALIDATION_FAILED', 'Valid channel and destination are required');
        return true;
      }
      const principal = await resolveProductPrincipal(req, ctx);
      const requestedTenant = parsed.data.tenantId?.toLowerCase() ?? null;
      if (principal && requestedTenant && requestedTenant !== principal.tenantId) {
        sendErr(res, 403, 'TENANT_MISMATCH', 'Requested tenant does not match active session');
        return true;
      }
      const tenantId = principal?.tenantId ?? requestedTenant;
      if (!tenantId) {
        sendErr(res, 400, 'TENANT_REQUIRED', 'A valid tenant UUID is required');
        return true;
      }
      const destinationMasked = maskOtpDestination(parsed.data.channel, parsed.data.destination);
      if (!destinationMasked) {
        sendErr(
          res,
          400,
          'INVALID_DESTINATION',
          parsed.data.channel === 'PHONE'
            ? 'Provide a valid 10-15 digit phone number'
            : 'Provide a valid email address'
        );
        return true;
      }

      const otpSecret = resolveOtpHmacSecret();
      if (!otpSecret) {
        sendErr(res, 503, 'OTP_SECRET_MISSING', 'OTP signing secret is not configured');
        return true;
      }

      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const otpCode = String(crypto.randomInt(100000, 1000000));
      const otpHash = hashOtpDigest(otpCode, otpSecret);
      const cooldownKey = computeCooldownKey(
        tenantId,
        parsed.data.channel,
        parsed.data.destination,
        otpSecret
      );

      const outcome = await withTenantTx(
        pool,
        { tenantId, role: ctx.txRole },
        async (c) => {
          await c.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [cooldownKey]);

          const recent = await c.query(
            `SELECT cooldown_until
             FROM atithi_product_v1.auth_otp_challenges
             WHERE tenant_id = $1
               AND channel = $2
               AND destination_hmac = $3
               AND cooldown_until > now()
             ORDER BY cooldown_until DESC
             LIMIT 1`,
            [tenantId, parsed.data.channel, cooldownKey]
          );
          if (recent.rows.length > 0) {
            const cdMs = Date.parse(String(recent.rows[0].cooldown_until));
            const retryAfterSec = Math.max(1, Math.ceil((cdMs - Date.now()) / 1000));
            return { kind: 'COOLDOWN' as const, retryAfterSec };
          }

          const inserted = await c.query(
            `INSERT INTO atithi_product_v1.auth_otp_challenges
               (tenant_id, channel, destination_masked, destination_hmac, otp_sha256, attempts, max_attempts, cooldown_until, expires_at, status)
             VALUES ($1, $2, $3, $4, $5, 0, $6, now() + ($7 || ' seconds')::interval, now() + ($8 || ' seconds')::interval, 'PENDING')
             RETURNING id, channel, destination_masked, cooldown_until::text AS cooldown_until, expires_at::text AS expires_at`,
            [
              tenantId,
              parsed.data.channel,
              destinationMasked,
              cooldownKey,
              otpHash,
              OTP_MAX_ATTEMPTS,
              String(OTP_COOLDOWN_SECONDS),
              String(OTP_TTL_SECONDS),
            ]
          );
          const row = inserted.rows[0];
          return {
            kind: 'CREATED' as const,
            data: {
              challengeId: String(row.id),
              channel: String(row.channel),
              maskedDestination: String(row.destination_masked),
              cooldownUntil: new Date(String(row.cooldown_until)).toISOString(),
              expiresAt: new Date(String(row.expires_at)).toISOString(),
              sandboxMode: true as const,
            },
          };
        }
      );

      if (outcome.kind === 'COOLDOWN') {
        sendErr(
          res,
          429,
          'COOLDOWN_ACTIVE',
          `Please wait ${outcome.retryAfterSec}s before requesting another code`,
          { retryAfterSec: outcome.retryAfterSec }
        );
        return true;
      }

      sendOk(res, 201, outcome.data);
      return true;
    }

    // ── A2: OTP Verify (timingSafeEqual SHA-256, expiry, lockout) ───────────
    if (subpath === 'auth/otp-verify') {
      if (method !== 'POST') {
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only POST is allowed');
        return true;
      }
      const body = await readJsonBody(req);
      const parsed = otpVerifySchema.safeParse(body);
      if (!parsed.success) {
        sendErr(res, 400, 'VALIDATION_FAILED', 'Valid challengeId and 6-digit OTP are required');
        return true;
      }
      const principal = await resolveProductPrincipal(req, ctx);
      const requestedTenant = parsed.data.tenantId?.toLowerCase() ?? null;
      if (principal && requestedTenant && requestedTenant !== principal.tenantId) {
        sendErr(res, 403, 'TENANT_MISMATCH', 'Requested tenant does not match active session');
        return true;
      }
      const tenantId = principal?.tenantId ?? requestedTenant;
      if (!tenantId) {
        sendErr(res, 400, 'TENANT_REQUIRED', 'A valid tenant UUID is required');
        return true;
      }

      const otpSecret = resolveOtpHmacSecret();
      if (!otpSecret) {
        sendErr(res, 503, 'OTP_SECRET_MISSING', 'OTP signing secret is not configured');
        return true;
      }

      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const candidateHash = hashOtpDigest(parsed.data.otp, otpSecret);

      const outcome = await withTenantTx(
        pool,
        { tenantId, role: ctx.txRole },
        async (c) => {
          const q = await c.query(
            `SELECT id, destination_masked, otp_sha256, attempts, max_attempts,
                    expires_at::text AS expires_at, consumed_at, status,
                    (expires_at <= now()) AS is_expired
             FROM atithi_product_v1.auth_otp_challenges
             WHERE tenant_id = $1 AND id = $2
             FOR UPDATE`,
            [tenantId, parsed.data.challengeId]
          );
          if (q.rows.length === 0) {
            return { kind: 'NOT_FOUND' as const };
          }
          const row = q.rows[0];
          const status = String(row.status);
          const attempts = Number(row.attempts);
          const maxAttempts = Number(row.max_attempts);
          const maskedDestination = String(row.destination_masked);

          if (status === 'VERIFIED' || row.consumed_at !== null) {
            return { kind: 'CONSUMED' as const };
          }
          if (status === 'LOCKED' || attempts >= maxAttempts) {
            return { kind: 'LOCKED' as const };
          }
          if (status === 'EXPIRED' || Boolean(row.is_expired)) {
            await c.query(
              `UPDATE atithi_product_v1.auth_otp_challenges
               SET status = 'EXPIRED'
               WHERE tenant_id = $1 AND id = $2`,
              [tenantId, parsed.data.challengeId]
            );
            return { kind: 'EXPIRED' as const };
          }

          const matches = safeEqualSha256Hex(candidateHash, String(row.otp_sha256));
          const nextAttempts = attempts + 1;
          if (!matches) {
            const lockedNow = nextAttempts >= maxAttempts;
            await c.query(
              `UPDATE atithi_product_v1.auth_otp_challenges
               SET attempts = $3,
                   status = CASE WHEN $4 THEN 'LOCKED' ELSE status END
               WHERE tenant_id = $1 AND id = $2`,
              [tenantId, parsed.data.challengeId, nextAttempts, lockedNow]
            );
            if (lockedNow) {
              return { kind: 'LOCKED' as const };
            }
            return {
              kind: 'INVALID' as const,
              attemptsRemaining: Math.max(0, maxAttempts - nextAttempts),
            };
          }

          const updated = await c.query(
            `UPDATE atithi_product_v1.auth_otp_challenges
             SET attempts = $3,
                 status = 'VERIFIED',
                 consumed_at = now()
             WHERE tenant_id = $1 AND id = $2
             RETURNING consumed_at::text AS consumed_at`,
            [tenantId, parsed.data.challengeId, nextAttempts]
          );
          return {
            kind: 'VERIFIED' as const,
            data: {
              challengeId: parsed.data.challengeId,
              status: 'VERIFIED' as const,
              maskedDestination,
              verifiedAt: new Date(String(updated.rows[0].consumed_at)).toISOString(),
              sandboxMode: true as const,
            },
          };
        }
      );

      switch (outcome.kind) {
        case 'NOT_FOUND':
          sendErr(res, 404, 'CHALLENGE_NOT_FOUND', 'Verification challenge not found');
          return true;
        case 'CONSUMED':
          sendErr(res, 409, 'CHALLENGE_ALREADY_CONSUMED', 'This verification code has already been used');
          return true;
        case 'LOCKED':
          sendErr(res, 423, 'CHALLENGE_LOCKED', 'Maximum attempts reached; request a new code');
          return true;
        case 'EXPIRED':
          sendErr(res, 410, 'CHALLENGE_EXPIRED', 'Verification code has expired; request a new code');
          return true;
        case 'INVALID':
          sendErr(res, 401, 'INVALID_OTP', 'Incorrect verification code', {
            attemptsRemaining: outcome.attemptsRemaining,
          });
          return true;
        case 'VERIFIED':
          sendOk(res, 200, outcome.data);
          return true;
      }
    }

    // ── Remaining routes strictly require durable product session ───────────
    const authenticatedRoutes = new Set([
      'shell-context',
      'client-errors',
      'auth/contexts',
      'auth/switch-context',
      'auth/session-status',
      'auth/reauth-ping',
    ]);
    if (!authenticatedRoutes.has(subpath)) {
      return false;
    }

    const principal = await resolveProductPrincipal(req, ctx);
    if (!principal) {
      sendErr(res, 401, 'AUTH_REQUIRED', 'Sign in to access shell and auth operations');
      return true;
    }

    // ── X-01: Shell Context ─────────────────────────────────────────────────
    if (subpath === 'shell-context') {
      if (method !== 'GET') {
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET is allowed');
        return true;
      }
      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const data = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (c) => {
          const userQ = await c.query(
            `SELECT display_name FROM atithi_product_v1.users
             WHERE tenant_id = $1 AND id = $2 LIMIT 1`,
            [principal.tenantId, principal.userId]
          );
          const displayLabel =
            userQ.rows.length > 0
              ? String(userQ.rows[0].display_name)
              : `${principal.role} User`;

          let unreadNotificationCount = 0;
          try {
            await c.query('SAVEPOINT wave_r_notif_cnt');
            const notifQ = await c.query(
              `SELECT COUNT(*)::int AS cnt
               FROM atithi_product_v1.shift_alerts sa
               WHERE sa.tenant_id = $1
                 AND ($2 = 'ADMIN' OR sa.worker_user_id = $3)
                 AND NOT EXISTS (
                   SELECT 1 FROM atithi_product_v1.notification_reads nr
                   WHERE nr.tenant_id = sa.tenant_id
                     AND nr.user_id = $3
                     AND nr.item_kind = 'SHIFT_ALERT'
                     AND nr.item_id = sa.id
                 )`,
              [principal.tenantId, principal.role, principal.userId]
            );
            unreadNotificationCount = Number(
              (notifQ.rows[0] as { cnt?: unknown } | undefined)?.cnt ?? 0
            );
            await c.query('RELEASE SAVEPOINT wave_r_notif_cnt');
          } catch {
            try {
              await c.query('ROLLBACK TO SAVEPOINT wave_r_notif_cnt');
            } catch {
              // ignore
            }
            unreadNotificationCount = 0;
          }

          const now = new Date();
          return {
            source: 'PG16_LIVE' as const,
            tenantId: principal.tenantId,
            userId: principal.userId,
            role: principal.role,
            displayLabel,
            unreadNotificationCount,
            maintenanceMode: isMaintenanceActive(ctx),
            serverTimeUtc: now.toISOString(),
            serverTimeIst: formatIstIso(now),
          };
        }
      );

      sendOk(res, 200, data);
      return true;
    }

    // ── X-02: Client Error Reports (POST any auth, GET ADMIN-only) ──────────
    if (subpath === 'client-errors') {
      if (method === 'POST') {
        const body = await readJsonBody(req);
        const parsed = createClientErrorSchema.safeParse(body);
        if (!parsed.success) {
          sendErr(res, 400, 'VALIDATION_FAILED', 'Valid routeKey, errorCode, and message are required');
          return true;
        }
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const errorRef = buildErrorRef();
        const routeKey = sanitizeTokenField(parsed.data.routeKey, '/', 120);
        const errorCode = sanitizeTokenField(parsed.data.errorCode, 'CLIENT_ERROR', 64);
        const scrubbedMessage = scrubClientErrorMessage(parsed.data.message);
        const userAgentFamily = sanitizeTokenField(
          parsed.data.userAgentFamily ?? 'browser',
          'browser',
          64
        );

        const row = await withTenantTx(
          pool,
          { tenantId: principal.tenantId, role: ctx.txRole },
          async (c) => {
            const ins = await c.query(
              `INSERT INTO atithi_product_v1.client_error_reports
                 (tenant_id, actor_user_id, error_ref, route_key, error_code, scrubbed_message, user_agent_family)
               VALUES ($1, $2, $3, $4, $5, $6, $7)
               RETURNING id, error_ref, route_key, error_code, scrubbed_message, user_agent_family, created_at::text AS created_at`,
              [
                principal.tenantId,
                principal.userId,
                errorRef,
                routeKey,
                errorCode,
                scrubbedMessage,
                userAgentFamily,
              ]
            );
            return ins.rows[0];
          }
        );

        sendOk(res, 201, {
          errorRef: String(row.error_ref),
          routeKey: String(row.route_key),
          errorCode: String(row.error_code),
          scrubbedMessage: String(row.scrubbed_message),
          userAgentFamily: String(row.user_agent_family),
          createdAt: String(row.created_at),
        });
        return true;
      }

      if (method === 'GET') {
        if (principal.role !== 'ADMIN') {
          sendErr(res, 403, 'FORBIDDEN', 'Only ADMIN may list client error reports');
          return true;
        }
        const keyset = parseKeysetParams(
          parsedUrl.searchParams,
          ERROR_SORT_ALLOWLIST,
          'createdAt'
        );
        if (!keyset.ok) {
          sendErr(res, 400, keyset.code, keyset.error);
          return true;
        }
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const data = await withTenantTx(
          pool,
          { tenantId: principal.tenantId, role: ctx.txRole },
          async (c) => {
            const ks = buildKeysetClause(keyset.params, 'er.id', 2);
            const params: unknown[] = [
              principal.tenantId,
              ...ks.values,
              keyset.params.limit + 1,
            ];
            const limitIdx = params.length;

            const q = await c.query(
              `SELECT er.id, er.error_ref, er.route_key, er.error_code, er.scrubbed_message,
                      er.user_agent_family, er.created_at::text AS created_at
               FROM atithi_product_v1.client_error_reports er
               WHERE er.tenant_id = $1 AND ${ks.predicateSql}
               ${ks.orderBySql}
               LIMIT $${limitIdx}`,
              params
            );
            const hasMore = q.rows.length > keyset.params.limit;
            const pageRows = hasMore ? q.rows.slice(0, keyset.params.limit) : q.rows;
            const items = pageRows.map((r) => ({
              id: String(r.id),
              errorRef: String(r.error_ref),
              routeKey: String(r.route_key),
              errorCode: String(r.error_code),
              scrubbedMessage: String(r.scrubbed_message),
              userAgentFamily: String(r.user_agent_family),
              createdAt: String(r.created_at),
            }));
            const last = pageRows[pageRows.length - 1];
            const nextCursor =
              hasMore && last
                ? encodeKeysetCursor(
                    keyset.params.sortKey,
                    String(last.created_at),
                    String(last.id)
                  )
                : null;
            return {
              source: 'PG16_LIVE' as const,
              items,
              nextCursor,
            };
          }
        );

        sendOk(res, 200, data);
        return true;
      }

      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET and POST are allowed');
      return true;
    }

    // ── A3: List Caller's Active Tenant/Role Contexts ───────────────────────
    if (subpath === 'auth/contexts') {
      if (method !== 'GET') {
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET is allowed');
        return true;
      }
      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const items = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (c) => {
          const q = await c.query(
            `SELECT id, tenant_id, role_code, display_label, is_active, created_at::text AS created_at
             FROM atithi_product_v1.tenant_role_contexts
             WHERE tenant_id = $1 AND user_id = $2 AND is_active = true
             ORDER BY created_at ASC, id ASC`,
            [principal.tenantId, principal.userId]
          );
          return q.rows.map((r) => ({
            id: String(r.id),
            tenantId: String(r.tenant_id),
            roleCode: String(r.role_code),
            displayLabel: String(r.display_label),
            isActive: Boolean(r.is_active),
            createdAt: String(r.created_at),
          }));
        }
      );

      sendOk(res, 200, {
        source: 'PG16_LIVE' as const,
        currentTenantId: principal.tenantId,
        currentRole: principal.role,
        items,
      });
      return true;
    }

    // ── A3: Switch Context (strictly assigned active context only) ──────────
    if (subpath === 'auth/switch-context') {
      if (method !== 'POST') {
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only POST is allowed');
        return true;
      }
      const body = await readJsonBody(req);
      const rawRoleCode = typeof body.roleCode === 'string' ? body.roleCode : '';
      if (uuidSchema.safeParse(body.tenantId).success && rawRoleCode === 'OPERATOR') {
        sendErr(res, 403, 'CONTEXT_NOT_ASSIGNED', 'Requested role context is not assigned');
        return true;
      }
      const parsed = switchContextSchema.safeParse(body);
      if (!parsed.success) {
        sendErr(res, 400, 'VALIDATION_FAILED', 'Valid tenantId and roleCode are required');
        return true;
      }
      const targetTenant = parsed.data.tenantId.toLowerCase();
      if (targetTenant !== principal.tenantId) {
        sendErr(res, 403, 'CONTEXT_NOT_ASSIGNED', 'Requested tenant context is not assigned');
        return true;
      }
      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const switched = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (c) => {
          const q = await c.query(
            `SELECT id, tenant_id, role_code, display_label
             FROM atithi_product_v1.tenant_role_contexts
             WHERE tenant_id = $1 AND user_id = $2 AND role_code = $3 AND is_active = true
             LIMIT 1`,
            [principal.tenantId, principal.userId, parsed.data.roleCode]
          );
          if (q.rows.length === 0) return null;
          return q.rows[0];
        }
      );

      if (!switched) {
        sendErr(res, 403, 'CONTEXT_NOT_ASSIGNED', 'Requested role context is not assigned');
        return true;
      }

      sendOk(res, 200, {
        id: String(switched.id),
        tenantId: String(switched.tenant_id),
        roleCode: String(switched.role_code),
        displayLabel: String(switched.display_label),
        switchedAt: new Date().toISOString(),
        tokenPersistedInBrowser: false as const,
      });
      return true;
    }

    // ── A4: Session Status (metadata countdown only; zero tokens) ───────────
    if (subpath === 'auth/session-status') {
      if (method !== 'GET') {
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET is allowed');
        return true;
      }
      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const status = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (c) => {
          const q = await c.query(
            `SELECT id, role_code, expires_at::text AS expires_at, last_seen_at::text AS last_seen_at
             FROM atithi_product_v1.auth_sessions_meta
             WHERE tenant_id = $1 AND user_id = $2 AND revoked_at IS NULL
             ORDER BY created_at DESC, id DESC
             LIMIT 1`,
            [principal.tenantId, principal.userId]
          );
          const nowMs = Date.now();
          if (q.rows.length === 0) {
            const fallbackExpMs = principal.expSec * 1000;
            return {
              source: 'PG16_LIVE' as const,
              hasActiveMeta: false,
              sessionMetaId: null,
              roleCode: principal.role,
              expiresAt: new Date(fallbackExpMs).toISOString(),
              secondsRemaining: Math.max(0, Math.floor((fallbackExpMs - nowMs) / 1000)),
              lastSeenAt: null,
              draftSafeInMemoryOnly: true as const,
            };
          }
          const row = q.rows[0];
          const expIso = new Date(String(row.expires_at)).toISOString();
          const expMs = Date.parse(expIso);
          return {
            source: 'PG16_LIVE' as const,
            hasActiveMeta: true,
            sessionMetaId: String(row.id),
            roleCode: String(row.role_code),
            expiresAt: expIso,
            secondsRemaining: Math.max(0, Math.floor((expMs - nowMs) / 1000)),
            lastSeenAt: new Date(String(row.last_seen_at)).toISOString(),
            draftSafeInMemoryOnly: true as const,
          };
        }
      );

      sendOk(res, 200, status);
      return true;
    }

    // ── A4: Draft-Safe Re-Auth Ping (no token issued/persisted) ─────────────
    if (subpath === 'auth/reauth-ping') {
      if (method !== 'POST') {
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only POST is allowed');
        return true;
      }
      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const ping = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (c) => {
          const existing = await c.query(
            `SELECT id, expires_at::text AS expires_at
             FROM atithi_product_v1.auth_sessions_meta
             WHERE tenant_id = $1 AND user_id = $2 AND revoked_at IS NULL
             ORDER BY created_at DESC, id DESC
             LIMIT 1`,
            [principal.tenantId, principal.userId]
          );
          const now = new Date();
          let sessionMetaId: string;
          let expIso: string;

          if (existing.rows.length > 0) {
            const upd = await c.query(
              `UPDATE atithi_product_v1.auth_sessions_meta
               SET last_seen_at = now(),
                   expires_at = to_timestamp($3)
               WHERE tenant_id = $1 AND id = $2 AND revoked_at IS NULL
               RETURNING id, expires_at::text AS expires_at`,
              [principal.tenantId, existing.rows[0].id, principal.expSec]
            );
            sessionMetaId = String(upd.rows[0].id);
            expIso = new Date(String(upd.rows[0].expires_at)).toISOString();
          } else {
            const ins = await c.query(
              `INSERT INTO atithi_product_v1.auth_sessions_meta
                 (tenant_id, user_id, role_code, expires_at, last_seen_at)
               VALUES ($1, $2, $3, to_timestamp($4), now())
               RETURNING id, expires_at::text AS expires_at`,
              [principal.tenantId, principal.userId, principal.role, principal.expSec]
            );
            sessionMetaId = String(ins.rows[0].id);
            expIso = new Date(String(ins.rows[0].expires_at)).toISOString();
          }

          return {
            acknowledged: true as const,
            sessionMetaId,
            draftSafeInMemoryOnly: true as const,
            expiresAt: expIso,
            secondsRemaining: Math.max(0, Math.floor((Date.parse(expIso) - now.getTime()) / 1000)),
            serverTimeUtc: now.toISOString(),
            serverTimeIst: formatIstIso(now),
          };
        }
      );

      sendOk(res, 200, ping);
      return true;
    }

    return false;
  } catch (err) {
    if (err instanceof PayloadTooLargeError) {
      sendErr(res, 413, 'PAYLOAD_TOO_LARGE', 'Request payload exceeds 16 KB limit');
      return true;
    }
    if (err instanceof InvalidJsonError) {
      sendErr(res, 400, 'INVALID_JSON', 'Request body must be valid JSON');
      return true;
    }
    if (err instanceof KeysetCursorError) {
      sendErr(res, 400, 'INVALID_CURSOR', 'Pagination cursor is invalid');
      return true;
    }
    const mapped = mapPgError(err);
    sendErr(res, mapped.status, mapped.code, mapped.error);
    return true;
  }
}
