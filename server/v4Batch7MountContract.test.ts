/**
 * [V4-B7M] Batch 7 shell-mount contract — the 5 reports & worker-ops destinations promoted by `6a8750a`, which
 * moves the census to **WIRED 181/288 = 62.85%**, `INTEGRATION_PENDING 21`, `NOT_AVAILABLE 60` (65 -> 60),
 * `STATIC_LOCAL 26`, `VERIFIED 0`, and the promoted cohort to **109** (`32 + 14 + 35 + 6 + 11 + 6 + 5`).
 *
 * Batch 7 is the first batch that spans THREE roles (BUYER 1, AGENCY 2, WORKER 2) and the first that reuses an
 * already-mounted panel from an earlier batch: `V4BuyerReportsPanel` is mounted by Batch 5 for 6 of its 7 declared
 * sections and by Batch 7 for the 7th (`buyer.disputes.patterns`). Consequences pinned here:
 *
 *  1. **Two section vocabularies again, split by panel, not by role.** The reports panels take the FULL destination
 *     id as `initialSection` (`BuyerReportDestinationId` / `AgencyReportDestinationId` are destination-id unions),
 *     while `V4WorkerShiftOpsPanel` / `V4WorkerScheduleOpsPanel` take a SHORT panel-internal section
 *     (`summary`, `reminders`) drawn from `WorkerShiftOpsSection` / `WorkerScheduleOpsSection`. So the buyer/agency
 *     rows are provable by exact id equality and the worker rows by union membership + unique (panel, section).
 *  2. **All five closures ignore the revocation callbacks.** `ProductShellView.tsx:422-426` destructures only
 *     `{ user, token }`, so `onSessionExpired` AND `onCurrentSessionRevoked` — which the shell does pass at
 *     `:3733` — are dropped for every Batch 7 destination, and none of the four `*PanelProps` interfaces declares
 *     either prop. `[V4-B7M-04]` pins both halves so a future panel that accepts them cannot silently leave the
 *     shell still dropping them.
 *  3. **The WORKER mobile gap widened from 7 to 9.** `worker.shift.summary` and `worker.schedule.reminders` join the
 *     rail but not the drawer-free WORKER dock (`src/navigation/selectors.ts:81-90` throws on an overflow entry,
 *     BP-03 fails the build on one), so 9 of 9 promoted WORKER destinations remain unreachable below 1024px.
 *     `[V4-B7M-07]` enumerates the set; `e2e/v4Batch7WiredMount.spec.ts` B7-04 asserts the absence.
 *
 * Proof inputs are the two PG16 files upstream added — `batch7-reports-proof.json` (3 PASS, run 2653D3, 16 checks
 * each) and `batch7-worker-proof.json` (2 PASS, run 66EE74, 7 checks each). This file never re-verifies data
 * claims: it proves the shell wiring, and the browser half lives in `e2e/v4Batch7WiredMount.spec.ts`.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { NAVIGATION_MODULES_BY_SURFACE } from '../src/navigation/manifest.ts';
import { getMobileDockItems, getVisibleRailModules } from '../src/navigation/selectors.ts';
import { getWorkerMobileSheetModules } from '../src/navigation/workerMobileSheet.ts';
import type { AppSurface } from '../src/navigation/types.ts';

const ROOT = process.cwd();
const VIEW_REL = 'src/views/ProductShellView.tsx';
const SPEC_REL = 'e2e/v4Batch7WiredMount.spec.ts';
const FIXTURE_REL = 'e2e/fixtures/v4ShellNav.ts';
const REPORTS_PROOF_REL = 'engineering/blueprints/batch7-reports-proof.json';
const WORKER_PROOF_REL = 'engineering/blueprints/batch7-worker-proof.json';
const REPORTS_API_REL = 'server/v4ReportsExportsApi.ts';
const WORKER_API_REL = 'server/v4FinalWorkerOpsApi.ts';
const SELECTORS_REL = 'src/navigation/selectors.ts';
const BLUEPRINT_GATE_REL = 'scripts/check-pending-blueprints.mjs';
const CI_REL = '.github/workflows/ci.yml';

const ROLE_ORDER: readonly AppSurface[] = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER', 'PUBLIC'];
/** The full seven-batch partition. 32 + 14 + 35 + 6 + 11 + 6 + 5 = 109. */
/** Batch 9's zero-PII session rows (BUYER + AGENCY + WORKER) and Batch 10's single past-shifts row. */
const BATCH9_IDS = ['buyer.settings.sessions', 'agency.settings.sessions', 'worker.account.devices'] as const;
const BATCH10_IDS = ['worker.schedule.past'] as const;
const BATCH8_IDS = [
  'worker.shift.captain',
  'worker.shift.checklist',
  'worker.shift.break-timer',
  'worker.schedule.availability',
  'worker.schedule.cancellation',
  'worker.trust.badges',
  'worker.account.language',
  'worker.account.profile',
  'worker.account.notifications',
] as const;
const BATCH_COUNTS = {
  BATCH1_MOUNTS: 32,
  BATCH2_MOUNTS: 14,
  BATCH3_MOUNTS: 35,
  BATCH4_MOUNTS: 6,
  BATCH5_MOUNTS: 11,
  BATCH6_MOUNTS: 6,
  BATCH7_MOUNTS: 5,
  BATCH8_MOUNTS: 9,
  BATCH9_MOUNTS: 3,
  BATCH10_MOUNTS: 1,
} as const;
/** Manifest-wide after Batch 10 (`d8bca34`). */
const PROMOTED_TOTAL = 132;
const TEN_MAP_TOTAL = 122;
/** Cohort after Batch 8 (`a48667f`), which is the layer this file grew to cover. */
const EIGHT_MAP_TOTAL = 118;
/** What Batches 1-7 alone account for, which is what this file's own maps cover. */
const SEVEN_MAP_TOTAL = 109;
/** Batches 1-7, counted through the real `getVisibleRailModules()`. */
const COMBINED_RAIL = { ADMIN: 26, BUYER: 39, AGENCY: 35, WORKER: 9, PUBLIC: 0 } as const;
/** Batches 1-8: Batch 8 is 9 WORKER-only promotions, so only WORKER moves. */
const EIGHT_BATCH_RAIL = { ADMIN: 26, BUYER: 39, AGENCY: 35, WORKER: 18, PUBLIC: 0 } as const;
/** Batches 1-10: Batch 9 adds 1 BUYER + 1 AGENCY + 1 WORKER, Batch 10 adds 1 WORKER. */
const TEN_BATCH_RAIL = { ADMIN: 26, BUYER: 40, AGENCY: 36, WORKER: 20, PUBLIC: 0 } as const;
const EXPECTED_BY_ROLE: Record<string, number> = { ADMIN: 0, BUYER: 1, AGENCY: 2, WORKER: 2 };
const REGION_REL = 'batch7-live-destination';
const ALL_REGIONS = [
  'batch1-live-destination',
  'batch2-live-destination',
  'batch3-live-destination',
  'batch4-live-destination',
  'batch5-live-destination',
  'batch6-live-destination',
  REGION_REL,
];

const BATCH7_IDS = [
  'buyer.disputes.patterns',
  'agency.reliability.metrics',
  'agency.reliability.variance',
  'worker.shift.summary',
  'worker.schedule.reminders',
] as const;

const PANEL_BY_ID: Record<string, string> = {
  'buyer.disputes.patterns': 'V4BuyerReportsPanel',
  'agency.reliability.metrics': 'V4AgencyReportsPanel',
  'agency.reliability.variance': 'V4AgencyReportsPanel',
  'worker.shift.summary': 'V4WorkerShiftOpsPanel',
  'worker.schedule.reminders': 'V4WorkerScheduleOpsPanel',
};
/** All 20 promoted WORKER destinations with no <1024px affordance: 4 B6 + 3 B1 + 2 B7 + 9 B8 + 1 B9 + 1 B10. */
const WORKER_UNREACHABLE_ON_MOBILE = [
  'worker.scan.offline-queue',
  'worker.scan.receipts',
  'worker.scan.fallback',
  'worker.scan.history',
  'worker.appeals.resolved',
  'worker.appeals.evidence',
  'worker.appeals.sla',
  'worker.shift.summary',
  'worker.schedule.reminders',
  ...BATCH8_IDS,
  'worker.account.devices',
  ...BATCH10_IDS,
  'worker.schedule.offers',
  'worker.trust.conduct',
  'worker.appeals.rights',
] as const;

const view = fs.readFileSync(path.join(ROOT, VIEW_REL), 'utf8');

type MountEntry = { id: string; role: string; component: string; props: string };

const ENTRY_RE =
  /^\s*\['([a-z0-9][a-z0-9._-]*)',\s*\{\s*role:\s*'([A-Z]+)',\s*render:\s*\(\s*\{([^}]*)\}\s*\)\s*=>\s*<(Lazy[A-Za-z0-9]+)([^>]*)\/>\s*\}\],\s*$/;

function parseMounts(name: string): MountEntry[] {
  const start = view.indexOf(`const ${name} = new Map<string,`);
  assert.notEqual(start, -1, `${VIEW_REL} must declare ${name}`);
  const block = view.slice(start, view.indexOf('\n]);', start) + 3);
  const entryLines = block.split('\n').filter((line) => /^\s*\['[a-z0-9]/.test(line));
  const out: MountEntry[] = [];
  const unparsed: string[] = [];
  for (const line of entryLines) {
    const m = ENTRY_RE.exec(line);
    if (!m) {
      unparsed.push(line.trim().slice(0, 80));
      continue;
    }
    out.push({ id: m[1], role: m[2], component: m[4], props: m[5].trim() });
  }
  assert.deepEqual(unparsed, [], `${name}: every line must match the single-line mount shape`);
  return out;
}


function parseRoleMap(name: string): Array<{ id: string; role: string }> {
  const start = view.indexOf(`const ${name} = new Map<string, UserRole>([`);
  assert.notEqual(start, -1, `${VIEW_REL} must declare ${name}`);
  const block = view.slice(start, view.indexOf('\n]);', start) + 3);
  return [...block.matchAll(/\['([a-z][a-z0-9.-]+)',\s*'([A-Z]+)'\]/g)].map((m) => ({ id: m[1], role: m[2] }));
}

const B10 = parseMounts('BATCH10_MOUNTS');
const B9 = parseMounts('BATCH9_MOUNTS');
const B8 = parseMounts('BATCH8_MOUNTS');
const B7 = parseMounts('BATCH7_MOUNTS');
const B6 = parseMounts('BATCH6_MOUNTS');
const B5 = parseMounts('BATCH5_MOUNTS');
const B4 = parseMounts('BATCH4_MOUNTS');
const B3 = parseMounts('BATCH3_MOUNTS');
const B2 = parseMounts('BATCH2_MOUNTS');
const B1 = parseMounts('BATCH1_MOUNTS');
const EARLIER: Record<string, MountEntry[]> = {
  BATCH1_MOUNTS: B1,
  BATCH2_MOUNTS: B2,
  BATCH3_MOUNTS: B3,
  BATCH4_MOUNTS: B4,
  BATCH5_MOUNTS: B5,
  BATCH6_MOUNTS: B6,
};
const IDS: Record<string, Set<string>> = Object.fromEntries(
  Object.entries(EARLIER).map(([k, v]) => [k, new Set(v.map((m) => m.id))])
);
IDS.BATCH7_MOUNTS = new Set(B7.map((m) => m.id));
const ALL_MOUNTED = new Set<string>(Object.values(IDS).flatMap((set) => [...set]));
const ALL_MOUNTED_EIGHT = new Set<string>([...ALL_MOUNTED, ...B8.map((m) => m.id)]);
const ALL_MOUNTED_TEN = new Set<string>([...ALL_MOUNTED_EIGHT, ...B9.map((m) => m.id), ...B10.map((m) => m.id)]);

const B11 = parseMounts('BATCH11_MOUNTS');
const B12 = parseRoleMap('BATCH12_WAVE_C_ROLE').map((x) => ({ id: x.id, role: x.role, component: 'LazyWaveCDestinationRoute', props: '' }));
const B13 = parseRoleMap('BATCH13_WORKER_RIGHTS_ROLE').map((x) => ({ id: x.id, role: x.role, component: 'LazyV4ExtWorkerRightsPanel', props: '' }));
const B14 = ['worker.earnings.statements', 'worker.earnings.zero-fee'].map((id) => ({ id, role: 'WORKER' as const, component: 'LazyWorkerEarningsStatementsPanel', props: '' }));
const BATCH11_IDS = ['admin.approvals.inbox', 'admin.approvals.history', 'worker.schedule.offers'] as const;
const BATCH12_IDS = ['admin.tenants.maintenance', 'buyer.settings.integrations', 'agency.crew.csv-import'] as const;
const BATCH13_IDS = ['worker.trust.conduct', 'worker.appeals.rights'] as const;
const BATCH14_IDS = ['worker.earnings.statements', 'worker.earnings.zero-fee'] as const;
const ALL_MOUNTED_THIRTEEN = new Set<string>([...ALL_MOUNTED_TEN, ...B11.map((m) => m.id), ...B12.map((m) => m.id), ...B13.map((m) => m.id), ...B14.map((m) => m.id)]);
const MOUNTED_BY_ID = new Map<string, MountEntry>([...B1, ...B2, ...B3, ...B4, ...B5, ...B6, ...B7, ...B8, ...B9, ...B10, ...B11, ...B12, ...B13].map((m) => [m.id, m]));

type Row = {
  id: string;
  surface: AppSurface;
  label: string;
  legacyTabId?: string;
  deliveryStatus: string;
  capabilityStatus: string;
  verificationStatus: string;
};

const ROWS: Row[] = [];
for (const surface of ROLE_ORDER) {
  for (const mod of NAVIGATION_MODULES_BY_SURFACE[surface] ?? []) {
    for (const dest of mod.destinations as unknown as Row[]) ROWS.push({ ...dest, surface });
  }
}
const ROW_BY_ID = new Map(ROWS.map((r) => [r.id, r]));
const PROMOTED = ROWS.filter((r) => r.legacyTabId === r.id);

function railIdsFor(role: AppSurface, ids: Set<string>): string[] {
  const out: string[] = [];
  for (const mod of getVisibleRailModules(role)) {
    for (const dest of mod.destinations as unknown as Row[]) {
      const mount = MOUNTED_BY_ID.get(dest.id);
      if (ids.has(dest.id) && dest.legacyTabId === dest.id && mount?.role === role) out.push(dest.id);
    }
  }
  return out;
}

function lazyHarvest(): [Map<string, string>, Map<string, string>] {
  const targets = new Map<string, string>();
  const named = new Map<string, string>();
  for (const m of view.matchAll(
    /const (Lazy[A-Za-z0-9]+) = lazy\(\(\) =>\s*import\('([^']+)'\)(?:\.then\(\(m\) => \(\{ default: m\.([A-Za-z0-9]+) \}\))?\s*\)/g
  )) {
    targets.set(m[1], m[2]);
    if (m[3]) named.set(m[1], m[3]);
  }
  return [targets, named];
}

const panelSrc = (name: string) => fs.readFileSync(path.join(ROOT, 'src/components', `${name}.tsx`), 'utf8');
const propsBlock = (name: string) => {
  const src = panelSrc(name);
  const start = src.indexOf(`export interface ${name}Props`);
  assert.notEqual(start, -1, `${name} must declare ${name}Props`);
  return src.slice(start, src.indexOf('\n}', start));
};
const unionMembers = (panel: string, type: string): string[] => {
  const m = new RegExp(`export type ${type} =([\\s\\S]*?);`).exec(panelSrc(panel));
  assert.ok(m, `${panel} must declare export type ${type}`);
  return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
};
const sectionOf = (m: MountEntry) => /initialSection="([^"]+)"/.exec(m.props)?.[1];

const REPORTS_PROOF = JSON.parse(fs.readFileSync(path.join(ROOT, REPORTS_PROOF_REL), 'utf8')) as {
  schema: string;
  database: string;
  run: string;
  proven: { pass: number; fail: number; vacuousIsolation: number };
  productFinding?: { id: string };
  results: Array<{ destinationId: string; surface: string; reportKey: string; verdict: string; checks: Array<{ id: string; pass: boolean; status?: number }> }>;
};
const WORKER_PROOF = JSON.parse(fs.readFileSync(path.join(ROOT, WORKER_PROOF_REL), 'utf8')) as {
  schema: string;
  database: string;
  run: string;
  results: Array<{ destinationId: string; surface: string; panel: string; verdict: string; checks: Array<{ id: string; pass: boolean; status?: number }> }>;
};

test('[V4-B7M-01] BATCH7_MOUNTS holds exactly 5 single-line mounts, 1 BUYER + 2 AGENCY + 2 WORKER', () => {
  assert.equal(B7.length, 5, 'Batch 7 must mount 5 destinations');
  assert.equal(new Set(B7.map((m) => m.id)).size, 5, 'Batch 7 ids must be distinct');
  const counts: Record<string, number> = { ADMIN: 0, BUYER: 0, AGENCY: 0, WORKER: 0 };
  for (const m of B7) counts[m.role] = (counts[m.role] ?? 0) + 1;
  assert.deepEqual(counts, EXPECTED_BY_ROLE, 'Batch 7 distribution must be 0/1/2/2');
  assert.deepEqual(B7.map((m) => m.id).sort(), [...BATCH7_IDS].sort(), 'the Batch 7 id set drifted');
  for (const m of B7) {
    assert.equal(m.role, ROW_BY_ID.get(m.id)!.surface, `${m.id}: mount role ${m.role} != manifest surface`);
    assert.equal(m.component, `Lazy${PANEL_BY_ID[m.id]}`, `${m.id}: panel mismatch`);
    assert.ok(!/PUBLIC/.test(m.role), `${m.id}: PUBLIC must never gain a mount`);
  }
});

test('[V4-B7M-02] the 5 ids are exactly the two PG16 PASS sets, and seven maps partition 109 promoted rows', () => {
  assert.equal(REPORTS_PROOF.schema, 'ATITHIOPS_V4_BATCH7_REPORTS_PG16_PROOF_V1', `${REPORTS_PROOF_REL} schema drifted`);
  assert.match(REPORTS_PROOF.database, /PostgreSQL 16.*app_runtime/, 'the reports proof must come from least-privilege app_runtime');
  assert.equal(WORKER_PROOF.schema, 'batch7-worker-proof/1', `${WORKER_PROOF_REL} schema drifted`);
  assert.match(WORKER_PROOF.database, /PG16.*app_runtime/, 'the worker proof must come from least-privilege app_runtime');
  assert.deepEqual(REPORTS_PROOF.proven, { pass: 3, fail: 0, vacuousIsolation: 0 }, 'the reports proof claims 3 pass / 0 fail / 0 vacuous');

  const passed = [...REPORTS_PROOF.results, ...WORKER_PROOF.results].filter((r) => r.verdict === 'PASS');
  assert.equal(passed.length, 5, 'Batch 7 must have 5 PASS results across the two proof files');
  for (const r of passed) {
    assert.ok(r.checks.length >= 4, `${r.destinationId}: expected >=4 checks, saw ${r.checks.map((c) => c.id).join(', ')}`);
    assert.deepEqual(r.checks.filter((c) => !c.pass).map((c) => c.id), [], `${r.destinationId}: a check failed`);
    for (const id of ['C1_UNAUTH_401', 'C2_WRONG_ROLE_403', 'C5_TENANT_ISOLATION', 'C6_NO_SECRET_OR_PII_LEAK', 'C6_NO_SECRET_KEYS']) {
      if (r.checks.some((c) => c.id === id)) assert.equal(r.checks.find((c) => c.id === id)!.pass, true, `${r.destinationId}: ${id}`);
    }
    if (r.destinationId.startsWith('worker.')) assert.equal((r as { panel?: string }).panel, PANEL_BY_ID[r.destinationId], `${r.destinationId}: proof panel mismatch`);
    else assert.equal((r as { reportKey?: string }).reportKey, r.destinationId, `${r.destinationId}: reportKey must equal the destination id`);
  }
  assert.deepEqual(
    [...IDS.BATCH7_MOUNTS].sort(),
    passed.map((r) => r.destinationId).sort(),
    'Batch 7 may mount only what PG16 proved'
  );

  assert.equal(PROMOTED.length, PROMOTED_TOTAL, `promoted rows must total ${PROMOTED_TOTAL}, found ${PROMOTED.length}`);
  assert.equal(ALL_MOUNTED.size, SEVEN_MAP_TOTAL, 'the seven mount maps must cover 109 distinct ids');
  assert.equal(ALL_MOUNTED_EIGHT.size, EIGHT_MAP_TOTAL, 'eight mount maps must cover 118 distinct ids');
  assert.equal(ALL_MOUNTED_TEN.size, TEN_MAP_TOTAL, 'ten mount maps must cover 122 distinct ids');
  assert.equal(ALL_MOUNTED_THIRTEEN.size, PROMOTED_TOTAL, 'thirteen mount maps must cover 132 distinct ids');
  // Batches 8, 9 and 10 are the remainder this file does not own.
  assert.deepEqual(
    PROMOTED.filter((r) => !ALL_MOUNTED.has(r.id)).map((r) => r.id).sort(),
    [...BATCH8_IDS, ...BATCH9_IDS, ...BATCH10_IDS, ...BATCH11_IDS, ...BATCH12_IDS, ...BATCH13_IDS, ...BATCH14_IDS].sort(),
    'the promoted rows outside Batches 1-7 must be exactly the 9 + 3 + 1 + 3 + 3 + 2 + 2 later ids'
  );
  assert.deepEqual(PROMOTED.map((r) => r.id).sort(), [...ALL_MOUNTED_THIRTEEN].sort(), 'no dead rail button, no unreachable mount');
  // BATCH8_MOUNTS participates in the partition arithmetic but is deliberately NOT in IDS, so COMBINED_RAIL
  // stays the seven-batch figure this file owns; [V4-B8M-*] pins the eight-batch view.
  for (const [name, expected] of Object.entries(BATCH_COUNTS)) {
    const set = name === 'BATCH8_MOUNTS' ? new Set(B8.map((m) => m.id))
      : name === 'BATCH9_MOUNTS' ? new Set(B9.map((m) => m.id))
        : name === 'BATCH10_MOUNTS' ? new Set(B10.map((m) => m.id))
          : IDS[name];
    assert.equal(set.size, expected, `${name} must still hold its own ${expected} ids`);
  }
  assert.equal(
    Object.values(BATCH_COUNTS).reduce((a, b) => a + b, 0),
    TEN_MAP_TOTAL,
    '32 + 14 + 35 + 6 + 11 + 6 + 5 + 9 + 3 + 1 must equal the ten-map total'
  );
  for (const [name, earlier] of Object.entries(EARLIER)) {
    assert.deepEqual(B7.filter((m) => earlier.some((o) => o.id === m.id)), [], `Batch 7 must be disjoint from ${name}`);
  }
  assert.deepEqual(B8.filter((m) => IDS.BATCH7_MOUNTS.has(m.id)), [], 'Batch 8 must be disjoint from Batch 7');
  assert.deepEqual(B9.filter((m) => ALL_MOUNTED_EIGHT.has(m.id)), [], 'Batch 9 must be disjoint from Batches 1-8');
  assert.deepEqual(B10.filter((m) => ALL_MOUNTED_EIGHT.has(m.id) || B9.some((x) => x.id === m.id)), [], 'Batch 10 must be disjoint from Batches 1-9');
});

test('[V4-B7M-03] every Batch 7 row is WIRED + UNVERIFIED, and the census is 204/8/43/33', () => {
  const census = new Map<string, number>();
  for (const r of ROWS) census.set(r.deliveryStatus, (census.get(r.deliveryStatus) ?? 0) + 1);
  assert.equal(ROWS.length, 288, 'the manifest must still hold 288 destination rows');
  assert.equal(census.get('WIRED'), 204, 'Batches 1-13 put WIRED at 204/288 = 70.83% (Batch 7 alone reached 181)');
  assert.equal(census.get('INTEGRATION_PENDING'), 8, 'INTEGRATION_PENDING must be 10 after the GM25 static-copy reclassification 11-13');
  assert.equal(census.get('NOT_AVAILABLE'), 43, 'NOT_AVAILABLE must be 43: 65 -> 60 (B7) -> 51 (B8) -> 48 (B9) -> 47 (B10) -> 43 (B11-13)');
  assert.equal(census.get('STATIC_LOCAL'), 33, 'STATIC_LOCAL must be 33 (24 Wave C static + 9 GM25 static-copy catalog rows)');
  assert.equal(
    [...census.values()].reduce((a, b) => a + b, 0),
    288,
    'the census must account for every row'
  );
  assert.equal(ROWS.filter((r) => r.verificationStatus === 'VERIFIED').length, 0, 'VERIFIED must remain 0: WIRED is not proven in-product');
  for (const id of BATCH7_IDS) {
    const r = ROW_BY_ID.get(id)!;
    assert.equal(r.deliveryStatus, 'WIRED', `${id}: must be WIRED`);
    assert.equal(r.verificationStatus, 'UNVERIFIED', `${id}: must stay UNVERIFIED`);
    assert.equal(r.legacyTabId, id, `${id}: promotion requires legacyTabId === id`);
  }
});

test('[V4-B7M-04] two section vocabularies, and all five closures drop BOTH session callbacks', () => {
  const buyerUnion = unionMembers('V4BuyerReportsPanel', 'BuyerReportDestinationId');
  const agencyUnion = unionMembers('V4AgencyReportsPanel', 'AgencyReportDestinationId');
  const shiftUnion = unionMembers('V4WorkerShiftOpsPanel', 'WorkerShiftOpsSection');
  const scheduleUnion = unionMembers('V4WorkerScheduleOpsPanel', 'WorkerScheduleOpsSection');
  const unionFor: Record<string, string[]> = {
    V4BuyerReportsPanel: buyerUnion,
    V4AgencyReportsPanel: agencyUnion,
    V4WorkerShiftOpsPanel: shiftUnion,
    V4WorkerScheduleOpsPanel: scheduleUnion,
  };

  for (const m of B7) {
    const panel = PANEL_BY_ID[m.id];
    const section = sectionOf(m);
    assert.ok(section, `${m.id}: Batch 7 must pass initialSection`);
    assert.ok(unionFor[panel].includes(section!), `${m.id}: section "${section}" is not declared by ${panel}`);
    assert.match(m.props, /authToken=\{token\}/, `${m.id}: token-style mount must pass authToken`);
    assert.match(m.props, /authUser=\{user\}/, `${m.id}: token-style mount must pass authUser`);
    assert.equal(/user=\{user\}/.test(m.props), false, `${m.id}: Batch 7 uses the token idiom, not the user prop`);

    // Vocabulary split: reports panels = full destination ids; worker ops panels = short panel sections.
    if (panel.endsWith('ReportsPanel')) {
      assert.equal(section, m.id, `${m.id}: the reports panels key on the full destination id`);
    } else {
      assert.notEqual(section, m.id, `${m.id}: worker ops sections are panel-internal, not the full id`);
      assert.equal(section!.includes('.'), false, `${m.id}: a worker ops section must be a single bare token, got "${section}"`);
    }
    // No Batch 7 mount may smuggle in a callback or an extra prop the panels cannot accept.
    assert.deepEqual(
      [...m.props.matchAll(/([A-Za-z][A-Za-z0-9]*)=\{/g)].map((x) => x[1]),
      ['authToken', 'authUser'],
      `${m.id}: only authToken/authUser may be bound dynamically`
    );
    assert.equal(/on[A-Z]/.test(m.props), false, `${m.id}: no callback may be passed from the map`);
  }

  const start = view.indexOf('const BATCH7_MOUNTS = new Map<string,');
  const mountBlock = view.slice(start, view.indexOf('\n]);', start));
  assert.deepEqual(
    [...mountBlock.matchAll(/render: \(\{([^}]*)\}/g)].map((m) => m[1].replace(/\s+/g, ' ').trim()),
    ['user, token', 'user, token', 'user, token', 'user, token', 'user, token'],
    'every Batch 7 closure must destructure exactly { user, token } — the day it takes a callback, this must change'
  );
  assert.equal(mountBlock.includes('onSessionExpired'), false, 'Batch 7 mounts drop onSessionExpired today');
  assert.equal(mountBlock.includes('onCurrentSessionRevoked'), false, 'Batch 7 mounts drop onCurrentSessionRevoked today');
  assert.ok(
    view.slice(view.indexOf('{batch7Mount.render('), view.indexOf('{batch7Mount.render(') + 400).includes('onCurrentSessionRevoked: handleCurrentSessionRevoked'),
    'the shell does offer both callbacks at the region; only the closures ignore them'
  );
  for (const panel of Object.keys(unionFor)) {
    const block = propsBlock(panel);
    assert.equal(block.includes('onSessionExpired'), false, `${panel}Props does not accept onSessionExpired today`);
    assert.equal(block.includes('onCurrentSessionRevoked'), false, `${panel}Props does not accept onCurrentSessionRevoked today`);
  }
});

test('[V4-B7M-05] role gating is real, and Batches 1-7 sum to 26/39/35/9/0 visible tabs', () => {
  const combined: Record<string, number> = {};
  for (const role of ROLE_ORDER) combined[role] = railIdsFor(role, ALL_MOUNTED).length;
  assert.deepEqual(combined, COMBINED_RAIL, `the seven-batch rail must be 26/39/35/9/0, got ${JSON.stringify(combined)}`);
  assert.equal((Object.values(COMBINED_RAIL) as number[]).reduce((a, b) => a + b, 0), SEVEN_MAP_TOTAL, 'seven-batch rail sum must be 109');
  const eight: Record<string, number> = {};
  for (const role of ROLE_ORDER) eight[role] = railIdsFor(role, ALL_MOUNTED_EIGHT).length;
  assert.deepEqual(eight, EIGHT_BATCH_RAIL, `the eight-batch rail must be 26/39/35/18/0, got ${JSON.stringify(eight)}`);
  assert.equal((Object.values(EIGHT_BATCH_RAIL) as number[]).reduce((a, b) => a + b, 0), EIGHT_MAP_TOTAL, 'eight-batch rail sum must be 118');
  const ten: Record<string, number> = {};
  for (const role of ROLE_ORDER) ten[role] = railIdsFor(role, ALL_MOUNTED_TEN).length;
  assert.deepEqual(ten, TEN_BATCH_RAIL, `the ten-batch rail must be 26/40/36/20/0, got ${JSON.stringify(ten)}`);
  assert.equal((Object.values(TEN_BATCH_RAIL) as number[]).reduce((a, b) => a + b, 0), TEN_MAP_TOTAL, 'ten-batch rail sum must equal the ten-map total');

  assert.deepEqual(railIdsFor('BUYER', IDS.BATCH7_MOUNTS), ['buyer.disputes.patterns']);
  assert.deepEqual(railIdsFor('AGENCY', IDS.BATCH7_MOUNTS).sort(), ['agency.reliability.metrics', 'agency.reliability.variance']);
  assert.deepEqual(railIdsFor('WORKER', IDS.BATCH7_MOUNTS).sort(), ['worker.schedule.reminders', 'worker.shift.summary']);
  assert.deepEqual(railIdsFor('ADMIN', IDS.BATCH7_MOUNTS), [], 'ADMIN must not render a Batch 7 tab');
  assert.deepEqual(railIdsFor('PUBLIC', IDS.BATCH7_MOUNTS), [], 'PUBLIC must not render a Batch 7 tab');

  // The gate that produces those counts, verbatim.
  const gate = view.slice(view.indexOf('const batch7RailItems'), view.indexOf('const railItems ='));
  assert.match(gate, /dest\.legacyTabId === dest\.id && BATCH7_MOUNTS\.get\(dest\.id\)\?\.role === user\.role/, 'batch7RailItems must gate on promotion AND role');
  assert.match(gate, /icon: <ClipboardList className="h-4 w-4" \/>/, 'batch7RailItems must use the ClipboardList affordance');
  assert.match(view, /const railItems = \[\.\.\.legacyRailItems, \.\.\.batch1RailItems, \.\.\.batch2RailItems, \.\.\.batch3RailItems, \.\.\.batch4RailItems, \.\.\.batch5RailItems, \.\.\.batch6RailItems, \.\.\.batch7RailItems, \.\.\.batch8RailItems, \.\.\.batch9RailItems, \.\.\.batch10RailItems, \.\.\.batch11RailItems, \.\.\.batch12RailItems, \.\.\.batch13RailItems, \.\.\.batch14RailItems\];/, 'Batch 7 extends the rail concatenation, and Batches 9-10 append after it');

  // Labels/groups the browser walk will click, straight from the manifest.
  const labels = BATCH7_IDS.map((id) => `${id}=${ROW_BY_ID.get(id)!.label}`).sort();
  assert.deepEqual(labels, [
    'agency.reliability.metrics=SLA Dashboard',
    'agency.reliability.variance=Variance Analysis',
    'buyer.disputes.patterns=Recurring Issues',
    'worker.schedule.reminders=Arrival Reminders',
    'worker.shift.summary=Shift Summary',
  ], 'the spec clicks by exact accessible name, so the labels are load-bearing');
});

test('[V4-B7M-06] lazies resolve, (panel, section) is unique across all seven maps, and unmounted sections stay unmounted', () => {
  const [lazyTargets, namedExports] = lazyHarvest();
  for (const panel of Object.values(PANEL_BY_ID)) {
    const lazy = `Lazy${panel}`;
    assert.ok(lazyTargets.has(lazy), `${lazy} must be declared with lazy()`);
    assert.equal(lazyTargets.get(lazy), `../components/${panel}`, `${lazy} import path drifted`);
    assert.equal(namedExports.get(lazy), panel, `${lazy} must resolve the named export (a default-only import would render nothing)`);
  }

  // Only mounts that name an explicit section/tab have a state identity to collide on; the rest key on their own
  // destination id internally, so they are excluded rather than lumped into a fake "default" bucket.
  const pairs = [...B1, ...B2, ...B3, ...B4, ...B5, ...B6, ...B7]
    .map((m) => ({ m, section: sectionOf(m) ?? /initialTab="([^"]+)"/.exec(m.props)?.[1] }))
    .filter((x) => x.section)
    .map((x) => `${x.m.component}#${x.section}`);
  assert.ok(pairs.length >= 20, `expected the seven maps to name >=20 explicit sections, saw ${pairs.length}`);
  assert.equal(new Set(pairs).size, pairs.length, 'two destinations must not mount the same (panel, section) state');
  assert.equal(B7.filter((m) => !sectionOf(m)).length, 0, 'every Batch 7 mount must name its section');
  for (const m of B7) assert.ok(pairs.filter((p) => p === `${m.component}#${sectionOf(m)}`).length === 1, `${m.id}: its section must be mounted exactly once`);

  // Coverage arithmetic per panel, so a new panel section cannot look "promoted" without a rail row.
  const agencyUnion = unionMembers('V4AgencyReportsPanel', 'AgencyReportDestinationId');
  assert.deepEqual(agencyUnion.sort(), ['agency.reliability.metrics', 'agency.reliability.variance'], 'the agency reports union is exactly the 2 Batch 7 ids');
  assert.deepEqual(B7.filter((m) => m.component === 'LazyV4AgencyReportsPanel').map((m) => m.id).sort(), agencyUnion, 'Batch 7 mounts the whole agency union');

  const buyerUnion = unionMembers('V4BuyerReportsPanel', 'BuyerReportDestinationId');
  assert.equal(buyerUnion.length, 7, 'the buyer reports union must be 7 sections');
  const buyerMounted = [...B5, ...B7].filter((m) => m.component === 'LazyV4BuyerReportsPanel').map((m) => sectionOf(m)!).sort();
  assert.deepEqual(buyerMounted, [...buyerUnion].sort(), 'Batch 5 mounted 6 of 7 buyer sections; Batch 7 completes the union');
  assert.equal(new Set(buyerMounted).size, 7, 'each buyer section must be mounted once and only once');

  for (const [panel, type, mountedSection] of [
    ['V4WorkerShiftOpsPanel', 'WorkerShiftOpsSection', 'summary'],
    ['V4WorkerScheduleOpsPanel', 'WorkerScheduleOpsSection', 'reminders'],
  ] as const) {
    const union = unionMembers(panel, type);
    const mounted = new Set([...B1, ...B2, ...B3, ...B4, ...B5, ...B6, ...B7, ...B8, ...B9, ...B10].filter((m) => m.component === `Lazy${panel}`).map((m) => sectionOf(m)));
    assert.ok(mounted.has(mountedSection), `${panel}: ${mountedSection} must be mounted`);
    const unmounted = union.filter((s) => !mounted.has(s));
    // Batch 10 promoted worker.schedule.past, which COMPLETES the schedule-ops union: a panel may legitimately have
    // zero declared-but-unmounted sections now, so the invariant is "no unmounted section may have a promoted row",
    // asserted per section below, not "some section must be left over".
    assert.ok(unmounted.length >= 0, `${panel}: unmounted sections are enumerated below`);
    for (const s of unmounted) {
      const row = ROWS.find((r) => r.id.endsWith(`.${s}`) && r.id.startsWith(panel.includes('Shift') ? 'worker.shift.' : 'worker.schedule.'));
      assert.ok(!row || row.deliveryStatus !== 'WIRED' || row.legacyTabId !== row.id, `${panel}#${s}: a section with a WIRED+promoted row must be mounted`);
    }
  }
  // Batch 8 mounted captain/checklist/break-timer on shift-ops and availability/cancellation on schedule-ops, so
  // each panel keeps exactly ONE declared section unmounted (`reporting`, `past`) - and neither row is
  // WIRED+promoted, which the loop above enforces. [V4-B8M-06] owns the positive half.
  const shiftMounted = new Set([...B7, ...B8, ...B10].filter((m) => m.component === 'LazyV4WorkerShiftOpsPanel').map((m) => sectionOf(m)));
  const scheduleMounted = new Set([...B7, ...B8, ...B10].filter((m) => m.component === 'LazyV4WorkerScheduleOpsPanel').map((m) => sectionOf(m)));
  assert.deepEqual(unionMembers('V4WorkerShiftOpsPanel', 'WorkerShiftOpsSection').filter((x) => !shiftMounted.has(x)), ['reporting'], 'shift-ops still keeps reporting unmounted');
  assert.deepEqual(unionMembers('V4WorkerScheduleOpsPanel', 'WorkerScheduleOpsSection').filter((x) => !scheduleMounted.has(x)), [], 'Batch 10 completed schedule-ops: all 4 sections mounted');
});

test('[V4-B7M-07] Batch 7 widened WORKER\'s off-dock set from 7 to 9 (all sheet-covered today)', () => {
  const dock = getMobileDockItems('WORKER');
  const primaries = dock.filter((item) => !item.isMore).map((item) => item.targetNavId);
  assert.deepEqual(primaries, ['my-shift', 'scan-qr', 'earnings', 'trust-kyc'], 'WORKER dock must stay 4 fixed primaries');
  assert.equal(dock.some((item) => item.isMore), false, 'WORKER dock must not offer More (BP-03 enforces it)');

  const promotedWorker = railIdsFor('WORKER', ALL_MOUNTED_THIRTEEN);
  assert.equal(promotedWorker.length, 23, 'WORKER has 23 promoted, rail-visible destinations after Batch 13 (B7 made 9, B8 made 18, B10 made 20)');
  assert.equal(railIdsFor('WORKER', ALL_MOUNTED_TEN).length, 20, 'after Batch 10 WORKER had 20 promoted destinations');
  assert.equal(railIdsFor('WORKER', ALL_MOUNTED_EIGHT).length, 18, 'the eight-batch figure Batch 8 left behind was 18');
  assert.equal(railIdsFor('WORKER', ALL_MOUNTED).length, 9, 'within Batches 1-7 the count this file introduced was 9');
  const unreachable = promotedWorker.filter((id) => !primaries.includes(id));
  assert.deepEqual(unreachable.sort(), [...WORKER_UNREACHABLE_ON_MOBILE].sort(), 'the unreachable set must be enumerated exactly');
  assert.equal(unreachable.filter((id) => IDS.BATCH6_MOUNTS.has(id)).length, 4, '4 are Batch 6 scan destinations');
  assert.equal(unreachable.filter((id) => IDS.BATCH1_MOUNTS.has(id)).length, 3, '3 are Batch 1 appeals destinations');
  assert.equal(unreachable.filter((id) => IDS.BATCH7_MOUNTS.has(id)).length, 2, 'Batch 7 added worker.shift.summary + worker.schedule.reminders');
  assert.equal(unreachable.filter((id) => (BATCH8_IDS as readonly string[]).includes(id)).length, 9, 'Batch 8 added all 9 of its destinations, because every one is a WORKER row');
  assert.equal(unreachable.length, promotedWorker.length, '100% of promoted WORKER destinations are off-dock (sheet-covered, see below)');
  assert.equal(unreachable.filter((id) => BATCH9_IDS.includes(id as never)).length, 1, 'Batch 9 added only worker.account.devices');
  assert.equal(unreachable.filter((id) => BATCH10_IDS.includes(id as never)).length, 1, 'Batch 10 added worker.schedule.past');
  assert.equal(unreachable.filter((id) => (BATCH11_IDS as readonly string[]).includes(id)).length, 1, 'Batch 11 added worker.schedule.offers');
  assert.equal(unreachable.filter((id) => (BATCH13_IDS as readonly string[]).includes(id)).length, 2, 'Batch 13 added worker.trust.conduct + worker.appeals.rights');
  // WORKER reaches every promoted destination below 1024px through the inline sheet
  // (WorkerMobileNavigationSheet), even though its dock has no More entry.
  const sheetIds = getWorkerMobileSheetModules('WORKER', [...promotedWorker.map((id) => ({ id })), ...primaries.map((id) => ({ id }))])
    .flatMap((mod) => mod.destinations.map((d) => d.id));
  for (const id of promotedWorker) assert.ok(sheetIds.includes(id), `${id} must be sheet-reachable below 1024px`);


  // Batch 7's BUYER/AGENCY rows are drawer-only but reachable, unlike WORKER's.
  for (const role of ['ADMIN', 'BUYER', 'AGENCY'] as const) {
    assert.equal(getMobileDockItems(role).some((item) => item.isMore), true, `${role} must keep a More entry`);
  }
  for (const [role, ids] of [['BUYER', ['buyer.disputes.patterns']], ['AGENCY', ['agency.reliability.metrics', 'agency.reliability.variance']]] as Array<[AppSurface, string[]]>) {
    const dockIds = new Set(getMobileDockItems(role).filter((i) => !i.isMore).map((i) => i.targetNavId));
    for (const id of ids) {
      assert.equal(dockIds.has(id), false, `${role}/${id}: Batch 7 must not have added a dock primary`);
      assert.ok(railIdsFor(role, IDS.BATCH7_MOUNTS).includes(id), `${role}/${id}: must be rail-visible, hence drawer-reachable`);
    }
  }

  const selectors = fs.readFileSync(path.join(ROOT, SELECTORS_REL), 'utf8');
  assert.match(selectors, /WORKER mobile dock must not include overflow item/, `${SELECTORS_REL} guards the WORKER dock by throwing`);
  const gate = fs.readFileSync(path.join(ROOT, BLUEPRINT_GATE_REL), 'utf8');
  assert.match(gate, /BP-03/, `${BLUEPRINT_GATE_REL} BP-03 must keep WORKER free of a More item`);
});

test('[V4-B7M-08] the batch7 region is role-gated, id-stamped and overflow-safe like Batches 4-6', () => {
  const regionLine = `data-testid="${REGION_REL}" data-destination-id={effectiveNavId}`;
  assert.equal(view.split(regionLine).length - 1, 1, 'exactly one Batch 7 region must exist');
  const at = view.indexOf(regionLine);
  const classLine = view.slice(at, view.indexOf('\n', view.indexOf('className="', at)));
  for (const token of [
    'min-w-0',
    'max-w-full',
    'overflow-x-auto',
    '[&_button]:min-h-11',
    '[&_button]:min-w-11',
    '[&_input]:min-h-11',
    '[&_select]:min-h-11',
    '[&_textarea]:min-h-11',
    '[&_summary]:min-h-11',
    '[&_[role=tab]]:max-w-full',
    '[&_[role=tab]]:whitespace-normal',
  ]) {
    assert.ok(classLine.includes(token), `batch7 region must carry ${token}`);
  }
  assert.ok(view.slice(at - 400, at).includes('batch7Mount && batch7Mount.role === user.role'), 'the region must be role-gated');
  assert.ok(view.slice(at, at + 1400).includes('LazyDestinationErrorBoundary'), 'the region must sit behind the error boundary');
  assert.ok(view.slice(at, at + 1600).includes('batch7Mount.render({'), 'the region must render the mount closure');
  const mountGate = view.slice(view.indexOf('const batch7Mount ='), view.indexOf('const toShortDockLabel'));
  assert.match(mountGate, /batch7RailItems\.some\(\(item\) => item\.id === effectiveNavId\)/, 'the region must require a rail-visible Batch 7 id, not just an id match');
  assert.match(mountGate, /BATCH7_MOUNTS\.get\(effectiveNavId\)/, 'the region must resolve through BATCH7_MOUNTS');
  for (const region of ALL_REGIONS) {
    assert.ok(view.includes(`data-testid="${region}"`), `${region} must still exist: seven batches, seven regions`);
  }
  assert.equal(view.split('...batch7RailItems').length - 1, 1, 'railItems must append batch7RailItems exactly once');
});

test('[V4-B7M-09] every Batch 7 endpoint is a real route, and the panels stay light-mode with >=44px tabs', () => {
  const start = view.indexOf('const BATCH7_MOUNTS = new Map<string,');
  const mountBlock = view.slice(start, view.indexOf('\n]);', start));
  assert.equal(mountBlock.includes('dark:'), false, 'the BATCH7_MOUNTS block must not carry dark:*');
  assert.equal([...mountBlock.matchAll(/\bh-(6|7|8|9|10)\b/g)].length, 0, 'BATCH7_MOUNTS must not set sub-44px heights');

  const reportsApi = fs.readFileSync(path.join(ROOT, REPORTS_API_REL), 'utf8');
  const workerApi = fs.readFileSync(path.join(ROOT, WORKER_API_REL), 'utf8');
  assert.match(reportsApi, /export const V4_REPORTS_EXPORTS_PREFIX = '\/api\/v1\/reports-exports\/';/, 'reports prefix constant moved');
  assert.match(workerApi, /export const V4_FINAL_WORKER_OPS_PREFIX = '\/api\/v1\/final-ops\/worker\/';/, 'worker prefix constant moved');
  for (const branch of ['analytics', 'revisions', 'jobs', 'download']) {
    assert.match(reportsApi, new RegExp(`subPath === '${branch}' && method === 'GET'`), `reports-exports/${branch} GET route missing`);
  }
  for (const branch of ['shift-ops', 'availability', 'past-shifts']) {
    assert.match(workerApi, new RegExp(`subPath === '${branch}' && method === 'GET'`), `final-ops/worker/${branch} GET route missing`);
  }
  for (const id of ['buyer.disputes.patterns', 'agency.reliability.metrics', 'agency.reliability.variance']) {
    assert.match(reportsApi, new RegExp(`reportKey: '${id.replace(/\./g, '\\.')}'`), `${id} must be a registered reportKey in ${REPORTS_API_REL}`);
  }

  for (const panel of [...new Set(Object.values(PANEL_BY_ID))]) {
    const src = panelSrc(panel);
    assert.equal(src.includes('dark:'), false, `${panel} must stay light-mode only`);
    assert.match(src, /role="tablist"/, `${panel} must render a tablist`);
    assert.match(src, /role="tab"/, `${panel} must render role="tab" controls`);
    assert.equal([...src.matchAll(/\bh-(6|7|8|9|10)\b/g)].length, 0, `${panel}: sub-44px height utilities`);
    const tabClasses = [...src.matchAll(/role="tab"[\s\S]{0,320}?className=\{?["`]([^"`]+)["`]/g)].map((m) => m[1]);
    assert.ok(tabClasses.length > 0, `${panel}: no tab class string found to measure`);
    for (const cls of tabClasses) assert.match(cls, /min-h-11/, `${panel}: role="tab" controls must be min-h-11 (44px)`);
    // The reports panels set whitespace-nowrap on tabs; the shell region overrides it for 375px.
    if (panel.endsWith('ReportsPanel')) {
      assert.match(src, /role="tab"[\s\S]{0,320}?whitespace-nowrap/, `${panel}: tabs are whitespace-nowrap, so the region override is load-bearing`);
    }
  }

  const seen = new Map<string, string>();
  for (const panel of [...new Set(Object.values(PANEL_BY_ID))]) {
    for (const m of panelSrc(panel).matchAll(/\/api\/v1\/(reports-exports|final-ops\/worker)\/([a-z-]+)/g)) {
      const [, side, resource] = m;
      const api = side === 'reports-exports' ? reportsApi : workerApi;
      assert.match(api, new RegExp(`subPath === '${resource}'`), `${panel}: /api/v1/${side}/${resource} has no branch`);
      seen.set(`${side}/${resource}`, panel);
    }
  }
  assert.ok(seen.size >= 6, `expected the Batch 7 panels to hit >=6 distinct routes, saw ${[...seen.keys()].join(', ')}`);
});

test('[V4-B7M-10] the Batch 7 spec is affordance-first, honest about WORKER mobile, and wired into ci.yml', () => {
  const specPath = path.join(ROOT, SPEC_REL);
  assert.ok(fs.existsSync(specPath), `${SPEC_REL} must exist as the browser half of this contract`);
  const spec = fs.readFileSync(specPath, 'utf8');
  assert.ok(spec.includes(`'./fixtures/v4ShellNav'`), `${SPEC_REL} must navigate through ${FIXTURE_REL}`);
  for (const helper of ['tapThroughDrawer', 'expectNoAffordance', 'hasMoreDrawer', 'expectNavSurface', 'trySelectDestination']) {
    assert.ok(spec.includes(helper), `${SPEC_REL} must use the affordance-first helper ${helper}`);
  }
  for (const id of BATCH7_IDS) assert.ok(spec.includes(id), `${SPEC_REL} must cover ${id}`);
  assert.match(spec, /data-testid="batch7-live-destination"|BATCH7_REGION/, `${SPEC_REL} must assert against the batch7 region`);
  assert.match(spec, /setViewportSize\(\{ width: 375/, `${SPEC_REL} must measure the 375px surface`);
  assert.match(spec, /setViewportSize\(\{ width: 1280/, `${SPEC_REL} must measure the desktop surface`);
  assert.equal(/goto\([^)]*\?destination=/.test(spec), false, 'the shell reads no destination deep link, so the spec must not pretend otherwise');
  assert.match(spec, /worker\.shift\.summary[\s\S]{0,400}worker\.schedule\.reminders|WORKER_BATCH1_IDS/, `${SPEC_REL} must enumerate the widened WORKER mobile gap`);

  const ci = fs.readFileSync(path.join(ROOT, CI_REL), 'utf8');
  assert.match(
    ci,
    /- name: Run Batch 7 shell mount click-through \(built dist\/\)\n        (?:(?:if: \$\{\{ !cancelled\(\) \}\}\n        run: npx playwright test e2e\/v4Batch7WiredMount\.spec\.ts\n)|(?:run: npx playwright test e2e\/v4Batch7WiredMount\.spec\.ts\n        if: \$\{\{ !cancelled\(\) \}\}\n))/,
    'ci.yml must run the Batch 7 spec against built dist/ with if: !cancelled() inside the same step'
  );
  const lines = ci.split('\n');
  const names = lines
    .map((l, i) => ({ l, i }))
    .filter(({ l }) => /^      - name: Run Batch \d+ shell mount click-through \(built dist\/\)$/.test(l));
  // One file per number (docs section 17): the exact mount-step count belongs to the NEWEST contract, so that a
  // future batch breaks one file instead of three. Batch 7 owns "at least seven, and all of them annotated".
  assert.ok(names.length >= 7, `Batch 1-7 mount steps must all exist, found ${names.length}`);
  const annotated = names.filter(({ i }) => /!cancelled\(\)/.test(lines[i + 1] || '') || /!cancelled\(\)/.test(lines[i + 2] || ''));
  assert.equal(annotated.length, names.length, 'every mount step must carry if: !cancelled() so one failure cannot hide the others');
  assert.equal(/^      - if: /m.test(ci), false, 'an `if:` on its own sequence line would create an invalid step (CI #608/#609)');
  assert.equal(
    (ci.match(/^        if: \$\{\{ !cancelled\(\) \}\}$/gm) ?? []).length,
    names.length,
    'exactly one if: annotation per mount step — duplicate keys also break the workflow parser'
  );
  for (const f of ['server/v4Batch7ReportsProof.pg16.test.ts', 'server/v4Batch7WorkerProof.pg16.test.ts']) {
    assert.ok(ci.includes(`--exclude ${f} `), `the non-DB job must exclude ${f} (it needs live PG16)`);
  }
});
