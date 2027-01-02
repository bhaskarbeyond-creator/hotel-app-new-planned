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

// Strip UUIDs and ISO timestamps before checking 12-digit numeric sequences to avoid false positives
function stripSafeIdentifiers(raw: string): string {
  return raw
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ' ')
    .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?/g, ' ');
}

function assertZeroPiiAndSecrets(
  headers: Record<string, string>,
  bodyText: string,
  routeLabel: string
) {
  expect(headers['x-powered-by'], `${routeLabel}: X-Powered-By header must be absent`).toBeUndefined();
  expect(headers['x-api-key'], `${routeLabel}: X-Api-Key header must not leak`).toBeUndefined();

  const headerDump = JSON.stringify(headers);
  expect(headerDump, `${routeLabel}: headers must not leak JWT`).not.toMatch(
    /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/
  );

  const sanitizedBody = stripSafeIdentifiers(bodyText);

  // 1. Raw Aadhaar (12 digits starting 2-9)
  expect(sanitizedBody, `${routeLabel}: must not leak raw Aadhaar numbers`).not.toMatch(
    /\b[2-9]\d{3}[\s-]?\d{4}[\s-]?\d{4}\b/
  );

  // 2. Raw PAN (ABCDE1234F)
  expect(sanitizedBody, `${routeLabel}: must not leak raw PAN`).not.toMatch(
    /\b[A-Z]{5}\d{4}[A-Z]\b/
  );

  // 3. Raw OTP fields
  expect(sanitizedBody, `${routeLabel}: must not leak OTP codes`).not.toMatch(
    /"otp(?:Code|Secret|Hash|Token)?"\s*:\s*"\d{4,8}"/i
  );

  // 4. JWTs in unauth/public/error responses
  expect(sanitizedBody, `${routeLabel}: must not leak bearer JWT`).not.toMatch(
    /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/
  );

  // 5. Provider API keys & private keys
  expect(sanitizedBody, `${routeLabel}: must not leak provider keys or PEM material`).not.toMatch(
    /\b(?:AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z\-_]{35}|rzp_(?:live|test)_[A-Za-z0-9]{8,}|sk_(?:live|test)_[A-Za-z0-9]{8,}|whsec_[A-Za-z0-9]{8,}|ghp_[A-Za-z0-9]{20,})\b|-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/
  );

  // 6. Exact GPS coordinate strings or high-precision lat/lng pairs
  expect(sanitizedBody, `${routeLabel}: must not leak raw GPS coordinate pairs`).not.toMatch(
    /-?\d{1,3}\.\d{4,}\s*,\s*-?\d{1,3}\.\d{4,}|"(?:exactLat|exactLng|latitude|longitude)"\s*:\s*-?\d{1,3}\.\d{4,}/i
  );
}

test.describe('V4 Privacy & Zero-Leak E2E Regression', () => {
  test('Public health, session probe, and public HTML shell expose zero PII, secrets, GPS, or X-Powered-By headers', async ({
    request,
  }) => {
    for (const path of ['/api/health', '/api/v1/auth/session', '/', '/login']) {
      const res = await request.get(path);
      expect([200, 401, 404]).toContain(res.status());
      assertZeroPiiAndSecrets(res.headers(), await res.text(), `Public GET ${path}`);
    }
  });

  test('Unauthenticated & auth-error responses across protected routes fail closed with zero PII, JWT, or session cookies', async ({
    request,
  }) => {
    const protectedEndpoints = [
      '/api/v1/bookings',
      '/api/v1/admin/users',
      '/api/v1/approvals/queue',
      '/api/v1/portals/worker/shifts',
      '/api/v1/readiness-views/agency/compliance-vault',
      '/api/v1/final-views/agency/payout-ledger',
      '/api/wave-s/worker/payout-tracker',
      '/api/v1/buyer/today-shifts',
      '/api/v1/agency/vault/pf-esic',
      '/api/v1/worker/earnings/statements',
    ];

    for (const path of protectedEndpoints) {
      const res = await request.get(path);
      expect(res.status(), `Protected GET ${path} must return 401 unauthenticated`).toBe(401);
      const headers = res.headers();
      expect(headers['set-cookie'], `${path}: 401 must not issue Set-Cookie`).toBeUndefined();
      assertZeroPiiAndSecrets(headers, await res.text(), `Unauth GET ${path}`);
    }

    // Invalid credential & forged bearer probes
    const badLogin = await request.post('/api/v1/auth/login', {
      headers: { Origin: BASE_URL },
      data: { email: 'nonexistent@atithiops.example', password: 'WrongPassword123!' },
    });
    expect([400, 401, 403, 429]).toContain(badLogin.status());
    expect(badLogin.headers()['set-cookie']).toBeUndefined();
    assertZeroPiiAndSecrets(badLogin.headers(), await badLogin.text(), 'Bad login POST');

    const forgedJwt = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiJmYWtlIiwicm9sZSI6IkFETUlOIn0', 'invalidsig123456'].join('.');
    const forgedJwtRes = await request.get('/api/v1/bookings', {
      headers: {
        Authorization: `Bearer ${forgedJwt}`,
      },
    });
    expect(forgedJwtRes.status()).toBe(401);
    assertZeroPiiAndSecrets(forgedJwtRes.headers(), await forgedJwtRes.text(), 'Forged JWT probe');
  });
});
