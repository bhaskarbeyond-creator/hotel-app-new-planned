/**
 * AtithiOps V14.76.0 — Wave X Dynamic Event Team Lead & Optional Buyer Appreciation Bonus
 * Mounted under `/api/wave-x/*`:
 *   - GET  /api/wave-x/opt-in
 *   - POST /api/wave-x/opt-in
 *   - POST /api/wave-x/team-leads/nominate
 *   - POST /api/wave-x/team-leads/no-show-sweep
 *   - GET  /api/wave-x/team-leads?bookingId=...
 *   - POST /api/wave-x/team-leads/:id/veto
 *   - POST /api/wave-x/team-leads/:id/transition
 *   - POST /api/wave-x/team-leads/:id/evaluate-booster
 *   - GET  /api/wave-x/team-leads/:id/attestations
 *   - POST /api/wave-x/team-leads/:id/attestations
 *   - POST /api/wave-x/payout-bonus
 *
 * Strict Invariants:
 *   - ₹0 worker fee forever (`worker_fee_paise = 0` untouched), ZERO worker wallet,
 *     ZERO customer tip collection / escrow / pooling / cash splitting.
 *   - Team Lead NEVER approves attendance, OT, payouts, or disputes,
 *     and NEVER writes `attendance_events`.
 *   - Zero-gaming booster reads strictly independent DB signals — NEVER reads `team_lead_attestations`.
 *   - Forced-RLS tenant-scoped transactions (`withTenantTx`) with per-(tenant, booking) advisory lock.
 *   - 60s TTL restricted DB role guard (`!rolsuper && !rolbypassrls` -> `503 DB_ROLE_UNSAFE`).
 *   - PII scrubber on veto reasons and attestation notes; masked worker aliases only.
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import * as z from 'zod/mini';
import { STRICT_UUID_REGEX, withTenantTx, type QueryablePool } from './db';
import {
  hashToken,
  verifyProductSessionToken,
  type ProductApiContext,
  type ProductRole,
} from './productApi';

interface QueryableClient {
  query(text: string, values?: unknown[]): Promise<{ rows: unknown[] }>;
}

const WAVE_X_PREFIX = '/api/wave-x/';
const MAX_BODY_BYTES = 16 * 1024;
export const WAVE_X_DB_ROLE_CACHE_TTL_MS = 60_000;

export const DEFAULT_STIPEND_PAISE = 20_000;
export const DEFAULT_BOOSTER_PAISE = 10_000;
export const MAX_STIPEND_OR_BOOSTER_PAISE = 200_000;
export const MAX_BONUS_PAISE = 500_000; // ₹5,000 per shift safety cap

export const TEAM_LEAD_STATUSES = [
  'ASSIGNED',
  'AT_RISK',
  'BACKUP_ACTIVATED',
  'NO_LEAD_FALLBACK',
  'REVOKED',
  'COMPLETED',
] as const;
export type TeamLeadStatus = (typeof TEAM_LEAD_STATUSES)[number];

export const ATTESTATION_TYPES = [
  'CHECK_IN_WITNESS',
  'CHECK_OUT_WITNESS',
  'INCIDENT',
  'QUALITY_NOTE',
] as const;
export type AttestationType = (typeof ATTESTATION_TYPES)[number];

const CONTROL_CHARS_REGEX = /[\u0000-\u001F\u007F]/g;
const BEARER_REGEX = /\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/gi;
const JWT_LIKE_REGEX = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\b/g;
const EMAIL_REGEX = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PAN_REGEX = /\b[A-Z]{5}\d{4}[A-Z]\b/gi;
const AADHAAR_REGEX = /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g;
const PHONE_IN_REGEX = /(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}\b/g;
const TEN_DIGIT_REGEX = /\b\d{10}\b/g;
const EXACT_GPS_PAIR_REGEX = /-?\d{1,3}\.\d{3,}\s*,\s*-?\d{1,3}\.\d{3,}/g;
const OTP_KV_REGEX = /\b(otp|code|pin|token|api_key|apikey|upi)\s*[:=]\s*[^\s&;,]+/gi;

const MAX_TEXT_LENGTH = 240;

const TEAM_LEAD_TRANSITION_MATRIX: Readonly<Record<TeamLeadStatus, readonly TeamLeadStatus[]>> = {
  ASSIGNED: ['AT_RISK', 'BACKUP_ACTIVATED', 'NO_LEAD_FALLBACK', 'REVOKED', 'COMPLETED'],
  AT_RISK: ['BACKUP_ACTIVATED', 'NO_LEAD_FALLBACK', 'REVOKED', 'COMPLETED'],
  BACKUP_ACTIVATED: ['AT_RISK', 'NO_LEAD_FALLBACK', 'REVOKED', 'COMPLETED'],
  NO_LEAD_FALLBACK: [],
  REVOKED: [],
  COMPLETED: [],
};

/**
 * Pure transition validator for Dynamic Event Team Lead lifecycle.
 * `NO_LEAD_FALLBACK`, `REVOKED`, and `COMPLETED` are strictly terminal.
 */
export function isValidTeamLeadTransition(from: TeamLeadStatus, to: TeamLeadStatus): boolean {
  return TEAM_LEAD_TRANSITION_MATRIX[from].includes(to);
}

/**
 * Scrubs raw PII, tokens, emails, phones, PAN/Aadhaar, OTPs, UPI tags, exact GPS, and control chars.
 */
export function scrubTeamLeadText(raw: string): string {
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
  return cleaned.length > MAX_TEXT_LENGTH ? cleaned.slice(0, MAX_TEXT_LENGTH) : cleaned;
}

/**
 * Strict integer bounds validator for optional hotel-funded appreciation bonus (`0..500000` paise).
 */
export function validateBonusPaise(value: unknown): { ok: true; value: number } | { ok: false; error: string } {
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value)) {
    return { ok: false, error: 'bonusPaise must be an integer in paise' };
  }
  if (value < 0) {
    return { ok: false, error: 'bonusPaise cannot be negative' };
  }
  if (value > MAX_BONUS_PAISE) {
    return { ok: false, error: `bonusPaise cannot exceed ${MAX_BONUS_PAISE} paise (INR 5,000)` };
  }
  return { ok: true, value };
}

/**
 * Deterministic masked worker alias derived solely from UUID suffix (zero PII).
 */
export function maskWorkerAlias(workerId: string | null | undefined): string {
  if (!workerId) return 'NO-LEAD';
  const hex = workerId.replace(/-/g, '').slice(-4).toUpperCase();
  return `WRK-${hex}`;
}

export interface WaveXApiContext {
  pool: QueryablePool | null;
  productApiCtx: ProductApiContext;
  txRole?: 'app_runtime';
}

interface WaveXPrincipal {
  userId: string;
  tenantId: string;
  role: ProductRole;
}

const verifiedRoleCache = new WeakMap<
  QueryablePool,
  { isSafe: boolean; checkedAtMs: number }
>();

export function clearWaveXRestrictedDbRoleCacheForPool(pool: QueryablePool): void {
  verifiedRoleCache.delete(pool);
}

const optInBodySchema = z.object({
  leadOptIn: z.boolean(),
  workerId: z.optional(z.string().check(z.refine((v) => STRICT_UUID_REGEX.test(v)))),
});

const nominateBodySchema = z.object({
  bookingId: z.string().check(z.refine((v) => STRICT_UUID_REGEX.test(v))),
  stipendPaise: z.optional(
    z.number().check(z.int(), z.minimum(0), z.maximum(MAX_STIPEND_OR_BOOSTER_PAISE))
  ),
  boosterPaise: z.optional(
    z.number().check(z.int(), z.minimum(0), z.maximum(MAX_STIPEND_OR_BOOSTER_PAISE))
  ),
});

const vetoBodySchema = z.object({
  reason: z.string().check(z.minLength(3), z.maxLength(400)),
  expectedRowVersion: z.number().check(z.int(), z.minimum(1)),
});

const transitionBodySchema = z.object({
  status: z.enum(TEAM_LEAD_STATUSES),
  expectedRowVersion: z.number().check(z.int(), z.minimum(1)),
  reason: z.optional(z.string().check(z.minLength(3), z.maxLength(400))),
});

const createAttestationBodySchema = z.object({
  workerAlias: z.string().check(z.minLength(2), z.maxLength(48)),
  attestationType: z.enum(ATTESTATION_TYPES),
  note: z.string().check(z.minLength(2), z.maxLength(400)),
});

const payoutBonusBodySchema = z.object({
  bookingId: z.string().check(z.refine((v) => STRICT_UUID_REGEX.test(v))),
  workerId: z.string().check(z.refine((v) => STRICT_UUID_REGEX.test(v))),
  bonusPaise: z.number().check(z.int(), z.minimum(0), z.maximum(MAX_BONUS_PAISE)),
});

const noShowSweepBodySchema = z.object({
  bookingId: z.optional(z.string().check(z.refine((v) => STRICT_UUID_REGEX.test(v)))),
  graceMinutes: z.optional(z.number().check(z.int(), z.minimum(0), z.maximum(120))),
  autoPromote: z.optional(z.boolean()),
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

async function readOptionalJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BODY_BYTES) throw new PayloadTooLargeError();
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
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

async function resolvePrincipal(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: WaveXApiContext,
  allowedRoles: readonly ProductRole[]
): Promise<WaveXPrincipal | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    sendErr(res, 401, 'AUTH_REQUIRED', 'Sign in to access Team Lead controls');
    return null;
  }
  const rawToken = authHeader.slice(7).trim();
  if (!rawToken) {
    sendErr(res, 401, 'AUTH_REQUIRED', 'Sign in to access Team Lead controls');
    return null;
  }
  const nowSec = Math.floor(Date.now() / 1000);
  const claims = verifyProductSessionToken(rawToken, ctx.productApiCtx.productSessionSecret, nowSec);
  if (!claims) {
    sendErr(res, 401, 'AUTH_REQUIRED', 'Invalid or expired session token');
    return null;
  }
  const active = await ctx.productApiCtx.repository.isSessionActive(
    claims.tenantId,
    claims.jti,
    hashToken(rawToken),
    claims.role,
    nowSec
  );
  if (!active) {
    sendErr(res, 401, 'AUTH_REQUIRED', 'Session has been revoked or expired');
    return null;
  }
  const role = claims.role as ProductRole;
  if (!allowedRoles.includes(role)) {
    sendErr(res, 403, 'FORBIDDEN', 'Your role is not authorized for this Team Lead action');
    return null;
  }
  return {
    userId: claims.sub.toLowerCase(),
    tenantId: claims.tenantId.toLowerCase(),
    role,
  };
}

async function requireSafePool(
  res: ServerResponse,
  ctx: WaveXApiContext
): Promise<QueryablePool | null> {
  if (!ctx.pool) {
    sendErr(res, 503, 'DATABASE_UNAVAILABLE', 'Database connection is not configured');
    return null;
  }
  const now = Date.now();
  const cached = verifiedRoleCache.get(ctx.pool);
  if (cached && now - cached.checkedAtMs < WAVE_X_DB_ROLE_CACHE_TTL_MS) {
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

function mapLeadRow(row: Record<string, unknown>) {
  const workerId = row.worker_id ? String(row.worker_id) : null;
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    bookingId: String(row.booking_id),
    workerId,
    workerAlias: maskWorkerAlias(workerId),
    assignedByUserId: String(row.assigned_by_user_id),
    status: String(row.status) as TeamLeadStatus,
    isColdStart: Boolean(row.is_cold_start),
    validFrom: String(row.valid_from_text ?? row.valid_from),
    validUntil: String(row.valid_until_text ?? row.valid_until),
    stipendPaise: Number(row.stipend_paise),
    boosterPaise: Number(row.booster_paise),
    boosterUnlocked: Boolean(row.booster_unlocked),
    vetoReason: row.veto_reason ? String(row.veto_reason) : null,
    rowVersion: Number(row.row_version),
    createdAt: String(row.created_at_text ?? row.created_at),
    updatedAt: String(row.updated_at_text ?? row.updated_at),
  };
}

function mapAttestationRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    bookingId: String(row.booking_id),
    leadAssignmentId: String(row.lead_assignment_id),
    workerAlias: String(row.worker_alias),
    attestationType: String(row.attestation_type) as AttestationType,
    noteScrubbed: String(row.note_scrubbed),
    createdAt: String(row.created_at_text ?? row.created_at),
  };
}

interface TablePresence {
  hasDirectShift: boolean;
  hasAttendance: boolean;
  hasIncidents: boolean;
  hasRatings: boolean;
}

async function checkTablePresence(client: QueryableClient): Promise<TablePresence> {
  const q = await client.query(
    `SELECT
       to_regclass('atithi_product_v1.worker_shift_assignments') IS NOT NULL AS has_direct,
       to_regclass('atithi_product_v1.attendance_events') IS NOT NULL AS has_att,
       to_regclass('atithi_product_v1.incident_reports') IS NOT NULL AS has_inc,
       to_regclass('atithi_product_v1.shift_ratings') IS NOT NULL AS has_rat`
  );
  const r = (q.rows[0] ?? {}) as Record<string, unknown>;
  return {
    hasDirectShift: Boolean(r.has_direct),
    hasAttendance: Boolean(r.has_att),
    hasIncidents: Boolean(r.has_inc),
    hasRatings: Boolean(r.has_rat),
  };
}

interface RotationCandidate {
  workerId: string;
  verifiedShifts: number;
  lastLedAt: string | null;
  recentLeads30d: number;
}

/**
 * Selects the next eligible Event Team Lead candidate under Model 4 Tiered Merit-Pool
 * + Fair Cooldown Rotation, combining Agency-supplied and Direct-Book accepted workers.
 *
 * Returns `{ candidate: null, isColdStart: false }` when no eligible worker exists.
 */
async function selectRotationCandidate(
  client: QueryableClient,
  tenantId: string,
  bookingId: string,
  excludeWorkerIds: string[]
): Promise<{ candidate: RotationCandidate | null; isColdStart: boolean }> {
  const tbl = await checkTablePresence(client);

  // 1. Gather accepted worker user IDs on this booking (both agency-supplied and direct-book).
  const directUnion = tbl.hasDirectShift
    ? `UNION
       SELECT wsa.worker_user_id AS worker_id
       FROM atithi_product_v1.worker_shift_assignments wsa
       WHERE wsa.tenant_id = $1
         AND wsa.booking_id = $2
         AND wsa.status IN ('ACTIVE', 'CONFIRMED')`
    : '';

  // 2. Completed verified shifts count (both CHECK_IN and CHECK_OUT recorded).
  const verifiedExpr = tbl.hasAttendance
    ? `(
         SELECT COUNT(DISTINCT a2.booking_id)::int
         FROM atithi_product_v1.assignments a2
         JOIN atithi_product_v1.workers w2
           ON w2.tenant_id = a2.tenant_id AND w2.id = a2.worker_id
         WHERE a2.tenant_id = $1
           AND w2.user_id = bp.worker_id
           AND EXISTS (
             SELECT 1 FROM atithi_product_v1.attendance_events ae_in
             WHERE ae_in.tenant_id = a2.tenant_id
               AND ae_in.assignment_id = a2.id
               AND ae_in.event_type = 'CHECK_IN'
           )
           AND EXISTS (
             SELECT 1 FROM atithi_product_v1.attendance_events ae_out
             WHERE ae_out.tenant_id = a2.tenant_id
               AND ae_out.assignment_id = a2.id
               AND ae_out.event_type = 'CHECK_OUT'
           )
       )`
    : `0`;

  // 3. Serious open/under-review incidents check in last 90 days (uses verified columns only:
  // `incident_reports` has booking_id, category, status, reporter_user_id, created_at — no subject_user_id).
  const incidentExclusion = tbl.hasIncidents
    ? `AND NOT EXISTS (
         SELECT 1
         FROM atithi_product_v1.incident_reports ir
         WHERE ir.tenant_id = $1
           AND ir.booking_id IS NOT NULL
           AND ir.category IN ('HARASSMENT', 'NO_SHOW_SAFETY')
           AND ir.status IN ('OPEN', 'UNDER_REVIEW')
           AND ir.created_at > now() - interval '90 days'
           AND ir.reporter_user_id <> bp.worker_id
           AND (
             EXISTS (
               SELECT 1
               FROM atithi_product_v1.assignments ai
               JOIN atithi_product_v1.workers wi
                 ON wi.tenant_id = ai.tenant_id AND wi.id = ai.worker_id
               WHERE ai.tenant_id = $1
                 AND ai.booking_id = ir.booking_id
                 AND wi.user_id = bp.worker_id
                 AND ai.status = 'ACCEPTED'
             )
             ${
               tbl.hasDirectShift
                 ? `OR EXISTS (
                      SELECT 1
                      FROM atithi_product_v1.worker_shift_assignments wsi
                      WHERE wsi.tenant_id = $1
                        AND wsi.booking_id = ir.booking_id
                        AND wsi.worker_user_id = bp.worker_id
                        AND wsi.status IN ('ACTIVE', 'CONFIRMED')
                    )`
                 : ''
             }
           )
       )`
    : '';

  const poolQ = await client.query(
    `WITH booking_pool AS (
       SELECT DISTINCT w.user_id AS worker_id
       FROM atithi_product_v1.assignments a
       JOIN atithi_product_v1.workers w
         ON w.tenant_id = a.tenant_id AND w.id = a.worker_id
       WHERE a.tenant_id = $1
         AND a.booking_id = $2
         AND a.status = 'ACCEPTED'
         AND w.user_id IS NOT NULL
       ${directUnion}
     ),
     eligible_base AS (
       SELECT
         bp.worker_id,
         ${verifiedExpr} AS verified_shifts,
         (
           SELECT MAX(btl_last.valid_until)
           FROM atithi_product_v1.booking_team_leads btl_last
           WHERE btl_last.tenant_id = $1
             AND btl_last.worker_id = bp.worker_id
             AND btl_last.status IN ('ASSIGNED', 'BACKUP_ACTIVATED', 'COMPLETED', 'AT_RISK')
         ) AS last_led_at,
         (
           SELECT COUNT(*)::int
           FROM atithi_product_v1.booking_team_leads btl_30
           WHERE btl_30.tenant_id = $1
             AND btl_30.worker_id = bp.worker_id
             AND btl_30.status IN ('ASSIGNED', 'BACKUP_ACTIVATED', 'COMPLETED', 'AT_RISK')
             AND btl_30.valid_from > now() - interval '30 days'
         ) AS recent_leads_30d,
         (
           SELECT COUNT(*)::int
           FROM atithi_product_v1.booking_team_leads btl_7
           WHERE btl_7.tenant_id = $1
             AND btl_7.worker_id = bp.worker_id
             AND btl_7.status IN ('ASSIGNED', 'BACKUP_ACTIVATED', 'COMPLETED', 'AT_RISK')
             AND btl_7.valid_from > now() - interval '7 days'
         ) AS recent_leads_7d,
         EXISTS (
           SELECT 1
           FROM atithi_product_v1.booking_team_leads btl_cool
           WHERE btl_cool.tenant_id = $1
             AND btl_cool.worker_id = bp.worker_id
             AND btl_cool.status IN ('ASSIGNED', 'BACKUP_ACTIVATED', 'COMPLETED', 'AT_RISK')
             AND btl_cool.valid_until > now() - interval '72 hours'
         ) AS in_cooldown,
         EXISTS (
           SELECT 1
           FROM atithi_product_v1.booking_team_leads btl_rev
           WHERE btl_rev.tenant_id = $1
             AND btl_rev.booking_id = $2
             AND btl_rev.worker_id = bp.worker_id
             AND btl_rev.status = 'REVOKED'
         ) AS already_vetoed
       FROM booking_pool bp
       JOIN atithi_product_v1.team_lead_opt_ins opt
         ON opt.tenant_id = $1
        AND opt.worker_id = bp.worker_id
        AND opt.lead_opt_in = true
       WHERE NOT (bp.worker_id = ANY($3::uuid[]))
       ${incidentExclusion}
     )
     SELECT
       worker_id,
       verified_shifts,
       last_led_at::text AS last_led_at_text,
       recent_leads_30d
     FROM eligible_base
     WHERE NOT in_cooldown
       AND NOT already_vetoed
       AND recent_leads_7d < 2
     ORDER BY last_led_at ASC NULLS FIRST, recent_leads_30d ASC, worker_id ASC`,
    [tenantId, bookingId, excludeWorkerIds]
  );

  const allEligible = (poolQ.rows as Array<Record<string, unknown>>).map((r) => ({
    workerId: String(r.worker_id),
    verifiedShifts: Number(r.verified_shifts ?? 0),
    lastLedAt: r.last_led_at_text ? String(r.last_led_at_text) : null,
    recentLeads30d: Number(r.recent_leads_30d ?? 0),
  }));

  if (allEligible.length === 0) {
    return { candidate: null, isColdStart: false };
  }

  // Model 4 Cold-Start Relaxation: prefer ≥5 verified shifts when ≥2 workers qualify;
  // otherwise gracefully relax to ≥0 shifts with `isColdStart = true`.
  const experienced = allEligible.filter((c) => c.verifiedShifts >= 5);
  if (experienced.length >= 2) {
    return { candidate: experienced[0], isColdStart: false };
  }
  return { candidate: allEligible[0], isColdStart: true };
}

type BookingAccessResult =
  | { ok: true }
  | { ok: false; kind: 'NOT_FOUND' | 'FORBIDDEN' | 'AGENCY_NOT_ASSIGNED' };

/**
 * Verifies booking existence and tenant-scoped actor authorization inside `withTenantTx`:
 *   - `ADMIN`: allowed for any booking in the tenant.
 *   - `BUYER`: must own `bookings.buyer_user_id`.
 *   - `AGENCY`: must have an ACCEPTED `shift_quotes` row OR active assignment
 *     (`assignments.status = 'ACCEPTED'` joined to `workers.agency_id`, or
 *     `worker_shift_assignments.status IN ('ACTIVE','CONFIRMED')` with `agency_user_id = principal.userId`).
 */
async function assertBookingActorAccess(
  client: QueryableClient,
  tenantId: string,
  bookingId: string,
  principal: WaveXPrincipal
): Promise<BookingAccessResult> {
  const bQ = await client.query(
    `SELECT buyer_user_id
     FROM atithi_product_v1.bookings
     WHERE tenant_id = $1 AND id = $2
     LIMIT 1`,
    [tenantId, bookingId]
  );
  const booking = bQ.rows[0] as { buyer_user_id?: unknown } | undefined;
  if (!booking) {
    return { ok: false, kind: 'NOT_FOUND' };
  }
  if (principal.role === 'ADMIN') {
    return { ok: true };
  }
  if (principal.role === 'BUYER') {
    return String(booking.buyer_user_id).toLowerCase() === principal.userId
      ? { ok: true }
      : { ok: false, kind: 'FORBIDDEN' };
  }
  if (principal.role === 'AGENCY') {
    const tblQ = await client.query(
      `SELECT
         to_regclass('atithi_product_v1.shift_quotes') IS NOT NULL AS has_quotes,
         to_regclass('atithi_product_v1.worker_shift_assignments') IS NOT NULL AS has_direct`
    );
    const tbl = (tblQ.rows[0] ?? {}) as { has_quotes?: boolean; has_direct?: boolean };
    const checks: string[] = [
      `EXISTS (
         SELECT 1
         FROM atithi_product_v1.assignments a
         JOIN atithi_product_v1.workers w
           ON w.tenant_id = a.tenant_id AND w.id = a.worker_id
         WHERE a.tenant_id = $1
           AND a.booking_id = $2
           AND a.status = 'ACCEPTED'
           AND w.agency_id = $3
       )`,
    ];
    if (tbl.has_quotes) {
      checks.push(
        `EXISTS (
           SELECT 1
           FROM atithi_product_v1.shift_quotes sq
           WHERE sq.tenant_id = $1
             AND sq.booking_id = $2
             AND sq.agency_user_id = $3
             AND sq.status = 'ACCEPTED'
         )`
      );
    }
    if (tbl.has_direct) {
      checks.push(
        `EXISTS (
           SELECT 1
           FROM atithi_product_v1.worker_shift_assignments wsa
           WHERE wsa.tenant_id = $1
             AND wsa.booking_id = $2
             AND wsa.agency_user_id = $3
             AND wsa.status IN ('ACTIVE', 'CONFIRMED')
         )`
      );
    }
    const authQ = await client.query(
      `SELECT (${checks.join(' OR ')}) AS assigned`,
      [tenantId, bookingId, principal.userId]
    );
    const assigned = Boolean((authQ.rows[0] as { assigned?: unknown } | undefined)?.assigned);
    return assigned ? { ok: true } : { ok: false, kind: 'AGENCY_NOT_ASSIGNED' };
  }
  return { ok: false, kind: 'FORBIDDEN' };
}

export interface TeamLeadNoShowPromotion {
  bookingId: string;
  leadId: string;
  workerId: string;
  workerAlias: string;
}

export interface TeamLeadNoShowSweepResult {
  flippedCount: number;
  atRiskLeadIds: string[];
  promotedLeads: TeamLeadNoShowPromotion[];
  fallbackBookingIds: string[];
}

export interface TeamLeadNoShowSweepOptions {
  autoPromote?: boolean;
  actorUserId?: string;
}

/**
 * Pure transaction-scoped T-15min no-show flipper (works inside `withTenantTx` under FORCE RLS).
 * Transitions `ASSIGNED` / `BACKUP_ACTIVATED` leads whose `valid_from <= now() + graceMinutes`
 * and who have NO `CHECK_IN` event in `atithi_product_v1.attendance_events` for that booking
 * to `AT_RISK`, bumping `row_version`.
 *
 * When `options.autoPromote === true`, atomically promotes the next eligible non-vetoed,
 * non-at-risk qualified worker on each affected booking (`BACKUP_ACTIVATED`) or inserts
 * `NO_LEAD_FALLBACK` when the eligible pool is empty.
 */
export async function runTeamLeadNoShowSweep(
  client: QueryableClient,
  tenantId: string,
  graceMinutes = 15,
  bookingId?: string,
  options?: TeamLeadNoShowSweepOptions
): Promise<TeamLeadNoShowSweepResult> {
  if (!STRICT_UUID_REGEX.test(tenantId)) {
    return { flippedCount: 0, atRiskLeadIds: [], promotedLeads: [], fallbackBookingIds: [] };
  }
  if (bookingId !== undefined && !STRICT_UUID_REGEX.test(bookingId)) {
    return { flippedCount: 0, atRiskLeadIds: [], promotedLeads: [], fallbackBookingIds: [] };
  }
  const normalizedTenantId = tenantId.toLowerCase();
  const safeGrace =
    Number.isInteger(graceMinutes) && graceMinutes >= 0 && graceMinutes <= 120 ? graceMinutes : 15;
  const autoPromote = options?.autoPromote === true;

  const tblQ = await client.query(
    `SELECT to_regclass('atithi_product_v1.attendance_events') IS NOT NULL AS has_att`
  );
  const hasAtt = Boolean((tblQ.rows[0] as { has_att?: unknown } | undefined)?.has_att);
  if (!hasAtt) {
    return { flippedCount: 0, atRiskLeadIds: [], promotedLeads: [], fallbackBookingIds: [] };
  }

  const params: unknown[] = [normalizedTenantId, safeGrace];
  let bookingFilterSql = '';
  if (bookingId) {
    params.push(bookingId.toLowerCase());
    bookingFilterSql = ` AND btl.booking_id = $3`;
  }

  const updQ = await client.query(
    `UPDATE atithi_product_v1.booking_team_leads btl
     SET status = 'AT_RISK',
         row_version = btl.row_version + 1,
         updated_at = now()
     WHERE btl.tenant_id = $1
       AND btl.status IN ('ASSIGNED', 'BACKUP_ACTIVATED')
       AND btl.worker_id IS NOT NULL
       AND btl.valid_from <= now() + make_interval(mins => $2::int)${bookingFilterSql}
       AND NOT EXISTS (
         SELECT 1
         FROM atithi_product_v1.attendance_events ae
         JOIN atithi_product_v1.assignments a
           ON a.tenant_id = ae.tenant_id
          AND a.booking_id = ae.booking_id
          AND a.id = ae.assignment_id
         JOIN atithi_product_v1.workers w
           ON w.tenant_id = a.tenant_id
          AND w.id = a.worker_id
         WHERE ae.tenant_id = btl.tenant_id
           AND ae.booking_id = btl.booking_id
           AND a.status = 'ACCEPTED'
           AND w.user_id = btl.worker_id
           AND ae.event_type = 'CHECK_IN'
       )
     RETURNING btl.id, btl.booking_id, btl.worker_id, btl.assigned_by_user_id,
               btl.valid_from::text AS valid_from_text,
               btl.valid_until::text AS valid_until_text,
               btl.stipend_paise, btl.booster_paise`,
    params
  );

  const flippedRows = updQ.rows as Array<Record<string, unknown>>;
  const atRiskLeadIds = flippedRows.map((r) => String(r.id));
  const promotedLeads: TeamLeadNoShowPromotion[] = [];
  const fallbackBookingIds: string[] = [];

  if (autoPromote && flippedRows.length > 0) {
    for (const row of flippedRows) {
      const rowBookingId = String(row.booking_id);
      await client.query(
        `SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))`,
        [normalizedTenantId, rowBookingId]
      );

      // Guard against concurrent activation on the same booking.
      const activeQ = await client.query(
        `SELECT id
         FROM atithi_product_v1.booking_team_leads
         WHERE tenant_id = $1
           AND booking_id = $2
           AND status IN ('ASSIGNED', 'BACKUP_ACTIVATED')
         LIMIT 1`,
        [normalizedTenantId, rowBookingId]
      );
      if (activeQ.rows.length > 0) {
        continue;
      }

      // Exclude all previously vetoed (REVOKED) or AT_RISK workers on this booking.
      const exclQ = await client.query(
        `SELECT DISTINCT worker_id
         FROM atithi_product_v1.booking_team_leads
         WHERE tenant_id = $1
           AND booking_id = $2
           AND status IN ('REVOKED', 'AT_RISK')
           AND worker_id IS NOT NULL`,
        [normalizedTenantId, rowBookingId]
      );
      const excludeWorkerIds = (exclQ.rows as Array<{ worker_id?: unknown }>)
        .map((r) => (r.worker_id ? String(r.worker_id) : ''))
        .filter((v) => v.length > 0);
      if (row.worker_id) {
        const flippedWorker = String(row.worker_id);
        if (!excludeWorkerIds.includes(flippedWorker)) {
          excludeWorkerIds.push(flippedWorker);
        }
      }

      const assignedBy =
        options?.actorUserId && STRICT_UUID_REGEX.test(options.actorUserId)
          ? options.actorUserId.toLowerCase()
          : String(row.assigned_by_user_id);

      const pick = await selectRotationCandidate(
        client,
        normalizedTenantId,
        rowBookingId,
        excludeWorkerIds
      );

      if (!pick.candidate) {
        await client.query(
          `INSERT INTO atithi_product_v1.booking_team_leads (
             tenant_id, booking_id, worker_id, assigned_by_user_id,
             status, is_cold_start, valid_from, valid_until,
             stipend_paise, booster_paise, booster_unlocked, veto_reason, row_version
           )
           VALUES ($1, $2, NULL, $3, 'NO_LEAD_FALLBACK', false, $4::timestamptz, $5::timestamptz, 0, 0, false, $6, 1)`,
          [
            normalizedTenantId,
            rowBookingId,
            assignedBy,
            String(row.valid_from_text),
            String(row.valid_until_text),
            'No eligible backup candidate available after no-show sweep',
          ]
        );
        fallbackBookingIds.push(rowBookingId);
        continue;
      }

      const bakQ = await client.query(
        `INSERT INTO atithi_product_v1.booking_team_leads (
           tenant_id, booking_id, worker_id, assigned_by_user_id,
           status, is_cold_start, valid_from, valid_until,
           stipend_paise, booster_paise, booster_unlocked, row_version
         )
         VALUES ($1, $2, $3, $4, 'BACKUP_ACTIVATED', $5, $6::timestamptz, $7::timestamptz, $8, $9, false, 1)
         RETURNING id, worker_id`,
        [
          normalizedTenantId,
          rowBookingId,
          pick.candidate.workerId,
          assignedBy,
          pick.isColdStart,
          String(row.valid_from_text),
          String(row.valid_until_text),
          Number(row.stipend_paise ?? DEFAULT_STIPEND_PAISE),
          Number(row.booster_paise ?? DEFAULT_BOOSTER_PAISE),
        ]
      );
      const promotedRow = bakQ.rows[0] as { id?: unknown; worker_id?: unknown } | undefined;
      if (promotedRow?.id && promotedRow?.worker_id) {
        const promotedWorkerId = String(promotedRow.worker_id);
        promotedLeads.push({
          bookingId: rowBookingId,
          leadId: String(promotedRow.id),
          workerId: promotedWorkerId,
          workerAlias: maskWorkerAlias(promotedWorkerId),
        });
      }
    }
  }

  return {
    flippedCount: atRiskLeadIds.length,
    atRiskLeadIds,
    promotedLeads,
    fallbackBookingIds,
  };
}

export async function handleWaveXRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: WaveXApiContext
): Promise<boolean> {
  const rawUrl = req.url ?? '/';
  const parsedUrl = new URL(rawUrl, 'http://127.0.0.1');
  const pathname = parsedUrl.pathname;
  if (!pathname.startsWith(WAVE_X_PREFIX)) return false;

  const method = (req.method ?? 'GET').toUpperCase();
  const subpath = pathname.slice(WAVE_X_PREFIX.length);

  try {
    // 1. GET / POST /api/wave-x/opt-in (WORKER own or ADMIN)
    if (subpath === 'opt-in') {
      if (method !== 'GET' && method !== 'POST') {
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET and POST are allowed on opt-in');
        return true;
      }
      const principal = await resolvePrincipal(req, res, ctx, ['WORKER', 'ADMIN']);
      if (!principal) return true;
      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      if (method === 'GET') {
        const qWorker = parsedUrl.searchParams.get('workerId');
        let targetWorkerId = principal.userId;
        if (qWorker) {
          if (!STRICT_UUID_REGEX.test(qWorker)) {
            sendErr(res, 400, 'INVALID_INPUT', 'workerId must be a valid UUID');
            return true;
          }
          if (principal.role === 'WORKER' && qWorker.toLowerCase() !== principal.userId) {
            sendErr(res, 403, 'FORBIDDEN', 'Workers may only read their own opt-in status');
            return true;
          }
          targetWorkerId = qWorker.toLowerCase();
        }
        const row = await withTenantTx(
          pool,
          { tenantId: principal.tenantId, role: ctx.txRole },
          async (client) => {
            const q = await client.query(
              `SELECT worker_id, lead_opt_in, updated_at::text AS updated_at_text
               FROM atithi_product_v1.team_lead_opt_ins
               WHERE tenant_id = $1 AND worker_id = $2
               LIMIT 1`,
              [principal.tenantId, targetWorkerId]
            );
            return (q.rows[0] as Record<string, unknown> | undefined) ?? null;
          }
        );
        sendOk(res, 200, {
          workerId: targetWorkerId,
          workerAlias: maskWorkerAlias(targetWorkerId),
          leadOptIn: row ? Boolean(row.lead_opt_in) : false,
          updatedAt: row ? String(row.updated_at_text) : null,
        });
        return true;
      }

      const body = await readJsonBody(req);
      const parsed = optInBodySchema.safeParse(body);
      if (!parsed.success) {
        sendErr(res, 400, 'INVALID_INPUT', 'Invalid opt-in payload');
        return true;
      }
      const targetWorkerId = parsed.data.workerId
        ? parsed.data.workerId.toLowerCase()
        : principal.userId;
      if (principal.role === 'WORKER' && targetWorkerId !== principal.userId) {
        sendErr(res, 403, 'FORBIDDEN', 'Workers may only update their own opt-in preference');
        return true;
      }

      const updated = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          const q = await client.query(
            `INSERT INTO atithi_product_v1.team_lead_opt_ins (tenant_id, worker_id, lead_opt_in, updated_at)
             VALUES ($1, $2, $3, now())
             ON CONFLICT (tenant_id, worker_id)
             DO UPDATE SET lead_opt_in = EXCLUDED.lead_opt_in, updated_at = now()
             RETURNING worker_id, lead_opt_in, updated_at::text AS updated_at_text`,
            [principal.tenantId, targetWorkerId, parsed.data.leadOptIn]
          );
          return q.rows[0] as Record<string, unknown>;
        }
      );

      sendOk(res, 200, {
        workerId: String(updated.worker_id),
        workerAlias: maskWorkerAlias(String(updated.worker_id)),
        leadOptIn: Boolean(updated.lead_opt_in),
        updatedAt: String(updated.updated_at_text),
      });
      return true;
    }

    // 2. POST /api/wave-x/team-leads/no-show-sweep (BUYER / AGENCY for owned booking; ADMIN for tenant-wide)
    if (subpath === 'team-leads/no-show-sweep') {
      if (method !== 'POST') {
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only POST is allowed on no-show-sweep');
        return true;
      }
      const principal = await resolvePrincipal(req, res, ctx, ['BUYER', 'AGENCY', 'ADMIN']);
      if (!principal) return true;

      const body = await readOptionalJsonBody(req);
      const parsed = noShowSweepBodySchema.safeParse(body);
      if (!parsed.success) {
        sendErr(res, 400, 'INVALID_INPUT', 'bookingId must be a UUID and graceMinutes must be an integer between 0 and 120');
        return true;
      }
      const bookingId = parsed.data.bookingId ? parsed.data.bookingId.toLowerCase() : undefined;
      const graceMinutes = parsed.data.graceMinutes ?? 15;
      const autoPromote = parsed.data.autoPromote === true;

      if (!bookingId && principal.role !== 'ADMIN') {
        sendErr(res, 403, 'FORBIDDEN', 'Only ADMIN may run a tenant-wide team lead no-show sweep');
        return true;
      }

      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const result = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          if (bookingId) {
            const access = await assertBookingActorAccess(client, principal.tenantId, bookingId, principal);
            if (!access.ok) {
              return { kind: access.kind };
            }
          }
          const sweep = await runTeamLeadNoShowSweep(
            client,
            principal.tenantId,
            graceMinutes,
            bookingId,
            { autoPromote, actorUserId: principal.userId }
          );
          return { kind: 'OK' as const, ...sweep };
        }
      );

      if (result.kind === 'NOT_FOUND') {
        sendErr(res, 404, 'BOOKING_NOT_FOUND', 'Booking not found in this tenant');
        return true;
      }
      if (result.kind === 'FORBIDDEN') {
        sendErr(res, 403, 'FORBIDDEN', 'You do not own this booking');
        return true;
      }
      if (result.kind === 'AGENCY_NOT_ASSIGNED') {
        sendErr(res, 403, 'AGENCY_NOT_ASSIGNED', 'Agency is not assigned to this booking');
        return true;
      }
      if (result.kind !== 'OK') {
        sendErr(res, 500, 'INTERNAL_ERROR', 'Unexpected no-show sweep state');
        return true;
      }

      sendOk(res, 200, {
        flippedCount: result.flippedCount,
        atRiskLeadIds: result.atRiskLeadIds,
        graceMinutes,
        autoPromote,
        promotedLeads: result.promotedLeads,
        fallbackBookingIds: result.fallbackBookingIds,
        promotedCount: result.promotedLeads.length,
        fallbackCount: result.fallbackBookingIds.length,
      });
      return true;
    }

    // 3. POST /api/wave-x/team-leads/nominate (BUYER / AGENCY / ADMIN)
    if (subpath === 'team-leads/nominate') {
      if (method !== 'POST') {
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only POST is allowed on nominate');
        return true;
      }
      const principal = await resolvePrincipal(req, res, ctx, ['BUYER', 'AGENCY', 'ADMIN']);
      if (!principal) return true;
      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const body = await readJsonBody(req);
      const parsed = nominateBodySchema.safeParse(body);
      if (!parsed.success) {
        sendErr(res, 400, 'INVALID_INPUT', 'bookingId (UUID) is required with optional valid stipend/booster paise');
        return true;
      }
      const bookingId = parsed.data.bookingId.toLowerCase();
      const stipendPaise = parsed.data.stipendPaise ?? DEFAULT_STIPEND_PAISE;
      const boosterPaise = parsed.data.boosterPaise ?? DEFAULT_BOOSTER_PAISE;

      const result = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          // Serialize nomination per (tenant_id, booking_id) to guarantee at most one active lead.
          await client.query(
            `SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))`,
            [principal.tenantId, bookingId]
          );

          const access = await assertBookingActorAccess(client, principal.tenantId, bookingId, principal);
          if (!access.ok) {
            return { kind: access.kind };
          }

          const bookingQ = await client.query(
            `SELECT id, starts_at::text AS starts_at_text, ends_at::text AS ends_at_text
             FROM atithi_product_v1.bookings
             WHERE tenant_id = $1 AND id = $2
             LIMIT 1`,
            [principal.tenantId, bookingId]
          );
          const booking = bookingQ.rows[0] as
            | { id: string; starts_at_text: string; ends_at_text: string }
            | undefined;
          if (!booking) {
            return { kind: 'NOT_FOUND' as const };
          }

          const activeQ = await client.query(
            `SELECT id
             FROM atithi_product_v1.booking_team_leads
             WHERE tenant_id = $1
               AND booking_id = $2
               AND status IN ('ASSIGNED', 'BACKUP_ACTIVATED')
             LIMIT 1`,
            [principal.tenantId, bookingId]
          );
          if (activeQ.rows.length > 0) {
            return { kind: 'ALREADY_ACTIVE' as const };
          }

          const pick = await selectRotationCandidate(client, principal.tenantId, bookingId, []);
          if (!pick.candidate) {
            return { kind: 'NO_LEAD_FALLBACK' as const };
          }

          const insQ = await client.query(
            `INSERT INTO atithi_product_v1.booking_team_leads (
               tenant_id, booking_id, worker_id, assigned_by_user_id,
               status, is_cold_start, valid_from, valid_until,
               stipend_paise, booster_paise, booster_unlocked, row_version
             )
             VALUES ($1, $2, $3, $4, 'ASSIGNED', $5, $6::timestamptz, $7::timestamptz, $8, $9, false, 1)
             RETURNING
               id, tenant_id, booking_id, worker_id, assigned_by_user_id,
               status, is_cold_start,
               valid_from::text AS valid_from_text,
               valid_until::text AS valid_until_text,
               stipend_paise, booster_paise, booster_unlocked, veto_reason,
               row_version,
               created_at::text AS created_at_text,
               updated_at::text AS updated_at_text`,
            [
              principal.tenantId,
              bookingId,
              pick.candidate.workerId,
              principal.userId,
              pick.isColdStart,
              booking.starts_at_text,
              booking.ends_at_text,
              stipendPaise,
              boosterPaise,
            ]
          );
          return {
            kind: 'ASSIGNED' as const,
            lead: mapLeadRow(insQ.rows[0] as Record<string, unknown>),
          };
        }
      );

      if (result.kind === 'NOT_FOUND') {
        sendErr(res, 404, 'BOOKING_NOT_FOUND', 'Booking not found in this tenant');
        return true;
      }
      if (result.kind === 'FORBIDDEN') {
        sendErr(res, 403, 'FORBIDDEN', 'Only the booking owner or ADMIN may nominate a team lead');
        return true;
      }
      if (result.kind === 'AGENCY_NOT_ASSIGNED') {
        sendErr(res, 403, 'AGENCY_NOT_ASSIGNED', 'Agency is not assigned to this booking');
        return true;
      }
      if (result.kind === 'ALREADY_ACTIVE') {
        sendErr(res, 409, 'LEAD_ALREADY_ACTIVE', 'An active team lead is already assigned to this booking');
        return true;
      }
      if (result.kind === 'NO_LEAD_FALLBACK') {
        sendOk(res, 200, { status: 'NO_LEAD_FALLBACK', lead: null });
        return true;
      }
      if (result.kind !== 'ASSIGNED') {
        sendErr(res, 500, 'INTERNAL_ERROR', 'Unexpected nomination state');
        return true;
      }
      sendOk(res, 201, { status: result.lead.status, lead: result.lead });
      return true;
    }

    // 3. GET /api/wave-x/team-leads?bookingId=... (BUYER / AGENCY / ADMIN / WORKER scoped)
    if (subpath === 'team-leads') {
      if (method !== 'GET') {
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET is allowed on team-leads');
        return true;
      }
      const principal = await resolvePrincipal(req, res, ctx, ['BUYER', 'AGENCY', 'ADMIN', 'WORKER']);
      if (!principal) return true;
      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const bookingIdParam = parsedUrl.searchParams.get('bookingId');
      if (bookingIdParam && !STRICT_UUID_REGEX.test(bookingIdParam)) {
        sendErr(res, 400, 'INVALID_INPUT', 'bookingId must be a valid UUID');
        return true;
      }

      const result = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          const bookingId = bookingIdParam ? bookingIdParam.toLowerCase() : null;
          if (bookingId && (principal.role === 'BUYER' || principal.role === 'AGENCY')) {
            const access = await assertBookingActorAccess(
              client,
              principal.tenantId,
              bookingId,
              principal
            );
            if (!access.ok) {
              return { kind: access.kind };
            }
          }

          const params: unknown[] = [principal.tenantId];
          const clauses = ['btl.tenant_id = $1'];
          if (bookingId) {
            params.push(bookingId);
            clauses.push(`btl.booking_id = $${params.length}`);
          }
          if (principal.role === 'WORKER') {
            params.push(principal.userId);
            clauses.push(`btl.worker_id = $${params.length}`);
          } else if (!bookingId && principal.role === 'BUYER') {
            params.push(principal.userId);
            clauses.push(
              `EXISTS (
                 SELECT 1 FROM atithi_product_v1.bookings b
                 WHERE b.tenant_id = $1
                   AND b.id = btl.booking_id
                   AND b.buyer_user_id = $${params.length}
               )`
            );
          } else if (!bookingId && principal.role === 'AGENCY') {
            const tblQ = await client.query(
              `SELECT
                 to_regclass('atithi_product_v1.shift_quotes') IS NOT NULL AS has_quotes,
                 to_regclass('atithi_product_v1.worker_shift_assignments') IS NOT NULL AS has_direct`
            );
            const tbl = (tblQ.rows[0] ?? {}) as { has_quotes?: boolean; has_direct?: boolean };
            params.push(principal.userId);
            const agencyIdx = params.length;
            const agencyChecks: string[] = [
              `EXISTS (
                 SELECT 1
                 FROM atithi_product_v1.assignments a
                 JOIN atithi_product_v1.workers w
                   ON w.tenant_id = a.tenant_id AND w.id = a.worker_id
                 WHERE a.tenant_id = $1
                   AND a.booking_id = btl.booking_id
                   AND a.status = 'ACCEPTED'
                   AND w.agency_id = $${agencyIdx}
               )`,
            ];
            if (tbl.has_quotes) {
              agencyChecks.push(
                `EXISTS (
                   SELECT 1
                   FROM atithi_product_v1.shift_quotes sq
                   WHERE sq.tenant_id = $1
                     AND sq.booking_id = btl.booking_id
                     AND sq.agency_user_id = $${agencyIdx}
                     AND sq.status = 'ACCEPTED'
                 )`
              );
            }
            if (tbl.has_direct) {
              agencyChecks.push(
                `EXISTS (
                   SELECT 1
                   FROM atithi_product_v1.worker_shift_assignments wsa
                   WHERE wsa.tenant_id = $1
                     AND wsa.booking_id = btl.booking_id
                     AND wsa.agency_user_id = $${agencyIdx}
                     AND wsa.status IN ('ACTIVE', 'CONFIRMED')
                 )`
              );
            }
            clauses.push(`(${agencyChecks.join(' OR ')})`);
          }

          const q = await client.query(
            `SELECT
               btl.id, btl.tenant_id, btl.booking_id, btl.worker_id, btl.assigned_by_user_id,
               btl.status, btl.is_cold_start,
               btl.valid_from::text AS valid_from_text,
               btl.valid_until::text AS valid_until_text,
               btl.stipend_paise, btl.booster_paise, btl.booster_unlocked, btl.veto_reason,
               btl.row_version,
               btl.created_at::text AS created_at_text,
               btl.updated_at::text AS updated_at_text
             FROM atithi_product_v1.booking_team_leads btl
             WHERE ${clauses.join(' AND ')}
             ORDER BY btl.created_at DESC, btl.id DESC
             LIMIT 100`,
            params
          );
          return {
            kind: 'OK' as const,
            items: (q.rows as Array<Record<string, unknown>>).map(mapLeadRow),
          };
        }
      );

      if (result.kind === 'NOT_FOUND') {
        sendErr(res, 404, 'BOOKING_NOT_FOUND', 'Booking not found in this tenant');
        return true;
      }
      if (result.kind === 'FORBIDDEN') {
        sendErr(res, 403, 'FORBIDDEN', 'Only the booking owner or ADMIN may view team leads for this booking');
        return true;
      }
      if (result.kind === 'AGENCY_NOT_ASSIGNED') {
        sendErr(res, 403, 'AGENCY_NOT_ASSIGNED', 'Agency is not assigned to this booking');
        return true;
      }
      if (result.kind !== 'OK') {
        sendErr(res, 500, 'INTERNAL_ERROR', 'Unexpected team lead lookup state');
        return true;
      }
      sendOk(res, 200, { items: result.items });
      return true;
    }

    // 4. POST /api/wave-x/team-leads/:id/veto (BUYER / AGENCY / ADMIN)
    const vetoMatch = /^team-leads\/([^/]+)\/veto$/.exec(subpath);
    if (vetoMatch) {
      if (method !== 'POST') {
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only POST is allowed on veto');
        return true;
      }
      const leadId = vetoMatch[1];
      if (!STRICT_UUID_REGEX.test(leadId)) {
        sendErr(res, 400, 'INVALID_INPUT', 'Team lead id must be a valid UUID');
        return true;
      }
      const principal = await resolvePrincipal(req, res, ctx, ['BUYER', 'AGENCY', 'ADMIN']);
      if (!principal) return true;
      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const body = await readJsonBody(req);
      const parsed = vetoBodySchema.safeParse(body);
      if (!parsed.success) {
        sendErr(res, 400, 'INVALID_INPUT', 'reason (min 3 chars) and expectedRowVersion are required');
        return true;
      }
      const scrubbedReason = scrubTeamLeadText(parsed.data.reason);
      if (scrubbedReason.length < 3) {
        sendErr(res, 400, 'INVALID_INPUT', 'Veto reason must contain at least 3 non-whitespace characters');
        return true;
      }

      const result = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          const curQ = await client.query(
            `SELECT
               id, tenant_id, booking_id, worker_id, assigned_by_user_id,
               status, is_cold_start,
               valid_from::text AS valid_from_text,
               valid_until::text AS valid_until_text,
               stipend_paise, booster_paise, booster_unlocked, veto_reason,
               row_version
             FROM atithi_product_v1.booking_team_leads
             WHERE tenant_id = $1 AND id = $2
             FOR UPDATE`,
            [principal.tenantId, leadId.toLowerCase()]
          );
          const cur = curQ.rows[0] as Record<string, unknown> | undefined;
          if (!cur) return { kind: 'NOT_FOUND' as const };

          const bookingId = String(cur.booking_id);
          const access = await assertBookingActorAccess(client, principal.tenantId, bookingId, principal);
          if (!access.ok) {
            return { kind: access.kind === 'NOT_FOUND' ? ('NOT_FOUND' as const) : access.kind };
          }

          await client.query(
            `SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))`,
            [principal.tenantId, bookingId]
          );

          const curStatus = String(cur.status) as TeamLeadStatus;
          if (Number(cur.row_version) !== parsed.data.expectedRowVersion) {
            return { kind: 'VERSION_CONFLICT' as const, currentVersion: Number(cur.row_version) };
          }
          if (!isValidTeamLeadTransition(curStatus, 'REVOKED')) {
            return { kind: 'INVALID_TRANSITION' as const, from: curStatus };
          }

          const revQ = await client.query(
            `UPDATE atithi_product_v1.booking_team_leads
             SET status = 'REVOKED',
                 veto_reason = $3,
                 row_version = row_version + 1,
                 updated_at = now()
             WHERE tenant_id = $1 AND id = $2 AND row_version = $4
             RETURNING
               id, tenant_id, booking_id, worker_id, assigned_by_user_id,
               status, is_cold_start,
               valid_from::text AS valid_from_text,
               valid_until::text AS valid_until_text,
               stipend_paise, booster_paise, booster_unlocked, veto_reason,
               row_version,
               created_at::text AS created_at_text,
               updated_at::text AS updated_at_text`,
            [principal.tenantId, leadId.toLowerCase(), scrubbedReason, parsed.data.expectedRowVersion]
          );
          if (revQ.rows.length === 0) {
            return { kind: 'VERSION_CONFLICT' as const };
          }
          const revoked = mapLeadRow(revQ.rows[0] as Record<string, unknown>);
          const exclude = revoked.workerId ? [revoked.workerId] : [];
          const pick = await selectRotationCandidate(client, principal.tenantId, bookingId, exclude);

          if (!pick.candidate) {
            const fbQ = await client.query(
              `INSERT INTO atithi_product_v1.booking_team_leads (
                 tenant_id, booking_id, worker_id, assigned_by_user_id,
                 status, is_cold_start, valid_from, valid_until,
                 stipend_paise, booster_paise, booster_unlocked, veto_reason, row_version
               )
               VALUES ($1, $2, NULL, $3, 'NO_LEAD_FALLBACK', false, $4::timestamptz, $5::timestamptz, 0, 0, false, $6, 1)
               RETURNING
                 id, tenant_id, booking_id, worker_id, assigned_by_user_id,
                 status, is_cold_start,
                 valid_from::text AS valid_from_text,
                 valid_until::text AS valid_until_text,
                 stipend_paise, booster_paise, booster_unlocked, veto_reason,
                 row_version,
                 created_at::text AS created_at_text,
                 updated_at::text AS updated_at_text`,
              [
                principal.tenantId,
                bookingId,
                principal.userId,
                revoked.validFrom,
                revoked.validUntil,
                'No eligible backup candidate available',
              ]
            );
            return {
              kind: 'FALLBACK' as const,
              revoked,
              replacement: mapLeadRow(fbQ.rows[0] as Record<string, unknown>),
            };
          }

          const bakQ = await client.query(
            `INSERT INTO atithi_product_v1.booking_team_leads (
               tenant_id, booking_id, worker_id, assigned_by_user_id,
               status, is_cold_start, valid_from, valid_until,
               stipend_paise, booster_paise, booster_unlocked, row_version
             )
             VALUES ($1, $2, $3, $4, 'BACKUP_ACTIVATED', $5, $6::timestamptz, $7::timestamptz, $8, $9, false, 1)
             RETURNING
               id, tenant_id, booking_id, worker_id, assigned_by_user_id,
               status, is_cold_start,
               valid_from::text AS valid_from_text,
               valid_until::text AS valid_until_text,
               stipend_paise, booster_paise, booster_unlocked, veto_reason,
               row_version,
               created_at::text AS created_at_text,
               updated_at::text AS updated_at_text`,
            [
              principal.tenantId,
              bookingId,
              pick.candidate.workerId,
              principal.userId,
              pick.isColdStart,
              revoked.validFrom,
              revoked.validUntil,
              revoked.stipendPaise,
              revoked.boosterPaise,
            ]
          );
          return {
            kind: 'BACKUP_ACTIVATED' as const,
            revoked,
            replacement: mapLeadRow(bakQ.rows[0] as Record<string, unknown>),
          };
        }
      );

      if (result.kind === 'NOT_FOUND') {
        sendErr(res, 404, 'LEAD_NOT_FOUND', 'Team lead assignment not found');
        return true;
      }
      if (result.kind === 'FORBIDDEN') {
        sendErr(res, 403, 'FORBIDDEN', 'Only the booking owner, assigned agency, or ADMIN may veto a lead');
        return true;
      }
      if (result.kind === 'AGENCY_NOT_ASSIGNED') {
        sendErr(res, 403, 'AGENCY_NOT_ASSIGNED', 'Agency is not assigned to this booking');
        return true;
      }
      if (result.kind === 'VERSION_CONFLICT') {
        sendErr(res, 409, 'VERSION_CONFLICT', 'Team lead row version is stale; refresh and retry');
        return true;
      }
      if (result.kind === 'INVALID_TRANSITION') {
        sendErr(res, 409, 'INVALID_TRANSITION', `Cannot veto a lead in status ${result.from}`);
        return true;
      }
      sendOk(res, 200, {
        status: result.kind === 'FALLBACK' ? 'NO_LEAD_FALLBACK' : 'BACKUP_ACTIVATED',
        revoked: result.revoked,
        replacement: result.replacement,
      });
      return true;
    }

    // 5. POST /api/wave-x/team-leads/:id/transition (ADMIN / BUYER / AGENCY)
    const transMatch = /^team-leads\/([^/]+)\/transition$/.exec(subpath);
    if (transMatch) {
      if (method !== 'POST') {
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only POST is allowed on transition');
        return true;
      }
      const leadId = transMatch[1];
      if (!STRICT_UUID_REGEX.test(leadId)) {
        sendErr(res, 400, 'INVALID_INPUT', 'Team lead id must be a valid UUID');
        return true;
      }
      const principal = await resolvePrincipal(req, res, ctx, ['BUYER', 'AGENCY', 'ADMIN']);
      if (!principal) return true;
      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const body = await readJsonBody(req);
      const parsed = transitionBodySchema.safeParse(body);
      if (!parsed.success) {
        sendErr(res, 400, 'INVALID_INPUT', 'Valid target status and expectedRowVersion are required');
        return true;
      }
      const scrubbedReason = parsed.data.reason ? scrubTeamLeadText(parsed.data.reason) : null;
      if (parsed.data.status === 'REVOKED' && (!scrubbedReason || scrubbedReason.length < 3)) {
        sendErr(res, 400, 'INVALID_INPUT', 'A reason is required when transitioning to REVOKED');
        return true;
      }

      const result = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          const curQ = await client.query(
            `SELECT booking_id, status, row_version, veto_reason
             FROM atithi_product_v1.booking_team_leads
             WHERE tenant_id = $1 AND id = $2
             FOR UPDATE`,
            [principal.tenantId, leadId.toLowerCase()]
          );
          const cur = curQ.rows[0] as
            | { booking_id: string; status: TeamLeadStatus; row_version: number; veto_reason: string | null }
            | undefined;
          if (!cur) return { kind: 'NOT_FOUND' as const };
          const access = await assertBookingActorAccess(
            client,
            principal.tenantId,
            String(cur.booking_id),
            principal
          );
          if (!access.ok) {
            return { kind: access.kind === 'NOT_FOUND' ? ('NOT_FOUND' as const) : access.kind };
          }
          if (Number(cur.row_version) !== parsed.data.expectedRowVersion) {
            return { kind: 'VERSION_CONFLICT' as const };
          }
          if (!isValidTeamLeadTransition(cur.status, parsed.data.status)) {
            return { kind: 'INVALID_TRANSITION' as const, from: cur.status, to: parsed.data.status };
          }
          const nextReason =
            parsed.data.status === 'REVOKED'
              ? scrubbedReason
              : (scrubbedReason ?? cur.veto_reason);

          const updQ = await client.query(
            `UPDATE atithi_product_v1.booking_team_leads
             SET status = $3,
                 veto_reason = $4,
                 row_version = row_version + 1,
                 updated_at = now()
             WHERE tenant_id = $1 AND id = $2 AND row_version = $5
             RETURNING
               id, tenant_id, booking_id, worker_id, assigned_by_user_id,
               status, is_cold_start,
               valid_from::text AS valid_from_text,
               valid_until::text AS valid_until_text,
               stipend_paise, booster_paise, booster_unlocked, veto_reason,
               row_version,
               created_at::text AS created_at_text,
               updated_at::text AS updated_at_text`,
            [
              principal.tenantId,
              leadId.toLowerCase(),
              parsed.data.status,
              nextReason,
              parsed.data.expectedRowVersion,
            ]
          );
          if (updQ.rows.length === 0) return { kind: 'VERSION_CONFLICT' as const };
          return {
            kind: 'UPDATED' as const,
            lead: mapLeadRow(updQ.rows[0] as Record<string, unknown>),
          };
        }
      );

      if (result.kind === 'NOT_FOUND') {
        sendErr(res, 404, 'LEAD_NOT_FOUND', 'Team lead assignment not found');
        return true;
      }
      if (result.kind === 'FORBIDDEN') {
        sendErr(res, 403, 'FORBIDDEN', 'Only the booking owner, assigned agency, or ADMIN may transition a lead');
        return true;
      }
      if (result.kind === 'AGENCY_NOT_ASSIGNED') {
        sendErr(res, 403, 'AGENCY_NOT_ASSIGNED', 'Agency is not assigned to this booking');
        return true;
      }
      if (result.kind === 'VERSION_CONFLICT') {
        sendErr(res, 409, 'VERSION_CONFLICT', 'Team lead row version is stale; refresh and retry');
        return true;
      }
      if (result.kind === 'INVALID_TRANSITION') {
        sendErr(
          res,
          409,
          'INVALID_TRANSITION',
          `Invalid transition from ${result.from} to ${result.to}`
        );
        return true;
      }
      sendOk(res, 200, { lead: result.lead });
      return true;
    }

    // 6. POST /api/wave-x/team-leads/:id/evaluate-booster (ADMIN / BUYER)
    // ZERO-GAMING: strictly independent DB signals — NEVER reads `team_lead_attestations`!
    const evalMatch = /^team-leads\/([^/]+)\/evaluate-booster$/.exec(subpath);
    if (evalMatch) {
      if (method !== 'POST') {
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only POST is allowed on evaluate-booster');
        return true;
      }
      const leadId = evalMatch[1];
      if (!STRICT_UUID_REGEX.test(leadId)) {
        sendErr(res, 400, 'INVALID_INPUT', 'Team lead id must be a valid UUID');
        return true;
      }
      const principal = await resolvePrincipal(req, res, ctx, ['ADMIN', 'BUYER']);
      if (!principal) return true;
      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const result = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          const leadQ = await client.query(
            `SELECT id, booking_id, worker_id, status
             FROM atithi_product_v1.booking_team_leads
             WHERE tenant_id = $1 AND id = $2
             FOR UPDATE`,
            [principal.tenantId, leadId.toLowerCase()]
          );
          const leadRow = leadQ.rows[0] as
            | { id: string; booking_id: string; worker_id: string | null; status: TeamLeadStatus }
            | undefined;
          if (!leadRow) return { kind: 'NOT_FOUND' as const };
          const access = await assertBookingActorAccess(
            client,
            principal.tenantId,
            leadRow.booking_id,
            principal
          );
          if (!access.ok) {
            return { kind: access.kind === 'NOT_FOUND' ? ('NOT_FOUND' as const) : access.kind };
          }
          if (!leadRow.worker_id || leadRow.status === 'NO_LEAD_FALLBACK') {
            return { kind: 'NO_WORKER' as const };
          }

          const tbl = await checkTablePresence(client);
          let leadCheckedInAndOut = false;
          let acceptedWorkersCount = 0;
          let completedWorkersCount = 0;
          let crewAttendancePct = 0;

          if (tbl.hasAttendance) {
            const leadAttQ = await client.query(
              `SELECT
                 BOOL_OR(ae.event_type = 'CHECK_IN') AS has_in,
                 BOOL_OR(ae.event_type = 'CHECK_OUT') AS has_out
               FROM atithi_product_v1.assignments a
               JOIN atithi_product_v1.workers w
                 ON w.tenant_id = a.tenant_id AND w.id = a.worker_id
               LEFT JOIN atithi_product_v1.attendance_events ae
                 ON ae.tenant_id = a.tenant_id AND ae.assignment_id = a.id
               WHERE a.tenant_id = $1
                 AND a.booking_id = $2
                 AND a.status = 'ACCEPTED'
                 AND w.user_id = $3`,
              [principal.tenantId, leadRow.booking_id, leadRow.worker_id]
            );
            const lr = (leadAttQ.rows[0] ?? {}) as { has_in?: boolean; has_out?: boolean };
            leadCheckedInAndOut = Boolean(lr.has_in && lr.has_out);

            const crewAttQ = await client.query(
              `WITH worker_att AS (
                 SELECT
                   a.worker_id,
                   BOOL_OR(ae.event_type = 'CHECK_IN') AS has_in,
                   BOOL_OR(ae.event_type = 'CHECK_OUT') AS has_out
                 FROM atithi_product_v1.assignments a
                 LEFT JOIN atithi_product_v1.attendance_events ae
                   ON ae.tenant_id = a.tenant_id AND ae.assignment_id = a.id
                 WHERE a.tenant_id = $1
                   AND a.booking_id = $2
                   AND a.status = 'ACCEPTED'
                 GROUP BY a.worker_id
               )
               SELECT
                 COUNT(*)::int AS total_workers,
                 COUNT(*) FILTER (WHERE has_in AND has_out)::int AS completed_workers
               FROM worker_att`,
              [principal.tenantId, leadRow.booking_id]
            );
            const cr = (crewAttQ.rows[0] ?? {}) as {
              total_workers?: number;
              completed_workers?: number;
            };
            acceptedWorkersCount = Number(cr.total_workers ?? 0);
            completedWorkersCount = Number(cr.completed_workers ?? 0);
            crewAttendancePct =
              acceptedWorkersCount > 0
                ? Math.round((completedWorkersCount / acceptedWorkersCount) * 10000) / 100
                : 0;
          }

          const crewAttendanceMet = acceptedWorkersCount > 0 && crewAttendancePct >= 90;

          let ratingCount = 0;
          let avgRating: number | null = null;
          let ratingMet = true;
          if (tbl.hasRatings) {
            const ratQ = await client.query(
              `SELECT COUNT(*)::int AS cnt, AVG(score)::numeric(4,2) AS avg_score
               FROM atithi_product_v1.shift_ratings
               WHERE tenant_id = $1
                 AND booking_id = $2
                 AND ratee_user_id = $3`,
              [principal.tenantId, leadRow.booking_id, leadRow.worker_id]
            );
            const rr = (ratQ.rows[0] ?? {}) as { cnt?: number; avg_score?: string | null };
            ratingCount = Number(rr.cnt ?? 0);
            if (ratingCount > 0 && rr.avg_score != null) {
              avgRating = Number(rr.avg_score);
              ratingMet = avgRating >= 4.0;
            }
          }

          let openSeriousIncidents = 0;
          if (tbl.hasIncidents) {
            const incQ = await client.query(
              `SELECT COUNT(*)::int AS cnt
               FROM atithi_product_v1.incident_reports
               WHERE tenant_id = $1
                 AND booking_id = $2
                 AND category IN ('HARASSMENT', 'NO_SHOW_SAFETY', 'INJURY')
                 AND status IN ('OPEN', 'UNDER_REVIEW')`,
              [principal.tenantId, leadRow.booking_id]
            );
            openSeriousIncidents = Number((incQ.rows[0] as { cnt?: number } | undefined)?.cnt ?? 0);
          }
          const zeroSeriousIncidents = openSeriousIncidents === 0;

          const unlocked =
            leadCheckedInAndOut && crewAttendanceMet && ratingMet && zeroSeriousIncidents;

          const updQ = await client.query(
            `UPDATE atithi_product_v1.booking_team_leads
             SET booster_unlocked = $3,
                 row_version = row_version + 1,
                 updated_at = now()
             WHERE tenant_id = $1 AND id = $2
             RETURNING
               id, tenant_id, booking_id, worker_id, assigned_by_user_id,
               status, is_cold_start,
               valid_from::text AS valid_from_text,
               valid_until::text AS valid_until_text,
               stipend_paise, booster_paise, booster_unlocked, veto_reason,
               row_version,
               created_at::text AS created_at_text,
               updated_at::text AS updated_at_text`,
            [principal.tenantId, leadId.toLowerCase(), unlocked]
          );

          return {
            kind: 'EVALUATED' as const,
            lead: mapLeadRow(updQ.rows[0] as Record<string, unknown>),
            signals: {
              leadCheckedInAndOut,
              acceptedWorkersCount,
              completedWorkersCount,
              crewAttendancePct,
              crewAttendanceMet,
              ratingCount,
              avgRating,
              ratingMet,
              openSeriousIncidents,
              zeroSeriousIncidents,
              attestationsConsulted: false,
            },
          };
        }
      );

      if (result.kind === 'NOT_FOUND') {
        sendErr(res, 404, 'LEAD_NOT_FOUND', 'Team lead assignment not found');
        return true;
      }
      if (result.kind === 'FORBIDDEN') {
        sendErr(res, 403, 'FORBIDDEN', 'Only the booking owner or ADMIN may evaluate the booster');
        return true;
      }
      if (result.kind === 'AGENCY_NOT_ASSIGNED') {
        sendErr(res, 403, 'AGENCY_NOT_ASSIGNED', 'Agency is not assigned to this booking');
        return true;
      }
      if (result.kind === 'NO_WORKER') {
        sendErr(res, 409, 'NO_LEAD_ASSIGNED', 'Cannot evaluate booster for NO_LEAD_FALLBACK record');
        return true;
      }
      if (result.kind !== 'EVALUATED') {
        sendErr(res, 500, 'INTERNAL_ERROR', 'Unexpected booster evaluation state');
        return true;
      }
      sendOk(res, 200, {
        boosterUnlocked: result.lead.boosterUnlocked,
        lead: result.lead,
        signals: result.signals,
      });
      return true;
    }

    // 7. GET / POST /api/wave-x/team-leads/:id/attestations (advisory only, append-only)
    const attMatch = /^team-leads\/([^/]+)\/attestations$/.exec(subpath);
    if (attMatch) {
      const leadId = attMatch[1];
      if (!STRICT_UUID_REGEX.test(leadId)) {
        sendErr(res, 400, 'INVALID_INPUT', 'Team lead id must be a valid UUID');
        return true;
      }
      if (method !== 'GET' && method !== 'POST') {
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET and POST are allowed on attestations');
        return true;
      }
      const allowedRoles: readonly ProductRole[] =
        method === 'GET' ? ['WORKER', 'BUYER', 'AGENCY', 'ADMIN'] : ['WORKER', 'ADMIN'];
      const principal = await resolvePrincipal(req, res, ctx, allowedRoles);
      if (!principal) return true;
      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      if (method === 'GET') {
        const result = await withTenantTx(
          pool,
          { tenantId: principal.tenantId, role: ctx.txRole },
          async (client) => {
            const leadQ = await client.query(
              `SELECT id, booking_id, worker_id FROM atithi_product_v1.booking_team_leads
               WHERE tenant_id = $1 AND id = $2 LIMIT 1`,
              [principal.tenantId, leadId.toLowerCase()]
            );
            const leadRow = leadQ.rows[0] as
              | { id: string; booking_id: string; worker_id: string | null }
              | undefined;
            if (!leadRow) return { kind: 'NOT_FOUND' as const };
            if (principal.role === 'WORKER' && leadRow.worker_id !== principal.userId) {
              return { kind: 'FORBIDDEN' as const };
            }
            if (principal.role === 'BUYER' || principal.role === 'AGENCY') {
              const access = await assertBookingActorAccess(
                client,
                principal.tenantId,
                leadRow.booking_id,
                principal
              );
              if (!access.ok) {
                return { kind: access.kind === 'NOT_FOUND' ? ('NOT_FOUND' as const) : access.kind };
              }
            }
            const q = await client.query(
              `SELECT
                 id, tenant_id, booking_id, lead_assignment_id,
                 worker_alias, attestation_type, note_scrubbed,
                 created_at::text AS created_at_text
               FROM atithi_product_v1.team_lead_attestations
               WHERE tenant_id = $1 AND lead_assignment_id = $2
               ORDER BY created_at DESC, id DESC
               LIMIT 100`,
              [principal.tenantId, leadId.toLowerCase()]
            );
            return {
              kind: 'OK' as const,
              items: (q.rows as Array<Record<string, unknown>>).map(mapAttestationRow),
            };
          }
        );
        if (result.kind === 'NOT_FOUND') {
          sendErr(res, 404, 'LEAD_NOT_FOUND', 'Team lead assignment not found');
          return true;
        }
        if (result.kind === 'FORBIDDEN') {
          sendErr(res, 403, 'FORBIDDEN', 'Only the assigned team lead, booking owner, or ADMIN may view attestations');
          return true;
        }
        if (result.kind === 'AGENCY_NOT_ASSIGNED') {
          sendErr(res, 403, 'AGENCY_NOT_ASSIGNED', 'Agency is not assigned to this booking');
          return true;
        }
        if (result.kind !== 'OK') {
          sendErr(res, 500, 'INTERNAL_ERROR', 'Unexpected attestation lookup state');
          return true;
        }
        sendOk(res, 200, { items: result.items, advisoryOnly: true });
        return true;
      }

      const body = await readJsonBody(req);
      const parsed = createAttestationBodySchema.safeParse(body);
      if (!parsed.success) {
        sendErr(res, 400, 'INVALID_INPUT', 'workerAlias, attestationType, and note are required');
        return true;
      }
      const cleanAlias = scrubTeamLeadText(parsed.data.workerAlias).slice(0, 48);
      const cleanNote = scrubTeamLeadText(parsed.data.note);
      if (cleanAlias.length < 2 || cleanNote.length < 2) {
        sendErr(res, 400, 'INVALID_INPUT', 'Alias and note must contain valid text');
        return true;
      }

      const result = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          const leadQ = await client.query(
            `SELECT
               id, booking_id, worker_id, status,
               (now() >= valid_from AND now() <= valid_until) AS in_window
             FROM atithi_product_v1.booking_team_leads
             WHERE tenant_id = $1 AND id = $2
             FOR UPDATE`,
            [principal.tenantId, leadId.toLowerCase()]
          );
          const leadRow = leadQ.rows[0] as
            | {
                id: string;
                booking_id: string;
                worker_id: string | null;
                status: TeamLeadStatus;
                in_window: boolean;
              }
            | undefined;
          if (!leadRow) return { kind: 'NOT_FOUND' as const };
          if (principal.role === 'WORKER' && leadRow.worker_id !== principal.userId) {
            return { kind: 'FORBIDDEN' as const };
          }
          const isActiveStatus =
            leadRow.status === 'ASSIGNED' || leadRow.status === 'BACKUP_ACTIVATED';
          if (!isActiveStatus || !leadRow.in_window) {
            return { kind: 'LEAD_INACTIVE' as const };
          }

          // Strictly writes to append-only `team_lead_attestations` — NEVER writes `attendance_events`.
          const insQ = await client.query(
            `INSERT INTO atithi_product_v1.team_lead_attestations (
               tenant_id, booking_id, lead_assignment_id,
               worker_alias, attestation_type, note_scrubbed
             )
             VALUES ($1, $2, $3, $4, $5, $6)
             RETURNING
               id, tenant_id, booking_id, lead_assignment_id,
               worker_alias, attestation_type, note_scrubbed,
               created_at::text AS created_at_text`,
            [
              principal.tenantId,
              leadRow.booking_id,
              leadRow.id,
              cleanAlias,
              parsed.data.attestationType,
              cleanNote,
            ]
          );
          return {
            kind: 'CREATED' as const,
            attestation: mapAttestationRow(insQ.rows[0] as Record<string, unknown>),
          };
        }
      );

      if (result.kind === 'NOT_FOUND') {
        sendErr(res, 404, 'LEAD_NOT_FOUND', 'Team lead assignment not found');
        return true;
      }
      if (result.kind === 'FORBIDDEN') {
        sendErr(res, 403, 'FORBIDDEN', 'Only the assigned team lead or ADMIN may post attestations');
        return true;
      }
      if (result.kind === 'LEAD_INACTIVE') {
        sendErr(res, 403, 'LEAD_INACTIVE', 'Lead assignment is revoked, completed, or outside its active shift window');
        return true;
      }
      sendOk(res, 201, { attestation: result.attestation, advisoryOnly: true });
      return true;
    }

    // 8. POST /api/wave-x/payout-bonus (BUYER / ADMIN) — hotel-funded flat appreciation bonus
    // Strictly preserves `worker_fee_paise = 0` forever!
    if (subpath === 'payout-bonus') {
      if (method !== 'POST') {
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only POST is allowed on payout-bonus');
        return true;
      }
      const principal = await resolvePrincipal(req, res, ctx, ['BUYER', 'ADMIN']);
      if (!principal) return true;

      const body = await readJsonBody(req);
      const parsed = payoutBonusBodySchema.safeParse(body);
      if (!parsed.success) {
        sendErr(
          res,
          400,
          'INVALID_INPUT',
          `bookingId (UUID), workerId (UUID), and bonusPaise (0..${MAX_BONUS_PAISE}) are required`
        );
        return true;
      }
      const bonusCheck = validateBonusPaise(parsed.data.bonusPaise);
      if (!bonusCheck.ok) {
        sendErr(res, 400, 'INVALID_INPUT', bonusCheck.error);
        return true;
      }
      const bookingId = parsed.data.bookingId.toLowerCase();
      const targetWorkerId = parsed.data.workerId.toLowerCase();

      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const result = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          const access = await assertBookingActorAccess(client, principal.tenantId, bookingId, principal);
          if (!access.ok) {
            return { kind: access.kind };
          }

          // Strictly guard status = 'SCHEDULED_SANDBOX' and scope to a single workerId.
          const updQ = await client.query(
            `UPDATE atithi_product_v1.worker_payout_trackers
             SET bonus_paise = $3,
                 updated_at = now()
             WHERE tenant_id = $1
               AND booking_id = $2
               AND status = 'SCHEDULED_SANDBOX'
               AND worker_id = $4
             RETURNING id, worker_id, gross_amount_paise, worker_fee_paise, bonus_paise, status`,
            [principal.tenantId, bookingId, bonusCheck.value, targetWorkerId]
          );
          return {
            kind: 'UPDATED' as const,
            rows: (updQ.rows as Array<Record<string, unknown>>).map((r) => ({
              id: String(r.id),
              workerId: String(r.worker_id),
              grossAmountPaise: Number(r.gross_amount_paise),
              workerFeePaise: Number(r.worker_fee_paise),
              bonusPaise: Number(r.bonus_paise),
              status: String(r.status),
            })),
          };
        }
      );

      if (result.kind === 'NOT_FOUND') {
        sendErr(res, 404, 'BOOKING_NOT_FOUND', 'Booking not found in this tenant');
        return true;
      }
      if (result.kind === 'FORBIDDEN') {
        sendErr(res, 403, 'FORBIDDEN', 'Only the booking owner or ADMIN may set an appreciation bonus');
        return true;
      }
      if (result.kind === 'AGENCY_NOT_ASSIGNED') {
        sendErr(res, 403, 'AGENCY_NOT_ASSIGNED', 'Agency is not assigned to this booking');
        return true;
      }
      if (result.kind !== 'UPDATED') {
        sendErr(res, 500, 'INTERNAL_ERROR', 'Unexpected payout bonus state');
        return true;
      }
      sendOk(res, 200, {
        bookingId,
        workerId: targetWorkerId,
        bonusPaise: bonusCheck.value,
        updatedCount: result.rows.length,
        workerFeePaiseLocked: 0,
        trackers: result.rows,
      });
      return true;
    }

    sendErr(res, 404, 'NOT_FOUND', `Unknown Wave X route: ${pathname}`);
    return true;
  } catch (err) {
    if (err instanceof PayloadTooLargeError) {
      sendErr(res, 413, 'PAYLOAD_TOO_LARGE', 'Request body exceeds 16 KB limit');
      return true;
    }
    if (err instanceof InvalidJsonError) {
      sendErr(res, 400, 'INVALID_JSON', 'Request body must be valid JSON');
      return true;
    }
    const pgCode = (err as { code?: string } | null)?.code;
    if (pgCode === '23505') {
      sendErr(res, 409, 'CONFLICT', 'A conflicting active team lead record already exists');
      return true;
    }
    sendErr(res, 500, 'INTERNAL_ERROR', 'Unexpected error handling Wave X request');
    return true;
  }
}
