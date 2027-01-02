import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import test from 'node:test';
import { NAVIGATION_MODULES_BY_SURFACE } from '../src/navigation/manifest';
import {
  PUBLIC_CHROME_COPY,
  V4_PUBLIC_DESTINATIONS,
  getPublicDestinationCount,
} from '../src/i18n/v4PublicCopy';
import { createPgPool, withTenantTx, type QueryablePool } from './db';
import {
  PRODUCT_TOKEN_AUDIENCE,
  PRODUCT_TOKEN_TYPE,
  createInMemoryProductRepository,
  hashPassword,
  hashToken,
  signProductSessionToken,
  type ProductApiContext,
  type ProductRole,
} from './productApi';
import {
  REPORT_K_ANONYMITY_MIN,
  bucketCohortCountBand,
  bucketPercentageBand,
  buildM3BandResult,
  containsCohortKeyPii,
  sanitizeReportObservations,
} from './v4ReportPrivacy';
import { generateSafeCustomCsvRows, generateSafeReportCsv, sanitizeCsvCellString } from './v4ReportCsv';
import {
  ANALYTICS_MAX_ROWS,
  EXPORT_MAX_ROWS,
  V4_REPORTS_CATALOG,
  clearReportsExportsRestrictedDbRoleCacheForPool,
  handleV4ReportsExportsRequest,
} from './v4ReportsExportsApi';

const ROOT = process.cwd();
const MIGRATION_PATH = path.join(ROOT, 'db', 'migration-slices', '036_v4_09b_reports_exports.sql');
const TEST_PRODUCT_SECRET = 'v4-09b-reports-exports-secret-0123456789abcdef';

const TENANT_A = 'c4000000-0000-4000-8000-0000000000a1';
const ADMIN_1 = 'c4000000-0000-4000-8000-000000000001';
const BUYER_1 = 'c4000000-0000-4000-8000-000000000002';
const AGENCY_1 = 'c4000000-0000-4000-8000-000000000003';
const WORKER_1 = 'c4000000-0000-4000-8000-000000000004';
const PROP_1 = 'c4100000-0000-4000-8000-000000000001';

const REQUIRED_TABLES = [
  'saved_report_revisions',
  'report_schedule_revisions',
  'report_export_jobs',
  'report_export_events',
  'report_source_events',
] as const;

function extractTableBlock(sql: string, tableName: string): string {
  const startRe = new RegExp(
    `CREATE\\s+TABLE\\s+IF\\s+NOT\\s+EXISTS\\s+atithi_product_v1\\.${tableName}\\s*\\(`,
    'i'
  );
  const m = startRe.exec(sql);
  assert.ok(m, `Missing CREATE TABLE IF NOT EXISTS atithi_product_v1.${tableName}`);
  let depth = 1;
  let i = m.index + m[0].length;
  while (i < sql.length && depth > 0) {
    const ch = sql[i];
    if (ch === '(') depth += 1;
    else if (ch === ')') depth -= 1;
    i += 1;
  }
  assert.equal(depth, 0, `Unbalanced parentheses in ${tableName}`);
  return sql.slice(m.index, i);
}

test('[V4-09B-SQL-01] Migration 036_v4_09b_reports_exports.sql creates 5 idempotent append-only tables with FORCE RLS, app_runtime SELECT+INSERT only, TRUNCATE triggers, and zero PII', () => {
  assert.equal(fs.existsSync(MIGRATION_PATH), true, `Missing ${MIGRATION_PATH}`);
  const sql = fs.readFileSync(MIGRATION_PATH, 'utf8');
  assert.match(sql, /^\s*BEGIN;/m);
  assert.match(sql, /^\s*COMMIT;\s*$/m);

  assert.equal(
    /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+atithi_product_v1\.deny_row_mutation/i.test(sql),
    false
  );

  const forbiddenColumnRe =
    /\b(phone|mobile|aadhaar|aadhar|pan|gps|latitude|longitude|email|bank_account|ifsc|upi|vpa|raw_payload|secret|address|wallet)\b/i;

  for (const tbl of REQUIRED_TABLES) {
    const block = extractTableBlock(sql, tbl);
    assert.match(block, /PRIMARY\s+KEY\s*\(\s*tenant_id\s*,\s*id\s*\)/i);

    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !/^(CREATE|PRIMARY|CONSTRAINT|FOREIGN|UNIQUE|CHECK|\)|--)/i.test(l));
    for (const line of lines) {
      const colMatch = line.match(/^([a-z][a-z0-9_]*)\s+/i);
      if (!colMatch) continue;
      assert.equal(
        forbiddenColumnRe.test(colMatch[1]),
        false,
        `Forbidden PII/GPS/wallet column '${colMatch[1]}' found in ${tbl}`
      );
    }

    assert.match(
      sql,
      new RegExp(`ALTER\\s+TABLE\\s+atithi_product_v1\\.${tbl}\\s+ENABLE\\s+ROW\\s+LEVEL\\s+SECURITY`, 'i')
    );
    assert.match(
      sql,
      new RegExp(`ALTER\\s+TABLE\\s+atithi_product_v1\\.${tbl}\\s+FORCE\\s+ROW\\s+LEVEL\\s+SECURITY`, 'i')
    );
    assert.match(
      sql,
      new RegExp(
        `CREATE\\s+POLICY\\s+tenant_isolation\\s+ON\\s+atithi_product_v1\\.${tbl}\\s+USING\\s*\\(\\s*tenant_id\\s*=\\s*atithi_product_v1\\.require_tenant_id\\(\\)\\s*\\)\\s+WITH\\s+CHECK\\s*\\(\\s*tenant_id\\s*=\\s*atithi_product_v1\\.require_tenant_id\\(\\)\\s*\\)`,
        'i'
      )
    );
    assert.match(
      sql,
      new RegExp(
        `CREATE\\s+TRIGGER\\s+trg_${tbl}_immutable\\s+BEFORE\\s+UPDATE\\s+OR\\s+DELETE\\s+ON\\s+atithi_product_v1\\.${tbl}\\s+FOR\\s+EACH\\s+ROW\\s+EXECUTE\\s+FUNCTION\\s+atithi_product_v1\\.deny_row_mutation\\(\\)`,
        'i'
      )
    );
    assert.match(
      sql,
      new RegExp(
        `CREATE\\s+TRIGGER\\s+trg_${tbl}_no_truncate\\s+BEFORE\\s+TRUNCATE\\s+ON\\s+atithi_product_v1\\.${tbl}\\s+FOR\\s+EACH\\s+STATEMENT\\s+EXECUTE\\s+FUNCTION\\s+atithi_product_v1\\.deny_row_mutation\\(\\)`,
        'i'
      )
    );
  }

  assert.match(sql, /GRANT\s+SELECT,\s*INSERT\s+ON\s+TABLE[\s\S]*TO\s+app_runtime/i);
  assert.match(sql, /REVOKE\s+UPDATE,\s*DELETE,\s*TRUNCATE\s+ON\s+TABLE[\s\S]*FROM\s+app_runtime/i);

  // P0-1 schema CHECK invariants: cohort_size >= 5, denominator >= 5, 0 <= numerator <= denominator
  assert.equal(/CHECK\s*\(\s*cohort_size\s*>=\s*0\s*\)/i.test(sql), false);
  assert.match(sql, /CHECK\s*\(\s*cohort_size\s*>=\s*5\s*\)/i);
  assert.match(sql, /CHECK\s*\(\s*metric_denominator\s+IS\s+NULL\s+OR\s+metric_denominator\s*>=\s*5\s*\)/i);
  assert.match(sql, /metric_numerator\s*<=\s*metric_denominator/i);
  assert.match(sql, /ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+frozen_csv_body\s+TEXT\s+NULL/i);
});

test('[V4-09B-PRIVACY-01] M3 k>=5 band-only suppression enforces k>=5 floor and never coerces unknown/suppressed to zero', () => {
  assert.equal(REPORT_K_ANONYMITY_MIN, 5);

  // Unknown (null cohort or zero denominator) MUST stay UNKNOWN, NEVER '0%' or 0
  const unknownCohort = bucketCohortCountBand(null, 2);
  assert.equal(unknownCohort.status, 'UNKNOWN');
  assert.equal(unknownCohort.cohortBand.includes('0'), false);

  const unknownDenom = bucketPercentageBand(0, 0, 12);
  assert.equal(unknownDenom.status, 'UNKNOWN');
  assert.equal(unknownDenom.metricBand.includes('0%'), false);

  // Low-N (1..4) MUST be suppressed even if caller tries kMin=1
  const lowN = buildM3BandResult({
    cohortSize: 4,
    metricNumerator: 4,
    metricDenominator: 4,
    amountPaise: 500_000,
  }, 1);
  assert.equal(lowN.status, 'SUPPRESSED_LOW_N');
  assert.equal(lowN.isSuppressed, true);
  assert.equal(lowN.numericValue, null);
  assert.match(lowN.cohortBand, /Suppressed.*Fewer than 5/i);
  assert.match(lowN.metricBand, /Suppressed/i);
  assert.match(lowN.spendBand, /Suppressed/i);
  assert.equal(lowN.cohortBand.includes('k < 5'), false);
  assert.equal(lowN.metricBand.includes('k < 5'), false);
  assert.equal(lowN.spendBand.includes('k < 5'), false);

  // P0-2: denominator < 5 MUST suppress even when cohortSize >= 5 -> (1, 1, 5) and (0, 1, 5)
  const smallDenom1 = bucketPercentageBand(1, 1, 5);
  assert.equal(smallDenom1.status, 'SUPPRESSED_LOW_N');
  assert.notEqual(smallDenom1.metricBand, '95%–100%');
  assert.match(smallDenom1.metricBand, /Suppressed/i);

  const smallDenom0 = bucketPercentageBand(0, 1, 5);
  assert.equal(smallDenom0.status, 'SUPPRESSED_LOW_N');
  assert.equal(smallDenom0.metricBand.includes('0%'), false);
  assert.match(smallDenom0.metricBand, /Suppressed/i);

  const smallDenomBand = buildM3BandResult({
    cohortSize: 5,
    metricNumerator: 1,
    metricDenominator: 1,
    amountPaise: null,
  });
  assert.equal(smallDenomBand.status, 'SUPPRESSED_LOW_N');
  assert.equal(smallDenomBand.isSuppressed, true);
  assert.equal(smallDenomBand.numericValue, null);

  // P0-3: numerator > denominator or negative inputs MUST return UNKNOWN (never clamped to 95%-100%)
  const overNumerator = bucketPercentageBand(9, 3, 5);
  assert.equal(overNumerator.status, 'UNKNOWN');
  assert.notEqual(overNumerator.metricBand, '95%–100%');
  assert.match(overNumerator.metricBand, /Unknown/i);

  const overNumeratorBand = buildM3BandResult({
    cohortSize: 5,
    metricNumerator: 9,
    metricDenominator: 3,
    amountPaise: null,
  });
  assert.equal(overNumeratorBand.status, 'UNKNOWN');
  assert.equal(overNumeratorBand.isKnown, false);
  assert.equal(overNumeratorBand.numericValue, null);

  const negNumerator = bucketPercentageBand(-1, 10, 10);
  assert.equal(negNumerator.status, 'UNKNOWN');

  // Cohort >= 5 AND denominator >= 5 emits clean bands only
  const visible = buildM3BandResult({
    cohortSize: 12,
    metricNumerator: 11,
    metricDenominator: 12,
    amountPaise: 1_500_000,
  });
  assert.equal(visible.status, 'VISIBLE');
  assert.equal(visible.cohortBand, '10–24');
  assert.equal(visible.metricBand, '90%–94%');
  assert.equal(visible.spendBand, '₹10,000–₹49,999');
  assert.equal(visible.numericValue, null);

  // PACK-C Fix 3: NEVER report overall VISIBLE when ratio is UNKNOWN (even if amountPaise is visible!)
  const unknownRatioWithAmount = buildM3BandResult({
    cohortSize: 12,
    metricNumerator: null,
    metricDenominator: null,
    amountPaise: 500_000,
  });
  assert.equal(unknownRatioWithAmount.status, 'UNKNOWN');
  assert.equal(unknownRatioWithAmount.isKnown, false);
  assert.notEqual(unknownRatioWithAmount.status, 'VISIBLE');

  // Ratio SUPPRESSED_LOW_N with visible amountPaise must stay SUPPRESSED_LOW_N
  const suppressedDenomWithAmount = buildM3BandResult({
    cohortSize: 12,
    metricNumerator: 1,
    metricDenominator: 2,
    amountPaise: 500_000,
  });
  assert.equal(suppressedDenomWithAmount.status, 'SUPPRESSED_LOW_N');
  assert.equal(suppressedDenomWithAmount.isSuppressed, true);

  // P1-4: cohortKey PII screening rejects dot-names, emails, and phones both directly and on read
  assert.equal(containsCohortKeyPii('ravi.kumar'), true);
  assert.equal(containsCohortKeyPii('ravi@hotel.in'), true);
  assert.equal(containsCohortKeyPii('9876543210'), true);
  assert.equal(containsCohortKeyPii('HYD_BANQUET_WKND'), false);
  const ownershipUuid = '123e4567-e89b-42d3-a456-426614174000';
  assert.equal(containsCohortKeyPii(`BOM_STEWARD_prop:${ownershipUuid}`), false);
  assert.equal(containsCohortKeyPii(`DEL_KH_agency:${ownershipUuid}`), false);
  assert.equal(containsCohortKeyPii(`BOM_STEWARD_prop:${ownershipUuid}_9876543210`), true);
  assert.equal(containsCohortKeyPii(`BOM_STEWARD_prop:${ownershipUuid}-ravi.kumar`), true);
  assert.equal(containsCohortKeyPii('BOM_STEWARD_prop:not-a-uuid-9876543210'), true);

  const sanitized = sanitizeReportObservations([
    {
      bucketKey: 'HYD_BANQUET_SMALL',
      metricDate: '2026-12-20',
      cityCode: 'HYD',
      roleTag: 'STEWARD',
      cohortSize: 3,
      metricNumerator: 3,
      metricDenominator: 3,
      amountPaise: 100_000,
    },
    {
      bucketKey: 'BLR_UNKNOWN',
      metricDate: '2026-12-20',
      cityCode: 'BLR',
      roleTag: 'CHEF',
      cohortSize: null,
      metricNumerator: null,
      metricDenominator: 0,
      amountPaise: null,
    },
    {
      bucketKey: 'BOM_LARGE',
      metricDate: '2026-12-20',
      cityCode: 'BOM',
      roleTag: 'BANQUET_SERVER',
      cohortSize: 28,
      metricNumerator: 27,
      metricDenominator: 28,
      amountPaise: 8_000_000,
    },
    {
      bucketKey: 'ravi.kumar',
      metricDate: '2026-12-20',
      cityCode: 'HYD',
      roleTag: 'STEWARD',
      cohortSize: 12,
      metricNumerator: 10,
      metricDenominator: 12,
      amountPaise: 200_000,
    },
  ]);

  assert.equal(sanitized.kMin, 5);
  assert.equal(sanitized.suppressedBucketCount, 2);
  assert.equal(sanitized.unknownBucketCount, 1);
  assert.equal(sanitized.buckets.length, 4);
  assert.equal(sanitized.buckets[3].bucketKey, 'REDACTED_COHORT_KEY');
  assert.equal(sanitized.buckets[3].status, 'SUPPRESSED_LOW_N');
});

test('[V4-09B-CSV-01] papaparse escapeFormulae + multiline pre-escaping neutralizes CSV formula injection (including =\\nfoo, =\\rfoo, +\\n, -\\n, @\\n, |) and blocks raw PII', () => {
  const custom = generateSafeCustomCsvRows([
    {
      a: '=CMD("calc")',
      b: '+SUM(A1:A2)',
      c: '-1+2',
      d: '@IMPORTXML()',
      e: ' =HYPERLINK("bad")',
      f: '\t=1+1',
      g: '=\nfoo',
      h: '=\rfoo',
      i: '+\nfoo',
      j: '-\nfoo',
      k: '@\nfoo',
      l: '|calc',
      m: ' \r\n=CMD("x")',
      n: 'safe=\nfoo',
      o: 'hello\n=CMD("y")',
    },
  ]);

  assert.equal(custom.rowCount, 1);
  // Every formula cell is escaped (starts with `'`, never bare `=`, `+`, `-`, `@`, `|`)
  assert.match(custom.csv, /'=CMD/);
  assert.match(custom.csv, /'\+SUM/);
  assert.match(custom.csv, /'-1\+2/);
  assert.match(custom.csv, /'@IMPORTXML/);
  assert.match(custom.csv, /'=HYPERLINK/);
  assert.match(custom.csv, /'=1\+1/);
  assert.match(custom.csv, /'=\nfoo/);
  assert.match(custom.csv, /'=\rfoo/);
  assert.match(custom.csv, /'\+\nfoo/);
  assert.match(custom.csv, /'-\nfoo/);
  assert.match(custom.csv, /'@\nfoo/);
  assert.match(custom.csv, /'\|calc/);
  assert.match(custom.csv, /'safe=\nfoo/);
  assert.match(custom.csv, /'hello\n'=CMD/);

  // Direct cell sanitizer check for =\nfoo and =\rfoo (papaparse@5.7.2 bypass regression)
  assert.equal(sanitizeCsvCellString('=\nfoo'), "'=\nfoo");
  assert.equal(sanitizeCsvCellString('=\rfoo'), "'=\rfoo");

  // PII / GPS rejected
  assert.throws(
    () =>
      generateSafeReportCsv({
        reportKey: 'admin.reports.fill-rate',
        surface: 'ADMIN',
        buckets: [
          {
            bucketKey: 'BAD_BUCKET',
            metricDate: '2026-12-20',
            cityCode: 'HYD',
            roleTag: '9876543210',
            status: 'VISIBLE',
            cohortBand: '10–24',
            metricBand: '95%–100%',
            spendBand: '₹10,000–₹49,999',
            isKnown: true,
            isSuppressed: false,
          },
        ],
        suppressedBucketCount: 0,
        unknownBucketCount: 0,
      }),
    /CSV_CELL_CONTAINS_FORBIDDEN_PII_OR_GPS/
  );
});

// ---------------------------------------------------------------------------
// Offline Ephemeral HTTP Server + In-Memory QueryablePool Stub
// ---------------------------------------------------------------------------
const fakePoolJobsByPool = new WeakMap<QueryablePool, Array<Record<string, unknown>>>();

function createFakeReportPool(roleRow = { rolsuper: false, rolbypassrls: false }): QueryablePool {
  const revisions: Array<Record<string, unknown>> = [];
  const schedules: Array<Record<string, unknown>> = [];
  const jobs: Array<Record<string, unknown>> = [];
  const exportEvents: Array<Record<string, unknown>> = [];
  const sourceEvents: Array<Record<string, unknown>> = [
    {
      id: 'c4900000-0000-4000-8000-000000000001',
      tenant_id: TENANT_A,
      source_domain: 'FILL_RATE',
      surface: 'ADMIN',
      metric_date: '2026-12-25',
      city_code: 'HYD',
      role_tag: 'BANQUET_SERVER',
      bucket_cohort_key: 'HYD_BANQUET_WKND',
      cohort_size: 16,
      metric_numerator: '15',
      metric_denominator: '16',
      amount_paise: '3200000',
      created_at: '2026-12-25T10:00:00.000Z',
    },
    {
      id: 'c4900000-0000-4000-8000-000000000002',
      tenant_id: TENANT_A,
      source_domain: 'FILL_RATE',
      surface: 'ADMIN',
      metric_date: '2026-12-25',
      city_code: 'BLR',
      role_tag: 'CAPTAIN',
      bucket_cohort_key: 'BLR_CAPTAIN_MICRO',
      cohort_size: 2,
      metric_numerator: '2',
      metric_denominator: '2',
      amount_paise: '450000',
      created_at: '2026-12-25T09:00:00.000Z',
    },
    {
      id: 'c4900000-0000-4000-8000-000000000003',
      tenant_id: TENANT_A,
      source_domain: 'SPEND',
      surface: 'BUYER',
      metric_date: '2026-12-26',
      city_code: 'BOM',
      role_tag: 'STEWARD',
      bucket_cohort_key: 'BOM_STEWARD_prop:c4100000-0000-4000-8000-000000000001',
      cohort_size: 9,
      metric_numerator: '9',
      metric_denominator: '9',
      amount_paise: '6800000',
      created_at: '2026-12-26T10:00:00.000Z',
    },
    {
      id: 'c4900000-0000-4000-8000-000000000004',
      tenant_id: TENANT_A,
      source_domain: 'RELIABILITY_VARIANCE',
      surface: 'AGENCY',
      metric_date: '2026-12-27',
      city_code: 'DEL',
      role_tag: 'KITCHEN_HELPER',
      bucket_cohort_key: 'DEL_KH_agency:c4000000-0000-4000-8000-000000000003',
      cohort_size: 11,
      metric_numerator: '10',
      metric_denominator: '11',
      amount_paise: '1900000',
      created_at: '2026-12-27T10:00:00.000Z',
    },
  ];

  let seq = 10;
  const nextUuid = () => {
    seq += 1;
    return `c4800000-0000-4000-8000-${String(seq).padStart(12, '0')}`;
  };

  const runQuery = async (text: string, values: unknown[] = []) => {
    const normalized = text.replace(/\s+/g, ' ').trim();
    if (/^(BEGIN|COMMIT|ROLLBACK|SET LOCAL|SELECT set_config|SELECT pg_advisory_xact_lock)/i.test(normalized)) {
      return { rows: [], rowCount: 0 };
    }
    if (/FROM pg_roles/i.test(normalized)) {
      return { rows: [roleRow], rowCount: 1 };
    }
    if (/SELECT bucket_cohort_key.*FROM atithi_product_v1\.report_source_events/i.test(normalized)) {
      const [tenantId, domain, surface, , cityCode] = values as [
        string,
        string,
        string,
        number,
        string | null,
      ];
      const limitMatch = /\bLIMIT\s+(\d+)\b/i.exec(normalized);
      const limitNum = limitMatch ? Number(limitMatch[1]) : 500;
      const matched = sourceEvents
        .filter(
          (r) =>
            r.tenant_id === tenantId &&
            r.source_domain === domain &&
            r.surface === surface &&
            (!cityCode || r.city_code === cityCode)
        )
        .slice(0, limitNum);
      return { rows: matched, rowCount: matched.length };
    }
    if (/INSERT INTO atithi_product_v1\.report_source_events/i.test(normalized)) {
      const [
        tenantId,
        domain,
        surface,
        metricDate,
        cityCode,
        roleTag,
        bucketKey,
        cohortSize,
        num,
        den,
        amountPaise,
        _actor,
        idemKey,
      ] = values;
      const dup = sourceEvents.find(
        (r) => r.tenant_id === tenantId && r.source_domain === domain && r.idempotency_key === idemKey
      );
      if (dup) throw Object.assign(new Error('dup'), { code: '23505' });
      const row = {
        id: nextUuid(),
        tenant_id: tenantId,
        source_domain: domain,
        surface,
        metric_date: metricDate,
        city_code: cityCode,
        role_tag: roleTag,
        bucket_cohort_key: bucketKey,
        cohort_size: cohortSize,
        metric_numerator: num === null ? null : String(num),
        metric_denominator: den === null ? null : String(den),
        amount_paise: amountPaise === null ? null : String(amountPaise),
        idempotency_key: idemKey,
        created_at: new Date().toISOString(),
      };
      sourceEvents.push(row);
      return { rows: [{ id: row.id, created_at: row.created_at }], rowCount: 1 };
    }
    if (/COALESCE\(MAX\(revision_no\), 0\) \+ 1 AS next_rev FROM atithi_product_v1\.saved_report_revisions/i.test(normalized)) {
      const [tenantId, reportKey, userId] = values;
      const maxRev = revisions
        .filter(
          (r) =>
            r.tenant_id === tenantId &&
            r.report_key === reportKey &&
            r.created_by_user_id === userId
        )
        .reduce((acc, r) => Math.max(acc, Number(r.revision_no)), 0);
      return { rows: [{ next_rev: maxRev + 1 }], rowCount: 1 };
    }
    if (/INSERT INTO atithi_product_v1\.saved_report_revisions/i.test(normalized)) {
      const [tenantId, reportKey, surface, revNo, title, winDays, kMin, filterJson, userId, idemKey] =
        values;
      const dup = revisions.find(
        (r) => r.tenant_id === tenantId && r.created_by_user_id === userId && r.idempotency_key === idemKey
      );
      if (dup) throw Object.assign(new Error('dup'), { code: '23505' });
      const row = {
        id: nextUuid(),
        tenant_id: tenantId,
        report_key: reportKey,
        surface,
        revision_no: revNo,
        title,
        scope_role: surface,
        window_days: winDays,
        k_anonymity_min: kMin,
        suppression_mode: 'BAND_ONLY',
        filter_summary: JSON.parse(String(filterJson)),
        created_by_user_id: userId,
        idempotency_key: idemKey,
        created_at: new Date().toISOString(),
      };
      revisions.unshift(row);
      return {
        rows: [{ id: row.id, revision_no: row.revision_no, created_at: row.created_at }],
        rowCount: 1,
      };
    }
    if (/FROM atithi_product_v1\.saved_report_revisions/i.test(normalized)) {
      const [tenantId, surface, reportKeyFilter] = values;
      const rows = revisions.filter(
        (r) =>
          r.tenant_id === tenantId &&
          r.surface === surface &&
          (!reportKeyFilter || r.report_key === reportKeyFilter)
      );
      return { rows, rowCount: rows.length };
    }
    if (/COALESCE\(MAX\(revision_no\), 0\) \+ 1 AS next_rev, MIN\(created_by_user_id::text\) AS owner_user_id FROM atithi_product_v1\.report_schedule_revisions/i.test(normalized)) {
      const [tenantId, scheduleRef] = values;
      const scoped = schedules.filter((r) => r.tenant_id === tenantId && r.schedule_ref === scheduleRef);
      const maxRev = scoped.reduce((acc, r) => Math.max(acc, Number(r.revision_no)), 0);
      const owner = scoped.map(r => String(r.created_by_user_id)).sort()[0] ?? null;
      return { rows: [{ next_rev: maxRev + 1, owner_user_id: owner }], rowCount: 1 };
    }
    if (/INSERT INTO atithi_product_v1\.report_schedule_revisions/i.test(normalized)) {
      const [tenantId, scheduleRef, reportKey, surface, cadence, format, winDays, isActive, revNo, userId, idemKey] =
        values;
      const row = {
        id: nextUuid(),
        tenant_id: tenantId,
        schedule_ref: scheduleRef,
        report_key: reportKey,
        surface,
        cadence,
        export_format: format,
        window_days: winDays,
        k_anonymity_min: 5,
        is_active: isActive,
        revision_no: revNo,
        created_by_user_id: userId,
        idempotency_key: idemKey,
        created_at: new Date().toISOString(),
      };
      schedules.unshift(row);
      return {
        rows: [{ id: row.id, revision_no: row.revision_no, created_at: row.created_at }],
        rowCount: 1,
      };
    }
    if (/FROM atithi_product_v1\.report_schedule_revisions/i.test(normalized)) {
      const [tenantId, surface] = values;
      const rows = schedules.filter((r) => r.tenant_id === tenantId && r.surface === surface);
      return { rows, rowCount: rows.length };
    }
    if (/INSERT INTO atithi_product_v1\.report_export_jobs/i.test(normalized)) {
      const [
        tenantId,
        exportRef,
        reportKey,
        surface,
        exportFormat,
        winDays,
        rowCount,
        suppCount,
        unkCount,
        digest,
        frozenCsvBody,
        reqBy,
        reqRole,
        idemKey,
      ] = values;
      const row = {
        id: nextUuid(),
        tenant_id: tenantId,
        export_ref: exportRef,
        report_key: reportKey,
        surface,
        export_format: exportFormat,
        window_days: winDays,
        k_anonymity_min: 5,
        suppression_mode: 'BAND_ONLY',
        row_count: rowCount,
        suppressed_bucket_count: suppCount,
        unknown_bucket_count: unkCount,
        digest_sha256: digest,
        frozen_csv_body: frozenCsvBody,
        requested_by_user_id: reqBy,
        requested_by_role: reqRole,
        idempotency_key: idemKey,
        created_at: new Date().toISOString(),
      };
      jobs.unshift(row);
      return { rows: [{ id: row.id, created_at: row.created_at }], rowCount: 1 };
    }
    if (/INSERT INTO atithi_product_v1\.report_export_events/i.test(normalized)) {
      const [tenantId, jobId, exportRef, actorId, actorRole, noteSafe, idemKey] = values;
      const kind = /'DOWNLOADED'/i.test(normalized) ? 'DOWNLOADED' : 'GENERATED';
      exportEvents.push({
        id: nextUuid(),
        tenant_id: tenantId,
        export_job_id: jobId,
        export_ref: exportRef,
        event_kind: kind,
        actor_user_id: actorId,
        actor_role: actorRole,
        note_safe: noteSafe,
        idempotency_key: idemKey,
        created_at: new Date().toISOString(),
      });
      return { rows: [], rowCount: 1 };
    }
    if (/FROM atithi_product_v1\.report_export_jobs WHERE tenant_id = \$1::uuid AND id = \$2::uuid/i.test(normalized)) {
      const [tenantId, id] = values;
      const matched = jobs
        .filter((r) => r.tenant_id === tenantId && r.id === id)
        .map((r) => {
          const genEvt = [...exportEvents]
            .reverse()
            .find((e) => e.tenant_id === tenantId && e.export_job_id === r.id && e.event_kind === 'GENERATED');
          return { ...r, generated_note: (genEvt?.note_safe as string | undefined) ?? null };
        });
      return { rows: matched, rowCount: matched.length };
    }
    if (/FROM atithi_product_v1\.report_export_jobs/i.test(normalized)) {
      const [tenantId, surface] = values;
      const matched = jobs.filter((r) => r.tenant_id === tenantId && r.surface === surface);
      return { rows: matched, rowCount: matched.length };
    }
    throw new Error(`Unhandled SQL in stub: ${normalized}`);
  };

  const pool: QueryablePool = {
    async query(text: string, values?: unknown[]) {
      return runQuery(text, values) as never;
    },
    async connect() {
      return {
        async query(text: string, values?: unknown[]) {
          return runQuery(text, values);
        },
        release() {},
      } as never;
    },
    async end() {},
  };
  fakePoolJobsByPool.set(pool, jobs);
  return pool;
}

async function createBearerSession(ctx: ProductApiContext, role: ProductRole, userId: string): Promise<string> {
  const jti = crypto.randomUUID();
  const nowSec = Math.floor(Date.now() / 1000);
  const expiresAt = new Date((nowSec + 3600) * 1000).toISOString();
  const token = signProductSessionToken(
    {
      sub: userId,
      tenantId: TENANT_A,
      role,
      aud: PRODUCT_TOKEN_AUDIENCE,
      typ: PRODUCT_TOKEN_TYPE,
      jti,
      iat: nowSec,
      exp: nowSec + 3600,
    },
    TEST_PRODUCT_SECRET
  );
  await ctx.repository.createSession({
    tenantId: TENANT_A,
    jti,
    userId,
    tokenHash: hashToken(token),
    audience: PRODUCT_TOKEN_AUDIENCE,
    expiresAt,
    revokedAt: null,
    createdAt: new Date(nowSec * 1000).toISOString(),
  });
  return token;
}

function createHarness(pool: QueryablePool | null) {
  const repository = createInMemoryProductRepository({
    seedUsers: [
      {
        tenantId: TENANT_A,
        id: ADMIN_1,
        email: 'admin.r@example.test',
        role: 'ADMIN',
        displayName: 'Admin Reports',
        propertyId: null,
        passwordHash: hashPassword('Reports!123'),
      },
      {
        tenantId: TENANT_A,
        id: BUYER_1,
        email: 'buyer.r@example.test',
        role: 'BUYER',
        displayName: 'Buyer Reports',
        propertyId: PROP_1,
        passwordHash: hashPassword('Reports!123'),
      },
      {
        tenantId: TENANT_A,
        id: AGENCY_1,
        email: 'agency.r@example.test',
        role: 'AGENCY',
        displayName: 'Agency Reports',
        propertyId: null,
        passwordHash: hashPassword('Reports!123'),
      },
      {
        tenantId: TENANT_A,
        id: WORKER_1,
        email: 'worker.r@example.test',
        role: 'WORKER',
        displayName: 'Worker Blocked',
        propertyId: null,
        passwordHash: hashPassword('Reports!123'),
      },
    ],
  });

  const productApiCtx: ProductApiContext = {
    nodeEnv: 'test',
    productSessionSecret: TEST_PRODUCT_SECRET,
    qrSigningSecret: 'v4-09b-reports-qr-secret-0123456789abcdef012',
    repository,
    allowedOrigins: new Set<string>(),
    nowMs: () => Date.now(),
    rateLimitState: new Map(),
    rateLimitMaxEntries: 100,
    globalLoginTimestamps: [],
    globalLoginRateLimitMax: 100,
  };

  const server = http.createServer((req, res) => {
    void handleV4ReportsExportsRequest(req, res, { pool, productApiCtx }).then((handled) => {
      if (!handled) {
        res.writeHead(404);
        res.end();
      }
    });
  });

  return { server, productApiCtx };
}

test('[V4-09B-HTTP-01] Enforces 401 unauthenticated, 403 WORKER ban & cross-surface lock, 503 DB_UNAVAILABLE / DB_ROLE_UNSAFE, and 14 catalog IDs', async () => {
  assert.equal(V4_REPORTS_CATALOG.length, 14);
  assert.equal(V4_REPORTS_CATALOG.filter((c) => c.surface === 'ADMIN').length, 5);
  assert.equal(V4_REPORTS_CATALOG.filter((c) => c.surface === 'BUYER').length, 7);
  assert.equal(V4_REPORTS_CATALOG.filter((c) => c.surface === 'AGENCY').length, 2);

  // 1) pool: null -> 503 DB_UNAVAILABLE
  {
    const { server, productApiCtx } = createHarness(null);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    try {
      const unauth = await fetch(`http://127.0.0.1:${port}/api/v1/reports-exports/catalog`);
      assert.equal(unauth.status, 401);

      const adminToken = await createBearerSession(productApiCtx, 'ADMIN', ADMIN_1);
      const workerToken = await createBearerSession(productApiCtx, 'WORKER', WORKER_1);

      const workerDenied = await fetch(`http://127.0.0.1:${port}/api/v1/reports-exports/catalog`, {
        headers: { Authorization: `Bearer ${workerToken}` },
      });
      assert.equal(workerDenied.status, 403);

      const dbDown = await fetch(
        `http://127.0.0.1:${port}/api/v1/reports-exports/analytics?reportKey=admin.reports.fill-rate`,
        { headers: { Authorization: `Bearer ${adminToken}` } }
      );
      assert.equal(dbDown.status, 503);
      const body = (await dbDown.json()) as { code: string };
      assert.equal(body.code, 'DB_UNAVAILABLE');
    } finally {
      await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
    }
  }

  // 2) Superuser role -> 503 DB_ROLE_UNSAFE
  {
    const unsafePool = createFakeReportPool({ rolsuper: true, rolbypassrls: false });
    clearReportsExportsRestrictedDbRoleCacheForPool(unsafePool);
    const { server, productApiCtx } = createHarness(unsafePool);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    try {
      const adminToken = await createBearerSession(productApiCtx, 'ADMIN', ADMIN_1);
      const res = await fetch(
        `http://127.0.0.1:${port}/api/v1/reports-exports/analytics?reportKey=admin.reports.fill-rate`,
        { headers: { Authorization: `Bearer ${adminToken}` } }
      );
      assert.equal(res.status, 503);
      const body = (await res.json()) as { code: string };
      assert.equal(body.code, 'DB_ROLE_UNSAFE');
    } finally {
      await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
    }
  }
});

test('[V4-09B-HTTP-02] Enforces cross-surface RBAC, max 90d window, keyset 25/100, M3 k>=5 analytics, revisions, schedules & CSV download', async () => {
  const pool = createFakeReportPool();
  clearReportsExportsRestrictedDbRoleCacheForPool(pool);
  const { server, productApiCtx } = createHarness(pool);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;

  try {
    const adminToken = await createBearerSession(productApiCtx, 'ADMIN', ADMIN_1);
    const buyerToken = await createBearerSession(productApiCtx, 'BUYER', BUYER_1);
    const agencyToken = await createBearerSession(productApiCtx, 'AGENCY', AGENCY_1);

    // Cross-surface denial: BUYER cannot fetch ADMIN or AGENCY reports
    const buyerAdminRes = await fetch(
      `http://127.0.0.1:${port}/api/v1/reports-exports/analytics?reportKey=admin.reports.fill-rate`,
      { headers: { Authorization: `Bearer ${buyerToken}` } }
    );
    assert.equal(buyerAdminRes.status, 403);

    const agencyBuyerRes = await fetch(
      `http://127.0.0.1:${port}/api/v1/reports-exports/analytics?reportKey=buyer.analytics.spend`,
      { headers: { Authorization: `Bearer ${agencyToken}` } }
    );
    assert.equal(agencyBuyerRes.status, 403);

    // Window > 90 rejected (400)
    const badWindow = await fetch(
      `http://127.0.0.1:${port}/api/v1/reports-exports/analytics?reportKey=admin.reports.fill-rate&windowDays=91`,
      { headers: { Authorization: `Bearer ${adminToken}` } }
    );
    assert.equal(badWindow.status, 400);

    // ADMIN analytics enforces M3 k>=5 band-only suppression (BLR n=2 suppressed, HYD n=16 visible)
    const adminAnalytics = await fetch(
      `http://127.0.0.1:${port}/api/v1/reports-exports/analytics?reportKey=admin.reports.fill-rate&windowDays=30`,
      { headers: { Authorization: `Bearer ${adminToken}` } }
    );
    assert.equal(adminAnalytics.status, 200);
    const analyticsBody = (await adminAnalytics.json()) as Record<string, unknown> & {
      kMin: number;
      suppressionMode: string;
      unknownIsNotZero: boolean;
      truncated: boolean;
      buckets: Array<{ cityCode: string; status: string; cohortBand: string; metricBand: string }>;
    };
    assert.equal(analyticsBody.kMin, 5);
    assert.equal(analyticsBody.suppressionMode, 'BAND_ONLY');
    assert.equal(analyticsBody.unknownIsNotZero, true);
    assert.equal(analyticsBody.truncated, false);
    // PACK-C Fix 4: raw suppressedBucketCount / unknownBucketCount omitted to prevent differencing leaks
    assert.equal('suppressedBucketCount' in analyticsBody, false);
    assert.equal('unknownBucketCount' in analyticsBody, false);
    const blr = analyticsBody.buckets.find((b) => b.cityCode === 'BLR');
    assert.ok(blr);
    assert.equal(blr.status, 'SUPPRESSED_LOW_N');
    assert.match(blr.cohortBand, /Suppressed.*Fewer than 5/i);

    // Keyset limit clamped to 100 & default 25
    const jobsDefault = await fetch(`http://127.0.0.1:${port}/api/v1/reports-exports/jobs`, {
      headers: { Authorization: `Bearer ${buyerToken}` },
    });
    assert.equal(jobsDefault.status, 200);
    const jdBody = (await jobsDefault.json()) as { limit: number };
    assert.equal(jdBody.limit, 25);

    const jobsClamp = await fetch(
      `http://127.0.0.1:${port}/api/v1/reports-exports/jobs?limit=999`,
      { headers: { Authorization: `Bearer ${buyerToken}` } }
    );
    assert.equal(jobsClamp.status, 200);
    const jcBody = (await jobsClamp.json()) as { limit: number };
    assert.equal(jcBody.limit, 100);

    // Create revision, schedule & export job + download CSV for BUYER
    const revCreate = await fetch(`http://127.0.0.1:${port}/api/v1/reports-exports/revisions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${buyerToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        reportKey: 'buyer.analytics.spend',
        title: 'Q4 Mumbai Spend Review',
        windowDays: 30,
        cityFilter: 'BOM',
        idempotencyKey: 'rev-buyer-spend-1',
      }),
    });
    assert.equal(revCreate.status, 201);

    const schCreate = await fetch(`http://127.0.0.1:${port}/api/v1/reports-exports/schedules`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${buyerToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        scheduleRef: 'RPT-SCH-BUYER01',
        reportKey: 'buyer.analytics.exports',
        cadence: 'WEEKLY',
        exportFormat: 'CSV',
        windowDays: 30,
        idempotencyKey: 'sch-buyer-1',
      }),
    });
    assert.equal(schCreate.status, 201);

    const jobCreate = await fetch(`http://127.0.0.1:${port}/api/v1/reports-exports/jobs`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${buyerToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        exportRef: 'RPT-EXP-BUYER01',
        reportKey: 'buyer.analytics.spend',
        exportFormat: 'CSV',
        windowDays: 30,
        idempotencyKey: 'exp-buyer-1',
      }),
    });
    assert.equal(jobCreate.status, 201);
    const jobBody = (await jobCreate.json()) as {
      truncated: boolean;
      job: Record<string, unknown> & {
        id: string;
        digestSha256: string;
        kAnonymityMin: number;
        truncated: boolean;
      };
      csvPreview: string;
    };
    assert.equal(jobBody.truncated, false);
    assert.equal(jobBody.job.truncated, false);
    assert.equal(jobBody.job.kAnonymityMin, 5);
    assert.equal('suppressedBucketCount' in jobBody.job, false);
    assert.equal('unknownBucketCount' in jobBody.job, false);
    assert.match(jobBody.job.digestSha256, /^[0-9a-f]{64}$/);
    assert.match(jobBody.csvPreview, /buyer\.analytics\.spend/);

    // Download CSV stream cleanly
    const csvDownload = await fetch(
      `http://127.0.0.1:${port}/api/v1/reports-exports/download?jobId=${jobBody.job.id}`,
      { headers: { Authorization: `Bearer ${buyerToken}` } }
    );
    assert.equal(csvDownload.status, 200);
    assert.equal(csvDownload.headers.get('x-report-truncated'), 'false');
    assert.match(csvDownload.headers.get('content-type') ?? '', /text\/csv/i);
    const csvText = await csvDownload.text();
    assert.match(csvText, /BOM/);

    // AGENCY cannot download BUYER's job
    const crossDownload = await fetch(
      `http://127.0.0.1:${port}/api/v1/reports-exports/download?jobId=${jobBody.job.id}`,
      { headers: { Authorization: `Bearer ${agencyToken}` } }
    );
    assert.equal(crossDownload.status, 403);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  }
});

test('[V4-09B-HTTP-03] POST /source-events rejects cohortSize=3, denominator<5, numerator>denominator, and dot-name/PII bucketCohortKey, and sets truncated=true past LIMIT 200/500', async () => {
  const pool = createFakeReportPool();
  clearReportsExportsRestrictedDbRoleCacheForPool(pool);
  const { server, productApiCtx } = createHarness(pool);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;

  try {
    const adminToken = await createBearerSession(productApiCtx, 'ADMIN', ADMIN_1);
    const postSourceEvent = (body: Record<string, unknown>) =>
      fetch(`http://127.0.0.1:${port}/api/v1/reports-exports/source-events`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });

    // 1. P0-1: cohortSize = 3 rejected (400)
    const lowCohortRes = await postSourceEvent({
      sourceDomain: 'ATTENDANCE_SLA',
      surface: 'ADMIN',
      metricDate: '2026-12-27',
      cityCode: 'HYD',
      roleTag: 'STEWARD',
      bucketCohortKey: 'HYD_STEWARD_K3',
      cohortSize: 3,
      metricNumerator: 3,
      metricDenominator: 5,
      idempotencyKey: 'src-k3-fail',
    });
    assert.equal(lowCohortRes.status, 400);

    // 2. P0-1: metricDenominator < 5 rejected (400)
    const lowDenomRes = await postSourceEvent({
      sourceDomain: 'ATTENDANCE_SLA',
      surface: 'ADMIN',
      metricDate: '2026-12-27',
      cityCode: 'HYD',
      roleTag: 'STEWARD',
      bucketCohortKey: 'HYD_STEWARD_DEN3',
      cohortSize: 5,
      metricNumerator: 1,
      metricDenominator: 3,
      idempotencyKey: 'src-den3-fail',
    });
    assert.equal(lowDenomRes.status, 400);

    // 3. P0-3: numerator > denominator rejected (400)
    const badNumRes = await postSourceEvent({
      sourceDomain: 'ATTENDANCE_SLA',
      surface: 'ADMIN',
      metricDate: '2026-12-27',
      cityCode: 'HYD',
      roleTag: 'STEWARD',
      bucketCohortKey: 'HYD_STEWARD_NGTD',
      cohortSize: 5,
      metricNumerator: 9,
      metricDenominator: 5,
      idempotencyKey: 'src-ngtd-fail',
    });
    assert.equal(badNumRes.status, 400);

    // 4. P1-4: dot-name PII (`ravi.kumar`) rejected BEFORE persistence
    const dotNameRes = await postSourceEvent({
      sourceDomain: 'ATTENDANCE_SLA',
      surface: 'ADMIN',
      metricDate: '2026-12-27',
      cityCode: 'HYD',
      roleTag: 'STEWARD',
      bucketCohortKey: 'ravi.kumar',
      cohortSize: 8,
      metricNumerator: 7,
      metricDenominator: 8,
      idempotencyKey: 'src-dotname-fail',
    });
    assert.equal(dotNameRes.status, 400);
    const dotErr = (await dotNameRes.json()) as { code: string };
    assert.equal(dotErr.code, 'NOTES_CONTAIN_PII');

    // 5. P1-2: seed 502 valid cohorts under ATTENDANCE_SLA -> GET /analytics caps at 200 & POST /jobs caps at 500 with truncated=true
    for (let idx = 1; idx <= EXPORT_MAX_ROWS + 2; idx += 1) {
      const okRes = await postSourceEvent({
        sourceDomain: 'ATTENDANCE_SLA',
        surface: 'ADMIN',
        metricDate: '2026-12-27',
        cityCode: 'HYD',
        roleTag: 'STEWARD',
        bucketCohortKey: `HYD_COHORT_${idx}`,
        cohortSize: 6,
        metricNumerator: 5,
        metricDenominator: 6,
        amountPaise: 500_000,
        idempotencyKey: `src-trunc-${idx}`,
      });
      assert.equal(okRes.status, 201);
    }

    const truncAnalytics = await fetch(
      `http://127.0.0.1:${port}/api/v1/reports-exports/analytics?reportKey=admin.reports.attendance-sla&windowDays=30`,
      { headers: { Authorization: `Bearer ${adminToken}` } }
    );
    assert.equal(truncAnalytics.status, 200);
    const taBody = (await truncAnalytics.json()) as { truncated: boolean; buckets: unknown[] };
    assert.equal(taBody.buckets.length, ANALYTICS_MAX_ROWS);
    assert.equal(taBody.truncated, true);

    const truncJob = await fetch(`http://127.0.0.1:${port}/api/v1/reports-exports/jobs`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        exportRef: 'RPT-EXP-TRUNC1',
        reportKey: 'admin.reports.attendance-sla',
        exportFormat: 'CSV',
        windowDays: 30,
        idempotencyKey: 'exp-trunc-1',
      }),
    });
    assert.equal(truncJob.status, 201);
    const tjBody = (await truncJob.json()) as {
      truncated: boolean;
      job: { id: string; rowCount: number; truncated: boolean };
    };
    assert.equal(tjBody.job.rowCount, EXPORT_MAX_ROWS);
    assert.equal(tjBody.truncated, true);
    assert.equal(tjBody.job.truncated, true);

    const truncDl = await fetch(
      `http://127.0.0.1:${port}/api/v1/reports-exports/download?jobId=${tjBody.job.id}`,
      { headers: { Authorization: `Bearer ${adminToken}` } }
    );
    assert.equal(truncDl.status, 200);
    assert.equal(truncDl.headers.get('x-report-truncated'), 'true');
  } finally {
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  }
});

test('[V4-09B-HTTP-04] Pack-C/C4 hardening: omits exact cohortSize & bucket counts, freezes export artifact across later inserts, rejects mismatched ?cityCode= with 400 CITY_SCOPE_MISMATCH, and returns 409 DIGEST_MISMATCH on tampered frozen body', async () => {
  const pool = createFakeReportPool();
  clearReportsExportsRestrictedDbRoleCacheForPool(pool);
  const { server, productApiCtx } = createHarness(pool);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;

  try {
    const adminToken = await createBearerSession(productApiCtx, 'ADMIN', ADMIN_1);

    // 1. POST /source-events MUST NOT echo exact cohortSize (returns banded cohortBand instead)
    const srcHydRes = await fetch(`http://127.0.0.1:${port}/api/v1/reports-exports/source-events`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        sourceDomain: 'FILL_RATE',
        surface: 'ADMIN',
        metricDate: '2026-12-27',
        cityCode: 'HYD',
        roleTag: 'STEWARD',
        bucketCohortKey: 'HYD_FILL_UNKNOWN_RATIO',
        cohortSize: 17,
        metricNumerator: null,
        metricDenominator: null,
        amountPaise: 500_000,
        idempotencyKey: 'src-packc-hyd-1',
      }),
    });
    assert.equal(srcHydRes.status, 201);
    const srcHydBody = (await srcHydRes.json()) as { sourceEvent: Record<string, unknown> };
    assert.equal('cohortSize' in srcHydBody.sourceEvent, false);
    assert.equal(srcHydBody.sourceEvent.cohortBand, '10–24');

    // Seed a second city (BLR) under same domain so city_code download filtering is exercised cleanly
    const srcBlrRes = await fetch(`http://127.0.0.1:${port}/api/v1/reports-exports/source-events`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        sourceDomain: 'FILL_RATE',
        surface: 'ADMIN',
        metricDate: '2026-12-27',
        cityCode: 'BLR',
        roleTag: 'CAPTAIN',
        bucketCohortKey: 'BLR_FILL_VISIBLE',
        cohortSize: 12,
        metricNumerator: 11,
        metricDenominator: 12,
        amountPaise: 700_000,
        idempotencyKey: 'src-packc-blr-1',
      }),
    });
    assert.equal(srcBlrRes.status, 201);

    // 2. Verify GET /analytics keeps overall status UNKNOWN when ratio is null even though amountPaise is present
    const unknownAnalytics = await fetch(
      `http://127.0.0.1:${port}/api/v1/reports-exports/analytics?reportKey=admin.reports.fill-rate&windowDays=30`,
      { headers: { Authorization: `Bearer ${adminToken}` } }
    );
    assert.equal(unknownAnalytics.status, 200);
    const uaBody = (await unknownAnalytics.json()) as Record<string, unknown> & {
      buckets: Array<{ bucketKey: string; status: string; spendBand: string; metricBand: string }>;
    };
    assert.equal('suppressedBucketCount' in uaBody, false);
    assert.equal('unknownBucketCount' in uaBody, false);
    const unkBucket = uaBody.buckets.find((b) => b.bucketKey === 'HYD_FILL_UNKNOWN_RATIO');
    assert.ok(unkBucket, 'Expected seeded HYD_FILL_UNKNOWN_RATIO bucket');
    assert.equal(unkBucket.status, 'UNKNOWN');
    assert.equal(unkBucket.metricBand, 'Unknown (Invalid or Missing Metrics)');
    assert.notEqual(unkBucket.spendBand, 'Unknown (Not Collected)');

    // 3. Create HYD-scoped export job & download CSV (city_code filter + matching SHA-256)
    const jobRes = await fetch(`http://127.0.0.1:${port}/api/v1/reports-exports/jobs`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        exportRef: 'RPT-EXP-HYDCITY',
        reportKey: 'admin.reports.fill-rate',
        exportFormat: 'CSV',
        windowDays: 30,
        cityCode: 'HYD',
        idempotencyKey: 'exp-packc-hyd-1',
      }),
    });
    assert.equal(jobRes.status, 201);
    const createdJob = (await jobRes.json()) as {
      job: Record<string, unknown> & { id: string };
      csvPreview: string;
    };
    assert.equal('suppressedBucketCount' in createdJob.job, false);
    assert.equal('unknownBucketCount' in createdJob.job, false);

    // Also create an all-cities job (no cityCode) to verify ?cityCode=BLR returns 400 CITY_SCOPE_MISMATCH
    const allCitiesJobRes = await fetch(`http://127.0.0.1:${port}/api/v1/reports-exports/jobs`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        exportRef: 'RPT-EXP-ALLCITY',
        reportKey: 'admin.reports.fill-rate',
        exportFormat: 'CSV',
        windowDays: 30,
        idempotencyKey: 'exp-packc-all-1',
      }),
    });
    assert.equal(allCitiesJobRes.status, 201);
    const allCitiesJob = (await allCitiesJobRes.json()) as { job: { id: string }; csvPreview: string };

    // GET /jobs omits suppressedBucketCount and unknownBucketCount
    const listJobsRes = await fetch(`http://127.0.0.1:${port}/api/v1/reports-exports/jobs?surface=ADMIN`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(listJobsRes.status, 200);
    const listed = (await listJobsRes.json()) as { items: Array<Record<string, unknown>> };
    assert.ok(listed.items.length >= 1);
    assert.equal('suppressedBucketCount' in listed.items[0], false);
    assert.equal('unknownBucketCount' in listed.items[0], false);

    // Download without cityCode or with matching ?cityCode=HYD recovers HYD scope -> 200 OK & HYD only
    const dlHydOk = await fetch(
      `http://127.0.0.1:${port}/api/v1/reports-exports/download?jobId=${createdJob.job.id}`,
      { headers: { Authorization: `Bearer ${adminToken}` } }
    );
    assert.equal(dlHydOk.status, 200);
    const hydCsv = await dlHydOk.text();
    assert.equal(hydCsv, createdJob.csvPreview);
    assert.match(hydCsv, /HYD/);
    assert.equal(hydCsv.includes('BLR'), false);

    const dlMatchingCity = await fetch(
      `http://127.0.0.1:${port}/api/v1/reports-exports/download?jobId=${createdJob.job.id}&cityCode=HYD`,
      { headers: { Authorization: `Bearer ${adminToken}` } }
    );
    assert.equal(dlMatchingCity.status, 200);
    assert.equal(await dlMatchingCity.text(), createdJob.csvPreview);

    // (b) Mismatched ?cityCode=BLR on a HYD job (and on an all-cities job) returns 400 CITY_SCOPE_MISMATCH
    const dlCityMismatch = await fetch(
      `http://127.0.0.1:${port}/api/v1/reports-exports/download?jobId=${createdJob.job.id}&cityCode=BLR`,
      { headers: { Authorization: `Bearer ${adminToken}` } }
    );
    assert.equal(dlCityMismatch.status, 400);
    const cityMismatchErr = (await dlCityMismatch.json()) as { code: string };
    assert.equal(cityMismatchErr.code, 'CITY_SCOPE_MISMATCH');

    const dlAllCityMismatch = await fetch(
      `http://127.0.0.1:${port}/api/v1/reports-exports/download?jobId=${allCitiesJob.job.id}&cityCode=BLR`,
      { headers: { Authorization: `Bearer ${adminToken}` } }
    );
    assert.equal(dlAllCityMismatch.status, 400);
    assert.equal(((await dlAllCityMismatch.json()) as { code: string }).code, 'CITY_SCOPE_MISMATCH');

    // (a) Adding 1 new HYD row after job creation does NOT break downloading earlier frozen job (200 + exact original bytes!)
    const postLaterHydRes = await fetch(`http://127.0.0.1:${port}/api/v1/reports-exports/source-events`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        sourceDomain: 'FILL_RATE',
        surface: 'ADMIN',
        metricDate: '2026-12-27',
        cityCode: 'HYD',
        roleTag: 'CAPTAIN',
        bucketCohortKey: 'HYD_LATER_EXTRA',
        cohortSize: 9,
        metricNumerator: 8,
        metricDenominator: 9,
        amountPaise: 900_000,
        idempotencyKey: 'src-packc-later-1',
      }),
    });
    assert.equal(postLaterHydRes.status, 201);

    const dlAfterInsertRes = await fetch(
      `http://127.0.0.1:${port}/api/v1/reports-exports/download?jobId=${createdJob.job.id}`,
      { headers: { Authorization: `Bearer ${adminToken}` } }
    );
    assert.equal(dlAfterInsertRes.status, 200);
    const afterInsertCsv = await dlAfterInsertRes.text();
    assert.equal(afterInsertCsv, createdJob.csvPreview);
    assert.equal(afterInsertCsv.includes('HYD_LATER_EXTRA'), false);

    // (c) Tampered frozen body returns 409 DIGEST_MISMATCH
    const storedJobs = fakePoolJobsByPool.get(pool) ?? [];
    const targetJob = storedJobs.find((j) => j.id === createdJob.job.id);
    assert.ok(targetJob, 'Expected stored job record in fake pool');
    targetJob.frozen_csv_body = `${String(targetJob.frozen_csv_body ?? '')}\r\ntampered,row`;

    const dlTamperedRes = await fetch(
      `http://127.0.0.1:${port}/api/v1/reports-exports/download?jobId=${createdJob.job.id}`,
      { headers: { Authorization: `Bearer ${adminToken}` } }
    );
    assert.equal(dlTamperedRes.status, 409);
    const tamperErr = (await dlTamperedRes.json()) as { code: string };
    assert.equal(tamperErr.code, 'DIGEST_MISMATCH');
  } finally {
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  }
});

test('[V4-09B-SCOPE-NEG-01] PACK-W54 fail closed: untagged report_source_events return empty/filtered-out for BUYER and AGENCY scopes', async () => {
  const pool = createFakeReportPool();
  clearReportsExportsRestrictedDbRoleCacheForPool(pool);
  const { server, productApiCtx } = createHarness(pool);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;

  try {
    const adminToken = await createBearerSession(productApiCtx, 'ADMIN', ADMIN_1);
    const buyerToken = await createBearerSession(productApiCtx, 'BUYER', BUYER_1);
    const agencyToken = await createBearerSession(productApiCtx, 'AGENCY', AGENCY_1);
    const postSourceEvent = (body: Record<string, unknown>) =>
      fetch(`http://127.0.0.1:${port}/api/v1/reports-exports/source-events`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });

    // Seed two VALID but UNTAGGED rows (no prop:/agency: ownership tag) on
    // cities that no tagged fixture row occupies, so bucket absence is unambiguous.
    const untaggedBuyerRes = await postSourceEvent({
      sourceDomain: 'SPEND',
      surface: 'BUYER',
      metricDate: '2026-12-28',
      cityCode: 'DEL',
      roleTag: 'STEWARD',
      bucketCohortKey: 'DEL_STEWARD_UNTAGGED',
      cohortSize: 12,
      metricNumerator: 12,
      metricDenominator: 12,
      idempotencyKey: 'src-untagged-buyer-1',
    });
    assert.equal(untaggedBuyerRes.status, 201);

    const untaggedAgencyRes = await postSourceEvent({
      sourceDomain: 'RELIABILITY_VARIANCE',
      surface: 'AGENCY',
      metricDate: '2026-12-28',
      cityCode: 'BLR',
      roleTag: 'KITCHEN_HELPER',
      bucketCohortKey: 'BLR_KH_UNTAGGED',
      cohortSize: 14,
      metricNumerator: 14,
      metricDenominator: 14,
      idempotencyKey: 'src-untagged-agency-1',
    });
    assert.equal(untaggedAgencyRes.status, 201);

    // BUYER scope: only the tagged BOM row (BOM_STEWARD_prop:PROP_1) survives;
    // the untagged DEL row must be filtered out (fail closed).
    const buyerRes = await fetch(
      `http://127.0.0.1:${port}/api/v1/reports-exports/analytics?reportKey=buyer.analytics.spend&windowDays=30`,
      { headers: { Authorization: `Bearer ${buyerToken}` } }
    );
    assert.equal(buyerRes.status, 200);
    const buyerBody = (await buyerRes.json()) as {
      buckets: Array<{ cityCode: string; status: string }>;
    };
    assert.equal(buyerBody.buckets.some((b) => b.cityCode === 'DEL'), false);
    assert.equal(buyerBody.buckets.some((b) => b.cityCode === 'BOM'), true);

    // AGENCY scope: only the tagged DEL row (DEL_KH_agency:AGENCY_1) survives;
    // the untagged BLR row must be filtered out (fail closed).
    const agencyRes = await fetch(
      `http://127.0.0.1:${port}/api/v1/reports-exports/analytics?reportKey=agency.reliability.variance&windowDays=30`,
      { headers: { Authorization: `Bearer ${agencyToken}` } }
    );
    assert.equal(agencyRes.status, 200);
    const agencyBody = (await agencyRes.json()) as {
      buckets: Array<{ cityCode: string; status: string }>;
    };
    assert.equal(agencyBody.buckets.some((b) => b.cityCode === 'BLR'), false);
    assert.equal(agencyBody.buckets.some((b) => b.cityCode === 'DEL'), true);

    // ADMIN control: the same untagged rows exist and remain visible to ADMIN,
    // proving the rows were persisted and only owner-scope readers fail closed.
    const adminRes = await fetch(
      `http://127.0.0.1:${port}/api/v1/reports-exports/analytics?reportKey=buyer.analytics.spend&windowDays=30`,
      { headers: { Authorization: `Bearer ${adminToken}` } }
    );
    assert.equal(adminRes.status, 200);
    const adminBody = (await adminRes.json()) as {
      buckets: Array<{ cityCode: string; status: string }>;
    };
    assert.equal(adminBody.buckets.some((b) => b.cityCode === 'DEL'), true);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  }
});

test('[V4-09B-PUBLIC-01] EN/TE/HI public copy matches all 33 PUBLIC manifest IDs, preserves honest non-live disclosure, and leaks zero /dev, /admin, or SQL details', () => {
  const manifestPublicIds = NAVIGATION_MODULES_BY_SURFACE.PUBLIC.flatMap((m) =>
    m.destinations.map((d) => d.id)
  );
  assert.equal(manifestPublicIds.length, 33);
  assert.equal(getPublicDestinationCount(), 33);

  const copyIds = V4_PUBLIC_DESTINATIONS.map((d) => d.id);
  assert.deepEqual([...copyIds].sort(), [...manifestPublicIds].sort());

  const forbiddenLeakRe =
    /(atithi_product_v1|CREATE\s+TABLE|SELECT\s+\*|FORCE\s+ROW\s+LEVEL|\/dev\b|\/admin\b|\bforever\b|k>=5|k\s*<\s*5)/i;

  for (const lang of ['en', 'te', 'hi'] as const) {
    const chrome = PUBLIC_CHROME_COPY[lang];
    assert.ok(chrome.zeroFeePledge.includes('₹0'));
    assert.ok(chrome.settlementDisclosure.length > 20);
    assert.equal(chrome.moatSteps.length, 4);
    assert.equal(
      chrome.roleLinks.some((r) => (r.path as string).startsWith('/dev') || (r.path as string).startsWith('/admin')),
      false
    );
    assert.equal(forbiddenLeakRe.test(JSON.stringify(chrome)), false);
  }

  // Verify English disclosure explicitly carries 'not yet live for real settlement'
  assert.match(PUBLIC_CHROME_COPY.en.zeroFeePledge, /not yet live for real settlement/i);
  assert.match(PUBLIC_CHROME_COPY.en.settlementDisclosure, /not yet live for real settlement/i);
  assert.match(
    PUBLIC_CHROME_COPY.en.moatChainLabel,
    /attendance.*replacement.*reconciliation.*immutable evidence/i
  );

  for (const dest of V4_PUBLIC_DESTINATIONS) {
    assert.equal((dest.ctaPath as string).startsWith('/dev'), false);
    assert.equal((dest.ctaPath as string).startsWith('/admin'), false);
    for (const lang of ['en', 'te', 'hi'] as const) {
      const art = dest.copy[lang];
      assert.ok(art.title.trim().length > 0, `Empty title for ${dest.id} [${lang}]`);
      assert.ok(art.summary.trim().length > 0, `Empty summary for ${dest.id} [${lang}]`);
      assert.ok(art.mechanism.trim().length > 0, `Empty mechanism for ${dest.id} [${lang}]`);
      assert.ok(art.proofNote.trim().length > 0, `Empty proofNote for ${dest.id} [${lang}]`);
      assert.equal(
        forbiddenLeakRe.test(`${art.title} ${art.summary} ${art.mechanism} ${art.proofNote}`),
        false,
        `Leak or contradicted jargon found in ${dest.id} [${lang}]`
      );
    }
  }

  // Also check Light Mode public view files have zero `/dev` or `/admin` hrefs/navigation targets
  for (const rel of [
    'src/views/V4PublicLandingPage.tsx',
    'src/views/V4PublicDestinationPage.tsx',
  ]) {
    const code = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(/['"]\/(dev|admin)\b/.test(code), false, `Forbidden /dev or /admin link in ${rel}`);
    assert.equal(/dark:/.test(code), false, `Forbidden dark: utility in ${rel}`);
  }
});

test('[V4-09B-PANELS-01] Admin (5), Buyer (7), and Agency (2) report panels cover all 14 catalog IDs from manifest', () => {
  const catalogIds = V4_REPORTS_CATALOG.map((c) => c.reportKey);
  assert.equal(catalogIds.length, 14);

  const manifestAdminReportIds = NAVIGATION_MODULES_BY_SURFACE.ADMIN.find(
    (m) => m.id === 'admin-reports'
  )!.destinations
    .filter((d) => d.id !== 'admin.reports.overview')
    .map((d) => d.id);
  assert.equal(manifestAdminReportIds.length, 5);

  const adminPanelSrc = fs.readFileSync(path.join(ROOT, 'src/components/V4AdminReportsPanel.tsx'), 'utf8');
  for (const id of manifestAdminReportIds) {
    assert.ok(catalogIds.includes(id), `Missing ${id} in V4_REPORTS_CATALOG`);
    assert.ok(adminPanelSrc.includes(id), `Missing ${id} in V4AdminReportsPanel.tsx`);
  }

  const buyerExpectedIds = [
    'buyer.analytics.spend',
    'buyer.analytics.role-mix',
    'buyer.analytics.overtime',
    'buyer.analytics.fill-speed',
    'buyer.analytics.exports',
    'buyer.disputes.patterns',
    'buyer.agencies.scorecards',
  ];
  const buyerPanelSrc = fs.readFileSync(path.join(ROOT, 'src/components/V4BuyerReportsPanel.tsx'), 'utf8');
  for (const id of buyerExpectedIds) {
    assert.ok(catalogIds.includes(id), `Missing ${id} in V4_REPORTS_CATALOG`);
    assert.ok(buyerPanelSrc.includes(id), `Missing ${id} in V4BuyerReportsPanel.tsx`);
  }

  const agencyExpectedIds = ['agency.reliability.metrics', 'agency.reliability.variance'];
  const agencyPanelSrc = fs.readFileSync(path.join(ROOT, 'src/components/V4AgencyReportsPanel.tsx'), 'utf8');
  for (const id of agencyExpectedIds) {
    assert.ok(catalogIds.includes(id), `Missing ${id} in V4_REPORTS_CATALOG`);
    assert.ok(agencyPanelSrc.includes(id), `Missing ${id} in V4AgencyReportsPanel.tsx`);
  }
});

// ---------------------------------------------------------------------------
// P0-5: Real PostgreSQL 16 Verification (explicitly skipped when DATABASE_URL unset)
// ---------------------------------------------------------------------------
const DATABASE_URL = process.env.DATABASE_URL?.trim() ?? '';
const MIGRATION_DATABASE_URL = process.env.MIGRATION_DATABASE_URL?.trim() || DATABASE_URL;
const pgSkipReason = DATABASE_URL ? false : 'DATABASE_URL not set (runs in CI PostgreSQL 16 job)';

test(
  '[V4-09B-PG16-01] Real PG16: rejects cohort_size=3 & denominator<5 & numerator>denominator CHECKs, denies UPDATE/DELETE/TRUNCATE for app_runtime, and blocks cross-tenant FORCE RLS reads',
  { skip: pgSkipReason },
  async () => {
    const pool = createPgPool({ connectionString: DATABASE_URL });
    const migrationPool =
      MIGRATION_DATABASE_URL === DATABASE_URL
        ? pool
        : createPgPool({ connectionString: MIGRATION_DATABASE_URL });
    clearReportsExportsRestrictedDbRoleCacheForPool(pool);
    const TENANT_B = 'c4000000-0000-4000-8000-0000000000b2';
    try {
      const sql = fs.readFileSync(MIGRATION_PATH, 'utf8');
      await migrationPool.query(sql);
      await migrationPool.query(sql);

      // cohort_size = 3 MUST be rejected by CHECK constraint (23514)
      await assert.rejects(
        () =>
          withTenantTx(pool, { tenantId: TENANT_A, role: 'app_runtime' }, (client) =>
            client.query(
              `INSERT INTO atithi_product_v1.report_source_events (
                tenant_id, source_domain, surface, metric_date, city_code,
                role_tag, bucket_cohort_key, cohort_size, metric_numerator,
                metric_denominator, actor_user_id, idempotency_key
              ) VALUES (
                $1::uuid, 'FILL_RATE', 'ADMIN', CURRENT_DATE, 'HYD',
                'STEWARD', 'HYD_PG_SMALL_3', 3, 3, 5, $2::uuid, $3
              )`,
              [TENANT_A, ADMIN_1, `pg16-k3-${crypto.randomUUID()}`]
            )
          ),
        (err: unknown) => (err as { code?: string })?.code === '23514'
      );

      // metric_denominator < 5 and numerator > denominator MUST be rejected by CHECK (23514)
      await assert.rejects(
        () =>
          withTenantTx(pool, { tenantId: TENANT_A, role: 'app_runtime' }, (client) =>
            client.query(
              `INSERT INTO atithi_product_v1.report_source_events (
                tenant_id, source_domain, surface, metric_date, city_code,
                role_tag, bucket_cohort_key, cohort_size, metric_numerator,
                metric_denominator, actor_user_id, idempotency_key
              ) VALUES (
                $1::uuid, 'FILL_RATE', 'ADMIN', CURRENT_DATE, 'HYD',
                'STEWARD', 'HYD_PG_DEN_3', 5, 1, 3, $2::uuid, $3
              )`,
              [TENANT_A, ADMIN_1, `pg16-den3-${crypto.randomUUID()}`]
            )
          ),
        (err: unknown) => (err as { code?: string })?.code === '23514'
      );

      await assert.rejects(
        () =>
          withTenantTx(pool, { tenantId: TENANT_A, role: 'app_runtime' }, (client) =>
            client.query(
              `INSERT INTO atithi_product_v1.report_source_events (
                tenant_id, source_domain, surface, metric_date, city_code,
                role_tag, bucket_cohort_key, cohort_size, metric_numerator,
                metric_denominator, actor_user_id, idempotency_key
              ) VALUES (
                $1::uuid, 'FILL_RATE', 'ADMIN', CURRENT_DATE, 'HYD',
                'STEWARD', 'HYD_PG_NUM_GT', 5, 9, 5, $2::uuid, $3
              )`,
              [TENANT_A, ADMIN_1, `pg16-ngt-${crypto.randomUUID()}`]
            )
          ),
        (err: unknown) => (err as { code?: string })?.code === '23514'
      );

      // Valid insert under TENANT_A succeeds
      const insertedId = await withTenantTx(
        pool,
        { tenantId: TENANT_A, role: 'app_runtime' },
        async (client) => {
          const ins = await client.query<{ id: string }>(
            `INSERT INTO atithi_product_v1.report_source_events (
              tenant_id, source_domain, surface, metric_date, city_code,
              role_tag, bucket_cohort_key, cohort_size, metric_numerator,
              metric_denominator, actor_user_id, idempotency_key
            ) VALUES (
              $1::uuid, 'FILL_RATE', 'ADMIN', CURRENT_DATE, 'HYD',
              'STEWARD', 'HYD_PG_VALID_5', 5, 4, 5, $2::uuid, $3
            )
            RETURNING id`,
            [TENANT_A, ADMIN_1, `pg16-ok-${crypto.randomUUID()}`]
          );
          return ins.rows[0].id;
        }
      );

      // FORCE RLS blocks TENANT_B from reading TENANT_A row
      const crossTenantRows = await withTenantTx(
        pool,
        { tenantId: TENANT_B, role: 'app_runtime' },
        async (client) => {
          const q = await client.query<{ id: string }>(
            `SELECT id FROM atithi_product_v1.report_source_events WHERE id = $1::uuid`,
            [insertedId]
          );
          return q.rows;
        }
      );
      assert.equal(crossTenantRows.length, 0);

      // UPDATE, DELETE, and TRUNCATE rejected for app_runtime
      for (const stmt of [
        {
          sql: `UPDATE atithi_product_v1.report_source_events SET cohort_size = 10 WHERE id = $1::uuid`,
          params: [insertedId],
        },
        {
          sql: `DELETE FROM atithi_product_v1.report_source_events WHERE id = $1::uuid`,
          params: [insertedId],
        },
        {
          sql: `TRUNCATE TABLE atithi_product_v1.report_source_events`,
          params: [],
        },
      ]) {
        await assert.rejects(
          () =>
            withTenantTx(pool, { tenantId: TENANT_A, role: 'app_runtime' }, (client) =>
              client.query(stmt.sql, stmt.params)
            ),
          /permission denied|immutable|append-only|deny_row_mutation/i
        );
      }
    } finally {
      if (migrationPool !== pool) {
        await migrationPool.end();
      }
      await pool.end();
    }
  }
);
