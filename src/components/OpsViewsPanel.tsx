/**
 * AtithiOps V14.63 — Wave L Read-Only Ops Views Panel (`O-02`, `O-04`, `B9`, `C5`, `L3`, `J2`).
 * Lazy-loaded, strictly `previewData: null`, honest per-tab `LIVE PG16` badge, zero synthetic rows.
 */
import React, { useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { Activity, ShieldAlert } from 'lucide-react';
import { DataTableShell } from './DataTableShell';
import { StatusPill, SurfaceCard } from '../ui';
import { usePilotOpsResource } from '../hooks/usePilotOpsResource';
import type { ClientSessionUser } from '../domain/productApiClient';
import {
  OPS_VIEWS_LIVE_BADGE,
  OPS_VIEWS_OFFLINE_BADGE,
  agencyAlertsResponseSchema,
  eventQuotesResponseSchema,
  fetchAgencyAttendanceAlerts,
  fetchEventQuotes,
  fetchFraudMonitor,
  fetchLiveRoster,
  fetchPreprodGates,
  fetchStatutoryRegister,
  formatInrPaise,
  fraudMonitorResponseSchema,
  liveRosterResponseSchema,
  preprodGatesResponseSchema,
  statutoryRegisterResponseSchema,
  type AgencyAlertItem,
  type AgencyAlertsResponse,
  type EventQuoteItem,
  type EventQuotesResponse,
  type FraudMonitorResponse,
  type LiveRosterItem,
  type LiveRosterResponse,
  type PreprodGatesResponse,
  type StatutoryRegisterResponse,
} from '../domain/waveLClient';

export interface OpsViewsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
  allowedTabs?: readonly OpsViewTab[];
}

export type OpsViewTab =
  | 'live-roster'
  | 'fraud-monitor'
  | 'event-quotes'
  | 'agency-alerts'
  | 'statutory'
  | 'preprod-gates';

const TABS: Array<{ id: OpsViewTab; label: string }> = [
  { id: 'live-roster', label: 'Live Roster (O-02)' },
  { id: 'fraud-monitor', label: 'Fraud Signals (O-04)' },
  { id: 'event-quotes', label: 'Event Quotes (B9)' },
  { id: 'agency-alerts', label: 'Agency Alerts (C5)' },
  { id: 'statutory', label: 'Statutory Summary (L3)' },
  { id: 'preprod-gates', label: 'Pre-Prod Gates (J2)' },
];

function shortTs(ts: string): string {
  return ts.slice(0, 16).replace('T', ' ');
}

export function resolveAllowedOpsViewTabs(
  role: ClientSessionUser['role'] | undefined | null,
  allowedTabs?: readonly OpsViewTab[]
): OpsViewTab[] {
  const rolePermittedTabs: readonly OpsViewTab[] =
    role === 'BUYER'
      ? ['event-quotes']
      : role === 'AGENCY'
        ? ['agency-alerts']
        : role === 'ADMIN'
          ? TABS.map((t) => t.id)
          : [];
  const roleAllowedTabSet = new Set<OpsViewTab>(rolePermittedTabs);
  if (allowedTabs && allowedTabs.length > 0) {
    return allowedTabs.filter((tab) => roleAllowedTabSet.has(tab));
  }
  return [...rolePermittedTabs];
}

export function OpsViewsPanel({ authToken, authUser, allowedTabs }: OpsViewsPanelProps) {
  const resolvedAllowedTabs = resolveAllowedOpsViewTabs(authUser?.role, allowedTabs);
  const allowedTabSet = new Set<OpsViewTab>(resolvedAllowedTabs);
  const visibleTabs = TABS.filter((t) => allowedTabSet.has(t.id));
  const initialTab: OpsViewTab | null = visibleTabs[0]?.id ?? null;
  const [activeTab, setActiveTab] = useState<OpsViewTab | null>(initialTab);
  const [cursor, setCursor] = useState<string | null>(null);
  const isTabAllowed = (tab: OpsViewTab) => allowedTabSet.has(tab);
  const effectiveTab: OpsViewTab | null =
    activeTab !== null && isTabAllowed(activeTab) ? activeTab : initialTab;

  const handleTabChange = (next: OpsViewTab) => {
    if (!isTabAllowed(next)) return;
    setActiveTab(next);
    setCursor(null);
  };

  const rosterRes = usePilotOpsResource<LiveRosterResponse>({
    authToken,
    enabled: Boolean(authToken && isTabAllowed('live-roster') && effectiveTab === 'live-roster'),
    resourceKey: `wl-o02|${cursor ?? ''}`,
    loader: (t) => fetchLiveRoster(t, { limit: 20, cursor }),
    schema: liveRosterResponseSchema,
    previewData: null,
  });

  const fraudRes = usePilotOpsResource<FraudMonitorResponse>({
    authToken,
    enabled: Boolean(authToken && isTabAllowed('fraud-monitor') && effectiveTab === 'fraud-monitor'),
    resourceKey: 'wl-o04',
    loader: (t) => fetchFraudMonitor(t),
    schema: fraudMonitorResponseSchema,
    previewData: null,
  });

  const quotesRes = usePilotOpsResource<EventQuotesResponse>({
    authToken,
    enabled: Boolean(authToken && isTabAllowed('event-quotes') && effectiveTab === 'event-quotes'),
    resourceKey: `wl-b9|${cursor ?? ''}`,
    loader: (t) => fetchEventQuotes(t, { limit: 20, cursor }),
    schema: eventQuotesResponseSchema,
    previewData: null,
  });

  const alertsRes = usePilotOpsResource<AgencyAlertsResponse>({
    authToken,
    enabled: Boolean(authToken && isTabAllowed('agency-alerts') && effectiveTab === 'agency-alerts'),
    resourceKey: `wl-c5|${cursor ?? ''}`,
    loader: (t) => fetchAgencyAttendanceAlerts(t, { limit: 20, cursor }),
    schema: agencyAlertsResponseSchema,
    previewData: null,
  });

  const statRes = usePilotOpsResource<StatutoryRegisterResponse>({
    authToken,
    enabled: Boolean(authToken && isTabAllowed('statutory') && effectiveTab === 'statutory'),
    resourceKey: 'wl-l3',
    loader: (t) => fetchStatutoryRegister(t),
    schema: statutoryRegisterResponseSchema,
    previewData: null,
  });

  const gatesRes = usePilotOpsResource<PreprodGatesResponse>({
    authToken,
    enabled: Boolean(authToken && isTabAllowed('preprod-gates') && effectiveTab === 'preprod-gates'),
    resourceKey: 'wl-j2',
    loader: (t) => fetchPreprodGates(t),
    schema: preprodGatesResponseSchema,
    previewData: null,
  });

  const activeStatus =
    effectiveTab === 'live-roster'
      ? rosterRes.status
      : effectiveTab === 'fraud-monitor'
        ? fraudRes.status
        : effectiveTab === 'event-quotes'
          ? quotesRes.status
          : effectiveTab === 'agency-alerts'
            ? alertsRes.status
            : effectiveTab === 'statutory'
              ? statRes.status
              : effectiveTab === 'preprod-gates'
                ? gatesRes.status
                : 'idle';

  const isLive = activeStatus === 'live';

  const rosterCols = useMemo<ColumnDef<LiveRosterItem, unknown>[]>(
    () => [
      { id: 'booking', header: 'Booking', enableSorting: false, cell: ({ row }) => <span className="text-xs font-medium text-[var(--ao-ink)]">{row.original.bookingTitle}</span> },
      { id: 'role', header: 'Role', enableSorting: false, cell: ({ row }) => <span className="font-mono text-xs">{row.original.roleCode}</span> },
      { id: 'window', header: 'Shift Window', enableSorting: false, cell: ({ row }) => <span className="font-mono tabular-nums text-xs text-[var(--ao-ink-soft)]">{shortTs(row.original.shiftStart)} → {shortTs(row.original.shiftEnd)}</span> },
      { id: 'status', header: 'Status', enableSorting: false, cell: ({ row }) => <StatusPill tone="neutral" label={row.original.assignmentStatus} mono showDot={false} /> },
      { id: 'alerts', header: 'Open Alerts', enableSorting: false, cell: ({ row }) => <span className="font-mono tabular-nums text-xs font-semibold text-[var(--ao-ink)]">{row.original.openShiftAlertsCount}</span> },
    ],
    []
  );

  const quoteCols = useMemo<ColumnDef<EventQuoteItem, unknown>[]>(
    () => [
      { id: 'booking', header: 'Booking', enableSorting: false, cell: ({ row }) => <span className="text-xs font-medium text-[var(--ao-ink)]">{row.original.bookingTitle}</span> },
      { id: 'rate', header: 'Rate / Seat', enableSorting: false, cell: ({ row }) => <span className="font-mono tabular-nums text-xs">{formatInrPaise(row.original.quotedRatePaise)}</span> },
      { id: 'headcount', header: 'Seats', enableSorting: false, cell: ({ row }) => <span className="font-mono tabular-nums text-xs">{row.original.headcount}</span> },
      { id: 'total', header: 'Estimated Total', enableSorting: false, cell: ({ row }) => <span className="font-mono tabular-nums text-xs font-semibold text-[var(--ao-ink)]">{formatInrPaise(row.original.estimatedTotalPaise)}</span> },
      { id: 'status', header: 'Status', enableSorting: false, cell: ({ row }) => <StatusPill tone="neutral" label={row.original.status} mono showDot={false} /> },
    ],
    []
  );

  const alertCols = useMemo<ColumnDef<AgencyAlertItem, unknown>[]>(
    () => [
      { id: 'shiftRef', header: 'Shift Ref', enableSorting: false, cell: ({ row }) => <span className="font-mono text-xs text-[var(--ao-ink-soft)]">{row.original.shiftRef}</span> },
      { id: 'type', header: 'Alert Type', enableSorting: false, cell: ({ row }) => <span className="font-mono text-xs">{row.original.alertType}</span> },
      { id: 'eta', header: 'ETA (min)', enableSorting: false, cell: ({ row }) => <span className="font-mono tabular-nums text-xs">{row.original.etaMinutes ?? '—'}</span> },
      { id: 'status', header: 'Status', enableSorting: false, cell: ({ row }) => <StatusPill tone="neutral" label={row.original.status} mono showDot={false} /> },
      { id: 'created', header: 'Created', enableSorting: false, cell: ({ row }) => <span className="font-mono tabular-nums text-xs text-[var(--ao-ink-soft)]">{shortTs(row.original.createdAt)}</span> },
    ],
    []
  );

  return (
    <section
      data-testid="ops-views-panel"
      aria-label="Read-Only Operator, Buyer Quote, Agency Alert & Gate Views"
      className="space-y-5"
    >
      <SurfaceCard elevation={1} className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
              <h2 className="text-base font-semibold text-[var(--ao-ink)]">
                Ops, Quote &amp; Pre-Prod Gate Views (Read-Only PG16)
              </h2>
            </div>
            <p className="text-xs text-[var(--ao-ink-soft)]">
              Live PostgreSQL aggregates over rosters, risk signals, commercial quotes, shift alerts,
              statutory records, and external launch gates. Zero fabricated scores or mock rows.
            </p>
          </div>
          <span data-testid="ops-views-source-badge" className="inline-flex w-fit">
            <StatusPill
              tone={isLive ? 'success' : 'warn'}
              label={isLive ? OPS_VIEWS_LIVE_BADGE : OPS_VIEWS_OFFLINE_BADGE}
              mono
            />
          </span>
        </div>

        <div role="tablist" aria-label="Ops read-view tabs" className="flex flex-wrap gap-2 border-b border-[var(--ao-border)] pb-3">
          {visibleTabs.map((t) => (
            <button
              key={t.id}
              role="tab"
              type="button"
              aria-selected={effectiveTab === t.id}
              onClick={() => handleTabChange(t.id)}
              className={`ao-focus min-h-11 px-3 text-xs font-medium rounded-[var(--ao-radius-md)] border ${
                effectiveTab === t.id
                  ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                  : 'bg-[var(--ao-surface)] text-[var(--ao-ink-soft)] border-[var(--ao-border-control)] hover:bg-[var(--ao-hover-tint)]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {!authToken && (
          <div role="status" className="bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] text-[var(--ao-warn-fg)] rounded-[var(--ao-radius-md)] p-3 text-xs">
            Sign in with a verified product session to load live PG16 ops views. Zero synthetic rows
            are substituted offline.
          </div>
        )}
      </SurfaceCard>

      {effectiveTab === 'live-roster' && (
        <div className="space-y-3">
          <SurfaceCard elevation={1} padding="sm">
            <MetricCard
              label="Total Open Shift Alerts"
              value={rosterRes.status === 'live' && rosterRes.data ? String(rosterRes.data.totalOpenShiftAlertsCount) : '—'}
            />
          </SurfaceCard>
          <DataTableShell
            ariaLabel="Admin live shift roster"
            testId="ops-live-roster-table"
            data={rosterRes.status === 'live' && rosterRes.data ? rosterRes.data.items : []}
            columns={rosterCols}
            loading={rosterRes.status === 'loading'}
            error={rosterRes.status === 'error' ? `${rosterRes.errorCode}: ${rosterRes.error}` : null}
            emptyMessage="No active or confirmed assignments found."
            nextCursor={rosterRes.data?.nextCursor ?? null}
            onNextPage={() => rosterRes.data?.nextCursor && setCursor(rosterRes.data.nextCursor)}
            onRefresh={() => {
              setCursor(null);
              rosterRes.reload();
            }}
          />
        </div>
      )}

      {effectiveTab === 'fraud-monitor' && (
        <SurfaceCard elevation={1} className="space-y-4">
          {fraudRes.status === 'error' && (
            <div role="alert" className="bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] text-[var(--ao-danger-fg)] rounded-[var(--ao-radius-md)] p-3 text-xs flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{fraudRes.errorCode}: {fraudRes.error}</span>
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <MetricCard label="Disqualified Disputes" value={fraudRes.status === 'live' && fraudRes.data ? String(fraudRes.data.disqualifiedDisputesCount) : '—'} />
            <MetricCard label="Open Critical Grievances" value={fraudRes.status === 'live' && fraudRes.data ? String(fraudRes.data.openCriticalGrievancesCount) : '—'} />
            <MetricCard label="Expired KYC Docs (IST)" value={fraudRes.status === 'live' && fraudRes.data ? String(fraudRes.data.expiredKycDocsCount) : '—'} />
            <MetricCard label="Failed Outbox Items" value={fraudRes.status === 'live' && fraudRes.data ? String(fraudRes.data.failedOutboxCount) : '—'} />
            <MetricCard label="Self-Referral Check" value={fraudRes.status === 'live' && fraudRes.data ? fraudRes.data.selfReferralBlockedCheck : '—'} accent="green" />
            <MetricCard label="Worker Fee Invariant" value={fraudRes.status === 'live' && fraudRes.data ? fraudRes.data.workerFeeInvariant : '—'} accent="green" />
          </div>
        </SurfaceCard>
      )}

      {effectiveTab === 'event-quotes' && (
        <DataTableShell
          ariaLabel="Buyer event quote cost summaries"
          testId="ops-event-quotes-table"
          data={quotesRes.status === 'live' && quotesRes.data ? quotesRes.data.items : []}
          columns={quoteCols}
          loading={quotesRes.status === 'loading'}
          error={quotesRes.status === 'error' ? `${quotesRes.errorCode}: ${quotesRes.error}` : null}
          emptyMessage="No shift quotes recorded for this buyer scope."
          nextCursor={quotesRes.data?.nextCursor ?? null}
          onNextPage={() => quotesRes.data?.nextCursor && setCursor(quotesRes.data.nextCursor)}
          onRefresh={() => {
            setCursor(null);
            quotesRes.reload();
          }}
        />
      )}

      {effectiveTab === 'agency-alerts' && (
        <DataTableShell
          ariaLabel="Agency attendance alerts queue"
          testId="ops-agency-alerts-table"
          data={alertsRes.status === 'live' && alertsRes.data ? alertsRes.data.items : []}
          columns={alertCols}
          loading={alertsRes.status === 'loading'}
          error={alertsRes.status === 'error' ? `${alertsRes.errorCode}: ${alertsRes.error}` : null}
          emptyMessage="No attendance alerts matched active agency assignments."
          nextCursor={alertsRes.data?.nextCursor ?? null}
          onNextPage={() => alertsRes.data?.nextCursor && setCursor(alertsRes.data.nextCursor)}
          onRefresh={() => {
            setCursor(null);
            alertsRes.reload();
          }}
        />
      )}

      {effectiveTab === 'statutory' && (
        <SurfaceCard elevation={1} className="space-y-4">
          <div className="bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] text-[var(--ao-warn-fg)] rounded-[var(--ao-radius-md)] p-3 text-xs">
            {statRes.status === 'live' && statRes.data
              ? statRes.data.disclaimer
              : 'Legal/CA statutory sign-off pending external review'}
          </div>
          {statRes.status === 'error' && (
            <div role="alert" className="bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] text-[var(--ao-danger-fg)] rounded-[var(--ao-radius-md)] p-3 text-xs">
              {statRes.errorCode}: {statRes.error}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <MetricCard
              label="GST Invoices (FY Range)"
              value={
                statRes.status === 'live' && statRes.data
                  ? `${statRes.data.gstInvoicesCount} (${statRes.data.gstFyRange.minFy ?? '—'}–${statRes.data.gstFyRange.maxFy ?? '—'})`
                  : '—'
              }
            />
            <MetricCard label="DPDP Consents" value={statRes.status === 'live' && statRes.data ? String(statRes.data.dpdpConsentsCount) : '—'} />
            <MetricCard label="DPDP Legal Holds" value={statRes.status === 'live' && statRes.data ? String(statRes.data.dpdpLegalHoldCount) : '—'} />
            <MetricCard label="PoSH Acknowledgements" value={statRes.status === 'live' && statRes.data ? String(statRes.data.poshAcknowledgementsCount) : '—'} />
          </div>
        </SurfaceCard>
      )}

      {effectiveTab === 'preprod-gates' && (
        <SurfaceCard elevation={1} className="space-y-4">
          {gatesRes.status === 'error' && (
            <div role="alert" className="bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] text-[var(--ao-danger-fg)] rounded-[var(--ao-radius-md)] p-3 text-xs">
              {gatesRes.errorCode}: {gatesRes.error}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <MetricCard
              label="City Launch (Dark/Pilot/Gen)"
              value={
                gatesRes.status === 'live' && gatesRes.data
                  ? `${gatesRes.data.cityLaunchCounts.darkCount} / ${gatesRes.data.cityLaunchCounts.pilotOnlyCount} / ${gatesRes.data.cityLaunchCounts.generalCount}`
                  : '—'
              }
            />
            <MetricCard label="Policy Approvals" value={gatesRes.status === 'live' && gatesRes.data ? String(gatesRes.data.policyApprovalsCount) : '—'} />
            <MetricCard label="Ops Checklist Records" value={gatesRes.status === 'live' && gatesRes.data ? String(gatesRes.data.opsRecordsTotalCount) : '—'} />
            <MetricCard
              label="External Gates Pending"
              value={gatesRes.status === 'live' && gatesRes.data ? String(gatesRes.data.externalGatesPending.length) : '—'}
            />
          </div>
          {gatesRes.status === 'live' && gatesRes.data && (
            <p className="text-xs font-mono text-[var(--ao-muted)]">
              Pending external sign-offs: {gatesRes.data.externalGatesPending.join(', ')}
            </p>
          )}
        </SurfaceCard>
      )}
    </section>
  );
}

function MetricCard({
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

export default OpsViewsPanel;
