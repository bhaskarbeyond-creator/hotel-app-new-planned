import React, { useId, useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { ArrowRightLeft } from 'lucide-react';
import { DataTableShell } from '../../DataTableShell';
import { SurfaceCard } from '../../../ui';
import { usePilotOpsResource } from '../../../hooks/usePilotOpsResource';
import type { ClientSessionUser } from '../../../domain/productApiClient';
import {
  fetchWorkerEarningsSummary,
  workerEarningsSummarySchema,
  type WorkerEarningsSummary,
} from '../../../domain/waveKClient';
import {
  fetchWorkerEarningsStatus,
  fetchWorkerPayoutTracker,
  payoutTrackerListSchema,
  sumWorkerEarningsStatusPaise,
  workerEarningsStatusListSchema,
  type PayoutTrackerItem,
  type PayoutTrackerList,
} from '../../../domain/waveSClient';
import { useFeatureText } from '../../../i18n/useFeatureText';
import {
  MaskedPaymentRefCell,
  PAYMENTS_LIVE_BADGE,
  PAYMENTS_OFFLINE_BADGE,
  PaymentStatusText,
  PaymentSummaryCell,
  PaymentsErrorBanner,
  PaymentsRoleGuardBanner,
  PaymentsSignInNotice,
  ZeroFeeDbtInvariantStrip,
  computeWorkerNetDbtPaise,
  formatBigIntInrPaise,
  formatPaymentsResourceError,
  resolveProviderSettlementStatus,
  shortPaymentTs,
  sumBigIntPaise,
  type ProviderSettlementDisplayStatus,
} from './paymentsShared';

export interface WorkerEarningsStatusPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
}

type TrackerFilter = 'ALL' | 'PENDING_PROVIDER' | 'FAILED';

interface WorkerPaymentStatusRow extends PayoutTrackerItem {
  providerDisplayStatus: ProviderSettlementDisplayStatus;
}

export function WorkerEarningsStatusPanel({
  authToken,
  authUser,
}: WorkerEarningsStatusPanelProps) {
  const headingId = useId();
  const ft = useFeatureText();
  const [cursor, setCursor] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<TrackerFilter>('ALL');

  const isAllowed = authUser?.role === 'WORKER' || authUser?.role === 'ADMIN';
  const canQuery = Boolean(authToken && isAllowed);

  const payoutRes = usePilotOpsResource<PayoutTrackerList>({
    authToken: canQuery ? authToken : null,
    enabled: canQuery,
    resourceKey: `gm25-worker-status-dbt|${authUser?.sub ?? 'anon'}|${cursor ?? ''}`,
    loader: (tok) => fetchWorkerPayoutTracker(tok, { limit: 25, cursor, dir: 'desc' }),
    schema: payoutTrackerListSchema,
    previewData: null,
  });

  const summaryRes = usePilotOpsResource<WorkerEarningsSummary>({
    authToken: canQuery ? authToken : null,
    enabled: canQuery,
    resourceKey: `gm25-worker-status-sum|${authUser?.sub ?? 'anon'}`,
    loader: (tok) => fetchWorkerEarningsSummary(tok),
    schema: workerEarningsSummarySchema,
    previewData: null,
  });

  // The real /api/v1/pending/worker/earnings/status binding. Session-generation fencing and stale-response
  // discarding come from usePilotOpsResource (its sessionGenRef wipes prior-session data the moment authToken
  // changes or clears), and previewData stays null so an offline, forbidden or schema-invalid answer can
  // never render numbers.
  const earningsStatusRes = usePilotOpsResource({
    authToken: canQuery ? authToken : null,
    enabled: canQuery,
    resourceKey: `gm25-earnings-status|${authUser?.sub ?? 'anon'}`,
    loader: (tok) => fetchWorkerEarningsStatus(tok, { limit: 25 }),
    schema: workerEarningsStatusListSchema,
    previewData: null,
  });
  const earningsStatusLive = earningsStatusRes.status === 'live';
  const earningsStatusTotals = useMemo(
    () => (earningsStatusLive ? sumWorkerEarningsStatusPaise(earningsStatusRes.data) : null),
    [earningsStatusLive, earningsStatusRes.data]
  );

  const liveSettlementEnabled = payoutRes.data?.liveSettlementEnabled ?? false;

  const rows = useMemo<WorkerPaymentStatusRow[]>(() => {
    const items = payoutRes.status === 'live' && payoutRes.data ? payoutRes.data.items : [];
    return items.map((item) => ({
      ...item,
      providerDisplayStatus: resolveProviderSettlementStatus(
        item.status,
        liveSettlementEnabled,
        item.utrMasked
      ),
    }));
  }, [liveSettlementEnabled, payoutRes.data, payoutRes.status]);

  const filteredRows = useMemo(() => {
    if (statusFilter === 'ALL') return rows;
    if (statusFilter === 'FAILED') {
      return rows.filter((r) => r.providerDisplayStatus === 'TRANSFER FAILED — RETRY QUEUED');
    }
    return rows.filter((r) => r.providerDisplayStatus === 'PENDING PROVIDER CONFIRMATION');
  }, [rows, statusFilter]);

  const metrics = useMemo(() => {
    const pendingRows = rows.filter(
      (r) => r.providerDisplayStatus === 'PENDING PROVIDER CONFIRMATION'
    );
    const failedRows = rows.filter(
      (r) => r.providerDisplayStatus === 'TRANSFER FAILED — RETRY QUEUED'
    );
    const rowNet = (r: WorkerPaymentStatusRow) =>
      computeWorkerNetDbtPaise(r.grossAmountPaise, r.bonusPaise ?? 0).netDbtPaise;

    return {
      pendingDbtPaise: sumBigIntPaise(pendingRows, rowNet),
      failedCount: failedRows.length,
      totalCount: rows.length,
    };
  }, [rows]);

  const columns = useMemo<ColumnDef<WorkerPaymentStatusRow, unknown>[]>(
    () => [
      {
        id: 'shiftCloseId',
        header: 'Shift Close Linkage',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs text-[var(--ao-ink-soft)]">
            {row.original.shiftCloseId
              ? `CLOSE-${row.original.shiftCloseId.slice(0, 8).toUpperCase()}`
              : 'PENDING SHIFT CLOSE'}
          </span>
        ),
      },
      {
        id: 'netDbtPaise',
        header: 'Direct DBT Amount',
        enableSorting: false,
        cell: ({ row }) => {
          const calc = computeWorkerNetDbtPaise(
            row.original.grossAmountPaise,
            row.original.bonusPaise ?? 0
          );
          return (
            <span className="font-mono text-xs font-semibold ao-tabular text-[var(--ao-ink)]">
              {formatBigIntInrPaise(calc.netDbtPaise)}
            </span>
          );
        },
      },
      {
        id: 'destination',
        header: 'Masked Bank / UPI',
        enableSorting: false,
        cell: ({ row }) => (
          <MaskedPaymentRefCell
            label={row.original.upiHandleMasked ? 'UPI' : 'Bank'}
            value={row.original.upiHandleMasked ?? row.original.bankAccountMasked}
          />
        ),
      },
      {
        id: 'utrMasked',
        header: 'Bank UTR Ref',
        enableSorting: false,
        cell: ({ row }) => <MaskedPaymentRefCell label="UTR" value={row.original.utrMasked} />,
      },
      {
        id: 'providerDisplayStatus',
        header: 'Provider Confirmation',
        enableSorting: false,
        cell: ({ row }) => <PaymentStatusText status={row.original.providerDisplayStatus} />,
      },
      {
        id: 'updatedAt',
        header: 'Last Updated',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs ao-tabular text-[var(--ao-muted)]">
            {shortPaymentTs(row.original.updatedAt)}
          </span>
        ),
      },
    ],
    []
  );

  const combinedError =
    formatPaymentsResourceError(payoutRes) ?? formatPaymentsResourceError(summaryRes);

  const retryAll = () => {
    setCursor(null);
    payoutRes.reload();
    summaryRes.reload();
  };

  return (
    <section
      aria-labelledby={headingId}
      data-testid="gm25-worker-earnings-status"
      className="space-y-4"
    >
      <SurfaceCard padding="md" elevation={1} className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <ArrowRightLeft className="h-4 w-4 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
              <h2 id={headingId} className="text-base font-semibold text-[var(--ao-ink)]">
                Direct Bank DBT Payment Tracker
              </h2>
            </div>
            <p className="text-xs text-[var(--ao-muted)]">
              Destination: worker.earnings.status · Shift-close to bank transfer status · ₹0 worker
              fee forever · No wallet holding account.
            </p>
            <p
              className="text-xs text-[var(--ao-muted)]"
              data-testid="worker-earnings-status-source"
              data-live={earningsStatusLive ? 'true' : 'false'}
            >
              {earningsStatusLive
                ? ft('earnings.status.sourceLive', 'Live route: GET /api/v1/pending/worker/earnings/status')
                : ft(
                    'earnings.status.sourceOffline',
                    'Live route not confirmed — no totals are shown until the server answers.'
                  )}
            </p>
            {earningsStatusLive && earningsStatusTotals ? (
              <p
                className="font-mono text-xs text-[var(--ao-ink-soft)]"
                data-testid="worker-earnings-status-totals"
              >
                {ft('earnings.status.totalsLabel', 'Exact paise totals (BigInt)')} ·{' '}
                {formatBigIntInrPaise(earningsStatusTotals.grossPaise)} ·{' '}
                {formatBigIntInrPaise(earningsStatusTotals.bonusPaise)} ·{' '}
                {formatBigIntInrPaise(earningsStatusTotals.netPayoutPaise)} ·{' '}
                {ft('earnings.status.rails', 'No worker wallet · Direct bank DBT')}
              </p>
            ) : null}
          </div>
          <span
            data-testid="worker-status-live-state"
            className={`font-mono text-xs font-semibold whitespace-nowrap ${
              payoutRes.status === 'live'
                ? 'text-[var(--ao-success-fg)]'
                : 'text-[var(--ao-warn-fg)]'
            }`}
          >
            {payoutRes.status === 'live' ? PAYMENTS_LIVE_BADGE : PAYMENTS_OFFLINE_BADGE}
          </span>
        </div>

        {!authToken && (
          <PaymentsSignInNotice
            scopeLabel="direct bank transfer status"
            testId="worker-status-auth-notice"
          />
        )}

        {authToken && !isAllowed && (
          <PaymentsRoleGuardBanner
            allowedRolesLabel="WORKER or ADMIN"
            currentRole={authUser?.role}
            testId="worker-status-role-guard"
          />
        )}

        {combinedError && (
          <PaymentsErrorBanner
            message={combinedError}
            onRetry={retryAll}
            retrying={payoutRes.status === 'loading' || summaryRes.status === 'loading'}
            testId="worker-status-error-banner"
          />
        )}

        <ZeroFeeDbtInvariantStrip
          testId="worker-status-provider-notice"
          pendingProviderNote="PENDING PROVIDER CONFIRMATION — transfers stay marked pending until live RazorpayX / bank webhook UTR confirmation is received."
        />

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <PaymentSummaryCell
            label="Pending Provider DBT"
            value={payoutRes.status === 'live' ? formatBigIntInrPaise(metrics.pendingDbtPaise) : '—'}
            tone="warning"
          />
          <PaymentSummaryCell
            label="Verified Assignments"
            value={
              summaryRes.status === 'live' && summaryRes.data
                ? String(summaryRes.data.completedShiftsCount)
                : '—'
            }
          />
          <PaymentSummaryCell
            label="Retry / Failed Transfers"
            value={payoutRes.status === 'live' ? String(metrics.failedCount) : '—'}
            tone={metrics.failedCount > 0 ? 'danger' : 'default'}
          />
          <PaymentSummaryCell
            label="Worker Fee & Wallet"
            value="₹0.00 · NO WALLET"
            tone="positive"
          />
        </div>

        <div
          role="group"
          aria-label="Filter direct bank transfer rows"
          className="flex flex-wrap gap-1.5 border-t border-[var(--ao-border)] pt-3"
        >
          {(
            [
              { id: 'ALL', label: 'All Transfers' },
              { id: 'PENDING_PROVIDER', label: 'Pending Provider Confirmation' },
              { id: 'FAILED', label: 'Failed / Retry Queued' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              aria-pressed={statusFilter === tab.id}
              onClick={() => setStatusFilter(tab.id)}
              className={`ao-focus min-h-11 px-3 rounded-[var(--ao-radius-md)] border text-xs font-medium whitespace-nowrap transition-colors ${
                statusFilter === tab.id
                  ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                  : 'bg-[var(--ao-surface)] text-[var(--ao-ink-soft)] border-[var(--ao-border-control)] hover:bg-[var(--ao-hover-tint)]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </SurfaceCard>

      <DataTableShell
        testId="worker-status-table"
        ariaLabel="Worker direct bank DBT status tracker"
        data={filteredRows}
        columns={columns}
        loading={payoutRes.status === 'loading'}
        emptyMessage={
          canQuery
            ? 'No DBT payment tracking rows match the active filter.'
            : 'Sign in as a Worker to inspect bank DBT transfer tracking.'
        }
        nextCursor={payoutRes.data?.nextCursor ?? null}
        onNextPage={() => payoutRes.data?.nextCursor && setCursor(payoutRes.data.nextCursor)}
        onRefresh={canQuery ? retryAll : undefined}
      />
    </section>
  );
}

export default WorkerEarningsStatusPanel;
