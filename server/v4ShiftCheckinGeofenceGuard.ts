/**
 * AtithiOps V4 — Hospitality Venue Check-In Haversine Geofence & Anti-Spoofing Guard
 *
 * Security & DPDP Privacy Invariants:
 *   1. Zero external dependencies — pure TypeScript WGS-84 Haversine spherical geometry.
 *   2. Fail-closed geofence radius configuration (`50m..5000m`; any out-of-bounds, NaN,
 *      or non-finite radius fails closed with `INVALID_RADIUS`).
 *   3. Rejects Null Island `(0, 0)` (including sub-meter floating jitter near `0, 0`),
 *      out-of-range coordinates (`|lat| > 90`, `|lng| > 180`), and non-finite inputs.
 *   4. Enforces minimum GPS horizontal accuracy (`accuracyMeters <= 150` and `>= 0`).
 *   5. Anti-teleportation velocity guard: rejects impossible travel speeds `> 120 km/h`
 *      from a prior check-in sample, as well as regressive timestamps.
 *   6. DPDP Data-Minimization Invariant: NEVER echoes raw worker, prior, or venue
 *      latitude/longitude coordinates in error messages, decision objects, or audit
 *      summaries — exposes only coarse `distanceBucket`, `distanceBand`, and rounded
 *      integer meters.
 */

export const EARTH_MEAN_RADIUS_METERS = 6_371_000;
export const MIN_GEOFENCE_RADIUS_METERS = 50;
export const MAX_GEOFENCE_RADIUS_METERS = 5_000;
export const DEFAULT_GEOFENCE_RADIUS_METERS = 250;
export const MAX_ALLOWED_GPS_ACCURACY_METERS = 150;
export const MAX_ALLOWED_TRAVEL_SPEED_KMH = 120;
export const NULL_ISLAND_EPSILON_DEGREES = 1e-6;

const DEG_TO_RAD = Math.PI / 180;
const MS_PER_HOUR = 3_600_000;

export type GeofenceRejectCode =
  | 'INVALID_RADIUS'
  | 'INVALID_COORDINATES'
  | 'NULL_ISLAND'
  | 'INVALID_GPS_ACCURACY'
  | 'POOR_GPS_ACCURACY'
  | 'INVALID_TIMESTAMP'
  | 'IMPOSSIBLE_VELOCITY'
  | 'OUTSIDE_RADIUS';

export type GeofenceDecisionCode = 'ALLOWED' | GeofenceRejectCode;

export type GeofenceDistanceBucket = 'WITHIN_RADIUS' | 'OUTSIDE_RADIUS' | 'UNKNOWN';

export type GeofenceDistanceBand =
  | '0_50M'
  | '51_250M'
  | '251_1000M'
  | '1001_5000M'
  | 'OVER_5000M'
  | 'UNKNOWN';

export interface PriorCheckinSample {
  readonly lat: number;
  readonly lng: number;
  readonly timestampMs: number;
}

export interface ShiftCheckinGeofenceInput {
  readonly workerLat: number;
  readonly workerLng: number;
  readonly venueLat: number;
  readonly venueLng: number;
  readonly radiusMeters?: number;
  readonly accuracyMeters: number;
  readonly checkinTimestampMs?: number;
  readonly priorCheckin?: PriorCheckinSample;
  readonly venueId?: string;
  readonly shiftId?: string;
}

export interface GeofenceAuditSummary {
  readonly outcome: 'ALLOW' | 'DENY';
  readonly code: GeofenceDecisionCode;
  readonly distanceBucket: GeofenceDistanceBucket;
  readonly distanceBand: GeofenceDistanceBand;
  readonly roundedDistanceMeters: number | null;
  readonly radiusMeters: number | null;
  readonly roundedAccuracyMeters: number | null;
  readonly roundedSpeedKmh: number | null;
  readonly venueId: string | null;
  readonly shiftId: string | null;
  readonly summaryMessage: string;
}

export interface GeofenceCheckinDecision {
  readonly allowed: boolean;
  readonly statusCode: 200 | 400 | 422;
  readonly code: GeofenceDecisionCode;
  readonly distanceBucket: GeofenceDistanceBucket;
  readonly distanceBand: GeofenceDistanceBand;
  readonly roundedDistanceMeters: number | null;
  readonly radiusMeters: number | null;
  readonly roundedAccuracyMeters: number | null;
  readonly roundedSpeedKmh: number | null;
  readonly reason: string;
  readonly auditSummary: GeofenceAuditSummary;
}

export class GeofenceGuardError extends Error {
  readonly statusCode: 400 | 422;
  readonly code: GeofenceRejectCode;
  readonly distanceBucket: GeofenceDistanceBucket;
  readonly roundedDistanceMeters: number | null;
  readonly auditSummary: GeofenceAuditSummary;

  constructor(decision: GeofenceCheckinDecision) {
    if (decision.allowed || decision.code === 'ALLOWED' || decision.statusCode === 200) {
      throw new Error('Cannot construct GeofenceGuardError from an allowed decision');
    }
    super(decision.reason);
    this.name = 'GeofenceGuardError';
    this.statusCode = decision.statusCode;
    this.code = decision.code;
    this.distanceBucket = decision.distanceBucket;
    this.roundedDistanceMeters = decision.roundedDistanceMeters;
    this.auditSummary = decision.auditSummary;
  }
}

function isPlainFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function isNullIsland(lat: number, lng: number): boolean {
  return (
    isPlainFiniteNumber(lat) &&
    isPlainFiniteNumber(lng) &&
    Math.abs(lat) <= NULL_ISLAND_EPSILON_DEGREES &&
    Math.abs(lng) <= NULL_ISLAND_EPSILON_DEGREES
  );
}

type CoordinateValidationResult =
  | { readonly ok: true; readonly lat: number; readonly lng: number }
  | { readonly ok: false; readonly code: 'INVALID_COORDINATES' | 'NULL_ISLAND'; readonly reason: string };

function validateCoordinatePair(
  lat: unknown,
  lng: unknown,
  subjectLabel: 'worker check-in' | 'venue' | 'prior check-in',
): CoordinateValidationResult {
  if (!isPlainFiniteNumber(lat) || !isPlainFiniteNumber(lng)) {
    return {
      ok: false,
      code: 'INVALID_COORDINATES',
      reason: `Rejected ${subjectLabel}: non-finite coordinates.`,
    };
  }
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return {
      ok: false,
      code: 'INVALID_COORDINATES',
      reason: `Rejected ${subjectLabel}: coordinates outside valid WGS-84 bounds.`,
    };
  }
  if (isNullIsland(lat, lng)) {
    return {
      ok: false,
      code: 'NULL_ISLAND',
      reason: `Rejected ${subjectLabel}: null-island coordinates are not permitted.`,
    };
  }
  return { ok: true, lat, lng };
}

function computeRawHaversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  if (lat1 === lat2 && lng1 === lng2) {
    return 0;
  }
  const phi1 = lat1 * DEG_TO_RAD;
  const phi2 = lat2 * DEG_TO_RAD;
  const deltaPhi = (lat2 - lat1) * DEG_TO_RAD;
  const deltaLambda = (lng2 - lng1) * DEG_TO_RAD;

  const sinHalfPhi = Math.sin(deltaPhi / 2);
  const sinHalfLambda = Math.sin(deltaLambda / 2);

  const h =
    sinHalfPhi * sinHalfPhi +
    Math.cos(phi1) * Math.cos(phi2) * sinHalfLambda * sinHalfLambda;

  // Clamp into [0, 1] so floating-point overshoot at antipodes never yields NaN.
  const clampedH = Math.min(1, Math.max(0, h));
  const centralAngle = 2 * Math.atan2(Math.sqrt(clampedH), Math.sqrt(1 - clampedH));
  return EARTH_MEAN_RADIUS_METERS * centralAngle;
}

/**
 * Computes WGS-84 Haversine distance in meters between two coordinate pairs.
 * Fails closed with GeofenceGuardError if either pair is non-finite, out-of-range, or Null Island.
 */
export function haversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const first = validateCoordinatePair(lat1, lng1, 'worker check-in');
  if (!first.ok) {
    throw new GeofenceGuardError(
      buildRejectDecision({
        statusCode: first.code === 'NULL_ISLAND' ? 422 : 400,
        code: first.code,
        distanceBucket: 'UNKNOWN',
        distanceBand: 'UNKNOWN',
        roundedDistanceMeters: null,
        radiusMeters: null,
        roundedAccuracyMeters: null,
        roundedSpeedKmh: null,
        reason: first.reason,
        venueId: null,
        shiftId: null,
      }),
    );
  }
  const second = validateCoordinatePair(lat2, lng2, 'venue');
  if (!second.ok) {
    throw new GeofenceGuardError(
      buildRejectDecision({
        statusCode: second.code === 'NULL_ISLAND' ? 422 : 400,
        code: second.code,
        distanceBucket: 'UNKNOWN',
        distanceBand: 'UNKNOWN',
        roundedDistanceMeters: null,
        radiusMeters: null,
        roundedAccuracyMeters: null,
        roundedSpeedKmh: null,
        reason: second.reason,
        venueId: null,
        shiftId: null,
      }),
    );
  }
  return computeRawHaversineMeters(first.lat, first.lng, second.lat, second.lng);
}

function classifyDistanceBand(roundedDistanceMeters: number | null): GeofenceDistanceBand {
  if (roundedDistanceMeters === null) {
    return 'UNKNOWN';
  }
  if (roundedDistanceMeters <= 50) {
    return '0_50M';
  }
  if (roundedDistanceMeters <= 250) {
    return '51_250M';
  }
  if (roundedDistanceMeters <= 1000) {
    return '251_1000M';
  }
  if (roundedDistanceMeters <= 5000) {
    return '1001_5000M';
  }
  return 'OVER_5000M';
}

function sanitizeOptionalTag(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed.slice(0, 128) : null;
}

function buildRejectDecision(params: {
  readonly statusCode: 400 | 422;
  readonly code: GeofenceRejectCode;
  readonly distanceBucket: GeofenceDistanceBucket;
  readonly distanceBand: GeofenceDistanceBand;
  readonly roundedDistanceMeters: number | null;
  readonly radiusMeters: number | null;
  readonly roundedAccuracyMeters: number | null;
  readonly roundedSpeedKmh: number | null;
  readonly reason: string;
  readonly venueId: string | null;
  readonly shiftId: string | null;
}): GeofenceCheckinDecision {
  const auditSummary: GeofenceAuditSummary = {
    outcome: 'DENY',
    code: params.code,
    distanceBucket: params.distanceBucket,
    distanceBand: params.distanceBand,
    roundedDistanceMeters: params.roundedDistanceMeters,
    radiusMeters: params.radiusMeters,
    roundedAccuracyMeters: params.roundedAccuracyMeters,
    roundedSpeedKmh: params.roundedSpeedKmh,
    venueId: params.venueId,
    shiftId: params.shiftId,
    summaryMessage: params.reason,
  };

  return {
    allowed: false,
    statusCode: params.statusCode,
    code: params.code,
    distanceBucket: params.distanceBucket,
    distanceBand: params.distanceBand,
    roundedDistanceMeters: params.roundedDistanceMeters,
    radiusMeters: params.radiusMeters,
    roundedAccuracyMeters: params.roundedAccuracyMeters,
    roundedSpeedKmh: params.roundedSpeedKmh,
    reason: params.reason,
    auditSummary,
  };
}

/**
 * Evaluates a worker's hospitality shift check-in against venue geofence & anti-spoofing rules.
 * Always fails closed without throwing on policy rejections, and never leaks raw lat/lng.
 */
export function evaluateShiftCheckinGeofence(
  input: ShiftCheckinGeofenceInput,
): GeofenceCheckinDecision {
  if (input === null || typeof input !== 'object') {
    return buildRejectDecision({
      statusCode: 400,
      code: 'INVALID_COORDINATES',
      distanceBucket: 'UNKNOWN',
      distanceBand: 'UNKNOWN',
      roundedDistanceMeters: null,
      radiusMeters: null,
      roundedAccuracyMeters: null,
      roundedSpeedKmh: null,
      reason: 'Rejected check-in payload: expected object.',
      venueId: null,
      shiftId: null,
    });
  }

  const venueId = sanitizeOptionalTag(input.venueId);
  const shiftId = sanitizeOptionalTag(input.shiftId);

  // 1. Fail-closed geofence radius validation (50m..5000m).
  const rawRadius =
    input.radiusMeters === undefined ? DEFAULT_GEOFENCE_RADIUS_METERS : input.radiusMeters;
  if (
    !isPlainFiniteNumber(rawRadius) ||
    rawRadius < MIN_GEOFENCE_RADIUS_METERS ||
    rawRadius > MAX_GEOFENCE_RADIUS_METERS
  ) {
    return buildRejectDecision({
      statusCode: 400,
      code: 'INVALID_RADIUS',
      distanceBucket: 'UNKNOWN',
      distanceBand: 'UNKNOWN',
      roundedDistanceMeters: null,
      radiusMeters: null,
      roundedAccuracyMeters: null,
      roundedSpeedKmh: null,
      reason: `Rejected geofence configuration: radius must be within ${MIN_GEOFENCE_RADIUS_METERS}m..${MAX_GEOFENCE_RADIUS_METERS}m.`,
      venueId,
      shiftId,
    });
  }
  const effectiveRadiusMeters = rawRadius;

  // 2. Validate venue coordinates (must be valid WGS-84 and non-Null-Island).
  const venueCheck = validateCoordinatePair(input.venueLat, input.venueLng, 'venue');
  if (!venueCheck.ok) {
    return buildRejectDecision({
      statusCode: venueCheck.code === 'NULL_ISLAND' ? 422 : 400,
      code: venueCheck.code,
      distanceBucket: 'UNKNOWN',
      distanceBand: 'UNKNOWN',
      roundedDistanceMeters: null,
      radiusMeters: effectiveRadiusMeters,
      roundedAccuracyMeters: null,
      roundedSpeedKmh: null,
      reason: venueCheck.reason,
      venueId,
      shiftId,
    });
  }

  // 3. Validate worker check-in coordinates (never echo coordinates in reasons).
  const workerCheck = validateCoordinatePair(
    input.workerLat,
    input.workerLng,
    'worker check-in',
  );
  if (!workerCheck.ok) {
    return buildRejectDecision({
      statusCode: workerCheck.code === 'NULL_ISLAND' ? 422 : 400,
      code: workerCheck.code,
      distanceBucket: 'UNKNOWN',
      distanceBand: 'UNKNOWN',
      roundedDistanceMeters: null,
      radiusMeters: effectiveRadiusMeters,
      roundedAccuracyMeters: null,
      roundedSpeedKmh: null,
      reason: workerCheck.reason,
      venueId,
      shiftId,
    });
  }

  // 4. Compute distance cleanly without persisting coordinates.
  const rawDistanceMeters = computeRawHaversineMeters(
    workerCheck.lat,
    workerCheck.lng,
    venueCheck.lat,
    venueCheck.lng,
  );
  const roundedDistanceMeters = Math.round(rawDistanceMeters);
  const distanceBucket: GeofenceDistanceBucket =
    rawDistanceMeters <= effectiveRadiusMeters ? 'WITHIN_RADIUS' : 'OUTSIDE_RADIUS';
  const distanceBand = classifyDistanceBand(roundedDistanceMeters);

  // 5. Enforce GPS accuracy ceiling (<= 150m, non-negative finite).
  if (!isPlainFiniteNumber(input.accuracyMeters) || input.accuracyMeters < 0) {
    return buildRejectDecision({
      statusCode: 400,
      code: 'INVALID_GPS_ACCURACY',
      distanceBucket,
      distanceBand,
      roundedDistanceMeters,
      radiusMeters: effectiveRadiusMeters,
      roundedAccuracyMeters: null,
      roundedSpeedKmh: null,
      reason: `Rejected check-in (${distanceBucket}, ~${roundedDistanceMeters}m): invalid GPS accuracy value.`,
      venueId,
      shiftId,
    });
  }

  const roundedAccuracyMeters = Math.round(input.accuracyMeters);
  if (input.accuracyMeters > MAX_ALLOWED_GPS_ACCURACY_METERS) {
    return buildRejectDecision({
      statusCode: 422,
      code: 'POOR_GPS_ACCURACY',
      distanceBucket,
      distanceBand,
      roundedDistanceMeters,
      radiusMeters: effectiveRadiusMeters,
      roundedAccuracyMeters,
      roundedSpeedKmh: null,
      reason: `Rejected check-in (${distanceBucket}, ~${roundedDistanceMeters}m): GPS accuracy ${roundedAccuracyMeters}m exceeds ${MAX_ALLOWED_GPS_ACCURACY_METERS}m ceiling.`,
      venueId,
      shiftId,
    });
  }

  // 6. Anti-teleport velocity check against prior check-in sample, if supplied.
  let roundedSpeedKmh: number | null = null;
  if (input.priorCheckin !== undefined) {
    if (input.priorCheckin === null || typeof input.priorCheckin !== 'object') {
      return buildRejectDecision({
        statusCode: 400,
        code: 'INVALID_COORDINATES',
        distanceBucket,
        distanceBand,
        roundedDistanceMeters,
        radiusMeters: effectiveRadiusMeters,
        roundedAccuracyMeters,
        roundedSpeedKmh: null,
        reason: `Rejected prior check-in (${distanceBucket}, ~${roundedDistanceMeters}m): malformed prior sample.`,
        venueId,
        shiftId,
      });
    }

    const priorCoordCheck = validateCoordinatePair(
      input.priorCheckin.lat,
      input.priorCheckin.lng,
      'prior check-in',
    );
    if (!priorCoordCheck.ok) {
      return buildRejectDecision({
        statusCode: priorCoordCheck.code === 'NULL_ISLAND' ? 422 : 400,
        code: priorCoordCheck.code,
        distanceBucket,
        distanceBand,
        roundedDistanceMeters,
        radiusMeters: effectiveRadiusMeters,
        roundedAccuracyMeters,
        roundedSpeedKmh: null,
        reason: priorCoordCheck.reason,
        venueId,
        shiftId,
      });
    }

    if (
      !isPlainFiniteNumber(input.priorCheckin.timestampMs) ||
      input.priorCheckin.timestampMs < 0 ||
      !isPlainFiniteNumber(input.checkinTimestampMs) ||
      input.checkinTimestampMs < 0
    ) {
      return buildRejectDecision({
        statusCode: 400,
        code: 'INVALID_TIMESTAMP',
        distanceBucket,
        distanceBand,
        roundedDistanceMeters,
        radiusMeters: effectiveRadiusMeters,
        roundedAccuracyMeters,
        roundedSpeedKmh: null,
        reason: `Rejected check-in (${distanceBucket}, ~${roundedDistanceMeters}m): invalid check-in timestamps for velocity verification.`,
        venueId,
        shiftId,
      });
    }

    const deltaMs = input.checkinTimestampMs - input.priorCheckin.timestampMs;
    if (deltaMs < 0) {
      return buildRejectDecision({
        statusCode: 400,
        code: 'INVALID_TIMESTAMP',
        distanceBucket,
        distanceBand,
        roundedDistanceMeters,
        radiusMeters: effectiveRadiusMeters,
        roundedAccuracyMeters,
        roundedSpeedKmh: null,
        reason: `Rejected check-in (${distanceBucket}, ~${roundedDistanceMeters}m): check-in timestamp precedes prior check-in.`,
        venueId,
        shiftId,
      });
    }

    const travelMeters = computeRawHaversineMeters(
      priorCoordCheck.lat,
      priorCoordCheck.lng,
      workerCheck.lat,
      workerCheck.lng,
    );

    if (deltaMs === 0) {
      if (travelMeters > 0) {
        return buildRejectDecision({
          statusCode: 422,
          code: 'IMPOSSIBLE_VELOCITY',
          distanceBucket,
          distanceBand,
          roundedDistanceMeters,
          radiusMeters: effectiveRadiusMeters,
          roundedAccuracyMeters,
          roundedSpeedKmh: null,
          reason: `Rejected check-in (${distanceBucket}, ~${roundedDistanceMeters}m): simultaneous relocation (~${Math.round(travelMeters)}m in 0s) violates ${MAX_ALLOWED_TRAVEL_SPEED_KMH} km/h limit.`,
          venueId,
          shiftId,
        });
      }
      roundedSpeedKmh = 0;
    } else {
      const speedKmh = (travelMeters / 1000) / (deltaMs / MS_PER_HOUR);
      roundedSpeedKmh = Math.round(speedKmh);
      if (speedKmh > MAX_ALLOWED_TRAVEL_SPEED_KMH) {
        return buildRejectDecision({
          statusCode: 422,
          code: 'IMPOSSIBLE_VELOCITY',
          distanceBucket,
          distanceBand,
          roundedDistanceMeters,
          radiusMeters: effectiveRadiusMeters,
          roundedAccuracyMeters,
          roundedSpeedKmh,
          reason: `Rejected check-in (${distanceBucket}, ~${roundedDistanceMeters}m): implied travel speed ~${roundedSpeedKmh} km/h exceeds ${MAX_ALLOWED_TRAVEL_SPEED_KMH} km/h limit.`,
          venueId,
          shiftId,
        });
      }
    }
  }

  // 7. Geofence boundary decision.
  if (distanceBucket === 'OUTSIDE_RADIUS') {
    return buildRejectDecision({
      statusCode: 422,
      code: 'OUTSIDE_RADIUS',
      distanceBucket,
      distanceBand,
      roundedDistanceMeters,
      radiusMeters: effectiveRadiusMeters,
      roundedAccuracyMeters,
      roundedSpeedKmh,
      reason: `Rejected check-in (${distanceBucket}, ${roundedDistanceMeters}m): exceeds configured ${Math.round(effectiveRadiusMeters)}m venue radius.`,
      venueId,
      shiftId,
    });
  }

  const allowMessage = `Approved check-in (${distanceBucket}, ${roundedDistanceMeters}m within ${Math.round(effectiveRadiusMeters)}m venue radius).`;
  const auditSummary: GeofenceAuditSummary = {
    outcome: 'ALLOW',
    code: 'ALLOWED',
    distanceBucket,
    distanceBand,
    roundedDistanceMeters,
    radiusMeters: effectiveRadiusMeters,
    roundedAccuracyMeters,
    roundedSpeedKmh,
    venueId,
    shiftId,
    summaryMessage: allowMessage,
  };

  return {
    allowed: true,
    statusCode: 200,
    code: 'ALLOWED',
    distanceBucket,
    distanceBand,
    roundedDistanceMeters,
    radiusMeters: effectiveRadiusMeters,
    roundedAccuracyMeters,
    roundedSpeedKmh,
    reason: allowMessage,
    auditSummary,
  };
}

/**
 * Fail-closed assertion wrapper: returns the decision if allowed, or throws GeofenceGuardError.
 */
export function assertShiftCheckinGeofence(
  input: ShiftCheckinGeofenceInput,
): GeofenceCheckinDecision {
  const decision = evaluateShiftCheckinGeofence(input);
  if (!decision.allowed) {
    throw new GeofenceGuardError(decision);
  }
  return decision;
}
