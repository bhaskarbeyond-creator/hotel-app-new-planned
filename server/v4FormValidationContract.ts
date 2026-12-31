/**
 * AtithiOps Pack W24 — Pure Stdlib Server-Side Form Validation Contract
 *
 * Zero-dependency (Zod-free) server-side validation guards for core AtithiOps workflows:
 *   1. `validateBookingDraft(input)`        — strict UUIDs, integer paise rates, headcount 1..500,
 *                                             `endAt > startAt`, and PII/GPS leak guard in notes.
 *   2. `validateShiftRateOverride(input)`   — integer paise, strict `workerFeePaise === 0`,
 *                                             explicit reasonCode (1..200 chars), and 1h..16h window.
 *   3. `validateCitySwitchRequest(input)`   — strict uppercase 3-letter supported city code +
 *                                             non-empty tenantId (`400 INVALID_CITY_SCOPE`).
 */

export interface ValidationFailure {
  readonly ok: false;
  readonly status: 400;
  readonly field: string;
  readonly code: string;
  readonly message: string;
}

export interface ValidationSuccess<T> {
  readonly ok: true;
  readonly data: T;
}

export type ValidationResult<T> = ValidationSuccess<T> | ValidationFailure;

export const SUPPORTED_CITY_CODES = ['VIZ', 'VGA', 'HYD', 'TIR', 'RJA', 'MAA', 'BLR'] as const;
export type SupportedCityCode = (typeof SUPPORTED_CITY_CODES)[number];

const SUPPORTED_CITY_SET: ReadonlySet<string> = new Set(SUPPORTED_CITY_CODES);

const STRICT_UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STRICT_CITY_CODE_REGEX = /^[A-Z]{3}$/;

const MIN_SHIFT_DURATION_MS = 1 * 60 * 60 * 1000; // 1 hour
const MAX_SHIFT_DURATION_MS = 16 * 60 * 60 * 1000; // 16 hours
const MAX_BOOKING_HEADCOUNT = 500;
const MAX_REASON_CODE_LEN = 200;
const MAX_NOTES_LEN = 2000;

/**
 * PII & raw GPS coordinate patterns aligned with AtithiOps 037_batch3 / opsEngine rules:
 *   - Indian mobile numbers (`+91 ...` or standalone 10-digit starting 6-9)
 *   - Aadhaar 12-digit numbers (contiguous or space/hyphen separated 4-4-4)
 *   - PAN card numbers (`ABCDE1234F`)
 *   - Raw GPS coordinates across decimal pairs (space/comma/tab/slash), `geo:`, degrees (`17°41'N`), and `lat:/lng:`
 */
const PII_AND_GPS_PATTERNS: ReadonlyArray<{ readonly kind: string; readonly regex: RegExp }> = [
  {
    kind: 'PHONE_NUMBER',
    regex: /(?:\+91[\s-]*)?(?:\b[6-9]\d{9}\b|\b[6-9]\d{4}[\s-]+\d{5}\b|\b[6-9]\d{2}[\s-]+\d{3}[\s-]+\d{4}\b)/,
  },
  {
    kind: 'AADHAAR_NUMBER',
    regex: /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/,
  },
  {
    kind: 'PAN_NUMBER',
    regex: /\b[A-Za-z]{5}\d{4}[A-Za-z]\b/,
  },
  {
    kind: 'GPS_PAIR',
    regex: /(?:^|[\s,(;/])[+-]?(?:[1-8]?\d(?:\.\d{2,})|90(?:\.0{2,}))[\s,/\t;]+[+-]?(?:1[0-7]\d(?:\.\d{2,})|[1-9]?\d(?:\.\d{2,})|180(?:\.0{2,}))(?=$|[\s),;/])/,
  },
  {
    kind: 'GPS_GEO_URI',
    regex: /\bgeo:\s*[+-]?\d{1,3}(?:\.\d+)?[\s,]+[+-]?\d{1,3}(?:\.\d+)?/i,
  },
  {
    kind: 'GPS_DEGREES',
    regex: /\b\d{1,3}\s*°\s*\d{1,2}\s*[′']?\s*(?:\d{1,2}(?:\.\d+)?\s*[″"]?\s*)?[NSEW]\b/i,
  },
  {
    kind: 'GPS_LAT_LNG',
    regex: /\b(?:lat|latitude)\s*[:=]\s*[+-]?\d{1,3}(?:\.\d+)?[\s,;]*(?:lng|lon|longitude)\s*[:=]\s*[+-]?\d{1,3}(?:\.\d+)?/i,
  },
];

function fail(field: string, code: string, message: string): ValidationFailure {
  return {
    ok: false,
    status: 400,
    field,
    code,
    message,
  };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isValidUuid(value: unknown): value is string {
  return typeof value === 'string' && STRICT_UUID_REGEX.test(value.trim());
}

/**
 * Detects raw PII (Indian mobile/+91, 12-digit Aadhaar, PAN) or GPS coordinates in free text.
 * Applies NFKC normalization first so Unicode homoglyphs/fullwidth digits cannot bypass detection.
 */
export function detectPiiOrGpsInText(text: string): string | null {
  const normalized = text.normalize('NFKC');
  for (const { kind, regex } of PII_AND_GPS_PATTERNS) {
    if (regex.test(normalized)) {
      return kind;
    }
  }
  return null;
}

function parseTimestampMs(raw: unknown): number | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Require date/time structure to avoid Date.parse accepting ambiguous loose integers
  if (!/^\d{4}-\d{2}-\d{2}(?:[T\s]\d{2}:\d{2})/.test(trimmed)) {
    return null;
  }
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? ms : null;
}

export interface ValidatedBookingDraft {
  readonly tenantId: string;
  readonly propertyId: string;
  readonly headcount: number;
  readonly ratePaise: number;
  readonly startAt: string;
  readonly endAt: string;
  readonly notes: string;
}

/**
 * Validates a banquet/hospitality staffing booking draft payload.
 */
export function validateBookingDraft(input: unknown): ValidationResult<ValidatedBookingDraft> {
  if (!isPlainRecord(input)) {
    return fail('input', 'INVALID_PAYLOAD', 'Booking draft payload must be a JSON object.');
  }

  if (!isValidUuid(input.tenantId)) {
    return fail('tenantId', 'INVALID_UUID', 'tenantId must be a valid UUID.');
  }

  if (!isValidUuid(input.propertyId)) {
    return fail('propertyId', 'INVALID_UUID', 'propertyId must be a valid UUID.');
  }

  if (input.bookingId !== undefined && !isValidUuid(input.bookingId)) {
    return fail('bookingId', 'INVALID_UUID', 'bookingId must be a valid UUID when supplied.');
  }

  if (input.agencyId !== undefined && !isValidUuid(input.agencyId)) {
    return fail('agencyId', 'INVALID_UUID', 'agencyId must be a valid UUID when supplied.');
  }

  const headcount = input.headcount;
  if (
    typeof headcount !== 'number' ||
    !Number.isSafeInteger(headcount) ||
    headcount <= 0 ||
    headcount > MAX_BOOKING_HEADCOUNT
  ) {
    return fail(
      'headcount',
      'INVALID_HEADCOUNT',
      `headcount must be a safe integer between 1 and ${MAX_BOOKING_HEADCOUNT}.`
    );
  }

  const ratePaise = input.ratePaise;
  if (typeof ratePaise !== 'number' || !Number.isSafeInteger(ratePaise) || ratePaise < 0) {
    return fail(
      'ratePaise',
      'INVALID_PAISE_RATE',
      'ratePaise must be a non-negative integer amount in paise.'
    );
  }

  const startMs = parseTimestampMs(input.startAt);
  if (startMs === null) {
    return fail('startAt', 'INVALID_TIMESTAMP', 'startAt must be a valid ISO-8601 timestamp.');
  }

  const endMs = parseTimestampMs(input.endAt);
  if (endMs === null) {
    return fail('endAt', 'INVALID_TIMESTAMP', 'endAt must be a valid ISO-8601 timestamp.');
  }

  if (endMs <= startMs) {
    return fail('endAt', 'INVALID_TIME_RANGE', 'endAt must be strictly after startAt.');
  }

  let cleanNotes = '';
  if (input.notes !== undefined && input.notes !== null) {
    if (typeof input.notes !== 'string') {
      return fail('notes', 'INVALID_NOTES', 'notes must be a UTF-8 string.');
    }
    const trimmedNotes = input.notes.normalize('NFKC').trim();
    if (trimmedNotes.length > MAX_NOTES_LEN) {
      return fail('notes', 'NOTES_TOO_LONG', `notes cannot exceed ${MAX_NOTES_LEN} characters.`);
    }
    const piiHit = detectPiiOrGpsInText(trimmedNotes);
    if (piiHit) {
      return fail(
        'notes',
        'PII_OR_GPS_IN_NOTES',
        `notes must not contain sensitive PII or GPS coordinates (${piiHit}).`
      );
    }
    cleanNotes = trimmedNotes;
  }

  return {
    ok: true,
    data: {
      tenantId: (input.tenantId as string).trim(),
      propertyId: (input.propertyId as string).trim(),
      headcount,
      ratePaise,
      startAt: new Date(startMs).toISOString(),
      endAt: new Date(endMs).toISOString(),
      notes: cleanNotes,
    },
  };
}

export interface ValidatedShiftRateOverride {
  readonly shiftId?: string;
  readonly ratePaise: number;
  readonly workerFeePaise: 0;
  readonly reasonCode: string;
  readonly startAt: string;
  readonly endAt: string;
  readonly durationMinutes: number;
}

/**
 * Validates a shift rate override request enforcing integer paise, zero worker fee invariant,
 * explicit bounded reasonCode (1..200 chars), and bounded shift duration (1h to 16h inclusive).
 */
export function validateShiftRateOverride(
  input: unknown
): ValidationResult<ValidatedShiftRateOverride> {
  if (!isPlainRecord(input)) {
    return fail('input', 'INVALID_PAYLOAD', 'Shift rate override payload must be a JSON object.');
  }

  let cleanShiftId: string | undefined;
  if (input.shiftId !== undefined) {
    if (!isValidUuid(input.shiftId)) {
      return fail('shiftId', 'INVALID_UUID', 'shiftId must be a valid UUID when supplied.');
    }
    cleanShiftId = input.shiftId.trim();
  }

  const ratePaise = input.ratePaise;
  if (typeof ratePaise !== 'number' || !Number.isSafeInteger(ratePaise) || ratePaise <= 0) {
    return fail(
      'ratePaise',
      'INVALID_PAISE_RATE',
      'ratePaise must be a positive safe integer in paise.'
    );
  }

  const workerFeePaise = input.workerFeePaise;
  if (typeof workerFeePaise !== 'number' || !Number.isFinite(workerFeePaise) || workerFeePaise !== 0) {
    return fail(
      'workerFeePaise',
      'WORKER_FEE_MUST_BE_ZERO',
      'workerFeePaise must strictly equal 0 (workers are never charged platform fees).'
    );
  }

  if (typeof input.reasonCode !== 'string') {
    return fail(
      'reasonCode',
      'INVALID_REASON_CODE',
      `reasonCode must be a non-empty string of at most ${MAX_REASON_CODE_LEN} characters.`
    );
  }

  const reasonCode = input.reasonCode.normalize('NFKC').trim();
  if (reasonCode.length === 0 || reasonCode.length > MAX_REASON_CODE_LEN) {
    return fail(
      'reasonCode',
      'INVALID_REASON_CODE',
      `reasonCode must be between 1 and ${MAX_REASON_CODE_LEN} characters.`
    );
  }

  const startMs = parseTimestampMs(input.startAt);
  if (startMs === null) {
    return fail('startAt', 'INVALID_TIMESTAMP', 'startAt must be a valid ISO-8601 timestamp.');
  }

  const endMs = parseTimestampMs(input.endAt);
  if (endMs === null) {
    return fail('endAt', 'INVALID_TIMESTAMP', 'endAt must be a valid ISO-8601 timestamp.');
  }

  const durationMs = endMs - startMs;
  if (durationMs < MIN_SHIFT_DURATION_MS || durationMs > MAX_SHIFT_DURATION_MS) {
    return fail(
      'endAt',
      'INVALID_SHIFT_DURATION',
      'Shift duration must be between 1 hour and 16 hours inclusive.'
    );
  }

  return {
    ok: true,
    data: {
      ...(cleanShiftId ? { shiftId: cleanShiftId } : {}),
      ratePaise,
      workerFeePaise: 0,
      reasonCode,
      startAt: new Date(startMs).toISOString(),
      endAt: new Date(endMs).toISOString(),
      durationMinutes: Math.round(durationMs / 60_000),
    },
  };
}

export interface ValidatedCitySwitchRequest {
  readonly tenantId: string;
  readonly cityCode: SupportedCityCode;
}

/**
 * Validates multi-city scope switch requests. Strictly rejects lowercase/malformed city codes,
 * unsupported city codes, and empty tenantId with `400 INVALID_CITY_SCOPE`.
 */
export function validateCitySwitchRequest(
  input: unknown
): ValidationResult<ValidatedCitySwitchRequest> {
  if (!isPlainRecord(input)) {
    return fail('input', 'INVALID_CITY_SCOPE', 'City switch payload must be a JSON object.');
  }

  if (typeof input.tenantId !== 'string' || input.tenantId.trim().length === 0) {
    return fail('tenantId', 'INVALID_CITY_SCOPE', 'tenantId must be a non-empty string.');
  }

  if (typeof input.cityCode !== 'string' || !STRICT_CITY_CODE_REGEX.test(input.cityCode)) {
    return fail(
      'cityCode',
      'INVALID_CITY_SCOPE',
      'cityCode must be an uppercase 3-letter code with no extra whitespace.'
    );
  }

  if (!SUPPORTED_CITY_SET.has(input.cityCode)) {
    return fail(
      'cityCode',
      'INVALID_CITY_SCOPE',
      `Unsupported cityCode '${input.cityCode}'.`
    );
  }

  return {
    ok: true,
    data: {
      tenantId: input.tenantId.trim(),
      cityCode: input.cityCode as SupportedCityCode,
    },
  };
}
