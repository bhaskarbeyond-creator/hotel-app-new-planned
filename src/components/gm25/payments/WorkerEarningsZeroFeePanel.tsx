import React, { useId, useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { ShieldCheck } from 'lucide-react';
import { DataTableShell } from '../../DataTableShell';
import { SurfaceCard } from '../../../ui';
import { usePilotOpsResource } from '../../../hooks/usePilotOpsResource';
import type { ClientSessionUser } from '../../../domain/productApiClient';
import {
  fetchPendingWorkerEarningsZeroFee,
  pendingWorkerEarningsZeroFeeSchema,
  type PendingWorkerEarningsItem,
  type PendingWorkerEarningsZeroFee,
} from '../../../domain/pendingWorkerEarningsClient';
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
  formatBigIntInrPaise,
  formatPaymentsResourceError,
  resolveProviderSettlementStatus,
  shortPaymentTs,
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
  const [cursor, setCursor] = useState<string | null>(null);

  // The pending worker earnings route is strictly WORKER-only and self-scoped server-side
  // (a non-worker session is rejected with 403), so the UI never implies ADMIN access.
  const isAllowed = authUser?.role === 'WORKER';
  const canQuery = Boolean(authToken && isAllowed);

  const zeroFeeRes = usePilotOpsResource<PendingWorkerEarningsZeroFee>({
    authToken: canQuery ? authToken : null,
    enabled: canQuery,
    resourceKey: `gm25-worker-zero-fee-dbt|${authUser?.sub ?? 'anon'}|${cursor ?? ''}`,
    loader: (tok) => fetchPendingWorkerEarningsZeroFee(tok, { limit: 25, cursor }),
    schema: pendingWorkerEarningsZeroFeeSchema,
    previewData: null,
  });

  const items = useMemo(
    () => (zeroFeeRes.status === 'live' && zeroFeeRes.data ? zeroFeeRes.data.items : []),
    [zeroFeeRes.data, zeroFeeRes.status]
  );

  // The zero-fee route publishes page-scoped totals; the schema has already proven the
  // contractual ₹0 fee, the no-wallet model and the direct-DBT-only rail.
  const totals = zeroFeeRes.status === 'live' && zeroFeeRes.data ? zeroFeeRes.data.totals : null;

  const columns = useMemo<ColumnDef<PendingWorkerEarningsItem, unknown>[]>(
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
            {formatBigIntInrPaise(row.original.bonusPaise)}
          </span>
        ),
      },
      {
        id: 'workerFeePaise',
        header: 'Platform / Worker Fee',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs font-semibold ao-tabular text-[var(--ao-success-fg)]">
            {formatBigIntInrPaise(row.original.worker_fee_paise)}
          </span>
        ),
      },
      {
        id: 'netPayoutPaise',
        header: '100% Direct DBT',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs font-semibold ao-tabular text-[var(--ao-ink)]">
            {formatBigIntInrPaise(row.original.netPayoutPaise)}
          </span>
        ),
      },
      {
        id: 'bankAccountMasked',
        header: 'Bank DBT Dest',
        enableSorting: false,
        cell: ({ row }) => <MaskedPaymentRefCell label="Bank" value={row.original.bankAccountMasked} />,
      },
      {
        id: 'status',
        header: 'Provider State',
        enableSorting: false,
        cell: ({ row }) => (
          <PaymentStatusText
            status={resolveProviderSettlementStatus(
              row.original.status,
              false,
              row.original.utrMasked
            )}
          />
        ),
      },
    ],
    []
  );

  const resourceError = formatPaymentsResourceError(zeroFeeRes);

  const retryAll = () => {
    setCursor(null);
    zeroFeeRes.reload();
  };

  const liveInvariantNote =
    zeroFeeRes.status === 'live' && zeroFeeRes.data
      ? `Live API contract: ${zeroFeeRes.data.walletModel} · ${zeroFeeRes.data.settlementRail} · ₹0 worker fee forever · ${zeroFeeRes.data.totalsScope.toLowerCase()} totals scope. PENDING PROVIDER CONFIRMATION for live bank transfer settlement.`
      : 'PENDING PROVIDER CONFIRMATION — No worker wallet exists; every rupee transfers directly to your bank account with ₹0.00 fee.';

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
              zeroFeeRes.status === 'live'
                ? 'text-[var(--ao-success-fg)]'
                : 'text-[var(--ao-warn-fg)]'
            }`}
          >
            {zeroFeeRes.status === 'live' ? PAYMENTS_LIVE_BADGE : PAYMENTS_OFFLINE_BADGE}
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
            allowedRolesLabel="WORKER"
            currentRole={authUser?.role}
            testId="worker-zero-fee-role-guard"
          />
        )}

        {resourceError && (
          <PaymentsErrorBanner
            message={resourceError}
            onRetry={retryAll}
            retrying={zeroFeeRes.status === 'loading'}
            testId="worker-zero-fee-error-banner"
          />
        )}

        <ZeroFeeDbtInvariantStrip
          testId="worker-zero-fee-guarantee-banner"
          pendingProviderNote={liveInvariantNote}
        />

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <PaymentSummaryCell
            label="Gross Shift Earnings (Page)"
            value={totals ? formatBigIntInrPaise(totals.grossAmountPaise) : '—'}
          />
          <PaymentSummaryCell
            label="Approved Bonuses (Page)"
            value={totals ? formatBigIntInrPaise(totals.bonusPaise) : '—'}
          />
          <PaymentSummaryCell
            label="Worker Fee Deducted"
            value={formatBigIntInrPaise(totals ? totals.worker_fee_paise : '0')}
            tone="positive"
          />
          <PaymentSummaryCell
            label="Net Direct DBT (Page)"
            value={totals ? formatBigIntInrPaise(totals.netPayoutPaise) : '—'}
            tone="positive"
          />
        </div>
      </SurfaceCard>

      <DataTableShell
        testId="worker-zero-fee-table"
        ariaLabel="Worker zero-fee deduction breakdown"
        data={items}
        columns={columns}
        loading={zeroFeeRes.status === 'loading'}
        emptyMessage={
          canQuery
            ? 'No payout rows found yet; ₹0.00 worker fee applies automatically on every shift.'
            : 'Sign in as a Worker to audit ₹0 fee payout lines.'
        }
        nextCursor={zeroFeeRes.data?.nextCursor ?? null}
        onNextPage={() => {
          const next = zeroFeeRes.data?.nextCursor;
          if (next) setCursor(next);
        }}
        onRefresh={canQuery ? retryAll : undefined}
      />
    </section>
  );
}

export default WorkerEarningsZeroFeePanel;
