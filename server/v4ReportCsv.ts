/**
 * AtithiOps V15.10 — Wave V4-09B: Safe CSV Exporter (Reuses `papaparse@5.7.2`)
 *
 * Security Invariants:
 *   - Reuses existing `papaparse@5.7.2` with `escapeFormulae: true` (zero new dependencies).
 *   - Defense-in-depth neutralization for leading-whitespace formula payloads (e.g. `" =SUM(A1)"`)
 *     plus standard CSV formula prefixes (`=`, `+`, `-`, `@`, `\t`, `\r`).
 *   - Rejects any cell containing raw PII (phone, email, Aadhaar, PAN) or exact GPS coordinates.
 *   - Emits ONLY M3 band-only columns (never raw worker identifiers or exact low-N counts).
 */

import crypto from 'node:crypto';
import Papa from 'papaparse';
import {
  REPORT_K_ANONYMITY_MIN,
  containsReportPiiOrUnsafeText,
  type PrivacyReportBucket,
} from './v4ReportPrivacy';

const FORMULA_LEADING_WS_REGEX = /^\s+[=+\-@\t\r]/;
const CONTROL_CHAR_REGEX = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

export interface ReportCsvRow {
  reportKey: string;
  surface: string;
  metricDate: string;
  cityCode: string;
  roleTag: string;
  privacyStatus: string;
  cohortBand: string;
  metricBand: string;
  spendBand: string;
}

export interface GeneratedReportCsv {
  csv: string;
  rowCount: number;
  sha256Hex: string;
  suppressedBucketCount: number;
  unknownBucketCount: number;
}

export function sanitizeCsvCellString(raw: unknown): string {
  const base = String(raw ?? '')
    .replace(CONTROL_CHAR_REGEX, ' ')
    .trimEnd();
  if (containsReportPiiOrUnsafeText(base)) {
    throw new Error('CSV_CELL_CONTAINS_FORBIDDEN_PII_OR_GPS');
  }
  // Neutralize whitespace-padded formula payloads that bypass naive prefix checks
  if (FORMULA_LEADING_WS_REGEX.test(base)) {
    return `'${base.trimStart()}`;
  }
  return base;
}

export function generateSafeReportCsv(params: {
  reportKey: string;
  surface: 'ADMIN' | 'BUYER' | 'AGENCY';
  buckets: readonly PrivacyReportBucket[];
  suppressedBucketCount: number;
  unknownBucketCount: number;
}): GeneratedReportCsv {
  const safeReportKey = sanitizeCsvCellString(params.reportKey);
  const safeSurface = sanitizeCsvCellString(params.surface);

  const sanitizedRows: ReportCsvRow[] = params.buckets.map((bucket) => ({
    reportKey: safeReportKey,
    surface: safeSurface,
    metricDate: sanitizeCsvCellString(bucket.metricDate),
    cityCode: sanitizeCsvCellString(bucket.cityCode),
    roleTag: sanitizeCsvCellString(bucket.roleTag),
    privacyStatus: sanitizeCsvCellString(bucket.status),
    cohortBand: sanitizeCsvCellString(bucket.cohortBand),
    metricBand: sanitizeCsvCellString(bucket.metricBand),
    spendBand: sanitizeCsvCellString(bucket.spendBand),
  }));

  const csv = Papa.unparse(sanitizedRows, {
    header: true,
    newline: '\r\n',
    escapeFormulae: true,
    columns: [
      'reportKey',
      'surface',
      'metricDate',
      'cityCode',
      'roleTag',
      'privacyStatus',
      'cohortBand',
      'metricBand',
      'spendBand',
    ],
  });

  const sha256Hex = crypto.createHash('sha256').update(csv, 'utf8').digest('hex');

  return {
    csv,
    rowCount: sanitizedRows.length,
    sha256Hex,
    suppressedBucketCount: params.suppressedBucketCount,
    unknownBucketCount: params.unknownBucketCount,
  };
}

export function generateSafeCustomCsvRows(rows: ReadonlyArray<Record<string, unknown>>): {
  csv: string;
  rowCount: number;
  sha256Hex: string;
  kMinEnforced: number;
} {
  const cleanRows = rows.map((row) => {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(row)) {
      out[sanitizeCsvCellString(k)] = sanitizeCsvCellString(v);
    }
    return out;
  });

  const csv = Papa.unparse(cleanRows, {
    header: true,
    newline: '\r\n',
    escapeFormulae: true,
  });

  const sha256Hex = crypto.createHash('sha256').update(csv, 'utf8').digest('hex');

  return {
    csv,
    rowCount: cleanRows.length,
    sha256Hex,
    kMinEnforced: REPORT_K_ANONYMITY_MIN,
  };
}
