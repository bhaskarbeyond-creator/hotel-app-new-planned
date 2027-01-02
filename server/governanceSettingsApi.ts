import { exactLegacyPaise, safeMaskedPaymentId } from './legacyMoney';
/**
 * AtithiOps V15.08 — Wave V4-08H.3-ISOLATED: Governance Settings, Evidence & Integration Health API
 *
 * Mounted under `/api/v1/governance-settings/*`:
 *   - GET  /api/v1/governance-settings/settings
 *   - GET  /api/v1/governance-settings/rbac
 *   - GET  /api/v1/governance-settings/evidence
 *   - GET  /api/v1/governance-settings/risks
 *   - GET  /api/v1/governance-settings/health
 *   - GET  /api/v1/governance-settings/webhooks
 *   - GET  /api/v1/governance-settings/messaging
 *   - GET  /api/v1/governance-settings/payments
 *   - GET  /api/v1/governance-settings/clients
 *   - GET  /api/v1/governance-settings/audit
 *   - GET  /api/v1/governance-settings/proposals
 *   - POST /api/v1/governance-settings/proposals
 *   - POST /api/v1/governance-settings/proposals/:id/decide
 *
 * Security & Compliance Invariants:
 *   - ADMIN-only across all routes (`401 UNAUTHORIZED` / `403 FORBIDDEN`).
 *   - Fail-closed `503 DB_UNAVAILABLE` when PG pool is absent/unreachable and `503 DB_ROLE_UNSAFE`
 *     when DB role has `rolsuper` or `rolbypassrls` (60s WeakMap cache).
 *   - Maker != Checker (`403 SELF_APPROVAL_FORBIDDEN`) enforced in app + DB trigger/CHECK.
 *   - Mandatory 5-minute (`<= 300s`) single-use action-bound MFA step-up (`X-MFA-Step-Up`) on
 *     `POST /proposals/:id/decide`.
 *   - `security.admin_mfa_required` is permanently locked to `'true'` and cannot be disabled (`422`).
 *   - Keyset pagination (`DEFAULT_KEYSET_LIMIT = 25`, `MAX_KEYSET_LIMIT = 100`) on list endpoints.
 *   - Honest integration configuration status (`NOT_CONFIGURED` / `CONFIGURED_UNVERIFIED`) with ZERO secret values.
 *   - NFKC + Indic-digit PII, GPS, control-char, and secret-token sanitization; Rs. 0 worker fee preserved.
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

type QueryClientLike = {
  query: QueryablePool['query'];
};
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

const GOVERNANCE_SETTINGS_PREFIX = '/api/v1/governance-settings/';
const MAX_BODY_BYTES = 16 * 1024;
const MAX_REASON_LENGTH = 240;

export const GOVERNANCE_SETTINGS_DB_ROLE_CACHE_TTL_MS = 60_000;
export const GOVERNANCE_SETTING_STEP_UP_ACTION = 'GOVERNANCE_SETTING_DECIDE' as const;
export const GOVERNANCE_SETTING_STEP_UP_TTL_SEC = STEP_UP_TTL_SEC; // 300s

export const SETTING_SCOPES = ['TENANT', 'SECURITY', 'INTEGRATION', 'COMPLIANCE', 'MESSAGING'] as const;
export type SettingScope = (typeof SETTING_SCOPES)[number];

export const CONTROL_DOMAINS = [
  'SETTINGS',
  'RBAC',
  'MFA',
  'RLS',
  'DPDP',
  'WEBHOOKS',
  'MESSAGING',
  'PAYMENTS',
  'CLIENTS',
] as const;
export type ControlDomain = (typeof CONTROL_DOMAINS)[number];

export const PROPOSAL_DECISIONS = ['APPROVED', 'REJECTED'] as const;
export type ProposalDecision = (typeof PROPOSAL_DECISIONS)[number];

export type IntegrationConfigStatus = 'NOT_CONFIGURED' | 'CONFIGURED_UNVERIFIED';

export interface GovernanceSettingBaseline {
  key: string;
  scope: SettingScope;
  defaultValue: string;
  allowedValues: readonly string[] | null;
  locked: boolean;
  lockReason: string | null;
  description: string;
}

export const GOVERNANCE_SETTING_CATALOG: readonly GovernanceSettingBaseline[] = [
  {
    key: 'security.admin_mfa_required',
    scope: 'SECURITY',
    defaultValue: 'true',
    allowedValues: ['true'],
    locked: true,
    lockReason: 'ADMIN MFA cannot be disabled.',
    description: 'Mandatory TOTP MFA and 5-minute action-bound step-up for privileged ADMIN operations.',
  },
  {
    key: 'security.session_idle_timeout_minutes',
    scope: 'SECURITY',
    defaultValue: '30',
    allowedValues: ['15', '30', '60'],
    locked: false,
    lockReason: null,
    description: 'Idle session revocation threshold for active cookie sessions (within 8h hard lifetime).',
  },
  {
    key: 'security.maker_checker_strict',
    scope: 'SECURITY',
    defaultValue: 'true',
    allowedValues: ['true'],
    locked: true,
    lockReason: 'Maker != Checker cannot be disabled.',
    description: 'Dual-control enforcement prohibiting self-approval across governance and operational queues.',
  },
  {
    key: 'compliance.dpdp_retention_days',
    scope: 'COMPLIANCE',
    defaultValue: '2555',
    allowedValues: ['1095', '1825', '2555'],
    locked: false,
    lockReason: null,
    description: 'Statutory retention horizon in days prior to erasure completion.',
  },
  {
    key: 'integration.sandbox_mode_only',
    scope: 'INTEGRATION',
    defaultValue: 'true',
    allowedValues: ['true', 'false'],
    locked: false,
    lockReason: null,
    description: 'Enforces read-only/sandbox mode for payment and payout connectors.',
  },
  {
    key: 'messaging.template_approval_required',
    scope: 'MESSAGING',
    defaultValue: 'true',
    allowedValues: ['true'],
    locked: true,
    lockReason: 'Unapproved messaging templates are always blocked.',
    description: 'Requires pre-approved EN/TE/HI templates before notification outbox enqueueing.',
  },
  {
    key: 'tenant.worker_fee_paise',
    scope: 'TENANT',
    defaultValue: '0',
    allowedValues: ['0'],
    locked: true,
    lockReason: 'Rs. 0 worker fee invariant is immutable.',
    description: 'Worker platform fee in paise — permanently locked to 0.',
  },
] as const;

const SETTING_CATALOG_BY_KEY = new Map<string, GovernanceSettingBaseline>(
  GOVERNANCE_SETTING_CATALOG.map((item) => [item.key, item])
);

export const FOUR_ROLE_RBAC_MATRIX = [
  {
    role: 'ADMIN' as const,
    tenantScoped: true,
    mfaRequired: true,
    summary: 'Tenant-scoped governance, compliance reviews, MFA step-up decisions, and integration telemetry (no cross-tenant bypass, no runtime RBAC editor).',
    capabilities: [
      'governance:settings:read',
      'governance:proposals:create',
      'governance:proposals:decide_other_maker_with_mfa',
      'governance:evidence:read',
      'governance:health:read',
      'approvals:high_risk:decide_with_mfa',
      'safety:terminal_case:decide_with_mfa',
    ],
    prohibited: [
      'self_approval',
      'disable_admin_mfa',
      'runtime_rbac_edit',
      'super_admin_break_glass',
      'cross_tenant_read_write',
    ],
  },
  {
    role: 'BUYER' as const,
    tenantScoped: true,
    mfaRequired: false,
    summary: 'Property-scoped hotel/banquet operator managing own shifts, quotes, corrections, and buyer sign-off.',
    capabilities: [
      'bookings:own_property:create_manage',
      'approvals:own_property:decide_other_maker',
      'attendance:own_property:verify',
      'safety:own_property:report',
    ],
    prohibited: [
      'governance:admin_settings',
      'worker:appeals_read',
      'cross_property_access',
      'worker_fee_charge',
    ],
  },
  {
    role: 'AGENCY' as const,
    tenantScoped: true,
    mfaRequired: false,
    summary: 'Roster-scoped staffing agency managing own verified crew, standby callouts, and agency quotes.',
    capabilities: [
      'roster:own_workers:assign',
      'standby:own_pool:manage',
      'quotes:own_agency:submit',
      'compliance:own_docs:upload',
    ],
    prohibited: [
      'governance:admin_settings',
      'worker:appeals_read',
      'other_agency_roster_access',
    ],
  },
  {
    role: 'WORKER' as const,
    tenantScoped: true,
    mfaRequired: false,
    summary: 'Assigned worker self-service: QR check-in/out, SOS trigger, appeals, and Rs. 0 fee payout tracker.',
    capabilities: [
      'shifts:assigned_only:read_clock',
      'safety:sos:trigger',
      'appeals:own:submit_read',
      'dpdp:own:request',
    ],
    prohibited: [
      'governance:admin_settings',
      'approvals:queue:read_decide',
      'platform_fees_or_wallets',
    ],
  },
] as const;

const CONTROL_CHARS_REGEX = /[\u0000-\u001F\u007F-\u009F]/;
const INVISIBLE_FORMAT_REGEX = /[\p{Cf}\u200B-\u200F\u202A-\u202E\uFEFF\u2060-\u206F]/gu;
const EXACT_GPS_PAIR_REGEX = /-?\d{1,3}\.\d{3,}\s*,\s*-?\d{1,3}\.\d{3,}/;
const SECRET_OR_TOKEN_REGEX = /\b(?:password|passwd|otp|pin|secret|bearer|token|api[_-]?key|sk_live|rzp_live)\s*[:=]/i;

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
  0x0de6, // Sinhala Lith
  0x0e50, // Thai
  0x0ed0, // Lao
  0x0f20, // Tibetan
  0x1040, // Myanmar
  0x17e0, // Khmer
  0x1810, // Mongolian
  0xff10, // Fullwidth
] as const;

const EVIDENCE_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'e.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
};

const WEBHOOK_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  receivedAt: { sqlExpr: 'w.received_at', pgType: 'timestamptz', defaultDir: 'desc' },
};

const MESSAGING_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'o.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
};

const PAYMENTS_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'p.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
};

const CLIENTS_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'c.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
};

const AUDIT_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'u.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
};

const PROPOSALS_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'p.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
};

const createProposalSchema = z.strictObject({
  settingKey: z.string().check(z.minLength(3), z.maxLength(80)),
  settingScope: z.optional(z.enum(SETTING_SCOPES)),
  proposedValue: z.string().check(z.minLength(1), z.maxLength(120)),
  reason: z.string().check(z.minLength(5), z.maxLength(MAX_REASON_LENGTH)),
  idempotencyKey: z.string().check(z.minLength(4), z.maxLength(128)),
  expiresAt: z.optional(z.nullable(z.string().check(z.minLength(10), z.maxLength(64)))),
});

const decideProposalSchema = z.strictObject({
  decision: z.enum(PROPOSAL_DECISIONS),
  reason: z.string().check(z.minLength(5), z.maxLength(MAX_REASON_LENGTH)),
});

export interface GovernanceSettingsApiContext {
  pool: QueryablePool | null;
  productApiCtx: ProductApiContext;
  txRole?: 'app_runtime';
  envLookup?: (name: string) => string | undefined;
}

interface GovernancePrincipal {
  userId: string;
  tenantId: string;
  role: ProductRole;
  sessionDigest: string;
}

const verifiedRoleCache = new WeakMap<
  QueryablePool,
  { isSafe: boolean; checkedAtMs: number }
>();

export function clearGovernanceSettingsRestrictedDbRoleCacheForPool(pool: QueryablePool): void {
  verifiedRoleCache.delete(pool);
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
      return {
        ok: false,
        status: 413,
        code: 'PAYLOAD_TOO_LARGE',
        error: 'Request body exceeds maximum size',
      };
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
    return {
      ok: false,
      status: 400,
      code: 'INVALID_JSON',
      error: 'Request body must be a JSON object',
    };
  }
  const proto = Object.getPrototypeOf(parsed);
  if (proto !== Object.prototype && proto !== null) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_JSON',
      error: 'Invalid JSON object prototype',
    };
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

function toIsoString(val: unknown): string {
  if (val instanceof Date) return Number.isNaN(val.getTime()) ? '' : val.toISOString();
  const str = String(val ?? '').trim();
  if (!str) return '';
  const ms = Date.parse(str);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : str;
}

function toIsoStringOrNull(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  const iso = toIsoString(val);
  return iso || null;
}

function foldUnicodeDigitsAndHyphens(raw: string): string {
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

export function validateSafeGovernanceText(
  raw: unknown,
  label: string = 'Reason'
): { ok: true; text: string } | { ok: false; code: string; error: string } {
  if (typeof raw !== 'string' || CONTROL_CHARS_REGEX.test(raw)) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      error: `${label} must be 5-${MAX_REASON_LENGTH} safe characters without control chars`,
    };
  }
  let safeText: string;
  try {
    safeText = assertSafeAuditReason(raw);
  } catch (err) {
    if (err instanceof ProductApiError) {
      return { ok: false, code: err.code, error: err.message };
    }
    return { ok: false, code: 'PII_FORBIDDEN', error: `${label} cannot include raw PII or secrets` };
  }
  const normalized = foldUnicodeDigitsAndHyphens(safeText);
  if (
    safeText.length < 5 ||
    safeText.length > MAX_REASON_LENGTH ||
    CONTROL_CHARS_REGEX.test(safeText) ||
    CONTROL_CHARS_REGEX.test(normalized) ||
    EXACT_GPS_PAIR_REGEX.test(normalized) ||
    SECRET_OR_TOKEN_REGEX.test(normalized)
  ) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      error: `${label} cannot contain control chars, GPS coordinates, or secret tokens`,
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
  ctx: GovernanceSettingsApiContext
): Promise<GovernancePrincipal | null> {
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
    sendErr(res, 403, 'FORBIDDEN', 'ADMIN role required for governance settings');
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
  if (
    cached &&
    cached.isSafe &&
    nowMs - cached.checkedAtMs < GOVERNANCE_SETTINGS_DB_ROLE_CACHE_TTL_MS
  ) {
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
        console.error('[governanceSettings] transaction failed code=' + (/^[A-Za-z0-9_]{1,32}$/.test(failCode) ? failCode : 'UNKNOWN'));
        try {
          await client.query('ROLLBACK');
        } catch (rbErr) {
          const rbCode =
            typeof rbErr === 'object' && rbErr !== null && 'code' in rbErr
              ? String((rbErr as { code?: unknown }).code)
              : '';
          console.error('[governanceSettings] rollback failed code=' + (/^[A-Za-z0-9_]{1,32}$/.test(rbCode) ? rbCode : 'UNKNOWN'));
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
  ctx: GovernanceSettingsApiContext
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

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function isEnvConfigured(ctx: GovernanceSettingsApiContext, name: string): boolean {
  const raw = ctx.envLookup ? ctx.envLookup(name) : process.env[name];
  return typeof raw === 'string' && raw.trim().length > 0;
}

function summarizeProviderHealth(
  ctx: GovernanceSettingsApiContext,
  envNames: readonly string[]
): {
  status: IntegrationConfigStatus;
  configuredCount: number;
  requiredCount: number;
  checks: Record<string, boolean>;
} {
  const checks: Record<string, boolean> = {};
  let configuredCount = 0;
  for (const name of envNames) {
    const present = isEnvConfigured(ctx, name);
    checks[name] = present;
    if (present) configuredCount += 1;
  }
  const status: IntegrationConfigStatus =
    configuredCount > 0 ? 'CONFIGURED_UNVERIFIED' : 'NOT_CONFIGURED';
  return {
    status,
    configuredCount,
    requiredCount: envNames.length,
    checks,
  };
}

class GovernanceRollbackSignal extends Error {
  readonly outcome: unknown;
  constructor(outcome: unknown, label: string) {
    super(label);
    this.outcome = outcome;
  }
}

async function consumeMfaStepUpUnconditional(
  req: IncomingMessage,
  ctx: GovernanceSettingsApiContext,
  principal: GovernancePrincipal,
  proposalId: string,
  pathname: string,
  body: Record<string, unknown>,
  txClient: QueryClientLike,
  nowMs: number
): Promise<
  | { ok: true; mfaGrantId: string }
  | { ok: false; status: number; code: string; error: string }
> {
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
      error: `5-minute (<= ${GOVERNANCE_SETTING_STEP_UP_TTL_SEC}s) single-use action-bound MFA step-up grant is required.`,
    };
  }

  try {
    const mfaService = getOrInitAdminMfaService(ctx.productApiCtx);
    const intentDigest = buildStepUpIntentDigest({
      tenantId: principal.tenantId,
      userId: principal.userId,
      action: GOVERNANCE_SETTING_STEP_UP_ACTION,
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

export async function handleGovernanceSettingsRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: GovernanceSettingsApiContext
): Promise<boolean> {
  const parsedUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
  const pathname = parsedUrl.pathname;
  if (!pathname.startsWith(GOVERNANCE_SETTINGS_PREFIX)) {
    return false;
  }

  const subPath = pathname.slice(GOVERNANCE_SETTINGS_PREFIX.length);
  const method = (req.method ?? 'GET').toUpperCase();

  const principal = await resolveAdminPrincipal(req, res, ctx);
  if (!principal) return true;

  const pool = await requireSafePool(res, ctx);
  if (!pool) return true;

  const txOpts = { tenantId: principal.tenantId, role: ctx.txRole };

  // Legacy GM25 compatibility read. Immutable values are code policy, not fabricated settings.
  if (subPath === 'current') {
    if (method === 'PATCH') {
      sendErr(res, 409, 'MAKER_CHECKER_PROPOSAL_REQUIRED', 'Use a supported governance proposal and independent approval; direct maintenance mutation is not permitted.');
      return true;
    }
    if (method !== 'GET') {
      setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'GET method required');
      return true;
    }
    const snapshot=await withTenantTx(pool,txOpts,async c=>{
      const q=await c.query("SELECT clock_timestamp() AS observed_at, max(created_at) FILTER (WHERE event_kind='PROPOSAL_APPROVED') AS last_approved FROM atithi_product_v1.governance_evidence_events");
      return {tenantId:principal.tenantId,offlineQrTtlMinutes:15,makerCheckerMandatory:true,updatedAt:(q.rows[0].last_approved??q.rows[0].observed_at).toISOString()};
    });
    sendOk(res,200,snapshot);return true;
  }
  // ── 1. GET /api/v1/governance-settings/settings ────────────────────────────
  if (subPath === 'settings') {
    if (method !== 'GET') {
      setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'GET method required');
      return true;
    }

    const out = await withTenantTx(pool, txOpts, async (c) => {
      const approvedRes = await c.query(
        `SELECT DISTINCT ON (setting_key)
                setting_key, applied_value, actor_user_id, created_at::text AS created_at_text
           FROM atithi_product_v1.governance_evidence_events
          WHERE tenant_id = $1::uuid
            AND event_kind = 'PROPOSAL_APPROVED'
            AND setting_key IS NOT NULL
          ORDER BY setting_key ASC, created_at DESC, id DESC`,
        [principal.tenantId]
      );

      const pendingCountRes = await c.query(
        `SELECT COUNT(*)::int AS cnt
           FROM atithi_product_v1.governance_setting_proposals p
          WHERE p.tenant_id = $1::uuid
            AND NOT EXISTS (
              SELECT 1
                FROM atithi_product_v1.governance_evidence_events e
               WHERE e.tenant_id = p.tenant_id
                 AND e.proposal_id = p.id
                 AND e.event_kind IN ('PROPOSAL_APPROVED', 'PROPOSAL_REJECTED')
            )`,
        [principal.tenantId]
      );

      const overrides = new Map<
        string,
        { value: string; updatedAt: string | null; updatedByUserId: string | null }
      >();
      for (const row of approvedRes.rows) {
        const key = String(row.setting_key);
        const catalogItem = SETTING_CATALOG_BY_KEY.get(key);
        if (catalogItem?.locked) {
          // Defense-in-depth: locked controls never yield to external overrides.
          continue;
        }
        overrides.set(key, {
          value: String(row.applied_value),
          updatedAt: toIsoStringOrNull(row.created_at_text),
          updatedByUserId: String(row.actor_user_id).toLowerCase(),
        });
      }

      const settings = GOVERNANCE_SETTING_CATALOG.map((item) => {
        const ov = overrides.get(item.key);
        const value = item.locked ? item.defaultValue : ov?.value ?? item.defaultValue;
        return {
          key: item.key,
          scope: item.scope,
          value,
          defaultValue: item.defaultValue,
          allowedValues: item.allowedValues,
          locked: item.locked,
          lockReason: item.lockReason,
          description: item.description,
          updatedAt: ov?.updatedAt ?? null,
          updatedByUserId: ov?.updatedByUserId ?? null,
        };
      });

      return {
        settings,
        pendingProposalsCount: Number(pendingCountRes.rows[0]?.cnt ?? 0),
      };
    });

    sendOk(res, 200, {
      source: 'PG16_LIVE',
      adminMfaLockedOn: true,
      workerFeePaise: 0,
      zeroWorkerFee: true,
      settings: out.settings,
      pendingProposalsCount: out.pendingProposalsCount,
      asOf: new Date().toISOString(),
    });
    return true;
  }

  // ── 2. GET /api/v1/governance-settings/rbac ────────────────────────────────
  if (subPath === 'rbac') {
    if (method !== 'GET') {
      setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'GET method required');
      return true;
    }

    const roleCounts = await withTenantTx(pool, txOpts, async (c) => {
      const q = await c.query(
        `SELECT role_code, COUNT(*)::int AS active_contexts
           FROM atithi_product_v1.tenant_role_contexts
          WHERE tenant_id = $1::uuid
            AND is_active = true
          GROUP BY role_code
          ORDER BY role_code ASC`,
        [principal.tenantId]
      );
      const counts: Record<string, number> = {
        ADMIN: 0,
        BUYER: 0,
        AGENCY: 0,
        WORKER: 0,
      };
      for (const row of q.rows) {
        const code = String(row.role_code);
        if (code in counts) {
          counts[code] = Number(row.active_contexts ?? 0);
        }
      }
      return counts;
    });

    sendOk(res, 200, {
      source: 'PG16_LIVE',
      runtimeRbacEditorEnabled: false,
      superAdminEnabled: false,
      strictFourRolesOnly: true,
      roles: FOUR_ROLE_RBAC_MATRIX.map((r) => ({
        ...r,
        activeContextCount: roleCounts[r.role] ?? 0,
      })),
      asOf: new Date().toISOString(),
    });
    return true;
  }

  // ── 3. GET /api/v1/governance-settings/evidence (keyset 25/max 100) ────────
  if (subPath === 'evidence') {
    if (method !== 'GET') {
      setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'GET method required');
      return true;
    }

    const kp = parseKeysetParams(parsedUrl.searchParams, EVIDENCE_SORT_ALLOWLIST, 'createdAt');
    if (!kp.ok) {
      sendErr(res, 400, kp.code, kp.error);
      return true;
    }

    const rawDomain = parsedUrl.searchParams.get('controlDomain')?.trim().toUpperCase() || null;
    if (rawDomain && !(CONTROL_DOMAINS as readonly string[]).includes(rawDomain)) {
      sendErr(res, 400, 'INVALID_DOMAIN', 'Unsupported controlDomain filter');
      return true;
    }

    const out = await withTenantTx(pool, txOpts, async (c) => {
      const params: unknown[] = [principal.tenantId, rawDomain];
      const ks = buildKeysetClause(kp.params, 'e.id', params.length + 1);
      params.push(...ks.values, kp.params.limit + 1);
      const limitIdx = params.length;

      const q = await c.query(
        `SELECT e.id, e.tenant_id, e.proposal_id, e.proposer_user_id, e.actor_user_id,
                e.event_kind, e.control_domain, e.control_ref, e.setting_key,
                e.applied_value, e.evidence_sha256, e.reason, e.mfa_grant_id,
                e.created_at::text AS created_at_text
           FROM atithi_product_v1.governance_evidence_events e
          WHERE e.tenant_id = $1::uuid
            AND ($2::text IS NULL OR e.control_domain = $2::text)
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
          proposalId: r.proposal_id ? String(r.proposal_id).toLowerCase() : null,
          proposerUserId: r.proposer_user_id ? String(r.proposer_user_id).toLowerCase() : null,
          actorUserId: String(r.actor_user_id).toLowerCase(),
          eventKind: String(r.event_kind),
          controlDomain: String(r.control_domain),
          controlRef: String(r.control_ref),
          settingKey: r.setting_key ? String(r.setting_key) : null,
          appliedValue: r.applied_value !== null && r.applied_value !== undefined ? String(r.applied_value) : null,
          evidenceSha256: String(r.evidence_sha256),
          reason: String(r.reason),
          mfaGrantId: r.mfa_grant_id ? String(r.mfa_grant_id) : null,
          createdAt: toIsoString(r.created_at_text),
        })),
        nextCursor,
      };
    });

    sendOk(res, 200, {
      source: 'PG16_LIVE',
      items: out.items,
      nextCursor: out.nextCursor,
      asOf: new Date().toISOString(),
    });
    return true;
  }

  // ── 4. GET /api/v1/governance-settings/risks ───────────────────────────────
  if (subPath === 'risks') {
    if (method !== 'GET') {
      setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'GET method required');
      return true;
    }

    const out = await withTenantTx(pool, txOpts, async (c) => {
      const q = await c.query(
        `SELECT
           (SELECT COUNT(*)::int FROM atithi_product_v1.governance_setting_proposals p
             WHERE p.tenant_id = $1::uuid
               AND NOT EXISTS (
                 SELECT 1 FROM atithi_product_v1.governance_evidence_events e
                  WHERE e.tenant_id = p.tenant_id AND e.proposal_id = p.id
                    AND e.event_kind IN ('PROPOSAL_APPROVED', 'PROPOSAL_REJECTED')
               )) AS pending_setting_proposals,
           (SELECT COUNT(*)::int FROM atithi_product_v1.dpdp_requests d
             WHERE d.tenant_id = $1::uuid
               AND d.status IN ('BLOCKED_LEGAL_HOLD', 'BLOCKED_RETENTION')) AS blocked_dpdp_requests,
           (SELECT COUNT(*)::int FROM atithi_product_v1.provider_webhook_latest_status w
             WHERE w.tenant_id = $1::uuid
               AND w.latest_status IN ('RETRY_WAIT', 'DEAD_LETTER')) AS webhook_failures,
           (SELECT COUNT(*)::int FROM atithi_product_v1.notification_outbox o
             WHERE o.tenant_id = $1::uuid
               AND o.status IN ('DEAD_LETTER', 'FAILED')) AS outbox_failures,
           (SELECT COUNT(*)::int FROM atithi_product_v1.admin_mfa m
             WHERE m.tenant_id = $1::uuid
               AND m.locked_until IS NOT NULL AND m.locked_until > now()) AS locked_admin_mfa,
           (SELECT COUNT(*)::int FROM atithi_product_v1.client_error_reports cr
             WHERE cr.tenant_id = $1::uuid) AS client_error_count`,
        [principal.tenantId]
      );
      const r = q.rows[0] ?? {};
      const pendingProposals = Number(r.pending_setting_proposals ?? 0);
      const blockedDpdp = Number(r.blocked_dpdp_requests ?? 0);
      const webhookFailures = Number(r.webhook_failures ?? 0);
      const outboxFailures = Number(r.outbox_failures ?? 0);
      const lockedAdminMfa = Number(r.locked_admin_mfa ?? 0);
      const clientErrorCount = Number(r.client_error_count ?? 0);

      return [
        {
          id: 'RISK-MFA-LOCKOUT',
          domain: 'MFA',
          severity: lockedAdminMfa > 0 ? 'HIGH' : 'LOW',
          status: lockedAdminMfa > 0 ? 'ATTENTION_REQUIRED' : 'CLEAR',
          observedCount: lockedAdminMfa,
          summary: 'Admin TOTP MFA lockouts currently active after 5 consecutive failed attempts.',
        },
        {
          id: 'RISK-WEBHOOK-DELIVERY',
          domain: 'WEBHOOKS',
          severity: webhookFailures > 0 ? 'HIGH' : 'LOW',
          status: webhookFailures > 0 ? 'ATTENTION_REQUIRED' : 'CLEAR',
          observedCount: webhookFailures,
          summary: 'Provider webhook events in RETRY_WAIT or DEAD_LETTER status.',
        },
        {
          id: 'RISK-OUTBOX-DEADLETTER',
          domain: 'MESSAGING',
          severity: outboxFailures > 0 ? 'MEDIUM' : 'LOW',
          status: outboxFailures > 0 ? 'ATTENTION_REQUIRED' : 'CLEAR',
          observedCount: outboxFailures,
          summary: 'Notification outbox dispatches in FAILED or DEAD_LETTER state.',
        },
        {
          id: 'RISK-DPDP-HOLDS',
          domain: 'DPDP',
          severity: blockedDpdp > 0 ? 'MEDIUM' : 'LOW',
          status: blockedDpdp > 0 ? 'HOLD_ACTIVE' : 'CLEAR',
          observedCount: blockedDpdp,
          summary: 'DPDP Rule 14 requests blocked by legal hold or statutory retention window.',
        },
        {
          id: 'RISK-PENDING-SETTINGS',
          domain: 'SETTINGS',
          severity: pendingProposals > 0 ? 'MEDIUM' : 'LOW',
          status: pendingProposals > 0 ? 'AWAITING_CHECKER' : 'CLEAR',
          observedCount: pendingProposals,
          summary: 'Governance setting proposals awaiting second-admin MFA-verified decision.',
        },
        {
          id: 'RISK-CLIENT-ERRORS',
          domain: 'CLIENTS',
          severity: clientErrorCount >= 10 ? 'MEDIUM' : 'LOW',
          status: clientErrorCount >= 10 ? 'ELEVATED' : 'NORMAL',
          observedCount: clientErrorCount,
          summary: 'Scrubbed client runtime error reports recorded for tenant.',
        },
      ];
    });

    sendOk(res, 200, {
      source: 'PG16_LIVE',
      items: out,
      asOf: new Date().toISOString(),
    });
    return true;
  }

  // ── 5. GET /api/v1/governance-settings/health ──────────────────────────────
  if (subPath === 'health') {
    if (method !== 'GET') {
      setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'GET method required');
      return true;
    }

    const dbMetrics = await withTenantTx(pool, txOpts, async (c) => {
      const q = await c.query(
        `SELECT
           (SELECT COUNT(*)::int FROM atithi_product_v1.provider_webhook_events WHERE tenant_id = $1::uuid) AS webhook_events,
           (SELECT COUNT(*)::int FROM atithi_product_v1.notification_outbox WHERE tenant_id = $1::uuid) AS outbox_total,
           (SELECT COUNT(*)::int FROM atithi_product_v1.worker_payout_trackers WHERE tenant_id = $1::uuid) AS payout_trackers,
           (SELECT COUNT(*)::int FROM atithi_product_v1.client_error_reports WHERE tenant_id = $1::uuid) AS client_errors`,
        [principal.tenantId]
      );
      return q.rows[0] ?? {};
    });

    const razorpay = summarizeProviderHealth(ctx, [
      'RAZORPAY_KEY_ID',
      'RAZORPAY_KEY_SECRET',
      'RAZORPAY_WEBHOOK_SECRET',
      'RAZORPAY_PAYMENTS_WEBHOOK_SECRET',
    ]);
    const razorpayX = summarizeProviderHealth(ctx, [
      'RAZORPAYX_KEY_ID',
      'RAZORPAYX_KEY_SECRET',
      'RAZORPAYX_ACCOUNT_NUMBER',
    ]);
    const whatsapp = summarizeProviderHealth(ctx, [
      'WHATSAPP_ACCESS_TOKEN',
      'WHATSAPP_WEBHOOK_VERIFY_TOKEN',
      'WHATSAPP_APP_SECRET',
    ]);
    const cashfree = summarizeProviderHealth(ctx, [
      'CASHFREE_APP_ID',
      'CASHFREE_SECRET_KEY',
      'CASHFREE_WEBHOOK_SECRET',
    ]);

    sendOk(res, 200, {
      source: 'PG16_LIVE',
      db: {
        status: 'REACHABLE_RESTRICTED_ROLE',
        forceRlsEnforced: true,
        restrictedRoleVerified: true,
        webhookEventsCount: Number(dbMetrics.webhook_events ?? 0),
        outboxTotalCount: Number(dbMetrics.outbox_total ?? 0),
        payoutTrackersCount: Number(dbMetrics.payout_trackers ?? 0),
        clientErrorsCount: Number(dbMetrics.client_errors ?? 0),
      },
      integrations: [
        { provider: 'RAZORPAY', category: 'PAYMENTS', ...razorpay, liveVerificationExecuted: false },
        { provider: 'RAZORPAYX', category: 'PAYOUTS', ...razorpayX, liveVerificationExecuted: false },
        { provider: 'WHATSAPP', category: 'MESSAGING', ...whatsapp, liveVerificationExecuted: false },
        { provider: 'CASHFREE', category: 'PAYMENTS', ...cashfree, liveVerificationExecuted: false },
      ],
      rawSecretsExposed: false,
      asOf: new Date().toISOString(),
    });
    return true;
  }

  // ── 6. GET /api/v1/governance-settings/webhooks (keyset 25/max 100) ────────
  if (subPath === 'webhooks') {
    if (method !== 'GET') {
      setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'GET method required');
      return true;
    }

    const kp = parseKeysetParams(parsedUrl.searchParams, WEBHOOK_SORT_ALLOWLIST, 'receivedAt');
    if (!kp.ok) {
      sendErr(res, 400, kp.code, kp.error);
      return true;
    }

    const out = await withTenantTx(pool, txOpts, async (c) => {
      const params: unknown[] = [principal.tenantId];
      const ks = buildKeysetClause(kp.params, 'w.event_id', params.length + 1);
      params.push(...ks.values, kp.params.limit + 1);
      const limitIdx = params.length;

      const q = await c.query(
        `SELECT w.event_id AS id, w.provider, w.account_hash, w.event_key, w.event_type,
                w.payload_sha256, w.signature_verified, w.received_at::text AS received_at_text,
                w.latest_attempt_no, w.latest_status, w.latest_reason_code,
                w.next_attempt_at::text AS next_attempt_at_text,
                w.latest_attempt_at::text AS latest_attempt_at_text
           FROM atithi_product_v1.provider_webhook_latest_status w
          WHERE w.tenant_id = $1::uuid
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
          ? encodeKeysetCursor('receivedAt', String(last.received_at_text), String(last.id))
          : null;

      return {
        items: slice.map((r) => ({
          id: String(r.id).toLowerCase(),
          provider: String(r.provider),
          accountHash: String(r.account_hash),
          eventKey: String(r.event_key),
          eventType: String(r.event_type),
          payloadSha256: String(r.payload_sha256),
          signatureVerified: Boolean(r.signature_verified),
          latestAttemptNo: Number(r.latest_attempt_no ?? 0),
          latestStatus: String(r.latest_status ?? 'PENDING'),
          latestReasonCode: r.latest_reason_code ? String(r.latest_reason_code) : null,
          nextAttemptAt: toIsoStringOrNull(r.next_attempt_at_text),
          latestAttemptAt: toIsoStringOrNull(r.latest_attempt_at_text),
          receivedAt: toIsoString(r.received_at_text),
        })),
        nextCursor,
      };
    });

    sendOk(res, 200, {
      source: 'PG16_LIVE',
      rawPayloadsStored: false,
      items: out.items,
      nextCursor: out.nextCursor,
      asOf: new Date().toISOString(),
    });
    return true;
  }

  // ── 7. GET /api/v1/governance-settings/messaging (keyset 25/max 100) ───────
  if (subPath === 'messaging') {
    if (method !== 'GET') {
      setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'GET method required');
      return true;
    }

    const kp = parseKeysetParams(parsedUrl.searchParams, MESSAGING_SORT_ALLOWLIST, 'createdAt');
    if (!kp.ok) {
      sendErr(res, 400, kp.code, kp.error);
      return true;
    }

    const whatsappSummary = summarizeProviderHealth(ctx, [
      'WHATSAPP_ACCESS_TOKEN',
      'WHATSAPP_WEBHOOK_VERIFY_TOKEN',
      'WHATSAPP_APP_SECRET',
    ]);

    const out = await withTenantTx(pool, txOpts, async (c) => {
      const statsRes = await c.query(
        `SELECT
           (SELECT COUNT(*)::int FROM atithi_product_v1.notification_templates WHERE tenant_id = $1::uuid) AS total_templates,
           (SELECT COUNT(*)::int FROM atithi_product_v1.notification_templates WHERE tenant_id = $1::uuid AND approved = true) AS approved_templates,
           (SELECT COUNT(*)::int FROM atithi_product_v1.notification_outbox WHERE tenant_id = $1::uuid AND status = 'PENDING') AS pending_count,
           (SELECT COUNT(*)::int FROM atithi_product_v1.notification_outbox WHERE tenant_id = $1::uuid AND status IN ('DEAD_LETTER', 'FAILED')) AS failed_count`,
        [principal.tenantId]
      );

      const params: unknown[] = [principal.tenantId];
      const ks = buildKeysetClause(kp.params, 'o.id', params.length + 1);
      params.push(...ks.values, kp.params.limit + 1);
      const limitIdx = params.length;

      const q = await c.query(
        `SELECT o.id, o.template_key, o.purpose, o.locale, o.status,
                o.attempts, o.max_attempts, o.next_attempt_at::text AS next_attempt_at_text,
                o.created_at::text AS created_at_text
           FROM atithi_product_v1.notification_outbox o
          WHERE o.tenant_id = $1::uuid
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

      const sr = statsRes.rows[0] ?? {};
      return {
        summary: {
          whatsappStatus: whatsappSummary.status,
          totalTemplates: Number(sr.total_templates ?? 0),
          approvedTemplates: Number(sr.approved_templates ?? 0),
          pendingOutboxCount: Number(sr.pending_count ?? 0),
          failedOutboxCount: Number(sr.failed_count ?? 0),
        },
        items: slice.map((r) => ({
          id: String(r.id).toLowerCase(),
          templateKey: String(r.template_key),
          purpose: String(r.purpose),
          locale: String(r.locale),
          status: String(r.status),
          attempts: Number(r.attempts ?? 0),
          maxAttempts: Number(r.max_attempts ?? 3),
          nextAttemptAt: toIsoStringOrNull(r.next_attempt_at_text),
          createdAt: toIsoString(r.created_at_text),
        })),
        nextCursor,
      };
    });

    sendOk(res, 200, {
      source: 'PG16_LIVE',
      summary: out.summary,
      items: out.items,
      nextCursor: out.nextCursor,
      asOf: new Date().toISOString(),
    });
    return true;
  }

  // ── 8. GET /api/v1/governance-settings/payments (keyset 25/max 100) ────────
  if (subPath === 'payments') {
    if (method !== 'GET') {
      setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'GET method required');
      return true;
    }

    const kp = parseKeysetParams(parsedUrl.searchParams, PAYMENTS_SORT_ALLOWLIST, 'createdAt');
    if (!kp.ok) {
      sendErr(res, 400, kp.code, kp.error);
      return true;
    }

    const razorpay = summarizeProviderHealth(ctx, ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET']);
    const razorpayX = summarizeProviderHealth(ctx, [
      'RAZORPAYX_KEY_ID',
      'RAZORPAYX_KEY_SECRET',
      'RAZORPAYX_ACCOUNT_NUMBER',
    ]);

    const out = await withTenantTx(pool, txOpts, async (c) => {
      const params: unknown[] = [principal.tenantId];
      const ks = buildKeysetClause(kp.params, 'p.id', params.length + 1);
      params.push(...ks.values, kp.params.limit + 1);
      const limitIdx = params.length;

      const q = await c.query(
        `SELECT p.id, p.worker_id, p.bank_account_masked, p.upi_handle_masked,
                p.gross_amount_paise, p.worker_fee_paise, p.status, p.utr_masked,
                p.created_at::text AS created_at_text
           FROM atithi_product_v1.worker_payout_trackers p
          WHERE p.tenant_id = $1::uuid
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
          workerId: String(r.worker_id).toLowerCase(),
          bankAccountMasked: String(r.bank_account_masked),
          upiHandleMasked: safeMaskedPaymentId(r.upi_handle_masked),
          grossAmountPaise: exactLegacyPaise(r.gross_amount_paise),
          workerFeePaise: 0 as const,
          status: String(r.status),
          utrMasked: safeMaskedPaymentId(r.utr_masked),
          createdAt: toIsoString(r.created_at_text),
        })),
        nextCursor,
      };
    });

    sendOk(res, 200, {
      source: 'PG16_LIVE',
      liveSettlementEnabled: false,
      workerFeePaise: 0,
      razorpayStatus: razorpay.status,
      razorpayXStatus: razorpayX.status,
      items: out.items,
      nextCursor: out.nextCursor,
      asOf: new Date().toISOString(),
    });
    return true;
  }

  // ── 9. GET /api/v1/governance-settings/clients (keyset 25/max 100) ─────────
  if (subPath === 'clients') {
    if (method !== 'GET') {
      setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'GET method required');
      return true;
    }

    const kp = parseKeysetParams(parsedUrl.searchParams, CLIENTS_SORT_ALLOWLIST, 'createdAt');
    if (!kp.ok) {
      sendErr(res, 400, kp.code, kp.error);
      return true;
    }

    const out = await withTenantTx(pool, txOpts, async (c) => {
      const sessRes = await c.query(
        `SELECT role_code, COUNT(*)::int AS active_sessions
           FROM atithi_product_v1.auth_sessions_meta
          WHERE tenant_id = $1::uuid
            AND revoked_at IS NULL
            AND expires_at > now()
          GROUP BY role_code
          ORDER BY role_code ASC`,
        [principal.tenantId]
      );

      const params: unknown[] = [principal.tenantId];
      const ks = buildKeysetClause(kp.params, 'c.id', params.length + 1);
      params.push(...ks.values, kp.params.limit + 1);
      const limitIdx = params.length;

      const q = await c.query(
        `SELECT c.id, c.error_ref, c.route_key, c.error_code, c.scrubbed_message,
                c.user_agent_family, c.created_at::text AS created_at_text
           FROM atithi_product_v1.client_error_reports c
          WHERE c.tenant_id = $1::uuid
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
        activeSessionsByRole: sessRes.rows.map((sr) => ({
          roleCode: String(sr.role_code),
          activeSessions: Number(sr.active_sessions ?? 0),
        })),
        items: slice.map((r) => ({
          id: String(r.id).toLowerCase(),
          errorRef: String(r.error_ref),
          routeKey: String(r.route_key),
          errorCode: String(r.error_code),
          scrubbedMessage: String(r.scrubbed_message),
          userAgentFamily: String(r.user_agent_family),
          createdAt: toIsoString(r.created_at_text),
        })),
        nextCursor,
      };
    });

    sendOk(res, 200, {
      source: 'PG16_LIVE',
      activeSessionsByRole: out.activeSessionsByRole,
      items: out.items,
      nextCursor: out.nextCursor,
      asOf: new Date().toISOString(),
    });
    return true;
  }

  // ── 10. GET /api/v1/governance-settings/audit (keyset 25/max 100) ──────────
  if (subPath === 'audit') {
    if (method !== 'GET') {
      setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'GET method required');
      return true;
    }

    const kp = parseKeysetParams(parsedUrl.searchParams, AUDIT_SORT_ALLOWLIST, 'createdAt');
    if (!kp.ok) {
      sendErr(res, 400, kp.code, kp.error);
      return true;
    }

    const rawKind = parsedUrl.searchParams.get('kind')?.trim().toUpperCase() || null;
    const allowedAuditKinds = new Set([
      'BOOKING_CORRECTION',
      'TENANT_FEATURE_FLAG',
      'POLICY_APPROVAL',
      'AGENCY_COMPLIANCE_DOC',
      'DISPUTE_RESOLUTION',
      'WORKER_SWAP',
      'SHIFT_QUOTE',
      'GOVERNANCE_SETTING',
    ]);
    if (rawKind && !allowedAuditKinds.has(rawKind)) {
      sendErr(res, 400, 'INVALID_KIND', 'Unsupported approval audit kind');
      return true;
    }

    const out = await withTenantTx(pool, txOpts, async (c) => {
      const params: unknown[] = [principal.tenantId, rawKind];
      const ks = buildKeysetClause(kp.params, 'u.id', params.length + 1);
      params.push(...ks.values, kp.params.limit + 1);
      const limitIdx = params.length;

      const q = await c.query(
        `SELECT u.id, u.tenant_id, u.kind, u.target_id, u.target_version,
                u.maker_user_id, u.checker_user_id, u.decision, u.reason,
                u.mfa_grant_id, u.created_at::text AS created_at_text
           FROM atithi_product_v1.unified_approval_decisions u
          WHERE u.tenant_id = $1::uuid
            AND ($2::text IS NULL OR u.kind = $2::text)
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
          kind: String(r.kind),
          targetId: String(r.target_id).toLowerCase(),
          targetVersion: Number(r.target_version ?? 1),
          makerUserId: String(r.maker_user_id).toLowerCase(),
          checkerUserId: String(r.checker_user_id).toLowerCase(),
          decision: String(r.decision),
          reason: String(r.reason),
          mfaGrantId: r.mfa_grant_id ? String(r.mfa_grant_id) : null,
          createdAt: toIsoString(r.created_at_text),
        })),
        nextCursor,
      };
    });

    sendOk(res, 200, {
      source: 'PG16_LIVE',
      items: out.items,
      nextCursor: out.nextCursor,
      asOf: new Date().toISOString(),
    });
    return true;
  }

  // ── 11. GET /api/v1/governance-settings/proposals (keyset 25/max 100) ──────
  if (subPath === 'proposals' && method === 'GET') {
    const kp = parseKeysetParams(parsedUrl.searchParams, PROPOSALS_SORT_ALLOWLIST, 'createdAt');
    if (!kp.ok) {
      sendErr(res, 400, kp.code, kp.error);
      return true;
    }

    const rawStatus = parsedUrl.searchParams.get('status')?.trim().toUpperCase() || null;
    if (rawStatus && rawStatus !== 'PENDING' && rawStatus !== 'APPROVED' && rawStatus !== 'REJECTED') {
      sendErr(res, 400, 'INVALID_STATUS', 'status must be PENDING, APPROVED, or REJECTED');
      return true;
    }

    const out = await withTenantTx(pool, txOpts, async (c) => {
      const params: unknown[] = [principal.tenantId, rawStatus];
      const ks = buildKeysetClause(kp.params, 'p.id', params.length + 1);
      params.push(...ks.values, kp.params.limit + 1);
      const limitIdx = params.length;

      const q = await c.query(
        `SELECT p.id, p.tenant_id, p.setting_key, p.setting_scope,
                p.current_value, p.proposed_value, p.proposer_user_id,
                p.reason, p.idempotency_key,
                p.expires_at::text AS expires_at_text,
                p.created_at::text AS created_at_text,
                d.event_kind AS decision_event_kind,
                d.actor_user_id AS decided_by_user_id,
                d.reason AS decision_reason,
                d.mfa_grant_id AS decision_mfa_grant_id,
                d.created_at::text AS decided_at_text
           FROM atithi_product_v1.governance_setting_proposals p
           LEFT JOIN atithi_product_v1.governance_evidence_events d
             ON d.tenant_id = p.tenant_id
            AND d.proposal_id = p.id
            AND d.event_kind IN ('PROPOSAL_APPROVED', 'PROPOSAL_REJECTED')
          WHERE p.tenant_id = $1::uuid
            AND (
              $2::text IS NULL
              OR ($2::text = 'PENDING' AND d.id IS NULL)
              OR ($2::text = 'APPROVED' AND d.event_kind = 'PROPOSAL_APPROVED')
              OR ($2::text = 'REJECTED' AND d.event_kind = 'PROPOSAL_REJECTED')
            )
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
          const proposerUserId = String(r.proposer_user_id).toLowerCase();
          const status =
            r.decision_event_kind === 'PROPOSAL_APPROVED'
              ? 'APPROVED'
              : r.decision_event_kind === 'PROPOSAL_REJECTED'
                ? 'REJECTED'
                : 'PENDING';
          return {
            id: String(r.id).toLowerCase(),
            tenantId: String(r.tenant_id).toLowerCase(),
            settingKey: String(r.setting_key),
            settingScope: String(r.setting_scope),
            currentValue: String(r.current_value),
            proposedValue: String(r.proposed_value),
            proposerUserId,
            reason: String(r.reason),
            status,
            decidedByUserId: r.decided_by_user_id
              ? String(r.decided_by_user_id).toLowerCase()
              : null,
            decisionReason: r.decision_reason ? String(r.decision_reason) : null,
            mfaGrantId: r.decision_mfa_grant_id ? String(r.decision_mfa_grant_id) : null,
            decidedAt: toIsoStringOrNull(r.decided_at_text),
            expiresAt: toIsoStringOrNull(r.expires_at_text),
            createdAt: toIsoString(r.created_at_text),
            requiresMfaStepUp: true,
            canDecide: status === 'PENDING' && proposerUserId !== principal.userId,
          };
        }),
        nextCursor,
      };
    });

    sendOk(res, 200, {
      source: 'PG16_LIVE',
      items: out.items,
      nextCursor: out.nextCursor,
      asOf: new Date().toISOString(),
    });
    return true;
  }

  // ── 12. POST /api/v1/governance-settings/proposals ─────────────────────────
  if (subPath === 'proposals') {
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

    const parsed = createProposalSchema.safeParse(bodyRes.value);
    if (!parsed.success) {
      sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid governance setting proposal payload');
      return true;
    }

    const { settingKey, settingScope, proposedValue, reason, idempotencyKey, expiresAt } = parsed.data;
    const trimmedKey = settingKey.trim();
    const trimmedProposed = proposedValue.trim();
    const trimmedIdem = idempotencyKey.trim();

    if (CONTROL_CHARS_REGEX.test(trimmedProposed) || SECRET_OR_TOKEN_REGEX.test(trimmedProposed)) {
      sendErr(res, 400, 'INVALID_VALUE', 'proposedValue contains forbidden characters or secret patterns');
      return true;
    }

    const catalogItem = SETTING_CATALOG_BY_KEY.get(trimmedKey);
    if (!catalogItem) {
      sendErr(res, 400, 'UNKNOWN_SETTING_KEY', 'Requested governance settingKey is not in allowlist');
      return true;
    }

    if (trimmedKey === 'security.admin_mfa_required' && trimmedProposed.toLowerCase() !== 'true') {
      sendErr(
        res,
        422,
        'ADMIN_MFA_CANNOT_BE_DISABLED',
        'security.admin_mfa_required is permanently locked and cannot be disabled'
      );
      return true;
    }

    if (catalogItem.locked) {
      sendErr(
        res,
        422,
        'SETTING_LOCKED',
        catalogItem.lockReason ?? 'This governance setting is locked by security policy'
      );
      return true;
    }

    if (catalogItem.allowedValues && !catalogItem.allowedValues.includes(trimmedProposed)) {
      sendErr(
        res,
        400,
        'INVALID_SETTING_VALUE',
        `Allowed values for ${trimmedKey}: ${catalogItem.allowedValues.join(', ')}`
      );
      return true;
    }

    const safeReasonRes = validateSafeGovernanceText(reason, 'Proposal reason');
    if (!safeReasonRes.ok) {
      sendErr(res, 400, safeReasonRes.code, safeReasonRes.error);
      return true;
    }

    let normalizedExpiresAt: string | null = null;
    if (expiresAt) {
      const expMs = Date.parse(expiresAt);
      if (!Number.isFinite(expMs) || expMs <= ctx.productApiCtx.nowMs()) {
        sendErr(res, 400, 'INVALID_EXPIRY', 'expiresAt must be a valid future ISO timestamp');
        return true;
      }
      normalizedExpiresAt = new Date(expMs).toISOString();
    }

    const scopeToUse: SettingScope = settingScope ?? catalogItem.scope;

    type CreateOutcome =
      | { kind: 'OK'; statusCode: 200 | 201; proposal: Record<string, unknown> }
      | { kind: 'IDEMPOTENCY_CONFLICT' }
      | { kind: 'NO_EFFECTIVE_CHANGE' };

    const outcome: CreateOutcome = await withTenantTx(pool, txOpts, async (c) => {
      const existingRes = await c.query(
        `SELECT id, tenant_id, setting_key, setting_scope, current_value,
                proposed_value, proposer_user_id, reason, idempotency_key,
                expires_at::text AS expires_at_text, created_at::text AS created_at_text
           FROM atithi_product_v1.governance_setting_proposals
          WHERE tenant_id = $1::uuid AND idempotency_key = $2`,
        [principal.tenantId, trimmedIdem]
      );

      if (existingRes.rows.length > 0) {
        const ex = existingRes.rows[0];
        if (
          String(ex.setting_key) !== trimmedKey ||
          String(ex.setting_scope) !== scopeToUse ||
          String(ex.proposed_value) !== trimmedProposed
        ) {
          return { kind: 'IDEMPOTENCY_CONFLICT' };
        }
        return {
          kind: 'OK',
          statusCode: 200,
          proposal: {
            id: String(ex.id).toLowerCase(),
            tenantId: String(ex.tenant_id).toLowerCase(),
            settingKey: String(ex.setting_key),
            settingScope: String(ex.setting_scope),
            currentValue: String(ex.current_value),
            proposedValue: String(ex.proposed_value),
            proposerUserId: String(ex.proposer_user_id).toLowerCase(),
            reason: String(ex.reason),
            status: 'PENDING',
            expiresAt: toIsoStringOrNull(ex.expires_at_text),
            createdAt: toIsoString(ex.created_at_text),
          },
        };
      }

      const curSettingRes = await c.query(
        `SELECT applied_value
           FROM atithi_product_v1.governance_evidence_events
          WHERE tenant_id = $1::uuid
            AND event_kind = 'PROPOSAL_APPROVED'
            AND setting_key = $2
          ORDER BY created_at DESC, id DESC
          LIMIT 1`,
        [principal.tenantId, trimmedKey]
      );
      const currentValue =
        curSettingRes.rows.length > 0
          ? String(curSettingRes.rows[0].applied_value)
          : catalogItem.defaultValue;

      if (currentValue === trimmedProposed) {
        return { kind: 'NO_EFFECTIVE_CHANGE' };
      }

      const proposalId = crypto.randomUUID();
      const insertedRes = await c.query(
        `INSERT INTO atithi_product_v1.governance_setting_proposals
           (tenant_id, id, setting_key, setting_scope, current_value, proposed_value,
            proposer_user_id, reason, idempotency_key, expires_at)
         VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7::uuid, $8, $9, $10::timestamptz)
         RETURNING id, tenant_id, setting_key, setting_scope, current_value, proposed_value,
                   proposer_user_id, reason, expires_at::text AS expires_at_text,
                   created_at::text AS created_at_text`,
        [
          principal.tenantId,
          proposalId,
          trimmedKey,
          scopeToUse,
          currentValue,
          trimmedProposed,
          principal.userId,
          safeReasonRes.text,
          trimmedIdem,
          normalizedExpiresAt,
        ]
      );
      const row = insertedRes.rows[0];

      const evidenceSha256 = sha256Hex(
        JSON.stringify({
          tenantId: principal.tenantId,
          proposalId,
          settingKey: trimmedKey,
          currentValue,
          proposedValue: trimmedProposed,
          proposerUserId: principal.userId,
        })
      );

      await c.query(
        `INSERT INTO atithi_product_v1.governance_evidence_events
           (tenant_id, id, proposal_id, proposer_user_id, actor_user_id,
            event_kind, control_domain, control_ref, setting_key, applied_value,
            evidence_sha256, reason, mfa_grant_id)
         VALUES ($1::uuid, $2::uuid, $3::uuid, NULL, $4::uuid,
                 'PROPOSAL_SUBMITTED', 'SETTINGS', $5, $6, NULL, $7, $8, NULL)`,
        [
          principal.tenantId,
          crypto.randomUUID(),
          proposalId,
          principal.userId,
          `SETTING:${trimmedKey}`,
          trimmedKey,
          evidenceSha256,
          safeReasonRes.text,
        ]
      );

      return {
        kind: 'OK',
        statusCode: 201,
        proposal: {
          id: String(row.id).toLowerCase(),
          tenantId: String(row.tenant_id).toLowerCase(),
          settingKey: String(row.setting_key),
          settingScope: String(row.setting_scope),
          currentValue: String(row.current_value),
          proposedValue: String(row.proposed_value),
          proposerUserId: String(row.proposer_user_id).toLowerCase(),
          reason: String(row.reason),
          status: 'PENDING',
          expiresAt: toIsoStringOrNull(row.expires_at_text),
          createdAt: toIsoString(row.created_at_text),
        },
      };
    });

    if (outcome.kind === 'IDEMPOTENCY_CONFLICT') {
      sendErr(res, 409, 'IDEMPOTENCY_CONFLICT', 'Idempotency key reused with different proposal parameters');
      return true;
    }
    if (outcome.kind === 'NO_EFFECTIVE_CHANGE') {
      sendErr(res, 409, 'NO_EFFECTIVE_CHANGE', 'Proposed value matches current active value');
      return true;
    }

    sendOk(res, outcome.statusCode, {
      source: 'PG16_LIVE',
      proposal: outcome.proposal,
    });
    return true;
  }

  // ── 13. POST /api/v1/governance-settings/proposals/:id/decide ──────────────
  const decideMatch = /^proposals\/([^/]+)\/decide$/.exec(subPath);
  if (decideMatch) {
    if (method !== 'POST') {
      setMethodAllowHeader(res, ['POST']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'POST method required');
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
      sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid proposal decision payload');
      return true;
    }

    const safeReasonRes = validateSafeGovernanceText(parsed.data.reason, 'Decision reason');
    if (!safeReasonRes.ok) {
      sendErr(res, 400, safeReasonRes.code, safeReasonRes.error);
      return true;
    }

    const decision = parsed.data.decision;
    const cleanReason = safeReasonRes.text;

    type DecideOutcome =
      | {
          kind: 'OK';
          evidenceEvent: Record<string, unknown>;
          decisionRecord: Record<string, unknown>;
          proposalStatus: ProposalDecision;
        }
      | { kind: 'NOT_FOUND' }
      | { kind: 'ALREADY_DECIDED' }
      | { kind: 'PROPOSAL_EXPIRED' }
      | { kind: 'SELF_APPROVAL' }
      | { kind: 'ADMIN_MFA_LOCKED' }
      | { kind: 'MFA_ERR'; status: number; code: string; error: string };

    let outcome: DecideOutcome;
    try {
      outcome = await withTenantTx(pool, txOpts, async (c) => {
        const nowMs = ctx.productApiCtx.nowMs();

        const propRes = await c.query(
          `SELECT id, tenant_id, setting_key, setting_scope, current_value, proposed_value,
                  proposer_user_id, expires_at::text AS expires_at_text
             FROM atithi_product_v1.governance_setting_proposals
            WHERE tenant_id = $1::uuid AND id = $2::uuid`,
          [principal.tenantId, proposalId]
        );
        if (propRes.rows.length === 0) {
          return { kind: 'NOT_FOUND' };
        }
        const prop = propRes.rows[0];
        const proposerUserId = String(prop.proposer_user_id).toLowerCase();
        const settingKey = String(prop.setting_key);
        const currentValue = String(prop.current_value);
        const proposedValue = String(prop.proposed_value);

        const existingDecRes = await c.query(
          `SELECT id
             FROM atithi_product_v1.governance_evidence_events
            WHERE tenant_id = $1::uuid
              AND proposal_id = $2::uuid
              AND event_kind IN ('PROPOSAL_APPROVED', 'PROPOSAL_REJECTED')
            LIMIT 1`,
          [principal.tenantId, proposalId]
        );
        if (existingDecRes.rows.length > 0) {
          return { kind: 'ALREADY_DECIDED' };
        }

        if (prop.expires_at_text) {
          const expMs = Date.parse(String(prop.expires_at_text));
          if (Number.isFinite(expMs) && expMs <= nowMs) {
            return { kind: 'PROPOSAL_EXPIRED' };
          }
        }

        if (proposerUserId === principal.userId) {
          return { kind: 'SELF_APPROVAL' };
        }

        if (
          settingKey === 'security.admin_mfa_required' &&
          decision === 'APPROVED' &&
          proposedValue.trim().toLowerCase() !== 'true'
        ) {
          return { kind: 'ADMIN_MFA_LOCKED' };
        }

        const mfaRes = await consumeMfaStepUpUnconditional(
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

        const eventKind = decision === 'APPROVED' ? 'PROPOSAL_APPROVED' : 'PROPOSAL_REJECTED';
        const appliedValue = decision === 'APPROVED' ? proposedValue : currentValue;
        const evidenceId = crypto.randomUUID();
        const evidenceSha256 = sha256Hex(
          JSON.stringify({
            tenantId: principal.tenantId,
            proposalId,
            decision,
            settingKey,
            appliedValue,
            proposerUserId,
            checkerUserId: principal.userId,
            mfaGrantId: mfaRes.mfaGrantId,
          })
        );

        const insEv = await c.query(
          `INSERT INTO atithi_product_v1.governance_evidence_events
             (tenant_id, id, proposal_id, proposer_user_id, actor_user_id,
              event_kind, control_domain, control_ref, setting_key, applied_value,
              evidence_sha256, reason, mfa_grant_id)
           VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid,
                   $6, 'SETTINGS', $7, $8, $9, $10, $11, $12)
           RETURNING id, created_at::text AS created_at_text`,
          [
            principal.tenantId,
            evidenceId,
            proposalId,
            proposerUserId,
            principal.userId,
            eventKind,
            `SETTING:${settingKey}`,
            settingKey,
            appliedValue,
            evidenceSha256,
            cleanReason,
            mfaRes.mfaGrantId,
          ]
        );

        const unifiedDecisionId = crypto.randomUUID();
        const insUnified = await c.query(
          `INSERT INTO atithi_product_v1.unified_approval_decisions
             (id, tenant_id, kind, target_id, target_version,
              maker_user_id, checker_user_id, decision, reason, mfa_grant_id)
           VALUES ($1::uuid, $2::uuid, 'GOVERNANCE_SETTING', $3::uuid, 1,
                   $4::uuid, $5::uuid, $6, $7, $8)
           RETURNING id, created_at::text AS created_at_text`,
          [
            unifiedDecisionId,
            principal.tenantId,
            proposalId,
            proposerUserId,
            principal.userId,
            decision,
            cleanReason,
            mfaRes.mfaGrantId,
          ]
        );

        return {
          kind: 'OK',
          proposalStatus: decision,
          evidenceEvent: {
            id: String(insEv.rows[0]?.id ?? evidenceId).toLowerCase(),
            proposalId,
            eventKind,
            settingKey,
            appliedValue,
            evidenceSha256,
            proposerUserId,
            checkerUserId: principal.userId,
            mfaGrantId: mfaRes.mfaGrantId,
            createdAt: toIsoString(insEv.rows[0]?.created_at_text),
          },
          decisionRecord: {
            id: String(insUnified.rows[0]?.id ?? unifiedDecisionId).toLowerCase(),
            tenantId: principal.tenantId,
            kind: 'GOVERNANCE_SETTING',
            targetId: proposalId,
            targetVersion: 1,
            makerUserId: proposerUserId,
            checkerUserId: principal.userId,
            decision,
            reason: cleanReason,
            mfaGrantId: mfaRes.mfaGrantId,
            createdAt: toIsoString(insUnified.rows[0]?.created_at_text),
          },
        };
      });
    } catch (err) {
      if (err instanceof GovernanceRollbackSignal) {
        outcome = err.outcome as DecideOutcome;
      } else {
        const pgCode =
          typeof err === 'object' && err !== null && 'code' in err
            ? String((err as { code?: unknown }).code ?? '')
            : '';
        if (pgCode === '23505') {
          sendErr(res, 409, 'ALREADY_DECIDED', 'Governance proposal has already been decided');
          return true;
        }
        if (pgCode === '23514' || pgCode === '42501') {
          sendErr(res, 403, 'SELF_APPROVAL_FORBIDDEN', 'Maker != Checker or policy constraint rejected decision');
          return true;
        }
        throw err;
      }
    }

    if (outcome.kind === 'NOT_FOUND') {
      sendErr(res, 404, 'PROPOSAL_NOT_FOUND', 'Governance setting proposal not found');
      return true;
    }
    if (outcome.kind === 'ALREADY_DECIDED') {
      sendErr(res, 409, 'ALREADY_DECIDED', 'Governance setting proposal has already been finalized');
      return true;
    }
    if (outcome.kind === 'PROPOSAL_EXPIRED') {
      sendErr(res, 409, 'PROPOSAL_EXPIRED', 'Governance setting proposal has expired');
      return true;
    }
    if (outcome.kind === 'SELF_APPROVAL') {
      sendErr(res, 403, 'SELF_APPROVAL_FORBIDDEN', 'Maker != Checker rule forbids deciding your own proposal');
      return true;
    }
    if (outcome.kind === 'ADMIN_MFA_LOCKED') {
      sendErr(res, 422, 'ADMIN_MFA_CANNOT_BE_DISABLED', 'security.admin_mfa_required cannot be disabled');
      return true;
    }
    if (outcome.kind === 'MFA_ERR') {
      sendErr(res, outcome.status, outcome.code, outcome.error);
      return true;
    }

    sendOk(res, 200, {
      source: 'PG16_LIVE',
      proposalStatus: outcome.proposalStatus,
      evidenceEvent: outcome.evidenceEvent,
      decision: outcome.decisionRecord,
    });
    return true;
  }

  sendErr(res, 404, 'ROUTE_NOT_FOUND', 'Unknown governance settings endpoint');
  return true;
}
