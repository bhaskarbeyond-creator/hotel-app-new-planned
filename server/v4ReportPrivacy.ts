/**
 * AtithiOps V15.10 — Wave V4-09B: M3 k >= 5 Band-Only Privacy Helper
 *
 * Security & Privacy Invariants:
 *   - Enforces minimum cohort size k >= 5 (caller cannot pass kMin < 5).
 *   - Band-only reporting: visible metrics emit privacy-preserving ranges (`cohortBand`, `rateBand`, `spendBand`).
 *   - Unknown != Zero: missing, null, or zero-denominator observations return `status: 'UNKNOWN'`
 *     and `numericValue: null` — NEVER numeric `0` or `'0%'` or `'₹0'`.
 *   - Low-N cohorts (cohortSize < 5) return `status: 'SUPPRESSED_LOW_N'` and `numericValue: null`
 *     with cohort count masked as `'n < 5 (Suppressed)'`.
 *   - Screens free-text fields against raw PII (phone, email, Aadhaar, PAN) and exact GPS coordinates.
 */

import { containsTrustPiiOrExactGps } from './waveDApi';

export const REPORT_K_ANONYMITY_MIN = 5 as const;
export const REPORT_SUPPRESSION_MODE = 'BAND_ONLY' as const;
export const REPORT_UNKNOWN_TOKEN = 'UNKNOWN_NOT_REPORTED' as const;

export type ReportPrivacyStatus = 'VISIBLE' | 'SUPPRESSED_LOW_N' | 'UNKNOWN';

export interface BandedCohortResult {
  status: ReportPrivacyStatus;
  cohortBand: string;
  metricBand: string;
  spendBand: string;
  isKnown: boolean;
  isSuppressed: boolean;
  /** Always null in M3 band-only mode so unknown/suppressed is never coerced to 0. */
  numericValue: null;
}

export interface RawCohortObservation {
  bucketKey: string;
  metricDate: string;
  cityCode: string;
  roleTag: string;
  cohortSize: number | null;
  metricNumerator: number | null;
  metricDenominator: number | null;
  amountPaise: number | null;
}

export interface PrivacyReportBucket {
  bucketKey: string;
  metricDate: string;
  cityCode: string;
  roleTag: string;
  status: ReportPrivacyStatus;
  cohortBand: string;
  metricBand: string;
  spendBand: string;
  isKnown: boolean;
  isSuppressed: boolean;
}

export function normalizeKAnonymityMin(requested?: number): number {
  if (typeof requested !== 'number' || !Number.isFinite(requested)) {
    return REPORT_K_ANONYMITY_MIN;
  }
  return Math.max(REPORT_K_ANONYMITY_MIN, Math.trunc(requested));
}

export function containsReportPiiOrUnsafeText(value: string): boolean {
  return containsTrustPiiOrExactGps(value, true);
}

/**
 * Screens aggregate `bucketCohortKey` tokens against emails, phone digit runs,
 * Aadhaar/PAN/GPS, and personal dot-name identifiers (e.g. `ravi.kumar`).
 */
export function containsCohortKeyPii(key: string): boolean {
  const trimmed = key.trim();
  if (!trimmed) return true;
  if (containsReportPiiOrUnsafeText(trimmed)) return true;
  if (trimmed.includes('@') || /(?:^|[_-])at(?:[_-]|$)/i.test(trimmed)) return true;
  // Reject 7+ digit sequences (plain or separator-delimited phone fragments)
  if (/(?:\d[._-]?){7,}/.test(trimmed)) return true;
  // Reject dot-delimited personal names or domains like `ravi.kumar` or `john.doe.9`
  if (/[a-z]{1,24}\.[a-z]{2,24}/i.test(trimmed)) return true;
  return false;
}

export function bucketCohortCountBand(
  cohortSize: number | null | undefined,
  requestedKMin?: number
): { status: ReportPrivacyStatus; cohortBand: string } {
  const kMin = normalizeKAnonymityMin(requestedKMin);
  if (cohortSize === null || cohortSize === undefined || !Number.isFinite(cohortSize) || cohortSize < 0) {
    return { status: 'UNKNOWN', cohortBand: 'Unknown (Not Reported)' };
  }
  const n = Math.trunc(cohortSize);
  if (n < kMin) {
    return { status: 'SUPPRESSED_LOW_N', cohortBand: `Suppressed (Fewer than ${kMin} records)` };
  }
  if (n <= 9) return { status: 'VISIBLE', cohortBand: '5–9' };
  if (n <= 24) return { status: 'VISIBLE', cohortBand: '10–24' };
  if (n <= 49) return { status: 'VISIBLE', cohortBand: '25–49' };
  if (n <= 99) return { status: 'VISIBLE', cohortBand: '50–99' };
  return { status: 'VISIBLE', cohortBand: '100+' };
}

export function bucketPercentageBand(
  numerator: number | null | undefined,
  denominator: number | null | undefined,
  cohortSize: number | null | undefined,
  requestedKMin?: number
): { status: ReportPrivacyStatus; metricBand: string } {
  const kMin = normalizeKAnonymityMin(requestedKMin);
  const cohortCheck = bucketCohortCountBand(cohortSize, kMin);
  if (cohortCheck.status === 'UNKNOWN') {
    return { status: 'UNKNOWN', metricBand: 'Unknown (Not Reported)' };
  }
  if (cohortCheck.status === 'SUPPRESSED_LOW_N') {
    return { status: 'SUPPRESSED_LOW_N', metricBand: 'Suppressed (Small cohort privacy)' };
  }
  if (
    numerator === null ||
    numerator === undefined ||
    denominator === null ||
    denominator === undefined ||
    !Number.isFinite(numerator) ||
    !Number.isFinite(denominator) ||
    denominator <= 0 ||
    numerator < 0 ||
    numerator > denominator
  ) {
    return { status: 'UNKNOWN', metricBand: 'Unknown (Invalid or Missing Metrics)' };
  }
  if (Math.trunc(denominator) < kMin) {
    return { status: 'SUPPRESSED_LOW_N', metricBand: 'Suppressed (Small cohort privacy)' };
  }

  const pct = (numerator / denominator) * 100;
  if (pct >= 95) return { status: 'VISIBLE', metricBand: '95%–100%' };
  if (pct >= 90) return { status: 'VISIBLE', metricBand: '90%–94%' };
  if (pct >= 80) return { status: 'VISIBLE', metricBand: '80%–89%' };
  if (pct >= 70) return { status: 'VISIBLE', metricBand: '70%–79%' };
  if (pct >= 50) return { status: 'VISIBLE', metricBand: '50%–69%' };
  if (pct > 0) return { status: 'VISIBLE', metricBand: '1%–49%' };
  return { status: 'VISIBLE', metricBand: '0% (Verified Zero)' };
}

export function bucketAmountPaiseBand(
  amountPaise: number | null | undefined,
  cohortSize: number | null | undefined,
  requestedKMin?: number
): { status: ReportPrivacyStatus; spendBand: string } {
  const cohortCheck = bucketCohortCountBand(cohortSize, requestedKMin);
  if (cohortCheck.status === 'UNKNOWN') {
    return { status: 'UNKNOWN', spendBand: 'Unknown (Not Reported)' };
  }
  if (cohortCheck.status === 'SUPPRESSED_LOW_N') {
    return { status: 'SUPPRESSED_LOW_N', spendBand: 'Suppressed (Small cohort privacy)' };
  }
  if (amountPaise === null || amountPaise === undefined || !Number.isFinite(amountPaise) || amountPaise < 0) {
    return { status: 'UNKNOWN', spendBand: 'Unknown (Not Reported)' };
  }

  const rupees = amountPaise / 100;
  if (rupees === 0) return { status: 'VISIBLE', spendBand: '₹0 (Verified Zero)' };
  if (rupees < 10_000) return { status: 'VISIBLE', spendBand: '₹1–₹9,999' };
  if (rupees < 50_000) return { status: 'VISIBLE', spendBand: '₹10,000–₹49,999' };
  if (rupees < 250_000) return { status: 'VISIBLE', spendBand: '₹50,000–₹2,49,999' };
  return { status: 'VISIBLE', spendBand: '₹2,50,000+' };
}

export function buildM3BandResult(
  obs: Pick<RawCohortObservation, 'cohortSize' | 'metricNumerator' | 'metricDenominator' | 'amountPaise'>,
  requestedKMin?: number
): BandedCohortResult {
  const kMin = normalizeKAnonymityMin(requestedKMin);
  const cohortRes = bucketCohortCountBand(obs.cohortSize, kMin);
  const metricRes = bucketPercentageBand(obs.metricNumerator, obs.metricDenominator, obs.cohortSize, kMin);
  const spendRes = bucketAmountPaiseBand(obs.amountPaise, obs.cohortSize, kMin);

  let status: ReportPrivacyStatus = cohortRes.status;
  if (cohortRes.status === 'VISIBLE') {
    if (metricRes.status === 'SUPPRESSED_LOW_N' || spendRes.status === 'SUPPRESSED_LOW_N') {
      status = 'SUPPRESSED_LOW_N';
    } else if (metricRes.status === 'UNKNOWN' || spendRes.status === 'UNKNOWN') {
      status = 'UNKNOWN';
    }
  }

  return {
    status,
    cohortBand: cohortRes.cohortBand,
    metricBand: metricRes.metricBand,
    spendBand: spendRes.spendBand,
    isKnown: status !== 'UNKNOWN',
    isSuppressed: status === 'SUPPRESSED_LOW_N',
    numericValue: null,
  };
}

export function sanitizeReportObservations(
  observations: readonly RawCohortObservation[],
  requestedKMin?: number
): {
  buckets: PrivacyReportBucket[];
  suppressedBucketCount: number;
  unknownBucketCount: number;
  kMin: number;
} {
  const kMin = normalizeKAnonymityMin(requestedKMin);
  let suppressedBucketCount = 0;
  let unknownBucketCount = 0;

  const buckets: PrivacyReportBucket[] = observations.map((obs) => {
    if (containsCohortKeyPii(obs.bucketKey)) {
      suppressedBucketCount += 1;
      return {
        bucketKey: 'REDACTED_COHORT_KEY',
        metricDate: obs.metricDate,
        cityCode: obs.cityCode,
        roleTag: obs.roleTag,
        status: 'SUPPRESSED_LOW_N',
        cohortBand: 'Suppressed (Privacy screening)',
        metricBand: 'Suppressed (Privacy screening)',
        spendBand: 'Suppressed (Privacy screening)',
        isKnown: false,
        isSuppressed: true,
      };
    }

    const banded = buildM3BandResult(obs, kMin);
    if (banded.status === 'SUPPRESSED_LOW_N') {
      suppressedBucketCount += 1;
    } else if (banded.status === 'UNKNOWN') {
      unknownBucketCount += 1;
    }
    return {
      bucketKey: obs.bucketKey,
      metricDate: obs.metricDate,
      cityCode: obs.cityCode,
      roleTag: obs.roleTag,
      status: banded.status,
      cohortBand: banded.cohortBand,
      metricBand: banded.metricBand,
      spendBand: banded.spendBand,
      isKnown: banded.isKnown,
      isSuppressed: banded.isSuppressed,
    };
  });

  return {
    buckets,
    suppressedBucketCount,
    unknownBucketCount,
    kMin,
  };
}
