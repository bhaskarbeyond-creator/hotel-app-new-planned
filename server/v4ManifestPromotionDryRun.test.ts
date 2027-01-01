import assert from 'node:assert/strict';
import test from 'node:test';
import {
  TARGET_NOT_AVAILABLE_COHORT,
  buildPg16BindingsFromBlueprints,
  loadManifestDestinationsFromFile,
  renderPromotionDiffJson,
  runManifestPromotionDryRun,
  verifyPromotionDryRunReport,
  type AppSurface,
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

const SURFACES: readonly AppSurface[] = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER', 'PUBLIC'];

function buildSyntheticCohort(notAvailableCount = 155, wiredCount = 133): {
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
      tables: ['shift_bookings', 'tenant_audit_log'],
      migrationId: '033c_v4_08s5_s6_hardening.sql',
      rlsVerified: true,
    });
  }

  return { entries, bindings };
}

test('1. Emits READY_TO_PROMOTE and deterministic 155-item diff ONLY when all 4 gates pass and all 155 entries have PG16 RLS bindings', () => {
  const { entries, bindings } = buildSyntheticCohort(155, 133);
  const report = runManifestPromotionDryRun({
    entries,
    pg16Bindings: bindings,
    gates: ALL_GREEN_GATES,
    generatedAtIso: '2027-01-01T08:00:00.000Z',
  });

  assert.equal(report.verdict, 'READY_TO_PROMOTE');
  assert.equal(report.eligible, true);
  assert.equal(report.blockers.length, 0);
  assert.equal(report.counts.notAvailableCount, TARGET_NOT_AVAILABLE_COHORT);
  assert.equal(report.counts.boundNotAvailableCount, 155);
  assert.equal(report.counts.rlsVerifiedBindingCount, 155);
  assert.equal(report.diffPreview.status, 'READY_TO_PROMOTE');
  assert.equal(report.diffPreview.totalTransitions, 155);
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
  const { entries, bindings } = buildSyntheticCohort(155);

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
      gates: fc.gates,
      generatedAtIso: '2027-01-01T08:00:00.000Z',
    });
    assert.equal(report.verdict, 'HOLD');
    assert.equal(report.eligible, false);
    assert.equal(report.diffPreview.status, 'HOLD');
    assert.equal(report.diffPreview.transitions.length, 0);
    assert.equal(report.diffPreview.suppressedCount, 155);
    assert.equal(report.diffPreview.diffDigestSha256, null);
    assert.ok(report.blockers.some((b) => b.code === fc.expectedCode));
    assert.equal(verifyPromotionDryRunReport(report), true);
  }
});

test('3. Fails closed on missing local PG16 binding or unverified FORCE RLS status', () => {
  const { entries, bindings } = buildSyntheticCohort(155);
  const missingOne = bindings.slice(0, 154);

  const missingReport = runManifestPromotionDryRun({
    entries,
    pg16Bindings: missingOne,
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
    gates: ALL_GREEN_GATES,
    generatedAtIso: '2027-01-01T08:00:00.000Z',
  });
  assert.equal(rlsReport.verdict, 'HOLD');
  assert.ok(rlsReport.blockers.some((b) => b.code === 'UNVERIFIED_PG16_RLS_BINDING'));
});

test('4. Rejects fake WIRED or VERIFIED promotions in entries, target overrides, or binding records', () => {
  const { entries, bindings } = buildSyntheticCohort(155);

  const fakeVerifiedEntry = entries.map((e, idx) =>
    idx === 0 ? { ...e, verificationStatus: 'VERIFIED' as const } : e,
  );
  const fakeEntryReport = runManifestPromotionDryRun({
    entries: fakeVerifiedEntry,
    pg16Bindings: bindings,
    gates: ALL_GREEN_GATES,
    generatedAtIso: '2027-01-01T08:00:00.000Z',
  });
  assert.equal(fakeEntryReport.verdict, 'HOLD');
  assert.ok(fakeEntryReport.blockers.some((b) => b.code === 'FAKE_VERIFIED_PROMOTION'));

  const fakeOverrideReport = runManifestPromotionDryRun({
    entries,
    pg16Bindings: bindings,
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
    gates: ALL_GREEN_GATES,
    generatedAtIso: '2027-01-01T08:00:00.000Z',
  });
  assert.equal(bindingTargetReport.verdict, 'HOLD');
  assert.ok(bindingTargetReport.blockers.some((b) => b.code === 'FAKE_PROMOTION_TARGET'));
});

test('5. Fails closed if NOT_AVAILABLE count deviates from 155 or caller tries to relax expected cohort count', () => {
  const { entries, bindings } = buildSyntheticCohort(140, 148);
  const report = runManifestPromotionDryRun({
    entries,
    pg16Bindings: bindings,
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
  const { entries, bindings } = buildSyntheticCohort(155);
  const reportA = runManifestPromotionDryRun({
    entries,
    pg16Bindings: bindings,
    gates: ALL_GREEN_GATES,
    generatedAtIso: '2027-01-01T08:00:00.000Z',
  });

  const reversedBindings = [...bindings]
    .reverse()
    .map((b) => ({ ...b, tables: [...b.tables].reverse() }));
  const reportB = runManifestPromotionDryRun({
    entries: [...entries].reverse(),
    pg16Bindings: reversedBindings,
    gates: ALL_GREEN_GATES,
    generatedAtIso: '2027-01-01T08:00:00.000Z',
  });

  assert.equal(reportA.diffPreview.diffDigestSha256, reportB.diffPreview.diffDigestSha256);
  assert.equal(reportA.reportDigestSha256, reportB.reportDigestSha256);
  assert.equal(renderPromotionDiffJson(reportA), renderPromotionDiffJson(reportB));
});

test('7. Detects tampered PromotionDryRunReport digest or inconsistent HOLD transitions', () => {
  const { entries, bindings } = buildSyntheticCohort(155);
  const clean = runManifestPromotionDryRun({
    entries,
    pg16Bindings: bindings,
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

test('8. Reads real disk src/navigation/manifest.ts + blueprint PG16 tables honestly without mutating workspace', () => {
  const workspaceRoot = process.cwd();
  const diskEntries = loadManifestDestinationsFromFile(workspaceRoot);
  const diskBindings = buildPg16BindingsFromBlueprints(workspaceRoot);

  assert.equal(diskEntries.length, 288);
  const diskReport = runManifestPromotionDryRun({
    workspaceRoot,
    pg16Bindings: diskBindings,
    gates: ALL_GREEN_GATES,
    generatedAtIso: '2027-01-01T08:00:00.000Z',
  });

  assert.equal(diskReport.source, 'DISK_MANIFEST');
  assert.equal(diskReport.counts.wiredCount, 72);
  // Wave C reduced the NOT_AVAILABLE cohort to 155 (manifest.ts delivery counts: 72 WIRED, 35 INTEGRATION_PENDING, 155 NOT_AVAILABLE, 26 STATIC_LOCAL).
  assert.equal(diskReport.counts.notAvailableCount, 155);
  assert.equal(diskReport.counts.boundNotAvailableCount, 155);
  // The cohort now matches, so NOT_AVAILABLE_COUNT_MISMATCH is no longer raised. HOLD is still honest:
  // the real disk data trips the validators (26 STATIC_LOCAL entries, and schema-qualified PG16 tables).
  assert.equal(diskReport.verdict, 'HOLD');
  assert.ok(diskReport.blockers.some((b) => b.code === 'INVALID_MANIFEST_ENTRY'));
  assert.ok(diskReport.blockers.some((b) => b.code === 'INVALID_PG16_BINDING'));
  assert.equal(diskReport.diffPreview.transitions.length, 0);
});
