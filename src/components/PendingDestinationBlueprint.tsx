import React, { useMemo, useState } from 'react';
import { ArrowLeft, Clock, Lock, ShieldAlert } from 'lucide-react';
import { useI18n } from '../i18n';
import {
  getPendingPublicLabel,
  getSurfacePublicLabel,
  resolvePendingPublicCopy,
  type PublicPendingAvailability,
} from '../navigation/pendingPublicCopy';
import type { AppSurface, NavDestination } from '../navigation/types';
import { Button, StatusPill, SurfaceCard, type StatusPillTone } from '../ui';

export interface PendingDestinationBlueprintProps {
  destination: NavDestination | null;
  onBackToOverview: () => void;
  pendingCatalog?: readonly NavDestination[];
  onSelectDestination?: (dest: NavDestination) => void;
  showCatalogBrowser?: boolean;
}

const AVAILABILITY_TONE: Record<PublicPendingAvailability, StatusPillTone> = {
  COMING_SOON: 'petrol',
  APPROVAL_REQUIRED: 'brass',
  UNAVAILABLE: 'neutral',
};

const SURFACE_ORDER: readonly AppSurface[] = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER', 'PUBLIC'];

export function PendingDestinationBlueprint({
  destination,
  onBackToOverview,
  pendingCatalog = [],
  onSelectDestination,
  showCatalogBrowser = false,
}: PendingDestinationBlueprintProps) {
  const { lang } = useI18n();
  const [surfaceFilter, setSurfaceFilter] = useState<AppSurface | 'ALL'>('ALL');

  const resolved = useMemo(
    () => (destination ? resolvePendingPublicCopy(destination, lang) : null),
    [destination, lang]
  );

  const filteredCatalog = useMemo(() => {
    if (!showCatalogBrowser || pendingCatalog.length === 0) return [];
    if (surfaceFilter === 'ALL') return pendingCatalog;
    return pendingCatalog.filter((item) => item.surface === surfaceFilter);
  }, [pendingCatalog, showCatalogBrowser, surfaceFilter]);

  const AvailabilityIcon =
    resolved?.availability === 'APPROVAL_REQUIRED'
      ? Lock
      : resolved?.availability === 'UNAVAILABLE'
        ? ShieldAlert
        : Clock;

  return (
    <section
      aria-label={resolved ? resolved.title : getPendingPublicLabel(lang, 'ui.roadmapTitle')}
      data-testid="pending-destination-blueprint"
      className="space-y-4 min-w-0 max-w-full"
    >
      {resolved && destination ? (
        <SurfaceCard elevation={1} padding="lg" className="space-y-4 min-w-0">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <div className="h-10 w-10 rounded-[var(--ao-radius-md)] bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] flex items-center justify-center shrink-0">
                <AvailabilityIcon className="h-5 w-5 text-[var(--ao-petrol)]" aria-hidden="true" />
              </div>
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="ao-editorial-h1 text-lg sm:text-xl text-[var(--ao-ink)] break-words">
                    {resolved.title}
                  </h2>
                  <StatusPill
                    tone={AVAILABILITY_TONE[resolved.availability]}
                    label={resolved.availabilityLabel}
                    showDot={false}
                  />
                </div>
                <p className="text-xs font-medium text-[var(--ao-muted)]">
                  {resolved.notYetAvailableLabel} · {resolved.surfaceLabel}
                </p>
              </div>
            </div>
          </div>

          <div className="rounded-[var(--ao-radius-md)] bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] p-4 space-y-2">
            <div className="text-xs font-semibold text-[var(--ao-ink)]">
              {resolved.categoryTitle}
            </div>
            <p className="text-sm text-[var(--ao-ink-soft)] leading-relaxed">
              {resolved.description}
            </p>
            <p className="text-xs text-[var(--ao-muted)] leading-relaxed">
              {resolved.explanation}
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[var(--ao-border)]">
            <div className="text-xs text-[var(--ao-muted)]">
              {resolved.areaLabel}: <span className="font-medium text-[var(--ao-ink-soft)]">{resolved.categoryTitle}</span>
            </div>
            <Button
              type="button"
              variant="primary"
              data-testid="pending-back-to-overview"
              onClick={onBackToOverview}
              leftIcon={<ArrowLeft className="h-4 w-4" aria-hidden="true" />}
              className="text-xs"
            >
              {resolved.backToOverviewLabel}
            </Button>
          </div>
        </SurfaceCard>
      ) : (
        <SurfaceCard elevation={1} padding="lg" className="space-y-4 min-w-0">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <h2 className="ao-editorial-h1 text-lg sm:text-xl text-[var(--ao-ink)]">
                {getPendingPublicLabel(lang, 'ui.roadmapTitle')}
              </h2>
              <p className="text-xs text-[var(--ao-ink-soft)]">
                {getPendingPublicLabel(lang, 'ui.roadmapSubtitle')}
              </p>
            </div>
            <Button
              type="button"
              variant="primary"
              data-testid="pending-back-to-overview"
              onClick={onBackToOverview}
              leftIcon={<ArrowLeft className="h-4 w-4" aria-hidden="true" />}
              className="text-xs shrink-0"
            >
              {getPendingPublicLabel(lang, 'ui.backToOverview')}
            </Button>
          </div>
          <p className="text-xs text-[var(--ao-muted)]">
            {getPendingPublicLabel(lang, 'ui.selectPrompt')}
          </p>
        </SurfaceCard>
      )}

      {showCatalogBrowser && pendingCatalog.length > 0 && (
        <SurfaceCard
          elevation={1}
          padding="md"
          data-testid="pending-catalog-browser"
          className="space-y-4 min-w-0"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-[var(--ao-ink)]">
                {getPendingPublicLabel(lang, 'ui.roadmapTitle')}
              </h3>
              <p className="text-xs text-[var(--ao-muted)]">
                {getPendingPublicLabel(lang, 'ui.roadmapSubtitle')}
              </p>
            </div>
            <StatusPill
              tone="neutral"
              label={`${filteredCatalog.length}`}
              mono
              showDot={false}
              className="self-start sm:self-center shrink-0"
            />
          </div>

          <div
            role="group"
            aria-label={getPendingPublicLabel(lang, 'ui.roadmapTitle')}
            className="flex flex-wrap items-center gap-2"
          >
            <button
              type="button"
              aria-pressed={surfaceFilter === 'ALL'}
              onClick={() => setSurfaceFilter('ALL')}
              className={`ao-focus min-h-11 px-3 py-1.5 rounded-[var(--ao-radius-md)] border text-xs font-medium transition-colors ${
                surfaceFilter === 'ALL'
                  ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                  : 'bg-[var(--ao-surface)] text-[var(--ao-ink-soft)] border-[var(--ao-border-control)] hover:bg-[var(--ao-hover-tint)]'
              }`}
            >
              {getPendingPublicLabel(lang, 'ui.filterAllSurfaces')}
            </button>
            {SURFACE_ORDER.map((surf) => (
              <button
                key={surf}
                type="button"
                aria-pressed={surfaceFilter === surf}
                onClick={() => setSurfaceFilter(surf)}
                className={`ao-focus min-h-11 px-3 py-1.5 rounded-[var(--ao-radius-md)] border text-xs font-medium transition-colors ${
                  surfaceFilter === surf
                    ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                    : 'bg-[var(--ao-surface)] text-[var(--ao-ink-soft)] border-[var(--ao-border-control)] hover:bg-[var(--ao-hover-tint)]'
                }`}
              >
                {getSurfacePublicLabel(lang, surf)}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {filteredCatalog.map((item) => {
              const itemCopy = resolvePendingPublicCopy(item, lang);
              const isSelected = destination?.id === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`pending-catalog-item-${item.id}`}
                  aria-pressed={isSelected}
                  onClick={() => onSelectDestination?.(item)}
                  className={`ao-focus min-h-11 w-full text-left p-3 rounded-[var(--ao-radius-md)] border transition-colors space-y-1 min-w-0 ${
                    isSelected
                      ? 'border-[var(--ao-petrol)] bg-[var(--ao-petrol-tint)]'
                      : 'border-[var(--ao-border)] bg-[var(--ao-surface)] hover:bg-[var(--ao-tonal-soft)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <span className="text-xs font-semibold text-[var(--ao-ink)] truncate">
                      {item.label}
                    </span>
                    <StatusPill
                      tone={AVAILABILITY_TONE[itemCopy.availability]}
                      label={itemCopy.availabilityLabel}
                      showDot={false}
                      className="shrink-0"
                    />
                  </div>
                  <div className="text-[11px] text-[var(--ao-muted)] truncate">
                    {itemCopy.surfaceLabel} · {itemCopy.categoryTitle}
                  </div>
                </button>
              );
            })}
          </div>
        </SurfaceCard>
      )}
    </section>
  );
}

export default PendingDestinationBlueprint;
