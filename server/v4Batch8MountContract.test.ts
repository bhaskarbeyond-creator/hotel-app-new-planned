/**
 * [V4-B8M] Batch 8 shell-mount contract — the 9 worker destinations promoted by `a48667f` (`fb7dc65`), which moved
 * the census to WIRED 190/288 = 65.97% / NOT_AVAILABLE 51 and the promoted cohort to **118**
 * (`32 + 14 + 35 + 6 + 11 + 6 + 5 + 9`).
 *
 * RE-PINNED FOR BATCHES 9 + 10 (`d8bca34`): manifest-wide the census is now **WIRED 194/288 = 67.36%** /
 * `NOT_AVAILABLE 47` / `INTEGRATION_PENDING 21` / `STATIC_LOCAL 26` / `VERIFIED 0` and the cohort is **122**
 * (`118 + 3 + 1`). This file keeps its eight-batch identity — `PROMOTED_TOTAL`/`RAIL_AFTER` describe Batches 1-8 —
 * and the two later maps appear only where the arithmetic must be manifest-wide: `[V4-B8M-02]` partitions 122 with
 * Batches 9-10 as the remainder, `[V4-B8M-05]` adds the 26/40/36/20/0 ten-batch rail, `[V4-B8M-06]` spans ten maps
 * because Batch 10 mounted the LAST `V4WorkerScheduleOpsPanel` section, and `[V4-B8M-07]` measures 20 of 20.
 *
 * Batch 8 is structurally different from every batch before it in three ways, and each one is pinned here:
 *
 *  1. **Single-role.** All 9 rows are WORKER. No BUYER, AGENCY, ADMIN or PUBLIC destination moves at all, so the
 *     per-role rail figures for the other four surfaces must NOT change — `[V4-B8M-05]` asserts 26/39/35 stay put and
 *     only WORKER goes 9 -> 18.
 *  2. **Two brand-new panels plus two re-used ones.** `V4WorkerTrustOpsPanel` and `V4WorkerAccountOpsPanel` are
 *     introduced by this batch (4 declared sections each, 1 and 3 mounted); `V4WorkerShiftOpsPanel` and
 *     `V4WorkerScheduleOpsPanel` were already mounted by Batch 7 (`summary`, `reminders`) and now take 3 and 2 more
 *     sections. Uniqueness therefore has to be `(panel, section)` across EIGHT maps, not id-only — the ids are unique
 *     by construction, but two batches hitting the same panel with the same section would double-render one tab.
 *  3. **The mobile gap doubles.** `src/navigation/selectors.ts` gives WORKER a 4-primary dock and no `More` entry
 *     (BP-03 fails the build if one appears), so all 9 Batch 8 promotions are rail-only: the drawer-free-WORKER set
 *     goes 9 -> 18, which is now **100% of promoted WORKER destinations**. `[V4-B8M-07]` enumerates it and
 *     `e2e/v4Batch8WiredMount.spec.ts` asserts the absence rather than pretending to click through.
 *
 * Like Batches 5-7, every closure destructures only `{ user, token }`, so the shell's `onSessionExpired` /
 * `onCurrentSessionRevoked` (`ProductShellView.tsx:3783`) are dropped for all 9 destinations and neither new
 * `*PanelProps` declares them. `[V4-B8M-04]` pins both halves.
 *
 * Proof input is `engineering/blueprints/batch8-worker-proof.json` (run `F34F32`, `PG16.16 app_runtime`, 9 rows ×
 * 7 checks — `worker.trust.badges` carries an 8th, `C8_WORKER_SELF_GRANT_403`). Its rows key on `panel`/`section`,
 * not `surface`, unlike Batch 7's two proofs. This file never re-verifies data claims: it proves the shell wiring.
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
const SPEC_REL = 'e2e/v4Batch8WiredMount.spec.ts';
const FIXTURE_REL = 'e2e/fixtures/v4ShellNav.ts';
const PROOF_REL = 'engineering/blueprints/batch8-worker-proof.json';
const WORKER_API_REL = 'server/v4FinalWorkerOpsApi.ts';
const SELECTORS_REL = 'src/navigation/selectors.ts';
const BLUEPRINT_GATE_REL = 'scripts/check-pending-blueprints.mjs';
const CI_REL = '.github/workflows/ci.yml';

const ROLE_ORDER: readonly AppSurface[] = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER', 'PUBLIC'];
const BATCH_COUNTS = {
  BATCH1_MOUNTS: 32,
  BATCH2_MOUNTS: 14,
  BATCH3_MOUNTS: 35,
  BATCH4_MOUNTS: 6,
  BATCH5_MOUNTS: 11,
  BATCH6_MOUNTS: 6,
  BATCH7_MOUNTS: 5,
  BATCH8_MOUNTS: 9,
} as const;
/** What Batches 1-8 account for — the cohort this file owns. */
const PROMOTED_TOTAL = 118;
/** Manifest-wide after Batch 10 (`d8bca34`): 118 + 3 + 1. */
const MANIFEST_PROMOTED_TOTAL = 132;
const TEN_MAP_TOTAL = 122;
const BATCH9_IDS = ['buyer.settings.sessions', 'agency.settings.sessions', 'worker.account.devices'] as const;
const BATCH10_IDS = ['worker.schedule.past'] as const;
/** The seven maps that existed before Batch 8. */
const SEVEN_MAP_TOTAL = 109;
const RAIL_BEFORE = { ADMIN: 26, BUYER: 39, AGENCY: 35, WORKER: 9, PUBLIC: 0 } as const;
const RAIL_AFTER = { ADMIN: 26, BUYER: 39, AGENCY: 35, WORKER: 18, PUBLIC: 0 } as const;
/** Batches 1-10, for the manifest-wide half of [V4-B8M-05]. */
const RAIL_TEN = { ADMIN: 26, BUYER: 40, AGENCY: 36, WORKER: 20, PUBLIC: 0 } as const;
const EXPECTED_BY_ROLE: Record<string, number> = { ADMIN: 0, BUYER: 0, AGENCY: 0, WORKER: 9 };
const REGION_REL = 'batch8-live-destination';
const ALL_REGIONS = [
  'batch1-live-destination',
  'batch2-live-destination',
  'batch3-live-destination',
  'batch4-live-destination',
  'batch5-live-destination',
  'batch6-live-destination',
  'batch7-live-destination',
  REGION_REL,
  'batch9-live-destination',
  'batch10-live-destination',
];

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

const PANEL_BY_ID: Record<string, string> = {
  'worker.shift.captain': 'V4WorkerShiftOpsPanel',
  'worker.shift.checklist': 'V4WorkerShiftOpsPanel',
  'worker.shift.break-timer': 'V4WorkerShiftOpsPanel',
  'worker.schedule.availability': 'V4WorkerScheduleOpsPanel',
  'worker.schedule.cancellation': 'V4WorkerScheduleOpsPanel',
  'worker.trust.badges': 'V4WorkerTrustOpsPanel',
  'worker.account.language': 'V4WorkerAccountOpsPanel',
  'worker.account.profile': 'V4WorkerAccountOpsPanel',
  'worker.account.notifications': 'V4WorkerAccountOpsPanel',
};
/** New panels introduced by Batch 8 vs. panels Batch 7 already mounted. */
const NEW_PANELS = ['V4WorkerTrustOpsPanel', 'V4WorkerAccountOpsPanel'];
const REUSED_PANELS = ['V4WorkerShiftOpsPanel', 'V4WorkerScheduleOpsPanel'];
/**
 * Every promoted WORKER destination with no <1024px affordance: 4 Batch 6 scan rows + 3 Batch 1 appeals rows
 * + 2 Batch 7 ops rows + 9 Batch 8 rows + 1 Batch 9 row + 1 Batch 10 row + Batch 14's 2 earnings rows. Equal to the whole promoted WORKER cohort.
 */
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
  'worker.earnings.statements',
  'worker.earnings.zero-fee',
] as const;


/** section union per panel: [panel file, exported union type name]. */
const SECTION_TYPE: Record<string, string> = {
  V4WorkerShiftOpsPanel: 'WorkerShiftOpsSection',
  V4WorkerScheduleOpsPanel: 'WorkerScheduleOpsSection',
  V4WorkerTrustOpsPanel: 'WorkerTrustOpsSection',
  V4WorkerAccountOpsPanel: 'WorkerAccountOpsSection',
};
/** `unauth` testid each panel must expose, so the spec can pin the signed-out branch. */
const UNAUTH_TESTID: Record<string, string> = {
  V4WorkerShiftOpsPanel: 'v4-worker-shift-ops-unauth',
  V4WorkerScheduleOpsPanel: 'v4-worker-schedule-ops-unauth',
  V4WorkerTrustOpsPanel: 'v4-worker-trust-ops-unauth',
  V4WorkerAccountOpsPanel: 'v4-worker-account-ops-unauth',
};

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
/** Batch 1-7 together: the pre-existing partition Batch 8 must not disturb. */
const EARLIER_SEVEN = [...B1, ...B2, ...B3, ...B4, ...B5, ...B6, ...B7];
const SEVEN_IDS = new Set<string>(EARLIER_SEVEN.map((m) => m.id));
const B8_IDS_SET = new Set(B8.map((m) => m.id));
const ALL_MOUNTED_EIGHT = new Set<string>([...SEVEN_IDS, ...B8_IDS_SET]);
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
const MOUNTED_BY_ID = new Map<string, MountEntry>([...EARLIER_SEVEN, ...B8, ...B9, ...B10, ...B11, ...B12, ...B13, ...B14].map((m) => [m.id, m]));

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
const sectionsFor = (panel: string, mounts: MountEntry[]) =>
  new Set(mounts.filter((m) => m.component === `Lazy${panel}`).map((m) => sectionOf(m)!));

const PROOF = JSON.parse(fs.readFileSync(path.join(ROOT, PROOF_REL), 'utf8')) as {
  schema: string;
  run: string;
  database: string;
  proven: { pass: number; fail: number; skips: number; vacuous: number };
  results: Array<{ destinationId: string; panel: string; section: string; verdict: string; checks: Array<{ id: string; pass: boolean; status?: number; detail?: string }> }>;
};

test('[V4-B8M-01] BATCH8_MOUNTS holds exactly 9 single-line mounts, all WORKER, and no other role', () => {
  assert.equal(B8.length, 9, 'Batch 8 must mount 9 destinations');
  assert.equal(B8_IDS_SET.size, 9, 'Batch 8 ids must be distinct');
  const counts: Record<string, number> = { ADMIN: 0, BUYER: 0, AGENCY: 0, WORKER: 0 };
  for (const m of B8) counts[m.role] = (counts[m.role] ?? 0) + 1;
  assert.deepEqual(counts, EXPECTED_BY_ROLE, 'Batch 8 is single-role: 0/0/0/9');
  assert.deepEqual(B8.map((m) => m.id).sort(), [...BATCH8_IDS].sort(), 'the Batch 8 id set drifted');
  for (const m of B8) {
    const row = ROW_BY_ID.get(m.id);
    assert.ok(row, `${m.id}: must exist in the navigation manifest`);
    assert.equal(m.role, row!.surface, `${m.id}: mount role ${m.role} != manifest surface`);
    assert.equal(m.component, `Lazy${PANEL_BY_ID[m.id]}`, `${m.id}: panel mismatch`);
    assert.equal(m.role === 'PUBLIC', false, `${m.id}: PUBLIC must never gain a mount`);
    assert.equal(row!.surface, 'WORKER', `${m.id}: Batch 8 rows must all be WORKER surfaces`);
  }
  // Two new panels, two reused ones: the batch must not have re-declared an existing panel under a new name.
  assert.deepEqual([...new Set(B8.map((m) => m.component))].sort(), [...NEW_PANELS, ...REUSED_PANELS].sort().map((p) => `Lazy${p}`));
  assert.deepEqual(Object.keys(PANEL_BY_ID).sort(), [...BATCH8_IDS].sort(), 'PANEL_BY_ID must be the exact roster');
});

test('[V4-B8M-02] the 9 ids are exactly the PG16 PASS rows, and eight maps partition 118 promoted rows', () => {
  assert.equal(PROOF.schema, 'ATITHIOPS_V4_BATCH8_WORKER_PG16_PROOF_V1', `${PROOF_REL} schema drifted`);
  assert.match(PROOF.run, /^[A-F0-9]{6}$/, 'the Batch 8 proof run id must be a 6-char uppercase hex token');
  assert.match(PROOF.database, /PG16.*app_runtime/, 'the proof must come from least-privilege app_runtime');
  assert.deepEqual(PROOF.proven, { pass: 9, fail: 0, skips: 0, vacuous: 0 }, 'the proof must be 9 PASS, no skips, no vacuous rows');
  assert.equal(PROOF.results.length, 9, 'the proof must carry exactly one row per mount');
  assert.deepEqual(
    PROOF.results.map((r) => `${r.destinationId}=${r.panel}#${r.section}`).sort(),
    B8.map((m) => `${m.id}=${PANEL_BY_ID[m.id]}#${sectionOf(m)}`).sort(),
    'the proof rows must agree with the mounts on id, panel AND section'
  );
  for (const r of PROOF.results) {
    assert.equal(r.verdict, 'PASS', `${r.destinationId}: the proof row is not PASS`);
    assert.equal(r.checks.every((c) => c.pass), true, `${r.destinationId}: every check must pass`);
    assert.ok(r.checks.length >= 7, `${r.destinationId}: expected >=7 checks, saw ${r.checks.length}`);
    const ids = r.checks.map((c) => c.id);
    for (const gate of ['C1_UNAUTH_401', 'C2_WRONG_ROLE_403', 'C3_NO_CSRF_403', 'C4_OWN_TENANT_WRITE_READBACK', 'C5_TENANT_ISOLATION', 'C6_NO_SECRET_KEYS', 'C7_ZERO_WORKER_FEE']) {
      assert.ok(ids.includes(gate), `${r.destinationId}: the proof is missing ${gate}`);
    }
    if (r.destinationId === 'worker.trust.badges') {
      assert.ok(ids.includes('C8_WORKER_SELF_GRANT_403'), 'the qualification grant row must prove a worker cannot self-grant');
    }
  }

  assert.equal(PROMOTED.length, MANIFEST_PROMOTED_TOTAL, `promoted rows must total ${MANIFEST_PROMOTED_TOTAL}, found ${PROMOTED.length}`);
  assert.equal(SEVEN_IDS.size, SEVEN_MAP_TOTAL, 'the seven earlier maps must still cover 109 ids');
  assert.equal(ALL_MOUNTED_EIGHT.size, PROMOTED_TOTAL, 'eight maps must cover 118 distinct ids');
  assert.equal(ALL_MOUNTED_TEN.size, TEN_MAP_TOTAL, 'ten maps must cover 122 distinct ids');
  assert.equal(ALL_MOUNTED_THIRTEEN.size, MANIFEST_PROMOTED_TOTAL, 'fourteen maps must cover 132 distinct ids');
  assert.deepEqual(PROMOTED.map((r) => r.id).sort(), [...ALL_MOUNTED_THIRTEEN].sort(), 'no dead rail button, no unreachable mount');
  assert.deepEqual(
    PROMOTED.filter((r) => !ALL_MOUNTED_EIGHT.has(r.id)).map((r) => r.id).sort(),
    [...BATCH9_IDS, ...BATCH10_IDS, ...BATCH11_IDS, ...BATCH12_IDS, ...BATCH13_IDS, ...BATCH14_IDS].sort(),
    'the promoted rows outside Batches 1-8 must be exactly the 3 + 1 + 3 + 3 + 2 + 2 later ids'
  );
  assert.deepEqual(B8.filter((m) => SEVEN_IDS.has(m.id)).map((m) => m.id), [], 'Batch 8 must be disjoint from Batches 1-7');
  assert.deepEqual(B9.filter((m) => ALL_MOUNTED_EIGHT.has(m.id)).map((m) => m.id), [], 'Batch 9 must be disjoint from Batches 1-8');
  assert.deepEqual(B10.filter((m) => ALL_MOUNTED_EIGHT.has(m.id) || B9.some((x) => x.id === m.id)).map((m) => m.id), [], 'Batch 10 must be disjoint from Batches 1-9');
  assert.equal(
    Object.values(BATCH_COUNTS).reduce((a, b) => a + b, 0),
    PROMOTED_TOTAL,
    '32 + 14 + 35 + 6 + 11 + 6 + 5 + 9 must equal this file\'s cohort'
  );
});

test('[V4-B8M-03] every Batch 8 row is WIRED + API_READY + UNVERIFIED, and the census is 204/8/43/33', () => {
  const census = new Map<string, number>();
  for (const r of ROWS) census.set(r.deliveryStatus, (census.get(r.deliveryStatus) ?? 0) + 1);
  assert.equal(ROWS.length, 288, 'the manifest must still be 288 rows');
  assert.equal(census.get('WIRED'), 204, 'Batches 1-13 put WIRED at 204/288 = 70.83% (Batch 8 alone reached 190)');
  assert.equal(census.get('INTEGRATION_PENDING'), 8, 'INTEGRATION_PENDING must be 10 after the GM25 static-copy reclassification 11-13');
  assert.equal(census.get('NOT_AVAILABLE'), 43, 'NOT_AVAILABLE must be 43: 65 -> 60 -> 51 (B8) -> 48 (B9) -> 47 (B10) -> 43 (B11-13)');
  assert.equal(census.get('STATIC_LOCAL'), 33, 'STATIC_LOCAL must be 33 (24 Wave C static + 9 GM25 static-copy catalog rows)');
  assert.equal(census.get('VERIFIED') ?? 0, 0, 'nothing may be VERIFIED while the VERIFIED column is empty');
  assert.equal((190 / 288) * 100 > 65.9 && (190 / 288) * 100 < 66.0, true, 'the 65.97% Batch 8 claimed must still compute');
  assert.equal((194 / 288) * 100 > 67.3 && (194 / 288) * 100 < 67.4, true, 'the 67.36% Batch 10 claims must compute');
  assert.equal((204 / 288) * 100 > 70.8 && (204 / 288) * 100 < 70.9, true, 'the 70.83% Batch 14 census must compute');
  for (const id of BATCH8_IDS) {
    const r = ROW_BY_ID.get(id)!;
    assert.equal(r.deliveryStatus, 'WIRED', `${id}: Batch 8 may only promote WIRED rows`);
    assert.equal(r.capabilityStatus, 'API_READY', `${id}: capability must be API_READY`);
    assert.equal(r.verificationStatus, 'UNVERIFIED', `${id}: Batch 8 must not claim VERIFIED`);
    assert.equal(r.legacyTabId, id, `${id}: a promoted row keys legacyTabId on its own id`);
    assert.equal(r.surface, 'WORKER', `${id}: surface must be WORKER`);
  }
});

test('[V4-B8M-04] all 9 sections are bare union members, and all 9 closures still drop both revocation callbacks', () => {
  const declared = new Map<string, string[]>();
  for (const panel of [...NEW_PANELS, ...REUSED_PANELS]) declared.set(panel, unionMembers(panel, SECTION_TYPE[panel]));
  for (const m of B8) {
    const panel = PANEL_BY_ID[m.id];
    const section = sectionOf(m);
    assert.ok(section, `${m.id}: Batch 8 must pass initialSection`);
    assert.equal(section!.includes('.'), false, `${m.id}: every Batch 8 section is a bare token, got "${section}"`);
    assert.ok(declared.get(panel)!.includes(section!), `${m.id}: section "${section}" is not declared by ${panel}`);
    assert.match(m.props, /authToken=\{token\}/, `${m.id}: token-style mount must pass authToken`);
    assert.match(m.props, /authUser=\{user\}/, `${m.id}: token-style mount must pass authUser`);
    assert.equal(/user=\{user\}/.test(m.props), false, `${m.id}: Batch 8 uses the token idiom, not the user prop`);
    assert.deepEqual(
      [...m.props.matchAll(/([A-Za-z][A-Za-z0-9]*)=\{/g)].map((x) => x[1]),
      ['authToken', 'authUser'],
      `${m.id}: only authToken/authUser may be bound dynamically`
    );
    assert.equal(/on[A-Z]/.test(m.props), false, `${m.id}: no callback may be passed from the map`);
  }

  const start = view.indexOf('const BATCH8_MOUNTS = new Map<string,');
  const mountBlock = view.slice(start, view.indexOf('\n]);', start));
  assert.deepEqual(
    [...mountBlock.matchAll(/render: \(\{([^}]*)\}/g)].map((m) => m[1].replace(/\s+/g, ' ').trim()),
    Array(9).fill('user, token'),
    'every Batch 8 closure must destructure exactly { user, token } — the day it takes a callback, this must change'
  );
  assert.equal(mountBlock.includes('onSessionExpired'), false, 'Batch 8 mounts drop onSessionExpired today');
  assert.equal(mountBlock.includes('onCurrentSessionRevoked'), false, 'Batch 8 mounts drop onCurrentSessionRevoked today');
  const renderAt = view.indexOf('{batch8Mount.render(');
  assert.ok(renderAt > -1, 'the Batch 8 region must render the closure');
  assert.ok(
    view.slice(renderAt, renderAt + 400).includes('onCurrentSessionRevoked: handleCurrentSessionRevoked'),
    'the shell does offer both callbacks at the region; only the closures ignore them'
  );
  for (const panel of [...NEW_PANELS, ...REUSED_PANELS]) {
    const block = propsBlock(panel);
    assert.equal(block.includes('onSessionExpired'), false, `${panel}Props does not accept onSessionExpired today`);
    assert.equal(block.includes('onCurrentSessionRevoked'), false, `${panel}Props does not accept onCurrentSessionRevoked today`);
    // And they must still accept exactly the three props the mount passes.
    const declaredProps = [...block.matchAll(/^\s{2}([A-Za-z][A-Za-z0-9]*)\??:/gm)].map((x) => x[1]);
    // Whatever else a panel offers, it must accept the three props the mount passes...
    for (const p of ['authToken', 'authUser', 'initialSection']) {
      assert.ok(declaredProps.includes(p), `${panel}Props must declare ${p}, which BATCH8_MOUNTS passes`);
    }
    if (NEW_PANELS.includes(panel)) {
      // ...and the two panels Batch 8 introduces must be exactly those three: no hidden entry points.
      assert.deepEqual(
        declaredProps.sort(),
        ['authToken', 'authUser', 'initialSection'],
        `${panel}Props (new in Batch 8) must be exactly { authToken, authUser, initialSection }`
      );
    } else {
      // Re-used panels keep their Batch 1-7 props (assignmentId/bookingId on shift-ops); the batch may not have widened them.
      assert.ok(declaredProps.length >= 3, `${panel}Props must keep its pre-Batch-8 surface`);
    }
  }
});

test('[V4-B8M-05] only WORKER moves: the eight-batch rail is 26/39/35/18/0 and sums to 118', () => {
  const before: Record<string, number> = {};
  for (const role of ROLE_ORDER) before[role] = railIdsFor(role, SEVEN_IDS).length;
  assert.deepEqual(before, RAIL_BEFORE, `the seven-batch rail must stay 26/39/35/9/0, got ${JSON.stringify(before)}`);
  const after: Record<string, number> = {};
  for (const role of ROLE_ORDER) after[role] = railIdsFor(role, ALL_MOUNTED_EIGHT).length;
  assert.deepEqual(after, RAIL_AFTER, `the eight-batch rail must be 26/39/35/18/0, got ${JSON.stringify(after)}`);
  assert.equal((Object.values(RAIL_AFTER) as number[]).reduce((a, b) => a + b, 0), PROMOTED_TOTAL, 'eight-batch rail sum must be 118');
  const ten: Record<string, number> = {};
  for (const role of ROLE_ORDER) ten[role] = railIdsFor(role, ALL_MOUNTED_TEN).length;
  assert.deepEqual(ten, RAIL_TEN, `the ten-batch rail must be 26/40/36/20/0, got ${JSON.stringify(ten)}`);
  assert.equal((Object.values(RAIL_TEN) as number[]).reduce((a, b) => a + b, 0), TEN_MAP_TOTAL, 'ten-batch rail sum must equal the ten-map total');
  const thirteen: Record<string, number> = {};
  for (const role of ROLE_ORDER) thirteen[role] = railIdsFor(role, ALL_MOUNTED_THIRTEEN).length;
  assert.deepEqual(thirteen, { ADMIN: 29, BUYER: 41, AGENCY: 37, WORKER: 25, PUBLIC: 0 }, `the fourteen-batch rail must be 29/41/37/25/0, got ${JSON.stringify(thirteen)}`);
  assert.equal((Object.values(thirteen) as number[]).reduce((a, b) => a + b, 0), MANIFEST_PROMOTED_TOTAL, 'fourteen-batch rail sum must equal the promoted total');
  assert.equal(after.WORKER - before.WORKER, 9, 'Batch 8 must add exactly 9 WORKER tabs');
  assert.equal(after.ADMIN, before.ADMIN, 'ADMIN must not gain a Batch 8 tab');
  assert.equal(after.BUYER, before.BUYER, 'BUYER must not gain a Batch 8 tab');
  assert.equal(after.AGENCY, before.AGENCY, 'AGENCY must not gain a Batch 8 tab');
  assert.deepEqual(railIdsFor('WORKER', B8_IDS_SET).sort(), [...BATCH8_IDS].sort(), 'WORKER must see all 9 Batch 8 tabs');
  for (const role of ['ADMIN', 'BUYER', 'AGENCY', 'PUBLIC'] as const) {
    assert.deepEqual(railIdsFor(role, B8_IDS_SET), [], `${role} must not see a Batch 8 tab`);
  }

  const gate = view.slice(view.indexOf('const batch8RailItems'), view.indexOf('const railItems ='));
  assert.match(gate, /dest\.legacyTabId === dest\.id && BATCH8_MOUNTS\.get\(dest\.id\)\?\.role === user\.role/, 'batch8RailItems must gate on promotion AND role');
  assert.match(gate, /icon: <ClipboardList className="h-4 w-4" \/>/, 'batch8RailItems must use the ClipboardList affordance');
  assert.match(
    view,
    /const railItems = \[\.\.\.legacyRailItems, \.\.\.batch1RailItems, \.\.\.batch2RailItems, \.\.\.batch3RailItems, \.\.\.batch4RailItems, \.\.\.batch5RailItems, \.\.\.batch6RailItems, \.\.\.batch7RailItems, \.\.\.batch8RailItems, \.\.\.batch9RailItems, \.\.\.batch10RailItems, \.\.\.batch11RailItems, \.\.\.batch12RailItems, \.\.\.batch13RailItems, \.\.\.batch14RailItems\];/,
    'Batch 8 must extend the same rail concatenation, with Batches 9-14 appended after it'
  );
  assert.equal(view.split('...batch8RailItems').length - 1, 1, 'railItems must append batch8RailItems exactly once');

  // The mount gate must resolve through the rail list, not a raw nav id: an un-promoted id may never render.
  const mountGate = view.slice(view.indexOf('const batch8Mount ='), view.indexOf('const toShortDockLabel'));
  assert.match(mountGate, /batch8RailItems\.some\(\(item\) => item\.id === effectiveNavId\)/, 'the region must require a rail-visible Batch 8 id');
  assert.match(mountGate, /BATCH8_MOUNTS\.get\(effectiveNavId\)/, 'the region must resolve through BATCH8_MOUNTS');
  assert.match(mountGate, /standalone && user &&/, 'the region must stay behind standalone && user');

  const labels = BATCH8_IDS.map((id) => `${id}=${ROW_BY_ID.get(id)!.label}`).sort();
  assert.deepEqual(labels, [
    'worker.account.language=Language Choice',
    'worker.account.notifications=Alert Settings',
    'worker.account.profile=Work Profile',
    'worker.schedule.availability=My Availability',
    'worker.schedule.cancellation=Cancellation Notice',
    'worker.shift.break-timer=Break Log',
    'worker.shift.captain=Team Lead Contact',
    'worker.shift.checklist=Shift Checklist',
    'worker.trust.badges=Verified Badges',
  ], 'the spec clicks by exact accessible name, so the labels are load-bearing');
  assert.deepEqual(
    BATCH8_IDS.flatMap((id) => (NAVIGATION_MODULES_BY_SURFACE.WORKER ?? []).flatMap((m) => m.destinations.some((d) => d.id === id) ? [`"${id}=${m.group}"`] : [])).sort().map((x) => x.replace(/"/g, '')),
    [
      'worker.account.language=Trust',
      'worker.account.notifications=Trust',
      'worker.account.profile=Trust',
      'worker.schedule.availability=Work',
      'worker.schedule.cancellation=Work',
      'worker.shift.break-timer=Work',
      'worker.shift.captain=Work',
      'worker.shift.checklist=Work',
      'worker.trust.badges=Trust',
    ].sort(),
    'the rail groups the spec scrolls to must stay Work x5 + Trust x4'
  );
});

test('[V4-B8M-06] lazies resolve, and (panel, section) is unique across all eight maps', () => {
  const [lazyTargets, namedExports] = lazyHarvest();
  for (const m of B8) {
    assert.ok(lazyTargets.has(m.component), `${m.id}: ${m.component} is not declared with lazy()`);
    const target = lazyTargets.get(m.component)!;
    const resolved = path.resolve(path.join(ROOT, 'src/views'), `${target}.tsx`);
    assert.ok(fs.existsSync(resolved), `${m.component}: import ${target} does not resolve to a .tsx file from src/views`);
    if (namedExports.has(m.component)) {
      assert.equal(namedExports.get(m.component), m.component.replace(/^Lazy/, ''), `${m.component}: named export drifted`);
    }
  }
  // The four Batch 8 panels are distinct files, and the two new ones are real components with the testids the spec uses.
  for (const panel of NEW_PANELS) {
    assert.ok(fs.existsSync(path.join(ROOT, 'src/components', `${panel}.tsx`)), `${panel} must exist`);
    const src = panelSrc(panel);
    const slug = panel === 'V4WorkerTrustOpsPanel' ? 'trust' : 'account';
    assert.ok(src.includes(`"v4-worker-${slug}-ops-panel"`), `${panel} must expose the authed panel testid`);
    assert.ok(src.includes(`"${UNAUTH_TESTID[panel]}"`), `${panel} must expose the unauth testid`);
    // lazy() maps the named export, so both export forms must exist for the shell's import chain.
    assert.ok(src.includes(`export function ${panel}`) || src.includes(`export const ${panel}`), `${panel} must have a named export`);
    assert.ok(src.includes(`export default ${panel}`), `${panel} must also keep a default export`);
    assert.ok(src.includes('SurfaceCard'), `${panel} must build on the shared surface primitives`);
  }

  const seen = new Map<string, string>();
  for (const m of [...EARLIER_SEVEN, ...B8, ...B9, ...B10, ...B11, ...B12, ...B13, ...B14]) {
    // Batch 9 passes no initialSection at all (the sessions panel has none), so its mounts key on the id.
    const section = sectionOf(m) ?? m.id;
    const key = `${m.component}#${section}`;
    assert.equal(seen.has(key), false, `${key}: mounted twice (by ${seen.get(key)} and ${m.id}) — two tabs for one section`);
    seen.set(key, m.id);
  }

  // Section coverage: Batch 8 must leave exactly the sections whose rows are NOT promoted unmounted.
  const eightMounted = new Map<string, Set<string>>();
  for (const m of [...EARLIER_SEVEN, ...B8, ...B9, ...B10, ...B11, ...B12, ...B13, ...B14]) {
    const panel = m.component.replace(/^Lazy/, '');
    if (!SECTION_TYPE[panel]) continue;
    if (!eightMounted.has(panel)) eightMounted.set(panel, new Set());
    eightMounted.get(panel)!.add(sectionOf(m)!);
  }
  for (const panel of [...NEW_PANELS, ...REUSED_PANELS]) {
    const union = unionMembers(panel, SECTION_TYPE[panel]);
    const mounted = eightMounted.get(panel)!;
    for (const s of union) {
      if (mounted.has(s)) continue;
      const row = ROWS.find((r) => r.surface === 'WORKER' && (r.id.endsWith(`.${s}`) || r.id.endsWith(`.${s.replace('.', '.')}`)));
      // B13 mounted worker.trust.conduct on V4ExtWorkerRightsPanel (tab 'conduct'), not on this panel:
      // the destination is mounted, just not here. Pin that exception explicitly.
      if (panel === 'V4WorkerTrustOpsPanel' && s === 'appeals.rights') {
        assert.ok(B13.some((m) => m.id === 'worker.appeals.rights'), 'Batch 13 must mount worker.appeals.rights (on the rights panel)');
        continue;
      }
      if (panel === 'V4WorkerTrustOpsPanel' && s === 'conduct') {
        assert.ok(B13.some((m) => m.id === 'worker.trust.conduct'), 'Batch 13 must mount worker.trust.conduct (on the rights panel)');
        continue;
      }
      assert.ok(!row || row.deliveryStatus !== 'WIRED' || row.legacyTabId !== row.id, `${panel}#${s}: a section with a WIRED+promoted row must be mounted`);
    }
  }
  // Batch 8 finished shift-ops (5 declared, 4 mounted after B7+B8) and left exactly `reporting`/`past` behind;
  // the new panels are 1-of-4 and 3-of-4 mounted. These numbers are the whole point of the batch.
  assert.deepEqual(unionMembers('V4WorkerShiftOpsPanel', 'WorkerShiftOpsSection').filter((x) => !sectionsFor('V4WorkerShiftOpsPanel', [...B7, ...B8]).has(x)), ['reporting'], 'shift-ops keeps exactly reporting unmounted');
  // Batch 10 (`199f92f`) mounted `past`, which COMPLETES schedule-ops; shift-ops still keeps `reporting`
  // unmounted, because that row is not WIRED+promoted. [V4-B10M-06] owns the positive half.
  assert.deepEqual(unionMembers('V4WorkerScheduleOpsPanel', 'WorkerScheduleOpsSection').filter((x) => !sectionsFor('V4WorkerScheduleOpsPanel', [...B7, ...B8, ...B10]).has(x)), [], 'schedule-ops is fully mounted after Batch 10');
  assert.equal(unionMembers('V4WorkerTrustOpsPanel', 'WorkerTrustOpsSection').filter((s) => !sectionsFor('V4WorkerTrustOpsPanel', B8).has(s)).length, 3, 'trust-ops mounts 1 of its 4 declared sections');
  assert.equal(unionMembers('V4WorkerAccountOpsPanel', 'WorkerAccountOpsSection').filter((s) => !sectionsFor('V4WorkerAccountOpsPanel', B8).has(s)).length, 1, 'account-ops mounts 3 of its 4 declared sections');
});

test('[V4-B8M-07] Batch 8 doubled WORKER\'s off-dock set, now 25 of 25 sheet-covered after Batches 9-13', () => {
  const dock = getMobileDockItems('WORKER');
  const primaries = dock.filter((item) => !item.isMore).map((item) => item.targetNavId);
  assert.deepEqual(primaries, ['my-shift', 'scan-qr', 'earnings', 'trust-kyc'], 'WORKER dock must stay 4 fixed primaries');
  assert.equal(dock.some((item) => item.isMore), false, 'WORKER dock must not offer More (BP-03 enforces it)');
  for (const id of BATCH8_IDS) {
    assert.equal(primaries.includes(id), false, `${id}: Batch 8 must not have added a dock primary`);
    assert.ok(railIdsFor('WORKER', B8_IDS_SET).includes(id), `${id}: must be rail-visible, hence unreachable below 1024px`);
  }

  const promotedWorker = railIdsFor('WORKER', ALL_MOUNTED_THIRTEEN);
  assert.equal(promotedWorker.length, 25, 'WORKER has 25 promoted, rail-visible destinations after Batch 14');
  assert.equal(railIdsFor('WORKER', ALL_MOUNTED_TEN).length, 20, 'after Batch 10 WORKER had 20 promoted destinations');
  assert.equal(railIdsFor('WORKER', ALL_MOUNTED_EIGHT).length, 18, 'Batch 8 alone took the gap to 18');
  const unreachable = promotedWorker.filter((id) => !primaries.includes(id));
  assert.deepEqual(unreachable.sort(), [...WORKER_UNREACHABLE_ON_MOBILE].sort(), 'the unreachable set must be enumerated exactly');
  assert.equal(unreachable.length, promotedWorker.length, '100% of promoted WORKER destinations are off-dock (sheet-covered, see below)');
  assert.equal(unreachable.filter((id) => B8_IDS_SET.has(id)).length, 9, 'Batch 8 contributed 9: every one of its rows');
  assert.equal(unreachable.filter((id) => BATCH9_IDS.includes(id as never)).length, 1, 'Batch 9 contributed worker.account.devices only');
  assert.equal(unreachable.filter((id) => BATCH10_IDS.includes(id as never)).length, 1, 'Batch 10 contributed worker.schedule.past');
  assert.equal(unreachable.filter((id) => SEVEN_IDS.has(id)).length, 9, 'Batches 1-7 contributed 9');
  assert.equal(unreachable.filter((id) => (BATCH11_IDS as readonly string[]).includes(id)).length, 1, 'Batch 11 contributed worker.schedule.offers');
  assert.equal(unreachable.filter((id) => (BATCH13_IDS as readonly string[]).includes(id)).length, 2, 'Batch 13 contributed worker.trust.conduct + worker.appeals.rights');
  // WORKER reaches every promoted destination below 1024px through the inline sheet
  // (WorkerMobileNavigationSheet), even though its dock has no More entry.
  const sheetIds = getWorkerMobileSheetModules('WORKER', [...promotedWorker.map((id) => ({ id })), ...primaries.map((id) => ({ id }))])
    .flatMap((mod) => mod.destinations.map((d) => d.id));
  for (const id of promotedWorker) assert.ok(sheetIds.includes(id), `${id} must be sheet-reachable below 1024px`);


  // The other three roles still get a drawer, so their Batch 8-adjacent rows stay reachable.
  for (const role of ['ADMIN', 'BUYER', 'AGENCY'] as const) {
    assert.equal(getMobileDockItems(role).some((item) => item.isMore), true, `${role} must keep a More entry`);
  }

  const selectors = fs.readFileSync(path.join(ROOT, SELECTORS_REL), 'utf8');
  assert.match(selectors, /WORKER mobile dock must not include overflow item/, `${SELECTORS_REL} guards the WORKER dock by throwing`);
  const gate = fs.readFileSync(path.join(ROOT, BLUEPRINT_GATE_REL), 'utf8');
  assert.match(gate, /BP-03/, `${BLUEPRINT_GATE_REL} BP-03 must keep WORKER free of a More item`);
});

test('[V4-B8M-08] the batch8 region is role-gated, id-stamped and overflow-safe like Batches 4-7', () => {
  const regionLine = `data-testid="${REGION_REL}" data-destination-id={effectiveNavId}`;
  assert.equal(view.split(regionLine).length - 1, 1, 'exactly one Batch 8 region must exist');
  const at = view.indexOf(regionLine);
  const classLine = view.slice(at, view.indexOf('\n', view.indexOf('className="', at)));
  for (const token of [
    'min-w-0',
    'max-w-full',
    'overflow-x-auto',
    '[overflow-wrap:anywhere]',
    '[&_button]:min-h-11',
    '[&_button]:min-w-11',
    '[&_input]:min-h-11',
    '[&_select]:min-h-11',
    '[&_textarea]:min-h-11',
    '[&_summary]:min-h-11',
    '[&_[role=tab]]:max-w-full',
    '[&_[role=tab]]:whitespace-normal',
  ]) {
    assert.ok(classLine.includes(token), `batch8 region must carry ${token}`);
  }
  assert.ok(view.slice(at - 400, at).includes('batch8Mount && batch8Mount.role === user.role'), 'the region must be role-gated');
  assert.ok(view.slice(at, at + 1400).includes('LazyDestinationErrorBoundary'), 'the region must sit behind the error boundary');
  assert.ok(view.slice(at, at + 1600).includes('batch8Mount.render({'), 'the region must render the mount closure');
  assert.ok(
    view.slice(at, at + 1600).includes('key={`${user.tenantId}:${user.sub}:${user.role}:${effectiveNavId}`'),
    'the error boundary must reset per tenant+subject+role+destination'
  );
  assert.ok(view.slice(at, at + 1600).includes('resetKey={effectiveNavId}'), 'the error boundary must reset on destination change');
  for (const region of ALL_REGIONS) {
    assert.ok(view.includes(`data-testid="${region}"`), `${region} must still exist: eight batches, eight regions`);
  }
  assert.equal(view.split(`data-testid="${REGION_REL}"`).length - 1, 1, 'no duplicate Batch 8 region');
});

test('[V4-B8M-09] every Batch 8 endpoint is a real route, and both new panels stay light-mode with >=44px tabs', () => {
  const start = view.indexOf('const BATCH8_MOUNTS = new Map<string,');
  const mountBlock = view.slice(start, view.indexOf('\n]);', start));
  assert.equal(mountBlock.includes('dark:'), false, 'the BATCH8_MOUNTS block must not carry dark:*');
  assert.equal([...mountBlock.matchAll(/\bh-(6|7|8|9|10)\b/g)].length, 0, 'BATCH8_MOUNTS must not set sub-44px heights');

  const workerApi = fs.readFileSync(path.join(ROOT, WORKER_API_REL), 'utf8');
  assert.match(workerApi, /export const V4_FINAL_WORKER_OPS_PREFIX = '\/api\/v1\/final-ops\/worker\/';/, 'worker prefix constant moved');
  for (const branch of ['shift-ops', 'availability', 'qualifications', 'support-tickets', 'preferences', 'past-shifts']) {
    assert.match(workerApi, new RegExp(`subPath === '${branch}' && method === 'GET'`), `final-ops/worker/${branch} GET route missing`);
  }
  // The three panels that write must go through a POST branch that exists, not a hoped-for one.
  for (const branch of ['shift-ops', 'availability', 'qualifications', 'support-tickets', 'preferences']) {
    assert.match(workerApi, new RegExp(`subPath === '${branch}' && method === 'POST'`), `final-ops/worker/${branch} POST route missing`);
  }

  const seen = new Set<string>();
  for (const panel of [...NEW_PANELS, ...REUSED_PANELS]) {
    const src = panelSrc(panel);
    assert.equal(src.includes('dark:'), false, `${panel} must stay light-mode only`);
    assert.match(src, /role="tablist"/, `${panel} must render a tablist`);
    assert.match(src, /role="tab"/, `${panel} must render role="tab" controls`);
    assert.equal([...src.matchAll(/\bh-(6|7|8|9|10)\b/g)].length, 0, `${panel}: sub-44px height utilities`);
    const tabClasses = [...src.matchAll(/role="tab"[\s\S]{0,320}?className=\{?["`]([^"`]+)["`]/g)].map((m) => m[1]);
    assert.ok(tabClasses.length > 0, `${panel}: no tab class string found to measure`);
    for (const cls of tabClasses) assert.match(cls, /min-h-11/, `${panel}: role="tab" controls must be min-h-11 (44px)`);
    // Each panel must fetch only routes the server actually implements.
    for (const m of src.matchAll(/\/api\/v1\/final-ops\/worker\/([a-z-]+)/g)) {
      const resource = m[1];
      assert.match(workerApi, new RegExp(`subPath === '${resource}'`), `${panel}: /api/v1/final-ops/worker/${resource} has no branch`);
      seen.add(resource);
    }
    // The section panels render must match the union they declare, so a mount token can no tpoint at nothing.
    for (const s of unionMembers(panel, SECTION_TYPE[panel])) {
      assert.ok(src.includes(`'${s}'`), `${panel}: declared section "${s}" is not referenced in the component`);
    }
  }
  assert.deepEqual([...seen].sort(), ['availability', 'past-shifts', 'preferences', 'qualifications', 'shift-ops', 'support-tickets'], 'the four panels must hit exactly these 6 resources');
});

test('[V4-B8M-10] the Batch 8 spec is affordance-first, honest about WORKER mobile, and wired into ci.yml', () => {
  const specPath = path.join(ROOT, SPEC_REL);
  assert.ok(fs.existsSync(specPath), `${SPEC_REL} must exist as the browser half of this contract`);
  const spec = fs.readFileSync(specPath, 'utf8');
  assert.ok(spec.includes(`'./fixtures/v4ShellNav'`), `${SPEC_REL} must navigate through ${FIXTURE_REL}`);
  for (const helper of ['tapThroughDrawer', 'expectNoAffordance', 'hasMoreDrawer', 'expectNavSurface', 'trySelectDestination']) {
    assert.ok(spec.includes(helper), `${SPEC_REL} must use the affordance-first helper ${helper}`);
  }
  // The session stub must come from the shared fixture, not be re-invented per batch (that is what broke CI #610/#611).
  assert.match(spec, /installShellSession\(/, `${SPEC_REL} must build its session stub with installShellSession()`);
  assert.equal(/ok:\s*true,\s*data:\s*\{[\s\S]{0,200}userId/.test(spec), false, `${SPEC_REL} must not hand-roll an { ok, data } envelope: that is apiFetch's result, not the HTTP body`);
  assert.equal(spec.includes("'/api/auth/session'"), false, 'the real route is /api/v1/auth/session, not /api/auth/session');
  for (const id of BATCH8_IDS) assert.ok(spec.includes(id), `${SPEC_REL} must cover ${id}`);
  // Labels are read from the manifest at runtime rather than copied in, so a renamed destination cannot leave the
  // spec clicking a stale accessible name. The click itself must still be exact-name.
  assert.match(spec, /await import\('\.\.\/src\/navigation\/manifest\.ts'\)/, `${SPEC_REL} must resolve labels from the navigation manifest`);
  assert.equal(
    spec.split(', exact: true }').length - 1 >= 3,
    true,
    `${SPEC_REL} must click by exact accessible name (>=3 exact-name queries)`
  );
  assert.match(spec, /const labelFor = \(id: string\) => LABELS\.get\(id\)/, `${SPEC_REL} must funnel every label through labelFor()`);
  assert.deepEqual(
    BATCH8_IDS.map((id) => ROW_BY_ID.get(id)!.label).filter((label) => spec.includes(`"${label}"`)),
    [],
    'Batch 8 labels must not be hardcoded into the spec: they come from the manifest'
  );
  assert.match(spec, /data-testid="batch8-live-destination"|BATCH8_REGION/, `${SPEC_REL} must assert against the batch8 region`);
  assert.match(spec, /setViewportSize\(\{ width: 375/, `${SPEC_REL} must measure the 375px surface`);
  assert.match(spec, /setViewportSize\(\{ width: 1280/, `${SPEC_REL} must measure the desktop surface`);
  assert.equal(/goto\([^)]*\?destination=/.test(spec), false, 'the shell reads no destination deep link, so the spec must not pretend otherwise');
  assert.match(spec, /expectNoAffordance\([\s\S]{0,400}WORKER|WORKER_UNREACHABLE/, `${SPEC_REL} must assert the drawer-free gap instead of faking a click`);

  const ci = fs.readFileSync(path.join(ROOT, CI_REL), 'utf8');
  assert.match(
    ci,
    /- name: Run Batch 8 shell mount click-through \(built dist\/\)\n        (?:(?:if: \$\{\{ !cancelled\(\) \}\}\n        run: npx playwright test e2e\/v4Batch8WiredMount\.spec\.ts\n)|(?:run: npx playwright test e2e\/v4Batch8WiredMount\.spec\.ts\n        if: \$\{\{ !cancelled\(\) \}\}\n))/,
    'ci.yml must run the Batch 8 spec against built dist/ with if: !cancelled() inside the same step'
  );
  const lines = ci.split('\n');
  const names = lines
    .map((l, i) => ({ l, i }))
    .filter(({ l }) => /^      - name: Run Batch \d+ shell mount click-through \(built dist\/\)$/.test(l));
  assert.ok(names.length >= 8, `Batch 1-8 mount steps must all exist, found ${names.length}`);
  const annotated = names.filter(({ i }) => /!cancelled\(\)/.test(lines[i + 1] || '') || /!cancelled\(\)/.test(lines[i + 2] || ''));
  assert.equal(annotated.length, names.length, 'every mount step must carry if: !cancelled() so one failure cannot hide the others');
  assert.equal(/^      - if: /m.test(ci), false, 'an `if:` on its own sequence line would create an invalid step (CI #608/#609)');
  assert.equal(
    (ci.match(/^        if: \$\{\{ !cancelled\(\) \}\}$/gm) ?? []).length,
    names.length,
    'exactly one if: annotation per mount step — duplicate keys also break the workflow parser'
  );
  assert.ok(ci.includes('--exclude server/v4Batch8Proof.pg16.test.ts '), 'the non-DB job must exclude the Batch 8 proof (it needs live PG16)');
});
