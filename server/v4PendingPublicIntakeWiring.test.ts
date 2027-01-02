/**
 * [BATCH-15-PRECURSOR] The public intake destinations must advertise the route the server actually answers.
 *
 * `server/v4PendingPublicApi.ts` published `intakeRoute: '/api/v1/public/intake/demo'` for
 * `public.hotels.demo`. That path never existed - the anonymous intake surface is
 * POST /api/v1/public/demo-requests and POST /api/v1/public/support-tickets
 * (server/gm25/gm25PublicIntakeRoutes.ts GM25_PUBLIC_DEMO_ROUTE / GM25_PUBLIC_SUPPORT_ROUTE) - so any
 * consumer reading the catalogue metadata (operator docs, a future form, an integrator) was pointed at a
 * dead path while the real, CSRF-guarded route went unadvertised. Dead metadata is how "wired" claims rot:
 * the client that IS wired (src/components/gm25/Gm25PublicRoute.tsx) posts to the real routes with a
 * GET /api/v1/public/csrf bootstrap plus the X-CSRF-Token + atithi_csrf double-submit pair, and this suite
 * pins the advertised metadata against that live behaviour instead of against prose.
 *
 * These are contract tests, not string greps: the server is booted and the advertised route is actually
 * called, so a metadata value that points at a non-existent route fails.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

import { createAtithiOpsServer } from './index';
import { getPublicCatalogIndexPayload } from './v4PendingPublicApi';
import { GM25_PUBLIC_DEMO_ROUTE, GM25_PUBLIC_SUPPORT_ROUTE } from './gm25/gm25PublicIntakeRoutes';

const DEAD_INTAKE_ROUTE = '/api/v1/public/intake/demo';

interface CatalogEntry {
  slug?: string;
  destinationId?: string;
  metadata?: Record<string, unknown>;
}

function catalogEntry(slug: string): CatalogEntry {
  const payload = getPublicCatalogIndexPayload() as unknown as { destinations?: CatalogEntry[] } | CatalogEntry[];
  const list = Array.isArray(payload) ? payload : payload.destinations ?? [];
  const entry = list.find((e) => e.slug === slug || e.destinationId === slug);
  assert.ok(entry, `catalog entry ${slug} must exist`);
  return entry as CatalogEntry;
}

async function withServer<T>(fn: (base: string) => Promise<T>): Promise<T> {
  const server = createAtithiOpsServer({ nodeEnv: 'test', sessionSecret: 'batch15-public-intake-session-secret-32ch' });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    return await fn(base);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

const csrfBootstrap = async (base: string) => {
  const res = await fetch(`${base}/api/v1/public/csrf`, { method: 'GET', cache: 'no-store' });
  const body = (await res.json()) as { csrfToken?: string };
  const setCookie = res.headers.getSetCookie().join('\n');
  return { status: res.status, token: body.csrfToken ?? '', setCookie };
};

test('[B15-1] public.hotels.demo advertises the LIVE intake route, method and CSRF contract - never the dead /intake/demo path', () => {
  const meta = catalogEntry('public.hotels.demo').metadata ?? {};
  assert.equal(meta.intakeRoute, GM25_PUBLIC_DEMO_ROUTE, 'intakeRoute must equal the route the server exports');
  assert.equal(meta.intakeRoute, '/api/v1/public/demo-requests');
  assert.notEqual(meta.intakeRoute, DEAD_INTAKE_ROUTE, 'the never-existing intake path must be gone');
  assert.equal(meta.intakeMethod, 'POST', 'the intake route is a POST, so a GET-oriented consumer cannot silently "work"');
  assert.equal(meta.requiresCsrf, true);
  assert.equal(String(meta.csrfHeader).toLowerCase(), 'x-csrf-token', 'the guard reads x-csrf-token');
  assert.equal(String(meta.csrfCookie).length > 0, true);
  assert.ok(String(meta.csrfCookie).startsWith('__Host-'), 'the advertised cookie must be the Host- prefixed one the bootstrap actually sets');
  assert.equal(meta.csrfBootstrapRoute, '/api/v1/public/csrf', 'the mint endpoint the client must call first');

  // And the dead path must not survive anywhere else in the public catalogue.
  const source = fs.readFileSync(path.join(process.cwd(), 'server', 'v4PendingPublicApi.ts'), 'utf8');
  assert.ok(!source.includes(DEAD_INTAKE_ROUTE), 'no dead intake path may remain in the catalogue source');
});

test('[B15-2] the advertised route answers while the previously advertised path is 404 (dead metadata proven, then fixed)', async () => {
  await withServer(async (base) => {
    const live = await fetch(`${base}${GM25_PUBLIC_DEMO_ROUTE}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: base },
      body: JSON.stringify({}),
    });
    // The route exists and its guards run: CSRF-invalid refusal (403), never "no such route".
    assert.notEqual(live.status, 404, 'the advertised intake route must actually be registered');
    assert.equal(live.status, 403, 'the CSRF guard must run before anything is persisted');

    const dead = await fetch(`${base}${DEAD_INTAKE_ROUTE}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: base },
      body: JSON.stringify({}),
    });
    // The old advertised path is not an intake route: it never reaches the intake CSRF guard (the fail-closed
    // auth wall answers it with 401, or routing answers 404) and it can never persist anything.
    const deadBody = (await dead.json().catch(() => ({}))) as { error?: string };
    assert.ok(dead.status === 404 || dead.status === 401, `expected a no-such-route verdict, got ${dead.status}`);
    assert.notEqual(deadBody.error, 'CSRF_INVALID', 'the dead path must not be the intake handler answering');
    assert.notEqual(dead.status, 201);

    const supportLive = await fetch(`${base}${GM25_PUBLIC_SUPPORT_ROUTE}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: base },
      body: JSON.stringify({}),
    });
    assert.notEqual(supportLive.status, 404, 'public.access.support intake route must be registered too');
    assert.equal(supportLive.status, 403);
  });
});

test('[B15-3] the advertised CSRF bootstrap is real and the advertised double-submit pair is accepted by the guard', async () => {
  await withServer(async (base) => {
    const meta = catalogEntry('public.hotels.demo').metadata ?? {};
    const bootstrap = await csrfBootstrap(base);
    assert.equal(bootstrap.status, 200);
    assert.ok(bootstrap.token.length >= 16, 'the guard requires a >=16 character token');
    assert.equal(meta.csrfCookie, bootstrap.setCookie.split('=')[0], 'the advertised cookie name must be what the bootstrap sets');
    assert.ok(
      bootstrap.setCookie.includes(`${String(meta.csrfCookie)}=`),
      `GET ${String(meta.csrfBootstrapRoute)} must set the cookie the intake guard relies on: ${bootstrap.setCookie}`
    );

    const cookie = bootstrap.setCookie.split('\n')[0].split(';')[0];
    const accepted = await fetch(`${base}${String(meta.intakeRoute)}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: base,
        [String(meta.csrfHeader)]: bootstrap.token,
        cookie,
      },
      body: JSON.stringify({}),
    });
    assert.notEqual(accepted.status, 403, 'the advertised header+cookie pair must satisfy the CSRF guard');
    const blind = await fetch(`${base}${String(meta.intakeRoute)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: base, [String(meta.csrfHeader)]: bootstrap.token },
      body: JSON.stringify({}),
    });
    assert.equal(blind.status, 403, 'the token alone, without the __Host- cookie, must stay refused (no fail-open)');
    // Everything past CSRF is an honest downstream verdict, never a fake success: the server runs without
    // a configured database here, so the intake must refuse rather than invent a reference id.
    assert.notEqual(accepted.status, 201, 'zero fake persistence: no referenceId without a real repository');
    // An empty {} body is a schema failure, not an auth failure: reaching 422 (or 400/413/503) is the proof
    // that the advertised header + cookie pair satisfies the CSRF guard.
    assert.ok([400, 413, 422, 503].includes(accepted.status), `expected a downstream fail-closed verdict, got ${accepted.status}`);
  });
});

test('[B15-4] the mounted public client posts to the same live routes the catalogue advertises (no inert wiring)', () => {
  const client = fs.readFileSync(
    path.join(process.cwd(), 'src', 'components', 'gm25', 'Gm25PublicRoute.tsx'),
    'utf8'
  );
  assert.ok(client.includes(`'${GM25_PUBLIC_DEMO_ROUTE}'`), 'the demo panel must call the live demo route');
  assert.ok(client.includes(`'${GM25_PUBLIC_SUPPORT_ROUTE}'`), 'the support panel must call the live support route');
  assert.ok(client.includes('/api/v1/public/csrf'), 'the client must bootstrap CSRF instead of posting blind');
  assert.ok(/X-CSRF-Token/.test(client), 'the client must send the header the guard reads');
  assert.ok(!client.includes(DEAD_INTAKE_ROUTE), 'the client must never target the dead intake path');
  assert.match(client, /credentials:\s*'same-origin'/, 'the double-submit cookie rides on same-origin requests');
});
