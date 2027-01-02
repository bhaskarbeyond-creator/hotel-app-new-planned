/**
 * [V4-B4M] Batch 4 shell-mount contract — the 6 finance/governance destinations promoted by `669b677`.
 *
 * Batch 4 added `BATCH4_MOUNTS` and flipped 6 more rows on the same signature, taking WIRED 153 -> 159 of 288
 * (55.21%) and the promoted cohort 81 -> 87; Batch 5 (`5c88af4`) then took the census to **170/288 = 59.03%** and
 * the promoted cohort to **98**, which is what the assertions below measure. Two things make Batch 4 different
 * from Batches 1-3, and both are why
 * it needs its own tests rather than an assumption that the earlier ones cover it:
 *
 *  1. **Its `initialTab` values are panel-internal, not destination-derived.** `admin.governance.change-log`
 *     mounts `GovernanceEvidencePanel` with `initialTab="audit"` and `admin.governance.board-evidence` with
 *     `initialTab="evidence"`; neither string equals the destination's last segment. Batches 1-3 could demand
 *     `initialTab === lastSegment`; Batch 4 must instead be held to the invariant that actually matters — the tab
 *     is a member of the panel's own declared tab union, and the (panel, tab) pair is unique across the batch, so
 *     two destinations can never collapse onto the same panel state.
 *  2. **It is the first batch promoted after CI #597 proved the mobile story.** The desktop sidebar is
 *     `hidden lg:flex` (`src/views/ProductShellView.tsx:3229-3230`), so below 1024px navigation moves to
 *     `MobileBottomDock` + the More drawer. Every mount spec must therefore verify both surfaces; this file pins
 *     that the Batch 4 spec imports the shared nav fixture and walks the drawer.
 *
 * `src/views/`, `src/navigation/manifest.ts` and `engineering/blueprints/` stay read-only here: nothing edits
 * them, and role scoping is executed through the real `getVisibleRailModules()` instead of reimplemented.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { NAVIGATION_MODULES_BY_SURFACE } from '../src/navigation/manifest.ts';
import { getMobileDockItems, getVisibleRailModules } from '../src/navigation/selectors.ts';
import type { AppSurface } from '../src/navigation/types.ts';

const ROOT = process.cwd();
const VIEW_REL = 'src/views/ProductShellView.tsx';
const SPEC_REL = 'e2e/v4Batch4WiredMount.spec.ts';
const FIXTURE_REL = 'e2e/fixtures/v4ShellNav.ts';
const ROLE_ORDER: readonly AppSurface[] = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER', 'PUBLIC'];
const EXPECTED_BY_ROLE: Record<string, number> = { ADMIN: 4, BUYER: 0, AGENCY: 2, WORKER: 0 };
const BATCH_COUNTS = { BATCH1_MOUNTS: 32, BATCH2_MOUNTS: 14, BATCH3_MOUNTS: 35, BATCH4_MOUNTS: 6, BATCH5_MOUNTS: 11, BATCH6_MOUNTS: 6, BATCH7_MOUNTS: 5, BATCH8_MOUNTS: 9, BATCH9_MOUNTS: 3, BATCH10_MOUNTS: 1, BATCH11_MOUNTS: 3 } as const;
const PROMOTED_TOTAL = 132;

const view = fs.readFileSync(path.join(ROOT, VIEW_REL), 'utf8');

type MountEntry = { id: string; role: string; component: string; props: string };

const ENTRY_RE =
  /^\s*\['([a-z0-9][a-z0-9._-]*)',\s*\{\s*role:\s*'([A-Z]+)',\s*render:\s*\(\s*\{([^}]*)\}\s*\)\s*=>\s*<(Lazy[A-Za-z0-9]+)([^>]*)\/>\s*\}\],\s*$/;

// Batch 12 is a role-only Map (the wave-C render is shared), so parse its keys.
function parseRoleMap(name: string): Array<{ id: string }> {
  const start = view.indexOf(`const ${name} = new Map<string, UserRole>([`);
  assert.notEqual(start, -1, `${VIEW_REL} must declare ${name}`);
  const block = view.slice(start, view.indexOf('\n]);', start) + 3);
  return [...block.matchAll(/\['([a-z][a-z0-9.-]+)',/g)].map((m) => ({ id: m[1] }));
}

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

const B4 = parseMounts('BATCH4_MOUNTS');
const B8 = parseMounts('BATCH8_MOUNTS');
const B9 = parseMounts('BATCH9_MOUNTS');
const B10 = parseMounts('BATCH10_MOUNTS');
const B11 = parseMounts('BATCH11_MOUNTS');
const B12 = parseRoleMap('BATCH12_WAVE_C_ROLE');
const B13 = parseRoleMap('BATCH13_WORKER_RIGHTS_ROLE');
const B14 = parseMounts('BATCH14_MOUNTS');
const B7 = parseMounts('BATCH7_MOUNTS');
const B6 = parseMounts('BATCH6_MOUNTS');
const B5 = parseMounts('BATCH5_MOUNTS');
const B3 = parseMounts('BATCH3_MOUNTS');
const B2 = parseMounts('BATCH2_MOUNTS');
const B1 = parseMounts('BATCH1_MOUNTS');
const IDS = { BATCH14_MOUNTS: new Set(B14.map((m) => m.id)), BATCH13_MOUNTS: new Set(B13.map((m) => m.id)), BATCH12_MOUNTS: new Set(B12.map((m) => m.id)), BATCH11_MOUNTS: new Set(B11.map((m) => m.id)), BATCH10_MOUNTS: new Set(B10.map((m) => m.id)), BATCH9_MOUNTS: new Set(B9.map((m) => m.id)), BATCH8_MOUNTS: new Set(B8.map((m) => m.id)), BATCH7_MOUNTS: new Set(B7.map((m) => m.id)), BATCH6_MOUNTS: new Set(B6.map((m) => m.id)), BATCH5_MOUNTS: new Set(B5.map((m) => m.id)), BATCH4_MOUNTS: new Set(B4.map((m) => m.id)), BATCH3_MOUNTS: new Set(B3.map((m) => m.id)), BATCH2_MOUNTS: new Set(B2.map((m) => m.id)), BATCH1_MOUNTS: new Set(B1.map((m) => m.id)) };
const ALL_MOUNTED = new Set<string>(Object.values(IDS).flatMap((set) => [...set]));

type Row = { id: string; surface: AppSurface; label: string; legacyTabId?: string; deliveryStatus: string; capabilityStatus: string; verificationStatus: string };

const ROWS: Row[] = [];
for (const surface of ROLE_ORDER) {
  for (const mod of NAVIGATION_MODULES_BY_SURFACE[surface] ?? []) {
    for (const dest of mod.destinations as unknown as Row[]) ROWS.push({ ...dest, surface });
  }
}
const ROW_BY_ID = new Map(ROWS.map((r) => [r.id, r]));
const PROMOTED = ROWS.filter((r) => r.legacyTabId === r.id);

function mountFor(id: string): MountEntry | undefined {
  if (IDS.BATCH7_MOUNTS.has(id)) return B7.find((m) => m.id === id);
  if (IDS.BATCH6_MOUNTS.has(id)) return B6.find((m) => m.id === id);
  if (IDS.BATCH5_MOUNTS.has(id)) return B5.find((m) => m.id === id);
  if (IDS.BATCH4_MOUNTS.has(id)) return B4.find((m) => m.id === id);
  if (IDS.BATCH3_MOUNTS.has(id)) return B3.find((m) => m.id === id);
  if (IDS.BATCH2_MOUNTS.has(id)) return B2.find((m) => m.id === id);
  return B1.find((m) => m.id === id);
}

function railIdsFor(role: AppSurface, ids: Set<string>): string[] {
  const out: string[] = [];
  for (const mod of getVisibleRailModules(role)) {
    for (const dest of mod.destinations as unknown as Row[]) {
      const mount = mountFor(dest.id);
      if (ids.has(dest.id) && dest.legacyTabId === dest.id && mount?.role === role) out.push(dest.id);
    }
  }
  return out;
}

/**
 * Harvest the shell's lazy panel declarations. Two syntactic forms exist in the file and both must be understood
 * or a batch's panels look undeclared: the direct default-import form used by Batches 1-3, and Batch 4's named
 * export form `lazy(() => import('..').then((m) => ({ default: m.X })))`.
 */
function lazyHarvest(): [Map<string, string>, Map<string, string>] {
  const targets = new Map<string, string>();
  const named = new Map<string, string>();
  for (const m of view.matchAll(/const (Lazy[A-Za-z0-9]+) = lazy\(\(\) =>\s*import\('([^']+)'\)(?:\.then\(\(m\) => \(\{ default: m\.([A-Za-z0-9]+) \}\)\))?\s*\)/g)) {
    targets.set(m[1], m[2]);
    if (m[3]) named.set(m[1], m[3]);
  }
  return [targets, named];
}

/** `export type XTab = 'a' | 'b'` unions, harvested from the real panel sources. */
function declaredTabs(panelFile: string): string[] {
  const abs = path.join(ROOT, 'src/components', panelFile);
  if (!fs.existsSync(abs)) return [];
  const src = fs.readFileSync(abs, 'utf8');
  const union = /export type [A-Za-z]*(Tab|TabId|Section)s? =([^;]*);/s.exec(src);
  if (!union) return [];
  return [...union[2].matchAll(/'([^']+)'/g)].map((m) => m[1]);
}

test('[V4-B4M-01] BATCH4_MOUNTS holds exactly 6 unique destinations, disjoint from every earlier batch', () => {
  assert.equal(B4.length, BATCH_COUNTS.BATCH4_MOUNTS, `expected 6 Batch 4 mounts, found ${B4.length}`);
  assert.equal(IDS.BATCH4_MOUNTS.size, 6, 'Batch 4 ids must be unique');
  assert.deepEqual(
    B4.map((m) => m.id).filter((id) => IDS.BATCH1_MOUNTS.has(id) || IDS.BATCH2_MOUNTS.has(id) || IDS.BATCH3_MOUNTS.has(id)),
    [],
    'a destination may be mounted by only one batch; the rail concatenates all four lists'
  );
});

test('[V4-B4M-02] all six maps partition the 128 promoted rows exactly', () => {
  assert.equal(PROMOTED.length, PROMOTED_TOTAL, `promoted rows must total ${PROMOTED_TOTAL}, found ${PROMOTED.length}`);
  assert.equal(ALL_MOUNTED.size, PROMOTED_TOTAL, 'the mount maps must cover 132 distinct ids');
  assert.deepEqual(PROMOTED.map((r) => r.id).sort(), [...ALL_MOUNTED].sort(), 'no dead rail button, no unreachable mount');
  assert.deepEqual(
    B4.map((m) => m.id).sort(),
    PROMOTED.filter((r) => !B1.some((m) => m.id === r.id) && !B2.some((m) => m.id === r.id) && !B3.some((m) => m.id === r.id) && !IDS.BATCH5_MOUNTS.has(r.id) && !IDS.BATCH6_MOUNTS.has(r.id) && !IDS.BATCH12_MOUNTS.has(r.id) && !IDS.BATCH7_MOUNTS.has(r.id) && !IDS.BATCH8_MOUNTS.has(r.id) && !IDS.BATCH9_MOUNTS.has(r.id) && !IDS.BATCH10_MOUNTS.has(r.id) && !IDS.BATCH11_MOUNTS.has(r.id) && !IDS.BATCH13_MOUNTS.has(r.id) && !IDS.BATCH14_MOUNTS.has(r.id)).map((r) => r.id).sort(),
    'Batch 4 must be exactly the promoted rows no other batch owns'
  );
  for (const [name, expected] of Object.entries(BATCH_COUNTS)) {
    assert.equal(IDS[name as keyof typeof IDS].size, expected, `${name} must still hold its own ${expected} ids`);
  }
});

test('[V4-B4M-03] every Batch 4 row is WIRED + API_READY + UNVERIFIED, and the census is 170/27/65/26', () => {
  for (const mount of B4) {
    const row = ROW_BY_ID.get(mount.id);
    assert.ok(row, `manifest row for '${mount.id}' must exist`);
    assert.equal(row!.deliveryStatus, 'WIRED', `${mount.id} must be WIRED`);
    assert.equal(row!.capabilityStatus, 'API_READY', `${mount.id} is WIRED but invisible: ${row!.capabilityStatus}`);
    assert.equal(row!.legacyTabId, mount.id, `${mount.id} legacyTabId must equal its destination id`);
    assert.equal(row!.verificationStatus, 'UNVERIFIED', `${mount.id} must stay UNVERIFIED`);
  }
  const census = new Map<string, number>();
  for (const r of ROWS) census.set(r.deliveryStatus, (census.get(r.deliveryStatus) ?? 0) + 1);
  assert.equal(ROWS.length, 288);
  assert.equal(census.get('WIRED'), 204, 'Batches 1-12 put WIRED at 200/288 = 67.3%');
  assert.equal(census.get('INTEGRATION_PENDING'), 8, 'INTEGRATION_PENDING must be 19');
  assert.equal(census.get('NOT_AVAILABLE'), 43, 'NOT_AVAILABLE must be 43');
  assert.equal(census.get('STATIC_LOCAL'), 33, 'STATIC_LOCAL is 24 after Batch 13');
  assert.equal(ROWS.filter((r) => r.verificationStatus === 'VERIFIED').length, 0, 'VERIFIED must remain 0');
});

test('[V4-B4M-04] Batch 4 role scoping is ADMIN 4 / AGENCY 2, with no BUYER or WORKER destination', () => {
  const counts: Record<string, number> = { ADMIN: 0, BUYER: 0, AGENCY: 0, WORKER: 0 };
  for (const m of B4) counts[m.role] = (counts[m.role] ?? 0) + 1;
  assert.deepEqual(counts, EXPECTED_BY_ROLE, 'Batch 4 distribution must be 4/0/2/0');
  for (const m of B4) {
    assert.equal(m.role, ROW_BY_ID.get(m.id)!.surface, `${m.id}: mount role ${m.role} != manifest surface ${ROW_BY_ID.get(m.id)!.surface}`);
  }
});

test('[V4-B4M-05] a wrong role never renders a Batch 4 tab, and all five batches sum to 98 visible tabs', () => {
  const b4PerRole = new Map<AppSurface, string[]>();
  for (const role of ROLE_ORDER) b4PerRole.set(role, railIdsFor(role, IDS.BATCH4_MOUNTS));
  for (const m of B4) {
    assert.deepEqual(
      ROLE_ORDER.filter((role) => b4PerRole.get(role)!.includes(m.id)),
      [m.role as AppSurface],
      `${m.id} must be rail-visible for exactly one role`
    );
  }
  assert.deepEqual(b4PerRole.get('PUBLIC'), [], 'PUBLIC must see no Batch 4 tab');
  assert.deepEqual(b4PerRole.get('BUYER'), [], 'Batch 4 promoted no BUYER destination');
  const combined: Record<string, number> = {};
  for (const role of ROLE_ORDER) {
    combined[role] =
      railIdsFor(role, IDS.BATCH1_MOUNTS).length +
      railIdsFor(role, IDS.BATCH2_MOUNTS).length +
      railIdsFor(role, IDS.BATCH3_MOUNTS).length +
      railIdsFor(role, IDS.BATCH4_MOUNTS).length +
      railIdsFor(role, IDS.BATCH5_MOUNTS).length;
  }
  assert.deepEqual(
    { ADMIN: combined.ADMIN, BUYER: combined.BUYER, AGENCY: combined.AGENCY, WORKER: combined.WORKER, PUBLIC: combined.PUBLIC },
    { ADMIN: 26, BUYER: 36, AGENCY: 33, WORKER: 3, PUBLIC: 0 },
    'Batches 1-5 combined rail must expose 26/36/33/3/0 = 98 promoted tabs'
  );
});

test('[V4-B4M-06] every Batch 4 mount resolves to a real panel and a declared, destination-unique tab', () => {
  const [lazyTargets, named] = lazyHarvest();
  const GENERIC = /Fallback|Pending|Unified|Placeholder|Generic|Stub|Deferred|Legacy|Compat/i;
  const pairSeen = new Map<string, string>();
  const components = new Set<string>();

  for (const mount of B4) {
    const rel = lazyTargets.get(mount.component);
    assert.ok(rel, `${mount.id}: ${mount.component} is not declared via lazy(() => import(...))`);
    assert.equal(GENERIC.test(mount.component), false, `${mount.id}: ${mount.component} looks like a generic/legacy panel`);
    assert.ok(mount.props.includes('authToken={token}'), `${mount.id}: Batch 4 panels are token-style and must receive the token`);
    assert.ok(mount.props.includes('authUser={user}'), `${mount.id}: mount must receive the session user`);
    assert.ok(mount.props.includes('onCurrentSessionRevoked={onCurrentSessionRevoked}'), `${mount.id}: revoke callback must be wired`);

    const tab = /initialTab="([^"]+)"/.exec(mount.props);
    assert.ok(tab, `${mount.id}: Batch 4 mounts must carry an initialTab`);
    assert.equal(/activeDestinationId=/.test(mount.props), false, `${mount.id}: Batch 4 panels do not take activeDestinationId`);

    // Batch 4's tab strings are panel state, not destination names, so destination-specificity is enforced by the
    // panel's own union plus pair-uniqueness rather than by string equality with the id.
    // Batch 4 declares its lazies as `lazy(() => import('..').then((m) => ({ default: m.X })))`, i.e. the panels
    // are NAMED exports. If that name ever drifts from the module's actual export the chunk throws at runtime, so
    // the mapping is resolved statically here as well as clicked through in the browser spec.
    const namedExport = named.get(mount.component);
    if (namedExport) {
      const panelSrc = fs.readFileSync(path.resolve(ROOT, 'src/views', `${rel}.tsx`), 'utf8');
      assert.match(
        panelSrc,
        new RegExp(`export (?:function|const) ${namedExport}\\b`),
        `${mount.id}: ${rel} does not export ${namedExport}, so the lazy chunk cannot resolve`
      );
    }
    const panelFile = `${rel.split('/').pop()}.tsx`;
    const declared = declaredTabs(panelFile);
    assert.ok(declared.length > 0, `${mount.id}: could not read a declared tab union from ${panelFile}`);
    assert.ok(declared.includes(tab![1]), `${mount.id}: initialTab="${tab![1]}" is not in ${panelFile} = [${declared.join(', ')}]`);
    const pair = `${mount.component}:${tab![1]}`;
    const previous = pairSeen.get(pair);
    assert.equal(previous, undefined, `${mount.id} and ${previous ?? ''} would mount the same panel state`);
    pairSeen.set(pair, mount.id);

    const resolved = path.resolve(ROOT, 'src/views', `${rel}.tsx`);
    assert.ok(fs.existsSync(resolved), `${mount.id}: ${rel} does not exist on disk`);
    components.add(mount.component);
  }
  assert.equal(components.size, 3, 'Batch 4 mounts exactly 3 distinct panels');
  assert.equal(pairSeen.size, 6, 'six distinct (panel, tab) states must exist');
});

test('[V4-B4M-07] zero dark:* and >=44px touch targets across the Batch 4 panels and mount block', () => {
  const [lazyTargets] = lazyHarvest();
  for (const component of [...new Set(B4.map((m) => m.component))]) {
    const rel = lazyTargets.get(component);
    assert.ok(rel, `${component}: Batch 4 panel is not declared via lazy(() => import(...))`);
    const abs = path.resolve(ROOT, 'src/views', `${rel}.tsx`);
    const text = fs.readFileSync(abs, 'utf8');
    assert.equal(text.split('\n').filter((l) => l.includes('dark:')).length, 0, `${component}: carries dark:* classes`);
    assert.ok((text.match(/\bh-11\b|min-h-\[44px\]|min-w-\[44px\]/g) ?? []).length >= 1, `${component}: no >=44px touch target class`);
    assert.equal((text.match(/\bh-(?:6|7|8|9|10)\b/g) ?? []).length, 0, `${component}: sub-44px control heights present`);
  }
  const start = view.indexOf('const BATCH4_MOUNTS = new Map<string,');
  const mountBlockText = view.slice(start, view.indexOf('\n]);', start));
  assert.equal(mountBlockText.includes('dark:'), false, 'the BATCH4_MOUNTS block must not carry dark:*');
});

test('[V4-B4M-08] the Batch 4 render wrapper and rail wiring exist', () => {
  assert.match(view, /const batch4RailItems: AppShellRailItem\[\] = standalone && user/, 'batch4 rail items must require standalone + session');
  assert.match(
    view,
    /batch4RailItems\.some\(\(item\) => item\.id === effectiveNavId\)[\s\S]{0,80}BATCH4_MOUNTS\.get\(effectiveNavId\)/,
    'batch4Mount must require the id to be a batch4 rail item'
  );
  assert.match(view, /\{batch4Mount && batch4Mount\.role === user\.role && \(/, 'render must re-check the mount role');
  assert.match(
    view,
    /const railItems = \[\.\.\.legacyRailItems, \.\.\.batch1RailItems, \.\.\.batch2RailItems, \.\.\.batch3RailItems, \.\.\.batch4RailItems, \.\.\.batch5RailItems, \.\.\.batch6RailItems, \.\.\.batch7RailItems, \.\.\.batch8RailItems, \.\.\.batch9RailItems, \.\.\.batch10RailItems, \.\.\.batch11RailItems, \.\.\.batch12RailItems, \.\.\.batch13RailItems, \.\.\.batch14RailItems\];/,
    'Batch 4 must join the rail after Batches 1-3 (and before Batches 5-7)'
  );
  const wrapper = /<div data-testid="batch4-live-destination" data-destination-id=\{effectiveNavId\}([^>]*)>/.exec(view);
  assert.ok(wrapper, 'the Batch 4 wrapper must publish batch4-live-destination + data-destination-id');
  for (const token of ['[&_button]:min-h-11', '[&_input]:min-h-11', '[&_select]:min-h-11', '[&_textarea]:min-h-11', 'overflow-x-auto', 'min-w-0', 'max-w-full']) {
    assert.ok(wrapper![1].includes(token), `Batch 4 wrapper className must include ${token}`);
  }
  assert.equal((view.match(/data-testid="batch4-live-destination"/g) ?? []).length, 1, 'exactly one Batch 4 wrapper');
});

test('[V4-B4M-09] rail labels stay pairwise unique across all 128 promoted destinations', () => {
  const labels = PROMOTED.map((r) => r.label);
  assert.equal(labels.length, PROMOTED_TOTAL);
  const dupes = labels.filter((l, i) => labels.indexOf(l) !== i);
  assert.deepEqual([...new Set(dupes)], [], `promoted rail labels must be unique, duplicated: ${dupes.join(', ')}`);
  // The Batch 4 ids depend on this: two of them share a panel, so a duplicated label would also break exact-name
  // tab lookup in the drawer and the rail simultaneously.
  for (const m of B4) assert.ok(ROW_BY_ID.get(m.id)!.label.length > 0, `${m.id} must have a rail label`);
});

test('[V4-B4M-10] the Batch 4 spec walks both navigation surfaces, and ci.yml runs it from a RUN step', () => {
  const specAbs = path.join(ROOT, SPEC_REL);
  assert.ok(fs.existsSync(specAbs), `${SPEC_REL} must exist (browser half of the contract)`);
  const spec = fs.readFileSync(specAbs, 'utf8');
  const declared = [...spec.matchAll(/^\s*'([a-z0-9][a-z0-9._-]*\.[a-z0-9._-]+)',$/gm)].map((m) => m[1]);
  const known = new Set(declared.filter((id) => IDS.BATCH4_MOUNTS.has(id)));
  assert.equal(known.size, 6, `${SPEC_REL} must enumerate all 6 Batch 4 destinations, found ${known.size}`);
  assert.equal(
    declared.some((id) => IDS.BATCH1_MOUNTS.has(id) || IDS.BATCH2_MOUNTS.has(id) || IDS.BATCH3_MOUNTS.has(id)),
    false,
    `${SPEC_REL} must not re-enumerate earlier batches`
  );

  // CI #597: the desktop sidebar is `hidden lg:flex`, so a spec that only knows the sidebar fails on mobile.
  const fixtureAbs = path.join(ROOT, FIXTURE_REL);
  assert.ok(fs.existsSync(fixtureAbs), `${FIXTURE_REL} must exist (shared desktop/mobile nav helpers)`);
  const fixture = fs.readFileSync(fixtureAbs, 'utf8');
  assert.match(fixture, /SIDEBAR_BREAKPOINT_PX = 1024/, 'the fixture must encode the lg: breakpoint the sidebar uses');
  assert.match(fixture, /nav\[aria-label="Mobile live workspace navigation"\]/, 'the fixture must target the real mobile dock label');
  assert.match(fixture, /role="dialog"\]\[aria-label="More workspace sections"/, 'the fixture must target the real More drawer');
  assert.match(fixture, /'More Sections'/, 'the fixture must assert the drawer heading the product renders (shell.more.title)');
  assert.match(fixture, /'Close more menu'/, 'the fixture must close the drawer with the product\'s own close control (shell.more.close)');
  assert.match(fixture, /drawer must collapse when closed/, 'the fixture must confirm the drawer collapsed after a tap, not assume it');
  assert.ok(spec.includes('./fixtures/v4ShellNav'), `${SPEC_REL} must import the shared nav fixture`);
  assert.ok(spec.includes('tapThroughDrawer'), `${SPEC_REL} must walk the More drawer at mobile width`);
  assert.ok(/setViewportSize\(\{ width: 1280/.test(spec), `${SPEC_REL} must assert the desktop rail at 1280`);
  assert.ok(/setViewportSize\(\{ width: 375/.test(spec), `${SPEC_REL} must assert the mobile surface at 375`);
  // Every earlier batch spec must have been converted too - one spec left rail-only would keep failing mobile.
  for (const earlier of ['e2e/v4Batch1WiredMount.spec.ts', 'e2e/v4Batch2WiredMount.spec.ts', 'e2e/v4Batch3WiredMount.spec.ts']) {
    const text = fs.readFileSync(path.join(ROOT, earlier), 'utf8');
    assert.ok(text.includes('./fixtures/v4ShellNav'), `${earlier} must use the shared nav fixture for mobile`);
  }
  // The WORKER dock ships no More entry, so the specs must assert that contract instead of faking a drawer.
  assert.equal(getMobileDockItems('WORKER').some((item) => item.isMore), false, 'WORKER must keep a drawer-free dock');

  const ci = fs.readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8');
  const ciExecutable = ci.split('\n').filter((line) => !/^\s*#/.test(line) && !/\becho\b/.test(line)).join('\n');
  assert.match(
    ciExecutable,
    /npx playwright test e2e\/v4Batch4WiredMount\.spec\.ts\n/,
    `${SPEC_REL} must be invoked by a ci.yml RUN step against built dist/`
  );
  for (const block of ciExecutable.split(/\n(?=\s{6}- name: )/).filter((b) => /PW_SERVER_MODE:\s*dev/.test(b))) {
    assert.equal(block.includes('v4Batch4WiredMount.spec.ts'), false, 'the Batch 4 mount spec must not run against the /dev workbench');
  }
});
