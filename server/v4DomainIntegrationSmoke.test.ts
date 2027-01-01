import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertShiftCheckinGeofence,
  evaluateShiftCheckinGeofence,
} from './v4ShiftCheckinGeofenceGuard';
import {
  calculateGstInvoice,
  GstCalculatorError,
  serializeGstInvoice,
} from './v4GstInvoiceCalculator';
import {
  calculatePayrollBatch,
  calculateWorkerEpfoEsic,
  serializeWorkerStatutory,
  StatutoryCalcError,
} from './v4EpfoEsicStatutoryCalc';
import {
  reconcileGm25Settlements,
  verifyGm25ReconciliationReport,
} from './gm25/gm25SettlementReconciler';
import {
  InMemoryHistoricalUtrIndex,
  signReceipt,
  verifyReceiptSignature,
  type ReceiptKeyRingInput,
} from './gm25/gm25SignedReceiptAndUtrGuard';
import { scrubGm25Payload, scrubGm25Text } from './gm25/gm25PiiScrubberMiddleware';
import {
  buildAuditChain,
  verifyAuditChain,
  type AuditChainKeyRingInput,
} from './v4AuditChainVerifier';

/**
 * AtithiOps V4 — End-to-End Offline Domain Integration Smoke Test
 *
 * Snapshot Alignment Note:
 *   Chains the authoritative implemented domain modules present in `server/`:
 *     1. `v4ShiftCheckinGeofenceGuard` (venue attendance & DPDP coordinate-free check-in)
 *     2. `v4GstInvoiceCalculator` (SAC 998519 GST + 194C TDS, BigInt paise)
 *     3. `v4EpfoEsicStatutoryCalc` (EPFO 12%+12% & ESIC 0.75%+3.25%, direct DBT take-home)
 *     4. `gm25/gm25SettlementReconciler` (3-way muster vs invoice vs bank UTR reconciliation)
 *     5. `gm25/gm25SignedReceiptAndUtrGuard` + `gm25PiiScrubberMiddleware` (DBT receipt & UTR lock)
 *     6. `v4AuditChainVerifier` (HMAC-SHA256 tamper-evident audit ledger)
 */

const TEST_RECEIPT_KEYRING: ReceiptKeyRingInput = {
  activeKeyId: 'smoke-rcpt-k2',
  keys: {
    'smoke-rcpt-k1': {
      secret: 'smoke_test_receipt_k1_9f4b8c2a1d',
      status: 'VERIFY_ONLY',
    },
    'smoke-rcpt-k2': {
      secret: 'smoke_test_receipt_k2_7e3a5d9c2b',
      status: 'ACTIVE',
    },
    'smoke-rcpt-revoked': {
      secret: 'smoke_test_receipt_rev_1c8e4b6a3f',
      status: 'REVOKED',
    },
  },
};

const TEST_AUDIT_KEYRING: AuditChainKeyRingInput = {
  activeKeyId: 'smoke-audit-k2',
  keys: {
    'smoke-audit-k1': {
      secret: 'smoke_test_audit_k1_6a2c9e4f8b',
      status: 'VERIFY_ONLY',
    },
    'smoke-audit-k2': {
      secret: 'smoke_test_audit_k2_4d7f1b5e9c',
      status: 'ACTIVE',
    },
    'smoke-audit-revoked': {
      secret: 'smoke_test_audit_rev_2e9b5c7a1d',
      status: 'REVOKED',
    },
  },
};

test('1. Full offline 6-stage domain pipeline preserves BigInt paise, ₹0 worker fee, DBT payout, and zero raw PII', async () => {
  const tenantId = 'tenant_blr_taj_01';
  const venueId = 'venue_blr_ballroom_a';
  const musterId = 'muster_2026_12_31_01';
  const settlementId = 'settle_2026_12_31_01';
  const utrRef = 'HDFCR52026123100091827';

  // Stage 1: Geofence check-in inside venue radius (Bengaluru MG Road venue)
  const checkin = assertShiftCheckinGeofence({
    workerLat: 12.9742,
    workerLng: 77.6098,
    venueLat: 12.974,
    venueLng: 77.61,
    radiusMeters: 250,
    accuracyMeters: 18,
    venueId,
    shiftId: 'shift_eve_gala_01',
  });
  assert.equal(checkin.allowed, true);
  assert.equal(checkin.distanceBucket, 'WITHIN_RADIUS');
  // DPDP: coordinate numbers must never appear in reason or auditSummary
  const checkinJson = JSON.stringify(checkin);
  assert.equal(checkinJson.includes('12.9742'), false);
  assert.equal(checkinJson.includes('77.6098'), false);

  // Stage 2: GST Rule 46 + Section 194C invoice (intra-state Karnataka 29 -> 29)
  const invoice = calculateGstInvoice({
    invoiceNumber: 'AO-BLR-26-0001',
    supplierGstin: '29AABCU9603R1ZM',
    buyerGstin: '29AADCH8821K1Z5',
    tdsCategory: '194C_COMPANY_FIRM',
    workerFeePaise: 0n,
    lines: [
      {
        description: 'Banquet Stewards (12 pax @ ₹1,500)',
        headcount: 12n,
        unitRatePaise: 150_000n,
        workerFeePaise: 0n,
      },
      {
        description: 'Banquet Captains (3 pax @ ₹2,500)',
        headcount: 3n,
        unitRatePaise: 250_000n,
        workerFeePaise: 0n,
      },
    ],
  });
  const serializedInvoice = serializeGstInvoice(invoice);
  assert.equal(serializedInvoice.supplyType, 'INTRA_STATE');
  assert.equal(serializedInvoice.workerFeePaise, '0');
  assert.equal(
    invoice.subtotalPaise + invoice.cgstPaise + invoice.sgstPaise + invoice.igstPaise,
    invoice.grossTotalPaise,
  );
  assert.equal(invoice.netPayablePaise, invoice.grossTotalPaise - invoice.tdsPaise);

  // Stage 3: EPFO & ESIC statutory payroll for dispatched workers (strict BigInt paise)
  const payroll = calculatePayrollBatch({
    batchId: 'batch_blr_gala_01',
    workerPlatformFeePaise: 0n,
    workers: [
      {
        workerId: 'wrk_steward_001',
        basicPlusDaPaise: 1_200_000n,
        grossWagePaise: 1_800_000n,
        epfWageMode: 'CAPPED_15000',
        epsEligible: true,
        workerPlatformFeePaise: 0n,
      },
      {
        workerId: 'wrk_captain_002',
        basicPlusDaPaise: 1_600_000n,
        grossWagePaise: 2_400_000n,
        epfWageMode: 'CAPPED_15000',
        epsEligible: true,
        workerPlatformFeePaise: 0n,
      },
    ],
  });
  assert.equal(payroll.workerPlatformFeePaise, 0n);
  assert.equal(payroll.esicCoveredCount, 1);
  assert.equal(payroll.workers[1].esicEligible, false);
  assert.equal(payroll.workers[1].employeeEsicPaise, 0n);
  const worker0Serialized = serializeWorkerStatutory(payroll.workers[0]);
  assert.equal(worker0Serialized.workerPlatformFeePaise, '0');

  // Stage 4: 3-Way settlement reconciliation (Approved Muster vs Invoice Net vs Bank Settled)
  const recon = reconcileGm25Settlements({
    tenantId,
    reconciledAtIso: '2026-12-31T18:30:00.000Z',
    records: [
      {
        tenantId,
        settlementId,
        invoiceId: invoice.invoiceNumber,
        musterId,
        supplyType: invoice.supplyType,
        approvedMusterPayablePaise: invoice.netPayablePaise,
        subtotalPaise: invoice.subtotalPaise,
        cgstPaise: invoice.cgstPaise,
        sgstPaise: invoice.sgstPaise,
        igstPaise: invoice.igstPaise,
        tdsPaise: invoice.tdsPaise,
        workerFeePaise: 0n,
        declaredInvoiceNetPayablePaise: invoice.netPayablePaise,
        utrReference: utrRef,
        bankSettledPaise: invoice.netPayablePaise,
        providerConfirmed: true,
      },
    ],
  });
  assert.equal(recon.allMatched, true);
  assert.equal(recon.totalsPaise.netVariancePaise, '0');
  assert.equal(recon.totalsPaise.workerFeePaise, '0');
  assert.equal(verifyGm25ReconciliationReport(recon).valid, true);

  // Stage 5: Cross-day UTR uniqueness reservation + HMAC-SHA256 signed DBT receipt
  const utrIndex = new InMemoryHistoricalUtrIndex();
  const reserveRes = await utrIndex.recordUtr({
    tenantId,
    utrReference: utrRef,
    settlementId,
    businessDate: '2026-12-31',
    recordedAtIso: '2026-12-31T18:31:00.000Z',
  });
  assert.equal(reserveRes.ok, true);

  const signedReceipt = signReceipt(
    {
      tenantId,
      settlementId,
      payoutRail: 'DIRECT_BANK_DBT',
      workerWalletEnabled: false,
      workerFeePaise: '0',
      netDisbursedPaise: payroll.totalNetWorkerTakeHomePaise.toString(10),
      invoiceNetPayablePaise: serializedInvoice.netPayablePaise,
      reportDigest: recon.reportDigest,
      utrReference: utrRef,
    },
    TEST_RECEIPT_KEYRING,
    'smoke-rcpt-k2',
    { signedAtIso: '2026-12-31T18:31:05.000Z' },
  );
  const receiptCheck = verifyReceiptSignature(signedReceipt, TEST_RECEIPT_KEYRING);
  assert.equal(receiptCheck.valid, true);

  // Stage 6: Seal full lifecycle in tamper-evident HMAC audit chain
  const auditChain = buildAuditChain<unknown>(
    [
      {
        tenantId,
        eventId: 'evt_01_geofence',
        occurredAtIso: '2026-12-31T11:00:00.000Z',
        actorId: 'worker_wrk_steward_001',
        action: 'SHIFT_GEOFENCE_CHECKIN',
        payload: scrubGm25Payload(checkin.auditSummary),
      },
      {
        tenantId,
        eventId: 'evt_02_invoice',
        occurredAtIso: '2026-12-31T18:20:00.000Z',
        actorId: 'system_gst_engine',
        action: 'GST_INVOICE_ISSUED',
        payload: serializedInvoice,
      },
      {
        tenantId,
        eventId: 'evt_03_dbt_receipt',
        occurredAtIso: '2026-12-31T18:31:05.000Z',
        actorId: 'system_dbt_rail',
        action: 'DIRECT_BANK_DBT_SETTLED',
        payload: signedReceipt,
      },
    ],
    TEST_AUDIT_KEYRING,
    { chainScope: 'E2E_SMOKE' },
  );
  const auditVerify = verifyAuditChain(auditChain, TEST_AUDIT_KEYRING, {
    expectedTenantId: tenantId,
    chainScope: 'E2E_SMOKE',
    enforceMonotonicTimestamps: true,
  });
  assert.equal(auditVerify.valid, true);
  assert.equal(auditVerify.verifiedCount, 3);
});

test('2. Inter-state IGST supply preserves exact BigInt paise above Number.MAX_SAFE_INTEGER through reconciliation', () => {
  const hugeUnitRate = 9_007_199_254_740_993n; // > Number.MAX_SAFE_INTEGER (odd integer)
  const invoice = calculateGstInvoice({
    invoiceNumber: 'AO-INTER-MAX-01',
    supplierGstin: '27AABCU9603R1ZM', // Maharashtra
    buyerGstin: '29AADCH8821K1Z5', // Karnataka -> INTER_STATE IGST 18%
    tdsCategory: '194C_INDIVIDUAL_HUF',
    workerFeePaise: 0n,
    lines: [
      {
        description: 'Enterprise Multi-Venue Annual Retainer Allocation',
        headcount: 1n,
        unitRatePaise: hugeUnitRate,
        workerFeePaise: 0n,
      },
    ],
  });

  assert.equal(invoice.supplyType, 'INTER_STATE');
  assert.equal(invoice.cgstPaise, 0n);
  assert.equal(invoice.sgstPaise, 0n);
  assert.equal(invoice.igstPaise, invoice.totalGstPaise);
  assert.equal(invoice.subtotalPaise + invoice.igstPaise, invoice.grossTotalPaise);

  const recon = reconcileGm25Settlements({
    tenantId: 'tenant_panindia_ent',
    reconciledAtIso: '2026-12-31T19:00:00.000Z',
    records: [
      {
        tenantId: 'tenant_panindia_ent',
        settlementId: 'settle_max_01',
        invoiceId: invoice.invoiceNumber,
        musterId: 'muster_max_01',
        supplyType: 'INTER_STATE',
        approvedMusterPayablePaise: invoice.netPayablePaise,
        subtotalPaise: invoice.subtotalPaise,
        cgstPaise: 0n,
        sgstPaise: 0n,
        igstPaise: invoice.igstPaise,
        tdsPaise: invoice.tdsPaise,
        workerFeePaise: 0n,
        utrReference: 'ICICN2026123199999999',
        bankSettledPaise: invoice.netPayablePaise,
        providerConfirmed: true,
      },
    ],
  });

  assert.equal(recon.allMatched, true);
  assert.equal(recon.rows[0].invoiceNetPayablePaise, invoice.netPayablePaise.toString(10));
});

test('3. Non-zero worker fee fails closed across GST invoice, EPFO/ESIC calc, and settlement reconciler', () => {
  assert.throws(
    () =>
      calculateGstInvoice({
        invoiceNumber: 'AO-FAIL-FEE-01',
        supplierGstin: '29AABCU9603R1ZM',
        buyerGstin: '29AADCH8821K1Z5',
        workerFeePaise: 1n,
        lines: [{ description: 'Stewards', unitRatePaise: 100_000n }],
      }),
    (err: unknown) => err instanceof GstCalculatorError && err.code === 'NON_ZERO_WORKER_FEE',
  );

  assert.throws(
    () =>
      calculateWorkerEpfoEsic({
        workerId: 'wrk_bad_fee',
        basicPlusDaPaise: 1_000_000n,
        grossWagePaise: 1_500_000n,
        workerPlatformFeePaise: 1n,
      }),
    (err: unknown) => err instanceof StatutoryCalcError && err.code === 'NON_ZERO_WORKER_FEE',
  );

  const recon = reconcileGm25Settlements({
    tenantId: 'tenant_fee_guard',
    reconciledAtIso: '2026-12-31T19:05:00.000Z',
    records: [
      {
        tenantId: 'tenant_fee_guard',
        settlementId: 'settle_fee_bad',
        invoiceId: 'INV-01',
        musterId: 'MST-01',
        supplyType: 'INTRA_STATE',
        approvedMusterPayablePaise: 118_000n,
        subtotalPaise: 100_000n,
        cgstPaise: 9_000n,
        sgstPaise: 9_000n,
        igstPaise: 0n,
        tdsPaise: 0n,
        workerFeePaise: 1n,
        utrReference: 'UTR000111222',
        bankSettledPaise: 118_000n,
        providerConfirmed: true,
      },
    ],
  });
  assert.equal(recon.allMatched, false);
  assert.equal(recon.statusCounts.WORKER_FEE_VIOLATION, 1);
  assert.equal(recon.rows[0].status, 'WORKER_FEE_VIOLATION');
});

test('4. DPDP privacy & PII scrubbing strips raw GPS, Aadhaar, PAN, phone, email, and tokens before sealing', () => {
  // Reject spoofed out-of-radius check-in and verify coords are redacted from decision output
  const rejected = evaluateShiftCheckinGeofence({
    workerLat: 17.7525,
    workerLng: 83.2512,
    venueLat: 17.7115,
    venueLng: 83.3189,
    radiusMeters: 250,
    accuracyMeters: 20,
    venueId: 'venue_vtz_01',
    shiftId: 'shift_vtz_01',
  });
  assert.equal(rejected.allowed, false);
  assert.equal(rejected.code, 'OUTSIDE_RADIUS');
  assert.equal(JSON.stringify(rejected).includes('17.7525'), false);
  assert.equal(JSON.stringify(rejected).includes('83.3189'), false);

  const contaminatedPayload = {
    note: 'Contact +91 98765 43210, email chef@taj-demo.example, PAN ABCDE1234F, Aadhaar 2345 6789 0123, gps: 17.7115, 83.3189, Bearer secretTok123',
    mobileNumber: '9876543210',
    aadhaar: '234567890123',
    summary: rejected.auditSummary,
  };
  const scrubbed = scrubGm25Payload(contaminatedPayload);
  const serialized = scrubGm25Text(JSON.stringify(scrubbed));

  assert.equal(serialized.includes('98765'), false);
  assert.equal(serialized.includes('chef@taj-demo.example'), false);
  assert.equal(serialized.includes('ABCDE1234F'), false);
  assert.equal(serialized.includes('234567890123'), false);
  assert.equal(serialized.includes('17.7115'), false);
  assert.equal(serialized.includes('secretTok123'), false);

  const chain = buildAuditChain(
    [
      {
        tenantId: 'tenant_vtz_01',
        eventId: 'evt_dpdp_scrubbed',
        occurredAtIso: '2026-12-31T12:00:00.000Z',
        actorId: 'guard_geofence',
        action: 'DPDP_SANITIZED_EVENT',
        payload: scrubbed,
      },
    ],
    TEST_AUDIT_KEYRING,
  );
  assert.equal(verifyAuditChain(chain, TEST_AUDIT_KEYRING).valid, true);
});

test('5. Tamper & cross-day duplicate UTR defenses fail closed across report, receipt, UTR index, and audit chain', async () => {
  const utrIndex = new InMemoryHistoricalUtrIndex();
  const first = await utrIndex.recordUtr({
    tenantId: 'tenant_hyd_01',
    utrReference: 'utr-replay-9988',
    settlementId: 'settle_day1',
    businessDate: '2026-12-30',
  });
  assert.equal(first.ok, true);

  const replay = await utrIndex.recordUtr({
    tenantId: 'tenant_hyd_01',
    utrReference: '  UTR-REPLAY-9988  ',
    settlementId: 'settle_day2',
    businessDate: '2026-12-31',
  });
  assert.equal(replay.ok, false);
  if (!replay.ok) {
    assert.equal(replay.status, 409);
    assert.equal(replay.code, 'DUPLICATE_UTR');
  }

  const envelope = signReceipt(
    { settlementId: 'settle_day1', amountPaise: '500000', workerFeePaise: '0' },
    TEST_RECEIPT_KEYRING,
    'smoke-rcpt-k2',
    { signedAtIso: '2026-12-31T12:00:00.000Z' },
  );
  const tamperedEnvelope = {
    ...envelope,
    payload: { ...envelope.payload, amountPaise: '999999' },
  };
  const verifyTampered = verifyReceiptSignature(tamperedEnvelope, TEST_RECEIPT_KEYRING);
  assert.equal(verifyTampered.valid, false);
  if (!verifyTampered.valid) {
    assert.equal(verifyTampered.code, 'INVALID_SIGNATURE');
  }

  const chain = buildAuditChain(
    [
      {
        tenantId: 'tenant_hyd_01',
        eventId: 'evt_orig',
        occurredAtIso: '2026-12-31T12:00:00.000Z',
        actorId: 'finance_close',
        action: 'LEDGER_LOCK',
        payload: { netPaise: '500000' },
      },
    ],
    TEST_AUDIT_KEYRING,
  );
  const tamperedChain = [
    {
      ...chain[0],
      payload: { netPaise: '500001' },
    },
  ];
  const chainResult = verifyAuditChain(tamperedChain, TEST_AUDIT_KEYRING);
  assert.equal(chainResult.valid, false);
  assert.equal(chainResult.firstFailure?.code, 'PAYLOAD_DIGEST_MISMATCH');
});

test('6. Cross-tenant isolation prevents mixed-tenant batches while scoping UTR uniqueness per tenant', async () => {
  assert.throws(() =>
    reconcileGm25Settlements({
      tenantId: 'tenant_hotel_a',
      reconciledAtIso: '2026-12-31T12:00:00.000Z',
      records: [
        {
          tenantId: 'tenant_hotel_b',
          settlementId: 'settle_cross',
          invoiceId: 'INV-X',
          musterId: 'MST-X',
          supplyType: 'INTRA_STATE',
          approvedMusterPayablePaise: 118_000n,
          subtotalPaise: 100_000n,
          cgstPaise: 9_000n,
          sgstPaise: 9_000n,
          igstPaise: 0n,
          tdsPaise: 0n,
          workerFeePaise: 0n,
        },
      ],
    }),
  );

  // Same UTR across two distinct tenants is permitted; replay within same tenant is rejected
  const utrIndex = new InMemoryHistoricalUtrIndex();
  const a = await utrIndex.recordUtr({
    tenantId: 'tenant_hotel_a',
    utrReference: 'SHAREDBANKUTR001',
    settlementId: 'settle_a1',
    businessDate: '2026-12-31',
  });
  const b = await utrIndex.recordUtr({
    tenantId: 'tenant_hotel_b',
    utrReference: 'SHAREDBANKUTR001',
    settlementId: 'settle_b1',
    businessDate: '2026-12-31',
  });
  assert.equal(a.ok, true);
  assert.equal(b.ok, true);
});

test('7. Key rotation verifies VERIFY_ONLY historical artifacts while failing closed on REVOKED keys', () => {
  const historicalSigningRing: ReceiptKeyRingInput = {
    activeKeyId: 'smoke-rcpt-k1',
    keys: {
      'smoke-rcpt-k1': { secret: 'smoke_test_receipt_k1_9f4b8c2a1d', status: 'ACTIVE' },
    },
  };
  const oldReceipt = signReceipt(
    { settlementId: 'settle_hist_01', amountPaise: '250000' },
    historicalSigningRing,
    'smoke-rcpt-k1',
    { signedAtIso: '2026-12-01T10:00:00.000Z' },
  );

  // Verify old receipt against rotated production ring where k1 is VERIFY_ONLY
  const rotatedVerify = verifyReceiptSignature(oldReceipt, TEST_RECEIPT_KEYRING);
  assert.equal(rotatedVerify.valid, true);
  if (rotatedVerify.valid) {
    assert.equal(rotatedVerify.keyStatus, 'VERIFY_ONLY');
  }

  // Revoked key check fails closed on audit chain verification
  const tempActiveRing: AuditChainKeyRingInput = {
    activeKeyId: 'smoke-audit-revoked',
    keys: {
      'smoke-audit-revoked': { secret: 'smoke_test_audit_rev_2e9b5c7a1d', status: 'ACTIVE' },
    },
  };
  const revokedEntryChain = buildAuditChain(
    [
      {
        tenantId: 'tenant_rot',
        eventId: 'evt_rev',
        occurredAtIso: '2026-12-01T10:00:00.000Z',
        actorId: 'system',
        action: 'OLD_EVENT',
        payload: { ok: true },
      },
    ],
    tempActiveRing,
  );
  const revokedCheck = verifyAuditChain(revokedEntryChain, TEST_AUDIT_KEYRING);
  assert.equal(revokedCheck.valid, false);
  assert.equal(revokedCheck.firstFailure?.code, 'KEY_ID_REVOKED');
});
