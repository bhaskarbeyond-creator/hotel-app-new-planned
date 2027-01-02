import { expect, test } from '@playwright/test';

// [V4-E2E-ORIGIN] This is the API origin, not the SPA origin. `E2E_BASE_URL` names the browser/UI
// origin in the UI-backed live specs and in playwright.live.config.ts's chromium project, so an API-only
// spec must not bind its base URL to that name alone: the live-api-e2e job sets
// E2E_API_BASE_URL=http://127.0.0.1:4000 and E2E_BASE_URL=http://127.0.0.1:4173, and one job-level
// variable cannot mean two origins at once. The `?? E2E_BASE_URL` fallback keeps a hand-exported
// single URL working for local runs.
const BASE_URL =
  process.env.E2E_API_BASE_URL ??
  process.env.E2E_BASE_URL ??
  'http://127.0.0.1:4000';

test.use({ baseURL: BASE_URL });

const ALLOWED_FAIL_CLOSED_STATUSES = [400, 401, 403, 404, 405, 422, 429];

const SQL_OR_STACK_LEAK_RE =
  /(?:SQLSTATE\s*[0-9A-Z]{5}|pg_catalog|syntax error at or near|unterminated quoted string|QueryFailedError|node_modules\/|\.ts:\d+:\d+|\bat\s+[A-Za-z0-9_.$]+\s+\(|Traceback|SELECT\s+\*\s+FROM|UNION\s+SELECT)/i;

function assertFailClosedNoLeak(status: number, bodyText: string, label: string) {
  expect(
    status,
    `${label}: unexpected 5xx/2xx response (status=${status})`
  ).toBeGreaterThanOrEqual(400);
  expect(
    ALLOWED_FAIL_CLOSED_STATUSES,
    `${label}: must fail closed cleanly with 400/401/403/404/405/422/429 (got ${status})`
  ).toContain(status);
  expect(
    bodyText,
    `${label}: response body must not leak SQL fragments or internal stack traces`
  ).not.toMatch(SQL_OR_STACK_LEAK_RE);
}

const TARGET_ROUTES = [
  '/api/v1/bookings',
  '/api/v1/approvals/queue',
  '/api/v1/disputes/appeals',
  '/api/v1/marketplace/quotes',
  '/api/v1/buyer/today-shifts',
  '/api/v1/agency/dispatch/board',
  '/api/v1/worker/earnings/zero-fee',
] as const;

test.describe('V4 Security Regression — Injection, Prototype Pollution & Path Traversal', () => {
  test('SQLi query/param probes fail closed (400/401/404) with zero 500 or SQL leakage', async ({
    request,
  }) => {
    const sqliVectors = [
      "' OR '1'='1'--",
      '1; DROP TABLE atithi_product_v1.bookings;--',
      "' UNION SELECT NULL,version()--",
    ];

    for (const vec of sqliVectors) {
      for (const route of TARGET_ROUTES) {
        const encoded = encodeURIComponent(vec);
        const queryUrl = `${route}?q=${encoded}&cursor=${encoded}`;
        const res = await request.get(queryUrl);
        assertFailClosedNoLeak(res.status(), await res.text(), `SQLi query GET ${route}`);
      }

      const bookingParamRes = await request.get(
        `/api/v1/bookings/${encodeURIComponent(vec)}/attendance-summary`
      );
      assertFailClosedNoLeak(
        bookingParamRes.status(),
        await bookingParamRes.text(),
        'SQLi path param attendance-summary'
      );

      const loginRes = await request.post('/api/v1/auth/login', {
        headers: { Origin: BASE_URL },
        data: {
          email: `admin@example.com${vec}`,
          password: vec,
          role: 'ADMIN',
        },
      });
      assertFailClosedNoLeak(loginRes.status(), await loginRes.text(), 'SQLi POST /api/v1/auth/login');
    }
  });

  test('Prototype pollution payloads (__proto__, constructor) fail closed and do not poison runtime', async ({
    request,
  }) => {
    const pollutionBodies = [
      '{"__proto__":{"isAdmin":true,"role":"ADMIN"},"email":"x@example.com","password":"bad"}',
      '{"constructor":{"prototype":{"authenticated":true}},"decision":"APPROVE","expectedRowVersion":1}',
    ];

    for (const rawBody of pollutionBodies) {
      const loginRes = await request.post('/api/v1/auth/login', {
        headers: {
          'Content-Type': 'application/json',
          Origin: BASE_URL,
        },
        data: rawBody,
      });
      assertFailClosedNoLeak(loginRes.status(), await loginRes.text(), 'Prototype pollution login');

      const decideRes = await request.post(
        '/api/v1/approvals/BOOKING_CORRECTION/00000000-0000-4000-8000-000000000001/decide',
        {
          headers: {
            'Content-Type': 'application/json',
            Origin: BASE_URL,
          },
          data: rawBody,
        }
      );
      assertFailClosedNoLeak(
        decideRes.status(),
        await decideRes.text(),
        'Prototype pollution approvals decide'
      );
    }

    // Confirm server remains healthy and unauthenticated session was NOT poisoned
    const health = await request.get('/api/health');
    expect(health.status()).toBe(200);
    const session = await request.get('/api/v1/auth/session');
    if (session.status() === 200) {
      const sessionJson = (await session.json()) as Record<string, unknown>;
      expect(sessionJson.authenticated).toBe(false);
    } else {
      expect(session.status()).toBe(401);
    }
  });

  test('Path traversal (../), null-bytes (%00), BiDi overrides (\\u202E), and malformed percent-encodings fail closed cleanly', async ({
    request,
  }) => {
    const rawHostilePaths = [
      '/api/v1/bookings/../../etc/passwd',
      '/api/v1/bookings/%2e%2e%2f%2e%2e%2f.env',
      '/api/v1/readiness-views/../../../server/index.ts',
      '/api/v1/buyer/compliance/muster-archive?file=../../secrets.json',
      '/api/v1/bookings/00000000-0000-4000-8000-000000000001%00',
      '/api/v1/agency/vault/pf-esic?doc=cert%00.pdf',
      `/api/v1/bookings/${encodeURIComponent('shift\u202Efdp.exe')}`,
      '/api/v1/bookings/%E0%A4%A',
      '/api/v1/approvals/queue?cursor=%ZZ%2',
      '/api/v1/%C0%AF%C0%AFetc/passwd',
    ];

    for (const hostilePath of rawHostilePaths) {
      const res = await request.get(hostilePath);
      const bodyText = await res.text();
      assertFailClosedNoLeak(res.status(), bodyText, `Hostile GET ${hostilePath}`);
      expect(bodyText).not.toMatch(/root:x:0:0|SESSION_SECRET|DATABASE_URL/);
    }

    const bidiJsonRes = await request.post('/api/v1/auth/login', {
      headers: { Origin: BASE_URL },
      data: {
        email: 'user\u202Emoc.elpmaxe@test.in',
        password: 'invalid\u0000password',
      },
    });
    assertFailClosedNoLeak(bidiJsonRes.status(), await bidiJsonRes.text(), 'BiDi + null JSON login');
  });
});
