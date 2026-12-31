/**
 * AtithiOps V15.10 — PACK-W80: v4FinalWorkerOpsApi mount contract (server/index.ts).
 *
 * Proves that mounting `handleV4FinalWorkerOpsRequest` in server/index.ts closes the
 * `/api/v1/final-ops/worker/*` hole:
 *   - EVERY unauthenticated request under the prefix returns a ROUTER-OWNED
 *     `401 {ok:false, code:'UNAUTHORIZED'}` (auth-first ordering inside the router —
 *     never the generic product-shell catch-all, and never a DB touch).
 *   - The mount matches the existing v4ReportsExportsApi / financeControlsApi pattern:
 *     fail-closed `503 DB_UNAVAILABLE` when no PostgreSQL pool is configured.
 *   - Real-PG16 regression (DATABASE_URL-gated, PG-xx precedent): an AUTHENTICATED WORKER
 *     session hitting an unmounted route previously fell through `handleProductApiRequest`
 *     to the final `404 NOT_FOUND` catch-all (verified against baseline 56e9898). After the
 *     mount the request is owned by the worker router (non-404, fail-closed pool/role gate
 *     or a real business response).
 *   - Tripwires: the sibling `v4Final*` routers (admin/agency/buyer) are still UNMOUNTED
 *     (TOP-3 RISK): unauthenticated siblings return the generic product-shell catch-all
 *     401 shape `{error:'UNAUTHORIZED'}` (no ok/code), authenticated siblings still 404.
 *     When those routers get mounted, their shapes change — flip the tripwires then.
 *
 * Zero PostgreSQL dependency for [W80-M-01..07]: the fake pool throws on ANY use, so a
 * green run also proves the unauthenticated 401 path never reaches the database.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createAtithiOpsServer, type ServerConfig } from './index';
import type { QueryablePool } from './db';
import { V4_FINAL_WORKER_OPS_PREFIX } from './v4FinalWorkerOpsApi';
import { signProductSessionToken, hashToken, PRODUCT_TOKEN_AUDIENCE, PRODUCT_TOKEN_TYPE } from './productApi';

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

async function withServer(
  config: ServerConfig,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const server = createAtithiOpsServer(config);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

const WORKER_ROUTES = [
  'overview',
  'shift-ops',
  'availability',
  'qualifications',
  'support-tickets',
  'preferences',
  'past-shifts',
] as const;

test('[W80-M-01] GET /api/v1/final-ops/worker/overview unauthenticated -> router-owned 401 UNAUTHORIZED (never 404)', async () => {
  await withServer({ pgPool: deadPool, nodeEnv: 'test' }, async (base) => {
    const res = await fetch(`${base}${V4_FINAL_WORKER_OPS_PREFIX}overview`);
    assert.equal(res.status, 401, `expected 401, got ${res.status}`);
    assert.equal(res.headers.get('content-type'), 'application/json; charset=utf-8');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    const body = (await res.json()) as { ok: boolean; code: string; error: string };
    assert.equal(body.ok, false, 'router-owned shape (ok:false) — not the product-shell catch-all');
    assert.equal(body.code, 'UNAUTHORIZED');
    assert.equal(typeof body.error, 'string');
  });
});

test('[W80-M-02] every GET list route under /api/v1/final-ops/worker/ returns 401 unauthenticated', async () => {
  await withServer({ pgPool: deadPool, nodeEnv: 'test' }, async (base) => {
    for (const route of WORKER_ROUTES) {
      const res = await fetch(`${base}${V4_FINAL_WORKER_OPS_PREFIX}${route}`);
      assert.equal(res.status, 401, `GET ${route} must be 401, got ${res.status}`);
      const body = (await res.json()) as { ok: boolean; code: string };
      assert.equal(body.ok, false);
      assert.equal(body.code, 'UNAUTHORIZED');
    }
  });
});

test('[W80-M-03] POST /api/v1/final-ops/worker/shift-ops unauthenticated -> 401 (mutation path also gated)', async () => {
  await withServer({ pgPool: deadPool, nodeEnv: 'test' }, async (base) => {
    const res = await fetch(`${base}${V4_FINAL_WORKER_OPS_PREFIX}shift-ops`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idempotencyKey: 'w80-mount-test-0001' }),
    });
    assert.equal(res.status, 401, `POST shift-ops must be 401, got ${res.status}`);
    const body = (await res.json()) as { ok: boolean; code: string };
    assert.equal(body.ok, false);
    assert.equal(body.code, 'UNAUTHORIZED');
  });
});

test('[W80-M-04] unknown subpath under the mounted prefix still 401 (auth runs before subpath routing)', async () => {
  await withServer({ pgPool: deadPool, nodeEnv: 'test' }, async (base) => {
    const res = await fetch(`${base}${V4_FINAL_WORKER_OPS_PREFIX}no-such-endpoint`);
    assert.equal(res.status, 401, `unknown subpath must be 401 (prefix-level auth gate), got ${res.status}`);
    const body = (await res.json()) as { code: string };
    assert.equal(body.code, 'UNAUTHORIZED');
  });
});

test('[W80-M-05] invalid Bearer token -> 401 UNAUTHORIZED fail-closed (HMAC rejected before any DB reach)', async () => {
  await withServer(
    { pgPool: deadPool, productSessionSecret: 'w80-mount-test-product-session-secret', nodeEnv: 'test' },
    async (base) => {
      const res = await fetch(`${base}${V4_FINAL_WORKER_OPS_PREFIX}overview`, {
        headers: { Authorization: 'Bearer not-a-real-token' },
      });
      assert.equal(res.status, 401, `garbage bearer token must be 401, got ${res.status}`);
      const body = (await res.json()) as { ok: boolean; code: string };
      assert.equal(body.ok, false);
      assert.equal(body.code, 'UNAUTHORIZED');
    }
  );
});

test('[W80-M-06] fail-closed 503 DB_UNAVAILABLE without a pgPool (mount-pattern parity with finance-controls / reports-exports)', async () => {
  // databaseUrl:'' neutralizes an ambient DATABASE_URL so this boot is genuinely pool-less.
  await withServer({ databaseUrl: '', nodeEnv: 'test' }, async (base) => {
    const res = await fetch(`${base}${V4_FINAL_WORKER_OPS_PREFIX}overview`);
    assert.equal(res.status, 503, `pool-less boot must fail closed with 503, got ${res.status}`);
    const body = (await res.json()) as { ok: boolean; error: string; code: string };
    assert.equal(body.ok, false);
    assert.equal(body.error, 'DB_UNAVAILABLE');
    assert.equal(body.code, 'DB_UNAVAILABLE');
  });
});

test('[W80-M-07] TRIPWIRE FLIPPED (PACK-W110): sibling v4Final* routers are now MOUNTED and answer with the router-owned 401 shape (ok:false + code)', async () => {
  await withServer({ pgPool: deadPool, nodeEnv: 'test' }, async (base) => {
    for (const sibling of ['admin', 'agency', 'buyer']) {
      const res = await fetch(`${base}/api/v1/final-ops/${sibling}/overview`);
      assert.equal(res.status, 401, `mounted sibling /api/v1/final-ops/${sibling}/* is owned by its router, got ${res.status}`);
      const body = (await res.json()) as { ok?: boolean; code?: string; error?: string };
      assert.equal(body.ok, false, `sibling ${sibling} is mounted by PACK-W110 — the router-owned ok field must be present`);
      assert.equal(body.code, 'UNAUTHORIZED', `sibling ${sibling} is mounted by PACK-W110 — the router-owned code field must be present (the generic catch-all carried it in error)`);
      assert.equal(typeof body.error, 'string');
    }
  });
});

// ---------------------------------------------------------------------------
// Real-PG16 regression (PG-xx precedent: skipped without DATABASE_URL).
// Proves the AUTHENTICATED-principal 404 catch is closed by the mount.
// ---------------------------------------------------------------------------
const DATABASE_URL = process.env.DATABASE_URL?.trim() ?? '';
const PG_SKIP = DATABASE_URL ? false : 'DATABASE_URL not set (runs in CI postgres16 job)';

const W80_TENANT = '77777777-7777-4777-8777-777777777777';
const W80_WORKER_USER = '88888888-8888-4888-8888-888888888801';
const W80_ADMIN_USER = '88888888-8888-4888-8888-888888888802';
const W80_PRODUCT_SECRET = 'w80-mount-real-pg-product-session-secret';

interface MintedSession {
  token: string;
  jti: string;
}

function mintSession(role: 'WORKER' | 'ADMIN', userId: string): MintedSession {
  const iat = Math.floor(Date.now() / 1000);
  const jti = crypto.randomUUID();
  const token = signProductSessionToken(
    {
      sub: userId,
      tenantId: W80_TENANT,
      role,
      aud: PRODUCT_TOKEN_AUDIENCE,
      typ: PRODUCT_TOKEN_TYPE,
      jti,
      iat,
      exp: iat + 3600,
    },
    W80_PRODUCT_SECRET
  );
  return { token, jti };
}

async function seedRealPgSessions(pool: QueryablePool): Promise<MintedSession[]> {
  // Idempotent seed; DB-side append-only/idle-cap guards are respected (fresh jti per run,
  // WORKER idle cap 29 min, ADMIN idle cap 14 min, 1h token TTL within the 8h absolute cap).
  await pool.query(
    `INSERT INTO atithi_product_v1.users (tenant_id,id,email,role,display_name,password_hash)
     VALUES ($1,$2,'w80-mount-worker@test.invalid','WORKER','W80 Mount Worker','scrypt$mount'),
            ($1,$3,'w80-mount-admin@test.invalid','ADMIN','W80 Mount Admin','scrypt$mount')
     ON CONFLICT (tenant_id,id) DO NOTHING`,
    [W80_TENANT, W80_WORKER_USER, W80_ADMIN_USER]
  );
  const sessions: Array<{ session: MintedSession; userId: string; idleMin: number }> = [
    { session: mintSession('WORKER', W80_WORKER_USER), userId: W80_WORKER_USER, idleMin: 29 },
    { session: mintSession('ADMIN', W80_ADMIN_USER), userId: W80_ADMIN_USER, idleMin: 14 }, // ADMIN sessions are capped at 15 min by 033c guard
  ];
  for (const { session, userId, idleMin } of sessions) {
    await pool.query(
      `INSERT INTO atithi_product_v1.sessions
         (tenant_id,jti,user_id,token_hash,audience,expires_at,created_at,last_seen_at,idle_expires_at)
       VALUES ($1,$2,$3,$4,'product-v1',to_timestamp($5),now(),now(),now() + make_interval(mins => $6))
       ON CONFLICT (tenant_id,jti) DO NOTHING`,
      [W80_TENANT, session.jti, userId, hashToken(session.token), Math.floor(Date.now() / 1000) + 3600, idleMin]
    );
  }
  return sessions.map((s) => s.session);
}

test('[W80-M-08] real PG16: authenticated WORKER on /api/v1/final-ops/worker/overview is router-owned (mount closed the 404 catch)', { skip: PG_SKIP }, async (t) => {
  const { createPgPool } = await import('./db');
  const pool = createPgPool({ connectionString: DATABASE_URL });
  const server = createAtithiOpsServer({ pgPool: pool, productSessionSecret: W80_PRODUCT_SECRET, nodeEnv: 'test' });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  try {
    let sessions: MintedSession[];
    try {
      sessions = await seedRealPgSessions(pool);
    } catch (err) {
      t.skip(`seed requires a privileged DATABASE_URL (got: ${(err as Error).message.slice(0, 80)})`);
      return;
    }
    const res = await fetch(`http://127.0.0.1:${port}${V4_FINAL_WORKER_OPS_PREFIX}overview`, {
      headers: { Authorization: `Bearer ${sessions[0].token}` },
    });
    const body = (await res.json()) as { ok?: boolean; code?: string; error?: string };
    assert.notEqual(
      res.status,
      404,
      `authenticated WORKER must never hit the 404 catch-all on the mounted prefix (body: ${JSON.stringify(body)})`
    );
    assert.notEqual(res.status, 401, 'authenticated WORKER session must pass the auth gate');
    assert.notEqual(
      body.ok ?? body.code,
      undefined,
      'response must be router-owned (ok/code fields), not the product-shell catch-all'
    );
    // On a restricted app_runtime DATABASE_URL the handler proceeds to real business logic
    // (2xx/4xx); on a superuser/unprovisioned role the router fails closed with 503.
    // Both prove the mount; only 404 would regress it.
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await pool.end();
  }
});

test('[W80-M-09] real PG16 TRIPWIRE FLIPPED (PACK-W110): authenticated ADMIN on mounted /api/v1/final-ops/admin/overview is router-owned (never the generic catch-all)', { skip: PG_SKIP }, async (t) => {
  const { createPgPool } = await import('./db');
  const pool = createPgPool({ connectionString: DATABASE_URL });
  const server = createAtithiOpsServer({ pgPool: pool, productSessionSecret: W80_PRODUCT_SECRET, nodeEnv: 'test' });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  try {
    let sessions: MintedSession[];
    try {
      sessions = await seedRealPgSessions(pool);
    } catch (err) {
      t.skip(`seed requires a privileged DATABASE_URL (got: ${(err as Error).message.slice(0, 80)})`);
      return;
    }
    const res = await fetch(`http://127.0.0.1:${port}/api/v1/final-ops/admin/overview`, {
      headers: { Authorization: `Bearer ${sessions[1].token}` },
    });
    const body = (await res.json()) as { ok?: boolean; code?: string; error?: string };
    // PACK-W110 mounted the admin router: the unknown admin subpath is answered by the
    // router itself (router-owned 404 body), never by the product-shell 404 catch-all.
    assert.equal(res.status, 404, 'unknown admin subpath stays 404 but must be router-owned after the W110 mount');
    assert.equal(body.ok, false, 'router-owned ok:false must be present (generic catch-all had no ok field)');
    assert.equal(body.code, 'NOT_FOUND', 'router-owned code NOT_FOUND must be present (generic catch-all only had error)');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await pool.end();
  }
});
