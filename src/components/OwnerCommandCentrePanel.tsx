/**
 * O-00 — Owner Command Centre KPI Summary Panel (Wave B, Live-First PG16)
 *
 * Uses `usePilotOpsResource` with strict `zod/mini` schema validation.
 * Shows honest `LIVE PG16` vs `PREVIEW / OFFLINE — sign in as Admin` badges.
 */
import React from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BarChart3,
  CheckCircle2,
  FileCheck2,
  Info,
  KeyRound,
  RefreshCw,
  Scale,
  ShieldCheck,
  Users,
  Wallet,
} from 'lucide-react';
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
  onSelectSection?: (sectionId: string) => void;
}

export function OwnerCommandCentrePanel({
  authToken,
  authUser,
  onSelectSection,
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

  const exceptionCount = data
    ? data.shiftAlerts.sosOpen + data.workerKyc.expired + data.financeShiftCloses.disputed
    : null;

  const healthItems = [
    {
      id: 'sos',
      label: 'SOS Open',
      count: data ? data.shiftAlerts.sosOpen : null,
      target: 'disputes-trust',
    },
    {
      id: 'expired-kyc',
      label: 'Expired KYC',
      count: data ? data.workerKyc.expired : null,
      target: 'compliance-dpdp',
    },
    {
      id: 'disputed-closes',
      label: 'Disputed Closes',
      count: data ? data.financeShiftCloses.disputed : null,
      target: 'finance-gst',
    },
  ];

  const recordLinks = [
    {
      id: 'open-disputes',
      sectionId: 'disputes-trust',
      label: 'Open Disputes',
      meta: data
        ? `SOS open: ${data.shiftAlerts.sosOpen}`
        : 'Escalations & dispute queue',
      icon: Scale,
    },
    {
      id: 'pending-approvals',
      sectionId: 'approvals',
      label: 'Pending Approvals',
      meta: 'Maker-checker review inbox',
      icon: FileCheck2,
    },
    {
      id: 'finance-gst',
      sectionId: 'finance-gst',
      label: 'Finance & GST',
      meta: data
        ? `Disputed closes: ${data.financeShiftCloses.disputed}`
        : 'Read-only GST & close ledger',
      icon: Wallet,
    },
    {
      id: 'reports',
      sectionId: 'reports',
      label: 'Reports',
      meta: 'Muster & operational summaries',
      icon: BarChart3,
    },
    {
      id: 'people-access',
      sectionId: 'user-directory',
      label: 'People & Access',
      meta: 'Masked tenant user directory',
      icon: Users,
    },
    {
      id: 'active-sessions',
      sectionId: 'active-sessions',
      label: 'Active Sessions',
      meta: 'Inspect & revoke cookie sessions',
      icon: KeyRound,
    },
  ];

  const cards = [
    {
      id: 'bookings',
      sectionId: 'bookings',
      label: 'Bookings (Total)',
      value: data ? data.bookings.total : '—',
      detail: data
        ? data.bookings.total === 0
          ? 'No active bookings recorded in this tenant yet.'
          : `Open ${data.bookings.open} · Allocated ${data.bookings.allocated} · In Progress ${data.bookings.inProgress} · Reconciling ${data.bookings.reconciling} · Closed ${data.bookings.closed}`
        : 'Connect live PG16 as Admin to view booking counts.',
      icon: Activity,
      tone: 'neutral' as const,
      actionLabel: 'View Bookings',
    },
    {
      id: 'alerts',
      sectionId: 'disputes-trust',
      label: 'Shift Alerts & SOS',
      value: data ? data.shiftAlerts.open : '—',
      detail: data
        ? data.shiftAlerts.open === 0 && data.shiftAlerts.sosOpen === 0
          ? 'All clear — zero open shift alerts or SOS escalations.'
          : `Open ${data.shiftAlerts.open} · SOS Open ${data.shiftAlerts.sosOpen} · Ack ${data.shiftAlerts.acknowledged} · Resolved ${data.shiftAlerts.resolved}`
        : 'Connect live PG16 as Admin to view shift alerts.',
      icon: AlertTriangle,
      tone: data && data.shiftAlerts.sosOpen > 0 ? ('danger' as const) : data ? ('positive' as const) : ('neutral' as const),
      actionLabel: 'Review Alerts',
    },
    {
      id: 'kyc',
      sectionId: 'compliance-dpdp',
      label: 'Worker KYC (IST Expiry)',
      value: data ? data.workerKyc.expired : '—',
      detail: data
        ? data.workerKyc.expired === 0 && data.workerKyc.pending === 0
          ? 'No expired or pending worker KYC records today.'
          : `Expired ${data.workerKyc.expired} · Expiring ≤30d ${data.workerKyc.expiringSoon} · Verified ${data.workerKyc.verified} · Pending ${data.workerKyc.pending}`
        : 'Connect live PG16 as Admin to view IST KYC expiry totals.',
      icon: ShieldCheck,
      tone: data && data.workerKyc.expired > 0 ? ('danger' as const) : data ? ('positive' as const) : ('neutral' as const),
      actionLabel: 'Inspect KYC',
    },
    {
      id: 'standby',
      sectionId: 'team-leads',
      label: 'Standby Pool Ready',
      value: data ? data.standbyPool.ready : '—',
      detail: data
        ? data.standbyPool.total === 0
          ? 'No standby pool capacity registered yet.'
          : `Ready ${data.standbyPool.ready} · Assigned ${data.standbyPool.assigned} · Unavailable ${data.standbyPool.unavailable} (Total ${data.standbyPool.total})`
        : 'Connect live PG16 as Admin to view standby pool capacity.',
      icon: Users,
      tone: 'neutral' as const,
      actionLabel: 'Team Leads',
    },
    {
      id: 'dpdp',
      sectionId: 'compliance-dpdp',
      label: 'DPDP Consent Audit',
      value: data ? data.dpdpConsents.total : '—',
      detail: data
        ? data.dpdpConsents.total === 0
          ? 'No append-only DPDP consent events recorded yet.'
          : `Consents ${data.dpdpConsents.consents} · Withdrawals ${data.dpdpConsents.withdrawals} · Exports ${data.dpdpConsents.exports}`
        : 'Connect live PG16 as Admin to view consent audit totals.',
      icon: ShieldCheck,
      tone: 'neutral' as const,
      actionLabel: 'Consent Log',
    },
    {
      id: 'closes',
      sectionId: 'finance-gst',
      label: 'Finance Shift Closes',
      value: data ? data.financeShiftCloses.total : '—',
      detail: data
        ? data.financeShiftCloses.total === 0
          ? 'No shift close records submitted yet.'
          : `Submitted ${data.financeShiftCloses.submitted} · Approved ${data.financeShiftCloses.financeApproved} · Disputed ${data.financeShiftCloses.disputed}`
        : 'Connect live PG16 as Admin to view shift close totals.',
      icon: CheckCircle2,
      tone: data && data.financeShiftCloses.disputed > 0 ? ('warning' as const) : data ? ('positive' as const) : ('neutral' as const),
      actionLabel: 'Finance & GST',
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
                  Operator HQ · Tenant-Scoped PG16 Aggregates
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
              <p className="text-xs text-[var(--ao-muted)] tabular-nums">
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

        {/* Exception-first Readiness & Health strip */}
        <div
          aria-label="Operational readiness and exceptions"
          className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] rounded-[var(--ao-radius-md)]"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ao-muted)]">
              Readiness
            </span>
            <StatusPill
              tone={
                exceptionCount === null
                  ? 'neutral'
                  : exceptionCount > 0
                    ? 'danger'
                    : 'success'
              }
              label={
                exceptionCount === null
                  ? 'Awaiting Live PG16'
                  : exceptionCount > 0
                    ? `${exceptionCount} Needs Action`
                    : 'Healthy · 0 Exceptions'
              }
              showDot
              mono
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {healthItems.map((item) => {
              const hasIssue = item.count !== null && item.count > 0;
              const pill = (
                <StatusPill
                  tone={item.count === null ? 'neutral' : hasIssue ? 'danger' : 'success'}
                  label={`${item.label}: ${item.count === null ? '—' : item.count}`}
                  mono
                />
              );
              return onSelectSection ? (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectSection(item.target)}
                  className="ao-focus min-h-11 inline-flex items-center px-1 rounded-[var(--ao-radius-md)] hover:bg-[var(--ao-hover-tint)] transition-colors"
                >
                  {pill}
                </button>
              ) : (
                <span key={item.id} className="inline-flex items-center">
                  {pill}
                </span>
              );
            })}
          </div>
        </div>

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
            const body = (
              <>
                <div className="flex items-center justify-between gap-2 w-full">
                  <span className="text-xs font-medium">{card.label}</span>
                  <Icon className="h-4 w-4 shrink-0 opacity-75" aria-hidden="true" />
                </div>
                <div className="font-display tracking-tight tabular-nums text-2xl font-semibold">{card.value}</div>
                <p className="text-[11px] opacity-85">{card.detail}</p>
                {onSelectSection && (
                  <p className="text-[11px] font-semibold text-[var(--ao-petrol)] pt-1">
                    {card.actionLabel} →
                  </p>
                )}
              </>
            );
            return onSelectSection ? (
              <button
                key={card.id}
                type="button"
                data-testid={`command-kpi-${card.id}`}
                onClick={() => onSelectSection(card.sectionId)}
                className={`ao-focus min-h-11 w-full text-left p-4 border rounded-[var(--ao-radius-md)] space-y-1.5 transition-colors hover:bg-[var(--ao-hover-tint)] ${toneClasses[card.tone]}`}
              >
                {body}
              </button>
            ) : (
              <article
                key={card.id}
                data-testid={`command-kpi-${card.id}`}
                className={`p-4 border rounded-[var(--ao-radius-md)] space-y-1.5 ${toneClasses[card.tone]}`}
              >
                {body}
              </article>
            );
          })}
        </div>

        {onSelectSection && (
          <nav
            aria-label="Exception-to-record destinations"
            data-testid="command-record-links"
            className="pt-4 border-t border-[var(--ao-border)] space-y-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ao-muted)]">
                Direct Record Destinations
              </h2>
              <span className="text-[11px] text-[var(--ao-muted)]">
                Jump directly to live operator queues
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {recordLinks.map((link) => {
                const LinkIcon = link.icon;
                return (
                  <button
                    key={link.id}
                    type="button"
                    data-testid={`command-nav-${link.sectionId}`}
                    onClick={() => onSelectSection(link.sectionId)}
                    className="ao-focus min-h-11 w-full flex items-center justify-between gap-3 px-3.5 py-2.5 text-left rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-surface)] text-[var(--ao-ink)] hover:bg-[var(--ao-tonal-soft)] transition-colors"
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <LinkIcon className="h-4 w-4 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
                      <span className="min-w-0">
                        <span className="block text-xs font-semibold truncate">{link.label}</span>
                        <span className="block text-[11px] text-[var(--ao-muted)] truncate">
                          {link.meta}
                        </span>
                      </span>
                    </span>
                    <ArrowRight className="h-3.5 w-3.5 text-[var(--ao-muted)] shrink-0" aria-hidden="true" />
                  </button>
                );
              })}
            </div>
          </nav>
        )}
      </SurfaceCard>
    </section>
  );
}

export default OwnerCommandCentrePanel;
