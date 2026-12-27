/**
 * AtithiOps V14.41.1 — Strictly Lazy-Loaded Leaflet Venue Geofence Map Card
 *
 * Imports `leaflet` and `leaflet/dist/leaflet.css` inside this async chunk so
 * zero Leaflet JS or CSS enters the initial entry bundle. Always renders the
 * offline text-first proximity readout immediately so basements and low-signal
 * halls work with zero map tiles. Never fakes a worker GPS fix or accuracy.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { MapPin, Navigation, WifiOff } from 'lucide-react';
import {
  evaluateGeofenceProximity,
  type GeoPoint,
} from '../domain/geofence';
import { useI18n } from '../i18n';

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

    // Vector-only markers avoid broken PNG marker URLs under Vite bundling
    L.circle([gate.lat, gate.lng], {
      radius: radiusMeters,
      color: '#1D4ED8',
      fillColor: '#3B82F6',
      fillOpacity: 0.14,
      weight: 2,
    }).addTo(map);

    L.circleMarker([gate.lat, gate.lng], {
      radius: 7,
      color: '#0F172A',
      fillColor: '#1D4ED8',
      fillOpacity: 1,
      weight: 2,
    })
      .bindTooltip(`${venueName} — ${gateLabel}`, { direction: 'top' })
      .addTo(map);

    if (workerPin) {
      const markerFill =
        proximity.status === 'INSIDE'
          ? '#15803D'
          : proximity.status === 'UNCERTAIN' || proximity.status === 'LOW_ACCURACY'
            ? '#B45309'
            : '#B91C1C';
      L.circleMarker([workerPin.lat, workerPin.lng], {
        radius: 6,
        color: '#FFFFFF',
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

  const statusBadgeClass =
    proximity.status === 'INSIDE'
      ? 'bg-[#F0FDF4] text-[#14532D] border-[#86EFAC]'
      : proximity.status === 'UNCERTAIN' || proximity.status === 'LOW_ACCURACY'
        ? 'bg-[#FFFBEB] text-[#78350F] border-[#FDE68A]'
        : proximity.status === 'UNKNOWN'
          ? 'bg-[#F1F5F9] text-[#334155] border-[#CBD5E1]'
          : 'bg-[#FEF2F2] text-[#7F1D1D] border-[#FECACA]';

  const statusLabel = t(proximity.statusKey);

  return (
    <div
      role="region"
      aria-label={`${venueName} — ${t('geofence.cardTitle')}`}
      data-testid="venue-geofence-card"
      className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg p-4 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#0F172A]">
            <MapPin className="h-4 w-4 text-[#1D4ED8] shrink-0" aria-hidden="true" />
            <span>{t('geofence.cardTitle')}</span>
          </div>
          <p className="text-[11px] text-[#475569]">
            {venueName} · {t('geofence.radiusLabel')}: <span className="font-mono">{radiusMeters}m</span>
          </p>
        </div>

        <span
          data-testid="geofence-status-badge"
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-mono font-semibold border rounded ${statusBadgeClass}`}
        >
          <Navigation className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{statusLabel}</span>
        </span>
      </div>

      {/* Offline-safe text-first proximity readout (always shown without tiles) */}
      <div
        role="status"
        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-white border border-[#CBD5E1] rounded-md text-xs text-[#0F172A]"
      >
        <span className="font-mono font-semibold">{localizedReadout}</span>
        <span className="text-[11px] text-[#475569]">
          {t('geofence.textFallbackNote')}
          {proximity.accuracyMeters !== null ? ` (±${proximity.accuracyMeters}m)` : ''}
        </span>
      </div>

      {tilesOffline && (
        <div className="flex items-center gap-2 text-[11px] text-[#78350F] bg-[#FFFBEB] border border-[#FDE68A] rounded px-3 py-1.5">
          <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{t('geofence.tilesOffline')}</span>
        </div>
      )}

      <div
        ref={mapContainerRef}
        className="h-56 w-full rounded-md overflow-hidden border border-[#CBD5E1] bg-[#E2E8F0] z-0"
        aria-label={`${venueName} OpenStreetMap geofence preview`}
      />
    </div>
  );
}
