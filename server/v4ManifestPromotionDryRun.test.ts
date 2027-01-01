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
      migrationId: 'db/migrations/033c_v4_08s5_s6_hardening.sql',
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

// ---------------------------------------------------------------------------
// Real-workspace tests (8): disk manifest + blueprint PG16 tables, both CI-false and CI-true paths.
// ---------------------------------------------------------------------------

/** Real blueprint bindings with the migrationId stripped and RLS explicitly attested by the TEST (not by disk). */
function attestedDiskBindings(root: string): Pg16BindingRecord[] {
  const raw = buildPg16BindingsFromBlueprints(root, 'engineering/blueprints/pendingBlueprints.ts', true);
  return Object.values(raw).map((b) => ({
    destinationId: b.destinationId,
    tables: [...b.tables],
    rlsVerified: true,
  }));
}

test('8. Real disk manifest + blueprints: CI-false HOLD and CI-true READY_TO_PROMOTE, verified on real workspace files', () => {
  const workspaceRoot = process.cwd();
  const diskEntries = loadManifestDestinationsFromFile(workspaceRoot);
  assert.equal(diskEntries.length, 288);
  const staticLocalIds = diskEntries.filter((e) => e.deliveryStatus === 'STATIC_LOCAL').map((e) => e.id);
  assert.equal(staticLocalIds.length, 26, 'manifest must carry 26 preserved STATIC_LOCAL entries');

  // (a) Default disk bindings: RLS is NOT attested by default and the cited migrations are absent -> HOLD.
  const defaultBindings = buildPg16BindingsFromBlueprints(workspaceRoot);
  assert.ok(Object.values(defaultBindings).every((b) => b.rlsVerified === false), 'builder must not attest RLS by default');
  const defaultReport = runManifestPromotionDryRun({
    workspaceRoot,
    pg16Bindings: defaultBindings,
    gates: ALL_GREEN_GATES,
    generatedAtIso: '2027-01-01T08:00:00.000Z',
  });
  assert.equal(defaultReport.source, 'DISK_MANIFEST');
  assert.equal(defaultReport.verdict, 'HOLD');
  assert.equal(defaultReport.counts.notAvailableCount, 155);
  assert.equal(defaultReport.counts.boundNotAvailableCount, 155);
  assert.equal(defaultReport.counts.rlsVerifiedBindingCount, 0);
  assert.equal(defaultReport.diffPreview.transitions.length, 0);
  assert.ok(defaultReport.blockers.some((b) => b.code === 'UNVERIFIED_PG16_RLS_BINDING'));
  assert.ok(defaultReport.blockers.some((b) => b.code === 'INVALID_PG16_BINDING'));

  // (b) CI-false path on real entries + real tables, with RLS attested: HOLD solely because CI is not green.
  const ciFalse = runManifestPromotionDryRun({
    workspaceRoot,
    pg16Bindings: attestedDiskBindings(workspaceRoot),
    gates: { ...ALL_GREEN_GATES, remoteCi3of3: false },
    generatedAtIso: '2027-01-01T08:00:00.000Z',
  });
  assert.equal(ciFalse.verdict, 'HOLD');
  assert.equal(ciFalse.eligible, false);
  assert.ok(ciFalse.blockers.some((b) => b.code === 'REMOTE_CI_NOT_GREEN'));
  assert.equal(ciFalse.diffPreview.transitions.length, 0);

  // (c) CI-true path on the same real files: READY_TO_PROMOTE, exactly the 155 cohort, no STATIC_LOCAL touched.
  const ciTrue = runManifestPromotionDryRun({
    workspaceRoot,
    pg16Bindings: attestedDiskBindings(workspaceRoot),
    gates: ALL_GREEN_GATES,
    generatedAtIso: '2027-01-01T08:00:00.000Z',
  });
  assert.equal(ciTrue.verdict, 'READY_TO_PROMOTE', JSON.stringify(ciTrue.blockers.slice(0, 3)));
  assert.equal(ciTrue.eligible, true);
  assert.equal(ciTrue.blockers.length, 0);
  assert.equal(ciTrue.diffPreview.transitions.length, 155);
  const transitionIds = new Set(ciTrue.diffPreview.transitions.map((t) => t.id));
  assert.equal(staticLocalIds.filter((id) => transitionIds.has(id)).length, 0, 'STATIC_LOCAL must never be promoted');
  assert.ok(verifyPromotionDryRunReport(ciTrue), 'READY report must verify');
});

test('9. PG16 table grammar accepts only schema.table or table; rejects SQLi, whitespace, uppercase, quoting, extra dots', () => {
  const { entries, bindings } = buildSyntheticCohort();
  const valid = ['atithi_product_v1.audit_events', 'shift_bookings', 'a.b', 'x9_y.z_1'];
  for (const table of valid) {
    const b = bindings.map((x) => ({ ...x, tables: [table] }));
    const r = runManifestPromotionDryRun({ pg16Bindings: b, gates: ALL_GREEN_GATES, workspaceRoot: process.cwd(), entries, generatedAtIso: '2027-01-01T08:00:00.000Z' } as never);
    assert.equal(r.blockers.filter((x) => x.code === 'INVALID_PG16_BINDING').length, 0, `valid table '${table}' must be accepted`);
  }
  const invalid = ['Audit.events', 'a.b.c', '"a".b', 'a b', ' shift_bookings', 'shift_bookings ', 'x; DROP TABLE y', '1abc', 'a.', '.a', 'a-b', ''];
  for (const table of invalid) {
    const b = bindings.map((x) => ({ ...x, tables: [table] }));
    const r = runManifestPromotionDryRun({ pg16Bindings: b, gates: ALL_GREEN_GATES, workspaceRoot: process.cwd(), entries, generatedAtIso: '2027-01-01T08:00:00.000Z' } as never);
    assert.equal(r.verdict, 'HOLD', `invalid table '${JSON.stringify(table)}' must HOLD`);
    assert.ok(r.blockers.some((x) => x.code === 'INVALID_PG16_BINDING'), `invalid table '${JSON.stringify(table)}' must be blocked`);
  }
});

test('9b. Non-string table values (null, numbers, undefined) are rejected, never coerced to a valid identifier', () => {
  const { entries, bindings } = buildSyntheticCohort();
  for (const bad of [null, 42, undefined]) {
    const b = bindings.map((x) => ({ ...x, tables: [bad as unknown as string] }));
    const r = runManifestPromotionDryRun({ pg16Bindings: b, gates: ALL_GREEN_GATES, workspaceRoot: process.cwd(), entries, generatedAtIso: '2027-01-01T08:00:00.000Z' } as never);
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
  const bindingsWithStatic = [...bindings, { destinationId: staticEntry.id, tables: ['shift_bookings'], rlsVerified: true }];
  const ok = runManifestPromotionDryRun({ pg16Bindings: bindingsWithStatic, gates: ALL_GREEN_GATES, workspaceRoot: process.cwd(), entries: withStatic, generatedAtIso: '2027-01-01T08:00:00.000Z' } as never);
  assert.equal(ok.verdict, 'READY_TO_PROMOTE', JSON.stringify(ok.blockers.slice(0, 2)));
  assert.equal(ok.counts.notAvailableCount, 155, 'STATIC_LOCAL must not join the NOT_AVAILABLE cohort');
  assert.equal(ok.diffPreview.transitions.some((t) => t.id === staticEntry.id), false);

  const fake = runManifestPromotionDryRun({
    pg16Bindings: bindings,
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
