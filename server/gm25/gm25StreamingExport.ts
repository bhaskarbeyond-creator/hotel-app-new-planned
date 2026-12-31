/**
 * AtithiOps V4 — GM25 Chunked Streaming CSV / NDJSON Audit Exporter
 *
 * Solves large multi-property hotel group audits (>50,000 rows) with O(chunkSize) memory:
 *   - Async-generator `streamGm25AuditExport` consuming `AsyncIterable | Iterable` streams
 *     without ever buffering the full dataset in memory.
 *   - Incremental streaming SHA-256 digest (`node:crypto` `createHash('sha256').update(chunk)`),
 *     matching monolithic SHA-256 digests byte-for-byte.
 *   - Configurable `chunkSize` (default 500, positive safe integer guard).
 *   - Strict RFC 4180 CSV quoting + formula-injection neutralization (`=`, `+`, `-`, `@`, `\t`, `\r`).
 *   - Strict tenant isolation, masked-PII enforcement (`REJECT` | `SCRUB`), BigInt paise math
 *     (zero JS Number/float money math), and `workerFeePaise === 0n` invariant on every row.
 */

import { createHash } from 'node:crypto';
import {
  Gm25AuditExportError,
  canonicalizeJsonValue,
  formatCsvCellRfc4180,
  type LedgerAuditExportRowInput,
  type MusterAuditExportRowInput,
  type NormalizedLedgerAuditRow,
  type NormalizedMusterAuditRow,
  type NormalizedSettlementAuditRow,
  type PiiEnforcementMode,
  type SettlementAuditExportRowInput,
} from './gm25AuditExportService';

export type Gm25StreamingFormat = 'CSV' | 'NDJSON';

export type Gm25StreamExportRowInput =
  | ({ readonly kind: 'LEDGER' } & LedgerAuditExportRowInput)
  | ({ readonly kind: 'MUSTER' } & MusterAuditExportRowInput)
  | ({ readonly kind: 'SETTLEMENT' } & SettlementAuditExportRowInput);

export interface Gm25StreamingExportOptions {
  readonly tenantId: string;
  readonly generatedAtIso: string;
  readonly format: Gm25StreamingFormat;
  readonly rows: AsyncIterable<Gm25StreamExportRowInput> | Iterable<Gm25StreamExportRowInput>;
  readonly chunkSize?: number;
  readonly piiMode?: PiiEnforcementMode;
}

export interface Gm25StreamChunkFrame {
  readonly type: 'CHUNK';
  readonly chunkIndex: number;
  readonly rowCountInChunk: number;
  readonly byteLength: number;
  readonly payload: string;
}

export interface Gm25StreamManifestFrame {
  readonly type: 'MANIFEST';
  readonly format: Gm25StreamingFormat;
  readonly tenantId: string;
  readonly generatedAtIso: string;
  readonly rowCount: number;
  readonly chunkCount: number;
  readonly byteLength: number;
  readonly sha256Digest: string;
  readonly countsByKind: {
    readonly ledger: number;
    readonly muster: number;
    readonly settlement: number;
  };
}

export type Gm25StreamFrame = Gm25StreamChunkFrame | Gm25StreamManifestFrame;

const DEFAULT_CHUNK_SIZE = 500;

const STRICT_UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-7][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;
const SIGNED_DECIMAL_INT_REGEX = /^-?\d{1,20}$/;
const UNSIGNED_DECIMAL_INT_REGEX = /^\d{1,20}$/;
const ISO_TS_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;

const RAW_AADHAAR_REGEX = /\b\d{4}[-\s]\d{4}[-\s]\d{4}\b|\b\d{12}\b/g;
const RAW_PAN_REGEX = /\b[A-Z]{5}\d{4}[A-Z]\b/g;
const RAW_MOBILE_REGEX = /(?:\+91[-\s]?)?[6-9]\d{9}\b/g;
const RAW_EMAIL_REGEX = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const RAW_DECIMAL_GPS_REGEX =
  /(?:^|[\s,(;:])-?(?:[1-8]?\d\.\d{4,}|90\.0{4,})\s*,\s*-?(?:1[0-7]\d\.\d{4,}|[1-9]?\d\.\d{4,}|180\.0{4,})(?=$|[\s),;:])/g;
const RAW_DMS_GPS_REGEX =
  /\b\d{1,3}°\s*\d{1,2}['′]\s*\d{1,2}(?:\.\d+)?["″]?\s*[NSEW]\b/gi;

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

const CSV_HEADER_LINE = CSV_HEADER.map((h) => formatCsvCellRfc4180(h)).join(',');

function assertValidTenantUuid(value: unknown, code: 'INVALID_TENANT_ID' | 'TENANT_MISMATCH'): string {
  if (typeof value !== 'string' || !STRICT_UUID_REGEX.test(value.trim())) {
    throw new Gm25AuditExportError(code, 'tenantId must be a valid RFC-4122/9562 UUID');
  }
  return value.trim().toLowerCase();
}

function assertRowTenantMatches(expectedTenantId: string, rowTenantId: unknown, context: string): string {
  const normalized = assertValidTenantUuid(rowTenantId, 'TENANT_MISMATCH');
  if (normalized !== expectedTenantId) {
    throw new Gm25AuditExportError('TENANT_MISMATCH', `Cross-tenant row rejected in ${context}`);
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

function parsePaiseBigInt(value: unknown, fieldName: string, allowNegative = false): bigint {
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
  const emailMatches = out.match(RAW_EMAIL_REGEX) ?? [];
  const hasUnmaskedEmail = emailMatches.some((m) => !m.includes('***'));
  const hasDecimalGps = new RegExp(RAW_DECIMAL_GPS_REGEX.source, 'g').test(out);
  const hasDmsGps = new RegExp(RAW_DMS_GPS_REGEX.source, 'gi').test(out);

  if (hasAadhaar || hasPan || hasMobile || hasUnmaskedEmail || hasDecimalGps || hasDmsGps) {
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

function normalizeAndSerializeStreamRow(
  row: Gm25StreamExportRowInput,
  rowIndex: number,
  expectedTenantId: string,
  piiMode: PiiEnforcementMode,
  format: Gm25StreamingFormat
): string {
  const ctx = `streamRow[${rowIndex}]`;
  if (!row || typeof row !== 'object') {
    throw new Gm25AuditExportError('INVALID_INPUT', `${ctx} must be an object`);
  }

  if (row.kind === 'LEDGER') {
    const rowTenantId = assertRowTenantMatches(expectedTenantId, row.tenantId, ctx);
    const seq = assertNonNegativeSafeInt(row.seq, `${ctx}.seq`);
    if (seq < 1) {
      throw new Gm25AuditExportError('INVALID_INPUT', `${ctx}.seq must be >= 1`);
    }
    const delta = parsePaiseBigInt(row.amountDeltaPaise, `${ctx}.amountDeltaPaise`, true);
    const workerFee = assertZeroWorkerFee(row.workerFeePaise, ctx);

    const normalized: NormalizedLedgerAuditRow = {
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

    if (format === 'NDJSON') {
      return `${JSON.stringify(canonicalizeJsonValue({ kind: 'LEDGER', row: normalized }))}\n`;
    }

    return [
      'LEDGER',
      normalized.tenantId,
      normalized.bookingId,
      normalized.eventId,
      String(normalized.seq),
      normalized.eventType,
      normalized.actorUserId,
      '',
      '',
      normalized.amountDeltaPaise,
      '0',
      '0',
      '0',
      '0',
      normalized.amountDeltaPaise,
      normalized.workerFeePaise,
      normalized.prevHash,
      normalized.payloadHash,
      normalized.occurredAtIso,
      normalized.actorRole,
    ]
      .map((c) => formatCsvCellRfc4180(c))
      .join(',')
      .concat('\r\n');
  }

  if (row.kind === 'MUSTER') {
    const rowTenantId = assertRowTenantMatches(expectedTenantId, row.tenantId, ctx);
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
      throw new Gm25AuditExportError('INVALID_INPUT', `Maker != Checker violated in ${ctx}`);
    }
    const workerFee = assertZeroWorkerFee(row.workerFeePaise, ctx);

    const normalized: NormalizedMusterAuditRow = {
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

    if (format === 'NDJSON') {
      return `${JSON.stringify(canonicalizeJsonValue({ kind: 'MUSTER', row: normalized }))}\n`;
    }

    return [
      'MUSTER',
      normalized.tenantId,
      normalized.bookingId,
      normalized.musterId,
      `${normalized.verifiedWorkedCount}/${normalized.scheduledHeadcount}`,
      normalized.status,
      normalized.makerUserId,
      normalized.checkerUserId,
      '',
      '0',
      '0',
      '0',
      '0',
      '0',
      '0',
      normalized.workerFeePaise,
      '',
      '',
      normalized.lockedAtIso,
      normalized.notes,
    ]
      .map((c) => formatCsvCellRfc4180(c))
      .join(',')
      .concat('\r\n');
  }

  if (row.kind === 'SETTLEMENT') {
    const rowTenantId = assertRowTenantMatches(expectedTenantId, row.tenantId, ctx);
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

    const normalized: NormalizedSettlementAuditRow = {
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

    if (format === 'NDJSON') {
      return `${JSON.stringify(canonicalizeJsonValue({ kind: 'SETTLEMENT', row: normalized }))}\n`;
    }

    return [
      'SETTLEMENT',
      normalized.tenantId,
      normalized.bookingId,
      normalized.settlementId,
      '1',
      normalized.reconciliationStatus,
      normalized.utrReference,
      normalized.idempotencyKey,
      normalized.taxSupplyType,
      normalized.baseAmountPaise,
      normalized.cgstPaise,
      normalized.sgstPaise,
      normalized.igstPaise,
      normalized.tdsPaise,
      normalized.netPayablePaise,
      normalized.workerFeePaise,
      '',
      '',
      normalized.settledAtIso,
      '',
    ]
      .map((c) => formatCsvCellRfc4180(c))
      .join(',')
      .concat('\r\n');
  }

  throw new Gm25AuditExportError('INVALID_INPUT', `${ctx} has unknown record kind`);
}

/**
 * Streams validated, sanitized CSV or NDJSON chunks in bounded `chunkSize` batches
 * while computing an incremental SHA-256 digest without buffering the full export.
 */
export function streamGm25AuditExport(
  options: Gm25StreamingExportOptions
): AsyncGenerator<Gm25StreamFrame, void, void> {
  const tenantId = assertValidTenantUuid(options.tenantId, 'INVALID_TENANT_ID');
  const generatedAtIso = assertIsoTimestamp(options.generatedAtIso, 'generatedAtIso');
  const format = options.format;
  if (format !== 'CSV' && format !== 'NDJSON') {
    throw new Gm25AuditExportError('INVALID_INPUT', 'format must be CSV or NDJSON');
  }
  const chunkSize = options.chunkSize ?? DEFAULT_CHUNK_SIZE;
  if (
    typeof chunkSize !== 'number' ||
    !globalThis.Number.isSafeInteger(chunkSize) ||
    chunkSize < 1
  ) {
    throw new Gm25AuditExportError(
      'INVALID_INPUT',
      'chunkSize must be a positive safe integer (>= 1)'
    );
  }
  const piiMode: PiiEnforcementMode = options.piiMode ?? 'REJECT';
  const rowsIterable = options.rows;

  async function* runStream(): AsyncGenerator<Gm25StreamFrame, void, void> {
    const hasher = createHash('sha256');
    let chunkLines: string[] = [];
    let rowsInCurrentChunk = 0;
    let totalRows = 0;
    let chunkCount = 0;
    let totalBytes = 0;
    let csvHeaderWritten = false;

    let ledgerCount = 0;
    let musterCount = 0;
    let settlementCount = 0;

    if (format === 'CSV') {
      chunkLines.push(`${CSV_HEADER_LINE}\r\n`);
      csvHeaderWritten = true;
    }

    const flushChunk = (): Gm25StreamChunkFrame => {
      const payload = chunkLines.join('');
      const buf = Buffer.from(payload, 'utf8');
      hasher.update(buf);
      totalBytes += buf.byteLength;
      const frame: Gm25StreamChunkFrame = Object.freeze({
        type: 'CHUNK',
        chunkIndex: chunkCount,
        rowCountInChunk: rowsInCurrentChunk,
        byteLength: buf.byteLength,
        payload,
      });
      chunkCount += 1;
      chunkLines = [];
      rowsInCurrentChunk = 0;
      return frame;
    };

    for await (const row of rowsIterable) {
      const serializedLine = normalizeAndSerializeStreamRow(
        row,
        totalRows,
        tenantId,
        piiMode,
        format
      );
      if (row.kind === 'LEDGER') ledgerCount += 1;
      else if (row.kind === 'MUSTER') musterCount += 1;
      else if (row.kind === 'SETTLEMENT') settlementCount += 1;

      chunkLines.push(serializedLine);
      rowsInCurrentChunk += 1;
      totalRows += 1;

      if (rowsInCurrentChunk >= chunkSize) {
        yield flushChunk();
      }
    }

    // Flush trailing partial chunk or header-only CSV chunk on 0-row stream
    if (rowsInCurrentChunk > 0 || (format === 'CSV' && csvHeaderWritten && chunkCount === 0)) {
      yield flushChunk();
    }

    const sha256Digest = hasher.digest('hex');

    yield Object.freeze({
      type: 'MANIFEST',
      format,
      tenantId,
      generatedAtIso,
      rowCount: totalRows,
      chunkCount,
      byteLength: totalBytes,
      sha256Digest,
      countsByKind: Object.freeze({
        ledger: ledgerCount,
        muster: musterCount,
        settlement: settlementCount,
      }),
    });
  }

  return runStream();
}
