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
import {
  v1221FleetModel,
  v14AnnualContractModel,
  v14CashFlowValley,
  v14FourPricingTracks,
  v14HardenedSaasModel,
} from '../domain/v13Engine';
import { formatINR } from '../domain/commercial';
import { MetricCell, NoticeCallout, SectionHeader, SubNavTabs } from '../components/ui';

type ExecTab = 'overview' | 'integrity' | 'gtm' | 'costs';

const EXEC_TABS: Array<{ id: ExecTab; label: string }> = [
  { id: 'overview', label: 'V14.21 Pre-Prod Status' },
  { id: 'integrity', label: 'Audit & Gate Forensics' },
  { id: 'gtm', label: '4-Phase GTM (Pending)' },
  { id: 'costs', label: '4 Pricing Tracks' },
];

export function ExecutiveView({
  onJumpTo,
}: {
  onJumpTo: (section: 'audit' | 'commercial' | 'architecture' | 'prototype') => void;
}) {
  const [tab, setTab] = useState<ExecTab>('overview');

  const v1221RealCac = v1221FleetModel({ cacPerSignedRupees: 2400, founderSalaryPaise: 6000000 });
  const monthlyAt35 = v14HardenedSaasModel({ properties: 35, founderEngPaise: 6000000 });
  const annualAt35 = v14AnnualContractModel({ properties: 35, founderEngPaise: 6000000 });
  const cf = v14CashFlowValley();
  const trackSummary = v14FourPricingTracks();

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
              <div className="inline-flex items-center gap-2 text-xs font-mono font-semibold text-[#B45309] uppercase tracking-wider mb-2">
                <span>V14.21 Pre-Production Engineering Baseline</span>
                <span>·</span>
                <span>External Production Gates: PENDING / NO-GO for live launch</span>
              </div>
              <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-[#0F172A] text-balance leading-tight">
                Verified V14.20 Baseline (8.30 / 10 CONDITIONAL GO) — V14.21 Pending Re-Audit.
              </h1>
              <p className="mt-3 text-base text-[#475569] leading-relaxed max-w-2xl">
                Independent audit progression: V14.0 <strong>2.67</strong> → V14.1.1 <strong>6.2</strong> → V14.12{' '}
                <strong>6.43</strong> → V14.13 <strong>6.83</strong> → V14.14 <strong>7.57</strong> → V14.15{' '}
                <strong>7.67</strong> → V14.15.1 <strong>8.10</strong> → V14.17.1 <strong>8.00 / 8.50</strong> →
                V14.18 <strong>8.07</strong> → V14.19 <strong>8.20</strong> →{' '}
                <strong>V14.20 8.30 / 10 CONDITIONAL GO</strong> (ChatGPT 6.2 Sol High, <strong>98/98</strong> tests).
                <strong> V14.21</strong> adds <span className="font-mono text-sm">sponsor_budget_wallets</span>,{' '}
                <span className="font-mono text-sm">PACK_10</span>/<span className="font-mono text-sm">PACK_25</span>,{' '}
                <span className="font-mono text-sm">evaluateDealMarginFloor()</span>, and{' '}
                <strong>18/18 forced RLS tables</strong> (plus V14.21.1 Unicode-property DLP and accurate TRUNCATE
                trigger messages; pending independent re-audit). External cash remains separated from{' '}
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
              label="Verified V14.20 Audit"
              value="8.30 / 10 COND."
              subtext="ChatGPT 6.2 Sol High · 98/98 tests · V14.21 pending re-audit"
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
                Historical baseline chart (V14.0–V14.2). Verified V14.20 reached 8.30/10 CONDITIONAL GO; V14.21 is intentionally unscored pending independent re-audit.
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

      {tab === 'integrity' && (
        <div className="space-y-6">
          <SectionHeader
            title="Forensic Repository &amp; Audit Findings"
            description="Complete historical record of upstream defects, V14.0 (2.67), V14.1.1 (6.2), verified V14.20 (8.30/10 CONDITIONAL GO), and V14.21 pending re-audit state."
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
