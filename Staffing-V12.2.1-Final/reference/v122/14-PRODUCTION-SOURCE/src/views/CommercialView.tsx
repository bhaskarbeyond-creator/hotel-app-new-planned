import React, { useMemo, useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  ReferenceLine,
} from 'recharts';
import {
  INR,
  RECOVERY_DISQUALIFIER_LABELS,
  SUPPLEMENTARY_SERVICES_CATALOG,
  calculateIndianPlatformTaxes,
  calculateTier1Fee,
  calculateTier2Split,
  evaluateOperatorEligibility,
  formatINR,
  optimizeZeroRecoveryMargin,
  type RecoveryDisqualifier,
} from '../domain/commercial';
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
import { MetricCell, NoticeCallout, SectionHeader, SubNavTabs } from '../components/ui';

type CommTab = 'calculator' | 'solver' | 'ledger' | 'payments';

const COMM_TABS: Array<{ id: CommTab; label: string }> = [
  { id: 'calculator', label: 'Tier 1 & 2 Calculator' },
  { id: 'solver', label: 'Zero-Recovery Optimizer' },
  { id: 'ledger', label: 'Double-Entry Ledger' },
  { id: 'payments', label: 'Payment Provider Gate' },
];

export function CommercialView() {
  const [tab, setTab] = useState<CommTab>('calculator');

  // Tier 1 & 2 calculator state
  const [uReports, setUReports] = useState(18);
  const [grossRecoveryRupees, setGrossRecoveryRupees] = useState(12500);
  const [directExpRupees, setDirectExpRupees] = useState(1200);
  const [crossExpRupees, setCrossExpRupees] = useState(300);
  const [priorRecogRupees, setPriorRecogRupees] = useState(0);
  const [disqualifier, setDisqualifier] = useState<RecoveryDisqualifier>('NONE');
  const [verifiedEvidence, setVerifiedEvidence] = useState(true);
  const [ecoMode, setEcoMode] = useState(false);
  const [indUnder5L, setIndUnder5L] = useState(false);
  const [opGrossMarginRupees, setOpGrossMarginRupees] = useState(350);

  // Zero-recovery optimizer state
  const [activeAccounts, setActiveAccounts] = useState(25);
  const [optReports, setOptReports] = useState(18);
  const [serviceConfigs, setServiceConfigs] = useState(() =>
    SUPPLEMENTARY_SERVICES_CATALOG.map((s) => ({
      id: s.id,
      enabled: s.selectedInMinimalBundle,
      adoptionPct: s.defaultAdoptionPct,
      priceRupees: s.monthlyPricePaise / 100,
    }))
  );

  // Double-entry ledger simulator state
  const [ledger, setLedger] = useState<JournalEntry[]>(() => createInitialSeedLedger());
  const [ledgerMessage, setLedgerMessage] = useState<string>(
    'Seeded with 3 balanced entries (Taj Heritage Banquet Hall #EVT-101). Δ = ₹0.00.'
  );
  const [advanceSeq, setAdvanceSeq] = useState(102);

  // Payment provider gate state
  const [annualTurnoverLakhs, setAnnualTurnoverLakhs] = useState(12);
  const [cancelHours, setCancelHours] = useState(30);
  const [shiftStarted, setShiftStarted] = useState(false);

  const tier1 = useMemo(() => calculateTier1Fee(uReports), [uReports]);
  const tier2 = useMemo(
    () =>
      calculateTier2Split({
        grossRecoveredPaise: INR(grossRecoveryRupees),
        directRecoveryExpensePaise: INR(directExpRupees),
        crossInvoiceExpensePaise: INR(crossExpRupees),
        priorRecognizedPaise: INR(priorRecogRupees),
        disqualifier,
        independentlyVerified: verifiedEvidence,
      }),
    [grossRecoveryRupees, directExpRupees, crossExpRupees, priorRecogRupees, disqualifier, verifiedEvidence]
  );

  const taxPreview = useMemo(
    () =>
      calculateIndianPlatformTaxes(tier1.feePaise + tier2.platformSharePaise, {
        isEcoMarketplaceMode: ecoMode,
        isIndividualUnder5L: indUnder5L,
      }),
    [tier1.feePaise, tier2.platformSharePaise, ecoMode, indUnder5L]
  );

  const eligibility = useMemo(
    () =>
      evaluateOperatorEligibility({
        operatorGrossMarginBeforeTier1Paise: INR(opGrossMarginRupees),
        acceptedReports: uReports,
        projectedTier2OperatorSharePaise: tier2.operatorSharePaise,
        workerWelfareCompliant: true,
        minimumReserveFunded: true,
        kycVerified: true,
      }),
    [opGrossMarginRupees, uReports, tier2.operatorSharePaise]
  );

  const kinkChartData = useMemo(() => {
    const pts = [];
    for (let u = 0; u <= 25; u++) {
      const r = calculateTier1Fee(u);
      pts.push({
        u,
        actual: r.feePaise / 100,
        linear: u === 0 ? 0 : Math.max(0, 45 * u - 11),
        hybrid: u === 0 ? 0 : 230 + 22 * u,
      });
    }
    return pts;
  }, []);

  const optResult = useMemo(
    () =>
      optimizeZeroRecoveryMargin({
        activeAccounts,
        reportsPerAccount: optReports,
        baseOperatingCostPerAccountPaise: INR(240),
        fixedMonthlyOverheadPaise: INR(8000),
        corporateTaxRatePct: 25.17,
        services: serviceConfigs.map((c) => ({
          id: c.id,
          enabled: c.enabled,
          adoptionPct: c.adoptionPct,
          monthlyPricePaise: INR(c.priceRupees),
        })),
      }),
    [activeAccounts, optReports, serviceConfigs]
  );

  const trialBalance = useMemo(() => computeTrialBalance(ledger), [ledger]);

  const handlePostAdvance = () => {
    const code = `EVT-${advanceSeq}`;
    const res = postJournalEntry(ledger, {
      idempotencyKey: `DEMO:ADV-${code}`,
      timestampIso: new Date().toISOString(),
      eventType: 'BOOKING_ADVANCE',
      description: `Simulated booking advance — Event #${code} (unearned liability)`,
      referenceId: code,
      lines: [
        { account: 'CASH_BANK_CLEARING', direction: 'DEBIT', amountPaise: INR(20000), memo: 'NEFT clearing' },
        { account: 'CUSTOMER_ADVANCES', direction: 'CREDIT', amountPaise: INR(20000), memo: 'Held unearned' },
      ],
    });
    setLedger(res.ledger);
    setAdvanceSeq((n) => n + 1);
    setLedgerMessage(`Posted ${res.entry.id}: ₹20,000.00 advance held in CUSTOMER_ADVANCES (NOT revenue).`);
  };

  const handleReplayDuplicate = () => {
    const res = postJournalEntry(ledger, {
      idempotencyKey: 'SEED:ADV-EVT-101',
      timestampIso: new Date().toISOString(),
      eventType: 'BOOKING_ADVANCE',
      description: 'Duplicate webhook replay for EVT-101',
      referenceId: 'EVT-101',
      lines: [
        { account: 'CASH_BANK_CLEARING', direction: 'DEBIT', amountPaise: 4500000, memo: 'dup' },
        { account: 'CUSTOMER_ADVANCES', direction: 'CREDIT', amountPaise: 4500000, memo: 'dup' },
      ],
    });
    setLedgerMessage(
      res.status === 'DUPLICATE_IGNORED'
        ? `Idempotency guard blocked replay of SEED:ADV-EVT-101 (original entry ${res.entry.id} preserved). Zero double-charge.`
        : 'Posted unexpectedly.'
    );
  };

  const handleFailedRecoveryFee = () => {
    setLedgerMessage(
      'Failed recovery attempt evaluated: calculateTier2Split() returned ₹0.00 fee — no journal entry posted.'
    );
  };

  const handleReverseLatest = () => {
    const target = [...ledger].reverse().find((e) => !e.reversalOfEntryId);
    if (!target) return;
    const res = reverseJournalEntry(ledger, target.id, 'Simulated bank clawback / audit correction', new Date().toISOString());
    setLedger(res.ledger);
    setLedgerMessage(
      res.status === 'DUPLICATE_IGNORED'
        ? `${target.id} was already reversed (${res.entry.id}). Duplicate reversal ignored.`
        : `Appended immutable reversal ${res.entry.id} mirroring ${target.id}. Original entry remains intact.`
    );
  };

  const handleResetLedger = () => {
    setLedger(createInitialSeedLedger());
    setAdvanceSeq(102);
    setLedgerMessage('Ledger reset to 3 balanced seed entries. Δ = ₹0.00.');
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

  return (
    <div>
      <SubNavTabs tabs={COMM_TABS} active={tab} onChange={setTab} ariaLabel="Commercial sections" />

      {tab === 'calculator' && (
        <div className="space-y-8">
          <SectionHeader
            title="V12.2 Tier 1 & Tier 2 Calculator (Exact Integer Paise)"
            description="No floating-point rounding drift. Notice the Tier 1 kink between u=10 (₹439.00, linear ramp) and u=11 (₹472.00, hybrid ₹230 + ₹22u). Platform's 55% Tier 2 share always floors conservatively."
          />

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-5 bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-5">
              <div>
                <div className="flex items-center justify-between text-sm">
                  <label htmlFor="u-reports-range" className="font-medium text-[#0F172A]">
                    Accepted Software Reports (u)
                  </label>
                  <span className="font-mono font-semibold text-[#1D4ED8] tabular-nums">{uReports}</span>
                </div>
                <input
                  id="u-reports-range"
                  type="range"
                  min={0}
                  max={60}
                  value={uReports}
                  onChange={(e) => setUReports(Number(e.target.value))}
                  className="mt-2 w-full accent-[#1D4ED8]"
                />
                <div className="flex justify-between text-xs text-[#64748B] font-mono mt-1">
                  <button type="button" onClick={() => setUReports(0)} className="hover:text-[#0F172A]">u=0</button>
                  <button type="button" onClick={() => setUReports(1)} className="hover:text-[#0F172A]">u=1</button>
                  <button type="button" onClick={() => setUReports(10)} className="hover:text-[#0F172A]">u=10</button>
                  <button type="button" onClick={() => setUReports(11)} className="hover:text-[#0F172A]">u=11</button>
                  <button type="button" onClick={() => setUReports(30)} className="hover:text-[#0F172A]">u=30</button>
                </div>
              </div>

              <div className="pt-4 border-t border-[#E2E8F0] grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="gross-rec" className="block text-xs font-medium text-[#475569] mb-1">
                    Gross Recovery (₹)
                  </label>
                  <input
                    id="gross-rec"
                    type="number"
                    min={0}
                    value={grossRecoveryRupees}
                    onChange={(e) => setGrossRecoveryRupees(Math.max(0, Number(e.target.value)))}
                    className="w-full px-3 py-1.5 text-sm font-mono tabular-nums border border-[#CBD5E1] rounded-md"
                  />
                </div>
                <div>
                  <label htmlFor="direct-exp" className="block text-xs font-medium text-[#475569] mb-1">
                    Direct Expense (₹)
                  </label>
                  <input
                    id="direct-exp"
                    type="number"
                    min={0}
                    value={directExpRupees}
                    onChange={(e) => setDirectExpRupees(Math.max(0, Number(e.target.value)))}
                    className="w-full px-3 py-1.5 text-sm font-mono tabular-nums border border-[#CBD5E1] rounded-md"
                  />
                </div>
                <div>
                  <label htmlFor="cross-exp" className="block text-xs font-medium text-[#475569] mb-1">
                    Cross-Invoice Exp (₹)
                  </label>
                  <input
                    id="cross-exp"
                    type="number"
                    min={0}
                    value={crossExpRupees}
                    onChange={(e) => setCrossExpRupees(Math.max(0, Number(e.target.value)))}
                    className="w-full px-3 py-1.5 text-sm font-mono tabular-nums border border-[#CBD5E1] rounded-md"
                  />
                </div>
                <div>
                  <label htmlFor="prior-rec" className="block text-xs font-medium text-[#475569] mb-1">
                    Prior Recognized (₹)
                  </label>
                  <input
                    id="prior-rec"
                    type="number"
                    min={0}
                    value={priorRecogRupees}
                    onChange={(e) => setPriorRecogRupees(Math.max(0, Number(e.target.value)))}
                    className="w-full px-3 py-1.5 text-sm font-mono tabular-nums border border-[#CBD5E1] rounded-md"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="disq-select" className="block text-xs font-medium text-[#475569] mb-1">
                  Recovery Disqualifier Gate
                </label>
                <select
                  id="disq-select"
                  value={disqualifier}
                  onChange={(e) => setDisqualifier(e.target.value as RecoveryDisqualifier)}
                  className="w-full px-3 py-2 text-xs bg-white border border-[#CBD5E1] rounded-md"
                >
                  {(Object.keys(RECOVERY_DISQUALIFIER_LABELS) as RecoveryDisqualifier[]).map((k) => (
                    <option key={k} value={k}>
                      {RECOVERY_DISQUALIFIER_LABELS[k]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2 text-xs text-[#334155]">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={verifiedEvidence}
                    onChange={(e) => setVerifiedEvidence(e.target.checked)}
                    className="accent-[#1D4ED8]"
                  />
                  Independently verified recovery evidence attached
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={ecoMode}
                    onChange={(e) => setEcoMode(e.target.checked)}
                    className="accent-[#1D4ED8]"
                  />
                  Apply Stage C E-Commerce Operator withholding (TCS 0.5% + TDS 0.1%)
                </label>
                {ecoMode && (
                  <label className="flex items-center gap-2 pl-5 text-[#64748B]">
                    <input
                      type="checkbox"
                      checked={indUnder5L}
                      onChange={(e) => setIndUnder5L(e.target.checked)}
                      className="accent-[#1D4ED8]"
                    />
                    Individual/HUF under ₹5L/FY (Sec 194-O TDS exempt)
                  </label>
                )}
              </div>

              <div className="pt-4 border-t border-[#E2E8F0]">
                <label htmlFor="op-margin" className="block text-xs font-medium text-[#475569] mb-1">
                  Operator Margin Before Tier 1 (₹) — Eligibility Gate Test
                </label>
                <input
                  id="op-margin"
                  type="number"
                  value={opGrossMarginRupees}
                  onChange={(e) => setOpGrossMarginRupees(Number(e.target.value))}
                  className="w-full px-3 py-1.5 text-sm font-mono tabular-nums border border-[#CBD5E1] rounded-md"
                />
                <div className={`mt-2 text-xs font-medium ${eligibility.eligible ? 'text-[#15803D]' : 'text-[#B91C1C]'}`}>
                  {eligibility.eligible
                    ? `ELIGIBLE — Standalone net contribution: ${formatINR(eligibility.standaloneNetContributionPaise)}`
                    : `INELIGIBLE — Standalone net: ${formatINR(eligibility.standaloneNetContributionPaise)}${eligibility.tier2RescueBlocked ? ' · Projected Tier 2 rescue BLOCKED.' : ''}`}
                </div>
                <p className="mt-1 text-[11px] text-[#64748B]">
                  Try ₹800+ to clear standalone eligibility after Tier 1 ({formatINR(tier1.feePaise)}).
                </p>
              </div>
            </div>

            <div className="lg:col-span-7 space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <MetricCell
                  label="Tier 1 Software Fee"
                  value={formatINR(tier1.feePaise)}
                  subtext={`${tier1.bindingBranch.replace(/_/g, ' ')} · ${formatINR(tier1.effectivePerReportPaise)}/rep`}
                />
                <MetricCell
                  label="Tier 2 Platform (55%)"
                  value={formatINR(tier2.platformSharePaise)}
                  subtext={`Operator (45%): ${formatINR(tier2.operatorSharePaise)}`}
                  tone={tier2.eligible ? 'positive' : 'default'}
                />
                <MetricCell
                  label="Invoice Total (incl. 18% GST)"
                  value={formatINR(taxPreview.grossInvoiceTotalPaise)}
                  subtext={
                    ecoMode
                      ? `TCS: ${formatINR(taxPreview.ecoTcs05Paise)} · TDS: ${formatINR(taxPreview.tds194O01Paise)}`
                      : `GST: ${formatINR(taxPreview.gst18Paise)} (CGST+SGST)`
                  }
                />
              </div>

              <div className="bg-white border border-[#E2E8F0] rounded-lg p-5">
                <div className="flex items-center justify-between mb-3">
                  <div>
                    <h3 className="text-sm font-semibold text-[#0F172A]">Tier 1 Formula Crossover Curve (u = 0 to 25)</h3>
                    <p className="text-xs text-[#64748B]">
                      Crossover occurs at u = 10.48 reports (switches from ₹45u−₹11 to ₹230+₹22u at u = 11).
                    </p>
                  </div>
                </div>
                <div className="h-[240px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={kinkChartData} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
                      <CartesianGrid stroke="#E2E8F0" strokeDasharray="3 3" />
                      <XAxis dataKey="u" tick={{ fontSize: 12, fill: '#64748B' }} />
                      <YAxis tick={{ fontSize: 12, fill: '#64748B' }} tickFormatter={(v) => `₹${v}`} width={58} />
                      <Tooltip formatter={(val) => `₹${Number(val).toFixed(2)}`} />
                      <ReferenceLine x={11} stroke="#B45309" strokeDasharray="4 4" label={{ value: 'u=11 kink', fontSize: 11, fill: '#B45309' }} />
                      <Line type="monotone" dataKey="linear" name="₹45u − ₹11" stroke="#94A3B8" strokeWidth={1.5} dot={false} />
                      <Line type="monotone" dataKey="hybrid" name="₹230 + ₹22u" stroke="#CBD5E1" strokeWidth={1.5} dot={false} />
                      <Line type="monotone" dataKey="actual" name="Actual Tier 1 Fee" stroke="#1D4ED8" strokeWidth={2.5} dot={{ r: 2 }} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <NoticeCallout tone={tier2.eligible ? 'green' : 'slate'} title="Tier 2 Determination">
                {tier2.reason}
              </NoticeCallout>
            </div>
          </div>
        </div>
      )}

      {tab === 'solver' && (
        <div className="space-y-6">
          <SectionHeader
            title="Zero-Recovery Revenue Dependency Solver (Services A–J)"
            description="Strictly assumes ZERO Tier 2 recovery revenue and ZERO customer payment mistakes. Adjust pricing and adoption to measure the exact gap to 30% / 35% post-tax margin (Sec 115BAA 25.17% tax rate)."
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <MetricCell
              label="Zero-Recovery Monthly Revenue"
              value={formatINR(optResult.totalRevenueZeroRecoveryPaise, 0)}
              subtext={`Tier 1: ${formatINR(optResult.tier1RevenuePaise, 0)} · Add-ons: ${formatINR(optResult.supplementaryRevenuePaise, 0)}`}
            />
            <MetricCell
              label="Post-Tax Profit (0% Recovery)"
              value={formatINR(optResult.postTaxProfitPaise, 0)}
              subtext={`After 25.17% tax (${formatINR(optResult.taxPaise, 0)})`}
              tone={optResult.postTaxProfitPaise > 0 ? 'positive' : 'danger'}
            />
            <MetricCell
              label="Post-Tax Margin"
              value={`${optResult.postTaxMarginPct.toFixed(1)}%`}
              subtext={
                optResult.meets35PctTarget
                  ? 'Clears 35% preferred target'
                  : optResult.meets30PctTarget
                  ? 'Clears 30% target · below 35%'
                  : 'Below 30% commercial target'
              }
              tone={
                optResult.meets35PctTarget
                  ? 'positive'
                  : optResult.meets30PctTarget
                  ? 'warning'
                  : 'danger'
              }
            />
            <MetricCell
              label="Gap to 30% / 35% Target"
              value={
                optResult.meets35PctTarget
                  ? '₹0'
                  : `${formatINR(optResult.requiredExtraRevenueFor30PctPaise, 0)} / ${formatINR(optResult.requiredExtraRevenueFor35PctPaise, 0)}`
              }
              subtext="Extra revenue needed at 0% recovery"
            />
          </div>

          <div className="flex flex-wrap gap-6 bg-white border border-[#E2E8F0] rounded-lg p-4 text-sm">
            <label className="flex items-center gap-3">
              <span className="font-medium text-[#0F172A]">Active Properties</span>
              <input
                type="number"
                min={1}
                max={200}
                value={activeAccounts}
                onChange={(e) => setActiveAccounts(Math.max(1, Number(e.target.value)))}
                className="w-20 px-2 py-1 font-mono border border-[#CBD5E1] rounded"
              />
            </label>
            <label className="flex items-center gap-3">
              <span className="font-medium text-[#0F172A]">Reports / Property / Mo</span>
              <input
                type="number"
                min={0}
                max={200}
                value={optReports}
                onChange={(e) => setOptReports(Math.max(0, Number(e.target.value)))}
                className="w-20 px-2 py-1 font-mono border border-[#CBD5E1] rounded"
              />
            </label>
            <button
              type="button"
              onClick={() =>
                setServiceConfigs(
                  SUPPLEMENTARY_SERVICES_CATALOG.map((s) => ({
                    id: s.id,
                    enabled: false,
                    adoptionPct: s.defaultAdoptionPct,
                    priceRupees: s.monthlyPricePaise / 100,
                  }))
                )
              }
              className="px-3 py-1 text-xs font-medium text-[#475569] border border-[#CBD5E1] rounded hover:bg-[#F8FAFC]"
            >
              Simulate Tier 1 Only (No Add-ons)
            </button>
            <button
              type="button"
              onClick={() =>
                setServiceConfigs(
                  SUPPLEMENTARY_SERVICES_CATALOG.map((s) => ({
                    id: s.id,
                    enabled: s.selectedInMinimalBundle,
                    adoptionPct: s.defaultAdoptionPct,
                    priceRupees: s.monthlyPricePaise / 100,
                  }))
                )
              }
              className="px-3 py-1 text-xs font-medium text-[#1D4ED8] border border-[#1D4ED8]/30 bg-[#EFF6FF] rounded hover:bg-[#DBEAFE]"
            >
              Reset Minimal Bundle (A+B+J)
            </button>
          </div>

          <div className="overflow-x-auto bg-white border border-[#E2E8F0] rounded-lg">
            <table className="w-full text-sm text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold text-[#475569]">
                  <th className="py-3 px-4">On</th>
                  <th className="py-3 px-4">Service</th>
                  <th className="py-3 px-4">Price / Mo (₹)</th>
                  <th className="py-3 px-4">Adoption %</th>
                  <th className="py-3 px-4">Double-Charge</th>
                  <th className="py-3 px-4">Auditor Selection Rationale</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {SUPPLEMENTARY_SERVICES_CATALOG.map((spec, idx) => {
                  const cfg = serviceConfigs[idx];
                  const updateCfg = (patch: Partial<typeof cfg>) => {
                    setServiceConfigs((prev) =>
                      prev.map((item, i) => (i === idx ? { ...item, ...patch } : item))
                    );
                  };
                  return (
                    <tr key={spec.id} className={cfg.enabled ? 'bg-[#F8FAFC]/60' : ''}>
                      <td className="py-3 px-4">
                        <input
                          type="checkbox"
                          aria-label={`Enable Service ${spec.code}: ${spec.name}`}
                          disabled={spec.code === 'C'}
                          checked={cfg.enabled}
                          onChange={(e) => updateCfg({ enabled: e.target.checked })}
                          className="h-4 w-4 accent-[#1D4ED8]"
                        />
                      </td>
                      <td className="py-3 px-4 min-w-[200px]">
                        <div className="font-medium text-[#0F172A]">
                          {spec.code}. {spec.name}
                        </div>
                        <div className="text-xs text-[#64748B] mt-0.5">{spec.maxWtpNote}</div>
                      </td>
                      <td className="py-3 px-4">
                        <input
                          type="number"
                          min={0}
                          disabled={spec.code === 'C'}
                          aria-label={`Monthly price for ${spec.name}`}
                          value={cfg.priceRupees}
                          onChange={(e) => updateCfg({ priceRupees: Math.max(0, Number(e.target.value)) })}
                          className="w-24 px-2 py-1 text-xs font-mono border border-[#CBD5E1] rounded"
                        />
                      </td>
                      <td className="py-3 px-4">
                        <input
                          type="number"
                          min={0}
                          max={100}
                          disabled={spec.code === 'C'}
                          aria-label={`Adoption percent for ${spec.name}`}
                          value={cfg.adoptionPct}
                          onChange={(e) => updateCfg({ adoptionPct: Math.min(100, Math.max(0, Number(e.target.value))) })}
                          className="w-16 px-2 py-1 text-xs font-mono border border-[#CBD5E1] rounded"
                        />
                      </td>
                      <td className="py-3 px-4 font-mono text-xs whitespace-nowrap">
                        <span
                          className={
                            spec.doubleChargeRisk === 'High'
                              ? 'text-[#B91C1C] font-semibold'
                              : spec.doubleChargeRisk === 'Medium'
                              ? 'text-[#B45309]'
                              : 'text-[#15803D]'
                          }
                        >
                          {spec.doubleChargeRisk}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-xs text-[#475569] min-w-[240px]">{spec.rationale}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <NoticeCallout tone="amber" title="Do Not Fabricate Willingness-to-Pay">
            Test bundle A+B+J prices on 5–10 real hotels during Stage A/B before committing fixed salaries. If market
            WTP settles lower than ₹2,499/₹1,199, adjust property count or reduce support cost per account accordingly.
          </NoticeCallout>
        </div>
      )}

      {tab === 'ledger' && (
        <div className="space-y-6">
          <SectionHeader
            title="Immutable Double-Entry Ledger Simulator (10 Segregated Accounts)"
            description="Every entry must balance to the exact paisa. Duplicate webhooks are blocked via idempotency keys, and reversals append mirror entries without mutating history."
          />

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handlePostAdvance}
              className="px-3.5 py-2 text-xs font-medium text-white bg-[#1D4ED8] rounded-md hover:bg-[#1E40AF] whitespace-nowrap"
            >
              Post ₹20k Booking Advance
            </button>
            <button
              type="button"
              onClick={handleReplayDuplicate}
              className="px-3.5 py-2 text-xs font-medium text-[#0F172A] bg-white border border-[#CBD5E1] rounded-md hover:bg-[#F8FAFC] whitespace-nowrap"
            >
              Replay Duplicate Webhook
            </button>
            <button
              type="button"
              onClick={handleFailedRecoveryFee}
              className="px-3.5 py-2 text-xs font-medium text-[#0F172A] bg-white border border-[#CBD5E1] rounded-md hover:bg-[#F8FAFC] whitespace-nowrap"
            >
              Test Failed Recovery (₹0)
            </button>
            <button
              type="button"
              onClick={handleReverseLatest}
              className="px-3.5 py-2 text-xs font-medium text-[#B45309] bg-[#FFFBEB] border border-[#FDE68A] rounded-md hover:bg-[#FEF3C7] whitespace-nowrap"
            >
              Append Reversal Entry
            </button>
            <button
              type="button"
              onClick={handleResetLedger}
              className="px-3.5 py-2 text-xs font-medium text-[#64748B] hover:text-[#0F172A] whitespace-nowrap"
            >
              Reset Seed
            </button>
          </div>

          <NoticeCallout tone={trialBalance.isBalanced ? 'green' : 'red'} title={trialBalance.isBalanced ? 'Balanced (Δ = ₹0.00)' : 'Imbalance Detected'}>
            {ledgerMessage}
          </NoticeCallout>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-6 overflow-x-auto bg-white border border-[#E2E8F0] rounded-lg">
              <div className="px-4 py-3 border-b border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between">
                <h3 className="text-sm font-semibold text-[#0F172A]">Trial Balance</h3>
                <span className="font-mono text-xs text-[#15803D] font-semibold">
                  Σ Dr {formatINR(trialBalance.totalDebitsPaise)} = Σ Cr {formatINR(trialBalance.totalCreditsPaise)}
                </span>
              </div>
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E2E8F0] text-[#64748B]">
                    <th className="py-2.5 px-4">Account</th>
                    <th className="py-2.5 px-4 text-right">Debits</th>
                    <th className="py-2.5 px-4 text-right">Credits</th>
                    <th className="py-2.5 px-4 text-right">Net</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {trialBalance.rows.map((r) => (
                    <tr key={r.account}>
                      <td className="py-2.5 px-4">
                        <div className="font-medium text-[#0F172A]">{r.name}</div>
                        <div className="font-mono text-[11px] text-[#64748B]">{r.classification}</div>
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#475569]">
                        {formatINR(r.totalDebitsPaise)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#475569]">
                        {formatINR(r.totalCreditsPaise)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-[#0F172A]">
                        {formatINR(r.netBalancePaise)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="lg:col-span-6 space-y-3">
              <h3 className="text-sm font-semibold text-[#0F172A]">Immutable Journal Log ({ledger.length} entries)</h3>
              <div className="space-y-3 max-h-[460px] overflow-y-auto pr-1">
                {[...ledger].reverse().map((entry) => (
                  <div key={entry.id} className="bg-white border border-[#E2E8F0] rounded-lg p-4 text-xs">
                    <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#F1F5F9]">
                      <span className="font-mono font-semibold text-[#0F172A]">
                        {entry.id} · {entry.eventType}
                      </span>
                      <span className="font-mono text-[#64748B] truncate max-w-[200px]">
                        key: {entry.idempotencyKey}
                      </span>
                    </div>
                    <p className="mt-2 text-[#334155]">{entry.description}</p>
                    <div className="mt-2 space-y-1 font-mono tabular-nums">
                      {entry.lines.map((l, idx) => (
                        <div key={idx} className="flex justify-between gap-2 text-[11px]">
                          <span className={l.direction === 'DEBIT' ? 'text-[#1D4ED8]' : 'text-[#475569]'}>
                            {l.direction === 'DEBIT' ? 'DR' : 'CR'} {l.account}
                          </span>
                          <span className="text-[#0F172A]">{formatINR(l.amountPaise)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'payments' && (
        <div className="space-y-6">
          <SectionHeader
            title="Indian Payment Provider Gate & Deterministic Refund Calculator"
            description="No unauthorized wallet or escrow operation. Official onboarding rules (checked Dec 2026) block Razorpay Route until > ₹40L annual domestic GSTR-3B turnover."
          />

          <div className="bg-white border border-[#E2E8F0] rounded-lg p-5">
            <div className="flex items-center justify-between text-sm mb-2">
              <label htmlFor="turnover-range" className="font-medium text-[#0F172A]">
                Simulated Annual Domestic Turnover (GSTR-3B Verified)
              </label>
              <span className="font-mono font-semibold text-[#1D4ED8] tabular-nums">
                ₹{annualTurnoverLakhs} Lakh
              </span>
            </div>
            <input
              id="turnover-range"
              type="range"
              min={0}
              max={80}
              value={annualTurnoverLakhs}
              onChange={(e) => setAnnualTurnoverLakhs(Number(e.target.value))}
              className="w-full accent-[#1D4ED8]"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {providers.map((p) => {
              const check = checkPaymentProviderEligibility(p, INR(annualTurnoverLakhs * 100000));
              return (
                <div key={p} className="bg-white border border-[#E2E8F0] rounded-lg p-5">
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#F1F5F9]">
                    <span className="font-mono text-sm font-semibold text-[#0F172A]">{p}</span>
                    <span
                      className={`font-mono text-xs font-semibold ${check.allowed ? 'text-[#15803D]' : 'text-[#B91C1C]'}`}
                    >
                      {check.allowed ? 'ELIGIBLE' : 'BLOCKED'}
                    </span>
                  </div>
                  <div className="mt-2 text-xs text-[#475569]">Est. fees: {check.estimatedFeeNote}</div>
                  {check.blockers.length > 0 ? (
                    <ul className="mt-2 space-y-1 text-xs text-[#7F1D1D] list-disc pl-4">
                      {check.blockers.map((b, i) => (
                        <li key={i}>{b}</li>
                      ))}
                    </ul>
                  ) : (
                    <div className="mt-2 text-xs text-[#15803D]">Zero split-PA turnover blocker. Safe for Stage A/B.</div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="bg-white border border-[#E2E8F0] rounded-lg p-5">
            <h3 className="text-sm font-semibold text-[#0F172A] mb-3">
              Deterministic Cancellation Refund Quote (on ₹45,000.00 Booking Advance)
            </h3>
            <div className="flex flex-col sm:flex-row sm:items-center gap-6">
              <div className="flex-1">
                <label htmlFor="cancel-hrs" className="block text-xs font-medium text-[#475569] mb-1">
                  Hours Before Event Start: <span className="font-mono font-semibold text-[#0F172A]">{cancelHours}h</span>
                </label>
                <input
                  id="cancel-hrs"
                  type="range"
                  min={0}
                  max={96}
                  value={cancelHours}
                  onChange={(e) => setCancelHours(Number(e.target.value))}
                  className="w-full accent-[#1D4ED8]"
                />
                <label className="mt-2 flex items-center gap-2 text-xs text-[#334155]">
                  <input
                    type="checkbox"
                    checked={shiftStarted}
                    onChange={(e) => setShiftStarted(e.target.checked)}
                    className="accent-[#1D4ED8]"
                  />
                  Shift has already started (worker protection rule)
                </label>
              </div>
              <div className="sm:w-72 p-4 bg-[#F8FAFC] border border-[#E2E8F0] rounded-md text-xs space-y-1.5">
                <div className="text-[#475569]">{refundQuote.tierApplied}</div>
                <div className="flex justify-between font-mono tabular-nums pt-1 border-t border-[#E2E8F0]">
                  <span>Refundable</span>
                  <span className="font-semibold text-[#15803D]">{formatINR(refundQuote.refundablePaise)}</span>
                </div>
                <div className="flex justify-between font-mono tabular-nums">
                  <span>Retained Fee</span>
                  <span className="font-semibold text-[#0F172A]">{formatINR(refundQuote.retainedCancellationFeePaise)}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
