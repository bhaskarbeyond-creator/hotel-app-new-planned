/**
 * Deterministic RFC-4180 CSV Safe Exporter with Spreadsheet Formula Neutralization,
 * BigInt Paise-Exact INR Formatting, Streaming Bounded-Memory Chunks, and SHA-256 Checksums.
 *
 * Security & Accounting Invariants:
 *   - Strict RFC-4180 quoting with deterministic LF (`\n`) row line endings.
 *   - Formula-injection neutralization: cells leading with `=`, `+`, `-`, `@`, `\t`, `\r`
 *     (including after leading spaces/non-breaking spaces or embedded line breaks) are
 *     neutralized with a leading `'` prefix.
 *   - Pure BigInt quotient/remainder formatting for INR paise (`0` IEEE-754 float math),
 *     rejecting `NaN`, `Infinity`, fractional floats, and unsafe integers > `MAX_SAFE_INTEGER`.
 *   - Bounded-memory streaming generator chunks rows incrementally without buffering full files,
 *     computing an identical deterministic SHA-256 digest and HTTP checksum headers.
 *   - Strictly scoped to the 4 authenticated application roles (`ADMIN`, `BUYER`, `AGENCY`, `WORKER`).
 */
import crypto from 'node:crypto';

export const DEFAULT_CSV_CHUNK_MAX_BYTES = 64 * 1024;
export const DEFAULT_CSV_CHUNK_MAX_ROWS = 250;
export const MAX_CSV_CHUNK_MAX_BYTES = 4 * 1024 * 1024;
export const MAX_CSV_CHUNK_MAX_ROWS = 10_000;
export const MAX_CSV_HEADER_COUNT = 200;
export const MAX_CSV_CELL_CHARS = 256 * 1024;

const FORBIDDEN_KEY_NAMES = new Set(['__proto__', 'constructor', 'prototype']);
const FORMULA_LEAD_REGEX = /^[ \f\v\u00A0]*[=+\-@\t\r]/;
const MULTILINE_FORMULA_REGEX = /(\r\n|\r|\n)([ \f\v\u00A0]*[=+\-@\t\r])/g;
const INTEGER_STRING_REGEX = /^-?\d+$/;
const HEX64_REGEX = /^[0-9a-f]{64}$/;
const CONTROL_CHAR_REGEX = /[\u0000-\u001F\u007F]/g;

export type CsvColumnType =
  | 'text'
  | 'paise_inr'
  | 'paise_decimal'
  | 'integer'
  | 'boolean'
  | 'iso_utc';

export interface CsvColumnDef<TRow = Record<string, unknown>> {
  readonly key: string;
  readonly header?: string;
  readonly type?: CsvColumnType;
  readonly accessor?: (row: TRow, rowIndex: number) => unknown;
  readonly neutralizeFormulas?: boolean;
}

export interface CsvExportOptions {
  readonly filename?: string;
  readonly includeBom?: boolean;
  readonly trailingNewline?: boolean;
  readonly chunkMaxBytes?: number;
  readonly chunkMaxRows?: number;
  readonly maxCellChars?: number;
}

export interface CsvResponseHeaders {
  readonly 'Content-Type': 'text/csv; charset=utf-8';
  readonly 'Content-Disposition': string;
  readonly 'X-Content-Type-Options': 'nosniff';
  readonly 'Cache-Control': 'no-store';
  readonly 'X-Content-SHA256': string;
  readonly 'X-Checksum-SHA256': string;
  readonly 'Content-Digest': string;
  readonly 'Content-Length'?: string;
  readonly 'X-Export-Row-Count'?: string;
}

export interface CsvExportSummary {
  readonly sha256Hex: string;
  readonly sha256Base64: string;
  readonly byteLength: number;
  readonly rowCount: number;
  readonly chunkCount: number;
  readonly maxChunkBytesObserved: number;
  readonly headers: CsvResponseHeaders;
}

export interface CsvMaterializedExportResult {
  readonly csv: string;
  readonly buffer: Buffer;
  readonly sha256Hex: string;
  readonly sha256Base64: string;
  readonly byteLength: number;
  readonly rowCount: number;
  readonly headers: CsvResponseHeaders;
}

export interface CsvStreamSession {
  readonly chunks: AsyncIterable<Buffer>;
  readonly getSummary: () => Promise<CsvExportSummary>;
}

export class CsvExporterError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = 'CsvExporterError';
    this.code = code;
    this.status = status;
  }
}

export interface ExactPaiseFormatOptions {
  readonly symbol?: boolean;
  readonly indianGrouping?: boolean;
}

/**
 * Validates and converts `bigint | number | string` integer paise into exact `bigint`.
 * Fails closed on floats, `NaN`, `Infinity`, and unsafe JS numbers exceeding `MAX_SAFE_INTEGER`.
 */
export function toExactBigIntPaise(value: bigint | number | string): bigint {
  if (typeof value === 'bigint') {
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new CsvExporterError(
        'INVALID_PAISE_AMOUNT',
        `Non-finite paise amount is forbidden: ${String(value)}`
      );
    }
    if (!Number.isInteger(value)) {
      throw new CsvExporterError(
        'INVALID_PAISE_AMOUNT',
        `Fractional float paise amount is forbidden: ${String(value)}`
      );
    }
    if (!Number.isSafeInteger(value)) {
      throw new CsvExporterError(
        'UNSAFE_INTEGER_PAISE',
        'Unsafe JS integer paise exceeds MAX_SAFE_INTEGER; supply bigint or integer string instead.'
      );
    }
    return BigInt(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!INTEGER_STRING_REGEX.test(trimmed)) {
      throw new CsvExporterError(
        'INVALID_PAISE_AMOUNT',
        'String paise amount must be a base-10 integer string.'
      );
    }
    return BigInt(trimmed);
  }
  throw new CsvExporterError(
    'INVALID_PAISE_AMOUNT',
    `Unsupported paise amount type: ${typeof value}`
  );
}

function groupIndianDigits(digits: string): string {
  if (digits.length <= 3) {
    return digits;
  }
  const lastThree = digits.slice(-3);
  const leading = digits.slice(0, -3);
  const groupedLeading = leading.replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${groupedLeading},${lastThree}`;
}

/**
 * Formats exact integer paise into INR (`₹12,34,567.89` or decimal `1234567.89`)
 * using strict `BigInt` quotient/remainder arithmetic (`0` floating-point drift).
 */
export function formatPaiseInrExact(
  paise: bigint | number | string,
  options: ExactPaiseFormatOptions = {}
): string {
  const exact = toExactBigIntPaise(paise);
  const isNegative = exact < 0n;
  const absPaise = isNegative ? -exact : exact;

  const wholeRupees = absPaise / 100n;
  const remPaise = absPaise % 100n;

  const useSymbol = options.symbol ?? true;
  const useGrouping = options.indianGrouping ?? true;

  const rupeeStr = useGrouping
    ? groupIndianDigits(wholeRupees.toString())
    : wholeRupees.toString();
  const paiseStr = remPaise.toString().padStart(2, '0');
  const signPrefix = isNegative ? '-' : '';
  const currencyPrefix = useSymbol ? '₹' : '';

  return `${signPrefix}${currencyPrefix}${rupeeStr}.${paiseStr}`;
}

/**
 * Neutralizes spreadsheet formula injection vectors (`=`, `+`, `-`, `@`, `\t`, `\r`)
 * at cell start (including after leading horizontal whitespace/NBSP) and after embedded
 * line breaks by prepending `'`.
 */
export function neutralizeCsvFormulaText(text: string): {
  readonly value: string;
  readonly neutralized: boolean;
} {
  let out = text;
  let neutralized = false;

  if (FORMULA_LEAD_REGEX.test(out)) {
    out = `'${out}`;
    neutralized = true;
  }

  out = out.replace(
    MULTILINE_FORMULA_REGEX,
    (_match, lineBreak: string, triggerSlice: string) => {
      neutralized = true;
      return `${lineBreak}'${triggerSlice}`;
    }
  );

  return { value: out, neutralized };
}

/**
 * Formats and escapes a single CSV cell per RFC-4180 while neutralizing formula injection.
 * Preserves full UTF-8 characters (including Telugu, Hindi, Tamil, Kannada, Marathi, etc.).
 */
export function escapeRfc4180CsvCell(
  value: unknown,
  options: { readonly neutralizeFormulas?: boolean; readonly maxCellChars?: number } = {}
): string {
  if (value === null || value === undefined) {
    return '';
  }

  const maxCellChars = options.maxCellChars ?? MAX_CSV_CELL_CHARS;
  const rawText = typeof value === 'string' ? value : String(value);
  if (rawText.length > maxCellChars) {
    throw new CsvExporterError(
      'CSV_CELL_TOO_LARGE',
      `CSV cell length (${rawText.length}) exceeds maxCellChars (${maxCellChars}).`
    );
  }

  const shouldNeutralize = options.neutralizeFormulas ?? true;
  let cellText = rawText;
  let neutralized = false;

  if (shouldNeutralize) {
    const res = neutralizeCsvFormulaText(cellText);
    cellText = res.value;
    neutralized = res.neutralized;
  }

  const needsQuoting =
    neutralized ||
    cellText.includes(',') ||
    cellText.includes('"') ||
    cellText.includes('\n') ||
    cellText.includes('\r') ||
    cellText.includes('\t');

  if (!needsQuoting) {
    return cellText;
  }

  return `"${cellText.replace(/"/g, '""')}"`;
}

/**
 * Sanitizes an export filename for `Content-Disposition` (prevents CRLF/path traversal/quote smuggling).
 */
export function sanitizeCsvExportFilename(filename?: string): string {
  if (typeof filename !== 'string') {
    return 'export.csv';
  }
  const baseName = filename.split(/[\\/]/).pop() ?? '';
  const cleaned = baseName
    .replace(CONTROL_CHAR_REGEX, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^[._]+|[._]+$/g, '');

  if (cleaned.length === 0) {
    return 'export.csv';
  }
  const withExt = cleaned.toLowerCase().endsWith('.csv') ? cleaned : `${cleaned}.csv`;
  return withExt.slice(0, 128);
}

/**
 * Builds deterministic HTTP download headers including RFC 9530 `Content-Digest`
 * and `X-Content-SHA256` / `X-Checksum-SHA256` headers.
 */
export function buildCsvResponseHeaders(
  sha256Hex: string,
  options: {
    readonly filename?: string;
    readonly byteLength?: number;
    readonly rowCount?: number;
  } = {}
): CsvResponseHeaders {
  const normalizedHex = typeof sha256Hex === 'string' ? sha256Hex.trim().toLowerCase() : '';
  if (!HEX64_REGEX.test(normalizedHex)) {
    throw new CsvExporterError(
      'INVALID_CHECKSUM_HEX',
      'sha256Hex must be a 64-character hexadecimal SHA-256 digest.'
    );
  }

  const safeFilename = sanitizeCsvExportFilename(options.filename);
  const sha256Base64 = Buffer.from(normalizedHex, 'hex').toString('base64');

  const headers: CsvResponseHeaders = {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${safeFilename}"`,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
    'X-Content-SHA256': normalizedHex,
    'X-Checksum-SHA256': normalizedHex,
    'Content-Digest': `sha-256=:${sha256Base64}:`,
    ...(options.byteLength !== undefined ? { 'Content-Length': String(options.byteLength) } : {}),
    ...(options.rowCount !== undefined ? { 'X-Export-Row-Count': String(options.rowCount) } : {}),
  };

  return headers;
}

interface NormalizedColumn<TRow> {
  readonly key: string;
  readonly header: string;
  readonly type: CsvColumnType;
  readonly accessor?: (row: TRow, rowIndex: number) => unknown;
  readonly neutralizeFormulas: boolean;
}

function normalizeColumns<TRow>(columns: readonly CsvColumnDef<TRow>[]): readonly NormalizedColumn<TRow>[] {
  if (!Array.isArray(columns) || columns.length === 0) {
    throw new CsvExporterError('INVALID_CSV_COLUMNS', 'At least one CSV column definition is required.');
  }
  if (columns.length > MAX_CSV_HEADER_COUNT) {
    throw new CsvExporterError(
      'INVALID_CSV_COLUMNS',
      `Column count exceeds maximum allowed (${MAX_CSV_HEADER_COUNT}).`
    );
  }

  return columns.map((col, idx) => {
    if (!col || typeof col.key !== 'string' || col.key.trim().length === 0) {
      throw new CsvExporterError('INVALID_CSV_COLUMNS', `Column at index ${idx} requires a non-empty key.`);
    }
    if (FORBIDDEN_KEY_NAMES.has(col.key)) {
      throw new CsvExporterError(
        'FORBIDDEN_COLUMN_KEY',
        `Column key '${col.key}' is not permitted.`
      );
    }
    const header = col.header ?? col.key;
    if (typeof header !== 'string' || header.length === 0) {
      throw new CsvExporterError('INVALID_CSV_COLUMNS', `Column '${col.key}' has an empty header.`);
    }
    return {
      key: col.key,
      header,
      type: col.type ?? 'text',
      accessor: col.accessor,
      neutralizeFormulas: col.neutralizeFormulas ?? true,
    };
  });
}

function normalizeOptions(options: CsvExportOptions = {}): {
  readonly filename: string;
  readonly includeBom: boolean;
  readonly trailingNewline: boolean;
  readonly chunkMaxBytes: number;
  readonly chunkMaxRows: number;
  readonly maxCellChars: number;
} {
  const chunkMaxBytes = options.chunkMaxBytes ?? DEFAULT_CSV_CHUNK_MAX_BYTES;
  const chunkMaxRows = options.chunkMaxRows ?? DEFAULT_CSV_CHUNK_MAX_ROWS;
  const maxCellChars = options.maxCellChars ?? MAX_CSV_CELL_CHARS;

  if (
    !Number.isSafeInteger(chunkMaxBytes) ||
    chunkMaxBytes < 64 ||
    chunkMaxBytes > MAX_CSV_CHUNK_MAX_BYTES
  ) {
    throw new CsvExporterError(
      'INVALID_EXPORT_OPTIONS',
      `chunkMaxBytes must be between 64 and ${MAX_CSV_CHUNK_MAX_BYTES}.`
    );
  }
  if (
    !Number.isSafeInteger(chunkMaxRows) ||
    chunkMaxRows < 1 ||
    chunkMaxRows > MAX_CSV_CHUNK_MAX_ROWS
  ) {
    throw new CsvExporterError(
      'INVALID_EXPORT_OPTIONS',
      `chunkMaxRows must be between 1 and ${MAX_CSV_CHUNK_MAX_ROWS}.`
    );
  }
  if (!Number.isSafeInteger(maxCellChars) || maxCellChars < 16 || maxCellChars > 10 * 1024 * 1024) {
    throw new CsvExporterError(
      'INVALID_EXPORT_OPTIONS',
      'maxCellChars must be a safe integer between 16 and 10485760.'
    );
  }

  return {
    filename: sanitizeCsvExportFilename(options.filename),
    includeBom: options.includeBom ?? false,
    trailingNewline: options.trailingNewline ?? true,
    chunkMaxBytes,
    chunkMaxRows,
    maxCellChars,
  };
}

function formatTypedCellValue(raw: unknown, type: CsvColumnType): unknown {
  if (raw === null || raw === undefined) {
    return '';
  }

  switch (type) {
    case 'paise_inr': {
      return formatPaiseInrExact(raw as bigint | number | string, {
        symbol: true,
        indianGrouping: true,
      });
    }
    case 'paise_decimal': {
      return formatPaiseInrExact(raw as bigint | number | string, {
        symbol: false,
        indianGrouping: false,
      });
    }
    case 'integer': {
      return toExactBigIntPaise(raw as bigint | number | string).toString();
    }
    case 'boolean': {
      if (typeof raw === 'boolean') return raw ? 'true' : 'false';
      throw new CsvExporterError('INVALID_BOOLEAN_CELL', 'Expected boolean value for boolean column.');
    }
    case 'iso_utc': {
      const d = raw instanceof Date ? raw : new Date(String(raw));
      if (Number.isNaN(d.getTime())) {
        throw new CsvExporterError('INVALID_ISO_DATE_CELL', 'Invalid date/timestamp value in iso_utc column.');
      }
      return d.toISOString();
    }
    case 'text':
    default:
      return raw;
  }
}

function readRowCellValue<TRow>(row: TRow, col: NormalizedColumn<TRow>, rowIndex: number): unknown {
  if (col.accessor) {
    return col.accessor(row, rowIndex);
  }
  if (row === null || typeof row !== 'object') {
    throw new CsvExporterError('INVALID_CSV_ROW', `Row ${rowIndex} must be an object.`);
  }
  const record = row as Record<string, unknown>;
  return Object.hasOwn(record, col.key) ? record[col.key] : undefined;
}

function serializeCsvRecord<TRow>(
  columns: readonly NormalizedColumn<TRow>[],
  row: TRow,
  rowIndex: number,
  maxCellChars: number
): string {
  const cells = new Array<string>(columns.length);
  for (let i = 0; i < columns.length; i += 1) {
    const col = columns[i];
    const raw = readRowCellValue(row, col, rowIndex);
    const typed = formatTypedCellValue(raw, col.type);
    cells[i] = escapeRfc4180CsvCell(typed, {
      neutralizeFormulas: col.neutralizeFormulas,
      maxCellChars,
    });
  }
  return cells.join(',');
}

function serializeCsvHeaderLine<TRow>(
  columns: readonly NormalizedColumn<TRow>[],
  maxCellChars: number
): string {
  const cells = new Array<string>(columns.length);
  for (let i = 0; i < columns.length; i += 1) {
    const col = columns[i];
    cells[i] = escapeRfc4180CsvCell(col.header, {
      neutralizeFormulas: col.neutralizeFormulas,
      maxCellChars,
    });
  }
  return cells.join(',');
}

/**
 * Streaming RFC-4180 CSV chunk generator with strictly bounded chunk memory (`chunkMaxBytes` / `chunkMaxRows`),
 * deterministic LF (`\n`) row endings, and incremental SHA-256 digest computation.
 */
export async function* generateCsvExportChunks<TRow = Record<string, unknown>>(
  columnsInput: readonly CsvColumnDef<TRow>[],
  rows: Iterable<TRow> | AsyncIterable<TRow>,
  optionsInput: CsvExportOptions = {}
): AsyncGenerator<Buffer, CsvExportSummary, void> {
  const columns = normalizeColumns(columnsInput);
  const options = normalizeOptions(optionsInput);

  const hasher = crypto.createHash('sha256');
  let byteLength = 0;
  let rowCount = 0;
  let chunkCount = 0;
  let maxChunkBytesObserved = 0;

  let bufferedParts: Buffer[] = [];
  let bufferedBytes = 0;
  let bufferedRows = 0;

  const pushPart = (part: Buffer) => {
    bufferedParts.push(part);
    bufferedBytes += part.byteLength;
  };

  const flushChunk = (): Buffer | null => {
    if (bufferedBytes === 0) {
      return null;
    }
    const chunk = bufferedParts.length === 1 ? bufferedParts[0] : Buffer.concat(bufferedParts, bufferedBytes);
    bufferedParts = [];
    bufferedBytes = 0;
    bufferedRows = 0;
    hasher.update(chunk);
    byteLength += chunk.byteLength;
    chunkCount += 1;
    if (chunk.byteLength > maxChunkBytesObserved) {
      maxChunkBytesObserved = chunk.byteLength;
    }
    return chunk;
  };

  const bomPrefix = options.includeBom ? '\uFEFF' : '';
  const headerLine = serializeCsvHeaderLine(columns, options.maxCellChars);
  const firstSegment = options.trailingNewline
    ? `${bomPrefix}${headerLine}\n`
    : `${bomPrefix}${headerLine}`;
  pushPart(Buffer.from(firstSegment, 'utf8'));
  bufferedRows += 1;

  if (bufferedBytes >= options.chunkMaxBytes || bufferedRows >= options.chunkMaxRows) {
    const flushed = flushChunk();
    if (flushed) yield flushed;
  }

  for await (const row of rows) {
    const line = serializeCsvRecord(columns, row, rowCount, options.maxCellChars);
    const segment = options.trailingNewline ? `${line}\n` : `\n${line}`;
    const segBuf = Buffer.from(segment, 'utf8');

    // Flush existing buffer first when adding this row would overflow chunkMaxBytes.
    if (
      bufferedBytes > 0 &&
      (bufferedBytes + segBuf.byteLength > options.chunkMaxBytes ||
        bufferedRows >= options.chunkMaxRows)
    ) {
      const flushed = flushChunk();
      if (flushed) yield flushed;
    }

    pushPart(segBuf);
    bufferedRows += 1;
    rowCount += 1;

    if (bufferedBytes >= options.chunkMaxBytes || bufferedRows >= options.chunkMaxRows) {
      const flushed = flushChunk();
      if (flushed) yield flushed;
    }
  }

  const tail = flushChunk();
  if (tail) {
    yield tail;
  }

  const sha256Hex = hasher.digest('hex');
  const sha256Base64 = Buffer.from(sha256Hex, 'hex').toString('base64');
  const headers = buildCsvResponseHeaders(sha256Hex, {
    filename: options.filename,
    byteLength,
    rowCount,
  });

  return {
    sha256Hex,
    sha256Base64,
    byteLength,
    rowCount,
    chunkCount,
    maxChunkBytesObserved,
    headers,
  };
}

/**
 * Convenience streaming session yielding bounded UTF-8 `Buffer` chunks and resolving
 * the exact finalized SHA-256 summary and response headers upon stream completion.
 */
export function streamCsvExport<TRow = Record<string, unknown>>(
  columnsInput: readonly CsvColumnDef<TRow>[],
  rows: Iterable<TRow> | AsyncIterable<TRow>,
  optionsInput: CsvExportOptions = {}
): CsvStreamSession {
  // Validate eagerly before iteration starts so bad schemas/options fail synchronously.
  const columns = normalizeColumns(columnsInput);
  const options = normalizeOptions(optionsInput);

  let resolveSummary!: (summary: CsvExportSummary) => void;
  let rejectSummary!: (err: unknown) => void;
  const summaryPromise = new Promise<CsvExportSummary>((resolve, reject) => {
    resolveSummary = resolve;
    rejectSummary = reject;
  });

  async function* wrapChunks(): AsyncGenerator<Buffer, void, void> {
    const gen = generateCsvExportChunks(columns, rows, options);
    try {
      // Explicit bounded loop: pull chunks until the generator completes,
      // then resolve the summary from its return value.
      let next = await gen.next();
      while (!next.done) {
        yield next.value;
        next = await gen.next();
      }
      resolveSummary(next.value);
    } catch (err) {
      rejectSummary(err);
      throw err;
    }
  }

  return {
    chunks: wrapChunks(),
    getSummary: () => summaryPromise,
  };
}

/**
 * Deterministic bounded synchronous CSV exporter producing UTF-8 RFC-4180 CSV text,
 * UTF-8 `Buffer`, exact SHA-256 digest, and `X-Content-SHA256` / `Content-Digest` headers.
 */
export function exportCsvSafe<TRow = Record<string, unknown>>(
  columnsInput: readonly CsvColumnDef<TRow>[],
  rows: Iterable<TRow>,
  optionsInput: CsvExportOptions = {}
): CsvMaterializedExportResult {
  const columns = normalizeColumns(columnsInput);
  const options = normalizeOptions(optionsInput);

  const lines: string[] = [];
  const headerLine = serializeCsvHeaderLine(columns, options.maxCellChars);
  lines.push(`${options.includeBom ? '\uFEFF' : ''}${headerLine}`);

  let rowCount = 0;
  for (const row of rows) {
    lines.push(serializeCsvRecord(columns, row, rowCount, options.maxCellChars));
    rowCount += 1;
  }

  const csv = options.trailingNewline ? `${lines.join('\n')}\n` : lines.join('\n');
  const buffer = Buffer.from(csv, 'utf8');
  const sha256Hex = crypto.createHash('sha256').update(buffer).digest('hex');
  const sha256Base64 = Buffer.from(sha256Hex, 'hex').toString('base64');
  const headers = buildCsvResponseHeaders(sha256Hex, {
    filename: options.filename,
    byteLength: buffer.byteLength,
    rowCount,
  });

  return {
    csv,
    buffer,
    sha256Hex,
    sha256Base64,
    byteLength: buffer.byteLength,
    rowCount,
    headers,
  };
}
