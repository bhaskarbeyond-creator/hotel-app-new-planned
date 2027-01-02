import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { SESSION_COOKIE_NAME } from './cookieSession';
import { createAtithiOpsServer } from './index';
import { legacyRouteAllowedMethods } from './productApi';

interface Resp {
  status: number;
  headers: http.IncomingHttpHeaders;
  json: Record<string, unknown>;
}

function rawRequest(
  port: number,
  method: string,
  path: string,
  headers: Record<string, string> = {},
  body?: unknown
): Promise<Resp> {
  const payload = body !== undefined ? JSON.stringify(body) : '';
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        method,
        path,
        headers: {
          Host: `127.0.0.1:${port}`,
          ...(body !== undefined
            ? { 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(payload)) }
            : {}),
          ...headers,
        },
      },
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
          resolve({ status: res.statusCode ?? 0, headers: res.headers, json });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function cookieValue(setCookie: string | string[] | undefined): string {
  const first = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  assert.ok(first, 'login must set a session cookie');
  const seg = first.split(';')[0];
  return seg.slice(seg.indexOf('=') + 1);
}

test('405 METHOD_NOT_ALLOWED with accurate Allow on legacy core routes, after all auth/Origin/CSRF guards', async (t) => {
  const passwords = {
    'buyer@grandpalace.demo': crypto.randomBytes(18).toString('base64url'),
  };
  const server = createAtithiOpsServer({
    // Pin the in-memory demo store: `server/index.ts` falls back to process.env.DATABASE_URL, so an
    // ambient DSN (the postgres16 job) would silently switch the repository to PostgreSQL, where this
    // dev password map is not seeded and the login below would 401 for the wrong reason.
    databaseUrl: '',
    productSessionSecret: crypto.randomBytes(32).toString('hex'),
    qrSigningSecret: crypto.randomBytes(32).toString('hex'),
    productDevPasswordMap: passwords,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  const origin = `http://127.0.0.1:${port}`;
  const bookingId = '00000000-0000-4000-8000-000000000001';

  const login = await rawRequest(port, 'POST', '/api/v1/auth/login', {}, {
    email: 'buyer@grandpalace.demo',
    password: passwords['buyer@grandpalace.demo'],
  });
  assert.equal(login.status, 200);
  const session = `${SESSION_COOKIE_NAME}=${cookieValue(login.headers['set-cookie'])}`;
  const csrf = String(login.json.csrfToken);
  const authed = { Cookie: session };
  const stateChanging = { ...authed, Origin: origin, 'X-CSRF-Token': csrf };

  // Guards still run first: no session -> 401, never 405.
  const anon = await rawRequest(port, 'DELETE', `/api/v1/bookings/${bookingId}`);
  assert.equal(anon.status, 401);

  // Authenticated state-changing wrong method WITHOUT CSRF -> 403 CSRF_INVALID (not 405).
  const noCsrf = await rawRequest(port, 'DELETE', `/api/v1/bookings/${bookingId}`, { ...authed, Origin: origin });
  assert.equal(noCsrf.status, 403);
  assert.equal(noCsrf.json.error, 'CSRF_INVALID');

  // Authenticated state-changing wrong method with a foreign Origin -> 403 ORIGIN_FORBIDDEN (not 405).
  const badOrigin = await rawRequest(port, 'DELETE', `/api/v1/bookings/${bookingId}`, {
    ...authed,
    Origin: 'https://evil.example',
    'X-CSRF-Token': csrf,
  });
  assert.equal(badOrigin.status, 403);
  assert.equal(badOrigin.json.error, 'ORIGIN_FORBIDDEN');

  // Authenticated + guarded wrong method -> real 405 with accurate Allow.
  const del = await rawRequest(port, 'DELETE', `/api/v1/bookings/${bookingId}`, stateChanging);
  assert.equal(del.status, 405);
  assert.equal(del.json.error, 'METHOD_NOT_ALLOWED');
  assert.equal(del.headers.allow, 'GET, PATCH');

  // Read-only route, wrong state-changing method: guarded first, then 405 Allow GET.
  const postMe = await rawRequest(port, 'POST', '/api/v1/me', stateChanging, {});
  assert.equal(postMe.status, 405);
  assert.equal(postMe.headers.allow, 'GET');

  // PUT is state-changing: without Origin/CSRF the guard answers 403 first (never a 405 bypass).
  const putNoCsrf = await rawRequest(port, 'PUT', '/api/v1/me', { ...authed, Origin: origin });
  assert.equal(putNoCsrf.status, 403);
  assert.equal(putNoCsrf.json.error, 'CSRF_INVALID');
  // With Origin + CSRF the guards pass and the method check answers 405 Allow GET.
  const putMe = await rawRequest(port, 'PUT', '/api/v1/me', stateChanging, {});
  assert.equal(putMe.status, 405);
  assert.equal(putMe.headers.allow, 'GET');

  // Logout: GET is wrong -> 405 Allow POST.
  const getLogout = await rawRequest(port, 'GET', '/api/v1/auth/logout', authed);
  assert.equal(getLogout.status, 405);
  assert.equal(getLogout.headers.allow, 'POST');

  // Allowed methods are unchanged.
  const getMe = await rawRequest(port, 'GET', '/api/v1/me', authed);
  assert.equal(getMe.status, 200);

  // Controls: unknown path and HEAD keep the existing 404 fallback (no new 405).
  const unknown = await rawRequest(port, 'GET', '/api/v1/not-a-legacy-route', authed);
  assert.equal(unknown.status, 404);
  const head = await rawRequest(port, 'HEAD', '/api/v1/me', authed);
  assert.equal(head.status, 404);
});

test('legacy route method table is exact and covers the 12 verifier-flagged paths', () => {
  assert.deepEqual(legacyRouteAllowedMethods('/api/v1/auth/logout'), ['POST']);
  assert.deepEqual(legacyRouteAllowedMethods('/api/v1/me'), ['GET']);
  assert.deepEqual(legacyRouteAllowedMethods('/api/v1/bookings'), ['GET', 'POST']);
  assert.deepEqual(legacyRouteAllowedMethods('/api/v1/bookings/abc'), ['GET', 'PATCH']);
  assert.deepEqual(legacyRouteAllowedMethods('/api/v1/bookings/abc/assignments'), ['PUT']);
  assert.deepEqual(legacyRouteAllowedMethods('/api/v1/assignments/abc'), ['PATCH']);
  assert.deepEqual(legacyRouteAllowedMethods('/api/v1/assignments/abc/gate-token'), ['POST']);
  assert.deepEqual(legacyRouteAllowedMethods('/api/v1/assignments/abc/clock'), ['POST']);
  assert.deepEqual(legacyRouteAllowedMethods('/api/v1/bookings/abc/reports'), ['POST']);
  assert.deepEqual(legacyRouteAllowedMethods('/api/v1/reports/abc'), ['PATCH']);
  assert.deepEqual(legacyRouteAllowedMethods('/api/v1/bookings/abc/disputes'), ['POST']);
  assert.deepEqual(legacyRouteAllowedMethods('/api/v1/disputes/abc'), ['PATCH']);
  assert.equal(legacyRouteAllowedMethods('/api/v1/bookings/abc/unknown'), null);
});
