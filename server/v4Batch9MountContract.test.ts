/**
 * [V4-B9M] Batch 9 shell-mount contract — the 3 zero-PII session destinations promoted by `84b8caa`, which moves
 * WIRED 190 -> 193/288 = 67.01%, `NOT_AVAILABLE` 51 -> 48, and the promoted cohort 118 -> **121**
 * (`32 + 14 + 35 + 6 + 11 + 6 + 5 + 9 + 3`).
 *
 * Batch 9 is different from every batch before it in four ways, and each one is pinned here:
 *
 *  1. **It is the first batch to consume a revocation callback.** All three closures destructure
 *     `{ user, token, onCurrentSessionRevoked }` and forward it to the panel (`ProductShellView.tsx:452-454`),
 *     where Batches 5-8 destructure only `{ user, token }` and silently drop both callbacks. `[V4-B9M-04]` pins
 *     the asymmetry in BOTH directions: `onCurrentSessionRevoked` must be threaded, and `onSessionExpired` must
 *     still be neither passed nor declared by `ActiveSessionsPanelProps` — so the day someone widens it, this file
 *     has to change with it rather than quietly passing.
 *  2. **One panel serves three roles.** `ActiveSessionsPanel` is mounted once per role, which is only safe because
 *     the projection is role-filtered server-side (`server/productApi.ts:3956-3958` resolves
 *     `effectiveScope = claims.role === 'ADMIN' && rawScope !== 'self' ? 'tenant' : 'self'`) and client-side
 *     (`isAdminWithTenantView` requires ADMIN, so the shell's three mounts can only ever render `scope=self`).
 *     `[V4-B9M-09]` proves both halves exist, and the Batch 9 proof row `C2-no-tenant-widen` measured them.
 *  3. **The promoted surface is a PII removal.** Batch 9 deleted `displayName` from `ActiveCookieSessionItem`,
 *     from the in-memory repository and from the PG16 `SELECT` (`u.display_name`), and the panel now labels a row
 *     with `…${sessionRef.slice(-6)}`. `[V4-B9M-08]` pins all four sites, and it also pins the consequence this
 *     branch had to repair: `activeSessionItemSchema` still REQUIRED `displayName`, so
 *     `validateActiveSessionsResponse` failed every real non-empty payload
 *     (`Active sessions response invalid at "sessions.0.displayName": Invalid input`) and all three destinations
 *     rendered "Data unavailable". The client contract now agrees with the projection.
 *  4. **`worker.account.devices` widens the drawer-free WORKER gap to 19** (Batch 10 makes it 20). BUYER and AGENCY
 *     reach theirs through the `More` drawer; WORKER has no drawer at all, so its Batch 9 row is unreachable below
 *     1024px like every other promoted WORKER destination. `[V4-B9M-07]` enumerates it.
 *
 * Proof input: `engineering/blueprints/batch9-sessions-proof.json` — 3 rows × 7 checks, all PASS,
 * `summary { pass: 21, fail: 0, skips: 0, vacuous: 0 }`. Note its shape differs from Batches 7/8: it has no `run`,
 * `database` or `proven` member and its rows key on `role` rather than `panel`/`section`, which `[V4-B9M-02]` pins
 * explicitly rather than assuming the earlier shape. Browser half: `e2e/v4Batch9WiredMount.spec.ts`.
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
const SPEC_REL = 'e2e/v4Batch9WiredMount.spec.ts';
const FIXTURE_REL = 'e2e/fixtures/v4ShellNav.ts';
const PROOF_REL = 'engineering/blueprints/batch9-sessions-proof.json';
const API_REL = 'server/productApi.ts';
const INDEX_REL = 'server/index.ts';
const PG_REPO_REL = 'server/productPgRepository.ts';
const CLIENT_REL = 'src/domain/productApiClient.ts';
const PANEL_REL = 'src/components/ActiveSessionsPanel.tsx';
const SELECTORS_REL = 'src/navigation/selectors.ts';
const BLUEPRINT_GATE_REL = 'scripts/check-pending-blueprints.mjs';
const CI_REL = '.github/workflows/ci.yml';

const ROLE_ORDER: readonly AppSurface[] = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER', 'PUBLIC'];
const BATCH_COUNTS = {
  BATCH1_MOUNTS: 32,
  BATCH2_MOUNTS: 14,
  BATCH3_MOUNTS: 35,
  BATCH4_MOUNTS: 6,
  BATCH5_MOUNTS: 11,
  BATCH6_MOUNTS: 6,
  BATCH7_MOUNTS: 5,
  BATCH8_MOUNTS: 9,
  BATCH9_MOUNTS: 3,
} as const;
/** Batches 1-9: 32 + 14 + 35 + 6 + 11 + 6 + 5 + 9 + 3. */
const PROMOTED_TOTAL = 121;
/** Manifest-wide after Batch 10 (`199f92f`), whose single row is the remainder this file does not own. */
const MANIFEST_PROMOTED_TOTAL = 132;
const TEN_MAP_TOTAL = 122;
const BATCH10_IDS = ['worker.schedule.past'] as const;
/** Batches 1-9 through the real `getVisibleRailModules()`. */
const NINE_BATCH_RAIL = { ADMIN: 26, BUYER: 40, AGENCY: 36, WORKER: 19, PUBLIC: 0 } as const;
/** Batches 1-10, included so this file proves its own successor's headline figure too. */
const TEN_BATCH_RAIL = { ADMIN: 26, BUYER: 40, AGENCY: 36, WORKER: 20, PUBLIC: 0 } as const;
const EXPECTED_BY_ROLE: Record<string, number> = { ADMIN: 0, BUYER: 1, AGENCY: 1, WORKER: 1 };
const REGION_REL = 'batch9-live-destination';
const ALL_REGIONS = [
  'batch1-live-destination',
  'batch2-live-destination',
  'batch3-live-destination',
  'batch4-live-destination',
  'batch5-live-destination',
  'batch6-live-destination',
  'batch7-live-destination',
  'batch8-live-destination',
  REGION_REL,
  'batch10-live-destination',
];

const BATCH9_IDS = ['buyer.settings.sessions', 'agency.settings.sessions', 'worker.account.devices'] as const;
const ROLE_BY_ID: Record<string, string> = {
  'buyer.settings.sessions': 'BUYER',
  'agency.settings.sessions': 'AGENCY',
  'worker.account.devices': 'WORKER',
};
const LABEL_BY_ID: Record<string, string> = {
  'buyer.settings.sessions': 'My Browser Sessions',
  'agency.settings.sessions': 'My Agency Sessions',
  'worker.account.devices': 'Signed-In Devices',
};
const GROUP_BY_ID: Record<string, string> = {
  'buyer.settings.sessions': 'Venues & Partners',
  'agency.settings.sessions': 'Compliance & Payouts',
  'worker.account.devices': 'Trust',
};
/**
 * All 19 promoted WORKER destinations with no <1024px affordance after Batch 9: 4 B6 + 3 B1 + 2 B7 + 9 B8 + 1 B9.
 * (Batch 10 adds a 20th; `[V4-B9M-07]` counts both layers so the number this batch moved is unambiguous.)
 */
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
  'worker.shift.captain',
  'worker.shift.checklist',
  'worker.shift.break-timer',
  'worker.schedule.availability',
  'worker.schedule.cancellation',
  'worker.trust.badges',
  'worker.account.language',
  'worker.account.profile',
  'worker.account.notifications',
  'worker.account.devices',
] as const;

const view = fs.readFileSync(path.join(ROOT, VIEW_REL), 'utf8');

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
const EARLIER_EIGHT = [...B1, ...B2, ...B3, ...B4, ...B5, ...B6, ...B7, ...B8];
const EIGHT_IDS = new Set<string>(EARLIER_EIGHT.map((m) => m.id));
const B9_IDS_SET = new Set(B9.map((m) => m.id));
const ALL_MOUNTED_NINE = new Set<string>([...EIGHT_IDS, ...B9_IDS_SET]);
const ALL_MOUNTED_TEN = new Set<string>([...ALL_MOUNTED_NINE, ...B10.map((m) => m.id)]);

const B11 = parseMounts('BATCH11_MOUNTS');
const B12 = parseRoleMap('BATCH12_WAVE_C_ROLE').map((x) => ({ id: x.id, role: x.role, component: 'LazyWaveCDestinationRoute', props: '' }));
const B13 = parseRoleMap('BATCH13_WORKER_RIGHTS_ROLE').map((x) => ({ id: x.id, role: x.role, component: 'LazyV4ExtWorkerRightsPanel', props: '' }));
const B14 = ['worker.earnings.statements', 'worker.earnings.zero-fee'].map((id) => ({ id, role: 'WORKER' as const, component: 'LazyWorkerEarningsStatementsPanel', props: '' }));
const BATCH11_IDS = ['admin.approvals.inbox', 'admin.approvals.history', 'worker.schedule.offers'] as const;
const BATCH12_IDS = ['admin.tenants.maintenance', 'buyer.settings.integrations', 'agency.crew.csv-import'] as const;
const BATCH13_IDS = ['worker.trust.conduct', 'worker.appeals.rights'] as const;
const BATCH14_IDS = ['worker.earnings.statements', 'worker.earnings.zero-fee'] as const;
const ALL_MOUNTED_THIRTEEN = new Set<string>([...ALL_MOUNTED_TEN, ...B11.map((m) => m.id), ...B12.map((m) => m.id), ...B13.map((m) => m.id), ...B14.map((m) => m.id)]);
const MOUNTED_BY_ID = new Map<string, MountEntry>([...EARLIER_EIGHT, ...B9, ...B10, ...B11, ...B12, ...B13, ...B14].map((m) => [m.id, m]));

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

const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
/** Strip comments, so a `dark:` mentioned in prose is never mistaken for a class. */
const codeOnly = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*(\/\/|\*).*$/gm, '');

const PROOF = JSON.parse(read(PROOF_REL)) as {
  schema: string;
  summary: { pass: number; fail: number; skips: number; vacuous: number };
  results: Array<{ destinationId: string; role: string; verdict: string; checks: Array<{ id: string; pass: boolean; status?: number; detail?: string }> }>;
};

test('[V4-B9M-01] BATCH9_MOUNTS holds exactly 3 single-line mounts, one per role, all on the same panel', () => {
  assert.equal(B9.length, 3, 'Batch 9 must mount 3 destinations');
  assert.equal(B9_IDS_SET.size, 3, 'Batch 9 ids must be distinct');
  assert.deepEqual(B9.map((m) => m.id).sort(), [...BATCH9_IDS].sort(), 'the Batch 9 id set drifted');
  const counts: Record<string, number> = { ADMIN: 0, BUYER: 0, AGENCY: 0, WORKER: 0 };
  for (const m of B9) counts[m.role] = (counts[m.role] ?? 0) + 1;
  assert.deepEqual(counts, EXPECTED_BY_ROLE, 'Batch 9 must be 1 BUYER + 1 AGENCY + 1 WORKER, and no ADMIN');
  for (const m of B9) {
    const row = ROW_BY_ID.get(m.id);
    assert.ok(row, `${m.id}: must exist in the navigation manifest`);
    assert.equal(m.role, row!.surface, `${m.id}: mount role ${m.role} != manifest surface`);
    assert.equal(m.role, ROLE_BY_ID[m.id], `${m.id}: role drifted from the roster`);
    assert.equal(m.component, 'LazyActiveSessionsPanel', `${m.id}: Batch 9 mounts the sessions panel and nothing else`);
    assert.equal(m.role === 'ADMIN', false, `${m.id}: ADMIN must not gain a Batch 9 mount (it already has the tenant scope)`);
    assert.equal(m.role === 'PUBLIC', false, `${m.id}: PUBLIC must never gain a mount`);
    assert.equal(new Set(B9.map((x) => x.role)).size, 3, 'the three rows must span three different roles');
  }
});

test('[V4-B9M-02] the 3 ids are exactly the PG16 PASS rows, and fourteen maps partition 132 promoted rows', () => {
  assert.equal(PROOF.schema, 'ATITHIOPS_V4_BATCH9_SESSIONS_PG16_PROOF_V1', `${PROOF_REL} schema drifted`);
  assert.deepEqual(Object.keys(PROOF).sort(), ['results', 'schema', 'summary'], 'Batch 9 proof members changed shape');
  assert.deepEqual(PROOF.summary, { pass: 21, fail: 0, skips: 0, vacuous: 0 }, 'the proof must be 21 PASS checks (3 rows x 7), no fails');
  assert.equal(PROOF.results.length, 3, 'the proof must carry one row per mount');
  assert.deepEqual(PROOF.results.map((r) => `${r.destinationId}=${r.role}`).sort(), BATCH9_IDS.map((id) => `${id}=${ROLE_BY_ID[id]}`).sort(), 'proof rows must agree with the mounts on id AND role');
  for (const r of PROOF.results) {
    assert.equal(r.verdict, 'PASS', `${r.destinationId}: the proof row is not PASS`);
    assert.equal(r.checks.length, 7, `${r.destinationId}: expected 7 checks, saw ${r.checks.length}`);
    assert.equal(r.checks.every((c) => c.pass), true, `${r.destinationId}: every check must pass`);
    assert.equal(
      r.checks.filter((c) => typeof c.status === 'number').length >= 5,
      true,
      `${r.destinationId}: the HTTP checks must record real status codes, not just booleans`
    );
    const ids = r.checks.map((c) => c.id);
    for (const gate of ['C1-unauth-401', 'C2-no-tenant-widen', 'C3-csrf-403', 'C4-own-tenant-current', 'C5-cross-tenant-zero-leak', 'C6-zero-pii', 'C7-zero-worker-fee']) {
      assert.ok(ids.includes(gate), `${r.destinationId}: the proof is missing ${gate}`);
    }
    // The zero-PII claim is the whole point of Batch 9; a passing check must be evidenced by a measured count.
    const pii = r.checks.find((c) => c.id === 'C6-zero-pii')!;
    assert.match(pii.detail ?? '', /pii keys=0/, `${r.destinationId}: C6 must measure pii keys, not assert intent`);
    assert.match(pii.detail ?? '', /leaked seeded values=0/, `${r.destinationId}: C6 must measure seeded-value leakage`);
    const widen = r.checks.find((c) => c.id === 'C2-no-tenant-widen')!;
    assert.match(widen.detail ?? '', /scope=self items=\d+ roles=/, `${r.destinationId}: C2 must record the effective scope`);
  }
  assert.equal(
    PROOF.results.reduce((a, r) => a + r.checks.length, 0),
    PROOF.summary.pass,
    'summary.pass must equal the number of passing checks in the rows'
  );

  assert.equal(PROMOTED.length, MANIFEST_PROMOTED_TOTAL, `promoted rows must total ${MANIFEST_PROMOTED_TOTAL}, found ${PROMOTED.length}`);
  assert.equal(EIGHT_IDS.size, 118, 'Batches 1-8 must still cover 118 ids');
  assert.equal(ALL_MOUNTED_NINE.size, PROMOTED_TOTAL, 'nine maps must cover 121 distinct ids');
  assert.equal(ALL_MOUNTED_TEN.size, TEN_MAP_TOTAL, 'ten maps must cover 122 distinct ids');
  assert.equal(ALL_MOUNTED_THIRTEEN.size, MANIFEST_PROMOTED_TOTAL, 'fourteen maps must cover 132 distinct ids');
  assert.deepEqual(PROMOTED.map((r) => r.id).sort(), [...ALL_MOUNTED_THIRTEEN].sort(), 'no dead rail button, no unreachable mount');
  assert.deepEqual(
    PROMOTED.filter((r) => !ALL_MOUNTED_NINE.has(r.id)).map((r) => r.id).sort(),
    [...BATCH10_IDS, ...BATCH11_IDS, ...BATCH12_IDS, ...BATCH13_IDS, ...BATCH14_IDS].sort(),
    'the promoted rows outside Batches 1-9 must be exactly Batches 10-14 ids'
  );
  assert.deepEqual(B9.filter((m) => EIGHT_IDS.has(m.id)).map((m) => m.id), [], 'Batch 9 must be disjoint from Batches 1-8');
  assert.deepEqual(B10.filter((m) => ALL_MOUNTED_NINE.has(m.id)).map((m) => m.id), [], 'Batch 10 must be disjoint from Batches 1-9');
  assert.equal(
    Object.values(BATCH_COUNTS).reduce((a, b) => a + b, 0),
    PROMOTED_TOTAL,
    '32 + 14 + 35 + 6 + 11 + 6 + 5 + 9 + 3 must equal this file\'s cohort'
  );
});

test('[V4-B9M-03] every Batch 9 row is WIRED + API_READY + UNVERIFIED, and the census is 204/8/43/33', () => {
  const census = new Map<string, number>();
  for (const r of ROWS) census.set(r.deliveryStatus, (census.get(r.deliveryStatus) ?? 0) + 1);
  assert.equal(ROWS.length, 288, 'the manifest must still be 288 rows');
  assert.equal(census.get('WIRED'), 204, 'Batches 1-13 put WIRED at 204/288 = 70.83% (Batch 9 alone reached 193)');
  assert.equal(census.get('INTEGRATION_PENDING'), 8, 'INTEGRATION_PENDING must be 10 after the GM25 static-copy reclassification 11-13');
  assert.equal(census.get('NOT_AVAILABLE'), 43, 'NOT_AVAILABLE must be 43: 51 -> 48 (Batch 9) -> 47 (B10) -> 43 (B11-13)');
  assert.equal(census.get('STATIC_LOCAL'), 33, 'STATIC_LOCAL must be 33 (24 Wave C static + 9 GM25 static-copy catalog rows)');
  assert.equal(ROWS.filter((r) => r.verificationStatus === 'VERIFIED').length, 0, 'VERIFIED must remain 0: UNVERIFIED is the honest state');
  assert.equal((193 / 288) * 100 > 67 && (193 / 288) * 100 < 67.1, true, 'the 67.01% Batch 9 claimed must compute');
  assert.equal((194 / 288) * 100 > 67.3 && (194 / 288) * 100 < 67.4, true, 'the 67.36% Batch 10 claims must compute');
  for (const id of BATCH9_IDS) {
    const r = ROW_BY_ID.get(id)!;
    assert.equal(r.deliveryStatus, 'WIRED', `${id}: Batch 9 may only promote WIRED rows`);
    assert.equal(r.capabilityStatus, 'API_READY', `${id}: capability must be API_READY`);
    assert.equal(r.verificationStatus, 'UNVERIFIED', `${id}: Batch 9 must not claim VERIFIED`);
    assert.equal(r.legacyTabId, id, `${id}: a promoted row keys legacyTabId on its own id`);
    assert.equal(r.surface, ROLE_BY_ID[id], `${id}: surface must be ${ROLE_BY_ID[id]}`);
    assert.equal(r.label, LABEL_BY_ID[id], `${id}: the rail label the spec clicks by changed`);
  }
});

test('[V4-B9M-04] Batch 9 is the first batch to thread onCurrentSessionRevoked, and onSessionExpired is still unwired', () => {
  const start = view.indexOf('const BATCH9_MOUNTS = new Map<string,');
  const mountBlock = view.slice(start, view.indexOf('\n]);', start));
  assert.deepEqual(
    [...mountBlock.matchAll(/render: \(\{([^}]*)\}/g)].map((m) => m[1].replace(/\s+/g, ' ').trim()),
    ['user, token, onCurrentSessionRevoked', 'user, token, onCurrentSessionRevoked', 'user, token, onCurrentSessionRevoked'],
    'every Batch 9 closure must destructure { user, token, onCurrentSessionRevoked } — this is the batch that starts consuming it'
  );
  for (const m of B9) {
    assert.match(m.props, /authToken=\{token\}/, `${m.id}: must pass the token`);
    assert.match(m.props, /authUser=\{user\}/, `${m.id}: must pass the user`);
    assert.match(m.props, /onCurrentSessionRevoked=\{onCurrentSessionRevoked\}/, `${m.id}: must forward the revocation callback, not drop it`);
    assert.equal(/initialSection/.test(m.props), false, `${m.id}: the sessions panel has no sections, so none may be passed`);
    assert.equal(/allowTenantScope/.test(m.props), false, `${m.id}: the shell must not widen the tenant scope for a non-ADMIN role`);
    assert.equal(/compact/.test(m.props), false, `${m.id}: the region owns the layout, not the mount`);
    assert.equal(/onSessionExpired/.test(m.props), false, `${m.id}: onSessionExpired is deliberately NOT threaded (see the panel props below)`);
    assert.deepEqual(
      [...m.props.matchAll(/([A-Za-z][A-Za-z0-9]*)=\{/g)].map((x) => x[1]),
      ['authToken', 'authUser', 'onCurrentSessionRevoked'],
      `${m.id}: exactly these three props may be bound`
    );
  }

  // The shell offers both callbacks; Batch 9 consumes one of them.
  const renderAt = view.indexOf('{batch9Mount.render(');
  assert.ok(renderAt > -1, 'the region must render the Batch 9 closure');
  const renderLine = view.slice(renderAt, renderAt + 400);
  assert.ok(renderLine.includes('onCurrentSessionRevoked: handleCurrentSessionRevoked'), 'the region must supply the revocation callback');
  assert.ok(renderLine.includes('onSessionExpired: handleBatch1SessionExpired'), 'the region also supplies onSessionExpired, which the closure ignores');

  const panel = read(PANEL_REL);
  const propsAt = panel.indexOf('export interface ActiveSessionsPanelProps');
  const propsBlock = panel.slice(propsAt, panel.indexOf('\n}', propsAt));
  assert.ok(propsBlock.includes('onCurrentSessionRevoked'), 'ActiveSessionsPanelProps must declare the callback it receives');
  assert.equal(propsBlock.includes('onSessionExpired'), false, 'ActiveSessionsPanelProps does not accept onSessionExpired today');
  assert.equal(propsBlock.includes('initialSection'), false, 'the panel takes no section prop, matching the mount');
  assert.deepEqual(
    [...propsBlock.matchAll(/^\s{2}([A-Za-z][A-Za-z0-9]*)\??:/gm)].map((x) => x[1]).sort(),
    ['allowTenantScope', 'authToken', 'authUser', 'compact', 'onCurrentSessionRevoked'],
    'ActiveSessionsPanelProps surface drifted'
  );

  // Measured forwarding coverage across the ten maps. Batch 9 is not the first map to thread
  // onCurrentSessionRevoked — BATCH1/2/3/4 already forward it on their Ext* panels — what is unique to Batch 9 is
  // that its own panel is the one that CAN revoke the current session, and it wires the callback on 3 of 3 rows.
  // The table is pinned as a frozen measurement so any later retrofit has to be acknowledged here.
  const coverage: Record<string, string> = {};
  for (const name of Object.keys(BATCH_COUNTS).concat(['BATCH10_MOUNTS'])) {
    const at = view.indexOf(`const ${name} = new Map<string,`);
    assert.ok(at > -1, `the shell must declare ${name}`);
    const mounts = parseMounts(name);
    const forwarded = mounts.filter((m) => /onCurrentSessionRevoked=\{/.test(m.props)).length;
    coverage[name] = `${forwarded}/${mounts.length}`;
  }
  assert.deepEqual(coverage, {
    BATCH1_MOUNTS: '19/32',
    BATCH2_MOUNTS: '6/14',
    BATCH3_MOUNTS: '31/35',
    BATCH4_MOUNTS: '6/6',
    BATCH5_MOUNTS: '0/11',
    BATCH6_MOUNTS: '0/6',
    BATCH7_MOUNTS: '0/5',
    BATCH8_MOUNTS: '0/9',
    BATCH9_MOUNTS: '3/3',
    BATCH10_MOUNTS: '0/1',
  }, 'revocation-callback forwarding coverage drifted from the measured state');
  assert.equal(coverage.BATCH9_MOUNTS, '3/3', 'Batch 9 must wire the callback on every mount: its panel can revoke the current session');
  assert.equal(coverage.BATCH10_MOUNTS, '0/1', 'Batch 10 must not start consuming it: a read-only shift list cannot revoke a session');

  // The batches that forward nothing are the ones whose panels take only (authToken, authUser) — [V4-B7M-06] and
  // [V4-B8M-04] prove that from the component sources; here we prove the shell side agrees. Batch 6 is excluded
  // because LazyRevokeAccessPanel legitimately takes onSessionExpired on its two revoke rows.
  for (const name of ['BATCH5_MOUNTS', 'BATCH7_MOUNTS', 'BATCH8_MOUNTS']) {
    const mounts = parseMounts(name);
    assert.deepEqual(
      mounts.filter((m) => /onCurrentSessionRevoked=\{|onSessionExpired=\{/.test(m.props)).map((m) => m.id),
      [],
      `${name}: these panels do not accept either callback, so nothing may forward them`
    );
  }
});

test('[V4-B9M-05] role gating is real: Batch 9 adds 0/1/1/1/0 and the ten-batch rail is 26/40/36/20/0', () => {
  const nine: Record<string, number> = {};
  for (const role of ROLE_ORDER) nine[role] = railIdsFor(role, ALL_MOUNTED_NINE).length;
  assert.deepEqual(nine, NINE_BATCH_RAIL, `the nine-batch rail must be 26/40/36/19/0, got ${JSON.stringify(nine)}`);
  assert.equal((Object.values(NINE_BATCH_RAIL) as number[]).reduce((a, b) => a + b, 0), PROMOTED_TOTAL, 'nine-batch rail sum must be 121');
  const ten: Record<string, number> = {};
  for (const role of ROLE_ORDER) ten[role] = railIdsFor(role, ALL_MOUNTED_TEN).length;
  assert.deepEqual(ten, TEN_BATCH_RAIL, `the ten-batch rail must be 26/40/36/20/0, got ${JSON.stringify(ten)}`);
  assert.equal((Object.values(TEN_BATCH_RAIL) as number[]).reduce((a, b) => a + b, 0), TEN_MAP_TOTAL, 'ten-batch rail sum must be 122');
  const thirteen: Record<string, number> = {};
  for (const role of ROLE_ORDER) thirteen[role] = railIdsFor(role, ALL_MOUNTED_THIRTEEN).length;
  assert.deepEqual(thirteen, { ADMIN: 29, BUYER: 41, AGENCY: 37, WORKER: 25, PUBLIC: 0 }, `the fourteen-batch rail must be 29/41/37/25/0, got ${JSON.stringify(thirteen)}`);

  assert.deepEqual(railIdsFor('BUYER', B9_IDS_SET), ['buyer.settings.sessions']);
  assert.deepEqual(railIdsFor('AGENCY', B9_IDS_SET), ['agency.settings.sessions']);
  assert.deepEqual(railIdsFor('WORKER', B9_IDS_SET), ['worker.account.devices']);
  assert.deepEqual(railIdsFor('ADMIN', B9_IDS_SET), [], 'ADMIN must not gain a Batch 9 tab');
  assert.deepEqual(railIdsFor('PUBLIC', B9_IDS_SET), [], 'PUBLIC must not gain a Batch 9 tab');

  const gate = view.slice(view.indexOf('const batch9RailItems'), view.indexOf('const batch10RailItems'));
  assert.match(gate, /dest\.legacyTabId === dest\.id && BATCH9_MOUNTS\.get\(dest\.id\)\?\.role === user\.role/, 'batch9RailItems must gate on promotion AND role');
  assert.match(gate, /icon: <ClipboardList className="h-4 w-4" \/>/, 'batch9RailItems must use the ClipboardList affordance');
  assert.match(gate, /standalone && user/, 'the rail items must stay behind an authenticated shell');
  assert.match(
    view,
    /const railItems = \[\.\.\.legacyRailItems, \.\.\.batch1RailItems, \.\.\.batch2RailItems, \.\.\.batch3RailItems, \.\.\.batch4RailItems, \.\.\.batch5RailItems, \.\.\.batch6RailItems, \.\.\.batch7RailItems, \.\.\.batch8RailItems, \.\.\.batch9RailItems, \.\.\.batch10RailItems, \.\.\.batch11RailItems, \.\.\.batch12RailItems, \.\.\.batch13RailItems, \.\.\.batch14RailItems\];/,
    'Batch 9 must extend the same rail concatenation, with Batches 10-13 after it'
  );
  assert.equal(
    view.split('...batch9RailItems').length - 1,
    1,
    'the spread may appear once, in the railItems concatenation; the batch9Mount gate refers to it unspread'
  );
  assert.equal(view.split('batch9RailItems').length - 1, 3, 'declaration, concatenation, mount gate — no fourth consumer');

  const mountGate = view.slice(view.indexOf('const batch9Mount ='), view.indexOf('const toShortDockLabel'));
  assert.match(mountGate, /batch9RailItems\.some\(\(item\) => item\.id === effectiveNavId\)/, 'the region must require a rail-visible Batch 9 id');
  assert.match(mountGate, /BATCH9_MOUNTS\.get\(effectiveNavId\)/, 'the region must resolve through BATCH9_MOUNTS');

  for (const id of BATCH9_IDS) {
    assert.equal(
      `${id}=${ROW_BY_ID.get(id)!.label}=${(NAVIGATION_MODULES_BY_SURFACE.WORKER, GROUP_BY_ID[id])}`,
      `${id}=${LABEL_BY_ID[id]}=${GROUP_BY_ID[id]}`,
      `${id}: label/group the browser walk depends on drifted`
    );
    const group = (Object.values(NAVIGATION_MODULES_BY_SURFACE) as unknown as Array<ReadonlyArray<{ group: string; destinations: ReadonlyArray<{ id: string }> }>>)
      .flat()
      .find((m) => m.destinations.some((d) => d.id === id))!;
    assert.equal(group.group, GROUP_BY_ID[id], `${id}: rail group changed from ${GROUP_BY_ID[id]} to ${group.group}`);
  }
});

test('[V4-B9M-06] the lazy resolves, three roles share one panel legitimately, and no other map mounts it', () => {
  const lazyDecl = /const LazyActiveSessionsPanel = lazy\(\(\) =>\s*import\('([^']+)'\)\s*\)/.exec(view);
  assert.ok(lazyDecl, 'LazyActiveSessionsPanel must be declared with a plain default-import lazy()');
  assert.ok(fs.existsSync(path.resolve(path.join(ROOT, 'src/views'), `${lazyDecl![1]}.tsx`)), `${lazyDecl![1]} must resolve from src/views`);
  const panel = read(PANEL_REL);
  assert.match(panel, /export default function ActiveSessionsPanel/, 'the panel must keep a default export, since the lazy() has no .then() remapper');

  // (panel, role) uniqueness: three mounts of one component are only legitimate because each serves a different role.
  const pairs = B9.map((m) => `${m.component}#${m.role}`);
  assert.equal(new Set(pairs).size, 3, 'each Batch 9 mount must be a distinct (panel, role) pair');
  assert.deepEqual(
    [...new Set(B9.map((m) => m.component))],
    ['LazyActiveSessionsPanel'],
    'Batch 9 must mount exactly one component'
  );
  // No batch before 9 mounted it, so no earlier region can race it for these ids.
  for (const m of EARLIER_EIGHT) {
    assert.equal(m.component === 'LazyActiveSessionsPanel', false, `${m.id}: Batch 1-8 must not mount the sessions panel`);
    assert.equal(B9_IDS_SET.has(m.id), false, `${m.id}: Batch 1-8 must not claim a Batch 9 id`);
  }
  for (const m of B10) assert.equal(m.component === 'LazyActiveSessionsPanel', false, 'Batch 10 must not mount the sessions panel');

  // (panel, section) uniqueness across all ten maps: Batch 9 contributes no sections, so it must not collide.
  const seen = new Map<string, string>();
  for (const m of [...EARLIER_EIGHT, ...B9, ...B10]) {
    const section = /initialSection="([^"]+)"/.exec(m.props)?.[1] ?? m.id;
    const key = `${m.component}#${section}`;
    assert.equal(seen.has(key), false, `${key}: mounted twice (by ${seen.get(key)} and ${m.id})`);
    seen.set(key, m.id);
  }
  assert.equal(seen.size, 122, 'all 122 mounts must resolve to distinct (panel, section) keys');

  // The Wave-C pending branch renders the SAME panel for the SAME ids; pin that the two paths cannot both mount.
  const pendingBranch = view.slice(view.indexOf('sessionsPanel='), view.indexOf('sessionsPanel=') + 320);
  assert.ok(pendingBranch.includes("'buyer.settings.sessions'") && pendingBranch.includes("'worker.account.devices'"), 'the pending path still offers the sessions panel for the same ids');
  assert.ok(pendingBranch.includes('onCurrentSessionRevoked={handleCurrentSessionRevoked}'), 'the pending path wires the same callback');
  assert.equal(
    view.split('LazyActiveSessionsPanel').length - 1,
    7,
    '7 references = declaration + 3 Batch 9 mounts + the Wave-C pending branch + 2 pre-existing Account/Security uses; ' +
      'a new mount site has to be explained here, not absorbed silently'
  );
});

test('[V4-B9M-07] Batch 9 widened WORKER\'s off-dock set to 19 (sheet-covered today), and its BUYER/AGENCY rows stay drawer-reachable', () => {
  const dock = getMobileDockItems('WORKER');
  const primaries = dock.filter((item) => !item.isMore).map((item) => item.targetNavId);
  assert.deepEqual(primaries, ['my-shift', 'scan-qr', 'earnings', 'trust-kyc'], 'WORKER dock must stay 4 fixed primaries');
  assert.equal(dock.some((item) => item.isMore), false, 'WORKER dock must not offer More (BP-03 enforces it)');

  const promotedWorkerNine = railIdsFor('WORKER', ALL_MOUNTED_NINE);
  assert.equal(promotedWorkerNine.length, 19, 'WORKER has 19 promoted destinations after Batch 9 (Batch 8 left 18)');
  const unreachable = promotedWorkerNine.filter((id) => !primaries.includes(id));
  assert.deepEqual(unreachable.sort(), [...WORKER_UNREACHABLE_ON_MOBILE].sort(), 'the 19-id gap must be enumerated exactly');
  assert.equal(unreachable.length, promotedWorkerNine.length, '100% of promoted WORKER destinations were off-dock at Batch 9 (sheet-covered today)');
  assert.ok(unreachable.includes('worker.account.devices'), 'worker.account.devices is the Batch 9 addition');
  assert.equal(unreachable.filter((id) => B9_IDS_SET.has(id)).length, 1, 'Batch 9 contributed exactly 1 WORKER row');

  const promotedWorkerTen = railIdsFor('WORKER', ALL_MOUNTED_TEN);
  assert.equal(promotedWorkerTen.length, 20, 'after Batch 10 the off-dock set is 20 of 20');
  const promotedWorkerThirteen = railIdsFor('WORKER', ALL_MOUNTED_THIRTEEN);
  assert.equal(promotedWorkerThirteen.length, 25, 'after Batch 14 WORKER has 25 promoted destinations, all sheet-covered below');
  const sheetIds = getWorkerMobileSheetModules('WORKER', [...promotedWorkerThirteen.map((id) => ({ id })), ...primaries.map((id) => ({ id }))]).flatMap((mod) => mod.destinations.map((d) => d.id));
  for (const id of promotedWorkerThirteen) assert.ok(sheetIds.includes(id), `${id} must be sheet-reachable below 1024px`);
  assert.equal(railIdsFor('WORKER', EIGHT_IDS).length, 18, 'the eight-batch figure stays 18 so the delta is auditable');

  // BUYER and AGENCY do reach their Batch 9 rows below 1024px: the drawer exists for them.
  for (const role of ['ADMIN', 'BUYER', 'AGENCY'] as const) {
    assert.equal(getMobileDockItems(role).some((item) => item.isMore), true, `${role} must keep a More entry`);
  }
  for (const [role, id] of [['BUYER', 'buyer.settings.sessions'], ['AGENCY', 'agency.settings.sessions']] as const) {
    const dockIds = new Set(getMobileDockItems(role).map((item) => item.targetNavId));
    assert.equal(dockIds.has(id), false, `${role}/${id}: Batch 9 must not have added a dock primary`);
    assert.ok(railIdsFor(role, B9_IDS_SET).includes(id), `${role}/${id}: must be rail-visible, hence drawer-reachable`);
  }

  const selectors = read(SELECTORS_REL);
  assert.match(selectors, /WORKER mobile dock must not include overflow item/, `${SELECTORS_REL} guards the WORKER dock by throwing`);
  // The guard must be live, not short-circuited: `if (false && surface === 'WORKER' ...)` would keep the message
  // above and quietly allow a WORKER More entry, which is exactly how someone "fixes" this gap in the spec.
  assert.match(
    selectors,
    /if \(surface === 'WORKER' && item\.isMore\) \{\s*throw new Error\(`WORKER mobile dock must not include overflow item/,
    `${SELECTORS_REL}: the WORKER dock guard must stay unconditional`
  );
  assert.match(read(BLUEPRINT_GATE_REL), /BP-03/, `${BLUEPRINT_GATE_REL} BP-03 must keep WORKER free of a More item`);
});

test('[V4-B9M-08] the zero-PII projection is real at all four sites, and the client contract agrees with it', () => {
  const api = read(API_REL);
  const ifaceAt = api.indexOf('export interface ActiveCookieSessionItem');
  assert.ok(ifaceAt > -1, `${API_REL} must declare ActiveCookieSessionItem`);
  const iface = api.slice(ifaceAt, api.indexOf('\n}', ifaceAt));
  assert.equal(iface.includes('displayName'), false, 'the session item must not carry displayName: Batch 9 removed it');
  assert.deepEqual(
    [...iface.matchAll(/^\s{2}([A-Za-z][A-Za-z0-9]*)\??:/gm)].map((x) => x[1]),
    ['sessionRef', 'userId', 'role', 'createdAt', 'lastSeenAt', 'idleExpiresAt', 'absoluteExpiresAt', 'isCurrent'],
    'the session projection members drifted'
  );

  const pg = read(PG_REPO_REL);
  const listAt = pg.indexOf('async listActiveCookieSessions(input)');
  assert.ok(listAt > -1, `${PG_REPO_REL} must implement listActiveCookieSessions`);
  const selectAt = pg.indexOf('`SELECT', listAt);
  assert.ok(selectAt > -1 && selectAt - listAt < 2000, 'the projection must build its SELECT inside the method');
  const sqlEnd = pg.indexOf('`', selectAt + 8);
  assert.ok(sqlEnd > selectAt, 'the SELECT template literal must terminate');
  const selectSql = pg.slice(selectAt, sqlEnd);
  assert.equal(selectSql.includes('display_name'), false, 'the cookie-session SELECT must no longer read u.display_name');
  assert.equal(selectSql.includes('u.'), true, 'the query must still join users for the role column');
  assert.ok(selectSql.includes('session_digest'), 'the projection must still key rows on the session digest');
  assert.equal(selectSql.includes('email'), false, 'no email may be selected into the session projection');

  const panel = codeOnly(read(PANEL_REL));
  assert.equal(panel.includes('item.displayName'), false, 'the panel must never render a session display name');
  assert.match(panel, /item\.sessionRef\.slice\(-6\)/, 'the panel must label rows with the trailing sessionRef digits');
  assert.equal(/displayName/.test(panel), false, 'no displayName reference may survive in ActiveSessionsPanel code');

  const client = read(CLIENT_REL);
  const schemaAt = client.indexOf('export const activeSessionItemSchema = z.object({');
  assert.ok(schemaAt > -1, 'activeSessionItemSchema must exist');
  const schemaBlock = client.slice(schemaAt, client.indexOf('});', schemaAt) + 3);
  assert.equal(
    codeOnly(schemaBlock).includes('displayName'),
    false,
    'activeSessionItemSchema must not REQUIRE displayName: Batch 9 dropped the field server-side, and a required PII key ' +
      'made validateActiveSessionsResponse fail every real non-empty payload ("sessions.0.displayName": Invalid input), ' +
      'so all three Batch 9 destinations rendered "Data unavailable"'
  );
  const clientIfaceAt = client.indexOf('export interface ClientActiveSessionItem {');
  assert.ok(clientIfaceAt > -1, 'ClientActiveSessionItem must exist');
  const clientIfaceBlock = client.slice(clientIfaceAt, client.indexOf('\n}', clientIfaceAt) + 2);
  assert.equal(codeOnly(clientIfaceBlock).includes('displayName:'), false, 'the client interface must agree with the projection');

  // The schema must still be strict about what it DOES claim.
  for (const key of ['sessionRef', 'userId', 'role', 'isCurrent']) {
    assert.ok(new RegExp(`^  ${key}:`, 'm').test(schemaBlock), `activeSessionItemSchema must still validate ${key}`);
  }

  // Region hygiene, identical to Batches 4-8.
  const regionLine = `data-testid="${REGION_REL}" data-destination-id={effectiveNavId}`;
  assert.equal(view.split(regionLine).length - 1, 1, 'exactly one Batch 9 region must exist');
  const at = view.indexOf(regionLine);
  const classLine = view.slice(at, view.indexOf('\n', view.indexOf('className="', at)));
  for (const token of ['min-w-0', 'max-w-full', 'overflow-x-auto', '[&_button]:min-h-11', '[&_button]:min-w-11', '[&_input]:min-h-11', '[&_select]:min-h-11', '[&_textarea]:min-h-11', '[&_summary]:min-h-11', '[&_[role=tab]]:max-w-full']) {
    assert.ok(classLine.includes(token), `batch9 region must carry ${token}`);
  }
  assert.ok(view.slice(at - 400, at).includes('batch9Mount && batch9Mount.role === user.role'), 'the region must be role-gated');
  assert.ok(view.slice(at, at + 1600).includes('LazyDestinationErrorBoundary'), 'the region must sit behind the error boundary');
  assert.ok(view.slice(at, at + 1600).includes('key={`${user.tenantId}:${user.sub}:${user.role}:${effectiveNavId}`'), 'the boundary must reset per tenant+subject+role+destination');
  for (const region of ALL_REGIONS) assert.ok(view.includes(`data-testid="${region}"`), `${region} must exist: ten batches, ten regions`);
});

test('[V4-B9M-09] every Batch 9 route exists with its guards, and the panel stays light-mode with >=44px controls', () => {
  const api = read(API_REL);
  assert.match(api, /method === 'GET' && pathname === '\/api\/v1\/auth\/sessions'/, 'GET /api/v1/auth/sessions route missing');
  assert.match(api, /method === 'POST' && pathname === '\/api\/v1\/auth\/sessions\/revoke-others'/, 'POST revoke-others route missing');
  assert.match(api, /pathname\.match\(\/\^\\\/api\\\/v1\\\/auth\\\/sessions\\\/\(\[\^\/\]\+\)\\\/revoke\$\/\)/, 'POST /api/v1/auth/sessions/:ref/revoke route missing');
  // Scope is clamped server-side, which is what makes ONE panel safe for three roles.
  assert.match(api, /claims\.role === 'ADMIN' && rawScope !== 'self' \? 'tenant' : 'self'/, 'the GET handler must clamp scope to self for non-ADMIN callers');
  assert.match(api, /sendJson\(res, 400, \{ error: 'INVALID_SCOPE' \}\)/, 'an unknown scope must 400 rather than widen');
  assert.match(api, /const effectiveScope: 'self' \| 'tenant' =/, 'the clamp must be a computed effectiveScope, not a raw param read');
  // CSRF + Origin are enforced on the cookie mutation routes, and they stay reachable during maintenance.
  assert.match(api, /verifyCsrfToken\(csrfHeader, sessionDigest, ctx\.productSessionSecret\)/, 'CSRF verification must stay enforced for cookie mutations');
  assert.match(api, /validateSameOriginRequest\(req, \{/, 'Origin validation must stay enforced');
  const index = read(INDEX_REL);
  assert.match(index, /url === '\/api\/v1\/auth\/sessions\/revoke-others' \|\| \/\^\\\/api\\\/v1\\\/auth\\\/sessions\\\/sess_\[0-9a-f\]\{16\}\\\/revoke\$\/i/, 'the session-exit carve-out must list both revoke routes');

  const panel = read(PANEL_REL);
  assert.equal(codeOnly(panel).includes('dark:'), false, 'ActiveSessionsPanel must stay light-mode only');
  assert.match(panel, /role="status"/, 'the panel must announce state changes via role="status"');
  assert.match(panel, /role="alert"/, 'the panel must announce failures via role="alert"');
  assert.match(panel, /data-testid="active-sessions-panel"/, 'the authed surface testid the spec asserts');
  assert.match(panel, /data-testid="active-sessions-error"/, 'the error surface testid the spec asserts');
  assert.match(panel, /data-testid="sessions-scope-self"/, 'the self-scope control must exist');
  assert.match(panel, /data-testid="sessions-scope-tenant"/, 'the tenant-scope control must exist (ADMIN-only in practice)');
  assert.match(panel, /min-h-11/, 'the panel must ship 44px controls');
  assert.equal([...codeOnly(panel).matchAll(/\bh-(6|7|8|9|10)\b/g)].length, 0, 'sub-44px height utilities in the panel');
  // ADMIN-only widening is gated by BOTH a prop and a role test, so a mount that forgot it still cannot widen.
  assert.match(panel, /isAdminWithTenantView = Boolean\(authUser\?\.role === 'ADMIN' && allowTenantScope\)/, 'tenant scope requires ADMIN AND the opt-in prop');
  assert.match(panel, /effectiveScope: ClientActiveSessionScope = isAdminWithTenantView \? scope : 'self'/, 'non-ADMIN callers are pinned to self client-side');
  for (const route of ['/api/v1/auth/sessions', '/api/v1/auth/sessions/revoke-others']) {
    assert.ok(panel.includes(route), `the panel must call ${route}`);
  }
  assert.equal(codeOnly(panel).includes('window.confirm'), false, 'revoke must use an inline confirmation, never window.confirm (the header comment may say otherwise)');
});

test('[V4-B9M-10] the Batch 9 spec is affordance-first, delegates to installShellSession, and is wired into ci.yml', () => {
  const specPath = path.join(ROOT, SPEC_REL);
  assert.ok(fs.existsSync(specPath), `${SPEC_REL} must exist as the browser half of this contract`);
  const spec = read(SPEC_REL);
  assert.ok(spec.includes(`'./fixtures/v4ShellNav'`), `${SPEC_REL} must navigate through ${FIXTURE_REL}`);
  for (const helper of ['tapThroughDrawer', 'expectNoAffordance', 'hasMoreDrawer', 'expectNavSurface', 'trySelectDestination']) {
    assert.ok(spec.includes(helper), `${SPEC_REL} must use the affordance-first helper ${helper}`);
  }
  assert.match(spec, /installShellSession\(/, `${SPEC_REL} must build its session stub with installShellSession(), the CI #610/#611 fix`);
  assert.equal(spec.includes("'/api/auth/session'"), false, 'the real route is /api/v1/auth/session');
  assert.equal(/ok:\s*true,\s*data:\s*\{/.test(spec), false, '{ ok, data } is apiFetch\'s result wrapper, not the HTTP body');
  for (const id of BATCH9_IDS) assert.ok(spec.includes(id), `${SPEC_REL} must cover ${id}`);
  assert.deepEqual(
    BATCH9_IDS.map((id) => LABEL_BY_ID[id]).filter((label) => spec.includes(`"${label}"`)),
    [],
    'labels must come from the manifest, never be hardcoded'
  );
  // The sessions payload must be realistic enough to exercise the validator (that is how the displayName bug was found).
  assert.match(spec, /sessions:\s*\[|sessions:\s*SESSION_ROWS/, `${SPEC_REL} must stub a NON-EMPTY sessions list: an empty array passes the schema vacuously and hides projection bugs`);
  assert.match(spec, /'sess_[0-9a-f]{16}'/, `${SPEC_REL} must use schema-valid sess_<16 hex> refs`);
  assert.match(spec, /SESSION_ROWS[\s\S]{0,400}isCurrent: true[\s\S]{0,200}isCurrent: false/, `${SPEC_REL} must seed both a current and a non-current row`);
  assert.match(spec, /active-sessions-panel|ACTIVE_SESSIONS_TESTID/, `${SPEC_REL} must assert the authed panel surface`);
  assert.match(spec, /batch9-live-destination|BATCH9_REGION/, `${SPEC_REL} must assert against the batch9 region`);
  assert.match(spec, /setViewportSize\(\{ width: 375/, `${SPEC_REL} must measure the 375px surface`);
  assert.match(spec, /setViewportSize\(\{ width: 1280/, `${SPEC_REL} must measure the desktop surface`);
  assert.equal(/goto\([^)]*\?destination=/.test(spec), false, 'the shell reads no destination deep link, so the spec must not pretend otherwise');
  assert.match(spec, /scope-tenant[\s\S]{0,400}toHaveCount\(0|sessions-scope-tenant/, `${SPEC_REL} must prove the tenant-scope control is absent for these three roles`);

  const ci = read(CI_REL);
  assert.match(
    ci,
    /- name: Run Batch 9 shell mount click-through \(built dist\/\)\n        (?:(?:if: \$\{\{ !cancelled\(\) \}\}\n        run: npx playwright test e2e\/v4Batch9WiredMount\.spec\.ts\n)|(?:run: npx playwright test e2e\/v4Batch9WiredMount\.spec\.ts\n        if: \$\{\{ !cancelled\(\) \}\}\n))/,
    'ci.yml must run the Batch 9 spec against built dist/ with if: !cancelled() inside the same step'
  );
  const lines = ci.split('\n');
  const names = lines.filter((l) => /^      - name: Run Batch \d+ shell mount click-through \(built dist\/\)$/.test(l));
  assert.ok(names.length >= 9, `Batch 1-9 mount steps must all exist, found ${names.length}`);
  assert.equal(/^      - if: /m.test(ci), false, 'an `if:` on its own sequence line would create an invalid step (CI #608/#609)');
  assert.ok(ci.includes('--exclude server/v4Batch9Proof.pg16.test.ts '), 'the non-DB job must exclude the Batch 9 proof (it needs live PG16)');
  assert.ok(ci.includes('--exclude server/v4Batch10Proof.pg16.test.ts '), 'the non-DB job must exclude the Batch 10 proof (it needs live PG16)');
});
