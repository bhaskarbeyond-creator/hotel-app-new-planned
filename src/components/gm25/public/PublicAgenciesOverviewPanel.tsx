import React, { useId } from 'react';
import { RefreshCw, Users } from 'lucide-react';
import { Button, StatusPill, SurfaceCard, ZeroFeeTrustShield } from '../../../ui';
import type { PublicApiError, PublicNetworkStatus } from './PublicHomeLandingPanel';

export interface AgencyPartnerEligibilityCriteria {
  criteriaId: string;
  label: string;
  requirement: string;
}

export interface PublicAgenciesOverviewPanelProps {
  eligibilityCriteria?: AgencyPartnerEligibilityCriteria[];
  loading?: boolean;
  networkStatus?: PublicNetworkStatus;
  httpError?: PublicApiError | null;
  onRefresh?: () => void;
  onContactPartnerDesk?: () => void;
}

const AGENCY_PRINCIPLES: { title: string; detail: string }[] = [
  {
    title: 'Standby Callouts & Fair Replacement Priority',
    detail: 'Fill sudden dropouts across active shifts through structured standby pools and documented replacement offers.',
  },
  {
    title: 'Immutable Protected Worker Wages',
    detail: 'Worker base earnings settle cleanly via direct bank DBT without deductions, hidden charges, or wallet lock-ins.',
  },
  {
    title: 'Transparent Contractor GST & Section 194C/194J TDS',
    detail: 'Invoice settlement computes statutory GST and applicable contractor TDS on taxable base in BigInt paise.',
  },
  {
    title: 'Race-Safe Mid-Event Seat Swaps',
    detail: 'Concurrent replacement attempts lock optimistically per seat so double-assignments and interval overlaps never commit.',
  },
];

/**
 * Public Agencies Overview (`public.agencies.overview`):
 * Pan-India staffing partner overview with zero fake commission claims or fabricated partner counts.
 */
export function PublicAgenciesOverviewPanel({
  eligibilityCriteria = [],
  loading = false,
  networkStatus = 'ONLINE',
  httpError = null,
  onRefresh,
  onContactPartnerDesk,
}: PublicAgenciesOverviewPanelProps) {
  const titleId = useId();
  const descId = useId();

  return (
    <section
      aria-labelledby={titleId}
      aria-describedby={descId}
      data-testid="public-agencies-overview-panel"
      data-destination="public.agencies.overview"
      className="space-y-4 text-[var(--ao-ink)]"
    >
      <SurfaceCard elevation={1} padding="md" className="space-y-4">
        <header className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Users className="h-5 w-5 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
              <h1 id={titleId} className="text-xl font-bold text-[var(--ao-ink)]">
                Staffing Agency Partner Platform
              </h1>
              <ZeroFeeTrustShield compact />
            </div>
            <p id={descId} className="text-xs text-[var(--ao-ink-soft)]">
              Built for verified hospitality manpower suppliers operating across single or multiple Indian states.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {onRefresh && (
              <Button
                type="button"
                variant="secondary"
                loading={loading}
                onClick={onRefresh}
                leftIcon={<RefreshCw className="h-4 w-4" />}
              >
                Refresh Requirements
              </Button>
            )}
            {onContactPartnerDesk && (
              <Button type="button" variant="primary" onClick={onContactPartnerDesk}>
                Partner Desk Inquiry
              </Button>
            )}
          </div>
        </header>

        {(httpError || networkStatus === 'OFFLINE') && (
          <div
            role="alert"
            className="p-4 rounded-lg border border-[var(--ao-border-strong)] bg-[var(--ao-brass-tint)] text-xs text-[var(--ao-ink)]"
          >
            {networkStatus === 'OFFLINE'
              ? 'Offline connection — live state-wise agency KYC requirements unavailable until online.'
              : `Partner requirements API failed (${httpError?.code ?? `HTTP_${httpError?.status}`}): ${httpError?.message ?? ''}`}
          </div>
        )}
      </SurfaceCard>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {AGENCY_PRINCIPLES.map((item) => (
          <SurfaceCard key={item.title} elevation={1} padding="md" className="space-y-2">
            <h2 className="text-sm font-bold text-[var(--ao-ink)]">{item.title}</h2>
            <p className="text-xs text-[var(--ao-ink-soft)]">{item.detail}</p>
          </SurfaceCard>
        ))}
      </div>

      <SurfaceCard elevation={0} tone="soft" padding="md" className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold text-[var(--ao-ink)]">Live State Onboarding Checklist</h2>
          <StatusPill tone="neutral" label="Zero Fake Partner Counts" showDot={false} />
        </div>
        {eligibilityCriteria.length === 0 ? (
          <p className="text-xs text-[var(--ao-muted)]" data-testid="public-agencies-empty">
            No regional onboarding criteria fetched yet. Connect to load CA and labour compliance checklists for your operating Indian states.
          </p>
        ) : (
          <ul className="space-y-2">
            {eligibilityCriteria.map((row) => (
              <li
                key={row.criteriaId}
                className="p-3 rounded-lg border border-[var(--ao-border)] bg-[var(--ao-surface)] space-y-1"
              >
                <div className="text-xs font-bold text-[var(--ao-ink)]">{row.label}</div>
                <div className="text-xs text-[var(--ao-ink-soft)]">{row.requirement}</div>
              </li>
            ))}
          </ul>
        )}
      </SurfaceCard>
    </section>
  );
}
