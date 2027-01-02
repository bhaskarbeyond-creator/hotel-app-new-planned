import React, { useId, useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { FileText } from 'lucide-react';
import { DataTableShell } from '../../DataTableShell';
import { SurfaceCard } from '../../../ui';
import { usePilotOpsResource } from '../../../hooks/usePilotOpsResource';
import type { ClientSessionUser } from '../../../domain/productApiClient';
import {
  fetchPendingWorkerEarningsStatements,
  pendingWorkerEarningsStatementsSchema,
  type PendingWorkerEarningsItem,
  type PendingWorkerEarningsStatements,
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

  // The pending worker earnings route is strictly WORKER-only and self-scoped server-side
  // (a non-worker session is rejected with 403), so the UI never implies ADMIN access.
  const isAllowed = authUser?.role === 'WORKER';
  const canQuery = Boolean(authToken && isAllowed);

  const statementsRes = usePilotOpsResource<PendingWorkerEarningsStatements>({
    authToken: canQuery ? authToken : null,
    enabled: canQuery,
    resourceKey: `gm25-worker-statements|${authUser?.sub ?? 'anon'}|${cursor ?? ''}`,
    loader: (tok) => fetchPendingWorkerEarningsStatements(tok, { limit: 25, cursor }),
    schema: pendingWorkerEarningsStatementsSchema,
    previewData: null,
  });

  const statements = useMemo(
    () => (statementsRes.status === 'live' && statementsRes.data ? statementsRes.data.items : []),
    [statementsRes.data, statementsRes.status]
  );

  const totals = useMemo(() => {
    const grossPaise = sumBigIntPaise(statements, (r) => r.grossAmountPaise);
    const bonusPaise = sumBigIntPaise(statements, (r) => r.bonusPaise);
    const netPaise = sumBigIntPaise(statements, (r) => r.netPayoutPaise);
    return {
      grossPaise,
      bonusPaise,
      netDbtPaise: netPaise,
    };
  }, [statements]);

  // The pending API carries the contractual ₹0 fee on the envelope itself; the schema
  // has already proven it is exactly the decimal string '0'.
  const contractualWorkerFeePaise =
    statementsRes.status === 'live' && statementsRes.data ? statementsRes.data.worker_fee_paise : '0';

  const statementCols = useMemo<ColumnDef<PendingWorkerEarningsItem, unknown>[]>(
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
            {formatBigIntInrPaise(row.original.bonusPaise)}
          </span>
        ),
      },
      {
        id: 'workerFeePaise',
        header: 'Worker Fee',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs font-semibold ao-tabular text-[var(--ao-success-fg)]">
            {formatBigIntInrPaise(row.original.worker_fee_paise)}
          </span>
        ),
      },
      {
        id: 'netPayoutPaise',
        header: 'Net Direct Bank DBT',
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
        id: 'utrMasked',
        header: 'Bank UTR Ref',
        enableSorting: false,
        cell: ({ row }) => <MaskedPaymentRefCell label="UTR" value={row.original.utrMasked} />,
      },
      {
        id: 'status',
        header: 'Settlement Status',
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

  const resourceError = formatPaymentsResourceError(statementsRes);

  const retryAll = () => {
    setCursor(null);
    statementsRes.reload();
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
              statementsRes.status === 'live'
                ? 'text-[var(--ao-success-fg)]'
                : 'text-[var(--ao-warn-fg)]'
            }`}
          >
            {statementsRes.status === 'live' ? PAYMENTS_LIVE_BADGE : PAYMENTS_OFFLINE_BADGE}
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
            allowedRolesLabel="WORKER"
            currentRole={authUser?.role}
            testId="worker-statements-role-guard"
          />
        )}

        {resourceError && (
          <PaymentsErrorBanner
            message={resourceError}
            onRetry={retryAll}
            retrying={statementsRes.status === 'loading'}
            testId="worker-statements-error-banner"
          />
        )}

        <ZeroFeeDbtInvariantStrip testId="worker-statements-invariant-strip" />

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <PaymentSummaryCell
            label="Gross Shift Earnings"
            value={statementsRes.status === 'live' ? formatBigIntInrPaise(totals.grossPaise) : '—'}
          />
          <PaymentSummaryCell
            label="Approved Bonuses"
            value={statementsRes.status === 'live' ? formatBigIntInrPaise(totals.bonusPaise) : '—'}
          />
          <PaymentSummaryCell
            label="Worker Fee Deducted"
            value={formatBigIntInrPaise(contractualWorkerFeePaise)}
            tone="positive"
          />
          <PaymentSummaryCell
            label="Net Direct Bank DBT"
            value={
              statementsRes.status === 'live' ? formatBigIntInrPaise(totals.netDbtPaise) : '—'
            }
            tone="positive"
          />
        </div>
      </SurfaceCard>

      <DataTableShell
        testId="worker-statements-table"
        ariaLabel="Worker itemized payout statements"
        data={statements}
        columns={statementCols}
        loading={statementsRes.status === 'loading'}
        emptyMessage={
          canQuery
            ? 'No shift disbursement statements recorded yet.'
            : 'Sign in as a Worker to inspect itemized DBT pay statements.'
        }
        nextCursor={statementsRes.data?.nextCursor ?? null}
        onNextPage={() => {
          const next = statementsRes.data?.nextCursor;
          if (next) setCursor(next);
        }}
        onRefresh={canQuery ? retryAll : undefined}
      />
    </section>
  );
}

export default WorkerEarningsStatementsPanel;
