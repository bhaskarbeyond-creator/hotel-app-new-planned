/**
 * [V4-B2M] Batch 2 shell-mount contract — the 14 destinations promoted by `ad555d3`.
 *
 * Batch 2 added `BATCH2_MOUNTS` to `src/views/ProductShellView.tsx` and flipped 14 more manifest rows
 * (Batch 3's `BATCH3_MOUNTS` added 35 more on the same signature, so the population this file partitions
 * against is 81, not 46; Batch 2's own 14 are unchanged)
 * `planned -> wired` (WIRED 104 -> 118 of 288, INTEGRATION_PENDING 35 -> 32, NOT_AVAILABLE 123 -> 112,
 * VERIFIED still 0). It reuses Batch 1's mount machinery, which means it inherits Batch 1's failure modes and
 * adds one of its own: two maps that both key off `legacyTabId === dest.id`. If a destination ever appears in
 * both, `railItems = [...legacy, ...batch1RailItems, ...batch2RailItems]` renders one tab whose mount is decided
 * by whichever `effectiveNavId` lookup wins, and the promoted-row population silently stops partitioning.
 *
 * So this file pins Batch 2's own 14 AND the 32/14/46 partition, and it is the executable half;
 * `e2e/v4Batch2WiredMount.spec.ts` is the rendered half. `src/views/` and `src/navigation/manifest.ts` are
 * read-only for this workstream — nothing here edits them, and where a rule is behavioural the real
 * `getVisibleRailModules()` is executed instead of reimplemented.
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
const SPEC_REL = 'e2e/v4Batch2WiredMount.spec.ts';
const ROLE_ORDER: readonly AppSurface[] = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER', 'PUBLIC'];
/** Batch 2 promoted no WORKER destination; the count is asserted, not assumed. */
const EXPECTED_BY_ROLE: Record<string, number> = { ADMIN: 4, BUYER: 6, AGENCY: 4, WORKER: 0 };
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

const B2 = parseMounts('BATCH2_MOUNTS');
const B1 = parseMounts('BATCH1_MOUNTS');
const B3 = parseMounts('BATCH3_MOUNTS');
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
/** A shared panel's allowedTabs must expose only PROVEN destinations, which in general spans all batches. */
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
 * The shell's own predicate, applied to both maps, because the rail is the concatenation of both lists:
 * a Batch 2 id is visible only when the mount map agrees on the role AND the row is live in that surface.
 */
function railIdsFor(role: AppSurface, ids: Set<string>): string[] {
  const out: string[] = [];
  for (const mod of getVisibleRailModules(role)) {
    for (const dest of mod.destinations as unknown as Row[]) {
      const id = dest.id;
      if (!ids.has(id)) continue;
      const mount = (B2_IDS.has(id) ? B2 : B1).find((m) => m.id === id);
      if (dest.legacyTabId === id && mount?.role === role) out.push(id);
    }
  }
  return out;
}

test('[V4-B2M-01] BATCH2_MOUNTS holds exactly 14 unique destinations, disjoint from Batch 1', () => {
  assert.equal(B2.length, BATCH2_TOTAL, `expected ${BATCH2_TOTAL} Batch 2 mounts, found ${B2.length}`);
  assert.equal(B2_IDS.size, BATCH2_TOTAL, 'Batch 2 ids must be unique');
  assert.deepEqual(
    B2.map((m) => m.id).filter((id) => B1_IDS.has(id) || B3_IDS.has(id)),
    [],
    'a destination may not be mounted by two batches: the rail would render one tab for two mount maps',
  );
  assert.equal(B1.length, BATCH1_TOTAL, 'Batch 1 must still declare its own 32 mounts');
  assert.equal(B3.length, BATCH3_TOTAL, 'Batch 3 must still declare its own 35 mounts');
});

test('[V4-B2M-02] the maps partition the 128 promoted rows exactly, with no orphan in either direction', () => {
  assert.equal(PROMOTED.length, PROMOTED_TOTAL, `promoted rows (legacyTabId === id) must total ${PROMOTED_TOTAL}`);
  assert.equal(MOUNTED_IDS.size, PROMOTED_TOTAL, 'BATCH1..11_MOUNTS must cover 132 distinct ids');
  assert.deepEqual(
    PROMOTED.map((r) => r.id).sort(),
    [...MOUNTED_IDS].sort(),
    'every promoted row needs a mount and every mount needs a promoted row (a row with no mount is a dead button, ' +
      'a mount with no row is unreachable)',
  );
  assert.deepEqual(
    B2.map((m) => m.id).sort(),
    PROMOTED.filter((r) => !B1_IDS.has(r.id) && !B3_IDS.has(r.id) && !B4_IDS.has(r.id) && !B5_IDS.has(r.id) && !B6_IDS.has(r.id) && !B7_IDS.has(r.id) && !B8_IDS.has(r.id) && !B9_IDS.has(r.id) && !B10_IDS.has(r.id) && !B11_IDS.has(r.id) && !B12_IDS.has(r.id) && !B13_IDS.has(r.id) && !B14_IDS.has(r.id)).map((r) => r.id).sort(),
    'Batch 2 must be exactly the promoted rows neither Batch 1, 3 nor 4 owns',
  );
});

test('[V4-B2M-03] every Batch 2 row is WIRED + API_READY + UNVERIFIED', () => {
  for (const mount of B2) {
    const row = ROW_BY_ID.get(mount.id);
    assert.ok(row, `manifest row for '${mount.id}' must exist`);
    assert.equal(row!.deliveryStatus, 'WIRED', `${mount.id} must be WIRED`);
    assert.equal(row!.capabilityStatus, 'API_READY', `${mount.id} is WIRED but invisible: ${row!.capabilityStatus}`);
    assert.equal(row!.legacyTabId, mount.id, `${mount.id} legacyTabId must equal its destination id`);
    assert.equal(row!.verificationStatus, 'UNVERIFIED', `${mount.id} must stay UNVERIFIED`);
  }
  assert.equal(ROWS.filter((r) => r.verificationStatus === 'VERIFIED').length, 0, 'VERIFIED must remain 0');
  const census = new Map<string, number>();
  for (const r of ROWS) census.set(r.deliveryStatus, (census.get(r.deliveryStatus) ?? 0) + 1);
  assert.equal(ROWS.length, 288);
  assert.equal(census.get('WIRED'), 204, 'Batches 1-12 put WIRED at 200/288');
  assert.equal(census.get('NOT_AVAILABLE'), 43, 'NOT_AVAILABLE must fall to 43 after Batch 10');
  assert.equal(census.get('INTEGRATION_PENDING'), 8, 'INTEGRATION_PENDING must fall to 19');
});

test('[V4-B2M-04] Batch 2 role scoping is ADMIN 4 / BUYER 6 / AGENCY 4 / WORKER 0, and the mount role is the surface', () => {
  const byRole = new Map<string, string[]>();
  for (const m of B2) {
    if (!byRole.has(m.role)) byRole.set(m.role, []);
    byRole.get(m.role)!.push(m.id);
  }
  const counts: Record<string, number> = {};
  for (const role of Object.keys(EXPECTED_BY_ROLE)) counts[role] = (byRole.get(role) ?? []).length;
  assert.deepEqual(counts, EXPECTED_BY_ROLE, 'Batch 2 distribution must be 4/6/4/0');
  for (const m of B2) {
    assert.equal(m.role, ROW_BY_ID.get(m.id)!.surface, `${m.id}: mount role ${m.role} != manifest surface ${ROW_BY_ID.get(m.id)!.surface}`);
  }
});

test('[V4-B2M-05] a wrong role never renders a Batch 2 tab, and the two batches sum to 46 visible tabs', () => {
  const b2PerRole = new Map<AppSurface, string[]>();
  const b1PerRole = new Map<AppSurface, string[]>();
  for (const role of ROLE_ORDER) {
    b2PerRole.set(role, railIdsFor(role, B2_IDS));
    b1PerRole.set(role, railIdsFor(role, B1_IDS));
  }
  for (const m of B2) {
    const owners = ROLE_ORDER.filter((role) => b2PerRole.get(role)!.includes(m.id));
    assert.deepEqual(owners, [m.role as AppSurface], `${m.id} must be rail-visible for exactly one role`);
  }
  assert.deepEqual(b2PerRole.get('PUBLIC'), [], 'PUBLIC must see no Batch 2 tab');
  assert.deepEqual(
    {
      ADMIN: b1PerRole.get('ADMIN')!.length + b2PerRole.get('ADMIN')!.length,
      BUYER: b1PerRole.get('BUYER')!.length + b2PerRole.get('BUYER')!.length,
      AGENCY: b1PerRole.get('AGENCY')!.length + b2PerRole.get('AGENCY')!.length,
      WORKER: b1PerRole.get('WORKER')!.length + b2PerRole.get('WORKER')!.length,
    },
    { ADMIN: 11, BUYER: 18, AGENCY: 14, WORKER: 3 },
    'the combined Batch 1 + Batch 2 rail must be 11/18/14/3 = 46 tabs',
  );
  assert.equal(
    ROLE_ORDER.reduce((sum, role) => sum + b2PerRole.get(role)!.length, 0),
    BATCH2_TOTAL,
    'exactly 14 of the 70 Batch 2 role x destination combinations may render',
  );
});

test('[V4-B2M-06] every Batch 2 mount resolves to a real lazy panel, never a fallback or a GM25 compat route', () => {
  const lazyRe = /const (Lazy[A-Za-z0-9]+) = lazy\(\(\) => import\('([^']+)'\)\)/g;
  const lazyTargets = new Map<string, string>();
  for (const m of view.matchAll(lazyRe)) lazyTargets.set(m[1], m[2]);
  const GENERIC = /Fallback|Pending|Unified|Placeholder|Generic|Stub|Deferred|Legacy/i;

  const components = new Set<string>();
  for (const mount of B2) {
    const rel = lazyTargets.get(mount.component);
    assert.ok(rel, `${mount.id}: ${mount.component} is not declared via lazy(() => import(...))`);
    assert.equal(GENERIC.test(mount.component), false, `${mount.id}: ${mount.component} is a generic/legacy panel`);
    assert.ok(
      mount.props.includes('user') || mount.props.includes('authUser'),
      `${mount.id}: mount must receive the session`,
    );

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

    // The two Buyer panels take an explicit allowlist; it must gate exactly the promoted tabs, otherwise the
    // panel would expose tabs that were never proven (the batch spec calls this out as a hard constraint).
    const allowed = /allowedTabs=\{([A-Z0-9_]+)\}/.exec(mount.props);
    if (allowed) {
      const constRe = new RegExp(`const ${allowed[1]} = \\[([^\\]]*)\\]`, 's');
      const decl = constRe.exec(view);
      assert.ok(decl, `${mount.id}: allowedTabs references ${allowed[1]}, which is not declared`);
      const values = [...decl[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
      assert.ok(values.length > 0, `${allowed[1]} must be a non-empty allowlist`);
      const covers = values.some((v) => v === mount.id || v === lastSegment || v.endsWith(`.${lastSegment}`));
      assert.ok(covers, `${mount.id}: not in ${allowed[1]} = [${values.join(', ')}]`);
      for (const other of B2.filter((m) => m.component === mount.component)) {
        const otherSeg = other.id.split('.').pop()!;
        assert.ok(
          values.some((v) => v === other.id || v === otherSeg || v.endsWith(`.${otherSeg}`)),
          `${other.id} shares ${mount.component} but is missing from ${allowed[1]}`,
        );
      }
      // A panel can legitimately serve several batches (Batch 3 reuses LazyV4ExtBuyerApprovalsPanel and
      // widened BATCH2_BUYER_APPROVAL_TABS with its three approval tabs), so the honest invariant is that every
      // allowed tab is a PROVEN, mounted destination somewhere — never a tab that no batch ever proved.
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
  assert.equal(components.size, 4, 'Batch 2 mounts exactly 4 distinct lazy panels');
});

test('[V4-B2M-07] zero dark:* and >=44px touch targets across the Batch 2 panels and mount block', () => {
  const lazyRe = /const (Lazy[A-Za-z0-9]+) = lazy\(\(\) => import\('([^']+)'\)\)/g;
  const paths = new Map<string, string>();
  for (const m of view.matchAll(lazyRe)) paths.set(m[1], m[2]);
  const components = [...new Set(B2.map((m) => m.component))];
  for (const component of components) {
    const rel = paths.get(component)!;
    const text = fs.readFileSync(path.resolve(ROOT, 'src/views', `${rel}.tsx`), 'utf8');
    assert.equal(
      text.split('\n').filter((l) => l.includes('dark:')).length,
      0,
      `${component}: carries dark:* classes`,
    );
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
  const block = mountBlock('BATCH2_MOUNTS');
  assert.equal(block.includes('dark:'), false, 'the BATCH2_MOUNTS block must not carry dark:*');
});

test('[V4-B2M-08] the Batch 2 render wrapper is destination-scoped and keeps its own overflow/44px contract', () => {
  assert.match(
    view,
    /const batch2RailItems: AppShellRailItem\[\] = standalone && user/,
    'batch2 rail items must stay gated on standalone + an authenticated user',
  );
  assert.match(
    view,
    /batch2RailItems\.some\(\(item\) => item\.id === effectiveNavId\)[\s\S]{0,80}BATCH2_MOUNTS\.get\(effectiveNavId\)/,
    'batch2Mount must require the id to be a batch2 rail item',
  );
  assert.match(
    view,
    /\{batch2Mount && batch2Mount\.role === user\.role && \(/,
    'render must re-check the mount role against the session role',
  );
  const wrapper = /<div data-testid="batch2-live-destination" data-destination-id=\{effectiveNavId\}([^>]*)>/.exec(view);
  assert.ok(wrapper, 'the Batch 2 wrapper must publish batch2-live-destination + data-destination-id');
  const className = wrapper[1];
  for (const token of ['[&_button]:min-h-11', '[&_button]:min-w-11', '[&_input]:min-h-11', '[&_select]:min-h-11', '[&_textarea]:min-h-11', '[&_summary]:min-h-11', 'overflow-x-auto', 'min-w-0', 'max-w-full']) {
    assert.ok(className.includes(token), `Batch 2 wrapper className must include ${token}`);
  }
});

test('[V4-B2M-09] rail labels stay pairwise unique across all 128 promoted destinations', () => {
  // e2e/v4Batch2WiredMount.spec.ts and e2e/v4Batch1WiredMount.spec.ts both prove scoping by asserting a
  // foreign label is ABSENT, matching by accessible name. A label shared between batches would make that read
  // as a scoping failure when it is a naming collision, so uniqueness is asserted across the whole 46.
  const labels = PROMOTED.map((r) => r.label);
  assert.equal(labels.length, PROMOTED_TOTAL);
  const dupes = labels.filter((l, i) => labels.indexOf(l) !== i);
  assert.deepEqual([...new Set(dupes)], [], `promoted rail labels must be unique, duplicated: ${dupes.join(', ')}`);
});

test('[V4-B2M-10] the Batch 2 browser spec enumerates all 14 ids and is invoked by a ci.yml RUN step', () => {
  const specAbs = path.join(ROOT, SPEC_REL);
  assert.ok(fs.existsSync(specAbs), `${SPEC_REL} must exist (browser half of the contract)`);
  const spec = fs.readFileSync(specAbs, 'utf8');
  const declared = [...spec.matchAll(/^\s*'([a-z0-9][a-z0-9._-]*\.[a-z0-9._-]+)',$/gm)].map((m) => m[1]);
  const known = new Set(declared.filter((id) => B2_IDS.has(id)));
  assert.equal(known.size, BATCH2_TOTAL, `${SPEC_REL} must enumerate all ${BATCH2_TOTAL} Batch 2 destinations, found ${known.size}`);
  assert.equal(
    declared.some((id) => B1_IDS.has(id)),
    false,
    `${SPEC_REL} must not re-enumerate Batch 1 destinations (they have their own spec)`,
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
  // Read whole steps: a folded `run: >-` scalar lists one spec per line, so a single-line regex would miss a
  // spec that had been moved into /dev.
  const devSteps = ciExecutable
    .split(/\n(?=\s{6}- name: )/)
    .filter((block) => /PW_SERVER_MODE:\s*dev/.test(block));
  assert.ok(devSteps.length > 0, 'ci.yml must still hold its /dev workbench steps');
  for (const block of devSteps) {
    assert.equal(
      block.includes('v4Batch2WiredMount.spec.ts'),
      false,
      'the Batch 2 mount spec must not run against the /dev workbench (no code-splitting there)',
    );
  }
});
