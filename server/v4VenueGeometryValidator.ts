import { createHash } from 'node:crypto';

export type AtithiRole = 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER';
export type VenueZoneType =
  | 'BANQUET_HALL'
  | 'KITCHEN_PASS'
  | 'RECEPTION'
  | 'LAWN'
  | 'LOADING_BAY'
  | 'SERVICE_CORRIDOR';

export interface GeoBounds {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
  enforceBounds?: boolean;
}

export interface GeoJsonPolygon {
  type: 'Polygon';
  coordinates: ReadonlyArray<ReadonlyArray<readonly [number, number]>>;
}

export interface ZoneCapacitySpec {
  minStaff: number;
  maxStaff: number;
  maxGuests?: number;
}

export interface VenueZoneInput {
  zoneId: string;
  zoneName: string;
  zoneType: VenueZoneType | string;
  isActive: unknown;
  capacity: ZoneCapacitySpec;
  geofenceRadiusMeters: number;
  polygon: GeoJsonPolygon;
  metadata?: Record<string, string>;
}

export interface VenueGeometryInput {
  venueId: string;
  floorId: string;
  updatedAtUtc: string;
  actorRole: string;
  boundsOverride?: GeoBounds;
  zones: ReadonlyArray<VenueZoneInput>;
}

export interface GeometryViolation {
  code: string;
  zoneId: string;
  field: string;
  message: string;
}

export interface ValidatedZoneSummary {
  zoneId: string;
  zoneType: string;
  isActive: boolean;
  vertexCount: number;
  approxAreaSqMeters: number;
  centroid: { lng: number; lat: number };
  geofenceRadiusMeters: number;
  minStaff: number;
  maxStaff: number;
}

export interface VenueGeometryValidationResult {
  valid: boolean;
  venueId: string;
  floorId: string;
  updatedAtUtc: string;
  zoneCount: number;
  validatedZones: ReadonlyArray<ValidatedZoneSummary>;
  violations: ReadonlyArray<GeometryViolation>;
  summarySha256: string;
}

const ALLOWED_ROLES = new Set<string>(['ADMIN', 'BUYER', 'AGENCY', 'WORKER']);
const AUTHORING_ROLES = new Set<string>(['ADMIN', 'BUYER']);
const ALLOWED_ZONE_TYPES = new Set<string>([
  'BANQUET_HALL',
  'KITCHEN_PASS',
  'RECEPTION',
  'LAWN',
  'LOADING_BAY',
  'SERVICE_CORRIDOR',
]);
const FORBIDDEN_PROTO_KEYS = new Set<string>([
  '__proto__',
  'constructor',
  'prototype',
]);

const DEFAULT_INDIA_BOUNDS: Required<GeoBounds> = {
  minLat: 6,
  maxLat: 38,
  minLng: 68,
  maxLng: 98,
  enforceBounds: true,
};

const MIN_GEOFENCE_METERS = 5;
const MAX_GEOFENCE_METERS = 2000;
const MAX_STAFF_CAP = 5000;
const COORD_EPS = 1e-12;
const AREA_EPS = 1e-12;
const METERS_PER_DEG_LAT = 111_320;
const CONTROL_OR_PIPE_RE = /[\u0000-\u001F\u007F|]/;
const UTC_ISO_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/;

export function parseStrictUtcIsoMs(value: unknown): number | null {
  if (typeof value !== 'string') {
    return null;
  }
  const match = UTC_ISO_RE.exec(value);
  if (match === null) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const ms = match[7] !== undefined ? Number(match[7].padEnd(3, '0')) : 0;

  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return null;
  }

  const epochMs = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  const dt = new Date(epochMs);
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() + 1 !== month ||
    dt.getUTCDate() !== day ||
    dt.getUTCHours() !== hour ||
    dt.getUTCMinutes() !== minute ||
    dt.getUTCSeconds() !== second ||
    dt.getUTCMilliseconds() !== ms
  ) {
    return null;
  }
  return epochMs;
}

type Pt = readonly [number, number];

function pointsEqual(a: Pt, b: Pt): boolean {
  return Math.abs(a[0] - b[0]) <= COORD_EPS && Math.abs(a[1] - b[1]) <= COORD_EPS;
}

function orient2d(a: Pt, b: Pt, c: Pt): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function onSegment(a: Pt, b: Pt, p: Pt): boolean {
  return (
    p[0] >= Math.min(a[0], b[0]) - COORD_EPS &&
    p[0] <= Math.max(a[0], b[0]) + COORD_EPS &&
    p[1] >= Math.min(a[1], b[1]) - COORD_EPS &&
    p[1] <= Math.max(a[1], b[1]) + COORD_EPS
  );
}

function segmentsIntersect(a1: Pt, a2: Pt, b1: Pt, b2: Pt): boolean {
  const o1 = orient2d(a1, a2, b1);
  const o2 = orient2d(a1, a2, b2);
  const o3 = orient2d(b1, b2, a1);
  const o4 = orient2d(b1, b2, a2);

  if (
    ((o1 > COORD_EPS && o2 < -COORD_EPS) || (o1 < -COORD_EPS && o2 > COORD_EPS)) &&
    ((o3 > COORD_EPS && o4 < -COORD_EPS) || (o3 < -COORD_EPS && o4 > COORD_EPS))
  ) {
    return true;
  }

  if (Math.abs(o1) <= COORD_EPS && onSegment(a1, a2, b1)) return true;
  if (Math.abs(o2) <= COORD_EPS && onSegment(a1, a2, b2)) return true;
  if (Math.abs(o3) <= COORD_EPS && onSegment(b1, b2, a1)) return true;
  if (Math.abs(o4) <= COORD_EPS && onSegment(b1, b2, a2)) return true;
  return false;
}

function segmentsStrictlyCross(a1: Pt, a2: Pt, b1: Pt, b2: Pt): boolean {
  const o1 = orient2d(a1, a2, b1);
  const o2 = orient2d(a1, a2, b2);
  const o3 = orient2d(b1, b2, a1);
  const o4 = orient2d(b1, b2, a2);
  return (
    ((o1 > COORD_EPS && o2 < -COORD_EPS) || (o1 < -COORD_EPS && o2 > COORD_EPS)) &&
    ((o3 > COORD_EPS && o4 < -COORD_EPS) || (o3 < -COORD_EPS && o4 > COORD_EPS))
  );
}

function pointStrictlyInsidePolygon(pt: Pt, openRing: ReadonlyArray<Pt>): boolean {
  const n = openRing.length;
  // First verify point is not on any boundary edge
  for (let i = 0; i < n; i += 1) {
    const a = openRing[i];
    const b = openRing[(i + 1) % n];
    if (Math.abs(orient2d(a, b, pt)) <= COORD_EPS && onSegment(a, b, pt)) {
      return false;
    }
  }
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i, i += 1) {
    const xi = openRing[i][0];
    const yi = openRing[i][1];
    const xj = openRing[j][0];
    const yj = openRing[j][1];
    const intersect =
      yi > pt[1] !== yj > pt[1] &&
      pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi;
    if (intersect) {
      inside = !inside;
    }
  }
  return inside;
}

function polygonsOverlapInterior(
  ringA: ReadonlyArray<Pt>,
  ringB: ReadonlyArray<Pt>,
): boolean {
  const nA = ringA.length;
  const nB = ringB.length;
  for (let i = 0; i < nA; i += 1) {
    const a1 = ringA[i];
    const a2 = ringA[(i + 1) % nA];
    for (let j = 0; j < nB; j += 1) {
      const b1 = ringB[j];
      const b2 = ringB[(j + 1) % nB];
      if (segmentsStrictlyCross(a1, a2, b1, b2)) {
        return true;
      }
    }
  }
  for (const pt of ringA) {
    if (pointStrictlyInsidePolygon(pt, ringB)) {
      return true;
    }
  }
  for (const pt of ringB) {
    if (pointStrictlyInsidePolygon(pt, ringA)) {
      return true;
    }
  }
  // Identical or coincident rings have every vertex on the other boundary and no strict crossing,
  // so the checks above miss them. Sample interior points of each ring and test them against the other.
  for (const pt of interiorSamplePoints(ringA)) {
    if (pointStrictlyInsidePolygon(pt, ringB)) {
      return true;
    }
  }
  for (const pt of interiorSamplePoints(ringB)) {
    if (pointStrictlyInsidePolygon(pt, ringA)) {
      return true;
    }
  }
  return false;
}

// Centroid of the ring's vertices plus each edge midpoint pulled 0.1% toward that centroid.
// For convex rings these points are strictly interior. For concave rings they are a sample, not a proof.
function interiorSamplePoints(ring: ReadonlyArray<Pt>): Pt[] {
  const n = ring.length;
  if (n === 0) {
    return [];
  }
  let cx = 0;
  let cy = 0;
  for (const [x, y] of ring) {
    cx += x;
    cy += y;
  }
  cx /= n;
  cy /= n;
  const samples: Pt[] = [[cx, cy]];
  for (let i = 0; i < n; i += 1) {
    const [x0, y0] = ring[i];
    const [x1, y1] = ring[(i + 1) % n];
    const mx = (x0 + x1) / 2;
    const my = (y0 + y1) / 2;
    samples.push([mx + (cx - mx) * 0.001, my + (cy - my) * 0.001]);
  }
  return samples;
}

function computePolygonMetrics(openRing: ReadonlyArray<Pt>): {
  degArea: number;
  centroidLng: number;
  centroidLat: number;
  approxAreaSqMeters: number;
} {
  let twiceSignedArea = 0;
  let cxAcc = 0;
  let cyAcc = 0;
  const n = openRing.length;

  for (let i = 0; i < n; i += 1) {
    const [x0, y0] = openRing[i];
    const [x1, y1] = openRing[(i + 1) % n];
    const cross = x0 * y1 - x1 * y0;
    twiceSignedArea += cross;
    cxAcc += (x0 + x1) * cross;
    cyAcc += (y0 + y1) * cross;
  }

  const signedArea = twiceSignedArea / 2;
  const degArea = Math.abs(signedArea);
  let centroidLng = 0;
  let centroidLat = 0;

  if (Math.abs(twiceSignedArea) > AREA_EPS) {
    centroidLng = cxAcc / (3 * twiceSignedArea);
    centroidLat = cyAcc / (3 * twiceSignedArea);
  } else {
    for (const [x, y] of openRing) {
      centroidLng += x;
      centroidLat += y;
    }
    centroidLng /= n;
    centroidLat /= n;
  }

  const latRad = (centroidLat * Math.PI) / 180;
  const metersPerDegLng = METERS_PER_DEG_LAT * Math.max(0.1, Math.cos(latRad));
  const approxAreaSqMeters = Number(
    (degArea * METERS_PER_DEG_LAT * metersPerDegLng).toFixed(2),
  );

  return {
    degArea,
    centroidLng: Number(centroidLng.toFixed(6)),
    centroidLat: Number(centroidLat.toFixed(6)),
    approxAreaSqMeters,
  };
}

function validateSafeId(
  value: unknown,
  zoneId: string,
  field: string,
  violations: GeometryViolation[],
): string {
  if (typeof value !== 'string') {
    violations.push({
      code: 'INVALID_IDENTIFIER',
      zoneId,
      field,
      message: `${field} must be a non-empty string.`,
    });
    return '';
  }
  const trimmed = value.trim();
  if (trimmed.length === 0 || CONTROL_OR_PIPE_RE.test(trimmed)) {
    violations.push({
      code: 'INVALID_IDENTIFIER',
      zoneId,
      field,
      message: `${field} must be non-empty without pipe or control characters.`,
    });
    return '';
  }
  return trimmed;
}

function lpTuple(tag: string, value: string): [string, number, string] {
  return [tag, value.length, value];
}

export function validateVenueGeometry(
  input: VenueGeometryInput,
): VenueGeometryValidationResult {
  const violations: GeometryViolation[] = [];
  const validatedZones: ValidatedZoneSummary[] = [];

  const venueId = validateSafeId(input.venueId, 'VENUE', 'venueId', violations);
  const floorId = validateSafeId(input.floorId, 'FLOOR', 'floorId', violations);

  if (parseStrictUtcIsoMs(input.updatedAtUtc) === null) {
    violations.push({
      code: 'INVALID_TIMESTAMP',
      zoneId: 'VENUE',
      field: 'updatedAtUtc',
      message: 'updatedAtUtc must be a valid strict UTC ISO-8601 timestamp.',
    });
  }

  const actorRole =
    typeof input.actorRole === 'string' ? input.actorRole.trim() : '';
  if (!ALLOWED_ROLES.has(actorRole) || !AUTHORING_ROLES.has(actorRole)) {
    violations.push({
      code: 'UNAUTHORIZED_GEOMETRY_ROLE',
      zoneId: 'VENUE',
      field: 'actorRole',
      message: 'Only ADMIN or BUYER roles may validate/author venue geometry.',
    });
  }

  // Resolve bounds
  let activeBounds: Required<GeoBounds> = { ...DEFAULT_INDIA_BOUNDS };
  if (input.boundsOverride !== undefined && input.boundsOverride !== null) {
    const b = input.boundsOverride;
    if (b.enforceBounds !== undefined && typeof b.enforceBounds !== 'boolean') {
      violations.push({
        code: 'INVALID_BOOLEAN_FLAG',
        zoneId: 'VENUE',
        field: 'boundsOverride.enforceBounds',
        message: 'enforceBounds must strictly be a boolean.',
      });
    }
    if (
      !Number.isFinite(b.minLat) ||
      !Number.isFinite(b.maxLat) ||
      !Number.isFinite(b.minLng) ||
      !Number.isFinite(b.maxLng) ||
      b.minLat >= b.maxLat ||
      b.minLng >= b.maxLng
    ) {
      violations.push({
        code: 'INVALID_BOUNDS_OVERRIDE',
        zoneId: 'VENUE',
        field: 'boundsOverride',
        message: 'boundsOverride must specify finite min < max lat/lng.',
      });
    } else {
      activeBounds = {
        minLat: b.minLat,
        maxLat: b.maxLat,
        minLng: b.minLng,
        maxLng: b.maxLng,
        enforceBounds: b.enforceBounds !== false,
      };
    }
  }

  if (!Array.isArray(input.zones) || input.zones.length === 0) {
    violations.push({
      code: 'EMPTY_ZONES_LIST',
      zoneId: 'VENUE',
      field: 'zones',
      message: 'Venue geometry payload must contain at least one zone.',
    });
  }

  const seenZoneIds = new Set<string>();
  const openRingsByZone = new Map<string, ReadonlyArray<Pt>>();
  const zones = Array.isArray(input.zones) ? input.zones : [];

  for (let zIdx = 0; zIdx < zones.length; zIdx += 1) {
    const zone = zones[zIdx];
    const fallbackTag = `zone[${zIdx}]`;
    const zoneId = validateSafeId(zone?.zoneId, fallbackTag, 'zoneId', violations);
    const label = zoneId || fallbackTag;

    if (zoneId.length > 0) {
      if (seenZoneIds.has(zoneId)) {
        violations.push({
          code: 'DUPLICATE_ZONE_ID',
          zoneId: label,
          field: 'zoneId',
          message: `Duplicate zoneId "${zoneId}" detected within venue floor.`,
        });
      } else {
        seenZoneIds.add(zoneId);
      }
    }

    const zoneName =
      typeof zone?.zoneName === 'string' ? zone.zoneName.trim() : '';
    if (zoneName.length === 0 || CONTROL_OR_PIPE_RE.test(zoneName)) {
      violations.push({
        code: 'INVALID_ZONE_NAME',
        zoneId: label,
        field: 'zoneName',
        message: 'zoneName must be non-empty without pipe or control characters.',
      });
    }

    const zoneType =
      typeof zone?.zoneType === 'string' ? zone.zoneType.trim() : '';
    if (!ALLOWED_ZONE_TYPES.has(zoneType)) {
      violations.push({
        code: 'INVALID_ZONE_TYPE',
        zoneId: label,
        field: 'zoneType',
        message: 'Unsupported venue zoneType.',
      });
    }

    if (typeof zone?.isActive !== 'boolean') {
      violations.push({
        code: 'INVALID_BOOLEAN_FLAG',
        zoneId: label,
        field: 'isActive',
        message: 'zone.isActive must strictly be a boolean.',
      });
    }

    // Prototype-key safety on optional metadata
    if (zone?.metadata !== undefined && zone.metadata !== null) {
      if (typeof zone.metadata !== 'object' || Array.isArray(zone.metadata)) {
        violations.push({
          code: 'INVALID_METADATA_OBJECT',
          zoneId: label,
          field: 'metadata',
          message: 'zone.metadata must be a plain object.',
        });
      } else {
        for (const key of Object.keys(zone.metadata)) {
          if (FORBIDDEN_PROTO_KEYS.has(key) || !Object.hasOwn(zone.metadata, key)) {
            violations.push({
              code: 'UNSAFE_METADATA_KEY',
              zoneId: label,
              field: 'metadata',
              message: 'Forbidden prototype or inherited key rejected in metadata.',
            });
          }
        }
      }
    }

    // Capacity validation
    const cap = zone?.capacity;
    let minStaff = 0;
    let maxStaff = 0;
    if (
      cap === undefined ||
      cap === null ||
      !Number.isInteger(cap.minStaff) ||
      !Number.isInteger(cap.maxStaff) ||
      cap.minStaff < 0 ||
      cap.maxStaff < 1 ||
      cap.minStaff > cap.maxStaff ||
      cap.maxStaff > MAX_STAFF_CAP ||
      (cap.maxGuests !== undefined &&
        (!Number.isInteger(cap.maxGuests) || cap.maxGuests < 0))
    ) {
      violations.push({
        code: 'INVALID_CAPACITY_BOUNDS',
        zoneId: label,
        field: 'capacity',
        message:
          'Capacity requires integers 0 <= minStaff <= maxStaff <= 5000 and maxStaff >= 1.',
      });
    } else {
      minStaff = cap.minStaff;
      maxStaff = cap.maxStaff;
    }

    // Geofence radius validation
    const radius = zone?.geofenceRadiusMeters;
    if (
      typeof radius !== 'number' ||
      !Number.isFinite(radius) ||
      radius < MIN_GEOFENCE_METERS ||
      radius > MAX_GEOFENCE_METERS
    ) {
      violations.push({
        code: 'INVALID_GEOFENCE_RADIUS',
        zoneId: label,
        field: 'geofenceRadiusMeters',
        message: `geofenceRadiusMeters must be finite within [${MIN_GEOFENCE_METERS}, ${MAX_GEOFENCE_METERS}].`,
      });
    }

    // GeoJSON Polygon validation
    const poly = zone?.polygon;
    if (
      poly === undefined ||
      poly === null ||
      poly.type !== 'Polygon' ||
      !Array.isArray(poly.coordinates) ||
      poly.coordinates.length === 0
    ) {
      violations.push({
        code: 'INVALID_POLYGON_STRUCTURE',
        zoneId: label,
        field: 'polygon',
        message: 'polygon must be a GeoJSON Polygon with at least one outer ring.',
      });
      continue;
    }

    const outerRing = poly.coordinates[0];
    if (!Array.isArray(outerRing) || outerRing.length === 0) {
      violations.push({
        code: 'INVALID_POLYGON_STRUCTURE',
        zoneId: label,
        field: 'polygon.coordinates[0]',
        message: 'Outer polygon ring must be a non-empty array of [lng, lat] tuples.',
      });
      continue;
    }

    let coordsOk = true;
    for (let vIdx = 0; vIdx < outerRing.length; vIdx += 1) {
      const coord = outerRing[vIdx];
      if (
        !Array.isArray(coord) ||
        coord.length !== 2 ||
        typeof coord[0] !== 'number' ||
        typeof coord[1] !== 'number' ||
        !Number.isFinite(coord[0]) ||
        !Number.isFinite(coord[1])
      ) {
        violations.push({
          code: 'INVALID_COORDINATE',
          zoneId: label,
          field: `polygon.coordinates[0][${vIdx}]`,
          message: 'Every coordinate must be a finite [lng, lat] pair.',
        });
        coordsOk = false;
        break;
      }
      const [lng, lat] = coord;
      if (
        activeBounds.enforceBounds &&
        (lat < activeBounds.minLat ||
          lat > activeBounds.maxLat ||
          lng < activeBounds.minLng ||
          lng > activeBounds.maxLng)
      ) {
        violations.push({
          code: 'COORDINATE_OUT_OF_BOUNDS',
          zoneId: label,
          field: `polygon.coordinates[0][${vIdx}]`,
          message: `Coordinate [${lng}, ${lat}] lies outside allowed bounds.`,
        });
        coordsOk = false;
        break;
      }
    }

    if (!coordsOk) {
      continue;
    }

    if (outerRing.length < 4) {
      violations.push({
        code: 'INSUFFICIENT_VERTICES',
        zoneId: label,
        field: 'polygon.coordinates[0]',
        message: 'Closed GeoJSON polygon ring requires at least 4 coordinates (>= 3 distinct vertices).',
      });
      continue;
    }

    const first = outerRing[0];
    const last = outerRing[outerRing.length - 1];
    if (!pointsEqual(first, last)) {
      violations.push({
        code: 'UNCLOSED_POLYGON_RING',
        zoneId: label,
        field: 'polygon.coordinates[0]',
        message: 'Polygon ring must be closed (first coordinate must equal last).',
      });
      continue;
    }

    // Deduplicate consecutive identical points before vertex count & edge checks
    const rawOpen = outerRing.slice(0, -1);
    const openRing: Pt[] = [];
    for (const pt of rawOpen) {
      const exists = openRing.some((existing) => pointsEqual(existing, pt));
      if (!exists) {
        openRing.push(pt);
      }
    }

    if (openRing.length < 3 || rawOpen.length !== openRing.length) {
      violations.push({
        code: 'INSUFFICIENT_VERTICES',
        zoneId: label,
        field: 'polygon.coordinates[0]',
        message: 'Polygon ring must have at least 3 distinct non-duplicate vertices.',
      });
      continue;
    }

    // Validate inner rings (holes) — P1 fix: previously silently ignored
    for (let ringIdx = 1; ringIdx < poly.coordinates.length; ringIdx += 1) {
      const innerRing = poly.coordinates[ringIdx]!;
      if (!Array.isArray(innerRing) || innerRing.length === 0) {
        violations.push({
          code: 'INVALID_POLYGON_STRUCTURE',
          zoneId: label,
          field: `polygon.coordinates[${ringIdx}]`,
          message: 'Inner polygon ring must be a non-empty array of [lng, lat] tuples.',
        });
        continue;
      }
      let innerCoordsOk = true;
      for (let vIdx = 0; vIdx < innerRing.length; vIdx += 1) {
        const coord = innerRing[vIdx];
        if (
          !Array.isArray(coord) ||
          coord.length !== 2 ||
          typeof coord[0] !== 'number' ||
          typeof coord[1] !== 'number' ||
          !Number.isFinite(coord[0]) ||
          !Number.isFinite(coord[1])
        ) {
          violations.push({
            code: 'INVALID_COORDINATE',
            zoneId: label,
            field: `polygon.coordinates[${ringIdx}][${vIdx}]`,
            message: 'Every inner ring coordinate must be a finite [lng, lat] pair.',
          });
          innerCoordsOk = false;
          break;
        }
        const [lng, lat] = coord;
        if (
          activeBounds.enforceBounds &&
          (lat < activeBounds.minLat ||
            lat > activeBounds.maxLat ||
            lng < activeBounds.minLng ||
            lng > activeBounds.maxLng)
        ) {
          violations.push({
            code: 'COORDINATE_OUT_OF_BOUNDS',
            zoneId: label,
            field: `polygon.coordinates[${ringIdx}][${vIdx}]`,
            message: `Inner ring coordinate [${lng}, ${lat}] lies outside allowed bounds.`,
          });
          innerCoordsOk = false;
          break;
        }
      }
      if (!innerCoordsOk) {
        continue;
      }
      if (innerRing.length < 4) {
        violations.push({
          code: 'INSUFFICIENT_VERTICES',
          zoneId: label,
          field: `polygon.coordinates[${ringIdx}]`,
          message: 'Inner polygon ring requires at least 4 coordinates (>= 3 distinct vertices).',
        });
        continue;
      }
      const innerFirst = innerRing[0];
      const innerLast = innerRing[innerRing.length - 1];
      if (!pointsEqual(innerFirst, innerLast)) {
        violations.push({
          code: 'UNCLOSED_POLYGON_RING',
          zoneId: label,
          field: `polygon.coordinates[${ringIdx}]`,
          message: 'Inner polygon ring must be closed (first coordinate must equal last).',
        });
        continue;
      }
    }

    // Check self-intersection among non-adjacent edges
    let selfIntersects = false;
    const n = openRing.length;
    for (let i = 0; i < n && !selfIntersects; i += 1) {
      const a1 = openRing[i];
      const a2 = openRing[(i + 1) % n];
      for (let j = i + 1; j < n; j += 1) {
        // Adjacent edges share a vertex
        if (j === i || j === (i + 1) % n || (i === 0 && j === n - 1)) {
          continue;
        }
        const b1 = openRing[j];
        const b2 = openRing[(j + 1) % n];
        if (segmentsIntersect(a1, a2, b1, b2)) {
          selfIntersects = true;
          break;
        }
      }
    }

    if (selfIntersects) {
      violations.push({
        code: 'SELF_INTERSECTING_POLYGON',
        zoneId: label,
        field: 'polygon.coordinates[0]',
        message: 'Polygon edges must not self-intersect.',
      });
      continue;
    }

    const metrics = computePolygonMetrics(openRing);
    if (metrics.degArea <= AREA_EPS) {
      violations.push({
        code: 'ZERO_AREA_POLYGON',
        zoneId: label,
        field: 'polygon.coordinates[0]',
        message: 'Polygon shoelace area must be strictly positive (non-collinear).',
      });
      continue;
    }

    if (zone?.isActive === true) {
      openRingsByZone.set(label, openRing);
    }

    validatedZones.push({
      zoneId: zoneId || label,
      zoneType,
      isActive: zone?.isActive === true,
      vertexCount: openRing.length,
      approxAreaSqMeters: metrics.approxAreaSqMeters,
      centroid: { lng: metrics.centroidLng, lat: metrics.centroidLat },
      geofenceRadiusMeters:
        typeof radius === 'number' && Number.isFinite(radius) ? radius : 0,
      minStaff,
      maxStaff,
    });
  }

  // Pairwise active zone interior overlap check
  const activeZoneIds = Array.from(openRingsByZone.keys());
  for (let i = 0; i < activeZoneIds.length; i += 1) {
    for (let j = i + 1; j < activeZoneIds.length; j += 1) {
      const idA = activeZoneIds[i];
      const idB = activeZoneIds[j];
      const ringA = openRingsByZone.get(idA)!;
      const ringB = openRingsByZone.get(idB)!;
      if (polygonsOverlapInterior(ringA, ringB)) {
        violations.push({
          code: 'OVERLAPPING_ZONE_GEOMETRY',
          zoneId: idB,
          field: 'polygon.coordinates[0]',
          message: `Active zone "${idB}" overlaps interior geometry of "${idA}".`,
        });
      }
    }
  }

  const valid = violations.length === 0;
  const canonicalPayload = JSON.stringify({
    schema: 'atithiops.v4.venue_geometry_summary',
    valid,
    header: [
      lpTuple('venueId', venueId),
      lpTuple('floorId', floorId),
      lpTuple(
        'updatedAtUtc',
        typeof input.updatedAtUtc === 'string' ? input.updatedAtUtc.trim() : '',
      ),
      lpTuple('actorRole', actorRole),
    ],
    validatedZones: validatedZones.map((z) => ({
      zoneId: lpTuple('zoneId', z.zoneId),
      zoneType: lpTuple('zoneType', z.zoneType),
      isActive: z.isActive,
      vertexCount: z.vertexCount,
      approxAreaSqMeters: z.approxAreaSqMeters,
      centroid: z.centroid,
      geofenceRadiusMeters: z.geofenceRadiusMeters,
      minStaff: z.minStaff,
      maxStaff: z.maxStaff,
    })),
    violationCodes: violations.map((v) => ({
      code: lpTuple('code', v.code),
      zoneId: lpTuple('zoneId', v.zoneId),
    })),
  });

  const summarySha256 = createHash('sha256')
    .update(canonicalPayload, 'utf8')
    .digest('hex');

  return {
    valid,
    venueId,
    floorId,
    updatedAtUtc:
      typeof input.updatedAtUtc === 'string' ? input.updatedAtUtc.trim() : '',
    zoneCount: validatedZones.length,
    validatedZones,
    violations,
    summarySha256,
  };
}
