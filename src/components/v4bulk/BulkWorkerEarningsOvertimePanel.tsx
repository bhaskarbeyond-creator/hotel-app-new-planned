/**
 * [E3] worker.earnings.overtime — live panel over
 * GET /api/v1/wave-c-bindings/worker/earnings/overtime (server/waveCE2eApi.ts `reads`).
 *
 * Backing query is `finance_worker_pay_terms` restricted to `worker_id = $actor` with
 * `approved_overtime_minutes > 0`, so the actor's own approved overtime terms are the only rows
 * reachable. Amounts arrive as canonical paise strings and stay bigint end-to-end.
 */
import React, { useCallback, useMemo } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { Timer } from 'lucide-react';
import type { ClientSessionUser } from '../../domain/productApiClient';
import {
  fetchWorkerEarningsOvertime,
  formatInrFromPaise,
  toBigIntPaise,
  type WorkerOvertimeRow,
} from '../../domain/v4bulk/bulkWiredClients';
import { useBulkWiredCopy } from '../../i18n/bulkWiredCopy';
import { BulkWiredPanelShell } from './BulkWiredPanelShell';
import { useBulkWiredResource } from './useBulkWiredResource';

export interface BulkWorkerEarningsOvertimePanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
}

const ALLOWED_ROLES = ['WORKER'] as const;
const KNOWN_STATES = ['APPROVED_TERMS'] as const;

export function BulkWorkerEarningsOvertimePanel({
  authToken,
  authUser,
}: BulkWorkerEarningsOvertimePanelProps) {
  const { t, locale } = useBulkWiredCopy();
  const authed = Boolean(authToken);
  const roleAllowed = Boolean(
    authUser?.role && ALLOWED_ROLES.includes(authUser.role as (typeof ALLOWED_ROLES)[number])
  );
  const canQuery = authed && roleAllowed;

  const fetcher = useCallback(
    (context: Parameters<typeof fetchWorkerEarningsOvertime>[0], cursor: string | null) =>
      fetchWorkerEarningsOvertime(context, { limit: 25, cursor }),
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

  const columns = useMemo<ColumnDef<WorkerOvertimeRow, unknown>[]>(
    () => [
      {
        id: 'recordRef',
        header: t('workerOvertime.col.shift'),
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs font-semibold text-[var(--ao-ink)]">
            {row.original.recordRef}
          </span>
        ),
      },
      {
        id: 'overtime_status',
        header: t('common.status'),
        enableSorting: false,
        cell: ({ row }) => {
          const known = (KNOWN_STATES as readonly string[]).includes(row.original.overtime_status);
          return (
            <span
              className={`font-mono text-xs font-semibold whitespace-nowrap ${
                known ? 'text-[var(--ao-success-fg)]' : 'text-[var(--ao-warn-fg)]'
              }`}
            >
              {known ? t('workerOvertime.state.APPROVED_TERMS') : row.original.overtime_status}
            </span>
          );
        },
      },
      {
        id: 'amount_paise',
        header: t('common.amount'),
        enableSorting: false,
        cell: ({ row }) => {
          const raw = row.original.amount_paise;
          if (raw === undefined) return <span className="font-mono text-xs text-[var(--ao-muted)]">—</span>;
          const parsed = toBigIntPaise(raw, 'amount_paise');
          return (
            <span className="font-mono text-xs ao-tabular text-[var(--ao-ink)]">
              {parsed.ok ? formatInrFromPaise(parsed.paise, locale) : '—'}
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
    [locale, t]
  );

  return (
    <BulkWiredPanelShell<WorkerOvertimeRow>
      destinationId="worker.earnings.overtime"
      icon={<Timer className="h-4 w-4" aria-hidden="true" />}
      titleKey="workerOvertime.title"
      subtitleKey="workerOvertime.subtitle"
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
      scopeLabelKey="workerOvertime.col.shift"
    />
  );
}
