import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PayoutAlertGuardError,
  evaluatePayoutReconciliationAlerts,
  parseStrictUtcIsoMs,
  type BankWebhookEvent,
  type PayoutLedgerRecord,
} from './v4PayoutReconciliationAlertRules';

const AS_OF_UTC = '2027-01-20T12:00:00.000Z';

function baseWorkerPayout(overrides: Partial<PayoutLedgerRecord> = {}): PayoutLedgerRecord {
  return {
    payoutId: 'pay-w-101',
    tenantId: 'ten-blr-01',
    payeeRole: 'WORKER',
    status: 'SETTLED',
    initiatedAtUtcIso: '2027-01-20T09:00:00.000Z',
    expectedNetPaise: 125_000n,
    workerFeeOrDeductionPaise: 0n,
    settledAmountPaise: 125_000n,
    utrReference: 'UTR20270120XYZ101',
    bounceRetryCount: 0,
    bankAccountNumber: '50100' + '99887766',
    ifscCode: 'HDFC0' + '001234',
    payeePan: 'AA' + 'BCP' + '4321' + 'K',
    ...overrides,
  };
}

test('1. Returns 0 alerts and cleanReconciled: true on healthy balanced DBT payout batch', () => {
  const report = evaluatePayoutReconciliationAlerts({
    asOfUtcIso: AS_OF_UTC,
    payouts: [baseWorkerPayout()],
    webhooks: [
      {
        webhookEventId: 'wh-101',
        payoutId: 'pay-w-101',
        eventStatus: 'SETTLED',
        receivedAtUtcIso: '2027-01-20T09:05:00.000Z',
        reportedAmountPaise: 125_000n,
        utrReference: 'UTR20270120XYZ101',
      },
    ],
  });

  assert.equal(report.cleanReconciled, true);
  assert.equal(report.alertCounts.total, 0);
  assert.equal(report.reportDigestSha256.length, 64);
});

test('2. Raises P1 STUCK_INITIATED_GT_4H when INITIATED payout exceeds 4h and stays silent at <= 4h', () => {
  const stuck = evaluatePayoutReconciliationAlerts({
    asOfUtcIso: AS_OF_UTC,
    payouts: [
      baseWorkerPayout({
        payoutId: 'pay-stuck-4h01m',
        status: 'INITIATED',
        initiatedAtUtcIso: '2027-01-20T07:59:00.000Z', // 4h01m prior
        settledAmountPaise: null,
        utrReference: null,
      }),
      baseWorkerPayout({
        payoutId: 'pay-ok-exact4h',
        status: 'INITIATED',
        initiatedAtUtcIso: '2027-01-20T08:00:00.000Z', // exact 4h00m (not > 4h)
        settledAmountPaise: null,
        utrReference: null,
      }),
    ],
    webhooks: [],
  });

  assert.equal(stuck.alertCounts.P1, 1);
  assert.equal(stuck.alerts[0].ruleCode, 'STUCK_INITIATED_GT_4H');
  assert.equal(stuck.alerts[0].targetId, 'pay-stuck-4h01m');
});

test('3. Raises P0 DUPLICATE_UTR when identical UTR maps to multiple distinct payouts', () => {
  const sharedUtr = 'UTR_SHARED_9988';
  const report = evaluatePayoutReconciliationAlerts({
    asOfUtcIso: AS_OF_UTC,
    payouts: [
      baseWorkerPayout({ payoutId: 'pay-dup-1', utrReference: sharedUtr }),
      baseWorkerPayout({ payoutId: 'pay-dup-2', utrReference: sharedUtr }),
    ],
    webhooks: [],
  });

  assert.equal(report.alertCounts.P0, 1);
  assert.equal(report.alerts[0].ruleCode, 'DUPLICATE_UTR');
  assert.equal(report.alerts[0].severity, 'P0');
  assert.equal(report.alerts[0].maskedIdentifiers.utrLast4, '********9988');
});

test('4. Detects BigInt AMOUNT_MISMATCH P0 cleanly even above Number.MAX_SAFE_INTEGER', () => {
  const megaExpected = 9_007_199_254_740_995n;
  const megaSettled = 9_007_199_254_740_994n; // 1 paisa off above MAX_SAFE_INTEGER!

  const report = evaluatePayoutReconciliationAlerts({
    asOfUtcIso: AS_OF_UTC,
    payouts: [
      baseWorkerPayout({
        payoutId: 'pay-mega-diff',
        payeeRole: 'AGENCY',
        expectedNetPaise: megaExpected,
        settledAmountPaise: megaSettled,
      }),
    ],
    webhooks: [],
  });

  assert.equal(report.alertCounts.P0, 1);
  assert.equal(report.alerts[0].ruleCode, 'AMOUNT_MISMATCH');
  assert.ok(report.alerts[0].message.includes('delta=1'));
});

test('5. Raises P1 BANK_BOUNCE_CAP_REACHED when retries reach configured cap', () => {
  const report = evaluatePayoutReconciliationAlerts({
    asOfUtcIso: AS_OF_UTC,
    payouts: [
      baseWorkerPayout({
        payoutId: 'pay-bounce-3',
        status: 'BOUNCED',
        settledAmountPaise: null,
        bounceRetryCount: 3,
      }),
    ],
    webhooks: [],
  });

  assert.equal(report.alertCounts.P1, 1);
  assert.equal(report.alerts[0].ruleCode, 'BANK_BOUNCE_CAP_REACHED');
});

test('6. Raises P2 ORPHAN_WEBHOOK_EVENT for unmatched webhook and ranks P0 -> P1 -> P2 cleanly', () => {
  const report = evaluatePayoutReconciliationAlerts({
    asOfUtcIso: AS_OF_UTC,
    payouts: [
      baseWorkerPayout({
        payoutId: 'pay-stuck-p1',
        status: 'PROCESSING',
        initiatedAtUtcIso: '2027-01-20T06:00:00.000Z',
        settledAmountPaise: null,
        utrReference: null,
      }),
      baseWorkerPayout({
        payoutId: 'pay-fee-p0',
        workerFeeOrDeductionPaise: 500n,
        utrReference: 'UTR20270120XYZ202',
      }),
    ],
    webhooks: [
      {
        webhookEventId: 'wh-orphan-99',
        payoutId: 'pay-unknown-999',
        eventStatus: 'SETTLED',
        receivedAtUtcIso: '2027-01-20T11:30:00.000Z',
        utrReference: 'UTR9999',
      },
    ],
  });

  assert.equal(report.alertCounts.P0, 1);
  assert.equal(report.alertCounts.P1, 1);
  assert.equal(report.alertCounts.P2, 1);
  assert.equal(report.alerts[0].severity, 'P0');
  assert.equal(report.alerts[1].severity, 'P1');
  assert.equal(report.alerts[2].severity, 'P2');
  assert.equal(report.alerts[2].ruleCode, 'ORPHAN_WEBHOOK_EVENT');
});

test('7. Raises P0 WORKER_FEE_NONZERO immediately on any worker fee or wage deduction', () => {
  const report = evaluatePayoutReconciliationAlerts({
    asOfUtcIso: AS_OF_UTC,
    payouts: [
      baseWorkerPayout({
        payoutId: 'pay-worker-fee-bad',
        payeeRole: 'WORKER',
        workerFeeOrDeductionPaise: 100n,
      }),
    ],
    webhooks: [],
  });

  assert.equal(report.alertCounts.P0, 1);
  assert.equal(report.alerts[0].ruleCode, 'WORKER_FEE_NONZERO');
});

test('8. Masks bank account, IFSC, PAN, and UTR to last 4 characters only across alerts and messages', () => {
  const rawAcct = '50100' + '9988' + '7766';
  const rawIfsc = 'HDFC0' + '00' + '1234';
  const rawPan = 'AA' + 'BCP' + '4321' + 'K';

  const report = evaluatePayoutReconciliationAlerts({
    asOfUtcIso: AS_OF_UTC,
    payouts: [
      baseWorkerPayout({
        payoutId: 'pay-mask-check',
        status: 'BOUNCED',
        settledAmountPaise: null,
        bounceRetryCount: 3,
        bankAccountNumber: rawAcct,
        ifscCode: rawIfsc,
        payeePan: rawPan,
      }),
    ],
    webhooks: [],
  });

  const alert = report.alerts[0];
  assert.equal(alert.maskedIdentifiers.accountLast4, '********7766');
  assert.equal(alert.maskedIdentifiers.ifscLast4, '*******1234');
  assert.equal(alert.maskedIdentifiers.panLast4, '******321K');

  const serialized = JSON.stringify(report);
  assert.equal(serialized.includes('501009988'), false);
  assert.equal(serialized.includes('HDFC000'), false);
  assert.equal(serialized.includes('AABCP4321'), false);
});

test('9. Prototype-key safety (constructor/__proto__/toString) via Map/Set and strict UTC ISO validation', () => {
  const protoWebhook: BankWebhookEvent = {
    webhookEventId: '__proto__',
    payoutId: 'constructor',
    eventStatus: 'SETTLED',
    receivedAtUtcIso: '2027-01-20T11:00:00.000Z',
    utrReference: 'UTRPROTO1',
  };

  const report = evaluatePayoutReconciliationAlerts({
    asOfUtcIso: AS_OF_UTC,
    payouts: [baseWorkerPayout({ payoutId: 'toString' })],
    webhooks: [protoWebhook],
  });

  // 'constructor' is NOT in payoutById Map, so must cleanly flag ORPHAN_WEBHOOK_EVENT
  assert.equal(report.alertCounts.P2, 1);
  assert.equal(report.alerts[0].ruleCode, 'ORPHAN_WEBHOOK_EVENT');
  assert.equal(report.alerts[0].targetId, '__proto__');

  // Strict UTC ISO-8601 rejects invalid calendar dates and non-Z timestamps
  assert.throws(
    () => parseStrictUtcIsoMs('2027-02-30T10:00:00Z', 'asOfUtcIso'),
    (err: unknown) => err instanceof PayoutAlertGuardError && err.code === 'INVALID_TIMESTAMP',
  );
  assert.throws(
    () => parseStrictUtcIsoMs('2027-01-20T10:00:00+05:30', 'asOfUtcIso'),
    (err: unknown) => err instanceof PayoutAlertGuardError && err.code === 'INVALID_TIMESTAMP',
  );
});

test('10. Produces deterministic order-invariant SHA-256 alert dedupe fingerprints & report digest', () => {
  const p1 = baseWorkerPayout({ payoutId: 'pay-a', workerFeeOrDeductionPaise: 100n, utrReference: 'UTRA1111' });
  const p2 = baseWorkerPayout({
    payoutId: 'pay-b',
    status: 'INITIATED',
    initiatedAtUtcIso: '2027-01-20T05:00:00.000Z',
    settledAmountPaise: null,
    utrReference: null,
  });

  const rA = evaluatePayoutReconciliationAlerts({ asOfUtcIso: AS_OF_UTC, payouts: [p1, p2], webhooks: [] });
  const rB = evaluatePayoutReconciliationAlerts({ asOfUtcIso: AS_OF_UTC, payouts: [p2, p1], webhooks: [] });

  assert.equal(rA.reportDigestSha256, rB.reportDigestSha256);
  assert.deepEqual(
    rA.alerts.map((a) => a.fingerprintSha256),
    rB.alerts.map((a) => a.fingerprintSha256),
  );
});

// ---- Audit wave 2 regression tests (R-numbered) ----
function r2Payout(overrides: Partial<PayoutLedgerRecord> = {}): PayoutLedgerRecord {
  return {
    payoutId: 'pay-r2-0001',
    tenantId: 'tenant-r2-01',
    payeeRole: 'BUYER',
    status: 'SETTLED',
    initiatedAtUtcIso: '2027-01-01T00:00:00Z',
    expectedNetPaise: 1000n,
    workerFeeOrDeductionPaise: 0n,
    bounceRetryCount: 0,
    utrReference: 'UTRR2UTR1',
    ...overrides,
  };
}

test('R1. A duplicate payoutId is rejected instead of silently overwriting the earlier record', () => {
  assert.throws(
    () =>
      evaluatePayoutReconciliationAlerts({
        asOfUtcIso: '2027-01-02T00:00:00Z',
        payouts: [r2Payout({ expectedNetPaise: 1000n }), r2Payout({ expectedNetPaise: 5000n })],
        webhooks: [],
      }),
    (e: unknown) => e instanceof PayoutAlertGuardError && e.code === 'MALFORMED_INPUT',
  );
});

test('R2. Rejected role and status values are not echoed into error messages (PAN-shaped input stays out)', () => {
  assert.throws(
    () => evaluatePayoutReconciliationAlerts({ asOfUtcIso: '2027-01-02T00:00:00Z', payouts: [r2Payout({ payeeRole: 'ABCDE1234F' as any })], webhooks: [] }),
    (e: unknown) => e instanceof PayoutAlertGuardError && !e.message.includes('ABCDE1234F'),
  );
  assert.throws(
    () => evaluatePayoutReconciliationAlerts({ asOfUtcIso: '2027-01-02T00:00:00Z', payouts: [r2Payout({ status: 'ABCDE1234F' as any })], webhooks: [] }),
    (e: unknown) => e instanceof PayoutAlertGuardError && !e.message.includes('ABCDE1234F'),
  );
});
