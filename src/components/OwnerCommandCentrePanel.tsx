/**
 * O-00 — Owner Command Centre KPI Summary Panel (Wave B, Live-First PG16)
 *
 * Uses `usePilotOpsResource` with strict `zod/mini` schema validation.
 * Shows honest `LIVE PG16` vs `PREVIEW / OFFLINE — sign in as Admin` badges.
 */
import React from 'react';
import { Activity, AlertTriangle, CheckCircle2, Info, RefreshCw, ShieldCheck, Users } from 'lucide-react';
import { usePilotOpsResource } from '../hooks/usePilotOpsResource';
import {
  ADMIN_PREVIEW_BADGE_LABEL,
  WAVE_B_LIVE_BADGE_LABEL,
  commandCentreSummarySchema,
  fetchCommandCentreSummary,
  type CommandCentreSummary,
} from '../domain/waveBClient';
import type { ClientSessionUser } from '../domain/productApiClient';
import { Button, StatusPill, SurfaceCard } from '../ui';

export interface OwnerCommandCentrePanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
}

export function OwnerCommandCentrePanel({
  authToken,
  authUser,
}: OwnerCommandCentrePanelProps) {
  const isAdmin = authUser?.role === 'ADMIN';
  const canQueryLive = Boolean(authToken) && isAdmin;

  const resource = usePilotOpsResource<CommandCentreSummary>({
    authToken: canQueryLive ? authToken : null,
    enabled: canQueryLive,
    resourceKey: authUser?.tenantId ?? null,
    loader: (tok) => fetchCommandCentreSummary(tok),
    schema: commandCentreSummarySchema,
    previewData: null,
  });

  const isLive = resource.status === 'live' && resource.data !== null;
  const data = isLive ? resource.data : null;

  const badgeText = isLive ? WAVE_B_LIVE_BADGE_LABEL : ADMIN_PREVIEW_BADGE_LABEL;

  const cards = [
    {
      id: 'bookings',
      label: 'Bookings (Total)',
      value: data ? data.bookings.total : '—',
      detail: data
        ? `Open ${data.bookings.open} · Allocated ${data.bookings.allocated} · In Progress ${data.bookings.inProgress} · Reconciling ${data.bookings.reconciling} · Closed ${data.bookings.closed}`
        : 'Connect live PG16 as Admin to view booking counts.',
      icon: Activity,
      tone: 'neutral' as const,
    },
    {
      id: 'alerts',
      label: 'Shift Alerts & SOS',
      value: data ? data.shiftAlerts.open : '—',
      detail: data
        ? `Open ${data.shiftAlerts.open} · SOS Open ${data.shiftAlerts.sosOpen} · Ack ${data.shiftAlerts.acknowledged} · Resolved ${data.shiftAlerts.resolved}`
        : 'Connect live PG16 as Admin to view shift alerts.',
      icon: AlertTriangle,
      tone: data && data.shiftAlerts.sosOpen > 0 ? ('danger' as const) : ('neutral' as const),
    },
    {
      id: 'kyc',
      label: 'Worker KYC (IST Expiry)',
      value: data ? data.workerKyc.expired : '—',
      detail: data
        ? `Expired ${data.workerKyc.expired} · Expiring ≤30d ${data.workerKyc.expiringSoon} · Verified ${data.workerKyc.verified} · Pending ${data.workerKyc.pending}`
        : 'Connect live PG16 as Admin to view IST KYC expiry totals.',
      icon: ShieldCheck,
      tone: data && data.workerKyc.expired > 0 ? ('danger' as const) : ('neutral' as const),
    },
    {
      id: 'standby',
      label: 'Standby Pool Ready',
      value: data ? data.standbyPool.ready : '—',
      detail: data
        ? `Ready ${data.standbyPool.ready} · Assigned ${data.standbyPool.assigned} · Unavailable ${data.standbyPool.unavailable} (Total ${data.standbyPool.total})`
        : 'Connect live PG16 as Admin to view standby pool capacity.',
      icon: Users,
      tone: 'neutral' as const,
    },
    {
      id: 'dpdp',
      label: 'DPDP Consent Audit',
      value: data ? data.dpdpConsents.total : '—',
      detail: data
        ? `Consents ${data.dpdpConsents.consents} · Withdrawals ${data.dpdpConsents.withdrawals} · Exports ${data.dpdpConsents.exports}`
        : 'Connect live PG16 as Admin to view consent audit totals.',
      icon: ShieldCheck,
      tone: 'neutral' as const,
    },
    {
      id: 'closes',
      label: 'Finance Shift Closes',
      value: data ? data.financeShiftCloses.total : '—',
      detail: data
        ? `Submitted ${data.financeShiftCloses.submitted} · Approved ${data.financeShiftCloses.financeApproved} · Disputed ${data.financeShiftCloses.disputed}`
        : 'Connect live PG16 as Admin to view shift close totals.',
      icon: CheckCircle2,
      tone: data && data.financeShiftCloses.disputed > 0 ? ('warning' as const) : ('neutral' as const),
    },
  ];

  const toneClasses = {
    neutral: 'bg-[var(--ao-tonal-soft)] border-[var(--ao-border)] text-[var(--ao-ink)]',
    positive: 'bg-[var(--ao-success-bg)] border-[var(--ao-success-border)] text-[var(--ao-success-fg)]',
    warning: 'bg-[var(--ao-warn-bg)] border-[var(--ao-warn-border)] text-[var(--ao-warn-fg)]',
    danger: 'bg-[var(--ao-danger-bg)] border-[var(--ao-danger-border)] text-[var(--ao-danger-fg)]',
  };

  return (
    <section
      data-testid="owner-command-centre-panel"
      aria-label="Owner Command Centre KPIs"
      className="space-y-4"
    >
      <SurfaceCard elevation={1} padding="md" className="space-y-5">
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--ao-border)] pb-4">
          <div className="flex items-start gap-3 min-w-0">
            <Activity className="h-5 w-5 text-[var(--ao-petrol)] shrink-0 mt-1" aria-hidden="true" />
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ao-muted)]">
                  OPERATOR HQ · Tenant-Scoped PG16 Aggregates
                </span>
                <span data-testid="command-centre-mode-badge">
                  <StatusPill
                    tone={isLive ? 'success' : 'warn'}
                    label={badgeText}
                    mono
                  />
                </span>
              </div>
              <h1 className="font-display text-2xl font-semibold tracking-tight text-[var(--ao-ink)]">
                Owner Command Centre KPIs
              </h1>
              <p className="text-xs text-[var(--ao-muted)]">
                {`IST date: ${data ? data.istDate : '—'}${data ? ` · synced ${data.generatedAt.slice(11, 19)} UTC` : ' · no live data loaded'}`}
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="secondary"
            disabled={!canQueryLive || resource.status === 'loading'}
            onClick={resource.reload}
            leftIcon={
              <RefreshCw
                className={`h-3.5 w-3.5 ${resource.status === 'loading' ? 'animate-spin' : ''}`}
              />
            }
            className="text-xs px-3 shrink-0"
          >
            Refresh
          </Button>
        </header>

        {!isLive && (
          <div
            role="note"
            className="flex items-start gap-2.5 px-3.5 py-2.5 bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-ink-soft)]"
          >
            <Info className="h-4 w-4 shrink-0 mt-0.5 text-[var(--ao-petrol)]" aria-hidden="true" />
            <span>
              {authToken && !isAdmin
                ? `Signed in as ${authUser?.role ?? 'non-admin'}. Command Centre KPIs require an ADMIN session — no metrics are displayed.`
                : resource.status === 'loading'
                ? 'Loading live PostgreSQL 16 metrics…'
                : `${ADMIN_PREVIEW_BADGE_LABEL}. Live metrics are unavailable until connected to PostgreSQL 16 as an Admin.`}
            </span>
          </div>
        )}

        {resource.status === 'error' && resource.error && (
          <div
            role="alert"
            data-testid="command-centre-error"
            className="px-3.5 py-3 bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-danger-fg)]"
          >
            {resource.error} ({resource.errorCode})
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {cards.map((card) => {
            const Icon = card.icon;
            return (
              <article
                key={card.id}
                data-testid={`command-kpi-${card.id}`}
                className={`p-4 border rounded-[var(--ao-radius-md)] space-y-1.5 ${toneClasses[card.tone]}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium">{card.label}</span>
                  <Icon className="h-4 w-4 shrink-0 opacity-75" aria-hidden="true" />
                </div>
                <div className="font-display tracking-tight tabular-nums text-2xl font-semibold">{card.value}</div>
                <p className="text-[11px] opacity-85">{card.detail}</p>
              </article>
            );
          })}
        </div>
      </SurfaceCard>
    </section>
  );
}

export default OwnerCommandCentrePanel;
