import crypto from 'node:crypto';

/**
 * AtithiOps V4 Bulk Banquet Shift Upload CSV Validator & Sanitizer
 *
 * Invariants:
 *   - Pure Node built-ins only (`node:crypto`). Zero external dependencies.
 *   - Strictly 4 actor roles (`ADMIN | BUYER | AGENCY | WORKER`).
 *   - INR BigInt paise ONLY — zero float math on money; hourly rate must be > 0n.
 *   - Uses Map / Set / Object.hasOwn ONLY — NEVER `key in obj`.
 *   - Strict RFC-4180 CSV parser, <= 500 data row cap, header schema allowlist,
 *     formula-injection neutralization (=, +, -, @, \t, \r), strict ISO-8601 IST/UTC checks.
 *   - Hash-input IDs forbid `|` and ASCII control characters.
 *   - Zero raw PII (phone, email, Aadhaar, raw cell values) ever echoed in errors.
 *   - Zero swallowed catches.
 */

export type SystemActorRole = 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER';

export type ShiftRoleCategory =
  | 'FOH_BANQUET'
  | 'KITCHEN_PREP'
  | 'HOUSEKEEPING'
  | 'STEWARDING';

export type CsvRowErrorCode =
  | 'COLUMN_COUNT_MISMATCH'
  | 'INVALID_SHIFT_SLOT_CODE'
  | 'INVALID_VENUE_REF'
  | 'INVALID_ROLE_CATEGORY'
  | 'INVALID_TIMESTAMP'
  | 'INVALID_SHIFT_DURATION'
  | 'INVALID_HEADCOUNT'
  | 'INVALID_RATE_PAISE'
  | 'RATE_BELOW_FLOOR'
  | 'INVALID_BOOLEAN_CELL'
  | 'DUPLICATE_SHIFT_SLOT'
  | 'PII_IN_SHIFT_TEXT';

export type CsvBatchFatalErrorCode =
  | 'UNAUTHORIZED_ACTOR_ROLE'
  | 'INVALID_BATCH_ID'
  | 'INVALID_CSV_SYNTAX'
  | 'EMPTY_CSV_BATCH'
  | 'MAX_ROWS_EXCEEDED'
  | 'INVALID_HEADER_SCHEMA'
  | 'INVALID_BOOLEAN_FLAG';

export class BulkShiftCsvError extends Error {
  readonly code: CsvBatchFatalErrorCode;

  constructor(code: CsvBatchFatalErrorCode, message: string) {
    super(message);
    this.name = 'BulkShiftCsvError';
    this.code = code;
  }
}

export const SYSTEM_ACTOR_ROLES: readonly SystemActorRole[] = Object.freeze([
  'ADMIN',
  'BUYER',
  'AGENCY',
  'WORKER',
]);

export const MAX_BULK_SHIFT_ROWS = 500;
export const MIN_HEADCOUNT = 1;
export const MAX_HEADCOUNT = 500;
export const MIN_SHIFT_DURATION_MIN = 60;
export const MAX_SHIFT_DURATION_MIN = 720;

const ALLOWED_ROLE_SET: ReadonlySet<string> = new Set(SYSTEM_ACTOR_ROLES);
const ALLOWED_SHIFT_ROLES: ReadonlySet<string> = new Set([
  'FOH_BANQUET',
  'KITCHEN_PREP',
  'HOUSEKEEPING',
  'STEWARDING',
]);

export const REQUIRED_CSV_HEADERS: readonly string[] = Object.freeze([
  'shiftSlotCode',
  'venueRef',
  'roleCategory',
  'startIso',
  'endIso',
  'headcount',
  'hourlyRatePaise',
]);

export const OPTIONAL_CSV_HEADERS: readonly string[] = Object.freeze([
  'safeTransportAttested',
  'notes',
]);

const ALLOWED_HEADER_SET: ReadonlySet<string> = new Set([
  ...REQUIRED_CSV_HEADERS,
  ...OPTIONAL_CSV_HEADERS,
]);

const ISO_IST_OR_UTC_REGEX =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(Z|\+05:30)$/;
const FORBIDDEN_ID_CHARS_REGEX = /[|\u0000-\u001F\u007F]/;
const FORMULA_PREFIX_REGEX = /^[=+\-@\t\r]/;
const CONTROL_CHAR_EXCEPT_NL_REGEX = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

// Guard against accidental PII pasted into CSV text cells.
const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const INDIAN_MOBILE_PATTERN = /(?:\+91[\s-]?)?[6-9]\d{9}\b/;

export interface BulkShiftCsvValidationOptions {
  readonly batchId: string;
  readonly requestedByRole?: SystemActorRole;
  readonly minHourlyRatePaise?: bigint;
  readonly requireTransportForNight?: boolean;
}

export interface CsvRowValidationError {
  readonly rowNumber: number; // 1-indexed data row
  readonly column: string;
  readonly code: CsvRowErrorCode;
  readonly message: string;
}

export interface ValidatedShiftCsvRow {
  readonly rowNumber: number;
  readonly shiftSlotCode: string;
  readonly venueRef: string;
  readonly roleCategory: ShiftRoleCategory;
  readonly startUtcIso: string;
  readonly endUtcIso: string;
  readonly durationMinutes: number;
  readonly headcount: number;
  readonly hourlyRatePaise: bigint;
  readonly safeTransportAttested: boolean;
  readonly notes: string;
}

export interface BulkShiftCsvValidationResult {
  readonly batchId: string;
  readonly valid: boolean;
  readonly totalDataRows: number;
  readonly validRowCount: number;
  readonly errorCount: number;
  readonly formulaNeutralizedCount: number;
  readonly validRows: readonly ValidatedShiftCsvRow[];
  readonly rowErrors: readonly CsvRowValidationError[];
  readonly batchDigestSha256: string;
}

function assertCleanId(
  raw: unknown,
  label: string
): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > 64 ||
    FORBIDDEN_ID_CHARS_REGEX.test(trimmed)
  ) {
    return null;
  }
  return trimmed;
}

function parseStrictIsoIstOrUtc(
  raw: string
): { ms: number; iso: string } | null {
  const trimmed = raw.trim();
  const match = ISO_IST_OR_UTC_REGEX.exec(trimmed);
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);

  if (hour > 23 || minute > 59 || second > 59) {
    return null;
  }
  const cal = new Date(Date.UTC(year, month - 1, day));
  if (
    cal.getUTCFullYear() !== year ||
    cal.getUTCMonth() !== month - 1 ||
    cal.getUTCDate() !== day
  ) {
    return null;
  }
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms)) {
    return null;
  }
  return { ms, iso: new Date(ms).toISOString() };
}

function neutralizeFormulaCell(raw: string): {
  value: string;
  neutralized: boolean;
} {
  // Clean first, then test: spreadsheets ignore leading spaces and control characters when
  // deciding whether a cell is a formula, so the prefix test must see the same text they will.
  const cleaned = raw.replace(CONTROL_CHAR_EXCEPT_NL_REGEX, ' ').trim();
  if (FORMULA_PREFIX_REGEX.test(cleaned)) {
    return { value: `'${cleaned}`, neutralized: true };
  }
  return { value: cleaned, neutralized: false };
}

function containsPii(raw: string): boolean {
  return EMAIL_PATTERN.test(raw) || INDIAN_MOBILE_PATTERN.test(raw);
}

/**
 * Strict RFC-4180 CSV parser supporting quoted fields, escaped `""`, and CRLF/LF.
 */
function parseRfc4180Csv(csvText: string): string[][] {
  if (typeof csvText !== 'string') {
    throw new BulkShiftCsvError(
      'INVALID_CSV_SYNTAX',
      'CSV payload must be a UTF-8 string.'
    );
  }
  const text = csvText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let fieldStarted = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < text.length && text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      if (fieldStarted && field.length > 0) {
        throw new BulkShiftCsvError(
          'INVALID_CSV_SYNTAX',
          'Unexpected quotation mark inside unquoted CSV field.'
        );
      }
      inQuotes = true;
      fieldStarted = true;
      continue;
    }

    if (ch === ',') {
      row.push(field);
      field = '';
      fieldStarted = false;
      continue;
    }

    if (ch === '\r') {
      if (i + 1 < text.length && text[i + 1] === '\n') {
        i += 1;
      }
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      fieldStarted = false;
      continue;
    }

    if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      fieldStarted = false;
      continue;
    }

    field += ch;
    fieldStarted = true;
  }

  if (inQuotes) {
    throw new BulkShiftCsvError(
      'INVALID_CSV_SYNTAX',
      'Unterminated quoted string in CSV input.'
    );
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  // Strip trailing empty line if CSV ends cleanly with newline
  while (
    rows.length > 0 &&
    rows[rows.length - 1].length === 1 &&
    rows[rows.length - 1][0] === ''
  ) {
    rows.pop();
  }

  return rows;
}

export function validateBulkShiftCsv(
  csvText: string,
  options: BulkShiftCsvValidationOptions
): BulkShiftCsvValidationResult {
  if (
    options.requestedByRole !== undefined &&
    !ALLOWED_ROLE_SET.has(options.requestedByRole)
  ) {
    throw new BulkShiftCsvError(
      'UNAUTHORIZED_ACTOR_ROLE',
      'Actor role is outside allowed roles (ADMIN | BUYER | AGENCY | WORKER).'
    );
  }
  if (
    options.requireTransportForNight !== undefined &&
    typeof options.requireTransportForNight !== 'boolean'
  ) {
    throw new BulkShiftCsvError(
      'INVALID_BOOLEAN_FLAG',
      'requireTransportForNight must strictly be a boolean.'
    );
  }
  const cleanBatchId = assertCleanId(options.batchId, 'batchId');
  if (!cleanBatchId) {
    throw new BulkShiftCsvError(
      'INVALID_BATCH_ID',
      'batchId must be a non-empty identifier without "|" or control characters.'
    );
  }

  const minFloorPaise = options.minHourlyRatePaise ?? 1n;
  const parsedRows = parseRfc4180Csv(csvText);
  if (parsedRows.length === 0) {
    throw new BulkShiftCsvError('EMPTY_CSV_BATCH', 'CSV input has no header row.');
  }

  const headerRow = parsedRows[0].map((h) => h.trim());
  const headerIndexMap = new Map<string, number>();

  for (let colIdx = 0; colIdx < headerRow.length; colIdx += 1) {
    const colName = headerRow[colIdx];
    if (!ALLOWED_HEADER_SET.has(colName)) {
      throw new BulkShiftCsvError(
        'INVALID_HEADER_SCHEMA',
        `Unsupported or unauthorized CSV column at position ${colIdx + 1}.`
      );
    }
    if (headerIndexMap.has(colName)) {
      throw new BulkShiftCsvError(
        'INVALID_HEADER_SCHEMA',
        `Duplicate CSV column "${colName}" is not permitted.`
      );
    }
    headerIndexMap.set(colName, colIdx);
  }

  for (const reqHeader of REQUIRED_CSV_HEADERS) {
    if (!headerIndexMap.has(reqHeader)) {
      throw new BulkShiftCsvError(
        'INVALID_HEADER_SCHEMA',
        `Missing required CSV header "${reqHeader}".`
      );
    }
  }

  const dataRows = parsedRows.slice(1);
  if (dataRows.length === 0) {
    throw new BulkShiftCsvError(
      'EMPTY_CSV_BATCH',
      'CSV contains header only and zero shift rows.'
    );
  }
  if (dataRows.length > MAX_BULK_SHIFT_ROWS) {
    throw new BulkShiftCsvError(
      'MAX_ROWS_EXCEEDED',
      `CSV batch exceeds maximum ${MAX_BULK_SHIFT_ROWS} shift rows per upload.`
    );
  }

  const seenSlotCodes = new Set<string>();
  const seenShiftSlots = new Set<string>();
  const validRows: ValidatedShiftCsvRow[] = [];
  const rowErrors: CsvRowValidationError[] = [];
  let formulaNeutralizedCount = 0;

  const getCell = (cells: readonly string[], col: string): string => {
    const idx = headerIndexMap.get(col);
    return idx === undefined ? '' : cells[idx] ?? '';
  };

  for (let i = 0; i < dataRows.length; i += 1) {
    const rowNumber = i + 1;
    const cells = dataRows[i];

    if (cells.length !== headerRow.length) {
      rowErrors.push(
        Object.freeze({
          rowNumber,
          column: '*',
          code: 'COLUMN_COUNT_MISMATCH',
          message: `Expected ${headerRow.length} columns on row ${rowNumber}.`,
        })
      );
      continue;
    }

    let rowHasError = false;
    const pushErr = (
      column: string,
      code: CsvRowErrorCode,
      message: string
    ): void => {
      rowHasError = true;
      rowErrors.push(Object.freeze({ rowNumber, column, code, message }));
    };

    const rawCode = getCell(cells, 'shiftSlotCode');
    if (containsPii(rawCode)) {
      pushErr(
        'shiftSlotCode',
        'PII_IN_SHIFT_TEXT',
        'PII patterns (phone/email) are prohibited in shiftSlotCode.'
      );
    }
    const cleanSlotCode = assertCleanId(rawCode, 'shiftSlotCode');
    if (!cleanSlotCode) {
      pushErr(
        'shiftSlotCode',
        'INVALID_SHIFT_SLOT_CODE',
        'shiftSlotCode must be 1..64 clean chars without "|" or control characters.'
      );
    }

    const rawVenue = getCell(cells, 'venueRef');
    if (containsPii(rawVenue)) {
      pushErr(
        'venueRef',
        'PII_IN_SHIFT_TEXT',
        'PII patterns (phone/email) are prohibited in venueRef.'
      );
    }
    const venueNeut = neutralizeFormulaCell(rawVenue);
    if (venueNeut.neutralized) {
      formulaNeutralizedCount += 1;
    }
    const cleanVenueRef = assertCleanId(venueNeut.value, 'venueRef');
    if (!cleanVenueRef) {
      pushErr(
        'venueRef',
        'INVALID_VENUE_REF',
        'venueRef must be 1..64 clean chars without "|" or control characters.'
      );
    }

    const rawRole = getCell(cells, 'roleCategory').trim();
    if (!ALLOWED_SHIFT_ROLES.has(rawRole)) {
      pushErr(
        'roleCategory',
        'INVALID_ROLE_CATEGORY',
        'roleCategory must be FOH_BANQUET, KITCHEN_PREP, HOUSEKEEPING, or STEWARDING.'
      );
    }

    const parsedStart = parseStrictIsoIstOrUtc(getCell(cells, 'startIso'));
    if (!parsedStart) {
      pushErr(
        'startIso',
        'INVALID_TIMESTAMP',
        'startIso must be a valid Gregorian ISO-8601 UTC or +05:30 timestamp.'
      );
    }

    const parsedEnd = parseStrictIsoIstOrUtc(getCell(cells, 'endIso'));
    if (!parsedEnd) {
      pushErr(
        'endIso',
        'INVALID_TIMESTAMP',
        'endIso must be a valid Gregorian ISO-8601 UTC or +05:30 timestamp.'
      );
    }

    let durationMinutes = 0;
    if (parsedStart && parsedEnd) {
      const diffMs = parsedEnd.ms - parsedStart.ms;
      durationMinutes = Math.floor(diffMs / 60_000);
      if (
        diffMs <= 0 ||
        durationMinutes < MIN_SHIFT_DURATION_MIN ||
        durationMinutes > MAX_SHIFT_DURATION_MIN
      ) {
        pushErr(
          'endIso',
          'INVALID_SHIFT_DURATION',
          `Shift duration must be strictly between ${MIN_SHIFT_DURATION_MIN} and ${MAX_SHIFT_DURATION_MIN} minutes.`
        );
      }
    }

    const rawHeadcount = getCell(cells, 'headcount').trim();
    let headcount = 0;
    if (!/^\d+$/.test(rawHeadcount)) {
      pushErr(
        'headcount',
        'INVALID_HEADCOUNT',
        `headcount must be an integer between ${MIN_HEADCOUNT} and ${MAX_HEADCOUNT}.`
      );
    } else {
      headcount = Number(rawHeadcount);
      if (
        !Number.isSafeInteger(headcount) ||
        headcount < MIN_HEADCOUNT ||
        headcount > MAX_HEADCOUNT
      ) {
        pushErr(
          'headcount',
          'INVALID_HEADCOUNT',
          `headcount must be an integer between ${MIN_HEADCOUNT} and ${MAX_HEADCOUNT}.`
        );
      }
    }

    const rawRate = getCell(cells, 'hourlyRatePaise').trim();
    let hourlyRatePaise = 0n;
    if (!/^-?\d+$/.test(rawRate)) {
      pushErr(
        'hourlyRatePaise',
        'INVALID_RATE_PAISE',
        'hourlyRatePaise must be a positive INR BigInt paise integer string.'
      );
    } else {
      hourlyRatePaise = BigInt(rawRate);
      if (hourlyRatePaise <= 0n) {
        pushErr(
          'hourlyRatePaise',
          'INVALID_RATE_PAISE',
          'hourlyRatePaise must be strictly greater than 0n.'
        );
      } else if (hourlyRatePaise < minFloorPaise) {
        pushErr(
          'hourlyRatePaise',
          'RATE_BELOW_FLOOR',
          'hourlyRatePaise is below configured minimum statutory wage floor.'
        );
      }
    }

    let safeTransportAttested = false;
    if (headerIndexMap.has('safeTransportAttested')) {
      const rawAttest = getCell(cells, 'safeTransportAttested')
        .trim()
        .toLowerCase();
      if (rawAttest === 'true') {
        safeTransportAttested = true;
      } else if (rawAttest === 'false' || rawAttest === '') {
        safeTransportAttested = false;
      } else {
        pushErr(
          'safeTransportAttested',
          'INVALID_BOOLEAN_CELL',
          'safeTransportAttested cell must be "true" or "false".'
        );
      }
    }

    const rawNotes = getCell(cells, 'notes');
    if (containsPii(rawNotes)) {
      pushErr(
        'notes',
        'PII_IN_SHIFT_TEXT',
        'PII patterns (phone/email) are prohibited in shift notes.'
      );
    }
    const notesNeut = neutralizeFormulaCell(rawNotes);
    if (notesNeut.neutralized) {
      formulaNeutralizedCount += 1;
    }

    if (cleanSlotCode && cleanVenueRef && parsedStart && parsedEnd) {
      const slotSignature = JSON.stringify([
        cleanVenueRef,
        rawRole,
        parsedStart.iso,
        parsedEnd.iso,
      ]);
      if (
        seenSlotCodes.has(cleanSlotCode) ||
        seenShiftSlots.has(slotSignature)
      ) {
        pushErr(
          'shiftSlotCode',
          'DUPLICATE_SHIFT_SLOT',
          'Duplicate shift slot code or identical venue/role/window detected in CSV batch.'
        );
      } else {
        seenSlotCodes.add(cleanSlotCode);
        seenShiftSlots.add(slotSignature);
      }
    }

    if (!rowHasError && cleanSlotCode && cleanVenueRef && parsedStart && parsedEnd) {
      validRows.push(
        Object.freeze({
          rowNumber,
          shiftSlotCode: cleanSlotCode,
          venueRef: cleanVenueRef,
          roleCategory: rawRole as ShiftRoleCategory,
          startUtcIso: parsedStart.iso,
          endUtcIso: parsedEnd.iso,
          durationMinutes,
          headcount,
          hourlyRatePaise,
          safeTransportAttested,
          notes: notesNeut.value,
        })
      );
    }
  }

  const valid = rowErrors.length === 0;
  const canonicalRows = validRows
    .map((r) =>
      [
        r.shiftSlotCode,
        r.venueRef,
        r.roleCategory,
        r.startUtcIso,
        r.endUtcIso,
        String(r.headcount),
        r.hourlyRatePaise.toString(),
        String(r.safeTransportAttested),
        crypto.createHash('sha256').update(r.notes, 'utf8').digest('hex'),
      ].join(':')
    )
    .join(';');

  const canonicalErrors = rowErrors
    .map((e) => `${e.rowNumber}:${e.column}:${e.code}`)
    .join(';');

  const batchDigestSha256 = crypto
    .createHash('sha256')
    .update(
      [
        cleanBatchId,
        String(valid),
        String(dataRows.length),
        String(validRows.length),
        String(rowErrors.length),
        canonicalRows,
        canonicalErrors,
      ].join('|'),
      'utf8'
    )
    .digest('hex');

  return Object.freeze({
    batchId: cleanBatchId,
    valid,
    totalDataRows: dataRows.length,
    validRowCount: validRows.length,
    errorCount: rowErrors.length,
    formulaNeutralizedCount,
    validRows: Object.freeze(validRows),
    rowErrors: Object.freeze(rowErrors),
    batchDigestSha256,
  });
}
