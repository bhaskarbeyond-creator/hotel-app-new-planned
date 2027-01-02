import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  TARGET_NOT_AVAILABLE_COHORT,
  buildPg16BindingsFromBlueprints,
  loadLiveCatalogFromEvidence,
  loadManifestDestinationsFromFile,
  PG16_EVIDENCE_REL_PATH,
  renderPromotionDiffJson,
  runManifestPromotionDryRun,
  verifyPromotionDryRunReport,
  type AppSurface,
  type LiveCatalogTable,
  type ManifestEntryInput,
  type Pg16BindingRecord,
  type PromotionGateSignals,
} from './v4ManifestPromotionDryRun';

const ALL_GREEN_GATES: PromotionGateSignals = {
  remoteCi3of3: true,
  staticP0: 0,
  staticP1: 0,
  pg16Suites54: true,
};

/** Synthetic live catalog: every table the synthetic cohort attests, all with FORCE RLS. */
const SYNTH_CATALOG: readonly LiveCatalogTable[] = [
  { qualifiedName: 'atithi_product_v1.shift_bookings', forceRls: true },
  { qualifiedName: 'atithi_product_v1.tenant_audit_log', forceRls: true },
];

const SURFACES: readonly AppSurface[] = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER', 'PUBLIC'];

// `number`, not the literal: tests 2/3/5/6/9b intentionally pass a cohort that deviates from the target to
// prove the dry-run fails closed on that deviation, and test 7 passes a larger one. Upstream reached the same
// conclusion in a185527; the signature below is shared, only this note is ours.
function buildSyntheticCohort(notAvailableCount: number = TARGET_NOT_AVAILABLE_COHORT, wiredCount: number = 288 - notAvailableCount): {
  entries: ManifestEntryInput[];
  bindings: Pg16BindingRecord[];
} {
  const entries: ManifestEntryInput[] = [];
  const bindings: Pg16BindingRecord[] = [];

  for (let i = 0; i < wiredCount; i += 1) {
    const surface = SURFACES[i % SURFACES.length];
    entries.push({
      id: `${surface.toLowerCase()}.wired.item-${String(i + 1).padStart(3, '0')}`,
      surface,
      moduleId: `${surface.toLowerCase()}-core`,
      label: `Wired ${i + 1}`,
      capabilityStatus: 'API_READY',
      deliveryStatus: 'WIRED',
      verificationStatus: 'UNVERIFIED',
      legacyTabId: `tab-${i + 1}`,
    });
  }

  for (let i = 0; i < notAvailableCount; i += 1) {
    const surface = SURFACES[i % 4]; // Authenticated role cohort
    const id = `${surface.toLowerCase()}.pending.dest-${String(i + 1).padStart(3, '0')}`;
    entries.push({
      id,
      surface,
      moduleId: `${surface.toLowerCase()}-wave-c`,
      label: `Pending ${i + 1}`,
      capabilityStatus: 'PLANNED_BACKEND',
      deliveryStatus: 'NOT_AVAILABLE',
      verificationStatus: 'UNVERIFIED',
    });
    bindings.push({
      destinationId: id,
      tables: ['atithi_product_v1.shift_bookings', 'atithi_product_v1.tenant_audit_log'],
      migrationId: 'db/migrations/033c_v4_08s5_s6_hardening.sql',
      rlsVerified: true,
    });
  }

  return { entries, bindings };
}

test('1. Emits READY_TO_PROMOTE and deterministic 76-item diff ONLY when all 4 gates pass and all 76 entries have PG16 RLS bindings', () => {
  const { entries, bindings } = buildSyntheticCohort(76, 206);
  const report = runManifestPromotionDryRun({
    entries,
    pg16Bindings: bindings,
    liveCatalog: SYNTH_CATALOG,
    gates: ALL_GREEN_GATES,
    generatedAtIso: '2027-01-01T08:00:00.000Z',
  });

  assert.equal(report.verdict, 'READY_TO_PROMOTE');
  assert.equal(report.eligible, true);
  assert.equal(report.blockers.length, 0);
  assert.equal(report.counts.notAvailableCount, TARGET_NOT_AVAILABLE_COHORT);
  assert.equal(report.counts.boundNotAvailableCount, 76);
  assert.equal(report.counts.rlsVerifiedBindingCount, 76);
  assert.equal(report.diffPreview.status, 'READY_TO_PROMOTE');
  assert.equal(report.diffPreview.totalTransitions, 76);
  assert.equal(report.diffPreview.suppressedCount, 0);
  assert.ok(report.diffPreview.diffDigestSha256 && report.diffPreview.diffDigestSha256.length === 64);
  assert.equal(verifyPromotionDryRunReport(report), true);

  for (const t of report.diffPreview.transitions) {
    assert.equal(t.fromDeliveryStatus, 'NOT_AVAILABLE');
    assert.equal(t.toDeliveryStatus, 'INTEGRATION_PENDING');
    assert.equal(t.verificationStatus, 'UNVERIFIED');
    assert.equal(t.rlsVerified, true);
  }
});

test('2. Fail-closed HOLD when any required gate fails (remoteCi3of3, staticP0, staticP1, pg16Suites54) with zero diff transitions emitted', () => {
  const { entries, bindings } = buildSyntheticCohort(76);

  const failingCases: Array<{ gates: PromotionGateSignals; expectedCode: string }> = [
    { gates: { ...ALL_GREEN_GATES, remoteCi3of3: false }, expectedCode: 'REMOTE_CI_NOT_GREEN' },
    { gates: { ...ALL_GREEN_GATES, staticP0: 1 }, expectedCode: 'STATIC_P0_BLOCKER' },
    { gates: { ...ALL_GREEN_GATES, staticP1: 2 }, expectedCode: 'STATIC_P1_BLOCKER' },
    { gates: { ...ALL_GREEN_GATES, pg16Suites54: false }, expectedCode: 'PG16_SUITES_NOT_GREEN' },
  ];

  for (const fc of failingCases) {
    const report = runManifestPromotionDryRun({
      entries,
      pg16Bindings: bindings,
      liveCatalog: SYNTH_CATALOG,
      gates: fc.gates,
      generatedAtIso: '2027-01-01T08:00:00.000Z',
    });
    assert.equal(report.verdict, 'HOLD');
    assert.equal(report.eligible, false);
    assert.equal(report.diffPreview.status, 'HOLD');
    assert.equal(report.diffPreview.transitions.length, 0);
    assert.equal(report.diffPreview.suppressedCount, 76);
    assert.equal(report.diffPreview.diffDigestSha256, null);
    assert.ok(report.blockers.some((b) => b.code === fc.expectedCode));
    assert.equal(verifyPromotionDryRunReport(report), true);
  }
});

test('3. Fails closed on missing local PG16 binding or unverified FORCE RLS status', () => {
  const { entries, bindings } = buildSyntheticCohort(76);
  const missingOne = bindings.slice(0, 75);

  const missingReport = runManifestPromotionDryRun({
    entries,
    pg16Bindings: missingOne,
    liveCatalog: SYNTH_CATALOG,
    gates: ALL_GREEN_GATES,
    generatedAtIso: '2027-01-01T08:00:00.000Z',
  });
  assert.equal(missingReport.verdict, 'HOLD');
  assert.ok(missingReport.blockers.some((b) => b.code === 'MISSING_PG16_BINDING'));
  assert.equal(missingReport.diffPreview.transitions.length, 0);

  const unverifiedRlsBindings = bindings.map((b, idx) =>
    idx === 10 ? { ...b, rlsVerified: false } : b,
  );
  const rlsReport = runManifestPromotionDryRun({
    entries,
    pg16Bindings: unverifiedRlsBindings,
    liveCatalog: SYNTH_CATALOG,
    gates: ALL_GREEN_GATES,
    generatedAtIso: '2027-01-01T08:00:00.000Z',
  });
  assert.equal(rlsReport.verdict, 'HOLD');
  assert.ok(rlsReport.blockers.some((b) => b.code === 'UNVERIFIED_PG16_RLS_BINDING'));
});

test('4. Rejects fake WIRED or VERIFIED promotions in entries, target overrides, or binding records', () => {
  const { entries, bindings } = buildSyntheticCohort(76);

  const fakeVerifiedEntry = entries.map((e, idx) =>
    idx === 0 ? { ...e, verificationStatus: 'VERIFIED' as const } : e,
  );
  const fakeEntryReport = runManifestPromotionDryRun({
    entries: fakeVerifiedEntry,
    pg16Bindings: bindings,
    liveCatalog: SYNTH_CATALOG,
    gates: ALL_GREEN_GATES,
    generatedAtIso: '2027-01-01T08:00:00.000Z',
  });
  assert.equal(fakeEntryReport.verdict, 'HOLD');
  assert.ok(fakeEntryReport.blockers.some((b) => b.code === 'FAKE_VERIFIED_PROMOTION'));

  const fakeOverrideReport = runManifestPromotionDryRun({
    entries,
    pg16Bindings: bindings,
    liveCatalog: SYNTH_CATALOG,
    gates: ALL_GREEN_GATES,
    targetDeliveryStatus: 'WIRED',
    targetVerificationStatus: 'VERIFIED',
    generatedAtIso: '2027-01-01T08:00:00.000Z',
  });
  assert.equal(fakeOverrideReport.verdict, 'HOLD');
  assert.ok(fakeOverrideReport.blockers.some((b) => b.code === 'FAKE_WIRED_PROMOTION'));
  assert.ok(fakeOverrideReport.blockers.some((b) => b.code === 'FAKE_VERIFIED_PROMOTION'));

  const fakeBindingTarget = bindings.map((b, idx) =>
    idx === 5 ? { ...b, runtimeTargetStatus: 'WIRED' } : b,
  );
  const bindingTargetReport = runManifestPromotionDryRun({
    entries,
    pg16Bindings: fakeBindingTarget,
    liveCatalog: SYNTH_CATALOG,
    gates: ALL_GREEN_GATES,
    generatedAtIso: '2027-01-01T08:00:00.000Z',
  });
  assert.equal(bindingTargetReport.verdict, 'HOLD');
  assert.ok(bindingTargetReport.blockers.some((b) => b.code === 'FAKE_PROMOTION_TARGET'));
});

test('5. Fails closed if NOT_AVAILABLE count deviates from 76 or caller tries to relax expected cohort count', () => {
  const { entries, bindings } = buildSyntheticCohort(140, 148);
  const report = runManifestPromotionDryRun({
    entries,
    pg16Bindings: bindings,
    liveCatalog: SYNTH_CATALOG,
    gates: ALL_GREEN_GATES,
    expectedNotAvailableCount: 140,
    generatedAtIso: '2027-01-01T08:00:00.000Z',
  });

  assert.equal(report.verdict, 'HOLD');
  assert.ok(report.blockers.some((b) => b.code === 'NOT_AVAILABLE_COUNT_MISMATCH'));
  assert.ok(report.blockers.some((b) => b.code === 'INVALID_TARGET_COHORT_SIZE'));
  assert.equal(report.diffPreview.transitions.length, 0);
});

test('6. Deterministic diff & digest are invariant to input entry and binding ordering', () => {
  const { entries, bindings } = buildSyntheticCohort(76);
  const reportA = runManifestPromotionDryRun({
    entries,
    pg16Bindings: bindings,
    liveCatalog: SYNTH_CATALOG,
    gates: ALL_GREEN_GATES,
    generatedAtIso: '2027-01-01T08:00:00.000Z',
  });

  const reversedBindings = [...bindings]
    .reverse()
    .map((b) => ({ ...b, tables: [...b.tables].reverse() }));
  const reportB = runManifestPromotionDryRun({
    entries: [...entries].reverse(),
    pg16Bindings: reversedBindings,
    liveCatalog: SYNTH_CATALOG,
    gates: ALL_GREEN_GATES,
    generatedAtIso: '2027-01-01T08:00:00.000Z',
  });

  assert.equal(reportA.verdict, 'READY_TO_PROMOTE');
  assert.equal(reportB.verdict, 'READY_TO_PROMOTE');
  assert.equal(reportA.diffPreview.diffDigestSha256, reportB.diffPreview.diffDigestSha256);
  assert.equal(reportA.reportDigestSha256, reportB.reportDigestSha256);
  assert.equal(renderPromotionDiffJson(reportA), renderPromotionDiffJson(reportB));
});

test('7. Detects tampered PromotionDryRunReport digest or inconsistent HOLD transitions', () => {
  const { entries, bindings } = buildSyntheticCohort(76);
  const clean = runManifestPromotionDryRun({
    entries,
    pg16Bindings: bindings,
    liveCatalog: SYNTH_CATALOG,
    gates: ALL_GREEN_GATES,
    generatedAtIso: '2027-01-01T08:00:00.000Z',
  });
  assert.equal(verifyPromotionDryRunReport(clean), true);

  const tamperedDigest = {
    ...clean,
    reportDigestSha256: '0'.repeat(64),
  };
  assert.equal(verifyPromotionDryRunReport(tamperedDigest), false);

  const holdReport = runManifestPromotionDryRun({
    entries,
    pg16Bindings: bindings,
    liveCatalog: SYNTH_CATALOG,
    gates: { ...ALL_GREEN_GATES, remoteCi3of3: false },
    generatedAtIso: '2027-01-01T08:00:00.000Z',
  });
  const smuggledTransition = {
    ...holdReport,
    diffPreview: {
      ...holdReport.diffPreview,
      transitions: [clean.diffPreview.transitions[0]],
    },
  };
  assert.equal(verifyPromotionDryRunReport(smuggledTransition), false);
});

// ---------------------------------------------------------------------------
// Real-workspace tests (8): disk manifest + blueprint PG16 tables, both CI-false and CI-true paths.
// ---------------------------------------------------------------------------

/** Real blueprint bindings with the migrationId stripped and RLS explicitly attested by the TEST (not by disk). */
/**
 * Attests RLS only for destinations the committed live PG16 evidence proves (every bound table
 * exists with FORCE RLS). Every other destination is left unattested.
 */
function liveProvenAttestedBindings(root: string): Pg16BindingRecord[] {
  const evidence = JSON.parse(fs.readFileSync(path.join(root, PG16_EVIDENCE_REL_PATH), 'utf8')) as {
    destinations: Array<{ destinationId: string; provenLive: boolean }>;
  };
  const proven = new Set(evidence.destinations.filter((d) => d.provenLive).map((d) => d.destinationId));
  const raw = buildPg16BindingsFromBlueprints(root, 'engineering/blueprints/pendingBlueprints.ts', false);
  return Object.values(raw).map((b) => ({
    destinationId: b.destinationId,
    tables: [...b.tables],
    ...(b.migrationId ? { migrationId: b.migrationId } : {}),
    rlsVerified: proven.has(b.destinationId),
  }));
}

/** Reads the committed live evidence file (the same one the CI job regenerates). */
function evidenceDestinations(root: string): Array<{ destinationId: string; provenLive: boolean }> {
  const evidence = JSON.parse(fs.readFileSync(path.join(root, PG16_EVIDENCE_REL_PATH), 'utf8')) as {
    destinations: Array<{ destinationId: string; provenLive: boolean }>;
  };
  return evidence.destinations;
}

/** Attests RLS for EVERY destination (the pre-hardening behaviour). Used only for negative tests. */
function allAttestedDiskBindings(root: string): Pg16BindingRecord[] {
  return liveProvenAttestedBindings(root).map((b) => ({ ...b, rlsVerified: true }));
}

test('8. Real disk manifest + blueprints: default HOLD, live-proven attestation HOLD, no READY while 6 destinations lack live tables', () => {
  const workspaceRoot = process.cwd();
  const liveCatalog = loadLiveCatalogFromEvidence(workspaceRoot);
  const diskEntries = loadManifestDestinationsFromFile(workspaceRoot);
  assert.equal(diskEntries.length, 288);
  const staticLocalIds = diskEntries.filter((e) => e.deliveryStatus === 'STATIC_LOCAL').map((e) => e.id);
  assert.equal(staticLocalIds.length, 26, 'manifest must carry 26 preserved STATIC_LOCAL entries');

  const evidence = JSON.parse(fs.readFileSync(path.join(workspaceRoot, PG16_EVIDENCE_REL_PATH), 'utf8')) as {
    destinations: Array<{ destinationId: string; provenLive: boolean }>;
  };
  const provenIds = new Set(evidence.destinations.filter((d) => d.provenLive).map((d) => d.destinationId));
  const unprovenIds = evidence.destinations.filter((d) => !d.provenLive).map((d) => d.destinationId);
  assert.equal(evidence.destinations.length, 155);
  // [PG16-RENAME] Counts are the result of the sanctioned reuseTables rename recorded in
  // docs/PG16_MISSING_TABLE_QUERY_AUDIT.md: 46 -> 149 destinations now bind live FORCE-RLS tables.
  // The remaining 6 are NOT collateral damage — each cites `atithi_product_v1.compliance_reviews`,
  // a table no destination may claim because no equivalent of the right scope exists (see 8b).
  assert.equal(provenIds.size, 149, 'live evidence must prove exactly 149 destinations');
  assert.equal(unprovenIds.length, 6);
  assert.deepEqual(
    [...unprovenIds].sort(),
    [
      'admin.access.ip-rules',
      'admin.compliance.retention',
      'admin.governance.rbac-matrix',
      'admin.governance.risk-register',
      'admin.governance.rls-register',
      'agency.onboarding.go-live',
    ].sort(),
    'exactly the six table-less destinations from the audit must remain unproven',
  );

  // (a) Default disk bindings: RLS never attested by default -> HOLD.
  const defaultBindings = buildPg16BindingsFromBlueprints(workspaceRoot);
  assert.ok(Object.values(defaultBindings).every((b) => b.rlsVerified === false), 'builder must not attest RLS by default');
  const defaultReport = runManifestPromotionDryRun({
    workspaceRoot,
    pg16Bindings: defaultBindings,
    liveCatalog,
    gates: ALL_GREEN_GATES,
    generatedAtIso: '2027-01-01T08:00:00.000Z',
  });
  assert.equal(defaultReport.source, 'DISK_MANIFEST');
  assert.equal(defaultReport.verdict, 'HOLD');
  // Batches 4 and 5 promoted 17 NOT_AVAILABLE destinations to WIRED, leaving 65.
  assert.equal(defaultReport.counts.notAvailableCount, 65);
  assert.equal(defaultReport.counts.boundNotAvailableCount, 65);
  assert.equal(defaultReport.counts.rlsVerifiedBindingCount, 0);
  assert.equal(defaultReport.diffPreview.transitions.length, 0);

  // (b) CI-false on the live-proven attestation: HOLD solely due to CI (plus the 6 unproven).
  const ciFalse = runManifestPromotionDryRun({
    workspaceRoot,
    pg16Bindings: liveProvenAttestedBindings(workspaceRoot),
    liveCatalog,
    gates: { ...ALL_GREEN_GATES, remoteCi3of3: false },
    generatedAtIso: '2027-01-01T08:00:00.000Z',
  });
  assert.equal(ciFalse.verdict, 'HOLD');
  assert.ok(ciFalse.blockers.some((b) => b.code === 'REMOTE_CI_NOT_GREEN'));
  assert.equal(ciFalse.diffPreview.transitions.length, 0);

  // (c) Live-proven attestation on real files: 37 of the 59 remaining proven destinations count as RLS-verified,
  // because the other 28 cite a planned `additiveMigration` file that is not on disk yet
  // (INVALID_PG16_BINDING — pre-existing behaviour, untouched by the rename), each of the 6 unproven ones
  // carries a blocker, and the verdict is HOLD (never READY while tables are missing).
  const notAvailableIdSet = new Set(diskEntries.filter((e) => e.deliveryStatus === 'NOT_AVAILABLE').map((e) => e.id));
  const provenRemainingIds = new Set([...provenIds].filter((id) => notAvailableIdSet.has(id)));
  // 65 NOT_AVAILABLE minus the 6 table-less unproven ones = 59 (Batch 4 and Batch 5 rows are WIRED and out of the cohort).
  assert.equal(provenRemainingIds.size, 59);
  const proven = runManifestPromotionDryRun({
    workspaceRoot,
    pg16Bindings: liveProvenAttestedBindings(workspaceRoot),
    liveCatalog,
    gates: ALL_GREEN_GATES,
    generatedAtIso: '2027-01-01T08:00:00.000Z',
  });
  assert.equal(proven.verdict, 'HOLD', JSON.stringify(proven.blockers.slice(0, 3)));
  assert.equal(proven.eligible, false);
  assert.equal(proven.counts.rlsVerifiedBindingCount, 37);
  assert.equal(proven.diffPreview.transitions.length, 0);
  const blockedTargets = new Set(proven.blockers.map((b) => b.target));
  for (const id of unprovenIds) assert.ok(blockedTargets.has(id), `unproven destination '${id}' must carry a blocker`);
  // A live-proven destination may NEVER be held by a table reason. It may still be held because its blueprint
  // cites a planned `additiveMigration` file that does not exist yet (INVALID_PG16_BINDING): 22 of the 70
  // remaining proven destinations are in that state, which is why rlsVerifiedBindingCount is 37, not 59.
  const TABLE_CODES = new Set(['MISSING_LIVE_TABLE', 'NON_FORCED_RLS_TABLE', 'UNVERIFIED_PG16_RLS_BINDING']);
  for (const id of provenRemainingIds) {
    const codes = proven.blockers.filter((b) => b.target === id).map((b) => b.code);
    assert.equal(codes.some((c) => TABLE_CODES.has(c)), false, `proven destination '${id}' held by a table reason: ${codes}`);
  }
  assert.equal(proven.blockers.filter((b) => b.code === 'MISSING_LIVE_TABLE' || b.code === 'NON_FORCED_RLS_TABLE').length, 0,
    'no attested binding may reference a missing or non-forced table');
  assert.equal(
    proven.blockers.filter((b) => b.code === 'INVALID_PG16_BINDING' && provenRemainingIds.has(b.target)).length,
    provenRemainingIds.size - 37,
    'the proven-but-not-yet-promotable gap must be exactly the absent planned migrations',
  );
  assert.ok(verifyPromotionDryRunReport(proven), 'HOLD report must verify');
});

test('8b. Fail-closed: attesting RLS for every destination on real files is refused for the 6 missing-table destinations', () => {
  const workspaceRoot = process.cwd();
  const liveCatalog = loadLiveCatalogFromEvidence(workspaceRoot);
  const report = runManifestPromotionDryRun({
    workspaceRoot,
    pg16Bindings: allAttestedDiskBindings(workspaceRoot),
    liveCatalog,
    gates: ALL_GREEN_GATES,
    generatedAtIso: '2027-01-01T08:00:00.000Z',
  });
  assert.equal(report.verdict, 'HOLD');
  assert.equal(report.counts.rlsVerifiedBindingCount, 37, 'only remaining live-proven destinations may count as RLS-verified');
  assert.equal(report.diffPreview.transitions.length, 0);
  // Every unproven destination must still be refused, and the refusal must be attributable.
  const six = evidenceDestinations(workspaceRoot).filter((d) => !d.provenLive).map((d) => d.destinationId);
  const blockedTargets = new Set(report.blockers.map((b) => b.target));
  for (const id of six) assert.ok(blockedTargets.has(id), `'${id}' must be refused despite a caller attestation`);

  // Honest reason, not an accident of ordering: these six are refused today by INVALID_PG16_BINDING (their
  // planned migration file is absent). Remove ONLY that citation and the refusal MUST become MISSING_LIVE_TABLE
  // naming the stale table — proving they are blocked by a genuinely non-existent table, which is exactly the
  // reason the audit refused to rename them to a near-miss equivalent.
  const sixOnlyTableReason = Object.values(
    buildPg16BindingsFromBlueprints(workspaceRoot, 'engineering/blueprints/pendingBlueprints.ts', false),
  )
    .filter((binding) => six.includes(binding.destinationId))
    .map((binding) => ({ ...binding, migrationId: undefined, tables: [...binding.tables], rlsVerified: true }));
  assert.equal(sixOnlyTableReason.length, 6);
  const tableReasonReport = runManifestPromotionDryRun({
    workspaceRoot,
    pg16Bindings: sixOnlyTableReason,
    liveCatalog: loadLiveCatalogFromEvidence(workspaceRoot),
    gates: ALL_GREEN_GATES,
    generatedAtIso: '2027-01-01T08:00:00.000Z',
  });
  const missingTable = tableReasonReport.blockers.filter((b) => b.code === 'MISSING_LIVE_TABLE');
  assert.equal(missingTable.length, 6, 'each unproven destination must be refused for citing a non-existent table');
  for (const b of missingTable) {
    assert.match(b.message, /atithi_product_v1\.compliance_reviews/, `unexpected missing-table citation for ${b.target}`);
  }
  assert.equal(tableReasonReport.verdict, 'HOLD');
});

test('8c. Fail-closed: nonexistent tables, non-FORCE tables, and attestation without a live catalog never verify RLS', () => {
  const { entries, bindings } = buildSyntheticCohort();
  const attestAll = bindings.map((b) => ({ ...b, tables: ['atithi_product_v1.ghost_table'] }));
  const run = (catalog: readonly LiveCatalogTable[] | undefined, pg16Bindings = attestAll) =>
    runManifestPromotionDryRun({
      pg16Bindings,
      ...(catalog === undefined ? {} : { liveCatalog: catalog }),
      gates: ALL_GREEN_GATES,
      workspaceRoot: process.cwd(),
      entries,
      generatedAtIso: '2027-01-01T08:00:00.000Z',
    } as never);

  // 1. Table absent from the live catalog -> MISSING_LIVE_TABLE, nothing verified.
  const missing = run(SYNTH_CATALOG);
  assert.equal(missing.verdict, 'HOLD');
  assert.equal(missing.counts.rlsVerifiedBindingCount, 0);
  assert.equal(missing.blockers.filter((b) => b.code === 'MISSING_LIVE_TABLE').length, bindings.length);
  assert.equal(missing.diffPreview.transitions.length, 0);

  // 2. Table exists but relforcerowsecurity is false -> NON_FORCED_RLS_TABLE.
  const nonForced = run([{ qualifiedName: 'atithi_product_v1.ghost_table', forceRls: false }]);
  assert.equal(nonForced.verdict, 'HOLD');
  assert.equal(nonForced.counts.rlsVerifiedBindingCount, 0);
  assert.equal(nonForced.blockers.filter((b) => b.code === 'NON_FORCED_RLS_TABLE').length, bindings.length);

  // 3. Attestation with NO live catalog supplied -> refused outright.
  const noCatalog = run(undefined);
  assert.equal(noCatalog.verdict, 'HOLD');
  assert.equal(noCatalog.counts.rlsVerifiedBindingCount, 0);
  assert.ok(noCatalog.blockers.some((b) => b.code === 'UNVERIFIED_PG16_RLS_BINDING' && /no live catalog/.test(b.message)));

  // 4. Bare (unqualified) table name never matches a schema-qualified catalog row.
  const bare = run([{ qualifiedName: 'ghost_table', forceRls: true }], bindings.map((b) => ({ ...b, tables: ['ghost_table'] })));
  assert.equal(bare.counts.rlsVerifiedBindingCount, 0);
  assert.equal(bare.blockers.filter((b) => b.code === 'MISSING_LIVE_TABLE').length, bindings.length);

  // 5. Control: the same attestation against a matching FORCE RLS catalog row IS accepted.
  const ok = run([{ qualifiedName: 'atithi_product_v1.ghost_table', forceRls: true }]);
  assert.equal(ok.counts.rlsVerifiedBindingCount, bindings.length);
  assert.equal(ok.verdict, 'READY_TO_PROMOTE', JSON.stringify(ok.blockers.slice(0, 2)));
});

test('9. PG16 table grammar accepts only schema.table or table; rejects SQLi, whitespace, uppercase, quoting, extra dots', () => {
  const { entries, bindings } = buildSyntheticCohort();
  const valid = ['atithi_product_v1.audit_events', 'shift_bookings', 'a.b', 'x9_y.z_1'];
  for (const table of valid) {
    const b = bindings.map((x) => ({ ...x, tables: [table] }));
    const r = runManifestPromotionDryRun({ pg16Bindings: b, liveCatalog: SYNTH_CATALOG, gates: ALL_GREEN_GATES, workspaceRoot: process.cwd(), entries, generatedAtIso: '2027-01-01T08:00:00.000Z' } as never);
    assert.equal(r.blockers.filter((x) => x.code === 'INVALID_PG16_BINDING').length, 0, `valid table '${table}' must be accepted`);
  }
  const invalid = ['Audit.events', 'a.b.c', '"a".b', 'a b', ' shift_bookings', 'shift_bookings ', 'x; DROP TABLE y', '1abc', 'a.', '.a', 'a-b', ''];
  for (const table of invalid) {
    const b = bindings.map((x) => ({ ...x, tables: [table] }));
    const r = runManifestPromotionDryRun({ pg16Bindings: b, liveCatalog: SYNTH_CATALOG, gates: ALL_GREEN_GATES, workspaceRoot: process.cwd(), entries, generatedAtIso: '2027-01-01T08:00:00.000Z' } as never);
    assert.equal(r.verdict, 'HOLD', `invalid table '${JSON.stringify(table)}' must HOLD`);
    assert.ok(r.blockers.some((x) => x.code === 'INVALID_PG16_BINDING'), `invalid table '${JSON.stringify(table)}' must be blocked`);
  }
});

test('9b. Non-string table values (null, numbers, undefined) are rejected, never coerced to a valid identifier', () => {
  const { entries, bindings } = buildSyntheticCohort();
  for (const bad of [null, 42, undefined]) {
    const b = bindings.map((x) => ({ ...x, tables: [bad as unknown as string] }));
    const r = runManifestPromotionDryRun({ pg16Bindings: b, liveCatalog: SYNTH_CATALOG, gates: ALL_GREEN_GATES, workspaceRoot: process.cwd(), entries, generatedAtIso: '2027-01-01T08:00:00.000Z' } as never);
    assert.equal(r.verdict, 'HOLD', `table ${String(bad)} must HOLD`);
    assert.ok(r.blockers.some((x) => x.code === 'INVALID_PG16_BINDING'));
  }
});

test('10. STATIC_LOCAL is a valid preserved status: never promoted, never transitioned, and VERIFIED claims still block', () => {
  const { entries, bindings } = buildSyntheticCohort();
  const staticEntry: ManifestEntryInput = {
    id: 'admin.static.guide',
    surface: 'ADMIN',
    moduleId: 'admin-static',
    label: 'Static guide',
    capabilityStatus: 'PLANNED_BACKEND',
    deliveryStatus: 'STATIC_LOCAL',
    verificationStatus: 'UNVERIFIED',
  };
  const withStatic = [...entries, staticEntry];
  // Even with a binding aimed at the STATIC_LOCAL id, it must not become a transition.
  const bindingsWithStatic = [...bindings, { destinationId: staticEntry.id, tables: ['atithi_product_v1.shift_bookings'], rlsVerified: true }];
  const ok = runManifestPromotionDryRun({ pg16Bindings: bindingsWithStatic, liveCatalog: SYNTH_CATALOG, gates: ALL_GREEN_GATES, workspaceRoot: process.cwd(), entries: withStatic, generatedAtIso: '2027-01-01T08:00:00.000Z' } as never);
  assert.equal(ok.verdict, 'READY_TO_PROMOTE', JSON.stringify(ok.blockers.slice(0, 2)));
  assert.equal(ok.counts.notAvailableCount, TARGET_NOT_AVAILABLE_COHORT, 'STATIC_LOCAL must not join the NOT_AVAILABLE cohort');
  assert.equal(ok.diffPreview.transitions.some((t) => t.id === staticEntry.id), false);

  const fake = runManifestPromotionDryRun({
    pg16Bindings: bindings,
    liveCatalog: SYNTH_CATALOG,
    gates: ALL_GREEN_GATES,
    workspaceRoot: process.cwd(),
    entries: [...entries, { ...staticEntry, verificationStatus: 'VERIFIED', evidenceRef: 'fake' }],
    generatedAtIso: '2027-01-01T08:00:00.000Z',
  } as never);
  assert.equal(fake.verdict, 'HOLD');
  assert.ok(fake.blockers.some((x) => x.code === 'FAKE_VERIFIED_PROMOTION' && x.target === staticEntry.id));
});

test('11. Migration citations must match the repo path format AND exist in the workspace', () => {
  const { entries, bindings } = buildSyntheticCohort();
  const run = (migrationId: string) =>
    runManifestPromotionDryRun({
      pg16Bindings: bindings.map((x) => ({ ...x, migrationId })),
      liveCatalog: SYNTH_CATALOG,
      gates: ALL_GREEN_GATES,
      workspaceRoot: process.cwd(),
      entries,
      generatedAtIso: '2027-01-01T08:00:00.000Z',
    } as never);

  // A real migration file in this repo is accepted.
  assert.equal(run('db/migrations/001_atithi_v14.sql').verdict, 'READY_TO_PROMOTE');
  // A well-formed path whose file does not exist is HOLD (no fabricated evidence).
  const missing = run('db/migrations/999_does_not_exist.sql');
  assert.equal(missing.verdict, 'HOLD');
  assert.ok(missing.blockers.some((b) => b.code === 'INVALID_PG16_BINDING' && /does not exist/.test(b.message)));
  // Traversal and non-migration paths are rejected by format.
  for (const bad of ['db/migrations/../../package.json', '../db/migrations/001_atithi_v14.sql', 'package.json', 'db/migrations/001_atithi_v14.sql.bak']) {
    const r = run(bad);
    assert.equal(r.verdict, 'HOLD', `migrationId '${bad}' must HOLD`);
    assert.ok(r.blockers.some((b) => b.code === 'INVALID_PG16_BINDING'));
  }
});
