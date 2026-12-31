import React, { useId, useMemo, useState } from 'react';
import { MapPin, RefreshCw } from 'lucide-react';
import { Button, StatusPill, SurfaceCard } from '../../../ui';
import type { PublicApiError, PublicNetworkStatus } from './PublicHomeLandingPanel';

export type IndiaCorridorFilter = 'ALL' | 'NORTH' | 'WEST' | 'SOUTH' | 'EAST';

export interface PanIndiaCityCoverageItem {
  cityCode: string;
  cityName: string;
  stateName: string;
  corridor: Exclude<IndiaCorridorFilter, 'ALL'>;
  launchStatus: 'PILOT' | 'QUEUED' | 'EXPANSION';
  gatesClearedCount: number;
  totalGatesCount: number;
}

export interface PublicCitiesCoveragePanelProps {
  cities?: PanIndiaCityCoverageItem[];
  loading?: boolean;
  networkStatus?: PublicNetworkStatus;
  httpError?: PublicApiError | null;
  onRefresh?: () => void;
}

const CORRIDOR_TABS: { id: IndiaCorridorFilter; label: string }[] = [
  { id: 'ALL', label: 'All India Corridors' },
  { id: 'NORTH', label: 'North India' },
  { id: 'WEST', label: 'West India' },
  { id: 'SOUTH', label: 'South India' },
  { id: 'EAST', label: 'East India' },
];

/**
 * Public Cities Coverage (`public.cities.coverage`):
 * Multi-region pan-India hospitality rollout directory (no single-city lock) with honest
 * empty state when the live activation registry is unconnected.
 */
export function PublicCitiesCoveragePanel({
  cities = [],
  loading = false,
  networkStatus = 'ONLINE',
  httpError = null,
  onRefresh,
}: PublicCitiesCoveragePanelProps) {
  const titleId = useId();
  const descId = useId();
  const [corridorFilter, setCorridorFilter] = useState<IndiaCorridorFilter>('ALL');

  const filteredCities = useMemo(() => {
    if (corridorFilter === 'ALL') return cities;
    return cities.filter((city) => city.corridor === corridorFilter);
  }, [cities, corridorFilter]);

  return (
    <section
      aria-labelledby={titleId}
      aria-describedby={descId}
      data-testid="public-cities-coverage-panel"
      data-destination="public.cities.coverage"
      className="space-y-4 text-[var(--ao-ink)]"
    >
      <SurfaceCard elevation={1} padding="md" className="space-y-4">
        <header className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <MapPin className="h-5 w-5 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
              <h1 id={titleId} className="text-xl font-bold text-[var(--ao-ink)]">
                Pan-India Multi-City Coverage &amp; Activation Gates
              </h1>
              <StatusPill tone="petrol" label="North · West · South · East India" />
            </div>
            <p id={descId} className="text-xs text-[var(--ao-ink-soft)]">
              Every Indian hospitality corridor unlocks sequentially only after clearing state tax, labour/DPDP counsel, and verified agency readiness gates.
            </p>
          </div>
          {onRefresh && (
            <Button
              type="button"
              variant="secondary"
              loading={loading}
              onClick={onRefresh}
              leftIcon={<RefreshCw className="h-4 w-4" />}
            >
              Refresh City Directory
            </Button>
          )}
        </header>

        {(httpError || networkStatus === 'OFFLINE') && (
          <div
            role="alert"
            className="p-4 rounded-lg border border-[var(--ao-border-strong)] bg-[var(--ao-brass-tint)] text-xs text-[var(--ao-ink)]"
          >
            {networkStatus === 'OFFLINE'
              ? 'Offline connection — live pan-India city readiness statuses cannot refresh until online.'
              : `City readiness directory unavailable (${httpError?.code ?? `HTTP_${httpError?.status}`}): ${httpError?.message ?? ''}`}
          </div>
        )}

        <div role="tablist" aria-label="Filter coverage by Indian region" className="flex flex-wrap gap-2">
          {CORRIDOR_TABS.map((tab) => {
            const selected = corridorFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setCorridorFilter(tab.id)}
                className={`ao-focus min-h-11 px-3 py-2 text-xs font-semibold rounded-lg border transition-colors ${
                  selected
                    ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                    : 'bg-[var(--ao-surface)] text-[var(--ao-ink-soft)] border-[var(--ao-border-control)]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </SurfaceCard>

      {loading && cities.length === 0 ? (
        <SurfaceCard elevation={0} tone="soft" padding="md">
          <p className="text-sm text-[var(--ao-ink-soft)]">Loading pan-India city readiness status…</p>
        </SurfaceCard>
      ) : filteredCities.length === 0 ? (
        <SurfaceCard elevation={0} tone="soft" padding="md" data-testid="public-cities-empty">
          <p className="text-sm font-semibold text-[var(--ao-ink)]">No city activation records loaded for this corridor yet.</p>
          <p className="text-xs text-[var(--ao-muted)] mt-1">
            AtithiOps supports pan-India hotel and convention deployments across North, West, South, and East India without regional lock-in. Connect the readiness feed to inspect live 8-gate progress.
          </p>
        </SurfaceCard>
      ) : (
        <ul className="grid grid-cols-1 md:grid-cols-2 gap-3" aria-label="City rollout entries">
          {filteredCities.map((city) => (
            <li key={city.cityCode}>
              <SurfaceCard elevation={1} padding="md" className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-bold text-[var(--ao-ink)]">{city.cityName}</div>
                    <div className="text-xs text-[var(--ao-ink-soft)]">
                      {city.stateName} · {city.corridor} India
                    </div>
                  </div>
                  <StatusPill
                    tone={city.launchStatus === 'PILOT' ? 'brass' : 'neutral'}
                    label={city.launchStatus}
                  />
                </div>
                <p className="text-xs text-[var(--ao-muted)]">
                  Activation Gates Cleared: {city.gatesClearedCount} / {city.totalGatesCount}
                </p>
              </SurfaceCard>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
