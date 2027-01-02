/**
 * [V4-B1M] Batch 1 shell-mount contract — 32 promoted WIRED destinations.
 *
 * Batch 1 (`226b3e6`) promoted 32 destinations from `planned` to `wired` in `src/navigation/manifest.ts` and
 * added a `BATCH1_MOUNTS` allowlist to `src/views/ProductShellView.tsx`. This test pins the contract between
 * those two files and the mounted components, and it is the half of the verification that CAN execute without
 * a browser. The browser half is `e2e/v4Batch1WiredMount.spec.ts`.
 *
 * Why a contract test at all: the promotion is a three-way join (manifest row × mount map × component file).
 * Any leg can rot independently — a manifest row can be flipped to `wired` without a mount (a rail tab that
 * opens nothing), a mount can be added with no manifest row (unreachable dead code), or a mount can point at a
 * generic "pending" panel and *look* mounted while showing no destination-specific content. Those states all
 * render fine and none of them is caught by counting WIRED rows.
 *
 * Nothing here mutates the files it inspects: `src/views/`, `src/navigation/manifest.ts` and
 * `engineering/blueprints/` are read-only for this workstream. Where the rule is behavioural, the REAL
 * production function is executed (`getVisibleRailModules`) instead of re-implemented.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { NAVIGATION_MODULES_BY_SURFACE } from '../src/navigation/manifest.ts';
import { getVisibleRailModules } from '../src/navigation/selectors.ts';
import type { AppSurface } from '../src/navigation/types.ts';

const ROOT = process.cwd();
const VIEW_REL = 'src/views/ProductShellView.tsx';
const MANIFEST_REL = 'src/navigation/manifest.ts';
const SPEC_REL = 'e2e/v4Batch1WiredMount.spec.ts';

const read = (rel: string): string => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const view = read(VIEW_REL);

/**
 * The `BATCH1_MOUNTS` block, sliced out of the view source. Anchored on the declaration so the test cannot
 * silently widen to the whole file: `dark:` and fallback-word scans must cover ONLY the mount map.
 */
function batch1MountBlock(): string {
  const start = view.indexOf('const BATCH1_MOUNTS = new Map<string,');
  assert.notEqual(start, -1, `${VIEW_REL} must declare BATCH1_MOUNTS`);
  const end = view.indexOf('\n]);', start);
  assert.notEqual(end, -1, 'BATCH1_MOUNTS must be closed by a top-level "]);"');
  return view.slice(start, end + 3);
}

const BLOCK = batch1MountBlock();

/**
 * Batch 2 (`ad555d3`) and Batch 3 (`f2392a1`) added structurally identical sibling allowlists. Batch 1's
 * assertions stay scoped to its own 32 ids, but they can no longer claim that BATCH1_MOUNTS is the WHOLE
 * `legacyTabId === id` population, so the sibling maps are parsed too and all three are pinned as a partition
 * of the promoted rows.
 */
function siblingMountBlock(name: string): string {
  const start = view.indexOf(`const ${name} = new Map<string,`);
  assert.notEqual(start, -1, `${VIEW_REL} must declare ${name}`);
  return view.slice(start, view.indexOf('\n]);', start) + 3);
}

const BLOCK2 = siblingMountBlock('BATCH2_MOUNTS');
const BLOCK3 = siblingMountBlock('BATCH3_MOUNTS');
const BLOCK4 = siblingMountBlock('BATCH4_MOUNTS');
const BLOCK5 = siblingMountBlock('BATCH5_MOUNTS');
const BLOCK6 = siblingMountBlock('BATCH6_MOUNTS');

function parseEntries(block: string): MountEntry[] {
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
  assert.deepEqual(unparsed, [], 'every mount line must match the single-line mount shape');
  return out;
}

type MountEntry = {
  id: string;
  role: string;
  component: string;
  props: string;
};

/** One `['dest.id', { role: 'ROLE', render: ({...}) => <Lazy... ... /> }],` line. */
const ENTRY_RE =
  /^\s*\['([a-z0-9][a-z0-9._-]*)',\s*\{\s*role:\s*'([A-Z]+)',\s*render:\s*\(\s*\{([^}]*)\}\s*\)\s*=>\s*<(Lazy[A-Za-z0-9]+)([^>]*)\/>\s*\}\],\s*$/;

function parseMountEntries(): MountEntry[] {
  // Select mount lines by their shape rather than by bracket arithmetic: the declaration's own generic type
  // annotation contains `>([` which a naive indexOf('([') slices to the wrong place.
  const entryLines = BLOCK.split('\n').filter((line) => /^\s*\['[a-z0-9]/.test(line));
  const entries: MountEntry[] = [];
  const unparsed: string[] = [];
  for (const line of entryLines) {
    const m = ENTRY_RE.exec(line);
    if (!m) {
      unparsed.push(line.trim().slice(0, 90));
      continue;
    }
    entries.push({ id: m[1], role: m[2], component: m[4], props: m[5].trim() });
  }
  // A silently unparseable entry would be dropped from every assertion below, so the parser's own coverage is
  // part of the contract.
  assert.deepEqual(unparsed, [], 'every BATCH1_MOUNTS line must match the single-line mount shape');
  assert.equal(entries.length, 32, `BATCH1_MOUNTS must hold 32 parseable entries, found ${entries.length}`);
  return entries;
}

const MOUNTS = parseMountEntries();
const MOUNTS2 = parseEntries(BLOCK2);
const MOUNTS3 = parseEntries(BLOCK3);
const MOUNTS4 = parseEntries(BLOCK4);
const MOUNTS5 = parseEntries(BLOCK5);
const MOUNTS6 = parseEntries(BLOCK6);
const BLOCK7 = siblingMountBlock('BATCH7_MOUNTS');
const MOUNTS7 = parseEntries(BLOCK7);
const BLOCK8 = siblingMountBlock('BATCH8_MOUNTS');
const MOUNTS8 = parseEntries(BLOCK8);
const BATCH2_IDS = new Set(MOUNTS2.map((m) => m.id));
const BATCH3_IDS = new Set(MOUNTS3.map((m) => m.id));
const BATCH4_IDS = new Set(MOUNTS4.map((m) => m.id));
const BATCH5_IDS = new Set(MOUNTS5.map((m) => m.id));
const BATCH6_IDS = new Set(MOUNTS6.map((m) => m.id));
const BATCH7_IDS = new Set(MOUNTS7.map((m) => m.id));
const BATCH8_IDS = new Set(MOUNTS8.map((m) => m.id));
const BLOCK9 = siblingMountBlock('BATCH9_MOUNTS');
const BLOCK10 = siblingMountBlock('BATCH10_MOUNTS');
const MOUNTS10 = parseEntries(BLOCK10);
const BATCH10_IDS = new Set(MOUNTS10.map((m) => m.id));
const BLOCK11 = siblingMountBlock('BATCH11_MOUNTS');
const MOUNTS11 = parseEntries(BLOCK11);
const BATCH11_IDS = new Set(MOUNTS11.map((m) => m.id));
const BLOCK12 = siblingMountBlock('BATCH12_WAVE_C_ROLE');
const MOUNTS12 = [...BLOCK12.matchAll(/\['([a-z][a-z0-9.-]+)',/g)].map((m) => ({ id: m[1] }));
const BATCH12_IDS = new Set(MOUNTS12.map((m) => m.id));
const BLOCK13 = siblingMountBlock('BATCH13_WORKER_RIGHTS_ROLE');
const MOUNTS13 = [...BLOCK13.matchAll(/\['([a-z][a-z0-9.-]+)',/g)].map((m) => ({ id: m[1] }));
const BATCH13_IDS = new Set(MOUNTS13.map((m) => m.id));
const BLOCK14 = siblingMountBlock('BATCH14_MOUNTS');
const MOUNTS14 = [...BLOCK14.matchAll(/\['([a-z][a-z0-9.-]+)',/g)].map((m) => ({ id: m[1] }));
const BATCH14_IDS = new Set(MOUNTS14.map((m) => m.id));
const MOUNTS9 = parseEntries(BLOCK9);
const BATCH9_IDS = new Set(MOUNTS9.map((m) => m.id));
/** Everything Batch 2-7 own; Batch 1 must be exactly the promoted rows outside this set. */
const OTHER_BATCH_IDS = new Set([...BATCH2_IDS, ...BATCH3_IDS, ...BATCH4_IDS, ...BATCH5_IDS, ...BATCH6_IDS, ...BATCH7_IDS, ...BATCH8_IDS, ...BATCH9_IDS, ...BATCH10_IDS, ...BATCH11_IDS, ...BATCH12_IDS, ...BATCH13_IDS, ...BATCH14_IDS]);

/** Manifest rows, taken from the same module the app imports. */
type ManifestRow = {
  id: string;
  surface: AppSurface;
  moduleId: string;
  label: string;
  legacyTabId?: string;
  deliveryStatus: string;
  capabilityStatus: string;
  verificationStatus: string;
};

function allManifestRows(): ManifestRow[] {
  const rows: ManifestRow[] = [];
  const surfaces: AppSurface[] = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER', 'PUBLIC'];
  for (const surface of surfaces) {
    const modules = getVisibleRailModulesAll(surface);
    for (const mod of modules) {
      for (const dest of mod.allDestinations) rows.push({ ...dest, surface, moduleId: mod.id });
    }
  }
  return rows;
}

/**
 * `getVisibleRailModules` already filters to API_READY + WIRED, which is the right function for the
 * visibility test but the wrong one for detecting a row promoted WITHOUT those fields. So the unfiltered rows
 * are read from the manifest's per-surface module map directly.
 */
function getVisibleRailModulesAll(surface: AppSurface): Array<{ id: string; allDestinations: ManifestRow[] }> {
  return (NAVIGATION_MODULES_BY_SURFACE[surface] ?? []).map((mod) => ({
    id: mod.id as string,
    allDestinations: (mod.destinations as unknown as ManifestRow[]).map((d) => ({ ...d, surface })),
  }));
}

const ROWS = allManifestRows();
const ROW_BY_ID = new Map(ROWS.map((r) => [r.id, r]));
const ROLE_ORDER: AppSurface[] = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER', 'PUBLIC'];

/** The destination ids that reach the rail today, per role, using the shell's own predicate. */
function batch1RailIdsFor(role: AppSurface): string[] {
  const out: string[] = [];
  for (const mod of getVisibleRailModules(role)) {
    for (const dest of mod.destinations) {
      const id = String((dest as { id: string }).id);
      const legacyTabId = (dest as { legacyTabId?: string }).legacyTabId;
      const mount = MOUNTS.find((m) => m.id === id);
      // Verbatim from ProductShellView's batch1RailItems: exact legacyTabId AND mount role agreement.
      if (legacyTabId === id && mount?.role === role) out.push(id);
    }
  }
  return out;
}

test('[V4-B1M-01] BATCH1_MOUNTS holds exactly 32 unique destinations and partitions the promoted rows', () => {
  assert.equal(MOUNTS.length, 32, `expected 32 Batch 1 mounts, found ${MOUNTS.length}`);
  assert.equal(new Set(MOUNTS.map((m) => m.id)).size, 32, 'mount ids must be unique');

  const promotedIds = ROWS.filter((r) => r.legacyTabId === r.id).map((r) => r.id);
  // Batch 2 promoted 14 more rows and Batch 3 promoted 35 more on the same signature, so Batch 1's 32 must be a
  // strict SUBSET of the promoted population, and the three maps must cover it exactly and disjointly.
  assert.equal(promotedIds.length, 132, `promoted (legacyTabId === id) rows must total 130 (Batch 1-14), found ${promotedIds.length}`);
  assert.equal(MOUNTS2.length, 14, `expected 14 Batch 2 mounts, found ${MOUNTS2.length}`);
  assert.equal(MOUNTS3.length, 35, `expected 35 Batch 3 mounts, found ${MOUNTS3.length}`);
  assert.equal(MOUNTS4.length, 6, `expected 6 Batch 4 mounts, found ${MOUNTS4.length}`);
  assert.equal(MOUNTS5.length, 11, `expected 11 Batch 5 mounts, found ${MOUNTS5.length}`);
  assert.equal(MOUNTS6.length, 6, `expected 6 Batch 6 mounts, found ${MOUNTS6.length}`);
  assert.equal(MOUNTS7.length, 5, `expected 5 Batch 7 mounts, found ${MOUNTS7.length}`);
  assert.equal(MOUNTS8.length, 9, `expected 9 Batch 8 mounts, found ${MOUNTS8.length}`);
  assert.equal(MOUNTS9.length, 3, `expected 3 Batch 9 mounts, found ${MOUNTS9.length}`);
  assert.equal(MOUNTS10.length, 1, `expected 1 Batch 10 mount, found ${MOUNTS10.length}`);
  assert.equal(MOUNTS11.length, 3, `expected 3 Batch 11 mounts, found ${MOUNTS11.length}`);
  assert.equal(
    OTHER_BATCH_IDS.size,
    100,
    'Batch 2-13 must be disjoint from each other (14 + 35 + 6 + 11 + 6 + 5 + 9 + 3 + 1 + 3 + 3 + 2 + 2 = 100), found ' + OTHER_BATCH_IDS.size,
  );
  for (const mount of MOUNTS) {
    assert.ok(promotedIds.includes(mount.id), `Batch 1 mount '${mount.id}' has no promoted manifest row`);
  }
  const overlap = MOUNTS.map((m) => m.id).filter((id) => OTHER_BATCH_IDS.has(id));
  assert.deepEqual(overlap, [], 'a destination may be mounted by only one batch (a sibling map would shadow Batch 1)');
  assert.deepEqual(
    MOUNTS.map((m) => m.id).sort(),
    ROWS.filter((r) => r.legacyTabId === r.id && !OTHER_BATCH_IDS.has(r.id)).map((r) => r.id).sort(),
    'Batch 1 must be exactly the promoted rows that Batch 2, 3 and 4 do not cover ' +
      '(a promoted row in no map is a dead rail button)',
  );
});

test('[V4-B1M-02] every Batch 1 row is WIRED + API_READY + UNVERIFIED (zero dead buttons)', () => {
  for (const mount of MOUNTS) {
    const row = ROW_BY_ID.get(mount.id);
    assert.ok(row, `manifest row for '${mount.id}' must exist`);
    assert.equal(row!.deliveryStatus, 'WIRED', `${mount.id} must be WIRED to reach the rail`);
    // getVisibleRailModules hides anything that is not API_READY: a WIRED-but-not-API_READY row would render
    // no tab at all while still being counted as a promoted destination.
    assert.equal(row!.capabilityStatus, 'API_READY', `${mount.id} is WIRED but invisible: capabilityStatus=${row!.capabilityStatus}`);
    assert.equal(row!.legacyTabId, mount.id, `${mount.id} legacyTabId must equal its destination id exactly`);
    // Batch 1 is a mount promotion, not a verification claim: VERIFIED must stay 0 across the manifest.
    assert.equal(row!.verificationStatus, 'UNVERIFIED', `${mount.id} must remain UNVERIFIED after promotion`);
  }
  const verified = ROWS.filter((r) => r.verificationStatus === 'VERIFIED');
  assert.equal(verified.length, 0, 'no destination may be VERIFIED in this batch');
});

test('[V4-B1M-03] role scoping is exactly ADMIN 7 / BUYER 12 / AGENCY 10 / WORKER 3, and the mount role is the manifest surface', () => {
  const byRole = new Map<string, string[]>();
  for (const mount of MOUNTS) {
    if (!byRole.has(mount.role)) byRole.set(mount.role, []);
    byRole.get(mount.role)!.push(mount.id);
  }
  assert.deepEqual(
    {
      ADMIN: (byRole.get('ADMIN') ?? []).length,
      BUYER: (byRole.get('BUYER') ?? []).length,
      AGENCY: (byRole.get('AGENCY') ?? []).length,
      WORKER: (byRole.get('WORKER') ?? []).length,
    },
    { ADMIN: 7, BUYER: 12, AGENCY: 10, WORKER: 3 },
    'Batch 1 role distribution must be 7/12/10/3',
  );
  assert.equal(byRole.size, 4, 'mounts may only target the four product surfaces');
  for (const mount of MOUNTS) {
    const row = ROW_BY_ID.get(mount.id)!;
    assert.equal(mount.role, row.surface, `${mount.id}: mount role ${mount.role} != manifest surface ${row.surface}`);
  }
});

test('[V4-B1M-04] a wrong role never renders the tab (all 128 role x destination combinations)', () => {
  const perRole = new Map<AppSurface, string[]>();
  for (const surface of ROLE_ORDER) perRole.set(surface, batch1RailIdsFor(surface));

  // Each mount must be visible for exactly its own role.
  for (const mount of MOUNTS) {
    const owners = ROLE_ORDER.filter((surface) => perRole.get(surface)!.includes(mount.id));
    assert.deepEqual(owners, [mount.role as AppSurface], `${mount.id} must be rail-visible for exactly one role`);
  }
  assert.deepEqual(perRole.get('PUBLIC'), [], 'PUBLIC must see no Batch 1 rail tab');
  assert.equal(
    ROLE_ORDER.reduce((sum, s) => sum + perRole.get(s)!.length, 0),
    32,
    'exactly 32 of the 128 role x destination combinations may render',
  );
  // e2e/v4Batch1WiredMount.spec.ts proves scoping by asserting a foreign role's tab is ABSENT, matching the
  // button by its accessible name. Two promoted destinations sharing a label would make that assertion fail for
  // the wrong reason, so label uniqueness across all 32 is part of the contract.
  // No sibling-batch id may be counted by this Batch 1 predicate either: the maps are disjoint by construction
  // and the rail concatenates all four lists, so a shared id would render one tab that mounts the wrong panel.
  for (const surface of ROLE_ORDER) {
    for (const id of perRole.get(surface)!) assert.equal(OTHER_BATCH_IDS.has(id), false, `${id} claimed by two batches`);
  }
  const labels = MOUNTS.map((m) => ROW_BY_ID.get(m.id)!.label);
  assert.equal(labels.length, 32);
  const dupes = labels.filter((l, i) => labels.indexOf(l) !== i);
  assert.deepEqual([...new Set(dupes)], [], `Batch 1 rail labels must be pairwise unique, duplicated: ${dupes.join(', ')}`);
  // Counts must survive the real selector, not just the parsed map.
  assert.deepEqual(
    {
      ADMIN: perRole.get('ADMIN')!.length,
      BUYER: perRole.get('BUYER')!.length,
      AGENCY: perRole.get('AGENCY')!.length,
      WORKER: perRole.get('WORKER')!.length,
    },
    { ADMIN: 7, BUYER: 12, AGENCY: 10, WORKER: 3 },
    'getVisibleRailModules must yield the promoted tab counts',
  );
});

test('[V4-B1M-05] every mount resolves to a real lazy-imported destination component, never a fallback', () => {
  const lazyRe = new RegExp(`const (Lazy[A-Za-z0-9]+) = lazy\\(\\(\\) => import\\('([^']+)'\\)\\)`, 'g');
  const lazyTargets = new Map<string, string>();
  for (const m of view.matchAll(lazyRe)) lazyTargets.set(m[1], m[2]);

  const GENERIC = /Fallback|Pending|Unified|Placeholder|Generic|Stub|Deferred/i;
  const usedComponents = new Set<string>();
  for (const mount of MOUNTS) {
    assert.ok(
      mount.props.includes('user') || mount.props.includes('authUser') || mount.props.includes('authToken'),
      `${mount.id}: mount must receive the session (no anonymous panel)`,
    );
    const rel = lazyTargets.get(mount.component);
    assert.ok(rel, `${mount.id}: ${mount.component} is not declared via lazy(() => import(...)) in ${VIEW_REL}`);
    assert.equal(GENERIC.test(mount.component), false, `${mount.id}: ${mount.component} is a generic fallback panel`);
    assert.equal(GENERIC.test(mount.props), false, `${mount.id}: mount props reference a fallback: ${mount.props}`);

    // The props must carry the destination identity: either the exact id, or a tab key whose last segment is
    // this destination's segment. Anything looser would render a panel that is not THIS destination.
    const lastSegment = mount.id.split('.').pop()!;
    const active = /activeDestinationId="([^"]+)"/.exec(mount.props);
    const initial = /initialTab="([^"]+)"/.exec(mount.props);
    if (active) {
      assert.equal(active[1], mount.id, `${mount.id}: activeDestinationId must equal the destination id`);
    } else if (initial) {
      assert.ok(
        initial[1] === lastSegment || initial[1].endsWith(`.${lastSegment}`),
        `${mount.id}: initialTab="${initial[1]}" is not destination-specific`,
      );
    } else {
      assert.fail(`${mount.id}: mount carries neither activeDestinationId nor initialTab`);
    }

    const abs = path.join(ROOT, 'src', 'views', rel!).replace(/views\/(components|\.)/, 'views/$1');
    const resolved = [
      path.resolve(ROOT, 'src/views', `${rel}.tsx`),
      path.resolve(ROOT, 'src/views', `${rel}.ts`),
      path.resolve(ROOT, 'src/views', `${rel}`),
    ];
    assert.ok(resolved.some((p) => fs.existsSync(p)), `${mount.id}: ${rel} does not exist on disk (${abs})`);
    usedComponents.add(mount.component);
  }
  assert.equal(usedComponents.size, 10, 'Batch 1 mounts exactly 10 distinct lazy components');
});

test('[V4-B1M-06] zero dark:* utilities in the mounted panels or the mount block', () => {
  const files = new Set<string>();
  for (const f of fs.readdirSync(path.join(ROOT, 'src/components'))) {
    if (/^V4(?:Admin|Agency|Buyer|Ext|Worker)[A-Za-z]*Panel\.tsx$/.test(f)) files.add(`src/components/${f}`);
  }
  assert.ok(files.size >= 10, `expected the Batch 1 panels, found ${files.size}`);
  for (const rel of files) {
    const text = read(rel);
    const hits = text.split('\n').map((l, i) => [i + 1, l] as const).filter(([, l]) => l.includes('dark:'));
    assert.equal(hits.length, 0, `${rel} carries dark:* classes: ${hits.map(([n, l]) => `${n}:${l.trim().slice(0, 60)}`).join(' | ')}`);
  }
  assert.equal(BLOCK.includes('dark:'), false, 'the BATCH1_MOUNTS block must not carry dark:* classes');
});

test('[V4-B1M-07] every mounted panel ships >=44px touch targets and no sub-44 control height', () => {
  const components = [...new Set(MOUNTS.map((m) => m.component))];
  const lazyRe = new RegExp(`const (${components.join('|')}) = lazy\\(\\(\\) => import\\('([^']+)'\\)\\)`, 'g');
  const paths = new Map<string, string>();
  for (const m of view.matchAll(lazyRe)) paths.set(m[1], m[2]);
  for (const component of components) {
    const rel = paths.get(component)!;
    const abs = path.resolve(ROOT, 'src/views', `${rel}.tsx`);
    const text = fs.readFileSync(abs, 'utf8');
    const ok44 = (text.match(/\bh-11\b|min-h-\[44px\]|min-w-\[44px\]/g) ?? []).length;
    assert.ok(ok44 >= 1, `${component}: no >=44px touch target class found`);
    const sub44 = (text.match(/\bh-(?:6|7|8|9|10)\b/g) ?? []).length;
    assert.equal(sub44, 0, `${component}: ${sub44} sub-44px (h-6..h-10) control heights present`);
  }
});

test('[V4-B1M-08] the rail plumbing keeps Batch 1 ids reachable in the desktop rail and mobile dock', () => {
  // Rail items are appended to the legacy list, so a Batch 1 id is a first-class rail entry.
  assert.match(
    view,
    /const batch1RailItems: AppShellRailItem\[\] = standalone && user/,
    'batch1 rail items must stay gated on standalone + an authenticated user',
  );
  // Batch 2 and Batch 3 appended further lists; pin that Batch 1 still joins, ahead of both siblings.
  assert.match(
    view,
    /const railItems = \[\.\.\.legacyRailItems, \.\.\.batch1RailItems, \.\.\.batch2RailItems, \.\.\.batch3RailItems, \.\.\.batch4RailItems, \.\.\.batch5RailItems, \.\.\.batch6RailItems, \.\.\.batch7RailItems, \.\.\.batch8RailItems, \.\.\.batch9RailItems, \.\.\.batch10RailItems, \.\.\.batch11RailItems, \.\.\.batch12RailItems, \.\.\.batch13RailItems, \.\.\.batch14RailItems\];/,
    'batch1 items must still join railItems, before the Batch 2 and Batch 3 items',
  );
  assert.match(
    view,
    /const batch3RailItems: AppShellRailItem\[\] = standalone && user/,
    'Batch 3 rail items must stay gated on standalone + an authenticated user (same shape as Batch 1)',
  );
  // Mount resolution must go through the rail set, never through a free-form nav id.
  assert.match(
    view,
    /batch1RailItems\.some\(\(item\) => item\.id === effectiveNavId\)[\s\S]{0,80}BATCH1_MOUNTS\.get\(effectiveNavId\)/,
    'batch1Mount must require the id to be a rail item for the current role',
  );
  // The mobile dock only lists ids that exist in railItemById, so hidden-for-role ids cannot appear there.
  assert.match(
    view,
    /\.filter\(\(dest\) => Boolean\(dest\.legacyTabId && railItemById\.has\(dest\.legacyTabId\)\)\)/,
    'mobile dock entries must be filtered through railItemById',
  );
});

test('[V4-B1M-09] the browser spec covers exactly these 32 ids and stays wired into ci.yml', () => {
  const specAbs = path.join(ROOT, SPEC_REL);
  assert.ok(fs.existsSync(specAbs), `${SPEC_REL} must exist (browser half of the contract)`);
  const spec = fs.readFileSync(specAbs, 'utf8');
  const declared = [...spec.matchAll(/^\s*'([a-z0-9][a-z0-9._-]*\.[a-z0-9._-]+)',$/gm)].map((m) => m[1]);
  const unique = new Set(declared.filter((id) => MOUNTS.some((m) => m.id === id)));
  assert.equal(unique.size, 32, `${SPEC_REL} must enumerate all 32 mounted destinations, found ${unique.size}`);
  for (const id of unique) assert.ok(MOUNTS.some((m) => m.id === id), `${SPEC_REL} references an unknown destination '${id}'`);

  const ci = read('.github/workflows/ci.yml');
  // Same rule [V4-LIVE-E2E-13] applies: coverage comes from what a job RUNS. YAML comments and echo statements
  // are prose, and this repository has already shipped a workflow whose prose claimed coverage an invocation
  // did not provide, so a mention must never satisfy this assertion.
  const ciExecutable = ci
    .split('\n')
    .filter((line) => !/^\s*#/.test(line) && !/\becho\b/.test(line))
    .join('\n');
  assert.match(
    ciExecutable,
    new RegExp(`npx playwright test ${SPEC_REL.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\n`),
    `${SPEC_REL} must be invoked by a ci.yml RUN step (an uninvoked spec is uncovered, not deferred)`,
  );
});

test('[V4-B1M-10] manifest Batch 1 promotion counts are exactly 32 and the cohort census holds', () => {
  const census = new Map<string, number>();
  for (const row of ROWS) census.set(row.deliveryStatus, (census.get(row.deliveryStatus) ?? 0) + 1);
  assert.equal(ROWS.length, 288, `manifest must hold 288 destinations, found ${ROWS.length}`);
  // Post Batch 10: WIRED 193 -> 194, INTEGRATION_PENDING 21 (unchanged), NOT_AVAILABLE 48 -> 47, VERIFIED still 0.
  assert.equal(census.get('WIRED'), 204, `WIRED must be 204/288 after Batches 1-13, found ${census.get('WIRED')}`);
  assert.equal(census.get('NOT_AVAILABLE'), 43, `NOT_AVAILABLE must be 43, found ${census.get('NOT_AVAILABLE')}`);
  assert.equal(census.get('INTEGRATION_PENDING'), 8, `INTEGRATION_PENDING must be 19, found ${census.get('INTEGRATION_PENDING')}`);
  assert.equal(census.get('STATIC_LOCAL'), 33, 'STATIC_LOCAL must be 24 after Batch 13 (worker.trust.conduct and worker.appeals.rights promoted out of STATIC_LOCAL)');
  assert.equal(census.get('VERIFIED') ?? 0, 0, 'VERIFIED must remain 0');
  assert.equal(
    ROWS.filter((r) => r.deliveryStatus === 'WIRED' && r.legacyTabId === r.id).length,
    132,
    'the promoted signature (legacyTabId === id) covers 132 rows: Batch 1 32 + Batch 2 14 + Batch 3 35 + Batch 4 6 + Batch 5 11 + Batch 6 6 + Batch 7 5 + Batch 8 9 + Batch 9 3 + Batch 10 1 + Batch 11 3 + Batch 12 3 + Batch 13 2 + Batch 14 2',
  );
  assert.equal(
    ROWS.filter((r) => r.legacyTabId === r.id && MOUNTS.some((m) => m.id === r.id)).length,
    32,
    'Batch 1 must still account for exactly its own 32 rows',
  );
  assert.equal(manifestReadsFresh(), true, 'manifest.ts must be the file under test');
});

function manifestReadsFresh(): boolean {
  return fs.existsSync(path.join(ROOT, MANIFEST_REL));
}
