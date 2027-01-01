/**
 * PG16 regressions for 033s (symmetric paired-session revocation, users
 * admin-control guard, quota tenant-move guard). Requires the CI PG16 setup:
 * full migration chain applied (incl. 033s, double-applied) and a restricted
 * app_runtime role. Runs against a real PostgreSQL 16 instance only.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createAtithiOpsServer } from './index';
import { createPgProductRepository } from './productPgRepository';
import { withTenantTx } from './db';
import {
  createIsolatedPg16Pool,
  seedIsolatedCore15Tenants,
  assertPg16AppRuntimeAndForceRls,
  type SeededUserAccount,
} from '../e2e/fixtures/core15.pg16';

const P = 'atithi_product_v1.';
const sha256 = (v: string) => createHash('sha256').update(v, 'utf8').digest('hex');

interface LoginResult {
  cookie: string;
  csrf: string;
  bearer: string;
}

// Product bearer tokens are `base64url(JSON claims).hmac` (see signProductSessionToken),
// so the claims live in the FIRST segment; the second segment is the signature.
function jwtJti(token: string): string {
  const parts = token.split('.');
  assert.equal(parts.length, 2, 'bearer token must be claims.signature');
  assert.ok(parts[0], 'bearer token must carry a claims segment');
  return JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')).jti as string;
}

function rawCookieToken(cookieHeaderPair: string): string {
  const eq = cookieHeaderPair.indexOf('=');
  return cookieHeaderPair.slice(eq + 1).trim();
}

test('033s symmetric pair revocation, users guard, and quota tenant-move (real PG16)', async (t) => {
  const pool = createIsolatedPg16Pool();
  // Owner (superuser) connection for the privileged test-only backdating below.
  // app_runtime cannot SET session_replication_role (42501), by design.
  const ownerPool = createIsolatedPg16Pool(process.env.MIGRATION_DATABASE_URL?.trim() || undefined);
  const fixture = await seedIsolatedCore15Tenants(pool);
  const a = fixture.tenantA;
  const b = fixture.tenantB;
  const oldTenant = process.env.GM25_TENANT_ID;
  process.env.GM25_TENANT_ID = a.tenantId;
  const server = createAtithiOpsServer({ nodeEnv: 'test', databaseUrl: process.env.DATABASE_URL });
  if (oldTenant === undefined) delete process.env.GM25_TENANT_ID;
  else process.env.GM25_TENANT_ID = oldTenant;

  try {
    await assertPg16AppRuntimeAndForceRls(pool);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;

    async function login(u: SeededUserAccount, tenantId: string): Promise<LoginResult> {
      const res = await fetch(base + '/api/v1/auth/login', {
        method: 'POST',
        headers: { Origin: base, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: u.email, password: u.password, tenantId, role: u.role }),
      });
      assert.equal(res.status, 200, await res.clone().text());
      const body = (await res.json()) as { csrfToken: string; token: string };
      const cookie = res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
      assert.ok(cookie.includes('__Host-ao_session='));
      return { cookie, csrf: body.csrfToken, bearer: body.token };
    }
    const bearerProbe = (token: string) =>
      fetch(base + '/api/v1/auth/session', { headers: { Authorization: 'Bearer ' + token } });
    const cookieProbe = (cookie: string) =>
      fetch(base + '/api/v1/auth/session', { headers: { Cookie: cookie } });
    const pgCode = (err: unknown): string | undefined =>
      typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code) : undefined;

    await t.test('(a) bearer-only device idles its cookie; revoke-others kills BOTH credentials, current device survives', async () => {
      const dev2 = await login(a.worker1, a.tenantId); // "other" device, bearer-only from here on
      const dev1 = await login(a.worker1, a.tenantId); // current device
      assert.equal((await bearerProbe(dev2.bearer)).status, 200);
      assert.equal((await cookieProbe(dev2.cookie)).status, 200);

      // Age dev2's cookie row past its idle window while its bearer stays fresh.
      // Privileged test-only backdating (session_replication_role=replica bypasses
      // the sliding-window guards that exist precisely to prevent this state).
      const dev2Digest = sha256(rawCookieToken(dev2.cookie.split(';')[0]));
      const client = await ownerPool.connect();
      try {
        await client.query('SET session_replication_role = replica');
        await client.query(
          `UPDATE ${P}cookie_sessions
              SET created_at = now() - interval '2 hours',
                  last_seen_at = now() - interval '2 hours',
                  idle_expires_at = now() - interval '1 hour',
                  absolute_expires_at = now() + interval '1 hour'
            WHERE session_digest = $1`,
          [dev2Digest]
        );
        await client.query('SET session_replication_role = origin');
      } finally {
        client.release();
      }

      // Bearer-only device is still authenticated (and slides only the bearer).
      assert.equal((await bearerProbe(dev2.bearer)).status, 200);
      // Its cookie credential is idle-expired...
      assert.equal((await cookieProbe(dev2.cookie)).status, 401);
      // ...but still listed as a live, revocable session because the pair is live.
      const list = await fetch(base + '/api/v1/auth/sessions?scope=self', {
        headers: { Cookie: dev1.cookie },
      });
      assert.equal(list.status, 200);

      const revoke = await fetch(base + '/api/v1/auth/sessions/revoke-others', {
        method: 'POST',
        headers: { Cookie: dev1.cookie, Origin: base, 'X-CSRF-Token': dev1.csrf },
      });
      assert.equal(revoke.status, 200, await revoke.clone().text());

      // Both dev2 credentials are dead; dev1 is untouched.
      assert.equal((await bearerProbe(dev2.bearer)).status, 401, 'paired bearer must be revoked');
      assert.equal((await cookieProbe(dev2.cookie)).status, 401, 'paired cookie must stay revoked');
      assert.equal((await bearerProbe(dev1.bearer)).status, 200, 'current device bearer survives');
      assert.equal((await cookieProbe(dev1.cookie)).status, 200, 'current device cookie survives');

      const dev2Jti = jwtJti(dev2.bearer);
      const rows = (
        await withTenantTx(pool, { tenantId: a.tenantId, role: 'app_runtime' }, (db) =>
          db.query(`SELECT revoked_at FROM ${P}sessions WHERE tenant_id = $1 AND jti = $2`, [a.tenantId, dev2Jti])
        )
      ).rows;
      assert.equal(rows.length, 1);
      assert.ok(rows[0].revoked_at !== null, 'bearer row revoked in DB');
    });

    await t.test('(b) direct bearer revocation kills the paired cookie immediately (reverse trigger)', async () => {
      const dev = await login(a.worker2, a.tenantId);
      assert.equal((await cookieProbe(dev.cookie)).status, 200);
      assert.equal((await bearerProbe(dev.bearer)).status, 200);
      const jti = jwtJti(dev.bearer);
      await withTenantTx(pool, { tenantId: a.tenantId, role: 'app_runtime' }, (db) =>
        db.query(`UPDATE ${P}sessions SET revoked_at = now() WHERE tenant_id = $1 AND jti = $2`, [a.tenantId, jti])
      );
      assert.equal((await cookieProbe(dev.cookie)).status, 401, 'cookie must die with its bearer');
      assert.equal((await bearerProbe(dev.bearer)).status, 401);
      const rows = (
        await withTenantTx(pool, { tenantId: a.tenantId, role: 'app_runtime' }, (db) =>
          db.query(`SELECT revoked_at FROM ${P}cookie_sessions WHERE tenant_id = $1 AND bearer_jti = $2`, [
            a.tenantId,
            jti,
          ])
        )
      ).rows;
      assert.equal(rows.length, 1);
      assert.ok(rows[0].revoked_at !== null, 'cookie row revoked by reverse trigger');
    });

    await t.test('pair guards: mismatched insert states and re-pairing are rejected at the DB', async () => {
      const dev = await login(a.worker1, a.tenantId);
      const jti = jwtJti(dev.bearer);
      // Revoke the bearer (reverse trigger also revokes its cookie).
      await withTenantTx(pool, { tenantId: a.tenantId, role: 'app_runtime' }, (db) =>
        db.query(`UPDATE ${P}sessions SET revoked_at = now() WHERE tenant_id = $1 AND jti = $2`, [a.tenantId, jti])
      );
      // A NEW active cookie over the revoked bearer must be rejected.
      await assert.rejects(
        withTenantTx(pool, { tenantId: a.tenantId, role: 'app_runtime' }, (db) =>
          db.query(
            `INSERT INTO ${P}cookie_sessions
               (session_digest, tenant_id, user_id, role, created_at, last_seen_at, idle_expires_at, absolute_expires_at, revoked_at, bearer_jti)
             VALUES ($1, $2, $3, 'WORKER', now(), now(), now() + interval '30 minutes', now() + interval '8 hours', NULL, $4)`,
            [sha256('pair-guard-probe-' + randomUUID()), a.tenantId, a.worker1.userId, jti]
          )
        ),
        (err: unknown) => pgCode(err) === '42501' && String((err as Error).message).includes('SESSION_PAIR_REVOCATION_STATE_MISMATCH')
      );
      // Re-pointing an existing cookie at another bearer is immutable-rejected.
      // The DB trigger is the guard under test: run on the owner so the UPDATE reaches it.
      await assert.rejects(
        ownerPool.query(`UPDATE ${P}cookie_sessions SET bearer_jti = $1 WHERE tenant_id = $2 AND bearer_jti = $3`, [
          randomUUID(),
          a.tenantId,
          jti,
        ]),
        (err: unknown) => pgCode(err) === '42501' && String((err as Error).message).includes('SESSION_PAIRING_IMMUTABLE')
      );
      // Privilege layer: app_runtime has no UPDATE on cookie_sessions at all (INSERT,SELECT only).
      await assert.rejects(
        withTenantTx(pool, { tenantId: a.tenantId, role: 'app_runtime' }, (db) =>
          db.query(`UPDATE ${P}cookie_sessions SET bearer_jti = $1 WHERE tenant_id = $2 AND bearer_jti = $3`, [randomUUID(), a.tenantId, jti])
        ),
        (err: unknown) => pgCode(err) === '42501'
      );
    });

    await t.test('users guard: direct app_runtime self-promotion / last-admin deactivation fail closed', async () => {
      // Self-promotion with honest actor context -> 42501 SELF_...
      await assert.rejects(
        withTenantTx(pool, { tenantId: a.tenantId, role: 'app_runtime' }, async (db) => {
          await db.query("SELECT set_config('app.actor_user_id', $1, true)", [a.worker1.userId]);
          await db.query(`UPDATE ${P}users SET role = 'ADMIN' WHERE tenant_id = $1 AND id = $2`, [
            a.tenantId,
            a.worker1.userId,
          ]);
        }),
        (err: unknown) => pgCode(err) === '42501' && String((err as Error).message).includes('SELF_ROLE_OR_STATUS_CHANGE_FORBIDDEN')
      );

      // No actor context at all -> fail closed.
      await assert.rejects(
        withTenantTx(pool, { tenantId: a.tenantId, role: 'app_runtime' }, (db) =>
          db.query(`UPDATE ${P}users SET role = 'ADMIN' WHERE tenant_id = $1 AND id = $2`, [a.tenantId, a.worker2.userId])
        ),
        (err: unknown) => pgCode(err) === '42501' && String((err as Error).message).includes('USER_CONTROL_ACTOR_CONTEXT_REQUIRED')
      );

      // Last active ADMIN of tenantB cannot be deactivated or demoted (actor != target).
      await assert.rejects(
        withTenantTx(pool, { tenantId: b.tenantId, role: 'app_runtime' }, async (db) => {
          await db.query("SELECT set_config('app.actor_user_id', $1, true)", [b.buyer.userId]);
          await db.query(`UPDATE ${P}users SET active = false WHERE tenant_id = $1 AND id = $2`, [b.tenantId, b.admin.userId]);
        }),
        (err: unknown) => pgCode(err) === '23514' && String((err as Error).message).includes('LAST_ADMIN_PROTECTED')
      );
      await assert.rejects(
        withTenantTx(pool, { tenantId: b.tenantId, role: 'app_runtime' }, async (db) => {
          await db.query("SELECT set_config('app.actor_user_id', $1, true)", [b.agency.userId]);
          await db.query(`UPDATE ${P}users SET role = 'BUYER' WHERE tenant_id = $1 AND id = $2`, [b.tenantId, b.admin.userId]);
        }),
        (err: unknown) => pgCode(err) === '23514'
      );

      // Legitimate path still works: actor=admin demotes a SECOND admin, and the
      // canonical repository (which sets actor context) can suspend a worker.
      const admin2Id = randomUUID();
      await withTenantTx(pool, { tenantId: a.tenantId, role: 'app_runtime' }, (db) =>
        db.query(
          `INSERT INTO ${P}users(tenant_id,id,email,role,display_name,password_hash,active)
           VALUES ($1,$2,$3,'ADMIN','Second Admin',$4,true)`,
          [a.tenantId, admin2Id, `second-admin-${admin2Id}@example.test`, a.admin.passwordHash]
        )
      );
      await withTenantTx(pool, { tenantId: a.tenantId, role: 'app_runtime' }, async (db) => {
        await db.query("SELECT set_config('app.actor_user_id', $1, true)", [a.admin.userId]);
        await db.query(`UPDATE ${P}users SET role = 'BUYER' WHERE tenant_id = $1 AND id = $2`, [a.tenantId, admin2Id]);
      });
      const repo = createPgProductRepository(pool, { role: 'app_runtime' });
      const suspended = await repo.updateAdminUserStatus({
        tenantId: a.tenantId,
        actorUserId: a.admin.userId,
        targetUserId: a.worker2.userId,
        active: false,
        reason: 'Regression probe suspension',
        nowIso: new Date().toISOString(),
      });
      assert.equal(suspended.user.active, false);
    });

    await t.test('quota: CANCELLED->ACTIVE at cap, concurrent inserts, and tenant_id move are gated', async () => {
      const tenant = b.tenantId;
      const insertBooking = (id: string, status: string, headcount = 5) =>
        withTenantTx(pool, { tenantId: tenant, role: 'app_runtime' }, (db) =>
          db.query(
            `INSERT INTO ${P}bookings(tenant_id,id,buyer_user_id,property_id,role_code,headcount,starts_at,ends_at,status)
             VALUES ($1,$2,$3,$4,'STEWARD',$5,now(),now()+interval '2 hours',$6)`,
            [tenant, id, b.buyer.userId, b.propertyId, headcount, status]
          )
        );
      const activeCount = async () =>
        (
          await withTenantTx(pool, { tenantId: tenant, role: 'app_runtime' }, (db) =>
            db.query(`SELECT count(*)::int AS n FROM ${P}bookings WHERE status NOT IN ('CLOSED','CANCELLED')`)
          )
        ).rows[0].n as number;
      const setCap = (version: number, cap: number) =>
        withTenantTx(pool, { tenantId: tenant, role: 'app_runtime' }, (db) =>
          db.query(
            `INSERT INTO ${P}wave_c_quota_versions(tenant_id,id,version,actor_id,active_booking_cap,headcount_cap)
             VALUES ($1,$2,$3,$4,$5,500)`,
            [tenant, randomUUID(), version, b.admin.userId, cap]
          )
        );

      let current = await activeCount();
      if (current === 0) {
        // caps must be >= 1, so seed one active booking to be "at cap" under a cap of 1
        await insertBooking(randomUUID(), 'OPEN');
        current = await activeCount();
      }
      await setCap(1, current); // already at cap

      // New active booking at cap -> 23514 QUOTA_EXCEEDED
      await assert.rejects(insertBooking(randomUUID(), 'OPEN'), (err: unknown) => pgCode(err) === '23514');

      // CANCELLED insert is fine; reactivating it at cap is not.
      const cancelledId = randomUUID();
      await insertBooking(cancelledId, 'CANCELLED');
      await assert.rejects(
        withTenantTx(pool, { tenantId: tenant, role: 'app_runtime' }, (db) =>
          db.query(`UPDATE ${P}bookings SET status = 'OPEN' WHERE tenant_id = $1 AND id = $2`, [tenant, cancelledId])
        ),
        (err: unknown) => pgCode(err) === '23514'
      );

      // Concurrency: cap+1 allows exactly one of two racing inserts.
      await setCap(2, current + 1);
      const settled = await Promise.allSettled([insertBooking(randomUUID(), 'OPEN'), insertBooking(randomUUID(), 'OPEN')]);
      assert.equal(settled.filter((s) => s.status === 'fulfilled').length, 1, 'exactly one racing insert succeeds');
      assert.equal(
        settled.filter((s) => s.status === 'rejected' && pgCode((s as PromiseRejectedResult).reason) === '23514').length,
        1,
        'the other racing insert is quota-rejected'
      );
      assert.equal(await activeCount(), current + 1);

      // Tenant move into the capped-out tenant is gated on the DESTINATION tenant.
      // Fixture setup (owner): copy the buyer into tenant B so the move has a valid FK target.
      await ownerPool.query(
        `INSERT INTO ${P}users(tenant_id,id,email,role,display_name,property_id,password_hash,active)
         SELECT $1,id,email,role,display_name,property_id,password_hash,active FROM ${P}users
          WHERE tenant_id = $2 AND id = $3`,
        [tenant, a.tenantId, a.buyer.userId]
      );
      const movingId = randomUUID();
      await withTenantTx(pool, { tenantId: a.tenantId, role: 'app_runtime' }, (db) =>
        db.query(
          `INSERT INTO ${P}bookings(tenant_id,id,buyer_user_id,property_id,role_code,headcount,starts_at,ends_at,status)
           VALUES ($1,$2,$3,$4,'STEWARD',5,now(),now()+interval '2 hours','OPEN')`,
          [a.tenantId, movingId, a.buyer.userId, a.propertyId]
        )
      );
      // Cross-tenant moves are only possible for the owner (RLS: USING needs the source tenant and
      // WITH CHECK needs the destination tenant, which no single app session can both be). The
      // destination quota gate must hold on that path, where its count sees the destination rows.
      await assert.rejects(
        ownerPool.query(`UPDATE ${P}bookings SET tenant_id = $1 WHERE tenant_id = $2 AND id = $3`, [tenant, a.tenantId, movingId]),
        (err: unknown) => pgCode(err) === '23514' && String((err as Error).message).includes('QUOTA_EXCEEDED')
      );
      // app_runtime cannot move a row across tenants at all: RLS rejects the destination row.
      await assert.rejects(
        withTenantTx(pool, { tenantId: a.tenantId, role: 'app_runtime' }, (db) =>
          db.query(`UPDATE ${P}bookings SET tenant_id = $1 WHERE tenant_id = $2 AND id = $3`, [tenant, a.tenantId, movingId])
        ),
        (err: unknown) => pgCode(err) === '42501'
      );
    });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await pool.end();
    await ownerPool.end();
  }
});
