import { exactLegacyPaise } from './legacyMoney';
/**
 * AtithiOps V15.05 — Wave V4-09C/D Batch 1: Final Buyer Ops API Router
 *
 * Covers the 34 BUYER Batch-1 destinations under `/api/v1/final-ops/buyer/*`:
 *   - Home Ops (5):       today-shifts, alerts, quick-rebook, shift-feed, contacts
 *   - Booking Ops (3):    templates, drafts, quotes
 *   - Venue Ops (6):      map, zones, check-in-rules, walkthrough, multi-property, assets
 *   - Briefing Ops (3):   preferred, briefing-notes, feedback
 *   - Analytics Ops (5):  spend, role-mix, overtime, fill-speed, exports
 *   - Partner Ops (5):    directory, scorecards, preferences, agreements, restrictions
 *   - Compliance Ops (2): records, muster-archive
 *   - Settings Ops (5):   profile, team, approvals, notifications, integrations
 *
 * Security & Persistence Guarantees:
 *   - Role gated to `BUYER` (own-property scoped) and `ADMIN`. `AGENCY` / `WORKER` -> `403 FORBIDDEN`.
 *   - Own-property isolation: active `BUYER` callers can only read/write rows matching their own
 *     `users.property_id` (foreign or missing property returns `403 FORBIDDEN_PROPERTY_SCOPE`).
 *   - Returns `503 DB_UNAVAILABLE` whenever `ctx.pool === null` (fail-closed).
 *   - 60s cached restricted DB role guard (`!rolsuper && !rolbypassrls` -> `503 DB_ROLE_UNSAFE`).
 *   - Forced-RLS tenant-scoped transactions (`withTenantTx`).
 *   - Opaque keyset pagination via `server/keyset.ts` (default 25, clamped max 100).
 *   - Zero raw worker PII / exact GPS; `zeroWorkerFeeLocked: true` forever.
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
  ProductApiError,
  assertSafeAuditReason,
  authenticateProductRequest,
  type ProductApiContext,
  type ProductRole,
} from './productApi';
import {
  containsTrustPiiOrExactGps,
  normalizeTrustSafetyText,
  TRUST_CONTROL_CHARS_REGEX,
} from './waveDApi';
import { applyKAnonymityBucket, K_ANONYMITY_MIN_K } from './waveSApi';
import { setMethodAllowHeader } from './v4MethodAllowHeader';

export const V4_BUYER_OPS_PREFIX = '/api/v1/final-ops/buyer/';
export const V4_BUYER_DB_ROLE_CACHE_TTL_MS = 60_000;
const MAX_BODY_BYTES = 32 * 1024;

export const BUYER_HOME_DESTINATION_IDS = [
  'buyer.home.today-shifts',
  'buyer.home.alerts',
  'buyer.home.quick-rebook',
  'buyer.home.shift-feed',
  'buyer.home.contacts',
] as const;

export const BUYER_BOOKING_DESTINATION_IDS = [
  'buyer.bookings.templates',
  'buyer.bookings.drafts',
  'buyer.bookings.quotes',
] as const;

export const BUYER_VENUE_DESTINATION_IDS = [
  'buyer.venues.map',
  'buyer.venues.zones',
  'buyer.venues.check-in-rules',
  'buyer.venues.walkthrough',
  'buyer.venues.multi-property',
  'buyer.venues.assets',
] as const;

export const BUYER_BRIEFING_DESTINATION_IDS = [
  'buyer.leads.preferred',
  'buyer.leads.briefing-notes',
  'buyer.leads.feedback',
] as const;

export const BUYER_ANALYTICS_DESTINATION_IDS = [
  'buyer.analytics.spend',
  'buyer.analytics.role-mix',
  'buyer.analytics.overtime',
  'buyer.analytics.fill-speed',
  'buyer.analytics.exports',
] as const;

export const BUYER_PARTNER_DESTINATION_IDS = [
  'buyer.agencies.directory',
  'buyer.agencies.scorecards',
  'buyer.agencies.preferences',
  'buyer.agencies.agreements',
  'buyer.agencies.restrictions',
] as const;

export const BUYER_COMPLIANCE_DESTINATION_IDS = [
  'buyer.compliance.records',
  'buyer.compliance.muster-archive',
] as const;

export const BUYER_SETTINGS_DESTINATION_IDS = [
  'buyer.settings.profile',
  'buyer.settings.team',
  'buyer.settings.approvals',
  'buyer.settings.notifications',
  'buyer.settings.integrations',
] as const;

export const ALL_BUYER_BATCH1_DESTINATION_IDS = [
  ...BUYER_HOME_DESTINATION_IDS,
  ...BUYER_BOOKING_DESTINATION_IDS,
  ...BUYER_VENUE_DESTINATION_IDS,
  ...BUYER_BRIEFING_DESTINATION_IDS,
  ...BUYER_ANALYTICS_DESTINATION_IDS,
  ...BUYER_PARTNER_DESTINATION_IDS,
  ...BUYER_COMPLIANCE_DESTINATION_IDS,
  ...BUYER_SETTINGS_DESTINATION_IDS,
] as const;

export interface V4FinalBuyerOpsApiContext {
  pool: QueryablePool | null;
  productApiCtx: ProductApiContext;
  txRole?: 'app_runtime';
}

interface BuyerPrincipal {
  userId: string;
  tenantId: string;
  role: ProductRole;
}

const verifiedRoleCache = new WeakMap<
  QueryablePool,
  { isSafe: boolean; checkedAtMs: number }
>();

export function clearV4BuyerRestrictedDbRoleCacheForPool(pool: QueryablePool): void {
  verifiedRoleCache.delete(pool);
}

const uuidSchema = z.string().check(z.refine((v) => STRICT_UUID_REGEX.test(v)));
const maskedRefSchema = z.string().check(z.refine((v) => /^[A-Za-z0-9_.:-]{2,64}$/.test(v)));
const sha256HexSchema = z.string().check(z.refine((v) => /^[0-9a-f]{64}$/i.test(v)));
const optionalZoneSchema = z.optional(
  z.nullable(z.string().check(z.refine((v) => /^[A-Za-z0-9_-]{2,32}$/.test(v))))
);

const boundedSafeString = (min: number, max: number) =>
  z.string().check(
    z.minLength(min),
    z.maxLength(max),
    z.refine((v) => v.trim().length >= min && !TRUST_CONTROL_CHARS_REGEX.test(v))
  );

const accessEventCreateSchema = z.strictObject({
  destinationId: z.enum([...BUYER_HOME_DESTINATION_IDS, ...BUYER_VENUE_DESTINATION_IDS, ...BUYER_SETTINGS_DESTINATION_IDS] as [string, ...string[]]),
  eventKind: z.enum([
    'DUTY_CONTACT_UPDATED',
    'SHIFT_TIMELINE_NOTE',
    'GATE_RULE_SET',
    'WALKTHROUGH_LOGGED',
    'BADGE_POLICY_SET',
    'MULTI_PROPERTY_LINKED',
    'TEAM_ACCESS_UPDATED',
    'BOOKING_CONFERENCE_NOTE',
  ]),
  propertyId: z.optional(z.nullable(uuidSchema)),
  subjectRef: maskedRefSchema,
  zoneCode: optionalZoneSchema,
  reason: boundedSafeString(3, 300),
});

const venueRuleCreateSchema = z.strictObject({
  destinationId: z.enum([
    ...BUYER_VENUE_DESTINATION_IDS,
    ...BUYER_BRIEFING_DESTINATION_IDS,
    ...BUYER_COMPLIANCE_DESTINATION_IDS,
    ...BUYER_SETTINGS_DESTINATION_IDS,
  ] as [string, ...string[]]),
  ruleKind: z.enum([
    'GEOFENCE_ZONE_RULE',
    'ARRIVAL_INSTRUCTION',
    'APPROVAL_THRESHOLD',
    'NOTIFICATION_PREF',
    'ERP_MAPPING',
    'MUSTER_ARCHIVE_SNAP',
    'BRIEFING_NOTE',
    'CAPTAIN_PREFERENCE',
    'SHIFT_FEEDBACK',
  ]),
  propertyId: z.optional(z.nullable(uuidSchema)),
  ruleKey: maskedRefSchema,
  versionNo: z.number().check(z.int(), z.minimum(1), z.maximum(10_000)),
  ruleSummary: boundedSafeString(3, 300),
  payloadSha256: z.optional(sha256HexSchema),
});

const commercialTermCreateSchema = z.strictObject({
  destinationId: z.enum([
    ...BUYER_HOME_DESTINATION_IDS,
    ...BUYER_BOOKING_DESTINATION_IDS,
    ...BUYER_ANALYTICS_DESTINATION_IDS,
    ...BUYER_PARTNER_DESTINATION_IDS,
  ] as [string, ...string[]]),
  termKind: z.enum([
    'BOOKING_TEMPLATE_SAVED',
    'BOOKING_DRAFT_SAVED',
    'QUOTE_COMPARED',
    'QUICK_REBOOK_TRIGGERED',
    'REPORT_EXPORT_LOGGED',
    'AGREEMENT_RECORDED',
    'PARTNER_PREFERENCE_SET',
    'PARTNER_RESTRICTION_SET',
  ]),
  propertyId: z.optional(z.nullable(uuidSchema)),
  agencyId: z.optional(z.nullable(uuidSchema)),
  bookingId: z.optional(z.nullable(uuidSchema)),
  termRef: maskedRefSchema,
  amountPaise: z.optional(z.nullable(z.number().check(z.int(), z.minimum(0), z.maximum(100_000_000)))),
  evidenceSha256: z.optional(sha256HexSchema),
  reason: boundedSafeString(3, 300),
});

const ACCESS_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'e.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
  eventKind: { sqlExpr: 'e.event_kind', pgType: 'text', defaultDir: 'asc' },
};

const RULE_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'r.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
  versionNo: { sqlExpr: 'r.version_no', pgType: 'int', defaultDir: 'desc' },
};

const TERM_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'c.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
  termKind: { sqlExpr: 'c.term_kind', pgType: 'text', defaultDir: 'asc' },
};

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

function toIso(val: unknown): string {
  if (val instanceof Date) return val.toISOString();
  return String(val ?? '');
}

function validateSafeText(
  raw: unknown,
  minLen = 3,
  maxLen = 300
): { ok: true; text: string } | { ok: false; code: string; error: string } {
  if (typeof raw !== 'string' || TRUST_CONTROL_CHARS_REGEX.test(raw)) {
    return { ok: false, code: 'INVALID_TEXT', error: `Text must be ${minLen}-${maxLen} safe characters` };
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
  if (safeText.length < minLen || safeText.length > maxLen || TRUST_CONTROL_CHARS_REGEX.test(normalized)) {
    return { ok: false, code: 'INVALID_TEXT', error: `Text must be ${minLen}-${maxLen} safe characters` };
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

async function resolveBuyerOrAdminPrincipal(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: V4FinalBuyerOpsApiContext
): Promise<BuyerPrincipal | null> {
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
  if (auth.claims.role !== 'BUYER' && auth.claims.role !== 'ADMIN') {
    sendErr(res, 403, 'FORBIDDEN', 'Buyer or Admin surface role required');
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
  if (cached && cached.isSafe && nowMs - cached.checkedAtMs < V4_BUYER_DB_ROLE_CACHE_TTL_MS) {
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
        console.error('[v4FinalBuyerOps] transaction failed code=' + (/^[A-Za-z0-9_]{1,32}$/.test(failCode) ? failCode : 'UNKNOWN'));
        try {
          await client.query('ROLLBACK');
        } catch (rbErr) {
          const rbCode =
            typeof rbErr === 'object' && rbErr !== null && 'code' in rbErr
              ? String((rbErr as { code?: unknown }).code)
              : '';
          console.error('[v4FinalBuyerOps] rollback failed code=' + (/^[A-Za-z0-9_]{1,32}$/.test(rbCode) ? rbCode : 'UNKNOWN'));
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
  ctx: V4FinalBuyerOpsApiContext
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

async function resolveScopedPropertyId(
  client: QueryClient,
  principal: BuyerPrincipal,
  requestedPropertyId: string | null | undefined
): Promise<
  | { ok: true; propertyId: string | null }
  | { ok: false; status: number; code: string; error: string }
> {
  const uRes = await client.query(
    `SELECT property_id, active
       FROM atithi_product_v1.users
      WHERE tenant_id = $1 AND id = $2
      LIMIT 1`,
    [principal.tenantId, principal.userId]
  );
  const reqProp = requestedPropertyId ? requestedPropertyId.toLowerCase() : null;

  if (principal.role === 'ADMIN') {
    return { ok: true, propertyId: reqProp };
  }

  if (uRes.rows.length === 0) {
    return {
      ok: false,
      status: 403,
      code: 'FORBIDDEN_PROPERTY_SCOPE',
      error: 'Buyer account has no active assigned property in tenant',
    };
  }
  const row = uRes.rows[0] as { property_id?: unknown; active?: unknown };
  if (row.active === false) {
    return { ok: false, status: 403, code: 'FORBIDDEN', error: 'Account is inactive' };
  }
  const ownProp = row.property_id ? String(row.property_id).toLowerCase() : null;
  if (!ownProp || !STRICT_UUID_REGEX.test(ownProp)) {
    return {
      ok: false,
      status: 403,
      code: 'FORBIDDEN_PROPERTY_SCOPE',
      error: 'Buyer account is missing an assigned property scope',
    };
  }
  if (reqProp && reqProp !== ownProp) {
    return {
      ok: false,
      status: 403,
      code: 'FORBIDDEN_PROPERTY_SCOPE',
      error: 'Cross-property access denied for buyer role',
    };
  }
  return { ok: true, propertyId: ownProp };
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

function mapPgError(err: unknown): { status: number; code: string; error: string } {
  const pgCode =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code ?? '')
      : '';
  if (pgCode === '23505') {
    return { status: 409, code: 'CONFLICT_DUPLICATE', error: 'Resource conflict detected; refresh and retry' };
  }
  if (pgCode === '23503') {
    return { status: 404, code: 'NOT_FOUND', error: 'Referenced resource not found in tenant' };
  }
  if (pgCode === '23514') {
    return { status: 400, code: 'VALIDATION_FAILED', error: 'Input violates schema constraints' };
  }
  if (pgCode === '22P02' || pgCode === '22007') {
    return { status: 400, code: 'VALIDATION_FAILED', error: 'Malformed identifier or timestamp' };
  }
  if (pgCode === '42501') {
    return { status: 403, code: 'FORBIDDEN', error: 'Tenant security policy denied operation' };
  }
  return { status: 500, code: 'INTERNAL_SERVER_ERROR', error: 'Unexpected buyer operations failure' };
}

function mapAccessEventRow(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    tenantId: String(r.tenant_id),
    propertyId: r.property_id ? String(r.property_id) : null,
    destinationId: String(r.destination_id),
    eventKind: String(r.event_kind),
    subjectRef: String(r.subject_ref),
    zoneCode: r.zone_code ? String(r.zone_code) : null,
    actorUserId: String(r.actor_user_id),
    reason: String(r.reason),
    metadataDigest: String(r.metadata_digest),
    createdAt: toIso(r.created_at),
  };
}

function mapVenueRuleRow(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    tenantId: String(r.tenant_id),
    propertyId: r.property_id ? String(r.property_id) : null,
    destinationId: String(r.destination_id),
    ruleKind: String(r.rule_kind),
    versionNo: Number(r.version_no ?? 1),
    actorUserId: String(r.actor_user_id),
    ruleKey: String(r.rule_key),
    ruleSummary: String(r.rule_summary),
    payloadSha256: String(r.payload_sha256),
    createdAt: toIso(r.created_at),
  };
}

function mapCommercialTermRow(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    tenantId: String(r.tenant_id),
    propertyId: r.property_id ? String(r.property_id) : null,
    agencyId: r.agency_id ? String(r.agency_id) : null,
    bookingId: r.booking_id ? String(r.booking_id) : null,
    destinationId: String(r.destination_id),
    termKind: String(r.term_kind),
    amountPaise: r.amount_paise !== null && r.amount_paise !== undefined ? exactLegacyPaise(r.amount_paise) : null,
    zeroWorkerFeeLocked: true as const,
    actorUserId: String(r.actor_user_id),
    termRef: String(r.term_ref),
    evidenceSha256: String(r.evidence_sha256),
    reason: String(r.reason),
    createdAt: toIso(r.created_at),
  };
}

const BUYER_DOMAINS: Readonly<Record<string, readonly string[]>> = {
  home: BUYER_HOME_DESTINATION_IDS,
  bookings: BUYER_BOOKING_DESTINATION_IDS,
  venues: BUYER_VENUE_DESTINATION_IDS,
  briefings: BUYER_BRIEFING_DESTINATION_IDS,
  analytics: BUYER_ANALYTICS_DESTINATION_IDS,
  partners: BUYER_PARTNER_DESTINATION_IDS,
  compliance: BUYER_COMPLIANCE_DESTINATION_IDS,
  settings: BUYER_SETTINGS_DESTINATION_IDS,
};

export async function handleV4FinalBuyerOpsRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: V4FinalBuyerOpsApiContext
): Promise<boolean> {
  const parsedUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
  const pathname = parsedUrl.pathname;
  if (!pathname.startsWith(V4_BUYER_OPS_PREFIX)) {
    return false;
  }

  const parts = pathname.slice(V4_BUYER_OPS_PREFIX.length).split('/').filter(Boolean);
  const resource = parts[0] ?? '';
  const seg1 = parts[1];
  const method = (req.method ?? 'GET').toUpperCase();

  try {
    const principal = await resolveBuyerOrAdminPrincipal(req, res, ctx);
    if (!principal) return true;

    const txOpts = {
      tenantId: principal.tenantId,
      ...(ctx.txRole ? { role: ctx.txRole } : {}),
    };

    const rawReqProp = parsedUrl.searchParams.get('propertyId')?.trim() || null;
    if (rawReqProp && !STRICT_UUID_REGEX.test(rawReqProp)) {
      sendErr(res, 400, 'INVALID_PROPERTY_ID', 'propertyId must be a valid UUID');
      return true;
    }

    // -------------------------------------------------------------------------
    // 1. GET /api/v1/final-ops/buyer/summary
    // -------------------------------------------------------------------------
    if (resource === 'summary' && seg1 === undefined) {
      if (method !== 'GET') {
        setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET is allowed for buyer ops summary');
        return true;
      }
      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const out = await withTenantTx(pool, txOpts, async (client) => {
        const scope = await resolveScopedPropertyId(client, principal, rawReqProp);
        if (!scope.ok) return scope;

        const counts = await client.query(
          `SELECT
             (SELECT COUNT(*)::int FROM atithi_product_v1.property_access_events WHERE tenant_id = $1 AND ($2::uuid IS NULL OR property_id = $2::uuid)) AS access_events,
             (SELECT COUNT(*)::int FROM atithi_product_v1.venue_rule_versions WHERE tenant_id = $1 AND ($2::uuid IS NULL OR property_id = $2::uuid)) AS venue_rules,
             (SELECT COUNT(*)::int FROM atithi_product_v1.commercial_term_events WHERE tenant_id = $1 AND ($2::uuid IS NULL OR property_id = $2::uuid)) AS commercial_terms`,
          [principal.tenantId, scope.propertyId]
        );
        const zoneCounts = await client.query(
          `SELECT zone_code, COUNT(*)::int AS raw_count
             FROM atithi_product_v1.property_access_events
            WHERE tenant_id = $1
              AND ($2::uuid IS NULL OR property_id = $2::uuid)
              AND zone_code IS NOT NULL
            GROUP BY zone_code
            ORDER BY zone_code ASC
            LIMIT 25`,
          [principal.tenantId, scope.propertyId]
        );
        const row = (counts.rows[0] ?? {}) as Record<string, unknown>;
        return {
          ok: true as const,
          summary: {
            role: principal.role,
            propertyId: scope.propertyId,
            destinationCount: 34,
            zeroWorkerFeeLocked: true as const,
            rawWorkerPiiExposed: false as const,
            minK: K_ANONYMITY_MIN_K,
            accessEvents: Number(row.access_events ?? 0),
            venueRules: Number(row.venue_rules ?? 0),
            commercialTerms: Number(row.commercial_terms ?? 0),
            zoneBands: zoneCounts.rows.map((zRow) => {
              const cnt = Number(zRow.raw_count ?? 0);
              if (!Number.isFinite(cnt) || cnt <= 0) {
                return { zoneCode: String(zRow.zone_code), band: 'UNKNOWN' as const, suppressed: true };
              }
              const bucket = applyKAnonymityBucket(cnt, K_ANONYMITY_MIN_K);
              return {
                zoneCode: String(zRow.zone_code),
                band: bucket.band,
                suppressed: bucket.suppressed,
              };
            }),
          },
        };
      });

      if (!out.ok) {
        sendErr(res, out.status, out.code, out.error);
        return true;
      }
      sendOk(res, 200, { summary: out.summary });
      return true;
    }

    // -------------------------------------------------------------------------
    // 2. Domain GET endpoints (home, bookings, venues, briefings, analytics, partners, compliance, settings)
    // -------------------------------------------------------------------------
    if (Object.prototype.hasOwnProperty.call(BUYER_DOMAINS, resource) && seg1 === undefined) {
      if (method !== 'GET') {
        setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET is allowed for domain feeds');
        return true;
      }
      const allowedDestIds = BUYER_DOMAINS[resource];
      const destinationFilter = parsedUrl.searchParams.get('destinationId')?.trim() || null;
      if (destinationFilter && !allowedDestIds.includes(destinationFilter)) {
        sendErr(res, 400, 'INVALID_DESTINATION', `Invalid destinationId for buyer ${resource}`);
        return true;
      }

      const mode =
        resource === 'home' || resource === 'venues'
          ? parsedUrl.searchParams.get('kind') === 'rules'
            ? 'rules'
            : 'access'
          : resource === 'briefings' || resource === 'compliance' || resource === 'settings'
            ? parsedUrl.searchParams.get('kind') === 'access'
              ? 'access'
              : 'rules'
            : 'terms';

      const allowlist =
        mode === 'access'
          ? ACCESS_SORT_ALLOWLIST
          : mode === 'rules'
            ? RULE_SORT_ALLOWLIST
            : TERM_SORT_ALLOWLIST;
      const keyset = parseKeysetParams(parsedUrl.searchParams, allowlist, 'createdAt');
      if (!keyset.ok) {
        sendErr(res, 400, keyset.code, keyset.error);
        return true;
      }

      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const out = await runKeysetQuery(keyset.params.cursor !== null, () =>
        withTenantTx(pool, txOpts, async (client) => {
          const scope = await resolveScopedPropertyId(client, principal, rawReqProp);
          if (!scope.ok) return scope;

          const alias = mode === 'access' ? 'e' : mode === 'rules' ? 'r' : 'c';
          const table =
            mode === 'access'
              ? 'atithi_product_v1.property_access_events'
              : mode === 'rules'
                ? 'atithi_product_v1.venue_rule_versions'
                : 'atithi_product_v1.commercial_term_events';

          // Bind only the parameters the SQL references: $3 is the allowlist only when no explicit filter is set.
          const params: unknown[] = [principal.tenantId, scope.propertyId];
          let destFilterSql: string;
          if (destinationFilter) {
            params.push(destinationFilter);
            destFilterSql = `${alias}.destination_id = $${params.length}`;
          } else {
            params.push([...allowedDestIds]);
            destFilterSql = `${alias}.destination_id = ANY($${params.length}::text[])`;
          }
          const ks = buildKeysetClause(keyset.params, `${alias}.id`, params.length + 1);
          params.push(...ks.values, keyset.params.limit + 1);

          const q = await client.query(
            `SELECT ${alias}.*, ${alias}.created_at::text AS created_at_cursor
               FROM ${table} ${alias}
              WHERE ${alias}.tenant_id = $1
                AND ($2::uuid IS NULL OR ${alias}.property_id = $2::uuid)
                AND ${destFilterSql}
                AND ${ks.predicateSql}
              ${ks.orderBySql}
              LIMIT $${params.length}`,
            params
          );
          return { ok: true as const, rows: q.rows, propertyId: scope.propertyId };
        })
      );

      if (!out.ok) {
        sendErr(res, out.status, out.code, out.error);
        return true;
      }

      const hasMore = out.rows.length > keyset.params.limit;
      const sliced = hasMore ? out.rows.slice(0, keyset.params.limit) : out.rows;
      const last = sliced[sliced.length - 1] as Record<string, unknown> | undefined;
      const nextCursor =
        hasMore && last
          ? encodeKeysetCursor(
              keyset.params.sortKey,
              keyset.params.sortKey === 'versionNo'
                ? Number(last.version_no)
                : keyset.params.sortKey === 'eventKind'
                  ? String(last.event_kind)
                  : keyset.params.sortKey === 'termKind'
                    ? String(last.term_kind)
                    : String(last.created_at_cursor ?? toIso(last.created_at)),
              String(last.id)
            )
          : null;

      const items =
        mode === 'access'
          ? sliced.map(mapAccessEventRow)
          : mode === 'rules'
            ? sliced.map(mapVenueRuleRow)
            : sliced.map(mapCommercialTermRow);

      sendOk(res, 200, {
        propertyId: out.propertyId,
        items,
        nextCursor,
        limit: keyset.params.limit,
      });
      return true;
    }

    // -------------------------------------------------------------------------
    // 3. Append-only write routes:
    //    POST /api/v1/final-ops/buyer/access-events
    //    POST /api/v1/final-ops/buyer/venue-rules
    //    POST /api/v1/final-ops/buyer/commercial-terms
    // -------------------------------------------------------------------------
    if (resource === 'access-events' && seg1 === undefined) {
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
      const parsed = accessEventCreateSchema.safeParse(bodyRes.value);
      if (!parsed.success) {
        sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid buyer property access event payload');
        return true;
      }
      const cleanReason = validateSafeText(parsed.data.reason, 3, 300);
      if (!cleanReason.ok) {
        sendErr(res, 400, cleanReason.code, cleanReason.error);
        return true;
      }

      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const digest = crypto
        .createHash('sha256')
        .update(`${parsed.data.destinationId}|${parsed.data.subjectRef}|${cleanReason.text}`, 'utf8')
        .digest('hex');

      const out = await withTenantTx(pool, txOpts, async (client) => {
        const scope = await resolveScopedPropertyId(client, principal, parsed.data.propertyId);
        if (!scope.ok) return scope;
        if (!scope.propertyId) {
          return { ok: false as const, status: 400, code: 'PROPERTY_ID_REQUIRED', error: 'propertyId is required' };
        }
        const ins = await client.query(
          `INSERT INTO atithi_product_v1.property_access_events
             (tenant_id, property_id, destination_id, event_kind, subject_ref, zone_code, actor_user_id, reason, metadata_digest)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           RETURNING *`,
          [
            principal.tenantId,
            scope.propertyId,
            parsed.data.destinationId,
            parsed.data.eventKind,
            parsed.data.subjectRef,
            parsed.data.zoneCode ?? null,
            principal.userId,
            cleanReason.text,
            digest,
          ]
        );
        return { ok: true as const, row: ins.rows[0] as Record<string, unknown> };
      });

      if (!out.ok) {
        sendErr(res, out.status, out.code, out.error);
        return true;
      }
      sendOk(res, 201, { item: mapAccessEventRow(out.row) });
      return true;
    }

    if (resource === 'venue-rules' && seg1 === undefined) {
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
      const parsed = venueRuleCreateSchema.safeParse(bodyRes.value);
      if (!parsed.success) {
        sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid buyer venue rule payload');
        return true;
      }
      const cleanSummary = validateSafeText(parsed.data.ruleSummary, 3, 300);
      if (!cleanSummary.ok) {
        sendErr(res, 400, cleanSummary.code, cleanSummary.error);
        return true;
      }

      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const sha =
        parsed.data.payloadSha256?.toLowerCase() ??
        crypto
          .createHash('sha256')
          .update(`${parsed.data.destinationId}|${parsed.data.ruleKey}|${parsed.data.versionNo}|${cleanSummary.text}`, 'utf8')
          .digest('hex');

      const out = await withTenantTx(pool, txOpts, async (client) => {
        const scope = await resolveScopedPropertyId(client, principal, parsed.data.propertyId);
        if (!scope.ok) return scope;
        if (!scope.propertyId) {
          return { ok: false as const, status: 400, code: 'PROPERTY_ID_REQUIRED', error: 'propertyId is required' };
        }
        const ins = await client.query(
          `INSERT INTO atithi_product_v1.venue_rule_versions
             (tenant_id, property_id, destination_id, rule_kind, version_no, actor_user_id, rule_key, rule_summary, payload_sha256)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           RETURNING *`,
          [
            principal.tenantId,
            scope.propertyId,
            parsed.data.destinationId,
            parsed.data.ruleKind,
            parsed.data.versionNo,
            principal.userId,
            parsed.data.ruleKey,
            cleanSummary.text,
            sha,
          ]
        );
        return { ok: true as const, row: ins.rows[0] as Record<string, unknown> };
      });

      if (!out.ok) {
        sendErr(res, out.status, out.code, out.error);
        return true;
      }
      sendOk(res, 201, { item: mapVenueRuleRow(out.row) });
      return true;
    }

    if (resource === 'commercial-terms' && seg1 === undefined) {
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
      const parsed = commercialTermCreateSchema.safeParse(bodyRes.value);
      if (!parsed.success) {
        sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid buyer commercial term payload');
        return true;
      }
      const cleanReason = validateSafeText(parsed.data.reason, 3, 300);
      if (!cleanReason.ok) {
        sendErr(res, 400, cleanReason.code, cleanReason.error);
        return true;
      }

      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const sha =
        parsed.data.evidenceSha256?.toLowerCase() ??
        crypto
          .createHash('sha256')
          .update(`${parsed.data.destinationId}|${parsed.data.termRef}|${cleanReason.text}`, 'utf8')
          .digest('hex');

      const out = await withTenantTx(pool, txOpts, async (client) => {
        const scope = await resolveScopedPropertyId(client, principal, parsed.data.propertyId);
        if (!scope.ok) return scope;
        if (!scope.propertyId) {
          return { ok: false as const, status: 400, code: 'PROPERTY_ID_REQUIRED', error: 'propertyId is required' };
        }
        const ins = await client.query(
          `INSERT INTO atithi_product_v1.commercial_term_events
             (tenant_id, property_id, agency_id, booking_id, destination_id, term_kind, amount_paise, zero_worker_fee_locked, actor_user_id, term_ref, evidence_sha256, reason)
           VALUES ($1, $2, $3, $4, $5, $6, $7, true, $8, $9, $10, $11)
           RETURNING *`,
          [
            principal.tenantId,
            scope.propertyId,
            parsed.data.agencyId ? parsed.data.agencyId.toLowerCase() : null,
            parsed.data.bookingId ? parsed.data.bookingId.toLowerCase() : null,
            parsed.data.destinationId,
            parsed.data.termKind,
            parsed.data.amountPaise ?? null,
            principal.userId,
            parsed.data.termRef,
            sha,
            cleanReason.text,
          ]
        );
        return { ok: true as const, row: ins.rows[0] as Record<string, unknown> };
      });

      if (!out.ok) {
        sendErr(res, out.status, out.code, out.error);
        return true;
      }
      sendOk(res, 201, { item: mapCommercialTermRow(out.row) });
      return true;
    }

    sendErr(res, 404, 'NOT_FOUND', 'Unknown buyer final-ops route');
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
