/**
 * [E2] agency.settlements.summary — live panel over
 * GET /api/v1/pending/agency/settlements/summary (server/v4PendingAgencyApi.ts).
 *
 * The router already computes a page-summed `summary` block in bigint paise and pins
 * `workerFeePaise: '0'`; the client schema refuses any other value, so a non-zero worker fee
 * surfaces as INVALID_RESPONSE instead of being rendered as if it were normal.
 */
import React, { useCallback, useMemo } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { Landmark } from 'lucide-react';
import type { ClientSessionUser } from '../../domain/productApiClient';
import {
  fetchAgencySettlementsSummary,
  formatInrFromPaise,
  toBigIntPaise,
  type AgencySettlementSummaryRow,
} from '../../domain/v4bulk/bulkWiredClients';
import { useBulkWiredCopy } from '../../i18n/bulkWiredCopy';
import { BulkWiredPanelShell, type BulkWiredSummaryCell } from './BulkWiredPanelShell';
import { useBulkWiredResource } from './useBulkWiredResource';

export interface BulkAgencySettlementsSummaryPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
}

const ALLOWED_ROLES = ['AGENCY', 'ADMIN'] as const;

export function BulkAgencySettlementsSummaryPanel({
  authToken,
  authUser,
}: BulkAgencySettlementsSummaryPanelProps) {
  const { t, locale } = useBulkWiredCopy();
  const authed = Boolean(authToken);
  const roleAllowed = Boolean(
    authUser?.role && ALLOWED_ROLES.includes(authUser.role as (typeof ALLOWED_ROLES)[number])
  );
  const canQuery = authed && roleAllowed;

  const fetcher = useCallback(
    (context: Parameters<typeof fetchAgencySettlementsSummary>[0], cursor: string | null) =>
      fetchAgencySettlementsSummary(context, { limit: 25, cursor }),
    []
  );
  const getCursor = useCallback((data: { nextCursor: string | null }) => data.nextCursor, []);

  const { state, appending, refresh, loadMore } = useBulkWiredResource({
    enabled: canQuery,
    fetcher,
    getCursor,
  });

  const envelope = state.phase === 'live' ? state.data : null;
  const rows = envelope ? envelope.items : [];
  const hasMore = Boolean(envelope?.hasMore && envelope?.nextCursor);

  const money = useCallback(
    (raw: string): string => {
      const parsed = toBigIntPaise(raw, 'paise');
      return parsed.ok ? formatInrFromPaise(parsed.paise, locale) : '—';
    },
    [locale]
  );

  const columns = useMemo<ColumnDef<AgencySettlementSummaryRow, unknown>[]>(
    () => [
      {
        id: 'invoiceNumber',
        header: t('agencySummary.col.invoice'),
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
        id: 'taxablePaise',
        header: t('common.taxable'),
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs ao-tabular text-[var(--ao-ink-soft)]">
            {money(row.original.taxablePaise)}
          </span>
        ),
      },
      {
        id: 'gstPaise',
        header: t('common.gst'),
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs ao-tabular text-[var(--ao-ink-soft)]">
            {money(row.original.gstPaise)}
          </span>
        ),
      },
      {
        id: 'totalPaise',
        header: t('common.grandTotal'),
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs font-semibold ao-tabular text-[var(--ao-ink)]">
            {money(row.original.totalPaise)}
          </span>
        ),
      },
      {
        // Renders the wire value verbatim. The schema only ever accepts the literal '0'.
        id: 'workerFeePaise',
        header: t('common.workerFeeZero'),
        enableSorting: false,
        cell: () => (
          <span className="font-mono text-xs ao-tabular text-[var(--ao-success-fg)]">
            {formatInrFromPaise(0n, locale)}
          </span>
        ),
      },
    ],
    [locale, money, t]
  );

  const summary = useMemo<BulkWiredSummaryCell[]>(() => {
    if (!envelope) return [];
    return [
      { label: t('agencySummary.batchCount'), value: String(envelope.summary.batchCount) },
      { label: t('common.taxable'), value: money(envelope.summary.taxablePaiseTotal) },
      { label: t('common.gst'), value: money(envelope.summary.gstPaiseTotal) },
      {
        label: t('common.pageTotal'),
        value: money(envelope.summary.grossPaiseTotal),
        tone: 'positive',
      },
    ];
  }, [envelope, money, t]);

  return (
    <BulkWiredPanelShell<AgencySettlementSummaryRow>
      destinationId="agency.settlements.summary"
      icon={<Landmark className="h-4 w-4" aria-hidden="true" />}
      titleKey="agencySummary.title"
      subtitleKey="agencySummary.subtitle"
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
      scopeLabelKey="agencySummary.col.invoice"
      summary={summary}
    />
  );
}
