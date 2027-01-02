/**
 * [E5] agency.settlements.holds — live panel over
 * GET /api/v1/wave-c-bindings/agency/settlements/holds (server/waveCBatch3Api.ts `batch3ReadTable`).
 *
 * The mounted query is agency-actor-scoped (`WHERE agency_id = $1`) and projects only the
 * LATEST version of each hold (`NOT EXISTS (... n.version > h.version)`), so superseded hold
 * versions can never be rendered as if they were current.
 */
import React, { useCallback, useMemo } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { ShieldAlert } from 'lucide-react';
import type { ClientSessionUser } from '../../domain/productApiClient';
import {
  fetchAgencySettlementsHolds,
  formatInrFromPaise,
  toBigIntPaise,
  type AgencySettlementHoldRow,
} from '../../domain/v4bulk/bulkWiredClients';
import { useBulkWiredCopy } from '../../i18n/bulkWiredCopy';
import { BulkWiredPanelShell } from './BulkWiredPanelShell';
import { useBulkWiredResource } from './useBulkWiredResource';

export interface BulkAgencySettlementsHoldsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
}

const ALLOWED_ROLES = ['AGENCY', 'ADMIN'] as const;
const HOLD_STATE_KEYS = { HELD: 'agencyHold.state.HELD', RELEASED: 'agencyHold.state.RELEASED' } as const;

export function BulkAgencySettlementsHoldsPanel({
  authToken,
  authUser,
}: BulkAgencySettlementsHoldsPanelProps) {
  const { t, locale } = useBulkWiredCopy();
  const authed = Boolean(authToken);
  const roleAllowed = Boolean(
    authUser?.role && ALLOWED_ROLES.includes(authUser.role as (typeof ALLOWED_ROLES)[number])
  );
  const canQuery = authed && roleAllowed;

  const fetcher = useCallback(
    (context: Parameters<typeof fetchAgencySettlementsHolds>[0], cursor: string | null) =>
      fetchAgencySettlementsHolds(context, { limit: 25, cursor }),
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

  const columns = useMemo<ColumnDef<AgencySettlementHoldRow, unknown>[]>(
    () => [
      {
        id: 'recordRef',
        header: t('agencyHold.col.hold'),
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs font-semibold text-[var(--ao-ink)]">
            {row.original.recordRef}
          </span>
        ),
      },
      {
        id: 'holds_status',
        header: t('common.status'),
        enableSorting: false,
        cell: ({ row }) => {
          const key = HOLD_STATE_KEYS[row.original.holds_status as keyof typeof HOLD_STATE_KEYS];
          // An unrecognised state is shown verbatim in a warning tone, never mapped onto HELD/RELEASED.
          const label = key ? t(key) : row.original.holds_status;
          const toneClass = key
            ? row.original.holds_status === 'RELEASED'
              ? 'text-[var(--ao-success-fg)]'
              : 'text-[var(--ao-warn-fg)]'
            : 'text-[var(--ao-danger-fg)]';
          return (
            <span className={`font-mono text-xs font-semibold whitespace-nowrap ${toneClass}`}>{label}</span>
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
        id: 'version',
        header: 'v',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs ao-tabular text-[var(--ao-muted)]">
            {row.original.version ?? '—'}
          </span>
        ),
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
    <BulkWiredPanelShell<AgencySettlementHoldRow>
      destinationId="agency.settlements.holds"
      icon={<ShieldAlert className="h-4 w-4" aria-hidden="true" />}
      titleKey="agencyHold.title"
      subtitleKey="agencyHold.subtitle"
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
      scopeLabelKey="agencyHold.col.hold"
    />
  );
}
