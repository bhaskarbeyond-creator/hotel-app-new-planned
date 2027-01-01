import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  assertShiftCheckinGeofence,
  DEFAULT_GEOFENCE_RADIUS_METERS,
  evaluateShiftCheckinGeofence,
  GeofenceGuardError,
  haversineDistanceMeters,
  MAX_ALLOWED_GPS_ACCURACY_METERS,
  MAX_ALLOWED_TRAVEL_SPEED_KMH,
  MAX_GEOFENCE_RADIUS_METERS,
  MIN_GEOFENCE_RADIUS_METERS,
} from './v4ShiftCheckinGeofenceGuard';

// Distinct high-precision hospitality coordinates used across DPDP & geo tests
const TAJ_PALACE_MUMBAI = { lat: 18.9217348, lng: 72.8332917 };
// ~111m north of Taj Mahal Palace Mumbai (~0.001 deg latitude)
const NEARBY_GATE_MUMBAI = { lat: 18.9227348, lng: 72.8332917 };
// ~1.9 km away in Fort / Nariman area
const FORT_MUMBAI = { lat: 18.9388412, lng: 72.8351194 };
// ~13 km north-east in Bandra-Kurla Complex
const BKC_MUMBAI = { lat: 19.0652813, lng: 72.8675941 };
// Bengaluru MG Road
const BENGALURU_MG_ROAD = { lat: 12.9756124, lng: 77.6066439 };

test('[GEO-01] zero external dependencies and accurate WGS-84 Haversine distance calculations', () => {
  const srcPath = path.resolve(process.cwd(), 'server/v4ShiftCheckinGeofenceGuard.ts');
  const source = fs.readFileSync(srcPath, 'utf8');
  const importMatches = source.match(/^\s*import\s+/gm) ?? [];
  assert.equal(importMatches.length, 0, 'Geofence guard must have zero external or internal imports');

  // Identical coordinates -> exact 0m
  assert.equal(
    haversineDistanceMeters(
      TAJ_PALACE_MUMBAI.lat,
      TAJ_PALACE_MUMBAI.lng,
      TAJ_PALACE_MUMBAI.lat,
      TAJ_PALACE_MUMBAI.lng,
    ),
    0,
  );

  // 1 degree of latitude on a 6,371,000m sphere = (pi/180)*6_371_000 ~= 111,194.93m
  const oneDegLat = haversineDistanceMeters(0, 77.5, 1, 77.5);
  assert.ok(
    Math.abs(oneDegLat - 111_194.9266) < 0.05,
    `Expected ~111,194.93m for 1 deg latitude, got ${oneDegLat}`,
  );

  // Antimeridian crossing: +179.999 to -179.999 at equator = 0.002 deg ~= 222.39m
  const antimeridianMeters = haversineDistanceMeters(0, 179.999, 0, -179.999);
  assert.ok(
    antimeridianMeters > 220 && antimeridianMeters < 225,
    `Antimeridian distance should be ~222.39m, got ${antimeridianMeters}`,
  );

  // Antipodal stability check (never NaN)
  const antipodalMeters = haversineDistanceMeters(18.9217, 72.8332, -18.9217, -107.1668);
  assert.ok(Number.isFinite(antipodalMeters));
  assert.ok(Math.abs(antipodalMeters - Math.PI * 6_371_000) < 1);
});

test('[GEO-02] configurable radius (50m..5000m) accepts in-bounds and fails closed outside bounds', () => {
  // Exact 50m and 5000m boundaries accepted when coordinates match
  const minBoundary = evaluateShiftCheckinGeofence({
    workerLat: TAJ_PALACE_MUMBAI.lat,
    workerLng: TAJ_PALACE_MUMBAI.lng,
    venueLat: TAJ_PALACE_MUMBAI.lat,
    venueLng: TAJ_PALACE_MUMBAI.lng,
    radiusMeters: MIN_GEOFENCE_RADIUS_METERS,
    accuracyMeters: 12,
    venueId: 'venue-taj-01',
    shiftId: 'shift-bk-101',
  });
  assert.equal(minBoundary.allowed, true);
  assert.equal(minBoundary.code, 'ALLOWED');
  assert.equal(minBoundary.distanceBucket, 'WITHIN_RADIUS');
  assert.equal(minBoundary.roundedDistanceMeters, 0);

  // ~111m gate check-in allowed at default 250m radius, rejected at 50m radius
  const defaultRadiusAllow = evaluateShiftCheckinGeofence({
    workerLat: NEARBY_GATE_MUMBAI.lat,
    workerLng: NEARBY_GATE_MUMBAI.lng,
    venueLat: TAJ_PALACE_MUMBAI.lat,
    venueLng: TAJ_PALACE_MUMBAI.lng,
    accuracyMeters: 20,
  });
  assert.equal(defaultRadiusAllow.allowed, true);
  assert.equal(defaultRadiusAllow.radiusMeters, DEFAULT_GEOFENCE_RADIUS_METERS);
  assert.equal(defaultRadiusAllow.roundedDistanceMeters, 111);

  const outsideSmallRadius = evaluateShiftCheckinGeofence({
    workerLat: NEARBY_GATE_MUMBAI.lat,
    workerLng: NEARBY_GATE_MUMBAI.lng,
    venueLat: TAJ_PALACE_MUMBAI.lat,
    venueLng: TAJ_PALACE_MUMBAI.lng,
    radiusMeters: 50,
    accuracyMeters: 15,
  });
  assert.equal(outsideSmallRadius.allowed, false);
  assert.equal(outsideSmallRadius.statusCode, 422);
  assert.equal(outsideSmallRadius.code, 'OUTSIDE_RADIUS');
  assert.equal(outsideSmallRadius.distanceBucket, 'OUTSIDE_RADIUS');
  assert.equal(outsideSmallRadius.roundedDistanceMeters, 111);

  // Max 5000m allows Fort (~1.9km), rejects BKC (~16km)
  const allowAt5000 = evaluateShiftCheckinGeofence({
    workerLat: FORT_MUMBAI.lat,
    workerLng: FORT_MUMBAI.lng,
    venueLat: TAJ_PALACE_MUMBAI.lat,
    venueLng: TAJ_PALACE_MUMBAI.lng,
    radiusMeters: MAX_GEOFENCE_RADIUS_METERS,
    accuracyMeters: 25,
  });
  assert.equal(allowAt5000.allowed, true);

  const rejectBeyond5000 = evaluateShiftCheckinGeofence({
    workerLat: BKC_MUMBAI.lat,
    workerLng: BKC_MUMBAI.lng,
    venueLat: TAJ_PALACE_MUMBAI.lat,
    venueLng: TAJ_PALACE_MUMBAI.lng,
    radiusMeters: MAX_GEOFENCE_RADIUS_METERS,
    accuracyMeters: 25,
  });
  assert.equal(rejectBeyond5000.allowed, false);
  assert.equal(rejectBeyond5000.code, 'OUTSIDE_RADIUS');
  assert.equal(rejectBeyond5000.distanceBand, 'OVER_5000M');

  // Out-of-bounds radii fail closed even when standing on venue coordinates
  for (const badRadius of [49.99, 0, -100, 5000.01, 10_000, Number.NaN, Number.POSITIVE_INFINITY]) {
    const res = evaluateShiftCheckinGeofence({
      workerLat: TAJ_PALACE_MUMBAI.lat,
      workerLng: TAJ_PALACE_MUMBAI.lng,
      venueLat: TAJ_PALACE_MUMBAI.lat,
      venueLng: TAJ_PALACE_MUMBAI.lng,
      radiusMeters: badRadius,
      accuracyMeters: 10,
    });
    assert.equal(res.allowed, false);
    assert.equal(res.statusCode, 400);
    assert.equal(res.code, 'INVALID_RADIUS');
    assert.equal(res.radiusMeters, null);
  }
});

test('[GEO-03] rejects null-island (0,0) on worker, venue, and prior check-in while allowing valid zero single-axis coords', () => {
  const workerNullIsland = evaluateShiftCheckinGeofence({
    workerLat: 0,
    workerLng: 0,
    venueLat: TAJ_PALACE_MUMBAI.lat,
    venueLng: TAJ_PALACE_MUMBAI.lng,
    accuracyMeters: 10,
  });
  assert.equal(workerNullIsland.allowed, false);
  assert.equal(workerNullIsland.statusCode, 422);
  assert.equal(workerNullIsland.code, 'NULL_ISLAND');
  assert.equal(workerNullIsland.distanceBucket, 'UNKNOWN');
  assert.equal(workerNullIsland.roundedDistanceMeters, null);

  // Near-zero GPS jitter around (0, 0) also rejected
  const jitterNullIsland = evaluateShiftCheckinGeofence({
    workerLat: 1e-8,
    workerLng: -1e-8,
    venueLat: TAJ_PALACE_MUMBAI.lat,
    venueLng: TAJ_PALACE_MUMBAI.lng,
    accuracyMeters: 10,
  });
  assert.equal(jitterNullIsland.allowed, false);
  assert.equal(jitterNullIsland.code, 'NULL_ISLAND');

  // Venue at (0, 0) also fails closed
  const venueNullIsland = evaluateShiftCheckinGeofence({
    workerLat: TAJ_PALACE_MUMBAI.lat,
    workerLng: TAJ_PALACE_MUMBAI.lng,
    venueLat: -0,
    venueLng: 0,
    accuracyMeters: 10,
  });
  assert.equal(venueNullIsland.allowed, false);
  assert.equal(venueNullIsland.code, 'NULL_ISLAND');

  // Prior check-in at (0, 0) fails closed
  const priorNullIsland = evaluateShiftCheckinGeofence({
    workerLat: TAJ_PALACE_MUMBAI.lat,
    workerLng: TAJ_PALACE_MUMBAI.lng,
    venueLat: TAJ_PALACE_MUMBAI.lat,
    venueLng: TAJ_PALACE_MUMBAI.lng,
    accuracyMeters: 10,
    checkinTimestampMs: 1_700_003_600_000,
    priorCheckin: { lat: 0, lng: 0, timestampMs: 1_700_000_000_000 },
  });
  assert.equal(priorNullIsland.allowed, false);
  assert.equal(priorNullIsland.code, 'NULL_ISLAND');

  // Single-axis zero (equator at 77.5E) is NOT Null Island and succeeds
  const equatorValid = evaluateShiftCheckinGeofence({
    workerLat: 0,
    workerLng: 77.5,
    venueLat: 0,
    venueLng: 77.5,
    accuracyMeters: 10,
  });
  assert.equal(equatorValid.allowed, true);
});

test('[GEO-04] rejects out-of-range (|lat|>90, |lng|>180), NaN, and Infinity coordinates', () => {
  const invalidPairs: Array<[number, number]> = [
    [90.0001, 72.83],
    [-90.0001, 72.83],
    [18.92, 180.0001],
    [18.92, -180.0001],
    [Number.NaN, 72.83],
    [18.92, Number.NaN],
    [Number.POSITIVE_INFINITY, 72.83],
    [18.92, Number.NEGATIVE_INFINITY],
  ];

  for (const [workerLat, workerLng] of invalidPairs) {
    const res = evaluateShiftCheckinGeofence({
      workerLat,
      workerLng,
      venueLat: TAJ_PALACE_MUMBAI.lat,
      venueLng: TAJ_PALACE_MUMBAI.lng,
      accuracyMeters: 10,
    });
    assert.equal(res.allowed, false);
    assert.equal(res.statusCode, 400);
    assert.equal(res.code, 'INVALID_COORDINATES');
    assert.equal(res.distanceBucket, 'UNKNOWN');
    assert.equal(res.roundedDistanceMeters, null);
  }

  // Exact WGS-84 poles / antimeridian bounds (90, 180) remain valid
  const poleRes = evaluateShiftCheckinGeofence({
    workerLat: 90,
    workerLng: 180,
    venueLat: 90,
    venueLng: -180,
    accuracyMeters: 15,
  });
  assert.equal(poleRes.allowed, true);
  assert.equal(poleRes.roundedDistanceMeters, 0);
});

test('[GEO-05] enforces GPS accuracy <= 150m and rejects invalid accuracy inputs', () => {
  // Exact 150m accuracy boundary is accepted
  const boundaryOk = evaluateShiftCheckinGeofence({
    workerLat: TAJ_PALACE_MUMBAI.lat,
    workerLng: TAJ_PALACE_MUMBAI.lng,
    venueLat: TAJ_PALACE_MUMBAI.lat,
    venueLng: TAJ_PALACE_MUMBAI.lng,
    accuracyMeters: MAX_ALLOWED_GPS_ACCURACY_METERS,
  });
  assert.equal(boundaryOk.allowed, true);
  assert.equal(boundaryOk.roundedAccuracyMeters, 150);

  // > 150m fails closed even inside radius
  const poorAccuracy = evaluateShiftCheckinGeofence({
    workerLat: TAJ_PALACE_MUMBAI.lat,
    workerLng: TAJ_PALACE_MUMBAI.lng,
    venueLat: TAJ_PALACE_MUMBAI.lat,
    venueLng: TAJ_PALACE_MUMBAI.lng,
    accuracyMeters: 150.01,
  });
  assert.equal(poorAccuracy.allowed, false);
  assert.equal(poorAccuracy.statusCode, 422);
  assert.equal(poorAccuracy.code, 'POOR_GPS_ACCURACY');

  // Negative / NaN / Infinity accuracy fails closed with INVALID_GPS_ACCURACY
  for (const badAcc of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
    const res = evaluateShiftCheckinGeofence({
      workerLat: TAJ_PALACE_MUMBAI.lat,
      workerLng: TAJ_PALACE_MUMBAI.lng,
      venueLat: TAJ_PALACE_MUMBAI.lat,
      venueLng: TAJ_PALACE_MUMBAI.lng,
      accuracyMeters: badAcc,
    });
    assert.equal(res.allowed, false);
    assert.equal(res.statusCode, 400);
    assert.equal(res.code, 'INVALID_GPS_ACCURACY');
  }
});

test('[GEO-06] anti-spoofing velocity guard rejects impossible teleport (> 120 km/h) and allows realistic travel', () => {
  const baseTs = 1_750_000_000_000;

  // Worker checks in at Bengaluru MG Road, then teleports to Taj Mumbai (~845 km away) in 5 minutes
  const teleportReject = evaluateShiftCheckinGeofence({
    workerLat: TAJ_PALACE_MUMBAI.lat,
    workerLng: TAJ_PALACE_MUMBAI.lng,
    venueLat: TAJ_PALACE_MUMBAI.lat,
    venueLng: TAJ_PALACE_MUMBAI.lng,
    accuracyMeters: 12,
    checkinTimestampMs: baseTs + 5 * 60_000,
    priorCheckin: {
      lat: BENGALURU_MG_ROAD.lat,
      lng: BENGALURU_MG_ROAD.lng,
      timestampMs: baseTs,
    },
  });
  assert.equal(teleportReject.allowed, false);
  assert.equal(teleportReject.statusCode, 422);
  assert.equal(teleportReject.code, 'IMPOSSIBLE_VELOCITY');
  assert.ok((teleportReject.roundedSpeedKmh ?? 0) > MAX_ALLOWED_TRAVEL_SPEED_KMH);

  // Realistic commute: ~16.3 km from BKC Mumbai to Taj Mumbai in 45 minutes (~22 km/h)
  const commuteAllow = evaluateShiftCheckinGeofence({
    workerLat: TAJ_PALACE_MUMBAI.lat,
    workerLng: TAJ_PALACE_MUMBAI.lng,
    venueLat: TAJ_PALACE_MUMBAI.lat,
    venueLng: TAJ_PALACE_MUMBAI.lng,
    accuracyMeters: 18,
    checkinTimestampMs: baseTs + 45 * 60_000,
    priorCheckin: {
      lat: BKC_MUMBAI.lat,
      lng: BKC_MUMBAI.lng,
      timestampMs: baseTs,
    },
  });
  assert.equal(commuteAllow.allowed, true);
  assert.ok((commuteAllow.roundedSpeedKmh ?? 999) <= MAX_ALLOWED_TRAVEL_SPEED_KMH);

  // Simultaneous movement in 0 ms -> impossible velocity
  const zeroDtMoved = evaluateShiftCheckinGeofence({
    workerLat: TAJ_PALACE_MUMBAI.lat,
    workerLng: TAJ_PALACE_MUMBAI.lng,
    venueLat: TAJ_PALACE_MUMBAI.lat,
    venueLng: TAJ_PALACE_MUMBAI.lng,
    accuracyMeters: 10,
    checkinTimestampMs: baseTs,
    priorCheckin: {
      lat: FORT_MUMBAI.lat,
      lng: FORT_MUMBAI.lng,
      timestampMs: baseTs,
    },
  });
  assert.equal(zeroDtMoved.allowed, false);
  assert.equal(zeroDtMoved.code, 'IMPOSSIBLE_VELOCITY');

  // Backwards or missing timestamp fails closed with INVALID_TIMESTAMP
  const backwardsTs = evaluateShiftCheckinGeofence({
    workerLat: TAJ_PALACE_MUMBAI.lat,
    workerLng: TAJ_PALACE_MUMBAI.lng,
    venueLat: TAJ_PALACE_MUMBAI.lat,
    venueLng: TAJ_PALACE_MUMBAI.lng,
    accuracyMeters: 10,
    checkinTimestampMs: baseTs - 1000,
    priorCheckin: {
      lat: FORT_MUMBAI.lat,
      lng: FORT_MUMBAI.lng,
      timestampMs: baseTs,
    },
  });
  assert.equal(backwardsTs.allowed, false);
  assert.equal(backwardsTs.statusCode, 400);
  assert.equal(backwardsTs.code, 'INVALID_TIMESTAMP');
});

test('[GEO-07] DPDP privacy invariant: NEVER echoes raw worker, prior, or venue coordinates in errors or audit summaries', () => {
  const uniqueWorkerLat = 18.9388412;
  const uniqueWorkerLng = 72.8351194;
  const uniqueVenueLat = 18.9217348;
  const uniqueVenueLng = 72.8332917;
  const uniquePriorLat = 12.9756124;
  const uniquePriorLng = 77.6066439;
  const outOfRangeLat = 95.4321987;

  const scenarios = [
    // OUTSIDE_RADIUS
    evaluateShiftCheckinGeofence({
      workerLat: uniqueWorkerLat,
      workerLng: uniqueWorkerLng,
      venueLat: uniqueVenueLat,
      venueLng: uniqueVenueLng,
      radiusMeters: 250,
      accuracyMeters: 14,
      venueId: 'hotel-taj-mumbai',
      shiftId: 'shift-evening-99',
    }),
    // POOR_GPS_ACCURACY
    evaluateShiftCheckinGeofence({
      workerLat: uniqueWorkerLat,
      workerLng: uniqueWorkerLng,
      venueLat: uniqueVenueLat,
      venueLng: uniqueVenueLng,
      accuracyMeters: 420,
    }),
    // IMPOSSIBLE_VELOCITY
    evaluateShiftCheckinGeofence({
      workerLat: uniqueWorkerLat,
      workerLng: uniqueWorkerLng,
      venueLat: uniqueVenueLat,
      venueLng: uniqueVenueLng,
      accuracyMeters: 12,
      checkinTimestampMs: 1_750_000_060_000,
      priorCheckin: {
        lat: uniquePriorLat,
        lng: uniquePriorLng,
        timestampMs: 1_750_000_000_000,
      },
    }),
    // INVALID_COORDINATES
    evaluateShiftCheckinGeofence({
      workerLat: outOfRangeLat,
      workerLng: uniqueWorkerLng,
      venueLat: uniqueVenueLat,
      venueLng: uniqueVenueLng,
      accuracyMeters: 12,
    }),
    // INVALID_RADIUS
    evaluateShiftCheckinGeofence({
      workerLat: uniqueWorkerLat,
      workerLng: uniqueWorkerLng,
      venueLat: uniqueVenueLat,
      venueLng: uniqueVenueLng,
      radiusMeters: 10,
      accuracyMeters: 12,
    }),
    // ALLOWED
    evaluateShiftCheckinGeofence({
      workerLat: uniqueVenueLat,
      workerLng: uniqueVenueLng,
      venueLat: uniqueVenueLat,
      venueLng: uniqueVenueLng,
      radiusMeters: 200,
      accuracyMeters: 10,
    }),
  ];

  const forbiddenTokens = [
    String(uniqueWorkerLat),
    String(uniqueWorkerLng),
    String(uniqueVenueLat),
    String(uniqueVenueLng),
    String(uniquePriorLat),
    String(uniquePriorLng),
    String(outOfRangeLat),
    '18.9388',
    '72.8351',
    '18.9217',
    '72.8332',
    '12.9756',
    '77.6066',
    '95.4321',
  ];

  for (const decision of scenarios) {
    const serialized = JSON.stringify(decision);
    for (const token of forbiddenTokens) {
      assert.equal(
        serialized.includes(token),
        false,
        `DPDP privacy violation: coordinate token "${token}" leaked in ${serialized}`,
      );
    }
    assert.equal('workerLat' in decision, false);
    assert.equal('workerLng' in decision, false);
    assert.equal('venueLat' in decision, false);
    assert.equal('venueLng' in decision, false);
    assert.equal('workerLat' in decision.auditSummary, false);
    assert.equal('workerLng' in decision.auditSummary, false);
  }

  // Verify OUTSIDE_RADIUS reports coarse bucket + rounded integer meters
  const outside = scenarios[0];
  assert.equal(outside.code, 'OUTSIDE_RADIUS');
  assert.equal(outside.distanceBucket, 'OUTSIDE_RADIUS');
  assert.equal(Number.isInteger(outside.roundedDistanceMeters), true);
  assert.ok(outside.reason.includes('OUTSIDE_RADIUS'));
  assert.ok(outside.reason.includes(`${outside.roundedDistanceMeters}m`));
});

test('[GEO-08] assertShiftCheckinGeofence throws coordinate-free GeofenceGuardError on rejection', () => {
  const allowed = assertShiftCheckinGeofence({
    workerLat: TAJ_PALACE_MUMBAI.lat,
    workerLng: TAJ_PALACE_MUMBAI.lng,
    venueLat: TAJ_PALACE_MUMBAI.lat,
    venueLng: TAJ_PALACE_MUMBAI.lng,
    radiusMeters: 100,
    accuracyMeters: 12,
  });
  assert.equal(allowed.allowed, true);

  assert.throws(
    () =>
      assertShiftCheckinGeofence({
        workerLat: FORT_MUMBAI.lat,
        workerLng: FORT_MUMBAI.lng,
        venueLat: TAJ_PALACE_MUMBAI.lat,
        venueLng: TAJ_PALACE_MUMBAI.lng,
        radiusMeters: 250,
        accuracyMeters: 12,
      }),
    (err: unknown) => {
      assert.ok(err instanceof GeofenceGuardError);
      assert.equal(err.code, 'OUTSIDE_RADIUS');
      assert.equal(err.statusCode, 422);
      assert.equal(err.distanceBucket, 'OUTSIDE_RADIUS');
      assert.equal(Number.isInteger(err.roundedDistanceMeters), true);
      assert.equal(err.message.includes('18.9388'), false);
      assert.equal(err.message.includes('72.8351'), false);
      assert.equal(JSON.stringify(err.auditSummary).includes('18.9388'), false);
      return true;
    },
  );
});
