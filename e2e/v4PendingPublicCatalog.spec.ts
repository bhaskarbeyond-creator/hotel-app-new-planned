import { expect, test, type APIResponse } from '@playwright/test';

const BASE_URL = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:4000';

test.use({ baseURL: BASE_URL });

const PUBLIC_CATALOG_SLUGS = [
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

const INVALID_OR_MALICIOUS_SLUGS = [
  '__proto__',
  'constructor',
  'prototype',
  '../etc/passwd',
  '..%2Fetc%2Fpasswd',
  'unknown-slug',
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

      if (slug === 'cities') {
        expect(serialized).toMatch(/pan[- ]?india|mumbai|bengaluru|hyderabad|delhi|chennai/i);
      }
      if (slug === 'zero-fee' || slug === 'home' || slug === 'pricing-overview') {
        expect(serialized).toMatch(/₹\s*0|zero[- ]fee|"workerFeePaise"\s*:\s*"?0"?/i);
      }
      if (slug === 'security-architecture' || slug === 'security-audit') {
        expect(serialized).toMatch(/rls|tenant|audit|httponly|csrf|security/i);
      }
    });
  }

  test('Rejects unknown, path-traversal, and prototype-pollution slugs with 404 fail-closed', async ({
    request,
  }) => {
    for (const badSlug of INVALID_OR_MALICIOUS_SLUGS) {
      const res = await request.get(`/api/v1/public/catalog/${badSlug}`);
      expect(res.status(), `Expected 404 for bad slug "${badSlug}"`).toBe(404);
      assertSecurityHeaders(res);

      const body = await res.text();
      assertNoRawPiiOrSecrets(body, `404 ${badSlug}`);
      expect(body).not.toMatch(/node_modules|SyntaxError|TypeError|\/app\//i);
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
