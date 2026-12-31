/**
 * AtithiOps V4 — GM25 Tamper-Evident Audit Export Service (Big-4 & Hotel Finance Ready)
 *
 * Security & Accounting Guarantees:
 *   - Deterministic RFC 4180 CSV export with formula-injection neutralization for leading
 *     `=`, `+`, `-`, `@`, `\t`, `\r` (including whitespace-padded triggers).
 *   - Deterministic canonical JSON export (recursively key-sorted, stable row ordering).
 *   - Strict tenant isolation: rejects empty/invalid `tenantId` or cross-tenant rows fail-closed.
 *   - Masked PII ONLY: supports fail-closed `REJECT` (default) or `SCRUB` sanitization for raw
 *     12-digit Aadhaar/UAN, PAN, Indian mobile numbers, unmasked emails, and decimal/DMS GPS.
 *   - Strict BigInt / decimal-string paise math (ZERO JS Number/float money math), BigInt
 *     GST/TDS arithmetic conservation, and immutable `workerFeePaise = 0` invariant.
 *   - Tamper-evident SHA-256 manifest digest computed over exact exported UTF-8 bytes, row counts,
 *     `tenantId`, and `generatedAtIso` via `node:crypto`.
 */

import { createHash } from 'node:crypto';

export type PaiseInput = bigint | string;
export type PiiEnforcementMode = 'REJECT' | 'SCRUB';
export type TaxSupplyType = 'INTRA_STATE' | 'INTER_STATE';
export type AuditReconciliationStatus = 'PENDING_PROVIDER_CONFIRMATION' | 'CONFIRMED_BY_PROVIDER';

export type Gm25AuditExportErrorCode =
  | 'INVALID_TENANT_ID'
  | 'TENANT_MISMATCH'
  | 'INVALID_TIMESTAMP'
  | 'INVALID_PAISE_AMOUNT'
  | 'WORKER_FEE_FORBIDDEN'
  | 'SETTLEMENT_MATH_MISMATCH'
  | 'MUSTER_CONSERVATION_MISMATCH'
  | 'RAW_PII_DETECTED'
  | 'INVALID_HASH'
  | 'INVALID_INPUT';

export class Gm25AuditExportError extends Error {
  readonly code: Gm25AuditExportErrorCode;

  constructor(code: Gm25AuditExportErrorCode, message: string) {
    super(message);
    this.name = 'Gm25AuditExportError';
    this.code = code;
  }
}

export interface LedgerAuditExportRowInput {
  readonly tenantId: string;
  readonly eventId: string;
  readonly bookingId: string;
  readonly seq: number;
  readonly eventType: string;
  readonly actorUserId: string;
  readonly actorRole: string;
  readonly prevHash: string;
  readonly payloadHash: string;
  readonly amountDeltaPaise: PaiseInput;
  readonly workerFeePaise: PaiseInput;
  readonly occurredAtIso: string;
}

export interface MusterAuditExportRowInput {
  readonly tenantId: string;
  readonly musterId: string;
  readonly bookingId: string;
  readonly status: 'DRAFT' | 'SUBMITTED' | 'EXCEPTION_REVIEW' | 'APPROVED' | 'LOCKED';
  readonly makerUserId: string;
  readonly checkerUserId: string;
  readonly scheduledHeadcount: number;
  readonly verifiedWorkedCount: number;
  readonly noShowUnfilledCount: number;
  readonly swappedOutReplacedCount: number;
  readonly workerFeePaise: PaiseInput;
  readonly lockedAtIso: string;
  readonly notes: string;
}

export interface SettlementAuditExportRowInput {
  readonly tenantId: string;
  readonly settlementId: string;
  readonly bookingId: string;
  readonly utrReference: string;
  readonly idempotencyKey: string;
  readonly taxSupplyType: TaxSupplyType;
  readonly baseAmountPaise: PaiseInput;
  readonly cgstPaise: PaiseInput;
  readonly sgstPaise: PaiseInput;
  readonly igstPaise: PaiseInput;
  readonly tdsPaise: PaiseInput;
  readonly netPayablePaise: PaiseInput;
  readonly workerFeePaise: PaiseInput;
  readonly reconciliationStatus: AuditReconciliationStatus;
  readonly settledAtIso: string;
}

export interface Gm25AuditExportRequest {
  readonly tenantId: string;
  readonly generatedAtIso: string;
  readonly piiMode?: PiiEnforcementMode;
  readonly ledgerRows: readonly LedgerAuditExportRowInput[];
  readonly musterRows: readonly MusterAuditExportRowInput[];
  readonly settlementRows: readonly SettlementAuditExportRowInput[];
}

export interface NormalizedLedgerAuditRow {
  readonly amountDeltaPaise: string;
  readonly actorRole: string;
  readonly actorUserId: string;
  readonly bookingId: string;
  readonly eventId: string;
  readonly eventType: string;
  readonly occurredAtIso: string;
  readonly payloadHash: string;
  readonly prevHash: string;
  readonly seq: number;
  readonly tenantId: string;
  readonly workerFeePaise: '0';
}

export interface NormalizedMusterAuditRow {
  readonly bookingId: string;
  readonly checkerUserId: string;
  readonly lockedAtIso: string;
  readonly makerUserId: string;
  readonly musterId: string;
  readonly noShowUnfilledCount: number;
  readonly notes: string;
  readonly scheduledHeadcount: number;
  readonly status: string;
  readonly swappedOutReplacedCount: number;
  readonly tenantId: string;
  readonly verifiedWorkedCount: number;
  readonly workerFeePaise: '0';
}

export interface NormalizedSettlementAuditRow {
  readonly baseAmountPaise: string;
  readonly bookingId: string;
  readonly cgstPaise: string;
  readonly idempotencyKey: string;
  readonly igstPaise: string;
  readonly netPayablePaise: string;
  readonly reconciliationStatus: AuditReconciliationStatus;
  readonly settledAtIso: string;
  readonly settlementId: string;
  readonly sgstPaise: string;
  readonly taxSupplyType: TaxSupplyType;
  readonly tdsPaise: string;
  readonly tenantId: string;
  readonly utrReference: string;
  readonly workerFeePaise: '0';
}

export interface AuditExportManifest {
  readonly csvByteLength: number;
  readonly csvSha256: string;
  readonly generatedAtIso: string;
  readonly jsonByteLength: number;
  readonly jsonSha256: string;
  readonly manifestDigestSha256: string;
  readonly rowCounts: {
    readonly ledger: number;
    readonly muster: number;
    readonly settlement: number;
    readonly total: number;
  };
  readonly tenantId: string;
}

export interface Gm25AuditExportBundle {
  readonly canonicalJson: string;
  readonly csv: string;
  readonly manifest: AuditExportManifest;
}

const STRICT_UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-7][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;
const SIGNED_DECIMAL_INT_REGEX = /^-?\d{1,20}$/;
const UNSIGNED_DECIMAL_INT_REGEX = /^\d{1,20}$/;
const ISO_TS_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;

// Raw PII & raw GPS detection patterns
const RAW_AADHAAR_REGEX = /\b\d{4}[-\s]\d{4}[-\s]\d{4}\b|\b\d{12}\b/g;
const RAW_PAN_REGEX = /\b[A-Z]{5}\d{4}[A-Z]\b/g;
const RAW_MOBILE_REGEX = /(?:\+91[-\s]?)?[6-9]\d{9}\b/g;
const RAW_EMAIL_REGEX = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const RAW_DECIMAL_GPS_REGEX =
  /(?:^|[\s,(;:])-?(?:[1-8]?\d\.\d{4,}|90\.0{4,})\s*,\s*-?(?:1[0-7]\d\.\d{4,}|[1-9]?\d\.\d{4,}|180\.0{4,})(?=$|[\s),;:])/g;
const RAW_DMS_GPS_REGEX =
  /\b\d{1,3}°\s*\d{1,2}['′]\s*\d{1,2}(?:\.\d+)?["″]?\s*[NSEW]\b/gi;

// Formula injection trigger: leading =, +, -, @, \t, \r (even after leading spaces)
const FORMULA_TRIGGER_REGEX = /^[ ]*[=+\-@\t\r]/;

function assertValidTenantUuid(value: unknown, code: 'INVALID_TENANT_ID' | 'TENANT_MISMATCH'): string {
  if (typeof value !== 'string' || !STRICT_UUID_REGEX.test(value.trim())) {
    throw new Gm25AuditExportError(
      code,
      'tenantId must be a valid RFC-4122/9562 UUID'
    );
  }
  return value.trim().toLowerCase();
}

function assertRowTenantMatches(expectedTenantId: string, rowTenantId: unknown, context: string): string {
  const normalized = assertValidTenantUuid(rowTenantId, 'TENANT_MISMATCH');
  if (normalized !== expectedTenantId) {
    throw new Gm25AuditExportError(
      'TENANT_MISMATCH',
      `Cross-tenant row rejected in ${context}`
    );
  }
  return normalized;
}

function assertIsoTimestamp(value: unknown, fieldName: string): string {
  if (typeof value !== 'string') {
    throw new Gm25AuditExportError('INVALID_TIMESTAMP', `${fieldName} must be an ISO-8601 string`);
  }
  const trimmed = value.trim();
  if (!ISO_TS_REGEX.test(trimmed) || !globalThis.Number.isFinite(Date.parse(trimmed))) {
    throw new Gm25AuditExportError(
      'INVALID_TIMESTAMP',
      `${fieldName} must be a valid ISO-8601 timestamp with timezone`
    );
  }
  return trimmed;
}

function assertSha256Hex(value: unknown, fieldName: string): string {
  if (typeof value !== 'string' || !SHA256_HEX_REGEX.test(value.trim().toLowerCase())) {
    throw new Gm25AuditExportError(
      'INVALID_HASH',
      `${fieldName} must be a 64-character lowercase SHA-256 hex digest`
    );
  }
  return value.trim().toLowerCase();
}

function parsePaiseBigInt(
  value: unknown,
  fieldName: string,
  allowNegative = false
): bigint {
  if (typeof value === 'bigint') {
    if (!allowNegative && value < 0n) {
      throw new Gm25AuditExportError('INVALID_PAISE_AMOUNT', `${fieldName} cannot be negative`);
    }
    return value;
  }
  if (typeof value === 'string') {
    const pattern = allowNegative ? SIGNED_DECIMAL_INT_REGEX : UNSIGNED_DECIMAL_INT_REGEX;
    if (!pattern.test(value)) {
      throw new Gm25AuditExportError(
        'INVALID_PAISE_AMOUNT',
        `${fieldName} must be an exact integer decimal string in paise`
      );
    }
    return BigInt(value);
  }
  throw new Gm25AuditExportError(
    'INVALID_PAISE_AMOUNT',
    `${fieldName} must be a bigint or integer decimal string (JS Number/float rejected)`
  );
}

function assertZeroWorkerFee(value: unknown, context: string): '0' {
  let fee: bigint;
  try {
    fee = parsePaiseBigInt(value, `${context}.workerFeePaise`, false);
  } catch {
    throw new Gm25AuditExportError(
      'WORKER_FEE_FORBIDDEN',
      `Zero worker fee invariant violated in ${context}`
    );
  }
  if (fee !== 0n) {
    throw new Gm25AuditExportError(
      'WORKER_FEE_FORBIDDEN',
      `Zero worker fee invariant violated in ${context}: expected 0n`
    );
  }
  return '0';
}

function assertNonNegativeSafeInt(value: unknown, fieldName: string): number {
  if (typeof value !== 'number' || !globalThis.Number.isSafeInteger(value) || value < 0) {
    throw new Gm25AuditExportError('INVALID_INPUT', `${fieldName} must be a non-negative safe integer`);
  }
  return value;
}

function containsUnmaskedEmail(value: string): boolean {
  const matches = value.match(RAW_EMAIL_REGEX) ?? [];
  return matches.some((m) => !m.includes('***'));
}

function sanitizeOrRejectPii(
  raw: unknown,
  fieldName: string,
  piiMode: PiiEnforcementMode,
  allowEmpty = false
): string {
  if (typeof raw !== 'string') {
    throw new Gm25AuditExportError('INVALID_INPUT', `${fieldName} must be a string`);
  }
  if (raw.includes('\u0000')) {
    throw new Gm25AuditExportError('INVALID_INPUT', `${fieldName} contains forbidden NUL byte`);
  }
  if (!allowEmpty && raw.trim().length === 0) {
    throw new Gm25AuditExportError('INVALID_INPUT', `${fieldName} cannot be empty`);
  }

  let out = raw;
  const hasAadhaar = new RegExp(RAW_AADHAAR_REGEX.source, 'g').test(out);
  const hasPan = new RegExp(RAW_PAN_REGEX.source, 'g').test(out);
  const hasMobile = new RegExp(RAW_MOBILE_REGEX.source, 'g').test(out);
  const hasEmail = containsUnmaskedEmail(out);
  const hasDecimalGps = new RegExp(RAW_DECIMAL_GPS_REGEX.source, 'g').test(out);
  const hasDmsGps = new RegExp(RAW_DMS_GPS_REGEX.source, 'gi').test(out);

  if (hasAadhaar || hasPan || hasMobile || hasEmail || hasDecimalGps || hasDmsGps) {
    if (piiMode === 'REJECT') {
      throw new Gm25AuditExportError(
        'RAW_PII_DETECTED',
        `Unmasked PII or raw GPS coordinates rejected in ${fieldName}`
      );
    }
    out = out
      .replace(RAW_AADHAAR_REGEX, '[REDACTED_AADHAAR]')
      .replace(RAW_PAN_REGEX, '[REDACTED_PAN]')
      .replace(RAW_MOBILE_REGEX, '[REDACTED_MOBILE]')
      .replace(RAW_EMAIL_REGEX, (m) => (m.includes('***') ? m : '[REDACTED_EMAIL]'))
      .replace(RAW_DECIMAL_GPS_REGEX, ' [REDACTED_GPS]')
      .replace(RAW_DMS_GPS_REGEX, '[REDACTED_GPS]');
  }

  return out;
}

/**
 * Neutralizes spreadsheet formula injection for leading `=`, `+`, `-`, `@`, `\t`, `\r`
 * and applies strict RFC 4180 CSV quoting.
 */
export function formatCsvCellRfc4180(rawValue: string | number | bigint): string {
  let cell = String(rawValue);

  if (FORMULA_TRIGGER_REGEX.test(cell)) {
    cell = `'${cell}`;
  }

  if (
    cell.includes(',') ||
    cell.includes('"') ||
    cell.includes('\n') ||
    cell.includes('\r')
  ) {
    return `"${cell.replaceAll('"', '""')}"`;
  }
  return cell;
}

/** Recursively sorts object keys for deterministic canonical JSON serialization. */
export function canonicalizeJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeJsonValue(item));
  }
  if (value !== null && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    const keys = Object.keys(value as Record<string, unknown>).sort((a, b) =>
      a < b ? -1 : a > b ? 1 : 0
    );
    for (const key of keys) {
      sorted[key] = canonicalizeJsonValue((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value;
}

export function sha256Hex(payload: string | Buffer): string {
  return createHash('sha256').update(payload).digest('hex');
}

const CSV_HEADER = [
  'record_kind',
  'tenant_id',
  'booking_id',
  'record_id',
  'seq_or_headcount',
  'status_or_event_type',
  'primary_actor_or_utr',
  'secondary_actor_or_idem_key',
  'tax_supply_type',
  'amount_or_base_paise',
  'cgst_paise',
  'sgst_paise',
  'igst_paise',
  'tds_paise',
  'net_payable_paise',
  'worker_fee_paise',
  'prev_hash',
  'payload_hash',
  'timestamp_iso',
  'notes_or_role',
] as const;

export function generateGm25AuditExport(
  request: Gm25AuditExportRequest
): Gm25AuditExportBundle {
  const tenantId = assertValidTenantUuid(request.tenantId, 'INVALID_TENANT_ID');
  const generatedAtIso = assertIsoTimestamp(request.generatedAtIso, 'generatedAtIso');
  const piiMode: PiiEnforcementMode = request.piiMode ?? 'REJECT';

  const normalizedLedger: NormalizedLedgerAuditRow[] = request.ledgerRows.map((row, idx) => {
    const ctx = `ledgerRows[${idx}]`;
    const rowTenantId = assertRowTenantMatches(tenantId, row.tenantId, ctx);
    const seq = assertNonNegativeSafeInt(row.seq, `${ctx}.seq`);
    if (seq < 1) {
      throw new Gm25AuditExportError('INVALID_INPUT', `${ctx}.seq must be >= 1`);
    }
    const delta = parsePaiseBigInt(row.amountDeltaPaise, `${ctx}.amountDeltaPaise`, true);
    const workerFee = assertZeroWorkerFee(row.workerFeePaise, ctx);

    return {
      amountDeltaPaise: delta.toString(),
      actorRole: sanitizeOrRejectPii(row.actorRole, `${ctx}.actorRole`, piiMode),
      actorUserId: sanitizeOrRejectPii(row.actorUserId, `${ctx}.actorUserId`, piiMode),
      bookingId: sanitizeOrRejectPii(row.bookingId, `${ctx}.bookingId`, piiMode),
      eventId: sanitizeOrRejectPii(row.eventId, `${ctx}.eventId`, piiMode),
      eventType: sanitizeOrRejectPii(row.eventType, `${ctx}.eventType`, piiMode),
      occurredAtIso: assertIsoTimestamp(row.occurredAtIso, `${ctx}.occurredAtIso`),
      payloadHash: assertSha256Hex(row.payloadHash, `${ctx}.payloadHash`),
      prevHash: assertSha256Hex(row.prevHash, `${ctx}.prevHash`),
      seq,
      tenantId: rowTenantId,
      workerFeePaise: workerFee,
    };
  });

  const normalizedMuster: NormalizedMusterAuditRow[] = request.musterRows.map((row, idx) => {
    const ctx = `musterRows[${idx}]`;
    const rowTenantId = assertRowTenantMatches(tenantId, row.tenantId, ctx);
    const scheduled = assertNonNegativeSafeInt(row.scheduledHeadcount, `${ctx}.scheduledHeadcount`);
    const worked = assertNonNegativeSafeInt(row.verifiedWorkedCount, `${ctx}.verifiedWorkedCount`);
    const noShow = assertNonNegativeSafeInt(row.noShowUnfilledCount, `${ctx}.noShowUnfilledCount`);
    const swapped = assertNonNegativeSafeInt(
      row.swappedOutReplacedCount,
      `${ctx}.swappedOutReplacedCount`
    );
    if (worked + noShow + swapped !== scheduled) {
      throw new Gm25AuditExportError(
        'MUSTER_CONSERVATION_MISMATCH',
        `Headcount conservation failed in ${ctx}: ${worked}+${noShow}+${swapped} !== ${scheduled}`
      );
    }
    const maker = sanitizeOrRejectPii(row.makerUserId, `${ctx}.makerUserId`, piiMode);
    const checker = sanitizeOrRejectPii(row.checkerUserId, `${ctx}.checkerUserId`, piiMode);
    if (maker.trim().toLowerCase() === checker.trim().toLowerCase()) {
      throw new Gm25AuditExportError(
        'INVALID_INPUT',
        `Maker != Checker violated in ${ctx}`
      );
    }
    const workerFee = assertZeroWorkerFee(row.workerFeePaise, ctx);

    return {
      bookingId: sanitizeOrRejectPii(row.bookingId, `${ctx}.bookingId`, piiMode),
      checkerUserId: checker,
      lockedAtIso: assertIsoTimestamp(row.lockedAtIso, `${ctx}.lockedAtIso`),
      makerUserId: maker,
      musterId: sanitizeOrRejectPii(row.musterId, `${ctx}.musterId`, piiMode),
      noShowUnfilledCount: noShow,
      notes: sanitizeOrRejectPii(row.notes, `${ctx}.notes`, piiMode, true),
      scheduledHeadcount: scheduled,
      status: sanitizeOrRejectPii(row.status, `${ctx}.status`, piiMode),
      swappedOutReplacedCount: swapped,
      tenantId: rowTenantId,
      verifiedWorkedCount: worked,
      workerFeePaise: workerFee,
    };
  });

  const normalizedSettlement: NormalizedSettlementAuditRow[] = request.settlementRows.map(
    (row, idx) => {
      const ctx = `settlementRows[${idx}]`;
      const rowTenantId = assertRowTenantMatches(tenantId, row.tenantId, ctx);
      const base = parsePaiseBigInt(row.baseAmountPaise, `${ctx}.baseAmountPaise`, false);
      const cgst = parsePaiseBigInt(row.cgstPaise, `${ctx}.cgstPaise`, false);
      const sgst = parsePaiseBigInt(row.sgstPaise, `${ctx}.sgstPaise`, false);
      const igst = parsePaiseBigInt(row.igstPaise, `${ctx}.igstPaise`, false);
      const tds = parsePaiseBigInt(row.tdsPaise, `${ctx}.tdsPaise`, false);
      const net = parsePaiseBigInt(row.netPayablePaise, `${ctx}.netPayablePaise`, false);
      const workerFee = assertZeroWorkerFee(row.workerFeePaise, ctx);

      if (row.taxSupplyType === 'INTRA_STATE' && igst !== 0n) {
        throw new Gm25AuditExportError(
          'SETTLEMENT_MATH_MISMATCH',
          `${ctx}: INTRA_STATE supply must have igstPaise === 0`
        );
      }
      if (row.taxSupplyType === 'INTER_STATE' && (cgst !== 0n || sgst !== 0n)) {
        throw new Gm25AuditExportError(
          'SETTLEMENT_MATH_MISMATCH',
          `${ctx}: INTER_STATE supply must have cgstPaise === 0 and sgstPaise === 0`
        );
      }
      const expectedNet = base + cgst + sgst + igst - tds;
      if (net !== expectedNet) {
        throw new Gm25AuditExportError(
          'SETTLEMENT_MATH_MISMATCH',
          `${ctx}: netPayablePaise (${net}) !== base+gst-tds (${expectedNet})`
        );
      }

      return {
        baseAmountPaise: base.toString(),
        bookingId: sanitizeOrRejectPii(row.bookingId, `${ctx}.bookingId`, piiMode),
        cgstPaise: cgst.toString(),
        idempotencyKey: sanitizeOrRejectPii(row.idempotencyKey, `${ctx}.idempotencyKey`, piiMode),
        igstPaise: igst.toString(),
        netPayablePaise: net.toString(),
        reconciliationStatus: row.reconciliationStatus,
        settledAtIso: assertIsoTimestamp(row.settledAtIso, `${ctx}.settledAtIso`),
        settlementId: sanitizeOrRejectPii(row.settlementId, `${ctx}.settlementId`, piiMode),
        sgstPaise: sgst.toString(),
        taxSupplyType: row.taxSupplyType,
        tdsPaise: tds.toString(),
        tenantId: rowTenantId,
        utrReference: sanitizeOrRejectPii(row.utrReference, `${ctx}.utrReference`, piiMode),
        workerFeePaise: workerFee,
      };
    }
  );

  // Deterministic sort across all 3 record sets
  normalizedLedger.sort(
    (a, b) =>
      a.bookingId.localeCompare(b.bookingId) ||
      a.seq - b.seq ||
      a.eventId.localeCompare(b.eventId)
  );
  normalizedMuster.sort(
    (a, b) => a.bookingId.localeCompare(b.bookingId) || a.musterId.localeCompare(b.musterId)
  );
  normalizedSettlement.sort(
    (a, b) =>
      a.bookingId.localeCompare(b.bookingId) ||
      a.settlementId.localeCompare(b.settlementId) ||
      a.utrReference.localeCompare(b.utrReference)
  );

  // Build deterministic RFC 4180 CSV
  const csvLines: string[] = [CSV_HEADER.map((h) => formatCsvCellRfc4180(h)).join(',')];

  for (const r of normalizedLedger) {
    csvLines.push(
      [
        'LEDGER',
        r.tenantId,
        r.bookingId,
        r.eventId,
        String(r.seq),
        r.eventType,
        r.actorUserId,
        '',
        '',
        r.amountDeltaPaise,
        '0',
        '0',
        '0',
        '0',
        r.amountDeltaPaise,
        r.workerFeePaise,
        r.prevHash,
        r.payloadHash,
        r.occurredAtIso,
        r.actorRole,
      ]
        .map((c) => formatCsvCellRfc4180(c))
        .join(',')
    );
  }

  for (const r of normalizedMuster) {
    csvLines.push(
      [
        'MUSTER',
        r.tenantId,
        r.bookingId,
        r.musterId,
        `${r.verifiedWorkedCount}/${r.scheduledHeadcount}`,
        r.status,
        r.makerUserId,
        r.checkerUserId,
        '',
        '0',
        '0',
        '0',
        '0',
        '0',
        '0',
        r.workerFeePaise,
        '',
        '',
        r.lockedAtIso,
        r.notes,
      ]
        .map((c) => formatCsvCellRfc4180(c))
        .join(',')
    );
  }

  for (const r of normalizedSettlement) {
    csvLines.push(
      [
        'SETTLEMENT',
        r.tenantId,
        r.bookingId,
        r.settlementId,
        '1',
        r.reconciliationStatus,
        r.utrReference,
        r.idempotencyKey,
        r.taxSupplyType,
        r.baseAmountPaise,
        r.cgstPaise,
        r.sgstPaise,
        r.igstPaise,
        r.tdsPaise,
        r.netPayablePaise,
        r.workerFeePaise,
        '',
        '',
        r.settledAtIso,
        '',
      ]
        .map((c) => formatCsvCellRfc4180(c))
        .join(',')
    );
  }

  const csv = `${csvLines.join('\r\n')}\r\n`;

  // Build deterministic canonical JSON
  const jsonPayload = canonicalizeJsonValue({
    generatedAtIso,
    ledgerRows: normalizedLedger,
    musterRows: normalizedMuster,
    settlementRows: normalizedSettlement,
    tenantId,
  });
  const canonicalJson = `${JSON.stringify(jsonPayload, null, 2)}\n`;

  const csvBuf = Buffer.from(csv, 'utf8');
  const jsonBuf = Buffer.from(canonicalJson, 'utf8');
  const csvSha256 = sha256Hex(csvBuf);
  const jsonSha256 = sha256Hex(jsonBuf);

  const rowCounts = {
    ledger: normalizedLedger.length,
    muster: normalizedMuster.length,
    settlement: normalizedSettlement.length,
    total: normalizedLedger.length + normalizedMuster.length + normalizedSettlement.length,
  };

  const manifestMaterial = canonicalizeJsonValue({
    csvByteLength: csvBuf.byteLength,
    csvSha256,
    generatedAtIso,
    jsonByteLength: jsonBuf.byteLength,
    jsonSha256,
    rowCounts,
    tenantId,
  });
  const manifestDigestSha256 = sha256Hex(Buffer.from(JSON.stringify(manifestMaterial), 'utf8'));

  return Object.freeze({
    canonicalJson,
    csv,
    manifest: Object.freeze({
      csvByteLength: csvBuf.byteLength,
      csvSha256,
      generatedAtIso,
      jsonByteLength: jsonBuf.byteLength,
      jsonSha256,
      manifestDigestSha256,
      rowCounts: Object.freeze(rowCounts),
      tenantId,
    }),
  });
}

/** Verifies tamper-evident integrity of a previously generated audit export bundle. */
export function verifyGm25AuditExportBundle(bundle: Gm25AuditExportBundle): boolean {
  const csvBuf = Buffer.from(bundle.csv, 'utf8');
  const jsonBuf = Buffer.from(bundle.canonicalJson, 'utf8');
  const actualCsvSha = sha256Hex(csvBuf);
  const actualJsonSha = sha256Hex(jsonBuf);

  if (
    actualCsvSha !== bundle.manifest.csvSha256 ||
    actualJsonSha !== bundle.manifest.jsonSha256 ||
    csvBuf.byteLength !== bundle.manifest.csvByteLength ||
    jsonBuf.byteLength !== bundle.manifest.jsonByteLength
  ) {
    return false;
  }

  const manifestMaterial = canonicalizeJsonValue({
    csvByteLength: bundle.manifest.csvByteLength,
    csvSha256: bundle.manifest.csvSha256,
    generatedAtIso: bundle.manifest.generatedAtIso,
    jsonByteLength: bundle.manifest.jsonByteLength,
    jsonSha256: bundle.manifest.jsonSha256,
    rowCounts: bundle.manifest.rowCounts,
    tenantId: bundle.manifest.tenantId,
  });
  const expectedManifestSha = sha256Hex(Buffer.from(JSON.stringify(manifestMaterial), 'utf8'));
  return expectedManifestSha === bundle.manifest.manifestDigestSha256;
}
