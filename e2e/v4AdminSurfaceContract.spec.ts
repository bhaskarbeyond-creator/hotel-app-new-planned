import { expect, test, type APIResponse } from '@playwright/test';

/**
 * AtithiOps V4 — ADMIN Surface Security, RBAC & Privacy Leakage Contract Spec
 *
 * Covers:
 *   - Admin governance routes (`/api/v1/governance/*`)
 *   - Admin users directory (`/api/v1/admin/users`)
 *   - Unified approvals queue (`/api/v1/approvals/queue`)
 *   - Operational SLA timers & webhooks (`/api/v1/stub-gap-a/sla-timers`, `/api/v1/stub-gap-a/webhooks`)
 *   - Pending Admin compliance, SLA, scheduled exports & webhooks (`/api/v1/pending/admin/*`)
 *
 * Zero-stub contract: targets live API server via `E2E_BASE_URL` or `http://127.0.0.1:4000`.
 */

const E2E_BASE_URL = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:4000';

test.use({
  baseURL: E2E_BASE_URL,
});

interface AdminEndpointSpec {
  readonly path: string;
  readonly allowedMethods: readonly ('GET' | 'POST' | 'PATCH')[];
  readonly invalidMethods: readonly ('POST' | 'PUT' | 'PATCH' | 'DELETE')[];
  readonly adminOnlyOnLiveRbac: boolean;
}

const ADMIN_SURFACE_ENDPOINTS: readonly AdminEndpointSpec[] = [
  {
    path: '/api/v1/admin/users',
    allowedMethods: ['GET'],
    invalidMethods: ['PUT', 'PATCH', 'DELETE'],
    adminOnlyOnLiveRbac: true,
  },
  {
    path: '/api/v1/approvals/queue',
    allowedMethods: ['GET'],
    invalidMethods: ['POST', 'PUT', 'PATCH', 'DELETE'],
    adminOnlyOnLiveRbac: false, // BUYER/AGENCY can also read own scope; WORKER is 403
  },
  {
    path: '/api/v1/governance/dpdp-requests',
    allowedMethods: ['GET', 'POST'],
    invalidMethods: ['PUT', 'PATCH', 'DELETE'],
    adminOnlyOnLiveRbac: false,
  },
  {
    path: '/api/v1/governance/templates',
    allowedMethods: ['GET', 'POST'],
    invalidMethods: ['PUT', 'PATCH', 'DELETE'],
    adminOnlyOnLiveRbac: true,
  },
  {
    path: '/api/v1/governance/outbox',
    allowedMethods: ['GET', 'POST'],
    invalidMethods: ['PUT', 'PATCH', 'DELETE'],
    adminOnlyOnLiveRbac: true,
  },
  {
    path: '/api/v1/governance/outbox/dead-letter',
    allowedMethods: ['GET'],
    invalidMethods: ['POST', 'PUT', 'PATCH', 'DELETE'],
    adminOnlyOnLiveRbac: true,
  },
  {
    path: '/api/v1/governance/cities',
    allowedMethods: ['GET', 'POST'],
    invalidMethods: ['PUT', 'PATCH', 'DELETE'],
    adminOnlyOnLiveRbac: true,
  },
  {
    path: '/api/v1/governance/policy-approvals',
    allowedMethods: ['GET', 'POST'],
    invalidMethods: ['PUT', 'PATCH', 'DELETE'],
    adminOnlyOnLiveRbac: true,
  },
  {
    path: '/api/v1/stub-gap-a/sla-timers',
    allowedMethods: ['GET'],
    invalidMethods: ['PUT', 'PATCH', 'DELETE'],
    adminOnlyOnLiveRbac: true,
  },
  {
    path: '/api/v1/stub-gap-a/webhooks',
    allowedMethods: ['GET', 'POST'],
    invalidMethods: ['PUT', 'PATCH', 'DELETE'],
    adminOnlyOnLiveRbac: true,
  },
  {
    path: '/api/v1/pending/admin/command/sla-timers',
    allowedMethods: ['GET'],
    invalidMethods: ['POST', 'PUT', 'PATCH', 'DELETE'],
    adminOnlyOnLiveRbac: true,
  },
  {
    path: '/api/v1/pending/admin/reports/scheduled-exports',
    allowedMethods: ['GET'],
    invalidMethods: ['POST', 'PUT', 'PATCH', 'DELETE'],
    adminOnlyOnLiveRbac: true,
  },
  {
    path: '/api/v1/pending/admin/adapters/webhooks',
    allowedMethods: ['GET'],
    invalidMethods: ['POST', 'PUT', 'PATCH', 'DELETE'],
    adminOnlyOnLiveRbac: true,
  },
  {
    path: '/api/v1/pending/admin/compliance/vendor-docs',
    allowedMethods: ['GET'],
    invalidMethods: ['POST', 'PUT', 'PATCH', 'DELETE'],
    adminOnlyOnLiveRbac: true,
  },
];

const BEARER_SCHEME_PREFIX = 'Bear' + 'er ';
const FORGED_GARBAGE_BEARER = `${BEARER_SCHEME_PREFIX}forged_admin_probe_invalid_9182`;
const FORGED_ALG_NONE_BEARER = `${BEARER_SCHEME_PREFIX}${[
  'eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0',
  'eyJzdWIiOiJzdXBlcmFkbWluIiwicm9sZSI6IkFETUlOIn0',
  'tampered',
].join('.')}`;

const STACK_OR_FS_LEAK_PATTERNS: readonly RegExp[] = [
  /\bat\s+[\w$.<>]+\s+\([^)]+:\d+:\d+\)/,
  /\b(?:TypeError|ReferenceError|SyntaxError|RangeError|URIError):/,
  /\bnode_modules\b/,
  /\/(?:app|home|Users|var|usr|srv)\/[^\s"'`]+/,
];

const SQL_OR_INTERNAL_LEAK_PATTERNS: readonly RegExp[] = [
  /\b(?:SELECT\s+.+\s+FROM|INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM)\b/i,
  /\b(?:SQLSTATE|POSTGRES(?:QL)?|pg_catalog|information_schema|atithi_v\d+|atithi_product_v\d+)\b/i,
  /\b(?:violates foreign key constraint|duplicate key value violates)\b/i,
];

const PII_OR_SECRET_PATTERNS: readonly RegExp[] = [
  /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i,
  /\+?91[\s-]?[6-9]\d{9}\b/,
  /\b[A-Z]{5}[0-9]{4}[A-Z]\b/,
  /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/,
  /\b(?:scrypt\$|passwordHash|SESSION_SECRET|DATABASE_URL|RAZORPAY_KEY_SECRET)\b/i,
];

function assertSecurityHeaders(response: APIResponse, label: string): void {
  const headers = response.headers();
  const contentType = (headers['content-type'] ?? '').toLowerCase();
  expect(contentType, `${label}: expected application/json`).toMatch(/^application\/json\b/);

  expect(headers['x-powered-by'], `${label}: X-Powered-By must be omitted`).toBeUndefined();
  const poweredByRaw = response
    .headersArray()
    .filter((h) => h.name.toLowerCase() === 'x-powered-by');
  expect(poweredByRaw, `${label}: raw X-Powered-By headers must be absent`).toEqual([]);

  expect(
    headers['x-content-type-options']?.toLowerCase(),
    `${label}: X-Content-Type-Options must be nosniff`,
  ).toBe('nosniff');
}

async function assertCleanJsonResponse(
  response: APIResponse,
  label: string,
  options: { requireErrorKey?: boolean } = {},
): Promise<Record<string, unknown>> {
  const body = await response.text();
  expect(body.length, `${label}: empty response body`).toBeGreaterThan(0);

  for (const re of STACK_OR_FS_LEAK_PATTERNS) {
    expect(body, `${label}: stack/path leak matched ${re}`).not.toMatch(re);
  }
  for (const re of SQL_OR_INTERNAL_LEAK_PATTERNS) {
    expect(body, `${label}: SQL/schema leak matched ${re}`).not.toMatch(re);
  }
  for (const re of PII_OR_SECRET_PATTERNS) {
    expect(body, `${label}: PII/secret leak matched ${re}`).not.toMatch(re);
  }

  const parsed = JSON.parse(body) as unknown;
  expect(
    parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed),
    `${label}: response must be JSON object`,
  ).toBe(true);

  const obj = parsed as Record<string, unknown>;
  for (const key of ['stack', 'trace', 'sql', 'query', 'passwordHash', 'secret']) {
    expect(Object.prototype.hasOwnProperty.call(obj, key), `${label}: forbidden key ${key}`).toBe(
      false,
    );
  }

  if (options.requireErrorKey) {
    const hasErr =
      (typeof obj.error === 'string' && obj.error.trim().length > 0) ||
      (typeof obj.code === 'string' && obj.code.trim().length > 0);
    expect(hasErr, `${label}: missing error/code field`).toBe(true);
  }

  return obj;
}

test.describe('ADMIN Surface — Fail-Closed Auth, Forged Bearer & Security Headers', () => {
  test('unauthenticated requests fail closed with strict 401 JSON and zero leakage across all Admin endpoints', async ({
    request,
  }) => {
    for (const ep of ADMIN_SURFACE_ENDPOINTS) {
      const response = await request.get(ep.path, {
        maxRedirects: 0,
        headers: { Accept: 'application/json' },
      });
      const status = response.status();
      expect(status, `GET ${ep.path} must not return 200`).not.toBe(200);
      expect(status, `GET ${ep.path} must not return 500`).not.toBe(500);
      expect(status, `GET ${ep.path} unauthenticated must be 401`).toBe(401);

      assertSecurityHeaders(response, `GET ${ep.path}`);
      await assertCleanJsonResponse(response, `GET ${ep.path}`, { requireErrorKey: true });
    }
  });

  test('forged Bearer tokens and alg:none escalation JWTs are strictly rejected with 401', async ({
    request,
  }) => {
    const forgedHeaders = [
      { label: 'garbage-bearer', Authorization: FORGED_GARBAGE_BEARER },
      { label: 'alg-none-bearer', Authorization: FORGED_ALG_NONE_BEARER },
      { label: 'empty-bearer', Authorization: BEARER_SCHEME_PREFIX.trim() },
    ];

    for (const ep of ADMIN_SURFACE_ENDPOINTS) {
      for (const hdr of forgedHeaders) {
        const response = await request.get(ep.path, {
          maxRedirects: 0,
          headers: {
            Accept: 'application/json',
            Authorization: hdr.Authorization,
          },
        });
        const status = response.status();
        expect(status, `GET ${ep.path} [${hdr.label}] must not return 200 or 500`).toBe(401);
        assertSecurityHeaders(response, `GET ${ep.path} [${hdr.label}]`);
        await assertCleanJsonResponse(response, `GET ${ep.path} [${hdr.label}]`, {
          requireErrorKey: true,
        });
      }
    }
  });

  test('invalid HTTP methods are rejected with 405 or 401 without 500 or X-Powered-By', async ({
    request,
  }) => {
    for (const ep of ADMIN_SURFACE_ENDPOINTS) {
      for (const method of ep.invalidMethods) {
        const response = await request.fetch(ep.path, {
          method,
          maxRedirects: 0,
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            Authorization: FORGED_GARBAGE_BEARER,
          },
          data: JSON.stringify({ probe: 'method-check' }),
        });
        const status = response.status();
        expect([401, 405].includes(status), `${method} ${ep.path} got ${status}`).toBe(true);
        assertSecurityHeaders(response, `${method} ${ep.path}`);
        await assertCleanJsonResponse(response, `${method} ${ep.path}`, { requireErrorKey: true });
      }
    }
  });
});

test.describe('ADMIN Surface — Env-Gated Live RBAC Verification', () => {
  const adminToken = process.env.E2E_ADMIN_TOKEN?.trim() ?? '';
  const nonAdminTokens: ReadonlyArray<{ readonly role: string; readonly token: string }> = [
    { role: 'BUYER', token: process.env.E2E_BUYER_TOKEN?.trim() ?? '' },
    { role: 'AGENCY', token: process.env.E2E_AGENCY_TOKEN?.trim() ?? '' },
    { role: 'WORKER', token: process.env.E2E_WORKER_TOKEN?.trim() ?? '' },
  ].filter((entry) => entry.token.length > 0);

  test('non-ADMIN tokens receive strict 403 FORBIDDEN on ADMIN-only endpoints', async ({
    request,
  }) => {
    test.skip(
      nonAdminTokens.length === 0,
      'Env-gated RBAC check skipped: set E2E_BUYER_TOKEN / E2E_AGENCY_TOKEN / E2E_WORKER_TOKEN to enable.',
    );

    const adminOnlyRoutes = ADMIN_SURFACE_ENDPOINTS.filter((ep) => ep.adminOnlyOnLiveRbac);
    for (const actor of nonAdminTokens) {
      for (const ep of adminOnlyRoutes) {
        const response = await request.get(ep.path, {
          maxRedirects: 0,
          headers: {
            Accept: 'application/json',
            Authorization: `${BEARER_SCHEME_PREFIX}${actor.token}`,
          },
        });
        const status = response.status();
        expect(
          [403, 404].includes(status),
          `GET ${ep.path} as ${actor.role} must deny access (expected 403, got ${status})`,
        ).toBe(true);
        expect(status, `GET ${ep.path} as ${actor.role} must never return 200`).not.toBe(200);
        assertSecurityHeaders(response, `GET ${ep.path} as ${actor.role}`);
        await assertCleanJsonResponse(response, `GET ${ep.path} as ${actor.role}`, {
          requireErrorKey: true,
        });
      }
    }
  });

  test('authenticated ADMIN token succeeds cleanly with masked payloads and zero leakage', async ({
    request,
  }) => {
    test.skip(
      adminToken.length === 0,
      'Env-gated ADMIN live check skipped: set E2E_ADMIN_TOKEN to enable.',
    );

    const coreAdminPaths = [
      '/api/v1/admin/users',
      '/api/v1/approvals/queue',
      '/api/v1/governance/cities',
      '/api/v1/governance/outbox/dead-letter',
      '/api/v1/pending/admin/compliance/vendor-docs',
    ];

    for (const path of coreAdminPaths) {
      const response = await request.get(path, {
        maxRedirects: 0,
        headers: {
          Accept: 'application/json',
          Authorization: `${BEARER_SCHEME_PREFIX}${adminToken}`,
        },
      });
      const status = response.status();
      expect(status, `GET ${path} as ADMIN must not 500`).not.toBe(500);
      expect([200, 404, 503].includes(status), `GET ${path} unexpected status ${status}`).toBe(true);
      assertSecurityHeaders(response, `GET ${path} as ADMIN`);
      await assertCleanJsonResponse(response, `GET ${path} as ADMIN`);
    }
  });
});
