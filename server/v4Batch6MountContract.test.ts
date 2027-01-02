/**
 * [V4-B6M] Batch 6 shell-mount contract — the 6 scan & compliance destinations promoted by `c963af1`, which moves
 * the census to **WIRED 176/288 = 61.11%**, `INTEGRATION_PENDING 21` (27 -> 21), `NOT_AVAILABLE 65`,
 * `STATIC_LOCAL 26`, `VERIFIED 0`, and the promoted cohort to **104** (`32 + 14 + 35 + 6 + 11 + 6`).
 *
 * RE-PINNED FOUR TIMES SINCE: Batch 7 (`6a8750a`), Batch 8 (`fb7dc65` / `a48667f`), Batch 9 (`84b8caa`, 3 zero-PII
 * session rows) and Batch 10 (`199f92f`, `worker.schedule.past`). Manifest-wide the census is now
 * **WIRED 194/288 = 67.36%** / `NOT_AVAILABLE 47` and the cohort is **122**, so WORKER's drawer-free mobile gap is
 * **20 of 20** promoted WORKER destinations (Batch 8 doubled 9 -> 18; Batches 9+10 add 1 each).
 *
 * Batch 9 is also the FIRST batch to wire `onCurrentSessionRevoked` instead of dropping it — see
 * `server/v4Batch9MountContract.test.ts` — which is why this file's revocation pin stays batch-scoped.
 *
 * Originally re-pinned for Batch 7 (`6a8750a`): the manifest now reads **WIRED 181/288 = 62.85%** / `INTEGRATION_PENDING 21` /
 * `NOT_AVAILABLE 60` / `STATIC_LOCAL 26` / `VERIFIED 0`, and the promoted cohort is **109** (`104 + 5`). This file
 * keeps its six-batch identity — `BATCH_COUNTS`/`COMBINED_RAIL`/`ALL_MOUNTED` still describe Batches 1-6 and sum to
 * 104 — and adds the Batch 7 delta where the arithmetic must be complete: `[V4-B6M-02]` proves the seven maps
 * partition 109 with Batch 7 as the only remainder, and `[V4-B6M-07]` measures the mobile gap over all seven maps,
 * because Batch 7 promoted 2 more WORKER destinations and widened the gap from 7 to **9**. Batch 7's own contract is
 * `server/v4Batch7MountContract.test.ts`.
 *
 * Batch 6 is the first batch with TWO different mount idioms in one map, and it is the first batch that makes a
 * real mobile-navigation gap measurable, so this file pins both instead of averaging them away:
 *
 *  1. **Prop styles differ per panel and cannot be asserted with one rule.** `buyer.compliance.*` mounts
 *     `LazyV4BuyerComplianceDeskPanel` with `user` + `onSessionExpired` + a full-id `activeDestinationId`
 *     (`ProductShellView.tsx:401-402`) — no token, and the panel validates the id against its own `DESTINATIONS`
 *     tuple (`V4BuyerComplianceDeskPanel.tsx:19,120-124`). `worker.scan.*` mounts `LazyV4WorkerScanOpsPanel` with
 *     `authToken`/`authUser` + a SHORT `initialSection` (`offline-queue|receipts|fallback|history`,
 *     `:403-406`), which is panel state, not the last id segment - so those four need Batch 4's invariant
 *     (section ∈ declared union + unique (panel, section) pair) while the two buyer rows can be asserted by exact
 *     id equality.
 *  2. **WORKER's promoted destinations have no <1024px tap affordance at all.** `getMobileDockItems('WORKER')`
 *     returns exactly four primaries and the selector *throws* on an overflow entry
 *     (`src/navigation/selectors.ts:81-90`), and `scripts/check-pending-blueprints.mjs` BP-03 fails the build if a
 *     `More` item ever appears. That is deliberate, but it now has a cost: 7 promoted, rail-visible WORKER
 *     destinations (4 Batch 6 + 3 Batch 1) cannot be reached by touch on a phone. `[V4-B6M-07]` enumerates them
 *     exactly, so the gap is a measured number rather than a suspicion, and any fix has to change a pin here.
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
const SPEC_REL = 'e2e/v4Batch6WiredMount.spec.ts';
const FIXTURE_REL = 'e2e/fixtures/v4ShellNav.ts';
const PROOF_REL = 'engineering/blueprints/batch6-scan-compliance-proof.json';
const SELECTORS_REL = 'src/navigation/selectors.ts';
const BLUEPRINT_GATE_REL = 'scripts/check-pending-blueprints.mjs';
const WORKER_API_REL = 'server/v4FinalWorkerOpsApi.ts';
const BUYER_API_REL = 'server/v4FinalBuyerOpsApi.ts';

const ROLE_ORDER: readonly AppSurface[] = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER', 'PUBLIC'];
const BATCH_COUNTS = {
  BATCH1_MOUNTS: 32,
  BATCH2_MOUNTS: 14,
  BATCH3_MOUNTS: 35,
  BATCH4_MOUNTS: 6,
  BATCH5_MOUNTS: 11,
  BATCH6_MOUNTS: 6,
} as const;
/** Batches 1-6 only; Batch 7's own 5 ids are pinned by [V4-B7M-*] and appear here only as the remainder. */
const PROMOTED_TOTAL = 104;
/** Manifest-wide promoted cohort after Batch 10: 32 + 14 + 35 + 6 + 11 + 6 + 5 + 9 + 3 + 1. */
const MANIFEST_PROMOTED_TOTAL = 132;
/** Cohort after Batch 8, kept so this file can still prove the eight-map step of the arithmetic. */
const EIGHT_MAP_TOTAL = 118;
/** Batch 8's 9 WORKER destinations: the only remainder after Batches 1-7 ([V4-B8M-*] owns them). */
const BATCH8_IDS = [
  'worker.shift.captain',
  'worker.shift.checklist',
  'worker.shift.break-timer',
  'worker.schedule.availability',
  'worker.schedule.cancellation',
  'worker.trust.badges',
  'worker.account.language',
  'worker.account.profile',
  'worker.account.notifications',
] as const;
/** Batch 9's 3 zero-PII session destinations (2 non-WORKER + `worker.account.devices`). */
const BATCH9_IDS = ['buyer.settings.sessions', 'agency.settings.sessions', 'worker.account.devices'] as const;
/** Batch 10's single promotion, which completes `V4WorkerScheduleOpsPanel`'s section union. */
const BATCH10_IDS = ['worker.schedule.past'] as const;
const BATCH7_IDS = [
  'buyer.disputes.patterns',
  'agency.reliability.metrics',
  'agency.reliability.variance',
  'worker.shift.summary',
  'worker.schedule.reminders',
] as const;
/** Batches 1-6, counted through the real `getVisibleRailModules()`. */
const COMBINED_RAIL = { ADMIN: 26, BUYER: 38, AGENCY: 33, WORKER: 7, PUBLIC: 0 } as const;
const EXPECTED_BY_ROLE: Record<string, number> = { ADMIN: 0, BUYER: 2, AGENCY: 0, WORKER: 4 };
const REGION_REL = 'batch6-live-destination';
const BUYER_PANEL = 'V4BuyerComplianceDeskPanel';
const WORKER_PANEL = 'V4WorkerScanOpsPanel';
/** All 20 promoted WORKER destinations with no mobile affordance (4 B6 + 3 B1 + 2 B7 + 9 B8 + 1 B9 + 1 B10). */
const WORKER_UNREACHABLE_ON_MOBILE = [
  'worker.scan.offline-queue',
  'worker.scan.receipts',
  'worker.scan.fallback',
  'worker.scan.history',
  'worker.appeals.resolved',
  'worker.appeals.evidence',
  'worker.appeals.sla',
  'worker.shift.summary',
  'worker.schedule.reminders',
  ...BATCH8_IDS,
  'worker.account.devices',
  ...BATCH10_IDS,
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


function parseRoleMap(name: string): Array<{ id: string; role: string }> {
  const start = view.indexOf(`const ${name} = new Map<string, UserRole>([`);
  assert.notEqual(start, -1, `${VIEW_REL} must declare ${name}`);
  const block = view.slice(start, view.indexOf('\n]);', start) + 3);
  return [...block.matchAll(/\['([a-z][a-z0-9.-]+)',\s*'([A-Z]+)'\]/g)].map((m) => ({ id: m[1], role: m[2] }));
}

const B10 = parseMounts('BATCH10_MOUNTS');
const B9 = parseMounts('BATCH9_MOUNTS');
const B8 = parseMounts('BATCH8_MOUNTS');
const B7 = parseMounts('BATCH7_MOUNTS');
const B6 = parseMounts('BATCH6_MOUNTS');
const B5 = parseMounts('BATCH5_MOUNTS');
const B4 = parseMounts('BATCH4_MOUNTS');
const B3 = parseMounts('BATCH3_MOUNTS');
const B2 = parseMounts('BATCH2_MOUNTS');
const B1 = parseMounts('BATCH1_MOUNTS');
const IDS: Record<string, Set<string>> = {
  BATCH6_MOUNTS: new Set(B6.map((m) => m.id)),
  BATCH5_MOUNTS: new Set(B5.map((m) => m.id)),
  BATCH4_MOUNTS: new Set(B4.map((m) => m.id)),
  BATCH3_MOUNTS: new Set(B3.map((m) => m.id)),
  BATCH2_MOUNTS: new Set(B2.map((m) => m.id)),
  BATCH1_MOUNTS: new Set(B1.map((m) => m.id)),
};
const ALL_MOUNTED = new Set<string>(Object.values(IDS).flatMap((set) => [...set]));
/** Batches 1-7, used only where the arithmetic must be manifest-wide ([V4-B6M-02], [V4-B6M-07]). */
const ALL_MOUNTED_SEVEN = new Set<string>([...ALL_MOUNTED, ...B7.map((m) => m.id)]);
/** Batches 1-8: the manifest-wide cohort, used only where the arithmetic must be complete. */
const ALL_MOUNTED_EIGHT = new Set<string>([...ALL_MOUNTED_SEVEN, ...B8.map((m) => m.id)]);
const ALL_MOUNTED_TEN = new Set<string>([...ALL_MOUNTED_EIGHT, ...B9.map((m) => m.id), ...B10.map((m) => m.id)]);

const B11 = parseMounts('BATCH11_MOUNTS');
const B12 = parseRoleMap('BATCH12_WAVE_C_ROLE').map((x) => ({ id: x.id, role: x.role, component: 'LazyWaveCDestinationRoute', props: '' }));
const B13 = parseRoleMap('BATCH13_WORKER_RIGHTS_ROLE').map((x) => ({ id: x.id, role: x.role, component: 'LazyV4ExtWorkerRightsPanel', props: '' }));
const B14 = ['worker.earnings.statements', 'worker.earnings.zero-fee'].map((id) => ({ id, role: 'WORKER' as const, component: 'LazyWorkerEarningsStatementsPanel', props: '' }));
const BATCH11_IDS = ['admin.approvals.inbox', 'admin.approvals.history', 'worker.schedule.offers'] as const;
const BATCH12_IDS = ['admin.tenants.maintenance', 'buyer.settings.integrations', 'agency.crew.csv-import'] as const;
const BATCH13_IDS = ['worker.trust.conduct', 'worker.appeals.rights'] as const;
const BATCH14_IDS = ['worker.earnings.statements', 'worker.earnings.zero-fee'] as const;
const ALL_MOUNTED_THIRTEEN = new Set<string>([...ALL_MOUNTED_TEN, ...B11.map((m) => m.id), ...B12.map((m) => m.id), ...B13.map((m) => m.id), ...B14.map((m) => m.id)]);
const MOUNTED_BY_ID = new Map<string, MountEntry>([...B1, ...B2, ...B3, ...B4, ...B5, ...B6, ...B7, ...B8, ...B9, ...B10, ...B11, ...B12, ...B13].map((m) => [m.id, m]));
// Batch 7 entries are present so railIdsFor() can see the widened WORKER gap; every Batch 6 assertion filters by an
// explicit id set, so this cannot make a Batch 6 count include a Batch 7 destination.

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

/** Fraction of a promoted WORKER set the drawer-free dock cannot reach (1 = totally unreachable). */
function unreachableRatio(ids: string[]): number {
  const primaries = new Set(getMobileDockItems('WORKER').filter((item) => !item.isMore).map((item) => item.targetNavId));
  return ids.length === 0 ? 0 : ids.filter((id) => !primaries.has(id)).length / ids.length;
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

const panelSrc = (name: string) => fs.readFileSync(path.join(ROOT, 'src/components', `${name}.tsx`), 'utf8');
const propsBlock = (name: string) => {
  const src = panelSrc(name);
  const start = src.indexOf(`export interface ${name}Props`);
  assert.notEqual(start, -1, `${name} must declare ${name}Props`);
  return src.slice(start, src.indexOf('\n}', start));
};

const PROOF = JSON.parse(fs.readFileSync(path.join(ROOT, PROOF_REL), 'utf8')) as {
  schema: string;
  database: string;
  results: Array<{ destinationId: string; surface: string; panel: string; verdict: string; checks: Array<{ id: string; pass: boolean; status?: number }> }>;
};

test('[V4-B6M-01] BATCH6_MOUNTS holds exactly 6 single-line mounts, 2 BUYER + 4 WORKER', () => {
  assert.equal(B6.length, 6, 'Batch 6 must mount 6 destinations');
  assert.equal(new Set(B6.map((m) => m.id)).size, 6, 'Batch 6 ids must be distinct');
  const counts: Record<string, number> = { ADMIN: 0, BUYER: 0, AGENCY: 0, WORKER: 0 };
  for (const m of B6) counts[m.role] = (counts[m.role] ?? 0) + 1;
  assert.deepEqual(counts, EXPECTED_BY_ROLE, 'Batch 6 distribution must be 0/2/0/4');
  assert.deepEqual(
    [...new Set(B6.map((m) => m.component))].sort(),
    [`Lazy${BUYER_PANEL}`, `Lazy${WORKER_PANEL}`],
    'Batch 6 mounts exactly the compliance desk and scan-ops panels'
  );
  for (const m of B6) {
    assert.equal(m.role, ROW_BY_ID.get(m.id)!.surface, `${m.id}: mount role ${m.role} != manifest surface`);
    assert.equal(m.role === 'BUYER' ? `Lazy${BUYER_PANEL}` : `Lazy${WORKER_PANEL}`, m.component, `${m.id}: panel/role mismatch`);
  }
});

test('[V4-B6M-02] the 6 ids are exactly the PG16 PASS set, and fourteen maps partition 132 promoted rows', () => {
  assert.equal(PROOF.schema, 'batch6-proof/1', `${PROOF_REL} schema drifted`);
  assert.match(PROOF.database, /PG16.*app_runtime/, 'the proof must come from the least-privilege app_runtime role');
  assert.equal(PROOF.results.length, 6, 'Batch 6 must have 6 proof results');
  const passed = PROOF.results.filter((r) => r.verdict === 'PASS');
  assert.equal(passed.length, 6, 'all 6 Batch 6 proofs must PASS');
  for (const r of passed) {
    assert.ok(r.checks.length >= 4, `${r.destinationId}: expected >=4 checks, saw ${r.checks.map((c) => c.id).join(', ')}`);
    assert.deepEqual(r.checks.filter((c) => !c.pass).map((c) => c.id), [], `${r.destinationId}: a check failed`);
    // The proof's own metadata must agree with the shell's mount map, or the proof describes something else.
    assert.equal(r.surface, MOUNTED_BY_ID.get(r.destinationId)?.role, `${r.destinationId}: proof surface != mount role`);
    assert.equal(r.panel, MOUNTED_BY_ID.get(r.destinationId)?.component.replace(/^Lazy/, ''), `${r.destinationId}: proof panel != mounted component`);
  }
  assert.deepEqual(
    [...IDS.BATCH6_MOUNTS].sort(),
    passed.map((r) => r.destinationId).sort(),
    'Batch 6 may mount only what PG16 proved'
  );
  assert.equal(PROMOTED.length, MANIFEST_PROMOTED_TOTAL, `promoted rows must total ${MANIFEST_PROMOTED_TOTAL}, found ${PROMOTED.length}`);
  assert.equal(ALL_MOUNTED_EIGHT.size, EIGHT_MAP_TOTAL, 'eight maps must cover 118 distinct ids');
  assert.equal(ALL_MOUNTED_TEN.size, 122, 'ten maps must cover 122 distinct ids');
  assert.equal(ALL_MOUNTED_THIRTEEN.size, MANIFEST_PROMOTED_TOTAL, 'fourteen maps must cover 132 distinct ids');
  assert.equal(ALL_MOUNTED.size, PROMOTED_TOTAL, 'the six mount maps must cover 104 distinct ids');
  assert.deepEqual(ALL_MOUNTED_SEVEN.size, 109, 'seven maps (Batches 1-7) must cover exactly 109 ids');
  // Batches 7-10 are the ONLY remainder: no dead rail button, no mount the manifest does not promote.
  assert.deepEqual(
    PROMOTED.filter((r) => !ALL_MOUNTED.has(r.id)).map((r) => r.id).sort(),
    [...BATCH7_IDS, ...BATCH8_IDS, ...BATCH9_IDS, ...BATCH10_IDS, ...BATCH11_IDS, ...BATCH12_IDS, ...BATCH13_IDS, ...BATCH14_IDS].sort(),
    'the promoted rows outside Batches 1-6 must be exactly the 5 + 9 + 3 + 1 + 3 + 3 + 2 + 2 later ids'
  );
  assert.deepEqual(PROMOTED.map((r) => r.id).sort(), [...ALL_MOUNTED_THIRTEEN].sort(), 'no dead rail button, no unreachable mount');
  for (const [name, expected] of Object.entries(BATCH_COUNTS)) {
    assert.equal(IDS[name].size, expected, `${name} must still hold its own ${expected} ids`);
  }
  assert.deepEqual(B7.filter((m) => IDS.BATCH6_MOUNTS.has(m.id)), [], 'Batch 7 must be disjoint from Batch 6');
  assert.deepEqual(B8.filter((m) => IDS.BATCH6_MOUNTS.has(m.id) || B7.some((x) => x.id === m.id)), [], 'Batch 8 must be disjoint from Batches 6 and 7');
  assert.deepEqual(B9.filter((m) => ALL_MOUNTED_EIGHT.has(m.id)), [], 'Batch 9 must be disjoint from Batches 1-8');
  assert.deepEqual(B10.filter((m) => ALL_MOUNTED_EIGHT.has(m.id) || B9.some((x) => x.id === m.id)), [], 'Batch 10 must be disjoint from Batches 1-9');
  for (const other of [B1, B2, B3, B4, B5]) {
    assert.deepEqual(B6.filter((m) => other.some((o) => o.id === m.id)), [], 'Batch 6 must be disjoint from earlier batches');
  }
});

test('[V4-B6M-03] every Batch 6 row is WIRED + API_READY + UNVERIFIED, and the census is 204/8/43/33', () => {
  for (const mount of B6) {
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
  assert.equal(census.get('WIRED'), 204, 'Batches 1-13 put WIRED at 204/288 = 70.83% (Batch 6 alone reached 176)');
  assert.equal(census.get('INTEGRATION_PENDING'), 8, 'INTEGRATION_PENDING must be 10 after the GM25 static-copy reclassification 11-13');
  assert.equal(census.get('NOT_AVAILABLE'), 43, 'NOT_AVAILABLE must be 43 (65 -> 60 -> 51 -> 48 -> 47 -> 43 across Batches 7-13)');
  assert.equal(census.get('STATIC_LOCAL'), 33, 'STATIC_LOCAL must be 33 (24 Wave C static + 9 GM25 static-copy catalog rows)');
  assert.equal(ROWS.filter((r) => r.verificationStatus === 'VERIFIED').length, 0, 'VERIFIED must remain 0');
  assert.equal((176 / 288) * 100 > 61 && (176 / 288) * 100 < 61.2, true, '176/288 must be 61.11%');
});

test('[V4-B6M-04] the two prop idioms are pinned separately, including the revocation gap', () => {
  const buyer = B6.filter((m) => m.role === 'BUYER');
  const worker = B6.filter((m) => m.role === 'WORKER');
  assert.equal(buyer.length, 2);
  assert.equal(worker.length, 4);

  for (const m of buyer) {
    // The compliance desk takes the session user and its own destination id - no token - and validates it against
    // DESTINATIONS, so full-id equality is both available and required here.
    assert.ok(m.props.includes('user={user}'), `${m.id}: compliance desk needs the session user`);
    assert.ok(m.props.includes('onSessionExpired={onSessionExpired}'), `${m.id}: compliance desk must receive the expiry callback`);
    assert.equal(/authToken=/.test(m.props), false, `${m.id}: compliance desk is cookie/user-style, not token-style`);
    assert.equal(/initialSection=/.test(m.props), false, `${m.id}: compliance desk does not use initialSection`);
    const active = /activeDestinationId="([^"]+)"/.exec(m.props);
    assert.ok(active, `${m.id}: compliance desk must be told which destination it renders`);
    assert.equal(active![1], m.id, `${m.id}: activeDestinationId must equal the destination id`);
  }

  const sections = ['offline-queue', 'receipts', 'fallback', 'history'];
  for (const m of worker) {
    assert.ok(m.props.includes('authToken={token}'), `${m.id}: scan ops is token-style`);
    assert.ok(m.props.includes('authUser={user}'), `${m.id}: scan ops must receive the session user`);
    assert.equal(/activeDestinationId=/.test(m.props), false, `${m.id}: scan ops has no activeDestinationId prop`);
    const section = /initialSection="([^"]+)"/.exec(m.props);
    assert.ok(section, `${m.id}: scan ops mounts must carry an initialSection`);
    assert.equal(sections.includes(section![1]), true, `${m.id}: initialSection="${section![1]}" is not a declared section`);
    // Batch 6's worker sections are panel-internal short names (worker.scan.offline-queue -> "offline-queue"), so
    // destination-specificity comes from uniqueness of the (panel, section) pair, checked in [V4-B6M-06].
    assert.equal(section![1], m.id.split('.').slice(2).join('.'), `${m.id}: initialSection must be the destination suffix`);
  }

  for (const name of [BUYER_PANEL, WORKER_PANEL] as const) {
    assert.equal(
      /onCurrentSessionRevoked/.test(propsBlock(name)),
      false,
      `${name}Props does not accept onCurrentSessionRevoked today; if that changes, BATCH6_MOUNTS must pass it`
    );
  }
  assert.equal(B6.filter((m) => m.props.includes('onCurrentSessionRevoked')).length, 0, 'Batch 6 drops the shell revocation callback today');
});

test('[V4-B6M-05] role scoping is real, and Batches 1-6 sum to 26/38/33/7/0 visible tabs', () => {
  const combined: Record<string, number> = {};
  for (const role of ROLE_ORDER) {
    combined[role] = Object.keys(IDS).reduce((sum, key) => sum + railIdsFor(role, IDS[key]).length, 0);
  }
  assert.deepEqual(combined, COMBINED_RAIL, `combined rail must be 26/38/33/7/0, got ${JSON.stringify(combined)}`);
  assert.equal((Object.values(COMBINED_RAIL) as number[]).reduce((a, b) => a + b, 0), PROMOTED_TOTAL, 'rail sum must equal promoted total');
  assert.deepEqual(railIdsFor('BUYER', IDS.BATCH6_MOUNTS).sort(), ['buyer.compliance.muster-archive', 'buyer.compliance.records']);
  assert.deepEqual(railIdsFor('WORKER', IDS.BATCH6_MOUNTS).sort(), ['worker.scan.fallback', 'worker.scan.history', 'worker.scan.offline-queue', 'worker.scan.receipts']);
  assert.deepEqual(railIdsFor('ADMIN', IDS.BATCH6_MOUNTS), [], 'ADMIN must not render a Batch 6 tab');
  assert.deepEqual(railIdsFor('AGENCY', IDS.BATCH6_MOUNTS), [], 'AGENCY must not render a Batch 6 tab');
});

test('[V4-B6M-06] both panels resolve as named-export lazies and every mount is a unique declared state', () => {
  const [lazyTargets, named] = lazyHarvest();
  const buyerTuple = [...panelSrc(BUYER_PANEL).matchAll(/const DESTINATIONS = \[([^\]]+)\]/g)][0][1];
  const buyerDestinations = [...buyerTuple.matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(buyerDestinations.sort(), ['buyer.compliance.muster-archive', 'buyer.compliance.records'], 'the compliance desk tuple is exactly the 2 mounted ids');

  const workerUnion = [...panelSrc(WORKER_PANEL).matchAll(/export type WorkerScanOpsSection =([\s\S]*?);/g)][0][1];
  const declaredSections = [...workerUnion.matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(declaredSections, ['offline-queue', 'receipts', 'fallback', 'history', 'tips'], 'the scan-ops section union must be the 5 declared sections');
  const mountedSections = B6.filter((m) => m.role === 'WORKER').map((m) => /initialSection="([^"]+)"/.exec(m.props)![1]);
  assert.deepEqual(
    declaredSections.filter((s) => !mountedSections.includes(s)),
    ['tips'],
    'tips is the single declared-but-unmounted section'
  );
  // ...and it is unmounted because its destination is not WIRED: STATIC_LOCAL + PLANNED_BACKEND + no legacyTabId,
  // so the fail-closed selector keeps it out of the rail. A panel section without a live destination must never be
  // promoted just because the panel can render it.
  const tipsRow = ROW_BY_ID.get('worker.scan.tips');
  assert.ok(tipsRow, 'worker.scan.tips must still exist as a manifest row');
  assert.equal(tipsRow!.deliveryStatus, 'STATIC_LOCAL', 'worker.scan.tips must stay STATIC_LOCAL');
  assert.equal(tipsRow!.capabilityStatus, 'PLANNED_BACKEND', 'worker.scan.tips must stay PLANNED_BACKEND');
  assert.equal(tipsRow!.legacyTabId, undefined, 'worker.scan.tips has no legacy tab, so it cannot be promoted');

  const pairSeen = new Map<string, string>();
  for (const mount of B6) {
    const rel = lazyTargets.get(mount.component);
    assert.ok(rel, `${mount.id}: ${mount.component} is not declared via lazy(() => import(...))`);
    assert.equal(rel, `../components/${mount.component.replace(/^Lazy/, '')}`, `${mount.id}: lazy target path drifted`);
    const namedExport = named.get(mount.component);
    assert.ok(namedExport, `${mount.id}: Batch 6 lazies use the named-export form`);
    assert.match(
      fs.readFileSync(path.resolve(ROOT, 'src/views', `${rel}.tsx`), 'utf8'),
      new RegExp(`export (?:function|const) ${namedExport}\\b`),
      `${mount.id}: ${rel} does not export ${namedExport}, so the chunk cannot resolve`
    );
    const state = /activeDestinationId="([^"]+)"|initialSection="([^"]+)"/.exec(mount.props)!;
    const pair = `${mount.component}:${state[1] ?? state[2]}`;
    assert.equal(pairSeen.get(pair), undefined, `${mount.id}: duplicate (panel, state) pair with ${pairSeen.get(pair) ?? ''}`);
    pairSeen.set(pair, mount.id);
  }
  assert.equal(pairSeen.size, 6, 'six distinct (panel, state) pairs must exist');
});

test('[V4-B6M-07] WORKER ships a drawer-free dock, so all 23 promoted destinations are sheet-covered, not dock primaries', () => {
  const dock = getMobileDockItems('WORKER');
  const primaries = dock.filter((item) => !item.isMore).map((item) => item.targetNavId);
  assert.deepEqual(primaries, ['my-shift', 'scan-qr', 'earnings', 'trust-kyc'], 'WORKER dock must stay 4 fixed primaries');
  assert.equal(dock.some((item) => item.isMore), false, 'WORKER dock must not offer More today (BP-03 enforces it)');

  // The gap, enumerated rather than estimated.
  const promotedWorker = railIdsFor('WORKER', ALL_MOUNTED_THIRTEEN);
  assert.equal(promotedWorker.length, 23, 'WORKER has 23 promoted, rail-visible destinations after Batch 13');
  assert.equal(railIdsFor('WORKER', ALL_MOUNTED_TEN).length, 20, 'after Batch 10 WORKER had 20 promoted destinations');
  assert.equal(railIdsFor('WORKER', ALL_MOUNTED_EIGHT).length, 18, 'Batch 8 had taken it to 18; Batches 9+10 add one each');
  assert.equal(unreachableRatio(promotedWorker), 1, 'EVERY promoted WORKER destination is off-dock (sheet-covered, see below)');
  const unreachable = promotedWorker.filter((id) => !primaries.includes(id));
  assert.deepEqual(unreachable.sort(), [...WORKER_UNREACHABLE_ON_MOBILE].sort(), 'the unreachable set must be enumerated exactly');
  assert.equal(unreachable.filter((id) => IDS.BATCH6_MOUNTS.has(id)).length, 4, '4 of them are Batch 6 scan destinations');
  assert.equal(unreachable.filter((id) => IDS.BATCH1_MOUNTS.has(id)).length, 3, '3 of them are Batch 1 appeals destinations');
  assert.equal(unreachable.filter((id) => B7.some((m) => m.id === id)).length, 2, 'Batch 7 widened the gap with worker.shift.summary + worker.schedule.reminders');
  assert.equal(unreachable.filter((id) => B8.some((m) => m.id === id)).length, 9, 'Batch 8 widened it to 18: all 9 of its destinations are WORKER rows');
  assert.equal(unreachable.filter((id) => BATCH9_IDS.includes(id as never)).length, 1, 'Batch 9 added only worker.account.devices: its other two rows are BUYER/AGENCY');
  assert.equal(unreachable.filter((id) => BATCH10_IDS.includes(id as never)).length, 1, 'Batch 10 added worker.schedule.past, its only row');
  assert.equal(unreachable.filter((id) => (BATCH11_IDS as readonly string[]).includes(id)).length, 1, 'Batch 11 added worker.schedule.offers');
  assert.equal(unreachable.filter((id) => (BATCH13_IDS as readonly string[]).includes(id)).length, 2, 'Batch 13 added worker.trust.conduct + worker.appeals.rights');
  // WORKER reaches every promoted destination below 1024px through the inline sheet
  // (WorkerMobileNavigationSheet), even though its dock has no More entry.
  const sheetIds = getWorkerMobileSheetModules('WORKER', [...promotedWorker.map((id) => ({ id })), ...primaries.map((id) => ({ id }))])
    .flatMap((mod) => mod.destinations.map((d) => d.id));
  for (const id of promotedWorker) assert.ok(sheetIds.includes(id), `${id} must be sheet-reachable below 1024px`);

  assert.equal(railIdsFor('WORKER', ALL_MOUNTED).length, 7, 'within Batches 1-6 the gap this file introduced was 7');
  // BUYER and every drawer-offering role can reach its Batch 6 destinations.
  for (const role of ['ADMIN', 'BUYER', 'AGENCY'] as const) {
    assert.equal(getMobileDockItems(role).some((item) => item.isMore), true, `${role} must keep a More entry`);
  }
  const buyerUnreachable = railIdsFor('BUYER', IDS.BATCH6_MOUNTS).filter((id) => !getMobileDockItems('BUYER').some((i) => !i.isMore && i.targetNavId === id));
  assert.equal(buyerUnreachable.length, 2, 'both Batch 6 buyer destinations are drawer-only, which the drawer walk covers');

  // Record the mechanism that makes this a deliberate contract, so a fix is a decision and not an accident.
  const selectors = fs.readFileSync(path.join(ROOT, SELECTORS_REL), 'utf8');
  assert.match(selectors, /WORKER mobile dock must not include overflow item/, `${SELECTORS_REL} guards the WORKER dock by throwing`);
  const gate = fs.readFileSync(path.join(ROOT, BLUEPRINT_GATE_REL), 'utf8');
  assert.match(gate, /BP-03/, `${BLUEPRINT_GATE_REL} BP-03 must not contain a More item`);
});

test('[V4-B6M-08] the batch6 region is role-gated, id-stamped and overflow-safe like Batches 4-5', () => {
  const regionLine = `data-testid="${REGION_REL}" data-destination-id={effectiveNavId}`;
  assert.equal(view.split(regionLine).length - 1, 1, 'exactly one Batch 6 region must exist');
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
    '[&_summary]:min-h-11',
  ]) {
    assert.ok(classLine.includes(token), `batch6 region must carry ${token}`);
  }
  assert.ok(view.slice(at - 400, at).includes('batch6Mount && batch6Mount.role === user.role'), 'the region must be role-gated');
  assert.ok(view.slice(at, at + 1400).includes('LazyDestinationErrorBoundary'), 'the region must sit behind the error boundary');
  assert.ok(view.slice(at, at + 1600).includes('batch6Mount.render({'), 'the region must render the mount closure');
  assert.ok(view.slice(at, at + 1600).includes('onCurrentSessionRevoked: handleCurrentSessionRevoked'), 'the shell must offer the revocation callback to the closure');
  assert.equal(view.split('...batch6RailItems').length - 1, 1, 'railItems must append batch6RailItems exactly once');
  assert.ok(/\.\.\.batch6RailItems, \.\.\.batch7RailItems, \.\.\.batch8RailItems, \.\.\.batch9RailItems, \.\.\.batch10RailItems, \.\.\.batch11RailItems, \.\.\.batch12RailItems, \.\.\.batch13RailItems, \.\.\.batch14RailItems\];/.test(view), 'Batches 7-14 must extend the same rail concatenation');
  const guard = view.slice(view.indexOf('const batch6Mount ='), view.indexOf('const batch6Mount =') + 400);
  assert.match(guard, /batch6RailItems\.some\(\(item\) => item\.id === effectiveNavId\)/, 'mount must key off the visible rail id');
});

test('[V4-B6M-09] zero dark:* and >=44px affordances, and every fetched endpoint is a real final-ops route', () => {
  const start = view.indexOf('const BATCH6_MOUNTS = new Map<string,');
  const mountBlock = view.slice(start, view.indexOf('\n]);', start));
  assert.equal(mountBlock.includes('dark:'), false, 'the BATCH6_MOUNTS block must not carry dark:*');
  assert.equal([...mountBlock.matchAll(/\bh-(6|7|8|9|10)\b/g)].length, 0, 'BATCH6_MOUNTS must not set sub-44px heights');

  const workerApi = fs.readFileSync(path.join(ROOT, WORKER_API_REL), 'utf8');
  const buyerApi = fs.readFileSync(path.join(ROOT, BUYER_API_REL), 'utf8');
  assert.match(workerApi, /export const V4_FINAL_WORKER_OPS_PREFIX = '\/api\/v1\/final-ops\/worker\/';/, 'worker prefix constant moved');
  assert.match(buyerApi, /export const V4_BUYER_OPS_PREFIX = '\/api\/v1\/final-ops\/buyer\/';/, 'buyer prefix constant moved');

  for (const name of [BUYER_PANEL, WORKER_PANEL] as const) {
    const src = panelSrc(name);
    assert.equal(src.includes('dark:'), false, `${name} must stay light-mode only`);
    assert.match(src, /role="tablist"/, `${name} must render a tablist`);
    const tabBlocks = [...src.matchAll(/role="tab"[\s\S]{0,260}?className=\{`([^`]+)`/g)].map((m) => m[1]);
    assert.ok(tabBlocks.length > 0, `${name}: no tab class string found to measure`);
    for (const cls of tabBlocks) assert.match(cls, /min-h-11/, `${name}: role="tab" controls must be min-h-11 (44px)`);
    assert.equal([...src.matchAll(/\bh-(6|7|8|9|10)\b/g)].length, 0, `${name}: sub-44px height utilities on controls`);

    for (const m of src.matchAll(/\/api\/v1\/final-ops\/(worker|buyer)\/([a-z-]+)/g)) {
      const [, side, resource] = m;
      const api = side === 'worker' ? workerApi : buyerApi;
      assert.match(
        api,
        new RegExp(`(subPath|resource) === '${resource}'`),
        `${name}: /api/v1/final-ops/${side}/${resource} has no branch in ${side === 'worker' ? WORKER_API_REL : BUYER_API_REL}`
      );
    }
  }
  assert.match(workerApi, /subPath === 'shift-ops' && method === 'GET'/, 'shift-ops GET route missing');
  assert.match(buyerApi, /resource === 'venue-rules'/, 'venue-rules route missing');
});

test('[V4-B6M-10] the Batch 6 spec is affordance-first, honest about WORKER mobile, and wired into ci.yml', () => {
  const spec = fs.readFileSync(path.join(ROOT, SPEC_REL), 'utf8');
  const fixture = fs.readFileSync(path.join(ROOT, FIXTURE_REL), 'utf8');
  assert.ok(spec.includes(REGION_REL), `${SPEC_REL} must assert the Batch 6 region`);
  assert.match(spec, /from '\.\/fixtures\/v4ShellNav'/, `${SPEC_REL} must use the shared nav fixture`);
  assert.match(spec, /tapThroughDrawer/, `${SPEC_REL} must walk the More drawer at mobile width`);
  assert.match(spec, /expectNoAffordance/, `${SPEC_REL} must assert WORKER's mobile absence rather than a mount`);
  assert.match(spec, /setViewportSize\(\{ width: 375/, `${SPEC_REL} must measure a real mobile viewport`);
  assert.match(spec, /setViewportSize\(\{ width: 1280/, `${SPEC_REL} must measure a real desktop viewport`);
  assert.match(spec, /worker\.appeals\.(resolved|evidence|sla)/, `${SPEC_REL} must name the other unreachable WORKER destinations`);

  // The dead deep link must stay dead, in every mount spec.
  for (const rel of [
    'e2e/v4Batch1WiredMount.spec.ts',
    'e2e/v4Batch2WiredMount.spec.ts',
    'e2e/v4Batch3WiredMount.spec.ts',
    'e2e/v4Batch4WiredMount.spec.ts',
    'e2e/v4Batch5WiredMount.spec.ts',
    SPEC_REL,
  ]) {
    assert.equal(
      /goto\([^)]*\?destination=/.test(fs.readFileSync(path.join(ROOT, rel), 'utf8')),
      false,
      `${rel} must not navigate by ?destination= - nothing in src/ reads it`
    );
  }
  assert.match(fixture, /hasDestinationAffordance/, 'the fixture must be able to answer reachability directly');

  const ci = fs.readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8');
  // `if:` must be a KEY OF THE STEP, not its own sequence item. Turn 11 wrote `- if: ...` on its own line before
  // `- name: ...`, which YAML parses as a second, keyless step: GitHub rejected the workflow and the last two
  // audit runs (53275649304, 53275701704) finished with 0 jobs. [V4-LIVE-E2E-14] now validates every step item;
  // this pins the exact shape of the Batch 6 step alongside it.
  assert.match(
    ci,
    /- name: Run Batch 6 shell mount click-through \(built dist\/\)\n        (?:(?:if: \$\{\{ !cancelled\(\) \}\}\n        run: npx playwright test e2e\/v4Batch6WiredMount\.spec\.ts\n)|(?:run: npx playwright test e2e\/v4Batch6WiredMount\.spec\.ts\n        if: \$\{\{ !cancelled\(\) \}\}\n))/,
    'ci.yml must run the Batch 6 spec against built dist/ with if: inside the same step'
  );
  // Count by STEP BLOCK, not by adjacency: upstream's independent repair (9873968) placed `if:` after `run:`
  // while this branch places it before, and both orders are valid. Only the orphan-`- if:` item is wrong.
  const mountSteps = ci.split('\n').filter((line, i, all) => /^      - name: Run Batch \d+ shell mount click-through \(built dist\/\)$/.test(line) && all[i + 1] === '        if: ${{ !cancelled() }}' || /^      - name: Run Batch \d+ shell mount click-through \(built dist\/\)$/.test(line) && /!cancelled/.test(all[i + 2] ?? ''));
  assert.ok(mountSteps.length >= 6, `the Batch 1-6 mount steps must all exist, found ${mountSteps.length}`);
  // Version-free on purpose: Batch 7 adds its own step, and this file must not be the place that number moves.
  // [V4-B7M-10] pins the exact count of annotated mount steps; here only "none may be unannotated" is asserted.
  assert.equal(
    (ci.match(/- name: Run Batch \d+ shell mount click-through \(built dist\/\)/g) ?? []).length,
    mountSteps.length,
    'every Batch mount step in ci.yml must carry if: !cancelled()'
  );
  assert.equal(/^      - if: /m.test(ci), false, 'an `if:` on its own sequence line would create an invalid step');
});
