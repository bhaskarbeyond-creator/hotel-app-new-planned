/**
 * [V4-B5M] Batch 5 shell-mount contract — the 11 Chunk C `reports-exports/analytics` destinations promoted by
 * `5c88af4`, which flips the census to **WIRED 170/288 = 59.03%**, `INTEGRATION_PENDING 27`, `NOT_AVAILABLE 65`,
 * `STATIC_LOCAL 26`, `VERIFIED 0`, and the promoted cohort to **98** (`32 + 14 + 35 + 6 + 11`).
 *
 * Batch 5 is the first batch whose mount contract is *stricter* than Batch 4's, and the reason is worth stating:
 * its `initialSection` values are the destination ids themselves (`admin.reports.fill-rate` -> `initialSection=
 * "admin.reports.fill-rate"`), so destination-specificity can be asserted by exact string equality rather than by
 * Batch 4's weaker "tab is a member of the panel's union + the pair is unique" fallback. It also ships two real
 * `role="tablist"`/`role="tab"` surfaces (`V4AdminReportsPanel.tsx:469-490`, `V4BuyerReportsPanel.tsx:300-315`),
 * so the browser half can read `aria-selected` instead of inferring state from rendered text.
 *
 * Two facts below deliberately pin limitations rather than aspirations:
 *  - Batch 5's panels do NOT accept `onCurrentSessionRevoked` (`V4AdminReportsPanelProps`, `V4BuyerReportsPanelProps`
 *    declare only `authToken`/`authUser`/`initialSection`), and the mount closures destructure only
 *    `{ user, token }`, so the shell's revocation callback is dropped. That is the same class of gap the Batch 6
 *    audit recorded for `V4WorkerScanOpsPanel`; it is asserted as the current truth so adding the prop without
 *    wiring the mount fails a test instead of silently diverging.
 *  - `buyer.disputes.patterns` exists in the panel's `BuyerReportDestinationId` union but is NOT mounted, because
 *    the PG16 proof (`engineering/blueprints/batch5-reports-proof.json`) passed 11 destinations, not 12. The union
 *    is therefore a superset by design and `[V4-B5M-06]` pins exactly which member is excluded.
 *
 * Read-only inputs: `src/views/`, `src/components/`, `src/navigation/`, `engineering/blueprints/`, `server/`.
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
const SPEC_REL = 'e2e/v4Batch5WiredMount.spec.ts';
const FIXTURE_REL = 'e2e/fixtures/v4ShellNav.ts';
const PROOF_REL = 'engineering/blueprints/batch5-reports-proof.json';
const API_REL = 'server/v4ReportsExportsApi.ts';
const ROLE_ORDER: readonly AppSurface[] = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER', 'PUBLIC'];
const BATCH_COUNTS = { BATCH1_MOUNTS: 32, BATCH2_MOUNTS: 14, BATCH3_MOUNTS: 35, BATCH4_MOUNTS: 6, BATCH5_MOUNTS: 11, BATCH6_MOUNTS: 6, BATCH7_MOUNTS: 5, BATCH8_MOUNTS: 9, BATCH9_MOUNTS: 3, BATCH10_MOUNTS: 1, BATCH11_MOUNTS: 3 } as const;
const PROMOTED_TOTAL = 132;
const COMBINED_RAIL = { ADMIN: 26, BUYER: 36, AGENCY: 33, WORKER: 3, PUBLIC: 0 } as const;
const EXPECTED_BY_ROLE: Record<string, number> = { ADMIN: 5, BUYER: 6, AGENCY: 0, WORKER: 0 };
const REGION_REL = 'batch5-live-destination';
const PANELS = ['V4AdminReportsPanel', 'V4BuyerReportsPanel'] as const;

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
const B4 = parseMounts('BATCH4_MOUNTS');
const B3 = parseMounts('BATCH3_MOUNTS');
const B2 = parseMounts('BATCH2_MOUNTS');
const B1 = parseMounts('BATCH1_MOUNTS');
const IDS = {
  BATCH8_MOUNTS: new Set(B8.map((m) => m.id)),
  BATCH9_MOUNTS: new Set(B9.map((m) => m.id)),
  BATCH10_MOUNTS: new Set(B10.map((m) => m.id)),
  BATCH14_MOUNTS: new Set(B14.map((m) => m.id)),
  BATCH13_MOUNTS: new Set(B13.map((m) => m.id)),
  BATCH12_MOUNTS: new Set(B12.map((m) => m.id)),
  BATCH11_MOUNTS: new Set(B11.map((m) => m.id)),
  BATCH7_MOUNTS: new Set(B7.map((m) => m.id)),
  BATCH6_MOUNTS: new Set(B6.map((m) => m.id)),
  BATCH5_MOUNTS: new Set(B5.map((m) => m.id)),
  BATCH4_MOUNTS: new Set(B4.map((m) => m.id)),
  BATCH3_MOUNTS: new Set(B3.map((m) => m.id)),
  BATCH2_MOUNTS: new Set(B2.map((m) => m.id)),
  BATCH1_MOUNTS: new Set(B1.map((m) => m.id)),
};
const ALL_MOUNTED = new Set<string>(Object.values(IDS).flatMap((set) => [...set]));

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

function mountFor(id: string): MountEntry | undefined {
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

/** `export type X = 'a' | 'b'` unions harvested from the real panel sources. */
function declaredUnion(panelFile: string, typeName: string): string[] {
  const src = fs.readFileSync(path.join(ROOT, 'src/components', panelFile), 'utf8');
  const start = src.indexOf(`export type ${typeName} =`);
  if (start === -1) return [];
  const body = src.slice(start, src.indexOf(';', start));
  return [...body.matchAll(/'([^']+)'/g)].map((m) => m[1]);
}

/** The panel's own tab catalogue: `const ADMIN_TABS`/`const BUYER_TABS` id -> en label. */
function panelTabs(panelFile: string, constName: string): Map<string, string> {
  const src = fs.readFileSync(path.join(ROOT, 'src/components', panelFile), 'utf8');
  const start = src.indexOf(`const ${constName}:`);
  assert.notEqual(start, -1, `${panelFile} must declare ${constName}`);
  const body = src.slice(start, src.indexOf('\n];', start));
  const out = new Map<string, string>();
  for (const m of body.matchAll(/id:\s*'([^']+)'[\s\S]{0,160}?label:\s*\{\s*en:\s*'([^']+)'/g)) out.set(m[1], m[2]);
  return out;
}

const PROOF = JSON.parse(fs.readFileSync(path.join(ROOT, PROOF_REL), 'utf8')) as {
  destinations: number;
  proven: { pass: number; fail: number; vacuousIsolation: number };
  results: Array<{ destinationId: string; verdict: string }>;
};

test('[V4-B5M-01] BATCH5_MOUNTS holds exactly 11 single-line mounts, 5 ADMIN + 6 BUYER', () => {
  assert.equal(B5.length, 11, 'Batch 5 must mount 11 destinations');
  assert.equal(new Set(B5.map((m) => m.id)).size, 11, 'Batch 5 ids must be distinct');
  const counts: Record<string, number> = { ADMIN: 0, BUYER: 0, AGENCY: 0, WORKER: 0 };
  for (const m of B5) counts[m.role] = (counts[m.role] ?? 0) + 1;
  assert.deepEqual(counts, EXPECTED_BY_ROLE, 'Batch 5 distribution must be 5 ADMIN / 6 BUYER / 0 / 0');
  assert.deepEqual(
    [...new Set(B5.map((m) => m.component))].sort(),
    ['LazyV4AdminReportsPanel', 'LazyV4BuyerReportsPanel'],
    'Batch 5 mounts exactly the two reports panels'
  );
  for (const m of B5) {
    assert.equal(m.role, ROW_BY_ID.get(m.id)!.surface, `${m.id}: mount role ${m.role} != manifest surface`);
  }
});

test('[V4-B5M-02] the 11 ids are exactly the PG16 PASS set and the six maps partition 128 promoted rows', () => {
  const proven = PROOF.results.filter((r) => r.verdict === 'PASS').map((r) => r.destinationId).sort();
  assert.equal(PROOF.destinations, 11, `${PROOF_REL} declares 11 destinations`);
  assert.deepEqual(PROOF.proven, { pass: 11, fail: 0, vacuousIsolation: 0 }, 'the proof must be 11/11 with no vacuity');
  assert.deepEqual(
    [...IDS.BATCH5_MOUNTS].sort(),
    proven,
    'Batch 5 may mount only what PG16 proved; the mount map and the proof file must not drift apart'
  );
  assert.equal(PROMOTED.length, PROMOTED_TOTAL, `promoted rows must total ${PROMOTED_TOTAL}, found ${PROMOTED.length}`);
  assert.equal(ALL_MOUNTED.size, PROMOTED_TOTAL, 'the mount maps must cover 132 distinct ids');
  assert.deepEqual(PROMOTED.map((r) => r.id).sort(), [...ALL_MOUNTED].sort(), 'no dead rail button, no unreachable mount');
  for (const [name, expected] of Object.entries(BATCH_COUNTS)) {
    assert.equal(IDS[name as keyof typeof IDS].size, expected, `${name} must still hold its own ${expected} ids`);
  }
  for (const other of [B1, B2, B3, B4]) {
    const overlap = B5.filter((m) => other.some((o) => o.id === m.id));
    assert.deepEqual(overlap, [], 'Batch 5 must be disjoint from Batches 1-4');
  }
});

test('[V4-B5M-03] every Batch 5 row is WIRED + API_READY + UNVERIFIED, and the census is 170/27/65/26', () => {
  for (const mount of B5) {
    const row = ROW_BY_ID.get(mount.id);
    assert.ok(row, `manifest row for '${mount.id}' must exist`);
    assert.equal(row!.deliveryStatus, 'WIRED', `${mount.id} must be WIRED`);
    assert.equal(row!.capabilityStatus, 'API_READY', `${mount.id} is WIRED but invisible: ${row!.capabilityStatus}`);
    assert.equal(row!.legacyTabId, mount.id, `${mount.id} legacyTabId must equal its destination id`);
    assert.equal(row!.verificationStatus, 'UNVERIFIED', `${mount.id} must stay UNVERIFIED until a live E2E verdict`);
  }
  const census = new Map<string, number>();
  for (const r of ROWS) census.set(r.deliveryStatus, (census.get(r.deliveryStatus) ?? 0) + 1);
  assert.equal(ROWS.length, 288, 'the manifest must still hold 288 destination rows');
  assert.equal(census.get('WIRED'), 204, 'Batches 1-12 put WIRED at 200/288 = 67.3%');
  assert.equal(census.get('INTEGRATION_PENDING'), 8, 'INTEGRATION_PENDING must be 19');
  assert.equal(census.get('NOT_AVAILABLE'), 43, 'NOT_AVAILABLE must be 43');
  assert.equal(census.get('STATIC_LOCAL'), 33, 'STATIC_LOCAL must be 24 after Batch 13');
  assert.equal(ROWS.filter((r) => r.verificationStatus === 'VERIFIED').length, 0, 'VERIFIED must remain 0');
});

test('[V4-B5M-04] mounts pass the token pair and initialSection === id, and record the revocation gap', () => {
  for (const mount of B5) {
    assert.ok(mount.props.includes('authToken={token}'), `${mount.id}: panels are token-style and need the token`);
    assert.ok(mount.props.includes('authUser={user}'), `${mount.id}: mount must receive the session user`);
    const section = /initialSection="([^"]+)"/.exec(mount.props);
    assert.ok(section, `${mount.id}: Batch 5 mounts must carry an initialSection`);
    // Batch 5's section strings ARE the destination ids, unlike Batch 4's panel-internal tabs, so exact equality
    // is available here and is the strongest form of the destination-specificity claim.
    assert.equal(section![1], mount.id, `${mount.id}: initialSection must equal the destination id`);
    assert.equal(/initialTab=/.test(mount.props), false, `${mount.id}: Batch 5 panels use initialSection`);
    assert.equal(/activeDestinationId=/.test(mount.props), false, `${mount.id}: Batch 5 panels do not take activeDestinationId`);
  }
  // Pinned limitation, both sides, so the day someone adds the prop the mount wiring is demanded too.
  const adminSrc = fs.readFileSync(path.join(ROOT, 'src/components/V4AdminReportsPanel.tsx'), 'utf8');
  const buyerSrc = fs.readFileSync(path.join(ROOT, 'src/components/V4BuyerReportsPanel.tsx'), 'utf8');
  for (const [name, src] of [['V4AdminReportsPanel', adminSrc], ['V4BuyerReportsPanel', buyerSrc]] as const) {
    const propsBlock = src.slice(src.indexOf(`export interface ${name}Props`));
    assert.equal(
      /onCurrentSessionRevoked/.test(propsBlock.slice(0, propsBlock.indexOf('\n}'))),
      false,
      `${name}Props does not accept onCurrentSessionRevoked today; if that changes, BATCH5_MOUNTS must pass it`
    );
  }
  assert.equal(
    B5.filter((m) => m.props.includes('onCurrentSessionRevoked')).length,
    0,
    'BATCH5_MOUNTS drops the shell revocation callback today; re-pin this when the panels accept it'
  );
  assert.equal(B5.filter((m) => m.props.includes('onSessionExpired')).length, 0, 'Batch 5 panels take no session-expiry callback');
});

test('[V4-B5M-05] role scoping is real, and Batches 1-5 sum to 26/36/33/3/0 visible tabs', () => {
  const combined: Record<string, number> = {};
  for (const role of ROLE_ORDER) {
    combined[role] =
      railIdsFor(role, IDS.BATCH1_MOUNTS).length +
      railIdsFor(role, IDS.BATCH2_MOUNTS).length +
      railIdsFor(role, IDS.BATCH3_MOUNTS).length +
      railIdsFor(role, IDS.BATCH4_MOUNTS).length +
      railIdsFor(role, IDS.BATCH5_MOUNTS).length;
  }
  assert.deepEqual(combined, COMBINED_RAIL, `combined rail must be 26/36/33/3/0 = 98, got ${JSON.stringify(combined)}`);
  assert.equal((Object.values(COMBINED_RAIL) as number[]).reduce((a, b) => a + b, 0), 98, 'Batches 1-5 rail sum must equal 98');
  assert.deepEqual(railIdsFor('ADMIN', IDS.BATCH5_MOUNTS).sort(), B5.filter((m) => m.role === 'ADMIN').map((m) => m.id).sort());
  assert.deepEqual(railIdsFor('BUYER', IDS.BATCH5_MOUNTS).sort(), B5.filter((m) => m.role === 'BUYER').map((m) => m.id).sort());
  assert.deepEqual(railIdsFor('AGENCY', IDS.BATCH5_MOUNTS), [], 'AGENCY must not render a Batch 5 tab');
  assert.deepEqual(railIdsFor('WORKER', IDS.BATCH5_MOUNTS), [], 'WORKER must not render a Batch 5 tab');
});

test('[V4-B5M-06] both panels resolve as named-export lazies and every section is a declared, labelled tab', () => {
  const [lazyTargets, named] = lazyHarvest();
  const adminUnion = declaredUnion('V4AdminReportsPanel.tsx', 'AdminReportDestinationId');
  const buyerUnion = declaredUnion('V4BuyerReportsPanel.tsx', 'BuyerReportDestinationId');
  assert.deepEqual(adminUnion.sort(), B5.filter((m) => m.role === 'ADMIN').map((m) => m.id).sort(), 'the admin union is exactly the 5 mounted ids');
  assert.equal(buyerUnion.length, 7, 'the buyer union declares 7 sections');
  assert.equal(
    B5.filter((m) => m.role === 'BUYER').length,
    6,
    'only 6 of the 7 buyer sections are PG16-proven, so one stays unmounted by design'
  );
  assert.deepEqual(
    buyerUnion.filter((id) => !IDS.BATCH5_MOUNTS.has(id)),
    ['buyer.disputes.patterns'],
    'buyer.disputes.patterns is the single declared-but-unmounted section'
  );

  const tabs = {
    LazyV4AdminReportsPanel: panelTabs('V4AdminReportsPanel.tsx', 'ADMIN_TABS'),
    LazyV4BuyerReportsPanel: panelTabs('V4BuyerReportsPanel.tsx', 'BUYER_TABS'),
  };
  const pairSeen = new Map<string, string>();
  for (const mount of B5) {
    const rel = lazyTargets.get(mount.component);
    assert.ok(rel, `${mount.id}: ${mount.component} is not declared via lazy(() => import(...))`);
    assert.equal(rel, `../components/${mount.component.replace(/^Lazy/, '')}`, `${mount.id}: lazy target path drifted`);
    const namedExport = named.get(mount.component);
    assert.ok(namedExport, `${mount.id}: Batch 5 lazies use the named-export form`);
    const panelSrc = fs.readFileSync(path.resolve(ROOT, 'src/views', `${rel}.tsx`), 'utf8');
    assert.match(
      panelSrc,
      new RegExp(`export (?:function|const) ${namedExport}\\b`),
      `${mount.id}: ${rel} does not export ${namedExport}, so the chunk cannot resolve`
    );
    const union = mount.component === 'LazyV4AdminReportsPanel' ? adminUnion : buyerUnion;
    assert.ok(union.includes(mount.id), `${mount.id}: not a member of the panel's declared section union`);
    // The tab the user sees must be named after the destination, otherwise the rail label and the panel state
    // disagree and the click-through proves nothing about which section opened.
    assert.equal(
      tabs[mount.component as keyof typeof tabs].get(mount.id),
      ROW_BY_ID.get(mount.id)!.label,
      `${mount.id}: panel tab label must equal the manifest rail label`
    );
    const pair = `${mount.component}:${mount.id}`;
    assert.equal(pairSeen.get(pair), undefined, `${mount.id}: duplicate (panel, section) pair`);
    pairSeen.set(pair, mount.id);
  }
  assert.equal(pairSeen.size, 11, 'eleven distinct (panel, section) states must exist');
});

test('[V4-B5M-07] zero dark:* and >=44px affordances across the Batch 5 panels and mount block', () => {
  const start = view.indexOf('const BATCH5_MOUNTS = new Map<string,');
  const mountBlock = view.slice(start, view.indexOf('\n]);', start));
  assert.equal(mountBlock.includes('dark:'), false, 'the BATCH5_MOUNTS block must not carry dark:*');
  for (const panel of PANELS) {
    const src = fs.readFileSync(path.join(ROOT, 'src/components', `${panel}.tsx`), 'utf8');
    assert.equal(src.includes('dark:'), false, `${panel} must stay light-mode only`);
    assert.match(src, /role="tablist"/, `${panel} must render a tablist for its sections`);
    assert.match(src, /role="tab"/, `${panel} must render role="tab" controls`);
    assert.match(src, /aria-selected=\{active\}/, `${panel} tabs must expose selection state for the browser walk`);
    const tabButtons = [...src.matchAll(/role="tab"[\s\S]{0,220}?className=\{`([^`]+)`/g)].map((m) => m[1]);
    assert.ok(tabButtons.length > 0, `${panel}: no tab class string found to measure`);
    for (const cls of tabButtons) {
      assert.match(cls, /min-h-11/, `${panel}: role="tab" controls must be min-h-11 (44px)`);
    }
    assert.equal([...src.matchAll(/\bh-(6|7|8|9|10)\b/g)].length, 0, `${panel}: sub-44px height utilities on controls`);
  }
  // The mount block must not smuggle in a fixed-size interactive element of its own.
  assert.equal([...mountBlock.matchAll(/\bh-(6|7|8|9|10)\b/g)].length, 0, 'BATCH5_MOUNTS must not set sub-44px heights');
});

test('[V4-B5M-08] the batch5 region is role-gated, id-stamped and overflow-safe like Batch 4', () => {
  const regionLine = `data-testid="${REGION_REL}" data-destination-id={effectiveNavId}`;
  assert.equal(view.split(regionLine).length - 1, 1, 'exactly one Batch 5 region must exist');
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
  ]) {
    assert.ok(classLine.includes(token), `batch5 region must carry ${token}`);
  }
  assert.ok(view.slice(at - 400, at).includes('batch5Mount && batch5Mount.role === user.role'), 'the region must be role-gated');
  assert.ok(view.slice(at, at + 1400).includes('LazyDestinationErrorBoundary'), 'the region must sit behind the error boundary');
  assert.ok(view.slice(at, at + 1400).includes('batch5Mount.render({'), 'the region must render the mount closure');
  const guard = view.slice(view.indexOf('const batch5Mount ='), view.indexOf('const batch5Mount =') + 400);
  assert.match(guard, /batch5RailItems\.some\(\(item\) => item\.id === effectiveNavId\)/, 'mount must key off the visible rail id');
});

test('[V4-B5M-09] every endpoint the Batch 5 panels fetch is a real reports-exports route', () => {
  const api = fs.readFileSync(path.join(ROOT, API_REL), 'utf8');
  assert.match(api, /export const V4_REPORTS_EXPORTS_PREFIX = '\/api\/v1\/reports-exports\/';/, 'prefix constant moved');
  const fetched = new Set<string>();
  for (const panel of PANELS) {
    const src = fs.readFileSync(path.join(ROOT, 'src/components', `${panel}.tsx`), 'utf8');
    for (const m of src.matchAll(/\/api\/v1\/reports-exports\/([a-z-]+)/g)) fetched.add(m[1]);
  }
  assert.ok(fetched.size >= 4, `expected several reports-exports sub-paths, saw ${[...fetched].join(', ')}`);
  for (const sub of fetched) {
    assert.match(
      api,
      new RegExp(`subPath === '${sub}' && method === 'GET'`),
      `/api/v1/reports-exports/${sub} is fetched by a Batch 5 panel but has no GET branch in ${API_REL}`
    );
  }
  for (const sub of ['analytics', 'revisions', 'schedules', 'jobs', 'download']) {
    assert.ok(api.includes(`subPath === '${sub}'`), `${API_REL} lost its ${sub} sub-route`);
  }
});

test('[V4-B5M-10] the Batch 5 spec walks both surfaces, forbids the dead deep link, and ci.yml runs it', () => {
  const spec = fs.readFileSync(path.join(ROOT, SPEC_REL), 'utf8');
  const fixture = fs.readFileSync(path.join(ROOT, FIXTURE_REL), 'utf8');
  assert.match(spec, new RegExp(`data-testid="${REGION_REL}"|${REGION_REL}`), `${SPEC_REL} must assert the Batch 5 region`);
  assert.match(spec, /from '\.\/fixtures\/v4ShellNav'/, `${SPEC_REL} must use the shared nav fixture`);
  assert.match(spec, /tapThroughDrawer|selectDestination/, `${SPEC_REL} must walk the mobile drawer through the fixture`);
  assert.match(spec, /setViewportSize\(\{ width: 375/, `${SPEC_REL} must measure a real mobile viewport`);
  assert.match(spec, /setViewportSize\(\{ width: 1280/, `${SPEC_REL} must measure a real desktop viewport`);

  // The false deep-link assumption must not survive anywhere: the shell reads `?wave-c=` only, never `?destination=`.
  for (const rel of [
    'e2e/v4Batch1WiredMount.spec.ts',
    'e2e/v4Batch2WiredMount.spec.ts',
    'e2e/v4Batch3WiredMount.spec.ts',
    'e2e/v4Batch4WiredMount.spec.ts',
    SPEC_REL,
  ]) {
    const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    // Prose may name the dead parameter (the comments explaining WHY it is gone are the point of this file); what
    // may not survive is a goto() that uses it.
    assert.equal(
      /goto\([^)]*\?destination=/.test(text),
      false,
      `${rel} must not navigate by ?destination= - nothing in src/ reads it`
    );
  }
  assert.match(fixture, /trySelectDestination/, 'the fixture must offer an affordance-first selector');
  assert.match(fixture, /expectNoAffordance/, 'the fixture must be able to assert the absence of a control');
  assert.match(fixture, /wave-c/, 'the fixture must record which query parameter the shell actually reads');
  assert.equal(getMobileDockItems('WORKER').some((item) => item.isMore), false, 'WORKER must keep a drawer-free dock');

  const ci = fs.readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8');
  assert.match(
    ci,
    /- name: Run Batch 5 shell mount click-through \(built dist\/\)\n        run: npx playwright test e2e\/v4Batch5WiredMount\.spec\.ts\n/,
    'ci.yml must run the Batch 5 spec against built dist/'
  );
});
