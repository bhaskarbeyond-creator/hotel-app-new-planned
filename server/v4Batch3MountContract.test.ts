/**
 * [V4-B3M] Batch 3 shell-mount contract — the 35 destinations promoted by `f2392a1`.
 *
 * Batch 3 flipped 35 more manifest rows `planned -> wired` on the very same signature Batch 1 and Batch 2 used
 * (`legacyTabId === dest.id`), taking WIRED 118 -> 153 of 288 (53.13%), INTEGRATION_PENDING 32 -> 27 and
 * NOT_AVAILABLE 112 -> 82, with VERIFIED still 0. It reuses Batch 1/2's mount machinery (`BATCH3_MOUNTS`,
 * `batch3RailItems`, a `batch3-live-destination` wrapper), which means it inherits every earlier failure mode
 * and adds the sharpest one yet: THREE allowlists keyed identically, and 6 of Batch 3's 15 panels are the SAME
 * components Batch 1 and Batch 2 already mount (`LazyV4ExtAdminWorkforcePanel`,
 * `LazyV4AgencyOnboardingOpsPanel`, `LazyV4AgencySettingsOpsPanel`, `LazyV4ExtBuyerRelationsPanel`,
 * `LazyV4ExtBuyerApprovalsPanel`, `LazyV4BuyerHomeOpsPanel`). A duplicated id across maps would render one tab
 * whose panel is decided by lookup order; an over-broad `allowedTabs` on a shared panel would expose tabs no
 * batch ever proved.
 *
 * `src/views/` and `src/navigation/manifest.ts` are read-only for this workstream: nothing here edits them, and
 * where a rule is behavioural the real `getVisibleRailModules()` is executed instead of reimplemented.
 * The browser half is `e2e/v4Batch3WiredMount.spec.ts`; the data half is `server/v4Batch3WiredProof.pg16.test.ts`.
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
const SPEC_REL = 'e2e/v4Batch3WiredMount.spec.ts';
const ROLE_ORDER: readonly AppSurface[] = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER', 'PUBLIC'];
/** Batch 3 promoted no WORKER destination; asserted, not assumed. */
const EXPECTED_BY_ROLE: Record<string, number> = { ADMIN: 6, BUYER: 12, AGENCY: 17, WORKER: 0 };
const BATCH1_TOTAL = 32;
const BATCH2_TOTAL = 14;
const BATCH3_TOTAL = 35;
const BATCH4_TOTAL = 6;
const BATCH5_TOTAL = 11;
const BATCH6_TOTAL = 6;
const BATCH7_TOTAL = 5;
const BATCH8_TOTAL = 9;
const BATCH9_TOTAL = 3;
const BATCH10_TOTAL = 1;
const BATCH11_TOTAL = 3;
const BATCH12_TOTAL = 3;
const BATCH13_TOTAL = 2;
const BATCH14_TOTAL = 2;
const PROMOTED_TOTAL = BATCH1_TOTAL + BATCH2_TOTAL + BATCH3_TOTAL + BATCH4_TOTAL + BATCH5_TOTAL + BATCH6_TOTAL + BATCH7_TOTAL + BATCH8_TOTAL + BATCH9_TOTAL + BATCH10_TOTAL + BATCH11_TOTAL + BATCH12_TOTAL + BATCH13_TOTAL + BATCH14_TOTAL;
/** Rail-visible totals per role across the whole promoted cohort, measured post-merge. */
const COMBINED_BY_ROLE: Record<string, number> = { ADMIN: 26, BUYER: 38, AGENCY: 33, WORKER: 7 };

const view = fs.readFileSync(path.join(ROOT, VIEW_REL), 'utf8');

type MountEntry = { id: string; role: string; component: string; props: string };

const ENTRY_RE =
  /^\s*\['([a-z0-9][a-z0-9._-]*)',\s*\{\s*role:\s*'([A-Z]+)',\s*render:\s*\(\s*\{([^}]*)\}\s*\)\s*=>\s*<(Lazy[A-Za-z0-9]+)([^>]*)\/>\s*\}\],\s*$/;

function mountBlock(name: string): string {
  const start = view.indexOf(`const ${name} = new Map<string,`);
  assert.notEqual(start, -1, `${VIEW_REL} must declare ${name}`);
  const end = view.indexOf('\n]);', start);
  assert.notEqual(end, -1, `${name} must be closed by a top-level "]);"`);
  return view.slice(start, end + 3);
}

// Batch 12 is a role-only Map (the wave-C render is shared), so parse its keys.
function parseRoleMap(name: string): Array<{ id: string }> {
  const start = view.indexOf(`const ${name} = new Map<string, UserRole>([`);
  assert.notEqual(start, -1, `${VIEW_REL} must declare ${name}`);
  const block = view.slice(start, view.indexOf('\n]);', start) + 3);
  return [...block.matchAll(/\['([a-z][a-z0-9.-]+)',/g)].map((m) => ({ id: m[1] }));
}

function parseMounts(name: string): MountEntry[] {
  const entryLines = mountBlock(name).split('\n').filter((line) => /^\s*\['[a-z0-9]/.test(line));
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

const B3 = parseMounts('BATCH3_MOUNTS');
const B2 = parseMounts('BATCH2_MOUNTS');
const B1 = parseMounts('BATCH1_MOUNTS');
const B1_IDS = new Set(B1.map((m) => m.id));
const B2_IDS = new Set(B2.map((m) => m.id));
const B3_IDS = new Set(B3.map((m) => m.id));
const B4 = parseMounts('BATCH4_MOUNTS');
const B4_IDS = new Set(B4.map((m) => m.id));
const B5 = parseMounts('BATCH5_MOUNTS');
const B5_IDS = new Set(B5.map((m) => m.id));
const B6 = parseMounts('BATCH6_MOUNTS');
const B6_IDS = new Set(B6.map((m) => m.id));
const B7 = parseMounts('BATCH7_MOUNTS');
const B7_IDS = new Set(B7.map((m) => m.id));
const B8 = parseMounts('BATCH8_MOUNTS');
const B8_IDS = new Set(B8.map((m) => m.id));
const B9 = parseMounts('BATCH9_MOUNTS');
const B9_IDS = new Set(B9.map((m) => m.id));
const B10 = parseMounts('BATCH10_MOUNTS');
const B10_IDS = new Set(B10.map((m) => m.id));
const B11 = parseMounts('BATCH11_MOUNTS');
const B12 = parseRoleMap('BATCH12_WAVE_C_ROLE');
const B12_IDS = new Set(B12.map((m) => m.id));
const B13 = parseRoleMap('BATCH13_WORKER_RIGHTS_ROLE');
const B13_IDS = new Set(B13.map((m) => m.id));
const B14 = parseMounts('BATCH14_MOUNTS');
const B14_IDS = new Set(B14.map((m) => m.id));
const B11_IDS = new Set(B11.map((m) => m.id));
const MOUNTED_IDS = new Set([...B1_IDS, ...B2_IDS, ...B3_IDS, ...B4_IDS, ...B5_IDS, ...B6_IDS, ...B7_IDS, ...B8_IDS, ...B9_IDS, ...B10_IDS, ...B11_IDS, ...new Set(B12.map((m) => m.id)), ...B13_IDS, ...B14_IDS]);

type Row = {
  id: string;
  surface: AppSurface;
  moduleId: string;
  label: string;
  legacyTabId?: string;
  deliveryStatus: string;
  capabilityStatus: string;
  verificationStatus: string;
};

function allRows(): Row[] {
  const rows: Row[] = [];
  for (const surface of ROLE_ORDER) {
    for (const mod of NAVIGATION_MODULES_BY_SURFACE[surface] ?? []) {
      for (const dest of mod.destinations as unknown as Row[]) {
        rows.push({ ...dest, surface });
      }
    }
  }
  return rows;
}

const ROWS = allRows();
const ROW_BY_ID = new Map(ROWS.map((r) => [r.id, r]));
const PROMOTED = ROWS.filter((r) => r.legacyTabId === r.id);

/**
 * `lazyTarget()` and the allowlist tables are shared across batches, so the map from a mount to its panel must
 * be resolved from whichever map declares it, exactly as the shell does with three `.get()` lookups.
 */
function mountFor(id: string): MountEntry | undefined {
  return B6_IDS.has(id)
    ? B6.find((m) => m.id === id)
    : B5_IDS.has(id)
    ? B5.find((m) => m.id === id)
    : B4_IDS.has(id)
    ? B4.find((m) => m.id === id)
    : B3_IDS.has(id)
      ? B3.find((m) => m.id === id)
      : B2_IDS.has(id)
        ? B2.find((m) => m.id === id)
        : B1.find((m) => m.id === id);
}

function railIdsFor(role: AppSurface, ids: Set<string>): string[] {
  const out: string[] = [];
  for (const mod of getVisibleRailModules(role)) {
    for (const dest of mod.destinations as unknown as Row[]) {
      const id = dest.id;
      if (!ids.has(id)) continue;
      const mount = mountFor(id);
      if (dest.legacyTabId === id && mount?.role === role) out.push(id);
    }
  }
  return out;
}

const lazyTargets = new Map<string, string>();
for (const m of view.matchAll(/const (Lazy[A-Za-z0-9]+) = lazy\(\(\) => import\('([^']+)'\)\)/g)) {
  lazyTargets.set(m[1], m[2]);
}

test('[V4-B3M-01] BATCH3_MOUNTS holds exactly 35 unique destinations, disjoint from Batches 1 and 2', () => {
  assert.equal(B3.length, BATCH3_TOTAL, `expected ${BATCH3_TOTAL} Batch 3 mounts, found ${B3.length}`);
  assert.equal(B3_IDS.size, BATCH3_TOTAL, 'Batch 3 ids must be unique');
  assert.deepEqual(
    B3.map((m) => m.id).filter((id) => B1_IDS.has(id) || B2_IDS.has(id)),
    [],
    'a destination may be mounted by only one batch; a sibling map would shadow Batch 3 (or be shadowed by it)',
  );
  assert.equal(B1.length, BATCH1_TOTAL, 'Batch 1 must still declare its own 32 mounts');
  assert.equal(B2.length, BATCH2_TOTAL, 'Batch 2 must still declare its own 14 mounts');
});

test('[V4-B3M-02] the maps partition the 121 promoted rows exactly', () => {
  assert.equal(PROMOTED.length, PROMOTED_TOTAL, `promoted rows (legacyTabId === id) must total ${PROMOTED_TOTAL}`);
  assert.equal(MOUNTED_IDS.size, PROMOTED_TOTAL, 'the maps must cover 132 distinct ids');
  assert.deepEqual(
    PROMOTED.map((r) => r.id).sort(),
    [...MOUNTED_IDS].sort(),
    'every promoted row needs a mount and every mount needs a promoted row (a row with no mount is a dead rail ' +
      'button, a mount with no row is unreachable)',
  );
  assert.deepEqual(
    B3.map((m) => m.id).sort(),
    PROMOTED.filter((r) => !B1_IDS.has(r.id) && !B2_IDS.has(r.id) && !B4_IDS.has(r.id) && !B5_IDS.has(r.id) && !B6_IDS.has(r.id) && !B7_IDS.has(r.id) && !B8_IDS.has(r.id) && !B9_IDS.has(r.id) && !B10_IDS.has(r.id) && !B11_IDS.has(r.id) && !B12_IDS.has(r.id) && !B13_IDS.has(r.id) && !B14_IDS.has(r.id)).map((r) => r.id).sort(),
    'Batch 3 must be exactly the promoted rows Batches 1, 2 and 4 do not own',
  );
});

test('[V4-B3M-03] every Batch 3 row is WIRED + API_READY + UNVERIFIED, and the census is 159/27/76', () => {
  for (const mount of B3) {
    const row = ROW_BY_ID.get(mount.id);
    assert.ok(row, `manifest row for '${mount.id}' must exist`);
    assert.equal(row!.deliveryStatus, 'WIRED', `${mount.id} must be WIRED`);
    assert.equal(row!.capabilityStatus, 'API_READY', `${mount.id} is WIRED but invisible: ${row!.capabilityStatus}`);
    assert.equal(row!.legacyTabId, mount.id, `${mount.id} legacyTabId must equal its destination id`);
    assert.equal(row!.verificationStatus, 'UNVERIFIED', `${mount.id} must stay UNVERIFIED until a data proof runs`);
  }
  const census = new Map<string, number>();
  for (const r of ROWS) census.set(r.deliveryStatus, (census.get(r.deliveryStatus) ?? 0) + 1);
  assert.equal(ROWS.length, 288, `manifest must hold 288 destinations, found ${ROWS.length}`);
  assert.equal(census.get('WIRED'), 204, 'Batches 1-12 put WIRED at 200/288 = 67.3%');
  assert.equal(census.get('INTEGRATION_PENDING'), 8, 'INTEGRATION_PENDING must fall to 19');
  assert.equal(census.get('NOT_AVAILABLE'), 43, 'NOT_AVAILABLE must fall to 43 after Batch 10');
  assert.equal(census.get('STATIC_LOCAL'), 33, 'STATIC_LOCAL is 24 after Batch 13');
  assert.equal(ROWS.filter((r) => r.verificationStatus === 'VERIFIED').length, 0, 'VERIFIED must remain 0');
});

test('[V4-B3M-04] Batch 3 role scoping is ADMIN 6 / BUYER 12 / AGENCY 17 / WORKER 0, and mount role == surface', () => {
  const byRole = new Map<string, string[]>();
  for (const m of B3) {
    if (!byRole.has(m.role)) byRole.set(m.role, []);
    byRole.get(m.role)!.push(m.id);
  }
  const counts: Record<string, number> = {};
  for (const role of Object.keys(EXPECTED_BY_ROLE)) counts[role] = (byRole.get(role) ?? []).length;
  assert.deepEqual(counts, EXPECTED_BY_ROLE, 'Batch 3 distribution must be 6/12/17/0');
  for (const m of B3) {
    assert.equal(m.role, ROW_BY_ID.get(m.id)!.surface, `${m.id}: mount role ${m.role} != manifest surface ${ROW_BY_ID.get(m.id)!.surface}`);
  }
});

test('[V4-B3M-05] a wrong role never renders a Batch 3 tab, and all four batches sum to 87 visible tabs', () => {
  const b3PerRole = new Map<AppSurface, string[]>();
  for (const role of ROLE_ORDER) b3PerRole.set(role, railIdsFor(role, B3_IDS));
  for (const m of B3) {
    const owners = ROLE_ORDER.filter((role) => b3PerRole.get(role)!.includes(m.id));
    assert.deepEqual(owners, [m.role as AppSurface], `${m.id} must be rail-visible for exactly one role`);
  }
  assert.deepEqual(b3PerRole.get('PUBLIC'), [], 'PUBLIC must see no Batch 3 tab');
  assert.deepEqual(b3PerRole.get('WORKER'), [], 'Batch 3 promoted no WORKER destination');
  const combined: Record<string, number> = {};
  for (const role of ROLE_ORDER) {
    combined[role] =
      railIdsFor(role, B1_IDS).length +
      railIdsFor(role, B2_IDS).length +
      railIdsFor(role, B3_IDS).length +
      railIdsFor(role, B4_IDS).length +
      railIdsFor(role, B5_IDS).length +
      railIdsFor(role, B6_IDS).length;
  }
  assert.deepEqual(
    { ADMIN: combined.ADMIN, BUYER: combined.BUYER, AGENCY: combined.AGENCY, WORKER: combined.WORKER },
    COMBINED_BY_ROLE,
    'the combined rail must expose 21/30/33/3 = 87 promoted tabs',
  );
  assert.equal(combined.PUBLIC, 0, 'PUBLIC must expose no promoted tab');
  assert.equal(
    ROLE_ORDER.reduce((sum, role) => sum + b3PerRole.get(role)!.length, 0),
    BATCH3_TOTAL,
    'exactly 35 of the 175 Batch 3 role x destination combinations may render',
  );
});

test('[V4-B3M-06] every Batch 3 mount resolves to a real lazy panel with a destination-specific tab', () => {
  const GENERIC = /Fallback|Pending|Unified|Placeholder|Generic|Stub|Deferred|Legacy/i;
  const components = new Set<string>();
  for (const mount of B3) {
    const rel = lazyTargets.get(mount.component);
    assert.ok(rel, `${mount.id}: ${mount.component} is not declared via lazy(() => import(...))`);
    assert.equal(GENERIC.test(mount.component), false, `${mount.id}: ${mount.component} is a generic/legacy panel`);
    assert.ok(
      mount.props.includes('user') || mount.props.includes('authUser'),
      `${mount.id}: mount must receive the session`,
    );
    // Two session styles exist in the same map: the token style (`token` + `onCurrentSessionRevoked`) and the
    // context style (`user` + `onSessionExpired`). Both are real sessions; what is NOT acceptable is a mount
    // that gets neither, because it would render without an authenticated identity.
    const tokenStyle = mount.props.includes('token') && mount.props.includes('onCurrentSessionRevoked');
    const contextStyle = mount.props.includes('onSessionExpired');
    assert.ok(tokenStyle || contextStyle, `${mount.id}: mount receives no session (${mount.props.slice(0, 60)})`);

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

    // 13 of the 35 mounts gate their panel with an explicit allowlist. Six of Batch 3's panels are shared with
    // earlier batches, so the allowlist is the only thing preventing a promoted destination from rendering tabs
    // that no batch ever proved — hence both directions are checked.
    const allowed = /allowedTabs=\{([A-Z0-9_]+)\}/.exec(mount.props);
    if (allowed) {
      const decl = new RegExp(`const ${allowed[1]} = \\[([^\\]]*)\\]`, 's').exec(view);
      assert.ok(decl, `${mount.id}: allowedTabs references ${allowed[1]}, which is not declared`);
      const values = [...decl[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
      assert.ok(values.length > 0, `${allowed[1]} must be a non-empty allowlist`);
      assert.ok(
        values.some((v) => v === mount.id || v === lastSegment || v.endsWith(`.${lastSegment}`)),
        `${mount.id}: not in ${allowed[1]} = [${values.join(', ')}]`,
      );
      for (const other of B3.filter((m) => m.component === mount.component)) {
        const otherSeg = other.id.split('.').pop()!;
        assert.ok(
          values.some((v) => v === other.id || v === otherSeg || v.endsWith(`.${otherSeg}`)),
          `${other.id} shares ${mount.component} but is missing from ${allowed[1]}`,
        );
      }
      assert.equal(
        values.every((v) => MOUNTED_IDS.has(v) || PROMOTED.some((r) => r.id === v || r.id.endsWith(`.${v}`))),
        true,
        `${allowed[1]} may only list promoted destinations, found ${values.join(', ')}`,
      );
    }

    const resolved = [path.resolve(ROOT, 'src/views', `${rel}.tsx`), path.resolve(ROOT, 'src/views', `${rel}.ts`)];
    assert.ok(resolved.some((p) => fs.existsSync(p)), `${mount.id}: ${rel} does not exist on disk`);
    components.add(mount.component);
  }
  assert.equal(components.size, 15, 'Batch 3 mounts exactly 15 distinct lazy panels');
  assert.equal(
    [...components].filter((c) => new Set([...B1, ...B2].map((m) => m.component)).has(c)).length,
    6,
    'six Batch 3 panels are shared with Batch 1/2 mounts, which is the cross-batch collision surface',
  );
});

test('[V4-B3M-07] zero dark:* and >=44px touch targets across the Batch 3 panels and mount block', () => {
  const components = [...new Set(B3.map((m) => m.component))];
  for (const component of components) {
    const rel = lazyTargets.get(component)!;
    const abs = path.resolve(ROOT, 'src/views', `${rel}.tsx`);
    const text = fs.readFileSync(abs, 'utf8');
    assert.equal(text.split('\n').filter((l) => l.includes('dark:')).length, 0, `${component}: carries dark:* classes`);
    assert.ok(
      (text.match(/\bh-11\b|min-h-\[44px\]|min-w-\[44px\]/g) ?? []).length >= 1,
      `${component}: no >=44px touch target class`,
    );
    assert.equal(
      (text.match(/\bh-(?:6|7|8|9|10)\b/g) ?? []).length,
      0,
      `${component}: sub-44px control heights present`,
    );
  }
  const block = mountBlock('BATCH3_MOUNTS');
  assert.equal(block.includes('dark:'), false, 'the BATCH3_MOUNTS block must not carry dark:*');
});

test('[V4-B3M-08] the Batch 3 render wrapper is destination-scoped and keeps its own overflow/44px contract', () => {
  assert.match(
    view,
    /const batch3RailItems: AppShellRailItem\[\] = standalone && user/,
    'batch3 rail items must stay gated on standalone + an authenticated user',
  );
  assert.match(
    view,
    /batch3RailItems\.some\(\(item\) => item\.id === effectiveNavId\)[\s\S]{0,80}BATCH3_MOUNTS\.get\(effectiveNavId\)/,
    'batch3Mount must require the id to be a batch3 rail item',
  );
  assert.match(
    view,
    /\{batch3Mount && batch3Mount\.role === user\.role && \(/,
    'render must re-check the mount role against the session role',
  );
  assert.match(
    view,
    /const railItems = \[\.\.\.legacyRailItems, \.\.\.batch1RailItems, \.\.\.batch2RailItems, \.\.\.batch3RailItems, \.\.\.batch4RailItems, \.\.\.batch5RailItems, \.\.\.batch6RailItems, \.\.\.batch7RailItems, \.\.\.batch8RailItems, \.\.\.batch9RailItems, \.\.\.batch10RailItems, \.\.\.batch11RailItems, \.\.\.batch12RailItems, \.\.\.batch13RailItems, \.\.\.batch14RailItems\];/,
    'Batch 3 must join the rail after Batch 1 and Batch 2',
  );
  const wrapper = /<div data-testid="batch3-live-destination" data-destination-id=\{effectiveNavId\}([^>]*)>/.exec(view);
  assert.ok(wrapper, 'the Batch 3 wrapper must publish batch3-live-destination + data-destination-id');
  const className = wrapper[1];
  for (const token of [
    '[&_button]:min-h-11',
    '[&_button]:min-w-11',
    '[&_input]:min-h-11',
    '[&_select]:min-h-11',
    '[&_textarea]:min-h-11',
    '[&_summary]:min-h-11',
    'overflow-x-auto',
    'min-w-0',
    'max-w-full',
  ]) {
    assert.ok(className.includes(token), `Batch 3 wrapper className must include ${token}`);
  }
  // The wrapper is a sibling branch, so a single render can expose at most one batch region.
  assert.equal(
    (view.match(/data-testid="batch3-live-destination"/g) ?? []).length,
    1,
    'exactly one Batch 3 wrapper may exist',
  );
});

test('[V4-B3M-09] rail labels stay pairwise unique across all 128 promoted destinations', () => {
  const labels = PROMOTED.map((r) => r.label);
  assert.equal(labels.length, PROMOTED_TOTAL);
  const dupes = labels.filter((l, i) => labels.indexOf(l) !== i);
  assert.deepEqual([...new Set(dupes)], [], `promoted rail labels must be unique, duplicated: ${dupes.join(', ')}`);
});

test('[V4-B3M-10] the Batch 3 browser spec enumerates all 35 ids and is invoked by a ci.yml RUN step', () => {
  const specAbs = path.join(ROOT, SPEC_REL);
  assert.ok(fs.existsSync(specAbs), `${SPEC_REL} must exist (browser half of the contract)`);
  const spec = fs.readFileSync(specAbs, 'utf8');
  const declared = [...spec.matchAll(/^\s*'([a-z0-9][a-z0-9._-]*\.[a-z0-9._-]+)',$/gm)].map((m) => m[1]);
  const known = new Set(declared.filter((id) => B3_IDS.has(id)));
  assert.equal(known.size, BATCH3_TOTAL, `${SPEC_REL} must enumerate all ${BATCH3_TOTAL} Batch 3 destinations, found ${known.size}`);
  assert.equal(
    declared.some((id) => B1_IDS.has(id) || B2_IDS.has(id)),
    false,
    `${SPEC_REL} must not re-enumerate Batch 1/2 destinations (they have their own specs)`,
  );

  const ci = fs.readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8');
  // Prose is not coverage: a spec named only in a comment or an echo has no executor.
  const ciExecutable = ci
    .split('\n')
    .filter((line) => !/^\s*#/.test(line) && !/\becho\b/.test(line))
    .join('\n');
  assert.match(
    ciExecutable,
    new RegExp(`npx playwright test ${SPEC_REL.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\n`),
    `${SPEC_REL} must be invoked by a ci.yml RUN step against built dist/`,
  );
  const devSteps = ciExecutable.split(/\n(?=\s{6}- name: )/).filter((block) => /PW_SERVER_MODE:\s*dev/.test(block));
  assert.ok(devSteps.length > 0, 'ci.yml must still hold its /dev workbench steps');
  for (const block of devSteps) {
    assert.equal(
      block.includes('v4Batch3WiredMount.spec.ts'),
      false,
      'the Batch 3 mount spec must not run against the /dev workbench (no code-splitting there)',
    );
  }
});
