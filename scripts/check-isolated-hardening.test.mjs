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

test('[HARDENING-SQL-01] 037_batch3.sql is double-apply idempotent, blocks all 8 GPS formats + PAN + phone + Aadhaar, and allows benign Vizag zones', () => {
  const sqlPath = path.join(ROOT, 'db', 'migration-slices', '037_batch3.sql');
  assert.equal(fs.existsSync(sqlPath), true, 'Missing 037_batch3.sql');
  const sql = fs.readFileSync(sqlPath, 'utf8');

  assert.match(sql, /^\s*BEGIN;/m);
  assert.match(sql, /^\s*COMMIT;\s*$/m);

  // Never contain broken double-escaped PG regex dot/plus patterns (standard_conforming_strings=on)
  assert.equal(sql.includes('\\\\.'), false, 'Broken double-escaped \\\\. found in 037_batch3.sql');
  assert.equal(sql.includes('\\\\+'), false, 'Broken double-escaped \\\\+ found in 037_batch3.sql');

  // All 4 text targets enforce zero-PII/GPS constraints in CREATE TABLE and DO $$ upgrade guard
  const constraintNames = [
    'chk_worker_availability_safe_note_no_pii',
    'chk_shift_execution_coarse_zone_no_pii',
    'chk_shift_execution_safe_note_no_pii',
    'chk_support_ticket_safe_summary_no_pii',
  ];
  for (const name of constraintNames) {
    assert.match(sql, new RegExp(`CONSTRAINT\\s+${name}\\s+CHECK`, 'i'));
    assert.match(sql, new RegExp(`DROP\\s+CONSTRAINT\\s+IF\\s+EXISTS\\s+${name}`, 'i'));
    assert.match(sql, new RegExp(`ADD\\s+CONSTRAINT\\s+${name}\\s+CHECK`, 'i'));
  }

  // Extract regexes from all 4 targets (CREATE + UPGRADE = 8 blocks) and verify against all 8 GPS + PAN + PII cases
  const blockedSamples = [
    '17.6868 83.2185',
    '17.6868,83.2185',
    '17.6868\t83.2185',
    '17.6868/83.2185',
    'geo:17.68,83.21',
    "17°41'N",
    'lat:17.68 lng:83.21',
    'LAT:17.68 LNG:83.21',
    'ABCDE1234F',
    'pan abcde1234f verified',
    '9876543210',
    '+91 98765 43210',
    '123456789012',
    '1234 5678 9012',
  ];
  const allowedVizagZones = [
    'Beach Road Ward 12',
    'MVP Colony Sector 3',
    'Gajuwaka Gate 4',
    'Platform B Shift 2',
  ];

  for (const name of constraintNames) {
    const blocks = [
      ...sql.matchAll(
        new RegExp(`CONSTRAINT\\s+${name}\\s+CHECK\\s*\\(([\\s\\S]*?)\\n\\s*\\)(?:,|\\n\\);|\\s+NOT\\s+VALID;)`, 'gi')
      ),
    ];
    assert.equal(blocks.length, 2, `Expected CREATE + UPGRADE CHECK blocks for ${name}, got ${blocks.length}`);

    for (const blockMatch of blocks) {
      const checkExpr = blockMatch[1];
      const regexSpecs = [];
      const patternRe = /!~\*?\s*'((?:[^']|'')*)'/g;
      let m;
      while ((m = patternRe.exec(checkExpr)) !== null) {
        const rawClause = checkExpr.slice(m.index, m.index + 5);
        const caseInsensitive = rawClause.startsWith('!~*');
        const pgPattern = m[1].replace(/''/g, "'").replace(/\[\[:space:\]\]/g, '\\s');
        regexSpecs.push(new RegExp(pgPattern, caseInsensitive ? 'i' : ''));
      }
      assert.equal(regexSpecs.length, 9, `Expected 9 PII/GPS regex checks for ${name}, got ${regexSpecs.length}`);

      const isBlocked = (value) => regexSpecs.some((re) => re.test(value));
      for (const sample of blockedSamples) {
        assert.equal(
          isBlocked(sample),
          true,
          `Expected raw GPS/PAN/PII sample to be blocked in ${name}: ${JSON.stringify(sample)}`
        );
      }
      for (const zone of allowedVizagZones) {
        assert.equal(
          isBlocked(zone),
          false,
          `Benign Vizag zone MUST be allowed in ${name}: ${JSON.stringify(zone)}`
        );
      }
    }
  }

  // FORCE RLS + app_runtime SELECT+INSERT only across all 5 batch3 tables
  assert.equal((sql.match(/ALTER\s+TABLE\s+atithi_product_v1\.[a-z_]+\s+ENABLE\s+ROW\s+LEVEL\s+SECURITY/gi) ?? []).length, 5);
  assert.equal((sql.match(/ALTER\s+TABLE\s+atithi_product_v1\.[a-z_]+\s+FORCE\s+ROW\s+LEVEL\s+SECURITY/gi) ?? []).length, 5);
  assert.match(sql, /REVOKE\s+UPDATE,\s*DELETE,\s*TRUNCATE\s+ON\s+TABLE[\s\S]*FROM\s+app_runtime/i);
  assert.match(sql, /GRANT\s+SELECT,\s*INSERT\s+ON\s+TABLE[\s\S]*TO\s+app_runtime/i);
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

test('[HARDENING-PG16-01] verify-isolated-pg16.mjs orders canonical slices 034_..038_ (excluding retired 035b_) and exits 0 with explicit SKIPPED summary when DATABASE_URL unset', async () => {
  const ordered = sortMigrationSlicesInDepOrder([
    '038_c.sql',
    '037_batch3.sql',
    '035_base.sql',
    '034_pay.sql',
    '036_rep.sql',
    '037_batch1.sql',
  ]);
  assert.deepEqual(ordered, [
    '034_pay.sql',
    '035_base.sql',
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
  assert.equal(
    skippedSummary.slicesDiscovered.some((s) => /^035b_/i.test(s)),
    false,
    'Retired 035b_ slices must be excluded from PG16 discovery'
  );
  assert.ok(skippedSummary.slicesDiscovered.includes('036_v4_09b_reports_exports.sql'));
  assert.ok(skippedSummary.slicesDiscovered.includes('037_batch3.sql'));

  const cliRun = spawnSync(process.execPath, [path.join(ROOT, 'scripts/verify-isolated-pg16.mjs')], {
    cwd: ROOT,
    env: { ...process.env, DATABASE_URL: '' },
    encoding: 'utf8',
  });
  assert.equal(cliRun.status, 0);
  assert.match(cliRun.stdout, /SKIPPED/);
  assert.equal(/\bPASS\b/i.test(cliRun.stdout), false, 'Must never claim PASS when DATABASE_URL is unset');
});
