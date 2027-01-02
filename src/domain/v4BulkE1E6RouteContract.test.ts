/**
 * [V4-B14R] CPO Ruling #018 — live route-reachability + RBAC contract for the bulk +6 cohort (E1–E6).
 *
 * Unit/mount tests prove the shell *calls* a path. They cannot prove the path exists. This suite boots the
 * real AtithiOps request listener (`createAtithiOpsServer`, no network mocks, in-memory product repository,
 * no `DATABASE_URL`) and drives every route `src/domain/v4bulk/bulkWiredClients.ts` can issue, asserting
 * against observed behaviour:
 *
 *   R-01 the client's frozen route table is exactly the six promoted destinations, and its surface map
 *        agrees with the manifest row's surface;
 *   R-02 registration: anonymous GET is 401 and a cookie-authenticated owning-role GET is never 404/405 and
 *        never the router's `BINDING_NOT_IMPLEMENTED` marker — without a database the mounted code answers
 *        503 `DB_UNAVAILABLE`, which is a live answer from the real handler, not a stub;
 *   R-03 strict RBAC: every cross-role caller gets 403, and the Wave C handler's cookie-only contract is
 *        pinned (a Bearer token is refused with 403 even for the owning role);
 *   R-04 method contract: the two `/api/v1/pending/*` readers are GET-only (405 + `Allow: GET`), and a Wave C
 *        write attempt is refused before any data access — never 2xx;
 *   R-05 non-vacuity: unregistered siblings under the SAME prefixes are distinguished (404 for the pending
 *        router, `BINDING_NOT_IMPLEMENTED` for the Wave C router), so R-02 cannot pass on a harness where
 *        every path 404s;
 *   R-06 fail-closed: no cohort route answers 200 without a database, every refusal is a JSON envelope with
 *        `ok:false` and a stable machine code, and no money field ever appears in a refusal body.
 *
 * Nothing here upgrades a destination to VERIFIED: `verificationStatus` stays UNVERIFIED until the browser +
 * PG16 acceptance run lands (`e2e/v4BulkE1E6RealWiring.spec.ts`, `scripts/check-verification-evidence.mjs`).
 *
 * Placement: this is a backend suite, but it lives in `src/domain/` because `server/` is a `FROZEN_PATHS`
 * entry in `scripts/check-ui-rollout-gates.mjs` and that allowlist is exact-path — a NEW file under
 * `server/` trips the FROZEN PATHS GATE, and the gate script itself must not be edited. Importing
 * `server/*` from a `src/domain/*.test.ts` is the established precedent
 * (`src/domain/waveCLocaleDraftPreserver.test.ts:12`, `src/domain/waveIWorkerFeeSchema.test.ts:10`).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createAtithiOpsServer } from '../../server/index.ts';
import { buildNewCookieSession, SESSION_COOKIE_NAME } from '../../server/cookieSession.ts';
import {
  PRODUCT_TOKEN_AUDIENCE,
  PRODUCT_TOKEN_TYPE,
  createInMemoryProductRepository,
  hashPassword,
  hashToken,
  signProductSessionToken,
  type DevSeedUserSpec,
  type ProductRole,
} from '../../server/productApi.ts';
import { BULK_WIRED_ROUTES, BULK_WIRED_SURFACE } from './v4bulk/bulkWiredClients.ts';
import { NAVIGATION_MODULES_BY_SURFACE } from '../navigation/manifest.ts';

const TEST_PRODUCT_SECRET = 'bulk-e1e6-route-contract-secret-0123456789ab';
const TEST_SESSION_SECRET = 'bulk-e1e6-session-secret-0123456789abcdef';

const TENANT = 'f1000000-0000-4000-8000-0000000000e1';
const USERS: Record<ProductRole, string> = {
  ADMIN: 'a1000000-0000-4000-8000-000000000b14',
  BUYER: 'b2000000-0000-4000-8000-000000000b14',
  AGENCY: 'c3000000-0000-4000-8000-000000000b14',
  WORKER: 'd4000000-0000-4000-8000-000000000b14',
};

type CohortEntry = {
  readonly id: string;
  readonly route: string;
  readonly role: ProductRole;
  readonly family: 'pending' | 'wave-c';
};

/** destinationId -> route path + owning role, exactly as the shipped client freezes it. */
const COHORT: readonly CohortEntry[] = [
  { id: 'buyer.invoices.payment-status', route: '/api/v1/pending/buyer/invoices/payment-status', role: 'BUYER', family: 'pending' },
  { id: 'agency.settlements.summary', route: '/api/v1/pending/agency/settlements/summary', role: 'AGENCY', family: 'pending' },
  { id: 'worker.earnings.overtime', route: '/api/v1/wave-c-bindings/worker/earnings/overtime', role: 'WORKER', family: 'wave-c' },
  { id: 'worker.earnings.history', route: '/api/v1/wave-c-bindings/worker/earnings/history', role: 'WORKER', family: 'wave-c' },
  { id: 'agency.settlements.holds', route: '/api/v1/wave-c-bindings/agency/settlements/holds', role: 'AGENCY', family: 'wave-c' },
  { id: 'buyer.disputes.sla-status', route: '/api/v1/wave-c-bindings/buyer/disputes/sla-status', role: 'BUYER', family: 'wave-c' },
];

const ALL_ROLES: readonly ProductRole[] = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'];
const isNotRegistered = (status: number) => status === 404 || status === 405;

type Harness = {
  baseUrl: string;
  cookie(role: ProductRole): Promise<string>;
  bearer(role: ProductRole): Promise<string>;
  call(input: {
    pathname: string;
    method?: string;
    cookie?: string;
    bearer?: string;
  }): Promise<{ status: number; body: Record<string, unknown>; allow: string | null; contentType: string | null }>;
  close(): Promise<void>;
};

async function createHarness(): Promise<Harness> {
  const passwordHash = hashPassword('BulkE1E6RoutePass!1');
  const seedUsers: DevSeedUserSpec[] = ALL_ROLES.map((role) => ({
    id: USERS[role],
    tenantId: TENANT,
    email: `${role.toLowerCase()}@b14.local`,
    role,
    displayName: `B14 ${role}`,
    propertyId: role === 'BUYER' ? 'prop_b14_1' : null,
    passwordHash,
  }));
  const repo = createInMemoryProductRepository({ seedUsers });
  const server = createAtithiOpsServer({
    productRepository: repo,
    productSessionSecret: TEST_PRODUCT_SECRET,
    sessionSecret: TEST_SESSION_SECRET,
    nodeEnv: 'test',
    logLevel: 'silent',
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const cookies = new Map<string, string>();
  const cookie = async (role: ProductRole): Promise<string> => {
    const cached = cookies.get(role);
    if (cached) return cached;
    const issued = buildNewCookieSession({
      userId: USERS[role],
      tenantId: TENANT,
      role,
      secret: TEST_PRODUCT_SECRET,
      nowMs: Date.now(),
    });
    await repo.createCookieSession(issued.record);
    const header = `${SESSION_COOKIE_NAME}=${encodeURIComponent(issued.rawToken)}`;
    cookies.set(role, header);
    return header;
  };

  const bearer = async (role: ProductRole): Promise<string> => {
    const jti = crypto.randomUUID();
    const nowSec = Math.floor(Date.now() / 1000);
    const token = signProductSessionToken(
      {
        sub: USERS[role],
        tenantId: TENANT,
        role,
        jti,
        aud: PRODUCT_TOKEN_AUDIENCE,
        typ: PRODUCT_TOKEN_TYPE,
        iat: nowSec,
        exp: nowSec + 3600,
      },
      TEST_PRODUCT_SECRET
    );
    await repo.createSession({
      tenantId: TENANT,
      jti,
      userId: USERS[role],
      tokenHash: hashToken(token),
      audience: PRODUCT_TOKEN_AUDIENCE,
      expiresAt: new Date((nowSec + 3600) * 1000).toISOString(),
      revokedAt: null,
      createdAt: new Date(nowSec * 1000).toISOString(),
    });
    return token;
  };

  const call: Harness['call'] = async ({ pathname, method = 'GET', cookie: cookieHeader, bearer: token }) => {
    const res = await fetch(`${baseUrl}${pathname}`, {
      method,
      redirect: 'manual',
      headers: {
        accept: 'application/json',
        origin: baseUrl,
        ...(cookieHeader ? { cookie: cookieHeader } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
    });
    const text = await res.text();
    let body: Record<string, unknown> = {};
    try {
      body = JSON.parse(text) as Record<string, unknown>;
    } catch {
      body = { _raw: text.slice(0, 200) };
    }
    return {
      status: res.status,
      body,
      allow: res.headers.get('allow'),
      contentType: res.headers.get('content-type'),
    };
  };

  return {
    baseUrl,
    cookie,
    bearer,
    call,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

async function withHarness(run: (h: Harness) => Promise<void>): Promise<void> {
  const harness = await createHarness();
  try {
    await run(harness);
  } finally {
    await harness.close();
  }
}

const code = (body: Record<string, unknown>): string => String(body.code ?? body.error ?? '');

test('[V4-B14R-01] the client route table is exactly the six promoted destinations, and agrees with the manifest', () => {
  const entries = Object.entries(BULK_WIRED_ROUTES);
  assert.equal(entries.length, 6, 'the cohort is exactly six routes');
  const bySurface = NAVIGATION_MODULES_BY_SURFACE as unknown as Record<
    string,
    { destinations: { id: string; deliveryStatus: string; surface?: string }[] }[]
  >;
  for (const { id, route, role, family } of COHORT) {
    assert.equal(BULK_WIRED_ROUTES[id as keyof typeof BULK_WIRED_ROUTES], route, `${id}: client route drifted`);
    assert.equal(BULK_WIRED_SURFACE[id as keyof typeof BULK_WIRED_SURFACE], role, `${id}: client surface drifted`);
    const rows = Object.values(bySurface)
      .flatMap((mod) => mod.flatMap((m) => m.destinations))
      .filter((d) => d.id === id);
    assert.equal(rows.length, 1, `${id}: exactly one manifest row must exist`);
    assert.equal(rows[0].deliveryStatus, 'WIRED', `${id}: the manifest row must be WIRED for a mounted route`);
    assert.ok(
      route.startsWith(family === 'pending' ? '/api/v1/pending/' : '/api/v1/wave-c-bindings/'),
      `${id}: ${route} does not belong to its declared handler family`
    );
  }
  for (const [, route] of entries) {
    assert.match(route, /^\/api\/v1\/(pending|wave-c-bindings)\/[a-z0-9/-]+$/, `${route}: must be an absolute mounted path`);
    assert.doesNotMatch(route, /mock|stub|fake|demo|fixture|placeholder/i, `${route}: no mock endpoint in a WIRED cohort`);
  }
});

test('[V4-B14R-02] every client route is registered on the live listener (never 404/405, never unimplemented)', async () => {
  await withHarness(async (h) => {
    for (const { id, route, role } of COHORT) {
      const anon = await h.call({ pathname: route });
      assert.equal(isNotRegistered(anon.status), false, `${id}: anonymous GET ${route} -> ${anon.status}; the route is not mounted`);
      assert.equal(anon.status, 401, `${id}: anonymous GET ${route} must be 401, got ${anon.status} ${code(anon.body)}`);

      const own = await h.call({ pathname: route, cookie: await h.cookie(role) });
      assert.equal(isNotRegistered(own.status), false, `${id}: ${role} GET ${route} -> ${own.status}; the route is not mounted`);
      assert.notEqual(code(own.body), 'BINDING_NOT_IMPLEMENTED', `${id}: ${route} has no Wave C binding implemented`);
      assert.notEqual(code(own.body), 'NOT_FOUND', `${id}: ${route} resolved to a not-found handler`);
      assert.notEqual(own.status, 403, `${id}: the owning role ${role} must pass RBAC, got 403 ${code(own.body)}`);
      assert.notEqual(own.status, 401, `${id}: a cookie-authenticated ${role} must not be treated as anonymous`);
      assert.equal(own.status, 503, `${id}: with no database the mounted handler must fail closed with 503, got ${own.status} ${code(own.body)}`);
      assert.match(code(own.body), /DB_UNAVAILABLE/, `${id}: expected a DB_UNAVAILABLE code, got ${code(own.body)}`);
    }
  });
});

test('[V4-B14R-03] strict RBAC: cross-role callers get 403, and the Wave C routes are cookie-only', async () => {
  await withHarness(async (h) => {
    for (const { id, route, role, family } of COHORT) {
      for (const other of ALL_ROLES.filter((r) => r !== role && r !== 'ADMIN')) {
        const res = await h.call({ pathname: route, cookie: await h.cookie(other) });
        assert.equal(res.status, 403, `${id}: ${other} GET ${route} must be 403, got ${res.status} ${code(res.body)}`);
        const body = JSON.stringify(res.body);
        assert.doesNotMatch(
          body,
          /taxable_paise|total_paise|gst_paise|workerFeePaise|invoiceNumber|nextCursor/,
          `${id}: a 403 body must never carry money or page fields (${body.slice(0, 120)})`
        );
      }
      if (family === 'wave-c') {
        // src/domain/waveCClient.ts authenticates with the host-only session cookie. A bearer token must not
        // be an alternative door into the same rows (server/waveCE2eApi.ts:122 authMethod !== 'cookie').
        const viaBearer = await h.call({ pathname: route, bearer: await h.bearer(role) });
        assert.equal(viaBearer.status, 403, `${id}: ${route} must refuse Bearer auth, got ${viaBearer.status}`);
        assert.match(code(viaBearer.body), /FORBIDDEN/, `${id}: expected FORBIDDEN for bearer auth, got ${code(viaBearer.body)}`);
      }
    }
  });
});

test('[V4-B14R-04] method contract: pending readers are GET-only (405 + Allow), Wave C writes are refused before data access', async () => {
  await withHarness(async (h) => {
    for (const { id, route, role, family } of COHORT) {
      const post =
        family === 'pending'
          ? await h.call({ pathname: route, method: 'POST', bearer: await h.bearer(role) })
          : await h.call({ pathname: route, method: 'POST', cookie: await h.cookie(role) });
      // Checked before the narrowing assertion so "never a success" is asserted on the raw status.
      assert.ok(post.status !== 200 && post.status !== 201, `${id}: POST ${route} must never succeed on a read cohort route`);
      assert.ok(
        post.status === 405 || post.status === 403,
        `${id}: POST ${route} must be refused outright, got ${post.status} ${code(post.body)}`
      );
      if (family === 'pending') {
        assert.equal(post.status, 405, `${id}: pending reader POST must be 405, got ${post.status}`);
        assert.ok(post.allow && /GET/.test(post.allow), `${id}: 405 must advertise Allow: GET, got ${post.allow}`);
        assert.match(code(post.body), /METHOD_NOT_ALLOWED/, `${id}: expected METHOD_NOT_ALLOWED, got ${code(post.body)}`);
      } else {
        // CSRF is validated ahead of the method list, so a cookie POST is a 403 CSRF_INVALID — still a refusal.
        assert.match(code(post.body), /CSRF_INVALID|METHOD_NOT_ALLOWED/, `${id}: unexpected Wave C POST refusal ${code(post.body)}`);
      }
      const del = await h.call({ pathname: route, method: 'DELETE', bearer: await h.bearer(role) });
      assert.ok(del.status === 403 || del.status === 405, `${id}: DELETE must not be served, got ${del.status} ${code(del.body)}`);
    }
  });
});

test('[V4-B14R-05] non-vacuity: unregistered siblings under the same prefixes ARE distinguished', async () => {
  await withHarness(async (h) => {
    // The pending routers 404 a destination they do not implement, with a role-shaped prefix that would
    // otherwise look mountable.
    for (const ghost of [
      '/api/v1/pending/worker/earnings/not-a-destination',
      '/api/v1/pending/buyer/invoices/not-a-destination',
      '/api/v1/pending/agency/settlements/not-a-destination',
    ]) {
      const res = await h.call({ pathname: ghost, cookie: await h.cookie('ADMIN') });
      assert.equal(res.status, 404, `${ghost}: a pending ghost route must 404, got ${res.status} ${code(res.body)}`);
    }
    // The Wave C router answers with its own explicit unimplemented marker.
    for (const ghost of [
      '/api/v1/wave-c-bindings/worker/earnings/not-a-destination',
      '/api/v1/wave-c-bindings/agency/settlements/not-a-destination',
      '/api/v1/wave-c-bindings/buyer/disputes/not-a-destination',
    ]) {
      const res = await h.call({ pathname: ghost, cookie: await h.cookie('WORKER') });
      assert.equal(
        code(res.body),
        'BINDING_NOT_IMPLEMENTED',
        `${ghost}: expected the router's unimplemented marker, got ${res.status} ${code(res.body)}`
      );
    }
    // Same auth context as R-02: an unregistered path 404s where every cohort route reached its handler.
    // Without this, a harness whose every path 404s would make R-02 pass vacuously.
    const unknown = await h.call({
      pathname: '/api/v1/b14-route-contract/does-not-exist',
      cookie: await h.cookie('ADMIN'),
    });
    assert.equal(unknown.status, 404, `an authenticated unknown path must 404, got ${unknown.status} ${code(unknown.body)}`);

    // Positive control: this harness CAN answer 200, so R-06's "never 200 without a database" is a real
    // refusal-to-serve, not an artefact of a server that only ever fails.
    const session = await h.call({ pathname: '/api/v1/auth/session', bearer: await h.bearer('ADMIN') });
    assert.equal(session.status, 200, `the session probe must answer 200, got ${session.status} ${code(session.body)}`);
  });
});

test('[V4-B14R-06] fail closed with no database: no 200, no synthetic rows, JSON envelope with a stable code', async () => {
  await withHarness(async (h) => {
    for (const { id, route, role } of COHORT) {
      const res = await h.call({ pathname: route, cookie: await h.cookie(role) });
      assert.notEqual(res.status, 200, `${id}: without a database the route must not answer 200 — that would be synthetic data`);
      assert.equal(res.body.ok, false, `${id}: a refusal envelope must say ok:false (${JSON.stringify(res.body).slice(0, 120)})`);
      assert.match(code(res.body), /^[A-Z0-9_]+$/, `${id}: the machine code must be stable SCREAMING_SNAKE, got ${code(res.body)}`);
      assert.match(String(res.contentType ?? ''), /application\/json/, `${id}: must answer JSON, never an HTML fallback page`);
      assert.equal(res.body._raw, undefined, `${id}: non-JSON body leaked (${String(res.body._raw).slice(0, 80)})`);
      // Zero mock fallbacks: a failure envelope may not smuggle a page of rows.
      assert.equal(Array.isArray(res.body.items) && (res.body.items as unknown[]).length > 0, false, `${id}: a refusal must not carry items[]`);
      assert.equal(res.body.nextCursor, undefined, `${id}: a refusal must not carry a cursor`);
    }
  });
});
