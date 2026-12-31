import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

// PACK-W70: concurrency locks for assignment headcount cap (P0 3A) and
// MAX(...)+1 revision numbering (P1 3B / 3C).

const here = path.dirname(fileURLToPath(import.meta.url));
const DATABASE_URL = process.env.DATABASE_URL?.trim() ?? '';
const skipReason = DATABASE_URL ? false : 'DATABASE_URL not set (runs in CI PostgreSQL 16 job)';

function readSource(name: string): string {
  return fs.readFileSync(path.join(here, name), 'utf8');
}

// ---------------------------------------------------------------------------
// Static guards (always run, no database required)
// ---------------------------------------------------------------------------

test('[W70-STATIC-3A] POST /assignments takes an advisory lock and enforces headcount cap before INSERT', () => {
  const src = readSource('waveCApi.ts');
  const lockIdx = src.indexOf("assignment-headcount|${principal.tenantId}|${bookingId}|${targetAgencyId}");
  const capIdx = src.indexOf("status = 'ACCEPTED'\n                    ORDER BY q.updated_at DESC");
  const insertIdx = src.indexOf('INSERT INTO atithi_product_v1.worker_shift_assignments');
  assert.ok(lockIdx > 0, 'headcount advisory lock key missing');
  assert.ok(capIdx > 0, 'accepted-quote cap lookup missing');
  assert.ok(lockIdx < capIdx && capIdx < insertIdx, 'lock and cap must precede INSERT');
  assert.ok(src.includes('pg_advisory_xact_lock(hashtextextended($1, 0))'));
  assert.ok(src.includes("return { kind: 'headcount_exceeded' as const"));
  assert.ok(src.includes("'HEADCOUNT_EXCEEDED'"));
  // ADMIN must not bypass the cap: the cap query must not be gated on role !== 'ADMIN'.
  const capBlock = src.slice(lockIdx, insertIdx);
  assert.ok(!/principal\.role !== 'ADMIN'[\s\S]*headcount_exceeded/.test(capBlock));
});

test('[W70-STATIC-3B] saved-report and schedule revision numbering lock before MAX()+1', () => {
  const src = readSource('v4ReportsExportsApi.ts');
  const pairs: Array<[string, string]> = [
    ['saved-report-revision|', 'SELECT COALESCE(MAX(revision_no), 0) + 1 AS next_rev\n               FROM atithi_product_v1.saved_report_revisions'],
    ['report-schedule-revision|', 'SELECT COALESCE(MAX(revision_no), 0) + 1 AS next_rev,'],
  ];
  for (const [lockPrefix, maxSql] of pairs) {
    const lockIdx = src.indexOf(lockPrefix);
    const maxIdx = src.indexOf(maxSql);
    assert.ok(lockIdx > 0, `missing lock ${lockPrefix}`);
    assert.ok(maxIdx > lockIdx, `lock ${lockPrefix} must precede MAX()+1`);
    assert.ok(src.slice(lockIdx - 200, lockIdx).includes('pg_advisory_xact_lock(hashtextextended($1, 0))'));
  }
});

test('[W70-STATIC-3C] user preference version numbering locks before MAX()+1', () => {
  const src = readSource('v4FinalWorkerOpsApi.ts');
  const lockIdx = src.indexOf('user-preference-version|${principal.tenantId}|${targetUserId}');
  const maxIdx = src.indexOf('SELECT COALESCE(MAX(version_no), 0)::int + 1 AS next_ver');
  assert.ok(lockIdx > 0, 'preference advisory lock missing');
  assert.ok(maxIdx > lockIdx, 'lock must precede MAX()+1');
  assert.ok(src.slice(lockIdx - 200, lockIdx).includes('pg_advisory_xact_lock(hashtextextended($1, 0))'));
});

// ---------------------------------------------------------------------------
// Live PostgreSQL 16 burst tests (Promise.all)
// ---------------------------------------------------------------------------

const BURST = 30;
const TENANT = '11111111-aaaa-4bbb-8ccc-0000000000a1';
const SCHEMA = `w70_locks_${process.pid}_${Date.now()}`;

async function withPool<T>(fn: (pool: pg.Pool) => Promise<T>): Promise<T> {
  const pool = new pg.Pool({ connectionString: DATABASE_URL, max: BURST + 5 });
  try {
    return await fn(pool);
  } finally {
    await pool.end();
  }
}

async function lockedTx(
  pool: pg.Pool,
  lockKey: string,
  work: (client: pg.PoolClient) => Promise<void>
): Promise<'ok' | 'unique_violation'> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [lockKey]);
    await work(client);
    await client.query('COMMIT');
    return 'ok';
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    if ((err as { code?: string }).code === '23505') return 'unique_violation';
    throw err;
  } finally {
    client.release();
  }
}

test('[W70-PG16-3B] concurrent MAX()+1 revisions: 30 parallel writers -> 0 23505, dense 1..30', { skip: skipReason }, async () => {
  await withPool(async (pool) => {
    await pool.query(`CREATE SCHEMA ${SCHEMA}`);
    try {
      await pool.query(`CREATE TABLE ${SCHEMA}.saved_report_revisions (
        tenant_id uuid NOT NULL, report_key text NOT NULL, created_by_user_id uuid NOT NULL,
        revision_no int NOT NULL, PRIMARY KEY (tenant_id, report_key, created_by_user_id, revision_no))`);
      const user = '22222222-aaaa-4bbb-8ccc-0000000000b1';
      const key = `saved-report-revision|${TENANT}|rpt.occupancy|${user}`;
      const results = await Promise.all(
        Array.from({ length: BURST }, () =>
          lockedTx(pool, key, async (c) => {
            const seq = await c.query<{ next_rev: number }>(
              `SELECT COALESCE(MAX(revision_no), 0) + 1 AS next_rev FROM ${SCHEMA}.saved_report_revisions
                WHERE tenant_id = $1::uuid AND report_key = $2 AND created_by_user_id = $3::uuid`,
              [TENANT, 'rpt.occupancy', user]
            );
            await c.query(
              `INSERT INTO ${SCHEMA}.saved_report_revisions (tenant_id, report_key, created_by_user_id, revision_no)
               VALUES ($1::uuid, $2, $3::uuid, $4)`,
              [TENANT, 'rpt.occupancy', user, Number(seq.rows[0].next_rev)]
            );
          })
        )
      );
      assert.equal(results.filter((r) => r === 'unique_violation').length, 0, 'expected 0 23505');
      const rows = await pool.query<{ revision_no: number }>(
        `SELECT revision_no FROM ${SCHEMA}.saved_report_revisions ORDER BY revision_no`
      );
      assert.deepEqual(
        rows.rows.map((r) => r.revision_no),
        Array.from({ length: BURST }, (_, i) => i + 1)
      );
    } finally {
      await pool.query(`DROP SCHEMA ${SCHEMA} CASCADE`);
    }
  });
});

test('[W70-PG16-3C] concurrent preference versions per worker: 30 parallel writers -> 0 23505, dense 1..30', { skip: skipReason }, async () => {
  await withPool(async (pool) => {
    await pool.query(`CREATE SCHEMA ${SCHEMA}_c`);
    try {
      await pool.query(`CREATE TABLE ${SCHEMA}_c.user_preference_versions (
        tenant_id uuid NOT NULL, user_id uuid NOT NULL, version_no int NOT NULL,
        PRIMARY KEY (tenant_id, user_id, version_no))`);
      const worker = '33333333-aaaa-4bbb-8ccc-0000000000c1';
      const key = `user-preference-version|${TENANT}|${worker}`;
      const results = await Promise.all(
        Array.from({ length: BURST }, () =>
          lockedTx(pool, key, async (c) => {
            const seq = await c.query<{ next_ver: number }>(
              `SELECT COALESCE(MAX(version_no), 0)::int + 1 AS next_ver FROM ${SCHEMA}_c.user_preference_versions
                WHERE tenant_id = $1::uuid AND user_id = $2::uuid`,
              [TENANT, worker]
            );
            await c.query(
              `INSERT INTO ${SCHEMA}_c.user_preference_versions (tenant_id, user_id, version_no)
               VALUES ($1::uuid, $2::uuid, $3)`,
              [TENANT, worker, Number(seq.rows[0].next_ver)]
            );
          })
        )
      );
      assert.equal(results.filter((r) => r === 'unique_violation').length, 0, 'expected 0 23505');
      const rows = await pool.query<{ version_no: number }>(
        `SELECT version_no FROM ${SCHEMA}_c.user_preference_versions ORDER BY version_no`
      );
      assert.deepEqual(
        rows.rows.map((r) => r.version_no),
        Array.from({ length: BURST }, (_, i) => i + 1)
      );
    } finally {
      await pool.query(`DROP SCHEMA ${SCHEMA}_c CASCADE`);
    }
  });
});

test('[W70-PG16-3A] headcount cap: cap=5, 30 parallel assignments -> exactly 5 succeed, 0 over-allocation, 0 23505', { skip: skipReason }, async () => {
  await withPool(async (pool) => {
    await pool.query(`CREATE SCHEMA ${SCHEMA}_h`);
    try {
      await pool.query(`CREATE TABLE ${SCHEMA}_h.worker_shift_assignments (
        id bigserial PRIMARY KEY, tenant_id uuid NOT NULL, booking_id uuid NOT NULL,
        agency_user_id uuid NOT NULL, worker_user_id uuid NOT NULL,
        status text NOT NULL CHECK (status IN ('ACTIVE','CONFIRMED','RELEASED','CANCELLED')))`);
      const booking = '44444444-aaaa-4bbb-8ccc-0000000000d1';
      const agency = '55555555-aaaa-4bbb-8ccc-0000000000e1';
      const CAP = 5;
      const key = `assignment-headcount|${TENANT}|${booking}|${agency}`;
      const results = await Promise.all(
        Array.from({ length: BURST }, async (_, i) => {
            const client = await pool.connect();
            try {
              await client.query('BEGIN');
              await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [key]);
              const used = await client.query<{ used: number }>(
                `SELECT COUNT(*)::int AS used FROM ${SCHEMA}_h.worker_shift_assignments
                  WHERE tenant_id = $1::uuid AND booking_id = $2::uuid AND agency_user_id = $3::uuid
                    AND status IN ('ACTIVE','CONFIRMED')`,
                [TENANT, booking, agency]
              );
              if (Number(used.rows[0].used) + 1 > CAP) {
                await client.query('ROLLBACK');
                return 'exceeded' as const;
              }
              await client.query(
                `INSERT INTO ${SCHEMA}_h.worker_shift_assignments
                   (tenant_id, booking_id, agency_user_id, worker_user_id, status)
                 VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'ACTIVE')`,
                [TENANT, booking, agency, `66666666-aaaa-4bbb-8ccc-${String(i).padStart(12, '0')}`]
              );
              await client.query('COMMIT');
              return 'ok' as const;
            } catch (err) {
              await client.query('ROLLBACK').catch(() => undefined);
              if ((err as { code?: string }).code === '23505') return 'unique_violation' as const;
              throw err;
            } finally {
              client.release();
            }
        })
      );
      assert.equal(results.filter((r) => r === 'unique_violation').length, 0, 'expected 0 23505');
      assert.equal(results.filter((r) => r === 'ok').length, CAP, 'exactly cap rows admitted');
      assert.equal(results.filter((r) => r === 'exceeded').length, BURST - CAP);
      const total = await pool.query<{ n: number }>(
        `SELECT COUNT(*)::int AS n FROM ${SCHEMA}_h.worker_shift_assignments WHERE status IN ('ACTIVE','CONFIRMED')`
      );
      assert.ok(Number(total.rows[0].n) <= CAP, 'over-allocation detected');
    } finally {
      await pool.query(`DROP SCHEMA ${SCHEMA}_h CASCADE`);
    }
  });
});
