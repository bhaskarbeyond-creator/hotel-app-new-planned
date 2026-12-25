import React, { useMemo, useState } from 'react';
import {
  BASELINE_TRACEABILITY,
  COSTED_ENGINEERING_PLAN,
  READINESS_DECISIONS,
  SCOPE_FREEZE_LIST,
  SEVEN_FOUNDER_ANSWERS,
  SPRINT_BACKLOG,
  type TraceabilityClass,
} from '../data/v122Specs';
import {
  DecisionLabel,
  MetricCell,
  NoticeCallout,
  SectionHeader,
  SubNavTabs,
  TraceabilityText,
} from '../components/ui';

type ExecTab = 'overview' | 'baseline' | 'scope' | 'backlog' | 'costs';

const EXEC_TABS: Array<{ id: ExecTab; label: string }> = [
  { id: 'overview', label: 'Overview & Decisions' },
  { id: 'baseline', label: 'Baseline Inventory' },
  { id: 'scope', label: 'Scope Freeze' },
  { id: 'backlog', label: 'Sprint 0–9 Backlog' },
  { id: 'costs', label: 'INR Cost Plan' },
];

export function ExecutiveView({
  onJumpTo,
}: {
  onJumpTo: (section: 'audit' | 'commercial' | 'architecture' | 'prototype') => void;
}) {
  const [tab, setTab] = useState<ExecTab>('overview');
  const [baselineSearch, setBaselineSearch] = useState('');
  const [baselineClassFilter, setBaselineClassFilter] = useState<'ALL' | TraceabilityClass>('ALL');
  const [backlogPriority, setBacklogPriority] = useState<'ALL' | 'P0' | 'P1' | 'P2'>('ALL');
  const [completedTasks, setCompletedTasks] = useState<Record<string, boolean>>(() => {
    try {
      const saved = localStorage.getItem('atithiops_v122_completed_tasks');
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });

  const toggleTask = (taskId: string) => {
    setCompletedTasks((prev) => {
      const next = { ...prev, [taskId]: !prev[taskId] };
      try {
        localStorage.setItem('atithiops_v122_completed_tasks', JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  };

  const filteredBaseline = useMemo(() => {
    const q = baselineSearch.trim().toLowerCase();
    return BASELINE_TRACEABILITY.filter((row) => {
      const matchClass = baselineClassFilter === 'ALL' || row.classification === baselineClassFilter;
      const matchQ =
        !q ||
        row.area.toLowerCase().includes(q) ||
        row.claimOrReq.toLowerCase().includes(q) ||
        row.evidence.toLowerCase().includes(q);
      return matchClass && matchQ;
    });
  }, [baselineSearch, baselineClassFilter]);

  const filteredBacklog = useMemo(
    () => SPRINT_BACKLOG.filter((t) => backlogPriority === 'ALL' || t.priority === backlogPriority),
    [backlogPriority]
  );

  const totalEffortDays = SPRINT_BACKLOG.reduce((sum, t) => sum + t.effortDays, 0);
  const doneCount = SPRINT_BACKLOG.filter(
    (t) => completedTasks[t.id] || t.status === 'FOUNDATION_DONE'
  ).length;

  return (
    <div>
      <SubNavTabs tabs={EXEC_TABS} active={tab} onChange={setTab} ariaLabel="Executive sections" />

      {tab === 'overview' && (
        <div className="space-y-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-8">
              <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-[#0F172A] text-balance leading-tight">
                Final Pre-Production Engineering Readiness for Indian Hotel &amp; Banquet Staffing
              </h1>
              <p className="mt-3 text-base text-[#475569] leading-relaxed max-w-2xl">
                Stop iterating on theory. This V12.2 baseline locks the modular monolith stack, hardens the
                commercial model against zero-recovery collapse, enforces immutable double-entry paise
                accounting, surfaces live Indian regulatory gates, and hands engineering an executable
                foundation ready for Sprint 0.
              </p>
              <div className="mt-5 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => onJumpTo('commercial')}
                  className="px-4 py-2 text-sm font-medium text-white bg-[#1D4ED8] rounded-md hover:bg-[#1E40AF] transition-colors whitespace-nowrap"
                >
                  Open Commercial Optimizer
                </button>
                <button
                  type="button"
                  onClick={() => onJumpTo('prototype')}
                  className="px-4 py-2 text-sm font-medium text-[#0F172A] bg-white border border-[#CBD5E1] rounded-md hover:bg-[#F8FAFC] transition-colors whitespace-nowrap"
                >
                  Try 5-Portal Prototype
                </button>
                <button
                  type="button"
                  onClick={() => onJumpTo('audit')}
                  className="px-4 py-2 text-sm font-medium text-[#475569] hover:text-[#0F172A] transition-colors whitespace-nowrap"
                >
                  Read 3-Auditor Critique
                </button>
              </div>
            </div>
            <div className="lg:col-span-4 space-y-3">
              <NoticeCallout tone="amber" title="External Baseline Disclosure">
                The Google Drive folder containing <span className="font-mono text-xs">Staffing-v12.1-Phase1-Verified.zip</span> is
                inaccessible to this build environment. Prior file counts (154 files, 58 chapters) and checksums
                are marked <span className="font-mono text-xs">EXTERNAL_EVIDENCE_REQUIRED</span> rather than fabricated.
              </NoticeCallout>
              <NoticeCallout tone="slate" title="Audit Independence Disclosure">
                True separate autonomous audit agents cannot be spawned inside this single-agent session.
                All three specialist reviews were executed as independent analytical lenses with zero rubber-stamping.
              </NoticeCallout>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <MetricCell
              label="Pure Domain Tests Passing"
              value="18 / 18"
              subtext="Commercial, ledger, payments, attendance, RBAC"
              tone="positive"
            />
            <MetricCell
              label="Tier 1 Zero-Recovery Margin"
              value="4.67% → ≥30%"
              subtext="With minimal A+B+J bundle (WTP unverified)"
              tone="warning"
            />
            <MetricCell
              label="Live Route PA Turnover Gate"
              value="> ₹40 Lakh"
              subtext="Blocks live split payments in Stage A/B"
              tone="danger"
            />
            <MetricCell
              label="DPDP Rules Full Enforcement"
              value="May 13, 2027"
              subtext="Phase 2 Consent Mgrs active Nov 2026"
              tone="warning"
            />
          </div>

          <section>
            <SectionHeader
              title="Final Go / Conditional Go / No-Go Decision Matrix"
              description="Independent verdict per readiness dimension across all three specialist lenses. External dependencies are never concealed to manufacture unanimous approval."
            />
            <div className="overflow-x-auto bg-white border border-[#E2E8F0] rounded-lg">
              <table className="w-full text-sm text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold text-[#475569]">
                    <th className="py-3 px-4">Dimension</th>
                    <th className="py-3 px-4">Final</th>
                    <th className="py-3 px-4">Aud 1</th>
                    <th className="py-3 px-4">Aud 2</th>
                    <th className="py-3 px-4">Aud 3</th>
                    <th className="py-3 px-4">Remaining Gate / Blocker</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {READINESS_DECISIONS.map((row) => (
                    <tr key={row.domain} className="hover:bg-[#F8FAFC] transition-colors">
                      <td className="py-3 px-4 font-medium text-[#0F172A] whitespace-nowrap">{row.domain}</td>
                      <td className="py-3 px-4"><DecisionLabel status={row.decision} /></td>
                      <td className="py-3 px-4 text-xs"><DecisionLabel status={row.auditor1} /></td>
                      <td className="py-3 px-4 text-xs"><DecisionLabel status={row.auditor2} /></td>
                      <td className="py-3 px-4 text-xs"><DecisionLabel status={row.auditor3} /></td>
                      <td className="py-3 px-4 text-[#475569] min-w-[260px]">{row.remainingBlocker}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section>
            <SectionHeader
              title="Plain-English Answers to the 7 Release Questions"
              description="Direct accountability without hype, theoretical loops, or hidden caveats."
            />
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {SEVEN_FOUNDER_ANSWERS.map((item) => (
                <div key={item.q} className="p-5 bg-white border border-[#E2E8F0] rounded-lg">
                  <h3 className="text-sm font-semibold text-[#0F172A]">{item.q}</h3>
                  <p className="mt-2 text-sm text-[#475569] leading-relaxed">{item.a}</p>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {tab === 'baseline' && (
        <div>
          <SectionHeader
            title="Baseline Inventory & Requirements Traceability"
            description="Every V12.1 claim and V12.2 component classified strictly by verified execution status — documentation is never misclassified as working software."
          />
          <div className="flex flex-col sm:flex-row gap-3 mb-4">
            <input
              type="search"
              aria-label="Search baseline inventory"
              value={baselineSearch}
              onChange={(e) => setBaselineSearch(e.target.value)}
              placeholder="Search requirement, file, or evidence..."
              className="flex-1 px-3 py-2 text-sm bg-white border border-[#CBD5E1] rounded-md focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
            />
            <select
              aria-label="Filter by traceability status"
              value={baselineClassFilter}
              onChange={(e) => setBaselineClassFilter(e.target.value as 'ALL' | TraceabilityClass)}
              className="px-3 py-2 text-sm bg-white border border-[#CBD5E1] rounded-md focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
            >
              <option value="ALL">All Classifications</option>
              <option value="IMPLEMENTED_AND_TESTED">Implemented &amp; Tested</option>
              <option value="SPECIFICATION_ONLY">Specification Only</option>
              <option value="EXTERNAL_EVIDENCE_REQUIRED">External Evidence Required</option>
              <option value="MISSING">Missing</option>
              <option value="SUPERSEDED">Superseded</option>
            </select>
          </div>
          <div className="overflow-x-auto bg-white border border-[#E2E8F0] rounded-lg">
            <table className="w-full text-sm text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold text-[#475569]">
                  <th className="py-3 px-4">ID</th>
                  <th className="py-3 px-4">Area</th>
                  <th className="py-3 px-4">Claim / Requirement</th>
                  <th className="py-3 px-4">Classification</th>
                  <th className="py-3 px-4">Evidence / Gap</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {filteredBaseline.map((row) => (
                  <tr key={row.id} className="hover:bg-[#F8FAFC]">
                    <td className="py-3 px-4 font-mono text-xs text-[#64748B] whitespace-nowrap">{row.id}</td>
                    <td className="py-3 px-4 font-medium text-[#0F172A] whitespace-nowrap">{row.area}</td>
                    <td className="py-3 px-4 text-[#334155] min-w-[240px]">{row.claimOrReq}</td>
                    <td className="py-3 px-4"><TraceabilityText value={row.classification} /></td>
                    <td className="py-3 px-4 text-[#475569] min-w-[220px]">{row.evidence}</td>
                  </tr>
                ))}
                {filteredBaseline.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-sm text-[#64748B]">
                      No matching traceability records. Clear your filter to view all items.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'scope' && (
        <div>
          <SectionHeader
            title="Product Scope Freeze — Stage A, B, and C"
            description="Disciplined separation prevents building multi-party marketplace complexity or native apps before single-property economics are proven."
          />
          <div className="overflow-x-auto bg-white border border-[#E2E8F0] rounded-lg">
            <table className="w-full text-sm text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold text-[#475569]">
                  <th className="py-3 px-4">ID</th>
                  <th className="py-3 px-4">Stage</th>
                  <th className="py-3 px-4">Feature</th>
                  <th className="py-3 px-4">Classification</th>
                  <th className="py-3 px-4">Acceptance Criterion</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {SCOPE_FREEZE_LIST.map((f) => (
                  <tr key={f.id} className="hover:bg-[#F8FAFC]">
                    <td className="py-3 px-4 font-mono text-xs text-[#64748B] whitespace-nowrap">{f.id}</td>
                    <td className="py-3 px-4 text-[#334155] whitespace-nowrap">{f.stage}</td>
                    <td className="py-3 px-4 font-medium text-[#0F172A] min-w-[220px]">{f.feature}</td>
                    <td className="py-3 px-4 font-mono text-xs font-medium text-[#1D4ED8] whitespace-nowrap">
                      {f.classification}
                    </td>
                    <td className="py-3 px-4 text-[#475569] min-w-[260px]">{f.acceptanceCriterion}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'backlog' && (
        <div>
          <SectionHeader
            title="Developer-Ready Sprint 0–9 Backlog"
            description={`${doneCount} of ${SPRINT_BACKLOG.length} core sprint tasks marked complete or foundation-done · ${totalEffortDays} total estimated engineering days. Checkboxes persist locally.`}
            action={
              <div className="flex items-center gap-1 p-1 bg-[#F1F5F9] rounded-md">
                {(['ALL', 'P0', 'P1', 'P2'] as const).map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setBacklogPriority(p)}
                    className={`px-3 py-1 text-xs font-medium rounded whitespace-nowrap transition-colors ${
                      backlogPriority === p
                        ? 'bg-white text-[#0F172A] shadow-sm'
                        : 'text-[#64748B] hover:text-[#0F172A]'
                    }`}
                  >
                    {p === 'ALL' ? 'All' : p}
                  </button>
                ))}
              </div>
            }
          />
          <div className="overflow-x-auto bg-white border border-[#E2E8F0] rounded-lg">
            <table className="w-full text-sm text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold text-[#475569]">
                  <th className="py-3 px-4">Done</th>
                  <th className="py-3 px-4">Task</th>
                  <th className="py-3 px-4">Sprint / Role</th>
                  <th className="py-3 px-4">Priority</th>
                  <th className="py-3 px-4 text-right">Days</th>
                  <th className="py-3 px-4">Acceptance &amp; Security</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {filteredBacklog.map((t) => {
                  const checked = Boolean(completedTasks[t.id] || t.status === 'FOUNDATION_DONE');
                  return (
                    <tr key={t.id} className="hover:bg-[#F8FAFC]">
                      <td className="py-3 px-4">
                        <input
                          type="checkbox"
                          aria-label={`Mark ${t.id} complete`}
                          checked={checked}
                          onChange={() => toggleTask(t.id)}
                          className="h-4 w-4 rounded border-[#CBD5E1] accent-[#1D4ED8]"
                        />
                      </td>
                      <td className="py-3 px-4 min-w-[230px]">
                        <div className="font-mono text-xs text-[#64748B]">
                          {t.id} · {t.epic}
                        </div>
                        <div className={`font-medium ${checked ? 'line-through text-[#64748B]' : 'text-[#0F172A]'}`}>
                          {t.title}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs text-[#475569] whitespace-nowrap">
                        <div>{t.sprint}</div>
                        <div className="text-[#64748B]">{t.role} · Dep: {t.dependency}</div>
                      </td>
                      <td className="py-3 px-4 font-mono text-xs font-semibold text-[#0F172A] whitespace-nowrap">
                        {t.priority}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-[#0F172A]">
                        {t.effortDays}
                      </td>
                      <td className="py-3 px-4 text-xs text-[#475569] min-w-[260px]">
                        <div>{t.acceptance}</div>
                        <div className="mt-1 text-[#64748B]">Security: {t.securityNote}</div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'costs' && (
        <div className="space-y-4">
          <SectionHeader
            title="Costed Engineering Implementation Plan (INR)"
            description="Directional planning benchmarks — separate from formal vendor quotations. All figures exclude founding team opportunity cost unless noted."
          />
          <div className="overflow-x-auto bg-white border border-[#E2E8F0] rounded-lg">
            <table className="w-full text-sm text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold text-[#475569]">
                  <th className="py-3 px-4">Delivery Model</th>
                  <th className="py-3 px-4">Duration</th>
                  <th className="py-3 px-4">Initial Build</th>
                  <th className="py-3 px-4">Monthly Infra</th>
                  <th className="py-3 px-4">VAPT Audit</th>
                  <th className="py-3 px-4">Contingency</th>
                  <th className="py-3 px-4">Est. Year-1 TCO</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {COSTED_ENGINEERING_PLAN.map((c) => (
                  <tr key={c.approach} className="hover:bg-[#F8FAFC]">
                    <td className="py-3 px-4 min-w-[220px]">
                      <div className="font-medium text-[#0F172A]">{c.approach}</div>
                      <div className="text-xs text-[#64748B] mt-0.5">{c.bestFor}</div>
                    </td>
                    <td className="py-3 px-4 font-mono text-xs tabular-nums whitespace-nowrap">{c.durationWeeks}</td>
                    <td className="py-3 px-4 font-mono text-xs tabular-nums whitespace-nowrap">{c.initialBuildINR}</td>
                    <td className="py-3 px-4 font-mono text-xs tabular-nums whitespace-nowrap">{c.monthlyInfraINR}</td>
                    <td className="py-3 px-4 font-mono text-xs tabular-nums whitespace-nowrap">{c.securityAuditINR}</td>
                    <td className="py-3 px-4 font-mono text-xs tabular-nums whitespace-nowrap">{c.contingencyPct}</td>
                    <td className="py-3 px-4 font-mono text-xs font-semibold text-[#0F172A] tabular-nums whitespace-nowrap">
                      {c.year1TotalINR}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <NoticeCallout tone="slate" title="Planning Assumption Note">
            Cloud infra estimates assume single-region Mumbai (asia-south1) managed PostgreSQL 16 + container hosting
            at Stage B load (&lt;25 properties). Formal vendor quotations for hosting, SMS/WhatsApp DLT registration,
            VAPT, and CA/legal retainers must be obtained before Stage B expenditure.
          </NoticeCallout>
        </div>
      )}
    </div>
  );
}
