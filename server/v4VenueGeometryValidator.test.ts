import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateVenueGeometry,
  type VenueGeometryInput,
} from './v4VenueGeometryValidator.ts';

function buildValidVenueInput(
  overrides: Partial<VenueGeometryInput> = {},
): VenueGeometryInput {
  return {
    venueId: 'VENUE-MUM-TAJ-01',
    floorId: 'FLOOR-GF-BANQUET',
    updatedAtUtc: '2027-01-01T10:00:00Z',
    actorRole: 'BUYER',
    zones: [
      {
        zoneId: 'ZONE-GRAND-BALLROOM',
        zoneName: 'Grand Ballroom A',
        zoneType: 'BANQUET_HALL',
        isActive: true,
        capacity: { minStaff: 8, maxStaff: 40, maxGuests: 450 },
        geofenceRadiusMeters: 60,
        polygon: {
          type: 'Polygon',
          coordinates: [
            [
              [72.833, 18.921],
              [72.834, 18.921],
              [72.834, 18.922],
              [72.833, 18.922],
              [72.833, 18.921],
            ],
          ],
        },
      },
      {
        zoneId: 'ZONE-SEA-LAWN',
        zoneName: 'Adjacent West Lawn',
        zoneType: 'LAWN',
        isActive: true,
        capacity: { minStaff: 4, maxStaff: 25, maxGuests: 300 },
        geofenceRadiusMeters: 45,
        polygon: {
          type: 'Polygon',
          coordinates: [
            [
              [72.834, 18.921],
              [72.835, 18.921],
              [72.835, 18.922],
              [72.834, 18.922],
              [72.834, 18.921],
            ],
          ],
        },
      },
    ],
    ...overrides,
  };
}

describe('v4VenueGeometryValidator', () => {
  it('1. Passes valid banquet hall and adjacent lawn GeoJSON polygons with positive area', () => {
    const res = validateVenueGeometry(buildValidVenueInput());
    assert.equal(res.valid, true);
    assert.equal(res.zoneCount, 2);
    assert.equal(res.violations.length, 0);
    assert.ok(res.validatedZones[0]!.approxAreaSqMeters > 0);
    assert.equal(res.validatedZones[0]!.vertexCount, 4);
    assert.match(res.summarySha256, /^[0-9a-f]{64}$/);
  });

  it('2. Rejects unclosed GeoJSON polygon ring', () => {
    const base = buildValidVenueInput();
    const res = validateVenueGeometry({
      ...base,
      zones: [
        {
          ...base.zones[0]!,
          polygon: {
            type: 'Polygon',
            coordinates: [
              [
                [72.833, 18.921],
                [72.834, 18.921],
                [72.834, 18.922],
                [72.833, 18.922],
              ],
            ],
          },
        },
      ],
    });
    assert.equal(res.valid, false);
    assert.ok(res.violations.some((v) => v.code === 'UNCLOSED_POLYGON_RING'));
  });

  it('3. Rejects polygon with fewer than 3 distinct vertices or collinear zero area', () => {
    const base = buildValidVenueInput();
    const tooFew = validateVenueGeometry({
      ...base,
      zones: [
        {
          ...base.zones[0]!,
          polygon: {
            type: 'Polygon',
            coordinates: [
              [
                [72.833, 18.921],
                [72.834, 18.921],
                [72.833, 18.921],
              ],
            ],
          },
        },
      ],
    });
    assert.equal(tooFew.valid, false);
    assert.ok(tooFew.violations.some((v) => v.code === 'INSUFFICIENT_VERTICES'));

    const collinear = validateVenueGeometry({
      ...base,
      zones: [
        {
          ...base.zones[0]!,
          polygon: {
            type: 'Polygon',
            coordinates: [
              [
                [72.833, 18.921],
                [72.834, 18.921],
                [72.835, 18.921],
                [72.833, 18.921],
              ],
            ],
          },
        },
      ],
    });
    assert.equal(collinear.valid, false);
    assert.ok(
      collinear.violations.some(
        (v) =>
          v.code === 'ZERO_AREA_POLYGON' ||
          v.code === 'SELF_INTERSECTING_POLYGON',
      ),
    );
  });

  it('4. Rejects self-intersecting bowtie polygon', () => {
    const base = buildValidVenueInput();
    const res = validateVenueGeometry({
      ...base,
      zones: [
        {
          ...base.zones[0]!,
          polygon: {
            type: 'Polygon',
            coordinates: [
              [
                [72.833, 18.921],
                [72.834, 18.922],
                [72.834, 18.921],
                [72.833, 18.922],
                [72.833, 18.921],
              ],
            ],
          },
        },
      ],
    });
    assert.equal(res.valid, false);
    assert.ok(res.violations.some((v) => v.code === 'SELF_INTERSECTING_POLYGON'));
  });

  it('5. Rejects out-of-India bounds and NaN/Infinity coordinates', () => {
    const base = buildValidVenueInput();
    const outBounds = validateVenueGeometry({
      ...base,
      zones: [
        {
          ...base.zones[0]!,
          polygon: {
            type: 'Polygon',
            coordinates: [
              [
                [10.0, 51.5],
                [10.01, 51.5],
                [10.01, 51.51],
                [10.0, 51.5],
              ],
            ],
          },
        },
      ],
    });
    assert.equal(outBounds.valid, false);
    assert.ok(outBounds.violations.some((v) => v.code === 'COORDINATE_OUT_OF_BOUNDS'));

    const nanCoords = validateVenueGeometry({
      ...base,
      zones: [
        {
          ...base.zones[0]!,
          polygon: {
            type: 'Polygon',
            coordinates: [
              [
                [Number.NaN, 18.921],
                [72.834, 18.921],
                [72.834, 18.922],
                [Number.NaN, 18.921],
              ],
            ],
          },
        },
      ],
    });
    assert.equal(nanCoords.valid, false);
    assert.ok(nanCoords.violations.some((v) => v.code === 'INVALID_COORDINATE'));
  });

  it('6. Rejects duplicate zone IDs within the same venue floor', () => {
    const base = buildValidVenueInput();
    const res = validateVenueGeometry({
      ...base,
      zones: [
        base.zones[0]!,
        {
          ...base.zones[1]!,
          zoneId: base.zones[0]!.zoneId,
        },
      ],
    });
    assert.equal(res.valid, false);
    assert.ok(res.violations.some((v) => v.code === 'DUPLICATE_ZONE_ID'));
  });

  it('7. Rejects invalid staff capacity bounds (min > max, max <= 0, non-integer)', () => {
    const base = buildValidVenueInput();
    const res = validateVenueGeometry({
      ...base,
      zones: [
        {
          ...base.zones[0]!,
          capacity: { minStaff: 25, maxStaff: 10 },
        },
        {
          ...base.zones[1]!,
          capacity: { minStaff: 0, maxStaff: 0 },
        },
      ],
    });
    assert.equal(res.valid, false);
    assert.equal(
      res.violations.filter((v) => v.code === 'INVALID_CAPACITY_BOUNDS').length,
      2,
    );
  });

  it('8. Rejects overlapping active zone polygons and invalid geofence radius', () => {
    const base = buildValidVenueInput();
    const res = validateVenueGeometry({
      ...base,
      zones: [
        {
          ...base.zones[0]!,
          geofenceRadiusMeters: 0,
        },
        {
          ...base.zones[1]!,
          geofenceRadiusMeters: 5000,
          polygon: {
            type: 'Polygon',
            coordinates: [
              [
                [72.8335, 18.9215],
                [72.8345, 18.9215],
                [72.8345, 18.9225],
                [72.8335, 18.9225],
                [72.8335, 18.9215],
              ],
            ],
          },
        },
      ],
    });
    assert.equal(res.valid, false);
    assert.equal(
      res.violations.filter((v) => v.code === 'INVALID_GEOFENCE_RADIUS').length,
      2,
    );
    assert.ok(res.violations.some((v) => v.code === 'OVERLAPPING_ZONE_GEOMETRY'));
  });

  it('9. Enforces prototype-key safety, strict boolean isActive, and strict UTC dates', () => {
    const base = buildValidVenueInput();
    const pollutedMeta = JSON.parse('{"__proto__":"polluted"}') as Record<
      string,
      string
    >;
    const res = validateVenueGeometry({
      ...base,
      updatedAtUtc: '2027-02-31T10:00:00Z',
      zones: [
        {
          ...base.zones[0]!,
          isActive: 'true',
          metadata: pollutedMeta,
        },
      ],
    });
    assert.equal(res.valid, false);
    assert.ok(res.violations.some((v) => v.code === 'INVALID_TIMESTAMP'));
    assert.ok(res.violations.some((v) => v.code === 'INVALID_BOOLEAN_FLAG'));
    assert.ok(res.violations.some((v) => v.code === 'UNSAFE_METADATA_KEY'));
  });

  it('10. Produces deterministic SHA-256 summary digest sensitive to geometry edits', () => {
    const inputA = buildValidVenueInput();
    const r1 = validateVenueGeometry(inputA);
    const r2 = validateVenueGeometry(inputA);

    const inputB = buildValidVenueInput({
      zones: [
        {
          ...inputA.zones[0]!,
          geofenceRadiusMeters: 85,
        },
        inputA.zones[1]!,
      ],
    });
    const r3 = validateVenueGeometry(inputB);

    assert.equal(r1.summarySha256, r2.summarySha256);
    assert.notEqual(r1.summarySha256, r3.summarySha256);
  });

  it('R-01. Rejects polygon with invalid inner ring (hole) coordinates', () => {
    const base = buildValidVenueInput();
    const res = validateVenueGeometry({
      ...base,
      zones: [
        {
          ...base.zones[0]!,
          polygon: {
            type: 'Polygon',
            coordinates: [
              [
                [72.833, 18.921],
                [72.834, 18.921],
                [72.834, 18.922],
                [72.833, 18.922],
                [72.833, 18.921],
              ],
              [
                [72.8335, 18.9215],
                [72.8336, 'bad' as unknown as number],
                [72.8337, 18.9217],
                [72.8335, 18.9215],
              ],
            ],
          },
        },
      ],
    });
    assert.equal(res.valid, false);
    assert.ok(
      res.violations.some((v) => v.code === 'INVALID_COORDINATE' && v.field.includes('coordinates[1]')),
    );
  });

  it('R-02. Rejects polygon with unclosed inner ring (hole)', () => {
    const base = buildValidVenueInput();
    const res = validateVenueGeometry({
      ...base,
      zones: [
        {
          ...base.zones[0]!,
          polygon: {
            type: 'Polygon',
            coordinates: [
              [
                [72.833, 18.921],
                [72.834, 18.921],
                [72.834, 18.922],
                [72.833, 18.922],
                [72.833, 18.921],
              ],
              [
                [72.8335, 18.9215],
                [72.8336, 18.9216],
                [72.8337, 18.9217],
                [72.8338, 18.9218],
              ],
            ],
          },
        },
      ],
    });
    assert.equal(res.valid, false);
    assert.ok(
      res.violations.some(
        (v) => v.code === 'UNCLOSED_POLYGON_RING' && v.field.includes('coordinates[1]'),
      ),
    );
  });

  it('R-03. Rejects polygon with inner ring coordinate out of bounds', () => {
    const base = buildValidVenueInput();
    const res = validateVenueGeometry({
      ...base,
      zones: [
        {
          ...base.zones[0]!,
          polygon: {
            type: 'Polygon',
            coordinates: [
              [
                [72.833, 18.921],
                [72.834, 18.921],
                [72.834, 18.922],
                [72.833, 18.922],
                [72.833, 18.921],
              ],
              [
                [0, 0],
                [0.1, 0],
                [0.1, 0.1],
                [0, 0],
              ],
            ],
          },
        },
      ],
    });
    assert.equal(res.valid, false);
    assert.ok(
      res.violations.some(
        (v) => v.code === 'COORDINATE_OUT_OF_BOUNDS' && v.field.includes('coordinates[1]'),
      ),
    );
  });

  it('R-04. Rejects polygon with insufficient inner ring vertices', () => {
    const base = buildValidVenueInput();
    const res = validateVenueGeometry({
      ...base,
      zones: [
        {
          ...base.zones[0]!,
          polygon: {
            type: 'Polygon',
            coordinates: [
              [
                [72.833, 18.921],
                [72.834, 18.921],
                [72.834, 18.922],
                [72.833, 18.922],
                [72.833, 18.921],
              ],
              [
                [72.8335, 18.9215],
                [72.8336, 18.9216],
                [72.8335, 18.9215],
              ],
            ],
          },
        },
      ],
    });
    assert.equal(res.valid, false);
    assert.ok(
      res.violations.some(
        (v) => v.code === 'INSUFFICIENT_VERTICES' && v.field.includes('coordinates[1]'),
      ),
    );
  });

  it('R-05. Accepts valid polygon with well-formed inner ring (hole)', () => {
    const base = buildValidVenueInput();
    const res = validateVenueGeometry({
      ...base,
      zones: [
        {
          ...base.zones[0]!,
          polygon: {
            type: 'Polygon',
            coordinates: [
              [
                [72.833, 18.921],
                [72.834, 18.921],
                [72.834, 18.922],
                [72.833, 18.922],
                [72.833, 18.921],
              ],
              [
                [72.8333, 18.9212],
                [72.8334, 18.9212],
                [72.8334, 18.9213],
                [72.8333, 18.9213],
                [72.8333, 18.9212],
              ],
            ],
          },
        },
      ],
    });
    assert.equal(res.valid, true);
    assert.equal(res.violations.length, 0);
  });
});

// R-test (turn 7 audit): identical or coincident active zones were reported as non-overlapping,
// because the pairwise check only looked for strict edge crossings and strictly-interior vertices.
describe('v4VenueGeometryValidator overlap regression (turn 7)', () => {
  const SQ = [[[72.833, 18.921], [72.834, 18.921], [72.834, 18.922], [72.833, 18.922], [72.833, 18.921]]];
  const zone = (zoneId: string, coordinates: unknown) => ({
    zoneId,
    zoneName: zoneId,
    zoneType: 'BANQUET_HALL',
    isActive: true,
    capacity: { minStaff: 2, maxStaff: 20, maxGuests: 100 },
    geofenceRadiusMeters: 60,
    polygon: { type: 'Polygon' as const, coordinates: coordinates as never },
  });

  it('R-VGO-1 two identical active zones are flagged OVERLAPPING_ZONE_GEOMETRY', () => {
    const r = validateVenueGeometry(buildValidVenueInput({ zones: [zone('ZONE-A', SQ), zone('ZONE-B', SQ)] }));
    assert.equal(r.valid, false);
    assert.ok(r.violations.some((v) => v.code === 'OVERLAPPING_ZONE_GEOMETRY'), JSON.stringify(r.violations));
  });

  it('R-VGO-2 a zone coinciding with another except for a shared edge is refused, while edge-adjacent zones stay valid', () => {
    const half = [[[72.833, 18.921], [72.8335, 18.921], [72.8335, 18.922], [72.833, 18.922], [72.833, 18.921]]];
    const r1 = validateVenueGeometry(buildValidVenueInput({ zones: [zone('ZONE-A', SQ), zone('ZONE-H', half)] }));
    assert.ok(r1.violations.some((v) => v.code === 'OVERLAPPING_ZONE_GEOMETRY'), 'inner half of SQ must overlap SQ');
    const adjacent = buildValidVenueInput();
    const r2 = validateVenueGeometry(adjacent);
    assert.equal(r2.violations.some((v) => v.code === 'OVERLAPPING_ZONE_GEOMETRY'), false, 'edge-adjacent zones must not overlap');
  });
});
