/**
 * AtithiOps V14.41.1 — Strictly Lazy-Loaded Leaflet Venue Geofence Map Card
 *
 * Imports `leaflet` and `leaflet/dist/leaflet.css` inside this async chunk so
 * zero Leaflet JS or CSS enters the initial entry bundle. Always renders the
 * offline text-first proximity readout immediately so basements and low-signal
 * halls work with zero map tiles. Never fakes a worker GPS fix or accuracy.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { MapPin, Navigation, WifiOff } from 'lucide-react';
import {
  evaluateGeofenceProximity,
  type GeoPoint,
} from '../domain/geofence';
import { useI18n } from '../i18n';
import { StatusPill, SurfaceCard, type StatusPillTone } from '../ui';

export interface VenueGeofenceCardProps {
  venueName: string;
  gateLabel?: string;
  gate: GeoPoint;
  radiusMeters: number;
  workerPin?: GeoPoint | null;
  accuracyMeters?: number | null;
}

export default function VenueGeofenceCard({
  venueName,
  gateLabel = 'Venue Gate',
  gate,
  radiusMeters,
  workerPin = null,
  accuracyMeters = null,
}: VenueGeofenceCardProps) {
  const { t } = useI18n();
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const [tilesOffline, setTilesOffline] = useState(false);

  const proximity = useMemo(
    () =>
      evaluateGeofenceProximity({
        worker: workerPin,
        gate,
        radiusMeters,
        accuracyMeters,
        gateLabel,
      }),
    [workerPin, gate, radiusMeters, accuracyMeters, gateLabel]
  );

  const localizedReadout =
    proximity.distanceMeters === null
      ? t('geofence.noGpsFix')
      : `${proximity.distanceMeters} m ${t('geofence.distanceFromGate')} (${gateLabel})`;

  useEffect(() => {
    const el = mapContainerRef.current;
    if (!el) return;

    if (mapRef.current) {
      mapRef.current.remove();
      mapRef.current = null;
    }

    const map = L.map(el, {
      center: [gate.lat, gate.lng],
      zoom: 16,
      scrollWheelZoom: false,
      attributionControl: true,
    });
    mapRef.current = map;

    const tileLayer = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    });
    tileLayer.on('tileerror', () => setTilesOffline(true));
    tileLayer.on('tileload', () => setTilesOffline(false));
    tileLayer.addTo(map);

    const rootStyle =
      typeof window !== 'undefined' ? window.getComputedStyle(document.documentElement) : null;
    const readTok = (name: string, fallback: string) =>
      rootStyle?.getPropertyValue(name).trim() || fallback;

    const petrol = readTok('--ao-petrol', 'teal');
    const ink = readTok('--ao-ink', 'black');
    const surface = readTok('--ao-surface', 'white');
    const successFg = readTok('--ao-success-fg', 'green');
    const warnFg = readTok('--ao-warn-fg', 'orange');
    const dangerFg = readTok('--ao-danger-fg', 'red');

    // Vector-only markers avoid broken PNG marker URLs under Vite bundling
    L.circle([gate.lat, gate.lng], {
      radius: radiusMeters,
      color: petrol,
      fillColor: petrol,
      fillOpacity: 0.14,
      weight: 2,
    }).addTo(map);

    L.circleMarker([gate.lat, gate.lng], {
      radius: 7,
      color: ink,
      fillColor: petrol,
      fillOpacity: 1,
      weight: 2,
    })
      .bindTooltip(`${venueName} — ${gateLabel}`, { direction: 'top' })
      .addTo(map);

    if (workerPin) {
      const markerFill =
        proximity.status === 'INSIDE'
          ? successFg
          : proximity.status === 'UNCERTAIN' || proximity.status === 'LOW_ACCURACY'
            ? warnFg
            : dangerFg;
      L.circleMarker([workerPin.lat, workerPin.lng], {
        radius: 6,
        color: surface,
        fillColor: markerFill,
        fillOpacity: 1,
        weight: 2,
      })
        .bindTooltip(localizedReadout, { direction: 'top' })
        .addTo(map);
    }

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, [gate.lat, gate.lng, radiusMeters, venueName, gateLabel, workerPin?.lat, workerPin?.lng, proximity.status, localizedReadout]);

  const statusTone: StatusPillTone =
    proximity.status === 'INSIDE'
      ? 'success'
      : proximity.status === 'UNCERTAIN' || proximity.status === 'LOW_ACCURACY'
        ? 'warn'
        : proximity.status === 'UNKNOWN'
          ? 'neutral'
          : 'danger';

  const statusLabel = t(proximity.statusKey);

  return (
    <SurfaceCard
      as="div"
      role="region"
      aria-label={`${venueName} — ${t('geofence.cardTitle')}`}
      data-testid="venue-geofence-card"
      tone="soft"
      elevation={0}
      padding="md"
      className="space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ao-ink)]">
            <MapPin className="h-4 w-4 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
            <span>{t('geofence.cardTitle')}</span>
          </div>
          <p className="text-xs text-[var(--ao-ink-soft)]">
            {venueName} · {t('geofence.radiusLabel')}: <span className="font-mono tabular-nums">{radiusMeters}m</span>
          </p>
        </div>

        <span data-testid="geofence-status-badge" className="inline-flex">
          <StatusPill
            tone={statusTone}
            label={statusLabel}
            icon={<Navigation className="h-3.5 w-3.5" />}
            mono
          />
        </span>
      </div>

      {/* Offline-safe text-first proximity readout (always shown without tiles) */}
      <div
        role="status"
        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-[var(--ao-surface)] border border-[var(--ao-border-strong)] rounded-md text-xs text-[var(--ao-ink)]"
      >
        <span className="font-mono font-semibold tabular-nums">{localizedReadout}</span>
        <span className="text-xs text-[var(--ao-ink-soft)]">
          {t('geofence.textFallbackNote')}
          {proximity.accuracyMeters !== null ? ` (±${proximity.accuracyMeters}m)` : ''}
        </span>
      </div>

      {tilesOffline && (
        <div className="flex items-center gap-2 text-xs text-[var(--ao-warn-fg)] bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] rounded-md px-3 py-2">
          <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{t('geofence.tilesOffline')}</span>
        </div>
      )}

      <div
        ref={mapContainerRef}
        className="h-56 w-full rounded-md overflow-hidden border border-[var(--ao-border-strong)] bg-[var(--ao-tonal)] z-0"
        aria-label={`${venueName} OpenStreetMap geofence preview`}
      />
    </SurfaceCard>
  );
}
