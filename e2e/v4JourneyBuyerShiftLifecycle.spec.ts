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
const BUYER_COOKIE_RAW = (process.env.E2E_BUYER_COOKIE ?? '').trim();
const BUYER_CSRF_ENV = (process.env.E2E_BUYER_CSRF ?? '').trim();
const BUYER_BOOKING_ID = (process.env.E2E_BUYER_BOOKING_ID ?? '').trim();
const AGENCY_COOKIE_RAW = (process.env.E2E_AGENCY_COOKIE ?? '').trim();
const WORKER_COOKIE_RAW = (process.env.E2E_WORKER_COOKIE ?? '').trim();

test.use({ baseURL: BASE_URL });

function normalizeCookieHeader(raw: string): string {
  if (!raw) return '';
  const firstSegment = raw.split(';')[0].trim();
  return firstSegment.includes('=') ? firstSegment : `atithiops_session=${firstSegment}`;
}

function extractItems<T = Record<string, unknown>>(payload: Record<string, unknown>): T[] {
  if (Array.isArray(payload.items)) return payload.items as T[];
  const data = payload.data as Record<string, unknown> | undefined;
  if (data && Array.isArray(data.items)) return data.items as T[];
  return [];
}

function assertNoRawPiiKeys(payload: unknown, routeLabel: string) {
  const serialized = JSON.stringify(payload);
  expect(serialized, `${routeLabel}: must not leak raw Aadhaar 12-digit numbers`).not.toMatch(
    /"aadhaar(?:Number)?"\s*:\s*"\d{12}"/i
  );
  expect(serialized, `${routeLabel}: must not leak raw PAN`).not.toMatch(
    /"pan(?:Number)?"\s*:\s*"[A-Z]{5}\d{4}[A-Z]"/i
  );
  expect(serialized, `${routeLabel}: must not expose unmasked passwordHash`).not.toMatch(
    /"passwordHash"/i
  );
}

async function fetchAuthedJson(
  request: APIRequestContext,
  path: string,
  cookieHeader: string,
  options?: { method?: 'GET' | 'POST'; csrfToken?: string; data?: Record<string, unknown> }
) {
  const method = options?.method ?? 'GET';
  const headers: Record<string, string> = {
    Cookie: cookieHeader,
    Origin: BASE_URL,
  };
  if (options?.csrfToken) {
    headers['X-CSRF-Token'] = options.csrfToken;
  }
  const response =
    method === 'POST'
      ? await request.post(path, { headers, data: options?.data ?? {} })
      : await request.get(path, { headers });
  const text = await response.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    json = { rawText: text };
  }
  return { status: response.status(), json };
}

const BUYER_JOURNEY_PATHS = [
  '/api/v1/pending/buyer/today-shifts',
  '/api/v1/pending/buyer/shift-feed',
  '/api/v1/bookings',
  '/api/v1/bookings/00000000-0000-4000-8000-000000000001/attendance-summary',
  '/api/v1/approvals/queue',
  '/api/v1/pending/buyer/gate/checkouts',
  '/api/v1/pending/buyer/invoices/payment-status',
  '/api/v1/pending/buyer/compliance/muster-archive',
] as const;

test.describe('V4 Full User Journey — BUYER Shift Lifecycle', () => {
  test('Unauthenticated requests fail closed (401) across every Buyer journey endpoint', async ({
    request,
  }) => {
    for (const path of BUYER_JOURNEY_PATHS) {
      const res = await request.get(path);
      expect(res.status(), `Unauthenticated GET ${path} must return 401`).toBe(401);
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      expect(body.items, `Unauthenticated GET ${path} must not return items`).toBeUndefined();
      expect(body.user, `Unauthenticated GET ${path} must not return user`).toBeUndefined();
    }

    const decideRes = await request.post(
      '/api/v1/approvals/BOOKING_CORRECTION/00000000-0000-4000-8000-000000000001/decide',
      {
        headers: { Origin: BASE_URL },
        data: { decision: 'APPROVE', expectedRowVersion: 1, reason: 'Unauth probe' },
      }
    );
    expect(decideRes.status(), 'Unauthenticated approval decision must fail closed with 401').toBe(401);
  });

  test('Cookie-gated Buyer shift lifecycle: today-shifts -> shift-feed -> bookings -> attendance-summary -> approvals/queue -> gate/checkouts -> invoices/payment-status -> compliance/muster-archive', async ({
    request,
  }) => {
    const buyerCookie = normalizeCookieHeader(BUYER_COOKIE_RAW);
    test.skip(!buyerCookie, 'Set E2E_BUYER_COOKIE (with live server on E2E_BASE_URL) to run Buyer journey');

    // 0. Confirm Buyer session and extract CSRF token
    const session = await fetchAuthedJson(request, '/api/v1/auth/session', buyerCookie);
    expect(session.status, 'Buyer session cookie must authenticate cleanly').toBe(200);
    expect(session.json.authenticated).toBe(true);
    const user = session.json.user as Record<string, unknown> | undefined;
    expect(user?.role).toBe('BUYER');
    const csrfToken =
      BUYER_CSRF_ENV ||
      (typeof session.json.csrfToken === 'string' ? session.json.csrfToken : '');

    // 1. Today Shifts
    const todayShifts = await fetchAuthedJson(request, '/api/v1/pending/buyer/today-shifts', buyerCookie);
    expect(todayShifts.status, 'GET /api/v1/pending/buyer/today-shifts').toBe(200);
    assertNoRawPiiKeys(todayShifts.json, 'today-shifts');

    // 2. Shift Feed
    const shiftFeed = await fetchAuthedJson(request, '/api/v1/pending/buyer/shift-feed', buyerCookie);
    expect(shiftFeed.status, 'GET /api/v1/pending/buyer/shift-feed').toBe(200);
    assertNoRawPiiKeys(shiftFeed.json, 'shift-feed');

    // 3. Bookings list
    const bookings = await fetchAuthedJson(request, '/api/v1/bookings', buyerCookie);
    expect(bookings.status, 'GET /api/v1/bookings').toBe(200);
    const bookingItems = extractItems<{ id?: string; status?: string }>(bookings.json);
    assertNoRawPiiKeys(bookings.json, 'bookings');

    const bookingId =
      BUYER_BOOKING_ID ||
      bookingItems.find((b) => typeof b.id === 'string')?.id ||
      '00000000-0000-4000-8000-000000000001';

    // 4. Attendance Summary (cohort suppression safety)
    const attendance = await fetchAuthedJson(
      request,
      `/api/v1/bookings/${bookingId}/attendance-summary`,
      buyerCookie
    );
    if (bookingItems.length > 0 || BUYER_BOOKING_ID) {
      expect(attendance.status, 'GET /api/v1/bookings/:id/attendance-summary').toBe(200);
      const summaryData = (attendance.json.data ?? attendance.json) as Record<string, unknown>;
      if (summaryData.suppressed === true) {
        expect(summaryData.committedHeadcount ?? null).toBeNull();
      }
      assertNoRawPiiKeys(attendance.json, 'attendance-summary');
    } else {
      expect([200, 404]).toContain(attendance.status);
    }

    // 5. Unified Approvals Queue (BUYER cannot see ADMIN-only flag/policy items)
    const approvals = await fetchAuthedJson(request, '/api/v1/approvals/queue', buyerCookie);
    expect(approvals.status, 'GET /api/v1/approvals/queue').toBe(200);
    const approvalItems = extractItems<{ kind?: string }>(approvals.json);
    for (const item of approvalItems) {
      expect(['BOOKING_CORRECTION', 'WORKER_SWAP', 'SHIFT_QUOTE']).toContain(item.kind);
    }
    assertNoRawPiiKeys(approvals.json, 'approvals/queue');

    // 6. Gate Checkouts
    const checkouts = await fetchAuthedJson(request, '/api/v1/pending/buyer/gate/checkouts', buyerCookie);
    expect(checkouts.status, 'GET /api/v1/pending/buyer/gate/checkouts').toBe(200);
    assertNoRawPiiKeys(checkouts.json, 'gate/checkouts');

    // 7. Invoices Payment Status (zero worker wallet, Rs 0 worker fee)
    const paymentStatus = await fetchAuthedJson(
      request,
      '/api/v1/pending/buyer/invoices/payment-status',
      buyerCookie
    );
    expect(paymentStatus.status, 'GET /api/v1/pending/buyer/invoices/payment-status').toBe(200);
    const paymentText = JSON.stringify(paymentStatus.json);
    expect(paymentText).not.toMatch(/"walletBalance"|"storedBalance"/i);
    assertNoRawPiiKeys(paymentStatus.json, 'invoices/payment-status');

    // 8. Compliance Muster Archive
    const musterArchive = await fetchAuthedJson(
      request,
      '/api/v1/pending/buyer/compliance/muster-archive',
      buyerCookie
    );
    expect(musterArchive.status, 'GET /api/v1/pending/buyer/compliance/muster-archive').toBe(200);
    assertNoRawPiiKeys(musterArchive.json, 'compliance/muster-archive');

    // 9. Cross-role fail-closed checks when optional non-Buyer cookies are provided
    const workerCookie = normalizeCookieHeader(WORKER_COOKIE_RAW);
    if (workerCookie) {
      const workerBuyerRoute = await fetchAuthedJson(
        request,
        '/api/v1/pending/buyer/today-shifts',
        workerCookie
      );
      expect(workerBuyerRoute.status, 'WORKER must receive 403 on buyer/today-shifts').toBe(403);
      const workerQueue = await fetchAuthedJson(request, '/api/v1/approvals/queue', workerCookie);
      expect(workerQueue.status, 'WORKER must receive 403 on approvals/queue').toBe(403);
    }

    const agencyCookie = normalizeCookieHeader(AGENCY_COOKIE_RAW);
    if (agencyCookie && csrfToken) {
      const agencyMuster = await fetchAuthedJson(
        request,
        '/api/v1/pending/buyer/compliance/muster-archive',
        agencyCookie
      );
      expect(agencyMuster.status, 'AGENCY must receive 403 on buyer/compliance/muster-archive').toBe(
        403
      );
    }
  });
});
