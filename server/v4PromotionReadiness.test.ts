import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  READINESS_STATUSES,
  evaluateNotAvailablePromotionReadiness,
} from '../scripts/check-not-available-promotion-ready.mjs';

const ROOT = process.cwd();
const SCRIPT_PATH = path.join(ROOT, 'scripts', 'check-not-available-promotion-ready.mjs');

function makeTempFixtureRoot(fn: (tmpRoot: string) => void): void {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atithi-promo-ready-'));
  try {
    fn(tmpRoot);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

function writeFile(root: string, relPath: string, content: string): void {
  const full = path.join(root, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
}

test('[V4-PROMO-01] Reconciles exact 288/288 manifest totals with zero fake WIRED promotions on live workspace', () => {
  const report = evaluateNotAvailablePromotionReadiness({ rootDir: ROOT });

  // Exact 288/288 manifest parity
  assert.equal(report.manifestTotals.totalDestinations, 288);
  assert.equal(report.manifestTotals.reconciledSum, 288);
  assert.equal(report.manifestTotals.wiredCount, 190);
  assert.equal(report.manifestTotals.notAvailableCount, 51);
  assert.equal(report.manifestTotals.verifiedCount, 0);
  // Manifest carries four delivery statuses; the exact breakdown must cover all 288.
  assert.deepEqual(report.reconciliation288.statusCounts, {
    WIRED: 190,
    NOT_AVAILABLE: 51,
    INTEGRATION_PENDING: 21,
    STATIC_LOCAL: 26,
  });
  assert.equal(
    Object.values(report.reconciliation288.statusCounts).reduce((a, b) => a + b, 0),
    288
  );
  assert.deepEqual(report.manifestTotals.surfaceTotals, {
    ADMIN: 70,
    BUYER: 68,
    AGENCY: 69,
    WORKER: 48,
    PUBLIC: 33,
  });

  // Exact 288/288 cross-slice reconciliation
  assert.equal(report.reconciliation288.ok, true);
  assert.equal(report.reconciliation288.manifestTotal, 288);
  assert.equal(
    report.reconciliation288.coveredUniqueCount + report.reconciliation288.uncoveredCount,
    288
  );
  assert.equal(report.reconciliation288.unresolvedCollisions, 0);
  assert.equal(report.reconciliation288.unknownIds, 0);
  assert.deepEqual(report.reconciliation288.evidenceFailures, []);
  assert.deepEqual(report.reconciliation288.fakeWiredViolations, []);

  // Real disk artifact honesty (zero fabricated Wave C files)
  assert.equal(report.artifactsInspected.migrations033.present, true);
  assert.ok(
    report.artifactsInspected.migrations033.files.some((f) =>
      f.file.startsWith('db/migrations/033')
    )
  );
  assert.equal(report.artifactsInspected.chunkCRegistry.present, true);
  assert.equal(report.artifactsInspected.chunkCRegistry.totalScopedDestinations, 74);

  const apiByPath = new Map(
    report.artifactsInspected.waveCServerApis.map((a) => [a.path, a])
  );
  assert.equal(apiByPath.get('server/waveCApi.ts')?.present, true);
  assert.equal(apiByPath.get('server/v4ReportsExportsApi.ts')?.present, true);
  assert.equal(apiByPath.get('server/v4FinalWorkerOpsApi.ts')?.present, true);
  assert.equal(apiByPath.get('server/v4ReportsExportsApi.ts')?.tablesVerified, true);
  assert.equal(apiByPath.get('server/v4FinalWorkerOpsApi.ts')?.tablesVerified, true);

  // Strict closed-enum statuses across all 51 NOT_AVAILABLE destinations
  assert.equal(report.destinations.length, 51);
  const statusCounts: Record<
    'READY_FOR_INTEGRATION_PENDING' | 'EXTERNAL_CREDENTIAL_GATED' | 'STATIC_LOCAL' | 'MISSING_EVIDENCE',
    number
  > = {
    READY_FOR_INTEGRATION_PENDING: 0,
    EXTERNAL_CREDENTIAL_GATED: 0,
    STATIC_LOCAL: 0,
    MISSING_EVIDENCE: 0,
  };
  const allowedSet = new Set<string>(READINESS_STATUSES);
  const seenIds = new Set<string>();

  for (const entry of report.destinations) {
    assert.equal(seenIds.has(entry.id), false, `Duplicate evaluated id: ${entry.id}`);
    seenIds.add(entry.id);
    assert.equal(entry.manifestDeliveryStatus, 'NOT_AVAILABLE');
    assert.equal(entry.manifestVerificationStatus, 'UNVERIFIED');
    assert.equal(entry.promotedToWired, false, `${entry.id} must never be fake-promoted to WIRED`);
    assert.equal(allowedSet.has(entry.readinessStatus), true, `Unexpected status ${entry.readinessStatus}`);
    assert.notEqual(entry.readinessStatus as string, 'WIRED');
    assert.notEqual(entry.readinessStatus as string, 'VERIFIED');
    statusCounts[entry.readinessStatus as keyof typeof statusCounts] += 1;
  }

  assert.deepEqual(report.waveCScopeSummary.countsByStatus, statusCounts);
  assert.equal(
    statusCounts.READY_FOR_INTEGRATION_PENDING +
      statusCounts.EXTERNAL_CREDENTIAL_GATED +
      statusCounts.STATIC_LOCAL +
      statusCounts.MISSING_EVIDENCE,
    51
  );
  // Batch 7 promoted all 5 READY rows (3 report panels + 2 worker sections, each with a PG16 proof); none remain.
  assert.equal(statusCounts.READY_FOR_INTEGRATION_PENDING, 0);
  assert.ok(statusCounts.EXTERNAL_CREDENTIAL_GATED > 0);
  assert.ok(statusCounts.STATIC_LOCAL > 0);
  assert.ok(statusCounts.MISSING_EVIDENCE > 0);
});

test('[V4-PROMO-02] CLI outputs single valid JSON object and respects --strict exit semantics', () => {
  const res = spawnSync(process.execPath, [SCRIPT_PATH, '--compact'], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024,
  });
  assert.equal(res.status, 0, `CLI exited non-zero: ${res.stderr}`);
  const parsed = JSON.parse(res.stdout) as ReturnType<
    typeof evaluateNotAvailablePromotionReadiness
  >;
  assert.equal(parsed.manifestTotals.totalDestinations, 288);
  assert.equal(parsed.destinations.length, 51);
  assert.equal(parsed.policy.zeroFakeWiredEnforced, true);

  const strictRes = spawnSync(process.execPath, [SCRIPT_PATH, '--strict', '--compact'], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024,
  });
  assert.equal(
    strictRes.status,
    parsed.waveCScopeSummary.countsByStatus.MISSING_EVIDENCE > 0 ? 1 : 0
  );
});

test('[V4-PROMO-03] Inspects src/navigation/waveC/, waveCE2eApi/Batch2/Batch3, and db/migrations/033* dynamically without fake WIRED promotions', () => {
  makeTempFixtureRoot((tmpRoot) => {
    writeFile(
      tmpRoot,
      'src/navigation/manifest.ts',
      `
export const NAVIGATION_MANIFEST = [
  {
    id: 'admin-ops',
    surface: 'ADMIN',
    label: 'Ops',
    group: 'Ops',
    order: 1,
    destinations: [
      { id: 'admin.command.overview', surface: 'ADMIN', moduleId: 'admin-ops', label: 'Overview', description: 'Live', legacyTabId: 'command-centre', capabilityStatus: 'API_READY', deliveryStatus: 'WIRED', verificationStatus: 'UNVERIFIED', mobilePrimary: true, showInCommandPalette: true, order: 1 },
      { id: 'admin.command.city-board', surface: 'ADMIN', moduleId: 'admin-ops', label: 'City', description: 'Wave C ready', capabilityStatus: 'PLANNED_BACKEND', deliveryStatus: 'NOT_AVAILABLE', verificationStatus: 'UNVERIFIED', mobilePrimary: false, showInCommandPalette: false, order: 2 },
      { id: 'admin.finance.payout-batches', surface: 'ADMIN', moduleId: 'admin-ops', label: 'Payouts', description: 'Ext gated', capabilityStatus: 'PLANNED_BACKEND', deliveryStatus: 'NOT_AVAILABLE', verificationStatus: 'UNVERIFIED', mobilePrimary: false, showInCommandPalette: false, order: 3 },
      { id: 'admin.command.sla-timers', surface: 'ADMIN', moduleId: 'admin-ops', label: 'SLA', description: 'Missing API/UI', capabilityStatus: 'PLANNED_BACKEND', deliveryStatus: 'NOT_AVAILABLE', verificationStatus: 'UNVERIFIED', mobilePrimary: false, showInCommandPalette: false, order: 4 },
      { id: 'public.overview.guide', surface: 'PUBLIC', moduleId: 'admin-ops', label: 'Guide', description: 'Static local', capabilityStatus: 'PLANNED_BACKEND', deliveryStatus: 'NOT_AVAILABLE', verificationStatus: 'UNVERIFIED', mobilePrimary: false, showInCommandPalette: false, order: 5 },
    ],
  },
];
`
    );
    writeFile(
      tmpRoot,
      'src/navigation/legacyBindings.ts',
      `export const LEGACY_TAB_BINDINGS = [{ destinationId: 'admin.command.overview', legacyTabId: 'command-centre' }];`
    );
    writeFile(
      tmpRoot,
      'src/components/CityBoardPanel.tsx',
      `export function CityBoardPanel() { return null; } export default CityBoardPanel;`
    );
    writeFile(
      tmpRoot,
      'src/views/StaticGuideView.tsx',
      `export function StaticGuideView() { return null; } export default StaticGuideView;`
    );
    writeFile(
      tmpRoot,
      'src/navigation/waveC/index.ts',
      `
export const WAVE_C_BINDINGS = [
  { id: 'admin.command.city-board', modulePath: '../../components/CityBoardPanel', deliveryStatus: 'NOT_AVAILABLE', verificationStatus: 'UNVERIFIED' },
  { id: 'admin.finance.payout-batches', modulePath: '../../components/CityBoardPanel', externalGates: ['RAZORPAY_NPCI_DBT_GATE'], deliveryStatus: 'NOT_AVAILABLE', verificationStatus: 'UNVERIFIED' },
  { id: 'public.overview.guide', modulePath: '../../views/StaticGuideView', staticLocal: true, deliveryStatus: 'NOT_AVAILABLE', verificationStatus: 'UNVERIFIED' },
];
`
    );
    writeFile(
      tmpRoot,
      'db/migrations/033_v4_08s5_s6_security_provider_pipeline.sql',
      `CREATE TABLE IF NOT EXISTS atithi_product_v1.city_board_rollups (id uuid PRIMARY KEY);`
    );
    writeFile(
      tmpRoot,
      'server/waveCE2eApi.ts',
      `
export const ROUTE = '/api/v1/wave-c/city-board';
export async function queryCity(pool: { query: (sql: string) => Promise<unknown> }) {
  return pool.query('SELECT id FROM atithi_product_v1.city_board_rollups /* admin.command.city-board */');
}
`
    );
    writeFile(
      tmpRoot,
      'server/waveCBatch2Api.ts',
      `export const ROUTE_B2 = '/api/v1/wave-c/batch2';`
    );
    writeFile(
      tmpRoot,
      'server/waveCBatch3Api.ts',
      `export const ROUTE_B3 = '/api/v1/wave-c/batch3';`
    );
    writeFile(
      tmpRoot,
      'server/waveCE2e.test.ts',
      `// coverage for admin.command.city-board`
    );
    writeFile(
      tmpRoot,
      'engineering/blueprints/pendingBlueprints.ts',
      `
export const PENDING_BLUEPRINTS = {
  'admin.command.city-board': { waveId: 'V4-08F.1', externalGates: [] },
  'admin.finance.payout-batches': { waveId: 'EXTERNAL_GATED', externalGates: ['RAZORPAY_NPCI_DBT_GATE'] },
  'admin.command.sla-timers': { waveId: 'V4-08F.1', externalGates: [] },
  'public.overview.guide': { waveId: 'V4-09D', externalGates: [] },
};
`
    );

    const report = evaluateNotAvailablePromotionReadiness({ rootDir: tmpRoot });
    assert.equal(report.manifestTotals.totalDestinations, 5);
    assert.equal(report.manifestTotals.wiredCount, 1);
    assert.equal(report.manifestTotals.notAvailableCount, 4);
    assert.equal(report.reconciliation288.fakeWiredViolations.length, 0);
    assert.equal(report.artifactsInspected.waveCDir.present, true);
    assert.equal(report.artifactsInspected.waveCDir.declaredCount, 3);
    assert.equal(report.artifactsInspected.migrations033.present, true);

    const byId = new Map(report.destinations.map((d) => [d.id, d]));
    assert.equal(byId.get('admin.command.city-board')?.readinessStatus, 'READY_FOR_INTEGRATION_PENDING');
    assert.equal(byId.get('admin.command.city-board')?.promotedToWired, false);
    assert.equal(byId.get('admin.finance.payout-batches')?.readinessStatus, 'EXTERNAL_CREDENTIAL_GATED');
    assert.equal(byId.get('public.overview.guide')?.readinessStatus, 'STATIC_LOCAL');
    assert.equal(byId.get('admin.command.sla-timers')?.readinessStatus, 'MISSING_EVIDENCE');
  });
});

test('[V4-PROMO-04] Fails closed on fake WIRED or fake VERIFIED promotions without real evidence', () => {
  makeTempFixtureRoot((tmpRoot) => {
    writeFile(
      tmpRoot,
      'src/navigation/manifest.ts',
      `
export const NAVIGATION_MANIFEST = [
  {
    id: 'admin-ops',
    surface: 'ADMIN',
    label: 'Ops',
    group: 'Ops',
    order: 1,
    destinations: [
      { id: 'admin.command.city-board', surface: 'ADMIN', moduleId: 'admin-ops', label: 'Fake', description: 'Fake wired', capabilityStatus: 'PLANNED_BACKEND', deliveryStatus: 'NOT_AVAILABLE', verificationStatus: 'VERIFIED', evidenceRef: 'ci:bogus', mobilePrimary: false, showInCommandPalette: false, order: 1 },
      { id: 'admin.command.sla-timers', surface: 'ADMIN', moduleId: 'admin-ops', label: 'Fake2', description: 'Unbound wired', capabilityStatus: 'API_READY', deliveryStatus: 'WIRED', verificationStatus: 'UNVERIFIED', mobilePrimary: false, showInCommandPalette: false, order: 2 },
    ],
  },
];
`
    );
    writeFile(
      tmpRoot,
      'src/navigation/waveC/bad.ts',
      `
export const BAD_WAVE_C = [
  { id: 'admin.command.city-board', modulePath: '../../components/MissingPanel', deliveryStatus: 'WIRED', verificationStatus: 'VERIFIED' },
];
`
    );
    writeFile(tmpRoot, 'engineering/blueprints/pendingBlueprints.ts', `export const PENDING_BLUEPRINTS = {};`);

    const report = evaluateNotAvailablePromotionReadiness({ rootDir: tmpRoot });
    assert.equal(report.reconciliation288.ok, false);
    assert.ok(report.reconciliation288.evidenceFailures.length >= 1);
    assert.ok(report.reconciliation288.fakeWiredViolations.length >= 3);

    const cli = spawnSync(process.execPath, [SCRIPT_PATH, '--root', tmpRoot, '--compact'], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    assert.equal(cli.status, 1, 'CLI must exit 1 on fake WIRED / VERIFIED violations');
  });
});
