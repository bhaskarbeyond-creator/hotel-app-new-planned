/**
 * AtithiOps V14.41 — Pure Haversine Geofence & Offline Text-First Proximity Helper
 *
 * Works 100% offline in basements and banquet halls with zero map tiles.
 * Applies GPS accuracy tolerance so noisy indoor fixes never silently fake
 * inside/outside certainty.
 */

export interface GeoPoint {
  readonly lat: number;
  readonly lng: number;
}

export type GeofenceProximityStatus = 'INSIDE' | 'OUTSIDE' | 'LOW_ACCURACY';

export interface GeofenceEvaluationInput {
  readonly worker: GeoPoint;
  readonly gate: GeoPoint;
  readonly radiusMeters: number;
  /** Reported horizontal GPS accuracy in meters (1-sigma / device reported). */
  readonly accuracyMeters?: number;
  /** Optional label for the offline text-first fallback message. */
  readonly gateLabel?: string;
}

export interface GeofenceEvaluation {
  readonly status: GeofenceProximityStatus;
  readonly distanceMeters: number;
  readonly effectiveRadiusMeters: number;
  readonly accuracyAllowanceMeters: number;
  readonly accuracyMeters: number | null;
  readonly fallbackText: string;
}

const EARTH_RADIUS_METERS = 6_371_000;
/** Cap GPS accuracy tolerance so wide cell-tower fixes cannot bypass venue gates. */
export const MAX_ACCURACY_ALLOWANCE_METERS = 75;
/** Fixes worse than this accuracy are flagged LOW_ACCURACY instead of claiming verified presence. */
export const MAX_TRUSTED_ACCURACY_METERS = 150;

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

function assertValidGeoPoint(point: GeoPoint, label: string): void {
  if (
    !Number.isFinite(point.lat) ||
    !Number.isFinite(point.lng) ||
    point.lat < -90 ||
    point.lat > 90 ||
    point.lng < -180 ||
    point.lng > 180
  ) {
    throw new RangeError(`Invalid ${label} coordinates: (${point.lat}, ${point.lng})`);
  }
}

/** Computes great-circle distance in meters using the Haversine formula. */
export function haversineDistanceMeters(a: GeoPoint, b: GeoPoint): number {
  assertValidGeoPoint(a, 'origin');
  assertValidGeoPoint(b, 'destination');
  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  const clamped = Math.min(1, Math.max(0, h));
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.sqrt(clamped));
}

/** Formats an offline-safe text-first proximity readout (e.g., "240 m from Venue Gate"). */
export function formatGeofenceDistanceText(
  distanceMeters: number,
  gateLabel = 'Venue Gate'
): string {
  const safeMeters = Number.isFinite(distanceMeters) ? Math.max(0, Math.round(distanceMeters)) : 0;
  return `${safeMeters} m from ${gateLabel}`;
}

/**
 * Evaluates worker proximity against a venue gate geofence radius with bounded
 * GPS accuracy tolerance. Always returns an offline text-first fallback string.
 */
export function evaluateGeofenceProximity(input: GeofenceEvaluationInput): GeofenceEvaluation {
  if (!Number.isFinite(input.radiusMeters) || input.radiusMeters <= 0) {
    throw new RangeError(`Geofence radius must be positive meters, got ${input.radiusMeters}`);
  }
  const distanceMeters = Math.round(haversineDistanceMeters(input.worker, input.gate));
  const rawAccuracy =
    typeof input.accuracyMeters === 'number' && Number.isFinite(input.accuracyMeters) && input.accuracyMeters >= 0
      ? Math.round(input.accuracyMeters)
      : null;

  const gateLabel = input.gateLabel?.trim() || 'Venue Gate';
  const fallbackText = formatGeofenceDistanceText(distanceMeters, gateLabel);

  if (rawAccuracy !== null && rawAccuracy > MAX_TRUSTED_ACCURACY_METERS) {
    return {
      status: 'LOW_ACCURACY',
      distanceMeters,
      effectiveRadiusMeters: input.radiusMeters,
      accuracyAllowanceMeters: 0,
      accuracyMeters: rawAccuracy,
      fallbackText,
    };
  }

  const accuracyAllowanceMeters =
    rawAccuracy !== null ? Math.min(rawAccuracy, MAX_ACCURACY_ALLOWANCE_METERS) : 0;
  const effectiveRadiusMeters = input.radiusMeters + accuracyAllowanceMeters;
  const status: GeofenceProximityStatus =
    distanceMeters <= effectiveRadiusMeters ? 'INSIDE' : 'OUTSIDE';

  return {
    status,
    distanceMeters,
    effectiveRadiusMeters,
    accuracyAllowanceMeters,
    accuracyMeters: rawAccuracy,
    fallbackText,
  };
}
