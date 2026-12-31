import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  Gm25ReconciliationError,
  parseStrictPaise,
  reconcileGm25Settlements,
  verifyGm25ReconciliationReport,
  type ReconciliationRecordInput,
} from './gm25/gm25SettlementReconciler';

const TENANT_A = 'ten_alpha_01';
const TENANT_B = 'ten_beta_02';

function baseIntraRecord(
  overrides: Partial<ReconciliationRecordInput> = {}
): ReconciliationRecordInput {
  // Subtotal 100_000n paise (₹1,000.00), 18% intra-state GST = 9_000n CGST + 9_000n SGST, 2% 194C TDS = 2_000n
  // Invoice Net Payable = 100_000 + 9_000 + 9_000 + 0 - 2_000 = 116_000n paise
  return {
    tenantId: TENANT_A,
    settlementId: 'stl_intra_001',
    invoiceId: 'inv_intra_001',
    musterId: 'mst_intra_001',
    supplyType: 'INTRA_STATE',
    approvedMusterPayablePaise: 116_000n,
    subtotalPaise: 100_000n,
    cgstPaise: 9_000n,
    sgstPaise: 9_000n,
    igstPaise: 0n,
    tdsPaise: 2_000n,
    workerFeePaise: 0n,
    utrReference: 'UTR_AXIS_2026_INTRA_001',
    bankSettledPaise: 116_000n,
    providerConfirmed: true,
    ...overrides,
  };
}

function baseInterRecord(
  overrides: Partial<ReconciliationRecordInput> = {}
): ReconciliationRecordInput {
  // Subtotal 200_000n paise, 18% IGST = 36_000n, 2% 194C TDS = 4_000n
  // Invoice Net Payable = 200_000 + 0 + 0 + 36_000 - 4_000 = 232_000n paise
  return {
    tenantId: TENANT_A,
    settlementId: 'stl_inter_001',
    invoiceId: 'inv_inter_001',
    musterId: 'mst_inter_001',
    supplyType: 'INTER_STATE',
    approvedMusterPayablePaise: 232_000n,
    subtotalPaise: 200_000n,
    cgstPaise: 0n,
    sgstPaise: 0n,
    igstPaise: 36_000n,
    tdsPaise: 4_000n,
    workerFeePaise: 0n,
    utrReference: 'UTR_HDFC_2026_INTER_001',
    bankSettledPaise: 232_000n,
    providerConfirmed: true,
    ...overrides,
  };
}

test('01. Exact intra-state (CGST + SGST - TDS) reconciles as MATCH with 0n variance', () => {
  const report = reconcileGm25Settlements({
    tenantId: TENANT_A,
    records: [baseIntraRecord()],
  });

  assert.equal(report.allMatched, true);
  assert.equal(report.statusCounts.MATCH, 1);
  assert.equal(report.rows[0].status, 'MATCH');
  assert.equal(report.rows[0].variancePaise, '0');
  assert.equal(report.rows[0].invoiceNetPayablePaise, '116000');
  assert.equal(report.totalsPaise.cgstPaise, '9000');
  assert.equal(report.totalsPaise.sgstPaise, '9000');
  assert.equal(report.totalsPaise.igstPaise, '0');
  assert.equal(report.totalsPaise.tdsPaise, '2000');
  assert.equal(report.totalsPaise.workerFeePaise, '0');
  assert.equal(verifyGm25ReconciliationReport(report).valid, true);
});

test('02. Exact inter-state (IGST - TDS) reconciles as MATCH with 0n variance', () => {
  const report = reconcileGm25Settlements({
    tenantId: TENANT_A,
    records: [baseInterRecord()],
  });

  assert.equal(report.allMatched, true);
  assert.equal(report.statusCounts.MATCH, 1);
  assert.equal(report.rows[0].status, 'MATCH');
  assert.equal(report.rows[0].variancePaise, '0');
  assert.equal(report.rows[0].invoiceNetPayablePaise, '232000');
  assert.equal(report.totalsPaise.igstPaise, '36000');
  assert.equal(report.totalsPaise.cgstPaise, '0');
  assert.equal(report.totalsPaise.sgstPaise, '0');
});

test('03. Odd-paisa intra-state CGST + SGST (SGST = CGST + 1n) reconciles cleanly as MATCH', () => {
  const report = reconcileGm25Settlements({
    tenantId: TENANT_A,
    records: [
      baseIntraRecord({
        subtotalPaise: 50_005n,
        cgstPaise: 4_500n,
        sgstPaise: 4_501n,
        tdsPaise: 1_000n,
        approvedMusterPayablePaise: 58_006n,
        bankSettledPaise: 58_006n,
      }),
    ],
  });

  assert.equal(report.allMatched, true);
  assert.equal(report.rows[0].status, 'MATCH');
});

test('04. Missing UTR, null settled amount, or providerConfirmed=false yields PENDING_PROVIDER_CONFIRMATION (never fake MATCH)', () => {
  const report = reconcileGm25Settlements({
    tenantId: TENANT_A,
    records: [
      baseIntraRecord({
        settlementId: 'stl_pending_no_utr',
        utrReference: null,
        bankSettledPaise: null,
      }),
      baseIntraRecord({
        settlementId: 'stl_pending_unconfirmed_flag',
        utrReference: 'UTR_PROVISIONAL_002',
        bankSettledPaise: 116_000n,
        providerConfirmed: false,
      }),
    ],
  });

  assert.equal(report.allMatched, false);
  assert.equal(report.statusCounts.MATCH, 0);
  assert.equal(report.statusCounts.PENDING_PROVIDER_CONFIRMATION, 2);
  assert.equal(report.rows[0].status, 'PENDING_PROVIDER_CONFIRMATION');
  assert.equal(report.rows[1].status, 'PENDING_PROVIDER_CONFIRMATION');
  assert.equal(report.totalsPaise.pendingPayablePaise, '232000');
});

test('05. SHORT_SETTLED detects exact 1-paisa shortfall (-1n variance)', () => {
  const report = reconcileGm25Settlements({
    tenantId: TENANT_A,
    records: [
      baseIntraRecord({
        settlementId: 'stl_short_1p',
        bankSettledPaise: 115_999n,
      }),
    ],
  });

  assert.equal(report.allMatched, false);
  assert.equal(report.statusCounts.SHORT_SETTLED, 1);
  assert.equal(report.rows[0].status, 'SHORT_SETTLED');
  assert.equal(report.rows[0].variancePaise, '-1');
  assert.equal(parseStrictPaise(report.rows[0].variancePaise, 'variancePaise'), -1n);
  assert.equal(report.totalsPaise.netVariancePaise, '-1');
});

test('06. OVER_SETTLED detects exact 1-paisa overpayment (+1n variance)', () => {
  const report = reconcileGm25Settlements({
    tenantId: TENANT_A,
    records: [
      baseInterRecord({
        settlementId: 'stl_over_1p',
        bankSettledPaise: 232_001n,
      }),
    ],
  });

  assert.equal(report.allMatched, false);
  assert.equal(report.statusCounts.OVER_SETTLED, 1);
  assert.equal(report.rows[0].status, 'OVER_SETTLED');
  assert.equal(report.rows[0].variancePaise, '1');
  assert.equal(parseStrictPaise(report.rows[0].variancePaise, 'variancePaise'), 1n);
  assert.equal(report.totalsPaise.netVariancePaise, '1');
});

test('07. DUPLICATE_UTR detects repeated utrReference (case-insensitive) within same tenant scope', () => {
  const report = reconcileGm25Settlements({
    tenantId: TENANT_A,
    records: [
      baseIntraRecord({
        settlementId: 'stl_orig_01',
        utrReference: 'utr_shared_778899',
      }),
      baseIntraRecord({
        settlementId: 'stl_dup_02',
        invoiceId: 'inv_dup_02',
        musterId: 'mst_dup_02',
        utrReference: 'UTR_SHARED_778899',
      }),
    ],
  });

  assert.equal(report.allMatched, false);
  assert.equal(report.statusCounts.MATCH, 1);
  assert.equal(report.statusCounts.DUPLICATE_UTR, 1);
  assert.equal(report.rows[0].status, 'MATCH');
  assert.equal(report.rows[1].status, 'DUPLICATE_UTR');
  assert.equal(report.rows[1].duplicateOfSettlementId, 'stl_orig_01');
  // uniqueConfirmedSettledPaise counts the UTR cash credit only once!
  assert.equal(report.totalsPaise.bankSettledPaise, '232000');
  assert.equal(report.totalsPaise.uniqueConfirmedSettledPaise, '116000');
});

test('08. Same UTR in Tenant B does NOT trigger DUPLICATE_UTR against isolated Tenant A reconciliation', () => {
  const reportA = reconcileGm25Settlements({
    tenantId: TENANT_A,
    records: [baseIntraRecord({ tenantId: TENANT_A, utrReference: 'UTR_ISO_9001' })],
  });
  const reportB = reconcileGm25Settlements({
    tenantId: TENANT_B,
    records: [baseIntraRecord({ tenantId: TENANT_B, utrReference: 'UTR_ISO_9001' })],
  });

  assert.equal(reportA.rows[0].status, 'MATCH');
  assert.equal(reportB.rows[0].status, 'MATCH');
});

test('09. WORKER_FEE_VIOLATION rejects even 1 paisa workerFeePaise (positive or negative)', () => {
  const report = reconcileGm25Settlements({
    tenantId: TENANT_A,
    records: [
      baseIntraRecord({ settlementId: 'stl_fee_pos', workerFeePaise: 1n }),
      baseIntraRecord({
        settlementId: 'stl_fee_neg',
        utrReference: 'UTR_FEE_NEG_02',
        workerFeePaise: -1n,
      }),
    ],
  });

  assert.equal(report.allMatched, false);
  assert.equal(report.statusCounts.WORKER_FEE_VIOLATION, 2);
  assert.equal(report.rows[0].status, 'WORKER_FEE_VIOLATION');
  assert.equal(report.rows[1].status, 'WORKER_FEE_VIOLATION');
});

test('10. TAX_INVARIANT_VIOLATION catches mixed CGST+SGST with IGST and supplyType mismatches', () => {
  const report = reconcileGm25Settlements({
    tenantId: TENANT_A,
    records: [
      baseIntraRecord({
        settlementId: 'stl_mixed_gst',
        cgstPaise: 9_000n,
        sgstPaise: 9_000n,
        igstPaise: 1_000n,
        approvedMusterPayablePaise: 117_000n,
        bankSettledPaise: 117_000n,
      }),
      baseIntraRecord({
        settlementId: 'stl_intra_with_igst',
        supplyType: 'INTRA_STATE',
        cgstPaise: 0n,
        sgstPaise: 0n,
        igstPaise: 18_000n,
      }),
      baseInterRecord({
        settlementId: 'stl_inter_with_cgst',
        supplyType: 'INTER_STATE',
        cgstPaise: 18_000n,
        sgstPaise: 18_000n,
        igstPaise: 0n,
      }),
      baseIntraRecord({
        settlementId: 'stl_cgst_without_sgst',
        cgstPaise: 9_000n,
        sgstPaise: 0n,
        approvedMusterPayablePaise: 107_000n,
        bankSettledPaise: 107_000n,
      }),
    ],
  });

  assert.equal(report.statusCounts.TAX_INVARIANT_VIOLATION, 4);
  for (const row of report.rows) {
    assert.equal(row.status, 'TAX_INVARIANT_VIOLATION');
  }
});

test('11. TAX_INVARIANT_VIOLATION catches invoice != muster payable, negative amounts, and declared arithmetic mismatch', () => {
  const report = reconcileGm25Settlements({
    tenantId: TENANT_A,
    records: [
      baseIntraRecord({
        settlementId: 'stl_muster_mismatch',
        approvedMusterPayablePaise: 115_000n, // Invoice net is 116_000n
      }),
      baseIntraRecord({
        settlementId: 'stl_negative_subtotal',
        subtotalPaise: -100n,
      }),
      baseIntraRecord({
        settlementId: 'stl_declared_mismatch',
        declaredInvoiceNetPayablePaise: 116_001n,
      }),
    ],
  });

  assert.equal(report.statusCounts.TAX_INVARIANT_VIOLATION, 3);
  assert.equal(report.rows[0].reasonCode, 'INVOICE_NET_MUSTER_MISMATCH');
  assert.equal(report.rows[1].reasonCode, 'NEGATIVE_AMOUNT_FORBIDDEN');
  assert.equal(report.rows[2].reasonCode, 'INVOICE_NET_ARITHMETIC_MISMATCH');
});

test('12. Cross-tenant records are rejected fail-closed before producing any report', () => {
  assert.throws(
    () =>
      reconcileGm25Settlements({
        tenantId: TENANT_A,
        records: [baseIntraRecord({ tenantId: TENANT_A }), baseIntraRecord({ tenantId: TENANT_B })],
      }),
    (err: unknown) => err instanceof Gm25ReconciliationError && err.code === 'CROSS_TENANT_RECORD_REJECTED'
  );
});

test('13. Large BigInt paise above Number.MAX_SAFE_INTEGER reconciles with exact single-paisa precision', () => {
  // Subtotal = 90_071_992_547_409_930n (> 9e16 vs Number.MAX_SAFE_INTEGER 9.007e15), exact decimal arithmetic
  // 18% GST = 16_212_958_658_533_787.4 -> let's pick exact divisible by 100: 90_071_992_547_410_000n + 3n odd paise!
  const subtotal = 90_071_992_547_410_000n;
  const cgst = 8_106_479_329_266_900n;
  const sgst = 8_106_479_329_266_900n;
  const tds = 1_801_439_850_948_200n;
  const net = subtotal + cgst + sgst - tds; // 104_483_511_354_995_600n

  const reportMatch = reconcileGm25Settlements({
    tenantId: TENANT_A,
    records: [
      baseIntraRecord({
        settlementId: 'stl_whale_match',
        subtotalPaise: subtotal.toString(10),
        cgstPaise: cgst.toString(10),
        sgstPaise: sgst.toString(10),
        igstPaise: '0',
        tdsPaise: tds.toString(10),
        approvedMusterPayablePaise: net.toString(10),
        bankSettledPaise: net.toString(10),
      }),
      baseIntraRecord({
        settlementId: 'stl_whale_short_1p',
        utrReference: 'UTR_WHALE_SHORT_002',
        subtotalPaise: subtotal.toString(10),
        cgstPaise: cgst.toString(10),
        sgstPaise: sgst.toString(10),
        igstPaise: '0',
        tdsPaise: tds.toString(10),
        approvedMusterPayablePaise: net.toString(10),
        bankSettledPaise: (net - 1n).toString(10),
      }),
    ],
  });

  assert.equal(reportMatch.rows[0].status, 'MATCH');
  assert.equal(reportMatch.rows[0].invoiceNetPayablePaise, '104483511354995600');
  assert.equal(reportMatch.rows[1].status, 'SHORT_SETTLED');
  assert.equal(reportMatch.rows[1].variancePaise, '-1');
});

test('14. Rejects JS number/float inputs and malformed integer strings fail-closed (no Number/parseFloat drift)', () => {
  assert.throws(
    () => parseStrictPaise(1000 as unknown as string, 'subtotalPaise'),
    (err: unknown) => err instanceof Gm25ReconciliationError && err.code === 'INVALID_PAISE_VALUE'
  );
  assert.throws(
    () => parseStrictPaise('100.50', 'subtotalPaise'),
    (err: unknown) => err instanceof Gm25ReconciliationError && err.code === 'INVALID_PAISE_VALUE'
  );
  assert.throws(
    () => parseStrictPaise('1e6', 'subtotalPaise'),
    (err: unknown) => err instanceof Gm25ReconciliationError && err.code === 'INVALID_PAISE_VALUE'
  );
});

test('15. Deterministic SHA-256 reportDigest repeatability and tamper detection (1-paisa modification)', () => {
  const input = {
    tenantId: TENANT_A,
    reconciledAtIso: '2026-12-31T12:00:00.000Z',
    records: [baseIntraRecord(), baseInterRecord()],
  };

  const r1 = reconcileGm25Settlements(input);
  const r2 = reconcileGm25Settlements(input);
  assert.equal(r1.reportDigest, r2.reportDigest);
  assert.equal(verifyGm25ReconciliationReport(r1).valid, true);

  // Tamper 1 paisa inside totalsPaise without recomputing digest
  const tamperedTotals = {
    ...r1,
    totalsPaise: {
      ...r1.totalsPaise,
      bankSettledPaise: '348001',
    },
  };
  const checkTampered = verifyGm25ReconciliationReport(tamperedTotals);
  assert.equal(checkTampered.valid, false);
  if (!checkTampered.valid) {
    assert.equal(checkTampered.reason, 'REPORT_DIGEST_TAMPERED');
  }
});

test('16. Zero JS Number() or parseFloat() calls exist anywhere in gm25SettlementReconciler.ts money paths', () => {
  const source = fs.readFileSync(
    path.resolve(process.cwd(), 'server/gm25/gm25SettlementReconciler.ts'),
    'utf8'
  );
  const codeLines = source
    .split('\n')
    .filter((line) => !line.trim().startsWith('*') && !line.trim().startsWith('//'))
    .join('\n');

  assert.doesNotMatch(codeLines, /\bNumber\s*\(/);
  assert.doesNotMatch(codeLines, /\bparseFloat\s*\(/);
});

test('17. Zero raw PII (Aadhaar, PAN, mobile, GPS) accepted in identifiers or emitted in reports', () => {
  const report = reconcileGm25Settlements({
    tenantId: TENANT_A,
    records: [baseIntraRecord(), baseInterRecord()],
  });
  const json = JSON.stringify(report);

  assert.doesNotMatch(json, /(?<![A-Za-z0-9-])\d{4}(?:[\s-]\d{4}[\s-]\d{4}|\d{8})(?![A-Za-z0-9-])/);
  assert.doesNotMatch(json, /\b[A-Za-z]{5}[0-9]{4}[A-Za-z]\b/);
  assert.doesNotMatch(json, /(?<![A-Za-z0-9])(?:\+?91[\s-]*)?[6-9]\d{4}[\s-]?\d{5}(?![A-Za-z0-9])/);
  assert.doesNotMatch(json, /(?<![A-Za-z0-9.])-?(?:[1-8]?\d\.\d{3,8})\s*[\s,;]+\s*-?(?:1[0-7]\d|\d{1,2})\.\d{3,8}(?![A-Za-z0-9.])/);

  // Raw mobile or email embedded in UTR or settlementId is caught & rejected fail-closed
  assert.throws(
    () =>
      reconcileGm25Settlements({
        tenantId: TENANT_A,
        records: [baseIntraRecord({ utrReference: '9876543210' })],
      }),
    Gm25ReconciliationError
  );
});

test('18. Empty batch reconciles cleanly with zero totals and allMatched=false', () => {
  const report = reconcileGm25Settlements({
    tenantId: TENANT_A,
    records: [],
  });

  assert.equal(report.recordCount, 0);
  assert.equal(report.allMatched, false);
  assert.equal(report.totalsPaise.approvedMusterPayablePaise, '0');
  assert.equal(report.totalsPaise.workerFeePaise, '0');
  assert.equal(verifyGm25ReconciliationReport(report).valid, true);
  assert.equal(Object.isFrozen(report), true);
  assert.equal(Object.isFrozen(report.totalsPaise), true);
});
