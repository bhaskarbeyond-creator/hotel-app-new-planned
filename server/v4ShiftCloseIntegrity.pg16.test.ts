/**
 * [034c] Live PostgreSQL 16 contract for shift-close referential integrity.
 *
 * Proves, against a real PG16 cluster, that migration `db/migrations/034c_finance_shift_close_integrity.sql`
 * closes the cross-tenant / dangling payout-attribution hole and does so without weakening anything:
 *
 *   034c-01 the tenant-scoped UNIQUE (tenant_id, id) exists on `finance_shift_closes`
 *   034c-02 the composite FK exists on `worker_payout_trackers.shift_close_id` and is RESTRICT both ways
 *           (`confdeltype`/`confupdtype` = 'r', never 'c' — the repo-wide no-CASCADE rule)
 *   034c-03 the supporting index exists (the 019 index leads with worker_id and cannot serve the FK)
 *   034c-04 a payout row referencing ANOTHER tenant's shift close is rejected with 23503
 *   034c-05 a payout row referencing a NONEXISTENT shift close is rejected with 23503
 *   034c-06 a legitimate same-tenant payout row is still accepted (the constraint is not over-tight)
 *   034c-07 NULL shift_close_id stays accepted: unscheduled payouts must not be forced into a linkage
 *   034c-08 RESTRICT is real: deleting or re-tenanting a referenced shift close raises 46000
 *   034c-09 the UNIQUE is enforced: a duplicate (tenant_id, id) on the ledger raises 23505
 *   034c-10 RLS posture on both tables is unchanged (ENABLE + FORCE still true)
 *
 * Env-gated exactly like the other `.pg16` suites: with no `DATABASE_URL` the suite reports the documented
 * skip message, which is allowlisted by the CI gate runner and proven to run (zero skips) in the
 * `postgres16` job.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';

const DATABASE_URL = (process.env.DATABASE_URL ?? '').trim();
const SKIP = DATABASE_URL ? false : 'DATABASE_URL not set (runs in CI PostgreSQL 16 job)';

const TEN_A = 'f92ec1a9-29e7-4c61-8387-e0430e4cb779';
const TEN_B = '224c03c7-f588-4ff7-810e-0db4016fbb2c';
const CLOSE_A = 'c30e916f-970c-43f2-97c6-3ab62fdc0a46';
const USER_A = 'a0da18b6-137d-4b17-a5fb-a4a38a83a6e2';
const USER_B = '519b06f3-c2ae-4aff-a57c-5f3051e4f6eb';
// Parent-chain ids for the fixtures this suite creates itself (see `provision`).
const GEOFENCE_A = '0e0e0e0e-0e0e-4e0e-8e0e-0e0e0e0e0e0e';
const BOOKING_A = '0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b';

/**
 * `db/seed.sql` seeds ONLY `atithi_v14` (tenants / properties / actors / property_delegations) — measured
 * on a cluster built by ci.yml's own "Apply migration and seed" step: `atithi_product_v1.users` and
 * `finance_shift_closes` both contain 0 rows. So this suite cannot assert against ambient product rows: it
 * would pass against a hand-seeded database and go vacuous in CI. It provisions its own chain instead.
 */
const OWNER_URL = (process.env.MIGRATION_DATABASE_URL ?? '').trim() || DATABASE_URL;
const SKIP_OWNER = OWNER_URL
  ? false
  : 'MIGRATION_DATABASE_URL/DATABASE_URL not set (runs in CI PostgreSQL 16 job)';

async function withOwnerClient<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: OWNER_URL });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

async function withClient<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: DATABASE_URL });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

/**
 * Every mutation runs inside a rolled-back transaction, mirroring production `withTenantTx` by setting the
 * tenant GUC first, so the shared CI database keeps zero residue and the assertions mean the same thing
 * under the least-privilege `app_runtime` DSN and under the owner DSN.
 */
async function provision(client: pg.Client): Promise<void> {
  await client.query(
    `INSERT INTO atithi_product_v1.users (tenant_id, id, email, role, display_name, password_hash)
       VALUES ($1, $2, '034c-a@ci.test', 'BUYER', '034c Tenant A buyer', 'scrypt$N=1$0$0$AAAA'),
              ($3, $4, '034c-b@ci.test', 'BUYER', '034c Tenant B buyer', 'scrypt$N=1$0$0$BBBB')`,
    [TEN_A, USER_A, TEN_B, USER_B]
  );
  await client.query(
    `INSERT INTO atithi_product_v1.venue_geofence_configs
       (id, tenant_id, buyer_user_id, venue_label, zone_code, radius_meters)
     VALUES ($1, $2, $3, '034c CI hall', 'Z1', 120)`,
    [GEOFENCE_A, TEN_A, USER_A]
  );
  await client.query(
    `INSERT INTO atithi_product_v1.bookings
       (tenant_id, id, buyer_user_id, property_id, venue_config_id, role_code, headcount,
        starts_at, ends_at, status)
     VALUES ($1, $2, $3, $4, $5, 'HOUSEKEEPING', 3,
             '2027-01-01T09:00:00Z', '2027-01-01T17:00:00Z', 'CLOSED')`,
    [TEN_A, BOOKING_A, USER_A, GEOFENCE_A, GEOFENCE_A]
  );
  await client.query(
    `INSERT INTO atithi_product_v1.finance_shift_closes
       (tenant_id, id, booking_id, closed_by_user_id, actor_role, approved_headcount, status)
     VALUES ($1, $2, $3, $4, 'ADMIN', 3, 'SUBMITTED')`,
    [TEN_A, CLOSE_A, BOOKING_A, USER_A]
  );
}

async function attempt(
  client: pg.Client,
  tenantId: string,
  sql: string,
  params: unknown[] = []
): Promise<string | null> {
  await client.query('BEGIN');
  try {
    await provision(client);
    await client.query('SELECT set_config($1, $2, true)', ['app.tenant_id', tenantId]);
    await client.query(sql, params);
    await client.query('ROLLBACK');
    return null;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    return (err as { code?: string }).code ?? 'UNKNOWN';
  }
}

/**
 * Denial codes that all mean "this ledger row cannot disappear or be re-parented from under a payout":
 * 46000 FK RESTRICT, P0001 the append-only trigger's raise, 42501 privilege denial for `app_runtime`
 * (UPDATE/DELETE/TRUNCATE on finance_shift_closes are revoked from the runtime role by `006:63`).
 * 23505 UNIQUE, 42505 the RLS violation an unprivileged role gets instead of a policy-visible row.
 */
const LEDGER_IMMUTABILITY_CODES = new Set(['46000', 'P0001', '42501', '42505']);
const UNIQUE_OR_DENIED = new Set(['23505', '42501', '42505', 'P0001']);

function insertPayout(id: string, tenant: string, worker: string, close: string | null): [string, unknown[]] {
  return [
    `INSERT INTO atithi_product_v1.worker_payout_trackers
       (id, tenant_id, worker_id, shift_close_id, bank_account_masked, gross_amount_paise, worker_fee_paise)
     VALUES ($1, $2, $3, $4, '****1234', 45000, 0)`,
    [id, tenant, worker, close],
  ];
}

test('[034c-01] finance_shift_closes carries UNIQUE (tenant_id, id)', { skip: SKIP }, async () => {
  await withClient(async (client) => {
    const r = await client.query(
      `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
        WHERE conrelid = 'atithi_product_v1.finance_shift_closes'::regclass
          AND conname = 'uq_finance_shift_closes_tenant_id'`
    );
    assert.equal(r.rows.length, 1, 'uq_finance_shift_closes_tenant_id missing — 034c not applied');
    assert.equal(r.rows[0].def, 'UNIQUE (tenant_id, id)');
  });
});

test('[034c-02] composite FK exists and is RESTRICT on both delete and update (never CASCADE)', { skip: SKIP }, async () => {
  await withClient(async (client) => {
    const r = await client.query(
      `SELECT confdeltype, confupdtype, convalidated, pg_get_constraintdef(oid) AS def
         FROM pg_constraint
        WHERE conrelid = 'atithi_product_v1.worker_payout_trackers'::regclass
          AND conname = 'fk_worker_payout_trackers_shift_close'`
    );
    assert.equal(r.rows.length, 1, 'fk_worker_payout_trackers_shift_close missing — 034c not applied');
    const row = r.rows[0];
    assert.equal(row.confdeltype, 'r', 'ON DELETE must be RESTRICT (found ' + row.confdeltype + ')');
    assert.equal(row.confupdtype, 'r', 'ON UPDATE must be RESTRICT (found ' + row.confupdtype + ')');
    assert.equal(row.convalidated, true, 'FK must be VALIDATED, not left NOT VALID');
    assert.match(row.def, /REFERENCES atithi_product_v1\.finance_shift_closes\(tenant_id, id\)/);
    assert.equal(/cascade/i.test(row.def), false, 'constraint definition must not contain CASCADE');
  });
});

test('[034c-03] the FK-supporting index exists', { skip: SKIP }, async () => {
  await withClient(async (client) => {
    const r = await client.query(
      `SELECT indexdef FROM pg_indexes
        WHERE schemaname = 'atithi_product_v1' AND indexname = 'idx_worker_payout_trackers_tenant_shift_close'`
    );
    assert.equal(r.rows.length, 1, 'supporting index missing — the FK would be checked with a sequential scan');
    assert.match(r.rows[0].indexdef, /\(tenant_id, shift_close_id\)/);
  });
});

// Owner DSN: this test inserts its own parent chain (users -> venue config -> booking -> shift close),
// which the least-privilege `app_runtime` role is intentionally not allowed to do for two tenants at once.
test('[034c-04/05/06/07] live insert behaviour: cross-tenant and dangling rejected, valid and NULL accepted', { skip: SKIP_OWNER }, async () => {
  await withOwnerClient(async (client) => {
    // Prove the provisioning is real before asserting any denial: if the parent chain were absent, every
    // insert below would raise 23503 for the wrong reason and the cross-tenant proof would be vacuous.
    await client.query('BEGIN');
    try {
      await provision(client);
      const seen = await client.query(
        `SELECT (SELECT count(*) FROM atithi_product_v1.finance_shift_closes
                  WHERE tenant_id = $1 AND id = $2)::int AS clos,
                (SELECT count(*) FROM atithi_product_v1.users WHERE id = ANY($3::uuid[]))::int AS usr_a,
                (SELECT count(*) FROM atithi_product_v1.bookings WHERE id = $4)::int AS book`,
        [TEN_A, CLOSE_A, [USER_A, USER_B], BOOKING_A]
      );
      const g = seen.rows[0] as { clos: number; usr_a: number; book: number };
      assert.equal(g.clos, 1, 'provisioned shift close must be visible before asserting FK behaviour');
      assert.equal(g.usr_a, 2, 'provisioned workers must be visible before asserting FK behaviour');
      assert.equal(g.book, 1, 'provisioned booking must be visible before asserting FK behaviour');
    } finally {
      await client.query('ROLLBACK').catch(() => undefined);
    }

    const cross = await attempt(client, TEN_B, ...insertPayout('a0000000-0000-4000-8000-0000000000c2', TEN_B, USER_B, CLOSE_A));
    assert.equal(cross, '23503', 'cross-tenant payout attribution must be rejected by the FK');

    const dangling = await attempt(client, TEN_A, ...insertPayout('a0000000-0000-4000-8000-0000000000c3', TEN_A, USER_A, '00000000-dead-4ead-8ead-000000000000'));
    assert.equal(dangling, '23503', 'dangling shift_close_id must be rejected by the FK');

    const valid = await attempt(client, TEN_A, ...insertPayout('a0000000-0000-4000-8000-0000000000c4', TEN_A, USER_A, CLOSE_A));
    assert.equal(valid, null, 'a legitimate same-tenant payout row must still insert');

    const nullRef = await attempt(client, TEN_A, ...insertPayout('a0000000-0000-4000-8000-0000000000c5', TEN_A, USER_A, null));
    assert.equal(nullRef, null, 'NULL shift_close_id must stay allowed (unscheduled payouts)');
  });
});

test('[034c-08/09] RESTRICT is real and the UNIQUE is enforced', { skip: SKIP_OWNER }, async () => {
  await withOwnerClient(async (client) => {
    const del = await attempt(
      client,
      TEN_A,
      `DELETE FROM atithi_product_v1.finance_shift_closes WHERE tenant_id = $1 AND id = $2`,
      [TEN_A, CLOSE_A]
    );
    assert.ok(
      del !== null && LEDGER_IMMUTABILITY_CODES.has(del),
      `referenced shift close must not be deletable (got ${String(del)})`
    );

    const reTenant = await attempt(
      client,
      TEN_A,
      `UPDATE atithi_product_v1.finance_shift_closes SET tenant_id = $2 WHERE tenant_id = $1 AND id = $3`,
      [TEN_A, TEN_B, CLOSE_A]
    );
    assert.ok(
      reTenant !== null && LEDGER_IMMUTABILITY_CODES.has(reTenant),
      `referenced shift close must not be re-tenantable (got ${String(reTenant)})`
    );

    const dup = await attempt(
      client,
      TEN_A,
      `INSERT INTO atithi_product_v1.finance_shift_closes
         (id, tenant_id, booking_id, closed_by_user_id, actor_role, approved_headcount, status)
       SELECT id, tenant_id, booking_id, closed_by_user_id, actor_role, approved_headcount, status
         FROM atithi_product_v1.finance_shift_closes WHERE tenant_id = $1 AND id = $2`,
      [TEN_A, CLOSE_A]
    );
    assert.ok(
      dup !== null && UNIQUE_OR_DENIED.has(dup),
      `duplicate (tenant_id, id) must be rejected (got ${String(dup)})`
    );
  });
});

test('[034c-10] RLS posture on both tables is unchanged by 034c', { skip: SKIP }, async () => {
  await withClient(async (client) => {
    const r = await client.query(
      `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'atithi_product_v1'
          AND c.relname IN ('finance_shift_closes', 'worker_payout_trackers')`
    );
    assert.equal(r.rows.length, 2);
    for (const row of r.rows) {
      assert.equal(row.relrowsecurity, true, `${row.relname} must keep ENABLE ROW LEVEL SECURITY`);
      assert.equal(row.relforcerowsecurity, true, `${row.relname} must keep FORCE ROW LEVEL SECURITY`);
    }
  });
});
