/**
 * AtithiOps V14.41.3 — Pure Haversine Geofence & Offline Text-First Proximity Helper
 *
 * Works 100% offline in basements and banquet halls with zero map tiles.
 * - Missing GPS fix (`worker == null`) returns `UNKNOWN` / "No GPS fix"
 * - Missing, non-finite, or non-positive `accuracyMeters` returns `UNKNOWN`
 * - Uses full reported `accuracyMeters` (no 75m cap) for the two-sided
 *   uncertainty interval `[distance - accuracyMeters, distance + accuracyMeters]`
 * - Very noisy fixes (`accuracyMeters > MAX_TRUSTED_ACCURACY_METERS`) return `LOW_ACCURACY`
 */

export interface GeoPoint {
  readonly lat: number;
  readonly lng: number;
}

export type GeofenceProximityStatus =
  | 'INSIDE'
  | 'UNCERTAIN'
  | 'OUTSIDE'
  | 'LOW_ACCURACY'
  | 'UNKNOWN';

export type GeofenceStatusI18nKey =
  | 'geofence.statusInside'
  | 'geofence.statusUncertain'
  | 'geofence.statusOutside'
  | 'geofence.statusLowAccuracy'
  | 'geofence.statusUnknown';

export interface GeofenceEvaluationInput {
  readonly worker: GeoPoint | null | undefined;
  readonly gate: GeoPoint;
  readonly radiusMeters: number;
  /** Reported horizontal GPS accuracy in meters (1-sigma / device reported). */
  readonly accuracyMeters?: number | null;
  /** Optional label for the offline text-first fallback message. */
  readonly gateLabel?: string;
}

export interface GeofenceEvaluation {
  readonly status: GeofenceProximityStatus;
  readonly statusKey: GeofenceStatusI18nKey;
  readonly distanceMeters: number | null;
  readonly radiusMeters: number;
  readonly effectiveRadiusMeters: number;
  readonly accuracyAllowanceMeters: number;
  readonly accuracyMeters: number | null;
  readonly fallbackText: string;
}

const EARTH_RADIUS_METERS = 6_371_000;
/** Fixes worse than this accuracy are flagged LOW_ACCURACY instead of claiming verified presence. */
export const MAX_TRUSTED_ACCURACY_METERS = 150;

export function getGeofenceStatusI18nKey(status: GeofenceProximityStatus): GeofenceStatusI18nKey {
  switch (status) {
    case 'INSIDE':
      return 'geofence.statusInside';
    case 'UNCERTAIN':
      return 'geofence.statusUncertain';
    case 'OUTSIDE':
      return 'geofence.statusOutside';
    case 'LOW_ACCURACY':
      return 'geofence.statusLowAccuracy';
    case 'UNKNOWN':
      return 'geofence.statusUnknown';
  }
}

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
 * Evaluates worker proximity against a venue gate geofence radius.
 * - No GPS fix (`worker` absent) => `UNKNOWN` / "No GPS fix"
 * - Missing/null/undefined/non-finite/`<= 0` `accuracyMeters` => `UNKNOWN`
 * - `accuracyMeters > MAX_TRUSTED_ACCURACY_METERS` => `LOW_ACCURACY`
 * - Full reported `accuracyMeters` two-sided check:
 *   - `distance + accuracyMeters <= radiusMeters` => `INSIDE`
 *   - `distance - accuracyMeters <= radiusMeters` => `UNCERTAIN`
 *   - otherwise => `OUTSIDE`
 */
export function evaluateGeofenceProximity(input: GeofenceEvaluationInput): GeofenceEvaluation {
  if (!Number.isFinite(input.radiusMeters) || input.radiusMeters <= 0) {
    throw new RangeError(`Geofence radius must be positive meters, got ${input.radiusMeters}`);
  }
  assertValidGeoPoint(input.gate, 'gate');

  const rawAccuracy =
    typeof input.accuracyMeters === 'number' && Number.isFinite(input.accuracyMeters) && input.accuracyMeters > 0
      ? Math.ceil(input.accuracyMeters)
      : null;

  if (!input.worker) {
    return {
      status: 'UNKNOWN',
      statusKey: getGeofenceStatusI18nKey('UNKNOWN'),
      distanceMeters: null,
      radiusMeters: input.radiusMeters,
      effectiveRadiusMeters: input.radiusMeters,
      accuracyAllowanceMeters: 0,
      accuracyMeters: rawAccuracy,
      fallbackText: 'No GPS fix',
    };
  }

  const distanceMeters = Math.round(haversineDistanceMeters(input.worker, input.gate));
  const gateLabel = input.gateLabel?.trim() || 'Venue Gate';
  const fallbackText = formatGeofenceDistanceText(distanceMeters, gateLabel);

  // P2-GEO-02: Never treat missing/non-positive accuracy as 0m certainty.
  if (rawAccuracy === null) {
    return {
      status: 'UNKNOWN',
      statusKey: getGeofenceStatusI18nKey('UNKNOWN'),
      distanceMeters,
      radiusMeters: input.radiusMeters,
      effectiveRadiusMeters: input.radiusMeters,
      accuracyAllowanceMeters: 0,
      accuracyMeters: null,
      fallbackText,
    };
  }

  if (rawAccuracy > MAX_TRUSTED_ACCURACY_METERS) {
    return {
      status: 'LOW_ACCURACY',
      statusKey: getGeofenceStatusI18nKey('LOW_ACCURACY'),
      distanceMeters,
      radiusMeters: input.radiusMeters,
      effectiveRadiusMeters: input.radiusMeters,
      accuracyAllowanceMeters: 0,
      accuracyMeters: rawAccuracy,
      fallbackText,
    };
  }

  // P2-GEO-02: Use full reported accuracyMeters (no 75m cap) for two-sided uncertainty check.
  const accuracyAllowanceMeters = rawAccuracy;
  const effectiveRadiusMeters = input.radiusMeters + accuracyAllowanceMeters;

  let status: GeofenceProximityStatus;
  if (distanceMeters + accuracyAllowanceMeters <= input.radiusMeters) {
    status = 'INSIDE';
  } else if (distanceMeters - accuracyAllowanceMeters <= input.radiusMeters) {
    status = 'UNCERTAIN';
  } else {
    status = 'OUTSIDE';
  }

  return {
    status,
    statusKey: getGeofenceStatusI18nKey(status),
    distanceMeters,
    radiusMeters: input.radiusMeters,
    effectiveRadiusMeters,
    accuracyAllowanceMeters,
    accuracyMeters: rawAccuracy,
    fallbackText,
  };
}
