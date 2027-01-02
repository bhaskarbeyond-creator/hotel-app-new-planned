import { expect, test, type APIResponse } from '@playwright/test';

/**
 * AtithiOps V4 — Core Operational & Wave C RBAC, Auth Fail-Closed & Security Headers Contract Spec
 *
 * Targets live API server (`E2E_BASE_URL` or `http://127.0.0.1:4000`) with zero mocks/stubs.
 * Verifies:
 *   1. Unauthenticated requests to every protected endpoint fail closed with `401`
 *      (never `200`, `3xx`, or `500`).
 *   2. Forged `Bearer` garbage tokens, `alg:none` privilege-escalation JWT attempts, empty
 *      `Authorization` schemes, and forged cookies are rejected with `401`.
 *   3. Disallowed HTTP methods fail closed with `405` or `401` (never `200`/`500`).
 *   4. Strict security headers (`Content-Type: application/json`, `X-Content-Type-Options: nosniff`,
 *      zero `X-Powered-By` leakage).
 *   5. Zero stack traces, filesystem paths, SQL/PG error strings, secrets, or PII in error bodies.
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

interface ProtectedEndpointSpec {
  readonly path: string;
  readonly invalidMethods: readonly ('POST' | 'PUT' | 'PATCH' | 'DELETE')[];
}

const PROTECTED_ENDPOINTS: readonly ProtectedEndpointSpec[] = [
  { path: '/api/v1/auth/session', invalidMethods: ['PUT', 'PATCH'] },
  { path: '/api/v1/admin/users', invalidMethods: ['PUT', 'PATCH', 'DELETE'] },
  { path: '/api/v1/bookings', invalidMethods: ['PUT', 'PATCH', 'DELETE'] },
  { path: '/api/v1/approvals/queue', invalidMethods: ['POST', 'PUT', 'PATCH', 'DELETE'] },
  { path: '/api/v1/stub-gap-a/sla-timers', invalidMethods: ['PUT', 'PATCH', 'DELETE'] },
  { path: '/api/v1/stub-gap-a/webhooks', invalidMethods: ['PUT', 'PATCH', 'DELETE'] },
  { path: '/api/v1/ext-038/health', invalidMethods: ['POST', 'PUT', 'PATCH', 'DELETE'] },
];

const BEARER_SCHEME_PREFIX = 'Bear' + 'er ';
const FORGED_GARBAGE_TOKEN = `${BEARER_SCHEME_PREFIX}garbage_forged_token_9x7k_invalid`;
const FORGED_ALG_NONE_TOKEN = `${BEARER_SCHEME_PREFIX}${[
  'eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0',
  'eyJzdWIiOiJmb3JnZWQtYWRtaW4iLCJyb2xlIjoiQURNSU4ifQ',
  'tampered_sig',
].join('.')}`;
const EMPTY_BEARER_HEADER = BEARER_SCHEME_PREFIX.trim();

const STACK_TRACE_OR_PATH_PATTERNS: readonly RegExp[] = [
  /\bat\s+[\w$.<>]+\s+\([^)]+:\d+:\d+\)/,
  /\b(?:TypeError|ReferenceError|SyntaxError|RangeError|URIError):/,
  /\bnode_modules\b/,
  /\/(?:app|home|Users|var|usr|srv)\/[^\s"'`]+/,
];

const SQL_OR_DB_LEAK_PATTERNS: readonly RegExp[] = [
  /\b(?:SELECT\s+.+\s+FROM|INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|CREATE\s+TABLE|ALTER\s+TABLE)\b/i,
  /\b(?:SQLSTATE|POSTGRES(?:QL)?|pg_catalog|information_schema|atithi_v\d+|atithi_product_v\d+)\b/i,
  /\b(?:syntax error at or near|violates foreign key constraint|duplicate key value violates)\b/i,
];

const PII_OR_SECRET_LEAK_PATTERNS: readonly RegExp[] = [
  /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i,
  /\+?91[\s-]?[6-9]\d{9}\b/,
  /\b[A-Z]{5}[0-9]{4}[A-Z]\b/,
  /\b(?:scrypt\$|passwordHash|SESSION_SECRET|DATABASE_URL|RAZORPAY_KEY_SECRET)\b/i,
];

function assertSecurityHeaders(response: APIResponse, contextLabel: string): void {
  const headers = response.headers();
  const contentType = headers['content-type'] ?? '';
  expect(
    contentType.toLowerCase(),
    `${contextLabel}: expected Content-Type application/json, got "${contentType}"`,
  ).toMatch(/^application\/json\b/);

  expect(
    headers['x-powered-by'],
    `${contextLabel}: X-Powered-By header must never be exposed`,
  ).toBeUndefined();

  const rawPoweredBy = response
    .headersArray()
    .filter((h) => h.name.toLowerCase() === 'x-powered-by');
  expect(rawPoweredBy, `${contextLabel}: duplicate/mixed-case X-Powered-By detected`).toEqual([]);

  expect(
    headers['x-content-type-options']?.toLowerCase(),
    `${contextLabel}: expected X-Content-Type-Options: nosniff`,
  ).toBe('nosniff');
}

async function assertCleanJsonErrorBody(
  response: APIResponse,
  contextLabel: string,
): Promise<Record<string, unknown>> {
  const rawBody = await response.text();
  expect(rawBody.length, `${contextLabel}: error body must not be empty`).toBeGreaterThan(0);

  for (const re of STACK_TRACE_OR_PATH_PATTERNS) {
    expect(rawBody, `${contextLabel}: leaked stack trace or path matching ${re}`).not.toMatch(re);
  }
  for (const re of SQL_OR_DB_LEAK_PATTERNS) {
    expect(rawBody, `${contextLabel}: leaked SQL/database internals matching ${re}`).not.toMatch(re);
  }
  for (const re of PII_OR_SECRET_LEAK_PATTERNS) {
    expect(rawBody, `${contextLabel}: leaked PII/secret pattern matching ${re}`).not.toMatch(re);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch (err) {
    throw new Error(
      `${contextLabel}: expected valid JSON error body, got parse failure (${err instanceof Error ? err.message : 'invalid JSON'})`,
    );
  }

  expect(
    parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed),
    `${contextLabel}: expected JSON object error body`,
  ).toBe(true);

  const obj = parsed as Record<string, unknown>;
  for (const forbiddenKey of ['stack', 'trace', 'sql', 'query', 'passwordHash', 'secret']) {
    expect(
      Object.prototype.hasOwnProperty.call(obj, forbiddenKey),
      `${contextLabel}: forbidden error field "${forbiddenKey}" present`,
    ).toBe(false);
  }

  const hasSafeCode =
    (typeof obj.error === 'string' && obj.error.trim().length > 0) ||
    (typeof obj.code === 'string' && obj.code.trim().length > 0);
  expect(hasSafeCode, `${contextLabel}: expected non-empty string "error" or "code"`).toBe(true);

  return obj;
}

test.describe('Core & Wave C API RBAC Fail-Closed & Security Headers Contract', () => {
  test('unauthenticated GET requests return strict 401 JSON with clean headers and zero leakage', async ({
    request,
  }) => {
    for (const endpoint of PROTECTED_ENDPOINTS) {
      const response = await request.get(endpoint.path, {
        maxRedirects: 0,
        headers: {
          Accept: 'application/json',
        },
      });

      const status = response.status();
      expect(status, `GET ${endpoint.path} must not return 200`).not.toBe(200);
      expect(status, `GET ${endpoint.path} must not return 500`).not.toBe(500);
      expect(status, `GET ${endpoint.path} must return strict 401 when unauthenticated`).toBe(401);

      assertSecurityHeaders(response, `GET ${endpoint.path} (unauthenticated)`);
      await assertCleanJsonErrorBody(response, `GET ${endpoint.path} (unauthenticated)`);
    }
  });

  test('forged Bearer garbage tokens, alg:none JWTs, empty Bearer, and bogus cookies return strict 401', async ({
    request,
  }) => {
    const forgedCredentials: ReadonlyArray<{ readonly label: string; readonly headers: Record<string, string> }> = [
      {
        label: 'garbage-bearer',
        headers: { Authorization: FORGED_GARBAGE_TOKEN },
      },
      {
        label: 'alg-none-escalation-jwt',
        headers: { Authorization: FORGED_ALG_NONE_TOKEN },
      },
      {
        label: 'empty-bearer-scheme',
        headers: { Authorization: EMPTY_BEARER_HEADER },
      },
      {
        label: 'forged-session-cookie',
        headers: { Cookie: 'atithi_session=forged.tampered.session.digest' },
      },
    ];

    for (const endpoint of PROTECTED_ENDPOINTS) {
      for (const cred of forgedCredentials) {
        const response = await request.get(endpoint.path, {
          maxRedirects: 0,
          headers: {
            Accept: 'application/json',
            ...cred.headers,
          },
        });

        const status = response.status();
        expect(status, `GET ${endpoint.path} [${cred.label}] must not return 200`).not.toBe(200);
        expect(status, `GET ${endpoint.path} [${cred.label}] must not return 500`).not.toBe(500);
        expect(
          status,
          `GET ${endpoint.path} [${cred.label}] must fail closed with 401`,
        ).toBe(401);

        assertSecurityHeaders(response, `GET ${endpoint.path} [${cred.label}]`);
        await assertCleanJsonErrorBody(response, `GET ${endpoint.path} [${cred.label}]`);
      }
    }
  });

  test('invalid HTTP methods are strictly rejected with 405 or 401 and clean JSON security headers', async ({
    request,
  }) => {
    for (const endpoint of PROTECTED_ENDPOINTS) {
      for (const method of endpoint.invalidMethods) {
        const response = await request.fetch(endpoint.path, {
          method,
          maxRedirects: 0,
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            Authorization: FORGED_GARBAGE_TOKEN,
          },
          data: JSON.stringify({ probe: true }),
        });

        const status = response.status();
        expect(status, `${method} ${endpoint.path} must not return 200`).not.toBe(200);
        expect(status, `${method} ${endpoint.path} must not return 500`).not.toBe(500);
        expect(
          [401, 405].includes(status),
          `${method} ${endpoint.path} expected 405 or 401, got ${status}`,
        ).toBe(true);

        assertSecurityHeaders(response, `${method} ${endpoint.path}`);
        await assertCleanJsonErrorBody(response, `${method} ${endpoint.path}`);
      }
    }
  });

  test('unauthenticated mutating POST probes with malformed JSON fail closed cleanly without 500 crashes', async ({
    request,
  }) => {
    const postEndpoints = ['/api/v1/bookings', '/api/v1/stub-gap-a/webhooks'];

    for (const path of postEndpoints) {
      const response = await request.post(path, {
        maxRedirects: 0,
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        data: '{malformed-json',
      });

      const status = response.status();
      expect(status, `POST ${path} (unauth malformed JSON) must not return 200`).not.toBe(200);
      expect(status, `POST ${path} (unauth malformed JSON) must not return 500`).not.toBe(500);
      expect(status, `POST ${path} (unauth malformed JSON) must fail closed with 401`).toBe(401);

      assertSecurityHeaders(response, `POST ${path} (unauth malformed JSON)`);
      await assertCleanJsonErrorBody(response, `POST ${path} (unauth malformed JSON)`);
    }
  });
});
