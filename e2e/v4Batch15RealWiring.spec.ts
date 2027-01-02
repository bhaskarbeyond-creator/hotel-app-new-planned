import { expect, test, type Page, type Route } from '@playwright/test';
import { expectNavSurface, installShellSession } from './fixtures/v4ShellNav';
import { formatBigIntInrPaise } from '../src/components/gm25/payments/paymentsShared';

/**
 * [V4-B15E] Batch 15 real-wiring browser proof. Browser half of `server/v4Batch15MountContract.test.ts`.
 *
 * Unlike the promotion batches, nothing here claims a WIRED manifest row: Batch 15 gives three INTEGRATION_PENDING
 * destinations honest live bindings. What this spec therefore proves is the wire itself, in a browser:
 *
 *  1. A WORKER session reaches `worker.earnings.status` through the real control (`Trust & KYC` →
 *     `worker-pending-item-worker.earnings.status`) and the mounted panel issues
 *     `GET /api/v1/pending/worker/earnings/status` — recorded by the session interceptor, so the request is
 *     observed traffic rather than asserted prose.
 *  2. The panel is fail-closed: a non-conforming body (the fixture envelope the shell returns for every other
 *     endpoint) and a 503 both render `data-live="false"` and NO totals element. Zero mock fallback means the
 *     browser cannot print numbers it did not receive.
 *  3. A schema-conforming body renders exact BigInt paise totals — the same strings `formatBigIntInrPaise`
 *     produces, including a value above 2^53 that a Number-based implementation would corrupt.
 *  4. The public support desk posts to `/api/v1/public/support-tickets` after `GET /api/v1/public/csrf`, with the
 *     advertised `X-CSRF-Token`, and renders the server's receipt id.
 */

const WORKER_PROFILE = {
  sub: 'usr_b15e_worker',
  tenantId: 'tnt_b15e',
  role: 'WORKER' as const,
  displayName: 'B15E Worker Operator',
  propertyId: null,
};

const EARNINGS_ROUTE = '/api/v1/pending/worker/earnings/status';
const SUPPORT_ROUTE = '/api/v1/public/support-tickets';
const CSRF_ROUTE = '/api/v1/public/csrf';
const PANEL = '[data-testid="gm25-worker-earnings-status"]';
const SOURCE = '[data-testid="worker-earnings-status-source"]';
const TOTALS = '[data-testid="worker-earnings-status-totals"]';
const PENDING_CONTROL = '[data-testid="worker-pending-item-worker.earnings.status"]';

/** Above 2^53 on purpose: Number('9007199254740993') === 9007199254740992. */
const HUGE_GROSS_PAISE = '9007199254740993';

function earningsBody(items: Array<Record<string, unknown>>) {
  return {
    ok: true,
    data: {
      destinationId: 'worker.earnings.status',
      workerUserId: WORKER_PROFILE.sub,
      worker_fee_paise: '0',
      walletModel: 'NO_WORKER_WALLET',
      settlementRail: 'DIRECT_BANK_DBT',
      items,
      nextCursor: null,
      limit: 25,
      defaultLimit: 25,
      maxLimit: 100,
    },
  };
}

function earningsItem(overrides: Record<string, string>) {
  return {
    shiftCloseId: 'sc_b15e_1',
    bankAccountMasked: 'XXXX1234',
    upiHandleMasked: null,
    grossAmountPaise: '185000',
    bonusPaise: '2500',
    worker_fee_paise: '0',
    netPayoutPaise: '187500',
    status: 'PAID',
    utrMasked: null,
    createdAt: '2027-01-02T09:00:00.000Z',
    updatedAt: '2027-01-02T09:00:00.000Z',
    ...overrides,
  };
}

async function openWorkerEarningsStatus(page: Page): Promise<void> {
  await page.goto('/worker', { waitUntil: 'domcontentloaded' });
  await expectNavSurface(page, 'WORKER');
  await page.getByRole('button', { name: 'Trust & KYC', exact: true }).first().click();
  const roadmap = page.locator('[data-testid="worker-account-help-roadmap"]');
  await expect(roadmap, 'the WORKER roadmap disclosure must render for a pending destination list').toBeVisible();
  if ((await roadmap.getAttribute('open')) === null) {
    await roadmap.locator('summary').click();
  }
  await expect(page.locator(PENDING_CONTROL)).toBeVisible();
  await page.locator(PENDING_CONTROL).click();
  await expect(page.locator(PANEL).first(), 'the mounted panel is the discriminating fact').toBeVisible();
}

test.describe('Batch 15 real wiring (worker earnings status + public support desk)', () => {
  test.use({ serviceWorkers: 'block' });

  test('B15E-01 the panel requests the real pending route and fails closed on a non-conforming body', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const session = await installShellSession(page, WORKER_PROFILE, { csrfTag: 'e2e-batch15' });
    await openWorkerEarningsStatus(page);

    await expect
      .poll(() => session.calls.filter((c) => c === EARNINGS_ROUTE).length, { timeout: 15_000 })
      .toBeGreaterThan(0);
    expect(session.calls.filter((c) => c === EARNINGS_ROUTE).length, 'exactly one page request per mount').toBe(1);

    // The interceptor answers every non-session endpoint with the generic envelope, which is NOT a
    // conforming worker.earnings.status payload. The panel must therefore show no totals at all.
    await expect(page.locator(SOURCE)).toHaveAttribute('data-live', 'false');
    await expect(page.locator(TOTALS)).toHaveCount(0);
    const sourceText = (await page.locator(SOURCE).innerText()).replace(/\s+/g, ' ');
    expect(sourceText).toContain('not confirmed');
    expect(sourceText).not.toMatch(/₹/);
  });

  test('B15E-02 a conforming body renders exact BigInt paise totals, including above 2^53', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await installShellSession(page, WORKER_PROFILE, { csrfTag: 'e2e-batch15' });
    let requestedUrl = '';
    await page.route(`**${EARNINGS_ROUTE}*`, async (route: Route) => {
      requestedUrl = new URL(route.request().url()).pathname + new URL(route.request().url()).search;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          earningsBody([
            earningsItem({}),
            earningsItem({
              shiftCloseId: 'sc_b15e_2',
              grossAmountPaise: HUGE_GROSS_PAISE,
              bonusPaise: '7',
              netPayoutPaise: String(BigInt(HUGE_GROSS_PAISE) + 7n),
            }),
          ])
        ),
      });
    });
    await openWorkerEarningsStatus(page);

    await expect(page.locator(SOURCE)).toHaveAttribute('data-live', 'true', { timeout: 15_000 });
    expect(requestedUrl, 'the client must bind the advertised path and page size').toBe(`${EARNINGS_ROUTE}?limit=25`);

    const gross = BigInt('185000') + BigInt(HUGE_GROSS_PAISE);
    const bonus = BigInt('2500') + 7n;
    const totalsText = (await page.locator(TOTALS).innerText()).replace(/\s+/g, ' ');
    expect(totalsText).toContain(formatBigIntInrPaise(gross.toString(10)));
    expect(totalsText).toContain(formatBigIntInrPaise(bonus.toString(10)));
    expect(totalsText).toContain(formatBigIntInrPaise((gross + bonus).toString(10)));
    // Precision discriminator: the same addition done in Number loses the unit digit, so the browser must
    // show the exact BigInt string and never the float-rounded one.
    const corruptedGross = String(Math.round(185000 + Number(HUGE_GROSS_PAISE)));
    expect(
      BigInt(corruptedGross) === gross,
      'this fixture must genuinely separate Number and BigInt results, or the assertion proves nothing'
    ).toBe(false);
    expect(totalsText).not.toContain(formatBigIntInrPaise(corruptedGross));
    expect(totalsText).toContain('₹9,00,71,99,25,49,259.93');
    // The ₹0 fee is asserted by the panel copy and must survive the live branch.
    expect(totalsText).toContain('No worker wallet');
  });

  test('B15E-03 a 503 from the real route keeps the panel fail-closed with no invented money', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await installShellSession(page, WORKER_PROFILE, { csrfTag: 'e2e-batch15' });
    let statusRequested = false;
    await page.route(`**${EARNINGS_ROUTE}*`, async (route: Route) => {
      statusRequested = true;
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ ok: false, code: 'DB_UNAVAILABLE', error: 'Store unavailable' }),
      });
    });
    await openWorkerEarningsStatus(page);

    await expect.poll(() => statusRequested, { timeout: 15_000 }).toBe(true);
    await expect(page.locator(SOURCE)).toHaveAttribute('data-live', 'false');
    await expect(page.locator(TOTALS)).toHaveCount(0);
  });

  test('B15E-04 the public support desk performs the CSRF handshake and posts to the advertised route', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const seen: Array<{ path: string; method: string; csrfHeader: string | null }> = [];
    await page.route(`**${CSRF_ROUTE}`, async (route: Route) => {
      seen.push({ path: new URL(route.request().url()).pathname, method: route.request().method(), csrfHeader: null });
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ csrfToken: 'b15e-csrf-token-value-0001' }),
        headers: { 'Set-Cookie': '__Host-ao_public_csrf=b15e-cookie-value; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=600' },
      });
    });
    await page.route(`**${SUPPORT_ROUTE}`, async (route: Route) => {
      seen.push({
        path: new URL(route.request().url()).pathname,
        method: route.request().method(),
        csrfHeader: route.request().headers()['x-csrf-token'] ?? null,
      });
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, referenceId: 'TCK-B15E-0001' }),
      });
    });

    await page.goto('/support', { waitUntil: 'domcontentloaded' });
    const form = page.locator('[data-testid="public-contact-support-panel"]');
    await expect(form, 'the support destination mounts the real intake panel').toBeVisible();
    await expect(page.locator('[data-testid="public-contact-unwired-note"]')).toHaveCount(0);

    await page.getByLabel('City / operating region').selectOption({ index: 1 });
    await page.getByLabel('Subject').fill('Multi-city banquet GST invoicing setup');
    await page
      .getByLabel(/Inquiry Details/i)
      .fill('Please confirm the Visakhapatnam corridor onboarding stage for banquet invoicing.');
    await page.getByRole('button', { name: 'Submit Support Ticket' }).click();

    await expect.poll(() => seen.length, { timeout: 15_000 }).toBeGreaterThan(1);
    expect(seen[0].path, 'the handshake must precede the POST').toBe(CSRF_ROUTE);
    expect(seen[1].path).toBe(SUPPORT_ROUTE);
    expect(seen[1].method).toBe('POST');
    expect(seen[1].csrfHeader, 'the advertised header must carry the bootstrapped token').toBe(
      'b15e-csrf-token-value-0001'
    );
    await expect(page.getByText('TCK-B15E-0001'), 'the server receipt id must be rendered').toBeVisible();
  });
});
