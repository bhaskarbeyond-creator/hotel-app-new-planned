/**
 * AtithiOps V14.2 — Unified Executable Pure-Domain Test Suite (46 Assertions)
 * Runs identically inside Node.js (`npx tsx --test src/domain/domain.test.ts`)
 * and live inside the browser Audit Console.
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
  LEDGER_EVENT_TYPES,
  computePayloadFingerprint,
  computeTrialBalance,
  createInitialSeedLedger,
  postJournalEntry,
  reverseJournalEntry,
  sha256HexSync,
} from './ledger';
import {
  calculateDeterministicRefund,
  checkPaymentProviderEligibility,
  hmacSha256HexSync,
  MockPaymentProvider,
  verifyRazorpayWebhookSignature,
} from './paymentProvider';
import {
  transitionShiftStatus,
  validateClockTimestamps,
  workerSoftwareFeePaise,
} from './attendance';
import {
  assertTenantAccess,
  canIndependentlyApprove,
  canIndependentlyResolveDispute,
  canPostLedgerWithDualControl,
  hasPermission,
  requiresDualControl,
  type AuthContext,
} from './rbac';
import {
  approveBanquetReport,
  issueReportCorrection,
  V1221_JOINT_STRESS_STATES,
  v1221CoreFee,
  v1221FleetModel,
  v1221MinimumBundles,
  v1221OperatorCheck,
  v1221QuoteFloorRupees,
  v1221ShutdownReserve,
  v13CountBillableReports,
  v13FindHotelMilestones,
  v13HotelSaasModel,
  v13WorkerMinimumPaise,
  v14AnnualContractModel,
  v14CashFlowStressScenarios,
  v14CashFlowValley,
  v14FindHardenedMilestones,
  v14FourPricingTracks,
  v14HardenedSaasModel,
  type StatefulReportRecord,
} from './v13Engine';
import { OPENAPI_YAML_SPEC, POSTGRES_MIGRATION_SQL, POSTGRES_SEED_SQL } from '../data/sqlSchema';

export interface LiveTestResult {
  id: string;
  category: string;
  name: string;
  passed: boolean;
  durationMs: number;
  error?: string;
}

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

export function runAllV122Tests(): LiveTestResult[] {
  const specs: Array<{ id: string; category: string; name: string; fn: () => void }> = [
    // --- Commercial Engine ---
    {
      id: 'T-COM-01',
      category: 'Commercial',
      name: 'Tier 1 fee equals ₹0 when u = 0 accepted reports',
      fn: () => {
        const r = calculateTier1Fee(0);
        assert(r.feePaise === 0, `Expected 0 paise, got ${r.feePaise}`);
        assert(r.bindingBranch === 'ZERO', `Expected ZERO branch, got ${r.bindingBranch}`);
      },
    },
    {
      id: 'T-COM-02',
      category: 'Commercial',
      name: 'Tier 1 linear ramp binds for 1 <= u <= 10 and switches to hybrid at u = 11',
      fn: () => {
        assert(calculateTier1Fee(1).feePaise === 3400, 'u=1 must equal ₹34');
        assert(calculateTier1Fee(10).feePaise === 43900, 'u=10 must equal ₹439');
        assert(calculateTier1Fee(11).feePaise === 47200, 'u=11 must equal ₹472');
        assert(calculateTier1Fee(18).feePaise === 62600, 'u=18 must equal ₹626');
      },
    },
    {
      id: 'T-COM-03',
      category: 'Commercial',
      name: 'Tier 1 fee is monotonically non-decreasing across u = 0..500',
      fn: () => {
        let prev = -1;
        for (let u = 0; u <= 500; u++) {
          const fee = calculateTier1Fee(u).feePaise;
          assert(fee >= prev, `Non-monotonic at u=${u}`);
          prev = fee;
        }
      },
    },
    {
      id: 'T-COM-04',
      category: 'Commercial',
      name: 'Tier 2 splits exact 55/45 integer paise with odd-paisa favoring operator',
      fn: () => {
        for (const net of [100, 101, 1001, 99999]) {
          const r = calculateTier2Split({
            grossRecoveredPaise: net,
            directRecoveryExpensePaise: 0,
            crossInvoiceExpensePaise: 0,
            priorRecognizedPaise: 0,
            disqualifier: 'NONE',
            independentlyVerified: true,
          });
          assert(r.platformSharePaise + r.operatorSharePaise === net, 'Split sum invariant violated');
          assert(
            Number.isInteger(r.platformSharePaise) && Number.isInteger(net) &&
              BigInt(r.platformSharePaise) * 100n <= BigInt(net) * 55n,
            'Platform over-took > 55%'
          );
        }
      },
    },
    {
      id: 'T-COM-05',
      category: 'Commercial',
      name: 'Tier 2 returns strictly ₹0 for all 9 disqualifiers & unverified claims',
      fn: () => {
        const dq = [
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
        for (const disqualifier of dq) {
          const r = calculateTier2Split({
            grossRecoveredPaise: 500000,
            directRecoveryExpensePaise: 0,
            crossInvoiceExpensePaise: 0,
            priorRecognizedPaise: 0,
            disqualifier,
            independentlyVerified: true,
          });
          assert(r.platformSharePaise === 0, `Expected ₹0 for ${disqualifier}`);
        }
      },
    },
    {
      id: 'T-COM-06',
      category: 'Commercial',
      name: 'Projected Tier 2 earnings cannot rescue an ineligible operator',
      fn: () => {
        const r = evaluateOperatorEligibility({
          operatorGrossMarginBeforeTier1Paise: INR(300),
          acceptedReports: 18,
          projectedTier2OperatorSharePaise: INR(5000),
          workerWelfareCompliant: true,
          minimumReserveFunded: true,
          kycVerified: true,
        });
        assert(!r.eligible && r.tier2RescueBlocked, 'Tier 2 must never rescue eligibility');
      },
    },
    {
      id: 'T-COM-07',
      category: 'Commercial',
      name: 'Zero-account optimizer returns ₹0 revenue (V12.2 Math.max(1) bug fixed)',
      fn: () => {
        const r = optimizeZeroRecoveryMargin({
          activeAccounts: 0,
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
        assert(r.totalRevenueZeroRecoveryPaise === 0, '0 active accounts must yield ₹0 revenue');
        assert(r.postTaxProfitPaise === -800000, 'Expected exact -₹8,000 fixed overhead');
      },
    },
    {
      id: 'T-COM-08',
      category: 'Commercial',
      name: 'Indian GST (18%), Sec 52 TCS (0.5%), §393 (Income-tax Act 2025, formerly 194-O — CA confirmation required) TDS (0.1%) match statutory rates',
      fn: () => {
        const t = calculateIndianPlatformTaxes(INR(10000), {
          isEcoMarketplaceMode: true,
          isIndividualUnder5L: false,
        });
        assert(t.gst18Paise === INR(1800), 'GST 18% mismatch');
        assert(t.ecoTcs05Paise === INR(50), 'TCS 0.5% mismatch');
        assert(t.tds194O01Paise === INR(10), 'TDS 0.1% mismatch');
      },
    },
    {
      id: 'T-COM-09',
      category: 'Commercial',
      name: 'Dynamic shutdown reserve aggregates runway, refunds, disputes, and wages',
      fn: () => {
        const total = calculateShutdownReserve({
          monthlyFixedInfraPaise: INR(15000),
          pendingRefundLiabilityPaise: INR(40000),
          disputedAmountsPaise: INR(10000),
          unpaidWorkerObligationsPaise: INR(25000),
          windDownMonths: 3,
        });
        assert(total === INR(120000), `Expected ₹1,20,000, got ${total}`);
      },
    },

    // --- Hardened Double-Entry Ledger ---
    {
      id: 'T-LED-01',
      category: 'Ledger',
      name: 'V14.0 seeded double-entry ledger balances exactly (Δ = 0 paise)',
      fn: () => {
        const tb = computeTrialBalance(createInitialSeedLedger());
        assert(tb.isBalanced && tb.imbalancePaise === 0, 'Seed ledger imbalanced');
        assert(tb.entryCount === 4, 'Expected 4 clean seed entries (dead overwrite removed)');
      },
    },
    {
      id: 'T-LED-02',
      category: 'Ledger',
      name: 'Unbalanced journal entry is rejected atomically',
      fn: () => {
        let threw = false;
        try {
          postJournalEntry(createInitialSeedLedger(), {
            idempotencyKey: 'TEST:BAD',
            timestampIso: '2026-12-25T10:00:00+05:30',
            eventType: 'BOOKING_ADVANCE',
            description: 'bad',
            referenceId: 'X',
            lines: [
              { account: 'CASH_BANK_CLEARING', direction: 'DEBIT', amountPaise: 1000, memo: 'd' },
              { account: 'CUSTOMER_ADVANCES', direction: 'CREDIT', amountPaise: 999, memo: 'c' },
            ],
          });
        } catch {
          threw = true;
        }
        assert(threw, 'Expected throw on unbalanced entry');
      },
    },
    {
      id: 'T-LED-03',
      category: 'Ledger',
      name: 'Duplicate idempotency key with IDENTICAL payload replays safely (even reordered lines)',
      fn: () => {
        const seed = createInitialSeedLedger();
        const r = postJournalEntry(seed, {
          idempotencyKey: 'SEED:ADV-EVT-101',
          timestampIso: '2026-12-20T09:30:00+05:30',
          eventType: 'BOOKING_ADVANCE',
          description: 'Simulated own-service advance (Taj Heritage Banquet Hall #EVT-101) — unearned liability',
          referenceId: 'EVT-101',
          lines: [
            { account: 'CUSTOMER_ADVANCES', direction: 'CREDIT', amountPaise: 10000, memo: 'Held unearned prior to acceptance' },
            { account: 'CASH_BANK_CLEARING', direction: 'DEBIT', amountPaise: 10000, memo: 'Mock advance receipt (₹100.00)' },
          ],
        });
        assert(r.status === 'DUPLICATE_IGNORED', `Expected DUPLICATE_IGNORED on reordered lines, got ${r.status}`);
      },
    },
    {
      id: 'T-LED-04',
      category: 'Ledger',
      name: 'Reused idempotency key with ALTERED payload returns 409 CONFLICT_PAYLOAD_MISMATCH',
      fn: () => {
        const seed = createInitialSeedLedger();
        const r = postJournalEntry(seed, {
          idempotencyKey: 'SEED:ADV-EVT-101',
          timestampIso: '2026-12-25T10:00:00+05:30',
          eventType: 'BOOKING_ADVANCE',
          description: 'mutated payload attack',
          referenceId: 'EVT-101',
          lines: [
            { account: 'CASH_BANK_CLEARING', direction: 'DEBIT', amountPaise: 99999, memo: 'tampered' },
            { account: 'CUSTOMER_ADVANCES', direction: 'CREDIT', amountPaise: 99999, memo: 'tampered' },
          ],
        });
        assert(r.status === 'CONFLICT_PAYLOAD_MISMATCH', `Expected CONFLICT_PAYLOAD_MISMATCH, got ${r.status}`);
        assert(r.ledger.length === seed.length, 'Tampered replay must not mutate ledger');
      },
    },
    {
      id: 'T-LED-05',
      category: 'Ledger',
      name: 'Immutable post-EARN reversal restores net balance without deleting history',
      fn: () => {
        const seed = createInitialSeedLedger();
        const rev = reverseJournalEntry(seed, 'JRN-0001', 'Simulated bank clawback', '2026-12-26T10:00:00+05:30');
        const tb = computeTrialBalance(rev.ledger);
        const revRow = tb.rows.find((r) => r.account === 'EARNED_PLATFORM_REVENUE')!;
        assert(rev.ledger.length === seed.length + 1, 'Original entry must remain intact');
        assert(revRow.netBalancePaise === 0, 'Earned revenue must net to ₹0 after reversal');
        assert(tb.isBalanced, 'Ledger must remain balanced after reversal');
      },
    },
    {
      id: 'T-LED-06',
      category: 'Ledger',
      name: 'Pure synchronous FIPS 180-4 SHA-256 fingerprint matches 64-hex PostgreSQL CHECK & preserves line-order invariance',
      fn: () => {
        const seed = createInitialSeedLedger();
        assert(/^[a-f0-9]{64}$/.test(seed[0].payloadFingerprint), 'Fingerprint must be 64 lowercase hex SHA-256');
        assert(
          computePayloadFingerprint({
            eventType: 'BOOKING_ADVANCE',
            referenceId: 'EVT-1',
            timestampIso: '2026-12-20T09:30:00+05:30',
            description: 'Advance receipt',
            lines: [
              { account: 'CASH_BANK_CLEARING', direction: 'DEBIT', amountPaise: 100, memo: 'a' },
              { account: 'CUSTOMER_ADVANCES', direction: 'CREDIT', amountPaise: 100, memo: 'b' },
            ],
          }) ===
            computePayloadFingerprint({
              eventType: 'BOOKING_ADVANCE',
              referenceId: 'EVT-1',
              timestampIso: '2026-12-20T09:30:00+05:30',
              description: 'Advance receipt',
              lines: [
                { account: 'CUSTOMER_ADVANCES', direction: 'CREDIT', amountPaise: 100, memo: 'b' },
                { account: 'CASH_BANK_CLEARING', direction: 'DEBIT', amountPaise: 100, memo: 'a' },
              ],
            }),
          'Canonical SHA-256 must be invariant to line ordering when timestamp/description/memos match'
        );
        assert(
          sha256HexSync('abc') === 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
          'FIPS 180-4 test vector mismatch'
        );
      },
    },
    {
      id: 'T-LED-07',
      category: 'Ledger',
      name: 'Blocks duplicate reversal of same entry even under a DIFFERENT idempotency key',
      fn: () => {
        const seed = createInitialSeedLedger();
        const first = reverseJournalEntry(seed, 'JRN-0002', 'First reversal', '2026-12-26T10:00:00+05:30');
        const dup = postJournalEntry(first.ledger, {
          idempotencyKey: 'ALT-KEY-BYPASS-ATTEMPT',
          timestampIso: '2026-12-26T11:00:00+05:30',
          eventType: 'RECOVERY_REVERSAL',
          description: 'Double reversal attempt',
          reversalOfEntryId: 'JRN-0002',
          referenceId: 'EVT-101',
          lines: [
            { account: 'CUSTOMER_ADVANCES', direction: 'DEBIT', amountPaise: 10000, memo: 'dup' },
            { account: 'CASH_BANK_CLEARING', direction: 'CREDIT', amountPaise: 10000, memo: 'dup' },
          ],
        });
        assert(dup.status === 'CONFLICT_ALREADY_REVERSED', `Expected CONFLICT_ALREADY_REVERSED, got ${dup.status}`);
        assert(dup.ledger.length === first.ledger.length, 'Ledger must not accept second reversal');
      },
    },

    // --- Payments ---
    {
      id: 'T-PAY-01',
      category: 'Payments',
      name: 'Contractual refund calculation favors customer on odd-paisa remainders (Math.floor)',
      fn: () => {
        assert(
          calculateDeterministicRefund({ advancePaidPaise: INR(10000), hoursBeforeEvent: 72, shiftAlreadyStarted: false }).refundablePaise === INR(10000),
          '72h before must refund 100%'
        );
        assert(
          calculateDeterministicRefund({ advancePaidPaise: INR(10000), hoursBeforeEvent: 99, shiftAlreadyStarted: true }).refundablePaise === 0,
          'Started shift must protect worker wages'
        );
        // 101 paise * 25% = 25.25 -> retained floors to 25, customer gets 76 paise!
        const odd = calculateDeterministicRefund({ advancePaidPaise: 101, hoursBeforeEvent: 30, shiftAlreadyStarted: false });
        assert(odd.retainedCancellationFeePaise === 25 && odd.refundablePaise === 76, 'Odd-paisa remainder must favor customer');
      },
    },
    {
      id: 'T-PAY-02',
      category: 'Payments',
      name: 'Razorpay Route blocks live activation at <= ₹40L domestic GSTR-3B turnover',
      fn: () => {
        assert(!checkPaymentProviderEligibility('RAZORPAY_ROUTE', INR(12_00_000)).allowed, 'Must block ₹12L');
        assert(!checkPaymentProviderEligibility('RAZORPAY_ROUTE', INR(40_00_000)).allowed, 'Must block exact ₹40L');
        assert(checkPaymentProviderEligibility('RAZORPAY_ROUTE', INR(45_00_000)).allowed, 'Must allow ₹45L');
      },
    },
    {
      id: 'T-PAY-03',
      category: 'Payments',
      name: 'Webhook deduplicator blocks duplicate provider event IDs',
      fn: () => {
        const provider = new MockPaymentProvider();
        const ev = { eventId: 'wh_1', referenceId: 'EVT-101', amountPaise: INR(1000), type: 'PAYMENT_CAPTURED' as const };
        assert(provider.processWebhook(ev).accepted, 'First must pass');
        assert(provider.processWebhook(ev).duplicate, 'Second must block as duplicate');
      },
    },

    // --- Hardened Attendance & RBAC ---
    {
      id: 'T-ATT-01',
      category: 'Attendance',
      name: 'Fail-closed transitions block silent replace, skip-review & omitted reviewer metadata',
      fn: () => {
        assert(!transitionShiftStatus('CHECKED_IN', 'REPLACED').ok, 'CHECKED_IN cannot be replaced silently');
        assert(!transitionShiftStatus('DISPUTED', 'SETTLED').ok, 'DISPUTED cannot jump straight to SETTLED');
        assert(!transitionShiftStatus('CHECKED_OUT', 'VERIFIED').ok, 'Omitted reviewer metadata MUST fail closed');
        assert(!transitionShiftStatus('DISPUTED', 'RESOLVED_BY_REVIEWER').ok, 'Omitted dispute reviewer MUST fail closed');
        assert(transitionShiftStatus('DISPUTED', 'RESOLVED_BY_REVIEWER', { submitterId: 'u1', independentReviewerId: 'u2' }).ok, 'Independent reviewer resolution allowed');
        assert(!transitionShiftStatus('DISPUTED', 'RESOLVED_BY_REVIEWER', { submitterId: 'u1', independentReviewerId: 'u1' }).ok, 'Self-resolution blocked');
      },
    },
    {
      id: 'T-ATT-02',
      category: 'Attendance',
      name: 'Enforces valid TZ offsets (blocks +99:99) & allows 48h next-morning wedding verify',
      fn: () => {
        assert(!validateClockTimestamps('2026-12-28T17:00:00', '2026-12-28T23:00:00').valid, 'Missing TZ offset must fail');
        assert(!validateClockTimestamps('2026-12-28T17:00:00+99:99', '2026-12-28T23:00:00+05:30').valid, 'Impossible TZ offset must fail');
        assert(
          validateClockTimestamps('2026-12-28T17:30:00+05:30', '2026-12-28T23:15:00+05:30', {
            scheduledStartIso: '2026-12-28T18:00:00+05:30',
            scheduledEndIso: '2026-12-28T23:30:00+05:30',
            verifiedAtIso: '2026-12-29T11:00:00+05:30', // Next morning sign-off (11.5h post-event)
          }).valid,
          'Valid next-morning wedding sign-off within 48h must pass'
        );
        assert(
          !validateClockTimestamps('2026-12-28T17:30:00+05:30', '2026-12-28T23:15:00+05:30', {
            scheduledStartIso: '2026-12-28T18:00:00+05:30',
            scheduledEndIso: '2026-12-28T23:30:00+05:30',
            verifiedAtIso: '2026-12-31T08:00:00+05:30', // >48h late
          }).valid,
          'Verification beyond 48h post-event must fail'
        );
        assert(workerSoftwareFeePaise() === 0, 'Worker fee must always be ₹0');
      },
    },
    {
      id: 'T-SEC-01',
      category: 'Security',
      name: 'Fail-closed RBAC blocks cross-tenant bypass, empty delegations & missing expiry',
      fn: () => {
        const exp = '2099-01-01T00:00:00Z';
        const finance: AuthContext = { userId: 'u_fin', role: 'FINANCE_OPS', orgId: 'org_a', delegatedSiteIds: ['site_1'], sessionExpiresAtIso: exp };
        assert(assertTenantAccess(finance, 'org_a', 'site_1'), 'Authorized org+site must pass');
        assert(!assertTenantAccess(finance, 'org_b', 'site_1'), 'Cross-org MUST be denied even for FINANCE_OPS');
        assert(!assertTenantAccess(finance, 'org_a', 'site_2'), 'Non-delegated site MUST be denied');
        const noSites: AuthContext = { ...finance, delegatedSiteIds: [] };
        assert(!assertTenantAccess(noSites, 'org_a'), 'Empty delegatedSiteIds must fail closed');
        const expired: AuthContext = { ...finance, sessionExpiresAtIso: '' };
        assert(!hasPermission(expired, 'ledger:read'), 'Missing sessionExpiresAtIso must fail closed');
        const revoked: AuthContext = { ...finance, sessionRevoked: true };
        assert(!hasPermission(revoked, 'ledger:read'), 'Revoked session must fail');
      },
    },
    {
      id: 'T-SEC-02',
      category: 'Security',
      name: 'Separation of duties blocks self-approval of reports and self-resolution of disputes',
      fn: () => {
        const exp = '2099-01-01T00:00:00Z';
        const mgr: AuthContext = { userId: 'u_mgr', role: 'HOTEL_MANAGER', orgId: 'org_a', delegatedSiteIds: ['site_1'], sessionExpiresAtIso: exp };
        assert(!canIndependentlyApprove(mgr, 'u_mgr', 'org_a', 'site_1').allowed, 'Self-approval must fail');
        assert(canIndependentlyApprove(mgr, 'u_disp', 'org_a', 'site_1').allowed, 'Independent manager approval passes');
        const auditor: AuthContext = { userId: 'u_aud', role: 'SUPPORT_AUDITOR', orgId: 'org_a', delegatedSiteIds: ['site_1'], sessionExpiresAtIso: exp };
        assert(!canIndependentlyResolveDispute(auditor, 'u_aud', 'u_disp', 'org_a', 'site_1').allowed, 'Opener cannot self-resolve');
        assert(!canIndependentlyResolveDispute(auditor, 'u_mgr', 'u_aud', 'org_a', 'site_1').allowed, 'Subject cannot self-resolve');
        assert(canIndependentlyResolveDispute(auditor, 'u_mgr', 'u_disp', 'org_a', 'site_1').allowed, 'Independent auditor passes');
      },
    },

    // --- V12.2.1 Exact Python Parity Tests ---
    {
      id: 'T-PY-01',
      category: 'V12.2.1 Parity',
      name: 'Exact port of finance/model.py fleet() & core() matches Python down to 1 paisa',
      fn: () => {
        assert(v1221CoreFee(11) === 47200, 'core(11) must equal 47200 paise');
        const base = v1221FleetModel();
        assert(base.grossRevenuePaise === 3020800, `Expected 3020800, got ${base.grossRevenuePaise}`);
        assert(base.costBeforeDragPaise === 2721024, `Expected 2721024, got ${base.costBeforeDragPaise}`);
        assert(base.afterTaxProfitPaise === 141136, `Expected 141136, got ${base.afterTaxProfitPaise}`);
        const zero = v1221FleetModel({ k: 0, adopt: 0 });
        assert(zero.grossRevenuePaise === 0 && zero.afterTaxProfitPaise === -1816971, 'k=0 parity failed');
      },
    },
    {
      id: 'T-PY-02',
      category: 'V12.2.1 Parity',
      name: 'Exact port of model.py minimum() exhaustive integer bundle solver',
      fn: () => {
        const b30 = v1221MinimumBundles([{}], 30, 64, 64);
        assert(b30?.totalAddOnPaise === 4076600 && b30.a === 0 && b30.b === 34, '30% base must be 34 B (₹40,766)');
        const j30 = v1221MinimumBundles(V1221_JOINT_STRESS_STATES, 30, 48, 48);
        assert(j30?.totalAddOnPaise === 12252600 && j30.a === 26 && j30.b === 48, '30% joint must be 26 A + 48 B (₹1,22,526)');
        assert(v1221MinimumBundles(V1221_JOINT_STRESS_STATES, 35, 48, 48) === null, '35% joint must be infeasible');
      },
    },
    {
      id: 'T-PY-03',
      category: 'V12.2.1 Parity',
      name: 'Exact port of model.py operator() & reserve() & quote.py floor()',
      fn: () => {
        const op = v1221OperatorCheck();
        assert(op.tier1Paise === 155298 && op.localPaise === 153998 && op.edgeVsLocalPaise === 1300 && op.pass, 'Base operator parity failed');
        assert(!v1221OperatorCheck({ extra: 301 }).pass, '₹3.01 extra must break Tier 1');
        assert(!v1221OperatorCheck({ local: 12 }).pass, 'local=12 must beat Tier 1');
        assert(v1221ShutdownReserve({ claims: 64 }).requiredExitCashPaise === 6202380, '64-claim reserve mismatch');
        assert(v1221QuoteFloorRupees(315000, 500, 2517, 3000) === 5737, 'quote floor 30% must be ₹5,737');
        assert(v1221QuoteFloorRupees(315000, 500, 2517, 3500) === 6532, 'quote floor 35% must be ₹6,532');
      },
    },
    {
      id: 'T-PY-04',
      category: 'V12.2.1 Parity',
      name: 'Exact worker_minimum() floor & 1-report-per-booking counter',
      fn: () => {
        assert(v13WorkerMinimumPaise(84000, 420, 425, 85400) === 86417, '425-min floor must be ₹864.17');
        const billable = v13CountBillableReports([
          { bookingId: 'B1', cancelled: false, hotelSigned: true, softwareQualified: true, version: 1, supersededById: 'B1-v2' },
          { bookingId: 'B1', cancelled: false, hotelSigned: true, softwareQualified: true, version: 2 },
          { bookingId: 'B2', cancelled: false, hotelSigned: true, softwareQualified: false, version: 1 },
        ]);
        assert(billable === 1, `Expected 1 billable report, got ${billable}`);
      },
    },

    // --- V13.0 Brutal Stress & Hotel-First Pivot ---
    {
      id: 'T-V13-01',
      category: 'V13.0 Strategy',
      name: 'Exposes V12.2.1 realistic CAC (₹2,400) & founder draw (₹60k) insolvency',
      fn: () => {
        const realCac = v1221FleetModel({ cacPerSignedRupees: 2400 });
        assert(realCac.afterTaxProfitPaise === -1784254, `Expected -₹17,842.54, got ${realCac.afterTaxProfitPaise}`);
        const withFounder = v1221FleetModel({ cacPerSignedRupees: 2400, founderSalaryPaise: 6000000 });
        assert(withFounder.afterTaxProfitPaise === -7784254, `Expected -₹77,842.54, got ${withFounder.afterTaxProfitPaise}`);
      },
    },
    {
      id: 'T-V13-02',
      category: 'V13.0 Strategy',
      name: 'V13.0 baseline Hotel SaaS milestones (13 BEP / 25 @ 30% / 30 @ 35% pre-compliance)',
      fn: () => {
        const ms = v13FindHotelMilestones({
          arpuPaise: 699900,
          fixedInfraPaise: 1200000,
          founderEngPaise: 6000000,
          varPerPropPaise: 65000,
          cacPerPropRupees: 6000,
          retentionMonths: 18,
          dragBps: 220,
          refundBps: 200,
          taxBps: 2517,
        });
        assert(ms.breakEvenProps === 13 && ms.target30Props === 25 && ms.target35Props === 30, 'V13 milestone mismatch');
      },
    },
    {
      id: 'T-V13-03',
      category: 'V13.0 Strategy',
      name: 'V13.0 Lean pre-seed (₹0 draw) is profitable at 3 hotels & 35%+ at 5 hotels',
      fn: () => {
        const p3 = v13HotelSaasModel({ properties: 3, founderEngPaise: 0 });
        const p5 = v13HotelSaasModel({ properties: 5, founderEngPaise: 0 });
        assert(p3.afterTaxProfitPaise === 379172, `Expected 379172 at 3 props lean, got ${p3.afterTaxProfitPaise}`);
        assert(p5.marginPct !== null && p5.marginPct >= 35, `Expected >=35% at 5 props lean, got ${p5.marginPct}`);
      },
    },

    // --- V14.0 Reality-Hardened Economics & Working-Capital Proof ---
    {
      id: 'T-V14-01',
      category: 'V14.0 Hardened',
      name: 'V14.0 loaded (CA/VAPT + ₹950 var + 2% bad debt + ₹10k CAC) breaks even at 16 hotels',
      fn: () => {
        const ms = v14FindHardenedMilestones({ founderEngPaise: 6000000 });
        assert(ms.breakEvenProps === 16, `Expected BEP=16, got ${ms.breakEvenProps}`);
        assert(ms.target30Props === 35, `Expected 30%=35, got ${ms.target30Props}`);
        assert(ms.target35Props === 43, `Expected 35%=43, got ${ms.target35Props}`);
        const p35 = v14HardenedSaasModel({ properties: 35, founderEngPaise: 6000000 });
        assert(p35.afterTaxProfitPaise === 8088987, `Expected 8088987 paise at 35 props, got ${p35.afterTaxProfitPaise}`);
      },
    },
    {
      id: 'T-V14-02',
      category: 'V14.0 Hardened',
      name: 'V14.0 Lean (₹0 draw, full CA/VAPT overhead) breaks even at 5 hotels, 30% at 10',
      fn: () => {
        const ms = v14FindHardenedMilestones({ founderEngPaise: 0 });
        assert(ms.breakEvenProps === 5 && ms.target30Props === 10 && ms.target35Props === 13, `Lean V14 mismatch: ${JSON.stringify(ms)}`);
      },
    },
    {
      id: 'T-V14-03',
      category: 'V14.0 Hardened',
      name: 'Monsoon pause (9/12 active mo, ₹0 setup) wrecks monthly model (BEP jumps 16 -> 26)',
      fn: () => {
        const monsoon = v14FindHardenedMilestones({
          arpuPaise: 699900,
          setupFeePaise: 0,
          activeMonthsPerYear: 9,
          founderEngPaise: 6000000,
        });
        assert(monsoon.breakEvenProps === 26 && monsoon.target30Props === 69, `Unexpected monsoon milestones: ${JSON.stringify(monsoon)}`);
      },
    },
    {
      id: 'T-V14-04',
      category: 'V14.0 Hardened',
      name: 'Annual Prepay (₹59,990/yr + ₹9,999 setup) eliminates -₹4.59L monthly cash valley',
      fn: () => {
        const cf = v14CashFlowValley();
        assert(cf.monthlyMinCashPaise === -45883113, `Expected monthly valley -45883113, got ${cf.monthlyMinCashPaise}`);
        assert(cf.annualMinCashPaise === 0, `Annual prepay must have ₹0 cash trough, got ${cf.annualMinCashPaise}`);
        assert(cf.month12AnnualCashPaise === 56022720, `Expected +56022720 at M12 annual, got ${cf.month12AnnualCashPaise}`);
        assert(cf.month12AnnualCashPaise - cf.month12MonthlyCashPaise > 87000000, 'Expected > ₹8.7L working-capital swing');
      },
    },
    {
      id: 'T-V14-05',
      category: 'V14.0 Hardened',
      name: 'Market-loaded ₹1,00,000/mo founder draw stays feasible (BEP 23, 30% @ 51 hotels)',
      fn: () => {
        const ms = v14FindHardenedMilestones({ founderEngPaise: 10000000 });
        assert(ms.breakEvenProps === 23 && ms.target30Props === 51 && ms.target35Props === 64, `₹1L draw mismatch: ${JSON.stringify(ms)}`);
      },
    },

    // --- V14.1 P0 Audit Remediation Regression Tests ---
    {
      id: 'T-LED-08',
      category: 'V14.1 P0 Fixes',
      name: 'Ledger recomputes canonical SHA-256 and rejects tampered/malformed caller payloadFingerprint',
      fn: () => {
        const seed = createInitialSeedLedger();
        const lines = [
          { account: 'CASH_BANK_CLEARING' as const, direction: 'DEBIT' as const, amountPaise: 5000, memo: 'd' },
          { account: 'CUSTOMER_ADVANCES' as const, direction: 'CREDIT' as const, amountPaise: 5000, memo: 'c' },
        ];
        const validFp = computePayloadFingerprint({
          eventType: 'BOOKING_ADVANCE',
          referenceId: 'EVT-900',
          timestampIso: '2026-12-26T10:00:00+05:30',
          description: 'valid caller fingerprint',
          lines,
        });
        const tampered = postJournalEntry(seed, {
          idempotencyKey: 'TEST:FP-TAMPER',
          timestampIso: '2026-12-26T10:00:00+05:30',
          eventType: 'BOOKING_ADVANCE',
          description: 'caller overrides fingerprint',
          referenceId: 'EVT-900',
          payloadFingerprint: '0'.repeat(64),
          lines,
        });
        assert(tampered.status === 'CONFLICT_PAYLOAD_MISMATCH', `Expected mismatch on tampered fp, got ${tampered.status}`);
        const malformed = postJournalEntry(seed, {
          idempotencyKey: 'TEST:FP-MALFORMED',
          timestampIso: '2026-12-26T10:00:00+05:30',
          eventType: 'BOOKING_ADVANCE',
          description: 'malformed fingerprint',
          referenceId: 'EVT-900',
          payloadFingerprint: 'not-a-sha256',
          lines,
        });
        assert(malformed.status === 'CONFLICT_PAYLOAD_MISMATCH', `Expected mismatch on malformed fp, got ${malformed.status}`);
        const accepted = postJournalEntry(seed, {
          idempotencyKey: 'TEST:FP-VALID',
          timestampIso: '2026-12-26T10:00:00+05:30',
          eventType: 'BOOKING_ADVANCE',
          description: 'valid caller fingerprint',
          referenceId: 'EVT-900',
          payloadFingerprint: validFp,
          lines,
        });
        assert(accepted.status === 'POSTED' && accepted.entry.payloadFingerprint === validFp, 'Valid matching fingerprint must post cleanly');
      },
    },
    {
      id: 'T-SQL-01',
      category: 'V14.1 P0 Fixes',
      name: 'SQL fixes TG_TABLE_NAME journal trigger, enforces fail-closed RLS/seat capacity, and OpenAPI defines 22 typed operations',
      fn: () => {
        assert(
          POSTGRES_MIGRATION_SQL.includes("IF TG_TABLE_NAME = 'journal_entries' THEN") &&
            POSTGRES_MIGRATION_SQL.includes('v_entry := NEW.id;') &&
            POSTGRES_MIGRATION_SQL.includes('v_entry := NEW.entry_id;'),
          'Missing TG_TABLE_NAME branch fix for SQLSTATE 42703'
        );
        assert(
          POSTGRES_MIGRATION_SQL.includes('require_tenant_id()') &&
            POSTGRES_MIGRATION_SQL.includes("USING ERRCODE = '42501'"),
          'Missing fail-closed require_tenant_id() guard'
        );
        assert(
          POSTGRES_MIGRATION_SQL.includes('enforce_assignment_seat_capacity()'),
          'Missing seat capacity trigger'
        );
        assert(
          POSTGRES_MIGRATION_SQL.includes('New banquet reports must start in DRAFT or SUBMITTED status'),
          'Missing report INSERT status guard'
        );
        assert(
          !POSTGRES_SEED_SQL.includes('11111111-1111-4333-8111-111111111111') &&
            (POSTGRES_SEED_SQL.match(/11111111-1111-4111-8111-111111111111/g) ?? []).length === 9,
          'Seed SQL tenant UUID mismatch (expected 9 consistent references to 11111111-1111-4111-8111-111111111111)'
        );
        // Verify all 22 OpenAPI operations include typed responses and securitySchemes
        const opBlocks = OPENAPI_YAML_SPEC.split(/\n    (?:get|post|put|patch|delete):/);
        const opCount = opBlocks.length - 1;
        assert(opCount === 22, `Expected 22 OpenAPI operations, found ${opCount}`);
        for (let i = 1; i < opBlocks.length; i++) {
          const nextPathIdx = opBlocks[i].indexOf('\n  /');
          const block = nextPathIdx >= 0 ? opBlocks[i].slice(0, nextPathIdx) : opBlocks[i];
          assert(block.includes('responses:'), `OpenAPI operation #${i} missing responses: block`);
          assert(
            block.includes("'200'") || block.includes("'201'"),
            `OpenAPI operation #${i} missing 200/201 response`
          );
          assert(block.includes("'401'"), `OpenAPI operation #${i} missing 401 response`);
          assert(block.includes("'500'"), `OpenAPI operation #${i} missing 500 response`);
        }
        assert(
          OPENAPI_YAML_SPEC.includes('bearerSession:') && OPENAPI_YAML_SPEC.includes('cookieSession:'),
          'OpenAPI missing securitySchemes'
        );
      },
    },
    {
      id: 'T-PAY-04',
      category: 'V14.1 P0 Fixes',
      name: 'Razorpay webhook HMAC-SHA256 verifier fails closed & MockPaymentProvider is labeled simulated',
      fn: () => {
        const mock = new MockPaymentProvider();
        assert(mock.isSimulated === true && mock.liveIntegrationStatus === 'SIMULATED_SANDBOX_ONLY', 'Mock must be clearly simulated');
        const body = '{"event":"payment.captured","payload":{"payment":{"entity":{"id":"pay_1"}}}}';
        const secret = 'whsec_test_only_12345';
        const validSig = hmacSha256HexSync(secret, body);
        assert(/^[a-f0-9]{64}$/.test(validSig), 'HMAC-SHA256 must return 64 lowercase hex chars');
        assert(verifyRazorpayWebhookSignature(body, validSig, secret).verified === true, 'Valid HMAC must pass');
        assert(verifyRazorpayWebhookSignature(body + ' ', validSig, secret).verified === false, 'Tampered body must fail');
        assert(verifyRazorpayWebhookSignature(body, validSig, 'wrong_secret').verified === false, 'Wrong secret must fail');
        assert(verifyRazorpayWebhookSignature(body, validSig, '').verified === false, 'Empty secret must fail closed');
        assert(verifyRazorpayWebhookSignature(body, validSig, undefined).verified === false, 'Missing secret must fail closed');
        assert(verifyRazorpayWebhookSignature(body, '', secret).verified === false, 'Missing signature must fail closed');
        assert(verifyRazorpayWebhookSignature(body, 'xyz', secret).verified === false, 'Malformed signature must fail closed');
        assert(verifyRazorpayWebhookSignature('', validSig, secret).verified === false, 'Empty body must fail closed');
      },
    },
    {
      id: 'T-RPT-01',
      category: 'V14.1 P0 Fixes',
      name: 'Pending v2 correction preserves v1 billable count (1→1) until approved atomically (→2)',
      fn: () => {
        const initial: StatefulReportRecord[] = [
          {
            id: 'EVT-101-V1',
            bookingId: 'EVT-101',
            cancelled: false,
            hotelSigned: true,
            softwareQualified: true,
            version: 1,
            status: 'ACCEPTED',
            submittedBy: 'disp_1',
            reviewedBy: 'mgr_1',
          },
          {
            id: 'EVT-102-V1',
            bookingId: 'EVT-102',
            cancelled: false,
            hotelSigned: false,
            softwareQualified: false,
            version: 1,
            status: 'SUBMITTED',
            submittedBy: 'disp_1',
          },
        ];
        assert(v13CountBillableReports(initial) === 1, 'Initial count must be 1');

        const drafted = issueReportCorrection(initial, 'EVT-101-V1', (orig, nextVer, nextId) => ({
          ...orig,
          id: nextId,
          version: nextVer,
          status: 'SUBMITTED',
          hotelSigned: false,
          softwareQualified: false,
          reviewedBy: undefined,
        }));
        assert(drafted.ok === true, 'Drafting v2 correction must succeed');
        if (!drafted.ok) return;
        assert(
          v13CountBillableReports(drafted.nextReports) === 1,
          'Pending v2 MUST NOT drop still-valid v1 from billable count'
        );

        const approveSecond = approveBanquetReport(drafted.nextReports, 'EVT-102-V1', 'mgr_1');
        assert(approveSecond.ok === true, 'Approving another booking while v2 is pending must succeed');
        if (!approveSecond.ok) return;
        assert(approveSecond.billableCount === 2, `Expected billable count 2, got ${approveSecond.billableCount}`);

        const approveV2 = approveBanquetReport(approveSecond.nextReports, 'EVT-101-V2', 'mgr_1');
        assert(approveV2.ok === true, 'Approving v2 must succeed');
        if (!approveV2.ok) return;
        assert(approveV2.supersededId === 'EVT-101-V1', 'v2 approval must atomically supersede v1');
        assert(approveV2.billableCount === 2, `Expected billable count to remain 2, got ${approveV2.billableCount}`);
        assert(
          approveV2.nextReports.find((r) => r.id === 'EVT-101-V1')?.status === 'SUPERSEDED',
          'v1 status must transition to SUPERSEDED'
        );
      },
    },
    {
      id: 'T-FIN-01',
      category: 'V14.1 P0 Fixes',
      name: 'All 4 pricing tracks reconcile monthly vs annual ₹59,990/yr & minimum annual prices',
      fn: () => {
        const tracks = v14FourPricingTracks(6000000);
        const [t1, t2, t3] = tracks.tracks;
        assert(t1.breakEvenProps === 16 && t1.target30Props === 35 && t1.target35Props === 43, `Track 1 mismatch: ${JSON.stringify(t1)}`);
        assert(t2.breakEvenProps === 24 && t2.target30Props === 61 && t2.target35Props === 82, `Track 2 mismatch: ${JSON.stringify(t2)}`);
        assert(t3.breakEvenProps === 27 && t3.target30Props === 70 && t3.target35Props === 97, `Track 3 mismatch: ${JSON.stringify(t3)}`);
        const t2At35 = v14AnnualContractModel({ properties: 35, annualPricePaise: 5999000, setupFeePaise: 999900, badDebtBps: 200, founderEngPaise: 6000000 });
        const t3At35 = v14AnnualContractModel({ properties: 35, annualPricePaise: 5999000, setupFeePaise: 0, badDebtBps: 0, founderEngPaise: 6000000 });
        assert(
          t2At35.afterTaxProfitPaise === 3202246 && Number((t2At35.marginPct ?? 0).toFixed(2)) === 16.47,
          `Track 2 @35 mismatch: ${t2At35.afterTaxProfitPaise} / ${t2At35.marginPct}`
        );
        assert(
          t3At35.afterTaxProfitPaise === 2106703 && Number((t3At35.marginPct ?? 0).toFixed(2)) === 12.04,
          `Track 3 @35 mismatch: ${t3At35.afterTaxProfitPaise} / ${t3At35.marginPct}`
        );
        assert(tracks.minAnnual30RecurringOnlyRupees === 86070, `Expected ₹86,070/yr @ 30%, got ${tracks.minAnnual30RecurringOnlyRupees}`);
        assert(tracks.minAnnual35RecurringOnlyRupees === 97920, `Expected ₹97,920/yr @ 35%, got ${tracks.minAnnual35RecurringOnlyRupees}`);
      },
    },
    {
      id: 'T-FIN-02',
      category: 'V14.1 P0 Fixes',
      name: 'Exposes ₹8,24,862.50 deferred revenue liability (165 mo) & collection-delay/₹1L draw troughs',
      fn: () => {
        const cf = v14CashFlowValley();
        assert(cf.closingRemainingServiceMonths === 165, `Expected 165 remaining months, got ${cf.closingRemainingServiceMonths}`);
        assert(cf.closingDeferredRevenuePaise === 82486250, `Expected 82486250 paise deferred revenue, got ${cf.closingDeferredRevenuePaise}`);
        assert(cf.month12AnnualCashPaise === 56022720, `Expected 56022720 bank cash, got ${cf.month12AnnualCashPaise}`);
        assert(cf.closingUnrestrictedOperatingCashPaise < 0, 'Unrestricted cash must be negative after deferred revenue + GST + refund reserve');
        const stress = v14CashFlowStressScenarios();
        assert(stress[1].troughPaise === -10590000, `1-mo delay trough mismatch: ${stress[1].troughPaise}`);
        assert(stress[2].troughPaise === -21370000, `2-mo delay trough mismatch: ${stress[2].troughPaise}`);
        assert(stress[3].troughPaise === -1990304, `₹1L draw trough mismatch: ${stress[3].troughPaise}`);
      },
    },

    // --- V14.2 Defect Closure Regression Tests (D-01..D-18) ---
    {
      id: 'T-SQL-02',
      category: 'V14.2 Fixes',
      name: '[D-01/D-02/D-03/D-04/D-06/D-17/D-19] Pins search_path on all 9 SQL functions, adds app_runtime role contract, forces tenants RLS & unifies 9 event types',
      fn: () => {
        const searchPathDefs = POSTGRES_MIGRATION_SQL.match(/^SET search_path = atithi_v14, pg_temp AS \$\$/gm) ?? [];
        assert(
          searchPathDefs.length === 9,
          `Expected all 9 SQL functions to pin SET search_path = atithi_v14, pg_temp, found ${searchPathDefs.length}`
        );
        assert(
          POSTGRES_MIGRATION_SQL.includes('ALTER ROLE app_runtime SET search_path = atithi_v14, pg_temp;'),
          'Missing D-02 app_runtime search_path contract'
        );
        assert(
          POSTGRES_MIGRATION_SQL.includes('ALTER TABLE atithi_v14.tenants ENABLE ROW LEVEL SECURITY;') &&
            POSTGRES_MIGRATION_SQL.includes('ALTER TABLE atithi_v14.tenants FORCE ROW LEVEL SECURITY;') &&
            POSTGRES_MIGRATION_SQL.includes('id = atithi_v14.require_tenant_id()'),
          'Missing D-03 forced RLS policy on atithi_v14.tenants'
        );
        const match = POSTGRES_MIGRATION_SQL.match(/event_type\s+TEXT\s+NOT NULL\s+CHECK\s*\(event_type IN \(([\s\S]*?)\)\)/);
        assert(Boolean(match), 'Could not locate SQL event_type CHECK IN (...) constraint');
        const sqlEvents = [...(match?.[1] ?? '').matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]);
        const tsEvents = [...LEDGER_EVENT_TYPES];
        assert(sqlEvents.length === tsEvents.length, `Event count mismatch: SQL=${sqlEvents.length}, TS=${tsEvents.length}`);
        const sqlSet = new Set(sqlEvents);
        for (const ev of tsEvents) {
          assert(sqlSet.has(ev), `TS eventType '${ev}' rejected by PostgreSQL CHECK constraint`);
        }
        assert(
          POSTGRES_MIGRATION_SQL.includes("NEW.event_type = 'SHIFT_RECOGNITION'"),
          'Trigger guard_earn_requires_acceptance must reference unified SHIFT_RECOGNITION'
        );
      },
    },
    {
      id: 'T-LED-09',
      category: 'V14.2 Fixes',
      name: '[D-05] Mutated replay shifting timestampIso, description, or line memo returns 409 CONFLICT_PAYLOAD_MISMATCH',
      fn: () => {
        const seed = createInitialSeedLedger();
        const base = {
          idempotencyKey: 'SEED:ADV-EVT-101',
          timestampIso: '2026-12-20T09:30:00+05:30',
          eventType: 'BOOKING_ADVANCE' as const,
          description: 'Simulated own-service advance (Taj Heritage Banquet Hall #EVT-101) — unearned liability',
          referenceId: 'EVT-101',
          lines: [
            { account: 'CASH_BANK_CLEARING' as const, direction: 'DEBIT' as const, amountPaise: 10000, memo: 'Mock advance receipt (₹100.00)' },
            { account: 'CUSTOMER_ADVANCES' as const, direction: 'CREDIT' as const, amountPaise: 10000, memo: 'Held unearned prior to acceptance' },
          ],
        };
        const shiftedDate = postJournalEntry(seed, { ...base, timestampIso: '2027-01-01T09:30:00+05:30' });
        assert(shiftedDate.status === 'CONFLICT_PAYLOAD_MISMATCH', `Shifted GST period date must conflict, got ${shiftedDate.status}`);
        const changedDesc = postJournalEntry(seed, { ...base, description: 'Reclassified GST description' });
        assert(changedDesc.status === 'CONFLICT_PAYLOAD_MISMATCH', `Changed description must conflict, got ${changedDesc.status}`);
        const changedMemo = postJournalEntry(seed, {
          ...base,
          lines: [
            { ...base.lines[0], memo: 'Altered memo text' },
            base.lines[1],
          ],
        });
        assert(changedMemo.status === 'CONFLICT_PAYLOAD_MISMATCH', `Changed line memo must conflict, got ${changedMemo.status}`);
      },
    },
    {
      id: 'T-API-01',
      category: 'V14.2 Fixes',
      name: '[D-07] OpenAPI 3.1 defines 22 unique operationIds, 429/503 responses, 0 dangling $refs & unified eventType enum',
      fn: () => {
        const opIds = [...OPENAPI_YAML_SPEC.matchAll(/^\s{6}operationId:\s*([A-Za-z0-9_]+)\s*$/gm)].map((m) => m[1]);
        assert(opIds.length === 22, `Expected 22 operationIds, found ${opIds.length}`);
        assert(new Set(opIds).size === 22, 'Duplicate operationId detected in OpenAPI spec');
        assert(
          OPENAPI_YAML_SPEC.includes('TooManyRequests429:') && OPENAPI_YAML_SPEC.includes('ServiceUnavailable503:'),
          'Missing TooManyRequests429 / ServiceUnavailable503 component responses'
        );
        const refs = [...OPENAPI_YAML_SPEC.matchAll(/\$ref:\s*'#\/components\/(schemas|responses|parameters)\/([A-Za-z0-9_]+)'/g)];
        assert(refs.length > 0, 'Expected component $ref pointers in OpenAPI spec');
        for (const [, section, name] of refs) {
          const sectionIdx = OPENAPI_YAML_SPEC.indexOf(`\n  ${section}:`);
          assert(sectionIdx >= 0, `OpenAPI missing components.${section}`);
          const defPattern = new RegExp(`^\\s{4}${name}:`, 'm');
          assert(defPattern.test(OPENAPI_YAML_SPEC.slice(sectionIdx)), `Dangling $ref: #/components/${section}/${name}`);
        }
        const enumMatch = OPENAPI_YAML_SPEC.match(/eventType:\n\s+type: string\n\s+enum:\n((?:\s+-\s+[A-Z_]+\n)+)/);
        assert(Boolean(enumMatch), 'Missing JournalEntryResponse.eventType enum');
        const oaEvents = [...(enumMatch?.[1] ?? '').matchAll(/-\s+([A-Z_]+)/g)].map((m) => m[1]);
        assert(
          oaEvents.length === LEDGER_EVENT_TYPES.length && LEDGER_EVENT_TYPES.every((ev) => oaEvents.includes(ev)),
          `OpenAPI eventType enum mismatch: ${JSON.stringify(oaEvents)}`
        );
      },
    },
    {
      id: 'T-SEC-03',
      category: 'V14.2 Fixes',
      name: '[D-09] SUPPORT_AUDITOR is denied org:suspend and FINANCE_OPS ledger:post enforces dual-control',
      fn: () => {
        const exp = '2099-01-01T00:00:00Z';
        const auditor: AuthContext = { userId: 'u_aud', role: 'SUPPORT_AUDITOR', orgId: 'org_a', delegatedSiteIds: ['site_1'], sessionExpiresAtIso: exp };
        assert(!hasPermission(auditor, 'org:suspend'), 'Read-only SUPPORT_AUDITOR must NOT have org:suspend');
        assert(hasPermission(auditor, 'event:read') && hasPermission(auditor, 'dispute:resolve'), 'SUPPORT_AUDITOR keeps read/dispute:resolve');
        assert(requiresDualControl('ledger:post') && requiresDualControl('org:suspend'), 'ledger:post and org:suspend must require dual-control');

        const finOps: AuthContext = { userId: 'u_fin1', role: 'FINANCE_OPS', orgId: 'org_a', delegatedSiteIds: ['site_1'], sessionExpiresAtIso: exp };
        const coSame: AuthContext = { ...finOps };
        const coCrossOrg: AuthContext = { userId: 'u_fin2', role: 'HOTEL_FINANCE', orgId: 'org_b', delegatedSiteIds: ['site_1'], sessionExpiresAtIso: exp };
        const coNoLedger: AuthContext = { userId: 'u_mgr', role: 'HOTEL_MANAGER', orgId: 'org_a', delegatedSiteIds: ['site_1'], sessionExpiresAtIso: exp };
        const coValid: AuthContext = { userId: 'u_fin2', role: 'HOTEL_FINANCE', orgId: 'org_a', delegatedSiteIds: ['site_1'], sessionExpiresAtIso: exp };

        assert(!canPostLedgerWithDualControl(finOps, null, 'org_a', 'site_1').allowed, 'Missing co-approver must fail');
        assert(!canPostLedgerWithDualControl(finOps, coSame, 'org_a', 'site_1').allowed, 'Self co-approval must fail');
        assert(!canPostLedgerWithDualControl(finOps, coCrossOrg, 'org_a', 'site_1').allowed, 'Cross-tenant co-approver must fail');
        assert(!canPostLedgerWithDualControl(finOps, coNoLedger, 'org_a', 'site_1').allowed, 'Co-approver without ledger:read must fail');
        assert(canPostLedgerWithDualControl(finOps, coValid, 'org_a', 'site_1').allowed, 'Distinct same-tenant ledger reviewer must pass');
      },
    },
    {
      id: 'T-PAY-05',
      category: 'V14.2 Fixes',
      name: '[D-16] calculateDeterministicRefund rejects negative, NaN, and Infinity hoursBeforeEvent',
      fn: () => {
        for (const badHours of [-1, -0.01, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
          let threw = false;
          try {
            calculateDeterministicRefund({ advancePaidPaise: INR(10000), hoursBeforeEvent: badHours, shiftAlreadyStarted: false });
          } catch (err) {
            threw = err instanceof RangeError;
          }
          assert(threw, `Expected RangeError for hoursBeforeEvent=${badHours}`);
        }
        const atZero = calculateDeterministicRefund({ advancePaidPaise: INR(10000), hoursBeforeEvent: 0, shiftAlreadyStarted: false });
        assert(atZero.refundablePaise === INR(5000) && atZero.retainedCancellationFeePaise === INR(5000), '0 hours (<24h, shift not started) must apply 50/50 split');
      },
    },
  ];

  return specs.map((spec) => {
    const start = nowMs();
    try {
      spec.fn();
      return {
        id: spec.id,
        category: spec.category,
        name: spec.name,
        passed: true,
        durationMs: Number((nowMs() - start).toFixed(2)),
      };
    } catch (err) {
      return {
        id: spec.id,
        category: spec.category,
        name: spec.name,
        passed: false,
        durationMs: Number((nowMs() - start).toFixed(2)),
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });
}
