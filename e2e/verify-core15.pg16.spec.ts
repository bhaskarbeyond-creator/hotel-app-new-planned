import crypto from 'node:crypto';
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
    (res) => res.url().includes('/api/v1/auth/login') && res.request().method() === 'POST'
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

async function clickDesktopRailItem(page: Page, label: string): Promise<void> {
  const rail = page.locator('aside[aria-label="Live workspace navigation"]');
  await expect(rail).toBeVisible();
  await rail.getByRole('button', { name: label, exact: true }).click();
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
  const body = (await res.json()) as { csrfToken: string; user: { id: string } };
  expect(typeof body.csrfToken).toBe('string');
  return { csrfToken: body.csrfToken, userId: body.user.id };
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

    // 403: WORKER cannot create bookings + missing X-CSRF-Token on cookie mutation fails 403
    const workerCtx = await playwright.request.newContext({ baseURL: BASE_URL });
    const workerAuth = await apiLogin(workerCtx, fixture!.tenantA.tenantId, fixture!.tenantA.worker1);
    const workerCreateAttempt = await workerCtx.post(`${BASE_URL}/api/v1/bookings`, {
      headers: {
        Origin: BASE_URL,
        'Content-Type': 'application/json',
        'X-CSRF-Token': workerAuth.csrfToken,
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
    await clickDesktopRailItem(page, 'New Booking');

    const title = `Core15 Banquet ${fixture!.runId}`;
    const startMs = Date.now() + 30 * 60 * 1000;
    const endMs = startMs + 5 * 60 * 60 * 1000;
    const toLocalInput = (ms: number) => {
      const d = new Date(ms);
      const pad = (n: number) => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    };

    await page.locator('#new-booking-title').fill(title);
    await page.locator('#new-booking-role').selectOption('BANQUET_SERVER');
    await page.locator('#new-booking-headcount').fill('1');
    await page.locator('#new-booking-start').fill(toLocalInput(startMs));
    await page.locator('#new-booking-end').fill(toLocalInput(endMs));

    const createResPromise = page.waitForResponse(
      (res) => res.url().includes('/api/v1/bookings') && res.request().method() === 'POST'
    );
    await page.getByRole('button', { name: 'Create Booking' }).click();
    const createRes = await createResPromise;
    expect(createRes.status()).toBe(201);
    const createdJson = (await createRes.json()) as { booking: { id: string; rowVersion: number } };
    createdBookingId = createdJson.booking.id;
    expect(createdBookingId).toMatch(/^[0-9a-f-]{36}$/i);

    await expect(page.locator('#live-booking-detail-section')).toContainText(createdBookingId);

    // PG16 RLS check: visible in tenantA, completely invisible in tenantB
    const tenantARows = await queryBookingsForTenant(pool!, fixture!.tenantA.tenantId);
    const tenantBRows = await queryBookingsForTenant(pool!, fixture!.tenantB.tenantId);
    expect(tenantARows.some((r) => r.id === createdBookingId)).toBe(true);
    expect(tenantBRows.some((r) => r.id === createdBookingId)).toBe(false);

    // Agency logs in -> Bookings (agency.jobs.list) -> Roster & QR Gate (agency.dispatch.detail)
    await signInViaUi(page, '/agency', fixture!.tenantA.tenantId, fixture!.tenantA.agency);
    await clickDesktopRailItem(page, 'Bookings');
    await expect(page.getByText(title).first()).toBeVisible();
    await page.getByRole('button', { name: new RegExp(title) }).first().click();

    await clickDesktopRailItem(page, 'Roster & QR Gate');
    await expect(page.locator('#assign-seat-no')).toBeVisible();
    await page.locator('#assign-seat-no').fill('1');
    await page.locator('#assign-worker-select').selectOption(fixture!.tenantA.worker1.workerId);

    const assignResPromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/v1/bookings/${createdBookingId}/assign`) &&
        res.request().method() === 'POST'
    );
    await page.getByRole('button', { name: 'Assign Seat' }).click();
    const assignRes = await assignResPromise;
    expect(assignRes.status()).toBe(201);
    const assignJson = (await assignRes.json()) as { assignment: { id: string; rowVersion: number } };
    initialAssignmentId = assignJson.assignment.id;
    expect(initialAssignmentId).toMatch(/^[0-9a-f-]{36}$/i);

    // Negative 409: Stale expectedBookingVersion on assignment endpoint must return 409
    const agencyCtx = await playwright.request.newContext({ baseURL: BASE_URL });
    const agencyAuth = await apiLogin(agencyCtx, fixture!.tenantA.tenantId, fixture!.tenantA.agency);
    const staleAssign = await agencyCtx.post(
      `${BASE_URL}/api/v1/bookings/${createdBookingId}/assign`,
      {
        headers: {
          Origin: BASE_URL,
          'Content-Type': 'application/json',
          'X-CSRF-Token': agencyAuth.csrfToken,
        },
        data: {
          seatNo: 1,
          workerId: fixture!.tenantA.worker2.workerId,
          expectedBookingVersion: 1,
        },
      }
    );
    expect(staleAssign.status()).toBe(409);

    // Negative 403/404: Tenant B agency cannot read Tenant A booking
    const tenantBAgencyCtx = await playwright.request.newContext({ baseURL: BASE_URL });
    await apiLogin(tenantBAgencyCtx, fixture!.tenantB.tenantId, fixture!.tenantB.agency);
    const crossTenantGet = await tenantBAgencyCtx.get(
      `${BASE_URL}/api/v1/bookings/${createdBookingId}`
    );
    expect([403, 404]).toContain(crossTenantGet.status());

    await agencyCtx.dispose();
    await tenantBAgencyCtx.dispose();
  });

  test('3. AGENCY proposes swap (agency.dispatch.replacements), non-target actor 403, WORKER2 consents, AGENCY applies replacement + 409 duplicate check', async ({
    page,
    playwright,
  }) => {
    expect(fixture).not.toBeNull();
    expect(createdBookingId).not.toBe('');
    expect(initialAssignmentId).not.toBe('');

    // Agency proposes swap via Swap & Replace (agency.dispatch.replacements)
    await signInViaUi(page, '/agency', fixture!.tenantA.tenantId, fixture!.tenantA.agency);
    await clickDesktopRailItem(page, 'Swap & Replace');
    await expect(page.getByTestId('standby-replacements-panel')).toBeVisible();

    const bookingRow = await queryBookingRowByIdWithTenant(
      pool!,
      fixture!.tenantA.tenantId,
      createdBookingId
    );
    expect(bookingRow).not.toBeNull();

    await page.getByRole('tab', { name: /Standby & Propose Swap/i }).click();
    const proposeForm = page.getByTestId('standby-propose-form');
    await expect(proposeForm).toBeVisible();

    await proposeForm.getByPlaceholder('Booking UUID').fill(createdBookingId);
    await proposeForm.getByPlaceholder('Original assignment UUID').fill(initialAssignmentId);
    await proposeForm.getByPlaceholder('Worker UUID').fill(fixture!.tenantA.worker2.workerId);
    await proposeForm
      .getByLabel(/Booking Version/i)
      .fill(String(bookingRow!.rowVersion));
    await proposeForm.getByLabel(/Assignment Version/i).fill('1');
    await proposeForm.locator('input[type="text"][minlength="5"]').fill('Worker one unable to arrive before gate opening');

    const proposeResPromise = page.waitForResponse(
      (res) => res.url().includes('/api/v1/swap-requests') && res.request().method() === 'POST'
    );
    await proposeForm.getByRole('button', { name: /Propose Swap/i }).click();
    const proposeRes = await proposeResPromise;
    expect(proposeRes.status()).toBe(201);
    const proposeJson = (await proposeRes.json()) as {
      ok: boolean;
      item: { id: string; rowVersion: number; status: string };
    };
    swapRequestId = proposeJson.item.id;
    expect(['REQUESTED', 'OFFERED']).toContain(proposeJson.item.status);

    // Negative 403: Maker (AGENCY) and non-target WORKER1 cannot consent on behalf of WORKER2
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

    // Positive: Incoming WORKER2 gives informed consent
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
      item: { rowVersion: number; status: string };
    };
    expect(consentJson.item.status).toBe('CONSENTED');

    // Negative 409: Stale expectedRowVersion on apply must return 409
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
          expectedAssignmentVersion: 1,
        },
      }
    );
    expect(staleApply.status()).toBe(409);

    // Positive: Agency applies consented swap atomically in PG16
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
          expectedAssignmentVersion: 1,
          idempotencyKey: `core15-apply-${crypto.randomUUID()}`,
        },
      }
    );
    expect(applyRes.status()).toBe(200);
    const applyJson = (await applyRes.json()) as {
      item: { status: string };
      replacementAssignment: { id: string; status: string; workerId: string };
    };
    expect(applyJson.item.status).toBe('APPLIED');
    expect(applyJson.replacementAssignment.status).toBe('ACCEPTED');
    expect(applyJson.replacementAssignment.workerId).toBe(fixture!.tenantA.worker2.workerId);
    replacedAssignmentId = applyJson.replacementAssignment.id;

    await agencyCtx.dispose();
    await worker1Ctx.dispose();
    await worker2Ctx.dispose();
  });

  test('4. BUYER inspects gate detail, live muster & replacements (buyer.gate.{detail,live-muster,replacements}) and mints live CHECK_IN QR', async ({
    page,
  }) => {
    expect(fixture).not.toBeNull();
    expect(createdBookingId).not.toBe('');
    expect(replacedAssignmentId).not.toBe('');

    await signInViaUi(page, '/buyer', fixture!.tenantA.tenantId, fixture!.tenantA.buyer);

    // buyer.gate.detail (QR & Sign-Off) + live QR mint
    await clickDesktopRailItem(page, 'QR & Sign-Off');
    await expect(page.locator('#live-booking-detail-section')).toContainText(createdBookingId);

    const mintResPromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/v1/assignments/${replacedAssignmentId}/gate-token`) &&
        res.request().method() === 'POST'
    );
    await page.getByRole('button', { name: 'Mint CHECK_IN QR' }).first().click();
    const mintRes = await mintResPromise;
    expect(mintRes.status()).toBe(201);
    const mintJson = (await mintRes.json()) as { token: string; purpose: string; jti: string };
    expect(mintJson.purpose).toBe('CHECK_IN');
    expect(mintJson.token.length).toBeGreaterThan(20);
    checkInQrToken = mintJson.token;

    // buyer.gate.live-muster
    await clickDesktopRailItem(page, 'Live Muster Sheet');
    await expect(page.getByTestId('buyer-muster-panel')).toBeVisible();

    // buyer.gate.replacements
    await clickDesktopRailItem(page, 'Replacement Log');
    await expect(page.getByTestId('standby-replacements-panel')).toBeVisible();
    await expect(page.getByTestId('standby-replacements-panel')).toContainText(
      swapRequestId.slice(0, 8)
    );
  });

  test('5. WORKER2 verifies shift, scans live CHECK_IN QR (409 on replay), files Safety Report & submits Appeal (worker.{shift.current,scan.gate,safety.report,appeals.submit})', async ({
    page,
    playwright,
  }) => {
    expect(fixture).not.toBeNull();
    expect(replacedAssignmentId).not.toBe('');
    expect(checkInQrToken).not.toBe('');

    await signInViaUi(page, '/worker', fixture!.tenantA.tenantId, fixture!.tenantA.worker2);

    // worker.shift.current (My Shift)
    await clickDesktopRailItem(page, 'My Shift');
    await expect(page.getByTestId('worker-my-shift-panel')).toBeVisible();
    await expect(page.getByTestId('worker-my-shift-panel')).toContainText(
      fixture!.tenantA.worker2.displayName
    );

    // worker.scan.gate (Scan QR) using real minted QR token
    await clickDesktopRailItem(page, 'Scan QR');
    await expect(page.locator('#qr-scan-purpose')).toBeVisible();
    await page.locator('#qr-scan-purpose').selectOption('CHECK_IN');
    await page.locator(`#qr-manual-token-${replacedAssignmentId}`).fill(checkInQrToken);

    const verifyQrPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/v1/attendance/verify-qr') && res.request().method() === 'POST'
    );
    await page
      .locator('form')
      .filter({ has: page.locator(`#qr-manual-token-${replacedAssignmentId}`) })
      .getByRole('button', { name: /Verify|Scan|Submit|Confirm/i })
      .click();
    const verifyQrRes = await verifyQrPromise;
    expect(verifyQrRes.status()).toBe(201);

    // Negative 409: Replaying single-use QR grant fails with 409 conflict
    const worker2Ctx = await playwright.request.newContext({ baseURL: BASE_URL });
    const worker2Auth = await apiLogin(
      worker2Ctx,
      fixture!.tenantA.tenantId,
      fixture!.tenantA.worker2
    );
    const replayRes = await worker2Ctx.post(`${BASE_URL}/api/v1/attendance/verify-qr`, {
      headers: {
        Origin: BASE_URL,
        'Content-Type': 'application/json',
        'X-CSRF-Token': worker2Auth.csrfToken,
      },
      data: {
        token: checkInQrToken,
        purpose: 'CHECK_IN',
      },
    });
    expect(replayRes.status()).toBe(409);
    await worker2Ctx.dispose();

    // worker.safety.report (Safety Report -> Incidents tab -> Create Incident)
    await clickDesktopRailItem(page, 'Safety Report');
    await expect(page.getByTestId('safety-sos-incidents-panel')).toBeVisible();
    await page.getByTestId('safety-tab-incidents').click();
    await expect(page.getByTestId('incident-create-card')).toBeVisible();

    workerIncidentRef = `CORE15-INC-${fixture!.runId.slice(0, 6).toUpperCase()}`;
    const incCard = page.getByTestId('incident-create-card');
    await incCard.locator('input[type="text"]').first().fill(workerIncidentRef);
    await incCard
      .getByLabel(/Safe Summary/i)
      .fill('Wet corridor floor reported near banquet kitchen service entry');

    const incResPromise = page.waitForResponse(
      (res) => res.url().includes('/api/v1/incidents') && res.request().method() === 'POST'
    );
    await page.getByTestId('incident-submit-btn').click();
    const incRes = await incResPromise;
    expect(incRes.status()).toBe(201);
    await expect(page.getByTestId('incident-list-card')).toContainText(workerIncidentRef);

    // worker.appeals.submit (Raise Appeal -> Worker Appeal Form)
    await clickDesktopRailItem(page, 'Raise Appeal');
    await expect(page.getByTestId('worker-appeal-form-card')).toBeVisible();
    workerAppealReason = `Gate timestamp appeal for Core15 run ${fixture!.runId}`;
    await page
      .getByTestId('worker-appeal-form-card')
      .getByLabel(/Safe Appeal Reason/i)
      .fill(workerAppealReason);

    const appealResPromise = page.waitForResponse(
      (res) => res.url().includes('/api/v1/worker-appeals') && res.request().method() === 'POST'
    );
    await page.getByTestId('appeal-submit-btn').click();
    const appealRes = await appealResPromise;
    expect(appealRes.status()).toBe(201);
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

    await signInViaUi(page, '/admin', fixture!.tenantA.tenantId, fixture!.tenantA.admin);

    // admin.bookings.list
    await clickDesktopRailItem(page, 'Bookings');
    await expect(page.getByText(`Core15 Banquet ${fixture!.runId}`).first()).toBeVisible();
    await page
      .getByRole('button', { name: new RegExp(`Core15 Banquet ${fixture!.runId}`) })
      .first()
      .click();

    // admin.bookings.detail
    await clickDesktopRailItem(page, 'Shift & QR Gate');
    await expect(page.locator('#live-booking-detail-section')).toContainText(createdBookingId);

    // admin.command.incidents
    await clickDesktopRailItem(page, 'Incident Command');
    await expect(page.getByTestId('incident-list-card')).toContainText(workerIncidentRef);

    // admin.access.sessions
    await clickDesktopRailItem(page, 'Active Sessions');
    await expect(page.getByTestId('active-sessions-panel')).toBeVisible();
    await page.getByTestId('sessions-scope-tenant').click();

    const worker1Row = page
      .locator('[data-testid^="session-row-"]')
      .filter({ hasText: fixture!.tenantA.worker1.displayName })
      .first();
    await expect(worker1Row).toBeVisible();
    await worker1Row.locator('[data-testid^="revoke-session-"]').click();

    const revokeResPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/v1/auth/sessions/') && res.request().method() === 'DELETE'
    );
    await worker1Row.locator('[data-testid^="confirm-revoke-"]').click();
    const revokeRes = await revokeResPromise;
    expect(revokeRes.status()).toBe(200);

    // Negative 401: Revoked cookie session immediately returns 401 on subsequent request
    const afterRevokeSession = await targetWorkerCtx.get(`${BASE_URL}/api/v1/auth/session`);
    expect(afterRevokeSession.status()).toBe(401);
    await targetWorkerCtx.dispose();
  });
});
