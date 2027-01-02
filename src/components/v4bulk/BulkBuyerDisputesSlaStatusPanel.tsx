/**
 * [E6] buyer.disputes.sla-status — live panel over
 * GET /api/v1/wave-c-bindings/buyer/disputes/sla-status (server/waveCE2eApi.ts `reads`).
 *
 * Backing query is `dispute_cases` scoped to `opened_by_user_id = $actor`, and the SLA verdict is
 * computed in SQL against the stored `sla_due_at`:
 *   status = 'CLOSED' → CLOSED ; sla_due_at < now() → OVERDUE ; otherwise WITHIN_SLA
 * The client enum accepts exactly those three tokens, so a fourth state cannot be silently mapped.
 */
import React, { useCallback, useMemo } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { TimerReset } from 'lucide-react';
import type { ClientSessionUser } from '../../domain/productApiClient';
import {
  fetchBuyerDisputesSlaStatus,
  type BuyerDisputeSlaRow,
} from '../../domain/v4bulk/bulkWiredClients';
import { useBulkWiredCopy } from '../../i18n/bulkWiredCopy';
import { BulkWiredPanelShell, type BulkWiredSummaryCell } from './BulkWiredPanelShell';
import { useBulkWiredResource } from './useBulkWiredResource';

export interface BulkBuyerDisputesSlaStatusPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
}

const ALLOWED_ROLES = ['BUYER', 'ADMIN'] as const;

const SLA_LABEL_KEY = {
  WITHIN_SLA: 'buyerDisputes.state.WITHIN_SLA',
  OVERDUE: 'buyerDisputes.state.OVERDUE',
  CLOSED: 'buyerDisputes.state.CLOSED',
} as const;

export function BulkBuyerDisputesSlaStatusPanel({
  authToken,
  authUser,
}: BulkBuyerDisputesSlaStatusPanelProps) {
  const { t } = useBulkWiredCopy();
  const authed = Boolean(authToken);
  const roleAllowed = Boolean(
    authUser?.role && ALLOWED_ROLES.includes(authUser.role as (typeof ALLOWED_ROLES)[number])
  );
  const canQuery = authed && roleAllowed;

  const fetcher = useCallback(
    (context: Parameters<typeof fetchBuyerDisputesSlaStatus>[0], cursor: string | null) =>
      fetchBuyerDisputesSlaStatus(context, { limit: 25, cursor }),
    []
  );
  const getCursor = useCallback((data: { nextCursor: string | null }) => data.nextCursor, []);

  const { state, appending, refresh, loadMore } = useBulkWiredResource({
    enabled: canQuery,
    fetcher,
    getCursor,
  });

  const rows = state.phase === 'live' ? state.data.items : [];
  const hasMore = state.phase === 'live' && Boolean(state.data.nextCursor);

  const columns = useMemo<ColumnDef<BuyerDisputeSlaRow, unknown>[]>(
    () => [
      {
        id: 'recordRef',
        header: t('buyerDisputes.col.case'),
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs font-semibold text-[var(--ao-ink)]">
            {row.original.recordRef}
          </span>
        ),
      },
      {
        id: 'sla_status_status',
        header: t('common.status'),
        enableSorting: false,
        cell: ({ row }) => {
          const status = row.original.sla_status_status;
          const toneClass =
            status === 'OVERDUE'
              ? 'text-[var(--ao-danger-fg)]'
              : status === 'CLOSED'
                ? 'text-[var(--ao-muted)]'
                : 'text-[var(--ao-success-fg)]';
          return (
            <span className={`font-mono text-xs font-semibold whitespace-nowrap ${toneClass}`}>
              {t(SLA_LABEL_KEY[status])}
            </span>
          );
        },
      },
      {
        id: 'updatedAt',
        header: t('common.date'),
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs ao-tabular text-[var(--ao-ink-soft)]">
            {row.original.updatedAt.slice(0, 10)}
          </span>
        ),
      },
    ],
    [t]
  );

  const summary = useMemo<BulkWiredSummaryCell[]>(() => {
    if (rows.length === 0) return [];
    const overdue = rows.filter((r) => r.sla_status_status === 'OVERDUE').length;
    const open = rows.filter((r) => r.sla_status_status !== 'CLOSED').length;
    return [
      { label: t('common.records'), value: String(rows.length) },
      { label: t('buyerDisputes.state.WITHIN_SLA'), value: String(open - overdue) },
      { label: t('buyerDisputes.state.OVERDUE'), value: String(overdue), tone: overdue > 0 ? 'danger' : 'default' },
      { label: t('buyerDisputes.state.CLOSED'), value: String(rows.length - open) },
    ];
  }, [rows, t]);

  return (
    <BulkWiredPanelShell<BuyerDisputeSlaRow>
      destinationId="buyer.disputes.sla-status"
      icon={<TimerReset className="h-4 w-4" aria-hidden="true" />}
      titleKey="buyerDisputes.title"
      subtitleKey="buyerDisputes.subtitle"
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
      scopeLabelKey="buyerDisputes.col.case"
      showZeroFeeStrip={false}
      summary={summary}
    />
  );
}
