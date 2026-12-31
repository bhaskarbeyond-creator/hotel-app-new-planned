/**
 * Reusable M3 k>=5 Privacy Suppression, Multiline CSV Formula Shield, and Raw PII Redactor.
 *
 * Three security pillars:
 *   1. M3 `k>=5` band-only & complementary suppression (`applyM3BandSuppression`)
 *      - Suppresses any single bucket with `0 <= count < 5`.
 *      - Applies complementary suppression to the next-smallest valid bucket when
 *        `primarySuppressed === 1` so published totals cannot be differenced back.
 *      - Returns `band: 'UNKNOWN'` (never `0`) for missing/invalid/negative counts.
 *      - NEVER emits raw `cohortSize`, `count`, `rawCount`, or `exactCount`.
 *   2. Multiline CSV formula neutralization (`escapeCsvCell`)
 *      - Neutralizes `=`, `+`, `-`, `@`, `\t`, `\r`, `|` at cell start AND after embedded
 *        newlines (`=\nfoo`, `=\rfoo`, `+\n`, `-\n`, `safe\n=cmd()`).
 *   3. Raw PII detector & redactor (`detectRawPii`, `redactPii`)
 *      - Detects & redacts Indian mobile numbers, Aadhaar, PAN, UPI handles, and decimal GPS
 *        coordinate pairs while preserving benign city/zone names (`"Banjara Hills"`, `"Madhurawada Zone"`).
 *
 * Strictly scoped to the 4 authenticated application roles (ADMIN, BUYER, AGENCY, WORKER).
 */

export const M3_MIN_K_ANONYMITY = 5;

export type M3CohortBand = '5-9' | '10-14' | '15+' | 'SUPPRESSED' | 'UNKNOWN';
export type M3SuppressionReason =
  | 'NONE'
  | 'PRIMARY_K_LT_5'
  | 'COMPLEMENTARY'
  | 'UNKNOWN_COUNT';

export interface M3BandInputRow {
  readonly id?: string;
  readonly label?: string;
  readonly zone?: string;
  readonly cityCode?: string;
  readonly count?: number | null | undefined;
}

export interface M3BandOutputRow {
  readonly id?: string;
  readonly label?: string;
  readonly zone?: string;
  readonly cityCode?: string;
  readonly band: M3CohortBand;
  readonly suppressed: boolean;
  readonly suppressionReason: M3SuppressionReason;
}

function toCoarseBand(validCount: number): Exclude<M3CohortBand, 'UNKNOWN'> {
  if (validCount < M3_MIN_K_ANONYMITY) return 'SUPPRESSED';
  if (validCount <= 9) return '5-9';
  if (validCount <= 14) return '10-14';
  return '15+';
}

function isValidNonNegativeInteger(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    Number.isInteger(value) &&
    value >= 0
  );
}

/**
 * Applies M3 `k>=5` band-only suppression with complementary suppression so
 * totals cannot be differenced back to reveal a `<5` cohort.
 * Missing/invalid counts yield `'UNKNOWN'` (never `0`). Raw counts and `cohortSize` are never emitted.
 */
export function applyM3BandSuppression(
  rows: readonly M3BandInputRow[]
): readonly M3BandOutputRow[] {
  interface InternalRowState {
    base: Omit<M3BandOutputRow, 'band' | 'suppressed' | 'suppressionReason'>;
    validCount: number | null;
    band: M3CohortBand;
    suppressed: boolean;
    suppressionReason: M3SuppressionReason;
  }

  const states: InternalRowState[] = rows.map((row) => {
    const base: Omit<M3BandOutputRow, 'band' | 'suppressed' | 'suppressionReason'> = {
      ...(row.id !== undefined ? { id: row.id } : {}),
      ...(row.label !== undefined ? { label: row.label } : {}),
      ...(row.zone !== undefined ? { zone: row.zone } : {}),
      ...(row.cityCode !== undefined ? { cityCode: row.cityCode } : {}),
    };

    if (!isValidNonNegativeInteger(row.count)) {
      return {
        base,
        validCount: null,
        band: 'UNKNOWN',
        suppressed: true,
        suppressionReason: 'UNKNOWN_COUNT',
      };
    }

    const coarse = toCoarseBand(row.count);
    const isPrimary = coarse === 'SUPPRESSED';
    return {
      base,
      validCount: row.count,
      band: coarse,
      suppressed: isPrimary,
      suppressionReason: isPrimary ? 'PRIMARY_K_LT_5' : 'NONE',
    };
  });

  const primarySuppressedIndices = states
    .map((s, idx) => (s.suppressionReason === 'PRIMARY_K_LT_5' ? idx : -1))
    .filter((idx) => idx >= 0);

  // Complementary suppression: if exactly 1 valid bucket is suppressed (< 5),
  // suppress the next-smallest valid non-suppressed bucket to block total differencing.
  if (primarySuppressedIndices.length === 1) {
    let minCandidateIdx = -1;
    let minCandidateCount = Infinity;

    for (let i = 0; i < states.length; i += 1) {
      const candidate = states[i];
      if (
        candidate.validCount !== null &&
        candidate.validCount >= M3_MIN_K_ANONYMITY &&
        !candidate.suppressed &&
        candidate.validCount < minCandidateCount
      ) {
        minCandidateCount = candidate.validCount;
        minCandidateIdx = i;
      }
    }

    if (minCandidateIdx >= 0) {
      states[minCandidateIdx].band = 'SUPPRESSED';
      states[minCandidateIdx].suppressed = true;
      states[minCandidateIdx].suppressionReason = 'COMPLEMENTARY';
    }
  }

  return states.map((s) =>
    Object.freeze({
      ...s.base,
      band: s.band,
      suppressed: s.suppressed,
      suppressionReason: s.suppressionReason,
    })
  );
}

const FORMULA_LEAD_REGEX = /^[ \f\v\u00A0]*[=+\-@\t\r|]/;
const MULTILINE_FORMULA_REGEX = /(\r\n|\r|\n)([ \f\v\u00A0]*[=+\-@\t|])/g;

/**
 * Escapes and neutralizes a CSV cell against RFC 4180 delimiter breaking and
 * spreadsheet formula injection (`=`, `+`, `-`, `@`, `\t`, `\r`, `|`),
 * including after embedded newlines (`=\nfoo`, `=\rfoo`, `+\n`, `-\n`, `note\n=cmd()`).
 */
export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }

  let text = String(value);
  let neutralized = false;

  if (FORMULA_LEAD_REGEX.test(text)) {
    text = `'${text}`;
    neutralized = true;
  }

  const afterMultiline = text.replace(
    MULTILINE_FORMULA_REGEX,
    (_full, brk: string, dangerPart: string) => {
      neutralized = true;
      return `${brk}'${dangerPart}`;
    }
  );
  text = afterMultiline;

  const needsCsvQuoting =
    neutralized ||
    text.includes('"') ||
    text.includes(',') ||
    text.includes('\n') ||
    text.includes('\r') ||
    text.includes('\t');

  if (!needsCsvQuoting) {
    return text;
  }

  return `"${text.replace(/"/g, '""')}"`;
}

export type RawPiiCategory =
  | 'INDIAN_MOBILE'
  | 'AADHAAR'
  | 'PAN'
  | 'UPI_HANDLE'
  | 'GPS_COORDS';

export interface RawPiiMatch {
  readonly category: RawPiiCategory;
  readonly index: number;
  readonly length: number;
}

export interface RawPiiDetectionResult {
  readonly hasPii: boolean;
  readonly categories: readonly RawPiiCategory[];
  readonly count: number;
  readonly matches: readonly RawPiiMatch[];
}

interface InternalSpan {
  readonly category: RawPiiCategory;
  readonly index: number;
  readonly length: number;
  readonly replacement: string;
}

const REDACTION_TAG: Readonly<Record<RawPiiCategory, string>> = {
  INDIAN_MOBILE: '[REDACTED_MOBILE]',
  AADHAAR: '[REDACTED_AADHAAR]',
  PAN: '[REDACTED_PAN]',
  UPI_HANDLE: '[REDACTED_UPI]',
  GPS_COORDS: '[REDACTED_GPS]',
};

// Order matters for non-overlapping span resolution: longer / higher-specificity tokens first.
const AADHAAR_REGEX = /(?<!\d)\d{4}(?:[\s-]?\d{4}){2}(?!\d)/g;
const PAN_REGEX = /\b[A-Za-z]{5}\d{4}[A-Za-z]\b/g;
const UPI_HANDLE_REGEX =
  /\b[A-Za-z0-9._-]{2,64}@(?:ybl|okhdfcbank|okicici|oksbi|okaxis|upi|ibl|axl|paytm|icici|hdfcbank|sbi|yapl|rapl|airtel|jio|kotak|indus|federal)\b/gi;
const INDIAN_MOBILE_REGEX =
  /(?<!\d)(?:\+?91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}(?!\d)|(?<!\d)(?:\+?91[\s-]?|0)?[6-9]\d{2}[\s-]\d{3}[\s-]\d{4}(?!\d)/g;
const GPS_PAIR_REGEX = /(?<![\d.])(-?\d{1,2}\.\d{2,8})\s*,\s*(-?\d{1,3}\.\d{2,8})(?!\d)/g;

function collectPiiSpans(text: string): readonly InternalSpan[] {
  if (typeof text !== 'string' || text.length === 0) {
    return [];
  }

  const candidates: InternalSpan[] = [];

  const pushMatches = (category: RawPiiCategory, regex: RegExp) => {
    regex.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(text)) !== null) {
      if (category === 'GPS_COORDS') {
        const lat = Number(m[1]);
        const lng = Number(m[2]);
        if (
          !Number.isFinite(lat) ||
          !Number.isFinite(lng) ||
          lat < -90 ||
          lat > 90 ||
          lng < -180 ||
          lng > 180
        ) {
          continue;
        }
      }
      candidates.push({
        category,
        index: m.index,
        length: m[0].length,
        replacement: REDACTION_TAG[category],
      });
    }
  };

  pushMatches('AADHAAR', AADHAAR_REGEX);
  pushMatches('UPI_HANDLE', UPI_HANDLE_REGEX);
  pushMatches('PAN', PAN_REGEX);
  pushMatches('INDIAN_MOBILE', INDIAN_MOBILE_REGEX);
  pushMatches('GPS_COORDS', GPS_PAIR_REGEX);

  // Sort by earliest start index, then longest span, keeping non-overlapping spans deterministically.
  candidates.sort((a, b) => (a.index !== b.index ? a.index - b.index : b.length - a.length));

  const accepted: InternalSpan[] = [];
  let cursorEnd = -1;
  for (const span of candidates) {
    if (span.index < cursorEnd) {
      continue;
    }
    accepted.push(span);
    cursorEnd = span.index + span.length;
  }

  return accepted;
}

/**
 * Scans `text` for raw Indian mobile numbers, Aadhaar, PAN, UPI handles, and decimal GPS pairs.
 * Returns metadata only (never echoes raw PII values).
 */
export function detectRawPii(text: string): RawPiiDetectionResult {
  const spans = collectPiiSpans(text);
  const categories: RawPiiCategory[] = [];
  const seen = new Set<RawPiiCategory>();

  const matches: RawPiiMatch[] = spans.map((s) => {
    if (!seen.has(s.category)) {
      seen.add(s.category);
      categories.push(s.category);
    }
    return {
      category: s.category,
      index: s.index,
      length: s.length,
    };
  });

  return {
    hasPii: matches.length > 0,
    categories,
    count: matches.length,
    matches,
  };
}

/**
 * Redacts all detected raw PII classes from `text` while leaving benign zone/city names intact.
 */
export function redactPii(text: string): string {
  if (typeof text !== 'string' || text.length === 0) {
    return typeof text === 'string' ? text : '';
  }
  const spans = collectPiiSpans(text);
  if (spans.length === 0) {
    return text;
  }

  let out = '';
  let lastIdx = 0;
  for (const span of spans) {
    out += text.slice(lastIdx, span.index);
    out += span.replacement;
    lastIdx = span.index + span.length;
  }
  out += text.slice(lastIdx);
  return out;
}
