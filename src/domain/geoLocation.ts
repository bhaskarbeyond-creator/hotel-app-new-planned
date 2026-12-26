/**
 * Zero-Cost Open Maps, Geofence & Anti-GPS-Spoofing Engine (AtithiOps)
 *
 * Uses 100% open/free infrastructure — zero Google Maps API billing:
 *   - Renderer:  MapLibre GL JS (MIT, GPU 60fps vector maps)
 *   - Tiles:     OpenFreeMap / OpenStreetMap
 *   - Geocoding: Photon / Nominatim (server-cached & debounced)
 *   - Location:  Browser Geolocation API + server-verified Haversine math
 */

export const OPEN_MAP_CONFIG = {
  provider: 'OPEN_SOURCE_ZERO_COST' as const,
  styleUrl: 'https://tiles.openfreemap.org/styles/liberty',
  attribution: '© OpenStreetMap contributors · © OpenFreeMap',
  geocodeBaseUrl: 'https://nominatim.openstreetmap.org',
  autocompleteUrl: 'https://photon.komoot.io/api/',
  defaultGeofenceRadiusMeters: 250,
  maxAcceptableAccuracyMeters: 50,
  maxPlausibleTravelSpeedKmh: 120,
} as const;

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface GpsReading extends GeoPoint {
  accuracyMeters: number;
  timestampMs: number;
  source: 'GPS' | 'QR_GATE_FALLBACK';
}

export interface GeofenceCheckResult {
  allowed: boolean;
  requiresQrFallback: boolean;
  distanceMeters: number | null;
  reason?: string;
}

const EARTH_RADIUS_METERS = 6_371_000;

export function isValidGeoPoint(p: unknown): p is GeoPoint {
  if (!p || typeof p !== 'object') return false;
  const g = p as GeoPoint;
  return (
    typeof g.lat === 'number' &&
    typeof g.lng === 'number' &&
    Number.isFinite(g.lat) &&
    Number.isFinite(g.lng) &&
    g.lat >= -90 &&
    g.lat <= 90 &&
    g.lng >= -180 &&
    g.lng <= 180
  );
}

/** Exact Haversine great-circle distance in meters (server-verifiable). */
export function haversineDistanceMeters(a: GeoPoint, b: GeoPoint): number {
  if (!isValidGeoPoint(a) || !isValidGeoPoint(b)) {
    throw new RangeError('Invalid latitude/longitude coordinates');
  }
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Detect impossible-speed GPS spoofing / teleportation between consecutive clock-ins. */
export function detectGpsTeleport(
  previous: GpsReading,
  current: GpsReading,
  maxSpeedKmh = OPEN_MAP_CONFIG.maxPlausibleTravelSpeedKmh
): { spoofed: boolean; impliedSpeedKmh: number | null } {
  if (!isValidGeoPoint(previous) || !isValidGeoPoint(current)) {
    return { spoofed: true, impliedSpeedKmh: null };
  }
  const dtHours = (current.timestampMs - previous.timestampMs) / 3_600_000;
  if (!Number.isFinite(dtHours) || dtHours <= 0) {
    return { spoofed: true, impliedSpeedKmh: null };
  }
  const km = haversineDistanceMeters(previous, current) / 1000;
  const impliedSpeedKmh = km / dtHours;
  return {
    spoofed: impliedSpeedKmh > maxSpeedKmh,
    impliedSpeedKmh: Math.round(impliedSpeedKmh * 10) / 10,
  };
}

import { constantTimeEqualHex, hmacSha256HexSync } from './paymentProvider';

/**
 * N4 / P0-01 / P1-05 / P2-01 / P2-02 FIX:
 * Server-signed short-TTL dynamic service-gate QR tokens (anti-replay, anti-spoof).
 * Format: `v2.<encodedVenueId>.<issuedAtMs>.<expiresAtMs>.<hmacHex>`
 * Uses hmacSha256HexSync(secret, payload) — matches node:crypto.createHmac('sha256', secret)!
 */
const MAX_QR_TTL_MS = 15 * 60 * 1000; // Hard 15-minute ceiling

function encodeVenueSegment(venueId: string): string {
  const bytes = new TextEncoder().encode(venueId);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function decodeVenueSegment(seg: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(seg)) throw new Error('Invalid base64url segment');
  const b64 = seg.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(seg.length / 4) * 4, '=');
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export function mintGateQrToken(
  venueId: string,
  nowMs: number,
  secret: string,
  ttlMs = 5 * 60 * 1000
): string {
  const cleanVenue = typeof venueId === 'string' ? venueId.trim() : '';
  const cleanSecret = typeof secret === 'string' ? secret.trim() : '';
  if (
    !cleanVenue ||
    !cleanSecret ||
    !Number.isSafeInteger(nowMs) ||
    nowMs < 0 ||
    !Number.isSafeInteger(ttlMs) ||
    ttlMs <= 0 ||
    ttlMs > MAX_QR_TTL_MS ||
    !Number.isSafeInteger(nowMs + ttlMs)
  ) {
    throw new RangeError('Invalid arguments for mintGateQrToken (max TTL 15 minutes)');
  }
  const encodedVenue = encodeVenueSegment(cleanVenue);
  const exp = nowMs + ttlMs;
  const payload = `v2.${encodedVenue}.${nowMs}.${exp}`;
  const sig = hmacSha256HexSync(cleanSecret, payload);
  return `${payload}.${sig}`;
}

export function verifyGateQrToken(
  token: string,
  expectedVenueId: string,
  nowMs: number,
  secret: string
): { valid: boolean; reason?: string } {
  const cleanSecret = typeof secret === 'string' ? secret.trim() : '';
  const cleanExpectedVenue = typeof expectedVenueId === 'string' ? expectedVenueId.trim() : '';
  if (!cleanSecret) return { valid: false, reason: 'QR signing secret not configured — fail-closed.' };
  if (!cleanExpectedVenue) return { valid: false, reason: 'Expected venueId is required.' };
  if (typeof token !== 'string' || !Number.isSafeInteger(nowMs) || nowMs < 0) return { valid: false, reason: 'Malformed token or clock.' };
  const parts = token.split('.');
  if (parts.length !== 5 || parts[0] !== 'v2') return { valid: false, reason: 'Invalid QR token format.' };
  const [, encodedVenue, iatStr, expStr, sig] = parts;
  let venueId: string;
  try {
    venueId = decodeVenueSegment(encodedVenue);
  } catch {
    return { valid: false, reason: 'Malformed encoded venueId.' };
  }
  if (venueId !== cleanExpectedVenue) return { valid: false, reason: 'QR token venue mismatch.' };
  const iat = Number(iatStr);
  const exp = Number(expStr);
  if (!Number.isSafeInteger(iat) || !Number.isSafeInteger(exp) || exp <= iat || exp - iat > MAX_QR_TTL_MS) {
    return { valid: false, reason: 'Invalid QR token lifetime.' };
  }
  if (nowMs < iat) return { valid: false, reason: 'QR token issued in the future.' };
  if (nowMs >= exp) return { valid: false, reason: 'QR token expired.' };
  const expectedSig = hmacSha256HexSync(cleanSecret, `v2.${encodedVenue}.${iatStr}.${expStr}`);
  if (!constantTimeEqualHex(sig, expectedSig)) return { valid: false, reason: 'Invalid QR token signature.' };
  return { valid: true };
}

export const MAX_QR_ID_BYTES = 128;
/** Worst-case v3 token: 'v3.' (3) + 4×172 base64url(128B) + 7 dots + iat/exp (32) + hmac (64) = 794 <= 1024 */
export const MAX_QR_TOKEN_LENGTH = 1024;
const DIGITS_ONLY_REGEX = /^[0-9]+$/;

export function utf8ByteLength(input: string): number {
  return new TextEncoder().encode(input).length;
}

/**
 * V14.14 (ChatGPT P0): Tenant- and assignment-bound single-use dynamic gate QR tokens (anti-replay, anti-sharing, anti-cross-tenant).
 * Format: `v3.<encodedTenantId>.<encodedVenueId>.<encodedAssignmentId>.<encodedJti>.<issuedAtMs>.<expiresAtMs>.<hmacHex>`
 */
export function mintBoundGateQrToken(params: {
  tenantId: string;
  venueId: string;
  assignmentId: string;
  jti: string;
  nowMs: number;
  secret: string;
  ttlMs?: number;
}): string {
  const cleanTenant = typeof params.tenantId === 'string' ? params.tenantId.trim().toLowerCase() : '';
  const cleanVenue = typeof params.venueId === 'string' ? params.venueId.trim() : '';
  const cleanAssignment = typeof params.assignmentId === 'string' ? params.assignmentId.trim() : '';
  const cleanJti = typeof params.jti === 'string' ? params.jti.trim() : '';
  const cleanSecret = typeof params.secret === 'string' ? params.secret.trim() : '';
  const ttlMs = params.ttlMs ?? 5 * 60 * 1000;
  if (
    !cleanTenant ||
    !cleanVenue ||
    !cleanAssignment ||
    !cleanJti ||
    !cleanSecret ||
    utf8ByteLength(cleanTenant) > MAX_QR_ID_BYTES ||
    utf8ByteLength(cleanVenue) > MAX_QR_ID_BYTES ||
    utf8ByteLength(cleanAssignment) > MAX_QR_ID_BYTES ||
    utf8ByteLength(cleanJti) > MAX_QR_ID_BYTES ||
    !Number.isSafeInteger(params.nowMs) ||
    params.nowMs < 0 ||
    !Number.isSafeInteger(ttlMs) ||
    ttlMs <= 0 ||
    ttlMs > MAX_QR_TTL_MS ||
    !Number.isSafeInteger(params.nowMs + ttlMs)
  ) {
    throw new RangeError(
      `Invalid arguments for mintBoundGateQrToken (tenantId, venueId, assignmentId, jti <= ${MAX_QR_ID_BYTES} UTF-8 bytes, secret, max TTL 15m required)`
    );
  }
  const encodedTenant = encodeVenueSegment(cleanTenant);
  const encodedVenue = encodeVenueSegment(cleanVenue);
  const encodedAssignment = encodeVenueSegment(cleanAssignment);
  const encodedJti = encodeVenueSegment(cleanJti);
  const exp = params.nowMs + ttlMs;
  const payload = `v3.${encodedTenant}.${encodedVenue}.${encodedAssignment}.${encodedJti}.${params.nowMs}.${exp}`;
  const sig = hmacSha256HexSync(cleanSecret, payload);
  const token = `${payload}.${sig}`;
  if (token.length > MAX_QR_TOKEN_LENGTH) {
    throw new RangeError(`Minted QR token exceeds MAX_QR_TOKEN_LENGTH (${MAX_QR_TOKEN_LENGTH})`);
  }
  return token;
}

export function verifyBoundGateQrToken(params: {
  token: string;
  expectedTenantId: string;
  expectedVenueId: string;
  expectedAssignmentId: string;
  nowMs: number;
  secret: string;
}): {
  valid: boolean;
  tenantId?: string;
  jti?: string;
  assignmentId?: string;
  venueId?: string;
  expiresAtMs?: number;
  reason?: string;
} {
  const cleanSecret = typeof params.secret === 'string' ? params.secret.trim() : '';
  const cleanTenant = typeof params.expectedTenantId === 'string' ? params.expectedTenantId.trim().toLowerCase() : '';
  const cleanVenue = typeof params.expectedVenueId === 'string' ? params.expectedVenueId.trim() : '';
  const cleanAssignment = typeof params.expectedAssignmentId === 'string' ? params.expectedAssignmentId.trim() : '';
  if (!cleanSecret) return { valid: false, reason: 'QR signing secret not configured — fail-closed.' };
  if (!cleanTenant || !cleanVenue || !cleanAssignment) {
    return { valid: false, reason: 'Expected tenantId, venueId, and assignmentId are required.' };
  }
  if (
    utf8ByteLength(cleanTenant) > MAX_QR_ID_BYTES ||
    utf8ByteLength(cleanVenue) > MAX_QR_ID_BYTES ||
    utf8ByteLength(cleanAssignment) > MAX_QR_ID_BYTES
  ) {
    return { valid: false, reason: `Expected identifiers must be <= ${MAX_QR_ID_BYTES} UTF-8 bytes.` };
  }
  if (typeof params.token !== 'string' || params.token.length > MAX_QR_TOKEN_LENGTH || !Number.isSafeInteger(params.nowMs) || params.nowMs < 0) {
    return { valid: false, reason: 'Malformed token or clock.' };
  }
  const parts = params.token.split('.');
  if (parts.length !== 8 || parts[0] !== 'v3') {
    return { valid: false, reason: 'Invalid bound QR token format (v3 tenant-bound required).' };
  }
  const [, encodedTenant, encodedVenue, encodedAssignment, encodedJti, iatStr, expStr, sig] = parts;
  if (!DIGITS_ONLY_REGEX.test(iatStr) || !DIGITS_ONLY_REGEX.test(expStr)) {
    return { valid: false, reason: 'Invalid QR token timestamps.' };
  }
  // Verify HMAC first before decoding/comparing claimed tenant, venue, or assignment
  const expectedSig = hmacSha256HexSync(
    cleanSecret,
    `v3.${encodedTenant}.${encodedVenue}.${encodedAssignment}.${encodedJti}.${iatStr}.${expStr}`
  );
  if (!constantTimeEqualHex(sig, expectedSig)) return { valid: false, reason: 'Invalid QR token signature.' };

  let tenantId: string;
  let venueId: string;
  let assignmentId: string;
  let jti: string;
  try {
    tenantId = decodeVenueSegment(encodedTenant);
    venueId = decodeVenueSegment(encodedVenue);
    assignmentId = decodeVenueSegment(encodedAssignment);
    jti = decodeVenueSegment(encodedJti);
  } catch {
    return { valid: false, reason: 'Malformed base64url segment in QR token.' };
  }
  if (tenantId !== cleanTenant) return { valid: false, reason: 'QR token tenant mismatch.' };
  if (venueId !== cleanVenue) return { valid: false, reason: 'QR token venue mismatch.' };
  if (assignmentId !== cleanAssignment) return { valid: false, reason: 'QR token assignment mismatch.' };
  if (!jti || utf8ByteLength(jti) > MAX_QR_ID_BYTES) return { valid: false, reason: 'QR token jti missing or oversized.' };
  const iat = Number(iatStr);
  const exp = Number(expStr);
  if (!Number.isSafeInteger(iat) || !Number.isSafeInteger(exp) || exp <= iat || exp - iat > MAX_QR_TTL_MS) {
    return { valid: false, reason: 'Invalid QR token lifetime.' };
  }
  if (params.nowMs < iat) return { valid: false, reason: 'QR token issued in the future.' };
  if (params.nowMs >= exp) return { valid: false, reason: 'QR token expired.' };
  return { valid: true, tenantId, jti, assignmentId, venueId, expiresAtMs: exp };
}

/** Fail-closed server-side geofence verification with basement QR fallback. */
export function verifyVenueGeofence(params: {
  venueGate: GeoPoint;
  reading: GpsReading | null | undefined;
  radiusMeters?: number;
  maxAccuracyMeters?: number;
  previousReading?: GpsReading;
  /** Server-verified timestamp for freshness check (rejects stale GPS replays) */
  nowMs?: number;
  maxAgeMs?: number;
  /** Server-verified QR gate token flag (NEVER trust client-supplied source='QR_GATE_FALLBACK' alone!) */
  serverVerifiedQrGateToken?: boolean;
}): GeofenceCheckResult {
  const radius = params.radiusMeters ?? OPEN_MAP_CONFIG.defaultGeofenceRadiusMeters;
  const maxAcc = params.maxAccuracyMeters ?? OPEN_MAP_CONFIG.maxAcceptableAccuracyMeters;
  const maxAgeMs = params.maxAgeMs ?? 5 * 60 * 1000; // 5-minute GPS freshness window

  // E10: Validate radius & accuracy bounds strictly (fail-closed on NaN/negative/0)
  if (!Number.isFinite(radius) || radius <= 0 || !Number.isFinite(maxAcc) || maxAcc <= 0) {
    return { allowed: false, requiresQrFallback: false, distanceMeters: null, reason: 'Invalid geofence radius/accuracy configuration' };
  }
  if (!isValidGeoPoint(params.venueGate)) {
    return { allowed: false, requiresQrFallback: false, distanceMeters: null, reason: 'Invalid venue coordinates' };
  }
  if (!params.reading) {
    return {
      allowed: false,
      requiresQrFallback: true,
      distanceMeters: null,
      reason: 'No GPS reading — scan dynamic service-gate QR code (basement fallback).',
    };
  }
  // E3: Require serverVerifiedQrGateToken === true — client source string alone CANNOT bypass geofence!
  if (params.reading.source === 'QR_GATE_FALLBACK') {
    if (params.serverVerifiedQrGateToken === true) {
      return {
        allowed: true,
        requiresQrFallback: false,
        distanceMeters: 0,
        reason: 'Verified via server-signed dynamic service-gate QR token.',
      };
    }
    return {
      allowed: false,
      requiresQrFallback: true,
      distanceMeters: null,
      reason: 'Client-claimed QR_GATE_FALLBACK rejected — server-verified gate token required.',
    };
  }
  // E11 / N3: Require fresh server timestamp nowMs (fail-closed if omitted on GPS readings!)
  if (
    params.nowMs === undefined ||
    !Number.isFinite(params.reading.timestampMs) ||
    !Number.isFinite(params.nowMs)
  ) {
    return { allowed: false, requiresQrFallback: true, distanceMeters: null, reason: 'Missing or invalid server timestamp (nowMs) for GPS freshness check.' };
  }
  const ageMs = params.nowMs - params.reading.timestampMs;
  if (ageMs < -30_000 || ageMs > maxAgeMs) {
    return {
      allowed: false,
      requiresQrFallback: true,
      distanceMeters: null,
      reason: `Stale or future-dated GPS reading (age=${Math.round(ageMs / 1000)}s) — fresh fix or gate QR required.`,
    };
  }
  if (!isValidGeoPoint(params.reading)) {
    return {
      allowed: false,
      requiresQrFallback: true,
      distanceMeters: null,
      reason: 'Malformed GPS coordinates — fallback to gate QR required.',
    };
  }
  if (
    typeof params.reading.accuracyMeters !== 'number' ||
    !Number.isFinite(params.reading.accuracyMeters) ||
    params.reading.accuracyMeters < 0 ||
    params.reading.accuracyMeters > maxAcc
  ) {
    return {
      allowed: false,
      requiresQrFallback: true,
      distanceMeters: Math.round(haversineDistanceMeters(params.venueGate, params.reading)),
      reason: `GPS accuracy too weak (${String(params.reading.accuracyMeters)}m > ${maxAcc}m) — use gate QR fallback.`,
    };
  }

  if (params.previousReading) {
    const tp = detectGpsTeleport(params.previousReading, params.reading);
    if (tp.spoofed) {
      return {
        allowed: false,
        requiresQrFallback: true,
        distanceMeters: Math.round(haversineDistanceMeters(params.venueGate, params.reading)),
        reason: `Implausible travel speed (${tp.impliedSpeedKmh ?? 'invalid'} km/h) — potential GPS spoof flagged.`,
      };
    }
  }

  const distanceMeters = Math.round(haversineDistanceMeters(params.venueGate, params.reading));
  if (distanceMeters > radius) {
    return {
      allowed: false,
      requiresQrFallback: false,
      distanceMeters,
      reason: `Outside venue geofence (${distanceMeters}m > ${radius}m).`,
    };
  }
  return { allowed: true, requiresQrFallback: false, distanceMeters };
}
