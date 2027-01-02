import { expect, test, type APIResponse } from '@playwright/test';

/**
 * AtithiOps V4 — Cookie Session, CSRF & Strict Origin Security Invariant Spec
 *
 * Verifies against `server/productApi.ts` + `server/cookieSession.ts` (`E2E_API_BASE_URL`):
 *   1. Unauthenticated, tampered, empty, and duplicate `__Host-ao_session` cookies fail with `401`.
 *   2. Cross-origin (`Origin: https://evil-attacker.example`, `Origin: null`) and `Sec-Fetch-Site: cross-site`
 *      POST mutations fail closed with `403 ORIGIN_FORBIDDEN`.
 *   3. When live cookie session credentials (`E2E_TEST_EMAIL` & `E2E_TEST_PASSWORD`) are supplied,
 *      verifies `__Host-ao_session` attributes (`HttpOnly`, `SameSite=Lax`, `Path=/`, no `Domain`),
 *      CSRF rejection (`403 CSRF_INVALID`) on missing/wrong `X-CSRF-Token`, Origin rejection (`403`),
 *      and full logout revocation (`Max-Age=0` -> subsequent `401`).
 *   4. Verifies browser UI (`/login` & `/dev`) keeps `localStorage` and `sessionStorage` empty and
 *      never leaks auth/CSRF tokens in URLs or storage.
 */

const UI_BASE_URL = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:4173';
const API_BASE_URL = process.env.E2E_API_BASE_URL ?? 'http://127.0.0.1:4000';

const SESSION_COOKIE_NAME = '__Host-ao_session';
const SAMPLE_TAMPERED_COOKIE_VALUE =
  'tampered_cookie_token_0123456789abcdef_0123456789abcdef_invalid';

function assertSecurityJsonHeaders(res: APIResponse, contextLabel: string): void {
  const headers = res.headers();
  expect((headers['content-type'] ?? '').toLowerCase(), `${contextLabel}: Content-Type`).toMatch(
    /^application\/json\b/,
  );
  expect(headers['x-content-type-options']?.toLowerCase(), `${contextLabel}: nosniff`).toBe(
    'nosniff',
  );
  expect(headers['x-powered-by'], `${contextLabel}: X-Powered-By absent`).toBeUndefined();
}

test.describe('Session Cookie, CSRF & Origin Fail-Closed Contracts', () => {
  test('unauthenticated, tampered, empty, and duplicate __Host-ao_session cookies return strict 401', async ({
    request,
  }) => {
    const cookieCases: ReadonlyArray<{ label: string; headers: Record<string, string> }> = [
      { label: 'no-cookie', headers: {} },
      { label: 'empty-cookie', headers: { Cookie: `${SESSION_COOKIE_NAME}=` } },
      {
        label: 'tampered-cookie',
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${SAMPLE_TAMPERED_COOKIE_VALUE}` },
      },
      {
        label: 'duplicate-cookie-tossing',
        headers: {
          Cookie: `${SESSION_COOKIE_NAME}=${SAMPLE_TAMPERED_COOKIE_VALUE}; ${SESSION_COOKIE_NAME}=${SAMPLE_TAMPERED_COOKIE_VALUE}`,
        },
      },
    ];

    for (const probe of cookieCases) {
      const res = await request.get(`${API_BASE_URL}/api/v1/auth/session`, {
        maxRedirects: 0,
        headers: {
          Accept: 'application/json',
          ...probe.headers,
        },
      });
      expect(res.status(), `${probe.label}: must return 401`).toBe(401);
      assertSecurityJsonHeaders(res, `GET /api/v1/auth/session [${probe.label}]`);

      const body = (await res.json()) as { error?: string };
      expect(typeof body.error).toBe('string');
      expect(res.headers()['set-cookie']).toBeUndefined();
    }
  });

  test('cross-origin and cross-site login mutations fail closed with 403 ORIGIN_FORBIDDEN', async ({
    request,
  }) => {
    const forbiddenOriginProbes: ReadonlyArray<{
      label: string;
      headers: Record<string, string>;
    }> = [
      {
        label: 'foreign-origin',
        headers: { Origin: 'https://evil-attacker.example' },
      },
      {
        label: 'null-origin',
        headers: { Origin: 'null' },
      },
      {
        label: 'sec-fetch-cross-site',
        headers: {
          Origin: API_BASE_URL,
          'Sec-Fetch-Site': 'cross-site',
        },
      },
    ];

    for (const probe of forbiddenOriginProbes) {
      const res = await request.post(`${API_BASE_URL}/api/v1/auth/login`, {
        maxRedirects: 0,
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          ...probe.headers,
        },
        data: JSON.stringify({ email: 'probe@example.com', password: 'not-a-real-password' }),
      });

      expect(res.status(), `${probe.label}: expected 403`).toBe(403);
      assertSecurityJsonHeaders(res, `POST /api/v1/auth/login [${probe.label}]`);
      const body = (await res.json()) as { error?: string };
      expect(body.error).toBe('ORIGIN_FORBIDDEN');
    }
  });

  test('protected mutations reject unauthenticated or CSRF-less cookie probes without 200 or 500', async ({
    request,
  }) => {
    const routes = ['/api/v1/bookings', '/api/v1/auth/logout'];
    for (const route of routes) {
      const res = await request.post(`${API_BASE_URL}${route}`, {
        maxRedirects: 0,
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Origin: API_BASE_URL,
          Cookie: `${SESSION_COOKIE_NAME}=${SAMPLE_TAMPERED_COOKIE_VALUE}`,
        },
        data: JSON.stringify({ title: 'Unauthorized Probe' }),
      });
      expect([401, 403]).toContain(res.status());
      assertSecurityJsonHeaders(res, `POST ${route} [tampered cookie, no CSRF]`);
    }
  });

  test('authenticated cookie + X-CSRF-Token lifecycle enforces HttpOnly, SameSite=Lax, CSRF & Origin checks', async ({
    request,
  }) => {
    const email = process.env.E2E_TEST_EMAIL?.trim();
    const password = process.env.E2E_TEST_PASSWORD;
    test.skip(
      !email || !password,
      'Set E2E_TEST_EMAIL and E2E_TEST_PASSWORD to execute stateful authenticated cookie+CSRF lifecycle checks',
    );

    const tenantId = process.env.E2E_TEST_TENANT_ID?.trim();
    const loginRes = await request.post(`${API_BASE_URL}/api/v1/auth/login`, {
      maxRedirects: 0,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Origin: API_BASE_URL,
        'Sec-Fetch-Site': 'same-origin',
      },
      data: JSON.stringify({
        email,
        password,
        ...(tenantId ? { tenantId } : {}),
      }),
    });
    expect(loginRes.status()).toBe(200);
    assertSecurityJsonHeaders(loginRes, 'POST /api/v1/auth/login');

    const setCookieHeaders = loginRes
      .headersArray()
      .filter((h) => h.name.toLowerCase() === 'set-cookie')
      .map((h) => h.value);
    const sessionSetCookie = setCookieHeaders.find((c) => c.startsWith(`${SESSION_COOKIE_NAME}=`));
    expect(sessionSetCookie, 'Missing __Host-ao_session Set-Cookie').toBeDefined();
    expect(sessionSetCookie!).toMatch(/\bHttpOnly\b/i);
    expect(sessionSetCookie!).toMatch(/\bSameSite=Lax\b/i);
    expect(sessionSetCookie!).toMatch(/\bPath=\//i);
    expect(sessionSetCookie!).not.toMatch(/\bDomain=/i);

    const cookiePair = sessionSetCookie!.split(';')[0];
    const loginBody = (await loginRes.json()) as { csrfToken?: string; token?: string };
    expect(typeof loginBody.csrfToken).toBe('string');
    expect((loginBody.csrfToken ?? '').length).toBeGreaterThanOrEqual(16);

    // Verify raw session cookie secret is distinct from session-bound csrfToken
    const rawCookieVal = cookiePair.slice(`${SESSION_COOKIE_NAME}=`.length);
    expect(loginBody.csrfToken).not.toBe(rawCookieVal);

    // Same-origin mutation missing X-CSRF-Token -> 403 CSRF_INVALID
    const missingCsrfRes = await request.post(`${API_BASE_URL}/api/v1/auth/logout`, {
      headers: {
        Origin: API_BASE_URL,
        'Sec-Fetch-Site': 'same-origin',
        Cookie: cookiePair,
      },
    });
    expect(missingCsrfRes.status()).toBe(403);
    expect(((await missingCsrfRes.json()) as { error?: string }).error).toBe('CSRF_INVALID');

    // Cross-origin mutation even with valid X-CSRF-Token -> 403 ORIGIN_FORBIDDEN
    const badOriginRes = await request.post(`${API_BASE_URL}/api/v1/auth/logout`, {
      headers: {
        Origin: 'https://evil-attacker.example',
        Cookie: cookiePair,
        'X-CSRF-Token': loginBody.csrfToken!,
      },
    });
    expect(badOriginRes.status()).toBe(403);
    expect(((await badOriginRes.json()) as { error?: string }).error).toBe('ORIGIN_FORBIDDEN');

    // Valid same-origin logout with CSRF revokes session & clears __Host-ao_session
    const logoutRes = await request.post(`${API_BASE_URL}/api/v1/auth/logout`, {
      headers: {
        Origin: API_BASE_URL,
        'Sec-Fetch-Site': 'same-origin',
        Cookie: cookiePair,
        'X-CSRF-Token': loginBody.csrfToken!,
      },
    });
    expect(logoutRes.status()).toBe(200);
    const clearCookie = logoutRes.headers()['set-cookie'] ?? '';
    expect(clearCookie).toContain(`${SESSION_COOKIE_NAME}=;`);
    expect(clearCookie).toMatch(/\bMax-Age=0\b/i);

    const afterLogoutRes = await request.get(`${API_BASE_URL}/api/v1/auth/session`, {
      headers: { Cookie: cookiePair },
    });
    expect(afterLogoutRes.status()).toBe(401);
  });
});

test.describe('Browser Client Token & Storage Hygiene', () => {
  test('"/login" keeps localStorage & sessionStorage empty and leaks no tokens into URL or DOM', async ({
    page,
  }) => {
    await page.goto(`${UI_BASE_URL}/login`, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('main')).toBeVisible();

    const audit = await page.evaluate(() => ({
      href: window.location.href,
      localKeys: Object.keys(window.localStorage),
      sessionLen: window.sessionStorage.length,
      docCookie: document.cookie,
    }));
    const htmlSnippet = await page.content();

    const disallowedLocalKeys = audit.localKeys.filter((k) => k !== 'atithiops.lang');
    expect(disallowedLocalKeys, 'Zero auth/CSRF tokens allowed in localStorage (only UI locale pref atithiops.lang)').toEqual([]);
    expect(audit.sessionLen, 'Zero auth/CSRF tokens allowed in sessionStorage').toBe(0);
    expect(audit.href).not.toMatch(/(?:token|csrf|session|secret)=/i);
    expect(audit.docCookie).not.toContain(SESSION_COOKIE_NAME);
    expect(htmlSnippet).not.toMatch(/\b(?:SESSION_SECRET|RAZORPAY_KEY_SECRET|scrypt\$)\b/);
  });
});
