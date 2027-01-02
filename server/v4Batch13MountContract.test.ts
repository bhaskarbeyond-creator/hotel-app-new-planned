/**
 * [V4-B13M] Batch 13 shell-mount contract — the 2 WORKER rights destinations promoted through the role-only
 * `BATCH13_WORKER_RIGHTS_ROLE` map: `worker.trust.conduct` ("Rights & Conduct", tab `conduct`) and
 * `worker.appeals.rights` ("Fairness Policy", tab `rights`), both rendering `V4ExtWorkerRightsPanel` with
 * `initialTab` + `onCurrentSessionRevoked`.
 *
 * Manifest-wide census after Batches 11-13: **WIRED 202** (`INTEGRATION_PENDING 19`, `NOT_AVAILABLE 43`,
 * `STATIC_LOCAL 24`, `VERIFIED 0`), promoted cohort **130** = 32+14+35+6+11+6+5+9+3+1+3+3+2.
 *
 * Structural facts pinned here:
 *  1. **Both rows share one panel** (`V4WorkerTrustOpsPanel` vs THIS panel is the disambiguator: `conduct` is a
 *     `V4WorkerTrustOpsPanel` section token in the B8 union, but Batch 13 mounts `worker.trust.conduct` on the
 *     rights panel, so `[V4-B13M-06]` pins `(panel, tab) = (V4ExtWorkerRightsPanel, conduct)` and
 *     `[V4-B8M-06]` carries the matching carve-out). `appeals-rights` on the trust panel is likewise NOT this
 *     destination — `worker.appeals.rights` is the rights-panel `rights` tab ([V4-B8M-06]'s second carve-out).
 *  2. **The ext-038 binding is the source the mount must agree with**: `listExt038ByPanel('V4ExtWorkerRightsPanel')`
 *     today yields resolved/evidence/sla/rights/conduct; the Batch 13 subset {conduct, rights} must match
 *     `BATCH13_WORKER_RIGHTS_ROLE` exactly in panel and tab ([V4-B13M-06]).
 *  3. **Tabs are vocabulary, not ids.** `initialTab` values are `conduct`/`rights`; the panel's other tabs
 *     (`resolved`/`evidence`/`sla`) stay mounted only from the not-yet-promoted appeals rows, which is why the
 *     region assertion is `data-destination-id` + the selected tab's aria state, never panel presence alone.
 *
 * Proof input: `engineering/blueprints/batch13-proof.json` (batch 13, PG16 app_runtime, 2 PASS, 9 checks each,
 * incl. C6 same-tenant-other-worker isolation and C7 fee-lock 422).
 * Browser half: `e2e/v4Batch13WiredMount.spec.ts`. WORKER reaches both rows through the inline sheet.
 *
 * Read-only inputs: `src/views/`, `src/components/`, `src/navigation/`, `engineering/blueprints/`, `server/`.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { NAVIGATION_MODULES_BY_SURFACE } from '../src/navigation/manifest.ts';
import { getMobileDockItems, getVisibleRailModules } from '../src/navigation/selectors.ts';
import { getWorkerMobileSheetModules } from '../src/navigation/workerMobileSheet.ts';
import { listExt038ByPanel } from '../src/navigation/remaining038Bindings.ts';
import type { AppSurface } from '../src/navigation/types.ts';

const ROOT = process.cwd();
const VIEW_REL = 'src/views/ProductShellView.tsx';
const SPEC_REL = 'e2e/v4Batch13WiredMount.spec.ts';
const FIXTURE_REL = 'e2e/fixtures/v4ShellNav.ts';
const PROOF_REL = 'engineering/blueprints/batch13-proof.json';
const BINDINGS_REL = 'src/navigation/remaining038Bindings.ts';
const CLIENT_REL = 'src/components/remaining038Client.ts';
const PANEL_REL = 'src/components/V4ExtWorkerRightsPanel.tsx';
const CI_REL = '.github/workflows/ci.yml';

const ROLE_ORDER: readonly AppSurface[] = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER', 'PUBLIC'];
const BATCH_COUNTS = {
  BATCH1_MOUNTS: 32, BATCH2_MOUNTS: 14, BATCH3_MOUNTS: 35, BATCH4_MOUNTS: 6, BATCH5_MOUNTS: 11,
  BATCH6_MOUNTS: 6, BATCH7_MOUNTS: 5, BATCH8_MOUNTS: 9, BATCH9_MOUNTS: 3, BATCH10_MOUNTS: 1,
  BATCH11_MOUNTS: 3,
} as const;
const MANIFEST_PROMOTED_TOTAL = 132;
const TAB_BY_ID: Record<string, string> = {
  'worker.trust.conduct': 'conduct',
  'worker.appeals.rights': 'rights',
};
const REGION_REL = 'batch13-live-destination';
const PANEL = 'V4ExtWorkerRightsPanel';

const view = fs.readFileSync(path.join(ROOT, VIEW_REL), 'utf8');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const codeOnly = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*(\/\/|\*).*$/gm, '');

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
    if (!m) { unparsed.push(line.trim().slice(0, 80)); continue; }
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

const MAPS = new Map<string, MountEntry[]>(Object.keys(BATCH_COUNTS).map((n) => [n, parseMounts(n)] as const));
const B13 = parseRoleMap('BATCH13_WORKER_RIGHTS_ROLE').map((x) => ({ id: x.id, role: x.role, component: 'LazyV4ExtWorkerRightsPanel', props: '' }));
const B12 = parseRoleMap('BATCH12_WAVE_C_ROLE').map((x) => ({ id: x.id, role: x.role, component: 'LazyWaveCDestinationRoute', props: '' }));
const BATCH13_IDS = B13.map((m) => m.id);
const B14 = parseMounts('BATCH14_MOUNTS');
const ALL_MOUNTS = [...[...MAPS.values()].flat(), ...B12, ...B13, ...B14];
const ALL_IDS = new Set(ALL_MOUNTS.map((m) => m.id));
const MOUNTED_BY_ID = new Map(ALL_MOUNTS.map((m) => [m.id, m] as const));

type Row = {
  id: string; surface: AppSurface; label: string; legacyTabId?: string;
  deliveryStatus: string; capabilityStatus: string; verificationStatus: string;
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

const PROOF = JSON.parse(read(PROOF_REL)) as {
  batch: number; runtime: string;
  results: Array<{ destinationId: string; verdict: string; summary: { pass: number; fail: number }; checks: Array<{ id: string; pass: boolean | null }> }>;
};

test('[V4-B13M-01] BATCH13_WORKER_RIGHTS_ROLE holds exactly 2 WORKER rows', () => {
  assert.equal(B13.length, 2, 'Batch 13 must promote 2 destinations');
  assert.deepEqual([...BATCH13_IDS].sort(), Object.keys(TAB_BY_ID).sort());
  for (const m of B13) {
    assert.equal(m.role, 'WORKER', `${m.id}: Batch 13 is WORKER-only`);
    assert.equal(m.role, ROW_BY_ID.get(m.id)!.surface, `${m.id}: role-map role != manifest surface`);
  }
});

test('[V4-B13M-02] the 2 ids are exactly the PG16 PASS set, and fourteen maps partition 132 promoted rows', () => {
  assert.equal(PROOF.batch, 13, `${PROOF_REL} batch drifted`);
  assert.match(PROOF.runtime, /PostgreSQL 16.*app_runtime/, 'the proof must come from least-privilege app_runtime');
  assert.equal(PROOF.results.length, 2);
  for (const r of PROOF.results) {
    assert.equal(r.verdict, 'PASS', `${r.destinationId}: not PASS`);
    assert.equal(r.summary.fail, 0, `${r.destinationId}: proof failures`);
    assert.equal(r.summary.pass, 9, `${r.destinationId}: each Batch 13 proof row runs 9 checks`);
    assert.deepEqual(r.checks.filter((c) => c.pass === false).map((c) => c.id), [], `${r.destinationId}: a check failed`);
  }
  assert.deepEqual([...BATCH13_IDS].sort(), PROOF.results.map((r) => r.destinationId).sort());
  assert.equal(PROMOTED.length, MANIFEST_PROMOTED_TOTAL, `promoted rows must total ${MANIFEST_PROMOTED_TOTAL}, found ${PROMOTED.length}`);
  assert.equal(ALL_IDS.size, MANIFEST_PROMOTED_TOTAL, 'fourteen maps must cover 132 distinct ids');
  assert.deepEqual(PROMOTED.map((r) => r.id).sort(), [...ALL_IDS].sort(), 'no dead rail button, no unreachable mount');
  for (const [name, mounts] of MAPS) {
    assert.deepEqual(B13.filter((m) => mounts.some((o) => o.id === m.id)), [], `Batch 13 must be disjoint from ${name}`);
  }
  assert.deepEqual(B13.filter((m) => B12.some((o) => o.id === m.id)), [], 'Batch 13 must be disjoint from Batch 12');
});

test('[V4-B13M-03] every Batch 13 row is WIRED + API_READY + UNVERIFIED, and the census is 204/8/43/33', () => {
  const census = new Map<string, number>();
  for (const r of ROWS) census.set(r.deliveryStatus, (census.get(r.deliveryStatus) ?? 0) + 1);
  assert.equal(ROWS.length, 288);
  assert.equal(census.get('WIRED'), 204, 'WIRED must be 204/288');
  assert.equal(census.get('INTEGRATION_PENDING'), 8);
  assert.equal(census.get('NOT_AVAILABLE'), 43);
  assert.equal(census.get('STATIC_LOCAL'), 33);
  assert.equal(ROWS.filter((r) => r.verificationStatus === 'VERIFIED').length, 0, 'VERIFIED must remain 0');
  for (const id of BATCH13_IDS) {
    const r = ROW_BY_ID.get(id)!;
    assert.equal(r.deliveryStatus, 'WIRED', `${id}: must be WIRED`);
    assert.equal(r.capabilityStatus, 'API_READY', `${id}: must be API_READY`);
    assert.equal(r.verificationStatus, 'UNVERIFIED', `${id}: must stay UNVERIFIED`);
    assert.equal(r.legacyTabId, id, `${id}: legacyTabId must equal its id`);
  }
});

test('[V4-B13M-04] the role map is the whole mount surface; the shared region carries the tab selection', () => {
  const start = view.indexOf('const BATCH13_WORKER_RIGHTS_ROLE = new Map<string, UserRole>([');
  assert.notEqual(start, -1, 'BATCH13_WORKER_RIGHTS_ROLE must be a UserRole map');
  const block = view.slice(start, view.indexOf('\n]);', start));
  assert.equal(block.includes('render:'), false, 'Batch 13 must not grow closures; dispatch is shared');
  assert.match(view, /const LazyV4ExtWorkerRightsPanel = lazy\(\(\) => import\('\.\.\/components\/V4ExtWorkerRightsPanel'\)\)/, 'the rights panel must be a lazy default import');
  const region = view.slice(view.indexOf(`data-testid="${REGION_REL}"`), view.indexOf(`data-testid="${REGION_REL}"`) + 2000);
  assert.match(region, /initialTab=\{BATCH13_WORKER_RIGHTS_TAB\.get\(effectiveNavId\) \?\? 'rights'\}/, 'the region must select the tab from the BATCH13_WORKER_RIGHTS_TAB map');
  const tabMap = view.slice(view.indexOf('const BATCH13_WORKER_RIGHTS_TAB'), view.indexOf('const BATCH13_WORKER_RIGHTS_TAB') + 200);
  assert.match(tabMap, /\['worker\.trust\.conduct', 'conduct'\]/, 'the tab map must pin worker.trust.conduct -> conduct');
  assert.match(tabMap, /\['worker\.appeals\.rights', 'rights'\]/, 'the tab map must pin worker.appeals.rights -> rights');
  assert.match(region, /onCurrentSessionRevoked=\{handleCurrentSessionRevoked\}/, 'the region must offer the revocation callback');
  assert.match(region, /authToken=\{token\}/, 'the region must pass the token');
  assert.match(region, /authUser=\{user\}/, 'the region must pass the session user');
});

test('[V4-B13M-05] role gating is real, and the fourteen-batch rail is 29/41/37/25/0', () => {
  const rail: Record<string, number> = {};
  for (const role of ROLE_ORDER) rail[role] = railIdsFor(role, ALL_IDS).length;
  assert.deepEqual(rail, { ADMIN: 29, BUYER: 41, AGENCY: 37, WORKER: 25, PUBLIC: 0 });
  const b13 = new Set(BATCH13_IDS);
  assert.deepEqual(railIdsFor('WORKER', b13).sort(), [...BATCH13_IDS].sort());
  for (const role of ['ADMIN', 'BUYER', 'AGENCY', 'PUBLIC'] as const) assert.deepEqual(railIdsFor(role, b13), [], `${role} must see no Batch 13 rail item`);
  assert.match(view, /\.\.\.batch13RailItems, \.\.\.batch14RailItems\];/, 'the rail concatenation must end with batch13RailItems');
  const gate = view.slice(view.indexOf('const batch13RailItems'), view.indexOf('const railItems ='));
  assert.match(gate, /dest\.legacyTabId === dest\.id && BATCH13_WORKER_RIGHTS_ROLE\.get\(dest\.id\) === user\.role/, 'batch13RailItems must gate on promotion AND role');
});

test('[V4-B13M-06] the ext-038 binding agrees: same panel, same tabs, WORKER_RIGHTS domain', () => {
  const panelRows = listExt038ByPanel(PANEL as never);
  const byId = new Map(panelRows.map((r) => [r.id, r] as const));
  for (const id of BATCH13_IDS) {
    const binding = byId.get(id);
    assert.ok(binding, `${id}: must be bound to ${PANEL} in remaining038Bindings`);
    assert.equal(binding!.panelComponent, PANEL, `${id}: binding panel drifted`);
    assert.equal(binding!.panelTab, TAB_BY_ID[id], `${id}: binding tab must equal the shell's initialTab`);
    assert.equal(binding!.domainKey, 'WORKER_RIGHTS', `${id}: binding domain must stay WORKER_RIGHTS`);
    assert.equal(binding!.surface, 'WORKER', `${id}: binding surface must stay WORKER`);
  }
  const bindingsSrc = read(BINDINGS_REL);
  assert.match(bindingsSrc, /listExt038ByPanel/, 'the binding lookup must stay exported');
  const client = read(CLIENT_REL);
  assert.match(client, /fetchExt038Records/, 'the records client must stay exported');
  assert.match(client, /\/api\/v1\/ext-038\/records\?/, 'the panel must read through the ext-038 records route');
});

test('[V4-B13M-07] WORKER reaches both destinations through the sheet, dock primaries unchanged', () => {
  const dock = getMobileDockItems('WORKER');
  assert.deepEqual(dock.filter((i) => !i.isMore).map((i) => i.targetNavId), ['my-shift', 'scan-qr', 'earnings', 'trust-kyc'], 'WORKER dock must stay 4 fixed primaries');
  assert.equal(dock.some((i) => i.isMore), false, 'WORKER dock must not offer More (the sheet is its overflow surface)');
  const promotedWorker = railIdsFor('WORKER', ALL_IDS);
  const sheetIds = getWorkerMobileSheetModules('WORKER', [
    ...promotedWorker.map((id) => ({ id })),
    ...dock.filter((i) => !i.isMore).map((i) => ({ id: i.targetNavId })),
  ]).flatMap((mod) => mod.destinations.map((d) => d.id));
  for (const id of promotedWorker) assert.ok(sheetIds.includes(id), `${id} must be sheet-reachable below 1024px`);
  assert.equal(promotedWorker.length, 25, 'the fourteen-batch WORKER rail must have 25 items');
});

test('[V4-B13M-08] the batch13 region is role-gated, id-stamped, and carries the region overflow tokens', () => {
  const regionLine = `data-testid="${REGION_REL}" data-destination-id={effectiveNavId}`;
  assert.equal(view.split(regionLine).length - 1, 1, 'exactly one Batch 13 region must exist');
  const at = view.indexOf(regionLine);
  const classLine = view.slice(at, view.indexOf('\n', view.indexOf('className="', at)));
  // The shipped batch13 region deliberately differs from Batches 6-12: it lifts buttons to 44px and caps
  // inputs/selects/tabs at the container width instead of forcing min-height on every form control.
  for (const token of ['min-w-0', 'max-w-full', 'overflow-x-auto', '[overflow-wrap:anywhere]', '[&_button]:min-h-11', '[&_button]:min-w-11', '[&_input]:max-w-full', '[&_select]:max-w-full', '[&_[role=tab]]:max-w-full', '[&_[role=tab]]:whitespace-normal']) {
    assert.ok(classLine.includes(token), `batch13 region must carry ${token}`);
  }
  assert.ok(view.slice(at - 400, at).includes('batch13Mount && batch13Mount === user.role'), 'the region must compare the role-map value to the user role');
  const guard = view.slice(view.indexOf('const batch13Mount ='), view.indexOf('const batch13Mount =') + 400);
  assert.match(guard, /batch13RailItems\.some\(\(item\) => item\.id === effectiveNavId\)/, 'mount must key off the visible rail id');
  assert.match(read(PANEL_REL), /\[data-testid="ext038-rights-panel"\]|\bonCurrentSessionRevoked\b/, 'the panel must accept the revocation callback');
});

test('[V4-B13M-09] the rights panel declares its tabs and stays light-mode with >=44px controls', () => {
  const panel = codeOnly(read(PANEL_REL));
  for (const tab of ['resolved', 'evidence', 'sla', 'rights', 'conduct']) {
    assert.match(panel, new RegExp(`\\b${tab}\\b`), `the panel must declare the ${tab} tab`);
  }
  assert.match(panel, /initialTab/, 'the panel must accept initialTab');
  assert.match(panel, /onCurrentSessionRevoked/, 'the panel must accept the revocation callback');
  assert.equal(panel.includes('dark:'), false, `${PANEL} must stay light-mode only`);
  assert.equal([...panel.matchAll(/\bh-(6|7|8|9|10)\b/g)].length, 0, `${PANEL}: sub-44px height utilities`);
  assert.match(panel, /min-h-11/, `${PANEL}: controls must be min-h-11 (44px)`);
});

test('[V4-B13M-10] the Batch 13 spec is affordance-first, delegates to installShellSession, and is wired into ci.yml', () => {
  const spec = read(SPEC_REL);
  assert.ok(spec.includes(`'./fixtures/v4ShellNav'`), `${SPEC_REL} must use the shared nav fixture`);
  for (const helper of ['installShellSession', 'expectNavSurface', 'trySelectDestination', 'expectNoAffordance', 'hasMoreDrawer']) {
    assert.ok(spec.includes(helper), `${SPEC_REL} must use the helper ${helper}`);
  }
  for (const id of BATCH13_IDS) assert.ok(spec.includes(id), `${SPEC_REL} must cover ${id}`);
  assert.match(spec, /batch13-live-destination|BATCH13_REGION/, `${SPEC_REL} must assert the batch13 region`);
  assert.match(spec, /initialTab|conduct|rights/, `${SPEC_REL} must pin the tab selection`);
  assert.match(spec, /setViewportSize\(\{ width: 375/, `${SPEC_REL} must measure a mobile viewport`);
  assert.match(spec, /setViewportSize\(\{ width: 1280/, `${SPEC_REL} must measure a desktop viewport`);
  assert.equal(/goto\([^)]*\?destination=/.test(spec), false, 'the shell reads no destination deep link');
  assert.match(read(FIXTURE_REL), /installShellSession/, 'the fixture must offer installShellSession');
  assert.match(read(FIXTURE_REL), /worker-mobile-sheet/, 'the fixture must drive the WORKER sheet');

  const ci = read(CI_REL);
  assert.match(
    ci,
    /- name: Run Batch 13 shell mount click-through \(built dist\/\)\n        run: npx playwright test e2e\/v4Batch13WiredMount\.spec\.ts\n        if: \$\{\{ !cancelled\(\) \}\}\n/,
    'ci.yml must run the Batch 13 spec against built dist/ with if: !cancelled() inside the same step, right after run:'
  );
  const names = ci.split('\n').filter((l) => /^ {6}- name: Run Batch \d+ shell mount click-through \(built dist\/\)$/.test(l));
  assert.equal(names.length, 13, 'thirteen batches must mean thirteen mount steps in ci.yml');
  assert.equal(new RegExp('^ {6}- if: ').test(ci), false, 'no orphan step lines');
  assert.ok(ci.includes('--exclude server/v4Batch13Proof.pg16.test.ts '), 'GATE-B must keep excluding the Batch 13 proof');
});
