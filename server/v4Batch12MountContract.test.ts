/**
 * [V4-B12M] Batch 12 shell-mount contract — the 3 Wave C destinations promoted through the role-only
 * `BATCH12_WAVE_C_ROLE` map: `admin.tenants.maintenance` (ADMIN), `buyer.settings.integrations` (BUYER) and
 * `agency.crew.csv-import` (AGENCY). Unlike Batches 1-11 there is no per-destination render closure: the shell
 * renders one shared `LazyWaveCDestinationRoute` with `navKey={'wave-c:' + effectiveNavId}`, so this contract
 * pins the wave-C registry instead of a mount map.
 *
 * Manifest-wide census after Batches 11-13: **WIRED 202** (`INTEGRATION_PENDING 19`, `NOT_AVAILABLE 43`,
 * `STATIC_LOCAL 24`, `VERIFIED 0`), promoted cohort **130**.
 *
 * Structural facts pinned here:
 *  1. **Registry, not closures.** Each id must exist in `WAVE_C_REGISTRY` with `surface` equal to its role-map
 *     role, a declared `shell`, and a `/api/v1/wave-c-bindings/...` `requiredRoute`. The route component fails
 *     closed (`contract.surface !== surface` renders the unavailable copy), so a surface mismatch is a dead tab;
 *     `[V4-B12M-06]`/`[V4-B12M-08]` pin both the registry join and the dispatch props.
 *  2. **Dictionary titles are the rail labels.** `WaveCDestinationRoute` renders `copy.title` from the wave-C
 *     dictionary as its `<h1>`; `[V4-B12M-06]` pins en dictionary title == manifest label for all three ids, which
 *     is what lets the browser spec prove the right contract mounted.
 *  3. **Draft principal is scoped.** The batch12 region passes `draftPrincipal={{tenantId, userId: sub, role}}`
 *     (never persisted, in-memory locale-draft preservation only) — `[V4-B12M-08]`.
 *
 * Proof input: `engineering/blueprints/batch12-proof.json` (batch 12, PG16 app_runtime, 3 PASS).
 * Browser half: `e2e/v4Batch12WiredMount.spec.ts`.
 *
 * Read-only inputs: `src/views/`, `src/components/`, `src/navigation/`, `engineering/blueprints/`, `server/`.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { NAVIGATION_MODULES_BY_SURFACE } from '../src/navigation/manifest.ts';
import { getMobileDockItems, getVisibleRailModules } from '../src/navigation/selectors.ts';
import { WAVE_C_REGISTRY, getWaveCContract } from '../src/navigation/waveC/registry.ts';
import type { AppSurface } from '../src/navigation/types.ts';

const ROOT = process.cwd();
const VIEW_REL = 'src/views/ProductShellView.tsx';
const SPEC_REL = 'e2e/v4Batch12WiredMount.spec.ts';
const FIXTURE_REL = 'e2e/fixtures/v4ShellNav.ts';
const PROOF_REL = 'engineering/blueprints/batch12-proof.json';
const REGISTRY_REL = 'src/navigation/waveC/registry.ts';
const ROUTE_REL = 'src/components/waveC/WaveCDestinationRoute.tsx';
const DICT_EN_REL = 'src/i18n/waveC.en.ts';
const CI_REL = '.github/workflows/ci.yml';

const ROLE_ORDER: readonly AppSurface[] = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER', 'PUBLIC'];
const BATCH_COUNTS = {
  BATCH1_MOUNTS: 32, BATCH2_MOUNTS: 14, BATCH3_MOUNTS: 35, BATCH4_MOUNTS: 6, BATCH5_MOUNTS: 11,
  BATCH6_MOUNTS: 6, BATCH7_MOUNTS: 5, BATCH8_MOUNTS: 9, BATCH9_MOUNTS: 3, BATCH10_MOUNTS: 1,
  BATCH11_MOUNTS: 3,
} as const;
const MANIFEST_PROMOTED_TOTAL = 132;
const EXPECTED_SHELL: Record<string, string> = {
  'admin.tenants.maintenance': 'preference',
  'buyer.settings.integrations': 'preference',
  'agency.crew.csv-import': 'intake',
};
const EXPECTED_ROUTE: Record<string, string> = {
  'admin.tenants.maintenance': '/api/v1/wave-c-bindings/admin/tenants/maintenance',
  'buyer.settings.integrations': '/api/v1/wave-c-bindings/buyer/settings/integrations',
  'agency.crew.csv-import': '/api/v1/wave-c-bindings/agency/crew/csv-import',
};
const REGION_REL = 'batch12-live-destination';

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
const B12 = parseRoleMap('BATCH12_WAVE_C_ROLE').map((x) => ({ id: x.id, role: x.role, component: 'LazyWaveCDestinationRoute', props: '' }));
const B13 = parseRoleMap('BATCH13_WORKER_RIGHTS_ROLE').map((x) => ({ id: x.id, role: x.role, component: 'LazyV4ExtWorkerRightsPanel', props: '' }));
const BATCH12_IDS = B12.map((m) => m.id);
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

test('[V4-B12M-01] BATCH12_WAVE_C_ROLE holds exactly 3 rows, one per non-WORKER authenticated role', () => {
  assert.equal(B12.length, 3, 'Batch 12 must promote 3 destinations');
  assert.deepEqual([...BATCH12_IDS].sort(), Object.keys(EXPECTED_SHELL).sort());
  const byRole: Record<string, string> = {};
  for (const m of B12) byRole[m.role] = m.id;
  assert.deepEqual(byRole, {
    ADMIN: 'admin.tenants.maintenance',
    BUYER: 'buyer.settings.integrations',
    AGENCY: 'agency.crew.csv-import',
  });
  for (const m of B12) assert.equal(m.role, ROW_BY_ID.get(m.id)!.surface, `${m.id}: role-map role != manifest surface`);
});

test('[V4-B12M-02] the 3 ids are exactly the PG16 PASS set, and fourteen maps partition 132 promoted rows', () => {
  assert.equal(PROOF.batch, 12, `${PROOF_REL} batch drifted`);
  assert.match(PROOF.runtime, /PostgreSQL 16.*app_runtime/, 'the proof must come from least-privilege app_runtime');
  assert.equal(PROOF.results.length, 3);
  for (const r of PROOF.results) {
    assert.equal(r.verdict, 'PASS', `${r.destinationId}: not PASS`);
    assert.equal(r.summary.fail, 0, `${r.destinationId}: proof failures`);
    assert.deepEqual(r.checks.filter((c) => c.pass === false).map((c) => c.id), [], `${r.destinationId}: a check failed`);
  }
  assert.deepEqual([...BATCH12_IDS].sort(), PROOF.results.map((r) => r.destinationId).sort());
  assert.equal(PROMOTED.length, MANIFEST_PROMOTED_TOTAL, `promoted rows must total ${MANIFEST_PROMOTED_TOTAL}, found ${PROMOTED.length}`);
  assert.equal(ALL_IDS.size, MANIFEST_PROMOTED_TOTAL, 'fourteen maps must cover 132 distinct ids');
  assert.deepEqual(PROMOTED.map((r) => r.id).sort(), [...ALL_IDS].sort(), 'no dead rail button, no unreachable mount');
  for (const [name, mounts] of MAPS) {
    assert.deepEqual(B12.filter((m) => mounts.some((o) => o.id === m.id)), [], `Batch 12 must be disjoint from ${name}`);
  }
  assert.deepEqual(B12.filter((m) => B13.some((o) => o.id === m.id)), [], 'Batch 12 must be disjoint from Batch 13');
});

test('[V4-B12M-03] every Batch 12 row is WIRED + API_READY + UNVERIFIED, and the census is 204/8/43/33', () => {
  const census = new Map<string, number>();
  for (const r of ROWS) census.set(r.deliveryStatus, (census.get(r.deliveryStatus) ?? 0) + 1);
  assert.equal(ROWS.length, 288);
  assert.equal(census.get('WIRED'), 204, 'WIRED must be 204/288');
  assert.equal(census.get('INTEGRATION_PENDING'), 8);
  assert.equal(census.get('NOT_AVAILABLE'), 43);
  assert.equal(census.get('STATIC_LOCAL'), 33);
  assert.equal(ROWS.filter((r) => r.verificationStatus === 'VERIFIED').length, 0, 'VERIFIED must remain 0');
  for (const id of BATCH12_IDS) {
    const r = ROW_BY_ID.get(id)!;
    assert.equal(r.deliveryStatus, 'WIRED', `${id}: must be WIRED`);
    assert.equal(r.capabilityStatus, 'API_READY', `${id}: must be API_READY`);
    assert.equal(r.verificationStatus, 'UNVERIFIED', `${id}: must stay UNVERIFIED`);
    assert.equal(r.legacyTabId, id, `${id}: legacyTabId must equal its id`);
  }
});

test('[V4-B12M-04] Batch 12 adds no render closures of its own: the role map is the whole mount surface', () => {
  const start = view.indexOf('const BATCH12_WAVE_C_ROLE = new Map<string, UserRole>([');
  assert.notEqual(start, -1, 'BATCH12_WAVE_C_ROLE must be a UserRole map');
  const block = view.slice(start, view.indexOf('\n]);', start));
  assert.equal(block.includes('render:'), false, 'Batch 12 must not grow closures; dispatch is shared');
  assert.equal(block.includes('Lazy'), false, 'Batch 12 must not declare components inline');
  assert.match(view, /const LazyWaveCDestinationRoute = lazy\(\(\) => import\('\.\.\/components\/waveC\/WaveCDestinationRoute'\)\)/, 'the shared wave-C route must be a lazy default import');
  const gate = view.slice(view.indexOf('const batch12RailItems'), view.indexOf('const railItems ='));
  assert.match(gate, /dest\.legacyTabId === dest\.id && BATCH12_WAVE_C_ROLE\.get\(dest\.id\) === user\.role/, 'batch12RailItems must gate on promotion AND role via the role map');
});

test('[V4-B12M-05] role gating is real, and the fourteen-batch rail is 29/41/37/25/0', () => {
  const rail: Record<string, number> = {};
  for (const role of ROLE_ORDER) rail[role] = railIdsFor(role, ALL_IDS).length;
  assert.deepEqual(rail, { ADMIN: 29, BUYER: 41, AGENCY: 37, WORKER: 25, PUBLIC: 0 });
  const b12 = new Set(BATCH12_IDS);
  assert.deepEqual(railIdsFor('ADMIN', b12), ['admin.tenants.maintenance']);
  assert.deepEqual(railIdsFor('BUYER', b12), ['buyer.settings.integrations']);
  assert.deepEqual(railIdsFor('AGENCY', b12), ['agency.crew.csv-import']);
  assert.deepEqual(railIdsFor('WORKER', b12), []);
  assert.deepEqual(railIdsFor('PUBLIC', b12), []);
  assert.match(view, /\.\.\.batch11RailItems, \.\.\.batch12RailItems, \.\.\.batch13RailItems, \.\.\.batch14RailItems\];/, 'the rail concatenation must append batches 11-13 in order');
});

test('[V4-B12M-06] every id resolves in the wave-C registry with matching surface, shell and required route', () => {
  const dict = read(DICT_EN_REL);
  for (const m of B12) {
    const contract = getWaveCContract(m.id);
    assert.ok(contract, `${m.id}: must exist in WAVE_C_REGISTRY`);
    assert.equal(contract!.surface, m.role, `${m.id}: registry surface must equal the role-map role (the route fails closed otherwise)`);
    assert.equal(contract!.shell, EXPECTED_SHELL[m.id], `${m.id}: wave-C shell drifted`);
    assert.equal(contract!.requiredRoute, EXPECTED_ROUTE[m.id], `${m.id}: requiredRoute drifted`);
    assert.ok(WAVE_C_REGISTRY.some((c) => c.id === m.id), `${m.id}: registry must list the contract`);
    const titleAt = dict.indexOf(`"${m.id}": {`);
    assert.notEqual(titleAt, -1, `${DICT_EN_REL} must carry the ${m.id} dictionary entry`);
    const title = /"title":\s*"([^"]+)"/.exec(dict.slice(titleAt, titleAt + 300))?.[1];
    assert.equal(title, ROW_BY_ID.get(m.id)!.label, `${m.id}: en dictionary title must equal the manifest rail label`);
  }
  assert.match(read(REGISTRY_REL), /export function getWaveCContract/, 'registry lookup must stay exported');
});

test('[V4-B12M-07] all three roles keep a mobile More drawer, so Batch 12 is drawer-reachable everywhere it lives', () => {
  for (const role of ['ADMIN', 'BUYER', 'AGENCY'] as const) {
    assert.equal(getMobileDockItems(role).some((i) => i.isMore), true, `${role} must keep a More entry for its Batch 12 row`);
    const id = B12.find((m) => m.role === role)!.id;
    assert.equal(getMobileDockItems(role).some((i) => !i.isMore && i.targetNavId === id), false, `${role}/${id}: drawer-only, not a dock primary`);
  }
  assert.equal(getMobileDockItems('WORKER').some((i) => i.isMore), false, 'WORKER has no Batch 12 row and no drawer');
});

test('[V4-B12M-08] the batch12 region is role-gated, wave-c-keyed, draft-scoped and overflow-safe', () => {
  const regionLine = `data-testid="${REGION_REL}" data-destination-id={effectiveNavId}`;
  assert.equal(view.split(regionLine).length - 1, 1, 'exactly one Batch 12 region must exist');
  const at = view.indexOf(regionLine);
  const classLine = view.slice(at, view.indexOf('\n', view.indexOf('className="', at)));
  for (const token of ['min-w-0', 'max-w-full', 'overflow-x-auto', '[&_button]:min-h-11', '[&_button]:min-w-11', '[&_input]:min-h-11', '[&_select]:min-h-11', '[&_textarea]:min-h-11', '[&_summary]:min-h-11']) {
    assert.ok(classLine.includes(token), `batch12 region must carry ${token}`);
  }
  assert.ok(view.slice(at - 400, at).includes('batch12Mount && batch12Mount === user.role'), 'the region must compare the role-map value to the user role');
  const region = view.slice(at, at + 1800);
  assert.ok(region.includes('LazyDestinationErrorBoundary'), 'the region must sit behind the error boundary');
  assert.ok(region.includes('LazyWaveCDestinationRoute'), 'the region must render the shared wave-C route');
  assert.match(region, /navKey=\{'wave-c:' \+ effectiveNavId\}/, 'the route must be keyed by wave-c:<destination>');
  assert.match(region, /surface=\{user\.role\}/, 'the route surface must be the signed-in role');
  assert.match(region, /draftPrincipal=\{\{tenantId: user\.tenantId, userId: user\.sub, role: user\.role\}\}/, 'draft preservation must be scoped to tenant+subject+role');
  const guard = view.slice(view.indexOf('const batch12Mount ='), view.indexOf('const batch12Mount =') + 400);
  assert.match(guard, /batch12RailItems\.some\(\(item\) => item\.id === effectiveNavId\)/, 'mount must key off the visible rail id');
  assert.match(guard, /BATCH12_WAVE_C_ROLE\.get\(effectiveNavId\)/, 'mount must resolve through the role map');
});

test('[V4-B12M-09] the wave-C route fails closed on surface mismatch and stays light-mode with >=44px controls', () => {
  const route = codeOnly(read(ROUTE_REL));
  assert.match(route, /contract\.surface!==surface/, 'the route must render unavailable copy on a surface mismatch');
  assert.match(route, /getWaveCContract\(id\)/, 'the route must resolve its contract from the registry');
  assert.match(route, /navKey\.startsWith\('wave-c:'\)/, 'the route must strip the wave-c: prefix');
  assert.equal(route.includes('dark:'), false, 'WaveCDestinationRoute must stay light-mode only');
  assert.match(route, /min-h-11 min-w-11/, 'route toolbar controls must be 44px targets');
});

test('[V4-B12M-10] the Batch 12 spec is affordance-first, delegates to installShellSession, and is wired into ci.yml', () => {
  const spec = read(SPEC_REL);
  assert.ok(spec.includes(`'./fixtures/v4ShellNav'`), `${SPEC_REL} must use the shared nav fixture`);
  for (const helper of ['installShellSession', 'expectNavSurface', 'trySelectDestination', 'tapThroughDrawer', 'expectNoAffordance']) {
    assert.ok(spec.includes(helper), `${SPEC_REL} must use the helper ${helper}`);
  }
  for (const id of BATCH12_IDS) assert.ok(spec.includes(id), `${SPEC_REL} must cover ${id}`);
  assert.match(spec, /batch12-live-destination|BATCH12_REGION/, `${SPEC_REL} must assert the batch12 region`);
  assert.match(spec, /wave-c:/, `${SPEC_REL} must pin the wave-c: dispatch key`);
  assert.match(spec, /setViewportSize\(\{ width: 375/, `${SPEC_REL} must measure a mobile viewport`);
  assert.match(spec, /setViewportSize\(\{ width: 1280/, `${SPEC_REL} must measure a desktop viewport`);
  assert.equal(/goto\([^)]*\?destination=/.test(spec), false, 'the shell reads no destination deep link');
  assert.match(read(FIXTURE_REL), /installShellSession/, 'the fixture must offer installShellSession');

  const ci = read(CI_REL);
  assert.match(
    ci,
    /- name: Run Batch 12 shell mount click-through \(built dist\/\)\n        run: npx playwright test e2e\/v4Batch12WiredMount\.spec\.ts\n        if: \$\{\{ !cancelled\(\) \}\}\n/,
    'ci.yml must run the Batch 12 spec against built dist/ with if: !cancelled() inside the same step, right after run:'
  );
  const names = ci.split('\n').filter((l) => /^ {6}- name: Run Batch \d+ shell mount click-through \(built dist\/\)$/.test(l));
  assert.equal(names.length, 13, 'thirteen batches must mean thirteen mount steps in ci.yml');
  assert.equal(/^ {6}- if: /m.test(ci), false, 'no orphan `- if:` steps');
  assert.ok(ci.includes('--exclude server/v4Batch12Proof.pg16.test.ts '), 'GATE-B must keep excluding the Batch 12 proof');
});
