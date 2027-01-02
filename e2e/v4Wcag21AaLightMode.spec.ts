import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

type AuditRole = 'BUYER' | 'AGENCY' | 'WORKER' | 'ADMIN';

async function mockAuthenticatedRoleApi(page: Page, role: AuditRole) {
  await page.route('**/api/v1/**', (route) => {
    const url = new URL(route.request().url());
    const pathname = url.pathname;

    if (pathname === '/api/v1/auth/session') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          authenticated: true,
          authMethod: 'cookie',
          csrfToken: `csrf-e2e-${role.toLowerCase()}`,
          expiresAt: new Date(Date.now() + 8 * 3600_000).toISOString(),
          idleExpiresAt: new Date(Date.now() + 1800_000).toISOString(),
          absoluteExpiresAt: new Date(Date.now() + 8 * 3600_000).toISOString(),
          audience: 'product-v1',
          persistenceMode: 'postgres',
          user: {
            sub: `e2e-${role.toLowerCase()}-1`,
            tenantId: 'tenant-demo-a',
            role,
            displayName: `Preflight ${role}`,
            propertyId: role === 'BUYER' ? 'prop-grand-palace' : undefined,
          },
        }),
      });
    }

    if (pathname === '/api/v1/bookings') {
      return route.fulfill({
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
      });
    }

    if (pathname === '/api/v1/notifications') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [], unreadCount: 0, nextCursor: null }),
      });
    }

    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ items: [], nextCursor: null }),
    });
  });
}

async function assertLightModeAndZeroDarkClasses(page: Page, contextLabel: string) {
  const result = await page.evaluate(() => {
    const darkTokens: string[] = [];
    const htmlHasDark =
      document.documentElement.classList.contains('dark') ||
      document.body.classList.contains('dark') ||
      getComputedStyle(document.documentElement).colorScheme === 'dark';

    const all = document.querySelectorAll('*');
    for (const el of all) {
      for (const cls of Array.from(el.classList)) {
        if (/^dark:/i.test(cls)) {
          darkTokens.push(`${el.tagName.toLowerCase()}.${cls}`);
          if (darkTokens.length >= 10) break;
        }
      }
      if (darkTokens.length >= 10) break;
    }

    const bg = getComputedStyle(document.body).backgroundColor;
    const match = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
    const luminance = match
      ? (Number(match[1]) * 299 + Number(match[2]) * 587 + Number(match[3]) * 114) / 1000
      : 255;

    return { htmlHasDark, darkTokens, bg, luminance };
  });

  expect(result.htmlHasDark, `${contextLabel}: dark root class or color-scheme detected`).toBe(false);
  expect(result.darkTokens, `${contextLabel}: active dark: class tokens found`).toEqual([]);
  expect(
    result.luminance,
    `${contextLabel}: body background "${result.bg}" must remain Light Mode`
  ).toBeGreaterThanOrEqual(180);
}

async function assertUniqueNavAndMainLandmark(page: Page, contextLabel: string) {
  const landmarks = await page.evaluate(() => {
    const isVisible = (el: Element) => {
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };

    const visibleMains = Array.from(document.querySelectorAll('main')).filter(isVisible);
    const visibleNavs = Array.from(document.querySelectorAll('nav')).filter(isVisible);
    const navDetails = visibleNavs.map((nav) => ({
      ariaLabel: (nav.getAttribute('aria-label') || '').trim(),
      ariaLabelledBy: (nav.getAttribute('aria-labelledby') || '').trim(),
      testId: nav.getAttribute('data-testid') || '',
    }));

    return {
      mainCount: visibleMains.length,
      navDetails,
    };
  });

  expect(landmarks.mainCount, `${contextLabel}: expected at least 1 visible <main> landmark`).toBeGreaterThanOrEqual(1);

  const missingLabels = landmarks.navDetails.filter((n) => !n.ariaLabel && !n.ariaLabelledBy);
  expect(missingLabels, `${contextLabel}: every visible <nav> needs aria-label or aria-labelledby`).toEqual([]);

  const labels = landmarks.navDetails
    .map((n) => n.ariaLabel || `id:${n.ariaLabelledBy}`)
    .filter(Boolean);
  expect(
    new Set(labels).size,
    `${contextLabel}: visible <nav> aria-labels must be unique (${JSON.stringify(labels)})`
  ).toBe(labels.length);
}

async function assertKeyboardTabFocusVisible(page: Page, contextLabel: string, tabPresses = 4) {
  const inspected: Array<{ tag: string; visible: boolean; hasIndicator: boolean }> = [];

  for (let i = 0; i < tabPresses; i += 1) {
    await page.keyboard.press('Tab');
    const state = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body || el === document.documentElement) {
        return { tag: 'BODY', visible: false, hasIndicator: false };
      }
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      const outlineWidth = parseFloat(style.outlineWidth || '0');
      const hasOutline = style.outlineStyle !== 'none' && outlineWidth >= 1;
      const hasShadow = style.boxShadow !== 'none' && style.boxShadow.trim().length > 0;
      const hasAoFocus = el.classList.contains('ao-focus');
      const visible =
        style.display !== 'none' &&
        style.visibility !== 'hidden' &&
        rect.width > 0 &&
        rect.height > 0;
      return {
        tag: el.tagName,
        visible,
        hasIndicator: hasOutline || hasShadow || hasAoFocus,
      };
    });
    if (state.tag !== 'BODY') {
      inspected.push(state);
    }
  }

  expect(inspected.length, `${contextLabel}: Tab must reach visible focusable controls`).toBeGreaterThan(0);
  for (const item of inspected) {
    expect(item.visible, `${contextLabel}: focused ${item.tag} must have non-zero visible bounds`).toBe(true);
    expect(item.hasIndicator, `${contextLabel}: focused ${item.tag} must show a visible focus indicator`).toBe(true);
  }
}

async function assertMobileNoOverflowAndTapTargets(page: Page, contextLabel: string) {
  const metrics = await page.evaluate(() => {
    const overflow = {
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    };

    const primarySelectors = [
      'button',
      'a[href]',
      '[role="tab"]',
      'input[type="submit"]',
    ].join(',');

    const smallTargets: Array<{ label: string; width: number; height: number }> = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(primarySelectors))) {
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') continue;
      if (el.closest('[aria-hidden="true"]')) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;

      const isPrimaryControl =
        el.tagName === 'BUTTON' ||
        el.getAttribute('role') === 'tab' ||
        el.classList.contains('min-h-11') ||
        el.classList.contains('ao-touch-target') ||
        el.classList.contains('ao-focus');

      if (!isPrimaryControl) continue;

      if (rect.height < 43.5 || rect.width < 43.5) {
        const label =
          el.getAttribute('data-testid') ||
          el.getAttribute('aria-label') ||
          (el.textContent || '').trim().slice(0, 40) ||
          el.tagName;
        smallTargets.push({
          label,
          width: Math.round(rect.width * 10) / 10,
          height: Math.round(rect.height * 10) / 10,
        });
      }
    }

    const offenders = overflow.scrollWidth > overflow.innerWidth + 1
      ? Array.from(document.querySelectorAll<HTMLElement>('body *')).filter(el => {
          const rect = el.getBoundingClientRect();
          const scroller = el.parentElement?.closest('[class*="overflow-x-auto"]');
          return rect.width > 0 && rect.right + window.scrollX > window.innerWidth + 1 && !scroller;
        }).slice(0, 15).map(el => ({ tag: el.tagName, text: el.textContent?.trim().slice(0, 100), testId: el.dataset.testid, className: String(el.className).slice(0, 180), right: Math.round(el.getBoundingClientRect().right) }))
      : [];
    return { overflow, offenders, smallTargets: smallTargets.slice(0, 12) };
  });

  expect(
    metrics.overflow.scrollWidth,
    `${contextLabel}: horizontal overflow detected ${JSON.stringify(metrics.offenders)}`
  ).toBeLessThanOrEqual(metrics.overflow.innerWidth + 1);

  expect(
    metrics.smallTargets,
    `${contextLabel}: primary interactive controls below 44x44px`
  ).toEqual([]);
}

async function assertZeroCriticalAxe(page: Page, contextLabel: string) {
  const results = await new AxeBuilder({ page }).analyze();
  const blocking = results.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
  expect(blocking, `${contextLabel}: Axe critical/serious issues:\n${JSON.stringify(blocking, null, 2)}`).toEqual([]);
}

test.describe('Wave V4 Polishing Preflight — WCAG 2.1 AA & Light-Mode Contract', () => {
  test('Public routes (/, /login, /dev) pass Light-Mode, landmarks, Tab focus, and Axe AA on 1440x900 & 375x812', async ({
    page,
  }) => {
    for (const vp of [
      { width: 1440, height: 900 },
      { width: 375, height: 812 },
    ]) {
      await page.setViewportSize(vp);
      for (const routePath of ['/', '/login', '/dev']) {
        const ctx = `${routePath} @ ${vp.width}x${vp.height}`;
        await page.goto(routePath);
        await page.waitForLoadState('networkidle');

        await assertLightModeAndZeroDarkClasses(page, ctx);
        await assertUniqueNavAndMainLandmark(page, ctx);
        await assertKeyboardTabFocusVisible(page, ctx, 4);
        if (vp.width <= 375) {
          await assertMobileNoOverflowAndTapTargets(page, ctx);
        }
        await assertZeroCriticalAxe(page, ctx);
      }
    }
  });

  test('Authenticated 4-role portals (/buyer, /agency, /worker, /admin) enforce landmarks, 44px targets, and Light-Mode contract at 375x812', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });

    const roleRoutes: Array<{ role: AuditRole; path: string }> = [
      { role: 'BUYER', path: '/buyer' },
      { role: 'AGENCY', path: '/agency' },
      { role: 'WORKER', path: '/worker' },
      { role: 'ADMIN', path: '/admin' },
    ];

    for (const { role, path } of roleRoutes) {
      const ctx = `${path} (${role}) @ 375x812`;
      await page.unroute('**/api/v1/**');
      await mockAuthenticatedRoleApi(page, role);

      await page.goto(path);
      await page.waitForLoadState('networkidle');

      await assertLightModeAndZeroDarkClasses(page, ctx);
      await assertUniqueNavAndMainLandmark(page, ctx);
      await assertKeyboardTabFocusVisible(page, ctx, 3);
      await assertMobileNoOverflowAndTapTargets(page, ctx);
      await assertZeroCriticalAxe(page, ctx);
    }
  });
});

test.describe('Tamil and Kannada mobile shell regression (explicit synthetic API fixtures)', () => {
  for (const locale of ['ta', 'kn'] as const) {
    test(`${locale}: PUBLIC and four authenticated role shells at 375px`, async ({ page }, testInfo) => {
      test.setTimeout(90_000);
      await page.setViewportSize({ width: 375, height: 812 });
      await page.addInitScript(code => localStorage.setItem('atithiops.lang', code), locale);
      const routes: Array<{ path: string; role?: AuditRole }> = [
        { path: '/' }, { path: '/admin', role: 'ADMIN' }, { path: '/buyer', role: 'BUYER' },
        { path: '/agency', role: 'AGENCY' }, { path: '/worker', role: 'WORKER' },
      ];
      for (const { path, role } of routes) {
        await page.unroute('**/api/v1/**');
        if (role) await mockAuthenticatedRoleApi(page, role);
        await page.goto(path);
        await expect(page.locator('html')).toHaveAttribute('lang', locale);
        await page.waitForLoadState('networkidle');
        if (role === 'WORKER') {
          await expect(page.getByTestId('worker-mobile-header')).toBeVisible();
        } else if (role) {
          await expect(page.getByText(`Preflight ${role}`, { exact: true }).filter({ visible: true }).first()).toBeVisible();
        } else {
          await expect(page.locator('main')).toContainText(locale === 'ta' ? 'விருந்து' : 'ಕಾರ್ಯಾಚರಣೆ');
        }
        const context = `${role ?? 'PUBLIC'} ${locale} 375px`;
        await assertLightModeAndZeroDarkClasses(page, context);
        await assertUniqueNavAndMainLandmark(page, context);
        await assertMobileNoOverflowAndTapTargets(page, context);
        await assertZeroCriticalAxe(page, context);
        const image = testInfo.outputPath(`${role ?? 'PUBLIC'}-${locale}-375.png`);
        await page.screenshot({ path: image, fullPage: false, animations: 'disabled' });
        await testInfo.attach(context, { path: image, contentType: 'image/png' });
      }
    });
  }
});

test('WORKER: malformed booking response is unknown, not a confirmed no-assignment state', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await mockAuthenticatedRoleApi(page, 'WORKER');
  await page.route('**/api/v1/bookings*', route => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ items: [], total: 0 }),
  }));
  await page.goto('/worker');
  await expect(page.getByTestId('worker-my-shift-panel')).toContainText('Assignment details unavailable.');
  await expect(page.getByTestId('worker-my-shift-panel')).not.toContainText('No active shift assigned yet');
  await expect(page.getByTestId('worker-my-shift-panel')).not.toContainText('Guaranteed Base Pay');
  await expect(page.locator('body')).not.toContainText('INVALID_RESPONSE_SCHEMA');
  await expect(page.getByTestId('myshift-scan-qr-cta')).toHaveCount(0);
});

test.describe('Phase 3B feature locale parity — real routed panels, synthetic API fixtures', () => {
  for (const locale of ['ta', 'kn'] as const) {
    test(`${locale}: priority features at 375x812 and 1440x900`, async ({ page }, testInfo) => {
      test.setTimeout(180_000);
      const dict = locale === 'ta'
        ? (await import('../src/i18n/feature.ta')).featureTa
        : (await import('../src/i18n/feature.kn')).featureKn;
      await page.addInitScript(code => localStorage.setItem('atithiops.lang', code), locale);
      const routes = [
        { role: 'WORKER', path: '/worker', destinations: [
          ['worker.trust.overview', 'worker-trust-panel', 'trust.header.title'],
          ['worker.safety.report', 'safety-sos-incidents-panel', 'safety.title'],
        ] },
        { role: 'BUYER', path: '/buyer', destinations: [
          ['buyer.gate.live-muster', 'buyer-muster-panel', 'muster.copy.commandPrefix'],
        ] },
        { role: 'AGENCY', path: '/agency', destinations: [
          ['agency.dispatch.replacements', 'standby-replacements-panel', 'standbyReplacement.title'],
          ['agency.jobs.amendments', 'unified-approvals-panel', 'approvals.title'],
        ] },
        { role: 'ADMIN', path: '/admin', destinations: [
          ['admin.tenants.overview', 'admin-controls-panel', 'adminControls.title'],
          ['admin.access.users', 'user-directory-panel', 'users.title'],
          ['admin.access.sessions', 'admin-mfa-panel', 'mfa.title'],
        ] },
      ] as const;
      for (const viewport of [{ width: 375, height: 812 }, { width: 1440, height: 900 }]) {
        await page.setViewportSize(viewport);
        await page.unroute('**/api/v1/**');
        await page.goto('/');
        await expect(page.locator('html')).toHaveAttribute('lang', locale);
        await page.waitForLoadState('networkidle');
        await assertUniqueNavAndMainLandmark(page, `PUBLIC ${locale} ${viewport.width}`);
        await assertMobileNoOverflowAndTapTargets(page, `PUBLIC ${locale} ${viewport.width}`);
        await assertZeroCriticalAxe(page, `PUBLIC ${locale} ${viewport.width}`);
        for (const { role, path, destinations } of routes) {
          await page.unroute('**/api/v1/**');
          await mockAuthenticatedRoleApi(page, role);
          await page.goto(path);
          await expect(page.locator('html')).toHaveAttribute('lang', locale);
          await page.waitForLoadState('networkidle');
          if (role === 'WORKER' && viewport.width === 375) {
            await expect(page.getByTestId('worker-mobile-header')).toBeVisible();
          } else {
            await expect(page.getByText(`Preflight ${role}`, { exact: true }).filter({ visible: true }).first()).toBeVisible();
          }
          for (const [destination, testId, key] of destinations) {
            await page.keyboard.press('Control+k');
            const palette = page.getByTestId('command-palette-dialog');
            await expect(palette).toBeVisible();
            await palette.getByRole('combobox').fill(destination);
            await palette.locator(`[id="cmd-opt-dest-${destination}"]`).click();
            const panel = page.getByTestId(testId);
            await expect(panel).toBeVisible();
            await expect(panel).toContainText(dict[key]);
            await expect(panel).not.toContainText(/\b(?:trust|muster|standbyReplacement|approvals|safety|adminControls|users|mfa)\.[a-zA-Z]+\.[a-zA-Z]+\b/);
            await expect(panel).not.toContainText(/\uFFFD|\bRs\.\s?\d|\{[A-Za-z][A-Za-z0-9_]*\}/);
            const ctx = `${role} ${testId} ${locale} ${viewport.width}`;
            await assertLightModeAndZeroDarkClasses(page, ctx);
            await assertUniqueNavAndMainLandmark(page, ctx);
            await assertMobileNoOverflowAndTapTargets(page, ctx);
            await assertZeroCriticalAxe(page, ctx);
            const screenshot = testInfo.outputPath(`${testId}-${locale}-${viewport.width}.png`);
            await panel.scrollIntoViewIfNeeded();
            await page.screenshot({ path: screenshot, animations: 'disabled' });
            await testInfo.attach(ctx, { path: screenshot, contentType: 'image/png' });
          }
        }
      }
    });
  }
});
