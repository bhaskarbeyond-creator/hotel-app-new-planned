/**
 * AtithiOps V15.07 — Wave C Canonical Effects (A): Batch-2 Approval Workflow Mutations
 *
 * Isolated slice. Mounted (by a future router) under:
 *   POST /api/v1/admin/approvals/rate-cards                     submit (maker)
 *   POST /api/v1/admin/approvals/rate-cards/:id/decide          decision (checker)
 *   POST /api/v1/admin/approvals/credit-limits[/:id/decide]
 *   POST /api/v1/admin/approvals/payout-releases[/:id/decide]
 *   POST /api/v1/admin/approvals/waivers[/:id/decide]
 *   POST /api/v1/buyer/approvals/early-release[/:id/decide]
 *   POST /api/v1/buyer/approvals/break-rules[/:id/decide]
 *
 * Atomicity contract — every accepted mutation runs in exactly ONE PostgreSQL 16 transaction
 * (`withTenantTx`, `SET LOCAL ROLE app_runtime`, `set_config('app.tenant_id', ..., true)`) that
 * performs, in order:
 *   1. Idempotency reservation lookup  (existing `atithi_product_v1.idempotency_keys`)
 *   2. Row load + authorization        (`FOR UPDATE`, cross-tenant / cross-property -> 404)
 *   3. Maker != Checker                (403, mirrored by DB CHECK in 033w)
 *   4. CAS `row_version`               (409 VERSION_CONFLICT)
 *   5. MFA step-up <= 300s             (403; consumed inside the same tx)
 *   6. Compare-and-set status UPDATE   (`AND status = 'SUBMITTED' AND row_version = $n`)
 *   7. Append-only hash-chained audit row (`wave_c_canonical_audit_chain`, prev_hash -> entry_hash)
 *   8. Exactly-once canonical effect   (`wave_c_canonical_effects`, UNIQUE (tenant, workflow, request))
 *   9. Idempotent response memo        (`idempotency_keys`, fingerprint-bound -> replay 200 / reuse 409)
 * Any failure after a write throws `WaveCRollbackSignal`, which propagates out of `withTenantTx`
 * and rolls the whole transaction back — there is no partial effect, ever.
 *
 * Security invariants:
 *   - 401 no verified session; 403 role gate (WORKER/AGENCY never decide here),
 *     403 Maker!=Checker, 404 IDOR (cross-tenant AND cross-property, deliberately not 403),
 *     409 CAS / replay / already-decided / already-applied, 422 paise + domain validation,
 *     503 restricted-DB-role fail-closed (`!rolsuper && !rolbypassrls`).
 *   - Money crosses the wire as DECIMAL STRINGS only, stored as BIGINT paise, echoed as strings.
 *   - ZERO wallet columns, ZERO worker-fee columns, zero raw PII in reasons or audits.
 */

import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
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
  ProductApiError,
  assertSafeAuditReason,
  authenticateProductRequest,
  headerValue,
  type ProductApiContext,
  type ProductRole,
} from './productApi';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const WAVE_C_EFFECTS_WORKFLOWS = [
  'rate-cards',
  'credit-limits',
  'payout-releases',
  'waivers',
  'early-release',
  'break-rules',
] as const;
export type WaveCEffectsWorkflow = (typeof WAVE_C_EFFECTS_WORKFLOWS)[number];

export const WAVE_C_DECISIONS = ['APPROVED', 'REJECTED'] as const;
export type WaveCDecision = (typeof WAVE_C_DECISIONS)[number];

export type WaveCEffectsScope = 'ADMIN' | 'BUYER';

/** Genesis `prev_hash` for the first entry of every tenant's chain (64 hex zeros). */
export const WAVE_C_AUDIT_GENESIS_HASH = '0'.repeat(64);
/** BIGINT paise upper bound that still round-trips through a JS safe integer. */
export const WAVE_C_MAX_AMOUNT_PAISE = 9_007_199_254_740_991;
/** Action name bound into every MFA step-up intent digest. */
export const WAVE_C_STEP_UP_ACTION = 'WAVE_C_CANONICAL_DECIDE';
/** MFA step-up TTL: 300s (5 minutes) — never extended here. */
export const WAVE_C_STEP_UP_TTL_SEC = STEP_UP_TTL_SEC;
/** TTL for the cached restricted-DB-role verification (`!rolsuper && !rolbypassrls`). */
export const WAVE_C_DB_ROLE_CACHE_TTL_MS = 60_000;
export const WAVE_C_MAX_BODY_BYTES = 16 * 1024;
export const WAVE_C_MAX_REASON_LENGTH = 240;
export const WAVE_C_MIN_REASON_LENGTH = 5;
export const WAVE_C_MAX_IDEMPOTENCY_KEY_LENGTH = 128;
export const WAVE_C_MIN_IDEMPOTENCY_KEY_LENGTH = 8;

const ADMIN_ROUTE_PREFIX = '/api/v1/admin/approvals/';
const BUYER_ROUTE_PREFIX = '/api/v1/buyer/approvals/';
const CONTROL_CHARS_REGEX = /[\u0000-\u001F\u007F-\u009F]/;
const PRINTABLE_KEY_REGEX = /^[A-Za-z0-9_.:@#+=/-]+$/;
const CONFIG_IDENTIFIER_REGEX = /^[a-z_][a-z0-9_]{0,63}$/;
const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;
const DECIMAL_PAISE_REGEX = /^(0|[1-9][0-9]{0,15})$/;
const ISO_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

// ---------------------------------------------------------------------------
// Workflow configuration (frozen allowlists — never interpolated from user input)
// ---------------------------------------------------------------------------

export type WaveCSubmitFieldKind = 'uuid' | 'paise' | 'date' | 'int' | 'text';

export interface WaveCSubmitFieldSpec {
  /** JSON body property name (camelCase). */
  readonly body: string;
  /** PostgreSQL column name. */
  readonly column: string;
  readonly kind: WaveCSubmitFieldKind;
  readonly min?: number;
  readonly max?: number;
  readonly pattern?: RegExp;
  readonly nullable?: boolean;
}

export interface WaveCWorkflowConfig {
  readonly workflow: WaveCEffectsWorkflow;
  /** HTTP surface that hosts the submit route (also the MFA intent path prefix). */
  readonly scope: WaveCEffectsScope;
  readonly requestTable: string;
  readonly effectKind: string;
  /** Roles allowed to file (make) a request on this surface. */
  readonly submitRoles: readonly ProductRole[];
  /**
   * Roles allowed to decide (check) a request. Buyer-filed workflows are decided by ADMIN only:
   * a peer BUYER of the same property can no longer rubber-stamp a colluding buyer.
   */
  readonly decideRoles: readonly ProductRole[];
  /** Column (if any) holding the canonical BIGINT paise amount for this workflow. */
  readonly amountColumn: string | null;
  /** Row column carrying the counterparty user (nullable). */
  readonly counterpartyColumn: string | null;
  readonly propertyColumn: string | null;
  readonly bookingColumn: string | null;
  /** Every workflow in this slice moves money/rates: the checker must present a fresh step-up. */
  readonly requireMfa: boolean;
  readonly submitFields: readonly WaveCSubmitFieldSpec[];
}

const WAVE_C_WORKFLOW_CONFIG_LIST: readonly WaveCWorkflowConfig[] = [
  {
    workflow: 'rate-cards',
    scope: 'ADMIN',
    submitRoles: ['ADMIN'],
    decideRoles: ['ADMIN'],
    requestTable: 'wave_c_rate_card_requests',
    effectKind: 'RATE_CARD_LIVE',
    amountColumn: 'nightly_rate_paise',
    counterpartyColumn: null,
    propertyColumn: 'property_id',
    bookingColumn: null,
    requireMfa: true,
    submitFields: [
      { body: 'propertyId', column: 'property_id', kind: 'uuid' },
      { body: 'roleCode', column: 'role_code', kind: 'text', pattern: /^[a-z0-9_.-]{1,40}$/ },
      { body: 'nightlyRatePaise', column: 'nightly_rate_paise', kind: 'paise' },
      { body: 'effectiveFrom', column: 'effective_from', kind: 'date' },
    ],
  },
  {
    workflow: 'credit-limits',
    scope: 'ADMIN',
    submitRoles: ['ADMIN'],
    decideRoles: ['ADMIN'],
    requestTable: 'wave_c_credit_limit_requests',
    effectKind: 'CREDIT_LIMIT_GRANTED',
    amountColumn: 'limit_paise',
    counterpartyColumn: 'buyer_user_id',
    propertyColumn: null,
    bookingColumn: null,
    requireMfa: true,
    submitFields: [
      { body: 'buyerUserId', column: 'buyer_user_id', kind: 'uuid' },
      { body: 'limitPaise', column: 'limit_paise', kind: 'paise' },
      { body: 'previousLimitPaise', column: 'previous_limit_paise', kind: 'paise', nullable: true },
    ],
  },
  {
    workflow: 'payout-releases',
    scope: 'ADMIN',
    submitRoles: ['ADMIN'],
    decideRoles: ['ADMIN'],
    requestTable: 'wave_c_payout_release_requests',
    effectKind: 'PAYOUT_RELEASE_AUTHORIZED',
    amountColumn: 'amount_paise',
    counterpartyColumn: 'worker_user_id',
    propertyColumn: null,
    bookingColumn: null,
    requireMfa: true,
    submitFields: [
      { body: 'workerUserId', column: 'worker_user_id', kind: 'uuid' },
      { body: 'amountPaise', column: 'amount_paise', kind: 'paise' },
      { body: 'shiftCloseId', column: 'shift_close_id', kind: 'uuid', nullable: true },
    ],
  },
  {
    workflow: 'waivers',
    scope: 'ADMIN',
    submitRoles: ['ADMIN'],
    decideRoles: ['ADMIN'],
    requestTable: 'wave_c_waiver_requests',
    effectKind: 'WAIVER_GRANTED',
    amountColumn: 'waived_amount_paise',
    counterpartyColumn: 'counterparty_user_id',
    propertyColumn: null,
    bookingColumn: 'booking_id',
    requireMfa: true,
    submitFields: [
      { body: 'counterpartyUserId', column: 'counterparty_user_id', kind: 'uuid' },
      { body: 'waivedAmountPaise', column: 'waived_amount_paise', kind: 'paise' },
      { body: 'bookingId', column: 'booking_id', kind: 'uuid', nullable: true },
    ],
  },
  {
    workflow: 'early-release',
    scope: 'BUYER',
    submitRoles: ['BUYER'],
    decideRoles: ['ADMIN'],
    requestTable: 'wave_c_early_release_requests',
    effectKind: 'EARLY_RELEASE_GRANTED',
    amountColumn: null,
    counterpartyColumn: null,
    propertyColumn: 'property_id',
    bookingColumn: 'booking_id',
    requireMfa: true,
    submitFields: [
      { body: 'bookingId', column: 'booking_id', kind: 'uuid' },
      { body: 'headcount', column: 'headcount', kind: 'int', min: 1, max: 500 },
      { body: 'releaseAfterAt', column: 'release_after_at', kind: 'text', pattern: /^[0-9T:.+\-Z ]{10,40}$/ },
    ],
  },
  {
    workflow: 'break-rules',
    scope: 'BUYER',
    submitRoles: ['BUYER'],
    decideRoles: ['ADMIN'],
    requestTable: 'wave_c_break_rule_requests',
    effectKind: 'BREAK_RULE_ACTIVATED',
    amountColumn: null,
    counterpartyColumn: null,
    propertyColumn: 'property_id',
    bookingColumn: null,
    requireMfa: true,
    submitFields: [
      { body: 'breakMinutes', column: 'break_minutes', kind: 'int', min: 5, max: 180 },
      { body: 'breakWindowMinutes', column: 'break_window_minutes', kind: 'int', min: 30, max: 720 },
      { body: 'appliesToRole', column: 'applies_to_role', kind: 'text', pattern: /^[A-Z_]{3,20}$/, nullable: true },
    ],
  },
];

export const WAVE_C_WORKFLOW_CONFIGS: Readonly<Record<WaveCEffectsWorkflow, WaveCWorkflowConfig>> =
  Object.freeze(
    WAVE_C_WORKFLOW_CONFIG_LIST.reduce<Record<WaveCEffectsWorkflow, WaveCWorkflowConfig>>(
      (acc, config) => {
        acc[config.workflow] = Object.freeze({
          ...config,
          submitFields: Object.freeze(config.submitFields.map((field) => Object.freeze(field))),
        }) as WaveCWorkflowConfig;
        return acc;
      },
      {} as Record<WaveCEffectsWorkflow, WaveCWorkflowConfig>
    )
  );

/** Columns every request table must expose for the generic decide path. */
const WAVE_C_BASE_LOAD_COLUMNS = [
  'id',
  'maker_user_id',
  'status',
  'row_version',
  'reason',
] as const;

const WAVE_C_SUBMIT_TABLE_COLUMNS = [
  'tenant_id',
  'id',
  'maker_user_id',
  'status',
  'reason',
  'row_version',
  'idempotency_key_hash',
  'request_sha256',
] as const;

// ---------------------------------------------------------------------------
// Pure helpers (unit-tested offline)
// ---------------------------------------------------------------------------

export function isWaveCEffectsWorkflow(value: string): value is WaveCEffectsWorkflow {
  return (WAVE_C_EFFECTS_WORKFLOWS as readonly string[]).includes(value);
}

export function getWaveCWorkflowConfig(workflow: WaveCEffectsWorkflow): WaveCWorkflowConfig {
  return WAVE_C_WORKFLOW_CONFIGS[workflow];
}

/**
 * Surface access: a role may touch a workflow's HTTP surface when it can file (make) *or* decide
 * (check) on it. Buyer surfaces are therefore reachable by `ADMIN` checkers (co-approval) and
 * admin surfaces by `ADMIN` only. WORKER/AGENCY never participate.
 */
export function canUseWaveCWorkflowScope(scope: WaveCEffectsScope, role: ProductRole): boolean {
  if (role === 'WORKER') return false;
  if (scope === 'ADMIN') return role === 'ADMIN';
  return role === 'BUYER' || role === 'ADMIN';
}

/** Maker gate: only the roles bound to the workflow's submit surface may file a request. */
export function canSubmitWaveCWorkflow(workflow: WaveCEffectsWorkflow, role: ProductRole): boolean {
  if (role === 'WORKER') return false;
  return WAVE_C_WORKFLOW_CONFIGS[workflow].submitRoles.includes(role);
}

/**
 * Checker gate. Buyer-filed workflows (`early-release`, `break-rules`) are decided by `ADMIN`
 * only, so two colluding buyers of the same property can never self-authorise a payout-affecting
 * change (audit finding P0-5).
 */
export function canDecideWaveCWorkflow(workflow: WaveCEffectsWorkflow, role: ProductRole): boolean {
  if (role === 'WORKER') return false;
  return WAVE_C_WORKFLOW_CONFIGS[workflow].decideRoles.includes(role);
}

/** Every canonical money/rate decision requires a <=300s single-use step-up for the checker. */
export function requiresWaveCMfaStepUp(
  workflow: WaveCEffectsWorkflow,
  role: ProductRole,
  enforce = true
): boolean {
  if (!enforce) return false;
  const config = WAVE_C_WORKFLOW_CONFIGS[workflow];
  if (!config.requireMfa) return false;
  return config.decideRoles.includes(role);
}

export type WaveCPaiseParse =
  | { ok: true; paise: number }
  | { ok: false; code: string; error: string };

/**
 * Parses a DECIMAL STRING paise amount. Rejects numbers, floats, exponents, signs,
 * leading zeros, non-ASCII digits and anything above `WAVE_C_MAX_AMOUNT_PAISE`.
 */
export function parseWaveCPaiseString(raw: unknown): WaveCPaiseParse {
  if (typeof raw !== 'string') {
    return {
      ok: false,
      code: 'PAISE_INVALID_TYPE',
      error: 'Paise amounts must be decimal strings (e.g. "125000"), never JSON numbers or floats.',
    };
  }
  const trimmed = raw.trim();
  if (!DECIMAL_PAISE_REGEX.test(trimmed)) {
    return {
      ok: false,
      code: 'PAISE_INVALID_FORMAT',
      error: 'Paise amounts must be canonical non-negative decimal integers without sign, decimal point or exponent.',
    };
  }
  const paise = Number(trimmed);
  if (!Number.isSafeInteger(paise) || paise < 0 || paise > WAVE_C_MAX_AMOUNT_PAISE) {
    return {
      ok: false,
      code: 'PAISE_OUT_OF_RANGE',
      error: `Paise amounts must be integers between 0 and ${WAVE_C_MAX_AMOUNT_PAISE}.`,
    };
  }
  return { ok: true, paise };
}

/** Formats a BIGINT paise value back into its decimal-string wire form. */
export function formatWaveCPaise(paise: number | bigint | null | undefined): string | null {
  if (paise === null || paise === undefined) return null;
  // Never cast bigint paise through Number(): format the exact integer directly
  // and validate numbers in place, avoiding any precision-loss conversion.
  if (typeof paise === 'bigint') return paise.toString();
  return Number.isSafeInteger(paise) ? String(paise) : null;
}

export function isStrictIsoDate(value: string): boolean {
  if (!ISO_DATE_REGEX.test(value)) return false;
  const ms = Date.parse(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(ms)) return false;
  return new Date(ms).toISOString().slice(0, 10) === value;
}

export interface WaveCAuditEntryHashInput {
  tenantId: string;
  seq: number;
  workflow: WaveCEffectsWorkflow;
  targetId: string;
  event: 'SUBMITTED' | 'APPROVED' | 'REJECTED';
  targetVersion: number;
  makerUserId: string;
  checkerUserId: string | null;
  amountPaise: number | null;
  reason: string;
  mfaGrantHash: string | null;
  idempotencyKeyHash: string;
  /** Commitment to the immutable maker request content (null only for pre-hardening rows). */
  requestSha256?: string | null;
  prevHash: string;
  createdAt: string;
}

/**
 * Deterministic hash-chained audit digest:
 *   v2 (current): `sha256("atithiops:wave-c-canonical-audit:v2:" + canonicalJson([...]))`, which
 *      additionally commits to `requestSha256` so a decision can never be decoupled from the
 *      maker payload that authorised it.
 *   v1 (legacy): identical minus `requestSha256` (rows written before 033y, `requestSha256` NULL).
 * Uses positional arrays so property ordering can never change the digest.
 */
export function computeWaveCAuditEntryHash(input: WaveAuditHashInputAlias): string {
  const version = input.requestSha256 === null || input.requestSha256 === undefined ? 1 : 2;
  const tail = [
    input.mfaGrantHash,
    input.idempotencyKeyHash,
    input.prevHash,
    input.createdAt,
  ];
  const payload = JSON.stringify(
    version === 1
      ? [
          'WCAUD1',
          input.tenantId.toLowerCase(),
          input.seq,
          input.workflow,
          input.targetId.toLowerCase(),
          input.event,
          input.targetVersion,
          input.makerUserId.toLowerCase(),
          input.checkerUserId === null ? null : input.checkerUserId.toLowerCase(),
          input.amountPaise === null ? null : String(input.amountPaise),
          input.reason,
          ...tail,
        ]
      : [
          'WCAUD2',
          input.tenantId.toLowerCase(),
          input.seq,
          input.workflow,
          input.targetId.toLowerCase(),
          input.event,
          input.targetVersion,
          input.makerUserId.toLowerCase(),
          input.checkerUserId === null ? null : input.checkerUserId.toLowerCase(),
          input.amountPaise === null ? null : String(input.amountPaise),
          input.reason,
          String(input.requestSha256),
          ...tail,
        ]
  );
  return sha256Hex(`atithiops:wave-c-canonical-audit:v${version}:${payload}`);
}

type WaveAuditHashInputAlias = WaveCAuditEntryHashInput;

// ---------------------------------------------------------------------------
// Keyed HMAC (held OUTSIDE PostgreSQL) — audit finding P0-3
// ---------------------------------------------------------------------------

export const WAVE_C_AUDIT_HMAC_MIN_KEY_BYTES = 32;
const WAVE_C_AUDIT_HMAC_ENV_VAR = 'WAVE_C_AUDIT_HMAC_KEY';

export interface WaveCAuditHmacKeyMaterial {
  key: Buffer;
  keyId: string;
}

function hmacKeyIdForKey(key: Buffer): string {
  return `kc${crypto.createHash('sha256').update(key).digest('hex').slice(0, 8)}`;
}

/**
 * Resolves the audit HMAC key. Production REQUIRES an explicit `WAVE_C_AUDIT_HMAC_KEY`
 * (>=32 bytes, hex or utf8) — there is no silent fallback. Non-production derives a stable
 * key from the product session secret so tests remain deterministic.
 */
export function resolveWaveCAuditHmacKeyMaterial(input: {
  envKey?: string;
  productSessionSecret?: string;
  nodeEnv: string;
}): WaveCAuditHmacKeyMaterial {
  const rawEnv = (input.envKey ?? process.env[WAVE_C_AUDIT_HMAC_ENV_VAR] ?? '').trim();
  if (rawEnv) {
    const key = /^[0-9a-f]{64,}$/i.test(rawEnv) ? Buffer.from(rawEnv, 'hex') : Buffer.from(rawEnv, 'utf8');
    if (key.length < WAVE_C_AUDIT_HMAC_MIN_KEY_BYTES) {
      throw new Error('WAVE_C_AUDIT_HMAC_KEY_TOO_WEAK');
    }
    return { key, keyId: hmacKeyIdForKey(key) };
  }
  if (input.nodeEnv === 'production') {
    throw new Error('WAVE_C_AUDIT_HMAC_KEY_REQUIRED');
  }
  const secret = (input.productSessionSecret ?? '').trim();
  if (!secret) throw new Error('WAVE_C_AUDIT_HMAC_KEY_REQUIRED');
  const key = crypto
    .createHash('sha256')
    .update(`atithiops:wave-c-audit-hmac:derived:v1:${secret}`, 'utf8')
    .digest();
  return { key, keyId: hmacKeyIdForKey(key) };
}

/** Keyed commitment over an audit entry: `HMAC-SHA256(key, "…v1:<keyId>:<entryHash>")`. */
export function computeWaveCAuditEntryHmac(input: {
  key: Buffer | string;
  keyId: string;
  entryHash: string;
}): string {
  const key = typeof input.key === 'string' ? Buffer.from(input.key, 'utf8') : input.key;
  return crypto
    .createHmac('sha256', key)
    .update(`atithiops:wave-c-audit-hmac:v1:${input.keyId}:${input.entryHash}`, 'utf8')
    .digest('hex');
}

// ---------------------------------------------------------------------------
// Request content commitment (audit finding P0-3b: amount/maker tampering)
// ---------------------------------------------------------------------------

const TIMESTAMP_LIKE_REGEX = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}(:?\d{2})?)?)?$/;

/** Material columns committed to by `request_sha256` (frozen by the 033y trigger). */
export function waveCRequestMaterialColumns(config: WaveCWorkflowConfig): string[] {
  const columns = new Set<string>(config.submitFields.map((field) => field.column));
  if (config.amountColumn) columns.add(config.amountColumn);
  if (config.counterpartyColumn) columns.add(config.counterpartyColumn);
  if (config.propertyColumn) columns.add(config.propertyColumn);
  if (config.bookingColumn) columns.add(config.bookingColumn);
  if (config.scope === 'BUYER') columns.add('buyer_user_id');
  return Array.from(columns).sort();
}

/** Deterministic normalisation so a submit-time value and its DB round-trip hash identically. */
function normalizeWaveCMaterialValue(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'number') return Number.isSafeInteger(value) ? String(value) : String(value);
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  const str = String(value);
  if (/^-?\d{1,20}$/.test(str)) return String(Number(str));
  if (TIMESTAMP_LIKE_REGEX.test(str)) {
    const ms = Date.parse(str.endsWith('Z') || /[+-]\d{2}/.test(str.slice(10)) ? str : `${str}Z`);
    if (Number.isFinite(ms)) return new Date(ms).toISOString();
  }
  return str;
}

export function computeWaveCRequestMaterialSha256(input: {
  workflow: WaveCEffectsWorkflow;
  tenantId: string;
  requestId: string;
  makerUserId: string;
  reason: string;
  material: Record<string, unknown>;
}): string {
  const columns = Object.keys(input.material).sort();
  const payload = JSON.stringify([
    'WCREQ1',
    input.workflow,
    input.tenantId.toLowerCase(),
    input.requestId.toLowerCase(),
    input.makerUserId.toLowerCase(),
    input.reason,
    columns.map((column) => [column, normalizeWaveCMaterialValue(input.material[column])]),
  ]);
  return sha256Hex(`atithiops:wave-c-request-material:v1:${payload}`);
}

/** Recomputes the commitment straight from a persisted row (used at decide time). */
export function computeWaveCRequestMaterialSha256FromRow(
  config: WaveCWorkflowConfig,
  row: Record<string, unknown>
): string {
  const material: Record<string, unknown> = {};
  for (const column of waveCRequestMaterialColumns(config)) {
    material[column] = row[column] ?? null;
  }
  return computeWaveCRequestMaterialSha256({
    workflow: config.workflow,
    tenantId: String(row.tenant_id ?? row.tenantId ?? '').toLowerCase(),
    requestId: String(row.id ?? ''),
    makerUserId: String(row.maker_user_id ?? ''),
    reason: String(row.reason ?? ''),
    material,
  });
}

export interface WaveCAuditChainEntry extends WaveCAuditEntryHashInput {
  entryHash: string;
  /** Commitment to the immutable maker request content (absent on legacy rows). */
  requestSha256?: string | null;
  /** Keyed HMAC over `entryHash`, produced outside PostgreSQL (absent on legacy rows). */
  entryHmac?: string | null;
  hmacKeyId?: string | null;
}

/** Idempotency keys are compared by digest only — the raw key is never persisted. */
export function hashWaveCIdempotencyKey(rawKey: string): string {
  return sha256Hex(`atithiops:wave-c-idempotency:v1:${rawKey}`);
}

export interface WaveCAuditChainVerification {
  ok: boolean;
  reason?: string;
  entries: number;
  headHash: string | null;
  keyedEntries: number;
}

export interface WaveCAuditChainVerifyOptions {
  expectedBaseSeq?: number;
  /** When supplied, every entry MUST carry a matching keyed HMAC (forged rows fail closed). */
  hmacKey?: Buffer | string | null;
  /** Allow legacy pre-033y rows (no HMAC) to pass when a key is supplied. Default: false. */
  allowLegacyUnkeyed?: boolean;
}

/**
 * Verifies contiguity, `prev_hash` linkage, the recomputed `entry_hash` of every entry AND —
 * when an HMAC key is supplied — the keyed `entry_hmac`. A row forged with database write access
 * but without the out-of-DB key fails with `HMAC_MISMATCH` (audit finding P0-3).
 */
export function verifyWaveCAuditChain(
  entries: readonly WaveCAuditChainEntry[],
  options?: number | WaveCAuditChainVerifyOptions
): WaveCAuditChainVerification {
  const opts: WaveCAuditChainVerifyOptions =
    typeof options === 'number' ? { expectedBaseSeq: options } : (options ?? {});
  const expectedBase = opts.expectedBaseSeq ?? 1;
  const hmacKey =
    opts.hmacKey === null || opts.hmacKey === undefined
      ? null
      : typeof opts.hmacKey === 'string'
        ? Buffer.from(opts.hmacKey, 'utf8')
        : opts.hmacKey;

  let prevHash = WAVE_C_AUDIT_GENESIS_HASH;
  let expectedSeq = expectedBase;
  let keyedEntries = 0;
  for (const entry of entries) {
    if (entry.seq !== expectedSeq) {
      return { ok: false, reason: `SEQ_GAP:${entry.seq}:${expectedSeq}`, entries: entries.length, headHash: prevHash, keyedEntries };
    }
    if (entry.prevHash !== prevHash) {
      return { ok: false, reason: `PREV_HASH_MISMATCH:${entry.seq}`, entries: entries.length, headHash: prevHash, keyedEntries };
    }
    const recomputed = computeWaveCAuditEntryHash({
      tenantId: entry.tenantId,
      seq: entry.seq,
      workflow: entry.workflow,
      targetId: entry.targetId,
      event: entry.event,
      targetVersion: entry.targetVersion,
      makerUserId: entry.makerUserId,
      checkerUserId: entry.checkerUserId,
      amountPaise: entry.amountPaise,
      reason: entry.reason,
      mfaGrantHash: entry.mfaGrantHash,
      idempotencyKeyHash: entry.idempotencyKeyHash,
      requestSha256: entry.requestSha256 ?? null,
      prevHash: entry.prevHash,
      createdAt: entry.createdAt,
    });
    if (recomputed !== entry.entryHash) {
      return { ok: false, reason: `ENTRY_HASH_MISMATCH:${entry.seq}`, entries: entries.length, headHash: prevHash, keyedEntries };
    }
    if (hmacKey) {
      if (!entry.entryHmac || !entry.hmacKeyId) {
        if (!opts.allowLegacyUnkeyed) {
          return { ok: false, reason: `HMAC_MISSING:${entry.seq}`, entries: entries.length, headHash: prevHash, keyedEntries };
        }
      } else {
        const expectedHmac = computeWaveCAuditEntryHmac({
          key: hmacKey,
          keyId: entry.hmacKeyId,
          entryHash: entry.entryHash,
        });
        if (!crypto.timingSafeEqual(Buffer.from(expectedHmac, 'hex'), Buffer.from(entry.entryHmac, 'hex'))) {
          return { ok: false, reason: `HMAC_MISMATCH:${entry.seq}`, entries: entries.length, headHash: prevHash, keyedEntries };
        }
        keyedEntries += 1;
      }
    }
    prevHash = entry.entryHash;
    expectedSeq += 1;
  }
  if (entries.length === 0) {
    return { ok: true, entries: 0, headHash: null, keyedEntries: 0 };
  }
  return { ok: true, entries: entries.length, headHash: prevHash, keyedEntries };
}


function assertConfigIdentifier(value: string): string {
  if (!CONFIG_IDENTIFIER_REGEX.test(value)) {
    // Unreachable: every identifier comes from the frozen config allowlist above.
    throw new Error('WAVE_C_INVALID_CONFIG_IDENTIFIER');
  }
  return value;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

// ---------------------------------------------------------------------------
// Context + HTTP plumbing
// ---------------------------------------------------------------------------

export interface WaveCCanonicalEffectsApiContext {
  pool: QueryablePool | null;
  productApiCtx: ProductApiContext;
  txRole?: 'app_runtime';
  /** Out-of-DB audit HMAC key (defaults to `WAVE_C_AUDIT_HMAC_KEY`). */
  waveCAuditHmacKey?: string;
}

/** Fails closed: production without an explicit >=32-byte key refuses to write audit rows. */
function resolveWaveCAuditKeyForCtx(ctx: WaveCCanonicalEffectsApiContext): WaveCAuditHmacKeyMaterial {
  return resolveWaveCAuditHmacKeyMaterial({
    envKey: ctx.waveCAuditHmacKey,
    productSessionSecret: ctx.productApiCtx.productSessionSecret,
    nodeEnv: ctx.productApiCtx.nodeEnv,
  });
}

interface WaveCPrincipal {
  userId: string;
  tenantId: string;
  role: ProductRole;
  sessionDigest: string;
}

type QueryClientLike = {
  query: (
    text: string,
    values?: unknown[]
  ) => Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }>;
};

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
): Promise<{ ok: true; value: Record<string, unknown> } | { ok: false; status: number; code: string; error: string }> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > WAVE_C_MAX_BODY_BYTES) {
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

function toIsoStringOrNull(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  const str = String(value).trim();
  if (!str) return null;
  const ms = Date.parse(str);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : str;
}

function readIdempotencyKey(req: IncomingMessage): { ok: true; key: string } | { ok: false; code: string; error: string } {
  const raw = (headerValue(req, 'idempotency-key') ?? '').trim();
  if (!raw) {
    return {
      ok: false,
      code: 'IDEMPOTENCY_KEY_REQUIRED',
      error: 'Idempotency-Key header is required for canonical approval mutations',
    };
  }
  if (
    raw.length < WAVE_C_MIN_IDEMPOTENCY_KEY_LENGTH ||
    raw.length > WAVE_C_MAX_IDEMPOTENCY_KEY_LENGTH ||
    !PRINTABLE_KEY_REGEX.test(raw) ||
    CONTROL_CHARS_REGEX.test(raw)
  ) {
    return {
      ok: false,
      code: 'IDEMPOTENCY_KEY_INVALID',
      error: `Idempotency-Key must be ${WAVE_C_MIN_IDEMPOTENCY_KEY_LENGTH}-${WAVE_C_MAX_IDEMPOTENCY_KEY_LENGTH} printable characters`,
    };
  }
  return { ok: true, key: raw };
}

/** Stable fingerprint of (operation, route, body) used to bind an Idempotency-Key. */
export function computeWaveCRequestFingerprint(input: {
  operation: string;
  routePath: string;
  body: Record<string, unknown>;
}): string {
  const sortedKeys = Object.keys(input.body).sort();
  const canonicalBody = JSON.stringify(
    sortedKeys.map((key) => [key, input.body[key] === undefined ? null : input.body[key]])
  );
  return sha256Hex(
    `atithiops:wave-c-request-fingerprint:v1:${input.operation}|${input.routePath}|${canonicalBody}`
  );
}

interface WaveCRoute {
  workflow: WaveCEffectsWorkflow;
  action: 'submit' | 'decide';
  requestId: string | null;
  scope: WaveCEffectsScope;
  pathname: string;
}

function matchWaveCRoute(pathname: string): WaveCRoute | null {
  const adminScope = pathname.startsWith(ADMIN_ROUTE_PREFIX);
  const buyerScope = pathname.startsWith(BUYER_ROUTE_PREFIX);
  if (!adminScope && !buyerScope) return null;
  const rest = pathname.slice((adminScope ? ADMIN_ROUTE_PREFIX : BUYER_ROUTE_PREFIX).length);
  const segments = rest.split('/').filter((segment) => segment.length > 0);
  if (segments.length === 0) return null;
  const decodedWorkflow = safeDecodePathSegment(segments[0]);
  if (!decodedWorkflow || !isWaveCEffectsWorkflow(decodedWorkflow)) return null;
  const scope: WaveCEffectsScope = adminScope ? 'ADMIN' : 'BUYER';
  if (segments.length === 1) {
    return { workflow: decodedWorkflow, action: 'submit', requestId: null, scope, pathname };
  }
  if (segments.length === 3 && segments[2] === 'decide') {
    const decodedId = safeDecodePathSegment(segments[1]);
    return {
      workflow: decodedWorkflow,
      action: 'decide',
      requestId: decodedId === null ? '' : decodedId.trim().toLowerCase(),
      scope,
      pathname,
    };
  }
  // Any other shape is not a canonical-effects route (the caller answers 404).
  return null;
}

// ---------------------------------------------------------------------------
// DB-role fail-closed guard (60s cache per pool)
// ---------------------------------------------------------------------------

const verifiedRoleCache = new WeakMap<QueryablePool, { isSafe: boolean; checkedAtMs: number }>();

export function clearWaveCEffectsDbRoleCacheForPool(pool: QueryablePool): void {
  verifiedRoleCache.delete(pool);
}

async function ensureRestrictedDbRole(
  pool: QueryablePool,
  txRole?: 'app_runtime'
): Promise<'ok' | 'unsafe' | 'unavailable'> {
  const nowMs = Date.now();
  const cached = verifiedRoleCache.get(pool);
  if (cached && cached.isSafe && nowMs - cached.checkedAtMs < WAVE_C_DB_ROLE_CACHE_TTL_MS) {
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
          `/* wcea:role:check */ SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user LIMIT 1`
        );
        row = q.rows[0] as { rolsuper?: unknown; rolbypassrls?: unknown } | undefined;
        await client.query('COMMIT');
      } catch (err) {
        const failCode =
          typeof err === 'object' && err !== null && 'code' in err
            ? String((err as { code?: unknown }).code)
            : '';
        console.error('[waveCCanonicalEffectsA] transaction failed code=' + (/^[A-Za-z0-9_]{1,32}$/.test(failCode) ? failCode : 'UNKNOWN'));
        try {
          await client.query('ROLLBACK');
        } catch (rbErr) {
          const rbCode =
            typeof rbErr === 'object' && rbErr !== null && 'code' in rbErr
              ? String((rbErr as { code?: unknown }).code)
              : '';
          console.error('[waveCCanonicalEffectsA] rollback failed code=' + (/^[A-Za-z0-9_]{1,32}$/.test(rbCode) ? rbCode : 'UNKNOWN'));
        }
        return 'unavailable';
      } finally {
        client.release();
      }
    } else {
      const q = await pool.query(
        `/* wcea:role:check */ SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user LIMIT 1`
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
  ctx: WaveCCanonicalEffectsApiContext
): Promise<QueryablePool | null> {
  if (!ctx.pool) {
    sendErr(res, 503, 'DB_UNAVAILABLE', 'Database persistence unavailable');
    return null;
  }
  const state = await ensureRestrictedDbRole(ctx.pool, ctx.txRole);
  if (state === 'unsafe') {
    sendErr(res, 503, 'DB_ROLE_UNSAFE', 'Database role must be non-superuser without BYPASSRLS');
    return null;
  }
  if (state === 'unavailable') {
    sendErr(res, 503, 'DB_UNAVAILABLE', 'Database persistence unavailable');
    return null;
  }
  return ctx.pool;
}

/**
 * Exported persistence-error mapping (same contract the handlers use): a PostgreSQL `23502`
 * NOT NULL violation is a caller-payload problem (422), never a 500, and our own 033y/033z guard
 * messages surface as stable, actionable codes.
 */
export function mapWaveCPersistenceError(err: unknown): { status: number; code: string; error: string } {
  return mapPgError(err);
}

/** Human-readable text for the guard codes raised by 033y / 033z. */
export function describeWaveCGuardCode(code: string): string {
  const table: Record<string, string> = {
    WAVE_C_REQUEST_MUST_START_SUBMITTED: 'A canonical request must be created in SUBMITTED state by its maker',
    WAVE_C_REQUEST_IDEMPOTENCY_KEY_REQUIRED: 'A canonical request must carry an idempotency key and content commitment',
    WAVE_C_REQUEST_MATERIAL_FROZEN: 'Canonical request content is immutable; only a decision may change it',
    WAVE_C_REQUEST_ALREADY_DECIDED: 'Canonical request has already been decided',
    WAVE_C_REQUEST_INVALID_TRANSITION: 'Canonical request decision transition is not permitted',
    WAVE_C_REQUEST_CAS_REQUIRED: 'Optimistic concurrency (row_version + 1) is required for a decision',
    WAVE_C_REQUEST_CHECKER_REQUIRED: 'A decision must record its checker and timestamp',
    WAVE_C_REQUEST_SELF_APPROVAL_FORBIDDEN: 'Maker-checker rule: requester cannot decide their own submission',
    WAVE_C_DECISION_WITHOUT_AUDIT: 'A decision requires a matching hash-chained audit entry',
    WAVE_C_DECISION_AUDIT_CHECKER_MISMATCH: 'Audit chain checker does not match the decision checker',
    WAVE_C_DECISION_WITHOUT_MFA: 'A canonical decision requires a consumed MFA step-up grant',
    WAVE_C_DECISION_GRANT_USER_MISMATCH: 'MFA step-up grant belongs to a different user',
    WAVE_C_DECISION_GRANT_INVALID: 'MFA step-up grant is not consumed, or has expired',
    WAVE_C_AUDIT_HMAC_REQUIRED: 'Audit entries must carry an out-of-database keyed HMAC',
    WAVE_C_AUDIT_REQUEST_COMMITMENT_REQUIRED: 'Audit entries must commit to the maker request content',
    WAVE_C_AUDIT_SELF_APPROVAL_FORBIDDEN: 'Maker-checker rule: audit entry cannot be self-approved',
    WAVE_C_AUDIT_CHAIN_BROKEN: 'Audit chain linkage is broken (prev_hash mismatch)',
    WAVE_C_EFFECT_WITHOUT_APPROVED_AUDIT: 'A canonical effect requires a matching APPROVED audit entry',
    WEBHOOK_TARGET_SCHEME_FORBIDDEN: 'Webhook target must use https',
    WEBHOOK_TARGET_CREDENTIALS_FORBIDDEN: 'Webhook target must not embed credentials',
    WEBHOOK_TARGET_IP_LITERAL_FORBIDDEN: 'Webhook target must be a DNS name, never an IP literal',
    WEBHOOK_TARGET_INTERNAL_HOST_FORBIDDEN: 'Webhook target must not address internal or metadata hosts',
    WEBHOOK_TARGET_HOST_FORBIDDEN: 'Webhook target host is not permitted',
    WEBHOOK_TARGET_NOT_ALLOWLISTED: 'Webhook target host is not on the tenant allowlist',
  };
  return table[code] ?? 'Canonical guard rejected the operation';
}

function mapPgError(err: unknown): { status: number; code: string; error: string } {
  if (process.env.WAVE_C_DEBUG_ERRORS === '1') {
    // Diagnostics only; never emitted in normal operation.
    console.error('[wave-c] unmapped persistence error', err);
  }
  const pgCode =
    typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code ?? '') : '';
  const constraint =
    typeof err === 'object' && err !== null && 'constraint' in err
      ? String((err as { constraint?: unknown }).constraint ?? '')
      : '';
  const message =
    typeof err === 'object' && err !== null && 'message' in err ? String((err as { message?: unknown }).message ?? '') : '';
  // Canonical trigger/guard messages are authored by our own migrations (033y / 033z): they are
  // safe to surface verbatim and give callers an actionable, stable code.
  const guardCode = (/^(WAVE_C|WEBHOOK_TARGET)_[A-Z0-9_]{2,64}$/.exec(message.trim()) ?? [])[0];
  if (guardCode) {
    const status = pgCode === '42501' ? 403 : pgCode === '23514' ? 409 : 409;
    return { status, code: guardCode, error: describeWaveCGuardCode(guardCode) };
  }
  // A NOT NULL violation is a malformed caller payload, never an internal server error.
  if (pgCode === '23502') {
    const column =
      typeof err === 'object' && err !== null && 'column' in err ? String((err as { column?: unknown }).column ?? '') : '';
    return {
      status: 422,
      code: 'NULL_CONSTRAINT_VIOLATION',
      error: column
        ? `Field ${column} is required and must not be null`
        : 'A required field was null; check the payload for missing values',
    };
  }
  if (pgCode === '23505') {
    if (/idempotency_keys/.test(constraint) || /idempotency/i.test(message)) {
      return {
        status: 409,
        code: 'IDEMPOTENCY_KEY_REUSED',
        error: 'Idempotency-Key was already used with a different request payload',
      };
    }
    return { status: 409, code: 'CONFLICT_DUPLICATE', error: 'Resource conflict detected; refresh and retry' };
  }
  if (pgCode === '23503') {
    return { status: 404, code: 'NOT_FOUND', error: 'Referenced resource not found in tenant' };
  }
  if (pgCode === '23514') {
    if (/_no_self$/.test(constraint)) {
      return {
        status: 403,
        code: 'SELF_APPROVAL_FORBIDDEN',
        error: 'Maker-checker rule: requester cannot decide their own submission',
      };
    }
    return { status: 422, code: 'CONSTRAINT_VIOLATION', error: 'Input violates canonical domain constraints' };
  }
  if (pgCode === '22P02' || pgCode === '22007' || pgCode === '22003') {
    return { status: 400, code: 'VALIDATION_FAILED', error: 'Malformed identifier, timestamp or amount' };
  }
  if (pgCode === '42501') {
    return { status: 403, code: 'FORBIDDEN', error: 'Insufficient database privileges' };
  }
  if (pgCode === 'P0001') {
    return { status: 409, code: 'IMMUTABLE_RECORD', error: 'Canonical ledger is strictly append-only' };
  }
  if (pgCode.startsWith('08') || pgCode === '57P01' || pgCode === '57P02' || pgCode === '57P03' || pgCode === '53300') {
    return { status: 503, code: 'DB_UNAVAILABLE', error: 'Database persistence unavailable' };
  }
  return { status: 500, code: 'INTERNAL_ERROR', error: 'Unexpected canonical effects error' };
}

// ---------------------------------------------------------------------------
// Transactional core (exported for PG16 tests; deterministic marker comments per statement)
// ---------------------------------------------------------------------------

export class WaveCRollbackSignal<T> extends Error {
  readonly outcome: T;
  constructor(outcome: T, label: string) {
    super(`WAVE_C_ROLLBACK:${label}`);
    this.name = 'WaveCRollbackSignal';
    this.outcome = outcome;
  }
}

export interface WaveCDecideFailure {
  kind:
    | 'NOT_FOUND'
    | 'FORBIDDEN'
    | 'SELF_APPROVAL'
    | 'ALREADY_DECIDED'
    | 'VERSION_CONFLICT'
    | 'EFFECT_ALREADY_APPLIED'
    | 'IDEMPOTENCY_CONFLICT'
    | 'MFA_REQUIRED'
    | 'MFA_INVALID'
    | 'TAMPER_DETECTED'
    | 'IDEMPOTENCY_IN_FLIGHT'
    | 'INVALID_STATE';
  detail?: string;
  code?: string;
  currentVersion?: number;
}

export interface WaveCDecisionSuccess {
  kind: 'OK';
  workflow: WaveCEffectsWorkflow;
  requestId: string;
  status: WaveCDecision;
  rowVersion: number;
  amountPaise: string | null;
  effectApplied: boolean;
  effectId: string | null;
  audit: {
    seq: number;
    prevHash: string;
    entryHash: string;
    entryHmac?: string;
    hmacKeyId?: string;
  };
  decidedAt: string | null;
}

export type WaveCDecideOutcome = WaveCDecisionSuccess | WaveCDecideFailure;

export interface WaveCIdempotencyReplay {
  kind: 'REPLAY';
  responseStatus: number;
  responseBody: Record<string, unknown>;
}

export type WaveCDecideTxOutcome = WaveCDecideOutcome | WaveCIdempotencyReplay;

function loadColumnsFor(config: WaveCWorkflowConfig): string[] {
  const columns = new Set<string>([...WAVE_C_BASE_LOAD_COLUMNS, 'tenant_id']);
  // Every column committed to by `request_sha256` must be read back so the decide path can
  // re-verify the maker payload against the bytes that are actually stored.
  for (const column of waveCRequestMaterialColumns(config)) columns.add(column);
  columns.add('request_sha256');
  columns.add('idempotency_key_hash');
  const list = Array.from(columns).map(assertConfigIdentifier);
  list.push('created_at::text AS created_at_text');
  return list;
}

export async function loadWaveCRequestForDecision(
  client: QueryClientLike,
  input: { config: WaveCWorkflowConfig; tenantId: string; requestId: string }
): Promise<Record<string, unknown> | null> {
  const table = assertConfigIdentifier(input.config.requestTable);
  const res = await client.query(
    `/* wcea:load */
     SELECT ${loadColumnsFor(input.config).join(', ')}
       FROM atithi_product_v1.${table}
      WHERE tenant_id = $1::uuid AND id = $2::uuid
      FOR UPDATE`,
    [input.tenantId, input.requestId]
  );
  return res.rows[0] ?? null;
}

export async function appendWaveCAuditEntryTx(
  client: QueryClientLike,
  input: {
    tenantId: string;
    workflow: WaveCEffectsWorkflow;
    targetId: string;
    event: 'SUBMITTED' | 'APPROVED' | 'REJECTED';
    targetVersion: number;
    makerUserId: string;
    checkerUserId: string | null;
    amountPaise: number | null;
    reason: string;
    mfaGrantHash: string | null;
    idempotencyKeyHash: string;
    /** Commitment to the immutable maker content; required for every new entry (033y). */
    requestSha256: string | null;
    /** Keyed HMAC material — the key never enters PostgreSQL (audit finding P0-3). */
    auditKey: WaveCAuditHmacKeyMaterial;
    createdAt: string;
  }
): Promise<{ seq: number; prevHash: string; entryHash: string; entryHmac: string; hmacKeyId: string; createdAt: string }> {
  // Serialise the per-tenant chain with a transaction-scoped advisory lock so `seq` and
  // `prev_hash` can never fork, even under fully concurrent decisions.
  await client.query(`/* wcea:audit:lock */ SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0)) AS locked`, [
    input.tenantId,
  ]);
  const head = await client.query(
    `/* wcea:audit:head */
     SELECT seq, entry_hash
       FROM atithi_product_v1.wave_c_canonical_audit_chain
      WHERE tenant_id = $1::uuid
      ORDER BY seq DESC
      LIMIT 1`,
    [input.tenantId]
  );
  const headRow = head.rows[0];
  const prevHash =
    headRow && typeof headRow.entry_hash === 'string' && SHA256_HEX_REGEX.test(headRow.entry_hash)
      ? headRow.entry_hash
      : WAVE_C_AUDIT_GENESIS_HASH;
  const seq = headRow && Number.isSafeInteger(Number(headRow.seq)) ? Number(headRow.seq) + 1 : 1;
  const entryHash = computeWaveCAuditEntryHash({
    tenantId: input.tenantId,
    seq,
    workflow: input.workflow,
    targetId: input.targetId,
    event: input.event,
    targetVersion: input.targetVersion,
    makerUserId: input.makerUserId,
    checkerUserId: input.checkerUserId,
    amountPaise: input.amountPaise,
    reason: input.reason,
    mfaGrantHash: input.mfaGrantHash,
    idempotencyKeyHash: input.idempotencyKeyHash,
    requestSha256: input.requestSha256,
    prevHash,
    createdAt: input.createdAt,
  });
  const entryHmac = computeWaveCAuditEntryHmac({
    key: input.auditKey.key,
    keyId: input.auditKey.keyId,
    entryHash,
  });
  const inserted = await client.query(
    `/* wcea:audit:append */
     INSERT INTO atithi_product_v1.wave_c_canonical_audit_chain
       (tenant_id, seq, id, workflow, target_id, event, target_version, maker_user_id,
        checker_user_id, amount_paise, reason, mfa_grant_hash, idempotency_key_hash,
        request_sha256, prev_hash, entry_hash, entry_hmac, hmac_key_id, created_at)
     VALUES ($1::uuid, $2, $3::uuid, $4, $5::uuid, $6, $7, $8::uuid,
             $9::uuid, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19::timestamptz)
     RETURNING seq, entry_hash, entry_hmac, hmac_key_id, prev_hash, created_at::text AS created_at_text`,
    [
      input.tenantId,
      seq,
      crypto.randomUUID(),
      input.workflow,
      input.targetId.toLowerCase(),
      input.event,
      input.targetVersion,
      input.makerUserId.toLowerCase(),
      input.checkerUserId === null ? null : input.checkerUserId.toLowerCase(),
      input.amountPaise,
      input.reason,
      input.mfaGrantHash,
      input.idempotencyKeyHash,
      input.requestSha256,
      prevHash,
      entryHash,
      entryHmac,
      input.auditKey.keyId,
      input.createdAt,
    ]
  );
  const row = inserted.rows[0] ?? {};
  return {
    seq: Number(row.seq ?? seq),
    prevHash,
    entryHash: typeof row.entry_hash === 'string' ? row.entry_hash : entryHash,
    entryHmac: typeof row.entry_hmac === 'string' ? row.entry_hmac : entryHmac,
    hmacKeyId: typeof row.hmac_key_id === 'string' ? row.hmac_key_id : input.auditKey.keyId,
    createdAt: toIsoStringOrNull(row.created_at_text ?? input.createdAt) ?? input.createdAt,
  };
}

export async function insertWaveCRequestTx(
  client: QueryClientLike,
  input: {
    config: WaveCWorkflowConfig;
    tenantId: string;
    requestId: string;
    makerUserId: string;
    reason: string;
    /** Ordered `[column, value]` pairs for the workflow-specific domain columns. */
    domainValues: ReadonlyArray<readonly [string, unknown]>;
    /** Digest of the `Idempotency-Key`; persisted so the key can never be silently reused. */
    idempotencyKeyHash: string;
    createdAt: string;
  }
): Promise<{ row: Record<string, unknown>; requestSha256: string }> {
  const table = assertConfigIdentifier(input.config.requestTable);
  const config = input.config;
  // The row id is client-generated so the maker-content commitment can be computed *before* the
  // INSERT: `request_sha256` binds tenant + request id + maker + reason + every material column.
  const material: Record<string, unknown> = {};
  for (const column of waveCRequestMaterialColumns(config)) material[column] = null;
  for (const [column, value] of input.domainValues) material[column] = value;
  const requestSha256 = computeWaveCRequestMaterialSha256({
    workflow: config.workflow,
    tenantId: input.tenantId,
    requestId: input.requestId,
    makerUserId: input.makerUserId,
    reason: input.reason,
    material,
  });

  const columns: string[] = [...WAVE_C_SUBMIT_TABLE_COLUMNS];
  const placeholders: string[] = ['$1::uuid', '$2::uuid', '$3::uuid', '$4', '$5', '$6', '$7', '$8'];
  const values: unknown[] = [
    input.tenantId,
    input.requestId,
    input.makerUserId.toLowerCase(),
    'SUBMITTED',
    input.reason,
    1,
    input.idempotencyKeyHash,
    requestSha256,
  ];
  for (const [column, value] of input.domainValues) {
    columns.push(assertConfigIdentifier(column));
    values.push(value);
    placeholders.push(`$${values.length}`);
  }
  columns.push('created_at');
  placeholders.push(`$${values.length + 1}::timestamptz`);
  values.push(input.createdAt);

  const res = await client.query(
    `/* wcea:submit */
     INSERT INTO atithi_product_v1.${table}
       (${columns.join(', ')})
     VALUES (${placeholders.join(', ')})
     RETURNING id, status, row_version, request_sha256, created_at::text AS created_at_text`,
    values
  );
  const row = res.rows[0] ?? {};
  return {
    row,
    requestSha256: typeof row.request_sha256 === 'string' ? row.request_sha256 : requestSha256,
  };
}

export interface WaveCDecideTxInput {
  config: WaveCWorkflowConfig;
  tenantId: string;
  requestId: string;
  checkerUserId: string;
  checkerRole: ProductRole;
  checkerPropertyId: string | null;
  expectedRowVersion: number;
  decision: WaveCDecision;
  reason: string;
  idempotencyKeyHash: string;
  nowIso: string;
  /** Out-of-DB keyed HMAC material; the chain row is written before the CAS update. */
  auditKey: WaveCAuditHmacKeyMaterial;
  /** Step-up consumption runs inside the same transaction, before the CAS update. */
  consumeStepUp?: () => Promise<{ ok: true; mfaGrantHash: string | null } | { ok: false; code: string; error: string; status: number }>;
}

/**
 * Applies one canonical decision atomically. Callers MUST run this inside `withTenantTx`.
 * Every failure throws `WaveCRollbackSignal` so no partial write can ever commit.
 */
export async function applyWaveCCanonicalDecisionTx(
  client: QueryClientLike,
  input: WaveCDecideTxInput
): Promise<WaveCDecisionSuccess> {
  const { config } = input;
  const table = assertConfigIdentifier(config.requestTable);
  const row = await loadWaveCRequestForDecision(client, {
    config,
    tenantId: input.tenantId,
    requestId: input.requestId,
  });
  if (!row) throw new WaveCRollbackSignal<WaveCDecideFailure>({ kind: 'NOT_FOUND' }, 'NOT_FOUND');

  // IDOR: cross-property access is deliberately indistinguishable from "does not exist".
  // Only property-scoped checkers are bound to the request's property; tenant-wide ADMINs are not.
  if (config.scope === 'BUYER' && input.checkerRole === 'BUYER') {
    const rowProperty = row.property_id ? String(row.property_id).toLowerCase() : null;
    if (!input.checkerPropertyId || rowProperty !== input.checkerPropertyId) {
      throw new WaveCRollbackSignal<WaveCDecideFailure>({ kind: 'NOT_FOUND' }, 'CROSS_PROPERTY');
    }
  }

  // The stored request must still match the commitment that was taken at submit time. Any
  // out-of-band edit of amount / maker / property / booking is caught here, before the decision
  // writes anything (audit finding P0-3b).
  const storedCommitment = typeof row.request_sha256 === 'string' ? row.request_sha256.toLowerCase() : null;
  if (storedCommitment === null) {
    throw new WaveCRollbackSignal<WaveCDecideFailure>(
      { kind: 'TAMPER_DETECTED', detail: 'Request carries no content commitment and cannot be decided' },
      'REQUEST_COMMITMENT_MISSING'
    );
  }
  const recomputedCommitment = computeWaveCRequestMaterialSha256FromRow(config, row);
  if (recomputedCommitment !== storedCommitment) {
    throw new WaveCRollbackSignal<WaveCDecideFailure>(
      { kind: 'TAMPER_DETECTED', detail: 'Stored request content no longer matches its commitment' },
      'REQUEST_COMMITMENT_MISMATCH'
    );
  }

  const makerUserId = String(row.maker_user_id ?? '').toLowerCase();
  if (makerUserId === input.checkerUserId.toLowerCase()) {
    throw new WaveCRollbackSignal<WaveCDecideFailure>({ kind: 'SELF_APPROVAL' }, 'SELF_APPROVAL');
  }
  // Co-approval: buyer-filed workflows are decided by an ADMIN only. Evaluated after the
  // maker/checker and existence checks so the response shape never leaks which one failed first
  // (audit finding P0-5: a colluding peer buyer can no longer rubber-stamp a buyer).
  if (!canDecideWaveCWorkflow(config.workflow, input.checkerRole)) {
    throw new WaveCRollbackSignal<WaveCDecideFailure>(
      {
        kind: 'FORBIDDEN',
        code: 'CO_APPROVAL_REQUIRED',
        detail: `${config.workflow} requests require an ADMIN co-approval; role ${input.checkerRole} cannot decide them`,
      },
      'CO_APPROVAL_REQUIRED'
    );
  }
  if (String(row.status) !== 'SUBMITTED') {
    throw new WaveCRollbackSignal<WaveCDecideFailure>({
      kind: 'ALREADY_DECIDED',
      detail: `Request is already ${String(row.status)}`,
    }, 'ALREADY_DECIDED');
  }
  const currentVersion = Number(row.row_version);
  if (!Number.isSafeInteger(currentVersion) || currentVersion !== input.expectedRowVersion) {
    throw new WaveCRollbackSignal<WaveCDecideFailure>(
      { kind: 'VERSION_CONFLICT', currentVersion: Number.isFinite(currentVersion) ? currentVersion : undefined },
      'VERSION_CONFLICT'
    );
  }

  // MFA step-up is consumed only after every non-destructive guard passed, so a stale CAS or a
  // self-approval attempt never burns the checker's single-use 300s grant.
  let mfaGrantHash: string | null = null;
  if (input.consumeStepUp) {
    const stepUp = await input.consumeStepUp();
    if (!stepUp.ok) {
      throw new WaveCRollbackSignal<WaveCDecideFailure>(
        { kind: stepUp.code === 'MFA_STEP_UP_REQUIRED' ? 'MFA_REQUIRED' : 'MFA_INVALID', code: stepUp.code, detail: stepUp.error },
        'MFA'
      );
    }
    mfaGrantHash = stepUp.mfaGrantHash;
  }

  const amountPaise =
    config.amountColumn && row[config.amountColumn] !== null && row[config.amountColumn] !== undefined
      ? Number(row[config.amountColumn])
      : null;
  const auditedVersion = input.expectedRowVersion + 1;

  // Order matters: 033y's `wave_c_guard_request_decision` trigger refuses any status transition
  // whose (workflow, target, version, event) is not already present in the HMAC chain. Writing the
  // chain row first makes the UPDATE itself a verified, non-forgeable operation.
  const audit = await appendWaveCAuditEntryTx(client, {
    tenantId: input.tenantId,
    workflow: config.workflow,
    targetId: input.requestId,
    event: input.decision,
    targetVersion: auditedVersion,
    makerUserId,
    checkerUserId: input.checkerUserId.toLowerCase(),
    amountPaise,
    reason: input.reason,
    mfaGrantHash,
    idempotencyKeyHash: input.idempotencyKeyHash,
    requestSha256: storedCommitment,
    auditKey: input.auditKey,
    createdAt: input.nowIso,
  });

  const updated = await client.query(
    `/* wcea:decide:update */
     UPDATE atithi_product_v1.${table}
        SET status = $3,
            decided_by_user_id = $4::uuid,
            decided_at = $5::timestamptz,
            row_version = row_version + 1
      WHERE tenant_id = $1::uuid
        AND id = $2::uuid
        AND status = 'SUBMITTED'
        AND row_version = $6
      RETURNING id, status, row_version, decided_by_user_id,
                decided_at::text AS decided_at_text`,
    [
      input.tenantId,
      input.requestId,
      input.decision,
      input.checkerUserId.toLowerCase(),
      input.nowIso,
      input.expectedRowVersion,
    ]
  );
  if (updated.rows.length === 0) {
    throw new WaveCRollbackSignal<WaveCDecideFailure>({ kind: 'VERSION_CONFLICT' }, 'CAS_MISS');
  }
  const updatedRow = updated.rows[0] ?? {};
  const nextVersion = Number(updatedRow.row_version ?? auditedVersion);
  if (nextVersion !== auditedVersion) {
    // The trigger guarantees `row_version = OLD.row_version + 1`; a mismatch means the UPDATE
    // touched a different row than the one we audited.
    throw new WaveCRollbackSignal<WaveCDecideFailure>({ kind: 'VERSION_CONFLICT' }, 'AUDIT_VERSION_MISMATCH');
  }

  let effectId: string | null = null;
  if (input.decision === 'APPROVED') {
    const effectIdCandidate = crypto.randomUUID();
    const counterparty =
      config.counterpartyColumn && row[config.counterpartyColumn] !== null && row[config.counterpartyColumn] !== undefined
        ? String(row[config.counterpartyColumn]).toLowerCase()
        : null;
    const property =
      config.propertyColumn && row[config.propertyColumn] !== null && row[config.propertyColumn] !== undefined
        ? String(row[config.propertyColumn]).toLowerCase()
        : null;
    const booking =
      config.bookingColumn && row[config.bookingColumn] !== null && row[config.bookingColumn] !== undefined
        ? String(row[config.bookingColumn]).toLowerCase()
        : null;
    const effect = await client.query(
      `/* wcea:effect */
       INSERT INTO atithi_product_v1.wave_c_canonical_effects
         (tenant_id, id, workflow, request_id, effect_kind, amount_paise, counterparty_user_id,
          property_id, booking_id, target_version, audit_seq, created_at)
       VALUES ($1::uuid, $2::uuid, $3, $4::uuid, $5, $6, $7::uuid, $8::uuid, $9::uuid, $10, $11, $12::timestamptz)
       ON CONFLICT (tenant_id, workflow, request_id) DO NOTHING
       RETURNING id`,
      [
        input.tenantId,
        effectIdCandidate,
        config.workflow,
        input.requestId,
        config.effectKind,
        amountPaise,
        counterparty,
        property,
        booking,
        nextVersion,
        audit.seq,
        input.nowIso,
      ]
    );
    if (effect.rows.length === 0) {
      throw new WaveCRollbackSignal<WaveCDecideFailure>(
        { kind: 'EFFECT_ALREADY_APPLIED' },
        'EFFECT_ALREADY_APPLIED'
      );
    }
    effectId = String(effect.rows[0]?.id ?? effectIdCandidate).toLowerCase();
  }

  const decidedAt = toIsoStringOrNull(updatedRow.decided_at_text ?? input.nowIso) ?? input.nowIso;
  return {
    kind: 'OK',
    workflow: config.workflow,
    requestId: input.requestId,
    status: input.decision,
    rowVersion: nextVersion,
    amountPaise: formatWaveCPaise(amountPaise),
    effectApplied: effectId !== null,
    effectId,
    audit: {
      seq: audit.seq,
      prevHash: audit.prevHash,
      entryHash: audit.entryHash,
      entryHmac: audit.entryHmac,
      hmacKeyId: audit.hmacKeyId,
    },
    decidedAt,
  };
}

export interface WaveCIdempotencyRecord {
  fingerprint: string;
  responseStatus: number;
  responseBody: Record<string, unknown>;
}

export async function loadWaveCIdempotencyRecord(
  client: QueryClientLike,
  input: { tenantId: string; actorId: string; operation: string; idempotencyKey: string }
): Promise<WaveCIdempotencyRecord | null> {
  const res = await client.query(
    `/* wcea:idem:load */
     SELECT request_fingerprint, response_status, response_body
       FROM atithi_product_v1.idempotency_keys
      WHERE tenant_id = $1::uuid
        AND actor_id = $2::uuid
        AND operation = $3
        AND idempotency_key = $4
      LIMIT 1`,
    [input.tenantId, input.actorId.toLowerCase(), input.operation, input.idempotencyKey]
  );
  const row = res.rows[0];
  if (!row) return null;
  return {
    fingerprint: String(row.request_fingerprint ?? ''),
    responseStatus: Number(row.response_status ?? 200),
    responseBody:
      row.response_body && typeof row.response_body === 'object' && !Array.isArray(row.response_body)
        ? (row.response_body as Record<string, unknown>)
        : {},
  };
}

export async function saveWaveCIdempotencyRecord(
  client: QueryClientLike,
  input: {
    tenantId: string;
    actorId: string;
    operation: string;
    idempotencyKey: string;
    fingerprint: string;
    responseStatus: number;
    responseBody: Record<string, unknown>;
    createdAt: string;
  }
): Promise<boolean> {
  const res = await client.query(
    `/* wcea:idem:save */
     INSERT INTO atithi_product_v1.idempotency_keys
       (tenant_id, actor_id, operation, idempotency_key, request_fingerprint,
        response_status, response_body, created_at)
     VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7::jsonb, $8::timestamptz)
     ON CONFLICT (tenant_id, actor_id, operation, idempotency_key) DO NOTHING
     RETURNING idempotency_key`,
    [
      input.tenantId,
      input.actorId.toLowerCase(),
      input.operation,
      input.idempotencyKey,
      input.fingerprint,
      input.responseStatus,
      JSON.stringify(input.responseBody),
      input.createdAt,
    ]
  );
  return res.rows.length > 0;
}

/** `102 Processing` marks a reserved-but-unfinished key inside `idempotency_keys`. */
export const WAVE_C_IDEMPOTENCY_PENDING_STATUS = 102;

/**
 * RESERVE-FIRST idempotency (audit finding P0-1).
 *
 * The key rows is inserted *before* any canonical write, so PostgreSQL's primary key on
 * `(tenant_id, actor_id, operation, idempotency_key)` — not application logic — is what serialises
 * two concurrent requests. A concurrent duplicate blocks on the index until the winner commits,
 * then observes `reserved: false` and replays the committed response. To read it: never `DO
 * NOTHING` without inspecting the outcome.
 */
export async function reserveWaveCIdempotencyRecord(
  client: QueryClientLike,
  input: {
    tenantId: string;
    actorId: string;
    operation: string;
    idempotencyKey: string;
    fingerprint: string;
    createdAt: string;
  }
): Promise<{ reserved: boolean }> {
  const res = await client.query(
    `/* wcea:idem:reserve */
     INSERT INTO atithi_product_v1.idempotency_keys
       (tenant_id, actor_id, operation, idempotency_key, request_fingerprint,
        response_status, response_body, created_at)
     VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, '{}'::jsonb, $7::timestamptz)
     ON CONFLICT (tenant_id, actor_id, operation, idempotency_key) DO NOTHING
     RETURNING idempotency_key`,
    [
      input.tenantId,
      input.actorId.toLowerCase(),
      input.operation,
      input.idempotencyKey,
      input.fingerprint,
      WAVE_C_IDEMPOTENCY_PENDING_STATUS,
      input.createdAt,
    ]
  );
  return { reserved: res.rows.length > 0 };
}

/**
 * Commits the response onto the reservation. Returns `false` when the row was not ours (fingerprint
 * mismatch or already finalised) — the caller MUST treat that as a conflict, never as success.
 */
export async function finalizeWaveCIdempotencyRecord(
  client: QueryClientLike,
  input: {
    tenantId: string;
    actorId: string;
    operation: string;
    idempotencyKey: string;
    fingerprint: string;
    responseStatus: number;
    responseBody: Record<string, unknown>;
  }
): Promise<boolean> {
  const res = await client.query(
    `/* wcea:idem:finalize */
     UPDATE atithi_product_v1.idempotency_keys
        SET response_status = $6,
            response_body = $7::jsonb
      WHERE tenant_id = $1::uuid
        AND actor_id = $2::uuid
        AND operation = $3
        AND idempotency_key = $4
        AND request_fingerprint = $5
        AND response_status = ${WAVE_C_IDEMPOTENCY_PENDING_STATUS}
     RETURNING idempotency_key`,
    [
      input.tenantId,
      input.actorId.toLowerCase(),
      input.operation,
      input.idempotencyKey,
      input.fingerprint,
      input.responseStatus,
      JSON.stringify(input.responseBody),
    ]
  );
  return res.rows.length > 0;
}

/**
 * Uniform idempotency pre-check: replay (same fingerprint, finished), in-flight (same fingerprint,
 * still reserved) vs. reuse (different fingerprint).
 */
export function evaluateWaveCIdempotency(input: {
  existing: WaveCIdempotencyRecord | null;
  fingerprint: string;
}): { kind: 'FRESH' } | WaveCIdempotencyReplay | { kind: 'IN_FLIGHT' } | { kind: 'CONFLICT' } {
  if (!input.existing) return { kind: 'FRESH' };
  if (input.existing.fingerprint !== input.fingerprint) return { kind: 'CONFLICT' };
  if (input.existing.responseStatus === WAVE_C_IDEMPOTENCY_PENDING_STATUS) return { kind: 'IN_FLIGHT' };
  return {
    kind: 'REPLAY',
    responseStatus: input.existing.responseStatus,
    responseBody: input.existing.responseBody,
  };
}

export function waveCIdempotencyOperation(config: WaveCWorkflowConfig, action: 'submit' | 'decide'): string {
  return `wave_c_canonical_${config.workflow.replace(/-/g, '_')}_${action}`;
}

// ---------------------------------------------------------------------------
// MFA step-up (300s, action + path + target + body bound, single use)
// ---------------------------------------------------------------------------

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

async function consumeWaveCStepUpIfRequired(input: {
  req: IncomingMessage;
  ctx: ProductApiContext;
  principal: WaveCPrincipal;
  config: WaveCWorkflowConfig;
  requestId: string;
  pathname: string;
  body: Record<string, unknown>;
  txClient: QueryClientLike;
  nowMs: number;
}): Promise<
  { ok: true; mfaGrantHash: string | null } | { ok: false; status: number; code: string; error: string }
> {
  if (!requiresWaveCMfaStepUp(input.config.workflow, input.principal.role, input.ctx.enforceAdminMfaStepUp !== false)) {
    return { ok: true, mfaGrantHash: null };
  }
  const stepUpToken = (headerValue(input.req, 'x-mfa-step-up') ?? headerValue(input.req, 'x-step-up-token') ?? '').trim();
  if (!stepUpToken) {
    return {
      ok: false,
      status: 403,
      code: 'MFA_STEP_UP_REQUIRED',
      error: '5-minute single-use action-bound MFA step-up grant is required for this canonical decision.',
    };
  }
  try {
    const intentDigest = buildStepUpIntentDigest({
      tenantId: input.principal.tenantId,
      userId: input.principal.userId,
      action: WAVE_C_STEP_UP_ACTION,
      method: 'POST',
      path: input.pathname,
      targetId: input.requestId.toLowerCase(),
      body: input.body,
    });
    await getOrInitAdminMfaService(input.ctx).consumeActionStepUp({
      tenantId: input.principal.tenantId,
      userId: input.principal.userId,
      sessionDigest: input.principal.sessionDigest,
      intentDigest,
      stepUpToken,
      nowMs: input.nowMs,
      txClient: input.txClient,
    });
    return { ok: true, mfaGrantHash: hashOpaqueToken(stepUpToken) };
  } catch (err) {
    if (err instanceof AdminMfaError) {
      return { ok: false, status: err.status, code: err.code, error: err.message };
    }
    return { ok: false, status: 403, code: 'STEP_UP_INVALID', error: 'Step-up grant verification failed.' };
  }
}

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

function validateSafeReason(
  raw: unknown
): { ok: true; reason: string } | { ok: false; code: string; error: string } {
  if (typeof raw === 'string' && CONTROL_CHARS_REGEX.test(raw)) {
    return { ok: false, code: 'INVALID_REASON', error: 'Reason must be free of control characters' };
  }
  try {
    const reason = assertSafeAuditReason(raw);
    if (reason.length < WAVE_C_MIN_REASON_LENGTH || reason.length > WAVE_C_MAX_REASON_LENGTH) {
      return {
        ok: false,
        code: 'INVALID_REASON',
        error: `Reason must be ${WAVE_C_MIN_REASON_LENGTH}-${WAVE_C_MAX_REASON_LENGTH} safe characters`,
      };
    }
    return { ok: true, reason };
  } catch (err) {
    if (err instanceof ProductApiError) return { ok: false, code: err.code, error: err.message };
    return { ok: false, code: 'INVALID_REASON', error: 'Reason must be safe text without raw PII' };
  }
}

interface WaveCDecideBody {
  decision: WaveCDecision;
  expectedRowVersion: number;
  reason: string;
}

function parseWaveCDecideBody(
  body: Record<string, unknown>
): { ok: true; value: WaveCDecideBody } | { ok: false; status: number; code: string; error: string } {
  const allowed = new Set(['decision', 'expectedRowVersion', 'reason']);
  for (const key of Object.keys(body)) {
    if (!allowed.has(key)) {
      return { ok: false, status: 400, code: 'UNKNOWN_FIELD', error: `Unknown field: ${key}` };
    }
  }
  const decision = typeof body.decision === 'string' ? body.decision.trim().toUpperCase() : '';
  if (!(WAVE_C_DECISIONS as readonly string[]).includes(decision)) {
    return { ok: false, status: 400, code: 'INVALID_DECISION', error: 'decision must be APPROVED or REJECTED' };
  }
  const version = body.expectedRowVersion;
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_ROW_VERSION',
      error: 'expectedRowVersion must be a positive integer (optimistic CAS)',
    };
  }
  const reason = validateSafeReason(body.reason);
  if (!reason.ok) return { ok: false, status: 400, code: reason.code, error: reason.error };
  return { ok: true, value: { decision: decision as WaveCDecision, expectedRowVersion: version, reason: reason.reason } };
}

interface WaveCSubmitValues {
  reason: string;
  domainValues: Array<[string, unknown]>;
}

function parseWaveCSubmitBody(
  config: WaveCWorkflowConfig,
  body: Record<string, unknown>,
  buyerContext: { buyerUserId: string | null; propertyId: string | null }
): { ok: true; value: WaveCSubmitValues } | { ok: false; status: number; code: string; error: string } {
  const allowed = new Set<string>(['reason', ...config.submitFields.map((field) => field.body)]);
  for (const key of Object.keys(body)) {
    if (!allowed.has(key)) {
      return { ok: false, status: 400, code: 'UNKNOWN_FIELD', error: `Unknown field: ${key}` };
    }
  }
  const reason = validateSafeReason(body.reason);
  if (!reason.ok) return { ok: false, status: 400, code: reason.code, error: reason.error };

  const domainValues: Array<[string, unknown]> = [];
  for (const field of config.submitFields) {
    const raw = body[field.body];
    if (raw === undefined) {
      if (field.nullable) {
        domainValues.push([field.column, null]);
        continue;
      }
      return { ok: false, status: 400, code: 'MISSING_FIELD', error: `Field ${field.body} is required` };
    }
    if (raw === null) {
      if (field.nullable) {
        domainValues.push([field.column, null]);
        continue;
      }
      if (field.kind === 'paise') {
        // An explicit JSON null is a malformed money value (422), not an absent field (400).
        return {
          ok: false,
          status: 422,
          code: 'PAISE_INVALID_TYPE',
          error: `${field.body}: Paise amounts must be decimal strings (e.g. "125000"), never null.`,
        };
      }
      return { ok: false, status: 400, code: 'MISSING_FIELD', error: `Field ${field.body} is required` };
    }
    switch (field.kind) {
      case 'uuid': {
        const value = typeof raw === 'string' ? raw.trim() : '';
        if (!STRICT_UUID_REGEX.test(value)) {
          return { ok: false, status: 400, code: 'INVALID_UUID', error: `Field ${field.body} must be a valid UUID` };
        }
        domainValues.push([field.column, value.toLowerCase()]);
        break;
      }
      case 'paise': {
        const parsed = parseWaveCPaiseString(raw);
        if (!parsed.ok) {
          // 422: syntactically-fine JSON that is semantically not a canonical paise amount.
          return { ok: false, status: 422, code: parsed.code, error: `${field.body}: ${parsed.error}` };
        }
        domainValues.push([field.column, parsed.paise]);
        break;
      }
      case 'int': {
        if (typeof raw !== 'number' || !Number.isSafeInteger(raw)) {
          return {
            ok: false,
            status: 422,
            code: 'INVALID_INTEGER',
            error: `Field ${field.body} must be an integer`,
          };
        }
        if ((field.min !== undefined && raw < field.min) || (field.max !== undefined && raw > field.max)) {
          return {
            ok: false,
            status: 422,
            code: 'INTEGER_OUT_OF_RANGE',
            error: `Field ${field.body} must be between ${field.min ?? '-inf'} and ${field.max ?? 'inf'}`,
          };
        }
        domainValues.push([field.column, raw]);
        break;
      }
      case 'date': {
        if (typeof raw !== 'string' || !isStrictIsoDate(raw.trim())) {
          return {
            ok: false,
            status: 422,
            code: 'INVALID_DATE',
            error: `Field ${field.body} must be a strict ISO date (YYYY-MM-DD)`,
          };
        }
        domainValues.push([field.column, raw.trim()]);
        break;
      }
      case 'text': {
        const value = typeof raw === 'string' ? raw.trim() : '';
        if (field.pattern && !field.pattern.test(value)) {
          return {
            ok: false,
            status: 422,
            code: 'INVALID_TEXT_FORMAT',
            error: `Field ${field.body} has an invalid format`,
          };
        }
        domainValues.push([field.column, value]);
        break;
      }
      default:
        return { ok: false, status: 400, code: 'INVALID_FIELD', error: 'Unsupported field kind' };
    }
  }

  // Buyer-scoped workflows derive ownership from the authenticated principal, never from input.
  if (config.scope === 'BUYER') {
    if (!buyerContext.buyerUserId || !buyerContext.propertyId) {
      return { ok: false, status: 403, code: 'FORBIDDEN', error: 'Buyer account is not bound to a property' };
    }
    domainValues.push(['buyer_user_id', buyerContext.buyerUserId]);
    if (config.propertyColumn && !domainValues.some(([column]) => column === config.propertyColumn)) {
      domainValues.push([config.propertyColumn, buyerContext.propertyId]);
    }
  }

  return { ok: true, value: { reason: reason.reason, domainValues } };
}

// ---------------------------------------------------------------------------
// Principal resolution
// ---------------------------------------------------------------------------

async function resolvePrincipal(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: WaveCCanonicalEffectsApiContext
): Promise<WaveCPrincipal | null> {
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
    auth.authMethod === 'cookie' && auth.cookieSession ? auth.cookieSession.sessionDigest : auth.tokenHash;
  return {
    userId: auth.claims.sub.toLowerCase(),
    tenantId: auth.claims.tenantId.toLowerCase(),
    role: auth.claims.role,
    sessionDigest,
  };
}

/**
 * Resolves the property a referenced booking belongs to. Used by buyer-scoped workflows so a
 * buyer can never file an approval request against another property's booking (IDOR -> 404).
 */
async function loadBookingProperty(
  client: QueryClientLike,
  input: { tenantId: string; bookingId: string }
): Promise<string | null> {
  const res = await client.query(
    `/* wcea:booking:context */
     SELECT property_id
       FROM atithi_product_v1.bookings
      WHERE tenant_id = $1::uuid AND id = $2::uuid
      LIMIT 1`,
    [input.tenantId, input.bookingId]
  );
  const row = res.rows[0];
  if (!row || !row.property_id) return null;
  return String(row.property_id).toLowerCase();
}

async function loadBuyerContext(
  client: QueryClientLike,
  principal: WaveCPrincipal
): Promise<{ active: boolean; buyerUserId: string; propertyId: string | null }> {
  const res = await client.query(
    `/* wcea:buyer:context */
     SELECT property_id, active
       FROM atithi_product_v1.users
      WHERE tenant_id = $1::uuid AND id = $2::uuid
      LIMIT 1`,
    [principal.tenantId, principal.userId]
  );
  const row = res.rows[0];
  if (!row || row.active !== true) {
    return { active: false, buyerUserId: principal.userId, propertyId: null };
  }
  return {
    active: true,
    buyerUserId: principal.userId,
    propertyId: row.property_id ? String(row.property_id).toLowerCase() : null,
  };
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

export function mapWaveCDecideFailure(
  failure: WaveCDecideFailure
): { status: number; code: string; error: string; extra?: Record<string, unknown> } {
  switch (failure.kind) {
    case 'NOT_FOUND':
      return { status: 404, code: 'NOT_FOUND', error: 'Approval request not found' };
    case 'FORBIDDEN':
      return {
        status: 403,
        code: failure.code ?? 'FORBIDDEN',
        error: failure.detail ?? 'Not authorized for this approval',
      };
    case 'SELF_APPROVAL':
      return {
        status: 403,
        code: 'SELF_APPROVAL_FORBIDDEN',
        error: 'Maker-checker rule: requester cannot decide their own submission',
      };
    case 'ALREADY_DECIDED':
      return { status: 409, code: 'ALREADY_DECIDED', error: failure.detail ?? 'Approval already decided' };
    case 'VERSION_CONFLICT':
      return {
        status: 409,
        code: 'VERSION_CONFLICT',
        error: 'Row version mismatch; refresh and retry with the current expectedRowVersion',
        ...(failure.currentVersion !== undefined ? { currentRowVersion: failure.currentVersion } : {}),
      };
    case 'EFFECT_ALREADY_APPLIED':
      return {
        status: 409,
        code: 'EFFECT_ALREADY_APPLIED',
        error: 'Canonical effect for this request was already applied',
      };
    case 'IDEMPOTENCY_CONFLICT':
      return {
        status: 409,
        code: 'IDEMPOTENCY_KEY_REUSED',
        error: 'Idempotency-Key was already used with a different request payload',
      };
    case 'MFA_REQUIRED':
      return {
        status: 403,
        code: 'MFA_STEP_UP_REQUIRED',
        error: '5-minute single-use action-bound MFA step-up grant is required for this canonical decision.',
      };
    case 'MFA_INVALID':
      return {
        status: 403,
        code: failure.code ?? 'STEP_UP_INVALID',
        error: failure.detail ?? 'Step-up grant verification failed.',
      };
    case 'TAMPER_DETECTED':
      return {
        status: 409,
        code: 'REQUEST_COMMITMENT_MISMATCH',
        error: failure.detail ?? 'Stored request content does not match its signed commitment',
      };
    case 'IDEMPOTENCY_IN_FLIGHT':
      return {
        status: 409,
        code: 'IDEMPOTENCY_IN_FLIGHT',
        error: 'A request with this Idempotency-Key is still in progress; retry shortly',
      };
    case 'INVALID_STATE':
      return { status: 409, code: 'INVALID_STATE', error: failure.detail ?? 'Request is not in a decidable state' };
    default:
      return { status: 400, code: 'VALIDATION_FAILED', error: 'Approval decision rejected' };
  }
}

async function handleWaveCSubmit(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: WaveCCanonicalEffectsApiContext,
  principal: WaveCPrincipal,
  route: WaveCRoute
): Promise<void> {
  const config = getWaveCWorkflowConfig(route.workflow);
  if (req.method?.toUpperCase() !== 'POST') {
    setMethodAllowHeader(res, ['POST']); // RFC 9110 15.5.6
    sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only POST is allowed for canonical approval submissions');
    return;
  }
  if (!canSubmitWaveCWorkflow(config.workflow, principal.role)) {
    sendErr(res, 403, 'FORBIDDEN', `Role ${principal.role} is not permitted to file ${config.workflow} requests`);
    return;
  }
  const idem = readIdempotencyKey(req);
  if (!idem.ok) {
    sendErr(res, 400, idem.code, idem.error);
    return;
  }
  const bodyRes = await readJsonBody(req);
  if (!bodyRes.ok) {
    sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
    return;
  }

  let auditKey: WaveCAuditHmacKeyMaterial;
  try {
    auditKey = resolveWaveCAuditKeyForCtx(ctx);
  } catch {
    sendErr(res, 503, 'AUDIT_HMAC_KEY_UNAVAILABLE', 'Canonical audit signing key is not configured');
    return;
  }

  const pool = await requireSafePool(res, ctx);
  if (!pool) return;

  const txOpts = { tenantId: principal.tenantId, ...(ctx.txRole ? { role: ctx.txRole } : {}) };
  const operation = waveCIdempotencyOperation(config, 'submit');
  const fingerprint = computeWaveCRequestFingerprint({
    operation,
    routePath: route.pathname,
    body: bodyRes.value,
  });

  type SubmitOutcome =
    | { kind: 'OK'; payload: Record<string, unknown>; status: number }
    | WaveCIdempotencyReplay
    | { kind: 'CONFLICT' }
    | { kind: 'IN_FLIGHT' }
    | { kind: 'INVALID'; status: number; code: string; error: string };

  let outcome: SubmitOutcome;
  try {
    outcome = await withTenantTx(pool, txOpts, async (client): Promise<SubmitOutcome> => {
      const nowIso = new Date(ctx.productApiCtx.nowMs()).toISOString();

      // RESERVE FIRST. The UNIQUE (tenant_id, actor_id, operation, idempotency_key) constraint --
      // not an application-level read-then-write -- decides who owns the key. A concurrent
      // duplicate blocks here until the winner commits, then observes `reserved: false`, so it can
      // never create a second request row or a second audit entry (audit finding P0-1).
      const reservation = await reserveWaveCIdempotencyRecord(client, {
        tenantId: principal.tenantId,
        actorId: principal.userId,
        operation,
        idempotencyKey: idem.key,
        fingerprint,
        createdAt: nowIso,
      });
      if (!reservation.reserved) {
        const existing = await loadWaveCIdempotencyRecord(client, {
          tenantId: principal.tenantId,
          actorId: principal.userId,
          operation,
          idempotencyKey: idem.key,
        });
        const idemState = evaluateWaveCIdempotency({ existing, fingerprint });
        if (idemState.kind === 'REPLAY') return idemState;
        if (idemState.kind === 'IN_FLIGHT') return { kind: 'IN_FLIGHT' };
        if (idemState.kind === 'CONFLICT') return { kind: 'CONFLICT' };
        // Reserved but unreadable is an integrity failure, never a success.
        throw new WaveCRollbackSignal<WaveCDecideFailure>(
          { kind: 'IDEMPOTENCY_CONFLICT' },
          'IDEMPOTENCY_RESERVATION_UNREADABLE'
        );
      }

      let buyerContext: { active: boolean; buyerUserId: string; propertyId: string | null } = {
        active: true,
        buyerUserId: principal.userId,
        propertyId: null,
      };
      if (config.scope === 'BUYER') {
        buyerContext = await loadBuyerContext(client, principal);
        if (!buyerContext.active) {
          return { kind: 'INVALID', status: 403, code: 'FORBIDDEN', error: 'Account is inactive' };
        }
      }
      const parsed = parseWaveCSubmitBody(config, bodyRes.value, {
        buyerUserId: buyerContext.buyerUserId,
        propertyId: buyerContext.propertyId,
      });
      if (!parsed.ok) {
        return { kind: 'INVALID', status: parsed.status, code: parsed.code, error: parsed.error };
      }

      // Buyer scope: a referenced booking must live in the caller's own property (404, not 403).
      const bookingColumn = config.bookingColumn;
      if (config.scope === 'BUYER' && bookingColumn) {
        const bookingEntry = parsed.value.domainValues.find(([column]) => column === bookingColumn);
        const bookingId = bookingEntry && typeof bookingEntry[1] === 'string' ? bookingEntry[1] : null;
        if (!bookingId) {
          return { kind: 'INVALID', status: 404, code: 'NOT_FOUND', error: 'Referenced booking not found' };
        }
        const bookingProperty = await loadBookingProperty(client, {
          tenantId: principal.tenantId,
          bookingId,
        });
        if (!bookingProperty || bookingProperty !== buyerContext.propertyId) {
          return { kind: 'INVALID', status: 404, code: 'NOT_FOUND', error: 'Referenced booking not found' };
        }
      }

      const requestId = crypto.randomUUID();
      const idempotencyKeyHash = hashWaveCIdempotencyKey(idem.key);
      const inserted = await insertWaveCRequestTx(client, {
        config,
        tenantId: principal.tenantId,
        requestId,
        makerUserId: principal.userId,
        reason: parsed.value.reason,
        domainValues: parsed.value.domainValues,
        idempotencyKeyHash,
        createdAt: nowIso,
      });
      const insertedRow = inserted.row;

      const amountColumn = config.amountColumn;
      const submittedAmount =
        amountColumn === null
          ? null
          : (() => {
              const match = parsed.value.domainValues.find(([column]) => column === amountColumn);
              return match && typeof match[1] === 'number' ? (match[1] as number) : null;
            })();

      const audit = await appendWaveCAuditEntryTx(client, {
        tenantId: principal.tenantId,
        workflow: config.workflow,
        targetId: requestId,
        event: 'SUBMITTED',
        targetVersion: Number(insertedRow.row_version ?? 1),
        makerUserId: principal.userId,
        checkerUserId: null,
        amountPaise: submittedAmount,
        reason: parsed.value.reason,
        mfaGrantHash: null,
        idempotencyKeyHash,
        requestSha256: inserted.requestSha256,
        auditKey,
        createdAt: nowIso,
      });

      const payload: Record<string, unknown> = {
        ok: true,
        workflow: config.workflow,
        requestId,
        status: 'SUBMITTED',
        rowVersion: Number(insertedRow.row_version ?? 1),
        amountPaise: formatWaveCPaise(submittedAmount),
        makerUserId: principal.userId,
        requestSha256: inserted.requestSha256,
        audit: {
          seq: audit.seq,
          prevHash: audit.prevHash,
          entryHash: audit.entryHash,
          entryHmac: audit.entryHmac,
          hmacKeyId: audit.hmacKeyId,
        },
        createdAt: toIsoStringOrNull(insertedRow.created_at_text ?? nowIso) ?? nowIso,
        idempotentReplay: false,
      };

      // The reservation is finalised inside the same transaction. `false` means another writer owns
      // the key (or it is already finalised) -- roll back instead of reporting success.
      const finalised = await finalizeWaveCIdempotencyRecord(client, {
        tenantId: principal.tenantId,
        actorId: principal.userId,
        operation,
        idempotencyKey: idem.key,
        fingerprint,
        responseStatus: 201,
        responseBody: payload,
      });
      if (!finalised) {
        throw new WaveCRollbackSignal<WaveCDecideFailure>(
          { kind: 'IDEMPOTENCY_CONFLICT' },
          'IDEMPOTENCY_FINALIZE_LOST'
        );
      }
      return { kind: 'OK', payload, status: 201 };
    });
  } catch (err) {
    if (err instanceof WaveCRollbackSignal) {
      const mapped = mapWaveCDecideFailure(err.outcome as WaveCDecideFailure);
      sendErr(res, mapped.status, mapped.code, mapped.error, mapped.extra);
      return;
    }
    const mapped = mapPgError(err);
    sendErr(res, mapped.status, mapped.code, mapped.error);
    return;
  }

  if (outcome.kind === 'CONFLICT') {
    sendErr(res, 409, 'IDEMPOTENCY_KEY_REUSED', 'Idempotency-Key was already used with a different request payload');
    return;
  }
  if (outcome.kind === 'IN_FLIGHT') {
    sendErr(res, 409, 'IDEMPOTENCY_IN_FLIGHT', 'A request with this Idempotency-Key is still in progress; retry shortly');
    return;
  }
  if (outcome.kind === 'INVALID') {
    sendErr(res, outcome.status, outcome.code, outcome.error);
    return;
  }
  if (outcome.kind === 'REPLAY') {
    sendJson(res, outcome.responseStatus, { ...outcome.responseBody, idempotentReplay: true });
    return;
  }
  sendJson(res, outcome.status, outcome.payload);
}

async function handleWaveCDecide(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: WaveCCanonicalEffectsApiContext,
  principal: WaveCPrincipal,
  route: WaveCRoute
): Promise<void> {
  const config = getWaveCWorkflowConfig(route.workflow);
  if (req.method?.toUpperCase() !== 'POST') {
    setMethodAllowHeader(res, ['POST']); // RFC 9110 15.5.6
    sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only POST is allowed for canonical approval decisions');
    return;
  }
  const requestId = (route.requestId ?? '').toLowerCase();
  if (!STRICT_UUID_REGEX.test(requestId)) {
    sendErr(res, 400, 'INVALID_ID', 'Approval request ID must be a valid UUID');
    return;
  }
  const idem = readIdempotencyKey(req);
  if (!idem.ok) {
    sendErr(res, 400, idem.code, idem.error);
    return;
  }
  const bodyRes = await readJsonBody(req);
  if (!bodyRes.ok) {
    sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
    return;
  }
  const parsedBody = parseWaveCDecideBody(bodyRes.value);
  if (!parsedBody.ok) {
    sendErr(res, parsedBody.status, parsedBody.code, parsedBody.error);
    return;
  }

  let auditKey: WaveCAuditHmacKeyMaterial;
  try {
    auditKey = resolveWaveCAuditKeyForCtx(ctx);
  } catch {
    sendErr(res, 503, 'AUDIT_HMAC_KEY_UNAVAILABLE', 'Canonical audit signing key is not configured');
    return;
  }

  const pool = await requireSafePool(res, ctx);
  if (!pool) return;

  const txOpts = { tenantId: principal.tenantId, ...(ctx.txRole ? { role: ctx.txRole } : {}) };
  const operation = waveCIdempotencyOperation(config, 'decide');
  const fingerprint = computeWaveCRequestFingerprint({
    operation,
    routePath: route.pathname,
    body: bodyRes.value,
  });

  type DecideWrapper =
    | { kind: 'RESULT'; outcome: WaveCDecideTxOutcome }
    | { kind: 'INVALID'; status: number; code: string; error: string };

  let outcome: DecideWrapper;
  try {
    outcome = await withTenantTx(pool, txOpts, async (client): Promise<DecideWrapper> => {
      const nowMs = ctx.productApiCtx.nowMs();
      const nowIso = new Date(nowMs).toISOString();

      // RESERVE FIRST: two concurrent identical decisions on the same key can never both apply an
      // effect. The loser blocks on the unique index and then replays the winner (audit finding P0-1).
      const reservation = await reserveWaveCIdempotencyRecord(client, {
        tenantId: principal.tenantId,
        actorId: principal.userId,
        operation,
        idempotencyKey: idem.key,
        fingerprint,
        createdAt: nowIso,
      });
      if (!reservation.reserved) {
        const existing = await loadWaveCIdempotencyRecord(client, {
          tenantId: principal.tenantId,
          actorId: principal.userId,
          operation,
          idempotencyKey: idem.key,
        });
        const idemState = evaluateWaveCIdempotency({ existing, fingerprint });
        if (idemState.kind === 'REPLAY') return { kind: 'RESULT', outcome: idemState };
        if (idemState.kind === 'IN_FLIGHT') {
          return { kind: 'RESULT', outcome: { kind: 'IDEMPOTENCY_IN_FLIGHT' } };
        }
        if (idemState.kind === 'CONFLICT') {
          return { kind: 'RESULT', outcome: { kind: 'IDEMPOTENCY_CONFLICT' } };
        }
        throw new WaveCRollbackSignal<WaveCDecideFailure>(
          { kind: 'IDEMPOTENCY_CONFLICT' },
          'IDEMPOTENCY_RESERVATION_UNREADABLE'
        );
      }

      let buyerContext: { active: boolean; buyerUserId: string; propertyId: string | null } = {
        active: true,
        buyerUserId: principal.userId,
        propertyId: null,
      };
      if (config.scope === 'BUYER') {
        buyerContext = await loadBuyerContext(client, principal);
        if (!buyerContext.active) {
          return { kind: 'INVALID', status: 403, code: 'FORBIDDEN', error: 'Account is inactive' };
        }
      }

      // NOTE: on any canonical failure `applyWaveCCanonicalDecisionTx` throws
      // `WaveCRollbackSignal`. We deliberately let it escape the transaction callback so
      // `withTenantTx` issues a ROLLBACK and no partial effect can commit.
      const result = await applyWaveCCanonicalDecisionTx(client, {
        config,
        tenantId: principal.tenantId,
        requestId,
        checkerUserId: principal.userId,
        checkerRole: principal.role,
        checkerPropertyId: buyerContext.propertyId,
        expectedRowVersion: parsedBody.value.expectedRowVersion,
        decision: parsedBody.value.decision,
        reason: parsedBody.value.reason,
        idempotencyKeyHash: hashWaveCIdempotencyKey(idem.key),
        nowIso,
        auditKey,
        consumeStepUp: async () => {
          const stepUp = await consumeWaveCStepUpIfRequired({
            req,
            ctx: ctx.productApiCtx,
            principal,
            config,
            requestId,
            pathname: route.pathname,
            body: bodyRes.value,
            txClient: client,
            nowMs: ctx.productApiCtx.nowMs(),
          });
          if (!stepUp.ok) return { ok: false, code: stepUp.code, error: stepUp.error, status: stepUp.status };
          return { ok: true, mfaGrantHash: stepUp.mfaGrantHash };
        },
      });
      const payload: Record<string, unknown> = {
        ok: true,
        workflow: result.workflow,
        requestId: result.requestId,
        status: result.status,
        rowVersion: result.rowVersion,
        amountPaise: result.amountPaise,
        effectApplied: result.effectApplied,
        effectId: result.effectId,
        checkerUserId: principal.userId,
        audit: result.audit,
        decidedAt: result.decidedAt,
        idempotentReplay: false,
      };
      const finalised = await finalizeWaveCIdempotencyRecord(client, {
        tenantId: principal.tenantId,
        actorId: principal.userId,
        operation,
        idempotencyKey: idem.key,
        fingerprint,
        responseStatus: 200,
        responseBody: payload,
      });
      if (!finalised) {
        throw new WaveCRollbackSignal<WaveCDecideFailure>(
          { kind: 'IDEMPOTENCY_CONFLICT' },
          'IDEMPOTENCY_FINALIZE_LOST'
        );
      }
      return { kind: 'RESULT', outcome: result };
    });
  } catch (err) {
    if (err instanceof WaveCRollbackSignal) {
      const failed = err.outcome as WaveCDecideFailure;
      const mapped = mapWaveCDecideFailure(failed);
      sendErr(res, mapped.status, mapped.code, mapped.error, mapped.extra);
      return;
    }
    const mapped = mapPgError(err);
    sendErr(res, mapped.status, mapped.code, mapped.error);
    return;
  }

  if (outcome.kind === 'INVALID') {
    sendErr(res, outcome.status, outcome.code, outcome.error);
    return;
  }
  const result = outcome.outcome;
  if (result.kind === 'REPLAY') {
    sendJson(res, result.responseStatus, { ...result.responseBody, idempotentReplay: true });
    return;
  }
  if (result.kind !== 'OK') {
    const mapped = mapWaveCDecideFailure(result);
    sendErr(res, mapped.status, mapped.code, mapped.error, mapped.extra);
    return;
  }
  sendOk(res, 200, {
    workflow: result.workflow,
    requestId: result.requestId,
    status: result.status,
    rowVersion: result.rowVersion,
    amountPaise: result.amountPaise,
    effectApplied: result.effectApplied,
    effectId: result.effectId,
    checkerUserId: principal.userId,
    audit: result.audit,
    decidedAt: result.decidedAt,
    idempotentReplay: false,
  });
}

/**
 * Router entry point. Returns `false` when the request is not a Wave C canonical-effects route
 * so the caller can fall through to the rest of the API surface.
 */
export async function handleWaveCCanonicalEffectsRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: WaveCCanonicalEffectsApiContext
): Promise<boolean> {
  const rawUrl = req.url ?? '/';
  const pathname = new URL(rawUrl, 'http://127.0.0.1').pathname;
  const route = matchWaveCRoute(pathname);
  if (!route) return false;

  try {
    const principal = await resolvePrincipal(req, res, ctx);
    if (!principal) return true;

    const config = getWaveCWorkflowConfig(route.workflow);
    if (route.scope !== config.scope) {
      // Never leak which scope a workflow belongs to.
      sendErr(res, 404, 'NOT_FOUND', 'Approval workflow not found');
      return true;
    }
    if (principal.role === 'WORKER') {
      sendErr(res, 403, 'FORBIDDEN', 'Worker accounts are not permitted to access canonical approvals');
      return true;
    }
    if (
      !canSubmitWaveCWorkflow(config.workflow, principal.role) &&
      !canDecideWaveCWorkflow(config.workflow, principal.role)
    ) {
      sendErr(res, 403, 'FORBIDDEN', `Role ${principal.role} is not permitted to access ${config.workflow} approvals`);
      return true;
    }

    if (route.action === 'submit') {
      await handleWaveCSubmit(req, res, ctx, principal, route);
      return true;
    }
    await handleWaveCDecide(req, res, ctx, principal, route);
    return true;
  } catch (err) {
    if (err instanceof WaveCRollbackSignal) {
      const mapped = mapWaveCDecideFailure(err.outcome as WaveCDecideFailure);
      sendErr(res, mapped.status, mapped.code, mapped.error, mapped.extra);
      return true;
    }
    const mapped = mapPgError(err);
    sendErr(res, mapped.status, mapped.code, mapped.error);
    return true;
  }
}
