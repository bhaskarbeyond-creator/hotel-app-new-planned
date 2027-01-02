/**
 * Batch 15 / C3 — `public.access.support` metadata parity against the real live route.
 *
 * The honest live destinations advertised by server/v4PendingPublicApi.ts must describe endpoints that
 * actually exist. `public.hotels.demo` was corrected to its real intake route in the previous commit; this
 * suite pins `public.access.support` to its real live counterpart (`POST /api/v1/public/support-tickets`,
 * implemented in server/gm25/gm25PublicIntakeRoutes.ts) and proves the advertised contract is not fiction:
 *
 *   - every advertised value is read from the modules that implement it, never retyped into the catalogue;
 *   - the advertised CSRF cookie name and attributes are the ones the bootstrap handler really sets;
 *   - the advertised route is reachable (a router miss would 404) and returns the real handler's verdict;
 *   - the cross-origin guard that the CPO ordered preserved still refuses a foreign Origin;
 *   - the client-side intake policy and the server-side byte cap cannot drift;
 *   - the dead `/api/v1/public/intake/*` paths are advertised nowhere.
 *
 * Falsified by: changing an advertised route/method/header/cookie value, removing the intake contract from
 * the catalogue payload, or changing the server's enforced byte cap without the client policy.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { createAtithiOpsServer } from './index';
import {
  GM25_PUBLIC_DEMO_ROUTE,
  GM25_PUBLIC_SUPPORT_ROUTE,
  MAX_PUBLIC_INTAKE_BODY_BYTES,
} from './gm25/gm25PublicIntakeRoutes';
import { PUBLIC_INTAKE_CONTRACTS } from './v4PendingPublicApi';
import {
  PUBLIC_DEMO_INTAKE_POLICY,
  PUBLIC_SUPPORT_INTAKE_POLICY,
} from '../src/domain/gm25/gm25PublicIntakeContract';

const ROOT = process.cwd();

// The CSRF bootstrap is registered by the request router (server/index.ts) rather than exported as a
// constant by the intake module, so the suite pins the literal against that registration site.
const PUBLIC_CSRF_BOOTSTRAP_ROUTE = '/api/v1/public/csrf';

async function listen() {
  const server = createAtithiOpsServer({ nodeEnv: 'test', sessionSecret: 'batch15-public-intake-session-secret-32ch' });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no test server address');
  return { server, base: `http://127.0.0.1:${address.port}` };
}

async function close(server: ReturnType<typeof createAtithiOpsServer>) {
  await new Promise<void>((resolve, reject) =>
    server.close((e) => (e ? reject(e) : resolve()))
  );
}

test('[B15-C3-1] public.access.support advertises the real support-ticket route and method', () => {
  const support = PUBLIC_INTAKE_CONTRACTS['public.access.support'];
  assert.equal(support.intakeRoute, GM25_PUBLIC_SUPPORT_ROUTE, 'advertised route must be the implemented route');
  assert.equal(support.intakeRoute, '/api/v1/public/support-tickets');
  assert.equal(support.intakeMethod, 'POST');
  assert.equal(support.requiresCsrf, true);
  assert.equal(support.csrfHeader, 'X-CSRF-Token');
  assert.equal(support.csrfBootstrapRoute, PUBLIC_CSRF_BOOTSTRAP_ROUTE);
  assert.notEqual(support.intakeRoute, '/api/v1/public/intake/support', 'no invented route may be advertised');

  const routerSrc = fs.readFileSync(path.join(ROOT, 'server', 'index.ts'), 'utf8');
  assert.ok(
    routerSrc.includes(`url === '${PUBLIC_CSRF_BOOTSTRAP_ROUTE}'`),
    'the advertised CSRF bootstrap must be registered by the router'
  );
  assert.ok(
    routerSrc.includes(`url === '/api/v1/public/support-tickets'`) ||
      routerSrc.includes(GM25_PUBLIC_SUPPORT_ROUTE),
    'the advertised support route must be routed by the server'
  );

  // The catalogue payload must actually carry the contract, not merely define it.
  const publicApi = fs.readFileSync(path.join(ROOT, 'server', 'v4PendingPublicApi.ts'), 'utf8');
  assert.ok(
    publicApi.includes('intakeContracts: PUBLIC_INTAKE_CONTRACTS'),
    'the index payload must expose the intake contracts'
  );
  assert.ok(
    publicApi.includes("...PUBLIC_INTAKE_CONTRACTS['public.hotels.demo']"),
    'the public.hotels.demo catalogue entry must spread the shared intake contract'
  );

  // `public.access.support` is a declared navigation destination rather than one of the nine public
  // catalogue slugs, so parity is pinned on the caller side as well: the destination id, its route and the
  // endpoint the mounted component posts to must all agree with the advertised contract.
  const catalog = fs.readFileSync(path.join(ROOT, 'src', 'navigation', 'gm25Catalog.ts'), 'utf8');
  assert.ok(/id: 'public\.access\.support', surface: 'PUBLIC', group: 'public', path: '\/support'/.test(catalog));
  const registry = fs.readFileSync(path.join(ROOT, 'src', 'navigation', 'gm25Registry.ts'), 'utf8');
  assert.ok(
    registry.includes("'public.access.support'") && registry.includes('PublicContactSupportPanel'),
    'the support destination must resolve to a real mounted panel'
  );
  const caller = fs.readFileSync(path.join(ROOT, 'src', 'components', 'gm25', 'Gm25PublicRoute.tsx'), 'utf8');
  assert.ok(
    caller.includes("destinationId === 'public.access.support' ? '/api/v1/public/support-tickets'"),
    'the mounted caller must map public.access.support to the advertised live route'
  );
});

test('[B15-C3-2] the advertised CSRF cookie name and attributes are the ones the bootstrap really sets', async () => {
  const { server, base } = await listen();
  try {
    const res = await fetch(`${base}${PUBLIC_CSRF_BOOTSTRAP_ROUTE}`);
    assert.equal(res.status, 200);
    const setCookie = res.headers.get('set-cookie') ?? '';
    assert.ok(
      setCookie.includes('__Host-ao_public_csrf='),
      `bootstrap must set the advertised cookie; got ${setCookie}`
    );
    assert.equal(PUBLIC_INTAKE_CONTRACTS['public.access.support'].csrfCookie, '__Host-ao_public_csrf');
    assert.equal(PUBLIC_INTAKE_CONTRACTS['public.hotels.demo'].csrfCookie, '__Host-ao_public_csrf');
    // Pinned exactly as implemented — a weaker attribute here would silently break the CSRF defence.
    for (const attribute of ['Secure', 'HttpOnly', 'SameSite=Lax', 'Path=/', 'Max-Age=600']) {
      assert.ok(setCookie.includes(attribute), `bootstrap cookie must carry ${attribute}; got ${setCookie}`);
    }
    const body = (await res.json()) as { csrfToken?: string };
    assert.ok(typeof body.csrfToken === 'string' && body.csrfToken.length >= 16, 'a usable token is returned');
  } finally {
    await close(server);
  }
});

test('[B15-C3-3] the advertised support route is the live one: reachable, validated, and Origin-guarded', async () => {
  const { server, base } = await listen();
  try {
    const boot = await fetch(`${base}${PUBLIC_CSRF_BOOTSTRAP_ROUTE}`);
    const token = (await boot.json()) as { csrfToken?: string };
    const cookie = (boot.headers.get('set-cookie') ?? '').split(';')[0];
    assert.ok(token.csrfToken && cookie, 'the advertised bootstrap must hand out a usable token pair');

    // Same-origin with the token pair: reaches the real handler and gets a real verdict, not a router miss.
    const ok = await fetch(`${base}${GM25_PUBLIC_SUPPORT_ROUTE}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-csrf-token': token.csrfToken ?? '' },
      body: JSON.stringify({}),
    });
    assert.notEqual(ok.status, 404, 'a router miss would make the advertised route fiction');
    assert.notEqual(ok.status, 405);
    assert.ok([401, 403, 422].includes(ok.status), `expected the real intake verdict, got ${ok.status}`);

    // Without the token: refused.
    const noToken = await fetch(`${base}${GM25_PUBLIC_SUPPORT_ROUTE}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', Cookie: cookie },
      body: JSON.stringify({}),
    });
    assert.ok([401, 403].includes(noToken.status), `missing CSRF token must be refused, got ${noToken.status}`);

    // A cross-origin POST must be refused even with a valid token pair — the guard the CPO ordered kept.
    const evil = await fetch(`${base}${GM25_PUBLIC_SUPPORT_ROUTE}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-csrf-token': token.csrfToken ?? '',
        Cookie: cookie,
        Origin: 'https://phishing-origin.example',
      },
      body: JSON.stringify({}),
    });
    assert.equal(evil.status, 403, 'the Origin guard must stay intact for the advertised route');
    const evilBody = JSON.stringify(await evil.json());
    assert.ok(
      /ORIGIN_FORBIDDEN|CSRF_ORIGIN_NOT_ALLOWED/.test(evilBody),
      `the refusal must name the origin check; got ${evilBody}`
    );
  } finally {
    await close(server);
  }
});

test('[B15-C3-4] public.hotels.demo stays on its corrected live route and no dead path is advertised', () => {
  const demo = PUBLIC_INTAKE_CONTRACTS['public.hotels.demo'];
  assert.equal(demo.intakeRoute, GM25_PUBLIC_DEMO_ROUTE, 'advertised route must equal the implemented route');
  assert.equal(demo.intakeRoute, '/api/v1/public/demo-requests');
  assert.equal(demo.intakeMethod, 'POST');

  const contracts = JSON.stringify(PUBLIC_INTAKE_CONTRACTS);
  assert.ok(!contracts.includes('intake/demo'), 'no advertised contract may point at the dead path');
  assert.ok(!contracts.includes('intake/support'));

  const publicApi = fs.readFileSync(path.join(ROOT, 'server', 'v4PendingPublicApi.ts'), 'utf8');
  assert.ok(!publicApi.includes('/api/v1/public/intake/demo'), 'the dead path must be gone from the module');
});

test('[B15-C3-5] client intake policy and server enforcement cannot drift', () => {
  assert.equal(
    PUBLIC_SUPPORT_INTAKE_POLICY.maxBodyBytes,
    MAX_PUBLIC_INTAKE_BODY_BYTES,
    'the client-declared body cap must equal the cap the server enforces'
  );
  assert.equal(PUBLIC_DEMO_INTAKE_POLICY.maxBodyBytes, MAX_PUBLIC_INTAKE_BODY_BYTES);
  assert.equal(PUBLIC_DEMO_INTAKE_POLICY.requiresCsrf, PUBLIC_INTAKE_CONTRACTS['public.hotels.demo'].requiresCsrf);
  assert.equal(PUBLIC_SUPPORT_INTAKE_POLICY.csrfHeaderName, PUBLIC_INTAKE_CONTRACTS['public.access.support'].csrfHeader);
  assert.equal(PUBLIC_SUPPORT_INTAKE_POLICY.requiresOriginMatch, true, 'origin matching is part of the contract');

  // The live browser caller must post to the advertised routes using the advertised CSRF handshake.
  const publicRoute = fs.readFileSync(
    path.join(ROOT, 'src', 'components', 'gm25', 'Gm25PublicRoute.tsx'),
    'utf8'
  );
  assert.ok(publicRoute.includes(GM25_PUBLIC_SUPPORT_ROUTE), 'the live client posts to the advertised support route');
  assert.ok(publicRoute.includes(GM25_PUBLIC_DEMO_ROUTE), 'the live client posts to the advertised demo route');
  assert.ok(publicRoute.includes(PUBLIC_CSRF_BOOTSTRAP_ROUTE), 'the live client bootstraps CSRF from the advertised route');
  assert.match(publicRoute, /'X-CSRF-Token': envelope\.csrfToken/, 'the live client sends the advertised header');
  assert.match(publicRoute, /credentials: 'same-origin'/, 'the cookie-bearing call stays same-origin');
  assert.match(publicRoute, /cache: 'no-store'/, 'the CSRF bootstrap must not be cached');
  // The advertised cookie is server-owned: the browser never has to read it back.
  assert.ok(!publicRoute.includes('document.cookie'), 'the client must not read the HttpOnly CSRF cookie');
});

test('[B15-C3-6] only destinations with a real public intake handler carry an intake contract', () => {
  const src = fs.readFileSync(path.join(ROOT, 'server', 'v4PendingPublicApi.ts'), 'utf8');
  const intakeRouteLiterals = [...src.matchAll(/intakeRoute:\s*'([^']+)'/g)].map((m) => m[1]);
  const implemented = new Set<string>([GM25_PUBLIC_DEMO_ROUTE, GM25_PUBLIC_SUPPORT_ROUTE]);
  for (const literal of intakeRouteLiterals) {
    assert.ok(implemented.has(literal), `advertised intakeRoute ${literal} has no implemented handler`);
  }
  assert.deepEqual(
    Object.keys(PUBLIC_INTAKE_CONTRACTS),
    ['public.hotels.demo', 'public.access.support'],
    'the intake contract table must name exactly the two destinations with real public intake endpoints'
  );
});

test('[B15-C3-7] known divergence recorded: the contract module names the support destination public.contact.support', () => {
  // Documented, not hidden: the catalogue/manifest/m14 ledger call this destination
  // `public.access.support`, while the shared client contract module tags its policy and rate-limit key
  // namespace `public.contact.support`. Both reach the same live route. This pin fails if either name is
  // changed, which forces the rename to be done in one deliberate step (flagged to the CPO) instead of a
  // half-migration that breaks the rate-limit bucket keys.
  assert.equal(PUBLIC_SUPPORT_INTAKE_POLICY.destination, 'public.contact.support');
  assert.ok(
    Object.hasOwn(PUBLIC_INTAKE_CONTRACTS, 'public.access.support'),
    'the catalogue-side name stays public.access.support until the CPO decides the canonical slug'
  );
  assert.ok(!Object.hasOwn(PUBLIC_INTAKE_CONTRACTS, 'public.contact.support'));
  const manifest = fs.readFileSync(path.join(ROOT, 'src', 'navigation', 'manifest.ts'), 'utf8');
  assert.ok(
    /planned\('PUBLIC', 'public-access', 3, 'public\.access\.support'/.test(manifest),
    'the destination census keys this destination by the catalogue name'
  );
});
