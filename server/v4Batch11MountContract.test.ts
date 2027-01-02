/**
 * [V4-B11M] Batch 11 shell-mount contract — the 3 destinations promoted on top of the ten-batch programme:
 * `admin.approvals.inbox` + `admin.approvals.history` (ADMIN, the unified maker-checker queue and its ledger)
 * and `worker.schedule.offers` (WORKER, standby-callout offers over the H.2 endpoints).
 *
 * Manifest-wide census after Batches 11-13: **WIRED 202** (`INTEGRATION_PENDING 19`, `NOT_AVAILABLE 43`,
 * `STATIC_LOCAL 24`, `VERIFIED 0`), and the promoted cohort is **130** =
 * `32 + 14 + 35 + 6 + 11 + 6 + 5 + 9 + 3 + 1 + 3 + 3 + 2`. This file owns the Batch 11 slice of that arithmetic;
 * `[V4-B12M-*]`/`[V4-B13M-*]` own theirs, and every earlier `[V4-B*M-*]` contract re-pin keeps its own
 * historical subtotal while partitioning the same 130.
 *
 * Batch 11's structural facts, pinned here:
 *  1. **Three brand-new panels, one destination each.** Unlike Batches 1-10 (mostly panel reuses), each row mounts
 *     a component no other batch mounts: `V4AdminUnifiedApprovalsInboxPanel`, `V4AdminApprovalsHistoryPanel`,
 *     `V4WorkerStandbyOffersPanel`. Uniqueness is therefore `(component)` itself, not just `(panel, section)`.
 *  2. **No section vocabulary at all.** The mounts carry neither `initialSection` nor `initialTab` nor
 *     `activeDestinationId`: each panel *is* one destination. Their `*Props` declare exactly
 *     `{ authToken?, authUser? }`, and the closures destructure only `{ user, token }`, dropping both session
 *     callbacks — the same pinned limitation as Batches 5-8 (`[V4-B11M-04]`).
 *  3. **The endpoints are pre-existing slices, not new ones.** The inbox/history read and decide through
 *     `server/unifiedApprovalsApi.ts` (`GET /api/v1/approvals/queue`, `GET /api/v1/approvals/history`,
 *     `POST /api/v1/approvals/:kind/:targetId/decide`, MFA step-up via `/api/v1/auth/mfa/step-up`); offers read
 *     and respond through `server/standbyCalloutsApi.ts` (`GET /api/v1/standby-callouts/offers/mine`,
 *     `POST /api/v1/standby-callouts/offers/:id/respond`). `[V4-B11M-09]` pins that every fetched path exists.
 *
 * Proof input: `engineering/blueprints/batch11-proof.json` (schema `ATITHIOPS_V4_BATCH11_PG16_PROOF_V1`, 3 PASS).
 * Browser half: `e2e/v4Batch11WiredMount.spec.ts`. WORKER reaches `worker.schedule.offers` below 1024px through
 * the inline `WorkerMobileNavigationSheet` (its dock still has no `More` entry) — `[V4-B11M-07]`.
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
import type { AppSurface } from '../src/navigation/types.ts';

const ROOT = process.cwd();
const VIEW_REL = 'src/views/ProductShellView.tsx';
const SPEC_REL = 'e2e/v4Batch11WiredMount.spec.ts';
const FIXTURE_REL = 'e2e/fixtures/v4ShellNav.ts';
const PROOF_REL = 'engineering/blueprints/batch11-proof.json';
const APPROVALS_API_REL = 'server/unifiedApprovalsApi.ts';
const STANDBY_API_REL = 'server/standbyCalloutsApi.ts';
const INDEX_REL = 'server/index.ts';
const CI_REL = '.github/workflows/ci.yml';

const ROLE_ORDER: readonly AppSurface[] = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER', 'PUBLIC'];
const BATCH_COUNTS = {
  BATCH1_MOUNTS: 32, BATCH2_MOUNTS: 14, BATCH3_MOUNTS: 35, BATCH4_MOUNTS: 6, BATCH5_MOUNTS: 11,
  BATCH6_MOUNTS: 6, BATCH7_MOUNTS: 5, BATCH8_MOUNTS: 9, BATCH9_MOUNTS: 3, BATCH10_MOUNTS: 1,
  BATCH11_MOUNTS: 3,
} as const;
/** Batches 1-11 mount-map rows (BATCH12/BATCH13 are role maps, added synthetically below). */
const ELEVEN_MAP_TOTAL = 125;
/** Manifest-wide promoted cohort after Batch 13: 125 + 3 (B12) + 2 (B13). */
const MANIFEST_PROMOTED_TOTAL = 132;
const EXPECTED_BY_ROLE: Record<string, number> = { ADMIN: 2, BUYER: 0, AGENCY: 0, WORKER: 1 };
const REGION_REL = 'batch11-live-destination';
const BATCH11_IDS = ['admin.approvals.inbox', 'admin.approvals.history', 'worker.schedule.offers'] as const;
const PANEL_BY_ID: Record<string, string> = {
  'admin.approvals.inbox': 'V4AdminUnifiedApprovalsInboxPanel',
  'admin.approvals.history': 'V4AdminApprovalsHistoryPanel',
  'worker.schedule.offers': 'V4WorkerStandbyOffersPanel',
};
const ENDPOINT_BY_ID: Record<string, string> = {
  'admin.approvals.inbox': '/api/v1/approvals/queue',
  'admin.approvals.history': '/api/v1/approvals/history',
  'worker.schedule.offers': '/api/v1/standby-callouts/offers/mine',
};

const view = fs.readFileSync(path.join(ROOT, VIEW_REL), 'utf8');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
/** Strip comments, so a `dark:` mentioned in prose is never mistaken for a class. */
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
const B11 = MAPS.get('BATCH11_MOUNTS')!;
const B12 = parseRoleMap('BATCH12_WAVE_C_ROLE').map((x) => ({ id: x.id, role: x.role, component: 'LazyWaveCDestinationRoute', props: '' }));
const B13 = parseRoleMap('BATCH13_WORKER_RIGHTS_ROLE').map((x) => ({ id: x.id, role: x.role, component: 'LazyV4ExtWorkerRightsPanel', props: '' }));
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

function lazyHarvest(): Map<string, string> {
  const targets = new Map<string, string>();
  for (const m of view.matchAll(/const (Lazy[A-Za-z0-9]+) = lazy\(\(\) =>\s*import\('([^']+)'\)/g)) targets.set(m[1], m[2]);
  return targets;
}

const PROOF = JSON.parse(read(PROOF_REL)) as {
  schema: string;
  results: Array<{ destinationId: string; role: string; verdict: string; summary: { pass: number; fail: number }; checks: Array<{ id: string; pass: boolean | null }> }>;
};

test('[V4-B11M-01] BATCH11_MOUNTS holds exactly 3 single-line mounts, 2 ADMIN + 1 WORKER, on 3 new panels', () => {
  assert.equal(B11.length, 3, 'Batch 11 must mount 3 destinations');
  assert.deepEqual(B11.map((m) => m.id).sort(), [...BATCH11_IDS].sort());
  const counts: Record<string, number> = { ADMIN: 0, BUYER: 0, AGENCY: 0, WORKER: 0 };
  for (const m of B11) counts[m.role] = (counts[m.role] ?? 0) + 1;
  assert.deepEqual(counts, EXPECTED_BY_ROLE, 'Batch 11 distribution must be 2 ADMIN / 0 / 0 / 1 WORKER');
  for (const m of B11) {
    assert.equal(m.component, `Lazy${PANEL_BY_ID[m.id]}`, `${m.id}: mounts its own new panel`);
    assert.equal(m.role, ROW_BY_ID.get(m.id)!.surface, `${m.id}: mount role != manifest surface`);
  }
  assert.deepEqual([...new Set(B11.map((m) => m.component))].sort(), B11.map((m) => m.component).sort(), 'three destinations, three distinct components');
});

test('[V4-B11M-02] the 3 ids are exactly the PG16 PASS set, and fourteen maps partition 132 promoted rows', () => {
  assert.equal(PROOF.schema, 'ATITHIOPS_V4_BATCH11_PG16_PROOF_V1', `${PROOF_REL} schema drifted`);
  assert.equal(PROOF.results.length, 3, 'the proof must carry one row per mount');
  for (const r of PROOF.results) {
    assert.equal(r.verdict, 'PASS', `${r.destinationId}: the proof row is not PASS`);
    assert.equal(r.summary.fail, 0, `${r.destinationId}: the proof must have 0 failures`);
    assert.deepEqual(r.checks.filter((c) => c.pass === false).map((c) => c.id), [], `${r.destinationId}: a check failed`);
    assert.equal(r.role, MOUNTED_BY_ID.get(r.destinationId)?.role, `${r.destinationId}: proof role != mount role`);
  }
  assert.deepEqual(B11.map((m) => m.id).sort(), PROOF.results.map((r) => r.destinationId).sort(), 'Batch 11 may mount only what PG16 proved');
  assert.equal(PROMOTED.length, MANIFEST_PROMOTED_TOTAL, `promoted rows must total ${MANIFEST_PROMOTED_TOTAL}, found ${PROMOTED.length}`);
  assert.equal(ALL_IDS.size, MANIFEST_PROMOTED_TOTAL, 'fourteen maps must cover 132 distinct ids');
  assert.deepEqual(PROMOTED.map((r) => r.id).sort(), [...ALL_IDS].sort(), 'no dead rail button, no unreachable mount');
  assert.equal(Object.values(BATCH_COUNTS).reduce((a, b) => a + b, 0), ELEVEN_MAP_TOTAL, 'Batches 1-11 maps must sum to 125');
  assert.equal(B12.length + B13.length + B14.length + ELEVEN_MAP_TOTAL, MANIFEST_PROMOTED_TOTAL, 'Batches 12-14 role maps add 7 to reach 132');
  for (const [name, mounts] of MAPS) {
    if (name === 'BATCH11_MOUNTS') continue;
    assert.deepEqual(B11.filter((m) => mounts.some((o) => o.id === m.id)), [], `Batch 11 must be disjoint from ${name}`);
  }
});

test('[V4-B11M-03] every Batch 11 row is WIRED + API_READY + UNVERIFIED, and the census is 204/8/43/33', () => {
  const census = new Map<string, number>();
  for (const r of ROWS) census.set(r.deliveryStatus, (census.get(r.deliveryStatus) ?? 0) + 1);
  assert.equal(ROWS.length, 288, 'the manifest must still hold 288 destination rows');
  assert.equal(census.get('WIRED'), 204, 'WIRED must be 204/288 = 70.83% after Batches 11-13');
  assert.equal(census.get('INTEGRATION_PENDING'), 8, 'INTEGRATION_PENDING must be 19');
  assert.equal(census.get('NOT_AVAILABLE'), 43, 'NOT_AVAILABLE must be 43');
  assert.equal(census.get('STATIC_LOCAL'), 33, 'STATIC_LOCAL must be 24');
  assert.equal(ROWS.filter((r) => r.verificationStatus === 'VERIFIED').length, 0, 'VERIFIED must remain 0');
  for (const id of BATCH11_IDS) {
    const r = ROW_BY_ID.get(id)!;
    assert.equal(r.deliveryStatus, 'WIRED', `${id}: must be WIRED`);
    assert.equal(r.capabilityStatus, 'API_READY', `${id}: must be API_READY`);
    assert.equal(r.verificationStatus, 'UNVERIFIED', `${id}: must stay UNVERIFIED`);
    assert.equal(r.legacyTabId, id, `${id}: legacyTabId must equal its destination id`);
  }
});

test('[V4-B11M-04] mounts pass only the token pair, carry no section prop, and drop both session callbacks', () => {
  const start = view.indexOf('const BATCH11_MOUNTS = new Map<string,');
  const block = view.slice(start, view.indexOf('\n]);', start));
  assert.deepEqual(
    [...block.matchAll(/render: \(\{([^}]*)\}/g)].map((m) => m[1].replace(/\s+/g, ' ').trim()),
    ['user, token', 'user, token', 'user, token'],
    'every Batch 11 closure must destructure exactly { user, token }'
  );
  for (const m of B11) {
    assert.match(m.props, /authToken=\{token\}/, `${m.id}: must pass the token`);
    assert.match(m.props, /authUser=\{user\}/, `${m.id}: must pass the session user`);
    assert.equal(/initialSection=|initialTab=|activeDestinationId=/.test(m.props), false, `${m.id}: one panel per destination, so no section prop exists`);
    assert.equal(/onCurrentSessionRevoked|onSessionExpired/.test(m.props), false, `${m.id}: the closure drops both callbacks today`);
  }
  for (const panel of Object.values(PANEL_BY_ID)) {
    const src = read(`src/components/${panel}.tsx`);
    const at = src.indexOf(`export interface ${panel}Props`);
    assert.notEqual(at, -1, `${panel} must declare ${panel}Props`);
    const props = src.slice(at, src.indexOf('\n}', at));
    assert.deepEqual(
      [...props.matchAll(/^\s{2}([A-Za-z][A-Za-z0-9]*)\??:/gm)].map((x) => x[1]).sort(),
      ['authToken', 'authUser'],
      `${panel}Props must be exactly { authToken?, authUser? }`
    );
  }
});

test('[V4-B11M-05] role gating is real, and the throttle-batch rail sums to 29/41/37/25/0', () => {
  const rail: Record<string, number> = {};
  for (const role of ROLE_ORDER) rail[role] = railIdsFor(role, ALL_IDS).length;
  assert.deepEqual(rail, { ADMIN: 29, BUYER: 41, AGENCY: 37, WORKER: 25, PUBLIC: 0 }, `fourteen-batch rail must be 29/41/37/25/0, got ${JSON.stringify(rail)}`);
  assert.deepEqual(railIdsFor('ADMIN', new Set(BATCH11_IDS)).sort(), ['admin.approvals.history', 'admin.approvals.inbox']);
  assert.deepEqual(railIdsFor('WORKER', new Set(BATCH11_IDS)), ['worker.schedule.offers']);
  assert.deepEqual(railIdsFor('BUYER', new Set(BATCH11_IDS)), []);
  assert.deepEqual(railIdsFor('AGENCY', new Set(BATCH11_IDS)), []);
  assert.match(
    view,
    /\.\.\.batch10RailItems, \.\.\.batch11RailItems, \.\.\.batch12RailItems, \.\.\.batch13RailItems, \.\.\.batch14RailItems\];/,
    'Batches 11-13 must extend the rail concatenation in order'
  );
  const gate = view.slice(view.indexOf('const batch11RailItems'), view.indexOf('const railItems ='));
  assert.match(gate, /dest\.legacyTabId === dest\.id && BATCH11_MOUNTS\.get\(dest\.id\)\?\.role === user\.role/, 'batch11RailItems must gate on promotion AND role');
});

test('[V4-B11M-06] the three lazies resolve to real default-export panels with their authed surfaces', () => {
  const targets = lazyHarvest();
  for (const panel of Object.values(PANEL_BY_ID)) {
    assert.equal(targets.get(`Lazy${panel}`), `../components/${panel}`, `Lazy${panel} import path drifted`);
    const src = read(`src/components/${panel}.tsx`);
    assert.match(src, new RegExp(`export default function ${panel}\\b`), `${panel} must be a default export (plain lazy import)`);
  }
  assert.match(read('src/components/V4AdminUnifiedApprovalsInboxPanel.tsx'), /aria-label="Approvals inbox"/);
  assert.match(read('src/components/V4AdminApprovalsHistoryPanel.tsx'), /aria-label="Approval history"/);
  assert.match(read('src/components/V4WorkerStandbyOffersPanel.tsx'), /aria-label="Shift offers"/);
  // No earlier batch mounts these panels, so no other region can race Batch 11 for an id.
  for (const [name, mounts] of MAPS) {
    if (name === 'BATCH11_MOUNTS') continue;
    for (const m of mounts) {
      assert.equal(Object.values(PANEL_BY_ID).includes(m.component.replace(/^Lazy/, '')), false, `${m.id} (${name}) must not mount a Batch 11 panel`);
    }
  }
});

test('[V4-B11M-07] WORKER reaches worker.schedule.offers through the sheet; ADMIN/BUYER/AGENCY keep their drawers', () => {
  const dock = getMobileDockItems('WORKER');
  const primaries = dock.filter((item) => !item.isMore).map((item) => item.targetNavId);
  assert.deepEqual(primaries, ['my-shift', 'scan-qr', 'earnings', 'trust-kyc'], 'WORKER dock must stay 4 fixed primaries');
  assert.equal(dock.some((i) => i.isMore), false, 'WORKER dock must not offer More (the sheet is its overflow surface)');
  const promotedWorker = railIdsFor('WORKER', ALL_IDS);
  const sheetIds = getWorkerMobileSheetModules('WORKER', [...promotedWorker.map((id) => ({ id })), ...primaries.map((id) => ({ id }))])
    .flatMap((mod) => mod.destinations.map((d) => d.id));
  for (const id of promotedWorker) assert.ok(sheetIds.includes(id), `${id} must be sheet-reachable below 1024px`);
  for (const role of ['ADMIN', 'BUYER', 'AGENCY'] as const) {
    assert.equal(getMobileDockItems(role).some((i) => i.isMore), true, `${role} must keep a More entry`);
  }
});

test('[V4-B11M-08] the batch11 region is role-gated, id-stamped and overflow-safe', () => {
  const regionLine = `data-testid="${REGION_REL}" data-destination-id={effectiveNavId}`;
  assert.equal(view.split(regionLine).length - 1, 1, 'exactly one Batch 11 region must exist');
  const at = view.indexOf(regionLine);
  const classLine = view.slice(at, view.indexOf('\n', view.indexOf('className="', at)));
  for (const token of ['min-w-0', 'max-w-full', 'overflow-x-auto', '[&_button]:min-h-11', '[&_button]:min-w-11', '[&_input]:min-h-11', '[&_select]:min-h-11', '[&_textarea]:min-h-11', '[&_summary]:min-h-11']) {
    assert.ok(classLine.includes(token), `batch11 region must carry ${token}`);
  }
  assert.ok(view.slice(at - 400, at).includes('batch11Mount && batch11Mount.role === user.role'), 'the region must be role-gated');
  assert.ok(view.slice(at, at + 1600).includes('LazyDestinationErrorBoundary'), 'the region must sit behind the error boundary');
  assert.ok(view.slice(at, at + 1600).includes('batch11Mount.render({'), 'the region must render the mount closure');
  const guard = view.slice(view.indexOf('const batch11Mount ='), view.indexOf('const batch11Mount =') + 400);
  assert.match(guard, /batch11RailItems\.some\(\(item\) => item\.id === effectiveNavId\)/, 'mount must key off the visible rail id');
  assert.match(guard, /BATCH11_MOUNTS\.get\(effectiveNavId\)/, 'mount must resolve through BATCH11_MOUNTS');
});

test('[V4-B11M-09] every Batch 11 endpoint is a real route, and the panels stay light-mode with >=44px controls', () => {
  for (const [id, endpoint] of Object.entries(ENDPOINT_BY_ID)) {
    const panel = PANEL_BY_ID[id];
    assert.ok(read(`src/components/${panel}.tsx`).includes(endpoint), `${panel} must fetch ${endpoint}`);
  }
  const approvals = read(APPROVALS_API_REL);
  assert.match(approvals, /\/api\/v1\/approvals\/queue/, 'unified approvals queue route missing');
  assert.match(approvals, /\/api\/v1\/approvals\/history/, 'unified approvals history route missing');
  const standby = read(STANDBY_API_REL);
  assert.match(standby, /\/standby-callouts\/offers\/mine|offers\/mine/, 'standby offers mine route missing');
  assert.match(read(INDEX_REL), /\/api\/v1\/approvals\//, 'server/index.ts must dispatch the approvals slice');
  for (const panel of Object.values(PANEL_BY_ID)) {
    const src = codeOnly(read(`src/components/${panel}.tsx`));
    assert.equal(src.includes('dark:'), false, `${panel} must stay light-mode only`);
    assert.equal([...src.matchAll(/\bh-(6|7|8|9|10)\b/g)].length, 0, `${panel}: sub-44px height utilities on controls`);
    if (panel === 'V4WorkerStandbyOffersPanel') {
      // Standby buttons carry no min-h-11 of their own; the batch11 region's [&_button]:min-h-11 (44px) selector
      // is what lifts them to 44px, which [V4-B11M-08] pins on the region line.
      assert.match(view, /\[&_button\]:min-h-11/, 'batch11 region must lift standby buttons to 44px');
    } else {
      assert.match(src, /min-h-11/, `${panel}: controls must be min-h-11 (44px)`);
    }
  }
});

test('[V4-B11M-10] the Batch 11 spec is affordance-first, delegates to installShellSession, and is wired into ci.yml', () => {
  const spec = read(SPEC_REL);
  assert.ok(spec.includes(`'./fixtures/v4ShellNav'`), `${SPEC_REL} must use the shared nav fixture`);
  for (const helper of ['installShellSession', 'expectNavSurface', 'trySelectDestination', 'tapThroughDrawer', 'expectNoAffordance', 'hasMoreDrawer']) {
    assert.ok(spec.includes(helper), `${SPEC_REL} must use the helper ${helper}`);
  }
  for (const id of BATCH11_IDS) assert.ok(spec.includes(id), `${SPEC_REL} must cover ${id}`);
  assert.match(spec, /batch11-live-destination|BATCH11_REGION/, `${SPEC_REL} must assert the batch11 region`);
  assert.match(spec, /setViewportSize\(\{ width: 375/, `${SPEC_REL} must measure a mobile viewport`);
  assert.match(spec, /setViewportSize\(\{ width: 1280/, `${SPEC_REL} must measure a desktop viewport`);
  assert.match(spec, /hasDestinationAffordance|trySelectDestination/, `${SPEC_REL} must prove WORKER sheet reachability, not dock absence`);
  assert.equal(/goto\([^)]*\?destination=/.test(spec), false, 'the shell reads no destination deep link');
  assert.match(read(FIXTURE_REL), /installShellSession/, 'the fixture must offer installShellSession');
  assert.match(read(FIXTURE_REL), /worker-mobile-sheet/, 'the fixture must drive the WORKER sheet');

  const ci = read(CI_REL);
  assert.match(
    ci,
    /- name: Run Batch 11 shell mount click-through \(built dist\/\)\n        run: npx playwright test e2e\/v4Batch11WiredMount\.spec\.ts\n        if: \$\{\{ !cancelled\(\) \}\}\n/,
    'ci.yml must run the Batch 11 spec against built dist/ with if: !cancelled() inside the same step, right after run:'
  );
  const names = ci.split('\n').filter((l) => /^ {6}- name: Run Batch \d+ shell mount click-through \(built dist\/\)$/.test(l));
  assert.equal(names.length, 13, 'thirteen batches must mean thirteen mount steps in ci.yml');
  assert.equal(/^ {6}- if: /m.test(ci), false, 'an `if:` on its own sequence line would create an invalid step');
  assert.equal((ci.match(/^ {8}if: \$\{\{ !cancelled\(\) \}\}$/gm) ?? []).length, 13, 'exactly one if: annotation per mount step');
  for (const f of ['server/v4Batch11Proof.pg16.test.ts', 'server/v4Batch12Proof.pg16.test.ts', 'server/v4Batch13Proof.pg16.test.ts']) {
    assert.ok(ci.includes(`--exclude ${f} `), `GATE-B must keep excluding ${f} (it needs live PG16)`);
  }
});
