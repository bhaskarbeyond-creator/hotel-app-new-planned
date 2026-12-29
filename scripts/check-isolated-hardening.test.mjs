import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { analyzeTapForSilentSkips, parseAllowArg } from './check-silent-skips.mjs';
import { reconcileAllSlices } from './check-all-slices-reconciliation.mjs';
import { runIsolatedPg16Verification, sortMigrationSlicesInDepOrder } from './verify-isolated-pg16.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

test('[HARDENING-SKIP-01] check-silent-skips.mjs fails CLI exit 1 on # skipped [1-9] / # todo [1-9] and passes only when allowlisted with reason', () => {
  const selfRes = spawnSync(process.execPath, [path.join(ROOT, 'scripts/check-silent-skips.mjs'), '--self-test'], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  assert.equal(selfRes.status, 0, selfRes.stderr);
  assert.match(selfRes.stdout, /SELF-TEST PASS/);

  const skippedTap = [
    'TAP version 13',
    'ok 1 - works',
    'ok 2 - live pg flow # SKIP DATABASE_URL not set',
    '# tests 2',
    '# pass 1',
    '# fail 0',
    '# skipped 1',
    '# todo 0',
  ].join('\n');

  const unallowlistedRun = spawnSync(process.execPath, [path.join(ROOT, 'scripts/check-silent-skips.mjs')], {
    cwd: ROOT,
    input: skippedTap,
    encoding: 'utf8',
  });
  assert.equal(unallowlistedRun.status, 1);
  assert.match(unallowlistedRun.stderr, /SILENT-SKIP GUARD FAILED/);

  const allowlistedRun = spawnSync(
    process.execPath,
    [
      path.join(ROOT, 'scripts/check-silent-skips.mjs'),
      '--allow',
      'DATABASE_URL not set',
      '--reason',
      'Offline suite without live PG16 instance',
    ],
    {
      cwd: ROOT,
      input: skippedTap,
      encoding: 'utf8',
    }
  );
  assert.equal(allowlistedRun.status, 0, allowlistedRun.stderr);
  assert.match(allowlistedRun.stdout, /ALLOWLISTED/);
  assert.match(allowlistedRun.stdout, /Offline suite without live PG16 instance/);

  const todoRun = analyzeTapForSilentSkips('TAP version 13\nok 1 - item # TODO unfinished\n# todo 1\n');
  assert.equal(todoRun.ok, false);
  assert.equal(todoRun.todoCount, 1);

  const zeroRun = analyzeTapForSilentSkips('TAP version 13\n# tests 3\n# pass 3\n# fail 0\n# skipped 0\n# todo 0\n');
  assert.equal(zeroRun.ok, true);

  const allowObj = parseAllowArg('DATABASE_URL not set::Explicit PG16 reason');
  assert.equal(allowObj.pattern, 'DATABASE_URL not set');
  assert.equal(allowObj.reason, 'Explicit PG16 reason');
});

test('[HARDENING-SQL-01] 035b_v4_09a_tds_metadata_fix.sql is double-apply idempotent, guarded, zero raw PAN, and preserves FORCE RLS + app_runtime grants', () => {
  const sqlPath = path.join(ROOT, 'db', 'migration-slices', '035b_v4_09a_tds_metadata_fix.sql');
  assert.equal(fs.existsSync(sqlPath), true, 'Missing 035b_v4_09a_tds_metadata_fix.sql');
  const sql = fs.readFileSync(sqlPath, 'utf8');

  assert.match(sql, /^\s*BEGIN;/m);
  assert.match(sql, /^\s*COMMIT;\s*$/m);
  // Strict mode raises when finance_control_proposals is missing; standalone smoke skips via NOTICE
  assert.match(sql, /current_setting\(\s*'app\.strict_035b'\s*,\s*true\s*\)/i);
  assert.match(sql, /RAISE\s+EXCEPTION/i);
  assert.match(sql, /RAISE\s+NOTICE/i);

  for (const col of [
    'deductee_user_id',
    'tds_quarter',
    'tds_section_code',
    'tds_deductee_type',
    'tds_pan_masked_last4',
    'tds_rate_bps',
  ]) {
    assert.match(sql, new RegExp(`ADD\\s+COLUMN\\s+IF\\s+NOT\\s+EXISTS\\s+${col}`, 'i'));
  }

  // Idempotent constraint guards via pg_constraint (all 5 cols + bundle + TDS_ENTRY_APPROVE required check)
  assert.ok(
    (sql.match(/FROM\s+pg_constraint/gi) ?? []).length >= 7,
    'Every CHECK constraint in 035b_ must check pg_constraint for double-apply idempotency'
  );

  // Reject NULL TDS metadata + deductee_user_id for NEW TDS_ENTRY_APPROVE rows via CHECK NOT VALID + BEFORE INSERT trigger
  assert.match(
    sql,
    /chk_finance_control_proposals_tds_approve_required[\s\S]*proposal_type\s*<>\s*'TDS_ENTRY_APPROVE'[\s\S]*deductee_user_id\s+IS\s+NOT\s+NULL[\s\S]*tds_quarter\s+IS\s+NOT\s+NULL[\s\S]*tds_section_code\s+IS\s+NOT\s+NULL[\s\S]*tds_deductee_type\s+IS\s+NOT\s+NULL[\s\S]*tds_pan_masked_last4\s+IS\s+NOT\s+NULL[\s\S]*tds_rate_bps\s+IS\s+NOT\s+NULL[\s\S]*NOT\s+VALID/i
  );
  assert.match(
    sql,
    /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+atithi_product_v1\.enforce_tds_entry_approve_metadata[\s\S]*NEW\.proposal_type\s*=\s*'TDS_ENTRY_APPROVE'[\s\S]*RAISE\s+EXCEPTION/i
  );
  assert.match(
    sql,
    /CREATE\s+TRIGGER\s+trg_finance_control_proposals_tds_required\s+BEFORE\s+INSERT\s+ON\s+atithi_product_v1\.finance_control_proposals\s+FOR\s+EACH\s+ROW\s+EXECUTE\s+FUNCTION\s+atithi_product_v1\.enforce_tds_entry_approve_metadata\(\)/i
  );

  // Strict allowlist constraints (no hardcoded dummy values allowed as defaults)
  assert.match(sql, /IN\s*\(\s*'Q1',\s*'Q2',\s*'Q3',\s*'Q4'\s*\)/i);
  assert.match(sql, /IN\s*\(\s*'194C',\s*'194H',\s*'194I',\s*'194J',\s*'194O'\s*\)/i);
  assert.match(sql, /char_length\(\s*tds_pan_masked_last4\s*\)\s*=\s*4/i);
  assert.match(sql, /tds_rate_bps\s+BETWEEN\s+0\s+AND\s+3000/i);

  // Zero raw 10-char PAN anywhere in SQL + zero DEFAULT 'Q1'/'194C'/'XXTAX1234'/200 hardcodes
  assert.equal(/[A-Z]{5}[0-9]{4}[A-Z]/.test(sql), false, 'Raw 10-char PAN regex found in 035b_');
  assert.equal(/DEFAULT\s+'?(Q1|194C|AGENCY|XXTAX1234|200)'?/i.test(sql), false, 'Hardcoded TDS default forbidden in 035b_');

  // Preserve FORCE RLS + app_runtime SELECT+INSERT only
  assert.match(sql, /ALTER\s+TABLE\s+atithi_product_v1\.finance_control_proposals\s+ENABLE\s+ROW\s+LEVEL\s+SECURITY/i);
  assert.match(sql, /ALTER\s+TABLE\s+atithi_product_v1\.finance_control_proposals\s+FORCE\s+ROW\s+LEVEL\s+SECURITY/i);
  assert.match(sql, /REVOKE\s+UPDATE,\s*DELETE,\s*TRUNCATE\s+ON\s+TABLE\s+atithi_product_v1\.finance_control_proposals\s+FROM\s+app_runtime/i);
  assert.match(sql, /GRANT\s+SELECT,\s*INSERT\s+ON\s+TABLE\s+atithi_product_v1\.finance_control_proposals\s+TO\s+app_runtime/i);
});

test('[HARDENING-RECON-01] check-all-slices-reconciliation.mjs reports exact counts and exits 1 on missing manifests, duplicates, or --strict uncovered IDs', () => {
  const realReport = reconcileAllSlices({ rootDir: ROOT });
  assert.equal(realReport.ok, true);
  assert.equal(realReport.exitCode, 0);
  assert.equal(realReport.manifestTotal, 288);
  assert.equal(realReport.duplicateCollisions.length, 0);
  assert.equal(realReport.unknownIds.length, 0);

  const bySlice = Object.fromEntries(realReport.sliceReports.map((s) => [s.sliceId, s]));
  assert.equal(bySlice.Base.uniqueCount, 55);
  assert.equal(bySlice['036_'].uniqueCount, 47);
  assert.equal(bySlice['037_batch3'].uniqueCount, 27);
  assert.equal(realReport.coveredUniqueCount, 129);
  assert.equal(realReport.uncoveredCount, 159);

  // Strict completeness mode exits 1 while uncovered IDs / missing slices remain
  const strictRes = spawnSync(
    process.execPath,
    [path.join(ROOT, 'scripts/check-all-slices-reconciliation.mjs'), '--strict'],
    { cwd: ROOT, encoding: 'utf8' }
  );
  assert.equal(strictRes.status, 1);

  // Missing manifest exits 1
  const missingManifestRes = spawnSync(
    process.execPath,
    [path.join(ROOT, 'scripts/check-all-slices-reconciliation.mjs'), '--manifest', 'does/not/exist.ts'],
    { cwd: ROOT, encoding: 'utf8' }
  );
  assert.equal(missingManifestRes.status, 1);
  assert.match(missingManifestRes.stderr, /MISSING_MANIFEST/);

  // Temp fixture testing duplicate ID collision across slices -> exit 1
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atithi-recon-dup-'));
  try {
    fs.mkdirSync(path.join(tmpRoot, 'src', 'navigation'), { recursive: true });
    fs.writeFileSync(
      path.join(tmpRoot, 'src', 'navigation', 'manifest.ts'),
      `export const NAVIGATION_MANIFEST = [{
        id: 'mod-a', surface: 'ADMIN', label: 'A', group: 'G', order: 1,
        destinations: [
          { id: 'admin.a.one', surface: 'ADMIN', moduleId: 'mod-a', deliveryStatus: 'WIRED', capabilityStatus: 'API_READY', verificationStatus: 'UNVERIFIED' },
          { id: 'admin.a.two', surface: 'ADMIN', moduleId: 'mod-a', deliveryStatus: 'NOT_AVAILABLE', capabilityStatus: 'PLANNED_BACKEND', verificationStatus: 'UNVERIFIED' },
        ]
      }];`,
      'utf8'
    );
    fs.writeFileSync(
      path.join(tmpRoot, 'src', 'navigation', 'v4FinalBatch1.ts'),
      `export const BATCH1 = [{ id: 'admin.a.one' }];`,
      'utf8'
    );

    const dupRun = spawnSync(
      process.execPath,
      [path.join(ROOT, 'scripts/check-all-slices-reconciliation.mjs'), '--root', tmpRoot],
      { cwd: ROOT, encoding: 'utf8' }
    );
    assert.equal(dupRun.status, 1);
    assert.match(dupRun.stderr, /admin\.a\.one/);
    assert.match(dupRun.stderr, /DUPLICATE COLLISIONS/);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  // Temp fixture verifying `v4FinalBatch2.ts` is owned ONLY by `037_batch2` (never matched under `H.2`!)
  // and `--strict` passes when uncovered=0, duplicates=0, missing_from_manifest=0
  const tmpBatch2Root = fs.mkdtempSync(path.join(os.tmpdir(), 'atithi-recon-batch2-'));
  try {
    fs.mkdirSync(path.join(tmpBatch2Root, 'src', 'navigation'), { recursive: true });
    fs.writeFileSync(
      path.join(tmpBatch2Root, 'src', 'navigation', 'manifest.ts'),
      `export const NAVIGATION_MANIFEST = [{
        id: 'mod-b', surface: 'BUYER', label: 'B', group: 'G', order: 1,
        destinations: [
          { id: 'buyer.b.wired', surface: 'BUYER', moduleId: 'mod-b', deliveryStatus: 'WIRED', capabilityStatus: 'API_READY', verificationStatus: 'UNVERIFIED' },
          { id: 'buyer.b.two', surface: 'BUYER', moduleId: 'mod-b', deliveryStatus: 'NOT_AVAILABLE', capabilityStatus: 'PLANNED_BACKEND', verificationStatus: 'UNVERIFIED' },
          { id: 'buyer.b.three', surface: 'BUYER', moduleId: 'mod-b', deliveryStatus: 'NOT_AVAILABLE', capabilityStatus: 'PLANNED_BACKEND', verificationStatus: 'UNVERIFIED' },
        ]
      }];`,
      'utf8'
    );
    fs.writeFileSync(
      path.join(tmpBatch2Root, 'src', 'navigation', 'v4FinalBatch2.ts'),
      `export const V4_FINAL_BATCH2 = [{ id: 'buyer.b.two' }, { id: 'buyer.b.three' }];`,
      'utf8'
    );

    const batch2Report = reconcileAllSlices({ rootDir: tmpBatch2Root, strict: true });
    assert.equal(batch2Report.ok, true);
    assert.equal(batch2Report.exitCode, 0);
    assert.equal(batch2Report.duplicateCollisions.length, 0);
    assert.equal(batch2Report.unknownIds.length, 0);
    assert.equal(batch2Report.uncoveredCount, 0);
    const batch2Slices = Object.fromEntries(batch2Report.sliceReports.map((s) => [s.sliceId, s]));
    assert.equal(batch2Slices['H.2'].present, false);
    assert.equal(batch2Slices['H.2'].count, 0);
    assert.equal(batch2Slices['037_batch2'].present, true);
    assert.equal(batch2Slices['037_batch2'].uniqueCount, 2);

    const strictBatch2Cli = spawnSync(
      process.execPath,
      [path.join(ROOT, 'scripts/check-all-slices-reconciliation.mjs'), '--root', tmpBatch2Root, '--strict'],
      { cwd: ROOT, encoding: 'utf8' }
    );
    assert.equal(strictBatch2Cli.status, 0, strictBatch2Cli.stderr);
  } finally {
    fs.rmSync(tmpBatch2Root, { recursive: true, force: true });
  }
});

test('[HARDENING-PG16-01] verify-isolated-pg16.mjs orders 035_ before 035b_ and exits 0 with explicit SKIPPED summary when DATABASE_URL unset', async () => {
  const ordered = sortMigrationSlicesInDepOrder([
    '038_c.sql',
    '035b_fix.sql',
    '037_batch3.sql',
    '035_base.sql',
    '034_pay.sql',
    '036_rep.sql',
    '037_batch1.sql',
  ]);
  assert.deepEqual(ordered, [
    '034_pay.sql',
    '035_base.sql',
    '035b_fix.sql',
    '036_rep.sql',
    '037_batch1.sql',
    '037_batch3.sql',
    '038_c.sql',
  ]);

  const skippedSummary = await runIsolatedPg16Verification({
    databaseUrl: '',
    slicesDir: path.join(ROOT, 'db', 'migration-slices'),
  });
  assert.equal(skippedSummary.status, 'SKIPPED');
  assert.equal(skippedSummary.passesExecuted, 0);
  assert.ok(skippedSummary.slicesDiscovered.includes('035b_v4_09a_tds_metadata_fix.sql'));

  const cliRun = spawnSync(process.execPath, [path.join(ROOT, 'scripts/verify-isolated-pg16.mjs')], {
    cwd: ROOT,
    env: { ...process.env, DATABASE_URL: '' },
    encoding: 'utf8',
  });
  assert.equal(cliRun.status, 0);
  assert.match(cliRun.stdout, /SKIPPED/);
  assert.equal(/\bPASS\b/i.test(cliRun.stdout), false, 'Must never claim PASS when DATABASE_URL is unset');
});
