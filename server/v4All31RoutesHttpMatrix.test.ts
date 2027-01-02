/**
 * HTTP matrix over all 31 required v4 endpoints (9 public catalog + 22 pending authenticated).
 *
 * Runs the real `createAtithiOpsServer` on an ephemeral port (listen(0)) and checks observed behavior:
 *  - 9 public catalog routes: unauthenticated 200, `ok: true`, and the payload slug matches the path slug.
 *  - 22 pending routes: anonymous 401 (auth runs first), wrong role 403, right role 503 DB_UNAVAILABLE.
 *    No pending route may return 200 here, because no persistence is configured in this harness. That is the
 *    zero-fake-WIRED guarantee: a pending surface cannot pretend to be live.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createAtithiOpsServer } from './index';
import {
  ADMIN_PENDING_ENDPOINTS_1,
  AGENCY_PENDING_ENDPOINTS_7,
  BUYER_PENDING_ENDPOINTS_7,
  PUBLIC_CATALOG_ENDPOINTS_9,
  REQUIRED_V4_ENDPOINTS_31,
  WORKER_PENDING_ENDPOINTS_7,
} from './v4OpenApiContractVerifier';

const EMAILS = {
  buyer: 'buyer@grandpalace.demo',
  agency: 'agency@deccancrew.demo',
  admin: 'admin@atithiops.demo',
  worker: 'worker@deccancrew.demo',
} as const;
type Role = keyof typeof EMAILS;

interface Resp {
  status: number;
  text: string;
  json: Record<string, unknown>;
}

function request(port: number, method: string, urlPath: string, headers: Record<string, string> = {}): Promise<Resp> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: '127.0.0.1', port, method, path: urlPath, headers: { Host: `127.0.0.1:${port}`, ...headers } },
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
          resolve({ status: res.statusCode ?? 0, text, json });
        });
      }
    );
    req.on('error', reject);
    req.end();
  });
}

function sessionCookieFrom(setCookie: string | string[] | undefined): string {
  const first = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  assert.ok(first, 'login must set a session cookie');
  const seg = first.split(';')[0];
  return seg;
}

test('v4 HTTP matrix covers exactly the 31 required endpoints as 9 public + 22 pending', () => {
  assert.equal(REQUIRED_V4_ENDPOINTS_31.length, 31);
  assert.equal(PUBLIC_CATALOG_ENDPOINTS_9.length, 9);
  assert.equal(
    BUYER_PENDING_ENDPOINTS_7.length + AGENCY_PENDING_ENDPOINTS_7.length + ADMIN_PENDING_ENDPOINTS_1.length + WORKER_PENDING_ENDPOINTS_7.length,
    22
  );
  const union = new Set<string>([...PUBLIC_CATALOG_ENDPOINTS_9, ...BUYER_PENDING_ENDPOINTS_7, ...AGENCY_PENDING_ENDPOINTS_7, ...ADMIN_PENDING_ENDPOINTS_1, ...WORKER_PENDING_ENDPOINTS_7]);
  assert.equal(union.size, 31);
  assert.deepEqual([...union].sort(), [...REQUIRED_V4_ENDPOINTS_31].sort());
});

test('v4 HTTP matrix over the real server on an ephemeral port: 9 public 200s, 22 pending 401/403/503', async (t) => {
  const passwords: Record<string, string> = Object.fromEntries(
    Object.values(EMAILS).map((email) => [email, crypto.randomBytes(18).toString('base64url')])
  );
  // `databaseUrl: ''` pins the documented zero-persistence harness. Inheriting an ambient
  // `process.env.DATABASE_URL` switches the repository to PostgreSQL, where the demo password map below is
  // not seeded, so every login answers 401 for reasons unrelated to the routes under test.
  const server = createAtithiOpsServer({
    databaseUrl: '',
    productSessionSecret: crypto.randomBytes(32).toString('hex'),
    qrSigningSecret: crypto.randomBytes(32).toString('hex'),
    productDevPasswordMap: passwords,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;

  // Log in each role once.
  const cookies = {} as Record<Role, string>;
  for (const role of Object.keys(EMAILS) as Role[]) {
    const email = EMAILS[role];
    const body = JSON.stringify({ email, password: passwords[email] });
    const res = await new Promise<{ status: number; setCookie: string | string[] | undefined }>((resolve, reject) => {
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port,
          method: 'POST',
          path: '/api/v1/auth/login',
          headers: {
            Host: `127.0.0.1:${port}`,
            'Content-Type': 'application/json',
            'Content-Length': String(Buffer.byteLength(body)),
          },
        },
        (r) => {
          r.resume();
          r.on('end', () => resolve({ status: r.statusCode ?? 0, setCookie: r.headers['set-cookie'] }));
        }
      );
      req.on('error', reject);
      req.end(body);
    });
    assert.equal(res.status, 200, `login ${role} must succeed`);
    cookies[role] = sessionCookieFrom(res.setCookie);
  }

  // 9 public catalog routes: unauthenticated 200 with matching slug.
  for (const p of PUBLIC_CATALOG_ENDPOINTS_9) {
    const r = await request(port, 'GET', p);
    assert.equal(r.status, 200, `public ${p} must be 200 without a session`);
    assert.equal(r.json.ok, true, `public ${p} must return ok: true`);
    const slug = p.slice(p.lastIndexOf('/') + 1);
    assert.equal((r.json.data as { slug?: string } | undefined)?.slug, slug, `public ${p} payload slug must match`);
  }

  // 22 pending routes: auth first (401), wrong role (403), right role (503 DB_UNAVAILABLE). Never 200.
  const pending: Array<{ role: Role; wrongRole: Role; path: string }> = [
    ...BUYER_PENDING_ENDPOINTS_7.map((path) => ({ role: 'buyer' as const, wrongRole: 'worker' as const, path })),
    ...AGENCY_PENDING_ENDPOINTS_7.map((path) => ({ role: 'agency' as const, wrongRole: 'buyer' as const, path })),
    ...ADMIN_PENDING_ENDPOINTS_1.map((path) => ({ role: 'admin' as const, wrongRole: 'buyer' as const, path })),
    ...WORKER_PENDING_ENDPOINTS_7.map((path) => ({ role: 'worker' as const, wrongRole: 'buyer' as const, path })),
  ];
  assert.equal(pending.length, 22);

  for (const { role, wrongRole, path: p } of pending) {
    const anon = await request(port, 'GET', p);
    assert.equal(anon.status, 401, `pending ${p} anonymous must be 401`);

    const wrong = await request(port, 'GET', p, { Cookie: cookies[wrongRole] });
    assert.equal(wrong.status, 403, `pending ${p} wrong role (${wrongRole}) must be 403`);

    const right = await request(port, 'GET', p, { Cookie: cookies[role] });
    assert.notEqual(right.status, 200, `pending ${p} must never return 200 without persistence (zero fake WIRED)`);
    assert.equal(right.status, 503, `pending ${p} right role (${role}) must be 503`);
    assert.equal(right.json.code, 'DB_UNAVAILABLE', `pending ${p} right role must report DB_UNAVAILABLE`);
  }
});
