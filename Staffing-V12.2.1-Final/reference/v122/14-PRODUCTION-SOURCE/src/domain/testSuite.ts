/**
 * Shared deterministic test definitions executable in both Node.js (node:test)
 * and live inside the AtithiOps browser verification panel.
 */
import {
  INR,
  calculateIndianPlatformTaxes,
  calculateShutdownReserve,
  calculateTier1Fee,
  calculateTier2Split,
  evaluateOperatorEligibility,
  optimizeZeroRecoveryMargin,
  SUPPLEMENTARY_SERVICES_CATALOG,
} from './commercial';
import {
  computeTrialBalance,
  createInitialSeedLedger,
  postJournalEntry,
  reverseJournalEntry,
} from './ledger';
import {
  calculateDeterministicRefund,
  checkPaymentProviderEligibility,
  MockPaymentProvider,
} from './paymentProvider';
import { transitionShiftStatus, validateClockTimestamps, workerSoftwareFeePaise } from './attendance';
import { assertTenantAccess, hasPermission } from './rbac';

export interface LiveTestCase {
  id: string;
  category: 'Commercial' | 'Ledger' | 'Payments' | 'Attendance' | 'Security';
  name: string;
  run: () => void;
}

export interface LiveTestResult {
  id: string;
  category: LiveTestCase['category'];
  name: string;
  passed: boolean;
  durationMs: number;
  error?: string;
}

function assertEq<T>(actual: T, expected: T, msg: string): void {
  if (actual !== expected) {
    throw new Error(`${msg}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

function assertTrue(condition: boolean, msg: string): void {
  if (!condition) {
    throw new Error(msg);
  }
}

export const V122_TEST_CASES: LiveTestCase[] = [
  {
    id: 'T-COM-01',
    category: 'Commercial',
    name: 'Tier 1 fee equals ₹0 when u = 0 accepted reports',
    run: () => {
      const r = calculateTier1Fee(0);
      assertEq(r.feePaise, 0, 'u=0 fee');
      assertEq(r.bindingBranch, 'ZERO', 'u=0 branch');
    },
  },
  {
    id: 'T-COM-02',
    category: 'Commercial',
    name: 'Tier 1 linear ramp binds for 1 <= u <= 10 and switches to hybrid at u = 11',
    run: () => {
      assertEq(calculateTier1Fee(1).feePaise, 3400, 'u=1 (₹34)');
      assertEq(calculateTier1Fee(1).bindingBranch, 'LINEAR_RAMP', 'u=1 branch');
      assertEq(calculateTier1Fee(10).feePaise, 43900, 'u=10 (₹439)');
      assertEq(calculateTier1Fee(10).bindingBranch, 'LINEAR_RAMP', 'u=10 branch');
      assertEq(calculateTier1Fee(11).feePaise, 47200, 'u=11 (₹472)');
      assertEq(calculateTier1Fee(11).bindingBranch, 'HYBRID_BASE_PLUS_UNIT', 'u=11 branch');
      assertEq(calculateTier1Fee(18).feePaise, 62600, 'u=18 (₹626)');
    },
  },
  {
    id: 'T-COM-03',
    category: 'Commercial',
    name: 'Tier 1 fee is monotonically non-decreasing across u = 0..500',
    run: () => {
      let prev = -1;
      for (let u = 0; u <= 500; u++) {
        const fee = calculateTier1Fee(u).feePaise;
        assertTrue(fee >= prev, `Non-monotonic at u=${u}`);
        prev = fee;
      }
    },
  },
  {
    id: 'T-COM-04',
    category: 'Commercial',
    name: 'Tier 2 splits exact 55/45 integer paise with odd-paisa remainder favoring operator',
    run: () => {
      const odd = calculateTier2Split({
        grossRecoveredPaise: 1001,
        directRecoveryExpensePaise: 0,
        crossInvoiceExpensePaise: 0,
        priorRecognizedPaise: 0,
        disqualifier: 'NONE',
        independentlyVerified: true,
      });
      assertEq(odd.eligible, true, 'odd eligible');
      assertEq(odd.platformSharePaise, 550, 'platform floor 55%');
      assertEq(odd.operatorSharePaise, 451, 'operator gets remainder');
      assertEq(odd.platformSharePaise + odd.operatorSharePaise, 1001, 'sum conservation');
    },
  },
  {
    id: 'T-COM-05',
    category: 'Commercial',
    name: 'Tier 2 returns strictly ₹0 for all 9 disqualifiers & unverified or negative recovery',
    run: () => {
      const disqualifiers = [
        'FAILED_RECOVERY',
        'UNVERIFIED_RECOVERY',
        'ORDINARY_COLLECTION',
        'PREPAID_AMOUNT',
        'DISPUTED_RECOVERY',
        'DUPLICATE_RECOVERY',
        'PREVIOUSLY_RECOGNIZED',
        'REVERSED_RECOVERY',
        'ARTIFICIALLY_ATTRIBUTED',
      ] as const;
      for (const d of disqualifiers) {
        const r = calculateTier2Split({
          grossRecoveredPaise: INR(50000),
          directRecoveryExpensePaise: 0,
          crossInvoiceExpensePaise: 0,
          priorRecognizedPaise: 0,
          disqualifier: d,
          independentlyVerified: true,
        });
        assertEq(r.platformSharePaise, 0, `Disqualifier ${d} must yield ₹0`);
      }
      const neg = calculateTier2Split({
        grossRecoveredPaise: INR(1000),
        directRecoveryExpensePaise: INR(800),
        crossInvoiceExpensePaise: INR(500),
        priorRecognizedPaise: 0,
        disqualifier: 'NONE',
        independentlyVerified: true,
      });
      assertEq(neg.eligible, false, 'negative net recovery blocked');
      assertEq(neg.platformSharePaise, 0, 'negative net recovery ₹0 fee');
    },
  },
  {
    id: 'T-COM-06',
    category: 'Commercial',
    name: 'Projected Tier 2 earnings cannot rescue an ineligible operator',
    run: () => {
      const r = evaluateOperatorEligibility({
        operatorGrossMarginBeforeTier1Paise: INR(300),
        acceptedReports: 15, // Tier 1 = ₹560 => standalone = -₹260
        projectedTier2OperatorSharePaise: INR(25000),
        workerWelfareCompliant: true,
        minimumReserveFunded: true,
        kycVerified: true,
      });
      assertEq(r.eligible, false, 'must reject');
      assertEq(r.tier2RescueBlocked, true, 'must flag rescue blocked');
    },
  },
  {
    id: 'T-COM-07',
    category: 'Commercial',
    name: 'Indian GST (18%), Sec 52 TCS (0.5%), and Sec 194-O TDS (0.1%) match statutory rates',
    run: () => {
      const tax = calculateIndianPlatformTaxes(INR(10000), {
        isEcoMarketplaceMode: true,
        isIndividualUnder5L: false,
      });
      assertEq(tax.gst18Paise, INR(1800), 'GST 18%');
      assertEq(tax.cgst9Paise + tax.sgst9Paise, tax.gst18Paise, 'CGST+SGST conservation');
      assertEq(tax.ecoTcs05Paise, INR(50), 'Sec 52 TCS 0.5%');
      assertEq(tax.tds194O01Paise, INR(10), 'Sec 194-O TDS 0.1%');

      const exempt = calculateIndianPlatformTaxes(INR(10000), {
        isEcoMarketplaceMode: true,
        isIndividualUnder5L: true,
      });
      assertEq(exempt.tds194O01Paise, 0, '₹5L threshold exemption');
    },
  },
  {
    id: 'T-COM-08',
    category: 'Commercial',
    name: 'Zero-recovery margin optimizer reaches ≥30% only with minimal supplementary bundle',
    run: () => {
      const tier1Only = optimizeZeroRecoveryMargin({
        activeAccounts: 25,
        reportsPerAccount: 18,
        baseOperatingCostPerAccountPaise: INR(240),
        fixedMonthlyOverheadPaise: INR(8000),
        corporateTaxRatePct: 25.17,
        services: SUPPLEMENTARY_SERVICES_CATALOG.map((s) => ({
          id: s.id,
          enabled: false,
          adoptionPct: 0,
          monthlyPricePaise: s.monthlyPricePaise,
        })),
      });
      assertTrue(tier1Only.postTaxMarginPct < 10, 'Tier 1 alone stays fragile (<10%)');

      const withBundle = optimizeZeroRecoveryMargin({
        activeAccounts: 25,
        reportsPerAccount: 18,
        baseOperatingCostPerAccountPaise: INR(240),
        fixedMonthlyOverheadPaise: INR(8000),
        corporateTaxRatePct: 25.17,
        services: SUPPLEMENTARY_SERVICES_CATALOG.map((s) => ({
          id: s.id,
          enabled: s.selectedInMinimalBundle,
          adoptionPct: s.defaultAdoptionPct,
          monthlyPricePaise: s.monthlyPricePaise,
        })),
      });
      assertTrue(withBundle.postTaxMarginPct >= 30, 'Minimal bundle A+B+J clears 30% target');
    },
  },
  {
    id: 'T-COM-09',
    category: 'Commercial',
    name: 'Dynamic shutdown reserve aggregates runway, refunds, disputes, and worker wages',
    run: () => {
      const reserve = calculateShutdownReserve({
        monthlyFixedInfraPaise: INR(12000),
        pendingRefundLiabilityPaise: INR(15000),
        disputedAmountsPaise: INR(8000),
        unpaidWorkerObligationsPaise: INR(36000),
        windDownMonths: 3,
      });
      assertEq(reserve, INR(95000), 'reserve sum');
    },
  },
  {
    id: 'T-LED-01',
    category: 'Ledger',
    name: 'Seeded double-entry ledger balances exactly (Δ = 0 paise)',
    run: () => {
      const tb = computeTrialBalance(createInitialSeedLedger());
      assertEq(tb.isBalanced, true, 'balanced');
      assertEq(tb.imbalancePaise, 0, 'zero delta');
      assertTrue(tb.totalDebitsPaise > 0, 'non-empty ledger');
    },
  },
  {
    id: 'T-LED-02',
    category: 'Ledger',
    name: 'Unbalanced journal entry is rejected atomically',
    run: () => {
      let threw = false;
      try {
        postJournalEntry(createInitialSeedLedger(), {
          idempotencyKey: 'TEST:BAD-ENTRY',
          timestampIso: '2026-12-25T10:00:00+05:30',
          eventType: 'BOOKING_ADVANCE',
          description: 'Corrupt entry',
          referenceId: 'BAD-1',
          lines: [
            { account: 'CASH_BANK_CLEARING', direction: 'DEBIT', amountPaise: 5000, memo: 'd' },
            { account: 'CUSTOMER_ADVANCES', direction: 'CREDIT', amountPaise: 4999, memo: 'c' },
          ],
        });
      } catch {
        threw = true;
      }
      assertTrue(threw, 'must throw on 1-paisa imbalance');
    },
  },
  {
    id: 'T-LED-03',
    category: 'Ledger',
    name: 'Duplicate idempotency key never double-posts to financial ledger',
    run: () => {
      const base = createInitialSeedLedger();
      const first = postJournalEntry(base, {
        idempotencyKey: 'TEST:IDEMP-99',
        timestampIso: '2026-12-25T10:00:00+05:30',
        eventType: 'BOOKING_ADVANCE',
        description: 'Advance 99',
        referenceId: 'EVT-99',
        lines: [
          { account: 'CASH_BANK_CLEARING', direction: 'DEBIT', amountPaise: INR(1000), memo: 'in' },
          { account: 'CUSTOMER_ADVANCES', direction: 'CREDIT', amountPaise: INR(1000), memo: 'adv' },
        ],
      });
      const replay = postJournalEntry(first.ledger, {
        idempotencyKey: 'TEST:IDEMP-99',
        timestampIso: '2026-12-25T10:00:05+05:30',
        eventType: 'BOOKING_ADVANCE',
        description: 'Advance 99 replay',
        referenceId: 'EVT-99',
        lines: [
          { account: 'CASH_BANK_CLEARING', direction: 'DEBIT', amountPaise: INR(1000), memo: 'in' },
          { account: 'CUSTOMER_ADVANCES', direction: 'CREDIT', amountPaise: INR(1000), memo: 'adv' },
        ],
      });
      assertEq(first.status, 'POSTED', 'first post');
      assertEq(replay.status, 'DUPLICATE_IGNORED', 'replay ignored');
      assertEq(replay.ledger.length, first.ledger.length, 'no extra row');
    },
  },
  {
    id: 'T-LED-04',
    category: 'Ledger',
    name: 'Append-only reversal preserves original entry and restores exact net balance',
    run: () => {
      const base = createInitialSeedLedger();
      const rev = reverseJournalEntry(base, 'JRN-0001', 'Bank reversal test', '2026-12-25T12:00:00+05:30');
      assertEq(rev.status, 'POSTED', 'reversal posted');
      assertEq(rev.ledger.length, base.length + 1, 'original preserved');
      const tb = computeTrialBalance(rev.ledger);
      assertEq(tb.isBalanced, true, 'still balanced');
    },
  },
  {
    id: 'T-PAY-01',
    category: 'Payments',
    name: 'Deterministic cancellation refund matches disclosed notice windows',
    run: () => {
      assertEq(
        calculateDeterministicRefund({ advancePaidPaise: INR(10000), hoursBeforeEvent: 72, shiftAlreadyStarted: false }).refundablePaise,
        INR(10000),
        '>=48h = 100%'
      );
      assertEq(
        calculateDeterministicRefund({ advancePaidPaise: INR(10000), hoursBeforeEvent: 30, shiftAlreadyStarted: false }).refundablePaise,
        INR(7500),
        '24-47h = 75%'
      );
      assertEq(
        calculateDeterministicRefund({ advancePaidPaise: INR(10000), hoursBeforeEvent: 6, shiftAlreadyStarted: false }).refundablePaise,
        INR(5000),
        '<24h = 50%'
      );
      assertEq(
        calculateDeterministicRefund({ advancePaidPaise: INR(10000), hoursBeforeEvent: 0, shiftAlreadyStarted: true }).refundablePaise,
        0,
        'started = 0%'
      );
    },
  },
  {
    id: 'T-PAY-02',
    category: 'Payments',
    name: 'Razorpay Route blocks live activation below ₹40 Lakh annual GSTR-3B turnover',
    run: () => {
      const blocked = checkPaymentProviderEligibility('RAZORPAY_ROUTE', INR(12_00_000));
      assertEq(blocked.allowed, false, 'blocked under ₹40L');
      const allowed = checkPaymentProviderEligibility('RAZORPAY_ROUTE', INR(45_00_000));
      assertEq(allowed.allowed, true, 'eligible >= ₹40L');
    },
  },
  {
    id: 'T-PAY-03',
    category: 'Payments',
    name: 'Mock payment webhook blocks duplicate event IDs',
    run: () => {
      const provider = new MockPaymentProvider();
      const first = provider.processWebhook({
        eventId: 'evt_wh_001',
        referenceId: 'EVT-101',
        amountPaise: INR(5000),
        type: 'PAYMENT_CAPTURED',
      });
      const dup = provider.processWebhook({
        eventId: 'evt_wh_001',
        referenceId: 'EVT-101',
        amountPaise: INR(5000),
        type: 'PAYMENT_CAPTURED',
      });
      assertEq(first.accepted, true, 'first accepted');
      assertEq(dup.duplicate, true, 'second flagged duplicate');
      assertEq(dup.accepted, false, 'second blocked');
    },
  },
  {
    id: 'T-ATT-01',
    category: 'Attendance',
    name: 'Attendance state machine blocks illegal jumps, duplicates, and inverted timestamps',
    run: () => {
      assertEq(transitionShiftStatus('INVITED', 'SETTLED').ok, false, 'illegal jump blocked');
      assertEq(transitionShiftStatus('CHECKED_IN', 'CHECKED_IN').ok, false, 'duplicate blocked');
      assertEq(transitionShiftStatus('CHECKED_IN', 'CHECKED_OUT').ok, true, 'valid transition');
      assertEq(
        validateClockTimestamps('2026-12-25T18:00:00+05:30', '2026-12-25T16:00:00+05:30').valid,
        false,
        'inverted timestamps rejected'
      );
      assertEq(workerSoftwareFeePaise(), 0, 'worker software fee strictly ₹0');
    },
  },
  {
    id: 'T-SEC-01',
    category: 'Security',
    name: 'RBAC enforces least privilege and strict tenant isolation',
    run: () => {
      const worker = { userId: 'u-w1', role: 'WORKER' as const, orgId: 'org-agency-1' };
      const hotel = { userId: 'u-h1', role: 'HOTEL_MANAGER' as const, orgId: 'org-hotel-1' };
      assertEq(hasPermission(worker, 'ledger:post'), false, 'worker cannot post ledger');
      assertEq(hasPermission(worker, 'recovery:verify'), false, 'worker cannot verify recovery');
      assertEq(hasPermission(hotel, 'org:suspend'), false, 'hotel cannot suspend orgs');
      assertEq(assertTenantAccess(hotel, 'org-hotel-2'), false, 'cross-tenant blocked');
      assertEq(assertTenantAccess(hotel, 'org-hotel-1'), true, 'own-tenant allowed');
    },
  },
];

export function runAllV122Tests(): LiveTestResult[] {
  return V122_TEST_CASES.map((tc) => {
    const start = typeof performance !== 'undefined' ? performance.now() : Date.now();
    try {
      tc.run();
      const end = typeof performance !== 'undefined' ? performance.now() : Date.now();
      return {
        id: tc.id,
        category: tc.category,
        name: tc.name,
        passed: true,
        durationMs: Number(Math.max(0.01, end - start).toFixed(2)),
      };
    } catch (err) {
      const end = typeof performance !== 'undefined' ? performance.now() : Date.now();
      return {
        id: tc.id,
        category: tc.category,
        name: tc.name,
        passed: false,
        durationMs: Number(Math.max(0.01, end - start).toFixed(2)),
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });
}
