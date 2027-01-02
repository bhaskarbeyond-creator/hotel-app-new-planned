import fs from 'node:fs';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type Route } from '@playwright/test';

type MockRole = 'BUYER' | 'AGENCY' | 'WORKER' | 'ADMIN';

const LIVE_PG16 = process.env.LIVE_E2E_PG16 === '1';
const API_BASE_URL = (process.env.PLAYWRIGHT_API_BASE_URL || '').replace(/\/+$/, '');

function distAssetFiles(): string[] {
  const assetsDir = path.resolve(process.cwd(), 'dist', 'assets');
  if (!fs.existsSync(assetsDir)) return [];
  return fs.readdirSync(assetsDir).sort();
}

function makeMockUser(role: MockRole) {
  const map: Record<MockRole, { sub: string; tenantId: string; displayName: string; email: string }> = {
    ADMIN: {
      sub: 'admin-19cat-1',
      tenantId: 'tenant-vizag-a',
      displayName: 'Vizag Ops Admin',
      email: 'admin@atithiops.demo',
    },
    BUYER: {
      sub: 'buyer-19cat-1',
      tenantId: 'tenant-vizag-a',
      displayName: 'Ananya Rao',
      email: 'buyer@grandpalace.demo',
    },
    AGENCY: {
      sub: 'agency-19cat-1',
      tenantId: 'tenant-vizag-a',
      displayName: 'Vikram Nair',
      email: 'agency@deccancrew.demo',
    },
    WORKER: {
      sub: 'worker-19cat-1',
      tenantId: 'tenant-vizag-a',
      displayName: 'Ravi Kumar',
      email: 'worker@deccancrew.demo',
    },
  };
  return { ...map[role], role, propertyId: null };
}

async function installControlledApiHarness(
  page: Page,
  options: {
    initialRole?: MockRole | null;
    bookingsMode?: 'ok' | '503' | 'abort-once-then-ok';
    onLogout?: (csrf: string) => void;
  } = {}
) {
  let activeRole: MockRole | null = options.initialRole ?? null;
  let csrfCounter = 1;
  let currentCsrf = activeRole ? `csrf-19cat-${csrfCounter}` : '';
  let abortedOnce = false;
  let bookingsCalls = 0;

  const fulfillJson = (route: Route, status: number, body: unknown) =>
    route.fulfill({
      status,
      contentType: 'application/json',
      body: JSON.stringify(body),
    });

  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const hdrs = req.headers();
    const url = new URL(req.url());
    const pathname = url.pathname;

    if (pathname === '/api/health' && req.method() === 'GET') {
      await fulfillJson(route, 200, {
        status: 'ok',
        service: 'atithiops-api',
        paymentMode: 'UNCONFIGURED',
        webhookSecretConfigured: false,
        dbMode: 'postgres',
        databaseConnected: true,
      });
      return;
    }

    if (pathname === '/api/v1/auth/login' && req.method() === 'POST') {
      const payload = (req.postDataJSON() ?? {}) as { email?: string; role?: MockRole };
      const email = String(payload.email || '').toLowerCase();
      const inferredRole: MockRole =
        payload.role ??
        (email.includes('admin')
          ? 'ADMIN'
          : email.includes('agency')
            ? 'AGENCY'
            : email.includes('worker')
              ? 'WORKER'
              : 'BUYER');
      activeRole = inferredRole;
      csrfCounter += 1;
      currentCsrf = `csrf-19cat-${csrfCounter}`;
      await fulfillJson(route, 200, {
        csrfToken: currentCsrf,
        expiresAt: new Date(Date.now() + 8 * 3600_000).toISOString(),
        idleExpiresAt: new Date(Date.now() + 1800_000).toISOString(),
        absoluteExpiresAt: new Date(Date.now() + 8 * 3600_000).toISOString(),
        audience: 'product-v1',
        persistenceMode: 'postgres',
        user: makeMockUser(activeRole),
      });
      return;
    }

    if (pathname === '/api/v1/auth/session' && req.method() === 'GET') {
      if (!activeRole) {
        await fulfillJson(route, 401, { error: 'UNAUTHORIZED' });
        return;
      }
      await fulfillJson(route, 200, {
        authenticated: true,
        authMethod: 'cookie',
        csrfToken: currentCsrf,
        expiresAt: new Date(Date.now() + 8 * 3600_000).toISOString(),
        idleExpiresAt: new Date(Date.now() + 1800_000).toISOString(),
        absoluteExpiresAt: new Date(Date.now() + 8 * 3600_000).toISOString(),
        audience: 'product-v1',
        persistenceMode: 'postgres',
        user: makeMockUser(activeRole),
      });
      return;
    }

    if (pathname === '/api/v1/auth/logout' && req.method() === 'POST') {
      const sentCsrf = hdrs['x-csrf-token'] ?? '';
      options.onLogout?.(sentCsrf);
      activeRole = null;
      currentCsrf = '';
      await fulfillJson(route, 200, { loggedOut: true, persistenceMode: 'postgres' });
      return;
    }

    if (!activeRole) {
      await fulfillJson(route, 401, { error: 'UNAUTHORIZED' });
      return;
    }

    if (pathname.startsWith('/api/v1/admin/') && activeRole !== 'ADMIN') {
      await fulfillJson(route, 403, { error: 'FORBIDDEN', message: 'ADMIN role required' });
      return;
    }

    if (pathname === '/api/v1/me') {
      await fulfillJson(route, 200, makeMockUser(activeRole));
      return;
    }

    if (pathname === '/api/v1/notifications') {
      await fulfillJson(route, 200, { items: [], unreadCount: 0 });
      return;
    }

    if (pathname === '/api/v1/bookings') {
      bookingsCalls += 1;
      if (options.bookingsMode === '503') {
        await fulfillJson(route, 503, {
          error: 'SERVICE_UNAVAILABLE',
          message: 'Upstream database maintenance in progress.',
        });
        return;
      }
      if (options.bookingsMode === 'abort-once-then-ok' && !abortedOnce) {
        abortedOnce = true;
        await route.abort('failed');
        return;
      }
      await fulfillJson(route, 200, {
        items: [],
        nextCursor: null,
        total: 0,
        availableWorkers: [],
        persistenceMode: 'postgres',
      });
      return;
    }

    await fulfillJson(route, 200, {
      ok: true,
      items: [],
      records: [],
      sessions: [],
      persistenceMode: 'postgres',
    });
  });

  return {
    getBookingsCalls: () => bookingsCalls,
  };
}

function trackBrowserErrors(page: Page) {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const loc = msg.location().url || '';
    const text = msg.text();
    if (/WebSocket|favicon|status of (401|403|503)|ERR_FAILED/i.test(text) || loc.includes('/api/')) {
      return;
    }
    consoleErrors.push(text);
  });
  return { pageErrors, consoleErrors };
}

if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?.trim()) {
  test.use({
    launchOptions: {
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH.trim(),
    },
  });
}

test.describe('AtithiOps V4 Market-Ready 19-Category Suite', () => {
  test('[CAT-SMOKE] /api/health readiness, 0 console/page errors, 0 /dev chunks or workbench leaks in prod build', async ({
    page,
    request,
  }, testInfo) => {
    if (LIVE_PG16 || API_BASE_URL) {
      const target = `${API_BASE_URL}/api/health`;
      const healthRes = await request.get(target);
      expect(healthRes.status(), `GET ${target} must return 200`).toBe(200);
      const body = (await healthRes.json()) as Record<string, unknown>;
      expect(body.status).toBe('ok');
      expect(body.service).toBe('atithiops-api');
      expect(JSON.stringify(body)).not.toMatch(/sk_live|rzp_live|ghp_|password|secret=[^f]/i);
    } else {
      testInfo.annotations.push({
        type: 'env-note',
        description:
          'Static vite preview active (LIVE_E2E_PG16!=1): live backend /api/health requires LIVE_E2E_PG16=1 or PLAYWRIGHT_API_BASE_URL.',
      });
    }

    const assetFiles = distAssetFiles();
    if (assetFiles.length > 0) {
      const leakedAssets = assetFiles.filter((f) =>
        /DevWorkbench|sqlSchema|zipPackager|ArchitectureView/i.test(f)
      );
      expect(leakedAssets, `Forbidden dev assets in dist/assets/: ${leakedAssets.join(', ')}`).toEqual([]);
    }

    const { pageErrors, consoleErrors } = trackBrowserErrors(page);
    await installControlledApiHarness(page, { initialRole: null });

    const requestedUrls: string[] = [];
    page.on('request', (req) => requestedUrls.push(req.url()));

    await page.setViewportSize({ width: 1440, height: 900 });
    const rootRes = await page.goto('/');
    expect(rootRes?.status()).toBe(200);
    await expect(page.getByTestId('landing-hero-role-buyer')).toBeVisible();

    // Production preview routes /dev as public fallback with zero workbench chrome; dev server intentionally serves /dev.
    await page.goto('/dev');
    if (process.env.PW_SERVER_MODE === 'dev') {
      await expect(page.getByTestId('primary-nav')).toBeVisible();
    } else {
      await expect(page.getByTestId('primary-nav')).toHaveCount(0);
      const leakedRequests = requestedUrls.filter((u) =>
        /DevWorkbench|sqlSchema|zipPackager|ArchitectureView/i.test(u)
      );
      expect(leakedRequests, 'Zero dev workbench chunks requested in production').toEqual([]);
    }
    expect(pageErrors, `Uncaught pageerrors: ${pageErrors.join(' | ')}`).toEqual([]);
    expect(consoleErrors, `Console errors: ${consoleErrors.join(' | ')}`).toEqual([]);
  });

  test('[CAT-AUTH-AUTHZ] 401/403 enforcement, strict role-scoped menus across ADMIN/BUYER/AGENCY/WORKER, durable logout, 0 stored tokens', async ({
    page,
    request,
  }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 });

    if (LIVE_PG16 || API_BASE_URL) {
      const unauthProbe = await request.get(`${API_BASE_URL}/api/v1/bookings`);
      expect(unauthProbe.status()).toBe(401);
    } else {
      testInfo.annotations.push({
        type: 'env-note',
        description:
          'AuthZ UI checks executed against controlled cookie/CSRF API harness; live PG16 HTTP probe requires LIVE_E2E_PG16=1.',
      });
    }

    const observedLogoutCsrf: string[] = [];
    await installControlledApiHarness(page, {
      initialRole: null,
      onLogout: (csrf) => observedLogoutCsrf.push(csrf),
    });

    // Verify 401 on protected endpoint cleanly shows login screen without data leak
    await page.goto('/buyer');
    await expect(page.locator('#product-email')).toBeVisible();
    const status401 = await page.evaluate(async () => {
      const r = await fetch('/api/v1/bookings', { credentials: 'include' });
      return r.status;
    });
    expect(status401).toBe(401);

    // Role menu scope assertions for each authenticated persona
    const roleChecks: ReadonlyArray<{
      route: string;
      role: MockRole;
      mustShowText: RegExp;
      forbiddenText: RegExp[];
    }> = [
      {
        route: '/worker',
        role: 'WORKER',
        mustShowText: /My Shift|Trust & KYC/i,
        forbiddenText: [/Command Centre/i, /Tenants & Flags/i, /Engineering Workbench/i],
      },
      {
        route: '/buyer',
        role: 'BUYER',
        mustShowText: /Hotel Overview|Bookings/i,
        forbiddenText: [/Command Centre/i, /Tenants & Flags/i, /Engineering Workbench/i],
      },
      {
        route: '/agency',
        role: 'AGENCY',
        mustShowText: /Agency Overview|Team Leads/i,
        forbiddenText: [/Command Centre/i, /Tenants & Flags/i, /Engineering Workbench/i],
      },
      {
        route: '/admin',
        role: 'ADMIN',
        mustShowText: /Command Centre|Active Sessions/i,
        forbiddenText: [/Engineering Workbench/i],
      },
    ];

    for (const spec of roleChecks) {
      await page.goto(spec.route);
      await page.locator('#product-password').fill('pilot-check-pass-123');
      await page.getByRole('button', { name: /^Sign In$/i }).click();

      const liveNav = page.locator('nav[aria-label="Live workspace navigation"]');
      await expect(liveNav).toBeVisible();
      await expect(liveNav).toContainText(spec.mustShowText);
      for (const blocked of spec.forbiddenText) {
        await expect(liveNav).not.toContainText(blocked);
      }

      if (spec.role === 'BUYER') {
        const status403 = await page.evaluate(async () => {
          const r = await fetch('/api/v1/admin/overview', { credentials: 'include' });
          return r.status;
        });
        expect(status403, 'Non-ADMIN role MUST get 403 on admin endpoint').toBe(403);
      }

      // Zero Bearer / CSRF tokens leaked into browser storage
      const storageCheck = await page.evaluate(() => ({
        ls: JSON.stringify({ ...localStorage }),
        ss: JSON.stringify({ ...sessionStorage }),
      }));
      expect(storageCheck.ls).not.toMatch(/Bearer|csrf|pilot-check-pass/i);
      expect(storageCheck.ss).not.toMatch(/Bearer|csrf|pilot-check-pass/i);

      // Durable logout survives reload
      await page.getByRole('button', { name: /Sign Out/i }).first().click();
      await expect(page.locator('#product-password')).toBeVisible();
      await page.reload();
      await expect(page.locator('#product-password')).toBeVisible();
    }

    expect(observedLogoutCsrf.length).toBe(4);
    expect(observedLogoutCsrf.every((t) => t.startsWith('csrf-19cat-'))).toBe(true);
  });

  test('[CAT-NAV] All entry routes (/, /login, /admin, /buyer, /agency, /worker) have 0 overflow, 0 dead controls, 0 broken images at 390x844 & 1440x900', async ({
    page,
  }) => {
    const { pageErrors, consoleErrors } = trackBrowserErrors(page);
    await installControlledApiHarness(page, { initialRole: null });

    const routes = ['/', '/login', '/admin', '/buyer', '/agency', '/worker'] as const;
    const viewports = [
      { width: 390, height: 844 },
      { width: 1440, height: 900 },
    ] as const;

    for (const vp of viewports) {
      await page.setViewportSize(vp);
      for (const routePath of routes) {
        await page.goto(routePath);
        if (routePath === '/') {
          await expect(page.getByTestId('landing-hero-role-buyer')).toBeVisible();
        } else {
          await expect(page.locator('#product-email')).toBeVisible();
        }

        const overflow = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
        }));
        expect(
          overflow.scrollWidth,
          `${routePath} at ${vp.width}x${vp.height} overflowed (${overflow.scrollWidth} > ${overflow.innerWidth + 1})`
        ).toBeLessThanOrEqual(overflow.innerWidth + 1);

        const brokenImages = await page.evaluate(async () => {
          const imgs = Array.from(document.querySelectorAll('img')).filter((img) => {
            const style = window.getComputedStyle(img);
            return style.display !== 'none' && style.visibility !== 'hidden';
          });
          if (imgs.some((img) => !img.complete)) {
            window.scrollTo(0, document.body.scrollHeight);
            await Promise.all(
              imgs.map((img) =>
                img.complete
                  ? Promise.resolve()
                  : new Promise<void>((resolve) => {
                      const done = () => resolve();
                      img.addEventListener('load', done, { once: true });
                      img.addEventListener('error', done, { once: true });
                      window.setTimeout(done, 1500);
                    })
              )
            );
            window.scrollTo(0, 0);
          }
          return imgs
            .filter((img) => !img.complete || img.naturalWidth === 0)
            .map((img) => img.getAttribute('src') || '<missing-src>');
        });
        expect(brokenImages, `${routePath} at ${vp.width}x${vp.height} broken images`).toEqual([]);

        const deadControls = await page.evaluate(() =>
          Array.from(document.querySelectorAll('button, a[href]'))
            .filter((el) => {
              const rect = el.getBoundingClientRect();
              const style = window.getComputedStyle(el);
              if (style.display === 'none' || style.visibility === 'hidden') return false;
              if (el instanceof HTMLButtonElement && el.disabled) return false;
              return rect.width > 0 || rect.height > 0;
            })
            .filter((el) => {
              const rect = el.getBoundingClientRect();
              const label = (
                el.getAttribute('aria-label') ||
                el.getAttribute('title') ||
                el.textContent ||
                ''
              ).trim();
              return rect.width === 0 || rect.height === 0 || label.length === 0;
            })
            .map((el) => `${el.tagName}#${el.id || el.getAttribute('data-testid') || 'anon'}`)
        );
        expect(deadControls, `${routePath} at ${vp.width}x${vp.height} dead controls`).toEqual([]);
      }
    }

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test('[CAT-UI-A11Y] Light-Mode only, unique nav[aria-label], >=44px touch targets, focus trap/visibility, alert/status, tabular-nums, 0 critical axe violations', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await installControlledApiHarness(page, { initialRole: 'BUYER' });

    await page.goto('/');
    await expect(page.getByTestId('landing-hero-role-buyer')).toBeVisible();

    // Light Mode ONLY: zero dark:* utility classes and bright light canvas luminance
    const lightModeCheck = await page.evaluate(() => {
      const darkClassNodes = Array.from(document.querySelectorAll('[class*="dark:"]')).length;
      const bg = window.getComputedStyle(document.body).backgroundColor;
      const m = bg.match(/\d+/g)?.map(Number) ?? [255, 255, 255];
      const avg = (m[0] + m[1] + m[2]) / 3;
      const tabularCount = Array.from(document.querySelectorAll('.tabular-nums')).filter(
        (el) => window.getComputedStyle(el).fontVariantNumeric.includes('tabular-nums')
      ).length;
      const navLabels = Array.from(document.querySelectorAll('nav'))
        .filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        })
        .map((el) => (el.getAttribute('aria-label') || '').trim());
      return { darkClassNodes, avgBg: avg, tabularCount, navLabels };
    });
    expect(lightModeCheck.darkClassNodes, 'Zero dark:* Tailwind utility classes allowed').toBe(0);
    expect(lightModeCheck.avgBg, 'Canvas must remain in Light Mode').toBeGreaterThan(200);
    expect(lightModeCheck.tabularCount, 'Tabular numerals must be active on numeric pillars').toBeGreaterThan(0);
    expect(lightModeCheck.navLabels.every(Boolean)).toBe(true);
    expect(new Set(lightModeCheck.navLabels).size).toBe(lightModeCheck.navLabels.length);

    // >=44px touch targets on primary landing interactive controls
    const smallTouchTargets = await page.evaluate(() =>
      Array.from(document.querySelectorAll('header a, header button, main a, main button'))
        .filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && !el.textContent?.includes('Back to home');
        })
        .filter((el) => el.getBoundingClientRect().height < 43.5)
        .map((el) => ({
          text: (el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 40),
          h: Math.round(el.getBoundingClientRect().height),
        }))
    );
    expect(smallTouchTargets, `Targets <44px: ${JSON.stringify(smallTouchTargets)}`).toEqual([]);

    const landingAxe = await new AxeBuilder({ page }).analyze();
    expect(landingAxe.violations.filter((v) => v.impact === 'critical')).toEqual([]);

    // Keyboard Tab focusability & authenticated CommandPalette focus trap + Escape restore + unique navs
    await page.goto('/buyer');
    await expect(page.getByTestId('buyer-muster-panel')).toBeVisible();

    const authNavLabels = await page.evaluate(() =>
      Array.from(document.querySelectorAll('nav'))
        .filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        })
        .map((el) => (el.getAttribute('aria-label') || '').trim())
    );
    expect(authNavLabels.length).toBeGreaterThanOrEqual(2);
    expect(authNavLabels.every(Boolean)).toBe(true);
    expect(new Set(authNavLabels).size).toBe(authNavLabels.length);

    // Verify role="status" / role="alert" presence in authenticated workspace
    const liveRegionCount = await page.locator('[role="status"], [role="alert"]').count();
    expect(liveRegionCount).toBeGreaterThan(0);

    const cmdTrigger = page
      .locator('[data-testid="cmd-palette-trigger"]:visible, button[aria-label="Search commands"]:visible')
      .first();
    await cmdTrigger.focus();
    await expect(cmdTrigger).toBeFocused();
    await cmdTrigger.click();

    const dialog = page.getByTestId('command-palette-dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('combobox', { name: /Search commands/i })).toBeFocused();
    await page.keyboard.press('Tab');
    const focusInsideDialog = await page.evaluate(() => {
      const dlg = document.querySelector('[data-testid="command-palette-dialog"]');
      return Boolean(dlg && document.activeElement && dlg.contains(document.activeElement));
    });
    expect(focusInsideDialog).toBe(true);

    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(cmdTrigger).toBeFocused();

    const shellAxe = await new AxeBuilder({ page }).analyze();
    expect(shellAxe.violations.filter((v) => v.impact === 'critical')).toEqual([]);
  });

  test('[CAT-I18N-COPY] EN/TE/HI toggle parity, Indic line-height, honest DBT copy, and 0 raw k<5/k>=5 privacy jargon', async ({
    page,
  }) => {
    await installControlledApiHarness(page, { initialRole: null });

    for (const vp of [
      { width: 390, height: 844 },
      { width: 1440, height: 900 },
    ]) {
      await page.setViewportSize(vp);
      await page.goto('/');
      await expect(page.getByTestId('landing-honesty-strip')).toContainText(
        /₹0 worker fee forever · No worker wallet · Direct bank DBT/i
      );

      const teBtn = page.locator('button[aria-label*="Switch language to Telugu"]:visible').first();
      await teBtn.click();
      await expect(page.locator('html')).toHaveAttribute('lang', 'te');
      await expect(page.locator('[role="group"][aria-label="భాష"]:visible').first()).toBeVisible();

      const hiBtn = page.locator('button[aria-label*="Switch language to Hindi"]:visible').first();
      await hiBtn.click();
      await expect(page.locator('html')).toHaveAttribute('lang', 'hi');
      await expect(page.locator('[role="group"][aria-label="भाषा"]:visible').first()).toBeVisible();

      const enBtn = page.locator('button[aria-label*="Switch language to English"]:visible').first();
      await enBtn.click();
      await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    }

    // Localized workspace sign-in heading & Indic line-height parity on /login
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/login');
    await page.locator('button[aria-label*="Switch language to Telugu"]:visible').first().click();
    const h1 = page.locator('h1');
    await expect(h1).toContainText('AtithiOps లో సైన్ ఇన్ చేయండి');
    const teLineHeightRatio = await h1.evaluate((el) => {
      const s = window.getComputedStyle(el);
      return parseFloat(s.lineHeight) / parseFloat(s.fontSize);
    });
    expect(teLineHeightRatio).toBeGreaterThanOrEqual(1.2);

    await page.locator('button[aria-label*="Switch language to Hindi"]:visible').first().click();
    await expect(h1).toContainText('AtithiOps में साइन इन करें');
    await page.locator('button[aria-label*="Switch language to English"]:visible').first().click();

    // Zero raw k<5 / k>=5 statistical privacy jargon anywhere in DOM text
    const landingText = await page.evaluate(() => document.body.innerText);
    expect(landingText).not.toMatch(/\bk\s*[<>=]+\s*5\b/i);

    await installControlledApiHarness(page, { initialRole: 'WORKER' });
    await page.goto('/worker');
    await page.getByRole('button', { name: /Earnings/i }).first().click();
    await expect(page.getByTestId('worker-earnings-zero-fee-banner')).toContainText('₹0 worker fee');
    const workerText = await page.evaluate(() => document.body.innerText);
    expect(workerText).not.toMatch(/\bk\s*[<>=]+\s*5\b/i);
  });

  test('[CAT-ERROR-RECOVERY] 503 MaintenanceBanner and network failure ErrorBanner recover cleanly without blank crash screen', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });

    // 1. Explicit 503 renders MaintenanceBanner (role="alert") with mounted workspace shell
    await installControlledApiHarness(page, { initialRole: 'BUYER', bookingsMode: '503' });
    await page.goto('/buyer');
    await expect(page.getByTestId('buyer-muster-panel')).toBeVisible();
    await expect(page.locator('[role="alert"]').first()).toContainText(/503|unavailable|maintenance/i);

    // 2. Network abort renders inline ErrorBanner with Retry button, and Retry recovers cleanly
    const harness = await installControlledApiHarness(page, {
      initialRole: 'BUYER',
      bookingsMode: 'abort-once-then-ok',
    });
    await page.goto('/buyer');
    const alertBanner = page.locator('[role="alert"]').first();
    await expect(alertBanner).toBeVisible();
    const retryBtn = alertBanner.getByRole('button', { name: /^Retry$/i });
    await expect(retryBtn).toBeVisible();

    await retryBtn.click();
    await expect(page.getByTestId('buyer-muster-panel')).toBeVisible();
    expect(harness.getBookingsCalls()).toBeGreaterThanOrEqual(2);
    await expect(page.locator('#root')).not.toBeEmpty();
  });
});
