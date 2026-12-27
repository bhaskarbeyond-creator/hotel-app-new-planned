/**
 * AtithiOps V14.36 — 10-Minute WhatsApp/Excel Agency CSV Roster Importer
 *
 * Uses `papaparse` internally for battle-tested Excel/WhatsApp CSV parsing
 * (quoted commas, multiline quoted fields, escaped quotes, UTF-8 BOM, and
 * CRLF/LF/CR endings). Enforces safe byte size (`2 MB`) and max row (`2,000`)
 * caps (`P2-CSV-02`) and rejects unterminated quoted fields cleanly (`P2-CSV-01`).
 */

import Papa from 'papaparse';

export type CsvCanonicalField = 'name' | 'phone' | 'role' | 'city';

export type CsvColumnMap = Record<CsvCanonicalField, number | null>;
export type CsvColumnHeaderMap = Record<CsvCanonicalField, string | null>;

export interface ImportedWorkerRow {
  rowNumber: number;
  name: string;
  phone: string;
  rawPhone: string;
  role: string;
  city: string;
}

export type CsvRowReasonCode =
  | 'MISSING_NAME'
  | 'INVALID_PHONE'
  | 'DUPLICATE_PHONE'
  | 'MISSING_ROLE';

export interface InvalidWorkerRow {
  rowNumber: number;
  rawValues: string[];
  reasons: string[];
  reasonCodes: CsvRowReasonCode[];
  duplicateOfRow?: number;
}

export interface AgencyCsvImportResult {
  validRows: ImportedWorkerRow[];
  invalidRows: InvalidWorkerRow[];
  duplicateCount: number;
  columnMap: CsvColumnMap;
  headerMap: CsvColumnHeaderMap;
  totalDataRows: number;
  error?: string;
}

/** P2-CSV-02: Safe client-side CSV bounds to prevent browser tab freezes/OOM. */
export const MAX_CSV_BYTES = 2 * 1024 * 1024; // 2 MB
export const MAX_CSV_ROWS = 2000;

const HEADER_ALIASES: Record<CsvCanonicalField, readonly string[]> = {
  name: [
    'name',
    'worker',
    'workername',
    'fullname',
    'staff',
    'staffname',
    'employee',
    'employeename',
    'candidate',
    'person',
    'member',
  ],
  phone: [
    'phone',
    'phonenumber',
    'mobile',
    'mobilenumber',
    'contact',
    'contactnumber',
    'whatsapp',
    'whatsappnumber',
    'tel',
    'telephone',
    'cell',
    'number',
    'ph',
  ],
  role: [
    'role',
    'skill',
    'trade',
    'position',
    'job',
    'category',
    'designation',
    'department',
    'worktype',
  ],
  city: [
    'city',
    'zone',
    'location',
    'area',
    'hub',
    'town',
    'branch',
    'region',
  ],
};

function getUtf8ByteLength(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).byteLength;
  }
  return text.length * 3;
}

function normalizeHeaderToken(header: string): string {
  return header
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/** Converts ASCII, Telugu (U+0C66..U+0C6F), and Devanagari (U+0966..U+096F) digits to ASCII. */
function toAsciiDigits(input: string): string {
  let out = '';
  for (const ch of input) {
    const code = ch.codePointAt(0) ?? 0;
    if (code >= 0x30 && code <= 0x39) {
      out += ch;
    } else if (code >= 0x0c66 && code <= 0x0c6f) {
      out += String(code - 0x0c66);
    } else if (code >= 0x0966 && code <= 0x096f) {
      out += String(code - 0x0966);
    }
  }
  return out;
}

/**
 * Normalizes Indian mobile numbers into E.164 `+91XXXXXXXXXX`.
 * Accepts 10-digit (6-9xxxxxxxxx), 0-prefixed, 91-prefixed, +91-prefixed,
 * or 0091-prefixed strings with spaces/dashes/dots/parentheses.
 */
export function normalizeIndianPhone(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Reject values containing alphabetic characters (e.g. "call-me")
  if (/[a-zA-Z]/.test(trimmed)) return null;
  const digits = toAsciiDigits(trimmed);
  let tenDigit: string | null = null;
  if (digits.length === 10) {
    tenDigit = digits;
  } else if (digits.length === 11 && digits.startsWith('0')) {
    tenDigit = digits.slice(1);
  } else if (digits.length === 12 && digits.startsWith('91')) {
    tenDigit = digits.slice(2);
  } else if (digits.length === 14 && digits.startsWith('0091')) {
    tenDigit = digits.slice(4);
  }
  if (!tenDigit || !/^[6-9]\d{9}$/.test(tenDigit)) {
    return null;
  }
  return `+91${tenDigit}`;
}

interface InternalParseResult {
  rows: string[][];
  error?: string;
}

function parseCsvWithGuards(rawCsv: string): InternalParseResult {
  if (getUtf8ByteLength(rawCsv) > MAX_CSV_BYTES) {
    return {
      rows: [],
      error: `CSV exceeds maximum allowed size (${MAX_CSV_BYTES / (1024 * 1024)} MB). Split the roster into smaller files.`,
    };
  }
  const text = rawCsv.replace(/^\uFEFF/, '');
  if (text.trim().length === 0) return { rows: [] };

  const parsed = Papa.parse<string[]>(text, {
    header: false,
    skipEmptyLines: 'greedy',
    dynamicTyping: false,
    // Stop early if file clearly exceeds header + MAX_CSV_ROWS
    preview: MAX_CSV_ROWS + 2,
  });

  // P2-CSV-01: Explicitly reject malformed CSV with unterminated quoted fields
  const quoteErr = parsed.errors.find(
    (err) => err.code === 'MissingQuotes' || err.type === 'Quotes'
  );
  if (quoteErr) {
    return {
      rows: [],
      error: `Malformed CSV: unterminated or invalid quoted field near row ${(quoteErr.row ?? 0) + 1}.`,
    };
  }

  const rows = parsed.data
    .map((row) => row.map((cell) => (typeof cell === 'string' ? cell : String(cell ?? ''))))
    .filter((r) => r.some((cell) => cell.trim().length > 0));

  const dataRowCount = Math.max(0, rows.length - 1);
  if (dataRowCount > MAX_CSV_ROWS) {
    return {
      rows: [],
      error: `CSV exceeds maximum allowed row count (${MAX_CSV_ROWS} worker rows). Split the file and retry.`,
    };
  }

  return { rows };
}

/**
 * Parses CSV text via `papaparse`, supporting quoted fields, escaped quotes,
 * embedded commas, multiline quoted fields, BOM stripping, and CRLF/LF/CR endings.
 */
export function parseCsvRecords(rawCsv: string): string[][] {
  return parseCsvWithGuards(rawCsv).rows;
}

function autoMapColumns(headers: readonly string[]): {
  columnMap: CsvColumnMap;
  headerMap: CsvColumnHeaderMap;
} {
  const columnMap: CsvColumnMap = { name: null, phone: null, role: null, city: null };
  const headerMap: CsvColumnHeaderMap = { name: null, phone: null, role: null, city: null };
  const normalized = headers.map(normalizeHeaderToken);

  const fields: CsvCanonicalField[] = ['name', 'phone', 'role', 'city'];
  const usedCols = new Set<number>();

  // Pass 1: exact normalized alias match
  for (const field of fields) {
    const aliases = HEADER_ALIASES[field];
    for (let idx = 0; idx < normalized.length; idx += 1) {
      if (usedCols.has(idx)) continue;
      if (aliases.includes(normalized[idx])) {
        columnMap[field] = idx;
        headerMap[field] = headers[idx].trim();
        usedCols.add(idx);
        break;
      }
    }
  }

  // Pass 2: fuzzy substring match for messy WhatsApp/Excel headers (e.g., "Worker Full Name (New)")
  for (const field of fields) {
    if (columnMap[field] !== null) continue;
    const aliases = HEADER_ALIASES[field];
    for (let idx = 0; idx < normalized.length; idx += 1) {
      if (usedCols.has(idx)) continue;
      if (aliases.some((alias) => alias.length >= 4 && normalized[idx].includes(alias))) {
        columnMap[field] = idx;
        headerMap[field] = headers[idx].trim();
        usedCols.add(idx);
        break;
      }
    }
  }

  return { columnMap, headerMap };
}

function cleanText(value: string | undefined): string {
  if (!value) return '';
  return value.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
}

export function importAgencyRosterCsv(rawCsv: string): AgencyCsvImportResult {
  const emptyMap: CsvColumnMap = { name: null, phone: null, role: null, city: null };
  const emptyHeaderMap: CsvColumnHeaderMap = { name: null, phone: null, role: null, city: null };

  if (typeof rawCsv !== 'string' || rawCsv.trim().length === 0) {
    return {
      validRows: [],
      invalidRows: [],
      duplicateCount: 0,
      columnMap: emptyMap,
      headerMap: emptyHeaderMap,
      totalDataRows: 0,
      error: 'CSV input is empty.',
    };
  }

  const parsed = parseCsvWithGuards(rawCsv);
  if (parsed.error) {
    return {
      validRows: [],
      invalidRows: [],
      duplicateCount: 0,
      columnMap: emptyMap,
      headerMap: emptyHeaderMap,
      totalDataRows: 0,
      error: parsed.error,
    };
  }

  const records = parsed.rows;
  if (records.length === 0) {
    return {
      validRows: [],
      invalidRows: [],
      duplicateCount: 0,
      columnMap: emptyMap,
      headerMap: emptyHeaderMap,
      totalDataRows: 0,
      error: 'CSV input is empty.',
    };
  }

  const headers = records[0];
  const dataRows = records.slice(1);
  const { columnMap, headerMap } = autoMapColumns(headers);

  if (columnMap.name === null || columnMap.phone === null) {
    const missing: string[] = [];
    if (columnMap.name === null) missing.push('name');
    if (columnMap.phone === null) missing.push('phone');
    return {
      validRows: [],
      invalidRows: [],
      duplicateCount: 0,
      columnMap,
      headerMap,
      totalDataRows: dataRows.length,
      error: `Missing required column(s): ${missing.join(', ')}.`,
    };
  }

  const validRows: ImportedWorkerRow[] = [];
  const invalidRows: InvalidWorkerRow[] = [];
  const seenPhones = new Map<string, number>();
  let duplicateCount = 0;

  for (let i = 0; i < dataRows.length; i += 1) {
    const rawValues = dataRows[i];
    const rowNumber = i + 2; // 1-indexed including header row
    const rawName = cleanText(rawValues[columnMap.name]);
    const rawPhone = cleanText(rawValues[columnMap.phone]);
    const rawRole = columnMap.role !== null ? cleanText(rawValues[columnMap.role]) : '';
    const rawCity = columnMap.city !== null ? cleanText(rawValues[columnMap.city]) : '';

    const reasons: string[] = [];
    const reasonCodes: CsvRowReasonCode[] = [];
    if (rawName.length < 2) {
      reasons.push('Name is missing or shorter than 2 characters.');
      reasonCodes.push('MISSING_NAME');
    }
    const normalizedPhone = normalizeIndianPhone(rawPhone);
    if (!normalizedPhone) {
      reasons.push(`Invalid Indian phone number: "${rawPhone || '(blank)'}".`);
      reasonCodes.push('INVALID_PHONE');
    }

    let duplicateOfRow: number | undefined;
    if (normalizedPhone) {
      const priorRow = seenPhones.get(normalizedPhone);
      if (priorRow !== undefined) {
        duplicateOfRow = priorRow;
        duplicateCount += 1;
        reasons.push(`Duplicate phone number (already seen on row ${priorRow}).`);
        reasonCodes.push('DUPLICATE_PHONE');
      } else {
        seenPhones.set(normalizedPhone, rowNumber);
      }
    }

    if (reasons.length > 0) {
      invalidRows.push({ rowNumber, rawValues, reasons, reasonCodes, duplicateOfRow });
      continue;
    }

    validRows.push({
      rowNumber,
      name: rawName,
      phone: normalizedPhone!,
      rawPhone,
      role: rawRole ? rawRole.toUpperCase().replace(/\s+/g, '_') : 'UNSPECIFIED',
      city: rawCity,
    });
  }

  return {
    validRows,
    invalidRows,
    duplicateCount,
    columnMap,
    headerMap,
    totalDataRows: dataRows.length,
  };
}
