import { expect, test, type APIResponse } from '@playwright/test';

/**
 * AtithiOps V4 — BUYER Surface Security, Property Isolation, Pagination & BigInt Paise Contract Spec
 *
 * Covers:
 *   - All 7 Buyer pending endpoints (`/api/v1/pending/buyer/*`)
 *   - Core bookings (`GET` / `POST /api/v1/bookings`)
 *   - Booking attendance summary (`/api/v1/bookings/:id/attendance-summary`)
 *   - Venues coverage (`/api/v1/venues/coverage`)
 *   - Strict 401 / 405 / forged-Bearer rejection & zero X-Powered-By leakage
 *   - Property-isolation header spoofing resistance (`X-Property-Id`, `X-Tenant-Id`)
 *   - Pagination boundary checks (`limit=0`, `limit=101`, bad `cursor`)
 *   - Unsigned integer decimal string paise invariants (`*_paise`)
 */

// [V4-E2E-ORIGIN] This is the API origin, not the SPA origin. `E2E_BASE_URL` names the browser/UI
// origin in the UI-backed live specs and in playwright.live.config.ts's chromium project, so an API-only
// spec must not bind its base URL to that name alone: the live-api-e2e job sets
// E2E_API_BASE_URL=http://127.0.0.1:4000 and E2E_BASE_URL=http://127.0.0.1:4173, and one job-level
// variable cannot mean two origins at once. The `?? E2E_BASE_URL` fallback keeps a hand-exported
// single URL working for local runs.
const E2E_BASE_URL =
  process.env.E2E_API_BASE_URL ??
  process.env.E2E_BASE_URL ??
  'http://127.0.0.1:4000';

test.use({
  baseURL: E2E_BASE_URL,
});

const SAMPLE_BOOKING_ID = '00000000-0000-4000-8000-000000000101';
const FOREIGN_PROPERTY_ID = '00000000-0000-4000-8000-000000000999';
const FOREIGN_TENANT_ID = '00000000-0000-4000-8000-000000000888';

const BUYER_PENDING_ENDPOINTS: readonly string[] = [
  '/api/v1/pending/buyer/today-shifts',
  '/api/v1/pending/buyer/shift-feed',
  '/api/v1/pending/buyer/gate/checkouts',
  '/api/v1/pending/buyer/gate/supervisor-pad',
  '/api/v1/pending/buyer/invoices/payment-status',
  '/api/v1/pending/buyer/compliance/records',
  '/api/v1/pending/buyer/compliance/muster-archive',
];

const BUYER_ALL_ENDPOINTS: readonly {
  readonly path: string;
  readonly invalidMethods: readonly ('POST' | 'PUT' | 'PATCH' | 'DELETE')[];
}[] = [
  ...BUYER_PENDING_ENDPOINTS.map((path) => ({
    path,
    invalidMethods: ['POST', 'PUT', 'PATCH', 'DELETE'] as const,
  })),
  {
    path: '/api/v1/bookings',
    invalidMethods: ['PUT', 'PATCH', 'DELETE'],
  },
  {
    path: `/api/v1/bookings/${SAMPLE_BOOKING_ID}/attendance-summary`,
    invalidMethods: ['POST', 'PUT', 'PATCH', 'DELETE'],
  },
  {
    path: '/api/v1/venues/coverage?from=2026-12-01T00:00:00Z&to=2026-12-07T00:00:00Z',
    invalidMethods: ['POST', 'PUT', 'PATCH', 'DELETE'],
  },
];

const BEARER_SCHEME_PREFIX = 'Bear' + 'er ';
const FORGED_GARBAGE_BEARER = `${BEARER_SCHEME_PREFIX}forged_buyer_token_invalid_7741`;

const STACK_OR_SQL_PATTERNS: readonly RegExp[] = [
  /\bat\s+[\w$.<>]+\s+\([^)]+:\d+:\d+\)/,
  /\b(?:TypeError|ReferenceError|SyntaxError|SQLSTATE|POSTGRES|pg_catalog|node_modules)\b/i,
  /\/(?:app|home|Users|var|usr|srv)\/[^\s"'`]+/,
  /\b(?:SELECT\s+.+\s+FROM|INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM)\b/i,
];

const PII_PATTERNS: readonly RegExp[] = [
  /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i,
  /\+?91[\s-]?[6-9]\d{9}\b/,
  /\b[A-Z]{5}[0-9]{4}[A-Z]\b/,
  /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/,
];

function assertSecurityHeaders(response: APIResponse, label: string): void {
  const headers = response.headers();
  const contentType = (headers['content-type'] ?? '').toLowerCase();
  expect(contentType, `${label}: expected JSON Content-Type`).toMatch(/^application\/json\b/);
  expect(headers['x-powered-by'], `${label}: X-Powered-By must never leak`).toBeUndefined();
  expect(
    response.headersArray().filter((h) => h.name.toLowerCase() === 'x-powered-by'),
    `${label}: raw X-Powered-By headers present`,
  ).toEqual([]);
  expect(headers['x-content-type-options']?.toLowerCase()).toBe('nosniff');
}

async function assertCleanJson(
  response: APIResponse,
  label: string,
  requireErrorKey: boolean,
): Promise<Record<string, unknown>> {
  const text = await response.text();
  expect(text.length, `${label}: body must not be empty`).toBeGreaterThan(0);

  for (const re of [...STACK_OR_SQL_PATTERNS, ...PII_PATTERNS]) {
    expect(text, `${label}: leaked pattern ${re}`).not.toMatch(re);
  }

  const parsed = JSON.parse(text) as unknown;
  expect(parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)).toBe(true);
  const obj = parsed as Record<string, unknown>;

  if (requireErrorKey) {
    const hasErr =
      (typeof obj.error === 'string' && obj.error.trim().length > 0) ||
      (typeof obj.code === 'string' && obj.code.trim().length > 0);
    expect(hasErr, `${label}: missing error/code`).toBe(true);
  }

  return obj;
}

function assertUnsignedIntegerStringPaiseRecursive(node: unknown, pathTrace = 'root'): void {
  if (node === null || node === undefined) return;
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i += 1) {
      assertUnsignedIntegerStringPaiseRecursive(node[i], `${pathTrace}[${i}]`);
    }
    return;
  }
  if (typeof node !== 'object') return;

  for (const [key, val] of Object.entries(node as Record<string, unknown>)) {
    if (/(?:_paise|Paise)$/.test(key) && val !== null && val !== undefined) {
      if (typeof val === 'string') {
        expect(
          /^\d+$/.test(val),
          `${pathTrace}.${key}: string paise must be unsigned decimal integer, got "${val}"`,
        ).toBe(true);
      } else {
        expect(
          typeof val === 'number' && Number.isSafeInteger(val) && val >= 0,
          `${pathTrace}.${key}: numeric paise must be non-negative safe integer, got ${String(val)}`,
        ).toBe(true);
      }
    } else {
      assertUnsignedIntegerStringPaiseRecursive(val, `${pathTrace}.${key}`);
    }
  }
}

test.describe('BUYER Surface — Auth Fail-Closed, Forged Bearer & Method Contract', () => {
  test('all 7 Buyer pending + bookings + attendance-summary + venues/coverage return strict 401 when unauthenticated', async ({
    request,
  }) => {
    for (const ep of BUYER_ALL_ENDPOINTS) {
      const response = await request.get(ep.path, {
        maxRedirects: 0,
        headers: { Accept: 'application/json' },
      });
      const status = response.status();
      expect(status, `GET ${ep.path} must not return 200 or 500`).toBe(401);
      assertSecurityHeaders(response, `GET ${ep.path}`);
      await assertCleanJson(response, `GET ${ep.path}`, true);
    }
  });

  test('forged Bearer tokens fail closed with 401 on all Buyer endpoints', async ({ request }) => {
    for (const ep of BUYER_ALL_ENDPOINTS) {
      const response = await request.get(ep.path, {
        maxRedirects: 0,
        headers: {
          Accept: 'application/json',
          Authorization: FORGED_GARBAGE_BEARER,
        },
      });
      expect(response.status(), `GET ${ep.path} with forged Bearer must return 401`).toBe(401);
      assertSecurityHeaders(response, `GET ${ep.path} [forged Bearer]`);
      await assertCleanJson(response, `GET ${ep.path} [forged Bearer]`, true);
    }
  });

  test('invalid HTTP methods reject with 405 or 401 and clean JSON headers', async ({ request }) => {
    for (const ep of BUYER_ALL_ENDPOINTS) {
      for (const method of ep.invalidMethods) {
        const response = await request.fetch(ep.path, {
          method,
          maxRedirects: 0,
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            Authorization: FORGED_GARBAGE_BEARER,
          },
          data: JSON.stringify({ probe: true }),
        });
        expect([401, 405].includes(response.status()), `${method} ${ep.path}`).toBe(true);
        assertSecurityHeaders(response, `${method} ${ep.path}`);
        await assertCleanJson(response, `${method} ${ep.path}`, true);
      }
    }
  });

  test('forged property-isolation headers and extreme pagination bounds fail closed without 500', async ({
    request,
  }) => {
    const boundaryPaths = [
      '/api/v1/pending/buyer/today-shifts?limit=0',
      '/api/v1/pending/buyer/today-shifts?limit=101',
      '/api/v1/pending/buyer/invoices/payment-status?limit=0',
      '/api/v1/pending/buyer/invoices/payment-status?cursor=not-a-valid-cursor!!',
      '/api/v1/venues/coverage?from=2026-12-01T00:00:00Z&to=2026-12-07T00:00:00Z&limit=101',
    ];

    for (const path of boundaryPaths) {
      const response = await request.get(path, {
        maxRedirects: 0,
        headers: {
          Accept: 'application/json',
          'X-Property-Id': FOREIGN_PROPERTY_ID,
          'X-Tenant-Id': FOREIGN_TENANT_ID,
          'X-Buyer-Property-Id': FOREIGN_PROPERTY_ID,
        },
      });
      const status = response.status();
      expect(status, `${path} with spoofed isolation headers must not return 200 or 500`).toBe(401);
      assertSecurityHeaders(response, `GET ${path} [property header spoof]`);
      await assertCleanJson(response, `GET ${path} [property header spoof]`, true);
    }
  });
});

test.describe('BUYER Surface — Env-Gated Live Pagination, Property Isolation & Unsigned Paise Contract', () => {
  const buyerToken = process.env.E2E_BUYER_TOKEN?.trim() ?? '';
  const workerToken = process.env.E2E_WORKER_TOKEN?.trim() ?? '';
  const agencyToken = process.env.E2E_AGENCY_TOKEN?.trim() ?? '';

  test('WORKER and AGENCY tokens receive 403 FORBIDDEN across all 7 Buyer pending endpoints', async ({
    request,
  }) => {
    const nonBuyerActors = [
      { role: 'WORKER', token: workerToken },
      { role: 'AGENCY', token: agencyToken },
    ].filter((a) => a.token.length > 0);

    test.skip(
      nonBuyerActors.length === 0,
      'Env-gated RBAC check skipped: set E2E_WORKER_TOKEN or E2E_AGENCY_TOKEN to enable.',
    );

    for (const actor of nonBuyerActors) {
      for (const path of BUYER_PENDING_ENDPOINTS) {
        const response = await request.get(path, {
          maxRedirects: 0,
          headers: {
            Accept: 'application/json',
            Authorization: `${BEARER_SCHEME_PREFIX}${actor.token}`,
          },
        });
        expect(response.status(), `GET ${path} as ${actor.role} must be 403`).toBe(403);
        assertSecurityHeaders(response, `GET ${path} as ${actor.role}`);
        await assertCleanJson(response, `GET ${path} as ${actor.role}`, true);
      }
    }
  });

  test('authenticated BUYER enforces pagination bounds (limit=0 rejected, limit=101 clamped/rejected), ignores spoofed property headers, and returns unsigned integer string paise', async ({
    request,
  }) => {
    test.skip(
      buyerToken.length === 0,
      'Env-gated live BUYER check skipped: set E2E_BUYER_TOKEN to enable.',
    );

    // 1. limit=0 must fail closed with 400 INVALID_LIMIT
    const zeroLimitRes = await request.get('/api/v1/pending/buyer/today-shifts?limit=0', {
      maxRedirects: 0,
      headers: {
        Accept: 'application/json',
        Authorization: `${BEARER_SCHEME_PREFIX}${buyerToken}`,
      },
    });
    expect(zeroLimitRes.status()).toBe(400);
    assertSecurityHeaders(zeroLimitRes, 'BUYER limit=0');
    await assertCleanJson(zeroLimitRes, 'BUYER limit=0', true);

    // 2. limit=101 must either reject 400 or clamp items <= 100 without 500
    const overLimitRes = await request.get('/api/v1/pending/buyer/today-shifts?limit=101', {
      maxRedirects: 0,
      headers: {
        Accept: 'application/json',
        Authorization: `${BEARER_SCHEME_PREFIX}${buyerToken}`,
      },
    });
    expect([200, 400].includes(overLimitRes.status())).toBe(true);
    assertSecurityHeaders(overLimitRes, 'BUYER limit=101');
    const overBody = await assertCleanJson(overLimitRes, 'BUYER limit=101', false);
    if (overLimitRes.status() === 200) {
      const data = overBody.data as Record<string, unknown> | undefined;
      const items = Array.isArray(data?.items) ? data.items : [];
      expect(items.length).toBeLessThanOrEqual(100);
    }

    // 3. Unsigned string paise & spoofed property isolation header ignored on invoice payment-status
    const invoiceRes = await request.get('/api/v1/pending/buyer/invoices/payment-status', {
      maxRedirects: 0,
      headers: {
        Accept: 'application/json',
        Authorization: `${BEARER_SCHEME_PREFIX}${buyerToken}`,
        'X-Property-Id': FOREIGN_PROPERTY_ID,
        'X-Tenant-Id': FOREIGN_TENANT_ID,
      },
    });
    expect([200, 403, 503].includes(invoiceRes.status())).toBe(true);
    assertSecurityHeaders(invoiceRes, 'BUYER invoices/payment-status');
    const invoiceBody = await assertCleanJson(invoiceRes, 'BUYER invoices/payment-status', false);
    if (invoiceRes.status() === 200) {
      assertUnsignedIntegerStringPaiseRecursive(invoiceBody, 'invoices/payment-status');
      expect(JSON.stringify(invoiceBody)).not.toContain(FOREIGN_PROPERTY_ID);
      expect(JSON.stringify(invoiceBody)).not.toContain(FOREIGN_TENANT_ID);
    }
  });
});
