/**
 * AtithiOps V14.65 — Wave N Read-Only Final Views Panel
 * (`O-09`, `C7`, `E-07`, `E-08`, `E3`, `E5`).
 * Lazy-loaded, strictly `previewData: null`, honest per-tab `LIVE PG16` badge, zero payout execution.
 */
import React, { useEffect, useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { FileCheck2 } from 'lucide-react';
import { DataTableShell } from './DataTableShell';
import { StatusPill, SurfaceCard, type StatusPillTone } from '../ui';
import { usePilotOpsResource } from '../hooks/usePilotOpsResource';
import type { ClientSessionUser } from '../domain/productApiClient';
import { formatInrPaise } from '../domain/waveLClient';
import {
  FINAL_VIEWS_LIVE_BADGE,
  FINAL_VIEWS_OFFLINE_BADGE,
  agencyPayoutLedgerResponseSchema,
  batchReadinessResponseSchema,
  commercialSolverResponseSchema,
  fetchAgencyPayoutLedger,
  fetchBatchReadiness,
  fetchCommercialSolver,
  fetchHandoverManifest,
  fetchThreeWayMatch,
  fetchUtrReconciliation,
  handoverManifestResponseSchema,
  threeWayMatchResponseSchema,
  utrReconciliationResponseSchema,
  type AgencyPayoutLedgerItem,
  type AgencyPayoutLedgerResponse,
  type BatchReadinessResponse,
  type CommercialSolverResponse,
  type HandoverManifestResponse,
  type ThreeWayMatchItem,
  type ThreeWayMatchResponse,
  type ThreeWayMatchStatus,
  type UtrReconciliationResponse,
} from '../domain/waveNClient';

export interface FinalViewsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
}

type FinalViewTab =
  | 'handover-manifest'
  | 'payout-ledger'
  | 'commercial-solver'
  | 'utr-reconciliation'
  | 'three-way-match'
  | 'batch-readiness';

const TABS: Array<{ id: FinalViewTab; label: string }> = [
  { id: 'handover-manifest', label: 'Handover Manifest (O-09)' },
  { id: 'payout-ledger', label: 'Payout Ledger (C7)' },
  { id: 'commercial-solver', label: 'Commercial Solver (E-07)' },
  { id: 'utr-reconciliation', label: 'UTR Recon (E-08)' },
  { id: 'three-way-match', label: '3-Way Match (E3)' },
  { id: 'batch-readiness', label: 'Batch Readiness (E5)' },
];

function shortTs(ts: string): string {
  return ts.slice(0, 16).replace('T', ' ');
}

function matchPillTone(status: ThreeWayMatchStatus): StatusPillTone {
  if (status === 'MATCHED') return 'success';
  if (status === 'HEADCOUNT_VARIANCE') return 'danger';
  return 'warn';
}

export function FinalViewsPanel({ authToken, authUser }: FinalViewsPanelProps) {
  const visibleTabs = useMemo(
    () =>
      authUser?.role === 'AGENCY'
        ? TABS.filter((t) => t.id === 'payout-ledger')
        : TABS,
    [authUser?.role]
  );

  const initialTab: FinalViewTab =
    authUser?.role === 'AGENCY' ? 'payout-ledger' : 'handover-manifest';
  const [activeTab, setActiveTab] = useState<FinalViewTab>(initialTab);
  const [cursor, setCursor] = useState<string | null>(null);

  useEffect(() => {
    if (visibleTabs.length > 0 && !visibleTabs.some((t) => t.id === activeTab)) {
      setActiveTab(visibleTabs[0].id);
      setCursor(null);
    }
  }, [visibleTabs, activeTab]);

  const isTabAllowed = visibleTabs.some((t) => t.id === activeTab);

  const handleTabChange = (next: FinalViewTab) => {
    if (!visibleTabs.some((t) => t.id === next)) return;
    setActiveTab(next);
    setCursor(null);
  };

  const manifestRes = usePilotOpsResource<HandoverManifestResponse>({
    authToken,
    enabled: Boolean(authToken && isTabAllowed && activeTab === 'handover-manifest'),
    resourceKey: 'wn-o09',
    loader: (t) => fetchHandoverManifest(t),
    schema: handoverManifestResponseSchema,
    previewData: null,
  });

  const ledgerRes = usePilotOpsResource<AgencyPayoutLedgerResponse>({
    authToken,
    enabled: Boolean(authToken && isTabAllowed && activeTab === 'payout-ledger'),
    resourceKey: `wn-c7|${cursor ?? ''}`,
    loader: (t) => fetchAgencyPayoutLedger(t, { limit: 20, cursor }),
    schema: agencyPayoutLedgerResponseSchema,
    previewData: null,
  });

  const solverRes = usePilotOpsResource<CommercialSolverResponse>({
    authToken,
    enabled: Boolean(authToken && isTabAllowed && activeTab === 'commercial-solver'),
    resourceKey: 'wn-e07',
    loader: (t) => fetchCommercialSolver(t),
    schema: commercialSolverResponseSchema,
    previewData: null,
  });

  const utrRes = usePilotOpsResource<UtrReconciliationResponse>({
    authToken,
    enabled: Boolean(authToken && isTabAllowed && activeTab === 'utr-reconciliation'),
    resourceKey: 'wn-e08',
    loader: (t) => fetchUtrReconciliation(t),
    schema: utrReconciliationResponseSchema,
    previewData: null,
  });

  const matchRes = usePilotOpsResource<ThreeWayMatchResponse>({
    authToken,
    enabled: Boolean(authToken && isTabAllowed && activeTab === 'three-way-match'),
    resourceKey: `wn-e3|${cursor ?? ''}`,
    loader: (t) => fetchThreeWayMatch(t, { limit: 20, cursor }),
    schema: threeWayMatchResponseSchema,
    previewData: null,
  });

  const batchRes = usePilotOpsResource<BatchReadinessResponse>({
    authToken,
    enabled: Boolean(authToken && isTabAllowed && activeTab === 'batch-readiness'),
    resourceKey: 'wn-e5',
    loader: (t) => fetchBatchReadiness(t),
    schema: batchReadinessResponseSchema,
    previewData: null,
  });

  const activeStatus =
    activeTab === 'handover-manifest'
      ? manifestRes.status
      : activeTab === 'payout-ledger'
        ? ledgerRes.status
        : activeTab === 'commercial-solver'
          ? solverRes.status
          : activeTab === 'utr-reconciliation'
            ? utrRes.status
            : activeTab === 'three-way-match'
              ? matchRes.status
              : batchRes.status;

  const isLive = activeStatus === 'live';

  const ledgerCols = useMemo<ColumnDef<AgencyPayoutLedgerItem, unknown>[]>(
    () => [
      {
        id: 'booking',
        header: 'Booking',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="text-xs font-medium text-[var(--ao-ink)]">
            {row.original.bookingTitle}
          </span>
        ),
      },
      {
        id: 'bookingStatus',
        header: 'Booking Status',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-[11px] text-[var(--ao-ink-soft)]">
            {row.original.bookingStatus}
          </span>
        ),
      },
      {
        id: 'rate',
        header: 'Rate / Seat',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-xs text-[var(--ao-ink)]">
            {formatInrPaise(row.original.quotedRatePaise)}
          </span>
        ),
      },
      {
        id: 'headcount',
        header: 'Seats',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-xs text-[var(--ao-ink)]">
            {row.original.headcount}
          </span>
        ),
      },
      {
        id: 'total',
        header: 'Accepted Total',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-xs font-semibold text-[var(--ao-ink)]">
            {formatInrPaise(row.original.estimatedTotalPaise)}
          </span>
        ),
      },
      {
        id: 'close',
        header: 'Shift Close',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-[11px] text-[var(--ao-ink-soft)]">
            {row.original.latestShiftCloseStatus ?? '—'}
          </span>
        ),
      },
      {
        id: 'created',
        header: 'Created',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-[11px] text-[var(--ao-muted)]">
            {shortTs(row.original.createdAt)}
          </span>
        ),
      },
    ],
    []
  );

  const matchCols = useMemo<ColumnDef<ThreeWayMatchItem, unknown>[]>(
    () => [
      {
        id: 'booking',
        header: 'Booking',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="text-xs font-medium text-[var(--ao-ink)]">
            {row.original.bookingTitle}
          </span>
        ),
      },
      {
        id: 'booked',
        header: 'Booked HC',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-xs text-[var(--ao-ink)]">
            {row.original.bookedHeadcount}
          </span>
        ),
      },
      {
        id: 'quoted',
        header: 'Quoted HC',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-xs text-[var(--ao-ink)]">
            {row.original.quotedHeadcount}
          </span>
        ),
      },
      {
        id: 'approved',
        header: 'Approved HC',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-xs text-[var(--ao-ink)]">
            {row.original.approvedHeadcount ?? '—'}
          </span>
        ),
      },
      {
        id: 'quotedAmt',
        header: 'Quoted Amt',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-xs text-[var(--ao-ink)]">
            {formatInrPaise(row.original.quotedTotalPaise)}
          </span>
        ),
      },
      {
        id: 'invoicedAmt',
        header: 'Invoiced Amt',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-xs text-[var(--ao-ink)]">
            {formatInrPaise(row.original.invoicedTotalPaise)}
          </span>
        ),
      },
      {
        id: 'matchStatus',
        header: 'Match Status',
        enableSorting: false,
        cell: ({ row }) => (
          <StatusPill
            tone={matchPillTone(row.original.matchStatus)}
            label={row.original.matchStatus}
            mono
          />
        ),
      },
    ],
    []
  );

  return (
    <section
      data-testid="final-views-panel"
      aria-label="Read-Only Handover Manifest, Agency Payout Ledger, Commercial Solver, UTR Reconciliation, 3-Way Match & Batch Readiness"
      className="space-y-5"
    >
      <SurfaceCard padding="md" elevation={1} className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <FileCheck2 className="w-4 h-4 text-[var(--ao-petrol)]" aria-hidden="true" />
              <h2 className="text-base font-semibold text-[var(--ao-ink)]">
                Handover, Recon &amp; Batch Readiness Views (Read-Only PG16)
              </h2>
            </div>
            <p className="text-xs text-[var(--ao-muted)]">
              Live PostgreSQL read-views covering handover manifest counts, accepted agency quotes,
              server-side commercial totals, UTR outbox status, 3-way match exceptions, and DBT
              batch readiness. Zero money movement and ₹0 worker fee enforced.
            </p>
          </div>
          <span data-testid="final-views-source-badge" className="inline-flex w-fit">
            <StatusPill
              tone={isLive ? 'success' : 'warn'}
              label={isLive ? FINAL_VIEWS_LIVE_BADGE : FINAL_VIEWS_OFFLINE_BADGE}
              showDot
              mono
            />
          </span>
        </div>

        <div
          role="tablist"
          aria-label="Final read-view tabs"
          className="flex flex-wrap gap-2 border-b border-[var(--ao-border)] pb-3"
        >
          {visibleTabs.map((t) => (
            <button
              key={t.id}
              role="tab"
              type="button"
              aria-selected={activeTab === t.id}
              onClick={() => handleTabChange(t.id)}
              className={`ao-focus min-h-11 px-3 text-xs font-medium rounded-[var(--ao-radius-md)] border transition-colors ${
                activeTab === t.id
                  ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                  : 'bg-[var(--ao-surface)] text-[var(--ao-ink-soft)] border-[var(--ao-border-control)] hover:bg-[var(--ao-hover-tint)]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {!authToken && (
          <div
            role="status"
            className="bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] text-[var(--ao-warn-fg)] rounded-[var(--ao-radius-md)] p-3 text-xs"
          >
            Sign in with a verified product session to load live PG16 final views. Zero synthetic
            rows are substituted offline.
          </div>
        )}
      </SurfaceCard>

      {activeTab === 'handover-manifest' && (
        <SurfaceCard padding="md" elevation={1} className="space-y-4">
          <div className="bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] text-[var(--ao-warn-fg)] rounded-[var(--ao-radius-md)] p-3 text-xs">
            {manifestRes.status === 'live' && manifestRes.data
              ? manifestRes.data.note
              : 'ZIP export & runbook download pending'}
          </div>
          {manifestRes.status === 'error' && (
            <div
              role="alert"
              className="bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] text-[var(--ao-danger-fg)] rounded-[var(--ao-radius-md)] p-3 text-xs"
            >
              {manifestRes.errorCode}: {manifestRes.error}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <MetricCard label="Bookings" value={manifestRes.status === 'live' && manifestRes.data ? String(manifestRes.data.bookingsCount) : '—'} />
            <MetricCard label="GST Invoices" value={manifestRes.status === 'live' && manifestRes.data ? String(manifestRes.data.invoicesCount) : '—'} />
            <MetricCard label="Approved Policies" value={manifestRes.status === 'live' && manifestRes.data ? String(manifestRes.data.policiesApprovedCount) : '—'} />
            <MetricCard label="City Launch Configs" value={manifestRes.status === 'live' && manifestRes.data ? String(manifestRes.data.citiesCount) : '—'} />
            <MetricCard label="Dispute Cases" value={manifestRes.status === 'live' && manifestRes.data ? String(manifestRes.data.disputesCount) : '—'} />
            <MetricCard label="Ops Records" value={manifestRes.status === 'live' && manifestRes.data ? String(manifestRes.data.opsRecordsCount) : '—'} />
          </div>
        </SurfaceCard>
      )}

      {activeTab === 'payout-ledger' && (
        <div className="space-y-3">
          <div className="bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] text-[var(--ao-warn-fg)] rounded-[var(--ao-radius-md)] p-3 text-xs">
            {ledgerRes.status === 'live' && ledgerRes.data
              ? ledgerRes.data.note
              : 'UTR bank statements pending live RazorpayX'}
          </div>
          <DataTableShell
            ariaLabel="Agency accepted quote payout ledger"
            testId="final-payout-ledger-table"
            data={ledgerRes.status === 'live' && ledgerRes.data ? ledgerRes.data.items : []}
            columns={ledgerCols}
            loading={ledgerRes.status === 'loading'}
            error={ledgerRes.status === 'error' ? `${ledgerRes.errorCode}: ${ledgerRes.error}` : null}
            emptyMessage="No accepted agency quotes found in this scope."
            nextCursor={ledgerRes.data?.nextCursor ?? null}
            onNextPage={() => ledgerRes.data?.nextCursor && setCursor(ledgerRes.data.nextCursor)}
            onRefresh={() => {
              setCursor(null);
              ledgerRes.reload();
            }}
          />
        </div>
      )}

      {activeTab === 'commercial-solver' && (
        <SurfaceCard padding="md" elevation={1} className="space-y-4">
          {solverRes.status === 'error' && (
            <div
              role="alert"
              className="bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] text-[var(--ao-danger-fg)] rounded-[var(--ao-radius-md)] p-3 text-xs"
            >
              {solverRes.errorCode}: {solverRes.error}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <MetricCard label="GST Invoices" value={solverRes.status === 'live' && solverRes.data ? String(solverRes.data.invoiceCount) : '—'} />
            <MetricCard label="Accepted Quotes" value={solverRes.status === 'live' && solverRes.data ? String(solverRes.data.acceptedQuotesCount) : '—'} />
            <MetricCard label="Total Taxable" value={solverRes.status === 'live' && solverRes.data ? formatInrPaise(solverRes.data.totalTaxablePaise) : '—'} />
            <MetricCard label="Total GST" value={solverRes.status === 'live' && solverRes.data ? formatInrPaise(solverRes.data.totalGstPaise) : '—'} />
            <MetricCard label="Total Billed" value={solverRes.status === 'live' && solverRes.data ? formatInrPaise(solverRes.data.totalBilledPaise) : '—'} />
            <MetricCard label="Accepted Quote Total" value={solverRes.status === 'live' && solverRes.data ? formatInrPaise(solverRes.data.quotedTotalPaise) : '—'} />
            <MetricCard label="Worker Fee Forever" value={solverRes.status === 'live' && solverRes.data ? formatInrPaise(solverRes.data.workerFeePaise) : '—'} accent="green" />
          </div>
        </SurfaceCard>
      )}

      {activeTab === 'utr-reconciliation' && (
        <SurfaceCard padding="md" elevation={1} className="space-y-4">
          <div className="bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] text-[var(--ao-warn-fg)] rounded-[var(--ao-radius-md)] p-3 text-xs">
            {utrRes.status === 'live' && utrRes.data
              ? utrRes.data.note
              : 'Bank statement UTR feed pending live RazorpayX'}
          </div>
          {utrRes.status === 'live' && utrRes.data && !utrRes.data.payoutOutboxAccessible && (
            <div
              role="status"
              className="bg-[var(--ao-petrol-tint)] border border-[var(--ao-petrol-border)] text-[var(--ao-petrol-dark)] rounded-[var(--ao-radius-md)] p-3 text-xs"
            >
              Legacy payout outbox table is not granted SELECT to the active DB role — showing zeroed outbox counters alongside live shift-close counts.
            </div>
          )}
          {utrRes.status === 'error' && (
            <div
              role="alert"
              className="bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] text-[var(--ao-danger-fg)] rounded-[var(--ao-radius-md)] p-3 text-xs"
            >
              {utrRes.errorCode}: {utrRes.error}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <MetricCard label="Outbox Pending" value={utrRes.status === 'live' && utrRes.data ? String(utrRes.data.payoutOutbox.pending) : '—'} />
            <MetricCard label="Outbox Dispatching" value={utrRes.status === 'live' && utrRes.data ? String(utrRes.data.payoutOutbox.dispatching) : '—'} />
            <MetricCard label="Outbox Retry Wait" value={utrRes.status === 'live' && utrRes.data ? String(utrRes.data.payoutOutbox.retryWait) : '—'} />
            <MetricCard label="Outbox Succeeded" value={utrRes.status === 'live' && utrRes.data ? String(utrRes.data.payoutOutbox.succeeded) : '—'} accent="green" />
            <MetricCard label="Outbox Dead Letter" value={utrRes.status === 'live' && utrRes.data ? String(utrRes.data.payoutOutbox.deadLetter) : '—'} />
            <MetricCard label="Rows With UTR" value={utrRes.status === 'live' && utrRes.data ? String(utrRes.data.payoutOutbox.withUtrCount) : '—'} />
            <MetricCard
              label="Shift Closes (Sub/Appr/Disp)"
              value={
                utrRes.status === 'live' && utrRes.data
                  ? `${utrRes.data.financeShiftCloses.submitted} / ${utrRes.data.financeShiftCloses.financeApproved} / ${utrRes.data.financeShiftCloses.disputed}`
                  : '—'
              }
            />
          </div>
        </SurfaceCard>
      )}

      {activeTab === 'three-way-match' && (
        <DataTableShell
          ariaLabel="Per-booking three-way match exception viewer"
          testId="final-three-way-match-table"
          data={matchRes.status === 'live' && matchRes.data ? matchRes.data.items : []}
          columns={matchCols}
          loading={matchRes.status === 'loading'}
          error={matchRes.status === 'error' ? `${matchRes.errorCode}: ${matchRes.error}` : null}
          emptyMessage="No bookings found for three-way match reconciliation."
          nextCursor={matchRes.data?.nextCursor ?? null}
          onNextPage={() => matchRes.data?.nextCursor && setCursor(matchRes.data.nextCursor)}
          onRefresh={() => {
            setCursor(null);
            matchRes.reload();
          }}
        />
      )}

      {activeTab === 'batch-readiness' && (
        <SurfaceCard padding="md" elevation={1} className="space-y-4">
          <div className="bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] text-[var(--ao-warn-fg)] rounded-[var(--ao-radius-md)] p-3 text-xs">
            Execution status: <strong>PENDING_EXTERNAL_RAZORPAYX</strong> — read-only readiness
            count only; zero money movement occurs in this view.
          </div>
          {batchRes.status === 'error' && (
            <div
              role="alert"
              className="bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] text-[var(--ao-danger-fg)] rounded-[var(--ao-radius-md)] p-3 text-xs"
            >
              {batchRes.errorCode}: {batchRes.error}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <MetricCard label="Finance Approved Closes" value={batchRes.status === 'live' && batchRes.data ? String(batchRes.data.financeApprovedCount) : '—'} accent="green" />
            <MetricCard label="Approved Headcount Total" value={batchRes.status === 'live' && batchRes.data ? String(batchRes.data.financeApprovedHeadcountTotal) : '—'} />
            <MetricCard label="Submitted Pending" value={batchRes.status === 'live' && batchRes.data ? String(batchRes.data.submittedPendingCount) : '—'} />
            <MetricCard label="Disputed Closes" value={batchRes.status === 'live' && batchRes.data ? String(batchRes.data.disputedCount) : '—'} />
          </div>
        </SurfaceCard>
      )}
    </section>
  );
}

function MetricCard({
  label,
  value,
  accent,
}: {
  label: string;
  value: string;
  accent?: 'green';
}) {
  return (
    <div
      className={`border rounded-[var(--ao-radius-md)] p-3 ${
        accent === 'green'
          ? 'border-[var(--ao-success-border)] bg-[var(--ao-success-bg)]'
          : 'border-[var(--ao-border)] bg-[var(--ao-tonal-soft)]'
      }`}
    >
      <p className="text-[11px] font-mono text-[var(--ao-muted)] uppercase">{label}</p>
      <p
        className={`text-sm font-semibold mt-1 font-mono tabular-nums break-all ${
          accent === 'green' ? 'text-[var(--ao-success-fg)]' : 'text-[var(--ao-ink)]'
        }`}
      >
        {value}
      </p>
    </div>
  );
}

export default FinalViewsPanel;
