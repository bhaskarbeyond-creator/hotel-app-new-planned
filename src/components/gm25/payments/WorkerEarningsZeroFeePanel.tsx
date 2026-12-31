import React, { useId, useMemo } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { ShieldCheck } from 'lucide-react';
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
  fetchWorkerPayoutTracker,
  payoutTrackerListSchema,
  type PayoutTrackerItem,
  type PayoutTrackerList,
} from '../../../domain/waveSClient';
import {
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
} from './paymentsShared';

export interface WorkerEarningsZeroFeePanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
}

export function WorkerEarningsZeroFeePanel({
  authToken,
  authUser,
}: WorkerEarningsZeroFeePanelProps) {
  const headingId = useId();

  const isAllowed = authUser?.role === 'WORKER' || authUser?.role === 'ADMIN';
  const canQuery = Boolean(authToken && isAllowed);

  const summaryRes = usePilotOpsResource<WorkerEarningsSummary>({
    authToken: canQuery ? authToken : null,
    enabled: canQuery,
    resourceKey: `gm25-worker-zero-fee-sum|${authUser?.sub ?? 'anon'}`,
    loader: (tok) => fetchWorkerEarningsSummary(tok),
    schema: workerEarningsSummarySchema,
    previewData: null,
  });

  const payoutRes = usePilotOpsResource<PayoutTrackerList>({
    authToken: canQuery ? authToken : null,
    enabled: canQuery,
    resourceKey: `gm25-worker-zero-fee-dbt|${authUser?.sub ?? 'anon'}`,
    loader: (tok) => fetchWorkerPayoutTracker(tok, { limit: 25, dir: 'desc' }),
    schema: payoutTrackerListSchema,
    previewData: null,
  });

  const items = useMemo(
    () => (payoutRes.status === 'live' && payoutRes.data ? payoutRes.data.items : []),
    [payoutRes.data, payoutRes.status]
  );

  const totals = useMemo(() => {
    const grossPaise = sumBigIntPaise(items, (i) => i.grossAmountPaise);
    const bonusPaise = sumBigIntPaise(items, (i) => i.bonusPaise ?? 0);
    return computeWorkerNetDbtPaise(grossPaise, bonusPaise);
  }, [items]);

  const liveSettlementEnabled = payoutRes.data?.liveSettlementEnabled ?? false;

  const columns = useMemo<ColumnDef<PayoutTrackerItem, unknown>[]>(
    () => [
      {
        id: 'createdAt',
        header: 'Logged',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs ao-tabular text-[var(--ao-muted)]">
            {shortPaymentTs(row.original.createdAt)}
          </span>
        ),
      },
      {
        id: 'grossAmountPaise',
        header: 'Gross Pay',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs ao-tabular text-[var(--ao-ink)]">
            {formatBigIntInrPaise(row.original.grossAmountPaise)}
          </span>
        ),
      },
      {
        id: 'bonusPaise',
        header: 'Bonus',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs ao-tabular text-[var(--ao-ink-soft)]">
            {formatBigIntInrPaise(row.original.bonusPaise ?? 0)}
          </span>
        ),
      },
      {
        id: 'platformFee',
        header: 'Platform / Worker Fee',
        enableSorting: false,
        cell: () => (
          <span className="font-mono text-xs font-semibold ao-tabular text-[var(--ao-success-fg)]">
            {formatBigIntInrPaise(0n)}
          </span>
        ),
      },
      {
        id: 'netTakeHome',
        header: '100% Direct DBT',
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
        id: 'providerStatus',
        header: 'Provider State',
        enableSorting: false,
        cell: ({ row }) => (
          <PaymentStatusText
            status={resolveProviderSettlementStatus(
              row.original.status,
              liveSettlementEnabled,
              row.original.utrMasked
            )}
          />
        ),
      },
    ],
    [liveSettlementEnabled]
  );

  const combinedError =
    formatPaymentsResourceError(summaryRes) ?? formatPaymentsResourceError(payoutRes);

  const retryAll = () => {
    summaryRes.reload();
    payoutRes.reload();
  };

  return (
    <section
      aria-labelledby={headingId}
      data-testid="gm25-worker-earnings-zero-fee"
      className="space-y-4"
    >
      <SurfaceCard padding="md" elevation={1} className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[var(--ao-success-fg)] shrink-0" aria-hidden="true" />
              <h2 id={headingId} className="text-base font-semibold text-[var(--ao-ink)]">
                ₹0 Worker Fee Forever Guarantee
              </h2>
            </div>
            <p className="text-xs text-[var(--ao-muted)]">
              Destination: worker.earnings.zero-fee · Workers never pay onboarding fees, shift
              commissions, or appeal charges · Direct bank DBT only — zero stored-value wallet.
            </p>
          </div>
          <span
            data-testid="worker-zero-fee-live-state"
            className={`font-mono text-xs font-semibold whitespace-nowrap ${
              summaryRes.status === 'live' || payoutRes.status === 'live'
                ? 'text-[var(--ao-success-fg)]'
                : 'text-[var(--ao-warn-fg)]'
            }`}
          >
            {summaryRes.status === 'live' || payoutRes.status === 'live'
              ? PAYMENTS_LIVE_BADGE
              : PAYMENTS_OFFLINE_BADGE}
          </span>
        </div>

        {!authToken && (
          <PaymentsSignInNotice
            scopeLabel="zero-fee deduction verification"
            testId="worker-zero-fee-auth-notice"
          />
        )}

        {authToken && !isAllowed && (
          <PaymentsRoleGuardBanner
            allowedRolesLabel="WORKER or ADMIN"
            currentRole={authUser?.role}
            testId="worker-zero-fee-role-guard"
          />
        )}

        {combinedError && (
          <PaymentsErrorBanner
            message={combinedError}
            onRetry={retryAll}
            retrying={summaryRes.status === 'loading' || payoutRes.status === 'loading'}
            testId="worker-zero-fee-error-banner"
          />
        )}

        <ZeroFeeDbtInvariantStrip
          testId="worker-zero-fee-guarantee-banner"
          pendingProviderNote={
            summaryRes.status === 'live' && summaryRes.data
              ? `${summaryRes.data.note} · Wallet custody disabled (DBT Only) · PENDING PROVIDER CONFIRMATION for live bank transfers.`
              : 'PENDING PROVIDER CONFIRMATION — No worker wallet exists; every rupee transfers directly to your bank account with ₹0.00 fee.'
          }
        />

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <PaymentSummaryCell
            label="Worker Fee Deduction"
            value={formatBigIntInrPaise(0n)}
            tone="positive"
          />
          <PaymentSummaryCell
            label="Worker Wallet Custody"
            value="NO WALLET (DBT)"
            tone="positive"
          />
          <PaymentSummaryCell
            label="Completed Shifts"
            value={
              summaryRes.status === 'live' && summaryRes.data
                ? String(summaryRes.data.completedShiftsCount)
                : '—'
            }
          />
          <PaymentSummaryCell
            label="Net Direct DBT (Loaded)"
            value={payoutRes.status === 'live' ? formatBigIntInrPaise(totals.netDbtPaise) : '—'}
            tone="positive"
          />
        </div>
      </SurfaceCard>

      <DataTableShell
        testId="worker-zero-fee-table"
        ariaLabel="Worker zero-fee deduction breakdown"
        data={items}
        columns={columns}
        loading={payoutRes.status === 'loading'}
        emptyMessage={
          canQuery
            ? 'No payout rows found yet; ₹0.00 worker fee applies automatically on every shift.'
            : 'Sign in as a Worker to audit ₹0 fee payout lines.'
        }
        onRefresh={canQuery ? retryAll : undefined}
      />
    </section>
  );
}

export default WorkerEarningsZeroFeePanel;
