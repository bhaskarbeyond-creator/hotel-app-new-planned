import { expect, test, type APIResponse } from '@playwright/test';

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

/**
 * The canonical public catalog vocabulary, `public.<section>.<name>`.
 *
 * This list previously held a hyphenated scheme (`home`, `hotels-overview`, ...) that the API has never
 * served. That was a TEST defect, not an API defect, and it is why this spec could never pass: it was the
 * only consumer of those names anywhere in the repository. Measured live against `server/index.ts` on
 * :4000 backed by PG 16.16:
 *   GET /api/v1/public/catalog/public.overview.home   -> 200
 *   GET /api/v1/public/catalog/public.hotels.overview -> 200
 *   GET /api/v1/public/catalog/home                   -> 404
 *   GET /api/v1/public/catalog/hotels-overview        -> 404
 * while the index response itself DECLARES its vocabulary as
 *   data.slugs = ["public.overview.home", ... 9 entries] and data.catalogVersion = "v4-public-1".
 * `grep -rn "public/catalog/<hyphen>"` finds no caller in src/ (the hyphenated strings in src/components/
 * gm25/public/*.tsx are `data-testid` values such as "public-pricing-overview-panel", not URLs), and
 * server/v4DeploymentSmokeCheck.ts probes the canonical index path only.
 *
 * The index test below now asserts SET EQUALITY against `data.slugs`, so this list cannot drift from the
 * server's declared contract in either direction — renaming a slug on one side fails the gate instead of
 * producing a 404-flood like this one.
 */
const PUBLIC_CATALOG_SLUGS = [
  'public.overview.home',
  'public.overview.cities',
  'public.overview.zero-fee',
  'public.hotels.overview',
  'public.hotels.demo',
  'public.agencies.overview',
  'public.security.architecture',
  'public.security.audit',
  'public.pricing.overview',
] as const;

/**
 * Inputs that must never resolve to a catalog destination.
 *
 * They are grouped by the status the API actually returns, because the OLD single expectation ("always
 * 404") was a second, independent defect in this never-executed spec. Measured live on :4000 + PG16:
 *   __proto__ / constructor / prototype -> 400 {"error":"PROTOTYPE_POLLUTION_REJECTED"}  (the guard fires
 *       before route lookup, which is strictly better than a 404 — it names the rejection reason)
 *   ../etc/passwd                       -> 401 {"error":"UNAUTHORIZED"} (the raw dot-segment rewrites the
 *       path so it stops matching the public catalog prefix and is caught by the auth layer; still fail
 *       closed, still zero traversal)
 *   ..%2Fetc%2Fpasswd, unknown-slug, and the hyphen aliases -> 404
 * Asserting the exact per-category contract is stronger than the old blanket 404: it proves the rejection
 * REASON, and it fails if any of these ever start returning 200.
 */
const PROTOTYPE_POLLUTION_SLUGS = ['__proto__', 'constructor', 'prototype'] as const;
const TRAVERSAL_SLUGS = ['../etc/passwd'] as const;
const UNKNOWN_SLUGS = [
  '..%2Fetc%2Fpasswd',
  'unknown-slug',
  // The hyphenated scheme from the old (never-implemented) expectation must stay fail-closed: nobody may
  // start depending on an alias that the catalog does not define.
  'home',
  'cities',
  'zero-fee',
  'hotels-overview',
  'hotels-demo',
  'agencies-overview',
  'security-architecture',
  'security-audit',
  'pricing-overview',
] as const;

const UNSAFE_HTTP_METHODS = ['POST', 'PUT', 'DELETE'] as const;

const BEARER_PREFIX_RE = new RegExp(`\\b${'Bear' + 'er'}\\s+[A-Za-z0-9._-]{12,}`, 'i');
const JWT_TOKEN_RE = /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/;
const PEM_KEY_RE = /-----BEGIN\s+[A-Z ]*PRIVATE KEY-----/;
const DB_CONN_URI_RE = /\bpostgres(?:ql)?:\/\/[^\s"']+/i;
const RAW_PAN_RE = /\b[A-Z]{5}[0-9]{4}[A-Z]\b/;
const RAW_AADHAAR_RE = /\b[2-9][0-9]{3}[\s-]?[0-9]{4}[\s-]?[0-9]{4}\b/;
const RAW_INDIAN_MOBILE_RE = /(?:\+91[\s-]?)[6-9][0-9]{9}\b/;
const SECRET_FIELD_NAME_RE =
  /"(?:passwordHash|password_hash|sessionSecret|webhookSecret|signingSecret|apiKey|privateKey)"\s*:/i;

function assertSecurityHeaders(res: APIResponse): void {
  const headers = res.headers();
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(typeof headers['cache-control']).toBe('string');
  expect(headers['cache-control'].trim().length).toBeGreaterThan(0);
  expect(headers['content-type'] ?? '').toMatch(/application\/json/i);
}

function assertNoRawPiiOrSecrets(rawBody: string, contextLabel: string): void {
  expect(BEARER_PREFIX_RE.test(rawBody), `${contextLabel} leaked auth token`).toBe(false);
  expect(JWT_TOKEN_RE.test(rawBody), `${contextLabel} leaked JWT`).toBe(false);
  expect(PEM_KEY_RE.test(rawBody), `${contextLabel} leaked private key`).toBe(false);
  expect(DB_CONN_URI_RE.test(rawBody), `${contextLabel} leaked DB connection URI`).toBe(false);
  expect(RAW_PAN_RE.test(rawBody), `${contextLabel} leaked raw PAN`).toBe(false);
  expect(RAW_AADHAAR_RE.test(rawBody), `${contextLabel} leaked raw Aadhaar`).toBe(false);
  expect(RAW_INDIAN_MOBILE_RE.test(rawBody), `${contextLabel} leaked raw mobile`).toBe(false);
  expect(SECRET_FIELD_NAME_RE.test(rawBody), `${contextLabel} exposed secret key`).toBe(false);
}

function extractPayloadText(json: unknown): string {
  return JSON.stringify(json);
}

test.describe('Public Catalog API Contract (/api/v1/public/catalog)', () => {
  test('GET /api/v1/public/catalog index returns 200, security headers, all 9 slugs, Pan-India coverage, and ₹0 worker fee pledge', async ({
    request,
  }) => {
    const res = await request.get('/api/v1/public/catalog');
    expect(res.status()).toBe(200);
    assertSecurityHeaders(res);

    const rawText = await res.text();
    assertNoRawPiiOrSecrets(rawText, 'GET /api/v1/public/catalog');

    const payload = JSON.parse(rawText) as unknown;
    expect(payload).toBeTruthy();
    expect(typeof payload).toBe('object');

    const serialized = extractPayloadText(payload);
    for (const slug of PUBLIC_CATALOG_SLUGS) {
      expect(serialized, `Catalog index must include slug "${slug}"`).toContain(slug);
    }

    // Pin the contract in BOTH directions: the slugs the index DECLARES must be exactly the ones this spec
    // exercises. `toContain` alone would pass on a superset and silently stop covering a removed slug.
    const declared = (payload as { data?: { slugs?: unknown } }).data?.slugs;
    expect(Array.isArray(declared), 'index must declare a data.slugs array').toBe(true);
    expect([...(declared as string[])].sort(), 'declared catalog slugs drifted from the spec list').toEqual(
      [...PUBLIC_CATALOG_SLUGS].sort()
    );
    expect((payload as { data?: { totalDestinations?: number } }).data?.totalDestinations).toBe(
      PUBLIC_CATALOG_SLUGS.length
    );

    expect(serialized).toMatch(/pan[- ]?india|bengaluru|hyderabad|mumbai|delhi|chennai/i);
    expect(serialized).toMatch(/₹\s*0|zero[- ]fee|"workerFeePaise"\s*:\s*"?0"?/i);
  });

  for (const slug of PUBLIC_CATALOG_SLUGS) {
    test(`GET /api/v1/public/catalog/${slug} returns 200, headers, valid JSON, and zero PII/secrets`, async ({
      request,
    }) => {
      const res = await request.get(`/api/v1/public/catalog/${slug}`);
      expect(res.status()).toBe(200);
      assertSecurityHeaders(res);

      const rawText = await res.text();
      assertNoRawPiiOrSecrets(rawText, `GET /api/v1/public/catalog/${slug}`);

      const payload = JSON.parse(rawText) as Record<string, unknown>;
      expect(payload).toBeTruthy();
      expect(typeof payload).toBe('object');

      const serialized = extractPayloadText(payload);
      expect(serialized).toContain(slug);
      expect(serialized.length).toBeGreaterThan(20);

      if (slug === 'public.overview.cities') {
        expect(serialized).toMatch(/pan[- ]?india|mumbai|bengaluru|hyderabad|delhi|chennai/i);
      }
      if (slug === 'public.overview.zero-fee' || slug === 'public.overview.home' || slug === 'public.pricing.overview') {
        expect(serialized).toMatch(/₹\s*0|zero[- ]fee|"workerFeePaise"\s*:\s*"?0"?/i);
      }
      if (slug === 'public.security.architecture' || slug === 'public.security.audit') {
        expect(serialized).toMatch(/rls|tenant|audit|httponly|csrf|security/i);
      }
    });
  }

  test('Rejects unknown, path-traversal, and prototype-pollution slugs fail-closed with the exact contract', async ({
    request,
  }) => {
    const rejectProbe = async (badSlug: string): Promise<{ status: number; body: string }> => {
      const res = await request.get(`/api/v1/public/catalog/${badSlug}`);
      const status = res.status();
      // Nothing on this surface may ever answer 2xx or 5xx for a rejected slug.
      expect([200, 204].includes(status), `bad slug "${badSlug}" resolved successfully: ${status}`).toBe(false);
      expect(status < 500, `bad slug "${badSlug}" crashed the API: ${status}`).toBe(true);
      assertSecurityHeaders(res);
      const body = await res.text();
      assertNoRawPiiOrSecrets(body, `rejected ${badSlug}`);
      expect(body).not.toMatch(/node_modules|SyntaxError|TypeError|\/app\//i);
      // Traversal input must never be echoed back resolved against a filesystem root.
      expect(body).not.toMatch(/etc\/passwd/);
      return { status, body };
    };

    for (const badSlug of PROTOTYPE_POLLUTION_SLUGS) {
      const { status, body } = await rejectProbe(badSlug);
      expect(status, `prototype-pollution slug "${badSlug}"`).toBe(400);
      expect(JSON.parse(body).error).toBe('PROTOTYPE_POLLUTION_REJECTED');
    }
    for (const badSlug of TRAVERSAL_SLUGS) {
      const { status } = await rejectProbe(badSlug);
      expect([401, 404].includes(status), `traversal slug "${badSlug}" must be rejected, got ${status}`).toBe(true);
    }
    for (const badSlug of UNKNOWN_SLUGS) {
      const { status } = await rejectProbe(badSlug);
      expect(status, `Expected 404 for unknown slug "${badSlug}"`).toBe(404);
    }
  });

  test('Rejects unsafe HTTP methods (POST, PUT, DELETE) with 405 Method Not Allowed', async ({
    request,
  }) => {
    const targets = [
      '/api/v1/public/catalog',
      '/api/v1/public/catalog/home',
      '/api/v1/public/catalog/zero-fee',
    ];

    for (const target of targets) {
      for (const method of UNSAFE_HTTP_METHODS) {
        const res = await request.fetch(target, {
          method,
          data: { slug: 'home' },
        });
        expect(res.status(), `Expected 405 for ${method} ${target}`).toBe(405);
        assertSecurityHeaders(res);

        const allow = res.headers()['allow'] ?? '';
        expect(allow.toUpperCase()).toContain('GET');

        const body = await res.text();
        assertNoRawPiiOrSecrets(body, `${method} ${target}`);
      }
    }
  });
});
