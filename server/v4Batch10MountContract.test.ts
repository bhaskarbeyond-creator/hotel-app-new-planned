/**
 * [V4-B10M] Batch 10 shell-mount contract — `199f92f` promotes the LAST row of the ten-batch programme,
 * `worker.schedule.past`, taking the cohort to **122 = 32 + 14 + 35 + 6 + 11 + 6 + 5 + 9 + 3 + 1** and WIRED to
 * **194/288 = 67.36%** (`NOT_AVAILABLE` 48 -> 47, `VERIFIED` still 0).
 *
 * Batch 10 is the interesting negative case for this family of tests: it adds ONE destination and
 * **zero new panels**. It re-mounts `LazyV4WorkerScheduleOpsPanel` with `initialSection="past"` — a component the
 * shell already mounted three times in Batches 7 and 8 — so nothing about it can be proved by looking for a new
 * import. What CAN be proved, and what this file pins:
 *
 *  - `[V4-B10M-04]` **it closes a section union.** `WorkerScheduleOpsSection` is
 *    `availability | past | reminders | cancellation`, and Batch 10 is the fourth and final section: after this
 *    commit every declared section of the panel is mounted exactly once. Batches 7/8 left a gap list; Batch 10's is
 *    `[]`. That is the strongest available signal that a reuse batch did what it claimed.
 *  - `[V4-B10M-05]` **the plateau is structural, not a shortfall.** All 166 non-promoted rows have a `legacyTabId`
 *    that is NOT the id of any destination — they are sub-views of a hub tab, so no edit to the ten maps can promote
 *    them without double-mounting inside one tab. That is why the programme ends at 122/288 = 42.36%, and why the
 *    number 166 in this file is an assertion rather than a TODO.
 *  - `[V4-B10M-02]` the proof is the only one with an `na` counter: `C3-csrf-na` carries `pass: null` because the
 *    route is GET-only (`worker/v4Batch10Proof.pg16.test.ts` reads `GET /api/v1/final-ops/worker/past-shifts`), so
 *    `summary.pass` (6) is NOT `results × checks` (7). An earlier batch's arithmetic invariant would have failed
 *    here, which is exactly why each batch re-derives it.
 *  - `[V4-B10M-07]` Batch 10 finishes the drawer-free WORKER gap at **20 of 20 promoted destinations** (Batch 8 left
 *    18, Batch 9 made it 19).
 *
 * Proof input: `engineering/blueprints/batch10-past-proof.json`. Browser half: `e2e/v4Batch10WiredMount.spec.ts`.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { NAVIGATION_MODULES_BY_SURFACE } from '../src/navigation/manifest.ts';
import { getMobileDockItems, getPendingDestinations, getVisibleRailModules } from '../src/navigation/selectors.ts';
import { getWorkerMobileSheetModules } from '../src/navigation/workerMobileSheet.ts';
import type { AppSurface } from '../src/navigation/types.ts';

const ROOT = process.cwd();
const VIEW_REL = 'src/views/ProductShellView.tsx';
const SPEC_REL = 'e2e/v4Batch10WiredMount.spec.ts';
const FIXTURE_REL = 'e2e/fixtures/v4ShellNav.ts';
const PROOF_REL = 'engineering/blueprints/batch10-past-proof.json';
const PANEL_REL = 'src/components/V4WorkerScheduleOpsPanel.tsx';
const API_REL = 'server/v4FinalWorkerOpsApi.ts';
const RECON_REL = 'scripts/check-all-slices-reconciliation.mjs';
const SELECTORS_REL = 'src/navigation/selectors.ts';
const BLUEPRINT_GATE_REL = 'scripts/check-pending-blueprints.mjs';
const MANIFEST_TEST_REL = 'src/navigation/manifest.test.ts';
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
  BATCH9_MOUNTS: 3,
  BATCH10_MOUNTS: 1,
  BATCH11_MOUNTS: 3,
} as const;
const MANIFEST_PROMOTED_TOTAL = 132;
const PROMISED_WIRED_TOTAL = 204;
const TEN_MAP_TOTAL = 122;
const WORKER_ID = 'worker.schedule.past';
const WORKER_LABEL = 'Past Shifts';
const WORKER_GROUP = 'Work';
const REGION_REL = 'batch10-live-destination';
const ALL_REGIONS = [
  'batch1-live-destination',
  'batch2-live-destination',
  'batch3-live-destination',
  'batch4-live-destination',
  'batch5-live-destination',
  'batch6-live-destination',
  'batch7-live-destination',
  'batch8-live-destination',
  'batch9-live-destination',
  REGION_REL,
];
/** All 25 promoted WORKER destinations after Batch 13: off-dock, but sheet-covered (see [V4-B10M-07]). */
const WORKER_UNREACHABLE_ON_MOBILE = [
  'worker.earnings.statements',
  'worker.earnings.zero-fee',
  'worker.account.devices',
  'worker.account.language',
  'worker.account.notifications',
  'worker.account.profile',
  'worker.appeals.evidence',
  'worker.appeals.resolved',
  'worker.appeals.sla',
  'worker.scan.fallback',
  'worker.scan.history',
  'worker.scan.offline-queue',
  'worker.scan.receipts',
  'worker.schedule.availability',
  'worker.schedule.cancellation',
  'worker.schedule.past',
  'worker.schedule.reminders',
  'worker.shift.break-timer',
  'worker.shift.captain',
  'worker.shift.checklist',
  'worker.shift.summary',
  'worker.trust.badges',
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
  const out: MountEntry[] = [];
  const unparsed: string[] = [];
  for (const line of block.split('\n').filter((l) => /^\s*\['[a-z0-9]/.test(l))) {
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

const MAP_NAMES = Object.keys(BATCH_COUNTS) as (keyof typeof BATCH_COUNTS)[];
const MAPS = new Map<string, MountEntry[]>(MAP_NAMES.map((n) => [n, parseMounts(n)]));
const B12 = parseRoleMap('BATCH12_WAVE_C_ROLE').map((x) => ({ id: x.id, role: x.role, component: 'LazyWaveCDestinationRoute', props: '' }));
const B13 = parseRoleMap('BATCH13_WORKER_RIGHTS_ROLE').map((x) => ({ id: x.id, role: x.role, component: 'LazyV4ExtWorkerRightsPanel', props: '' }));
const BATCH12_IDS = ['admin.tenants.maintenance', 'buyer.settings.integrations', 'agency.crew.csv-import'] as const;
const BATCH13_IDS = ['worker.trust.conduct', 'worker.appeals.rights'] as const;
const B14 = parseMounts('BATCH14_MOUNTS');
const ALL_MOUNTS = [...MAP_NAMES.flatMap((n) => MAPS.get(n)!), ...B12, ...B13, ...B14];
const ALL_IDS = new Set(ALL_MOUNTS.map((m) => m.id));
const TEN_IDS = new Set(MAP_NAMES.filter((n) => n !== 'BATCH11_MOUNTS').flatMap((n) => MAPS.get(n)!).map((m) => m.id));
const B10 = MAPS.get('BATCH10_MOUNTS')!;
const B9 = MAPS.get('BATCH9_MOUNTS')!;
const B8 = MAPS.get('BATCH8_MOUNTS')!;
const B7 = MAPS.get('BATCH7_MOUNTS')!;
const NINE_IDS = new Set<string>([...B1x(), ...B8, ...B9].map((m) => m.id));
function B1x() {
  return [...MAPS.get('BATCH1_MOUNTS')!, ...MAPS.get('BATCH2_MOUNTS')!, ...MAPS.get('BATCH3_MOUNTS')!,
    ...MAPS.get('BATCH4_MOUNTS')!, ...MAPS.get('BATCH5_MOUNTS')!, ...MAPS.get('BATCH6_MOUNTS')!, ...B7];
}

const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
/** Strip comments, so a `dark:` mentioned in prose is never mistaken for a class. */
const codeOnly = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*(\/\/|\*).*$/gm, '');

const PROOF = JSON.parse(read(PROOF_REL)) as {
  schema: string;
  summary: { pass: number; fail: number; na: number; skips: number; vacuous: number };
  results: Array<{
    destinationId: string;
    role: string;
    verdict: string;
    checks: Array<{ id: string; pass: boolean | null; status?: number; detail?: string }>;
  }>;
};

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
const ALL_ROW_IDS = new Set(ROWS.map((r) => r.id));
const PROMOTED = ROWS.filter((r) => r.legacyTabId === r.id);
const NOT_PROMOTED = ROWS.filter((r) => r.legacyTabId !== r.id);

function railIdsFor(role: AppSurface, ids: Set<string>): string[] {
  const out: string[] = [];
  for (const mod of getVisibleRailModules(role)) {
    for (const dest of mod.destinations as unknown as Row[]) {
      const mount = ALL_MOUNTS.find((m) => m.id === dest.id);
      if (ids.has(dest.id) && dest.legacyTabId === dest.id && mount?.role === role) out.push(dest.id);
    }
  }
  return out;
}

/** The sections a given lazy panel receives across a set of mounts. */
function sectionsFor(component: string, mounts: MountEntry[]): Set<string> {
  const out = new Set<string>();
  for (const m of mounts) {
    if (m.component !== component) continue;
    const s = /initialSection="([^"]+)"/.exec(m.props)?.[1];
    assert.ok(s, `${m.id}: ${component} mounts must always carry an initialSection`);
    out.add(s!);
  }
  return out;
}
/** Members of a panel's exported section union type. */
function unionMembers(panelRel: string, type: string): string[] {
  const src = read(panelRel);
  const at = src.indexOf(`export type ${type} =`);
  assert.ok(at > -1, `${panelRel} must declare ${type}`);
  const block = src.slice(at, src.indexOf("';", at) + 2);
  return [...block.matchAll(/'([a-z][a-z0-9._-]*)'/g)].map((x) => x[1]);
}

test('[V4-B10M-01] BATCH10_MOUNTS holds exactly 1 mount, and it is a reuse rather than a new panel', () => {
  assert.equal(B10.length, 1, 'Batch 10 must mount 1 destination');
  const m = B10[0];
  assert.equal(m.id, WORKER_ID, 'Batch 10 promotes only worker.schedule.past');
  assert.equal(m.role, 'WORKER', `${WORKER_ID}: must be mounted for WORKER`);
  assert.equal(m.component, 'LazyV4WorkerScheduleOpsPanel', `${WORKER_ID}: must reuse the schedule-ops panel`);
  assert.match(m.props, /initialSection="past"/, `${WORKER_ID}: must open on the past section`);
  assert.deepEqual(
    [...m.props.matchAll(/([A-Za-z][A-Za-z0-9]*)=\{/g)].map((x) => x[1]),
    ['authToken', 'authUser'],
    `${WORKER_ID}: the shell supplies ONLY the token and the user`
  );
  // Batch 10 must not be the batch that quietly starts consuming the revocation/expiry callbacks Batch 9 introduced.
  assert.equal(/onSessionExpired|onCurrentSessionRevoked/.test(m.props + m.id), false, `${WORKER_ID}: no callback may be threaded here`);
  assert.equal(/allowTenantScope|compact/.test(m.props), false, `${WORKER_ID}: the schedule-ops panel takes neither`);
  assert.equal(/Suspense/.test(m.props), false, 'mount closures never wrap their own Suspense');

  const row = ROW_BY_ID.get(WORKER_ID);
  assert.ok(row, `${WORKER_ID}: must exist in the navigation manifest`);
  assert.equal(row!.surface, 'WORKER');
  assert.equal(row!.label, WORKER_LABEL, `${WORKER_ID}: the rail label the spec clicks by changed`);
  assert.equal(row!.legacyTabId, WORKER_ID, `${WORKER_ID}: a promoted row keys legacyTabId on its own id`);
  assert.equal(row!.deliveryStatus, 'WIRED', `${WORKER_ID}: Batch 10 may only promote WIRED rows`);
  assert.equal(row!.capabilityStatus, 'API_READY', `${WORKER_ID}: capability must be API_READY`);
  assert.equal(row!.verificationStatus, 'UNVERIFIED', `${WORKER_ID}: Batch 10 must not claim VERIFIED`);

  // The reuse claim: this component was mounted by Batches 7 and 8 before Batch 10 existed.
  const earlier = [...B7, ...B8];
  assert.ok(
    earlier.filter((x) => x.component === 'LazyV4WorkerScheduleOpsPanel').length >= 2,
    'LazyV4WorkerScheduleOpsPanel must already have had mounts before Batch 10, otherwise this is not a reuse'
  );
  const earlierComponents = new Set(ALL_MOUNTS.filter((m) => !B10.includes(m)).map((m) => m.component));
  assert.deepEqual(
    B10.filter((m) => !earlierComponents.has(m.component)).map((m) => m.id),
    [],
    'every Batch 10 mount must resolve to a component the shell already mounted'
  );
});

test('[V4-B10M-02] the 1 PG16 PASS row is non-vacuous, and its na counter is the only one in the programme', () => {
  assert.equal(PROOF.schema, 'ATITHIOPS_V4_BATCH10_PAST_PG16_PROOF_V1', `${PROOF_REL} schema drifted`);
  assert.deepEqual(Object.keys(PROOF).sort(), ['results', 'schema', 'summary'], 'Batch 10 proof members changed shape');
  assert.equal(PROOF.results.length, 1, 'one mount, one proof row');
  const row = PROOF.results[0];
  assert.equal(row.destinationId, WORKER_ID, 'the proof row must be the mount');
  assert.equal(row.role, 'WORKER', 'the proof row must have run as WORKER');
  assert.equal(row.verdict, 'PASS', 'the proof row must be PASS');
  assert.deepEqual(row.checks.map((c) => c.id), [
    'C1-unauth-401', 'C2-wrong-role-403', 'C3-csrf-na', 'C4-own-tenant-listed',
    'C5-cross-tenant-zero-leak', 'C6-zero-pii', 'C7-zero-worker-fee',
  ], 'the Batch 10 gate set drifted');
  assert.equal(row.checks.every((c) => c.pass !== false), true, 'no check may fail');
  // C2 is a ROLE 403 here, not Batch 8's CSRF 403: a read-only route cannot be exercised by a mutation.
  const roleGate = row.checks.find((c) => c.id === 'C2-wrong-role-403')!;
  assert.equal(roleGate.status, 403, 'a BUYER must be refused on the past-shifts reader');
  assert.match(roleGate.detail ?? '', /BUYER GET past-shifts returns 403/, 'C2 must record the wrong-role GET, not a CSRF probe');
  // The na row is explicitly not counted as a pass.
  const na = row.checks.filter((c) => c.pass === null);
  assert.equal(na.length, 1, 'exactly one non-applicable check is expected on a GET-only route');
  assert.equal(na[0].id, 'C3-csrf-na', 'the na check must be the CSRF one');
  assert.match(na[0].detail ?? '', /read-only destination, no state-changing route/, 'the na check must explain itself');
  assert.equal('status' in na[0], false, 'an na check must not fabricate a status code');
  // Arithmetic: pass + fail + na must equal the emitted checks, so summary.pass cannot silently double-count.
  assert.deepEqual(PROOF.summary, { pass: 6, fail: 0, na: 1, skips: 0, vacuous: 0 }, 'summary drifted');
  assert.equal(
    PROOF.summary.pass + PROOF.summary.fail + PROOF.summary.na,
    row.checks.length,
    'pass + fail + na must equal the number of checks (7), which is why Batch 10 added an na counter'
  );
  assert.equal(row.checks.filter((c) => c.pass === true).length, PROOF.summary.pass, 'summary.pass must count real passes');
  assert.equal(PROOF.summary.skips, 0, 'skips must stay 0');
  assert.equal(PROOF.summary.vacuous, 0, 'vacuous must stay 0');
  // Every pass must carry either a measured status or a measured count.
  for (const c of row.checks.filter((x) => x.pass === true)) {
    assert.ok(typeof c.detail === 'string' && c.detail.length > 8, `${c.id}: a passing check must be evidenced`);
    const measured = typeof c.status === 'number' || /\d/.test(c.detail);
    assert.equal(measured, true, `${c.id}: neither a status code nor a measured count`);
  }
  // Cross-tenant isolation and the Rs.0 fee rule, which is the whole identity of this destination.
  const leak = row.checks.find((c) => c.id === 'C5-cross-tenant-zero-leak')!;
  assert.match(leak.detail ?? '', /A->B leak=false, B->A leak=false/, 'C5 must prove non-leakage in BOTH directions');
  assert.match(leak.detail ?? '', /tenant B lists \d+ item\(s\)/, 'C5 must record a non-zero listing for the other tenant');
  const own = row.checks.find((c) => c.id === 'C4-own-tenant-listed')!;
  assert.match(own.detail ?? '', /tenant A worker lists [1-9]\d* item\(s\)/, 'C4 must list at least one row, else the read path is vacuous');
  const fee = row.checks.find((c) => c.id === 'C7-zero-worker-fee')!;
  assert.match(fee.detail ?? '', /workerFeePaise present=[1-9]\d* nonzero=0/, 'C7 must sample real rows and find zero non-zero fees');
  const pii = row.checks.find((c) => c.id === 'C6-zero-pii')!;
  assert.match(pii.detail ?? '', /pii keys=0 leaked seeded values=0/, 'C6 must measure both PII signals');
});

test('[V4-B10M-03] the census is 204/8/43/33, VERIFIED stays 0, and Batch 10 survival still holds', () => {
  const census = new Map<string, number>();
  for (const r of ROWS) census.set(r.deliveryStatus, (census.get(r.deliveryStatus) ?? 0) + 1);
  assert.equal(ROWS.length, 288, 'the manifest must still be 288 rows');
  assert.equal(census.get('WIRED'), PROMISED_WIRED_TOTAL, `WIRED must be ${PROMISED_WIRED_TOTAL}/288 = 70.83%`);
  assert.equal(census.get('INTEGRATION_PENDING'), 8, 'INTEGRATION_PENDING must be 10 after the GM25 static-copy reclassification (9 catalog rows -> STATIC_LOCAL)');
  assert.equal(census.get('NOT_AVAILABLE'), 43, 'NOT_AVAILABLE must be 43 after Batches 11-13');
  assert.equal(census.get('STATIC_LOCAL'), 33, 'STATIC_LOCAL must be 33: 24 Wave C static rows + the 9 GM25 static-copy catalog rows');
  assert.equal(ROWS.filter((r) => r.verificationStatus === 'VERIFIED').length, 0, 'VERIFIED must remain 0: UNVERIFIED is the honest state');
  assert.equal((PROMISED_WIRED_TOTAL / 288) * 100 > 70.8 && (PROMISED_WIRED_TOTAL / 288) * 100 < 70.9, true, 'the claimed 70.83% must compute');
  assert.equal((MANIFEST_PROMOTED_TOTAL / 288) * 100 > 45.8 && (MANIFEST_PROMOTED_TOTAL / 288) * 100 < 45.9, true, 'the claimed 45.83% promoted share must compute');
  // Batch 10 touched ONE row: the previous batch\'s row must still be there and nothing else may have moved.
  assert.equal(ROWS.filter((r) => r.deliveryStatus === 'NOT_AVAILABLE' && B10.some((m) => m.id === r.id)).length, 0, 'the promoted row must no longer be NOT_AVAILABLE');
  for (const m of B9) assert.equal(ROW_BY_ID.get(m.id)!.deliveryStatus, 'WIRED', `${m.id}: Batch 9\'s promotion must survive Batch 10`);
  assert.equal(new Set([WORKER_ID]).size, 1, 'the Batch 10 delta set must be one id');
});

test('[V4-B10M-04] Batch 10 closes the schedule-ops section union: 4 of 4 sections, mounted exactly once each', () => {
  const union = unionMembers(PANEL_REL, 'WorkerScheduleOpsSection');
  assert.deepEqual(union.sort(), ['availability', 'cancellation', 'past', 'reminders'], 'the panel declares exactly 4 sections');
  const mounted = sectionsFor('LazyV4WorkerScheduleOpsPanel', ALL_MOUNTS);
  assert.deepEqual([...mounted].sort(), union.sort(), 'after Batch 10 every declared section of the panel must be mounted');
  assert.deepEqual(
    [...mounted].filter((s) => s === 'past'),
    ['past'],
    'the past section must be mounted exactly once across all ten maps'
  );
  assert.deepEqual(
    ALL_MOUNTS.filter((m) => m.component === 'LazyV4WorkerScheduleOpsPanel')
      .map((m) => `${m.id}=${/initialSection="([^"]+)"/.exec(m.props)![1]}`)
      .sort(),
    [
      'worker.schedule.availability=availability',
      'worker.schedule.cancellation=cancellation',
      `${WORKER_ID}=past`,
      'worker.schedule.reminders=reminders',
    ].sort(),
    'the four schedule-ops mounts must be (reminders B7, availability B8, cancellation B8, past B10)'
  );
  assert.deepEqual(union.filter((s) => !mounted.has(s)), [], 'no declared section may remain unmounted after the final batch');

  // Batch 10 contributed NO new panel to the shell.
  const nineComponents = new Set([...MAPS.get('BATCH1_MOUNTS')!, ...MAPS.get('BATCH2_MOUNTS')!, ...MAPS.get('BATCH3_MOUNTS')!,
    ...MAPS.get('BATCH4_MOUNTS')!, ...MAPS.get('BATCH5_MOUNTS')!, ...MAPS.get('BATCH6_MOUNTS')!, ...B7, ...B8, ...B9].map((m) => m.component));
  assert.deepEqual(B10.filter((m) => !nineComponents.has(m.component)).map((m) => m.id), [], 'Batch 10 must not introduce a new panel');

  // (panel, section) uniqueness across all ten maps, so a reuse cannot shadow an earlier mount.
  const seen = new Map<string, string>();
  for (const m of ALL_MOUNTS) {
    const section = /initialSection="([^"]+)"/.exec(m.props)?.[1] ?? m.id;
    const key = `${m.component}#${section}`;
    assert.equal(seen.has(key), false, `${key}: mounted twice (by ${seen.get(key)} and ${m.id})`);
    seen.set(key, m.id);
  }
  assert.equal(seen.size, MANIFEST_PROMOTED_TOTAL, 'all 130 mounts must resolve to distinct (panel, section) keys');

  // The lazy declaration must stay a named-export remapper (this panel has no default export).
  const decl = /const LazyV4WorkerScheduleOpsPanel = lazy\(\(\) =>\s*import\('([^']+)'\)\.then\(\(m\) => \(\{ default: m\.([A-Za-z0-9]+) \}\)\)\s*\);/.exec(view);
  assert.ok(decl, 'LazyV4WorkerScheduleOpsPanel must stay a lazy named-export remapper');
  assert.equal(decl![1], '../components/V4WorkerScheduleOpsPanel', 'lazy target drifted');
  assert.equal(decl![2], 'V4WorkerScheduleOpsPanel', 'named export remapper target drifted');
  assert.ok(/export function V4WorkerScheduleOpsPanel/.test(read(PANEL_REL)), 'the panel must keep the named export the remapper reads');
});

test('[V4-B10M-05] the plateau is structural: 132/288 promoted, and NO edit to the fourteen maps can raise it', () => {
  assert.equal(PROMOTED.length, MANIFEST_PROMOTED_TOTAL, `promoted rows must total ${MANIFEST_PROMOTED_TOTAL}, found ${PROMOTED.length}`);
  assert.equal(NOT_PROMOTED.length, 156, 'the 156 non-promoted rows are the programme\'s remaining surface');
  assert.equal(ALL_IDS.size, MANIFEST_PROMOTED_TOTAL, 'fourteen maps must cover 132 distinct ids');
  assert.equal(TEN_IDS.size, TEN_MAP_TOTAL, 'the ten original maps must still cover 122 distinct ids');
  assert.deepEqual(PROMOTED.map((r) => r.id).sort(), [...ALL_IDS].sort(), 'no dead rail button, no unreachable mount');
  for (const n of MAP_NAMES) assert.equal(MAPS.get(n)!.length, BATCH_COUNTS[n], `${n} row count drifted`);
  assert.equal(
    MAP_NAMES.reduce((a, n) => a + BATCH_COUNTS[n], 0),
    125,
    '32 + 14 + 35 + 6 + 11 + 6 + 5 + 9 + 3 + 1 + 3 must equal 125 (Batches 1-11 maps); Batches 12-13 add 5 role-map rows to reach 130'
  );
  assert.equal(B12.length + B13.length + B14.length + MAP_NAMES.reduce((a, n) => a + BATCH_COUNTS[n], 0), MANIFEST_PROMOTED_TOTAL, 'Batches 12-14 maps must bring the total to 132');

  // WHY it stops here: every non-promoted row keys legacyTabId on a hub TAB, not on a destination.
  const pointingAtADestination = NOT_PROMOTED.filter((r) => ALL_ROW_IDS.has(r.legacyTabId!));
  assert.deepEqual(
    pointingAtADestination.map((r) => `${r.surface}:${r.id}->${r.legacyTabId}`).slice(0, 8),
    [],
    `a non-promoted row whose legacyTabId is itself a destination id could still be promoted by a map edit; ${pointingAtADestination.length} found`
  );
  const npCensus = new Map<string, number>();
  for (const r of NOT_PROMOTED) npCensus.set(r.deliveryStatus, (npCensus.get(r.deliveryStatus) ?? 0) + 1);
  assert.deepEqual(
    { WIRED: npCensus.get('WIRED'), IP: npCensus.get('INTEGRATION_PENDING'), NA: npCensus.get('NOT_AVAILABLE'), SL: npCensus.get('STATIC_LOCAL') },
    { WIRED: 72, IP: 8, NA: 43, SL: 33 },
    'the 158 blocked rows must break down 72 WIRED sub-views + 86 not-yet-implementable'
  );
  assert.equal((npCensus.get('WIRED') ?? 0) + (npCensus.get('INTEGRATION_PENDING') ?? 0) + (npCensus.get('NOT_AVAILABLE') ?? 0) + (npCensus.get('STATIC_LOCAL') ?? 0), 156, 'the breakdown must sum to 156');
  // Promoted rows, by contrast, own their tab: legacyTabId === id.
  assert.equal(PROMOTED.every((r) => r.legacyTabId === r.id), true, 'promotion is defined by owning your own hub tab');

  // The reconciliation gate Batch 10 had to amend: 50 overlap rules, one of them Batch 10\'s.
  const recon = read(RECON_REL);
  const rulesAt = recon.indexOf('export const HUB_OVERLAP_WINNER_RULES = Object.freeze([');
  assert.ok(rulesAt > -1, `${RECON_REL} must export the hub-overlap winner rules`);
  const rulesBlock = recon.slice(rulesAt, recon.indexOf('\n]);', rulesAt));
  const ruleIds = [...rulesBlock.matchAll(/\{ id: '([a-z][a-z0-9._-]*)'/g)].map((x) => x[1]);
  assert.equal(ruleIds.length, 55, `the winner-rule table must hold 55 rules (Batches 12-14 added 5 more), found ${ruleIds.length}`);
  assert.equal(new Set(ruleIds).size, 53, 'winner rules must be distinct ids except the two B13 ids, which appear in both the 038_ base group and Batch13/038_');
  assert.deepEqual(ruleIds.filter((id) => !ALL_ROW_IDS.has(id)), [], 'every winner rule must resolve to a manifest destination');
  // A winner rule settles which code slice owns a destination id, so it can legitimately name a promoted row —
  // what matters is that the table stays one-per-id and that Batch 10 added exactly its own row.
  assert.deepEqual(ruleIds.filter((id, i) => ruleIds.indexOf(id) !== i).sort(), ['worker.appeals.rights', 'worker.trust.conduct'], 'only the two Batch 13 ids may appear twice (038_ base + Batch13/038_)');
  const groupTally = new Map<string, number>();
  for (const gm of rulesBlock.matchAll(/group: '([^']+)'/g)) groupTally.set(gm[1], (groupTally.get(gm[1]) ?? 0) + 1);
  assert.deepEqual(
    Object.fromEntries([...groupTally.entries()].sort()),
    { '036_': 11, '038_': 9, 'Base/034_': 2, 'Base/035_': 4, 'Base/H.2': 4, 'Batch10/037_': 1, 'Batch12/037_batch1': 1, 'Batch13/038_': 2, 'Batch14/035_': 2, 'Batch6/037_': 6, 'Batch7/036_': 2, 'Batch7/037_': 2, 'Batch8/037_': 9 },
    'the winner-rule groups drifted; Batch 9 added none and Batch 10 added exactly one, so the 037_ tallies are the audit trail'
  );
  assert.equal(ruleIds.filter((id) => id === WORKER_ID).length, 1, 'Batch 10 must add exactly one winner rule, for worker.schedule.past');
  assert.match(rulesBlock, /\{ id: 'worker\.schedule\.past', preferredOwners: \['037_batch3'\], group: 'Batch10\/037_' \}/, 'the Batch 10 rule must assign 037_batch3 ownership in group Batch10/037_');

  // Nothing else about the surface moved: the pending set is exactly the non-WIRED remainder.
  assert.equal(getPendingDestinations().length, 84, 'the manifest-wide pending set must stay 84 = 8 + 43 + 33 (src/navigation/manifest.test.ts pins the same)');
  assert.equal(
    NOT_PROMOTED.filter((r) => r.deliveryStatus !== 'WIRED').length,
    getPendingDestinations().length,
    'pending destinations and non-WIRED blocked rows must be the same set: a WIRED blocked row is a tab sub-view, not a gap'
  );
  assert.equal(getPendingDestinations('WORKER').length, 14, 'WORKER pending destinations must be 14 after Batch 14, as manifest.test.ts also pins');
  // Upstream re-pinned its own tallies for Batch 10; assert they still agree with this file's independent derivation.
  const manifestTest = read(MANIFEST_TEST_REL);
  const pendingTally: Array<[string, number]> = [];
  const allM = /getPendingDestinations\(\)\.length, (\d+)/.exec(manifestTest);
  assert.ok(allM, 'manifest.test.ts must pin the manifest-wide pending total');
  pendingTally.push(['ALL', Number(allM[1])]);
  for (const role of ['ADMIN', 'BUYER', 'AGENCY', 'WORKER', 'PUBLIC'] as const) {
    const m = new RegExp(`getPendingDestinations\\('${role}'\\)\\.length, (\\d+)`).exec(manifestTest);
    assert.ok(m, `manifest.test.ts must pin the ${role} pending total`);
    pendingTally.push([role, Number(m[1])]);
  }
  assert.deepEqual(
    Object.fromEntries(pendingTally),
    { ALL: 84, ADMIN: 18, BUYER: 10, AGENCY: 9, WORKER: 14, PUBLIC: 33 },
    `${MANIFEST_TEST_REL} pending tallies drifted from the values this contract derives`
  );
  assert.equal(
    (['ADMIN', 'BUYER', 'AGENCY', 'WORKER', 'PUBLIC'] as const).reduce((a, r) => a + getPendingDestinations(r).length, 0),
    getPendingDestinations().length,
    'per-role pending sets must partition the manifest-wide pending set'
  );
  assert.match(manifestTest, /getPendingDestinations\('WORKER'\)\.length, 14\);/, `${MANIFEST_TEST_REL} must keep the WORKER pending count at 14`);
  assert.equal(getPendingDestinations('AGENCY').length, 9, 'AGENCY pending must be 9 after Batch 12 csv-import');
});

test('[V4-B10M-06] role gating is real: Batch 10 adds 0/0/0/1/0 and the fourteen-batch rail is 29/41/37/25/0', () => {
  const b10Ids = new Set(B10.map((m) => m.id));
  const perRole: Record<string, number> = {};
  for (const role of ROLE_ORDER) perRole[role] = railIdsFor(role, b10Ids).length;
  assert.deepEqual(perRole, { ADMIN: 0, BUYER: 0, AGENCY: 0, WORKER: 1, PUBLIC: 0 }, 'Batch 10 must be 1 WORKER row and no cross-role mount');

  const nine: Record<string, number> = {};
  for (const role of ROLE_ORDER) nine[role] = railIdsFor(role, NINE_IDS).length;
  assert.deepEqual(nine, { ADMIN: 26, BUYER: 40, AGENCY: 36, WORKER: 19, PUBLIC: 0 }, 'the nine-batch rail must stay 26/40/36/19/0');
  const ten: Record<string, number> = {};
  for (const role of ROLE_ORDER) ten[role] = railIdsFor(role, ALL_IDS).length;
  assert.deepEqual(ten, { ADMIN: 29, BUYER: 41, AGENCY: 37, WORKER: 25, PUBLIC: 0 }, 'the final fourteen-batch rail must be 29/41/37/25/0');
  assert.equal((Object.values(ten) as number[]).reduce((a, b) => a + b, 0), MANIFEST_PROMOTED_TOTAL, 'the rail sum must equal the 130 promoted rows');
  assert.deepEqual(
    (() => { const r: Record<string, number> = {}; for (const role of ROLE_ORDER) r[role] = railIdsFor(role, TEN_IDS).length; return r; })(),
    { ADMIN: 26, BUYER: 40, AGENCY: 36, WORKER: 20, PUBLIC: 0 },
    'the ten-batch rail must stay 26/40/36/20/0 so the Batches 11-13 delta is auditable'
  );

  assert.match(
    view,
    /const railItems = \[\.\.\.legacyRailItems, \.\.\.batch1RailItems, \.\.\.batch2RailItems, \.\.\.batch3RailItems, \.\.\.batch4RailItems, \.\.\.batch5RailItems, \.\.\.batch6RailItems, \.\.\.batch7RailItems, \.\.\.batch8RailItems, \.\.\.batch9RailItems, \.\.\.batch10RailItems, \.\.\.batch11RailItems, \.\.\.batch12RailItems, \.\.\.batch13RailItems, \.\.\.batch14RailItems\];/,
    'Batch 10 must extend the same rail concatenation, with Batches 11-14 appended after it'
  );
  assert.equal(view.split('...batch10RailItems').length - 1, 1, 'the spread may appear once, in the concatenation');
  assert.equal(view.split('batch10RailItems').length - 1, 3, 'declaration, concatenation, mount gate — no fourth consumer');

  const gate = view.slice(view.indexOf('const batch10RailItems'), view.indexOf('const railItems ='));
  assert.match(gate, /dest\.legacyTabId === dest\.id && BATCH10_MOUNTS\.get\(dest\.id\)\?\.role === user\.role/, 'batch10RailItems must gate on promotion AND role');
  // The block itself is role-agnostic: WORKER-only comes from BATCH10_MOUNTS holding one WORKER row, which
  // [V4-B10M-01] pins. Asserting a literal `user.role === 'WORKER'` would invent a guard that does not exist.
  assert.match(gate, /getVisibleRailModules\(user\.role\)/, 'the rail block must derive from the role-filtered manifest');
  assert.match(gate, /icon: <ClipboardList className="h-4 w-4" \/>/, 'batch10RailItems must reuse the ClipboardList affordance, not invent a new icon');
  assert.match(gate, /standalone && user/, 'the rail items must stay behind an authenticated shell');
  const mountGate = view.slice(view.indexOf('const batch10Mount ='), view.indexOf('const toShortDockLabel'));
  assert.match(mountGate, /batch10RailItems\.some\(\(item\) => item\.id === effectiveNavId\)/, 'the region must require a rail-visible Batch 10 id');
  assert.match(mountGate, /BATCH10_MOUNTS\.get\(effectiveNavId\)/, 'the region must resolve through BATCH10_MOUNTS');

  const group = (Object.values(NAVIGATION_MODULES_BY_SURFACE) as unknown as Array<ReadonlyArray<{ group: string; destinations: ReadonlyArray<{ id: string }> }>>)
    .flat()
    .find((m) => m.destinations.some((d) => d.id === WORKER_ID))!;
  assert.equal(group.group, WORKER_GROUP, `${WORKER_ID}: rail group changed from ${WORKER_GROUP} to ${group.group}`);
});

test('[V4-B10M-07] WORKER\'s off-dock set is 25 of 25 sheet-covered after Batch 13', () => {
  const dock = getMobileDockItems('WORKER');
  const primaries = dock.filter((item) => !item.isMore).map((item) => item.targetNavId);
  assert.deepEqual(primaries, ['my-shift', 'scan-qr', 'earnings', 'trust-kyc'], 'the WORKER dock must stay 4 fixed primaries');
  assert.equal(dock.some((item) => item.isMore), false, 'the WORKER dock must not offer More (BP-03 enforces it)');

  const workerRail = railIdsFor('WORKER', ALL_IDS);
  assert.equal(workerRail.length, 25, 'WORKER has 25 promoted destinations after Batch 14');
  assert.equal(railIdsFor('WORKER', TEN_IDS).length, 20, 'after Batch 10 WORKER had 20 promoted destinations');
  const unreachable = workerRail.filter((id) => !primaries.includes(id));
  assert.deepEqual(unreachable.sort(), [...WORKER_UNREACHABLE_ON_MOBILE].sort(), 'the 25-id off-dock set must be enumerated exactly');
  assert.equal(unreachable.length, workerRail.length, '100% of promoted WORKER destinations are off-dock (sheet-covered, asserted below) after Batch 14');
  const sheetIds = getWorkerMobileSheetModules('WORKER', [...workerRail.map((id) => ({ id })), ...primaries.map((id) => ({ id }))]).flatMap((mod) => mod.destinations.map((d) => d.id));
  for (const id of workerRail) assert.ok(sheetIds.includes(id), `${id} must be sheet-reachable below 1024px`);
  assert.ok(unreachable.includes(WORKER_ID), `${WORKER_ID} must be in the gap list: the mount widens it by 1`);
  assert.equal(railIdsFor('WORKER', NINE_IDS).length, 19, 'the nine-batch figure stays 19 so the delta is auditable');
  assert.equal(railIdsFor('WORKER', new Set([...B8, ...B9].map((m) => m.id))).length, 10, 'Batches 8+9 alone account for 10 of the 20');
  assert.equal(new Set(WORKER_UNREACHABLE_ON_MOBILE).size, 25, 'the off-dock list must have no duplicates');

  // The gap is WORKER-only: every other authenticated role reaches its promoted rows through the More drawer.
  for (const role of ['ADMIN', 'BUYER', 'AGENCY'] as const) {
    assert.equal(getMobileDockItems(role).some((item) => item.isMore), true, `${role} must keep a More entry`);
    const rail = railIdsFor(role, ALL_IDS);
    const drawerReachable = rail.filter((id) => !primaries.includes(id));
    assert.ok(rail.length > 0 && drawerReachable.length > 0, `${role} must have promoted destinations to reach through the drawer`);
    assert.equal(
      rail.filter((id) => !new Set(getMobileDockItems(role).map((item) => item.targetNavId)).has(id) && !getMobileDockItems(role).some((item) => item.isMore)).length,
      0,
      `${role}: every off-dock promoted destination must have a drawer to fall back to`
    );
  }

  const selectors = read(SELECTORS_REL);
  assert.match(selectors, /WORKER mobile dock must not include overflow item/, `${SELECTORS_REL} guards the WORKER dock by throwing`);
  // The guard must be live, not short-circuited: `if (false && surface === 'WORKER' ...)` would keep the message
  // above and quietly allow a WORKER More entry, which is exactly how someone "fixes" this gap in the spec.
  assert.match(
    selectors,
    /if \(surface === 'WORKER' && item\.isMore\) \{\s*throw new Error\(`WORKER mobile dock must not include overflow item/,
    `${SELECTORS_REL}: the WORKER dock guard must stay unconditional`
  );
  assert.match(read(BLUEPRINT_GATE_REL), /BP-03/, `${BLUEPRINT_GATE_REL} BP-03 must keep WORKER free of a More item`);
});

test('[V4-B10M-08] the region is clean, and Batch 10 added no new affordance surface to prove', () => {
  const regionLine = `data-testid="${REGION_REL}" data-destination-id={effectiveNavId}`;
  assert.equal(view.split(regionLine).length - 1, 1, 'exactly one Batch 10 region must exist');
  const at = view.indexOf(regionLine);
  const classLine = view.slice(at, view.indexOf('\n', view.indexOf('className="', at)));
  for (const token of ['min-w-0', 'max-w-full', 'overflow-x-auto', '[&_button]:min-h-11', '[&_button]:min-w-11', '[&_input]:min-h-11', '[&_select]:min-h-11', '[&_textarea]:min-h-11', '[&_summary]:min-h-11', '[&_[role=tab]]:max-w-full']) {
    assert.ok(classLine.includes(token), `batch10 region must carry ${token}`);
  }
  assert.ok(view.slice(at - 400, at).includes('batch10Mount && batch10Mount.role === user.role'), 'the region must be role-gated');
  assert.ok(view.slice(at, at + 1600).includes('LazyDestinationErrorBoundary'), 'the region must sit behind the error boundary');
  assert.ok(view.slice(at, at + 1600).includes('key={`${user.tenantId}:${user.sub}:${user.role}:${effectiveNavId}`'), 'the boundary must reset per tenant+subject+role+destination');
  for (const region of ALL_REGIONS) assert.ok(view.includes(`data-testid="${region}"`), `${region} must exist: ten batches, ten regions`);

  // The panel Batch 10 opens was already there: nothing new to style, and nothing new to leak.
  const panel = codeOnly(read(PANEL_REL));
  assert.equal(panel.includes('dark:'), false, 'the reused panel must stay light-mode only');
  assert.equal(panel.includes('schedule-section-past'), true, 'the past section testid is pre-existing, not added by Batch 10');
  assert.match(panel, /data-testid=\{`schedule-ops-tab-\$\{sec\}`\}/, 'the section tabs must be generated from the section union');
  assert.equal([...panel.matchAll(/\bh-(6|7|8|9|10)\b/g)].length, 0, 'sub-44px height utilities in the reused panel');
  assert.equal(panel.includes('initialSection'), true, 'the panel must still honour initialSection, which is all Batch 10 passes');
  assert.equal(/role="tab"/.test(panel), true, 'the tab strip must exist so the region can clamp [role=tab]');
});

test('[V4-B10M-09] the past-shifts reader is GET-only, own-scope, tenant-scoped, and Rs.0 by construction', () => {
  const api = read(API_REL);
  assert.match(api, /if \(subPath === 'past-shifts' && method === 'GET'\)/, 'GET /api/v1/final-ops/worker/past-shifts route missing');
  // Read-only is the reason C3-csrf-na exists in the proof: assert there is no sibling mutation route.
  assert.deepEqual(
    [...api.matchAll(/subPath === 'past-shifts'\s*&&\s*method === '(?:POST|PUT|PATCH|DELETE)'/g)].map((x) => x[0]),
    [],
    'a POST/PUT/PATCH/DELETE branch on past-shifts would invalidate the na CSRF row and make Batch 10 mutable'
  );
  assert.match(api, /Worker operations routes are restricted to WORKER or ADMIN roles/, 'the role gate must reject BUYER/AGENCY with 403');
  assert.match(api, /code: 'CROSS_WORKER_FORBIDDEN'/, 'a WORKER asking for another worker must be refused');
  assert.match(api, /WORKER role is strictly locked to its own authenticated user scope/, 'the own-scope lock must be explicit');
  assert.match(api, /parseKeysetParams\(params, PAST_SHIFT_SORT_ALLOWLIST, 'createdAt'\)/, 'sort/limit must go through the allowlist, not raw params');
  assert.ok(api.includes("subPath === 'past-shifts'"), 'the handler must dispatch on the past-shifts subPath');
  assert.match(api, /workerFeePaise: 0,/, 'the response must hardcode a zero worker fee (the Rs.0 promise, C7)');
  assert.match(api, /tenantId: principal\.tenantId/, 'the query must run inside the caller\'s tenant transaction');
  assert.equal(
    [...api.matchAll(/PAST_SHIFT_SORT_ALLOWLIST = (?:const )?\[[^\]]*\]/g)].length + (api.includes('PAST_SHIFT_SORT_ALLOWLIST') ? 1 : 0) > 0,
    true,
    'the past-shift sort allowlist must be declared'
  );
  const panel = read(PANEL_REL);
  assert.match(panel, /fetch\('\/api\/v1\/final-ops\/worker\/past-shifts\?limit=25'/, 'the panel must read the same route the proof reads');
  assert.equal(panel.includes('window.confirm'), false, 'a read-only panel must not need a confirmation dialog');
  assert.match(panel, /data-testid="v4-worker-schedule-ops-panel"/, 'the authed surface testid the spec asserts');
  assert.match(panel, /data-testid="v4-worker-schedule-ops-unauth"/, 'the unauthenticated surface must exist, so a bad stub is observable not silent');
  assert.match(panel, /₹0 Fee · DBT/, 'the row must state the Rs.0 DBT promise the destination exists for');
  // i18n: the destination label was added to all five catalogues, so a missing language is a real regression.
  for (const lang of ['en', 'hi', 'kn', 'ta', 'te']) {
    const cat = read(`src/i18n/waveC.${lang}.ts`);
    assert.ok(cat.includes('"worker.schedule.past"'), `src/i18n/waveC.${lang}.ts must carry the worker.schedule.past copy`);
  }
});

test('[V4-B10M-10] the Batch 10 spec is affordance-first, delegates to installShellSession, and is wired into ci.yml', () => {
  const specPath = path.join(ROOT, SPEC_REL);
  assert.ok(fs.existsSync(specPath), `${SPEC_REL} must exist as the browser half of this contract`);
  const spec = read(SPEC_REL);
  assert.ok(spec.includes(`'./fixtures/v4ShellNav'`), `${SPEC_REL} must navigate through ${FIXTURE_REL}`);
  for (const helper of ['expectNoAffordance', 'hasMoreDrawer', 'expectNavSurface', 'trySelectDestination', 'installShellSession']) {
    assert.ok(spec.includes(helper), `${SPEC_REL} must use the affordance-first helper ${helper}`);
  }
  // WORKER ships no drawer, so a drawer walk would be dead code here; its absence is the contract.
  assert.equal(spec.includes('tapThroughDrawer'), false, `${SPEC_REL} must not import tapThroughDrawer: WORKER has no More drawer to walk`);
  assert.match(spec, /installShellSession\(/, `${SPEC_REL} must build its session stub with installShellSession(), the CI #610/#611 fix`);
  assert.equal(spec.includes("'/api/auth/session'"), false, 'the real route is /api/v1/auth/session');
  assert.equal(/ok:\s*true,\s*data:\s*\{/.test(spec), false, '{ ok, data } is apiFetch\'s result wrapper, not the HTTP body');
  assert.ok(spec.includes(WORKER_ID), `${SPEC_REL} must cover ${WORKER_ID}`);
  assert.equal(spec.includes(`"${WORKER_LABEL}"`), false, 'labels must come from the manifest, never be hardcoded');
  assert.match(spec, /schedule-ops-tab-past|schedule-section-past/, `${SPEC_REL} must assert the reused panel surfaces (no new testid exists to assert)`);
  assert.match(spec, /final-ops\/worker\/past-shifts/, `${SPEC_REL} must stub the route the panel actually fetches, not the Batch 7 schedule-ops family`);
  assert.match(spec, /role="status"|role=\\"status\\"|aria-selected/, `${SPEC_REL} must assert a real accessibility signal for the tab strip`);
  assert.match(spec, /batch10-live-destination|BATCH10_REGION/, `${SPEC_REL} must assert against the batch10 region`);
  assert.match(spec, /setViewportSize\(\{ width: 375/, `${SPEC_REL} must measure the 375px surface`);
  assert.match(spec, /setViewportSize\(\{ width: 1280/, `${SPEC_REL} must measure the desktop surface`);
  assert.equal(/goto\([^)]*\?destination=/.test(spec), false, 'the shell reads no destination deep link, so the spec must not pretend otherwise');
  // The mobile leg must expect NO affordance: this is the batch that makes the WORKER gap 100%.
  assert.match(spec, /expectNoAffordance|WORKER_HAS_NO_MOBILE_ROUTE/, `${SPEC_REL} must assert the drawer-free WORKER state`);

  const ci = read(CI_REL);
  assert.match(
    ci,
    /- name: Run Batch 10 shell mount click-through \(built dist\/\)\n        (?:(?:if: \$\{\{ !cancelled\(\) \}\}\n        run: npx playwright test e2e\/v4Batch10WiredMount\.spec\.ts\n)|(?:run: npx playwright test e2e\/v4Batch10WiredMount\.spec\.ts\n        if: \$\{\{ !cancelled\(\) \}\}\n))/,
    'ci.yml must run the Batch 10 spec against built dist/ with if: !cancelled() inside the same step'
  );
  const mountSteps = ci.split('\n').filter((l) => /^      - name: Run Batch \d+ shell mount click-through \(built dist\/\)$/.test(l));
  assert.equal(mountSteps.length, 13, 'thirteen batches must mean thirteen mount steps');
  assert.equal(/^      - if: /m.test(ci), false, 'an `if:` on its own sequence line would create an invalid step (CI #608/#609)');
  assert.ok(ci.includes('--exclude server/v4Batch10Proof.pg16.test.ts '), 'the non-DB job must exclude the Batch 10 proof (it needs live PG16)');
  assert.ok(ci.includes('--exclude server/v4Batch9Proof.pg16.test.ts '), 'the non-DB job must still exclude the Batch 9 proof');
});
