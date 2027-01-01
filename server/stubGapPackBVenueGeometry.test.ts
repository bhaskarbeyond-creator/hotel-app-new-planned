import assert from 'node:assert/strict';
import test from 'node:test';
import { Batch2Error } from './waveCBatch2Api.ts';
import {
  VENUE_GEOMETRY_PERSISTENCE_AVAILABLE,
  assertVenueZoneGeometry,
  validateVenueZonePayload,
} from './stubGapPackBApi.ts';

const VENUE = '44444444-4444-4444-8444-444444444444';
const SQUARE = [[[83.3, 17.7], [83.31, 17.7], [83.31, 17.71], [83.3, 17.71], [83.3, 17.7]]];

function geometry(over: Record<string, unknown> = {}) {
  return {
    floorId: 'GROUND',
    zoneType: 'BANQUET_HALL',
    capacity: { minStaff: 2, maxStaff: 20, maxGuests: 200 },
    polygon: { type: 'Polygon', coordinates: SQUARE },
    ...over,
  };
}
function call(geo: unknown) {
  return () =>
    assertVenueZoneGeometry({
      geometry: geo,
      venueId: VENUE,
      zoneCode: 'BANQ-01',
      zoneName: 'Main Banquet',
      isActive: true,
      geofenceRadiusMeters: 200,
    });
}
function expectBatch2(fn: () => void, status: number, code: string) {
  assert.throws(fn, (e: unknown) => e instanceof Batch2Error && e.status === status && e.code === code);
}

test('R1 legacy write without geometry is unchanged (no throw, no geometry required)', () => {
  assert.doesNotThrow(call(undefined));
  const v = validateVenueZonePayload(
    { venueLabel: 'Main Hall', zoneCode: 'BANQ-01', radiusMeters: 200, capacity: 50, checkInRule: 'QR_ONLY' },
    'create',
  );
  assert.equal(v.zoneCode, 'BANQ-01');
  assert.equal('geometry' in v, false);
});

test('R2 bowtie polygon is refused with 422 GEOMETRY_INVALID and a SELF_INTERSECTING_POLYGON violation', () => {
  const bowtie = [[[83.3, 17.7], [83.31, 17.71], [83.31, 17.7], [83.3, 17.71], [83.3, 17.7]]];
  try {
    call(geometry({ polygon: { type: 'Polygon', coordinates: bowtie } }))();
    assert.fail('expected GEOMETRY_INVALID');
  } catch (e) {
    assert.ok(e instanceof Batch2Error);
    assert.equal(e.status, 422);
    assert.equal(e.code, 'GEOMETRY_INVALID');
    assert.ok(e.violations?.some((v) => v.code === 'SELF_INTERSECTING_POLYGON'), JSON.stringify(e.violations));
  }
});

test('R3 unclosed ring and out-of-bounds coordinates are refused with structured violations', () => {
  const open = [[[83.3, 17.7], [83.31, 17.7], [83.31, 17.71], [83.3, 17.71]]];
  try {
    call(geometry({ polygon: { type: 'Polygon', coordinates: open } }))();
    assert.fail('expected GEOMETRY_INVALID');
  } catch (e) {
    assert.ok(e instanceof Batch2Error && e.code === 'GEOMETRY_INVALID');
    assert.ok(e.violations?.some((v) => v.code === 'UNCLOSED_POLYGON_RING'), JSON.stringify(e.violations));
  }
  try {
    const far = [[[10.0, 50.0], [10.01, 50.0], [10.01, 50.01], [10.0, 50.01], [10.0, 50.0]]];
    call(geometry({ polygon: { type: 'Polygon', coordinates: far } }))();
    assert.fail('expected GEOMETRY_INVALID');
  } catch (e) {
    assert.ok(e instanceof Batch2Error && e.violations?.some((v) => v.code === 'COORDINATE_OUT_OF_BOUNDS'));
  }
});

test('R4 inverted capacity bounds are refused (minStaff above maxStaff)', () => {
  try {
    call(geometry({ capacity: { minStaff: 30, maxStaff: 5 } }))();
    assert.fail('expected GEOMETRY_INVALID');
  } catch (e) {
    assert.ok(e instanceof Batch2Error && e.code === 'GEOMETRY_INVALID');
    assert.ok(e.violations?.some((v) => v.code === 'INVALID_CAPACITY_BOUNDS'), JSON.stringify(e.violations));
  }
});

test('R5 a VALID polygon is never silently dropped: it is refused with 501 while storage is unavailable', () => {
  assert.equal(VENUE_GEOMETRY_PERSISTENCE_AVAILABLE, false);
  expectBatch2(call(geometry()), 501, 'GEOMETRY_STORAGE_UNAVAILABLE');
});

test('R6 malformed geometry shape is refused with 422 INVALID_GEOMETRY, not passed to the validator', () => {
  expectBatch2(call([]), 422, 'INVALID_GEOMETRY');
  expectBatch2(call('polygon'), 422, 'INVALID_GEOMETRY');
  expectBatch2(call(geometry({ extra: 1 })), 422, 'INVALID_GEOMETRY');
  const missing = geometry();
  delete (missing as Record<string, unknown>).polygon;
  expectBatch2(call(missing), 422, 'INVALID_GEOMETRY');
  expectBatch2(call(geometry({ capacity: 'many' })), 422, 'INVALID_GEOMETRY');
  expectBatch2(call(geometry({ polygon: null })), 422, 'INVALID_GEOMETRY');
});

test('R7 the raw-GPS guard still rejects worker-location keys, and geometry is not one of them', () => {
  assert.throws(
    () => validateVenueZonePayload({ venueLabel: 'Hall', zoneCode: 'BANQ-01', radiusMeters: 200, capacity: 5, checkInRule: 'QR_ONLY', workerLat: 17.7 }, 'create'),
    (e: unknown) => e instanceof Batch2Error && e.code === 'RAW_GPS_FORBIDDEN',
  );
  // The geometry key itself must be accepted by the allowlist (it is validated downstream).
  assert.doesNotThrow(() =>
    validateVenueZonePayload({ venueLabel: 'Hall', zoneCode: 'BANQ-01', radiusMeters: 200, capacity: 5, checkInRule: 'QR_ONLY', geometry: geometry() }, 'create'),
  );
});
