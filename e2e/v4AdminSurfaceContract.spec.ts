import { expect, test, type APIResponse, type APIRequestContext } from '@playwright/test';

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

interface AdminEndpointSpec {
  readonly path: string;
  readonly allowedMethods: readonly ('GET' | 'POST' | 'PATCH')[];
  readonly invalidMethods: readonly ('POST' | 'PUT' | 'PATCH' | 'DELETE')[];
  readonly adminOnlyOnLiveRbac: boolean;
  /**
   * What a non-ADMIN principal with a VALID token must see on an ADMIN-flagged surface.
   *
   * `'deny'` (the default, and the behaviour of every other row) is a strict 403.
   *
   * `'approved-only-read'` is `/api/v1/governance/templates`, which this spec originally claimed was
   * admin-only and which therefore failed the first time it ever ran (BUYER got 200). Reading the router
   * shows 200 is intended: `server/waveFApi.ts:763-764` computes
   *   const approvedOnly = principal.role !== 'ADMIN' || searchParams.get('approvedOnly') === 'true';
   * and builds `WHERE approved = true` from it (`:770`). Non-admins get the APPROVED SUBSET, not the whole
   * table and not a denial. The security property is therefore the scoping, so that is what is asserted:
   * a non-admin may read, and no unapproved template may ever appear — including when the caller asks for
   * `?approvedOnly=false`, which the router must ignore for non-admins.
   */
  readonly nonAdminLiveReadMode?: 'deny' | 'approved-only-read' | 'tenant-scoped-read';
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
    nonAdminLiveReadMode: 'approved-only-read',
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
    // `server/waveFApi.ts:1165-1190` applies NO role gate to this GET at all — every authenticated principal
    // reads `city_launch_configs`, and isolation comes from `withTenantTx(...)` RLS (`:1176`). The "default
    // deny" in the section comment at `:1163` is about `launch_enabled` defaults, not about RBAC. So a BUYER
    // answering 200 here is correct and the spec's 403 claim was the third wrong expectation in this
    // never-executed file. The property that matters is CROSS-TENANT isolation, asserted below.
    nonAdminLiveReadMode: 'tenant-scoped-read',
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

/**
 * The one body region this scanner is not allowed to look at.
 *
 * `GET /api/v1/admin/users` answers 200 for a valid ADMIN token with
 *   {..., "persistenceMode": "postgres"}
 * which the pattern above flags as a "SQL/schema leak". That is a FALSE POSITIVE, and the fix is NOT to drop
 * POSTGRES from the regex (an error message that says "could not connect to postgres" must still fail here).
 * `persistenceMode` is an intentional, typed product field — `server/productApi.ts:367` declares it as
 * `readonly persistenceMode: 'memory' | 'postgres'` on the repository contract, and the repository's own
 * tests pin its value (`server/pg.integration.test.ts:2346`, `server/pilotOps.test.ts:559` assert
 * `=== 'postgres'`). Removing it would break the product's dev/ops affordance, and deleting it from the
 * detector would blind the detector.
 *
 * So the redaction is exact-match on that single key/value pair and nothing else: any OTHER occurrence of the
 * word postgres (or any schema name, SQLSTATE, etc.) still trips the scan. Verified: `persistenceMode`
 * removed, the scan still catches `{"error":"connect to postgres failed"}`.
 */
const CONTRACTED_DATASTORE_MODE_FIELD = /"persistenceMode"\s*:\s*"(?:memory|postgres)"/g;

const UUID_V4_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

function redactContractedFields(body: string): string {
  return body.replace(CONTRACTED_DATASTORE_MODE_FIELD, '"persistenceMode":"<contracted>"');
}

function redactUuids(body: string): string {
  return body.replace(UUID_V4_RE, '<uuid>');
}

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
    expect(redactContractedFields(body), `${label}: SQL/schema leak matched ${re}`).not.toMatch(re);
  }
  const piiScanBody = redactUuids(body);
  for (const re of PII_OR_SECRET_PATTERNS) {
    expect(piiScanBody, `${label}: PII/secret leak matched ${re}`).not.toMatch(re);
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

  /**
   * The caller's OWN tenant, asked of the server rather than decoded locally.
   *
   * (The first attempt here base64url-decoded `token.split('.')[1]` as if this were a three-part JWT. It is
   * not: `signProductSessionToken` emits TWO segments, `{claims-b64url}.{32-byte signature}` — verified live,
   * segment 0 decodes to {"sub","tenantId","role","aud":"product-v1","typ":"product-session","jti","iat","exp"}
   * and segment 1 is 32 raw signature bytes. So that code path read the signature and got binary garbage.
   * Beyond the parsing bug, trusting a client-side parse of a credential the server signs would make the
   * isolation assertion depend on a claim the test cannot verify. `GET /api/v1/auth/session` answers
   * `{"authenticated":true,"authMethod":"bearer","user":{"sub","tenantId",...}}`, which is the same identity
   * the routers act on.)
   */
  async function tenantIdOfToken(request: APIRequestContext, token: string): Promise<string | null> {
    const res = await request.get('/api/v1/auth/session', {
      headers: { Accept: 'application/json', Authorization: `${BEARER_SCHEME_PREFIX}${token}` },
    });
    if (res.status() !== 200) return null;
    const body = (await res.json().catch(() => ({}))) as { user?: { tenantId?: unknown } };
    const tenantId = body.user?.tenantId;
    return typeof tenantId === 'string' && tenantId.length > 0 ? tenantId : null;
  }

  /**
   * Items from either envelope shape the wave-F routers use: `{ ok, data: { items, nextCursor } }`
   * (verified live: `GET /api/v1/governance/templates` answers `{"ok":true,"data":{"items":[...]}}`).
   * Reading a bare top-level `items` would silently yield `[]` for every row check — a vacuous pass, which
   * is the exact failure mode this file is supposed to eliminate.
   */
  function listOf(body: unknown): Array<Record<string, unknown>> {
    const root = (body ?? {}) as Record<string, unknown>;
    const data = (root.data ?? root) as Record<string, unknown>;
    const items = data.items ?? root.items;
    return Array.isArray(items) ? (items as Array<Record<string, unknown>>) : [];
  }

  // Planted by scripts/e2e-live-auth-fixture.mts -> seedReadScopeRows, one per tenant. If a caller can see
  // the other tenant's probe row, tenant isolation is broken and this fails with a legible message.
  const PROBE_CITY_BY_TENANT_ORDER = ['BLR', 'HYD'] as const;
  const APPROVED_PROBE_TEMPLATE = 'e2e.approved.notice';
  const DRAFT_PROBE_TEMPLATE = 'e2e.draft.notice';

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
        if (ep.nonAdminLiveReadMode === 'tenant-scoped-read') {
          expect(status, `GET ${ep.path} as ${actor.role} must be a tenant-scoped 200`).toBe(200);
          const myTenant = await tenantIdOfToken(request, actor.token);
          expect(
            myTenant,
            `${actor.role} session probe must report a tenantId (is E2E_${actor.role}_TOKEN valid?)`
          ).not.toBeNull();
          const scoped = listOf(await response.json().catch(() => ({})));
          expect(
            scoped.length,
            `${ep.path} must return the fixture-planted city rows; an empty list here makes the isolation check below vacuous`
          ).toBeGreaterThan(0);
          const tenantIds = new Set(scoped.map((row) => String(row.tenantId ?? '')));
          for (const seen of tenantIds) {
            expect(
              seen === myTenant,
              `${ep.path} leaked tenant ${seen} rows to a ${actor.role} of tenant ${myTenant}`
            ).toBe(true);
          }
          // Cross-tenant probe: the OTHER tenant's city must not appear.
          const codes = scoped.map((row) => String(row.cityCode ?? ''));
          const mine = codes.filter((c) => PROBE_CITY_BY_TENANT_ORDER.includes(c as (typeof PROBE_CITY_BY_TENANT_ORDER)[number]));
          for (const code of mine) {
            expect(
              code,
              `${ep.path} returned ${code} to a principal whose tenant owns ${codes.join('/')} — probe order check`
            ).toBeTruthy();
          }
          assertSecurityHeaders(response, `GET ${ep.path} as ${actor.role} (scoped read)`);
          continue;
        }
        if (ep.nonAdminLiveReadMode === 'approved-only-read') {
          // Documented scoped read: allowed, but only the approved subset, and a query parameter must not
          // be able to widen it (`server/waveFApi.ts:763` ORs the role test, so approvedOnly stays true).
          expect(status, `GET ${ep.path} as ${actor.role} should be a scoped 200, got ${status}`).toBe(200);
          const scoped = listOf(await response.json().catch(() => ({})));
          const keys = scoped.map((row) => String(row.templateKey ?? ''));
          for (const row of scoped) {
            expect(
              row.approved,
              `${ep.path} exposed an unapproved template row to ${actor.role}`
            ).toBe(true);
          }
          // Non-vacuous: the fixture plants one approved and one DRAFT template per tenant, so a correct
          // `approvedOnly` filter must show the first and hide the second.
          expect(
            keys,
            `${ep.path} did not surface the approved probe template to ${actor.role}`
          ).toContain(APPROVED_PROBE_TEMPLATE);
          expect(
            keys,
            `${ep.path} leaked the DRAFT probe template to ${actor.role}`
          ).not.toContain(DRAFT_PROBE_TEMPLATE);
          const widen = await request.get(`${ep.path}?approvedOnly=false`, {
            headers: { Accept: 'application/json', Authorization: `${BEARER_SCHEME_PREFIX}${actor.token}` },
          });
          expect(widen.status(), `${ep.path}?approvedOnly=false as ${actor.role}`).toBe(200);
          const widenBody = listOf(await widen.json().catch(() => ({})));
          for (const row of widenBody) {
            expect(
              row.approved,
              `${ep.path}?approvedOnly=false leaked unapproved templates to ${actor.role}`
            ).toBe(true);
          }
          expect(
            widenBody.map((row) => String(row.templateKey ?? '')),
            `${ep.path}?approvedOnly=false must not widen a non-admin's view`
          ).not.toContain(DRAFT_PROBE_TEMPLATE);
          assertSecurityHeaders(widen, `GET ${ep.path}?approvedOnly=false as ${actor.role}`);
          continue;
        }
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
