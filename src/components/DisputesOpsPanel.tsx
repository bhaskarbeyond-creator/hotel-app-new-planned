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
import React, { useEffect, useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { Clock, History, Plus, Scale, ShieldCheck } from 'lucide-react';
import { DataTableShell } from './DataTableShell';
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

export interface DisputesOpsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
}

type DisputesTab = 'cases' | 'split' | 'appeals';

const CASE_STATUS_CLASSES: Record<DisputeStatus, string> = {
  OPEN: 'bg-[#EFF6FF] text-[#1E3A8A] border-[#BFDBFE]',
  UNDER_REVIEW: 'bg-[#FFFBEB] text-[#78350F] border-[#FDE68A]',
  ARBITRATION: 'bg-[#FEF2F2] text-[#7F1D1D] border-[#FECACA]',
  CLOSED: 'bg-[#F1F5F9] text-[#334155] border-[#CBD5E1]',
};

const APPEAL_STATUS_CLASSES: Record<AppealStatus, string> = {
  SUBMITTED: 'bg-[#EFF6FF] text-[#1E3A8A] border-[#BFDBFE]',
  UNDER_REVIEW: 'bg-[#FFFBEB] text-[#78350F] border-[#FDE68A]',
  UPHELD: 'bg-[#F0FDF4] text-[#14532D] border-[#BBF7D0]',
  DISMISSED: 'bg-[#F1F5F9] text-[#334155] border-[#CBD5E1]',
};

export function DisputesOpsPanel({ authToken, authUser }: DisputesOpsPanelProps) {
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
        claimedPaise: Math.round(parsedInr * 100),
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
        header: 'Case Summary',
        enableSorting: false,
        cell: ({ row }) => (
          <div className="min-w-[180px]">
            <p className="text-xs font-medium text-[#0F172A]">{row.original.summary}</p>
            <p className="text-[11px] font-mono text-[#64748B]">
              {row.original.disputeKind} · v{row.original.rowVersion}
              {row.original.evidenceSha256 ? ' · SHA-256 attached' : ''}
            </p>
          </div>
        ),
      },
      {
        id: 'status',
        header: 'Status',
        enableSorting: true,
        cell: ({ row }) => (
          <span
            className={`inline-flex px-2 py-0.5 text-[11px] font-mono rounded border ${
              CASE_STATUS_CLASSES[row.original.status]
            }`}
          >
            {row.original.status}
          </span>
        ),
      },
      {
        id: 'claimedPaise',
        header: 'Claimed (₹0 Worker Fee)',
        enableSorting: false,
        cell: ({ row }) => (
          <div className="text-xs font-mono text-[#0F172A]">
            <p>{formatInrFromPaise(row.original.claimedPaise)}</p>
            <p className="text-[11px] text-[#14532D]">Worker fee: ₹0.00</p>
          </div>
        ),
      },
      {
        id: 'slaDueAt',
        header: 'SLA Due',
        enableSorting: true,
        cell: ({ row }) => (
          <span className="text-[11px] font-mono text-[#475569]">
            {row.original.slaDueAt.slice(0, 16).replace('T', ' ')}
          </span>
        ),
      },
      {
        id: 'select',
        header: 'Inspect',
        enableSorting: false,
        cell: ({ row }) => (
          <button
            type="button"
            onClick={() => setSelectedCaseId(row.original.id)}
            className={`min-h-[44px] px-3 text-xs font-medium rounded border ${
              selectedCaseId === row.original.id
                ? 'bg-[#0F172A] text-white border-[#0F172A]'
                : 'bg-white text-[#0F172A] border-[#CBD5E1] hover:bg-[#F8FAFC]'
            }`}
          >
            {selectedCaseId === row.original.id ? 'Selected' : 'Select'}
          </button>
        ),
      },
    ],
    [selectedCaseId]
  );

  const appealColumns: ColumnDef<WorkerAppeal, unknown>[] = useMemo(
    () => [
      {
        id: 'reason',
        header: 'Appeal Reason',
        enableSorting: false,
        cell: ({ row }) => (
          <div className="min-w-[180px]">
            <p className="text-xs font-medium text-[#0F172A]">{row.original.reason}</p>
            <p className="text-[11px] font-mono text-[#64748B]">
              {row.original.appealKind} · v{row.original.rowVersion}
            </p>
          </div>
        ),
      },
      {
        id: 'status',
        header: 'Status',
        enableSorting: true,
        cell: ({ row }) => (
          <span
            className={`inline-flex px-2 py-0.5 text-[11px] font-mono rounded border ${
              APPEAL_STATUS_CLASSES[row.original.status]
            }`}
          >
            {row.original.status}
          </span>
        ),
      },
      {
        id: 'resolutionNote',
        header: 'Resolution Note',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="text-xs text-[#475569]">
            {row.original.resolutionNote ?? '—'}
          </span>
        ),
      },
      ...(isAdmin
        ? [
            {
              id: 'actions',
              header: 'Admin Review',
              enableSorting: false,
              cell: ({ row }: { row: { original: WorkerAppeal } }) => {
                const a = row.original;
                const terminal = a.status === 'UPHELD' || a.status === 'DISMISSED';
                if (terminal) {
                  return <span className="text-[11px] font-mono text-[#64748B]">Terminal</span>;
                }
                return (
                  <div className="flex flex-col gap-1.5 min-w-[220px]">
                    <input
                      type="text"
                      maxLength={300}
                      placeholder="Optional resolution note"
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
                        className="min-h-[44px] px-2.5 text-xs font-medium rounded border border-[#BBF7D0] bg-[#F0FDF4] text-[#14532D] hover:bg-[#DCFCE7] disabled:opacity-50"
                      >
                        Uphold
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleResolveAppeal(a, 'DISMISSED')}
                        className="min-h-[44px] px-2.5 text-xs font-medium rounded border border-[#CBD5E1] bg-white text-[#334155] hover:bg-[#F8FAFC] disabled:opacity-50"
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                );
              },
            } satisfies ColumnDef<WorkerAppeal, unknown>,
          ]
        : []),
    ],
    [isAdmin, busy, resolutionNotes]
  );

  const allowedCaseStatusesForRole: readonly DisputeStatus[] = isAdmin
    ? DISPUTE_STATUSES
    : ['OPEN', 'UNDER_REVIEW'];

  return (
    <section
      data-testid="disputes-ops-panel"
      aria-label="Disputes, 55/45 Recovery Split and Worker Appeals"
      className="space-y-5"
    >
      <div className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Scale className="w-4 h-4 text-[#0F172A]" aria-hidden="true" />
              <h2 className="text-base font-semibold text-[#0F172A]">
                Disputes, 55/45 Recovery Split &amp; Worker Appeals
              </h2>
            </div>
            <p className="text-xs text-[#475569]">
              72-hour arbitration SLA, hash-only SHA-256 evidence metadata (no binary uploads),
              permanent ₹0 worker fee lock, and append-only audit timelines.
            </p>
          </div>
          <span
            data-testid="disputes-source-badge"
            className={`inline-flex items-center px-2.5 py-1 text-[11px] font-mono rounded border w-fit ${
              activeTabIsLive
                ? 'bg-[#F0FDF4] text-[#14532D] border-[#BBF7D0]'
                : 'bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]'
            }`}
          >
            {activeTabIsLive ? DISPUTES_LIVE_BADGE : DISPUTES_OFFLINE_BADGE}
          </span>
        </div>

        <div role="tablist" aria-label="Disputes sections" className="flex flex-wrap gap-2 border-b border-[#E2E8F0] pb-3">
          {canAccessCases && (
            <>
              <button
                role="tab"
                type="button"
                aria-selected={activeTab === 'cases'}
                onClick={() => setActiveTab('cases')}
                className={`min-h-[44px] px-3 text-xs font-medium rounded-md border ${
                  activeTab === 'cases'
                    ? 'bg-[#0F172A] text-white border-[#0F172A]'
                    : 'bg-white text-[#334155] border-[#CBD5E1] hover:bg-[#F8FAFC]'
                }`}
              >
                Dispute Cases &amp; SLA (D1 / D4 / D5)
              </button>
              <button
                role="tab"
                type="button"
                aria-selected={activeTab === 'split'}
                onClick={() => setActiveTab('split')}
                className={`min-h-[44px] px-3 text-xs font-medium rounded-md border ${
                  activeTab === 'split'
                    ? 'bg-[#0F172A] text-white border-[#0F172A]'
                    : 'bg-white text-[#334155] border-[#CBD5E1] hover:bg-[#F8FAFC]'
                }`}
              >
                Zero-Fee Check &amp; 55/45 Split (D2 / D3)
              </button>
            </>
          )}
          {(canAccessAppeals || !authToken) && (
            <button
              role="tab"
              type="button"
              aria-selected={activeTab === 'appeals'}
              onClick={() => setActiveTab('appeals')}
              className={`min-h-[44px] px-3 text-xs font-medium rounded-md border ${
                activeTab === 'appeals'
                  ? 'bg-[#0F172A] text-white border-[#0F172A]'
                  : 'bg-white text-[#334155] border-[#CBD5E1] hover:bg-[#F8FAFC]'
              }`}
            >
              Worker Appeals (W-09)
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="border border-[#E2E8F0] rounded-md p-3 bg-[#F8FAFC]">
            <p className="text-[11px] font-mono text-[#64748B] uppercase">Worker Fee Lock</p>
            <p className="text-lg font-semibold text-[#14532D] mt-0.5">₹0.00</p>
          </div>
          <div className="border border-[#E2E8F0] rounded-md p-3 bg-[#F8FAFC]">
            <p className="text-[11px] font-mono text-[#64748B] uppercase">Loaded Cases</p>
            <p className="text-lg font-semibold text-[#0F172A] mt-0.5">
              {casesRes.status === 'live' ? String(cases.length) : '—'}
            </p>
          </div>
          <div className="border border-[#E2E8F0] rounded-md p-3 bg-[#F8FAFC]">
            <p className="text-[11px] font-mono text-[#64748B] uppercase">Loaded Appeals</p>
            <p className="text-lg font-semibold text-[#0F172A] mt-0.5">
              {appealsRes.status === 'live' ? String(appeals.length) : '—'}
            </p>
          </div>
        </div>

        {!authToken && (
          <div role="status" className="bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E] rounded-md p-3 text-xs">
            Sign in with a verified product session to load live dispute cases, 55/45 recovery
            splits, and worker appeals from PG16. Zero synthetic rows are shown offline.
          </div>
        )}
        {actionMsg && (
          <div role="status" className="bg-[#F0FDF4] border border-[#BBF7D0] text-[#14532D] rounded-md p-3 text-xs">
            {actionMsg}
          </div>
        )}
        {actionErr && (
          <div role="alert" className="bg-[#FEF2F2] border border-[#FECACA] text-[#7F1D1D] rounded-md p-3 text-xs">
            {actionErr}
          </div>
        )}
      </div>

      {activeTab === 'cases' && canAccessCases && (
        <div className="space-y-4">
          <DataTableShell
            ariaLabel="Dispute cases and SLA queue"
            testId="disputes-cases-table"
            data={cases}
            columns={caseColumns}
            loading={casesRes.status === 'loading'}
            error={casesRes.status === 'error' ? `${casesRes.errorCode}: ${casesRes.error}` : null}
            emptyMessage="No live dispute cases found."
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
            <form
              onSubmit={(e) => void handleCreateCase(e)}
              className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3"
            >
              <div className="flex items-center gap-2">
                <Plus className="w-4 h-4 text-[#0F172A]" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-[#0F172A]">Open Dispute Case (D1)</h3>
              </div>
              <p className="text-[11px] text-[#64748B]">
                Evidence is SHA-256 hash metadata only (no binary file upload). Worker fee
                deduction is locked at ₹0.00 forever.
              </p>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="dispute-kind" className="block text-xs font-medium text-[#334155] mb-1">
                    Kind
                  </label>
                  <select
                    id="dispute-kind"
                    value={newKind}
                    onChange={(e) => setNewKind(e.target.value as DisputeKind)}
                    className="w-full min-h-[44px] px-3 text-xs border border-[#CBD5E1] rounded-md bg-white text-[#0F172A]"
                  >
                    {DISPUTE_KINDS.map((k) => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="dispute-amount" className="block text-xs font-medium text-[#334155] mb-1">
                    Claimed Amount (INR)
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
                    className="w-full min-h-[44px] px-3 text-xs border border-[#CBD5E1] rounded-md bg-white text-[#0F172A]"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="dispute-sha" className="block text-xs font-medium text-[#334155] mb-1">
                  Evidence SHA-256 Digest (optional, 64 lowercase hex)
                </label>
                <input
                  id="dispute-sha"
                  type="text"
                  maxLength={64}
                  value={newEvidenceSha}
                  onChange={(e) => setNewEvidenceSha(e.target.value)}
                  placeholder="Optional SHA-256 digest of external evidence bundle"
                  className="w-full min-h-[44px] px-3 text-xs font-mono border border-[#CBD5E1] rounded-md bg-white text-[#0F172A]"
                />
              </div>
              <div>
                <label htmlFor="dispute-summary" className="block text-xs font-medium text-[#334155] mb-1">
                  Summary (no raw PII or exact GPS)
                </label>
                <textarea
                  id="dispute-summary"
                  rows={2}
                  required
                  maxLength={300}
                  value={newSummary}
                  onChange={(e) => setNewSummary(e.target.value)}
                  placeholder="Brief factual summary of the shift discrepancy"
                  className="w-full px-3 py-2 text-xs border border-[#CBD5E1] rounded-md bg-white text-[#0F172A]"
                />
              </div>
              <button
                type="submit"
                disabled={busy || !authToken}
                className="min-h-[44px] inline-flex items-center gap-1.5 px-4 text-xs font-medium text-white bg-[#0F172A] rounded-md hover:bg-[#1E293B] disabled:opacity-50"
              >
                <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                Open Dispute (72h SLA)
              </button>
            </form>

            <div className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4">
              <div className="flex items-center gap-2">
                <History className="w-4 h-4 text-[#0F172A]" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-[#0F172A]">
                  Case Timeline &amp; Transition (D4 / D5)
                </h3>
              </div>
              {!selectedCase ? (
                <p className="text-xs text-[#64748B]">
                  Select a dispute case above to inspect its append-only event log or update status.
                </p>
              ) : (
                <>
                  <div className="border border-[#E2E8F0] rounded-md p-3 bg-[#F8FAFC] space-y-2 max-h-48 overflow-y-auto">
                    {eventsRes.status === 'loading' && (
                      <p className="text-xs text-[#64748B]">Loading append-only events…</p>
                    )}
                    {eventsRes.status === 'error' && (
                      <p className="text-xs text-[#7F1D1D]">{eventsRes.error}</p>
                    )}
                    {eventsRes.status === 'live' && eventsRes.data && eventsRes.data.items.length === 0 && (
                      <p className="text-xs text-[#64748B]">No timeline events recorded.</p>
                    )}
                    {eventsRes.status === 'live' &&
                      eventsRes.data?.items.map((ev) => (
                        <div key={ev.id} className="text-xs border-b last:border-b-0 border-[#E2E8F0] pb-1.5">
                          <span className="font-mono text-[11px] font-semibold text-[#0F172A]">
                            {ev.eventType}
                          </span>
                          <span className="text-[11px] font-mono text-[#64748B] ml-2">
                            {ev.createdAt.slice(0, 19).replace('T', ' ')}
                          </span>
                          <p className="text-[#475569] mt-0.5">{ev.note || '—'}</p>
                        </div>
                      ))}
                  </div>

                  {selectedCase.status === 'CLOSED' ? (
                    <p className="text-xs text-[#475569] font-mono">
                      CLOSED — terminal audit summary (immutable).
                    </p>
                  ) : (
                    <form onSubmit={(e) => void handlePatchCase(e)} className="space-y-2.5">
                      <div className="grid grid-cols-2 gap-2.5">
                        <div>
                          <label htmlFor="patch-status" className="block text-xs font-medium text-[#334155] mb-1">
                            Next Status
                          </label>
                          <select
                            id="patch-status"
                            value={patchStatus}
                            onChange={(e) => setPatchStatus(e.target.value as DisputeStatus)}
                            className="w-full min-h-[44px] px-3 text-xs border border-[#CBD5E1] rounded-md bg-white text-[#0F172A]"
                          >
                            {allowedCaseStatusesForRole.map((s) => (
                              <option key={s} value={s}>
                                {s}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label htmlFor="patch-sha" className="block text-xs font-medium text-[#334155] mb-1">
                            Attach SHA-256 (opt)
                          </label>
                          <input
                            id="patch-sha"
                            type="text"
                            maxLength={64}
                            value={patchEvidenceSha}
                            onChange={(e) => setPatchEvidenceSha(e.target.value)}
                            className="w-full min-h-[44px] px-3 text-xs font-mono border border-[#CBD5E1] rounded-md bg-white text-[#0F172A]"
                          />
                        </div>
                      </div>
                      <input
                        type="text"
                        maxLength={300}
                        placeholder="Event note (no raw PII)"
                        value={patchNote}
                        onChange={(e) => setPatchNote(e.target.value)}
                        className="w-full min-h-[44px] px-3 text-xs border border-[#CBD5E1] rounded-md bg-white text-[#0F172A]"
                      />
                      <button
                        type="submit"
                        disabled={busy}
                        className="min-h-[44px] px-4 text-xs font-medium text-white bg-[#0F172A] rounded-md hover:bg-[#1E293B] disabled:opacity-50"
                      >
                        Record Update (v{selectedCase.rowVersion + 1})
                      </button>
                    </form>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {activeTab === 'split' && canAccessCases && (
        <div className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#14532D]" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-[#0F172A]">
              Zero-Fee Disqualifier Check &amp; Deterministic 55/45 Recovery Split (D2 / D3)
            </h3>
          </div>
          {!selectedCase ? (
            <p className="text-xs text-[#64748B]">
              Select a live dispute case from the Dispute Cases tab to compute its server-verified
              55/45 integer paise recovery split.
            </p>
          ) : splitRes.status === 'loading' ? (
            <p className="text-xs text-[#64748B]">Loading server split calculation…</p>
          ) : splitRes.status === 'error' ? (
            <p className="text-xs text-[#7F1D1D]">{splitRes.errorCode}: {splitRes.error}</p>
          ) : splitRes.data ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div className="border border-[#E2E8F0] rounded-md p-3 bg-[#F8FAFC]">
                  <p className="text-[11px] font-mono text-[#64748B] uppercase">Claimed</p>
                  <p className="text-lg font-semibold text-[#0F172A] mt-0.5">
                    {formatInrFromPaise(splitRes.data.claimedPaise)}
                  </p>
                </div>
                <div className="border border-[#E2E8F0] rounded-md p-3 bg-[#F8FAFC]">
                  <p className="text-[11px] font-mono text-[#64748B] uppercase">Buyer Share (55%)</p>
                  <p className="text-lg font-semibold text-[#0F172A] mt-0.5">
                    {formatInrFromPaise(splitRes.data.buyerPaise)}
                  </p>
                </div>
                <div className="border border-[#E2E8F0] rounded-md p-3 bg-[#F8FAFC]">
                  <p className="text-[11px] font-mono text-[#64748B] uppercase">Agency Share (45%)</p>
                  <p className="text-lg font-semibold text-[#0F172A] mt-0.5">
                    {formatInrFromPaise(splitRes.data.agencyPaise)}
                  </p>
                </div>
                <div className="border border-[#BBF7D0] rounded-md p-3 bg-[#F0FDF4]">
                  <p className="text-[11px] font-mono text-[#14532D] uppercase">Worker Deduction</p>
                  <p className="text-lg font-semibold text-[#14532D] mt-0.5">
                    {formatInrFromPaise(splitRes.data.workerPaise)}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E8F0] pt-3">
                <p className="text-xs text-[#475569]">
                  Zero-fee disqualifier:{' '}
                  <span className="font-mono font-semibold text-[#0F172A]">
                    {splitRes.data.disqualifiedZeroFee ? 'DISQUALIFIED (0 / 0 / 0)' : 'ELIGIBLE (55 / 45 / 0)'}
                  </span>
                </p>
                {isAdmin && selectedCase.status !== 'CLOSED' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleToggleDisqualified(!splitRes.data!.disqualifiedZeroFee)}
                    className="min-h-[44px] px-3 text-xs font-medium rounded-md border border-[#CBD5E1] bg-white text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-50"
                  >
                    {splitRes.data.disqualifiedZeroFee
                      ? 'Clear Zero-Fee Disqualifier'
                      : 'Mark Disqualified (0/0/0)'}
                  </button>
                )}
              </div>
            </div>
          ) : null}
        </div>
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
            emptyMessage="No worker fairness appeals found."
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
            <form
              onSubmit={(e) => void handleCreateAppeal(e)}
              className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3"
            >
              <h3 className="text-sm font-semibold text-[#0F172A]">Submit Worker Fairness Appeal (W-09)</h3>
              <div>
                <label htmlFor="appeal-kind" className="block text-xs font-medium text-[#334155] mb-1">
                  Appeal Kind
                </label>
                <select
                  id="appeal-kind"
                  value={newAppealKind}
                  onChange={(e) => setNewAppealKind(e.target.value as AppealKind)}
                  className="w-full min-h-[44px] px-3 text-xs border border-[#CBD5E1] rounded-md bg-white text-[#0F172A]"
                >
                  {APPEAL_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {k}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="appeal-reason" className="block text-xs font-medium text-[#334155] mb-1">
                  Reason (no raw PII or phone numbers)
                </label>
                <textarea
                  id="appeal-reason"
                  rows={2}
                  required
                  maxLength={300}
                  value={newAppealReason}
                  onChange={(e) => setNewAppealReason(e.target.value)}
                  placeholder="Describe why the rating, punctuality mark, or no-show flag should be reviewed"
                  className="w-full px-3 py-2 text-xs border border-[#CBD5E1] rounded-md bg-white text-[#0F172A]"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="min-h-[44px] px-4 text-xs font-medium text-white bg-[#0F172A] rounded-md hover:bg-[#1E293B] disabled:opacity-50"
              >
                Submit Appeal
              </button>
            </form>
          )}
        </div>
      )}
    </section>
  );
}

export default DisputesOpsPanel;
