import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import pg from 'pg';
import { Batch2Error } from './waveCBatch2Api.ts';
import {
  checkVenueZoneGeometry,
  createVenueZone,
  listVenueZones,
  updateVenueZone,
  validateVenueZonePayload,
} from './stubGapPackBApi.ts';
import { withTenantTx } from './db.ts';
import { createIsolatedPg16Pool, seedIsolatedCore15Tenants } from '../e2e/fixtures/core15.pg16.ts';

const P = 'atithi_product_v1.';
const PROPERTY = '44444444-4444-4444-8444-444444444444';
const SQUARE = [[[83.3, 17.7], [83.31, 17.7], [83.31, 17.71], [83.3, 17.71], [83.3, 17.7]]];
const SHIFTED = [[[83.305, 17.705], [83.315, 17.705], [83.315, 17.715], [83.305, 17.715], [83.305, 17.705]]];
const FAR = [[[83.5, 17.9], [83.51, 17.9], [83.51, 17.91], [83.5, 17.91], [83.5, 17.9]]];

function geometry(over: Record<string, unknown> = {}) {
  return {
    floorId: 'GROUND',
    zoneType: 'BANQUET_HALL',
    capacity: { minStaff: 2, maxStaff: 20, maxGuests: 200 },
    polygon: { type: 'Polygon', coordinates: SQUARE },
    ...over,
  };
}
function sibling(code: string, coords: unknown, floorId = 'GROUND') {
  return {
    zoneCode: code,
    zoneName: 'Sibling ' + code,
    isActive: true,
    radiusMeters: 200,
    geometry: { floorId, zoneType: 'BANQUET_HALL', capacity: { minStaff: 2, maxStaff: 20 }, polygon: { type: 'Polygon', coordinates: coords } } as any,
  };
}
function check(geo: unknown, siblings: any[] = [], code = 'BANQ-01') {
  return checkVenueZoneGeometry({
    propertyId: PROPERTY, geometry: geo, zoneCode: code, zoneName: 'Main Banquet', isActive: true, radiusMeters: 200, siblings,
  });
}
function expectBatch2(fn: () => unknown, status: number, code: string, violation?: string) {
  try {
    fn();
  } catch (e) {
    assert.ok(e instanceof Batch2Error, 'expected Batch2Error, got ' + String(e));
    assert.equal(e.status, status);
    assert.equal(e.code, code);
    if (violation) assert.ok(e.violations?.some((v) => v.code === violation), JSON.stringify(e.violations));
    return;
  }
  assert.fail('expected ' + code);
}

// ---------------------------------------------------------------------------
// Pure R-tests (no database)
// ---------------------------------------------------------------------------

test('R1 legacy write without geometry: nothing to validate, stores no geometry', () => {
  assert.equal(check(undefined), null);
  const v = validateVenueZonePayload(
    { venueLabel: 'Main Hall', zoneCode: 'BANQ-01', radiusMeters: 200, capacity: 50, checkInRule: 'QR_ONLY' },
    'create',
  );
  assert.equal(v.zoneCode, 'BANQ-01');
  assert.equal('geometry' in v, false);
});

test('R2 bowtie polygon is refused with 422 GEOMETRY_INVALID and SELF_INTERSECTING_POLYGON', () => {
  const bowtie = [[[83.3, 17.7], [83.31, 17.71], [83.31, 17.7], [83.3, 17.71], [83.3, 17.7]]];
  expectBatch2(() => check(geometry({ polygon: { type: 'Polygon', coordinates: bowtie } })), 422, 'GEOMETRY_INVALID', 'SELF_INTERSECTING_POLYGON');
});

test('R3 unclosed ring and out-of-bounds coordinates are refused with structured violations', () => {
  const open = [[[83.3, 17.7], [83.31, 17.7], [83.31, 17.71], [83.3, 17.71]]];
  expectBatch2(() => check(geometry({ polygon: { type: 'Polygon', coordinates: open } })), 422, 'GEOMETRY_INVALID', 'UNCLOSED_POLYGON_RING');
  const far = [[[10.0, 50.0], [10.01, 50.0], [10.01, 50.01], [10.0, 50.01], [10.0, 50.0]]];
  expectBatch2(() => check(geometry({ polygon: { type: 'Polygon', coordinates: far } })), 422, 'GEOMETRY_INVALID', 'COORDINATE_OUT_OF_BOUNDS');
});

test('R4 inverted capacity bounds are refused (minStaff above maxStaff)', () => {
  expectBatch2(() => check(geometry({ capacity: { minStaff: 30, maxStaff: 5 } })), 422, 'GEOMETRY_INVALID', 'INVALID_CAPACITY_BOUNDS');
});

test('R5 a VALID polygon is accepted and returned in canonical form (the 501 storage gap is closed)', () => {
  const g = geometry();
  const out = check(g);
  assert.deepEqual(out, { floorId: 'GROUND', zoneType: 'BANQUET_HALL', capacity: g.capacity, polygon: g.polygon });
});

test('R6 malformed geometry shape is refused with 422 INVALID_GEOMETRY before the validator runs', () => {
  expectBatch2(() => check([]), 422, 'INVALID_GEOMETRY');
  expectBatch2(() => check('polygon'), 422, 'INVALID_GEOMETRY');
  expectBatch2(() => check(geometry({ extra: 1 })), 422, 'INVALID_GEOMETRY');
  const missing = geometry();
  delete (missing as Record<string, unknown>).polygon;
  expectBatch2(() => check(missing), 422, 'INVALID_GEOMETRY');
  expectBatch2(() => check(geometry({ capacity: 'many' })), 422, 'INVALID_GEOMETRY');
  expectBatch2(() => check(geometry({ polygon: null })), 422, 'INVALID_GEOMETRY');
});

test('R7 the raw-GPS guard still rejects worker-location keys, and geometry is an allowed key', () => {
  assert.throws(
    () => validateVenueZonePayload({ venueLabel: 'Hall', zoneCode: 'BANQ-01', radiusMeters: 200, capacity: 5, checkInRule: 'QR_ONLY', workerLat: 17.7 }, 'create'),
    (e: unknown) => e instanceof Batch2Error && e.code === 'RAW_GPS_FORBIDDEN',
  );
  assert.doesNotThrow(() =>
    validateVenueZonePayload({ venueLabel: 'Hall', zoneCode: 'BANQ-01', radiusMeters: 200, capacity: 5, checkInRule: 'QR_ONLY', geometry: geometry() }, 'create'),
  );
});

test('R8 a sibling with the same zone code is refused as DUPLICATE_ZONE_ID (not silently dropped)', () => {
  expectBatch2(() => check(geometry({ polygon: { type: 'Polygon', coordinates: FAR } }), [sibling('BANQ-01', SQUARE)]), 422, 'GEOMETRY_INVALID', 'DUPLICATE_ZONE_ID');
});

test('R9 a zone overlapping a sibling zone on the same floor is refused as OVERLAPPING_ZONE_GEOMETRY', () => {
  expectBatch2(() => check(geometry({ polygon: { type: 'Polygon', coordinates: SHIFTED } }), [sibling('LAWN-01', SQUARE)], 'BANQ-02'), 422, 'GEOMETRY_INVALID', 'OVERLAPPING_ZONE_GEOMETRY');
});

test('R10 a zone overlapping a sibling on a DIFFERENT floor is allowed (floors are validated separately)', () => {
  const out = check(geometry({ polygon: { type: 'Polygon', coordinates: SHIFTED } }), [sibling('LAWN-01', SQUARE, 'FIRST')], 'BANQ-02');
  assert.ok(out);
});

test('R11 a zone with no geometry never fabricates a polygon from radius, capacity, or gate fields', () => {
  assert.equal(check(undefined, [sibling('LAWN-01', SQUARE)]), null);
});

// ---------------------------------------------------------------------------
// Live PG16 tests. Skipped without DATABASE_URL (CI app step); the double-apply test also needs
// MIGRATION_DATABASE_URL (owner). Both are run explicitly in the turn-7 PG16 verification.
// ---------------------------------------------------------------------------

const HAS_DB = Boolean((process.env.DATABASE_URL ?? '').trim());
const HAS_OWNER = Boolean((process.env.MIGRATION_DATABASE_URL ?? '').trim());
const SKIP_DB = HAS_DB ? false : 'DATABASE_URL not set';
const SKIP_OWNER = HAS_OWNER ? false : 'MIGRATION_DATABASE_URL not set (owner-only migration proof)';
const MIGRATION_SQL = fs.readFileSync(path.join(process.cwd(), 'db/migrations/034b_venue_zone_geometry.sql'), 'utf8');
const rnd = () => Math.random().toString(16).slice(2, 8).toUpperCase();
// Disjoint areas per live test (the fixture venue is shared across L2-L8). Each square is 0.01 deg wide.
const square = (dx: number) => [[[83.3 + dx, 17.7], [83.31 + dx, 17.7], [83.31 + dx, 17.71], [83.3 + dx, 17.71], [83.3 + dx, 17.7]]];
const overlapping = (dx: number) => [[[83.305 + dx, 17.705], [83.315 + dx, 17.705], [83.315 + dx, 17.715], [83.305 + dx, 17.715], [83.305 + dx, 17.705]]];

test('L1 034b double-apply is idempotent and adds the nullable jsonb column + CHECK (owner, live PG16)', { skip: SKIP_OWNER }, async () => {
  const owner = new pg.Client({ connectionString: process.env.MIGRATION_DATABASE_URL });
  await owner.connect();
  try {
    await owner.query(MIGRATION_SQL);
    await owner.query(MIGRATION_SQL);
    const col = await owner.query(`SELECT data_type, is_nullable FROM information_schema.columns
      WHERE table_schema='atithi_product_v1' AND table_name='venue_geofence_configs' AND column_name='geometry_geojson'`);
    assert.deepEqual(col.rows, [{ data_type: 'jsonb', is_nullable: 'YES' }]);
    const chk = await owner.query(`SELECT count(*)::int AS n FROM pg_constraint
      WHERE conname='chk_venue_geometry_geojson_object' AND conrelid='atithi_product_v1.venue_geofence_configs'::regclass`);
    assert.equal(chk.rows[0].n, 1, 'CHECK must exist exactly once after double-apply');
  } finally {
    await owner.end();
  }
});

test('L2-L7 venue geometry persists, reads back, refuses invalid polygons, keeps legacy rows NULL (live PG16)', { skip: SKIP_DB }, async (t) => {
  const pool = createIsolatedPg16Pool();
  try {
    const fixture = await seedIsolatedCore15Tenants(pool);
    const a = fixture.tenantA;
    const actor = a.buyer.userId;
    const run = (fn: (db: any) => Promise<any>): Promise<any> =>
      withTenantTx(pool, { tenantId: a.tenantId, role: 'app_runtime' }, async (db) => fn(db));

    await t.test('L2 valid polygon persists and reads back with the same structure', async () => {
      const code = 'GEO' + rnd();
      const g = geometry({ polygon: { type: 'Polygon', coordinates: SQUARE } });
      const created = await run((db) => createVenueZone(db, actor, a.tenantId, {
        venueLabel: 'Geo hall', zoneCode: code, radiusMeters: 200, capacity: 50, checkInRule: 'QR_ONLY', geometry: g,
      }));
      assert.deepEqual(created.geometry, g);
      const raw = await run(async (db) => (await db.query(`SELECT geometry_geojson FROM ${P}venue_geofence_configs WHERE id=$1`, [created.id])).rows[0].geometry_geojson);
      assert.deepEqual(raw, g, 'stored jsonb must equal the validated geometry');
      const page = await run((db) => listVenueZones(db, actor, {}));
      assert.deepEqual(page.items.find((z: any) => z.id === created.id)?.geometry, g);
    });

    await t.test('L3 invalid polygon (bowtie) is refused 422 and nothing is inserted', async () => {
      const code = 'BOW' + rnd();
      const bowtie = [[[83.3, 17.7], [83.31, 17.71], [83.31, 17.7], [83.3, 17.71], [83.3, 17.7]]];
      await assert.rejects(
        run((db) => createVenueZone(db, actor, a.tenantId, {
          venueLabel: 'Bow', zoneCode: code, radiusMeters: 200, capacity: 50, checkInRule: 'QR_ONLY',
          geometry: geometry({ polygon: { type: 'Polygon', coordinates: bowtie } }),
        })),
        (e: unknown) => e instanceof Batch2Error && e.status === 422 && e.code === 'GEOMETRY_INVALID'
          && (e.violations ?? []).some((v) => v.code === 'SELF_INTERSECTING_POLYGON'),
      );
      const n = await run(async (db) => (await db.query(`SELECT count(*)::int AS n FROM ${P}venue_geofence_configs WHERE zone_code=$1`, [code])).rows[0].n);
      assert.equal(n, 0);
    });

    await t.test('L4 legacy write without geometry stores NULL and is never fabricated', async () => {
      const code = 'LEG' + rnd();
      const created = await run((db) => createVenueZone(db, actor, a.tenantId, {
        venueLabel: 'Legacy', zoneCode: code, radiusMeters: 150, capacity: 40, checkInRule: 'QR_ONLY',
      }));
      assert.equal(created.geometry, null);
      const raw = await run(async (db) => (await db.query(`SELECT geometry_geojson IS NULL AS isnull FROM ${P}venue_geofence_configs WHERE id=$1`, [created.id])).rows[0].isnull);
      assert.equal(raw, true);
    });

    await t.test('L5 overlapping zone on the same venue is refused against the persisted sibling', async () => {
      const first = 'OVA' + rnd();
      await run((db) => createVenueZone(db, actor, a.tenantId, {
        venueLabel: 'Zone A', zoneCode: first, radiusMeters: 200, capacity: 50, checkInRule: 'QR_ONLY', geometry: geometry({ polygon: { type: 'Polygon', coordinates: square(0.1) } }),
      }));
      await assert.rejects(
        run((db) => createVenueZone(db, actor, a.tenantId, {
          venueLabel: 'Zone B', zoneCode: 'OVB' + rnd(), radiusMeters: 200, capacity: 50, checkInRule: 'QR_ONLY', geometry: geometry({ polygon: { type: 'Polygon', coordinates: overlapping(0.1) } }),
        })),
        (e: unknown) => e instanceof Batch2Error && e.code === 'GEOMETRY_INVALID' && (e.violations ?? []).some((v) => v.code === 'OVERLAPPING_ZONE_GEOMETRY'),
      );
    });

    await t.test('L6 PATCH without geometry keeps stored geometry; PATCH with geometry replaces it', async () => {
      const code = 'UPD' + rnd();
      const g1 = geometry({ polygon: { type: 'Polygon', coordinates: FAR } });
      const created = await run((db) => createVenueZone(db, actor, a.tenantId, {
        venueLabel: 'Upd', zoneCode: code, radiusMeters: 200, capacity: 50, checkInRule: 'QR_ONLY', geometry: g1,
      }));
      const patched = await run((db) => updateVenueZone(db, actor, a.tenantId, created.id, created.version, { capacity: 60 }));
      assert.deepEqual(patched.geometry, g1, 'geometry must survive an unrelated PATCH');
      const g2 = geometry({ polygon: { type: 'Polygon', coordinates: [[[83.6, 17.9], [83.61, 17.9], [83.61, 17.91], [83.6, 17.91], [83.6, 17.9]]] } });
      const replaced = await run((db) => updateVenueZone(db, actor, a.tenantId, created.id, patched.version, { geometry: g2 }));
      assert.deepEqual(replaced.geometry, g2);
      assert.equal(replaced.version, patched.version + 1);
    });

    await t.test('L8 overlapping create while another transaction is open on the same venue is refused (advisory lock)', async () => {
      // Interleave deliberately: tx1 inserts, signals, and keeps its transaction open. tx2 then runs
      // its sibling read. Without the lock, tx2 cannot see tx1's uncommitted row and both persist.
      const payload = (code: string, coords: unknown) => ({
        venueLabel: 'Race ' + code, zoneCode: code, radiusMeters: 200, capacity: 50, checkInRule: 'QR_ONLY',
        geometry: geometry({ polygon: { type: 'Polygon', coordinates: coords } }),
      });
      let signal!: () => void;
      const started = new Promise<void>((resolve) => { signal = resolve; });
      const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
      const tx1 = withTenantTx(pool, { tenantId: a.tenantId, role: 'app_runtime' }, async (db) => {
        try {
          return await createVenueZone(db, actor, a.tenantId, payload('RCA' + rnd(), square(0.2)));
        } finally {
          signal();
          await sleep(500);
        }
      }).then((value) => ({ ok: true as const, value }), (reason) => ({ ok: false as const, reason }));
      await started;
      const tx2 = run((db) => createVenueZone(db, actor, a.tenantId, payload('RCB' + rnd(), overlapping(0.2))))
        .then((value) => ({ ok: true as const, value }), (reason) => ({ ok: false as const, reason }));
      const [r1, r2] = await Promise.all([tx1, tx2]);
      const successes = [r1, r2].filter((r) => r.ok).length;
      assert.equal(successes, 1, 'overlapping zones in one venue must not both persist');
      const refused = r1.ok ? r2 : r1;
      assert.equal(refused.ok, false);
      assert.equal((refused as { reason: Batch2Error }).reason.code, 'GEOMETRY_INVALID');
    });

    await t.test('L7 database CHECK refuses non-object geometry even if the app layer were bypassed', async () => {
      const code = 'CHK' + rnd();
      const created = await run((db) => createVenueZone(db, actor, a.tenantId, {
        venueLabel: 'Chk', zoneCode: code, radiusMeters: 200, capacity: 50, checkInRule: 'QR_ONLY',
      }));
      const code23514 = await run(async (db) => {
        await db.query('SAVEPOINT chk_probe');
        try {
          await db.query(`UPDATE ${P}venue_geofence_configs SET geometry_geojson='[]'::jsonb WHERE id=$1`, [created.id]);
          return 'NO_ERROR';
        } catch (err) {
          await db.query('ROLLBACK TO SAVEPOINT chk_probe');
          return (err as { code?: string }).code;
        }
      });
      assert.equal(code23514, '23514');
    });
  } finally {
    await pool.end();
  }
});
