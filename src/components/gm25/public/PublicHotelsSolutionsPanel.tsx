import React, { useId } from 'react';
import { Layers, RefreshCw } from 'lucide-react';
import { Button, StatusPill, SurfaceCard } from '../../../ui';
import type { PublicApiError, PublicNetworkStatus } from './PublicHomeLandingPanel';

export interface HotelSolutionCapability {
  capabilityId: string;
  title: string;
  summary: string;
  auditGuarantee: string;
}

export interface PublicHotelsSolutionsPanelProps {
  capabilities?: HotelSolutionCapability[];
  loading?: boolean;
  networkStatus?: PublicNetworkStatus;
  httpError?: PublicApiError | null;
  onRefresh?: () => void;
  onRequestDemo?: () => void;
}

const ARCHITECTURE_PILLARS: { title: string; summary: string }[] = [
  {
    title: 'Multi-Agency Side-by-Side Comparison',
    summary: 'Evaluate vendor quotes on deterministic BigInt paise totals, historical fill consistency, and zero worker deductions.',
  },
  {
    title: '15-Minute Gate QR & Supervised Basement Fallback',
    summary: 'Enforce time-bounded arrival verification with explicit captain manual recovery whenever basement signal drops.',
  },
  {
    title: 'Partial-Shift, Overtime & Mid-Event Swap Continuity',
    summary: 'Preserve outgoing worker earned wages atomically during seat handoffs with dual Maker-Checker controls.',
  },
  {
    title: 'Intra-State & Inter-State GST Reconciliation',
    summary: 'Segregate CGST/SGST and IGST cleanly per venue GST state code across pan-India hotel groups.',
  },
];

/**
 * Public Hotels Solutions (`public.hotels.solutions`):
 * Architectural overview of venue capabilities without fabricated ROI claims or mock case studies.
 */
export function PublicHotelsSolutionsPanel({
  capabilities = [],
  loading = false,
  networkStatus = 'ONLINE',
  httpError = null,
  onRefresh,
  onRequestDemo,
}: PublicHotelsSolutionsPanelProps) {
  const titleId = useId();
  const descId = useId();

  return (
    <section
      aria-labelledby={titleId}
      aria-describedby={descId}
      data-testid="public-hotels-solutions-panel"
      data-destination="public.hotels.solutions"
      className="space-y-4 text-[var(--ao-ink)]"
    >
      <SurfaceCard elevation={1} padding="md" className="space-y-4">
        <header className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Layers className="h-5 w-5 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
              <h1 id={titleId} className="text-xl font-bold text-[var(--ao-ink)]">
                Hotel &amp; Banquet Operations Architecture
              </h1>
              <StatusPill tone="petrol" label="All India Hotel Groups" />
            </div>
            <p id={descId} className="text-xs text-[var(--ao-ink-soft)]">
              Designed for full-service hotels, convention centres, and multi-property hospitality chains across India.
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
                Refresh Catalog
              </Button>
            )}
            {onRequestDemo && (
              <Button type="button" variant="primary" onClick={onRequestDemo}>
                Request Walkthrough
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
              ? 'Offline mode active — live property-specific solution templates unavailable until connected.'
              : `Failed to fetch live capability templates (${httpError?.code ?? `HTTP_${httpError?.status}`}): ${httpError?.message ?? ''}`}
          </div>
        )}
      </SurfaceCard>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {ARCHITECTURE_PILLARS.map((pillar) => (
          <SurfaceCard key={pillar.title} elevation={1} padding="md" className="space-y-2">
            <h2 className="text-sm font-bold text-[var(--ao-ink)]">{pillar.title}</h2>
            <p className="text-xs text-[var(--ao-ink-soft)]">{pillar.summary}</p>
          </SurfaceCard>
        ))}
      </div>

      <SurfaceCard elevation={0} tone="soft" padding="md" className="space-y-2">
        <h2 className="text-sm font-semibold text-[var(--ao-ink)]">Configured Venue Workflow Templates</h2>
        {capabilities.length === 0 ? (
          <p className="text-xs text-[var(--ao-muted)]" data-testid="public-hotels-solutions-empty">
            No live venue workflow packs loaded. Connect an authenticated tenant catalog to inspect deployed hotel templates.
          </p>
        ) : (
          <ul className="space-y-2">
            {capabilities.map((cap) => (
              <li
                key={cap.capabilityId}
                className="p-3 rounded-lg border border-[var(--ao-border)] bg-[var(--ao-surface)] space-y-1"
              >
                <div className="text-xs font-bold text-[var(--ao-ink)]">{cap.title}</div>
                <div className="text-xs text-[var(--ao-ink-soft)]">{cap.summary}</div>
                <div className="text-xs font-medium text-[var(--ao-petrol)]">{cap.auditGuarantee}</div>
              </li>
            ))}
          </ul>
        )}
      </SurfaceCard>
    </section>
  );
}
