/**
 * AtithiOps V15.08 — Wave V4-09A-ISOLATED: Finance Period Close, GST CN/DN, TDS, Exports & Worker DBT API
 *
 * Mounted under `/api/v1/finance-controls/*`:
 *   - GET  /api/v1/finance-controls/overview              (ADMIN)
 *   - GET  /api/v1/finance-controls/periods               (ADMIN, keyset)
 *   - POST /api/v1/finance-controls/periods/advance       (ADMIN: DRAFT / RECONCILED + recon line)
 *   - GET  /api/v1/finance-controls/proposals             (ADMIN, keyset)
 *   - POST /api/v1/finance-controls/proposals             (ADMIN Maker)
 *   - POST /api/v1/finance-controls/proposals/:id/decide  (ADMIN Checker: Maker!=Checker + MFA<=300s)
 *   - GET  /api/v1/finance-controls/invoices              (ADMIN / BUYER own / AGENCY own, keyset)
 *   - GET  /api/v1/finance-controls/credit-notes          (ADMIN / BUYER own / AGENCY own, keyset)
 *   - GET  /api/v1/finance-controls/tds                   (ADMIN / AGENCY own, keyset)
 *   - GET  /api/v1/finance-controls/holds                 (ADMIN / AGENCY own, keyset)
 *   - GET  /api/v1/finance-controls/worker-statements     (WORKER own / ADMIN, keyset; Rs.0 fee, Direct Bank DBT, NO wallet)
 *   - POST /api/v1/finance-controls/exports/generate      (ADMIN / BUYER own / AGENCY own -> @cantoo/pdf-lib draft PDF / papaparse CSV / Tally XML + SHA-256)
 *   - POST /api/v1/finance-controls/providers/irp-submit  (ADMIN -> 503 PROVIDER_NOT_CONFIGURED when env missing)
 *   - POST /api/v1/finance-controls/providers/razorpayx-payout (ADMIN -> 503 PROVIDER_NOT_CONFIGURED when env missing)
 *
 * Hard Invariants:
 *   - Fail-closed `503 DB_UNAVAILABLE` & `503 DB_ROLE_UNSAFE` (`rolsuper` / `rolbypassrls`).
 *   - Mandatory Maker != Checker + 5-min (`<= 300s`) single-use action-bound MFA step-up on close/reopen/CN/DN/TDS/export sign-off.
 *   - Cumulative Credit Note (CN) AND cumulative Debit Note (DN) caps enforced via exact BigInt paise arithmetic under `hashtextextended($1, 0)` locks.
 *   - Exact BIGINT paise returned as strings (no unsafe JS float arithmetic).
 *   - Zero masked-zero placeholders; zero raw bank account / PAN / Aadhaar / phone / email; Rs. 0 worker fee forever.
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
  type ProductRole,
} from './productApi';

const FINANCE_CONTROLS_PREFIX = '/api/v1/finance-controls/';
const MAX_BODY_BYTES = 16 * 1024;
const MAX_REASON_LENGTH = 240;

export const FINANCE_CONTROLS_DB_ROLE_CACHE_TTL_MS = 60_000;
export const FINANCE_CONTROL_STEP_UP_ACTION = 'FINANCE_CONTROL_DECIDE' as const;
export const FINANCE_CONTROL_STEP_UP_TTL_SEC = STEP_UP_TTL_SEC; // 300s

export const FINANCE_PROPOSAL_KINDS = [
  'PERIOD_CLOSE',
  'PERIOD_REOPEN',
  'CN_ISSUE',
  'DN_ISSUE',
  'TDS_ENTRY_APPROVE',
  'EXPORT_SIGNOFF',
] as const;
export type FinanceProposalKind = (typeof FINANCE_PROPOSAL_KINDS)[number];

export const PERIOD_STATES = ['DRAFT', 'RECONCILED', 'PROPOSED', 'CLOSED', 'REOPENED'] as const;
export type FinancePeriodState = (typeof PERIOD_STATES)[number];

export const EXPORT_FORMATS = ['GST_DRAFT_PDF', 'TALLY_CSV', 'TALLY_XML', 'TDS_CSV'] as const;
export type FinanceExportFormat = (typeof EXPORT_FORMATS)[number];

export const TDS_SECTIONS = ['194C', '194J', '194O', '194H'] as const;
export const TDS_QUARTERS = ['Q1', 'Q2', 'Q3', 'Q4'] as const;

const FY_CODE_REGEX = /^[0-9]{2}-[0-9]{2}$/;
const PERIOD_MONTH_REGEX = /^[0-9]{4}-(0[1-9]|1[0-2])$/;
const BIGINT_STR_REGEX = /^[0-9]{1,18}$/;
const POSITIVE_BIGINT_STR_REGEX = /^[1-9][0-9]{0,17}$/;
const MASKED_TAX_REF_REGEX = /^[A-Za-z0-9X*-]{4,20}$/;
const RAW_PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]$/i;
const RAW_GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/i;
const CONTROL_CHARS_REGEX = /[\u0000-\u001F\u007F-\u009F]/;
const INVISIBLE_FORMAT_REGEX = /[\p{Cf}\u200B-\u200F\u202A-\u202E\uFEFF\u2060-\u206F]/gu;
const EXACT_GPS_PAIR_REGEX = /-?\d{1,3}\.\d{3,}\s*,\s*-?\d{1,3}\.\d{3,}/;
const SECRET_OR_TOKEN_REGEX =
  /\b(?:password|passwd|otp|pin|secret|bearer|token|api[_-]?key|sk_live|rzp_live)\s*[:=]/i;
const FORBIDDEN_ZERO_MASK_REGEX = /^\*{4}0{4}$/;

const DECIMAL_ZERO_BASES = [
  0x0030, 0x0660, 0x06f0, 0x07c0, 0x0966, 0x09e6, 0x0a66, 0x0ae6, 0x0b66, 0x0be6, 0x0c66,
  0x0ce6, 0x0d66, 0x0de6, 0x0e50, 0x0ed0, 0x0f20, 0x1040, 0x17e0, 0x1810, 0xff10,
] as const;

const CREATED_AT_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'created_at', pgType: 'timestamptz', defaultDir: 'desc' },
};

const INVOICE_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'gi.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
};

const CN_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'gan.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
};

const RECON_SORT_ALLOWLIST: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'r.created_at', pgType: 'timestamptz', defaultDir: 'desc' },
};

const advancePeriodSchema = z.strictObject({
  fyCode: z.string().check(z.regex(FY_CODE_REGEX)),
  periodMonth: z.string().check(z.regex(PERIOD_MONTH_REGEX)),
  toState: z.enum(['DRAFT', 'RECONCILED', 'PROPOSED', 'CLOSED', 'REOPENED']),
  reason: z.string().check(z.minLength(5), z.maxLength(MAX_REASON_LENGTH)),
  idempotencyKey: z.string().check(z.minLength(4), z.maxLength(128)),
  reconciliationLine: z.optional(
    z.strictObject({
      lineKind: z.enum(['INVOICE_MATCH', 'ADJUSTMENT_NET', 'PAYOUT_MATCH', 'VARIANCE']),
      expectedPaise: z.union([z.string().check(z.regex(BIGINT_STR_REGEX)), z.number()]),
      recordedPaise: z.union([z.string().check(z.regex(BIGINT_STR_REGEX)), z.number()]),
      matchStatus: z.enum(['MATCHED', 'VARIANCE_OPEN', 'VARIANCE_WAIVED']),
      invoiceId: z.optional(z.nullable(z.string().check(z.regex(STRICT_UUID_REGEX)))),
      bookingId: z.optional(z.nullable(z.string().check(z.regex(STRICT_UUID_REGEX)))),
    })
  ),
});

const createProposalSchema = z.strictObject({
  proposalKind: z.enum(FINANCE_PROPOSAL_KINDS),
  fyCode: z.string().check(z.regex(FY_CODE_REGEX)),
  periodMonth: z.string().check(z.regex(PERIOD_MONTH_REGEX)),
  reason: z.string().check(z.minLength(5), z.maxLength(MAX_REASON_LENGTH)),
  idempotencyKey: z.string().check(z.minLength(4), z.maxLength(128)),
  invoiceId: z.optional(z.nullable(z.string().check(z.regex(STRICT_UUID_REGEX)))),
  amountPaise: z.optional(
    z.nullable(z.union([z.string().check(z.regex(POSITIVE_BIGINT_STR_REGEX)), z.number()]))
  ),
  taxablePaise: z.optional(
    z.nullable(z.union([z.string().check(z.regex(BIGINT_STR_REGEX)), z.number()]))
  ),
  gstPaise: z.optional(
    z.nullable(z.union([z.string().check(z.regex(BIGINT_STR_REGEX)), z.number()]))
  ),
  tdsQuarter: z.optional(z.enum(TDS_QUARTERS)),
  tdsSection: z.optional(z.enum(TDS_SECTIONS)),
  subjectRole: z.optional(z.enum(['AGENCY', 'BUYER'])),
  subjectUserId: z.optional(z.string().check(z.regex(STRICT_UUID_REGEX))),
  taxRefMasked: z.optional(z.string().check(z.minLength(4), z.maxLength(20))),
  tdsRateBps: z.optional(z.number().check(z.int(), z.minimum(0), z.maximum(3000))),
  exportFormat: z.optional(z.enum(EXPORT_FORMATS)),
});

const decideProposalSchema = z.strictObject({
  decision: z.enum(['APPROVED', 'REJECTED']),
  reason: z.string().check(z.minLength(5), z.maxLength(MAX_REASON_LENGTH)),
});

const generateExportSchema = z.strictObject({
  fyCode: z.string().check(z.regex(FY_CODE_REGEX)),
  periodMonth: z.string().check(z.regex(PERIOD_MONTH_REGEX)),
  exportFormat: z.enum(EXPORT_FORMATS),
  idempotencyKey: z.string().check(z.minLength(4), z.maxLength(128)),
  proposalId: z.optional(z.nullable(z.string().check(z.regex(STRICT_UUID_REGEX)))),
});

export interface FinanceControlsApiContext {
  pool: QueryablePool | null;
  productApiCtx: ProductApiContext;
  txRole?: 'app_runtime';
  envLookup?: (name: string) => string | undefined;
}

interface FinancePrincipal {
  userId: string;
  tenantId: string;
  role: ProductRole;
  sessionDigest: string;
}

const verifiedRoleCache = new WeakMap<
  QueryablePool,
  { isSafe: boolean; checkedAtMs: number }
>();

export function clearFinanceControlsRestrictedDbRoleCacheForPool(pool: QueryablePool): void {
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

export function toBigIntPaiseString(val: unknown): string {
  if (typeof val === 'bigint') {
    if (val < 0n) throw new Error('Negative paise disallowed');
    return val.toString(10);
  }
  if (typeof val === 'number') {
    if (!Number.isSafeInteger(val) || val < 0) {
      throw new Error('Numeric paise must be a non-negative safe integer');
    }
    return String(val);
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!BIGINT_STR_REGEX.test(trimmed)) {
      throw new Error('Paise string must be non-negative decimal digits');
    }
    return BigInt(trimmed).toString(10);
  }
  throw new Error('Invalid paise value');
}

export function toSignedBigIntPaiseString(val: unknown): string {
  if (typeof val === 'bigint') return val.toString(10);
  if (typeof val === 'number') {
    if (!Number.isSafeInteger(val)) throw new Error('Unsafe integer paise');
    return String(val);
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!/^-?[0-9]{1,18}$/.test(trimmed)) throw new Error('Invalid signed paise string');
    return BigInt(trimmed).toString(10);
  }
  return '0';
}

export function formatRupeesFromBigIntPaise(paise: bigint): string {
  const neg = paise < 0n;
  const abs = neg ? -paise : paise;
  const rupees = abs / 100n;
  const rem = (abs % 100n).toString(10).padStart(2, '0');
  const rupeeStr = rupees.toString(10).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${neg ? '-' : ''}Rs. ${rupeeStr}.${rem}`;
}

export function formatPlainDecimalFromBigIntPaise(paise: bigint): string {
  const neg = paise < 0n;
  const abs = neg ? -paise : paise;
  const rupees = abs / 100n;
  const rem = (abs % 100n).toString(10).padStart(2, '0');
  return `${neg ? '-' : ''}${rupees.toString(10)}.${rem}`;
}

export function checkAdjustmentCap(input: {
  invoiceTotalPaise: bigint;
  existingCnPaise: bigint;
  existingDnPaise: bigint;
  kind: 'CN' | 'DN';
  requestedPaise: bigint;
}):
  | { ok: true; nextCumulativePaise: string; remainingHeadroomPaise: string }
  | { ok: false; code: 'CN_CAP_EXCEEDED' | 'DN_CAP_EXCEEDED'; error: string } {
  if (input.requestedPaise <= 0n) {
    return {
      ok: false,
      code: input.kind === 'CN' ? 'CN_CAP_EXCEEDED' : 'DN_CAP_EXCEEDED',
      error: 'Adjustment amount must be strictly positive',
    };
  }
  if (input.kind === 'CN') {
    const next = input.existingCnPaise + input.requestedPaise;
    if (next > input.invoiceTotalPaise) {
      return {
        ok: false,
        code: 'CN_CAP_EXCEEDED',
        error: `Cumulative Credit Notes (${next.toString()}p) exceed invoice total (${input.invoiceTotalPaise.toString()}p)`,
      };
    }
    return {
      ok: true,
      nextCumulativePaise: next.toString(10),
      remainingHeadroomPaise: (input.invoiceTotalPaise - next).toString(10),
    };
  }
  const next = input.existingDnPaise + input.requestedPaise;
  if (next > input.invoiceTotalPaise) {
    return {
      ok: false,
      code: 'DN_CAP_EXCEEDED',
      error: `Cumulative Debit Notes (${next.toString()}p) exceed invoice cap (${input.invoiceTotalPaise.toString()}p)`,
    };
  }
  return {
    ok: true,
    nextCumulativePaise: next.toString(10),
    remainingHeadroomPaise: (input.invoiceTotalPaise - next).toString(10),
  };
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

export function validateSafeFinanceText(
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
    SECRET_OR_TOKEN_REGEX.test(normalized) ||
    RAW_PAN_REGEX.test(normalized) ||
    RAW_GSTIN_REGEX.test(normalized)
  ) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      error: `${label} cannot contain control chars, raw PAN/GSTIN, GPS coordinates, or secret tokens`,
    };
  }
  return { ok: true, text: safeText };
}

export function validateMaskedTaxRef(raw: unknown): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') return { ok: false, error: 'Masked tax reference is required' };
  const trimmed = raw.trim();
  if (
    !MASKED_TAX_REF_REGEX.test(trimmed) ||
    RAW_PAN_REGEX.test(trimmed) ||
    RAW_GSTIN_REGEX.test(trimmed) ||
    FORBIDDEN_ZERO_MASK_REGEX.test(trimmed)
  ) {
    return {
      ok: false,
      error: 'taxRefMasked must be a valid masked tax ref (4-20 chars), never raw PAN/GSTIN or zeroed placeholder',
    };
  }
  return { ok: true, value: trimmed };
}

export function sanitizeMaskedBankRef(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || FORBIDDEN_ZERO_MASK_REGEX.test(trimmed)) {
    return null;
  }
  return trimmed;
}

export function escapeXmlText(raw: string): string {
  const cleaned = raw.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
  return cleaned
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function buildTallyCsvDocument(rows: readonly Record<string, string>[]): string {
  return Papa.unparse([...rows], {
    escapeFormulae: true,
    newline: '\n',
  });
}

export function buildTallyXmlDocument(input: {
  fyCode: string;
  periodMonth: string;
  watermarkText: string;
  vouchers: readonly {
    voucherNumber: string;
    voucherDate: string;
    partyRef: string;
    taxablePaise: string;
    gstPaise: string;
    totalPaise: string;
    sacCode: string;
    narration: string;
  }[];
}): string {
  const voucherXml = input.vouchers
    .map((v) => {
      const taxableAmount = formatPlainDecimalFromBigIntPaise(BigInt(v.taxablePaise));
      const gstAmount = formatPlainDecimalFromBigIntPaise(BigInt(v.gstPaise));
      const partyDebitAmount = formatPlainDecimalFromBigIntPaise(-BigInt(v.totalPaise));
      return [
        '      <TALLYMESSAGE xmlns:UDF="TallyUDF">',
        '        <VOUCHER VCHTYPE="Sales" ACTION="Create">',
        `          <DATE>${escapeXmlText(v.voucherDate)}</DATE>`,
        `          <VOUCHERNUMBER>${escapeXmlText(v.voucherNumber)}</VOUCHERNUMBER>`,
        `          <PARTYLEDGERNAME>${escapeXmlText(v.partyRef)}</PARTYLEDGERNAME>`,
        `          <NARRATION>${escapeXmlText(v.narration)} | SAC ${escapeXmlText(v.sacCode)} | Worker Fee Rs.0.00</NARRATION>`,
        `          <ALLLEDGERENTRIES.LIST><LEDGERNAME>${escapeXmlText(v.partyRef)}</LEDGERNAME><AMOUNT>${escapeXmlText(partyDebitAmount)}</AMOUNT></ALLLEDGERENTRIES.LIST>`,
        `          <ALLLEDGERENTRIES.LIST><LEDGERNAME>Hospitality Staffing Services</LEDGERNAME><AMOUNT>${escapeXmlText(taxableAmount)}</AMOUNT></ALLLEDGERENTRIES.LIST>`,
        `          <ALLLEDGERENTRIES.LIST><LEDGERNAME>Output GST</LEDGERNAME><AMOUNT>${escapeXmlText(gstAmount)}</AMOUNT></ALLLEDGERENTRIES.LIST>`,
        '        </VOUCHER>',
        '      </TALLYMESSAGE>',
      ].join('\n');
    })
    .join('\n');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<ENVELOPE>',
    '  <HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER>',
    '  <BODY>',
    '    <IMPORTDATA>',
    `      <REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME><STATICVARIABLES><SVCURRENTCOMPANY>${escapeXmlText(input.watermarkText)} (${escapeXmlText(input.fyCode)} / ${escapeXmlText(input.periodMonth)})</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC>`,
    '      <REQUESTDATA>',
    voucherXml,
    '      </REQUESTDATA>',
    '    </IMPORTDATA>',
    '  </BODY>',
    '</ENVELOPE>',
  ].join('\n');
}

export async function generateDraftGstPdfBytes(input: {
  title: string;
  fyCode: string;
  periodMonth: string;
  watermarkText: string;
  rows: readonly {
    invoiceNumber: string;
    issueDate: string;
    sacCode: string;
    taxablePaise: string;
    gstPaise: string;
    totalPaise: string;
  }[];
}): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(`AtithiOps ${input.title} (${input.periodMonth})`);
  pdfDoc.setProducer('@cantoo/pdf-lib');
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const regular = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const page = pdfDoc.addPage([595.28, 841.89]);
  // Diagonal draft watermark
  page.drawText(input.watermarkText, {
    x: 90,
    y: 320,
    size: 24,
    font: bold,
    color: rgb(0.86, 0.88, 0.9),
    rotate: degrees(35),
  });

  page.drawText('AtithiOps — GST Draft Schedule', {
    x: 44,
    y: 790,
    size: 16,
    font: bold,
    color: rgb(0.08, 0.14, 0.18),
  });
  page.drawText(`${input.watermarkText} | FY ${input.fyCode} | Period ${input.periodMonth}`, {
    x: 44,
    y: 770,
    size: 10,
    font: regular,
    color: rgb(0.35, 0.4, 0.45),
  });
  page.drawText('Worker Fee: Rs. 0.00 forever | Settlement: Direct Bank DBT', {
    x: 44,
    y: 754,
    size: 9,
    font: regular,
    color: rgb(0.05, 0.38, 0.35),
  });

  let y = 720;
  let totalTaxable = 0n;
  let totalGst = 0n;
  let totalGross = 0n;

  page.drawText('Invoice No          Date        SAC     Taxable          GST              Total', {
    x: 44,
    y,
    size: 9,
    font: bold,
    color: rgb(0.15, 0.2, 0.25),
  });
  y -= 18;

  for (const row of input.rows.slice(0, 32)) {
    const t = BigInt(row.taxablePaise);
    const g = BigInt(row.gstPaise);
    const tot = BigInt(row.totalPaise);
    totalTaxable += t;
    totalGst += g;
    totalGross += tot;
    const line = [
      row.invoiceNumber.padEnd(18).slice(0, 18),
      row.issueDate.padEnd(12).slice(0, 12),
      row.sacCode.padEnd(8).slice(0, 8),
      formatRupeesFromBigIntPaise(t).padEnd(16),
      formatRupeesFromBigIntPaise(g).padEnd(16),
      formatRupeesFromBigIntPaise(tot),
    ].join(' ');
    page.drawText(line, {
      x: 44,
      y,
      size: 8.5,
      font: regular,
      color: rgb(0.1, 0.14, 0.18),
    });
    y -= 15;
  }

  y -= 10;
  page.drawText(
    `Totals: Taxable ${formatRupeesFromBigIntPaise(totalTaxable)} | GST ${formatRupeesFromBigIntPaise(totalGst)} | Gross ${formatRupeesFromBigIntPaise(totalGross)}`,
    {
      x: 44,
      y,
      size: 10,
      font: bold,
      color: rgb(0.08, 0.14, 0.18),
    }
  );

  return pdfDoc.save();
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
  ctx: FinanceControlsApiContext,
  allowedRoles: readonly ProductRole[]
): Promise<FinancePrincipal | null> {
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
  if (!allowedRoles.includes(auth.claims.role)) {
    sendErr(res, 403, 'FORBIDDEN', `Role ${auth.claims.role} cannot access this finance endpoint`);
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
    nowMs - cached.checkedAtMs < FINANCE_CONTROLS_DB_ROLE_CACHE_TTL_MS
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
        console.error('[financeControls] transaction failed code=' + (/^[A-Za-z0-9_]{1,32}$/.test(failCode) ? failCode : 'UNKNOWN'));
        try {
          await client.query('ROLLBACK');
        } catch (rbErr) {
          const rbCode =
            typeof rbErr === 'object' && rbErr !== null && 'code' in rbErr
              ? String((rbErr as { code?: unknown }).code)
              : '';
          console.error('[financeControls] rollback failed code=' + (/^[A-Za-z0-9_]{1,32}$/.test(rbCode) ? rbCode : 'UNKNOWN'));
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
  ctx: FinanceControlsApiContext
): Promise<QueryablePool | null> {
  if (!ctx.pool) {
    sendErr(res, 503, 'DB_UNAVAILABLE', 'PostgreSQL database is not configured');
    return null;
  }
  const roleStatus = await ensureRestrictedDbRole(ctx.pool, ctx.txRole);
  if (roleStatus === 'unavailable') {
    sendErr(res, 503, 'DB_UNAVAILABLE', 'PostgreSQL database is unreachable');
    return null;
  }
  if (roleStatus === 'unsafe') {
    sendErr(
      res,
      503,
      'DB_ROLE_UNSAFE',
      'Database connection role must not possess superuser or BYPASSRLS privileges'
    );
    return null;
  }
  return ctx.pool;
}

function readProviderStatuses(envLookup: (name: string) => string | undefined): {
  gstIrpStatus: 'NOT_CONFIGURED' | 'CONFIGURED_UNVERIFIED';
  razorpayXStatus: 'NOT_CONFIGURED' | 'CONFIGURED_UNVERIFIED';
  missingIrpVars: string[];
  missingRazorpayXVars: string[];
} {
  const irpKeys = ['GST_IRP_CLIENT_ID', 'GST_IRP_CLIENT_SECRET', 'GST_IRP_GSTIN'];
  const rzpKeys = ['RAZORPAYX_KEY_ID', 'RAZORPAYX_KEY_SECRET', 'RAZORPAYX_ACCOUNT_NUMBER'];
  const missingIrpVars = irpKeys.filter((k) => !(envLookup(k)?.trim()));
  const missingRazorpayXVars = rzpKeys.filter((k) => !(envLookup(k)?.trim()));
  return {
    gstIrpStatus: missingIrpVars.length === 0 ? 'CONFIGURED_UNVERIFIED' : 'NOT_CONFIGURED',
    razorpayXStatus: missingRazorpayXVars.length === 0 ? 'CONFIGURED_UNVERIFIED' : 'NOT_CONFIGURED',
    missingIrpVars,
    missingRazorpayXVars,
  };
}

function mapPgError(err: unknown): { status: number; code: string; error: string } {
  if (typeof err === 'object' && err !== null) {
    const rec = err as { code?: unknown; constraint?: unknown; message?: unknown };
    const code = String(rec.code ?? '');
    const constraint = String(rec.constraint ?? '');
    const msg = String(rec.message ?? '');
    if (msg.includes('SELF_APPROVAL_FORBIDDEN') || constraint.includes('no_self')) {
      return { status: 403, code: 'SELF_APPROVAL_FORBIDDEN', error: 'Maker cannot approve or reject own proposal' };
    }
    if (msg.includes('INVALID_PERIOD_TRANSITION')) {
      return { status: 409, code: 'INVALID_PERIOD_TRANSITION', error: msg };
    }
    if (code === '23505') {
      if (constraint === 'uq_finance_control_proposals_open_period') {
        return {
          status: 409,
          code: 'OPEN_PROPOSAL_EXISTS',
          error: 'An open period proposal already exists for this financial period',
        };
      }
      return { status: 409, code: 'DUPLICATE_CONFLICT', error: 'Duplicate record or idempotency conflict' };
    }
    if (code === '23503') {
      return { status: 404, code: 'REFERENCE_NOT_FOUND', error: 'Referenced finance entity not found' };
    }
    if (code === '23514') {
      return { status: 400, code: 'CONSTRAINT_VIOLATION', error: 'Input violates database integrity constraint' };
    }
    if (code === '42501') {
      return { status: 403, code: 'FORBIDDEN', error: 'Database permission denied' };
    }
  }
  return { status: 500, code: 'INTERNAL_ERROR', error: 'Finance controls persistence error' };
}

function mapProposalRow(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    tenantId: String(r.tenant_id),
    proposalKind: String(r.proposal_kind),
    resolutionState: String(r.resolution_state),
    fyCode: String(r.fy_code),
    periodMonth: String(r.period_month),
    invoiceId: r.invoice_id ? String(r.invoice_id) : null,
    adjustmentKind: r.adjustment_kind ? String(r.adjustment_kind) : null,
    amountPaise: r.amount_paise !== null && r.amount_paise !== undefined ? toBigIntPaiseString(r.amount_paise) : null,
    taxablePaise: r.taxable_paise !== null && r.taxable_paise !== undefined ? toBigIntPaiseString(r.taxable_paise) : null,
    gstPaise: r.gst_paise !== null && r.gst_paise !== undefined ? toBigIntPaiseString(r.gst_paise) : null,
    workerFeePaise: '0' as const,
    quarterCode: r.quarter_code ? String(r.quarter_code) : null,
    sectionCode: r.section_code ? String(r.section_code) : null,
    subjectRole: r.subject_role ? String(r.subject_role) : null,
    subjectUserId: r.subject_user_id ? String(r.subject_user_id) : null,
    taxRefMasked: r.tax_ref_masked ? String(r.tax_ref_masked) : null,
    tdsRateBps: r.tds_rate_bps !== null && r.tds_rate_bps !== undefined ? Number(r.tds_rate_bps) : null,
    tdsPaise: r.tds_paise !== null && r.tds_paise !== undefined ? toBigIntPaiseString(r.tds_paise) : null,
    exportFormat: r.export_format ? String(r.export_format) : null,
    makerUserId: String(r.maker_user_id),
    reason: String(r.reason),
    payloadSha256: String(r.payload_sha256),
    createdAt: toIsoString(r.created_at),
  };
}

function mapPeriodEventRow(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    tenantId: String(r.tenant_id),
    fyCode: String(r.fy_code),
    periodMonth: String(r.period_month),
    fromState: r.from_state ? String(r.from_state) : null,
    toState: String(r.to_state),
    proposalId: r.proposal_id ? String(r.proposal_id) : null,
    makerUserId: r.maker_user_id ? String(r.maker_user_id) : null,
    actorUserId: String(r.actor_user_id),
    mfaGrantId: r.mfa_grant_id ? String(r.mfa_grant_id) : null,
    reconciliationSha256: String(r.reconciliation_sha256),
    reason: String(r.reason),
    createdAt: toIsoString(r.created_at),
  };
}

async function consumeFinanceMfaGrant(
  req: IncomingMessage,
  principal: FinancePrincipal,
  ctx: FinanceControlsApiContext,
  action: string,
  pathname: string,
  targetId: string,
  body: Record<string, unknown>,
  txClient: unknown
): Promise<{ ok: true; grantId: string } | { ok: false; status: number; code: string; error: string }> {
  const token = (headerValue(req, 'x-mfa-step-up') ?? '').trim();
  if (!token) {
    return {
      ok: false,
      status: 403,
      code: 'MFA_STEP_UP_REQUIRED',
      error: '5-minute action-bound X-MFA-Step-Up grant required for finance decision',
    };
  }
  let mfaService: AdminMfaService;
  try {
    mfaService = getOrInitAdminMfaService(ctx.productApiCtx);
  } catch (err) {
    if (err instanceof AdminMfaError) {
      return { ok: false, status: err.status, code: err.code, error: err.message };
    }
    throw err;
  }
  try {
    const intentDigest = buildStepUpIntentDigest({
      tenantId: principal.tenantId,
      userId: principal.userId,
      action,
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
      stepUpToken: token,
      nowMs: ctx.productApiCtx.nowMs(),
      txClient: txClient as never,
    });
    return { ok: true, grantId: hashOpaqueToken(token) };
  } catch (err) {
    if (err instanceof AdminMfaError) {
      return { ok: false, status: err.status, code: err.code, error: err.message };
    }
    return {
      ok: false,
      status: 403,
      code: 'STEP_UP_INVALID',
      error: 'Step-up grant verification failed',
    };
  }
}

export async function handleFinanceControlsRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: FinanceControlsApiContext
): Promise<boolean> {
  const rawUrl = req.url ?? '/';
  if (!rawUrl.startsWith(FINANCE_CONTROLS_PREFIX)) return false;

  const url = new URL(rawUrl, 'http://localhost');
  const method = (req.method ?? 'GET').toUpperCase();
  const relPath = url.pathname.slice(FINANCE_CONTROLS_PREFIX.length).replace(/\/+$/, '');
  const envLookup = ctx.envLookup ?? ((k: string) => process.env[k]);

  // GET /overview (ADMIN)
  if (relPath === 'overview') {
    if (method !== 'GET') {
      setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }
    const principal = await resolvePrincipal(req, res, ctx, ['ADMIN']);
    if (!principal) return true;
    const pool = await requireSafePool(res, ctx);
    if (!pool) return true;

    try {
      const payload = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          const [proposalsQ, periodsQ, reconQ, tdsQ, notesQ, exportsQ] = await Promise.all([
            client.query(
              `SELECT id, tenant_id, proposal_kind, resolution_state, fy_code, period_month,
                      invoice_id, adjustment_kind, amount_paise::text, taxable_paise::text,
                      gst_paise::text, worker_fee_paise::text, quarter_code, section_code,
                      subject_role, subject_user_id, tax_ref_masked, tds_rate_bps,
                      tds_paise::text, export_format, maker_user_id, reason,
                      payload_sha256, created_at::text
                 FROM atithi_product_v1.finance_control_proposals
                ORDER BY created_at DESC, id DESC
                LIMIT 25`
            ),
            client.query(
              `SELECT id, tenant_id, fy_code, period_month, from_state, to_state, proposal_id,
                      maker_user_id, actor_user_id, mfa_grant_id, reconciliation_sha256, reason,
                      created_at::text
                 FROM atithi_product_v1.finance_period_events
                ORDER BY created_at DESC, id DESC
                LIMIT 25`
            ),
            client.query(
              `SELECT id, fy_code, period_month, line_kind, expected_paise::text,
                      recorded_paise::text, variance_paise::text, match_status, created_at::text
                 FROM atithi_product_v1.finance_reconciliation_lines
                ORDER BY created_at DESC, id DESC
                LIMIT 25`
            ),
            client.query(
              `SELECT id, fy_code, period_month, quarter_code, section_code, subject_role,
                      subject_user_id, tax_ref_masked, gross_paise::text, tds_rate_bps,
                      tds_paise::text, net_after_tds_paise::text, challan_status, created_at::text
                 FROM atithi_product_v1.finance_tds_entries
                ORDER BY created_at DESC, id DESC
                LIMIT 25`
            ),
            client.query(
              `SELECT gan.id, gan.invoice_id, gi.invoice_number, gan.note_kind, gan.fy_code,
                      gan.note_number, gan.amount_paise::text, gan.reason, gan.issue_date::text,
                      gan.created_at::text
                 FROM atithi_product_v1.gst_adjustment_notes gan
                 JOIN atithi_product_v1.gst_invoices gi
                   ON gi.tenant_id = gan.tenant_id AND gi.id = gan.invoice_id
                ORDER BY gan.created_at DESC, gan.id DESC
                LIMIT 25`
            ),
            client.query(
              `SELECT id, fy_code, period_month, export_format, scope_role, row_count,
                      total_taxable_paise::text, total_gst_paise::text, artifact_sha256,
                      watermark_text, created_at::text
                 FROM atithi_product_v1.finance_export_artifacts
                ORDER BY created_at DESC, id DESC
                LIMIT 25`
            ),
          ]);
          return {
            proposals: proposalsQ.rows.map(mapProposalRow),
            periodEvents: periodsQ.rows.map(mapPeriodEventRow),
            reconciliationLines: reconQ.rows.map((r) => ({
              id: String(r.id),
              fyCode: String(r.fy_code),
              periodMonth: String(r.period_month),
              lineKind: String(r.line_kind),
              expectedPaise: toBigIntPaiseString(r.expected_paise),
              recordedPaise: toBigIntPaiseString(r.recorded_paise),
              variancePaise: toSignedBigIntPaiseString(r.variance_paise),
              matchStatus: String(r.match_status),
              createdAt: toIsoString(r.created_at),
            })),
            tdsEntries: tdsQ.rows.map((r) => ({
              id: String(r.id),
              fyCode: String(r.fy_code),
              periodMonth: String(r.period_month),
              quarterCode: String(r.quarter_code),
              sectionCode: String(r.section_code),
              subjectRole: String(r.subject_role),
              subjectUserId: String(r.subject_user_id),
              taxRefMasked: String(r.tax_ref_masked),
              grossPaise: toBigIntPaiseString(r.gross_paise),
              tdsRateBps: Number(r.tds_rate_bps),
              tdsPaise: toBigIntPaiseString(r.tds_paise),
              netAfterTdsPaise: toBigIntPaiseString(r.net_after_tds_paise),
              workerFeePaise: '0' as const,
              challanStatus: String(r.challan_status),
              createdAt: toIsoString(r.created_at),
            })),
            creditDebitNotes: notesQ.rows.map((r) => ({
              id: String(r.id),
              invoiceId: String(r.invoice_id),
              invoiceNumber: String(r.invoice_number),
              noteKind: String(r.note_kind),
              fyCode: String(r.fy_code),
              noteNumber: String(r.note_number),
              amountPaise: toBigIntPaiseString(r.amount_paise),
              reason: String(r.reason),
              issueDate: String(r.issue_date),
              createdAt: toIsoString(r.created_at),
            })),
            exportArtifacts: exportsQ.rows.map((r) => ({
              id: String(r.id),
              fyCode: String(r.fy_code),
              periodMonth: String(r.period_month),
              exportFormat: String(r.export_format),
              scopeRole: String(r.scope_role),
              rowCount: Number(r.row_count),
              totalTaxablePaise: toBigIntPaiseString(r.total_taxable_paise),
              totalGstPaise: toBigIntPaiseString(r.total_gst_paise),
              artifactSha256: String(r.artifact_sha256),
              watermarkText: String(r.watermark_text),
              createdAt: toIsoString(r.created_at),
            })),
          };
        }
      );
      const providers = readProviderStatuses(envLookup);
      sendOk(res, 200, {
        source: 'PG16_LIVE',
        workerFeePaise: '0',
        zeroWorkerFee: true,
        settlementChannel: 'DIRECT_BANK_DBT',
        ...providers,
        ...payload,
        asOf: new Date().toISOString(),
      });
    } catch (err) {
      const mapped = mapPgError(err);
      sendErr(res, mapped.status, mapped.code, mapped.error);
    }
    return true;
  }

  // GET /periods (ADMIN, keyset)
  if (relPath === 'periods') {
    if (method !== 'GET') {
      setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }
    const principal = await resolvePrincipal(req, res, ctx, ['ADMIN']);
    if (!principal) return true;
    const pool = await requireSafePool(res, ctx);
    if (!pool) return true;
    const keyset = parseKeysetParams(url.searchParams, CREATED_AT_SORT_ALLOWLIST, 'createdAt');
    if (!keyset.ok) {
      sendErr(res, 400, keyset.code, keyset.error);
      return true;
    }
    try {
      const rowsOut = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          const ks = buildKeysetClause(keyset.params, 'id', 1);
          const q = await client.query(
            `SELECT id, tenant_id, fy_code, period_month, from_state, to_state, proposal_id,
                    maker_user_id, actor_user_id, mfa_grant_id, reconciliation_sha256, reason,
                    created_at, created_at::text AS created_at_cursor
               FROM atithi_product_v1.finance_period_events
              WHERE ${ks.predicateSql}
              ${ks.orderBySql}
              LIMIT $${ks.values.length + 1}`,
            [...ks.values, keyset.params.limit + 1]
          );
          const slice = q.rows.slice(0, keyset.params.limit);
          const nextCursor =
            q.rows.length > keyset.params.limit && slice.length > 0
              ? encodeKeysetCursor(
                  keyset.params.sortKey,
                  String(slice[slice.length - 1].created_at_cursor),
                  String(slice[slice.length - 1].id)
                )
              : null;
          return { items: slice.map(mapPeriodEventRow), nextCursor };
        }
      );
      sendOk(res, 200, {
        source: 'PG16_LIVE',
        workerFeePaise: '0',
        ...rowsOut,
        asOf: new Date().toISOString(),
      });
    } catch (err) {
      const mapped = mapPgError(err);
      sendErr(res, mapped.status, mapped.code, mapped.error);
    }
    return true;
  }

  // POST /periods/advance (ADMIN: DRAFT / RECONCILED / PROPOSED; CLOSED & REOPENED require Maker!=Checker + MFA decide)
  if (relPath === 'periods/advance') {
    if (method !== 'POST') {
      setMethodAllowHeader(res, ['POST']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }
    const principal = await resolvePrincipal(req, res, ctx, ['ADMIN']);
    if (!principal) return true;
    const body = await readJsonBody(req);
    if (!body.ok) {
      sendErr(res, body.status, body.code, body.error);
      return true;
    }
    const parsed = advancePeriodSchema.safeParse(body.value);
    if (!parsed.success) {
      sendErr(res, 400, 'INVALID_INPUT', 'Invalid period transition payload');
      return true;
    }
    if (parsed.data.toState === 'CLOSED' || parsed.data.toState === 'REOPENED') {
      sendErr(
        res,
        403,
        'PROPOSAL_DECISION_REQUIRED',
        'Period close and reopen require a dual-control proposal decided with Maker != Checker + 5-min MFA step-up'
      );
      return true;
    }
    const reasonSafe = validateSafeFinanceText(parsed.data.reason, 'Period reason');
    if (!reasonSafe.ok) {
      sendErr(res, 400, reasonSafe.code, reasonSafe.error);
      return true;
    }
    const pool = await requireSafePool(res, ctx);
    if (!pool) return true;

    try {
      const event = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          const lockKey = `${principal.tenantId}:period:${parsed.data.periodMonth}`;
          await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [lockKey]);
          const latestQ = await client.query(
            `SELECT to_state
               FROM atithi_product_v1.finance_period_events
              WHERE tenant_id = $1::uuid
                AND period_month = $2
              ORDER BY created_at DESC, id DESC
              LIMIT 1`,
            [principal.tenantId, parsed.data.periodMonth]
          );
          const prevState =
            latestQ.rows[0] && typeof latestQ.rows[0].to_state === 'string'
              ? String(latestQ.rows[0].to_state)
              : null;

          const validTransition =
            (prevState === null && parsed.data.toState === 'DRAFT') ||
            ((prevState === 'DRAFT' || prevState === 'REOPENED') &&
              parsed.data.toState === 'RECONCILED') ||
            (prevState === 'RECONCILED' && parsed.data.toState === 'PROPOSED');

          if (!validTransition) {
            throw new ProductApiError(
              409,
              'INVALID_PERIOD_TRANSITION',
              `Cannot transition period ${parsed.data.periodMonth} from ${prevState ?? 'NONE'} to ${parsed.data.toState}`
            );
          }

          const digest = crypto
            .createHash('sha256')
            .update(
              JSON.stringify({
                periodMonth: parsed.data.periodMonth,
                fromState: prevState,
                toState: parsed.data.toState,
                reason: reasonSafe.text,
              }),
              'utf8'
            )
            .digest('hex');

          const insQ = await client.query(
            `INSERT INTO atithi_product_v1.finance_period_events (
               tenant_id, fy_code, period_month, from_state, to_state,
               proposal_id, maker_user_id, actor_user_id, mfa_grant_id,
               reconciliation_sha256, reason, idempotency_key
             ) VALUES (
               $1::uuid, $2, $3, $4, $5,
               NULL, NULL, $6::uuid, NULL,
               $7, $8, $9
             )
             RETURNING id, tenant_id, fy_code, period_month, from_state, to_state,
                       proposal_id, maker_user_id, actor_user_id, mfa_grant_id,
                       reconciliation_sha256, reason, created_at::text`,
            [
              principal.tenantId,
              parsed.data.fyCode,
              parsed.data.periodMonth,
              prevState,
              parsed.data.toState,
              principal.userId,
              digest,
              reasonSafe.text,
              parsed.data.idempotencyKey.trim(),
            ]
          );
          const insertedEvent = mapPeriodEventRow(insQ.rows[0]);

          if (parsed.data.reconciliationLine) {
            const rl = parsed.data.reconciliationLine;
            const expBig = BigInt(toBigIntPaiseString(rl.expectedPaise));
            const recBig = BigInt(toBigIntPaiseString(rl.recordedPaise));
            const varBig = recBig - expBig;
            const lineSha = crypto
              .createHash('sha256')
              .update(
                JSON.stringify({
                  periodMonth: parsed.data.periodMonth,
                  lineKind: rl.lineKind,
                  expected: expBig.toString(10),
                  recorded: recBig.toString(10),
                }),
                'utf8'
              )
              .digest('hex');
            await client.query(
              `INSERT INTO atithi_product_v1.finance_reconciliation_lines (
                 tenant_id, fy_code, period_month, period_event_id, invoice_id, booking_id,
                 line_kind, expected_paise, recorded_paise, variance_paise, match_status,
                 worker_fee_paise, recorded_by_user_id, line_sha256
               ) VALUES (
                 $1::uuid, $2, $3, $4::uuid, $5::uuid, $6::uuid,
                 $7, $8::bigint, $9::bigint, $10::bigint, $11,
                 0, $12::uuid, $13
               )`,
              [
                principal.tenantId,
                parsed.data.fyCode,
                parsed.data.periodMonth,
                insertedEvent.id,
                rl.invoiceId ?? null,
                rl.bookingId ?? null,
                rl.lineKind,
                expBig.toString(10),
                recBig.toString(10),
                varBig.toString(10),
                rl.matchStatus,
                principal.userId,
                lineSha,
              ]
            );
          }

          return insertedEvent;
        }
      );
      sendOk(res, 201, { source: 'PG16_LIVE', event });
    } catch (err) {
      if (err instanceof ProductApiError) {
        sendErr(res, err.status, err.code, err.message);
        return true;
      }
      const mapped = mapPgError(err);
      sendErr(res, mapped.status, mapped.code, mapped.error);
    }
    return true;
  }

  // GET /proposals or POST /proposals (ADMIN)
  if (relPath === 'proposals') {
    if (method === 'GET') {
      const principal = await resolvePrincipal(req, res, ctx, ['ADMIN']);
      if (!principal) return true;
      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;
      const keyset = parseKeysetParams(url.searchParams, CREATED_AT_SORT_ALLOWLIST, 'createdAt');
      if (!keyset.ok) {
        sendErr(res, 400, keyset.code, keyset.error);
        return true;
      }
      try {
        const result = await withTenantTx(
          pool,
          { tenantId: principal.tenantId, role: ctx.txRole },
          async (client) => {
            const ks = buildKeysetClause(keyset.params, 'id', 1);
            const q = await client.query(
              `SELECT id, tenant_id, proposal_kind, resolution_state, fy_code, period_month,
                      invoice_id, adjustment_kind, amount_paise::text, taxable_paise::text,
                      gst_paise::text, worker_fee_paise::text, quarter_code, section_code,
                      subject_role, subject_user_id, tax_ref_masked, tds_rate_bps,
                      tds_paise::text, export_format, maker_user_id, reason,
                      payload_sha256, created_at, created_at::text AS created_at_cursor
                 FROM atithi_product_v1.finance_control_proposals
                WHERE ${ks.predicateSql}
                ${ks.orderBySql}
                LIMIT $${ks.values.length + 1}`,
              [...ks.values, keyset.params.limit + 1]
            );
            const slice = q.rows.slice(0, keyset.params.limit);
            const nextCursor =
              q.rows.length > keyset.params.limit && slice.length > 0
                ? encodeKeysetCursor(
                    keyset.params.sortKey,
                    String(slice[slice.length - 1].created_at_cursor),
                    String(slice[slice.length - 1].id)
                  )
                : null;
            return { items: slice.map(mapProposalRow), nextCursor };
          }
        );
        sendOk(res, 200, { source: 'PG16_LIVE', ...result, asOf: new Date().toISOString() });
      } catch (err) {
        const mapped = mapPgError(err);
        sendErr(res, mapped.status, mapped.code, mapped.error);
      }
      return true;
    }

    if (method === 'POST') {
      const principal = await resolvePrincipal(req, res, ctx, ['ADMIN']);
      if (!principal) return true;
      const body = await readJsonBody(req);
      if (!body.ok) {
        sendErr(res, body.status, body.code, body.error);
        return true;
      }
      const parsed = createProposalSchema.safeParse(body.value);
      if (!parsed.success) {
        sendErr(res, 400, 'INVALID_INPUT', 'Invalid finance control proposal payload');
        return true;
      }
      const d = parsed.data;
      const reasonSafe = validateSafeFinanceText(d.reason, 'Proposal reason');
      if (!reasonSafe.ok) {
        sendErr(res, 400, reasonSafe.code, reasonSafe.error);
        return true;
      }
      let amountPaiseStr: string | null = null;
      let taxablePaiseStr: string | null = null;
      let gstPaiseStr: string | null = null;
      try {
        if (d.amountPaise !== undefined && d.amountPaise !== null) {
          amountPaiseStr = toBigIntPaiseString(d.amountPaise);
          if (BigInt(amountPaiseStr) <= 0n) {
            sendErr(res, 400, 'INVALID_INPUT', 'amountPaise must be > 0');
            return true;
          }
        }
        if (d.taxablePaise !== undefined && d.taxablePaise !== null) {
          taxablePaiseStr = toBigIntPaiseString(d.taxablePaise);
        }
        if (d.gstPaise !== undefined && d.gstPaise !== null) {
          gstPaiseStr = toBigIntPaiseString(d.gstPaise);
        }
      } catch (err) {
        sendErr(res, 400, 'INVALID_INPUT', err instanceof Error ? err.message : 'Invalid paise amount');
        return true;
      }

      if (d.proposalKind === 'CN_ISSUE' || d.proposalKind === 'DN_ISSUE') {
        if (!d.invoiceId || !amountPaiseStr) {
          sendErr(res, 400, 'INVALID_INPUT', 'CN/DN proposals require invoiceId and positive amountPaise');
          return true;
        }
      }
      let tdsQuarterDb: string | null = null;
      let tdsSectionDb: string | null = null;
      let tdsSubjectRoleDb: string | null = null;
      let tdsSubjectUserIdDb: string | null = null;
      let tdsTaxRefMaskedDb: string | null = null;
      let tdsRateBpsDb: number | null = null;
      let tdsPaiseDb: string | null = null;
      let exportFormatDb: FinanceExportFormat | null = null;

      if (d.proposalKind === 'TDS_ENTRY_APPROVE') {
        if (
          !d.tdsQuarter ||
          !d.tdsSection ||
          !d.subjectRole ||
          !d.subjectUserId ||
          !d.taxRefMasked ||
          d.tdsRateBps === undefined ||
          d.tdsRateBps === null ||
          !amountPaiseStr
        ) {
          sendErr(
            res,
            400,
            'INVALID_INPUT',
            'TDS proposals require tdsQuarter, tdsSection, subjectRole, subjectUserId, taxRefMasked, tdsRateBps, and positive gross amountPaise'
          );
          return true;
        }
        const maskedCheck = validateMaskedTaxRef(d.taxRefMasked);
        if (!maskedCheck.ok) {
          sendErr(res, 400, 'INVALID_TAX_REF_MASKED', maskedCheck.error);
          return true;
        }
        const grossBig = BigInt(amountPaiseStr);
        const rateBpsBig = BigInt(d.tdsRateBps);
        tdsQuarterDb = d.tdsQuarter;
        tdsSectionDb = d.tdsSection;
        tdsSubjectRoleDb = d.subjectRole;
        tdsSubjectUserIdDb = d.subjectUserId.toLowerCase();
        tdsTaxRefMaskedDb = maskedCheck.value;
        tdsRateBpsDb = d.tdsRateBps;
        tdsPaiseDb = ((grossBig * rateBpsBig) / 10000n).toString(10);
      }

      if (d.proposalKind === 'EXPORT_SIGNOFF') {
        if (!d.exportFormat) {
          sendErr(res, 400, 'INVALID_INPUT', 'EXPORT_SIGNOFF proposals require exportFormat');
          return true;
        }
        exportFormatDb = d.exportFormat;
      }

      const pool = await requireSafePool(res, ctx);
      if (!pool) return true;

      try {
        const proposal = await withTenantTx(
          pool,
          { tenantId: principal.tenantId, role: ctx.txRole },
          async (client) => {
            if (d.proposalKind === 'TDS_ENTRY_APPROVE') {
              const subjQ = await client.query(
                `SELECT role FROM atithi_product_v1.users WHERE tenant_id = $1::uuid AND id = $2::uuid LIMIT 1`,
                [principal.tenantId, tdsSubjectUserIdDb]
              );
              if (subjQ.rows.length === 0) {
                throw new ProductApiError(404, 'REFERENCE_NOT_FOUND', 'Target TDS deductee user not found');
              }
              if (String(subjQ.rows[0].role) !== tdsSubjectRoleDb) {
                throw new ProductApiError(
                  400,
                  'INVALID_INPUT',
                  'TDS subjectRole does not match deductee user role'
                );
              }
            }

            if (d.proposalKind === 'CN_ISSUE' || d.proposalKind === 'DN_ISSUE') {
              await client.query(
                `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`,
                [`${principal.tenantId}:inv:${d.invoiceId}`]
              );
              const invQ = await client.query(
                `SELECT total_paise::text FROM atithi_product_v1.gst_invoices WHERE tenant_id = $1::uuid AND id = $2::uuid LIMIT 1`,
                [principal.tenantId, d.invoiceId]
              );
              if (invQ.rows.length === 0) {
                throw new ProductApiError(404, 'INVOICE_NOT_FOUND', 'Target GST invoice not found');
              }
              const invoiceTotalPaise = BigInt(String(invQ.rows[0].total_paise));
              const notesQ = await client.query(
                `SELECT COALESCE(SUM(CASE WHEN note_kind = 'CN' THEN amount_paise ELSE 0 END), 0)::text AS cn_sum,
                        COALESCE(SUM(CASE WHEN note_kind = 'DN' THEN amount_paise ELSE 0 END), 0)::text AS dn_sum
                   FROM atithi_product_v1.gst_adjustment_notes
                  WHERE tenant_id = $1::uuid AND invoice_id = $2::uuid`,
                [principal.tenantId, d.invoiceId]
              );
              const cnSum = BigInt(String(notesQ.rows[0]?.cn_sum ?? '0'));
              const dnSum = BigInt(String(notesQ.rows[0]?.dn_sum ?? '0'));
              const adjKind = d.proposalKind === 'CN_ISSUE' ? 'CN' : 'DN';
              const capCheck = checkAdjustmentCap({
                invoiceTotalPaise,
                existingCnPaise: cnSum,
                existingDnPaise: dnSum,
                kind: adjKind,
                requestedPaise: BigInt(amountPaiseStr!),
              });
              if (!capCheck.ok) {
                throw new ProductApiError(422, capCheck.code, capCheck.error);
              }
            }

            if (d.proposalKind === 'PERIOD_CLOSE' || d.proposalKind === 'PERIOD_REOPEN') {
              await client.query(
                `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`,
                [`${principal.tenantId}:period:${d.periodMonth}`]
              );
              const latestQ = await client.query(
                `SELECT to_state
                   FROM atithi_product_v1.finance_period_events
                  WHERE tenant_id = $1::uuid AND period_month = $2
                  ORDER BY created_at DESC, id DESC
                  LIMIT 1`,
                [principal.tenantId, d.periodMonth]
              );
              const currentState =
                latestQ.rows[0] && typeof latestQ.rows[0].to_state === 'string'
                  ? String(latestQ.rows[0].to_state)
                  : null;
              if (d.proposalKind === 'PERIOD_CLOSE' && currentState !== 'RECONCILED' && currentState !== 'PROPOSED') {
                throw new ProductApiError(
                  409,
                  'INVALID_PERIOD_STATE',
                  `PERIOD_CLOSE requires RECONCILED period state (current: ${currentState ?? 'NONE'})`
                );
              }
              if (d.proposalKind === 'PERIOD_REOPEN' && currentState !== 'CLOSED') {
                throw new ProductApiError(
                  409,
                  'INVALID_PERIOD_STATE',
                  `PERIOD_REOPEN requires CLOSED period state (current: ${currentState ?? 'NONE'})`
                );
              }
            }

            const payloadSha = crypto
              .createHash('sha256')
              .update(
                JSON.stringify({
                  proposalKind: d.proposalKind,
                  fyCode: d.fyCode,
                  periodMonth: d.periodMonth,
                  invoiceId: d.invoiceId ?? null,
                  amountPaise: amountPaiseStr,
                  tdsQuarter: tdsQuarterDb,
                  tdsSection: tdsSectionDb,
                  subjectRole: tdsSubjectRoleDb,
                  subjectUserId: tdsSubjectUserIdDb,
                  taxRefMasked: tdsTaxRefMaskedDb,
                  tdsRateBps: tdsRateBpsDb,
                  tdsPaise: tdsPaiseDb,
                  exportFormat: exportFormatDb,
                  reason: reasonSafe.text,
                }),
                'utf8'
              )
              .digest('hex');

            const adjKindDb =
              d.proposalKind === 'CN_ISSUE' ? 'CN' : d.proposalKind === 'DN_ISSUE' ? 'DN' : null;
            const insQ = await client.query(
              `INSERT INTO atithi_product_v1.finance_control_proposals (
                 tenant_id, proposal_kind, resolution_state, fy_code, period_month,
                 invoice_id, adjustment_kind, amount_paise, taxable_paise, gst_paise,
                 worker_fee_paise, quarter_code, section_code, subject_role, subject_user_id,
                 tax_ref_masked, tds_rate_bps, tds_paise, export_format,
                 maker_user_id, reason, payload_sha256, idempotency_key
               ) VALUES (
                 $1::uuid, $2, 'OPEN', $3, $4,
                 $5::uuid, $6, $7::bigint, $8::bigint, $9::bigint,
                 0, $10, $11, $12, $13::uuid,
                 $14, $15, $16::bigint, $17,
                 $18::uuid, $19, $20, $21
               )
               RETURNING id, tenant_id, proposal_kind, resolution_state, fy_code, period_month,
                         invoice_id, adjustment_kind, amount_paise::text, taxable_paise::text,
                         gst_paise::text, worker_fee_paise::text, quarter_code, section_code,
                         subject_role, subject_user_id, tax_ref_masked, tds_rate_bps,
                         tds_paise::text, export_format, maker_user_id, reason,
                         payload_sha256, created_at::text`,
              [
                principal.tenantId,
                d.proposalKind,
                d.fyCode,
                d.periodMonth,
                d.invoiceId ?? null,
                adjKindDb,
                amountPaiseStr,
                taxablePaiseStr,
                gstPaiseStr,
                tdsQuarterDb,
                tdsSectionDb,
                tdsSubjectRoleDb,
                tdsSubjectUserIdDb,
                tdsTaxRefMaskedDb,
                tdsRateBpsDb,
                tdsPaiseDb,
                exportFormatDb,
                principal.userId,
                reasonSafe.text,
                payloadSha,
                d.idempotencyKey.trim(),
              ]
            );
            const createdProposal = mapProposalRow(insQ.rows[0]);

            // If period was RECONCILED and proposal is PERIOD_CLOSE, automatically advance RECONCILED -> PROPOSED
            if (d.proposalKind === 'PERIOD_CLOSE') {
              const latestAfterQ = await client.query(
                `SELECT to_state FROM atithi_product_v1.finance_period_events
                  WHERE tenant_id = $1::uuid AND period_month = $2
                  ORDER BY created_at DESC, id DESC LIMIT 1`,
                [principal.tenantId, d.periodMonth]
              );
              if (latestAfterQ.rows[0]?.to_state === 'RECONCILED') {
                await client.query(
                  `INSERT INTO atithi_product_v1.finance_period_events (
                     tenant_id, fy_code, period_month, from_state, to_state,
                     proposal_id, maker_user_id, actor_user_id, mfa_grant_id,
                     reconciliation_sha256, reason, idempotency_key
                   ) VALUES (
                     $1::uuid, $2, $3, 'RECONCILED', 'PROPOSED',
                     $4::uuid, NULL, $5::uuid, NULL,
                     $6, $7, $8
                   )`,
                  [
                    principal.tenantId,
                    d.fyCode,
                    d.periodMonth,
                    createdProposal.id,
                    principal.userId,
                    payloadSha,
                    reasonSafe.text,
                    `prop-evt:${createdProposal.id}`,
                  ]
                );
              }
            }

            return createdProposal;
          }
        );
        sendOk(res, 201, { source: 'PG16_LIVE', proposal });
      } catch (err) {
        if (err instanceof ProductApiError) {
          sendErr(res, err.status, err.code, err.message);
          return true;
        }
        const mapped = mapPgError(err);
        sendErr(res, mapped.status, mapped.code, mapped.error);
      }
      return true;
    }

    // [V4-ALLOW-R1] RFC 9110 15.5.6 fall-through of the `proposals` route block: the block answers
    // GET (list, `if (method === 'GET')`) and POST (propose, `if (method === 'POST')`) and nothing else.
    setMethodAllowHeader(res, ['GET', 'POST']);
    sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
    return true;
  }

  // POST /proposals/:id/decide (ADMIN Checker: Maker != Checker + MFA <= 300s)
  const decideMatch = relPath.match(/^proposals\/([^/]+)\/decide$/);
  if (decideMatch) {
    if (method !== 'POST') {
      setMethodAllowHeader(res, ['POST']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }
    const proposalId = safeDecodePathSegment(decideMatch[1]);
    if (!proposalId || !STRICT_UUID_REGEX.test(proposalId)) {
      sendErr(res, 400, 'MALFORMED_ID', 'Invalid proposal UUID');
      return true;
    }
    const principal = await resolvePrincipal(req, res, ctx, ['ADMIN']);
    if (!principal) return true;
    const body = await readJsonBody(req);
    if (!body.ok) {
      sendErr(res, body.status, body.code, body.error);
      return true;
    }
    const parsed = decideProposalSchema.safeParse(body.value);
    if (!parsed.success) {
      sendErr(res, 400, 'INVALID_INPUT', 'Invalid proposal decision payload');
      return true;
    }
    const reasonSafe = validateSafeFinanceText(parsed.data.reason, 'Decision reason');
    if (!reasonSafe.ok) {
      sendErr(res, 400, reasonSafe.code, reasonSafe.error);
      return true;
    }
    const pool = await requireSafePool(res, ctx);
    if (!pool) return true;

    try {
      const outcome = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          const propQ = await client.query(
            `SELECT id, tenant_id, proposal_kind, resolution_state, fy_code, period_month,
                    invoice_id, adjustment_kind, amount_paise::text, taxable_paise::text,
                    gst_paise::text, worker_fee_paise::text, quarter_code, section_code,
                    subject_role, subject_user_id, tax_ref_masked, tds_rate_bps,
                    tds_paise::text, export_format, maker_user_id, reason,
                    payload_sha256, created_at::text
               FROM atithi_product_v1.finance_control_proposals
              WHERE tenant_id = $1::uuid AND id = $2::uuid
              LIMIT 1`,
            [principal.tenantId, proposalId.toLowerCase()]
          );
          if (propQ.rows.length === 0) {
            throw new ProductApiError(404, 'PROPOSAL_NOT_FOUND', 'Finance control proposal not found');
          }
          const prop = mapProposalRow(propQ.rows[0]);

          // 1. Enforce Maker != Checker BEFORE acquiring lock or consuming MFA grant
          if (prop.makerUserId.toLowerCase() === principal.userId) {
            throw new ProductApiError(
              403,
              'SELF_APPROVAL_FORBIDDEN',
              'Maker cannot approve or reject own finance control proposal'
            );
          }

          // 2. Acquire per-proposal advisory lock BEFORE checking terminal decision
          //    (finance_control_proposals is INSERT/SELECT only, so pg_advisory_xact_lock serializes checkers safely)
          await client.query(
            `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`,
            [`${principal.tenantId}:decide:${prop.id}`]
          );

          // 3. Re-check existing terminal decision INSIDE transaction AFTER lock acquisition
          const existingDecQ = await client.query(
            `SELECT id FROM atithi_product_v1.unified_approval_decisions
              WHERE tenant_id = $1::uuid AND kind = 'FINANCE_CONTROL' AND target_id = $2::uuid
              LIMIT 1`,
            [principal.tenantId, prop.id]
          );
          if (existingDecQ.rows.length > 0 || prop.resolutionState !== 'OPEN') {
            throw new ProductApiError(
              409,
              'PROPOSAL_ALREADY_DECIDED',
              'Finance control proposal already has a terminal decision'
            );
          }

          // 4. Enforce mandatory 5-min (<= 300s) action-bound MFA step-up
          const mfa = await consumeFinanceMfaGrant(
            req,
            principal,
            ctx,
            FINANCE_CONTROL_STEP_UP_ACTION,
            url.pathname,
            prop.id,
            body.value,
            client
          );
          if (!mfa.ok) {
            throw new ProductApiError(mfa.status, mfa.code, mfa.error);
          }

          const uadQ = await client.query(
            `INSERT INTO atithi_product_v1.unified_approval_decisions (
               tenant_id, kind, target_id, target_version,
               maker_user_id, checker_user_id, decision, reason, mfa_grant_id
             ) VALUES (
               $1::uuid, 'FINANCE_CONTROL', $2::uuid, 1,
               $3::uuid, $4::uuid, $5, $6, $7
             )
             RETURNING id, created_at::text`,
            [
              principal.tenantId,
              prop.id,
              prop.makerUserId,
              principal.userId,
              parsed.data.decision,
              reasonSafe.text,
              mfa.grantId,
            ]
          );

          // 5. Execute approved domain side effect
          let createdArtifact: Record<string, unknown> | null = null;
          if (parsed.data.decision === 'APPROVED') {
            if (prop.proposalKind === 'PERIOD_CLOSE' || prop.proposalKind === 'PERIOD_REOPEN') {
              const targetToState = prop.proposalKind === 'PERIOD_CLOSE' ? 'CLOSED' : 'REOPENED';
              const expectedFromState = prop.proposalKind === 'PERIOD_CLOSE' ? 'PROPOSED' : 'CLOSED';
              const evtQ = await client.query(
                `INSERT INTO atithi_product_v1.finance_period_events (
                   tenant_id, fy_code, period_month, from_state, to_state,
                   proposal_id, maker_user_id, actor_user_id, mfa_grant_id,
                   reconciliation_sha256, reason, idempotency_key
                 ) VALUES (
                   $1::uuid, $2, $3, $4, $5,
                   $6::uuid, $7::uuid, $8::uuid, $9,
                   $10, $11, $12
                 )
                 RETURNING id, to_state`,
                [
                  principal.tenantId,
                  prop.fyCode,
                  prop.periodMonth,
                  expectedFromState,
                  targetToState,
                  prop.id,
                  prop.makerUserId,
                  principal.userId,
                  mfa.grantId,
                  prop.payloadSha256,
                  reasonSafe.text,
                  `decide:${prop.id}`,
                ]
              );
              createdArtifact = { periodEventId: String(evtQ.rows[0].id), toState: String(evtQ.rows[0].to_state) };
            } else if (prop.proposalKind === 'CN_ISSUE' || prop.proposalKind === 'DN_ISSUE') {
              if (!prop.invoiceId || !prop.amountPaise) {
                throw new ProductApiError(400, 'INVALID_PROPOSAL', 'CN/DN proposal missing invoice or amount');
              }
              await client.query(
                `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`,
                [`${principal.tenantId}:inv:${prop.invoiceId}`]
              );
              const invQ = await client.query(
                `SELECT total_paise::text FROM atithi_product_v1.gst_invoices WHERE tenant_id = $1::uuid AND id = $2::uuid LIMIT 1`,
                [principal.tenantId, prop.invoiceId]
              );
              if (invQ.rows.length === 0) {
                throw new ProductApiError(404, 'INVOICE_NOT_FOUND', 'Target invoice not found');
              }
              const invoiceTotalPaise = BigInt(String(invQ.rows[0].total_paise));
              const notesQ = await client.query(
                `SELECT COALESCE(SUM(CASE WHEN note_kind = 'CN' THEN amount_paise ELSE 0 END), 0)::text AS cn_sum,
                        COALESCE(SUM(CASE WHEN note_kind = 'DN' THEN amount_paise ELSE 0 END), 0)::text AS dn_sum
                   FROM atithi_product_v1.gst_adjustment_notes
                  WHERE tenant_id = $1::uuid AND invoice_id = $2::uuid`,
                [principal.tenantId, prop.invoiceId]
              );
              const adjKind = prop.proposalKind === 'CN_ISSUE' ? 'CN' : 'DN';
              const capCheck = checkAdjustmentCap({
                invoiceTotalPaise,
                existingCnPaise: BigInt(String(notesQ.rows[0]?.cn_sum ?? '0')),
                existingDnPaise: BigInt(String(notesQ.rows[0]?.dn_sum ?? '0')),
                kind: adjKind,
                requestedPaise: BigInt(prop.amountPaise),
              });
              if (!capCheck.ok) {
                throw new ProductApiError(422, capCheck.code, capCheck.error);
              }
              const seqQ = await client.query(
                `INSERT INTO atithi_product_v1.gst_serial_counters (tenant_id, fy_code, doc_kind, last_seq)
                 VALUES ($1::uuid, $2, $3, 1)
                 ON CONFLICT (tenant_id, fy_code, doc_kind)
                 DO UPDATE SET last_seq = atithi_product_v1.gst_serial_counters.last_seq + 1
                 RETURNING last_seq`,
                [principal.tenantId, prop.fyCode, adjKind]
              );
              const seq = Number(seqQ.rows[0].last_seq);
              const noteNumber = `${adjKind}${prop.fyCode.replace('-', '')}-${String(seq).padStart(5, '0')}`;
              const noteQ = await client.query(
                `INSERT INTO atithi_product_v1.gst_adjustment_notes (
                   tenant_id, invoice_id, note_kind, fy_code, note_number, amount_paise, reason, issue_date
                 ) VALUES (
                   $1::uuid, $2::uuid, $3, $4, $5, $6::bigint, $7, CURRENT_DATE
                 )
                 RETURNING id, note_number`,
                [
                  principal.tenantId,
                  prop.invoiceId,
                  adjKind,
                  prop.fyCode,
                  noteNumber,
                  prop.amountPaise,
                  reasonSafe.text.slice(0, 200),
                ]
              );
              createdArtifact = {
                noteId: String(noteQ.rows[0].id),
                noteNumber: String(noteQ.rows[0].note_number),
                noteKind: adjKind,
                amountPaise: prop.amountPaise,
              };
            } else if (prop.proposalKind === 'TDS_ENTRY_APPROVE') {
              if (
                !prop.quarterCode ||
                !prop.sectionCode ||
                !prop.subjectRole ||
                !prop.subjectUserId ||
                !prop.taxRefMasked ||
                prop.tdsRateBps === null ||
                !prop.amountPaise ||
                !prop.tdsPaise
              ) {
                throw new ProductApiError(
                  422,
                  'INVALID_PROPOSAL',
                  'TDS approval proposal is missing required persisted metadata'
                );
              }
              const maskedCheck = validateMaskedTaxRef(prop.taxRefMasked);
              if (!maskedCheck.ok) {
                throw new ProductApiError(422, 'INVALID_PROPOSAL', maskedCheck.error);
              }
              const grossBig = BigInt(prop.amountPaise);
              const rateBps = BigInt(prop.tdsRateBps);
              const expectedTdsBig = (grossBig * rateBps) / 10000n;
              const tdsBig = BigInt(prop.tdsPaise);
              if (grossBig <= 0n || tdsBig !== expectedTdsBig || tdsBig > grossBig) {
                throw new ProductApiError(
                  422,
                  'INVALID_PROPOSAL',
                  'TDS proposal withholding amount does not match persisted rate and gross amount'
                );
              }
              const netBig = grossBig - tdsBig;
              const tdsQ = await client.query(
                `INSERT INTO atithi_product_v1.finance_tds_entries (
                   tenant_id, fy_code, period_month, quarter_code, section_code,
                   subject_role, subject_user_id, tax_ref_masked, gross_paise,
                   tds_rate_bps, tds_paise, net_after_tds_paise, worker_fee_paise,
                   proposal_id, maker_user_id, checker_user_id, mfa_grant_id,
                   challan_status, idempotency_key
                 ) VALUES (
                   $1::uuid, $2, $3, $4, $5,
                   $6, $7::uuid, $8, $9::bigint,
                   $10, $11::bigint, $12::bigint, 0,
                   $13::uuid, $14::uuid, $15::uuid, $16,
                   'ACCRUED', $17
                 )
                 RETURNING id, quarter_code, section_code, subject_role, subject_user_id,
                           tax_ref_masked, gross_paise::text, tds_rate_bps,
                           tds_paise::text, net_after_tds_paise::text`,
                [
                  principal.tenantId,
                  prop.fyCode,
                  prop.periodMonth,
                  prop.quarterCode,
                  prop.sectionCode,
                  prop.subjectRole,
                  prop.subjectUserId,
                  maskedCheck.value,
                  grossBig.toString(10),
                  prop.tdsRateBps,
                  tdsBig.toString(10),
                  netBig.toString(10),
                  prop.id,
                  prop.makerUserId,
                  principal.userId,
                  mfa.grantId,
                  `tds:${prop.id}`,
                ]
              );
              const tdsRow = tdsQ.rows[0];
              createdArtifact = {
                tdsEntryId: String(tdsRow.id),
                quarterCode: String(tdsRow.quarter_code),
                sectionCode: String(tdsRow.section_code),
                subjectRole: String(tdsRow.subject_role),
                subjectUserId: String(tdsRow.subject_user_id),
                taxRefMasked: String(tdsRow.tax_ref_masked),
                grossPaise: toBigIntPaiseString(tdsRow.gross_paise),
                tdsRateBps: Number(tdsRow.tds_rate_bps),
                tdsPaise: toBigIntPaiseString(tdsRow.tds_paise),
                netAfterTdsPaise: toBigIntPaiseString(tdsRow.net_after_tds_paise),
              };
            } else if (prop.proposalKind === 'EXPORT_SIGNOFF') {
              if (!prop.exportFormat) {
                throw new ProductApiError(
                  422,
                  'INVALID_PROPOSAL',
                  'EXPORT_SIGNOFF proposal is missing required exportFormat'
                );
              }
              const signoffWatermark = 'INTERNAL_CHECKER_SIGNOFF — PENDING CA / IRP FILING';
              const expQ = await client.query(
                `INSERT INTO atithi_product_v1.finance_export_artifacts (
                   tenant_id, fy_code, period_month, export_format, scope_role, scope_user_id,
                   row_count, total_taxable_paise, total_gst_paise, artifact_sha256,
                   proposal_id, maker_user_id, actor_user_id, mfa_grant_id,
                   watermark_text, idempotency_key
                 ) VALUES (
                   $1::uuid, $2, $3, $4, 'ADMIN', NULL,
                   0, $5::bigint, $6::bigint, $7,
                   $8::uuid, $9::uuid, $10::uuid, $11,
                   $12, $13
                 )
                 RETURNING id, export_format, watermark_text, artifact_sha256`,
                [
                  principal.tenantId,
                  prop.fyCode,
                  prop.periodMonth,
                  prop.exportFormat,
                  prop.taxablePaise ?? '0',
                  prop.gstPaise ?? '0',
                  prop.payloadSha256,
                  prop.id,
                  prop.makerUserId,
                  principal.userId,
                  mfa.grantId,
                  signoffWatermark,
                  `exp-sign:${prop.id}`,
                ]
              );
              createdArtifact = {
                exportArtifactId: String(expQ.rows[0].id),
                exportFormat: String(expQ.rows[0].export_format),
                watermarkText: String(expQ.rows[0].watermark_text),
              };
            }
          }

          return {
            proposalId: prop.id,
            proposalKind: prop.proposalKind,
            decision: parsed.data.decision,
            decisionId: String(uadQ.rows[0].id),
            mfaGrantId: mfa.grantId,
            createdArtifact,
            decidedAt: toIsoString(uadQ.rows[0].created_at),
          };
        }
      );
      sendOk(res, 200, { source: 'PG16_LIVE', ...outcome });
    } catch (err) {
      if (err instanceof ProductApiError) {
        sendErr(res, err.status, err.code, err.message);
        return true;
      }
      const mapped = mapPgError(err);
      sendErr(res, mapped.status, mapped.code, mapped.error);
    }
    return true;
  }

  // GET /invoices (ADMIN | BUYER own-scope | AGENCY own-scope, keyset)
  if (relPath === 'invoices') {
    if (method !== 'GET') {
      setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }
    const principal = await resolvePrincipal(req, res, ctx, ['ADMIN', 'BUYER', 'AGENCY']);
    if (!principal) return true;
    const pool = await requireSafePool(res, ctx);
    if (!pool) return true;
    const keyset = parseKeysetParams(url.searchParams, INVOICE_SORT_ALLOWLIST, 'createdAt');
    if (!keyset.ok) {
      sendErr(res, 400, keyset.code, keyset.error);
      return true;
    }
    try {
      const result = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          const ks = buildKeysetClause(keyset.params, 'gi.id', principal.role === 'ADMIN' ? 1 : 2);
          const ownerSql = principal.role === 'ADMIN' ? 'TRUE' : 'gi.org_user_id = $1::uuid';
          const params = principal.role === 'ADMIN' ? [...ks.values, keyset.params.limit + 1] : [principal.userId, ...ks.values, keyset.params.limit + 1];
          const q = await client.query(
            `SELECT gi.id, gi.booking_id, gi.org_user_id, gi.fy_code, gi.invoice_number,
                    gi.taxable_paise::text, gi.gst_paise::text, gi.total_paise::text,
                    gi.sac_code, gi.issue_date::text, gi.created_at::text,
                    gi.created_at::text AS created_at_cursor
               FROM atithi_product_v1.gst_invoices gi
              WHERE ${ownerSql} AND ${ks.predicateSql}
              ${ks.orderBySql}
              LIMIT $${params.length}`,
            params
          );
          const slice = q.rows.slice(0, keyset.params.limit);
          const nextCursor =
            q.rows.length > keyset.params.limit && slice.length > 0
              ? encodeKeysetCursor(
                  keyset.params.sortKey,
                  String(slice[slice.length - 1].created_at_cursor),
                  String(slice[slice.length - 1].id)
                )
              : null;

          // Aggregate FY monthly totals using BigInt
          const monthlyMap = new Map<string, { taxable: bigint; gst: bigint; total: bigint; count: number }>();
          const items = slice.map((r) => {
            const taxable = toBigIntPaiseString(r.taxable_paise);
            const gst = toBigIntPaiseString(r.gst_paise);
            const total = toBigIntPaiseString(r.total_paise);
            const monthKey = String(r.issue_date).slice(0, 7);
            const cur = monthlyMap.get(monthKey) ?? { taxable: 0n, gst: 0n, total: 0n, count: 0 };
            cur.taxable += BigInt(taxable);
            cur.gst += BigInt(gst);
            cur.total += BigInt(total);
            cur.count += 1;
            monthlyMap.set(monthKey, cur);
            return {
              id: String(r.id),
              bookingId: r.booking_id ? String(r.booking_id) : null,
              orgUserId: String(r.org_user_id),
              fyCode: String(r.fy_code),
              invoiceNumber: String(r.invoice_number),
              taxablePaise: taxable,
              gstPaise: gst,
              totalPaise: total,
              sacCode: String(r.sac_code),
              issueDate: String(r.issue_date),
              workerFeePaise: '0' as const,
              createdAt: toIsoString(r.created_at),
            };
          });
          const fyMonthlySummary = [...monthlyMap.entries()].map(([periodMonth, agg]) => ({
            periodMonth,
            invoiceCount: agg.count,
            taxablePaise: agg.taxable.toString(10),
            gstPaise: agg.gst.toString(10),
            totalPaise: agg.total.toString(10),
          }));

          return { items, fyMonthlySummary, nextCursor };
        }
      );
      sendOk(res, 200, {
        source: 'PG16_LIVE',
        scope: principal.role,
        workerFeePaise: '0',
        ...result,
        asOf: new Date().toISOString(),
      });
    } catch (err) {
      const mapped = mapPgError(err);
      sendErr(res, mapped.status, mapped.code, mapped.error);
    }
    return true;
  }

  // GET /credit-notes (ADMIN | BUYER own-scope | AGENCY own-scope, keyset)
  if (relPath === 'credit-notes') {
    if (method !== 'GET') {
      setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }
    const principal = await resolvePrincipal(req, res, ctx, ['ADMIN', 'BUYER', 'AGENCY']);
    if (!principal) return true;
    const pool = await requireSafePool(res, ctx);
    if (!pool) return true;
    const keyset = parseKeysetParams(url.searchParams, CN_SORT_ALLOWLIST, 'createdAt');
    if (!keyset.ok) {
      sendErr(res, 400, keyset.code, keyset.error);
      return true;
    }
    try {
      const result = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          const ks = buildKeysetClause(keyset.params, 'gan.id', principal.role === 'ADMIN' ? 1 : 2);
          const ownerSql = principal.role === 'ADMIN' ? 'TRUE' : 'gi.org_user_id = $1::uuid';
          const params = principal.role === 'ADMIN' ? [...ks.values, keyset.params.limit + 1] : [principal.userId, ...ks.values, keyset.params.limit + 1];
          const q = await client.query(
            `SELECT gan.id, gan.invoice_id, gi.invoice_number, gi.total_paise::text AS invoice_total_paise,
                    gan.note_kind, gan.fy_code, gan.note_number, gan.amount_paise::text,
                    gan.reason, gan.issue_date::text, gan.created_at::text,
                    gan.created_at::text AS created_at_cursor
               FROM atithi_product_v1.gst_adjustment_notes gan
               JOIN atithi_product_v1.gst_invoices gi
                 ON gi.tenant_id = gan.tenant_id AND gi.id = gan.invoice_id
              WHERE ${ownerSql} AND ${ks.predicateSql}
              ${ks.orderBySql}
              LIMIT $${params.length}`,
            params
          );
          const slice = q.rows.slice(0, keyset.params.limit);
          const nextCursor =
            q.rows.length > keyset.params.limit && slice.length > 0
              ? encodeKeysetCursor(
                  keyset.params.sortKey,
                  String(slice[slice.length - 1].created_at_cursor),
                  String(slice[slice.length - 1].id)
                )
              : null;
          return {
            items: slice.map((r) => ({
              id: String(r.id),
              invoiceId: String(r.invoice_id),
              invoiceNumber: String(r.invoice_number),
              invoiceTotalPaise: toBigIntPaiseString(r.invoice_total_paise),
              noteKind: String(r.note_kind),
              fyCode: String(r.fy_code),
              noteNumber: String(r.note_number),
              amountPaise: toBigIntPaiseString(r.amount_paise),
              reason: String(r.reason),
              issueDate: String(r.issue_date),
              createdAt: toIsoString(r.created_at),
            })),
            nextCursor,
          };
        }
      );
      sendOk(res, 200, {
        source: 'PG16_LIVE',
        scope: principal.role,
        workerFeePaise: '0',
        ...result,
        asOf: new Date().toISOString(),
      });
    } catch (err) {
      const mapped = mapPgError(err);
      sendErr(res, mapped.status, mapped.code, mapped.error);
    }
    return true;
  }

  // GET /tds (ADMIN | AGENCY own-scope, keyset)
  if (relPath === 'tds') {
    if (method !== 'GET') {
      setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }
    const principal = await resolvePrincipal(req, res, ctx, ['ADMIN', 'AGENCY']);
    if (!principal) return true;
    const pool = await requireSafePool(res, ctx);
    if (!pool) return true;
    const keyset = parseKeysetParams(url.searchParams, CREATED_AT_SORT_ALLOWLIST, 'createdAt');
    if (!keyset.ok) {
      sendErr(res, 400, keyset.code, keyset.error);
      return true;
    }
    try {
      const result = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          const ks = buildKeysetClause(keyset.params, 'id', principal.role === 'ADMIN' ? 1 : 2);
          const ownerSql = principal.role === 'ADMIN' ? 'TRUE' : 'subject_user_id = $1::uuid';
          const params = principal.role === 'ADMIN' ? [...ks.values, keyset.params.limit + 1] : [principal.userId, ...ks.values, keyset.params.limit + 1];
          const q = await client.query(
            `SELECT id, fy_code, period_month, quarter_code, section_code, subject_role,
                    subject_user_id, tax_ref_masked, gross_paise::text, tds_rate_bps,
                    tds_paise::text, net_after_tds_paise::text, challan_status,
                    created_at::text, created_at::text AS created_at_cursor
               FROM atithi_product_v1.finance_tds_entries
              WHERE ${ownerSql} AND ${ks.predicateSql}
              ${ks.orderBySql}
              LIMIT $${params.length}`,
            params
          );
          const slice = q.rows.slice(0, keyset.params.limit);
          const nextCursor =
            q.rows.length > keyset.params.limit && slice.length > 0
              ? encodeKeysetCursor(
                  keyset.params.sortKey,
                  String(slice[slice.length - 1].created_at_cursor),
                  String(slice[slice.length - 1].id)
                )
              : null;
          return {
            items: slice.map((r) => ({
              id: String(r.id),
              fyCode: String(r.fy_code),
              periodMonth: String(r.period_month),
              quarterCode: String(r.quarter_code),
              sectionCode: String(r.section_code),
              subjectRole: String(r.subject_role),
              subjectUserId: String(r.subject_user_id),
              taxRefMasked: String(r.tax_ref_masked),
              grossPaise: toBigIntPaiseString(r.gross_paise),
              tdsRateBps: Number(r.tds_rate_bps),
              tdsPaise: toBigIntPaiseString(r.tds_paise),
              netAfterTdsPaise: toBigIntPaiseString(r.net_after_tds_paise),
              workerFeePaise: '0' as const,
              challanStatus: String(r.challan_status),
              createdAt: toIsoString(r.created_at),
            })),
            nextCursor,
          };
        }
      );
      sendOk(res, 200, {
        source: 'PG16_LIVE',
        scope: principal.role,
        workerFeePaise: '0',
        ...result,
        asOf: new Date().toISOString(),
      });
    } catch (err) {
      const mapped = mapPgError(err);
      sendErr(res, mapped.status, mapped.code, mapped.error);
    }
    return true;
  }

  // GET /holds (ADMIN | AGENCY own-scope, keyset)
  if (relPath === 'holds') {
    if (method !== 'GET') {
      setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }
    const principal = await resolvePrincipal(req, res, ctx, ['ADMIN', 'AGENCY']);
    if (!principal) return true;
    const pool = await requireSafePool(res, ctx);
    if (!pool) return true;
    const keyset = parseKeysetParams(url.searchParams, RECON_SORT_ALLOWLIST, 'createdAt');
    if (!keyset.ok) {
      sendErr(res, 400, keyset.code, keyset.error);
      return true;
    }
    try {
      const result = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          // [CPO #008 P1] Type-confused predicate fix. `$1` is the ACTOR USER id here (every other
          // AGENCY ownerSql in this file compares a user column to $1: gi.org_user_id, subject_user_id,
          // worker_id), yet `b.agency_tenant_id` holds a TENANT id. A user UUID can never equal a tenant
          // UUID, so that arm was permanently FALSE: it silently voided the agency-ownership read, so an
          // agency user could not see reconciliation lines their own agency's bookings carried when a
          // colleague (or an admin) recorded them. It was an under-read, not a leak - but it is a latent
          // hazard: the moment $1 was switched to the tenant, the sibling arm became the CPO #007 leak.
          // The tenant now travels in its OWN bind ($2, appended after the keyset values so the cursor
          // binds shift to $3/$4 and LIMIT stays at $<params.length>). No new template interpolation is
          // introduced, so the V4 SQL-template ratchet is untouched.
          const ks = buildKeysetClause(keyset.params, 'r.id', principal.role === 'ADMIN' ? 1 : 3);
          const ownerSql =
            principal.role === 'ADMIN'
              ? 'TRUE'
              : '(b.agency_tenant_id = $2::uuid OR r.recorded_by_user_id = $1::uuid)';
          const params =
            principal.role === 'ADMIN'
              ? [...ks.values, keyset.params.limit + 1]
              : [principal.userId, principal.tenantId, ...ks.values, keyset.params.limit + 1];
          const q = await client.query(
            `SELECT r.id, r.fy_code, r.period_month, r.booking_id, r.invoice_id, r.line_kind,
                    r.expected_paise::text, r.recorded_paise::text, r.variance_paise::text,
                    r.match_status, r.created_at::text, r.created_at::text AS created_at_cursor
               FROM atithi_product_v1.finance_reconciliation_lines r
               LEFT JOIN atithi_product_v1.bookings b
                 ON b.tenant_id = r.tenant_id AND b.id = r.booking_id
              WHERE ${ownerSql} AND ${ks.predicateSql}
              ${ks.orderBySql}
              LIMIT $${params.length}`,
            params
          );
          const slice = q.rows.slice(0, keyset.params.limit);
          const nextCursor =
            q.rows.length > keyset.params.limit && slice.length > 0
              ? encodeKeysetCursor(
                  keyset.params.sortKey,
                  String(slice[slice.length - 1].created_at_cursor),
                  String(slice[slice.length - 1].id)
                )
              : null;
          return {
            items: slice.map((r) => ({
              id: String(r.id),
              fyCode: String(r.fy_code),
              periodMonth: String(r.period_month),
              bookingId: r.booking_id ? String(r.booking_id) : null,
              invoiceId: r.invoice_id ? String(r.invoice_id) : null,
              lineKind: String(r.line_kind),
              expectedPaise: toBigIntPaiseString(r.expected_paise),
              recordedPaise: toBigIntPaiseString(r.recorded_paise),
              variancePaise: toSignedBigIntPaiseString(r.variance_paise),
              matchStatus: String(r.match_status),
              workerFeePaise: '0' as const,
              createdAt: toIsoString(r.created_at),
            })),
            nextCursor,
          };
        }
      );
      sendOk(res, 200, {
        source: 'PG16_LIVE',
        scope: principal.role,
        workerFeePaise: '0',
        ...result,
        asOf: new Date().toISOString(),
      });
    } catch (err) {
      const mapped = mapPgError(err);
      sendErr(res, mapped.status, mapped.code, mapped.error);
    }
    return true;
  }

  // GET /worker-statements (WORKER own-scope ONLY + ADMIN, keyset; Rs.0 fee, Direct Bank DBT, NO wallet)
  if (relPath === 'worker-statements') {
    if (method !== 'GET') {
      setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }
    const principal = await resolvePrincipal(req, res, ctx, ['WORKER', 'ADMIN']);
    if (!principal) return true;
    const pool = await requireSafePool(res, ctx);
    if (!pool) return true;
    const keyset = parseKeysetParams(url.searchParams, CREATED_AT_SORT_ALLOWLIST, 'createdAt');
    if (!keyset.ok) {
      sendErr(res, 400, keyset.code, keyset.error);
      return true;
    }
    try {
      const result = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          const ks = buildKeysetClause(keyset.params, 'id', principal.role === 'ADMIN' ? 1 : 2);
          const ownerSql = principal.role === 'ADMIN' ? 'TRUE' : 'worker_id = $1::uuid';
          const params = principal.role === 'ADMIN' ? [...ks.values, keyset.params.limit + 1] : [principal.userId, ...ks.values, keyset.params.limit + 1];
          const q = await client.query(
            `SELECT id, worker_id, booking_id, payout_tracker_id, fy_code, period_month,
                    base_pay_paise::text, overtime_paise::text, bonus_paise::text,
                    worker_fee_paise::text, gross_payable_paise::text, net_dbt_paise::text,
                    settlement_channel, approved_overtime_minutes, bank_ref_masked,
                    created_at::text, created_at::text AS created_at_cursor
               FROM atithi_product_v1.finance_worker_pay_terms
              WHERE ${ownerSql} AND ${ks.predicateSql}
              ${ks.orderBySql}
              LIMIT $${params.length}`,
            params
          );
          const slice = q.rows.slice(0, keyset.params.limit);
          const nextCursor =
            q.rows.length > keyset.params.limit && slice.length > 0
              ? encodeKeysetCursor(
                  keyset.params.sortKey,
                  String(slice[slice.length - 1].created_at_cursor),
                  String(slice[slice.length - 1].id)
                )
              : null;

          const monthlyMap = new Map<string, { gross: bigint; overtime: bigint; shifts: number }>();
          const items = slice.map((r) => {
            const basePayPaise = toBigIntPaiseString(r.base_pay_paise);
            const overtimePaise = toBigIntPaiseString(r.overtime_paise);
            const bonusPaise = toBigIntPaiseString(r.bonus_paise);
            const grossPayablePaise = toBigIntPaiseString(r.gross_payable_paise);
            const netDbtPaise = toBigIntPaiseString(r.net_dbt_paise);
            const pm = String(r.period_month);
            const cur = monthlyMap.get(pm) ?? { gross: 0n, overtime: 0n, shifts: 0 };
            cur.gross += BigInt(grossPayablePaise);
            cur.overtime += BigInt(overtimePaise);
            cur.shifts += 1;
            monthlyMap.set(pm, cur);
            return {
              id: String(r.id),
              workerId: String(r.worker_id),
              bookingId: r.booking_id ? String(r.booking_id) : null,
              payoutTrackerId: r.payout_tracker_id ? String(r.payout_tracker_id) : null,
              fyCode: String(r.fy_code),
              periodMonth: pm,
              basePayPaise,
              overtimePaise,
              bonusPaise,
              workerFeePaise: '0' as const,
              grossPayablePaise,
              netDbtPaise,
              settlementChannel: 'DIRECT_BANK_DBT' as const,
              approvedOvertimeMinutes: Number(r.approved_overtime_minutes),
              bankRefMasked: sanitizeMaskedBankRef(r.bank_ref_masked),
              createdAt: toIsoString(r.created_at),
            };
          });
          const monthlySummary = [...monthlyMap.entries()].map(([periodMonth, agg]) => ({
            periodMonth,
            shiftCount: agg.shifts,
            grossPayablePaise: agg.gross.toString(10),
            overtimePaise: agg.overtime.toString(10),
            workerFeePaise: '0' as const,
          }));
          return { items, monthlySummary, nextCursor };
        }
      );
      sendOk(res, 200, {
        source: 'PG16_LIVE',
        workerFeePaise: '0',
        zeroWorkerFee: true,
        walletSupported: false,
        settlementChannel: 'DIRECT_BANK_DBT',
        ...result,
        asOf: new Date().toISOString(),
      });
    } catch (err) {
      const mapped = mapPgError(err);
      sendErr(res, mapped.status, mapped.code, mapped.error);
    }
    return true;
  }

  // POST /exports/generate (ADMIN | BUYER own-scope | AGENCY own-scope)
  if (relPath === 'exports/generate') {
    if (method !== 'POST') {
      setMethodAllowHeader(res, ['POST']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }
    const principal = await resolvePrincipal(req, res, ctx, ['ADMIN', 'BUYER', 'AGENCY']);
    if (!principal) return true;
    const body = await readJsonBody(req);
    if (!body.ok) {
      sendErr(res, body.status, body.code, body.error);
      return true;
    }
    const parsed = generateExportSchema.safeParse(body.value);
    if (!parsed.success) {
      sendErr(res, 400, 'INVALID_INPUT', 'Invalid export generation payload');
      return true;
    }
    const { fyCode, periodMonth, exportFormat, idempotencyKey, proposalId } = parsed.data;
    if (principal.role === 'BUYER' && exportFormat !== 'GST_DRAFT_PDF') {
      sendErr(res, 403, 'FORBIDDEN', 'BUYER exports are restricted to GST_DRAFT_PDF');
      return true;
    }
    if (principal.role === 'AGENCY' && exportFormat === 'TDS_CSV') {
      sendErr(res, 403, 'FORBIDDEN', 'TDS_CSV export requires ADMIN role');
      return true;
    }

    const pool = await requireSafePool(res, ctx);
    if (!pool) return true;

    try {
      const generated = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          await client.query(
            `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`,
            [`${principal.tenantId}:export:${periodMonth}:${exportFormat}`]
          );

          let verifiedProposalId: string | null = null;
          let verifiedMakerUserId: string | null = null;
          let verifiedMfaGrantId: string | null = null;
          let watermarkText = 'DRAFT — PENDING CA / IRP SIGN-OFF';

          if (proposalId) {
            if (principal.role !== 'ADMIN') {
              throw new ProductApiError(403, 'FORBIDDEN', 'Only ADMIN can reference an EXPORT_SIGNOFF proposal');
            }
            const signQ = await client.query(
              `SELECT p.id, p.proposal_kind, p.fy_code, p.period_month, p.export_format, p.maker_user_id,
                      uad.decision, uad.mfa_grant_id
                 FROM atithi_product_v1.finance_control_proposals p
                 JOIN atithi_product_v1.unified_approval_decisions uad
                   ON uad.tenant_id = p.tenant_id
                  AND uad.kind = 'FINANCE_CONTROL'
                  AND uad.target_id = p.id
                WHERE p.tenant_id = $1::uuid AND p.id = $2::uuid
                LIMIT 1`,
              [principal.tenantId, proposalId.toLowerCase()]
            );
            if (signQ.rows.length === 0) {
              throw new ProductApiError(
                404,
                'PROPOSAL_NOT_FOUND',
                'Approved EXPORT_SIGNOFF proposal not found for this tenant'
              );
            }
            const s = signQ.rows[0];
            if (
              String(s.proposal_kind) !== 'EXPORT_SIGNOFF' ||
              String(s.decision) !== 'APPROVED' ||
              String(s.fy_code) !== fyCode ||
              String(s.period_month) !== periodMonth ||
              String(s.export_format ?? '') !== exportFormat ||
              !s.mfa_grant_id
            ) {
              throw new ProductApiError(
                422,
                'INVALID_SIGNOFF_EVIDENCE',
                'Referenced proposal is not an approved EXPORT_SIGNOFF matching FY, period, and exportFormat'
              );
            }
            if (String(s.maker_user_id).toLowerCase() === principal.userId) {
              throw new ProductApiError(
                403,
                'SELF_APPROVAL_FORBIDDEN',
                'Proposal maker cannot stamp a signed export artifact'
              );
            }
            verifiedProposalId = String(s.id);
            verifiedMakerUserId = String(s.maker_user_id);
            verifiedMfaGrantId = String(s.mfa_grant_id);
            watermarkText = 'INTERNAL_CHECKER_SIGNOFF — PENDING CA / IRP FILING';
          }

          let rowCount = 0;
          let totalTaxable = 0n;
          let totalGst = 0n;
          let contentBuf: Buffer;
          let contentType: string;
          let filename: string;

          if (exportFormat === 'TDS_CSV') {
            const tdsQ = await client.query(
              `SELECT fy_code, period_month, quarter_code, section_code, subject_role,
                      subject_user_id, tax_ref_masked, gross_paise::text, tds_rate_bps,
                      tds_paise::text, net_after_tds_paise::text, challan_status
                 FROM atithi_product_v1.finance_tds_entries
                WHERE fy_code = $1 AND period_month = $2
                ORDER BY created_at DESC, id DESC
                LIMIT 100`,
              [fyCode, periodMonth]
            );
            const tdsRows = tdsQ.rows.map((r) => {
              const grossStr = toBigIntPaiseString(r.gross_paise);
              totalTaxable += BigInt(grossStr);
              return {
                FY: String(r.fy_code),
                Period: String(r.period_month),
                Quarter: String(r.quarter_code),
                TdsSection: String(r.section_code),
                SubjectRole: String(r.subject_role),
                SubjectRef: `USR-${String(r.subject_user_id).slice(0, 8).toUpperCase()}`,
                TaxRefMasked: String(r.tax_ref_masked),
                GrossPaise: grossStr,
                TdsRateBps: String(r.tds_rate_bps),
                TdsPaise: toBigIntPaiseString(r.tds_paise),
                NetAfterTdsPaise: toBigIntPaiseString(r.net_after_tds_paise),
                WorkerFeePaise: '0',
                ChallanStatus: String(r.challan_status),
                Status: 'VERIFIED_DUAL_CONTROL_UNFILED',
              };
            });
            rowCount = tdsRows.length;
            const csv =
              tdsRows.length > 0
                ? buildTallyCsvDocument(tdsRows)
                : Papa.unparse(
                    {
                      fields: [
                        'FY',
                        'Period',
                        'Quarter',
                        'TdsSection',
                        'SubjectRole',
                        'SubjectRef',
                        'TaxRefMasked',
                        'GrossPaise',
                        'TdsRateBps',
                        'TdsPaise',
                        'NetAfterTdsPaise',
                        'WorkerFeePaise',
                        'ChallanStatus',
                        'Status',
                      ],
                      data: [],
                    },
                    { escapeFormulae: true, newline: '\n' }
                  );
            contentBuf = Buffer.from(csv, 'utf8');
            contentType = 'text/csv; charset=utf-8';
            filename = `atithi-tds-${periodMonth}.csv`;
          } else {
            const ownerSql = principal.role === 'ADMIN' ? 'TRUE' : 'gi.org_user_id = $1::uuid';
            const params = principal.role === 'ADMIN' ? [fyCode] : [principal.userId, fyCode];
            const invQ = await client.query(
              `SELECT gi.invoice_number, gi.issue_date::text, gi.sac_code,
                      gi.taxable_paise::text, gi.gst_paise::text, gi.total_paise::text,
                      gi.org_user_id
                 FROM atithi_product_v1.gst_invoices gi
                WHERE ${ownerSql} AND gi.fy_code = $${params.length}
                ORDER BY gi.issue_date DESC, gi.id DESC
                LIMIT 100`,
              params
            );

            const rows = invQ.rows.map((r) => ({
              invoiceNumber: String(r.invoice_number),
              issueDate: String(r.issue_date),
              sacCode: String(r.sac_code),
              taxablePaise: toBigIntPaiseString(r.taxable_paise),
              gstPaise: toBigIntPaiseString(r.gst_paise),
              totalPaise: toBigIntPaiseString(r.total_paise),
              partyRef: `ORG-${String(r.org_user_id).slice(0, 8).toUpperCase()}`,
            }));

            rowCount = rows.length;
            for (const row of rows) {
              totalTaxable += BigInt(row.taxablePaise);
              totalGst += BigInt(row.gstPaise);
            }

            if (exportFormat === 'GST_DRAFT_PDF') {
              const pdfBytes = await generateDraftGstPdfBytes({
                title: `${principal.role} GST Draft Schedule`,
                fyCode,
                periodMonth,
                watermarkText,
                rows,
              });
              contentBuf = Buffer.from(pdfBytes);
              contentType = 'application/pdf';
              filename = `atithi-gst-draft-${periodMonth}.pdf`;
            } else if (exportFormat === 'TALLY_XML') {
              const xml = buildTallyXmlDocument({
                fyCode,
                periodMonth,
                watermarkText,
                vouchers: rows.map((r) => ({
                  voucherNumber: r.invoiceNumber,
                  voucherDate: r.issueDate.replace(/-/g, ''),
                  partyRef: r.partyRef,
                  taxablePaise: r.taxablePaise,
                  gstPaise: r.gstPaise,
                  totalPaise: r.totalPaise,
                  sacCode: r.sacCode,
                  narration: `AtithiOps GST Draft (${periodMonth})`,
                })),
              });
              contentBuf = Buffer.from(xml, 'utf8');
              contentType = 'application/xml; charset=utf-8';
              filename = `atithi-tally-${periodMonth}.xml`;
            } else {
              const csvRows = rows.map((r) => ({
                FY: fyCode,
                Period: periodMonth,
                InvoiceNumber: r.invoiceNumber,
                IssueDate: r.issueDate,
                SAC: r.sacCode,
                PartyRef: r.partyRef,
                TaxablePaise: r.taxablePaise,
                GstPaise: r.gstPaise,
                TotalPaise: r.totalPaise,
                WorkerFeePaise: '0',
              }));
              const csv = buildTallyCsvDocument(csvRows);
              contentBuf = Buffer.from(csv, 'utf8');
              contentType = 'text/csv; charset=utf-8';
              filename = `atithi-tally-${periodMonth}.csv`;
            }
          }

          const sha256 = crypto.createHash('sha256').update(contentBuf).digest('hex');
          const scopeRole = principal.role === 'ADMIN' ? 'ADMIN' : principal.role;
          const insQ = await client.query(
            `INSERT INTO atithi_product_v1.finance_export_artifacts (
               tenant_id, fy_code, period_month, export_format, scope_role, scope_user_id,
               row_count, total_taxable_paise, total_gst_paise, artifact_sha256,
               proposal_id, maker_user_id, actor_user_id, mfa_grant_id,
               watermark_text, idempotency_key
             ) VALUES (
               $1::uuid, $2, $3, $4, $5, $6::uuid,
               $7, $8::bigint, $9::bigint, $10,
               $11::uuid, $12::uuid, $13::uuid, $14,
               $15, $16
             )
             RETURNING id, created_at::text`,
            [
              principal.tenantId,
              fyCode,
              periodMonth,
              exportFormat,
              scopeRole,
              principal.role === 'ADMIN' ? null : principal.userId,
              rowCount,
              totalTaxable.toString(10),
              totalGst.toString(10),
              sha256,
              verifiedProposalId,
              verifiedMakerUserId,
              principal.userId,
              verifiedMfaGrantId,
              watermarkText,
              idempotencyKey.trim(),
            ]
          );

          return {
            artifactId: String(insQ.rows[0].id),
            exportFormat,
            fyCode,
            periodMonth,
            rowCount,
            totalTaxablePaise: totalTaxable.toString(10),
            totalGstPaise: totalGst.toString(10),
            artifactSha256: sha256,
            watermarkText,
            contentType,
            filename,
            contentBase64: contentBuf.toString('base64'),
            createdAt: toIsoString(insQ.rows[0].created_at),
          };
        }
      );
      sendOk(res, 201, { source: 'PG16_LIVE', workerFeePaise: '0', ...generated });
    } catch (err) {
      if (err instanceof ProductApiError) {
        sendErr(res, err.status, err.code, err.message);
        return true;
      }
      const mapped = mapPgError(err);
      sendErr(res, mapped.status, mapped.code, mapped.error);
    }
    return true;
  }

  // POST /providers/irp-submit (ADMIN -> 503 PROVIDER_NOT_CONFIGURED when env absent)
  if (relPath === 'providers/irp-submit') {
    if (method !== 'POST') {
      setMethodAllowHeader(res, ['POST']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }
    const principal = await resolvePrincipal(req, res, ctx, ['ADMIN']);
    if (!principal) return true;
    const providers = readProviderStatuses(envLookup);
    if (providers.gstIrpStatus === 'NOT_CONFIGURED') {
      sendErr(
        res,
        503,
        'PROVIDER_NOT_CONFIGURED',
        'Live GST IRP credentials are not configured',
        { missingEnvVars: providers.missingIrpVars, status: providers.gstIrpStatus }
      );
      return true;
    }
    sendErr(
      res,
      501,
      'PROVIDER_EXECUTION_DISABLED',
      'GST IRP credentials present (CONFIGURED_UNVERIFIED) but live e-invoice dispatch is disabled in this control slice'
    );
    return true;
  }

  // POST /providers/razorpayx-payout (ADMIN -> 503 PROVIDER_NOT_CONFIGURED when env absent)
  if (relPath === 'providers/razorpayx-payout') {
    if (method !== 'POST') {
      setMethodAllowHeader(res, ['POST']); // RFC 9110 15.5.6
      sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return true;
    }
    const principal = await resolvePrincipal(req, res, ctx, ['ADMIN']);
    if (!principal) return true;
    const providers = readProviderStatuses(envLookup);
    if (providers.razorpayXStatus === 'NOT_CONFIGURED') {
      sendErr(
        res,
        503,
        'PROVIDER_NOT_CONFIGURED',
        'Live RazorpayX payout credentials are not configured',
        { missingEnvVars: providers.missingRazorpayXVars, status: providers.razorpayXStatus }
      );
      return true;
    }
    sendErr(
      res,
      501,
      'PROVIDER_EXECUTION_DISABLED',
      'RazorpayX credentials present (CONFIGURED_UNVERIFIED) but live bank payout dispatch is disabled in this control slice'
    );
    return true;
  }

  sendErr(res, 404, 'NOT_FOUND', `Unknown finance-controls endpoint: ${relPath}`);
  return true;
}
