import React, { useId, useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { Receipt } from 'lucide-react';
import { DataTableShell } from '../../DataTableShell';
import { SurfaceCard } from '../../../ui';
import { usePilotOpsResource } from '../../../hooks/usePilotOpsResource';
import type { ClientSessionUser } from '../../../domain/productApiClient';
import type { KeysetPage } from '../../../domain/waveCClient';
import {
  fetchGstInvoices,
  gstInvoicePageSchema,
  type GstInvoiceRecord,
} from '../../../domain/waveEClient';
import {
  financeShiftCloseListSchema,
  listFinanceShiftCloses,
  type FinanceShiftCloseRecord,
} from '../../../domain/waveBClient';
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
  resolveBuyerInvoiceSettlementStatus,
  sumBigIntPaise,
  type BuyerInvoiceSettlementStatus,
} from './paymentsShared';

export interface BuyerInvoicesPaymentStatusPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
}

interface InvoiceSettlementRow extends GstInvoiceRecord {
  settlementStatus: BuyerInvoiceSettlementStatus;
}

type SettlementFilter = 'ALL' | 'APPROVED_PENDING_PROVIDER' | 'PENDING_SIGN_OFF' | 'DISPUTED';

export function BuyerInvoicesPaymentStatusPanel({
  authToken,
  authUser,
}: BuyerInvoicesPaymentStatusPanelProps) {
  const headingId = useId();
  const [cursor, setCursor] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<SettlementFilter>('ALL');

  const isAllowed = authUser?.role === 'BUYER' || authUser?.role === 'ADMIN';
  const canQuery = Boolean(authToken && isAllowed);

  const invoicesRes = usePilotOpsResource<KeysetPage<GstInvoiceRecord>>({
    authToken: canQuery ? authToken : null,
    enabled: canQuery,
    resourceKey: `gm25-buyer-inv-pay|${authUser?.tenantId ?? 'anon'}|${cursor ?? ''}`,
    loader: (tok) => fetchGstInvoices(tok, { limit: 25, cursor, sort: 'createdAt', dir: 'desc' }),
    schema: gstInvoicePageSchema,
    previewData: null,
  });

  const shiftClosesRes = usePilotOpsResource<FinanceShiftCloseRecord[]>({
    authToken: canQuery ? authToken : null,
    enabled: canQuery,
    resourceKey: `gm25-buyer-shift-closes|${authUser?.tenantId ?? 'anon'}`,
    loader: (tok) => listFinanceShiftCloses(tok),
    schema: financeShiftCloseListSchema,
    previewData: null,
  });

  const rows = useMemo<InvoiceSettlementRow[]>(() => {
    const invoices = invoicesRes.status === 'live' && invoicesRes.data ? invoicesRes.data.items : [];
    const closes = shiftClosesRes.status === 'live' && shiftClosesRes.data ? shiftClosesRes.data : [];
    const closeByBooking = new Map<string, FinanceShiftCloseRecord>();
    for (const c of closes) {
      if (!closeByBooking.has(c.bookingId)) {
        closeByBooking.set(c.bookingId, c);
      }
    }
    return invoices.map((inv) => {
      const matchedClose = inv.bookingId ? closeByBooking.get(inv.bookingId) : undefined;
      return {
        ...inv,
        settlementStatus: resolveBuyerInvoiceSettlementStatus(matchedClose?.status),
      };
    });
  }, [invoicesRes.data, invoicesRes.status, shiftClosesRes.data, shiftClosesRes.status]);

  const filteredRows = useMemo(() => {
    if (statusFilter === 'ALL') return rows;
    if (statusFilter === 'APPROVED_PENDING_PROVIDER') {
      return rows.filter(
        (r) => r.settlementStatus === 'FINANCE APPROVED · PENDING PROVIDER CONFIRMATION'
      );
    }
    if (statusFilter === 'DISPUTED') {
      return rows.filter((r) => r.settlementStatus === 'DISPUTED — SETTLEMENT HOLD');
    }
    return rows.filter((r) => r.settlementStatus === 'PENDING SHIFT CLOSE SIGN-OFF');
  }, [rows, statusFilter]);

  const totals = useMemo(() => {
    const taxablePaise = sumBigIntPaise(rows, (r) => r.taxablePaise);
    const gstPaise = sumBigIntPaise(rows, (r) => r.gstPaise);
    const grandTotalPaise = sumBigIntPaise(rows, (r) => r.totalPaise);
    return {
      taxablePaise,
      gstPaise,
      grandTotalPaise,
    };
  }, [rows]);

  const columns = useMemo<ColumnDef<InvoiceSettlementRow, unknown>[]>(
    () => [
      {
        id: 'invoiceNumber',
        header: 'Rule 46 Serial',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs font-semibold text-[var(--ao-ink)]">
            {row.original.invoiceNumber}
          </span>
        ),
      },
      {
        id: 'issueDate',
        header: 'Issue Date (IST)',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs ao-tabular text-[var(--ao-ink-soft)]">
            {row.original.issueDate}
          </span>
        ),
      },
      {
        id: 'sacCode',
        header: 'SAC',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs ao-tabular text-[var(--ao-muted)]">
            {row.original.sacCode}
          </span>
        ),
      },
      {
        id: 'taxablePaise',
        header: 'Taxable',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs ao-tabular text-[var(--ao-ink)]">
            {formatBigIntInrPaise(row.original.taxablePaise)}
          </span>
        ),
      },
      {
        id: 'gstPaise',
        header: 'GST',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs ao-tabular text-[var(--ao-ink-soft)]">
            {formatBigIntInrPaise(row.original.gstPaise)}
          </span>
        ),
      },
      {
        id: 'totalPaise',
        header: 'Invoice Total',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs font-semibold ao-tabular text-[var(--ao-ink)]">
            {formatBigIntInrPaise(row.original.totalPaise)}
          </span>
        ),
      },
      {
        id: 'settlementStatus',
        header: 'Verification & Provider State',
        enableSorting: false,
        cell: ({ row }) => <PaymentStatusText status={row.original.settlementStatus} />,
      },
    ],
    []
  );

  const combinedError =
    formatPaymentsResourceError(invoicesRes) ?? formatPaymentsResourceError(shiftClosesRes);

  const retryAll = () => {
    setCursor(null);
    invoicesRes.reload();
    shiftClosesRes.reload();
  };

  return (
    <section
      aria-labelledby={headingId}
      data-testid="gm25-buyer-invoices-payment-status"
      className="space-y-4"
    >
      <SurfaceCard padding="md" elevation={1} className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Receipt className="h-4 w-4 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
              <h2 id={headingId} className="text-base font-semibold text-[var(--ao-ink)]">
                Invoice Verification &amp; Settlement Status
              </h2>
            </div>
            <p className="text-xs text-[var(--ao-muted)]">
              Destination: buyer.invoices.payment-status · Exact BigInt paise GST totals · No fake
              gateway cleared states while provider confirmation is pending.
            </p>
          </div>
          <span
            data-testid="buyer-payment-status-live-state"
            className={`font-mono text-xs font-semibold whitespace-nowrap ${
              invoicesRes.status === 'live'
                ? 'text-[var(--ao-success-fg)]'
                : 'text-[var(--ao-warn-fg)]'
            }`}
          >
            {invoicesRes.status === 'live' ? PAYMENTS_LIVE_BADGE : PAYMENTS_OFFLINE_BADGE}
          </span>
        </div>

        {!authToken && (
          <PaymentsSignInNotice
            scopeLabel="property invoice settlement status"
            testId="buyer-payment-status-auth-notice"
          />
        )}

        {authToken && !isAllowed && (
          <PaymentsRoleGuardBanner
            allowedRolesLabel="BUYER or ADMIN"
            currentRole={authUser?.role}
            testId="buyer-payment-status-role-guard"
          />
        )}

        {combinedError && (
          <PaymentsErrorBanner
            message={combinedError}
            onRetry={retryAll}
            retrying={invoicesRes.status === 'loading' || shiftClosesRes.status === 'loading'}
            testId="buyer-payment-status-error-banner"
          />
        )}

        <ZeroFeeDbtInvariantStrip
          testId="buyer-payment-status-provider-notice"
          pendingProviderNote="PENDING PROVIDER CONFIRMATION — Invoice and shift-close records are shown only when returned by the service; bank UTR clearing remains pending gateway activation."
        />

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <PaymentSummaryCell
            label="Loaded Invoices Total"
            value={invoicesRes.status === 'live' ? formatBigIntInrPaise(totals.grandTotalPaise) : '—'}
          />
          <PaymentSummaryCell
            label="Taxable Subtotal"
            value={invoicesRes.status === 'live' ? formatBigIntInrPaise(totals.taxablePaise) : '—'}
          />
          <PaymentSummaryCell
            label="GST Total"
            value={invoicesRes.status === 'live' ? formatBigIntInrPaise(totals.gstPaise) : '—'}
          />
          <PaymentSummaryCell
            label="Worker Fee Deduction"
            value={formatBigIntInrPaise(0n)}
            tone="positive"
          />
        </div>

        <div
          role="group"
          aria-label="Filter invoices by settlement verification stage"
          className="flex flex-wrap gap-1.5 border-t border-[var(--ao-border)] pt-3"
        >
          {(
            [
              { id: 'ALL', label: 'All Invoices' },
              { id: 'APPROVED_PENDING_PROVIDER', label: 'Approved · Pending Provider' },
              { id: 'PENDING_SIGN_OFF', label: 'Pending Sign-Off' },
              { id: 'DISPUTED', label: 'Disputed Hold' },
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
        testId="buyer-payment-status-table"
        ariaLabel="Buyer invoice settlement status"
        data={filteredRows}
        columns={columns}
        loading={invoicesRes.status === 'loading'}
        emptyMessage={
          canQuery
            ? 'No Rule 46 GST invoices match the active settlement filter.'
            : 'Sign in as a property Buyer to view invoice verification states.'
        }
        nextCursor={invoicesRes.data?.nextCursor ?? null}
        onNextPage={() => invoicesRes.data?.nextCursor && setCursor(invoicesRes.data.nextCursor)}
        onRefresh={canQuery ? retryAll : undefined}
      />
    </section>
  );
}

export default BuyerInvoicesPaymentStatusPanel;
