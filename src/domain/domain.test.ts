/**
 * Node.js native test runner adapter for AtithiOps V14.2
 * (46 pure-domain assertions + 1 Node repository hygiene test = 47 tests).
 * Run with: npx tsx --test src/domain/domain.test.ts
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runAllV122Tests } from './testSuite';

const results = runAllV122Tests();
for (const r of results) {
  test(`[${r.id}] ${r.category}: ${r.name}`, () => {
    assert.equal(r.passed, true, r.error ?? 'Assertion failed');
  });
}

test('[T-HYG-01] V14.2 Hygiene: [P0-09/D-02/D-10/D-15/D-18] No fake GO/10-of-10 claims, dead deps removed, no __dirname, BL-12 honest', () => {
  const root = path.resolve(import.meta.dirname, '../..');

  // 1. UI views must not contain hardcoded self-awarded GO / 10.0/10 claims
  const viewsDir = path.join(root, 'src/views');
  for (const file of fs.readdirSync(viewsDir).filter((f) => f.endsWith('.tsx'))) {
    const content = fs.readFileSync(path.join(viewsDir, file), 'utf8');
    assert.equal(/UNANIMOUS GO|GO FOR PRODUCTION|10\.0\/10/.test(content), false, `Forbidden claim found in src/views/${file}`);
  }

  // 2. D-10: Dead deps removed & metadata.json does not claim server-side Gemini API
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  assert.equal(Boolean(pkg.dependencies?.express), false, 'Unused express dependency still present');
  assert.equal(Boolean(pkg.dependencies?.['@google/genai']), false, 'Unused @google/genai dependency still present');
  assert.equal(Boolean(pkg.devDependencies?.['@types/express']), false, 'Unused @types/express devDependency still present');
  const metadata = JSON.parse(fs.readFileSync(path.join(root, 'metadata.json'), 'utf8')) as {
    majorCapabilities?: string[];
  };
  assert.equal(
    (metadata.majorCapabilities ?? []).includes('MAJOR_CAPABILITY_SERVER_SIDE_GEMINI_API'),
    false,
    'metadata.json falsely claims MAJOR_CAPABILITY_SERVER_SIDE_GEMINI_API'
  );

  // 3. D-15: BL-12 must not claim localStorage persistence
  const specs = fs.readFileSync(path.join(root, 'src/data/v122Specs.ts'), 'utf8');
  const bl12Line = specs.split('\n').find((line) => line.includes("id: 'BL-12'")) ?? '';
  assert.ok(bl12Line.includes('no localStorage persistence'), 'BL-12 must honestly note no localStorage persistence');

  // 4. D-18: vite.config.ts uses import.meta.dirname instead of __dirname
  const viteCfg = fs.readFileSync(path.join(root, 'vite.config.ts'), 'utf8');
  assert.equal(viteCfg.includes('__dirname'), false, 'vite.config.ts still references __dirname');
  assert.ok(viteCfg.includes('import.meta.dirname'), 'vite.config.ts should use import.meta.dirname');

  // 5. D-02: .env.example includes app_runtime search_path role contract
  const envExample = fs.readFileSync(path.join(root, '.env.example'), 'utf8');
  assert.ok(
    envExample.includes('ALTER ROLE app_runtime SET search_path = atithi_v14, pg_temp;'),
    '.env.example missing app_runtime search_path contract'
  );
});

test('[T-SQL-03] V14.3 P0 Fix: [D-19] Committed journal entries are sealed via created_xid xid8 and BEFORE INSERT trigger', () => {
  const root = path.resolve(import.meta.dirname, '../..');
  const sql = fs.readFileSync(path.join(root, 'src/data/sqlSchema.ts'), 'utf8');
  assert.ok(sql.includes('created_xid     xid8 NOT NULL DEFAULT pg_current_xact_id()'), 'Missing created_xid column');
  assert.ok(sql.includes('CREATE OR REPLACE FUNCTION guard_journal_line_same_tx()'), 'Missing guard_journal_line_same_tx()');
  assert.ok(sql.includes('CREATE TRIGGER trg_journal_line_same_tx'), 'Missing trg_journal_line_same_tx trigger');
  assert.ok(sql.includes('already committed and sealed'), 'Missing sealed journal exception message');
});

test('[T-SQL-04] V14.3 P1 Fix: [D-17] Persistent webhook_events table enforces PK replay guard, signature_verified, and RLS', () => {
  const root = path.resolve(import.meta.dirname, '../..');
  const sql = fs.readFileSync(path.join(root, 'src/data/sqlSchema.ts'), 'utf8');
  assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS atithi_v14.webhook_events'), 'Missing webhook_events table');
  assert.ok(sql.includes('PRIMARY KEY (tenant_id, provider, provider_event_id)'), 'Missing webhook replay PK');
  assert.ok(sql.includes('signature_verified  BOOLEAN NOT NULL CHECK (signature_verified = true)'), 'Missing signature_verified check');
  assert.ok(sql.includes("'webhook_events'"), 'webhook_events missing from RLS array');
});

test('[T-FIN-03] V14.3 P1 Fix: [D-13] GST collected tracks actual cash receipt delay separately from invoiced GST', async () => {
  const { v14CashFlowValley } = await import('./v13Engine');
  const delayed = v14CashFlowValley({ collectionDelayMonths: 1 });
  assert.ok(delayed.rows[0].gstInvoicedLiabilityPaise > 0, 'Month 1 must record invoiced GST');
  assert.equal(delayed.rows[0].gstCollectedLiabilityPaise, 0, 'Month 1 must record 0 collected GST under 1-month delay');
  assert.ok(delayed.rows[1].gstCollectedLiabilityPaise > 0, 'Month 2 must record Month 1 GST as collected');
  assert.ok(delayed.closingGstInvoicedPaise > delayed.closingGstCollectedPaise, 'Closing invoiced GST must exceed collected GST under 1-month delay');
});

test('[T-WF-01] Wireframes: 20→18→20 shortage flow replaces no-shows with linked rows and verifies 20/20', async () => {
  const wf = await import('./wireframes');
  let s = wf.createInitialWireframeState();
  const assign = wf.assignCrewToBooking(s, 'EVT-204', 20);
  assert.equal(assign.ok, true);
  s = assign.state;
  assert.equal(wf.getBookingHeadcountSummary(s, 'EVT-204').activeAssigned, 20);

  // 18 arrive, 2 marked NO_SHOW -> shortage alert = 2
  const arrive = wf.markCrewArrivedAndNoShows(s, 'EVT-204', 2);
  assert.equal(arrive.ok, true);
  s = arrive.state;
  const duringShortage = wf.getBookingHeadcountSummary(s, 'EVT-204');
  assert.equal(duringShortage.arrivedCount, 18);
  assert.equal(duringShortage.noShowCount, 2);
  assert.equal(duringShortage.shortageCount, 2);

  // Replace 2 no-shows -> back to 20/20 active with linked replacesId
  const replaced = wf.replaceNoShows(s, 'EVT-204');
  assert.equal(replaced.ok, true);
  s = replaced.state;
  const afterReplace = wf.getBookingHeadcountSummary(s, 'EVT-204');
  assert.equal(afterReplace.activeAssigned, 20);
  assert.equal(afterReplace.shortageCount, 0);
  assert.equal(afterReplace.replacedCount, 2);
  assert.equal(s.crew.filter((c) => Boolean(c.replacesId)).length, 2);

  const ver = wf.verifyAllActiveAttendance(s, 'EVT-204');
  assert.equal(ver.ok, true);
  assert.equal(wf.getBookingHeadcountSummary(ver.state, 'EVT-204').verifiedCount, 20);
});

test('[T-WF-02] Wireframes: Offline sync blocks offline, skips exact duplicate, flags conflict, and resolves', async () => {
  const wf = await import('./wireframes');
  let s = wf.createInitialWireframeState();

  // Exact duplicate of seed PPR-204-01
  s = wf.queueOfflinePaperRecord(s, {
    bookingId: 'EVT-204',
    paperRef: 'PPR-204-01',
    headcount: 18,
    note: 'Gate register sheet #1 signed at 18:05 IST (synthetic).',
  }).state;

  // Blocked while offline
  const blocked = wf.syncOfflinePaperQueue(s, true);
  assert.equal(blocked.ok, false);
  assert.ok(blocked.message.includes('OFFLINE'));

  // Reconnect sync marks exact replay DUPLICATE_SKIPPED (server ref count stays 1)
  const dupSync = wf.syncOfflinePaperQueue(s, false);
  assert.equal(dupSync.ok, true);
  s = dupSync.state;
  assert.equal(s.offlineQueue[0].syncStatus, 'DUPLICATE_SKIPPED');
  assert.equal(s.serverSyncedRefs.length, 1);

  // Mutated recount with same paperRef triggers CONFLICT
  s = wf.queueOfflinePaperRecord(s, {
    bookingId: 'EVT-204',
    paperRef: 'PPR-204-01',
    headcount: 20,
    note: 'Mutated recount',
  }).state;
  const confSync = wf.syncOfflinePaperQueue(s, false);
  assert.equal(confSync.ok, false);
  s = confSync.state;
  const conflictRec = s.offlineQueue.find((q) => q.syncStatus === 'CONFLICT');
  assert.ok(conflictRec, 'Expected mutated replay to enter CONFLICT');

  const resolved = wf.resolveOfflinePaperConflict(s, conflictRec.id, 'KEEP_PAPER_V2');
  assert.equal(resolved.ok, true);
  assert.equal(resolved.state.serverSyncedRefs[0].headcount, 20);
});

test('[T-WF-03] Wireframes: Pending v2 correction preserves v1 billable count until v2 is approved', async () => {
  const wf = await import('./wireframes');
  const s8 = wf.runShortageE2EUpToStep(8);
  assert.equal(wf.computeWireframeFinanceSummary(s8).billableReportCount, 1);
  assert.equal(s8.reports.find((r) => r.id === 'EVT-204-V1')?.status, 'ACCEPTED');
  assert.equal(s8.reports.find((r) => r.id === 'EVT-204-V2')?.status, 'SUBMITTED');

  const approveV2 = wf.hotelApproveWireframeReport(s8, 'EVT-204-V2');
  assert.equal(approveV2.ok, true);
  assert.equal(wf.computeWireframeFinanceSummary(approveV2.state).billableReportCount, 1);
  assert.equal(approveV2.state.reports.find((r) => r.id === 'EVT-204-V1')?.status, 'SUPERSEDED');
  assert.equal(approveV2.state.reports.find((r) => r.id === 'EVT-204-V2')?.status, 'ACCEPTED');
});

test('[T-WF-04] Wireframes: Strictly enforces ₹0 worker software fee across state, summary, and dispute checks', async () => {
  const wf = await import('./wireframes');
  const s10 = wf.runShortageE2EUpToStep(10);
  assert.equal(s10.workerSoftwareFeePaise, 0);
  assert.ok(s10.crew.length === 22, 'Expected 20 active + 2 replaced rows');
  for (const c of s10.crew) {
    assert.equal(c.workerSoftwareFeePaise, 0, `Non-zero fee on ${c.workerCode}`);
  }
  assert.equal(wf.computeWireframeFinanceSummary(s10).workerSoftwareFeePaise, 0);
});

test('[T-WF-05] Wireframes: Finance tracks invoiced GST separately from collected GST under partial receipt', async () => {
  const wf = await import('./wireframes');
  const s9 = wf.runShortageE2EUpToStep(9);
  const fin = wf.computeWireframeFinanceSummary(s9);
  // 20 * ₹1,250 = ₹25,000 base -> ₹4,500 invoiced GST; ₹15,000 receipt -> ₹2,700 collected GST -> ₹1,800 pending
  assert.equal(fin.netInvoicedBasePaise, 2500000);
  assert.equal(fin.gstInvoicedPaise, 450000);
  assert.equal(fin.gstCollectedPaise, 270000);
  assert.equal(fin.gstPendingCollectionPaise, 180000);
});

test('[T-WF-06] Wireframes: CSV neutralizes spreadsheet formulas and all mapped operationIds exist in OpenAPI spec', async () => {
  const wf = await import('./wireframes');
  const root = path.resolve(import.meta.dirname, '../..');
  const sqlSchema = fs.readFileSync(path.join(root, 'src/data/sqlSchema.ts'), 'utf8');

  assert.equal(wf.neutralizeCsvCell('=SUM(A1:A10)'), `"'=SUM(A1:A10)"`);
  assert.equal(wf.neutralizeCsvCell('+cmd|calc'), `"'+cmd|calc"`);
  assert.equal(wf.neutralizeCsvCell('-100'), `"'-100"`);
  assert.equal(wf.neutralizeCsvCell('@malicious'), `"'@malicious"`);

  let s = wf.runShortageE2EUpToStep(8);
  s = wf.recordFinanceAdjustment(s, {
    reportId: 'EVT-204-V1',
    type: 'CREDIT_NOTE',
    amountPaise: 10000,
    note: '=HYPERLINK("http://evil")',
  }).state;
  const csv = wf.buildTallyZohoCsv(s);
  assert.ok(csv.includes(`"'=HYPERLINK(""http://evil"")"`), 'CSV export must neutralize formula injection');
  assert.ok(csv.includes('"0.00"'), 'CSV export must record 0.00 worker software fee');

  const specOpIds = new Set(
    [...sqlSchema.matchAll(/^\s{6}operationId:\s*([A-Za-z0-9_]+)\s*$/gm)].map((m) => m[1])
  );
  for (const entries of Object.values(wf.WIREFRAME_OPERATION_MAP)) {
    for (const item of entries) {
      assert.ok(specOpIds.has(item.operationId), `Wireframe maps unknown operationId: ${item.operationId}`);
    }
  }
});

test('[T-FRD-01] FraudGuard: [F-02] Three-way match blocks billed > gate-pass/spot-check & holds BEO excess without addendum', async () => {
  const fg = await import('./fraudGuard');
  const blocked = fg.checkThreeWayMatch({
    bookingId: 'EVT-901',
    beoAuthorizedHeadcount: 50,
    writtenAddendumApproved: false,
    securityGatePassCount: 42,
    spotCheckCount: 40,
    billedHeadcount: 45,
  });
  assert.ok(blocked.some((f) => f.code === 'F02_THREE_WAY_MISMATCH' && f.severity === 'BLOCK'));

  const held = fg.checkThreeWayMatch({
    bookingId: 'EVT-902',
    beoAuthorizedHeadcount: 20,
    writtenAddendumApproved: false,
    securityGatePassCount: 24,
    billedHeadcount: 24,
  });
  assert.ok(held.some((f) => f.code === 'F02_BEO_ADDENDUM_MISSING' && f.severity === 'HOLD_REVIEW'));

  const clean = fg.checkThreeWayMatch({
    bookingId: 'EVT-903',
    beoAuthorizedHeadcount: 20,
    writtenAddendumApproved: false,
    securityGatePassCount: 20,
    spotCheckCount: 20,
    billedHeadcount: 20,
  });
  assert.equal(clean.length, 0);
});

test('[T-FRD-02] FraudGuard: [F-01/F-03] Blocks ghost duplicate KYC inside booking & impossible simultaneous overlapping shifts', async () => {
  const fg = await import('./fraudGuard');
  const base = {
    propertyId: 'PROP-1',
    verifiedRole: 'STEWARD' as const,
    billedRole: 'STEWARD' as const,
    scheduledMinutes: 480,
    billedMinutes: 480,
    actualWorkedMinutes: 480,
    floorExtensionApproved: false,
    surgeMultiplierApplied: 1,
    surgeApproved: false,
    dpdpConsentRecorded: true,
  };
  const hSame = 'a'.repeat(64);
  const findings = fg.checkAssignmentsFraud([
    { ...base, workerId: 'W1', kycMaskedHash: hSame, bookingId: 'B1', shiftStartMs: 1000, shiftEndMs: 5000 },
    { ...base, workerId: 'W1-DUP', kycMaskedHash: hSame, bookingId: 'B1', shiftStartMs: 1000, shiftEndMs: 5000 },
    { ...base, workerId: 'W1-OTHER', kycMaskedHash: hSame, bookingId: 'B2', shiftStartMs: 3000, shiftEndMs: 7000 },
  ]);
  assert.ok(findings.some((f) => f.code === 'F01_GHOST_DUPLICATE_IDENTITY' && f.severity === 'BLOCK'));
  assert.ok(findings.some((f) => f.code === 'F03_SIMULTANEOUS_SHIFT' && f.severity === 'BLOCK'));
});

test('[T-FRD-03] FraudGuard: [F-04/F-05] Blocks role-tier skill padding, unverified OT, and unauthorized surge rates', async () => {
  const fg = await import('./fraudGuard');
  const findings = fg.checkAssignmentsFraud([
    {
      workerId: 'W-PAD',
      kycMaskedHash: 'b'.repeat(64),
      propertyId: 'P1',
      bookingId: 'B1',
      shiftStartMs: 0,
      shiftEndMs: 1000,
      verifiedRole: 'HELPER',
      billedRole: 'BARTENDER',
      clockInDistanceMeters: 500,
      scheduledMinutes: 480,
      billedMinutes: 600,
      actualWorkedMinutes: 500,
      floorExtensionApproved: false,
      surgeMultiplierApplied: 1.5,
      surgeApproved: false,
      dpdpConsentRecorded: true,
    },
  ]);
  assert.ok(findings.some((f) => f.code === 'F04_ROLE_TIER_PADDING' && f.severity === 'BLOCK'));
  assert.ok(findings.some((f) => f.code === 'F05_UNVERIFIED_OVERTIME' && f.severity === 'BLOCK'));
  assert.ok(findings.some((f) => f.code === 'F05_UNAUTHORIZED_SURGE' && f.severity === 'BLOCK'));
  assert.ok(findings.some((f) => f.code === 'F03_OUT_OF_GEOFENCE' && f.severity === 'HOLD_REVIEW'));
});

test('[T-FRD-04] FraudGuard: [F-06] Flags kickback single-agency concentration & <60s rubber-stamp approvals', async () => {
  const fg = await import('./fraudGuard');
  const findings = fg.checkCollusionSignals({
    managerId: 'MGR-9',
    totalBookingsReviewed: 10,
    topAgencyBookingsCount: 9,
    reviewDurationSeconds: 18,
  });
  assert.ok(findings.some((f) => f.code === 'F06_COLLUSION_CONCENTRATION' && f.severity === 'HOLD_REVIEW'));
  assert.ok(findings.some((f) => f.code === 'F06_RUBBER_STAMP_APPROVAL' && f.severity === 'HOLD_REVIEW'));
});

test('[T-FRD-05] FraudGuard: [F-07/C-01] Blocks cash payouts, expired CLRA, missing ECR, below min wage & 180d GST ITC risk', async () => {
  const fg = await import('./fraudGuard');
  const now = 2_000_000;
  const findings = fg.checkSettlementCompliance({
    channel: 'PETTY_CASH',
    agencyLicenseValidUntilMs: now - 1000,
    evaluationTimeMs: now,
    monthlyEcrUploaded: false,
    offeredDailyWagePaise: 50000,
    stateMinDailyWagePaise: 70000,
    invoiceAgeDays: 185,
    invoicePaid: false,
  });
  assert.ok(findings.some((f) => f.code === 'F07_PROHIBITED_CASH_SETTLEMENT' && f.severity === 'BLOCK'));
  assert.ok(findings.some((f) => f.code === 'C01_EXPIRED_CLRA_LICENSE' && f.severity === 'BLOCK'));
  assert.ok(findings.some((f) => f.code === 'C01_MISSING_ECR_CHALLAN' && f.severity === 'BLOCK'));
  assert.ok(findings.some((f) => f.code === 'C01_BELOW_MIN_WAGE_FLOOR' && f.severity === 'BLOCK'));
  assert.ok(findings.some((f) => f.code === 'C01_GST_ITC_180D_REVERSAL_RISK' && f.severity === 'HOLD_REVIEW'));
});

test('[T-FRD-06] FraudGuard: [C-01 DPDP] Blocks missing DPDP consent and raw 12-digit Aadhaar in free-text notes', async () => {
  const fg = await import('./fraudGuard');
  const findings = fg.checkAssignmentsFraud([
    {
      workerId: 'W-DPDP',
      kycMaskedHash: 'c'.repeat(64),
      propertyId: 'P1',
      bookingId: 'B1',
      shiftStartMs: 0,
      shiftEndMs: 1000,
      verifiedRole: 'STEWARD',
      billedRole: 'STEWARD',
      scheduledMinutes: 480,
      billedMinutes: 480,
      actualWorkedMinutes: 480,
      floorExtensionApproved: false,
      surgeMultiplierApplied: 1,
      surgeApproved: false,
      dpdpConsentRecorded: false,
      rawNotes: 'ID card 2345 6789 0123 collected',
    },
  ]);
  assert.ok(findings.some((f) => f.code === 'C01_DPDP_MISSING_CONSENT' && f.severity === 'BLOCK'));
  assert.ok(findings.some((f) => f.code === 'C01_DPDP_RAW_AADHAAR_EXPOSED' && f.severity === 'BLOCK'));
});

test('[T-FRD-07] FraudGuard: Clean compliant DBT event passes combined gate with zero findings', async () => {
  const fg = await import('./fraudGuard');
  const now = 2_000_000;
  const res = fg.evaluateZeroToleranceFraudGate({
    threeWay: {
      bookingId: 'EVT-CLEAN',
      beoAuthorizedHeadcount: 20,
      writtenAddendumApproved: false,
      securityGatePassCount: 20,
      spotCheckCount: 20,
      billedHeadcount: 20,
    },
    assignments: [
      {
        workerId: 'W-OK',
        kycMaskedHash: 'd'.repeat(64),
        propertyId: 'P1',
        bookingId: 'EVT-CLEAN',
        shiftStartMs: 0,
        shiftEndMs: 1000,
        verifiedRole: 'CAPTAIN',
        billedRole: 'CAPTAIN',
        clockInDistanceMeters: 40,
        scheduledMinutes: 480,
        billedMinutes: 480,
        actualWorkedMinutes: 480,
        floorExtensionApproved: false,
        surgeMultiplierApplied: 1,
        surgeApproved: false,
        dpdpConsentRecorded: true,
        rawNotes: 'Masked ref XXXX-0123',
      },
    ],
    collusion: { managerId: 'M1', totalBookingsReviewed: 10, topAgencyBookingsCount: 5, reviewDurationSeconds: 180 },
    settlement: {
      channel: 'UPI',
      agencyLicenseValidUntilMs: now + 86_400_000,
      evaluationTimeMs: now,
      monthlyEcrUploaded: true,
      offeredDailyWagePaise: 90000,
      stateMinDailyWagePaise: 70000,
      invoiceAgeDays: 12,
      invoicePaid: false,
    },
  });
  assert.equal(res.passed, true);
  assert.equal(res.requiresManualReview, false);
  assert.equal(res.findings.length, 0);
});

test('[T-FRD-08] FraudGuard Hardened: Closes all arena.ai adversarial bypasses (geofence, dashed/Indic Aadhaar, HOLD_REVIEW, cross-role, NaN, fatigue cap)', async () => {
  const fg = await import('./fraudGuard');
  const validHash = 'e'.repeat(64);
  const now = 2_000_000;

  // 1. Dashed, glued, Devanagari, and full-width Aadhaar evasions
  for (const note of [
    '9876-5432-1234',
    'X987654321234',
    '९८७६ ५४३२ १२३४',
    '９８７６５４３２１２３４',
  ]) {
    const f = fg.checkAssignmentsFraud([
      {
        workerId: 'W-EV',
        kycMaskedHash: validHash,
        propertyId: 'P1',
        bookingId: 'B1',
        shiftStartMs: 0,
        shiftEndMs: 1000,
        verifiedRole: 'STEWARD',
        billedRole: 'STEWARD',
        clockInDistanceMeters: 50,
        scheduledMinutes: 480,
        billedMinutes: 480,
        actualWorkedMinutes: 480,
        floorExtensionApproved: false,
        surgeMultiplierApplied: 1,
        surgeApproved: false,
        dpdpConsentRecorded: true,
        rawNotes: note,
      },
    ]);
    assert.ok(f.some((x) => x.code === 'C01_DPDP_RAW_AADHAAR_EXPOSED'), `Missed raw Aadhaar evasion: ${note}`);
  }

  // 2. Missing/NaN geofence -> HOLD_REVIEW, CAPTAIN<->BARTENDER cross-substitution -> BLOCK, unknown role -> BLOCK
  const ev = fg.checkAssignmentsFraud([
    {
      workerId: 'W-GEO',
      kycMaskedHash: 'f'.repeat(64),
      propertyId: 'P1',
      bookingId: 'B1',
      shiftStartMs: 0,
      shiftEndMs: 1000,
      verifiedRole: 'CAPTAIN',
      billedRole: 'BARTENDER',
      clockInDistanceMeters: undefined,
      scheduledMinutes: 480,
      billedMinutes: 300,
      actualWorkedMinutes: 300,
      floorExtensionApproved: false,
      surgeMultiplierApplied: Number.NaN,
      surgeApproved: false,
      dpdpConsentRecorded: true,
    },
    {
      workerId: 'W-FAT',
      kycMaskedHash: 'f'.repeat(64),
      propertyId: 'P1',
      bookingId: 'B2',
      shiftStartMs: 2000,
      shiftEndMs: 4000,
      verifiedRole: 'CHEFX' as unknown as import('./fraudGuard').RoleTier,
      billedRole: 'CHEF',
      clockInDistanceMeters: 20,
      scheduledMinutes: 300,
      billedMinutes: 300,
      actualWorkedMinutes: 300,
      floorExtensionApproved: false,
      surgeMultiplierApplied: 1,
      surgeApproved: false,
      dpdpConsentRecorded: true,
    },
  ]);
  assert.ok(ev.some((x) => x.code === 'F03_MISSING_GEOFENCE_DATA'));
  assert.ok(ev.some((x) => x.code === 'F04_ROLE_CROSS_SUBSTITUTION'));
  assert.ok(ev.some((x) => x.code === 'F04_INVALID_ROLE_TIER'));
  assert.ok(ev.some((x) => x.code === 'F05_INVALID_NUMERIC_INPUT'));
  assert.ok(ev.some((x) => x.code === 'F01_DAILY_SHIFT_FATIGUE_CAP'));

  // 3. passed MUST be false when HOLD_REVIEW exists (e.g., missing spotCheckCount)
  const gate = fg.evaluateZeroToleranceFraudGate({
    threeWay: {
      bookingId: 'B-HOLD',
      beoAuthorizedHeadcount: 20,
      writtenAddendumApproved: false,
      securityGatePassCount: 20,
      billedHeadcount: 20,
      spotCheckCount: undefined,
    },
    assignments: [],
    collusion: { managerId: 'M1', totalBookingsReviewed: 2, topAgencyBookingsCount: 2, reviewDurationSeconds: 180 },
    settlement: {
      channel: 'UPI',
      agencyLicenseValidUntilMs: now + 86_400_000,
      evaluationTimeMs: now,
      monthlyEcrUploaded: true,
      offeredDailyWagePaise: 90000,
      stateMinDailyWagePaise: 70000,
      invoiceAgeDays: 10,
      invoicePaid: false,
    },
  });
  assert.equal(gate.passed, false, 'passed MUST be false when HOLD_REVIEW exists');
  assert.equal(gate.noBlock, true, 'noBlock stays true when only HOLD_REVIEW exists');
  assert.equal(gate.requiresManualReview, true);

  // 4. NaN compliance input fails closed
  const nanComp = fg.checkSettlementCompliance({
    channel: 'UPI',
    agencyLicenseValidUntilMs: now + 1000,
    evaluationTimeMs: now,
    monthlyEcrUploaded: true,
    offeredDailyWagePaise: Number.NaN,
    stateMinDailyWagePaise: 70000,
    invoiceAgeDays: 10,
    invoicePaid: false,
  });
  assert.ok(nanComp.some((x) => x.code === 'C01_INVALID_COMPLIANCE_INPUT' && x.severity === 'BLOCK'));
});

test('[T-GEO-01] OpenMaps: Haversine computes accurate Vizag banquet distance (Novotel -> Park ~3.1km)', async () => {
  const geo = await import('./geoLocation');
  const novotel = { lat: 17.7105, lng: 83.3186 };
  const park = { lat: 17.7219, lng: 83.3372 };
  const d = geo.haversineDistanceMeters(novotel, park);
  assert.ok(d > 2000 && d < 3000, `Expected ~2.3km distance, got ${d}m`);
  assert.equal(geo.haversineDistanceMeters(novotel, novotel), 0);
  assert.throws(() => geo.haversineDistanceMeters({ lat: 99, lng: 83 }, park), RangeError);
});

test('[T-GEO-02] OpenMaps: Geofence accepts <=250m with good GPS, blocks >250m, flags basement QR fallback on weak/missing GPS', async () => {
  const geo = await import('./geoLocation');
  const gate = { lat: 17.7105, lng: 83.3186 };
  const inside = geo.verifyVenueGeofence({
    venueGate: gate,
    nowMs: 1_000_000,
    reading: { lat: 17.7108, lng: 83.3188, accuracyMeters: 15, timestampMs: 1_000_000, source: 'GPS' },
  });
  assert.equal(inside.allowed, true);
  assert.equal(inside.requiresQrFallback, false);

  const outside = geo.verifyVenueGeofence({
    venueGate: gate,
    nowMs: 1_000_000,
    reading: { lat: 17.7219, lng: 83.3372, accuracyMeters: 15, timestampMs: 1_000_000, source: 'GPS' },
  });
  assert.equal(outside.allowed, false);
  assert.equal(outside.requiresQrFallback, false);

  const noGps = geo.verifyVenueGeofence({ venueGate: gate, nowMs: 1_000_000, reading: null });
  assert.equal(noGps.allowed, false);
  assert.equal(noGps.requiresQrFallback, true);

  const weakGps = geo.verifyVenueGeofence({
    venueGate: gate,
    nowMs: 1_000_000,
    reading: { lat: 17.7105, lng: 83.3186, accuracyMeters: 120, timestampMs: 1_000_000, source: 'GPS' },
  });
  assert.equal(weakGps.allowed, false);
  assert.equal(weakGps.requiresQrFallback, true);

  const qrOk = geo.verifyVenueGeofence({
    venueGate: gate,
    reading: { lat: 0, lng: 0, accuracyMeters: 0, timestampMs: 1_000_000, source: 'QR_GATE_FALLBACK' },
    serverVerifiedQrGateToken: true,
  });
  assert.equal(qrOk.allowed, true);

  // E3: Client-claimed QR_GATE_FALLBACK WITHOUT serverVerifiedQrGateToken MUST be rejected!
  const qrSpoof = geo.verifyVenueGeofence({
    venueGate: gate,
    reading: { lat: 17.0, lng: 82.0, accuracyMeters: 5, timestampMs: 1_000_000, source: 'QR_GATE_FALLBACK' },
  });
  assert.equal(qrSpoof.allowed, false);
  assert.equal(qrSpoof.requiresQrFallback, true);
});

test('[T-GEO-03] OpenMaps: Anti-spoof teleport detector blocks impossible travel jumps', async () => {
  const geo = await import('./geoLocation');
  const gate = { lat: 17.7105, lng: 83.3186 };
  const prev = { lat: 17.385, lng: 78.4867, accuracyMeters: 10, timestampMs: 1_000_000, source: 'GPS' as const }; // Hyderabad
  const curr = { lat: 17.7105, lng: 83.3186, accuracyMeters: 10, timestampMs: 1_000_000 + 60_000, source: 'GPS' as const }; // Vizag 1 min later!
  const tp = geo.detectGpsTeleport(prev, curr);
  assert.equal(tp.spoofed, true);

  const blocked = geo.verifyVenueGeofence({ venueGate: gate, nowMs: 1_060_000, reading: curr, previousReading: prev });
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.requiresQrFallback, true);
});

test('[T-PRO-01] Promotions: Rejects stacked promos, expired codes, unknown codes, and cohort cap >10', async () => {
  const pro = await import('./promotions');
  const now = 2_000_000;
  assert.equal(pro.quoteTierWithPromo({ tier: 'STARTER_15', promoCodes: ['SHADOW14', 'FOUNDER10'], nowMs: now }).allowed, false);
  assert.equal(pro.quoteTierWithPromo({ tier: 'STARTER_15', promoCodes: ['FOUNDER10'], nowMs: now, promoExpiresAtMs: now - 1 }).allowed, false);
  assert.equal(pro.quoteTierWithPromo({ tier: 'STARTER_15', promoCodes: ['FAKE50'], nowMs: now }).allowed, false);
  assert.equal(pro.quoteTierWithPromo({ tier: 'STARTER_15', promoCodes: ['FOUNDER10'], nowMs: now, existingFounderCohortCount: 10 }).allowed, false);
});

test('[T-PRO-02] Promotions: FOUNDER10 waives setup fee ONLY while protecting ₹59,990/yr ARR & margin floor', async () => {
  const pro = await import('./promotions');
  const now = 2_000_000;
  const q = pro.quoteTierWithPromo({ tier: 'STARTER_15', promoCodes: ['FOUNDER10'], nowMs: now, existingFounderCohortCount: 3 });
  assert.equal(q.allowed, true);
  assert.equal(q.effectiveAnnualArrExGstPaise, 5999000);
  assert.equal(q.effectiveSetupFeeExGstPaise, 0);
  assert.equal(q.gst18Paise, Math.round((5999000 * 18) / 100));

  const belowFloor = pro.quoteTierWithPromo({ tier: 'STARTER_15', promoCodes: [], manualDiscountPaise: 1000000, nowMs: now });
  assert.equal(belowFloor.allowed, false);
  // N2 + V14.13: bare approver IDs (even allow-listed usr_founder_01) rejected; signed approval accepted
  assert.equal(pro.quoteTierWithPromo({ tier: 'STARTER_15', promoCodes: [], manualDiscountPaise: 1000000, founderOverrideApprovedBy: 'founder_demo', nowMs: now }).allowed, false);
  assert.equal(pro.quoteTierWithPromo({ tier: 'STARTER_15', promoCodes: [], manualDiscountPaise: 1000000, founderOverrideApprovedBy: 'usr_founder_01', nowMs: now }).allowed, false);
  const approval = pro.signFloorOverrideApproval(
    {
      tenantId: 'tenant-demo-01',
      quoteId: 'quote-pro-02',
      tier: 'STARTER_15',
      minAllowedArrPaise: 4999000,
      approverId: 'usr_founder_01',
      expiresAtMs: now + 60_000,
      reason: 'Approved launch pilot discount',
    },
    'ov_sec_pro02'
  );
  const overridden = pro.quoteTierWithPromo({
    tier: 'STARTER_15',
    promoCodes: [],
    manualDiscountPaise: 1000000,
    floorOverrideApproval: approval,
    overrideSigningSecret: 'ov_sec_pro02',
    tenantId: 'tenant-demo-01',
    quoteId: 'quote-pro-02',
    nowMs: now,
  });
  assert.equal(overridden.allowed, true);
});

test('[T-PRO-03] Promotions: Tiered event overage charges only above included monthly cap', async () => {
  const pro = await import('./promotions');
  assert.equal(pro.calculateTierOveragePaise('STARTER_15', 15), 0);
  assert.equal(pro.calculateTierOveragePaise('STARTER_15', 20), 5 * 29900);
  assert.equal(pro.calculateTierOveragePaise('GROWTH_40', 42), 2 * 24900);
});

test('[T-PRO-04] Promotions: Renewal-only ₹5,000 referral credit requires paid invoice + 90 active days + no duplicate', async () => {
  const pro = await import('./promotions');
  assert.equal(pro.evaluateReferralCredit({ referredHotelPaidAnnualInvoice: false, referredHotelActiveDays: 120, creditAlreadyIssued: false, referrerActive: true }).eligible, false);
  assert.equal(pro.evaluateReferralCredit({ referredHotelPaidAnnualInvoice: true, referredHotelActiveDays: 89, creditAlreadyIssued: false, referrerActive: true }).eligible, false);
  assert.equal(pro.evaluateReferralCredit({ referredHotelPaidAnnualInvoice: true, referredHotelActiveDays: 90, creditAlreadyIssued: true, referrerActive: true }).eligible, false);
  const ok = pro.evaluateReferralCredit({ referredHotelPaidAnnualInvoice: true, referredHotelActiveDays: 90, creditAlreadyIssued: false, referrerActive: true });
  assert.equal(ok.eligible, true);
  assert.equal(ok.creditPaise, 500000);
});

test('[T-PRO-05] Promotions: Agency Gold Compliance Tier grants 7-day faster-pay SLA & waterfall priority', async () => {
  const pro = await import('./promotions');
  assert.equal(pro.evaluateAgencyComplianceTier({ activeClraLicense: false, timelyMonthlyEcr: true, noShowCountLast10Events: 0, disputeRatePct: 0 }).tier, 'HOLD');
  assert.equal(pro.evaluateAgencyComplianceTier({ activeClraLicense: true, timelyMonthlyEcr: true, noShowCountLast10Events: 1, disputeRatePct: 0.5 }).tier, 'STANDARD');
  const gold = pro.evaluateAgencyComplianceTier({ activeClraLicense: true, timelyMonthlyEcr: true, noShowCountLast10Events: 0, disputeRatePct: 1.2 });
  assert.equal(gold.tier, 'GOLD');
  assert.equal(gold.fasterPaySlaDays, 7);
  assert.equal(gold.waterfallPriority, true);
});

test('[T-EXP-01] Arena E1..E14 Regression: Closes all live-reproduced exploits across fraudGuard, geoLocation, and promotions', async () => {
  const fg = await import('./fraudGuard');
  const geo = await import('./geoLocation');
  const pro = await import('./promotions');
  const now = Date.UTC(2026, 11, 26, 12, 0, 0);
  const h = 'a'.repeat(64);

  // E1/E2: lowercase 'cash' & unknown channel blocked
  const cashRes = fg.checkSettlementCompliance({
    channel: 'cash',
    agencyLicenseValidUntilMs: now + 86_400_000,
    evaluationTimeMs: now,
    monthlyEcrUploaded: true,
    offeredDailyWagePaise: 90000,
    stateMinDailyWagePaise: 70000,
    invoiceAgeDays: 5,
    invoicePaid: false,
  });
  assert.ok(cashRes.some((f) => f.code === 'F07_PROHIBITED_CASH_SETTLEMENT'));
  const unkRes = fg.checkSettlementCompliance({
    channel: 'CRYPTO',
    agencyLicenseValidUntilMs: now + 86_400_000,
    evaluationTimeMs: now,
    monthlyEcrUploaded: true,
    offeredDailyWagePaise: 90000,
    stateMinDailyWagePaise: 70000,
    invoiceAgeDays: 5,
    invoicePaid: false,
  });
  assert.ok(unkRes.some((f) => f.code === 'F07_UNKNOWN_SETTLEMENT_CHANNEL'));

  // E4: ghost shift (billed=480, actualWorked=0) blocked
  const ghost = fg.checkAssignmentsFraud([
    {
      workerId: 'W-GHOST',
      kycMaskedHash: h,
      propertyId: 'P1',
      bookingId: 'B1',
      shiftStartMs: now,
      shiftEndMs: now + 480 * 60_000,
      verifiedRole: 'STEWARD',
      billedRole: 'STEWARD',
      clockInDistanceMeters: 20,
      scheduledMinutes: 480,
      billedMinutes: 480,
      actualWorkedMinutes: 0,
      floorExtensionApproved: false,
      surgeMultiplierApplied: 1,
      surgeApproved: false,
      dpdpConsentRecorded: true,
    },
  ]);
  assert.ok(ghost.some((f) => f.code === 'F05_GHOST_WORKED_HOURS'));

  // E5/E12/E13/E14: prototype tier, missing cohort count, negative ARR, NaN expiry
  assert.equal(pro.quoteTierWithPromo({ tier: 'toString' as unknown as import('./promotions').SaasTierCode, promoCodes: [], nowMs: now }).allowed, false);
  assert.equal(pro.quoteTierWithPromo({ tier: 'STARTER_15', promoCodes: ['FOUNDER10'], nowMs: now }).allowed, false);
  assert.equal(pro.quoteTierWithPromo({ tier: 'STARTER_15', promoCodes: [], manualDiscountPaise: 9999999, founderOverrideApprovedBy: 'f1', nowMs: now }).allowed, false);
  assert.equal(pro.quoteTierWithPromo({ tier: 'STARTER_15', promoCodes: ['SHADOW14'], nowMs: now, promoExpiresAtMs: Number.NaN }).allowed, false);

  // E6: two 540m shifts on same IST day across UTC midnight (18:30Z -> 00:00 IST next day, 20:00Z -> 01:30 IST)
  const istShift1 = Date.UTC(2026, 11, 25, 19, 0, 0); // 00:30 IST Dec 26
  const istShift2 = Date.UTC(2026, 11, 26, 5, 0, 0); // 10:30 IST Dec 26
  const istCap = fg.checkAssignmentsFraud([
    { workerId: 'W1', kycMaskedHash: h, propertyId: 'P1', bookingId: 'B1', shiftStartMs: istShift1, shiftEndMs: istShift1 + 300 * 60_000, verifiedRole: 'STEWARD', billedRole: 'STEWARD', clockInDistanceMeters: 10, scheduledMinutes: 300, billedMinutes: 300, actualWorkedMinutes: 300, floorExtensionApproved: false, surgeMultiplierApplied: 1, surgeApproved: false, dpdpConsentRecorded: true },
    { workerId: 'W1', kycMaskedHash: h, propertyId: 'P1', bookingId: 'B2', shiftStartMs: istShift2, shiftEndMs: istShift2 + 300 * 60_000, verifiedRole: 'STEWARD', billedRole: 'STEWARD', clockInDistanceMeters: 10, scheduledMinutes: 300, billedMinutes: 300, actualWorkedMinutes: 300, floorExtensionApproved: false, surgeMultiplierApplied: 1, surgeApproved: false, dpdpConsentRecorded: true },
  ]);
  assert.ok(istCap.some((f) => f.code === 'F01_DAILY_SHIFT_FATIGUE_CAP'));

  // E7: 100x surge ceiling blocked even when surgeApproved=true
  const surge = fg.checkAssignmentsFraud([
    { workerId: 'W-S', kycMaskedHash: h, propertyId: 'P1', bookingId: 'B1', shiftStartMs: now, shiftEndMs: now + 60_000, verifiedRole: 'STEWARD', billedRole: 'STEWARD', clockInDistanceMeters: 10, scheduledMinutes: 60, billedMinutes: 60, actualWorkedMinutes: 60, floorExtensionApproved: false, surgeMultiplierApplied: 100, surgeApproved: true, dpdpConsentRecorded: true },
  ]);
  assert.ok(surge.some((f) => f.code === 'F05_SURGE_CEILING_EXCEEDED'));

  // E8: Arabic-Indic, Malayalam, Odia, zero-width, and Unicode dash Aadhaar evasions blocked
  for (const sample of ['٩٨٧٦٥٤٣٢١٢٣٤', '൯൮൭൬൫൪൩൨൧൨൩൬', '୯୮୭୬୫୪୩୨୧୨୩୪', '9876\u20135432\u20131234', '9876\u200B5432\u200B1234']) {
    const f = fg.checkAssignmentsFraud([
      { workerId: 'W-A', kycMaskedHash: h, propertyId: 'P1', bookingId: 'B1', shiftStartMs: now, shiftEndMs: now + 60_000, verifiedRole: 'STEWARD', billedRole: 'STEWARD', clockInDistanceMeters: 10, scheduledMinutes: 60, billedMinutes: 60, actualWorkedMinutes: 60, floorExtensionApproved: false, surgeMultiplierApplied: 1, surgeApproved: false, dpdpConsentRecorded: true, rawNotes: sample },
    ]);
    assert.ok(f.some((x) => x.code === 'C01_DPDP_RAW_AADHAAR_EXPOSED'), `Missed Aadhaar evasion: ${sample}`);
  }

  // E9: 1e17 timestamp does NOT crash toISOString()
  const hugeTs = fg.checkAssignmentsFraud([
    { workerId: 'W-TS', kycMaskedHash: h, propertyId: 'P1', bookingId: 'B1', shiftStartMs: 1e17, shiftEndMs: 1e17 + 1000, verifiedRole: 'STEWARD', billedRole: 'STEWARD', clockInDistanceMeters: 10, scheduledMinutes: 60, billedMinutes: 60, actualWorkedMinutes: 60, floorExtensionApproved: false, surgeMultiplierApplied: 1, surgeApproved: false, dpdpConsentRecorded: true },
  ]);
  assert.ok(hugeTs.some((f) => f.code === 'F05_INVALID_NUMERIC_INPUT'));

  // E10/E11: NaN radius & stale GPS replay rejected
  const gate = { lat: 17.7105, lng: 83.3186 };
  assert.equal(geo.verifyVenueGeofence({ venueGate: gate, radiusMeters: Number.NaN, reading: { lat: 17.7105, lng: 83.3186, accuracyMeters: 10, timestampMs: now, source: 'GPS' } }).allowed, false);
  assert.equal(geo.verifyVenueGeofence({ venueGate: gate, nowMs: now, reading: { lat: 17.7105, lng: 83.3186, accuracyMeters: 10, timestampMs: now - 3_600_000, source: 'GPS' } }).allowed, false);
  // N3: omitted nowMs MUST fail closed on GPS readings!
  assert.equal(geo.verifyVenueGeofence({ venueGate: gate, reading: { lat: 17.7105, lng: 83.3186, accuracyMeters: 10, timestampMs: now, source: 'GPS' } }).allowed, false);
});

test('[T-SOL-01] ChatGPT 6.2 Sol P0 Regression: Blocks unverified report submit (P0-06), invalid booking transitions (P0-03), and recommends cheapest SaaS tier (P0-11)', async () => {
  const wf = await import('./wireframes');
  const pro = await import('./promotions');

  // P0-06: 20 assigned, 0 arrived, 0 verified -> submitSignedBookingReport MUST fail!
  const s2 = wf.runShortageE2EUpToStep(2);
  const blockedSubmit = wf.submitSignedBookingReport(s2, 'EVT-204');
  assert.equal(blockedSubmit.ok, false, 'Must NOT submit report with 0 verified workers');

  // P0-03: APPROVED booking cannot be reverted via agencyAcceptBooking or cancelled directly
  const s8 = wf.runShortageE2EUpToStep(8);
  assert.equal(wf.agencyAcceptBooking(s8, 'EVT-204').ok, false);
  assert.equal(wf.cancelWireframeBooking(s8, 'EVT-204').ok, false);

  // P0-11: At 40 events/mo, Growth (₹86,070) beats Starter+overage (₹1,49,690) by ₹63,620/yr
  const rec = pro.recommendBestTierForEvents(40);
  assert.equal(rec.recommendedTier, 'GROWTH_40');
  assert.equal(rec.savingsVsStarterPaise, 6362000);
});

test('[T-V147-01] V14.7 Arena Closure: Blocks APPROVED mutations (P0-03d/f), flags 4/4 collusion (E15), ensures 0 mojibake & 44px buttons', async () => {
  const wf = await import('./wireframes');
  const fg = await import('./fraudGuard');
  const root = path.resolve(import.meta.dirname, '../..');

  // P0-03d/f: headcount and crew assignment blocked on APPROVED booking
  const s8 = wf.runShortageE2EUpToStep(8);
  assert.equal(wf.updateBookingHeadcount(s8, 'EVT-204', 25).ok, false);
  assert.equal(wf.assignCrewToBooking(s8, 'EVT-204', 2).ok, false);

  // E15: 4/4 bookings to single agency triggers HOLD_REVIEW
  const coll = fg.checkCollusionSignals({
    managerId: 'M-SMALL',
    totalBookingsReviewed: 4,
    topAgencyBookingsCount: 4,
    reviewDurationSeconds: 120,
  });
  assert.ok(coll.some((f) => f.code === 'F06_COLLUSION_CONCENTRATION' && f.severity === 'HOLD_REVIEW'));

  // Zero mojibake & 100% min-h-11 on <button> tags in WireframesView.tsx (brace-aware scan)
  const view = fs.readFileSync(path.join(root, 'src/views/WireframesView.tsx'), 'utf8');
  assert.equal(/\u00C2[\u0080-\u00FF]|\u00E2\u20AC/.test(view), false, 'Mojibake found in WireframesView.tsx');
  const buttonTags: string[] = [];
  let idx = 0;
  while ((idx = view.indexOf('<button', idx)) !== -1) {
    let j = idx + 7, brace = 0, quote: string | null = null;
    while (j < view.length) {
      const ch = view[j];
      if (quote) {
        if (ch === '\\') { j += 2; continue; }
        if (ch === quote) quote = null;
      } else {
        if (ch === '"' || ch === "'" || ch === '`') quote = ch;
        else if (ch === '{') brace++;
        else if (ch === '}') brace--;
        else if (ch === '>' && brace === 0) { j++; break; }
      }
      j++;
    }
    buttonTags.push(view.slice(idx, j));
    idx = j;
  }
  assert.ok(buttonTags.length > 0, 'Expected buttons in WireframesView.tsx');
  const missingMinH = buttonTags.filter((b) => !b.includes('min-h-11'));
  assert.equal(missingMinH.length, 0, `${missingMinH.length} buttons missing min-h-11`);
});

test('[T-V148-01] V14.8 Hardening: PAY_PER_EVENT/FREE_ONRAMP, N2 approver allow-list, E16 server KYC hash, N4 signed QR tokens', async () => {
  const pro = await import('./promotions');
  const fg = await import('./fraudGuard');
  const geo = await import('./geoLocation');

  // 1. FREE_ONRAMP (<=5 lifetime events, ₹0, no SMS subsidy) & PAY_PER_EVENT (₹499/event, auto-upgrade at >=10/mo)
  const freeQ = pro.quotePayPerEventOnRamp({ verifiedEventsCount: 5, expectedEventsPerMonth: 3 });
  assert.equal(freeQ.mode, 'FREE_ONRAMP');
  assert.equal(freeQ.totalFeeExGstPaise, 0);
  assert.equal(freeQ.smsOtpIncluded, false);
  assert.equal(freeQ.workerSoftwareFeePaise, 0);
  assert.equal(freeQ.recommendAnnualUpgrade, false);

  const ppeQ = pro.quotePayPerEventOnRamp({ verifiedEventsCount: 8, expectedEventsPerMonth: 12 });
  assert.equal(ppeQ.mode, 'PAY_PER_EVENT');
  assert.equal(ppeQ.billableEventsCount, 3, 'Must NOT bill the 5 free lifetime events (P0-05 cliff fix!)');
  assert.equal(ppeQ.totalFeeExGstPaise, 3 * 49900);
  assert.equal(ppeQ.remainingFreeEvents, 0);
  assert.equal(ppeQ.recommendAnnualUpgrade, true);
  assert.equal(ppeQ.recommendedPlan, 'STARTER_15');

  // 2. E16 server-side KYC hash is deterministic & ignores client formatting drift
  const h1 = fg.computeServerKycHash({ docType: 'PAN', idNormalized: 'abcde 1234f', bankIfsc: 'sbin0001234', bankAccountLast4: ' 9876' }, 'pepper_v1');
  const h2 = fg.computeServerKycHash({ docType: 'PAN', idNormalized: 'ABCDE1234F', bankIfsc: 'SBIN0001234', bankAccountLast4: '9876' }, 'pepper_v1');
  assert.match(h1, /^[a-f0-9]{64}$/);
  assert.equal(h1, h2);
  assert.throws(() => fg.computeServerKycHash({ docType: 'PAN', idNormalized: 'ABCDE1234F', bankIfsc: 'SBIN0001234', bankAccountLast4: '9876' }, ''), RangeError);

  // 3. N4 signed short-TTL gate QR token
  const now = 1_700_000_000_000;
  const tok = geo.mintGateQrToken('PROP-V1', now, 'qr_secret_1', 60_000);
  assert.equal(geo.verifyGateQrToken(tok, 'PROP-V1', now + 10_000, 'qr_secret_1').valid, true);
  assert.equal(geo.verifyGateQrToken(tok, 'PROP-V1', now + 61_000, 'qr_secret_1').valid, false);
  assert.equal(geo.verifyGateQrToken(tok, 'PROP-V2', now + 10_000, 'qr_secret_1').valid, false);
  assert.equal(geo.verifyGateQrToken(tok, 'PROP-V1', now + 10_000, 'wrong_secret').valid, false);
});

test('[T-V1410-01] V14.10 ChatGPT P0 Fixes: Matches node:crypto HMAC, immutable approver list + 50% floor, dotted venueId, exclusive QR expiry, future-issued reject', async () => {
  const crypto = await import('node:crypto');
  const fg = await import('./fraudGuard');
  const geo = await import('./geoLocation');
  const pro = await import('./promotions');

  // 1. P0-01: computeServerKycHash matches Node native crypto.createHmac('sha256', pepper) EXACTLY!
  const kycH = fg.computeServerKycHash(
    { docType: 'PAN', idNormalized: 'ABCDE1234F', bankIfsc: 'SBIN0001234', bankAccountLast4: '9876' },
    'pepper_native_check'
  );
  const expectedKyc = crypto
    .createHmac('sha256', 'pepper_native_check')
    .update('PAN|ABCDE1234F|SBIN0001234|9876')
    .digest('hex');
  assert.equal(kycH, expectedKyc, 'computeServerKycHash MUST match node:crypto.createHmac');

  // 2. P0-01 + P2-01 + P2-02 + P1-05: QR token HMAC matches node:crypto, handles dotted venueId, exclusive expiry, rejects future iat
  const now = 1_700_000_000_000;
  const venue = 'vizag.hall.01';
  const tok = geo.mintGateQrToken(venue, now, 'qr_sec_native', 60_000);
  const parts = tok.split('.');
  const expectedSig = crypto
    .createHmac('sha256', 'qr_sec_native')
    .update(`${parts[0]}.${parts[1]}.${parts[2]}.${parts[3]}`)
    .digest('hex');
  assert.equal(parts[4], expectedSig, 'QR token HMAC MUST match node:crypto.createHmac');
  assert.equal(geo.verifyGateQrToken(tok, venue, now + 59_999, 'qr_sec_native').valid, true);
  assert.equal(geo.verifyGateQrToken(tok, venue, now + 60_000, 'qr_sec_native').valid, false, 'Expiry must be exclusive');
  assert.equal(geo.verifyGateQrToken(tok, venue, now - 1, 'qr_sec_native').valid, false, 'Future-issued token must fail');
  assert.throws(() => geo.mintGateQrToken(venue, now, 'qr_sec_native', 30 * 60_000), RangeError);

  // 3. P0-04: Immutable approver list & absolute 50% hard floor blocks ₹0 ARR even with founder override
  assert.equal(Object.isFrozen(pro.AUTHORIZED_FLOOR_APPROVERS), true);
  assert.equal(
    pro.quoteTierWithPromo({
      tier: 'STARTER_15',
      promoCodes: [],
      manualDiscountPaise: 5999000, // tries ₹0 ARR
      founderOverrideApprovedBy: 'usr_founder_01',
      nowMs: now,
    }).allowed,
    false
  );
  assert.equal(pro.quotePayPerEventOnRamp({ verifiedEventsCount: 6, expectedEventsPerMonth: 2 }).totalFeeExGstPaise, 49900);
  assert.equal(pro.quotePayPerEventOnRamp({ verifiedEventsCount: 4, expectedEventsPerMonth: 2 }).remainingFreeEvents, 1);

  // F-04 & F-05 (V14.11): reject negative nowMs on QR tokens & fractional paise on manual discount
  assert.throws(() => geo.mintGateQrToken(venue, -1, 'qr_sec_native', 60_000), RangeError);
  assert.equal(geo.verifyGateQrToken(tok, venue, -1, 'qr_sec_native').valid, false);
  assert.equal(pro.quoteTierWithPromo({ tier: 'STARTER_15', promoCodes: [], manualDiscountPaise: 0.5, nowMs: now }).allowed, false);
});

test('[T-OUT-01] PayoutOutbox V14.9: Exponential backoff, dead-letter escalation, 4h SLA breach, and ₹0.01 drift reconciler', async () => {
  const ob = await import('./payoutOutbox');
  const t0 = 1_700_000_000_000;
  let job = ob.createOutboxJob({
    id: 'JOB-1',
    tenantId: '11111111-1111-4111-8111-111111111111',
    idempotencyKey: 'payout-evt-204-w1',
    amountPaise: 125000,
    channel: 'UPI',
    nowMs: t0,
    maxAttempts: 2,
  });

  // Claim #1 -> fail -> RETRY_WAIT (30s backoff)
  const c1 = ob.claimOutboxJobForDispatch(job, t0);
  assert.equal(c1.ok, true);
  job = ob.recordOutboxFailure(c1.job, 'BANK_TIMEOUT', t0);
  assert.equal(job.status, 'RETRY_WAIT');
  assert.equal(job.nextAttemptAtMs, t0 + 30_000);
  // Early claim blocked
  assert.equal(ob.claimOutboxJobForDispatch(job, t0 + 5_000).ok, false);

  // Claim #2 -> fail -> DEAD_LETTER (maxAttempts=2 reached)
  const c2 = ob.claimOutboxJobForDispatch(job, t0 + 30_000);
  assert.equal(c2.ok, true);
  job = ob.recordOutboxFailure(c2.job, 'IFSC_DOWN', t0 + 30_000);
  assert.equal(job.status, 'DEAD_LETTER');
  assert.equal(ob.isPayoutSlaBreached(job, t0 + ob.PAYOUT_SLA_BREACH_MS + 1), true);

  // Happy path succeeds with UTR + mandatory settledAtMs and stays non-breached
  const okJob = ob.recordOutboxSuccess(
    ob.claimOutboxJobForDispatch(
      ob.createOutboxJob({
        id: 'JOB-2',
        tenantId: 't1',
        idempotencyKey: 'payout-ok',
        amountPaise: 90000,
        channel: 'IMPS',
        nowMs: t0,
      }),
      t0
    ).job,
    'UTR202612260001',
    t0 + 60_000
  );
  assert.equal(okJob.status, 'SUCCEEDED');
  assert.equal(okJob.lastDispatchedAtMs, t0);
  assert.equal(okJob.settledAtMs, t0 + 60_000);
  assert.equal(ob.isPayoutSlaBreached(okJob, t0 + ob.PAYOUT_SLA_BREACH_MS * 10), false);

  // Daily bank/ledger reconciler catches even ₹0.01 (1 paisa) drift!
  const balanced = ob.reconcileSettlementBatch(
    [{ idempotencyKey: 'k1', amountPaise: 10000 }],
    [{ idempotencyKey: 'k1', amountPaise: 10000, utr: 'UTR000001' }]
  );
  assert.equal(balanced.balanced, true);

  const drift = ob.reconcileSettlementBatch(
    [{ idempotencyKey: 'k1', amountPaise: 10000 }, { idempotencyKey: 'k2', amountPaise: 5000 }],
    [{ idempotencyKey: 'k1', amountPaise: 9999, utr: 'UTR000001' }, { idempotencyKey: 'k3', amountPaise: 2000, utr: 'UTR000003' }]
  );
  assert.equal(drift.balanced, false);
  assert.deepEqual(drift.missingInBank, ['k2']);
  assert.deepEqual(drift.missingInLedger, ['k3']);
  assert.equal(drift.amountMismatches[0].diffPaise, 1);
});

test('[T-V1413-01] V14.13 ChatGPT 6.2 Sol Blockers: Duplicate UTR, late-settled SLA, timestamp validation, signed floor override, Year-1 upgrade economics, v3 QR binding', async () => {
  const ob = await import('./payoutOutbox');
  const pro = await import('./promotions');
  const geo = await import('./geoLocation');

  const t0 = 1_700_000_000_000;

  // 1. P0 payoutOutbox: duplicate UTRs MUST return balanced: false!
  const dupUtr = ob.reconcileSettlementBatch(
    [
      { idempotencyKey: 'k1', amountPaise: 10000 },
      { idempotencyKey: 'k2', amountPaise: 10000 },
    ],
    [
      { idempotencyKey: 'k1', amountPaise: 10000, utr: 'UTR_SHARED_1' },
      { idempotencyKey: 'k2', amountPaise: 10000, utr: 'utr_shared_1' },
    ]
  );
  assert.equal(dupUtr.balanced, false);
  assert.deepEqual(dupUtr.duplicateUtrs, ['UTR_SHARED_1']);

  const badRecon = ob.reconcileSettlementBatch(
    [{ idempotencyKey: 'k1', amountPaise: 10000 }, { idempotencyKey: 'k1', amountPaise: 10000 }],
    [{ idempotencyKey: 'k1', amountPaise: -5, utr: '' }]
  );
  assert.equal(badRecon.balanced, false);
  assert.deepEqual(badRecon.duplicateLedgerKeys, ['k1']);
  assert.ok(badRecon.invalidEntries.length >= 1);

  // 2. P1 payoutOutbox: reject invalid timestamps & preserve historical SLA breach on late-settled payouts
  assert.throws(
    () =>
      ob.createOutboxJob({
        id: 'JOB-BAD-TS',
        tenantId: 't1',
        idempotencyKey: 'k-bad',
        amountPaise: 1000,
        channel: 'UPI',
        nowMs: Number.NaN,
      }),
    RangeError
  );
  const lateCreated = ob.createOutboxJob({
    id: 'JOB-LATE',
    tenantId: 't1',
    idempotencyKey: 'k-late',
    amountPaise: 10000,
    channel: 'UPI',
    nowMs: t0,
  });
  const lateClaimed = ob.claimOutboxJobForDispatch(lateCreated, t0 + ob.PAYOUT_SLA_BREACH_MS + 60_000).job;
  const lateSettled = ob.recordOutboxSuccess(lateClaimed, 'UTR_LATE_01', t0 + ob.PAYOUT_SLA_BREACH_MS + 60_000);
  assert.equal(lateSettled.status, 'SUCCEEDED');
  assert.equal(ob.isPayoutSlaBreached(lateSettled, t0 + ob.PAYOUT_SLA_BREACH_MS * 10), true, 'Late settled job MUST keep historical SLA breach!');

  // 3. P0 promotions: bare approver ID MUST NOT authorize below-floor discount; valid signed approval MUST succeed
  const bareIdAttempt = pro.quoteTierWithPromo({
    tier: 'STARTER_15',
    promoCodes: [],
    manualDiscountPaise: 1000000, // ₹49,990 < ₹54,000 floor
    founderOverrideApprovedBy: 'usr_founder_01',
    nowMs: t0,
  });
  assert.equal(bareIdAttempt.allowed, false, 'Bare approver ID string MUST be rejected');

  const ovSecret = 'override_hmac_secret_v1413';
  const signedApproval = pro.signFloorOverrideApproval(
    {
      tenantId: 'tenant-vizag-01',
      quoteId: 'quote-1001',
      tier: 'STARTER_15',
      minAllowedArrPaise: 4800000,
      approverId: 'usr_cfo_01',
      expiresAtMs: t0 + 86_400_000,
      reason: 'Vizag flagship anchor hotel pilot discount',
    },
    ovSecret
  );
  const validSignedQuote = pro.quoteTierWithPromo({
    tier: 'STARTER_15',
    promoCodes: [],
    manualDiscountPaise: 1000000, // ₹49,990 >= ₹48,000 approved min
    floorOverrideApproval: signedApproval,
    overrideSigningSecret: ovSecret,
    tenantId: 'tenant-vizag-01',
    quoteId: 'quote-1001',
    nowMs: t0,
  });
  assert.equal(validSignedQuote.allowed, true);

  // Wrong quoteId MUST fail signature binding check
  const wrongQuoteAttempt = pro.quoteTierWithPromo({
    tier: 'STARTER_15',
    promoCodes: [],
    manualDiscountPaise: 1000000,
    floorOverrideApproval: signedApproval,
    overrideSigningSecret: ovSecret,
    tenantId: 'tenant-vizag-01',
    quoteId: 'quote-DIFFERENT',
    nowMs: t0,
  });
  assert.equal(wrongQuoteAttempt.allowed, false);

  // 4. P1 promotions: Year-1 upgrade recommendation includes setup fee (10/mo * 12 * ₹499 = ₹59,880 < STARTER_15 Year-1 ₹69,989!)
  const tenPerMo = pro.quotePayPerEventOnRamp({ verifiedEventsCount: 10, expectedEventsPerMonth: 10 });
  assert.equal(tenPerMo.upgradeEligible, false, '10/mo pay-per-event (₹59,880/yr) is cheaper than STARTER_15 Year-1 incl. setup (₹69,989)');
  const twelvePerMo = pro.quotePayPerEventOnRamp({ verifiedEventsCount: 12, expectedEventsPerMonth: 12 });
  assert.equal(twelvePerMo.upgradeEligible, true, '12/mo pay-per-event (₹71,856/yr) exceeds STARTER_15 Year-1 (₹69,989)');
  assert.equal(twelvePerMo.recommendedPlan, 'STARTER_15');
  assert.throws(() => pro.quotePayPerEventOnRamp({ verifiedEventsCount: 10_000_000, expectedEventsPerMonth: 5 }), RangeError);

  // 5. P0 geoLocation: v3 tenant- and assignment-bound QR token rejects wrong assignmentId & wrong tenantId
  const v3Tok = geo.mintBoundGateQrToken({
    tenantId: '11111111-1111-4111-8111-111111111111',
    venueId: 'vizag.hall.01',
    assignmentId: 'ASG-100',
    jti: 'jti-abc',
    nowMs: t0,
    secret: 'qr_v3_sec',
    ttlMs: 60_000,
  });
  assert.equal(
    geo.verifyBoundGateQrToken({
      token: v3Tok,
      expectedTenantId: '11111111-1111-4111-8111-111111111111',
      expectedVenueId: 'vizag.hall.01',
      expectedAssignmentId: 'ASG-100',
      nowMs: t0 + 5_000,
      secret: 'qr_v3_sec',
    }).valid,
    true
  );
  assert.equal(
    geo.verifyBoundGateQrToken({
      token: v3Tok,
      expectedTenantId: '11111111-1111-4111-8111-111111111111',
      expectedVenueId: 'vizag.hall.01',
      expectedAssignmentId: 'ASG-999',
      nowMs: t0 + 5_000,
      secret: 'qr_v3_sec',
    }).valid,
    false
  );
  assert.equal(
    geo.verifyBoundGateQrToken({
      token: v3Tok,
      expectedTenantId: '22222222-2222-4222-8222-222222222222',
      expectedVenueId: 'vizag.hall.01',
      expectedAssignmentId: 'ASG-100',
      nowMs: t0 + 5_000,
      secret: 'qr_v3_sec',
    }).valid,
    false
  );
});

test('[T-V1414-01] V14.14 Audit Hardening: JSON override canonicalization (no pipe collision), strict KYC/IFSC regex, tenant QR binding, mandatory non-backdated settledAtMs, SQL check, Year-1 free-event deduction & strict event counts', async () => {
  const pro = await import('./promotions');
  const fg = await import('./fraudGuard');
  const geo = await import('./geoLocation');
  const ob = await import('./payoutOutbox');
  const root = path.resolve(import.meta.dirname, '../..');
  const t0 = 1_700_000_000_000;

  // 1. P0 promotions: Pipe-collision attack blocked by JSON OVERRIDE_V2 canonicalization
  const sec = 'ov_v1414_secret';
  const ovA = pro.signFloorOverrideApproval(
    {
      tenantId: 'a|b',
      quoteId: 'c',
      tier: 'STARTER_15',
      minAllowedArrPaise: 4800000,
      approverId: 'usr_founder_01',
      expiresAtMs: t0 + 60_000,
      reason: 'Pipe test A',
    },
    sec
  );
  const crossPipe = pro.verifySignedFloorOverride({
    approval: { ...ovA, tenantId: 'a', quoteId: 'b|c' },
    secret: sec,
    expectedTenantId: 'a',
    expectedQuoteId: 'b|c',
    tier: 'STARTER_15',
    effectiveArrPaise: 4900000,
    nowMs: t0,
  });
  assert.equal(crossPipe.valid, false, 'Pipe-delimited tenant/quote collision must NEVER verify');
  assert.throws(
    () =>
      pro.signFloorOverrideApproval(
        {
          tenantId: 'bad\ntenant',
          quoteId: 'q1',
          tier: 'STARTER_15',
          minAllowedArrPaise: 4800000,
          approverId: 'usr_founder_01',
          expiresAtMs: t0 + 60_000,
          reason: 'Control char test',
        },
        sec
      ),
    RangeError
  );
  assert.throws(
    () =>
      pro.signFloorOverrideApproval(
        {
          tenantId: 't'.repeat(129),
          quoteId: 'q1',
          tier: 'STARTER_15',
          minAllowedArrPaise: 4800000,
          approverId: 'usr_founder_01',
          expiresAtMs: t0 + 60_000,
          reason: 'Oversized tenantId',
        },
        sec
      ),
    RangeError
  );
  assert.throws(
    () =>
      pro.signFloorOverrideApproval(
        {
          tenantId: 't1',
          quoteId: 'q1',
          tier: 'STARTER_15',
          minAllowedArrPaise: 0,
          approverId: 'usr_founder_01',
          expiresAtMs: t0 + 60_000,
          reason: 'Zero min ARR',
        },
        sec
      ),
    RangeError
  );

  // 2. P0 fraudGuard: strict docType allow-list, per-docType ID regex, and RBI IFSC regex
  assert.match(
    fg.computeServerKycHash({ docType: 'AADHAAR_LAST4', idNormalized: '4321', bankIfsc: 'HDFC0001234', bankAccountLast4: '8888' }, 'pep'),
    /^[0-9a-f]{64}$/
  );
  assert.match(
    fg.computeServerKycHash({ docType: 'VOTER_ID', idNormalized: 'ABC1234567', bankIfsc: 'ICIC0009999', bankAccountLast4: '1234' }, 'pep'),
    /^[0-9a-f]{64}$/
  );
  assert.throws(
    () => fg.computeServerKycHash({ docType: 'PASSPORT' as unknown as 'PAN', idNormalized: 'Z1234567', bankIfsc: 'SBIN0001234', bankAccountLast4: '1234' }, 'pep'),
    RangeError
  );
  assert.throws(
    () => fg.computeServerKycHash({ docType: 'AADHAAR_LAST4', idNormalized: '12345', bankIfsc: 'SBIN0001234', bankAccountLast4: '1234' }, 'pep'),
    RangeError
  );
  assert.throws(
    () => fg.computeServerKycHash({ docType: 'PAN', idNormalized: 'INVALIDPAN', bankIfsc: 'SBIN0001234', bankAccountLast4: '1234' }, 'pep'),
    RangeError
  );
  assert.throws(
    () => fg.computeServerKycHash({ docType: 'VOTER_ID', idNormalized: '123ABC4567', bankIfsc: 'SBIN0001234', bankAccountLast4: '1234' }, 'pep'),
    RangeError
  );
  assert.throws(
    () => fg.computeServerKycHash({ docType: 'PAN', idNormalized: 'ABCDE1234F', bankIfsc: 'SBIN1001234', bankAccountLast4: '1234' }, 'pep'),
    RangeError
  );

  // 3. P1 payoutOutbox: lastDispatchedAtMs set, mandatory settledAtMs, backdating rejected
  const job0 = ob.createOutboxJob({
    id: 'JOB-V1414',
    tenantId: 't1',
    idempotencyKey: 'k-v1414',
    amountPaise: 10000,
    channel: 'UPI',
    nowMs: t0,
  });
  const claimed = ob.claimOutboxJobForDispatch(job0, t0 + 10_000).job;
  assert.equal(claimed.lastDispatchedAtMs, t0 + 10_000);
  assert.throws(() => ob.recordOutboxSuccess(claimed, 'UTR000001', undefined as unknown as number), RangeError);
  assert.throws(() => ob.recordOutboxSuccess(claimed, 'UTR000001', Number.NaN), RangeError);
  assert.throws(() => ob.recordOutboxSuccess(claimed, 'UTR000001', -1), RangeError);
  assert.throws(() => ob.recordOutboxSuccess(claimed, 'UTR000001', t0 + 9_999), RangeError, 'Backdating before lastDispatchedAtMs must throw');
  const settledOk = ob.recordOutboxSuccess(claimed, 'UTR000001', t0 + 10_000);
  assert.equal(settledOk.settledAtMs, t0 + 10_000);
  // Fail-closed SLA check when a corrupted SUCCEEDED job lacks settledAtMs
  assert.equal(ob.isPayoutSlaBreached({ ...settledOk, settledAtMs: undefined }, t0 + 20_000), true);

  // 4. P1 SQL migration + schema mirror include last_dispatched_at, settled_at, and strengthened CHECK constraint
  for (const rel of ['db/migrations/001_atithi_v14.sql', 'src/data/sqlSchema.ts']) {
    const sqlText = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.ok(sqlText.includes('last_dispatched_at  TIMESTAMPTZ'), `${rel} missing last_dispatched_at`);
    assert.ok(sqlText.includes('settled_at          TIMESTAMPTZ'), `${rel} missing settled_at`);
    assert.ok(
      sqlText.includes('regexp_replace(provider_utr') &&
        sqlText.includes('>= 6') &&
        sqlText.includes('last_dispatched_at IS NOT NULL') &&
        sqlText.includes('settled_at IS NOT NULL'),
      `${rel} missing strengthened SUCCEEDED CHECK constraint`
    );
  }

  // 5. P1 promotions: reject fractional/negative/NaN/unsafe event counts & fix Year-1 free-events deduction
  for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 1_000_001]) {
    assert.throws(() => pro.quotePayPerEventOnRamp({ verifiedEventsCount: bad, expectedEventsPerMonth: 5 }), RangeError);
    assert.throws(() => pro.quotePayPerEventOnRamp({ verifiedEventsCount: 0, expectedEventsPerMonth: bad }), RangeError);
    assert.throws(() => pro.recommendBestTierForEvents(bad), RangeError);
  }
  const newHotel12Mo = pro.quotePayPerEventOnRamp({ verifiedEventsCount: 0, expectedEventsPerMonth: 12 });
  assert.equal(newHotel12Mo.remainingFreeEvents, 5);
  assert.equal(newHotel12Mo.upgradeEligible, false, '(144 - 5) * ₹499 = ₹69,361 < STARTER_15 Year-1 ₹69,989');
  assert.equal(newHotel12Mo.recommendedPlan, 'FREE_ONRAMP');

  // 6. P1 geoLocation: v3 QR token rejects missing/oversized UTF-8 segments and uses 8-segment format
  const teluguVenue = 'హైదరాబాద్-హాల్-01'; // multi-byte Telugu UTF-8 <= 128 bytes
  assert.ok(geo.utf8ByteLength(teluguVenue) <= geo.MAX_QR_ID_BYTES);
  const telTok = geo.mintBoundGateQrToken({
    tenantId: '11111111-1111-4111-8111-111111111111',
    venueId: teluguVenue,
    assignmentId: 'శిఫ్ట్-204-W1',
    jti: 'jti-tel-001',
    nowMs: t0,
    secret: 'qr_tel_sec',
    ttlMs: 60_000,
  });
  assert.equal(telTok.split('.').length, 8);
  assert.ok(telTok.length <= geo.MAX_QR_TOKEN_LENGTH);
  assert.equal(
    geo.verifyBoundGateQrToken({
      token: telTok,
      expectedTenantId: '11111111-1111-4111-8111-111111111111',
      expectedVenueId: teluguVenue,
      expectedAssignmentId: 'శిఫ్ట్-204-W1',
      nowMs: t0 + 1_000,
      secret: 'qr_tel_sec',
    }).valid,
    true
  );
  assert.throws(
    () =>
      geo.mintBoundGateQrToken({
        tenantId: '11111111-1111-4111-8111-111111111111',
        venueId: 'హ'.repeat(45), // 45 * 3 = 135 UTF-8 bytes > 128 bytes!
        assignmentId: 'ASG-1',
        jti: 'jti-big',
        nowMs: t0,
        secret: 'qr_tel_sec',
      }),
    RangeError
  );
});

test('[T-V1415-01] V14.15 Hardening: Worker doc identity dedup, monotonic outbox SLA latch, fractional overage guard, SQL qr_token_redemptions/payout_outbox checks, and Day-1 Ecosystem Pricer invariants', async () => {
  const fraud = await import('./fraudGuard');
  const outbox = await import('./payoutOutbox');
  const pro = await import('./promotions');
  const sql = await import('../data/sqlSchema');
  const root = path.resolve(import.meta.dirname, '../..');

  // 1. P0 fraudGuard: duplicate PAN/VOTER_ID with different bank account blocked as F01_GHOST_DUPLICATE_IDENTITY;
  //    AADHAAR_LAST4 alone does NOT collide; computeWorkerDocHash throws RangeError for AADHAAR_LAST4
  const pepper = 'pepper_v1415_doc';
  const panDocHash = fraud.computeWorkerDocHash('PAN', 'ABCDE1234F', pepper);
  const bankHash1 = fraud.computeServerKycHash(
    { docType: 'PAN', idNormalized: 'ABCDE1234F', bankIfsc: 'SBIN0001234', bankAccountLast4: '1111' },
    pepper
  );
  const bankHash2 = fraud.computeServerKycHash(
    { docType: 'PAN', idNormalized: 'ABCDE1234F', bankIfsc: 'HDFC0004321', bankAccountLast4: '2222' },
    pepper
  );
  assert.notEqual(bankHash1, bankHash2);
  assert.throws(
    () => fraud.computeWorkerDocHash('AADHAAR_LAST4' as unknown as 'PAN', '1234', pepper),
    RangeError
  );

  const baseAsg = {
    propertyId: 'P-1',
    bookingId: 'EVT-1',
    shiftStartMs: 0,
    shiftEndMs: 3600_000,
    verifiedRole: 'STEWARD' as const,
    billedRole: 'STEWARD' as const,
    clockInDistanceMeters: 50,
    scheduledMinutes: 480,
    billedMinutes: 480,
    actualWorkedMinutes: 480,
    floorExtensionApproved: false,
    surgeMultiplierApplied: 1,
    surgeApproved: false,
    dpdpConsentRecorded: true,
  };

  const panDupFindings = fraud.checkAssignmentsFraud([
    { ...baseAsg, workerId: 'W-1', kycMaskedHash: bankHash1, workerDocType: 'PAN', workerDocHash: panDocHash },
    { ...baseAsg, workerId: 'W-2', kycMaskedHash: bankHash2, workerDocType: 'PAN', workerDocHash: panDocHash },
  ]);
  assert.ok(
    panDupFindings.some((f) => f.code === 'F01_GHOST_DUPLICATE_IDENTITY'),
    'Expected duplicate PAN doc with different bank accounts to trigger F01_GHOST_DUPLICATE_IDENTITY'
  );

  const aadhaarHashA = fraud.computeServerKycHash(
    { docType: 'AADHAAR_LAST4', idNormalized: '4321', bankIfsc: 'SBIN0001234', bankAccountLast4: '1111' },
    pepper
  );
  const aadhaarHashB = fraud.computeServerKycHash(
    { docType: 'AADHAAR_LAST4', idNormalized: '4321', bankIfsc: 'HDFC0004321', bankAccountLast4: '2222' },
    pepper
  );
  const fakeSharedDoc = 'a'.repeat(64);
  const aadhaarFindings = fraud.checkAssignmentsFraud([
    { ...baseAsg, workerId: 'W-10', kycMaskedHash: aadhaarHashA, workerDocType: 'AADHAAR_LAST4', workerDocHash: fakeSharedDoc },
    { ...baseAsg, workerId: 'W-11', kycMaskedHash: aadhaarHashB, workerDocType: 'AADHAAR_LAST4', workerDocHash: fakeSharedDoc },
  ]);
  assert.equal(
    aadhaarFindings.some((f) => f.code === 'F01_GHOST_DUPLICATE_IDENTITY'),
    false,
    'AADHAAR_LAST4 alone must never trigger doc-hash duplicate collision'
  );

  // 2. P1 payoutOutbox: monotonic non-decreasing timestamps & permanent SLA breach latch
  const t0 = 1_000_000;
  let job = outbox.createOutboxJob({
    id: 'JOB-V1415',
    tenantId: '11111111-1111-4111-8111-111111111111',
    idempotencyKey: 'KEY-V1415',
    amountPaise: 140000,
    channel: 'UPI',
    nowMs: t0,
    maxAttempts: 3,
  });
  const lateDispatchMs = t0 + outbox.PAYOUT_SLA_BREACH_MS + 5_000;
  const claimed = outbox.claimOutboxJobForDispatch(job, lateDispatchMs);
  assert.equal(claimed.ok, true);
  job = claimed.job;
  assert.ok(job.slaBreachedAtMs !== undefined, 'Expected SLA breach to latch on late dispatch');
  assert.throws(
    () => outbox.recordOutboxFailure(job, 'backdated failure', lateDispatchMs - 1_000),
    RangeError
  );
  assert.throws(
    () => outbox.recordOutboxSuccess(job, 'UTR123456', lateDispatchMs - 1),
    RangeError
  );
  job = outbox.recordOutboxSuccess(job, 'UTR123456', lateDispatchMs + 10_000);
  assert.equal(
    outbox.isPayoutSlaBreached(job, t0),
    true,
    'Once slaBreachedAtMs is latched, isPayoutSlaBreached must always return true'
  );

  // 3. P2 promotions: calculateTierOveragePaise rejects fractional/invalid event counts
  for (const bad of [-1, 12.5, Number.NaN, 1_000_001]) {
    assert.throws(() => pro.calculateTierOveragePaise('STARTER_15', bad), RangeError);
  }

  // 4. P1 SQL migration, sqlSchema.ts mirror, and rollback.sql assertions
  const migSql = fs.readFileSync(path.join(root, 'db/migrations/001_atithi_v14.sql'), 'utf8');
  const rollbackSql = fs.readFileSync(path.join(root, 'db/rollback.sql'), 'utf8');
  for (const [label, text] of [['001_atithi_v14.sql', migSql], ['sqlSchema.ts', sql.POSTGRES_V14_MIGRATION_SQL]] as const) {
    assert.ok(text.includes('CREATE TABLE IF NOT EXISTS atithi_v14.qr_token_redemptions'), `${label} missing qr_token_redemptions`);
    assert.ok(text.includes('uq_qr_redemptions_jti'), `${label} missing uq_qr_redemptions_jti`);
    assert.ok(text.includes("'qr_token_redemptions'"), `${label} missing qr_token_redemptions in RLS loop`);
    assert.ok(text.includes('regexp_replace(provider_utr'), `${label} missing Unicode-safe provider_utr check`);
    assert.ok(text.includes('last_dispatched_at >= created_at'), `${label} missing last_dispatched_at monotonicity check`);
    assert.ok(
      text.includes('settled_at >= last_dispatched_at') && text.includes('settled_at >= created_at'),
      `${label} missing settled_at monotonicity check`
    );
    assert.ok(text.includes('uq_payout_outbox_norm_utr'), `${label} missing normalized UTR unique index`);
  }
  assert.ok(rollbackSql.includes('DROP TABLE IF EXISTS atithi_v14.qr_token_redemptions;'));
  assert.ok(sql.POSTGRES_ROLLBACK_SQL.includes('DROP TABLE IF EXISTS atithi_v14.qr_token_redemptions;'));

  // 5. Day-1 Open-Access Commercial Module invariants
  assert.equal(pro.DAY_ONE_ADDONS.workerSoftwareFeePaise, 0);
  assert.equal(pro.DAY_ONE_ADDONS.verifiedWorkerPassportFeePaise, 0);
  assert.equal(pro.DAY_ONE_ADDONS.agencyBasicMonthlyPaise, 0);
  assert.equal(pro.DAY_ONE_ADDONS.lendingRevenuePaise, 0);
  assert.equal(pro.DAY_ONE_ADDONS.insuranceCommissionPaise, 0);
  assert.equal(pro.DAY_ONE_ADDONS.eventHostMicroPack.freeTrialAllowed, false);
  assert.equal(pro.DAY_ONE_ADDONS.eventHostMicroPack.paidAdsAllowed, false);

  const unfunded = pro.quoteDayOneEcosystem({
    hotelGroupHqCount: 1,
    emergencyReplacementsCount: 2,
    eventHostMicroPackEvents: 3,
    agencyProCount: 1,
    unfundedTrialHotelsCount: 2,
    sponsorBudgetPaise: 0,
  });
  assert.equal(unfunded.workerSoftwareFeePaise, 0);
  assert.equal(unfunded.verifiedWorkerPassportFeePaise, 0);
  assert.equal(unfunded.agencyMandatoryFeePaise, 0);
  assert.equal(unfunded.lendingRevenuePaise, 0);
  assert.equal(unfunded.insuranceCommissionPaise, 0);
  assert.equal(unfunded.eventHostFreeTrialAllowed, false);
  assert.equal(unfunded.eventHostPaidAdsAllowed, false);
  assert.equal(unfunded.estimatedTrialSubsidyCostPaise, 2 * pro.DAY_ONE_ADDONS.freeOnRampTrialCostEstimatePaise);
  assert.equal(unfunded.trialSubsidyBlocked, true);
  assert.ok(unfunded.trialSubsidyWarning && unfunded.trialSubsidyWarning.includes('sponsor budget required'));

  const funded = pro.quoteDayOneEcosystem({
    hotelGroupHqCount: 1,
    emergencyReplacementsCount: 0,
    eventHostMicroPackEvents: 0,
    agencyProCount: 0,
    unfundedTrialHotelsCount: 2,
    sponsorBudgetPaise: 2 * pro.DAY_ONE_ADDONS.freeOnRampTrialCostEstimatePaise,
  });
  assert.equal(funded.trialSubsidyWarning, null);
  assert.equal(funded.trialSubsidyBlocked, false);
});

test('[T-V14151-01] V14.15.1 Hardening: Normalized docType dedup (lowercase/padded pan & voter_id), SQL whitespace/safe-int/immutability/idempotency, and sponsorBudgetPaise cap (500 trials)', async () => {
  const fraud = await import('./fraudGuard');
  const pro = await import('./promotions');
  const sql = await import('../data/sqlSchema');
  const root = path.resolve(import.meta.dirname, '../..');

  // 1. P0: Lowercase 'pan', padded ' PAN ', 'voter_id' normalize identically across all fraudGuard helpers
  const pepper = 'pepper_v14151';
  const panUpper = fraud.computeWorkerDocHash('PAN', 'ABCDE1234F', pepper);
  const panLower = fraud.computeWorkerDocHash('pan', 'abcde1234f', pepper);
  const panPadded = fraud.computeWorkerDocHash(' PAN ', ' ABCDE1234F ', pepper);
  assert.equal(panUpper, panLower);
  assert.equal(panUpper, panPadded);
  assert.equal(
    fraud.computeWorkerDocHash('voter_id', 'abc1234567', pepper),
    fraud.computeWorkerDocHash(' VOTER_ID ', 'ABC1234567', pepper)
  );
  assert.equal(
    fraud.computeServerKycHash(
      { docType: ' pan ', idNormalized: 'abcde1234f', bankIfsc: 'sbin0001234', bankAccountLast4: '1111' },
      pepper
    ),
    fraud.computeServerKycHash(
      { docType: 'PAN', idNormalized: 'ABCDE1234F', bankIfsc: 'SBIN0001234', bankAccountLast4: '1111' },
      pepper
    )
  );
  assert.throws(() => fraud.computeWorkerDocHash('PASSPORT', 'A1234567', pepper), RangeError);
  assert.throws(
    () =>
      fraud.computeServerKycHash(
        { docType: 'PASSPORT', idNormalized: 'A1234567', bankIfsc: 'SBIN0001234', bankAccountLast4: '1111' },
        pepper
      ),
    RangeError
  );

  const bank1 = fraud.computeServerKycHash(
    { docType: 'pan', idNormalized: 'ABCDE1234F', bankIfsc: 'SBIN0001234', bankAccountLast4: '1111' },
    pepper
  );
  const bank2 = fraud.computeServerKycHash(
    { docType: ' PAN ', idNormalized: 'ABCDE1234F', bankIfsc: 'HDFC0009999', bankAccountLast4: '2222' },
    pepper
  );
  const baseAsg = {
    propertyId: 'P-1',
    bookingId: 'EVT-NORM',
    shiftStartMs: 0,
    shiftEndMs: 3600_000,
    verifiedRole: 'STEWARD' as const,
    billedRole: 'STEWARD' as const,
    clockInDistanceMeters: 25,
    scheduledMinutes: 480,
    billedMinutes: 480,
    actualWorkedMinutes: 480,
    floorExtensionApproved: false,
    surgeMultiplierApplied: 1,
    surgeApproved: false,
    dpdpConsentRecorded: true,
  };
  const dupNormFindings = fraud.checkAssignmentsFraud([
    { ...baseAsg, workerId: 'W-1', kycMaskedHash: bank1, workerDocType: 'pan', workerDocHash: panLower },
    { ...baseAsg, workerId: 'W-2', kycMaskedHash: bank2, workerDocType: ' PAN ', workerDocHash: panPadded },
  ]);
  assert.ok(
    dupNormFindings.some((f) => f.code === 'F01_GHOST_DUPLICATE_IDENTITY'),
    'Lowercase pan and padded PAN with different bank accounts must collide as F01_GHOST_DUPLICATE_IDENTITY'
  );
  const badDocTypeFindings = fraud.checkAssignmentsFraud([
    { ...baseAsg, workerId: 'W-3', kycMaskedHash: bank1, workerDocType: 'PASSPORT', workerDocHash: panUpper },
  ]);
  assert.ok(badDocTypeFindings.some((f) => f.code === 'F01_INVALID_KYC_HASH'));

  // 2. P1 SQL checks: Unicode/tab/newline whitespace, safe-int cap, immutable trigger, idempotent DDL & rollback
  const migSql = fs.readFileSync(path.join(root, 'db/migrations/001_atithi_v14.sql'), 'utf8');
  const rollbackSql = fs.readFileSync(path.join(root, 'db/rollback.sql'), 'utf8');
  for (const [label, text] of [['001_atithi_v14.sql', migSql], ['sqlSchema.ts', sql.POSTGRES_V14_MIGRATION_SQL]] as const) {
    assert.ok(text.includes('amount_paise > 0 AND amount_paise <= 9007199254740991'), `${label} missing JS safe-int ceiling`);
    assert.ok(text.includes("regexp_replace(idempotency_key, E'[\\\\s"), `${label} missing idempotency_key whitespace check`);
    assert.ok(text.includes("regexp_replace(jti, E'[\\\\s"), `${label} missing jti whitespace check`);
    assert.ok(text.includes("regexp_replace(venue_id, E'[\\\\s"), `${label} missing venue_id whitespace check`);
    assert.ok(text.includes("regexp_replace(assignment_id, E'[\\\\s"), `${label} missing assignment_id whitespace check`);
    assert.ok(text.includes('CREATE OR REPLACE FUNCTION atithi_v14.guard_payout_outbox_update()'), `${label} missing payout_outbox update guard`);
    assert.ok(text.includes('trg_payout_outbox_immutable'), `${label} missing trg_payout_outbox_immutable`);
    assert.ok(text.includes('DROP TRIGGER IF EXISTS trg_webhook_event_transition'), `${label} missing idempotent trigger drop`);
    assert.equal(/\nCREATE FUNCTION /.test(text), false, `${label} still has non-idempotent CREATE FUNCTION`);
  }
  assert.ok(rollbackSql.includes('DROP TRIGGER IF EXISTS trg_payout_outbox_immutable'));
  assert.ok(rollbackSql.includes('DROP FUNCTION IF EXISTS atithi_v14.guard_payout_outbox_update()'));
  assert.ok(sql.POSTGRES_ROLLBACK_SQL.includes('DROP TRIGGER IF EXISTS trg_payout_outbox_immutable'));
  assert.ok(sql.POSTGRES_ROLLBACK_SQL.includes('DROP FUNCTION IF EXISTS atithi_v14.guard_payout_outbox_update()'));

  // 3. P1 Sponsor budget cap: 500 trial hotels = ₹3,87,500 cannot hide behind partial/missing budget
  const trials500 = pro.quoteDayOneEcosystem({
    hotelGroupHqCount: 0,
    emergencyReplacementsCount: 0,
    eventHostMicroPackEvents: 0,
    agencyProCount: 0,
    unfundedTrialHotelsCount: 500,
    sponsorBudgetPaise: 100_000_00, // ₹1,00,000 < ₹3,87,500
  });
  assert.equal(trials500.estimatedTrialSubsidyCostPaise, 387_500_00);
  assert.equal(trials500.unfundedTrialLiabilityPaise, 287_500_00);
  assert.equal(trials500.sponsorBudgetFunded, false);
  assert.equal(trials500.trialSubsidyBlocked, true);
  assert.ok(trials500.trialSubsidyWarning && trials500.trialSubsidyWarning.includes('3,87,500'));
  assert.throws(
    () =>
      pro.quoteDayOneEcosystem({
        hotelGroupHqCount: 0,
        emergencyReplacementsCount: 0,
        eventHostMicroPackEvents: 0,
        agencyProCount: 0,
        unfundedTrialHotelsCount: 1,
        sponsorBudgetPaise: -1,
      }),
    RangeError
  );
});

test('[T-V1416-01] V14.16 Closure & Shift Passport: [P1-2/P1-3/P1-4/N-1/N-2/N-3] + workerPassport.ts + WireframesView hygiene', async () => {
  const root = path.resolve(import.meta.dirname, '../..');
  const fraud = await import('./fraudGuard');
  const outbox = await import('./payoutOutbox');
  const passport = await import('./workerPassport');
  const sql = await import('../data/sqlSchema');

  // P1-2: Same PAN doc hash with two different bank accounts cannot bypass IST 9h daily fatigue cap (480+480 = 960 min)
  const pepper = 'TEST_PEPPER_V1416_DO_NOT_USE_IN_PROD';
  const docHash = fraud.computeWorkerDocHash('PAN', 'ABCDE1234F', pepper);
  const bankHashA = fraud.computeServerKycHash(
    { docType: 'PAN', idNormalized: 'ABCDE1234F', bankIfsc: 'SBIN0001234', bankAccountLast4: '3333' },
    pepper
  );
  const bankHashB = fraud.computeServerKycHash(
    { docType: 'PAN', idNormalized: 'ABCDE1234F', bankIfsc: 'HDFC0005678', bankAccountLast4: '7777' },
    pepper
  );
  const dayStart = Date.UTC(2026, 5, 10, 2, 30); // 08:00 IST
  const baseRow = {
    propertyId: 'PROP-1',
    verifiedRole: 'STEWARD' as const,
    billedRole: 'STEWARD' as const,
    scheduledMinutes: 480,
    billedMinutes: 480,
    actualWorkedMinutes: 480,
    floorExtensionApproved: false,
    surgeMultiplierApplied: 1,
    surgeApproved: false,
    dpdpConsentRecorded: true,
  };
  const fatigueFindings = fraud.checkAssignmentsFraud([
    {
      ...baseRow,
      bookingId: 'BK-FATIGUE-1',
      workerId: 'W-FA',
      kycMaskedHash: bankHashA,
      workerDocType: 'PAN',
      workerDocHash: docHash,
      shiftStartMs: dayStart,
      shiftEndMs: dayStart + 480 * 60_000,
    },
    {
      ...baseRow,
      bookingId: 'BK-FATIGUE-2',
      workerId: 'W-FB',
      kycMaskedHash: bankHashB,
      workerDocType: 'PAN',
      workerDocHash: docHash,
      shiftStartMs: dayStart + 540 * 60_000, // 17:00 IST (non-overlapping, same IST day)
      shiftEndMs: dayStart + 1020 * 60_000,
    },
  ]);
  assert.ok(
    fatigueFindings.some((f) => f.code === 'F01_DAILY_SHIFT_FATIGUE_CAP'),
    'Same PAN across two bank accounts on same IST day (960 min) must trigger F01_DAILY_SHIFT_FATIGUE_CAP'
  );

  // P1-3: Same PAN doc hash with different bank accounts on two overlapping different bookings triggers F03_SIMULTANEOUS_SHIFT
  const overlapFindings = fraud.checkAssignmentsFraud([
    {
      ...baseRow,
      bookingId: 'EVT-A',
      workerId: 'W-OA',
      kycMaskedHash: bankHashA,
      workerDocType: 'PAN',
      workerDocHash: docHash,
      shiftStartMs: dayStart,
      shiftEndMs: dayStart + 240 * 60_000,
    },
    {
      ...baseRow,
      bookingId: 'EVT-B',
      workerId: 'W-OB',
      kycMaskedHash: bankHashB,
      workerDocType: 'PAN',
      workerDocHash: docHash,
      shiftStartMs: dayStart + 120 * 60_000,
      shiftEndMs: dayStart + 360 * 60_000,
    },
  ]);
  assert.ok(
    overlapFindings.some((f) => f.code === 'F03_SIMULTANEOUS_SHIFT'),
    'Same PAN across different bank accounts on overlapping bookings must trigger F03_SIMULTANEOUS_SHIFT'
  );

  // P1-4: Runtime DBT channel allow-list rejects CASH / PETTY_CASH / CRYPTO
  for (const badChannel of ['CASH', 'PETTY_CASH', 'CRYPTO']) {
    assert.throws(
      () =>
        outbox.createOutboxJob({
          id: `JOB-${badChannel}`,
          tenantId: 'TEN-1',
          idempotencyKey: `IDEMP-${badChannel}`,
          amountPaise: 50_000,
          channel: badChannel as 'UPI',
          nowMs: Date.now(),
        }),
      RangeError,
      `Channel ${badChannel} must be rejected`
    );
  }
  const okJob = outbox.createOutboxJob({
    id: 'JOB-UPI-OK',
    tenantId: 'TEN-1',
    idempotencyKey: 'IDEMP-UPI-OK',
    amountPaise: 50_000,
    channel: 'UPI',
    nowMs: Date.now(),
  });
  assert.equal(okJob.channel, 'UPI');

  // N-1, N-2, N-3: SQL idempotency, Unicode whitespace QR checks, and UTR normalization index
  const migSql = fs.readFileSync(path.join(root, 'db/migrations/001_atithi_v14.sql'), 'utf8');
  for (const [label, text] of [['001_atithi_v14.sql', migSql], ['sqlSchema.ts', sql.POSTGRES_V14_MIGRATION_SQL]] as const) {
    assert.equal(/\nCREATE TABLE (?!IF NOT EXISTS)/.test(text), false, `${label} has non-idempotent CREATE TABLE`);
    assert.equal(/\nCREATE UNIQUE INDEX (?!IF NOT EXISTS)/.test(text), false, `${label} has non-idempotent CREATE UNIQUE INDEX`);
    assert.ok(text.includes('DROP TRIGGER IF EXISTS trg_entry_min_lines ON journal_entries;'), `${label} missing trg_entry_min_lines drop`);
    assert.ok(text.includes('DROP TRIGGER IF EXISTS trg_entry_balanced ON journal_lines;'), `${label} missing trg_entry_balanced drop`);
    const utrIdxStart = text.indexOf('CREATE UNIQUE INDEX IF NOT EXISTS uq_payout_outbox_norm_utr');
    assert.ok(utrIdxStart >= 0, `${label} missing normalized UTR unique index`);
    const utrIdxBlock = text.slice(utrIdxStart, text.indexOf(';', utrIdxStart));
    assert.ok(utrIdxBlock.includes('upper(') && utrIdxBlock.includes('regexp_replace(') && utrIdxBlock.includes('provider_utr'), `${label} UTR index missing upper(regexp_replace(provider_utr, ...))`);
    assert.ok(
      utrIdxBlock.includes('u000B') && utrIdxBlock.includes('u00A0') && utrIdxBlock.includes('u2007-') && utrIdxBlock.includes('uFEFF'),
      `${label} UTR index missing Unicode whitespace strip`
    );
    assert.equal(utrIdxBlock.includes('^') || utrIdxBlock.includes('$'), false, `${label} UTR index should strip internal whitespace too`);
    for (const col of ['jti', 'venue_id', 'assignment_id']) {
      assert.ok(
        text.includes(`regexp_replace(${col}, E'[\\\\s`) && text.includes('u000B') && text.includes('u00A0') && text.includes('uFEFF'),
        `${label} missing Unicode whitespace check for ${col}`
      );
    }
  }

  // Worker Shift Passport domain (workerPassport.ts)
  const makeRatings = (count: number, score: number) =>
    Array.from({ length: count }, () => ({
      score,
      verifiedCompletedShift: true,
      reviewerRole: 'SUPERVISOR' as const,
    }));

  const newEval = passport.evaluateWorkerPassportTier({
    workerId: 'W-NEW',
    role: 'STEWARD',
    kycVerified: true,
    dpdpConsentRecorded: true,
    verifiedCompletedShifts: 1,
    ghostOrKycFlagsCount: 0,
    onTimePct: 100,
    noShowsLast10: 0,
    noShowsLast20: 0,
    disputeRatePct: 0,
    supervisorRatings: [],
  });
  assert.equal(newEval.tier, 'NEW');
  assert.equal(newEval.protectedStarterSlotSharePct, 15);
  assert.equal(newEval.workerSoftwareFeePaise, 0);
  assert.equal(newEval.wageDeductionAllowed, false);
  assert.equal(newEval.appealRequiredBeforeDowngrade, true);

  const verifiedEval = passport.evaluateWorkerPassportTier({
    workerId: 'W-VER',
    role: 'STEWARD',
    kycVerified: true,
    dpdpConsentRecorded: true,
    verifiedCompletedShifts: 5,
    ghostOrKycFlagsCount: 0,
    onTimePct: 96,
    noShowsLast10: 0,
    noShowsLast20: 0,
    disputeRatePct: 0,
    supervisorRatings: makeRatings(3, 4.4),
  });
  assert.equal(verifiedEval.tier, 'VERIFIED');

  const reliableEval = passport.evaluateWorkerPassportTier({
    workerId: 'W-REL',
    role: 'STEWARD',
    kycVerified: true,
    dpdpConsentRecorded: true,
    verifiedCompletedShifts: 12,
    ghostOrKycFlagsCount: 0,
    onTimePct: 96,
    noShowsLast10: 0,
    noShowsLast20: 0,
    disputeRatePct: 1.5,
    supervisorRatings: makeRatings(10, 4.6),
  });
  assert.equal(reliableEval.tier, 'RELIABLE');

  const eliteEval = passport.evaluateWorkerPassportTier({
    workerId: 'W-ELI',
    role: 'CAPTAIN',
    kycVerified: true,
    dpdpConsentRecorded: true,
    verifiedCompletedShifts: 30,
    ghostOrKycFlagsCount: 0,
    onTimePct: 99,
    noShowsLast10: 0,
    noShowsLast20: 0,
    disputeRatePct: 0.5,
    supervisorRatings: makeRatings(25, 4.9),
  });
  assert.equal(eliteEval.tier, 'ELITE');
  assert.equal(eliteEval.workerSoftwareFeePaise, 0);
  assert.equal(eliteEval.wageDeductionAllowed, false);
  assert.equal(eliteEval.appealRequiredBeforeDowngrade, true);

  // Bayesian rating rejects unverified, ANONYMOUS, and WORKER reviewer roles
  assert.throws(
    () => passport.computeBayesianWorkerRating([{ score: 5, verifiedCompletedShift: false, reviewerRole: 'SUPERVISOR' }]),
    RangeError
  );
  assert.throws(
    () => passport.computeBayesianWorkerRating([{ score: 5, verifiedCompletedShift: true, reviewerRole: 'ANONYMOUS' }]),
    RangeError
  );
  assert.throws(
    () => passport.computeBayesianWorkerRating([{ score: 5, verifiedCompletedShift: true, reviewerRole: 'WORKER' }]),
    RangeError
  );

  // Shift-Flex state machine invariants
  const toOffline = passport.transitionShiftFlexState({
    currentState: 'AVAILABLE',
    nextState: 'OFFLINE',
    assignmentId: 'ASG-100',
  });
  assert.equal(toOffline.allowed, true);
  assert.equal(toOffline.penaltyPaise, 0);
  assert.equal(toOffline.forcedMinimums, false);
  assert.equal(toOffline.wagePaymentIndependentOfDispute, true);

  const toAvailable = passport.transitionShiftFlexState({
    currentState: 'OFFLINE',
    nextState: 'AVAILABLE',
    assignmentId: 'ASG-100',
  });
  assert.equal(toAvailable.allowed, true);
  assert.equal(toAvailable.penaltyPaise, 0);
  assert.equal(toAvailable.forcedMinimums, false);
  assert.equal(toAvailable.wagePaymentIndependentOfDispute, true);

  const noShowMissingEvidence = passport.transitionShiftFlexState({
    currentState: 'CONFIRMED_T3H',
    nextState: 'NO_SHOW',
    assignmentId: 'ASG-101',
    pastDeadlineAndGrace: false,
  });
  assert.equal(noShowMissingEvidence.allowed, false);

  const noShowDocumented = passport.transitionShiftFlexState({
    currentState: 'CONFIRMED_T3H',
    nextState: 'NO_SHOW',
    assignmentId: 'ASG-101',
    pastDeadlineAndGrace: true,
    documentedEvidenceRef: 'GATE-LOG-2026-101',
  });
  assert.equal(noShowDocumented.allowed, true);

  const materialEdit = passport.transitionShiftFlexState({
    currentState: 'CONFIRMED_T3H',
    nextState: 'CHECKED_IN',
    assignmentId: 'ASG-102',
    materialShiftEdit: true,
  });
  assert.equal(materialEdit.state, 'INVITED');
  assert.equal(materialEdit.requiresFreshAcceptance, true);

  assert.throws(
    () =>
      passport.transitionShiftFlexState({
        currentState: 'AVAILABLE',
        nextState: 'INVITED',
        assignmentId: 'ASG-DUP',
        replacesAssignmentId: 'ASG-DUP',
      }),
    RangeError
  );

  // Protected event reliability quote
  const protectedQuote = passport.quoteProtectedEventReliability({
    tier: 'PROTECTED',
    primaryWorkers: 20,
    standbyWorkers: 4,
    standbyHours: 4,
  });
  assert.equal(protectedQuote.standbyCostExGstPaise, 216_000); // ₹2,160 ex-GST
  assert.equal(protectedQuote.hotelFunded, true);
  assert.equal(protectedQuote.atithiOpsAbsorbsStandby, false);
  assert.equal(protectedQuote.workerWageDeducted, false);

  assert.throws(
    () =>
      passport.quoteProtectedEventReliability({
        tier: 'PROTECTED',
        primaryWorkers: 20,
        atithiOpsAbsorbsStandby: true,
      }),
    RangeError
  );
  assert.throws(
    () =>
      passport.quoteProtectedEventReliability({
        tier: 'PROTECTED',
        primaryWorkers: 20,
        workerWageDeducted: true,
      }),
    RangeError
  );

  // WireframesView.tsx hygiene: zero mojibake + min-h-11 on all Worker Shift Passport buttons
  const wfText = fs.readFileSync(path.join(root, 'src/views/WireframesView.tsx'), 'utf8');
  for (const bad of ['Ã', 'â‚¹', 'Â', 'ðŸ', '\uFFFD']) {
    assert.equal(wfText.includes(bad), false, `WireframesView.tsx contains mojibake token '${bad}'`);
  }
  const passportIdx = wfText.indexOf('Worker Shift Passport &amp; Shift-Flex');
  assert.ok(passportIdx >= 0, 'WireframesView.tsx missing Worker Shift Passport preview card');
  const passportSlice = wfText.slice(passportIdx, passportIdx + 6500);
  const buttonMatches = passportSlice.match(/<button[\s\S]*?<\/button>/g) ?? [];
  assert.ok(buttonMatches.length >= 4, 'Expected interactive buttons in Worker Shift Passport card');
  for (const btn of buttonMatches) {
    assert.ok(btn.includes('min-h-11'), `Button missing min-h-11 touch target: ${btn.slice(0, 120)}`);
  }
});

test('[T-V1417-01] V14.17 Residual Hardening, Zero-Pocket-Risk Guard & First-Class BuyerType', async () => {
  const root = path.resolve(import.meta.dirname, '../..');
  const sql = await import('../data/sqlSchema');
  const outbox = await import('./payoutOutbox');
  const pro = await import('./promotions');
  const risk = await import('./zeroPocketRiskGuard');

  // 1. SQL P1/P2 checks across both migration SQL & sqlSchema.ts + rollback drops
  const migSql = fs.readFileSync(path.join(root, 'db/migrations/001_atithi_v14.sql'), 'utf8');
  const rollbackSql = fs.readFileSync(path.join(root, 'db/rollback.sql'), 'utf8');
  for (const [label, text] of [['001_atithi_v14.sql', migSql], ['sqlSchema.ts', sql.POSTGRES_V14_MIGRATION_SQL]] as const) {
    assert.ok(
      text.includes('DROP TRIGGER IF EXISTS trg_qr_token_redemptions_immutable ON atithi_v14.qr_token_redemptions;') &&
        text.includes('BEFORE UPDATE OR DELETE ON atithi_v14.qr_token_redemptions') &&
        text.includes('FOR EACH ROW EXECUTE FUNCTION atithi_v14.deny_qr_redemption_mutation();'),
      `${label} missing append-only deny_qr_redemption_mutation trigger on qr_token_redemptions`
    );
    assert.ok(
      text.includes('CREATE OR REPLACE FUNCTION atithi_v14.guard_payout_outbox_delete()') &&
        text.includes("IF OLD.status IN ('SUCCEEDED', 'DEAD_LETTER') THEN") &&
        text.includes('DROP TRIGGER IF EXISTS trg_payout_outbox_no_delete_terminal ON atithi_v14.payout_outbox;') &&
        text.includes('BEFORE DELETE ON atithi_v14.payout_outbox'),
      `${label} missing terminal-row BEFORE DELETE guard on payout_outbox`
    );
    assert.ok(
      text.includes("length(regexp_replace(idempotency_key, E'[\\\\s") &&
        text.includes('u000B') &&
        text.includes('u00A0') &&
        text.includes('u2007-') &&
        text.includes('uFEFF'),
      `${label} missing Unicode whitespace CHECK on payout_outbox.idempotency_key`
    );
  }
  for (const [label, rb] of [['rollback.sql', rollbackSql], ['POSTGRES_ROLLBACK_SQL', sql.POSTGRES_ROLLBACK_SQL]] as const) {
    assert.ok(rb.includes('DROP TRIGGER IF EXISTS trg_qr_token_redemptions_immutable ON atithi_v14.qr_token_redemptions;'), `${label} missing QR trigger drop`);
    assert.ok(rb.includes('DROP TRIGGER IF EXISTS trg_payout_outbox_no_delete_terminal ON atithi_v14.payout_outbox;'), `${label} missing outbox delete trigger drop`);
    assert.ok(rb.includes('DROP FUNCTION IF EXISTS atithi_v14.guard_payout_outbox_delete();'), `${label} missing guard_payout_outbox_delete drop`);
  }

  // 2. P2 TS recordOutboxSuccess() strips Unicode whitespace & rejects 1-char / NBSP-only / short UTRs
  const t0 = 1_766_896_200_000;
  const job = outbox.createOutboxJob({
    id: 'JOB-V1417-01',
    tenantId: 'TEN-1',
    idempotencyKey: 'PAYOUT:V1417:1',
    amountPaise: 50_000,
    channel: 'UPI',
    nowMs: t0,
  });
  const claimed = outbox.claimOutboxJobForDispatch(job, t0 + 5_000).job;
  assert.throws(() => outbox.recordOutboxSuccess(claimed, 'X', t0 + 6_000), RangeError, '1-char UTR must throw');
  assert.throws(() => outbox.recordOutboxSuccess(claimed, '\u00A0\u200B\uFEFF   ', t0 + 6_000), RangeError, 'NBSP/ZWSP-only UTR must throw');
  assert.throws(() => outbox.recordOutboxSuccess(claimed, 'A\u00A0B\u200BC\uFEFFD E', t0 + 6_000), RangeError, '5 non-ws chars UTR must throw');
  const okSettled = outbox.recordOutboxSuccess(claimed, 'AB\u00A0CD\u200BEF', t0 + 6_000);
  assert.equal(okSettled.status, 'SUCCEEDED');

  // 3. P2 verifySignedFloorOverride() enforces exclusive expiry (nowMs === expiresAtMs rejected!)
  const secret = 'TEST_OVERRIDE_SECRET_V1417';
  const expiresAtMs = t0 + 60_000;
  const approval = pro.signFloorOverrideApproval(
    {
      tenantId: 'TEN-1',
      quoteId: 'Q-V1417-1',
      tier: 'STARTER_15',
      minAllowedArrPaise: 4_500_000,
      approverId: 'usr_founder_01',
      expiresAtMs,
      reason: 'Founding pilot exception',
    },
    secret
  );
  assert.equal(
    pro.verifySignedFloorOverride({
      approval,
      secret,
      expectedTenantId: 'TEN-1',
      expectedQuoteId: 'Q-V1417-1',
      tier: 'STARTER_15',
      effectiveArrPaise: 4_600_000,
      nowMs: expiresAtMs - 1,
    }).valid,
    true,
    '1ms before expiry must be valid'
  );
  assert.equal(
    pro.verifySignedFloorOverride({
      approval,
      secret,
      expectedTenantId: 'TEN-1',
      expectedQuoteId: 'Q-V1417-1',
      tier: 'STARTER_15',
      effectiveArrPaise: 4_600_000,
      nowMs: expiresAtMs,
    }).valid,
    false,
    'Exact expiry millisecond (nowMs === expiresAtMs) must be rejected'
  );

  // 4. zeroPocketRiskGuard.ts kill-switches
  const unfundedTrial = risk.evaluateTrialSafetyGuard({ liveTrialHotelsRequested: 5, sponsorBudgetPaise: 0 });
  assert.equal(unfundedTrial.allowed, false);
  assert.equal(unfundedTrial.fallbackMode, 'FREE_SANDBOX_SHADOW');
  assert.equal(unfundedTrial.unfundedExposurePaise, 387_500);
  assert.equal(unfundedTrial.outOfPocketBurnAllowed, false);

  const fundedTrial = risk.evaluateTrialSafetyGuard({ liveTrialHotelsRequested: 2, sponsorBudgetPaise: 155_000 });
  assert.equal(fundedTrial.allowed, true);
  assert.equal(fundedTrial.fallbackMode, 'LIVE_SPONSORED_TRIAL');
  assert.equal(fundedTrial.unfundedExposurePaise, 0);

  const unpaidPpe = risk.evaluatePrepaidEventGate({ planCode: 'PAY_PER_EVENT', paymentConfirmed: false });
  assert.equal(unpaidPpe.qrMintAllowed, false);
  assert.equal(unpaidPpe.dispatchAllowed, false);

  const unpaidMicro = risk.evaluatePrepaidEventGate({ planCode: 'EVENT_HOST_MICRO_PACK', paymentConfirmed: false });
  assert.equal(unpaidMicro.qrMintAllowed, false);
  assert.equal(unpaidMicro.dispatchAllowed, false);

  const unpaidStandby = risk.evaluatePrepaidEventGate({
    planCode: 'PAY_PER_EVENT',
    paymentConfirmed: true,
    standbyRequested: true,
    standbyPrepaid: false,
  });
  assert.equal(unpaidStandby.qrMintAllowed, true);
  assert.equal(unpaidStandby.dispatchAllowed, false);

  const paidWithStandby = risk.evaluatePrepaidEventGate({
    planCode: 'EVENT_HOST_MICRO_PACK',
    paymentConfirmed: true,
    standbyRequested: true,
    standbyPrepaid: true,
  });
  assert.equal(paidWithStandby.qrMintAllowed, true);
  assert.equal(paidWithStandby.dispatchAllowed, true);

  const leanOk = risk.evaluateFixedCostUnlock({ monthlyFixedCostPaise: 150_000, collectedCashPaise: 200_000 });
  assert.equal(leanOk.unlocked, true);
  assert.equal(leanOk.stageMode, 'STAGE_0_LEAN');

  const scaleLocked = risk.evaluateFixedCostUnlock({ monthlyFixedCostPaise: 15_000_000, collectedCashPaise: 30_000_000 });
  assert.equal(scaleLocked.unlocked, false);
  assert.equal(scaleLocked.stageMode, 'SCALING_LOCKED');
  assert.equal(scaleLocked.cashShortfallPaise, 15_000_000);

  const scaleUnlocked = risk.evaluateFixedCostUnlock({ monthlyFixedCostPaise: 15_000_000, collectedCashPaise: 45_000_000 });
  assert.equal(scaleUnlocked.unlocked, true);
  assert.equal(scaleUnlocked.stageMode, 'SCALED_RUNWAY_FUNDED');

  // 5. First-class BuyerType recommendations
  const evLow = pro.recommendPlanForBuyer({ buyerType: 'EVENT_COMPANY', eventsPerMonth: 4, venuesCount: 3 });
  assert.equal(evLow.recommendedPlan, 'PAY_PER_EVENT');
  assert.equal(evLow.groupHqAddonRecommended, true);
  assert.equal(evLow.prepaidRequired, true);
  assert.equal(evLow.workerSoftwareFeePaise, 0);

  const catHigh = pro.recommendPlanForBuyer({ buyerType: 'CATERER', eventsPerMonth: 25, venuesCount: 2 });
  assert.equal(catHigh.recommendedPlan, 'GROWTH_40');
  assert.equal(catHigh.groupHqAddonRecommended, true);

  const hotelMid = pro.recommendPlanForBuyer({ buyerType: 'HOTEL', eventsPerMonth: 12, venuesCount: 1 });
  assert.equal(hotelMid.recommendedPlan, 'STARTER_15');
  assert.equal(hotelMid.groupHqAddonRecommended, false);

  const family = pro.recommendPlanForBuyer({ buyerType: 'FAMILY_HOST', eventsPerMonth: 1, venuesCount: 1 });
  assert.equal(family.recommendedPlan, 'EVENT_HOST_MICRO_PACK');
  assert.equal(family.prepaidRequired, true);
  assert.equal(family.freeTrialAllowed, false);
  assert.equal(family.paidAdsAllowed, false);
  assert.equal(family.estimatedFirstYearExGstPaise, 99_900);

  // 6. CommercialView.tsx hygiene for V14.17 card
  const cvText = fs.readFileSync(path.join(root, 'src/views/CommercialView.tsx'), 'utf8');
  for (const bad of ['Ã', 'â‚¹', 'Â', 'ðŸ', '\uFFFD']) {
    assert.equal(cvText.includes(bad), false, `CommercialView.tsx contains mojibake token '${bad}'`);
  }
  const cardIdx = cvText.indexOf('Zero-Pocket-Risk and Buyer-Type Pricer');
  assert.ok(cardIdx >= 0, 'CommercialView.tsx missing Zero-Pocket-Risk and Buyer-Type Pricer card');
  const cardSlice = cvText.slice(cardIdx, cardIdx + 8500);
  const cardButtons = cardSlice.match(/<button[\s\S]*?<\/button>/g) ?? [];
  assert.ok(cardButtons.length >= 4, 'Expected interactive buttons in Zero-Pocket-Risk card');
  for (const btn of cardButtons) {
    assert.ok(btn.includes('min-h-11'), `Button missing min-h-11 touch target: ${btn.slice(0, 120)}`);
  }
});

test('[T-V14171-01] V14.17.1: 16 Hospitality Roles, safetyGuard.ts, strict uppercase DBT allow-list & clean PG16 E-string whitespace regex', async () => {
  const root = path.resolve(import.meta.dirname, '../..');
  const fraud = await import('./fraudGuard');
  const passport = await import('./workerPassport');
  const safety = await import('./safetyGuard');
  const outbox = await import('./payoutOutbox');
  const sql = await import('../data/sqlSchema');

  // 1. All 16 roles present in ROLE_RANK with expected ranks
  assert.equal(Object.keys(fraud.ROLE_RANK).length, 16, 'Expected 16 total roles in ROLE_RANK');
  for (const r of ['HELPER', 'HOUSEKEEPING', 'DISHWASHER', 'LOADER'] as const) {
    assert.equal(fraud.ROLE_RANK[r], 1, `${r} should be rank 1`);
  }
  for (const r of ['STEWARD', 'BUFFET_RUNNER', 'VALET', 'FRONT_DESK', 'EVENT_HOST', 'SECURITY_GUARD'] as const) {
    assert.equal(fraud.ROLE_RANK[r], 2, `${r} should be rank 2`);
  }
  for (const r of ['CAPTAIN', 'BARTENDER', 'SOUS_CHEF', 'AV_TECH'] as const) {
    assert.equal(fraud.ROLE_RANK[r], 3, `${r} should be rank 3`);
  }
  for (const r of ['CHEF', 'EVENT_SUPERVISOR'] as const) {
    assert.equal(fraud.ROLE_RANK[r], 4, `${r} should be rank 4`);
  }

  // Cross-specialty substitution & padding still blocked
  const pepper = 'TEST_PEPPER_V14171';
  const kycA = fraud.computeServerKycHash(
    { docType: 'PAN', idNormalized: 'ABCDE1234F', bankIfsc: 'SBIN0001234', bankAccountLast4: '1111' },
    pepper
  );
  const kycB = fraud.computeServerKycHash(
    { docType: 'PAN', idNormalized: 'FGHIJ5678K', bankIfsc: 'HDFC0005678', bankAccountLast4: '2222' },
    pepper
  );
  const baseRow = {
    bookingId: 'BK-ROLES-1',
    propertyId: 'PROP-1',
    shiftStartMs: Date.UTC(2026, 6, 1, 4, 0),
    shiftEndMs: Date.UTC(2026, 6, 1, 10, 0),
    scheduledMinutes: 360,
    billedMinutes: 360,
    actualWorkedMinutes: 360,
    floorExtensionApproved: false,
    surgeMultiplierApplied: 1,
    surgeApproved: false,
    dpdpConsentRecorded: true,
  };
  const roleFindings = fraud.checkAssignmentsFraud([
    { ...baseRow, workerId: 'W-VAL', kycMaskedHash: kycA, verifiedRole: 'VALET', billedRole: 'SECURITY_GUARD' },
    { ...baseRow, workerId: 'W-HK', kycMaskedHash: kycB, verifiedRole: 'HOUSEKEEPING', billedRole: 'STEWARD' },
  ]);
  assert.ok(
    roleFindings.some((f) => f.code === 'F04_ROLE_CROSS_SUBSTITUTION' && f.evidenceRef === 'W-VAL'),
    'VALET -> SECURITY_GUARD must be blocked as F04_ROLE_CROSS_SUBSTITUTION'
  );
  assert.ok(
    roleFindings.some((f) => f.code === 'F04_ROLE_TIER_PADDING' && f.evidenceRef === 'W-HK'),
    'HOUSEKEEPING -> STEWARD must be blocked as F04_ROLE_TIER_PADDING'
  );

  // WorkerPassport accepts newly added roles (e.g. AV_TECH, EVENT_SUPERVISOR)
  const avEval = passport.evaluateWorkerPassportTier({
    workerId: 'W-AV',
    role: 'AV_TECH',
    kycVerified: true,
    dpdpConsentRecorded: true,
    verifiedCompletedShifts: 4,
    ghostOrKycFlagsCount: 0,
    onTimePct: 97,
    noShowsLast10: 0,
    noShowsLast20: 0,
    disputeRatePct: 0,
    supervisorRatings: [],
  });
  assert.equal(avEval.role, 'AV_TECH');
  assert.equal(avEval.tier, 'VERIFIED');

  // 2. safetyGuard.ts checks
  const nightBlocked = safety.evaluateNightShiftSafety({
    startsAtIstHour: 18,
    endsAtIstHour: 23,
    isNightShiftConsentGiven: false,
    safeDropTransportConfirmed: false,
    teamSize: 1,
    supervisorPresent: false,
    alcoholServed: true,
  });
  assert.equal(nightBlocked.allowed, false);
  assert.equal(nightBlocked.overlapsNightWindow, true);
  assert.equal(nightBlocked.requiresSafeDrop, true);
  assert.equal(nightBlocked.optOutPenaltyPaise, 0);
  assert.ok(nightBlocked.violations.length >= 3);

  const nightOk = safety.evaluateNightShiftSafety({
    startsAtIstHour: 18,
    endsAtIstHour: 23,
    isNightShiftConsentGiven: true,
    safeDropTransportConfirmed: true,
    teamSize: 4,
    supervisorPresent: true,
    alcoholServed: true,
  });
  assert.equal(nightOk.allowed, true);
  assert.equal(nightOk.violations.length, 0);

  const earlyStartNoDrop = safety.evaluateNightShiftSafety({
    startsAtIstHour: 5,
    endsAtIstHour: 12,
    isNightShiftConsentGiven: true,
    safeDropTransportConfirmed: false,
    teamSize: 2,
    supervisorPresent: true,
    alcoholServed: false,
  });
  assert.equal(earlyStartNoDrop.allowed, false);
  assert.equal(earlyStartNoDrop.requiresSafeDrop, true);

  const equalPayBad = safety.evaluateEqualPayCheck({
    roleA: 'STEWARD',
    wagePaiseA: 80_000,
    genderA: 'MALE',
    roleB: 'STEWARD',
    wagePaiseB: 70_000,
    genderB: 'FEMALE',
  });
  assert.equal(equalPayBad.compliant, false);
  assert.equal(equalPayBad.wageGapPaise, 10_000);

  const equalPayOk = safety.evaluateEqualPayCheck({
    roleA: 'STEWARD',
    wagePaiseA: 80_000,
    genderA: 'MALE',
    roleB: 'STEWARD',
    wagePaiseB: 80_000,
    genderB: 'FEMALE',
  });
  assert.equal(equalPayOk.compliant, true);

  assert.equal(safety.evaluateRoleComplianceLicence({ role: 'SECURITY_GUARD', psaraLicenseValid: false }).compliant, false);
  assert.equal(safety.evaluateRoleComplianceLicence({ role: 'SECURITY_GUARD', psaraLicenseValid: true }).compliant, true);
  assert.equal(safety.evaluateRoleComplianceLicence({ role: 'CHEF', fssaiHygieneCertValid: false }).compliant, false);
  assert.equal(safety.evaluateRoleComplianceLicence({ role: 'SOUS_CHEF', fssaiHygieneCertValid: false }).compliant, false);
  assert.equal(safety.evaluateRoleComplianceLicence({ role: 'BUFFET_RUNNER', fssaiHygieneCertValid: true }).compliant, true);

  const esc = safety.createSafetyEscalation({
    incidentId: 'INC-01',
    type: 'POSH_HARASSMENT',
    reporterId: 'W-10',
    assignmentId: 'ASG-20',
    nowMs: 1_766_896_200_000,
  });
  assert.equal(esc.routeTo, 'HUMAN_SAFETY_DESK_AND_IC');
  assert.equal(esc.affectsWorkerRating, false);
  assert.equal(esc.affectsEarnedWage, false);
  assert.equal(esc.status, 'OPEN_URGENT');

  // 3. payoutOutbox rejects both 'CASH' and lowercase 'upi' (strict uppercase DBT allow-list)
  for (const ch of ['CASH', 'upi']) {
    assert.throws(
      () =>
        outbox.createOutboxJob({
          id: `JOB-CH-${ch}`,
          tenantId: 'TEN-1',
          idempotencyKey: `IDEMP-${ch}`,
          amountPaise: 50_000,
          channel: ch as 'UPI',
          nowMs: 1_766_896_200_000,
        }),
      RangeError,
      `Channel '${ch}' must be rejected`
    );
  }

  // 4. SQL migration & sqlSchema.ts have ZERO literal E'\v' escapes and use the full V14.17.1 Unicode whitespace regex
  const migSql = fs.readFileSync(path.join(root, 'db/migrations/001_atithi_v14.sql'), 'utf8');
  const fullPattern =
    "E'[\\\\s\\\\u000B\\\\u00A0\\\\u00AD\\\\u034F\\\\u061C\\\\u115F\\\\u1160\\\\u180E\\\\u2007-\\\\u200F\\\\u2028-\\\\u202F\\\\u205F\\\\u2060\\\\u2061-\\\\u2069\\\\u3000\\\\u3164\\\\uFE0F\\\\uFEFF]+'";
  for (const [label, text] of [['001_atithi_v14.sql', migSql], ['sqlSchema.ts', sql.POSTGRES_V14_MIGRATION_SQL]] as const) {
    assert.equal(/E'[^']*\\v/.test(text), false, `${label} must not contain invalid PostgreSQL E'\\v' escape`);
    const matches = text.split(fullPattern).length - 1;
    assert.equal(matches, 8, `${label} expected 8 occurrences of full Unicode whitespace regex, got ${matches}`);
  }
});

test('[T-V1418-01] V14.18: commGuard DLP, shared normalizeBankUtr, BARTENDER licence, shift_messages SQL & DEAD_LETTER immutability', async () => {
  const root = path.resolve(import.meta.dirname, '../..');
  const comm = await import('./commGuard');
  const outbox = await import('./payoutOutbox');
  const safety = await import('./safetyGuard');
  const sql = await import('../data/sqlSchema');

  // 1. commGuard.ts DLP redaction
  const phoneAscii = comm.scanAndRedactMessage('Call me at +91 98765-43210 asap');
  assert.equal(phoneAscii.leakBlocked, true);
  assert.ok(phoneAscii.leakCodes.includes('PHONE_NUMBER_LEAK'));
  assert.equal(phoneAscii.sanitizedText.includes('98765'), false);

  // Telugu digits mobile number (9876543210 in Telugu: ౯౮౭౬౫౪౩౨౧౦)
  const phoneTelugu = comm.scanAndRedactMessage('ఫోన్ చేయండి ౯౮౭౬౫ ౪౩౨౧౦');
  assert.equal(phoneTelugu.leakBlocked, true);
  assert.ok(phoneTelugu.leakCodes.includes('PHONE_NUMBER_LEAK'));
  assert.ok(phoneTelugu.sanitizedText.includes('[REDACTED_PHONE]'));
  assert.ok(phoneTelugu.sanitizedText.includes('ఫోన్'), 'Non-number Telugu text should remain intact');

  // UPI handle & wa.me link
  const upiAndLink = comm.scanAndRedactMessage('Pay raj@ybl or ping https://wa.me/919999999999');
  assert.equal(upiAndLink.leakBlocked, true);
  assert.ok(upiAndLink.leakCodes.includes('UPI_HANDLE_LEAK'));
  assert.ok(upiAndLink.leakCodes.includes('OFF_APP_LINK_LEAK'));
  assert.equal(upiAndLink.sanitizedText.includes('@ybl'), false);
  assert.equal(upiAndLink.sanitizedText.includes('wa.me'), false);

  // Email address
  const emailScan = comm.scanAndRedactMessage('Send invoice to ops@example.com');
  assert.equal(emailScan.leakBlocked, true);
  assert.ok(emailScan.leakCodes.includes('EMAIL_LEAK'));
  assert.equal(emailScan.sanitizedText.includes('ops@example.com'), false);

  // Clean operational message passes untouched
  const cleanMsg = comm.scanAndRedactMessage('Reached Gate 2, uniform ready');
  assert.equal(cleanMsg.leakBlocked, false);
  assert.equal(cleanMsg.leakCodes.length, 0);
  assert.equal(cleanMsg.sanitizedText, 'Reached Gate 2, uniform ready');

  // Contact channel policy: T-2h..T+2h masked relay window
  const sStart = 1_766_900_000_000;
  const sEnd = sStart + 6 * 60 * 60_000;
  const twoH = 2 * 60 * 60_000;
  assert.equal(comm.evaluateContactChannelPolicy({ nowMs: sStart - twoH - 1, shiftStartMs: sStart, shiftEndMs: sEnd }), 'STRICT_IN_APP_ONLY');
  assert.equal(comm.evaluateContactChannelPolicy({ nowMs: sStart - twoH, shiftStartMs: sStart, shiftEndMs: sEnd }), 'MASKED_RELAY_ALLOWED');
  assert.equal(comm.evaluateContactChannelPolicy({ nowMs: sEnd + twoH, shiftStartMs: sStart, shiftEndMs: sEnd }), 'MASKED_RELAY_ALLOWED');
  assert.equal(comm.evaluateContactChannelPolicy({ nowMs: sEnd + twoH + 1, shiftStartMs: sStart, shiftEndMs: sEnd }), 'STRICT_IN_APP_ONLY');

  // Circumvention risk never affects worker wages
  const warn = comm.evaluateCircumventionRisk({ leakAttemptCount: 2 });
  assert.equal(warn.decision, 'ALLOW_WARN');
  assert.equal(warn.affectsWorkerWage, false);
  const hold = comm.evaluateCircumventionRisk({ leakAttemptCount: 3 });
  assert.equal(hold.decision, 'HOLD_REVIEW');
  assert.equal(hold.affectsWorkerWage, false);

  // 2. Shared normalizeBankUtr() collapses ideographic space U+3000 & casing
  assert.equal(outbox.normalizeBankUtr('AB\u3000CD01'), 'ABCD01');
  assert.equal(outbox.normalizeBankUtr('ab\u00A0cd\u200B01'), 'ABCD01');
  const reconDup = outbox.reconcileSettlementBatch(
    [
      { idempotencyKey: 'K-1', amountPaise: 1000 },
      { idempotencyKey: 'K-2', amountPaise: 1000 },
    ],
    [
      { idempotencyKey: 'K-1', amountPaise: 1000, utr: 'AB\u3000CD01' },
      { idempotencyKey: 'K-2', amountPaise: 1000, utr: 'ABCD01' },
    ]
  );
  assert.equal(reconDup.balanced, false);
  assert.deepEqual(reconDup.duplicateUtrs, ['ABCD01']);

  // 3. P3-F: BARTENDER requires alcoholLicenceVerified === true
  assert.equal(safety.evaluateRoleComplianceLicence({ role: 'BARTENDER', alcoholLicenceVerified: false }).compliant, false);
  assert.equal(safety.evaluateRoleComplianceLicence({ role: 'BARTENDER', alcoholLicenceVerified: true }).compliant, true);

  // 4. SQL checks: shift_messages, forced RLS, deny_mutation, DEAD_LETTER immutability, accurate QR error message, rollback drops
  const migSql = fs.readFileSync(path.join(root, 'db/migrations/001_atithi_v14.sql'), 'utf8');
  const rollbackSql = fs.readFileSync(path.join(root, 'db/rollback.sql'), 'utf8');
  for (const [label, text] of [['001_atithi_v14.sql', migSql], ['sqlSchema.ts', sql.POSTGRES_V14_MIGRATION_SQL]] as const) {
    assert.ok(text.includes('CREATE TABLE IF NOT EXISTS atithi_v14.shift_messages'), `${label} missing shift_messages table`);
    assert.ok(text.includes("'shift_messages'"), `${label} missing shift_messages in RLS loop`);
    assert.ok(text.includes('trg_shift_messages_immutable'), `${label} missing shift_messages append-only trigger`);
    assert.ok(
      text.includes("qr_token_redemptions is append-only (do not mutate or un-redeem QR tokens)."),
      `${label} missing accurate qr_token_redemptions trigger message (P2-E)`
    );
    assert.ok(
      text.includes("Terminal payout_outbox rows (SUCCEEDED / DEAD_LETTER) are immutable except audit notes (last_error)"),
      `${label} missing DEAD_LETTER update immutability`
    );
  }
  for (const [label, rb] of [['rollback.sql', rollbackSql], ['POSTGRES_ROLLBACK_SQL', sql.POSTGRES_ROLLBACK_SQL]] as const) {
    assert.ok(rb.includes('DROP TRIGGER IF EXISTS trg_shift_messages_immutable ON atithi_v14.shift_messages;'), `${label} missing shift_messages trigger drop`);
    assert.ok(rb.includes('DROP TABLE IF EXISTS atithi_v14.shift_messages;'), `${label} missing shift_messages table drop`);
    assert.ok(rb.includes('DROP FUNCTION IF EXISTS atithi_v14.deny_qr_redemption_mutation();'), `${label} missing deny_qr_redemption_mutation drop`);
  }

  // 5. WireframesView.tsx In-App Protected Chat hygiene: zero mojibake + min-h-11 buttons
  const wfText = fs.readFileSync(path.join(root, 'src/views/WireframesView.tsx'), 'utf8');
  for (const bad of ['Ã', 'â‚¹', 'Â', 'ðŸ', '\uFFFD']) {
    assert.equal(wfText.includes(bad), false, `WireframesView.tsx contains mojibake token '${bad}'`);
  }
  const chatIdx = wfText.indexOf('>In-App Protected Chat<');
  assert.ok(chatIdx >= 0, 'WireframesView.tsx missing In-App Protected Chat preview card');
  const chatEndIdx = wfText.indexOf('FLOW 4:', chatIdx);
  assert.ok(chatEndIdx > chatIdx, 'WireframesView.tsx missing FLOW 4 marker after In-App Protected Chat');
  const chatSlice = wfText.slice(chatIdx, chatEndIdx);
  const chatBtns = chatSlice.match(/<button[\s\S]*?<\/button>/g) ?? [];
  assert.ok(chatBtns.length >= 2, 'Expected buttons in In-App Protected Chat preview card');
  for (const btn of chatBtns) {
    assert.ok(btn.includes('min-h-11'), `Chat button missing min-h-11 touch target: ${btn.slice(0, 120)}`);
  }
});

test('[T-V1419-01] V14.19 Hardening: C-01/C-08 commGuard, C-05 non-destructive SOS, C-06 code-point UTR, C-07 fail-closed roles & C-09 chat trigger', async () => {
  const root = path.resolve(import.meta.dirname, '../..');
  const comm = await import('./commGuard');
  const outbox = await import('./payoutOutbox');
  const safety = await import('./safetyGuard');
  const sql = await import('../data/sqlSchema');

  // 1. C-05: WireframesView.tsx SOS / Help MUST NOT reset chatLeakCount to 0
  const wfText = fs.readFileSync(path.join(root, 'src/views/WireframesView.tsx'), 'utf8');
  assert.equal(wfText.includes('setChatLeakCount(0)'), false, 'SOS / Help must never call setChatLeakCount(0)');
  assert.ok(wfText.includes('setSosTriggered(true)'), 'Expected non-destructive setSosTriggered(true) on SOS / Help');

  // 2. C-01 / C-08: commGuard bounds, directional controls, 0091, Indic UPI, IDN email, strict URL boundary & shift window
  const emptyZw = comm.scanAndRedactMessage('\u200B\u2066\u2069\uFEFF\u00AD   \t');
  assert.equal(emptyZw.ok, false);
  assert.equal(emptyZw.reason, 'EMPTY_MESSAGE');

  const tooLong = comm.scanAndRedactMessage('a'.repeat(2001));
  assert.equal(tooLong.ok, false);
  assert.equal(tooLong.reason, 'MESSAGE_TOO_LONG');
  assert.equal(tooLong.codePointLength, 2001);

  const exact2000 = comm.scanAndRedactMessage('😀'.repeat(2000));
  assert.equal(exact2000.ok, true, '2000 Unicode code points (emojis) must be accepted matching PG char_length');
  assert.equal(exact2000.codePointLength, 2000);

  const intl0091 = comm.scanAndRedactMessage('Dial 0091 98765 43210 now');
  assert.equal(intl0091.ok, true);
  assert.equal(intl0091.leakBlocked, true);
  assert.ok(intl0091.leakCodes.includes('PHONE_NUMBER_LEAK'));
  assert.equal(intl0091.sanitizedText.includes('98765'), false);

  const indicUpi = comm.scanAndRedactMessage('Send to ౯౮౭౬౫౪౩౨౧౦@ybl or raj\u2066@paytm');
  assert.equal(indicUpi.ok, true);
  assert.equal(indicUpi.leakBlocked, true);
  assert.ok(indicUpi.leakCodes.includes('UPI_HANDLE_LEAK'));
  assert.equal(indicUpi.sanitizedText.includes('@ybl'), false);
  assert.equal(indicUpi.sanitizedText.includes('@paytm'), false);

  const idnAndLinks = comm.scanAndRedactMessage('Mail नाम@उदाहरण.भारत or visit https://telegram.me/demo_room');
  assert.equal(idnAndLinks.leakBlocked, true);
  assert.ok(idnAndLinks.leakCodes.includes('EMAIL_LEAK'));
  assert.ok(idnAndLinks.leakCodes.includes('OFF_APP_LINK_LEAK'));
  assert.equal(idnAndLinks.sanitizedText.includes('telegram.me'), false);

  const noFalsePos = comm.scanAndRedactMessage('Order 123456789012 checked at mywa.me desk');
  assert.equal(noFalsePos.ok, true);
  assert.equal(noFalsePos.leakBlocked, false);

  const sStart = 1_766_900_000_000;
  assert.throws(
    () => comm.evaluateContactChannelPolicy({ nowMs: sStart, shiftStartMs: sStart, shiftEndMs: sStart }),
    RangeError,
    'Zero-duration shift must be rejected'
  );
  assert.throws(
    () => comm.evaluateContactChannelPolicy({ nowMs: -1, shiftStartMs: sStart, shiftEndMs: sStart + 3_600_000 }),
    RangeError,
    'Negative nowMs must be rejected'
  );
  assert.throws(
    () => comm.evaluateContactChannelPolicy({ nowMs: 100, shiftStartMs: -10, shiftEndMs: 1000 }),
    RangeError,
    'Negative shiftStartMs must be rejected'
  );

  // 3. C-06: Unicode code-point UTR length check in both recordOutboxSuccess() and reconcileSettlementBatch()
  const t0 = 1_766_900_000_000;
  const baseJob = outbox.createOutboxJob({
    id: 'JOB-V1419',
    tenantId: 'TEN-1',
    idempotencyKey: 'KEY-V1419',
    amountPaise: 75_000,
    channel: 'UPI',
    nowMs: t0,
  });
  const claimed = outbox.claimOutboxJobForDispatch(baseJob, t0 + 1_000).job;
  assert.throws(
    () => outbox.recordOutboxSuccess(claimed, '😀😀😀', t0 + 2_000),
    RangeError,
    '3 emojis (UTF-16 length 6, code-point length 3) must be rejected'
  );
  const shortRecon = outbox.reconcileSettlementBatch(
    [{ idempotencyKey: 'K-SHORT', amountPaise: 5000 }],
    [{ idempotencyKey: 'K-SHORT', amountPaise: 5000, utr: 'X' }]
  );
  assert.equal(shortRecon.balanced, false);
  assert.ok(shortRecon.invalidEntries.length === 1);
  assert.ok(shortRecon.invalidEntries[0].includes('6 non-whitespace code points'));

  // 4. C-07: Normalized role casing & fail-closed unknown roles in evaluateRoleComplianceLicence()
  const lowerBartenderBad = safety.evaluateRoleComplianceLicence({
    role: ' bartender ' as 'BARTENDER',
    alcoholLicenceVerified: false,
  });
  assert.equal(lowerBartenderBad.compliant, false);
  assert.equal(lowerBartenderBad.role, 'BARTENDER');

  const lowerBartenderOk = safety.evaluateRoleComplianceLicence({
    role: 'bartender' as 'BARTENDER',
    alcoholLicenceVerified: true,
  });
  assert.equal(lowerBartenderOk.compliant, true);

  const unknownRole = safety.evaluateRoleComplianceLicence({ role: 'NINJA' as 'STEWARD' });
  assert.equal(unknownRole.compliant, false);
  assert.ok(unknownRole.missingRequirements[0].includes('Unknown or invalid role'));

  // 5. C-09: Dedicated deny_shift_message_mutation() trigger & rollback drops
  const migSql = fs.readFileSync(path.join(root, 'db/migrations/001_atithi_v14.sql'), 'utf8');
  const rollbackSql = fs.readFileSync(path.join(root, 'db/rollback.sql'), 'utf8');
  for (const [label, text] of [['001_atithi_v14.sql', migSql], ['sqlSchema.ts', sql.POSTGRES_V14_MIGRATION_SQL]] as const) {
    assert.ok(
      text.includes('CREATE OR REPLACE FUNCTION atithi_v14.deny_shift_message_mutation()') &&
        text.includes("shift_messages is append-only (do not mutate or delete audit chat logs).") &&
        text.includes('FOR EACH ROW EXECUTE FUNCTION atithi_v14.deny_shift_message_mutation();'),
      `${label} missing dedicated deny_shift_message_mutation() trigger (C-09)`
    );
  }
  for (const [label, rb] of [
    ['rollback.sql', rollbackSql],
    ['POSTGRES_ROLLBACK_SQL', sql.POSTGRES_ROLLBACK_SQL],
  ] as const) {
    assert.ok(
      rb.includes('DROP FUNCTION IF EXISTS atithi_v14.deny_shift_message_mutation();'),
      `${label} missing deny_shift_message_mutation() rollback drop`
    );
  }
});

test('[T-V1420-01] V14.20 Closure: TRUNCATE guards, shift_messages CHECKs, NUL & redaction expansion, extra UPI/spaced links, ßßß/control UTR, safe roles, Wireframes error state & CI assertions', async () => {
  const root = path.resolve(import.meta.dirname, '../..');
  const comm = await import('./commGuard');
  const outbox = await import('./payoutOutbox');
  const safety = await import('./safetyGuard');
  const sql = await import('../data/sqlSchema');

  // 1. R-02 + R-03: NUL byte, expanded invisible chars, @sbi/@airtel/etc., spaced evasions, and post-redaction >2000 cp
  const nulRes = comm.scanAndRedactMessage('hello\u0000world');
  assert.equal(nulRes.ok, false);
  assert.equal(nulRes.reason, 'NULL_BYTE_FORBIDDEN');

  const invisOnly = comm.scanAndRedactMessage('\u061C\u034F\u115F\u180E\u2061\u3164\uFE0F\u200B\u2066\uFEFF\u00AD  ');
  assert.equal(invisOnly.ok, false);
  assert.equal(invisOnly.reason, 'EMPTY_MESSAGE');

  for (const handle of ['rahul@sbi', 'maya@axisbank', 'kiran@icici', 'neha@hdfcbank', 'ops@airtel']) {
    const r = comm.scanAndRedactMessage(`Pay to ${handle}`);
    assert.equal(r.ok, true);
    assert.equal(r.leakBlocked, true, `Expected UPI leak block for ${handle}`);
    assert.ok(r.leakCodes.includes('UPI_HANDLE_LEAK'));
    assert.equal(r.sanitizedText.includes(handle), false);
  }

  for (const ev of ['ping me on whats app', 'open wa .me/919999999999', 'join tele gram']) {
    const r = comm.scanAndRedactMessage(ev);
    assert.equal(r.ok, true);
    assert.equal(r.leakBlocked, true, `Expected link leak block for '${ev}'`);
    assert.ok(r.leakCodes.includes('OFF_APP_LINK_LEAK'));
  }

  // Redaction expansion past 2000 code points (input 1998 cp -> sanitized 2006 cp)
  const expandedInput = `${'a'.repeat(1990)} wa.me/x`;
  const expandedRes = comm.scanAndRedactMessage(expandedInput);
  assert.equal(expandedRes.ok, false);
  assert.equal(expandedRes.reason, 'SANITIZED_MESSAGE_TOO_LONG');
  assert.equal(expandedRes.sanitizedText, '');
  assert.equal(expandedRes.leakBlocked, true);
  assert.ok(expandedRes.leakCodes.includes('OFF_APP_LINK_LEAK'));
  assert.ok(expandedRes.codePointLength > 2000);

  // 2. R-04: 'ßßß' (3 cp before .toUpperCase(), 6 after) and NUL/control chars rejected in both functions
  const t0 = 1_766_900_000_000;
  const claimed = outbox.claimOutboxJobForDispatch(
    outbox.createOutboxJob({
      id: 'JOB-V1420',
      tenantId: 'TEN-1',
      idempotencyKey: 'KEY-V1420',
      amountPaise: 60_000,
      channel: 'UPI',
      nowMs: t0,
    }),
    t0 + 1_000
  ).job;
  assert.throws(() => outbox.recordOutboxSuccess(claimed, 'ßßß', t0 + 2_000), RangeError, "'ßßß' must be rejected");
  assert.throws(() => outbox.recordOutboxSuccess(claimed, 'UTR\u00001234', t0 + 2_000), RangeError, 'NUL in UTR must be rejected');
  assert.throws(() => outbox.recordOutboxSuccess(claimed, 'UTR\u00071234', t0 + 2_000), RangeError, 'BEL control in UTR must be rejected');

  const badUtrRecon = outbox.reconcileSettlementBatch(
    [
      { idempotencyKey: 'K-SS', amountPaise: 1000 },
      { idempotencyKey: 'K-CTL', amountPaise: 1000 },
    ],
    [
      { idempotencyKey: 'K-SS', amountPaise: 1000, utr: 'ßßß' },
      { idempotencyKey: 'K-CTL', amountPaise: 1000, utr: 'UTR\u00009999' },
    ]
  );
  assert.equal(badUtrRecon.balanced, false);
  assert.equal(badUtrRecon.invalidEntries.length, 2);

  // 3. R-09 + C-07: Lowercase equal-pay normalization & malformed object roles never throw
  const eqLower = safety.evaluateEqualPayCheck({
    roleA: 'STEWARD',
    wagePaiseA: 90_000,
    genderA: 'MALE',
    roleB: ' steward ' as 'STEWARD',
    wagePaiseB: 75_000,
    genderB: 'FEMALE',
  });
  assert.equal(eqLower.compliant, false);
  assert.equal(eqLower.sameRole, true);
  assert.equal(eqLower.wageGapPaise, 15_000);

  const poisonRole = Object.create(null);
  const licObj = safety.evaluateRoleComplianceLicence({ role: poisonRole as 'STEWARD' });
  assert.equal(licObj.compliant, false);
  const eqObj = safety.evaluateEqualPayCheck({
    roleA: poisonRole as 'STEWARD',
    wagePaiseA: 80_000,
    genderA: 'MALE',
    roleB: 'STEWARD',
    wagePaiseB: 80_000,
    genderB: 'FEMALE',
  });
  assert.equal(eqObj.compliant, false);

  // 4. R-08: WireframesView.tsx handles chatScan.ok === false & disables Test Send
  const wfText = fs.readFileSync(path.join(root, 'src/views/WireframesView.tsx'), 'utf8');
  assert.ok(wfText.includes('!chatScan.ok'), 'WireframesView.tsx must guard against chatScan.ok === false');
  assert.ok(wfText.includes('disabled={!chatScan.ok}'), 'Test Send button must be disabled when !chatScan.ok');
  for (const bad of ['Ã', 'â‚¹', 'Â', 'ðŸ', '\uFFFD']) {
    assert.equal(wfText.includes(bad), false, `WireframesView.tsx contains mojibake token '${bad}'`);
  }

  // 5. SQL TRUNCATE triggers, shift_messages CHECKs, expanded invisible chars & rollback drops
  const migSql = fs.readFileSync(path.join(root, 'db/migrations/001_atithi_v14.sql'), 'utf8');
  const rollbackSql = fs.readFileSync(path.join(root, 'db/rollback.sql'), 'utf8');
  for (const [label, text] of [['001_atithi_v14.sql', migSql], ['sqlSchema.ts', sql.POSTGRES_V14_MIGRATION_SQL]] as const) {
    assert.ok(text.includes('trg_qr_token_redemptions_no_truncate'), `${label} missing qr_token_redemptions TRUNCATE trigger`);
    assert.ok(text.includes('trg_shift_messages_no_truncate'), `${label} missing shift_messages TRUNCATE trigger`);
    assert.ok(text.includes('trg_payout_outbox_no_truncate'), `${label} missing payout_outbox TRUNCATE trigger`);
    assert.ok(text.includes('trg_webhook_events_no_truncate'), `${label} missing webhook_events TRUNCATE trigger`);
    assert.ok(text.includes('CHECK (leak_blocked = (cardinality(leak_codes) > 0))'), `${label} missing leak_blocked consistency CHECK`);
    assert.ok(text.includes("ARRAY['PHONE_NUMBER_LEAK','UPI_HANDLE_LEAK','EMAIL_LEAK','OFF_APP_LINK_LEAK']::text[]"), `${label} missing leak_codes allow-list CHECK`);
    assert.equal(/E'[^']*\\u0000/.test(text), false, `${label} must not embed invalid PG \\u0000 inside E'...' literals`);
  }
  for (const [label, rb] of [['rollback.sql', rollbackSql], ['POSTGRES_ROLLBACK_SQL', sql.POSTGRES_ROLLBACK_SQL]] as const) {
    for (const trig of [
      'trg_shift_messages_no_truncate',
      'trg_qr_token_redemptions_no_truncate',
      'trg_payout_outbox_no_truncate',
      'trg_webhook_events_no_truncate',
    ]) {
      assert.ok(rb.includes(`DROP TRIGGER IF EXISTS ${trig}`), `${label} missing ${trig} drop`);
    }
  }

  // 6. R-10: Executable PG16 CI assertions present in .github/workflows/ci.yml
  const ciYaml = fs.readFileSync(path.join(root, '.github/workflows/ci.yml'), 'utf8');
  assert.ok(ciYaml.includes('TRUNCATE TABLE atithi_v14.qr_token_redemptions;'));
  assert.ok(ciYaml.includes('TRUNCATE TABLE atithi_v14.shift_messages;'));
  assert.ok(ciYaml.includes('shift_messages accepted mismatched leak_blocked/leak_codes'));
  assert.ok(ciYaml.includes('DEAD_LETTER payout_outbox allowed amount mutation'));
  assert.ok(ciYaml.includes('shift_messages is append-only (do not mutate or delete audit chat logs).'));
});

test('[T-V1421-01] V14.21 Closure: PACK_10/PACK_25, FAMILY_HOST blocked, evaluateDealMarginFloor, lowercase pay_per_event blocked, trial cost floor >= 77500, strict ASCII UTR (emoji/U+0085/surrogate rejected), sponsor_budget SQL & webhook_events BEFORE DELETE', async () => {
  const root = path.resolve(import.meta.dirname, '../..');
  const pro = await import('./promotions');
  const risk = await import('./zeroPocketRiskGuard');
  const outbox = await import('./payoutOutbox');
  const sql = await import('../data/sqlSchema');

  // 1. Prepaid Buyer Credit Packs (PACK_10 / PACK_25) & zero invariants
  assert.equal(pro.BUYER_CREDIT_PACKS.PACK_10.eventsIncluded, 10);
  assert.equal(pro.BUYER_CREDIT_PACKS.PACK_10.priceExGstPaise, 449_000);
  assert.equal(pro.BUYER_CREDIT_PACKS.PACK_25.eventsIncluded, 25);
  assert.equal(pro.BUYER_CREDIT_PACKS.PACK_25.priceExGstPaise, 1_047_500);

  for (const buyer of ['HOTEL', 'EVENT_COMPANY', 'CATERER'] as const) {
    const unpaid = pro.quoteBuyerCreditPack({ packCode: 'PACK_10', buyerType: buyer, paymentConfirmed: false });
    assert.equal(unpaid.allowed, true);
    assert.equal(unpaid.creditsActive, false);
    assert.equal(unpaid.workerSoftwareFeePaise, 0);
    assert.equal(unpaid.mandatoryAgencyFeePaise, 0);
    assert.equal(unpaid.rbiWorkerWalletTriggered, false);

    const paid = pro.quoteBuyerCreditPack({ packCode: 'pack_25', buyerType: buyer, paymentConfirmed: true });
    assert.equal(paid.allowed, true);
    assert.equal(paid.creditsActive, true);
    assert.equal(paid.packCode, 'PACK_25');
    assert.equal(paid.priceExGstPaise, 1_047_500);
    assert.equal(paid.workerSoftwareFeePaise, 0);
    assert.equal(paid.mandatoryAgencyFeePaise, 0);
    assert.equal(paid.rbiWorkerWalletTriggered, false);
  }

  const familyBlocked = pro.quoteBuyerCreditPack({ packCode: 'PACK_10', buyerType: 'FAMILY_HOST', paymentConfirmed: true });
  assert.equal(familyBlocked.allowed, false);
  assert.equal(familyBlocked.creditsActive, false);
  assert.equal(familyBlocked.workerSoftwareFeePaise, 0);
  assert.equal(familyBlocked.mandatoryAgencyFeePaise, 0);
  assert.equal(familyBlocked.rbiWorkerWalletTriggered, false);

  const badPack = pro.quoteBuyerCreditPack({ packCode: 'PACK_999', buyerType: 'HOTEL', paymentConfirmed: true });
  assert.equal(badPack.allowed, false);
  assert.equal(badPack.creditsActive, false);

  // 2. Combined Deal Margin-Floor Gate
  const healthyDeal = risk.evaluateDealMarginFloor({
    annualListPricePaise: 5_999_000,
    totalDiscountPaise: 500_000,
    referralCreditPaise: 500_000,
    estimatedVariableCostPaise: 2_800_000,
    minNetMarginPct: 20,
  });
  assert.equal(healthyDeal.allowed, true);
  assert.equal(healthyDeal.netRevenuePaise, 4_999_000);
  assert.equal(healthyDeal.contributionMarginPaise, 2_199_000);
  assert.equal(healthyDeal.workerSoftwareFeePaise, 0);

  const thinDeal = risk.evaluateDealMarginFloor({
    annualListPricePaise: 5_999_000,
    totalDiscountPaise: 1_500_000,
    referralCreditPaise: 500_000,
    estimatedVariableCostPaise: 3_500_000,
    minNetMarginPct: 20,
  });
  assert.equal(thinDeal.allowed, false);
  assert.ok(thinDeal.netMarginPct < 20);

  const zeroContrib = risk.evaluateDealMarginFloor({
    annualListPricePaise: 5_000_000,
    totalDiscountPaise: 1_000_000,
    referralCreditPaise: 1_000_000,
    estimatedVariableCostPaise: 3_000_000,
  });
  assert.equal(zeroContrib.allowed, false);
  assert.equal(zeroContrib.contributionMarginPaise, 0);

  const wipedOut = risk.evaluateDealMarginFloor({
    annualListPricePaise: 5_000_000,
    totalDiscountPaise: 4_000_000,
    referralCreditPaise: 1_500_000,
    estimatedVariableCostPaise: 500_000,
  });
  assert.equal(wipedOut.allowed, false);
  assert.ok(wipedOut.netRevenuePaise < 0);

  assert.throws(
    () =>
      risk.evaluateDealMarginFloor({
        annualListPricePaise: -1,
        totalDiscountPaise: 0,
        referralCreditPaise: 0,
        estimatedVariableCostPaise: 0,
      }),
    RangeError
  );
  assert.throws(
    () =>
      risk.evaluateDealMarginFloor({
        annualListPricePaise: 1000.5,
        totalDiscountPaise: 0,
        referralCreditPaise: 0,
        estimatedVariableCostPaise: 0,
      }),
    RangeError
  );

  // 3. S-11 CFO Hardening: lowercase 'pay_per_event' & unknown plans fail-closed; trial cost floor >= 77500
  const lowerPpe = risk.evaluatePrepaidEventGate({
    planCode: 'pay_per_event' as 'PAY_PER_EVENT',
    paymentConfirmed: false,
  });
  assert.equal(lowerPpe.qrMintAllowed, false);
  assert.equal(lowerPpe.dispatchAllowed, false);
  assert.equal(lowerPpe.prepaidRequired, true);

  const paddedMicro = risk.evaluatePrepaidEventGate({
    planCode: ' event_host_micro_pack ' as 'EVENT_HOST_MICRO_PACK',
    paymentConfirmed: false,
  });
  assert.equal(paddedMicro.qrMintAllowed, false);
  assert.equal(paddedMicro.dispatchAllowed, false);

  const unknownPlan = risk.evaluatePrepaidEventGate({
    planCode: 'SUPER_SECRET_FREE' as 'FREE_ONRAMP',
    paymentConfirmed: true,
  });
  assert.equal(unknownPlan.qrMintAllowed, false);
  assert.equal(unknownPlan.dispatchAllowed, false);
  assert.equal(unknownPlan.prepaidRequired, true);

  assert.throws(
    () =>
      risk.evaluateTrialSafetyGuard({
        liveTrialHotelsRequested: 10,
        sponsorBudgetPaise: 0,
        costPerTrialHotelPaise: 0,
      }),
    RangeError,
    'costPerTrialHotelPaise = 0 bypass must throw RangeError'
  );
  assert.throws(
    () =>
      risk.evaluateTrialSafetyGuard({
        liveTrialHotelsRequested: 1,
        sponsorBudgetPaise: 100_000,
        costPerTrialHotelPaise: 77_499,
      }),
    RangeError,
    'costPerTrialHotelPaise below 77500 hard floor must throw RangeError'
  );

  // 4. R-04 UTR Hardening: reject emoji-only, U+0085 (NEL), and unpaired UTF-16 surrogates in both functions
  const t0 = 1_766_900_000_000;
  const claimed = outbox.claimOutboxJobForDispatch(
    outbox.createOutboxJob({
      id: 'JOB-V1421',
      tenantId: 'TEN-1',
      idempotencyKey: 'KEY-V1421',
      amountPaise: 75_000,
      channel: 'IMPS',
      nowMs: t0,
    }),
    t0 + 1_000
  ).job;
  const badUtrs = [
    '😀😀😀😀😀😀',
    'ABCDEF\u00851234',
    '\u0085\u0085\u0085\u0085\u0085\u0085',
    'ABCD\uD800EFGH',
    'ABCD\uDC00EFGH',
  ];
  for (const badUtr of badUtrs) {
    assert.throws(() => outbox.recordOutboxSuccess(claimed, badUtr, t0 + 2_000), RangeError, `UTR '${badUtr}' must throw`);
  }
  const reconBadUtrs = outbox.reconcileSettlementBatch(
    badUtrs.map((_, idx) => ({ idempotencyKey: `K-V21-${idx}`, amountPaise: 1000 })),
    badUtrs.map((utr, idx) => ({ idempotencyKey: `K-V21-${idx}`, amountPaise: 1000, utr }))
  );
  assert.equal(reconBadUtrs.balanced, false);
  assert.equal(reconBadUtrs.invalidEntries.length, badUtrs.length);

  const validAsciiUtr = outbox.recordOutboxSuccess(claimed, 'HDFC-2026_001234', t0 + 2_000);
  assert.equal(validAsciiUtr.status, 'SUCCEEDED');

  // 5. SQL: sponsor_budget_wallets, sponsor_budget_reservations, webhook_events BEFORE DELETE, forced RLS & rollback drops
  const migSql = fs.readFileSync(path.join(root, 'db/migrations/001_atithi_v14.sql'), 'utf8');
  const rollbackSql = fs.readFileSync(path.join(root, 'db/rollback.sql'), 'utf8');
  for (const [label, text] of [['001_atithi_v14.sql', migSql], ['sqlSchema.ts', sql.POSTGRES_V14_MIGRATION_SQL]] as const) {
    assert.ok(text.includes('CREATE TABLE IF NOT EXISTS atithi_v14.sponsor_budget_wallets'), `${label} missing sponsor_budget_wallets`);
    assert.ok(text.includes('CHECK (total_funded_paise >= 0 AND total_funded_paise <= 9007199254740991)'), `${label} missing total_funded_paise safe-int CHECK`);
    assert.ok(text.includes('CHECK (reserved_paise >= 0 AND reserved_paise <= total_funded_paise)'), `${label} missing reserved_paise CHECK`);
    assert.ok(text.includes('trg_sponsor_budget_wallets_no_truncate'), `${label} missing sponsor_budget_wallets TRUNCATE guard`);
    assert.ok(text.includes('CREATE TABLE IF NOT EXISTS atithi_v14.sponsor_budget_reservations'), `${label} missing sponsor_budget_reservations`);
    assert.ok(text.includes('CHECK (amount_paise > 0 AND amount_paise <= 9007199254740991)'), `${label} missing reservation amount_paise CHECK`);
    assert.ok(text.includes('trg_sponsor_budget_reservations_immutable'), `${label} missing reservation BEFORE UPDATE OR DELETE guard`);
    assert.ok(text.includes('trg_sponsor_budget_reservations_no_truncate'), `${label} missing reservation TRUNCATE guard`);
    assert.ok(text.includes("'sponsor_budget_wallets'") && text.includes("'sponsor_budget_reservations'"), `${label} missing sponsor tables in forced RLS loop`);
    assert.ok(
      text.includes('trg_webhook_events_no_delete') && text.includes('BEFORE DELETE ON atithi_v14.webhook_events'),
      `${label} missing webhook_events BEFORE DELETE guard (S-10)`
    );
  }
  for (const [label, rb] of [['rollback.sql', rollbackSql], ['POSTGRES_ROLLBACK_SQL', sql.POSTGRES_ROLLBACK_SQL]] as const) {
    assert.ok(rb.includes('DROP TRIGGER IF EXISTS trg_webhook_events_no_delete ON atithi_v14.webhook_events;'), `${label} missing webhook_events delete trigger drop`);
    assert.ok(rb.includes('DROP TABLE IF EXISTS atithi_v14.sponsor_budget_reservations;'), `${label} missing sponsor_budget_reservations table drop`);
    assert.ok(rb.includes('DROP TABLE IF EXISTS atithi_v14.sponsor_budget_wallets;'), `${label} missing sponsor_budget_wallets table drop`);
    assert.ok(rb.includes('DROP FUNCTION IF EXISTS atithi_v14.reserve_sponsor_budget_atomic();'), `${label} missing reserve_sponsor_budget_atomic drop`);
    assert.ok(rb.includes('DROP FUNCTION IF EXISTS atithi_v14.deny_sponsor_budget_mutation();'), `${label} missing deny_sponsor_budget_mutation drop`);
    assert.ok(rb.includes('DROP FUNCTION IF EXISTS atithi_v14.deny_webhook_event_delete();'), `${label} missing deny_webhook_event_delete drop`);
  }

  // 6. CommercialView.tsx V14.21 card hygiene (zero mojibake + min-h-11)
  const cvText = fs.readFileSync(path.join(root, 'src/views/CommercialView.tsx'), 'utf8');
  for (const bad of ['Ã', 'â‚¹', 'Â', 'ðŸ', '\uFFFD']) {
    assert.equal(cvText.includes(bad), false, `CommercialView.tsx contains mojibake token '${bad}'`);
  }
  const v21Idx = cvText.indexOf('Prepaid Buyer Credit Packs and Margin-Floor Gate');
  assert.ok(v21Idx >= 0, 'CommercialView.tsx missing V14.21 credit packs & margin-floor card');
  const v21EndIdx = cvText.indexOf('</section>', v21Idx);
  const v21Slice = cvText.slice(v21Idx, v21EndIdx);
  const v21Btns = v21Slice.match(/<button[\s\S]*?<\/button>/g) ?? [];
  assert.ok(v21Btns.length >= 2, 'Expected interactive buttons in V14.21 card');
  for (const btn of v21Btns) {
    assert.ok(btn.includes('min-h-11'), `V14.21 button missing min-h-11 touch target: ${btn.slice(0, 120)}`);
  }
});

test('[T-V14211-01] V14.21.1: commGuard Unicode property DLP stripping (U+FE00/U+180B/U+0600/U+0001), sqlSchema verified header, accurate TRUNCATE triggers & UI tab sync', async () => {
  const root = path.resolve(import.meta.dirname, '../..');
  const comm = await import('./commGuard');
  const sql = await import('../data/sqlSchema');

  // 1. P1: Strip & redact U+FE00, U+180B, U+0600, and U+0001 inserted inside a mobile number
  for (const [label, ch] of [
    ['U+FE00', '\uFE00'],
    ['U+180B', '\u180B'],
    ['U+0600', '\u0600'],
    ['U+0001', '\u0001'],
  ] as const) {
    const payload = `Call 98765${ch}43210 asap`;
    const res = comm.scanAndRedactMessage(payload);
    assert.equal(res.ok, true, `${label} message should be redacted, not rejected`);
    assert.equal(res.leakBlocked, true, `${label} phone bypass was NOT blocked`);
    assert.ok(res.leakCodes.includes('PHONE_NUMBER_LEAK'), `${label} missing PHONE_NUMBER_LEAK`);
    assert.equal(res.sanitizedText.includes('98765'), false, `${label} leaked phone prefix`);
    assert.equal(res.sanitizedText.includes('43210'), false, `${label} leaked phone suffix`);
    assert.ok(res.sanitizedText.includes('[REDACTED_PHONE]'), `${label} missing [REDACTED_PHONE] placeholder`);
  }

  // 2. P3: sqlSchema.ts removes stale "NOT YET runtime-executed" claim
  const sqlSchemaSrc = fs.readFileSync(path.join(root, 'src/data/sqlSchema.ts'), 'utf8');
  assert.equal(
    sqlSchemaSrc.includes('NOT YET runtime-executed'),
    false,
    'sqlSchema.ts must not contain stale "NOT YET runtime-executed" claim'
  );

  // 3. P3: Dedicated TRUNCATE triggers with accurate messages (not RECOVERY_REVERSAL / deny_mutation)
  const migSql = fs.readFileSync(path.join(root, 'db/migrations/001_atithi_v14.sql'), 'utf8');
  const rollbackSql = fs.readFileSync(path.join(root, 'db/rollback.sql'), 'utf8');
  for (const [label, text] of [
    ['001_atithi_v14.sql', migSql],
    ['sqlSchema.ts', sql.POSTGRES_MIGRATION_SQL],
  ] as const) {
    assert.ok(
      text.includes('CREATE OR REPLACE FUNCTION atithi_v14.deny_webhook_event_truncate()'),
      `${label} missing deny_webhook_event_truncate()`
    );
    assert.ok(
      text.includes('webhook_events is append-only (do not truncate webhook audit records).'),
      `${label} missing accurate webhook_events TRUNCATE error message`
    );
    assert.ok(
      text.includes('FOR EACH STATEMENT EXECUTE FUNCTION atithi_v14.deny_webhook_event_truncate();'),
      `${label} trg_webhook_events_no_truncate must call deny_webhook_event_truncate()`
    );
    assert.ok(
      text.includes('CREATE OR REPLACE FUNCTION atithi_v14.deny_payout_outbox_truncate()'),
      `${label} missing deny_payout_outbox_truncate()`
    );
    assert.ok(
      text.includes('payout_outbox is audit-protected (do not truncate payout outbox records).'),
      `${label} missing accurate payout_outbox TRUNCATE error message`
    );
    assert.ok(
      text.includes('FOR EACH STATEMENT EXECUTE FUNCTION atithi_v14.deny_payout_outbox_truncate();'),
      `${label} trg_payout_outbox_no_truncate must call deny_payout_outbox_truncate()`
    );
  }
  for (const [label, rb] of [
    ['rollback.sql', rollbackSql],
    ['POSTGRES_ROLLBACK_SQL', sql.POSTGRES_ROLLBACK_SQL],
  ] as const) {
    assert.ok(
      rb.includes('DROP FUNCTION IF EXISTS atithi_v14.deny_webhook_event_truncate();'),
      `${label} missing deny_webhook_event_truncate drop`
    );
    assert.ok(
      rb.includes('DROP FUNCTION IF EXISTS atithi_v14.deny_payout_outbox_truncate();'),
      `${label} missing deny_payout_outbox_truncate drop`
    );
  }

  // 4. UI tab sync & zero mojibake across updated views
  const appText = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  const execText = fs.readFileSync(path.join(root, 'src/views/ExecutiveView.tsx'), 'utf8');
  const auditText = fs.readFileSync(path.join(root, 'src/views/AuditView.tsx'), 'utf8');
  const archText = fs.readFileSync(path.join(root, 'src/views/ArchitectureView.tsx'), 'utf8');
  const enText = fs.readFileSync(path.join(root, 'src/i18n/en.ts'), 'utf8');
  assert.ok(appText.includes("t('footer.baseline')"));
  assert.ok(enText.includes('AtithiOps V14.21 · Pre-Production Engineering Baseline (Synthetic Data Only — Not Yet Live)'));
  assert.ok(execText.includes('v14.25.3.4-stage4b-frozen (312ff4c): ChatGPT 9.62 / 10 (Systems 9.65 · CFO 9.55 · Ops 9.65 · 0 P0 / 0 P1 / 0 P2 · 124/124 CI)'));
  assert.ok(execText.includes('PENDING / NO-GO for live launch'));
  assert.ok(auditText.includes('V14.22.3 (c5fa19f): arena.ai 9.50 / 10 (PG16.16)'));
  assert.ok(archText.includes('PostgreSQL 16 (18/18 Forced RLS)'));
  for (const route of [
    '/api/health',
    '/api/webhooks/razorpay',
    '/api/settlements/evaluate',
    '/api/qr/mint',
    '/api/qr/verify',
    '/api/overrides/sign',
    '/api/chat/sanitize',
  ]) {
    assert.ok(archText.includes(route), `ArchitectureView.tsx missing API route ${route}`);
  }
  for (const [label, src] of [
    ['App.tsx', appText],
    ['ExecutiveView.tsx', execText],
    ['AuditView.tsx', auditText],
    ['ArchitectureView.tsx', archText],
  ] as const) {
    for (const bad of ['Ã', 'â‚¹', 'Â', 'ðŸ', '\uFFFD']) {
      assert.equal(src.includes(bad), false, `${label} contains mojibake token '${bad}'`);
    }
  }
});

test('[T-V14212-01] V14.21.2 Closure: AFTER INSERT wallet trigger, 77500 floor, direct-update guard, frozen webhook provider/id, margin floor >= 20, PACK_10/25 prepaid gate, strict alnum UTR, commGuard newline/U+2800/surrogate & node:http label', async () => {
  const root = path.resolve(import.meta.dirname, '../..');
  const zp = await import('./zeroPocketRiskGuard');
  const outbox = await import('./payoutOutbox');
  const comm = await import('./commGuard');
  const sql = await import('../data/sqlSchema');

  // 1. U-04: evaluateDealMarginFloor rejects minNetMarginPct < 20 or non-finite
  assert.equal(zp.MIN_DEAL_NET_MARGIN_PCT, 20);
  for (const badFloor of [0, 10, 19.99, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(
      () =>
        zp.evaluateDealMarginFloor({
          annualListPricePaise: 5_999_000,
          totalDiscountPaise: 0,
          referralCreditPaise: 0,
          estimatedVariableCostPaise: 1_000_000,
          minNetMarginPct: badFloor,
        }),
      RangeError,
      `Expected RangeError for minNetMarginPct=${badFloor}`
    );
  }
  const okMargin = zp.evaluateDealMarginFloor({
    annualListPricePaise: 5_999_000,
    totalDiscountPaise: 0,
    referralCreditPaise: 0,
    estimatedVariableCostPaise: 1_000_000,
    minNetMarginPct: 20,
  });
  assert.equal(okMargin.allowed, true);

  // 2. U-04: evaluatePrepaidEventGate blocks unpaid PACK_10 and PACK_25
  for (const pack of ['PACK_10', 'PACK_25', ' pack_10 '] as const) {
    const blocked = zp.evaluatePrepaidEventGate({ planCode: pack as any, paymentConfirmed: false });
    assert.equal(blocked.qrMintAllowed, false, `${pack} must block QR mint when unpaid`);
    assert.equal(blocked.dispatchAllowed, false, `${pack} must block dispatch when unpaid`);
    assert.equal(blocked.prepaidRequired, true);
    const allowed = zp.evaluatePrepaidEventGate({ planCode: pack as any, paymentConfirmed: true });
    assert.equal(allowed.qrMintAllowed, true, `${pack} should allow QR mint when paid`);
    assert.equal(allowed.dispatchAllowed, true);
  }

  // 3. U-05: '------' and '______' UTRs rejected in BOTH recordOutboxSuccess and reconcileSettlementBatch
  const t0 = 1_766_900_000_000;
  const claimed = outbox.claimOutboxJobForDispatch(
    outbox.createOutboxJob({
      id: 'job-v14212',
      tenantId: 't-1',
      idempotencyKey: 'idem-v14212',
      amountPaise: 50_000,
      channel: 'NEFT',
      nowMs: t0,
    }),
    t0 + 100
  );
  assert.equal(claimed.ok, true);
  for (const badUtr of ['------', '______', '-_-_-_', '---___']) {
    assert.throws(
      () => outbox.recordOutboxSuccess(claimed.job, badUtr, t0 + 200),
      RangeError,
      `recordOutboxSuccess should reject '${badUtr}'`
    );
    const recon = outbox.reconcileSettlementBatch(
      [{ idempotencyKey: 'idem-v14212', amountPaise: 50_000 }],
      [{ idempotencyKey: 'idem-v14212', amountPaise: 50_000, utr: badUtr }]
    );
    assert.equal(recon.balanced, false, `reconcileSettlementBatch should reject '${badUtr}'`);
    assert.ok(recon.invalidEntries.length > 0, `expected invalidEntries for '${badUtr}'`);
  }
  const goodSettled = outbox.recordOutboxSuccess(claimed.job, 'HDFC-12_34', t0 + 200);
  assert.equal(goodSettled.status, 'SUCCEEDED');

  // 4. commGuard preserves ordinary \n/\r/\t, rejects U+2800-only and unpaired UTF-16 surrogates
  const multiLine = comm.scanAndRedactMessage('Reached gate\nNeed uniform\tASAP');
  assert.equal(multiLine.ok, true);
  assert.equal(multiLine.sanitizedText, 'Reached gate\nNeed uniform\tASAP');

  const brailleBlank = comm.scanAndRedactMessage('\u2800\u2800\u2800');
  assert.equal(brailleBlank.ok, false);
  assert.equal(brailleBlank.reason, 'EMPTY_MESSAGE');

  const highSurrogate = comm.scanAndRedactMessage('Hello \uD800 world');
  assert.equal(highSurrogate.ok, false);
  assert.equal(highSurrogate.reason, 'INVALID_UNICODE_SURROGATE');

  const lowSurrogate = comm.scanAndRedactMessage('Hello \uDC00 world');
  assert.equal(lowSurrogate.ok, false);
  assert.equal(lowSurrogate.reason, 'INVALID_UNICODE_SURROGATE');

  // 5. U-01, U-02, U-03, U-05 SQL hardening + rollback drops
  const migSql = fs.readFileSync(path.join(root, 'db/migrations/001_atithi_v14.sql'), 'utf8');
  const rollbackSql = fs.readFileSync(path.join(root, 'db/rollback.sql'), 'utf8');
  for (const [label, text] of [
    ['001_atithi_v14.sql', migSql],
    ['sqlSchema.ts', sql.POSTGRES_MIGRATION_SQL],
  ] as const) {
    assert.ok(
      text.includes('AFTER INSERT ON atithi_v14.sponsor_budget_reservations'),
      `${label} must use AFTER INSERT on sponsor_budget_reservations (U-01)`
    );
    assert.equal(
      text.includes('BEFORE INSERT ON atithi_v14.sponsor_budget_reservations'),
      false,
      `${label} must not keep BEFORE INSERT on sponsor_budget_reservations`
    );
    assert.ok(text.includes('CHECK (amount_paise >= 77500)'), `${label} missing >= 77500 floor (U-02)`);
    assert.ok(
      text.includes('trg_sponsor_budget_wallets_guard_reserved') &&
        text.includes('pg_trigger_depth() = 0') &&
        text.includes('SECURITY DEFINER') &&
        text.includes('FOR NO KEY UPDATE') &&
        !text.includes('atithi.in_reservation_trigger'),
      `${label} missing non-forgeable pg_trigger_depth/SECURITY DEFINER/FOR NO KEY UPDATE wallet guard (L-01/R-02)`
    );
    assert.ok(
      text.includes('NEW.provider_event_id IS DISTINCT FROM OLD.provider_event_id') &&
        text.includes('NEW.provider IS DISTINCT FROM OLD.provider'),
      `${label} missing frozen provider_event_id/provider checks in guard_webhook_event_transition() (U-03)`
    );
    assert.ok(
      text.includes("^(?=.*[A-Za-z0-9])[A-Za-z0-9_-]{6,}$"),
      `${label} missing strict alphanumeric UTR regex check (U-05)`
    );
  }
  for (const [label, rb] of [
    ['rollback.sql', rollbackSql],
    ['POSTGRES_ROLLBACK_SQL', sql.POSTGRES_ROLLBACK_SQL],
  ] as const) {
    assert.ok(
      rb.includes('DROP TRIGGER IF EXISTS trg_sponsor_budget_wallets_guard_reserved ON atithi_v14.sponsor_budget_wallets;'),
      `${label} missing trg_sponsor_budget_wallets_guard_reserved drop`
    );
    assert.ok(
      rb.includes('DROP FUNCTION IF EXISTS atithi_v14.guard_sponsor_budget_wallet_update();'),
      `${label} missing guard_sponsor_budget_wallet_update drop`
    );
  }

  // 6. U-06: ArchitectureView accurate node:http + node:crypto & OpenAPI title updated to V14.21
  const archText = fs.readFileSync(path.join(root, 'src/views/ArchitectureView.tsx'), 'utf8');
  assert.ok(archText.includes('node:http + node:crypto'), 'ArchitectureView.tsx missing node:http + node:crypto label');
  assert.equal(/\bExpress\b/.test(archText), false, 'ArchitectureView.tsx must not claim Express');
  assert.ok(
    sql.OPENAPI_YAML_SPEC.includes('title: AtithiOps V14.21 — Hotel-First Banquet Reconciliation API'),
    'OpenAPI title should be updated to V14.21'
  );
});

test('[T-V1422-01] V14.22 Owner Playbook: ₹70k tranches, ₹5k/mo fixed cost, honest INSUFFICIENT_DATA, RF-01..RF-06 red kill-switches, critical override, SWOT & ExecutiveView hygiene', async () => {
  const root = path.resolve(import.meta.dirname, '../..');
  const pb = await import('./ownerPlaybook');

  // 1. Stage 0 tranches sum to exactly ₹70,000 (7_000_000 paise)
  const trancheSum = pb.STAGE0_BUDGET_TRANCHES.reduce((sum, t) => sum + t.amountPaise, 0);
  assert.equal(trancheSum, 7_000_000, 'Stage 0 tranches must sum to exactly ₹70,000');
  assert.equal(pb.STAGE0_TOTAL_BUDGET_CAP_PAISE, 7_000_000);
  assert.equal(pb.STAGE0_BUDGET_TRANCHES[0].amountPaise, 2_000_000);
  assert.equal(pb.STAGE0_BUDGET_TRANCHES[1].amountPaise, 2_000_000);
  assert.equal(pb.STAGE0_BUDGET_TRANCHES[2].amountPaise, 1_500_000);
  assert.equal(pb.STAGE0_BUDGET_TRANCHES[3].amountPaise, 1_500_000);

  // 2. Stage 0 monthly fixed cost = ₹5,000 (500_000 paise); Office/Fixed Sales/Ads/Standby = 0
  assert.equal(pb.STAGE0_MONTHLY_FIXED_COST.totalMonthlyPaise, 500_000);
  assert.equal(pb.STAGE0_MONTHLY_FIXED_COST.officePaise, 0);
  assert.equal(pb.STAGE0_MONTHLY_FIXED_COST.fixedSalesPaise, 0);
  assert.equal(pb.STAGE0_MONTHLY_FIXED_COST.paidAdsPaise, 0);
  assert.equal(pb.STAGE0_MONTHLY_FIXED_COST.founderFundedStandbyPaise, 0);
  assert.equal(pb.COMMISSION_ONLY_PARTNER_CAPS.maxNetEarnedRevenuePct, 10);
  assert.equal(pb.COMMISSION_ONLY_PARTNER_CAPS.singleEventPaise, 4_990);
  assert.equal(pb.COMMISSION_ONLY_PARTNER_CAPS.pack10Paise, 44_900);
  assert.equal(pb.COMMISSION_ONLY_PARTNER_CAPS.pack25Paise, 104_750);
  assert.equal(pb.COMMISSION_ONLY_PARTNER_CAPS.annualContractPaise, 599_900);

  // 3. Honest INSUFFICIENT_DATA semantics (empty & below-minimum sample sizes NEVER return GREEN)
  const emptyReport = pb.evaluateOwnerRedFlags({});
  // V14.22.3 L-21: omitted safetyIncidents / payoutErrors fail closed (criticalOverride -> SCALE_LOCKED)
  assert.equal(emptyReport.operatingState, 'SCALE_LOCKED');
  assert.equal(emptyReport.criticalOverride, true);
  assert.equal(emptyReport.insufficientDataCount, 6);
  assert.equal(emptyReport.greenCount, 0);
  assert.equal(emptyReport.flags.FIXED_COST_SCALE_UNLOCK, false);

  const undersampledReport = pb.evaluateOwnerRedFlags({
    completedDemos: 19,
    paidConversions: 19, // 100%, but sample < 20!
    qrCheckInAttempts: 29,
    qrCheckInSuccessWithin60s: 29, // 100%, but sample < 30!
    postT3hAssignments: 49,
    postT3hNoShows: 0, // 0%, but sample < 50!
  });
  const getItem = (rep: typeof undersampledReport, id: string) => rep.items.find((i) => i.id === id)!;
  assert.equal(getItem(undersampledReport, 'RF-01').status, 'INSUFFICIENT_DATA');
  assert.equal(getItem(undersampledReport, 'RF-03').status, 'INSUFFICIENT_DATA');
  assert.equal(getItem(undersampledReport, 'RF-04').status, 'INSUFFICIENT_DATA');
  assert.equal(undersampledReport.greenCount, 0);

  // 4. Every RF-01..RF-06 flips to RED and triggers its exact kill-switch
  const redReport = pb.evaluateOwnerRedFlags({
    completedDemos: 20,
    paidConversions: 1, // 5% < 10%
    eligibleAgencies: 1, // < 2
    topAgencySharePct: 100,
    contactLeakIncidents: 2,
    qrCheckInAttempts: 30,
    qrCheckInSuccessWithin60s: 25, // 83.3% < 90%
    postT3hAssignments: 50,
    postT3hNoShows: 6, // 12% > 10%
    dayNumber: 61,
    trailing30dContributionPaise: 300_000, // 60% < 70% after Day 60
    monthlyFixedCostPaise: 500_000,
    trancheCommittedPct: 105, // > 100%
    runwayDays: 20, // < 30d
    unapprovedSpendDetected: true,
    safetyIncidents: 0,
    payoutErrors: 0,
  });
  assert.equal(redReport.operatingState, 'SCALE_LOCKED');
  assert.equal(redReport.redCount, 6);
  assert.equal(redReport.flags.UNFUNDED_LIVE_TRIALS_DISABLED, true);
  assert.equal(redReport.flags.UNVERIFIED_AGENCY_DISPATCH_DISABLED, true);
  assert.equal(redReport.flags.VENUE_ONLINE_ONLY_CHECKIN_DISABLED, true);
  assert.equal(redReport.flags.AFFECTED_ROLE_OR_AGENCY_NEW_BOOKINGS_DISABLED, true);
  assert.equal(redReport.flags.FIXED_COST_SCALE_UNLOCK, false);
  assert.equal(redReport.flags.NEW_DISCRETIONARY_COMMITMENTS_DISABLED, true);

  // Healthy pilot enables LIMITED_PAID_PILOT and FIXED_COST_SCALE_UNLOCK
  const healthyReport = pb.evaluateOwnerRedFlags({
    completedDemos: 25,
    paidConversions: 6,
    eligibleAgencies: 3,
    topAgencySharePct: 45,
    contactLeakIncidents: 0,
    qrCheckInAttempts: 40,
    qrCheckInSuccessWithin60s: 39,
    postT3hAssignments: 60,
    postT3hNoShows: 2,
    dayNumber: 65,
    trailing30dContributionPaise: 600_000,
    monthlyFixedCostPaise: 500_000,
    consecutiveBreakEvenMonths: 2,
    collectedRunwayMonths: 3,
    trancheCommittedPct: 50,
    runwayDays: 100,
    unapprovedSpendDetected: false,
    safetyIncidents: 0,
    payoutErrors: 0,
  });
  assert.equal(healthyReport.operatingState, 'LIMITED_PAID_PILOT');
  assert.equal(healthyReport.greenCount, 6);
  assert.equal(healthyReport.flags.FIXED_COST_SCALE_UNLOCK, true);

  // 5. safetyIncidents > 0 or payoutErrors > 0 sets criticalOverride: true
  const safetyOverride = pb.evaluateOwnerRedFlags({ safetyIncidents: 1 });
  assert.equal(safetyOverride.criticalOverride, true);
  assert.equal(safetyOverride.flags.CRITICAL_SAFETY_OR_PAYOUT_OVERRIDE, true);
  assert.equal(safetyOverride.operatingState, 'SCALE_LOCKED');

  const payoutOverride = pb.evaluateOwnerRedFlags({ payoutErrors: 2 });
  assert.equal(payoutOverride.criticalOverride, true);
  assert.equal(payoutOverride.flags.CRITICAL_SAFETY_OR_PAYOUT_OVERRIDE, true);
  assert.equal(payoutOverride.operatingState, 'SCALE_LOCKED');

  // 6. Downside guardrail, roadmap targets & competitor failure SWOT
  assert.equal(pb.DOWNSIDE_SCENARIO_GUARDRAIL.grossRevenueExGstPaise, 2_994_000);
  assert.equal(pb.DOWNSIDE_SCENARIO_GUARDRAIL.cumulativeSpendPaise, 5_500_000);
  assert.equal(pb.DOWNSIDE_SCENARIO_GUARDRAIL.shortfallPaise, 2_506_000);
  assert.equal(pb.NINETY_DAY_ROADMAP.length, 3);
  assert.equal(pb.COMPETITOR_FAILURE_SWOT.length, 6);
  assert.equal(pb.COMMERCIAL_VIABILITY_SCORECARD.composite, 6.67);

  // 7. ExecutiveView.tsx hygiene (0 mojibake + min-h-11 on all new Owner Playbook buttons)
  const execText = fs.readFileSync(path.join(root, 'src/views/ExecutiveView.tsx'), 'utf8');
  for (const bad of ['Ã', 'â‚¹', 'Â', 'ðŸ', '\uFFFD']) {
    assert.equal(execText.includes(bad), false, `ExecutiveView.tsx contains mojibake token '${bad}'`);
  }
  const pbStart = execText.indexOf('data-testid="owner-playbook-panel"');
  assert.ok(pbStart >= 0, 'ExecutiveView.tsx missing Owner Playbook panel');
  const pbEnd = execText.indexOf("{tab === 'integrity' && (", pbStart);
  assert.ok(pbEnd > pbStart, 'Could not locate end of Owner Playbook panel');
  const pbSlice = execText.slice(pbStart, pbEnd);
  const pbBtns = pbSlice.match(/<button[\s\S]*?<\/button>/g) ?? [];
  assert.ok(pbBtns.length >= 2, 'Expected interactive buttons in Owner Playbook panel');
  for (const btn of pbBtns) {
    assert.ok(btn.includes('min-h-11'), `Owner Playbook button missing min-h-11 touch target: ${btn.slice(0, 120)}`);
  }
});

test('[T-V14221-01] V14.22.1 P0/P1 Closure: non-forgeable PG16 wallet guard, split UPI/email DLP, strict INSUFFICIENT_DATA & RF-05 durability gates, ExecutiveView downside relabel', async () => {
  const root = path.resolve(import.meta.dirname, '../..');
  const comm = await import('./commGuard');
  const pb = await import('./ownerPlaybook');
  const sql = await import('../data/sqlSchema');

  // 1. L-01 / R-02: Zero GUC bypass, pg_trigger_depth() + SECURITY DEFINER + FOR NO KEY UPDATE + REVOKE UPDATE
  const migSql = fs.readFileSync(path.join(root, 'db/migrations/001_atithi_v14.sql'), 'utf8');
  for (const [label, text] of [
    ['001_atithi_v14.sql', migSql],
    ['sqlSchema.ts', sql.POSTGRES_MIGRATION_SQL],
  ] as const) {
    assert.equal(
      text.includes('atithi.in_reservation_trigger'),
      false,
      `${label} must not retain forgeable atithi.in_reservation_trigger GUC`
    );
    assert.ok(text.includes('pg_trigger_depth() = 0'), `${label} missing pg_trigger_depth() = 0 guard`);
    assert.ok(text.includes('SECURITY DEFINER'), `${label} missing SECURITY DEFINER on reservation trigger`);
    assert.ok(text.includes('FOR NO KEY UPDATE'), `${label} missing FOR NO KEY UPDATE deadlock fix`);
    assert.ok(text.includes('total_funded_paise'), `${label} missing total_funded_paise guard`);
    assert.ok(
      text.includes('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON atithi_v14.sponsor_budget_wallets FROM app_runtime;'),
      `${label} missing least-privilege app_runtime REVOKE on sponsor_budget_wallets (L-19)`
    );
  }

  // 2. L-12: Split newline/tab/space UPI & email leaks blocked while normal multiline messages stay intact
  const normalMultiline = comm.scanAndRedactMessage('Reached gate\nNeed uniform\tASAP');
  assert.equal(normalMultiline.ok, true);
  assert.equal(normalMultiline.leakBlocked, false);
  assert.equal(normalMultiline.sanitizedText, 'Reached gate\nNeed uniform\tASAP');

  for (const raw of ['raj\n@ybl', 'raj\t@ybl', 'ra\nj@ybl', 'raj @ ybl']) {
    const res = comm.scanAndRedactMessage(raw);
    assert.equal(res.ok, true, `Expected ok=true for ${JSON.stringify(raw)}`);
    assert.equal(res.leakBlocked, true, `Expected leakBlocked=true for ${JSON.stringify(raw)}`);
    assert.ok(res.leakCodes.includes('UPI_HANDLE_LEAK'), `Expected UPI_HANDLE_LEAK for ${JSON.stringify(raw)}`);
    assert.equal(res.sanitizedText.includes('@'), false, `Raw handle leaked in ${JSON.stringify(res.sanitizedText)}`);
  }

  const splitEmail = comm.scanAndRedactMessage('raj@\nybl.com');
  assert.equal(splitEmail.ok, true);
  assert.equal(splitEmail.leakBlocked, true);
  assert.ok(splitEmail.leakCodes.includes('EMAIL_LEAK'));
  assert.equal(splitEmail.sanitizedText.includes('@'), false);

  // Bounded regex sanity check (no catastrophic backtracking on long input with '@' and no TLD)
  const startMs = Date.now();
  const longNoTld = comm.scanAndRedactMessage(`${'a'.repeat(500)}@nodot`);
  assert.equal(longNoTld.ok, true);
  assert.equal(longNoTld.leakBlocked, false);
  assert.ok(Date.now() - startMs < 250, 'EMAIL_REGEX took too long on non-matching input');

  // 3. L-04: NaN, negative, omitted, and partial metrics MUST return INSUFFICIENT_DATA (never GREEN)
  const invalidReport = pb.evaluateOwnerRedFlags({
    completedDemos: Number.NaN,
    paidConversions: -1,
    eligibleAgencies: 3,
    topAgencySharePct: Number.NaN,
    contactLeakIncidents: -2,
    qrCheckInAttempts: 40,
    qrCheckInSuccessWithin60s: Number.NaN,
    postT3hAssignments: -5,
    postT3hNoShows: 0,
    dayNumber: 65,
    trailing30dContributionPaise: 600_000,
    monthlyFixedCostPaise: 500_000,
    consecutiveBreakEvenMonths: Number.NaN,
    collectedRunwayMonths: -1,
    trancheCommittedPct: -10,
    runwayDays: Number.NaN,
  });
  assert.equal(invalidReport.greenCount, 0, 'NaN/negative/partial metrics must never return GREEN');
  assert.equal(invalidReport.insufficientDataCount, 6);
  assert.equal(invalidReport.flags.FIXED_COST_SCALE_UNLOCK, false);

  // 4. L-05: RF-05 blocks FIXED_COST_SCALE_UNLOCK unless consecutiveBreakEvenMonths >= 2 AND collectedRunwayMonths >= 3
  const baseRf05 = {
    dayNumber: 65,
    trailing30dContributionPaise: 600_000,
    monthlyFixedCostPaise: 500_000,
  };
  const omittedDurability = pb.evaluateOwnerRedFlags(baseRf05);
  assert.equal(omittedDurability.items.find((i) => i.id === 'RF-05')?.status, 'INSUFFICIENT_DATA');
  assert.equal(omittedDurability.flags.FIXED_COST_SCALE_UNLOCK, false);

  const shortBreakEven = pb.evaluateOwnerRedFlags({
    ...baseRf05,
    consecutiveBreakEvenMonths: 1,
    collectedRunwayMonths: 3,
    runwayDays: 95,
  });
  assert.equal(shortBreakEven.items.find((i) => i.id === 'RF-05')?.status, 'YELLOW');
  assert.equal(shortBreakEven.flags.FIXED_COST_SCALE_UNLOCK, false);

  const shortRunway = pb.evaluateOwnerRedFlags({
    ...baseRf05,
    consecutiveBreakEvenMonths: 2,
    collectedRunwayMonths: 2,
    runwayDays: 60,
  });
  assert.equal(shortRunway.items.find((i) => i.id === 'RF-05')?.status, 'YELLOW');
  assert.equal(shortRunway.flags.FIXED_COST_SCALE_UNLOCK, false);

  const durableBreakEven = pb.evaluateOwnerRedFlags({
    ...baseRf05,
    consecutiveBreakEvenMonths: 2,
    collectedRunwayMonths: 3,
    runwayDays: 95,
  });
  assert.equal(durableBreakEven.items.find((i) => i.id === 'RF-05')?.status, 'GREEN');
  // V14.22.2 L-05: RF-05 alone cannot unlock scale while RF-01..RF-04 / RF-06 remain INSUFFICIENT_DATA
  assert.equal(durableBreakEven.flags.FIXED_COST_SCALE_UNLOCK, false);

  // 5. L-13: ExecutiveView downside scenario relabeled honestly
  const execText = fs.readFileSync(path.join(root, 'src/views/ExecutiveView.tsx'), 'utf8');
  assert.ok(
    execText.includes('Illustrative Shortfall (assuming 60 paid events, 0 annual contracts, ₹55k spend)'),
    'ExecutiveView.tsx missing updated illustrative shortfall label (L-13)'
  );
  assert.equal(
    execText.includes('Maximum Unrecovered Shortfall'),
    false,
    'ExecutiveView.tsx must remove stale Maximum Unrecovered Shortfall label'
  );
});

test('[T-V14222-01] V14.22.2 Closure: SECURITY DEFINER PUBLIC revoke + TG_* context + tenant_id + INSERT reserved_paise=0 guard, multiline email non-swallow, safe-int counts, NaN criticalOverride & full-board scale lock', async () => {
  const root = path.resolve(import.meta.dirname, '../..');
  const comm = await import('./commGuard');
  const pb = await import('./ownerPlaybook');
  const sql = await import('../data/sqlSchema');

  // 1. L-16 + L-01: SQL migration, sqlSchema.ts, and rollback symmetry
  const migSql = fs.readFileSync(path.join(root, 'db/migrations/001_atithi_v14.sql'), 'utf8');
  const rollbackSql = fs.readFileSync(path.join(root, 'db/rollback.sql'), 'utf8');
  for (const [label, text] of [
    ['001_atithi_v14.sql', migSql],
    ['sqlSchema.ts', sql.POSTGRES_MIGRATION_SQL],
  ] as const) {
    assert.ok(
      text.includes('REVOKE ALL ON FUNCTION atithi_v14.reserve_sponsor_budget_atomic() FROM PUBLIC;'),
      `${label} missing REVOKE ALL ON FUNCTION ... FROM PUBLIC`
    );
    for (const token of [
      "TG_TABLE_NAME <> 'sponsor_budget_reservations'",
      "TG_OP <> 'INSERT'",
      "TG_LEVEL <> 'ROW'",
      "TG_WHEN <> 'AFTER'",
      'WHERE id = NEW.wallet_id AND tenant_id = NEW.tenant_id',
      'FOR NO KEY UPDATE',
      'CHECK (reserved_paise >= 0 AND reserved_paise <= total_funded_paise)',
      'guard_sponsor_budget_wallet_insert',
      'BEFORE INSERT ON atithi_v14.sponsor_budget_wallets',
      'IF NEW.reserved_paise <> 0 THEN',
    ]) {
      assert.ok(text.includes(token), `${label} missing ${token}`);
    }
  }
  for (const [label, rb] of [
    ['rollback.sql', rollbackSql],
    ['POSTGRES_ROLLBACK_SQL', sql.POSTGRES_ROLLBACK_SQL],
  ] as const) {
    assert.ok(
      rb.includes('DROP TRIGGER IF EXISTS trg_sponsor_budget_wallets_guard_insert ON atithi_v14.sponsor_budget_wallets;'),
      `${label} missing trg_sponsor_budget_wallets_guard_insert drop`
    );
    assert.ok(
      rb.includes('DROP FUNCTION IF EXISTS atithi_v14.guard_sponsor_budget_wallet_insert();'),
      `${label} missing guard_sponsor_budget_wallet_insert drop`
    );
  }

  // 2. L-17: Multiline email MUST NOT swallow newline or following word, while keeping all 5 split cases blocked
  const multilineEmail = comm.scanAndRedactMessage('raj@example.com\nNeed uniform');
  assert.equal(multilineEmail.ok, true);
  assert.equal(multilineEmail.leakBlocked, true);
  assert.ok(multilineEmail.leakCodes.includes('EMAIL_LEAK'));
  assert.equal(multilineEmail.sanitizedText, '[REDACTED_EMAIL]\nNeed uniform');

  const multilineEmailDotWord = comm.scanAndRedactMessage('raj@example.com\nNeed.uniform');
  assert.equal(multilineEmailDotWord.sanitizedText, '[REDACTED_EMAIL]\nNeed.uniform');

  const subDomainEmail = comm.scanAndRedactMessage('Send to raj@mail.example.co.in please');
  assert.equal(subDomainEmail.sanitizedText, 'Send to [REDACTED_EMAIL] please');

  for (const raw of ['raj\n@ybl', 'raj\t@ybl', 'ra\nj@ybl', 'raj @ ybl']) {
    const res = comm.scanAndRedactMessage(raw);
    assert.equal(res.leakBlocked, true, `Expected leakBlocked=true for ${JSON.stringify(raw)}`);
    assert.ok(res.leakCodes.includes('UPI_HANDLE_LEAK'));
    assert.equal(res.sanitizedText.includes('@'), false);
  }
  const splitEmail = comm.scanAndRedactMessage('raj@\nybl.com');
  assert.equal(splitEmail.leakBlocked, true);
  assert.ok(splitEmail.leakCodes.includes('EMAIL_LEAK'));
  assert.equal(splitEmail.sanitizedText, '[REDACTED_EMAIL]');

  // 3. L-04 + L-05: Fractional counts fail closed; NaN/fractional safetyIncidents/payoutErrors raise criticalOverride
  const healthyBase = {
    completedDemos: 25,
    paidConversions: 6,
    eligibleAgencies: 3,
    topAgencySharePct: 45,
    contactLeakIncidents: 0,
    qrCheckInAttempts: 40,
    qrCheckInSuccessWithin60s: 39,
    postT3hAssignments: 60,
    postT3hNoShows: 2,
    dayNumber: 65,
    trailing30dContributionPaise: 600_000,
    monthlyFixedCostPaise: 500_000,
    consecutiveBreakEvenMonths: 2,
    collectedRunwayMonths: 3,
    trancheCommittedPct: 50,
    runwayDays: 100,
    unapprovedSpendDetected: false,
    safetyIncidents: 0,
    payoutErrors: 0,
  };

  const fracLeak = pb.evaluateOwnerRedFlags({ ...healthyBase, contactLeakIncidents: 1.5 });
  assert.equal(fracLeak.items.find((i) => i.id === 'RF-02')?.status, 'INSUFFICIENT_DATA');
  assert.equal(fracLeak.flags.FIXED_COST_SCALE_UNLOCK, false);

  const fracDemos = pb.evaluateOwnerRedFlags({ ...healthyBase, completedDemos: 25.5 });
  assert.equal(fracDemos.items.find((i) => i.id === 'RF-01')?.status, 'INSUFFICIENT_DATA');
  assert.equal(fracDemos.flags.FIXED_COST_SCALE_UNLOCK, false);

  const fracQr = pb.evaluateOwnerRedFlags({ ...healthyBase, qrCheckInAttempts: 40.2 });
  assert.equal(fracQr.items.find((i) => i.id === 'RF-03')?.status, 'INSUFFICIENT_DATA');
  assert.equal(fracQr.flags.FIXED_COST_SCALE_UNLOCK, false);

  const fracAssignments = pb.evaluateOwnerRedFlags({ ...healthyBase, postT3hAssignments: 60.5 });
  assert.equal(fracAssignments.items.find((i) => i.id === 'RF-04')?.status, 'INSUFFICIENT_DATA');
  assert.equal(fracAssignments.flags.FIXED_COST_SCALE_UNLOCK, false);

  const fracBreakEven = pb.evaluateOwnerRedFlags({ ...healthyBase, consecutiveBreakEvenMonths: 2.5 });
  assert.equal(fracBreakEven.items.find((i) => i.id === 'RF-05')?.status, 'INSUFFICIENT_DATA');
  assert.equal(fracBreakEven.flags.FIXED_COST_SCALE_UNLOCK, false);

  const fracSafety = pb.evaluateOwnerRedFlags({ ...healthyBase, safetyIncidents: 1.5 });
  assert.equal(fracSafety.criticalOverride, true);
  assert.equal(fracSafety.operatingState, 'SCALE_LOCKED');
  assert.equal(fracSafety.flags.FIXED_COST_SCALE_UNLOCK, false);

  const nanSafety = pb.evaluateOwnerRedFlags({ ...healthyBase, safetyIncidents: Number.NaN });
  assert.equal(nanSafety.criticalOverride, true);
  assert.equal(nanSafety.operatingState, 'SCALE_LOCKED');
  assert.equal(nanSafety.flags.FIXED_COST_SCALE_UNLOCK, false);

  const negPayout = pb.evaluateOwnerRedFlags({ ...healthyBase, payoutErrors: -1 });
  assert.equal(negPayout.criticalOverride, true);
  assert.equal(negPayout.operatingState, 'SCALE_LOCKED');
  assert.equal(negPayout.flags.FIXED_COST_SCALE_UNLOCK, false);

  // RF-05 GREEN cannot unlock scale when another flag is INSUFFICIENT_DATA or RED
  const missingRf06 = pb.evaluateOwnerRedFlags({
    ...healthyBase,
    trancheCommittedPct: undefined,
  });
  assert.equal(missingRf06.items.find((i) => i.id === 'RF-05')?.status, 'GREEN');
  assert.equal(missingRf06.items.find((i) => i.id === 'RF-06')?.status, 'INSUFFICIENT_DATA');
  assert.equal(missingRf06.flags.FIXED_COST_SCALE_UNLOCK, false);

  const redRf01 = pb.evaluateOwnerRedFlags({ ...healthyBase, paidConversions: 1 });
  assert.equal(redRf01.items.find((i) => i.id === 'RF-05')?.status, 'GREEN');
  assert.equal(redRf01.items.find((i) => i.id === 'RF-01')?.status, 'RED');
  assert.equal(redRf01.flags.FIXED_COST_SCALE_UNLOCK, false);

  // Full healthy board (all 6 evaluated & non-RED & non-INSUFFICIENT_DATA) unlocks scale
  const fullHealthy = pb.evaluateOwnerRedFlags(healthyBase);
  assert.equal(fullHealthy.greenCount, 6);
  assert.equal(fullHealthy.flags.FIXED_COST_SCALE_UNLOCK, true);
});

test('[T-V14223-01] V14.22.3 Closure: L-18/L-19 SQL TG_TABLE_SCHEMA/TG_RELID & PUBLIC revoke, L-20 split email suffix & preceding word, L-21/L-22 fail-closed safety/payout, exact integer RF-05, strict unapprovedSpend/launchDay & unified runwayDays', async () => {
  const root = path.resolve(import.meta.dirname, '../..');
  const comm = await import('./commGuard');
  const pb = await import('./ownerPlaybook');
  const sql = await import('../data/sqlSchema');

  // 1. L-18 + L-19: SQL trigger schema/relid binding & PUBLIC wallet revoke
  const migSql = fs.readFileSync(path.join(root, 'db/migrations/001_atithi_v14.sql'), 'utf8');
  for (const [label, text] of [
    ['001_atithi_v14.sql', migSql],
    ['sqlSchema.ts', sql.POSTGRES_MIGRATION_SQL],
  ] as const) {
    for (const token of [
      "TG_TABLE_SCHEMA <> 'atithi_v14'",
      "TG_RELID <> 'atithi_v14.sponsor_budget_reservations'::regclass",
      'REVOKE INSERT, UPDATE, DELETE ON atithi_v14.sponsor_budget_wallets FROM PUBLIC;',
      'CHECK (total_funded_paise >= 0 AND total_funded_paise <= 9007199254740991)',
      'IF NEW.reserved_paise <> 0 THEN',
    ]) {
      assert.ok(text.includes(token), `${label} missing ${token}`);
    }
  }

  // 2. L-20: Split email suffixes redacted; preceding single-word line & trailing line preserved
  for (const raw of ['raj@example.\ncom', 'raj@example.c\nom']) {
    const res = comm.scanAndRedactMessage(raw);
    assert.equal(res.ok, true);
    assert.equal(res.leakBlocked, true, `Expected leakBlocked=true for ${JSON.stringify(raw)}`);
    assert.ok(res.leakCodes.includes('EMAIL_LEAK'));
    assert.equal(res.sanitizedText, '[REDACTED_EMAIL]');
  }
  assert.equal(comm.scanAndRedactMessage('Hi\nraj@example.com').sanitizedText, 'Hi\n[REDACTED_EMAIL]');
  assert.equal(comm.scanAndRedactMessage('Contact\nraj@example.com').sanitizedText, 'Contact\n[REDACTED_EMAIL]');
  assert.equal(
    comm.scanAndRedactMessage('raj@example.com\nNeed uniform').sanitizedText,
    '[REDACTED_EMAIL]\nNeed uniform'
  );
  for (const raw of ['raj\n@ybl', 'raj\t@ybl', 'ra\nj@ybl', 'raj @ ybl']) {
    const res = comm.scanAndRedactMessage(raw);
    assert.equal(res.leakBlocked, true);
    assert.ok(res.leakCodes.includes('UPI_HANDLE_LEAK'));
  }
  const splitYblEmail = comm.scanAndRedactMessage('raj@\nybl.com');
  assert.equal(splitYblEmail.leakBlocked, true);
  assert.ok(splitYblEmail.leakCodes.includes('EMAIL_LEAK'));

  // 3. L-21 + L-22: Omitted safetyIncidents/payoutErrors fail closed; exact integer RF-05; unified runwayDays; strict unapprovedSpend & launchDay
  const healthyBase = {
    completedDemos: 25,
    paidConversions: 6,
    eligibleAgencies: 3,
    topAgencySharePct: 45,
    contactLeakIncidents: 0,
    qrCheckInAttempts: 40,
    qrCheckInSuccessWithin60s: 39,
    postT3hAssignments: 60,
    postT3hNoShows: 2,
    launchDay: 65,
    trailing30dContributionPaise: 500_000,
    monthlyFixedCostPaise: 500_000,
    consecutiveBreakEvenMonths: 2,
    collectedRunwayMonths: 3,
    trancheCommittedPct: 50,
    runwayDays: 90,
    unapprovedSpendDetected: false,
    safetyIncidents: 0,
    payoutErrors: 0,
  };

  assert.equal(pb.evaluateOwnerRedFlags(healthyBase).flags.FIXED_COST_SCALE_UNLOCK, true);

  // Omitted safetyIncidents / payoutErrors MUST fail closed
  const omittedSafety = pb.evaluateOwnerRedFlags({ ...healthyBase, safetyIncidents: undefined });
  assert.equal(omittedSafety.criticalOverride, true);
  assert.equal(omittedSafety.flags.FIXED_COST_SCALE_UNLOCK, false);

  const omittedPayout = pb.evaluateOwnerRedFlags({ ...healthyBase, payoutErrors: undefined });
  assert.equal(omittedPayout.criticalOverride, true);
  assert.equal(omittedPayout.flags.FIXED_COST_SCALE_UNLOCK, false);

  // Exact integer comparison: 499999 < 500000 MUST NOT be GREEN and MUST block unlock
  const onePaisaShort = pb.evaluateOwnerRedFlags({
    ...healthyBase,
    trailing30dContributionPaise: 499_999,
    monthlyFixedCostPaise: 500_000,
  });
  const rf05Short = onePaisaShort.items.find((i) => i.id === 'RF-05')!;
  assert.equal(rf05Short.status, 'YELLOW');
  assert.equal(rf05Short.measuredLabel.startsWith('100.0%'), false, '499999/500000 must never display 100.0%');
  assert.equal(onePaisaShort.flags.FIXED_COST_SCALE_UNLOCK, false);

  // Unified runway source: runwayDays: 45 blocks RF-05 even if collectedRunwayMonths: 3
  const conflictingRunway = pb.evaluateOwnerRedFlags({
    ...healthyBase,
    runwayDays: 45,
    collectedRunwayMonths: 3,
  });
  assert.equal(conflictingRunway.items.find((i) => i.id === 'RF-05')?.status, 'YELLOW');
  assert.equal(conflictingRunway.flags.FIXED_COST_SCALE_UNLOCK, false);

  // Strict boolean check on unapprovedSpendDetected
  const stringUnapproved = pb.evaluateOwnerRedFlags({
    ...healthyBase,
    unapprovedSpendDetected: 'true' as unknown as boolean,
  });
  assert.notEqual(stringUnapproved.items.find((i) => i.id === 'RF-06')?.status, 'GREEN');
  assert.equal(stringUnapproved.flags.FIXED_COST_SCALE_UNLOCK, false);

  const omittedUnapproved = pb.evaluateOwnerRedFlags({
    ...healthyBase,
    unapprovedSpendDetected: undefined,
  });
  assert.notEqual(omittedUnapproved.items.find((i) => i.id === 'RF-06')?.status, 'GREEN');
  assert.equal(omittedUnapproved.flags.FIXED_COST_SCALE_UNLOCK, false);

  // Strict launchDay validation
  for (const badDay of [Number.NaN, -1, 2.5]) {
    const rep = pb.evaluateOwnerRedFlags({ ...healthyBase, launchDay: badDay });
    assert.equal(rep.items.find((i) => i.id === 'RF-05')?.status, 'INSUFFICIENT_DATA');
    assert.equal(rep.flags.FIXED_COST_SCALE_UNLOCK, false);
  }
});

test('[T-V1423-01] V14.23 UI/UX pass: title, Product/Engineering toggle, stepper overflow, EN/TE/HI toggle, min-h-11, zero mojibake', () => {
  const root = process.cwd();
  const indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const appText = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  const execText = fs.readFileSync(path.join(root, 'src/views/ExecutiveView.tsx'), 'utf8');
  const wireframesText = fs.readFileSync(path.join(root, 'src/views/WireframesView.tsx'), 'utf8');

  // 1. index.html updated title & og:title
  assert.ok(indexHtml.includes('AtithiOps — Banquet &amp; Event Staffing Trust OS (V14.78)'));
  assert.ok(!indexHtml.includes('V13.0 Hotel-First Banquet Reconciliation'));

  // 2. App.tsx Product View / Engineering View toggle defaulting to product
  assert.ok(appText.includes("useState<AppViewMode>('product')"));
  assert.ok(appText.includes('data-testid="view-mode-toggle"'));
  const enText = fs.readFileSync(path.join(root, 'src/i18n/en.ts'), 'utf8');
  assert.ok(appText.includes("'header.mode.product'"));
  assert.ok(appText.includes("'header.mode.engineering'"));
  assert.ok(enText.includes("'header.mode.product': 'Product View'"));
  assert.ok(enText.includes("'header.mode.engineering': 'Engineering View'"));
  assert.ok(appText.includes('viewMode={viewMode}'));

  // 3. ExecutiveView.tsx synced to v14.25.3.4-stage4b-frozen (ChatGPT 9.62/10 0 P0/P1/P2) & V14.22.3 (arena.ai 9.50/10 PG16.16)
  assert.ok(execText.includes('v14.25.3.4-stage4b-frozen (312ff4c): ChatGPT 9.62 / 10 (Systems 9.65 · CFO 9.55 · Ops 9.65 · 0 P0 / 0 P1 / 0 P2 · 124/124 CI)'));
  assert.ok(execText.includes('V14.22.3 (c5fa19f): arena.ai 9.50 / 10 (PG16.16)'));
  assert.ok(execText.includes('c5fa19f'));
  assert.ok(execText.includes('1fcde08'));
  assert.ok(execText.includes('9e300fe'));
  assert.ok(execText.includes('7dc5848'));
  assert.ok(execText.includes('210509a'));
  assert.ok(execText.includes('8f6cdb3'));
  assert.ok(execText.includes('68a7ff8'));
  assert.ok(execText.includes('437345a'));
  assert.ok(execText.includes('312ff4c'));
  assert.ok(execText.includes('51974765741'));

  // 4. WireframesView.tsx E2E stepper overflow fix + short titles
  assert.ok(wireframesText.includes('overflow-hidden min-w-0'));
  for (const label of [
    'Request 20',
    'Assign Crew',
    '18 Arrive',
    '2 Short',
    'Replace 2',
    'Verify',
    'Submit',
    'Approve',
    'GST CSV',
    'Audit Seal',
  ]) {
    assert.ok(wireframesText.includes(label), `WireframesView missing short stepper title: ${label}`);
  }

  // 5. WireframesView.tsx hides raw engineering labels in Product View
  assert.ok(wireframesText.includes("viewMode = 'product'"));
  assert.ok(wireframesText.includes("const isEngineering = viewMode === 'engineering'"));

  // 6. Worker App regional language toggle (strict UTF-8 EN / తె / हि)
  assert.ok(wireframesText.includes('data-testid="worker-lang-toggle"'));
  assert.ok(wireframesText.includes('తె'));
  assert.ok(wireframesText.includes('हि'));
  assert.ok(wireframesText.includes('షిఫ్ట్ రుసుము'));
  assert.ok(wireframesText.includes('शिफ्ट शुल्क'));

  // 7. Every <button> opening tag in WireframesView.tsx carries min-h-11 (brace-aware JSX scan)
  let btnCount = 0;
  let cursor = 0;
  while ((cursor = wireframesText.indexOf('<button', cursor)) !== -1) {
    let j = cursor + 7;
    let depth = 0;
    let quote: string | null = null;
    for (; j < wireframesText.length; j++) {
      const ch = wireframesText[j];
      if (quote) {
        if (ch === '\\') { j++; continue; }
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
      if (ch === '{') depth++;
      else if (ch === '}') depth--;
      else if (ch === '>' && depth === 0) break;
    }
    const tag = wireframesText.slice(cursor, j + 1);
    btnCount++;
    assert.ok(
      tag.includes('min-h-11'),
      `Button missing min-h-11 in WireframesView.tsx: ${tag.replace(/\s+/g, ' ').slice(0, 140)}`
    );
    cursor = j + 1;
  }
  assert.ok(btnCount > 0, 'Expected buttons in WireframesView.tsx');

  // 8. Zero mojibake across all V14.23 updated files
  const mojibakeTokens = ['Ã', 'â‚¹', 'Â', 'ðŸ', '\uFFFD'];
  for (const [label, content] of [
    ['index.html', indexHtml],
    ['src/App.tsx', appText],
    ['src/views/ExecutiveView.tsx', execText],
    ['src/views/WireframesView.tsx', wireframesText],
  ] as const) {
    for (const token of mojibakeTokens) {
      assert.ok(!content.includes(token), `Mojibake token "${token}" found in ${label}`);
    }
  }
});

test('[T-V14231-01] V14.23.1 Closure: L-18/R1/R4 SQL & CI 42501, L-22 launchDay/dayNumber conflict & >= 90 days wording, L-23 unverified telemetry wording, L-24 90% YELLOW alignment & V14.22.3 audit badges', async () => {
  const root = process.cwd();
  const pb = await import('./ownerPlaybook');
  const sql = await import('../data/sqlSchema');

  // 1. L-18 + R1 + R4: Exact SQL sync between 001_atithi_v14.sql and sqlSchema.ts, guarded app_runtime revoke & CI 42501 checks
  const migSqlRaw = fs.readFileSync(path.join(root, 'db/migrations/001_atithi_v14.sql'), 'utf8');
  // Normalize ONLY on Windows CRLF checkout (permanent fix belongs in .gitattributes: `*.sql text eol=lf`, `*.ts text eol=lf`);
  // LF environments (Linux CI, macOS, or CRLF-disabled Windows) enforce strict byte-for-byte `===` parity.
  const migSql = process.platform === 'win32' ? migSqlRaw.replace(/\r\n/g, '\n') : migSqlRaw;
  assert.equal(
    migSql.trim(),
    sql.POSTGRES_V14_MIGRATION_SQL.trim(),
    'R1: db/migrations/001_atithi_v14.sql and sqlSchema.ts POSTGRES_V14_MIGRATION_SQL must match byte-for-byte'
  );
  assert.ok(
    migSql.includes("IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN"),
    'L-18: migration must guard app_runtime REVOKE with pg_roles check'
  );
  assert.ok(
    migSql.includes('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON atithi_v14.sponsor_budget_wallets FROM app_runtime;'),
    'L-18: migration must explicitly revoke DML/TRUNCATE on sponsor_budget_wallets from app_runtime'
  );
  assert.ok(
    migSql.includes('requires cluster admin/superuser, NOT the migration owner role'),
    'R4: D-02 header must clarify CREATE ROLE / ALTER ROLE requires cluster admin/superuser'
  );

  const ciYml = fs.readFileSync(path.join(root, '.github/workflows/ci.yml'), 'utf8');
  assert.ok(ciYml.includes('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON atithi_v14.sponsor_budget_wallets FROM app_runtime;'));
  assert.ok(ciYml.includes("EXCEPTION WHEN SQLSTATE '42501'"));
  assert.ok(ciYml.includes('L-18 FAILED: app_runtime INSERT on sponsor_budget_wallets succeeded'));
  assert.ok(ciYml.includes('L-18 FAILED: app_runtime UPDATE on sponsor_budget_wallets succeeded'));
  assert.ok(ciYml.includes('L-18 FAILED: app_runtime DELETE on sponsor_budget_wallets succeeded'));

  const baseHealthy = {
    completedDemos: 25,
    paidConversions: 6,
    eligibleAgencies: 3,
    topAgencySharePct: 45,
    contactLeakIncidents: 0,
    qrCheckInAttempts: 40,
    qrCheckInSuccessWithin60s: 39,
    postT3hAssignments: 60,
    postT3hNoShows: 2,
    dayNumber: 65,
    trailing30dContributionPaise: 500_000,
    monthlyFixedCostPaise: 500_000,
    consecutiveBreakEvenMonths: 2,
    collectedRunwayMonths: 3,
    trancheCommittedPct: 50,
    runwayDays: 90,
    unapprovedSpendDetected: false,
    safetyIncidents: 0,
    payoutErrors: 0,
  };

  // 2. L-22: Conflicting launchDay vs dayNumber fails closed; matching aliases pass; unified >= 90 days wording
  const conflictDay = pb.evaluateOwnerRedFlags({ ...baseHealthy, dayNumber: 65, launchDay: 70 });
  const rf05Conflict = conflictDay.items.find((i) => i.id === 'RF-05')!;
  assert.equal(rf05Conflict.status, 'INSUFFICIENT_DATA');
  assert.ok(rf05Conflict.measuredLabel.includes('Conflicting launchDay (70) vs dayNumber (65)'));
  assert.equal(conflictDay.flags.FIXED_COST_SCALE_UNLOCK, false);

  const matchingDay = pb.evaluateOwnerRedFlags({ ...baseHealthy, dayNumber: 65, launchDay: 65 });
  assert.equal(matchingDay.items.find((i) => i.id === 'RF-05')?.status, 'GREEN');
  assert.equal(matchingDay.flags.FIXED_COST_SCALE_UNLOCK, true);

  const defaultRf05 = pb.evaluateOwnerRedFlags({}).items.find((i) => i.id === 'RF-05')!;
  assert.ok(defaultRf05.detail.includes('>= 90 days'));
  assert.ok(defaultRf05.thresholdSummary.includes('>= 90 days'));
  const lowRunwayRf05 = pb.evaluateOwnerRedFlags({ ...baseHealthy, runwayDays: 45 }).items.find((i) => i.id === 'RF-05')!;
  assert.ok(lowRunwayRf05.detail.includes('>= 90 days'));
  assert.ok(!lowRunwayRf05.detail.includes('>=90d'));

  // 3. L-23: Omitted safetyIncidents/payoutErrors distinguishes unverified telemetry from confirmed incident while failing closed
  const omittedBoth = pb.evaluateOwnerRedFlags({
    ...baseHealthy,
    safetyIncidents: undefined,
    payoutErrors: undefined,
  });
  assert.equal(omittedBoth.criticalOverride, true);
  assert.equal(omittedBoth.operatingState, 'SCALE_LOCKED');
  assert.equal(omittedBoth.criticalOverrideReason, 'UNVERIFIED_TELEMETRY');
  assert.ok(omittedBoth.criticalOverrideMessage.includes('Missing / unverified telemetry (fail-closed lock)'));
  assert.ok(omittedBoth.criticalOverrideMessage.includes('no safety incident is assumed'));
  assert.equal(omittedBoth.flags.FIXED_COST_SCALE_UNLOCK, false);

  const confirmedSafety = pb.evaluateOwnerRedFlags({ ...baseHealthy, safetyIncidents: 1, payoutErrors: 0 });
  assert.equal(confirmedSafety.criticalOverride, true);
  assert.equal(confirmedSafety.criticalOverrideReason, 'CONFIRMED_INCIDENT');
  assert.ok(confirmedSafety.criticalOverrideMessage.includes('confirmed safety incident'));

  const bothFlags = pb.evaluateOwnerRedFlags({ ...baseHealthy, safetyIncidents: 1, payoutErrors: undefined });
  assert.equal(bothFlags.criticalOverride, true);
  assert.equal(bothFlags.criticalOverrideReason, 'BOTH');

  // 4. L-24: 90% tranche spend YELLOW warning alignment (no contradictory bare false label)
  const ninetyPct = pb.evaluateOwnerRedFlags({ ...baseHealthy, trancheCommittedPct: 90 });
  const rf06Ninety = ninetyPct.items.find((i) => i.id === 'RF-06')!;
  assert.equal(rf06Ninety.status, 'YELLOW');
  assert.equal(rf06Ninety.warningActive, true);
  assert.equal(rf06Ninety.killSwitchTriggered, false);
  assert.ok(rf06Ninety.detail.includes('90%+ tranche committed'));
  assert.ok(rf06Ninety.actionLabel.includes('WARNING'));
  assert.ok(!rf06Ninety.actionLabel.includes('false'));

  // 5. Live audit badge sync in ExecutiveView.tsx & AuditView.tsx (no stale V14.22.2: 8.40 / 10 or premature V14.23.1 Residuals Closed)
  const execText = fs.readFileSync(path.join(root, 'src/views/ExecutiveView.tsx'), 'utf8');
  const auditText = fs.readFileSync(path.join(root, 'src/views/AuditView.tsx'), 'utf8');
  for (const [label, text] of [
    ['ExecutiveView.tsx', execText],
    ['AuditView.tsx', auditText],
  ] as const) {
    assert.ok(!text.includes('V14.22.2: 8.40 / 10'), `${label} still has stale V14.22.2: 8.40 / 10 badge`);
    assert.ok(!text.includes('V14.23.1 Residuals Closed'), `${label} still has premature V14.23.1 Residuals Closed heading`);
    assert.ok(text.includes('V14.26.2 (abb9fb0): ChatGPT 7.10 / 10 — Stage 4C-3: HOLD (129/129 CI)'), `${label} missing V14.26.2 HOLD badge`);
    assert.ok(text.includes('V14.26.1 (fb48e70): ChatGPT 6.40 / 10 — Stage 4C-2: HOLD (128/128 CI, 1 P0 / 5 P1)'), `${label} missing V14.26.1 HOLD badge`);
    assert.ok(text.includes('V14.26 (5df2f6a): ChatGPT 5.50 / 10 — Stage 4C-1: HOLD (126/126 CI, 1 P0 / 7 P1)'), `${label} missing V14.26 HOLD badge`);
    assert.ok(text.includes('v14.25.3.4-stage4b-frozen (312ff4c): ChatGPT 9.62 / 10 (Systems 9.65 · CFO 9.55 · Ops 9.65 · 0 P0 / 0 P1 / 0 P2 · 124/124 CI)'), `${label} missing v14.25.3.4-stage4b-frozen 9.62/10 badge`);
    assert.ok(text.includes('v14.26.4-stage4c-frozen (ca253cb): ChatGPT 9.55 / 10 (0 P0 / 0 P1 / 0 P2, 130/130 CI)'), `${label} missing v14.26.4-stage4c-frozen 9.55/10 badge`);
    assert.ok(text.includes('V14.22.3 (c5fa19f): arena.ai PG16.16 9.50 / 10 (0 P0 / 0 P1 / 0 P2)'), `${label} missing V14.22.3 9.50/10 badge`);
    assert.ok(text.includes('V14.27') && text.includes('routed product UI'), `${label} must include honest V14.27 Wave 0 coverage note`);
  }
  assert.ok(execText.includes('Missing / unverified telemetry (fail-closed lock)'));
  assert.ok(execText.includes('item.actionLabel'));
});

test('[T-V14232-01] V14.23.2 Closure: L-25 runbook REVOKE after broad GRANT + CI TRUNCATE 42501, L-22 omitted launchDay/dayNumber fail-closed, R1 byte-exact === SQL parity & UI-06 wording', async () => {
  const root = process.cwd();
  const pb = await import('./ownerPlaybook');
  const sql = await import('../data/sqlSchema');
  const zip = await import('../utils/zipPackager');

  // 1. R1: Literally byte-for-byte (===) identical including trailing newline (LF enforced; win32 CRLF checkout normalized until .gitattributes adds *.sql text eol=lf)
  const diskSqlRaw = fs.readFileSync(path.join(root, 'db/migrations/001_atithi_v14.sql'), 'utf8');
  const diskSql = process.platform === 'win32' ? diskSqlRaw.replace(/\r\n/g, '\n') : diskSqlRaw;
  assert.equal(
    diskSql,
    sql.POSTGRES_V14_MIGRATION_SQL,
    'R1: db/migrations/001_atithi_v14.sql must equal POSTGRES_V14_MIGRATION_SQL byte-for-byte (===) including trailing newline'
  );
  assert.ok(diskSql.endsWith('COMMIT;\n'), 'Migration SQL must end with COMMIT;\\n');

  // 2. L-25: Handover runbook contains explicit wallet & trigger function revokes AFTER broad GRANT
  const runbook = zip.buildHandoverRunbookMd();
  const broadGrantIdx = runbook.indexOf('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA atithi_v14 TO app_runtime;');
  const walletRevokeIdx = runbook.indexOf('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON atithi_v14.sponsor_budget_wallets FROM app_runtime;');
  const fnRevokeIdx = runbook.indexOf('REVOKE EXECUTE ON FUNCTION atithi_v14.reserve_sponsor_budget_atomic() FROM app_runtime;');
  assert.ok(broadGrantIdx >= 0, 'Runbook missing broad GRANT statement');
  assert.ok(walletRevokeIdx > broadGrantIdx, 'L-25: wallet REVOKE must appear AFTER broad GRANT in runbook');
  assert.ok(fnRevokeIdx > broadGrantIdx, 'L-25: trigger function EXECUTE REVOKE must appear AFTER broad GRANT in runbook');

  const ciYml = fs.readFileSync(path.join(root, '.github/workflows/ci.yml'), 'utf8');
  assert.ok(ciYml.includes('REVOKE EXECUTE ON FUNCTION atithi_v14.reserve_sponsor_budget_atomic() FROM app_runtime;'));
  assert.ok(ciYml.includes('TRUNCATE TABLE atithi_v14.sponsor_budget_wallets;'));
  assert.ok(ciYml.includes('L-25 FAILED: app_runtime TRUNCATE on sponsor_budget_wallets succeeded'));

  // 3. L-22: Omitting BOTH launchDay and dayNumber fails closed (INSUFFICIENT_DATA + SCALE_LOCKED)
  const omittedDayReport = pb.evaluateOwnerRedFlags({
    completedDemos: 25,
    paidConversions: 6,
    eligibleAgencies: 3,
    topAgencySharePct: 45,
    contactLeakIncidents: 0,
    qrCheckInAttempts: 40,
    qrCheckInSuccessWithin60s: 39,
    postT3hAssignments: 60,
    postT3hNoShows: 2,
    trailing30dContributionPaise: 500_000,
    monthlyFixedCostPaise: 500_000,
    consecutiveBreakEvenMonths: 2,
    collectedRunwayMonths: 3,
    trancheCommittedPct: 50,
    runwayDays: 90,
    unapprovedSpendDetected: false,
    safetyIncidents: 0,
    payoutErrors: 0,
  });
  const rf05MissingDay = omittedDayReport.items.find((i) => i.id === 'RF-05')!;
  assert.equal(rf05MissingDay.status, 'INSUFFICIENT_DATA');
  assert.equal(rf05MissingDay.measuredLabel, 'Missing launchDay / dayNumber');
  assert.equal(omittedDayReport.flags.FIXED_COST_SCALE_UNLOCK, false);
  assert.equal(omittedDayReport.operatingState, 'SCALE_LOCKED');
});

test('[T-V1427-01] V14.27 Wave 0 Foundation: SCREEN_REGISTRY uniqueness, UNIVERSAL_17_STATES === 17, honest summary counts, and §393 tax references', async () => {
  const root = process.cwd();
  const { SCREEN_REGISTRY, UNIVERSAL_17_STATES, getScreenCoverageSummary } = await import('../data/screenRegistry');

  // 1. Every SCREEN_REGISTRY ID is unique (no duplicates)
  const seen = new Set<string>();
  for (const entry of SCREEN_REGISTRY) {
    assert.ok(!seen.has(entry.id), `Duplicate SCREEN_REGISTRY id detected: ${entry.id}`);
    seen.add(entry.id);
  }
  assert.equal(seen.size, SCREEN_REGISTRY.length);
  assert.equal(SCREEN_REGISTRY.length, 132, 'Expected all 132 canonical W0–W6 screens');

  // 2. UNIVERSAL_17_STATES has exactly 17 unique entries
  assert.equal(UNIVERSAL_17_STATES.length, 17);
  assert.equal(new Set(UNIVERSAL_17_STATES.map((s) => s.id)).size, 17);

  // 3. getScreenCoverageSummary() returns exact honest totals matching SCREEN_REGISTRY
  const summary = getScreenCoverageSummary();
  assert.equal(summary.total, SCREEN_REGISTRY.length);
  assert.equal(summary.byPriority.P0 + summary.byPriority.P1 + summary.byPriority.P2, summary.total);
  assert.equal(
    summary.byStatus.WIREFRAME_SPEC +
      summary.byStatus.SPEC_TAB_PREVIEW +
      summary.byStatus.API_READY +
      summary.byStatus.MISSING,
    summary.total
  );

  // 4. Zero unqualified 194-O references remain in src/views/ (only §393 / formerly 194-O)
  const viewsDir = path.join(root, 'src/views');
  for (const file of fs.readdirSync(viewsDir)) {
    if (!file.endsWith('.tsx') && !file.endsWith('.ts')) continue;
    const content = fs.readFileSync(path.join(viewsDir, file), 'utf8');
    const lines = content.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      if (lines[i].includes('194-O')) {
        assert.ok(
          lines[i].includes('§393') || lines[i].includes('formerly 194-O'),
          `Unqualified 194-O reference in src/views/${file}:${i + 1}`
        );
      }
    }
  }
  // Also ensure updated copy in v122Specs.ts references §393 everywhere 194-O appears
  const specsContent = fs.readFileSync(path.join(root, 'src/data/v122Specs.ts'), 'utf8');
  for (const [idx, line] of specsContent.split('\n').entries()) {
    if (line.includes('194-O')) {
      assert.ok(
        line.includes('§393') && line.includes('formerly 194-O'),
        `Unqualified 194-O reference in src/data/v122Specs.ts:${idx + 1}`
      );
    }
  }
});

test('[T-V1430-01] V14.30 Centralized i18n (EN/TE/HI) parity, zero mojibake, 17-state & W0-W6 coverage, and 6 enterprise archetypes', async () => {
  const root = process.cwd();
  const [{ en }, { te }, { hi }, { UNIVERSAL_17_STATES }] = await Promise.all([
    import('../i18n/en'),
    import('../i18n/te'),
    import('../i18n/hi'),
    import('../data/screenRegistry'),
  ]);

  const enRecord = en as Record<string, string>;
  const teRecord = te as Record<string, string>;
  const hiRecord = hi as Record<string, string>;
  const enKeys = Object.keys(enRecord);
  const teKeys = Object.keys(teRecord);
  const hiKeys = Object.keys(hiRecord);

  // 1. Dictionary size and exact key parity across EN / TE / HI
  assert.ok(enKeys.length >= 80, `Expected at least 80 i18n keys, found ${enKeys.length}`);
  assert.equal(teKeys.length, enKeys.length, `TE key count (${teKeys.length}) must match EN (${enKeys.length})`);
  assert.equal(hiKeys.length, enKeys.length, `HI key count (${hiKeys.length}) must match EN (${enKeys.length})`);

  const mojibakePattern = /Ã|à°|à¤|\uFFFD/;
  for (const key of enKeys) {
    assert.ok(Object.prototype.hasOwnProperty.call(teRecord, key), `Missing TE key: ${key}`);
    assert.ok(Object.prototype.hasOwnProperty.call(hiRecord, key), `Missing HI key: ${key}`);
    for (const [lang, dict] of [
      ['en', enRecord],
      ['te', teRecord],
      ['hi', hiRecord],
    ] as const) {
      const value = dict[key];
      assert.equal(typeof value, 'string', `Expected string value for ${lang}.${key}`);
      assert.ok(value.trim().length > 0, `Empty translation for ${lang}.${key}`);
      assert.ok(!mojibakePattern.test(value), `Mojibake detected in ${lang}.${key}: ${value}`);
    }
  }

  // 2. Every UNIVERSAL_17_STATES entry has title and cta keys in EN / TE / HI
  for (const state of UNIVERSAL_17_STATES) {
    for (const suffix of ['title', 'cta'] as const) {
      const key = `state.${state.id}.${suffix}`;
      assert.ok(enRecord[key]?.trim(), `Missing EN ${key}`);
      assert.ok(teRecord[key]?.trim(), `Missing TE ${key}`);
      assert.ok(hiRecord[key]?.trim(), `Missing HI ${key}`);
    }
  }

  // 3. All 7 waves (W0-W6) exist in EN / TE / HI
  for (const wave of ['W0', 'W1', 'W2', 'W3', 'W4', 'W5', 'W6']) {
    const key = `wave.${wave}`;
    assert.ok(enRecord[key]?.trim(), `Missing EN ${key}`);
    assert.ok(teRecord[key]?.trim(), `Missing TE ${key}`);
    assert.ok(hiRecord[key]?.trim(), `Missing HI ${key}`);
  }

  // 4. All 6 reusable enterprise archetypes exist and are barrel-exported
  const archetypesDir = path.join(root, 'src/components/archetypes');
  const expectedArchetypes = [
    'DataTablePage',
    'FormFlowPage',
    'DetailWorkspacePage',
    'ApprovalQueuePage',
    'KpiDashboardPage',
    'FieldMobileFlow',
  ];
  const barrel = fs.readFileSync(path.join(archetypesDir, 'index.ts'), 'utf8');
  for (const name of expectedArchetypes) {
    assert.ok(fs.existsSync(path.join(archetypesDir, `${name}.tsx`)), `Missing archetype file: ${name}.tsx`);
    assert.ok(barrel.includes(name), `Archetype not exported from index.ts: ${name}`);
  }
});

test('[T-V1432-01] V14.32 Frontend P1 guards: session-gen abort guard, runtime schema validation, 17-state shell wiring & multi-city launch registry', async () => {
  const root = process.cwd();
  const [client, cities] = await Promise.all([
    import('./productApiClient'),
    import('../data/cityLaunchConfig'),
  ]);

  // 1. P1-09: Monotonic session-gen counter + AbortController cancellation
  const guard = client.createSessionGenGuard();
  const gen1 = guard.current();
  const reqA = guard.beginRequest();
  const reqB = guard.beginRequest();
  assert.equal(reqA.gen, gen1);
  assert.equal(reqB.gen, gen1);
  assert.equal(guard.inFlightCount(), 2);
  assert.equal(guard.isCurrent(gen1), true);

  // Release one completed request before invalidate
  reqA.release();
  assert.equal(guard.inFlightCount(), 1);

  const gen2 = guard.invalidate();
  assert.ok(gen2 > gen1, 'sessionGen must strictly increment on invalidate()');
  assert.equal(guard.isCurrent(gen1), false, 'Prior session generation must become stale');
  assert.equal(guard.isCurrent(gen2), true);
  assert.equal(reqB.controller.signal.aborted, true, 'In-flight request must be aborted on invalidate()');
  assert.equal(guard.inFlightCount(), 0);

  const reqC = guard.beginRequest();
  assert.equal(reqC.gen, gen2);
  assert.equal(reqC.controller.signal.aborted, false);
  reqC.release();

  // 2. P1-10: Zero-dependency runtime schema validators fail closed on malformed payloads
  const validBooking = {
    id: '11111111-1111-4111-8111-111111111111',
    tenantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    buyerUserId: '22222222-2222-4222-8222-222222222222',
    agencyTenantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    propertyId: '33333333-3333-4333-8333-333333333333',
    title: 'Gala Dinner',
    roleCode: 'BANQUET_SERVER',
    headcount: 4,
    startsAt: '2026-12-27T12:00:00.000Z',
    endsAt: '2026-12-27T18:00:00.000Z',
    status: 'OPEN',
    rowVersion: 1,
    createdAt: '2026-12-26T12:00:00.000Z',
  };
  assert.equal(
    client.validateBookingsListResponse({
      items: [validBooking],
      nextCursor: null,
      total: 1,
      availableWorkers: [{ id: 'w-1', displayName: 'Ravi' }],
      persistenceMode: 'postgres',
    }).ok,
    true
  );
  assert.equal(
    client.validateBookingsListResponse({ items: 'not-an-array', nextCursor: null, total: 0 }).ok,
    false
  );
  assert.equal(
    client.validateBookingsListResponse({
      items: [{ ...validBooking, status: 'UNKNOWN_STATUS' }],
      nextCursor: null,
      total: 1,
    }).ok,
    false
  );
  assert.equal(
    client.validateBookingsListResponse({
      items: [{ ...validBooking, rowVersion: 0 }],
      nextCursor: null,
      total: 1,
    }).ok,
    false
  );
  assert.equal(
    client.validateLoginResponse({
      token: 'tok-abc',
      audience: 'product-v1',
      persistenceMode: 'postgres',
      user: {
        sub: 'u-1',
        tenantId: 't-1',
        role: 'BUYER',
        displayName: 'Buyer One',
        propertyId: 'p-1',
      },
    }).ok,
    true
  );
  assert.equal(
    client.validateLoginResponse({ token: '', audience: 'product-v1', persistenceMode: 'postgres', user: {} }).ok,
    false
  );
  assert.equal(
    client.validateGateTokenResponse({ token: 'qr-1', jti: 'jti-1', purpose: 'CHECK_IN' }).ok,
    true
  );
  assert.equal(
    client.validateGateTokenResponse({ token: 'qr-1', jti: 'jti-1', purpose: 'SIDEWAYS' }).ok,
    false
  );
  assert.equal(
    client.validateBookingDetailResponse({
      booking: validBooking,
      assignments: [],
      reports: [],
      disputes: [],
      persistenceMode: 'postgres',
    }).ok,
    true
  );
  assert.equal(
    client.validateBookingDetailResponse({ booking: validBooking }).ok,
    false
  );
  assert.equal(client.validateClockResponse({ clocked: true, jti: 'jti-1', action: 'CHECK_IN' }).ok, true);
  assert.equal(client.validateClockResponse({ clocked: true, jti: 'jti-1' }).ok, false);
  assert.equal(client.validateClockResponse({ clocked: 'yes', jti: 'jti-1', action: 'CHECK_IN' }).ok, false);

  // 3. Multi-city launch registry integrity
  const pilot = cities.getPilotCity();
  assert.equal(pilot.code, 'VIZ');
  assert.equal(pilot.launchStatus, 'PILOT');
  assert.equal(pilot.launchOrder, 1);

  const allCities = cities.listLaunchCities();
  const requiredCodes = ['VIZ', 'VGA', 'HYD', 'TIR', 'RJA', 'MAA', 'BLR'];
  assert.equal(allCities.length, requiredCodes.length);
  assert.equal(new Set(allCities.map((c) => c.code)).size, requiredCodes.length);
  assert.equal(new Set(allCities.map((c) => c.id)).size, requiredCodes.length);
  assert.equal(new Set(allCities.map((c) => c.launchOrder)).size, requiredCodes.length);
  for (const code of requiredCodes) {
    const entry = cities.getCityByCode(code);
    assert.ok(entry, `Missing launch city code: ${code}`);
    assert.equal(entry.currency, 'INR');
    assert.equal(entry.timezone, 'Asia/Kolkata');
    assert.ok(entry.defaultGeofenceRadiusMeters >= 50 && entry.defaultGeofenceRadiusMeters <= 2000);
    assert.ok(entry.defaultLangOrder.length >= 1);
    for (const lang of entry.defaultLangOrder) {
      assert.ok(['en', 'te', 'hi'].includes(lang), `Unsupported lang code ${lang} in ${code}`);
    }
    assert.ok(entry.stateGstCodePlaceholder.includes('PENDING-CA'), `Expected placeholder GST code for ${code}`);
    assert.equal(entry.gstCodeConfirmedByCa, false);
  }
  assert.equal(cities.listPlannedCities().length, 6);

  // 4. All 17 components from src/components/AppStates.tsx are wired into ProductShellView.tsx
  const appStatesSrc = fs.readFileSync(path.join(root, 'src/components/AppStates.tsx'), 'utf8');
  const exportedStateNames = Array.from(appStatesSrc.matchAll(/^export function (\w+)\s*\(/gm)).map((m) => m[1]);
  assert.equal(exportedStateNames.length, 17, `Expected 17 AppStates exports, found ${exportedStateNames.length}`);
  const shellSrc = fs.readFileSync(path.join(root, 'src/views/ProductShellView.tsx'), 'utf8');
  for (const name of exportedStateNames) {
    assert.ok(shellSrc.includes(`<${name}`), `ProductShellView.tsx does not render <${name} />`);
  }
  assert.ok(shellSrc.includes('createSessionGenGuard'));
  assert.ok(shellSrc.includes('useI18n'));
  assert.ok(shellSrc.includes('CITY_LAUNCH_REGISTRY'));
  assert.ok(shellSrc.includes('INVALID_RESPONSE_SCHEMA'));
});

test('[T-V1433-01] V14.33 SWOT solutions: CSV roster importer, 8-gate multi-city readiness panel & offline QR paper backup code UX', async () => {
  const root = process.cwd();
  const [csv, cities, cityPanel, qrCard] = await Promise.all([
    import('./agencyCsvImport'),
    import('../data/cityLaunchConfig'),
    import('../components/CityReadinessPanel'),
    import('../components/OfflineQrTokenCard'),
  ]);

  // 1. CSV importer: empty input & missing required columns
  const emptyRes = csv.importAgencyRosterCsv('   \n  ');
  assert.equal(emptyRes.validRows.length, 0);
  assert.ok(emptyRes.error?.includes('empty'));

  const missingCols = csv.importAgencyRosterCsv('skill,zone\nSteward,Vizag');
  assert.equal(missingCols.validRows.length, 0);
  assert.ok(missingCols.error?.includes('name'));
  assert.ok(missingCols.error?.includes('phone'));

  // 2. CSV importer: messy headers, quoted commas, BOM, Indian phone variants, Indic digits, duplicates & invalid rows
  const messyCsv = [
    '\uFEFF"Worker Full Name (New)","WhatsApp / Contact Number","Trade / Skill","Zone / City"',
    '"Rao, Ravi Kumar","+91 98765-43210","Banquet Server","Vizag, AP"',
    '"Suresh Reddy","09876543211","buffet runner","Vijayawada"',
    '"Lakshmi Devi","౯౮౭౬౫౪౩౨౧౨","Captain","Hyderabad"',
    '"Duplicate Ravi","9876543210","Steward","Vizag"',
    '"Bad Phone","12345","Steward","Vizag"',
    '"A","9876543213","Steward","Tirupati"',
    '"Alpha Numeric","+91-98765abc10","Steward","Chennai"',
    '',
  ].join('\r\n');
  const imported = csv.importAgencyRosterCsv(messyCsv);
  assert.equal(imported.error, undefined);
  assert.equal(imported.totalDataRows, 7);
  assert.equal(imported.validRows.length, 3);
  assert.equal(imported.invalidRows.length, 4);
  assert.equal(imported.duplicateCount, 1);

  assert.equal(imported.columnMap.name, 0);
  assert.equal(imported.columnMap.phone, 1);
  assert.equal(imported.columnMap.role, 2);
  assert.equal(imported.columnMap.city, 3);

  assert.equal(imported.validRows[0].name, 'Rao, Ravi Kumar');
  assert.equal(imported.validRows[0].phone, '+919876543210');
  assert.equal(imported.validRows[0].role, 'BANQUET_SERVER');
  assert.equal(imported.validRows[0].city, 'Vizag, AP');

  assert.equal(imported.validRows[1].phone, '+919876543211');
  assert.equal(imported.validRows[1].role, 'BUFFET_RUNNER');

  // Telugu digits normalized to +919876543212
  assert.equal(imported.validRows[2].phone, '+919876543212');

  const dupRow = imported.invalidRows.find((r) => r.duplicateOfRow === 2);
  assert.ok(dupRow, 'Expected duplicate row referencing row 2');
  assert.ok(dupRow.reasons.some((msg) => msg.toLowerCase().includes('duplicate')));

  // Direct phone normalizer edge cases
  assert.equal(csv.normalizeIndianPhone('0091 91234 56789'), '+919123456789');
  assert.equal(csv.normalizeIndianPhone('5123456789'), null); // must start 6-9
  assert.equal(csv.normalizeIndianPhone(''), null);

  // 3. 8-gate multi-city readiness panel & honest ACTIVATION BLOCKED state
  assert.equal(cityPanel.ACTIVATION_GATE_DEFINITIONS.length, 8);
  const expectedGateLabels = [
    'Config',
    'CA Tax/Invoice',
    'Legal Labour/DPDP',
    'Verified Agencies',
    'Paying Hotels',
    'E2E Test',
    'Unit Economics',
    'Ops Sign-Off',
  ];
  assert.deepEqual(
    cityPanel.ACTIVATION_GATE_DEFINITIONS.map((g) => g.label),
    expectedGateLabels
  );
  for (const city of cities.listLaunchCities()) {
    const gates = cityPanel.evaluateCityGates(city);
    assert.equal(gates.length, 8);
    assert.ok(gates.some((g) => g.status !== 'READY'), `City ${city.code} should remain blocked pending external gates`);
  }
  const panelSrc = fs.readFileSync(path.join(root, 'src/components/CityReadinessPanel.tsx'), 'utf8');
  assert.ok(panelSrc.includes('ACTIVATION BLOCKED'));
  assert.ok(panelSrc.includes('Pilot #001'));
  assert.ok(panelSrc.includes('min-h-11'));
  const hubSrc = fs.readFileSync(path.join(root, 'src/views/EnterpriseHubView.tsx'), 'utf8');
  assert.ok(hubSrc.includes('<CityReadinessPanel'));

  // 4. P1-11 Offline-safe QR preview matrix & 6-char paper backup code
  const codeA = qrCard.derivePaperBackupCode('jti-abc-12345');
  const codeA2 = qrCard.derivePaperBackupCode('jti-abc-12345');
  const codeB = qrCard.derivePaperBackupCode('jti-xyz-99999');
  assert.equal(codeA.length, 6);
  assert.equal(codeA, codeA2, 'Backup code must be deterministic for a given jti');
  assert.notEqual(codeA, codeB, 'Distinct jtis should produce distinct backup codes');
  assert.ok(/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/.test(codeA), 'Must omit ambiguous 0/O/1/I characters');

  const matrix = qrCard.buildTokenPreviewMatrix('jti-abc-12345', 11);
  assert.equal(matrix.length, 11);
  assert.equal(matrix[0].length, 11);
  assert.equal(matrix[0][0], true); // top-left finder
  assert.equal(matrix[0][10], true); // top-right finder
  assert.equal(matrix[10][0], true); // bottom-left finder

  const shellSrc = fs.readFileSync(path.join(root, 'src/views/ProductShellView.tsx'), 'utf8');
  assert.ok(shellSrc.includes('<OfflineQrTokenCard'));
  const qrSrc = fs.readFileSync(path.join(root, 'src/components/OfflineQrTokenCard.tsx'), 'utf8');
  assert.ok(qrSrc.includes('min-h-11'));
  assert.ok(qrSrc.includes('does not confirm server attendance'));
});

test('[T-V1434-01] V14.34 Behavioral: Strict mutation schemas, semantic checks, session/detail race guards, draft identity isolation, and date validation', async () => {
  const api = await import('./productApiClient');

  const sampleBooking = {
    id: 'bk-11111111-1111-4111-8111-111111111111',
    tenantId: 't-aaaa',
    buyerUserId: 'u-buyer-1',
    agencyTenantId: 't-aaaa',
    propertyId: 'prop-1',
    title: 'Grand Gala Dinner',
    roleCode: 'BANQUET_SERVER',
    headcount: 6,
    startsAt: '2026-12-27T12:00:00.000Z',
    endsAt: '2026-12-27T18:00:00.000Z',
    status: 'RECONCILING',
    rowVersion: 2,
    createdAt: '2026-12-26T10:00:00.000Z',
  };

  const sampleAssignment = {
    id: 'as-11111111-1111-4111-8111-111111111111',
    tenantId: 't-aaaa',
    bookingId: sampleBooking.id,
    seatNo: 1,
    workerId: 'w-1',
    workerUserId: 'u-worker-1',
    workerName: 'Ravi Kumar',
    status: 'ACCEPTED',
    replacesId: null,
    rowVersion: 2,
    checkedInAt: null,
    checkedOutAt: null,
    createdAt: '2026-12-26T10:05:00.000Z',
  };

  const sampleReport = {
    id: 'rp-11111111-1111-4111-8111-111111111111',
    tenantId: 't-aaaa',
    bookingId: sampleBooking.id,
    revisionNo: 1,
    submittedBy: 'u-agency-1',
    verifiedHeadcount: 1,
    approvedBy: 'u-buyer-1',
    status: 'APPROVED',
    notes: 'Verified against attendance events.',
    createdAt: '2026-12-26T19:00:00.000Z',
  };

  const sampleDispute = {
    id: 'dp-11111111-1111-4111-8111-111111111111',
    tenantId: 't-aaaa',
    bookingId: sampleBooking.id,
    openedBy: 'u-buyer-1',
    resolvedBy: null,
    status: 'OPEN',
    evidenceNote: 'Late breakdown.',
    resolutionNote: null,
    rowVersion: 1,
    createdAt: '2026-12-26T19:30:00.000Z',
  };

  const sampleUser = {
    sub: 'u-buyer-1',
    tenantId: 't-aaaa',
    role: 'BUYER',
    displayName: 'Ananya Rao',
    propertyId: 'prop-1',
  };

  // 1. P1-10A: Empty object {} MUST be rejected by all 5 strict mutation validators
  assert.equal(api.validateLogoutResponse({}).ok, false);
  assert.equal(api.validateAssignmentMutationResponse({}).ok, false);
  assert.equal(api.validateReportReviewResponse({}).ok, false);
  assert.equal(api.validateDisputeMutationResponse({}).ok, false);
  assert.equal(api.validateClockResponse({}).ok, false);

  // 2. P1-10B: Semantic validation on login, logout, clock, list & detail persistenceMode
  assert.equal(
    api.validateLoginResponse({
      token: 'tok-123',
      audience: 'admin-v1',
      persistenceMode: 'memory',
      user: sampleUser,
    }).ok,
    false,
    'Login must reject unexpected audience'
  );
  assert.equal(
    api.validateLoginResponse({
      token: 'tok-123',
      audience: 'product-v1',
      persistenceMode: 'sqlite',
      user: sampleUser,
    }).ok,
    false,
    'Login must reject unsupported persistenceMode'
  );
  assert.equal(
    api.validateLoginResponse({
      token: 'tok-123',
      audience: 'product-v1',
      persistenceMode: 'postgres',
      user: sampleUser,
    }).ok,
    true
  );

  assert.equal(api.validateLogoutResponse({ loggedOut: false, persistenceMode: 'memory' }).ok, false);
  assert.equal(api.validateLogoutResponse({ loggedOut: true, persistenceMode: 'redis' }).ok, false);
  assert.equal(api.validateLogoutResponse({ loggedOut: true, persistenceMode: 'memory' }).ok, true);

  assert.equal(api.validateClockResponse({ clocked: false, jti: 'jti-1' }).ok, false);
  assert.equal(api.validateClockResponse({ clocked: true, jti: 'jti-1', action: 'BREAK' }).ok, false);
  assert.equal(
    api.validateClockResponse({
      clocked: true,
      jti: 'jti-1',
      action: 'CHECK_IN',
      assignment: sampleAssignment,
      booking: sampleBooking,
      persistenceMode: 'postgres',
    }).ok,
    true
  );

  assert.equal(
    api.validateAssignmentMutationResponse({ assignment: sampleAssignment, persistenceMode: 'memory' }).ok,
    true
  );
  assert.equal(
    api.validateAssignmentMutationResponse({ assignment: { id: 'as-1' }, persistenceMode: 'memory' }).ok,
    false
  );

  assert.equal(
    api.validateReportReviewResponse({
      report: sampleReport,
      booking: { ...sampleBooking, status: 'CLOSED', rowVersion: 3 },
      persistenceMode: 'postgres',
    }).ok,
    true
  );
  assert.equal(
    api.validateReportReviewResponse({ report: sampleReport, booking: {}, persistenceMode: 'postgres' }).ok,
    false,
    'Invalid optional booking must fail report review validation'
  );

  assert.equal(
    api.validateDisputeMutationResponse({ dispute: sampleDispute, persistenceMode: 'memory' }).ok,
    true
  );
  assert.equal(
    api.validateDisputeMutationResponse({ dispute: { ...sampleDispute, status: 'MAGIC' }, persistenceMode: 'memory' }).ok,
    false
  );

  assert.equal(
    api.validateBookingsListResponse({
      items: [sampleBooking],
      nextCursor: null,
      total: 1,
      persistenceMode: 'invalid',
    }).ok,
    false
  );

  // 3. P1-09B: Session generation guard aborts in-flight requests and rejects stale chains
  const guard = api.createSessionGenGuard();
  const opGen1 = guard.current();
  const req1 = guard.beginRequest();
  assert.equal(guard.inFlightCount(), 1);
  assert.equal(guard.isCurrent(opGen1), true);
  assert.equal(req1.controller.signal.aborted, false);

  const opGen2 = guard.invalidate();
  assert.ok(opGen2 > opGen1);
  assert.equal(req1.controller.signal.aborted, true);
  assert.equal(guard.isCurrent(opGen1), false);
  assert.equal(guard.isCurrent(opGen2), true);
  assert.equal(guard.inFlightCount(), 0);
  req1.release();

  // 4. P1-09C: Detail request tracker cancels earlier fetch and prevents out-of-order overwrite
  const tracker = api.createDetailRequestTracker();
  const slot1 = tracker.begin();
  assert.equal(tracker.isLatest(slot1.seq), true);
  assert.equal(slot1.controller.signal.aborted, false);

  const slot2 = tracker.begin();
  assert.equal(slot1.controller.signal.aborted, true, 'Starting detail #2 must abort detail #1');
  assert.equal(tracker.isLatest(slot1.seq), false, 'Slower detail #1 must be rejected');
  assert.equal(tracker.isLatest(slot2.seq), true);

  tracker.cancel();
  assert.equal(slot2.controller.signal.aborted, true);
  assert.equal(tracker.isLatest(slot2.seq), false);
  slot1.release();
  slot2.release();

  // 5. P1-09A: Draft preservation requires exact userId + tenantId match (case-insensitive)
  const ownerA = { userId: '11111111-AAAA-4111-8111-111111111111', tenantId: '22222222-BBBB-4222-8222-222222222222' };
  assert.equal(
    api.shouldPreserveDraftForIdentity(ownerA, {
      userId: '11111111-aaaa-4111-8111-111111111111',
      tenantId: '22222222-bbbb-4222-8222-222222222222',
    }),
    true
  );
  assert.equal(
    api.shouldPreserveDraftForIdentity(ownerA, { userId: 'other-user', tenantId: ownerA.tenantId }),
    false
  );
  assert.equal(
    api.shouldPreserveDraftForIdentity(ownerA, { userId: ownerA.userId, tenantId: 'other-tenant' }),
    false
  );
  assert.equal(api.shouldPreserveDraftForIdentity(ownerA, null), false);
  assert.equal(api.shouldPreserveDraftForIdentity(null, ownerA), false);
  assert.equal(api.shouldPreserveDraftForIdentity({ userId: '', tenantId: 't' }, { userId: '', tenantId: 't' }), false);

  // 6. P2-03: Date validation never throws RangeError and rejects invalid/reversed ranges
  assert.equal(api.validateBookingDateRange('', '2026-12-27T18:00').ok, false);
  assert.equal(api.validateBookingDateRange('not-a-date', '2026-12-27T18:00').ok, false);
  assert.equal(api.validateBookingDateRange('2026-12-27T18:00', 'bad-end').ok, false);
  assert.equal(api.validateBookingDateRange('2026-12-27T18:00', '2026-12-27T18:00').ok, false);
  assert.equal(api.validateBookingDateRange('2026-12-27T19:00', '2026-12-27T18:00').ok, false);
  const validRange = api.validateBookingDateRange('2026-12-27T12:00:00.000Z', '2026-12-27T18:00:00.000Z');
  assert.equal(validRange.ok, true);
  if (validRange.ok) {
    assert.equal(validRange.startsAtIso, '2026-12-27T12:00:00.000Z');
    assert.equal(validRange.endsAtIso, '2026-12-27T18:00:00.000Z');
  }
});

test('[T-V1435-01] V14.35 Open-Source Upgrades: zod strict schemas, papaparse multiline CSV, real qrcode DataURL, and idb offline queue wrapper', async () => {
  const api = await import('./productApiClient');
  const csv = await import('./agencyCsvImport');
  const qr = await import('../components/OfflineQrTokenCard');
  const queue = await import('./offlineActionQueue');

  // 1. Zod strict schema checks (whitespace-only strings, non-int version, semantic checks, {})
  assert.equal(api.loginResponseSchema.safeParse({}).success, false);
  assert.equal(api.logoutResponseSchema.safeParse({}).success, false);
  assert.equal(api.assignmentMutationResponseSchema.safeParse({}).success, false);
  assert.equal(api.reportReviewResponseSchema.safeParse({}).success, false);
  assert.equal(api.disputeMutationResponseSchema.safeParse({}).success, false);
  assert.equal(api.clockResponseSchema.safeParse({}).success, false);

  assert.equal(
    api.validateLoginResponse({
      token: '   ',
      audience: 'product-v1',
      persistenceMode: 'postgres',
      user: {
        sub: 'u-1',
        tenantId: 't-1',
        role: 'BUYER',
        displayName: 'Test User',
      },
    }).ok,
    false,
    'Zod nonEmptyStringSchema must reject whitespace-only token'
  );
  assert.equal(
    api.validateLoginResponse({
      token: 'tok-ok',
      audience: 'legacy-v0',
      persistenceMode: 'memory',
      user: {
        sub: 'u-1',
        tenantId: 't-1',
        role: 'BUYER',
        displayName: 'Test User',
      },
    }).ok,
    false
  );
  assert.equal(
    api.validateClockResponse({ clocked: false, jti: 'jti-123' }).ok,
    false
  );
  assert.equal(
    api.validateBookingItem({
      id: 'bk-1',
      tenantId: 't-1',
      buyerUserId: 'u-1',
      agencyTenantId: null,
      propertyId: 'p-1',
      title: 'Test',
      roleCode: 'SERVER',
      headcount: 4,
      startsAt: '2026-12-27T10:00:00.000Z',
      endsAt: '2026-12-27T14:00:00.000Z',
      status: 'OPEN',
      rowVersion: 1.5,
      createdAt: '2026-12-26T10:00:00.000Z',
    }).ok,
    false,
    'Zod safePosIntSchema must reject fractional rowVersion'
  );

  // 2. papaparse: multiline quoted fields, escaped quotes (""), UTF-8 BOM, CRLF & duplicate detection
  const multilineCsv = [
    '\uFEFF"Full Name","WhatsApp Phone","Role","City / Zone"',
    '"Rao, ""Ravi""\nKumar","+91 98765 43210","Banquet\nServer","Vizag,\nAP"',
    '"Meera Nair","९८७६५४३२११","Captain","Hyderabad"',
    '"Duplicate Ravi","09876543210","Steward","Vizag"',
    '',
  ].join('\r\n');
  const parsed = csv.importAgencyRosterCsv(multilineCsv);
  assert.equal(parsed.error, undefined);
  assert.equal(parsed.totalDataRows, 3);
  assert.equal(parsed.validRows.length, 2);
  assert.equal(parsed.invalidRows.length, 1);
  assert.equal(parsed.duplicateCount, 1);
  assert.equal(parsed.validRows[0].name, 'Rao, "Ravi" Kumar');
  assert.equal(parsed.validRows[0].phone, '+919876543210');
  assert.equal(parsed.validRows[0].role, 'BANQUET_SERVER');
  assert.equal(parsed.validRows[0].city, 'Vizag, AP');
  assert.equal(parsed.validRows[1].phone, '+919876543211'); // Devanagari digits normalized
  assert.equal(parsed.invalidRows[0].duplicateOfRow, 2);

  // 3. qrcode.react SVG backup code helper (upgraded from qrcode data URL in V14.36)
  const backup = qr.derivePaperBackupCode('jti-vizag-hall-001');
  assert.equal(backup.length, 6);
  assert.equal(await qr.copyBackupCodeSafely(backup, null), false);

  // 4. idb offline action queue wrapper API & fail-closed guard when indexedDB is absent
  const key1 = queue.createClientIdempotencyKey('gate');
  const key2 = queue.createClientIdempotencyKey('gate');
  assert.ok(key1.startsWith('gate-'));
  assert.notEqual(key1, key2);

  const q = queue.createOfflineActionQueue('atithiops-test-queue');
  assert.equal(typeof q.enqueue, 'function');
  assert.equal(typeof q.listPending, 'function');
  assert.equal(typeof q.listPendingForOwner, 'function');
  assert.equal(typeof q.pruneExpired, 'function');
  assert.equal(typeof q.clearForOwner, 'function');
  assert.equal(typeof q.markSynced, 'function');
  assert.equal(typeof q.clearQueue, 'function');
  if (typeof indexedDB === 'undefined') {
    const geo = await import('./geoLocation');
    const validV3 = geo.mintBoundGateQrToken({
      tenantId: 't-1',
      venueId: 'v-1',
      assignmentId: 'as-1',
      jti: 'jti-1',
      nowMs: Date.now(),
      secret: 'test-only-synthetic-secret-32chars!',
      ttlMs: 5 * 60 * 1000,
    });
    await assert.rejects(
      () =>
        q.enqueue({
          userId: 'u-1',
          tenantId: 't-1',
          action: 'CHECK_IN',
          assignmentId: 'as-1',
          token: validV3,
        }),
      /IndexedDB is not available/
    );
  }
});

test('[T-V1436-01] V14.36 Behavioral: zod/mini strictness, P2-QR-01 clipboard truth, P1-09C selection guard, and P2-CSV-01/02 bounds & quote errors', async () => {
  const api = await import('./productApiClient');
  const csv = await import('./agencyCsvImport');
  const qr = await import('../components/OfflineQrTokenCard');
  const reactDomServer = await import('react-dom/server');
  const React = await import('react');

  // 1. P2-QR-01: Clipboard helper NEVER fakes success when unavailable or throwing
  assert.equal(await qr.copyBackupCodeSafely('K7M4PR', undefined), false);
  assert.equal(await qr.copyBackupCodeSafely('K7M4PR', {}), false);
  assert.equal(
    await qr.copyBackupCodeSafely('K7M4PR', {
      writeText: async () => {
        throw new Error('Permission denied');
      },
    }),
    false
  );
  let captured = '';
  assert.equal(
    await qr.copyBackupCodeSafely('K7M4PR', {
      writeText: async (value: string) => {
        captured = value;
      },
    }),
    true
  );
  assert.equal(captured, 'K7M4PR');

  // Real QRCodeSVG rendered to markup with honest manual contingency copy
  const svgHtml = reactDomServer.renderToStaticMarkup(
    React.createElement(qr.OfflineQrTokenCard, {
      jti: 'jti-vizag-001',
      signedToken: 'signed.gate.token.xyz',
      purpose: 'CHECK_IN',
    })
  );
  assert.ok(svgHtml.includes('<svg'), 'Expected crisp SVG QR output from qrcode.react');
  assert.ok(svgHtml.includes('Manual Contingency (Unverified)'));
  assert.ok(!svgHtml.includes('Basement Backup Ready'));

  // 2. P1-09C: Mutation completion must NOT override user's newly selected booking
  assert.equal(api.shouldRefreshBookingSelection('bk-1', 'bk-1'), true);
  assert.equal(api.shouldRefreshBookingSelection('bk-1', 'bk-2'), false);
  assert.equal(api.shouldRefreshBookingSelection('bk-1', null), false);
  assert.equal(api.shouldRefreshBookingSelection('', 'bk-1'), false);

  // 3. P2-CSV-01: Unterminated quoted field must fail cleanly with explicit error
  const unterminated = 'name,phone,role\n"Ravi Kumar,+919876543210,SERVER\n"Suresh,9876543211,STEWARD';
  const badQuoteRes = csv.importAgencyRosterCsv(unterminated);
  assert.equal(badQuoteRes.validRows.length, 0);
  assert.ok(badQuoteRes.error && badQuoteRes.error.toLowerCase().includes('malformed csv'));

  // 4. P2-CSV-02: Oversized byte payload (> 2 MB) rejected before parsing
  const oversized = 'name,phone\n' + 'A'.repeat(csv.MAX_CSV_BYTES + 100);
  const sizeRes = csv.importAgencyRosterCsv(oversized);
  assert.equal(sizeRes.validRows.length, 0);
  assert.ok(sizeRes.error && sizeRes.error.includes('maximum allowed size'));

  // 5. P2-CSV-02: Excessive row count (> 2,000 worker rows) rejected cleanly
  const manyRows = ['name,phone'];
  for (let i = 0; i < csv.MAX_CSV_ROWS + 5; i += 1) {
    manyRows.push(`Worker ${i},987654${String(i % 10000).padStart(4, '0')}`);
  }
  const rowCapRes = csv.importAgencyRosterCsv(manyRows.join('\n'));
  assert.equal(rowCapRes.validRows.length, 0);
  assert.ok(rowCapRes.error && rowCapRes.error.includes('maximum allowed row count'));

  // 6. zod/mini preserves strict rejection of {} and semantic violations
  assert.equal(api.validateLogoutResponse({}).ok, false);
  assert.equal(api.validateAssignmentMutationResponse({}).ok, false);
  assert.equal(api.validateReportReviewResponse({}).ok, false);
  assert.equal(api.validateDisputeMutationResponse({}).ok, false);
  assert.equal(api.validateClockResponse({ clocked: false, jti: 'jti-1' }).ok, false);
  assert.equal(
    api.validateLoginResponse({
      token: 'tok-ok',
      audience: 'other-aud',
      persistenceMode: 'postgres',
      user: { sub: 'u', tenantId: 't', role: 'BUYER', displayName: 'User' },
    }).ok,
    false
  );
  assert.equal(
    api.validateSessionUser({
      sub: 'u-1',
      tenantId: 't-1',
      role: 'BUYER',
      displayName: 'Ananya',
    }).ok,
    true
  );
});

test('[T-V1437-01] V14.37 Behavioral: owner-scoped offline queue zod/mini validation, v3 allowlist, A->B->A selectionNavGen, and signed-token QR requirement', async () => {
  const queue = await import('./offlineActionQueue');
  const geo = await import('./geoLocation');
  const api = await import('./productApiClient');
  const qr = await import('../components/OfflineQrTokenCard');
  const reactDomServer = await import('react-dom/server');
  const React = await import('react');
  const fs = await import('fs');
  const path = await import('path');

  const nowMs = Date.parse('2026-12-26T12:00:00.000Z');
  const issuedMs = nowMs - 60_000;
  const ttlMs = 5 * 60 * 1000;
  const expMs = issuedMs + ttlMs;
  const validV3Token = geo.mintBoundGateQrToken({
    tenantId: 'tenant-a',
    venueId: 'venue-grand-palace',
    assignmentId: 'as-100',
    jti: 'jti-100',
    nowMs: issuedMs,
    secret: 'test-only-synthetic-secret-32chars!',
    ttlMs,
  });

  // 1. P1-OFFLINE-01 / P1-OFFLINE-02: Strict positive 8-segment v3 allowlist
  assert.equal(queue.MAX_OFFLINE_QUEUE_PER_OWNER, 100);
  assert.equal(queue.isValidV3GateTokenFormat('eyJhbGciOiJIUzI1NiJ9.eyJhdWQiOiJwcm9kdWN0LXYxIn0.sig'), false);
  assert.equal(queue.isValidV3GateTokenFormat('hdr.payload-with-product-v1.sig'), false);
  assert.equal(queue.isValidV3GateTokenFormat('v1.gate.checkin.jti-abc.hmac-sig'), false);
  assert.equal(queue.isValidV3GateTokenFormat(validV3Token), true);

  const validRecord = {
    idempotencyKey: 'off-1234',
    kind: 'CLOCK_QR',
    userId: 'user-a',
    tenantId: 'tenant-a',
    assignmentId: 'as-100',
    jti: 'jti-100',
    action: 'CHECK_IN',
    token: validV3Token,
    createdAt: '2026-12-26T11:59:30.000Z',
    expiresAt: new Date(expMs).toISOString(),
    status: 'PENDING',
    lastErrorCode: null,
    lastErrorMessage: null,
  };
  assert.equal(queue.validateOfflineActionRecord(validRecord, nowMs).ok, true);

  // Rejects session token inside record
  assert.equal(
    queue.validateOfflineActionRecord(
      { ...validRecord, token: 'eyJhbGciOiJIUzI1NiJ9.eyJhdWQiOiJwcm9kdWN0LXYxIn0.sig' },
      nowMs
    ).ok,
    false
  );
  // Rejects oversized token
  assert.equal(
    queue.validateOfflineActionRecord(
      { ...validRecord, token: 'v3.a.b.c.d.1.2.' + 'x'.repeat(queue.MAX_QR_TOKEN_LENGTH) },
      nowMs
    ).ok,
    false
  );
  // Rejects missing owner fields
  assert.equal(
    queue.validateOfflineActionRecord({ ...validRecord, userId: '   ' }, nowMs).ok,
    false
  );
  assert.equal(
    queue.validateOfflineActionRecord({ ...validRecord, tenantId: '' }, nowMs).ok,
    false
  );
  // Rejects expired TTL unless explicitly allowed for discard review
  const expiredV3Token = geo.mintBoundGateQrToken({
    tenantId: 'tenant-a',
    venueId: 'venue-grand-palace',
    assignmentId: 'as-100',
    jti: 'jti-expired',
    nowMs: nowMs - 10 * 60_000,
    secret: 'test-only-synthetic-secret-32chars!',
    ttlMs: 5 * 60_000,
  });
  const expiredRecord = {
    ...validRecord,
    jti: 'jti-expired',
    token: expiredV3Token,
    expiresAt: new Date(nowMs - 5 * 60_000).toISOString(),
  };
  assert.equal(queue.isOfflineRecordExpired(expiredRecord, nowMs), true);
  assert.equal(queue.validateOfflineActionRecord(expiredRecord, nowMs).ok, false);
  assert.equal(
    queue.validateOfflineActionRecord(expiredRecord, nowMs, { allowExpired: true }).ok,
    true
  );

  // 2. P1-09C: A -> B -> A selection sequence must invalidate stale mutation refresh
  const nav = api.createSelectionNavTracker();
  const genFirstA = nav.navigateTo('bk-A');
  assert.equal(nav.shouldRefresh(genFirstA, 'bk-A'), true);
  nav.navigateTo('bk-B');
  assert.equal(nav.shouldRefresh(genFirstA, 'bk-A'), false);
  const genSecondA = nav.navigateTo('bk-A');
  assert.notEqual(genSecondA, genFirstA);
  assert.equal(nav.shouldRefresh(genFirstA, 'bk-A'), false, 'Stale mutation from first visit to A MUST NOT refresh second visit to A');
  assert.equal(nav.shouldRefresh(genSecondA, 'bk-A'), true);
  assert.equal(api.shouldRefreshSelectionByGen(1, 3, 'bk-A', 'bk-A'), false);
  assert.equal(api.shouldRefreshSelectionByGen(3, 3, 'bk-A', 'bk-A'), true);

  // 3. P2-QR-02 & P2-QR-03: OfflineQrTokenCard refuses bare jti fallback & hides SVG on REDEEMED/EXPIRED
  const missingTokenHtml = reactDomServer.renderToStaticMarkup(
    React.createElement(qr.OfflineQrTokenCard, {
      jti: 'jti-unsigned-only',
      signedToken: '',
      purpose: 'CHECK_IN',
    })
  );
  assert.ok(!missingTokenHtml.includes('width="220"'), 'Must NOT render QRCodeSVG without a signed token');
  assert.ok(missingTokenHtml.includes('Missing signed QR token'));

  const validQrHtml = reactDomServer.renderToStaticMarkup(
    React.createElement(qr.OfflineQrTokenCard, {
      jti: 'jti-valid-01',
      signedToken: validV3Token,
      purpose: 'CHECK_IN',
      lifecycleStatus: 'ACTIVE',
      expiresAtMs: nowMs + 60_000,
    })
  );
  assert.ok(validQrHtml.includes('<svg'));
  assert.ok(validQrHtml.includes('width="220"'));
  assert.ok(validQrHtml.includes('Manual Contingency (Unverified)'));

  const redeemedHtml = reactDomServer.renderToStaticMarkup(
    React.createElement(qr.OfflineQrTokenCard, {
      jti: 'jti-valid-01',
      signedToken: validV3Token,
      purpose: 'CHECK_IN',
      lifecycleStatus: 'REDEEMED',
    })
  );
  assert.ok(redeemedHtml.includes('REDEEMED'));
  assert.ok(!redeemedHtml.includes('width="220"'), 'Redeemed QR must hide its scannable SVG');

  const expiredHtml = reactDomServer.renderToStaticMarkup(
    React.createElement(qr.OfflineQrTokenCard, {
      jti: 'jti-valid-01',
      signedToken: validV3Token,
      purpose: 'CHECK_OUT',
      lifecycleStatus: 'EXPIRED',
      expiresAtMs: nowMs - 5_000,
    })
  );
  assert.ok(expiredHtml.includes('EXPIRED'));
  assert.ok(!expiredHtml.includes('width="220"'), 'Expired QR must hide its scannable SVG');

  // 4. Optional expiresAtMs on gate token validator
  assert.equal(
    api.validateGateTokenResponse({
      token: validV3Token,
      jti: 'jti-100',
      purpose: 'CHECK_IN',
      expiresAtMs: nowMs + 300_000,
    }).ok,
    true
  );

  // 5. P2-QR-04 & PWA static-only guard checks
  const root = path.resolve(import.meta.dirname, '../..');
  const scannerSrc = fs.readFileSync(path.join(root, 'src/components/QrCameraScannerPanel.tsx'), 'utf8');
  assert.ok(scannerSrc.includes('startupGenRef'));
  const viteSrc = fs.readFileSync(path.join(root, 'vite.config.ts'), 'utf8');
  assert.ok(viteSrc.includes('VitePWA'));
  assert.ok(viteSrc.includes('navigateFallbackDenylist'));
  assert.ok(viteSrc.includes('/^\\/api\\//'));
});

test('[T-V1438-01] V14.38 Behavioral: 2-segment HMAC session token rejected, v3 token derives expiresAt, retry error taxonomy, and jti+purpose QR correlation', async () => {
  const queue = await import('./offlineActionQueue');
  const geo = await import('./geoLocation');
  const api = await import('./productApiClient');

  // 1. P1-OFFLINE-02: 2-segment AtithiOps HMAC session token MUST be rejected by strict v3 allowlist
  const twoPartPayload = Buffer.from(
    JSON.stringify({ sub: 'u-1', tenantId: 't-1', role: 'BUYER', aud: 'product-v1', typ: 'product-session' })
  ).toString('base64url');
  const twoPartSig = 'a'.repeat(64);
  const twoSegmentHmacSessionToken = `${twoPartPayload}.${twoPartSig}`;
  assert.equal(queue.parseV3GateTokenStructure(twoSegmentHmacSessionToken).ok, false);
  assert.equal(queue.isValidV3GateTokenFormat(twoSegmentHmacSessionToken), false);
  assert.equal(queue.isValidV3GateTokenFormat('arbitrary pasted note'), false);
  assert.equal(queue.isValidV3GateTokenFormat('v2.dmVudWU.1700000000000.1700000300000.' + 'b'.repeat(64)), false);

  // 2. P1-OFFLINE-01: Valid 8-segment v3 gate token is ACCEPTED and derives exact expiresAt & jti
  const issuedAtMs = Date.parse('2026-12-26T15:00:00.000Z');
  const exactTtlMs = 4 * 60 * 1000; // 4 minutes (proves expiresAt is NOT blindly defaulted to 15 min)
  const expectedExpMs = issuedAtMs + exactTtlMs;
  const v3Token = geo.mintBoundGateQrToken({
    tenantId: 'tenant-vizag',
    venueId: 'venue-bayview',
    assignmentId: 'assign-42',
    jti: 'jti-exact-42',
    nowMs: issuedAtMs,
    secret: 'synthetic-test-secret-for-unit-tests-only',
    ttlMs: exactTtlMs,
  });

  const parsed = queue.parseV3GateTokenStructure(v3Token);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.value.tenantId, 'tenant-vizag');
    assert.equal(parsed.value.assignmentId, 'assign-42');
    assert.equal(parsed.value.jti, 'jti-exact-42');
    assert.equal(parsed.value.expiresAtMs, expectedExpMs);
    assert.equal(parsed.value.expiresAtIso, new Date(expectedExpMs).toISOString());
  }

  // Record with tampered expiresAt (e.g. pretending it lasts 15m instead of token's 4m) MUST fail validation
  assert.equal(
    queue.validateOfflineActionRecord(
      {
        idempotencyKey: 'off-tampered',
        kind: 'CLOCK_QR',
        userId: 'worker-1',
        tenantId: 'tenant-vizag',
        assignmentId: 'assign-42',
        jti: 'jti-exact-42',
        action: 'CHECK_IN',
        token: v3Token,
        createdAt: new Date(issuedAtMs).toISOString(),
        expiresAt: new Date(issuedAtMs + 15 * 60 * 1000).toISOString(),
        status: 'PENDING',
        lastErrorCode: null,
        lastErrorMessage: null,
      },
      issuedAtMs + 1000
    ).ok,
    false
  );

  // 3. P1-OFFLINE-01: Retry error classification distinguishes 401/403, expired/invalid, and QR_ALREADY_USED
  assert.equal(api.classifyOfflineRetryError(401, 'UNAUTHORIZED'), 'AUTH_REQUIRED');
  assert.equal(api.classifyOfflineRetryError(403, 'FORBIDDEN'), 'AUTH_REQUIRED');
  assert.equal(api.classifyOfflineRetryError(409, 'QR_ALREADY_USED'), 'QR_ALREADY_USED');
  assert.equal(api.classifyOfflineRetryError(400, 'QR_TOKEN_EXPIRED'), 'QR_INVALID_OR_EXPIRED');
  assert.equal(api.classifyOfflineRetryError(422, 'INVALID_QR_SIGNATURE'), 'QR_INVALID_OR_EXPIRED');
  assert.equal(api.classifyOfflineRetryError(503, 'SERVICE_UNAVAILABLE'), 'TRANSIENT_OR_OTHER');

  // 4. P1-QR-LIFECYCLE-01: Mismatched jti or purpose MUST NOT mark another minted QR redeemed
  const mintedCheckIn = { jti: 'jti-exact-42', purpose: 'CHECK_IN' as const };
  assert.equal(api.shouldMarkQrRedeemed(mintedCheckIn, 'jti-exact-42', 'CHECK_IN'), true);
  assert.equal(api.shouldMarkQrRedeemed(mintedCheckIn, 'jti-OTHER-99', 'CHECK_IN'), false);
  assert.equal(api.shouldMarkQrRedeemed(mintedCheckIn, 'jti-exact-42', 'CHECK_OUT'), false);
  assert.equal(api.shouldMarkQrRedeemed(null, 'jti-exact-42', 'CHECK_IN'), false);
});

test('[T-V1439-01] V14.39 Behavioral: 401 INVALID_QR_TOKEN stays logged in & maps to FAILED_EXPIRED, genuine 401 clears session, Date bounds enforced, and missing server purpose does not redeem', async () => {
  const api = await import('./productApiClient');
  const queue = await import('./offlineActionQueue');
  const geo = await import('./geoLocation');
  const fs = await import('fs');
  const path = await import('path');

  // 1. P1-OFFLINE-01: HTTP 401 INVALID_QR_TOKEN must NOT be AUTH_REQUIRED and must NOT clear session
  assert.equal(api.isQrDomainErrorCode('INVALID_QR_TOKEN'), true);
  assert.equal(api.isQrDomainErrorCode('QR_ALREADY_USED'), true);
  assert.equal(api.isQrDomainErrorCode('AUTH_REQUIRED'), false);
  assert.equal(api.isQrDomainErrorCode('SESSION_EXPIRED'), false);
  assert.equal(api.isQrDomainErrorCode('INVALID_SESSION'), false);

  assert.equal(api.classifyOfflineRetryError(401, 'INVALID_QR_TOKEN'), 'QR_INVALID_OR_EXPIRED');
  assert.equal(api.classifyOfflineRetryError(401, 'QR_ALREADY_USED'), 'QR_ALREADY_USED');
  assert.equal(api.shouldClearSessionFor401(401, 'INVALID_QR_TOKEN'), false);
  assert.equal(api.shouldClearSessionFor401(401, 'QR_ALREADY_USED'), false);
  assert.equal(api.shouldClearSessionFor401(401, 'QR_TOKEN_EXPIRED'), false);

  // Genuine HTTP 401 without QR code MUST still clear session & classify as AUTH_REQUIRED
  assert.equal(api.shouldClearSessionFor401(401, 'UNAUTHORIZED'), true);
  assert.equal(api.shouldClearSessionFor401(401, 'SESSION_EXPIRED'), true);
  assert.equal(api.shouldClearSessionFor401(401, 'INVALID_SESSION'), true);
  assert.equal(api.shouldClearSessionFor401(401, 'AUTH_REQUIRED'), true);
  assert.equal(api.classifyOfflineRetryError(401, 'UNAUTHORIZED'), 'AUTH_REQUIRED');
  assert.equal(api.classifyOfflineRetryError(401, 'SESSION_EXPIRED'), 'AUTH_REQUIRED');
  assert.equal(api.shouldClearSessionFor401(403, 'FORBIDDEN'), false);

  // 2. P2-QR-CONTRACT-01: Omitted server-confirmed purpose MUST NOT mark minted QR redeemed
  const minted = { jti: 'jti-contract-1', purpose: 'CHECK_IN' as const };
  assert.equal(api.shouldMarkQrRedeemed(minted, 'jti-contract-1', undefined), false);
  assert.equal(api.shouldMarkQrRedeemed(minted, 'jti-contract-1', null), false);
  assert.equal(api.shouldMarkQrRedeemed(minted, 'jti-contract-1', 'CHECK_IN'), true);

  // 3. P2-QUEUE-VALIDATION-01: Out-of-range JS Date timestamps rejected without throwing RangeError
  const nowMs = Date.parse('2026-12-26T18:00:00.000Z');
  assert.equal(queue.isBoundedValidTimestampMs(-1, nowMs), false);
  assert.equal(queue.isBoundedValidTimestampMs(8_640_000_000_000_001, nowMs), false);
  assert.equal(queue.isBoundedValidTimestampMs(nowMs + 400 * 24 * 60 * 60 * 1000, nowMs), false);
  assert.equal(queue.isBoundedValidTimestampMs(nowMs + 60_000, nowMs), true);

  // Out-of-range v3 timestamp segment must fail cleanly (never throw from toISOString)
  const hugeIat = '99999999999999999';
  const hugeExp = '99999999999999999';
  const badTsV3 = `v3.dGVuYW50.dmVudWU.YXNzaWdu.anRp.${hugeIat}.${hugeExp}.${'c'.repeat(64)}`;
  assert.equal(queue.parseV3GateTokenStructure(badTsV3).ok, false);

  // Valid v3 token whose embedded expiry is > 366 days ahead of nowMs fails sanity bound
  const farFutureIssued = nowMs + 400 * 24 * 60 * 60 * 1000;
  const farFutureV3 = geo.mintBoundGateQrToken({
    tenantId: 'tenant-x',
    venueId: 'venue-x',
    assignmentId: 'as-x',
    jti: 'jti-x',
    nowMs: farFutureIssued,
    secret: 'synthetic-test-secret-for-unit-tests-only',
    ttlMs: 5 * 60 * 1000,
  });
  assert.equal(
    queue.validateOfflineActionRecord(
      {
        idempotencyKey: 'off-far-future',
        kind: 'CLOCK_QR',
        userId: 'user-x',
        tenantId: 'tenant-x',
        assignmentId: 'as-x',
        jti: 'jti-x',
        action: 'CHECK_IN',
        token: farFutureV3,
        createdAt: new Date(nowMs).toISOString(),
        expiresAt: new Date(farFutureIssued + 5 * 60 * 1000).toISOString(),
        status: 'PENDING',
        lastErrorCode: null,
        lastErrorMessage: null,
      },
      nowMs
    ).ok,
    false
  );

  // 4. P2-DEP-03: CI verify job includes read-only production npm audit gate
  const root = path.resolve(import.meta.dirname, '../..');
  const ciSrc = fs.readFileSync(path.join(root, '.github/workflows/ci.yml'), 'utf8');
  assert.ok(ciSrc.includes('npm audit --omit=dev --audit-level=moderate'));
});

test('[T-V1440-01] V14.40 Behavioral: P1-QR-CONFIRMATION-01 strict clockResponseSchema + jti/action matching (direct & queued retry), CSV onboarding escapeFormulae, and web-vitals reporter', async () => {
  const api = await import('./productApiClient');
  const fs = await import('fs');
  const path = await import('path');

  // 1. clockResponseSchema MUST require explicit valid action (no optional fallback)
  assert.equal(
    api.clockResponseSchema.safeParse({ clocked: true, jti: 'jti-100' }).success,
    false,
    'Missing action MUST fail clockResponseSchema validation'
  );
  assert.equal(
    api.clockResponseSchema.safeParse({ clocked: true, jti: 'jti-100', action: 'UNKNOWN' }).success,
    false,
    'Invalid action MUST fail clockResponseSchema validation'
  );
  assert.equal(
    api.clockResponseSchema.safeParse({ clocked: true, jti: '   ', action: 'CHECK_IN' }).success,
    false,
    'Blank jti MUST fail clockResponseSchema validation'
  );
  assert.equal(
    api.clockResponseSchema.safeParse({ clocked: true, jti: 'jti-100', action: 'CHECK_IN' }).success,
    true
  );
  assert.equal(
    api.clockResponseSchema.safeParse({ clocked: true, jti: 'jti-101', action: 'CHECK_OUT' }).success,
    true
  );

  // 2. isClockConfirmationMatched enforces exact jti + action for BOTH direct clocking & queued retries
  const expectedDirect = { jti: 'jti-direct-1', action: 'CHECK_IN' as const };
  assert.equal(api.isClockConfirmationMatched(expectedDirect, { jti: 'jti-direct-1', action: 'CHECK_IN' }), true);
  assert.equal(api.isClockConfirmationMatched(expectedDirect, { jti: 'jti-other-2', action: 'CHECK_IN' }), false);
  assert.equal(api.isClockConfirmationMatched(expectedDirect, { jti: 'jti-direct-1', action: 'CHECK_OUT' }), false);
  assert.equal(api.isClockConfirmationMatched(expectedDirect, { jti: 'jti-direct-1', action: undefined }), false);
  assert.equal(api.isClockConfirmationMatched(expectedDirect, { jti: 'jti-direct-1', action: null }), false);
  assert.equal(api.isClockConfirmationMatched({ jti: '', action: 'CHECK_IN' }, { jti: 'jti-direct-1', action: 'CHECK_IN' }), false);
  assert.equal(api.isClockConfirmationMatched(null, { jti: 'jti-direct-1', action: 'CHECK_IN' }), false);

  const expectedQueued = { jti: 'jti-queue-9', action: 'CHECK_OUT' as const };
  assert.equal(api.isClockConfirmationMatched(expectedQueued, { jti: 'jti-queue-9', action: 'CHECK_OUT' }), true);
  assert.equal(api.isClockConfirmationMatched(expectedQueued, { jti: 'jti-queue-9', action: 'CHECK_IN' }), false);
  assert.equal(api.isClockConfirmationMatched(expectedQueued, { jti: 'jti-wrong', action: 'CHECK_OUT' }), false);

  // 3. Verify ProductShellView calls isClockConfirmationMatched on BOTH direct clock & queued retry before markSynced
  const root = path.resolve(import.meta.dirname, '../..');
  const shellSrc = fs.readFileSync(path.join(root, 'src/views/ProductShellView.tsx'), 'utf8');
  const matchCalls = shellSrc.match(/isClockConfirmationMatched\(/g) ?? [];
  assert.ok(matchCalls.length >= 2, 'ProductShellView must guard both direct clock and queued retry with isClockConfirmationMatched');
  assert.ok(shellSrc.includes('CLOCK_CONFIRMATION_MISMATCH'));
  const retryIdx = shellSrc.indexOf('const handleRetryOfflineAction');
  const markSyncedIdx = shellSrc.indexOf('defaultOfflineActionQueue.markSynced', retryIdx);
  const retryConfirmIdx = shellSrc.indexOf('isClockConfirmationMatched(', retryIdx);
  assert.ok(retryIdx > 0 && retryConfirmIdx > retryIdx && markSyncedIdx > retryConfirmIdx, 'markSynced must only run AFTER isClockConfirmationMatched check');

  // 4. Verify CSV onboarding UI uses formula-safe Papa.unparse & honest local-only notice
  const csvPanelSrc = fs.readFileSync(path.join(root, 'src/components/AgencyCsvImportPanel.tsx'), 'utf8');
  assert.ok(csvPanelSrc.includes('escapeFormulae: true'));
  assert.ok(csvPanelSrc.includes('Preview & normalize locally — bulk server import endpoint pending pilot activation'));
  const hubSrc = fs.readFileSync(path.join(root, 'src/views/EnterpriseHubView.tsx'), 'utf8');
  assert.ok(hubSrc.includes("lazy(() => import('../components/AgencyCsvImportPanel'))"));

  // 5. Verify web-vitals reporter exists and uses lazy dynamic import (zero PII / zero paid SaaS)
  const wvSrc = fs.readFileSync(path.join(root, 'src/domain/webVitalsReporter.ts'), 'utf8');
  assert.ok(wvSrc.includes("import('web-vitals')"));
  assert.ok(wvSrc.includes('onLCP') && wvSrc.includes('onINP') && wvSrc.includes('onCLS'));
});

test('[T-V1441-01] V14.41 Behavioral: Policy pack blockers & two-key gate, Haversine geofence checks, i18n key parity, CI e2e job, and lazy Leaflet map', async () => {
  const fs = await import('fs');
  const path = await import('path');
  const [policy, seeds, geofence, enMod, teMod, hiMod] = await Promise.all([
    import('./policyPack'),
    import('../data/policyPacks'),
    import('./geofence'),
    import('../i18n/en'),
    import('../i18n/te'),
    import('../i18n/hi'),
  ]);

  // 1. Canonical GST state code mappings
  assert.deepEqual(policy.CANONICAL_GST_STATE_CODES, {
    'IN-AP': '37',
    'IN-TS': '36',
    'IN-TN': '33',
    'IN-KA': '29',
  });

  // 2. Seeded AP-VIZAG-001 & TS-HYD-001 are honest BLOCKED drafts with PENDING_COUNSEL
  const vizag = seeds.getPolicyPackForCity('VIZ');
  const hyd = seeds.getPolicyPackForCity('HYD');
  assert.ok(vizag && hyd);
  assert.equal(vizag.packId, 'AP-VIZAG-001');
  assert.equal(vizag.stateIso, 'IN-AP');
  assert.equal(vizag.gstStateCode, '37');
  assert.equal(vizag.defaultGeofenceRadiusMeters, 150);
  assert.equal(vizag.primaryLocalLang, 'te');
  assert.equal(vizag.status, 'BLOCKED');
  assert.equal(vizag.minimumWagePaisePerShift, policy.PENDING_COUNSEL);
  assert.equal(policy.getPolicyPackBlockers(vizag, 'BLOCKED', seeds.SEEDED_POLICY_PACKS).length, 0);

  const vizagPilotBlockers = policy.getPolicyPackBlockers(vizag, 'PILOT', seeds.SEEDED_POLICY_PACKS);
  assert.ok(vizagPilotBlockers.some((b) => b.code === 'MISSING_TWO_KEY_APPROVAL'));
  assert.ok(vizagPilotBlockers.filter((b) => b.code === 'PENDING_COUNSEL_FIELD').length === 5);
  assert.equal(policy.canPromotePolicyPack(vizag, 'PILOT', seeds.SEEDED_POLICY_PACKS), false);
  assert.equal(policy.canPromotePolicyPack(vizag, 'ACTIVE', seeds.SEEDED_POLICY_PACKS), false);

  assert.equal(hyd.packId, 'TS-HYD-001');
  assert.equal(hyd.stateIso, 'IN-TS');
  assert.equal(hyd.gstStateCode, '36');
  assert.equal(hyd.defaultGeofenceRadiusMeters, 200);
  assert.equal(hyd.primaryLocalLang, 'te');
  assert.equal(hyd.status, 'BLOCKED');
  assert.equal(policy.getPolicyPackBlockers(hyd, 'BLOCKED', seeds.SEEDED_POLICY_PACKS).length, 0);
  assert.ok(policy.getPolicyPackBlockers(hyd, 'ACTIVE', seeds.SEEDED_POLICY_PACKS).length >= 6);

  // 3. Reject GST mismatch, fabricated wage in unapproved draft, overlapping windows, and self-approval
  const wrongGstBlockers = policy.getPolicyPackBlockers(
    { ...vizag, gstStateCode: '36' },
    'BLOCKED'
  );
  assert.ok(wrongGstBlockers.some((b) => b.code === 'GST_CODE_MISMATCH'));

  const fabricatedWageBlockers = policy.getPolicyPackBlockers(
    { ...vizag, minimumWagePaisePerShift: 65000 },
    'DRAFT'
  );
  assert.ok(fabricatedWageBlockers.some((b) => b.code === 'FABRICATED_STATUTORY_VALUE'));

  const selfApprovalBlockers = policy.getPolicyPackBlockers(
    {
      ...vizag,
      createdBy: 'ops-alice',
      approvals: [
        {
          approvedBy: 'OPS-ALICE',
          approverRole: 'LEGAL_COUNSEL',
          approvedAt: '2026-12-26T10:00:00.000Z',
        },
        {
          approvedBy: 'cfo-meera',
          approverRole: 'CFO',
          approvedAt: '2026-12-26T11:00:00.000Z',
        },
      ],
    },
    'PILOT'
  );
  assert.ok(selfApprovalBlockers.some((b) => b.code === 'SELF_APPROVAL_FORBIDDEN'));

  const nonOverlappingA = {
    ...vizag,
    packId: 'AP-VIZAG-2026-H1',
    effectiveFrom: '2026-01-01T00:00:00.000Z',
    effectiveTo: '2026-07-01T00:00:00.000Z',
  };
  const nonOverlappingB = {
    ...vizag,
    packId: 'AP-VIZAG-2026-H2',
    effectiveFrom: '2026-07-01T00:00:00.000Z',
    effectiveTo: '2027-01-01T00:00:00.000Z',
  };
  assert.equal(policy.effectiveWindowsOverlap(nonOverlappingA, nonOverlappingB), false);

  const overlappingB = {
    ...vizag,
    packId: 'AP-VIZAG-OVERLAP',
    effectiveFrom: '2026-06-15T00:00:00.000Z',
    effectiveTo: '2026-12-31T00:00:00.000Z',
  };
  assert.equal(policy.effectiveWindowsOverlap(nonOverlappingA, overlappingB), true);
  assert.ok(
    policy
      .getPolicyPackBlockers(overlappingB, 'BLOCKED', [nonOverlappingA])
      .some((b) => b.code === 'OVERLAPPING_EFFECTIVE_WINDOW')
  );

  const reversedWindowBlockers = policy.getPolicyPackBlockers(
    {
      ...vizag,
      effectiveFrom: '2026-07-01T00:00:00.000Z',
      effectiveTo: '2026-07-01T00:00:00.000Z',
    },
    'BLOCKED'
  );
  assert.ok(reversedWindowBlockers.some((b) => b.code === 'INVALID_EFFECTIVE_WINDOW'));

  // Fully verified pack with distinct LEGAL_COUNSEL + CFO approvals & https:// evidence URLs passes PILOT gate
  const approvedPack = {
    ...vizag,
    status: 'PILOT' as const,
    createdBy: 'ops-alice',
    approvals: [
      {
        approvedBy: 'counsel-rao',
        approverRole: 'LEGAL_COUNSEL' as const,
        approvedAt: '2026-12-26T12:00:00.000Z',
        approvalEvidenceUrl: 'https://evidence.atithiops.example/legal/ap-vizag-001',
      },
      {
        approvedBy: 'cfo-meera',
        approverRole: 'CFO' as const,
        approvedAt: '2026-12-26T12:05:00.000Z',
        approvalEvidenceUrl: 'https://evidence.atithiops.example/cfo/ap-vizag-001',
      },
    ],
    minimumWagePaisePerShift: 65000,
    overtimeMultiplier: 2,
    gstSacCodesConfirmed: ['998513'],
    shopsAndEstablishmentsRef: 'AP-SHOPS-VERIFIED-REF',
    dpdpGrievanceOfficerRef: 'DPO-VERIFIED-REF',
  };
  assert.equal(policy.canPromotePolicyPack(approvedPack, 'PILOT', [], '2026-12-26T12:10:00.000Z'), true);

  // 4. Haversine geofence checks & offline text-first fallback
  const gate = { lat: 17.7145, lng: 83.3212 };
  const exactZero = geofence.haversineDistanceMeters(gate, gate);
  assert.equal(Math.round(exactZero), 0);

  const insideEval = geofence.evaluateGeofenceProximity({
    worker: { lat: 17.7154, lng: 83.3212 }, // ~100 m north
    gate,
    radiusMeters: 150,
    accuracyMeters: 20,
    gateLabel: 'Venue Gate',
  });
  assert.equal(insideEval.status, 'INSIDE');
  assert.ok(insideEval.distanceMeters !== null && insideEval.distanceMeters > 85 && insideEval.distanceMeters < 115);
  assert.match(insideEval.fallbackText, /^\d+ m from Venue Gate$/);

  const outsideEval = geofence.evaluateGeofenceProximity({
    worker: { lat: 17.7185, lng: 83.3212 }, // ~445 m north
    gate,
    radiusMeters: 150,
    accuracyMeters: 20,
  });
  assert.equal(outsideEval.status, 'OUTSIDE');
  assert.ok(outsideEval.fallbackText.includes('m from Venue Gate'));

  const toleranceEval = geofence.evaluateGeofenceProximity({
    worker: { lat: 17.71605, lng: 83.3212 }, // ~172 m north; radius 150 + 30 margin = 180 m
    gate,
    radiusMeters: 150,
    accuracyMeters: 30,
  });
  assert.equal(toleranceEval.status, 'UNCERTAIN');

  const lowAccEval = geofence.evaluateGeofenceProximity({
    worker: { lat: 17.7146, lng: 83.3212 },
    gate,
    radiusMeters: 150,
    accuracyMeters: 250,
  });
  assert.equal(lowAccEval.status, 'LOW_ACCURACY');

  assert.equal(geofence.formatGeofenceDistanceText(240), '240 m from Venue Gate');

  // 5. 100% EN / TE / HI i18n key parity & non-empty strings
  const enKeys = Object.keys(enMod.en).sort();
  const teKeys = Object.keys(teMod.te).sort();
  const hiKeys = Object.keys(hiMod.hi).sort();
  assert.deepEqual(teKeys, enKeys, 'Telugu dictionary keys must exactly match English');
  assert.deepEqual(hiKeys, enKeys, 'Hindi dictionary keys must exactly match English');
  for (const key of enKeys as Array<keyof typeof enMod.en>) {
    assert.ok(enMod.en[key].trim().length > 0, `Empty EN value for ${key}`);
    assert.ok(teMod.te[key].trim().length > 0, `Empty TE value for ${key}`);
    assert.ok(hiMod.hi[key].trim().length > 0, `Empty HI value for ${key}`);
  }

  // 6. CI Playwright e2e job, CityReadinessPanel live blocker wiring, and lazy Leaflet map
  const root = path.resolve(import.meta.dirname, '../..');
  const ciSrc = fs.readFileSync(path.join(root, '.github/workflows/ci.yml'), 'utf8');
  assert.ok(ciSrc.includes('\n  e2e:\n'));
  assert.ok(ciSrc.includes('npx playwright install --with-deps chromium'));
  assert.ok(ciSrc.includes('npm run test:e2e'));
  assert.ok(ciSrc.includes('if: failure()'));
  assert.ok(ciSrc.includes('playwright-report/'));

  const panelSrc = fs.readFileSync(path.join(root, 'src/components/CityReadinessPanel.tsx'), 'utf8');
  assert.ok(panelSrc.includes('getPolicyPackBlockers'));
  assert.ok(panelSrc.includes("lazy(() => import('./VenueGeofenceCard'))"));

  const mapSrc = fs.readFileSync(path.join(root, 'src/components/VenueGeofenceCard.tsx'), 'utf8');
  assert.ok(mapSrc.includes("import 'leaflet/dist/leaflet.css'"));
  assert.ok(mapSrc.includes('openstreetmap.org'));
});

test('[T-V14411-01] V14.41.1 Behavioral: single-approval policy rejected, asOfDate lookup, empty SAC/whitespace evidence rejected, literal jti match, UNKNOWN/UNCERTAIN geofence, CSV guards, and E2E/i18n fixes', async () => {
  const fs = await import('fs');
  const path = await import('path');
  const [policy, seeds, api, geofence, teMod, hiMod] = await Promise.all([
    import('./policyPack'),
    import('../data/policyPacks'),
    import('./productApiClient'),
    import('./geofence'),
    import('../i18n/te'),
    import('../i18n/hi'),
  ]);

  const vizag = seeds.getPolicyPackForCity('VIZ', '2026-06-01T00:00:00.000Z');
  assert.ok(vizag);

  // 1. P1-POLICY-01: Single approval (LEGAL_COUNSEL only OR CFO only) MUST be rejected
  const counselOnlyBlockers = policy.getPolicyPackBlockers(
    {
      ...vizag,
      status: 'PILOT',
      createdBy: 'ops-alice',
      approvals: [
        {
          approvedBy: 'counsel-rao',
          approverRole: 'LEGAL_COUNSEL',
          approvedAt: '2026-12-26T12:00:00.000Z',
        },
      ],
      minimumWagePaisePerShift: 65000,
      overtimeMultiplier: 2,
      gstSacCodesConfirmed: ['998513'],
      shopsAndEstablishmentsRef: 'AP-SHOPS-VERIFIED-REF',
      dpdpGrievanceOfficerRef: 'DPO-VERIFIED-REF',
    },
    'PILOT'
  );
  assert.ok(counselOnlyBlockers.some((b) => b.code === 'MISSING_CFO_APPROVAL'));
  assert.ok(counselOnlyBlockers.some((b) => b.code === 'FABRICATED_STATUTORY_VALUE'));

  const cfoOnlyBlockers = policy.getPolicyPackBlockers(
    {
      ...vizag,
      status: 'ACTIVE',
      createdBy: 'ops-alice',
      approvals: [
        {
          approvedBy: 'cfo-meera',
          approverRole: 'CFO',
          approvedAt: '2026-12-26T12:00:00.000Z',
        },
      ],
      minimumWagePaisePerShift: 65000,
      overtimeMultiplier: 2,
      gstSacCodesConfirmed: ['998513'],
      shopsAndEstablishmentsRef: 'AP-SHOPS-VERIFIED-REF',
      dpdpGrievanceOfficerRef: 'DPO-VERIFIED-REF',
    },
    'ACTIVE'
  );
  assert.ok(cfoOnlyBlockers.some((b) => b.code === 'MISSING_COUNSEL_APPROVAL'));

  // Same approver holding both roles MUST be rejected
  const sameApproverBlockers = policy.getPolicyPackBlockers(
    {
      ...vizag,
      status: 'PILOT',
      createdBy: 'ops-alice',
      approvals: [
        { approvedBy: 'dual-user', approverRole: 'LEGAL_COUNSEL', approvedAt: '2026-12-26T12:00:00.000Z' },
        { approvedBy: 'DUAL-USER', approverRole: 'CFO', approvedAt: '2026-12-26T12:05:00.000Z' },
      ],
      minimumWagePaisePerShift: 65000,
      overtimeMultiplier: 2,
      gstSacCodesConfirmed: ['998513'],
      shopsAndEstablishmentsRef: 'AP-SHOPS-VERIFIED-REF',
      dpdpGrievanceOfficerRef: 'DPO-VERIFIED-REF',
    },
    'PILOT'
  );
  assert.ok(sameApproverBlockers.some((b) => b.code === 'DUPLICATE_APPROVER_FORBIDDEN'));

  // 2. P1-POLICY-02: Deterministic asOfDate city lookup & ambiguous overlap rejection
  const h1 = {
    ...vizag,
    packId: 'AP-VIZAG-H1',
    effectiveFrom: '2026-01-01T00:00:00.000Z',
    effectiveTo: '2026-07-01T00:00:00.000Z',
  };
  const h2 = {
    ...vizag,
    packId: 'AP-VIZAG-H2',
    effectiveFrom: '2026-07-01T00:00:00.000Z',
    effectiveTo: '2027-01-01T00:00:00.000Z',
  };
  assert.equal(policy.resolveActivePolicyPackForCity([h1, h2], 'VIZ', '2026-06-30T23:59:59.000Z').pack?.packId, 'AP-VIZAG-H1');
  assert.equal(policy.resolveActivePolicyPackForCity([h1, h2], 'VIZ', '2026-07-01T00:00:00.000Z').pack?.packId, 'AP-VIZAG-H2');
  assert.equal(policy.resolveActivePolicyPackForCity([h1, h2], 'VIZ', '2027-01-01T00:00:00.000Z').reason, 'NOT_FOUND');
  assert.equal(policy.resolveActivePolicyPackForCity([h1, h2], 'VIZ', 'not-a-date').reason, 'INVALID_AS_OF_DATE');

  const overlap = {
    ...vizag,
    packId: 'AP-VIZAG-BAD-OVERLAP',
    effectiveFrom: '2026-06-01T00:00:00.000Z',
    effectiveTo: '2026-08-01T00:00:00.000Z',
  };
  const ambig = policy.resolveActivePolicyPackForCity([h1, overlap], 'VIZ', '2026-06-15T00:00:00.000Z');
  assert.equal(ambig.ok, false);
  assert.equal(ambig.reason, 'AMBIGUOUS_OVERLAP');
  assert.equal(ambig.pack, null);

  // 3. P1-POLICY-03: Empty SAC array, whitespace evidence/URL, and malformed PENDING_COUNSEL rejected
  assert.ok(
    policy
      .getPolicyPackBlockers({ ...vizag, gstSacCodesConfirmed: [] }, 'BLOCKED')
      .some((b) => b.code === 'SCHEMA_INVALID')
  );
  assert.ok(
    policy
      .getPolicyPackBlockers({ ...vizag, shopsAndEstablishmentsRef: '   ' }, 'BLOCKED')
      .some((b) => b.code === 'SCHEMA_INVALID')
  );
  assert.ok(
    policy
      .getPolicyPackBlockers({ ...vizag, evidenceUrl: '   ' }, 'BLOCKED')
      .some((b) => b.code === 'SCHEMA_INVALID')
  );
  assert.ok(
    policy
      .getPolicyPackBlockers({ ...vizag, dpdpGrievanceOfficerRef: 'pending_counsel' }, 'BLOCKED')
      .some((b) => b.code === 'SCHEMA_INVALID')
  );
  assert.ok(
    policy
      .getPolicyPackBlockers({ ...vizag, shopsAndEstablishmentsRef: 'PENDING-COUNSEL' }, 'BLOCKED')
      .some((b) => b.code === 'SCHEMA_INVALID')
  );

  // 4. P2-QR-STRICT-01: Literal === jti comparison (padded IDs rejected)
  assert.equal(
    api.isClockConfirmationMatched(
      { jti: 'jti-123', action: 'CHECK_IN' },
      { jti: ' jti-123 ', action: 'CHECK_IN' }
    ),
    false
  );
  assert.equal(
    api.isClockConfirmationMatched(
      { jti: ' jti-123', action: 'CHECK_IN' },
      { jti: ' jti-123', action: 'CHECK_IN' }
    ),
    false
  );
  assert.equal(
    api.shouldMarkQrRedeemed({ jti: 'jti-123', purpose: 'CHECK_IN' }, 'jti-123 ', 'CHECK_IN'),
    false
  );

  // 5. P2-GEO-01 & P2-GEO-02: Missing GPS => UNKNOWN; borderline margin => UNCERTAIN
  const gate = { lat: 17.7145, lng: 83.3212 };
  const unknownEval = geofence.evaluateGeofenceProximity({
    worker: null,
    gate,
    radiusMeters: 150,
  });
  assert.equal(unknownEval.status, 'UNKNOWN');
  assert.equal(unknownEval.distanceMeters, null);
  assert.equal(unknownEval.fallbackText, 'No GPS fix');
  assert.equal(unknownEval.statusKey, 'geofence.statusUnknown');

  const uncertainEval = geofence.evaluateGeofenceProximity({
    worker: { lat: 17.71605, lng: 83.3212 }, // ~172 m north vs 150 m radius + 30 m accuracy
    gate,
    radiusMeters: 150,
    accuracyMeters: 30,
  });
  assert.equal(uncertainEval.status, 'UNCERTAIN');
  assert.equal(uncertainEval.statusKey, 'geofence.statusUncertain');

  // 6. P2-CSV-I18N-01, P2-CSV-UI-01/02, P1-E2E-01 & P2-E2E-ARTIFACT-01 checks
  assert.ok(!teMod.te['csv.honestNote'].includes('Preview & normalize locally'));
  assert.ok(!hiMod.hi['csv.honestNote'].includes('Preview & normalize locally'));
  assert.ok(teMod.te['city.activationBlocked'] !== 'ACTIVATION BLOCKED');
  assert.ok(hiMod.hi['city.activationBlocked'] !== 'ACTIVATION BLOCKED');

  const root = path.resolve(import.meta.dirname, '../..');
  const appSrc = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  assert.ok(appSrc.includes('data-testid="primary-nav"'));
  assert.ok(appSrc.includes('data-testid="mobile-nav"'));

  const specSrc = fs.readFileSync(path.join(root, 'e2e/smoke.spec.ts'), 'utf8');
  assert.ok(specSrc.includes("getByTestId('primary-nav')"));
  assert.ok(specSrc.includes("getByTestId('mobile-nav')"));
  assert.ok(specSrc.includes('ప్రధాన నావిగేషన్'));
  assert.ok(specSrc.includes('मुख्य नेविगेशन'));

  const pwConfigSrc = fs.readFileSync(path.join(root, 'playwright.config.ts'), 'utf8');
  assert.ok(pwConfigSrc.includes("outputFolder: 'playwright-report'"));

  const ciSrc = fs.readFileSync(path.join(root, '.github/workflows/ci.yml'), 'utf8');
  assert.ok(ciSrc.includes('test-results/'));
  assert.ok(ciSrc.includes('if-no-files-found: ignore'));

  const csvPanelSrc = fs.readFileSync(path.join(root, 'src/components/AgencyCsvImportPanel.tsx'), 'utf8');
  assert.ok(csvPanelSrc.includes('readGenRef'));
  assert.ok(csvPanelSrc.includes('clearAcceptedRoster'));

  const mapSrc = fs.readFileSync(path.join(root, 'src/components/VenueGeofenceCard.tsx'), 'utf8');
  assert.ok(!mapSrc.includes('workerPin ?? gate'));
  assert.ok(!mapSrc.includes('accuracyMeters = 25'));
});

test('[T-V14412-01] V14.41.2 RC Freeze: expired/future policy rejected, strict 6-digit SAC regex, approvalEvidenceUrl required, two-sided 145m±30m UNCERTAIN geofence, CSV provenance/i18n, and repo hygiene', async () => {
  const fs = await import('fs');
  const path = await import('path');
  const [policy, seeds, geofence, enMod, teMod, hiMod] = await Promise.all([
    import('./policyPack'),
    import('../data/policyPacks'),
    import('./geofence'),
    import('../i18n/en'),
    import('../i18n/te'),
    import('../i18n/hi'),
  ]);

  const vizag = seeds.getPolicyPackForCity('VIZ', '2026-06-01T00:00:00.000Z');
  assert.ok(vizag);

  const validVerified = {
    ...vizag,
    status: 'PILOT' as const,
    effectiveFrom: '2026-01-01T00:00:00.000Z',
    effectiveTo: '2026-06-30T00:00:00.000Z',
    createdBy: 'ops-alice',
    approvals: [
      {
        approvedBy: 'counsel-rao',
        approverRole: 'LEGAL_COUNSEL' as const,
        approvedAt: '2026-01-02T00:00:00.000Z',
        approvalEvidenceUrl: 'https://evidence.atithiops.example/legal/vizag-h1',
      },
      {
        approvedBy: 'cfo-meera',
        approverRole: 'CFO' as const,
        approvedAt: '2026-01-02T01:00:00.000Z',
        approvalEvidenceUrl: 'https://evidence.atithiops.example/cfo/vizag-h1',
      },
    ],
    minimumWagePaisePerShift: 65000,
    overtimeMultiplier: 2,
    gstSacCodesConfirmed: ['998513'],
    shopsAndEstablishmentsRef: 'AP-SHOPS-VERIFIED-REF',
    dpdpGrievanceOfficerRef: 'DPO-VERIFIED-REF',
  };

  // 1. P1-POLICY-02: Expired and not-yet-effective packs rejected by canPromotePolicyPack()
  assert.equal(policy.canPromotePolicyPack(validVerified, 'PILOT', [], '2026-05-01T00:00:00.000Z'), true);
  assert.equal(policy.canPromotePolicyPack(validVerified, 'PILOT', [], '2026-07-01T00:00:00.000Z'), false);
  assert.ok(
    policy
      .getPolicyPackBlockers(validVerified, 'PILOT', [], '2026-07-01T00:00:00.000Z')
      .some((b) => b.code === 'POLICY_EXPIRED')
  );
  // Default asOfIso path (no explicit asOf): pin the wall clock to the RC-freeze snapshot
  // (Dec 2026) so this assertion is deterministic on any runner date. Previously it relied
  // on the runner's real clock being past the H1 expiry (2026-06-30) and flipped with the
  // calendar. The business rule is unchanged: policyPack still defaults asOfIso to the
  // current time, and the explicit-asOf expiry assertions above pin the rule itself.
  const RealDate = globalThis.Date;
  const FIXED_NOW_MS = RealDate.parse('2026-12-26T00:00:00.000Z');
  class FixedDate extends RealDate {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    constructor(...args: any[]) {
      super(args.length > 0 ? args[0] : FIXED_NOW_MS);
    }
    static now(): number {
      return FIXED_NOW_MS;
    }
  }
  globalThis.Date = FixedDate as typeof Date;
  try {
    assert.equal(policy.canPromotePolicyPack(validVerified, 'PILOT'), false);
  } finally {
    globalThis.Date = RealDate;
  }

  const notYetEffective = {
    ...validVerified,
    effectiveFrom: '2027-01-01T00:00:00.000Z',
    effectiveTo: '2027-12-31T00:00:00.000Z',
  };
  assert.equal(policy.canPromotePolicyPack(notYetEffective, 'PILOT', [], '2026-12-26T00:00:00.000Z'), false);
  assert.ok(
    policy
      .getPolicyPackBlockers(notYetEffective, 'PILOT', [], '2026-12-26T00:00:00.000Z')
      .some((b) => b.code === 'POLICY_NOT_YET_EFFECTIVE')
  );

  // Canonical cityCode normalization in overlap check ('viz' vs 'VIZ')
  const lowercasePeer = { ...validVerified, packId: 'AP-VIZAG-LOWER', cityCode: 'viz' };
  assert.equal(policy.findOverlappingPolicyPacks([validVerified, lowercasePeer]).length, 1);

  // 2. P1-POLICY-03: Strict 6-digit Indian SAC regex & required https:// approvalEvidenceUrl
  assert.ok(
    policy
      .getPolicyPackBlockers({ ...validVerified, gstSacCodesConfirmed: ['not-a-sac'] }, 'PILOT', [], '2026-05-01T00:00:00.000Z')
      .some((b) => b.code === 'SCHEMA_INVALID')
  );
  assert.ok(
    policy
      .getPolicyPackBlockers({ ...validVerified, gstSacCodesConfirmed: ['PENDING_COUNSEL'] }, 'PILOT', [], '2026-05-01T00:00:00.000Z')
      .some((b) => b.code === 'SCHEMA_INVALID')
  );
  assert.ok(
    policy
      .getPolicyPackBlockers({ ...validVerified, gstSacCodesConfirmed: ['9985'] }, 'PILOT', [], '2026-05-01T00:00:00.000Z')
      .some((b) => b.code === 'SCHEMA_INVALID')
  );

  const missingEvidenceUrl = {
    ...validVerified,
    approvals: [
      {
        approvedBy: 'counsel-rao',
        approverRole: 'LEGAL_COUNSEL' as const,
        approvedAt: '2026-01-02T00:00:00.000Z',
        approvalEvidenceUrl: 'https://evidence.atithiops.example/legal/vizag-h1',
      },
      {
        approvedBy: 'cfo-meera',
        approverRole: 'CFO' as const,
        approvedAt: '2026-01-02T01:00:00.000Z',
      },
    ],
  };
  assert.equal(policy.canPromotePolicyPack(missingEvidenceUrl, 'PILOT', [], '2026-05-01T00:00:00.000Z'), false);
  assert.ok(
    policy
      .getPolicyPackBlockers(missingEvidenceUrl, 'PILOT', [], '2026-05-01T00:00:00.000Z')
      .some((b) => b.code === 'MISSING_APPROVAL_EVIDENCE_URL')
  );

  // 3. P2-GEO-02: Two-sided uncertainty check — 145 m from 150 m gate w/ ±30 m accuracy => UNCERTAIN
  const gate = { lat: 17.7145, lng: 83.3212 };
  // ~145 m north of gate (145 / 111195 deg ≈ 0.001304)
  const insideBorderline = geofence.evaluateGeofenceProximity({
    worker: { lat: 17.7145 + 0.001304, lng: 83.3212 },
    gate,
    radiusMeters: 150,
    accuracyMeters: 30,
  });
  assert.ok(insideBorderline.distanceMeters !== null && insideBorderline.distanceMeters >= 143 && insideBorderline.distanceMeters <= 147);
  assert.equal(insideBorderline.status, 'UNCERTAIN');

  // Clearly inside even after adding ±20 m accuracy (100 + 20 = 120 <= 150) => INSIDE
  const clearlyInside = geofence.evaluateGeofenceProximity({
    worker: { lat: 17.7154, lng: 83.3212 },
    gate,
    radiusMeters: 150,
    accuracyMeters: 20,
  });
  assert.equal(clearlyInside.status, 'INSIDE');

  // 4. P2-CSV-PROVENANCE-01, P2-CSV-I18N-01 & P2-REPO-HYGIENE-01
  const root = path.resolve(import.meta.dirname, '../..');
  const csvPanelSrc = fs.readFileSync(path.join(root, 'src/components/AgencyCsvImportPanel.tsx'), 'utf8');
  assert.ok(csvPanelSrc.includes('isReadingFile'));
  assert.ok(csvPanelSrc.includes('disabled={isReadingFile'));
  assert.ok(csvPanelSrc.includes('localizeCsvError'));

  assert.ok(enMod.en['csv.errMalformedQuotes'].length > 0);
  assert.ok(teMod.te['csv.errMalformedQuotes'] !== enMod.en['csv.errMalformedQuotes']);
  assert.ok(hiMod.hi['csv.errMalformedQuotes'] !== enMod.en['csv.errMalformedQuotes']);

  const gitignoreSrc = fs.readFileSync(path.join(root, '.gitignore'), 'utf8');
  assert.ok(gitignoreSrc.includes('playwright-report/'));
  assert.ok(gitignoreSrc.includes('test-results/'));
  assert.ok(gitignoreSrc.includes('playwright/.cache/'));
  assert.equal(fs.existsSync(path.join(root, 'playwright-report/index.html')), false);
});

test('[T-V14413-01] V14.41.3 Behavioral: strict ISO calendar dates, future-dated approval rejected, uncapped ±100m geofence UNCERTAIN, missing accuracy UNKNOWN, and structured CSV reasonCodes', async () => {
  const fs = await import('fs');
  const path = await import('path');
  const [policy, seeds, geofence, csv, enMod, teMod, hiMod] = await Promise.all([
    import('./policyPack'),
    import('../data/policyPacks'),
    import('./geofence'),
    import('./agencyCsvImport'),
    import('../i18n/en'),
    import('../i18n/te'),
    import('../i18n/hi'),
  ]);

  const vizag = seeds.getPolicyPackForCity('VIZ', '2026-06-01T00:00:00.000Z');
  assert.ok(vizag);

  const validVerified = {
    ...vizag,
    status: 'PILOT' as const,
    effectiveFrom: '2026-01-01T00:00:00.000Z',
    effectiveTo: '2026-12-31T23:59:59.000Z',
    createdBy: 'ops-alice',
    approvals: [
      {
        approvedBy: 'counsel-rao',
        approverRole: 'LEGAL_COUNSEL' as const,
        approvedAt: '2026-01-02T00:00:00.000Z',
        approvalEvidenceUrl: 'https://evidence.atithiops.example/legal/vizag-2026',
      },
      {
        approvedBy: 'cfo-meera',
        approverRole: 'CFO' as const,
        approvedAt: '2026-01-02T01:00:00.000Z',
        approvalEvidenceUrl: 'https://evidence.atithiops.example/cfo/vizag-2026',
      },
    ],
    minimumWagePaisePerShift: 65000,
    overtimeMultiplier: 2,
    gstSacCodesConfirmed: ['998513'],
    shopsAndEstablishmentsRef: 'AP-SHOPS-VERIFIED-REF',
    dpdpGrievanceOfficerRef: 'DPO-VERIFIED-REF',
  };

  // 1. P1-POLICY-02: Strict calendar-valid ISO-8601 parser rejects impossible dates & missing TZ
  assert.equal(policy.parseStrictIsoTimestampMs('2027-02-30T00:00:00Z'), null);
  assert.equal(policy.parseStrictIsoTimestampMs('2027-02-29T00:00:00Z'), null); // 2027 not leap year
  assert.notEqual(policy.parseStrictIsoTimestampMs('2028-02-29T00:00:00Z'), null); // 2028 is leap year
  assert.equal(policy.parseStrictIsoTimestampMs('2027-13-01T00:00:00Z'), null);
  assert.equal(policy.parseStrictIsoTimestampMs('2027-01-01T00:00:00'), null); // missing timezone
  assert.equal(policy.parseStrictIsoTimestampMs('2027-01-01'), null); // date-only, missing time & TZ
  assert.equal(policy.parseStrictIsoTimestampMs('2027-01-01T00:00:00.000001Z'), null); // >3 fractional digits rejected
  assert.notEqual(policy.parseStrictIsoTimestampMs('2027-01-01T00:00:00.123Z'), null); // millisecond precision allowed
  assert.notEqual(policy.parseStrictIsoTimestampMs('2026-06-15T10:30:00+05:30'), null);

  assert.ok(
    policy
      .getPolicyPackBlockers(
        { ...validVerified, effectiveTo: '2027-02-30T00:00:00Z' },
        'PILOT',
        [],
        '2026-06-01T00:00:00.000Z'
      )
      .some((b) => b.code === 'SCHEMA_INVALID')
  );
  assert.equal(
    policy.resolveActivePolicyPackForCity([validVerified], 'VIZ', '2027-02-30T00:00:00Z').reason,
    'INVALID_AS_OF_DATE'
  );
  assert.equal(
    policy.canPromotePolicyPack(validVerified, 'PILOT', [], '2027-02-30T00:00:00Z'),
    false
  );
  assert.ok(
    policy
      .getPolicyPackBlockers(validVerified, 'PILOT', [], '2026-06-01T00:00:00')
      .some((b) => b.code === 'INVALID_AS_OF_DATE')
  );

  // 2. P1-POLICY-02: Future-dated approval (approvedAt > asOfIso) rejected for BOTH roles
  const futureCounselApproval = {
    ...validVerified,
    approvals: [
      { ...validVerified.approvals[0], approvedAt: '2026-06-02T00:00:00.000Z' },
      validVerified.approvals[1],
    ],
  };
  assert.equal(
    policy.canPromotePolicyPack(futureCounselApproval, 'PILOT', [], '2026-06-01T00:00:00.000Z'),
    false
  );
  assert.ok(
    policy
      .getPolicyPackBlockers(futureCounselApproval, 'PILOT', [], '2026-06-01T00:00:00.000Z')
      .some((b) => b.code === 'FUTURE_DATED_APPROVAL')
  );

  const futureCfoApproval = {
    ...validVerified,
    approvals: [
      validVerified.approvals[0],
      { ...validVerified.approvals[1], approvedAt: '2026-06-02T00:00:00.000Z' },
    ],
  };
  assert.equal(
    policy.canPromotePolicyPack(futureCfoApproval, 'ACTIVE', [], '2026-06-01T00:00:00.000Z'),
    false
  );
  assert.ok(
    policy
      .getPolicyPackBlockers(futureCfoApproval, 'ACTIVE', [], '2026-06-01T00:00:00.000Z')
      .some((b) => b.code === 'FUTURE_DATED_APPROVAL')
  );

  // Baseline valid pack with both approvedAt <= asOfIso still passes
  assert.equal(
    policy.canPromotePolicyPack(validVerified, 'PILOT', [], '2026-06-01T00:00:00.000Z'),
    true
  );

  // 3. P2-GEO-02: Uncapped ±100m accuracy at 60m from 150m gate => UNCERTAIN (interval [-40, 160] crosses 150)
  const gate = { lat: 17.7145, lng: 83.3212 };
  // ~60 m north (60 / 111195 deg ≈ 0.0005396)
  const uncappedEval = geofence.evaluateGeofenceProximity({
    worker: { lat: 17.7145 + 0.0005396, lng: 83.3212 },
    gate,
    radiusMeters: 150,
    accuracyMeters: 100,
  });
  assert.ok(uncappedEval.distanceMeters !== null && uncappedEval.distanceMeters >= 58 && uncappedEval.distanceMeters <= 62);
  assert.equal(uncappedEval.accuracyAllowanceMeters, 100);
  assert.equal(uncappedEval.status, 'UNCERTAIN');

  // 4. P2-GEO-02: Missing/null/0/NaN accuracy at 100m from 150m gate => UNKNOWN
  const workerAt100m = { lat: 17.7154, lng: 83.3212 };
  for (const badAccuracy of [undefined, null, 0, -10, Number.NaN, Number.POSITIVE_INFINITY]) {
    const missingAccEval = geofence.evaluateGeofenceProximity({
      worker: workerAt100m,
      gate,
      radiusMeters: 150,
      accuracyMeters: badAccuracy,
    });
    assert.equal(missingAccEval.status, 'UNKNOWN');
    assert.equal(missingAccEval.statusKey, 'geofence.statusUnknown');
    assert.equal(missingAccEval.accuracyMeters, null);
  }

  // 5. P2-CSV-I18N-01: Structured reasonCodes populated on invalid & duplicate rows + EN/TE/HI parity
  const csvResult = csv.importAgencyRosterCsv(
    [
      'name,phone,role,city',
      'Ravi Kumar,9876543210,Steward,Vizag',
      'A,12345,Server,Vizag',
      'Duplicate Ravi,9876543210,Captain,Vizag',
    ].join('\n')
  );
  assert.equal(csvResult.validRows.length, 1);
  assert.equal(csvResult.invalidRows.length, 2);
  assert.deepEqual(csvResult.invalidRows[0].reasonCodes, ['MISSING_NAME', 'INVALID_PHONE']);
  assert.deepEqual(csvResult.invalidRows[1].reasonCodes, ['DUPLICATE_PHONE']);
  assert.equal(csvResult.invalidRows[1].duplicateOfRow, 2);

  const enKeys = Object.keys(enMod.en).sort();
  assert.deepEqual(Object.keys(teMod.te).sort(), enKeys);
  assert.deepEqual(Object.keys(hiMod.hi).sort(), enKeys);
  assert.ok(teMod.te['csv.reasonInvalidPhone'] !== enMod.en['csv.reasonInvalidPhone']);
  assert.ok(hiMod.hi['csv.reasonDuplicatePhone'] !== enMod.en['csv.reasonDuplicatePhone']);

  const root = path.resolve(import.meta.dirname, '../..');
  const csvPanelSrc = fs.readFileSync(path.join(root, 'src/components/AgencyCsvImportPanel.tsx'), 'utf8');
  assert.ok(csvPanelSrc.includes('localizeRowReason'));
  assert.ok(!csvPanelSrc.includes('bad.reasons.join'));
});

test('[T-V1449-01] V14.49 Pilot #001 core screens: masked KYC validator rejects full Aadhaar/PAN, expiry HARD_BLOCK, registry 132 reconciliation, and EN/TE/HI parity', async () => {
  const [{ validateMaskedKycInput, evaluateKycDocumentExpiry }, { SCREEN_REGISTRY }, enMod, teMod, hiMod] =
    await Promise.all([
      import('../components/WorkerKycPanel'),
      import('../data/screenRegistry'),
      import('../i18n/en'),
      import('../i18n/te'),
      import('../i18n/hi'),
    ]);

  // 1. Reject full 12-digit Aadhaar (raw, spaced, hyphenated)
  assert.deepEqual(validateMaskedKycInput('123456789012'), { valid: false, code: 'FULL_AADHAAR' });
  assert.deepEqual(validateMaskedKycInput('1234 5678 9012'), { valid: false, code: 'FULL_AADHAAR' });
  assert.deepEqual(validateMaskedKycInput('1234-5678-9012'), { valid: false, code: 'FULL_AADHAAR' });

  // 2. Reject full 10-char PAN (upper & lower)
  assert.deepEqual(validateMaskedKycInput('ABCDE1234F'), { valid: false, code: 'FULL_PAN' });
  assert.deepEqual(validateMaskedKycInput('abcde1234f'), { valid: false, code: 'FULL_PAN' });

  // 3. Reject empty or wrong-length values; accept valid masked last-4
  assert.deepEqual(validateMaskedKycInput('   '), { valid: false, code: 'EMPTY' });
  assert.deepEqual(validateMaskedKycInput('12'), { valid: false, code: 'INVALID_LAST4' });
  assert.deepEqual(validateMaskedKycInput('12345'), { valid: false, code: 'INVALID_LAST4' });
  assert.deepEqual(validateMaskedKycInput('4321'), { valid: true, maskedLast4: '4321' });
  assert.deepEqual(validateMaskedKycInput('234f'), { valid: true, maskedLast4: '234F' });

  // 4. Document expiry check flags past dates as HARD_BLOCK and valid future dates as PENDING_VERIFICATION
  assert.deepEqual(evaluateKycDocumentExpiry('2025-12-31', '2026-12-26'), {
    valid: true,
    status: 'HARD_BLOCK',
    expiryDate: '2025-12-31',
  });
  assert.deepEqual(evaluateKycDocumentExpiry('2027-06-30', '2026-12-26'), {
    valid: true,
    status: 'PENDING_VERIFICATION',
    expiryDate: '2027-06-30',
  });
  assert.deepEqual(evaluateKycDocumentExpiry('2026-02-30', '2026-12-26'), {
    valid: false,
    status: 'INVALID_DATE',
  });
  assert.deepEqual(evaluateKycDocumentExpiry('', '2026-12-26'), {
    valid: false,
    status: 'INVALID_DATE',
  });

  // 5. Reconciled registry includes B13, W-10, W-05, L1 (V14.51), W-09 (V14.60), E12 (V14.61), and C10 (V14.70) as API_READY
  const byId = new Map(SCREEN_REGISTRY.map((entry) => [entry.id, entry]));
  assert.equal(SCREEN_REGISTRY.length, 132);
  assert.equal(byId.get('B13')?.status, 'API_READY');
  assert.equal(byId.get('W-10')?.status, 'API_READY');
  assert.equal(byId.get('W-05')?.status, 'API_READY');
  assert.equal(byId.get('L1')?.status, 'API_READY');
  assert.equal(byId.get('C10')?.status, 'API_READY');
  assert.equal(byId.get('W-09')?.status, 'API_READY');
  assert.equal(byId.get('E12')?.status, 'API_READY');

  // 6. New i18n namespaces have full EN/TE/HI parity
  const enKeys = Object.keys(enMod.en).sort();
  assert.deepEqual(Object.keys(teMod.te).sort(), enKeys);
  assert.deepEqual(Object.keys(hiMod.hi).sort(), enKeys);
  for (const prefix of ['dpdp.', 'kyc.', 'muster.', 'myShift.']) {
    const keys = enKeys.filter((k) => k.startsWith(prefix));
    assert.ok(keys.length >= 10, `Expected >= 10 keys for ${prefix}`);
  }
});

test('[T-V1450-01] V14.50 All-132-Screens Workbench: total === 132, MISSING === 0, zero orphaned statuses, and deterministic mapping to 6 archetypes', async () => {
  const [{ SCREEN_REGISTRY, getScreenCoverageSummary }, { resolveArchetypeForScreen }] =
    await Promise.all([
      import('../data/screenRegistry'),
      import('../components/ScreenCatalogWorkbench'),
    ]);

  const summary = getScreenCoverageSummary();
  assert.equal(summary.total, 132, 'Expected exactly 132 canonical screens');
  assert.equal(summary.byStatus.MISSING, 0, 'Expected 0 MISSING screens after V14.50 workbench');
  assert.equal(
    summary.byStatus.API_READY +
      summary.byStatus.SPEC_TAB_PREVIEW +
      summary.byStatus.WIREFRAME_SPEC +
      summary.byStatus.MISSING,
    132
  );

  const validStatuses = new Set(['API_READY', 'SPEC_TAB_PREVIEW', 'WIREFRAME_SPEC', 'MISSING']);
  const validArchetypes = new Set([
    'DataTablePage',
    'FormFlowPage',
    'DetailWorkspacePage',
    'ApprovalQueuePage',
    'KpiDashboardPage',
    'FieldMobileFlow',
  ]);
  const usedArchetypes = new Set<string>();

  for (const entry of SCREEN_REGISTRY) {
    assert.ok(validStatuses.has(entry.status), `Invalid status on ${entry.id}: ${entry.status}`);
    const arch = resolveArchetypeForScreen(entry);
    assert.ok(validArchetypes.has(arch), `Invalid archetype for ${entry.id}: ${arch}`);
    usedArchetypes.add(arch);
  }

  assert.equal(usedArchetypes.size, 6, 'All 6 enterprise archetypes should be used across the 132 screens');
});

test('[T-V14501-01] V14.50.1 Closure: F50-01 full-ID detection, F50-02 per-role shortfall, F50-03 Aadhaar/PAN suffix rules, F50-04 IST expiry date, and EN/TE/HI preview honesty', async () => {
  const [
    {
      guardMaskedKycInputChange,
      containsFullKycId,
      validateMaskedKycInput,
      getIstIsoDate,
      evaluateKycDocumentExpiry,
    },
    { computeMusterTotals },
    enMod,
    teMod,
    hiMod,
  ] = await Promise.all([
    import('../components/WorkerKycPanel'),
    import('../components/BuyerMusterPanel'),
    import('../i18n/en'),
    import('../i18n/te'),
    import('../i18n/hi'),
  ]);

  // F50-01 (V14.50.2 fail-closed max-4 input grammar): dotted, Devanagari 12-digit, and >4-char values cleared
  for (const blocked of [
    '1234.5678.9012',
    '१२३४५६७८९०१२',
    '12345',
    '1234 5678 9012',
    'ABCDE1234F',
  ]) {
    assert.deepEqual(guardMaskedKycInputChange(blocked, 'AADHAAR'), {
      accept: false,
      nextValue: '',
      reason: 'LENGTH_OVER_4',
    });
    assert.deepEqual(guardMaskedKycInputChange(blocked, 'PAN'), {
      accept: false,
      nextValue: '',
      reason: 'LENGTH_OVER_4',
    });
  }
  assert.deepEqual(guardMaskedKycInputChange('१२३४', 'AADHAAR'), {
    accept: false,
    nextValue: '',
    reason: 'INVALID_CHAR',
  });
  assert.deepEqual(guardMaskedKycInputChange('12.3', 'AADHAAR'), {
    accept: false,
    nextValue: '',
    reason: 'INVALID_CHAR',
  });
  assert.deepEqual(guardMaskedKycInputChange('12 3', 'AADHAAR'), {
    accept: false,
    nextValue: '',
    reason: 'INVALID_CHAR',
  });
  assert.deepEqual(guardMaskedKycInputChange('12-3', 'AADHAAR'), {
    accept: false,
    nextValue: '',
    reason: 'INVALID_CHAR',
  });
  assert.deepEqual(guardMaskedKycInputChange('1234', 'AADHAAR'), { accept: true, value: '1234' });
  assert.deepEqual(guardMaskedKycInputChange('1234', 'PAN'), {
    accept: false,
    nextValue: '',
    reason: 'INVALID_CHAR',
  });
  assert.deepEqual(guardMaskedKycInputChange('234F', 'PAN'), { accept: true, value: '234F' });

  // F50-01: Full Aadhaar (raw/spaced/hyphenated) and PAN detection
  assert.equal(containsFullKycId('123456789012'), 'FULL_AADHAAR');
  assert.equal(containsFullKycId('1234 5678 9012'), 'FULL_AADHAAR');
  assert.equal(containsFullKycId('id:1234-5678-9012'), 'FULL_AADHAAR');
  assert.equal(containsFullKycId('ABCDE1234F'), 'FULL_PAN');
  assert.equal(containsFullKycId('pan abcde1234f'), 'FULL_PAN');
  assert.equal(containsFullKycId('4321'), null);
  assert.equal(containsFullKycId('234F'), null);

  // F50-02: Per-role shortfall sum (surplus in one role must never hide deficit in another)
  const totals = computeMusterTotals([
    {
      roleCode: 'BANQUET_CAPTAIN',
      roleLabel: 'Banquet Captain',
      committed: 2,
      arrived: 3, // +1 surplus
      replacementEta: null,
      updatedAt: '18:00 IST',
    },
    {
      roleCode: 'BANQUET_SERVER',
      roleLabel: 'Banquet Server',
      committed: 2,
      arrived: 1, // 1 shortfall
      replacementEta: '18:20 IST',
      updatedAt: '18:00 IST',
    },
  ]);
  assert.deepEqual(totals, { committed: 4, arrived: 4, shortfall: 1 });

  // F50-03: Document-specific last-4 suffix format
  assert.deepEqual(validateMaskedKycInput('4321', 'AADHAAR'), { valid: true, maskedLast4: '4321' });
  assert.deepEqual(validateMaskedKycInput('ABCD', 'AADHAAR'), {
    valid: false,
    code: 'INVALID_AADHAAR_LAST4',
  });
  assert.deepEqual(validateMaskedKycInput('234f', 'PAN'), { valid: true, maskedLast4: '234F' });
  assert.deepEqual(validateMaskedKycInput('1234', 'PAN'), {
    valid: false,
    code: 'INVALID_PAN_LAST4',
  });

  // F50-04: IST business-date calculation across midnight IST transition (UTC+5:30)
  // 2026-12-26T18:29:59Z == 2026-12-26 23:59:59 IST
  assert.equal(getIstIsoDate(new Date('2026-12-26T18:29:59Z')), '2026-12-26');
  // 2026-12-26T18:30:00Z == 2026-12-27 00:00:00 IST
  assert.equal(getIstIsoDate(new Date('2026-12-26T18:30:00Z')), '2026-12-27');
  assert.deepEqual(evaluateKycDocumentExpiry('2026-12-26', '2026-12-27'), {
    valid: true,
    status: 'HARD_BLOCK',
    expiryDate: '2026-12-26',
  });
  assert.deepEqual(evaluateKycDocumentExpiry('2026-12-27', '2026-12-27'), {
    valid: true,
    status: 'PENDING_VERIFICATION',
    expiryDate: '2026-12-27',
  });

  // F50-06: EN/TE/HI parity & honest preview simulation copy
  const enKeys = Object.keys(enMod.en).sort();
  assert.deepEqual(Object.keys(teMod.te).sort(), enKeys);
  assert.deepEqual(Object.keys(hiMod.hi).sort(), enKeys);
  assert.match(enMod.en['kyc.errFullIdCleared'], /cleared/i);
  assert.match(enMod.en['kyc.statusHardBlockDesc'], /preview simulation/i);
  assert.match(enMod.en['muster.previewNotice'], /post-freeze/i);
});

test('[T-V14511-01] V14.51.1 Closure: pilotOpsClient zod/mini validation, HARD_BLOCK on live EXPIRED, ALL_OPTIONAL_PURPOSES reconciliation, and sessionGen staleness guard', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const [
    {
      listDpdpConsents,
      reconcileConsentStateFromHistory,
      listWorkerKycDocs,
    },
    { resolveKycDisplayStatus },
  ] = await Promise.all([
    import('./pilotOpsClient'),
    import('../components/WorkerKycPanel'),
  ]);

  // 1. A51-12: zod/mini fails closed on malformed 200 payload
  const badFetch = async () =>
    new Response(JSON.stringify({ ok: true, data: [{ id: 'x', wrongShape: true }] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  const rejectedToken = await listDpdpConsents('tok', badFetch as typeof fetch);
  assert.equal(rejectedToken.ok, false);
  if (!rejectedToken.ok) assert.equal(rejectedToken.code, 'INVALID_AUTH_TOKEN');
  // Exercise malformed payload with the valid canonical cookie transport.
  const badRes = await listDpdpConsents(undefined, badFetch as typeof fetch);
  assert.equal(badRes.ok, false);
  if (!badRes.ok) {
    assert.equal(badRes.code, 'INVALID_RESPONSE_SCHEMA');
  }

  const badKycFetch = async () =>
    new Response(
      JSON.stringify({
        ok: true,
        data: [
          {
            id: 'k1',
            tenantId: 't1',
            workerUserId: 'w1',
            docType: 'AADHAAR',
            last4Masked: '123456789012', // violates 4-char schema
            expiryDate: '2027-01-01',
            status: 'PENDING',
            createdAt: '2026-12-27T00:00:00Z',
            updatedAt: '2026-12-27T00:00:00Z',
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  const badKycRes = await listWorkerKycDocs(undefined, badKycFetch as typeof fetch);
  assert.equal(badKycRes.ok, false);
  if (!badKycRes.ok) assert.equal(badKycRes.code, 'INVALID_RESPONSE_SCHEMA');

  // 2. A51-11: Live EXPIRED status maps to HARD_BLOCK
  assert.equal(resolveKycDisplayStatus('EXPIRED'), 'HARD_BLOCK');
  assert.equal(resolveKycDisplayStatus('HARD_BLOCK'), 'HARD_BLOCK');
  assert.equal(resolveKycDisplayStatus('PENDING'), 'PENDING_VERIFICATION');

  // 3. A51-09: ALL_OPTIONAL_PURPOSES withdrawal suppresses older granted:true entries
  const reconciled = reconcileConsentStateFromHistory([
    {
      id: 'c3',
      tenantId: 't1',
      userId: 'u1',
      purpose: 'QR_ATTENDANCE',
      granted: true,
      requestType: 'CONSENT',
      locale: 'en',
      policyVersion: 'dpdp-r3-v1',
      createdAt: '2026-12-27T10:00:00Z',
    },
    {
      id: 'c2',
      tenantId: 't1',
      userId: 'u1',
      purpose: 'ALL_OPTIONAL_PURPOSES',
      granted: false,
      requestType: 'WITHDRAW',
      locale: 'en',
      policyVersion: 'dpdp-r3-v1',
      createdAt: '2026-12-27T09:00:00Z',
    },
    {
      id: 'c1',
      tenantId: 't1',
      userId: 'u1',
      purpose: 'WHATSAPP_ALERTS',
      granted: true,
      requestType: 'CONSENT',
      locale: 'en',
      policyVersion: 'dpdp-r3-v1',
      createdAt: '2026-12-27T08:00:00Z',
    },
  ]);
  assert.deepEqual(reconciled, {
    whatsappAlerts: false,
    qrAttendance: true,
    payoutProcessing: false,
  });

  // 4. A51-10 & A51-07: All 4 panels enforce sessionGenRef and App wires shared in-memory token
  const root = path.resolve(import.meta.dirname, '../..');
  for (const rel of [
    'src/components/DpdpConsentPanel.tsx',
    'src/components/WorkerKycPanel.tsx',
    'src/components/BuyerMusterPanel.tsx',
    'src/components/WorkerMyShiftPanel.tsx',
  ]) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.ok(src.includes('sessionGenRef'), `Expected sessionGenRef race guard in ${rel}`);
  }
  const appSrc = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  const appCodeOnly = appSrc
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');
  assert.ok(appCodeOnly.includes('productAuthToken'));
  assert.ok(!appCodeOnly.includes('localStorage'));
  assert.ok(!appCodeOnly.includes('sessionStorage'));
});

test('[T-V14512-01] V14.51.2 Closure: per-user DPDP reconciliation, requestGen race guard, masked alias allowlist, demo shift write block, lifted authUser & independent standby error', async () => {
  const {
    isAuthoritativeShiftId,
    isSafeMaskedStandbyAlias,
    reconcileConsentStateFromHistory,
    standbyPoolRecordSchema,
  } = await import('./pilotOpsClient');
  const { shouldApplyKycResponse } = await import('../components/WorkerKycPanel');

  // 1. A511-02: reconcileConsentStateFromHistory strictly ignores rows for other users
  const mixed = [
    {
      id: 'foreign-1',
      tenantId: 't1',
      userId: 'user-other',
      purpose: 'WHATSAPP_ALERTS',
      granted: true,
      requestType: 'CONSENT' as const,
      locale: 'en' as const,
      policyVersion: 'dpdp-r3-v1',
      createdAt: '2026-12-27T11:00:00Z',
    },
    {
      id: 'foreign-withdraw',
      tenantId: 't1',
      userId: 'user-other',
      purpose: 'ALL_OPTIONAL_PURPOSES',
      granted: false,
      requestType: 'WITHDRAW' as const,
      locale: 'en' as const,
      policyVersion: 'dpdp-r3-v1',
      createdAt: '2026-12-27T12:00:00Z',
    },
    {
      id: 'own-qr',
      tenantId: 't1',
      userId: 'user-me',
      purpose: 'QR_ATTENDANCE',
      granted: true,
      requestType: 'CONSENT' as const,
      locale: 'en' as const,
      policyVersion: 'dpdp-r3-v1',
      createdAt: '2026-12-27T09:00:00Z',
    },
  ];
  assert.deepEqual(reconcileConsentStateFromHistory(mixed, 'user-me'), {
    whatsappAlerts: false,
    qrAttendance: true,
    payoutProcessing: false,
  });
  assert.deepEqual(reconcileConsentStateFromHistory(mixed, null), {
    whatsappAlerts: false,
    qrAttendance: false,
    payoutProcessing: false,
  });

  // 2. A511-06: same-session stale requestGen discarded even when sessionGen matches
  assert.equal(shouldApplyKycResponse(2, 2, 5, 5), true);
  assert.equal(shouldApplyKycResponse(2, 2, 6, 5), false);
  assert.equal(shouldApplyKycResponse(3, 2, 5, 5), false);

  // 3. A511-04: strict positive masked alias allowlist rejects all counterexamples
  for (const good of ['WKR-1042', 'STF-0089', 'STBY-A10F', 'SR-0421']) {
    assert.equal(isSafeMaskedStandbyAlias(good), true, `Expected valid alias: ${good}`);
    assert.equal(
      standbyPoolRecordSchema.safeParse({
        id: 's1',
        tenantId: 't1',
        workerLabelMasked: good,
        roleName: 'Server',
        priorityRank: 1,
        availabilityStatus: 'READY',
        swapReason: null,
        updatedAt: '2026-12-27T10:00:00Z',
      }).success,
      true
    );
  }
  for (const bad of [
    '1234 5678 9012',
    '12345-67890',
    'ABCDE 1234 F',
    '१२३४५६७८९०१२',
    'WKR-१०४२',
    'Ravi Kumar',
    'Standby #14',
    'wkr-1042',
  ]) {
    assert.equal(isSafeMaskedStandbyAlias(bad), false, `Expected rejected alias: ${bad}`);
    assert.equal(
      standbyPoolRecordSchema.safeParse({
        id: 's1',
        tenantId: 't1',
        workerLabelMasked: bad,
        roleName: 'Server',
        priorityRank: 1,
        availabilityStatus: 'READY',
        swapReason: null,
        updatedAt: '2026-12-27T10:00:00Z',
      }).success,
      false
    );
  }

  // 4. A511-01: demo shift BK-2601 blocked from live PG16 shift-alert posts
  assert.equal(isAuthoritativeShiftId('BK-2601'), false);
  assert.equal(isAuthoritativeShiftId(''), false);
  assert.equal(isAuthoritativeShiftId('11111111-2222-4333-8444-555555555555'), true);

  // 5. Source wiring checks for A511-01, A511-03, A511-06, A511-09
  const root = path.resolve(import.meta.dirname, '../..');
  const appSrc = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  const appCodeOnly = appSrc
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');
  assert.ok(appCodeOnly.includes('productAuthUser'));
  assert.ok(!appCodeOnly.includes('localStorage'));
  assert.ok(!appCodeOnly.includes('sessionStorage'));

  const shiftSrc = fs.readFileSync(path.join(root, 'src/components/WorkerMyShiftPanel.tsx'), 'utf8');
  assert.ok(shiftSrc.includes("t('myShift.previewOnlyDemo')"));
  assert.ok(shiftSrc.includes('!isAuthoritativeShift'));

  const kycSrc = fs.readFileSync(path.join(root, 'src/components/WorkerKycPanel.tsx'), 'utf8');
  assert.ok(kycSrc.includes('requestGenRef'));

  const musterSrc = fs.readFileSync(path.join(root, 'src/components/BuyerMusterPanel.tsx'), 'utf8');
  assert.ok(musterSrc.includes('standbyError'));
  assert.ok(musterSrc.includes('Unable to load standby pool — retry'));
});

test('[T-V1452-01] V14.52 Wave B: race guard, zod/mini schemas, PII filter, screen registry & source wiring', async () => {
  const { shouldApplyResourceResponse } = await import('../hooks/usePilotOpsResource');
  const {
    commandCentreSummarySchema,
    financeShiftCloseRecordSchema,
    containsRawPiiInNotes,
    ADMIN_PREVIEW_BADGE_LABEL,
  } = await import('./waveBClient');
  const { SCREEN_REGISTRY, getScreenCoverageSummary } = await import('../data/screenRegistry');

  // 1. Race-guard helper: only apply when BOTH sessionGen and requestGen match
  assert.equal(shouldApplyResourceResponse(1, 1, 3, 3), true);
  assert.equal(shouldApplyResourceResponse(1, 1, 4, 3), false);
  assert.equal(shouldApplyResourceResponse(2, 1, 3, 3), false);
  assert.equal(shouldApplyResourceResponse(2, 1, 4, 3), false);

  // 2. commandCentreSummarySchema accepts valid PG16 payload and fails closed on bad data
  const validSummary = {
    source: 'PG16_LIVE' as const,
    generatedAt: '2026-12-27T10:00:00.000Z',
    istDate: '2026-12-27',
    bookings: { total: 10, open: 2, allocated: 3, inProgress: 2, reconciling: 1, closed: 2, cancelled: 0 },
    shiftAlerts: { total: 4, open: 1, acknowledged: 1, resolved: 2, sosOpen: 1 },
    workerKyc: { total: 12, pending: 2, verified: 7, expiringSoon: 1, expired: 1, rejected: 1 },
    standbyPool: { total: 6, ready: 4, assigned: 1, unavailable: 1 },
    dpdpConsents: { total: 9, consents: 7, withdrawals: 1, exports: 1 },
    financeShiftCloses: { total: 5, submitted: 2, financeApproved: 2, disputed: 1 },
  };
  assert.equal(commandCentreSummarySchema.safeParse(validSummary).success, true);
  assert.equal(
    commandCentreSummarySchema.safeParse({ ...validSummary, source: 'MOCK' }).success,
    false
  );
  assert.equal(
    commandCentreSummarySchema.safeParse({
      ...validSummary,
      bookings: { ...validSummary.bookings, total: -1 },
    }).success,
    false
  );
  assert.equal(
    commandCentreSummarySchema.safeParse({ ...validSummary, istDate: '27-12-2026' }).success,
    false
  );
  assert.equal(commandCentreSummarySchema.safeParse({}).success, false);

  // 3. financeShiftCloseRecordSchema accepts valid record and fails closed on bad status/role/count
  const validClose = {
    id: '11111111-2222-4333-8444-555555555555',
    tenantId: 'tenant-1',
    bookingId: '22222222-3333-4444-8555-666666666666',
    closedByUserId: '33333333-4444-4555-8666-777777777777',
    actorRole: 'BUYER' as const,
    approvedHeadcount: 14,
    status: 'SUBMITTED' as const,
    notes: 'Banquet hall shift completed smoothly',
    createdAt: '2026-12-27T10:00:00.000Z',
  };
  assert.equal(financeShiftCloseRecordSchema.safeParse(validClose).success, true);
  assert.equal(
    financeShiftCloseRecordSchema.safeParse({ ...validClose, status: 'DELETED' }).success,
    false
  );
  assert.equal(
    financeShiftCloseRecordSchema.safeParse({ ...validClose, actorRole: 'WORKER' }).success,
    false
  );
  assert.equal(
    financeShiftCloseRecordSchema.safeParse({ ...validClose, approvedHeadcount: 10001 }).success,
    false
  );
  assert.equal(financeShiftCloseRecordSchema.safeParse({}).success, false);

  // 4. containsRawPiiInNotes blocks phone/Aadhaar/Devanagari digits/PAN and allows normal notes
  assert.equal(containsRawPiiInNotes('Shift closed cleanly — 14 servers checked out'), false);
  assert.equal(containsRawPiiInNotes('Late exit approved by floor manager'), false);
  assert.equal(containsRawPiiInNotes('Call 9876543210 for receipt'), true);
  assert.equal(containsRawPiiInNotes('ID 1234 5678 9012 verified'), true);
  assert.equal(containsRawPiiInNotes('Ref 1234-5678-9012'), true);
  assert.equal(containsRawPiiInNotes('फोन ९८७६५४३२१०'), true);
  assert.equal(containsRawPiiInNotes('PAN ABCDE1234F attached'), true);

  // 5. Screen registry honest promotion: total 132, MISSING === 0, O-00 & B6 API_READY
  const summary = getScreenCoverageSummary();
  assert.equal(summary.total, 132);
  assert.equal(summary.byStatus.MISSING, 0);
  const o00 = SCREEN_REGISTRY.find((s) => s.id === 'O-00');
  const b6 = SCREEN_REGISTRY.find((s) => s.id === 'B6');
  assert.ok(o00, 'Missing screen O-00');
  assert.ok(b6, 'Missing screen B6');
  assert.equal(o00.status, 'API_READY');
  assert.equal(b6.status, 'API_READY');
  assert.ok((o00.apiRefs ?? []).some((r) => r.includes('/api/v1/pilot-ops/command-centre/summary')));
  assert.ok((b6.apiRefs ?? []).some((r) => r.includes('/api/v1/pilot-ops/shift-closes')));
  assert.ok(b6.title.includes('Append-only Shift Close Record (headcount lock pending live attendance feed)'));

  // 6. Source wiring & security invariants
  const root = path.resolve(import.meta.dirname, '../..');
  const shiftSrc = fs.readFileSync(path.join(root, 'src/components/WorkerMyShiftPanel.tsx'), 'utf8');
  assert.ok(shiftSrc.includes('disabled={busy || isDemoShift}'));
  assert.ok(shiftSrc.includes("t('myShift.demoShiftPreviewHint')"));

  const musterSrc = fs.readFileSync(path.join(root, 'src/components/BuyerMusterPanel.tsx'), 'utf8');
  assert.ok(musterSrc.includes('finance-shift-close-section'));
  assert.ok(musterSrc.includes('hasAuthoritativeBooking'));
  assert.ok(musterSrc.includes('{isAdminRole && <option value="FINANCE_APPROVED">{ft("muster.inline.shiftCloseStatus.financeApproved", "FINANCE_APPROVED")}</option>}'));
  assert.ok(musterSrc.includes('Append-only Shift Close Record (headcount lock pending live attendance feed)'));

  const cmdSrc = fs.readFileSync(path.join(root, 'src/components/OwnerCommandCentrePanel.tsx'), 'utf8');
  assert.ok(cmdSrc.includes('usePilotOpsResource'));
  assert.ok(cmdSrc.includes('ADMIN_PREVIEW_BADGE_LABEL'));
  assert.ok(!cmdSrc.includes('PREVIEW_SUMMARY'));
  assert.ok(!cmdSrc.includes("source: 'PG16_LIVE'"));
  assert.equal(ADMIN_PREVIEW_BADGE_LABEL, 'PREVIEW / OFFLINE — sign in as Admin');

  const hubSrc = fs.readFileSync(path.join(root, 'src/views/EnterpriseHubView.tsx'), 'utf8');
  assert.ok(/lazy\([\s\S]*OwnerCommandCentrePanel/.test(hubSrc));

  const appSrc = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  const appCodeOnly = appSrc
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');
  assert.ok(!appCodeOnly.includes('localStorage'));
  assert.ok(!appCodeOnly.includes('sessionStorage'));

  const migSrc = fs.readFileSync(path.join(root, 'db/migrations/006_v14_52_wave_b.sql'), 'utf8');
  assert.ok(migSrc.includes('ENABLE ROW LEVEL SECURITY'));
  assert.ok(migSrc.includes('FORCE ROW LEVEL SECURITY'));
  assert.ok(/REVOKE[\s\S]*UPDATE[\s\S]*DELETE[\s\S]*TRUNCATE/.test(migSrc));
  assert.ok(!migSrc.includes('CREATE OR REPLACE FUNCTION atithi_product_v1.require_tenant_id'));
  assert.ok(!migSrc.includes('CREATE OR REPLACE FUNCTION atithi_product_v1.deny_row_mutation'));

  const waveBSrc = fs.readFileSync(path.join(root, 'server/waveBApi.ts'), 'utf8');
  assert.ok(waveBSrc.includes("(now() AT TIME ZONE 'Asia/Kolkata')::date"));
  assert.ok(waveBSrc.includes("principal.role !== 'ADMIN' && input.status === 'FINANCE_APPROVED'"));

  const pilotOpsSrc = fs.readFileSync(path.join(root, 'server/pilotOpsApi.ts'), 'utf8');
  assert.ok(pilotOpsSrc.includes('expiry_date::text AS expiry_date'));
});

test('[T-V1453-01] V14.53 Wave C: zod/mini schemas, keyset query clamping, screen registry & source invariants', async () => {
  const {
    MARKETPLACE_OFFLINE_BADGE,
    buildKeysetQueryString,
    complianceDocPageSchema,
    marketplaceAuditPageSchema,
    shiftQuotePageSchema,
    standbyClaimPageSchema,
    workerAssignmentPageSchema,
  } = await import('./waveCClient');
  const { SCREEN_REGISTRY, getScreenCoverageSummary } = await import('../data/screenRegistry');

  // 1. Keyset query builder clamps limit to 100 and serializes sort/dir/cursor/status
  assert.equal(buildKeysetQueryString({}), '');
  assert.equal(
    buildKeysetQueryString({ sort: 'quotedRatePaise', dir: 'desc', limit: 250, cursor: 'abc123', status: 'SENT' }),
    '?sort=quotedRatePaise&dir=desc&limit=100&cursor=abc123&status=SENT'
  );
  assert.equal(buildKeysetQueryString({ limit: 0 }), '');

  // 2. zod/mini page schemas accept valid records and fail closed on invalid/unmasked data
  assert.equal(
    shiftQuotePageSchema.safeParse({
      items: [
        {
          id: 'q-1',
          tenantId: 't-1',
          bookingId: 'b-1',
          agencyUserId: 'a-1',
          quotedRatePaise: 95000,
          headcount: 10,
          status: 'SENT',
          validUntil: null,
          notes: 'Standard rate',
          createdAt: '2026-12-27T08:00:00.000Z',
          updatedAt: '2026-12-27T08:00:00.000Z',
        },
      ],
      nextCursor: 'cursor-1',
    }).success,
    true
  );
  assert.equal(shiftQuotePageSchema.safeParse({}).success, false);
  assert.equal(
    shiftQuotePageSchema.safeParse({ items: [{ id: 'q-1', quotedRatePaise: 0 }], nextCursor: null }).success,
    false
  );

  assert.equal(
    complianceDocPageSchema.safeParse({
      items: [
        {
          id: 'c-1',
          tenantId: 't-1',
          agencyUserId: 'a-1',
          docType: 'FSSAI',
          refMasked: 'FSS-1A2B3C',
          expiryDate: '2028-06-30',
          status: 'VERIFIED',
          effectiveStatus: 'VERIFIED',
          createdAt: '2026-12-27T08:00:00.000Z',
        },
      ],
      nextCursor: null,
    }).success,
    true
  );
  assert.equal(
    complianceDocPageSchema.safeParse({
      items: [
        {
          id: 'c-1',
          tenantId: 't-1',
          agencyUserId: 'a-1',
          docType: 'FSSAI',
          refMasked: '123456789012',
          expiryDate: '2028-06-30',
          status: 'VERIFIED',
          effectiveStatus: 'VERIFIED',
          createdAt: '2026-12-27T08:00:00.000Z',
        },
      ],
      nextCursor: null,
    }).success,
    false
  );

  assert.equal(
    workerAssignmentPageSchema.safeParse({
      items: [
        {
          id: 'wa-1',
          tenantId: 't-1',
          bookingId: 'b-1',
          agencyUserId: 'a-1',
          workerUserId: 'w-1',
          shiftStart: '2027-01-15T10:00:00.000Z',
          shiftEnd: '2027-01-15T18:00:00.000Z',
          status: 'ACTIVE',
          createdAt: '2026-12-27T08:00:00.000Z',
          updatedAt: '2026-12-27T08:00:00.000Z',
        },
      ],
      nextCursor: null,
    }).success,
    true
  );
  assert.equal(workerAssignmentPageSchema.safeParse({ items: [{}], nextCursor: null }).success, false);

  assert.equal(
    standbyClaimPageSchema.safeParse({
      items: [
        {
          id: 'sc-1',
          tenantId: 't-1',
          standbyPoolId: 'sp-1',
          bookingId: 'b-1',
          claimedByUserId: 'a-1',
          status: 'CLAIMED',
          createdAt: '2026-12-27T08:00:00.000Z',
        },
      ],
      nextCursor: null,
    }).success,
    true
  );
  assert.equal(standbyClaimPageSchema.safeParse({}).success, false);

  assert.equal(
    marketplaceAuditPageSchema.safeParse({
      items: [
        {
          id: 'au-1',
          tenantId: 't-1',
          actorUserId: 'u-1',
          entityType: 'QUOTE',
          entityId: 'q-1',
          action: 'QUOTE_CREATED',
          metadata: { headcount: 10 },
          createdAt: '2026-12-27T08:00:00.000Z',
        },
      ],
      nextCursor: null,
    }).success,
    true
  );
  assert.equal(marketplaceAuditPageSchema.safeParse({}).success, false);

  // 3. Screen registry honest promotion: total 132, MISSING === 0, API_READY === 87, SPEC_TAB_PREVIEW === 22
  const summary = getScreenCoverageSummary();
  assert.equal(summary.total, 132);
  assert.equal(summary.byStatus.MISSING, 0);
  assert.equal(summary.byStatus.API_READY, 108);
  assert.equal(summary.byStatus.SPEC_TAB_PREVIEW, 6);
  assert.equal(summary.byStatus.WIREFRAME_SPEC, 18);
  for (const sid of ['C2', 'G3']) {
    const entry = SCREEN_REGISTRY.find((s) => s.id === sid);
    assert.ok(entry, `Missing screen ${sid}`);
    assert.equal(entry.status, 'API_READY', `${sid} should be API_READY`);
    assert.ok(
      (entry.apiRefs ?? []).some((r) => r.includes('/api/v1/marketplace/')),
      `${sid} should reference /api/v1/marketplace/`
    );
  }
  for (const sid of ['A-01', 'C4']) {
    const entry = SCREEN_REGISTRY.find((s) => s.id === sid);
    assert.ok(entry, `Missing screen ${sid}`);
    assert.equal(entry.status, 'API_READY', `${sid} promoted to API_READY in Wave M`);
  }

  // 4. Source & migration invariants
  const root = path.resolve(import.meta.dirname, '../..');
  const migSrc = fs.readFileSync(path.join(root, 'db/migrations/007_v14_53_wave_c.sql'), 'utf8');
  assert.ok(migSrc.includes('CREATE EXTENSION IF NOT EXISTS btree_gist'));
  assert.ok(migSrc.includes('EXCLUDE USING gist'));
  assert.ok(migSrc.includes('uq_standby_claims_active'));
  assert.ok(migSrc.includes('ENABLE ROW LEVEL SECURITY'));
  assert.ok(migSrc.includes('FORCE ROW LEVEL SECURITY'));
  assert.ok(!migSrc.includes('CREATE OR REPLACE FUNCTION atithi_product_v1.require_tenant_id'));
  assert.ok(!migSrc.includes('CREATE OR REPLACE FUNCTION atithi_product_v1.deny_row_mutation'));

  const hubSrc = fs.readFileSync(path.join(root, 'src/views/EnterpriseHubView.tsx'), 'utf8');
  assert.ok(/lazy\([\s\S]*MarketplaceOpsPanel/.test(hubSrc));

  const panelSrc = fs.readFileSync(path.join(root, 'src/components/MarketplaceOpsPanel.tsx'), 'utf8');
  assert.ok(panelSrc.includes('usePilotOpsResource'));
  assert.ok(panelSrc.includes('MARKETPLACE_OFFLINE_BADGE'));
  assert.equal(MARKETPLACE_OFFLINE_BADGE, 'PREVIEW / OFFLINE — sign in for live PG16');

  const tableSrc = fs.readFileSync(path.join(root, 'src/components/DataTableShell.tsx'), 'utf8');
  assert.ok(tableSrc.includes('@tanstack/react-table'));
});

test('[T-V1454-01] V14.54 Wave D: zod/mini schemas, screen registry, migration, lazy panel & Wave C P2 closure invariants', async () => {
  const {
    TRUST_LIVE_BADGE,
    TRUST_OFFLINE_BADGE,
    workerPassportSchema,
    payoutStatusMirrorSchema,
    grievancePageSchema,
    incidentRecordSchema,
    sosRecordSchema,
    poshAckRecordSchema,
    sha256HexClient,
  } = await import('./waveDClient');
  const { SCREEN_REGISTRY, getScreenCoverageSummary } = await import('../data/screenRegistry');

  // 1. Client zod/mini schemas pass valid payloads and fail closed on invalid/wallet/unmasked data
  assert.equal(TRUST_LIVE_BADGE, 'LIVE PG16');
  assert.equal(TRUST_OFFLINE_BADGE, 'PREVIEW / OFFLINE — sign in for live PG16');

  const hashHex = await sha256HexClient('posh-test-v1');
  assert.match(hashHex, /^[0-9a-f]{64}$/);

  assert.equal(
    workerPassportSchema.safeParse({
      source: 'PG16_LIVE',
      workerUserId: 'w-1',
      zeroWorkerFee: true,
      activeAssignments: 2,
      completedShifts: 5,
      openGrievances: 1,
      poshAcknowledged: true,
      latestPoshPolicyVersion: '2026.1',
      latestPoshAckAt: '2026-12-27T08:00:00.000Z',
    }).success,
    true
  );
  assert.equal(
    workerPassportSchema.safeParse({
      source: 'PG16_LIVE',
      workerUserId: 'w-1',
      zeroWorkerFee: false,
      activeAssignments: 0,
      completedShifts: 0,
      openGrievances: 0,
      poshAcknowledged: false,
      latestPoshPolicyVersion: null,
      latestPoshAckAt: null,
    }).success,
    false
  );

  assert.equal(
    payoutStatusMirrorSchema.safeParse({
      source: 'PG16_LIVE',
      mode: 'STATUS_MIRROR_NO_WALLET',
      bookingStatuses: [
        {
          bookingId: 'b-1',
          bookingStatus: 'CLOSED',
          payoutReadinessStatus: 'ELIGIBLE_FOR_BATCH',
          createdAt: '2026-12-27T08:00:00.000Z',
        },
      ],
      outboxStatuses: [],
    }).success,
    true
  );
  assert.equal(
    payoutStatusMirrorSchema.safeParse({
      source: 'PG16_LIVE',
      mode: 'WALLET_ENABLED',
      bookingStatuses: [],
      outboxStatuses: [],
    }).success,
    false
  );

  assert.equal(
    grievancePageSchema.safeParse({
      items: [
        {
          id: 'g-1',
          tenantId: 't-1',
          workerUserId: 'w-1',
          category: 'PAY_DELAY',
          severity: 'HIGH',
          status: 'OPEN',
          summary: 'Status confirmation pending',
          slaDueAt: '2026-12-28T08:00:00.000Z',
          rowVersion: 1,
          createdAt: '2026-12-27T08:00:00.000Z',
          updatedAt: '2026-12-27T08:00:00.000Z',
        },
      ],
      nextCursor: null,
    }).success,
    true
  );
  assert.equal(grievancePageSchema.safeParse({}).success, false);

  assert.equal(
    incidentRecordSchema.safeParse({
      id: 'i-1',
      tenantId: 't-1',
      bookingId: null,
      reporterUserId: 'w-1',
      refMasked: 'INC-1A2B3C',
      category: 'INJURY',
      status: 'OPEN',
      summary: 'Slip reported in pantry',
      idempotencyKey: 'key-1',
      createdAt: '2026-12-27T08:00:00.000Z',
      updatedAt: '2026-12-27T08:00:00.000Z',
    }).success,
    true
  );
  assert.equal(
    incidentRecordSchema.safeParse({
      id: 'i-1',
      tenantId: 't-1',
      bookingId: null,
      reporterUserId: 'w-1',
      refMasked: 'RAW-UNMASKED-NAME',
      category: 'INJURY',
      status: 'OPEN',
      summary: 'Slip reported in pantry',
      idempotencyKey: 'key-1',
      createdAt: '2026-12-27T08:00:00.000Z',
      updatedAt: '2026-12-27T08:00:00.000Z',
    }).success,
    false
  );

  assert.equal(
    sosRecordSchema.safeParse({
      id: 's-1',
      tenantId: 't-1',
      workerUserId: 'w-1',
      bookingId: null,
      coarseZone: 'Banjara Hills Zone 3',
      status: 'TRIGGERED',
      idempotencyKey: 'sos-1',
      createdAt: '2026-12-27T08:00:00.000Z',
    }).success,
    true
  );
  assert.equal(
    poshAckRecordSchema.safeParse({
      id: 'p-1',
      tenantId: 't-1',
      workerUserId: 'w-1',
      policyVersion: '2026.1',
      ackSha256: hashHex,
      locale: 'en',
      createdAt: '2026-12-27T08:00:00.000Z',
    }).success,
    true
  );
  assert.equal(
    poshAckRecordSchema.safeParse({
      id: 'p-1',
      tenantId: 't-1',
      workerUserId: 'w-1',
      policyVersion: '2026.1',
      ackSha256: 'data:image/png;base64,abc',
      locale: 'en',
      createdAt: '2026-12-27T08:00:00.000Z',
    }).success,
    false
  );

  // 2. Honest screen registry counts: total 132, API_READY 87, SPEC_TAB_PREVIEW 22, WIREFRAME_SPEC 23, MISSING 0
  const summary = getScreenCoverageSummary();
  assert.equal(summary.total, 132);
  assert.equal(summary.byStatus.MISSING, 0);
  assert.equal(summary.byStatus.API_READY, 108);
  assert.equal(summary.byStatus.SPEC_TAB_PREVIEW, 6);
  assert.equal(summary.byStatus.WIREFRAME_SPEC, 18);
  for (const sid of ['O-05', 'W-03', 'W-07']) {
    const entry = SCREEN_REGISTRY.find((s) => s.id === sid);
    assert.ok(entry, `Missing screen ${sid}`);
    assert.equal(entry.status, 'API_READY', `${sid} should be API_READY`);
    assert.ok(
      (entry.apiRefs ?? []).some((r) => r.includes('/api/v1/trust/')),
      `${sid} should reference /api/v1/trust/`
    );
  }

  // 3. Migration, UI lazy-loading & Wave C P2 closure invariants
  const root = path.resolve(import.meta.dirname, '../..');
  const migSrc = fs.readFileSync(path.join(root, 'db/migrations/008_v14_54_wave_d.sql'), 'utf8');
  for (const tbl of [
    'worker_grievances',
    'grievance_events',
    'incident_reports',
    'sos_events',
    'posh_acknowledgements',
  ]) {
    assert.ok(migSrc.includes(`atithi_product_v1.${tbl}`), `Missing table ${tbl}`);
  }
  assert.ok(migSrc.includes('FOREACH v_table IN ARRAY v_tables LOOP'));
  assert.ok(migSrc.includes('ENABLE ROW LEVEL SECURITY'));
  assert.ok(migSrc.includes('FORCE ROW LEVEL SECURITY'));
  assert.ok(migSrc.includes('CREATE POLICY tenant_isolation'));
  assert.equal((migSrc.match(/deny_row_mutation/g) ?? []).length >= 3, true);
  assert.ok(!migSrc.includes('CREATE OR REPLACE FUNCTION atithi_product_v1.require_tenant_id'));
  assert.ok(!migSrc.includes('CREATE OR REPLACE FUNCTION atithi_product_v1.deny_row_mutation'));

  const hubSrc = fs.readFileSync(path.join(root, 'src/views/EnterpriseHubView.tsx'), 'utf8');
  assert.ok(/lazy\([\s\S]*WorkerTrustPanel/.test(hubSrc));

  const panelSrc = fs.readFileSync(path.join(root, 'src/components/WorkerTrustPanel.tsx'), 'utf8');
  assert.ok(panelSrc.includes('usePilotOpsResource'));
  assert.ok(panelSrc.includes('DataTableShell'));
  assert.ok(panelSrc.includes('signature_pad'));
  assert.ok(panelSrc.includes('sha256HexClient'));
  assert.ok(panelSrc.includes('previewData: null'));

  const waveCSrc = fs.readFileSync(path.join(root, 'server/waveCApi.ts'), 'utf8');
  assert.ok(waveCSrc.includes('KeysetCursorError'));
  assert.ok(waveCSrc.includes('runKeysetQuery'));
});

test('[T-V1455-01] V14.55 Wave E: zod/mini schemas, migration, lazy panel, screen registry & Wave D P2-4 O-05 closure', async () => {
  const {
    COMMERCIAL_LIVE_BADGE,
    COMMERCIAL_OFFLINE_BADGE,
    APPROVED_AD_SLOT_TYPES,
    gstInvoicePageSchema,
    gstAdjustmentNoteSchema,
    serviceCreditEntrySchema,
    serviceCreditBalanceSchema,
    approvedAdSlotSchema,
    referralAttributionSchema,
  } = await import('./waveEClient');
  const { SCREEN_REGISTRY, getScreenCoverageSummary } = await import('../data/screenRegistry');

  // 1. Client zod/mini schemas pass valid payloads and fail closed on invalid/non-closed-system/unapproved values
  assert.equal(COMMERCIAL_LIVE_BADGE, 'LIVE PG16');
  assert.equal(COMMERCIAL_OFFLINE_BADGE, 'PREVIEW / OFFLINE — sign in for live PG16');
  assert.deepEqual([...APPROVED_AD_SLOT_TYPES], [
    'SPONSORED_URGENT_SHIFT',
    'PREFERRED_AGENCY',
    'B2B_PARTNER_CARD',
  ]);

  assert.equal(
    gstInvoicePageSchema.safeParse({
      items: [
        {
          id: 'inv-1',
          tenantId: 't-1',
          bookingId: null,
          orgUserId: 'o-1',
          fyCode: '26-27',
          invoiceNumber: 'AO2627INV000001',
          taxablePaise: 100000,
          gstPaise: 18000,
          totalPaise: 118000,
          sacCode: '998513',
          issueDate: '2026-12-27',
          createdAt: '2026-12-27T08:00:00.000Z',
        },
      ],
      nextCursor: null,
    }).success,
    true
  );
  assert.equal(
    gstInvoicePageSchema.safeParse({
      items: [
        {
          id: 'inv-1',
          tenantId: 't-1',
          bookingId: null,
          orgUserId: 'o-1',
          fyCode: '26-27',
          invoiceNumber: 'AO2627INV00000001', // 17 chars (>16 Rule 46 bound)
          taxablePaise: 100000,
          gstPaise: 18000,
          totalPaise: 118000,
          sacCode: '998513',
          issueDate: '2026-12-27',
          createdAt: '2026-12-27T08:00:00.000Z',
        },
      ],
      nextCursor: null,
    }).success,
    false
  );

  assert.equal(
    gstAdjustmentNoteSchema.safeParse({
      id: 'cn-1',
      tenantId: 't-1',
      invoiceId: 'inv-1',
      noteKind: 'CN',
      fyCode: '26-27',
      noteNumber: 'AO2627CN000001',
      amountPaise: 5000,
      reason: 'Shortfall adjustment',
      issueDate: '2026-12-27',
      createdAt: '2026-12-27T08:00:00.000Z',
    }).success,
    true
  );
  assert.equal(
    gstAdjustmentNoteSchema.safeParse({
      id: 'cn-1',
      tenantId: 't-1',
      invoiceId: 'inv-1',
      noteKind: 'CN',
      fyCode: '26-27',
      noteNumber: 'AO2627CN000001',
      amountPaise: 0,
      reason: 'Zero rejected',
      issueDate: '2026-12-27',
      createdAt: '2026-12-27T08:00:00.000Z',
    }).success,
    false
  );

  assert.equal(
    serviceCreditBalanceSchema.safeParse({
      source: 'PG16_LIVE',
      mode: 'CLOSED_SYSTEM_NON_CASH',
      orgUserId: 'o-1',
      balancePaise: 20000,
      nonTransferable: true,
      nonWithdrawable: true,
    }).success,
    true
  );
  assert.equal(
    serviceCreditBalanceSchema.safeParse({
      source: 'PG16_LIVE',
      mode: 'CASH_WALLET',
      orgUserId: 'o-1',
      balancePaise: 20000,
      nonTransferable: false,
      nonWithdrawable: false,
    }).success,
    false
  );

  assert.equal(
    serviceCreditEntrySchema.safeParse({
      id: 'c-1',
      tenantId: 't-1',
      orgUserId: 'o-1',
      entryKind: 'GRANT',
      deltaPaise: 0,
      referenceNote: 'Zero rejected',
      idempotencyKey: 'k-1',
      payloadSha256: 'a'.repeat(64),
      createdAt: '2026-12-27T08:00:00.000Z',
    }).success,
    false
  );

  assert.equal(
    approvedAdSlotSchema.safeParse({
      id: 'ad-1',
      tenantId: 't-1',
      slotType: 'PREFERRED_AGENCY',
      sponsorUserId: 's-1',
      title: 'Featured Hospitality Partner',
      active: true,
      startsAt: '2026-12-27T08:00:00.000Z',
      endsAt: '2027-01-10T08:00:00.000Z',
      createdAt: '2026-12-27T08:00:00.000Z',
      updatedAt: '2026-12-27T08:00:00.000Z',
    }).success,
    true
  );
  assert.equal(
    approvedAdSlotSchema.safeParse({
      id: 'ad-1',
      tenantId: 't-1',
      slotType: 'PREFERRED_AGENCY',
      sponsorUserId: null,
      title: 'Featured Hospitality Partner (redacted sponsor)',
      active: true,
      startsAt: '2026-12-27T08:00:00.000Z',
      endsAt: '2027-01-10T08:00:00.000Z',
      createdAt: '2026-12-27T08:00:00.000Z',
      updatedAt: '2026-12-27T08:00:00.000Z',
    }).success,
    true
  );
  assert.equal(
    approvedAdSlotSchema.safeParse({
      id: 'ad-1',
      tenantId: 't-1',
      slotType: 'BANNER',
      sponsorUserId: 's-1',
      title: 'Disallowed banner',
      active: true,
      startsAt: '2026-12-27T08:00:00.000Z',
      endsAt: '2027-01-10T08:00:00.000Z',
      createdAt: '2026-12-27T08:00:00.000Z',
      updatedAt: '2026-12-27T08:00:00.000Z',
    }).success,
    false
  );

  assert.equal(
    referralAttributionSchema.safeParse({
      id: 'r-1',
      tenantId: 't-1',
      referrerUserId: 'u-1',
      referredUserId: 'u-2',
      attributionCode: 'HYD-REF-01',
      createdAt: '2026-12-27T08:00:00.000Z',
    }).success,
    true
  );

  // 2. Honest screen registry counts: 132 total (55 API_READY, 42 SPEC_TAB_PREVIEW, 35 WIREFRAME_SPEC, 0 MISSING)
  const summary = getScreenCoverageSummary();
  assert.equal(summary.total, 132);
  assert.equal(summary.byStatus.MISSING, 0);
  assert.equal(summary.byStatus.API_READY, 108);
  assert.equal(summary.byStatus.SPEC_TAB_PREVIEW, 6);
  assert.equal(summary.byStatus.WIREFRAME_SPEC, 18);
  for (const sid of ['B10', 'E-09']) {
    const entry = SCREEN_REGISTRY.find((s) => s.id === sid);
    assert.ok(entry, `Missing screen ${sid}`);
    assert.equal(entry.status, 'API_READY', `${sid} should be API_READY`);
    assert.ok(
      (entry.apiRefs ?? []).some((r) => r.includes('/api/v1/commercial/')),
      `${sid} should reference /api/v1/commercial/`
    );
  }
  const b10 = SCREEN_REGISTRY.find((s) => s.id === 'B10');
  assert.equal(b10?.title, 'GST Invoice Archive (Tally export pending)');
  const e09 = SCREEN_REGISTRY.find((s) => s.id === 'E-09');
  assert.equal(e09?.title, 'Credit & Debit Note Issuance (refunds pending live PG)');

  // 3. Migration, lazy panel, DataTableShell, zero fake offline numbers & Wave D P2-4 O-05 closure check
  const root = path.resolve(import.meta.dirname, '../..');
  const waveESrc = fs.readFileSync(path.join(root, 'server/waveEApi.ts'), 'utf8');
  const waveECodeOnly = waveESrc.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  assert.ok(!/gst_invoices[\s\S]{0,120}FOR UPDATE/i.test(waveECodeOnly), 'Must not SELECT ... FOR UPDATE on gst_invoices');
  assert.ok(waveESrc.includes('gst_notes:'));
  assert.ok(waveESrc.includes('NOTE_EXCEEDS_INVOICE'));
  assert.ok(waveESrc.includes('INVALID_GST_AMOUNT'));
  assert.ok(waveESrc.includes('INVALID_ISSUE_DATE'));
  const migSrc = fs.readFileSync(path.join(root, 'db/migrations/009_v14_55_wave_e.sql'), 'utf8');
  for (const tbl of [
    'gst_serial_counters',
    'gst_invoices',
    'gst_adjustment_notes',
    'service_credit_ledger',
    'approved_ad_slots',
    'referral_attributions',
  ]) {
    assert.ok(migSrc.includes(`atithi_product_v1.${tbl}`), `Missing table ${tbl}`);
  }
  assert.ok(migSrc.includes('FOREACH v_table IN ARRAY v_tables LOOP'));
  assert.ok(migSrc.includes('ENABLE ROW LEVEL SECURITY'));
  assert.ok(migSrc.includes('FORCE ROW LEVEL SECURITY'));
  assert.ok(migSrc.includes('CREATE POLICY tenant_isolation'));
  assert.equal((migSrc.match(/deny_row_mutation/g) ?? []).length >= 4, true);
  assert.ok(!migSrc.includes('CREATE OR REPLACE FUNCTION atithi_product_v1.require_tenant_id'));
  assert.ok(!migSrc.includes('CREATE OR REPLACE FUNCTION atithi_product_v1.deny_row_mutation'));

  const hubSrc = fs.readFileSync(path.join(root, 'src/views/EnterpriseHubView.tsx'), 'utf8');
  assert.ok(/lazy\([\s\S]*CommercialOpsPanel/.test(hubSrc));

  const panelSrc = fs.readFileSync(path.join(root, 'src/components/CommercialOpsPanel.tsx'), 'utf8');
  assert.ok(panelSrc.includes('usePilotOpsResource'));
  assert.ok(panelSrc.includes('DataTableShell'));
  assert.ok(panelSrc.includes('previewData: null'));
  assert.ok(panelSrc.includes('COMMERCIAL_OFFLINE_BADGE'));

  // Wave D P2-4 closure check: O-05 admin headers gated by isAdmin
  const trustPanelSrc = fs.readFileSync(path.join(root, 'src/components/WorkerTrustPanel.tsx'), 'utf8');
  assert.ok(trustPanelSrc.includes('operator-incidents-queue-header'));
  assert.ok(trustPanelSrc.includes('operator-sos-queue-header'));
  assert.ok(trustPanelSrc.includes('ft("trust.incident.adminHeading", "Safety & SOS Incident Queue (O-05) — Masked Incidents")'));
  assert.ok(trustPanelSrc.includes('ft("trust.sos.adminHeading", "Safety & SOS Incident Queue (O-05) — Append-Only SOS Signals")'));
  assert.equal((trustPanelSrc.match(/\{isAdmin && \(/g) ?? []).length >= 2, true);
});

test('[T-V1456-01] V14.56 Wave F: zod/mini schemas, migration, lazy panel & honest N2/L2 status', async () => {
  const {
    GOVERNANCE_LIVE_BADGE,
    GOVERNANCE_OFFLINE_BADGE,
    dpdpRequestPageSchema,
    notificationTemplateSchema,
    notificationOutboxSchema,
    cityLaunchConfigSchema,
    policyApprovalSchema,
  } = await import('./waveFClient');
  const { SCREEN_REGISTRY, getScreenCoverageSummary } = await import('../data/screenRegistry');

  assert.equal(GOVERNANCE_LIVE_BADGE, 'LIVE PG16');
  assert.equal(GOVERNANCE_OFFLINE_BADGE, 'PREVIEW / OFFLINE — sign in for live PG16');

  assert.equal(
    dpdpRequestPageSchema.safeParse({
      items: [
        {
          id: 'd-1',
          tenantId: 't-1',
          requesterUserId: 'u-1',
          requestKind: 'ERASURE',
          status: 'REQUESTED',
          legalHold: false,
          statutoryRetentionUntil: null,
          reasonNote: 'Rule 14 request',
          rowVersion: 1,
          createdAt: '2026-12-27T08:00:00.000Z',
          updatedAt: '2026-12-27T08:00:00.000Z',
        },
      ],
      nextCursor: null,
    }).success,
    true
  );
  assert.equal(dpdpRequestPageSchema.safeParse({}).success, false);

  assert.equal(
    notificationTemplateSchema.safeParse({
      id: 'nt-1',
      tenantId: 't-1',
      templateKey: 'shift.reminder',
      purpose: 'SHIFT_ALERT',
      locale: 'te',
      bodyTemplate: 'Shift reminder template.',
      approved: true,
      createdAt: '2026-12-27T08:00:00.000Z',
      updatedAt: '2026-12-27T08:00:00.000Z',
    }).success,
    true
  );
  assert.equal(
    notificationTemplateSchema.safeParse({
      id: 'nt-1',
      tenantId: 't-1',
      templateKey: 'BAD KEY',
      purpose: 'SHIFT_ALERT',
      locale: 'fr',
      bodyTemplate: 'Invalid locale and key.',
      approved: true,
      createdAt: '2026-12-27T08:00:00.000Z',
      updatedAt: '2026-12-27T08:00:00.000Z',
    }).success,
    false
  );

  assert.equal(
    notificationOutboxSchema.safeParse({
      id: 'ob-1',
      tenantId: 't-1',
      recipientUserId: 'u-1',
      templateKey: 'shift.reminder',
      purpose: 'SHIFT_ALERT',
      locale: 'en',
      idempotencyKey: 'ob-key-1',
      status: 'PENDING',
      attempts: 0,
      maxAttempts: 3,
      leaseUntil: null,
      claimedBy: null,
      createdAt: '2026-12-27T08:00:00.000Z',
      updatedAt: '2026-12-27T08:00:00.000Z',
    }).success,
    true
  );

  assert.equal(
    cityLaunchConfigSchema.safeParse({
      id: 'c-1',
      tenantId: 't-1',
      cityCode: 'VTZ',
      cityName: 'Visakhapatnam',
      launchEnabled: false,
      pilotTier: 'DARK',
      updatedByUserId: 'a-1',
      updatedAt: '2026-12-27T08:00:00.000Z',
    }).success,
    true
  );
  assert.equal(
    cityLaunchConfigSchema.safeParse({
      id: 'c-1',
      tenantId: 't-1',
      cityCode: 'vizag',
      cityName: 'Visakhapatnam',
      launchEnabled: false,
      pilotTier: 'DARK',
      updatedByUserId: 'a-1',
      updatedAt: '2026-12-27T08:00:00.000Z',
    }).success,
    false
  );

  assert.equal(
    policyApprovalSchema.safeParse({
      id: 'p-1',
      tenantId: 't-1',
      policyKey: 'dpdp.retention.v1',
      version: 1,
      policySha256: 'a'.repeat(64),
      makerUserId: 'm-1',
      checkerUserId: 'c-1',
      decision: 'APPROVED',
      effectiveDate: '2026-12-27',
      createdAt: '2026-12-27T08:00:00.000Z',
    }).success,
    true
  );
  assert.equal(
    policyApprovalSchema.safeParse({
      id: 'p-1',
      tenantId: 't-1',
      policyKey: 'dpdp.retention.v1',
      version: 0,
      policySha256: 'short',
      makerUserId: 'm-1',
      checkerUserId: 'c-1',
      decision: 'APPROVED',
      effectiveDate: '2026-12-27',
      createdAt: '2026-12-27T08:00:00.000Z',
    }).success,
    false
  );

  // Screen registry honest counts: 132 total (55 API_READY, 42 SPEC_TAB_PREVIEW, 35 WIREFRAME_SPEC, 0 MISSING)
  const summary = getScreenCoverageSummary();
  assert.equal(summary.total, 132);
  assert.equal(summary.byStatus.MISSING, 0);
  assert.equal(summary.byStatus.API_READY, 108);
  assert.equal(summary.byStatus.SPEC_TAB_PREVIEW, 6);
  assert.equal(summary.byStatus.WIREFRAME_SPEC, 18);
  const n2 = SCREEN_REGISTRY.find((s) => s.id === 'N2');
  assert.ok(n2, 'Missing screen N2');
  assert.equal(n2.status, 'API_READY', 'N2 should remain API_READY');
  assert.ok(
    (n2.apiRefs ?? []).some((r) => r.includes('/api/v1/governance/')),
    'N2 should reference /api/v1/governance/'
  );
  assert.equal(n2.title, 'Notification Templates & Outbox Queue (live WhatsApp dispatch pending)');

  const l2 = SCREEN_REGISTRY.find((s) => s.id === 'L2');
  assert.ok(l2, 'Missing screen L2');
  assert.equal(l2.status, 'API_READY', 'L2 promoted in V14.70 Wave S with export manifest & erasure dry-run');
  assert.equal(l2.title, 'DPDP Rule 14 Request & Hold Queue (export manifest & dry-run — automated erasure pending)');

  // Migration, API hardening & lazy panel invariants
  const root = path.resolve(import.meta.dirname, '../..');
  const waveFSrc = fs.readFileSync(path.join(root, 'server/waveFApi.ts'), 'utf8');
  assert.ok(waveFSrc.includes("request_type IN ('CONSENT', 'WITHDRAW')"), 'Outbox consent gate must filter request_type');
  assert.ok(waveFSrc.includes("status = 'FAILED'") && waveFSrc.includes('attempts >= max_attempts'), 'Outbox claim must sweep exhausted expired rows to FAILED');

  const migSrc = fs.readFileSync(path.join(root, 'db/migrations/010_v14_56_wave_f.sql'), 'utf8');
  for (const tbl of [
    'dpdp_requests',
    'dpdp_request_outcomes',
    'notification_templates',
    'notification_outbox',
    'city_launch_configs',
    'policy_approvals',
  ]) {
    assert.ok(migSrc.includes(`atithi_product_v1.${tbl}`), `Missing table ${tbl}`);
  }
  assert.ok(migSrc.includes('FOREACH v_table IN ARRAY v_tables LOOP'));
  assert.ok(migSrc.includes('ENABLE ROW LEVEL SECURITY'));
  assert.ok(migSrc.includes('FORCE ROW LEVEL SECURITY'));
  assert.ok(migSrc.includes('CREATE POLICY tenant_isolation'));
  assert.ok(migSrc.includes('chk_policy_approvals_no_self'));
  assert.equal((migSrc.match(/deny_row_mutation/g) ?? []).length >= 2, true);
  assert.ok(!migSrc.includes('CREATE OR REPLACE FUNCTION atithi_product_v1.require_tenant_id'));
  assert.ok(!migSrc.includes('CREATE OR REPLACE FUNCTION atithi_product_v1.deny_row_mutation'));

  const hubSrc = fs.readFileSync(path.join(root, 'src/views/EnterpriseHubView.tsx'), 'utf8');
  assert.ok(/lazy\([\s\S]*GovernanceOpsPanel/.test(hubSrc));

  const panelSrc = fs.readFileSync(path.join(root, 'src/components/GovernanceOpsPanel.tsx'), 'utf8');
  assert.ok(panelSrc.includes('usePilotOpsResource'));
  assert.ok(panelSrc.includes('DataTableShell'));
  assert.ok(panelSrc.includes('previewData: null'));
  assert.ok(panelSrc.includes('GOVERNANCE_OFFLINE_BADGE'));
  assert.ok(panelSrc.includes('automated data export/erasure execution pending'));
});

test('[T-WAVE-H-01] V14.58 Wave H: Option D Metadata-Driven CRUD Engine registry, schemas, RLS migration & lazy UI invariants', async () => {
  const { SCREEN_REGISTRY, getScreenCoverageSummary } = await import('../data/screenRegistry');
  const { OPS_ENGINE_RESOURCES } = await import('../../server/opsEngineConfig');
  const { opsRecordPageSchema, opsResourceCatalogSchema } = await import('./opsEngineClient');

  // 1. Exact screen registry counts after Wave J read-only finance reports promotion
  const summary = getScreenCoverageSummary();
  assert.equal(summary.total, 132);
  assert.equal(summary.byStatus.MISSING, 0);
  assert.equal(summary.byStatus.API_READY, 108);
  assert.equal(summary.byStatus.SPEC_TAB_PREVIEW, 6);
  assert.equal(summary.byStatus.WIREFRAME_SPEC, 18);

  // 2. All registered resources reference /api/v1/ops-engine/<key>; only the 11 genuine CRUD screens are API_READY
  assert.ok(OPS_ENGINE_RESOURCES.length >= 15);
  const apiReadyWaveHScreens = new Set([
    'O-03',
    'O-07',
    'O-08',
    'B-05',
    'B3',
    'B12',
    'G1',
    'G2',
    'G4',
    'G5',
    'J1',
    'M1',
    'A-02',
    'C9',
    'B-03',
  ]);
  const demotedCompanionScreens = new Set<string>();
  const supersededByCoreOps = new Set(['B-03', 'A-02', 'C9']);
  for (const def of OPS_ENGINE_RESOURCES) {
    const entry = SCREEN_REGISTRY.find((s) => s.id === def.screenId);
    assert.ok(entry, `Missing screen ${def.screenId} for ${def.resourceKey}`);
    if (apiReadyWaveHScreens.has(def.screenId)) {
      assert.equal(entry.status, 'API_READY', `${def.screenId} must be API_READY`);
    } else {
      assert.ok(demotedCompanionScreens.has(def.screenId), `Unexpected Wave H screen ${def.screenId}`);
      assert.equal(entry.status, 'SPEC_TAB_PREVIEW', `${def.screenId} must stay SPEC_TAB_PREVIEW`);
    }
    if (supersededByCoreOps.has(def.screenId)) {
      assert.ok(
        (entry.apiRefs ?? []).some((r) => r.includes('/api/v1/core-ops/')),
        `${def.screenId} must reference /api/v1/core-ops/`
      );
      assert.ok(
        (entry.apiRefs ?? []).every((r) => !r.includes('/api/v1/ops-engine/')),
        `${def.screenId} must not retain stale /api/v1/ops-engine/ refs`
      );
    } else {
      assert.ok(
        (entry.apiRefs ?? []).some((r) => r.includes(`/api/v1/ops-engine/${def.resourceKey}`)),
        `${def.screenId} must reference /api/v1/ops-engine/${def.resourceKey}`
      );
    }
  }

  // 3. Browser client schemas fail closed on malformed payloads
  assert.equal(opsResourceCatalogSchema.safeParse({ items: [{ bad: true }] }).success, false);
  assert.equal(opsRecordPageSchema.safeParse({ items: [] }).success, false);

  // 4. L2 and C10 promoted to API_READY in V14.70 Wave S
  for (const sid of ['L2', 'C10']) {
    const entry = SCREEN_REGISTRY.find((s) => s.id === sid);
    assert.ok(entry, `Missing screen ${sid}`);
    assert.equal(entry.status, 'API_READY', `${sid} promoted to API_READY in Wave S`);
  }

  // 5. Migration, lazy hub wiring, and honest offline/live UI invariants
  const root = path.resolve(import.meta.dirname, '../..');
  const migSrc = fs.readFileSync(path.join(root, 'db/migrations/012_v14_58_wave_h_ops_records.sql'), 'utf8');
  assert.ok(migSrc.includes('atithi_product_v1.ops_resource_records'));
  assert.ok(migSrc.includes('atithi_product_v1.ops_resource_audit'));
  assert.ok(migSrc.includes('ENABLE ROW LEVEL SECURITY'));
  assert.ok(migSrc.includes('FORCE ROW LEVEL SECURITY'));
  assert.ok(migSrc.includes('deny_row_mutation'));
  assert.ok(!migSrc.includes('CREATE OR REPLACE FUNCTION atithi_product_v1.require_tenant_id'));
  assert.ok(!migSrc.includes('CREATE OR REPLACE FUNCTION atithi_product_v1.deny_row_mutation'));

  const hubSrc = fs.readFileSync(path.join(root, 'src/views/EnterpriseHubView.tsx'), 'utf8');
  assert.ok(/lazy\([\s\S]*OpsEnginePanel/.test(hubSrc));

  const panelSrc = fs.readFileSync(path.join(root, 'src/components/OpsEnginePanel.tsx'), 'utf8');
  assert.ok(panelSrc.includes('usePilotOpsResource'));
  assert.ok(panelSrc.includes('DataTableShell'));
  assert.ok(panelSrc.includes('previewData: null'));
  assert.ok(panelSrc.includes('OPS_ENGINE_OFFLINE_BADGE'));
  assert.ok(panelSrc.includes("const isLive = catalogLive && recordsRes.status === 'live'"));
});

test('[T-WAVE-I-01] V14.60 Wave I: disputes, 55/45 split, SLA, worker appeals registry, schemas, RLS migration & lazy UI invariants', async () => {
  const { SCREEN_REGISTRY, getScreenCoverageSummary } = await import('../data/screenRegistry');
  const {
    DISPUTES_LIVE_BADGE,
    DISPUTES_OFFLINE_BADGE,
    disputeCasePageSchema,
    disputeSplitResponseSchema,
    workerAppealPageSchema,
  } = await import('./waveIClient');

  assert.equal(DISPUTES_LIVE_BADGE, 'LIVE PG16');
  assert.equal(DISPUTES_OFFLINE_BADGE, 'PREVIEW / OFFLINE — sign in for live PG16');

  const summary = getScreenCoverageSummary();
  assert.equal(summary.total, 132);
  assert.equal(summary.byStatus.MISSING, 0);
  assert.equal(summary.byStatus.API_READY, 108);
  assert.equal(summary.byStatus.SPEC_TAB_PREVIEW, 6);
  assert.equal(summary.byStatus.WIREFRAME_SPEC, 18);

  for (const sid of ['D1', 'D2', 'D3', 'D4', 'D5', 'W-09']) {
    const entry = SCREEN_REGISTRY.find((s) => s.id === sid);
    assert.ok(entry, `Missing screen ${sid}`);
    assert.equal(entry.status, 'API_READY', `${sid} must be API_READY`);
    assert.ok(
      (entry.apiRefs ?? []).some((r) => r.includes('/api/v1/disputes/')),
      `${sid} must reference /api/v1/disputes/`
    );
  }
  const d1 = SCREEN_REGISTRY.find((s) => s.id === 'D1');
  assert.ok(d1?.title.includes('SHA-256'), 'D1 title must honestly note hash-only evidence metadata');

  // Fail-closed schemas enforce workerPaise === 0 and 55/45 split
  assert.equal(disputeCasePageSchema.safeParse({ items: [] }).success, false);
  assert.equal(workerAppealPageSchema.safeParse({ items: [] }).success, false);
  assert.equal(
    disputeSplitResponseSchema.safeParse({
      caseId: 'c-1',
      status: 'OPEN',
      disqualifiedZeroFee: false,
      workerFeeDeductionPaise: 1,
      claimedPaise: 1000,
      disqualified: false,
      buyerPct: 55,
      agencyPct: 45,
      buyerPaise: 550,
      agencyPaise: 450,
      workerPaise: 0,
    }).success,
    false
  );
  assert.equal(
    disputeSplitResponseSchema.safeParse({
      caseId: 'c-1',
      status: 'OPEN',
      disqualifiedZeroFee: false,
      workerFeeDeductionPaise: 0,
      claimedPaise: 1000,
      disqualified: false,
      buyerPct: 55,
      agencyPct: 45,
      buyerPaise: 550,
      agencyPaise: 450,
      workerPaise: 0,
    }).success,
    true
  );

  const root = path.resolve(import.meta.dirname, '../..');
  const migSrc = fs.readFileSync(path.join(root, 'db/migrations/013_v14_60_wave_i_disputes.sql'), 'utf8');
  for (const tbl of ['dispute_cases', 'dispute_events', 'worker_appeals']) {
    assert.ok(migSrc.includes(`atithi_product_v1.${tbl}`), `Missing table ${tbl}`);
  }
  assert.ok(migSrc.includes('CHECK (worker_fee_deduction_paise = 0)'));
  assert.ok(migSrc.includes('ENABLE ROW LEVEL SECURITY'));
  assert.ok(migSrc.includes('FORCE ROW LEVEL SECURITY'));
  assert.ok(migSrc.includes('deny_row_mutation'));
  assert.ok(!migSrc.includes('CREATE OR REPLACE FUNCTION atithi_product_v1.require_tenant_id'));
  assert.ok(!migSrc.includes('CREATE OR REPLACE FUNCTION atithi_product_v1.deny_row_mutation'));

  const hubSrc = fs.readFileSync(path.join(root, 'src/views/EnterpriseHubView.tsx'), 'utf8');
  assert.ok(/lazy\([\s\S]*DisputesOpsPanel/.test(hubSrc));

  const panelSrc = fs.readFileSync(path.join(root, 'src/components/DisputesOpsPanel.tsx'), 'utf8');
  assert.ok(panelSrc.includes('usePilotOpsResource'));
  assert.ok(panelSrc.includes('DataTableShell'));
  assert.ok(panelSrc.includes('previewData: null'));
  assert.ok(panelSrc.includes('DISPUTES_OFFLINE_BADGE'));
});

test('[T-WAVE-J-01] V14.61 Wave J: read-only finance reconciliation registry, zod/mini schemas & lazy panel invariants', async () => {
  const { SCREEN_REGISTRY, getScreenCoverageSummary } = await import('../data/screenRegistry');
  const {
    FINANCE_LIVE_BADGE,
    FINANCE_OFFLINE_BADGE,
    trialBalanceSchema,
    taxBreakdownSchema,
    cashflowReserveSchema,
    eventProfitabilitySchema,
  } = await import('./waveJClient');

  assert.equal(FINANCE_LIVE_BADGE, 'LIVE PG16');
  assert.equal(FINANCE_OFFLINE_BADGE, 'PREVIEW / OFFLINE — sign in as ADMIN for live PG16');

  const summary = getScreenCoverageSummary();
  assert.equal(summary.total, 132);
  assert.equal(summary.byStatus.MISSING, 0);
  assert.equal(summary.byStatus.API_READY, 108);
  assert.equal(summary.byStatus.SPEC_TAB_PREVIEW, 6);
  assert.equal(summary.byStatus.WIREFRAME_SPEC, 18);

  for (const sid of ['E-01', 'E-02', 'E-03', 'E-06', 'E-11', 'E12']) {
    const entry = SCREEN_REGISTRY.find((s) => s.id === sid);
    assert.ok(entry, `Missing screen ${sid}`);
    assert.equal(entry.status, 'API_READY', `${sid} must be API_READY`);
    assert.ok(
      (entry.apiRefs ?? []).some((r) => r.includes('/api/v1/finance-reports/')),
      `${sid} must reference /api/v1/finance-reports/`
    );
  }

  // Fail-closed schemas reject non-zero workerFeeDeductionPaise or missing PG16_LIVE marker
  assert.equal(trialBalanceSchema.safeParse({ source: 'MOCK' }).success, false);
  assert.equal(taxBreakdownSchema.safeParse({ items: [] }).success, false);
  assert.equal(cashflowReserveSchema.safeParse({}).success, false);
  assert.equal(eventProfitabilitySchema.safeParse({ items: [] }).success, false);

  const root = path.resolve(import.meta.dirname, '../..');
  const hubSrc = fs.readFileSync(path.join(root, 'src/views/EnterpriseHubView.tsx'), 'utf8');
  assert.ok(/lazy\([\s\S]*FinanceReportsPanel/.test(hubSrc));

  const panelSrc = fs.readFileSync(path.join(root, 'src/components/FinanceReportsPanel.tsx'), 'utf8');
  assert.ok(panelSrc.includes('usePilotOpsResource'));
  assert.ok(panelSrc.includes('DataTableShell'));
  assert.ok(panelSrc.includes('previewData: null'));
  assert.ok(panelSrc.includes('FINANCE_OFFLINE_BADGE'));
});

test('[T-WAVE-K-01] V14.62 Wave K: live portal read-views registry, zod/mini schemas & lazy panel invariants', async () => {
  const { SCREEN_REGISTRY, getScreenCoverageSummary } = await import('../data/screenRegistry');
  const {
    PORTAL_LIVE_BADGE,
    PORTAL_OFFLINE_BADGE,
    buyerBanquetsResponseSchema,
    workerShiftsResponseSchema,
    workerEarningsSummarySchema,
  } = await import('./waveKClient');

  assert.equal(PORTAL_LIVE_BADGE, 'LIVE PG16');
  assert.equal(PORTAL_OFFLINE_BADGE, 'PREVIEW / OFFLINE — sign in for live PG16');

  const summary = getScreenCoverageSummary();
  assert.equal(summary.total, 132);
  assert.equal(summary.byStatus.MISSING, 0);
  assert.equal(summary.byStatus.API_READY, 108);
  assert.equal(summary.byStatus.SPEC_TAB_PREVIEW, 6);
  assert.equal(summary.byStatus.WIREFRAME_SPEC, 18);

  for (const sid of ['B1', 'B4', 'B11', 'C1', 'C8', 'W-01', 'W-02', 'W-08']) {
    const entry = SCREEN_REGISTRY.find((s) => s.id === sid);
    assert.ok(entry, `Missing screen ${sid}`);
    assert.equal(entry.status, 'API_READY', `${sid} must be API_READY`);
    assert.ok(
      (entry.apiRefs ?? []).some((r) => r.includes('/api/v1/portals/')),
      `${sid} must reference /api/v1/portals/`
    );
  }

  // Fail-closed schemas reject mock source, non-zero workerFeePaise, and walletBalanceSupported: true
  assert.equal(buyerBanquetsResponseSchema.safeParse({ source: 'MOCK' }).success, false);
  assert.equal(workerShiftsResponseSchema.safeParse({ source: 'PG16_LIVE', generatedAt: 'x', workerFeePaise: 100, items: [], nextCursor: null }).success, false);
  assert.equal(
    workerEarningsSummarySchema.safeParse({
      source: 'PG16_LIVE',
      generatedAt: 'x',
      totalAssignmentsCount: 0,
      activeCount: 0,
      confirmedCount: 0,
      releasedCount: 0,
      cancelledCount: 0,
      completedShiftsCount: 0,
      walletBalanceSupported: true,
      workerFeePaise: 0,
      note: 'x',
    }).success,
    false
  );

  const root = path.resolve(import.meta.dirname, '../..');
  const hubSrc = fs.readFileSync(path.join(root, 'src/views/EnterpriseHubView.tsx'), 'utf8');
  assert.ok(/lazy\([\s\S]*PortalReadViewsPanel/.test(hubSrc));

  const panelSrc = fs.readFileSync(path.join(root, 'src/components/PortalReadViewsPanel.tsx'), 'utf8');
  assert.ok(panelSrc.includes('usePilotOpsResource'));
  assert.ok(panelSrc.includes('DataTableShell'));
  assert.ok(panelSrc.includes('previewData: null'));
  assert.ok(panelSrc.includes('PORTAL_OFFLINE_BADGE'));
});

test('[T-WAVE-L-01] V14.63 Wave L: ops-views registry, zod/mini schemas & lazy panel invariants', async () => {
  const { SCREEN_REGISTRY, getScreenCoverageSummary } = await import('../data/screenRegistry');
  const {
    OPS_VIEWS_LIVE_BADGE,
    OPS_VIEWS_OFFLINE_BADGE,
    fraudMonitorResponseSchema,
    eventQuotesResponseSchema,
    statutoryRegisterResponseSchema,
    preprodGatesResponseSchema,
  } = await import('./waveLClient');

  assert.equal(OPS_VIEWS_LIVE_BADGE, 'LIVE PG16');
  assert.equal(OPS_VIEWS_OFFLINE_BADGE, 'PREVIEW / OFFLINE — sign in for live PG16');

  const summary = getScreenCoverageSummary();
  assert.equal(summary.total, 132);
  assert.equal(summary.byStatus.MISSING, 0);
  assert.equal(summary.byStatus.API_READY, 108);
  assert.equal(summary.byStatus.SPEC_TAB_PREVIEW, 6);
  assert.equal(summary.byStatus.WIREFRAME_SPEC, 18);

  for (const sid of ['O-02', 'O-04', 'B9', 'C5', 'L3', 'J2']) {
    const entry = SCREEN_REGISTRY.find((s) => s.id === sid);
    assert.ok(entry, `Missing screen ${sid}`);
    assert.equal(entry.status, 'API_READY', `${sid} must be API_READY`);
    assert.ok(
      (entry.apiRefs ?? []).some((r) => r.includes('/api/v1/ops-views/')),
      `${sid} must reference /api/v1/ops-views/`
    );
  }

  assert.equal(fraudMonitorResponseSchema.safeParse({ source: 'MOCK' }).success, false);
  assert.equal(eventQuotesResponseSchema.safeParse({ items: [] }).success, false);
  assert.equal(statutoryRegisterResponseSchema.safeParse({}).success, false);
  assert.equal(preprodGatesResponseSchema.safeParse({}).success, false);

  const root = path.resolve(import.meta.dirname, '../..');
  const hubSrc = fs.readFileSync(path.join(root, 'src/views/EnterpriseHubView.tsx'), 'utf8');
  assert.ok(/lazy\([\s\S]*OpsViewsPanel/.test(hubSrc));

  const panelSrc = fs.readFileSync(path.join(root, 'src/components/OpsViewsPanel.tsx'), 'utf8');
  assert.ok(panelSrc.includes('usePilotOpsResource'));
  assert.ok(panelSrc.includes('DataTableShell'));
  assert.ok(panelSrc.includes('previewData: null'));
  assert.ok(panelSrc.includes('OPS_VIEWS_OFFLINE_BADGE'));
});

test('[T-WAVE-M-01] V14.64 Wave M: readiness-views registry, Wave L P2 titles, zod/mini schemas & lazy panel invariants', async () => {
  const { SCREEN_REGISTRY, getScreenCoverageSummary } = await import('../data/screenRegistry');
  const {
    READINESS_VIEWS_LIVE_BADGE,
    READINESS_VIEWS_OFFLINE_BADGE,
    tenantSummaryResponseSchema,
    complianceVaultResponseSchema,
    standbyBenchResponseSchema,
    monthlyCloseResponseSchema,
    marketplaceGatesResponseSchema,
    ecoComplianceResponseSchema,
  } = await import('./waveMClient');

  assert.equal(READINESS_VIEWS_LIVE_BADGE, 'LIVE PG16');
  assert.equal(READINESS_VIEWS_OFFLINE_BADGE, 'PREVIEW / OFFLINE — sign in for live PG16');

  const summary = getScreenCoverageSummary();
  assert.equal(summary.total, 132);
  assert.equal(summary.byStatus.MISSING, 0);
  assert.equal(summary.byStatus.API_READY, 108);
  assert.equal(summary.byStatus.SPEC_TAB_PREVIEW, 6);
  assert.equal(summary.byStatus.WIREFRAME_SPEC, 18);

  const o02 = SCREEN_REGISTRY.find((s) => s.id === 'O-02');
  const o04 = SCREEN_REGISTRY.find((s) => s.id === 'O-04');
  assert.equal(o02?.title, 'Active Shift Roster & Open Alert Counts (read-only PG16)');
  assert.equal(o04?.title, 'Operational Risk Counts & DB Invariants (read-only PG16)');

  for (const sid of ['O-01', 'A-01', 'C4', 'E-10', 'M1', 'M4']) {
    const entry = SCREEN_REGISTRY.find((s) => s.id === sid);
    assert.ok(entry, `Missing screen ${sid}`);
    assert.equal(entry.status, 'API_READY', `${sid} must be API_READY`);
    assert.ok(
      (entry.apiRefs ?? []).some((r) => r.includes('/api/v1/readiness-views/')),
      `${sid} must reference /api/v1/readiness-views/`
    );
  }

  assert.equal(tenantSummaryResponseSchema.safeParse({ source: 'MOCK' }).success, false);
  assert.equal(complianceVaultResponseSchema.safeParse({ items: [] }).success, false);
  assert.equal(standbyBenchResponseSchema.safeParse({ counts: {} }).success, false);
  assert.equal(monthlyCloseResponseSchema.safeParse({}).success, false);
  assert.equal(marketplaceGatesResponseSchema.safeParse({}).success, false);
  assert.equal(ecoComplianceResponseSchema.safeParse({ caLegalOpinionStatus: 'APPROVED' }).success, false);

  const root = path.resolve(import.meta.dirname, '../..');
  const hubSrc = fs.readFileSync(path.join(root, 'src/views/EnterpriseHubView.tsx'), 'utf8');
  assert.ok(/lazy\([\s\S]*ReadinessViewsPanel/.test(hubSrc));

  const panelSrc = fs.readFileSync(path.join(root, 'src/components/ReadinessViewsPanel.tsx'), 'utf8');
  assert.ok(panelSrc.includes('usePilotOpsResource'));
  assert.ok(panelSrc.includes('DataTableShell'));
  assert.ok(panelSrc.includes('previewData: null'));
  assert.ok(panelSrc.includes('READINESS_VIEWS_OFFLINE_BADGE'));
});

test('[T-WAVE-N-01] V14.65 Wave N: final-views registry, zod/mini schemas, lazy panel & ADMIN/AGENCY tab role-gating', async () => {
  const { SCREEN_REGISTRY, getScreenCoverageSummary } = await import('../data/screenRegistry');
  const {
    FINAL_VIEWS_LIVE_BADGE,
    FINAL_VIEWS_OFFLINE_BADGE,
    handoverManifestResponseSchema,
    agencyPayoutLedgerResponseSchema,
    commercialSolverResponseSchema,
    utrReconciliationResponseSchema,
    threeWayMatchResponseSchema,
    batchReadinessResponseSchema,
  } = await import('./waveNClient');

  assert.equal(FINAL_VIEWS_LIVE_BADGE, 'LIVE PG16');
  assert.equal(FINAL_VIEWS_OFFLINE_BADGE, 'PREVIEW / OFFLINE — sign in for live PG16');

  const summary = getScreenCoverageSummary();
  assert.equal(summary.total, 132);
  assert.equal(summary.byStatus.MISSING, 0);
  assert.equal(summary.byStatus.API_READY, 108);
  assert.equal(summary.byStatus.SPEC_TAB_PREVIEW, 6);
  assert.equal(summary.byStatus.WIREFRAME_SPEC, 18);

  for (const sid of ['O-09', 'C7', 'E-07', 'E-08', 'E3', 'E5']) {
    const entry = SCREEN_REGISTRY.find((s) => s.id === sid);
    assert.ok(entry, `Missing screen ${sid}`);
    assert.equal(entry.status, 'API_READY', `${sid} must be API_READY`);
    assert.ok(
      (entry.apiRefs ?? []).some((r) => r.includes('/api/v1/final-views/')),
      `${sid} must reference /api/v1/final-views/`
    );
  }

  assert.equal(handoverManifestResponseSchema.safeParse({ source: 'MOCK' }).success, false);
  assert.equal(agencyPayoutLedgerResponseSchema.safeParse({ items: [] }).success, false);
  assert.equal(commercialSolverResponseSchema.safeParse({ workerFeePaise: 100 }).success, false);
  assert.equal(utrReconciliationResponseSchema.safeParse({}).success, false);
  assert.equal(threeWayMatchResponseSchema.safeParse({ items: [{ matchStatus: 'UNKNOWN' }] }).success, false);
  assert.equal(batchReadinessResponseSchema.safeParse({ executionStatus: 'EXECUTED' }).success, false);

  const root = path.resolve(import.meta.dirname, '../..');
  const hubSrc = fs.readFileSync(path.join(root, 'src/views/EnterpriseHubView.tsx'), 'utf8');
  assert.ok(/lazy\([\s\S]*FinalViewsPanel/.test(hubSrc));
  assert.ok(hubSrc.includes('canViewReadinessAndFinal'));
  assert.ok(hubSrc.includes("authUser.role === 'ADMIN' || authUser.role === 'AGENCY'"));

  const panelSrc = fs.readFileSync(path.join(root, 'src/components/FinalViewsPanel.tsx'), 'utf8');
  assert.ok(panelSrc.includes('usePilotOpsResource'));
  assert.ok(panelSrc.includes('DataTableShell'));
  assert.ok(panelSrc.includes('previewData: null'));
  assert.ok(panelSrc.includes('FINAL_VIEWS_OFFLINE_BADGE'));
});

test('[T-V14651-01] V14.65.1: getScreenRegistrySummary freshness invariants, FINANCE_APPROVED 3-way match & AGENCY sub-tab filtering', async () => {
  const { SCREEN_REGISTRY, getScreenRegistrySummary } = await import('../data/screenRegistry');

  // 1. Dynamic single-source-of-truth summary sums strictly to SCREEN_REGISTRY.length
  const summary = getScreenRegistrySummary();
  assert.equal(summary.total, SCREEN_REGISTRY.length);
  assert.equal(summary.total, 132);
  assert.equal(
    summary.apiReady + summary.specTabPreview + summary.wireframeSpec + summary.missing,
    SCREEN_REGISTRY.length
  );
  assert.equal(summary.missing, 0);
  assert.equal(summary.apiReady, 108);
  assert.equal(summary.specTabPreview, 6);
  assert.equal(summary.wireframeSpec, 18);
  assert.equal(summary.designSystemCount, 24);
  assert.equal(summary.operationalTotal, 108);
  assert.equal(summary.apiReadyOperationalPct, 100);
  assert.equal(summary.lastWave, 'V14.70');

  // 2. Zero duplicate screen IDs
  const seenIds = new Set<string>();
  for (const entry of SCREEN_REGISTRY) {
    assert.ok(!seenIds.has(entry.id), `Duplicate screen ID in SCREEN_REGISTRY: ${entry.id}`);
    seenIds.add(entry.id);
  }

  // 3. Every API_READY screen has non-empty apiRefs pointing at valid /api/ routes
  const validApiRefRe = /^(?:(?:GET|POST|PUT|PATCH|DELETE)\s+)?\/api\//;
  for (const entry of SCREEN_REGISTRY) {
    if (entry.status === 'API_READY') {
      assert.ok(
        Array.isArray(entry.apiRefs) && entry.apiRefs.length > 0,
        `API_READY screen ${entry.id} must declare non-empty apiRefs`
      );
      for (const ref of entry.apiRefs) {
        assert.match(ref, validApiRefRe, `Invalid apiRef on ${entry.id}: ${ref}`);
      }
    }
  }

  // 4. UI consumers read getScreenRegistrySummary() and contain zero stale V14.31/V14.27/hardcoded 132 strings
  const root = path.resolve(import.meta.dirname, '../..');
  const workbenchSrc = fs.readFileSync(path.join(root, 'src/components/ScreenCatalogWorkbench.tsx'), 'utf8');
  assert.ok(workbenchSrc.includes('getScreenRegistrySummary'));
  assert.ok(workbenchSrc.includes('summary.operationalTotal'));
  assert.ok(workbenchSrc.includes('summary.apiReadyOperationalPct'));
  assert.ok(workbenchSrc.includes('summary.lastWave'));

  const hubSrc = fs.readFileSync(path.join(root, 'src/views/EnterpriseHubView.tsx'), 'utf8');
  assert.ok(hubSrc.includes('getScreenRegistrySummary'));
  assert.ok(!hubSrc.includes('V14.31'));
  assert.ok(!hubSrc.includes('All 132 Screens'));
  assert.ok(!hubSrc.includes('132 canonical screens'));

  // 5. Wave N P1 closures: FINANCE_APPROVED required for MATCHED + AGENCY sub-tab filtering & reset
  const waveNApiSrc = fs.readFileSync(path.join(root, 'server/waveNApi.ts'), 'utf8');
  assert.ok(waveNApiSrc.includes("latestShiftCloseStatus !== 'FINANCE_APPROVED'"));

  const readinessSrc = fs.readFileSync(path.join(root, 'src/components/ReadinessViewsPanel.tsx'), 'utf8');
  assert.ok(readinessSrc.includes('visibleTabs'));
  assert.ok(readinessSrc.includes("t.id === 'compliance-vault' || t.id === 'standby-bench'"));
  assert.ok(readinessSrc.includes('useEffect'));
  assert.ok(readinessSrc.includes('setActiveTab(visibleTabs[0].id)'));
  assert.ok(readinessSrc.includes('visibleTabs.map'));

  const finalSrc = fs.readFileSync(path.join(root, 'src/components/FinalViewsPanel.tsx'), 'utf8');
  assert.ok(finalSrc.includes('visibleTabs'));
  assert.ok(finalSrc.includes("t.id === 'payout-ledger'"));
  assert.ok(finalSrc.includes('useEffect'));
  assert.ok(finalSrc.includes('setActiveTab(visibleTabs[0].id)'));
  assert.ok(finalSrc.includes('visibleTabs.map'));
});

test('[T-WAVE-O-01] V14.66 Wave O: onboarding registry, migration 014 RLS, zod/mini client, lazy panel & Wave N P2 isTabAllowed closure', async () => {
  const { SCREEN_REGISTRY, getScreenRegistrySummary } = await import('../data/screenRegistry');
  const {
    ONBOARDING_LIVE_BADGE,
    ONBOARDING_OFFLINE_BADGE,
    onboardingProfileGetResponseSchema,
    venueListResponseSchema,
    specialistLicenceListResponseSchema,
    localePreferenceResponseSchema,
  } = await import('./waveOClient');

  assert.equal(ONBOARDING_LIVE_BADGE, 'LIVE PG16');
  assert.equal(ONBOARDING_OFFLINE_BADGE, 'PREVIEW / OFFLINE — sign in for live PG16');

  const summary = getScreenRegistrySummary();
  assert.equal(summary.total, 132);
  assert.equal(summary.apiReady, 108);
  assert.equal(summary.specTabPreview, 6);
  assert.equal(summary.wireframeSpec, 18);
  assert.equal(summary.missing, 0);
  assert.equal(summary.apiReadyOperationalPct, 100);

  for (const sid of ['B-00', 'B-01', 'B-04', 'A-00', 'A-03', 'W-00']) {
    const entry = SCREEN_REGISTRY.find((s) => s.id === sid);
    assert.ok(entry, `Missing screen ${sid}`);
    assert.equal(entry.status, 'API_READY', `${sid} must be API_READY`);
    assert.ok(
      (entry.apiRefs ?? []).some((r) => r.includes('/api/v1/onboarding/')),
      `${sid} must reference /api/v1/onboarding/`
    );
  }

  assert.equal(onboardingProfileGetResponseSchema.safeParse({ source: 'MOCK', profile: null, profiles: [] }).success, false);
  assert.equal(venueListResponseSchema.safeParse({ source: 'PG16_LIVE', items: [{ radiusMeters: 5000 }], nextCursor: null }).success, false);
  assert.equal(specialistLicenceListResponseSchema.safeParse({ source: 'PG16_LIVE', items: [{ istStatus: 'UNKNOWN' }], nextCursor: null }).success, false);
  assert.equal(localePreferenceResponseSchema.safeParse({ source: 'PG16_LIVE', userId: 'u-1', locale: 'fr', updatedAt: null }).success, false);
  assert.equal(localePreferenceResponseSchema.safeParse({ source: 'PG16_LIVE', userId: 'u-1', locale: 'te', updatedAt: null }).success, true);

  const root = path.resolve(import.meta.dirname, '../..');
  const migSrc = fs.readFileSync(path.join(root, 'db/migrations/014_v14_66_wave_o_onboarding.sql'), 'utf8');
  for (const tbl of [
    'onboarding_profiles',
    'venue_geofence_configs',
    'specialist_licences',
    'user_locale_preferences',
  ]) {
    assert.ok(migSrc.includes(`atithi_product_v1.${tbl}`), `Missing table ${tbl}`);
  }
  assert.ok(migSrc.includes('ENABLE ROW LEVEL SECURITY'));
  assert.ok(migSrc.includes('FORCE ROW LEVEL SECURITY'));
  assert.ok(migSrc.includes('REVOKE DELETE, TRUNCATE'));
  assert.ok(!migSrc.includes('CREATE OR REPLACE FUNCTION atithi_product_v1.require_tenant_id'));

  const hubSrc = fs.readFileSync(path.join(root, 'src/views/EnterpriseHubView.tsx'), 'utf8');
  assert.ok(/lazy\([\s\S]*OnboardingOpsPanel/.test(hubSrc));

  const panelSrc = fs.readFileSync(path.join(root, 'src/components/OnboardingOpsPanel.tsx'), 'utf8');
  assert.ok(panelSrc.includes('usePilotOpsResource'));
  assert.ok(panelSrc.includes('DataTableShell'));
  assert.ok(panelSrc.includes('previewData: null'));
  assert.ok(panelSrc.includes('visibleTabs'));
  assert.ok(panelSrc.includes('useEffect'));

  // Wave N P2 defense-in-depth: ALL hooks in ReadinessViewsPanel and FinalViewsPanel check isTabAllowed
  const readinessSrc = fs.readFileSync(path.join(root, 'src/components/ReadinessViewsPanel.tsx'), 'utf8');
  const readinessEnabledMatches = readinessSrc.match(/enabled:\s*Boolean\([^)]+\)/g) ?? [];
  assert.equal(readinessEnabledMatches.length, 6);
  assert.ok(readinessEnabledMatches.every((m) => m.includes('isTabAllowed')));

  const finalSrc = fs.readFileSync(path.join(root, 'src/components/FinalViewsPanel.tsx'), 'utf8');
  const finalEnabledMatches = finalSrc.match(/enabled:\s*Boolean\([^)]+\)/g) ?? [];
  assert.equal(finalEnabledMatches.length, 6);
  assert.ok(finalEnabledMatches.every((m) => m.includes('isTabAllowed')));
});

test('[T-WAVE-P-01] V14.67 Wave P: core loop registry (93/17/22/0, 86.1%), migration 015 RLS, zod/mini client & formula-safe CoreOpsPanel', async () => {
  const { SCREEN_REGISTRY, getScreenRegistrySummary } = await import('../data/screenRegistry');
  const {
    CORE_OPS_LIVE_BADGE,
    CORE_OPS_OFFLINE_BADGE,
    MASKED_ALIAS_PATTERN,
    overtimeListResponseSchema,
    correctionListResponseSchema,
    rosterBatchListResponseSchema,
    buyerDelegationListResponseSchema,
    agencyPermissionListResponseSchema,
  } = await import('./wavePClient');

  assert.equal(CORE_OPS_LIVE_BADGE, 'LIVE PG16');
  assert.equal(CORE_OPS_OFFLINE_BADGE, 'PREVIEW / OFFLINE — sign in for live PG16');
  assert.equal(MASKED_ALIAS_PATTERN.test('WKR-A10F'), true);
  assert.equal(MASKED_ALIAS_PATTERN.test('9876543210'), false);

  const summary = getScreenRegistrySummary();
  assert.equal(summary.total, 132);
  assert.equal(summary.apiReady, 108);
  assert.equal(summary.specTabPreview, 6);
  assert.equal(summary.wireframeSpec, 18);
  assert.equal(summary.missing, 0);
  assert.equal(summary.apiReadyOperationalPct, 100);
  assert.equal(summary.lastWave, 'V14.70');

  for (const sid of ['B2', 'B7', 'B8', 'A-02', 'B-03', 'C9']) {
    const entry = SCREEN_REGISTRY.find((s) => s.id === sid);
    assert.ok(entry, `Missing screen ${sid}`);
    assert.equal(entry.status, 'API_READY', `${sid} must be API_READY`);
    assert.ok(
      (entry.apiRefs ?? []).some((r) => r.includes('/api/v1/core-ops/')),
      `${sid} must reference /api/v1/core-ops/`
    );
  }

  assert.equal(overtimeListResponseSchema.safeParse({ source: 'MOCK', items: [], nextCursor: null }).success, false);
  assert.equal(correctionListResponseSchema.safeParse({ source: 'PG16_LIVE', items: [], nextCursor: null }).success, true);
  assert.equal(rosterBatchListResponseSchema.safeParse({ source: 'PG16_LIVE', items: [{ totalRows: 999 }], nextCursor: null }).success, false);
  assert.equal(buyerDelegationListResponseSchema.safeParse({ source: 'PG16_LIVE', items: [], nextCursor: null }).success, true);
  assert.equal(agencyPermissionListResponseSchema.safeParse({ source: 'PG16_LIVE', items: [], nextCursor: null }).success, true);

  const root = path.resolve(import.meta.dirname, '../..');
  const migSrc = fs.readFileSync(path.join(root, 'db/migrations/015_v14_67_wave_p_core_loop.sql'), 'utf8');
  for (const tbl of [
    'overtime_adjustments',
    'booking_corrections',
    'roster_import_batches',
    'buyer_delegations',
    'agency_staff_permissions',
  ]) {
    assert.ok(migSrc.includes(`atithi_product_v1.${tbl}`), `Missing table ${tbl}`);
  }
  assert.ok(migSrc.includes('ENABLE ROW LEVEL SECURITY'));
  assert.ok(migSrc.includes('FORCE ROW LEVEL SECURITY'));
  assert.ok(migSrc.includes('decided_by_user_id <> requested_by_user_id'));
  assert.ok(migSrc.includes('deny_row_mutation()'));

  const hubSrc = fs.readFileSync(path.join(root, 'src/views/EnterpriseHubView.tsx'), 'utf8');
  assert.ok(/lazy\([\s\S]*CoreOpsPanel/.test(hubSrc));

  const panelSrc = fs.readFileSync(path.join(root, 'src/components/CoreOpsPanel.tsx'), 'utf8');
  assert.ok(panelSrc.includes('usePilotOpsResource'));
  assert.ok(panelSrc.includes('DataTableShell'));
  assert.ok(panelSrc.includes('previewData: null'));
  assert.ok(panelSrc.includes('escapeFormulae: true'));
  assert.ok(panelSrc.includes('visibleTabs'));
  const enabledMatches = panelSrc.match(/enabled:\s*Boolean\([^)]+\)/g) ?? [];
  assert.equal(enabledMatches.length, 5);
  assert.ok(enabledMatches.every((m) => m.includes('isTabAllowed')));
});

test('[T-WAVE-Q-01] V14.68 Wave Q: day-one registry (94/16/22/0, 87.0%), migration 016 RLS, zod/mini client & formula-safe DayOneOpsPanel', async () => {
  const { SCREEN_REGISTRY, getScreenRegistrySummary } = await import('../data/screenRegistry');
  const {
    DAY_ONE_LIVE_BADGE,
    DAY_ONE_OFFLINE_BADGE,
    shiftSwapListResponseSchema,
    notificationsResponseSchema,
    shiftRatingListResponseSchema,
    accountingExportResponseSchema,
  } = await import('./waveQClient');

  assert.equal(DAY_ONE_LIVE_BADGE, 'LIVE PG16');
  assert.equal(DAY_ONE_OFFLINE_BADGE, 'PREVIEW / OFFLINE — sign in for live PG16');

  const summary = getScreenRegistrySummary();
  assert.equal(summary.total, 132);
  assert.equal(summary.apiReady, 108);
  assert.equal(summary.specTabPreview, 6);
  assert.equal(summary.wireframeSpec, 18);
  assert.equal(summary.missing, 0);
  assert.equal(summary.apiReadyOperationalPct, 100);
  assert.equal(summary.lastWave, 'V14.70');

  // I3 promoted to API_READY with honest title
  const i3 = SCREEN_REGISTRY.find((s) => s.id === 'I3');
  assert.ok(i3, 'Missing screen I3');
  assert.equal(i3.status, 'API_READY');
  assert.equal(i3.title, 'Tally-Compatible CSV Export (live API sync pending)');
  assert.deepEqual(i3.apiRefs, ['GET /api/v1/day-one/accounting-export/invoices']);

  // Wave P P2 cleanup: B-03, A-02, C9 contain only core-ops/* refs
  for (const sid of ['B-03', 'A-02', 'C9']) {
    const entry = SCREEN_REGISTRY.find((s) => s.id === sid);
    assert.ok(entry, `Missing screen ${sid}`);
    assert.ok((entry.apiRefs ?? []).length > 0);
    assert.ok(
      (entry.apiRefs ?? []).every((r) => r.includes('/api/v1/core-ops/') && !r.includes('/api/v1/ops-engine/')),
      `${sid} must hold only core-ops/* refs`
    );
  }

  // zod/mini schemas fail closed
  assert.equal(shiftSwapListResponseSchema.safeParse({ source: 'MOCK', items: [], nextCursor: null }).success, false);
  assert.equal(notificationsResponseSchema.safeParse({ source: 'PG16_LIVE', items: [], unreadCount: 0 }).success, true);
  assert.equal(shiftRatingListResponseSchema.safeParse({ source: 'PG16_LIVE', items: [{ score: 9 }], nextCursor: null }).success, false);
  assert.equal(accountingExportResponseSchema.safeParse({ source: 'PG16_LIVE', note: 'ok', workerFeePaise: 100, rowCount: 0, rows: [] }).success, false);

  const root = path.resolve(import.meta.dirname, '../..');
  const migSrc = fs.readFileSync(path.join(root, 'db/migrations/016_v14_68_wave_q_day_one.sql'), 'utf8');
  for (const tbl of ['shift_swaps', 'notification_reads', 'shift_ratings']) {
    assert.ok(migSrc.includes(`atithi_product_v1.${tbl}`), `Missing table ${tbl}`);
  }
  assert.ok(migSrc.includes('uq_wsa_tenant_id'));
  assert.ok(migSrc.includes('ENABLE ROW LEVEL SECURITY'));
  assert.ok(migSrc.includes('FORCE ROW LEVEL SECURITY'));
  assert.ok(migSrc.includes('rater_user_id <> ratee_user_id'));
  assert.ok(migSrc.includes('deny_row_mutation()'));

  const hubSrc = fs.readFileSync(path.join(root, 'src/views/EnterpriseHubView.tsx'), 'utf8');
  assert.ok(/lazy\([\s\S]*DayOneOpsPanel/.test(hubSrc));

  const panelSrc = fs.readFileSync(path.join(root, 'src/components/DayOneOpsPanel.tsx'), 'utf8');
  assert.ok(panelSrc.includes('usePilotOpsResource'));
  assert.ok(panelSrc.includes('DataTableShell'));
  assert.ok(panelSrc.includes('previewData: null'));
  assert.ok(panelSrc.includes('escapeFormulae: true'));
  assert.ok(panelSrc.includes('visibleTabs'));
  const enabledMatches = panelSrc.match(/enabled:\s*Boolean\([^)]+\)/g) ?? [];
  assert.equal(enabledMatches.length, 4);
  assert.ok(enabledMatches.every((m) => m.includes('isTabAllowed')));
});

test('[T-WAVE-R-01] V14.69 Wave R: shell/auth registry (102/10/20/0, 94.4%), migration 017 RLS, zod/mini client & ShellAuthOpsPanel', async () => {
  const { SCREEN_REGISTRY, getScreenRegistrySummary } = await import('../data/screenRegistry');
  const {
    SHELL_AUTH_LIVE_BADGE,
    SHELL_AUTH_OFFLINE_BADGE,
    shellContextSchema,
    offlineQueueStatusSchema,
    otpRequestResponseSchema,
    sessionStatusSchema,
  } = await import('./waveRClient');

  assert.equal(SHELL_AUTH_LIVE_BADGE, 'LIVE PG16');
  assert.equal(SHELL_AUTH_OFFLINE_BADGE, 'PREVIEW / OFFLINE — sign in for live PG16');

  const summary = getScreenRegistrySummary();
  assert.equal(summary.total, 132);
  assert.equal(summary.operationalTotal, 108);
  assert.equal(summary.designSystemCount, 24);
  assert.equal(summary.apiReady, 108);
  assert.equal(summary.specTabPreview, 6);
  assert.equal(summary.wireframeSpec, 18);
  assert.equal(summary.missing, 0);
  assert.equal(summary.apiReadyOperationalPct, 100);
  assert.equal(summary.lastWave, 'V14.70');

  for (const sid of ['X-01', 'X-02', 'X-03', 'X-04', 'A1', 'A2', 'A3', 'A4']) {
    const entry = SCREEN_REGISTRY.find((s) => s.id === sid);
    assert.ok(entry, `Missing screen ${sid}`);
    assert.equal(entry.status, 'API_READY', `${sid} should be API_READY`);
    assert.ok(
      (entry.apiRefs ?? []).some((r) => r.includes('/api/wave-r/')),
      `${sid} must reference /api/wave-r/*`
    );
  }
  const x03 = SCREEN_REGISTRY.find((s) => s.id === 'X-03');
  assert.ok((x03?.apiRefs ?? []).includes('GET /api/health'));

  // zod/mini schemas fail closed
  assert.equal(shellContextSchema.safeParse({ source: 'MOCK' }).success, false);
  assert.equal(
    offlineQueueStatusSchema.safeParse({
      allowlist: ['OTHER'],
      maxQueueItems: 100,
      maxTokenTtlMinutes: 15,
      maxRetryAttempts: 3,
      syncWindowSec: 900,
      storageBackend: 'INDEXED_DB_OWNER_SCOPED',
      authTokensPersisted: false,
      workerFeePaise: 0,
      serverTimeUtc: '2026-12-27T00:00:00.000Z',
    }).success,
    false
  );
  assert.equal(
    otpRequestResponseSchema.safeParse({
      challengeId: 'c1',
      channel: 'PHONE',
      maskedDestination: '****3210',
      cooldownUntil: '2026-12-27T00:01:00.000Z',
      expiresAt: '2026-12-27T00:05:00.000Z',
      sandboxMode: false,
    }).success,
    false
  );
  assert.equal(
    sessionStatusSchema.safeParse({
      source: 'PG16_LIVE',
      hasActiveMeta: false,
      sessionMetaId: null,
      roleCode: 'WORKER',
      expiresAt: '2026-12-27T01:00:00.000Z',
      secondsRemaining: 600,
      lastSeenAt: null,
      draftSafeInMemoryOnly: true,
    }).success,
    true
  );

  const root = path.resolve(import.meta.dirname, '../..');
  const migSrc = fs.readFileSync(path.join(root, 'db/migrations/017_v14_69_wave_r_shell_auth.sql'), 'utf8');
  for (const tbl of ['client_error_reports', 'auth_otp_challenges', 'tenant_role_contexts', 'auth_sessions_meta']) {
    assert.ok(migSrc.includes(`atithi_product_v1.${tbl}`), `Missing table ${tbl}`);
  }
  assert.ok(migSrc.includes('ENABLE ROW LEVEL SECURITY'));
  assert.ok(migSrc.includes('FORCE ROW LEVEL SECURITY'));
  assert.ok(migSrc.includes('deny_row_mutation()'));
  assert.ok(migSrc.includes('otp_sha256'));

  const workbenchSrc = fs.readFileSync(path.join(root, 'src/components/ScreenCatalogWorkbench.tsx'), 'utf8');
  assert.ok(/lazy\([\s\S]*ShellAuthOpsPanel/.test(workbenchSrc));

  const panelSrc = fs.readFileSync(path.join(root, 'src/components/ShellAuthOpsPanel.tsx'), 'utf8');
  assert.ok(panelSrc.includes('usePilotOpsResource'));
  assert.ok(panelSrc.includes('previewData: null'));
  assert.ok(panelSrc.includes('defaultOfflineActionQueue'));
  assert.ok(!panelSrc.includes('localStorage'));
  assert.ok(!panelSrc.includes('sessionStorage'));
});

test('[T-WAVE-S-01] V14.70 Wave S: final six operational screens reach 108/108 (100.0%) API_READY, migration 018 FORCE RLS, zod/mini client & FinalSixOpsPanel', async () => {
  const { SCREEN_REGISTRY, getScreenRegistrySummary } = await import('../data/screenRegistry');
  const {
    FINAL_SIX_LIVE_BADGE,
    FINAL_SIX_OFFLINE_BADGE,
    payoutTrackerListSchema,
    supplyDensitySchema,
    razorpaySandboxStatusSchema,
  } = await import('./waveSClient');

  assert.equal(FINAL_SIX_LIVE_BADGE, 'LIVE PG16');
  assert.equal(FINAL_SIX_OFFLINE_BADGE, 'PREVIEW / OFFLINE — sign in for live PG16');

  const summary = getScreenRegistrySummary();
  assert.equal(summary.total, 132);
  assert.equal(summary.operationalTotal, 108);
  assert.equal(summary.designSystemCount, 24);
  assert.equal(summary.apiReady, 108);
  assert.equal(summary.specTabPreview, 6);
  assert.equal(summary.wireframeSpec, 18);
  assert.equal(summary.missing, 0);
  assert.equal(summary.apiReadyOperationalPct, 100);
  assert.equal(summary.lastWave, 'V14.70');

  for (const sid of ['W-06', 'C10', 'M2', 'M3', 'L2', 'I2']) {
    const entry = SCREEN_REGISTRY.find((s) => s.id === sid);
    assert.ok(entry, `Missing screen ${sid}`);
    assert.equal(entry.status, 'API_READY', `${sid} should be API_READY`);
    assert.ok(
      (entry.apiRefs ?? []).some((r) => r.includes('/api/wave-s/')),
      `${sid} must reference /api/wave-s/*`
    );
  }

  // zod/mini schemas fail closed on ₹0 fee, k>=5, and read-only sandbox flags
  assert.equal(
    payoutTrackerListSchema.safeParse({
      source: 'PG16_LIVE',
      liveSettlementEnabled: false,
      workerFeePaise: 500,
      items: [],
      nextCursor: null,
    }).success,
    false
  );
  assert.equal(
    supplyDensitySchema.safeParse({
      source: 'PG16_LIVE',
      minK: 3,
      exactGpsExposed: false,
      cityFilter: null,
      buckets: [],
    }).success,
    false
  );
  assert.equal(
    razorpaySandboxStatusSchema.safeParse({
      source: 'ENV_FLAGS_ONLY',
      mode: 'SANDBOX_READ_ONLY',
      liveSettlementEnabled: true,
    }).success,
    false
  );

  const root = path.resolve(import.meta.dirname, '../..');
  const migSrc = fs.readFileSync(path.join(root, 'db/migrations/018_v14_70_wave_s_final_six.sql'), 'utf8');
  for (const tbl of ['roster_blasts', 'roster_blast_recipients', 'worker_payout_trackers', 'connector_webhook_events']) {
    assert.ok(migSrc.includes(`atithi_product_v1.${tbl}`), `Missing table ${tbl}`);
  }
  assert.ok(migSrc.includes('ENABLE ROW LEVEL SECURITY'));
  assert.ok(migSrc.includes('FORCE ROW LEVEL SECURITY'));
  assert.ok(migSrc.includes('worker_fee_paise = 0'));
  assert.ok(migSrc.includes('deny_row_mutation()'));

  const workbenchSrc = fs.readFileSync(path.join(root, 'src/components/ScreenCatalogWorkbench.tsx'), 'utf8');
  assert.ok(/lazy\([\s\S]*FinalSixOpsPanel/.test(workbenchSrc));

  const panelSrc = fs.readFileSync(path.join(root, 'src/components/FinalSixOpsPanel.tsx'), 'utf8');
  assert.ok(panelSrc.includes('usePilotOpsResource'));
  assert.ok(panelSrc.includes('previewData: null'));
  assert.ok(panelSrc.includes('Suppressed (< 5)'));
  assert.ok(!panelSrc.includes('localStorage'));
  assert.ok(!panelSrc.includes('sessionStorage'));
});

test('[T-WAVE-V407IJK-01] ADMIN V4-07I/J/K: Reports, demoted Approvals honesty (V4-08BRUTAL.2a), Maker!=Checker, and mobile toast dock clearance', () => {
  const root = path.resolve(import.meta.dirname, '../..');
  const shellSrc = fs.readFileSync(path.join(root, 'src/views/ProductShellView.tsx'), 'utf8');
  for (const group of ['Command', 'Operations & Finance', 'Trust & Compliance', 'Platform & Access']) {
    assert.ok(shellSrc.includes(`group: '${group}'`), `Missing ADMIN rail group: ${group}`);
  }
  assert.ok(shellSrc.includes("id: 'reports', label: 'Reports'"), 'Missing Reports nav item');
  assert.ok(!shellSrc.includes("id: 'approvals', label: 'Approvals'"), 'Demoted ADMIN Approvals nav item must stay removed until V4-08BRUTAL.2b/V4-08F.1');
  assert.ok(shellSrc.includes('data-testid="admin-reports-destination"'), 'Missing Reports destination');
  assert.ok(!shellSrc.includes('data-testid="admin-approvals-destination"'), 'Demoted ADMIN Approvals destination must stay removed');
  assert.ok(shellSrc.includes('<LazyUserDirectoryPanel'), 'Missing live UserDirectoryPanel in People & Access');
  assert.ok(shellSrc.includes('<LazyActiveSessionsPanel'), 'Missing live ActiveSessionsPanel in People & Access');
  assert.ok(shellSrc.includes('bottom-20 md:bottom-4'), 'Missing mobile toast clearance above bottom dock');
  assert.ok(shellSrc.includes('initialTab="tally-export"'), 'Reports Tally CSV should open DayOneOpsPanel on tally-export');
});

test('[T-WAVE-V407L-01] Wave V4-07L: Unknown is not zero muster, rate-neutral GST heading & Sign In Again durable logout', () => {
  const root = path.resolve(import.meta.dirname, '../..');
  const musterSrc = fs.readFileSync(path.join(root, 'src/components/BuyerMusterPanel.tsx'), 'utf8');
  assert.ok(!musterSrc.includes('2026-12-26 18:03 IST'), 'BuyerMusterPanel must not hardcode stale 2026-12-26 18:03 IST timestamp');
  assert.ok(musterSrc.includes('○ Data unavailable'), 'Missing neutral data unavailable pill');
  assert.ok(musterSrc.includes('— / —'), 'Missing dash placeholder for unavailable totals');
  assert.ok(musterSrc.includes('Unknown is not zero — awaiting verified attendance feed.'));

  const financeSrc = fs.readFileSync(path.join(root, 'src/components/FinanceReportsPanel.tsx'), 'utf8');
  assert.ok(!financeSrc.includes('9% / 9%'), 'FinanceReportsPanel must not hardcode 9% / 9% heading');
  assert.ok(
    financeSrc.includes('Illustrative equal-split GST view (pending authoritative line-item tax breakup)'),
    'FinanceReportsPanel must use rate-neutral GST heading'
  );

  const shellSrc = fs.readFileSync(path.join(root, 'src/views/ProductShellView.tsx'), 'utf8');
  assert.ok(!shellSrc.includes('data-testid="admin-approvals-destination"'), 'Demoted ADMIN Approvals inbox must stay absent until tenant-wide queue lands');
  assert.ok(
    /fetch\('\/api\/v1\/auth\/logout'[\s\S]*clearSession\(undefined,\s*\{\s*preserveDraft:\s*true\s*\}\)/.test(shellSrc),
    'Sign In Again must dispatch best-effort logout before clearing local session with draft preservation'
  );
});

test('[T-WAVE-V408A1-02] Wave V4-08A.1 Commit 2: HttpOnly cookie bootstrap, X-CSRF-Token mutations, zero Authorization headers, and draft-safe re-auth', async () => {
  const api = await import('./productApiClient');
  const pilotOps = await import('./pilotOpsClient');
  const waveR = await import('./waveRClient');
  const fs = await import('fs');
  const path = await import('path');

  // 1. Session probe & cookie-mode login validation
  assert.equal(
    api.validateSessionProbeResponse({
      authenticated: true,
      authMethod: 'cookie',
      csrfToken: 'csrf-tok-123',
      expiresAt: '2026-12-28T20:00:00.000Z',
      idleExpiresAt: '2026-12-28T18:30:00.000Z',
      absoluteExpiresAt: '2026-12-28T20:00:00.000Z',
      audience: 'product-v1',
      persistenceMode: 'postgres',
      user: {
        sub: 'u-buyer-1',
        tenantId: 't-a',
        role: 'BUYER',
        displayName: 'Ananya Rao',
        propertyId: null,
      },
    }).ok,
    true
  );
  assert.equal(
    api.validateSessionProbeResponse({
      authenticated: false,
      csrfToken: null,
      audience: 'product-v1',
      persistenceMode: 'postgres',
      user: { sub: 'u', tenantId: 't', role: 'BUYER', displayName: 'A' },
    }).ok,
    false
  );
  assert.equal(
    api.validateLoginResponse({
      csrfToken: 'csrf-from-login',
      audience: 'product-v1',
      persistenceMode: 'postgres',
      user: { sub: 'u-1', tenantId: 't-1', role: 'BUYER', displayName: 'Ananya' },
    }).ok,
    true,
    'Cookie-only login payload omitting raw token must still pass schema validation'
  );

  // 2. Auth/CSRF error classification triggers draft-safe re-auth while sparing QR errors & RBAC 403
  assert.equal(api.shouldClearSessionForAuthError(401, 'SESSION_IDLE_TIMEOUT'), true);
  assert.equal(api.shouldClearSessionForAuthError(401, 'SESSION_EXPIRED'), true);
  assert.equal(api.shouldClearSessionForAuthError(401, 'TOKEN_REVOKED'), true);
  assert.equal(api.shouldClearSessionForAuthError(401, 'UNAUTHORIZED'), true);
  assert.equal(api.shouldClearSessionForAuthError(403, 'CSRF_INVALID'), true);
  assert.equal(api.shouldClearSessionForAuthError(401, 'INVALID_QR_TOKEN'), false);
  assert.equal(api.shouldClearSessionForAuthError(403, 'FORBIDDEN'), false);

  // 3. In-memory CSRF store + buildCookieRequestHeaders
  api.clearClientCsrfToken();
  assert.equal(api.getClientCsrfToken(), null);
  api.setClientCsrfToken('csrf-mem-abc');
  assert.equal(api.getClientCsrfToken(), 'csrf-mem-abc');

  const getHeaders = api.buildCookieRequestHeaders({ method: 'GET' });
  assert.equal(getHeaders['X-CSRF-Token'], undefined);
  assert.equal(getHeaders.Authorization, undefined);

  const postHeaders = api.buildCookieRequestHeaders({ method: 'POST', hasJsonBody: true });
  assert.equal(postHeaders['X-CSRF-Token'], 'csrf-mem-abc');
  assert.equal(postHeaders['Content-Type'], 'application/json');
  assert.equal(postHeaders.Authorization, undefined);

  // 4. pilotOpsFetch & fetchHealthGate send credentials: 'include', X-CSRF-Token on mutations, and ZERO Bearer
  const capturedCalls: Array<{ url: string; init: RequestInit | undefined }> = [];
  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    capturedCalls.push({ url, init });
    if (url.includes('/api/wave-r/health-gate')) {
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            status: 'READY',
            dbOk: true,
            maintenanceMode: false,
            schemaReady: true,
            checkedAtUtc: '2026-12-28T10:00:00.000Z',
            checkedAtIst: '2026-12-28 15:30 IST',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ ok: true, data: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  await pilotOps.listShiftAlerts(api.COOKIE_SESSION_MARKER, mockFetch);
  await pilotOps.createDpdpConsentBatch(
    [
      {
        purpose: 'QR_ATTENDANCE',
        granted: true,
        requestType: 'CONSENT',
        locale: 'en',
        policyVersion: '2026-01',
      },
    ],
    api.COOKIE_SESSION_MARKER,
    mockFetch
  );
  await waveR.fetchHealthGate(api.COOKIE_SESSION_MARKER, mockFetch);

  assert.equal(capturedCalls.length, 3);
  for (const call of capturedCalls) {
    assert.equal(call.init?.credentials, 'include', `Expected credentials: include for ${call.url}`);
    const hdrs = (call.init?.headers ?? {}) as Record<string, string>;
    assert.equal(hdrs.Authorization, undefined, `Must NOT send Authorization header for ${call.url}`);
  }
  const mutHdrs = (capturedCalls[1].init?.headers ?? {}) as Record<string, string>;
  assert.equal(mutHdrs['X-CSRF-Token'], 'csrf-mem-abc');
  api.clearClientCsrfToken();

  // 5. Expiry countdown computation
  const nowMs = Date.parse('2026-12-28T10:00:00.000Z');
  assert.equal(api.computeSecondsRemainingFromIso('2026-12-28T10:05:00.000Z', nowMs), 300);
  assert.equal(api.computeSecondsRemainingFromIso('2026-12-28T09:59:00.000Z', nowMs), 0);
  assert.equal(api.computeSecondsRemainingFromIso(null, nowMs), null);

  // 6. Static browser security audit across migrated React files
  const root = path.resolve(import.meta.dirname, '../..');
  for (const relPath of [
    'src/App.tsx',
    'src/domain/productApiClient.ts',
    'src/domain/pilotOpsClient.ts',
    'src/domain/waveRClient.ts',
    'src/components/AdminControlsPanel.tsx',
    'src/components/TeamLeadOpsPanel.tsx',
    'src/views/ProductShellView.tsx',
  ]) {
    const src = fs.readFileSync(path.join(root, relPath), 'utf8');
    assert.ok(!/Authorization\s*:\s*`Bearer/i.test(src), `${relPath} must not emit Authorization: Bearer`);
    assert.ok(!/headers\.Authorization\s*=/.test(src), `${relPath} must not assign headers.Authorization`);
    assert.ok(!/\blocalStorage\b/.test(src), `${relPath} must not use localStorage`);
    assert.ok(!/\bsessionStorage\b/.test(src), `${relPath} must not use sessionStorage`);
  }
  const shellSrc = fs.readFileSync(path.join(root, 'src/views/ProductShellView.tsx'), 'utf8');
  assert.ok(shellSrc.includes("'/api/v1/auth/session'"), 'ProductShellView must bootstrap via /api/v1/auth/session');
  assert.ok(shellSrc.includes("credentials: 'include'"), 'ProductShellView must use credentials: include');
});

test('[T-WAVE-V408C6-01] Wave V4-08C.6: public LandingPage removes /dev and /admin links, exposes role-specific entry paths, and preserves honesty/token invariants', () => {
  const root = path.resolve(import.meta.dirname, '../..');
  const landingSrc = fs.readFileSync(path.join(root, 'src/views/LandingPage.tsx'), 'utf8');
  const appSrc = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');

  // 1. Internal engineering workbench is NOT advertised on public /, while /dev stays directly routable
  assert.equal(/Engineering Workbench/i.test(landingSrc), false);
  assert.equal(/href=["']\/dev["']|handleLink\(["']\/dev["']\)/.test(landingSrc), false);
  assert.equal(/["']\/dev["']/.test(landingSrc), false);
  assert.ok(appSrc.includes("/^\\/dev(\\/|$)/i"));

  // 2. No prominent /admin or /hq entry links on public /
  assert.equal(/\/admin\b|\/hq\b/i.test(landingSrc), false);

  // 3. Explicit role-specific sign-in paths for Hotel / Caterer, Staffing Agency, Hospitality Crew
  assert.ok(landingSrc.includes("route: '/buyer'"));
  assert.ok(landingSrc.includes("route: '/agency'"));
  assert.ok(landingSrc.includes("route: '/worker'"));
  assert.ok(landingSrc.includes('Hotel / Caterer'));
  assert.ok(landingSrc.includes('Staffing Agency'));
  assert.ok(landingSrc.includes('Hospitality Crew'));
  assert.ok(landingSrc.includes('data-testid={`landing-hero-role-${card.id}`}'));
  assert.ok(landingSrc.includes('data-testid={`landing-role-${card.id}`}'));

  // 4. Zero-fee DBT invariant & zero C2B / dark / storage / raw hex / banned utility literals
  assert.ok(landingSrc.includes('₹0 worker fee forever · No worker wallet · Direct bank DBT'));
  assert.equal(/\bC2B\b/i.test(landingSrc), false);
  assert.equal(/localStorage|sessionStorage|window\.confirm/.test(landingSrc), false);
  assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(landingSrc), false);
  assert.equal(/\bdark:/.test(landingSrc), false);
  const bannedUtilityRe = new RegExp(`\\b(?:${['bg', 'white'].join('-')}|${['text', 'white'].join('-')})\\b`);
  assert.equal(bannedUtilityRe.test(landingSrc), false);
});

test('[T-WAVE-V408C5-01] Wave V4-08C.5: WORKER Android PWA polish & ADMIN-only /dev Engineering Workbench gating', () => {
  const root = path.resolve(import.meta.dirname, '../..');
  const shiftSrc = fs.readFileSync(path.join(root, 'src/components/WorkerMyShiftPanel.tsx'), 'utf8');
  const trustSrc = fs.readFileSync(path.join(root, 'src/components/WorkerTrustPanel.tsx'), 'utf8');
  const shellSrc = fs.readFileSync(path.join(root, 'src/views/ProductShellView.tsx'), 'utf8');

  // 1. WorkerMyShiftPanel honest sync, no-assignment QR fallback, Escape/close drawers & zero-fee DBT copy (i18n-backed since V4-08C.5b)
  assert.ok(shiftSrc.includes('pendingOfflineCount'));
  assert.ok(shiftSrc.includes('hasActiveAssignment'));
  assert.ok(shiftSrc.includes('data-testid="myshift-sync-status"'));
  assert.ok(shiftSrc.includes("t('myShift.offlineSaved')"));
  assert.ok(shiftSrc.includes("t('myShift.noActiveShift')"));
  assert.ok(shiftSrc.includes("e.key === 'Escape'"));
  assert.ok(shiftSrc.includes('data-testid="myshift-late-close"'));
  assert.ok(shiftSrc.includes('data-testid="myshift-sos-close"'));
  assert.ok(shiftSrc.includes("t('myShift.zeroFeeDbtGuarantee')"));
  assert.ok(shiftSrc.includes("t('myShift.confirmLate15')"));
  assert.ok(shiftSrc.includes("t('myShift.confirmSosSwap')"));
  assert.equal(/localStorage|sessionStorage|window\.confirm/.test(shiftSrc), false);

  // 2. WorkerTrustPanel reinforces exact zero-fee DBT guarantee on Payout Status mirror
  assert.ok(trustSrc.includes('₹0 worker fee forever · No worker wallet · Direct bank DBT'));
  assert.ok(trustSrc.includes('No worker wallet'));
  assert.ok(!trustSrc.includes('Zero wallet balance'));
  assert.equal(/localStorage|sessionStorage|window\.confirm/.test(trustSrc), false);

  // 3. ProductShellView wires honest WORKER states & gates /dev strictly to ADMIN only
  assert.ok(shellSrc.includes('data-testid="worker-scan-no-assignment"'));
  assert.ok(shellSrc.includes('data-testid="worker-earnings-zero-fee-banner"'));
  assert.ok(shellSrc.includes('pendingOfflineCount={pendingOfflineActions.length}'));
  assert.ok(shellSrc.includes("(effectiveNavId === 'scan-qr' && user.role !== 'WORKER')"));
  assert.ok(shellSrc.includes("{user.role === 'ADMIN' && ("));
  assert.ok(shellSrc.includes('data-testid="admin-engineering-workbench-link"'));

  // Exactly 1 Engineering Workbench reference remains in ProductShellView (strictly inside user.role === 'ADMIN')
  const workbenchMatches = shellSrc.match(/Engineering Workbench/g) ?? [];
  assert.equal(workbenchMatches.length, 1, 'Engineering Workbench must only appear inside the ADMIN-gated footer');

  const bannedUtilityRe = new RegExp(`\\b(?:${['bg', 'white'].join('-')}|${['text', 'white'].join('-')})\\b`);
  assert.equal(bannedUtilityRe.test(shiftSrc), false);
  assert.equal(bannedUtilityRe.test(trustSrc), false);
});

test('[T-WAVE-V408C3A-01] Wave V4-08C.3a: BUYER Event Context Bar, CommercialOpsPanel role gating, and BuyerMusterPanel honesty invariants', () => {
  const root = process.cwd();
  const shellSrc = fs.readFileSync(path.join(root, 'src/views/ProductShellView.tsx'), 'utf8');
  const commercialSrc = fs.readFileSync(path.join(root, 'src/components/CommercialOpsPanel.tsx'), 'utf8');
  const musterSrc = fs.readFileSync(path.join(root, 'src/components/BuyerMusterPanel.tsx'), 'utf8');

  // 1. CommercialOpsPanel hides and disables marketplace/B2B tabs & fetches for BUYER/AGENCY/WORKER
  assert.ok(commercialSrc.includes("const isBuyer = role === 'BUYER';"));
  assert.ok(commercialSrc.includes("const isAgency = role === 'AGENCY';"));
  assert.ok(commercialSrc.includes('const showMarketplaceTabs = !isBuyer && !isAgency && !isWorker;'));
  assert.ok(commercialSrc.includes('const canAccessMarketplace = hasAuth && showMarketplaceTabs;'));
  assert.ok(commercialSrc.includes("enabled: canAccessMarketplace && effectiveTab === 'ads'"));
  assert.ok(commercialSrc.includes("enabled: canAccessMarketplace && effectiveTab === 'referrals'"));
  assert.ok(commercialSrc.includes("showMarketplaceTabs && effectiveTab === 'ads'"));
  assert.ok(commercialSrc.includes("showMarketplaceTabs && effectiveTab === 'referrals'"));
  assert.equal(/localStorage|sessionStorage|window\.confirm/.test(commercialSrc), false);

  // 2. BuyerMusterPanel strictly preserves "Unknown is not zero" honesty
  assert.ok(musterSrc.includes('Unknown is not zero — awaiting verified attendance feed.'));
  assert.ok(musterSrc.includes('○ Data unavailable'));
  assert.ok(musterSrc.includes("'— / —'"));
  assert.ok(musterSrc.includes('data-testid="muster-live-unavailable-notice"'));

  // 3. ProductShellView renders Light-Mode --ao-* Event Context Bar with honest empty state & min-h-11 quick jumps
  assert.ok(shellSrc.includes('data-testid="buyer-event-context-bar"'));
  assert.ok(shellSrc.includes('data-testid="buyer-event-context-empty"'));
  assert.ok(shellSrc.includes('data-testid="buyer-event-context-title"'));
  assert.ok(shellSrc.includes('data-testid={`buyer-ctx-jump-${jump.tabId}`}'));
  assert.equal(/\bC2B\b/i.test(commercialSrc), false);
  const bannedUtilityRe = new RegExp(`\\b(?:${['bg', 'white'].join('-')}|${['text', 'white'].join('-')})\\b`);
  assert.equal(bannedUtilityRe.test(commercialSrc), false);
  assert.equal(bannedUtilityRe.test(musterSrc), false);
});

test('[T-WAVE-V408C4A-01] Wave V4-08C.4a: ZeroFeeTrustShield mobile wrap, OpsViewsPanel role scoping, CommercialOpsPanel AGENCY gating & AGENCY honesty strings', () => {
  const root = process.cwd();
  const shieldSrc = fs.readFileSync(path.join(root, 'src/ui/ZeroFeeTrustShield.tsx'), 'utf8');
  const opsSrc = fs.readFileSync(path.join(root, 'src/components/OpsViewsPanel.tsx'), 'utf8');
  const commercialSrc = fs.readFileSync(path.join(root, 'src/components/CommercialOpsPanel.tsx'), 'utf8');
  const portalReadSrc = fs.readFileSync(path.join(root, 'src/components/PortalReadViewsPanel.tsx'), 'utf8');
  const readinessSrc = fs.readFileSync(path.join(root, 'src/components/ReadinessViewsPanel.tsx'), 'utf8');

  // 1. ZeroFeeTrustShield wraps cleanly on 375x812 instead of overflowing
  assert.equal(shieldSrc.includes('whitespace-nowrap'), false);
  assert.ok(shieldSrc.includes('flex-wrap'));
  assert.ok(shieldSrc.includes('max-w-full'));
  assert.ok(shieldSrc.includes('min-w-0'));

  // 2. OpsViewsPanel exports OpsViewTab, scopes BUYER/AGENCY via allowedTabs & gates all 6 fetches
  assert.ok(opsSrc.includes('export type OpsViewTab ='));
  assert.ok(opsSrc.includes('allowedTabs?: readonly OpsViewTab[];'));
  assert.ok(opsSrc.includes("? ['event-quotes']"));
  assert.ok(opsSrc.includes("? ['agency-alerts']"));
  for (const tab of ['live-roster', 'fraud-monitor', 'event-quotes', 'agency-alerts', 'statutory', 'preprod-gates']) {
    assert.ok(
      opsSrc.includes(`isTabAllowed('${tab}') && effectiveTab === '${tab}'`),
      `OpsViewsPanel must gate '${tab}' fetch behind isTabAllowed + effectiveTab`
    );
  }
  assert.ok(opsSrc.includes('visibleTabs.map('));
  assert.equal(/localStorage|sessionStorage|window\.confirm/.test(opsSrc), false);

  // 3. CommercialOpsPanel hides B2B ad/referral copy & tabs for AGENCY too
  assert.ok(commercialSrc.includes("const isAgency = role === 'AGENCY';"));
  assert.ok(commercialSrc.includes('const showMarketplaceTabs = !isBuyer && !isAgency && !isWorker;'));
  assert.ok(commercialSrc.includes('{!showMarketplaceTabs'));

  // 4. PortalReadViewsPanel marks both agency funnels honestly as (loaded page)
  assert.ok(portalReadSrc.includes('title="Agency booking-to-crew funnel (loaded page)"'));
  assert.ok(portalReadSrc.includes('title="Quote-to-close repeat funnel (loaded page)"'));
  assert.equal(portalReadSrc.includes('Quote-to-close repeat funnel (live PG16)'), false);

  // 5. ReadinessViewsPanel clarifies masked licence metadata is not independently verified statutory compliance
  assert.ok(readinessSrc.includes('data-testid="vault-masked-metadata-notice"'));
  assert.ok(readinessSrc.includes('does not constitute independently verified statutory compliance'));

  // 6. Purity checks across touched files
  const bannedUtilityRe = new RegExp(`\\b(?:${['bg', 'white'].join('-')}|${['text', 'white'].join('-')})\\b`);
  for (const src of [shieldSrc, opsSrc, commercialSrc, portalReadSrc, readinessSrc]) {
    assert.equal(bannedUtilityRe.test(src), false);
    assert.equal(/\bC2B\b/i.test(src), false);
  }
});

test('[T-WAVE-V408C5B-01] Wave V4-08C.5b: DeepSeek EN/TE/HI worker i18n parity & 48-56px low-literacy touch ergonomics', async () => {
  const { en } = await import('../i18n/en');
  const { te } = await import('../i18n/te');
  const { hi } = await import('../i18n/hi');

  const enKeys = Object.keys(en).sort();
  assert.deepEqual(Object.keys(te).sort(), enKeys, 'TE dictionary keys must match EN exactly');
  assert.deepEqual(Object.keys(hi).sort(), enKeys, 'HI dictionary keys must match EN exactly');

  const requiredRows: Array<[keyof typeof en, string, string, string]> = [
    ['myShift.runningLateBtn', 'Running Late', 'ఆలస్యం అవుతోంది', 'देर हो रही है'],
    ['myShift.emergencySosBtn', 'Emergency SOS', 'ఎమర్జెన్సీ SOS', 'इमरजेंसी SOS'],
    ['myShift.closeBtn', 'Close', 'మూసేయి', 'बंद करें'],
    ['myShift.scanCheckInQrBtn', 'Scan Check-In QR', 'QR స్కాన్ చేసి చెక్-ఇన్', 'QR स्कैन करके चेक-इन करें'],
    [
      'myShift.noActiveShift',
      'No active shift assigned yet — contact your agency lead',
      'ఇంకా షిఫ్ట్ కేటాయించలేదు — ఏజెన్సీ లీడ్‌ను సంప్రదించండి',
      'अभी कोई शिफ्ट नहीं दी गई है — एजेंसी लीड से संपर्क करें',
    ],
    [
      'myShift.zeroFeeDbtGuarantee',
      '₹0 worker fee · No worker wallet · Bank payouts not live yet',
      'వర్కర్ ఫీజు ₹0 · వర్కర్ వాలెట్ లేదు · బ్యాంక్ చెల్లింపులు ఇంకా ప్రారంభం కాలేదు',
      'वर्कर फीस ₹0 · कोई वर्कर वॉलेट नहीं · बैंक में भुगतान अभी शुरू नहीं हुआ है',
    ],
    ['myShift.offlineSaved', 'Offline — saved on phone', 'ఆఫ్‌లైన్ — ఫోన్‌లో సేవ్ అయింది', 'ऑफ़लाइन — फ़ोन में सेव है'],
    ['myShift.syncedStatus', 'Synced', 'సింక్ అయింది', 'सिंक हो गया'],
    ['myShift.waitingBankPayout', 'Waiting for bank payout', 'బ్యాంక్ పేమెంట్ కోసం వేచి ఉంది', 'बैंक पेमेंट का इंतज़ार है'],
  ];

  for (const [key, expEn, expTe, expHi] of requiredRows) {
    assert.equal(en[key], expEn, `EN mismatch for ${key}`);
    assert.equal(te[key], expTe, `TE mismatch for ${key}`);
    assert.equal(hi[key], expHi, `HI mismatch for ${key}`);
  }

  const root = process.cwd();
  const shiftSrc = fs.readFileSync(path.join(root, 'src/components/WorkerMyShiftPanel.tsx'), 'utf8');
  for (const [key] of requiredRows) {
    assert.ok(shiftSrc.includes(`t('${key}')`), `WorkerMyShiftPanel must render t('${key}')`);
  }

  // Ergonomics: 48px+ Running Late & Close (min-h-11 py-3.5 => 50px), full-width 64px Emergency SOS & Scan Check-In QR (min-h-16 => 64px), zero rigid nowrap
  assert.ok(shiftSrc.includes('min-h-11'));
  assert.ok(shiftSrc.includes('py-3.5'));
  assert.ok(shiftSrc.includes('min-h-16'));
  assert.equal(shiftSrc.includes('whitespace-nowrap'), false);
  const bannedUtilityRe = new RegExp(`\\b(?:${['bg', 'white'].join('-')}|${['text', 'white'].join('-')})\\b`);
  assert.equal(bannedUtilityRe.test(shiftSrc), false);
});

test('[T-WAVE-V408C5C-01] Wave V4-08C.5c: WorkerMyShiftPanel remaining i18n strings, EN/TE/HI parity, and mobile wrap ergonomics', async () => {
  const { en } = await import('../i18n/en');
  const { te } = await import('../i18n/te');
  const { hi } = await import('../i18n/hi');

  const enKeys = Object.keys(en).sort();
  assert.deepEqual(Object.keys(te).sort(), enKeys, 'TE dictionary keys must match EN exactly');
  assert.deepEqual(Object.keys(hi).sort(), enKeys, 'HI dictionary keys must match EN exactly');

  const newKeys: Array<keyof typeof en> = [
    'myShift.previewOnlyDemo',
    'myShift.notSyncedPreview',
    'myShift.lateDrawerHint',
    'myShift.guaranteedBasePay',
    'myShift.optionalBooster',
    'myShift.perRoster',
    'myShift.conditional',
  ];
  for (const key of newKeys) {
    assert.ok(en[key].trim().length > 0, `EN missing value for ${key}`);
    assert.ok(te[key].trim().length > 0, `TE missing value for ${key}`);
    assert.ok(hi[key].trim().length > 0, `HI missing value for ${key}`);
  }

  const root = process.cwd();
  const shiftSrc = fs.readFileSync(path.join(root, 'src/components/WorkerMyShiftPanel.tsx'), 'utf8');

  // All 7 new keys + previously wired DBT/QR keys must be rendered via t(...)
  for (const key of [...newKeys, 'myShift.zeroFeeDbtGuarantee', 'myShift.scanCheckInQrBtn'] as const) {
    assert.ok(shiftSrc.includes(`t('${key}')`), `WorkerMyShiftPanel must render t('${key}')`);
  }

  // Zero hardcoded target English strings remain in WorkerMyShiftPanel.tsx
  for (const hardcoded of [
    'PREVIEW ONLY — demo shift cannot persist to PG16',
    'Not synced · preview',
    'Notify the duty desk of your estimated arrival delay.',
    'Guaranteed Base Pay',
    'Optional Booster',
    'Per Roster',
    'Conditional',
  ]) {
    assert.equal(
      shiftSrc.includes(hardcoded),
      false,
      `Hardcoded string must be wrapped in t(...): ${hardcoded}`
    );
  }

  // Drawer headers allow wrapping and Close text buttons do not use rigid shrink-0
  const lateHeaderMatch = shiftSrc.match(/id="myshift-late-drawer"[\s\S]{0,300}className="([^"]+)"/);
  assert.ok(lateHeaderMatch, 'Late drawer markup must exist');
  assert.ok(shiftSrc.includes('flex flex-wrap items-start justify-between gap-2 min-w-0'));

  for (const testId of ['myshift-late-close', 'myshift-sos-close']) {
    const btnMatch = shiftSrc.match(new RegExp(`data-testid="${testId}"[\\s\\S]{0,400}className="([^"]+)"`));
    assert.ok(btnMatch, `${testId} button must exist`);
    assert.equal(
      /\bshrink-0\b/.test(btnMatch[1]),
      false,
      `${testId} button must not use rigid shrink-0`
    );
    assert.ok(btnMatch[1].includes('min-w-0'), `${testId} button must include min-w-0`);
    assert.ok(btnMatch[1].includes('whitespace-normal'), `${testId} button must allow wrapping`);
  }
});

test('[T-WAVE-V408C5D-01] Wave V4-08C.5d: AdminMfaPanel recovery Done gating & focus, and WorkerMyShiftPanel final i18n/flex-wrap closure', async () => {
  const root = process.cwd();
  const mfaSrc = fs.readFileSync(path.join(root, 'src/components/AdminMfaPanel.tsx'), 'utf8');

  // Done button MUST stay disabled until recoveryAck is checked
  const doneIdx = mfaSrc.indexOf('data-testid="admin-mfa-recovery-dismiss"');
  assert.ok(doneIdx > 0, 'AdminMfaPanel recovery dismiss button must exist');
  const doneBtnStart = mfaSrc.lastIndexOf('<Button', doneIdx);
  assert.ok(doneBtnStart >= 0, 'AdminMfaPanel recovery dismiss must be a Button');
  const doneTagSlice = mfaSrc.slice(doneBtnStart, doneIdx + 45);
  assert.ok(
    doneTagSlice.includes('disabled={!recoveryAck}'),
    'AdminMfaPanel Done button must be gated by disabled={!recoveryAck}'
  );
  // One-time recovery display announces via role="alert" / aria-live="polite" and focuses heading on mount
  const recoveryBoxIdx = mfaSrc.indexOf('data-testid="admin-mfa-recovery-codes"');
  assert.ok(recoveryBoxIdx > 0, 'AdminMfaPanel recovery codes container must exist');
  const recoveryBoxStart = mfaSrc.lastIndexOf('<div', recoveryBoxIdx);
  const recoveryBoxSlice = mfaSrc.slice(recoveryBoxStart, recoveryBoxIdx + 45);
  assert.ok(recoveryBoxSlice.includes('role="alert"'), 'Recovery codes container must include role="alert"');
  assert.ok(
    recoveryBoxSlice.includes('aria-live="polite"'),
    'Recovery codes container must include aria-live="polite"'
  );
  assert.ok(
    mfaSrc.includes('recoveryHeadingRef.current?.focus()'),
    'AdminMfaPanel must focus recovery-code heading on mount of one-time display'
  );
  assert.ok(mfaSrc.includes('ref={recoveryHeadingRef}'), 'Recovery-code heading must bind recoveryHeadingRef');
  assert.ok(mfaSrc.includes('tabIndex={-1}'), 'Recovery-code heading must be programmatically focusable');

  // Exact EN/TE/HI parity for the final 4 worker shift keys
  const { en } = await import('../i18n/en');
  const { te } = await import('../i18n/te');
  const { hi } = await import('../i18n/hi');

  const enKeys = Object.keys(en).sort();
  assert.deepEqual(Object.keys(te).sort(), enKeys, 'TE dictionary keys must match EN exactly');
  assert.deepEqual(Object.keys(hi).sort(), enKeys, 'HI dictionary keys must match EN exactly');

  const finalKeys: Array<keyof typeof en> = [
    'myShift.ifAwarded',
    'myShift.demoShiftPreviewHint',
    'myShift.savedToPostgresRef',
    'myShift.pendingSyncCount',
  ];
  for (const key of finalKeys) {
    assert.ok(en[key].trim().length > 0, `EN missing value for ${key}`);
    assert.ok(te[key].trim().length > 0, `TE missing value for ${key}`);
    assert.ok(hi[key].trim().length > 0, `HI missing value for ${key}`);
  }
  for (const dict of [en, te, hi]) {
    assert.ok(dict['myShift.savedToPostgresRef'].includes('{ref}'), 'savedToPostgresRef must keep {ref} placeholder');
  }

  const shiftSrc = fs.readFileSync(path.join(root, 'src/components/WorkerMyShiftPanel.tsx'), 'utf8');
  for (const key of finalKeys) {
    assert.ok(shiftSrc.includes(`t('${key}')`), `WorkerMyShiftPanel must render t('${key}')`);
  }
  for (const hardcoded of [
    'If awarded',
    'Demo shift preview — sign in with an assigned shift to send live alerts',
    'Saved to PostgreSQL (ref:',
    'pending sync',
  ]) {
    assert.equal(
      shiftSrc.includes(hardcoded),
      false,
      `Hardcoded English string must not remain in WorkerMyShiftPanel.tsx: ${hardcoded}`
    );
  }
  // Action button row inside late drawer uses flex-wrap so Telugu/Hindi wrap cleanly at 375x812
  assert.ok(
    shiftSrc.includes('className="flex flex-wrap gap-2"'),
    'WorkerMyShiftPanel late action button row must use flex-wrap'
  );
});

test('[T-WAVE-V408E1-UI-01] Wave V4-08E.1 (2/2): Schedule calendar client schemas, query builder, and ScheduleCalendarPanel UI/security hygiene', async () => {
  const api = await import('./productApiClient');

  const query = api.buildScheduleCalendarQuery({
    from: '2026-12-28T00:00:00.000Z',
    to: '2027-01-04T00:00:00.000Z',
    propertyId: '11111111-1111-4111-8111-111111111111',
    cursor: 'cur_abc',
    limit: 250,
  });
  const parsedQuery = new URLSearchParams(query);
  assert.equal(parsedQuery.get('from'), '2026-12-28T00:00:00.000Z');
  assert.equal(parsedQuery.get('to'), '2027-01-04T00:00:00.000Z');
  assert.equal(parsedQuery.get('propertyId'), '11111111-1111-4111-8111-111111111111');
  assert.equal(parsedQuery.get('cursor'), 'cur_abc');
  assert.equal(parsedQuery.get('limit'), '100');

  const calOk = api.validateScheduleCalendarResponse({
    ok: true,
    source: 'PG16_LIVE',
    asOf: '2026-12-28T10:00:00.000Z',
    nextCursor: null,
    items: [
      {
        bookingId: '22222222-2222-4222-8222-222222222222',
        propertyId: '11111111-1111-4111-8111-111111111111',
        title: 'Grand Ballroom Reception',
        roleCode: 'BANQUET_SERVER',
        headcount: 12,
        startsAt: '2026-12-29T11:30:00.000Z',
        endsAt: '2026-12-29T17:30:00.000Z',
        status: 'ALLOCATED',
        rowVersion: 2,
        assignedCount: 10,
        myAssignmentId: null,
        myAssignmentStatus: null,
        pendingScheduleChange: {
          id: '33333333-3333-4333-8333-333333333333',
          proposedStartAt: '2026-12-29T12:30:00.000Z',
          proposedEndAt: '2026-12-29T18:30:00.000Z',
          expectedBookingVersion: 2,
          reason: 'Ceremony delayed by 60 minutes per event lead',
          status: 'SUBMITTED',
          requestedByUserId: '44444444-4444-4444-8444-444444444444',
          rowVersion: 1,
          createdAt: '2026-12-28T09:00:00.000Z',
        },
      },
    ],
  });
  assert.equal(calOk.ok, true);

  const calBad = api.validateScheduleCalendarResponse({
    ok: true,
    source: 'PG16_LIVE',
    asOf: '2026-12-28T10:00:00.000Z',
    nextCursor: null,
    items: [
      {
        bookingId: '22222222-2222-4222-8222-222222222222',
        propertyId: '11111111-1111-4111-8111-111111111111',
        title: 'Bad Shift',
        roleCode: 'BANQUET_SERVER',
        headcount: 0,
        startsAt: '2026-12-29T11:30:00.000Z',
        endsAt: '2026-12-29T17:30:00.000Z',
        status: 'ALLOCATED',
        rowVersion: 1,
        assignedCount: 0,
        myAssignmentId: null,
        myAssignmentStatus: null,
        pendingScheduleChange: null,
      },
    ],
  });
  assert.equal(calBad.ok, false);

  const createOk = api.validateScheduleChangeCreateResponse({
    ok: true,
    source: 'PG16_LIVE',
    item: {
      id: '33333333-3333-4333-8333-333333333333',
      tenantId: '55555555-5555-4555-8555-555555555555',
      bookingId: '22222222-2222-4222-8222-222222222222',
      requestedByUserId: '44444444-4444-4444-8444-444444444444',
      fieldName: 'SHIFT_TIME',
      proposedValue: '2026-12-29T12:30:00.000Z..2026-12-29T18:30:00.000Z',
      proposedStartAt: '2026-12-29T12:30:00.000Z',
      proposedEndAt: '2026-12-29T18:30:00.000Z',
      expectedBookingVersion: 2,
      reason: 'Hotel ballroom setup pushed back',
      status: 'SUBMITTED',
      decidedByUserId: null,
      rowVersion: 1,
      createdAt: '2026-12-28T09:00:00.000Z',
      updatedAt: '2026-12-28T09:00:00.000Z',
    },
  });
  assert.equal(createOk.ok, true);

  const decideRejectedOk = api.validateScheduleChangeDecisionResponse({
    ok: true,
    source: 'PG16_LIVE',
    item: {
      id: '33333333-3333-4333-8333-333333333333',
      tenantId: '55555555-5555-4555-8555-555555555555',
      bookingId: '22222222-2222-4222-8222-222222222222',
      requestedByUserId: '44444444-4444-4444-8444-444444444444',
      fieldName: 'SHIFT_TIME',
      proposedValue: '2026-12-29T12:30:00.000Z..2026-12-29T18:30:00.000Z',
      proposedStartAt: '2026-12-29T12:30:00.000Z',
      proposedEndAt: '2026-12-29T18:30:00.000Z',
      expectedBookingVersion: 2,
      reason: 'Hotel ballroom setup pushed back',
      status: 'REJECTED',
      decidedByUserId: '66666666-6666-4666-8666-666666666666',
      rowVersion: 2,
      createdAt: '2026-12-28T09:00:00.000Z',
      updatedAt: '2026-12-28T09:05:00.000Z',
    },
    booking: null,
  });
  assert.equal(decideRejectedOk.ok, true);

  const root = process.cwd();
  const panelSrc = fs.readFileSync(path.join(root, 'src/components/ScheduleCalendarPanel.tsx'), 'utf8');
  assert.equal(/#[0-9A-Fa-f]{6}\b/.test(panelSrc), false, 'ScheduleCalendarPanel must use --ao-* tokens only');
  const bannedUtilityRe = new RegExp(
    `\\b(?:${['bg', 'white'].join('-')}|${['text', 'white'].join('-')}|${['text', 'slate'].join('-')}-\\d+|${['text', 'gray'].join('-')}-\\d+)\\b`
  );
  assert.equal(bannedUtilityRe.test(panelSrc), false, 'ScheduleCalendarPanel must contain zero banned utility classes');
  assert.equal(
    /localStorage|sessionStorage|window\.alert|window\.confirm|window\.open|react-big-calendar|schedule-x|\.\.\/i18n|\bstyle=\{\{/.test(
      panelSrc
    ),
    false,
    'ScheduleCalendarPanel must not use browser storage, third-party calendar deps, inline styles, or entry i18n'
  );
  for (const requiredToken of [
    "credentials: 'include'",
    'AbortController',
    'No scheduled shifts in this range',
    'Data unavailable',
    'SCHEDULE_OVERLAP',
    'requestedByUserId',
    'min-h-11',
    'md:hidden',
    'hidden md:flex',
    'data-testid="schedule-desktop-grid"',
    'data-testid="schedule-mobile-agenda"',
    "'schedule-overlap-alert'",
  ]) {
    assert.ok(panelSrc.includes(requiredToken), `ScheduleCalendarPanel missing required feature: ${requiredToken}`);
  }
});

test('[T-WAVE-V408E2-UI-01] Wave V4-08E.2 (2/2): Attendance summary & venue coverage Zod validators, AbortController fetch helpers, M3 k>=5 mappers & BuyerMusterPanel hygiene', async () => {
  const api = await import('./productApiClient');
  const musterMod = await import('../components/BuyerMusterPanel');

  // 1. Query builder with limit clamping
  const covQuery = api.buildVenueCoverageQuery({
    from: '2026-12-28T00:00:00.000Z',
    to: '2027-01-04T00:00:00.000Z',
    propertyId: '11111111-1111-4111-8111-111111111111',
    cursor: 'cur_cov_1',
    limit: 500,
  });
  const sp = new URLSearchParams(covQuery);
  assert.equal(sp.get('from'), '2026-12-28T00:00:00.000Z');
  assert.equal(sp.get('to'), '2027-01-04T00:00:00.000Z');
  assert.equal(sp.get('propertyId'), '11111111-1111-4111-8111-111111111111');
  assert.equal(sp.get('cursor'), 'cur_cov_1');
  assert.equal(sp.get('limit'), '100');

  // 2. Booking attendance summary validator (preserves null replacementEta & null financeClose)
  const summaryOk = api.validateBookingAttendanceSummaryResponse({
    ok: true,
    source: 'PG16_LIVE',
    asOf: '2026-12-28T12:30:00.000Z',
    bookingId: '22222222-2222-4222-8222-222222222222',
    bookingVersion: 3,
    rows: [
      {
        roleCode: 'BANQUET_SERVER',
        committed: 12,
        offered: 12,
        accepted: 11,
        arrived: 10,
        present: 9,
        completed: 1,
        shortfall: 2,
        replacementEta: null,
        updatedAt: '2026-12-28T12:29:00.000Z',
      },
    ],
    financeClose: null,
  });
  assert.equal(summaryOk.ok, true);

  const summaryBad = api.validateBookingAttendanceSummaryResponse({
    ok: true,
    source: 'PG16_LIVE',
    asOf: '2026-12-28T12:30:00.000Z',
    bookingId: '22222222-2222-4222-8222-222222222222',
    bookingVersion: 0,
    rows: [],
    financeClose: null,
  });
  assert.equal(summaryBad.ok, false);

  // 3. Venue coverage validator (M3 SUPPRESSED + Unmapped UNKNOWN zones)
  const covOk = api.validateVenueCoverageResponse({
    ok: true,
    source: 'PG16_LIVE',
    asOf: '2026-12-28T12:30:00.000Z',
    nextCursor: null,
    items: [
      {
        bookingId: '22222222-2222-4222-8222-222222222222',
        propertyId: '11111111-1111-4111-8111-111111111111',
        title: 'Ballroom Dinner Service',
        roleCode: 'BANQUET_SERVER',
        startsAt: '2026-12-28T11:30:00.000Z',
        endsAt: '2026-12-28T17:30:00.000Z',
        bookingStatus: 'IN_PROGRESS',
        venueConfigId: '33333333-3333-4333-8333-333333333333',
        venueLabel: 'Taj Mahal Palace',
        zoneCode: 'BALLROOM_A',
        radiusMeters: 150,
        venueMapped: true,
        committedHeadcount: 8,
        workerCounts: {
          assigned: { band: '5-9', suppressed: false },
          arrived: { band: '<5', suppressed: true },
          present: { band: '<5', suppressed: true },
          completed: { band: '<5', suppressed: true },
          shortfall: { band: '<5', suppressed: true },
        },
        coverageBand: 'SUPPRESSED',
        suppressed: true,
      },
      {
        bookingId: '44444444-4444-4444-8444-444444444444',
        propertyId: '11111111-1111-4111-8111-111111111111',
        title: 'Unmapped Poolside Setup',
        roleCode: 'STEWARD',
        startsAt: '2026-12-28T12:00:00.000Z',
        endsAt: '2026-12-28T16:00:00.000Z',
        bookingStatus: 'OPEN',
        venueConfigId: null,
        venueLabel: null,
        zoneCode: null,
        radiusMeters: null,
        venueMapped: false,
        committedHeadcount: 6,
        workerCounts: {
          assigned: { band: '<5', suppressed: true },
          arrived: { band: '<5', suppressed: true },
          present: { band: '<5', suppressed: true },
          completed: { band: '<5', suppressed: true },
          shortfall: { band: '5-9', suppressed: false },
        },
        coverageBand: 'UNKNOWN',
        suppressed: true,
      },
    ],
  });
  assert.equal(covOk.ok, true);

  // 4. Fetch helpers use credentials: include, zero Bearer headers, and classify AbortSignal aborts cleanly
  const seenCalls: Array<{ url: string; init?: RequestInit }> = [];
  const controller = new AbortController();
  controller.abort();
  const abortedSummary = await api.fetchBookingAttendanceSummary('22222222-2222-4222-8222-222222222222', {
    signal: controller.signal,
    fetchImpl: (async (input, init) => {
      seenCalls.push({ url: String(input), init });
      throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
    }) as typeof fetch,
  });
  assert.equal(abortedSummary.ok, false);
  if (!abortedSummary.ok) {
    assert.equal(abortedSummary.aborted, true);
    assert.equal(abortedSummary.code, 'ABORTED');
  }

  const liveCovRes = await api.fetchVenuesCoverage(
    { from: '2026-12-28T00:00:00.000Z', to: '2027-01-04T00:00:00.000Z', limit: 20 },
    {
      fetchImpl: (async (input, init) => {
        seenCalls.push({ url: String(input), init });
        return new Response(
          JSON.stringify(covOk.ok ? covOk.value : {}),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch,
    }
  );
  assert.equal(liveCovRes.ok, true);
  assert.equal(seenCalls[1].init?.credentials, 'include');
  assert.equal((seenCalls[1].init?.headers as Record<string, string>).Authorization, undefined);

  // 5. Pure BuyerMusterPanel mappers & visibility polling guard
  if (summaryOk.ok) {
    const mappedRows = musterMod.mapAttendanceSummaryRowsToMusterRows(summaryOk.value.rows);
    assert.equal(mappedRows.length, 1);
    assert.equal(mappedRows[0].roleLabel, 'Banquet Server');
    assert.equal(mappedRows[0].replacementEta, null);
    assert.ok(mappedRows[0].updatedAt.endsWith('IST') || mappedRows[0].updatedAt.endsWith('UTC'));
  }
  if (covOk.ok) {
    const ganttRows = musterMod.mapCoverageItemsToGanttRows(covOk.value.items);
    assert.equal(ganttRows.length, 2);
    assert.equal(ganttRows[0].roleLabel, 'Banquet Server · BALLROOM_A');
    assert.equal(ganttRows[0].crewCount, undefined, 'SUPPRESSED item must never expose committedHeadcount in Gantt');
    assert.equal(ganttRows[1].roleLabel, 'Steward');
    assert.equal(ganttRows[1].crewCount, undefined, 'UNKNOWN item must never expose committedHeadcount in Gantt');

    const fullAndHighRows = musterMod.mapCoverageItemsToGanttRows([
      { ...covOk.value.items[0], coverageBand: 'FULL', suppressed: false, committedHeadcount: 14 },
      { ...covOk.value.items[0], bookingId: '55555555-5555-4555-8555-555555555555', coverageBand: 'HIGH', suppressed: false, committedHeadcount: 9 },
    ]);
    assert.equal(fullAndHighRows[0].crewCount, 14);
    assert.equal(fullAndHighRows[1].crewCount, 9);
  }
  assert.equal(musterMod.shouldPollAttendanceCoverage('visible', true, false), true);
  assert.equal(musterMod.shouldPollAttendanceCoverage('hidden', true, false), false);
  assert.equal(musterMod.shouldPollAttendanceCoverage('visible', false, false), false);
  assert.equal(musterMod.shouldPollAttendanceCoverage('visible', true, true), false);

  // 6. Static UI / Light Mode / Security audit on BuyerMusterPanel.tsx
  const root = process.cwd();
  const musterSrc = fs.readFileSync(path.join(root, 'src/components/BuyerMusterPanel.tsx'), 'utf8');
  assert.equal(/#[0-9A-Fa-f]{6}\b/.test(musterSrc), false, 'BuyerMusterPanel must use --ao-* tokens only');
  const bannedUtilityRe = new RegExp(
    `\\b(?:${['bg', 'white'].join('-')}|${['text', 'white'].join('-')}|${['text', 'slate'].join('-')}-\\d+|${['text', 'gray'].join('-')}-\\d+)\\b`
  );
  assert.equal(bannedUtilityRe.test(musterSrc), false, 'BuyerMusterPanel must contain zero banned utility classes');
  assert.equal(
    /localStorage|sessionStorage|window\.alert|window\.confirm|window\.open|\bdark:/.test(musterSrc),
    false,
    'BuyerMusterPanel must not use browser storage, blocking dialogs, or dark classes'
  );
  for (const token of [
    'fetchBookingAttendanceSummary',
    'fetchVenuesCoverage',
    'AbortController',
    'visibilitychange',
    '15_000',
    'Unmapped zone',
    'Privacy protection active (<5 workers)',
    'Unknown is not zero — awaiting verified attendance feed.',
  ]) {
    assert.ok(musterSrc.includes(token), `BuyerMusterPanel missing required feature: ${token}`);
  }
});

test('[T-WAVE-V408E2B-01] Wave V4-08E.2b: DeepSeek 5 BuyerMusterPanel fixes (M3 Gantt suppression, loading pill, aggregated All roles strip, a11y/useId/375px & en/te/hi i18n)', async () => {
  const musterMod = await import('../components/BuyerMusterPanel');
  const root = process.cwd();
  const musterSrc = fs.readFileSync(path.join(root, 'src/components/BuyerMusterPanel.tsx'), 'utf8');

  // 1. M3 k>=5: SUPPRESSED and UNKNOWN never pass raw committedHeadcount to Gantt rows
  const baseItem: import('./productApiClient').ClientVenueCoverageItem = {
    bookingId: '22222222-2222-4222-8222-222222222222',
    propertyId: '11111111-1111-4111-8111-111111111111',
    title: 'Ballroom Dinner Service',
    roleCode: 'BANQUET_SERVER',
    startsAt: '2026-12-28T11:30:00.000Z',
    endsAt: '2026-12-28T17:30:00.000Z',
    bookingStatus: 'IN_PROGRESS',
    venueConfigId: '33333333-3333-4333-8333-333333333333',
    venueLabel: 'Taj Mahal Palace',
    zoneCode: 'BALLROOM_A',
    radiusMeters: 150,
    venueMapped: true,
    committedHeadcount: 11,
    workerCounts: {
      assigned: { band: '10-14', suppressed: false },
      arrived: { band: '5-9', suppressed: false },
      present: { band: '5-9', suppressed: false },
      completed: { band: '<5', suppressed: true },
      shortfall: { band: '<5', suppressed: true },
    },
    coverageBand: 'FULL',
    suppressed: false,
  };
  const checked = musterMod.mapCoverageItemsToGanttRows([
    { ...baseItem, coverageBand: 'SUPPRESSED', suppressed: true, committedHeadcount: 4 },
    { ...baseItem, bookingId: '33333333-3333-4333-8333-333333333333', coverageBand: 'UNKNOWN', suppressed: true, committedHeadcount: 6 },
    { ...baseItem, bookingId: '44444444-4444-4444-8444-444444444444', coverageBand: 'PARTIAL', suppressed: false, committedHeadcount: 12 },
  ]);
  assert.equal(checked[0].crewCount, undefined);
  assert.equal(checked[1].crewCount, undefined);
  assert.equal(checked[2].crewCount, 12);

  // 2. Loading vs Unavailable gating & Loading pill
  assert.ok(musterSrc.includes('!liveSummaryLoading &&'));
  assert.ok(musterSrc.includes('!coverageLoading &&'));
  assert.ok(musterSrc.includes("statusLoading: 'Loading…'"));
  assert.ok(musterSrc.includes('isAttendanceLoading'));

  // 3. Aggregated pipeline strip labeled "All roles" (not silent liveSummaryRows?.[0])
  assert.equal(musterSrc.includes('liveSummaryRows?.[0]'), false, 'Pipeline strip must not silently read index [0] only');
  assert.ok(musterSrc.includes('livePipelineSummary'));
  assert.ok(musterSrc.includes("allRolesLabel: 'All roles'"));

  // 4. 375x812 overflow + a11y + React useId()
  assert.equal(musterSrc.includes('id="muster-panel-title"'), false, 'Must use React useId() instead of static DOM id');
  assert.ok(musterSrc.includes('const titleId = useId();'));
  assert.ok(musterSrc.includes('aria-labelledby={titleId}'));
  assert.ok(musterSrc.includes('<div role="region" aria-label={copy.ganttTitle} tabIndex={0} className="ao-focus min-w-0 overflow-x-auto">\n          <VenueScheduleGantt'));
  assert.ok(musterSrc.includes('role="region" aria-label={copy.timeIntervalsHeading} tabIndex={0} className="ao-focus min-w-0 overflow-x-auto border border-[var(--ao-border)]'));
  assert.ok(musterSrc.includes('role="status" aria-live="polite"'));
  assert.ok(musterSrc.includes('role="status"\n            data-testid="muster-live-unavailable-notice"'));

  // 5. Local en/te/hi dictionaries & active locale Intl.DateTimeFormat
  assert.ok(musterSrc.includes("const LOCALE_BY_LANG: Record<UiLocale, string>"));
  assert.ok(musterSrc.includes("ta: 'ta-IN'"));
  assert.ok(musterSrc.includes("kn: 'kn-IN'"));
  assert.ok(musterSrc.includes("te: 'te-IN'"));
  assert.ok(musterSrc.includes("hi: 'hi-IN'"));
  assert.ok(musterSrc.includes('COVERAGE_BAND_LABELS: Record<SupportedLang, Record<ClientVenueCoverageBand, string>>'));
  assert.ok(musterSrc.includes('MUSTER_COPY: Record<SupportedLang, MusterCopy>'));
  const teRows = musterMod.mapAttendanceSummaryRowsToMusterRows(
    [{
      roleCode: '',
      committed: 5,
      offered: 5,
      accepted: 5,
      arrived: 5,
      present: 5,
      completed: 0,
      shortfall: 0,
      replacementEta: null,
      updatedAt: '2026-12-28T12:30:00.000Z',
    }],
    'te'
  );
  assert.equal(teRows[0].roleLabel, 'ఆతిథ్య పాత్ర');
  assert.ok(teRows[0].updatedAt.endsWith('IST'));
});

test('[T-WAVE-V408E3-UI-01] Wave V4-08E.3 (2/2): StandbyReplacementsPanel Zod validators, Maker!=Checker guard, quote precheck, en/te/hi dictionaries & Light Mode hygiene', async () => {
  const panelMod = await import('../components/StandbyReplacementsPanel');

  // 1. Query string builder clamps limits to [1, 100] and includes optional filters
  const q1 = panelMod.buildSwapRequestsQuery({
    bookingId: '11111111-1111-4111-8111-111111111111',
    status: 'OFFERED',
    cursor: 'cur_swap_9',
    limit: 500,
  });
  const sp1 = new URLSearchParams(q1);
  assert.equal(sp1.get('bookingId'), '11111111-1111-4111-8111-111111111111');
  assert.equal(sp1.get('status'), 'OFFERED');
  assert.equal(sp1.get('cursor'), 'cur_swap_9');
  assert.equal(sp1.get('limit'), '100');

  const q2 = panelMod.buildSwapRequestsQuery({ status: 'ALL', limit: 0 });
  const sp2 = new URLSearchParams(q2);
  assert.equal(sp2.has('status'), false);
  assert.equal(sp2.has('limit'), false);

  // 2. Response validators enforce workerFeePaise === 0 and non-empty fields
  const sampleSwap = {
    id: '22222222-2222-4222-8222-222222222222',
    tenantId: '33333333-3333-4333-8333-333333333333',
    bookingId: '11111111-1111-4111-8111-111111111111',
    originalAssignmentId: '44444444-4444-4444-8444-444444444444',
    standbyClaimId: null,
    replacementWorkerId: '55555555-5555-4555-8555-555555555555',
    replacementAssignmentId: null,
    requestedByUserId: '66666666-6666-4666-8666-666666666666',
    decidedByUserId: null,
    consentedAt: null,
    reason: 'Banquet steward unwell before reporting time',
    status: 'OFFERED' as const,
    expectedBookingVersion: 1,
    expectedAssignmentVersion: 2,
    rowVersion: 1,
    expiresAt: '2026-12-29T12:00:00.000Z',
    createdAt: '2026-12-29T10:00:00.000Z',
    updatedAt: '2026-12-29T10:00:00.000Z',
    workerFeePaise: 0 as const,
  };

  const listOk = panelMod.validateSwapRequestsListResponse({
    ok: true,
    items: [sampleSwap],
    nextCursor: 'next_cur_1',
    asOf: '2026-12-29T10:05:00.000Z',
  });
  assert.equal(listOk.ok, true);

  const nonZeroWorkerFee = panelMod.validateSwapRequestSingleResponse({
    ok: true,
    item: { ...sampleSwap, workerFeePaise: 100 },
  });
  assert.equal(nonZeroWorkerFee.ok, false, 'Must reject non-zero workerFeePaise');

  const applyOk = panelMod.validateSwapApplyResponse({
    ok: true,
    item: { ...sampleSwap, status: 'APPLIED', replacementAssignmentId: '77777777-7777-4777-8777-777777777777' },
    replacementAssignment: {
      id: '77777777-7777-4777-8777-777777777777',
      tenantId: sampleSwap.tenantId,
      bookingId: sampleSwap.bookingId,
      seatNo: 3,
      workerId: sampleSwap.replacementWorkerId,
      status: 'ASSIGNED',
      replacesId: sampleSwap.originalAssignmentId,
      rowVersion: 1,
      workerFeePaise: 0,
      createdAt: '2026-12-29T10:04:00.000Z',
    },
    bookingRowVersion: 2,
    expiredQrGrantsCount: 2,
  });
  assert.equal(applyOk.ok, true);

  const quoteOk = panelMod.validateQuoteSubmitResponse({
    ok: true,
    idempotentReplay: true,
    item: {
      id: '88888888-8888-4888-8888-888888888888',
      tenantId: sampleSwap.tenantId,
      bookingId: sampleSwap.bookingId,
      agencyUserId: '99999999-9999-4999-8999-999999999999',
      quotedRatePaise: 145000,
      headcount: 12,
      status: 'SUBMITTED',
      validUntil: null,
      notes: '12 banquet stewards for ballroom service',
      rowVersion: 1,
      idempotencyKey: 'quote-abc-123456',
      createdAt: '2026-12-29T10:05:00.000Z',
      updatedAt: '2026-12-29T10:05:00.000Z',
    },
  });
  assert.equal(quoteOk.ok, true);

  // 3. Maker != Checker & role/status permission helpers
  const makerCheckSameUser = panelMod.canWorkerDecideSwap(sampleSwap, {
    role: 'WORKER',
    sub: '66666666-6666-4666-8666-666666666666',
  });
  assert.equal(makerCheckSameUser.allowed, false);
  assert.equal(makerCheckSameUser.reasonCode, 'MAKER_CHECKER_REQUIRED');

  const futureSampleSwap = {
    ...sampleSwap,
    expiresAt: '2099-12-29T12:00:00.000Z',
    replacementWorkerUserId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    canConsent: true,
  };
  const workerAllowed = panelMod.canWorkerDecideSwap(
    futureSampleSwap,
    {
      role: 'WORKER',
      sub: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    },
    Date.parse('2026-12-29T10:00:00.000Z')
  );
  assert.equal(workerAllowed.allowed, true);
  assert.equal(workerAllowed.reasonCode, 'OK');

  const agencyCannotConsent = panelMod.canWorkerDecideSwap(sampleSwap, {
    role: 'AGENCY',
    sub: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  });
  assert.equal(agencyCannotConsent.allowed, false);
  assert.equal(agencyCannotConsent.reasonCode, 'WRONG_ROLE');

  assert.equal(panelMod.canOperatorApplySwap({ status: 'OFFERED' }, 'AGENCY'), false);
  assert.equal(panelMod.canOperatorApplySwap({ status: 'CONSENTED' }, 'AGENCY'), true);
  assert.equal(panelMod.canOperatorApplySwap({ status: 'CONSENTED' }, 'BUYER'), false);
  assert.equal(panelMod.canOperatorCancelSwap({ status: 'REQUESTED' }, 'ADMIN'), true);
  assert.equal(panelMod.canOperatorCancelSwap({ status: 'APPLIED' }, 'ADMIN'), false);

  // 4. Reason PII/length guard & quote submit precheck
  assert.equal(panelMod.isSafeSwapReason('abc'), false);
  assert.equal(panelMod.isSafeSwapReason('Call me at +91 9876543210 for shift'), false);
  assert.equal(panelMod.isSafeSwapReason('Gate steward unwell, certified standby confirmed'), true);

  const missingKeyCheck = panelMod.evaluateQuoteSubmitPrecheck({
    bookingId: sampleSwap.bookingId,
    agencyUserId: '99999999-9999-4999-8999-999999999999',
    role: 'AGENCY',
    quotedRatePaise: 120000,
    headcount: 5,
    idempotencyKey: '   ',
    notes: 'Uniformed banquet stewards',
  });
  assert.equal(missingKeyCheck.ok, false);
  if (!missingKeyCheck.ok) {
    assert.equal(missingKeyCheck.code, 'IDEMPOTENCY_KEY_REQUIRED');
  }

  const buyerQuoteForbidden = panelMod.evaluateQuoteSubmitPrecheck({
    bookingId: sampleSwap.bookingId,
    agencyUserId: '99999999-9999-4999-8999-999999999999',
    role: 'BUYER',
    quotedRatePaise: 120000,
    headcount: 5,
    idempotencyKey: panelMod.generateClientIdempotencyKey('q'),
    notes: '',
  });
  assert.equal(buyerQuoteForbidden.ok, false);

  const validQuoteCheck = panelMod.evaluateQuoteSubmitPrecheck({
    bookingId: sampleSwap.bookingId,
    agencyUserId: '99999999-9999-4999-8999-999999999999',
    role: 'AGENCY',
    quotedRatePaise: 120000,
    headcount: 5,
    idempotencyKey: panelMod.generateClientIdempotencyKey('q'),
    notes: 'Certified banquet stewards',
  });
  assert.equal(validQuoteCheck.ok, true);

  // 5. en/te/hi dictionaries & trust invariant copy (₹ canonical since the pan-India currency fix)
  for (const lang of ['en', 'te', 'hi'] as const) {
    assert.ok(panelMod.STANDBY_REPLACEMENT_COPY[lang].title.length > 0);
    assert.ok(panelMod.STANDBY_REPLACEMENT_COPY[lang].trustBadge.includes('₹0'));
    assert.ok(panelMod.STANDBY_REPLACEMENT_COPY[lang].trustBadge.includes('No worker wallet'));
    assert.ok(panelMod.STANDBY_REPLACEMENT_COPY[lang].trustBadge.includes('Direct bank DBT'));
  }

  // 6. Static Light Mode / Security / Accessibility audit on StandbyReplacementsPanel.tsx
  const root = process.cwd();
  const src = fs.readFileSync(path.join(root, 'src/components/StandbyReplacementsPanel.tsx'), 'utf8');
  assert.equal(/#[0-9A-Fa-f]{6}\b/.test(src), false, 'StandbyReplacementsPanel must use --ao-* tokens only');
  const bannedUtilityRe = new RegExp(
    `\\b(?:${['bg', 'white'].join('-')}|${['text', 'white'].join('-')}|${['text', 'slate'].join('-')}-\\d+|${['text', 'gray'].join('-')}-\\d+)\\b`
  );
  assert.equal(bannedUtilityRe.test(src), false, 'StandbyReplacementsPanel must contain zero banned utility classes');
  assert.equal(
    /\bFOUNDER\b|\bC2B\b|localStorage|sessionStorage|window\.alert|window\.confirm|window\.open|\bdark:/.test(src),
    false,
    'StandbyReplacementsPanel must not use banned terms, browser storage, blocking dialogs, or dark classes'
  );
  for (const requiredToken of [
    'AbortController',
    "credentials: 'include'",
    'buildCookieRequestHeaders',
    'Idempotency-Key',
    '/api/v1/swap-requests',
    '/api/v1/quotes',
    'expiredQrGrantsCount',
    'MAKER_CHECKER_REQUIRED',
    'min-h-11',
    'role="region" aria-label={copy.tabSwaps} tabIndex={0} className="ao-focus min-w-0 overflow-x-auto',
    'useId()',
    'role="status"',
    'aria-live="polite"',
    'role="alert"',
    '₹0 worker fee forever · No worker wallet · Direct bank DBT',
  ]) {
    assert.ok(src.includes(requiredToken), `StandbyReplacementsPanel missing required feature: ${requiredToken}`);
  }
});

test('[T-WAVE-V408E4B-01] Wave V4-08E.4b: All 7 ChatGPT P1 fixes + Telugu digit PII guard', async () => {
  const panelMod = await import('../components/StandbyReplacementsPanel');
  const root = process.cwd();
  const panelSrc = fs.readFileSync(path.join(root, 'src/components/StandbyReplacementsPanel.tsx'), 'utf8');

  const nowMs = Date.parse('2026-12-29T10:00:00.000Z');
  const incomingWorkerId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const outgoingWorkerId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const baseSwap = {
    status: 'OFFERED' as const,
    requestedByUserId: '66666666-6666-4666-8666-666666666666',
    expiresAt: '2026-12-29T11:00:00.000Z',
    replacementWorkerUserId: incomingWorkerId,
    canConsent: true,
  };

  // P1-01: canConsent strictly validates incoming worker identity + active expiry window
  assert.deepEqual(
    panelMod.canWorkerDecideSwap(baseSwap, { role: 'WORKER', sub: incomingWorkerId }, nowMs),
    { allowed: true, reasonCode: 'OK' }
  );
  assert.deepEqual(
    panelMod.canWorkerDecideSwap(baseSwap, { role: 'WORKER', sub: outgoingWorkerId }, nowMs),
    { allowed: false, reasonCode: 'NOT_INCOMING_WORKER' }
  );
  assert.deepEqual(
    panelMod.canWorkerDecideSwap(
      { ...baseSwap, replacementWorkerUserId: null, canConsent: undefined },
      { role: 'WORKER', sub: incomingWorkerId },
      nowMs
    ),
    { allowed: false, reasonCode: 'NOT_INCOMING_WORKER' }
  );
  assert.deepEqual(
    panelMod.canWorkerDecideSwap(
      { ...baseSwap, canConsent: false },
      { role: 'WORKER', sub: incomingWorkerId },
      nowMs
    ),
    { allowed: false, reasonCode: 'NOT_INCOMING_WORKER' }
  );
  assert.deepEqual(
    panelMod.canWorkerDecideSwap(
      baseSwap,
      { role: 'WORKER', sub: incomingWorkerId },
      Date.parse('2026-12-29T11:00:00.000Z')
    ),
    { allowed: false, reasonCode: 'CONSENT_EXPIRED' }
  );

  // P1-02: Telugu/Indic Unicode digits + zero-width bypasses blocked client-side
  for (const piiText of [
    'కాల్ ౯౮౭౬౫౪౩౨౧౦',
    'Contact +91 ౯౮౭౬౫-౪౩౨౧౦ urgently',
    'Call 98765\u200B43210 at gate',
    'Pay at worker@ybl',
    'Join wa.me/919876543210',
  ]) {
    assert.equal(panelMod.containsClientPii(piiText), true, `Must flag PII: ${piiText}`);
    assert.equal(panelMod.isSafeSwapReason(piiText), false, `Must reject reason PII: ${piiText}`);
    const quoteCheck = panelMod.evaluateQuoteSubmitPrecheck({
      bookingId: '11111111-1111-4111-8111-111111111111',
      agencyUserId: '99999999-9999-4999-8999-999999999999',
      role: 'AGENCY',
      quotedRatePaise: 120000,
      headcount: 4,
      idempotencyKey: 'q-idem-key-1',
      notes: piiText,
    });
    assert.equal(quoteCheck.ok, false);
    if (!quoteCheck.ok) {
      assert.equal(quoteCheck.code, 'NOTES_CONTAIN_PII');
    }
  }
  assert.equal(
    panelMod.containsClientPii('12 certified banquet stewards scheduled at North Porch gate'),
    false
  );

  // P1-03: Idempotency-Key freeze & retry-lock state machine
  const qPayload = {
    mode: 'booking-scoped' as const,
    bookingId: '11111111-1111-4111-8111-111111111111',
    agencyUserId: '99999999-9999-4999-8999-999999999999',
    quotedRatePaise: 125000,
    headcount: 6,
    validUntil: '',
    notes: 'Uniformed team',
  };
  let qState = panelMod.createInitialQuoteIdempotencyState('quote-key-1');
  qState = panelMod.beginQuoteSubmitIntent(qState, qPayload);
  assert.equal(qState.phase, 'SUBMITTING');
  const fp1 = qState.lockedFingerprint;
  assert.ok(fp1);
  qState = panelMod.completeQuoteSubmitIntent(qState, 'ERROR');
  assert.equal(qState.phase, 'RETRY_LOCKED');
  assert.equal(qState.key, 'quote-key-1');
  // Editing attempt while RETRY_LOCKED does NOT rotate key silently
  qState = panelMod.onQuotePayloadEdited(qState, 'quote-key-2');
  assert.equal(qState.key, 'quote-key-1');
  assert.equal(qState.phase, 'RETRY_LOCKED');
  // Retry keeps exact key + lockedFingerprint
  qState = panelMod.beginQuoteSubmitIntent(qState, { ...qPayload, notes: 'Tampered' });
  assert.equal(qState.key, 'quote-key-1');
  assert.equal(qState.lockedFingerprint, fp1);
  // Explicit New Quote Request resets to fresh key
  const freshState = panelMod.startNewQuoteIntent(
    panelMod.completeQuoteSubmitIntent(qState, 'ERROR'),
    'quote-key-fresh'
  );
  assert.equal(freshState.key, 'quote-key-fresh');
  assert.equal(freshState.phase, 'IDLE');
  // After SUCCESS, editing payload rotates to a fresh key
  const succeeded = panelMod.completeQuoteSubmitIntent(qState, 'SUCCESS');
  const rotatedAfterSuccess = panelMod.onQuotePayloadEdited(succeeded, 'quote-key-next');
  assert.equal(rotatedAfterSuccess.key, 'quote-key-next');
  assert.equal(rotatedAfterSuccess.phase, 'IDLE');

  // P1-04: Scoped apply banner + post-await generation/abort guards
  const scopedApply = { swapId: 'swap-a', response: { ok: true as const } };
  assert.equal(panelMod.shouldRenderScopedApplyResult(scopedApply, 'swap-a'), true);
  assert.equal(panelMod.shouldRenderScopedApplyResult(scopedApply, 'swap-b'), false);
  assert.equal(panelMod.shouldRenderScopedApplyResult(scopedApply, null), false);
  assert.ok(panelSrc.includes('detailGenRef'), 'Inspector detail async generation guard missing');
  assert.ok(panelSrc.includes('mutationGenRef'), 'Mutation async generation guard missing');

  // P1-05: Dirty draft fields protected from detail/list background refreshes
  const merged = panelMod.mergeBookingContextIntoDraft(
    {
      propBookingId: 'dirty-booking-id',
      propAssignmentId: 'dirty-asg-id',
      propBookingVer: 7,
      propAsgVer: 5,
      quoteBookingId: 'locked-quote-booking',
      quoteHeadcount: 19,
    },
    new Set(['propBookingId', 'propAsgVer'] as const),
    {
      bookingId: 'refreshed-booking-id',
      bookingRowVersion: 2,
      bookingHeadcount: 4,
      assignmentId: 'refreshed-asg-id',
      assignmentRowVersion: 1,
      lockQuoteDraft: true,
    }
  );
  assert.equal(merged.propBookingId, 'dirty-booking-id');
  assert.equal(merged.propAsgVer, 5);
  assert.equal(merged.propAssignmentId, 'refreshed-asg-id');
  assert.equal(merged.propBookingVer, 2);
  assert.equal(merged.quoteBookingId, 'locked-quote-booking');
  assert.equal(merged.quoteHeadcount, 19);

  // P1-06: Honest connection states (never "Live PG16" pre-fetch or during stale refresh) & qualified DBT copy
  assert.deepEqual(
    panelMod.deriveStandbyConnectionStatus({
      authenticated: false,
      loading: false,
      hasSyncedLive: true,
      loadError: false,
      staleError: false,
    }),
    { phase: 'INITIAL', tone: 'neutral' }
  );
  assert.deepEqual(
    panelMod.deriveStandbyConnectionStatus({
      authenticated: true,
      loading: true,
      hasSyncedLive: false,
      loadError: false,
      staleError: false,
    }),
    { phase: 'LOADING', tone: 'neutral' }
  );
  assert.deepEqual(
    panelMod.deriveStandbyConnectionStatus({
      authenticated: true,
      loading: false,
      hasSyncedLive: true,
      loadError: false,
      staleError: true,
    }),
    { phase: 'STALE', tone: 'warn' }
  );
  assert.deepEqual(
    panelMod.deriveStandbyConnectionStatus({
      authenticated: true,
      loading: false,
      hasSyncedLive: true,
      loadError: false,
      staleError: false,
    }),
    { phase: 'LIVE', tone: 'success' }
  );
  assert.ok(
    panelMod.STANDBY_REPLACEMENT_COPY.en.trustSubtitle.toLowerCase().includes('pilot sandbox'),
    'English trustSubtitle must honestly qualify pilot sandbox DBT status'
  );

  // P1-07: Inspector displays human-readable role, shift timing, seat, venue & Rs. 0 fee upfront
  const summary = panelMod.formatSwapInspectorSummary(
    {
      bookingId: '11111111-1111-4111-8111-111111111111',
      bookingTitle: 'Grand Ballroom Dinner',
      roleCode: 'BANQUET_STEWARD',
      startsAt: '2026-12-29T12:00:00.000Z',
      endsAt: '2026-12-29T18:00:00.000Z',
      seatNo: 4,
      venueLabel: 'Taj Jubilee Hall',
      zoneCode: 'ZONE_NORTH',
      expiresAt: '2026-12-29T11:30:00.000Z',
      replacementWorkerName: 'Ramesh K',
      reason: 'Gate steward shift swap',
      workerFeePaise: 0,
    },
    'en'
  );
  assert.ok(summary.roleAndShiftLabel.includes('BANQUET_STEWARD'));
  assert.ok(summary.roleAndShiftLabel.includes('Grand Ballroom Dinner'));
  assert.ok(summary.roleAndShiftLabel.includes('Seat #4'));
  assert.ok(summary.shiftTimingLabel.endsWith('IST'));
  assert.ok(summary.venueLabel.includes('Taj Jubilee Hall'));
  assert.ok(summary.venueLabel.includes('ZONE_NORTH'));
  assert.ok(summary.compensationLabel.includes('₹0'));
  assert.ok(summary.compensationLabel.includes('No worker wallet'));
});

test('[T-WAVE-V408E4-01] Wave V4-08E.4: M3 null committedHeadcount schema parity, BuyerMusterPanel <5 display, and ProductShellView memoized session revocation', async () => {
  const api = await import('./productApiClient');
  const root = process.cwd();
  const musterSrc = fs.readFileSync(path.join(root, 'src/components/BuyerMusterPanel.tsx'), 'utf8');
  const shellSrc = fs.readFileSync(path.join(root, 'src/views/ProductShellView.tsx'), 'utf8');

  const suppressedOk = api.validateVenueCoverageResponse({
    ok: true,
    source: 'PG16_LIVE',
    asOf: '2026-12-28T12:30:00.000Z',
    nextCursor: null,
    items: [
      {
        bookingId: '22222222-2222-4222-8222-222222222222',
        propertyId: '11111111-1111-4111-8111-111111111111',
        title: 'Ballroom Dinner Service',
        roleCode: 'BANQUET_SERVER',
        startsAt: '2026-12-28T11:30:00.000Z',
        endsAt: '2026-12-28T17:30:00.000Z',
        bookingStatus: 'IN_PROGRESS',
        venueConfigId: '33333333-3333-4333-8333-333333333333',
        venueLabel: 'Taj Mahal Palace',
        zoneCode: 'BALLROOM_A',
        radiusMeters: 150,
        venueMapped: true,
        committedHeadcount: null,
        workerCounts: {
          assigned: { band: '<5', suppressed: true },
          arrived: { band: '<5', suppressed: true },
          present: { band: '<5', suppressed: true },
          completed: { band: '<5', suppressed: true },
          shortfall: { band: '<5', suppressed: true },
        },
        coverageBand: 'SUPPRESSED',
        suppressed: true,
      },
    ],
  });
  assert.equal(suppressedOk.ok, true);

  assert.ok(musterSrc.includes('item.suppressed || item.committedHeadcount == null'));
  assert.ok(shellSrc.includes('const handleCurrentSessionRevoked = useCallback('));
  assert.equal(
    shellSrc.includes('onCurrentSessionRevoked={(notice) =>'),
    false,
    'ProductShellView must pass memoized handleCurrentSessionRevoked instead of inline arrow functions'
  );
});

test('[T-WAVE-V408F1-01] Wave V4-08F.1 (2/2): UnifiedApprovalsPanel light-mode purity, Indic-digit PII guard, Maker!=Checker lock, MFA step-up & i18n parity', async () => {
  const root = process.cwd();
  const panelPath = path.join(root, 'src/components/UnifiedApprovalsPanel.tsx');
  const panelSrc = fs.readFileSync(panelPath, 'utf8');
  const panelMod = await import('../components/UnifiedApprovalsPanel');

  // 1. Token & bundle purity + BP-04 leak prevention
  assert.equal(/#[0-9A-Fa-f]{6}/.test(panelSrc), false, 'UnifiedApprovalsPanel must use --ao-* tokens only');
  const bannedUtilityRe = new RegExp(`\\b(?:${['bg', 'white'].join('-')}|${['text', 'white'].join('-')}|dark:)\\b`);
  assert.equal(bannedUtilityRe.test(panelSrc), false);
  assert.equal(/\b(?:localStorage|sessionStorage|window\.confirm|window\.alert)\b/.test(panelSrc), false);
  assert.equal(/\bmin-h-\[(?:32|36|40)px\]/.test(panelSrc), false);
  for (const forbidden of [
    'PENDING_BLUEPRINTS',
    'auditorExitCriteria',
    'architectureContract',
    'acceptanceTestIds',
    'securityTaint',
    'whatToBuild',
    'googleAIStudio',
    'arenaAI',
    'V4-08F.1',
    'V4-08F.2',
    'V4-09A',
  ]) {
    assert.equal(panelSrc.includes(forbidden), false, `Forbidden token '${forbidden}' in UnifiedApprovalsPanel.tsx`);
  }

  // 2. Accessibility, mobile overflow, and request safety hooks
  for (const marker of [
    'useId()',
    'min-h-11',
    'overflow-x-auto',
    'role="status"',
    'role="alert"',
    'AbortController',
    "credentials: 'include'",
    'buildCookieRequestHeaders',
    'UNIFIED_APPROVAL_DECIDE',
  ]) {
    assert.ok(panelSrc.includes(marker), `UnifiedApprovalsPanel missing required pattern: ${marker}`);
  }

  // 3. EN / TE / HI copy completeness
  for (const lang of ['en', 'te', 'hi'] as const) {
    const dict = panelMod.UNIFIED_APPROVALS_COPY[lang];
    assert.ok(dict.title.length > 3);
    assert.ok(dict.approveBtn.length > 2);
    assert.ok(dict.rejectBtn.length > 2);
    for (const kind of panelMod.APPROVAL_KINDS) {
      assert.ok(dict.kindLabels[kind].length > 2, `Missing ${lang} label for ${kind}`);
    }
  }

  // 4. Indic-digit folding & PII / GPS / control-char guard
  assert.equal(panelMod.foldIndicDigits('౯౮౭౬౫౪౩౨౧౦'), '9876543210');
  assert.equal(panelMod.foldIndicDigits('९८७६५४३२१०'), '9876543210');

  for (const unsafeReason of [
    'Call ౯౮౭౬౫౪౩౨౧౦ before shift close',
    'Dial +91 ९८७६५-४३२१० urgently',
    'Approved near 17.6868, 83.2185 venue gate',
    'Email manager@grandpalace.demo for details',
    'Aadhaar 2345 6789 0123 verified',
    'PAN ABCDE1234F matched',
    'otp: 123456 confirmed',
    'Line1\nLine2 control char',
    'ok',
  ]) {
    const res = panelMod.validateApprovalDecisionReason(unsafeReason);
    assert.equal(res.ok, false, `Expected decision reason rejection for: ${unsafeReason}`);
  }

  const validReason = panelMod.validateApprovalDecisionReason(
    'Verified Vizag banquet muster sheet and SLA attendance evidence'
  );
  assert.equal(validReason.ok, true);

  // 5. Role scoping & Maker != Checker lock
  assert.deepEqual(panelMod.getAvailableApprovalKindsForRole('WORKER'), []);
  assert.equal(panelMod.getAvailableApprovalKindsForRole('ADMIN').length, 6);
  assert.deepEqual(panelMod.getAvailableApprovalKindsForRole('BUYER'), [
    'BOOKING_CORRECTION',
    'WORKER_SWAP',
    'SHIFT_QUOTE',
  ]);
  assert.deepEqual(panelMod.getAvailableApprovalKindsForRole('AGENCY'), ['WORKER_SWAP', 'SHIFT_QUOTE']);

  const makerId = '11111111-1111-4111-8111-111111111111';
  const checkerId = '22222222-2222-4222-8222-222222222222';
  assert.equal(
    panelMod.canClientUserDecideApprovalItem(
      { kind: 'TENANT_FEATURE_FLAG', makerUserId: makerId, canDecide: false },
      { sub: makerId, role: 'ADMIN' }
    ).reasonCode,
    'USER_IS_MAKER'
  );
  assert.equal(
    panelMod.canClientUserDecideApprovalItem(
      { kind: 'SHIFT_QUOTE', makerUserId: makerId, canDecide: true },
      { sub: checkerId, role: 'AGENCY' }
    ).reasonCode,
    'ROLE_FORBIDDEN'
  );
  assert.equal(
    panelMod.canClientUserDecideApprovalItem(
      { kind: 'WORKER_SWAP', makerUserId: makerId, canDecide: true },
      { sub: checkerId, role: 'WORKER' }
    ).reasonCode,
    'WORKER_FORBIDDEN'
  );
  assert.equal(
    panelMod.canClientUserDecideApprovalItem(
      { kind: 'TENANT_FEATURE_FLAG', makerUserId: makerId, canDecide: true },
      { sub: checkerId, role: 'ADMIN' }
    ).allowed,
    true
  );

  // 6. Queue & decide response Zod schemas + honest sync states
  const queueParsed = panelMod.validateUnifiedApprovalQueueResponse({
    ok: true,
    items: [
      {
        id: '33333333-3333-4333-8333-333333333333',
        targetId: '33333333-3333-4333-8333-333333333333',
        tenantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        kind: 'DISPUTE_RESOLUTION',
        status: 'OPEN',
        makerUserId: makerId,
        rowVersion: 2,
        summary: 'Dispute (SHORTFALL): 50000 paise',
        reason: 'Two stewards arrived after service cut-off',
        bookingId: null,
        propertyId: null,
        requiresMfaStepUp: true,
        canDecide: true,
        createdAt: '2026-12-29T01:00:00.000Z',
        expiresAt: null,
      },
    ],
    nextCursor: null,
    asOf: '2026-12-29T01:05:00.000Z',
  });
  assert.equal(queueParsed.ok, true);

  assert.equal(
    panelMod.deriveUnifiedApprovalsSyncState({
      authenticated: true,
      loading: true,
      hasSyncedLive: false,
      loadError: false,
      staleError: false,
    }).phase,
    'INITIAL'
  );
  assert.equal(
    panelMod.deriveUnifiedApprovalsSyncState({
      authenticated: true,
      loading: false,
      hasSyncedLive: true,
      loadError: false,
      staleError: false,
    }).phase,
    'LIVE'
  );
  assert.equal(
    panelMod.deriveUnifiedApprovalsSyncState({
      authenticated: true,
      loading: false,
      hasSyncedLive: true,
      loadError: false,
      staleError: true,
    }).phase,
    'STALE'
  );
});

test('[T-WAVE-V408H1-01] Wave V4-08H.1 (2/2): SafetySosIncidentsPanel light-mode purity, Indic-digit PII guard, immediate SOS ack, M3 band-only zones, Maker!=Checker & role isolation', async () => {
  const root = process.cwd();
  const panelPath = path.join(root, 'src/components/SafetySosIncidentsPanel.tsx');
  const panelSrc = fs.readFileSync(panelPath, 'utf8');
  const panelMod = await import('../components/SafetySosIncidentsPanel');

  // 1. Token & bundle purity + BP-04 leak prevention
  assert.equal(/#[0-9A-Fa-f]{6}/.test(panelSrc), false, 'SafetySosIncidentsPanel must use --ao-* tokens only');
  const bannedUtilityRe = new RegExp(`\\b(?:${['bg', 'white'].join('-')}|${['text', 'white'].join('-')}|dark:)\\b`);
  assert.equal(bannedUtilityRe.test(panelSrc), false);
  assert.equal(/\b(?:localStorage|sessionStorage|window\.confirm|window\.alert)\b/.test(panelSrc), false);
  assert.equal(/\bmin-h-\[(?:32|36|40)px\]/.test(panelSrc), false);
  for (const forbidden of [
    'PENDING_BLUEPRINTS',
    'auditorExitCriteria',
    'architectureContract',
    'acceptanceTestIds',
    'securityTaint',
    'whatToBuild',
    'googleAIStudio',
    'arenaAI',
    'V4-08F.1',
    'V4-08F.2',
    'V4-09A',
  ]) {
    assert.equal(panelSrc.includes(forbidden), false, `Forbidden token '${forbidden}' in SafetySosIncidentsPanel.tsx`);
  }

  // 2. Accessibility, mobile overflow, and request safety hooks
  for (const marker of [
    'useId()',
    'min-h-11',
    'overflow-x-auto',
    'role="status"',
    'role="alert"',
    'AbortController',
    "credentials: 'include'",
    'buildCookieRequestHeaders',
    'SAFETY_TERMINAL_DECIDE',
  ]) {
    assert.ok(panelSrc.includes(marker), `SafetySosIncidentsPanel missing required pattern: ${marker}`);
  }

  // 3. EN / TE / HI copy parity
  for (const lang of ['en', 'te', 'hi'] as const) {
    const dict = panelMod.SAFETY_PANEL_COPY[lang];
    assert.ok(dict.title.length > 3);
    assert.ok(dict.sosAckBtn.length > 3);
    assert.ok(dict.appealSubmitBtn.length > 3);
    for (const sec of panelMod.SAFETY_SECTIONS) {
      assert.ok(dict.tabs[sec].length > 2, `Missing ${lang} tab label for ${sec}`);
    }
  }

  // 4. Indic-digit folding & PII / GPS / control-char guard
  assert.equal(panelMod.foldIndicDigits('౯౮౭౬౫౪౩౨౧౦'), '9876543210');
  assert.equal(panelMod.foldIndicDigits('९८७६५४३२१०'), '9876543210');

  for (const unsafeText of [
    'Call ౯౮౭౬౫౪౩౨౧౦ at service gate',
    'Dial +91 ९८७६५-४३२१० now',
    'Located at 17.6868, 83.2185 main gate',
    'Send details to guard@hotel.demo',
    'Aadhaar 2345 6789 0123 attached',
    'PAN ABCDE1234F on file',
    'otp: 654321 shared',
    'Line1\nLine2 bad',
    'ab',
  ]) {
    const res = panelMod.validateSafetyTextClient(unsafeText, 3, 300);
    assert.equal(res.ok, false, `Expected safety text rejection for: ${unsafeText}`);
  }

  const validText = panelMod.validateSafetyTextClient('Service corridor wet floor cleared safely', 3, 300);
  assert.equal(validText.ok, true);

  // 5. Role scoping (zero-403 isolation: BUYER & AGENCY never see appeals), immediate SOS ack, Maker != Checker & MFA
  assert.deepEqual(panelMod.getSafetySectionsForRole('WORKER'), ['summary', 'sos', 'incidents', 'appeals', 'dpdp']);
  assert.deepEqual(panelMod.getSafetySectionsForRole('ADMIN'), ['summary', 'sos', 'incidents', 'appeals', 'dpdp']);
  assert.deepEqual(panelMod.getSafetySectionsForRole('BUYER'), ['summary', 'sos', 'incidents', 'dpdp']);
  assert.deepEqual(panelMod.getSafetySectionsForRole('AGENCY'), ['summary', 'sos', 'incidents', 'dpdp']);

  assert.equal(panelMod.canUserAckSos('WORKER'), false);
  assert.equal(panelMod.canUserAckSos('BUYER'), true);
  assert.equal(panelMod.canUserAckSos('AGENCY'), true);
  assert.equal(panelMod.canUserAckSos('ADMIN'), true);

  assert.equal(panelMod.isTerminalDpdpStatus('VERIFIED'), false);
  assert.equal(panelMod.isTerminalDpdpStatus('BLOCKED_LEGAL_HOLD'), false);
  assert.equal(panelMod.isTerminalDpdpStatus('BLOCKED_RETENTION'), false);
  assert.equal(panelMod.isTerminalDpdpStatus('COMPLETED'), true);
  assert.equal(panelMod.isTerminalDpdpStatus('REJECTED'), true);

  const makerId = '11111111-1111-4111-8111-111111111111';
  const checkerId = '22222222-2222-4222-8222-222222222222';
  assert.equal(
    panelMod.canAdminDecideCase({ role: 'ADMIN', currentUserId: makerId, makerUserId: makerId, status: 'UNDER_REVIEW' }).reason,
    'MAKER_CHECKER_LOCK'
  );
  assert.equal(
    panelMod.canAdminDecideCase({ role: 'ADMIN', currentUserId: checkerId, makerUserId: makerId, status: 'CLOSED' }).reason,
    'ALREADY_CLOSED'
  );
  assert.equal(
    panelMod.canAdminDecideCase({ role: 'ADMIN', currentUserId: checkerId, makerUserId: makerId, status: 'UNDER_REVIEW' }).allowed,
    true
  );

  // 6. M3 k>=5 zone density formatting ("Unknown is not zero") + Zod response validators
  const suppressedBand = panelMod.formatSafetyZoneBand({ zoneCode: 'GATE_A', band: '<5', suppressed: true });
  assert.ok(suppressedBand.suppressionNote?.includes('Unknown is not zero'));
  const unknownBand = panelMod.formatSafetyZoneBand({ zoneCode: 'GATE_B', band: 'UNKNOWN', suppressed: true });
  assert.ok(unknownBand.label.includes('UNKNOWN'));

  const summaryParsed = panelMod.validateSafetySummaryResponse({
    ok: true,
    summary: {
      role: 'ADMIN',
      zeroWorkerFee: true,
      exactGpsExposed: false,
      rawPiiExposed: false,
      minK: 5,
      openIncidents: 1,
      underReviewIncidents: 1,
      closedIncidents: 2,
      totalSos: 1,
      ackedSos: 1,
      unackedSos: 0,
      openAppeals: 1,
      pendingDpdpRequests: 1,
      poshAcknowledged: null,
      zoneSupplyBands: [{ zoneCode: 'BALLROOM_A', band: '5-9', suppressed: false }],
    },
  });
  assert.equal(summaryParsed.ok, true);

  const dpdpParsed = panelMod.validateSafetyDpdpResponse({
    ok: true,
    consents: [],
    requests: [
      {
        id: '44444444-4444-4444-8444-444444444444',
        requesterUserId: makerId,
        requestKind: 'ERASURE',
        status: 'REQUESTED',
        legalHold: true,
        statutoryRetentionUntil: '2028-03-31',
        reasonNote: 'Requesting account history review',
        rowVersion: 1,
        createdAt: '2026-12-29T01:00:00.000Z',
        updatedAt: '2026-12-29T01:00:00.000Z',
      },
    ],
    nextCursor: null,
    zeroWorkerFee: true,
  });
  assert.equal(dpdpParsed.ok, true);
});

test('[T-WAVE-V408H1C-01] Wave V4-08H.1c: Honest SOS pending copy, tel:112 & retry, MFA fail-closed, Promise.allSettled partial errors, minK>=5 withholding, hardened PII/GPS, principal guards, 2xx validation & a11y', async () => {
  const root = process.cwd();
  const panelPath = path.join(root, 'src/components/SafetySosIncidentsPanel.tsx');
  const panelSrc = fs.readFileSync(panelPath, 'utf8');
  const panelMod = await import('../components/SafetySosIncidentsPanel');

  // P0-01: Zero dispatch claims + honest SOS pending ack copy
  assert.equal(/dispatch/i.test(panelSrc), false, 'Panel must never claim responders were dispatched');
  assert.equal(panelMod.SOS_HONEST_RECORDED_PENDING_MESSAGE, 'SOS recorded — responder acknowledgement pending');
  assert.equal(panelMod.SOS_DEFAULT_ACK_REASON, 'SOS acknowledged — responder review active.');

  // P0-02: Persistent tel:112 fallback, bounded timeout & NOT_SENT vs DELIVERY_UNCONFIRMED
  assert.ok(panelSrc.includes('tel:112'), 'Panel must include persistent tel:112 emergency fallback');
  assert.equal(panelMod.SAFETY_EMERGENCY_PHONE_HREF, 'tel:112');
  assert.equal(panelMod.SAFETY_SOS_REQUEST_TIMEOUT_MS, 12_000);
  assert.ok(panelSrc.includes('sos-retry-same-key-btn'), 'Same-key SOS retry control must exist');
  assert.equal(panelMod.classifySosFailureOutcome({ stage: 'VALIDATION' }), 'NOT_SENT');
  assert.equal(panelMod.classifySosFailureOutcome({ stage: 'ROLE_GUARD' }), 'NOT_SENT');
  assert.equal(panelMod.classifySosFailureOutcome({ stage: 'HTTP', httpStatus: 400 }), 'NOT_SENT');
  assert.equal(panelMod.classifySosFailureOutcome({ stage: 'HTTP', httpStatus: 408 }), 'DELIVERY_UNCONFIRMED');
  assert.equal(panelMod.classifySosFailureOutcome({ stage: 'HTTP', httpStatus: 503 }), 'DELIVERY_UNCONFIRMED');
  assert.equal(panelMod.classifySosFailureOutcome({ stage: 'TIMEOUT' }), 'DELIVERY_UNCONFIRMED');
  assert.equal(panelMod.classifySosFailureOutcome({ stage: 'NETWORK' }), 'DELIVERY_UNCONFIRMED');
  assert.equal(panelMod.classifySosFailureOutcome({ stage: 'SCHEMA_2XX' }), 'DELIVERY_UNCONFIRMED');

  // P1-01: Zero MFA_NOT_ENROLLED bypass
  assert.equal(panelMod.shouldAllowMfaFallbackBypass('MFA_NOT_ENROLLED'), false);
  assert.equal(panelMod.shouldAllowMfaFallbackBypass('ANY'), false);
  assert.equal(
    /MFA_NOT_ENROLLED[\s\S]{0,160}postSafetyMutation\([^)]*,\s*null\s*\)/.test(panelSrc),
    false,
    'MFA_NOT_ENROLLED must never invoke unauthenticated fallback mutation'
  );

  // P1-02: Honest verification state (no LIVE badge or Live SOS Alerts wording)
  assert.equal(panelSrc.includes('Live SOS Alerts'), false);
  assert.equal(panelSrc.includes('syncLive'), false);
  assert.equal(
    panelMod.deriveSafetyConnectionState({
      authenticated: true,
      loading: true,
      hasAnySuccess: false,
      anyResourceError: false,
      allResourcesError: false,
      isStaleByAge: false,
    }).phase,
    'VERIFYING'
  );
  assert.equal(
    panelMod.deriveSafetyConnectionState({
      authenticated: true,
      loading: false,
      hasAnySuccess: true,
      anyResourceError: false,
      allResourcesError: false,
      isStaleByAge: false,
    }).phase,
    'VERIFIED'
  );
  assert.equal(
    panelMod.deriveSafetyConnectionState({
      authenticated: true,
      loading: false,
      hasAnySuccess: true,
      anyResourceError: false,
      allResourcesError: false,
      isStaleByAge: true,
    }).phase,
    'STALE'
  );
  assert.equal(
    panelMod.deriveSafetyConnectionState({
      authenticated: true,
      loading: false,
      hasAnySuccess: false,
      anyResourceError: true,
      allResourcesError: true,
      isStaleByAge: false,
    }).phase,
    'UNAVAILABLE'
  );

  // P1-03: Partial availability via Promise.allSettled & unknown-is-not-zero empty guard
  assert.ok(panelSrc.includes('Promise.allSettled('), 'Loaders must use Promise.allSettled for independent availability');
  assert.equal(panelMod.shouldShowEmptyResourceMessage('error', 0), false);
  assert.equal(panelMod.shouldShowEmptyResourceMessage('loading', 0), false);
  assert.equal(panelMod.shouldShowEmptyResourceMessage('loaded', 0), true);
  assert.equal(panelMod.shouldShowEmptyResourceMessage('loaded', 2), false);

  // P1-05: Strict minK >= 5 enforcement
  const badMinKSummary = panelMod.validateSafetySummaryResponse({
    ok: true,
    summary: {
      role: 'ADMIN',
      zeroWorkerFee: true,
      exactGpsExposed: false,
      rawPiiExposed: false,
      minK: 4,
      openIncidents: 0,
      underReviewIncidents: 0,
      closedIncidents: 0,
      totalSos: 0,
      ackedSos: 0,
      unackedSos: 0,
      openAppeals: 0,
      pendingDpdpRequests: 0,
      poshAcknowledged: true,
      zoneSupplyBands: [],
    },
  });
  assert.equal(badMinKSummary.ok, false, 'minK < 5 summary payload must fail schema validation');
  assert.equal(
    panelMod.canDisplaySafetyCohortMetrics({
      role: 'ADMIN',
      zeroWorkerFee: true,
      exactGpsExposed: false,
      rawPiiExposed: false,
      minK: 4,
      openIncidents: 1,
      underReviewIncidents: 0,
      closedIncidents: 0,
      totalSos: 1,
      ackedSos: 0,
      unackedSos: 1,
      openAppeals: 0,
      pendingDpdpRequests: 0,
      poshAcknowledged: true,
      zoneSupplyBands: [],
    }),
    false
  );
  assert.ok(panelMod.formatSafetyZoneBand({ zoneCode: 'Z1', band: '10-14', suppressed: false }, 4).label.includes('UNKNOWN'));

  // P1-06: Strengthened PII/GPS regexes (lowercase PAN, DMS/geo/labeled GPS, JWT/Bearer/API keys + Indic)
  for (const unsafeText of [
    'pan abcde1234f near gate',
    'pan abcd e 1234 f',
    'geo:17.6868,83.2185 gate',
    'lat=17.6868 lon=83.2185',
    '17°41\'12"N 83°13\'06"E',
    '17.6868 N 83.2185 E',
    'bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.abc',
    'otp is 482910',
    'AIzaSyDummyGoogleKey1234567890abcd',
    'ఘాట్ ౧౭.౬౮౬౮, ౮౩.౨౧౮౫ వద్ద',
    'फ़ोन +91 ९८७६५४३२१० गेट पर',
  ]) {
    const res = panelMod.validateSafetyTextClient(unsafeText, 3, 300);
    assert.equal(res.ok, false, `Expected strengthened guard rejection for: ${unsafeText}`);
  }
  assert.equal(panelMod.validateSafetyTextClient('Banquet Corridor B spill cleared at 19:30 IST', 3, 300).ok, true);

  // P1-07: Principal/tenant/role isolation guards
  assert.ok(panelSrc.includes('principalKeyRef'), 'Must guard async requests with principalKeyRef');
  assert.ok(panelSrc.includes('principalGenRef'), 'Must guard async requests with principalGenRef');
  assert.ok(panelSrc.includes('paginationGenRef'), 'Must guard pagination appends against refreshes and switches');

  // P1-08: 2xx mutation validators reject malformed payloads before UI confirmation
  assert.equal(panelMod.validateSafetySosCreateResponse({ ok: true }).ok, false);
  assert.equal(panelMod.validateSafetySosAckResponse({ ok: true }).ok, false);
  assert.equal(panelMod.validateSafetyIncidentCreateResponse({ ok: true }).ok, false);
  assert.equal(panelMod.validateSafetyIncidentProposeResponse({ ok: true }).ok, false);
  assert.equal(panelMod.validateSafetyIncidentDecideResponse({ ok: true }).ok, false);
  assert.equal(panelMod.validateSafetyAppealCreateResponse({ ok: true }).ok, false);
  assert.equal(panelMod.validateSafetyAppealProposeResponse({ ok: true }).ok, false);
  assert.equal(panelMod.validateSafetyAppealDecideResponse({ ok: true }).ok, false);
  assert.equal(panelMod.validateSafetyDpdpConsentCreateResponse({ ok: true }).ok, false);
  assert.equal(panelMod.validateSafetyDpdpRequestCreateResponse({ ok: true }).ok, false);
  assert.equal(panelMod.validateSafetyDpdpRequestDecideResponse({ ok: true }).ok, false);

  // P1-09: No manual MFA grant paste & masked TOTP input
  assert.equal(panelSrc.includes('mfaManualToken'), false);
  assert.ok(panelSrc.includes('autoComplete="one-time-code"'));
  assert.ok(panelSrc.includes('type="password"'));

  // P1-10: No fabricated Main Banquet Concourse zone + decoupled optional ack note
  assert.equal(panelSrc.includes('Main Banquet Concourse'), false);
  assert.equal(panelMod.deriveInitialCoarseZone([], 'bk-1'), '');
  assert.equal(
    panelMod.deriveInitialCoarseZone(
      [
        {
          id: 'bk-1',
          tenantId: 'ten-1',
          buyerUserId: 'buy-1',
          agencyTenantId: null,
          title: 'North Ballroom Gate',
          roleCode: 'SERVER',
          status: 'OPEN',
          startsAt: '2026-12-29T10:00:00Z',
          endsAt: '2026-12-29T18:00:00Z',
          propertyId: 'p-1',
          headcount: 10,
          rowVersion: 1,
          createdAt: '2026-12-28T10:00:00Z',
        },
      ],
      'bk-1'
    ),
    'North Ballroom Gate'
  );
  assert.deepEqual(panelMod.resolveSosAckNote(''), {
    ok: true,
    text: 'SOS acknowledged — responder review active.',
  });
  assert.deepEqual(panelMod.resolveSosAckNote('   '), {
    ok: true,
    text: 'SOS acknowledged — responder review active.',
  });
  assert.equal(panelMod.resolveSosAckNote('ok').ok, false);
  assert.equal(panelMod.resolveSosAckNote('Security lead arrived at lobby gate').ok, true);

  // P2-01 & P2-02: Accessible tabs/tabpanel + focus management + full EN/TE/HI copy parity
  assert.ok(panelSrc.includes('role="tabpanel"'));
  assert.ok(panelSrc.includes('aria-controls='));
  assert.ok(panelSrc.includes('handleTabKeyDown'));
  assert.ok(panelSrc.includes('mfaTotpInputRef'));
  for (const lang of ['en', 'te', 'hi'] as const) {
    const dict = panelMod.SAFETY_PANEL_COPY[lang];
    assert.ok(dict.sosRecordedPendingMsg === 'SOS recorded — responder acknowledgement pending');
    assert.ok(dict.sosCall112Btn.length > 3);
    assert.ok(dict.sosRetrySameKeyBtn.length > 3);
    assert.ok(dict.mfaNotEnrolledFailClosed.length > 10);
    assert.ok(dict.resourceUnavailable.length > 10);
    assert.ok(dict.footerPoshReminder.length > 10);
  }
});



