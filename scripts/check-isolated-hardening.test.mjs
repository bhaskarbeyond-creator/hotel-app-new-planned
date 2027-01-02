import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { analyzeTapForSilentSkips, parseAllowArg } from './check-silent-skips.mjs';
import { HUB_OVERLAP_WINNER_RULES, reconcileAllSlices } from './check-all-slices-reconciliation.mjs';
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

test('[HARDENING-RECON-01] check-all-slices-reconciliation.mjs enforces exact 57 overlap rules, avoids export double-counting, rejects 3rd-party winners, fails --strict on missing slices, and prints all uncovered IDs', () => {
  // Exact 57 canonical overlap rules: Base/H.2=4, Base/034_=2, Base/035_=4, Batch14/038_=1, Batch14/035_=3,
  // 036_=11, 038_=9, Batch6/037_=6, Batch7/036_=2, Batch7/037_=2, Batch8/037_=9, Batch10/037_=1,
  // Batch12/037_batch1=1, Batch13/038_=2
  assert.equal(HUB_OVERLAP_WINNER_RULES.length, 57); // 53 before Batch 14 (+ buyer/agency/worker rows promoted to WIRED, CPO #015)
  assert.equal(HUB_OVERLAP_WINNER_RULES.filter((r) => r.group === 'Base/H.2').length, 4);
  assert.equal(HUB_OVERLAP_WINNER_RULES.filter((r) => r.group === 'Base/034_').length, 2);
  assert.equal(HUB_OVERLAP_WINNER_RULES.filter((r) => r.group === 'Base/035_').length, 4);
  assert.equal(HUB_OVERLAP_WINNER_RULES.filter((r) => r.group === '036_').length, 11);
  assert.equal(HUB_OVERLAP_WINNER_RULES.filter((r) => r.group === '038_').length, 9);
  assert.equal(HUB_OVERLAP_WINNER_RULES.filter((r) => r.group === 'Batch13/038_').length, 2);
  assert.equal(HUB_OVERLAP_WINNER_RULES.filter((r) => r.group === 'Batch14/038_').length, 1);
  assert.equal(HUB_OVERLAP_WINNER_RULES.filter((r) => r.group === 'Batch14/035_').length, 3);
  assert.equal(HUB_OVERLAP_WINNER_RULES.filter((r) => r.group === 'Batch6/037_').length, 6);
  assert.equal(HUB_OVERLAP_WINNER_RULES.filter((r) => r.group === 'Batch7/036_').length, 2);
  assert.equal(HUB_OVERLAP_WINNER_RULES.filter((r) => r.group === 'Batch7/037_').length, 2);
  assert.equal(HUB_OVERLAP_WINNER_RULES.filter((r) => r.group === 'Batch8/037_').length, 9);
  assert.equal(HUB_OVERLAP_WINNER_RULES.filter((r) => r.group === 'Batch12/037_batch1').length, 1);

  const realReport = reconcileAllSlices({ rootDir: ROOT });
  assert.equal(realReport.ok, true);
  assert.equal(realReport.exitCode, 0);
  assert.equal(realReport.manifestTotal, 288);
  assert.equal(realReport.duplicateCollisions.length, 0);
  assert.equal(realReport.unexpectedWinnerDeclarations.length, 0);
  assert.equal(realReport.unknownIds.length, 0);

  const bySlice = Object.fromEntries(realReport.sliceReports.map((s) => [s.sliceId, s]));
  assert.equal(bySlice['036_'].uniqueCount, 47);
  assert.equal(bySlice['037_batch3'].uniqueCount, 27);

  // Canonical catalogs now cover the previous 33 uncovered IDs without promoting delivery status.
  assert.equal(bySlice.Base.uniqueCount,110); // Batch 14: +agency.settlements.summary, agency.settlements.holds, worker.earnings.overtime, worker.earnings.history are WIRED Base rows whose 035_/038_ claims lose to the declared Base winner (CPO #015) // Batch 13: +worker.trust.conduct, worker.appeals.rights are WIRED raw rows that lose to 038_ (effective coverage stays 288) // Batch 12: +buyer.settings.integrations (Base winner over 037_batch1) -> 102. Base raw = every WIRED manifest row (197) minus Batches 1-3 cohort, H.2 and the 037_batch3 owner claims; Batch 11 adds admin.approvals.inbox, admin.approvals.history and worker.schedule.offers (no hub winner rule) -> 99 before Batch 12
  assert.equal(bySlice['H.2'].uniqueCount,17);
  assert.equal(bySlice['034_'].uniqueCount,5);
  assert.equal(realReport.missingSlices.length,0);
  assert.equal(realReport.coveredUniqueCount,288);
  assert.equal(realReport.uncoveredCount,0);
  assert.equal(bySlice['WaveC-catalog'].uniqueCount+bySlice['GM25-catalog'].uniqueCount,18); // 20 before Batch 14: the promoted cohort left both pending catalogs (86 -> 80 rows), and only two of those ids were catalog-unique // 22 before Batch 12 (buyer.settings.integrations, agency.crew.csv-import, admin.tenants.maintenance now WIRED); 25 before Batch 11 (admin.approvals.inbox, worker.schedule.offers and admin.approvals.history now WIRED); 28 before Batch 9
  const scorecard = realReport.resolvedOverlaps.find(r=>r.id==='buyer.agencies.scorecards');
  assert.equal(scorecard.winner,'036_');
  assert.ok(scorecard.losers.includes('037_batch1'));

  // Non-strict mode passes cleanly and prints ALL uncovered IDs without 25-item truncation
  const nonStrictRes = spawnSync(
    process.execPath,
    [path.join(ROOT, 'scripts/check-all-slices-reconciliation.mjs')],
    { cwd: ROOT, encoding: 'utf8' }
  );
  assert.equal(nonStrictRes.status, 0, nonStrictRes.stderr);
  assert.equal(nonStrictRes.stdout.includes('first 25 shown'), false);
  for (const id of realReport.uncoveredIds) {
    assert.equal(nonStrictRes.stdout.includes(id), true, `Expected uncovered ID ${id} in CLI output`);
  }

  // Real mounted declaration reconciliation now passes strict; negative synthetic fixtures remain below.
  const strictRes = spawnSync(
    process.execPath,
    [path.join(ROOT, 'scripts/check-all-slices-reconciliation.mjs'), '--strict'],
    { cwd: ROOT, encoding: 'utf8' }
  );
  assert.equal(strictRes.status, 0,strictRes.stderr);

  // Missing manifest exits 1
  const missingManifestRes = spawnSync(
    process.execPath,
    [path.join(ROOT, 'scripts/check-all-slices-reconciliation.mjs'), '--manifest', 'does/not/exist.ts'],
    { cwd: ROOT, encoding: 'utf8' }
  );
  assert.equal(missingManifestRes.status, 1);
  assert.match(missingManifestRes.stderr, /MISSING_MANIFEST/);

  // Temp fixture testing Hub snapshot (Base=72, covered=255, uncovered=33) + multi-export zero fake dupes + untruncated 33 IDs
  const tmpHubRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atithi-recon-hub-'));
  try {
    fs.mkdirSync(path.join(tmpHubRoot, 'src', 'navigation'), { recursive: true });
    const makeId = (i) => `buyer.mod${Math.floor(i / 20)}.dest${String(i).padStart(3, '0')}`;
    const all288 = Array.from({ length: 288 }, (_, i) => ({
      id: makeId(i),
      surface: 'BUYER',
      moduleId: `mod-${Math.floor(i / 20)}`,
      deliveryStatus: i < 72 ? 'WIRED' : 'NOT_AVAILABLE',
      capabilityStatus: 'API_READY',
      verificationStatus: 'UNVERIFIED',
    }));
    fs.writeFileSync(
      path.join(tmpHubRoot, 'src', 'navigation', 'manifest.ts'),
      `export const NAVIGATION_MANIFEST = [{ id: 'mod-0', surface: 'BUYER', label: 'B', group: 'G', order: 1, destinations: ${JSON.stringify(all288)} }];`,
      'utf8'
    );
    // 255 covered = 72 Base + 183 across remaining 8 slices, leaving exact 33 uncovered (>25!)
    const writeSliceFile = (fileName, exportPrefix, ids) => {
      fs.writeFileSync(
        path.join(tmpHubRoot, 'src', 'navigation', fileName),
        `export const ${exportPrefix}_BINDINGS = ${JSON.stringify(
          ids.map((id) => ({ destination: { id }, panelComponent: 'Panel', sectionKey: id }))
        )};
export const ${exportPrefix}_ENTRIES = ${exportPrefix}_BINDINGS.map((b) => b.destination);
export const ${exportPrefix}_DESTINATION_IDS = ${exportPrefix}_ENTRIES.map((d) => d.id);
export const ${exportPrefix}_BY_KEY = Object.fromEntries(${exportPrefix}_BINDINGS.map((b) => [b.destination.id, b]));`,
        'utf8'
      );
    };
    const sliceIds = (start, count) => Array.from({ length: count }, (_, idx) => makeId(start + idx));
    writeSliceFile('v4H2StandbyBindings.ts', 'V4_H2', sliceIds(72, 10));
    writeSliceFile('v4Governance034Bindings.ts', 'V4_034', sliceIds(82, 20));
    writeSliceFile('v4Finance09aBindings.ts', 'V4_035', sliceIds(102, 25));
    writeSliceFile('v4ReportsExports036Bindings.ts', 'V4_036', sliceIds(127, 47));
    writeSliceFile('v4FinalBatch1.ts', 'V4_B1', sliceIds(174, 24));
    writeSliceFile('v4FinalBatch2.ts', 'V4_B2', sliceIds(198, 20));
    writeSliceFile('v4FinalBatch3.ts', 'V4_FINAL_BATCH3', sliceIds(218, 27));
    writeSliceFile('v4DpdpGovernance038.ts', 'V4_038', sliceIds(245, 10));

    const hubReport = reconcileAllSlices({ rootDir: tmpHubRoot });
    assert.equal(hubReport.ok, true);
    assert.equal(hubReport.duplicateCollisions.length, 0);
    assert.equal(hubReport.unexpectedWinnerDeclarations.length, 0);
    assert.equal(hubReport.missingSlices.length, 0);
    const hubBySlice = Object.fromEntries(hubReport.sliceReports.map((s) => [s.sliceId, s]));
    assert.equal(hubBySlice.Base.uniqueCount, 72);
    assert.equal(hubReport.coveredUniqueCount, 255);
    assert.equal(hubReport.uncoveredCount, 33);
    assert.equal(hubBySlice['037_batch1'].count, 24, 'Multi-export arrays must not double-count');

    const hubCli = spawnSync(
      process.execPath,
      [path.join(ROOT, 'scripts/check-all-slices-reconciliation.mjs'), '--root', tmpHubRoot],
      { cwd: ROOT, encoding: 'utf8' }
    );
    assert.equal(hubCli.status, 0, hubCli.stderr);
    assert.equal(hubCli.stdout.includes('first 25 shown'), false);
    assert.match(hubCli.stdout, /UNCOVERED MANIFEST IDS \(total=33\):/);
    for (const id of sliceIds(255, 33)) {
      assert.equal(hubCli.stdout.includes(id), true, `Missing uncovered ID ${id} in CLI output`);
    }

    const strictIncompleteCli=spawnSync(process.execPath,[path.join(ROOT,'scripts/check-all-slices-reconciliation.mjs'),'--root',tmpHubRoot,'--strict'],{cwd:ROOT,encoding:'utf8'});
    assert.equal(strictIncompleteCli.status,1);
    // Complete remaining 33 IDs in 038_ -> --strict MUST pass when missingSlices=0 & uncovered=0
    writeSliceFile('v4DpdpGovernance038.ts', 'V4_038', sliceIds(245, 43));
    const strictCompleteCli = spawnSync(
      process.execPath,
      [path.join(ROOT, 'scripts/check-all-slices-reconciliation.mjs'), '--root', tmpHubRoot, '--strict'],
      { cwd: ROOT, encoding: 'utf8' }
    );
    assert.equal(strictCompleteCli.status, 0, strictCompleteCli.stderr);
  } finally {
    fs.rmSync(tmpHubRoot, { recursive: true, force: true });
  }

  // Temp fixture testing duplicate ID collision & unexpected 3rd-party winner rejection -> exit 1
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atithi-recon-dup-'));
  try {
    fs.mkdirSync(path.join(tmpRoot, 'src', 'navigation'), { recursive: true });
    fs.writeFileSync(
      path.join(tmpRoot, 'src', 'navigation', 'manifest.ts'),
      `export const NAVIGATION_MANIFEST = [{
        id: 'mod-a', surface: 'ADMIN', label: 'A', group: 'G', order: 1,
        destinations: [
          { id: 'admin.a.one', surface: 'ADMIN', moduleId: 'mod-a', deliveryStatus: 'WIRED', capabilityStatus: 'API_READY', verificationStatus: 'UNVERIFIED' },
          { id: 'admin.reports.fill-rate', surface: 'ADMIN', moduleId: 'mod-a', deliveryStatus: 'NOT_AVAILABLE', capabilityStatus: 'PLANNED_BACKEND', verificationStatus: 'UNVERIFIED' },
        ]
      }];`,
      'utf8'
    );
    fs.writeFileSync(
      path.join(tmpRoot, 'src', 'navigation', 'v4FinalBatch1.ts'),
      `export const BATCH1 = [{ id: 'admin.a.one' }, { id: 'admin.reports.fill-rate', winner: '037_batch1' }];`,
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
    assert.match(dupRun.stderr, /UNEXPECTED 3RD-PARTY WINNER DECLARATIONS/);
    assert.match(dupRun.stderr, /admin\.reports\.fill-rate/);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  // Temp fixture verifying `v4FinalBatch2.ts` is owned ONLY by `037_batch2` (never matched under `H.2`!)
  // and `--strict` fails when other slices are missing while non-strict passes cleanly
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

    const nonStrictBatch2Report = reconcileAllSlices({ rootDir: tmpBatch2Root, strict: false });
    assert.equal(nonStrictBatch2Report.ok, true);
    assert.equal(nonStrictBatch2Report.exitCode, 0);
    assert.equal(nonStrictBatch2Report.duplicateCollisions.length, 0);
    assert.equal(nonStrictBatch2Report.unknownIds.length, 0);
    assert.equal(nonStrictBatch2Report.uncoveredCount, 0);
    const batch2Slices = Object.fromEntries(nonStrictBatch2Report.sliceReports.map((s) => [s.sliceId, s]));
    assert.equal(batch2Slices['H.2'].present, false);
    assert.equal(batch2Slices['H.2'].count, 0);
    assert.equal(batch2Slices['037_batch2'].present, true);
    assert.equal(batch2Slices['037_batch2'].uniqueCount, 2);

    // Missing slices are fatal in `--strict` mode even when uncoveredCount === 0
    const strictBatch2Cli = spawnSync(
      process.execPath,
      [path.join(ROOT, 'scripts/check-all-slices-reconciliation.mjs'), '--root', tmpBatch2Root, '--strict'],
      { cwd: ROOT, encoding: 'utf8' }
    );
    assert.equal(strictBatch2Cli.status, 1);
    assert.match(strictBatch2Cli.stderr, /STRICT MODE FAILURE: missing slices/);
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
