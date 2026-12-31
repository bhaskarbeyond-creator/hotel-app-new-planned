import React, { useId, useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { FileText } from 'lucide-react';
import { DataTableShell } from '../../DataTableShell';
import { SurfaceCard } from '../../../ui';
import { usePilotOpsResource } from '../../../hooks/usePilotOpsResource';
import type { ClientSessionUser } from '../../../domain/productApiClient';
import {
  fetchWorkerShifts,
  workerShiftsResponseSchema,
  type WorkerShiftItem,
  type WorkerShiftsResponse,
} from '../../../domain/waveKClient';
import {
  fetchWorkerPayoutTracker,
  payoutTrackerListSchema,
  type PayoutTrackerItem,
  type PayoutTrackerList,
} from '../../../domain/waveSClient';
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
} from './paymentsShared';

export interface WorkerEarningsStatementsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
}

export function WorkerEarningsStatementsPanel({
  authToken,
  authUser,
}: WorkerEarningsStatementsPanelProps) {
  const headingId = useId();
  const [cursor, setCursor] = useState<string | null>(null);

  const isAllowed = authUser?.role === 'WORKER' || authUser?.role === 'ADMIN';
  const canQuery = Boolean(authToken && isAllowed);

  const payoutRes = usePilotOpsResource<PayoutTrackerList>({
    authToken: canQuery ? authToken : null,
    enabled: canQuery,
    resourceKey: `gm25-worker-statements|${authUser?.sub ?? 'anon'}|${cursor ?? ''}`,
    loader: (tok) => fetchWorkerPayoutTracker(tok, { limit: 25, cursor, dir: 'desc' }),
    schema: payoutTrackerListSchema,
    previewData: null,
  });

  const shiftsRes = usePilotOpsResource<WorkerShiftsResponse>({
    authToken: canQuery ? authToken : null,
    enabled: canQuery,
    resourceKey: `gm25-worker-shift-rosters|${authUser?.sub ?? 'anon'}`,
    loader: (tok) => fetchWorkerShifts(tok, { limit: 25, dir: 'desc' }),
    schema: workerShiftsResponseSchema,
    previewData: null,
  });

  const statements = useMemo(
    () => (payoutRes.status === 'live' && payoutRes.data ? payoutRes.data.items : []),
    [payoutRes.data, payoutRes.status]
  );

  const shiftItems = useMemo(
    () => (shiftsRes.status === 'live' && shiftsRes.data ? shiftsRes.data.items : []),
    [shiftsRes.data, shiftsRes.status]
  );

  const totals = useMemo(() => {
    const grossPaise = sumBigIntPaise(statements, (r) => r.grossAmountPaise);
    const bonusPaise = sumBigIntPaise(statements, (r) => r.bonusPaise ?? 0);
    return {
      grossPaise,
      bonusPaise,
      workerFeePaise: 0n,
      netDbtPaise: grossPaise + bonusPaise,
    };
  }, [statements]);

  const liveSettlementEnabled = payoutRes.data?.liveSettlementEnabled ?? false;

  const statementCols = useMemo<ColumnDef<PayoutTrackerItem, unknown>[]>(
    () => [
      {
        id: 'createdAt',
        header: 'Statement Date',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs ao-tabular text-[var(--ao-ink)]">
            {shortPaymentTs(row.original.createdAt)}
          </span>
        ),
      },
      {
        id: 'grossAmountPaise',
        header: 'Gross Shift Pay',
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
        id: 'workerFeePaise',
        header: 'Worker Fee',
        enableSorting: false,
        cell: () => (
          <span className="font-mono text-xs font-semibold ao-tabular text-[var(--ao-success-fg)]">
            {formatBigIntInrPaise(0n)}
          </span>
        ),
      },
      {
        id: 'netDbtPaise',
        header: 'Net Direct Bank DBT',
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
        id: 'bankAccountMasked',
        header: 'Bank DBT Dest',
        enableSorting: false,
        cell: ({ row }) => <MaskedPaymentRefCell label="Bank" value={row.original.bankAccountMasked} />,
      },
      {
        id: 'providerState',
        header: 'Settlement Status',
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

  const shiftCols = useMemo<ColumnDef<WorkerShiftItem, unknown>[]>(
    () => [
      {
        id: 'bookingTitle',
        header: 'Completed / Assigned Shift',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="text-xs font-medium text-[var(--ao-ink)]">
            {row.original.bookingTitle}
          </span>
        ),
      },
      {
        id: 'roleCode',
        header: 'Role',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs text-[var(--ao-ink-soft)]">
            {row.original.roleCode}
          </span>
        ),
      },
      {
        id: 'shiftWindow',
        header: 'Shift Window',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs ao-tabular text-[var(--ao-muted)]">
            {shortPaymentTs(row.original.shiftStart)} → {shortPaymentTs(row.original.shiftEnd)}
          </span>
        ),
      },
      {
        id: 'assignmentStatus',
        header: 'Shift Status',
        enableSorting: false,
        cell: ({ row }) => <PaymentStatusText status={row.original.assignmentStatus} />,
      },
      {
        id: 'workerFee',
        header: 'Worker Fee',
        enableSorting: false,
        cell: () => (
          <span className="font-mono text-xs font-semibold ao-tabular text-[var(--ao-success-fg)]">
            {formatBigIntInrPaise(0n)}
          </span>
        ),
      },
    ],
    []
  );

  const combinedError =
    formatPaymentsResourceError(payoutRes) ?? formatPaymentsResourceError(shiftsRes);

  const retryAll = () => {
    setCursor(null);
    payoutRes.reload();
    shiftsRes.reload();
  };

  return (
    <section
      aria-labelledby={headingId}
      data-testid="gm25-worker-earnings-statements"
      className="space-y-4"
    >
      <SurfaceCard padding="md" elevation={1} className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <FileText className="h-4 w-4 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
              <h2 id={headingId} className="text-base font-semibold text-[var(--ao-ink)]">
                Shift Earnings Statements (Direct Bank DBT)
              </h2>
            </div>
            <p className="text-xs text-[var(--ao-muted)]">
              Destination: worker.earnings.statements · Exact BigInt paise INR · ₹0 worker fee
              forever · No worker wallet; funds settle directly to your verified bank account.
            </p>
          </div>
          <span
            data-testid="worker-statements-live-state"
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
            scopeLabel="worker itemized shift statements"
            testId="worker-statements-auth-notice"
          />
        )}

        {authToken && !isAllowed && (
          <PaymentsRoleGuardBanner
            allowedRolesLabel="WORKER or ADMIN"
            currentRole={authUser?.role}
            testId="worker-statements-role-guard"
          />
        )}

        {combinedError && (
          <PaymentsErrorBanner
            message={combinedError}
            onRetry={retryAll}
            retrying={payoutRes.status === 'loading' || shiftsRes.status === 'loading'}
            testId="worker-statements-error-banner"
          />
        )}

        <ZeroFeeDbtInvariantStrip testId="worker-statements-invariant-strip" />

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <PaymentSummaryCell
            label="Gross Shift Earnings"
            value={payoutRes.status === 'live' ? formatBigIntInrPaise(totals.grossPaise) : '—'}
          />
          <PaymentSummaryCell
            label="Approved Bonuses"
            value={payoutRes.status === 'live' ? formatBigIntInrPaise(totals.bonusPaise) : '—'}
          />
          <PaymentSummaryCell
            label="Worker Fee Deducted"
            value={formatBigIntInrPaise(totals.workerFeePaise)}
            tone="positive"
          />
          <PaymentSummaryCell
            label="Net Direct Bank DBT"
            value={payoutRes.status === 'live' ? formatBigIntInrPaise(totals.netDbtPaise) : '—'}
            tone="positive"
          />
        </div>
      </SurfaceCard>

      <DataTableShell
        testId="worker-statements-table"
        ariaLabel="Worker itemized payout statements"
        data={statements}
        columns={statementCols}
        loading={payoutRes.status === 'loading'}
        emptyMessage={
          canQuery
            ? 'No shift disbursement statements recorded yet.'
            : 'Sign in as a Worker to inspect itemized DBT pay statements.'
        }
        nextCursor={payoutRes.data?.nextCursor ?? null}
        onNextPage={() => payoutRes.data?.nextCursor && setCursor(payoutRes.data.nextCursor)}
        onRefresh={canQuery ? retryAll : undefined}
      />

      <DataTableShell
        testId="worker-statements-shifts-table"
        ariaLabel="Worker verified shift roster mirror"
        data={shiftItems}
        columns={shiftCols}
        loading={shiftsRes.status === 'loading'}
        emptyMessage={
          canQuery
            ? 'No shift assignments linked to this account yet.'
            : 'Assigned shift records appear after signing in.'
        }
        onRefresh={canQuery ? retryAll : undefined}
      />
    </section>
  );
}

export default WorkerEarningsStatementsPanel;
