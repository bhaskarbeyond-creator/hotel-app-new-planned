/**
 * AtithiOps V14.60 — Wave I Disputes, 55/45 Recovery Split, Arbitration SLA & Worker Appeals Panel
 * (Lazy-Loaded, Live-First PG16)
 *
 * Honesty contract:
 *   - Strictly `previewData: null` — zero synthetic records displayed as live.
 *   - Displays `LIVE PG16` badge strictly when the active tab's live query succeeds (`status === 'live'`).
 *   - Displays `—` (never `0`) while not in live PG16 state.
 *   - Hash-only evidence metadata (`evidenceSha256`); no binary file upload or storage.
 *   - ₹0 worker fee forever (`workerPaise: 0`, `workerFeeDeductionPaise: 0`).
 */
import { useFeatureText } from '../i18n/useFeatureText';
import React, { useEffect, useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { Clock, History, Plus, Scale, ShieldCheck } from 'lucide-react';
import { DataTableShell } from './DataTableShell';
import {
  Button,
  MakerCheckerDiffCard,
  MaskedIdentifierChip,
  StatusPill,
  SurfaceCard,
  type StatusPillTone,
} from '../ui';
import { usePilotOpsResource } from '../hooks/usePilotOpsResource';
import type { ClientSessionUser } from '../domain/productApiClient';
import {
  APPEAL_KINDS,
  APPEAL_STATUSES,
  DISPUTES_LIVE_BADGE,
  DISPUTES_OFFLINE_BADGE,
  DISPUTE_KINDS,
  DISPUTE_STATUSES,
  createDisputeCase,
  createWorkerAppeal,
  disputeCasePageSchema,
  disputeEventsListSchema,
  disputeSplitResponseSchema,
  fetchDisputeCases,
  fetchDisputeEvents,
  fetchDisputeSplit,
  fetchWorkerAppeals,
  formatInrFromPaise,
  patchDisputeCase,
  patchWorkerAppeal,
  workerAppealPageSchema,
  type AppealKind,
  type AppealStatus,
  type DisputeCase,
  type DisputeEvent,
  type DisputeKind,
  type DisputeSplitResponse,
  type DisputeStatus,
  type WorkerAppeal,
} from '../domain/waveIClient';
import type { KeysetPage } from '../domain/waveCClient';
import { rupeesToPaiseRounded } from '../domain/decimalShift';

export interface DisputesOpsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
}

type DisputesTab = 'cases' | 'split' | 'appeals';

const CASE_STATUS_TONES: Record<DisputeStatus, StatusPillTone> = {
  OPEN: 'petrol',
  UNDER_REVIEW: 'warn',
  ARBITRATION: 'danger',
  CLOSED: 'neutral',
};

const APPEAL_STATUS_TONES: Record<AppealStatus, StatusPillTone> = {
  SUBMITTED: 'petrol',
  UNDER_REVIEW: 'warn',
  UPHELD: 'success',
  DISMISSED: 'neutral',
};

const FIELD_CLASS =
  'ao-focus w-full min-h-11 px-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] text-xs text-[var(--ao-ink)]';

const TEXTAREA_CLASS =
  'ao-focus w-full px-3 py-2 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] text-xs text-[var(--ao-ink)]';

export function DisputesOpsPanel({ authToken, authUser }: DisputesOpsPanelProps) {
  const ft = useFeatureText();
  const role = authUser?.role ?? null;
  const isWorker = role === 'WORKER';
  const isAdmin = role === 'ADMIN';
  const canAccessCases = role !== null && !isWorker;
  const canAccessAppeals = role === 'WORKER' || role === 'ADMIN';

  const [activeTab, setActiveTab] = useState<DisputesTab>(isWorker ? 'appeals' : 'cases');
  useEffect(() => {
    if (isWorker && activeTab !== 'appeals') {
      setActiveTab('appeals');
    } else if ((role === 'BUYER' || role === 'AGENCY') && activeTab === 'appeals') {
      setActiveTab('cases');
    }
  }, [isWorker, role, activeTab]);

  // Cases list state
  const [caseSortKey, setCaseSortKey] = useState<string>('createdAt');
  const [caseSortDir, setCaseSortDir] = useState<'asc' | 'desc'>('desc');
  const [caseStatusFilter, setCaseStatusFilter] = useState<string>('');
  const [caseCursor, setCaseCursor] = useState<string | null>(null);
  const [selectedCaseId, setSelectedCaseId] = useState<string>('');

  // Create case form state
  const [newKind, setNewKind] = useState<DisputeKind>('SHORTFALL');
  const [newClaimedInr, setNewClaimedInr] = useState<string>('1000');
  const [newEvidenceSha, setNewEvidenceSha] = useState<string>('');
  const [newSummary, setNewSummary] = useState<string>('');

  // Update case form state
  const [patchStatus, setPatchStatus] = useState<DisputeStatus>('UNDER_REVIEW');
  const [patchEvidenceSha, setPatchEvidenceSha] = useState<string>('');
  const [patchNote, setPatchNote] = useState<string>('');

  // Appeals list & form state
  const [appealSortKey, setAppealSortKey] = useState<string>('createdAt');
  const [appealSortDir, setAppealSortDir] = useState<'asc' | 'desc'>('desc');
  const [appealStatusFilter, setAppealStatusFilter] = useState<string>('');
  const [appealCursor, setAppealCursor] = useState<string | null>(null);
  const [newAppealKind, setNewAppealKind] = useState<AppealKind>('PUNCTUALITY');
  const [newAppealReason, setNewAppealReason] = useState<string>('');
  const [resolutionNotes, setResolutionNotes] = useState<Record<string, string>>({});

  // Feedback
  const [busy, setBusy] = useState(false);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);

  const casesRes = usePilotOpsResource<KeysetPage<DisputeCase>>({
    authToken,
    enabled: Boolean(authToken && canAccessCases),
    resourceKey: `disputes-cases|${caseSortKey}|${caseSortDir}|${caseStatusFilter}|${caseCursor ?? ''}`,
    loader: (token) =>
      fetchDisputeCases(token, {
        sort: caseSortKey,
        dir: caseSortDir,
        limit: 20,
        cursor: caseCursor,
        status: (caseStatusFilter || undefined) as DisputeStatus | undefined,
      }),
    schema: disputeCasePageSchema,
    previewData: null,
  });

  const cases: DisputeCase[] =
    casesRes.status === 'live' && casesRes.data ? casesRes.data.items : [];

  useEffect(() => {
    if (cases.length === 0) {
      setSelectedCaseId('');
      return;
    }
    if (!cases.some((c) => c.id === selectedCaseId)) {
      setSelectedCaseId(cases[0].id);
    }
  }, [cases, selectedCaseId]);

  const selectedCase = useMemo(
    () => cases.find((c) => c.id === selectedCaseId) ?? null,
    [cases, selectedCaseId]
  );

  const eventsRes = usePilotOpsResource<{ items: DisputeEvent[] }>({
    authToken,
    enabled: Boolean(authToken && canAccessCases && selectedCaseId && activeTab === 'cases'),
    resourceKey: `dispute-events|${selectedCaseId}`,
    loader: (token) => fetchDisputeEvents(token, selectedCaseId),
    schema: disputeEventsListSchema,
    previewData: null,
  });

  const splitRes = usePilotOpsResource<DisputeSplitResponse>({
    authToken,
    enabled: Boolean(authToken && canAccessCases && selectedCaseId && activeTab === 'split'),
    resourceKey: `dispute-split|${selectedCaseId}`,
    loader: (token) => fetchDisputeSplit(token, selectedCaseId),
    schema: disputeSplitResponseSchema,
    previewData: null,
  });

  const appealsRes = usePilotOpsResource<KeysetPage<WorkerAppeal>>({
    authToken,
    enabled: Boolean(authToken && canAccessAppeals && activeTab === 'appeals'),
    resourceKey: `worker-appeals|${appealSortKey}|${appealSortDir}|${appealStatusFilter}|${appealCursor ?? ''}`,
    loader: (token) =>
      fetchWorkerAppeals(token, {
        sort: appealSortKey,
        dir: appealSortDir,
        limit: 20,
        cursor: appealCursor,
        status: (appealStatusFilter || undefined) as AppealStatus | undefined,
      }),
    schema: workerAppealPageSchema,
    previewData: null,
  });

  const appeals: WorkerAppeal[] =
    appealsRes.status === 'live' && appealsRes.data ? appealsRes.data.items : [];

  // Honest badge strictly reflects whether the active tab's live PG16 query succeeded
  const activeTabIsLive =
    activeTab === 'cases'
      ? casesRes.status === 'live'
      : activeTab === 'split'
        ? splitRes.status === 'live' || (casesRes.status === 'live' && !selectedCaseId)
        : appealsRes.status === 'live';

  const handleCreateCase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken) return;
    setActionErr(null);
    setActionMsg(null);
    const parsedInr = Number(newClaimedInr);
    if (!Number.isFinite(parsedInr) || parsedInr < 0 || parsedInr > 1_000_000) {
      setActionErr('Claimed amount must be between ₹0 and ₹10,00,000.');
      return;
    }
    const shaTrim = newEvidenceSha.trim();
    if (shaTrim && !/^[0-9a-f]{64}$/.test(shaTrim)) {
      setActionErr('Evidence SHA-256 must be exactly 64 lowercase hex characters.');
      return;
    }
    setBusy(true);
    try {
      const res = await createDisputeCase(authToken, {
        disputeKind: newKind,
        claimedPaise: rupeesToPaiseRounded(parsedInr),
        workerFeeDeductionPaise: 0,
        evidenceSha256: shaTrim || null,
        summary: newSummary.trim(),
      });
      if (!res.ok) {
        setActionErr(`${res.code}: ${res.error}`);
        return;
      }
      setNewSummary('');
      setNewEvidenceSha('');
      setSelectedCaseId(res.data.id);
      setCaseCursor(null);
      setActionMsg(`Opened dispute case (72h SLA due ${res.data.slaDueAt.slice(0, 16).replace('T', ' ')}).`);
      casesRes.reload();
    } finally {
      setBusy(false);
    }
  };

  const handlePatchCase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken || !selectedCase) return;
    setActionErr(null);
    setActionMsg(null);
    const shaTrim = patchEvidenceSha.trim();
    if (shaTrim && !/^[0-9a-f]{64}$/.test(shaTrim)) {
      setActionErr('Evidence SHA-256 must be exactly 64 lowercase hex characters.');
      return;
    }
    setBusy(true);
    try {
      const res = await patchDisputeCase(authToken, selectedCase.id, {
        rowVersion: selectedCase.rowVersion,
        status: patchStatus,
        ...(shaTrim ? { evidenceSha256: shaTrim } : {}),
        ...(patchNote.trim() ? { note: patchNote.trim() } : {}),
      });
      if (!res.ok) {
        setActionErr(`${res.code}: ${res.error}`);
        return;
      }
      setPatchEvidenceSha('');
      setPatchNote('');
      setActionMsg(`Updated dispute to ${res.data.status} (v${res.data.rowVersion}).`);
      casesRes.reload();
      eventsRes.reload();
      splitRes.reload();
    } finally {
      setBusy(false);
    }
  };

  const handleToggleDisqualified = async (nextVal: boolean) => {
    if (!authToken || !selectedCase || !isAdmin) return;
    setActionErr(null);
    setActionMsg(null);
    setBusy(true);
    try {
      const res = await patchDisputeCase(authToken, selectedCase.id, {
        rowVersion: selectedCase.rowVersion,
        disqualifiedZeroFee: nextVal,
        note: nextVal
          ? 'Marked disqualified under zero-fee protection check'
          : 'Cleared zero-fee disqualifier flag',
      });
      if (!res.ok) {
        setActionErr(`${res.code}: ${res.error}`);
        return;
      }
      setActionMsg(`Zero-fee disqualifier set to ${nextVal ? 'YES' : 'NO'} (v${res.data.rowVersion}).`);
      casesRes.reload();
      splitRes.reload();
    } finally {
      setBusy(false);
    }
  };

  const handleCreateAppeal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken) return;
    setActionErr(null);
    setActionMsg(null);
    setBusy(true);
    try {
      const res = await createWorkerAppeal(authToken, {
        appealKind: newAppealKind,
        reason: newAppealReason.trim(),
      });
      if (!res.ok) {
        setActionErr(`${res.code}: ${res.error}`);
        return;
      }
      setNewAppealReason('');
      setAppealCursor(null);
      setActionMsg(`Submitted ${res.data.appealKind} fairness appeal.`);
      appealsRes.reload();
    } finally {
      setBusy(false);
    }
  };

  const handleResolveAppeal = async (
    appeal: WorkerAppeal,
    nextStatus: 'UNDER_REVIEW' | 'UPHELD' | 'DISMISSED'
  ) => {
    if (!authToken || !isAdmin) return;
    setActionErr(null);
    setActionMsg(null);
    setBusy(true);
    try {
      const note = resolutionNotes[appeal.id]?.trim();
      const res = await patchWorkerAppeal(authToken, appeal.id, {
        rowVersion: appeal.rowVersion,
        status: nextStatus,
        ...(note ? { resolutionNote: note } : {}),
      });
      if (!res.ok) {
        setActionErr(`${res.code}: ${res.error}`);
        return;
      }
      setActionMsg(`Appeal updated to ${res.data.status} (v${res.data.rowVersion}).`);
      appealsRes.reload();
    } finally {
      setBusy(false);
    }
  };

  const caseColumns: ColumnDef<DisputeCase, unknown>[] = useMemo(
    () => [
      {
        id: 'summary',
        header: ft("disputesOps.caseSummary", "Case Summary"),
        enableSorting: false,
        cell: ({ row }) => (
          <div className="min-w-[180px]">
            <p className="text-xs font-medium text-[var(--ao-ink)]">{row.original.summary}</p>
            <p className="text-[11px] font-mono text-[var(--ao-muted)] tabular-nums">
              {row.original.disputeKind} · v{row.original.rowVersion}
              {row.original.evidenceSha256 ? ' · SHA-256 attached' : ''}
            </p>
          </div>
        ),
      },
      {
        id: 'status',
        header: ft("disputesOps.status", "Status"),
        enableSorting: true,
        cell: ({ row }) => (
          <StatusPill tone={CASE_STATUS_TONES[row.original.status]} label={row.original.status} mono />
        ),
      },
      {
        id: 'claimedPaise',
        header: ft("disputesOps.claimed0WorkerFee", "Claimed (₹0 Worker Fee)"),
        enableSorting: false,
        cell: ({ row }) => (
          <div className="text-xs font-mono text-[var(--ao-ink)] tabular-nums">
            <p>{formatInrFromPaise(row.original.claimedPaise)}</p>
            <p className="text-[11px] text-[var(--ao-success-fg)]">{ft("disputesOps.workerFee000", "Worker fee: ₹0.00")}</p>
          </div>
        ),
      },
      {
        id: 'slaDueAt',
        header: ft("disputesOps.slaDue", "SLA Due"),
        enableSorting: true,
        cell: ({ row }) => (
          <span className="text-[11px] font-mono text-[var(--ao-ink-soft)] tabular-nums">
            {row.original.slaDueAt.slice(0, 16).replace('T', ' ')}
          </span>
        ),
      },
      {
        id: 'select',
        header: ft("disputesOps.inspect", "Inspect"),
        enableSorting: false,
        cell: ({ row }) => (
          <Button
            type="button"
            variant={selectedCaseId === row.original.id ? 'primary' : 'secondary'}
            onClick={() => setSelectedCaseId(row.original.id)}
            className="text-xs px-3"
          >
            {selectedCaseId === row.original.id ? ft("disputesOps.selected", "Selected") : ft("disputesOps.select", "Select")}
          </Button>
        ),
      },
    ],
    [ft, selectedCaseId]
  );

  const appealColumns: ColumnDef<WorkerAppeal, unknown>[] = useMemo(
    () => [
      {
        id: 'reason',
        header: ft("disputesOps.appealReason", "Appeal Reason"),
        enableSorting: false,
        cell: ({ row }) => (
          <div className="min-w-[180px]">
            <p className="text-xs font-medium text-[var(--ao-ink)]">{row.original.reason}</p>
            <p className="text-[11px] font-mono text-[var(--ao-muted)] tabular-nums">
              {row.original.appealKind} · v{row.original.rowVersion}
            </p>
          </div>
        ),
      },
      {
        id: 'status',
        header: ft("disputesOps.status", "Status"),
        enableSorting: true,
        cell: ({ row }) => (
          <StatusPill tone={APPEAL_STATUS_TONES[row.original.status]} label={row.original.status} mono />
        ),
      },
      {
        id: 'resolutionNote',
        header: ft("disputesOps.resolutionNote", "Resolution Note"),
        enableSorting: false,
        cell: ({ row }) => (
          <span className="text-xs text-[var(--ao-ink-soft)]">
            {row.original.resolutionNote ?? '—'}
          </span>
        ),
      },
      ...(isAdmin
        ? [
            {
              id: 'actions',
              header: ft("disputesOps.adminReview", "Admin Review"),
              enableSorting: false,
              cell: ({ row }: { row: { original: WorkerAppeal } }) => {
                const a = row.original;
                const terminal = a.status === 'UPHELD' || a.status === 'DISMISSED';
                if (terminal) {
                  return <span className="text-[11px] font-mono text-[var(--ao-muted)]">{ft("disputesOps.terminal", "Terminal")}</span>;
                }
                return (
                  <div className="flex flex-col gap-1.5 min-w-[220px]">
                    <input
                      type="text"
                      maxLength={300}
                      placeholder={ft("disputesOps.optionalResolutionNote", "Optional resolution note")}
                      value={resolutionNotes[a.id] ?? ''}
                      onChange={(e) =>
                        setResolutionNotes((prev) => ({ ...prev, [a.id]: e.target.value }))
                      }
                      className="ao-focus min-h-11 px-2 text-xs border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                    />
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleResolveAppeal(a, 'UPHELD')}
                        className="ao-focus min-h-11 px-2.5 text-xs font-medium rounded-[var(--ao-radius-md)] border border-[var(--ao-success-border)] bg-[var(--ao-success-bg)] text-[var(--ao-success-fg)] hover:opacity-95 disabled:opacity-50"
                      >
                        {ft("disputesOps.uphold", "Uphold")}
                      </button>
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={busy}
                        onClick={() => void handleResolveAppeal(a, 'DISMISSED')}
                        className="text-xs px-2.5"
                      >
                        {ft("disputesOps.dismiss", "Dismiss")}
                      </Button>
                    </div>
                  </div>
                );
              },
            } satisfies ColumnDef<WorkerAppeal, unknown>,
          ]
        : []),
    ],
    [ft, isAdmin, busy, resolutionNotes]
  );

  const allowedCaseStatusesForRole: readonly DisputeStatus[] = isAdmin
    ? DISPUTE_STATUSES
    : ['OPEN', 'UNDER_REVIEW'];

  return (
    <section
      data-testid="disputes-ops-panel"
      aria-label={ft("disputesOps.disputes5545RecoverySplitAndWorkerAppeals", "Disputes, 55/45 Recovery Split and Worker Appeals")}
      className="min-w-0 max-w-full [overflow-wrap:anywhere] space-y-5"
    >
      <SurfaceCard elevation={1} padding="md" className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="space-y-1">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ao-muted)]">
              {ft("disputesOps.trustGovernanceArbitrationTriageQueue", "Trust & Governance · Arbitration Triage Queue")}
            </span>
            <div className="flex items-center gap-2">
              <Scale className="w-5 h-5 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
              <h2 className="font-display text-xl font-semibold tracking-tight text-[var(--ao-ink)]">
                {ft("disputesOps.disputes5545RecoverySplitWorkerAppeals", "Disputes, 55/45 Recovery Split & Worker Appeals")}
              </h2>
            </div>
            <p className="text-xs text-[var(--ao-ink-soft)]">
              72-hour arbitration SLA, hash-only SHA-256 evidence metadata (no binary uploads),
              permanent ₹0 worker fee lock, and append-only audit timelines.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <StatusPill tone="petrol" label={ft("disputesOps.72hArbitrationSla", "72h Arbitration SLA")} mono />
            <span data-testid="disputes-source-badge" className="inline-flex w-fit">
              <StatusPill
                tone={activeTabIsLive ? 'success' : 'warn'}
                label={activeTabIsLive ? DISPUTES_LIVE_BADGE : DISPUTES_OFFLINE_BADGE}
                mono
              />
            </span>
          </div>
        </div>

        <div
          role="tablist"
          aria-label={ft("disputesOps.disputesSections", "Disputes sections")}
          className="flex flex-wrap gap-2 border-b border-[var(--ao-border)] pb-3"
        >
          {canAccessCases && (
            <>
              <button
                role="tab"
                type="button"
                aria-selected={activeTab === 'cases'}
                onClick={() => setActiveTab('cases')}
                className={`ao-focus min-h-11 min-w-11 max-w-full whitespace-normal px-3 text-xs font-medium rounded-[var(--ao-radius-md)] border transition-colors ${
                  activeTab === 'cases'
                    ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                    : 'bg-[var(--ao-surface)] text-[var(--ao-ink-soft)] border-[var(--ao-border-control)] hover:bg-[var(--ao-hover-tint)]'
                }`}
              >
                {ft("disputesOps.disputeCasesSla", "Dispute Cases & SLA")}
              </button>
              <button
                role="tab"
                type="button"
                aria-selected={activeTab === 'split'}
                onClick={() => setActiveTab('split')}
                className={`ao-focus min-h-11 min-w-11 max-w-full whitespace-normal px-3 text-xs font-medium rounded-[var(--ao-radius-md)] border transition-colors ${
                  activeTab === 'split'
                    ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                    : 'bg-[var(--ao-surface)] text-[var(--ao-ink-soft)] border-[var(--ao-border-control)] hover:bg-[var(--ao-hover-tint)]'
                }`}
              >
                {ft("disputesOps.zeroFeeCheck5545Split", "Zero-Fee Check & 55/45 Split")}
              </button>
            </>
          )}
          {(canAccessAppeals || !authToken) && (
            <button
              role="tab"
              type="button"
              aria-selected={activeTab === 'appeals'}
              onClick={() => setActiveTab('appeals')}
              className={`ao-focus min-h-11 min-w-11 max-w-full whitespace-normal px-3 text-xs font-medium rounded-[var(--ao-radius-md)] border transition-colors ${
                activeTab === 'appeals'
                  ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                  : 'bg-[var(--ao-surface)] text-[var(--ao-ink-soft)] border-[var(--ao-border-control)] hover:bg-[var(--ao-hover-tint)]'
              }`}
            >
              {ft("disputesOps.workerAppeals", "Worker Appeals")}
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="border border-[var(--ao-success-border)] rounded-[var(--ao-radius-md)] p-3 bg-[var(--ao-success-bg)]">
            <p className="text-[11px] font-mono text-[var(--ao-success-fg)] uppercase">{ft("disputesOps.workerFeeLock", "Worker Fee Lock")}</p>
            <p className="text-lg font-semibold text-[var(--ao-success-fg)] mt-0.5 tabular-nums">₹0.00</p>
          </div>
          <div className="border border-[var(--ao-border)] rounded-[var(--ao-radius-md)] p-3 bg-[var(--ao-tonal-soft)]">
            <p className="text-[11px] font-mono text-[var(--ao-muted)] uppercase">{ft("disputesOps.recoverySplit", "Recovery Split")}</p>
            <p className="text-lg font-semibold text-[var(--ao-ink)] mt-0.5 tabular-nums">55% / 45% / 0%</p>
            <p className="text-[11px] text-[var(--ao-muted)]">{ft("disputesOps.buyerAgencyWorker", "Buyer / Agency / Worker")}</p>
          </div>
          <div className="border border-[var(--ao-border)] rounded-[var(--ao-radius-md)] p-3 bg-[var(--ao-tonal-soft)]">
            <p className="text-[11px] font-mono text-[var(--ao-muted)] uppercase">{ft("disputesOps.loadedCases", "Loaded Cases")}</p>
            <p className="text-lg font-semibold text-[var(--ao-ink)] mt-0.5 tabular-nums">
              {casesRes.status === 'live' ? String(cases.length) : '—'}
            </p>
          </div>
          <div className="border border-[var(--ao-border)] rounded-[var(--ao-radius-md)] p-3 bg-[var(--ao-tonal-soft)]">
            <p className="text-[11px] font-mono text-[var(--ao-muted)] uppercase">{ft("disputesOps.loadedAppeals", "Loaded Appeals")}</p>
            <p className="text-lg font-semibold text-[var(--ao-ink)] mt-0.5 tabular-nums">
              {appealsRes.status === 'live' ? String(appeals.length) : '—'}
            </p>
          </div>
        </div>

        {!authToken && (
          <div
            role="status"
            className="bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] text-[var(--ao-warn-fg)] rounded-[var(--ao-radius-md)] p-3 text-xs"
          >
            Sign in with a verified product session to load live dispute cases, 55/45 recovery
            splits, and worker appeals from PG16. Zero synthetic rows are shown offline.
          </div>
        )}
        {actionMsg && (
          <div
            role="status"
            className="bg-[var(--ao-success-bg)] border border-[var(--ao-success-border)] text-[var(--ao-success-fg)] rounded-[var(--ao-radius-md)] p-3 text-xs"
          >
            {actionMsg}
          </div>
        )}
        {actionErr && (
          <div
            role="alert"
            className="bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] text-[var(--ao-danger-fg)] rounded-[var(--ao-radius-md)] p-3 text-xs"
          >
            {actionErr}
          </div>
        )}
      </SurfaceCard>

      {activeTab === 'cases' && canAccessCases && (
        <div className="space-y-4">
          <DataTableShell
            ariaLabel="Dispute cases and SLA queue"
            testId="disputes-cases-table"
            data={cases}
            columns={caseColumns}
            loading={casesRes.status === 'loading'}
            error={casesRes.status === 'error' ? `${casesRes.errorCode}: ${casesRes.error}` : null}
            emptyMessage={ft("disputesOps.noLiveDisputeCasesFound", "No live dispute cases found.")}
            sortKey={caseSortKey}
            sortDir={caseSortDir}
            onSortChange={(k, d) => {
              setCaseSortKey(k);
              setCaseSortDir(d);
              setCaseCursor(null);
            }}
            filterValue={caseStatusFilter}
            filterLabel="Filter status"
            filterOptions={DISPUTE_STATUSES.map((s) => ({ value: s, label: s }))}
            onFilterChange={(next) => {
              setCaseStatusFilter(next);
              setCaseCursor(null);
            }}
            nextCursor={casesRes.data?.nextCursor ?? null}
            onNextPage={() => {
              if (casesRes.data?.nextCursor) setCaseCursor(casesRes.data.nextCursor);
            }}
            onRefresh={() => {
              setCaseCursor(null);
              casesRes.reload();
            }}
          />

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <SurfaceCard elevation={1} padding="md">
              <form onSubmit={(e) => void handleCreateCase(e)} className="space-y-3">
                <div className="flex items-center gap-2">
                  <Plus className="w-4 h-4 text-[var(--ao-petrol)]" aria-hidden="true" />
                  <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{ft("disputesOps.openDisputeCase", "Open Dispute Case")}</h3>
                </div>
                <p className="text-[11px] text-[var(--ao-muted)]">
                  Evidence is SHA-256 hash metadata only (no binary file upload). Worker fee
                  deduction is locked at ₹0.00 forever.
                </p>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="dispute-kind" className="block text-xs font-medium text-[var(--ao-ink-soft)] mb-1">
                      {ft("disputesOps.kind", "Kind")}
                    </label>
                    <select
                      id="dispute-kind"
                      value={newKind}
                      onChange={(e) => setNewKind(e.target.value as DisputeKind)}
                      className={FIELD_CLASS}
                    >
                      {DISPUTE_KINDS.map((k) => (
                        <option key={k} value={k}>
                          {k}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="dispute-amount" className="block text-xs font-medium text-[var(--ao-ink-soft)] mb-1">
                      {ft("disputesOps.claimedAmountInr", "Claimed Amount (INR)")}
                    </label>
                    <input
                      id="dispute-amount"
                      type="number"
                      min="0"
                      max="1000000"
                      step="0.01"
                      required
                      value={newClaimedInr}
                      onChange={(e) => setNewClaimedInr(e.target.value)}
                      className={`${FIELD_CLASS} tabular-nums`}
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="dispute-sha" className="block text-xs font-medium text-[var(--ao-ink-soft)] mb-1">
                    {ft("disputesOps.evidenceSha256DigestOptional64LowercaseHex", "Evidence SHA-256 Digest (optional, 64 lowercase hex)")}
                  </label>
                  <input
                    id="dispute-sha"
                    type="text"
                    maxLength={64}
                    value={newEvidenceSha}
                    onChange={(e) => setNewEvidenceSha(e.target.value)}
                    placeholder={ft("disputesOps.optionalSha256DigestOfExternalEvidenceBundle", "Optional SHA-256 digest of external evidence bundle")}
                    className={`${FIELD_CLASS} font-mono`}
                  />
                </div>
                <div>
                  <label htmlFor="dispute-summary" className="block text-xs font-medium text-[var(--ao-ink-soft)] mb-1">
                    {ft("disputesOps.summaryNoRawPiiOrExactGps", "Summary (no raw PII or exact GPS)")}
                  </label>
                  <textarea
                    id="dispute-summary"
                    rows={2}
                    required
                    maxLength={300}
                    value={newSummary}
                    onChange={(e) => setNewSummary(e.target.value)}
                    placeholder={ft("disputesOps.briefFactualSummaryOfTheShiftDiscrepancy", "Brief factual summary of the shift discrepancy")}
                    className={TEXTAREA_CLASS}
                  />
                </div>
                <Button
                  type="submit"
                  variant="primary"
                  disabled={busy || !authToken}
                  leftIcon={<Clock className="w-3.5 h-3.5" aria-hidden="true" />}
                  className="text-xs"
                >
                  {ft("disputesOps.openDispute72hSla", "Open Dispute (72h SLA)")}
                </Button>
              </form>
            </SurfaceCard>

            <SurfaceCard elevation={1} padding="md" className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <History className="w-4 h-4 text-[var(--ao-petrol)]" aria-hidden="true" />
                  <h3 className="text-sm font-semibold text-[var(--ao-ink)]">
                    {ft("disputesOps.caseTimelineTransition", "Case Timeline & Transition")}
                  </h3>
                </div>
                {selectedCase?.evidenceSha256 && (
                  <MaskedIdentifierChip
                    label="SHA-256"
                    maskedValue={`${selectedCase.evidenceSha256.slice(0, 10)}…${selectedCase.evidenceSha256.slice(-6)}`}
                  />
                )}
              </div>
              {!selectedCase ? (
                <p className="text-xs text-[var(--ao-muted)]">
                  {ft("disputesOps.selectADisputeCaseAboveToInspectIts", "Select a dispute case above to inspect its append-only event log or update status.")}
                </p>
              ) : (
                <>
                  <div className="border border-[var(--ao-border)] rounded-[var(--ao-radius-md)] p-3 bg-[var(--ao-tonal-soft)] space-y-2 max-h-48 overflow-y-auto">
                    {eventsRes.status === 'loading' && (
                      <p className="text-xs text-[var(--ao-muted)]">{ft("disputesOps.loadingAppendOnlyEvents", "Loading append-only events…")}</p>
                    )}
                    {eventsRes.status === 'error' && (
                      <p className="text-xs text-[var(--ao-danger-fg)]">{eventsRes.error}</p>
                    )}
                    {eventsRes.status === 'live' && eventsRes.data && eventsRes.data.items.length === 0 && (
                      <p className="text-xs text-[var(--ao-muted)]">{ft("disputesOps.noTimelineEventsRecorded", "No timeline events recorded.")}</p>
                    )}
                    {eventsRes.status === 'live' &&
                      eventsRes.data?.items.map((ev) => (
                        <div key={ev.id} className="text-xs border-b last:border-b-0 border-[var(--ao-border)] pb-1.5">
                          <span className="font-mono text-[11px] font-semibold text-[var(--ao-ink)]">
                            {ev.eventType}
                          </span>
                          <span className="text-[11px] font-mono text-[var(--ao-muted)] ml-2 tabular-nums">
                            {ev.createdAt.slice(0, 19).replace('T', ' ')}
                          </span>
                          <p className="text-[var(--ao-ink-soft)] mt-0.5">{ev.note || '—'}</p>
                        </div>
                      ))}
                  </div>

                  {selectedCase.status === 'CLOSED' ? (
                    <p className="text-xs text-[var(--ao-ink-soft)] font-mono">
                      {ft("disputesOps.closedTerminalAuditSummaryImmutable", "CLOSED — terminal audit summary (immutable).")}
                    </p>
                  ) : (
                    <form onSubmit={(e) => void handlePatchCase(e)} className="space-y-2.5">
                      <div className="grid grid-cols-2 gap-2.5">
                        <div>
                          <label htmlFor="patch-status" className="block text-xs font-medium text-[var(--ao-ink-soft)] mb-1">
                            {ft("disputesOps.nextStatus", "Next Status")}
                          </label>
                          <select
                            id="patch-status"
                            value={patchStatus}
                            onChange={(e) => setPatchStatus(e.target.value as DisputeStatus)}
                            className={FIELD_CLASS}
                          >
                            {allowedCaseStatusesForRole.map((s) => (
                              <option key={s} value={s}>
                                {s}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label htmlFor="patch-sha" className="block text-xs font-medium text-[var(--ao-ink-soft)] mb-1">
                            {ft("disputesOps.attachSha256Opt", "Attach SHA-256 (opt)")}
                          </label>
                          <input
                            id="patch-sha"
                            type="text"
                            maxLength={64}
                            value={patchEvidenceSha}
                            onChange={(e) => setPatchEvidenceSha(e.target.value)}
                            className={`${FIELD_CLASS} font-mono`}
                          />
                        </div>
                      </div>
                      <input
                        type="text"
                        maxLength={300}
                        placeholder={ft("disputesOps.eventNoteNoRawPii", "Event note (no raw PII)")}
                        value={patchNote}
                        onChange={(e) => setPatchNote(e.target.value)}
                        className={FIELD_CLASS}
                      />
                      <Button type="submit" variant="primary" disabled={busy} className="text-xs tabular-nums">
                        Record Update (v{selectedCase.rowVersion + 1})
                      </Button>
                    </form>
                  )}
                </>
              )}
            </SurfaceCard>
          </div>
        </div>
      )}

      {activeTab === 'split' && canAccessCases && (
        <SurfaceCard elevation={1} padding="md" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[var(--ao-success-fg)]" aria-hidden="true" />
              <h3 className="text-sm font-semibold text-[var(--ao-ink)]">
                {ft("disputesOps.zeroFeeDisqualifierCheckDeterministic5545Recovery", "Zero-Fee Disqualifier Check & Deterministic 55/45 Recovery Split")}
              </h3>
            </div>
            {selectedCase?.evidenceSha256 && (
              <MaskedIdentifierChip
                label="SHA-256"
                maskedValue={`${selectedCase.evidenceSha256.slice(0, 10)}…${selectedCase.evidenceSha256.slice(-6)}`}
              />
            )}
          </div>
          {!selectedCase ? (
            <p className="text-xs text-[var(--ao-muted)]">
              Select a live dispute case from the Dispute Cases tab to compute its server-verified
              55/45 integer paise recovery split.
            </p>
          ) : splitRes.status === 'loading' ? (
            <p className="text-xs text-[var(--ao-muted)]">{ft("disputesOps.loadingServerSplitCalculation", "Loading server split calculation…")}</p>
          ) : splitRes.status === 'error' ? (
            <p className="text-xs text-[var(--ao-danger-fg)]">{splitRes.errorCode}: {splitRes.error}</p>
          ) : splitRes.data ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div className="border border-[var(--ao-border)] rounded-[var(--ao-radius-md)] p-3 bg-[var(--ao-tonal-soft)]">
                  <p className="text-[11px] font-mono text-[var(--ao-muted)] uppercase">{ft("disputesOps.claimed", "Claimed")}</p>
                  <p className="text-lg font-semibold text-[var(--ao-ink)] mt-0.5 tabular-nums">
                    {formatInrFromPaise(splitRes.data.claimedPaise)}
                  </p>
                </div>
                <div className="border border-[var(--ao-border)] rounded-[var(--ao-radius-md)] p-3 bg-[var(--ao-tonal-soft)]">
                  <p className="text-[11px] font-mono text-[var(--ao-muted)] uppercase tabular-nums">{ft("disputesOps.buyerShare55", "Buyer Share (55%)")}</p>
                  <p className="text-lg font-semibold text-[var(--ao-ink)] mt-0.5 tabular-nums">
                    {formatInrFromPaise(splitRes.data.buyerPaise)}
                  </p>
                </div>
                <div className="border border-[var(--ao-border)] rounded-[var(--ao-radius-md)] p-3 bg-[var(--ao-tonal-soft)]">
                  <p className="text-[11px] font-mono text-[var(--ao-muted)] uppercase tabular-nums">{ft("disputesOps.agencyShare45", "Agency Share (45%)")}</p>
                  <p className="text-lg font-semibold text-[var(--ao-ink)] mt-0.5 tabular-nums">
                    {formatInrFromPaise(splitRes.data.agencyPaise)}
                  </p>
                </div>
                <div className="border border-[var(--ao-success-border)] rounded-[var(--ao-radius-md)] p-3 bg-[var(--ao-success-bg)]">
                  <p className="text-[11px] font-mono text-[var(--ao-success-fg)] uppercase">{ft("disputesOps.workerDeduction", "Worker Deduction")}</p>
                  <p className="text-lg font-semibold text-[var(--ao-success-fg)] mt-0.5 tabular-nums">
                    {formatInrFromPaise(splitRes.data.workerPaise)}
                  </p>
                </div>
              </div>
              <MakerCheckerDiffCard
                title={ft("disputesOps.recoverySplitEvaluation55Buyer45Agency0", "Recovery Split Evaluation (55% Buyer / 45% Agency / ₹0 Worker)")}
                referenceId={`Case ${selectedCase.id.slice(0, 8)} · v${selectedCase.rowVersion}`}
                statusLabel={splitRes.data.disqualifiedZeroFee ? 'DISQUALIFIED (0 / 0 / 0)' : 'ELIGIBLE (55 / 45 / 0)'}
                statusTone={splitRes.data.disqualifiedZeroFee ? 'danger' : 'success'}
                makerLabel={`Role ${role ?? 'ADMIN'}`}
                checkerLabel="Server integer-paise split guard"
                diffs={[
                  {
                    field: 'Buyer Share (55%)',
                    before: formatInrFromPaise(splitRes.data.claimedPaise),
                    after: formatInrFromPaise(splitRes.data.buyerPaise),
                    numeric: true,
                  },
                  {
                    field: 'Agency Share (45%)',
                    before: formatInrFromPaise(splitRes.data.claimedPaise),
                    after: formatInrFromPaise(splitRes.data.agencyPaise),
                    numeric: true,
                  },
                  {
                    field: 'Worker Fee Deduction',
                    before: '₹0.00',
                    after: formatInrFromPaise(splitRes.data.workerPaise),
                    numeric: true,
                  },
                ]}
                footer={
                  isAdmin && selectedCase.status !== 'CLOSED' ? (
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={busy}
                      onClick={() => void handleToggleDisqualified(!splitRes.data!.disqualifiedZeroFee)}
                      className="text-xs"
                    >
                      {splitRes.data.disqualifiedZeroFee
                        ? ft("disputesOps.clearZeroFeeDisqualifier", "Clear Zero-Fee Disqualifier")
                        : ft("disputesOps.markDisqualified000", "Mark Disqualified (0/0/0)")}
                    </Button>
                  ) : undefined
                }
              />
            </div>
          ) : null}
        </SurfaceCard>
      )}

      {activeTab === 'appeals' && (
        <div className="space-y-4">
          <DataTableShell
            ariaLabel="Worker fairness appeals"
            testId="worker-appeals-table"
            data={appeals}
            columns={appealColumns}
            loading={appealsRes.status === 'loading'}
            error={appealsRes.status === 'error' ? `${appealsRes.errorCode}: ${appealsRes.error}` : null}
            emptyMessage={ft("disputesOps.noWorkerFairnessAppealsFound", "No worker fairness appeals found.")}
            sortKey={appealSortKey}
            sortDir={appealSortDir}
            onSortChange={(k, d) => {
              setAppealSortKey(k);
              setAppealSortDir(d);
              setAppealCursor(null);
            }}
            filterValue={appealStatusFilter}
            filterLabel="Filter status"
            filterOptions={APPEAL_STATUSES.map((s) => ({ value: s, label: s }))}
            onFilterChange={(next) => {
              setAppealStatusFilter(next);
              setAppealCursor(null);
            }}
            nextCursor={appealsRes.data?.nextCursor ?? null}
            onNextPage={() => {
              if (appealsRes.data?.nextCursor) setAppealCursor(appealsRes.data.nextCursor);
            }}
            onRefresh={() => {
              setAppealCursor(null);
              appealsRes.reload();
            }}
          />

          {isWorker && (
            <SurfaceCard elevation={1} padding="md">
              <form onSubmit={(e) => void handleCreateAppeal(e)} className="space-y-3">
                <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{ft("disputesOps.submitWorkerFairnessAppeal", "Submit Worker Fairness Appeal")}</h3>
                <div>
                  <label htmlFor="appeal-kind" className="block text-xs font-medium text-[var(--ao-ink-soft)] mb-1">
                    {ft("disputesOps.appealKind", "Appeal Kind")}
                  </label>
                  <select
                    id="appeal-kind"
                    value={newAppealKind}
                    onChange={(e) => setNewAppealKind(e.target.value as AppealKind)}
                    className={FIELD_CLASS}
                  >
                    {APPEAL_KINDS.map((k) => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="appeal-reason" className="block text-xs font-medium text-[var(--ao-ink-soft)] mb-1">
                    {ft("disputesOps.reasonNoRawPiiOrPhoneNumbers", "Reason (no raw PII or phone numbers)")}
                  </label>
                  <textarea
                    id="appeal-reason"
                    rows={2}
                    required
                    maxLength={300}
                    value={newAppealReason}
                    onChange={(e) => setNewAppealReason(e.target.value)}
                    placeholder={ft("disputesOps.describeWhyTheRatingPunctualityMarkOrNo", "Describe why the rating, punctuality mark, or no-show flag should be reviewed")}
                    className={TEXTAREA_CLASS}
                  />
                </div>
                <Button type="submit" variant="primary" disabled={busy} className="text-xs">
                  {ft("disputesOps.submitAppeal", "Submit Appeal")}
                </Button>
              </form>
            </SurfaceCard>
          )}
        </div>
      )}
    </section>
  );
}

export default DisputesOpsPanel;
