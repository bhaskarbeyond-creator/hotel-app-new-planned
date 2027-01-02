import { expect, test, type APIRequestContext } from '@playwright/test';

/**
 * ROUTE PREFIX CORRECTION ([V4-E2E-LIVE]).
 *
 * These three journey specs addressed the role surfaces as `/api/v1/{buyer,agency,worker}/...`, which the
 * server does not route: measured live with four real sessions, every one of those paths returned 404
 * (`/api/v1/buyer/today-shifts`, `/api/v1/worker/scan/offline-queue`, `/api/v1/agency/dispatch/board`, ...).
 * Their unauthenticated halves still passed, because the auth gate runs before route resolution — which is
 * exactly how a never-executed spec hides a wrong URL: 401 assertions go green against a dead route.
 *
 * The implemented surface for all of them is the INTEGRATION_PENDING adapter, `/api/v1/pending/{role}/...`,
 * catalogued in `server/v4IntegrationPendingAdapterMap.ts`, enumerated by the 22-endpoint contract in
 * `e2e/v4PendingAuthFailClosed.spec.ts`, and verified live in this run (owner role -> 200 for each of the 22).
 * Each bare path in this file maps 1:1 onto a pending path, so the fix is the prefix — not the assertions.
 */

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
const WORKER_COOKIE_RAW = (process.env.E2E_WORKER_COOKIE ?? '').trim();
const BUYER_COOKIE_RAW = (process.env.E2E_BUYER_COOKIE ?? '').trim();
const AGENCY_COOKIE_RAW = (process.env.E2E_AGENCY_COOKIE ?? '').trim();

test.use({ baseURL: BASE_URL });

function normalizeCookieHeader(raw: string): string {
  if (!raw) return '';
  const firstSegment = raw.split(';')[0].trim();
  return firstSegment.includes('=') ? firstSegment : `atithiops_session=${firstSegment}`;
}

function unwrapPayload(json: Record<string, unknown>): Record<string, unknown> {
  if (json.data && typeof json.data === 'object' && !Array.isArray(json.data)) {
    return json.data as Record<string, unknown>;
  }
  return json;
}

function assertZeroFeeAndDirectDbtOnly(payload: unknown, routeLabel: string) {
  const serialized = JSON.stringify(payload);
  expect(serialized, `${routeLabel}: worker wallets/stored balances are forbidden`).not.toMatch(
    /"walletBalance"|"storedBalance"|"wallet_balance"|"stored_balance"/i
  );
  expect(serialized, `${routeLabel}: walletBalanceSupported must not be true`).not.toMatch(
    /"walletBalanceSupported"\s*:\s*true|"walletSupported"\s*:\s*true/i
  );
  expect(serialized, `${routeLabel}: must not leak full bank account numbers`).not.toMatch(
    /"(?:accountNumber|bankAccount)"\s*:\s*"\d{6,}"/i
  );
}

async function fetchAuthedJson(
  request: APIRequestContext,
  path: string,
  cookieHeader: string
) {
  const response = await request.get(path, {
    headers: {
      Cookie: cookieHeader,
      Origin: BASE_URL,
    },
  });
  const text = await response.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    json = { rawText: text };
  }
  return { status: response.status(), json };
}

const WORKER_JOURNEY_PATHS = [
  '/api/v1/standby-callouts/offers/mine',
  '/api/v1/pending/worker/scan/offline-queue',
  '/api/v1/pending/worker/scan/receipts',
  '/api/v1/pending/worker/scan/history',
  '/api/v1/pending/worker/earnings/statements',
  '/api/v1/pending/worker/earnings/zero-fee',
] as const;

test.describe('V4 Full User Journey — WORKER Standby Callouts, Gate Scan & Rs. 0 Direct DBT', () => {
  test('Unauthenticated requests fail closed (401) across every Worker callout, scan, and earnings endpoint', async ({
    request,
  }) => {
    for (const path of WORKER_JOURNEY_PATHS) {
      const res = await request.get(path);
      expect(res.status(), `Unauthenticated GET ${path} must return 401`).toBe(401);
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      expect(body.items, `Unauthenticated GET ${path} must not return items`).toBeUndefined();
      expect(
        body.worker_fee_paise,
        `Unauthenticated GET ${path} must fail closed before data serialization`
      ).toBeUndefined();
    }
  });

  test('Cookie-gated Worker flow: standby-callouts/offers/mine -> scan/offline-queue -> scan/receipts -> scan/history -> earnings/statements -> earnings/zero-fee (worker_fee_paise === "0" + direct DBT only)', async ({
    request,
  }) => {
    const workerCookie = normalizeCookieHeader(WORKER_COOKIE_RAW);
    test.skip(
      !workerCookie,
      'Set E2E_WORKER_COOKIE (with live server on E2E_BASE_URL) to run Worker journey'
    );

    // 0. Verify Worker session
    const session = await fetchAuthedJson(request, '/api/v1/auth/session', workerCookie);
    expect(session.status, 'Worker session cookie must authenticate cleanly').toBe(200);
    expect(session.json.authenticated).toBe(true);
    const user = session.json.user as Record<string, unknown> | undefined;
    expect(user?.role).toBe('WORKER');

    // 1. Standby Callout Offers (own offers only)
    const offers = await fetchAuthedJson(
      request,
      '/api/v1/standby-callouts/offers/mine',
      workerCookie
    );
    expect(offers.status, 'GET /api/v1/standby-callouts/offers/mine').toBe(200);
    assertZeroFeeAndDirectDbtOnly(offers.json, 'standby-callouts/offers/mine');

    // 2. Offline Scan Retry Queue
    const offlineQueue = await fetchAuthedJson(
      request,
      '/api/v1/pending/worker/scan/offline-queue',
      workerCookie
    );
    expect(offlineQueue.status, 'GET /api/v1/pending/worker/scan/offline-queue').toBe(200);

    // 3. Verified Gate Scan Receipts
    const receipts = await fetchAuthedJson(request, '/api/v1/pending/worker/scan/receipts', workerCookie);
    expect(receipts.status, 'GET /api/v1/pending/worker/scan/receipts').toBe(200);

    // 4. Scan History
    const scanHistory = await fetchAuthedJson(request, '/api/v1/pending/worker/scan/history', workerCookie);
    expect(scanHistory.status, 'GET /api/v1/pending/worker/scan/history').toBe(200);

    // 5. Earnings Statements (zero worker wallet, Rs 0 fee)
    const statements = await fetchAuthedJson(
      request,
      '/api/v1/pending/worker/earnings/statements',
      workerCookie
    );
    expect(statements.status, 'GET /api/v1/pending/worker/earnings/statements').toBe(200);
    assertZeroFeeAndDirectDbtOnly(statements.json, 'earnings/statements');

    // 6. Zero-Fee & Direct DBT Guarantee Endpoint
    const zeroFee = await fetchAuthedJson(
      request,
      '/api/v1/pending/worker/earnings/zero-fee',
      workerCookie
    );
    expect(zeroFee.status, 'GET /api/v1/pending/worker/earnings/zero-fee').toBe(200);
    assertZeroFeeAndDirectDbtOnly(zeroFee.json, 'earnings/zero-fee');

    const zeroFeePayload = unwrapPayload(zeroFee.json);
    expect(
      zeroFeePayload.worker_fee_paise,
      'worker_fee_paise MUST strictly equal "0"'
    ).toBe('0');

    const serializedZeroFee = JSON.stringify(zeroFeePayload);
    expect(
      serializedZeroFee,
      'earnings/zero-fee must explicitly affirm direct bank DBT settlement'
    ).toMatch(/DIRECT_BANK_DBT|directDbtOnly|Direct bank DBT|DBT/i);

    if ('walletSupported' in zeroFeePayload) {
      expect(zeroFeePayload.walletSupported).toBe(false);
    }
    if ('walletBalanceSupported' in zeroFeePayload) {
      expect(zeroFeePayload.walletBalanceSupported).toBe(false);
    }
    if ('directDbtOnly' in zeroFeePayload) {
      expect(zeroFeePayload.directDbtOnly).toBe(true);
    }
    if ('settlementRail' in zeroFeePayload) {
      expect(String(zeroFeePayload.settlementRail)).toMatch(/DIRECT_BANK_DBT|DBT/i);
    }

    // 7. Cross-role fail-closed checks when optional BUYER / AGENCY cookies are provided
    const buyerCookie = normalizeCookieHeader(BUYER_COOKIE_RAW);
    if (buyerCookie) {
      const buyerZeroFee = await fetchAuthedJson(
        request,
        '/api/v1/pending/worker/earnings/zero-fee',
        buyerCookie
      );
      expect(buyerZeroFee.status, 'BUYER must receive 403 on worker/earnings/zero-fee').toBe(403);
    }

    const agencyCookie = normalizeCookieHeader(AGENCY_COOKIE_RAW);
    if (agencyCookie) {
      const agencyOffers = await fetchAuthedJson(
        request,
        '/api/v1/standby-callouts/offers/mine',
        agencyCookie
      );
      expect(
        agencyOffers.status,
        'AGENCY must receive 403 on standby-callouts/offers/mine'
      ).toBe(403);
    }
  });
});
