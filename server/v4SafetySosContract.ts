/**
 * Safety & SOS Incident Privacy, GPS Guard & Fail-Closed Dispatch Contract (`PACK-W38`).
 *
 * Pure security & privacy contract library covering:
 *   1. M3 `k>=5` band-only & complementary suppression (`suppressSosIncidentBands`)
 *      - Never emits raw `cohortSize`, `count`, `rawCount`, or `exactCount`.
 *      - Returns `'UNKNOWN'` (never `0`) for missing/invalid/negative counts.
 *      - Applies complementary suppression when `primarySuppressed === 1` so totals
 *        cannot be differenced back to reveal a `<5` cohort.
 *   2. Raw GPS blocker for free-text SOS notes (`assertNoRawGpsInSosNote`, `detectRawGpsInSosNote`)
 *      - Blocks decimal lat/lng pairs, `geo:` URIs, degree/DMS notation, and `lat:/lng:` labels.
 *      - Permits benign operational zone labels (`"Banjara Hills"`, `"Gajuwaka Gate 4"`).
 *   3. Fail-closed emergency dispatch status (`resolveEmergencyDispatchStatus`)
 *      - Fails closed with HTTP `503` `{ ok: false, error: 'DISPATCH_PROVIDER_NOT_CONFIGURED', live: false }`
 *        whenever emergency dispatch keys are absent or placeholder-configured.
 *
 * Strictly scoped to the 4 authenticated roles (ADMIN, BUYER, AGENCY, WORKER).
 */

export const SOS_MIN_K_ANONYMITY = 5;

export type SosCohortBand = '5-9' | '10-14' | '15+' | 'SUPPRESSED' | 'UNKNOWN';
export type SosSuppressionReason =
  | 'NONE'
  | 'PRIMARY_K_LT_5'
  | 'COMPLEMENTARY'
  | 'UNKNOWN_COUNT';

export interface SosIncidentBandInputRow {
  readonly id?: string;
  readonly zone?: string;
  readonly cityCode?: string;
  readonly severity?: string;
  readonly count?: number | null | undefined;
}

export interface SosIncidentBandOutputRow {
  readonly id?: string;
  readonly zone?: string;
  readonly cityCode?: string;
  readonly severity?: string;
  readonly band: SosCohortBand;
  readonly suppressed: boolean;
  readonly suppressionReason: SosSuppressionReason;
}

function isValidNonNegativeInt(val: unknown): val is number {
  return (
    typeof val === 'number' &&
    Number.isFinite(val) &&
    Number.isInteger(val) &&
    val >= 0
  );
}

function toSosCoarseBand(count: number): Exclude<SosCohortBand, 'UNKNOWN'> {
  if (count < SOS_MIN_K_ANONYMITY) return 'SUPPRESSED';
  if (count <= 9) return '5-9';
  if (count <= 14) return '10-14';
  return '15+';
}

/**
 * Applies M3 `k>=5` band-only suppression with complementary suppression on the
 * next-smallest valid non-suppressed bucket so published totals cannot be
 * differenced back. Never emits raw counts or `cohortSize`.
 */
export function suppressSosIncidentBands(
  rows: readonly SosIncidentBandInputRow[]
): readonly SosIncidentBandOutputRow[] {
  interface InternalState {
    readonly base: Omit<SosIncidentBandOutputRow, 'band' | 'suppressed' | 'suppressionReason'>;
    readonly validCount: number | null;
    band: SosCohortBand;
    suppressed: boolean;
    suppressionReason: SosSuppressionReason;
  }

  const states: InternalState[] = rows.map((row) => {
    const base: Omit<SosIncidentBandOutputRow, 'band' | 'suppressed' | 'suppressionReason'> = {
      ...(row.id !== undefined ? { id: row.id } : {}),
      ...(row.zone !== undefined ? { zone: row.zone } : {}),
      ...(row.cityCode !== undefined ? { cityCode: row.cityCode } : {}),
      ...(row.severity !== undefined ? { severity: row.severity } : {}),
    };

    if (!isValidNonNegativeInt(row.count)) {
      return {
        base,
        validCount: null,
        band: 'UNKNOWN',
        suppressed: true,
        suppressionReason: 'UNKNOWN_COUNT',
      };
    }

    const coarse = toSosCoarseBand(row.count);
    const isPrimary = coarse === 'SUPPRESSED';
    return {
      base,
      validCount: row.count,
      band: coarse,
      suppressed: isPrimary,
      suppressionReason: isPrimary ? 'PRIMARY_K_LT_5' : 'NONE',
    };
  });

  const primarySuppressedCount = states.filter(
    (s) => s.suppressionReason === 'PRIMARY_K_LT_5'
  ).length;

  if (primarySuppressedCount === 1) {
    let minIdx = -1;
    let minCount = Infinity;

    for (let i = 0; i < states.length; i += 1) {
      const candidate = states[i];
      if (
        candidate.validCount !== null &&
        candidate.validCount >= SOS_MIN_K_ANONYMITY &&
        !candidate.suppressed &&
        candidate.validCount < minCount
      ) {
        minCount = candidate.validCount;
        minIdx = i;
      }
    }

    if (minIdx >= 0) {
      states[minIdx].band = 'SUPPRESSED';
      states[minIdx].suppressed = true;
      states[minIdx].suppressionReason = 'COMPLEMENTARY';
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

export type GpsViolationReason =
  | 'INVALID_NOTE'
  | 'DECIMAL_COORDS'
  | 'GEO_URI'
  | 'DEGREES_OR_DMS'
  | 'LABELED_LAT_LNG';

export interface SosGpsCheckResult {
  readonly safe: boolean;
  readonly violations: readonly GpsViolationReason[];
}

export class SosContractError extends Error {
  readonly status: number;
  readonly code: string;
  readonly reasons: readonly GpsViolationReason[];

  constructor(
    status: number,
    code: string,
    message: string,
    reasons: readonly GpsViolationReason[] = []
  ) {
    super(message);
    this.name = 'SosContractError';
    this.status = status;
    this.code = code;
    this.reasons = reasons;
  }
}

const GEO_URI_REGEX = /\bgeo:\s*-?\d+(?:\.\d+)?(?:\s*,\s*-?\d+(?:\.\d+)?)?/i;
const LABELED_COORD_REGEX =
  /\b(?:lat(?:itude)?|lng|lon(?:gitude)?)\s*[:=]\s*-?\d{1,3}(?:\.\d+)?/i;
const DEGREES_SYMBOL_REGEX =
  /(?:^|[^\dA-Za-z])-?\d{1,3}(?:\.\d+)?\s*(?:°|\u00B0|deg(?:rees?)?)(?:\s*\d{1,2}\s*['\u2032])?(?:\s*\d{1,2}(?:\.\d+)?\s*["\u2033])?\s*[NSEW]?\b/i;
const DMS_REGEX =
  /\b\d{1,3}\s*(?:°|\u00B0|deg)\s*\d{1,2}\s*['\u2032]\s*(?:\d{1,2}(?:\.\d+)?\s*["\u2033]?\s*)?[NSEW]\b/i;
const DECIMAL_PAIR_REGEX =
  /(?<![\d.])(-?\d{1,2}\.\d{2,8})\s*(?:,|\s+)\s*(-?\d{1,3}\.\d{2,8})(?!\d)/g;

/**
 * Inspects free-text SOS notes for raw GPS leakage without mutating or echoing values.
 */
export function detectRawGpsInSosNote(note: unknown): SosGpsCheckResult {
  if (typeof note !== 'string' || note.trim().length === 0) {
    return { safe: false, violations: ['INVALID_NOTE'] };
  }

  const violations: GpsViolationReason[] = [];

  if (GEO_URI_REGEX.test(note)) {
    violations.push('GEO_URI');
  }

  if (LABELED_COORD_REGEX.test(note)) {
    violations.push('LABELED_LAT_LNG');
  }

  if (DEGREES_SYMBOL_REGEX.test(note) || DMS_REGEX.test(note)) {
    violations.push('DEGREES_OR_DMS');
  }

  DECIMAL_PAIR_REGEX.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = DECIMAL_PAIR_REGEX.exec(note)) !== null) {
    const lat = Number(m[1]);
    const lng = Number(m[2]);
    if (
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      lat >= -90 &&
      lat <= 90 &&
      lng >= -180 &&
      lng <= 180
    ) {
      violations.push('DECIMAL_COORDS');
      break;
    }
  }

  return {
    safe: violations.length === 0,
    violations,
  };
}

/**
 * Asserts that a free-text SOS note contains zero raw GPS coordinates
 * (decimal pairs, `geo:` URIs, degree/DMS coordinates, or `lat:/lng:` labels)
 * while permitting benign operational zone names such as `"Banjara Hills"` or `"Gajuwaka Gate 4"`.
 */
export function assertNoRawGpsInSosNote(note: unknown): string {
  const result = detectRawGpsInSosNote(note);
  if (!result.safe) {
    if (result.violations.includes('INVALID_NOTE')) {
      throw new SosContractError(
        400,
        'INVALID_SOS_NOTE',
        'SOS note must be a non-empty string',
        result.violations
      );
    }
    throw new SosContractError(
      400,
      'RAW_GPS_FORBIDDEN',
      `SOS note contains prohibited raw GPS pattern(s): ${result.violations.join(', ')}`,
      result.violations
    );
  }
  return (note as string).trim();
}

export const EMERGENCY_DISPATCH_ENV_KEYS = [
  'EMERGENCY_DISPATCH_API_KEY',
  'EMERGENCY_DISPATCH_WEBHOOK_URL',
  'EMERGENCY_DISPATCH_SIGNING_SECRET',
] as const;

export type DispatchStatusEnv = Readonly<Record<string, string | undefined>>;

export interface EmergencyDispatchUnconfiguredResult {
  readonly status: 503;
  readonly ok: false;
  readonly error: 'DISPATCH_PROVIDER_NOT_CONFIGURED';
  readonly live: false;
  readonly requiresEnv: readonly string[];
  readonly missingEnv: readonly string[];
}

export interface EmergencyDispatchConfiguredResult {
  readonly status: 200;
  readonly ok: true;
  readonly error: null;
  readonly live: true;
  readonly requiresEnv: readonly string[];
  readonly missingEnv: readonly [];
}

export type EmergencyDispatchStatusResult =
  | EmergencyDispatchUnconfiguredResult
  | EmergencyDispatchConfiguredResult;

const PLACEHOLDER_VALUE_REGEX =
  /^(?:changeme|change-me|change_me|replace_me|replace-me|placeholder|todo|tbd|none|null|undefined|dummy.*|mock.*|fake.*|sample.*|example.*|your_.*|your-.*|test_.*|test-.*|disabled|unconfigured|unset|x{3,}|\*+|<[^>]+>|\$\{[^}]+\}|\{\{[^}]+\}\})$/i;

function isConfiguredSecretValue(raw: string | undefined): boolean {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  return !PLACEHOLDER_VALUE_REGEX.test(trimmed);
}

/**
 * Resolves whether emergency SOS dispatch escalation is live-configured.
 * Strictly fails closed with HTTP `503` `{ ok: false, error: 'DISPATCH_PROVIDER_NOT_CONFIGURED', live: false }`
 * when required dispatch provider credentials are missing or placeholders.
 */
export function resolveEmergencyDispatchStatus(
  env: DispatchStatusEnv = process.env
): EmergencyDispatchStatusResult {
  const missingEnv = EMERGENCY_DISPATCH_ENV_KEYS.filter(
    (key) => !isConfiguredSecretValue(env[key])
  );

  if (missingEnv.length > 0) {
    return {
      status: 503,
      ok: false,
      error: 'DISPATCH_PROVIDER_NOT_CONFIGURED',
      live: false,
      requiresEnv: [...EMERGENCY_DISPATCH_ENV_KEYS],
      missingEnv,
    };
  }

  return {
    status: 200,
    ok: true,
    error: null,
    live: true,
    requiresEnv: [...EMERGENCY_DISPATCH_ENV_KEYS],
    missingEnv: [],
  };
}
