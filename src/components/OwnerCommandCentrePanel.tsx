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
    neutral: 'bg-[#F8FAFC] border-[#E2E8F0] text-[#0F172A]',
    positive: 'bg-[#F0FDF4] border-[#BBF7D0] text-[#14532D]',
    warning: 'bg-[#FFFBEB] border-[#FDE68A] text-[#78350F]',
    danger: 'bg-[#FEF2F2] border-[#FECACA] text-[#7F1D1D]',
  };

  return (
    <section
      data-testid="owner-command-centre-panel"
      aria-labelledby="owner-command-centre-title"
      className="space-y-4"
    >
      <div className="bg-white border border-[#E2E8F0] rounded-lg p-4 sm:p-6 space-y-5">
        <header className="space-y-2 border-b border-[#E2E8F0] pb-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <h2
              id="owner-command-centre-title"
              className="text-lg font-semibold text-[#0F172A] flex items-center gap-2"
            >
              <Activity className="h-5 w-5 text-[#1D4ED8] shrink-0" aria-hidden="true" />
              <span>Owner Command Centre KPIs</span>
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <span
                data-testid="command-centre-mode-badge"
                className={`text-[11px] font-mono px-2 py-0.5 rounded border ${
                  isLive
                    ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#14532D]'
                    : 'bg-[#FFFBEB] border-[#FDE68A] text-[#78350F]'
                }`}
              >
                {badgeText}
              </span>
              <button
                type="button"
                disabled={!canQueryLive || resource.status === 'loading'}
                onClick={resource.reload}
                className="min-h-11 px-3 py-1.5 inline-flex items-center gap-1.5 text-xs font-medium bg-white border border-[#CBD5E1] text-[#0F172A] rounded-md hover:bg-[#F8FAFC] disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${resource.status === 'loading' ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>Refresh</span>
              </button>
            </div>
          </div>
          <p className="text-xs text-[#475569]">
            O-00 · Tenant-scoped PostgreSQL 16 operational aggregates (IST date:{' '}
            <span className="font-mono">{data ? data.istDate : '—'}</span>
            {data ? ` · synced ${data.generatedAt.slice(11, 19)} UTC` : ' · no live data loaded'}).
          </p>
        </header>

        {!isLive && (
          <div
            role="note"
            className="flex items-start gap-2.5 px-3.5 py-3 bg-[#EFF6FF] border border-[#BFDBFE] rounded-md text-xs text-[#1E3A8A]"
          >
            <Info className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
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
            className="px-3.5 py-3 bg-[#FEF2F2] border border-[#FECACA] rounded-md text-xs text-[#7F1D1D]"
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
                className={`p-4 border rounded-md space-y-1.5 ${toneClasses[card.tone]}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium opacity-90">{card.label}</span>
                  <Icon className="h-4 w-4 shrink-0 opacity-75" aria-hidden="true" />
                </div>
                <div className="text-2xl font-semibold font-mono tabular-nums">{card.value}</div>
                <p className="text-[11px] opacity-80 leading-relaxed">{card.detail}</p>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}

export default OwnerCommandCentrePanel;
