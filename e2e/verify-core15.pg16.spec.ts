import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import type { Pool } from 'pg';
import {
  assertPg16AppRuntimeAndForceRls,
  createIsolatedPg16Pool,
  queryBookingRowByIdWithTenant,
  queryBookingsForTenant,
  seedIsolatedCore15Tenants,
  type Core15Pg16Fixture,
  type SeededUserAccount,
} from './fixtures/core15.pg16';

const HAS_DATABASE_URL = (process.env.DATABASE_URL ?? '').trim().length > 0;
const BASE_URL = 'http://127.0.0.1:4173';

/**
 * The desktop rail exposes a stable `data-nav-id` contract on every item button, so navigation is
 * addressed by navigation id instead of by (mutable) copy. Group headers are collapsible but start
 * expanded, and each role exposes at most one item per navigation id.
 */
function railNav(page: Page, navId: string) {
  return page.locator(
    `aside[aria-label="Live workspace navigation"] button[data-nav-id="${navId}"]`
  );
}

async function clickRailNav(page: Page, navId: string): Promise<void> {
  const nav = railNav(page, navId);
  await expect(nav).toBeVisible();
  await nav.click();
}

/** Pathname of a Playwright response (browser or API context) — used for exact route matching. */
function apiPath(response: { url(): string }): string {
  return new URL(response.url()).pathname;
}

async function signInViaUi(
  page: Page,
  routePath: '/buyer' | '/agency' | '/worker' | '/admin',
  tenantId: string,
  user: SeededUserAccount
): Promise<{ csrfToken: string }> {
  await page.context().clearCookies();
  await page.goto(routePath, { waitUntil: 'domcontentloaded' });

  await page.locator('#product-email').fill(user.email);
  await page.locator('#product-role').selectOption(user.role);
  await page.locator('#product-tenant-id').fill(tenantId);
  await page.locator('#product-password').fill(user.password);

  const loginResponsePromise = page.waitForResponse(
    (res) => res.request().method() === 'POST' && apiPath(res) === '/api/v1/auth/login'
  );
  await page.getByRole('button', { name: 'Sign In' }).click();
  const loginRes = await loginResponsePromise;
  expect(loginRes.status()).toBe(200);
  const payload = (await loginRes.json()) as { csrfToken?: string };
  expect(typeof payload.csrfToken).toBe('string');
  expect((payload.csrfToken ?? '').length).toBeGreaterThan(16);

  await expect(page.locator('#product-email')).toHaveCount(0);
  return { csrfToken: payload.csrfToken! };
}

async function apiLogin(
  request: APIRequestContext,
  tenantId: string,
  user: SeededUserAccount
): Promise<{ csrfToken: string; userId: string }> {
  const res = await request.post(`${BASE_URL}/api/v1/auth/login`, {
    headers: {
      Origin: BASE_URL,
      'Content-Type': 'application/json',
    },
    data: {
      email: user.email,
      password: user.password,
      role: user.role,
      tenantId,
    },
  });
  expect(res.status()).toBe(200);
  // Login returns the public session user projection: { sub, tenantId, role, displayName, propertyId }.
  const body = (await res.json()) as { csrfToken: string; user: { sub: string } };
  expect(typeof body.csrfToken).toBe('string');
  expect(typeof body.user.sub).toBe('string');
  return { csrfToken: body.csrfToken, userId: body.user.sub };
}

test.describe('V4-08BRUTAL Core-15 Real PG16 + Browser E2E Suite', () => {
  test.skip(
    !HAS_DATABASE_URL,
    'DATABASE_URL is not configured; Core-15 PG16 + app_runtime + FORCE RLS verification requires live PostgreSQL 16.'
  );

  let pool: Pool | null = null;
  let fixture: Core15Pg16Fixture | null = null;

  let createdBookingId = '';
  let initialAssignmentId = '';
  let initialAssignmentRowVersion = 0;
  let replacedAssignmentId = '';
  let swapRequestId = '';
  let checkInQrToken = '';
  let workerIncidentRef = '';
  let workerAppealReason = '';

  test.beforeAll(async () => {
    pool = createIsolatedPg16Pool();
    const pgMeta = await assertPg16AppRuntimeAndForceRls(pool);
    expect(pgMeta.currentUser).toBe('app_runtime');
    expect(pgMeta.verifiedTables).toBeGreaterThanOrEqual(16);
    fixture = await seedIsolatedCore15Tenants(pool);
  });

  test.afterAll(async () => {
    if (pool) {
      await pool.end();
      pool = null;
    }
  });

  test('1. Negative 401/403 security gates and PG16 tenant isolation baseline', async ({
    playwright,
  }) => {
    expect(fixture).not.toBeNull();
    expect(pool).not.toBeNull();

    // 401: Unauthenticated access fails closed
    const anonCtx = await playwright.request.newContext({ baseURL: BASE_URL });
    const unauthList = await anonCtx.get(`${BASE_URL}/api/v1/bookings`);
    expect(unauthList.status()).toBe(401);
    await anonCtx.dispose();

    // 403: WORKER cannot create bookings (role gate fires before the idempotency key check).
    const workerCtx = await playwright.request.newContext({ baseURL: BASE_URL });
    const workerAuth = await apiLogin(workerCtx, fixture!.tenantA.tenantId, fixture!.tenantA.worker2);
    const workerCreateAttempt = await workerCtx.post(`${BASE_URL}/api/v1/bookings`, {
      headers: {
        Origin: BASE_URL,
        'Content-Type': 'application/json',
        'X-CSRF-Token': workerAuth.csrfToken,
        'Idempotency-Key': 'core15-worker-create-denied',
      },
      data: {
        title: 'Unauthorized Worker Booking',
        roleCode: 'BANQUET_SERVER',
        headcount: 1,
        startsAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        endsAt: new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString(),
      },
    });
    expect(workerCreateAttempt.status()).toBe(403);
    const workerCreateBody = (await workerCreateAttempt.json()) as { error?: string };
    expect(workerCreateBody.error).toBe('FORBIDDEN');

    // 403: missing X-CSRF-Token on a cookie-authenticated mutation fails closed (CSRF_INVALID).
    const buyerCtx = await playwright.request.newContext({ baseURL: BASE_URL });
    await apiLogin(buyerCtx, fixture!.tenantA.tenantId, fixture!.tenantA.buyer);
    const missingCsrfAttempt = await buyerCtx.post(`${BASE_URL}/api/v1/bookings`, {
      headers: {
        Origin: BASE_URL,
        'Content-Type': 'application/json',
      },
      data: {
        title: 'Missing CSRF Attempt',
        roleCode: 'BANQUET_SERVER',
        headcount: 1,
        startsAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        endsAt: new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString(),
      },
    });
    expect(missingCsrfAttempt.status()).toBe(403);
    const missingCsrfBody = (await missingCsrfAttempt.json()) as { error?: string };
    expect(missingCsrfBody.error).toBe('CSRF_INVALID');

    await workerCtx.dispose();
    await buyerCtx.dispose();
  });

  test('2. BUYER creates booking (buyer.bookings.create) and AGENCY dispatches worker (agency.jobs.list, agency.dispatch.detail) + stale-version 409', async ({
    page,
    playwright,
  }) => {
    expect(fixture).not.toBeNull();
    expect(pool).not.toBeNull();

    // Buyer creates booking in real UI via /buyer -> New Booking (buyer.bookings.create)
    await signInViaUi(page, '/buyer', fixture!.tenantA.tenantId, fixture!.tenantA.buyer);
    await clickRailNav(page, 'create');

    const title = `Core15 Banquet ${fixture!.runId}`;
    const startMs = Date.now() + 30 * 60 * 1000;
    const endMs = startMs + 5 * 60 * 60 * 1000;
    const toLocalInput = (ms: number) => {
      const d = new Date(ms);
      const pad = (n: number) => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    };

    await page.locator('#new-booking-title').fill(title);
    await page.locator('#new-booking-role').fill('BANQUET_SERVER');
    await page.locator('#new-booking-headcount').fill('1');
    await page.locator('#new-booking-start').fill(toLocalInput(startMs));
    await page.locator('#new-booking-end').fill(toLocalInput(endMs));

    const createResPromise = page.waitForResponse(
      (res) => res.request().method() === 'POST' && apiPath(res) === '/api/v1/bookings'
    );
    await page.getByRole('button', { name: 'Create Booking' }).click();
    const createRes = await createResPromise;
    expect(createRes.status()).toBe(201);
    const createdJson = (await createRes.json()) as {
      booking: { id: string; rowVersion: number; status: string };
      idempotentReplay: boolean;
    };
    createdBookingId = createdJson.booking.id;
    expect(createdBookingId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(createdJson.booking.status).toBe('OPEN');
    expect(createdJson.booking.rowVersion).toBe(1);
    expect(createdJson.idempotentReplay).toBe(false);

    await expect(page.locator('#live-booking-detail-section')).toContainText(createdBookingId);

    // PG16 RLS check: visible in tenantA, completely invisible in tenantB
    const tenantARows = await queryBookingsForTenant(pool!, fixture!.tenantA.tenantId);
    const tenantBRows = await queryBookingsForTenant(pool!, fixture!.tenantB.tenantId);
    expect(tenantARows.some((r) => r.id === createdBookingId)).toBe(true);
    expect(tenantBRows.some((r) => r.id === createdBookingId)).toBe(false);

    // Agency logs in -> Bookings (agency.jobs.list) -> explicit booking selection -> Roster & QR Gate
    await signInViaUi(page, '/agency', fixture!.tenantA.tenantId, fixture!.tenantA.agency);
    await clickRailNav(page, 'bookings');
    const bookingRowButton = page.getByRole('button', { name: title }).first();
    await expect(bookingRowButton).toBeVisible();
    await bookingRowButton.click();
    await expect(page.locator('#live-booking-detail-section')).toContainText(createdBookingId);

    await clickRailNav(page, 'detail');
    await expect(page.locator('#assign-seat-no')).toBeVisible();
    await page.locator('#assign-seat-no').fill('1');
    await page.locator('#assign-worker-select').selectOption(fixture!.tenantA.worker1.workerId);

    // Shipped roster contract: PUT /api/v1/bookings/:id/assignments
    // body { expectedVersion, assignments: [{ seatNo, workerId }] } -> HTTP 200 { booking, assignments }.
    const assignResPromise = page.waitForResponse(
      (res) =>
        res.request().method() === 'PUT' &&
        apiPath(res) === `/api/v1/bookings/${createdBookingId}/assignments`
    );
    await page.getByRole('button', { name: 'Assign Seat' }).click();
    const assignRes = await assignResPromise;
    expect(assignRes.status()).toBe(200);
    const assignJson = (await assignRes.json()) as {
      booking: { id: string; rowVersion: number; status: string };
      assignments: Array<{
        id: string;
        seatNo: number;
        workerId: string;
        status: string;
        rowVersion: number;
      }>;
    };
    expect(assignJson.booking.id).toBe(createdBookingId);
    expect(assignJson.booking.rowVersion).toBe(2);
    expect(assignJson.booking.status).toBe('ALLOCATED');

    const seatOne = assignJson.assignments.find((a) => a.seatNo === 1);
    expect(seatOne).toBeDefined();
    expect(seatOne!.workerId).toBe(fixture!.tenantA.worker1.workerId);
    expect(seatOne!.status).toBe('OFFERED');
    initialAssignmentId = seatOne!.id;
    initialAssignmentRowVersion = seatOne!.rowVersion;
    expect(initialAssignmentId).toMatch(/^[0-9a-f-]{36}$/i);

    // Negative 409: stale expectedVersion on the roster endpoint must return 409 STALE_VERSION
    const agencyCtx = await playwright.request.newContext({ baseURL: BASE_URL });
    const agencyAuth = await apiLogin(agencyCtx, fixture!.tenantA.tenantId, fixture!.tenantA.agency);
    const staleAssign = await agencyCtx.put(
      `${BASE_URL}/api/v1/bookings/${createdBookingId}/assignments`,
      {
        headers: {
          Origin: BASE_URL,
          'Content-Type': 'application/json',
          'X-CSRF-Token': agencyAuth.csrfToken,
        },
        data: {
          expectedVersion: 1,
          assignments: [{ seatNo: 1, workerId: fixture!.tenantA.worker2.workerId }],
        },
      }
    );
    expect(staleAssign.status()).toBe(409);
    const staleAssignBody = (await staleAssign.json()) as { error?: string };
    expect(staleAssignBody.error).toBe('STALE_VERSION');

    // Negative 403/404: Tenant B agency cannot read the Tenant A booking
    const tenantBAgencyCtx = await playwright.request.newContext({ baseURL: BASE_URL });
    await apiLogin(tenantBAgencyCtx, fixture!.tenantB.tenantId, fixture!.tenantB.agency);
    const crossTenantGet = await tenantBAgencyCtx.get(
      `${BASE_URL}/api/v1/bookings/${createdBookingId}`
    );
    expect([403, 404]).toContain(crossTenantGet.status());

    await agencyCtx.dispose();
    await tenantBAgencyCtx.dispose();
  });

  test('3. AGENCY proposes swap (agency.dispatch.replacements), non-target actor 403, WORKER2 consents, AGENCY applies replacement + 409 stale check', async ({
    page,
    playwright,
  }) => {
    expect(fixture).not.toBeNull();
    expect(createdBookingId).not.toBe('');
    expect(initialAssignmentId).not.toBe('');

    // Agency proposes swap via Swap & Replace (agency.dispatch.replacements)
    await signInViaUi(page, '/agency', fixture!.tenantA.tenantId, fixture!.tenantA.agency);
    await clickRailNav(page, 'bookings');
    const bookingRowButton = page.getByRole('button', { name: `Core15 Banquet ${fixture!.runId}` }).first();
    await expect(bookingRowButton).toBeVisible();
    await bookingRowButton.click();
    await expect(page.locator('#live-booking-detail-section')).toContainText(createdBookingId);

    await clickRailNav(page, 'standby-replacements');
    await expect(page.getByTestId('standby-replacements-panel')).toBeVisible();

    const bookingRow = await queryBookingRowByIdWithTenant(
      pool!,
      fixture!.tenantA.tenantId,
      createdBookingId
    );
    expect(bookingRow).not.toBeNull();

    await page.getByRole('tab', { name: 'Standby & Propose Swap' }).click();
    const proposeForm = page.getByTestId('standby-propose-form');
    await expect(proposeForm).toBeVisible();

    // The reference pickers are pre-filled from the explicitly selected booking detail.
    await expect(proposeForm.getByLabel(/^Booking\b.*Reference ID$/)).toHaveValue(createdBookingId);
    await expect(proposeForm.getByLabel(/^Original Assignment\b.*Reference ID$/)).toHaveValue(
      initialAssignmentId
    );

    // Replacement worker is chosen from the tenant roster quick-select.
    await proposeForm
      .getByLabel('Quick select replacement worker')
      .selectOption(fixture!.tenantA.worker2.workerId);
    await expect(proposeForm.getByLabel(/^Replacement Worker\b.*Reference ID$/)).toHaveValue(
      fixture!.tenantA.worker2.workerId
    );

    await proposeForm
      .getByLabel('Booking Row Version')
      .fill(String(bookingRow!.rowVersion));
    await proposeForm
      .getByLabel('Assignment Row Version')
      .fill(String(initialAssignmentRowVersion));
    await proposeForm
      .getByLabel(/Operational reason/)
      .fill('Worker one unable to arrive before gate opening');

    const proposeResPromise = page.waitForResponse(
      (res) => res.request().method() === 'POST' && apiPath(res) === '/api/v1/swap-requests'
    );
    await proposeForm.getByRole('button', { name: 'Send Replacement Offer' }).click();
    const proposeRes = await proposeResPromise;
    expect(proposeRes.status()).toBe(201);
    const proposeJson = (await proposeRes.json()) as {
      ok: boolean;
      item: { id: string; rowVersion: number; status: string };
    };
    expect(proposeJson.ok).toBe(true);
    swapRequestId = proposeJson.item.id;
    expect(swapRequestId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(proposeJson.item.status).toBe('OFFERED');
    expect(proposeJson.item.rowVersion).toBe(1);

    // Negative 403: the maker (AGENCY) is not a WORKER and may not consent on the worker's behalf
    const agencyCtx = await playwright.request.newContext({ baseURL: BASE_URL });
    const agencyAuth = await apiLogin(agencyCtx, fixture!.tenantA.tenantId, fixture!.tenantA.agency);
    const agencyConsentAttempt = await agencyCtx.post(
      `${BASE_URL}/api/v1/swap-requests/${swapRequestId}/consent`,
      {
        headers: {
          Origin: BASE_URL,
          'Content-Type': 'application/json',
          'X-CSRF-Token': agencyAuth.csrfToken,
        },
        data: { expectedRowVersion: proposeJson.item.rowVersion, decision: 'CONSENT' },
      }
    );
    expect(agencyConsentAttempt.status()).toBe(403);

    // Negative 403: a WORKER who is not the named replacement worker cannot consent
    const worker1Ctx = await playwright.request.newContext({ baseURL: BASE_URL });
    const worker1Auth = await apiLogin(
      worker1Ctx,
      fixture!.tenantA.tenantId,
      fixture!.tenantA.worker1
    );
    const wrongWorkerConsent = await worker1Ctx.post(
      `${BASE_URL}/api/v1/swap-requests/${swapRequestId}/consent`,
      {
        headers: {
          Origin: BASE_URL,
          'Content-Type': 'application/json',
          'X-CSRF-Token': worker1Auth.csrfToken,
        },
        data: { expectedRowVersion: proposeJson.item.rowVersion, decision: 'CONSENT' },
      }
    );
    expect(wrongWorkerConsent.status()).toBe(403);

    // Positive: the incoming WORKER2 gives informed consent
    const worker2Ctx = await playwright.request.newContext({ baseURL: BASE_URL });
    const worker2Auth = await apiLogin(
      worker2Ctx,
      fixture!.tenantA.tenantId,
      fixture!.tenantA.worker2
    );
    const worker2Consent = await worker2Ctx.post(
      `${BASE_URL}/api/v1/swap-requests/${swapRequestId}/consent`,
      {
        headers: {
          Origin: BASE_URL,
          'Content-Type': 'application/json',
          'X-CSRF-Token': worker2Auth.csrfToken,
        },
        data: { expectedRowVersion: proposeJson.item.rowVersion, decision: 'CONSENT' },
      }
    );
    expect(worker2Consent.status()).toBe(200);
    const consentJson = (await worker2Consent.json()) as {
      ok: boolean;
      item: { id: string; rowVersion: number; status: string };
    };
    expect(consentJson.ok).toBe(true);
    expect(consentJson.item.id).toBe(swapRequestId);
    expect(consentJson.item.status).toBe('CONSENTED');
    expect(consentJson.item.rowVersion).toBe(2);

    // Negative 409: stale expectedRowVersion on apply must return 409 STALE_VERSION
    const staleApply = await agencyCtx.post(
      `${BASE_URL}/api/v1/swap-requests/${swapRequestId}/apply`,
      {
        headers: {
          Origin: BASE_URL,
          'Content-Type': 'application/json',
          'X-CSRF-Token': agencyAuth.csrfToken,
        },
        data: {
          expectedRowVersion: proposeJson.item.rowVersion,
          expectedBookingVersion: bookingRow!.rowVersion,
          expectedAssignmentVersion: initialAssignmentRowVersion,
        },
      }
    );
    expect(staleApply.status()).toBe(409);
    const staleApplyBody = (await staleApply.json()) as { code?: string; error?: string };
    expect(staleApplyBody.code ?? staleApplyBody.error).toBe('STALE_VERSION');

    // Positive: Agency applies the consented swap atomically in PG16.
    // The apply body is strict — an unknown idempotencyKey would be rejected with 400.
    const applyRes = await agencyCtx.post(
      `${BASE_URL}/api/v1/swap-requests/${swapRequestId}/apply`,
      {
        headers: {
          Origin: BASE_URL,
          'Content-Type': 'application/json',
          'X-CSRF-Token': agencyAuth.csrfToken,
        },
        data: {
          expectedRowVersion: consentJson.item.rowVersion,
          expectedBookingVersion: bookingRow!.rowVersion,
          expectedAssignmentVersion: initialAssignmentRowVersion,
        },
      }
    );
    expect(applyRes.status()).toBe(200);
    const applyJson = (await applyRes.json()) as {
      ok: boolean;
      item: { id: string; status: string };
      replacementAssignment: {
        id: string;
        status: string;
        workerId: string;
        seatNo: number;
        replacesId: string | null;
      };
      bookingRowVersion: number;
      expiredQrGrantsCount: number;
    };
    expect(applyJson.ok).toBe(true);
    expect(applyJson.item.id).toBe(swapRequestId);
    expect(applyJson.item.status).toBe('APPLIED');
    expect(applyJson.replacementAssignment.status).toBe('ACCEPTED');
    expect(applyJson.replacementAssignment.workerId).toBe(fixture!.tenantA.worker2.workerId);
    expect(applyJson.replacementAssignment.seatNo).toBe(1);
    expect(applyJson.replacementAssignment.replacesId).toBe(initialAssignmentId);
    expect(applyJson.bookingRowVersion).toBe(bookingRow!.rowVersion + 1);
    replacedAssignmentId = applyJson.replacementAssignment.id;
    expect(replacedAssignmentId).toMatch(/^[0-9a-f-]{36}$/i);

    await agencyCtx.dispose();
    await worker1Ctx.dispose();
    await worker2Ctx.dispose();
  });

  test('4. BUYER inspects gate detail, live muster & replacements (buyer.gate.{detail,live-muster,replacements}) and mints live CHECK_IN QR', async ({
    page,
    playwright,
  }) => {
    expect(fixture).not.toBeNull();
    expect(createdBookingId).not.toBe('');
    expect(replacedAssignmentId).not.toBe('');

    await signInViaUi(page, '/buyer', fixture!.tenantA.tenantId, fixture!.tenantA.buyer);
    await clickRailNav(page, 'bookings');
    const bookingRowButton = page.getByRole('button', { name: `Core15 Banquet ${fixture!.runId}` }).first();
    await expect(bookingRowButton).toBeVisible();
    await bookingRowButton.click();

    // buyer.gate.detail (QR & Sign-Off) + live QR mint
    await clickRailNav(page, 'detail');
    await expect(page.locator('#live-booking-detail-section')).toContainText(createdBookingId);

    // The booking carries the replaced (REPLACED) original plus the live ACCEPTED replacement.
    // The gate-token button order follows the shipped booking-detail assignment ordering
    // (seat_no ASC, created_at ASC), so the replacement index is resolved from the API.
    const buyerCtx = await playwright.request.newContext({ baseURL: BASE_URL });
    await apiLogin(buyerCtx, fixture!.tenantA.tenantId, fixture!.tenantA.buyer);
    const detailRes = await buyerCtx.get(`${BASE_URL}/api/v1/bookings/${createdBookingId}`);
    expect(detailRes.status()).toBe(200);
    const detailJson = (await detailRes.json()) as { assignments: Array<{ id: string }> };
    const replacementIndex = detailJson.assignments.findIndex((a) => a.id === replacedAssignmentId);
    expect(replacementIndex).toBeGreaterThanOrEqual(0);
    await buyerCtx.dispose();

    const mintButtons = page.getByRole('button', { name: 'Mint CHECK_IN QR' });
    await expect(mintButtons).toHaveCount(detailJson.assignments.length);

    const mintResPromise = page.waitForResponse(
      (res) =>
        res.request().method() === 'POST' &&
        apiPath(res) === `/api/v1/assignments/${replacedAssignmentId}/gate-token`
    );
    await mintButtons.nth(replacementIndex).click();
    const mintRes = await mintResPromise;
    expect(mintRes.status()).toBe(200);
    const mintJson = (await mintRes.json()) as {
      token: string;
      jti: string;
      purpose: string;
      expiresAtMs: number;
      tenantId: string;
      propertyId: string;
      assignmentId: string;
    };
    expect(mintJson.purpose).toBe('CHECK_IN');
    expect(mintJson.assignmentId).toBe(replacedAssignmentId);
    expect(mintJson.tenantId).toBe(fixture!.tenantA.tenantId);
    expect(mintJson.propertyId).toBe(fixture!.tenantA.propertyId);
    expect(mintJson.token.length).toBeGreaterThan(20);
    expect(mintJson.jti.length).toBeGreaterThan(10);
    expect(mintJson.expiresAtMs).toBeGreaterThan(Date.now());
    checkInQrToken = mintJson.token;

    // buyer.gate.live-muster
    await clickRailNav(page, 'live-muster');
    await expect(page.getByTestId('buyer-muster-panel')).toBeVisible();

    // buyer.gate.replacements
    await clickRailNav(page, 'standby-replacements');
    await expect(page.getByTestId('standby-replacements-panel')).toBeVisible();
    await expect(page.getByTestId('standby-replacements-panel')).toContainText('APPLIED');
    await expect(page.getByTestId('standby-replacements-panel')).toContainText(
      fixture!.tenantA.worker2.displayName
    );
  });

  test('5. WORKER2 verifies shift, scans live CHECK_IN QR (409 on replay), files Safety Report & submits Appeal (worker.{shift.current,scan.gate,safety.report,appeals.submit})', async ({
    page,
    playwright,
  }) => {
    expect(fixture).not.toBeNull();
    expect(createdBookingId).not.toBe('');
    expect(replacedAssignmentId).not.toBe('');
    expect(checkInQrToken).not.toBe('');

    await signInViaUi(page, '/worker', fixture!.tenantA.tenantId, fixture!.tenantA.worker2);

    // worker.schedule.upcoming -> explicit booking selection so the shift detail is loaded.
    // The calendar renders the same shift card in the desktop grid and the mobile agenda, so the
    // card is addressed inside the desktop grid (the viewport this project runs at). The window is
    // widened to 14 days so the current shift is always inside the rendered range.
    await clickRailNav(page, 'schedule-calendar');
    await page.getByTestId('schedule-window-14d').click();
    const shiftCard = page
      .getByTestId('schedule-desktop-grid')
      .getByTestId(`schedule-shift-card-${createdBookingId}`);
    await expect(shiftCard).toBeVisible();
    await shiftCard.click();
    await page.getByTestId('schedule-open-booking-btn').click();

    // worker.shift.current (My Shift)
    await expect(page.getByTestId('worker-my-shift-panel')).toBeVisible();
    await expect(page.getByTestId('worker-my-shift-panel')).toContainText(
      `Core15 Banquet ${fixture!.runId}`
    );
    await expect(page.getByTestId('worker-my-shift-panel')).toContainText(
      createdBookingId.slice(0, 8)
    );

    // worker.scan.gate (Scan QR) using the real minted QR token
    await clickRailNav(page, 'scan-qr');
    const scanner = page.getByRole('region', {
      name: 'Camera QR scanner and manual signed-token verification',
    });
    await expect(scanner).toBeVisible();
    await scanner.locator('#qr-scan-purpose').selectOption('CHECK_IN');
    await scanner.locator(`#qr-manual-token-${replacedAssignmentId}`).fill(checkInQrToken);

    const clockResPromise = page.waitForResponse(
      (res) =>
        res.request().method() === 'POST' &&
        apiPath(res) === `/api/v1/assignments/${replacedAssignmentId}/clock`
    );
    await scanner.getByRole('button', { name: /Submit to Server/i }).click();
    const clockRes = await clockResPromise;
    expect(clockRes.status()).toBe(200);
    const clockJson = (await clockRes.json()) as {
      clocked: boolean;
      action: string;
      assignment: { id: string; status: string; checkedInAt: string | null };
    };
    expect(clockJson.clocked).toBe(true);
    expect(clockJson.action).toBe('CHECK_IN');
    expect(clockJson.assignment.id).toBe(replacedAssignmentId);
    expect(clockJson.assignment.checkedInAt).not.toBeNull();

    // Negative 409: replaying the single-use QR grant fails with 409 QR_ALREADY_USED
    const worker2Ctx = await playwright.request.newContext({ baseURL: BASE_URL });
    const worker2Auth = await apiLogin(
      worker2Ctx,
      fixture!.tenantA.tenantId,
      fixture!.tenantA.worker2
    );
    const replayRes = await worker2Ctx.post(
      `${BASE_URL}/api/v1/assignments/${replacedAssignmentId}/clock`,
      {
        headers: {
          Origin: BASE_URL,
          'Content-Type': 'application/json',
          'X-CSRF-Token': worker2Auth.csrfToken,
        },
        data: {
          action: 'CHECK_IN',
          token: checkInQrToken,
        },
      }
    );
    expect(replayRes.status()).toBe(409);
    const replayJson = (await replayRes.json()) as { error?: string; code?: string };
    expect(replayJson.error ?? replayJson.code).toBe('QR_ALREADY_USED');
    await worker2Ctx.dispose();

    // worker.safety.report (Safety & SOS -> Incidents tab -> Report Incident)
    await clickRailNav(page, 'safety-incidents');
    await expect(page.getByTestId('safety-sos-incidents-panel')).toBeVisible();
    await page.getByTestId('safety-tab-incidents').click();
    await expect(page.getByTestId('incident-create-card')).toBeVisible();

    // Masked reference format: 2-4 uppercase letters, hyphen, 4-8 uppercase hex characters.
    workerIncidentRef = `INC-${fixture!.runId.slice(0, 6).toUpperCase()}`;
    const incCard = page.getByTestId('incident-create-card');
    await incCard.getByLabel(/Masked Reference/i).fill(workerIncidentRef);
    await incCard.getByLabel(/Shift Booking/i).selectOption(createdBookingId);
    await incCard
      .getByLabel(/Safe Summary/i)
      .fill('Wet corridor floor reported near banquet kitchen service entry');

    const incResPromise = page.waitForResponse(
      (res) => res.request().method() === 'POST' && apiPath(res) === '/api/v1/safety/incidents'
    );
    await page.getByTestId('incident-submit-btn').click();
    const incRes = await incResPromise;
    expect(incRes.status()).toBe(201);
    const incJson = (await incRes.json()) as {
      ok: boolean;
      replayed: boolean;
      incident: { refMasked: string; status: string };
    };
    expect(incJson.ok).toBe(true);
    expect(incJson.replayed).toBe(false);
    expect(incJson.incident.refMasked).toBe(workerIncidentRef);
    await expect(page.getByTestId('incident-list-card')).toContainText(workerIncidentRef);

    // worker.appeals.submit (Raise Appeal -> Safe Appeal Reason)
    await clickRailNav(page, 'worker-appeals');
    await expect(page.getByTestId('worker-appeal-form-card')).toBeVisible();
    workerAppealReason = 'Gate timestamp appeal raised for the Core15 shift handover';
    const appealCard = page.getByTestId('worker-appeal-form-card');
    await appealCard.getByLabel(/Appeal Type/i).selectOption('PUNCTUALITY');
    await appealCard.getByLabel(/Shift Booking/i).selectOption(createdBookingId);
    await appealCard.getByLabel(/Safe Appeal Reason/i).fill(workerAppealReason);

    const appealResPromise = page.waitForResponse(
      (res) => res.request().method() === 'POST' && apiPath(res) === '/api/v1/safety/appeals'
    );
    await page.getByTestId('appeal-submit-btn').click();
    const appealRes = await appealResPromise;
    expect(appealRes.status()).toBe(201);
    const appealJson = (await appealRes.json()) as {
      ok: boolean;
      appeal: { appealKind: string; status: string; reason: string };
    };
    expect(appealJson.ok).toBe(true);
    expect(appealJson.appeal.appealKind).toBe('PUNCTUALITY');
    expect(appealJson.appeal.status).toBe('SUBMITTED');
    expect(appealJson.appeal.reason).toBe(workerAppealReason);
    await expect(page.getByTestId('worker-appeals-list')).toContainText(workerAppealReason);
  });

  test('6. ADMIN audits bookings, detail, incident command, and active sessions (admin.{bookings.list,bookings.detail,command.incidents,access.sessions}) + revoked session 401', async ({
    page,
    playwright,
  }) => {
    expect(fixture).not.toBeNull();
    expect(createdBookingId).not.toBe('');
    expect(workerIncidentRef).not.toBe('');

    // Create a second active worker cookie session to test real revocation in UI
    const targetWorkerCtx = await playwright.request.newContext({ baseURL: BASE_URL });
    await apiLogin(targetWorkerCtx, fixture!.tenantA.tenantId, fixture!.tenantA.worker1);
    const beforeRevokeSession = await targetWorkerCtx.get(`${BASE_URL}/api/v1/auth/session`);
    expect(beforeRevokeSession.status()).toBe(200);

    // Resolve the exact cookie session handle of that context so the UI row is addressed by contract.
    const selfSessionsRes = await targetWorkerCtx.get(
      `${BASE_URL}/api/v1/auth/sessions?scope=self`
    );
    expect(selfSessionsRes.status()).toBe(200);
    const selfSessionsJson = (await selfSessionsRes.json()) as {
      scope: string;
      sessions: Array<{ sessionRef: string; isCurrent: boolean }>;
    };
    expect(selfSessionsJson.scope).toBe('self');
    const currentSelfSession = selfSessionsJson.sessions.find((s) => s.isCurrent);
    expect(currentSelfSession).toBeDefined();
    const targetSessionRef = currentSelfSession!.sessionRef;
    expect(targetSessionRef).toMatch(/^sess_[0-9a-f]{16}$/);

    await signInViaUi(page, '/admin', fixture!.tenantA.tenantId, fixture!.tenantA.admin);

    // admin.bookings.list
    await clickRailNav(page, 'bookings');
    const adminBookingRow = page.getByRole('button', { name: `Core15 Banquet ${fixture!.runId}` }).first();
    await expect(adminBookingRow).toBeVisible();
    await adminBookingRow.click();

    // admin.bookings.detail
    await clickRailNav(page, 'detail');
    await expect(page.locator('#live-booking-detail-section')).toContainText(createdBookingId);

    // admin.command.incidents
    await clickRailNav(page, 'safety-incidents');
    await expect(page.getByTestId('incident-list-card')).toContainText(workerIncidentRef);

    // admin.access.sessions
    await clickRailNav(page, 'active-sessions');
    await expect(page.getByTestId('active-sessions-panel')).toBeVisible();
    await page.getByTestId('sessions-scope-tenant').click();

    const sessionRow = page.getByTestId(`session-row-${targetSessionRef}`);
    await expect(sessionRow).toBeVisible();

    const revokeResPromise = page.waitForResponse(
      (res) =>
        res.request().method() === 'POST' &&
        /^\/api\/v1\/auth\/sessions\/[^/]+\/revoke$/.test(apiPath(res))
    );
    await page.getByTestId(`revoke-session-${targetSessionRef}`).click();
    await page.getByTestId(`confirm-revoke-${targetSessionRef}`).click();
    const revokeRes = await revokeResPromise;
    expect(revokeRes.status()).toBe(200);
    const revokeJson = (await revokeRes.json()) as {
      revoked: boolean;
      currentSessionRevoked: boolean;
      sessionRef: string;
    };
    expect(revokeJson.revoked).toBe(true);
    expect(revokeJson.currentSessionRevoked).toBe(false);
    expect(revokeJson.sessionRef).toBe(targetSessionRef);

    // Negative 401: revoked cookie session immediately returns 401 on subsequent request
    const afterRevokeSession = await targetWorkerCtx.get(`${BASE_URL}/api/v1/auth/session`);
    expect(afterRevokeSession.status()).toBe(401);
    await targetWorkerCtx.dispose();
  });
});
