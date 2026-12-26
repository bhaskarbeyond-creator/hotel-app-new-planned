import React, { useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  EXTERNAL_PREPROD_GATES,
  ITERATION_SCORECARD,
  LEAN_GTM_PHASES,
  REPO_INTEGRITY_FINDINGS,
  V13_COST_PLAN,
} from '../data/v13AuditData';
import { getScreenCoverageSummary, UNIVERSAL_17_STATES } from '../data/screenRegistry';
import {
  v1221FleetModel,
  v14AnnualContractModel,
  v14CashFlowValley,
  v14FourPricingTracks,
  v14HardenedSaasModel,
} from '../domain/v13Engine';
import { formatINR } from '../domain/commercial';
import {
  COMMERCIAL_VIABILITY_SCORECARD,
  COMMISSION_ONLY_PARTNER_CAPS,
  COMPETITOR_FAILURE_SWOT,
  DOWNSIDE_SCENARIO_GUARDRAIL,
  NINETY_DAY_ROADMAP,
  STAGE0_BUDGET_TRANCHES,
  STAGE0_MONTHLY_FIXED_COST,
  STAGE0_TOTAL_BUDGET_CAP_PAISE,
  evaluateOwnerRedFlags,
  type OwnerRedFlagMetrics,
  type RedFlagStatus,
} from '../domain/ownerPlaybook';
import { MetricCell, NoticeCallout, SectionHeader, SubNavTabs } from '../components/ui';

type ExecTab = 'overview' | 'playbook' | 'integrity' | 'gtm' | 'costs';
type PlaybookPreset = 'default' | 'healthy' | 'redflag';

const EXEC_TABS: Array<{ id: ExecTab; label: string }> = [
  { id: 'overview', label: 'V14.25 Pre-Prod Status' },
  { id: 'playbook', label: 'Owner Playbook (V14.25)' },
  { id: 'integrity', label: 'Audit & Gate Forensics' },
  { id: 'gtm', label: '4-Phase GTM (Pending)' },
  { id: 'costs', label: '4 Pricing Tracks' },
];

const PLAYBOOK_PRESETS: Record<PlaybookPreset, OwnerRedFlagMetrics> = {
  default: {},
  healthy: {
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
    trailing30dContributionPaise: 700_000,
    monthlyFixedCostPaise: 500_000,
    consecutiveBreakEvenMonths: 2,
    collectedRunwayMonths: 3,
    trancheCommittedPct: 55,
    runwayDays: 120,
    unapprovedSpendDetected: false,
    safetyIncidents: 0,
    payoutErrors: 0,
  },
  redflag: {
    completedDemos: 22,
    paidConversions: 1,
    eligibleAgencies: 1,
    topAgencySharePct: 100,
    contactLeakIncidents: 2,
    qrCheckInAttempts: 35,
    qrCheckInSuccessWithin60s: 28,
    postT3hAssignments: 55,
    postT3hNoShows: 8,
    dayNumber: 75,
    trailing30dContributionPaise: 200_000,
    monthlyFixedCostPaise: 500_000,
    trancheCommittedPct: 112,
    runwayDays: 22,
    unapprovedSpendDetected: true,
    safetyIncidents: 0,
    payoutErrors: 1,
  },
};

function redFlagToneClasses(status: RedFlagStatus): string {
  if (status === 'GREEN') return 'bg-[#F0FDF4] text-[#15803D] border-[#BBF7D0]';
  if (status === 'YELLOW') return 'bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]';
  if (status === 'RED') return 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]';
  return 'bg-[#F1F5F9] text-[#475569] border-[#CBD5E1]';
}

export function ExecutiveView({
  onJumpTo,
}: {
  onJumpTo: (section: 'audit' | 'commercial' | 'architecture' | 'prototype') => void;
}) {
  const [tab, setTab] = useState<ExecTab>('overview');
  const [playbookPreset, setPlaybookPreset] = useState<PlaybookPreset>('default');
  const [forceSafetyAlert, setForceSafetyAlert] = useState(false);

  const activePlaybookMetrics: OwnerRedFlagMetrics = forceSafetyAlert
    ? { ...PLAYBOOK_PRESETS[playbookPreset], safetyIncidents: 1 }
    : PLAYBOOK_PRESETS[playbookPreset];
  const redFlagReport = evaluateOwnerRedFlags(activePlaybookMetrics);

  const v1221RealCac = v1221FleetModel({ cacPerSignedRupees: 2400, founderSalaryPaise: 6000000 });
  const monthlyAt35 = v14HardenedSaasModel({ properties: 35, founderEngPaise: 6000000 });
  const annualAt35 = v14AnnualContractModel({ properties: 35, founderEngPaise: 6000000 });
  const cf = v14CashFlowValley();
  const trackSummary = v14FourPricingTracks();
  const screenSummary = getScreenCoverageSummary();

  const scoreChartData = ITERATION_SCORECARD.filter((s) => s.composite !== null).map((s) => ({
    version: s.version,
    'Systems & Security': s.auditor1Systems ?? 0,
    'Finance & Economics': s.auditor2Finance ?? 0,
    'Operations & GTM': s.auditor3OpsMarket ?? 0,
  }));

  return (
    <div>
      <SubNavTabs tabs={EXEC_TABS} active={tab} onChange={setTab} ariaLabel="Executive sections" />

      {tab === 'overview' && (
        <div className="space-y-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-8">
              <div className="inline-flex flex-wrap items-center gap-2 text-xs font-mono font-semibold text-[#B45309] uppercase tracking-wider mb-2">
                <span>V14.27 (Wave 0 Foundation) Pre-Production Engineering Baseline</span>
                <span>·</span>
                <span>External Production Gates: PENDING / NO-GO for live launch</span>
              </div>
              <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-[#0F172A] text-balance leading-tight">
                v14.26.4-stage4c-frozen (ca253cb): ChatGPT 9.55 / 10 (0 P0 / 0 P1 / 0 P2, 130/130 CI).
              </h1>
              <p className="mt-3 text-base text-[#475569] leading-relaxed max-w-2xl">
                Independent audit progression: V14.0 <strong>2.67</strong> → V14.1.1 <strong>6.2</strong> → V14.12{' '}
                <strong>6.43</strong> → V14.13 <strong>6.83</strong> → V14.14 <strong>7.57</strong> → V14.15{' '}
                <strong>7.67</strong> → V14.15.1 <strong>8.10</strong> → V14.17.1 <strong>8.00 / 8.50</strong> →
                V14.18 <strong>8.07</strong> → V14.19 <strong>8.20</strong> → V14.20 <strong>8.30</strong> →
                V14.21.1 <strong>8.33</strong> → V14.22.2 <strong>8.40</strong> →{' '}
                <strong>V14.22.3 (c5fa19f): arena.ai PG16.16 9.50 / 10 (0 P0 / 0 P1 / 0 P2)</strong> &amp; ChatGPT{' '}
                <strong>8.47 / 10</strong> → V14.23.1 (<span className="font-mono text-xs">a42bc61</span>) ChatGPT{' '}
                <strong>8.67 / 10</strong> (CI <span className="font-mono text-xs">51974765741</span>) → V14.23.2 (
                <span className="font-mono text-xs">3a708eb</span>) ChatGPT <strong>8.83 / 10</strong> → V14.24.1 (
                <span className="font-mono text-xs">0b65747</span>) ChatGPT <strong>8.70 / 10</strong> → V14.24.2 (
                <span className="font-mono text-xs">1fcde08</span>): <strong>9.10 / 10</strong> → V14.25 (
                <span className="font-mono text-xs">9e300fe</span>): <strong>8.10 / 10</strong> → V14.25.1 (
                <span className="font-mono text-xs">7dc5848</span>): <strong>8.75 / 10</strong> → V14.25.2 (
                <span className="font-mono text-xs">210509a</span>): <strong>8.95 / 10</strong> → V14.25.3.1 (
                <span className="font-mono text-xs">8f6cdb3</span>): <strong>9.23 / 10</strong> → V14.25.3.2 (
                <span className="font-mono text-xs">68a7ff8</span>): <strong>9.38 / 10</strong> → V14.25.3.3 (
                <span className="font-mono text-xs">437345a</span>): <strong>9.48 / 10</strong> →{' '}
                <strong>v14.25.3.4-stage4b-frozen (312ff4c): ChatGPT 9.62 / 10 (Systems 9.65 · CFO 9.55 · Ops 9.65 · 0 P0 / 0 P1 / 0 P2 · 124/124 CI)</strong>{' '}
                → <strong>V14.26 (5df2f6a): ChatGPT 5.50 / 10 — Stage 4C-1: HOLD (126/126 CI, 1 P0 / 7 P1)</strong>{' '}
                → <strong>V14.26.1 (fb48e70): ChatGPT 6.40 / 10 — Stage 4C-2: HOLD (128/128 CI, 1 P0 / 5 P1)</strong>{' '}
                → <strong>V14.26.2 (abb9fb0): ChatGPT 7.10 / 10 — Stage 4C-3: HOLD (129/129 CI)</strong>{' '}
                → <strong>V14.26.3 (2f7f724): ChatGPT 8.10 / 10 — Stage 4C: HOLD (130/130 CI, 0 P0 / 3 P1 / 0 P2)</strong>{' '}
                → <strong>v14.26.4-stage4c-frozen (ca253cb): ChatGPT 9.55 / 10 (0 P0 / 0 P1 / 0 P2, 130/130 CI)</strong>.{' '}
                <strong>V14.27 (Wave 0 Foundation)</strong> adds the canonical {screenSummary.total}-screen registry (W0–W6),{' '}
                {UNIVERSAL_17_STATES.length}-state UX matrix, and §393 (Income-tax Act 2025, formerly 194-O — CA confirmation required) update —{' '}
                <strong>core backend frozen; routed product UI &amp; external statutory/launch gates pending</strong>. External cash remains separated from{' '}
                <strong>{formatINR(cf.closingDeferredRevenuePaise)} deferred revenue</strong>.
              </p>
              <div className="mt-5 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => onJumpTo('audit')}
                  className="px-4 py-2 text-sm font-medium text-white bg-[#0F172A] rounded-md hover:bg-[#1E293B] transition-colors whitespace-nowrap"
                >
                  Open Evidence-Gated Scorecard
                </button>
                <button
                  type="button"
                  onClick={() => onJumpTo('commercial')}
                  className="px-4 py-2 text-sm font-medium text-[#0F172A] bg-white border border-[#CBD5E1] rounded-md hover:bg-[#F8FAFC] transition-colors whitespace-nowrap"
                >
                  Inspect 4 Tracks &amp; Deferred Revenue
                </button>
                <button
                  type="button"
                  onClick={() => onJumpTo('prototype')}
                  className="px-4 py-2 text-sm font-medium text-[#475569] hover:text-[#0F172A] transition-colors whitespace-nowrap"
                >
                  Test Pending v2 Correction Flow
                </button>
              </div>
            </div>
            <div className="lg:col-span-4 space-y-3">
              <NoticeCallout tone="amber" title="No Self-Awarded Scores">
                All self-awarded top-score badges and production release claims were removed. Code fixes in a frontend
                sandbox cannot replace live PostgreSQL 16.4+ re-execution, backend auth runtime, Razorpay webhooks,
                backup/restore drills, or customer pilots.
              </NoticeCallout>
              <NoticeCallout tone="slate" title="Financial Honesty Alert">
                Year-1 bank cash (<strong>{formatINR(cf.month12AnnualCashPaise, 0)}</strong>) includes{' '}
                <strong>{formatINR(cf.closingDeferredRevenuePaise, 0)}</strong> of undelivered deferred subscription
                revenue ({cf.closingRemainingServiceMonths} remaining service months). ₹59,990/yr headline is{' '}
                <strong>ex-GST</strong> (₹70,788.20/yr incl. 18% GST).
              </NoticeCallout>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <MetricCell
              label="Frozen Backends · Product UI"
              value="9.55 · 9.62 · 9.50"
              subtext={`Stage 4C ca253cb · 4B 312ff4c · PG16 c5fa19f | ${screenSummary.byStatus.API_READY} API_READY · ${screenSummary.byStatus.SPEC_TAB_PREVIEW} PREVIEW · ${screenSummary.byStatus.WIREFRAME_SPEC} SPEC · ${screenSummary.byStatus.MISSING} MISSING / ${screenSummary.total}`}
              tone="warning"
            />
            <MetricCell
              label="Monthly ₹6,999+setup @ 35"
              value={`${monthlyAt35.marginPct?.toFixed(2)}%`}
              subtext={`${formatINR(monthlyAt35.afterTaxProfitPaise)} / mo post-tax`}
            />
            <MetricCell
              label="Annual ₹59,990 ex-GST @ 35"
              value={`${annualAt35.marginPct?.toFixed(2)}%`}
              subtext={`${formatINR(annualAt35.afterTaxProfitPaise)} / mo (incl. setup)`}
              tone="danger"
            />
            <MetricCell
              label="Deferred Rev Liability (M12)"
              value={formatINR(cf.closingDeferredRevenuePaise, 0)}
              subtext={`Inside ${formatINR(cf.month12AnnualCashPaise, 0)} bank cash`}
              tone="danger"
            />
          </div>

          <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-6 bg-white border border-[#E2E8F0] rounded-lg p-5">
              <h2 className="text-base font-semibold text-[#0F172A]">Historical Independent Audit Scores</h2>
              <p className="text-xs text-[#64748B] mt-0.5 mb-4">
                Historical baseline chart (V14.0–V14.2). v14.26.4-stage4c-frozen (ca253cb): ChatGPT 9.55 / 10 (0 P0 / 0 P1 / 0 P2, 130/130 CI). v14.25.3.4-stage4b-frozen (312ff4c): ChatGPT 9.62 / 10 (0 P0 / 0 P1 / 0 P2). V14.22.3 (c5fa19f): arena.ai 9.50 / 10 (PG16.16). Screen registry W0–W6 ({screenSummary.total} screens: {screenSummary.byStatus.API_READY} API_READY, {screenSummary.byStatus.SPEC_TAB_PREVIEW} SPEC_TAB_PREVIEW, {screenSummary.byStatus.WIREFRAME_SPEC} WIREFRAME_SPEC, {screenSummary.byStatus.MISSING} MISSING) — routed product UI &amp; external gates pending.
              </p>
              <div className="h-[260px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={scoreChartData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                    <CartesianGrid stroke="#E2E8F0" strokeDasharray="3 3" />
                    <XAxis dataKey="version" tick={{ fontSize: 12, fill: '#0F172A' }} />
                    <YAxis domain={[0, 10]} ticks={[0, 2, 4, 6, 8, 10]} tick={{ fontSize: 11, fill: '#64748B' }} />
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="Systems & Security" fill="#0F172A" radius={[3, 3, 0, 0]} />
                    <Bar dataKey="Finance & Economics" fill="#1D4ED8" radius={[3, 3, 0, 0]} />
                    <Bar dataKey="Operations & GTM" fill="#B45309" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="lg:col-span-6 overflow-x-auto bg-white border border-[#E2E8F0] rounded-lg">
              <div className="px-5 py-3 border-b border-[#E2E8F0] bg-[#F8FAFC]">
                <h2 className="text-sm font-semibold text-[#0F172A]">Evidence-Gated Version Ledger</h2>
              </div>
              <table className="w-full text-sm text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E2E8F0] text-xs font-semibold text-[#475569]">
                    <th className="py-2.5 px-4">Build</th>
                    <th className="py-2.5 px-4 text-right">Score</th>
                    <th className="py-2.5 px-4">Verdict &amp; Core Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {ITERATION_SCORECARD.map((row) => (
                    <tr key={row.version} className={row.version === 'V14.2' ? 'bg-[#FFFBEB]/60' : ''}>
                      <td className="py-3 px-4 align-top whitespace-nowrap">
                        <div className="font-mono font-semibold text-[#0F172A]">{row.version}</div>
                        <div className="text-xs text-[#64748B]">{row.label}</div>
                      </td>
                      <td className="py-3 px-4 align-top text-right font-mono font-semibold tabular-nums whitespace-nowrap">
                        <span
                          className={
                            row.composite === null
                              ? 'text-[#B45309]'
                              : row.composite >= 6.5
                              ? 'text-[#B45309]'
                              : 'text-[#B91C1C]'
                          }
                        >
                          {row.composite === null ? 'PENDING' : `${row.composite.toFixed(2)}/10`}
                        </span>
                      </td>
                      <td className="py-3 px-4 align-top text-xs text-[#334155] leading-relaxed">
                        <div className="font-mono font-semibold text-[#0F172A] mb-0.5">{row.verdict}</div>
                        {row.summary}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section>
            <SectionHeader
              title="Key Pricing &amp; Stress Summary (V14.21 Unblended Tracks)"
              description={`V12.2.1 @ ₹2,400 CAC + ₹60k draw = ${formatINR(v1221RealCac.afterTaxProfitPaise)} / mo. Below are the exact, unblended V14.21 tracks (₹60k draw, ₹10k CAC geometric ~16.36 eff. mo, ex-GST).`}
            />
            <div className="overflow-x-auto bg-white border border-[#E2E8F0] rounded-lg">
              <table className="w-full text-sm text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold text-[#475569]">
                    <th className="py-3 px-4">Track</th>
                    <th className="py-3 px-4 text-right">BEP</th>
                    <th className="py-3 px-4 text-right">30% Margin</th>
                    <th className="py-3 px-4 text-right">35% Margin</th>
                    <th className="py-3 px-4 text-right">@ 35 Hotels</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] font-mono tabular-nums text-xs">
                  {trackSummary.tracks.map((t) => (
                    <tr key={t.id}>
                      <td className="py-3 px-4 font-sans">
                        <div className="font-medium text-[#0F172A]">{t.label}</div>
                        <div className="text-[11px] text-[#64748B]">{t.billingBasis}</div>
                      </td>
                      <td className="py-3 px-4 text-right">{t.breakEvenProps ?? '—'}</td>
                      <td className="py-3 px-4 text-right">{t.target30Props ?? '—'}</td>
                      <td className="py-3 px-4 text-right">{t.target35Props ?? '—'}</td>
                      <td className="py-3 px-4 text-right">
                        {formatINR(t.at35ProfitPaise)} ({t.at35MarginPct.toFixed(2)}%)
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {tab === 'playbook' && (
        <div className="space-y-8" data-testid="owner-playbook-panel">
          {/* (a) Operating State & Stage 0 ₹70,000 Gated Tranches */}
          <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
            <SectionHeader
              title="Owner Low-Burn Launch Command Center (V14.25)"
              description="Simulated planning controls using Stage 0 targets only — zero live market telemetry fabricated. Unmeasured metrics always show INSUFFICIENT DATA; RF-05 requires >= 90 days reconciled runway and explicit launchDay/dayNumber."
            />
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <span
                className={`px-3 py-1.5 rounded border font-mono text-xs font-semibold whitespace-nowrap ${
                  redFlagReport.operatingState === 'SCALE_LOCKED'
                    ? 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]'
                    : redFlagReport.operatingState === 'LIMITED_PAID_PILOT'
                    ? 'bg-[#F0FDF4] text-[#15803D] border-[#BBF7D0]'
                    : 'bg-[#F1F5F9] text-[#334155] border-[#CBD5E1]'
                }`}
              >
                STATE: {redFlagReport.operatingState}
              </span>
              <span className="px-3 py-1.5 rounded border font-mono text-xs font-semibold bg-[#FFFBEB] text-[#B45309] border-[#FDE68A] whitespace-nowrap">
                STAGE 0 CAP: {formatINR(STAGE0_TOTAL_BUDGET_CAP_PAISE, 0)}
              </span>
            </div>
          </div>

          {redFlagReport.criticalOverride && (
            <NoticeCallout
              tone={redFlagReport.criticalOverrideReason === 'UNVERIFIED_TELEMETRY' ? 'amber' : 'red'}
              title={
                redFlagReport.criticalOverrideReason === 'UNVERIFIED_TELEMETRY'
                  ? 'Missing / unverified telemetry (fail-closed lock)'
                  : 'CRITICAL SAFETY OR PAYOUT OVERRIDE ACTIVE'
              }
            >
              {redFlagReport.criticalOverrideMessage}{' '}
              <strong>CRITICAL_SAFETY_OR_PAYOUT_OVERRIDE = true</strong> ({redFlagReport.criticalOverrideReason}).
            </NoticeCallout>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {STAGE0_BUDGET_TRANCHES.map((tr) => (
              <div
                key={tr.id}
                className={`rounded-lg border p-4 space-y-1.5 ${
                  tr.isContingency ? 'bg-[#FFFBEB]/60 border-[#FDE68A]' : 'bg-white border-[#E2E8F0]'
                }`}
              >
                <div className="text-[11px] font-mono uppercase tracking-wider text-[#64748B]">{tr.window}</div>
                <div className="text-xl font-semibold font-mono tabular-nums text-[#0F172A]">
                  {formatINR(tr.amountPaise, 0)}
                </div>
                <div className="text-xs font-medium text-[#0F172A]">{tr.label}</div>
                <p className="text-[11px] text-[#475569] leading-relaxed">{tr.unlockGate}</p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-2">
              <h3 className="text-sm font-semibold text-[#0F172A]">Stage 0 Monthly Fixed Cost Target</h3>
              <div className="text-2xl font-mono font-semibold tabular-nums text-[#0F172A]">
                {formatINR(STAGE0_MONTHLY_FIXED_COST.totalMonthlyPaise, 0)} / mo
              </div>
              <p className="text-xs text-[#475569] leading-relaxed">
                Cloud {formatINR(STAGE0_MONTHLY_FIXED_COST.cloudPaise, 0)} · Comms{' '}
                {formatINR(STAGE0_MONTHLY_FIXED_COST.commsPaise, 0)} · Admin{' '}
                {formatINR(STAGE0_MONTHLY_FIXED_COST.adminPaise, 0)} · Office ₹0 · Fixed Sales ₹0 · Paid Ads ₹0 ·
                Founder-funded Standby ₹0.
              </p>
            </div>
            <div className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-2">
              <h3 className="text-sm font-semibold text-[#0F172A]">Commission-Only Partner Cap (Max {COMMISSION_ONLY_PARTNER_CAPS.maxNetEarnedRevenuePct}% Net)</h3>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 font-mono text-xs tabular-nums">
                <div className="p-2.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded">
                  <div className="text-[10px] text-[#64748B] font-sans">Single ₹499</div>
                  <div className="font-semibold text-[#0F172A]">{formatINR(COMMISSION_ONLY_PARTNER_CAPS.singleEventPaise)}</div>
                </div>
                <div className="p-2.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded">
                  <div className="text-[10px] text-[#64748B] font-sans">PACK_10</div>
                  <div className="font-semibold text-[#0F172A]">{formatINR(COMMISSION_ONLY_PARTNER_CAPS.pack10Paise, 0)}</div>
                </div>
                <div className="p-2.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded">
                  <div className="text-[10px] text-[#64748B] font-sans">PACK_25</div>
                  <div className="font-semibold text-[#0F172A]">{formatINR(COMMISSION_ONLY_PARTNER_CAPS.pack25Paise)}</div>
                </div>
                <div className="p-2.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded">
                  <div className="text-[10px] text-[#64748B] font-sans">Annual</div>
                  <div className="font-semibold text-[#0F172A]">{formatINR(COMMISSION_ONLY_PARTNER_CAPS.annualContractPaise, 0)}</div>
                </div>
              </div>
            </div>
          </div>

          {/* (b) Interactive 6 Red-Flag Kill-Switch Simulator */}
          <section className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-[#0F172A]">Interactive 6 Red-Flag Kill-Switch Simulator</h2>
                <p className="text-xs text-[#64748B] mt-0.5">
                  Defaults honestly to INSUFFICIENT DATA (never GREEN below minimum samples). Toggle scenarios to test every kill-switch live.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    ['default', 'Pre-Launch Default'],
                    ['healthy', 'Healthy Pilot'],
                    ['redflag', 'Red-Flag Triggered'],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setPlaybookPreset(id)}
                    className={`min-h-11 px-3.5 py-2 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                      playbookPreset === id
                        ? 'bg-[#0F172A] text-white border-[#0F172A]'
                        : 'bg-white text-[#334155] border-[#CBD5E1] hover:bg-[#F8FAFC]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setForceSafetyAlert((v) => !v)}
                  className={`min-h-11 px-3.5 py-2 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                    forceSafetyAlert
                      ? 'bg-[#B91C1C] text-white border-[#B91C1C]'
                      : 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA] hover:bg-[#FEE2E2]'
                  }`}
                >
                  {forceSafetyAlert ? 'Clear Safety Alert' : 'Simulate Safety Alert'}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono">
              <div className="p-3 rounded border bg-[#F1F5F9] border-[#CBD5E1] text-[#334155]">
                INSUFFICIENT DATA: <strong>{redFlagReport.insufficientDataCount}</strong>
              </div>
              <div className="p-3 rounded border bg-[#F0FDF4] border-[#BBF7D0] text-[#15803D]">
                GREEN: <strong>{redFlagReport.greenCount}</strong>
              </div>
              <div className="p-3 rounded border bg-[#FFFBEB] border-[#FDE68A] text-[#B45309]">
                YELLOW: <strong>{redFlagReport.yellowCount}</strong>
              </div>
              <div className="p-3 rounded border bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]">
                RED: <strong>{redFlagReport.redCount}</strong>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {redFlagReport.items.map((item) => (
                <div key={item.id} className="border border-[#E2E8F0] rounded-lg p-4 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-mono text-[11px] text-[#64748B]">
                        {item.id} · {item.sampleRequirement}
                      </div>
                      <div className="text-sm font-semibold text-[#0F172A]">{item.title}</div>
                    </div>
                    <span className={`px-2 py-0.5 rounded border font-mono text-[10px] font-semibold whitespace-nowrap ${redFlagToneClasses(item.status)}`}>
                      {item.status.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <div className="text-xs font-mono text-[#0F172A]">{item.measuredLabel}</div>
                  <div className="text-[11px] text-[#475569] leading-relaxed">{item.detail}</div>
                  <div className="pt-1 border-t border-[#F1F5F9] flex flex-wrap items-center justify-between gap-1 text-[10px] font-mono">
                    <span className="text-[#64748B]">{item.killSwitchName}</span>
                    <span
                      className={
                        item.id === 'RF-05'
                          ? redFlagReport.flags.FIXED_COST_SCALE_UNLOCK
                            ? 'text-[#15803D] font-semibold'
                            : 'text-[#B91C1C] font-semibold'
                          : item.status === 'RED'
                          ? 'text-[#B91C1C] font-semibold'
                          : item.status === 'YELLOW'
                          ? 'text-[#B45309] font-semibold'
                          : item.status === 'GREEN'
                          ? 'text-[#15803D] font-semibold'
                          : 'text-[#475569]'
                      }
                    >
                      {item.actionLabel}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* (c) 90-Day Remote-First Roadmap (TARGETS) */}
          <section className="space-y-3">
            <SectionHeader
              title="90-Day Remote-First Roadmap (TARGETS — Not Measured Live Data)"
              description="Gated plan starting from ₹20,000 Day 1–30 cap instead of committing ₹1.85L upfront."
            />
            <div className="overflow-x-auto bg-white border border-[#E2E8F0] rounded-lg">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] font-semibold text-[#475569]">
                    <th className="py-3 px-4">Window</th>
                    <th className="py-3 px-4 text-right">Contacts</th>
                    <th className="py-3 px-4 text-right">Remote Demos</th>
                    <th className="py-3 px-4">Anchor EOIs (Paying)</th>
                    <th className="py-3 px-4 text-right">Paid ₹499 Events</th>
                    <th className="py-3 px-4 text-right">Annual</th>
                    <th className="py-3 px-4">Agencies</th>
                    <th className="py-3 px-4">KYC Workers</th>
                    <th className="py-3 px-4 text-right">Ex-GST Cash Target</th>
                    <th className="py-3 px-4 text-right">Max Cum. Spend</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] font-mono tabular-nums">
                  {NINETY_DAY_ROADMAP.map((m) => (
                    <tr key={m.window} className="hover:bg-[#F8FAFC]">
                      <td className="py-3 px-4 font-sans whitespace-nowrap">
                        <div className="font-semibold text-[#0F172A]">{m.window}</div>
                        <div className="text-[11px] text-[#64748B]">{m.phaseLabel}</div>
                      </td>
                      <td className="py-3 px-4 text-right">{m.qualifiedContactsTarget}</td>
                      <td className="py-3 px-4 text-right">{m.remoteDemosTarget}</td>
                      <td className="py-3 px-4 whitespace-nowrap">{m.anchorEoisTarget}</td>
                      <td className="py-3 px-4 text-right">{m.paidEventsTarget}</td>
                      <td className="py-3 px-4 text-right">{m.annualContractsTarget}</td>
                      <td className="py-3 px-4 whitespace-nowrap">{m.foundingAgenciesTarget}</td>
                      <td className="py-3 px-4 whitespace-nowrap">{m.kycWorkersTarget}</td>
                      <td className="py-3 px-4 text-right text-[#15803D] font-semibold">
                        {formatINR(m.exGstCashTargetPaise, 0)}
                      </td>
                      <td className="py-3 px-4 text-right text-[#B45309] font-semibold">
                        {formatINR(m.maxCumulativeSpendPaise, 0)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* (d) Downside Scenario Guardrail & (f) Commercial Viability Scorecard */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-5">
              <NoticeCallout tone="amber" title={DOWNSIDE_SCENARIO_GUARDRAIL.label}>
                <div className="space-y-2 text-xs">
                  <p>
                    {DOWNSIDE_SCENARIO_GUARDRAIL.paidEvents} paid events ×{' '}
                    {formatINR(DOWNSIDE_SCENARIO_GUARDRAIL.feePerEventPaise, 0)} + 0 annual ={' '}
                    <strong>{formatINR(DOWNSIDE_SCENARIO_GUARDRAIL.grossRevenueExGstPaise, 0)}</strong> ex-GST revenue vs{' '}
                    <strong>{formatINR(DOWNSIDE_SCENARIO_GUARDRAIL.cumulativeSpendPaise, 0)}</strong> Day 1–90 max spend.
                  </p>
                  <p className="font-mono font-semibold text-[#B91C1C]">
                    Illustrative Shortfall (assuming 60 paid events, 0 annual contracts, ₹55k spend):{' '}
                    {formatINR(DOWNSIDE_SCENARIO_GUARDRAIL.shortfallPaise, 0)} (contingency ₹15,000 remains protected).
                  </p>
                </div>
              </NoticeCallout>
            </div>

            <div className="lg:col-span-7 bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2 pb-2 border-b border-[#F1F5F9]">
                <div>
                  <h3 className="text-sm font-semibold text-[#0F172A]">3-Auditor Commercial Viability Scorecard</h3>
                  <p className="text-xs text-[#64748B] mt-0.5">{COMMERCIAL_VIABILITY_SCORECARD.note}</p>
                </div>
                <div className="text-right shrink-0">
                  <div className="font-mono text-lg font-bold text-[#B45309]">
                    {COMMERCIAL_VIABILITY_SCORECARD.composite.toFixed(2)} / 10
                  </div>
                  <div className="font-mono text-[10px] text-[#64748B]">
                    vs {COMMERCIAL_VIABILITY_SCORECARD.engineeringComparisonScore.toFixed(2)}/10 engineering
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {COMMERCIAL_VIABILITY_SCORECARD.disciplines.map((d) => (
                  <div key={d.name} className="p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-md space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#0F172A]">{d.name}</span>
                      <span className="font-mono text-xs font-bold text-[#B45309]">{d.score.toFixed(1)}</span>
                    </div>
                    <p className="text-[11px] text-[#475569] leading-relaxed">{d.rationale}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* (e) Competitor Failure-Mode SWOT */}
          <section className="space-y-3">
            <SectionHeader
              title="Competitor Failure-Mode SWOT (Banquet Dispatch &amp; Reconciliation)"
              description="Why manual workflows, job boards, consumer apps, and global marketplaces fail on Indian banquet surges."
            />
            <div className="overflow-x-auto bg-white border border-[#E2E8F0] rounded-lg">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] font-semibold text-[#475569]">
                    <th className="py-3 px-4">Competitor</th>
                    <th className="py-3 px-4">Failure Mode in Banquets</th>
                    <th className="py-3 px-4">AtithiOps Wedge</th>
                    <th className="py-3 px-4">Vulnerability to Watch</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {COMPETITOR_FAILURE_SWOT.map((row) => (
                    <tr key={row.competitor} className="hover:bg-[#F8FAFC] align-top">
                      <td className="py-3 px-4 min-w-[170px]">
                        <div className="font-semibold text-[#0F172A]">{row.competitor}</div>
                        <div className="text-[11px] text-[#64748B] mt-0.5">{row.primaryModel}</div>
                      </td>
                      <td className="py-3 px-4 text-[#475569] min-w-[220px] leading-relaxed">{row.failureModeInBanquets}</td>
                      <td className="py-3 px-4 text-[#0F172A] min-w-[210px] leading-relaxed">{row.atithiOpsWedge}</td>
                      <td className="py-3 px-4 text-[#B45309] min-w-[200px] leading-relaxed">{row.keyVulnerabilityToWatch}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {tab === 'integrity' && (
        <div className="space-y-6">
          <SectionHeader
            title="Forensic Repository &amp; Audit Findings"
            description={`Complete historical record of upstream defects, V14.0 (2.67), V14.1.1 (6.2), V14.20 (8.30), V14.22.2 (8.40), V14.22.3 (c5fa19f): arena.ai PG16.16 9.50 / 10 (0 P0 / 0 P1 / 0 P2), V14.23.2 (3a708eb): 8.83 / 10, V14.24.2 (1fcde08): 9.10 / 10, V14.25 (9e300fe): 8.10 / 10, V14.25.1 (7dc5848): 8.75 / 10, V14.25.2 (210509a): 8.95 / 10, V14.25.3.1 (8f6cdb3): 9.23 / 10, V14.25.3.2 (68a7ff8): 9.38 / 10, V14.25.3.3 (437345a): 9.48 / 10, v14.25.3.4-stage4b-frozen (312ff4c): ChatGPT 9.62 / 10 (0 P0 / 0 P1 / 0 P2), V14.26 (5df2f6a): ChatGPT 5.50 / 10 — Stage 4C-1: HOLD (126/126 CI, 1 P0 / 7 P1), V14.26.1 (fb48e70): ChatGPT 6.40 / 10 — Stage 4C-2: HOLD (128/128 CI, 1 P0 / 5 P1), V14.26.2 (abb9fb0): ChatGPT 7.10 / 10 — Stage 4C-3: HOLD (129/129 CI), V14.26.3 (2f7f724): ChatGPT 8.10 / 10 — Stage 4C: HOLD (130/130 CI, 0 P0 / 3 P1 / 0 P2), and v14.26.4-stage4c-frozen (ca253cb): ChatGPT 9.55 / 10 (0 P0 / 0 P1 / 0 P2, 130/130 CI). V14.27 Wave 0 tracks ${screenSummary.total} screens across W0–W6 (routed product UI & external gates pending).`}
          />
          <div className="overflow-x-auto bg-white border border-[#E2E8F0] rounded-lg">
            <table className="w-full text-sm text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold text-[#475569]">
                  <th className="py-3 px-4">File / Area</th>
                  <th className="py-3 px-4">Observed Finding</th>
                  <th className="py-3 px-4">Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {REPO_INTEGRITY_FINDINGS.map((f) => (
                  <tr key={f.path}>
                    <td className="py-3 px-4 font-mono text-xs text-[#0F172A] min-w-[220px]">{f.path}</td>
                    <td className="py-3 px-4 font-medium text-[#B91C1C] min-w-[200px]">{f.issue}</td>
                    <td className="py-3 px-4 text-xs text-[#475569] min-w-[280px] leading-relaxed">{f.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <NoticeCallout tone="amber" title="External Production Gates: PENDING / NO-GO for live launch">
            All {EXTERNAL_PREPROD_GATES.length} external launch gates remain open (production PG16.16 deployment, live
            auth/session runtime, Razorpay webhook endpoint, backup/restore drill, Phase 0 shadow pilot, CA/legal
            sign-off, external VAPT).
          </NoticeCallout>
        </div>
      )}

      {tab === 'gtm' && (
        <div className="space-y-6">
          <SectionHeader
            title="Lean 4-Phase GTM Gates (Not Yet Executed)"
            description="Validate WTP against the true ₹86,070/yr recurring-only 30% margin floor before committing to scale."
          />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {LEAN_GTM_PHASES.map((p) => (
              <div key={p.phase} className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-2.5">
                <div className="flex items-start justify-between gap-2 pb-2 border-b border-[#F1F5F9]">
                  <div>
                    <h3 className="text-base font-semibold text-[#0F172A]">{p.phase}</h3>
                    <div className="text-xs font-mono text-[#1D4ED8] mt-0.5">{p.duration} · Budget: {p.costBudget}</div>
                  </div>
                </div>
                <div className="text-sm font-medium text-[#0F172A]">Target: {p.targetMetric}</div>
                <p className="text-xs text-[#334155] leading-relaxed">{p.gateCriteria}</p>
                <p className="text-[11px] text-[#64748B] pt-1 border-t border-[#F8FAFC]">{p.oldV1221Comparison}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'costs' && (
        <div className="space-y-4">
          <SectionHeader
            title="4 Separated Pricing Tracks (₹60k Draw, ₹10k CAC)"
            description="No longer blends monthly ₹6,999 P&L with annual ₹59,990 cash receipts."
          />
          <div className="overflow-x-auto bg-white border border-[#E2E8F0] rounded-lg">
            <table className="w-full text-sm text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold text-[#475569]">
                  <th className="py-3 px-4">Track</th>
                  <th className="py-3 px-4">Notes</th>
                  <th className="py-3 px-4">Fixed Overhead</th>
                  <th className="py-3 px-4">CAC Basis</th>
                  <th className="py-3 px-4">Milestones</th>
                  <th className="py-3 px-4">35-Hotel Result</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {V13_COST_PLAN.map((c) => (
                  <tr key={c.model}>
                    <td className="py-3 px-4 font-medium text-[#0F172A] min-w-[210px]">{c.model}</td>
                    <td className="py-3 px-4 text-xs text-[#475569] whitespace-nowrap">{c.duration}</td>
                    <td className="py-3 px-4 font-mono text-xs tabular-nums whitespace-nowrap">{c.monthlyInfra}</td>
                    <td className="py-3 px-4 text-xs text-[#475569] whitespace-nowrap">{c.cacAssumption}</td>
                    <td className="py-3 px-4 text-xs font-semibold text-[#0F172A] whitespace-nowrap">{c.bepProps}</td>
                    <td className="py-3 px-4 font-mono text-xs font-semibold text-[#0F172A] tabular-nums whitespace-nowrap">
                      {c.year1Estimate}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
