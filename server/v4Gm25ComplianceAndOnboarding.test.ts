import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COMPLIANCE_WORKER_FEE_PAISE,
  containsRawPiiOrUnmaskedId,
  evaluateStatutoryComplianceGate,
  formatPaiseToInrBigInt,
  validateMaskedStatutoryIdentifier,
  type StatutoryComplianceGateInput,
} from '../src/domain/gm25/gm25ComplianceGates';
import {
  GM25_MIN_COHORT_K,
  SCORECARD_WORKER_FEE_PAISE,
  bpsToPercentDisplay,
  evaluateAgencyScorecard,
  type AgencyShiftObservation,
} from '../src/domain/gm25/gm25AgencyScorecard';
import {
  BULK_ONBOARDING_WORKER_FEE_PAISE,
  deterministicIdentityHash,
  neutralizeCsvFormulaInjection,
  validateBulkCrewOnboardingCsv,
} from '../src/domain/gm25/gm25BulkOnboarding';

const ROOT = path.resolve(import.meta.dirname, '..');
const MODULE_PATHS = [
  path.join(ROOT, 'src', 'domain', 'gm25', 'gm25ComplianceGates.ts'),
  path.join(ROOT, 'src', 'domain', 'gm25', 'gm25AgencyScorecard.ts'),
  path.join(ROOT, 'src', 'domain', 'gm25', 'gm25BulkOnboarding.ts'),
];

function makeValidComplianceInput(): StatutoryComplianceGateInput {
  return {
    tenantId: 'tenant-hotel-hyd-01',
    agencyId: 'agency-sri-balaji-01',
    bookingId: 'bk-gm25-101',
    expectedWagePeriod: '2026-12',
    workerFeePaise: COMPLIANCE_WORKER_FEE_PAISE,
    pfChallan: {
      trrn: 'TRRN1052612000123',
      wagePeriod: '2026-12',
      paymentStatus: 'PAID',
      expectedRemittancePaise: 120_000n,
      remittedPaise: 120_000n,
    },
    esicChallan: {
      challanNo: 'ESIC2612000889',
      wagePeriod: '2026-12',
      paymentStatus: 'SETTLED',
      expectedRemittancePaise: 32_500n,
      remittedPaise: 32_500n,
    },
    requireEsic: true,
    deployedWorkers: [
      { workerId: 'wkr-01', uanMasked: 'UAN-XXXX-XXXX-4321', esicMasked: 'ESIC-XXXXXX-1122' },
      { workerId: 'wkr-02', uanMasked: 'UAN-XXXX-XXXX-8765', esicMasked: 'ESIC-XXXXXX-3344' },
    ],
    coveredWorkers: [
      {
        workerId: 'wkr-01',
        uanMasked: 'UAN-XXXX-XXXX-4321',
        esicMasked: 'ESIC-XXXXXX-1122',
        pfContributedPaise: 60_000n,
        esicContributedPaise: 16_250n,
        active: true,
      },
      {
        workerId: 'wkr-02',
        uanMasked: 'UAN-XXXX-XXXX-8765',
        esicMasked: 'ESIC-XXXXXX-3344',
        pfContributedPaise: 60_000n,
        esicContributedPaise: 16_250n,
        active: true,
      },
    ],
  };
}

// ── STATUTORY COMPLIANCE GATES TESTS (1–7) ──

test('[PACK-W131-01] Statutory gate clears valid PAID/SETTLED EPFO TRRN & ESIC challans with full masked worker coverage', () => {
  const res = evaluateStatutoryComplianceGate(makeValidComplianceInput());
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.value.gateStatus, 'CLEARED');
    assert.equal(res.value.pfRemittedPaise, 120_000n);
    assert.equal(res.value.pfRemittedInr, '₹1,200.00');
    assert.equal(res.value.esicRemittedInr, '₹325.00');
    assert.equal(res.value.verifiedCoveredCount, 2);
    assert.equal(res.value.workerFeePaise, 0n);
    assert.equal(Object.isFrozen(res.value), true);
  }
});

test('[PACK-W131-02] Rejects unpaid, pending, failed, and underpaid EPFO/ESIC challans fail-closed', () => {
  const base = makeValidComplianceInput();
  const r1 = evaluateStatutoryComplianceGate({
    ...base,
    pfChallan: { ...base.pfChallan, paymentStatus: 'UNPAID' },
  });
  assert.equal(r1.ok, false);
  if (!r1.ok) assert.equal(r1.code, 'UNPAID_CHALLAN');

  const r2 = evaluateStatutoryComplianceGate({
    ...base,
    esicChallan: { ...base.esicChallan!, paymentStatus: 'PENDING' },
  });
  assert.equal(r2.ok, false);
  if (!r2.ok) assert.equal(r2.code, 'UNPAID_CHALLAN');

  const r3 = evaluateStatutoryComplianceGate({
    ...base,
    pfChallan: { ...base.pfChallan, remittedPaise: 119_999n },
  });
  assert.equal(r3.ok, false);
  if (!r3.ok) assert.equal(r3.code, 'UNDERPAID_REMITTANCE');
});

test('[PACK-W131-03] Rejects mismatched EPFO/ESIC wage periods and invalid calendar period strings', () => {
  const base = makeValidComplianceInput();
  const r1 = evaluateStatutoryComplianceGate({
    ...base,
    pfChallan: { ...base.pfChallan, wagePeriod: '2026-11' },
  });
  assert.equal(r1.ok, false);
  if (!r1.ok) assert.equal(r1.code, 'WAGE_PERIOD_MISMATCH');

  const r2 = evaluateStatutoryComplianceGate({
    ...base,
    esicChallan: { ...base.esicChallan!, wagePeriod: '2026-11' },
  });
  assert.equal(r2.ok, false);
  if (!r2.ok) assert.equal(r2.code, 'WAGE_PERIOD_MISMATCH');

  const r3 = evaluateStatutoryComplianceGate({ ...base, expectedWagePeriod: '2026-13' });
  assert.equal(r3.ok, false);
  if (!r3.ok) assert.equal(r3.code, 'INVALID_WAGE_PERIOD');
});

test('[PACK-W131-04] Rejects missing worker coverage, inactive coverage, and zero contribution entries', () => {
  const base = makeValidComplianceInput();
  const missingWorker = {
    ...base,
    coveredWorkers: [base.coveredWorkers[0]],
  };
  const r1 = evaluateStatutoryComplianceGate(missingWorker);
  assert.equal(r1.ok, false);
  if (!r1.ok) assert.equal(r1.code, 'MISSING_WORKER_COVERAGE');

  const inactiveWorker = {
    ...base,
    coveredWorkers: [base.coveredWorkers[0], { ...base.coveredWorkers[1], active: false }],
  };
  const r2 = evaluateStatutoryComplianceGate(inactiveWorker);
  assert.equal(r2.ok, false);
  if (!r2.ok) assert.equal(r2.code, 'INACTIVE_WORKER_COVERAGE');

  const zeroContrib = {
    ...base,
    coveredWorkers: [base.coveredWorkers[0], { ...base.coveredWorkers[1], pfContributedPaise: 0n }],
  };
  const r3 = evaluateStatutoryComplianceGate(zeroContrib);
  assert.equal(r3.ok, false);
  if (!r3.ok) assert.equal(r3.code, 'MISSING_WORKER_COVERAGE');
});

test('[PACK-W131-05] Rejects negative or non-BigInt remittance amounts and non-zero workerFeePaise', () => {
  const base = makeValidComplianceInput();
  const r1 = evaluateStatutoryComplianceGate({
    ...base,
    pfChallan: { ...base.pfChallan, remittedPaise: -100n },
  });
  assert.equal(r1.ok, false);
  if (!r1.ok) assert.equal(r1.code, 'INVALID_BIGINT_AMOUNT');

  const r2 = evaluateStatutoryComplianceGate({
    ...base,
    pfChallan: {
      ...base.pfChallan,
      remittedPaise: 120000 as unknown as bigint,
    },
  });
  assert.equal(r2.ok, false);
  if (!r2.ok) assert.equal(r2.code, 'INVALID_BIGINT_AMOUNT');

  const badFee = evaluateStatutoryComplianceGate({
    ...base,
    workerFeePaise: 1n,
  });
  assert.equal(badFee.ok, false);
  if (!badFee.ok) assert.equal(badFee.code, 'WORKER_FEE_FORBIDDEN');
});

test('[PACK-W131-06] Rejects raw unmasked 12-digit UANs and ESIC numbers without leaking raw digits in errors', () => {
  const rawUan = '101234567890';
  const rawDashedUan = '1012-3456-7890';
  const uanCheck = validateMaskedStatutoryIdentifier(rawUan, 'EPFO_UAN');
  assert.equal(uanCheck.ok, false);
  if (!uanCheck.ok) {
    assert.equal(uanCheck.code, 'UNMASKED_PII_REJECTED');
    assert.equal(uanCheck.message.includes('1012'), false);
  }

  const base = makeValidComplianceInput();
  const r = evaluateStatutoryComplianceGate({
    ...base,
    deployedWorkers: [
      { workerId: 'wkr-01', uanMasked: rawDashedUan, esicMasked: 'ESIC-XXXXXX-1122' },
    ],
    coveredWorkers: [
      {
        workerId: 'wkr-01',
        uanMasked: rawDashedUan,
        esicMasked: 'ESIC-XXXXXX-1122',
        pfContributedPaise: 120_000n,
        esicContributedPaise: 32_500n,
        active: true,
      },
    ],
  });
  assert.equal(r.ok, false);
  if (!r.ok) {
    assert.equal(r.code, 'UNMASKED_PII_REJECTED');
    assert.equal(r.message.includes('1012'), false);
  }
});

test('[PACK-W131-07] BigInt paise INR formatter handles large lakh/crore values accurately without float drift', () => {
  assert.equal(formatPaiseToInrBigInt(0n), '₹0.00');
  assert.equal(formatPaiseToInrBigInt(12_345_678_901n), '₹12,34,56,789.01');
  assert.equal(containsRawPiiOrUnmaskedId('UAN-XXXX-XXXX-4321'), false);
  assert.equal(containsRawPiiOrUnmaskedId('ABCDE1234F'), true);
});

// ── AGENCY SCORECARD (M3 k >= 5) TESTS (8–12) ──

function makeSampleObservations(count: number, noShowIndices: number[] = []): AgencyShiftObservation[] {
  return Array.from({ length: count }, (_, idx) => {
    const isNoShow = noShowIndices.includes(idx);
    return {
      workerCohortKey: `cohort-wkr-${String(idx + 1).padStart(3, '0')}`,
      outcome: isNoShow ? 'NO_SHOW' : 'SHOWED_UP',
      standbyDispatched: isNoShow,
      standbyDispatchMinutes: isNoShow ? 18 : undefined,
      slaCompliant: !isNoShow || idx % 2 === 0,
    };
  });
}

test('[PACK-W131-08] M3 aggregation k>=5 threshold suppresses cohortSize 0..4 and repeated <5 distinct workers', () => {
  for (const k of [0, 1, 2, 3, 4]) {
    const res = evaluateAgencyScorecard({
      tenantId: 'tenant-hotel-bom-01',
      agencyId: 'agency-01',
      cohortPeriod: '2026-12',
      workerFeePaise: SCORECARD_WORKER_FEE_PAISE,
      observations: makeSampleObservations(k),
    });
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.code, 'INSUFFICIENT_COHORT');
      assert.equal(res.suppressed, true);
      assert.equal(res.minimumCohortK, GM25_MIN_COHORT_K);
      assert.equal(res.cohortSize, k);
    }
  }

  // 6 observations across only 4 distinct workers must still suppress under M3 k>=5
  const repeatedWorkers: AgencyShiftObservation[] = [
    ...makeSampleObservations(4),
    { workerCohortKey: 'cohort-wkr-001', outcome: 'SHOWED_UP', slaCompliant: true },
    { workerCohortKey: 'cohort-wkr-002', outcome: 'SHOWED_UP', slaCompliant: true },
  ];
  const repeatedRes = evaluateAgencyScorecard({
    tenantId: 'tenant-hotel-bom-01',
    agencyId: 'agency-01',
    cohortPeriod: '2026-12',
    workerFeePaise: SCORECARD_WORKER_FEE_PAISE,
    observations: repeatedWorkers,
  });
  assert.equal(repeatedRes.ok, false);
  if (!repeatedRes.ok) {
    assert.equal(repeatedRes.code, 'INSUFFICIENT_COHORT');
    assert.equal(repeatedRes.suppressed, true);
    assert.equal(repeatedRes.cohortSize, 4);
  }
});

test('[PACK-W131-09] Agency scorecard passes cleanly at exact k=5 boundary with BigInt bps math', () => {
  const res = evaluateAgencyScorecard({
    tenantId: 'tenant-hotel-bom-01',
    agencyId: 'agency-01',
    cohortPeriod: '2026-12',
    standbySlaMinutes: 30,
    workerFeePaise: 0n,
    observations: makeSampleObservations(5, [1]), // 4 showed up, 1 no-show replaced in 18m (SLA true), 1 SLA false? idx=1 odd -> slaCompliant=false
  });
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.value.suppressed, false);
    assert.equal(res.value.cohortSize, 5);
    assert.equal(res.value.attendanceRateBps, 8_000);
    assert.equal(res.value.noShowRateBps, 2_000);
    assert.equal(res.value.attendanceRateBps + res.value.noShowRateBps, 10_000);
    assert.equal(res.value.standbySpeedComplianceBps, 10_000);
    assert.equal(res.value.standbyAvgDispatchMinutesRounded, 18);
    assert.equal(res.value.slaCompletionBps, 8_000);
    // 8000*0.45 + 10000*0.35 + 8000*0.20 = 3600 + 3500 + 1600 = 8700 bps
    assert.equal(res.value.overallScoreBps, 8_700);
    assert.equal(res.value.overallScorePct, '87.00%');
    assert.equal(res.value.tier, 'SILVER');
    assert.equal(res.value.workerFeePaise, 0n);
  }
});

test('[PACK-W131-10] Agency scorecard penalizes slow/unreplaced standby and tiers GOLD/WATCHLIST accurately', () => {
  const slowObs: AgencyShiftObservation[] = [
    { workerCohortKey: 'w-1', outcome: 'NO_SHOW', standbyDispatched: false, slaCompliant: false },
    { workerCohortKey: 'w-2', outcome: 'NO_SHOW', standbyDispatched: true, standbyDispatchMinutes: 45, slaCompliant: false },
    { workerCohortKey: 'w-3', outcome: 'NO_SHOW', standbyDispatched: true, standbyDispatchMinutes: 25, slaCompliant: false },
    { workerCohortKey: 'w-4', outcome: 'SHOWED_UP', slaCompliant: true },
    { workerCohortKey: 'w-5', outcome: 'SHOWED_UP', slaCompliant: true },
  ];
  const res = evaluateAgencyScorecard({
    tenantId: 'tenant-01',
    agencyId: 'agency-slow',
    cohortPeriod: '2026-12',
    standbySlaMinutes: 30,
    workerFeePaise: 0n,
    observations: slowObs,
  });
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.value.attendanceRateBps, 4_000);
    assert.equal(res.value.noShowRateBps, 6_000);
    // 1 of 3 no-shows replaced on time => round(10000/3) = 3333 bps
    assert.equal(res.value.standbySpeedComplianceBps, 3_333);
    assert.equal(res.value.slaCompletionBps, 4_000);
    // (4000*45 + 3333*35 + 4000*20 + 50) / 100 = (180000 + 116655 + 80000 + 50)/100 = 3767
    assert.equal(res.value.overallScoreBps, 3_767);
    assert.equal(res.value.tier, 'WATCHLIST');
  }
});

test('[PACK-W131-11] Agency scorecard rejects raw worker PII/GPS and leaks zero worker cohort keys in output', () => {
  const piiObs = makeSampleObservations(5);
  piiObs[2] = {
    workerCohortKey: '+919876543210',
    outcome: 'SHOWED_UP',
    slaCompliant: true,
  };
  const r1 = evaluateAgencyScorecard({
    tenantId: 'tenant-01',
    agencyId: 'agency-01',
    cohortPeriod: '2026-12',
    workerFeePaise: 0n,
    observations: piiObs,
  });
  assert.equal(r1.ok, false);
  if (!r1.ok) assert.equal(r1.code, 'RAW_PII_FORBIDDEN');

  const gpsObs = makeSampleObservations(5);
  gpsObs[0] = {
    workerCohortKey: '17.4432,78.3812',
    outcome: 'SHOWED_UP',
    slaCompliant: true,
  };
  const r2 = evaluateAgencyScorecard({
    tenantId: 'tenant-01',
    agencyId: 'agency-01',
    cohortPeriod: '2026-12',
    workerFeePaise: 0n,
    observations: gpsObs,
  });
  assert.equal(r2.ok, false);
  if (!r2.ok) assert.equal(r2.code, 'RAW_PII_FORBIDDEN');

  // Verify clean output contains zero worker keys
  const cleanRes = evaluateAgencyScorecard({
    tenantId: 'tenant-01',
    agencyId: 'agency-01',
    cohortPeriod: '2026-12',
    workerFeePaise: 0n,
    observations: makeSampleObservations(5),
  });
  assert.equal(cleanRes.ok, true);
  if (cleanRes.ok) {
    const serialized = JSON.stringify(cleanRes.value, (_k, v) =>
      typeof v === 'bigint' ? v.toString() : v
    );
    assert.equal(serialized.includes('cohort-wkr-'), false);
    assert.equal(bpsToPercentDisplay(9250), '92.50%');
  }
});

test('[PACK-W131-12] Agency scorecard rejects non-zero workerFeePaise and negative dispatch latency', () => {
  const feeErr = evaluateAgencyScorecard({
    tenantId: 'tenant-01',
    agencyId: 'agency-01',
    cohortPeriod: '2026-12',
    workerFeePaise: 500n,
    observations: makeSampleObservations(5),
  });
  assert.equal(feeErr.ok, false);
  if (!feeErr.ok) assert.equal(feeErr.code, 'WORKER_FEE_FORBIDDEN');

  const obs = makeSampleObservations(5, [0]);
  obs[0] = { ...obs[0], standbyDispatchMinutes: -5 };
  const negErr = evaluateAgencyScorecard({
    tenantId: 'tenant-01',
    agencyId: 'agency-01',
    cohortPeriod: '2026-12',
    workerFeePaise: 0n,
    observations: obs,
  });
  assert.equal(negErr.ok, false);
  if (!negErr.ok) assert.equal(negErr.code, 'INVALID_OBSERVATION');
});

// ── MULTILINGUAL BULK ONBOARDING CSV TESTS (13–22) ──

test('[PACK-W131-13] Parses English CSV roster via Zod and masks Aadhaar, PAN, and mobile strictly', () => {
  const csv = [
    'Name,Phone,Role,City,Aadhaar,PAN',
    'Ramesh Kumar,9876543210,Steward,Hyderabad,2345 6789 0123,ABCDE1234F',
    'Lakshmi Devi,+91 9123456789,Chef,Bengaluru,345678901234,PQRSX5678K',
  ].join('\n');

  const res = validateBulkCrewOnboardingCsv(csv, { locale: 'EN', requireAadhaar: true, requirePan: true });
  assert.equal(res.ok, true);
  assert.equal(res.validRows.length, 2);
  assert.equal(res.workerFeePaise, BULK_ONBOARDING_WORKER_FEE_PAISE);
  assert.equal(res.validRows[0].role, 'STEWARD');
  assert.equal(res.validRows[0].mobileMasked, '+91-XXXXXX3210');
  assert.equal(res.validRows[0].aadhaarMasked, 'XXXX-XXXX-0123');
  assert.equal(res.validRows[0].panMasked, 'XXXXXX234F');

  const serialized = JSON.stringify(res, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
  assert.equal(serialized.includes('9876543210'), false);
  assert.equal(serialized.includes('234567890123'), false);
  assert.equal(serialized.includes('ABCDE1234F'), false);
});

test('[PACK-W131-14] Supports Telugu (TE) CSV headers, role aliases, and Telugu digits', () => {
  const csv = [
    'పేరు,ఫోన్,పాత్ర,నగరం,ఆధార్',
    'వెంకటేష్ రావు,౯౮౭౬౫౪౩౨౧౦,స్టీవర్డ్,విశాఖపట్నం,234567890123',
    'సునీత,9123456780,వంటమనిషి,హైదరాబాద్,345678901234',
  ].join('\n');

  const res = validateBulkCrewOnboardingCsv(csv, { locale: 'TE', requireAadhaar: true });
  assert.equal(res.ok, true);
  assert.equal(res.locale, 'TE');
  assert.equal(res.validRows.length, 2);
  assert.equal(res.validRows[0].role, 'STEWARD');
  assert.equal(res.validRows[0].mobileMasked, '+91-XXXXXX3210');
  assert.equal(res.validRows[1].role, 'CHEF');
});

test('[PACK-W131-15] Supports Hindi (HI) CSV headers, role aliases, and Devanagari digits', () => {
  const csv = [
    'नाम,मोबाइल,भूमिका,शहर,आधार,पैन',
    'अमित शर्मा,९८७६५४३२११,कप्तान,जयपुर,४५६७८९०१२३४५,LMNOP4321Z',
    'पूजा वर्मा,9811122233,हाउसकीपिंग,दिल्ली,567890123456,ABCDE9999A',
  ].join('\n');

  const res = validateBulkCrewOnboardingCsv(csv, { locale: 'HI', requireAadhaar: true, requirePan: true });
  assert.equal(res.ok, true);
  assert.equal(res.locale, 'HI');
  assert.equal(res.validRows.length, 2);
  assert.equal(res.validRows[0].role, 'CAPTAIN');
  assert.equal(res.validRows[0].mobileMasked, '+91-XXXXXX3211');
  assert.equal(res.validRows[1].role, 'HOUSEKEEPING');
});

test('[PACK-W131-16] Neutralizes CSV spreadsheet formula injection (=, +, -, @, tab, CR, leading space)', () => {
  for (const payload of ['=CMD|" /C calc"!A0', '+SUM(1,2)', '-2+3', '@IMPORTXML()', '\t=1+1', '\r=2+2', '   =1+1']) {
    const out = neutralizeCsvFormulaInjection(payload);
    assert.equal(out.neutralized, true);
    assert.equal(out.value.startsWith("'"), true);
  }

  const csv = [
    'Name,Phone,Role,City',
    '"=HYPERLINK(""http://evil.test"",""Click"")",9876543210,Steward,+MaliciousCity',
    '"@SUM(A1:A2) Worker",9876543211,Server,-FormulaCity',
  ].join('\n');

  const res = validateBulkCrewOnboardingCsv(csv);
  assert.equal(res.ok, true);
  assert.equal(res.formulaNeutralizedCount, 2);
  assert.equal(res.validRows[0].workerName.startsWith("'="), true);
  assert.equal(res.validRows[0].city.startsWith("'+"), true);
  assert.equal(res.validRows[1].workerName.startsWith("'@"), true);
  assert.equal(res.validRows[1].city.startsWith("'-"), true);
});

test('[PACK-W131-17] Detects deterministic cross-row duplicates across formatting variants via SHA-256 hashes', () => {
  const csv = [
    'Name,Phone,Role,City,Aadhaar,PAN',
    'Kiran Rao,+91 98765 43210,Steward,Hyderabad,234567890123,ABCDE1234F',
    'Kiran Duplicate Phone,09876543210,Server,Hyderabad,345678901234,PQRST6789G',
    'Kiran Duplicate Aadhaar,9876543219,Chef,Hyderabad,2345-6789-0123,UVWXY1111H',
    'Kiran Duplicate PAN,9876543218,Runner,Hyderabad,456789012345,abcde1234f',
  ].join('\n');

  const res = validateBulkCrewOnboardingCsv(csv);
  assert.equal(res.ok, false);
  assert.equal(res.validRows.length, 1);
  assert.equal(res.invalidRows.length, 3);
  assert.equal(res.duplicateCount, 3);
  for (const inv of res.invalidRows) {
    assert.equal(inv.duplicateOfRow, 2);
    assert.equal(inv.reasonCodes.includes('DUPLICATE_WORKER_IDENTIFIER'), true);
  }
  assert.equal(
    deterministicIdentityHash('MOBILE', '+919876543210'),
    res.validRows[0].mobileHash
  );
});

test('[PACK-W131-18] Rejects invalid Indian mobile numbers, invalid Aadhaar (leading 0/1), and malformed PAN', () => {
  const csv = [
    'Name,Phone,Role,City,Aadhaar,PAN',
    'Bad Mobile,5123456789,Steward,Hyderabad,234567890123,ABCDE1234F',
    'Bad Aadhaar,9876543210,Steward,Hyderabad,123456789012,ABCDE1234F',
    'Bad PAN,9876543211,Steward,Hyderabad,234567890123,12345ABCDE',
  ].join('\n');

  const res = validateBulkCrewOnboardingCsv(csv);
  assert.equal(res.ok, false);
  assert.equal(res.validRows.length, 0);
  assert.equal(res.invalidRows.length, 3);
  assert.equal(res.invalidRows[0].reasonCodes.includes('INVALID_MOBILE'), true);
  assert.equal(res.invalidRows[1].reasonCodes.includes('INVALID_AADHAAR'), true);
  assert.equal(res.invalidRows[2].reasonCodes.includes('INVALID_PAN'), true);
});

test('[PACK-W131-19] Rejects malformed CSVs: empty, NUL bytes, unterminated quotes, and missing required columns', () => {
  const emptyRes = validateBulkCrewOnboardingCsv('   \n  ');
  assert.equal(emptyRes.ok, false);
  assert.equal(emptyRes.fatalCode, 'EMPTY_CSV');

  const nulRes = validateBulkCrewOnboardingCsv('Name,Phone,Role\nA,9876543210,Ste\u0000ward');
  assert.equal(nulRes.ok, false);
  assert.equal(nulRes.fatalCode, 'NUL_BYTE_FORBIDDEN');

  const badQuotes = validateBulkCrewOnboardingCsv('Name,Phone,Role\n"Unterminated Name,9876543210,Steward');
  assert.equal(badQuotes.ok, false);
  assert.equal(badQuotes.fatalCode, 'MALFORMED_CSV_QUOTES');

  const missingCols = validateBulkCrewOnboardingCsv('FullName,City\nRamesh,Hyderabad');
  assert.equal(missingCols.ok, false);
  assert.equal(missingCols.fatalCode, 'MISSING_REQUIRED_COLUMNS');
});

test('[PACK-W131-20] Static check: zero CSS, zero Math.random, zero Date.now, and zero node:* imports across PACK-W131 modules', () => {
  for (const filePath of MODULE_PATHS) {
    const src = fs.readFileSync(filePath, 'utf8');
    assert.equal(src.includes('Math.random'), false, `${filePath} must not contain Math.random`);
    assert.equal(src.includes('Date.now'), false, `${filePath} must not contain Date.now`);
    assert.equal(/from\s+['"]node:|require\(['"]node:/.test(src), false, `${filePath} must be browser-safe with zero node:* imports`);
    assert.equal(/\bdark:|bg-white|className\b/.test(src), false, `${filePath} must have zero CSS impact`);
  }
});

test('[PACK-W131-21] Rejects oversized >2MB CSV payloads and neutralizes formula payloads even in rejected rows', () => {
  const bigPadding = 'A'.repeat(2 * 1024 * 1024 + 64);
  const bigCsv = `Name,Phone,Role\n${bigPadding},9876543210,Steward`;
  const bigRes = validateBulkCrewOnboardingCsv(bigCsv);
  assert.equal(bigRes.ok, false);
  assert.equal(bigRes.fatalCode, 'CSV_TOO_LARGE');

  const mixedInvalidCsv = [
    'Name,Phone,Role,City',
    '=CMD("bad"),not-a-phone,Steward,Hyderabad',
  ].join('\n');
  const mixedRes = validateBulkCrewOnboardingCsv(mixedInvalidCsv);
  assert.equal(mixedRes.ok, false);
  assert.equal(mixedRes.invalidRows.length, 1);
  assert.equal(mixedRes.invalidRows[0].safeNamePreview.startsWith("'="), true);
  assert.equal(mixedRes.formulaNeutralizedCount, 1);
});

test('[PACK-W131-22] Supports PF-only statutory gate (ESIC exempt) and classifies clean k>=5 cohort as GOLD', () => {
  const base = makeValidComplianceInput();
  const pfOnly = evaluateStatutoryComplianceGate({
    ...base,
    esicChallan: undefined,
    requireEsic: false,
  });
  assert.equal(pfOnly.ok, true);
  if (pfOnly.ok) {
    assert.equal(pfOnly.value.esicChallanNo, null);
    assert.equal(pfOnly.value.esicRemittedPaise, 0n);
  }

  const goldRes = evaluateAgencyScorecard({
    tenantId: 'tenant-01',
    agencyId: 'agency-gold',
    cohortPeriod: '2026-12',
    workerFeePaise: 0n,
    observations: makeSampleObservations(6),
  });
  assert.equal(goldRes.ok, true);
  if (goldRes.ok) {
    assert.equal(goldRes.value.overallScoreBps, 10_000);
    assert.equal(goldRes.value.tier, 'GOLD');
  }
});
