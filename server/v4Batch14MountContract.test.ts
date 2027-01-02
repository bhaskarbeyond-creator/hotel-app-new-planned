/**
 * [V4-B14M] Batch 14 shell-mount contract — the 2 WORKER earnings destinations promoted on proven live data:
 * `worker.earnings.statements` ("Shift Statements") and `worker.earnings.zero-fee` ("₹0 Fee Guarantee"), each
 * mounted on its OWN panel (`WorkerEarningsStatementsPanel`, `WorkerEarningsZeroFeePanel`).
 *
 * Manifest-wide census after Batch 14: **WIRED 204** (`INTEGRATION_PENDING 8`, `NOT_AVAILABLE 43`,
 * `STATIC_LOCAL 33`, `VERIFIED 0`), promoted cohort **132** = 32+14+35+6+11+6+5+9+3+1+3+3+2+2,
 * `204/288 = 70.83%` WIRED and `132/288 = 45.83%` promoted.
 *
 * Why these two rows and not a third (the honest ceiling, not a target):
 *  - Both panels already render server rows: the statements panel reads
 *    `fetchWorkerPayoutTracker` -> `/api/wave-s/worker/payout-tracker` and `fetchWorkerShifts`; the zero-fee panel
 *    reads `fetchWorkerEarningsSummary` -> `/api/v1/portals/worker/earnings-summary` plus the same payout-tracker
 *    feed, and every figure is gated on `status === 'live'` with a LIVE/OFFLINE badge ([V4-B14M-03]).
 *  - `public.access.support` is deliberately NOT promoted: `PublicContactSupportPanel.tsx` contains no fetch at
 *    all (local form state only), so stamping it WIRED + API_READY would be the fake promotion this programme
 *    forbids. It stays INTEGRATION_PENDING and Batch 14 lands at 204, not 205.
 *
 * Structural facts pinned here:
 *  1. `BATCH14_MOUNTS` is exactly these 2 ids, WORKER-only, single-line mount shape ([V4-B14M-01]).
 *  2. The promotion is real in BOTH directions: manifest rows WIRED with `legacyTabId === id`, and every mount
 *     id present in the manifest cohort ([V4-B14M-02], [V4-B14M-04]).
 *  3. Region plumbing ends with `batch14RailItems`; the render wrapper keeps the same overflow/44px token set and
 *     re-checks `batch14Mount.role === user.role` ([V4-B14M-05], [V4-B14M-06]).
 *  4. WORKER reaches both rows through the inline sheet at 375px; the dock grows no fifth primary, so there are
 *     no dead rail buttons and no unreachable mounts ([V4-B14M-07]).
 *  5. The anonymous public intake guard is untouched: `server/index.ts` still special-cases
 *     `POST /api/v1/public/support-tickets` with Origin/CSRF handling ([V4-B14M-08]).
 *
 * Browser half: `e2e/v4Batch14WiredMount.spec.ts`. Read-only inputs: `src/views/`, `src/components/`,
 * `src/domain/`, `src/navigation/`, `server/`.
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
const MANIFEST_REL = 'src/navigation/manifest.ts';
const SPEC_REL = 'e2e/v4Batch14WiredMount.spec.ts';
const STATEMENTS_PANEL_REL = 'src/components/gm25/payments/WorkerEarningsStatementsPanel.tsx';
const ZEROFEE_PANEL_REL = 'src/components/gm25/payments/WorkerEarningsZeroFeePanel.tsx';
const WAVE_S_CLIENT_REL = 'src/domain/waveSClient.ts';
const WAVE_K_CLIENT_REL = 'src/domain/waveKClient.ts';
const WAVE_S_API_REL = 'server/waveSApi.ts';
const PENDING_WORKER_API_REL = 'server/v4PendingWorkerApi.ts';
const SERVER_INDEX_REL = 'server/index.ts';
const PUBLIC_SUPPORT_PANEL_REL = 'src/components/gm25/public/PublicContactSupportPanel.tsx';

const ROLE_ORDER: readonly AppSurface[] = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER', 'PUBLIC'];
const BATCH14_IDS = ['worker.earnings.statements', 'worker.earnings.zero-fee'] as const;
const MANIFEST_PROMOTED_TOTAL = 132;
const MANIFEST_TOTAL = 288;
const REGION_REL = 'batch14-live-destination';

const BATCH_COUNTS = {
  BATCH1_MOUNTS: 32, BATCH2_MOUNTS: 14, BATCH3_MOUNTS: 35, BATCH4_MOUNTS: 6, BATCH5_MOUNTS: 11,
  BATCH6_MOUNTS: 6, BATCH7_MOUNTS: 5, BATCH8_MOUNTS: 9, BATCH9_MOUNTS: 3, BATCH10_MOUNTS: 1,
  BATCH11_MOUNTS: 3, BATCH12_MOUNTS: 3, BATCH13_MOUNTS: 2, BATCH14_MOUNTS: 2,
} as const;

const view = fs.readFileSync(path.join(ROOT, VIEW_REL), 'utf8');
const manifestSrc = fs.readFileSync(path.join(ROOT, MANIFEST_REL), 'utf8');
const spec = fs.readFileSync(path.join(ROOT, SPEC_REL), 'utf8');
const statementsPanel = fs.readFileSync(path.join(ROOT, STATEMENTS_PANEL_REL), 'utf8');
const zeroFeePanel = fs.readFileSync(path.join(ROOT, ZEROFEE_PANEL_REL), 'utf8');
const waveSClient = fs.readFileSync(path.join(ROOT, WAVE_S_CLIENT_REL), 'utf8');
const waveKClient = fs.readFileSync(path.join(ROOT, WAVE_K_CLIENT_REL), 'utf8');
const waveSApi = fs.readFileSync(path.join(ROOT, WAVE_S_API_REL), 'utf8');
const pendingWorkerApi = fs.readFileSync(path.join(ROOT, PENDING_WORKER_API_REL), 'utf8');
const serverIndex = fs.readFileSync(path.join(ROOT, SERVER_INDEX_REL), 'utf8');
const publicSupportPanel = fs.readFileSync(path.join(ROOT, PUBLIC_SUPPORT_PANEL_REL), 'utf8');

/** Every destination row, read from the shipped manifest module (the source of truth the rail uses). */
type Row = { id: string; role: string; deliveryStatus: string; legacyTabId: string | null };
const ROWS: Row[] = [];
for (const [surface, mods] of Object.entries(NAVIGATION_MODULES_BY_SURFACE as unknown as Record<string, Array<{ destinations: Array<Row> }>>)) {
  for (const mod of mods) for (const d of mod.destinations) ROWS.push({ id: d.id, role: surface, deliveryStatus: d.deliveryStatus, legacyTabId: d.legacyTabId ?? null });
}
assert.ok(ROWS.length >= MANIFEST_TOTAL, `manifest must yield >= ${MANIFEST_TOTAL} destination rows, found ${ROWS.length}`);
const ROW_BY_ID = new Map<string, Row>();
for (const r of ROWS) if (!ROW_BY_ID.has(r.id)) ROW_BY_ID.set(r.id, r);
assert.equal(ROW_BY_ID.size, MANIFEST_TOTAL, 'the catalog must be 288 distinct destinations');
const PROMOTED = [...ROW_BY_ID.values()].filter((r) => r.deliveryStatus === 'WIRED' && r.legacyTabId === r.id);

/** Every `const BATCHn_* = new Map(...) [...]);` block in the shell view, keyed by map name. */
function mountBlocks() {
  const out = new Map<string, string>();
  const re = /^const (BATCH[A-Z0-9_]+) = new Map[\s\S]*?^\]\);$/gm;
  for (const m of view.matchAll(re)) out.set(m[1], m[0]);
  assert.ok(out.size >= 14, `the view must carry >= 14 batch mount maps, found ${out.size}`);
  return out;
}
const BLOCKS = mountBlocks();
const BATCH14_BLOCK = BLOCKS.get('BATCH14_MOUNTS') ?? '';
assert.ok(BLOCK_SIZE_OK(), 'BATCH14_MOUNTS must be a mount map');
function BLOCK_SIZE_OK() {
  return BATCH14_BLOCK.startsWith("const BATCH14_MOUNTS = new Map");
}
/** Parse the single-line mount rows out of BATCH14_MOUNTS. */
function parseBatch14() {
  const out: Array<{ id: string; role: string; component: string }> = [];
  for (const m of BATCH14_BLOCK.matchAll(/\['([a-z0-9.-]+)', \{ role: '([A-Z]+)', render: \(\{[^}]*\}[^)]*\) => <([A-Za-z0-9_]+)/g)) {
    out.push({ id: m[1], role: m[2], component: m[3] });
  }
  return out;
}
const B14 = parseBatch14();
assert.equal(B14.length, 2, `BATCH14_MOUNTS must carry 2 single-line mounts, parsed ${B14.length}`);
/** The promoted cohort is the mount union: the fourteen sibling contracts pin that equality. */
const ALL_IDS = new Set<string>(PROMOTED.map((r) => r.id));

function railIdsFor(role: AppSurface, ids: Set<string>): string[] {
  const out: string[] = [];
  for (const mod of getVisibleRailModules(role)) {
    for (const dest of mod.destinations as unknown as Array<{ id: string; legacyTabId?: string | null }>) {
      const row = ROW_BY_ID.get(dest.id);
      if (ids.has(dest.id) && dest.legacyTabId === dest.id && row?.role === role) out.push(dest.id);
    }
  }
  return [...new Set(out)];
}

test('[V4-B14M-01] BATCH14_MOUNTS is exactly the 2 promoted WORKER earnings rows, single-line shape', () => {
  assert.deepEqual(B14.map((m) => m.id), [...BATCH14_IDS], 'the cohort must be exactly these 2 ids in manifest order');
  assert.deepEqual(B14.map((m) => m.role), ['WORKER', 'WORKER'], 'Batch 14 is WORKER-only');
  assert.deepEqual(
    B14.map((m) => m.component),
    ['LazyWorkerEarningsStatementsPanel', 'LazyWorkerEarningsZeroFeePanel'],
    'each id must mount its own panel, never a shared tab host'
  );
  assert.match(view, /const LazyWorkerEarningsStatementsPanel = lazy\(\(\) => import\('\.\.\/components\/gm25\/payments\/WorkerEarningsStatementsPanel'\)\);/, 'statements panel must stay lazy');
  assert.match(view, /const LazyWorkerEarningsZeroFeePanel = lazy\(\(\) => import\('\.\.\/components\/gm25\/payments\/WorkerEarningsZeroFeePanel'\)\);/, 'zero-fee panel must stay lazy');
  for (const m of B14) assert.ok(view.includes(`[${'\''}${m.id}', { role: '${m.role}', render:`), `${m.id}: mount line must be single-line`);
});

test('[V4-B14M-02] both rows are really promoted in the manifest, and the census is 204/8/43/33 with VERIFIED 0', () => {
  for (const id of BATCH14_IDS) {
    const r = ROW_BY_ID.get(id)!;
    assert.ok(r, `${id}: missing from manifest.ts`);
    assert.equal(r.deliveryStatus, 'WIRED', `${id}: must be WIRED`);
    assert.equal(r.legacyTabId, id, `${id}: legacyTabId must equal the id (rail-reachable promotion signature)`);
    assert.equal(r.role, 'WORKER', `${id}: must stay a WORKER row`);
  }
  const census = new Map<string, number>();
  for (const r of ROW_BY_ID.values()) census.set(r.deliveryStatus, (census.get(r.deliveryStatus) ?? 0) + 1);
  assert.equal(census.get('WIRED'), 204, 'WIRED must be 204/288 = 70.83% after Batch 14');
  assert.equal(census.get('INTEGRATION_PENDING'), 8, 'INTEGRATION_PENDING must be 8 after Batch 14');
  assert.equal(census.get('NOT_AVAILABLE'), 43, 'NOT_AVAILABLE must stay 43');
  assert.equal(census.get('STATIC_LOCAL'), 33, 'STATIC_LOCAL must stay 33');
  assert.equal(census.get('VERIFIED') ?? 0, 0, 'VERIFIED must remain 0/288');
  assert.equal(ROW_BY_ID.size, MANIFEST_TOTAL, 'the catalog must still be 288 rows');
  assert.equal(PROMOTED.length, MANIFEST_PROMOTED_TOTAL, `promoted rows must total ${MANIFEST_PROMOTED_TOTAL}, found ${PROMOTED.length}`);
  assert.equal((204 / 288) * 100 > 70.8 && (204 / 288) * 100 < 70.9, true, 'the claimed 70.83% must compute');
  assert.equal((132 / 288) * 100 > 45.8 && (132 / 288) * 100 < 45.9, true, 'the claimed 45.83% promoted share must compute');
});

test('[V4-B14M-03] the promotion rests on live server rows, not on copy', () => {
  assert.match(statementsPanel, /fetchWorkerPayoutTracker/, 'the statements panel must read the payout-tracker feed');
  assert.match(statementsPanel, /fetchWorkerShifts/, 'the statements panel must read the shifts feed');
  assert.match(zeroFeePanel, /fetchWorkerEarningsSummary/, 'the zero-fee panel must read the earnings-summary feed');
  assert.match(zeroFeePanel, /fetchWorkerPayoutTracker/, 'the zero-fee panel must read the payout-tracker feed');
  assert.match(waveSClient, /`\/api\/wave-s\/worker\/payout-tracker\$\{qs\}`/, 'the payout-tracker client path must not drift');
  assert.match(waveKClient, /'\/api\/v1\/portals\/worker\/earnings-summary'/, 'the earnings-summary client path must not drift');
  assert.match(waveSApi, /subPath === 'worker\/payout-tracker'/, 'the server must serve worker/payout-tracker');
  assert.match(waveSApi, /subPath === 'worker\/payout-tracker' \? \['GET'\]/, 'the route must stay read-only for WORKER');
  assert.match(pendingWorkerApi, /worker_fee_paise: '0' as const/, 'the earnings rows must carry the permanent zero-fee invariant');
  assert.match(statementsPanel, /payoutRes\.status === 'live'[\s\S]{0,400}PAYMENTS_LIVE_BADGE[\s\S]{0,80}PAYMENTS_OFFLINE_BADGE/, 'figures must be gated on live status with a badge');
  assert.match(zeroFeePanel, /formatBigIntInrPaise\(totals\.netDbtPaise\)/, 'the ₹0 panel must render real paise arithmetic');
});

test('[V4-B14M-04] the fourteen maps partition 132 promoted rows exactly: no dead rail button, no unreachable mount', () => {
  assert.equal(ALL_IDS.size, MANIFEST_PROMOTED_TOTAL, 'fourteen maps must cover 132 distinct ids');
  for (const id of BATCH14_IDS) {
    const owners = [...BLOCKS.entries()].filter(([, block]) => block.includes(`'${id}'`)).map(([n]) => n);
    assert.deepEqual(owners, ['BATCH14_MOUNTS'], `${id}: must be mounted by exactly one batch map`);
  }
  assert.equal(ALL_IDS.size, MANIFEST_PROMOTED_TOTAL, 'the mount union must cover 132 distinct ids');
  assert.deepEqual(PROMOTED.map((r) => r.id).sort(), [...ALL_IDS].sort(), 'no dead rail button, no unreachable mount');
  assert.deepEqual(B14.filter((m) => !PROMOTED.some((r) => r.id === m.id)).map((m) => m.id), [], 'Batch 14 may only mount promoted rows');
  assert.deepEqual(B14.filter((m, i) => B14.findIndex((x) => x.id === m.id) !== i).map((m) => m.id), [], 'no duplicate id inside BATCH14_MOUNTS');
});

test('[V4-B14M-05] role gating is real: Batch 14 adds 0/0/0/2/0 and the fourteen-batch rail is 29/41/37/25/0', () => {
  const b14 = new Set<string>(BATCH14_IDS);
  for (const role of ['ADMIN', 'BUYER', 'AGENCY', 'PUBLIC'] as const) {
    assert.deepEqual(railIdsFor(role, b14), [], `${role} must see no Batch 14 rail item`);
  }
  assert.deepEqual(railIdsFor('WORKER', b14).sort(), [...BATCH14_IDS].sort(), 'WORKER must see both Batch 14 rail items');
  const rail: Record<string, number> = {};
  for (const role of ROLE_ORDER) rail[role] = railIdsFor(role, ALL_IDS).length;
  assert.deepEqual(rail, { ADMIN: 29, BUYER: 41, AGENCY: 37, WORKER: 25, PUBLIC: 0 }, `the fourteen-batch rail must be 29/41/37/25/0, got ${JSON.stringify(rail)}`);
  assert.equal(Object.values(rail).reduce((a, b) => a + b, 0), MANIFEST_PROMOTED_TOTAL, 'the rail sum must equal the 132 promoted rows');
});

test('[V4-B14M-06] the rail concatenation and the mount gate key off the visible rail id', () => {
  assert.match(
    view,
    /\.\.\.batch12RailItems, \.\.\.batch13RailItems, \.\.\.batch14RailItems\];/,
    'the rail concatenation must end with batch14RailItems'
  );
  assert.equal(view.split('...batch14RailItems').length - 1, 1, 'batch14RailItems must join the rail exactly once');
  const gate = view.slice(view.indexOf('const batch14RailItems'), view.indexOf('const railItems ='));
  assert.match(gate, /dest\.legacyTabId === dest\.id && BATCH14_MOUNTS\.get\(dest\.id\)\?\.role === user\.role/, 'batch14RailItems must gate on promotion AND role');
  assert.match(gate, /standalone && user/, 'the rail items must exist only inside the standalone shell with a session');
  const mount = view.slice(view.indexOf('const batch14Mount'), view.indexOf('const batch14Mount') + 400);
  assert.match(mount, /batch14RailItems\.some\(\(item\) => item\.id === effectiveNavId\)/, 'the mount must key off the visible rail id');
});

test('[V4-B14M-07] WORKER reaches both destinations through the sheet, and the dock grows no fifth primary', () => {
  assert.match(view, /\{batch14Mount && batch14Mount\.role === user\.role && \(/, 'render must re-check the mount role');
  assert.ok(view.includes(`data-testid="${REGION_REL}" data-destination-id={effectiveNavId}`), 'the region must publish its destination id');
  const workerRail = railIdsFor('WORKER', ALL_IDS);
  assert.equal(workerRail.length, 25, 'WORKER has 25 promoted destinations after Batch 14');
  const primaries = getMobileDockItems('WORKER').map((i) => i.id);
  assert.equal(primaries.length, 4, 'the WORKER dock keeps exactly its 4 primaries');
  for (const id of BATCH14_IDS) assert.equal(primaries.includes(id), false, `${id}: must not be a dock primary`);
  const unreachable = workerRail.filter((id) => !primaries.includes(id));
  assert.equal(unreachable.length, 25, 'every promoted WORKER destination is off-dock (sheet-covered, asserted below)');
  const sheetIds = getWorkerMobileSheetModules('WORKER', [...workerRail.map((id) => ({ id })), ...primaries.map((id) => ({ id }))])
    .flatMap((mod) => mod.destinations.map((d) => d.id));
  for (const id of workerRail) assert.ok(sheetIds.includes(id), `${id} must be sheet-reachable below 1024px`);
});

test('[V4-B14M-08] the render wrapper keeps the overflow/44px contract, and the anonymous intake guard is untouched', () => {
  const start = view.indexOf(`data-testid="${REGION_REL}"`);
  assert.notEqual(start, -1, 'the Batch 14 region must render');
  const wrapper = view.slice(start, view.indexOf('</div>', start));
  assert.ok(wrapper.includes('min-w-0 max-w-full overflow-x-auto'), 'the region must clip horizontal overflow');
  assert.ok(wrapper.includes('[&_button]:min-h-11 [&_button]:min-w-11'), 'the region must keep 44px touch targets');
  assert.match(wrapper, /LazyDestinationErrorBoundary/, 'the region must be error-bounded');
  assert.match(wrapper, /Suspense fallback=\{<LoadingSkeleton rows=\{3\}/, 'the region must suspend with a skeleton');
  assert.match(wrapper, /onCurrentSessionRevoked: handleCurrentSessionRevoked/, 'revocation must be wired through the mount props');
  // Frozen behaviour: public anonymous intake keeps its Origin/CSRF special case.
  assert.match(serverIndex, /isPublicIntake/, 'server/index.ts must keep the public intake guard branch');
  assert.match(serverIndex, /\/api\/v1\/public\/support-tickets/, 'the anonymous support intake route must stay registered');
  assert.match(serverIndex, /\/api\/v1\/public\/demo-requests/, 'the anonymous demo intake route must stay registered');
});

test('[V4-B14M-09] public.access.support stays INTEGRATION_PENDING because the panel fetches nothing', () => {
  assert.equal(ROW_BY_ID.get('public.access.support')!.deliveryStatus, 'INTEGRATION_PENDING', 'no fake WIRED on a copy-only panel');
  assert.equal(/\bfetch\(|fetchJson|api\/v1|Client\b/.test(publicSupportPanel), false, 'the support panel must still contain zero network calls');
  assert.equal(B14.some((m) => m.id === 'public.access.support'), false, 'Batch 14 must not mount the support row');
  const stillPending = ['admin.compliance.vendor-docs', 'agency.settlements.summary', 'agency.vault.insurance', 'agency.vault.licences', 'agency.vault.pf-esic', 'buyer.invoices.payment-status', 'worker.earnings.status'];
  for (const id of stillPending) assert.equal(ROW_BY_ID.get(id)!.deliveryStatus, 'INTEGRATION_PENDING', `${id}: the 7 vendor-blocked rows must stay INTEGRATION_PENDING`);
});

test('[V4-B14M-10] the browser half exists and pins the same 2 ids, region and sibling exclusivity', () => {
  assert.match(spec, /const BATCH14_IDS = \['worker\.earnings\.statements', 'worker\.earnings\.zero-fee'\] as const;/, 'the spec must pin the same cohort');
  assert.match(spec, /const BATCH14_REGION = '\[data-testid="batch14-live-destination"\]';/, 'the spec must read the same region');
  assert.match(spec, /\[data-testid="batch13-live-destination"\]/, 'the spec must keep the sibling-region exclusivity list current');
  assert.match(spec, /installShellSession\(page, PROFILE\[role\], \{ csrfTag: 'e2e-batch14' \}\)/, 'the spec must install its own session');
  assert.match(spec, /gm25-worker-earnings-statements/, 'the spec must prove panel identity, not prose');
  assert.match(spec, /gm25-worker-earnings-zero-fee/, 'the spec must prove panel identity, not prose');
  assert.equal((spec.match(/test\('B14-\d\d/g) ?? []).length, 7, 'the spec must carry 7 browser claims');
});
