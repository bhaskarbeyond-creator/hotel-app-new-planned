import { useMemo, useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { INR, formatINR } from '../domain/commercial';
import {
  computeTrialBalance,
  createInitialSeedLedger,
  postJournalEntry,
  reverseJournalEntry,
  type JournalEntry,
} from '../domain/ledger';
import {
  calculateDeterministicRefund,
  checkPaymentProviderEligibility,
  type ProviderCode,
} from '../domain/paymentProvider';
import {
  BUYER_CREDIT_PACKS,
  BUYER_TYPE_PROFILES,
  DAY_ONE_ADDONS,
  FREE_ONRAMP_MAX_EVENTS,
  MAX_REASONABLE_EVENTS,
  PAY_PER_EVENT_FEE_PAISE,
  quoteBuyerCreditPack,
  quoteDayOneEcosystem,
  quotePayPerEventOnRamp,
  recommendPlanForBuyer,
  type BuyerCreditPackCode,
  type BuyerType,
} from '../domain/promotions';
import {
  DEFAULT_TRIAL_COST_PER_HOTEL_PAISE,
  evaluateDealMarginFloor,
  evaluateFixedCostUnlock,
  evaluatePrepaidEventGate,
  evaluateTrialSafetyGuard,
} from '../domain/zeroPocketRiskGuard';
import {
  PAYOUT_SLA_BREACH_MS,
  claimOutboxJobForDispatch,
  createOutboxJob,
  isPayoutSlaBreached,
  reconcileSettlementBatch,
  recordOutboxFailure,
  recordOutboxSuccess,
  type PayoutOutboxJob,
} from '../domain/payoutOutbox';
import {
  V1221_JOINT_STRESS_STATES,
  v1221CoreFee,
  v1221FleetModel,
  v1221MinimumBundles,
  v1221OperatorCheck,
  v1221QuoteFloorRupees,
  v1221ShutdownReserve,
  v13FindHotelMilestones,
  v13HotelSaasModel,
  v14AnnualContractModel,
  v14CashFlowStressScenarios,
  v14CashFlowValley,
  v14FindHardenedMilestones,
  v14FourPricingTracks,
  v14HardenedSaasModel,
} from '../domain/v13Engine';
import { MetricCell, NoticeCallout, SectionHeader, SubNavTabs } from '../components/ui';

type CommTab = 'v13model' | 'cashflow' | 'solver' | 'ledger' | 'payments';

const COMM_TABS: Array<{ id: CommTab; label: string }> = [
  { id: 'v13model', label: 'V14.21 vs V12.2.1 Model' },
  { id: 'cashflow', label: 'Cash-Flow Valley & Monsoon' },
  { id: 'solver', label: 'V12.2.1 Exact Solver & Quote' },
  { id: 'ledger', label: 'SHA-256 Ledger (409 Guard)' },
  { id: 'payments', label: 'Payment Gate & Refund' },
];

export function CommercialView() {
  const [tab, setTab] = useState<CommTab>('v13model');

  // V13.0 Hotel-First SaaS simulator state
  const [properties, setProperties] = useState(25);
  const [arpuRupees, setArpuRupees] = useState(6999);
  const [founderDrawRupees, setFounderDrawRupees] = useState(60000);
  const [hotelCacRupees, setHotelCacRupees] = useState(6000);
  const [retentionMonths, setRetentionMonths] = useState(18);

  // V12.2.1 stress simulator state
  const [v1221CacRupees, setV1221CacRupees] = useState(2400);
  const [v1221FounderDraw, setV1221FounderDraw] = useState(60000);

  // V12.2.1 Exact Solver & Quote state
  const [quoteCostRupees, setQuoteCostRupees] = useState(3150);
  const [opDelivered, setOpDelivered] = useState(12);
  const [opAccepted, setOpAccepted] = useState(11);
  const [opLocal, setOpLocal] = useState(11);
  const [opCancel, setOpCancel] = useState(0);
  const [opExtraRupees, setOpExtraRupees] = useState(0);

  // Ledger state
  const [ledger, setLedger] = useState<JournalEntry[]>(() => createInitialSeedLedger());
  const [ledgerMessage, setLedgerMessage] = useState(
    'Seeded with 4 clean V14.21 entries (zero dead unbalanced seed code). Δ = ₹0.00.'
  );
  const [ledgerTone, setLedgerTone] = useState<'green' | 'amber' | 'red'>('green');
  const [seq, setSeq] = useState(102);

  // Payment Gate state
  const [annualTurnoverLakhs, setAnnualTurnoverLakhs] = useState(12);
  const [cancelHours, setCancelHours] = useState(30);
  const [shiftStarted, setShiftStarted] = useState(false);

  // V14.9 / V14.10 / V14.14 Free On-Ramp & Pay-Per-Event Calculator state
  const [verifiedEventsCount, setVerifiedEventsCount] = useState(5);
  const [expectedEventsPerMonth, setExpectedEventsPerMonth] = useState(12);
  const [onRampInputError, setOnRampInputError] = useState<string | null>(null);

  // V14.9 / V14.10 Anti-Delay Payout Outbox & Daily Drift Reconciler state
  const outboxBaseMs = 1766896200000; // Deterministic synthetic anchor timestamp (2025-12-28T10:00:00+05:30)
  const [outboxJob, setOutboxJob] = useState<PayoutOutboxJob>(() =>
    createOutboxJob({
      id: 'JOB-204-01',
      tenantId: 'org_demo_hotel',
      idempotencyKey: 'PAYOUT:EVT-204:CRW-01',
      amountPaise: INR(1400),
      channel: 'UPI',
      nowMs: 1766896200000,
      maxAttempts: 3,
    })
  );
  const [outboxSimNowMs, setOutboxSimNowMs] = useState(1766896200000);
  const [outboxNote, setOutboxNote] = useState('Job created in PENDING state (ready for dispatch claim).');
  const [driftPaise, setDriftPaise] = useState(1); // Default 1 paisa (₹0.01) to showcase mismatch detection

  // V14.15 Day-1 Open-Access Ecosystem Pricer state
  const [ecoGroupHq, setEcoGroupHq] = useState(2);
  const [ecoEmergency, setEcoEmergency] = useState(10);
  const [ecoHostEvents, setEcoHostEvents] = useState(5);
  const [ecoAgencyPro, setEcoAgencyPro] = useState(3);
  const [ecoTrialHotels, setEcoTrialHotels] = useState(2);
  const [ecoSponsorBudgetRupees, setEcoSponsorBudgetRupees] = useState(0);

  const dayOneQuote = useMemo(
    () =>
      quoteDayOneEcosystem({
        hotelGroupHqCount: ecoGroupHq,
        emergencyReplacementsCount: ecoEmergency,
        eventHostMicroPackEvents: ecoHostEvents,
        agencyProCount: ecoAgencyPro,
        unfundedTrialHotelsCount: ecoTrialHotels,
        sponsorBudgetPaise: ecoSponsorBudgetRupees * 100,
      }),
    [ecoGroupHq, ecoEmergency, ecoHostEvents, ecoAgencyPro, ecoTrialHotels, ecoSponsorBudgetRupees]
  );

  // V14.17 Zero-Pocket-Risk & Buyer-Type Pricer state
  const [selectedBuyerType, setSelectedBuyerType] = useState<BuyerType>('EVENT_COMPANY');
  const [buyerEventsPerMonth, setBuyerEventsPerMonth] = useState(6);
  const [buyerVenuesCount, setBuyerVenuesCount] = useState(2);
  const [riskPaymentConfirmed, setRiskPaymentConfirmed] = useState(false);
  const [riskStandbyRequested, setRiskStandbyRequested] = useState(true);
  const [riskStandbyPrepaid, setRiskStandbyPrepaid] = useState(false);
  const [riskMonthlyFixedRupees, setRiskMonthlyFixedRupees] = useState(150_000);
  const [riskCollectedCashRupees, setRiskCollectedCashRupees] = useState(120_000);

  const buyerRec = useMemo(
    () =>
      recommendPlanForBuyer({
        buyerType: selectedBuyerType,
        eventsPerMonth: buyerEventsPerMonth,
        venuesCount: buyerVenuesCount,
      }),
    [selectedBuyerType, buyerEventsPerMonth, buyerVenuesCount]
  );

  const trialSafety = useMemo(
    () =>
      evaluateTrialSafetyGuard({
        liveTrialHotelsRequested: ecoTrialHotels,
        sponsorBudgetPaise: ecoSponsorBudgetRupees * 100,
        costPerTrialHotelPaise: DEFAULT_TRIAL_COST_PER_HOTEL_PAISE,
      }),
    [ecoTrialHotels, ecoSponsorBudgetRupees]
  );

  const prepaidGate = useMemo(
    () =>
      evaluatePrepaidEventGate({
        planCode: buyerRec.recommendedPlan,
        paymentConfirmed: riskPaymentConfirmed,
        standbyRequested: riskStandbyRequested,
        standbyPrepaid: riskStandbyPrepaid,
      }),
    [buyerRec.recommendedPlan, riskPaymentConfirmed, riskStandbyRequested, riskStandbyPrepaid]
  );

  const fixedCostUnlock = useMemo(
    () =>
      evaluateFixedCostUnlock({
        monthlyFixedCostPaise: riskMonthlyFixedRupees * 100,
        collectedCashPaise: riskCollectedCashRupees * 100,
        minRunwayMonths: 3,
      }),
    [riskMonthlyFixedRupees, riskCollectedCashRupees]
  );

  // V14.21 Prepaid Buyer Credit Packs & Combined Deal Margin-Floor Gate state
  const [selectedPackCode, setSelectedPackCode] = useState<BuyerCreditPackCode>('PACK_10');
  const [packPaymentConfirmed, setPackPaymentConfirmed] = useState(false);
  const [dealListPriceRupees, setDealListPriceRupees] = useState(59_990);
  const [dealDiscountRupees, setDealDiscountRupees] = useState(5_000);
  const [dealReferralRupees, setDealReferralRupees] = useState(5_000);
  const [dealVarCostRupees, setDealVarCostRupees] = useState(28_000);

  const creditPackQuote = useMemo(
    () =>
      quoteBuyerCreditPack({
        packCode: selectedPackCode,
        buyerType: selectedBuyerType,
        paymentConfirmed: packPaymentConfirmed,
      }),
    [selectedPackCode, selectedBuyerType, packPaymentConfirmed]
  );

  const dealMarginGate = useMemo(
    () =>
      evaluateDealMarginFloor({
        annualListPricePaise: dealListPriceRupees * 100,
        totalDiscountPaise: dealDiscountRupees * 100,
        referralCreditPaise: dealReferralRupees * 100,
        estimatedVariableCostPaise: dealVarCostRupees * 100,
        minNetMarginPct: 20,
      }),
    [dealListPriceRupees, dealDiscountRupees, dealReferralRupees, dealVarCostRupees]
  );

  const v13Res = useMemo(
    () =>
      v13HotelSaasModel({
        properties,
        arpuPaise: INR(arpuRupees),
        founderEngPaise: INR(founderDrawRupees),
        cacPerPropRupees: hotelCacRupees,
        retentionMonths,
      }),
    [properties, arpuRupees, founderDrawRupees, hotelCacRupees, retentionMonths]
  );

  const v13Milestones = useMemo(
    () =>
      v13FindHotelMilestones({
        arpuPaise: INR(arpuRupees),
        founderEngPaise: INR(founderDrawRupees),
        cacPerPropRupees: hotelCacRupees,
        retentionMonths,
      }),
    [arpuRupees, founderDrawRupees, hotelCacRupees, retentionMonths]
  );

  const v13Curve = useMemo(() => {
    const pts = [];
    for (let p = 0; p <= 50; p += 5) {
      const r = v13HotelSaasModel({
        properties: p,
        arpuPaise: INR(arpuRupees),
        founderEngPaise: INR(founderDrawRupees),
        cacPerPropRupees: hotelCacRupees,
        retentionMonths,
      });
      pts.push({
        props: p,
        revenue: Math.round(r.grossRevenuePaise / 100),
        profit: Math.round(r.afterTaxProfitPaise / 100),
      });
    }
    return pts;
  }, [arpuRupees, founderDrawRupees, hotelCacRupees, retentionMonths]);

  const v1221Claimed = useMemo(() => v1221FleetModel(), []);
  const v1221Stressed = useMemo(
    () =>
      v1221FleetModel({
        cacPerSignedRupees: v1221CacRupees,
        founderSalaryPaise: INR(v1221FounderDraw),
      }),
    [v1221CacRupees, v1221FounderDraw]
  );

  const opCheck = useMemo(
    () =>
      v1221OperatorCheck({
        delivered: opDelivered,
        accepted: Math.min(opAccepted, opDelivered),
        local: Math.min(opLocal, opDelivered),
        cancel: opCancel,
        extra: Math.round(opExtraRupees * 100),
      }),
    [opDelivered, opAccepted, opLocal, opCancel, opExtraRupees]
  );

  const minBundles = useMemo(
    () => ({
      b30: v1221MinimumBundles([{}], 30, 64, 64),
      b35: v1221MinimumBundles([{}], 35, 64, 64),
      j30: v1221MinimumBundles(V1221_JOINT_STRESS_STATES, 30, 48, 48),
      j35: v1221MinimumBundles(V1221_JOINT_STRESS_STATES, 35, 48, 48),
    }),
    []
  );

  const reserveBase = useMemo(() => v1221ShutdownReserve({ claims: 2 }), []);
  const reserve64 = useMemo(() => v1221ShutdownReserve({ claims: 64 }), []);

  const quote30 = useMemo(() => v1221QuoteFloorRupees(INR(quoteCostRupees), 500, 2517, 3000), [quoteCostRupees]);
  const quote35 = useMemo(() => v1221QuoteFloorRupees(INR(quoteCostRupees), 500, 2517, 3500), [quoteCostRupees]);

  const trialBalance = useMemo(() => computeTrialBalance(ledger), [ledger]);

  const v14CashFlow = useMemo(
    () =>
      v14CashFlowValley({
        cacPerPropRupees: hotelCacRupees,
        monthlyFixedCashPaise: INR(founderDrawRupees + 24000), // ₹12k infra + ₹12k CA/VAPT/legal
      }),
    [hotelCacRupees, founderDrawRupees]
  );

  const v14LoadedRes = useMemo(
    () =>
      v14HardenedSaasModel({
        properties,
        arpuPaise: INR(arpuRupees),
        founderEngPaise: INR(founderDrawRupees),
        cacPerPropRupees: Math.max(6000, hotelCacRupees),
        retentionMonths,
      }),
    [properties, arpuRupees, founderDrawRupees, hotelCacRupees, retentionMonths]
  );

  const v14Tracks = useMemo(() => v14FourPricingTracks(INR(founderDrawRupees)), [founderDrawRupees]);
  const v14Stress = useMemo(() => v14CashFlowStressScenarios(), []);
  const v14AnnualLoaded = useMemo(
    () =>
      v14AnnualContractModel({
        properties,
        founderEngPaise: INR(founderDrawRupees),
        cacPerPropRupees: Math.max(6000, hotelCacRupees),
        retentionMonths,
      }),
    [properties, founderDrawRupees, hotelCacRupees, retentionMonths]
  );
  const v14Milestones = useMemo(
    () => v14FindHardenedMilestones({ founderEngPaise: INR(founderDrawRupees) }),
    [founderDrawRupees]
  );

  const handlePostSaas = () => {
    const code = `PROP-${seq}`;
    const res = postJournalEntry(ledger, {
      idempotencyKey: `DEMO:SAAS-${code}`,
      timestampIso: new Date().toISOString(),
      eventType: 'SAAS_SUBSCRIPTION',
      description: `V13.0 Hotel SaaS invoice — ${code} (₹6,999.00 + 18% GST ₹1,259.82)`,
      referenceId: code,
      lines: [
        { account: 'CASH_BANK_CLEARING', direction: 'DEBIT', amountPaise: 825882, memo: 'B2B NEFT' },
        { account: 'EARNED_PLATFORM_REVENUE', direction: 'CREDIT', amountPaise: 699900, memo: 'Growth plan' },
        { account: 'TAXES_PAYABLE', direction: 'CREDIT', amountPaise: 125982, memo: '18% GST' },
      ],
    });
    setLedger(res.ledger);
    setSeq((n) => n + 1);
    setLedgerTone('green');
    setLedgerMessage(`Posted ${res.entry.id}: ₹6,999.00 earned SaaS + ₹1,259.82 GST payable.`);
  };

  const handleReplayIdentical = () => {
    const res = postJournalEntry(ledger, {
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
    setLedgerTone(res.status === 'DUPLICATE_IGNORED' ? 'amber' : 'red');
    setLedgerMessage(
      res.status === 'DUPLICATE_IGNORED'
        ? `IDEMPOTENT REPLAY (${res.status}): Replayed original ${res.entry.id} with matching canonical SHA-256 fingerprint (reordered lines). Zero double-charge.`
        : res.error ?? `Unexpected status: ${res.status}`
    );
  };

  const handleReplayAlteredAttack = () => {
    const res = postJournalEntry(ledger, {
      idempotencyKey: 'SEED:ADV-EVT-101',
      timestampIso: new Date().toISOString(),
      eventType: 'BOOKING_ADVANCE',
      description: 'Tampered amount replay attack',
      referenceId: 'EVT-101',
      lines: [
        { account: 'CASH_BANK_CLEARING', direction: 'DEBIT', amountPaise: 999900, memo: 'TAMPERED!' },
        { account: 'CUSTOMER_ADVANCES', direction: 'CREDIT', amountPaise: 999900, memo: 'TAMPERED!' },
      ],
    });
    setLedgerTone('red');
    setLedgerMessage(res.error ?? 'Conflict rejected.');
  };

  const handleReverseLatest = () => {
    const target = [...ledger].reverse().find((e) => !e.reversalOfEntryId && e.eventType !== 'RECOVERY_REVERSAL');
    if (!target) return;
    const res = reverseJournalEntry(ledger, target.id, 'Simulated post-EARN bank clawback', new Date().toISOString());
    setLedger(res.ledger);
    setLedgerTone(res.status === 'DUPLICATE_IGNORED' ? 'amber' : 'green');
    setLedgerMessage(
      res.status === 'DUPLICATE_IGNORED'
        ? `${target.id} was already reversed (${res.entry.id}). Duplicate reversal ignored.`
        : `Appended immutable mirror reversal ${res.entry.id} for ${target.id} (works post-EARN!). Original record untouched.`
    );
  };

  const refundQuote = useMemo(
    () =>
      calculateDeterministicRefund({
        advancePaidPaise: INR(45000),
        hoursBeforeEvent: cancelHours,
        shiftAlreadyStarted: shiftStarted,
      }),
    [cancelHours, shiftStarted]
  );

  const providers: ProviderCode[] = ['DIRECT_BANK_B2B', 'RAZORPAY_ROUTE', 'CASHFREE_EASY_SPLIT', 'MOCK_SANDBOX'];

  const { onRampQuote, onRampCalcError } = useMemo(() => {
    try {
      return {
        onRampQuote: quotePayPerEventOnRamp({
          verifiedEventsCount,
          expectedEventsPerMonth,
        }),
        onRampCalcError: null as string | null,
      };
    } catch (err) {
      return {
        onRampQuote: quotePayPerEventOnRamp({
          verifiedEventsCount: 0,
          expectedEventsPerMonth: 0,
        }),
        onRampCalcError: err instanceof Error ? err.message : 'Enter whole numbers between 0 and 1,000,000.',
      };
    }
  }, [verifiedEventsCount, expectedEventsPerMonth]);

  const slaBreached = useMemo(
    () => isPayoutSlaBreached(outboxJob, outboxSimNowMs),
    [outboxJob, outboxSimNowMs]
  );

  const elapsedHours = Math.max(0, (outboxSimNowMs - outboxJob.createdAtMs) / (60 * 60 * 1000));

  const reconResult = useMemo(
    () =>
      reconcileSettlementBatch(
        [
          { idempotencyKey: 'PAYOUT:EVT-204:CRW-01', amountPaise: 140000 },
          { idempotencyKey: 'PAYOUT:EVT-204:CRW-02', amountPaise: 100000 },
        ],
        [
          { idempotencyKey: 'PAYOUT:EVT-204:CRW-01', amountPaise: 140000 - driftPaise, utr: 'UTR436301928374' },
          { idempotencyKey: 'PAYOUT:EVT-204:CRW-02', amountPaise: 100000, utr: 'UTR436301928375' },
        ]
      ),
    [driftPaise]
  );

  const handleResetOutbox = () => {
    setOutboxJob(
      createOutboxJob({
        id: 'JOB-204-01',
        tenantId: 'org_demo_hotel',
        idempotencyKey: 'PAYOUT:EVT-204:CRW-01',
        amountPaise: INR(1400),
        channel: 'UPI',
        nowMs: outboxBaseMs,
        maxAttempts: 3,
      })
    );
    setOutboxSimNowMs(outboxBaseMs);
    setOutboxNote('Reset payout job to PENDING at t=0h.');
  };

  const handleClaimOutbox = () => {
    const claimAt = Math.max(outboxSimNowMs, outboxJob.nextAttemptAtMs);
    const res = claimOutboxJobForDispatch(outboxJob, claimAt);
    if (!res.ok) {
      setOutboxNote(res.reason ?? 'Dispatch claim blocked.');
      return;
    }
    setOutboxSimNowMs(claimAt);
    setOutboxJob(res.job);
    setOutboxNote(`Claimed attempt ${res.job.attempts}/${res.job.maxAttempts} -> DISPATCHING.`);
  };

  const handleOutboxSuccess = () => {
    try {
      const settledAtMs = Math.max(outboxSimNowMs, outboxJob.lastDispatchedAtMs ?? outboxJob.createdAtMs);
      const done = recordOutboxSuccess(outboxJob, 'UTR436301928374', settledAtMs);
      setOutboxSimNowMs(settledAtMs);
      setOutboxJob(done);
      setOutboxNote(`Settled SUCCEEDED with UTR ${done.providerUtr}.`);
    } catch (err) {
      setOutboxNote(err instanceof Error ? err.message : 'Cannot record success from current state.');
    }
  };

  const handleOutboxFailure = () => {
    try {
      const failed = recordOutboxFailure(outboxJob, 'Simulated NPCI timeout (HTTP 504)', outboxSimNowMs);
      setOutboxJob(failed);
      setOutboxNote(
        failed.status === 'DEAD_LETTER'
          ? `Exhausted ${failed.attempts}/${failed.maxAttempts} attempts -> DEAD_LETTER (escalated to Finance Ops).`
          : `Attempt ${failed.attempts}/${failed.maxAttempts} failed -> RETRY_WAIT (exponential backoff).`
      );
    } catch (err) {
      setOutboxNote(err instanceof Error ? err.message : 'Cannot record failure from current state.');
    }
  };

  return (
    <div>
      <SubNavTabs tabs={COMM_TABS} active={tab} onChange={setTab} ariaLabel="Commercial sections" />

      {tab === 'v13model' && (
        <div className="space-y-8">
          <SectionHeader
            title="V14.21 Hotel-First SaaS vs V12.2.1 Operator Model (Exact Integer Paise)"
            description="Every calculation uses exact integer paise + BigInt rational CAC amortization matching our Python 3 verifier. Toggle founder salary and real CAC to compare the current hotel-first model against V12.2.1."
          />

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-5 bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg p-5 space-y-4">
              <h3 className="text-sm font-semibold text-[var(--ao-ink)]">V14.21 Hotel-First SaaS Parameters</h3>
              <div>
                <div className="flex justify-between text-xs">
                  <label htmlFor="v13-props" className="font-medium text-[var(--ao-ink-soft)]">Paying Hotel Properties</label>
                  <span className="font-mono font-semibold text-[var(--ao-petrol)]">{properties}</span>
                </div>
                <input id="v13-props" type="range" min={1} max={60} value={properties} onChange={(e) => setProperties(Number(e.target.value))} className="w-full mt-1 accent-[var(--ao-petrol)]" />
              </div>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <label className="block">
                  <span className="font-medium text-[var(--ao-muted)]">ARPU / Hotel / Mo (₹)</span>
                  <input type="number" min={1999} value={arpuRupees} onChange={(e) => setArpuRupees(Math.max(0, Number(e.target.value)))} className="mt-1 w-full px-2.5 py-1.5 font-mono border border-[var(--ao-border-control)] rounded" />
                </label>
                <label className="block">
                  <span className="font-medium text-[var(--ao-muted)]">Founder / Eng Draw (₹/mo)</span>
                  <input type="number" min={0} step={10000} value={founderDrawRupees} onChange={(e) => setFounderDrawRupees(Math.max(0, Number(e.target.value)))} className="mt-1 w-full px-2.5 py-1.5 font-mono border border-[var(--ao-border-control)] rounded" />
                </label>
                <label className="block">
                  <span className="font-medium text-[var(--ao-muted)]">B2B Sales CAC (₹/hotel)</span>
                  <input type="number" min={0} step={500} value={hotelCacRupees} onChange={(e) => setHotelCacRupees(Math.max(0, Number(e.target.value)))} className="mt-1 w-full px-2.5 py-1.5 font-mono border border-[var(--ao-border-control)] rounded" />
                </label>
                <label className="block">
                  <span className="font-medium text-[var(--ao-muted)]">Retention Horizon (mo)</span>
                  <input type="number" min={3} max={48} value={retentionMonths} onChange={(e) => setRetentionMonths(Math.max(1, Number(e.target.value)))} className="mt-1 w-full px-2.5 py-1.5 font-mono border border-[var(--ao-border-control)] rounded" />
                </label>
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => { setFounderDrawRupees(0); setProperties(5); setArpuRupees(6999); setHotelCacRupees(6000); }}
                  className="px-2.5 py-1 text-xs border border-[var(--ao-border-control)] rounded hover:bg-[var(--ao-hover-tint)]"
                >
                  Lean Pre-Seed (5 Hotels, ₹0 Draw)
                </button>
                <button
                  type="button"
                  onClick={() => { setFounderDrawRupees(60000); setProperties(25); setArpuRupees(6999); setHotelCacRupees(6000); }}
                  className="px-2.5 py-1 text-xs border border-[var(--ao-petrol-border)] bg-[var(--ao-petrol-tint)] text-[var(--ao-petrol)] rounded hover:bg-[var(--ao-hover-tint)]"
                >
                  Loaded Target (25 Hotels, ₹60k Draw)
                </button>
              </div>

              <div className="pt-4 border-t border-[var(--ao-border)] space-y-3">
                <h4 className="text-xs font-semibold text-[var(--ao-danger-fg)]">Stress-Test Imported V12.2.1 (64 Active Teams)</h4>
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <label className="block">
                    <span className="font-medium text-[var(--ao-muted)]">Real CAC / Team (₹)</span>
                    <input type="number" min={240} step={240} value={v1221CacRupees} onChange={(e) => setV1221CacRupees(Math.max(0, Number(e.target.value)))} className="mt-1 w-full px-2.5 py-1.5 font-mono border border-[var(--ao-border-control)] rounded" />
                  </label>
                  <label className="block">
                    <span className="font-medium text-[var(--ao-muted)]">Founder Draw (₹/mo)</span>
                    <input type="number" min={0} step={10000} value={v1221FounderDraw} onChange={(e) => setV1221FounderDraw(Math.max(0, Number(e.target.value)))} className="mt-1 w-full px-2.5 py-1.5 font-mono border border-[var(--ao-border-control)] rounded" />
                  </label>
                </div>
              </div>
            </div>

            <div className="lg:col-span-7 space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <MetricCell
                  label="V14.21 Monthly Revenue"
                  value={formatINR(v13Res.grossRevenuePaise, 0)}
                  subtext={`${properties} hotels × ${formatINR(INR(arpuRupees), 0)}`}
                />
                <MetricCell
                  label="V14.21 Post-Tax Profit"
                  value={formatINR(v13Res.afterTaxProfitPaise, 0)}
                  subtext={v13Res.marginPct !== null ? `${v13Res.marginPct.toFixed(2)}% margin (after 25.17% tax)` : '—'}
                  tone={v13Res.afterTaxProfitPaise > 0 ? 'positive' : 'danger'}
                />
                <MetricCell
                  label="Break-Even / 30% / 35%"
                  value={`${v13Milestones.breakEvenProps ?? '—'} / ${v13Milestones.target30Props ?? '—'} / ${v13Milestones.target35Props ?? '—'}`}
                  subtext="Hotel properties needed"
                />
              </div>

              <div className="bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg p-5">
                <h3 className="text-sm font-semibold text-[var(--ao-ink)] mb-3">V14.21 Profit &amp; Revenue Scaling Curve (0–50 Hotels)</h3>
                <div className="h-[240px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={v13Curve} margin={{ top: 8, right: 16, left: 0, bottom: 18 }}>
                      <CartesianGrid stroke="var(--ao-border)" strokeDasharray="3 3" />
                      <XAxis dataKey="props" tick={{ fontSize: 12, fill: 'var(--ao-muted)' }} label={{ value: 'Hotels', position: 'insideBottomRight', offset: -10, fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11, fill: 'var(--ao-muted)' }} tickFormatter={(v) => `₹${Math.round(v / 1000)}k`} width={58} />
                      <Tooltip formatter={(val) => `₹${Number(val).toLocaleString('en-IN')}`} />
                      <ReferenceLine y={0} stroke="var(--ao-danger-fg)" strokeDasharray="4 4" />
                      <Line type="monotone" dataKey="revenue" name="Monthly Revenue" stroke="var(--ao-petrol)" strokeWidth={2} dot={{ r: 2 }} />
                      <Line type="monotone" dataKey="profit" name="Post-Tax Profit" stroke="var(--ao-success-fg)" strokeWidth={2.5} dot={{ r: 2 }} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="overflow-x-auto bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg">
                <table className="w-full text-xs text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] font-semibold text-[var(--ao-muted)]">
                      <th className="py-2.5 px-4">Scenario</th>
                      <th className="py-2.5 px-4 text-right">Gross Rev</th>
                      <th className="py-2.5 px-4 text-right">Cost</th>
                      <th className="py-2.5 px-4 text-right">After Tax</th>
                      <th className="py-2.5 px-4 text-right">Margin</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--ao-border)] font-mono tabular-nums">
                    <tr>
                      <td className="py-2.5 px-4 font-sans font-medium text-[var(--ao-ink)]">V12.2.1 Claimed (CAC ₹240, ₹0 draw)</td>
                      <td className="py-2.5 px-4 text-right">{formatINR(v1221Claimed.grossRevenuePaise)}</td>
                      <td className="py-2.5 px-4 text-right">{formatINR(v1221Claimed.costBeforeDragPaise)}</td>
                      <td className="py-2.5 px-4 text-right text-[var(--ao-success-fg)]">{formatINR(v1221Claimed.afterTaxProfitPaise)}</td>
                      <td className="py-2.5 px-4 text-right">{v1221Claimed.marginPct?.toFixed(2)}%</td>
                    </tr>
                    <tr className="bg-[var(--ao-danger-bg)]">
                      <td className="py-2.5 px-4 font-sans font-medium text-[var(--ao-danger-fg)]">V12.2.1 Stressed (CAC ₹{v1221CacRupees}, ₹{v1221FounderDraw / 1000}k draw)</td>
                      <td className="py-2.5 px-4 text-right">{formatINR(v1221Stressed.grossRevenuePaise)}</td>
                      <td className="py-2.5 px-4 text-right">{formatINR(v1221Stressed.costBeforeDragPaise)}</td>
                      <td className="py-2.5 px-4 text-right font-semibold text-[var(--ao-danger-fg)]">{formatINR(v1221Stressed.afterTaxProfitPaise)}</td>
                      <td className="py-2.5 px-4 text-right text-[var(--ao-danger-fg)]">{v1221Stressed.marginPct?.toFixed(2)}%</td>
                    </tr>
                    <tr className="bg-[var(--ao-success-bg)]">
                      <td className="py-2.5 px-4 font-sans font-medium text-[var(--ao-success-fg)]">V14.21 Loaded ({properties} props, +CA/VAPT/bad-debt)</td>
                      <td className="py-2.5 px-4 text-right">{formatINR(v14LoadedRes.grossRevenuePaise)}</td>
                      <td className="py-2.5 px-4 text-right">{formatINR(v14LoadedRes.costBeforeDragPaise)}</td>
                      <td className={`py-2.5 px-4 text-right font-semibold ${v14LoadedRes.afterTaxProfitPaise >= 0 ? 'text-[var(--ao-success-fg)]' : 'text-[var(--ao-danger-fg)]'}`}>
                        {formatINR(v14LoadedRes.afterTaxProfitPaise)}
                      </td>
                      <td className={`py-2.5 px-4 text-right ${v14LoadedRes.afterTaxProfitPaise >= 0 ? 'text-[var(--ao-success-fg)]' : 'text-[var(--ao-danger-fg)]'}`}>
                        {v14LoadedRes.marginPct?.toFixed(2)}%
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* V14.21 Live Engine Preview Cards */}
          <div className="space-y-4 pt-2">
            <SectionHeader
              title="V14.21 On-Ramp Pricing, Margin-Floor &amp; Anti-Delay Payout Engines"
              description="Interactive previews wired directly to quotePayPerEventOnRamp(), quoteBuyerCreditPack(), evaluateDealMarginFloor(), createOutboxJob(), isPayoutSlaBreached(), and reconcileSettlementBatch()."
            />

            <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-start">
              {/* Card 1: Free On-Ramp & Pay-Per-Event Calculator */}
              <section
                aria-label="Free On-Ramp and Pay-Per-Event Calculator"
                className="bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg p-5 space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-[var(--ao-border)]">
                  <div>
                    <h3 className="text-sm font-semibold text-[var(--ao-ink)]">Free On-Ramp &amp; Pay-Per-Event Calculator</h3>
                    <p className="text-xs text-[var(--ao-muted)] mt-0.5">
                      ≤{FREE_ONRAMP_MAX_EVENTS} lifetime verified events free (no SMS subsidy), then {formatINR(PAY_PER_EVENT_FEE_PAISE, 0)}/verified event ex-GST.
                    </p>
                  </div>
                  <span
                    className={`font-mono text-xs font-semibold px-2.5 py-1 rounded border whitespace-nowrap ${
                      onRampQuote.mode === 'FREE_ONRAMP'
                        ? 'bg-[var(--ao-success-bg)] border-[var(--ao-success-border)] text-[var(--ao-success-fg)]'
                        : 'bg-[var(--ao-petrol-tint)] border-[var(--ao-petrol-border)] text-[var(--ao-petrol-dark)]'
                    }`}
                  >
                    {onRampQuote.mode}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <label className="block">
                    <span className="font-medium text-[var(--ao-muted)]">Lifetime Verified Events</span>
                    <input
                      aria-label="Lifetime verified events"
                      type="number"
                      min={0}
                      max={MAX_REASONABLE_EVENTS}
                      step={1}
                      value={verifiedEventsCount}
                      onChange={(e) => {
                        const raw = Number(e.target.value);
                        if (!Number.isSafeInteger(raw) || raw < 0 || raw > MAX_REASONABLE_EVENTS) {
                          setOnRampInputError(`Lifetime verified events must be a whole number from 0 to ${MAX_REASONABLE_EVENTS.toLocaleString('en-IN')}.`);
                          return;
                        }
                        setOnRampInputError(null);
                        setVerifiedEventsCount(raw);
                      }}
                      className="mt-1 w-full min-h-11 px-3 py-2 font-mono text-xs border border-[var(--ao-border-control)] rounded bg-[var(--ao-surface)]"
                    />
                  </label>
                  <label className="block">
                    <span className="font-medium text-[var(--ao-muted)]">Expected Banquets / Month</span>
                    <input
                      aria-label="Expected monthly banquets"
                      type="number"
                      min={0}
                      max={MAX_REASONABLE_EVENTS}
                      step={1}
                      value={expectedEventsPerMonth}
                      onChange={(e) => {
                        const raw = Number(e.target.value);
                        if (!Number.isSafeInteger(raw) || raw < 0 || raw > MAX_REASONABLE_EVENTS) {
                          setOnRampInputError(`Expected monthly banquets must be a whole number from 0 to ${MAX_REASONABLE_EVENTS.toLocaleString('en-IN')}.`);
                          return;
                        }
                        setOnRampInputError(null);
                        setExpectedEventsPerMonth(raw);
                      }}
                      className="mt-1 w-full min-h-11 px-3 py-2 font-mono text-xs border border-[var(--ao-border-control)] rounded bg-[var(--ao-surface)]"
                    />
                  </label>
                </div>

                {(onRampInputError || onRampCalcError) && (
                  <p role="alert" className="text-xs font-medium text-[var(--ao-danger-fg)] bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] rounded px-3 py-2">
                    {onRampInputError ?? onRampCalcError}
                  </p>
                )}

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setOnRampInputError(null);
                      setVerifiedEventsCount(3);
                      setExpectedEventsPerMonth(4);
                    }}
                    className="min-h-11 px-3 py-2 text-xs font-medium border border-[var(--ao-border-control)] rounded bg-[var(--ao-tonal-soft)] hover:bg-[var(--ao-hover-tint)]"
                  >
                    3 Events (Free)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOnRampInputError(null);
                      setVerifiedEventsCount(6);
                      setExpectedEventsPerMonth(6);
                    }}
                    className="min-h-11 px-3 py-2 text-xs font-medium border border-[var(--ao-border-control)] rounded bg-[var(--ao-tonal-soft)] hover:bg-[var(--ao-hover-tint)]"
                  >
                    6 Events (₹499 x1)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOnRampInputError(null);
                      setVerifiedEventsCount(12);
                      setExpectedEventsPerMonth(12);
                    }}
                    className="min-h-11 px-3 py-2 text-xs font-medium border border-[var(--ao-petrol-border)] bg-[var(--ao-petrol-tint)] text-[var(--ao-petrol-dark)] rounded hover:bg-[var(--ao-hover-tint)]"
                  >
                    12/mo (STARTER_15)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOnRampInputError(null);
                      setVerifiedEventsCount(22);
                      setExpectedEventsPerMonth(25);
                    }}
                    className="min-h-11 px-3 py-2 text-xs font-medium border border-[var(--ao-warn-border)] bg-[var(--ao-warn-bg)] text-[var(--ao-warn-fg)] rounded hover:bg-[var(--ao-tonal)]"
                  >
                    25/mo (GROWTH_40)
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="min-w-0 p-3 rounded-lg bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)]">
                    <div className="text-xs text-[var(--ao-muted)]">remainingFreeEvents</div>
                    <div className="mt-1 text-lg sm:text-xl font-mono font-semibold text-[var(--ao-ink)] tabular-nums">
                      {onRampQuote.remainingFreeEvents} / {FREE_ONRAMP_MAX_EVENTS}
                    </div>
                  </div>
                  <div className="min-w-0 p-3 rounded-lg bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)]">
                    <div className="text-xs text-[var(--ao-muted)]">nextEventFeeExGstPaise</div>
                    <div className="mt-1 text-lg sm:text-xl font-mono font-semibold text-[var(--ao-petrol)] tabular-nums">
                      {formatINR(onRampQuote.nextEventFeeExGstPaise, 0)}
                    </div>
                  </div>
                </div>

                <div className="rounded-lg border border-[var(--ao-border)] divide-y divide-[var(--ao-border)] text-xs">
                  <div className="px-3 py-2 flex items-center justify-between gap-2">
                    <span className="text-[var(--ao-muted)]">Billable Events (&gt;{FREE_ONRAMP_MAX_EVENTS} lifetime)</span>
                    <span className="font-mono font-semibold text-[var(--ao-ink)]">{onRampQuote.billableEventsCount}</span>
                  </div>
                  <div className="px-3 py-2 flex items-center justify-between gap-2">
                    <span className="text-[var(--ao-muted)]">Total ex-GST / 18% GST</span>
                    <span className="font-mono tabular-nums text-[var(--ao-ink)]">
                      {formatINR(onRampQuote.totalFeeExGstPaise)} / {formatINR(onRampQuote.gst18Paise)}
                    </span>
                  </div>
                  <div className="px-3 py-2 flex items-center justify-between gap-2">
                    <span className="text-[var(--ao-muted)]">Total incl. GST · SMS OTP Subsidy</span>
                    <span className="font-mono tabular-nums text-[var(--ao-ink)]">
                      {formatINR(onRampQuote.totalFeeInclGstPaise)} · {onRampQuote.smsOtpIncluded ? 'YES' : 'NO'}
                    </span>
                  </div>
                  <div className="px-3 py-2 flex items-center justify-between gap-2">
                    <span className="text-[var(--ao-muted)]">Worker Software Fee</span>
                    <span className="font-mono font-semibold text-[var(--ao-success-fg)]">₹0</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] text-xs">
                  <span className="text-[var(--ao-ink-soft)]">
                    {onRampQuote.upgradeEligible ? 'Auto-upgrade recommended:' : 'Best current option:'}
                  </span>
                  <span
                    className={`font-mono font-semibold px-2.5 py-1 rounded border ${
                      onRampQuote.recommendedPlan === 'GROWTH_40'
                        ? 'bg-[var(--ao-warn-bg)] border-[var(--ao-warn-border)] text-[var(--ao-warn-fg)]'
                        : onRampQuote.recommendedPlan === 'STARTER_15' || onRampQuote.recommendedPlan === 'ENTERPRISE'
                        ? 'bg-[var(--ao-petrol-tint)] border-[var(--ao-petrol-border)] text-[var(--ao-petrol-dark)]'
                        : 'bg-[var(--ao-success-bg)] border-[var(--ao-success-border)] text-[var(--ao-success-fg)]'
                    }`}
                  >
                    {onRampQuote.recommendedPlan}
                  </span>
                </div>
              </section>

              {/* Card 2: Anti-Delay Payout Outbox & Daily Drift Reconciler Preview */}
              <section
                aria-label="Anti-Delay Payout Outbox and Daily Drift Reconciler Preview"
                className="bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg p-5 space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-[var(--ao-border)]">
                  <div>
                    <h3 className="text-sm font-semibold text-[var(--ao-ink)]">Anti-Delay Payout Outbox &amp; Drift Reconciler</h3>
                    <p className="text-xs text-[var(--ao-muted)] mt-0.5">
                      Idempotent retry state machine with 4h SLA guard and 1-paisa (₹0.01) bank/ledger drift detection.
                    </p>
                  </div>
                  <span
                    className={`font-mono text-xs font-semibold px-2.5 py-1 rounded border whitespace-nowrap ${
                      slaBreached
                        ? 'bg-[var(--ao-danger-bg)] border-[var(--ao-danger-border)] text-[var(--ao-danger-fg)]'
                        : 'bg-[var(--ao-success-bg)] border-[var(--ao-success-border)] text-[var(--ao-success-fg)]'
                    }`}
                  >
                    {slaBreached ? `SLA BREACH (${elapsedHours.toFixed(1)}h > 4h)` : `4h SLA OK (${elapsedHours.toFixed(1)}h)`}
                  </span>
                </div>

                {/* State Transition Track */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-mono">
                  {(['PENDING', 'DISPATCHING', 'SUCCEEDED', 'DEAD_LETTER'] as const).map((st) => {
                    const active = outboxJob.status === st;
                    return (
                      <div
                        key={st}
                        className={`px-2.5 py-2 rounded border text-center truncate ${
                          active
                            ? st === 'DEAD_LETTER'
                              ? 'bg-[var(--ao-danger-bg)] border-[var(--ao-danger-border)] text-[var(--ao-danger-fg)] font-semibold'
                              : st === 'SUCCEEDED'
                              ? 'bg-[var(--ao-success-bg)] border-[var(--ao-success-border)] text-[var(--ao-success-fg)] font-semibold'
                              : 'bg-[var(--ao-petrol-tint)] border-[var(--ao-petrol)] text-[var(--ao-petrol-dark)] font-semibold'
                            : 'bg-[var(--ao-tonal-soft)] border-[var(--ao-border)] text-[var(--ao-muted)]'
                        }`}
                      >
                        {st}
                      </div>
                    );
                  })}
                </div>

                <div className="p-3 rounded-lg bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] text-xs space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-[var(--ao-ink)]">
                      {outboxJob.id} · {formatINR(outboxJob.amountPaise)} ({outboxJob.channel})
                    </span>
                    <span className="font-mono text-[var(--ao-muted)]">
                      Status: <strong>{outboxJob.status}</strong> · {outboxJob.attempts}/{outboxJob.maxAttempts}
                    </span>
                  </div>
                  <div className="text-[var(--ao-muted)]">{outboxNote}</div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={handleClaimOutbox}
                    className="min-h-11 px-3 py-2 text-xs font-medium text-[var(--ao-inverse)] bg-[var(--ao-petrol)] rounded hover:bg-[var(--ao-petrol-dark)]"
                  >
                    Claim Dispatch
                  </button>
                  <button
                    type="button"
                    onClick={handleOutboxSuccess}
                    className="min-h-11 px-3 py-2 text-xs font-medium text-[var(--ao-inverse)] bg-[var(--ao-petrol)] rounded hover:opacity-95"
                  >
                    Mark Succeeded
                  </button>
                  <button
                    type="button"
                    onClick={handleOutboxFailure}
                    className="min-h-11 px-3 py-2 text-xs font-medium text-[var(--ao-danger-fg)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] rounded hover:bg-[var(--ao-tonal)]"
                  >
                    Simulate Failure
                  </button>
                  <button
                    type="button"
                    onClick={() => setOutboxSimNowMs((ms) => ms + PAYOUT_SLA_BREACH_MS + 60_000)}
                    className="min-h-11 px-3 py-2 text-xs font-medium text-[var(--ao-warn-fg)] border border-[var(--ao-warn-border)] bg-[var(--ao-warn-bg)] rounded hover:bg-[var(--ao-tonal)]"
                  >
                    +4h SLA Test
                  </button>
                  <button
                    type="button"
                    onClick={handleResetOutbox}
                    className="col-span-1 sm:col-span-2 min-h-11 px-3 py-2 text-xs font-medium text-[var(--ao-ink-soft)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] rounded hover:bg-[var(--ao-hover-tint)]"
                  >
                    Reset Outbox Job
                  </button>
                </div>

                {/* Daily Drift Reconciler (₹0.01 precision) */}
                <div className="pt-3 border-t border-[var(--ao-border)] space-y-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--ao-ink)]">Daily Settlement Drift Reconciler</span>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => setDriftPaise(0)}
                        className={`min-h-11 px-3 py-1.5 rounded border font-medium ${
                          driftPaise === 0
                            ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-success-border)]'
                            : 'bg-[var(--ao-surface)] text-[var(--ao-muted)] border-[var(--ao-border-control)]'
                        }`}
                      >
                        Exact Match
                      </button>
                      <button
                        type="button"
                        onClick={() => setDriftPaise(1)}
                        className={`min-h-11 px-3 py-1.5 rounded border font-medium ${
                          driftPaise === 1
                            ? 'bg-[var(--ao-danger-fg)] text-[var(--ao-inverse)] border-[var(--ao-danger-border)]'
                            : 'bg-[var(--ao-surface)] text-[var(--ao-muted)] border-[var(--ao-border-control)]'
                        }`}
                      >
                        ₹0.01 Drift
                      </button>
                    </div>
                  </div>

                  {reconResult.balanced ? (
                    <NoticeCallout tone="green" title="Balanced">
                      All 2 simulated settlement entries match bank UTR amounts down to 1 paisa (₹0.00 drift).
                    </NoticeCallout>
                  ) : (
                    <NoticeCallout tone="red" title="₹0.01 Bank/Ledger Mismatch Alert">
                      {reconResult.amountMismatches.map((m) => (
                        <span key={m.idempotencyKey} className="font-mono text-xs break-all">
                          {m.idempotencyKey}: ledger {formatINR(m.ledgerPaise, 2)} vs bank {formatINR(m.bankPaise, 2)} (diff{' '}
                          {formatINR(m.diffPaise, 2)})
                        </span>
                      ))}
                    </NoticeCallout>
                  )}
                </div>
              </section>
            </div>

            {/* V14.21 Card 3: Day-1 Open-Access Ecosystem Pricer */}
            <section className="bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-[var(--ao-ink)]">Day-1 Open-Access Ecosystem Pricer</h3>
                  <p className="text-xs text-[var(--ao-muted)] mt-0.5">
                    Hotels Group HQ {formatINR(DAY_ONE_ADDONS.hotelGroupHqMonthlyPaise, 0)}/mo · Emergency {formatINR(DAY_ONE_ADDONS.emergencyMatchFeePaise, 0)}/swap · Family Micro-Pack {formatINR(DAY_ONE_ADDONS.eventHostMicroPack.feePerEventPaise, 0)}/event (prepaid) · Agency Pro {formatINR(DAY_ONE_ADDONS.agencyProMonthlyPaise, 0)}/mo
                  </p>
                </div>
                <span className="inline-flex items-center px-2.5 py-1 rounded text-xs font-semibold border bg-[var(--ao-success-bg)] text-[var(--ao-success-fg)] border-[var(--ao-success-border)]">
                  ₹0 Worker Fee &amp; Passport
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
                <label className="space-y-1">
                  <span className="block text-[var(--ao-muted)] font-medium">Group HQ / mo</span>
                  <input
                    type="number"
                    min={0}
                    max={MAX_REASONABLE_EVENTS}
                    step={1}
                    value={ecoGroupHq}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isSafeInteger(v) && v >= 0 && v <= MAX_REASONABLE_EVENTS) setEcoGroupHq(v);
                    }}
                    className="w-full min-h-11 px-2.5 border border-[var(--ao-border-control)] rounded font-mono text-xs bg-[var(--ao-surface)]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="block text-[var(--ao-muted)] font-medium">Emergency swaps</span>
                  <input
                    type="number"
                    min={0}
                    max={MAX_REASONABLE_EVENTS}
                    step={1}
                    value={ecoEmergency}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isSafeInteger(v) && v >= 0 && v <= MAX_REASONABLE_EVENTS) setEcoEmergency(v);
                    }}
                    className="w-full min-h-11 px-2.5 border border-[var(--ao-border-control)] rounded font-mono text-xs bg-[var(--ao-surface)]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="block text-[var(--ao-muted)] font-medium">Family events</span>
                  <input
                    type="number"
                    min={0}
                    max={MAX_REASONABLE_EVENTS}
                    step={1}
                    value={ecoHostEvents}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isSafeInteger(v) && v >= 0 && v <= MAX_REASONABLE_EVENTS) setEcoHostEvents(v);
                    }}
                    className="w-full min-h-11 px-2.5 border border-[var(--ao-border-control)] rounded font-mono text-xs bg-[var(--ao-surface)]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="block text-[var(--ao-muted)] font-medium">Agency Pro</span>
                  <input
                    type="number"
                    min={0}
                    max={MAX_REASONABLE_EVENTS}
                    step={1}
                    value={ecoAgencyPro}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isSafeInteger(v) && v >= 0 && v <= MAX_REASONABLE_EVENTS) setEcoAgencyPro(v);
                    }}
                    className="w-full min-h-11 px-2.5 border border-[var(--ao-border-control)] rounded font-mono text-xs bg-[var(--ao-surface)]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="block text-[var(--ao-muted)] font-medium">Trial hotels</span>
                  <input
                    type="number"
                    min={0}
                    max={MAX_REASONABLE_EVENTS}
                    step={1}
                    value={ecoTrialHotels}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isSafeInteger(v) && v >= 0 && v <= MAX_REASONABLE_EVENTS) setEcoTrialHotels(v);
                    }}
                    className="w-full min-h-11 px-2.5 border border-[var(--ao-border-control)] rounded font-mono text-xs bg-[var(--ao-surface)]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="block text-[var(--ao-muted)] font-medium">Sponsor cap (₹)</span>
                  <input
                    type="number"
                    min={0}
                    max={10_000_000}
                    step={100}
                    value={ecoSponsorBudgetRupees}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isSafeInteger(v) && v >= 0 && v <= 10_000_000) setEcoSponsorBudgetRupees(v);
                    }}
                    className="w-full min-h-11 px-2.5 border border-[var(--ao-border-control)] rounded font-mono text-xs bg-[var(--ao-surface)]"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="p-3 bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] rounded">
                  <div className="text-[var(--ao-muted)]">Add-ons ex-GST</div>
                  <div className="font-mono font-semibold text-[var(--ao-ink)] mt-0.5">{formatINR(dayOneQuote.totalRevenueExGstPaise, 0)}</div>
                </div>
                <div className="p-3 bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] rounded">
                  <div className="text-[var(--ao-muted)]">Incl. 18% GST</div>
                  <div className="font-mono font-semibold text-[var(--ao-ink)] mt-0.5">{formatINR(dayOneQuote.totalRevenueInclGstPaise, 2)}</div>
                </div>
                <div className="p-3 bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] rounded">
                  <div className="text-[var(--ao-muted)]">Agency Basic / Worker</div>
                  <div className="font-mono font-semibold text-[var(--ao-success-fg)] mt-0.5">₹0 / ₹0</div>
                </div>
                <div className="p-3 bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] rounded">
                  <div className="text-[var(--ao-muted)]">Lending / Insurance</div>
                  <div className="font-mono font-semibold text-[var(--ao-muted)] mt-0.5">₹0 / ₹0 (locked)</div>
                </div>
              </div>

              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--ao-muted)]">
                <span>Family micro-pack: prepaid only, free trial disabled, paid ads disabled.</span>
                <span>Trial cost estimate: {formatINR(DAY_ONE_ADDONS.freeOnRampTrialCostEstimatePaise, 0)}/hotel ({formatINR(dayOneQuote.estimatedTrialSubsidyCostPaise, 0)} total).</span>
              </div>

              {dayOneQuote.trialSubsidyWarning && (
                <NoticeCallout tone="amber" title="Sponsor Budget Required">
                  {dayOneQuote.trialSubsidyWarning}
                </NoticeCallout>
              )}
            </section>

            {/* V14.21 Card 4: Zero-Pocket-Risk & Buyer-Type Pricer */}
            <section
              aria-label="Zero-Pocket-Risk and Buyer-Type Pricer"
              className="bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg p-5 space-y-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-[var(--ao-border)]">
                <div>
                  <h3 className="text-sm font-semibold text-[var(--ao-ink)]">Zero-Pocket-Risk &amp; Buyer-Type Pricer</h3>
                  <p className="text-xs text-[var(--ao-muted)] mt-0.5">
                    Hard kill-switches blocking unfunded live trials, unpaid prepaid QR minting, unsubsidized standby, and premature fixed-cost burn.
                  </p>
                </div>
                <span
                  className={`inline-flex items-center px-2.5 py-1 rounded text-xs font-mono font-semibold border whitespace-nowrap ${
                    fixedCostUnlock.unlocked
                      ? 'bg-[var(--ao-success-bg)] text-[var(--ao-success-fg)] border-[var(--ao-success-border)]'
                      : 'bg-[var(--ao-warn-bg)] text-[var(--ao-warn-fg)] border-[var(--ao-warn-border)]'
                  }`}
                >
                  {fixedCostUnlock.stageMode}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {(['HOTEL', 'EVENT_COMPANY', 'CATERER', 'FAMILY_HOST'] as const).map((bt) => {
                  const active = selectedBuyerType === bt;
                  return (
                    <button
                      key={bt}
                      type="button"
                      onClick={() => setSelectedBuyerType(bt)}
                      className={`min-h-11 px-3 py-2 text-xs font-medium rounded border text-center ${
                        active
                          ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                          : 'bg-[var(--ao-tonal-soft)] text-[var(--ao-ink-soft)] border-[var(--ao-border-control)] hover:bg-[var(--ao-hover-tint)]'
                      }`}
                    >
                      {BUYER_TYPE_PROFILES[bt].code}
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <label className="space-y-1">
                  <span className="block text-[var(--ao-muted)] font-medium">Events / month</span>
                  <input
                    type="number"
                    min={0}
                    max={MAX_REASONABLE_EVENTS}
                    step={1}
                    value={buyerEventsPerMonth}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isSafeInteger(v) && v >= 0 && v <= MAX_REASONABLE_EVENTS) setBuyerEventsPerMonth(v);
                    }}
                    className="w-full min-h-11 px-2.5 border border-[var(--ao-border-control)] rounded font-mono text-xs bg-[var(--ao-surface)]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="block text-[var(--ao-muted)] font-medium">Venues count</span>
                  <input
                    type="number"
                    min={1}
                    max={10000}
                    step={1}
                    value={buyerVenuesCount}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isSafeInteger(v) && v >= 1 && v <= 10000) setBuyerVenuesCount(v);
                    }}
                    className="w-full min-h-11 px-2.5 border border-[var(--ao-border-control)] rounded font-mono text-xs bg-[var(--ao-surface)]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="block text-[var(--ao-muted)] font-medium">Fixed cost (₹/mo)</span>
                  <input
                    type="number"
                    min={0}
                    max={10_000_000}
                    step={1000}
                    value={riskMonthlyFixedRupees}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isSafeInteger(v) && v >= 0 && v <= 10_000_000) setRiskMonthlyFixedRupees(v);
                    }}
                    className="w-full min-h-11 px-2.5 border border-[var(--ao-border-control)] rounded font-mono text-xs bg-[var(--ao-surface)]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="block text-[var(--ao-muted)] font-medium">Collected cash (₹)</span>
                  <input
                    type="number"
                    min={0}
                    max={100_000_000}
                    step={10000}
                    value={riskCollectedCashRupees}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isSafeInteger(v) && v >= 0 && v <= 100_000_000) setRiskCollectedCashRupees(v);
                    }}
                    className="w-full min-h-11 px-2.5 border border-[var(--ao-border-control)] rounded font-mono text-xs bg-[var(--ao-surface)]"
                  />
                </label>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setRiskPaymentConfirmed((v) => !v)}
                  className={`min-h-11 px-3 py-2 text-xs font-medium rounded border ${
                    riskPaymentConfirmed
                      ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-success-border)]'
                      : 'bg-[var(--ao-surface)] text-[var(--ao-ink-soft)] border-[var(--ao-border-control)]'
                  }`}
                >
                  Prepaid Payment: {riskPaymentConfirmed ? 'CONFIRMED' : 'UNPAID'}
                </button>
                <button
                  type="button"
                  onClick={() => setRiskStandbyRequested((v) => !v)}
                  className={`min-h-11 px-3 py-2 text-xs font-medium rounded border ${
                    riskStandbyRequested
                      ? 'bg-[var(--ao-petrol-tint)] text-[var(--ao-petrol-dark)] border-[var(--ao-petrol-border)]'
                      : 'bg-[var(--ao-surface)] text-[var(--ao-ink-soft)] border-[var(--ao-border-control)]'
                  }`}
                >
                  Standby: {riskStandbyRequested ? 'REQUESTED' : 'NONE'}
                </button>
                <button
                  type="button"
                  onClick={() => setRiskStandbyPrepaid((v) => !v)}
                  className={`min-h-11 px-3 py-2 text-xs font-medium rounded border ${
                    riskStandbyPrepaid
                      ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-success-border)]'
                      : 'bg-[var(--ao-surface)] text-[var(--ao-ink-soft)] border-[var(--ao-border-control)]'
                  }`}
                >
                  Standby Prepaid: {riskStandbyPrepaid ? 'YES' : 'NO'}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="p-3 bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] rounded space-y-1">
                  <div className="text-[var(--ao-muted)]">Buyer Plan Recommendation</div>
                  <div className="font-mono font-semibold text-[var(--ao-ink)]">{buyerRec.recommendedPlan}</div>
                  <div className="text-[var(--ao-muted)]">
                    Yr-1 est: <span className="font-mono">{formatINR(buyerRec.estimatedFirstYearExGstPaise, 0)}</span> ex-GST
                    {buyerRec.groupHqAddonRecommended ? ' (+ Group HQ)' : ''}
                  </div>
                </div>
                <div
                  className={`p-3 border rounded space-y-1 ${
                    trialSafety.allowed ? 'bg-[var(--ao-success-bg)] border-[var(--ao-success-border)]' : 'bg-[var(--ao-warn-bg)] border-[var(--ao-warn-border)]'
                  }`}
                >
                  <div className="text-[var(--ao-muted)]">Trial Safety Guard</div>
                  <div className="font-mono font-semibold text-[var(--ao-ink)]">{trialSafety.fallbackMode}</div>
                  <div className="text-[var(--ao-muted)]">
                    Unfunded: <span className="font-mono">{formatINR(trialSafety.unfundedExposurePaise, 0)}</span>
                  </div>
                </div>
                <div
                  className={`p-3 border rounded space-y-1 ${
                    prepaidGate.dispatchAllowed ? 'bg-[var(--ao-success-bg)] border-[var(--ao-success-border)]' : 'bg-[var(--ao-danger-bg)] border-[var(--ao-danger-border)]'
                  }`}
                >
                  <div className="text-[var(--ao-muted)]">Prepaid QR &amp; Dispatch Gate</div>
                  <div className="font-mono font-semibold text-[var(--ao-ink)]">
                    QR: {prepaidGate.qrMintAllowed ? 'ALLOW' : 'BLOCK'} · Dispatch: {prepaidGate.dispatchAllowed ? 'ALLOW' : 'BLOCK'}
                  </div>
                  <div className="text-[var(--ao-muted)]">
                    Runway: <span className="font-mono">{Number.isFinite(fixedCostUnlock.runwayMonths) ? `${fixedCostUnlock.runwayMonths} mo` : '∞'}</span> (3 mo gate)
                  </div>
                </div>
              </div>

              <div className="text-xs text-[var(--ao-muted)] space-y-1">
                <div>{buyerRec.rationale}</div>
                {prepaidGate.blockedReason && (
                  <div className="font-medium text-[var(--ao-danger-fg)]">{prepaidGate.blockedReason}</div>
                )}
                {!fixedCostUnlock.unlocked && (
                  <div className="font-medium text-[var(--ao-warn-fg)]">{fixedCostUnlock.reason}</div>
                )}
              </div>
            </section>

            {/* V14.21 Card 5: Prepaid Buyer Credit Packs & Margin-Floor Gate */}
            <section
              aria-label="Prepaid Buyer Credit Packs and Margin-Floor Gate"
              className="bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg p-5 space-y-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-[var(--ao-border)]">
                <div>
                  <h3 className="text-sm font-semibold text-[var(--ao-ink)]">Prepaid Buyer Credit Packs &amp; Margin-Floor Gate</h3>
                  <p className="text-xs text-[var(--ao-muted)] mt-0.5">
                    PACK_10 (₹4,490 ex-GST) &amp; PACK_25 (₹10,475 ex-GST) for B2B buyers only, plus combined discount + referral net-margin guard (≥20%).
                  </p>
                </div>
                <span
                  className={`inline-flex items-center px-2.5 py-1 rounded text-xs font-mono font-semibold border whitespace-nowrap ${
                    dealMarginGate.allowed
                      ? 'bg-[var(--ao-success-bg)] text-[var(--ao-success-fg)] border-[var(--ao-success-border)]'
                      : 'bg-[var(--ao-danger-bg)] text-[var(--ao-danger-fg)] border-[var(--ao-danger-border)]'
                  }`}
                >
                  {dealMarginGate.allowed ? 'MARGIN FLOOR OK' : 'MARGIN BLOCKED'}
                </span>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="space-y-3">
                  <div className="text-xs font-semibold text-[var(--ao-ink)]">
                    Buyer Credit Pack ({selectedBuyerType})
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {(['PACK_10', 'PACK_25'] as const).map((code) => {
                      const pack = BUYER_CREDIT_PACKS[code];
                      const active = selectedPackCode === code;
                      return (
                        <button
                          key={code}
                          type="button"
                          onClick={() => setSelectedPackCode(code)}
                          className={`min-h-11 px-3 py-2 text-xs font-medium rounded border ${
                            active
                              ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                              : 'bg-[var(--ao-tonal-soft)] text-[var(--ao-ink-soft)] border-[var(--ao-border-control)] hover:bg-[var(--ao-hover-tint)]'
                          }`}
                        >
                          {code} ({pack.eventsIncluded} · {formatINR(pack.priceExGstPaise, 0)})
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      onClick={() => setPackPaymentConfirmed((v) => !v)}
                      className={`min-h-11 px-3 py-2 text-xs font-medium rounded border ${
                        packPaymentConfirmed
                          ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-success-border)]'
                          : 'bg-[var(--ao-surface)] text-[var(--ao-ink-soft)] border-[var(--ao-border-control)]'
                      }`}
                    >
                      Payment: {packPaymentConfirmed ? 'CONFIRMED' : 'UNPAID'}
                    </button>
                  </div>

                  <div
                    className={`p-3 border rounded text-xs space-y-1 ${
                      !creditPackQuote.allowed
                        ? 'bg-[var(--ao-danger-bg)] border-[var(--ao-danger-border)] text-[var(--ao-danger-fg)]'
                        : creditPackQuote.creditsActive
                        ? 'bg-[var(--ao-success-bg)] border-[var(--ao-success-border)] text-[var(--ao-success-fg)]'
                        : 'bg-[var(--ao-warn-bg)] border-[var(--ao-warn-border)] text-[var(--ao-warn-fg)]'
                    }`}
                  >
                    <div className="font-mono font-semibold">
                      Allowed: {creditPackQuote.allowed ? 'YES' : 'NO'} · creditsActive: {creditPackQuote.creditsActive ? 'TRUE' : 'FALSE'}
                    </div>
                    {creditPackQuote.allowed && (
                      <div className="font-mono tabular-nums">
                        {formatINR(creditPackQuote.priceExGstPaise, 0)} ex-GST + {formatINR(creditPackQuote.gst18Paise)} GST = {formatINR(creditPackQuote.totalInclGstPaise)}
                      </div>
                    )}
                    <div className="text-[var(--ao-ink-soft)]">{creditPackQuote.reason}</div>
                    <div className="font-mono text-[var(--ao-muted)]">
                      Worker Fee: ₹{creditPackQuote.workerSoftwareFeePaise} · Mandatory Agency Fee: ₹{creditPackQuote.mandatoryAgencyFeePaise} · RBI Worker Wallet: {creditPackQuote.rbiWorkerWalletTriggered ? 'YES' : 'NO'}
                    </div>
                  </div>
                </div>

                <div className="space-y-3">
                  <div className="text-xs font-semibold text-[var(--ao-ink)]">Combined Deal Margin-Floor Gate (≥20%)</div>
                  <div className="grid grid-cols-2 gap-2.5 text-xs">
                    <label className="space-y-1">
                      <span className="block text-[var(--ao-muted)] font-medium">Annual list (₹)</span>
                      <input
                        type="number"
                        min={0}
                        step={1000}
                        value={dealListPriceRupees}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (Number.isSafeInteger(v) && v >= 0 && v <= 10_000_000) setDealListPriceRupees(v);
                        }}
                        className="w-full min-h-11 px-2.5 border border-[var(--ao-border-control)] rounded font-mono text-xs bg-[var(--ao-surface)]"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="block text-[var(--ao-muted)] font-medium">Discount (₹)</span>
                      <input
                        type="number"
                        min={0}
                        step={500}
                        value={dealDiscountRupees}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (Number.isSafeInteger(v) && v >= 0 && v <= 10_000_000) setDealDiscountRupees(v);
                        }}
                        className="w-full min-h-11 px-2.5 border border-[var(--ao-border-control)] rounded font-mono text-xs bg-[var(--ao-surface)]"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="block text-[var(--ao-muted)] font-medium">Referral credit (₹)</span>
                      <input
                        type="number"
                        min={0}
                        step={500}
                        value={dealReferralRupees}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (Number.isSafeInteger(v) && v >= 0 && v <= 10_000_000) setDealReferralRupees(v);
                        }}
                        className="w-full min-h-11 px-2.5 border border-[var(--ao-border-control)] rounded font-mono text-xs bg-[var(--ao-surface)]"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="block text-[var(--ao-muted)] font-medium">Variable cost (₹)</span>
                      <input
                        type="number"
                        min={0}
                        step={1000}
                        value={dealVarCostRupees}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (Number.isSafeInteger(v) && v >= 0 && v <= 10_000_000) setDealVarCostRupees(v);
                        }}
                        className="w-full min-h-11 px-2.5 border border-[var(--ao-border-control)] rounded font-mono text-xs bg-[var(--ao-surface)]"
                      />
                    </label>
                  </div>
                  <div
                    className={`p-3 border rounded text-xs space-y-1 ${
                      dealMarginGate.allowed
                        ? 'bg-[var(--ao-success-bg)] border-[var(--ao-success-border)] text-[var(--ao-success-fg)]'
                        : 'bg-[var(--ao-danger-bg)] border-[var(--ao-danger-border)] text-[var(--ao-danger-fg)]'
                    }`}
                  >
                    <div className="font-mono font-semibold tabular-nums">
                      Net Rev: {formatINR(dealMarginGate.netRevenuePaise, 0)} · Contribution: {formatINR(dealMarginGate.contributionMarginPaise, 0)} ({dealMarginGate.netMarginPct.toFixed(2)}%)
                    </div>
                    <div>{dealMarginGate.reason}</div>
                  </div>
                </div>
              </div>
            </section>
          </div>
        </div>
      )}

      {tab === 'cashflow' && (
        <div className="space-y-6">
          <SectionHeader
            title="V14.21 Reconciled Cash Flow, Deferred Revenue Liability &amp; 4 Pricing Tracks"
            description="Separates ₹6,999/mo margins from ₹59,990/yr ex-GST (₹70,788.20/yr incl. 18% GST) prepay cash, decomposes Bank Cash vs Deferred Revenue, and discloses geometric CAC weighting (~16.36 eff. mo vs 18 straight-line)."
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <MetricCell
              label="Month-12 Bank Cash (30 Annual)"
              value={formatINR(v14CashFlow.month12AnnualCashPaise)}
              subtext={`vs ${formatINR(v14CashFlow.month12MonthlyCashPaise, 0)} monthly billing`}
            />
            <MetricCell
              label="Earned Subscription Rev (Y1)"
              value={formatINR(v14CashFlow.closingEarnedSubRevenuePaise)}
              subtext="Delivered service months only"
            />
            <MetricCell
              label={`Deferred Revenue (${v14CashFlow.closingRemainingServiceMonths} mo)`}
              value={formatINR(v14CashFlow.closingDeferredRevenuePaise)}
              subtext="Unearned obligation — NOT free cash!"
              tone="danger"
            />
            <MetricCell
              label="GST Collected (18% Pass-Through)"
              value={formatINR(v14CashFlow.closingGstCollectedPaise)}
              subtext="Statutory liability (separate from revenue)"
            />
            <MetricCell
              label="Refund Reserve (2.5%)"
              value={formatINR(v14CashFlow.closingRefundReservePaise)}
              subtext="Held against prepay cancellation risk"
            />
            <MetricCell
              label="Unrestricted Operating Cash"
              value={formatINR(v14CashFlow.closingUnrestrictedOperatingCashPaise)}
              subtext="Bank cash minus deferred rev & refund reserve"
              tone={v14CashFlow.closingUnrestrictedOperatingCashPaise >= 0 ? 'positive' : 'danger'}
            />
          </div>

          <section className="space-y-3">
            <h3 className="text-sm font-semibold text-[var(--ao-ink)]">
              All 4 Separated Pricing Tracks (Founder Draw: {formatINR(INR(founderDrawRupees), 0)}/mo · ₹10k CAC)
            </h3>
            <div className="overflow-x-auto bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] font-semibold text-[var(--ao-muted)]">
                    <th className="py-2.5 px-4">Track</th>
                    <th className="py-2.5 px-4 text-right">BEP</th>
                    <th className="py-2.5 px-4 text-right">30% Margin</th>
                    <th className="py-2.5 px-4 text-right">35% Margin</th>
                    <th className="py-2.5 px-4 text-right">@ 35 Hotels / mo</th>
                    <th className="py-2.5 px-4">Note</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--ao-border)] font-mono tabular-nums">
                  {v14Tracks.tracks.map((t) => (
                    <tr key={t.id}>
                      <td className="py-2.5 px-4 font-sans min-w-[210px]">
                        <div className="font-medium text-[var(--ao-ink)]">{t.label}</div>
                        <div className="text-[11px] text-[var(--ao-muted)]">{t.billingBasis}</div>
                      </td>
                      <td className="py-2.5 px-4 text-right">{t.breakEvenProps ?? '—'}</td>
                      <td className="py-2.5 px-4 text-right">{t.target30Props ?? '—'}</td>
                      <td className="py-2.5 px-4 text-right">{t.target35Props ?? '—'}</td>
                      <td className="py-2.5 px-4 text-right font-semibold">
                        {formatINR(t.at35ProfitPaise)} ({t.at35MarginPct.toFixed(2)}%)
                      </td>
                      <td className="py-2.5 px-4 font-sans text-[var(--ao-muted)] min-w-[210px]">{t.note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-[var(--ao-muted)]">
              Minimum annual price @ 35 hotels (recurring only, ₹60k draw, <strong>ex-GST</strong>):{' '}
              <strong>₹{(v14Tracks.minAnnual30RecurringOnlyRupees ?? 0).toLocaleString('en-IN')}/yr</strong> for 30%
              post-tax margin ·{' '}
              <strong>₹{(v14Tracks.minAnnual35RecurringOnlyRupees ?? 0).toLocaleString('en-IN')}/yr</strong> for 35%.
              Annual <strong>₹59,990/yr ex-GST</strong> = <strong>₹70,788.20/yr incl. 18% GST</strong>. CAC uses geometric
              amortization (r=1%/mo over 18 mo ≈ <strong>16.36 effective months</strong> vs 18 straight-line; ~1.4% conservative).
              Current slider ({properties} hotels) annual ₹59,990 ex-GST + setup P&amp;L:{' '}
              <strong>{formatINR(v14AnnualLoaded.afterTaxProfitPaise)}</strong> (
              {(v14AnnualLoaded.marginPct ?? 0).toFixed(2)}%) · Loaded monthly BEP/30%/35%:{' '}
              <strong>{v14Milestones.breakEvenProps} / {v14Milestones.target30Props} / {v14Milestones.target35Props}</strong>.
            </p>
          </section>

          <section className="space-y-3">
            <h3 className="text-sm font-semibold text-[var(--ao-ink)]">Collection Delay &amp; Founder-Draw Stress Scenarios (30 Hotels)</h3>
            <div className="overflow-x-auto bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] font-semibold text-[var(--ao-muted)]">
                    <th className="py-2.5 px-4">Scenario</th>
                    <th className="py-2.5 px-4 text-right">Cash Trough</th>
                    <th className="py-2.5 px-4 text-right">M12 Bank Cash</th>
                    <th className="py-2.5 px-4 text-right">Deferred Rev Liab.</th>
                    <th className="py-2.5 px-4 text-right">Unrestricted Cash</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--ao-border)] font-mono tabular-nums">
                  {v14Stress.map((s) => (
                    <tr key={s.scenario}>
                      <td className="py-2.5 px-4 font-sans font-medium text-[var(--ao-ink)]">{s.scenario}</td>
                      <td className={`py-2.5 px-4 text-right font-semibold ${s.troughPaise < 0 ? 'text-[var(--ao-danger-fg)]' : 'text-[var(--ao-success-fg)]'}`}>
                        {formatINR(s.troughPaise)}
                      </td>
                      <td className="py-2.5 px-4 text-right">{formatINR(s.month12BankCashPaise)}</td>
                      <td className="py-2.5 px-4 text-right text-[var(--ao-brass)]">{formatINR(s.deferredRevPaise)}</td>
                      <td className={`py-2.5 px-4 text-right font-semibold ${s.unrestrictedCashPaise < 0 ? 'text-[var(--ao-danger-fg)]' : 'text-[var(--ao-success-fg)]'}`}>
                        {formatINR(s.unrestrictedCashPaise)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <div className="bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg p-5">
            <h3 className="text-sm font-semibold text-[var(--ao-ink)] mb-3">
              Cumulative Bank Cash — Annual Prepay vs Monthly Billing (Red) &amp; Deferred Rev Liability (Amber)
            </h3>
            <div className="h-[280px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart
                  data={v14CashFlow.rows.map((r) => ({
                    month: `M${r.month}`,
                    monthly: Math.round(r.monthlyBillingCumCashPaise / 100),
                    annual: Math.round(r.annualPrepayCumCashPaise / 100),
                    deferred: Math.round(r.deferredRevenueLiabilityPaise / 100),
                  }))}
                  margin={{ top: 8, right: 16, left: 4, bottom: 0 }}
                >
                  <CartesianGrid stroke="var(--ao-border)" strokeDasharray="3 3" />
                  <XAxis dataKey="month" tick={{ fontSize: 12, fill: 'var(--ao-muted)' }} />
                  <YAxis tick={{ fontSize: 11, fill: 'var(--ao-muted)' }} tickFormatter={(v) => `₹${Math.round(v / 1000)}k`} width={64} />
                  <Tooltip formatter={(val) => `₹${Number(val).toLocaleString('en-IN')}`} />
                  <ReferenceLine y={0} stroke="var(--ao-ink)" strokeDasharray="4 4" />
                  <Line type="monotone" dataKey="annual" name="Annual Prepay Bank Cash (incl. unearned)" stroke="var(--ao-success-fg)" strokeWidth={2.5} dot={{ r: 3 }} />
                  <Line type="monotone" dataKey="deferred" name="Deferred Revenue Liability (undelivered)" stroke="var(--ao-brass-chart)" strokeWidth={2} strokeDasharray="5 3" dot={{ r: 2 }} />
                  <Line type="monotone" dataKey="monthly" name="Monthly Billing Bank Cash (monsoon dip)" stroke="var(--ao-danger-fg)" strokeWidth={2.5} dot={{ r: 3 }} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>

          <NoticeCallout tone="amber" title="Cash Accounting Rule (No Premature Profit Draw)">
            Annual prepay removes Day-1 CAC burn under 0-month collection delay, <strong>but</strong> the closing
            ₹5.60L bank balance carries <strong>₹8.25L in undelivered service obligation</strong>. Do not treat
            prepaid customer cash as unrestricted net profit until service months are delivered.
          </NoticeCallout>
        </div>
      )}

      {tab === 'solver' && (
        <div className="space-y-6">
          <SectionHeader
            title="V12.2.1 Exact Integer Solver & Standalone Quote (Python Parity)"
            description="Replaces V12.2's broken optimizer with exact ports of finance/model.py minimum(), operator(), reserve(), and finance/quote.py floor()."
          />

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg p-5 space-y-4">
              <h3 className="text-sm font-semibold text-[var(--ao-ink)]">Operator Alternative Check (12-Booking Batch)</h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                <label className="block">
                  <span>Delivered</span>
                  <input type="number" min={0} max={12} value={opDelivered} onChange={(e) => setOpDelivered(Math.min(12, Math.max(0, Number(e.target.value))))} className="mt-1 w-full px-2 py-1 font-mono border border-[var(--ao-border-control)] rounded" />
                </label>
                <label className="block">
                  <span>Accepted (u)</span>
                  <input type="number" min={0} max={opDelivered} value={opAccepted} onChange={(e) => setOpAccepted(Math.min(opDelivered, Math.max(0, Number(e.target.value))))} className="mt-1 w-full px-2 py-1 font-mono border border-[var(--ao-border-control)] rounded" />
                </label>
                <label className="block">
                  <span>Local Rival</span>
                  <input type="number" min={0} max={opDelivered} value={opLocal} onChange={(e) => setOpLocal(Math.min(opDelivered, Math.max(0, Number(e.target.value))))} className="mt-1 w-full px-2 py-1 font-mono border border-[var(--ao-border-control)] rounded" />
                </label>
                <label className="block">
                  <span>Cancellations</span>
                  <input type="number" min={0} max={12 - opDelivered} value={opCancel} onChange={(e) => setOpCancel(Math.max(0, Number(e.target.value)))} className="mt-1 w-full px-2 py-1 font-mono border border-[var(--ao-border-control)] rounded" />
                </label>
                <label className="block col-span-2">
                  <span>Extra Uncounted Cost (₹ — try ₹3.01!)</span>
                  <input type="number" min={0} step={0.5} value={opExtraRupees} onChange={(e) => setOpExtraRupees(Math.max(0, Number(e.target.value)))} className="mt-1 w-full px-2 py-1 font-mono border border-[var(--ao-border-control)] rounded" />
                </label>
              </div>
              <div className="p-3 bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] rounded text-xs font-mono space-y-1">
                <div className="flex justify-between"><span>Manual Baseline:</span><span>{formatINR(opCheck.manualPaise)}</span></div>
                <div className="flex justify-between"><span>Best Local Rival:</span><span>{formatINR(opCheck.localPaise)}</span></div>
                <div className="flex justify-between font-semibold"><span>Tier 1 Operator Profit:</span><span>{formatINR(opCheck.tier1Paise)}</span></div>
                <div className="flex justify-between"><span>Core Fee (u={opAccepted}):</span><span>{formatINR(v1221CoreFee(opAccepted))}</span></div>
                <div className={`flex justify-between pt-1 border-t border-[var(--ao-border)] font-semibold ${opCheck.pass ? 'text-[var(--ao-success-fg)]' : 'text-[var(--ao-danger-fg)]'}`}>
                  <span>Edge vs Local (min ₹10.00):</span>
                  <span>{formatINR(opCheck.edgeVsLocalPaise)} · {opCheck.pass ? 'PASS' : 'FAIL'}</span>
                </div>
              </div>
            </div>

            <div className="bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg p-5 space-y-4">
              <h3 className="text-sm font-semibold text-[var(--ao-ink)]">Standalone Cleanup Quote Floor (quote.py)</h3>
              <label className="block text-xs">
                <span className="font-medium text-[var(--ao-muted)]">All-In Loaded Cost (₹)</span>
                <input type="number" min={100} step={100} value={quoteCostRupees} onChange={(e) => setQuoteCostRupees(Math.max(100, Number(e.target.value)))} className="mt-1 w-full px-3 py-1.5 font-mono border border-[var(--ao-border-control)] rounded" />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <MetricCell label="Min Quote @ 30% Margin" value={quote30 ? `₹${quote30.toLocaleString('en-IN')}` : 'Infeasible'} subtext="5% drag · 25.17% tax" />
                <MetricCell label="Min Quote @ 35% Margin" value={quote35 ? `₹${quote35.toLocaleString('en-IN')}` : 'Infeasible'} subtext="5% drag · 25.17% tax" />
              </div>
              <div className="p-3 bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] rounded text-xs text-[var(--ao-warn-fg)]">
                <strong>Old V12.2.1 Shutdown Reserve Exposure:</strong> 2 claims = {formatINR(reserveBase.requiredExitCashPaise)} exit + {formatINR(reserveBase.separateAcquisitionCashPaise)} acq. 64 claims = <strong>{formatINR(reserve64.requiredExitCashPaise + reserve64.separateAcquisitionCashPaise)}</strong> before operating cash.
              </div>
            </div>
          </div>

          <div className="overflow-x-auto bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg">
            <div className="px-5 py-3 border-b border-[var(--ao-border)] bg-[var(--ao-tonal-soft)]">
              <h3 className="text-sm font-semibold text-[var(--ao-ink)]">Exact Integer Add-On Search (Admin A ₹2,499 · Export B ₹1,199)</h3>
            </div>
            <table className="w-full text-sm text-left border-collapse">
              <thead>
                <tr className="border-b border-[var(--ao-border)] text-xs font-semibold text-[var(--ao-muted)]">
                  <th className="py-2.5 px-4">Stress State</th>
                  <th className="py-2.5 px-4">30% Target Min Bundle</th>
                  <th className="py-2.5 px-4">35% Target Min Bundle</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--ao-border)] font-mono text-xs">
                <tr>
                  <td className="py-3 px-4 font-sans font-medium text-[var(--ao-ink)]">Base (64 active, cap 64)</td>
                  <td className="py-3 px-4">{minBundles.b30 ? `${minBundles.b30.a} A + ${minBundles.b30.b} B (${formatINR(minBundles.b30.totalAddOnPaise, 0)})` : 'No pair'}</td>
                  <td className="py-3 px-4">{minBundles.b35 ? `${minBundles.b35.a} A + ${minBundles.b35.b} B (${formatINR(minBundles.b35.totalAddOnPaise, 0)})` : 'No pair'}</td>
                </tr>
                <tr>
                  <td className="py-3 px-4 font-sans font-medium text-[var(--ao-ink)]">Base + Joint Stress (48 retained, cap 48)</td>
                  <td className="py-3 px-4 text-[var(--ao-brass)]">{minBundles.j30 ? `${minBundles.j30.a} A + ${minBundles.j30.b} B (${formatINR(minBundles.j30.totalAddOnPaise, 0)})` : 'No pair'}</td>
                  <td className="py-3 px-4 text-[var(--ao-danger-fg)] font-semibold">{minBundles.j35 ? `${minBundles.j35.a} A + ${minBundles.j35.b} B` : 'INFEASIBLE (None)'}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'ledger' && (
        <div className="space-y-6">
          <SectionHeader
            title="Hardened Double-Entry Ledger (Payload-Bound Idempotency + Post-EARN Reversals)"
            description="Fixes V12.2 dead unbalanced seed code and V12.2.1's missing REVERSAL path. Test identical replay vs tampered-amount 409 conflict live below."
          />
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={handlePostSaas} className="ao-focus min-h-11 px-3.5 py-2 text-xs font-medium text-[var(--ao-inverse)] bg-[var(--ao-petrol)] rounded-md hover:bg-[var(--ao-petrol-dark)]">
              Post ₹6,999 SaaS Invoice
            </button>
            <button type="button" onClick={handleReplayIdentical} className="ao-focus min-h-11 px-3.5 py-2 text-xs font-medium text-[var(--ao-ink)] bg-[var(--ao-surface)] border border-[var(--ao-border-control)] rounded-md hover:bg-[var(--ao-hover-tint)]">
              Replay Identical Key
            </button>
            <button type="button" onClick={handleReplayAlteredAttack} className="ao-focus min-h-11 px-3.5 py-2 text-xs font-medium text-[var(--ao-danger-fg)] bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] rounded-md hover:bg-[var(--ao-tonal)]">
              Test Tampered Replay (HTTP 409)
            </button>
            <button type="button" onClick={handleReverseLatest} className="ao-focus min-h-11 px-3.5 py-2 text-xs font-medium text-[var(--ao-brass)] bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] rounded-md hover:bg-[var(--ao-tonal)]">
              Append Immutable Reversal
            </button>
            <button type="button" onClick={() => { setLedger(createInitialSeedLedger()); setSeq(102); setLedgerTone('green'); setLedgerMessage('Ledger reset to 4 clean V14.21 seed entries. Δ = ₹0.00.'); }} className="px-3.5 py-2 text-xs font-medium text-[var(--ao-muted)] hover:text-[var(--ao-petrol-dark)]">
              Reset
            </button>
          </div>
          <NoticeCallout tone={ledgerTone} title={trialBalance.isBalanced ? 'Balanced (Δ = ₹0.00)' : 'Imbalance'}>
            {ledgerMessage}
          </NoticeCallout>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-6 overflow-x-auto bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg">
              <div className="px-4 py-3 border-b border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] flex items-center justify-between">
                <h3 className="text-sm font-semibold text-[var(--ao-ink)]">Trial Balance</h3>
                <span className="font-mono text-xs text-[var(--ao-success-fg)] font-semibold">
                  Dr {formatINR(trialBalance.totalDebitsPaise)} = Cr {formatINR(trialBalance.totalCreditsPaise)}
                </span>
              </div>
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b border-[var(--ao-border)] text-[var(--ao-muted)]">
                    <th className="py-2.5 px-4">Account</th>
                    <th className="py-2.5 px-4 text-right">Net Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--ao-border)]">
                  {trialBalance.rows.filter((r) => r.totalDebitsPaise > 0 || r.totalCreditsPaise > 0).map((r) => (
                    <tr key={r.account}>
                      <td className="py-2.5 px-4">
                        <div className="font-medium text-[var(--ao-ink)]">{r.name}</div>
                        <div className="font-mono text-[10px] text-[var(--ao-muted)]">{r.account}</div>
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-[var(--ao-ink)]">
                        {formatINR(r.netBalancePaise)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="lg:col-span-6 space-y-3 max-h-[420px] overflow-y-auto pr-1">
              {[...ledger].reverse().map((entry) => (
                <div key={entry.id} className="bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg p-3.5 text-xs">
                  <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-[var(--ao-border)]">
                    <span className="font-mono font-semibold text-[var(--ao-ink)]">{entry.id} · {entry.eventType}</span>
                    <span className="font-mono text-[10px] text-[var(--ao-muted)]">fp: {entry.payloadFingerprint}</span>
                  </div>
                  <p className="mt-1.5 text-[var(--ao-ink-soft)]">{entry.description}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'payments' && (
        <div className="space-y-6">
          <SectionHeader
            title="Payment Provider Gate & Contractual Refund Template"
            description="V14.21 uses Direct B2B NEFT/UPI SaaS invoicing in Phases 0–2 — zero split-PA onboarding blocker or customer fund custody."
          />
          <div className="bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg p-5">
            <div className="flex justify-between text-sm mb-2">
              <label htmlFor="turnover-range" className="font-medium text-[var(--ao-ink)]">Simulated Annual Domestic Turnover (GSTR-3B)</label>
              <span className="font-mono font-semibold text-[var(--ao-petrol)]">₹{annualTurnoverLakhs} Lakh</span>
            </div>
            <input id="turnover-range" type="range" min={0} max={80} value={annualTurnoverLakhs} onChange={(e) => setAnnualTurnoverLakhs(Number(e.target.value))} className="w-full accent-[var(--ao-petrol)]" />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {providers.map((p) => {
              const check = checkPaymentProviderEligibility(p, INR(annualTurnoverLakhs * 100000));
              return (
                <div key={p} className="bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg p-5">
                  <div className="flex justify-between gap-2 pb-2 border-b border-[var(--ao-border)]">
                    <span className="font-mono text-sm font-semibold text-[var(--ao-ink)]">{p}</span>
                    <span className={`font-mono text-xs font-semibold ${check.allowed ? 'text-[var(--ao-success-fg)]' : 'text-[var(--ao-danger-fg)]'}`}>
                      {check.allowed ? 'ELIGIBLE' : 'BLOCKED'}
                    </span>
                  </div>
                  <div className="mt-2 text-xs text-[var(--ao-muted)]">{check.estimatedFeeNote}</div>
                </div>
              );
            })}
          </div>
          <div className="bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg p-5 flex flex-col sm:flex-row gap-6">
            <div className="flex-1">
              <label htmlFor="cancel-hrs" className="block text-xs font-medium text-[var(--ao-muted)] mb-1">
                Contract Template — Hours Before Event: <span className="font-mono font-semibold text-[var(--ao-ink)]">{cancelHours}h</span>
              </label>
              <input id="cancel-hrs" type="range" min={0} max={96} value={cancelHours} onChange={(e) => setCancelHours(Number(e.target.value))} className="w-full accent-[var(--ao-petrol)]" />
              <label className="mt-2 flex items-center gap-2 text-xs text-[var(--ao-ink-soft)]">
                <input type="checkbox" checked={shiftStarted} onChange={(e) => setShiftStarted(e.target.checked)}  />
                Shift already started (protects worker wages)
              </label>
            </div>
            <div className="sm:w-72 p-4 bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] rounded text-xs space-y-1">
              <div className="text-[var(--ao-muted)]">{refundQuote.tierApplied}</div>
              <div className="flex justify-between font-mono pt-1 border-t border-[var(--ao-border)]">
                <span>Refundable</span>
                <span className="font-semibold text-[var(--ao-success-fg)]">{formatINR(refundQuote.refundablePaise)}</span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
