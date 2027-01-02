import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

async function openNavTab(page: Page, desktopLabel: string) {
  const mobileMenuBtn = page.getByRole('button', { name: /Open menu/i });
  if (await mobileMenuBtn.isVisible()) {
    await mobileMenuBtn.click();
    const mobileNav = page.getByTestId('mobile-nav');
    await expect(mobileNav).toBeVisible();
    await mobileNav.getByRole('button', { name: desktopLabel }).click();
  } else {
    await page.getByTestId('primary-nav').getByRole('button', { name: desktopLabel }).click();
  }
}

test.describe('AtithiOps V14.41.1 E2E & Accessibility Smoke', () => {
  test('initial load, EN/తె/हि toggle, and 0 critical axe violations', async ({ page }) => {
    await page.goto('/dev');
    await expect(page.getByRole('button', { name: 'AtithiOps' })).toBeVisible();

    const axeResults = await new AxeBuilder({ page }).analyze();
    const critical = axeResults.violations.filter((v) => v.impact === 'critical');
    expect(critical, JSON.stringify(critical, null, 2)).toEqual([]);

    // Switch EN -> తెలుగు -> हिन्दी -> EN using stable data-testid nav containers
    // and separately asserting localized aria-label on each switch
    const mobileMenuBtn = page.getByRole('button', { name: /Open menu/i });
    if (await mobileMenuBtn.isVisible()) {
      await mobileMenuBtn.click();
      const mobileNav = page.getByTestId('mobile-nav');
      await expect(mobileNav).toHaveAttribute('aria-label', 'Mobile navigation');

      await mobileNav.getByRole('button', { name: /Telugu/i }).click();
      await expect(mobileNav).toHaveAttribute('aria-label', 'మొబైల్ నావిగేషన్');
      await expect(mobileNav.getByRole('button', { name: 'వర్క్‌స్పేస్ హబ్' })).toBeVisible();

      await mobileNav.getByRole('button', { name: /Hindi/i }).click();
      await expect(mobileNav).toHaveAttribute('aria-label', 'मोबाइल नेविगेशन');
      await expect(mobileNav.getByRole('button', { name: 'वर्कस्पेस हब' })).toBeVisible();

      await mobileNav.getByRole('button', { name: /English/i }).click();
      await expect(mobileNav).toHaveAttribute('aria-label', 'Mobile navigation');
      await expect(mobileNav.getByRole('button', { name: 'Workspace Hub' })).toBeVisible();
    } else {
      const primaryNav = page.getByTestId('primary-nav');
      const langGroup = page.getByTestId('global-lang-toggle');
      await expect(primaryNav).toHaveAttribute('aria-label', 'Primary navigation');

      await langGroup.getByRole('button', { name: /Telugu/i }).click();
      await expect(primaryNav).toHaveAttribute('aria-label', 'ప్రధాన నావిగేషన్');
      await expect(primaryNav.getByRole('button', { name: 'వర్క్‌స్పేస్ హబ్' })).toBeVisible();

      await langGroup.getByRole('button', { name: /Hindi/i }).click();
      await expect(primaryNav).toHaveAttribute('aria-label', 'मुख्य नेविगेशन');
      await expect(primaryNav.getByRole('button', { name: 'वर्कस्पेस हब' })).toBeVisible();

      await langGroup.getByRole('button', { name: /English/i }).click();
      await expect(primaryNav).toHaveAttribute('aria-label', 'Primary navigation');
      await expect(primaryNav.getByRole('button', { name: 'Workspace Hub' })).toBeVisible();
    }
  });

  test('Product Shell lazy tab exposes login validation & Tenant ID field', async ({ page }) => {
    await page.goto('/dev');
    await openNavTab(page, 'Live App (/api/v1)');

    await expect(page.locator('#product-email')).toBeVisible();
    await expect(page.locator('#product-tenant-id')).toBeVisible();
    await expect(page.locator('#product-password')).toBeVisible();

    const passwordRequired = await page.locator('#product-password').evaluate((el) => (el as HTMLInputElement).required);
    expect(passwordRequired).toBe(true);

    const axeResults = await new AxeBuilder({ page }).analyze();
    const critical = axeResults.violations.filter((v) => v.impact === 'critical');
    expect(critical, JSON.stringify(critical, null, 2)).toEqual([]);
  });

  test('Workspace Hub lazy tab shows ACTIVATION BLOCKED and parses CSV onboarding roster', async ({ page }) => {
    await page.goto('/dev');
    await openNavTab(page, 'Workspace Hub');

    await page.getByRole('tab', { name: /City Readiness/i }).click();
    await expect(page.getByText('ACTIVATION BLOCKED').first()).toBeVisible();

    await page.getByRole('tab', { name: /CSV Import/i }).click();
    await expect(page.getByTestId('csv-onboarding-panel')).toBeVisible();
    await expect(page.getByText(/Preview & normalize locally/i)).toBeVisible();

    const pasteBox = page.locator('#agency-csv-paste');
    await pasteBox.fill(
      [
        'Worker Name,WhatsApp Number,Skill,Zone',
        'Ravi Kumar,+91 98765 43210,Captain,Vizag',
        'Suresh Reddy,9123456789,Steward,Hyderabad',
        'Bad Row,123,Runner,Vizag',
        'Dup Ravi,09876543210,Captain,Vizag',
      ].join('\n')
    );

    await expect(page.getByTestId('csv-total-count')).toHaveText('4');
    await expect(page.getByTestId('csv-valid-count')).toHaveText('2');
    await expect(page.getByTestId('csv-invalid-count')).toHaveText('2');
    await expect(page.getByTestId('csv-duplicate-count')).toHaveText('1');
    await expect(page.getByRole('button', { name: /Download Normalized CSV/i })).toBeEnabled();

    const axeResults = await new AxeBuilder({ page }).analyze();
    const critical = axeResults.violations.filter((v) => v.impact === 'critical');
    expect(critical, JSON.stringify(critical, null, 2)).toEqual([]);
  });

  test('Workspace Hub V14.49 panels (Muster, My Shift, KYC, DPDP) render cleanly with 0 critical axe violations per panel', async ({ page }) => {
    const assertZeroCriticalAxe = async (label: string) => {
      const axeResults = await new AxeBuilder({ page }).analyze();
      const critical = axeResults.violations.filter((v) => v.impact === 'critical');
      expect(critical, `${label}: ${JSON.stringify(critical, null, 2)}`).toEqual([]);
    };

    await page.goto('/dev');
    await openNavTab(page, 'Workspace Hub');

    // Buyer Supervisor Muster (B13) — unauthenticated preview shows honest empty state (zero fake shortfall rows)
    await page.getByTestId('tab-muster').click();
    await expect(page.getByTestId('buyer-muster-panel')).toBeVisible();
    await expect(page.getByText('No role assignments available for muster yet.').first()).toBeVisible();
    await assertZeroCriticalAxe('Buyer Muster');

    // Worker My Shift — demo shift BK-2601 disables live alert actions inside inline drawers when unauthenticated
    await page.getByTestId('tab-myshift').click();
    await expect(page.getByTestId('worker-my-shift-panel')).toBeVisible();
    await expect(page.getByTestId('myshift-demo-disabled-note')).toBeVisible();
    await page.getByTestId('myshift-toggle-late').click();
    await expect(page.getByTestId('myshift-late-15')).toBeDisabled();
    await expect(page.getByTestId('myshift-late-30')).toBeDisabled();
    await page.getByTestId('myshift-toggle-sos').click();
    await expect(page.getByTestId('myshift-sos-swap')).toBeDisabled();
    await assertZeroCriticalAxe('Worker My Shift');

    // Worker KYC (W-05) — full 12-digit Aadhaar is cleared immediately & triggers privacy alert
    await page.getByTestId('tab-kyc').click();
    await expect(page.getByTestId('worker-kyc-panel')).toBeVisible();
    await page.locator('#kyc-last4').fill('123456789012');
    await expect(page.locator('#kyc-last4')).toHaveValue('');
    await expect(page.getByTestId('kyc-privacy-alert')).toBeVisible();
    await assertZeroCriticalAxe('Worker KYC');

    // DPDP Rule 3 Consent (L1) — toggles default unchecked
    await page.getByTestId('tab-dpdp').click();
    await expect(page.getByTestId('dpdp-consent-panel')).toBeVisible();
    await expect(page.locator('#dpdp-toggle-whatsapp')).not.toBeChecked();
    await expect(page.locator('#dpdp-toggle-qr')).not.toBeChecked();
    await expect(page.locator('#dpdp-toggle-payout')).not.toBeChecked();
    await assertZeroCriticalAxe('DPDP Consent');

    // Governance DPDP Requests tab — honest scope note rendered visibly
    await page.getByTestId('tab-governance').click();
    await expect(page.getByTestId('governance-ops-panel')).toBeVisible();
    await expect(page.getByTestId('dpdp-workflow-scope-note')).toBeVisible();
    await assertZeroCriticalAxe('Governance DPDP');
  });

  test('All 132 Screens workbench shows 0 Missing, opens L2/O-01/E-08, and has 0 critical axe violations', async ({ page }) => {
    await page.goto('/dev');
    await openNavTab(page, 'Workspace Hub');

    await page.getByTestId('hub-tab-all-screens').click();
    await expect(page.getByTestId('screen-catalog-workbench')).toBeVisible();
    await expect(page.getByTestId('catalog-missing-count')).toHaveText('0 Missing');

    const searchInput = page.locator('#catalog-search');
    for (const id of ['L2', 'O-01', 'E-08']) {
      await searchInput.fill(id);
      await page.getByTestId(`catalog-screen-${id}`).click();
      await expect(page.getByTestId('catalog-selected-id')).toHaveText(id);
      await expect(page.getByTestId('catalog-preview-pane')).toContainText(
        'INTERACTIVE PREVIEW — Server persistence pending post-freeze'
      );
    }

    await searchInput.fill('');
    await page.getByTestId('catalog-state-switcher').selectOption('offline');
    await expect(page.getByTestId('catalog-preview-pane')).toContainText('offline');

    const axeResults = await new AxeBuilder({ page }).analyze();
    const critical = axeResults.violations.filter((v) => v.impact === 'critical');
    expect(critical, JSON.stringify(critical, null, 2)).toEqual([]);
  });

  test('desktop 1440x900 key tabs: 0 pageerrors, 0 severe console errors, 0 broken images, 0 dead primary buttons, 0 overflow', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });

    const pageErrors: string[] = [];
    const severeConsoleErrors: string[] = [];

    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() !== 'error') return;
      const text = msg.text();
      // Static `dist/` preview runs without a backend API server; ignore expected unauth /api/ fetch probe errors only.
      const locUrl = msg.location().url || '';
      if (locUrl.includes('/api/') || /status of (404|502|503)/i.test(text)) return;
      severeConsoleErrors.push(text);
    });

    await page.goto('/dev');
    await expect(page.getByTestId('primary-nav')).toBeVisible();

    const keyTabs: Array<{ label: string; expectHeadingOrSelector: () => Promise<void> }> = [
      {
        label: 'Executive',
        expectHeadingOrSelector: async () => {
          await expect(page.locator('main')).not.toBeEmpty();
        },
      },
      {
        label: 'Commercial',
        expectHeadingOrSelector: async () => {
          await expect(page.locator('main')).not.toBeEmpty();
        },
      },
      {
        label: 'Workspace Hub',
        expectHeadingOrSelector: async () => {
          await expect(page.getByRole('tablist', { name: /Enterprise Workspace Hub/i })).toBeVisible();
        },
      },
      {
        label: 'Live App (/api/v1)',
        expectHeadingOrSelector: async () => {
          await expect(page.locator('#product-email')).toBeVisible();
        },
      },
    ];

    for (const tab of keyTabs) {
      const navBtn = page.getByTestId('primary-nav').getByRole('button', { name: tab.label });
      await expect(navBtn, `Primary nav button "${tab.label}" visible`).toBeVisible();
      await navBtn.click();
      await tab.expectHeadingOrSelector();

      // Zero horizontal overflow at 1440x900
      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(
        overflow.scrollWidth,
        `${tab.label} horizontal overflow at 1440x900 (${overflow.scrollWidth} > ${overflow.innerWidth + 1})`
      ).toBeLessThanOrEqual(overflow.innerWidth + 1);

      // Zero broken images
      const brokenImages = await page.evaluate(() =>
        Array.from(document.querySelectorAll('img'))
          .filter((img) => {
            const style = window.getComputedStyle(img);
            return style.display !== 'none' && style.visibility !== 'hidden';
          })
          .filter((img) => !img.complete || img.naturalWidth === 0)
          .map((img) => img.getAttribute('src') || '<no-src>')
      );
      expect(brokenImages, `${tab.label} broken images`).toEqual([]);

      // Zero dead / unlabeled / zero-sized enabled primary buttons
      const deadButtons = await page.evaluate(() =>
        Array.from(document.querySelectorAll('[data-testid="primary-nav"] button, main button[type="submit"]'))
          .filter((btn) => {
            const el = btn as HTMLButtonElement;
            const style = window.getComputedStyle(el);
            return !el.disabled && style.display !== 'none' && style.visibility !== 'hidden';
          })
          .filter((btn) => {
            const rect = btn.getBoundingClientRect();
            const label = (btn.getAttribute('aria-label') || btn.textContent || '').trim();
            return rect.width === 0 || rect.height === 0 || label.length === 0;
          })
          .map((btn) => btn.outerHTML.slice(0, 80))
      );
      expect(deadButtons, `${tab.label} dead primary buttons`).toEqual([]);
    }

    expect(pageErrors, `Uncaught pageerrors: ${pageErrors.join(' | ')}`).toEqual([]);
    expect(severeConsoleErrors, `Severe console errors: ${severeConsoleErrors.join(' | ')}`).toEqual([]);
  });

  test('standalone / landing page and /admin sign-in render free of workbench chrome', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await expect(page.getByTestId('landing-hero-role-buyer')).toBeVisible();
    await expect(page.getByTestId('primary-nav')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Handover Pack/i })).toHaveCount(0);

    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth + 1);

    await page.getByRole('button', { name: /^Sign In$/i }).click();
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.locator('#product-email')).toBeVisible();
    await expect(page.getByTestId('primary-nav')).toHaveCount(0);

    await page.goto('/admin');
    await expect(page.locator('#product-email')).toHaveValue('admin@atithiops.demo');
    await expect(page.locator('#product-password')).toBeVisible();
    await expect(page.getByTestId('primary-nav')).toHaveCount(0);

    const demoDetails = page.locator('details', { hasText: /Demo accounts/i });
    await expect(demoDetails).toBeVisible();
    expect(await demoDetails.evaluate((el) => (el as HTMLDetailsElement).open)).toBe(false);
  });

  test('standalone /admin, /buyer, /agency, /worker routes have zero overflow and zero console errors at 1440x900', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    const severeConsoleErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        if (!/WebSocket|favicon|401|net::ERR_CONNECTION_REFUSED/i.test(text)) {
          severeConsoleErrors.push(text);
        }
      }
    });

    await page.route('**/api/v1/auth/session', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ authenticated: false, user: null, csrfToken: null }),
      })
    );

    await page.setViewportSize({ width: 1440, height: 900 });
    const roleRoutes: ReadonlyArray<{ path: string; email: string }> = [
      { path: '/admin', email: 'admin@atithiops.demo' },
      { path: '/buyer', email: 'buyer@grandpalace.demo' },
      { path: '/agency', email: 'agency@deccancrew.demo' },
      { path: '/worker', email: 'worker@deccancrew.demo' },
    ];

    for (const route of roleRoutes) {
      await page.goto(route.path);
      await expect(page.locator('#product-email')).toHaveValue(route.email);
      await expect(page.locator('#product-password')).toBeVisible();
      await expect(page.getByTestId('primary-nav')).toHaveCount(0);

      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(overflow.scrollWidth, `${route.path} desktop overflow`).toBeLessThanOrEqual(
        overflow.innerWidth + 1
      );
    }

    expect(pageErrors, `Uncaught pageerrors: ${pageErrors.join(' | ')}`).toEqual([]);
    expect(severeConsoleErrors, `Severe console errors: ${severeConsoleErrors.join(' | ')}`).toEqual([]);
  });

  test('behavioral regressions: authenticated Buyer Muster shows honest unavailable states and CommandPalette traps & restores focus', async ({
    page,
  }) => {
    let loggedIn = false;
    await page.route('**/api/v1/**', async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/v1/auth/login') {
        loggedIn = true;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            csrfToken: 'smoke-csrf-token-1',
            audience: 'product-v1',
            persistenceMode: 'memory',
            user: {
              sub: 'buyer-smoke-1',
              tenantId: 'tenant-smoke-a',
              role: 'BUYER',
              displayName: 'Grand Palace Buyer',
              propertyId: null,
            },
          }),
        });
        return;
      }
      if (url.pathname === '/api/v1/auth/session') {
        if (!loggedIn) {
          await route.fulfill({
            status: 401,
            contentType: 'application/json',
            body: JSON.stringify({ error: 'AUTH_REQUIRED' }),
          });
          return;
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            authenticated: true,
            authMethod: 'cookie',
            csrfToken: 'smoke-csrf-token-1',
            audience: 'product-v1',
            persistenceMode: 'memory',
            user: {
              sub: 'buyer-smoke-1',
              tenantId: 'tenant-smoke-a',
              role: 'BUYER',
              displayName: 'Grand Palace Buyer',
              propertyId: null,
            },
          }),
        });
        return;
      }
      if (url.pathname === '/api/v1/auth/logout') {
        loggedIn = false;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ loggedOut: true, persistenceMode: 'memory' }),
        });
        return;
      }
      if (url.pathname === '/api/v1/me') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            sub: 'buyer-smoke-1',
            tenantId: 'tenant-smoke-a',
            role: 'BUYER',
            displayName: 'Grand Palace Buyer',
            propertyId: null,
          }),
        });
        return;
      }
      if (url.pathname === '/api/v1/bookings') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            items: [],
            nextCursor: null,
            total: 0,
            availableWorkers: [],
            persistenceMode: 'memory',
          }),
        });
        return;
      }
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ ok: false, error: 'Live feed unavailable in static smoke preview' }),
      });
    });

    await page.goto('/buyer');
    await page.locator('#product-password').fill('smoke-pass-123');
    await page.getByRole('button', { name: /^Sign In$/i }).click();

    const musterPanel = page.getByTestId('buyer-muster-panel');
    await expect(musterPanel).toBeVisible();
    await expect(musterPanel).not.toContainText('2026-12-26 18:03 IST');
    await expect(musterPanel).not.toContainText('On Track');
    await expect(musterPanel).toContainText('○ Data unavailable');
    await expect(musterPanel).toContainText('— / —');
    await expect(musterPanel).toContainText('Unknown is not zero — awaiting verified attendance feed.');

    const trigger = page
      .locator('[data-testid="cmd-palette-trigger"]:visible, button[aria-label="Search commands"]:visible')
      .first();
    await trigger.focus();
    await trigger.click();

    const dialog = page.getByTestId('command-palette-dialog');
    await expect(dialog).toBeVisible();
    const searchInput = dialog.getByRole('combobox', { name: /Search commands/i });
    await expect(searchInput).toBeFocused();

    await page.keyboard.press('Tab');
    const focusInsideAfterTab = await page.evaluate(() => {
      const dlg = document.querySelector('[data-testid="command-palette-dialog"]');
      return Boolean(dlg && document.activeElement && dlg.contains(document.activeElement));
    });
    expect(focusInsideAfterTab).toBe(true);

    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });

  test('Wave V4-08A.1: cookie session survives reload, attaches X-CSRF-Token without Bearer, preserves draft on idle/CSRF re-auth, and revokes on logout', async ({
    page,
  }) => {
    let activeCookieSession: { csrfToken: string; loginCount: number } | null = null;
    let totalLogins = 0;
    let simulateIdleExpiryOnNextBookingPost = false;
    const observedAuthHeaders: Array<string | undefined> = [];
    const observedBookingPostCsrf: string[] = [];
    const observedLogoutCsrf: string[] = [];
    const createdBookings: Array<Record<string, unknown>> = [];

    const buyerUser = {
      sub: 'buyer-cookie-1',
      tenantId: 'tenant-cookie-a',
      role: 'BUYER',
      displayName: 'Ananya Rao',
      propertyId: null,
    };

    await page.route('**/api/v1/**', async (route) => {
      const req = route.request();
      const hdrs = req.headers();
      observedAuthHeaders.push(hdrs.authorization);
      const url = new URL(req.url());

      if (url.pathname === '/api/v1/auth/login' && req.method() === 'POST') {
        const nextCount = ++totalLogins;
        const csrfToken = `csrf-cookie-gen-${nextCount}`;
        activeCookieSession = { csrfToken, loginCount: nextCount };
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            csrfToken,
            expiresAt: new Date(Date.now() + 8 * 3600_000).toISOString(),
            idleExpiresAt: new Date(Date.now() + 1800_000).toISOString(),
            absoluteExpiresAt: new Date(Date.now() + 8 * 3600_000).toISOString(),
            audience: 'product-v1',
            persistenceMode: 'postgres',
            user: buyerUser,
          }),
        });
        return;
      }

      if (url.pathname === '/api/v1/auth/session' && req.method() === 'GET') {
        if (!activeCookieSession) {
          await route.fulfill({
            status: 401,
            contentType: 'application/json',
            body: JSON.stringify({ error: 'AUTH_REQUIRED' }),
          });
          return;
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            authenticated: true,
            authMethod: 'cookie',
            csrfToken: activeCookieSession.csrfToken,
            expiresAt: new Date(Date.now() + 8 * 3600_000).toISOString(),
            idleExpiresAt: new Date(Date.now() + 1800_000).toISOString(),
            absoluteExpiresAt: new Date(Date.now() + 8 * 3600_000).toISOString(),
            audience: 'product-v1',
            persistenceMode: 'postgres',
            user: buyerUser,
          }),
        });
        return;
      }

      if (url.pathname === '/api/v1/auth/logout' && req.method() === 'POST') {
        const sentCsrf = hdrs['x-csrf-token'] ?? '';
        observedLogoutCsrf.push(sentCsrf);
        if (!activeCookieSession || sentCsrf !== activeCookieSession.csrfToken) {
          await route.fulfill({
            status: 403,
            contentType: 'application/json',
            body: JSON.stringify({ error: 'CSRF_INVALID' }),
          });
          return;
        }
        activeCookieSession = null;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ loggedOut: true, persistenceMode: 'postgres' }),
        });
        return;
      }

      if (!activeCookieSession) {
        await route.fulfill({
          status: 401,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'UNAUTHORIZED' }),
        });
        return;
      }

      if (url.pathname === '/api/v1/me') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(buyerUser),
        });
        return;
      }

      if (url.pathname === '/api/v1/bookings' && req.method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            items: createdBookings,
            nextCursor: null,
            total: createdBookings.length,
            availableWorkers: [],
            persistenceMode: 'postgres',
          }),
        });
        return;
      }

      if (url.pathname === '/api/v1/bookings' && req.method() === 'POST') {
        const sentCsrf = hdrs['x-csrf-token'] ?? '';
        observedBookingPostCsrf.push(sentCsrf);
        if (simulateIdleExpiryOnNextBookingPost) {
          simulateIdleExpiryOnNextBookingPost = false;
          activeCookieSession = null;
          await route.fulfill({
            status: 401,
            contentType: 'application/json',
            body: JSON.stringify({ error: 'SESSION_IDLE_TIMEOUT' }),
          });
          return;
        }
        if (sentCsrf !== activeCookieSession.csrfToken) {
          await route.fulfill({
            status: 403,
            contentType: 'application/json',
            body: JSON.stringify({ error: 'CSRF_INVALID' }),
          });
          return;
        }
        const body = (req.postDataJSON() ?? {}) as Record<string, unknown>;
        const booking = {
          id: `bk-cookie-${createdBookings.length + 1}`,
          tenantId: buyerUser.tenantId,
          buyerUserId: buyerUser.sub,
          agencyTenantId: null,
          propertyId: 'prop-1',
          title: String(body.title ?? 'Booking'),
          roleCode: String(body.roleCode ?? 'BANQUET_SERVER'),
          headcount: Number(body.headcount ?? 6),
          startsAt: String(body.startsAt ?? new Date(Date.now() + 3600_000).toISOString()),
          endsAt: String(body.endsAt ?? new Date(Date.now() + 7200_000).toISOString()),
          status: 'OPEN',
          rowVersion: 1,
          createdAt: new Date().toISOString(),
        };
        createdBookings.unshift(booking);
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({ booking }),
        });
        return;
      }

      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ ok: false, error: 'Live feed unavailable in static smoke preview' }),
      });
    });

    await page.goto('/buyer');
    await page.locator('#product-password').fill('smoke-pass-123');
    await page.getByRole('button', { name: /^Sign In$/i }).click();
    await expect(page.getByTestId('buyer-muster-panel')).toBeVisible();

    // 1. Reload /buyer — session MUST restore via GET /api/v1/auth/session cookie bootstrap
    await page.reload();
    await expect(page.getByTestId('buyer-muster-panel')).toBeVisible();

    // 2. Verify zero Bearer/tokens in localStorage or sessionStorage
    const storageDump = await page.evaluate(() => ({
      ls: JSON.stringify({ ...localStorage }),
      ss: JSON.stringify({ ...sessionStorage }),
    }));
    expect(storageDump.ls).not.toMatch(/Bearer|csrf|smoke-pass|cookie-session/i);
    expect(storageDump.ss).not.toMatch(/Bearer|csrf|smoke-pass|cookie-session/i);

    const openNewBooking = async () => {
      const desktopBtn = page.getByRole('button', { name: 'New Booking' });
      if (await desktopBtn.first().isVisible().catch(() => false)) {
        await desktopBtn.first().click();
      } else {
        await page.getByRole('button', { name: /^More$/i }).first().click();
        await page.getByRole('button', { name: /New Booking/i }).last().click();
      }
      await expect(page.locator('#new-booking-title')).toBeVisible();
    };

    // 3. Submit a booking mutation -> verifies X-CSRF-Token is sent
    await openNewBooking();
    await page.locator('#new-booking-title').fill('Jubilee Terrace Cocktail Night');
    await page.getByRole('button', { name: /Create Booking/i }).click();
    await expect(page.getByText('Jubilee Terrace Cocktail Night').first()).toBeVisible();
    expect(observedBookingPostCsrf[0]).toBe('csrf-cookie-gen-1');

    // 4. Simulate 401 SESSION_IDLE_TIMEOUT during a mutation while an unsaved draft is typed
    simulateIdleExpiryOnNextBookingPost = true;
    await page.locator('#new-booking-title').fill('Unsaved Draft Preserved Across Idle');
    await page.getByRole('button', { name: /Create Booking/i }).click();
    await expect(page.getByTestId('reauth-session-banner')).toBeVisible();
    await expect(page.getByTestId('reauth-draft-preserved-note')).toBeVisible();
    await expect(page.locator('#product-password')).toBeVisible();

    // Re-authenticate -> rotated CSRF token issued & preserved draft bar available
    await page.locator('#product-password').fill('smoke-pass-123');
    await page.locator('form').getByRole('button', { name: /^Sign In$/i }).click();
    await expect(page.getByTestId('buyer-muster-panel')).toBeVisible();
    await openNewBooking();
    await page.getByRole('button', { name: /Create Booking/i }).click();
    await expect(page.getByText('Unsaved Draft Preserved Across Idle').first()).toBeVisible();
    expect(observedBookingPostCsrf[2]).toBe('csrf-cookie-gen-2');

    // 5. Logout revokes session with rotated X-CSRF-Token and stays signed out across reload
    await page.getByRole('button', { name: /Sign Out/i }).first().click();
    await expect(page.locator('#product-password')).toBeVisible();
    expect(observedLogoutCsrf).toEqual(['csrf-cookie-gen-2']);

    await page.reload();
    await expect(page.locator('#product-password')).toBeVisible();

    // 6. Assert zero Authorization: Bearer headers ever sent by React browser session
    expect(observedAuthHeaders.filter(Boolean)).toEqual([]);
  });

  test('Wave V4-08A.2: active sessions list marks Current device and revokes single or other sessions with X-CSRF-Token', async ({
    page,
  }) => {
    const observedAuthHeaders: Array<string | undefined> = [];
    const observedRevokeCsrf: string[] = [];
    const observedRevokeOthersCsrf: string[] = [];

    const buyerUser = {
      sub: 'buyer-sessions-1',
      tenantId: 'tenant-sessions-a',
      role: 'BUYER',
      displayName: 'Ananya Rao',
      propertyId: null,
    };

    const nowMs = Date.now();
    let sessions = [
      {
        sessionRef: 'sess_aaaa1111aaaa1111',
        userId: buyerUser.sub,
        displayName: buyerUser.displayName,
        role: 'BUYER',
        createdAt: new Date(nowMs - 600_000).toISOString(),
        lastSeenAt: new Date(nowMs - 5_000).toISOString(),
        idleExpiresAt: new Date(nowMs + 1_795_000).toISOString(),
        absoluteExpiresAt: new Date(nowMs + 28_200_000).toISOString(),
        isCurrent: true,
      },
      {
        sessionRef: 'sess_bbbb2222bbbb2222',
        userId: buyerUser.sub,
        displayName: buyerUser.displayName,
        role: 'BUYER',
        createdAt: new Date(nowMs - 1_800_000).toISOString(),
        lastSeenAt: new Date(nowMs - 300_000).toISOString(),
        idleExpiresAt: new Date(nowMs + 1_500_000).toISOString(),
        absoluteExpiresAt: new Date(nowMs + 27_000_000).toISOString(),
        isCurrent: false,
      },
      {
        sessionRef: 'sess_cccc3333cccc3333',
        userId: buyerUser.sub,
        displayName: buyerUser.displayName,
        role: 'BUYER',
        createdAt: new Date(nowMs - 3_600_000).toISOString(),
        lastSeenAt: new Date(nowMs - 900_000).toISOString(),
        idleExpiresAt: new Date(nowMs + 900_000).toISOString(),
        absoluteExpiresAt: new Date(nowMs + 25_200_000).toISOString(),
        isCurrent: false,
      },
    ];

    let signedIn = false;
    const csrfToken = 'csrf-v408a2-1';

    await page.route('**/api/v1/**', async (route) => {
      const req = route.request();
      const hdrs = req.headers();
      observedAuthHeaders.push(hdrs.authorization);
      const url = new URL(req.url());

      if (url.pathname === '/api/v1/auth/login' && req.method() === 'POST') {
        signedIn = true;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            csrfToken,
            expiresAt: new Date(nowMs + 8 * 3600_000).toISOString(),
            idleExpiresAt: new Date(nowMs + 1800_000).toISOString(),
            absoluteExpiresAt: new Date(nowMs + 8 * 3600_000).toISOString(),
            audience: 'product-v1',
            persistenceMode: 'postgres',
            user: buyerUser,
          }),
        });
        return;
      }

      if (url.pathname === '/api/v1/auth/session' && req.method() === 'GET') {
        if (!signedIn) {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ authenticated: false, user: null, csrfToken: null }),
          });
          return;
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            authenticated: true,
            authMethod: 'cookie',
            csrfToken,
            expiresAt: new Date(nowMs + 8 * 3600_000).toISOString(),
            idleExpiresAt: new Date(nowMs + 1800_000).toISOString(),
            absoluteExpiresAt: new Date(nowMs + 8 * 3600_000).toISOString(),
            audience: 'product-v1',
            persistenceMode: 'postgres',
            user: buyerUser,
          }),
        });
        return;
      }

      if (!signedIn) {
        await route.fulfill({
          status: 401,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'UNAUTHORIZED' }),
        });
        return;
      }

      if (url.pathname === '/api/v1/me') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(buyerUser),
        });
        return;
      }

      if (url.pathname === '/api/v1/bookings' && req.method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            items: [],
            nextCursor: null,
            total: 0,
            availableWorkers: [],
            persistenceMode: 'postgres',
          }),
        });
        return;
      }

      if (url.pathname === '/api/v1/auth/sessions' && req.method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            scope: 'self',
            sessions,
            persistenceMode: 'postgres',
          }),
        });
        return;
      }

      const revokeMatch = url.pathname.match(/^\/api\/v1\/auth\/sessions\/(sess_[0-9a-f]{16})\/revoke$/);
      if (revokeMatch && req.method() === 'POST') {
        const sentCsrf = hdrs['x-csrf-token'] ?? '';
        observedRevokeCsrf.push(sentCsrf);
        if (sentCsrf !== csrfToken) {
          await route.fulfill({
            status: 403,
            contentType: 'application/json',
            body: JSON.stringify({ error: 'CSRF_INVALID' }),
          });
          return;
        }
        const targetRef = revokeMatch[1];
        sessions = sessions.filter((s) => s.sessionRef !== targetRef);
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            revoked: true,
            currentSessionRevoked: targetRef === 'sess_aaaa1111aaaa1111',
            sessionRef: targetRef,
            persistenceMode: 'postgres',
          }),
        });
        return;
      }

      if (url.pathname === '/api/v1/auth/sessions/revoke-others' && req.method() === 'POST') {
        const sentCsrf = hdrs['x-csrf-token'] ?? '';
        observedRevokeOthersCsrf.push(sentCsrf);
        if (sentCsrf !== csrfToken) {
          await route.fulfill({
            status: 403,
            contentType: 'application/json',
            body: JSON.stringify({ error: 'CSRF_INVALID' }),
          });
          return;
        }
        const prevCount = sessions.length;
        sessions = sessions.filter((s) => s.isCurrent);
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            revokedCount: prevCount - sessions.length,
            persistenceMode: 'postgres',
          }),
        });
        return;
      }

      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ ok: false, error: 'Live feed unavailable in static smoke preview' }),
      });
    });

    await page.goto('/buyer');
    await page.locator('#product-password').fill('smoke-pass-123');
    await page.locator('form').getByRole('button', { name: /^Sign In$/i }).click();
    await expect(page.getByTestId('buyer-muster-panel')).toBeVisible();

    // Open Active Sessions drawer via responsive trigger
    const trigger = page
      .locator('[data-testid="active-sessions-trigger"]:visible, [data-testid="mobile-active-sessions-trigger"]:visible')
      .first();
    await trigger.click();
    const drawer = page.getByTestId('active-sessions-drawer');
    await expect(drawer).toBeVisible();
    await expect(drawer.getByTestId('active-sessions-panel')).toBeVisible();

    // Current device marker + all 3 masked session rows rendered
    const currentRow = drawer.getByTestId('session-row-sess_aaaa1111aaaa1111');
    await expect(currentRow).toBeVisible();
    await expect(currentRow).toContainText('Current device');
    await expect(drawer.getByTestId('session-row-sess_bbbb2222bbbb2222')).toBeVisible();
    await expect(drawer.getByTestId('session-row-sess_cccc3333cccc3333')).toBeVisible();

    // Selectively revoke sess_bbbb2222bbbb2222 using inline confirmation + X-CSRF-Token
    await drawer.getByTestId('revoke-session-sess_bbbb2222bbbb2222').click();
    await drawer.getByTestId('confirm-revoke-sess_bbbb2222bbbb2222').click();
    await expect(drawer.getByTestId('session-row-sess_bbbb2222bbbb2222')).toHaveCount(0);
    await expect(drawer.getByTestId('active-sessions-status')).toContainText('sess_bbbb2222bbbb2222');
    expect(observedRevokeCsrf).toEqual([csrfToken]);

    // Sign out all other sessions (removes sess_cccc3333cccc3333, preserves sess_aaaa1111aaaa1111)
    await drawer.getByTestId('revoke-other-sessions-btn').click();
    await drawer.getByTestId('confirm-revoke-others-btn').click();
    await expect(drawer.getByTestId('session-row-sess_cccc3333cccc3333')).toHaveCount(0);
    await expect(drawer.getByTestId('session-row-sess_aaaa1111aaaa1111')).toBeVisible();
    await expect(drawer.getByTestId('active-sessions-status')).toContainText('Signed out 1 other active session');
    expect(observedRevokeOthersCsrf).toEqual([csrfToken]);

    // Zero Bearer tokens leaked
    expect(observedAuthHeaders.filter(Boolean)).toEqual([]);
  });

  test('Wave V4-08C.6: public / hides /dev and /admin links, shows role-specific entry paths, and keeps /dev directly reachable', async ({
    page,
  }) => {
    for (const vp of [
      { width: 1440, height: 900 },
      { width: 375, height: 812 },
    ]) {
      await page.setViewportSize(vp);
      await page.goto('/');

      await expect(page.getByText(/Engineering Workbench/i)).toHaveCount(0);
      await expect(page.locator('a[href="/dev"]')).toHaveCount(0);
      await expect(page.locator('a[href="/admin"], a[href="/hq"]')).toHaveCount(0);

      await expect(page.getByTestId('landing-hero-role-buyer')).toHaveAttribute('href', '/buyer');
      await expect(page.getByTestId('landing-hero-role-agency')).toHaveAttribute('href', '/agency');
      await expect(page.getByTestId('landing-hero-role-worker')).toHaveAttribute('href', '/worker');
      await expect(page.getByTestId('landing-role-buyer')).toHaveAttribute('href', '/buyer');
      await expect(page.getByTestId('landing-role-agency')).toHaveAttribute('href', '/agency');
      await expect(page.getByTestId('landing-role-worker')).toHaveAttribute('href', '/worker');
      await expect(page.getByTestId('landing-honesty-strip')).toBeVisible();
      await expect(page.getByTestId('landing-honesty-strip')).toContainText(
        /₹0 worker fee forever · No worker wallet · Direct bank DBT/i
      );

      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(overflow.scrollWidth, `/ overflow at ${vp.width}x${vp.height}`).toBeLessThanOrEqual(
        overflow.innerWidth + 1
      );
    }

    // Internal engineering workbench remains directly reachable by URL
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/dev');
    await expect(page.getByTestId('primary-nav')).toBeVisible();
  });

  test('Wave V4-08C.5: WORKER 375x812 PWA shows honest no-assignment states, Escape-closable drawers, zero-fee DBT, and hides /dev from non-ADMIN', async ({
    page,
  }) => {
    const workerUser = {
      sub: 'worker-v408c5-1',
      tenantId: 'tenant-demo-a',
      role: 'WORKER',
      displayName: 'Ravi Kumar',
      propertyId: null,
    };
    await page.route('**/api/v1/auth/session', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          authenticated: true,
          authMethod: 'cookie',
          csrfToken: 'csrf-worker-c5',
          expiresAt: new Date(Date.now() + 8 * 3600_000).toISOString(),
          idleExpiresAt: new Date(Date.now() + 1800_000).toISOString(),
          absoluteExpiresAt: new Date(Date.now() + 8 * 3600_000).toISOString(),
          audience: 'product-v1',
          persistenceMode: 'postgres',
          user: workerUser,
        }),
      })
    );
    await page.route('**/api/v1/bookings*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: [],
          nextCursor: null,
          total: 0,
          limit: 20,
          offset: 0,
          persistenceMode: 'postgres',
        }),
      })
    );
    await page.route('**/api/v1/notifications*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [], unreadCount: 0 }),
      })
    );

    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/worker');

    await expect(page.getByTestId('worker-my-shift-panel')).toBeVisible();
    await expect(page.getByTestId('myshift-no-assignment-qr')).toContainText(
      'No active shift assigned yet — contact your agency lead'
    );
    await expect(page.getByTestId('myshift-sync-status')).not.toContainText(/^Synced$/i);
    await expect(page.getByText(/Engineering Workbench/i)).toHaveCount(0);
    await expect(page.getByTestId('admin-engineering-workbench-link')).toHaveCount(0);

    // >=44px touch targets & Escape-closable Running Late / SOS drawers
    const lateBtn = page.getByTestId('myshift-toggle-late');
    const sosBtn = page.getByTestId('myshift-toggle-sos');
    const lateBox = await lateBtn.boundingBox();
    const sosBox = await sosBtn.boundingBox();
    expect(lateBox?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect(sosBox?.height ?? 0).toBeGreaterThanOrEqual(44);

    await lateBtn.click();
    await expect(page.getByTestId('myshift-late-close')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('myshift-late-close')).toHaveCount(0);

    // Zero horizontal overflow on 375x812
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth + 1);

    // Scan QR tab shows honest no-assignment state (no raw bookings fallback)
    await page.getByRole('button', { name: /Scan QR/i }).first().click();
    await expect(page.getByTestId('worker-scan-no-assignment')).toContainText(
      'No active shift assigned yet — contact your agency lead'
    );

    // Earnings tab reinforces exact zero-fee DBT guarantee
    await page.getByRole('button', { name: /Earnings/i }).first().click();
    await expect(page.getByTestId('worker-earnings-zero-fee-banner')).toContainText(
      '₹0 worker fee forever · No worker wallet · Direct bank DBT'
    );

    // Logged-out /buyer login screen must also hide /dev link
    await page.route('**/api/v1/auth/session', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ authenticated: false, user: null, csrfToken: null }),
      })
    );
    await page.goto('/buyer');
    await expect(page.getByText(/Engineering Workbench/i)).toHaveCount(0);
  });

  test('Wave V4-08C.3a: BUYER event context bar, manifest quick jumps, honest muster, and owner/B2B-restricted CommercialOpsPanel', async ({
    page,
  }) => {
    const buyerUser = {
      sub: 'buyer-v408c3a-1',
      tenantId: 'tenant-demo-a',
      role: 'BUYER',
      displayName: 'Ananya Rao',
      propertyId: 'prop-grand-palace',
    };
    const requestedUrls: string[] = [];
    await page.route('**/api/v1/**', (route) => {
      const url = new URL(route.request().url());
      requestedUrls.push(url.pathname);
      if (url.pathname === '/api/v1/auth/session') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            authenticated: true,
            authMethod: 'cookie',
            csrfToken: 'csrf-buyer-c3a',
            expiresAt: new Date(Date.now() + 8 * 3600_000).toISOString(),
            idleExpiresAt: new Date(Date.now() + 1800_000).toISOString(),
            absoluteExpiresAt: new Date(Date.now() + 8 * 3600_000).toISOString(),
            audience: 'product-v1',
            persistenceMode: 'postgres',
            user: buyerUser,
          }),
        });
      }
      if (url.pathname === '/api/v1/bookings') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            items: [],
            total: 0,
            limit: 20,
            offset: 0,
            persistenceMode: 'postgres',
          }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [], nextCursor: null }),
      });
    });

    for (const vp of [
      { width: 1440, height: 900 },
      { width: 375, height: 812 },
    ]) {
      await page.setViewportSize(vp);
      await page.goto('/buyer');
      const bar = page.getByTestId('buyer-event-context-bar');
      await expect(bar).toBeVisible();
      await expect(page.getByTestId('buyer-event-context-empty')).toContainText('Select an event');
      for (const tabId of ['detail', 'ot-corrections', 'invoices-gst', 'disputes']) {
        const btn = page.getByTestId(`buyer-ctx-jump-${tabId}`);
        await expect(btn).toBeVisible();
        const box = await btn.boundingBox();
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      }
      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(overflow.scrollWidth, `/buyer overflow at ${vp.width}x${vp.height}`).toBeLessThanOrEqual(
        overflow.innerWidth + 1
      );
    }

    // Jump to Invoices & GST -> ad-slots & referrals tabs must NOT exist or be fetched on BUYER
    await page.getByTestId('buyer-ctx-jump-invoices-gst').click();
    await expect(page.getByTestId('commercial-ops-panel')).toBeVisible();
    await expect(page.getByRole('tab', { name: /Approved Ad Slots/i })).toHaveCount(0);
    await expect(page.getByRole('tab', { name: /Referral Attribution/i })).toHaveCount(0);
    expect(requestedUrls.some((u) => u.includes('ad-slots') || u.includes('referrals'))).toBe(false);
  });
});

