import { exactLegacyPaise } from './legacyMoney';
/**
 * AtithiOps V14.55 — Wave E Hardened Commercial, GST Ledger, Non-Cash Credits,
 * Approved Ad Slots & Referrals Router (`/api/v1/commercial/*`)
 *
 * Security & Compliance Guarantees:
 *   - PACK-W94 cookie-auth parity: `authenticateProductRequest` (HttpOnly `__Host-ao_session` cookie +
 *     strict same-Origin/CSRF on mutations -> 403, Bearer fallback); missing/invalid/revoked -> 401.
 *   - 60s TTL restricted DB role guard (`!rolsuper && !rolbypassrls` -> 503 DB_ROLE_UNSAFE).
 *   - Forced-RLS tenant-scoped transactions (`withTenantTx`).
 *   - Atomic Rule 46 FY serials (<= 16 chars) via `gst_serial_counters`.
 *   - Immutable `gst_invoices`, `gst_adjustment_notes`, `service_credit_ledger`, `referral_attributions`.
 *   - Closed-system non-cash credits serialized via `pg_advisory_xact_lock` + `payload_sha256` replay check.
 *   - Strict approved ad slot enum (no banners, pop-ups, or worker-DB unlock types).
 *   - `issue_date::text` avoids `TZ=Asia/Kolkata` Date off-by-one shifts.
 *   - `created_at::text` preserves PG16 microsecond precision in keyset cursors.
 *   - SQLSTATE `22007` mapped to `INVALID_CURSOR` strictly inside cursor-bearing list queries.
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
  authenticateProductRequest,
  type ProductApiContext,
  type ProductRole,
} from './productApi';
import { getIstIsoDate } from './pilotOpsApi';
import { containsObviousRawPii, parseIsoDate } from './waveBApi';
import { setMethodAllowHeader } from './v4MethodAllowHeader';

const COMMERCIAL_PREFIX = '/api/v1/commercial/';
const MAX_BODY_BYTES = 64 * 1024;
const MAX_SINGLE_AMOUNT_PAISE = 10_000_000_000; // ₹10 crore safety bound (well below MAX_SAFE_INTEGER)
const MAX_RULE_46_SEQ = 9_999_999; // 7 digits -> AO2627INV9999999 = 16 chars max
const CONTROL_CHARS_REGEX = /[\u0000-\u001F\u007F]/;
const EMAIL_REGEX = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const SAC_CODE_REGEX = /^[0-9]{6}$/;
const FY_CODE_REGEX = /^[0-9]{2}-[0-9]{2}$/;
const IDEMPOTENCY_KEY_REGEX = /^[A-Za-z0-9._:-]{1,128}$/;
const ATTRIBUTION_CODE_REGEX = /^[A-Z0-9-]{4,32}$/;

export const APPROVED_AD_SLOT_TYPES = [
  'SPONSORED_URGENT_SHIFT',
  'PREFERRED_AGENCY',
  'B2B_PARTNER_CARD',
] as const;
export const ALLOWED_GST_RATE_BPS = [0, 500, 1200, 1800, 2800] as const;
export type ApprovedAdSlotType = (typeof APPROVED_AD_SLOT_TYPES)[number];
export type GstDocKind = 'INV' | 'CN' | 'DN';
export type GstNoteKind = 'CN' | 'DN';
export type CreditEntryKind = 'GRANT' | 'CONSUME' | 'EXPIRE';

export const WAVE_E_DB_ROLE_CACHE_TTL_MS = 60_000;

export interface WaveEApiContext {
  pool: QueryablePool | null;
  productApiCtx: ProductApiContext;
  txRole?: 'app_runtime';
}

interface WaveEPrincipal {
  userId: string;
  tenantId: string;
  role: ProductRole;
}

const verifiedRoleCache = new WeakMap<
  QueryablePool,
  { isSafe: boolean; checkedAtMs: number }
>();

export function clearWaveERestrictedDbRoleCacheForPool(pool: QueryablePool): void {
  verifiedRoleCache.delete(pool);
}

/**
 * Derives Indian Financial Year code (`YY-YY`, April 1 -> March 31) from a strict `YYYY-MM-DD` date.
 */
export function deriveIndianFyCode(isoDate: string): string {
  if (!parseIsoDate(isoDate)) {
    throw new Error(`Invalid ISO date for FY derivation: ${isoDate}`);
  }
  const year = Number(isoDate.slice(0, 4));
  const month = Number(isoDate.slice(5, 7));
  const startYear = month >= 4 ? year : year - 1;
  const endYear = startYear + 1;
  return `${String(startYear % 100).padStart(2, '0')}-${String(endYear % 100).padStart(2, '0')}`;
}

/**
 * Formats a GST Rule 46 compliant document serial strictly <= 16 characters (e.g. `AO2627INV000001`).
 */
export function formatRule46Serial(fyCode: string, docKind: GstDocKind, seq: number): string {
  if (!FY_CODE_REGEX.test(fyCode)) {
    throw new Error(`Invalid FY code: ${fyCode}`);
  }
  if (!Number.isSafeInteger(seq) || seq < 1 || seq > MAX_RULE_46_SEQ) {
    throw new Error('RULE_46_SERIAL_OVERFLOW');
  }
  const fyDigits = fyCode.replace('-', '');
  const seqStr = String(seq).padStart(6, '0');
  const serial = `AO${fyDigits}${docKind}${seqStr}`;
  if (serial.length > 16) {
    throw new Error('RULE_46_SERIAL_OVERFLOW');
  }
  return serial;
}

export function computeCreditPayloadSha256(input: {
  orgUserId: string;
  entryKind: CreditEntryKind;
  deltaPaise: number;
  referenceNote: string;
}): string {
  const canonical = JSON.stringify({
    orgUserId: input.orgUserId.toLowerCase(),
    entryKind: input.entryKind,
    deltaPaise: input.deltaPaise,
    referenceNote: input.referenceNote.trim(),
  });
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export function containsCommercialPii(raw: string): boolean {
  return containsObviousRawPii(raw) || EMAIL_REGEX.test(raw);
}

/**
 * Returns true iff `isoDate` falls inside the currently open Indian Financial Year (Asia/Kolkata).
 */
export function isInOpenIndianFy(isoDate: string, now: Date = new Date()): boolean {
  if (!parseIsoDate(isoDate)) return false;
  return deriveIndianFyCode(isoDate) === deriveIndianFyCode(getIstIsoDate(now));
}

/**
 * Validates `gstPaise` against `Math.round(taxablePaise * rateBps / 10000)` using allowlisted
 * Indian GST rate slabs `[0, 500, 1200, 1800, 2800]` (bps). When `gstRateBps` is omitted,
 * accepts an exact match against any allowlisted slab (default 1800 bps for staffing SAC).
 */
export function isValidGstAmount(
  taxablePaise: number,
  gstPaise: number,
  gstRateBps?: number
): boolean {
  if (!Number.isSafeInteger(taxablePaise) || taxablePaise < 0) return false;
  if (!Number.isSafeInteger(gstPaise) || gstPaise < 0) return false;
  if (gstRateBps !== undefined) {
    if (!(ALLOWED_GST_RATE_BPS as readonly number[]).includes(gstRateBps)) return false;
    return gstPaise === Math.round((taxablePaise * gstRateBps) / 10000);
  }
  return ALLOWED_GST_RATE_BPS.some(
    (rateBps) => gstPaise === Math.round((taxablePaise * rateBps) / 10000)
  );
}

/**
 * Resolves the effective allowlisted Indian GST rate slab (bps) for persistence on `gst_invoices`.
 * Prefers 1800 bps when omitted and exact-matching (including zero taxable/zero GST).
 */
export function resolveGstRateBps(
  taxablePaise: number,
  gstPaise: number,
  explicitRateBps?: number
): number {
  if (explicitRateBps !== undefined) {
    if (!(ALLOWED_GST_RATE_BPS as readonly number[]).includes(explicitRateBps)) {
      throw new Error(`Unsupported GST rate slab: ${explicitRateBps}`);
    }
    return explicitRateBps;
  }
  if (gstPaise === Math.round((taxablePaise * 1800) / 10000)) {
    return 1800;
  }
  const matched = ALLOWED_GST_RATE_BPS.find(
    (rateBps) => gstPaise === Math.round((taxablePaise * rateBps) / 10000)
  );
  if (matched === undefined) {
    throw new Error('gstPaise does not match an allowlisted Indian GST rate slab');
  }
  return matched;
}

const uuidSchema = z.string().check(z.refine((v) => STRICT_UUID_REGEX.test(v)));
const isoDateSchema = z.string().check(z.refine((v) => Boolean(parseIsoDate(v))));
const isoTimestampSchema = z.string().check(
  z.refine((v) => {
    if (CONTROL_CHARS_REGEX.test(v) || v.length < 10 || v.length > 64) return false;
    return Number.isFinite(Date.parse(v));
  })
);
const boundedText = (max: number) =>
  z.string().check(
    z.minLength(1),
    z.maxLength(max),
    z.refine((v) => v.trim().length > 0 && !CONTROL_CHARS_REGEX.test(v))
  );

const invoiceCreateSchema = z.strictObject({
  bookingId: z.optional(z.nullable(uuidSchema)),
  orgUserId: uuidSchema,
  taxablePaise: z.number().check(z.int(), z.minimum(0), z.maximum(MAX_SINGLE_AMOUNT_PAISE)),
  gstPaise: z.number().check(z.int(), z.minimum(0), z.maximum(MAX_SINGLE_AMOUNT_PAISE)),
  gstRateBps: z.optional(z.number().check(z.int(), z.minimum(0), z.maximum(2800))),
  sacCode: z.string().check(z.refine((v) => SAC_CODE_REGEX.test(v))),
  issueDate: isoDateSchema,
});

const adjustmentNoteCreateSchema = z.strictObject({
  invoiceId: uuidSchema,
  noteKind: z.enum(['CN', 'DN']),
  amountPaise: z.number().check(z.int(), z.minimum(1), z.maximum(MAX_SINGLE_AMOUNT_PAISE)),
  reason: boundedText(200),
  issueDate: isoDateSchema,
});

const creditEntryCreateSchema = z.strictObject({
  orgUserId: z.optional(uuidSchema),
  entryKind: z.enum(['GRANT', 'CONSUME', 'EXPIRE']),
  deltaPaise: z.number().check(
    z.int(),
    z.minimum(-MAX_SINGLE_AMOUNT_PAISE),
    z.maximum(MAX_SINGLE_AMOUNT_PAISE),
    z.refine((v) => v !== 0)
  ),
  referenceNote: boundedText(200),
  idempotencyKey: z.string().check(z.refine((v) => IDEMPOTENCY_KEY_REGEX.test(v))),
});

const adSlotCreateSchema = z.strictObject({
  slotType: z.enum(APPROVED_AD_SLOT_TYPES),
  sponsorUserId: uuidSchema,
  title: boundedText(120),
  active: z.optional(z.boolean()),
  startsAt: isoTimestampSchema,
  endsAt: isoTimestampSchema,
});

const referralCreateSchema = z.strictObject({
  referrerUserId: uuidSchema,
  referredUserId: uuidSchema,
  attributionCode: z.string().check(z.refine((v) => ATTRIBUTION_CODE_REGEX.test(v))),
});

const INVOICE_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'created_at', pgType: 'timestamptz', defaultDir: 'desc' },
  issueDate: { sqlExpr: 'issue_date', pgType: 'date', defaultDir: 'desc' },
  totalPaise: { sqlExpr: 'total_paise', pgType: 'bigint', defaultDir: 'desc' },
};

const NOTE_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'n.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
  issueDate: { sqlExpr: 'n.issue_date', pgType: 'date', defaultDir: 'desc' },
  amountPaise: { sqlExpr: 'n.amount_paise', pgType: 'bigint', defaultDir: 'desc' },
};

const CREDIT_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'created_at', pgType: 'timestamptz', defaultDir: 'desc' },
  deltaPaise: { sqlExpr: 'delta_paise', pgType: 'bigint', defaultDir: 'desc' },
};

const AD_SLOT_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'created_at', pgType: 'timestamptz', defaultDir: 'desc' },
  startsAt: { sqlExpr: 'starts_at', pgType: 'timestamptz', defaultDir: 'asc' },
  endsAt: { sqlExpr: 'ends_at', pgType: 'timestamptz', defaultDir: 'asc' },
};

const REFERRAL_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'created_at', pgType: 'timestamptz', defaultDir: 'desc' },
};

class KeysetCursorError extends Error {
  constructor() {
    super('Invalid pagination cursor');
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

function sendOk<T>(res: ServerResponse, status: number, data: T): void {
  sendJson(res, status, { ok: true, data });
}

function sendErr(res: ServerResponse, status: number, code: string, error: string): void {
  sendJson(res, status, { ok: false, error, code });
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

/**
 * PACK-W94: cookie-auth parity with waveKApi.ts (PACK-W81).
 * Delegates to `authenticateProductRequest`: HttpOnly `__Host-ao_session` cookie sessions
 * (strict same-Origin + session-bound CSRF on state-changing methods) plus Bearer fallback.
 * Fail-closed: writes 403 (ORIGIN_FORBIDDEN / CSRF_INVALID) or 401 and returns null.
 */
async function resolveProductPrincipal(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: WaveEApiContext
): Promise<WaveEPrincipal | null> {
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
  if (cached && cached.isSafe && nowMs - cached.checkedAtMs < WAVE_E_DB_ROLE_CACHE_TTL_MS) {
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
          `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`
        );
        row = q.rows[0];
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
          console.warn(`[wave-e-api] ensureRestrictedDbRole rollback failed code=${safeCode}`);
        }
        return 'unavailable';
      } finally {
        client.release(releaseErr);
      }
    } else {
      const q = await pool.query(
        `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`
      );
      row = q.rows[0];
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
  ctx: WaveEApiContext
): Promise<QueryablePool | null> {
  if (!ctx.pool) {
    sendErr(res, 503, 'DB_UNAVAILABLE', 'Database persistence unavailable');
    return null;
  }
  const roleState = await ensureRestrictedDbRole(ctx.pool, ctx.txRole);
  if (roleState === 'unsafe') {
    sendErr(res, 503, 'DB_ROLE_UNSAFE', 'Database connection role is not restricted');
    return null;
  }
  if (roleState === 'unavailable') {
    sendErr(res, 503, 'DB_UNAVAILABLE', 'Database persistence unavailable');
    return null;
  }
  return ctx.pool;
}

function mapPgError(err: unknown): { status: number; code: string; error: string } {
  const pgCode =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code ?? '')
      : '';
  if (pgCode === '23505') {
    return { status: 409, code: 'CONFLICT', error: 'Record already exists' };
  }
  if (pgCode === '23514') {
    return { status: 400, code: 'CHECK_CONSTRAINT_FAILED', error: 'Submitted record violates schema constraints' };
  }
  if (pgCode === '22P02') {
    return { status: 400, code: 'INVALID_INPUT', error: 'Invalid input format' };
  }
  if (pgCode === '22007') {
    return { status: 400, code: 'INVALID_TIMESTAMP', error: 'Invalid timestamp format' };
  }
  if (pgCode === '42501') {
    return { status: 403, code: 'FORBIDDEN', error: 'Operation not permitted' };
  }
  if (pgCode === '23503') {
    return { status: 400, code: 'FOREIGN_KEY_VIOLATION', error: 'Referenced record does not exist in tenant' };
  }
  return { status: 500, code: 'INTERNAL_ERROR', error: 'Unable to complete database operation' };
}

function parseIsoTimestamp(val: unknown): string {
  if (val instanceof Date) return val.toISOString();
  return String(val ?? '');
}

function cursorValueForRow(
  sortKey: string,
  row: Record<string, unknown>,
  map: Record<string, string>
): string {
  const col = map[sortKey] ?? 'created_at_cursor';
  const raw = row[col];
  if (raw instanceof Date) {
    throw new Error(`Timestamp cursor column "${col}" must be selected as ::text to preserve microseconds`);
  }
  return String(raw ?? '');
}

function mapInvoiceRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    bookingId: row.booking_id == null ? null : String(row.booking_id),
    orgUserId: String(row.org_user_id),
    fyCode: String(row.fy_code),
    invoiceNumber: String(row.invoice_number),
    taxablePaise: exactLegacyPaise(row.taxable_paise),
    gstPaise: exactLegacyPaise(row.gst_paise),
    totalPaise: exactLegacyPaise(row.total_paise),
    gstRateBps: row.gst_rate_bps == null ? null : Number(row.gst_rate_bps),
    sacCode: String(row.sac_code),
    issueDate: String(row.issue_date),
    createdAt: parseIsoTimestamp(row.created_at),
  };
}

function mapNoteRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    invoiceId: String(row.invoice_id),
    noteKind: String(row.note_kind) as GstNoteKind,
    fyCode: String(row.fy_code),
    noteNumber: String(row.note_number),
    amountPaise: exactLegacyPaise(row.amount_paise),
    reason: String(row.reason),
    issueDate: String(row.issue_date),
    createdAt: parseIsoTimestamp(row.created_at),
  };
}

function mapCreditRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    orgUserId: String(row.org_user_id),
    entryKind: String(row.entry_kind) as CreditEntryKind,
    deltaPaise: exactLegacyPaise(row.delta_paise),
    referenceNote: String(row.reference_note),
    idempotencyKey: String(row.idempotency_key),
    payloadSha256: String(row.payload_sha256),
    createdAt: parseIsoTimestamp(row.created_at),
  };
}

function mapAdSlotRow(row: Record<string, unknown>, includeSponsorId: boolean) {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    slotType: String(row.slot_type) as ApprovedAdSlotType,
    sponsorUserId: includeSponsorId ? String(row.sponsor_user_id) : null,
    title: String(row.title),
    active: Boolean(row.active),
    startsAt: parseIsoTimestamp(row.starts_at),
    endsAt: parseIsoTimestamp(row.ends_at),
    createdAt: parseIsoTimestamp(row.created_at),
    updatedAt: parseIsoTimestamp(row.updated_at),
  };
}

function mapReferralRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    referrerUserId: String(row.referrer_user_id),
    referredUserId: String(row.referred_user_id),
    attributionCode: String(row.attribution_code),
    createdAt: parseIsoTimestamp(row.created_at),
  };
}

async function nextRule46Serial(
  client: { query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> },
  tenantId: string,
  fyCode: string,
  docKind: GstDocKind
): Promise<string> {
  const counterQ = await client.query(
    `INSERT INTO atithi_product_v1.gst_serial_counters (tenant_id, fy_code, doc_kind, last_seq)
     VALUES ($1, $2, $3, 1)
     ON CONFLICT (tenant_id, fy_code, doc_kind)
     DO UPDATE SET last_seq = atithi_product_v1.gst_serial_counters.last_seq + 1
     RETURNING last_seq`,
    [tenantId, fyCode, docKind]
  );
  const seq = Number(counterQ.rows[0]?.last_seq ?? 0);
  return formatRule46Serial(fyCode, docKind, seq);
}

export async function handleWaveERequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: WaveEApiContext
): Promise<boolean> {
  const method = req.method ?? 'GET';
  const rawUrl = req.url ?? '/';
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl, 'http://127.0.0.1');
  } catch {
    sendErr(res, 400, 'INVALID_URL', 'Invalid request URL');
    return true;
  }
  const pathname = parsedUrl.pathname;
  if (!pathname.startsWith(COMMERCIAL_PREFIX)) {
    return false;
  }

  const principal = await resolveProductPrincipal(req, res, ctx);
  if (!principal) {
    // Response (401 or 403 CSRF/Origin) already written by resolveProductPrincipal.
    return true;
  }

  const subPath = pathname.slice(COMMERCIAL_PREFIX.length);
  const segments = subPath.split('/').filter(Boolean);
  const resource = segments[0];
  const seg1 = segments[1];

  const txCtx = {
    tenantId: principal.tenantId,
    ...(ctx.txRole ? { role: ctx.txRole } : {}),
  };

  try {
    // -----------------------------------------------------------------------
    // 1. GET / POST /api/v1/commercial/invoices (Rule 46 serial, immutable)
    // -----------------------------------------------------------------------
    if (resource === 'invoices' && seg1 === undefined) {
      if (principal.role === 'WORKER') {
        sendErr(res, 403, 'FORBIDDEN', 'GST invoices are restricted to business and admin accounts');
        return true;
      }

      if (method === 'GET') {
        const keyset = parseKeysetParams(parsedUrl.searchParams, INVOICE_SORT_ALLOWLIST, 'createdAt');
        if (!keyset.ok) {
          sendErr(res, 400, keyset.code, keyset.error);
          return true;
        }
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const rows = await runKeysetQuery(keyset.params.cursor !== null, () =>
          withTenantTx(pool, txCtx, async (client) => {
            const params: unknown[] = [];
            let scopeSql = 'TRUE';
            if (principal.role !== 'ADMIN') {
              params.push(principal.userId);
              scopeSql = `org_user_id = $${params.length}`;
            }
            const ks = buildKeysetClause(keyset.params, 'id', params.length + 1);
            params.push(...ks.values, keyset.params.limit + 1);
            const q = await client.query(
              `SELECT id, tenant_id, booking_id, org_user_id, fy_code, invoice_number,
                      taxable_paise::text AS taxable_paise, gst_paise::text AS gst_paise,
                      total_paise::text AS total_paise, gst_rate_bps, sac_code,
                      issue_date::text AS issue_date,
                      created_at, created_at::text AS created_at_cursor
               FROM atithi_product_v1.gst_invoices
               WHERE ${scopeSql}
                 AND ${ks.predicateSql}
               ${ks.orderBySql}
               LIMIT $${params.length}`,
              params
            );
            return q.rows;
          })
        );

        const hasMore = rows.length > keyset.params.limit;
        const page = hasMore ? rows.slice(0, keyset.params.limit) : rows;
        const nextCursor = hasMore
          ? encodeKeysetCursor(
              keyset.params.sortKey,
              cursorValueForRow(keyset.params.sortKey, page[page.length - 1], {
                createdAt: 'created_at_cursor',
                issueDate: 'issue_date',
                totalPaise: 'total_paise',
              }),
              String(page[page.length - 1].id)
            )
          : null;
        sendOk(res, 200, { items: page.map(mapInvoiceRow), nextCursor });
        return true;
      }

      if (method === 'POST') {
        if (principal.role !== 'ADMIN') {
          sendErr(res, 403, 'FORBIDDEN', 'Only admins can issue GST invoices');
          return true;
        }
        const bodyRes = await readJsonBody(req);
        if (!bodyRes.ok) {
          sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
          return true;
        }
        const parsed = invoiceCreateSchema.safeParse(bodyRes.value);
        if (!parsed.success) {
          sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid GST invoice payload');
          return true;
        }
        const input = parsed.data;
        if (!isInOpenIndianFy(input.issueDate)) {
          sendErr(res, 400, 'INVALID_ISSUE_DATE', 'Invoice issueDate must fall within the open Indian Financial Year');
          return true;
        }
        if (!isValidGstAmount(input.taxablePaise, input.gstPaise, input.gstRateBps)) {
          sendErr(res, 400, 'INVALID_GST_AMOUNT', 'gstPaise does not match an allowlisted Indian GST rate slab');
          return true;
        }
        const effectiveGstRateBps = resolveGstRateBps(
          input.taxablePaise,
          input.gstPaise,
          input.gstRateBps
        );
        const totalPaise = input.taxablePaise + input.gstPaise;
        if (!Number.isSafeInteger(totalPaise) || totalPaise < 0) {
          sendErr(res, 400, 'AMOUNT_OVERFLOW', 'Invoice total exceeds safe integer bound');
          return true;
        }
        const fyCode = deriveIndianFyCode(input.issueDate);
        const directInvoiceHeldPending035 = true;
        if (directInvoiceHeldPending035) {
          sendErr(
            res,
            503,
            'FEATURE_HELD_PENDING_035',
            'Direct single-admin GST invoice creation lacks Maker!=Checker approval and step-up MFA (held pending migration 035).'
          );
          return true;
        }
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const txRes = await withTenantTx(pool, txCtx, async (client) => {
          const uq = await client.query(
            `SELECT role FROM atithi_product_v1.users WHERE id = $1 LIMIT 1`,
            [input.orgUserId.toLowerCase()]
          );
          if (uq.rows.length === 0) return { kind: 'org_not_found' as const };
          if (String(uq.rows[0].role) === 'WORKER') return { kind: 'worker_forbidden' as const };

          const invoiceNumber = await nextRule46Serial(client, principal.tenantId, fyCode, 'INV');
          const ins = await client.query(
            `INSERT INTO atithi_product_v1.gst_invoices
               (id, tenant_id, booking_id, org_user_id, fy_code, invoice_number, taxable_paise, gst_paise, total_paise, gst_rate_bps, sac_code, issue_date)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::date)
             RETURNING id, tenant_id, booking_id, org_user_id, fy_code, invoice_number,
                       taxable_paise::text AS taxable_paise, gst_paise::text AS gst_paise,
                       total_paise::text AS total_paise, gst_rate_bps, sac_code, issue_date::text AS issue_date, created_at`,
            [
              crypto.randomUUID(),
              principal.tenantId,
              input.bookingId ? input.bookingId.toLowerCase() : null,
              input.orgUserId.toLowerCase(),
              fyCode,
              invoiceNumber,
              input.taxablePaise,
              input.gstPaise,
              totalPaise,
              effectiveGstRateBps,
              input.sacCode,
              input.issueDate,
            ]
          );
          return { kind: 'ok' as const, row: ins.rows[0] };
        });

        if (txRes.kind === 'org_not_found') {
          sendErr(res, 404, 'ORG_USER_NOT_FOUND', 'Organization account not found in tenant');
          return true;
        }
        if (txRes.kind === 'worker_forbidden') {
          sendErr(res, 400, 'WORKER_INVOICE_FORBIDDEN', 'GST invoices cannot be billed to worker accounts');
          return true;
        }
        sendOk(res, 201, mapInvoiceRow(txRes.row));
        return true;
      }

      setMethodAllowHeader(res, ['GET', 'POST']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }

    // -----------------------------------------------------------------------
    // 2. GET / POST /api/v1/commercial/adjustment-notes (immutable CN / DN)
    // -----------------------------------------------------------------------
    if (resource === 'adjustment-notes' && seg1 === undefined) {
      if (principal.role === 'WORKER') {
        sendErr(res, 403, 'FORBIDDEN', 'Adjustment notes are restricted to business and admin accounts');
        return true;
      }

      if (method === 'GET') {
        const keyset = parseKeysetParams(parsedUrl.searchParams, NOTE_SORT_ALLOWLIST, 'createdAt');
        if (!keyset.ok) {
          sendErr(res, 400, keyset.code, keyset.error);
          return true;
        }
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const rows = await runKeysetQuery(keyset.params.cursor !== null, () =>
          withTenantTx(pool, txCtx, async (client) => {
            const params: unknown[] = [];
            let scopeSql = 'TRUE';
            if (principal.role !== 'ADMIN') {
              params.push(principal.userId);
              scopeSql = `EXISTS (
                SELECT 1 FROM atithi_product_v1.gst_invoices i
                WHERE i.tenant_id = n.tenant_id
                  AND i.id = n.invoice_id
                  AND i.org_user_id = $${params.length}
              )`;
            }
            const ks = buildKeysetClause(keyset.params, 'n.id', params.length + 1);
            params.push(...ks.values, keyset.params.limit + 1);
            const q = await client.query(
              `SELECT n.id, n.tenant_id, n.invoice_id, n.note_kind, n.fy_code, n.note_number,
                      n.amount_paise::text AS amount_paise, n.reason,
                      n.issue_date::text AS issue_date,
                      n.created_at, n.created_at::text AS created_at_cursor
               FROM atithi_product_v1.gst_adjustment_notes n
               WHERE ${scopeSql}
                 AND ${ks.predicateSql}
               ${ks.orderBySql}
               LIMIT $${params.length}`,
              params
            );
            return q.rows;
          })
        );

        const hasMore = rows.length > keyset.params.limit;
        const page = hasMore ? rows.slice(0, keyset.params.limit) : rows;
        const nextCursor = hasMore
          ? encodeKeysetCursor(
              keyset.params.sortKey,
              cursorValueForRow(keyset.params.sortKey, page[page.length - 1], {
                createdAt: 'created_at_cursor',
                issueDate: 'issue_date',
                amountPaise: 'amount_paise',
              }),
              String(page[page.length - 1].id)
            )
          : null;
        sendOk(res, 200, { items: page.map(mapNoteRow), nextCursor });
        return true;
      }

      if (method === 'POST') {
        if (principal.role !== 'ADMIN') {
          sendErr(res, 403, 'FORBIDDEN', 'Only admins can issue credit or debit notes');
          return true;
        }
        const bodyRes = await readJsonBody(req);
        if (!bodyRes.ok) {
          sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
          return true;
        }
        const parsed = adjustmentNoteCreateSchema.safeParse(bodyRes.value);
        if (!parsed.success) {
          sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid adjustment note payload');
          return true;
        }
        const input = parsed.data;
        const cleanReason = input.reason.trim();
        if (containsCommercialPii(cleanReason)) {
          sendErr(res, 400, 'NOTES_CONTAIN_PII', 'Adjustment reason must not contain raw PII');
          return true;
        }
        if (!isInOpenIndianFy(input.issueDate)) {
          sendErr(res, 400, 'INVALID_ISSUE_DATE', 'Adjustment note issueDate must fall within the open Indian Financial Year');
          return true;
        }
        const fyCode = deriveIndianFyCode(input.issueDate);
        const adjustmentNoteHeldPending035 = true;
        if (adjustmentNoteHeldPending035) {
          sendErr(
            res,
            503,
            'FEATURE_HELD_PENDING_035',
            'GST adjustment note issuance is held pending migration 035 multi-party approval and GST split schema.'
          );
          return true;
        }
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const txRes = await withTenantTx(pool, txCtx, async (client) => {
          // NOTE: gst_invoices is SELECT, INSERT only for app_runtime — never use SELECT ... FOR UPDATE on it.
          const iq = await client.query(
            `SELECT id, total_paise::text AS total_paise, issue_date::text AS issue_date
             FROM atithi_product_v1.gst_invoices
             WHERE id = $1
             LIMIT 1`,
            [input.invoiceId.toLowerCase()]
          );
          if (iq.rows.length === 0) return { kind: 'invoice_not_found' as const };
          const invoiceTotalPaise = BigInt(String(iq.rows[0].total_paise));
          const invoiceIssueDate = String(iq.rows[0].issue_date);
          if (input.issueDate < invoiceIssueDate) {
            return { kind: 'note_before_invoice' as const };
          }

          // Serialize both CN and DN issuances with 64-bit hashtextextended lock and cap cumulative totals.
          await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [
            `gst_notes:${principal.tenantId}:inv:${input.invoiceId.toLowerCase()}`,
          ]);
          const sumQ = await client.query(
            `SELECT COALESCE(SUM(amount_paise), 0)::text AS kind_total_paise
             FROM atithi_product_v1.gst_adjustment_notes
             WHERE invoice_id = $1 AND note_kind = $2`,
            [input.invoiceId.toLowerCase(), input.noteKind]
          );
          const existingKindPaise = BigInt(String(sumQ.rows[0]?.kind_total_paise ?? '0'));
          if (existingKindPaise + BigInt(input.amountPaise) > invoiceTotalPaise) {
            return { kind: 'exceeds_invoice' as const };
          }

          const noteNumber = await nextRule46Serial(client, principal.tenantId, fyCode, input.noteKind);
          const ins = await client.query(
            `INSERT INTO atithi_product_v1.gst_adjustment_notes
               (id, tenant_id, invoice_id, note_kind, fy_code, note_number, amount_paise, reason, issue_date)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::date)
             RETURNING id, tenant_id, invoice_id, note_kind, fy_code, note_number,
                       amount_paise::text AS amount_paise, reason, issue_date::text AS issue_date, created_at`,
            [
              crypto.randomUUID(),
              principal.tenantId,
              input.invoiceId.toLowerCase(),
              input.noteKind,
              fyCode,
              noteNumber,
              input.amountPaise,
              cleanReason,
              input.issueDate,
            ]
          );
          return { kind: 'ok' as const, row: ins.rows[0] };
        });

        if (txRes.kind === 'invoice_not_found') {
          sendErr(res, 404, 'INVOICE_NOT_FOUND', 'Original GST invoice not found in tenant');
          return true;
        }
        if (txRes.kind === 'note_before_invoice') {
          sendErr(res, 400, 'INVALID_ISSUE_DATE', 'Adjustment note issueDate cannot precede the invoice issueDate');
          return true;
        }
        if (txRes.kind === 'exceeds_invoice') {
          sendErr(res, 409, 'NOTE_EXCEEDS_INVOICE', 'Cumulative credit notes cannot exceed invoice total_paise');
          return true;
        }
        sendOk(res, 201, mapNoteRow(txRes.row));
        return true;
      }

      setMethodAllowHeader(res, ['GET', 'POST']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }

    // -----------------------------------------------------------------------
    // 3. GET /api/v1/commercial/credits/balance (closed-system non-cash)
    // -----------------------------------------------------------------------
    if (resource === 'credits' && seg1 === 'balance' && segments.length === 2) {
      if (method !== 'GET') {
        setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
        sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
        return true;
      }
      if (principal.role === 'WORKER') {
        sendErr(res, 403, 'FORBIDDEN', 'Business service credits are not available to worker accounts');
        return true;
      }
      const requestedOrg = parsedUrl.searchParams.get('orgUserId');
      let targetOrgUserId = principal.userId;
      if (principal.role === 'ADMIN') {
        if (!requestedOrg || !STRICT_UUID_REGEX.test(requestedOrg)) {
          sendErr(res, 400, 'INVALID_ORG_USER_ID', 'Valid orgUserId query parameter is required for admin balance lookup');
          return true;
        }
        targetOrgUserId = requestedOrg.toLowerCase();
      } else if (requestedOrg && requestedOrg.toLowerCase() !== principal.userId.toLowerCase()) {
        sendErr(res, 403, 'FORBIDDEN', 'Cannot read another account service credit balance');
        return true;
      }

      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;
      const balancePaise = await withTenantTx(pool, txCtx, async (client) => {
        const q = await client.query(
          `SELECT COALESCE(SUM(delta_paise), 0)::text AS balance_paise
           FROM atithi_product_v1.service_credit_ledger
           WHERE org_user_id = $1`,
          [targetOrgUserId]
        );
        return exactLegacyPaise(q.rows[0]?.balance_paise ?? '0');
      });

      sendOk(res, 200, {
        source: 'PG16_LIVE' as const,
        mode: 'CLOSED_SYSTEM_NON_CASH' as const,
        orgUserId: targetOrgUserId,
        balancePaise,
        nonTransferable: true as const,
        nonWithdrawable: true as const,
      });
      return true;
    }

    // -----------------------------------------------------------------------
    // 4. GET / POST /api/v1/commercial/credits (closed-system, advisory lock)
    // -----------------------------------------------------------------------
    if (resource === 'credits' && seg1 === undefined) {
      if (principal.role === 'WORKER') {
        sendErr(res, 403, 'FORBIDDEN', 'Business service credits are not available to worker accounts');
        return true;
      }

      if (method === 'GET') {
        const keyset = parseKeysetParams(parsedUrl.searchParams, CREDIT_SORT_ALLOWLIST, 'createdAt');
        if (!keyset.ok) {
          sendErr(res, 400, keyset.code, keyset.error);
          return true;
        }
        const orgFilter = parsedUrl.searchParams.get('orgUserId');
        if (orgFilter && !STRICT_UUID_REGEX.test(orgFilter)) {
          sendErr(res, 400, 'INVALID_ORG_USER_ID', 'Invalid orgUserId filter');
          return true;
        }
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const rows = await runKeysetQuery(keyset.params.cursor !== null, () =>
          withTenantTx(pool, txCtx, async (client) => {
            const params: unknown[] = [];
            let scopeSql = 'TRUE';
            if (principal.role !== 'ADMIN') {
              params.push(principal.userId);
              scopeSql = `org_user_id = $${params.length}`;
            } else if (orgFilter) {
              params.push(orgFilter.toLowerCase());
              scopeSql = `org_user_id = $${params.length}`;
            }
            const ks = buildKeysetClause(keyset.params, 'id', params.length + 1);
            params.push(...ks.values, keyset.params.limit + 1);
            const q = await client.query(
              `SELECT id, tenant_id, org_user_id, entry_kind, delta_paise::text AS delta_paise,
                      reference_note, idempotency_key, payload_sha256,
                      created_at, created_at::text AS created_at_cursor
               FROM atithi_product_v1.service_credit_ledger
               WHERE ${scopeSql}
                 AND ${ks.predicateSql}
               ${ks.orderBySql}
               LIMIT $${params.length}`,
              params
            );
            return q.rows;
          })
        );

        const hasMore = rows.length > keyset.params.limit;
        const page = hasMore ? rows.slice(0, keyset.params.limit) : rows;
        const nextCursor = hasMore
          ? encodeKeysetCursor(
              keyset.params.sortKey,
              cursorValueForRow(keyset.params.sortKey, page[page.length - 1], {
                createdAt: 'created_at_cursor',
                deltaPaise: 'delta_paise',
              }),
              String(page[page.length - 1].id)
            )
          : null;
        sendOk(res, 200, { items: page.map(mapCreditRow), nextCursor });
        return true;
      }

      if (method === 'POST') {
        const bodyRes = await readJsonBody(req);
        if (!bodyRes.ok) {
          sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
          return true;
        }
        const parsed = creditEntryCreateSchema.safeParse(bodyRes.value);
        if (!parsed.success) {
          sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid service credit entry payload');
          return true;
        }
        const input = parsed.data;
        const cleanNote = input.referenceNote.trim();
        if (containsCommercialPii(cleanNote)) {
          sendErr(res, 400, 'NOTES_CONTAIN_PII', 'Reference note must not contain raw PII');
          return true;
        }
        if (
          (input.entryKind === 'GRANT' && input.deltaPaise <= 0) ||
          ((input.entryKind === 'CONSUME' || input.entryKind === 'EXPIRE') && input.deltaPaise >= 0)
        ) {
          sendErr(res, 400, 'INVALID_DELTA_SIGN', 'GRANT requires positive deltaPaise; CONSUME and EXPIRE require negative deltaPaise');
          return true;
        }

        let targetOrgUserId: string;
        if (principal.role === 'ADMIN') {
          if (!input.orgUserId) {
            sendErr(res, 400, 'INVALID_ORG_USER_ID', 'orgUserId is required when admin posts a credit entry');
            return true;
          }
          targetOrgUserId = input.orgUserId.toLowerCase();
        } else {
          if (input.entryKind !== 'CONSUME') {
            sendErr(res, 403, 'FORBIDDEN', 'Only admins can grant or expire service credits');
            return true;
          }
          if (input.orgUserId && input.orgUserId.toLowerCase() !== principal.userId.toLowerCase()) {
            sendErr(res, 403, 'FORBIDDEN', 'Cannot consume another account service credits');
            return true;
          }
          targetOrgUserId = principal.userId.toLowerCase();
        }

        const payloadSha256 = computeCreditPayloadSha256({
          orgUserId: targetOrgUserId,
          entryKind: input.entryKind,
          deltaPaise: input.deltaPaise,
          referenceNote: cleanNote,
        });

        const creditMutationHeldPending035 = true;
        if (creditMutationHeldPending035) {
          sendErr(
            res,
            503,
            'FEATURE_HELD_PENDING_035',
            'Service credit ledger mutations lack Maker!=Checker approval and step-up MFA (held pending migration 035).'
          );
          return true;
        }

        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const txRes = await withTenantTx(pool, txCtx, async (client) => {
          // Serialize all mutations for this org wallet to guarantee balance >= 0 under concurrency
          await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [
            `credits:${principal.tenantId}:${targetOrgUserId}`,
          ]);

          const uq = await client.query(
            `SELECT role FROM atithi_product_v1.users WHERE id = $1 LIMIT 1`,
            [targetOrgUserId]
          );
          if (uq.rows.length === 0) return { kind: 'org_not_found' as const };
          if (String(uq.rows[0].role) === 'WORKER') return { kind: 'worker_forbidden' as const };

          const dupQ = await client.query(
            `SELECT id, tenant_id, org_user_id, entry_kind, delta_paise::text AS delta_paise,
                    reference_note, idempotency_key, payload_sha256, created_at
             FROM atithi_product_v1.service_credit_ledger
             WHERE org_user_id = $1 AND idempotency_key = $2
             LIMIT 1`,
            [targetOrgUserId, input.idempotencyKey]
          );
          if (dupQ.rows.length > 0) {
            const existing = dupQ.rows[0];
            if (String(existing.payload_sha256) !== payloadSha256) {
              return { kind: 'payload_mismatch' as const };
            }
            return { kind: 'replayed' as const, row: existing };
          }

          const balQ = await client.query(
            `SELECT COALESCE(SUM(delta_paise), 0)::text AS balance_paise
             FROM atithi_product_v1.service_credit_ledger
             WHERE org_user_id = $1`,
            [targetOrgUserId]
          );
          const nextBalance = BigInt(String(balQ.rows[0]?.balance_paise ?? '0')) + BigInt(input.deltaPaise);
          if (nextBalance < 0n) {
            return { kind: 'insufficient' as const };
          }

          const ins = await client.query(
            `INSERT INTO atithi_product_v1.service_credit_ledger
               (id, tenant_id, org_user_id, entry_kind, delta_paise, reference_note, idempotency_key, payload_sha256)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
             RETURNING id, tenant_id, org_user_id, entry_kind, delta_paise::text AS delta_paise,
                       reference_note, idempotency_key, payload_sha256, created_at`,
            [
              crypto.randomUUID(),
              principal.tenantId,
              targetOrgUserId,
              input.entryKind,
              input.deltaPaise,
              cleanNote,
              input.idempotencyKey,
              payloadSha256,
            ]
          );
          return {
            kind: 'created' as const,
            row: ins.rows[0],
            balanceAfterPaise: Number(nextBalance),
          };
        });

        if (txRes.kind === 'org_not_found') {
          sendErr(res, 404, 'ORG_USER_NOT_FOUND', 'Organization account not found in tenant');
          return true;
        }
        if (txRes.kind === 'worker_forbidden') {
          sendErr(res, 403, 'WORKER_CREDITS_FORBIDDEN', 'Worker accounts cannot hold service credits');
          return true;
        }
        if (txRes.kind === 'payload_mismatch') {
          sendErr(res, 409, 'IDEMPOTENCY_PAYLOAD_MISMATCH', 'Idempotency key was previously used with a different payload');
          return true;
        }
        if (txRes.kind === 'insufficient') {
          sendErr(res, 409, 'INSUFFICIENT_CREDITS', 'Insufficient non-cash service credit balance');
          return true;
        }
        if (txRes.kind === 'replayed') {
          sendOk(res, 200, { ...mapCreditRow(txRes.row), replayed: true });
          return true;
        }
        sendOk(res, 201, {
          ...mapCreditRow(txRes.row),
          replayed: false,
          balanceAfterPaise: txRes.balanceAfterPaise,
        });
        return true;
      }

      setMethodAllowHeader(res, ['GET', 'POST']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }

    // -----------------------------------------------------------------------
    // 5. GET / POST /api/v1/commercial/ad-slots (strictly approved slots only)
    // -----------------------------------------------------------------------
    if (resource === 'ad-slots' && seg1 === undefined) {
      if (method === 'GET') {
        const keyset = parseKeysetParams(parsedUrl.searchParams, AD_SLOT_SORT_ALLOWLIST, 'createdAt');
        if (!keyset.ok) {
          sendErr(res, 400, keyset.code, keyset.error);
          return true;
        }
        const activeOnly =
          principal.role !== 'ADMIN' || parsedUrl.searchParams.get('activeOnly') === 'true';
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const rows = await runKeysetQuery(keyset.params.cursor !== null, () =>
          withTenantTx(pool, txCtx, async (client) => {
            const params: unknown[] = [];
            const scopeSql = activeOnly ? 'active = true AND ends_at > now()' : 'TRUE';
            const ks = buildKeysetClause(keyset.params, 'id', params.length + 1);
            params.push(...ks.values, keyset.params.limit + 1);
            const q = await client.query(
              `SELECT id, tenant_id, slot_type, sponsor_user_id, title, active, starts_at, ends_at,
                      created_at, created_at::text AS created_at_cursor,
                      starts_at::text AS starts_at_cursor, ends_at::text AS ends_at_cursor, updated_at
               FROM atithi_product_v1.approved_ad_slots
               WHERE ${scopeSql}
                 AND ${ks.predicateSql}
               ${ks.orderBySql}
               LIMIT $${params.length}`,
              params
            );
            return q.rows;
          })
        );

        const hasMore = rows.length > keyset.params.limit;
        const page = hasMore ? rows.slice(0, keyset.params.limit) : rows;
        const nextCursor = hasMore
          ? encodeKeysetCursor(
              keyset.params.sortKey,
              cursorValueForRow(keyset.params.sortKey, page[page.length - 1], {
                createdAt: 'created_at_cursor',
                startsAt: 'starts_at_cursor',
                endsAt: 'ends_at_cursor',
              }),
              String(page[page.length - 1].id)
            )
          : null;
        sendOk(res, 200, {
          items: page.map((r) => mapAdSlotRow(r, principal.role === 'ADMIN')),
          nextCursor,
        });
        return true;
      }

      if (method === 'POST') {
        if (principal.role !== 'ADMIN') {
          sendErr(res, 403, 'FORBIDDEN', 'Only admins can create or manage approved ad slots');
          return true;
        }
        const bodyRes = await readJsonBody(req);
        if (!bodyRes.ok) {
          sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
          return true;
        }
        const rawSlotType = bodyRes.value.slotType;
        if (
          typeof rawSlotType !== 'string' ||
          !(APPROVED_AD_SLOT_TYPES as readonly string[]).includes(rawSlotType)
        ) {
          sendErr(res, 400, 'INVALID_AD_SLOT_TYPE', 'Ad slot type is not in the approved B2B allowlist');
          return true;
        }
        const parsed = adSlotCreateSchema.safeParse(bodyRes.value);
        if (!parsed.success) {
          sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid approved ad slot payload');
          return true;
        }
        const input = parsed.data;
        const cleanTitle = input.title.trim();
        if (containsCommercialPii(cleanTitle)) {
          sendErr(res, 400, 'NOTES_CONTAIN_PII', 'Ad slot title must not contain raw PII');
          return true;
        }
        if (Date.parse(input.endsAt) <= Date.parse(input.startsAt)) {
          sendErr(res, 400, 'INVALID_WINDOW', 'Ad slot endsAt must be after startsAt');
          return true;
        }
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const txRes = await withTenantTx(pool, txCtx, async (client) => {
          const uq = await client.query(
            `SELECT role FROM atithi_product_v1.users WHERE id = $1 LIMIT 1`,
            [input.sponsorUserId.toLowerCase()]
          );
          if (uq.rows.length === 0) return { kind: 'sponsor_not_found' as const };
          if (String(uq.rows[0].role) === 'WORKER') return { kind: 'worker_forbidden' as const };

          const ins = await client.query(
            `INSERT INTO atithi_product_v1.approved_ad_slots
               (id, tenant_id, slot_type, sponsor_user_id, title, active, starts_at, ends_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz, $8::timestamptz)
             RETURNING id, tenant_id, slot_type, sponsor_user_id, title, active, starts_at, ends_at, created_at, updated_at`,
            [
              crypto.randomUUID(),
              principal.tenantId,
              input.slotType,
              input.sponsorUserId.toLowerCase(),
              cleanTitle,
              input.active ?? true,
              input.startsAt,
              input.endsAt,
            ]
          );
          return { kind: 'ok' as const, row: ins.rows[0] };
        });

        if (txRes.kind === 'sponsor_not_found') {
          sendErr(res, 404, 'SPONSOR_NOT_FOUND', 'Sponsor account not found in tenant');
          return true;
        }
        if (txRes.kind === 'worker_forbidden') {
          sendErr(res, 400, 'INVALID_SPONSOR_ROLE', 'Workers cannot sponsor B2B ad slots');
          return true;
        }
        sendOk(res, 201, mapAdSlotRow(txRes.row, true));
        return true;
      }

      setMethodAllowHeader(res, ['GET', 'POST']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }

    // -----------------------------------------------------------------------
    // 6. GET / POST /api/v1/commercial/referrals (append-only, no self-referral)
    // -----------------------------------------------------------------------
    if (resource === 'referrals' && seg1 === undefined) {
      if (method === 'GET') {
        const keyset = parseKeysetParams(parsedUrl.searchParams, REFERRAL_SORT_ALLOWLIST, 'createdAt');
        if (!keyset.ok) {
          sendErr(res, 400, keyset.code, keyset.error);
          return true;
        }
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const rows = await runKeysetQuery(keyset.params.cursor !== null, () =>
          withTenantTx(pool, txCtx, async (client) => {
            const params: unknown[] = [];
            let scopeSql = 'TRUE';
            if (principal.role !== 'ADMIN') {
              params.push(principal.userId);
              scopeSql = `(referrer_user_id = $${params.length} OR referred_user_id = $${params.length})`;
            }
            const ks = buildKeysetClause(keyset.params, 'id', params.length + 1);
            params.push(...ks.values, keyset.params.limit + 1);
            const q = await client.query(
              `SELECT id, tenant_id, referrer_user_id, referred_user_id, attribution_code,
                      created_at, created_at::text AS created_at_cursor
               FROM atithi_product_v1.referral_attributions
               WHERE ${scopeSql}
                 AND ${ks.predicateSql}
               ${ks.orderBySql}
               LIMIT $${params.length}`,
              params
            );
            return q.rows;
          })
        );

        const hasMore = rows.length > keyset.params.limit;
        const page = hasMore ? rows.slice(0, keyset.params.limit) : rows;
        const nextCursor = hasMore
          ? encodeKeysetCursor(
              keyset.params.sortKey,
              cursorValueForRow(keyset.params.sortKey, page[page.length - 1], {
                createdAt: 'created_at_cursor',
              }),
              String(page[page.length - 1].id)
            )
          : null;
        sendOk(res, 200, { items: page.map(mapReferralRow), nextCursor });
        return true;
      }

      if (method === 'POST') {
        if (principal.role === 'WORKER') {
          sendErr(res, 403, 'FORBIDDEN', 'Worker-funded or worker referral commissions are disallowed');
          return true;
        }
        const bodyRes = await readJsonBody(req);
        if (!bodyRes.ok) {
          sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
          return true;
        }
        const parsed = referralCreateSchema.safeParse(bodyRes.value);
        if (!parsed.success) {
          sendErr(res, 400, 'INVALID_PAYLOAD', 'Invalid referral attribution payload');
          return true;
        }
        const input = parsed.data;
        const referrerId = input.referrerUserId.toLowerCase();
        const referredId = input.referredUserId.toLowerCase();
        if (referrerId === referredId) {
          sendErr(res, 400, 'SELF_REFERRAL_FORBIDDEN', 'Self-referral attribution is not permitted');
          return true;
        }
        if (principal.role !== 'ADMIN' && referrerId !== principal.userId.toLowerCase()) {
          sendErr(res, 403, 'FORBIDDEN', 'Cannot create referral attribution on behalf of another user');
          return true;
        }
        const pool = await requireSafePool(res, ctx);
        if (!pool) return true;

        const txRes = await withTenantTx(pool, txCtx, async (client) => {
          const uq = await client.query(
            `SELECT id, role FROM atithi_product_v1.users WHERE id IN ($1, $2)`,
            [referrerId, referredId]
          );
          if (uq.rows.length < 2) return { kind: 'user_not_found' as const };
          if (uq.rows.some((r) => String(r.role) === 'WORKER')) {
            return { kind: 'worker_forbidden' as const };
          }

          const ins = await client.query(
            `INSERT INTO atithi_product_v1.referral_attributions
               (id, tenant_id, referrer_user_id, referred_user_id, attribution_code)
             VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (tenant_id, referred_user_id) DO NOTHING
             RETURNING id, tenant_id, referrer_user_id, referred_user_id, attribution_code, created_at`,
            [crypto.randomUUID(), principal.tenantId, referrerId, referredId, input.attributionCode]
          );
          if (ins.rows.length === 0) return { kind: 'already_attributed' as const };
          return { kind: 'ok' as const, row: ins.rows[0] };
        });

        if (txRes.kind === 'user_not_found') {
          sendErr(res, 404, 'USER_NOT_FOUND', 'Referrer or referred user not found in tenant');
          return true;
        }
        if (txRes.kind === 'worker_forbidden') {
          sendErr(res, 400, 'WORKER_REFERRAL_FORBIDDEN', 'Worker accounts cannot participate in referral commissions');
          return true;
        }
        if (txRes.kind === 'already_attributed') {
          sendErr(res, 409, 'ALREADY_ATTRIBUTED', 'Referred account already has a first-intro attribution');
          return true;
        }
        sendOk(res, 201, mapReferralRow(txRes.row));
        return true;
      }

      setMethodAllowHeader(res, ['GET', 'POST']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }

    sendErr(res, 404, 'NOT_FOUND', 'Commercial endpoint not found');
    return true;
  } catch (err) {
    if (err instanceof KeysetCursorError) {
      sendErr(res, 400, 'INVALID_CURSOR', 'Invalid pagination cursor');
      return true;
    }
    if (err instanceof Error && err.message === 'RULE_46_SERIAL_OVERFLOW') {
      sendErr(res, 409, 'SERIAL_OVERFLOW', 'Rule 46 FY serial limit reached');
      return true;
    }
    const mapped = mapPgError(err);
    sendErr(res, mapped.status, mapped.code, mapped.error);
    return true;
  }
}
