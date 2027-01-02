/**
 * AtithiOps V15.03 — Wave V4-08F.1 (1/2): Unified Approval Queue & Maker!=Checker + MFA Step-Up API
 *
 * Mounted under `/api/v1/approvals/*`:
 *   - GET  /api/v1/approvals/queue
 *   - POST /api/v1/approvals/:kind/:id/decide
 *
 * Security & Concurrency Invariants:
 *   - Reuses 100% of existing source tables (`booking_corrections`, `tenant_feature_flags`,
 *     `agency_compliance_docs`/`agency_compliance_doc_reviews`, `dispute_cases`/`dispute_events`,
 *     `worker_swap_requests`, `shift_quotes`) + append-only `unified_approval_decisions`.
 *   - Cookie + Origin + CSRF OR verified Bearer authentication via `authenticateProductRequest`.
 *   - Strict role scoping (`WORKER` -> 403; `BUYER` -> own property corrections/swaps/quotes;
 *     `AGENCY` -> own swaps/quotes; `ADMIN` -> full tenant queue).
 *   - Mandatory Maker != Checker (`403 SELF_APPROVAL_FORBIDDEN`) enforced at app AND DB layers.
 *   - Mandatory `expectedRowVersion` CAS (`409 VERSION_CONFLICT`).
 *   - Mandatory 5-min single-use action-bound MFA step-up (`server/adminMfa.ts`) for `ADMIN`
 *     high-risk decisions (`TENANT_FEATURE_FLAG`, `AGENCY_COMPLIANCE_DOC`, `DISPUTE_RESOLUTION`).
 *   - Forced-RLS tenant-scoped transactions (`withTenantTx`) + 60s TTL restricted DB role guard
 *     (`!rolsuper && !rolbypassrls` -> `503 DB_ROLE_UNSAFE`).
 *   - Zero raw PII in audit reasons or queue responses; Rs. 0 worker fee preserved.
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
import { setMethodAllowHeader } from './v4MethodAllowHeader';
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

const APPROVALS_QUEUE_PATH = '/api/v1/approvals/queue';
const APPROVALS_PREFIX = '/api/v1/approvals/';
const MAX_BODY_BYTES = 16 * 1024;
export const UNIFIED_APPROVALS_DB_ROLE_CACHE_TTL_MS = 60_000;
export const UNIFIED_APPROVAL_STEP_UP_ACTION = 'UNIFIED_APPROVAL_DECIDE' as const;
export const UNIFIED_APPROVAL_STEP_UP_TTL_SEC = STEP_UP_TTL_SEC;

export const APPROVAL_KINDS = [
  'BOOKING_CORRECTION',
  'TENANT_FEATURE_FLAG',
  'AGENCY_COMPLIANCE_DOC',
  'DISPUTE_RESOLUTION',
  'WORKER_SWAP',
  'SHIFT_QUOTE',
] as const;
export type ApprovalKind = (typeof APPROVAL_KINDS)[number];

export const APPROVAL_DECISIONS = ['APPROVED', 'REJECTED'] as const;
export type ApprovalDecision = (typeof APPROVAL_DECISIONS)[number];

export const HIGH_RISK_ADMIN_APPROVAL_KINDS: ReadonlySet<ApprovalKind> = new Set<ApprovalKind>([
  'TENANT_FEATURE_FLAG',
  'AGENCY_COMPLIANCE_DOC',
  'DISPUTE_RESOLUTION',
]);

const CONTROL_CHARS_REGEX = /[\u0000-\u001F\u007F-\u009F]/;
const INVISIBLE_FORMAT_REGEX = /[\p{Cf}\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/gu;
const DECIMAL_ZERO_BASES = [
  0x0030, // ASCII 0-9
  0x0660, // Arabic-Indic
  0x06f0, // Extended Arabic-Indic
  0x07c0, // NKo
  0x0966, // Devanagari ०-९
  0x09e6, // Bengali
  0x0a66, // Gurmukhi
  0x0ae6, // Gujarati
  0x0b66, // Oriya
  0x0be6, // Tamil
  0x0c66, // Telugu ౦-౯ (U+0C66..U+0C6F)
  0x0ce6, // Kannada
  0x0d66, // Malayalam
  0x0de6, // Sinhala Lith
  0x0e50, // Thai
  0x0ed0, // Lao
  0x0f20, // Tibetan
  0x1040, // Myanmar
  0x17e0, // Khmer
  0x1810, // Mongolian
  0xff10, // Fullwidth
] as const;
const EXACT_GPS_PAIR_REGEX = /-?\d{1,3}\.\d{3,}\s*,\s*-?\d{1,3}\.\d{3,}/;
const MAX_REASON_LENGTH = 240;

const QUEUE_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'u.sort_at', pgType: 'timestamptz', defaultDir: 'desc' },
};

// Wave B11: read-only, ADMIN-only ledger of finalized unified decisions (unified_approval_decisions, migration 030).
// Exposes ids, kind, decision, reason and timestamps only. The step-up grant is reported as a boolean, never as its hash.
const APPROVALS_HISTORY_PATH = '/api/v1/approvals/history';
const HISTORY_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'uad.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
};

const decideApprovalSchema = z.strictObject({
  decision: z.enum(APPROVAL_DECISIONS),
  expectedRowVersion: z.number().check(z.int(), z.minimum(1)),
  reason: z.string().check(z.minLength(5), z.maxLength(MAX_REASON_LENGTH)),
});

export interface UnifiedApprovalsApiContext {
  pool: QueryablePool | null;
  productApiCtx: ProductApiContext;
  txRole?: 'app_runtime';
}

interface ApprovalPrincipal {
  userId: string;
  tenantId: string;
  role: ProductRole;
  sessionDigest: string;
}

export interface UnifiedApprovalQueueItem {
  id: string;
  targetId: string;
  tenantId: string;
  kind: ApprovalKind;
  status: string;
  makerUserId: string;
  rowVersion: number;
  summary: string;
  reason: string;
  bookingId: string | null;
  propertyId: string | null;
  requiresMfaStepUp: boolean;
  canDecide: boolean;
  createdAt: string;
  expiresAt: string | null;
}

export interface UnifiedApprovalDecisionRecord {
  id: string;
  tenantId: string;
  kind: ApprovalKind;
  targetId: string;
  targetVersion: number;
  makerUserId: string;
  checkerUserId: string;
  decision: ApprovalDecision;
  reason: string;
  mfaGrantId: string | null;
  createdAt: string;
}

const verifiedRoleCache = new WeakMap<
  QueryablePool,
  { isSafe: boolean; checkedAtMs: number }
>();

export function clearUnifiedApprovalsRestrictedDbRoleCacheForPool(pool: QueryablePool): void {
  verifiedRoleCache.delete(pool);
}

export function isValidApprovalKind(value: string): value is ApprovalKind {
  return (APPROVAL_KINDS as readonly string[]).includes(value);
}

export function isHighRiskApprovalKindForRole(kind: ApprovalKind, role: ProductRole): boolean {
  return role === 'ADMIN' && HIGH_RISK_ADMIN_APPROVAL_KINDS.has(kind);
}

export function canRoleDecideApprovalKind(kind: ApprovalKind, role: ProductRole): boolean {
  if (role === 'WORKER') return false;
  if (role === 'ADMIN') return true;
  if (role === 'BUYER') {
    return kind === 'BOOKING_CORRECTION' || kind === 'WORKER_SWAP' || kind === 'SHIFT_QUOTE';
  }
  if (role === 'AGENCY') {
    return kind === 'WORKER_SWAP';
  }
  return false;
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

function sendErr(
  res: ServerResponse,
  status: number,
  code: string,
  error: string,
  extra?: Record<string, unknown>
): void {
  sendJson(res, status, { ok: false, code, error, ...(extra ?? {}) });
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
      return { ok: false, status: 413, code: 'PAYLOAD_TOO_LARGE', error: 'Request body exceeds maximum size' };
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

function safeDecodePathSegment(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

function toIsoStringOrNull(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  if (val instanceof Date) return Number.isNaN(val.getTime()) ? null : val.toISOString();
  const str = String(val).trim();
  if (!str) return null;
  const ms = Date.parse(str);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : str;
}

function normalizeReasonForGpsAndControlScan(raw: string): string {
  const nfkc = raw.normalize('NFKC').replace(INVISIBLE_FORMAT_REGEX, '');
  let out = '';
  for (const ch of nfkc) {
    const cp = ch.codePointAt(0);
    if (cp === undefined) continue;
    let mapped = ch;
    for (const base of DECIMAL_ZERO_BASES) {
      if (cp >= base && cp <= base + 9) {
        mapped = String(cp - base);
        break;
      }
    }
    out += mapped;
  }
  return out.replace(/[\u2010-\u2015\u2212]/g, '-');
}

function validateSafeReason(
  raw: unknown
): { ok: true; reason: string } | { ok: false; code: string; error: string } {
  if (typeof raw === 'string' && CONTROL_CHARS_REGEX.test(raw)) {
    return {
      ok: false,
      code: 'INVALID_REASON',
      error: `Reason must be 5-${MAX_REASON_LENGTH} safe characters without control chars or GPS coordinates`,
    };
  }
  let safeReason: string;
  try {
    safeReason = assertSafeAuditReason(raw);
  } catch (err) {
    if (err instanceof ProductApiError) {
      return { ok: false, code: err.code, error: err.message };
    }
    return { ok: false, code: 'INVALID_REASON', error: 'Reason must be safe text without raw PII' };
  }
  const gpsScanTarget = normalizeReasonForGpsAndControlScan(safeReason);
  if (
    safeReason.length < 5 ||
    safeReason.length > MAX_REASON_LENGTH ||
    CONTROL_CHARS_REGEX.test(safeReason) ||
    CONTROL_CHARS_REGEX.test(gpsScanTarget) ||
    EXACT_GPS_PAIR_REGEX.test(gpsScanTarget)
  ) {
    return {
      ok: false,
      code: 'INVALID_REASON',
      error: `Reason must be 5-${MAX_REASON_LENGTH} safe characters without control chars or GPS coordinates`,
    };
  }
  return { ok: true, reason: safeReason };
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
  ctx: UnifiedApprovalsApiContext
): Promise<ApprovalPrincipal | null> {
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
  if (cached && cached.isSafe && nowMs - cached.checkedAtMs < UNIFIED_APPROVALS_DB_ROLE_CACHE_TTL_MS) {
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
          console.warn(`[unified-approvals] ensureRestrictedDbRole rollback failed code=${safeCode}`);
        }
        return 'unavailable';
      } finally {
        client.release(releaseErr);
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
  ctx: UnifiedApprovalsApiContext
): Promise<QueryablePool | null> {
  if (!ctx.pool) {
    sendErr(res, 503, 'DB_UNAVAILABLE', 'Database persistence unavailable');
    return null;
  }
  const roleState = await ensureRestrictedDbRole(ctx.pool, ctx.txRole);
  if (roleState === 'unsafe') {
    sendErr(res, 503, 'DB_ROLE_UNSAFE', 'Database role must be non-superuser without BYPASSRLS');
    return null;
  }
  if (roleState === 'unavailable') {
    sendErr(res, 503, 'DB_UNAVAILABLE', 'Database persistence unavailable');
    return null;
  }
  return ctx.pool;
}

function mapPgError(err: unknown): { status: number; code: string; error: string } {
  if (typeof err === 'object' && err && 'code' in err && err.code === '23514' &&
      'constraint' in err && err.constraint === 'wave_c_booking_quota') {
    return { status: 409, code: 'QUOTA_EXCEEDED', error: 'Tenant booking quota exceeded' };
  }
  const pgCode =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code ?? '')
      : '';
  const constraint =
    typeof err === 'object' && err !== null && 'constraint' in err
      ? String((err as { constraint?: unknown }).constraint ?? '')
      : '';

  if (pgCode === '23P01') {
    return {
      status: 409,
      code: 'SCHEDULE_OVERLAP',
      error: 'Approval conflicts with an overlapping worker schedule assignment',
    };
  }
  if (pgCode === '23505') {
    return {
      status: 409,
      code: 'CONFLICT_DUPLICATE',
      error: 'Resource conflict detected; refresh and retry',
    };
  }
  if (pgCode === '23503') {
    return { status: 404, code: 'NOT_FOUND', error: 'Referenced resource not found in tenant' };
  }
  if (pgCode === '23514') {
    if (
      constraint === 'chk_unified_approval_decisions_no_self' ||
      constraint === 'chk_booking_corrections_maker_checker' ||
      constraint === 'chk_worker_swap_requests_maker_checker'
    ) {
      return {
        status: 403,
        code: 'SELF_APPROVAL_FORBIDDEN',
        error: 'Maker-checker rule: requester cannot decide their own submission',
      };
    }
    return { status: 400, code: 'VALIDATION_FAILED', error: 'Input violates schema constraints' };
  }
  if (pgCode === '22P02' || pgCode === '22007') {
    return { status: 400, code: 'VALIDATION_FAILED', error: 'Malformed identifier or timestamp' };
  }
  if (pgCode === '42501') {
    return { status: 403, code: 'FORBIDDEN', error: 'Insufficient database privileges' };
  }
  if (pgCode === 'P0001') {
    return { status: 409, code: 'IMMUTABLE_RECORD', error: 'Audit ledger is strictly append-only' };
  }
  if (
    pgCode.startsWith('08') ||
    pgCode === '57P01' ||
    pgCode === '57P02' ||
    pgCode === '57P03' ||
    pgCode === '53300'
  ) {
    return { status: 503, code: 'DB_UNAVAILABLE', error: 'Database persistence unavailable' };
  }
  return { status: 500, code: 'INTERNAL_ERROR', error: 'Unexpected unified approval error' };
}

function mapQueueRow(
  row: Record<string, unknown>,
  principal: ApprovalPrincipal
): UnifiedApprovalQueueItem {
  const kind = String(row.kind) as ApprovalKind;
  const makerUserId = String(row.maker_user_id).toLowerCase();
  const canDecideByRole = canRoleDecideApprovalKind(kind, principal.role);
  return {
    id: String(row.id).toLowerCase(),
    targetId: String(row.id).toLowerCase(),
    tenantId: String(row.tenant_id).toLowerCase(),
    kind,
    status: String(row.status),
    makerUserId,
    rowVersion: Number(row.row_version),
    summary: String(row.summary),
    reason: String(row.reason),
    bookingId: row.booking_id ? String(row.booking_id).toLowerCase() : null,
    propertyId: row.property_id ? String(row.property_id).toLowerCase() : null,
    requiresMfaStepUp: isHighRiskApprovalKindForRole(kind, principal.role),
    canDecide: canDecideByRole && makerUserId !== principal.userId,
    createdAt: toIsoStringOrNull(row.sort_at_text ?? row.sort_at) ?? '',
    expiresAt: toIsoStringOrNull(row.expires_at_text ?? row.expires_at),
  };
}

function mapDecisionRow(row: Record<string, unknown>): UnifiedApprovalDecisionRecord {
  return {
    id: String(row.id).toLowerCase(),
    tenantId: String(row.tenant_id).toLowerCase(),
    kind: String(row.kind) as ApprovalKind,
    targetId: String(row.target_id).toLowerCase(),
    targetVersion: Number(row.target_version),
    makerUserId: String(row.maker_user_id).toLowerCase(),
    checkerUserId: String(row.checker_user_id).toLowerCase(),
    decision: String(row.decision) as ApprovalDecision,
    reason: String(row.reason),
    mfaGrantId: row.mfa_grant_id ? String(row.mfa_grant_id) : null,
    createdAt: toIsoStringOrNull(row.created_at_text ?? row.created_at) ?? '',
  };
}

type QueryClientLike = {
  query: (
    text: string,
    values?: unknown[]
  ) => Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }>;
};

class UnifiedApprovalRollbackSignal<T> extends Error {
  readonly outcome: T;
  constructor(outcome: T, label: string) {
    super(`UNIFIED_APPROVAL_ROLLBACK:${label}`);
    this.name = 'UnifiedApprovalRollbackSignal';
    this.outcome = outcome;
  }
}

async function verifyAndConsumeMfaStepUpIfRequired(
  req: IncomingMessage,
  ctx: UnifiedApprovalsApiContext,
  principal: ApprovalPrincipal,
  kind: ApprovalKind,
  targetId: string,
  pathname: string,
  body: Record<string, unknown>,
  txClient: QueryClientLike,
  nowMs: number
): Promise<
  | { ok: true; mfaGrantId: string | null }
  | { ok: false; status: number; code: string; error: string }
> {
  if (!isHighRiskApprovalKindForRole(kind, principal.role)) {
    return { ok: true, mfaGrantId: null };
  }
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
      error: '5-minute single-use action-bound MFA step-up grant is required for this high-risk admin decision.',
    };
  }

  try {
    const mfaService = getOrInitAdminMfaService(ctx.productApiCtx);
    const intentDigest = buildStepUpIntentDigest({
      tenantId: principal.tenantId,
      userId: principal.userId,
      action: UNIFIED_APPROVAL_STEP_UP_ACTION,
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
      nowMs,
      txClient,
    });
    return { ok: true, mfaGrantId: hashOpaqueToken(stepUpToken) };
  } catch (err) {
    if (err instanceof AdminMfaError) {
      return {
        ok: false,
        status: err.status,
        code: err.code,
        error: err.message,
      };
    }
    return {
      ok: false,
      status: 403,
      code: 'STEP_UP_INVALID',
      error: 'Step-up grant verification failed.',
    };
  }
}

async function appendUnifiedDecision(
  client: QueryClientLike,
  input: {
    tenantId: string;
    kind: ApprovalKind;
    targetId: string;
    targetVersion: number;
    makerUserId: string;
    checkerUserId: string;
    decision: ApprovalDecision;
    reason: string;
    mfaGrantId: string | null;
  }
): Promise<UnifiedApprovalDecisionRecord> {
  const res = await client.query(
    `INSERT INTO atithi_product_v1.unified_approval_decisions
       (tenant_id, id, kind, target_id, target_version, maker_user_id, checker_user_id, decision, reason, mfa_grant_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     RETURNING id, tenant_id, kind, target_id, target_version, maker_user_id, checker_user_id,
               decision, reason, mfa_grant_id, created_at::text AS created_at_text`,
    [
      input.tenantId,
      crypto.randomUUID(),
      input.kind,
      input.targetId.toLowerCase(),
      input.targetVersion,
      input.makerUserId.toLowerCase(),
      input.checkerUserId.toLowerCase(),
      input.decision,
      input.reason,
      input.mfaGrantId,
    ]
  );
  return mapDecisionRow(res.rows[0]);
}

async function loadBuyerPropertyIfNeeded(
  client: QueryClientLike,
  principal: ApprovalPrincipal
): Promise<{ active: boolean; propertyId: string | null }> {
  if (principal.role !== 'BUYER') {
    return { active: true, propertyId: null };
  }
  const uRes = await client.query(
    `SELECT property_id, active
       FROM atithi_product_v1.users
      WHERE tenant_id = $1 AND id = $2
      LIMIT 1`,
    [principal.tenantId, principal.userId]
  );
  const row = uRes.rows[0] as { property_id?: unknown; active?: unknown } | undefined;
  if (!row || row.active !== true) {
    return { active: false, propertyId: null };
  }
  return {
    active: true,
    propertyId: row.property_id ? String(row.property_id).toLowerCase() : null,
  };
}

export async function handleUnifiedApprovalsRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: UnifiedApprovalsApiContext
): Promise<boolean> {
  const rawUrl = req.url ?? '/';
  const parsedUrl = new URL(rawUrl, 'http://127.0.0.1');
  const pathname = parsedUrl.pathname;

  if (pathname !== APPROVALS_QUEUE_PATH && !pathname.startsWith(APPROVALS_PREFIX)) {
    return false;
  }

  const method = (req.method ?? 'GET').toUpperCase();
  const nowMs = ctx.productApiCtx.nowMs();
  const nowIso = new Date(nowMs).toISOString();

  try {
    const principal = await resolvePrincipal(req, res, ctx);
    if (!principal) return true;

    if (principal.role === 'WORKER') {
      sendErr(res, 403, 'FORBIDDEN', 'Worker accounts are not permitted to access approvals');
      return true;
    }

    const txOpts = {
      tenantId: principal.tenantId,
      ...(ctx.txRole ? { role: ctx.txRole } : {}),
    };

    // ── 0. GET /api/v1/approvals/history (ADMIN only, read-only ledger) ──────────
    if (pathname === APPROVALS_HISTORY_PATH) {
      if (method !== 'GET') {
        setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET is allowed for approvals history');
        return true;
      }
      if (principal.role !== 'ADMIN') {
        sendErr(res, 403, 'FORBIDDEN', 'Only ADMIN may read the approval decision ledger');
        return true;
      }
      const rawKind = parsedUrl.searchParams.get('kind')?.trim().toUpperCase() || null;
      if (rawKind && !isValidApprovalKind(rawKind)) {
        sendErr(res, 400, 'INVALID_APPROVAL_KIND', 'Unsupported approval kind filter');
        return true;
      }
      const hk = parseKeysetParams(parsedUrl.searchParams, HISTORY_SORT_ALLOWLIST, 'createdAt');
      if (!hk.ok) {
        sendErr(res, 400, hk.code, hk.error);
        return true;
      }
      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const outcome = await withTenantTx(pool, txOpts, async (c) => {
        const params: unknown[] = [principal.tenantId];
        let kindSql = 'TRUE';
        if (rawKind) {
          params.push(rawKind);
          // The value is bound; only the numeric placeholder index is assembled here.
          kindSql = 'uad.kind = $' + params.length + '::text';
        }
        const ks = buildKeysetClause(hk.params, 'uad.id', params.length + 1);
        params.push(...ks.values, hk.params.limit + 1);
        const limitParamIdx = params.length;
        // Keyset fragments come only from HISTORY_SORT_ALLOWLIST and numeric bind indices. Keep them as
        // explicit fragments rather than request-derived SQL template interpolation.
        const historyQuery = [
          `SELECT uad.id, uad.kind, uad.target_id, uad.target_version, uad.maker_user_id,
                  uad.checker_user_id, uad.decision, uad.reason,
                  (uad.mfa_grant_id IS NOT NULL) AS step_up_recorded,
                  uad.created_at::text AS created_at_text
             FROM atithi_product_v1.unified_approval_decisions uad
            WHERE uad.tenant_id = $1::uuid`,
          'AND ' + kindSql,
          'AND ' + ks.predicateSql,
          ks.orderBySql,
          'LIMIT $' + limitParamIdx,
        ].join('\n');
        const q = await c.query(historyQuery, params);
        const hasMore = q.rows.length > hk.params.limit;
        const page = hasMore ? q.rows.slice(0, hk.params.limit) : q.rows;
        const last = page[page.length - 1] as Record<string, unknown> | undefined;
        const nextCursor =
          hasMore && last ? encodeKeysetCursor('createdAt', String(last.created_at_text ?? ''), String(last.id)) : null;
        return {
          items: page.map((r) => ({
            id: String(r.id).toLowerCase(),
            kind: String(r.kind),
            targetId: String(r.target_id).toLowerCase(),
            targetVersion: Number(r.target_version),
            makerUserId: String(r.maker_user_id).toLowerCase(),
            checkerUserId: String(r.checker_user_id).toLowerCase(),
            decision: String(r.decision),
            reason: String(r.reason),
            stepUpRecorded: r.step_up_recorded === true,
            createdAt: String(r.created_at_text),
          })),
          nextCursor,
        };
      });
      sendOk(res, 200, { items: outcome.items, nextCursor: outcome.nextCursor });
      return true;
    }

    // ── 1. GET /api/v1/approvals/queue ─────────────────────────────────────────
    if (pathname === APPROVALS_QUEUE_PATH) {
      if (method !== 'GET') {
        setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET is allowed for approvals queue');
        return true;
      }

      const rawKind = parsedUrl.searchParams.get('kind')?.trim().toUpperCase() || null;
      if (rawKind && !isValidApprovalKind(rawKind)) {
        sendErr(res, 400, 'INVALID_APPROVAL_KIND', 'Unsupported approval kind filter');
        return true;
      }

      const kp = parseKeysetParams(parsedUrl.searchParams, QUEUE_SORT_ALLOWLIST, 'createdAt');
      if (!kp.ok) {
        sendErr(res, 400, kp.code, kp.error);
        return true;
      }

      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      const outcome = await withTenantTx(pool, txOpts, async (c) => {
        const buyerInfo = await loadBuyerPropertyIfNeeded(c, principal);
        if (!buyerInfo.active) {
          return { kind: 'FORBIDDEN' as const };
        }

        const params: unknown[] = [
          principal.tenantId,
          principal.role,
          principal.userId,
          buyerInfo.propertyId,
          rawKind,
        ];
        const ks = buildKeysetClause(kp.params, 'u.id', params.length + 1);
        params.push(...ks.values, kp.params.limit + 1);
        const limitIdx = params.length;

        const q = await c.query(
          `WITH unified AS (
             SELECT bc.id,
                    bc.tenant_id,
                    'BOOKING_CORRECTION'::text AS kind,
                    bc.status,
                    bc.requested_by_user_id AS maker_user_id,
                    bc.row_version,
                    'Booking correction (' || bc.field_name || '): ' || bc.proposed_value AS summary,
                    bc.reason,
                    bc.booking_id,
                    b.property_id,
                    bc.created_at AS sort_at,
                    NULL::timestamptz AS expires_at
               FROM atithi_product_v1.booking_corrections bc
               JOIN atithi_product_v1.bookings b
                 ON b.tenant_id = bc.tenant_id AND b.id = bc.booking_id
              WHERE bc.tenant_id = $1::uuid
                AND bc.status = 'SUBMITTED'
                AND $2::text IN ('ADMIN', 'BUYER')
                AND (
                  $2::text = 'ADMIN'
                  OR b.buyer_user_id = $3::uuid
                  OR ($4::uuid IS NOT NULL AND b.property_id = $4::uuid)
                )

             UNION ALL

             SELECT tf.id,
                    tf.tenant_id,
                    'TENANT_FEATURE_FLAG'::text AS kind,
                    tf.change_status AS status,
                    tf.requested_by AS maker_user_id,
                    tf.row_version,
                    'Feature flag ' || tf.flag_key || ' -> ' || CASE WHEN tf.pending_enabled THEN 'ENABLED' ELSE 'DISABLED' END AS summary,
                    tf.reason,
                    NULL::uuid AS booking_id,
                    NULL::uuid AS property_id,
                    tf.updated_at AS sort_at,
                    NULL::timestamptz AS expires_at
               FROM atithi_product_v1.tenant_feature_flags tf
              WHERE tf.tenant_id = $1::uuid
                AND tf.change_status = 'PENDING_APPROVAL'
                AND tf.pending_enabled IS NOT NULL
                AND tf.requested_by IS NOT NULL
                AND $2::text = 'ADMIN'

             UNION ALL

             SELECT d.id,
                    d.tenant_id,
                    'AGENCY_COMPLIANCE_DOC'::text AS kind,
                    d.status,
                    COALESCE(d.submitted_by_user_id, d.agency_user_id) AS maker_user_id,
                    1 AS row_version,
                    'Compliance ' || d.doc_type || ' (' || d.ref_masked || ')' AS summary,
                    'Pending compliance document verification'::text AS reason,
                    NULL::uuid AS booking_id,
                    NULL::uuid AS property_id,
                    d.created_at AS sort_at,
                    d.expiry_date::timestamptz AS expires_at
               FROM atithi_product_v1.agency_compliance_docs d
              WHERE d.tenant_id = $1::uuid
                AND d.status = 'PENDING'
                AND $2::text = 'ADMIN'
                AND NOT EXISTS (
                  SELECT 1
                    FROM atithi_product_v1.agency_compliance_doc_reviews rev
                   WHERE rev.tenant_id = d.tenant_id
                     AND rev.doc_id = d.id
                )

             UNION ALL

             SELECT dc.id,
                    dc.tenant_id,
                    'DISPUTE_RESOLUTION'::text AS kind,
                    dc.status,
                    dc.opened_by_user_id AS maker_user_id,
                    dc.row_version,
                    'Dispute (' || dc.dispute_kind || '): ' || dc.claimed_paise::text || ' paise' AS summary,
                    dc.summary AS reason,
                    dc.booking_id,
                    b.property_id,
                    dc.created_at AS sort_at,
                    dc.sla_due_at AS expires_at
               FROM atithi_product_v1.dispute_cases dc
               LEFT JOIN atithi_product_v1.bookings b
                 ON b.tenant_id = dc.tenant_id AND b.id = dc.booking_id
              WHERE dc.tenant_id = $1::uuid
                AND dc.status IN ('OPEN', 'UNDER_REVIEW', 'ARBITRATION')
                AND $2::text = 'ADMIN'

             UNION ALL

             SELECT wsr.id,
                    wsr.tenant_id,
                    'WORKER_SWAP'::text AS kind,
                    wsr.status,
                    wsr.requested_by_user_id AS maker_user_id,
                    wsr.row_version,
                    'Worker swap on ' || b.title || ' (' || wsr.status || ')' AS summary,
                    wsr.reason,
                    wsr.booking_id,
                    b.property_id,
                    wsr.created_at AS sort_at,
                    wsr.expires_at
               FROM atithi_product_v1.worker_swap_requests wsr
               JOIN atithi_product_v1.bookings b
                 ON b.tenant_id = wsr.tenant_id AND b.id = wsr.booking_id
              WHERE wsr.tenant_id = $1::uuid
                AND wsr.status IN ('REQUESTED', 'OFFERED', 'CONSENTED')
                AND $2::text IN ('ADMIN', 'BUYER', 'AGENCY')
                AND (
                  $2::text = 'ADMIN'
                  OR (
                    $2::text = 'BUYER'
                    AND (
                      b.buyer_user_id = $3::uuid
                      OR ($4::uuid IS NOT NULL AND b.property_id = $4::uuid)
                    )
                  )
                  OR (
                    $2::text = 'AGENCY'
                    AND (
                      wsr.requested_by_user_id = $3::uuid
                      OR EXISTS (
                        SELECT 1
                          FROM atithi_product_v1.assignments oa
                          JOIN atithi_product_v1.workers ow
                            ON ow.tenant_id = oa.tenant_id AND ow.id = oa.worker_id
                         WHERE oa.tenant_id = wsr.tenant_id
                           AND oa.id = wsr.original_assignment_id
                           AND ow.agency_id = $3::uuid
                      )
                      OR EXISTS (
                        SELECT 1
                          FROM atithi_product_v1.workers rw
                         WHERE rw.tenant_id = wsr.tenant_id
                           AND rw.id = wsr.replacement_worker_id
                           AND rw.agency_id = $3::uuid
                      )
                    )
                  )
                )

             UNION ALL

             SELECT sq.id,
                    sq.tenant_id,
                    'SHIFT_QUOTE'::text AS kind,
                    sq.status,
                    sq.agency_user_id AS maker_user_id,
                    sq.row_version,
                    'Shift quote (' || sq.headcount::text || ' crew @ ' || sq.quoted_rate_paise::text || ' paise)' AS summary,
                    COALESCE(NULLIF(btrim(sq.notes), ''), 'Agency quote awaiting decision') AS reason,
                    sq.booking_id,
                    b.property_id,
                    sq.created_at AS sort_at,
                    sq.valid_until AS expires_at
               FROM atithi_product_v1.shift_quotes sq
               JOIN atithi_product_v1.bookings b
                 ON b.tenant_id = sq.tenant_id AND b.id = sq.booking_id
              WHERE sq.tenant_id = $1::uuid
                AND sq.status IN ('DRAFT', 'SENT')
                AND $2::text IN ('ADMIN', 'BUYER', 'AGENCY')
                AND (
                  $2::text = 'ADMIN'
                  OR (
                    $2::text = 'BUYER'
                    AND (
                      b.buyer_user_id = $3::uuid
                      OR ($4::uuid IS NOT NULL AND b.property_id = $4::uuid)
                    )
                  )
                  OR (
                    $2::text = 'AGENCY'
                    AND sq.agency_user_id = $3::uuid
                  )
                )
           )
           SELECT u.id, u.tenant_id, u.kind, u.status, u.maker_user_id, u.row_version,
                  u.summary, u.reason, u.booking_id, u.property_id,
                  u.sort_at::text AS sort_at_text,
                  u.expires_at::text AS expires_at_text
             FROM unified u
            WHERE ($5::text IS NULL OR u.kind = $5::text)
              AND ${ks.predicateSql}
            ${ks.orderBySql}
            LIMIT $${limitIdx}`,
          params
        );

        const rows = q.rows;
        const hasMore = rows.length > kp.params.limit;
        const slice = hasMore ? rows.slice(0, kp.params.limit) : rows;
        const last = slice[slice.length - 1];
        const nextCursor =
          hasMore && last
            ? encodeKeysetCursor(kp.params.sortKey, String(last.sort_at_text), String(last.id))
            : null;
        return {
          kind: 'OK' as const,
          items: slice.map((r) => mapQueueRow(r, principal)),
          nextCursor,
        };
      });

      if (outcome.kind === 'FORBIDDEN') {
        sendErr(res, 403, 'FORBIDDEN', 'Account is inactive or not authorized to view approvals');
        return true;
      }

      sendOk(res, 200, {
        items: outcome.items,
        nextCursor: outcome.nextCursor,
        asOf: nowIso,
      });
      return true;
    }

    // ── 2. POST /api/v1/approvals/:kind/:id/decide ─────────────────────────────
    const decideMatch = /^\/api\/v1\/approvals\/([^/]+)\/([^/]+)\/decide$/.exec(pathname);
    if (decideMatch) {
      if (method !== 'POST') {
        setMethodAllowHeader(res, ['POST']); // RFC 9110 15.5.6
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only POST is allowed for approval decisions');
        return true;
      }

      const decodedKind = safeDecodePathSegment(decideMatch[1])?.trim().toUpperCase() ?? '';
      if (!isValidApprovalKind(decodedKind)) {
        sendErr(res, 400, 'INVALID_APPROVAL_KIND', 'Unsupported approval kind');
        return true;
      }
      const kind: ApprovalKind = decodedKind;

      const decodedId = safeDecodePathSegment(decideMatch[2])?.trim() ?? '';
      if (!STRICT_UUID_REGEX.test(decodedId)) {
        sendErr(res, 400, 'INVALID_ID', 'Approval target ID must be a valid UUID');
        return true;
      }
      const targetId = decodedId.toLowerCase();

      if (!canRoleDecideApprovalKind(kind, principal.role)) {
        sendErr(
          res,
          403,
          'FORBIDDEN',
          `Role ${principal.role} is not permitted to decide ${kind} approvals`
        );
        return true;
      }

      const bodyRes = await readJsonBody(req);
      if (!bodyRes.ok) {
        sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
        return true;
      }

      const parsed = decideApprovalSchema.safeParse(bodyRes.value);
      if (!parsed.success) {
        sendErr(
          res,
          400,
          'VALIDATION_FAILED',
          'decision (APPROVED|REJECTED), positive integer expectedRowVersion, and reason (5-240 chars) are required'
        );
        return true;
      }

      const reasonCheck = validateSafeReason(parsed.data.reason);
      if (!reasonCheck.ok) {
        sendErr(res, 400, reasonCheck.code, reasonCheck.error);
        return true;
      }
      const cleanReason = reasonCheck.reason;
      const decision: ApprovalDecision = parsed.data.decision;
      const expectedRowVersion = parsed.data.expectedRowVersion;

      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      type DecideOutcome =
        | { kind: 'OK'; audit: UnifiedApprovalDecisionRecord; target: Record<string, unknown> }
        | { kind: 'NOT_FOUND' }
        | { kind: 'FORBIDDEN'; detail?: string }
        | { kind: 'SELF_APPROVAL' }
        | { kind: 'ALREADY_DECIDED' }
        | { kind: 'VERSION_CONFLICT'; currentVersion?: number }
        | { kind: 'BOOKING_TERMINAL' }
        | { kind: 'BOOKING_VERSION_CONFLICT' }
        | { kind: 'WORKER_CONSENT_REQUIRED' }
        | { kind: 'CONSENT_EXPIRED' }
        | { kind: 'WORKER_NOT_ELIGIBLE' }
        | { kind: 'QUOTE_EXPIRED' }
        | { kind: 'MFA_ERR'; status: number; code: string; error: string };

      const abortTx = (failure: Exclude<DecideOutcome, { kind: 'OK' }>): never => {
        throw new UnifiedApprovalRollbackSignal(failure, failure.kind);
      };

      let outcome: DecideOutcome;
      try {
        outcome = await withTenantTx(pool, txOpts, async (c) => {
          const txNowMs = ctx.productApiCtx.nowMs();
          const txNowIso = new Date(txNowMs).toISOString();

          const buyerInfo = await loadBuyerPropertyIfNeeded(c, principal);
          if (!buyerInfo.active) {
            return { kind: 'FORBIDDEN', detail: 'Buyer account is inactive' };
          }

          const consumeMfaIfNeeded = async (): Promise<
            | { ok: true; mfaGrantId: string | null }
            | { ok: false; outcome: { kind: 'MFA_ERR'; status: number; code: string; error: string } }
          > => {
            const mfaNowMs = ctx.productApiCtx.nowMs();
            const resMfa = await verifyAndConsumeMfaStepUpIfRequired(
              req,
              ctx,
              principal,
              kind,
              targetId,
              pathname,
              bodyRes.value,
              c,
              mfaNowMs
            );
            if (!resMfa.ok) {
              return {
                ok: false,
                outcome: {
                  kind: 'MFA_ERR',
                  status: resMfa.status,
                  code: resMfa.code,
                  error: resMfa.error,
                },
              };
            }
            return { ok: true, mfaGrantId: resMfa.mfaGrantId };
          };

        // ── A. BOOKING_CORRECTION ──────────────────────────────────────────────
        if (kind === 'BOOKING_CORRECTION') {
          const cur = await c.query(
            `SELECT bc.id, bc.booking_id, bc.requested_by_user_id, bc.field_name,
                    bc.proposed_value,
                    bc.proposed_start_at::text AS proposed_start_at_text,
                    bc.proposed_end_at::text AS proposed_end_at_text,
                    bc.expected_booking_version,
                    bc.status, bc.row_version,
                    b.buyer_user_id, b.property_id,
                    b.status AS booking_status, b.row_version AS booking_row_version
               FROM atithi_product_v1.booking_corrections bc
               JOIN atithi_product_v1.bookings b
                 ON b.tenant_id = bc.tenant_id AND b.id = bc.booking_id
              WHERE bc.tenant_id = $1 AND bc.id = $2::uuid
              FOR UPDATE OF bc, b`,
            [principal.tenantId, targetId]
          );
          if (cur.rows.length === 0) return { kind: 'NOT_FOUND' };
          const row = cur.rows[0];
          const makerUserId = String(row.requested_by_user_id).toLowerCase();

          if (principal.role === 'BUYER') {
            const ownsBooking = String(row.buyer_user_id).toLowerCase() === principal.userId;
            const ownsProp =
              buyerInfo.propertyId !== null &&
              String(row.property_id).toLowerCase() === buyerInfo.propertyId;
            if (!ownsBooking && !ownsProp) {
              return { kind: 'FORBIDDEN', detail: 'Cannot decide correction for another buyer property' };
            }
          }
          if (makerUserId === principal.userId) return { kind: 'SELF_APPROVAL' };
          if (String(row.status) !== 'SUBMITTED') return { kind: 'ALREADY_DECIDED' };
          if (Number(row.row_version) !== expectedRowVersion) {
            return { kind: 'VERSION_CONFLICT', currentVersion: Number(row.row_version) };
          }

          if (
            decision === 'APPROVED' &&
            String(row.field_name) === 'SHIFT_TIME' &&
            row.proposed_start_at_text &&
            row.proposed_end_at_text
          ) {
            const bookingStatus = String(row.booking_status);
            if (bookingStatus === 'CLOSED' || bookingStatus === 'CANCELLED') {
              return { kind: 'BOOKING_TERMINAL' };
            }
            if (
              row.expected_booking_version !== null &&
              row.expected_booking_version !== undefined &&
              Number(row.booking_row_version) !== Number(row.expected_booking_version)
            ) {
              return { kind: 'BOOKING_VERSION_CONFLICT' };
            }
            await c.query(
              `UPDATE atithi_product_v1.bookings
                  SET starts_at = $3::timestamptz,
                      ends_at = $4::timestamptz,
                      row_version = row_version + 1
                WHERE tenant_id = $1 AND id = $2::uuid`,
              [
                principal.tenantId,
                String(row.booking_id),
                String(row.proposed_start_at_text),
                String(row.proposed_end_at_text),
              ]
            );
          }

          const upd = await c.query(
            `UPDATE atithi_product_v1.booking_corrections
                SET status = $3,
                    decided_by_user_id = $4,
                    row_version = row_version + 1,
                    updated_at = $5::timestamptz
              WHERE tenant_id = $1 AND id = $2::uuid
                AND status = 'SUBMITTED'
                AND row_version = $6
              RETURNING id, booking_id, status, row_version, decided_by_user_id,
                        updated_at::text AS updated_at_text`,
            [principal.tenantId, targetId, decision, principal.userId, txNowIso, expectedRowVersion]
          );
          if (upd.rows.length === 0) abortTx({ kind: 'VERSION_CONFLICT' });

          const audit = await appendUnifiedDecision(c, {
            tenantId: principal.tenantId,
            kind,
            targetId,
            targetVersion: expectedRowVersion,
            makerUserId,
            checkerUserId: principal.userId,
            decision,
            reason: cleanReason,
            mfaGrantId: null,
          });
          const rUpd = upd.rows[0];
          return {
            kind: 'OK',
            audit,
            target: {
              id: String(rUpd.id).toLowerCase(),
              kind,
              status: String(rUpd.status),
              rowVersion: Number(rUpd.row_version),
              updatedAt: toIsoStringOrNull(rUpd.updated_at_text),
            },
          };
        }

        // ── B. TENANT_FEATURE_FLAG (ADMIN + 5-min MFA step-up) ──────────────────
        if (kind === 'TENANT_FEATURE_FLAG') {
          const cur = await c.query(
            `SELECT id, tenant_id, flag_key, enabled, pending_enabled, change_status,
                    requested_by, approved_by, reason, row_version,
                    updated_at::text AS updated_at_text
               FROM atithi_product_v1.tenant_feature_flags
              WHERE tenant_id = $1 AND id = $2::uuid
              FOR UPDATE`,
            [principal.tenantId, targetId]
          );
          if (cur.rows.length === 0) return { kind: 'NOT_FOUND' };
          const row = cur.rows[0];
          if (
            String(row.change_status) !== 'PENDING_APPROVAL' ||
            row.pending_enabled === null ||
            row.requested_by === null
          ) {
            return { kind: 'ALREADY_DECIDED' };
          }
          const makerUserId = String(row.requested_by).toLowerCase();
          if (makerUserId === principal.userId) return { kind: 'SELF_APPROVAL' };
          if (Number(row.row_version) !== expectedRowVersion) {
            return { kind: 'VERSION_CONFLICT', currentVersion: Number(row.row_version) };
          }

          const mfa = await consumeMfaIfNeeded();
          if (!mfa.ok) return mfa.outcome;

          const nextEnabled = decision === 'APPROVED' ? Boolean(row.pending_enabled) : Boolean(row.enabled);
          const upd = await c.query(
            `UPDATE atithi_product_v1.tenant_feature_flags
                SET enabled = $3,
                    pending_enabled = NULL,
                    change_status = 'STABLE',
                    approved_by = $4,
                    reason = $5,
                    row_version = row_version + 1,
                    updated_at = $6::timestamptz
              WHERE tenant_id = $1 AND id = $2::uuid
                AND change_status = 'PENDING_APPROVAL'
                AND row_version = $7
              RETURNING id, flag_key, enabled, pending_enabled, change_status,
                        approved_by, reason, row_version, updated_at::text AS updated_at_text`,
            [
              principal.tenantId,
              targetId,
              nextEnabled,
              principal.userId,
              cleanReason,
              txNowIso,
              expectedRowVersion,
            ]
          );
          if (upd.rows.length === 0) abortTx({ kind: 'VERSION_CONFLICT' });
          const after = upd.rows[0];

          await c.query(
            `INSERT INTO atithi_product_v1.admin_control_audit_log
               (tenant_id, entity_type, entity_id, action, actor_user_id, before_json, after_json, reason)
             VALUES ($1, 'FEATURE_FLAG', $2::uuid, $3, $4, $5::jsonb, $6::jsonb, $7)`,
            [
              principal.tenantId,
              targetId,
              decision === 'APPROVED' ? 'APPROVE_CHANGE' : 'REJECT_CHANGE',
              principal.userId,
              JSON.stringify({
                flagKey: String(row.flag_key),
                enabled: Boolean(row.enabled),
                pendingEnabled: Boolean(row.pending_enabled),
                changeStatus: String(row.change_status),
                rowVersion: Number(row.row_version),
              }),
              JSON.stringify({
                flagKey: String(after.flag_key),
                enabled: Boolean(after.enabled),
                pendingEnabled: null,
                changeStatus: String(after.change_status),
                rowVersion: Number(after.row_version),
              }),
              cleanReason,
            ]
          );

          const audit = await appendUnifiedDecision(c, {
            tenantId: principal.tenantId,
            kind,
            targetId,
            targetVersion: expectedRowVersion,
            makerUserId,
            checkerUserId: principal.userId,
            decision,
            reason: cleanReason,
            mfaGrantId: mfa.mfaGrantId,
          });
          return {
            kind: 'OK',
            audit,
            target: {
              id: String(after.id).toLowerCase(),
              kind,
              flagKey: String(after.flag_key),
              enabled: Boolean(after.enabled),
              status: String(after.change_status),
              rowVersion: Number(after.row_version),
              updatedAt: toIsoStringOrNull(after.updated_at_text),
            },
          };
        }

        // ── C. AGENCY_COMPLIANCE_DOC (ADMIN + 5-min MFA step-up; advisory lock) ─
        if (kind === 'AGENCY_COMPLIANCE_DOC') {
          // app_runtime has SELECT, INSERT ONLY on agency_compliance_docs (no UPDATE -> cannot SELECT FOR UPDATE)
          await c.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [
            `unified-approval:AGENCY_COMPLIANCE_DOC:${principal.tenantId}:${targetId}`,
          ]);
          const docQ = await c.query(
            `SELECT d.id, d.agency_user_id, d.submitted_by_user_id, d.doc_type, d.status,
                    EXISTS (
                      SELECT 1
                        FROM atithi_product_v1.agency_compliance_doc_reviews rev
                       WHERE rev.tenant_id = d.tenant_id
                         AND rev.doc_id = d.id
                    ) AS has_review
               FROM atithi_product_v1.agency_compliance_docs d
              WHERE d.tenant_id = $1 AND d.id = $2::uuid
              LIMIT 1`,
            [principal.tenantId, targetId]
          );
          if (docQ.rows.length === 0) return { kind: 'NOT_FOUND' };
          const doc = docQ.rows[0];
          const agencyUserId = String(doc.agency_user_id).toLowerCase();
          const submittedBy = doc.submitted_by_user_id ? String(doc.submitted_by_user_id).toLowerCase() : null;
          const makerUserId = submittedBy ?? agencyUserId;

          if (principal.userId === agencyUserId || (submittedBy !== null && principal.userId === submittedBy)) {
            return { kind: 'SELF_APPROVAL' };
          }
          if (doc.has_review === true || String(doc.status) !== 'PENDING') {
            return { kind: 'ALREADY_DECIDED' };
          }
          if (expectedRowVersion !== 1) {
            return { kind: 'VERSION_CONFLICT', currentVersion: 1 };
          }

          const mfa = await consumeMfaIfNeeded();
          if (!mfa.ok) return mfa.outcome;

          const reviewDecision = decision === 'APPROVED' ? 'VERIFIED' : 'REJECTED';
          const reviewId = crypto.randomUUID();
          await c.query(
            `INSERT INTO atithi_product_v1.agency_compliance_doc_reviews
               (id, tenant_id, doc_id, decision, reviewer_user_id, review_note)
             VALUES ($1, $2, $3::uuid, $4, $5, $6)`,
            [reviewId, principal.tenantId, targetId, reviewDecision, principal.userId, cleanReason]
          );
          await c.query(
            `INSERT INTO atithi_product_v1.marketplace_audit_log
               (id, tenant_id, actor_user_id, entity_type, entity_id, action, metadata)
             VALUES ($1, $2, $3, 'COMPLIANCE_DOC', $4::uuid, 'COMPLIANCE_DOC_REVIEWED', $5::jsonb)`,
            [
              crypto.randomUUID(),
              principal.tenantId,
              principal.userId,
              targetId,
              JSON.stringify({ docType: String(doc.doc_type), decision: reviewDecision, reviewId }),
            ]
          );

          const audit = await appendUnifiedDecision(c, {
            tenantId: principal.tenantId,
            kind,
            targetId,
            targetVersion: 1,
            makerUserId,
            checkerUserId: principal.userId,
            decision,
            reason: cleanReason,
            mfaGrantId: mfa.mfaGrantId,
          });
          return {
            kind: 'OK',
            audit,
            target: {
              id: targetId,
              kind,
              status: reviewDecision,
              reviewId,
              rowVersion: 1,
            },
          };
        }

        // ── D. DISPUTE_RESOLUTION (ADMIN + 5-min MFA step-up) ──────────────────
        if (kind === 'DISPUTE_RESOLUTION') {
          const cur = await c.query(
            `SELECT id, opened_by_user_id, status, row_version
               FROM atithi_product_v1.dispute_cases
              WHERE tenant_id = $1 AND id = $2::uuid
              FOR UPDATE`,
            [principal.tenantId, targetId]
          );
          if (cur.rows.length === 0) return { kind: 'NOT_FOUND' };
          const row = cur.rows[0];
          const makerUserId = String(row.opened_by_user_id).toLowerCase();
          if (makerUserId === principal.userId) return { kind: 'SELF_APPROVAL' };
          if (String(row.status) === 'CLOSED') return { kind: 'ALREADY_DECIDED' };
          if (Number(row.row_version) !== expectedRowVersion) {
            return { kind: 'VERSION_CONFLICT', currentVersion: Number(row.row_version) };
          }

          const mfa = await consumeMfaIfNeeded();
          if (!mfa.ok) return mfa.outcome;

          const upd = await c.query(
            `UPDATE atithi_product_v1.dispute_cases
                SET status = 'CLOSED',
                    row_version = row_version + 1,
                    updated_at = $3::timestamptz
              WHERE tenant_id = $1 AND id = $2::uuid
                AND status <> 'CLOSED'
                AND row_version = $4
              RETURNING id, status, row_version, updated_at::text AS updated_at_text`,
            [principal.tenantId, targetId, txNowIso, expectedRowVersion]
          );
          if (upd.rows.length === 0) abortTx({ kind: 'VERSION_CONFLICT' });
          const after = upd.rows[0];

          await c.query(
            `INSERT INTO atithi_product_v1.dispute_events
               (id, tenant_id, dispute_id, actor_user_id, event_type, note)
             VALUES ($1, $2, $3::uuid, $4, 'CLOSED', $5)`,
            [
              crypto.randomUUID(),
              principal.tenantId,
              targetId,
              principal.userId,
              `[${decision}] ${cleanReason}`.slice(0, 300),
            ]
          );

          const audit = await appendUnifiedDecision(c, {
            tenantId: principal.tenantId,
            kind,
            targetId,
            targetVersion: expectedRowVersion,
            makerUserId,
            checkerUserId: principal.userId,
            decision,
            reason: cleanReason,
            mfaGrantId: mfa.mfaGrantId,
          });
          return {
            kind: 'OK',
            audit,
            target: {
              id: String(after.id).toLowerCase(),
              kind,
              status: String(after.status),
              rowVersion: Number(after.row_version),
              updatedAt: toIsoStringOrNull(after.updated_at_text),
            },
          };
        }

        // ── E. WORKER_SWAP ─────────────────────────────────────────────────────
        if (kind === 'WORKER_SWAP') {
          const hintRes = await c.query(
            `SELECT booking_id, original_assignment_id, replacement_worker_id, standby_claim_id
               FROM atithi_product_v1.worker_swap_requests
              WHERE tenant_id = $1 AND id = $2::uuid`,
            [principal.tenantId, targetId]
          );
          if (hintRes.rows.length === 0) return { kind: 'NOT_FOUND' };
          const hint = hintRes.rows[0];
          const bookingId = String(hint.booking_id).toLowerCase();
          const origAsgId = String(hint.original_assignment_id).toLowerCase();
          const repWorkerId = String(hint.replacement_worker_id).toLowerCase();
          const claimId = hint.standby_claim_id ? String(hint.standby_claim_id).toLowerCase() : null;

          // Lock resources in consistent monotonic order matching migration 028
          const bookingRes = await c.query(
            `SELECT id, buyer_user_id, property_id, status, row_version
               FROM atithi_product_v1.bookings
              WHERE tenant_id = $1 AND id = $2::uuid
              FOR UPDATE`,
            [principal.tenantId, bookingId]
          );
          const booking = bookingRes.rows[0];
          const asgRes = await c.query(
            `SELECT a.id, a.seat_no, a.worker_id, a.status, a.row_version,
                    EXISTS (
                      SELECT 1
                        FROM atithi_product_v1.attendance_events ae
                       WHERE ae.tenant_id = a.tenant_id AND ae.assignment_id = a.id
                    ) AS has_attendance
               FROM atithi_product_v1.assignments a
              WHERE a.tenant_id = $1 AND a.booking_id = $2::uuid
              ORDER BY a.id
              FOR UPDATE OF a`,
            [principal.tenantId, bookingId]
          );
          const origAsg = asgRes.rows.find((r) => String(r.id).toLowerCase() === origAsgId);

          const workerIds = Array.from(
            new Set([repWorkerId, ...(origAsg ? [String(origAsg.worker_id).toLowerCase()] : [])])
          ).sort();
          const workersRes = await c.query(
            `SELECT id, agency_id, verified, active
               FROM atithi_product_v1.workers
              WHERE tenant_id = $1 AND id = ANY($2::uuid[])
              ORDER BY id
              FOR UPDATE`,
            [principal.tenantId, workerIds]
          );
          const workerById = new Map<string, Record<string, unknown>>();
          for (const w of workersRes.rows) {
            workerById.set(String(w.id).toLowerCase(), w);
          }

          let claimRow: Record<string, unknown> | null = null;
          if (claimId) {
            const cRes = await c.query(
              `SELECT id, standby_pool_id, status, row_version
                 FROM atithi_product_v1.standby_claims
                WHERE tenant_id = $1 AND id = $2::uuid
                FOR UPDATE`,
              [principal.tenantId, claimId]
            );
            claimRow = cRes.rows[0] ?? null;
            if (claimRow?.standby_pool_id) {
              await c.query(
                `SELECT id
                   FROM atithi_product_v1.agency_standby_pool
                  WHERE tenant_id = $1 AND id = $2::uuid
                  FOR UPDATE`,
                [principal.tenantId, String(claimRow.standby_pool_id)]
              );
            }
          }

          const swapRes = await c.query(
            `SELECT id, requested_by_user_id, decided_by_user_id, status, row_version,
                    expected_booking_version, expected_assignment_version, consented_at,
                    expires_at::text AS expires_at_text
               FROM atithi_product_v1.worker_swap_requests
              WHERE tenant_id = $1 AND id = $2::uuid
              FOR UPDATE`,
            [principal.tenantId, targetId]
          );
          if (swapRes.rows.length === 0) return { kind: 'NOT_FOUND' };
          const swap = swapRes.rows[0];
          const makerUserId = String(swap.requested_by_user_id).toLowerCase();
          const origWorker = origAsg ? workerById.get(String(origAsg.worker_id).toLowerCase()) ?? null : null;
          const repWorker = workerById.get(repWorkerId) ?? null;

          if (principal.role === 'BUYER') {
            const ownsBooking = booking && String(booking.buyer_user_id).toLowerCase() === principal.userId;
            const ownsProp =
              booking &&
              buyerInfo.propertyId !== null &&
              String(booking.property_id).toLowerCase() === buyerInfo.propertyId;
            if (!ownsBooking && !ownsProp) {
              return { kind: 'FORBIDDEN', detail: 'Swap belongs to another buyer property' };
            }
          } else if (principal.role === 'AGENCY') {
            if (!origWorker || !origWorker.agency_id || String(origWorker.agency_id).toLowerCase() !== principal.userId) {
              return { kind: 'FORBIDDEN', detail: 'Agency does not own original worker assignment' };
            }
            if (!repWorker || !repWorker.agency_id || String(repWorker.agency_id).toLowerCase() !== principal.userId) {
              return { kind: 'FORBIDDEN', detail: 'Agency does not own replacement worker' };
            }
          }

          if (makerUserId === principal.userId) return { kind: 'SELF_APPROVAL' };
          const curStatus = String(swap.status);
          if (curStatus !== 'REQUESTED' && curStatus !== 'OFFERED' && curStatus !== 'CONSENTED') {
            return { kind: 'ALREADY_DECIDED' };
          }
          if (Number(swap.row_version) !== expectedRowVersion) {
            return { kind: 'VERSION_CONFLICT', currentVersion: Number(swap.row_version) };
          }

          if (decision === 'APPROVED') {
            if (curStatus !== 'CONSENTED' || !swap.consented_at) {
              return { kind: 'WORKER_CONSENT_REQUIRED' };
            }
            const expIso = toIsoStringOrNull(swap.expires_at_text ?? swap.expires_at);
            if (!expIso || txNowMs > Date.parse(expIso)) {
              return { kind: 'CONSENT_EXPIRED' };
            }
            if (!booking || String(booking.status) === 'CLOSED' || String(booking.status) === 'CANCELLED') {
              return { kind: 'BOOKING_TERMINAL' };
            }
            if (Number(booking.row_version) !== Number(swap.expected_booking_version)) {
              return { kind: 'BOOKING_VERSION_CONFLICT' };
            }
            if (
              !origAsg ||
              origAsg.has_attendance === true ||
              !['OFFERED', 'ACCEPTED'].includes(String(origAsg.status)) ||
              Number(origAsg.row_version) !== Number(swap.expected_assignment_version)
            ) {
              return {
                kind: 'VERSION_CONFLICT',
                ...(origAsg ? { currentVersion: Number(origAsg.row_version) } : {}),
              };
            }
            if (!repWorker || repWorker.active !== true || repWorker.verified !== true) {
              return { kind: 'WORKER_NOT_ELIGIBLE' };
            }

            const replOrigRes = await c.query(
              `UPDATE atithi_product_v1.assignments
                  SET status = 'REPLACED',
                      schedule_blocks = false,
                      row_version = row_version + 1
                WHERE tenant_id = $1
                  AND id = $2::uuid
                  AND row_version = $3
                  AND status IN ('OFFERED', 'ACCEPTED')
                RETURNING id`,
              [principal.tenantId, origAsgId, Number(origAsg.row_version)]
            );
            if (replOrigRes.rows.length === 0) abortTx({ kind: 'VERSION_CONFLICT' });
            await c.query(
              `UPDATE atithi_product_v1.qr_grants
                  SET expires_at = LEAST(expires_at, $3::timestamptz)
                WHERE tenant_id = $1 AND assignment_id = $2::uuid AND consumed_at IS NULL`,
              [principal.tenantId, origAsgId, txNowIso]
            );

            const newAsgId = crypto.randomUUID();
            await c.query(
              `INSERT INTO atithi_product_v1.assignments
                 (tenant_id, id, booking_id, seat_no, worker_id, status, replaces_id, row_version)
               VALUES ($1, $2::uuid, $3::uuid, $4, $5::uuid, 'OFFERED', $6::uuid, 1)`,
              [principal.tenantId, newAsgId, bookingId, Number(origAsg.seat_no), repWorkerId, origAsgId]
            );

            if (claimRow && String(claimRow.status) === 'CLAIMED') {
              await c.query(
                `UPDATE atithi_product_v1.standby_claims
                    SET status = 'RELEASED',
                        row_version = row_version + 1
                  WHERE tenant_id = $1 AND id = $2::uuid`,
                [principal.tenantId, claimId]
              );
              await c.query(
                `UPDATE atithi_product_v1.agency_standby_pool
                    SET availability_status = 'ASSIGNED'
                  WHERE tenant_id = $1 AND id = $2::uuid`,
                [principal.tenantId, String(claimRow.standby_pool_id)]
              );
            }

            // Preserve consenting worker's decided_by_user_id for Maker != Checker integrity
            const upd = await c.query(
              `UPDATE atithi_product_v1.worker_swap_requests
                  SET status = 'APPLIED',
                      replacement_assignment_id = $3::uuid,
                      row_version = row_version + 1,
                      updated_at = $4::timestamptz
                WHERE tenant_id = $1 AND id = $2::uuid
                  AND status = 'CONSENTED'
                  AND row_version = $5
                RETURNING id, status, replacement_assignment_id, decided_by_user_id, row_version,
                          updated_at::text AS updated_at_text`,
              [principal.tenantId, targetId, newAsgId, txNowIso, expectedRowVersion]
            );
            if (upd.rows.length === 0) abortTx({ kind: 'VERSION_CONFLICT' });
            const after = upd.rows[0];

            const bUpd = await c.query(
              `UPDATE atithi_product_v1.bookings
                  SET row_version = row_version + 1
                WHERE tenant_id = $1 AND id = $2::uuid
                  AND row_version = $3
                RETURNING row_version`,
              [principal.tenantId, bookingId, Number(booking.row_version)]
            );
            if (bUpd.rows.length === 0) abortTx({ kind: 'BOOKING_VERSION_CONFLICT' });
            const nextBookingRowVersion = Number(
              bUpd.rows[0]?.row_version ?? Number(booking.row_version) + 1
            );

            const audit = await appendUnifiedDecision(c, {
              tenantId: principal.tenantId,
              kind,
              targetId,
              targetVersion: expectedRowVersion,
              makerUserId,
              checkerUserId: principal.userId,
              decision,
              reason: cleanReason,
              mfaGrantId: null,
            });
            return {
              kind: 'OK',
              audit,
              target: {
                id: String(after.id).toLowerCase(),
                kind,
                status: String(after.status),
                replacementAssignmentId: String(after.replacement_assignment_id).toLowerCase(),
                bookingRowVersion: nextBookingRowVersion,
                workerFeePaise: 0,
                rowVersion: Number(after.row_version),
                updatedAt: toIsoStringOrNull(after.updated_at_text),
              },
            };
          }

          // REJECTED worker swap request
          const updRej = await c.query(
            `UPDATE atithi_product_v1.worker_swap_requests
                SET status = 'REJECTED',
                    decided_by_user_id = $3,
                    row_version = row_version + 1,
                    updated_at = $4::timestamptz
              WHERE tenant_id = $1 AND id = $2::uuid
                AND status IN ('REQUESTED', 'OFFERED', 'CONSENTED')
                AND row_version = $5
              RETURNING id, status, row_version, updated_at::text AS updated_at_text`,
            [principal.tenantId, targetId, principal.userId, txNowIso, expectedRowVersion]
          );
          if (updRej.rows.length === 0) abortTx({ kind: 'VERSION_CONFLICT' });
          const afterRej = updRej.rows[0];

          const audit = await appendUnifiedDecision(c, {
            tenantId: principal.tenantId,
            kind,
            targetId,
            targetVersion: expectedRowVersion,
            makerUserId,
            checkerUserId: principal.userId,
            decision,
            reason: cleanReason,
            mfaGrantId: null,
          });
          return {
            kind: 'OK',
            audit,
            target: {
              id: String(afterRej.id).toLowerCase(),
              kind,
              status: String(afterRej.status),
              rowVersion: Number(afterRej.row_version),
              updatedAt: toIsoStringOrNull(afterRej.updated_at_text),
            },
          };
        }

        // ── F. SHIFT_QUOTE (BUYER / ADMIN) ─────────────────────────────────────
        const curQuote = await c.query(
          `SELECT sq.id, sq.booking_id, sq.agency_user_id, sq.status,
                  sq.valid_until::text AS valid_until_text, sq.row_version,
                  b.buyer_user_id, b.property_id
             FROM atithi_product_v1.shift_quotes sq
             JOIN atithi_product_v1.bookings b
               ON b.tenant_id = sq.tenant_id AND b.id = sq.booking_id
            WHERE sq.tenant_id = $1 AND sq.id = $2::uuid
            FOR UPDATE OF sq`,
          [principal.tenantId, targetId]
        );
        if (curQuote.rows.length === 0) return { kind: 'NOT_FOUND' };
        const qRow = curQuote.rows[0];
        const makerUserId = String(qRow.agency_user_id).toLowerCase();

        if (principal.role === 'BUYER') {
          const ownsBooking = String(qRow.buyer_user_id).toLowerCase() === principal.userId;
          const ownsProp =
            buyerInfo.propertyId !== null &&
            String(qRow.property_id).toLowerCase() === buyerInfo.propertyId;
          if (!ownsBooking && !ownsProp) {
            return { kind: 'FORBIDDEN', detail: 'Quote belongs to another buyer property' };
          }
        }
        if (makerUserId === principal.userId) return { kind: 'SELF_APPROVAL' };
        const qStatus = String(qRow.status);
        if (qStatus !== 'DRAFT' && qStatus !== 'SENT') return { kind: 'ALREADY_DECIDED' };
        if (Number(qRow.row_version) !== expectedRowVersion) {
          return { kind: 'VERSION_CONFLICT', currentVersion: Number(qRow.row_version) };
        }
        if (
          decision === 'APPROVED' &&
          qRow.valid_until_text &&
          Number.isFinite(Date.parse(String(qRow.valid_until_text))) &&
          Date.parse(String(qRow.valid_until_text)) < txNowMs
        ) {
          return { kind: 'QUOTE_EXPIRED' };
        }

        const nextQuoteStatus = decision === 'APPROVED' ? 'ACCEPTED' : 'DECLINED';
        const updQuote = await c.query(
          `UPDATE atithi_product_v1.shift_quotes
              SET status = $3,
                  row_version = row_version + 1,
                  updated_at = $4::timestamptz
            WHERE tenant_id = $1 AND id = $2::uuid
              AND status IN ('DRAFT', 'SENT')
              AND row_version = $5
            RETURNING id, booking_id, status, row_version, updated_at::text AS updated_at_text`,
          [principal.tenantId, targetId, nextQuoteStatus, txNowIso, expectedRowVersion]
        );
        if (updQuote.rows.length === 0) abortTx({ kind: 'VERSION_CONFLICT' });
        const afterQ = updQuote.rows[0];

        const audit = await appendUnifiedDecision(c, {
          tenantId: principal.tenantId,
          kind,
          targetId,
          targetVersion: expectedRowVersion,
          makerUserId,
          checkerUserId: principal.userId,
          decision,
          reason: cleanReason,
          mfaGrantId: null,
        });
        return {
          kind: 'OK',
          audit,
          target: {
            id: String(afterQ.id).toLowerCase(),
            kind,
            status: String(afterQ.status),
            rowVersion: Number(afterQ.row_version),
            updatedAt: toIsoStringOrNull(afterQ.updated_at_text),
          },
        };
      });
      } catch (err) {
        if (err instanceof UnifiedApprovalRollbackSignal) {
          outcome = err.outcome as DecideOutcome;
        } else {
          throw err;
        }
      }

      if (outcome.kind === 'NOT_FOUND') {
        sendErr(res, 404, 'NOT_FOUND', 'Approval item not found in tenant');
      } else if (outcome.kind === 'FORBIDDEN') {
        sendErr(res, 403, 'FORBIDDEN', outcome.detail ?? 'Not permitted to decide this approval');
      } else if (outcome.kind === 'SELF_APPROVAL') {
        sendErr(
          res,
          403,
          'SELF_APPROVAL_FORBIDDEN',
          'Maker-checker rule: submitter cannot approve or reject their own request'
        );
      } else if (outcome.kind === 'ALREADY_DECIDED') {
        sendErr(res, 409, 'ALREADY_DECIDED', 'Approval item has already been finalized');
      } else if (outcome.kind === 'VERSION_CONFLICT') {
        sendErr(res, 409, 'VERSION_CONFLICT', 'Row version mismatch; refresh queue and retry', {
          ...(outcome.currentVersion !== undefined ? { currentVersion: outcome.currentVersion } : {}),
        });
      } else if (outcome.kind === 'BOOKING_TERMINAL') {
        sendErr(res, 409, 'BOOKING_TERMINAL', 'Target booking is closed or cancelled');
      } else if (outcome.kind === 'BOOKING_VERSION_CONFLICT') {
        sendErr(res, 409, 'BOOKING_VERSION_CONFLICT', 'Booking version changed since request creation');
      } else if (outcome.kind === 'WORKER_CONSENT_REQUIRED') {
        sendErr(
          res,
          409,
          'WORKER_CONSENT_REQUIRED',
          'Replacement worker consent is required before applying swap'
        );
      } else if (outcome.kind === 'CONSENT_EXPIRED') {
        sendErr(res, 409, 'CONSENT_EXPIRED', 'Swap request consent window has expired');
      } else if (outcome.kind === 'WORKER_NOT_ELIGIBLE') {
        sendErr(res, 409, 'WORKER_NOT_ELIGIBLE', 'Replacement worker is no longer eligible');
      } else if (outcome.kind === 'QUOTE_EXPIRED') {
        sendErr(res, 409, 'QUOTE_EXPIRED', 'Shift quote has expired');
      } else if (outcome.kind === 'MFA_ERR') {
        sendErr(res, outcome.status, outcome.code, outcome.error);
      } else {
        sendOk(res, 200, {
          decision: outcome.audit,
          target: outcome.target,
        });
      }
      return true;
    }

    sendErr(res, 404, 'NOT_FOUND', 'Unified approvals endpoint not found');
    return true;
  } catch (err) {
    const mapped = mapPgError(err);
    sendErr(res, mapped.status, mapped.code, mapped.error);
    return true;
  }
}
