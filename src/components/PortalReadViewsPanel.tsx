/**
 * AtithiOps V14.62 — Wave K Live Portal Read-Views Panel (`B1`, `B4`, `B11`, `C1`, `C8`,
 * `W-01`, `W-02`, `W-08`). Lazy-loaded, strictly `previewData: null`, honest per-tab
 * `LIVE PG16` badge, grouped by role (`Buyer`, `Agency`, `Worker`).
 */
import React, { useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { Layers, ShieldCheck } from 'lucide-react';
import { DataTableShell } from './DataTableShell';
import { Button, StatusPill, StepDropFunnel, SurfaceCard } from '../ui';
import { usePilotOpsResource, type PilotOpsResourceState } from '../hooks/usePilotOpsResource';
import type { ClientSessionUser } from '../domain/productApiClient';
import {
  PORTAL_LIVE_BADGE,
  PORTAL_OFFLINE_BADGE,
  agencyBookingsResponseSchema,
  agencyReliabilityResponseSchema,
  agencyRepeatResponseSchema,
  buyerBanquetsResponseSchema,
  buyerFillResponseSchema,
  fetchAgencyBookings,
  fetchAgencyRepeatMetrics,
  fetchBuyerAgencyReliability,
  fetchBuyerBanquets,
  fetchBuyerFillStatus,
  fetchWorkerEarningsSummary,
  fetchWorkerShiftDetail,
  fetchWorkerShifts,
  workerEarningsSummarySchema,
  workerShiftDetailSchema,
  workerShiftsResponseSchema,
  type AgencyBookingItem,
  type AgencyBookingsResponse,
  type AgencyReliabilityItem,
  type AgencyReliabilityResponse,
  type AgencyRepeatItem,
  type AgencyRepeatResponse,
  type BuyerBanquetItem,
  type BuyerBanquetsResponse,
  type BuyerFillItem,
  type BuyerFillResponse,
  type WorkerEarningsSummary,
  type WorkerShiftDetail,
  type WorkerShiftItem,
  type WorkerShiftsResponse,
} from '../domain/waveKClient';

export interface PortalReadViewsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
  /** When set (e.g. standalone /buyer, /agency, /worker), hides the cross-role switcher and locks queries to this role. */
  lockedRole?: 'BUYER' | 'AGENCY' | 'WORKER';
}

type RoleGroup = 'buyer' | 'agency' | 'worker';
type PortalSubTab =
  | 'buyer-banquets'
  | 'buyer-fill'
  | 'buyer-reliability'
  | 'agency-bookings'
  | 'agency-repeat'
  | 'worker-shifts'
  | 'worker-detail'
  | 'worker-earnings';

const SUB_TABS: Record<RoleGroup, Array<{ id: PortalSubTab; label: string }>> = {
  buyer: [
    { id: 'buyer-banquets', label: 'Upcoming Banquets (B1)' },
    { id: 'buyer-fill', label: 'Roster Fill Status (B4)' },
    { id: 'buyer-reliability', label: 'Agency Metrics (B11)' },
  ],
  agency: [
    { id: 'agency-bookings', label: 'Active Bookings (C1)' },
    { id: 'agency-repeat', label: 'Repeat Properties (C8)' },
  ],
  worker: [
    { id: 'worker-shifts', label: 'My Shifts (W-01)' },
    { id: 'worker-detail', label: 'Shift Detail (W-02)' },
    { id: 'worker-earnings', label: 'Count & Zero-Fee (W-08)' },
  ],
};

function shortTs(ts: string): string {
  return ts.slice(0, 16).replace('T', ' ');
}

export function formatPortalReadViewError<T>(
  res: Pick<PilotOpsResourceState<T>, 'status' | 'error' | 'errorCode'>
): string | null {
  if (res.status !== 'error' && !(res.status === 'preview' && Boolean(res.error))) {
    return null;
  }
  const code = res.errorCode?.trim();
  const msg = res.error?.trim() || 'Unable to load portal data — retry';
  return code ? `${code}: ${msg}` : msg;
}

export function PortalReadViewsPanel({ authToken, authUser, lockedRole }: PortalReadViewsPanelProps) {
  const lockedGroup: RoleGroup | null = lockedRole ? (lockedRole.toLowerCase() as RoleGroup) : null;
  const initialGroup: RoleGroup =
    lockedGroup ??
    (authUser?.role === 'AGENCY'
      ? 'agency'
      : authUser?.role === 'WORKER'
        ? 'worker'
        : 'buyer');
  const [groupState, setGroupState] = useState<RoleGroup>(initialGroup);
  const group: RoleGroup = lockedGroup ?? groupState;
  const [activeTabState, setActiveTabState] = useState<PortalSubTab>(SUB_TABS[initialGroup][0].id);
  const activeTab: PortalSubTab = SUB_TABS[group].some((t) => t.id === activeTabState)
    ? activeTabState
    : SUB_TABS[group][0].id;
  const [cursor, setCursor] = useState<string | null>(null);
  const [selectedAssignmentId, setSelectedAssignmentId] = useState<string>('');

  const handleGroupChange = (next: RoleGroup) => {
    if (lockedGroup) return;
    setGroupState(next);
    setActiveTabState(SUB_TABS[next][0].id);
    setCursor(null);
  };

  const handleTabChange = (next: PortalSubTab) => {
    setActiveTabState(next);
    setCursor(null);
  };

  const formatTabLabel = (label: string) =>
    lockedGroup ? label.replace(/\s*\([BCW]-?\d+\)\s*$/, '') : label;

  const b1Res = usePilotOpsResource<BuyerBanquetsResponse>({
    authToken,
    enabled: Boolean(authToken && activeTab === 'buyer-banquets'),
    resourceKey: `wk-b1|${cursor ?? ''}`,
    loader: (t) => fetchBuyerBanquets(t, { limit: 20, cursor }),
    schema: buyerBanquetsResponseSchema,
    previewData: null,
  });

  const b4Res = usePilotOpsResource<BuyerFillResponse>({
    authToken,
    enabled: Boolean(authToken && activeTab === 'buyer-fill'),
    resourceKey: `wk-b4|${cursor ?? ''}`,
    loader: (t) => fetchBuyerFillStatus(t, { limit: 20, cursor }),
    schema: buyerFillResponseSchema,
    previewData: null,
  });

  const b11Res = usePilotOpsResource<AgencyReliabilityResponse>({
    authToken,
    enabled: Boolean(authToken && activeTab === 'buyer-reliability'),
    resourceKey: 'wk-b11',
    loader: (t) => fetchBuyerAgencyReliability(t),
    schema: agencyReliabilityResponseSchema,
    previewData: null,
  });

  const c1Res = usePilotOpsResource<AgencyBookingsResponse>({
    authToken,
    enabled: Boolean(authToken && activeTab === 'agency-bookings'),
    resourceKey: `wk-c1|${cursor ?? ''}`,
    loader: (t) => fetchAgencyBookings(t, { limit: 20, cursor }),
    schema: agencyBookingsResponseSchema,
    previewData: null,
  });

  const c8Res = usePilotOpsResource<AgencyRepeatResponse>({
    authToken,
    enabled: Boolean(authToken && activeTab === 'agency-repeat'),
    resourceKey: 'wk-c8',
    loader: (t) => fetchAgencyRepeatMetrics(t),
    schema: agencyRepeatResponseSchema,
    previewData: null,
  });

  const w1Res = usePilotOpsResource<WorkerShiftsResponse>({
    authToken,
    enabled: Boolean(authToken && activeTab === 'worker-shifts'),
    resourceKey: `wk-w1|${cursor ?? ''}`,
    loader: (t) => fetchWorkerShifts(t, { limit: 20, cursor }),
    schema: workerShiftsResponseSchema,
    previewData: null,
  });

  const w2Res = usePilotOpsResource<WorkerShiftDetail>({
    authToken,
    enabled: Boolean(authToken && activeTab === 'worker-detail' && selectedAssignmentId.trim()),
    resourceKey: `wk-w2|${selectedAssignmentId.trim()}`,
    loader: (t) => fetchWorkerShiftDetail(t, selectedAssignmentId.trim()),
    schema: workerShiftDetailSchema,
    previewData: null,
  });

  const w8Res = usePilotOpsResource<WorkerEarningsSummary>({
    authToken,
    enabled: Boolean(authToken && activeTab === 'worker-earnings'),
    resourceKey: 'wk-w8',
    loader: (t) => fetchWorkerEarningsSummary(t),
    schema: workerEarningsSummarySchema,
    previewData: null,
  });

  const activeResource =
    activeTab === 'buyer-banquets'
      ? b1Res
      : activeTab === 'buyer-fill'
        ? b4Res
        : activeTab === 'buyer-reliability'
          ? b11Res
          : activeTab === 'agency-bookings'
            ? c1Res
            : activeTab === 'agency-repeat'
              ? c8Res
              : activeTab === 'worker-shifts'
                ? w1Res
                : activeTab === 'worker-detail'
                  ? w2Res
                  : w8Res;

  const activeStatus = activeResource.status;
  const activeErrorMessage = authToken ? formatPortalReadViewError(activeResource) : null;
  const isLive = activeStatus === 'live';

  const handleRetryActive = () => {
    if (
      activeTab === 'buyer-banquets' ||
      activeTab === 'buyer-fill' ||
      activeTab === 'agency-bookings' ||
      activeTab === 'worker-shifts'
    ) {
      setCursor(null);
    }
    activeResource.reload();
  };

  const b1Cols: ColumnDef<BuyerBanquetItem, unknown>[] = useMemo(
    () => [
      { id: 'title', header: 'Booking', enableSorting: false, cell: ({ row }) => <span className="text-xs font-medium text-[var(--ao-ink)]">{row.original.title}</span> },
      { id: 'role', header: 'Role', enableSorting: false, cell: ({ row }) => <span className="font-mono text-xs">{row.original.roleCode}</span> },
      { id: 'startsAt', header: 'Starts', enableSorting: false, cell: ({ row }) => <span className="font-mono tabular-nums text-xs text-[var(--ao-ink-soft)]">{shortTs(row.original.startsAt)}</span> },
      { id: 'headcount', header: 'Headcount', enableSorting: false, cell: ({ row }) => <span className="font-mono tabular-nums text-xs">{row.original.headcount}</span> },
      { id: 'accepted', header: 'Accepted Quotes', enableSorting: false, cell: ({ row }) => <span className="font-mono tabular-nums text-xs">{row.original.acceptedQuotesCount}</span> },
      { id: 'alerts', header: 'Open Alerts', enableSorting: false, cell: ({ row }) => <span className="font-mono tabular-nums text-xs">{row.original.openShiftAlertsCount}</span> },
      { id: 'status', header: 'Status', enableSorting: false, cell: ({ row }) => <StatusPill tone="neutral" label={row.original.status} mono showDot={false} /> },
    ],
    []
  );

  const b4Cols: ColumnDef<BuyerFillItem, unknown>[] = useMemo(
    () => [
      { id: 'title', header: 'Booking', enableSorting: false, cell: ({ row }) => <span className="text-xs font-medium text-[var(--ao-ink)]">{row.original.title}</span> },
      { id: 'status', header: 'Status', enableSorting: false, cell: ({ row }) => <StatusPill tone="neutral" label={row.original.status} mono showDot={false} /> },
      { id: 'filled', header: 'Filled / Requested', enableSorting: false, cell: ({ row }) => <span className="font-mono tabular-nums text-xs">{row.original.filledCount} / {row.original.requestedHeadcount}</span> },
      { id: 'shortfall', header: 'Shortfall', enableSorting: false, cell: ({ row }) => <span className="font-mono tabular-nums text-xs">{row.original.shortfallCount}</span> },
      { id: 'pct', header: 'Fill %', enableSorting: false, cell: ({ row }) => <span className="font-mono tabular-nums text-xs font-semibold text-[var(--ao-ink)]">{row.original.fillPct}%</span> },
    ],
    []
  );

  const b11Cols: ColumnDef<AgencyReliabilityItem, unknown>[] = useMemo(
    () => [
      { id: 'agency', header: 'Agency', enableSorting: false, cell: ({ row }) => <span className="text-xs font-medium text-[var(--ao-ink)]">{row.original.agencyDisplayName}</span> },
      { id: 'quotes', header: 'Accepted Quotes', enableSorting: false, cell: ({ row }) => <span className="font-mono tabular-nums text-xs">{row.original.acceptedQuotesCount}</span> },
      { id: 'assigned', header: 'Active / Confirmed', enableSorting: false, cell: ({ row }) => <span className="font-mono tabular-nums text-xs">{row.original.activeConfirmedAssignmentsCount}</span> },
      { id: 'openDisp', header: 'Open Disputes', enableSorting: false, cell: ({ row }) => <span className="font-mono tabular-nums text-xs">{row.original.openDisputesCount}</span> },
      { id: 'closedDisp', header: 'Closed Disputes', enableSorting: false, cell: ({ row }) => <span className="font-mono tabular-nums text-xs">{row.original.closedDisputesCount}</span> },
    ],
    []
  );

  const c1Cols: ColumnDef<AgencyBookingItem, unknown>[] = useMemo(
    () => [
      { id: 'title', header: 'Booking', enableSorting: false, cell: ({ row }) => <span className="text-xs font-medium text-[var(--ao-ink)]">{row.original.title}</span> },
      { id: 'role', header: 'Role', enableSorting: false, cell: ({ row }) => <span className="font-mono text-xs">{row.original.roleCode}</span> },
      { id: 'startsAt', header: 'Starts', enableSorting: false, cell: ({ row }) => <span className="font-mono tabular-nums text-xs text-[var(--ao-ink-soft)]">{shortTs(row.original.startsAt)}</span> },
      { id: 'quotes', header: 'Quotes', enableSorting: false, cell: ({ row }) => <span className="font-mono tabular-nums text-xs">{row.original.quotesCount}</span> },
      { id: 'assigned', header: 'Active Assigned', enableSorting: false, cell: ({ row }) => <span className="font-mono tabular-nums text-xs">{row.original.activeAssignedCount}</span> },
      { id: 'status', header: 'Status', enableSorting: false, cell: ({ row }) => <StatusPill tone="neutral" label={row.original.status} mono showDot={false} /> },
    ],
    []
  );

  const c8Cols: ColumnDef<AgencyRepeatItem, unknown>[] = useMemo(
    () => [
      { id: 'property', header: 'Property ID', enableSorting: false, cell: ({ row }) => <span className="font-mono text-xs text-[var(--ao-ink-soft)]">{row.original.propertyId}</span> },
      { id: 'bookings', header: 'Bookings', enableSorting: false, cell: ({ row }) => <span className="font-mono tabular-nums text-xs">{row.original.totalBookingsCount}</span> },
      { id: 'closed', header: 'Closed', enableSorting: false, cell: ({ row }) => <span className="font-mono tabular-nums text-xs">{row.original.closedBookingsCount}</span> },
      { id: 'accepted', header: 'Accepted / Total Quotes', enableSorting: false, cell: ({ row }) => <span className="font-mono tabular-nums text-xs">{row.original.acceptedQuotesCount} / {row.original.totalQuotesCount}</span> },
      { id: 'repeat', header: 'Repeat', enableSorting: false, cell: ({ row }) => <span className="font-mono text-xs">{row.original.isRepeatProperty ? 'YES' : 'NO'}</span> },
    ],
    []
  );

  const w1Cols = useMemo<ColumnDef<WorkerShiftItem, unknown>[]>(
    () => [
      { id: 'title', header: 'Shift', enableSorting: false, cell: ({ row }) => <span className="text-xs font-medium text-[var(--ao-ink)]">{row.original.bookingTitle}</span> },
      { id: 'role', header: 'Role', enableSorting: false, cell: ({ row }) => <span className="font-mono text-xs">{row.original.roleCode}</span> },
      { id: 'window', header: 'Shift Window', enableSorting: false, cell: ({ row }) => <span className="font-mono tabular-nums text-xs text-[var(--ao-ink-soft)]">{shortTs(row.original.shiftStart)} → {shortTs(row.original.shiftEnd)}</span> },
      { id: 'status', header: 'Status', enableSorting: false, cell: ({ row }) => <StatusPill tone="neutral" label={row.original.assignmentStatus} mono showDot={false} /> },
      { id: 'fee', header: 'Worker Fee', enableSorting: false, cell: () => <span className="font-mono tabular-nums text-xs text-[var(--ao-success-fg)] font-semibold">₹0</span> },
      {
        id: 'detail',
        header: 'Detail',
        enableSorting: false,
        cell: ({ row }) => (
          <Button
            variant="tertiary"
            onClick={() => {
              setSelectedAssignmentId(row.original.assignmentId);
              setActiveTabState('worker-detail');
            }}
            className="text-xs"
          >
            Inspect
          </Button>
        ),
      },
    ],
    []
  );

  return (
    <section
      data-testid="portal-read-views-panel"
      aria-label="Live Portal Read-Views"
      className="space-y-5"
    >
      <SurfaceCard elevation={1} className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
              <h2 className="text-base font-semibold text-[var(--ao-ink)]">
                {lockedGroup === 'buyer'
                  ? 'Hotel Portal Overview'
                  : lockedGroup === 'agency'
                    ? 'Agency Bookings & Repeat Metrics'
                    : lockedGroup === 'worker'
                      ? 'My Shifts & Earnings'
                      : 'Live Portal Read-Views (Read-Only PG16)'}
              </h2>
            </div>
            <p className="text-xs text-[var(--ao-ink-soft)]">
              {lockedGroup
                ? 'Scoped strictly to your signed-in role and tenant. Zero worker fees, zero wallet balances, and zero raw GPS/PII.'
                : 'Strict role-isolated views for Buyer, Agency, and Worker accounts. Zero synthetic rows, zero worker fees, and zero wallet balances or raw GPS/PII.'}
            </p>
          </div>
          <span data-testid="portal-read-views-source-badge" className="inline-flex w-fit">
            <StatusPill
              tone={isLive ? 'success' : 'warn'}
              label={isLive ? PORTAL_LIVE_BADGE : PORTAL_OFFLINE_BADGE}
              mono
            />
          </span>
        </div>

        {!lockedGroup && (
          <div className="flex flex-wrap gap-2" role="group" aria-label="Portal role group">
            {(['buyer', 'agency', 'worker'] as const).map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => handleGroupChange(g)}
                aria-pressed={group === g}
                className={`ao-focus min-h-11 px-4 text-xs font-semibold uppercase tracking-wide rounded-[var(--ao-radius-md)] border ${
                  group === g
                    ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                    : 'bg-[var(--ao-tonal-soft)] text-[var(--ao-ink-soft)] border-[var(--ao-border-control)] hover:bg-[var(--ao-hover-tint)]'
                }`}
              >
                {g}
              </button>
            ))}
          </div>
        )}

        <div role="tablist" aria-label="Portal read-view tabs" className="flex flex-wrap gap-2 border-b border-[var(--ao-border)] pb-3">
          {SUB_TABS[group].map((t) => (
            <button
              key={t.id}
              role="tab"
              type="button"
              aria-selected={activeTab === t.id}
              onClick={() => handleTabChange(t.id)}
              className={`ao-focus min-h-11 px-3 text-xs font-medium rounded-[var(--ao-radius-md)] border ${
                activeTab === t.id
                  ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                  : 'bg-[var(--ao-surface)] text-[var(--ao-ink-soft)] border-[var(--ao-border-control)] hover:bg-[var(--ao-hover-tint)]'
              }`}
            >
              {formatTabLabel(t.label)}
            </button>
          ))}
        </div>

        {!authToken && (
          <div role="status" className="bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] text-[var(--ao-warn-fg)] rounded-[var(--ao-radius-md)] p-3 text-xs">
            Sign in with a verified product session to load live PG16 portal views. Zero sample rows
            are substituted offline.
          </div>
        )}

        {activeErrorMessage && (
          <div
            role="alert"
            data-testid="portal-read-views-error-banner"
            className="flex flex-wrap items-center justify-between gap-3 bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] text-[var(--ao-danger-fg)] rounded-[var(--ao-radius-md)] p-3 text-xs"
          >
            <span className="min-w-0 break-words">{activeErrorMessage}</span>
            <Button
              type="button"
              variant="secondary"
              data-testid="portal-read-views-retry-btn"
              onClick={handleRetryActive}
              disabled={activeStatus === 'loading'}
              className="min-h-11 text-xs shrink-0"
            >
              Retry
            </Button>
          </div>
        )}
      </SurfaceCard>

      {activeTab === 'buyer-banquets' && (
        <DataTableShell
          ariaLabel="Buyer upcoming banquets"
          testId="portal-buyer-banquets-table"
          data={b1Res.status === 'live' && b1Res.data ? b1Res.data.items : []}
          columns={b1Cols}
          loading={b1Res.status === 'loading'}
          error={formatPortalReadViewError(b1Res)}
          emptyMessage="No bookings found for this buyer scope."
          nextCursor={b1Res.data?.nextCursor ?? null}
          onNextPage={() => b1Res.data?.nextCursor && setCursor(b1Res.data.nextCursor)}
          onRefresh={() => {
            setCursor(null);
            b1Res.reload();
          }}
        />
      )}

      {activeTab === 'buyer-fill' && (
        <DataTableShell
          ariaLabel="Buyer roster fill status"
          testId="portal-buyer-fill-table"
          data={b4Res.status === 'live' && b4Res.data ? b4Res.data.items : []}
          columns={b4Cols}
          loading={b4Res.status === 'loading'}
          error={formatPortalReadViewError(b4Res)}
          emptyMessage="No bookings available for fill-status aggregation."
          nextCursor={b4Res.data?.nextCursor ?? null}
          onNextPage={() => b4Res.data?.nextCursor && setCursor(b4Res.data.nextCursor)}
          onRefresh={() => {
            setCursor(null);
            b4Res.reload();
          }}
        />
      )}

      {activeTab === 'buyer-reliability' && (
        <div className="space-y-3">
          <div className="bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] text-[var(--ao-ink-soft)] rounded-[var(--ao-radius-md)] p-3 text-xs">
            {b11Res.status === 'live' && b11Res.data
              ? b11Res.data.note
              : 'Raw operational counts only — no star ratings or composite scores'}
          </div>
          <DataTableShell
            ariaLabel="Agency operational metrics"
            testId="portal-buyer-reliability-table"
            data={b11Res.status === 'live' && b11Res.data ? b11Res.data.items : []}
            columns={b11Cols}
            loading={b11Res.status === 'loading'}
            error={formatPortalReadViewError(b11Res)}
            emptyMessage="No agency quotes or assignments recorded yet."
            onRefresh={() => b11Res.reload()}
          />
        </div>
      )}

      {activeTab === 'agency-bookings' && (
        <div className="space-y-4">
          <StepDropFunnel
            title="Agency booking-to-crew funnel (loaded page)"
            ariaLabel="Agency booking conversion funnel"
            stages={
              c1Res.status === 'live' && c1Res.data && c1Res.data.items.length > 0
                ? [
                    { id: 'bookings', label: 'Bookings Listed', count: c1Res.data.items.length },
                    {
                      id: 'quoted',
                      label: 'Bookings With Quotes',
                      count: c1Res.data.items.filter((i) => i.quotesCount > 0).length,
                    },
                    {
                      id: 'assigned',
                      label: 'With Active Crew Assigned',
                      count: c1Res.data.items.filter((i) => i.activeAssignedCount > 0).length,
                    },
                  ]
                : []
            }
          />
          <DataTableShell
            ariaLabel="Agency active bookings"
            testId="portal-agency-bookings-table"
            data={c1Res.status === 'live' && c1Res.data ? c1Res.data.items : []}
            columns={c1Cols}
            loading={c1Res.status === 'loading'}
            error={formatPortalReadViewError(c1Res)}
            emptyMessage="No bookings found for this agency scope."
            nextCursor={c1Res.data?.nextCursor ?? null}
            onNextPage={() => c1Res.data?.nextCursor && setCursor(c1Res.data.nextCursor)}
            onRefresh={() => {
              setCursor(null);
              c1Res.reload();
            }}
          />
        </div>
      )}

      {activeTab === 'agency-repeat' && (
        <div className="space-y-4">
          <StepDropFunnel
            title="Quote-to-close repeat funnel (loaded page)"
            ariaLabel="Agency repeat property conversion funnel"
            stages={
              c8Res.status === 'live' && c8Res.data && c8Res.data.items.length > 0
                ? [
                    {
                      id: 'total-quotes',
                      label: 'Total Quotes Submitted',
                      count: c8Res.data.items.reduce((sum, i) => sum + i.totalQuotesCount, 0),
                    },
                    {
                      id: 'accepted-quotes',
                      label: 'Accepted Quotes',
                      count: c8Res.data.items.reduce((sum, i) => sum + i.acceptedQuotesCount, 0),
                    },
                    {
                      id: 'closed-bookings',
                      label: 'Closed Bookings',
                      count: c8Res.data.items.reduce((sum, i) => sum + i.closedBookingsCount, 0),
                    },
                  ]
                : []
            }
          />
          <DataTableShell
            ariaLabel="Agency repeat property metrics"
            testId="portal-agency-repeat-table"
            data={c8Res.status === 'live' && c8Res.data ? c8Res.data.items : []}
            columns={c8Cols}
            loading={c8Res.status === 'loading'}
            error={formatPortalReadViewError(c8Res)}
            emptyMessage="No quoted properties recorded yet."
            onRefresh={() => c8Res.reload()}
          />
        </div>
      )}

      {activeTab === 'worker-shifts' && (
        <div className="space-y-3">
          <div className="bg-[var(--ao-success-bg)] border border-[var(--ao-success-border)] text-[var(--ao-success-fg)] rounded-[var(--ao-radius-md)] p-3 text-xs flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Worker Fee: ₹0 forever. Showing strictly your own shift assignments.</span>
          </div>
          <DataTableShell
            ariaLabel="Worker shift feed"
            testId="portal-worker-shifts-table"
            data={w1Res.status === 'live' && w1Res.data ? w1Res.data.items : []}
            columns={w1Cols}
            loading={w1Res.status === 'loading'}
            error={formatPortalReadViewError(w1Res)}
            emptyMessage="No shifts assigned to this account yet."
            nextCursor={w1Res.data?.nextCursor ?? null}
            onNextPage={() => w1Res.data?.nextCursor && setCursor(w1Res.data.nextCursor)}
            onRefresh={() => {
              setCursor(null);
              w1Res.reload();
            }}
          />
        </div>
      )}

      {activeTab === 'worker-detail' && (
        <SurfaceCard elevation={1} className="space-y-4">
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={selectedAssignmentId}
              onChange={(e) => setSelectedAssignmentId(e.target.value)}
              placeholder="Enter shift assignment UUID"
              aria-label="Shift assignment UUID"
              className="ao-focus flex-1 min-h-11 px-3 text-xs font-mono border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
            />
            <Button variant="primary" onClick={() => w2Res.reload()} className="text-xs">
              Load Detail
            </Button>
          </div>
          {formatPortalReadViewError(w2Res) && (
            <div role="alert" className="bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] text-[var(--ao-danger-fg)] rounded-[var(--ao-radius-md)] p-3 text-xs">
              {formatPortalReadViewError(w2Res)}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <StatCard label="Booking" value={w2Res.status === 'live' && w2Res.data ? w2Res.data.bookingTitle : '—'} />
            <StatCard label="Role / Status" value={w2Res.status === 'live' && w2Res.data ? `${w2Res.data.roleCode} · ${w2Res.data.assignmentStatus}` : '—'} />
            <StatCard label="Worker Fee" value={w2Res.status === 'live' && w2Res.data ? `₹${w2Res.data.workerFeePaise}` : '—'} accent="green" />
            <StatCard label="Shift Start" value={w2Res.status === 'live' && w2Res.data ? shortTs(w2Res.data.shiftStart) : '—'} />
            <StatCard label="Shift End" value={w2Res.status === 'live' && w2Res.data ? shortTs(w2Res.data.shiftEnd) : '—'} />
            <StatCard label="Venue Ref (Coarse)" value={w2Res.status === 'live' && w2Res.data ? w2Res.data.propertyId : '—'} />
          </div>
          <p className="text-xs font-mono text-[var(--ao-muted)]">
            {w2Res.status === 'live' && w2Res.data
              ? w2Res.data.venueNote
              : 'Coarse venue briefing only — exact gate pass issued separately before shift'}
          </p>
        </SurfaceCard>
      )}

      {activeTab === 'worker-earnings' && (
        <SurfaceCard elevation={1} className="space-y-4">
          {formatPortalReadViewError(w8Res) && (
            <div role="alert" className="bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] text-[var(--ao-danger-fg)] rounded-[var(--ao-radius-md)] p-3 text-xs">
              {formatPortalReadViewError(w8Res)}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <StatCard label="Completed Shifts" value={w8Res.status === 'live' && w8Res.data ? String(w8Res.data.completedShiftsCount) : '—'} />
            <StatCard label="Active / Confirmed" value={w8Res.status === 'live' && w8Res.data ? `${w8Res.data.activeCount} / ${w8Res.data.confirmedCount}` : '—'} />
            <StatCard label="Released / Cancelled" value={w8Res.status === 'live' && w8Res.data ? `${w8Res.data.releasedCount} / ${w8Res.data.cancelledCount}` : '—'} />
            <StatCard label="Worker Fee" value={w8Res.status === 'live' && w8Res.data ? `₹${w8Res.data.workerFeePaise}` : '—'} accent="green" />
          </div>
          <div className="bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] text-[var(--ao-warn-fg)] rounded-[var(--ao-radius-md)] p-3 text-xs">
            {w8Res.status === 'live' && w8Res.data
              ? `${w8Res.data.note} · Wallet balance supported: ${w8Res.data.walletBalanceSupported ? 'YES' : 'NO'}`
              : 'Disbursement amounts & FY TDS threshold tracking pending live RazorpayX/CA'}
          </div>
        </SurfaceCard>
      )}
    </section>
  );
}

function StatCard({
  label,
  value,
  accent,
}: {
  label: string;
  value: string;
  accent?: 'green';
}) {
  return (
    <div
      className={`border rounded-[var(--ao-radius-md)] p-3 ${
        accent === 'green'
          ? 'border-[var(--ao-success-border)] bg-[var(--ao-success-bg)]'
          : 'border-[var(--ao-border)] bg-[var(--ao-tonal-soft)]'
      }`}
    >
      <p className="text-xs font-mono text-[var(--ao-muted)] uppercase">{label}</p>
      <p
        className={`text-sm font-semibold mt-1 font-mono tabular-nums break-all ${
          accent === 'green' ? 'text-[var(--ao-success-fg)]' : 'text-[var(--ao-ink)]'
        }`}
      >
        {value}
      </p>
    </div>
  );
}

export default PortalReadViewsPanel;
