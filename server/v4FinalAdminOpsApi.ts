import { exactLegacyPaise } from './legacyMoney';
/**
 * AtithiOps V15.05 — Wave V4-09C/D Batch 1: Final Admin Ops API Router
 *
 * Covers the 15 ADMIN Batch-1 destinations under `/api/v1/final-ops/admin/*`:
 *   - Command (4):
 *       `admin.command.city-board`, `admin.command.sla-timers`,
 *       `admin.command.broadcasts`, `admin.command.handover`
 *   - Reporting (5):
 *       `admin.reports.fill-rate`, `admin.reports.attendance-sla`,
 *       `admin.reports.dispute-ratios`, `admin.reports.scheduled-exports`,
 *       `admin.reports.board-pack`
 *   - Dispute Desk (3):
 *       `admin.disputes.arbitration`, `admin.disputes.evidence-hashes`,
 *       `admin.disputes.recovery-ledger`
 *   - Compliance Desk (3):
 *       `admin.compliance.retention`, `admin.compliance.vendor-docs`,
 *       `admin.compliance.grievance-log`
 *
 * Security & Persistence Guarantees:
 *   - Strictly `ADMIN` only (`401` unauthenticated, `403` for BUYER / AGENCY / WORKER).
 *   - Returns `503 DB_UNAVAILABLE` whenever `ctx.pool === null` (fail-closed; zero memory fallback).
 *   - 60s cached restricted DB role guard (`!rolsuper && !rolbypassrls` -> `503 DB_ROLE_UNSAFE`).
 *   - Forced-RLS tenant-scoped transactions (`withTenantTx`).
 *   - Opaque keyset pagination via `server/keyset.ts` (default 25, clamped max 100).
 *   - High-risk commits (`disputes/commit`, `compliance/commit`) enforce
 *     Maker != Checker (`403 SELF_APPROVAL_FORBIDDEN`) + 5-min (`<= 300s`) single-use
 *     action-bound MFA step-up (`X-MFA-Step-Up` via `server/adminMfa.ts`).
 *   - Zero raw PII / exact GPS, zero worker fee invariant (`zeroWorkerFeeLocked: true`).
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
import {
  ProductApiError,
  assertSafeAuditReason,
  authenticateProductRequest,
  headerValue,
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

export const V4_ADMIN_OPS_PREFIX = '/api/v1/final-ops/admin/';
export const V4_ADMIN_DB_ROLE_CACHE_TTL_MS = 60_000;
export const V4_ADMIN_STEP_UP_TTL_SEC = STEP_UP_TTL_SEC; // 300s
export const V4_ADMIN_STEP_UP_ACTION = 'V4_FINAL_ADMIN_HIGH_RISK_COMMIT' as const;
const MAX_BODY_BYTES = 32 * 1024;

export const ADMIN_COMMAND_DESTINATION_IDS = [
  'admin.command.city-board',
  'admin.command.sla-timers',
  'admin.command.broadcasts',
  'admin.command.handover',
] as const;

export const ADMIN_REPORTING_DESTINATION_IDS = [
  'admin.reports.fill-rate',
  'admin.reports.attendance-sla',
  'admin.reports.dispute-ratios',
  'admin.reports.scheduled-exports',
  'admin.reports.board-pack',
] as const;

export const ADMIN_DISPUTE_DESTINATION_IDS = [
  'admin.disputes.arbitration',
  'admin.disputes.evidence-hashes',
  'admin.disputes.recovery-ledger',
] as const;

export const ADMIN_COMPLIANCE_DESTINATION_IDS = [
  'admin.compliance.retention',
  'admin.compliance.vendor-docs',
  'admin.compliance.grievance-log',
] as const;

export interface V4FinalAdminOpsApiContext {
  pool: QueryablePool | null;
  productApiCtx: ProductApiContext;
  txRole?: 'app_runtime';
}

interface AdminPrincipal {
  userId: string;
  tenantId: string;
  role: ProductRole;
  sessionDigest: string;
}

const verifiedRoleCache = new WeakMap<
  QueryablePool,
  { isSafe: boolean; checkedAtMs: number }
>();

export function clearV4AdminRestrictedDbRoleCacheForPool(pool: QueryablePool): void {
  verifiedRoleCache.delete(pool);
}

const uuidSchema = z.string().check(z.refine((v) => STRICT_UUID_REGEX.test(v)));
const maskedRefSchema = z.string().check(z.refine((v) => /^[A-Za-z0-9_.:-]{3,64}$/.test(v)));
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

const commandEventCreateSchema = z.strictObject({
  destinationId: z.enum(ADMIN_COMMAND_DESTINATION_IDS),
  eventKind: z.enum([
    'ADMIN_CITY_SNAPSHOT',
    'ADMIN_SLA_WATCH',
    'ADMIN_BROADCAST_POSTED',
    'ADMIN_SHIFT_HANDOVER',
  ]),
  propertyId: z.optional(z.nullable(uuidSchema)),
  subjectRef: maskedRefSchema,
  zoneCode: optionalZoneSchema,
  reason: boundedSafeString(3, 300),
});

const reportExportCreateSchema = z.strictObject({
  destinationId: z.enum(ADMIN_REPORTING_DESTINATION_IDS),
  termKind: z.enum(['REPORT_EXPORT_LOGGED', 'BOARD_PACK_GENERATED']),
  propertyId: z.optional(z.nullable(uuidSchema)),
  termRef: maskedRefSchema,
  evidenceSha256: sha256HexSchema,
  reason: boundedSafeString(3, 300),
});

const disputeProposeSchema = z.strictObject({
  destinationId: z.enum(ADMIN_DISPUTE_DESTINATION_IDS),
  termKind: z.enum([
    'DISPUTE_ARBITRATION_PROPOSED',
    'EVIDENCE_HASH_SEALED',
    'RECOVERY_LEDGER_PROPOSED',
  ]),
  propertyId: z.optional(z.nullable(uuidSchema)),
  agencyId: z.optional(z.nullable(uuidSchema)),
  bookingId: z.optional(z.nullable(uuidSchema)),
  termRef: maskedRefSchema,
  amountPaise: z.optional(z.nullable(z.number().check(z.int(), z.minimum(0), z.maximum(100_000_000)))),
  evidenceSha256: sha256HexSchema,
  reason: boundedSafeString(5, 300),
});

const disputeCommitSchema = z.strictObject({
  destinationId: z.enum(ADMIN_DISPUTE_DESTINATION_IDS),
  termKind: z.enum(['DISPUTE_ARBITRATION_COMMITTED', 'RECOVERY_LEDGER_COMMITTED']),
  proposalEventId: uuidSchema,
  termRef: maskedRefSchema,
  amountPaise: z.optional(z.nullable(z.number().check(z.int(), z.minimum(0), z.maximum(100_000_000)))),
  evidenceSha256: sha256HexSchema,
  reason: boundedSafeString(5, 300),
});

const complianceProposeSchema = z.strictObject({
  destinationId: z.enum(ADMIN_COMPLIANCE_DESTINATION_IDS),
  ruleKind: z.enum([
    'RETENTION_POLICY_PROPOSAL',
    'VENDOR_DOC_PROPOSAL',
    'GRIEVANCE_SLA_PROPOSAL',
  ]),
  propertyId: z.optional(z.nullable(uuidSchema)),
  ruleKey: maskedRefSchema,
  versionNo: z.number().check(z.int(), z.minimum(1), z.maximum(10_000)),
  ruleSummary: boundedSafeString(5, 300),
  payloadSha256: sha256HexSchema,
});

const complianceCommitSchema = z.strictObject({
  destinationId: z.enum(ADMIN_COMPLIANCE_DESTINATION_IDS),
  ruleKind: z.enum([
    'RETENTION_POLICY_COMMIT',
    'VENDOR_DOC_COMMIT',
    'GRIEVANCE_SLA_COMMIT',
  ]),
  proposalEventId: uuidSchema,
  ruleKey: maskedRefSchema,
  versionNo: z.number().check(z.int(), z.minimum(1), z.maximum(10_000)),
  ruleSummary: boundedSafeString(5, 300),
  payloadSha256: sha256HexSchema,
});

const ACCESS_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'e.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
  eventKind: { sqlExpr: 'e.event_kind', pgType: 'text', defaultDir: 'asc' },
};

const TERM_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'c.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
  termKind: { sqlExpr: 'c.term_kind', pgType: 'text', defaultDir: 'asc' },
};

const RULE_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'r.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
  versionNo: { sqlExpr: 'r.version_no', pgType: 'int', defaultDir: 'desc' },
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

async function resolveAdminPrincipal(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: V4FinalAdminOpsApiContext
): Promise<AdminPrincipal | null> {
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
  if (auth.claims.role !== 'ADMIN') {
    sendErr(res, 403, 'FORBIDDEN', 'Admin surface role required');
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
  if (cached && cached.isSafe && nowMs - cached.checkedAtMs < V4_ADMIN_DB_ROLE_CACHE_TTL_MS) {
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
        console.error('[v4FinalAdminOps] transaction failed code=' + (/^[A-Za-z0-9_]{1,32}$/.test(failCode) ? failCode : 'UNKNOWN'));
        try {
          await client.query('ROLLBACK');
        } catch (rbErr) {
          const rbCode =
            typeof rbErr === 'object' && rbErr !== null && 'code' in rbErr
              ? String((rbErr as { code?: unknown }).code)
              : '';
          console.error('[v4FinalAdminOps] rollback failed code=' + (/^[A-Za-z0-9_]{1,32}$/.test(rbCode) ? rbCode : 'UNKNOWN'));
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
  ctx: V4FinalAdminOpsApiContext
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

async function verifyAndConsumeStepUp(
  req: IncomingMessage,
  ctx: V4FinalAdminOpsApiContext,
  principal: AdminPrincipal,
  targetId: string,
  pathname: string,
  body: Record<string, unknown>,
  txClient: QueryClient
): Promise<
  | { ok: true; mfaGrantId: string }
  | { ok: false; status: number; code: string; error: string }
> {
  if (ctx.productApiCtx.enforceAdminMfaStepUp === false) {
    return { ok: true, mfaGrantId: `mfa_bypass_${crypto.randomBytes(8).toString('hex')}` };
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
      error: `Single-use action-bound MFA step-up grant (TTL <= ${V4_ADMIN_STEP_UP_TTL_SEC}s) is required for this high-risk admin commit.`,
    };
  }
  try {
    const mfaService = getOrInitAdminMfaService(ctx.productApiCtx);
    const intentDigest = buildStepUpIntentDigest({
      tenantId: principal.tenantId,
      userId: principal.userId,
      action: V4_ADMIN_STEP_UP_ACTION,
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
      nowMs: ctx.productApiCtx.nowMs(),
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
    if (constraint.includes('maker_checker')) {
      return {
        status: 403,
        code: 'SELF_APPROVAL_FORBIDDEN',
        error: 'Maker-checker rule: proposer cannot commit their own submission',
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
  return { status: 500, code: 'INTERNAL_SERVER_ERROR', error: 'Unexpected admin operations failure' };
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
    proposerUserId: r.proposer_user_id ? String(r.proposer_user_id) : null,
    proposalEventId: r.proposal_event_id ? String(r.proposal_event_id) : null,
    actorUserId: String(r.actor_user_id),
    reason: String(r.reason),
    metadataDigest: String(r.metadata_digest),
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
    proposerUserId: r.proposer_user_id ? String(r.proposer_user_id) : null,
    proposalEventId: r.proposal_event_id ? String(r.proposal_event_id) : null,
    actorUserId: String(r.actor_user_id),
    termRef: String(r.term_ref),
    evidenceSha256: String(r.evidence_sha256),
    reason: String(r.reason),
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
    proposerUserId: r.proposer_user_id ? String(r.proposer_user_id) : null,
    proposalEventId: r.proposal_event_id ? String(r.proposal_event_id) : null,
    actorUserId: String(r.actor_user_id),
    ruleKey: String(r.rule_key),
    ruleSummary: String(r.rule_summary),
    payloadSha256: String(r.payload_sha256),
    createdAt: toIso(r.created_at),
  };
}

export async function handleV4FinalAdminOpsRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: V4FinalAdminOpsApiContext
): Promise<boolean> {
  const parsedUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
  const pathname = parsedUrl.pathname;
  if (!pathname.startsWith(V4_ADMIN_OPS_PREFIX)) {
    return false;
  }

  const parts = pathname.slice(V4_ADMIN_OPS_PREFIX.length).split('/').filter(Boolean);
  const resource = parts[0] ?? '';
  const seg1 = parts[1];
  const method = (req.method ?? 'GET').toUpperCase();

  try {
    const principal = await resolveAdminPrincipal(req, res, ctx);
    if (!principal) return true;

    const txOpts = {
      tenantId: principal.tenantId,
      ...(ctx.txRole ? { role: ctx.txRole } : {}),
    };

    // -------------------------------------------------------------------------
    // 1. GET /api/v1/final-ops/admin/summary
    // -------------------------------------------------------------------------
    if (resource === 'summary' && seg1 === undefined) {
      if (method !== 'GET') {
        setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET is allowed for admin ops summary');
        return true;
      }
      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const summary = await withTenantTx(pool, txOpts, async (client) => {
        const counts = await client.query(
          `SELECT
             (SELECT COUNT(*)::int FROM atithi_product_v1.property_access_events WHERE tenant_id = $1 AND destination_id LIKE 'admin.command.%') AS command_events,
             (SELECT COUNT(*)::int FROM atithi_product_v1.commercial_term_events WHERE tenant_id = $1 AND destination_id LIKE 'admin.reports.%') AS report_exports,
             (SELECT COUNT(*)::int FROM atithi_product_v1.commercial_term_events WHERE tenant_id = $1 AND destination_id LIKE 'admin.disputes.%') AS dispute_events,
             (SELECT COUNT(*)::int FROM atithi_product_v1.venue_rule_versions WHERE tenant_id = $1 AND destination_id LIKE 'admin.compliance.%') AS compliance_rules`,
          [principal.tenantId]
        );
        const zoneCounts = await client.query(
          `SELECT zone_code, COUNT(DISTINCT actor_user_id)::int AS raw_count
             FROM atithi_product_v1.property_access_events
            WHERE tenant_id = $1 AND zone_code IS NOT NULL
            GROUP BY zone_code
            ORDER BY zone_code ASC
            LIMIT 25`,
          [principal.tenantId]
        );
        const row = (counts.rows[0] ?? {}) as Record<string, unknown>;
        return {
          role: 'ADMIN' as const,
          destinationCount: 15,
          zeroWorkerFeeLocked: true as const,
          rawPiiExposed: false as const,
          minK: K_ANONYMITY_MIN_K,
          commandEvents: Number(row.command_events ?? 0),
          reportExports: Number(row.report_exports ?? 0),
          disputeEvents: Number(row.dispute_events ?? 0),
          complianceRules: Number(row.compliance_rules ?? 0),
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
        };
      });

      sendOk(res, 200, { summary });
      return true;
    }

    // -------------------------------------------------------------------------
    // 2. Command (4 destinations): GET /command, POST /command/events
    // -------------------------------------------------------------------------
    if (resource === 'command' && seg1 === undefined) {
      if (method !== 'GET') {
        setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET is allowed');
        return true;
      }
      const keyset = parseKeysetParams(parsedUrl.searchParams, ACCESS_SORT_ALLOWLIST, 'createdAt');
      if (!keyset.ok) {
        sendErr(res, 400, keyset.code, keyset.error);
        return true;
      }
      const destinationFilter = parsedUrl.searchParams.get('destinationId')?.trim() || null;
      if (
        destinationFilter &&
        !ADMIN_COMMAND_DESTINATION_IDS.includes(destinationFilter as (typeof ADMIN_COMMAND_DESTINATION_IDS)[number])
      ) {
        sendErr(res, 400, 'INVALID_DESTINATION', 'Invalid admin command destinationId');
        return true;
      }

      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const rows = await runKeysetQuery(keyset.params.cursor !== null, () =>
        withTenantTx(pool, txOpts, async (client) => {
          const params: unknown[] = [principal.tenantId];
          let filterSql = `e.destination_id LIKE 'admin.command.%'`;
          if (destinationFilter) {
            params.push(destinationFilter);
            filterSql = `e.destination_id = $${params.length}`;
          }
          const ks = buildKeysetClause(keyset.params, 'e.id', params.length + 1);
          params.push(...ks.values, keyset.params.limit + 1);
          const q = await client.query(
            `SELECT e.*, e.created_at::text AS created_at_cursor
               FROM atithi_product_v1.property_access_events e
              WHERE e.tenant_id = $1
                AND ${filterSql}
                AND ${ks.predicateSql}
              ${ks.orderBySql}
              LIMIT $${params.length}`,
            params
          );
          return q.rows;
        })
      );

      const hasMore = rows.length > keyset.params.limit;
      const sliced = hasMore ? rows.slice(0, keyset.params.limit) : rows;
      const last = sliced[sliced.length - 1] as Record<string, unknown> | undefined;
      const nextCursor =
        hasMore && last
          ? encodeKeysetCursor(
              keyset.params.sortKey,
              keyset.params.sortKey === 'eventKind' ? String(last.event_kind) : String(last.created_at_cursor ?? toIso(last.created_at)),
              String(last.id)
            )
          : null;

      sendOk(res, 200, {
        items: sliced.map(mapAccessEventRow),
        nextCursor,
        limit: keyset.params.limit,
      });
      return true;
    }

    if (resource === 'command' && seg1 === 'events') {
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
      const parsed = commandEventCreateSchema.safeParse(bodyRes.value);
      if (!parsed.success) {
        sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid admin command event payload');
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

      const created = await withTenantTx(pool, txOpts, async (client) => {
        const ins = await client.query(
          `INSERT INTO atithi_product_v1.property_access_events
             (tenant_id, property_id, destination_id, event_kind, subject_ref, zone_code, actor_user_id, reason, metadata_digest)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           RETURNING *`,
          [
            principal.tenantId,
            parsed.data.propertyId ? parsed.data.propertyId.toLowerCase() : null,
            parsed.data.destinationId,
            parsed.data.eventKind,
            parsed.data.subjectRef,
            parsed.data.zoneCode ?? null,
            principal.userId,
            cleanReason.text,
            digest,
          ]
        );
        return ins.rows[0] as Record<string, unknown>;
      });

      sendOk(res, 201, { item: mapAccessEventRow(created) });
      return true;
    }

    // -------------------------------------------------------------------------
    // 3. Reporting (5 destinations): GET /reports, POST /reports/exports
    // -------------------------------------------------------------------------
    if (resource === 'reports' && seg1 === undefined) {
      if (method !== 'GET') {
        setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET is allowed');
        return true;
      }
      const keyset = parseKeysetParams(parsedUrl.searchParams, TERM_SORT_ALLOWLIST, 'createdAt');
      if (!keyset.ok) {
        sendErr(res, 400, keyset.code, keyset.error);
        return true;
      }
      const destinationFilter = parsedUrl.searchParams.get('destinationId')?.trim() || null;
      if (
        destinationFilter &&
        !ADMIN_REPORTING_DESTINATION_IDS.includes(destinationFilter as (typeof ADMIN_REPORTING_DESTINATION_IDS)[number])
      ) {
        sendErr(res, 400, 'INVALID_DESTINATION', 'Invalid admin reporting destinationId');
        return true;
      }

      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const rows = await runKeysetQuery(keyset.params.cursor !== null, () =>
        withTenantTx(pool, txOpts, async (client) => {
          const params: unknown[] = [principal.tenantId];
          let filterSql = `c.destination_id LIKE 'admin.reports.%'`;
          if (destinationFilter) {
            params.push(destinationFilter);
            filterSql = `c.destination_id = $${params.length}`;
          }
          const ks = buildKeysetClause(keyset.params, 'c.id', params.length + 1);
          params.push(...ks.values, keyset.params.limit + 1);
          const q = await client.query(
            `SELECT c.*, c.created_at::text AS created_at_cursor
               FROM atithi_product_v1.commercial_term_events c
              WHERE c.tenant_id = $1
                AND ${filterSql}
                AND ${ks.predicateSql}
              ${ks.orderBySql}
              LIMIT $${params.length}`,
            params
          );
          return q.rows;
        })
      );

      const hasMore = rows.length > keyset.params.limit;
      const sliced = hasMore ? rows.slice(0, keyset.params.limit) : rows;
      const last = sliced[sliced.length - 1] as Record<string, unknown> | undefined;
      const nextCursor =
        hasMore && last
          ? encodeKeysetCursor(
              keyset.params.sortKey,
              keyset.params.sortKey === 'termKind' ? String(last.term_kind) : String(last.created_at_cursor ?? toIso(last.created_at)),
              String(last.id)
            )
          : null;

      sendOk(res, 200, {
        items: sliced.map(mapCommercialTermRow),
        nextCursor,
        limit: keyset.params.limit,
      });
      return true;
    }

    if (resource === 'reports' && seg1 === 'exports') {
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
      const parsed = reportExportCreateSchema.safeParse(bodyRes.value);
      if (!parsed.success) {
        sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid report export payload');
        return true;
      }
      const cleanReason = validateSafeText(parsed.data.reason, 3, 300);
      if (!cleanReason.ok) {
        sendErr(res, 400, cleanReason.code, cleanReason.error);
        return true;
      }

      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const created = await withTenantTx(pool, txOpts, async (client) => {
        const ins = await client.query(
          `INSERT INTO atithi_product_v1.commercial_term_events
             (tenant_id, property_id, destination_id, term_kind, zero_worker_fee_locked, actor_user_id, term_ref, evidence_sha256, reason)
           VALUES ($1, $2, $3, $4, true, $5, $6, $7, $8)
           RETURNING *`,
          [
            principal.tenantId,
            parsed.data.propertyId ? parsed.data.propertyId.toLowerCase() : null,
            parsed.data.destinationId,
            parsed.data.termKind,
            principal.userId,
            parsed.data.termRef,
            parsed.data.evidenceSha256.toLowerCase(),
            cleanReason.text,
          ]
        );
        return ins.rows[0] as Record<string, unknown>;
      });

      sendOk(res, 201, { item: mapCommercialTermRow(created) });
      return true;
    }

    // -------------------------------------------------------------------------
    // 4. Dispute Desk (3 destinations):
    //    GET /disputes, POST /disputes/propose, POST /disputes/commit (Maker!=Checker + MFA<=300s)
    // -------------------------------------------------------------------------
    if (resource === 'disputes' && seg1 === undefined) {
      if (method !== 'GET') {
        setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET is allowed');
        return true;
      }
      const keyset = parseKeysetParams(parsedUrl.searchParams, TERM_SORT_ALLOWLIST, 'createdAt');
      if (!keyset.ok) {
        sendErr(res, 400, keyset.code, keyset.error);
        return true;
      }
      const destinationFilter = parsedUrl.searchParams.get('destinationId')?.trim() || null;
      if (
        destinationFilter &&
        !ADMIN_DISPUTE_DESTINATION_IDS.includes(destinationFilter as (typeof ADMIN_DISPUTE_DESTINATION_IDS)[number])
      ) {
        sendErr(res, 400, 'INVALID_DESTINATION', 'Invalid admin dispute destinationId');
        return true;
      }

      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const rows = await runKeysetQuery(keyset.params.cursor !== null, () =>
        withTenantTx(pool, txOpts, async (client) => {
          const params: unknown[] = [principal.tenantId];
          let filterSql = `c.destination_id LIKE 'admin.disputes.%'`;
          if (destinationFilter) {
            params.push(destinationFilter);
            filterSql = `c.destination_id = $${params.length}`;
          }
          const ks = buildKeysetClause(keyset.params, 'c.id', params.length + 1);
          params.push(...ks.values, keyset.params.limit + 1);
          const q = await client.query(
            `SELECT c.*, c.created_at::text AS created_at_cursor
               FROM atithi_product_v1.commercial_term_events c
              WHERE c.tenant_id = $1
                AND ${filterSql}
                AND ${ks.predicateSql}
              ${ks.orderBySql}
              LIMIT $${params.length}`,
            params
          );
          return q.rows;
        })
      );

      const hasMore = rows.length > keyset.params.limit;
      const sliced = hasMore ? rows.slice(0, keyset.params.limit) : rows;
      const last = sliced[sliced.length - 1] as Record<string, unknown> | undefined;
      const nextCursor =
        hasMore && last
          ? encodeKeysetCursor(
              keyset.params.sortKey,
              keyset.params.sortKey === 'termKind' ? String(last.term_kind) : String(last.created_at_cursor ?? toIso(last.created_at)),
              String(last.id)
            )
          : null;

      sendOk(res, 200, {
        items: sliced.map(mapCommercialTermRow),
        nextCursor,
        limit: keyset.params.limit,
      });
      return true;
    }

    if (resource === 'disputes' && seg1 === 'propose') {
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
      const parsed = disputeProposeSchema.safeParse(bodyRes.value);
      if (!parsed.success) {
        sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid dispute proposal payload');
        return true;
      }
      const cleanReason = validateSafeText(parsed.data.reason, 5, 300);
      if (!cleanReason.ok) {
        sendErr(res, 400, cleanReason.code, cleanReason.error);
        return true;
      }

      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const created = await withTenantTx(pool, txOpts, async (client) => {
        const ins = await client.query(
          `INSERT INTO atithi_product_v1.commercial_term_events
             (tenant_id, property_id, agency_id, booking_id, destination_id, term_kind, amount_paise, zero_worker_fee_locked, actor_user_id, term_ref, evidence_sha256, reason)
           VALUES ($1, $2, $3, $4, $5, $6, $7, true, $8, $9, $10, $11)
           RETURNING *`,
          [
            principal.tenantId,
            parsed.data.propertyId ? parsed.data.propertyId.toLowerCase() : null,
            parsed.data.agencyId ? parsed.data.agencyId.toLowerCase() : null,
            parsed.data.bookingId ? parsed.data.bookingId.toLowerCase() : null,
            parsed.data.destinationId,
            parsed.data.termKind,
            parsed.data.amountPaise ?? null,
            principal.userId,
            parsed.data.termRef,
            parsed.data.evidenceSha256.toLowerCase(),
            cleanReason.text,
          ]
        );
        return ins.rows[0] as Record<string, unknown>;
      });

      sendOk(res, 201, { item: mapCommercialTermRow(created) });
      return true;
    }

    if (resource === 'disputes' && seg1 === 'commit') {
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
      const parsed = disputeCommitSchema.safeParse(bodyRes.value);
      if (!parsed.success) {
        sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid dispute commit payload');
        return true;
      }
      const cleanReason = validateSafeText(parsed.data.reason, 5, 300);
      if (!cleanReason.ok) {
        sendErr(res, 400, cleanReason.code, cleanReason.error);
        return true;
      }

      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const proposalId = parsed.data.proposalEventId.toLowerCase();
      const out = await withTenantTx(pool, txOpts, async (client) => {
        const propRes = await client.query(
          `SELECT id, actor_user_id, term_kind, term_ref, property_id, agency_id, booking_id
             FROM atithi_product_v1.commercial_term_events
            WHERE tenant_id = $1 AND id = $2
            LIMIT 1`,
          [principal.tenantId, proposalId]
        );
        if (propRes.rows.length === 0) {
          return { kind: 'err' as const, status: 404, code: 'PROPOSAL_NOT_FOUND', error: 'Dispute proposal event not found' };
        }
        const prop = propRes.rows[0] as Record<string, unknown>;
        const propKind = String(prop.term_kind);
        if (propKind !== 'DISPUTE_ARBITRATION_PROPOSED' && propKind !== 'RECOVERY_LEDGER_PROPOSED') {
          return { kind: 'err' as const, status: 409, code: 'INVALID_PROPOSAL_KIND', error: 'Referenced event is not a pending dispute/recovery proposal' };
        }
        if (String(prop.term_ref) !== parsed.data.termRef) {
          return { kind: 'err' as const, status: 409, code: 'PROPOSAL_REF_MISMATCH', error: 'Proposal reference does not match commit reference' };
        }
        const proposerUserId = String(prop.actor_user_id).toLowerCase();
        if (proposerUserId === principal.userId) {
          return {
            kind: 'err' as const,
            status: 403,
            code: 'SELF_APPROVAL_FORBIDDEN',
            error: 'Maker-checker rule: proposer cannot commit their own arbitration or recovery ruling',
          };
        }

        const mfaRes = await verifyAndConsumeStepUp(
          req,
          ctx,
          principal,
          proposalId,
          pathname,
          bodyRes.value,
          client
        );
        if (!mfaRes.ok) {
          return { kind: 'err' as const, status: mfaRes.status, code: mfaRes.code, error: mfaRes.error };
        }

        const ins = await client.query(
          `INSERT INTO atithi_product_v1.commercial_term_events
             (tenant_id, property_id, agency_id, booking_id, destination_id, term_kind, amount_paise, zero_worker_fee_locked, proposer_user_id, proposal_event_id, actor_user_id, term_ref, evidence_sha256, reason, mfa_grant_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, true, $8, $9, $10, $11, $12, $13, $14)
           RETURNING *`,
          [
            principal.tenantId,
            prop.property_id ? String(prop.property_id).toLowerCase() : null,
            prop.agency_id ? String(prop.agency_id).toLowerCase() : null,
            prop.booking_id ? String(prop.booking_id).toLowerCase() : null,
            parsed.data.destinationId,
            parsed.data.termKind,
            parsed.data.amountPaise ?? null,
            proposerUserId,
            proposalId,
            principal.userId,
            parsed.data.termRef,
            parsed.data.evidenceSha256.toLowerCase(),
            cleanReason.text,
            mfaRes.mfaGrantId,
          ]
        );
        return { kind: 'ok' as const, row: ins.rows[0] as Record<string, unknown> };
      });

      if (out.kind === 'err') {
        sendErr(res, out.status, out.code, out.error);
        return true;
      }
      sendOk(res, 201, { item: mapCommercialTermRow(out.row) });
      return true;
    }

    // -------------------------------------------------------------------------
    // 5. Compliance Desk (3 destinations):
    //    GET /compliance, POST /compliance/propose, POST /compliance/commit (Maker!=Checker + MFA<=300s)
    // -------------------------------------------------------------------------
    if (resource === 'compliance' && seg1 === undefined) {
      if (method !== 'GET') {
        setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET is allowed');
        return true;
      }
      const keyset = parseKeysetParams(parsedUrl.searchParams, RULE_SORT_ALLOWLIST, 'createdAt');
      if (!keyset.ok) {
        sendErr(res, 400, keyset.code, keyset.error);
        return true;
      }
      const destinationFilter = parsedUrl.searchParams.get('destinationId')?.trim() || null;
      if (
        destinationFilter &&
        !ADMIN_COMPLIANCE_DESTINATION_IDS.includes(destinationFilter as (typeof ADMIN_COMPLIANCE_DESTINATION_IDS)[number])
      ) {
        sendErr(res, 400, 'INVALID_DESTINATION', 'Invalid admin compliance destinationId');
        return true;
      }

      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const rows = await runKeysetQuery(keyset.params.cursor !== null, () =>
        withTenantTx(pool, txOpts, async (client) => {
          const params: unknown[] = [principal.tenantId];
          let filterSql = `r.destination_id LIKE 'admin.compliance.%'`;
          if (destinationFilter) {
            params.push(destinationFilter);
            filterSql = `r.destination_id = $${params.length}`;
          }
          const ks = buildKeysetClause(keyset.params, 'r.id', params.length + 1);
          params.push(...ks.values, keyset.params.limit + 1);
          const q = await client.query(
            `SELECT r.*, r.created_at::text AS created_at_cursor
               FROM atithi_product_v1.venue_rule_versions r
              WHERE r.tenant_id = $1
                AND ${filterSql}
                AND ${ks.predicateSql}
              ${ks.orderBySql}
              LIMIT $${params.length}`,
            params
          );
          return q.rows;
        })
      );

      const hasMore = rows.length > keyset.params.limit;
      const sliced = hasMore ? rows.slice(0, keyset.params.limit) : rows;
      const last = sliced[sliced.length - 1] as Record<string, unknown> | undefined;
      const nextCursor =
        hasMore && last
          ? encodeKeysetCursor(
              keyset.params.sortKey,
              keyset.params.sortKey === 'versionNo' ? Number(last.version_no) : String(last.created_at_cursor ?? toIso(last.created_at)),
              String(last.id)
            )
          : null;

      sendOk(res, 200, {
        items: sliced.map(mapVenueRuleRow),
        nextCursor,
        limit: keyset.params.limit,
      });
      return true;
    }

    if (resource === 'compliance' && seg1 === 'propose') {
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
      const parsed = complianceProposeSchema.safeParse(bodyRes.value);
      if (!parsed.success) {
        sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid compliance rule proposal payload');
        return true;
      }
      const cleanSummary = validateSafeText(parsed.data.ruleSummary, 5, 300);
      if (!cleanSummary.ok) {
        sendErr(res, 400, cleanSummary.code, cleanSummary.error);
        return true;
      }

      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const created = await withTenantTx(pool, txOpts, async (client) => {
        const ins = await client.query(
          `INSERT INTO atithi_product_v1.venue_rule_versions
             (tenant_id, property_id, destination_id, rule_kind, version_no, actor_user_id, rule_key, rule_summary, payload_sha256)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           RETURNING *`,
          [
            principal.tenantId,
            parsed.data.propertyId ? parsed.data.propertyId.toLowerCase() : null,
            parsed.data.destinationId,
            parsed.data.ruleKind,
            parsed.data.versionNo,
            principal.userId,
            parsed.data.ruleKey,
            cleanSummary.text,
            parsed.data.payloadSha256.toLowerCase(),
          ]
        );
        return ins.rows[0] as Record<string, unknown>;
      });

      sendOk(res, 201, { item: mapVenueRuleRow(created) });
      return true;
    }

    if (resource === 'compliance' && seg1 === 'commit') {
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
      const parsed = complianceCommitSchema.safeParse(bodyRes.value);
      if (!parsed.success) {
        sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid compliance commit payload');
        return true;
      }
      const cleanSummary = validateSafeText(parsed.data.ruleSummary, 5, 300);
      if (!cleanSummary.ok) {
        sendErr(res, 400, cleanSummary.code, cleanSummary.error);
        return true;
      }

      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const proposalId = parsed.data.proposalEventId.toLowerCase();
      const out = await withTenantTx(pool, txOpts, async (client) => {
        const propRes = await client.query(
          `SELECT id, actor_user_id, rule_kind, destination_id, rule_key, property_id
             FROM atithi_product_v1.venue_rule_versions
            WHERE tenant_id = $1 AND id = $2
            LIMIT 1`,
          [principal.tenantId, proposalId]
        );
        if (propRes.rows.length === 0) {
          return { kind: 'err' as const, status: 404, code: 'PROPOSAL_NOT_FOUND', error: 'Compliance rule proposal not found' };
        }
        const prop = propRes.rows[0] as Record<string, unknown>;
        const propKind = String(prop.rule_kind);
        if (
          propKind !== 'RETENTION_POLICY_PROPOSAL' &&
          propKind !== 'VENDOR_DOC_PROPOSAL' &&
          propKind !== 'GRIEVANCE_SLA_PROPOSAL'
        ) {
          return { kind: 'err' as const, status: 409, code: 'INVALID_PROPOSAL_KIND', error: 'Referenced rule is not a pending compliance proposal' };
        }
        if (String(prop.destination_id) !== parsed.data.destinationId || String(prop.rule_key) !== parsed.data.ruleKey) {
          return { kind: 'err' as const, status: 409, code: 'PROPOSAL_MISMATCH', error: 'Commit destination or ruleKey does not match proposal' };
        }
        const proposerUserId = String(prop.actor_user_id).toLowerCase();
        if (proposerUserId === principal.userId) {
          return {
            kind: 'err' as const,
            status: 403,
            code: 'SELF_APPROVAL_FORBIDDEN',
            error: 'Maker-checker rule: proposer cannot commit their own compliance rule',
          };
        }

        const mfaRes = await verifyAndConsumeStepUp(
          req,
          ctx,
          principal,
          proposalId,
          pathname,
          bodyRes.value,
          client
        );
        if (!mfaRes.ok) {
          return { kind: 'err' as const, status: mfaRes.status, code: mfaRes.code, error: mfaRes.error };
        }

        const ins = await client.query(
          `INSERT INTO atithi_product_v1.venue_rule_versions
             (tenant_id, property_id, destination_id, rule_kind, version_no, proposer_user_id, proposal_event_id, actor_user_id, rule_key, rule_summary, payload_sha256, mfa_grant_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
           RETURNING *`,
          [
            principal.tenantId,
            prop.property_id ? String(prop.property_id).toLowerCase() : null,
            parsed.data.destinationId,
            parsed.data.ruleKind,
            parsed.data.versionNo,
            proposerUserId,
            proposalId,
            principal.userId,
            parsed.data.ruleKey,
            cleanSummary.text,
            parsed.data.payloadSha256.toLowerCase(),
            mfaRes.mfaGrantId,
          ]
        );
        return { kind: 'ok' as const, row: ins.rows[0] as Record<string, unknown> };
      });

      if (out.kind === 'err') {
        sendErr(res, out.status, out.code, out.error);
        return true;
      }
      sendOk(res, 201, { item: mapVenueRuleRow(out.row) });
      return true;
    }

    sendErr(res, 404, 'NOT_FOUND', 'Unknown admin final-ops route');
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
