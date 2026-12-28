import { useMemo, useState } from 'react';
import { COMPLIANCE_REGISTER } from '../data/v122Specs';
import { getScreenCoverageSummary, UNIVERSAL_17_STATES } from '../data/screenRegistry';
import {
  CANONICAL_P0_REGISTER,
  EXTERNAL_PREPROD_GATES,
  THREE_AUDITOR_V13_REVIEWS,
  UNANIMOUS_COMPETITOR_SWOT,
  V14_2_DEFECT_REGISTER,
  type CompetitorSwotEntry,
  type SwotEvidenceTag,
  type VerificationStatus,
} from '../data/v13AuditData';
import { runAllV122Tests, type LiveTestResult } from '../domain/testSuite';
import { MetricCell, NoticeCallout, SectionHeader, SubNavTabs } from '../components/ui';

type AuditTab = 'scorecard' | 'critique' | 'round2' | 'swot' | 'compliance' | 'tests';

function statusClass(s: VerificationStatus): string {
  if (s === 'Verified') return 'text-[var(--ao-success-fg)]';
  if (s === 'Implemented, not runtime-verified') return 'text-[var(--ao-petrol)]';
  return 'text-[var(--ao-warn-fg)]';
}

function evidenceTagClass(tag: SwotEvidenceTag): string {
  if (tag === 'Verified fact') return 'bg-[var(--ao-success-bg)] text-[var(--ao-success-fg)] border-[var(--ao-success-border)]';
  if (tag === 'Assumption — validate in Phase 0 pilot') return 'bg-[var(--ao-warn-bg)] text-[var(--ao-warn-fg)] border-[var(--ao-warn-border)]';
  return 'bg-[var(--ao-danger-bg)] text-[var(--ao-danger-fg)] border-[var(--ao-danger-border)]';
}

export function AuditView() {
  const [tab, setTab] = useState<AuditTab>('scorecard');
  const [swotCat, setSwotCat] = useState<'ALL' | CompetitorSwotEntry['category']>('ALL');
  const [testResults, setTestResults] = useState<LiveTestResult[]>(() => runAllV122Tests());
  const [lastRunAt, setLastRunAt] = useState<string>(() => new Date().toLocaleTimeString('en-IN'));

  const handleRerunTests = () => {
    setTestResults(runAllV122Tests());
    setLastRunAt(new Date().toLocaleTimeString('en-IN'));
  };

  const filteredSwot = useMemo(
    () => UNANIMOUS_COMPETITOR_SWOT.filter((s) => swotCat === 'ALL' || s.category === swotCat),
    [swotCat]
  );

  const passedCount = testResults.filter((r) => r.passed).length;
  const failedCount = testResults.length - passedCount;
  const totalMs = testResults.reduce((s, r) => s + r.durationMs, 0).toFixed(2);
  const screenSummary = getScreenCoverageSummary();

  const auditTabs: Array<{ id: AuditTab; label: string }> = [
    { id: 'scorecard', label: 'V14.25 Scorecard' },
    { id: 'critique', label: 'Independent Audit Notes' },
    { id: 'round2', label: `Historical D-01..D-18 (${V14_2_DEFECT_REGISTER.length})` },
    { id: 'swot', label: `Competitor SWOT (${UNANIMOUS_COMPETITOR_SWOT.length})` },
    { id: 'compliance', label: 'Indian Compliance' },
    { id: 'tests', label: `Live Test Runner (${testResults.length})` },
  ];

  return (
    <div>
      <SubNavTabs tabs={auditTabs} active={tab} onChange={setTab} ariaLabel="Audit sections" />

      {tab === 'scorecard' && (
        <div className="space-y-6">
          <SectionHeader
            title="Evidence-Gated Pre-Production Scorecard (V14.27 Wave 0 Foundation — Stage 4C Frozen)"
            description="Core backend frozen; routed product UI & external statutory/launch gates pending (NO-GO for live launch)."
          />
          <NoticeCallout tone="amber" title="v14.26.4-stage4c-frozen (ca253cb): ChatGPT 9.55 / 10 (0 P0 / 0 P1 / 0 P2, 130/130 CI) · v14.25.3.4-stage4b-frozen (312ff4c): ChatGPT 9.62 / 10">
            Full progression: V14.0 <strong>2.67</strong> → V14.1.1 <strong>6.2</strong> → V14.12 <strong>6.43</strong> →
            V14.13 <strong>6.83</strong> → V14.14 <strong>7.57</strong> → V14.15 <strong>7.67</strong> → V14.15.1{' '}
            <strong>8.10</strong> → V14.17.1 <strong>8.00 / 8.50</strong> → V14.18 <strong>8.07</strong> → V14.19{' '}
            <strong>8.20</strong> → V14.20 <strong>8.30</strong> → V14.21.1 <strong>8.33</strong> → V14.22.2{' '}
            <strong>8.40</strong> → <strong>V14.22.3 (c5fa19f): arena.ai 9.50 / 10 (PG16.16)</strong> &amp; ChatGPT{' '}
            <strong>8.47 / 10</strong> → V14.23.1 (<span className="font-mono">a42bc61</span>) ChatGPT{' '}
            <strong>8.67 / 10</strong> (CI <span className="font-mono">51974765741</span>) → V14.23.2 (
            <span className="font-mono">3a708eb</span>) ChatGPT <strong>8.83 / 10</strong> → V14.24.1 (
            <span className="font-mono">0b65747</span>) ChatGPT <strong>8.70 / 10</strong> → V14.24.2 (
            <span className="font-mono">1fcde08</span>): <strong>9.10 / 10</strong> → V14.25 (
            <span className="font-mono">9e300fe</span>): <strong>8.10 / 10</strong> → V14.25.1 (
            <span className="font-mono">7dc5848</span>): <strong>8.75 / 10</strong> → V14.25.2 (
            <span className="font-mono">210509a</span>): <strong>8.95 / 10</strong> → V14.25.3.1 (
            <span className="font-mono">8f6cdb3</span>): <strong>9.23 / 10</strong> → V14.25.3.2 (
            <span className="font-mono">68a7ff8</span>): <strong>9.38 / 10</strong> → V14.25.3.3 (
            <span className="font-mono">437345a</span>): <strong>9.48 / 10</strong> →{' '}
            <strong>v14.25.3.4-stage4b-frozen (312ff4c): ChatGPT 9.62 / 10 (Systems 9.65 · CFO 9.55 · Ops 9.65 · 0 P0 / 0 P1 / 0 P2 · 124/124 CI)</strong>{' '}
            → <strong>V14.26 (5df2f6a): ChatGPT 5.50 / 10 — Stage 4C-1: HOLD (126/126 CI, 1 P0 / 7 P1)</strong>{' '}
            → <strong>V14.26.1 (fb48e70): ChatGPT 6.40 / 10 — Stage 4C-2: HOLD (128/128 CI, 1 P0 / 5 P1)</strong>{' '}
            → <strong>V14.26.2 (abb9fb0): ChatGPT 7.10 / 10 — Stage 4C-3: HOLD (129/129 CI)</strong>{' '}
            → <strong>V14.26.3 (2f7f724): ChatGPT 8.10 / 10 — Stage 4C: HOLD (130/130 CI, 0 P0 / 3 P1 / 0 P2)</strong>{' '}
            → <strong>v14.26.4-stage4c-frozen (ca253cb): ChatGPT 9.55 / 10 (0 P0 / 0 P1 / 0 P2, 130/130 CI)</strong>.{' '}
            <strong>V14.27 Wave 0 Product Coverage:</strong> {screenSummary.total} canonical screens (W0–W6) ·{' '}
            <strong>{screenSummary.byStatus.API_READY} API_READY</strong> ·{' '}
            <strong>{screenSummary.byStatus.SPEC_TAB_PREVIEW} SPEC_TAB_PREVIEW</strong> ·{' '}
            <strong>{screenSummary.byStatus.WIREFRAME_SPEC} WIREFRAME_SPEC</strong> ·{' '}
            <strong>{screenSummary.byStatus.MISSING} MISSING</strong> · {UNIVERSAL_17_STATES.length} universal UX states.{' '}
            In-browser pure-domain checks passing: <strong>{passedCount}/{testResults.length}</strong>; open external
            gates: <strong>{EXTERNAL_PREPROD_GATES.length} PENDING</strong>.
          </NoticeCallout>

          <section className="space-y-3">
            <h3 className="text-base font-semibold text-[var(--ao-ink)]">Canonical P0 Register (P0-01..P0-10) — Exact Honest Status</h3>
            <div className="overflow-x-auto bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] font-semibold text-[var(--ao-muted)]">
                    <th className="py-3 px-4">ID</th>
                    <th className="py-3 px-4">P0 Remediation Item</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">File(s)</th>
                    <th className="py-3 px-4">Evidence / Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--ao-border)]">
                  {CANONICAL_P0_REGISTER.map((item) => (
                    <tr key={item.id} className="hover:bg-[var(--ao-tonal-soft)]">
                      <td className="py-3 px-4 font-mono font-semibold text-[var(--ao-ink)] whitespace-nowrap">{item.id}</td>
                      <td className="py-3 px-4 font-medium text-[var(--ao-ink)] min-w-[230px]">{item.p0Item}</td>
                      <td className={`py-3 px-4 font-mono font-semibold whitespace-nowrap ${statusClass(item.status)}`}>
                        {item.status}
                      </td>
                      <td className="py-3 px-4 font-mono text-[var(--ao-muted)] whitespace-nowrap">{item.fileRef}</td>
                      <td className="py-3 px-4 text-[var(--ao-muted)] min-w-[260px]">{item.notes}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="space-y-3">
            <h3 className="text-base font-semibold text-[var(--ao-ink)]">External Pre-Production Gates (All Pending)</h3>
            <div className="overflow-x-auto bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] font-semibold text-[var(--ao-muted)]">
                    <th className="py-3 px-4">Gate</th>
                    <th className="py-3 px-4">Area</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Why Unverified Here</th>
                    <th className="py-3 px-4">Evidence Required to Pass</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--ao-border)]">
                  {EXTERNAL_PREPROD_GATES.map((g) => (
                    <tr key={g.id} className="hover:bg-[var(--ao-tonal-soft)]">
                      <td className="py-3 px-4 font-medium text-[var(--ao-ink)] min-w-[200px]">
                        <div className="font-mono text-[10px] text-[var(--ao-muted)]">{g.id}</div>
                        {g.gate}
                      </td>
                      <td className="py-3 px-4 font-mono text-[var(--ao-muted)] whitespace-nowrap">{g.area}</td>
                      <td className={`py-3 px-4 font-mono font-semibold whitespace-nowrap ${statusClass(g.status)}`}>
                        {g.status}
                      </td>
                      <td className="py-3 px-4 text-[var(--ao-muted)] min-w-[220px]">{g.blockerReason}</td>
                      <td className="py-3 px-4 text-[var(--ao-ink-soft)] min-w-[250px]">{g.requiredEvidenceToPass}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {tab === 'critique' && (
        <div className="space-y-6">
          <SectionHeader
            title="Independent Audit Findings &amp; V14.27 (Wave 0) Engineering Response"
            description="Historical executed baseline failures and progressive engineering remediations through V14.27 (v14.26.4-stage4c-frozen ca253cb: ChatGPT 9.55/10 0 P0/0 P1/0 P2 130/130 CI; v14.25.3.4-stage4b-frozen 312ff4c: ChatGPT 9.62/10 0 P0/0 P1/0 P2; V14.22.3 (c5fa19f): arena.ai PG16.16 9.50 / 10 (0 P0 / 0 P1 / 0 P2); core backend frozen, routed product UI & external gates pending)."
          />
          <div className="space-y-5">
            {THREE_AUDITOR_V13_REVIEWS.map((aud) => (
              <article key={aud.id} className="bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg p-6">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-[var(--ao-border)]">
                  <div>
                    <div className="font-mono text-xs text-[var(--ao-muted)]">{aud.id}</div>
                    <h3 className="text-lg font-semibold text-[var(--ao-ink)]">{aud.auditor}</h3>
                  </div>
                  <div className="text-left sm:text-right shrink-0">
                    <div className="font-mono text-sm font-bold text-[var(--ao-warn-fg)]">{aud.scoreAfter}</div>
                    <div className="text-xs text-[var(--ao-danger-fg)] font-mono">{aud.scoreBefore}</div>
                  </div>
                </div>
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 pt-5 text-sm">
                  <div>
                    <h4 className="font-semibold text-[var(--ao-danger-fg)] mb-3">Verified Executed Failures</h4>
                    <div className="space-y-3">
                      {aud.brutalDrawbacksInImportedRepo.map((d, i) => (
                        <div key={i} className="p-3 bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] rounded-md">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-[var(--ao-ink)] text-xs">{d.title}</span>
                            <span className="font-mono text-[10px] font-bold text-[var(--ao-danger-fg)] shrink-0">
                              {d.severity}
                            </span>
                          </div>
                          <p className="mt-1 text-xs text-[var(--ao-muted)]">{d.evidence}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                  <div>
                    <h4 className="font-semibold text-[var(--ao-ink)] mb-3">V14.2 Remediations Applied</h4>
                    <ul className="space-y-2 text-xs text-[var(--ao-ink-soft)] list-disc pl-4">
                      {aud.v13ArchitecturalFixes.map((f, i) => (
                        <li key={i}>{f}</li>
                      ))}
                    </ul>
                    <div className="mt-4 p-3 bg-[var(--ao-tonal-soft)] border border-[var(--ao-border-strong)] rounded-md text-xs text-[var(--ao-ink-soft)]">
                      <strong>Verification Boundary:</strong> {aud.verificationProof}
                    </div>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </div>
      )}

      {tab === 'round2' && (
        <div className="space-y-4">
          <SectionHeader
            title="Historical V14.1.1 → V14.2 Defect Closure Register (D-01..D-18)"
            description="Historical archive of the 18 defects flagged during the executed 3-auditor verification of commit 5b24d16. See Scorecard tab for v14.26.4-stage4c-frozen (ca253cb: ChatGPT 9.55/10 0 P0/0 P1/0 P2 130/130 CI), v14.25.3.4-stage4b-frozen (312ff4c: ChatGPT 9.62/10 0 P0/0 P1/0 P2), V14.22.3 (c5fa19f: arena.ai PG16.16 9.50/10 0 P0/0 P1/0 P2), and V14.27 Wave 0 screen coverage."
          />
          <div className="overflow-x-auto bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] font-semibold text-[var(--ao-muted)]">
                  <th className="py-3 px-4">ID</th>
                  <th className="py-3 px-4">Sev</th>
                  <th className="py-3 px-4">Defect</th>
                  <th className="py-3 px-4">V14.2 Fix</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">File</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--ao-border)]">
                {V14_2_DEFECT_REGISTER.map((r) => (
                  <tr key={r.id} className="hover:bg-[var(--ao-tonal-soft)]">
                    <td className="py-3 px-4 font-mono font-semibold text-[var(--ao-ink)] whitespace-nowrap">{r.id}</td>
                    <td className="py-3 px-4 font-mono font-semibold text-[var(--ao-danger-fg)] whitespace-nowrap">{r.severity}</td>
                    <td className="py-3 px-4 text-[var(--ao-muted)] min-w-[210px]">{r.defectSummary}</td>
                    <td className="py-3 px-4 text-[var(--ao-ink)] min-w-[230px]">{r.v142Fix}</td>
                    <td className={`py-3 px-4 font-mono font-semibold whitespace-nowrap ${statusClass(r.status)}`}>{r.status}</td>
                    <td className="py-3 px-4 font-mono text-[var(--ao-muted)] whitespace-nowrap">{r.fileRef}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'swot' && (
        <div className="space-y-6">
          <SectionHeader
            title="Competitor SWOT Matrix (12 Categories)"
            description="Covers spreadsheets/WhatsApp, accounting ERPs, payroll/HR, PMS, BEO CRMs, AP suites, QR guard apps, on-roll payroll, gig apps, local agencies, and global VMS."
          />
          <div className="flex flex-wrap gap-2">
            {(
              [
                'ALL',
                'Incumbent Software (MISSED in V12.2.1!)',
                'Hospitality / AP Suite (ADDED in V14.0!)',
                'Gig Staffing App',
                'Local/Enterprise Agency',
                'Global Benchmark',
              ] as const
            ).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSwotCat(cat)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md border whitespace-nowrap transition-colors ${
                  swotCat === cat
                    ? 'bg-[var(--ao-ink)] text-white border-[var(--ao-ink)]'
                    : 'bg-[var(--ao-surface)] text-[var(--ao-muted)] border-[var(--ao-border-strong)] hover:bg-[var(--ao-tonal-soft)]'
                }`}
              >
                {cat === 'ALL' ? `All Competitors (${UNANIMOUS_COMPETITOR_SWOT.length})` : cat}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-1 gap-4">
            {filteredSwot.map((row) => (
              <div key={row.competitor} className="bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg p-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-[var(--ao-border)]">
                  <div>
                    <h3 className="text-base font-semibold text-[var(--ao-ink)]">{row.competitor}</h3>
                    <div className="text-xs text-[var(--ao-muted)] font-mono mt-0.5">{row.category}</div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <span className={`px-2 py-0.5 rounded border text-[11px] font-medium whitespace-nowrap ${evidenceTagClass(row.evidenceTag)}`}>
                      {row.evidenceTag}
                    </span>
                    <span
                      className={`font-mono text-xs font-semibold whitespace-nowrap ${
                        row.threatLevel === 'HIGH'
                          ? 'text-[var(--ao-danger-fg)]'
                          : row.threatLevel === 'MEDIUM'
                          ? 'text-[var(--ao-warn-fg)]'
                          : 'text-[var(--ao-success-fg)]'
                      }`}
                    >
                      THREAT: {row.threatLevel}
                    </span>
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 py-4 text-xs">
                  <div>
                    <div className="font-semibold text-[var(--ao-success-fg)] mb-1">Strengths</div>
                    <p className="text-[var(--ao-ink-soft)]">{row.strengths}</p>
                  </div>
                  <div>
                    <div className="font-semibold text-[var(--ao-danger-fg)] mb-1">Weaknesses</div>
                    <p className="text-[var(--ao-ink-soft)]">{row.weaknesses}</p>
                  </div>
                  <div>
                    <div className="font-semibold text-[var(--ao-petrol)] mb-1">Opportunities</div>
                    <p className="text-[var(--ao-ink-soft)]">{row.opportunities}</p>
                  </div>
                  <div>
                    <div className="font-semibold text-[var(--ao-warn-fg)] mb-1">Threats</div>
                    <p className="text-[var(--ao-ink-soft)]">{row.threats}</p>
                  </div>
                </div>
                <div className="p-3 bg-[var(--ao-petrol-tint)] border border-[var(--ao-petrol-border)] rounded-md text-xs text-[var(--ao-petrol)]">
                  <strong>Counterplay Hypothesis:</strong> {row.v13WinningCounterplay}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'compliance' && (
        <div className="space-y-4">
          <SectionHeader
            title="Indian Regulatory &amp; Professional-Review Register"
            description="No legal or CA sign-off has been obtained yet. Statutory items require written counsel review before live billing."
          />
          <div className="overflow-x-auto bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg">
            <table className="w-full text-sm text-left border-collapse">
              <thead>
                <tr className="border-b border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] text-xs font-semibold text-[var(--ao-muted)]">
                  <th className="py-3 px-4">Domain / Authority</th>
                  <th className="py-3 px-4">Requirement Summary</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Trigger / Deadline</th>
                  <th className="py-3 px-4">Owner</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--ao-border)]">
                {COMPLIANCE_REGISTER.map((row) => (
                  <tr key={row.domain} className="hover:bg-[var(--ao-tonal-soft)]">
                    <td className="py-3 px-4 align-top min-w-[180px]">
                      <div className="font-medium text-[var(--ao-ink)]">{row.domain}</div>
                      <div className="text-xs text-[var(--ao-muted)] font-mono mt-0.5">{row.authority}</div>
                    </td>
                    <td className="py-3 px-4 text-[var(--ao-ink-soft)] align-top min-w-[280px]">{row.requirement}</td>
                    <td className="py-3 px-4 align-top whitespace-nowrap">
                      <span
                        className={`font-mono text-xs font-semibold ${
                          row.status === 'STATUTORY_VERIFIED' ? 'text-[var(--ao-success-fg)]' : 'text-[var(--ao-warn-fg)]'
                        }`}
                      >
                        {row.status === 'STATUTORY_VERIFIED' ? 'STATUTORY REFERENCE' : 'PENDING COUNSEL'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-xs text-[var(--ao-muted)] align-top min-w-[180px]">{row.deadlineOrTrigger}</td>
                    <td className="py-3 px-4 text-xs text-[var(--ao-ink)] align-top whitespace-nowrap">{row.owner}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'tests' && (
        <div className="space-y-6">
          <SectionHeader
            title={`Live Executable Pure-Domain Test Suite (${testResults.length} Assertions)`}
            description="Executes pure domain logic inside the browser (CI separately verifies live PostgreSQL 16.16 and server.test.ts API routes)."
            action={
              <button
                type="button"
                onClick={handleRerunTests}
                className="px-4 py-2 text-sm font-medium text-white bg-[var(--ao-petrol)] rounded-md hover:bg-[var(--ao-petrol-dark)] transition-colors whitespace-nowrap"
              >
                Re-Run All {testResults.length} Tests
              </button>
            }
          />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <MetricCell
              label="Tests Passed"
              value={`${passedCount} / ${testResults.length}`}
              tone={failedCount === 0 ? 'positive' : 'danger'}
            />
            <MetricCell
              label="Tests Failed"
              value={String(failedCount)}
              tone={failedCount === 0 ? 'positive' : 'danger'}
            />
            <MetricCell label="Total Execution Time" value={`${totalMs} ms`} subtext={`Last run at ${lastRunAt}`} />
          </div>
          <div className="overflow-x-auto bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg">
            <table className="w-full text-sm text-left border-collapse">
              <thead>
                <tr className="border-b border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] text-xs font-semibold text-[var(--ao-muted)]">
                  <th className="py-3 px-4">Test ID</th>
                  <th className="py-3 px-4">Category</th>
                  <th className="py-3 px-4">Assertion</th>
                  <th className="py-3 px-4 text-right">Time</th>
                  <th className="py-3 px-4">Result</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--ao-border)]">
                {testResults.map((r) => (
                  <tr key={r.id} className="hover:bg-[var(--ao-tonal-soft)]">
                    <td className="py-2.5 px-4 font-mono text-xs text-[var(--ao-muted)] whitespace-nowrap">{r.id}</td>
                    <td className="py-2.5 px-4 text-xs text-[var(--ao-muted)] whitespace-nowrap">{r.category}</td>
                    <td className="py-2.5 px-4 text-[var(--ao-ink)]">
                      {r.name}
                      {r.error ? <div className="text-xs text-[var(--ao-danger-fg)] mt-0.5 font-mono">{r.error}</div> : null}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono text-xs tabular-nums text-[var(--ao-muted)] whitespace-nowrap">
                      {r.durationMs} ms
                    </td>
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      <span
                        className={`font-mono text-xs font-semibold ${r.passed ? 'text-[var(--ao-success-fg)]' : 'text-[var(--ao-danger-fg)]'}`}
                      >
                        {r.passed ? 'PASS' : 'FAIL'}
                      </span>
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
