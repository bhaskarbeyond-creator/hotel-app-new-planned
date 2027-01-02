import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import {
  ABSOLUTE_SESSION_LIFETIME_SEC,
  ADMIN_IDLE_TIMEOUT_SEC,
  RAW_COOKIE_TOKEN_BYTES,
  SESSION_COOKIE_NAME,
  STANDARD_IDLE_TIMEOUT_SEC,
  buildClearSessionCookieHeader,
  buildNewCookieSession,
  buildSessionSetCookieHeader,
  deriveCsrfToken,
  evaluateCookieSessionValidity,
  extractSessionCookieFromRequest,
  generateCookieSessionToken,
  hashCookieSessionToken,
  parseOriginAllowlist,
  validateSameOriginRequest,
  verifyCsrfToken,
  type CookieSessionRecord,
} from './cookieSession';
import { createAtithiOpsServer } from './index';
import {
  DEV_BOOKING_A_SEED,
  DEV_PROPERTY_A,
  DEV_PROPERTY_B,
  DEV_TENANT_A,
  DEV_TENANT_B,
  DEV_USER_IDS,
  DEV_WORKER_IDS,
  ProductApiError,
  createInMemoryProductRepository,
  createProductApiContext,
  deriveSessionRefHandle,
  handleProductApiRequest,
  hashPassword,
} from './productApi';
import { createPgProductRepository } from './productPgRepository';

interface RawHttpResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  bodyText: string;
  json: Record<string, unknown>;
}

async function rawHttpRequest(
  port: number,
  options: {
    method: string;
    path: string;
    headers?: Record<string, string>;
    body?: unknown;
  }
): Promise<RawHttpResponse> {
  const payload = options.body !== undefined ? JSON.stringify(options.body) : '';
  const headers: Record<string, string> = {
    Host: `127.0.0.1:${port}`,
    ...(options.body !== undefined
      ? {
          'Content-Type': 'application/json',
          'Content-Length': String(Buffer.byteLength(payload)),
        }
      : {}),
    ...(options.headers ?? {}),
  };

  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        method: options.method,
        path: options.path,
        headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          const bodyText = Buffer.concat(chunks).toString('utf8');
          let json: Record<string, unknown> = {};
          try {
            json = bodyText ? (JSON.parse(bodyText) as Record<string, unknown>) : {};
          } catch {
            json = {};
          }
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            bodyText,
            json,
          });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function getSetCookieHeaders(headers: http.IncomingHttpHeaders): string[] {
  const raw = headers['set-cookie'];
  if (!raw) return [];
  return Array.isArray(raw) ? raw : [raw];
}

function extractRawSessionCookieValue(setCookieHeader: string): string {
  const firstSegment = setCookieHeader.split(';')[0] ?? '';
  const eqIdx = firstSegment.indexOf('=');
  assert.ok(eqIdx > 0, 'Set-Cookie header must include name=value');
  assert.equal(firstSegment.slice(0, eqIdx), SESSION_COOKIE_NAME);
  return firstSegment.slice(eqIdx + 1);
}

function buildTestSecrets() {
  return {
    productSessionSecret: crypto.randomBytes(32).toString('hex'),
    qrSigningSecret: crypto.randomBytes(32).toString('hex'),
    passwords: {
      'buyer@grandpalace.demo': crypto.randomBytes(18).toString('base64url'),
      'agency@deccancrew.demo': crypto.randomBytes(18).toString('base64url'),
      'worker@deccancrew.demo': crypto.randomBytes(18).toString('base64url'),
      'admin@atithiops.demo': crypto.randomBytes(18).toString('base64url'),
      'buyer@royalcourt.demo': crypto.randomBytes(18).toString('base64url'),
      'admin@royalcourt.demo': crypto.randomBytes(18).toString('base64url'),
    },
  };
}

async function withControlledProductServer(
  options: {
    initialNowMs?: number;
    nodeEnv?: string;
    allowedOrigins?: ReadonlySet<string>;
    captureRepo?: boolean;
  },
  fn: (env: {
    port: number;
    baseOrigin: string;
    getNowMs: () => number;
    setNowMs: (ms: number) => void;
    advanceSec: (sec: number) => void;
    passwords: Record<string, string>;
    secret: string;
    repo: ReturnType<typeof createInMemoryProductRepository>;
  }) => Promise<void>
) {
  const { productSessionSecret, qrSigningSecret, passwords } = buildTestSecrets();
  let currentNowMs = options.initialNowMs ?? Date.UTC(2026, 11, 28, 10, 0, 0);
  const repo = createInMemoryProductRepository({ devPasswordMap: passwords });
  const ctx = createProductApiContext({
    productSessionSecret,
    qrSigningSecret,
    nodeEnv: options.nodeEnv ?? 'development',
    repository: repo,
    allowedOrigins: options.allowedOrigins,
    nowMs: () => currentNowMs,
  });

  const server = http.createServer(async (req, res) => {
    const handled = await handleProductApiRequest(req, res, ctx);
    if (!handled) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'NOT_FOUND' }));
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  try {
    await fn({
      port,
      baseOrigin: `http://127.0.0.1:${port}`,
      getNowMs: () => currentNowMs,
      setNowMs: (ms) => {
        currentNowMs = ms;
      },
      advanceSec: (sec) => {
        currentNowMs += sec * 1000;
      },
      passwords,
      secret: productSessionSecret,
      repo,
    });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('[V4-08A.1-01] Cookie entropy, __Host- attributes, NO Domain attribute, and duplicate-cookie fail-closed', () => {
  const first = generateCookieSessionToken();
  const second = generateCookieSessionToken();
  assert.notEqual(first.rawToken, second.rawToken);
  assert.notEqual(first.sessionDigest, second.sessionDigest);

  // >= 32 CSPRNG bytes in base64url
  assert.ok(Buffer.from(first.rawToken, 'base64url').length >= RAW_COOKIE_TOKEN_BYTES);
  assert.match(first.sessionDigest, /^[0-9a-f]{64}$/);
  assert.equal(first.sessionDigest, hashCookieSessionToken(first.rawToken));
  assert.notEqual(first.sessionDigest, first.rawToken);

  const issuedHeader = buildSessionSetCookieHeader(first.rawToken);
  assert.ok(issuedHeader.startsWith(`${SESSION_COOKIE_NAME}=${first.rawToken};`));
  assert.ok(issuedHeader.includes('HttpOnly'));
  assert.ok(issuedHeader.includes('Secure'));
  assert.ok(issuedHeader.includes('SameSite=Lax'));
  assert.ok(issuedHeader.includes('Path=/'));
  assert.ok(issuedHeader.includes(`Max-Age=${ABSOLUTE_SESSION_LIFETIME_SEC}`));
  assert.equal(/\bDomain=/i.test(issuedHeader), false, '__Host- cookie MUST NEVER set Domain');

  const clearHeader = buildClearSessionCookieHeader();
  assert.ok(clearHeader.startsWith(`${SESSION_COOKIE_NAME}=;`));
  assert.ok(clearHeader.includes('HttpOnly'));
  assert.ok(clearHeader.includes('Secure'));
  assert.ok(clearHeader.includes('SameSite=Lax'));
  assert.ok(clearHeader.includes('Path=/'));
  assert.ok(clearHeader.includes('Max-Age=0'));
  assert.equal(/\bDomain=/i.test(clearHeader), false, 'Clear cookie MUST NEVER set Domain');

  // Cookie extraction fails closed on duplicate __Host-ao_session cookies (cookie tossing guard)
  const singleReq = { headers: { cookie: `other=1; ${SESSION_COOKIE_NAME}=${first.rawToken}; foo=bar` } } as http.IncomingMessage;
  assert.equal(extractSessionCookieFromRequest(singleReq), first.rawToken);

  const dupReq = {
    headers: {
      cookie: `${SESSION_COOKIE_NAME}=${first.rawToken}; ${SESSION_COOKIE_NAME}=${second.rawToken}`,
    },
  } as http.IncomingMessage;
  assert.equal(extractSessionCookieFromRequest(dupReq), null);
});

test('[V4-08A.1-02] Session-bound CSRF derivation and constant-time verification', () => {
  const secret = crypto.randomBytes(32).toString('hex');
  const a = generateCookieSessionToken();
  const b = generateCookieSessionToken();

  const csrfA = deriveCsrfToken(a.sessionDigest, secret);
  const csrfB = deriveCsrfToken(b.sessionDigest, secret);
  assert.notEqual(csrfA, csrfB);
  assert.equal(verifyCsrfToken(csrfA, a.sessionDigest, secret), true);
  assert.equal(verifyCsrfToken(csrfB, a.sessionDigest, secret), false);
  assert.equal(verifyCsrfToken(csrfA.slice(0, -1), a.sessionDigest, secret), false);
  assert.equal(verifyCsrfToken('', a.sessionDigest, secret), false);
  assert.equal(verifyCsrfToken(undefined, a.sessionDigest, secret), false);
  assert.equal(verifyCsrfToken(csrfA, a.sessionDigest, 'different-secret'), false);
});

test('[V4-08A.1-03] Login issues HttpOnly cookie + digest-only persistence + GET /api/v1/auth/session works cookie-only', async () => {
  await withControlledProductServer({}, async ({ port, baseOrigin, passwords, repo, secret }) => {
    const unauth = await rawHttpRequest(port, { method: 'GET', path: '/api/v1/auth/session' });
    assert.equal(unauth.status, 401);
    assert.equal(unauth.json.error, 'UNAUTHORIZED');

    const loginRes = await rawHttpRequest(port, {
      method: 'POST',
      path: '/api/v1/auth/login',
      headers: { Origin: baseOrigin },
      body: {
        email: 'buyer@grandpalace.demo',
        password: passwords['buyer@grandpalace.demo'],
      },
    });
    assert.equal(loginRes.status, 200);
    assert.equal(typeof loginRes.json.token, 'string', 'Commit 1 keeps Bearer token backward compat');
    assert.equal(typeof loginRes.json.csrfToken, 'string');
    assert.equal(typeof loginRes.json.idleExpiresAt, 'string');
    assert.equal(typeof loginRes.json.absoluteExpiresAt, 'string');

    const setCookies = getSetCookieHeaders(loginRes.headers);
    assert.equal(setCookies.length, 1);
    const setCookie = setCookies[0];
    assert.ok(setCookie.includes('HttpOnly'));
    assert.ok(setCookie.includes('Secure'));
    assert.ok(setCookie.includes('SameSite=Lax'));
    assert.ok(setCookie.includes('Path=/'));
    assert.equal(/\bDomain=/i.test(setCookie), false);

    const rawCookieValue = extractRawSessionCookieValue(setCookie);
    assert.ok(Buffer.from(rawCookieValue, 'base64url').length >= RAW_COOKIE_TOKEN_BYTES);
    const expectedDigest = hashCookieSessionToken(rawCookieValue);
    assert.equal(loginRes.json.csrfToken, deriveCsrfToken(expectedDigest, secret));

    // Digest-only verification: DB stores SHA-256 hex digest, NEVER raw token
    const lookup = await repo.lookupCookieSession(expectedDigest);
    assert.ok(lookup, 'Persisted cookie session must be retrievable by SHA-256 digest');
    assert.equal(lookup.session.sessionDigest, expectedDigest);
    assert.equal(JSON.stringify(lookup).includes(rawCookieValue), false, 'Raw token must never appear in persisted state');

    // Also raw token as lookup key returns null (since DB indexes SHA-256 digest only)
    assert.equal(await repo.lookupCookieSession(rawCookieValue), null);

    // Cookie-only GET /api/v1/auth/session returns authenticated user + csrfToken
    const sessionRes = await rawHttpRequest(port, {
      method: 'GET',
      path: '/api/v1/auth/session',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${rawCookieValue}` },
    });
    assert.equal(sessionRes.status, 200);
    assert.equal(sessionRes.json.authenticated, true);
    assert.equal(sessionRes.json.authMethod, 'cookie');
    assert.equal(sessionRes.json.csrfToken, loginRes.json.csrfToken);
    const user = sessionRes.json.user as { role: string; tenantId: string };
    assert.equal(user.role, 'BUYER');
    assert.equal(user.tenantId, DEV_TENANT_A);
  });
});

test('[V4-08A.1-04] CSRF and Strict Origin enforcement on cookie-authenticated mutations (and rejected requests never slide idle timeout)', async () => {
  const allowlistedOrigin = 'https://ops-portal.atithiops.example';
  await withControlledProductServer(
    { allowedOrigins: parseOriginAllowlist(allowlistedOrigin) },
    async ({ port, baseOrigin, passwords, advanceSec, repo }) => {
      const loginRes = await rawHttpRequest(port, {
        method: 'POST',
        path: '/api/v1/auth/login',
        body: {
          email: 'buyer@grandpalace.demo',
          password: passwords['buyer@grandpalace.demo'],
        },
      });
      assert.equal(loginRes.status, 200);
      const rawCookie = extractRawSessionCookieValue(getSetCookieHeaders(loginRes.headers)[0]);
      const csrfToken = String(loginRes.json.csrfToken);
      const digest = hashCookieSessionToken(rawCookie);

      const initialSession = await repo.lookupCookieSession(digest);
      assert.ok(initialSession);
      const initialIdleExpiresAt = initialSession.session.idleExpiresAt;

      // Advance clock by 60s before testing rejected mutations so we verify idleExpiresAt does NOT slide
      advanceSec(60);

      const bookingPayload = {
        propertyId: DEV_PROPERTY_A,
        title: 'CSRF Guard Banquet',
        roleCode: 'STEWARD',
        headcount: 2,
        startsAt: '2026-12-29T18:00:00.000Z',
        endsAt: '2026-12-30T00:00:00.000Z',
      };

      // 1. Missing both Origin & Referer -> 403 ORIGIN_FORBIDDEN
      const noOriginRes = await rawHttpRequest(port, {
        method: 'POST',
        path: '/api/v1/bookings',
        headers: {
          Cookie: `${SESSION_COOKIE_NAME}=${rawCookie}`,
          'X-CSRF-Token': csrfToken,
          'Idempotency-Key': 'idem-no-origin-1',
        },
        body: bookingPayload,
      });
      assert.equal(noOriginRes.status, 403);
      assert.equal(noOriginRes.json.error, 'ORIGIN_FORBIDDEN');

      // 2. Cross-origin Origin -> 403 ORIGIN_FORBIDDEN
      const crossOriginRes = await rawHttpRequest(port, {
        method: 'POST',
        path: '/api/v1/bookings',
        headers: {
          Cookie: `${SESSION_COOKIE_NAME}=${rawCookie}`,
          Origin: 'https://attacker.example',
          'X-CSRF-Token': csrfToken,
          'Idempotency-Key': 'idem-cross-origin-1',
        },
        body: bookingPayload,
      });
      assert.equal(crossOriginRes.status, 403);
      assert.equal(crossOriginRes.json.error, 'ORIGIN_FORBIDDEN');

      // 3. Null Origin -> 403 ORIGIN_FORBIDDEN
      const nullOriginRes = await rawHttpRequest(port, {
        method: 'POST',
        path: '/api/v1/bookings',
        headers: {
          Cookie: `${SESSION_COOKIE_NAME}=${rawCookie}`,
          Origin: 'null',
          'X-CSRF-Token': csrfToken,
          'Idempotency-Key': 'idem-null-origin-1',
        },
        body: bookingPayload,
      });
      assert.equal(nullOriginRes.status, 403);
      assert.equal(nullOriginRes.json.error, 'ORIGIN_FORBIDDEN');

      // 4. Sec-Fetch-Site: cross-site -> 403 ORIGIN_FORBIDDEN
      const fetchSiteRes = await rawHttpRequest(port, {
        method: 'POST',
        path: '/api/v1/bookings',
        headers: {
          Cookie: `${SESSION_COOKIE_NAME}=${rawCookie}`,
          Origin: baseOrigin,
          'Sec-Fetch-Site': 'cross-site',
          'X-CSRF-Token': csrfToken,
          'Idempotency-Key': 'idem-fetchsite-1',
        },
        body: bookingPayload,
      });
      assert.equal(fetchSiteRes.status, 403);
      assert.equal(fetchSiteRes.json.error, 'ORIGIN_FORBIDDEN');

      // 5. Port mismatch Origin -> 403 ORIGIN_FORBIDDEN
      const badPortRes = await rawHttpRequest(port, {
        method: 'POST',
        path: '/api/v1/bookings',
        headers: {
          Cookie: `${SESSION_COOKIE_NAME}=${rawCookie}`,
          Origin: 'http://127.0.0.1:65000',
          'X-CSRF-Token': csrfToken,
          'Idempotency-Key': 'idem-badport-1',
        },
        body: bookingPayload,
      });
      assert.equal(badPortRes.status, 403);
      assert.equal(badPortRes.json.error, 'ORIGIN_FORBIDDEN');

      // 6. Cross-origin Referer (when Origin omitted) -> 403 ORIGIN_FORBIDDEN
      const badRefererRes = await rawHttpRequest(port, {
        method: 'POST',
        path: '/api/v1/bookings',
        headers: {
          Cookie: `${SESSION_COOKIE_NAME}=${rawCookie}`,
          Referer: 'https://phish.example/form.html',
          'X-CSRF-Token': csrfToken,
          'Idempotency-Key': 'idem-badref-1',
        },
        body: bookingPayload,
      });
      assert.equal(badRefererRes.status, 403);
      assert.equal(badRefererRes.json.error, 'ORIGIN_FORBIDDEN');

      // 7. Missing X-CSRF-Token on same-origin mutation -> 403 CSRF_INVALID
      const missingCsrfRes = await rawHttpRequest(port, {
        method: 'POST',
        path: '/api/v1/bookings',
        headers: {
          Cookie: `${SESSION_COOKIE_NAME}=${rawCookie}`,
          Origin: baseOrigin,
          'Idempotency-Key': 'idem-nocsrf-1',
        },
        body: bookingPayload,
      });
      assert.equal(missingCsrfRes.status, 403);
      assert.equal(missingCsrfRes.json.error, 'CSRF_INVALID');

      // 8. Tampered / wrong-session X-CSRF-Token -> 403 CSRF_INVALID
      const badCsrfRes = await rawHttpRequest(port, {
        method: 'POST',
        path: '/api/v1/bookings',
        headers: {
          Cookie: `${SESSION_COOKIE_NAME}=${rawCookie}`,
          Origin: baseOrigin,
          'X-CSRF-Token': `${csrfToken.slice(0, -2)}XX`,
          'Idempotency-Key': 'idem-badcsrf-1',
        },
        body: bookingPayload,
      });
      assert.equal(badCsrfRes.status, 403);
      assert.equal(badCsrfRes.json.error, 'CSRF_INVALID');

      // Verify rejected Origin/CSRF requests did NOT extend sliding idleExpiresAt
      const afterRejections = await repo.lookupCookieSession(digest);
      assert.equal(afterRejections?.session.idleExpiresAt, initialIdleExpiresAt);

      // 9. Valid same-origin + matching X-CSRF-Token -> 201 Created
      const validPostRes = await rawHttpRequest(port, {
        method: 'POST',
        path: '/api/v1/bookings',
        headers: {
          Cookie: `${SESSION_COOKIE_NAME}=${rawCookie}`,
          Origin: baseOrigin,
          'X-CSRF-Token': csrfToken,
          'Idempotency-Key': 'idem-valid-cookie-1',
        },
        body: bookingPayload,
      });
      assert.equal(validPostRes.status, 201);

      // 10. Valid same-origin Referer fallback (when Origin omitted) + X-CSRF-Token -> 200 idempotent replay
      const refererFallbackRes = await rawHttpRequest(port, {
        method: 'POST',
        path: '/api/v1/bookings',
        headers: {
          Cookie: `${SESSION_COOKIE_NAME}=${rawCookie}`,
          Referer: `${baseOrigin}/buyer?tab=bookings`,
          'X-CSRF-Token': csrfToken,
          'Idempotency-Key': 'idem-valid-cookie-1',
        },
        body: bookingPayload,
      });
      assert.equal(refererFallbackRes.status, 200);
      assert.equal(refererFallbackRes.json.idempotentReplay, true);

      // 11. Configured allowedOrigins entry -> 200 on PATCH/POST mutation
      const booking = validPostRes.json.booking as { id: string; rowVersion: number };
      const allowlistRes = await rawHttpRequest(port, {
        method: 'PATCH',
        path: `/api/v1/bookings/${booking.id}`,
        headers: {
          Cookie: `${SESSION_COOKIE_NAME}=${rawCookie}`,
          Origin: allowlistedOrigin,
          'X-CSRF-Token': csrfToken,
        },
        body: { status: 'CANCELLED', expectedVersion: booking.rowVersion },
      });
      assert.equal(allowlistRes.status, 200);
    }
  );
});

test('[V4-08A.1-05] Production scheme mismatch check in validateSameOriginRequest', () => {
  const mkReq = (headers: Record<string, string>) => ({ headers }) as unknown as http.IncomingMessage;
  const prodHttpOrigin = validateSameOriginRequest(
    mkReq({ host: 'app.atithiops.in', origin: 'http://app.atithiops.in' }),
    { nodeEnv: 'production' }
  );
  assert.equal(prodHttpOrigin.ok, false);
  if (!prodHttpOrigin.ok) assert.equal(prodHttpOrigin.code, 'ORIGIN_FORBIDDEN');

  const prodHttpsOrigin = validateSameOriginRequest(
    mkReq({ host: 'app.atithiops.in', origin: 'https://app.atithiops.in' }),
    { nodeEnv: 'production' }
  );
  assert.equal(prodHttpsOrigin.ok, true);
});

test('[V4-08A.1-06] Sliding idle timeout (15m ADMIN, 30m standard) & strict 8h absolute cap', async () => {
  const startMs = Date.UTC(2026, 11, 28, 8, 0, 0);
  await withControlledProductServer({ initialNowMs: startMs }, async ({ port, passwords, setNowMs, advanceSec, repo }) => {
    // A. ADMIN: 15m idle timeout
    const adminLogin = await rawHttpRequest(port, {
      method: 'POST',
      path: '/api/v1/auth/login',
      body: { email: 'admin@atithiops.demo', password: passwords['admin@atithiops.demo'] },
    });
    assert.equal(adminLogin.status, 200);
    const adminCookie = extractRawSessionCookieValue(getSetCookieHeaders(adminLogin.headers)[0]);
    const adminDigest = hashCookieSessionToken(adminCookie);

    // At 14m59s, still alive and slides forward another 15m
    advanceSec(ADMIN_IDLE_TIMEOUT_SEC - 1);
    const adminAlive = await rawHttpRequest(port, {
      method: 'GET',
      path: '/api/v1/auth/session',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminCookie}` },
    });
    assert.equal(adminAlive.status, 200);
    assert.equal(
      adminAlive.json.idleExpiresAt,
      new Date(startMs + (ADMIN_IDLE_TIMEOUT_SEC - 1 + ADMIN_IDLE_TIMEOUT_SEC) * 1000).toISOString()
    );

    // Now sit idle for full 15m -> rejected with SESSION_IDLE_TIMEOUT & durably revoked
    advanceSec(ADMIN_IDLE_TIMEOUT_SEC);
    const adminTimedOut = await rawHttpRequest(port, {
      method: 'GET',
      path: '/api/v1/auth/session',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminCookie}` },
    });
    assert.equal(adminTimedOut.status, 401);
    assert.equal(adminTimedOut.json.error, 'SESSION_IDLE_TIMEOUT');
    const adminRecord = await repo.lookupCookieSession(adminDigest);
    assert.equal(adminRecord?.session.revokeReason, 'IDLE_TIMEOUT');

    // B. BUYER: 30m idle timeout (survives 20m, expires at 30m) + 8h absolute ceiling
    const buyerStartMs = startMs + 60 * 60 * 1000;
    setNowMs(buyerStartMs);
    const buyerLogin = await rawHttpRequest(port, {
      method: 'POST',
      path: '/api/v1/auth/login',
      body: { email: 'buyer@grandpalace.demo', password: passwords['buyer@grandpalace.demo'] },
    });
    assert.equal(buyerLogin.status, 200);
    const buyerCookie = extractRawSessionCookieValue(getSetCookieHeaders(buyerLogin.headers)[0]);
    const buyerDigest = hashCookieSessionToken(buyerCookie);
    const buyerAbsExpIso = new Date(buyerStartMs + ABSOLUTE_SESSION_LIFETIME_SEC * 1000).toISOString();
    assert.equal(buyerLogin.json.absoluteExpiresAt, buyerAbsExpIso);

    // Idle 20m (exceeds ADMIN 15m, within BUYER 30m) -> still active & slides forward
    advanceSec(20 * 60);
    const buyerAt20m = await rawHttpRequest(port, {
      method: 'GET',
      path: '/api/v1/auth/session',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${buyerCookie}` },
    });
    assert.equal(buyerAt20m.status, 200);

    // Keep session active every 20m right up to 7h50m — idleExpiresAt must stay clamped <= createdAt + 8h
    for (let step = 1; step <= 22; step += 1) {
      advanceSec(20 * 60);
      const ping = await rawHttpRequest(port, {
        method: 'GET',
        path: '/api/v1/auth/session',
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${buyerCookie}` },
      });
      assert.equal(ping.status, 200);
      assert.ok(
        Date.parse(String(ping.json.idleExpiresAt)) <= Date.parse(buyerAbsExpIso),
        'Sliding idleExpiresAt must NEVER exceed createdAt + 8h'
      );
    }

    // Step across exact 8h boundary -> SESSION_EXPIRED even though idle timer had not elapsed
    setNowMs(buyerStartMs + ABSOLUTE_SESSION_LIFETIME_SEC * 1000);
    const buyerAt8h = await rawHttpRequest(port, {
      method: 'GET',
      path: '/api/v1/auth/session',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${buyerCookie}` },
    });
    assert.equal(buyerAt8h.status, 401);
    assert.equal(buyerAt8h.json.error, 'SESSION_EXPIRED');
    const buyerRecord = await repo.lookupCookieSession(buyerDigest);
    assert.equal(buyerRecord?.session.revokeReason, 'ABSOLUTE_EXPIRED');

    // C. Verify WORKER idle timeout expires cleanly at 30m
    const workerStartMs = buyerStartMs + 9 * 60 * 60 * 1000;
    setNowMs(workerStartMs);
    const workerLogin = await rawHttpRequest(port, {
      method: 'POST',
      path: '/api/v1/auth/login',
      body: { email: 'worker@deccancrew.demo', password: passwords['worker@deccancrew.demo'] },
    });
    assert.equal(workerLogin.status, 200);
    const workerCookie = extractRawSessionCookieValue(getSetCookieHeaders(workerLogin.headers)[0]);
    advanceSec(STANDARD_IDLE_TIMEOUT_SEC);
    const workerExpired = await rawHttpRequest(port, {
      method: 'GET',
      path: '/api/v1/auth/session',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${workerCookie}` },
    });
    assert.equal(workerExpired.status, 401);
    assert.equal(workerExpired.json.error, 'SESSION_IDLE_TIMEOUT');
  });
});

test('[V4-08A.1-07] Session rotation on re-login, role-change invalidation, durable logout revocation, and Authorization header compat', async () => {
  await withControlledProductServer({}, async ({ port, baseOrigin, passwords, repo, secret }) => {
    // 1. Initial login
    const login1 = await rawHttpRequest(port, {
      method: 'POST',
      path: '/api/v1/auth/login',
      body: { email: 'agency@deccancrew.demo', password: passwords['agency@deccancrew.demo'] },
    });
    assert.equal(login1.status, 200);
    const cookie1 = extractRawSessionCookieValue(getSetCookieHeaders(login1.headers)[0]);
    const digest1 = hashCookieSessionToken(cookie1);
    const csrf1 = String(login1.json.csrfToken);

    // 2. Re-login while presenting cookie1 -> rotates session immediately
    const login2 = await rawHttpRequest(port, {
      method: 'POST',
      path: '/api/v1/auth/login',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${cookie1}` },
      body: { email: 'agency@deccancrew.demo', password: passwords['agency@deccancrew.demo'] },
    });
    assert.equal(login2.status, 200);
    const cookie2 = extractRawSessionCookieValue(getSetCookieHeaders(login2.headers)[0]);
    const digest2 = hashCookieSessionToken(cookie2);
    const csrf2 = String(login2.json.csrfToken);
    assert.notEqual(cookie1, cookie2);
    assert.notEqual(csrf1, csrf2);

    const oldRec = await repo.lookupCookieSession(digest1);
    assert.equal(oldRec?.session.revokeReason, 'ROTATED');
    assert.equal(oldRec?.session.rotatedToDigest, digest2);

    // Old cookie1 must immediately fail (401 TOKEN_REVOKED)
    const staleRes = await rawHttpRequest(port, {
      method: 'GET',
      path: '/api/v1/auth/session',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${cookie1}` },
    });
    assert.equal(staleRes.status, 401);
    assert.equal(staleRes.json.error, 'TOKEN_REVOKED');
    const staleBearer = await rawHttpRequest(port, {
      method: 'GET', path: '/api/v1/auth/session',
      headers: { Authorization: `Bearer ${String(login1.json.token)}` },
    });
    assert.equal(staleBearer.status, 401, 'rotation revokes the paired bearer');


    // Old CSRF token paired with cookie2 also fails (403 CSRF_INVALID)
    const mismatchedCsrfLogout = await rawHttpRequest(port, {
      method: 'POST',
      path: '/api/v1/auth/logout',
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${cookie2}`,
        Origin: baseOrigin,
        'X-CSRF-Token': csrf1,
      },
    });
    assert.equal(mismatchedCsrfLogout.status, 403);
    assert.equal(mismatchedCsrfLogout.json.error, 'CSRF_INVALID');

    // 3. Logout with cookie2 + valid Origin + CSRF revokes durably & clears cookie
    const logoutRes = await rawHttpRequest(port, {
      method: 'POST',
      path: '/api/v1/auth/logout',
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${cookie2}`,
        Origin: baseOrigin,
        'X-CSRF-Token': csrf2,
      },
    });
    assert.equal(logoutRes.status, 200);
    assert.equal(logoutRes.json.loggedOut, true);
    const clearCookies = getSetCookieHeaders(logoutRes.headers);
    assert.equal(clearCookies.length, 1);
    assert.ok(clearCookies[0].includes('Max-Age=0'));
    assert.equal(/\bDomain=/i.test(clearCookies[0]), false);

    const revokedRec = await repo.lookupCookieSession(digest2);
    assert.ok(revokedRec?.session.revokedAt);
    assert.equal(revokedRec?.session.revokeReason, 'LOGOUT');

    // Reusing cookie2 after logout fails closed
    const reuseRes = await rawHttpRequest(port, {
      method: 'GET',
      path: '/api/v1/auth/session',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${cookie2}` },
    });
    assert.equal(reuseRes.status, 401);
    assert.equal(reuseRes.json.error, 'TOKEN_REVOKED');
    const revokedBearer = await rawHttpRequest(port, {
      method: 'GET', path: '/api/v1/auth/session',
      headers: { Authorization: `Bearer ${String(login2.json.token)}` },
    });
    assert.equal(revokedBearer.status, 401, 'cookie logout revokes the paired bearer');


    // 4. Role change invalidation unit test (evaluateCookieSessionValidity fail-closed)
    const issued = buildNewCookieSession({
      tenantId: DEV_TENANT_A,
      userId: '11111111-0001-4111-8111-111111111101',
      role: 'BUYER',
      secret,
      nowMs: Date.UTC(2026, 11, 28, 10, 0, 0),
    });
    const roleChangedValidity = evaluateCookieSessionValidity(
      {
        role: issued.record.role,
        createdAt: issued.record.createdAt,
        idleExpiresAt: issued.record.idleExpiresAt,
        absoluteExpiresAt: issued.record.absoluteExpiresAt,
        revokedAt: null,
        userActive: true,
        userRole: 'ADMIN',
      },
      Date.UTC(2026, 11, 28, 10, 5, 0)
    );
    assert.deepEqual(roleChangedValidity, { valid: false, reason: 'ROLE_CHANGED' });

    // 5. Commit 1 backward compatibility: Bearer auth still works without CSRF header
    const bearerLogin = await rawHttpRequest(port, {
      method: 'POST',
      path: '/api/v1/auth/login',
      body: { email: 'buyer@grandpalace.demo', password: passwords['buyer@grandpalace.demo'] },
    });
    const bearerToken = String(bearerLogin.json.token);
    const bearerSession = await rawHttpRequest(port, {
      method: 'GET',
      path: '/api/v1/auth/session',
      headers: { Authorization: `Bearer ${bearerToken}` },
    });
    assert.equal(bearerSession.status, 200);
    assert.equal(bearerSession.json.authMethod, 'bearer');
  });
});

test('[V4-08A.1-08] createAtithiOpsServer end-to-end cookie login, session probe, and CSRF-protected booking creation', async () => {
  const { productSessionSecret, qrSigningSecret, passwords } = buildTestSecrets();
  const server = createAtithiOpsServer({
    productSessionSecret,
    qrSigningSecret,
    productDevPasswordMap: passwords,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  try {
    const login = await rawHttpRequest(port, {
      method: 'POST',
      path: '/api/v1/auth/login',
      body: { email: 'buyer@grandpalace.demo', password: passwords['buyer@grandpalace.demo'] },
    });
    assert.equal(login.status, 200);
    const rawCookie = extractRawSessionCookieValue(getSetCookieHeaders(login.headers)[0]);
    const csrfToken = String(login.json.csrfToken);

    const createBooking = await rawHttpRequest(port, {
      method: 'POST',
      path: '/api/v1/bookings',
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${rawCookie}`,
        Origin: `http://127.0.0.1:${port}`,
        'X-CSRF-Token': csrfToken,
        'Idempotency-Key': 'e2e-cookie-booking-1',
      },
      body: {
        propertyId: DEV_PROPERTY_A,
        title: 'Server Wrapper Cookie Shift',
        roleCode: 'STEWARD',
        headcount: 3,
        startsAt: '2026-12-29T18:00:00.000Z',
        endsAt: '2026-12-30T00:00:00.000Z',
      },
    });
    assert.equal(createBooking.status, 201);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('[V4-08A.1-09] PG repository cookie session queries enforce forced-RLS app_runtime, digest-only storage, and LEAST clamping', async () => {
  const executedQueries: Array<{ sql: string; params?: unknown[] }> = [];
  const fakeRow: Record<string, unknown> = {
    session_digest: 'a'.repeat(64),
    tenant_id: DEV_TENANT_A,
    user_id: '11111111-0001-4111-8111-111111111101',
    role: 'BUYER',
    created_at: new Date('2026-12-28T10:00:00.000Z'),
    last_seen_at: new Date('2026-12-28T10:00:00.000Z'),
    idle_expires_at: new Date('2026-12-28T10:30:00.000Z'),
    absolute_expires_at: new Date('2026-12-28T18:00:00.000Z'),
    revoked_at: null,
    revoke_reason: null,
    rotated_to_digest: null,
    user_role: 'BUYER',
    user_display_name: 'Ananya Rao',
    user_property_id: DEV_PROPERTY_A,
    user_active: true,
  };

  const fakePool = {
    async connect() {
      return {
        async query(sql: string, params?: unknown[]) {
          executedQueries.push({ sql, params });
          if (sql.includes('lookup_cookie_session_by_digest')) {
            return { rows: [fakeRow], rowCount: 1 };
          }
          if (sql.includes('UPDATE atithi_product_v1.cookie_sessions')) {
            return { rows: [], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        },
        release() {},
      };
    },
    async query(sql: string, params?: unknown[]) {
      executedQueries.push({ sql, params });
      return { rows: [], rowCount: 0 };
    },
  };

  const pgRepo = createPgProductRepository(fakePool as never, { role: 'app_runtime' });
  const record: CookieSessionRecord = {
    sessionDigest: 'a'.repeat(64),
    tenantId: DEV_TENANT_A,
    userId: '11111111-0001-4111-8111-111111111101',
    role: 'BUYER',
    createdAt: '2026-12-28T10:00:00.000Z',
    lastSeenAt: '2026-12-28T10:00:00.000Z',
    idleExpiresAt: '2026-12-28T10:30:00.000Z',
    absoluteExpiresAt: '2026-12-28T18:00:00.000Z',
    revokedAt: null,
    revokeReason: null,
    rotatedToDigest: null,
  };

  await pgRepo.createCookieSession(record);
  const lookedUp = await pgRepo.lookupCookieSession(record.sessionDigest);
  assert.equal(lookedUp?.session.sessionDigest, record.sessionDigest);
  assert.equal(lookedUp?.user.role, 'BUYER');

  const touched = await pgRepo.touchCookieSession(
    DEV_TENANT_A,
    record.sessionDigest,
    '2026-12-28T10:05:00.000Z',
    '2026-12-28T10:35:00.000Z'
  );
  assert.equal(touched, true);

  await pgRepo.rotateCookieSession({
    tenantId: DEV_TENANT_A,
    oldSessionDigest: record.sessionDigest,
    newRecord: { ...record, sessionDigest: 'b'.repeat(64) },
    revokedAt: '2026-12-28T10:06:00.000Z',
  });

  await pgRepo.revokeCookieSession({
    tenantId: DEV_TENANT_A,
    sessionDigest: 'b'.repeat(64),
    reason: 'LOGOUT',
    revokedAt: '2026-12-28T10:07:00.000Z',
  });

  const sqlText = executedQueries.map((q) => q.sql).join('\n');
  assert.ok(sqlText.includes('SET LOCAL ROLE app_runtime'));
  assert.ok(sqlText.includes(`set_config('app.tenant_id'`));
  assert.ok(sqlText.includes('atithi_product_v1.lookup_cookie_session_by_digest($1)'));
  assert.ok(sqlText.includes('LEAST($4::timestamptz, absolute_expires_at)'));
  assert.ok(sqlText.includes("revoke_reason = COALESCE(revoke_reason, 'ROTATED')"));

  // Migration 023 static contract check
  const mig023 = fs.readFileSync(
    path.resolve(process.cwd(), 'db/migrations/023_v14_83_wave_v4_08a1_cookie_sessions.sql'),
    'utf8'
  );
  assert.ok(mig023.includes('ENABLE ROW LEVEL SECURITY'));
  assert.ok(mig023.includes('FORCE ROW LEVEL SECURITY'));
  assert.ok(mig023.includes('SECURITY DEFINER'));
  assert.ok(mig023.includes('SET search_path = atithi_product_v1, pg_temp'));
  assert.ok(mig023.includes('REVOKE ALL ON FUNCTION atithi_product_v1.lookup_cookie_session_by_digest(TEXT) FROM PUBLIC'));
  assert.ok(mig023.includes('REVOKE DELETE, TRUNCATE ON atithi_product_v1.cookie_sessions FROM app_runtime'));
  assert.ok(mig023.includes("interval '8 hours'"));
});

test('[V4-08A.2-01] GET /api/v1/auth/sessions enforces own vs tenant scope, cross-tenant isolation, masked handles, and isCurrent', async () => {
  await withControlledProductServer({}, async ({ port, passwords, advanceSec }) => {
    const loginCookie = async (email: string) => {
      const res = await rawHttpRequest(port, {
        method: 'POST',
        path: '/api/v1/auth/login',
        body: { email, password: passwords[email] },
      });
      assert.equal(res.status, 200);
      const rawCookie = extractRawSessionCookieValue(getSetCookieHeaders(res.headers)[0]);
      return {
        rawCookie,
        digest: hashCookieSessionToken(rawCookie),
        sessionRef: deriveSessionRefHandle(hashCookieSessionToken(rawCookie)),
        csrfToken: String(res.json.csrfToken),
        bearerToken: String(res.json.token),
      };
    };

    // Two distinct devices for Tenant A buyer
    const buyerDev1 = await loginCookie('buyer@grandpalace.demo');
    advanceSec(5);
    const buyerDev2 = await loginCookie('buyer@grandpalace.demo');
    advanceSec(5);
    // Tenant A worker & admin
    const workerA = await loginCookie('worker@deccancrew.demo');
    advanceSec(5);
    const adminA = await loginCookie('admin@atithiops.demo');
    advanceSec(5);
    // Tenant B buyer & admin
    const buyerB = await loginCookie('buyer@royalcourt.demo');
    const adminB = await loginCookie('admin@royalcourt.demo');

    // 1. BUYER sees ONLY own sessions, even if ?scope=tenant is passed
    const buyerListRes = await rawHttpRequest(port, {
      method: 'GET',
      path: '/api/v1/auth/sessions?scope=tenant',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${buyerDev1.rawCookie}` },
    });
    assert.equal(buyerListRes.status, 200);
    assert.equal(buyerListRes.json.scope, 'self');
    const buyerSessions = buyerListRes.json.sessions as Array<Record<string, unknown>>;
    assert.equal(buyerSessions.length, 2);
    const refs = buyerSessions.map((s) => s.sessionRef);
    assert.ok(refs.includes(buyerDev1.sessionRef));
    assert.ok(refs.includes(buyerDev2.sessionRef));
    assert.equal(buyerSessions.find((s) => s.sessionRef === buyerDev1.sessionRef)?.isCurrent, true);
    assert.equal(buyerSessions.find((s) => s.sessionRef === buyerDev2.sessionRef)?.isCurrent, false);

    // Zero raw tokens & zero 64-char SHA-256 digests exposed in payload
    const buyerJsonText = JSON.stringify(buyerListRes.json);
    assert.equal(/[0-9a-f]{64}/i.test(buyerJsonText), false, 'Must NEVER leak 64-hex SHA-256 digests');
    assert.equal(buyerJsonText.includes(buyerDev1.rawCookie), false);
    assert.equal(buyerJsonText.includes(buyerDev2.rawCookie), false);
    assert.equal(buyerJsonText.includes(buyerDev1.digest), false);
    for (const row of buyerSessions) {
      assert.match(String(row.sessionRef), /^sess_[0-9a-f]{16}$/);
      assert.equal('sessionDigest' in row, false);
    }

    // 2. Bearer auth returns sessions with isCurrent: false
    const bearerList = await rawHttpRequest(port, {
      method: 'GET',
      path: '/api/v1/auth/sessions',
      headers: { Authorization: `Bearer ${buyerDev1.bearerToken}` },
    });
    assert.equal(bearerList.status, 200);
    const bearerRows = bearerList.json.sessions as Array<Record<string, unknown>>;
    assert.equal(bearerRows.every((r) => r.isCurrent === false), true);

    // 3. Tenant A ADMIN sees all Tenant A active sessions (4 total: 2 buyer + 1 worker + 1 admin), ZERO Tenant B
    const adminATenantRes = await rawHttpRequest(port, {
      method: 'GET',
      path: '/api/v1/auth/sessions',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminA.rawCookie}` },
    });
    assert.equal(adminATenantRes.status, 200);
    assert.equal(adminATenantRes.json.scope, 'tenant');
    const adminASessions = adminATenantRes.json.sessions as Array<Record<string, unknown>>;
    assert.equal(adminASessions.length, 4);
    const adminARefs = adminASessions.map((s) => s.sessionRef);
    assert.ok(adminARefs.includes(buyerDev1.sessionRef));
    assert.ok(adminARefs.includes(workerA.sessionRef));
    assert.ok(adminARefs.includes(adminA.sessionRef));
    assert.equal(adminARefs.includes(buyerB.sessionRef), false, 'Tenant A ADMIN must NEVER see Tenant B buyer');
    assert.equal(adminARefs.includes(adminB.sessionRef), false, 'Tenant A ADMIN must NEVER see Tenant B admin');
    assert.equal(adminASessions.find((s) => s.sessionRef === adminA.sessionRef)?.isCurrent, true);

    // 4. Tenant A ADMIN ?scope=self sees only own session
    const adminASelfRes = await rawHttpRequest(port, {
      method: 'GET',
      path: '/api/v1/auth/sessions?scope=self',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminA.rawCookie}` },
    });
    assert.equal(adminASelfRes.status, 200);
    assert.equal(adminASelfRes.json.scope, 'self');
    const adminASelfRows = adminASelfRes.json.sessions as Array<Record<string, unknown>>;
    assert.equal(adminASelfRows.length, 1);
    assert.equal(adminASelfRows[0].sessionRef, adminA.sessionRef);

    // 5. Tenant B ADMIN sees ONLY Tenant B sessions (2 total), ZERO Tenant A
    const adminBTenantRes = await rawHttpRequest(port, {
      method: 'GET',
      path: '/api/v1/auth/sessions',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminB.rawCookie}` },
    });
    assert.equal(adminBTenantRes.status, 200);
    const adminBSessions = adminBTenantRes.json.sessions as Array<Record<string, unknown>>;
    assert.equal(adminBSessions.length, 2);
    const adminBRefs = adminBSessions.map((s) => s.sessionRef);
    assert.ok(adminBRefs.includes(buyerB.sessionRef));
    assert.ok(adminBRefs.includes(adminB.sessionRef));
    assert.equal(adminBRefs.includes(buyerDev1.sessionRef), false);

    // 6. Invalid scope rejected cleanly
    const badScopeRes = await rawHttpRequest(port, {
      method: 'GET',
      path: '/api/v1/auth/sessions?scope=all',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminA.rawCookie}` },
    });
    assert.equal(badScopeRes.status, 400);
    assert.equal(badScopeRes.json.error, 'INVALID_SCOPE');
  });
});

test('[V4-08A.2-02] Selective session revoke & revoke-others enforce CSRF, Origin, tenant/role authz, and Max-Age=0 clear cookie', async () => {
  await withControlledProductServer({}, async ({ port, baseOrigin, passwords }) => {
    const loginCookie = async (email: string) => {
      const res = await rawHttpRequest(port, {
        method: 'POST',
        path: '/api/v1/auth/login',
        body: { email, password: passwords[email] },
      });
      assert.equal(res.status, 200);
      const rawCookie = extractRawSessionCookieValue(getSetCookieHeaders(res.headers)[0]);
      return {
        rawCookie,
        sessionRef: deriveSessionRefHandle(hashCookieSessionToken(rawCookie)),
        csrfToken: String(res.json.csrfToken),
      };
    };

    const buyer1 = await loginCookie('buyer@grandpalace.demo');
    const buyer2 = await loginCookie('buyer@grandpalace.demo');
    const buyer3 = await loginCookie('buyer@grandpalace.demo');
    const workerA = await loginCookie('worker@deccancrew.demo');
    const adminA = await loginCookie('admin@atithiops.demo');
    const buyerB = await loginCookie('buyer@royalcourt.demo');

    // 1. CSRF & Origin enforcement on revoke-others and :sessionRef/revoke
    const missingOriginRevoke = await rawHttpRequest(port, {
      method: 'POST',
      path: `/api/v1/auth/sessions/${buyer2.sessionRef}/revoke`,
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${buyer1.rawCookie}`,
        'X-CSRF-Token': buyer1.csrfToken,
      },
    });
    assert.equal(missingOriginRevoke.status, 403);
    assert.equal(missingOriginRevoke.json.error, 'ORIGIN_FORBIDDEN');

    const badCsrfRevokeOthers = await rawHttpRequest(port, {
      method: 'POST',
      path: '/api/v1/auth/sessions/revoke-others',
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${buyer1.rawCookie}`,
        Origin: baseOrigin,
        'X-CSRF-Token': 'wrong-csrf',
      },
    });
    assert.equal(badCsrfRevokeOthers.status, 403);
    assert.equal(badCsrfRevokeOthers.json.error, 'CSRF_INVALID');

    // 2. Non-ADMIN cannot revoke another user's session in same tenant (403 FORBIDDEN)
    const crossUserForbidden = await rawHttpRequest(port, {
      method: 'POST',
      path: `/api/v1/auth/sessions/${workerA.sessionRef}/revoke`,
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${buyer1.rawCookie}`,
        Origin: baseOrigin,
        'X-CSRF-Token': buyer1.csrfToken,
      },
    });
    assert.equal(crossUserForbidden.status, 403);
    assert.equal(crossUserForbidden.json.error, 'FORBIDDEN');

    // 3. Cross-tenant revoke attempt by Tenant A ADMIN fails closed with 404 SESSION_NOT_FOUND
    const crossTenantRevoke = await rawHttpRequest(port, {
      method: 'POST',
      path: `/api/v1/auth/sessions/${buyerB.sessionRef}/revoke`,
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${adminA.rawCookie}`,
        Origin: baseOrigin,
        'X-CSRF-Token': adminA.csrfToken,
      },
    });
    assert.equal(crossTenantRevoke.status, 404);
    assert.equal(crossTenantRevoke.json.error, 'SESSION_NOT_FOUND');

    // Invalid ref syntax -> 400 INVALID_SESSION_REF
    const badRefRes = await rawHttpRequest(port, {
      method: 'POST',
      path: '/api/v1/auth/sessions/not-a-valid-ref/revoke',
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${buyer1.rawCookie}`,
        Origin: baseOrigin,
        'X-CSRF-Token': buyer1.csrfToken,
      },
    });
    assert.equal(badRefRes.status, 400);
    assert.equal(badRefRes.json.error, 'INVALID_SESSION_REF');

    // 4. Buyer revokes own OTHER session (buyer2) -> current (buyer1) remains valid
    const revokeOtherSingle = await rawHttpRequest(port, {
      method: 'POST',
      path: `/api/v1/auth/sessions/${buyer2.sessionRef}/revoke`,
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${buyer1.rawCookie}`,
        Origin: baseOrigin,
        'X-CSRF-Token': buyer1.csrfToken,
      },
    });
    assert.equal(revokeOtherSingle.status, 200);
    assert.equal(revokeOtherSingle.json.revoked, true);
    assert.equal(revokeOtherSingle.json.currentSessionRevoked, false);
    assert.equal(getSetCookieHeaders(revokeOtherSingle.headers).length, 0);

    // Revoked buyer2 cookie fails immediately
    const buyer2Probe = await rawHttpRequest(port, {
      method: 'GET',
      path: '/api/v1/auth/session',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${buyer2.rawCookie}` },
    });
    assert.equal(buyer2Probe.status, 401);
    assert.equal(buyer2Probe.json.error, 'TOKEN_REVOKED');

    // buyer1 stays 200 OK
    const buyer1Probe = await rawHttpRequest(port, {
      method: 'GET',
      path: '/api/v1/auth/session',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${buyer1.rawCookie}` },
    });
    assert.equal(buyer1Probe.status, 200);

    // 5. Buyer revoke-others revokes buyer3 while preserving buyer1
    const revokeOthersRes = await rawHttpRequest(port, {
      method: 'POST',
      path: '/api/v1/auth/sessions/revoke-others',
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${buyer1.rawCookie}`,
        Origin: baseOrigin,
        'X-CSRF-Token': buyer1.csrfToken,
      },
    });
    assert.equal(revokeOthersRes.status, 200);
    assert.equal(revokeOthersRes.json.revokedCount, 1);

    const buyer3Probe = await rawHttpRequest(port, {
      method: 'GET',
      path: '/api/v1/auth/session',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${buyer3.rawCookie}` },
    });
    assert.equal(buyer3Probe.status, 401);

    const buyer1StillAlive = await rawHttpRequest(port, {
      method: 'GET',
      path: '/api/v1/auth/session',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${buyer1.rawCookie}` },
    });
    assert.equal(buyer1StillAlive.status, 200);

    // 6. Tenant A ADMIN revokes Tenant A worker session -> succeeds without clearing ADMIN cookie
    const adminRevokeWorker = await rawHttpRequest(port, {
      method: 'POST',
      path: `/api/v1/auth/sessions/${workerA.sessionRef}/revoke`,
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${adminA.rawCookie}`,
        Origin: baseOrigin,
        'X-CSRF-Token': adminA.csrfToken,
      },
    });
    assert.equal(adminRevokeWorker.status, 200);
    assert.equal(adminRevokeWorker.json.currentSessionRevoked, false);

    // 7. User revoking OWN current session emits Max-Age=0 clear cookie and invalidates session
    const revokeCurrentRes = await rawHttpRequest(port, {
      method: 'POST',
      path: `/api/v1/auth/sessions/${buyer1.sessionRef}/revoke`,
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${buyer1.rawCookie}`,
        Origin: baseOrigin,
        'X-CSRF-Token': buyer1.csrfToken,
      },
    });
    assert.equal(revokeCurrentRes.status, 200);
    assert.equal(revokeCurrentRes.json.revoked, true);
    assert.equal(revokeCurrentRes.json.currentSessionRevoked, true);
    const clearHdrs = getSetCookieHeaders(revokeCurrentRes.headers);
    assert.equal(clearHdrs.length, 1);
    assert.ok(clearHdrs[0].includes('Max-Age=0'));
    assert.equal(/\bDomain=/i.test(clearHdrs[0]), false);

    const buyer1AfterSelfRevoke = await rawHttpRequest(port, {
      method: 'GET',
      path: '/api/v1/auth/session',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${buyer1.rawCookie}` },
    });
    assert.equal(buyer1AfterSelfRevoke.status, 401);
    assert.equal(buyer1AfterSelfRevoke.json.error, 'TOKEN_REVOKED');
  });
});

test('[V4-08A.2-03] PG repository active session listing and selective revoke enforce forced-RLS app_runtime and masked refs', async () => {
  const executedQueries: Array<{ sql: string; params?: unknown[] }> = [];
  const digestA = '1'.repeat(64);
  const digestB = '2'.repeat(64);
  const refB = deriveSessionRefHandle(digestB);

  const fakePool = {
    async connect() {
      return {
        async query(sql: string, params?: unknown[]) {
          executedQueries.push({ sql, params });
          if (sql.includes('JOIN atithi_product_v1.users u')) {
            return {
              rows: [
                {
                  session_digest: digestA,
                  user_id: '11111111-0001-4111-8111-111111111101',
                  role: 'BUYER',
                  created_at: new Date('2026-12-28T10:00:00.000Z'),
                  last_seen_at: new Date('2026-12-28T10:05:00.000Z'),
                  idle_expires_at: new Date('2026-12-28T10:35:00.000Z'),
                  absolute_expires_at: new Date('2026-12-28T18:00:00.000Z'),
                  display_name: 'Ananya Rao',
                },
                {
                  session_digest: digestB,
                  user_id: '11111111-0001-4111-8111-111111111101',
                  role: 'BUYER',
                  created_at: new Date('2026-12-28T09:50:00.000Z'),
                  last_seen_at: new Date('2026-12-28T09:55:00.000Z'),
                  idle_expires_at: new Date('2026-12-28T10:25:00.000Z'),
                  absolute_expires_at: new Date('2026-12-28T17:50:00.000Z'),
                  display_name: 'Ananya Rao',
                },
              ],
              rowCount: 2,
            };
          }
          if (sql.includes('FOR UPDATE')) {
            return {
              rows: [
                { session_digest: digestA, user_id: '11111111-0001-4111-8111-111111111101' },
                { session_digest: digestB, user_id: '11111111-0001-4111-8111-111111111101' },
              ],
              rowCount: 2,
            };
          }
          if (sql.includes('UPDATE atithi_product_v1.cookie_sessions')) {
            return { rows: [], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        },
        release() {},
      };
    },
    async query(sql: string, params?: unknown[]) {
      executedQueries.push({ sql, params });
      return { rows: [], rowCount: 0 };
    },
  };

  const pgRepo = createPgProductRepository(fakePool as never, { role: 'app_runtime' });
  const nowIso = '2026-12-28T10:06:00.000Z';

  const sessions = await pgRepo.listActiveCookieSessions({
    tenantId: DEV_TENANT_A,
    userId: '11111111-0001-4111-8111-111111111101',
    nowIso,
    currentSessionDigest: digestA,
  });
  assert.equal(sessions.length, 2);
  assert.equal(sessions[0].sessionRef, deriveSessionRefHandle(digestA));
  assert.equal(sessions[0].isCurrent, true);
  assert.equal(sessions[1].isCurrent, false);
  assert.equal(JSON.stringify(sessions).includes(digestA), false);

  const revokeOutcome = await pgRepo.revokeCookieSessionByRef({
    tenantId: DEV_TENANT_A,
    actorUserId: '11111111-0001-4111-8111-111111111101',
    actorRole: 'BUYER',
    sessionRef: refB,
    nowIso,
  });
  assert.equal(revokeOutcome.status, 'REVOKED');
  if (revokeOutcome.status === 'REVOKED') {
    assert.equal(revokeOutcome.targetDigest, digestB);
  }

  const revokedOthersCount = await pgRepo.revokeOtherCookieSessions({
    tenantId: DEV_TENANT_A,
    userId: '11111111-0001-4111-8111-111111111101',
    keepSessionDigest: digestA,
    nowIso,
  });
  assert.equal(revokedOthersCount, 1);

  const sqlText = executedQueries.map((q) => q.sql).join('\n');
  assert.ok(sqlText.includes('SET LOCAL ROLE app_runtime'));
  assert.ok(sqlText.includes(`set_config('app.tenant_id'`));
  assert.ok(sqlText.includes('FOR UPDATE'));
  assert.ok(sqlText.includes("revoke_reason = COALESCE(revoke_reason, 'REVOKED')"));
  assert.equal(/\bDELETE\s+FROM\b/i.test(sqlText), false);
  // Ensure Tenant B constant is referenced for isolation coverage
  assert.notEqual(DEV_TENANT_A, DEV_TENANT_B);
});

test('[V4-08B.1-01] GET /api/v1/admin/users authentication & role access control (401 unauth, 403 for non-ADMIN, 200 for ADMIN)', async () => {
  await withControlledProductServer({}, async ({ port, passwords }) => {
    // 1. Unauthenticated request -> 401 UNAUTHORIZED
    const unauthRes = await rawHttpRequest(port, {
      method: 'GET',
      path: '/api/v1/admin/users',
    });
    assert.equal(unauthRes.status, 401);
    assert.equal(unauthRes.json.error, 'UNAUTHORIZED');

    // Helper to log in and get session cookie
    const login = async (email: string) => {
      const res = await rawHttpRequest(port, {
        method: 'POST',
        path: '/api/v1/auth/login',
        body: { email, password: passwords[email] },
      });
      assert.equal(res.status, 200);
      return extractRawSessionCookieValue(getSetCookieHeaders(res.headers)[0]);
    };

    // 2. BUYER -> 403 FORBIDDEN
    const buyerCookie = await login('buyer@grandpalace.demo');
    const buyerRes = await rawHttpRequest(port, {
      method: 'GET',
      path: '/api/v1/admin/users',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${buyerCookie}` },
    });
    assert.equal(buyerRes.status, 403);
    assert.equal(buyerRes.json.error, 'FORBIDDEN');

    // 3. AGENCY -> 403 FORBIDDEN
    const agencyCookie = await login('agency@deccancrew.demo');
    const agencyRes = await rawHttpRequest(port, {
      method: 'GET',
      path: '/api/v1/admin/users',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${agencyCookie}` },
    });
    assert.equal(agencyRes.status, 403);
    assert.equal(agencyRes.json.error, 'FORBIDDEN');

    // 4. WORKER -> 403 FORBIDDEN
    const workerCookie = await login('worker@deccancrew.demo');
    const workerRes = await rawHttpRequest(port, {
      method: 'GET',
      path: '/api/v1/admin/users',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${workerCookie}` },
    });
    assert.equal(workerRes.status, 403);
    assert.equal(workerRes.json.error, 'FORBIDDEN');

    // 5. ADMIN -> 200 OK
    const adminCookie = await login('admin@atithiops.demo');
    const adminRes = await rawHttpRequest(port, {
      method: 'GET',
      path: '/api/v1/admin/users',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminCookie}` },
    });
    assert.equal(adminRes.status, 200);
    assert.ok(Array.isArray(adminRes.json.items));
    assert.ok(typeof adminRes.json.total === 'number');
    assert.ok(typeof adminRes.json.countsByRole === 'object');
  });
});

test('[V4-08B.1-02] Tenant isolation, maskedEmail privacy, zero passwordHash, filtering by role & active, and keyset pagination', async () => {
  await withControlledProductServer({}, async ({ port, passwords }) => {
    const login = async (email: string) => {
      const res = await rawHttpRequest(port, {
        method: 'POST',
        path: '/api/v1/auth/login',
        body: { email, password: passwords[email] },
      });
      assert.equal(res.status, 200);
      return extractRawSessionCookieValue(getSetCookieHeaders(res.headers)[0]);
    };

    const adminCookieA = await login('admin@atithiops.demo');
    const adminCookieB = await login('admin@royalcourt.demo');

    // 1. Tenant A ADMIN sees ONLY Tenant A users, ZERO Tenant B users
    const resA = await rawHttpRequest(port, {
      method: 'GET',
      path: '/api/v1/admin/users',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminCookieA}` },
    });
    assert.equal(resA.status, 200);
    const itemsA = resA.json.items as Array<Record<string, unknown>>;
    assert.ok(itemsA.length > 0);
    const rawJsonA = JSON.stringify(resA.json);
    assert.equal(rawJsonA.includes('royalcourt.demo'), false, 'Tenant A ADMIN must NEVER see Tenant B users');
    assert.equal(rawJsonA.includes(DEV_TENANT_B), false);

    // 2. Tenant B ADMIN sees ONLY Tenant B users, ZERO Tenant A users
    const resB = await rawHttpRequest(port, {
      method: 'GET',
      path: '/api/v1/admin/users',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminCookieB}` },
    });
    assert.equal(resB.status, 200);
    const itemsB = resB.json.items as Array<Record<string, unknown>>;
    assert.ok(itemsB.length > 0);
    const rawJsonB = JSON.stringify(resB.json);
    assert.equal(rawJsonB.includes('grandpalace.demo'), false);
    assert.equal(rawJsonB.includes('deccancrew.demo'), false);
    assert.equal(rawJsonB.includes('atithiops.demo'), false);

    // 3. Privacy checks: maskedEmail present, ZERO raw email or passwordHash
    for (const item of itemsA) {
      assert.ok(typeof item.id === 'string' && item.id.length > 0);
      assert.ok(typeof item.maskedEmail === 'string' && item.maskedEmail.includes('***@'));
      assert.ok(typeof item.displayName === 'string' && item.displayName.length > 0);
      assert.ok(typeof item.role === 'string');
      assert.ok(typeof item.active === 'boolean');
      assert.ok(typeof item.createdAt === 'string');
      assert.equal('email' in item, false, 'Raw email must NEVER be in directory output');
      assert.equal('passwordHash' in item, false, 'passwordHash must NEVER be in directory output');
      assert.equal('password_hash' in item, false);
      assert.equal('password' in item, false);
      assert.equal('token' in item, false);
    }

    // 4. Counts breakdown
    const counts = resA.json.countsByRole as Record<string, number>;
    assert.ok(typeof counts.ALL === 'number' && counts.ALL >= 4);
    assert.ok(typeof counts.ADMIN === 'number' && counts.ADMIN >= 1);
    assert.ok(typeof counts.BUYER === 'number' && counts.BUYER >= 1);
    assert.ok(typeof counts.AGENCY === 'number' && counts.AGENCY >= 1);
    assert.ok(typeof counts.WORKER === 'number' && counts.WORKER >= 1);
    assert.equal(counts.ALL, counts.ADMIN + counts.BUYER + counts.AGENCY + counts.WORKER);

    // 5. Role filter: ?role=BUYER
    const buyerRoleRes = await rawHttpRequest(port, {
      method: 'GET',
      path: '/api/v1/admin/users?role=BUYER',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminCookieA}` },
    });
    assert.equal(buyerRoleRes.status, 200);
    const buyerItems = buyerRoleRes.json.items as Array<Record<string, unknown>>;
    assert.ok(buyerItems.length > 0);
    assert.ok(buyerItems.every((it) => it.role === 'BUYER'));
    assert.equal(buyerRoleRes.json.total, buyerItems.length);

    // Invalid role -> 400
    const badRoleRes = await rawHttpRequest(port, {
      method: 'GET',
      path: '/api/v1/admin/users?role=SUPERUSER',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminCookieA}` },
    });
    assert.equal(badRoleRes.status, 400);
    assert.equal(badRoleRes.json.error, 'INVALID_ROLE');

    // 6. Active filter: ?active=true
    const activeRes = await rawHttpRequest(port, {
      method: 'GET',
      path: '/api/v1/admin/users?active=true',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminCookieA}` },
    });
    assert.equal(activeRes.status, 200);
    const activeItems = activeRes.json.items as Array<Record<string, unknown>>;
    assert.ok(activeItems.every((it) => it.active === true));

    // Invalid active -> 400
    const badActiveRes = await rawHttpRequest(port, {
      method: 'GET',
      path: '/api/v1/admin/users?active=maybe',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminCookieA}` },
    });
    assert.equal(badActiveRes.status, 400);
    assert.equal(badActiveRes.json.error, 'INVALID_ACTIVE_FILTER');

    // 7. Search query: ?q=ananya
    const searchRes = await rawHttpRequest(port, {
      method: 'GET',
      path: '/api/v1/admin/users?q=ananya',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminCookieA}` },
    });
    assert.equal(searchRes.status, 200);
    const searchItems = searchRes.json.items as Array<Record<string, unknown>>;
    assert.ok(searchItems.length >= 1);
    assert.ok(searchItems.some((it) => String(it.displayName).toLowerCase().includes('ananya')));

    // 8. Keyset pagination: ?limit=2
    const page1Res = await rawHttpRequest(port, {
      method: 'GET',
      path: '/api/v1/admin/users?limit=2',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminCookieA}` },
    });
    assert.equal(page1Res.status, 200);
    const page1Items = page1Res.json.items as Array<Record<string, unknown>>;
    assert.equal(page1Items.length, 2);
    const cursor1 = page1Res.json.nextCursor as string;
    assert.ok(typeof cursor1 === 'string' && cursor1.length > 0);

    const page2Res = await rawHttpRequest(port, {
      method: 'GET',
      path: `/api/v1/admin/users?limit=2&cursor=${encodeURIComponent(cursor1)}`,
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${adminCookieA}` },
    });
    assert.equal(page2Res.status, 200);
    const page2Items = page2Res.json.items as Array<Record<string, unknown>>;
    assert.ok(page2Items.length >= 1);

    const page1Ids = new Set(page1Items.map((it) => it.id));
    for (const item2 of page2Items) {
      assert.equal(page1Ids.has(item2.id), false, 'Keyset pagination must not duplicate rows across pages');
    }
  });
});

test('[V4-08B.1-03] PG repository listTenantUsers enforces forced RLS app_runtime, COUNT(*) FILTER, and keyset cursor query', async () => {
  const executedQueries: Array<{ sql: string; params?: unknown[] }> = [];

  const fakePool = {
    async connect() {
      return {
        async query(sql: string, params?: unknown[]) {
          executedQueries.push({ sql, params });
          if (sql.includes('count_all')) {
            return {
              rows: [
                {
                  count_all: 5,
                  count_admin: 1,
                  count_buyer: 1,
                  count_agency: 1,
                  count_worker: 2,
                },
              ],
              rowCount: 1,
            };
          }
          if (sql.includes('filtered_total')) {
            return {
              rows: [{ filtered_total: 2 }],
              rowCount: 1,
            };
          }
          if (sql.includes('SELECT id, email, display_name')) {
            return {
              rows: [
                {
                  id: '11111111-0001-4111-8111-111111111101',
                  email: 'buyer@grandpalace.demo',
                  display_name: 'Ananya Rao',
                  role: 'BUYER',
                  property_id: DEV_PROPERTY_A,
                  active: true,
                  created_at: new Date('2026-12-28T10:00:00.000Z'),
                },
                {
                  id: '11111111-0001-4111-8111-111111111102',
                  email: 'admin@atithiops.demo',
                  display_name: 'Operations Admin',
                  role: 'ADMIN',
                  property_id: null,
                  active: true,
                  created_at: new Date('2026-12-28T09:00:00.000Z'),
                },
              ],
              rowCount: 2,
            };
          }
          return { rows: [], rowCount: 0 };
        },
        release() {},
      };
    },
    async query(sql: string, params?: unknown[]) {
      executedQueries.push({ sql, params });
      return { rows: [], rowCount: 0 };
    },
  };

  const pgRepo = createPgProductRepository(fakePool as never, { role: 'app_runtime' });

  const result = await pgRepo.listTenantUsers({
    tenantId: DEV_TENANT_A,
    role: 'ALL',
    active: 'all',
    q: 'ananya',
    limit: 25,
  });

  assert.equal(result.items.length, 2);
  assert.equal(result.countsByRole.ALL, 5);
  assert.equal(result.countsByRole.BUYER, 1);
  assert.equal(result.total, 2);

  const firstUser = result.items[0];
  assert.equal(firstUser.maskedEmail, 'b***@grandpalace.demo');
  assert.equal('email' in firstUser, false);
  assert.equal('password_hash' in firstUser, false);

  const sqlText = executedQueries.map((q) => q.sql).join('\n');
  assert.ok(sqlText.includes('SET LOCAL ROLE app_runtime'));
  assert.ok(sqlText.includes(`set_config('app.tenant_id'`));
  assert.ok(sqlText.includes('COUNT(*) FILTER (WHERE role = \'ADMIN\')'));
  assert.ok(sqlText.includes('ORDER BY created_at DESC, id DESC'));
  assert.ok(sqlText.includes("display_name ILIKE $"));
  assert.equal(/\bDELETE\s+FROM\b/i.test(sqlText), false);
});

test('[V4-08B.2-01] Admin user status & role routes enforce auth, ADMIN RBAC, CSRF/Origin, validation, cross-tenant 404, and self-guards', async () => {
  await withControlledProductServer({}, async ({ port, baseOrigin, passwords }) => {
    const login = async (email: string) => {
      const res = await rawHttpRequest(port, {
        method: 'POST',
        path: '/api/v1/auth/login',
        body: { email, password: passwords[email] },
      });
      assert.equal(res.status, 200);
      const user = res.json.user as { sub: string; role: string };
      return {
        userId: user.sub,
        rawCookie: extractRawSessionCookieValue(getSetCookieHeaders(res.headers)[0]),
        csrfToken: String(res.json.csrfToken),
      };
    };

    const buyer = await login('buyer@grandpalace.demo');
    const agency = await login('agency@deccancrew.demo');
    const worker = await login('worker@deccancrew.demo');
    const adminA = await login('admin@atithiops.demo');
    const buyerB = await login('buyer@royalcourt.demo');

    // 1. Unauthenticated -> 401
    const unauthStatus = await rawHttpRequest(port, {
      method: 'POST',
      path: `/api/v1/admin/users/${worker.userId}/status`,
      body: { active: false, reason: 'Unauth test reason' },
    });
    assert.equal(unauthStatus.status, 401);

    const unauthRole = await rawHttpRequest(port, {
      method: 'POST',
      path: `/api/v1/admin/users/${worker.userId}/role`,
      body: { role: 'ADMIN', reason: 'Unauth test reason' },
    });
    assert.equal(unauthRole.status, 401);

    // 2. Non-ADMIN roles -> 403 FORBIDDEN on both endpoints
    for (const caller of [buyer, agency, worker]) {
      const sRes = await rawHttpRequest(port, {
        method: 'POST',
        path: `/api/v1/admin/users/${worker.userId}/status`,
        headers: {
          Cookie: `${SESSION_COOKIE_NAME}=${caller.rawCookie}`,
          Origin: baseOrigin,
          'X-CSRF-Token': caller.csrfToken,
        },
        body: { active: false, reason: 'Unauthorized attempt' },
      });
      assert.equal(sRes.status, 403);
      assert.equal(sRes.json.error, 'FORBIDDEN');

      const rRes = await rawHttpRequest(port, {
        method: 'POST',
        path: `/api/v1/admin/users/${worker.userId}/role`,
        headers: {
          Cookie: `${SESSION_COOKIE_NAME}=${caller.rawCookie}`,
          Origin: baseOrigin,
          'X-CSRF-Token': caller.csrfToken,
        },
        body: { role: 'ADMIN', reason: 'Unauthorized escalation' },
      });
      assert.equal(rRes.status, 403);
      assert.equal(rRes.json.error, 'FORBIDDEN');
    }

    // 3. CSRF & Origin enforced on cookie-authenticated mutations
    const noOriginStatus = await rawHttpRequest(port, {
      method: 'POST',
      path: `/api/v1/admin/users/${worker.userId}/status`,
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${adminA.rawCookie}`,
        'X-CSRF-Token': adminA.csrfToken,
      },
      body: { active: false, reason: 'Missing origin header' },
    });
    assert.equal(noOriginStatus.status, 403);
    assert.equal(noOriginStatus.json.error, 'ORIGIN_FORBIDDEN');

    const badCsrfRole = await rawHttpRequest(port, {
      method: 'POST',
      path: `/api/v1/admin/users/${worker.userId}/role`,
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${adminA.rawCookie}`,
        Origin: baseOrigin,
        'X-CSRF-Token': 'invalid-csrf-token',
      },
      body: { role: 'BUYER', reason: 'Invalid CSRF token test' },
    });
    assert.equal(badCsrfRole.status, 403);
    assert.equal(badCsrfRole.json.error, 'CSRF_INVALID');

    // 4. Input validation errors
    const shortReasonStatus = await rawHttpRequest(port, {
      method: 'POST',
      path: `/api/v1/admin/users/${worker.userId}/status`,
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${adminA.rawCookie}`,
        Origin: baseOrigin,
        'X-CSRF-Token': adminA.csrfToken,
      },
      body: { active: false, reason: '  hi ' },
    });
    assert.equal(shortReasonStatus.status, 400);
    assert.equal(shortReasonStatus.json.error, 'INVALID_REASON');

    const badActiveType = await rawHttpRequest(port, {
      method: 'POST',
      path: `/api/v1/admin/users/${worker.userId}/status`,
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${adminA.rawCookie}`,
        Origin: baseOrigin,
        'X-CSRF-Token': adminA.csrfToken,
      },
      body: { active: 'false', reason: 'Boolean required check' },
    });
    assert.equal(badActiveType.status, 400);
    assert.equal(badActiveType.json.error, 'INVALID_STATUS_PAYLOAD');

    const badRoleValue = await rawHttpRequest(port, {
      method: 'POST',
      path: `/api/v1/admin/users/${worker.userId}/role`,
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${adminA.rawCookie}`,
        Origin: baseOrigin,
        'X-CSRF-Token': adminA.csrfToken,
      },
      body: { role: 'SUPERADMIN', reason: 'Invalid role check' },
    });
    assert.equal(badRoleValue.status, 400);
    assert.equal(badRoleValue.json.error, 'INVALID_ROLE');

    // 5. Cross-tenant isolation -> 404 USER_NOT_FOUND
    const crossTenantStatus = await rawHttpRequest(port, {
      method: 'POST',
      path: `/api/v1/admin/users/${buyerB.userId}/status`,
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${adminA.rawCookie}`,
        Origin: baseOrigin,
        'X-CSRF-Token': adminA.csrfToken,
      },
      body: { active: false, reason: 'Cross tenant suspend' },
    });
    assert.equal(crossTenantStatus.status, 404);
    assert.equal(crossTenantStatus.json.error, 'USER_NOT_FOUND');

    const crossTenantRole = await rawHttpRequest(port, {
      method: 'POST',
      path: `/api/v1/admin/users/${buyerB.userId}/role`,
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${adminA.rawCookie}`,
        Origin: baseOrigin,
        'X-CSRF-Token': adminA.csrfToken,
      },
      body: { role: 'WORKER', reason: 'Cross tenant role change' },
    });
    assert.equal(crossTenantRole.status, 404);
    assert.equal(crossTenantRole.json.error, 'USER_NOT_FOUND');

    // 6. Self-lockout & self-role-change guards -> 409
    const selfSuspend = await rawHttpRequest(port, {
      method: 'POST',
      path: `/api/v1/admin/users/${adminA.userId}/status`,
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${adminA.rawCookie}`,
        Origin: baseOrigin,
        'X-CSRF-Token': adminA.csrfToken,
      },
      body: { active: false, reason: 'Trying to suspend self' },
    });
    assert.equal(selfSuspend.status, 409);
    assert.equal(selfSuspend.json.error, 'SELF_SUSPEND_FORBIDDEN');

    const selfRoleChange = await rawHttpRequest(port, {
      method: 'POST',
      path: `/api/v1/admin/users/${adminA.userId}/role`,
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${adminA.rawCookie}`,
        Origin: baseOrigin,
        'X-CSRF-Token': adminA.csrfToken,
      },
      body: { role: 'BUYER', reason: 'Trying to demote self' },
    });
    assert.equal(selfRoleChange.status, 409);
    assert.equal(selfRoleChange.json.error, 'SELF_ROLE_CHANGE_FORBIDDEN');
  });
});

test('[V4-08B.2-02] Suspend/reactivate, role change, LAST_ADMIN_PROTECTED, immediate session revocation, audit log, and zero PII leakage', async () => {
  await withControlledProductServer({}, async ({ port, baseOrigin, passwords, repo, getNowMs }) => {
    const login = async (email: string) => {
      const res = await rawHttpRequest(port, {
        method: 'POST',
        path: '/api/v1/auth/login',
        body: { email, password: passwords[email] },
      });
      assert.equal(res.status, 200);
      const user = res.json.user as { sub: string; role: string };
      const rawCookie = extractRawSessionCookieValue(getSetCookieHeaders(res.headers)[0]);
      return {
        userId: user.sub,
        rawCookie,
        digest: hashCookieSessionToken(rawCookie),
        bearerToken: String(res.json.token),
        csrfToken: String(res.json.csrfToken),
      };
    };

    const adminA = await login('admin@atithiops.demo');
    const worker = await login('worker@deccancrew.demo');
    const buyer = await login('buyer@grandpalace.demo');

    // 1. LAST_ADMIN_PROTECTED on both suspend and demote when only 1 active ADMIN exists
    await assert.rejects(
      () =>
        repo.updateAdminUserStatus({
          tenantId: DEV_TENANT_A,
          actorUserId: buyer.userId,
          targetUserId: adminA.userId,
          active: false,
          reason: 'Attempting last admin suspend',
          nowIso: new Date(getNowMs()).toISOString(),
        }),
      (err: unknown) =>
        err instanceof ProductApiError &&
        err.code === 'LAST_ADMIN_PROTECTED' &&
        err.status === 409
    );

    await assert.rejects(
      () =>
        repo.updateAdminUserRole({
          tenantId: DEV_TENANT_A,
          actorUserId: buyer.userId,
          targetUserId: adminA.userId,
          role: 'BUYER',
          reason: 'Attempting last admin demote',
          nowIso: new Date(getNowMs()).toISOString(),
        }),
      (err: unknown) =>
        err instanceof ProductApiError &&
        err.code === 'LAST_ADMIN_PROTECTED' &&
        err.status === 409
    );

    // 2. Suspend worker -> immediately revokes cookie & bearer sessions, returns masked record, writes audit event
    const suspendRes = await rawHttpRequest(port, {
      method: 'POST',
      path: `/api/v1/admin/users/${worker.userId}/status`,
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${adminA.rawCookie}`,
        Origin: baseOrigin,
        'X-CSRF-Token': adminA.csrfToken,
      },
      body: { active: false, reason: 'Offboarded seasonal contractor' },
    });
    assert.equal(suspendRes.status, 200);
    assert.equal(suspendRes.json.auditAction, 'USER_SUSPENDED');
    assert.equal(suspendRes.json.revokedCookieSessions, 1);
    assert.equal(suspendRes.json.revokedBearerSessions, 1);

    const suspendedUser = suspendRes.json.user as Record<string, unknown>;
    assert.equal(suspendedUser.active, false);
    assert.match(String(suspendedUser.maskedEmail), /^[a-z0-9]\*\*\*@/i);
    assert.equal('email' in suspendedUser, false);
    assert.equal('passwordHash' in suspendedUser, false);
    assert.equal('password_hash' in suspendedUser, false);
    assert.equal(JSON.stringify(suspendRes.json).includes('worker@deccancrew.demo'), false);

    // Worker cookie session is durably revoked with reason REVOKED
    const workerCookieLookup = await repo.lookupCookieSession(worker.digest);
    assert.equal(workerCookieLookup?.session.revokeReason, 'REVOKED');
    assert.ok(workerCookieLookup?.session.revokedAt);

    // Both cookie and bearer requests fail immediately
    const workerCookieProbe = await rawHttpRequest(port, {
      method: 'GET',
      path: '/api/v1/auth/session',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${worker.rawCookie}` },
    });
    assert.equal(workerCookieProbe.status, 401);
    assert.equal(workerCookieProbe.json.error, 'TOKEN_REVOKED');

    const workerBearerProbe = await rawHttpRequest(port, {
      method: 'GET',
      path: '/api/v1/auth/session',
      headers: { Authorization: `Bearer ${worker.bearerToken}` },
    });
    assert.equal(workerBearerProbe.status, 401);
    assert.equal(workerBearerProbe.json.error, 'TOKEN_REVOKED');

    // 3. Reactivate worker -> restores access & records USER_REACTIVATED audit event
    const reactivateRes = await rawHttpRequest(port, {
      method: 'POST',
      path: `/api/v1/admin/users/${worker.userId}/status`,
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${adminA.rawCookie}`,
        Origin: baseOrigin,
        'X-CSRF-Token': adminA.csrfToken,
      },
      body: { active: true, reason: 'Returned for wedding peak season' },
    });
    assert.equal(reactivateRes.status, 200);
    assert.equal(reactivateRes.json.auditAction, 'USER_REACTIVATED');
    assert.equal((reactivateRes.json.user as { active: boolean }).active, true);

    const workerAudit = await repo.listAuditEventsForTarget?.(DEV_TENANT_A, worker.userId);
    assert.ok(workerAudit && workerAudit.length === 2);
    assert.equal(workerAudit[0].action, 'USER_SUSPENDED');
    assert.equal(workerAudit[0].actorId, adminA.userId);
    assert.equal(workerAudit[0].reason, 'Offboarded seasonal contractor');
    assert.equal(workerAudit[1].action, 'USER_REACTIVATED');
    assert.equal(workerAudit[1].actorId, adminA.userId);

    // 4. Role change (promote buyer -> ADMIN) immediately revokes cookie (ROLE_CHANGED) & bearer sessions
    const roleRes = await rawHttpRequest(port, {
      method: 'POST',
      path: `/api/v1/admin/users/${buyer.userId}/role`,
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${adminA.rawCookie}`,
        Origin: baseOrigin,
        'X-CSRF-Token': adminA.csrfToken,
      },
      body: { role: 'ADMIN', reason: 'Backup operations administrator' },
    });
    assert.equal(roleRes.status, 200);
    assert.equal(roleRes.json.auditAction, 'USER_ROLE_CHANGED');
    assert.equal(roleRes.json.revokedCookieSessions, 1);
    assert.equal(roleRes.json.revokedBearerSessions, 1);
    const promotedUser = roleRes.json.user as Record<string, unknown>;
    assert.equal(promotedUser.role, 'ADMIN');
    assert.equal('email' in promotedUser, false);
    assert.equal('passwordHash' in promotedUser, false);
    assert.equal(JSON.stringify(roleRes.json).includes('buyer@grandpalace.demo'), false);

    const buyerCookieLookup = await repo.lookupCookieSession(buyer.digest);
    assert.equal(buyerCookieLookup?.session.revokeReason, 'ROLE_CHANGED');
    assert.ok(buyerCookieLookup?.session.revokedAt);

    const buyerCookieProbe = await rawHttpRequest(port, {
      method: 'GET',
      path: '/api/v1/auth/session',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${buyer.rawCookie}` },
    });
    assert.equal(buyerCookieProbe.status, 401);
    assert.equal(buyerCookieProbe.json.error, 'TOKEN_REVOKED');

    const buyerBearerProbe = await rawHttpRequest(port, {
      method: 'GET',
      path: '/api/v1/auth/session',
      headers: { Authorization: `Bearer ${buyer.bearerToken}` },
    });
    assert.equal(buyerBearerProbe.status, 401);
    assert.equal(buyerBearerProbe.json.error, 'TOKEN_REVOKED');

    const buyerAudit = await repo.listAuditEventsForTarget?.(DEV_TENANT_A, buyer.userId);
    assert.ok(buyerAudit && buyerAudit.length === 1);
    assert.equal(buyerAudit[0].action, 'USER_ROLE_CHANGED');
    assert.equal(buyerAudit[0].metadata.previousRole, 'BUYER');
    assert.equal(buyerAudit[0].metadata.nextRole, 'ADMIN');
  });
});

test('[V4-08B.2-03] PG repository updateAdminUserStatus & updateAdminUserRole enforce forced-RLS app_runtime, FOR UPDATE last-admin guard, revocation, and audit_events', async () => {
  const executedQueries: Array<{ sql: string; params?: unknown[] }> = [];
  const adminId = '11111111-0001-4111-8111-111111111104';
  const buyerId = '11111111-0001-4111-8111-111111111101';
  const nowIso = '2026-12-28T12:00:00.000Z';

  let mode: 'sole-admin' | 'buyer-suspend' | 'buyer-role' = 'sole-admin';
  const adminRow = {
    id: adminId,
    email: 'admin@atithiops.demo',
    display_name: 'Ops Admin',
    role: 'ADMIN',
    property_id: null,
    active: true,
    created_at: new Date('2026-12-01T00:00:00.000Z'),
  };
  const buyerRow = {
    id: buyerId,
    email: 'buyer@grandpalace.demo',
    display_name: 'Ananya Rao',
    role: 'BUYER',
    property_id: DEV_PROPERTY_A,
    active: true,
    created_at: new Date('2026-12-01T00:00:00.000Z'),
  };

  const fakePool = {
    async connect() {
      return {
        async query(sql: string, params?: unknown[]) {
          executedQueries.push({ sql, params });
          if (sql.includes('FOR UPDATE')) {
            if (mode === 'sole-admin') return { rows: [adminRow], rowCount: 1 };
            return { rows: [buyerRow, adminRow], rowCount: 2 };
          }
          if (sql.includes('UPDATE atithi_product_v1.users')) {
            if (mode === 'buyer-suspend') {
              return { rows: [{ ...buyerRow, active: false }], rowCount: 1 };
            }
            return { rows: [{ ...buyerRow, role: 'AGENCY' }], rowCount: 1 };
          }
          if (sql.includes('UPDATE atithi_product_v1.cookie_sessions')) {
            return { rows: [], rowCount: 2 };
          }
          if (sql.includes('UPDATE atithi_product_v1.sessions')) {
            return { rows: [], rowCount: 1 };
          }
          if (sql.includes('INSERT INTO atithi_product_v1.audit_events')) {
            return { rows: [], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        },
        release() {},
      };
    },
    async query(sql: string, params?: unknown[]) {
      executedQueries.push({ sql, params });
      return { rows: [], rowCount: 0 };
    },
  };

  const pgRepo = createPgProductRepository(fakePool as never, { role: 'app_runtime' });

  // 1. Sole admin protection -> 409 LAST_ADMIN_PROTECTED
  mode = 'sole-admin';
  await assert.rejects(
    () =>
      pgRepo.updateAdminUserStatus({
        tenantId: DEV_TENANT_A,
        actorUserId: buyerId,
        targetUserId: adminId,
        active: false,
        reason: 'Last admin guard test',
        nowIso,
      }),
    (err: unknown) =>
      err instanceof Error &&
      'code' in err &&
      (err as { code: string }).code === 'LAST_ADMIN_PROTECTED'
  );

  // 2. Suspend buyer -> revokes cookie_sessions ('REVOKED') + sessions + writes USER_SUSPENDED audit event
  mode = 'buyer-suspend';
  const suspended = await pgRepo.updateAdminUserStatus({
    tenantId: DEV_TENANT_A,
    actorUserId: adminId,
    targetUserId: buyerId,
    active: false,
    reason: 'Contract completed safely',
    nowIso,
  });
  assert.equal(suspended.user.active, false);
  assert.equal(suspended.user.maskedEmail, 'b***@grandpalace.demo');
  assert.equal('email' in suspended.user, false);
  assert.equal(suspended.revokedCookieSessions, 2);
  assert.equal(suspended.revokedBearerSessions, 1);
  assert.equal(suspended.auditEvent.action, 'USER_SUSPENDED');

  // 3. Role change -> revokes cookie_sessions ('ROLE_CHANGED') + sessions + writes USER_ROLE_CHANGED audit event
  mode = 'buyer-role';
  const roleChanged = await pgRepo.updateAdminUserRole({
    tenantId: DEV_TENANT_A,
    actorUserId: adminId,
    targetUserId: buyerId,
    role: 'AGENCY',
    reason: 'Transferred to agency operations',
    nowIso,
  });
  assert.equal(roleChanged.user.role, 'AGENCY');
  assert.equal(roleChanged.revokedCookieSessions, 2);
  assert.equal(roleChanged.revokedBearerSessions, 1);
  assert.equal(roleChanged.auditEvent.action, 'USER_ROLE_CHANGED');

  const sqlText = executedQueries.map((q) => q.sql).join('\n');
  assert.ok(sqlText.includes('SET LOCAL ROLE app_runtime'));
  assert.ok(sqlText.includes(`set_config('app.tenant_id'`));
  assert.ok(sqlText.includes('FOR UPDATE'));
  assert.ok(sqlText.includes("revoke_reason = COALESCE(revoke_reason, 'REVOKED')"));
  assert.ok(sqlText.includes("revoke_reason = COALESCE(revoke_reason, 'ROLE_CHANGED')"));
  assert.ok(sqlText.includes('UPDATE atithi_product_v1.sessions'));
  assert.ok(sqlText.includes('INSERT INTO atithi_product_v1.audit_events'));
  assert.equal(/\bDELETE\s+FROM\b/i.test(sqlText), false);
});

test('[V4-08C.1-P1-01] Admin audit reason rejects Aadhaar, PAN, OTP, Bearer, JWT, and password strings with 400 REASON_SENSITIVE_DATA_REJECTED and never persists', async () => {
  await withControlledProductServer({}, async ({ port, baseOrigin, passwords, repo, getNowMs }) => {
    const login = async (email: string) => {
      const res = await rawHttpRequest(port, {
        method: 'POST',
        path: '/api/v1/auth/login',
        body: { email, password: passwords[email] },
      });
      assert.equal(res.status, 200);
      const user = res.json.user as { sub: string };
      return {
        userId: user.sub,
        rawCookie: extractRawSessionCookieValue(getSetCookieHeaders(res.headers)[0]),
        csrfToken: String(res.json.csrfToken),
      };
    };

    const adminA = await login('admin@atithiops.demo');
    const worker = await login('worker@deccancrew.demo');

    const sensitiveSamples: Array<{ label: string; reason: string }> = [
      { label: 'aadhaar-spaced', reason: 'Verified ID 1234 5678 9012 on call' },
      { label: 'aadhaar-dashed', reason: 'Mismatch for 1234-5678-9012 record' },
      { label: 'aadhaar-compact', reason: 'Duplicate account 123456789012 flagged' },
      { label: 'pan-upper', reason: 'PAN ABCDE1234F pasted into note' },
      { label: 'pan-lower', reason: 'Checked abcde1234f manually' },
      { label: 'otp-prefix', reason: 'User shared otp 482910 on phone' },
      { label: 'otp-suffix', reason: 'Used 482910 otp to verify login' },
      { label: 'pin-code', reason: 'Reset code: 912345 requested' },
      { label: 'bearer-header', reason: 'Saw ' + 'Bear' + 'er ' + 'abcdefghij in screenshot' },
      { label: 'jwt-string', reason: 'Exposed eyJhbGciOiJIUzI1NiJ9.payload token' },
      { label: 'password-kv', reason: 'Temp password=MySecret123 shared' },
      { label: 'api-key-kv', reason: 'Rotated ' + 'api_' + ['key: sk', 'live', 'demo999'].join('_') },
      { label: 'secret-kv', reason: 'Leaked secret=topsecret99' },
      { label: 'token-kv', reason: 'Revoked token: zxy987654' },
      { label: 'bearer-zero-width', reason: 'Saw be\u200Barer abcdefghij in log' },
      { label: 'aadhaar-zero-width', reason: 'Checked 1234\u200B5678\u200B9012 id' },
      { label: 'aadhaar-fullwidth', reason: 'ID \uFF11\uFF12\uFF13\uFF14\uFF15\uFF16\uFF17\uFF18\uFF19\uFF10\uFF11\uFF12 noted' },
      { label: 'aadhaar-unseparated-prefixed', reason: 'Flagged ID123456789012 account' },
      { label: 'phone-plain', reason: 'Called 9876543210 earlier today' },
      { label: 'phone-plus91-spaced', reason: 'Dialed +91 9876543210 for check' },
      { label: 'phone-plus91-dashed', reason: 'Reached +91-8123456789 directly' },
      { label: 'phone-fullwidth', reason: 'Phone \uFF19\uFF18\uFF17\uFF16\uFF15\uFF14\uFF13\uFF12\uFF11\uFF10 logged' },
      { label: 'email-plain', reason: 'Sent notice to alice.smith@example.com' },
      { label: 'email-fullwidth', reason: 'Contact \uFF41\uFF4C\uFF49\uFF43\uFF45\uFF20\uFF45\uFF58\uFF41\uFF4D\uFF50\uFF4C\uFF45\uFF0E\uFF43\uFF4F\uFF4D' },
    ];

    for (const sample of sensitiveSamples) {
      const statusRes = await rawHttpRequest(port, {
        method: 'POST',
        path: `/api/v1/admin/users/${worker.userId}/status`,
        headers: {
          Cookie: `${SESSION_COOKIE_NAME}=${adminA.rawCookie}`,
          Origin: baseOrigin,
          'X-CSRF-Token': adminA.csrfToken,
        },
        body: { active: false, reason: sample.reason },
      });
      assert.equal(statusRes.status, 400, `status endpoint must reject ${sample.label}`);
      assert.equal(statusRes.json.error, 'REASON_SENSITIVE_DATA_REJECTED', sample.label);

      const roleRes = await rawHttpRequest(port, {
        method: 'POST',
        path: `/api/v1/admin/users/${worker.userId}/role`,
        headers: {
          Cookie: `${SESSION_COOKIE_NAME}=${adminA.rawCookie}`,
          Origin: baseOrigin,
          'X-CSRF-Token': adminA.csrfToken,
        },
        body: { role: 'BUYER', reason: sample.reason },
      });
      assert.equal(roleRes.status, 400, `role endpoint must reject ${sample.label}`);
      assert.equal(roleRes.json.error, 'REASON_SENSITIVE_DATA_REJECTED', sample.label);
    }

    // Zero-width-only string fails length check after stripping format characters
    const invisibleOnlyRes = await rawHttpRequest(port, {
      method: 'POST',
      path: `/api/v1/admin/users/${worker.userId}/status`,
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${adminA.rawCookie}`,
        Origin: baseOrigin,
        'X-CSRF-Token': adminA.csrfToken,
      },
      body: { active: false, reason: '\u200B\u200B\u200B\u200B\u200B\u200B' },
    });
    assert.equal(invisibleOnlyRes.status, 400);
    assert.equal(invisibleOnlyRes.json.error, 'INVALID_REASON');

    // Direct repository call defense-in-depth also rejects without persisting
    await assert.rejects(
      () =>
        repo.updateAdminUserStatus({
          tenantId: DEV_TENANT_A,
          actorUserId: adminA.userId,
          targetUserId: worker.userId,
          active: false,
          reason: 'PAN ABCDE1234F pasted directly',
          nowIso: new Date(getNowMs()).toISOString(),
        }),
      (err: unknown) =>
        err instanceof ProductApiError &&
        err.status === 400 &&
        err.code === 'REASON_SENSITIVE_DATA_REJECTED'
    );

    const auditAfterRejects = await repo.listAuditEventsForTarget?.(DEV_TENANT_A, worker.userId);
    assert.equal(auditAfterRejects?.length ?? 0, 0, 'Zero rejected reasons may persist into audit_events');

    const workerStillActive = await repo.getUserById(DEV_TENANT_A, worker.userId);
    assert.equal(workerStillActive?.active, true, 'Rejected suspension must leave user active');
  });
});

test('[V4-08S.1-01] Login enforces application/json Content-Type, blocks cross-origin/cross-site login CSRF, and emits 16-hex sessionRef handles', async () => {
  await withControlledProductServer({}, async ({ port, baseOrigin, passwords }) => {
    const email = 'buyer@grandpalace.demo';
    const password = passwords[email];
    const sendRawLogin = (opts: {
      headers?: Record<string, string>;
      rawBody: string;
    }): Promise<RawHttpResponse> =>
      new Promise((resolve, reject) => {
        const req = http.request(
          {
            hostname: '127.0.0.1',
            port,
            method: 'POST',
            path: '/api/v1/auth/login',
            headers: {
              Host: `127.0.0.1:${port}`,
              'Content-Length': String(Buffer.byteLength(opts.rawBody)),
              ...(opts.headers ?? {}),
            },
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on('data', (c: Buffer) => chunks.push(c));
            res.on('end', () => {
              const text = Buffer.concat(chunks).toString('utf8');
              resolve({
                status: res.statusCode ?? 0,
                headers: res.headers,
                bodyText: text,
                json: text ? (JSON.parse(text) as Record<string, unknown>) : {},
              });
            });
          }
        );
        req.on('error', reject);
        req.write(opts.rawBody);
        req.end();
      });

    const jsonBody = JSON.stringify({ email, password });

    // 1. Non-JSON Content-Type headers -> 415 UNSUPPORTED_MEDIA_TYPE
    const badContentTypes = [
      undefined,
      'text/plain',
      'application/x-www-form-urlencoded',
      'multipart/form-data; boundary=----ao',
      'application/jsonfoo',
    ];
    for (const ct of badContentTypes) {
      const res = await sendRawLogin({
        headers: ct ? { 'Content-Type': ct } : {},
        rawBody: jsonBody,
      });
      assert.equal(res.status, 415, `expected 415 for Content-Type=${String(ct)}`);
      assert.equal(res.json.error, 'UNSUPPORTED_MEDIA_TYPE');
    }

    // 2. Cross-origin / null / empty Origin and Sec-Fetch-Site: cross-site -> 403 ORIGIN_FORBIDDEN
    const badOriginHeaders: Array<{ label: string; headers: Record<string, string> }> = [
      { label: 'cross-origin', headers: { Origin: 'https://evil.example' } },
      { label: 'null-origin', headers: { Origin: 'null' } },
      { label: 'empty-origin', headers: { Origin: '' } },
      { label: 'sec-fetch-cross-site', headers: { 'Sec-Fetch-Site': 'cross-site' } },
    ];
    for (const sample of badOriginHeaders) {
      const res = await sendRawLogin({
        headers: { 'Content-Type': 'application/json', ...sample.headers },
        rawBody: jsonBody,
      });
      assert.equal(res.status, 403, `expected 403 for ${sample.label}`);
      assert.equal(res.json.error, 'ORIGIN_FORBIDDEN');
    }

    // 3. Valid same-origin login with charset suffix -> 200 OK
    const charsetSameOriginRes = await sendRawLogin({
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        Origin: baseOrigin,
      },
      rawBody: jsonBody,
    });
    assert.equal(charsetSameOriginRes.status, 200);

    // 4. Non-browser login without Origin and with charset suffix -> 200 OK
    const nonBrowserRes = await sendRawLogin({
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      rawBody: jsonBody,
    });
    assert.equal(nonBrowserRes.status, 200);

    // 5. Masked sessionRef handle is 16 hex chars (64-bit)
    const refHandle = deriveSessionRefHandle('a'.repeat(64));
    assert.match(refHandle, /^sess_[0-9a-f]{16}$/);
  });
});

test('[V4-08S.2-01] assertSafeAuditReason rejects Unicode dashes, Devanagari digits, spaced/dashed/dotted Indian phones, and Cyrillic homoglyphs', async () => {
  await withControlledProductServer({}, async ({ port, baseOrigin, passwords }) => {
    const adminLogin = await rawHttpRequest(port, {
      method: 'POST',
      path: '/api/v1/auth/login',
      body: { email: 'admin@atithiops.demo', password: passwords['admin@atithiops.demo'] },
    });
    assert.equal(adminLogin.status, 200);
    const adminCookie = extractRawSessionCookieValue(getSetCookieHeaders(adminLogin.headers)[0]);
    const adminCsrf = String(adminLogin.json.csrfToken);

    const workerLogin = await rawHttpRequest(port, {
      method: 'POST',
      path: '/api/v1/auth/login',
      body: { email: 'worker@deccancrew.demo', password: passwords['worker@deccancrew.demo'] },
    });
    assert.equal(workerLogin.status, 200);
    const workerId = (workerLogin.json.user as { sub: string }).sub;

    const bypassSamples: Array<{ label: string; reason: string }> = [
      // 1. Unicode dashes (en-dash \u2013, em-dash \u2014, minus \u2212, hyphen \u2010)
      { label: 'aadhaar-en-dash', reason: 'Checked 1234\u20135678\u20139012 on file' },
      { label: 'aadhaar-em-dash', reason: 'Checked 1234\u20145678\u20149012 on file' },
      { label: 'aadhaar-minus-sign', reason: 'Checked 1234\u22125678\u22129012 on file' },
      { label: 'phone-unicode-hyphen', reason: 'Called +91\u201098765\u201043210 today' },

      // 2. Devanagari digits (\u0966-\u096F)
      { label: 'aadhaar-devanagari', reason: 'ID \u0967\u0968\u0969\u096A \u096B\u096C\u096D\u096E \u096F\u0966\u0967\u0968 logged' },
      { label: 'phone-devanagari', reason: 'Call \u096F\u096E\u096D\u096C\u096B\u096A\u0969\u0968\u0967\u0966 now' },
      { label: 'otp-devanagari', reason: 'Shared otp \u0967\u0968\u0969\u096A\u096B\u096C with user' },

      // 3. Spaced / dashed / dotted Indian phone numbers
      { label: 'phone-5-5-space', reason: 'Called 98765 43210 before shift' },
      { label: 'phone-5-5-dash', reason: 'Called 98765-43210 before shift' },
      { label: 'phone-5-5-dot', reason: 'Called 98765.43210 before shift' },
      { label: 'phone-3-3-4-space', reason: 'Called 987 654 3210 before shift' },
      { label: 'phone-3-3-4-dot', reason: 'Called +91.987.654.3210 before shift' },
      { label: 'phone-3-3-4-dash', reason: 'Called +91-812-345-6789 before shift' },

      // 4. Cyrillic homoglyphs before bearer / password / eyJ checks
      { label: 'bearer-cyrillic', reason: 'Used b\u0435\u0430r\u0435r secret123456 token' },
      { label: 'password-cyrillic', reason: 'Reset p\u0430ssw\u043Erd: TempPass123' },
      { label: 'eyJ-cyrillic', reason: 'Pasted \u0435\u0443JhbGciOiJIUzI1NiJ9 value' },
      { label: 'bearer-cyrillic-upper', reason: 'Sent B\u0415\u0410R\u0415R abcdef123456' },
    ];

    for (const sample of bypassSamples) {
      const res = await rawHttpRequest(port, {
        method: 'POST',
        path: `/api/v1/admin/users/${workerId}/status`,
        headers: {
          Cookie: `${SESSION_COOKIE_NAME}=${adminCookie}`,
          Origin: baseOrigin,
          'X-CSRF-Token': adminCsrf,
        },
        body: { active: false, reason: sample.reason },
      });
      assert.equal(res.status, 400, `expected 400 for ${sample.label}`);
      assert.equal(res.json.error, 'REASON_SENSITIVE_DATA_REJECTED', sample.label);
    }

    // Benign prose remains accepted (returns 200 OK and does not falsely trigger)
    const benignRes = await rawHttpRequest(port, {
      method: 'POST',
      path: `/api/v1/admin/users/${workerId}/status`,
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${adminCookie}`,
        Origin: baseOrigin,
        'X-CSRF-Token': adminCsrf,
      },
      body: { active: false, reason: 'Routine shift compliance review — no active violations.' },
    });
    assert.equal(benignRes.status, 200);
  });
});

test('[V4-08A.3-P1-8] assertSafeAuditReason rejects dotted/spaced/slashed cards, Aadhaar, phones, PAN, multi-script digits, and Greek/Cyrillic homoglyphs', async () => {
  await withControlledProductServer({}, async ({ port, baseOrigin, passwords }) => {
    const adminLogin = await rawHttpRequest(port, {
      method: 'POST',
      path: '/api/v1/auth/login',
      body: { email: 'admin@atithiops.demo', password: passwords['admin@atithiops.demo'] },
    });
    assert.equal(adminLogin.status, 200);
    const adminCookie = extractRawSessionCookieValue(getSetCookieHeaders(adminLogin.headers)[0]);
    const adminCsrf = String(adminLogin.json.csrfToken);

    const workerLogin = await rawHttpRequest(port, {
      method: 'POST',
      path: '/api/v1/auth/login',
      body: { email: 'worker@deccancrew.demo', password: passwords['worker@deccancrew.demo'] },
    });
    assert.equal(workerLogin.status, 200);
    const workerId = (workerLogin.json.user as { sub: string }).sub;

    const bypassSamples: Array<{ label: string; reason: string }> = [
      // Separator-obfuscated cards, Aadhaar, phone, PAN
      { label: 'card-dotted', reason: 'Card 4111.1111.1111.1111 recorded' },
      { label: 'card-slashed', reason: 'Card 4111/1111/1111/1111 recorded' },
      { label: 'card-mixed-sep', reason: 'Card 41.11-11/11 1111 1111 recorded' },
      { label: 'aadhaar-dotted', reason: 'ID 1234.5678.9012 logged' },
      { label: 'aadhaar-slashed', reason: 'ID 1234/5678/9012 logged' },
      { label: 'phone-4-3-3-space', reason: 'Called 9876 543 210 before shift' },
      { label: 'phone-4-3-3-dot', reason: 'Called 9876.543.210 before shift' },
      { label: 'phone-2-2-2-2-2-mixed', reason: 'Called 98.76 54-32/10 before shift' },
      { label: 'pan-spaced', reason: 'PAN ABCDE 1234 F submitted' },
      { label: 'pan-dotted', reason: 'PAN ABCDE.1234.F submitted' },
      { label: 'pan-dashed', reason: 'PAN ABCDE-1234-F submitted' },

      // Universal Unicode \p{Nd} digits (Telugu, Arabic-Indic, Bengali)
      { label: 'aadhaar-telugu-digits', reason: 'ID \u0C67\u0C68\u0C69\u0C6A \u0C6B\u0C6C\u0C6D\u0C6E \u0C6F\u0C66\u0C67\u0C68 logged' },
      { label: 'phone-telugu-digits', reason: 'Call \u0C6F\u0C6E\u0C6D\u0C6C\u0C6B\u0C6A\u0C69\u0C68\u0C67\u0C66 now' },
      { label: 'phone-arabic-indic', reason: 'Call \u0669\u0668\u0667\u0666\u0665\u0664\u0663\u0662\u0661\u0660 now' },
      { label: 'aadhaar-bengali-digits', reason: 'ID \u09E7\u09E8\u09E9\u09EA.\u09EB\u09EC\u09ED\u09EE.\u09EF\u09E6\u09E7\u09E8 logged' },

      // Greek & Cyrillic confusables
      { label: 'password-greek-omicron', reason: 'Reset passw\u03BFrd: Temp123' },
      { label: 'password-greek-rho-alpha-omicron', reason: 'Reset \u03C1\u03B1ssw\u03BFrd: Temp123' },
      { label: 'bearer-greek-epsilon-alpha', reason: 'Used b\u03B5\u03B1r\u03B5r token1234' },
      { label: 'bearer-greek-beta-lower', reason: 'Used \u03B2\u03B5\u03B1r\u03B5r token' },
      { label: 'bearer-greek-beta-upper', reason: 'Used \u0392\u03B5\u03B1r\u03B5r token' },
      { label: 'password-greek-omicron-short', reason: 'passw\u03BFrd: Temp123' },
      { label: 'password-cyrillic-s', reason: 'Reset p\u0430\u0455\u0455w\u043Erd: Temp123' },
      { label: 'secret-cyrillic-s-e', reason: 'Leaked \u0455\u0435\u0441r\u0435t=abc123' },
    ];

    for (const sample of bypassSamples) {
      const res = await rawHttpRequest(port, {
        method: 'POST',
        path: `/api/v1/admin/users/${workerId}/status`,
        headers: {
          Cookie: `${SESSION_COOKIE_NAME}=${adminCookie}`,
          Origin: baseOrigin,
          'X-CSRF-Token': adminCsrf,
        },
        body: { active: false, reason: sample.reason },
      });
      assert.equal(res.status, 400, `expected 400 for ${sample.label}`);
      assert.equal(res.json.error, 'REASON_SENSITIVE_DATA_REJECTED', sample.label);
    }

    // Benign ISO date prose remains accepted
    const dateBenignRes = await rawHttpRequest(port, {
      method: 'POST',
      path: `/api/v1/admin/users/${workerId}/status`,
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${adminCookie}`,
        Origin: baseOrigin,
        'X-CSRF-Token': adminCsrf,
      },
      body: { active: false, reason: 'Scheduled audit review on 2026-12-28 14:30 — no issues.' },
    });
    assert.equal(dateBenignRes.status, 200);
  });
});

test('[V4-08BRUTAL-01] POST /api/v1/bookings rejects foreign-property BUYER creation with 403 FORBIDDEN in handler & PG repository', async () => {
  const { productSessionSecret, qrSigningSecret, passwords } = buildTestSecrets();
  const unboundBuyerId = crypto.randomUUID();
  const unboundBuyerEmail = 'buyer-unbound@grandpalace.demo';
  const unboundBuyerPass = 'UnboundBuyer!Pass123';
  const repo = createInMemoryProductRepository({
    seedUsers: [
      {
        tenantId: DEV_TENANT_A,
        id: '11111111-1111-4111-8111-111111111101',
        email: 'buyer@grandpalace.demo',
        role: 'BUYER',
        displayName: 'Grand Palace Buyer',
        propertyId: DEV_PROPERTY_A,
        passwordHash: hashPassword(passwords['buyer@grandpalace.demo']),
      },
      {
        tenantId: DEV_TENANT_A,
        id: unboundBuyerId,
        email: unboundBuyerEmail,
        role: 'BUYER',
        displayName: 'Unbound Buyer',
        propertyId: null,
        passwordHash: hashPassword(unboundBuyerPass),
      },
      {
        tenantId: DEV_TENANT_A,
        id: '11111111-1111-4111-8111-111111111105',
        email: 'admin@atithiops.demo',
        role: 'ADMIN',
        displayName: 'Ops Admin',
        propertyId: null,
        passwordHash: hashPassword(passwords['admin@atithiops.demo']),
      },
    ],
  });
  const ctx = createProductApiContext({
    repository: repo,
    productSessionSecret,
    qrSigningSecret,
    devPasswordMap: passwords,
  });
  const server = http.createServer((req, res) => {
    void handleProductApiRequest(req, res, ctx);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  const origin = `http://127.0.0.1:${port}`;
  try {
    const loginBuyer = await rawHttpRequest(port, {
      method: 'POST',
      path: '/api/v1/auth/login',
      body: { email: 'buyer@grandpalace.demo', password: passwords['buyer@grandpalace.demo'] },
    });
    assert.equal(loginBuyer.status, 200);
    const buyerCookie = extractRawSessionCookieValue(getSetCookieHeaders(loginBuyer.headers)[0]);
    const buyerCsrf = String(loginBuyer.json.csrfToken);

    const foreignPropId = crypto.randomUUID();
    const foreignCreate = await rawHttpRequest(port, {
      method: 'POST',
      path: '/api/v1/bookings',
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${buyerCookie}`,
        Origin: origin,
        'X-CSRF-Token': buyerCsrf,
        'Idempotency-Key': 'idem-foreign-prop-403-1',
      },
      body: {
        propertyId: foreignPropId,
        title: 'Foreign Property Attempt',
        roleCode: 'STEWARD',
        headcount: 2,
        startsAt: '2026-12-29T18:00:00.000Z',
        endsAt: '2026-12-30T00:00:00.000Z',
      },
    });
    assert.equal(foreignCreate.status, 403);
    assert.equal(foreignCreate.json.error, 'FORBIDDEN');

    const foreignPropBCreate = await rawHttpRequest(port, {
      method: 'POST',
      path: '/api/v1/bookings',
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${buyerCookie}`,
        Origin: origin,
        'X-CSRF-Token': buyerCsrf,
        'Idempotency-Key': 'idem-foreign-propb-403-2',
      },
      body: {
        propertyId: DEV_PROPERTY_B,
        title: 'Cross Property B Attempt',
        roleCode: 'STEWARD',
        headcount: 2,
        startsAt: '2026-12-29T18:00:00.000Z',
        endsAt: '2026-12-30T00:00:00.000Z',
      },
    });
    assert.equal(foreignPropBCreate.status, 403);
    assert.equal(foreignPropBCreate.json.error, 'FORBIDDEN');

    // Buyer with propertyId: null cannot create bookings for fallback DEV_PROPERTY_A or supplied propertyId
    const loginUnbound = await rawHttpRequest(port, {
      method: 'POST',
      path: '/api/v1/auth/login',
      body: { email: unboundBuyerEmail, password: unboundBuyerPass },
    });
    assert.equal(loginUnbound.status, 200);
    const unboundCookie = extractRawSessionCookieValue(getSetCookieHeaders(loginUnbound.headers)[0]);
    const unboundCsrf = String(loginUnbound.json.csrfToken);
    const unboundCreate = await rawHttpRequest(port, {
      method: 'POST',
      path: '/api/v1/bookings',
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${unboundCookie}`,
        Origin: origin,
        'X-CSRF-Token': unboundCsrf,
        'Idempotency-Key': 'idem-unbound-prop-403',
      },
      body: {
        propertyId: DEV_PROPERTY_A,
        title: 'Unbound Buyer Attempt',
        roleCode: 'STEWARD',
        headcount: 2,
        startsAt: '2026-12-29T18:00:00.000Z',
        endsAt: '2026-12-30T00:00:00.000Z',
      },
    });
    assert.equal(unboundCreate.status, 403);
    assert.equal(unboundCreate.json.error, 'FORBIDDEN');

    // Own property succeeds with 201
    const ownCreate = await rawHttpRequest(port, {
      method: 'POST',
      path: '/api/v1/bookings',
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${buyerCookie}`,
        Origin: origin,
        'X-CSRF-Token': buyerCsrf,
        'Idempotency-Key': 'idem-own-prop-201',
      },
      body: {
        propertyId: DEV_PROPERTY_A,
        title: 'Own Property Authorized Shift',
        roleCode: 'STEWARD',
        headcount: 2,
        startsAt: '2026-12-29T18:00:00.000Z',
        endsAt: '2026-12-30T00:00:00.000Z',
      },
    });
    assert.equal(ownCreate.status, 201);

    // PG repository defense-in-depth rejects BUYER foreign property before insert
    const pgQueries: string[] = [];
    const mockPool = {
      async connect() {
        return {
          async query(sql: string) {
            pgQueries.push(sql);
            if (/FROM atithi_product_v1\.users/i.test(sql)) {
              return { rows: [{ id: '11111111-1111-4111-8111-111111111101', property_id: DEV_PROPERTY_A, active: true }] };
            }
            return { rows: [] };
          },
          release() {},
        };
      },
    };
    const pgRepo = createPgProductRepository(mockPool as never);
    await assert.rejects(
      () =>
        pgRepo.createBooking({
          tenantId: DEV_TENANT_A,
          actorId: '11111111-1111-4111-8111-111111111101',
          actorRole: 'BUYER',
          idempotencyKey: 'idem-pg-foreign-403',
          requestFingerprint: 'fp-pg-foreign',
          booking: {
            id: crypto.randomUUID(),
            tenantId: DEV_TENANT_A,
            buyerUserId: '11111111-1111-4111-8111-111111111101',
            agencyTenantId: DEV_TENANT_A,
            propertyId: foreignPropId,
            title: 'PG Foreign Property Attempt',
            roleCode: 'STEWARD',
            headcount: 2,
            startsAt: '2026-12-29T18:00:00.000Z',
            endsAt: '2026-12-30T00:00:00.000Z',
            status: 'OPEN',
            rowVersion: 1,
            createdAt: new Date().toISOString(),
          },
        }),
      (err: unknown) => err instanceof ProductApiError && err.status === 403 && err.code === 'FORBIDDEN'
    );
    assert.equal(pgQueries.some((q) => /INSERT INTO atithi_product_v1\.bookings/i.test(q)), false);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('[V4-08BRUTAL.1b-QR] BUYER QR gate-token issuance enforces active property_id ownership (403 PROPERTY_FORBIDDEN for foreign or unbound)', async () => {
  const { productSessionSecret, qrSigningSecret, passwords } = buildTestSecrets();
  const foreignBuyerId = crypto.randomUUID();
  const foreignBuyerEmail = 'foreign-qr-buyer@grandpalace.demo';
  const foreignBuyerPass = 'ForeignQrBuyer!Pass123';
  const unboundBuyerId = crypto.randomUUID();
  const unboundBuyerEmail = 'unbound-qr-buyer@grandpalace.demo';
  const unboundBuyerPass = 'UnboundQrBuyer!Pass123';
  const inactiveBuyerId = crypto.randomUUID();
  const inactiveBuyerEmail = 'inactive-qr-buyer@grandpalace.demo';
  const inactiveBuyerPass = 'InactiveQrBuyer!Pass123';

  const repo = createInMemoryProductRepository({
    seedUsers: [
      {
        tenantId: DEV_TENANT_A,
        id: DEV_USER_IDS.buyerA,
        email: 'buyer@grandpalace.demo',
        role: 'BUYER',
        displayName: 'Own Property Buyer',
        propertyId: DEV_PROPERTY_A,
        passwordHash: hashPassword(passwords['buyer@grandpalace.demo']),
      },
      {
        tenantId: DEV_TENANT_A,
        id: foreignBuyerId,
        email: foreignBuyerEmail,
        role: 'BUYER',
        displayName: 'Foreign Property Buyer',
        propertyId: DEV_PROPERTY_B,
        passwordHash: hashPassword(foreignBuyerPass),
      },
      {
        tenantId: DEV_TENANT_A,
        id: unboundBuyerId,
        email: unboundBuyerEmail,
        role: 'BUYER',
        displayName: 'Unbound Property Buyer',
        propertyId: null,
        passwordHash: hashPassword(unboundBuyerPass),
      },
      {
        tenantId: DEV_TENANT_A,
        id: inactiveBuyerId,
        email: inactiveBuyerEmail,
        role: 'BUYER',
        displayName: 'Suspended Property Buyer',
        propertyId: DEV_PROPERTY_A,
        passwordHash: hashPassword(inactiveBuyerPass),
      },
      {
        tenantId: DEV_TENANT_A,
        id: DEV_USER_IDS.agencyA,
        email: 'agency@deccancrew.demo',
        role: 'AGENCY',
        displayName: 'Deccan Crew Agency',
        propertyId: null,
        passwordHash: hashPassword(passwords['agency@deccancrew.demo']),
      },
      {
        tenantId: DEV_TENANT_A,
        id: DEV_USER_IDS.adminA,
        email: 'admin@atithiops.demo',
        role: 'ADMIN',
        displayName: 'Ops Admin',
        propertyId: null,
        passwordHash: hashPassword(passwords['admin@atithiops.demo']),
      },
    ],
  });

  const assigned = await repo.replaceBookingAssignmentsAtomic({
    tenantId: DEV_TENANT_A,
    bookingId: DEV_BOOKING_A_SEED,
    actorId: DEV_USER_IDS.adminA,
    actorRole: 'ADMIN',
    expectedVersion: 1,
    seats: [{ seatNo: 1, workerId: DEV_WORKER_IDS.workerA1 }],
  });
  const assignmentId = assigned.assignments[0].id;

  const ctx = createProductApiContext({
    repository: repo,
    productSessionSecret,
    qrSigningSecret,
    devPasswordMap: passwords,
  });
  const server = http.createServer((req, res) => {
    void handleProductApiRequest(req, res, ctx);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  const origin = `http://127.0.0.1:${port}`;
  try {
    const loginAndMint = async (email: string, password: string) => {
      const login = await rawHttpRequest(port, {
        method: 'POST',
        path: '/api/v1/auth/login',
        body: { email, password },
      });
      assert.equal(login.status, 200);
      const cookie = extractRawSessionCookieValue(getSetCookieHeaders(login.headers)[0]);
      const csrf = String(login.json.csrfToken);
      return { cookie, csrf };
    };

    const mintWithCookie = (cookie: string, csrf: string) =>
      rawHttpRequest(port, {
        method: 'POST',
        path: `/api/v1/assignments/${assignmentId}/gate-token`,
        headers: {
          Cookie: `${SESSION_COOKIE_NAME}=${cookie}`,
          Origin: origin,
          'X-CSRF-Token': csrf,
        },
        body: { purpose: 'CHECK_IN', ttlMs: 60_000 },
      });

    // 1. Active BUYER for matching DEV_PROPERTY_A succeeds
    const ownSess = await loginAndMint('buyer@grandpalace.demo', passwords['buyer@grandpalace.demo']);
    const ownRes = await mintWithCookie(ownSess.cookie, ownSess.csrf);
    assert.equal(ownRes.status, 200);
    assert.equal(ownRes.json.propertyId, DEV_PROPERTY_A);

    // 2. Active BUYER bound to foreign DEV_PROPERTY_B -> 403 PROPERTY_FORBIDDEN
    const foreignSess = await loginAndMint(foreignBuyerEmail, foreignBuyerPass);
    const foreignRes = await mintWithCookie(foreignSess.cookie, foreignSess.csrf);
    assert.equal(foreignRes.status, 403);
    assert.equal(foreignRes.json.error, 'PROPERTY_FORBIDDEN');

    // 3. Active BUYER with propertyId: null -> 403 PROPERTY_FORBIDDEN
    const unboundSess = await loginAndMint(unboundBuyerEmail, unboundBuyerPass);
    const unboundRes = await mintWithCookie(unboundSess.cookie, unboundSess.csrf);
    assert.equal(unboundRes.status, 403);
    assert.equal(unboundRes.json.error, 'PROPERTY_FORBIDDEN');

    // 4a. BUYER with active=false in getUserById (e.g. mid-request deactivation race) -> 403 PROPERTY_FORBIDDEN
    const inactiveSess = await loginAndMint(inactiveBuyerEmail, inactiveBuyerPass);
    const origGetUserById = repo.getUserById.bind(repo);
    repo.getUserById = async (tenantId, userId) => {
      const u = await origGetUserById(tenantId, userId);
      if (u && u.id.toLowerCase() === inactiveBuyerId.toLowerCase()) {
        return { ...u, active: false };
      }
      return u;
    };
    const deactivatedRaceRes = await mintWithCookie(inactiveSess.cookie, inactiveSess.csrf);
    assert.equal(deactivatedRaceRes.status, 403);
    assert.equal(deactivatedRaceRes.json.error, 'PROPERTY_FORBIDDEN');
    repo.getUserById = origGetUserById;

    // 4b. Full admin suspension revokes active sessions -> 401
    await repo.updateAdminUserStatus({
      tenantId: DEV_TENANT_A,
      actorUserId: DEV_USER_IDS.adminA,
      targetUserId: inactiveBuyerId,
      active: false,
      reason: 'Suspend test',
      nowIso: new Date().toISOString(),
    });
    const inactiveRes = await mintWithCookie(inactiveSess.cookie, inactiveSess.csrf);
    assert.equal(inactiveRes.status, 401);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});


test('[033s] memory repo: revoke-other sweeps an idle-expired cookie and kills its paired bearer (bearer-only device)', async () => {
  const repo = createInMemoryProductRepository({});
  const tenantId = DEV_TENANT_A;
  const userId = DEV_USER_IDS.buyerA;
  const nowMs = Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const mkPair = (idlePast: boolean) => {
    const issued = buildNewCookieSession({
      tenantId,
      userId,
      role: 'BUYER',
      secret: 'pair-revocation-test-secret',
      nowMs,
    });
    const jti = crypto.randomUUID();
    const tokenHash = 'a'.repeat(64);
    const record = idlePast
      ? {
          ...issued.record,
          lastSeenAt: new Date(nowMs - 2 * 60 * 60 * 1000).toISOString(),
          idleExpiresAt: new Date(nowMs - 60 * 60 * 1000).toISOString(),
        }
      : issued.record;
    return {
      record,
      bearer: {
        tenantId,
        jti,
        userId,
        tokenHash,
        audience: 'product-v1' as const,
        expiresAt: new Date(nowMs + 8 * 60 * 60 * 1000).toISOString(),
        revokedAt: null,
        createdAt: new Date(nowMs).toISOString(),
      },
    };
  };

  const other = mkPair(true); // cookie idle-expired, bearer still active
  const current = mkPair(false);
  await repo.createCookieSession(other.record, other.bearer);
  await repo.createCookieSession(current.record, current.bearer);

  // The idle-expired device still appears in the active list (pair is live)...
  const listed = await repo.listActiveCookieSessions({
    tenantId,
    userId,
    nowIso: new Date(nowMs).toISOString(),
    currentSessionDigest: current.record.sessionDigest,
  });
  assert.ok(
    listed.some((s) => s.sessionRef === deriveSessionRefHandle(other.record.sessionDigest)),
    'idle-expired cookie with live bearer remains listed/revocable'
  );
  // ...its bearer is active...
  assert.equal(await repo.isSessionActive(tenantId, other.bearer.jti, other.bearer.tokenHash, 'BUYER', nowSec), true);
  // ...and revoke-others kills BOTH credentials while sparing the current device.
  const count = await repo.revokeOtherCookieSessions({
    tenantId,
    userId,
    keepSessionDigest: current.record.sessionDigest,
    nowIso: new Date(nowMs).toISOString(),
  });
  assert.equal(count, 1);
  assert.equal(await repo.isSessionActive(tenantId, other.bearer.jti, other.bearer.tokenHash, 'BUYER', nowSec), false);
  assert.equal(await repo.isSessionActive(tenantId, current.bearer.jti, current.bearer.tokenHash, 'BUYER', nowSec), true);
  const otherLookup = await repo.lookupCookieSession(other.record.sessionDigest);
  assert.ok(otherLookup && otherLookup.session.revokedAt !== null, 'other cookie revoked');
});

// [V4-WIRE-T16-R4] Session Set-Cookie builders are gated by the v4 cookie hygiene audit (`auditSetCookieHeader`).
// Every emitted header must pass the audit; the audit must reject a weakened header (proves the gate is real).
import { auditSetCookieHeader } from './v4CookieSecurityGuard';

test('[V4-WIRE-T16-R4] issued and cleared session cookies pass the v4 cookie audit at every TTL', () => {
  const { rawToken } = generateCookieSessionToken();
  for (const maxAge of [0, 1, 900, 1800, ABSOLUTE_SESSION_LIFETIME_SEC]) {
    const header = buildSessionSetCookieHeader(rawToken, maxAge);
    const audit = auditSetCookieHeader(header, { isProd: true });
    assert.equal(audit.ok, true, `${header} -> ${JSON.stringify(audit.violations)}`);
  }
  const clear = auditSetCookieHeader(buildClearSessionCookieHeader(), { isProd: true });
  assert.equal(clear.ok, true, JSON.stringify(clear.violations));
  assert.equal(clear.cookieName, SESSION_COOKIE_NAME);
});

test('[V4-WIRE-T16-R5] the audit rejects a weakened session header (gate is not a no-op)', () => {
  const weakened = `${SESSION_COOKIE_NAME}=abc; Secure; SameSite=Lax; Path=/; Max-Age=3600`;
  const audit = auditSetCookieHeader(weakened, { isProd: true });
  assert.equal(audit.ok, false);
  assert.ok(audit.violations.some((v) => v.code === 'MISSING_HTTP_ONLY'));
});
