import React, { useId, useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { Landmark } from 'lucide-react';
import { DataTableShell } from '../../DataTableShell';
import { SurfaceCard } from '../../../ui';
import { usePilotOpsResource } from '../../../hooks/usePilotOpsResource';
import type { ClientSessionUser } from '../../../domain/productApiClient';
import {
  agencyPayoutLedgerResponseSchema,
  fetchAgencyPayoutLedger,
  type AgencyPayoutLedgerItem,
  type AgencyPayoutLedgerResponse,
} from '../../../domain/waveNClient';
import {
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

export interface AgencySettlementsSummaryPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
}

type SettlementBatchFilter = 'ALL' | 'FINANCE_APPROVED' | 'PENDING_CLOSE' | 'DISPUTED';

export function AgencySettlementsSummaryPanel({
  authToken,
  authUser,
}: AgencySettlementsSummaryPanelProps) {
  const headingId = useId();
  const [cursor, setCursor] = useState<string | null>(null);
  const [filter, setFilter] = useState<SettlementBatchFilter>('ALL');

  const isAllowed = authUser?.role === 'AGENCY' || authUser?.role === 'ADMIN';
  const canQuery = Boolean(authToken && isAllowed);

  const ledgerRes = usePilotOpsResource<AgencyPayoutLedgerResponse>({
    authToken: canQuery ? authToken : null,
    enabled: canQuery,
    resourceKey: `gm25-agency-settlements|${authUser?.tenantId ?? 'anon'}|${cursor ?? ''}`,
    loader: (tok) => fetchAgencyPayoutLedger(tok, { limit: 25, cursor, dir: 'desc' }),
    schema: agencyPayoutLedgerResponseSchema,
    previewData: null,
  });

  const rows = useMemo(
    () => (ledgerRes.status === 'live' && ledgerRes.data ? ledgerRes.data.items : []),
    [ledgerRes.data, ledgerRes.status]
  );

  const filteredRows = useMemo(() => {
    if (filter === 'ALL') return rows;
    if (filter === 'FINANCE_APPROVED') {
      return rows.filter((r) => r.latestShiftCloseStatus === 'FINANCE_APPROVED');
    }
    if (filter === 'DISPUTED') {
      return rows.filter((r) => r.latestShiftCloseStatus === 'DISPUTED');
    }
    return rows.filter(
      (r) => r.latestShiftCloseStatus !== 'FINANCE_APPROVED' && r.latestShiftCloseStatus !== 'DISPUTED'
    );
  }, [filter, rows]);

  const metrics = useMemo(() => {
    const approvedItems = rows.filter((r) => r.latestShiftCloseStatus === 'FINANCE_APPROVED');
    const disputedItems = rows.filter((r) => r.latestShiftCloseStatus === 'DISPUTED');
    const pendingItems = rows.filter(
      (r) => r.latestShiftCloseStatus !== 'FINANCE_APPROVED' && r.latestShiftCloseStatus !== 'DISPUTED'
    );

    const calcRowBigInt = (r: AgencyPayoutLedgerItem) =>
      BigInt(r.quotedRatePaise) * BigInt(r.headcount);

    return {
      approvedPaise: sumBigIntPaise(approvedItems, calcRowBigInt),
      pendingPaise: sumBigIntPaise(pendingItems, calcRowBigInt),
      disputedPaise: sumBigIntPaise(disputedItems, calcRowBigInt),
    };
  }, [rows]);

  const columns = useMemo<ColumnDef<AgencyPayoutLedgerItem, unknown>[]>(
    () => [
      {
        id: 'bookingTitle',
        header: 'Shift Booking',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="text-xs font-medium text-[var(--ao-ink)]">
            {row.original.bookingTitle}
          </span>
        ),
      },
      {
        id: 'headcount',
        header: 'Seats',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs ao-tabular text-[var(--ao-ink)]">
            {row.original.headcount}
          </span>
        ),
      },
      {
        id: 'quotedRatePaise',
        header: 'Unit Rate',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs ao-tabular text-[var(--ao-ink-soft)]">
            {formatBigIntInrPaise(row.original.quotedRatePaise)}
          </span>
        ),
      },
      {
        id: 'estimatedTotalPaise',
        header: 'Quoted Batch Total',
        enableSorting: false,
        cell: ({ row }) => {
          const exactPaise = BigInt(row.original.quotedRatePaise) * BigInt(row.original.headcount);
          return (
            <span className="font-mono text-xs font-semibold ao-tabular text-[var(--ao-ink)]">
              {formatBigIntInrPaise(exactPaise)}
            </span>
          );
        },
      },
      {
        id: 'shiftCloseStatus',
        header: 'Shift Close Gate',
        enableSorting: false,
        cell: ({ row }) => (
          <PaymentStatusText status={row.original.latestShiftCloseStatus ?? 'PENDING SIGN-OFF'} />
        ),
      },
      {
        id: 'providerStatus',
        header: 'Bank DBT Status',
        enableSorting: false,
        cell: ({ row }) => (
          <PaymentStatusText
            status={resolveProviderSettlementStatus(
              row.original.latestShiftCloseStatus === 'DISPUTED' ? 'PENDING' : 'PROCESSING',
              false,
              null
            )}
          />
        ),
      },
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
    ],
    []
  );

  const errorMsg = formatPaymentsResourceError(ledgerRes);

  return (
    <section
      aria-labelledby={headingId}
      data-testid="gm25-agency-settlements-summary"
      className="space-y-4"
    >
      <SurfaceCard padding="md" elevation={1} className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Landmark className="h-4 w-4 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
              <h2 id={headingId} className="text-base font-semibold text-[var(--ao-ink)]">
                Agency Shift Settlement Tracker
              </h2>
            </div>
            <p className="text-xs text-[var(--ao-muted)]">
              Destination: agency.settlements.summary · Accepted quote totals in BigInt paise ·
              UTR bank disbursement remains pending live RazorpayX batch activation.
            </p>
          </div>
          <span
            data-testid="agency-settlements-live-state"
            className={`font-mono text-xs font-semibold whitespace-nowrap ${
              ledgerRes.status === 'live'
                ? 'text-[var(--ao-success-fg)]'
                : 'text-[var(--ao-warn-fg)]'
            }`}
          >
            {ledgerRes.status === 'live' ? PAYMENTS_LIVE_BADGE : PAYMENTS_OFFLINE_BADGE}
          </span>
        </div>

        {!authToken && (
          <PaymentsSignInNotice
            scopeLabel="agency shift settlement batches"
            testId="agency-settlements-auth-notice"
          />
        )}

        {authToken && !isAllowed && (
          <PaymentsRoleGuardBanner
            allowedRolesLabel="AGENCY or ADMIN"
            currentRole={authUser?.role}
            testId="agency-settlements-role-guard"
          />
        )}

        {errorMsg && (
          <PaymentsErrorBanner
            message={errorMsg}
            onRetry={() => {
              setCursor(null);
              ledgerRes.reload();
            }}
            retrying={ledgerRes.status === 'loading'}
            testId="agency-settlements-error-banner"
          />
        )}

        <ZeroFeeDbtInvariantStrip
          testId="agency-settlements-provider-notice"
          pendingProviderNote={
            ledgerRes.status === 'live' && ledgerRes.data
              ? `${ledgerRes.data.note} · Status: PENDING PROVIDER CONFIRMATION.`
              : 'PENDING PROVIDER CONFIRMATION — UTR settlement batches stay pending live RazorpayX payout activation.'
          }
        />

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <PaymentSummaryCell
            label="Finance-Approved Queue"
            value={ledgerRes.status === 'live' ? formatBigIntInrPaise(metrics.approvedPaise) : '—'}
            tone="positive"
          />
          <PaymentSummaryCell
            label="Awaiting Close Sign-Off"
            value={ledgerRes.status === 'live' ? formatBigIntInrPaise(metrics.pendingPaise) : '—'}
            tone="warning"
          />
          <PaymentSummaryCell
            label="Held Under Dispute"
            value={ledgerRes.status === 'live' ? formatBigIntInrPaise(metrics.disputedPaise) : '—'}
            tone="danger"
          />
          <PaymentSummaryCell
            label="Worker Fee Deduction"
            value={formatBigIntInrPaise(0n)}
            tone="positive"
          />
        </div>

        <div
          role="group"
          aria-label="Filter agency settlements by close stage"
          className="flex flex-wrap gap-1.5 border-t border-[var(--ao-border)] pt-3"
        >
          {(
            [
              { id: 'ALL', label: 'All Batches' },
              { id: 'FINANCE_APPROVED', label: 'Finance Approved' },
              { id: 'PENDING_CLOSE', label: 'Awaiting Sign-Off' },
              { id: 'DISPUTED', label: 'Disputed Holds' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              aria-pressed={filter === tab.id}
              onClick={() => setFilter(tab.id)}
              className={`ao-focus min-h-11 px-3 rounded-[var(--ao-radius-md)] border text-xs font-medium whitespace-nowrap transition-colors ${
                filter === tab.id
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
        testId="agency-settlements-table"
        ariaLabel="Agency shift settlement ledger"
        data={filteredRows}
        columns={columns}
        loading={ledgerRes.status === 'loading'}
        emptyMessage={
          canQuery
            ? 'No accepted agency quotes match the active settlement filter.'
            : 'Sign in as an Agency account to view settlement batch status.'
        }
        nextCursor={ledgerRes.data?.nextCursor ?? null}
        onNextPage={() => ledgerRes.data?.nextCursor && setCursor(ledgerRes.data.nextCursor)}
        onRefresh={
          canQuery
            ? () => {
                setCursor(null);
                ledgerRes.reload();
              }
            : undefined
        }
      />
    </section>
  );
}

export default AgencySettlementsSummaryPanel;
