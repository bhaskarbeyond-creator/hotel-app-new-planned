/**
 * AtithiOps V15.10 — PACK-W110: missing router mounts + app_runtime trigger-function
 * EXECUTE grants (server/index.ts + db/migrations/035_v4_w110_app_runtime_trigger_fn_executes.sql).
 *
 * Proves that mounting the remaining 5 unmounted routers closes their `/api/v1/*` holes:
 *   - v4FinalAdminOpsApi      -> /api/v1/final-ops/admin/*          (ADMIN-only)
 *   - v4FinalAgencyOpsApi     -> /api/v1/final-ops/agency/*         (AGENCY/ADMIN)
 *   - v4FinalBuyerOpsApi      -> /api/v1/final-ops/buyer/*          (BUYER/ADMIN, own-property)
 *   - standbyCalloutsApi      -> /api/v1/standby-callouts/*         (incl. chained
 *                                teamReliabilityApi route /reliability inside the router)
 *   - governanceSettingsApi   -> /api/v1/governance-settings/*      (ADMIN-only)
 *
 * Coverage:
 *   - 404-catch closure: every newly mounted prefix resolves to its REAL router for
 *     known routes — router-owned `{ok:false,...}` bodies, never the product-shell
 *     catch-all 404 `{error:'NOT_FOUND'}` (the W80-M-07/M-09 sibling tripwires were
 *     flipped by this mount, per the flip instructions those tripwires carry).
 *   - Unauthenticated probes: exactly `401 UNAUTHORIZED` from the router's auth-first
 *     gate — never 2xx, never 403/500 leak, with the dead pool proving zero DB reach.
 *   - Zero double-mount: static analysis of server/index.ts — one import, one guard, one
 *     call site per router, mounts ordered before the product-shell catch-all.
 *   - Live PG16 (DATABASE_URL-gated, PG-xx precedent): double-apply idempotency of the
 *     035 grant migration, `has_function_privilege` EXECUTE on the W109-proven trigger
 *     functions, and an app_runtime session/cookie INSERT + activity UPDATE — the exact
 *     login-path mechanism that previously died with SQLSTATE 42501 (mapped to 403 by
 *     server/productApi.ts) so waveD / waveJ / waveN could never pass login.
 *
 * Zero PostgreSQL dependency for [W110-M-01..11]: the fake pool throws on ANY use, so a
 * green run also proves the unauthenticated 401 path never reaches the database.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createAtithiOpsServer, type ServerConfig } from './index';
import type { QueryablePool } from './db';

const POOL_MUST_NOT_BE_USED = 'POOL_MUST_NOT_BE_USED_IN_MOUNT_TEST';

/**
 * Pool that fails loudly on ANY use. The unauthenticated mount tests only exercise the
 * 401 path, which must return before any pool access.
 */
const deadPool: QueryablePool = {
  async connect() {
    throw new Error(POOL_MUST_NOT_BE_USED);
  },
  async query() {
    throw new Error(POOL_MUST_NOT_BE_USED);
  },
  async end() {
    /* no-op */
  },
} as unknown as QueryablePool;

/**
 * The 5 routers newly mounted by PACK-W110. `probe` is a REAL route owned by that
 * router (the auth gate runs before subpath routing), `mutation` exercises a POST path.
 */
const W110_MOUNTS = [
  {
    id: 'admin',
    prefix: '/api/v1/final-ops/admin/',
    probe: '/api/v1/final-ops/admin/summary',
    mutation: '/api/v1/final-ops/admin/reports/exports',
    handler: 'handleV4FinalAdminOpsRequest',
    // v4FinalAdminOpsApi.sendJson sets X-Content-Type-Options: nosniff.
    nosniff: true,
  },
  {
    id: 'agency',
    prefix: '/api/v1/final-ops/agency/',
    probe: '/api/v1/final-ops/agency/home',
    mutation: '/api/v1/final-ops/agency/events',
    handler: 'handleV4FinalAgencyOpsRequest',
    // Pre-existing router-internal gap (documented in the W110 bundle notes):
    // v4FinalAgencyOpsApi.sendJson omits X-Content-Type-Options — flagged for W111.
    nosniff: false,
  },
  {
    id: 'buyer',
    prefix: '/api/v1/final-ops/buyer/',
    probe: '/api/v1/final-ops/buyer/today-shifts',
    mutation: '/api/v1/final-ops/buyer/settings',
    handler: 'handleV4FinalBuyerOpsRequest',
    nosniff: true,
  },
  {
    id: 'standby-callouts',
    prefix: '/api/v1/standby-callouts/',
    probe: '/api/v1/standby-callouts/batches',
    mutation: '/api/v1/standby-callouts/batches',
    handler: 'handleStandbyCalloutsRequest',
    // standbyCalloutsApi.sendJson omits X-Content-Type-Options — flagged for W111
    // (standbyCalloutsApi.ts is W111-reserved and outside the W110 permitted paths).
    nosniff: false,
  },
  {
    id: 'governance-settings',
    prefix: '/api/v1/governance-settings/',
    probe: '/api/v1/governance-settings/settings',
    mutation: '/api/v1/governance-settings/settings',
    handler: 'handleGovernanceSettingsRequest',
    nosniff: true,
  },
] as const;

async function withServer(
  config: ServerConfig,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const server = createAtithiOpsServer(config);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as { port: number };
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

// ---------------------------------------------------------------------------
// Unauthenticated 401 probes (auth-first gate, never 2xx / 403 / 500 / 404)
// ---------------------------------------------------------------------------

for (const mount of W110_MOUNTS) {
  test(
    `[W110-M-${mount.id}] GET ${mount.probe} unauthenticated -> router-owned 401 UNAUTHORIZED (never 404 catch-all / 403 / 500 leak)`,
    async () => {
      await withServer({ pgPool: deadPool, nodeEnv: 'test' }, async (base) => {
        const res = await fetch(`${base}${mount.probe}`);
        assert.equal(res.status, 401, `expected router 401, got ${res.status}`);
        assert.equal(res.headers.get('content-type'), 'application/json; charset=utf-8');
        if (mount.nosniff) {
          assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
        }
        const body = (await res.json()) as { ok?: boolean; code?: string; error?: string };
        assert.equal(body.ok, false, 'router-owned shape (ok:false) — not the product-shell catch-all');
        assert.equal(body.code, 'UNAUTHORIZED');
        assert.equal(typeof body.error, 'string');
      });
    }
  );
}

test('[W110-M-06] POST mutations on the 5 mounted prefixes are auth-gated too (401 before any body/pool use)', async () => {
  await withServer({ pgPool: deadPool, nodeEnv: 'test' }, async (base) => {
    for (const mount of W110_MOUNTS) {
      const res = await fetch(`${base}${mount.mutation}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idempotencyKey: 'w110-mount-test-0001' }),
      });
      assert.equal(res.status, 401, `POST ${mount.mutation} must be 401, got ${res.status}`);
      const body = (await res.json()) as { ok?: boolean; code?: string };
      assert.equal(body.ok, false);
      assert.equal(body.code, 'UNAUTHORIZED');
    }
  });
});

test('[W110-M-07] teamReliabilityApi chains through the standby-callouts mount: unauthenticated /reliability -> router-owned 401', async () => {
  await withServer({ pgPool: deadPool, nodeEnv: 'test' }, async (base) => {
    const res = await fetch(`${base}/api/v1/standby-callouts/reliability`);
    assert.equal(res.status, 401, `chained reliability route must be 401, got ${res.status}`);
    const body = (await res.json()) as { ok?: boolean; code?: string };
    assert.equal(body.ok, false, 'teamReliabilityApi answered via the standby-callouts mount (router-owned shape)');
    assert.equal(body.code, 'UNAUTHORIZED');
  });
});

// ---------------------------------------------------------------------------
// 404-catch closure: real routes resolve to their real routers (never 404 fallback)
// ---------------------------------------------------------------------------

test('[W110-M-08] all 5 newly mounted prefixes resolve to their real routers — never the 404 catch-all, always router-owned bodies', async () => {
  await withServer({ pgPool: deadPool, nodeEnv: 'test' }, async (base) => {
    for (const mount of W110_MOUNTS) {
      const res = await fetch(`${base}${mount.probe}`);
      assert.notEqual(
        res.status,
        404,
        `${mount.probe} must never fall through to the 404 catch-all after the PACK-W110 mount`
      );
      const body = (await res.json()) as { ok?: boolean; code?: string; error?: string };
      assert.equal(
        body.ok,
        false,
        `${mount.prefix}* must be owned by its router (ok:false present) — a missing ok field means the product-shell catch-all answered`
      );
      assert.equal(typeof body.code, 'string');
    }
  });
});

test('[W110-M-09] fail-closed behavior on pool-less boot: guard-joined prefixes 503 DB_UNAVAILABLE; standby-callouts keeps its auth-first 401 contract', async () => {
  // databaseUrl:'' neutralizes an ambient DATABASE_URL so this boot is genuinely pool-less.
  await withServer({ databaseUrl: '', nodeEnv: 'test' }, async (base) => {
    for (const mount of W110_MOUNTS) {
      const res = await fetch(`${base}${mount.probe}`);
      if (mount.id === 'standby-callouts') {
        // Auth-first ordering contract (server/standbyCalloutsApi.test.ts [V4-08H.2-API-01]):
        // unauthenticated callers get the router-owned 401 BEFORE any pool check; the
        // router's internal requireSafePool still fails closed 503 after auth.
        assert.equal(res.status, 401, `standby-callouts must keep auth-first 401 on pool-less boot, got ${res.status}`);
        const body = (await res.json()) as { ok?: boolean; code?: string };
        assert.equal(body.ok, false);
        assert.equal(body.code, 'UNAUTHORIZED');
        continue;
      }
      assert.equal(res.status, 503, `pool-less boot must fail closed with 503 for ${mount.prefix}, got ${res.status}`);
      const body = (await res.json()) as { ok?: boolean; error?: string; code?: string };
      assert.equal(body.ok, false);
      assert.equal(body.error, 'DB_UNAVAILABLE');
      assert.equal(body.code, 'DB_UNAVAILABLE');
    }
  });
});

// ---------------------------------------------------------------------------
// Zero double-mount verification (static analysis of server/index.ts)
// ---------------------------------------------------------------------------

function readIndexSource(): string {
  return fs.readFileSync(path.resolve(process.cwd(), 'server', 'index.ts'), 'utf8');
}

test('[W110-M-10] zero double-mount: exactly one import, one dedicated mount guard, and one call site per newly mounted router', () => {
  const src = readIndexSource();
  for (const mount of W110_MOUNTS) {
    const importCount = src.split(new RegExp(`import \\{ ${mount.handler} \\} from './[a-zA-Z0-9]+';`)).length - 1;
    assert.equal(importCount, 1, `${mount.handler} must be imported exactly once in server/index.ts`);

    // Guard-joined prefixes appear exactly twice (shared fail-closed 503 guard + their
    // own mount guard); standby-callouts appears exactly once (auth-first contract — it
    // deliberately does not join the shared guard). Anything more is a double-mount.
    const expectedGuardCount = mount.id === 'standby-callouts' ? 1 : 2;
    const guardCount = src.split(`url.startsWith('${mount.prefix}')`).length - 1;
    assert.equal(
      guardCount,
      expectedGuardCount,
      `${mount.prefix} must appear exactly ${expectedGuardCount} time(s) in server/index.ts — extra occurrences mean a double-mount`
    );

    // The dedicated mount guard is the one directly chained to this router's dispatch.
    const dedicatedMountCount =
      src.split(new RegExp(`url\\.startsWith\\('${mount.prefix.replace(/\//g, '\\/')}'\\)\\s*&&\\s*\\(\\s*await ${mount.handler}\\(req, res, \\{`)).length - 1;
    assert.equal(
      dedicatedMountCount,
      1,
      `${mount.prefix} must have exactly one dedicated mount guard dispatching ${mount.handler} (zero double-mounts)`
    );

    const callCount = src.split(`await ${mount.handler}(req, res, {`).length - 1;
    assert.equal(callCount, 1, `${mount.handler} must have exactly one dispatch call site (zero double-mounts)`);
  }
});

test('[W110-M-11] mount order: all 5 mounts dispatch before the product-shell catch-all (never shadowed), with pool + ctx + app_runtime tx role', () => {
  const src = readIndexSource();
  const catchAllIdx = src.indexOf("url.startsWith('/api/v1/') && (await handleProductApiRequest");
  assert.ok(catchAllIdx > 0, 'product-shell catch-all mount must exist');
  for (const mount of W110_MOUNTS) {
    const callIdx = src.indexOf(`await ${mount.handler}(req, res, {`);
    assert.ok(callIdx > 0, `${mount.handler} call site must exist`);
    assert.ok(
      callIdx < catchAllIdx,
      `${mount.prefix} mount must be dispatched BEFORE the product-shell catch-all (never shadowed)`
    );
    const ctxBlock = src.slice(callIdx, src.indexOf('}))', callIdx));
    assert.match(ctxBlock, /pool: activePgPool/, `${mount.prefix} mount passes the shared pool`);
    assert.match(ctxBlock, /productApiCtx/, `${mount.prefix} mount passes the shared product API context`);
    assert.match(ctxBlock, /txRole: 'app_runtime'/, `${mount.prefix} mount pins the app_runtime tx role`);
  }
  // final-ops sub-prefixes (worker W80 + admin/agency/buyer W110) are disjoint segments:
  // each guard carries its own trailing slash segment so no startsWith overlap exists.
  // Each appears exactly twice (shared 503 guard + dedicated mount guard).
  const finalOpsGuards = [
    "url.startsWith('/api/v1/final-ops/worker/')",
    "url.startsWith('/api/v1/final-ops/admin/')",
    "url.startsWith('/api/v1/final-ops/agency/')",
    "url.startsWith('/api/v1/final-ops/buyer/')",
  ];
  for (const guard of finalOpsGuards) {
    assert.equal(src.split(guard).length - 1, 2, `${guard} must appear exactly twice (503 guard + mount guard)`);
  }
});

// ---------------------------------------------------------------------------
// Live PG16 verification (skipped without DATABASE_URL — runs in CI postgres16 job)
// ---------------------------------------------------------------------------

const DATABASE_URL = process.env.DATABASE_URL?.trim() ?? '';
const MIGRATION_DATABASE_URL = process.env.MIGRATION_DATABASE_URL?.trim() || DATABASE_URL;
const PG_SKIP = DATABASE_URL ? false : 'DATABASE_URL not set (requires live PG16 + MIGRATION_DATABASE_URL || DATABASE_URL)';

const MIGRATION_035_PATH = path.resolve(
  process.cwd(),
  'db',
  'migrations',
  '035_v4_w110_app_runtime_trigger_fn_executes.sql'
);

/**
 * Trigger-invoked functions granted EXECUTE by 035. The first 5 are the W109-proven core
 * (login-path); the remaining 4 are the other trigger functions referenced by tables
 * app_runtime writes (session UPDATE paths, MFA step-up consume, GST serial +1).
 */
const W110_GRANTED_FUNCTIONS = [
  'lookup_session_user_role(UUID, UUID)',
  'ext038_guard_decision_insert()',
  'ext038_guard_proposal_insert()',
  'guard_bearer_session_insert()',
  'guard_cookie_session_insert()',
  'guard_bearer_session()',
  'guard_cookie_session()',
  'guard_step_up_grant()',
  'guard_gst_serial_counter()',
] as const;

test(
  '[W110-PG-01] live PG16: 035 double-apply idempotency + has_function_privilege EXECUTE on the W109-proven trigger functions',
  { skip: PG_SKIP },
  async () => {
    const sql = fs.readFileSync(MIGRATION_035_PATH, 'utf8');
    const { createPgPool } = await import('./db');
    const pool = createPgPool({ connectionString: MIGRATION_DATABASE_URL });
    try {
      await pool.query(sql);
      await pool.query(sql); // double-apply idempotency

      for (const fnSig of W110_GRANTED_FUNCTIONS) {
        const res = await pool.query(
          `SELECT has_function_privilege('app_runtime', 'atithi_product_v1.${fnSig}', 'EXECUTE') AS granted`
        );
        assert.equal(
          res.rows[0]?.granted,
          true,
          `app_runtime must hold EXECUTE on atithi_product_v1.${fnSig} (trigger-invoked on app_runtime-writable tables)`
        );
      }

      // Least-privilege tripwire: EXECUTE only — the migration must never open table
      // mutation surfaces (no DELETE/TRUNCATE anywhere it touches).
      const del = await pool.query(
        `SELECT COUNT(*)::int AS n
           FROM information_schema.role_table_grants
          WHERE grantee = 'app_runtime' AND privilege_type IN ('DELETE', 'TRUNCATE')
            AND table_schema = 'atithi_product_v1'
            AND table_name IN ('sessions', 'cookie_sessions', 'admin_step_up_grants', 'gst_serial_counters',
                               'ext038_ops_records', 'ext038_governance_proposals', 'ext038_governance_decisions')`
      );
      assert.equal(
        del.rows[0]?.n,
        0,
        'app_runtime must hold zero DELETE/TRUNCATE table grants (least-privilege invariant)'
      );
    } finally {
      await pool.end();
    }
  }
);

test(
  '[W110-PG-02] live PG16: app_runtime login-path session/cookie INSERT + activity UPDATE pass (SQLSTATE 42501 -> 403 at login is closed)',
  { skip: PG_SKIP },
  async (t) => {
    const { createPgPool } = await import('./db');
    const pool = createPgPool({ connectionString: MIGRATION_DATABASE_URL });
    const tenantId = '77777777-7777-4777-8777-777777777777';
    const userId = '88888888-8888-4888-8888-888888888811';
    // Fresh per-run digests keep re-runs idempotent under the sessions/cookie_sessions
    // UNIQUE (tenant_id, token_hash) / UNIQUE (session_digest) constraints.
    const tokenHash = crypto.createHash('sha256').update(`w110-mount-bearer-${crypto.randomUUID()}`).digest('hex');
    const cookieDigest = crypto.createHash('sha256').update(`w110-mount-cookie-${crypto.randomUUID()}`).digest('hex');
    try {
      const client = await pool.connect();
      try {
        // Seed the FK targets as the migration/owner role; skip cleanly when the URL is
        // the restricted runtime role without seed privileges.
        try {
          await client.query(
            `INSERT INTO atithi_product_v1.users (tenant_id,id,email,role,display_name,password_hash)
             VALUES ($1,$2,'w110-mount-worker@test.invalid','WORKER','W110 Mount Worker','scrypt$mount')
             ON CONFLICT (tenant_id,id) DO NOTHING`,
            [tenantId, userId]
          );
        } catch (err) {
          t.skip(`seed requires a privileged MIGRATION_DATABASE_URL (got: ${(err as Error).message.slice(0, 80)})`);
          return;
        }

        await client.query('BEGIN');
        try {
          // Switch to the restricted runtime role inside the tx — the exact identity the
          // live server uses for session writes.
          try {
            await client.query('SET LOCAL ROLE app_runtime');
          } catch (err) {
            t.skip(`SET LOCAL ROLE app_runtime requires a privileged connection (got: ${(err as Error).message.slice(0, 80)})`);
            return;
          }
          await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);

          // 1. Login-path bearer session INSERT — fires trg_sessions_guard_insert ->
          //    guard_bearer_session_insert() -> lookup_session_user_role(). Before W110
          //    this raised SQLSTATE 42501, which productApi maps to 403 at login.
          await client.query(
            `INSERT INTO atithi_product_v1.sessions
               (tenant_id,jti,user_id,token_hash,audience,expires_at,created_at,last_seen_at,idle_expires_at)
             VALUES ($1,$2,$3,$4,'product-v1',now() + interval '1 hour',now(),now(),now() + interval '29 minutes')`,
            [tenantId, crypto.randomUUID(), userId, tokenHash]
          );

          // 2. Cookie session INSERT — fires trg_cookie_sessions_guard_insert ->
          //    guard_cookie_session_insert() + guard_cookie_session_role_match().
          await client.query(
            `INSERT INTO atithi_product_v1.cookie_sessions
               (session_digest,tenant_id,user_id,role,idle_expires_at,absolute_expires_at)
             VALUES ($1,$2,$3,'WORKER',now() + interval '29 minutes',now() + interval '8 hours')`,
            [cookieDigest, tenantId, userId]
          );

          // 3. Activity UPDATE — fires trg_sessions_guard_update -> guard_bearer_session().
          //    Every authenticated request performs this update; before W110 it raised
          //    42501 on live PG16.
          await client.query(
            `UPDATE atithi_product_v1.sessions
                SET last_seen_at = now()
              WHERE tenant_id = $1 AND token_hash = $2`,
            [tenantId, tokenHash]
          );

          await client.query('COMMIT');
        } catch (err) {
          await client.query('ROLLBACK');
          throw err;
        }
      } finally {
        client.release();
      }
    } finally {
      await pool.end();
    }
  }
);

test(
  '[W110-PG-03] live PG16: waveD/waveJ/waveN login-path preconditions hold (EXECUTE on every function the runtime role touches at login)',
  { skip: PG_SKIP },
  async () => {
    const { createPgPool } = await import('./db');
    const pool = createPgPool({ connectionString: DATABASE_URL });
    try {
      // login_user_for_login + cookie digest lookup + tenant guard are the three
      // SECURITY-level hops at login; the trigger guards were the missing fourth hop
      // proven by W109 and granted by 035 (checked in W110-PG-01).
      for (const fnSig of ['lookup_user_for_login(TEXT)', 'lookup_cookie_session_by_digest(TEXT)', 'require_tenant_id()']) {
        const res = await pool.query(
          `SELECT has_function_privilege('app_runtime', 'atithi_product_v1.${fnSig}', 'EXECUTE') AS granted`
        );
        assert.equal(
          res.rows[0]?.granted,
          true,
          `app_runtime must hold EXECUTE on ${fnSig} for the waveD/waveJ/waveN login path`
        );
      }
    } finally {
      await pool.end();
    }
  }
);
