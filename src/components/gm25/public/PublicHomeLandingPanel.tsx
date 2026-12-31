import React, { useId } from 'react';
import { Building2, Compass, RefreshCw, ShieldCheck, Users } from 'lucide-react';
import { Button, StatusPill, SurfaceCard, ZeroFeeTrustShield } from '../../../ui';

export type PublicNetworkStatus = 'ONLINE' | 'OFFLINE';

export interface PublicApiError {
  status: number;
  code: string;
  message: string;
}

export type PublicDestinationId =
  | 'public.overview.home'
  | 'public.hotels.demo'
  | 'public.hotels.overview'
  | 'public.agencies.overview'
  | 'public.overview.zero-fee'
  | 'public.security.audit'
  | 'public.security.architecture'
  | 'public.overview.cities'
  | 'public.access.support'
  | 'public.pricing.overview';

export interface PublicHomeLandingPanelProps {
  liveDeploymentCount?: number | null;
  activeRegionLabels?: string[];
  loading?: boolean;
  networkStatus?: PublicNetworkStatus;
  httpError?: PublicApiError | null;
  onSelectDestination?: (destination: PublicDestinationId) => void;
  onRefresh?: () => void;
}

const QUICK_LINKS: { id: PublicDestinationId; label: string }[] = [
  { id: 'public.hotels.overview', label: 'Hotel Solutions' },
  { id: 'public.hotels.demo', label: 'Request Venue Demo' },
  { id: 'public.agencies.overview', label: 'Staffing Agencies' },
  { id: 'public.overview.zero-fee', label: 'Zero-Fee Workers' },
  { id: 'public.pricing.overview', label: 'Pricing Architecture' },
  { id: 'public.overview.cities', label: 'Pan-India Coverage' },
];

/**
 * Public Landing (`public.overview.home`):
 * Pan-India Light Mode overview with skip-navigation, honest live-telemetry notice
 * (zero fabricated customer counts or SLAs), and role-specific journeys.
 */
export function PublicHomeLandingPanel({
  liveDeploymentCount = null,
  activeRegionLabels = [],
  loading = false,
  networkStatus = 'ONLINE',
  httpError = null,
  onSelectDestination,
  onRefresh,
}: PublicHomeLandingPanelProps) {
  const titleId = useId();
  const mainId = useId();
  const descId = useId();

  return (
    <section
      aria-labelledby={titleId}
      aria-describedby={descId}
      data-testid="public-home-landing-panel"
      data-destination="public.overview.home"
      className="space-y-6 text-[var(--ao-ink)]"
    >
      <a href={`#${mainId}`} className="sr-only focus:not-sr-only text-sm font-semibold text-[var(--ao-petrol)] underline">
        Skip to AtithiOps public overview
      </a>

      <SurfaceCard elevation={1} padding="lg" className="space-y-5">
        <header className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <StatusPill tone="petrol" label="Pan-India Hospitality Operations" />
              <ZeroFeeTrustShield compact />
            </div>
            {onRefresh && (
              <Button
                type="button"
                variant="secondary"
                loading={loading}
                onClick={onRefresh}
                leftIcon={<RefreshCw className="h-4 w-4" />}
              >
                Refresh Status
              </Button>
            )}
          </div>

          <h1 id={titleId} className="text-2xl font-bold text-[var(--ao-ink)]">
            Banquet &amp; Hotel Staffing Across India
          </h1>
          <p id={descId} className="text-sm text-[var(--ao-ink-soft)] max-w-3xl">
            AtithiOps is designed to connect hospitality venues, licensed staffing agencies, and skilled workers across North, West, South, and East India with cryptographic gate attendance, BigInt paise GST/TDS settlement, and direct bank payouts with zero worker deductions.
          </p>
        </header>

        {(httpError || networkStatus === 'OFFLINE') && (
          <div
            role="alert"
            data-testid="public-home-status-alert"
            className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-lg border border-[var(--ao-border-strong)] bg-[var(--ao-brass-tint)] text-xs text-[var(--ao-ink)]"
          >
            <span>
              {networkStatus === 'OFFLINE'
                ? 'Offline connection detected. Static platform overview remains available; live pan-India deployment counts require connectivity.'
                : `Live public directory unavailable (${httpError?.code ?? `HTTP_${httpError?.status}`}): ${httpError?.message ?? 'Retry when backend is reachable.'}`}
            </span>
            {onRefresh && (
              <Button type="button" variant="secondary" onClick={onRefresh}>
                Retry Connection
              </Button>
            )}
          </div>
        )}

        <nav aria-label="Public platform destinations" className="flex flex-wrap gap-2 pt-1">
          {QUICK_LINKS.map((item) => (
            <Button
              key={item.id}
              type="button"
              variant="secondary"
              onClick={() => onSelectDestination?.(item.id)}
              data-testid={`public-nav-${item.id}`}
            >
              {item.label}
            </Button>
          ))}
        </nav>
      </SurfaceCard>

      <div id={mainId} className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <SurfaceCard elevation={1} padding="md" className="space-y-3">
          <div className="flex items-center gap-2">
            <Building2 className="h-5 w-5 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
            <h2 className="text-base font-bold text-[var(--ao-ink)]">For Hotels &amp; Venues</h2>
          </div>
          <p className="text-xs text-[var(--ao-ink-soft)]">
            Compare side-by-side agency quotes, approve verified gate departures, and isolate GST/TDS accounting cleanly.
          </p>
          {onSelectDestination && (
            <Button
              type="button"
              variant="primary"
              onClick={() => onSelectDestination('public.hotels.demo')}
            >
              Explore Venue Demo
            </Button>
          )}
        </SurfaceCard>

        <SurfaceCard elevation={1} padding="md" className="space-y-3">
          <div className="flex items-center gap-2">
            <Users className="h-5 w-5 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
            <h2 className="text-base font-bold text-[var(--ao-ink)]">For Staffing Agencies</h2>
          </div>
          <p className="text-xs text-[var(--ao-ink-soft)]">
            Manage multi-city standby callouts, race-safe mid-event seat swaps, and clean Maker-Checker billing approvals.
          </p>
          {onSelectDestination && (
            <Button
              type="button"
              variant="secondary"
              onClick={() => onSelectDestination('public.agencies.overview')}
            >
              Agency Operations
            </Button>
          )}
        </SurfaceCard>

        <SurfaceCard elevation={1} padding="md" className="space-y-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-[var(--ao-brass)] shrink-0" aria-hidden="true" />
            <h2 className="text-base font-bold text-[var(--ao-ink)]">For Shift Workers</h2>
          </div>
          <p className="text-xs text-[var(--ao-ink-soft)]">
            Protected shift wages paid via direct bank DBT rails only — zero worker platform fee and zero stored-value wallets.
          </p>
          {onSelectDestination && (
            <Button
              type="button"
              variant="accent"
              onClick={() => onSelectDestination('public.overview.zero-fee')}
            >
              Worker Protection Charter
            </Button>
          )}
        </SurfaceCard>
      </div>

      <SurfaceCard elevation={0} tone="soft" padding="md" className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <Compass className="h-4 w-4 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-[var(--ao-ink)]">Pan-India Network Status</h2>
        </div>
        {liveDeploymentCount !== null ? (
          <p className="text-xs text-[var(--ao-ink-soft)]">
            Verified onboarded venues reporting live telemetry: <strong className="font-bold text-[var(--ao-ink)]">{liveDeploymentCount}</strong>
            {activeRegionLabels.length > 0 ? ` across ${activeRegionLabels.join(', ')}` : ' across India'}.
          </p>
        ) : (
          <p className="text-xs text-[var(--ao-muted)]" data-testid="public-home-empty-telemetry">
            Live deployment metrics are not connected in static preview. Sign in or connect the readiness API to view verified pan-India rollout counts.
          </p>
        )}
      </SurfaceCard>
    </section>
  );
}
