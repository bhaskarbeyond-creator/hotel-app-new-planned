/**
 * AtithiOps V15.08 — Wave V4-09-EXT-038-ISOLATED: Final 37-Destination Operations & Governance API
 *
 * Mounted under `/api/v1/ext-038/*`:
 *   - GET  /api/v1/ext-038/overview               (4-role scoped summary of EXT-038 destinations)
 *   - GET  /api/v1/ext-038/records                (keyset 25/max 100, strict role + own-scope)
 *   - POST /api/v1/ext-038/records                (append idempotent operational record, Rs.0 DBT)
 *   - GET  /api/v1/ext-038/proposals              (ADMIN / BUYER own-scope, keyset 25/max 100)
 *   - POST /api/v1/ext-038/proposals              (ADMIN / BUYER Maker proposal)
 *   - POST /api/v1/ext-038/proposals/:id/decide   (Maker!=Checker BEFORE <=300s MFA step-up)
 *   - POST /api/v1/ext-038/exports                (@cantoo/pdf-lib draft PDF & papaparse escapeFormulae CSV)
 *   - POST /api/v1/ext-038/providers/execute      (503 PROVIDER_NOT_CONFIGURED / 501 PROVIDER_EXECUTION_DISABLED)
 *
 * Hard Security & Economic Invariants:
 *   - Fail-closed 401/403 CSRF Origin + Cookie/Bearer via `authenticateProductRequest`.
 *   - Strictly 4-role RBAC ONLY (`ADMIN`, `BUYER`, `AGENCY`, `WORKER`) — NO `SYSTEM` role.
 *   - Fail-closed `503 DB_UNAVAILABLE` & `503 DB_ROLE_UNSAFE` (`rolsuper` / `rolbypassrls`, 60s WeakMap cache).
 *   - `Maker != Checker` (`403 SELF_APPROVAL_FORBIDDEN`) checked BEFORE single-use MFA consumption.
 *   - Economic lock: Rs. 0 worker fee (`workerFeePaise: 0`), `DIRECT_BANK_DBT` only, ZERO wallets, ZERO C2B profit.
 *   - NFKC + Indic-digit PII, GPS, control-chars, secret-token, and zero-mask rejection.
 */

import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { PDFDocument, StandardFonts, degrees, rgb } from '@cantoo/pdf-lib';
import Papa from 'papaparse';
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
} from './productApi';

const EXT038_PREFIX = '/api/v1/ext-038/';
const MAX_BODY_BYTES = 16 * 1024;
const MAX_SUMMARY_LENGTH = 240;

export const EXT038_DB_ROLE_CACHE_TTL_MS = 60_000;
export const EXT038_STEP_UP_ACTION = 'EXT038_GOVERNANCE_DECIDE' as const;
export const EXT038_STEP_UP_TTL_SEC = STEP_UP_TTL_SEC; // 300s

export const ALLOWED_FOUR_ROLES = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'] as const;
export type StrictFourRole = (typeof ALLOWED_FOUR_ROLES)[number];

export const EXT038_DOMAINS = [
  'ADMIN_APPROVALS',
  'ADMIN_FINANCE',
  'ADMIN_WORKFORCE',
  'ADMIN_COMPLIANCE',
  'ADMIN_PLATFORM',
  'BUYER_GATE',
  'BUYER_APPROVALS',
  'BUYER_RELATIONS',
  'AGENCY_COMPLIANCE',
  'AGENCY_RELIABILITY',
  'WORKER_RIGHTS',
] as const;
export type Ext038DomainKey = (typeof EXT038_DOMAINS)[number];

export const EXT038_DESTINATION_MAP: Readonly<Record<string, { role: StrictFourRole; domain: Ext038DomainKey }>> = {
  // ADMIN (15 across 5 domains)
  'admin.approvals.rate-cards': { role: 'ADMIN', domain: 'ADMIN_APPROVALS' },
  'admin.approvals.credit-limits': { role: 'ADMIN', domain: 'ADMIN_APPROVALS' },
  'admin.approvals.payout-releases': { role: 'ADMIN', domain: 'ADMIN_APPROVALS' },
  'admin.approvals.waivers': { role: 'ADMIN', domain: 'ADMIN_APPROVALS' },
  'admin.finance.payout-batches': { role: 'ADMIN', domain: 'ADMIN_FINANCE' },
  'admin.finance.dead-letter': { role: 'ADMIN', domain: 'ADMIN_FINANCE' },
  'admin.team-leads.briefings': { role: 'ADMIN', domain: 'ADMIN_WORKFORCE' },
  'admin.team-leads.escalations': { role: 'ADMIN', domain: 'ADMIN_WORKFORCE' },
  'admin.compliance.retention': { role: 'ADMIN', domain: 'ADMIN_COMPLIANCE' },
  'admin.compliance.vendor-docs': { role: 'ADMIN', domain: 'ADMIN_COMPLIANCE' },
  'admin.compliance.grievance-log': { role: 'ADMIN', domain: 'ADMIN_COMPLIANCE' },
  'admin.compliance.certifications': { role: 'ADMIN', domain: 'ADMIN_COMPLIANCE' },
  'admin.tenants.provisioning': { role: 'ADMIN', domain: 'ADMIN_PLATFORM' },
  'admin.tenants.rollouts': { role: 'ADMIN', domain: 'ADMIN_PLATFORM' },
  'admin.tenants.quotas': { role: 'ADMIN', domain: 'ADMIN_PLATFORM' },

  // BUYER (12 across 3 domains)
  'buyer.gate.checkouts': { role: 'BUYER', domain: 'BUYER_GATE' },
  'buyer.gate.supervisor-pad': { role: 'BUYER', domain: 'BUYER_GATE' },
  'buyer.gate.uniform-check': { role: 'BUYER', domain: 'BUYER_GATE' },
  'buyer.approvals.pending-reports': { role: 'BUYER', domain: 'BUYER_APPROVALS' },
  'buyer.approvals.early-release': { role: 'BUYER', domain: 'BUYER_APPROVALS' },
  'buyer.approvals.break-rules': { role: 'BUYER', domain: 'BUYER_APPROVALS' },
  'buyer.approvals.headcount-edits': { role: 'BUYER', domain: 'BUYER_APPROVALS' },
  'buyer.approvals.history': { role: 'BUYER', domain: 'BUYER_APPROVALS' },
  'buyer.leads.briefing-notes': { role: 'BUYER', domain: 'BUYER_RELATIONS' },
  'buyer.agencies.preferences': { role: 'BUYER', domain: 'BUYER_RELATIONS' },
  'buyer.agencies.agreements': { role: 'BUYER', domain: 'BUYER_RELATIONS' },
  'buyer.agencies.restrictions': { role: 'BUYER', domain: 'BUYER_RELATIONS' },

  // AGENCY (5 across 2 domains — agency.standby.pool belongs to H.2 Standby Pool)
  'agency.vault.gst': { role: 'AGENCY', domain: 'AGENCY_COMPLIANCE' },
  'agency.onboarding.kyb': { role: 'AGENCY', domain: 'AGENCY_COMPLIANCE' },
  'agency.onboarding.bank': { role: 'AGENCY', domain: 'AGENCY_COMPLIANCE' },
  'agency.disputes.appeals': { role: 'AGENCY', domain: 'AGENCY_RELIABILITY' },
  'agency.settlements.summary': { role: 'AGENCY', domain: 'AGENCY_RELIABILITY' },

  // WORKER (5 across 1 domain)
  'worker.appeals.resolved': { role: 'WORKER', domain: 'WORKER_RIGHTS' },
  'worker.appeals.evidence': { role: 'WORKER', domain: 'WORKER_RIGHTS' },
  'worker.appeals.sla': { role: 'WORKER', domain: 'WORKER_RIGHTS' },
  'worker.appeals.rights': { role: 'WORKER', domain: 'WORKER_RIGHTS' },
  'worker.trust.conduct': { role: 'WORKER', domain: 'WORKER_RIGHTS' },
} as const;

export const EXT038_DESTINATION_IDS: readonly string[] = Object.keys(EXT038_DESTINATION_MAP);

export const EXT038_STATUS_CODES = [
  'LOGGED',
  'ACKNOWLEDGED',
  'PENDING_REVIEW',
  'PROVIDER_DISABLED',
  'VERIFIED_ZERO_FEE',
  'ARCHIVED',
] as const;

export const EXT038_ACTION_CODES = [
  'RATE_CARD_CHANGE',
  'CREDIT_LIMIT_ADJUST',
  'PAYOUT_RELEASE_APPROVAL',
  'FEE_WAIVER_APPROVAL',
  'TENANT_QUOTA_PROVISION',
  'COMPLIANCE_HOLD_ACTION',
  'BUYER_EARLY_RELEASE',
  'BUYER_BREAK_RULE_EDIT',
  'BUYER_HEADCOUNT_EDIT',
  'AGENCY_RESTRICT_STATUS',
  'WORKER_RIGHTS_REVIEW',
] as const;

export const EXT038_PROPOSAL_DECISIONS = ['APPROVED', 'REJECTED'] as const;
export const EXT038_EXPORT_FORMATS = ['CSV', 'DRAFT_PDF'] as const;

const DOMAIN_ALLOWED_ACTION_CODES: Readonly<Record<Ext038DomainKey, readonly string[]>> = {
  ADMIN_APPROVALS: ['RATE_CARD_CHANGE', 'CREDIT_LIMIT_ADJUST', 'PAYOUT_RELEASE_APPROVAL', 'FEE_WAIVER_APPROVAL'],
  ADMIN_FINANCE: ['PAYOUT_RELEASE_APPROVAL'],
  ADMIN_WORKFORCE: ['COMPLIANCE_HOLD_ACTION'],
  ADMIN_COMPLIANCE: ['COMPLIANCE_HOLD_ACTION'],
  ADMIN_PLATFORM: ['TENANT_QUOTA_PROVISION'],
  BUYER_GATE: ['BUYER_EARLY_RELEASE'],
  BUYER_APPROVALS: ['BUYER_EARLY_RELEASE', 'BUYER_BREAK_RULE_EDIT', 'BUYER_HEADCOUNT_EDIT'],
  BUYER_RELATIONS: ['AGENCY_RESTRICT_STATUS'],
  AGENCY_COMPLIANCE: ['COMPLIANCE_HOLD_ACTION'],
  AGENCY_RELIABILITY: ['AGENCY_RESTRICT_STATUS'],
  WORKER_RIGHTS: ['WORKER_RIGHTS_REVIEW'],
};

const TARGET_REF_REGEX = /^[A-Za-z0-9_.:-]{2,80}$/;
const MASKED_TAX_REF_REGEX = /^[A-Za-z0-9X*-]{4,24}$/;
const FORBIDDEN_ZERO_MASK_REGEX = /^\*{4}0{4}$/;
const BIGINT_STR_REGEX = /^[0-9]{1,18}$/;
const CONTROL_CHARS_REGEX = /[\u0000-\u001F\u007F-\u009F]/;
const INVISIBLE_FORMAT_REGEX = /[\p{Cf}\u200B-\u200F\u202A-\u202E\uFEFF\u2060-\u206F]/gu;
const EXACT_GPS_PAIR_REGEX = /-?\d{1,3}\.\d{3,}\s*,\s*-?\d{1,3}\.\d{3,}/;
const SECRET_OR_TOKEN_REGEX =
  /\b(?:password|passwd|otp|pin|secret|bearer|token|api[_-]?key|sk_live|rzp_live)\s*[:=]/i;
const EMAIL_REGEX = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const RAW_PAN_REGEX = /\b[A-Z]{5}[0-9]{4}[A-Z]\b/i;

const DECIMAL_ZERO_BASES = [
  0x0030, 0x0660, 0x06f0, 0x07c0, 0x0966, 0x09e6, 0x0a66, 0x0ae6, 0x0b66, 0x0be6, 0x0c66,
  0x0ce6, 0x0d66, 0x0de6, 0x0e50, 0x0ed0, 0x0f20, 0x1040, 0x17e0, 0x1810, 0xff10,
] as const;

const RECORDS_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'r.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
};

const PROPOSALS_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'p.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
};

const createRecordSchema = z.strictObject({
  destinationId: z.string().check(z.minLength(5), z.maxLength(80)),
  ownerUserId: z.optional(z.string().check(z.minLength(1), z.maxLength(64))),
  targetRef: z.string().check(z.minLength(2), z.maxLength(80)),
  statusCode: z.optional(z.enum(EXT038_STATUS_CODES)),
  maskedTaxRef: z.optional(z.nullable(z.string().check(z.minLength(4), z.maxLength(24)))),
  summaryText: z.string().check(z.minLength(3), z.maxLength(MAX_SUMMARY_LENGTH)),
  idempotencyKey: z.string().check(z.minLength(4), z.maxLength(128)),
  workerFeePaise: z.optional(z.number().check(z.int())),
  walletAllowed: z.optional(z.boolean()),
  c2bProfitPaise: z.optional(z.number().check(z.int())),
});

const createProposalSchema = z.strictObject({
  destinationId: z.string().check(z.minLength(5), z.maxLength(80)),
  actionCode: z.enum(EXT038_ACTION_CODES),
  targetRef: z.string().check(z.minLength(2), z.maxLength(80)),
  amountPaise: z.optional(z.string().check(z.minLength(1), z.maxLength(18))),
  reason: z.string().check(z.minLength(5), z.maxLength(MAX_SUMMARY_LENGTH)),
  idempotencyKey: z.string().check(z.minLength(4), z.maxLength(128)),
  workerFeePaise: z.optional(z.number().check(z.int())),
});

const decideProposalSchema = z.strictObject({
  decision: z.enum(EXT038_PROPOSAL_DECISIONS),
  reason: z.string().check(z.minLength(5), z.maxLength(MAX_SUMMARY_LENGTH)),
});

const exportSchema = z.strictObject({
  format: z.enum(EXT038_EXPORT_FORMATS),
  domainKey: z.optional(z.enum(EXT038_DOMAINS)),
});

const providerExecuteSchema = z.strictObject({
  providerAction: z.enum(['PAYOUT_BATCH_EXECUTE', 'RAZORPAYX_RELEASE', 'BANK_PENNY_DROP', 'KYB_VERIFY']),
  targetRef: z.string().check(z.minLength(2), z.maxLength(80)),
});

export interface RemainingOps038ApiContext {
  productApiCtx: ProductApiContext;
  pool: QueryablePool | null;
  txRole?: 'app_runtime';
  envLookup?: (key: string) => string | undefined;
}

interface QueryClientLike {
  query: QueryablePool['query'];
}

interface VerifiedRoleEntry {
  isSafe: boolean;
  checkedAtMs: number;
}

const verifiedRoleCache = new WeakMap<QueryablePool, VerifiedRoleEntry>();

export function clearRemainingOps038DbRoleCache(pool?: QueryablePool | null): void {
  if (pool) {
    verifiedRoleCache.delete(pool);
  }
}

export function normalizeUnicodeDigitsToAscii(raw: string): string {
  const nfkc = raw.normalize('NFKC').replace(INVISIBLE_FORMAT_REGEX, '');
  let out = '';
  for (const ch of nfkc) {
    const cp = ch.codePointAt(0) ?? 0;
    let mapped = ch;
    for (const base of DECIMAL_ZERO_BASES) {
      if (cp >= base && cp <= base + 9) {
        mapped = String(cp - base);
        break;
      }
    }
    out += mapped;
  }
  return out;
}

export function containsForbiddenPiiOrSecret038(raw: string): boolean {
  const normalized = normalizeUnicodeDigitsToAscii(raw);
  const digitsOnly = normalized.replace(/[^0-9]/g, '');
  if (EXACT_GPS_PAIR_REGEX.test(normalized)) return true;
  if (SECRET_OR_TOKEN_REGEX.test(normalized)) return true;
  if (EMAIL_REGEX.test(normalized)) return true;
  if (RAW_PAN_REGEX.test(normalized)) return true;
  if (/(?:\+?91)?[6-9]\d{9}/.test(digitsOnly)) return true;
  if (/\d{12}/.test(digitsOnly)) return true;
  if (FORBIDDEN_ZERO_MASK_REGEX.test(normalized.trim())) return true;
  return false;
}

export function validateSafeExt038Text(
  raw: string,
  fieldLabel: string,
  minLen = 3
): { ok: true; text: string } | { ok: false; code: string; error: string } {
  if (typeof raw !== 'string') {
    return { ok: false, code: 'INVALID_TEXT', error: `${fieldLabel} must be a string` };
  }
  if (CONTROL_CHARS_REGEX.test(raw)) {
    return { ok: false, code: 'INVALID_TEXT', error: `${fieldLabel} contains control characters` };
  }
  const trimmed = raw.trim();
  if (trimmed.length < minLen || trimmed.length > MAX_SUMMARY_LENGTH) {
    return {
      ok: false,
      code: 'INVALID_TEXT',
      error: `${fieldLabel} must be ${minLen}-${MAX_SUMMARY_LENGTH} characters`,
    };
  }
  if (containsForbiddenPiiOrSecret038(trimmed)) {
    return {
      ok: false,
      code: 'PII_OR_SECRET_FORBIDDEN',
      error: `${fieldLabel} must not contain raw phone, Aadhaar, PAN, email, GPS, or secret patterns`,
    };
  }
  try {
    assertSafeAuditReason(trimmed);
  } catch (err) {
    if (err instanceof ProductApiError) {
      return { ok: false, code: err.code, error: err.message };
    }
    throw err;
  }
  return { ok: true, text: trimmed };
}

export function neutralizeCsvCell038(raw: string): string {
  const safe = raw.replace(/[\r\n\t]/g, ' ').trim();
  if (/^[=+\-@\t\r]/.test(safe)) {
    return `'${safe}`;
  }
  return safe;
}

export function generateFormulaSafeExt038Csv(
  rows: ReadonlyArray<Record<string, string | number | boolean | null>>
): string {
  const sanitized = rows.map((row) => {
    const clean: Record<string, string> = {};
    for (const [key, val] of Object.entries(row)) {
      clean[key] = neutralizeCsvCell038(val === null || val === undefined ? '' : String(val));
    }
    return clean;
  });
  return Papa.unparse(sanitized, { escapeFormulae: true });
}

export async function generateWatermarkedDraftPdf038(opts: {
  tenantId: string;
  actorRole: StrictFourRole;
  domainLabel: string;
  recordCount: number;
  generatedAtIso: string;
  rows: ReadonlyArray<{ destinationId: string; targetRef: string; statusCode: string }>;
}): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([595, 842]);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);

  page.drawText('DRAFT - VERIFIED AUDIT EXTRACT', {
    x: 68,
    y: 410,
    size: 32,
    font: fontBold,
    color: rgb(0.85, 0.85, 0.85),
    rotate: degrees(35),
  });

  page.drawText('AtithiOps EXT-038 Operational & Governance Ledger Extract', {
    x: 42,
    y: 790,
    size: 14,
    font: fontBold,
    color: rgb(0.1, 0.14, 0.2),
  });

  page.drawText(
    `Role: ${opts.actorRole} | Domain: ${opts.domainLabel} | Records: ${opts.recordCount} | Worker Fee: Rs.0 (DIRECT_BANK_DBT)`,
    {
      x: 42,
      y: 770,
      size: 9,
      font: fontRegular,
      color: rgb(0.25, 0.3, 0.38),
    }
  );
  page.drawText(`Tenant: ${opts.tenantId} | Generated: ${opts.generatedAtIso} | NOT A TAX INVOICE`, {
    x: 42,
    y: 755,
    size: 8.5,
    font: fontRegular,
    color: rgb(0.35, 0.38, 0.44),
  });

  let y = 720;
  for (const r of opts.rows.slice(0, 28)) {
    page.drawText(`${r.destinationId}  |  ${r.targetRef}  |  ${r.statusCode}`, {
      x: 42,
      y,
      size: 9,
      font: fontRegular,
      color: rgb(0.15, 0.18, 0.24),
    });
    y -= 20;
  }

  return pdfDoc.save();
}

function sendJson(res: ServerResponse, status: number, body: Record<string, unknown>): void {
  if (res.writableEnded || res.destroyed) return;
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(payload);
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

function sendOk(res: ServerResponse, status: number, payload: Record<string, unknown>): void {
  sendJson(res, status, { ok: true, ...payload });
}

async function readJsonBody(
  req: IncomingMessage
): Promise<
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; status: number; code: string; error: string }
> {
  const chunks: Buffer[] = [];
  let total = 0;
  let tooLarge = false;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BODY_BYTES) {
      tooLarge = true;
      continue;
    }
    chunks.push(buf);
  }
  if (tooLarge) {
    return {
      ok: false,
      status: 413,
      code: 'PAYLOAD_TOO_LARGE',
      error: `Request body exceeds ${MAX_BODY_BYTES} bytes`,
    };
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) {
    return { ok: false, status: 400, code: 'EMPTY_BODY', error: 'JSON request body required' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, status: 400, code: 'INVALID_JSON', error: 'Malformed JSON body' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, status: 400, code: 'INVALID_JSON', error: 'JSON object body required' };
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

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function isStrictFourRole(role: string): role is StrictFourRole {
  return (ALLOWED_FOUR_ROLES as readonly string[]).includes(role);
}

function isEnvConfigured(ctx: RemainingOps038ApiContext, name: string): boolean {
  const raw = ctx.envLookup ? ctx.envLookup(name) : process.env[name];
  return typeof raw === 'string' && raw.trim().length > 0;
}

async function ensureRestrictedDbRole(
  pool: QueryablePool,
  txRole?: 'app_runtime'
): Promise<'ok' | 'unsafe' | 'unavailable'> {
  const nowMs = Date.now();
  const cached = verifiedRoleCache.get(pool);
  if (cached && nowMs - cached.checkedAtMs < EXT038_DB_ROLE_CACHE_TTL_MS) {
    return cached.isSafe ? 'ok' : 'unsafe';
  }
  try {
    let row: { rolsuper?: unknown; rolbypassrls?: unknown } | undefined;
    if (txRole) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(`SET LOCAL ROLE ${txRole}`);
        const q = await client.query(
          `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user LIMIT 1`
        );
        row = q.rows[0] as { rolsuper?: unknown; rolbypassrls?: unknown } | undefined;
        await client.query('COMMIT');
      } catch (err) {
        try {
          await client.query('ROLLBACK');
        } catch (rbErr) {
          const rbCode =
            typeof rbErr === 'object' && rbErr !== null && 'code' in rbErr
              ? String((rbErr as { code?: unknown }).code)
              : '';
          console.error('[remainingOps038] rollback failed code=' + (/^[A-Za-z0-9_]{1,32}$/.test(rbCode) ? rbCode : 'UNKNOWN'));
        }
        throw err;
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

async function resolveBuyerPropertyScope(
  ctx: RemainingOps038ApiContext,
  principal: { tenantId: string; userId: string; role: StrictFourRole }
): Promise<{ ok: true; propertyId: string | null } | { ok: false; status: 403; code: string; error: string }> {
  if (principal.role !== 'BUYER') {
    return { ok: true, propertyId: null };
  }
  const userRec = await ctx.productApiCtx.repository.getUserById(
    principal.tenantId,
    principal.userId
  );
  if (
    !userRec ||
    userRec.role !== 'BUYER' ||
    !userRec.propertyId ||
    !STRICT_UUID_REGEX.test(userRec.propertyId)
  ) {
    return {
      ok: false,
      status: 403,
      code: 'BUYER_PROPERTY_REQUIRED',
      error: 'BUYER principal must be bound to a valid property scope',
    };
  }
  return { ok: true, propertyId: userRec.propertyId.toLowerCase() };
}

async function requireSafePool(
  res: ServerResponse,
  ctx: RemainingOps038ApiContext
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

function getOrInitAdminMfaService(productCtx: ProductApiContext): AdminMfaService {
  if (productCtx.adminMfaService) return productCtx.adminMfaService;
  const keyMaterial = resolveAdminMfaKeyMaterial({
    encKey: productCtx.adminMfaEncKey,
    productSessionSecret: productCtx.productSessionSecret,
    nodeEnv: productCtx.nodeEnv,
  });
  const created = productCtx.adminMfaServiceFactory
    ? productCtx.adminMfaServiceFactory(keyMaterial)
    : createInMemoryAdminMfaService({ keyMaterial });
  productCtx.adminMfaService = created;
  return created;
}

async function consumeAdminMfaStepUp(
  req: IncomingMessage,
  ctx: RemainingOps038ApiContext,
  principal: { tenantId: string; userId: string; sessionDigest: string },
  proposalId: string,
  pathname: string,
  body: Record<string, unknown>,
  txClient: QueryClientLike,
  nowMs: number
): Promise<{ ok: true; mfaGrantId: string } | { ok: false; status: number; code: string; error: string }> {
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
      error: `5-minute (<= ${EXT038_STEP_UP_TTL_SEC}s) single-use action-bound MFA step-up grant is required.`,
    };
  }
  try {
    const mfaService = getOrInitAdminMfaService(ctx.productApiCtx);
    const intentDigest = buildStepUpIntentDigest({
      tenantId: principal.tenantId,
      userId: principal.userId,
      action: EXT038_STEP_UP_ACTION,
      method: 'POST',
      path: pathname,
      targetId: proposalId.toLowerCase(),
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
      return { ok: false, status: err.status, code: err.code, error: err.message };
    }
    throw err;
  }
}

function toIsoString(val: unknown): string {
  if (!val) return new Date(0).toISOString();
  const parsed = Date.parse(String(val));
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : String(val);
}

export async function handleRemainingOps038Route(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: RemainingOps038ApiContext
): Promise<boolean> {
  const rawUrl = req.url ?? '/';
  const parsedUrl = new URL(rawUrl, 'http://localhost');
  const pathname = parsedUrl.pathname;
  if (!pathname.startsWith(EXT038_PREFIX)) {
    return false;
  }

  const subPath = pathname.slice(EXT038_PREFIX.length);
  const method = (req.method ?? 'GET').toUpperCase();

  if (!ctx.productApiCtx.productSessionSecret) {
    sendErr(res, 401, 'UNAUTHORIZED', 'Verified product session required');
    return true;
  }

  const auth = await authenticateProductRequest(req, ctx.productApiCtx);
  if (!auth.ok) {
    if (auth.status === 403) {
      sendErr(res, 403, auth.error, auth.reason ?? 'Cross-origin or CSRF check failed');
      return true;
    }
    sendErr(res, 401, auth.error, auth.reason ?? 'Verified product session required');
    return true;
  }

  const roleRaw = String(auth.claims.role ?? '');
  if (!isStrictFourRole(roleRaw)) {
    sendErr(
      res,
      403,
      'FORBIDDEN',
      'Only strict 4 roles (ADMIN, BUYER, AGENCY, WORKER) are permitted; SYSTEM role forbidden'
    );
    return true;
  }
  const role: StrictFourRole = roleRaw;
  const sessionDigest =
    auth.authMethod === 'cookie' && auth.cookieSession
      ? auth.cookieSession.sessionDigest
      : auth.tokenHash;
  const principal = {
    tenantId: auth.claims.tenantId.toLowerCase(),
    userId: auth.claims.sub.toLowerCase(),
    role,
    sessionDigest,
  };

  const pool = await requireSafePool(res, ctx);
  if (!pool) {
    return true;
  }
  const txCtx = { tenantId: principal.tenantId, role: ctx.txRole };

  // ── 1. GET /api/v1/ext-038/overview ────────────────────────────────────────
  if (subPath === 'overview') {
    if (method !== 'GET') {
      setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'GET method required');
      return true;
    }
    const domainFilter = parsedUrl.searchParams.get('domainKey')?.trim() ?? null;
    if (domainFilter && !(EXT038_DOMAINS as readonly string[]).includes(domainFilter)) {
      sendErr(res, 400, 'INVALID_DOMAIN', 'Unknown domainKey filter');
      return true;
    }

    const allowedDests = EXT038_DESTINATION_IDS.filter((id) => {
      const meta = EXT038_DESTINATION_MAP[id];
      if (!meta) return false;
      if (domainFilter && meta.domain !== domainFilter) return false;
      return role === 'ADMIN' || meta.role === role;
    });

    const stats = await withTenantTx(pool, txCtx, async (c) => {
      const whereRole =
        role === 'ADMIN' ? '' : `AND surface_role = $2 AND owner_user_id = $3::uuid`;
      const params: unknown[] =
        role === 'ADMIN' ? [principal.tenantId] : [principal.tenantId, role, principal.userId];
      const q = await c.query(
        `SELECT
           COUNT(*)::int AS record_count,
           COUNT(*) FILTER (WHERE status_code = 'PENDING_REVIEW')::int AS pending_count
         FROM atithi_product_v1.ext038_ops_records
         WHERE tenant_id = $1::uuid ${whereRole}`,
        params
      );
      const r = q.rows[0] ?? {};
      return {
        recordCount: Number(r.record_count ?? 0),
        pendingCount: Number(r.pending_count ?? 0),
      };
    });

    sendOk(res, 200, {
      source: 'PG16_LIVE',
      role,
      strictFourRolesOnly: true,
      workerFeePaise: 0,
      zeroWorkerFee: true,
      settlementChannel: 'DIRECT_BANK_DBT',
      walletAllowed: false,
      c2bProfitPaise: 0,
      liveExecutionEnabled: false,
      coveredDestinationCount: allowedDests.length,
      totalExt038Destinations: EXT038_DESTINATION_IDS.length,
      destinationIds: allowedDests,
      recordCount: stats.recordCount,
      pendingCount: stats.pendingCount,
      asOf: new Date().toISOString(),
    });
    return true;
  }

  // ── 2. GET /api/v1/ext-038/records (keyset 25/max 100) ─────────────────────
  if (subPath === 'records') {
    if (method === 'GET') {
      const kp = parseKeysetParams(parsedUrl.searchParams, RECORDS_SORT_ALLOWLIST, 'createdAt');
      if (!kp.ok) {
        sendErr(res, 400, kp.code, kp.error);
        return true;
      }

      const domainKey = parsedUrl.searchParams.get('domainKey')?.trim() ?? null;
      if (domainKey && !(EXT038_DOMAINS as readonly string[]).includes(domainKey)) {
        sendErr(res, 400, 'INVALID_DOMAIN', 'Unknown domainKey');
        return true;
      }

      const destinationId = parsedUrl.searchParams.get('destinationId')?.trim() ?? null;
      if (destinationId && !EXT038_DESTINATION_MAP[destinationId]) {
        sendErr(res, 400, 'INVALID_DESTINATION', 'Unknown EXT-038 destinationId');
        return true;
      }

      if (destinationId) {
        const destMeta = EXT038_DESTINATION_MAP[destinationId];
        if (role !== 'ADMIN' && destMeta.role !== role) {
          sendErr(res, 403, 'FORBIDDEN', `Role ${role} cannot read destination ${destinationId}`);
          return true;
        }
      }

      if (domainKey && role !== 'ADMIN') {
        const prefixRole = domainKey.split('_')[0];
        if (prefixRole !== role) {
          sendErr(res, 403, 'FORBIDDEN', `Role ${role} cannot read domain ${domainKey}`);
          return true;
        }
      }

      const requestedOwner = parsedUrl.searchParams.get('ownerUserId')?.trim().toLowerCase() ?? null;
      if (requestedOwner) {
        if (!STRICT_UUID_REGEX.test(requestedOwner)) {
          sendErr(res, 400, 'INVALID_OWNER_ID', 'ownerUserId must be a valid UUID');
          return true;
        }
        if (role !== 'ADMIN' && requestedOwner !== principal.userId) {
          sendErr(res, 403, 'CROSS_SCOPE_FORBIDDEN', `${role} may only inspect own-scope records`);
          return true;
        }
      }

      const out = await withTenantTx(pool, txCtx, async (c) => {
        const params: unknown[] = [principal.tenantId];
        const filters: string[] = ['r.tenant_id = $1::uuid'];

        if (role !== 'ADMIN') {
          params.push(role);
          filters.push(`r.surface_role = $${params.length}`);
          params.push(principal.userId);
          filters.push(`r.owner_user_id = $${params.length}::uuid`);
        } else if (requestedOwner) {
          params.push(requestedOwner);
          filters.push(`r.owner_user_id = $${params.length}::uuid`);
        }

        if (domainKey) {
          params.push(domainKey);
          filters.push(`r.domain_key = $${params.length}`);
        }
        if (destinationId) {
          params.push(destinationId);
          filters.push(`r.destination_id = $${params.length}`);
        }

        const ks = buildKeysetClause(kp.params, 'r.id', params.length + 1);
        params.push(...ks.values, kp.params.limit + 1);
        const limitIdx = params.length;

        const q = await c.query(
          `SELECT r.id, r.tenant_id, r.owner_user_id, r.actor_user_id, r.surface_role,
                  r.domain_key, r.destination_id, r.target_ref, r.status_code,
                  r.masked_tax_ref, r.summary_text, r.payload_sha256,
                  r.worker_fee_paise, r.settlement_channel, r.wallet_allowed, r.c2b_profit_paise,
                  r.created_at::text AS created_at_text
             FROM atithi_product_v1.ext038_ops_records r
            WHERE ${filters.join(' AND ')}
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
            ? encodeKeysetCursor('createdAt', String(last.created_at_text), String(last.id))
            : null;

        return {
          items: slice.map((r) => ({
            id: String(r.id).toLowerCase(),
            tenantId: String(r.tenant_id).toLowerCase(),
            ownerUserId: String(r.owner_user_id).toLowerCase(),
            actorUserId: String(r.actor_user_id).toLowerCase(),
            surfaceRole: String(r.surface_role),
            domainKey: String(r.domain_key),
            destinationId: String(r.destination_id),
            targetRef: String(r.target_ref),
            statusCode: String(r.status_code),
            maskedTaxRef: r.masked_tax_ref ? String(r.masked_tax_ref) : null,
            summaryText: String(r.summary_text),
            payloadSha256: String(r.payload_sha256),
            workerFeePaise: 0 as const,
            settlementChannel: 'DIRECT_BANK_DBT' as const,
            walletAllowed: false as const,
            c2bProfitPaise: 0 as const,
            createdAt: toIsoString(r.created_at_text),
          })),
          nextCursor,
        };
      });

      sendOk(res, 200, {
        source: 'PG16_LIVE',
        workerFeePaise: 0,
        settlementChannel: 'DIRECT_BANK_DBT',
        walletAllowed: false,
        c2bProfitPaise: 0,
        items: out.items,
        nextCursor: out.nextCursor,
        asOf: new Date().toISOString(),
      });
      return true;
    }

    if (method === 'POST') {
      const bodyRes = await readJsonBody(req);
      if (!bodyRes.ok) {
        sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
        return true;
      }

      const parsed = createRecordSchema.safeParse(bodyRes.value);
      if (!parsed.success) {
        sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid EXT-038 record payload');
        return true;
      }

      const d = parsed.data;
      if (
        (d.workerFeePaise !== undefined && d.workerFeePaise !== 0) ||
        d.walletAllowed === true ||
        (d.c2bProfitPaise !== undefined && d.c2bProfitPaise !== 0)
      ) {
        sendErr(
          res,
          422,
          'ECONOMIC_POLICY_VIOLATION',
          'Worker fee must be Rs.0, wallets are prohibited, and C2B profit must be 0'
        );
        return true;
      }

      const destMeta = EXT038_DESTINATION_MAP[d.destinationId];
      if (!destMeta) {
        sendErr(res, 400, 'INVALID_DESTINATION', 'destinationId is not in EXT-038 allowlist');
        return true;
      }
      if (role !== 'ADMIN' && destMeta.role !== role) {
        sendErr(res, 403, 'FORBIDDEN', `Role ${role} cannot write to ${d.destinationId}`);
        return true;
      }

      const targetRef = d.targetRef.trim();
      if (!TARGET_REF_REGEX.test(targetRef)) {
        sendErr(res, 400, 'INVALID_TARGET_REF', 'targetRef contains invalid characters');
        return true;
      }
      if (containsForbiddenPiiOrSecret038(targetRef)) {
        sendErr(
          res,
          400,
          'PII_OR_SECRET_FORBIDDEN',
          'targetRef must not contain raw phone, Aadhaar, PAN, email, GPS, or secret patterns'
        );
        return true;
      }

      const safeSummary = validateSafeExt038Text(d.summaryText, 'summaryText', 3);
      if (!safeSummary.ok) {
        sendErr(res, 400, safeSummary.code, safeSummary.error);
        return true;
      }

      let cleanMaskedTaxRef: string | null = null;
      if (d.maskedTaxRef) {
        const trimmedRef = d.maskedTaxRef.trim();
        if (
          !MASKED_TAX_REF_REGEX.test(trimmedRef) ||
          FORBIDDEN_ZERO_MASK_REGEX.test(trimmedRef) ||
          RAW_PAN_REGEX.test(trimmedRef)
        ) {
          sendErr(res, 400, 'INVALID_MASKED_TAX_REF', 'Invalid or disallowed maskedTaxRef format');
          return true;
        }
        cleanMaskedTaxRef = trimmedRef;
      }

      const requestedOwner = d.ownerUserId?.trim().toLowerCase() ?? principal.userId;
      if (!STRICT_UUID_REGEX.test(requestedOwner)) {
        sendErr(res, 400, 'INVALID_OWNER_ID', 'ownerUserId must be a valid UUID');
        return true;
      }
      if (role !== 'ADMIN' && requestedOwner !== principal.userId) {
        sendErr(res, 403, 'CROSS_SCOPE_FORBIDDEN', `${role} cannot write to another user scope`);
        return true;
      }

      const idemKey = d.idempotencyKey.trim();
      if (CONTROL_CHARS_REGEX.test(idemKey) || idemKey.length < 4) {
        sendErr(res, 400, 'INVALID_IDEMPOTENCY_KEY', 'Valid idempotencyKey required');
        return true;
      }
      if (containsForbiddenPiiOrSecret038(idemKey)) {
        sendErr(
          res,
          400,
          'PII_OR_SECRET_FORBIDDEN',
          'idempotencyKey must not contain raw PII or secret patterns'
        );
        return true;
      }

      const statusCode = d.statusCode ?? 'LOGGED';
      const payloadSha256 = sha256Hex(
        JSON.stringify({
          tenantId: principal.tenantId,
          ownerUserId: requestedOwner,
          destinationId: d.destinationId,
          targetRef,
          statusCode,
          summaryText: safeSummary.text,
        })
      );

      type WriteRes =
        | { kind: 'OK'; statusCode: 200 | 201; item: Record<string, unknown> }
        | { kind: 'IDEMPOTENCY_CONFLICT' };

      const out: WriteRes = await withTenantTx(pool, txCtx, async (c) => {
        const existing = await c.query(
          `SELECT id, tenant_id, owner_user_id, actor_user_id, surface_role,
                  domain_key, destination_id, target_ref, status_code, masked_tax_ref,
                  summary_text, payload_sha256, created_at::text AS created_at_text
             FROM atithi_product_v1.ext038_ops_records
            WHERE tenant_id = $1::uuid AND owner_user_id = $2::uuid AND idempotency_key = $3`,
          [principal.tenantId, requestedOwner, idemKey]
        );
        if (existing.rows.length > 0) {
          const ex = existing.rows[0];
          if (
            String(ex.destination_id) !== d.destinationId ||
            String(ex.payload_sha256) !== payloadSha256
          ) {
            return { kind: 'IDEMPOTENCY_CONFLICT' };
          }
          return {
            kind: 'OK',
            statusCode: 200,
            item: {
              id: String(ex.id).toLowerCase(),
              tenantId: String(ex.tenant_id).toLowerCase(),
              ownerUserId: String(ex.owner_user_id).toLowerCase(),
              actorUserId: String(ex.actor_user_id).toLowerCase(),
              surfaceRole: String(ex.surface_role),
              domainKey: String(ex.domain_key),
              destinationId: String(ex.destination_id),
              targetRef: String(ex.target_ref),
              statusCode: String(ex.status_code),
              maskedTaxRef: ex.masked_tax_ref ? String(ex.masked_tax_ref) : null,
              summaryText: String(ex.summary_text),
              payloadSha256: String(ex.payload_sha256),
              workerFeePaise: 0,
              settlementChannel: 'DIRECT_BANK_DBT',
              walletAllowed: false,
              c2bProfitPaise: 0,
              createdAt: toIsoString(ex.created_at_text),
            },
          };
        }

        const newId = crypto.randomUUID();
        const ins = await c.query(
          `INSERT INTO atithi_product_v1.ext038_ops_records
             (tenant_id, id, owner_user_id, actor_user_id, surface_role, domain_key,
              destination_id, target_ref, status_code, masked_tax_ref, summary_text,
              payload_sha256, worker_fee_paise, settlement_channel, wallet_allowed,
              c2b_profit_paise, idempotency_key)
           VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5, $6,
                   $7, $8, $9, $10, $11,
                   $12, 0, 'DIRECT_BANK_DBT', false,
                   0, $13)
           RETURNING id, created_at::text AS created_at_text`,
          [
            principal.tenantId,
            newId,
            requestedOwner,
            principal.userId,
            destMeta.role,
            destMeta.domain,
            d.destinationId,
            targetRef,
            statusCode,
            cleanMaskedTaxRef,
            safeSummary.text,
            payloadSha256,
            idemKey,
          ]
        );
        return {
          kind: 'OK',
          statusCode: 201,
          item: {
            id: String(ins.rows[0]?.id ?? newId).toLowerCase(),
            tenantId: principal.tenantId,
            ownerUserId: requestedOwner,
            actorUserId: principal.userId,
            surfaceRole: destMeta.role,
            domainKey: destMeta.domain,
            destinationId: d.destinationId,
            targetRef,
            statusCode,
            maskedTaxRef: cleanMaskedTaxRef,
            summaryText: safeSummary.text,
            payloadSha256,
            workerFeePaise: 0,
            settlementChannel: 'DIRECT_BANK_DBT',
            walletAllowed: false,
            c2bProfitPaise: 0,
            createdAt: toIsoString(ins.rows[0]?.created_at_text),
          },
        };
      });

      if (out.kind === 'IDEMPOTENCY_CONFLICT') {
        sendErr(res, 409, 'IDEMPOTENCY_CONFLICT', 'Idempotency key reused with different payload');
        return true;
      }
      sendOk(res, out.statusCode, { source: 'PG16_LIVE', item: out.item });
      return true;
    }

    setMethodAllowHeader(res, ['GET', 'POST']); // RFC 9110 15.5.6
    sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'GET or POST method required');
    return true;
  }

  // ── 3. GET & POST /api/v1/ext-038/proposals ────────────────────────────────
  if (subPath === 'proposals') {
    if (role !== 'ADMIN' && role !== 'BUYER') {
      sendErr(res, 403, 'FORBIDDEN', 'Only ADMIN or BUYER may access dual-control proposals');
      return true;
    }

    const buyerScope = await resolveBuyerPropertyScope(ctx, principal);
    if (!buyerScope.ok) {
      sendErr(res, buyerScope.status, buyerScope.code, buyerScope.error);
      return true;
    }

    if (method === 'GET') {
      const kp = parseKeysetParams(parsedUrl.searchParams, PROPOSALS_SORT_ALLOWLIST, 'createdAt');
      if (!kp.ok) {
        sendErr(res, 400, kp.code, kp.error);
        return true;
      }

      const domainKey = parsedUrl.searchParams.get('domainKey')?.trim() ?? null;
      if (domainKey && !(EXT038_DOMAINS as readonly string[]).includes(domainKey)) {
        sendErr(res, 400, 'INVALID_DOMAIN', 'Unknown domainKey');
        return true;
      }
      if (domainKey && role === 'BUYER' && !domainKey.startsWith('BUYER_')) {
        sendErr(res, 403, 'FORBIDDEN', 'BUYER cannot read ADMIN/AGENCY/WORKER proposals');
        return true;
      }

      const out = await withTenantTx(pool, txCtx, async (c) => {
        const params: unknown[] = [principal.tenantId];
        const filters: string[] = ['p.tenant_id = $1::uuid'];
        if (role === 'BUYER') {
          filters.push(`p.maker_role = 'BUYER'`);
          filters.push(`p.domain_key LIKE 'BUYER_%'`);
          params.push(buyerScope.propertyId);
          filters.push(`p.maker_property_id = $${params.length}::uuid`);
        }
        if (domainKey) {
          params.push(domainKey);
          filters.push(`p.domain_key = $${params.length}`);
        }

        const ks = buildKeysetClause(kp.params, 'p.id', params.length + 1);
        params.push(...ks.values, kp.params.limit + 1);
        const limitIdx = params.length;

        const q = await c.query(
          `SELECT p.id, p.tenant_id, p.maker_user_id, p.maker_role, p.maker_property_id,
                  p.domain_key, p.destination_id, p.action_code, p.target_ref,
                  p.amount_paise::text AS amount_paise_text,
                  p.worker_fee_paise, p.settlement_channel, p.reason, p.proposal_sha256,
                  p.created_at::text AS created_at_text,
                  d.decision, d.checker_user_id, d.mfa_grant_id,
                  d.created_at::text AS decided_at_text
             FROM atithi_product_v1.ext038_governance_proposals p
             LEFT JOIN atithi_product_v1.ext038_governance_decisions d
               ON d.tenant_id = p.tenant_id AND d.proposal_id = p.id
            WHERE ${filters.join(' AND ')}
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
            ? encodeKeysetCursor('createdAt', String(last.created_at_text), String(last.id))
            : null;

        return {
          items: slice.map((r) => {
            const makerId = String(r.maker_user_id).toLowerCase();
            const status = r.decision ? String(r.decision) : 'PENDING';
            return {
              id: String(r.id).toLowerCase(),
              tenantId: String(r.tenant_id).toLowerCase(),
              makerUserId: makerId,
              makerRole: String(r.maker_role),
              makerPropertyId: r.maker_property_id ? String(r.maker_property_id).toLowerCase() : null,
              domainKey: String(r.domain_key),
              destinationId: String(r.destination_id),
              actionCode: String(r.action_code),
              targetRef: String(r.target_ref),
              amountPaise: String(r.amount_paise_text ?? '0'),
              workerFeePaise: 0 as const,
              settlementChannel: 'DIRECT_BANK_DBT' as const,
              reason: String(r.reason),
              proposalSha256: String(r.proposal_sha256),
              status,
              checkerUserId: r.checker_user_id ? String(r.checker_user_id).toLowerCase() : null,
              mfaGrantId: r.mfa_grant_id ? String(r.mfa_grant_id) : null,
              decidedAt: r.decided_at_text ? toIsoString(r.decided_at_text) : null,
              createdAt: toIsoString(r.created_at_text),
              canDecide: status === 'PENDING' && makerId !== principal.userId,
              requiresMfaStepUp: role === 'ADMIN' || status === 'PENDING',
            };
          }),
          nextCursor,
        };
      });

      sendOk(res, 200, {
        source: 'PG16_LIVE',
        workerFeePaise: 0,
        items: out.items,
        nextCursor: out.nextCursor,
        asOf: new Date().toISOString(),
      });
      return true;
    }

    if (method === 'POST') {
      const bodyRes = await readJsonBody(req);
      if (!bodyRes.ok) {
        sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
        return true;
      }

      const parsed = createProposalSchema.safeParse(bodyRes.value);
      if (!parsed.success) {
        sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid proposal payload');
        return true;
      }

      const d = parsed.data;
      if (d.workerFeePaise !== undefined && d.workerFeePaise !== 0) {
        sendErr(res, 422, 'ECONOMIC_POLICY_VIOLATION', 'Worker fee must permanently be Rs.0');
        return true;
      }

      const destMeta = EXT038_DESTINATION_MAP[d.destinationId];
      if (!destMeta) {
        sendErr(res, 400, 'INVALID_DESTINATION', 'Unknown EXT-038 destinationId');
        return true;
      }
      if (role === 'BUYER' && destMeta.role !== 'BUYER') {
        sendErr(res, 403, 'FORBIDDEN', 'BUYER may only propose BUYER-domain actions');
        return true;
      }

      const allowedActions = DOMAIN_ALLOWED_ACTION_CODES[destMeta.domain] ?? [];
      if (!allowedActions.includes(d.actionCode)) {
        sendErr(
          res,
          400,
          'INVALID_ACTION_FOR_DOMAIN',
          `actionCode ${d.actionCode} is not allowed for domain ${destMeta.domain}`
        );
        return true;
      }

      const targetRef = d.targetRef.trim();
      if (!TARGET_REF_REGEX.test(targetRef)) {
        sendErr(res, 400, 'INVALID_TARGET_REF', 'Invalid targetRef format');
        return true;
      }
      if (containsForbiddenPiiOrSecret038(targetRef)) {
        sendErr(
          res,
          400,
          'PII_OR_SECRET_FORBIDDEN',
          'targetRef must not contain raw phone, Aadhaar, PAN, email, GPS, or secret patterns'
        );
        return true;
      }

      const amountPaiseStr = (d.amountPaise ?? '0').trim();
      if (!BIGINT_STR_REGEX.test(amountPaiseStr)) {
        sendErr(res, 400, 'INVALID_AMOUNT', 'amountPaise must be a non-negative integer string');
        return true;
      }

      const safeReason = validateSafeExt038Text(d.reason, 'reason', 5);
      if (!safeReason.ok) {
        sendErr(res, 400, safeReason.code, safeReason.error);
        return true;
      }

      const idemKey = d.idempotencyKey.trim();
      if (CONTROL_CHARS_REGEX.test(idemKey) || idemKey.length < 4) {
        sendErr(res, 400, 'INVALID_IDEMPOTENCY_KEY', 'Valid idempotencyKey required');
        return true;
      }
      if (containsForbiddenPiiOrSecret038(idemKey)) {
        sendErr(
          res,
          400,
          'PII_OR_SECRET_FORBIDDEN',
          'idempotencyKey must not contain raw PII or secret patterns'
        );
        return true;
      }

      const proposalSha256 = sha256Hex(
        JSON.stringify({
          tenantId: principal.tenantId,
          makerUserId: principal.userId,
          makerPropertyId: buyerScope.propertyId,
          destinationId: d.destinationId,
          actionCode: d.actionCode,
          targetRef,
          amountPaise: amountPaiseStr,
          reason: safeReason.text,
        })
      );

      type PropOut =
        | { kind: 'OK'; statusCode: 200 | 201; proposal: Record<string, unknown> }
        | { kind: 'IDEMPOTENCY_CONFLICT' };

      const out: PropOut = await withTenantTx(pool, txCtx, async (c) => {
        const existing = await c.query(
          `SELECT id, tenant_id, maker_user_id, maker_role, maker_property_id, domain_key,
                  destination_id, action_code, target_ref, amount_paise::text AS amount_paise_text,
                  reason, proposal_sha256, created_at::text AS created_at_text
             FROM atithi_product_v1.ext038_governance_proposals
            WHERE tenant_id = $1::uuid AND maker_user_id = $2::uuid AND idempotency_key = $3`,
          [principal.tenantId, principal.userId, idemKey]
        );
        if (existing.rows.length > 0) {
          const ex = existing.rows[0];
          if (String(ex.proposal_sha256) !== proposalSha256) {
            return { kind: 'IDEMPOTENCY_CONFLICT' };
          }
          return {
            kind: 'OK',
            statusCode: 200,
            proposal: {
              id: String(ex.id).toLowerCase(),
              tenantId: String(ex.tenant_id).toLowerCase(),
              makerUserId: String(ex.maker_user_id).toLowerCase(),
              makerRole: String(ex.maker_role),
              makerPropertyId: ex.maker_property_id ? String(ex.maker_property_id).toLowerCase() : null,
              domainKey: String(ex.domain_key),
              destinationId: String(ex.destination_id),
              actionCode: String(ex.action_code),
              targetRef: String(ex.target_ref),
              amountPaise: String(ex.amount_paise_text ?? '0'),
              workerFeePaise: 0,
              settlementChannel: 'DIRECT_BANK_DBT',
              reason: String(ex.reason),
              proposalSha256: String(ex.proposal_sha256),
              status: 'PENDING',
              createdAt: toIsoString(ex.created_at_text),
            },
          };
        }

        const propId = crypto.randomUUID();
        const ins = await c.query(
          `INSERT INTO atithi_product_v1.ext038_governance_proposals
             (tenant_id, id, maker_user_id, maker_role, maker_property_id, domain_key,
              destination_id, action_code, target_ref, amount_paise, worker_fee_paise,
              settlement_channel, reason, proposal_sha256, idempotency_key)
           VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5::uuid, $6,
                   $7, $8, $9, $10::bigint, 0,
                   'DIRECT_BANK_DBT', $11, $12, $13)
           RETURNING id, created_at::text AS created_at_text`,
          [
            principal.tenantId,
            propId,
            principal.userId,
            role,
            buyerScope.propertyId,
            destMeta.domain,
            d.destinationId,
            d.actionCode,
            targetRef,
            amountPaiseStr,
            safeReason.text,
            proposalSha256,
            idemKey,
          ]
        );

        return {
          kind: 'OK',
          statusCode: 201,
          proposal: {
            id: String(ins.rows[0]?.id ?? propId).toLowerCase(),
            tenantId: principal.tenantId,
            makerUserId: principal.userId,
            makerRole: role,
            makerPropertyId: buyerScope.propertyId,
            domainKey: destMeta.domain,
            destinationId: d.destinationId,
            actionCode: d.actionCode,
            targetRef,
            amountPaise: amountPaiseStr,
            workerFeePaise: 0,
            settlementChannel: 'DIRECT_BANK_DBT',
            reason: safeReason.text,
            proposalSha256,
            status: 'PENDING',
            createdAt: toIsoString(ins.rows[0]?.created_at_text),
          },
        };
      });

      if (out.kind === 'IDEMPOTENCY_CONFLICT') {
        sendErr(res, 409, 'IDEMPOTENCY_CONFLICT', 'Idempotency key reused with different proposal');
        return true;
      }

      sendOk(res, out.statusCode, { source: 'PG16_LIVE', proposal: out.proposal });
      return true;
    }

    setMethodAllowHeader(res, ['GET', 'POST']); // RFC 9110 15.5.6
    sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'GET or POST method required');
    return true;
  }

  // ── 4. POST /api/v1/ext-038/proposals/:id/decide ───────────────────────────
  const decideMatch = /^proposals\/([^/]+)\/decide$/.exec(subPath);
  if (decideMatch) {
    if (method !== 'POST') {
      setMethodAllowHeader(res, ['POST']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'POST method required');
      return true;
    }
    if (role !== 'ADMIN' && role !== 'BUYER') {
      sendErr(res, 403, 'FORBIDDEN', 'Only ADMIN or BUYER Checker may decide proposals');
      return true;
    }

    const buyerScope = await resolveBuyerPropertyScope(ctx, principal);
    if (!buyerScope.ok) {
      sendErr(res, buyerScope.status, buyerScope.code, buyerScope.error);
      return true;
    }

    const decodedId = safeDecodePathSegment(decideMatch[1]);
    if (!decodedId || !STRICT_UUID_REGEX.test(decodedId)) {
      sendErr(res, 400, 'INVALID_ID', 'Valid proposal UUID required');
      return true;
    }
    const proposalId = decodedId.toLowerCase();

    const bodyRes = await readJsonBody(req);
    if (!bodyRes.ok) {
      sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
      return true;
    }

    const parsed = decideProposalSchema.safeParse(bodyRes.value);
    if (!parsed.success) {
      sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid decision payload');
      return true;
    }

    const safeReason = validateSafeExt038Text(parsed.data.reason, 'reason', 5);
    if (!safeReason.ok) {
      sendErr(res, 400, safeReason.code, safeReason.error);
      return true;
    }

    const decision = parsed.data.decision;
    const cleanReason = safeReason.text;

    type DecideOutcome =
      | { kind: 'OK'; decisionRecord: Record<string, unknown> }
      | { kind: 'NOT_FOUND' }
      | { kind: 'FORBIDDEN_SCOPE' }
      | { kind: 'ALREADY_DECIDED' }
      | { kind: 'SELF_APPROVAL' }
      | { kind: 'MFA_ERR'; status: number; code: string; error: string };

    const outcome: DecideOutcome = await withTenantTx(pool, txCtx, async (c) => {
      const nowMs = ctx.productApiCtx.nowMs();
      const propRes = await c.query(
        `SELECT id, tenant_id, maker_user_id, maker_role, maker_property_id,
                domain_key, destination_id, action_code, target_ref
           FROM atithi_product_v1.ext038_governance_proposals
          WHERE tenant_id = $1::uuid AND id = $2::uuid
          FOR UPDATE`,
        [principal.tenantId, proposalId]
      );
      if (propRes.rows.length === 0) {
        return { kind: 'NOT_FOUND' };
      }

      const prop = propRes.rows[0];
      const makerUserId = String(prop.maker_user_id).toLowerCase();
      const domainKey = String(prop.domain_key);
      const makerPropertyId = prop.maker_property_id ? String(prop.maker_property_id).toLowerCase() : null;

      if (role === 'BUYER') {
        if (!domainKey.startsWith('BUYER_') || !makerPropertyId || makerPropertyId !== buyerScope.propertyId) {
          return { kind: 'FORBIDDEN_SCOPE' };
        }
      }

      const existingDec = await c.query(
        `SELECT id
           FROM atithi_product_v1.ext038_governance_decisions
          WHERE tenant_id = $1::uuid AND proposal_id = $2::uuid
          LIMIT 1`,
        [principal.tenantId, proposalId]
      );
      if (existingDec.rows.length > 0) {
        return { kind: 'ALREADY_DECIDED' };
      }

      // CRITICAL INVARIANT: Check Maker != Checker BEFORE consuming single-use MFA grant!
      if (makerUserId === principal.userId) {
        return { kind: 'SELF_APPROVAL' };
      }

      let mfaGrantId: string | null = null;
      if (role === 'ADMIN' || decision === 'APPROVED') {
        const mfaRes = await consumeAdminMfaStepUp(
          req,
          ctx,
          principal,
          proposalId,
          pathname,
          bodyRes.value,
          c,
          nowMs
        );
        if (!mfaRes.ok) {
          return {
            kind: 'MFA_ERR',
            status: mfaRes.status,
            code: mfaRes.code,
            error: mfaRes.error,
          };
        }
        mfaGrantId = mfaRes.mfaGrantId;
      }

      const decId = crypto.randomUUID();
      const decisionSha256 = sha256Hex(
        JSON.stringify({
          tenantId: principal.tenantId,
          proposalId,
          makerUserId,
          checkerUserId: principal.userId,
          decision,
          mfaGrantId,
        })
      );

      const ins = await c.query(
        `INSERT INTO atithi_product_v1.ext038_governance_decisions
           (tenant_id, id, proposal_id, maker_user_id, checker_user_id, checker_role,
            decision, mfa_grant_id, reason, decision_sha256)
         VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6,
                 $7, $8, $9, $10)
         RETURNING id, created_at::text AS created_at_text`,
        [
          principal.tenantId,
          decId,
          proposalId,
          makerUserId,
          principal.userId,
          role,
          decision,
          mfaGrantId,
          cleanReason,
          decisionSha256,
        ]
      );

      await c.query(
        `INSERT INTO atithi_product_v1.unified_approval_decisions
           (id, tenant_id, kind, target_id, target_version,
            maker_user_id, checker_user_id, decision, reason, mfa_grant_id)
         VALUES ($1::uuid, $2::uuid, 'EXT_038_GOVERNANCE', $3::uuid, 1,
                 $4::uuid, $5::uuid, $6, $7, $8)`,
        [
          crypto.randomUUID(),
          principal.tenantId,
          proposalId,
          makerUserId,
          principal.userId,
          decision,
          cleanReason,
          mfaGrantId,
        ]
      );

      return {
        kind: 'OK',
        decisionRecord: {
          id: String(ins.rows[0]?.id ?? decId).toLowerCase(),
          proposalId,
          makerUserId,
          checkerUserId: principal.userId,
          checkerRole: role,
          decision,
          mfaGrantId,
          decisionSha256,
          createdAt: toIsoString(ins.rows[0]?.created_at_text),
        },
      };
    });

    if (outcome.kind === 'NOT_FOUND') {
      sendErr(res, 404, 'PROPOSAL_NOT_FOUND', 'Proposal not found in tenant scope');
      return true;
    }
    if (outcome.kind === 'FORBIDDEN_SCOPE') {
      sendErr(res, 403, 'FORBIDDEN', 'Role or property scope cannot decide this proposal');
      return true;
    }
    if (outcome.kind === 'ALREADY_DECIDED') {
      sendErr(res, 409, 'ALREADY_DECIDED', 'Proposal already has a terminal decision');
      return true;
    }
    if (outcome.kind === 'SELF_APPROVAL') {
      sendErr(res, 403, 'SELF_APPROVAL_FORBIDDEN', 'Maker cannot approve or reject their own proposal');
      return true;
    }
    if (outcome.kind === 'MFA_ERR') {
      sendErr(res, outcome.status, outcome.code, outcome.error);
      return true;
    }

    sendOk(res, 200, { source: 'PG16_LIVE', decision: outcome.decisionRecord });
    return true;
  }

  // ── 5. POST /api/v1/ext-038/exports ────────────────────────────────────────
  if (subPath === 'exports') {
    if (method !== 'POST') {
      setMethodAllowHeader(res, ['POST']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'POST method required');
      return true;
    }

    const bodyRes = await readJsonBody(req);
    if (!bodyRes.ok) {
      sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
      return true;
    }

    const parsed = exportSchema.safeParse(bodyRes.value);
    if (!parsed.success) {
      sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid export request');
      return true;
    }

    const domainKey = parsed.data.domainKey ?? null;
    if (domainKey && role !== 'ADMIN' && !domainKey.startsWith(`${role}_`)) {
      sendErr(res, 403, 'FORBIDDEN', `Role ${role} cannot export domain ${domainKey}`);
      return true;
    }

    const rows = await withTenantTx(pool, txCtx, async (c) => {
      const params: unknown[] = [principal.tenantId];
      const filters: string[] = ['tenant_id = $1::uuid'];
      if (role !== 'ADMIN') {
        params.push(role);
        filters.push(`surface_role = $${params.length}`);
        params.push(principal.userId);
        filters.push(`owner_user_id = $${params.length}::uuid`);
      }
      if (domainKey) {
        params.push(domainKey);
        filters.push(`domain_key = $${params.length}`);
      }
      const q = await c.query(
        `SELECT destination_id, target_ref, status_code, summary_text, created_at::text AS created_at_text
           FROM atithi_product_v1.ext038_ops_records
          WHERE ${filters.join(' AND ')}
          ORDER BY created_at DESC, id DESC
          LIMIT 50`,
        params
      );
      return q.rows.map((r) => ({
        destinationId: String(r.destination_id),
        targetRef: String(r.target_ref),
        statusCode: String(r.status_code),
        summaryText: String(r.summary_text),
        createdAt: toIsoString(r.created_at_text),
      }));
    });

    if (parsed.data.format === 'CSV') {
      const csvText = generateFormulaSafeExt038Csv(
        rows.map((r) => ({
          destinationId: r.destinationId,
          targetRef: r.targetRef,
          statusCode: r.statusCode,
          summaryText: r.summaryText,
          workerFeePaise: 0,
          settlementChannel: 'DIRECT_BANK_DBT',
          createdAt: r.createdAt,
        }))
      );
      const artifactSha256 = sha256Hex(csvText);
      sendOk(res, 200, {
        source: 'PG16_LIVE',
        format: 'CSV',
        mimeType: 'text/csv; charset=utf-8',
        artifactSha256,
        contentBase64: Buffer.from(csvText, 'utf8').toString('base64'),
        recordCount: rows.length,
        workerFeePaise: 0,
      });
      return true;
    }

    const pdfBytes = await generateWatermarkedDraftPdf038({
      tenantId: principal.tenantId,
      actorRole: role,
      domainLabel: domainKey ?? `${role}_ALL`,
      recordCount: rows.length,
      generatedAtIso: new Date().toISOString(),
      rows,
    });
    const pdfBuf = Buffer.from(pdfBytes);
    const artifactSha256 = crypto.createHash('sha256').update(pdfBuf).digest('hex');
    sendOk(res, 200, {
      source: 'PG16_LIVE',
      format: 'DRAFT_PDF',
      mimeType: 'application/pdf',
      artifactSha256,
      contentBase64: pdfBuf.toString('base64'),
      recordCount: rows.length,
      watermarked: true,
      workerFeePaise: 0,
    });
    return true;
  }

  // ── 6. POST /api/v1/ext-038/providers/execute (honest fail-closed guard) ───
  if (subPath === 'providers/execute') {
    if (method !== 'POST') {
      setMethodAllowHeader(res, ['POST']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'POST method required');
      return true;
    }
    if (role !== 'ADMIN' && role !== 'AGENCY') {
      sendErr(res, 403, 'FORBIDDEN', 'Only ADMIN or AGENCY may inspect provider execution gates');
      return true;
    }

    const bodyRes = await readJsonBody(req);
    if (!bodyRes.ok) {
      sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
      return true;
    }

    const parsed = providerExecuteSchema.safeParse(bodyRes.value);
    if (!parsed.success) {
      sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid provider execution check payload');
      return true;
    }

    const targetRef = parsed.data.targetRef.trim();
    if (!TARGET_REF_REGEX.test(targetRef)) {
      sendErr(res, 400, 'INVALID_TARGET_REF', 'targetRef contains invalid characters');
      return true;
    }
    if (containsForbiddenPiiOrSecret038(targetRef)) {
      sendErr(
        res,
        400,
        'PII_OR_SECRET_FORBIDDEN',
        'targetRef must not contain raw phone, Aadhaar, PAN, email, GPS, or secret patterns'
      );
      return true;
    }

    const isRazorpayAction =
      parsed.data.providerAction === 'PAYOUT_BATCH_EXECUTE' ||
      parsed.data.providerAction === 'RAZORPAYX_RELEASE';

    if (isRazorpayAction && role !== 'ADMIN') {
      sendErr(res, 403, 'FORBIDDEN', 'Payout release requires ADMIN principal');
      return true;
    }

    const requiredVars = isRazorpayAction
      ? ['RAZORPAYX_KEY_ID', 'RAZORPAYX_KEY_SECRET', 'RAZORPAYX_ACCOUNT_NUMBER']
      : ['KYB_PROVIDER_API_KEY', 'KYB_WEBHOOK_SECRET'];

    const missing = requiredVars.filter((name) => !isEnvConfigured(ctx, name));
    if (missing.length > 0) {
      sendErr(
        res,
        503,
        'PROVIDER_NOT_CONFIGURED',
        'External provider credentials are not configured; ledger/proposal mode only.',
        { missingKeys: missing, liveExecutionEnabled: false }
      );
      return true;
    }

    sendErr(
      res,
      501,
      'PROVIDER_EXECUTION_DISABLED',
      'Live provider execution is explicitly disabled in this build; no fake settlements permitted.',
      { liveExecutionEnabled: false }
    );
    return true;
  }

  sendErr(res, 404, 'NOT_FOUND', `Unknown EXT-038 route: ${subPath}`);
  return true;
}
