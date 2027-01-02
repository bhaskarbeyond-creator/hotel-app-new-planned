/**
 * [V4-ALLOW-T12] RFC 9110 method-allow contract for the production entry server.
 *
 * Three obligations are proven here, over a real socket wherever a status is asserted:
 *   R1  Every `method === 'X' && url === '/api/...'` guard site in `server/index.ts` is covered by the
 *       method-allow registry, and every registry row is backed by a real guard site (no invented rows).
 *   R2  Every route family handled by `handleProductApiRequest` has a `LEGACY_ROUTE_METHODS` row, so no
 *       handled path can fall through to a bare 404 with a wrong method.
 *   R3  A wrong method on a registered family answers 405 with an accurate `Allow` — including families
 *       handled by delegated routers that do not set the header themselves — while unknown paths keep 404,
 *       HEAD keeps its documented fallback, and supported methods are never turned into 405s.
 *
 * Auth, MFA, CSRF and RLS outcomes are untouched: the 405 answer is produced last, after every handler that
 * claims the request has already responded.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import {
  DELEGATED_ROUTE_METHODS,
  TOP_LEVEL_ROUTE_METHODS,
  createAtithiOpsServer,
  serverRouteAllowedMethods,
} from './index';
import { legacyRouteAllowedMethods } from './productApi';

const ROOT = process.cwd();
const INDEX_SRC = fs.readFileSync(path.join(ROOT, 'server', 'index.ts'), 'utf8');
const PRODUCT_API_SRC = fs.readFileSync(path.join(ROOT, 'server', 'productApi.ts'), 'utf8');
const ATTENDANCE_SRC = fs.readFileSync(path.join(ROOT, 'server', 'attendanceCoverageApi.ts'), 'utf8');

interface Resp {
  status: number;
  allow: string | null;
  json: Record<string, unknown>;
}

function request(port: number, method: string, urlPath: string): Promise<Resp> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: '127.0.0.1', port, method, path: urlPath, headers: { Host: `127.0.0.1:${port}` } },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json: Record<string, unknown> = {};
          try {
            json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
          } catch {
            json = {};
          }
          resolve({
            status: res.statusCode ?? 0,
            allow: (res.headers.allow as string | undefined) ?? null,
            json,
          });
        });
      }
    );
    req.on('error', reject);
    req.end();
  });
}

/**
 * Normalised `.source` text for a route pattern, whether it was read off a live `RegExp`
 * (`^\/api\/v1\/x\/([^/]+)$`) or captured out of a source file with its `/.../` delimiters intact.
 * Plain string replacement throughout — the test never derives one regex from another's `.source`.
 */
function patternBodyFrom(rawPattern: string): string {
  const SLASH = '/';
  const BACKSLASH = String.fromCharCode(92);
  // A regex literal keeps its `/.../` delimiters in source text; a RegExp's `.source` does not.
  const body =
    rawPattern.startsWith(SLASH) && rawPattern.endsWith(SLASH) && rawPattern.includes(BACKSLASH)
      ? rawPattern.slice(1, -1)
      : rawPattern;
  return body.split(BACKSLASH + SLASH).join(SLASH);
}

/** Any regex metacharacter surviving into a materialised sample path means the derivation is broken. */
const SAMPLE_RESIDUE_RE = /[$^()[\]{}|*+?\\]/;

/**
 * Concrete sample path for a route pattern: drop the anchors, substitute a literal segment for every
 * `[^/]+` capture, then fail closed on any surviving metacharacter. The anchor strip is deliberately a
 * literal caret followed by a literal dollar (`/^\^/` then `/\$$/`): a half-stripped pattern materialises
 * as `/api/v1/auth/sessions/abc/revoke$`, which matches no request path — it would silently shrink the
 * probe set instead of failing loudly.
 */
function samplePathFromPatternBody(rawPattern: string): string {
  const pathname = patternBodyFrom(rawPattern)
    .replace(/^\^/, '')
    .replace(/\$$/, '')
    .split('([^/]+)')
    .join('abc')
    .split('[^/]+')
    .join('abc');
  assert.equal(
    SAMPLE_RESIDUE_RE.test(pathname),
    false,
    `sample path '${pathname}' still carries regex residue (derived from ${rawPattern})`
  );
  return pathname;
}

const registryRows = [
  ...TOP_LEVEL_ROUTE_METHODS.map((row) => ({ ...row, origin: 'top-level' as const })),
  ...DELEGATED_ROUTE_METHODS.map((row) => ({ ...row, origin: 'delegated' as const })),
];

function disallowedMethod(allow: readonly string[]): string {
  for (const candidate of ['DELETE', 'PUT', 'PATCH', 'PROPFIND']) {
    if (!allow.includes(candidate)) return candidate;
  }
  return 'TRACE';
}

test('[V4-ALLOW-T12-R1] the method-allow registry matches server/index.ts guard sites exactly, both directions', () => {
  const guardSites = [...INDEX_SRC.matchAll(/method === '([A-Z]+)' && url === '(\/api\/[^']*)'/g)].map((m) => ({
    method: m[1],
    pathname: m[2],
  }));
  assert.ok(guardSites.length >= 18, `expected the entry guard sites to be discovered, found ${guardSites.length}`);

  // Forward: every real guard site must be advertised, with its method inside the advertised Allow list.
  for (const site of guardSites) {
    const allow = serverRouteAllowedMethods(site.pathname);
    assert.ok(allow, `guard site ${site.method} ${site.pathname} is missing from the method-allow registry`);
    assert.ok(
      allow.includes(site.method),
      `Allow for ${site.pathname} must include its guard method ${site.method} (got ${allow.join(',')})`
    );
  }

  // Backward: a registry method nobody answers would publish an invented Allow list, which RFC 9110 treats as
  // worse than omitting the header. Every top-level row must trace back to a guard site in this entry file.
  const answered = new Set(guardSites.map((site) => `${site.method} ${site.pathname}`));
  for (const row of TOP_LEVEL_ROUTE_METHODS) {
    const pathname = samplePathFromPatternBody(row.pattern.source);
    assert.match(pathname, /^\/api\/[A-Za-z0-9/:._-]*$/, 'top-level rows must stay literal paths to be traceable');
    for (const method of row.allow) {
      assert.equal(
        answered.has(`${method} ${pathname}`),
        true,
        `registry row '${method} ${pathname}' has no matching guard site in server/index.ts`
      );
    }
  }

  // Delegated rows must be traceable to the router that actually answers them.
  // [V4-ALLOW-R1] Strengthened: the delegated router no longer relies on the entry-level safety net alone —
  // it advertises `Allow` at the 405 site itself, so the registry row is backed by the handler's own header.
  // (The entry safety net is still required for a defence-in-depth second layer, proven by R3 below.)
  assert.match(
    ATTENDANCE_SRC,
    /if \(method !== 'GET'\) \{\s*setMethodAllowHeader\(res, \['GET'\]\);(?:[^\n]*)?\s*sendErr\(res, 405, 'METHOD_NOT_ALLOWED'/
  );
  assert.ok(ATTENDANCE_SRC.includes("pathname === '/api/v1/venues/coverage'"), 'venues/coverage family must exist');
  assert.ok(ATTENDANCE_SRC.includes('/attendance-summary'), 'attendance-summary family must exist');
  assert.ok(DELEGATED_ROUTE_METHODS.length >= 2, 'the delegated registry must not be empty');
});

test('[V4-ALLOW-T12-R2] every route family handled by handleProductApiRequest has a LEGACY_ROUTE_METHODS row', () => {
  const handlerBody = PRODUCT_API_SRC.slice(
    PRODUCT_API_SRC.indexOf('export async function handleProductApiRequest')
  );
  assert.ok(handlerBody.length > 1000, 'the product handler body must be discoverable');

  const literals = [...handlerBody.matchAll(/pathname === '(\/api\/v1\/[^']*)'/g)].map((m) => m[1]);
  const patternSources = [...handlerBody.matchAll(/pathname\.match\((\/\^\\?\/api.*?)\);/g)].map((m) => m[1]);
  assert.ok(literals.length >= 15, `expected literal product routes, found ${literals.length}`);
  assert.ok(patternSources.length >= 12, `expected patterned product routes, found ${patternSources.length}`);

  // Round-trip: every materialised sample must still be matched by the pattern it was derived from.
  // Without this a broken derivation (a surviving anchor, an unhandled capture group) would probe a path
  // that belongs to no family and quietly reduce coverage instead of failing.
  for (const raw of patternSources) {
    const pathname = samplePathFromPatternBody(raw);
    assert.ok(
      new RegExp(patternBodyFrom(raw)).test(pathname),
      `sample '${pathname}' does not match its own product route pattern ${raw}`
    );
  }
  const samples = [...literals, ...patternSources.map((raw) => samplePathFromPatternBody(raw))];
  assert.ok(samples.length >= 27, `expected >=27 product route families, found ${samples.length}`);
  for (const pathname of samples) {
    assert.ok(
      legacyRouteAllowedMethods(pathname) !== null,
      `${pathname} is handled by handleProductApiRequest but has no method-allow row (it would fall through to 404)`
    );
  }
});

test('[V4-ALLOW-T12-R3] wrong methods answer 405 with an accurate Allow over a real server; 404 and HEAD contracts hold', async (t) => {
  const server = createAtithiOpsServer({
    productSessionSecret: crypto.randomBytes(32).toString('hex'),
    qrSigningSecret: crypto.randomBytes(32).toString('hex'),
    logLevel: 'silent',
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;

  const probed = new Set<string>();
  for (const row of registryRows) {
    const pathname = samplePathFromPatternBody(row.pattern.source);
    const wrongMethod = disallowedMethod(row.allow);
    probed.add(`${pathname} ${row.allow.join(',')}`);

    // `/api/v1/public/csrf` is the one registered family the entry never answers itself: it lives under the
    // `/api/v1/` prefix that the product router claims first, and that router authenticates before it looks at
    // methods. Precedence is a security property (no method probe may bypass auth), so the observable answer
    // stays 401 — the registry row remains accurate for the safety net, which never has to fire here.
    const authFirstShadow = pathname === '/api/v1/public/csrf';

    const wrong = await request(port, wrongMethod, pathname);
    if (authFirstShadow) {
      assert.equal(wrong.status, 401, `${wrongMethod} ${pathname} must stay behind the auth-first contract`);
      assert.equal(wrong.allow, null, `no Allow header may be invented on a ${wrong.status} answer`);
      continue;
    }
    assert.equal(wrong.status, 405, `${wrongMethod} ${pathname} must be a 405, not ${wrong.status}`);
    assert.equal(wrong.allow, row.allow.join(', '), `${pathname} Allow must match the registry`);

    if (row.origin === 'top-level') {
      // Entry-owned responses keep the established `{ error, allow }` product envelope.
      assert.equal(wrong.json.error, 'METHOD_NOT_ALLOWED', `${pathname} must keep the METHOD_NOT_ALLOWED code`);
      assert.deepEqual(wrong.json.allow, [...row.allow], `${pathname} body allow list must mirror the header`);
      assert.equal(wrong.json.path, pathname);
    }
  }
  assert.ok(probed.size >= 20, `expected >=20 registered families probed, got ${probed.size}`);

  // Registered methods must never be converted into a 405 by the new fallthrough.
  const health = await request(port, 'GET', '/api/health');
  assert.equal(health.status, 200, 'GET /api/health stays live');
  assert.equal(health.allow, null, 'no Allow header on a 200');
  const whatsappGet = await request(port, 'GET', '/api/integrations/whatsapp/webhook');
  assert.notEqual(whatsappGet.status, 405, 'GET is a registered method of the WhatsApp webhook family');
  assert.notEqual(whatsappGet.status, 404, 'the WhatsApp webhook family stays a known route');

  // Unknown path: still not a 405, and never an invented Allow header.
  const unknown = await request(port, 'DELETE', '/api/v1/definitely-not-a-route');
  assert.notEqual(unknown.status, 405, 'an unknown family must not become a 405');
  assert.equal(unknown.allow, null, 'no Allow header may appear on a non-405 response');

  // HEAD keeps its pre-existing fallback (pinned by server/productLegacyMethodNotAllowed.test.ts).
  const head = await request(port, 'HEAD', '/api/health');
  assert.notEqual(head.status, 405, 'HEAD is not newly converted into a 405');

  // The delegated family that does not set Allow itself is completed by the server-level safety net.
  const coverage = await request(port, 'PUT', '/api/v1/venues/coverage');
  assert.equal(coverage.status, 405);
  assert.equal(coverage.allow, 'GET');
});

test('[V4-ALLOW-T12-R4] serverRouteAllowedMethods delegates to the productApi table and stays null for unknown paths', () => {
  assert.deepEqual(serverRouteAllowedMethods('/api/v1/bookings/abc'), ['GET', 'PATCH']);
  assert.deepEqual(serverRouteAllowedMethods('/api/v1/auth/mfa/verify'), ['POST']);
  assert.deepEqual(serverRouteAllowedMethods('/api/v1/admin/users/abc/role'), ['POST']);
  assert.deepEqual(serverRouteAllowedMethods('/api/health'), ['GET']);
  assert.deepEqual(serverRouteAllowedMethods('/api/v1/venues/coverage'), ['GET']);
  assert.equal(serverRouteAllowedMethods('/api/v1/unknown-family'), null);
  assert.equal(serverRouteAllowedMethods('/'), null);
  assert.equal(serverRouteAllowedMethods('/api/v1/bookings/abc/unknown-sub'), null);
});
