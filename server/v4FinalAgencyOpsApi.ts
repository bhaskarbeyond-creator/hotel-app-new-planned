import { exactLegacyPaise } from './legacyMoney';
/**
 * AtithiOps V15.08 — Wave V4-09C/D-BATCH2: AGENCY 32-Destination Operations API
 *
 * Mounted under `/api/v1/final-ops/agency/*`:
 *   - GET  /api/v1/final-ops/agency/home              (urgent-fill, check-in-live, notifications, handover)
 *   - GET  /api/v1/final-ops/agency/jobs              (open-bids, history — keyset 25/max 100)
 *   - GET  /api/v1/final-ops/agency/dispatch          (board, transport, reports — keyset 25/max 100)
 *   - GET  /api/v1/final-ops/agency/crew              (directory, skills, availability, attendance-log, training — keyset 25/max 100)
 *   - GET  /api/v1/final-ops/agency/captain           (checklists, communications — keyset 25/max 100)
 *   - GET  /api/v1/final-ops/agency/onboarding        (agreements, service-cities, go-live, licences, pf-esic, insurance, audits — keyset 25/max 100)
 *   - GET  /api/v1/final-ops/agency/settings          (profile, team, notifications, templates, privacy, disputes.{evidence,sla,splits,history} — keyset 25/max 100)
 *   - GET  /api/v1/final-ops/agency/events            (paginated agency_scope_events — keyset 25/max 100)
 *   - POST /api/v1/final-ops/agency/events            (append idempotent own-scope agency event across any of the 32 destinations)
 *
 * Security, Scope & Economic Invariants:
 *   - Strict RBAC: ONLY `AGENCY` (strictly own-scope!) and `ADMIN` (tenant-scoped); `BUYER` and `WORKER` -> `403 FORBIDDEN`.
 *   - Cross-agency guard: if an `AGENCY` caller requests `?agencyUserId=<other>` or body `{ agencyUserId: <other> }`, fail closed `403 CROSS_AGENCY_FORBIDDEN`.
 *   - Fail-closed `503 DB_UNAVAILABLE` when PG pool is absent/unreachable and `503 DB_ROLE_UNSAFE` when DB role has `rolsuper` or `rolbypassrls` (60s WeakMap cache).
 *   - Keyset pagination (`DEFAULT_KEYSET_LIMIT = 25`, `MAX_KEYSET_LIMIT = 100`, `400 INVALID_CURSOR`).
 *   - Immutable Rs. 0 worker fee (`workerFeePaise: 0`) & Direct Bank DBT (`settlementChannel: 'DIRECT_BANK_DBT'`); zero worker wallets; zero raw PII/secrets.
 *   - NFKC + Indic-digit phone/Aadhaar, exact GPS coordinate, control-char, and secret-token sanitization.
 */

import crypto from 'node:crypto';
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

const AGENCY_OPS_PREFIX = '/api/v1/final-ops/agency/';
const MAX_BODY_BYTES = 16 * 1024;
const MAX_SUMMARY_LENGTH = 240;

export const AGENCY_OPS_DB_ROLE_CACHE_TTL_MS = 60_000;
export const WORKER_FEE_PAISE = 0 as const;
export const SETTLEMENT_CHANNEL = 'DIRECT_BANK_DBT' as const;

export const BATCH2_DESTINATION_IDS = [
  // Home (4)
  'agency.home.urgent-fill',
  'agency.home.check-in-live',
  'agency.home.notifications',
  'agency.home.handover',
  // Jobs (2)
  'agency.jobs.open-bids',
  'agency.jobs.history',
  // Dispatch (3)
  'agency.dispatch.board',
  'agency.dispatch.transport',
  'agency.dispatch.reports',
  // Crew (5)
  'agency.crew.directory',
  'agency.crew.skills',
  'agency.crew.availability',
  'agency.crew.attendance-log',
  'agency.crew.training',
  // Captain / Leads (2)
  'agency.leads.checklists',
  'agency.leads.communications',
  // Onboarding & Vault (7)
  'agency.onboarding.agreements',
  'agency.onboarding.service-cities',
  'agency.onboarding.go-live',
  'agency.vault.licences',
  'agency.vault.pf-esic',
  'agency.vault.insurance',
  'agency.vault.audits',
  // Settings & Disputes (9)
  'agency.settings.profile',
  'agency.settings.team',
  'agency.settings.notifications',
  'agency.settings.templates',
  'agency.settings.privacy',
  'agency.disputes.evidence',
  'agency.disputes.sla',
  'agency.disputes.splits',
  'agency.disputes.history',
] as const;

export type Batch2DestinationId = (typeof BATCH2_DESTINATION_IDS)[number];

const BATCH2_DESTINATION_SET = new Set<string>(BATCH2_DESTINATION_IDS);

export const AGENCY_EVENT_KINDS = [
  'URGENT_GAP_FLAGGED',
  'CHECKIN_PULSE_LOGGED',
  'NOTIFICATION_ACKED',
  'HANDOVER_LOGGED',
  'BID_SUBMITTED',
  'SHIFT_HISTORY_ATTESTED',
  'DISPATCH_BOARD_UPDATED',
  'REPORTING_LOGISTICS_SET',
  'SHIFT_REPORT_SUBMITTED',
  'CREW_PROFILE_TAGGED',
  'CREW_SKILL_TAGGED',
  'CREW_AVAILABILITY_SET',
  'CREW_ATTENDANCE_VERIFIED',
  'CREW_TRAINING_COMPLETED',
  'CAPTAIN_CHECKLIST_COMPLETED',
  'CAPTAIN_BRIEFING_SENT',
  'AGREEMENT_ATTESTED',
  'SERVICE_CITY_CONFIGURED',
  'GO_LIVE_CHECKED',
  'VAULT_LICENCE_LOGGED',
  'VAULT_PF_ESIC_LOGGED',
  'VAULT_INSURANCE_LOGGED',
  'VAULT_AUDIT_REMEDIATED',
  'SETTINGS_PROFILE_UPDATED',
  'SETTINGS_TEAM_REVIEWED',
  'SETTINGS_ALERTS_SET',
  'SETTINGS_TEMPLATE_SAVED',
  'SETTINGS_PRIVACY_ATTESTED',
  'DISPUTE_EVIDENCE_LOGGED',
  'DISPUTE_SLA_ACKED',
  'DISPUTE_SPLIT_REVIEWED',
  'DISPUTE_HISTORY_ARCHIVED',
] as const;

export type AgencyScopeEventKind = (typeof AGENCY_EVENT_KINDS)[number];

const AGENCY_EVENT_KIND_SET = new Set<string>(AGENCY_EVENT_KINDS);

const CONTROL_CHARS_REGEX = /[\u0000-\u001F\u007F-\u009F]/;
const INVISIBLE_FORMAT_REGEX = /[\p{Cf}\u200B-\u200F\u202A-\u202E\uFEFF\u2060-\u206F]/gu;
const EXACT_GPS_PAIR_REGEX = /-?\d{1,3}\.\d{3,}\s*,\s*-?\d{1,3}\.\d{3,}/;
const SECRET_OR_TOKEN_REGEX =
  /\b(?:password|passwd|otp|pin|secret|bearer|token|api[_-]?key|sk_live|rzp_live)\s*[:=]/i;
const EMAIL_REGEX = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const TARGET_REF_REGEX = /^[A-Za-z0-9_.:-]{2,80}$/;
const CITY_CODE_REGEX = /^[A-Z0-9_-]{2,24}$/;
const SHA256_REGEX = /^[0-9a-f]{64}$/;

const DECIMAL_ZERO_BASES = [
  0x0030, // ASCII
  0x0660, // Arabic-Indic
  0x06f0, // Extended Arabic-Indic
  0x07c0, // NKo
  0x0966, // Devanagari
  0x09e6, // Bengali
  0x0a66, // Gurmukhi
  0x0ae6, // Gujarati
  0x0b66, // Oriya
  0x0be6, // Tamil
  0x0c66, // Telugu
  0x0ce6, // Kannada
  0x0d66, // Malayalam
  0x0de6, // Sinhala
  0x0e50, // Thai
  0x0ed0, // Lao
  0x0f20, // Tibetan
  0x1040, // Myanmar
  0x1090, // Myanmar Shan
  0x17e0, // Khmer
  0x1810, // Mongolian
] as const;

function normalizeUnicodeDigitsToAscii(input: string): string {
  let out = '';
  for (const ch of input.normalize('NFKC')) {
    const cp = ch.codePointAt(0);
    if (cp === undefined) continue;
    let mapped = ch;
    for (const base of DECIMAL_ZERO_BASES) {
      if (cp >= base && cp <= base + 9) {
        mapped = String.fromCharCode(48 + (cp - base));
        break;
      }
    }
    out += mapped;
  }
  return out;
}

export function validateSafeAgencyText(
  rawText: unknown,
  fieldLabel = 'Summary'
): { ok: true; value: string } | { ok: false; code: string; error: string } {
  if (typeof rawText !== 'string') {
    return { ok: false, code: 'INVALID_TEXT', error: `${fieldLabel} must be a string` };
  }
  if (CONTROL_CHARS_REGEX.test(rawText) || INVISIBLE_FORMAT_REGEX.test(rawText)) {
    return {
      ok: false,
      code: 'FORBIDDEN_CHARACTERS',
      error: `${fieldLabel} contains control or invisible characters`,
    };
  }
  const trimmed = rawText.normalize('NFKC').trim();
  if (trimmed.length < 3 || trimmed.length > MAX_SUMMARY_LENGTH) {
    return {
      ok: false,
      code: 'INVALID_LENGTH',
      error: `${fieldLabel} must be between 3 and ${MAX_SUMMARY_LENGTH} characters`,
    };
  }
  if (EXACT_GPS_PAIR_REGEX.test(trimmed)) {
    return {
      ok: false,
      code: 'PII_GPS_FORBIDDEN',
      error: `${fieldLabel} must not contain raw GPS coordinate pairs`,
    };
  }
  if (SECRET_OR_TOKEN_REGEX.test(trimmed)) {
    return {
      ok: false,
      code: 'SECRET_PATTERN_FORBIDDEN',
      error: `${fieldLabel} must not contain credentials or tokens`,
    };
  }
  if (EMAIL_REGEX.test(trimmed)) {
    return {
      ok: false,
      code: 'PII_EMAIL_FORBIDDEN',
      error: `${fieldLabel} must not contain raw email addresses`,
    };
  }
  const asciiDigits = normalizeUnicodeDigitsToAscii(trimmed);
  if (/\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/.test(asciiDigits)) {
    return {
      ok: false,
      code: 'PII_AADHAAR_FORBIDDEN',
      error: `${fieldLabel} must not contain Aadhaar-like 12-digit sequences`,
    };
  }
  if (/\b(?:\+?\d{1,3}[\s-]?)?[6-9]\d{9}\b/.test(asciiDigits)) {
    return {
      ok: false,
      code: 'PII_PHONE_FORBIDDEN',
      error: `${fieldLabel} must not contain raw mobile phone numbers`,
    };
  }
  return { ok: true, value: trimmed };
}

type QueryClientLike = {
  query: QueryablePool['query'];
};

export interface AgencyOpsApiContext {
  pool: QueryablePool | null;
  productApiCtx: ProductApiContext;
  txRole?: 'app_runtime';
}

interface RoleSafetyCacheEntry {
  safe: boolean;
  checkedAtMs: number;
}

const restrictedDbRoleCache = new WeakMap<object, RoleSafetyCacheEntry>();

export function clearAgencyOpsRestrictedDbRoleCacheForPool(pool: unknown): void {
  if (pool && typeof pool === 'object') {
    restrictedDbRoleCache.delete(pool);
  }
}

async function resolveDbRoleSafety(pool: QueryablePool, nowMs: number): Promise<boolean> {
  const cached = restrictedDbRoleCache.get(pool);
  if (cached && nowMs - cached.checkedAtMs < AGENCY_OPS_DB_ROLE_CACHE_TTL_MS) {
    return cached.safe;
  }
  const q = await pool.query(
    `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`
  );
  const row = q.rows[0] as { rolsuper?: boolean; rolbypassrls?: boolean } | undefined;
  const safe = row ? row.rolsuper !== true && row.rolbypassrls !== true : false;
  restrictedDbRoleCache.set(pool, { safe, checkedAtMs: nowMs });
  return safe;
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  if (res.writableEnded) return;
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

function sendOk(res: ServerResponse, status: number, data: Record<string, unknown>): void {
  sendJson(res, status, { ok: true, ...data });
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

const DRAIN_TIMEOUT_MS = 2000;

async function readJsonBody(
  req: IncomingMessage
): Promise<
  | { ok: true; value: unknown }
  | { ok: false; status: 400 | 413; code: string; error: string }
> {
  const contentLengthRaw = req.headers['content-length'];
  if (contentLengthRaw !== undefined) {
    const contentLength = Number(contentLengthRaw);
    if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
      req.resume();
      return { ok: false, status: 413, code: 'PAYLOAD_TOO_LARGE', error: 'Request payload exceeds 16 KiB limit' };
    }
  }

  return await new Promise((resolve) => {
    let settled = false;
    let totalBytes = 0;
    const chunks: Buffer[] = [];
    let exceeded = false;

    const finish = (resVal: { ok: true; value: unknown } | { ok: false; status: 400 | 413; code: string; error: string }) => {
      if (settled) return;
      settled = true;
      resolve(resVal);
    };

    const timer = setTimeout(() => {
      finish({ ok: false, status: 400, code: 'BODY_TIMEOUT', error: 'Request body timed out' });
    }, DRAIN_TIMEOUT_MS);

    req.on('data', (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_BODY_BYTES) {
        exceeded = true;
        return;
      }
      if (!exceeded) {
        chunks.push(chunk);
      }
    });

    req.on('end', () => {
      clearTimeout(timer);
      if (exceeded) {
        finish({ ok: false, status: 413, code: 'PAYLOAD_TOO_LARGE', error: 'Request payload exceeds 16 KiB limit' });
        return;
      }
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        finish({ ok: true, value: {} });
        return;
      }
      try {
        finish({ ok: true, value: JSON.parse(raw) });
      } catch {
        finish({ ok: false, status: 400, code: 'INVALID_JSON', error: 'Malformed JSON body' });
      }
    });

    req.on('error', () => {
      clearTimeout(timer);
      finish({ ok: false, status: 400, code: 'BODY_READ_ERROR', error: 'Failed to read request body' });
    });
  });
}

function toIsoString(val: unknown): string {
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'string' && val.trim()) {
    const parsed = Date.parse(val);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : val;
  }
  return new Date(0).toISOString();
}

function toIsoStringOrNull(val: unknown): string | null {
  if (val === null || val === undefined || val === '') return null;
  return toIsoString(val);
}

const BOOKING_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'b.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
};

const WORKER_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  id: { sqlExpr: 'w.id', pgType: 'uuid', defaultDir: 'asc' },
};

const ASSIGNMENT_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'a.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
};

const COMPLIANCE_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'd.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
};

const DISPUTE_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'dc.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
};

const EVENT_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'e.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
};

const createAgencyEventSchema = z.strictObject({
  agencyUserId: z.optional(z.string()),
  destinationId: z.string(),
  eventKind: z.string(),
  targetRef: z.string(),
  cityCode: z.optional(z.nullable(z.string())),
  summaryText: z.string(),
  metadataSha256: z.optional(z.string()),
  idempotencyKey: z.string(),
  workerFeePaise: z.optional(z.number()),
  settlementChannel: z.optional(z.string()),
});

interface AuthenticatedAgencyPrincipal {
  userId: string;
  tenantId: string;
  role: 'AGENCY' | 'ADMIN';
  effectiveAgencyUserId: string | null;
}

async function resolveAgencyOrAdminPrincipal(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: AgencyOpsApiContext,
  requestedAgencyIdRaw: string | null
): Promise<AuthenticatedAgencyPrincipal | null> {
  const authRes = await authenticateProductRequest(req, ctx.productApiCtx);
  if (!authRes.ok) {
    sendErr(
      res,
      authRes.status,
      authRes.error === 'ORIGIN_FORBIDDEN' || authRes.error === 'CSRF_INVALID'
        ? authRes.error
        : 'UNAUTHORIZED',
      authRes.reason ?? 'Authentication required'
    );
    return null;
  }

  const role: ProductRole = authRes.claims.role;
  if (role !== 'AGENCY' && role !== 'ADMIN') {
    sendErr(
      res,
      403,
      'FORBIDDEN',
      'Agency operations endpoints are strictly restricted to AGENCY and ADMIN principals'
    );
    return null;
  }

  const userId = authRes.claims.sub.toLowerCase();
  const tenantId = authRes.claims.tenantId.toLowerCase();

  let requestedAgencyId: string | null = null;
  if (requestedAgencyIdRaw && requestedAgencyIdRaw.trim()) {
    const clean = requestedAgencyIdRaw.trim().toLowerCase();
    if (!STRICT_UUID_REGEX.test(clean)) {
      sendErr(res, 400, 'INVALID_AGENCY_ID', 'agencyUserId must be a valid UUID');
      return null;
    }
    requestedAgencyId = clean;
  }

  if (role === 'AGENCY') {
    if (requestedAgencyId && requestedAgencyId !== userId) {
      sendErr(
        res,
        403,
        'CROSS_AGENCY_FORBIDDEN',
        'AGENCY principals cannot query or mutate another agency scope'
      );
      return null;
    }
    return {
      userId,
      tenantId,
      role: 'AGENCY',
      effectiveAgencyUserId: userId,
    };
  }

  return {
    userId,
    tenantId,
    role: 'ADMIN',
    effectiveAgencyUserId: requestedAgencyId,
  };
}

async function requireSafePool(
  res: ServerResponse,
  ctx: AgencyOpsApiContext
): Promise<QueryablePool | null> {
  const pool = ctx.pool;
  if (!pool) {
    sendErr(res, 503, 'DB_UNAVAILABLE', 'PostgreSQL database is unavailable');
    return null;
  }
  try {
    const safe = await resolveDbRoleSafety(pool, ctx.productApiCtx.nowMs());
    if (!safe) {
      sendErr(
        res,
        503,
        'DB_ROLE_UNSAFE',
        'Database role is not permitted for tenant-scoped queries (rolsuper / rolbypassrls disallowed)'
      );
      return null;
    }
    return pool;
  } catch {
    sendErr(res, 503, 'DB_UNAVAILABLE', 'PostgreSQL database connectivity check failed');
    return null;
  }
}

function mapScopeEventRow(r: Record<string, unknown>) {
  return {
    id: String(r.id).toLowerCase(),
    tenantId: String(r.tenant_id).toLowerCase(),
    agencyUserId: String(r.agency_user_id).toLowerCase(),
    actorUserId: String(r.actor_user_id).toLowerCase(),
    actorRole: String(r.actor_role),
    destinationId: String(r.destination_id),
    eventKind: String(r.event_kind),
    targetRef: String(r.target_ref),
    cityCode: r.city_code ? String(r.city_code) : null,
    summaryText: String(r.summary_text),
    metadataSha256: String(r.metadata_sha256),
    workerFeePaise: 0, // literal 0 so the money guard can prove the constant-fee invariant; identical to WORKER_FEE_PAISE (0 as const, line 47)
    settlementChannel: SETTLEMENT_CHANNEL,
    createdAt: toIsoString(r.created_at_text),
  };
}

async function queryScopedEvents(
  c: QueryClientLike,
  tenantId: string,
  agencyUserId: string | null,
  destinations: readonly string[] | null,
  limit: number,
  cursorStr: string | null
): Promise<
  | { ok: true; items: ReturnType<typeof mapScopeEventRow>[]; nextCursor: string | null }
  | { ok: false; code: 'INVALID_CURSOR' | 'INVALID_LIMIT' | 'INVALID_SORT'; error: string }
> {
  const sp = new URLSearchParams();
  sp.set('limit', String(limit));
  if (cursorStr) sp.set('cursor', cursorStr);
  const kp = parseKeysetParams(sp, EVENT_SORT_ALLOWLIST, 'createdAt');
  if (!kp.ok) {
    return { ok: false, code: kp.code, error: kp.error };
  }

  const params: unknown[] = [tenantId, agencyUserId, destinations];
  const ks = buildKeysetClause(kp.params, 'e.id', params.length + 1);
  params.push(...ks.values, kp.params.limit + 1);
  const limitIdx = params.length;

  const q = await c.query(
    `SELECT e.id, e.tenant_id, e.agency_user_id, e.actor_user_id, e.actor_role,
            e.destination_id, e.event_kind, e.target_ref, e.city_code,
            e.summary_text, e.metadata_sha256,
            e.created_at::text AS created_at_text
       FROM atithi_product_v1.agency_scope_events e
      WHERE e.tenant_id = $1::uuid
        AND ($2::uuid IS NULL OR e.agency_user_id = $2::uuid)
        AND ($3::text[] IS NULL OR e.destination_id = ANY($3::text[]))
        AND ${ks.predicateSql}
      ${ks.orderBySql}
      LIMIT $${limitIdx}`,
    params
  );

  const hasMore = q.rows.length > kp.params.limit;
  const slice = hasMore ? q.rows.slice(0, kp.params.limit) : q.rows;
  const last = slice[slice.length - 1];
  const nextCursor =
    hasMore && last
      ? encodeKeysetCursor('createdAt', String(last.created_at_text), String(last.id))
      : null;

  return {
    ok: true,
    items: slice.map((r) => mapScopeEventRow(r)),
    nextCursor,
  };
}

export async function handleV4FinalAgencyOpsRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: AgencyOpsApiContext
): Promise<boolean> {
  const parsedUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
  const pathname = parsedUrl.pathname;
  if (!pathname.startsWith(AGENCY_OPS_PREFIX)) {
    return false;
  }

  const subPath = pathname.slice(AGENCY_OPS_PREFIX.length);
  const method = (req.method ?? 'GET').toUpperCase();
  const queryAgencyId = parsedUrl.searchParams.get('agencyUserId');

  const principal = await resolveAgencyOrAdminPrincipal(req, res, ctx, queryAgencyId);
  if (!principal) return true;

  const pool = await requireSafePool(res, ctx);
  if (!pool) return true;

  const txOpts = { tenantId: principal.tenantId, role: ctx.txRole };
  const agencyFilterId = principal.effectiveAgencyUserId;

  const runSafe = async <T>(fn: () => Promise<T>): Promise<T | null> => {
    try {
      return await fn();
    } catch {
      sendErr(res, 503, 'DB_UNAVAILABLE', 'PostgreSQL query failed');
      return null;
    }
  };

  // ── 1. GET /api/v1/final-ops/agency/home ───────────────────────────────────
  if (subPath === 'home') {
    if (method !== 'GET') {
      setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'GET method required');
      return true;
    }

    const kp = parseKeysetParams(parsedUrl.searchParams, EVENT_SORT_ALLOWLIST, 'createdAt');
    if (!kp.ok) {
      sendErr(res, 400, kp.code, kp.error);
      return true;
    }

    const result = await runSafe(() =>
      withTenantTx(pool, txOpts, async (c) => {
        const urgentRes = await c.query(
          `SELECT b.id, b.title, b.role_code, b.headcount,
                  b.starts_at::text AS starts_at_text,
                  b.ends_at::text AS ends_at_text,
                  b.status,
                  COUNT(a.id) FILTER (WHERE a.status IN ('OFFERED', 'ACCEPTED'))::int AS filled_seats
             FROM atithi_product_v1.bookings b
             LEFT JOIN atithi_product_v1.assignments a
               ON a.tenant_id = b.tenant_id AND a.booking_id = b.id
             LEFT JOIN atithi_product_v1.workers w
               ON w.tenant_id = a.tenant_id AND w.id = a.worker_id
            WHERE b.tenant_id = $1::uuid
              AND b.status = 'OPEN'
              AND ($2::uuid IS NULL OR w.agency_id = $2::uuid OR w.agency_id IS NULL)
            GROUP BY b.id, b.title, b.role_code, b.headcount, b.starts_at, b.ends_at, b.status
            ORDER BY b.starts_at ASC, b.id ASC
            LIMIT 10`,
          [principal.tenantId, agencyFilterId]
        );

        const checkinRes = await c.query(
          `SELECT ae.id, ae.booking_id, ae.assignment_id, ae.event_type,
                  ae.recorded_at::text AS recorded_at_text,
                  w.id AS worker_id, w.display_name AS worker_label
             FROM atithi_product_v1.attendance_events ae
             JOIN atithi_product_v1.assignments a
               ON a.tenant_id = ae.tenant_id AND a.id = ae.assignment_id
             JOIN atithi_product_v1.workers w
               ON w.tenant_id = a.tenant_id AND w.id = a.worker_id
            WHERE ae.tenant_id = $1::uuid
              AND ($2::uuid IS NULL OR w.agency_id = $2::uuid)
            ORDER BY ae.recorded_at DESC, ae.id DESC
            LIMIT 25`,
          [principal.tenantId, agencyFilterId]
        );

        const evRes = await queryScopedEvents(
          c,
          principal.tenantId,
          agencyFilterId,
          [
            'agency.home.urgent-fill',
            'agency.home.check-in-live',
            'agency.home.notifications',
            'agency.home.handover',
          ],
          kp.params.limit,
          parsedUrl.searchParams.get('cursor')?.trim() || null
        );
        if (!evRes.ok) {
          return evRes;
        }

        return {
          ok: true as const,
          urgentGaps: urgentRes.rows.map((r) => {
            const headcount = Number(r.headcount ?? 0);
            const filled = Number(r.filled_seats ?? 0);
            return {
              bookingId: String(r.id).toLowerCase(),
              title: String(r.title),
              roleCode: String(r.role_code),
              headcount,
              filledSeats: filled,
              gapSeats: Math.max(0, headcount - filled),
              startsAt: toIsoString(r.starts_at_text),
              endsAt: toIsoString(r.ends_at_text),
              status: String(r.status),
            };
          }),
          liveCheckIns: checkinRes.rows.map((r) => ({
            id: String(r.id).toLowerCase(),
            bookingId: String(r.booking_id).toLowerCase(),
            assignmentId: String(r.assignment_id).toLowerCase(),
            workerId: String(r.worker_id).toLowerCase(),
            workerLabel: String(r.worker_label),
            eventType: String(r.event_type),
            recordedAt: toIsoString(r.recorded_at_text),
          })),
          items: evRes.items,
          nextCursor: evRes.nextCursor,
        };
      })
    );
    if (!result) return true;
    if (!result.ok) {
      sendErr(res, 400, result.code, result.error);
      return true;
    }

    sendOk(res, 200, {
      source: 'PG16_LIVE',
      agencyScope: agencyFilterId ?? 'TENANT_ALL_AGENCIES',
      workerFeePaise: 0, // literal 0 so the money guard can prove the constant-fee invariant; identical to WORKER_FEE_PAISE (0 as const, line 47)
      zeroWorkerFee: true,
      settlementChannel: SETTLEMENT_CHANNEL,
      directBankDbt: true,
      urgentGaps: result.urgentGaps,
      liveCheckIns: result.liveCheckIns,
      items: result.items,
      nextCursor: result.nextCursor,
      asOf: new Date().toISOString(),
    });
    return true;
  }

  // ── 2. GET /api/v1/final-ops/agency/jobs ───────────────────────────────────
  if (subPath === 'jobs') {
    if (method !== 'GET') {
      setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'GET method required');
      return true;
    }

    const kp = parseKeysetParams(parsedUrl.searchParams, BOOKING_SORT_ALLOWLIST, 'createdAt');
    if (!kp.ok) {
      sendErr(res, 400, kp.code, kp.error);
      return true;
    }

    const mode = parsedUrl.searchParams.get('view')?.trim().toLowerCase() || 'all';
    if (mode !== 'all' && mode !== 'open-bids' && mode !== 'history') {
      sendErr(res, 400, 'INVALID_VIEW', 'view must be all, open-bids, or history');
      return true;
    }

    const out = await runSafe(() =>
      withTenantTx(pool, txOpts, async (c) => {
        const params: unknown[] = [principal.tenantId, agencyFilterId, mode];
        const ks = buildKeysetClause(kp.params, 'b.id', params.length + 1);
        params.push(...ks.values, kp.params.limit + 1);
        const limitIdx = params.length;

        const q = await c.query(
          `SELECT b.id, b.title, b.role_code, b.headcount, b.status,
                  b.starts_at::text AS starts_at_text,
                  b.ends_at::text AS ends_at_text,
                  b.created_at::text AS created_at_text,
                  sq.id AS quote_id,
                  sq.quoted_rate_paise,
                  sq.status AS quote_status
             FROM atithi_product_v1.bookings b
             LEFT JOIN atithi_product_v1.shift_quotes sq
               ON sq.tenant_id = b.tenant_id
              AND sq.booking_id = b.id
              AND ($2::uuid IS NULL OR sq.agency_user_id = $2::uuid)
            WHERE b.tenant_id = $1::uuid
              AND (
                $3::text = 'all'
                OR ($3::text = 'open-bids' AND b.status = 'OPEN')
                OR ($3::text = 'history' AND b.status IN ('COMPLETED', 'CLOSED', 'SETTLED'))
              )
              AND (
                $2::uuid IS NULL
                OR b.status = 'OPEN'
                OR sq.agency_user_id = $2::uuid
              )
              AND ${ks.predicateSql}
            ${ks.orderBySql}
            LIMIT $${limitIdx}`,
          params
        );

        const hasMore = q.rows.length > kp.params.limit;
        const slice = hasMore ? q.rows.slice(0, kp.params.limit) : q.rows;
        const last = slice[slice.length - 1];
        const nextCursor =
          hasMore && last
            ? encodeKeysetCursor('createdAt', String(last.created_at_text), String(last.id))
            : null;

        const evRes = await queryScopedEvents(
          c,
          principal.tenantId,
          agencyFilterId,
          ['agency.jobs.open-bids', 'agency.jobs.history'],
          25,
          null
        );

        return {
          items: slice.map((r) => ({
            bookingId: String(r.id).toLowerCase(),
            title: String(r.title),
            roleCode: String(r.role_code),
            headcount: Number(r.headcount ?? 0),
            status: String(r.status),
            quoteId: r.quote_id ? String(r.quote_id).toLowerCase() : null,
            quotedRatePaise: r.quoted_rate_paise !== null && r.quoted_rate_paise !== undefined
              ? exactLegacyPaise(r.quoted_rate_paise)
              : null,
            quoteStatus: r.quote_status ? String(r.quote_status) : null,
            workerFeePaise: 0, // literal 0 so the money guard can prove the constant-fee invariant; identical to WORKER_FEE_PAISE (0 as const, line 47)
            settlementChannel: SETTLEMENT_CHANNEL,
            startsAt: toIsoString(r.starts_at_text),
            endsAt: toIsoString(r.ends_at_text),
            createdAt: toIsoString(r.created_at_text),
          })),
          recentEvents: evRes.ok ? evRes.items : [],
          nextCursor,
        };
      })
    );
    if (!out) return true;

    sendOk(res, 200, {
      source: 'PG16_LIVE',
      agencyScope: agencyFilterId ?? 'TENANT_ALL_AGENCIES',
      workerFeePaise: WORKER_FEE_PAISE,
      zeroWorkerFee: true,
      settlementChannel: SETTLEMENT_CHANNEL,
      items: out.items,
      recentEvents: out.recentEvents,
      nextCursor: out.nextCursor,
      asOf: new Date().toISOString(),
    });
    return true;
  }

  // ── 3. GET /api/v1/final-ops/agency/dispatch ───────────────────────────────
  if (subPath === 'dispatch') {
    if (method !== 'GET') {
      setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'GET method required');
      return true;
    }

    const kp = parseKeysetParams(parsedUrl.searchParams, ASSIGNMENT_SORT_ALLOWLIST, 'createdAt');
    if (!kp.ok) {
      sendErr(res, 400, kp.code, kp.error);
      return true;
    }

    const out = await runSafe(() =>
      withTenantTx(pool, txOpts, async (c) => {
        const params: unknown[] = [principal.tenantId, agencyFilterId];
        const ks = buildKeysetClause(kp.params, 'a.id', params.length + 1);
        params.push(...ks.values, kp.params.limit + 1);
        const limitIdx = params.length;

        const q = await c.query(
          `SELECT a.id, a.booking_id, a.seat_no, a.worker_id, a.status,
                  a.created_at::text AS created_at_text,
                  b.title AS booking_title,
                  w.display_name AS worker_label,
                  w.agency_id AS worker_agency_id
             FROM atithi_product_v1.assignments a
             JOIN atithi_product_v1.bookings b
               ON b.tenant_id = a.tenant_id AND b.id = a.booking_id
             JOIN atithi_product_v1.workers w
               ON w.tenant_id = a.tenant_id AND w.id = a.worker_id
            WHERE a.tenant_id = $1::uuid
              AND ($2::uuid IS NULL OR w.agency_id = $2::uuid)
              AND ${ks.predicateSql}
            ${ks.orderBySql}
            LIMIT $${limitIdx}`,
          params
        );

        const hasMore = q.rows.length > kp.params.limit;
        const slice = hasMore ? q.rows.slice(0, kp.params.limit) : q.rows;
        const last = slice[slice.length - 1];
        const nextCursor =
          hasMore && last
            ? encodeKeysetCursor('createdAt', String(last.created_at_text), String(last.id))
            : null;

        const evRes = await queryScopedEvents(
          c,
          principal.tenantId,
          agencyFilterId,
          ['agency.dispatch.board', 'agency.dispatch.transport', 'agency.dispatch.reports'],
          25,
          null
        );

        return {
          items: slice.map((r) => ({
            assignmentId: String(r.id).toLowerCase(),
            bookingId: String(r.booking_id).toLowerCase(),
            bookingTitle: String(r.booking_title),
            seatNo: Number(r.seat_no),
            workerId: String(r.worker_id).toLowerCase(),
            workerLabel: String(r.worker_label),
            agencyUserId: r.worker_agency_id ? String(r.worker_agency_id).toLowerCase() : null,
            status: String(r.status),
            createdAt: toIsoString(r.created_at_text),
          })),
          recentEvents: evRes.ok ? evRes.items : [],
          nextCursor,
        };
      })
    );
    if (!out) return true;

    sendOk(res, 200, {
      source: 'PG16_LIVE',
      agencyScope: agencyFilterId ?? 'TENANT_ALL_AGENCIES',
      workerFeePaise: WORKER_FEE_PAISE,
      zeroWorkerFee: true,
      items: out.items,
      recentEvents: out.recentEvents,
      nextCursor: out.nextCursor,
      asOf: new Date().toISOString(),
    });
    return true;
  }

  // ── 4. GET /api/v1/final-ops/agency/crew ───────────────────────────────────
  if (subPath === 'crew') {
    if (method !== 'GET') {
      setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'GET method required');
      return true;
    }

    const kp = parseKeysetParams(parsedUrl.searchParams, WORKER_SORT_ALLOWLIST, 'id');
    if (!kp.ok) {
      sendErr(res, 400, kp.code, kp.error);
      return true;
    }

    const out = await runSafe(() =>
      withTenantTx(pool, txOpts, async (c) => {
        const params: unknown[] = [principal.tenantId, agencyFilterId];
        const ks = buildKeysetClause(kp.params, 'w.id', params.length + 1);
        params.push(...ks.values, kp.params.limit + 1);
        const limitIdx = params.length;

        const q = await c.query(
          `SELECT w.id, w.user_id, w.agency_id, w.display_name, w.verified, w.active,
                  COUNT(ae.id) FILTER (WHERE ae.event_type = 'CHECK_OUT')::int AS completed_shifts
             FROM atithi_product_v1.workers w
             LEFT JOIN atithi_product_v1.assignments a
               ON a.tenant_id = w.tenant_id AND a.worker_id = w.id
             LEFT JOIN atithi_product_v1.attendance_events ae
               ON ae.tenant_id = a.tenant_id AND ae.assignment_id = a.id
            WHERE w.tenant_id = $1::uuid
              AND ($2::uuid IS NULL OR w.agency_id = $2::uuid)
              AND ${ks.predicateSql}
            GROUP BY w.id, w.user_id, w.agency_id, w.display_name, w.verified, w.active
            ${ks.orderBySql}
            LIMIT $${limitIdx}`,
          params
        );

        const hasMore = q.rows.length > kp.params.limit;
        const slice = hasMore ? q.rows.slice(0, kp.params.limit) : q.rows;
        const last = slice[slice.length - 1];
        const nextCursor =
          hasMore && last
            ? encodeKeysetCursor('id', String(last.id), String(last.id))
            : null;

        const evRes = await queryScopedEvents(
          c,
          principal.tenantId,
          agencyFilterId,
          [
            'agency.crew.directory',
            'agency.crew.skills',
            'agency.crew.availability',
            'agency.crew.attendance-log',
            'agency.crew.training',
          ],
          25,
          null
        );

        return {
          items: slice.map((r) => ({
            workerId: String(r.id).toLowerCase(),
            userId: r.user_id ? String(r.user_id).toLowerCase() : null,
            agencyUserId: r.agency_id ? String(r.agency_id).toLowerCase() : null,
            displayName: String(r.display_name),
            verified: Boolean(r.verified),
            active: Boolean(r.active),
            completedShifts: Number(r.completed_shifts ?? 0),
            workerFeePaise: WORKER_FEE_PAISE,
            settlementChannel: SETTLEMENT_CHANNEL,
          })),
          recentEvents: evRes.ok ? evRes.items : [],
          nextCursor,
        };
      })
    );
    if (!out) return true;

    sendOk(res, 200, {
      source: 'PG16_LIVE',
      agencyScope: agencyFilterId ?? 'TENANT_ALL_AGENCIES',
      workerFeePaise: WORKER_FEE_PAISE,
      zeroWorkerFee: true,
      settlementChannel: SETTLEMENT_CHANNEL,
      items: out.items,
      recentEvents: out.recentEvents,
      nextCursor: out.nextCursor,
      asOf: new Date().toISOString(),
    });
    return true;
  }

  // ── 5. GET /api/v1/final-ops/agency/captain ────────────────────────────────
  if (subPath === 'captain') {
    if (method !== 'GET') {
      setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'GET method required');
      return true;
    }

    const kp = parseKeysetParams(parsedUrl.searchParams, EVENT_SORT_ALLOWLIST, 'createdAt');
    if (!kp.ok) {
      sendErr(res, 400, kp.code, kp.error);
      return true;
    }

    const out = await runSafe(() =>
      withTenantTx(pool, txOpts, async (c) => {
        const tlRes = await c.query(
          `SELECT btl.id, btl.booking_id, btl.worker_id, btl.status,
                  btl.created_at::text AS created_at_text
             FROM atithi_product_v1.booking_team_leads btl
             JOIN atithi_product_v1.workers w
               ON w.tenant_id = btl.tenant_id AND w.id = btl.worker_id
            WHERE btl.tenant_id = $1::uuid
              AND ($2::uuid IS NULL OR w.agency_id = $2::uuid)
            ORDER BY btl.created_at DESC, btl.id DESC
            LIMIT 25`,
          [principal.tenantId, agencyFilterId]
        );

        const evRes = await queryScopedEvents(
          c,
          principal.tenantId,
          agencyFilterId,
          ['agency.leads.checklists', 'agency.leads.communications'],
          kp.params.limit,
          parsedUrl.searchParams.get('cursor')?.trim() || null
        );
        if (!evRes.ok) {
          return evRes;
        }

        return {
          ok: true as const,
          captains: tlRes.rows.map((r) => ({
            id: String(r.id).toLowerCase(),
            bookingId: String(r.booking_id).toLowerCase(),
            workerId: String(r.worker_id).toLowerCase(),
            status: String(r.status),
            assignedAt: toIsoString(r.created_at_text),
          })),
          items: evRes.items,
          nextCursor: evRes.nextCursor,
        };
      })
    );
    if (!out) return true;
    if (!out.ok) {
      sendErr(res, 400, out.code, out.error);
      return true;
    }

    sendOk(res, 200, {
      source: 'PG16_LIVE',
      agencyScope: agencyFilterId ?? 'TENANT_ALL_AGENCIES',
      workerFeePaise: WORKER_FEE_PAISE,
      zeroWorkerFee: true,
      captains: out.captains,
      items: out.items,
      nextCursor: out.nextCursor,
      asOf: new Date().toISOString(),
    });
    return true;
  }

  // ── 6. GET /api/v1/final-ops/agency/onboarding ─────────────────────────────
  if (subPath === 'onboarding') {
    if (method !== 'GET') {
      setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'GET method required');
      return true;
    }

    const kp = parseKeysetParams(parsedUrl.searchParams, COMPLIANCE_SORT_ALLOWLIST, 'createdAt');
    if (!kp.ok) {
      sendErr(res, 400, kp.code, kp.error);
      return true;
    }

    const out = await runSafe(() =>
      withTenantTx(pool, txOpts, async (c) => {
        const params: unknown[] = [principal.tenantId, agencyFilterId];
        const ks = buildKeysetClause(kp.params, 'd.id', params.length + 1);
        params.push(...ks.values, kp.params.limit + 1);
        const limitIdx = params.length;

        const q = await c.query(
          `SELECT d.id, d.agency_user_id, d.doc_type, d.ref_masked,
                  d.expiry_date::text AS expiry_date_text, d.status,
                  d.created_at::text AS created_at_text
             FROM atithi_product_v1.agency_compliance_docs d
            WHERE d.tenant_id = $1::uuid
              AND ($2::uuid IS NULL OR d.agency_user_id = $2::uuid)
              AND ${ks.predicateSql}
            ${ks.orderBySql}
            LIMIT $${limitIdx}`,
          params
        );

        const hasMore = q.rows.length > kp.params.limit;
        const slice = hasMore ? q.rows.slice(0, kp.params.limit) : q.rows;
        const last = slice[slice.length - 1];
        const nextCursor =
          hasMore && last
            ? encodeKeysetCursor('createdAt', String(last.created_at_text), String(last.id))
            : null;

        const evRes = await queryScopedEvents(
          c,
          principal.tenantId,
          agencyFilterId,
          [
            'agency.onboarding.agreements',
            'agency.onboarding.service-cities',
            'agency.onboarding.go-live',
            'agency.vault.licences',
            'agency.vault.pf-esic',
            'agency.vault.insurance',
            'agency.vault.audits',
          ],
          25,
          null
        );

        return {
          items: slice.map((r) => ({
            id: String(r.id).toLowerCase(),
            agencyUserId: String(r.agency_user_id).toLowerCase(),
            docType: String(r.doc_type),
            refMasked: String(r.ref_masked),
            expiryDate: String(r.expiry_date_text),
            status: String(r.status),
            createdAt: toIsoString(r.created_at_text),
          })),
          recentEvents: evRes.ok ? evRes.items : [],
          nextCursor,
        };
      })
    );
    if (!out) return true;

    sendOk(res, 200, {
      source: 'PG16_LIVE',
      agencyScope: agencyFilterId ?? 'TENANT_ALL_AGENCIES',
      workerFeePaise: WORKER_FEE_PAISE,
      zeroWorkerFee: true,
      settlementChannel: SETTLEMENT_CHANNEL,
      items: out.items,
      recentEvents: out.recentEvents,
      nextCursor: out.nextCursor,
      asOf: new Date().toISOString(),
    });
    return true;
  }

  // ── 7. GET /api/v1/final-ops/agency/settings ───────────────────────────────
  if (subPath === 'settings') {
    if (method !== 'GET') {
      setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'GET method required');
      return true;
    }

    const kp = parseKeysetParams(parsedUrl.searchParams, DISPUTE_SORT_ALLOWLIST, 'createdAt');
    if (!kp.ok) {
      sendErr(res, 400, kp.code, kp.error);
      return true;
    }

    const out = await runSafe(() =>
      withTenantTx(pool, txOpts, async (c) => {
        const permRes = await c.query(
          `SELECT id, agency_user_id, staff_label_masked, permission_scope, active,
                  created_at::text AS created_at_text
             FROM atithi_product_v1.agency_staff_permissions
            WHERE tenant_id = $1::uuid
              AND ($2::uuid IS NULL OR agency_user_id = $2::uuid)
            ORDER BY created_at DESC, id DESC
            LIMIT 25`,
          [principal.tenantId, agencyFilterId]
        );

        const params: unknown[] = [principal.tenantId, agencyFilterId];
        const ks = buildKeysetClause(kp.params, 'dc.id', params.length + 1);
        params.push(...ks.values, kp.params.limit + 1);
        const limitIdx = params.length;

        const dispRes = await c.query(
          `SELECT dc.id, dc.booking_id, dc.opened_by_user_id, dc.dispute_kind, dc.status,
                  dc.claimed_paise, dc.worker_fee_deduction_paise,
                  dc.recovery_split_buyer_pct, dc.recovery_split_agency_pct,
                  dc.evidence_sha256, dc.summary,
                  dc.sla_due_at::text AS sla_due_at_text,
                  dc.created_at::text AS created_at_text
             FROM atithi_product_v1.dispute_cases dc
            WHERE dc.tenant_id = $1::uuid
              AND ($2::uuid IS NULL OR dc.opened_by_user_id = $2::uuid)
              AND ${ks.predicateSql}
            ${ks.orderBySql}
            LIMIT $${limitIdx}`,
          params
        );

        const hasMore = dispRes.rows.length > kp.params.limit;
        const slice = hasMore ? dispRes.rows.slice(0, kp.params.limit) : dispRes.rows;
        const last = slice[slice.length - 1];
        const nextCursor =
          hasMore && last
            ? encodeKeysetCursor('createdAt', String(last.created_at_text), String(last.id))
            : null;

        const evRes = await queryScopedEvents(
          c,
          principal.tenantId,
          agencyFilterId,
          [
            'agency.settings.profile',
            'agency.settings.team',
            'agency.settings.notifications',
            'agency.settings.templates',
            'agency.settings.privacy',
            'agency.disputes.evidence',
            'agency.disputes.sla',
            'agency.disputes.splits',
            'agency.disputes.history',
          ],
          25,
          null
        );

        return {
          teamMembers: permRes.rows.map((r) => ({
            id: String(r.id).toLowerCase(),
            agencyUserId: String(r.agency_user_id).toLowerCase(),
            staffLabelMasked: String(r.staff_label_masked),
            permissionScope: String(r.permission_scope),
            active: Boolean(r.active),
            createdAt: toIsoString(r.created_at_text),
          })),
          disputes: slice.map((r) => ({
            id: String(r.id).toLowerCase(),
            bookingId: r.booking_id ? String(r.booking_id).toLowerCase() : null,
            openedByUserId: String(r.opened_by_user_id).toLowerCase(),
            disputeKind: String(r.dispute_kind),
            status: String(r.status),
            claimedPaise: exactLegacyPaise(r.claimed_paise ?? 0),
            workerFeeDeductionPaise: WORKER_FEE_PAISE,
            recoverySplitBuyerPct: Number(r.recovery_split_buyer_pct ?? 55),
            recoverySplitAgencyPct: Number(r.recovery_split_agency_pct ?? 45),
            evidenceSha256: r.evidence_sha256 ? String(r.evidence_sha256) : null,
            summary: String(r.summary),
            slaDueAt: toIsoStringOrNull(r.sla_due_at_text),
            createdAt: toIsoString(r.created_at_text),
          })),
          recentEvents: evRes.ok ? evRes.items : [],
          nextCursor,
        };
      })
    );
    if (!out) return true;

    sendOk(res, 200, {
      source: 'PG16_LIVE',
      agencyScope: agencyFilterId ?? 'TENANT_ALL_AGENCIES',
      workerFeePaise: WORKER_FEE_PAISE,
      zeroWorkerFee: true,
      settlementChannel: SETTLEMENT_CHANNEL,
      zeroRawPiiExports: true,
      teamMembers: out.teamMembers,
      disputes: out.disputes,
      recentEvents: out.recentEvents,
      nextCursor: out.nextCursor,
      asOf: new Date().toISOString(),
    });
    return true;
  }

  // ── 8. GET / POST /api/v1/final-ops/agency/events ──────────────────────────
  if (subPath === 'events') {
    if (method === 'GET') {
      const kp = parseKeysetParams(parsedUrl.searchParams, EVENT_SORT_ALLOWLIST, 'createdAt');
      if (!kp.ok) {
        sendErr(res, 400, kp.code, kp.error);
        return true;
      }

      const destParam = parsedUrl.searchParams.get('destinationId')?.trim() || null;
      if (destParam && !BATCH2_DESTINATION_SET.has(destParam)) {
        sendErr(res, 400, 'INVALID_DESTINATION', 'Requested destinationId is not in Batch 2 AGENCY allowlist');
        return true;
      }

      const out = await runSafe(() =>
        withTenantTx(pool, txOpts, (c) =>
          queryScopedEvents(
            c,
            principal.tenantId,
            agencyFilterId,
            destParam ? [destParam] : null,
            kp.params.limit,
            parsedUrl.searchParams.get('cursor')?.trim() || null
          )
        )
      );
      if (!out) return true;
      if (!out.ok) {
        sendErr(res, 400, out.code, out.error);
        return true;
      }

      sendOk(res, 200, {
        source: 'PG16_LIVE',
        agencyScope: agencyFilterId ?? 'TENANT_ALL_AGENCIES',
        workerFeePaise: WORKER_FEE_PAISE,
        zeroWorkerFee: true,
        settlementChannel: SETTLEMENT_CHANNEL,
        items: out.items,
        nextCursor: out.nextCursor,
        asOf: new Date().toISOString(),
      });
      return true;
    }

    if (method !== 'POST') {
      setMethodAllowHeader(res, ['POST']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'GET or POST method required');
      return true;
    }

    const bodyRes = await readJsonBody(req);
    if (!bodyRes.ok) {
      sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
      return true;
    }

    const parsed = createAgencyEventSchema.safeParse(bodyRes.value);
    if (!parsed.success) {
      sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid agency scope event payload');
      return true;
    }

    const {
      agencyUserId: bodyAgencyIdRaw,
      destinationId,
      eventKind,
      targetRef,
      cityCode,
      summaryText,
      metadataSha256,
      idempotencyKey,
      workerFeePaise,
      settlementChannel,
    } = parsed.data;

    if (workerFeePaise !== undefined && workerFeePaise !== WORKER_FEE_PAISE) {
      sendErr(
        res,
        422,
        'WORKER_FEE_FORBIDDEN',
        'Rs. 0 worker fee invariant is immutable; workerFeePaise must equal 0'
      );
      return true;
    }
    if (settlementChannel !== undefined && settlementChannel !== SETTLEMENT_CHANNEL) {
      sendErr(
        res,
        422,
        'DIRECT_DBT_REQUIRED',
        'All payouts must use DIRECT_BANK_DBT; wallets are permanently disabled'
      );
      return true;
    }

    let targetAgencyUserId: string;
    if (principal.role === 'AGENCY') {
      if (bodyAgencyIdRaw && bodyAgencyIdRaw.trim()) {
        const cleanBodyAgency = bodyAgencyIdRaw.trim().toLowerCase();
        if (!STRICT_UUID_REGEX.test(cleanBodyAgency)) {
          sendErr(res, 400, 'INVALID_AGENCY_ID', 'agencyUserId must be a valid UUID');
          return true;
        }
        if (cleanBodyAgency !== principal.userId) {
          sendErr(
            res,
            403,
            'CROSS_AGENCY_FORBIDDEN',
            'AGENCY principals cannot write events for another agency'
          );
          return true;
        }
      }
      targetAgencyUserId = principal.userId;
    } else {
      const candidate = (bodyAgencyIdRaw?.trim() || principal.effectiveAgencyUserId || '').toLowerCase();
      if (!STRICT_UUID_REGEX.test(candidate)) {
        sendErr(res, 400, 'AGENCY_USER_ID_REQUIRED', 'ADMIN requests must specify a valid agencyUserId UUID');
        return true;
      }
      targetAgencyUserId = candidate;
    }

    const cleanDest = destinationId.trim();
    if (!BATCH2_DESTINATION_SET.has(cleanDest)) {
      sendErr(res, 400, 'UNKNOWN_DESTINATION_ID', 'destinationId is not in the Batch 2 AGENCY allowlist');
      return true;
    }

    const cleanKind = eventKind.trim();
    if (!AGENCY_EVENT_KIND_SET.has(cleanKind)) {
      sendErr(res, 400, 'UNKNOWN_EVENT_KIND', 'eventKind is not permitted');
      return true;
    }

    const cleanRef = targetRef.trim();
    if (!TARGET_REF_REGEX.test(cleanRef)) {
      sendErr(res, 400, 'INVALID_TARGET_REF', 'targetRef must be 2-80 safe ASCII identifier chars');
      return true;
    }

    const cleanCity = cityCode && cityCode.trim() ? cityCode.trim().toUpperCase() : null;
    if (cleanCity && !CITY_CODE_REGEX.test(cleanCity)) {
      sendErr(res, 400, 'INVALID_CITY_CODE', 'cityCode must match ^[A-Z0-9_-]{2,24}$');
      return true;
    }

    const safeSummary = validateSafeAgencyText(summaryText, 'summaryText');
    if (!safeSummary.ok) {
      sendErr(res, 400, safeSummary.code, safeSummary.error);
      return true;
    }

    const cleanIdem = idempotencyKey.trim();
    if (cleanIdem.length < 4 || cleanIdem.length > 128 || CONTROL_CHARS_REGEX.test(cleanIdem)) {
      sendErr(res, 400, 'INVALID_IDEMPOTENCY_KEY', 'idempotencyKey must be 4-128 non-control chars');
      return true;
    }

    const digestToStore =
      metadataSha256 && SHA256_REGEX.test(metadataSha256.trim())
        ? metadataSha256.trim()
        : crypto
            .createHash('sha256')
            .update(`${principal.tenantId}:${targetAgencyUserId}:${cleanDest}:${cleanKind}:${cleanRef}:${safeSummary.value}`)
            .digest('hex');

    const txResult = await runSafe(() =>
      withTenantTx(pool, txOpts, async (c) => {
        const existing = await c.query(
          `SELECT id, tenant_id, agency_user_id, actor_user_id, actor_role,
                  destination_id, event_kind, target_ref, city_code,
                  summary_text, metadata_sha256, created_at::text AS created_at_text
             FROM atithi_product_v1.agency_scope_events
            WHERE tenant_id = $1::uuid
              AND agency_user_id = $2::uuid
              AND idempotency_key = $3`,
          [principal.tenantId, targetAgencyUserId, cleanIdem]
        );

        if (existing.rows.length > 0) {
          const ex = existing.rows[0];
          if (
            String(ex.destination_id) !== cleanDest ||
            String(ex.event_kind) !== cleanKind ||
            String(ex.target_ref) !== cleanRef ||
            String(ex.summary_text) !== safeSummary.value
          ) {
            return { kind: 'CONFLICT' as const };
          }
          return { kind: 'OK' as const, statusCode: 200 as const, event: mapScopeEventRow(ex) };
        }

        const newId = crypto.randomUUID();
        const ins = await c.query(
          `INSERT INTO atithi_product_v1.agency_scope_events (
             tenant_id, id, agency_user_id, actor_user_id, actor_role,
             destination_id, event_kind, target_ref, city_code,
             summary_text, metadata_sha256, worker_fee_paise, settlement_channel, idempotency_key
           ) VALUES (
             $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5,
             $6, $7, $8, $9,
             $10, $11, 0, 'DIRECT_BANK_DBT', $12
           )
           RETURNING id, tenant_id, agency_user_id, actor_user_id, actor_role,
                     destination_id, event_kind, target_ref, city_code,
                     summary_text, metadata_sha256, created_at::text AS created_at_text`,
          [
            principal.tenantId,
            newId,
            targetAgencyUserId,
            principal.userId,
            principal.role,
            cleanDest,
            cleanKind,
            cleanRef,
            cleanCity,
            safeSummary.value,
            digestToStore,
            cleanIdem,
          ]
        );

        return {
          kind: 'OK' as const,
          statusCode: 201 as const,
          event: mapScopeEventRow(ins.rows[0]),
        };
      })
    );
    if (!txResult) return true;
    if (txResult.kind === 'CONFLICT') {
      sendErr(res, 409, 'IDEMPOTENCY_CONFLICT', 'Idempotency key already used with different payload');
      return true;
    }

    sendOk(res, txResult.statusCode, {
      source: 'PG16_LIVE',
      workerFeePaise: WORKER_FEE_PAISE,
      zeroWorkerFee: true,
      settlementChannel: SETTLEMENT_CHANNEL,
      event: txResult.event,
    });
    return true;
  }

  sendErr(res, 404, 'ROUTE_NOT_FOUND', 'Unknown agency final-ops endpoint');
  return true;
}
