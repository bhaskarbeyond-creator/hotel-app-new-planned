/**
 * AtithiOps V14.61 — Wave J Read-Only Finance Reconciliation & Ledger Reporting Panel
 * (Lazy-Loaded, Live-First PG16, ADMIN-Only)
 *
 * Honesty contract:
 *   - Strictly `previewData: null` — zero synthetic numbers displayed as live.
 *   - `LIVE PG16` badge reflects strictly the active tab's `status === 'live'`.
 *   - Displays `—` (never `₹0`) while loading, signed out, or on error/403.
 *   - All amounts come from real PostgreSQL aggregates (`source: 'PG16_LIVE'`).
 */
import React, { useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { BarChart3, ShieldAlert } from 'lucide-react';
import { DataTableShell } from './DataTableShell';
import { GstSplitDonut, SettlementWaterfall, StatusPill, SurfaceCard } from '../ui';
import { usePilotOpsResource } from '../hooks/usePilotOpsResource';
import type { ClientSessionUser } from '../domain/productApiClient';
import {
  FINANCE_LIVE_BADGE,
  FINANCE_OFFLINE_BADGE,
  cashflowReserveSchema,
  deadLetterReviewSchema,
  deferredScheduleSchema,
  eventProfitabilitySchema,
  fetchCashflowReserve,
  fetchDeadLetterReview,
  fetchDeferredSchedule,
  fetchEventProfitability,
  fetchTaxBreakdown,
  fetchTrialBalance,
  formatInrPaise,
  taxBreakdownSchema,
  trialBalanceSchema,
  type CashflowReserveReport,
  type DeadLetterNotifItem,
  type DeadLetterReviewReport,
  type DeferredScheduleItem,
  type DeferredScheduleReport,
  type EventProfitabilityItem,
  type EventProfitabilityReport,
  type TaxBreakdownItem,
  type TaxBreakdownReport,
  type TrialBalanceReport,
} from '../domain/waveJClient';

export interface FinanceReportsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
}

type FinanceTab =
  | 'trial-balance'
  | 'deferred-schedule'
  | 'tax-breakdown'
  | 'dead-letter'
  | 'cashflow'
  | 'profitability';

const TABS: Array<{ id: FinanceTab; label: string }> = [
  { id: 'trial-balance', label: 'Trial Balance' },
  { id: 'deferred-schedule', label: 'Deferred Schedule' },
  { id: 'tax-breakdown', label: 'Tax Breakdown' },
  { id: 'dead-letter', label: 'Dead-Letter Review' },
  { id: 'cashflow', label: 'Cash-Flow Reserve' },
  { id: 'profitability', label: 'Event Profitability' },
];

export function FinanceReportsPanel({ authToken, authUser }: FinanceReportsPanelProps) {
  const isAdmin = authUser?.role === 'ADMIN';
  const [activeTab, setActiveTab] = useState<FinanceTab>('trial-balance');
  const [dlqCursor, setDlqCursor] = useState<string | null>(null);
  const [profCursor, setProfCursor] = useState<string | null>(null);
  const [profSortKey, setProfSortKey] = useState<string>('createdAt');
  const [profSortDir, setProfSortDir] = useState<'asc' | 'desc'>('desc');

  const tbRes = usePilotOpsResource<TrialBalanceReport>({
    authToken,
    enabled: Boolean(authToken && isAdmin && activeTab === 'trial-balance'),
    resourceKey: 'fin-trial-balance',
    loader: (token) => fetchTrialBalance(token),
    schema: trialBalanceSchema,
    previewData: null,
  });

  const defRes = usePilotOpsResource<DeferredScheduleReport>({
    authToken,
    enabled: Boolean(authToken && isAdmin && activeTab === 'deferred-schedule'),
    resourceKey: 'fin-deferred-schedule',
    loader: (token) => fetchDeferredSchedule(token),
    schema: deferredScheduleSchema,
    previewData: null,
  });

  const taxRes = usePilotOpsResource<TaxBreakdownReport>({
    authToken,
    enabled: Boolean(authToken && isAdmin && activeTab === 'tax-breakdown'),
    resourceKey: 'fin-tax-breakdown',
    loader: (token) => fetchTaxBreakdown(token),
    schema: taxBreakdownSchema,
    previewData: null,
  });

  const dlqRes = usePilotOpsResource<DeadLetterReviewReport>({
    authToken,
    enabled: Boolean(authToken && isAdmin && activeTab === 'dead-letter'),
    resourceKey: `fin-dlq|${dlqCursor ?? ''}`,
    loader: (token) => fetchDeadLetterReview(token, { limit: 20, cursor: dlqCursor }),
    schema: deadLetterReviewSchema,
    previewData: null,
  });

  const cfRes = usePilotOpsResource<CashflowReserveReport>({
    authToken,
    enabled: Boolean(authToken && isAdmin && activeTab === 'cashflow'),
    resourceKey: 'fin-cashflow-reserve',
    loader: (token) => fetchCashflowReserve(token),
    schema: cashflowReserveSchema,
    previewData: null,
  });

  const profRes = usePilotOpsResource<EventProfitabilityReport>({
    authToken,
    enabled: Boolean(authToken && isAdmin && activeTab === 'profitability'),
    resourceKey: `fin-profitability|${profSortKey}|${profSortDir}|${profCursor ?? ''}`,
    loader: (token) =>
      fetchEventProfitability(token, {
        sort: profSortKey,
        dir: profSortDir,
        limit: 20,
        cursor: profCursor,
      }),
    schema: eventProfitabilitySchema,
    previewData: null,
  });

  const activeStatus =
    activeTab === 'trial-balance'
      ? tbRes.status
      : activeTab === 'deferred-schedule'
        ? defRes.status
        : activeTab === 'tax-breakdown'
          ? taxRes.status
          : activeTab === 'dead-letter'
            ? dlqRes.status
            : activeTab === 'cashflow'
              ? cfRes.status
              : profRes.status;

  const activeTabIsLive = activeStatus === 'live';

  const deferredCols: ColumnDef<DeferredScheduleItem, unknown>[] = useMemo(
    () => [
      { id: 'fyCode', header: 'FY Code', enableSorting: false, cell: ({ row }) => <span className="font-mono tabular-nums text-xs text-[var(--ao-ink)]">{row.original.fyCode}</span> },
      { id: 'issueMonth', header: 'Month', enableSorting: false, cell: ({ row }) => <span className="font-mono tabular-nums text-xs text-[var(--ao-ink)]">{row.original.issueMonth}</span> },
      { id: 'invoiceCount', header: 'Invoices', enableSorting: false, cell: ({ row }) => <span className="font-mono tabular-nums text-xs text-[var(--ao-ink)]">{row.original.invoiceCount}</span> },
      { id: 'taxablePaise', header: 'Taxable', enableSorting: false, cell: ({ row }) => <span className="font-mono tabular-nums text-xs text-[var(--ao-ink)]">{formatInrPaise(row.original.taxablePaise)}</span> },
      { id: 'gstPaise', header: 'GST', enableSorting: false, cell: ({ row }) => <span className="font-mono tabular-nums text-xs text-[var(--ao-ink)]">{formatInrPaise(row.original.gstPaise)}</span> },
      { id: 'totalPaise', header: 'Total', enableSorting: false, cell: ({ row }) => <span className="font-mono tabular-nums text-xs font-semibold text-[var(--ao-ink)]">{formatInrPaise(row.original.totalPaise)}</span> },
    ],
    []
  );

  const taxCols: ColumnDef<TaxBreakdownItem, unknown>[] = useMemo(
    () => [
      { id: 'sacCode', header: 'SAC Code', enableSorting: false, cell: ({ row }) => <span className="font-mono tabular-nums text-xs text-[var(--ao-ink)]">{row.original.sacCode}</span> },
      { id: 'rateBucket', header: 'GST Slab', enableSorting: false, cell: ({ row }) => <span className="font-mono tabular-nums text-xs text-[var(--ao-ink)]">{row.original.rateBucket}</span> },
      { id: 'invoiceCount', header: 'Invoices', enableSorting: false, cell: ({ row }) => <span className="font-mono tabular-nums text-xs text-[var(--ao-ink)]">{row.original.invoiceCount}</span> },
      { id: 'taxablePaise', header: 'Taxable', enableSorting: false, cell: ({ row }) => <span className="font-mono tabular-nums text-xs text-[var(--ao-ink)]">{formatInrPaise(row.original.taxablePaise)}</span> },
      { id: 'gstPaise', header: 'GST', enableSorting: false, cell: ({ row }) => <span className="font-mono tabular-nums text-xs font-semibold text-[var(--ao-ink)]">{formatInrPaise(row.original.gstPaise)}</span> },
    ],
    []
  );

  const dlqCols: ColumnDef<DeadLetterNotifItem, unknown>[] = useMemo(
    () => [
      { id: 'templateKey', header: 'Template Key', enableSorting: false, cell: ({ row }) => <span className="font-mono text-xs text-[var(--ao-ink)]">{row.original.templateKey}</span> },
      { id: 'purpose', header: 'Purpose', enableSorting: false, cell: ({ row }) => <span className="text-xs text-[var(--ao-ink)]">{row.original.purpose}</span> },
      { id: 'locale', header: 'Locale', enableSorting: false, cell: ({ row }) => <span className="font-mono text-xs text-[var(--ao-ink)]">{row.original.locale}</span> },
      { id: 'attempts', header: 'Attempts', enableSorting: false, cell: ({ row }) => <span className="font-mono tabular-nums text-xs text-[var(--ao-ink)]">{row.original.attempts} / {row.original.maxAttempts}</span> },
      { id: 'updatedAt', header: 'Updated', enableSorting: false, cell: ({ row }) => <span className="font-mono tabular-nums text-[11px] text-[var(--ao-muted)]">{row.original.updatedAt.slice(0, 19).replace('T', ' ')}</span> },
    ],
    []
  );

  const profCols: ColumnDef<EventProfitabilityItem, unknown>[] = useMemo(
    () => [
      {
        id: 'title',
        header: 'Booking',
        enableSorting: false,
        cell: ({ row }) => (
          <div className="min-w-[180px]">
            <p className="text-xs font-medium text-[var(--ao-ink)]">{row.original.title}</p>
            <p className="text-[11px] font-mono tabular-nums text-[var(--ao-muted)]">
              {row.original.roleCode} · {row.original.headcount} seats
            </p>
          </div>
        ),
      },
      { id: 'status', header: 'Status', enableSorting: true, cell: ({ row }) => <span className="font-mono text-[11px] text-[var(--ao-ink-soft)]">{row.original.bookingStatus}</span> },
      { id: 'netBilled', header: 'Net Billed', enableSorting: false, cell: ({ row }) => <span className="font-mono tabular-nums text-xs font-semibold text-[var(--ao-ink)]">{formatInrPaise(row.original.netBilledPaise)}</span> },
      {
        id: 'recovery',
        header: '55/45 Recovery (Worker: not applicable)',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-[11px] text-[var(--ao-muted)]">
            B:{formatInrPaise(row.original.buyerRecoveryPaise)} / A:{formatInrPaise(row.original.agencyRecoveryPaise)}
          </span>
        ),
      },
      {
        id: 'close',
        header: 'Shift Close',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-[11px] text-[var(--ao-muted)]">
            {row.original.latestCloseStatus
              ? `${row.original.latestCloseStatus} (${row.original.latestApprovedHeadcount ?? '—'})`
              : '—'}
          </span>
        ),
      },
    ],
    []
  );

  return (
    <section
      data-testid="finance-reports-panel"
      aria-label="Read-Only Finance Reconciliation & Ledger Reporting"
      className="space-y-5"
    >
      <SurfaceCard padding="md" elevation={1} className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="space-y-1">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ao-muted)]">
              Finance &amp; GST · Read-Only Ledger Reconciliation
            </span>
            <div className="flex items-center gap-2">
              <BarChart3 className="w-5 h-5 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
              <h2 className="font-display text-xl font-semibold tracking-tight text-[var(--ao-ink)]">
                Finance Reconciliation &amp; Ledger Reports
              </h2>
            </div>
            <p className="text-xs text-[var(--ao-muted)]">
              Live PostgreSQL aggregates over GST invoices, adjustment notes, closed-system service
              credits, disputes, outbox failures, and bookings. No payouts or writes execute here.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <StatusPill tone="success" label="Worker Fee: ₹0" mono />
            <span data-testid="finance-reports-source-badge" className="inline-flex w-fit">
              <StatusPill
                tone={activeTabIsLive ? 'success' : 'warn'}
                label={activeTabIsLive ? FINANCE_LIVE_BADGE : FINANCE_OFFLINE_BADGE}
                showDot
                mono
              />
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-ink-soft)]">
          <span>
            <strong>Tally Export:</strong> Formula-safe CSV export is available in Day-One Ops. Direct Tally API sync is pending integration.
          </span>
          <StatusPill tone="petrol" label="18% CGST / SGST · Formula-Safe CSV" mono />
        </div>

        <div role="tablist" aria-label="Finance report views" className="flex flex-wrap gap-2 border-b border-[var(--ao-border)] pb-3">
          {TABS.map((t) => (
            <button
              key={t.id}
              role="tab"
              type="button"
              aria-selected={activeTab === t.id}
              onClick={() => setActiveTab(t.id)}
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
          <div role="status" className="bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] text-[var(--ao-warn-fg)] rounded-[var(--ao-radius-md)] p-3 text-xs">
            Sign in with an ADMIN product session to load live PG16 reconciliation figures.
            Zero synthetic balances are displayed offline.
          </div>
        )}
        {authToken && !isAdmin && (
          <div role="alert" className="bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] text-[var(--ao-danger-fg)] rounded-[var(--ao-radius-md)] p-3 text-xs flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Finance reconciliation reports are restricted to ADMIN role (403 FORBIDDEN).</span>
          </div>
        )}
      </SurfaceCard>

      {activeTab === 'trial-balance' && (
        <SurfaceCard padding="md" elevation={1} className="space-y-4">
          {tbRes.status === 'error' && (
            <div role="alert" className="bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] text-[var(--ao-danger-fg)] rounded-[var(--ao-radius-md)] p-3 text-xs">
              {tbRes.errorCode}: {tbRes.error}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <MetricCard label="Invoices Taxable" value={tbRes.status === 'live' && tbRes.data ? formatInrPaise(tbRes.data.invoices.taxablePaise) : '—'} />
            <MetricCard label="Invoices GST" value={tbRes.status === 'live' && tbRes.data ? formatInrPaise(tbRes.data.invoices.gstPaise) : '—'} />
            <MetricCard label="Invoices Total" value={tbRes.status === 'live' && tbRes.data ? formatInrPaise(tbRes.data.invoices.totalPaise) : '—'} />
            <MetricCard
              label="GST Balance Check"
              value={tbRes.status === 'live' && tbRes.data ? (tbRes.data.balanced ? 'BALANCED' : 'MISMATCH') : '—'}
              accent={tbRes.status === 'live' && tbRes.data?.balanced ? 'green' : undefined}
            />
            <MetricCard label="Credit Notes (CN)" value={tbRes.status === 'live' && tbRes.data ? formatInrPaise(tbRes.data.adjustmentNotes.creditNotesPaise) : '—'} />
            <MetricCard label="Debit Notes (DN)" value={tbRes.status === 'live' && tbRes.data ? formatInrPaise(tbRes.data.adjustmentNotes.debitNotesPaise) : '—'} />
            <MetricCard label="Service Credits Net" value={tbRes.status === 'live' && tbRes.data ? formatInrPaise(tbRes.data.serviceCredits.netSignedPaise) : '—'} />
            <MetricCard
              label="Worker Fee Deductions"
              value={tbRes.status === 'live' && tbRes.data ? formatInrPaise(tbRes.data.disputes.workerFeeDeductionPaise) : '—'}
              accent="green"
            />
          </div>
          {tbRes.status === 'live' && tbRes.data ? (
            <>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2">
                <SettlementWaterfall
                  mode="invoice"
                  title="Invoice Value Bridge (live PG16 paise)"
                  basePayoutPaise={tbRes.data.invoices.taxablePaise}
                  gstPaise={tbRes.data.invoices.gstPaise}
                  workerFeePaise={0}
                />
                <GstSplitDonut
                  label="Illustrative equal-split GST view (pending authoritative line-item tax breakup)"
                  illustrative
                  taxableAmountPaise={tbRes.data.invoices.taxablePaise}
                  gstRateBps={
                    tbRes.data.invoices.taxablePaise > 0
                      ? Math.round((tbRes.data.invoices.gstPaise / tbRes.data.invoices.taxablePaise) * 10000)
                      : 1800
                  }
                />
              </div>
              <p className="text-[11px] font-mono tabular-nums text-[var(--ao-muted)]">
                Source: {tbRes.data.source} · Generated {tbRes.data.generatedAt}
              </p>
            </>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2">
              <div className="border border-[var(--ao-border)] rounded-[var(--ao-radius-md)] p-4 bg-[var(--ao-tonal-soft)] space-y-1">
                <p className="text-xs font-semibold text-[var(--ao-ink)]">Invoice Value Bridge</p>
                <p className="text-xs text-[var(--ao-muted)]">
                  Connect live PG16 as Admin to render taxable invoice value + GST = total invoiced, with ₹0 worker fee noted separately.
                </p>
              </div>
              <div className="border border-[var(--ao-border)] rounded-[var(--ao-radius-md)] p-4 bg-[var(--ao-tonal-soft)] space-y-1">
                <p className="text-xs font-semibold text-[var(--ao-ink)]">
                  Illustrative equal-split GST view (pending authoritative line-item tax breakup)
                </p>
                <p className="text-xs text-[var(--ao-muted)]">
                  No synthetic revenue ratios displayed offline — live invoice taxable bases populate this illustrative split automatically.
                </p>
              </div>
            </div>
          )}
        </SurfaceCard>
      )}

      {activeTab === 'deferred-schedule' && (
        <div className="space-y-4">
          <SurfaceCard padding="sm" elevation={1}>
            <MetricCard
              label="Open / Active Bookings"
              value={defRes.status === 'live' && defRes.data ? String(defRes.data.openBookingsCount) : '—'}
            />
          </SurfaceCard>
          <DataTableShell
            ariaLabel="Deferred revenue and invoice schedule by FY month"
            testId="finance-deferred-table"
            data={defRes.status === 'live' && defRes.data ? defRes.data.items : []}
            columns={deferredCols}
            loading={defRes.status === 'loading'}
            error={defRes.status === 'error' ? `${defRes.errorCode}: ${defRes.error}` : null}
            emptyMessage="No GST invoices recorded in this tenant yet."
            onRefresh={() => defRes.reload()}
          />
        </div>
      )}

      {activeTab === 'tax-breakdown' && (
        <div className="space-y-4">
          <div className="bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] text-[var(--ao-warn-fg)] rounded-[var(--ao-radius-md)] p-3 text-xs">
            {taxRes.status === 'live' && taxRes.data
              ? taxRes.data.disclaimer
              : 'TDS/TCS statutory rates pending signed CA confirmation'}
          </div>
          <DataTableShell
            ariaLabel="GST tax breakdown by SAC and rate slab"
            testId="finance-tax-table"
            data={taxRes.status === 'live' && taxRes.data ? taxRes.data.items : []}
            columns={taxCols}
            loading={taxRes.status === 'loading'}
            error={taxRes.status === 'error' ? `${taxRes.errorCode}: ${taxRes.error}` : null}
            emptyMessage="No GST invoice tax buckets recorded yet."
            onRefresh={() => taxRes.reload()}
          />
        </div>
      )}

      {activeTab === 'dead-letter' && (
        <div className="space-y-4">
          <div className="bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] text-[var(--ao-ink-soft)] rounded-[var(--ao-radius-md)] p-3 text-xs">
            {dlqRes.status === 'live' && dlqRes.data
              ? `${dlqRes.data.note} · Legacy payout_outbox accessible: ${dlqRes.data.payoutOutboxAccessible ? `YES (${dlqRes.data.payoutDeadLetters.length} DEAD_LETTER)` : 'NO'}`
              : 'Live RazorpayX payout execution pending'}
          </div>
          <DataTableShell
            ariaLabel="Failed notification outbox dead-letter queue"
            testId="finance-dlq-table"
            data={dlqRes.status === 'live' && dlqRes.data ? dlqRes.data.items : []}
            columns={dlqCols}
            loading={dlqRes.status === 'loading'}
            error={dlqRes.status === 'error' ? `${dlqRes.errorCode}: ${dlqRes.error}` : null}
            emptyMessage="No failed notification outbox rows found."
            nextCursor={dlqRes.data?.nextCursor ?? null}
            onNextPage={() => {
              if (dlqRes.data?.nextCursor) setDlqCursor(dlqRes.data.nextCursor);
            }}
            onRefresh={() => {
              setDlqCursor(null);
              dlqRes.reload();
            }}
          />
        </div>
      )}

      {activeTab === 'cashflow' && (
        <SurfaceCard padding="md" elevation={1} className="space-y-4">
          {cfRes.status === 'error' && (
            <div role="alert" className="bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] text-[var(--ao-danger-fg)] rounded-[var(--ao-radius-md)] p-3 text-xs">
              {cfRes.errorCode}: {cfRes.error}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <MetricCard
              label="Net Billed (Inv + DN - CN)"
              value={cfRes.status === 'live' && cfRes.data ? formatInrPaise(cfRes.data.netBilledPaise) : '—'}
            />
            <MetricCard
              label="Service Credits Liability"
              value={cfRes.status === 'live' && cfRes.data ? formatInrPaise(cfRes.data.outstandingCreditsLiabilityPaise) : '—'}
            />
            <MetricCard
              label="Open Dispute Exposure"
              value={cfRes.status === 'live' && cfRes.data ? formatInrPaise(cfRes.data.openDisputeExposurePaise) : '—'}
            />
          </div>
          <p className="text-[11px] font-mono text-[var(--ao-muted)]">
            {cfRes.status === 'live' && cfRes.data
              ? `${cfRes.data.note} · Source: ${cfRes.data.source}`
              : 'Commercial ledger position only — live bank balance integration not connected'}
          </p>
        </SurfaceCard>
      )}

      {activeTab === 'profitability' && (
        <DataTableShell
          ariaLabel="Event-level booking profitability and shortfall reconciliation"
          testId="finance-profitability-table"
          data={profRes.status === 'live' && profRes.data ? profRes.data.items : []}
          columns={profCols}
          loading={profRes.status === 'loading'}
          error={profRes.status === 'error' ? `${profRes.errorCode}: ${profRes.error}` : null}
          emptyMessage="No bookings found for profitability reconciliation."
          sortKey={profSortKey}
          sortDir={profSortDir}
          onSortChange={(k, d) => {
            setProfSortKey(k);
            setProfSortDir(d);
            setProfCursor(null);
          }}
          nextCursor={profRes.data?.nextCursor ?? null}
          onNextPage={() => {
            if (profRes.data?.nextCursor) setProfCursor(profRes.data.nextCursor);
          }}
          onRefresh={() => {
            setProfCursor(null);
            profRes.reload();
          }}
        />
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
        className={`text-lg font-semibold mt-0.5 font-mono tabular-nums ${
          accent === 'green' ? 'text-[var(--ao-success-fg)]' : 'text-[var(--ao-ink)]'
        }`}
      >
        {value}
      </p>
    </div>
  );
}

export default FinanceReportsPanel;
