/**
 * Stub-gap pack A — live PG16 verification (SLA timers schema, scheduled-export runner, webhook dispatch).
 *
 * Gate: DATABASE_URL (app_runtime pool). MIGRATION_DATABASE_URL (owner) seeds fixtures and re-applies 033u.
 * Skipped when DATABASE_URL is unset, so offline `npm test` stays hermetic.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createPgPool, withTenantTx } from './db';
import { buildBookingsCsv, sha256Hex } from './stubGapPackA';
import { dispatchWebhookCycle, runExportJobs } from './stubGapPackAApi';

const APP_URL = process.env.DATABASE_URL?.trim() || '';
const OWNER_URL = process.env.MIGRATION_DATABASE_URL?.trim() || APP_URL;
const HAS_DATABASE_URL = Boolean(APP_URL);
const SKIP = !HAS_DATABASE_URL ? 'DATABASE_URL not set' : false;
const MIG = path.resolve(process.cwd(), 'db', 'migrations', '033u_stub_gap_pack_a.sql');
const SIGNING_SECRET = 'whsec_pg16_stubgap_secret_0123456789abcdef';
const NOW = Date.parse('2026-12-31T06:00:00.000Z');

interface Fixture {
  tenantA: string;
  tenantB: string;
  adminA: string;
  buyerA: string;
  adminB: string;
  bookingA: string;
  endpointA: string;
  deliveryOk: string;
  deliveryFail: string;
  deliveryDeadSoon: string;
  exportJob: string;
}

const uuid = () => crypto.randomUUID();
const hash = (s: string) => sha256Hex(s);

async function seed(owner: ReturnType<typeof createPgPool>): Promise<Fixture> {
  const f: Fixture = {
    tenantA: uuid(),
    tenantB: uuid(),
    adminA: uuid(),
    buyerA: uuid(),
    adminB: uuid(),
    bookingA: uuid(),
    endpointA: uuid(),
    deliveryOk: uuid(),
    deliveryFail: uuid(),
    deliveryDeadSoon: uuid(),
    exportJob: uuid(),
  };
  const pw = 'scrypt$pg16$stubgap';
  const deliveryRow = (id: string, marker: 'ok' | 'no', maxAttempts: number) =>
    owner.query(
      `INSERT INTO atithi_product_v1.webhook_deliveries
         (tenant_id, id, endpoint_id, event_type, envelope_json, body_sha256, max_attempts,
          next_attempt_at, idempotency_key, request_sha256, created_by)
       VALUES ($1,$2,$3,'BOOKING.CREATED',$4::jsonb,$5,$6, '2026-12-31T05:59:00.000Z'::timestamptz, $7, $8, $9)`,
      [
        f.tenantA,
        id,
        f.endpointA,
        JSON.stringify({ marker }),
        hash(JSON.stringify({ marker })),
        maxAttempts,
        `wd-${id}`,
        hash(id),
        f.adminA,
      ]
    );

  // Owner seeds per tenant under the tenant GUC so FORCE RLS policies are satisfied for non-superuser owners too.
  for (const [tenant, admin, extra] of [
    [f.tenantA, f.adminA, true],
    [f.tenantB, f.adminB, false],
  ] as const) {
    await withTenantTx(owner, { tenantId: tenant }, async (c) => {
      await c.query(
        `INSERT INTO atithi_product_v1.users (tenant_id, id, email, role, display_name, password_hash)
         VALUES ($1,$2,$3,'ADMIN','Admin',$4)`,
        [tenant, admin, `admin-${admin}@pg16.test`, pw]
      );
      if (!extra) return;
      await c.query(
        `INSERT INTO atithi_product_v1.users (tenant_id, id, email, role, display_name, password_hash)
         VALUES ($1,$2,$3,'BUYER','Buyer',$4)`,
        [tenant, f.buyerA, `buyer-${f.buyerA}@pg16.test`, pw]
      );
      await c.query(
        `INSERT INTO atithi_product_v1.bookings
           (tenant_id, id, buyer_user_id, property_id, title, role_code, headcount, starts_at, ends_at, status)
         VALUES ($1,$2,$3,$4,'Pg16 Booking','STEWARD',4,'2027-01-05T10:00:00Z','2027-01-05T18:00:00Z','OPEN')`,
        [tenant, f.bookingA, f.buyerA, uuid()]
      );
      await c.query(
        `INSERT INTO atithi_product_v1.webhook_endpoints
           (tenant_id, id, label, target_url, idempotency_key, request_sha256, created_by)
         VALUES ($1,$2,'Partner feed','https://hooks.partner.example.com/atithi',$3,$4,$5)`,
        [tenant, f.endpointA, `ep-${f.endpointA}`, hash(f.endpointA), admin]
      );
      await c.query(
        `INSERT INTO atithi_product_v1.export_jobs
           (tenant_id, id, requested_by, report_kind, period_start, period_end, state, run_after,
            idempotency_key, request_sha256)
         VALUES ($1,$2,$3,'BOOKINGS_CSV','2026-12-01T00:00:00Z','2026-12-02T00:00:00Z','QUEUED', '2026-12-31T05:59:00.000Z'::timestamptz, $4, $5)`,
        [tenant, f.exportJob, admin, `job-${f.exportJob}`, hash(f.exportJob)]
      );
    });
  }
  // Delivery rows are inserted under tenant A's GUC.
  await withTenantTx(owner, { tenantId: f.tenantA }, async () => {
    await deliveryRow(f.deliveryOk, 'ok', 6);
    await deliveryRow(f.deliveryFail, 'no', 6);
    await deliveryRow(f.deliveryDeadSoon, 'no', 2);
  });
  return f;
}

test('[SGA-PG16-01] Live: 033u double-apply is idempotent; FORCE RLS on 7 tables; app_runtime has no DELETE/TRUNCATE', { skip: SKIP }, async () => {
  const owner = createPgPool({ connectionString: OWNER_URL });
  try {
    const sql = fs.readFileSync(MIG, 'utf8');
    await owner.query(sql);
    await owner.query(sql);

    const rls = await owner.query(
      `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'atithi_product_v1'
          AND c.relname IN ('sla_timers','sla_timer_events','export_schedules','export_jobs',
                            'webhook_endpoints','webhook_deliveries','webhook_attempts')`
    );
    assert.equal(rls.rows.length, 7);
    for (const r of rls.rows) {
      assert.equal(r.relrowsecurity, true, `RLS on ${r.relname}`);
      assert.equal(r.relforcerowsecurity, true, `FORCE RLS on ${r.relname}`);
    }
    const priv = await owner.query(
      `SELECT table_name, privilege_type FROM information_schema.table_privileges
        WHERE grantee = 'app_runtime' AND table_schema = 'atithi_product_v1'
          AND table_name IN ('sla_timers','sla_timer_events','export_schedules','export_jobs',
                             'webhook_endpoints','webhook_deliveries','webhook_attempts')
          AND privilege_type IN ('DELETE','TRUNCATE')`
    );
    assert.equal(priv.rows.length, 0, 'app_runtime must not hold DELETE/TRUNCATE');
  } finally {
    await owner.end();
  }
});

test('[SGA-PG16-02] Live: cross-tenant reads/writes are invisible (RLS), CAS rejects stale versions, append-only logs refuse UPDATE/DELETE', { skip: SKIP }, async () => {
  const owner = createPgPool({ connectionString: OWNER_URL });
  const app = createPgPool({ connectionString: APP_URL });
  try {
    const f = await seed(owner);
    const ownerCount = await owner.query(
      `SELECT count(*)::int AS n FROM atithi_product_v1.webhook_deliveries WHERE tenant_id = $1`,
      [f.tenantA]
    );
    assert.equal(ownerCount.rows[0].n, 3);

    // IDOR: tenant B cannot see tenant A's endpoint or delivery rows.
    await withTenantTx(app, { tenantId: f.tenantB, role: 'app_runtime' }, async (c) => {
      const seen = await c.query(`SELECT id FROM atithi_product_v1.webhook_endpoints WHERE id = $1`, [f.endpointA]);
      assert.equal(seen.rowCount, 0, 'tenant B must not read tenant A endpoint');
      const upd = await c.query(
        `UPDATE atithi_product_v1.webhook_deliveries SET state = 'DEAD_LETTER', dead_lettered_at = now(), version = version + 1
          WHERE id = $1`,
        [f.deliveryOk]
      );
      assert.equal(upd.rowCount, 0, 'tenant B must not mutate tenant A delivery');
    });

    // Tenant A: stale-version CAS matches zero rows; current version matches one.
    await withTenantTx(app, { tenantId: f.tenantA, role: 'app_runtime' }, async (c) => {
      const stale = await c.query(
        `UPDATE atithi_product_v1.webhook_deliveries SET version = version + 1 WHERE id = $1 AND version = 99`,
        [f.deliveryFail]
      );
      assert.equal(stale.rowCount, 0, 'stale CAS must not apply');
      const fresh = await c.query(
        `UPDATE atithi_product_v1.webhook_deliveries SET version = version + 1 WHERE id = $1 AND version = 1`,
        [f.deliveryFail]
      );
      assert.equal(fresh.rowCount, 1, 'current-version CAS applies once');
    });

    // Append-only: the runtime role holds no UPDATE on the attempts log and no DELETE anywhere.
    await assert.rejects(
      withTenantTx(app, { tenantId: f.tenantA, role: 'app_runtime' }, (c) =>
        c.query(`UPDATE atithi_product_v1.webhook_attempts SET outcome = 'DELIVERED' WHERE tenant_id = $1`, [f.tenantA])
      ),
      /permission denied/i
    );
    await assert.rejects(
      withTenantTx(app, { tenantId: f.tenantA, role: 'app_runtime' }, (c) =>
        c.query(`DELETE FROM atithi_product_v1.webhook_deliveries WHERE tenant_id = $1`, [f.tenantA])
      ),
      /permission denied/i
    );
  } finally {
    await owner.end();
    await app.end();
  }
});

test('[SGA-PG16-03] Live: export runner is a real state machine (QUEUED→SUCCEEDED), checksum matches deterministic CSV, second run claims nothing', { skip: SKIP }, async () => {
  const owner = createPgPool({ connectionString: OWNER_URL });
  const app = createPgPool({ connectionString: APP_URL });
  try {
    const f = await seed(owner);
    const summary = await runExportJobs(app, { tenantId: f.tenantA, role: 'app_runtime' }, { nowMs: NOW, maxRows: 5000 });
    assert.equal(summary.claimed, 1);
    assert.equal(summary.succeeded, 1);

    const job = await owner.query(
      `SELECT state, row_count, artifact_sha256, artifact_csv FROM atithi_product_v1.export_jobs WHERE tenant_id = $1 AND id = $2`,
      [f.tenantA, f.exportJob]
    );
    assert.equal(job.rows[0].state, 'SUCCEEDED');
    // Booking starts 2027-01-05, outside the 2026-12-01..02 period → header-only artifact, deterministic bytes.
    const expected = buildBookingsCsv([]);
    assert.equal(job.rows[0].row_count, 0);
    assert.equal(job.rows[0].artifact_sha256, expected.sha256);
    assert.equal(job.rows[0].artifact_csv, expected.csv);
    assert.equal(sha256Hex(job.rows[0].artifact_csv), job.rows[0].artifact_sha256, 'artifact checksum verifies');

    const again = await runExportJobs(app, { tenantId: f.tenantA, role: 'app_runtime' }, { nowMs: NOW, maxRows: 5000 });
    assert.equal(again.claimed, 0, 'terminal job must not be re-claimed');
  } finally {
    await owner.end();
    await app.end();
  }
});

test('[SGA-PG16-04] Live: webhook cycle signs, retries with backoff, and dead-letters when the attempt budget is spent', { skip: SKIP }, async () => {
  const owner = createPgPool({ connectionString: OWNER_URL });
  const app = createPgPool({ connectionString: APP_URL });
  try {
    const f = await seed(owner);
    const seenHeaders: string[] = [];
    const sender = async (input: { body: string; headers: Record<string, string> }) => {
      seenHeaders.push(input.headers['X-Atithi-Signature'] ?? '');
      return input.body.includes('"marker":"ok"') ? { ok: true, statusCode: 204 } : { ok: false, statusCode: 500, errorCode: 'HTTP_ERROR' };
    };
    const tx = { tenantId: f.tenantA, role: 'app_runtime' as const };
    // Egress policy for the seeded partner host: the real allowlist check and the real public-address
    // vetting still run; only DNS is pinned to a public documentation address so the test is offline-deterministic.
    const egress = {
      allowlist: ['hooks.partner.example.com'],
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
    };

    const c1 = await dispatchWebhookCycle(app, tx, { nowMs: NOW, signingSecret: SIGNING_SECRET, sender, limit: 10, egress });
    assert.equal(c1.claimed, 3);
    assert.equal(c1.delivered, 1);
    // Two failures with budget remaining (6 and 2 attempts) → both RETRY_SCHEDULED, none dead-lettered yet.
    assert.equal(c1.retryScheduled, 2);
    assert.equal(c1.deadLettered, 0);

    // Every outbound request carries a verifiable t=…,v1=… header for its exact body.
    for (const h of seenHeaders) assert.match(h, /^t=\d+,v1=[0-9a-f]{64}$/);

    // 31s later the second-attempt failure on max_attempts=2 becomes DEAD_LETTER; the retry row reschedules.
    const c2 = await dispatchWebhookCycle(app, tx, { nowMs: NOW + 31_000, signingSecret: SIGNING_SECRET, sender, limit: 10, egress });
    // Only the max_attempts=2 row exhausts its budget on its second failure; the 6-attempt row is still retrying.
    assert.equal(c2.deadLettered, 1, 'dead-letter after exhausting attempt budget');

    const states = await owner.query(
      `SELECT id, state, attempts, dead_lettered_at IS NOT NULL AS dead, delivered_at IS NOT NULL AS delivered
         FROM atithi_product_v1.webhook_deliveries WHERE tenant_id = $1 ORDER BY id`,
      [f.tenantA]
    );
    const byId = new Map(states.rows.map((r) => [r.id, r]));
    assert.equal(byId.get(f.deliveryOk).state, 'DELIVERED');
    assert.equal(byId.get(f.deliveryOk).delivered, true);
    assert.equal(byId.get(f.deliveryDeadSoon).state, 'DEAD_LETTER');
    assert.equal(byId.get(f.deliveryDeadSoon).dead, true);
    assert.equal(byId.get(f.deliveryFail).state, 'QUEUED', 'budget 6 → still queued for retry');

    // Requeue exactly as the API does (requeueDeadLetter): updates max_attempts, which the identity guard must allow.
    const requeued = await withTenantTx(app, { tenantId: f.tenantA, role: 'app_runtime' }, async (c) => {
      const dead = await c.query(
        `SELECT version FROM atithi_product_v1.webhook_deliveries WHERE tenant_id = $1 AND id = $2`,
        [f.tenantA, f.deliveryDeadSoon]
      );
      return c.query(
        `UPDATE atithi_product_v1.webhook_deliveries SET state = 'QUEUED', max_attempts = LEAST(20, attempts + 1),
                next_attempt_at = $3::timestamptz, dead_lettered_at = NULL, last_error_code = NULL,
                version = version + 1, updated_at = $3::timestamptz
          WHERE tenant_id = $1::uuid AND id = $2::uuid AND version = $4 AND state = 'DEAD_LETTER'`,
        [f.tenantA, f.deliveryDeadSoon, new Date(NOW + 60_000).toISOString(), dead.rows[0].version]
      );
    });
    assert.equal(requeued.rowCount, 1, 'requeue CAS applies on the identity-guarded table');
    const afterRequeue = await owner.query(
      `SELECT state, max_attempts, attempts FROM atithi_product_v1.webhook_deliveries WHERE id = $1`,
      [f.deliveryDeadSoon]
    );
    assert.equal(afterRequeue.rows[0].state, 'QUEUED');
    assert.equal(afterRequeue.rows[0].max_attempts, afterRequeue.rows[0].attempts + 1);

    const attempts = await owner.query(
      `SELECT count(*)::int AS n FROM atithi_product_v1.webhook_attempts WHERE tenant_id = $1`,
      [f.tenantA]
    );
    assert.equal(attempts.rows[0].n, 5, 'cycle 1 claims 3 and cycle 2 claims 2; each claim writes one append-only attempt row');
  } finally {
    await owner.end();
    await app.end();
  }
});
