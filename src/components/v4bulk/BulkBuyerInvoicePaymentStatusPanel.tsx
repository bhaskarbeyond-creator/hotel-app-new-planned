/**
 * [E1] buyer.invoices.payment-status — live panel over
 * GET /api/v1/pending/buyer/invoices/payment-status (server/v4PendingBuyerApi.ts).
 *
 * Reads only what the finance router returns: GST invoice rows with credit/debit note paise and the
 * latest finance_shift_closes status. `paymentStatus` is 'UNKNOWN' on the wire because a finance
 * close is not bank settlement evidence, and this panel does not upgrade that claim.
 */
import React, { useCallback, useMemo } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { Receipt } from 'lucide-react';
import type { ClientSessionUser } from '../../domain/productApiClient';
import {
  describeBuyerInvoiceClearance,
  fetchBuyerInvoicePaymentStatus,
  formatInrFromPaise,
  sumPaise,
  toBigIntPaise,
  type BuyerInvoicePaymentStatusRow,
} from '../../domain/v4bulk/bulkWiredClients';
import { useBulkWiredCopy } from '../../i18n/bulkWiredCopy';
import { BulkWiredPanelShell, type BulkWiredSummaryCell } from './BulkWiredPanelShell';
import { useBulkWiredResource } from './useBulkWiredResource';

export interface BulkBuyerInvoicePaymentStatusPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
}

const ALLOWED_ROLES = ['BUYER', 'ADMIN'] as const;

export function BulkBuyerInvoicePaymentStatusPanel({
  authToken,
  authUser,
}: BulkBuyerInvoicePaymentStatusPanelProps) {
  const { t, locale } = useBulkWiredCopy();
  const authed = Boolean(authToken);
  const roleAllowed = Boolean(authUser?.role && ALLOWED_ROLES.includes(authUser.role as (typeof ALLOWED_ROLES)[number]));
  const canQuery = authed && roleAllowed;

  const fetcher = useCallback(
    (context: Parameters<typeof fetchBuyerInvoicePaymentStatus>[0], cursor: string | null) =>
      fetchBuyerInvoicePaymentStatus(context, { limit: 25, cursor }),
    []
  );
  const getCursor = useCallback((data: { nextCursor: string | null }) => data.nextCursor, []);

  const { state, appending, refresh, loadMore } = useBulkWiredResource({
    enabled: canQuery,
    fetcher,
    getCursor,
  });

  const rows = state.phase === 'live' ? state.data.items : [];
  const hasMore = state.phase === 'live' && state.data.hasMore && Boolean(state.data.nextCursor);

  const money = useCallback((raw: string): string => {
    const parsed = toBigIntPaise(raw, 'paise');
    return parsed.ok ? formatInrFromPaise(parsed.paise, locale) : '—';
  }, [locale]);

  const columns = useMemo<ColumnDef<BuyerInvoicePaymentStatusRow, unknown>[]>(
    () => [
      {
        id: 'invoiceNumber',
        header: t('buyerInvoices.col.invoice'),
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs font-semibold text-[var(--ao-ink)]">
            {row.original.invoiceNumber}
          </span>
        ),
      },
      {
        id: 'fyCode',
        header: t('buyerInvoices.col.fy'),
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs ao-tabular text-[var(--ao-muted)]">{row.original.fyCode}</span>
        ),
      },
      {
        id: 'sacCode',
        header: 'SAC',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs ao-tabular text-[var(--ao-muted)]">{row.original.sacCode}</span>
        ),
      },
      {
        id: 'total_paise',
        header: t('common.grandTotal'),
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs font-semibold ao-tabular text-[var(--ao-ink)]">
            {money(row.original.total_paise)}
          </span>
        ),
      },
      {
        id: 'clearance',
        header: t('buyerInvoices.col.clearance'),
        enableSorting: false,
        cell: ({ row }) => {
          const clearance = describeBuyerInvoiceClearance(row.original);
          const toneClass =
            clearance.tone === 'positive'
              ? 'text-[var(--ao-success-fg)]'
              : clearance.tone === 'warning'
                ? 'text-[var(--ao-warn-fg)]'
                : 'text-[var(--ao-ink-soft)]';
          return (
            <span className={`font-mono text-xs font-semibold whitespace-nowrap ${toneClass}`}>
              {t(`buyerInvoices.clearance.${clearance.code}` as never)}
            </span>
          );
        },
      },
    ],
    [money, t]
  );

  const summary = useMemo<BulkWiredSummaryCell[]>(() => {
    if (rows.length === 0) return [];
    const totals = rows.reduce(
      (acc, row) => {
        const taxable = toBigIntPaise(row.taxable_paise, 'taxable_paise');
        const gst = toBigIntPaise(row.gst_paise, 'gst_paise');
        const total = toBigIntPaise(row.total_paise, 'total_paise');
        return {
          taxable: acc.taxable + (taxable.ok ? taxable.paise : 0n),
          gst: acc.gst + (gst.ok ? gst.paise : 0n),
          total: acc.total + (total.ok ? total.paise : 0n),
        };
      },
      { taxable: 0n, gst: 0n, total: 0n }
    );
    return [
      { label: t('common.taxable'), value: formatInrFromPaise(totals.taxable, locale) },
      { label: t('common.gst'), value: formatInrFromPaise(totals.gst, locale) },
      { label: t('common.pageTotal'), value: formatInrFromPaise(totals.total, locale), tone: 'positive' },
    ];
  }, [locale, rows, t]);

  const notices = useMemo(
    () => [
      <p key="note" className="text-xs text-[var(--ao-ink-soft)]">
        {t('buyerInvoices.paymentStatusNote')}
      </p>,
    ],
    [t]
  );

  return (
    <BulkWiredPanelShell<BuyerInvoicePaymentStatusRow>
      destinationId="buyer.invoices.payment-status"
      icon={<Receipt className="h-4 w-4" aria-hidden="true" />}
      titleKey="buyerInvoices.title"
      subtitleKey="buyerInvoices.subtitle"
      columns={columns}
      rows={rows}
      state={state}
      authed={authed}
      roleAllowed={roleAllowed}
      allowedRolesLabel={ALLOWED_ROLES.join(' / ')}
      currentRole={authUser?.role ?? null}
      hasMore={hasMore}
      appending={appending}
      onRefresh={refresh}
      onLoadMore={loadMore}
      scopeLabelKey="buyerInvoices.col.invoice"
      notices={notices}
      summary={summary}
    />
  );
}

/** Exposed for the contract test: the page total must be pure bigint addition. */
export const __sumPaiseForTest = sumPaise;
