import { expect, test } from '@playwright/test';

/**
 * [V4-E2E-LIVE] Two origins, because the UI and the API are separate servers.
 *
 * This spec previously derived everything from a single `E2E_BASE_URL` defaulting to the API on :4000. That
 * is wrong twice over: (1) `server/index.ts` serves no SPA — `GET /`, `/login`, `/dev` on :4000 answer
 * `404 {"error":"NOT_FOUND"}` — so the browser half of this spec could never observe a rendered page; and
 * (2) navigation here happens on a context created by `browser.newContext(...)`, which does NOT inherit
 * `test.use({ baseURL })`, so a relative `page.goto('/')` had no base at all. The convention used by the
 * other browser-backed live specs (`v4CoreRenderBudgets:13-14`, `v4SessionAndCsrfFlow:18-19`,
 * `v4PanIndiaComplianceAndZeroFee:13-14`) is a UI origin (vite preview of dist/) plus a separate API origin;
 * this file now matches it.
 */
const UI_BASE_URL = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:4173';
const API_BASE_URL = process.env.E2E_API_BASE_URL ?? 'http://127.0.0.1:4000';

test.use({ baseURL: UI_BASE_URL });

const MOBILE_VIEWPORTS = [
  { width: 375, height: 812 },
  { width: 390, height: 844 },
] as const;

const MOBILE_ROUTES = ['/', '/login', '/buyer', '/agency', '/worker', '/admin', '/dev'] as const;

test.describe('V4 Mobile Viewport & 44px Touch Target Gate (375x812 & 390x844)', () => {
  test('Public and role portals have zero horizontal overflow, visible navigation, >= 44x44px primary tap targets, and zero console/page errors', async ({
    page,
  }) => {
    for (const vp of MOBILE_VIEWPORTS) {
      await page.setViewportSize(vp);

      for (const routePath of MOBILE_ROUTES) {
        const pageErrors: string[] = [];
        const consoleErrors: string[] = [];

        const onPageError = (err: Error) => pageErrors.push(err.message);
        const onConsole = (msg: { type: () => string; text: () => string }) => {
          if (msg.type() === 'error') {
            consoleErrors.push(msg.text());
          }
        };

        page.on('pageerror', onPageError);
        page.on('console', onConsole);

        try {
          await page.goto(`${UI_BASE_URL}${routePath}`);
          await page.waitForLoadState('networkidle');

          // 1. Zero horizontal overflow
          const overflow = await page.evaluate(() => ({
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          }));
          expect(
            overflow.scrollWidth,
            `${routePath} @ ${vp.width}x${vp.height}: horizontal overflow (${overflow.scrollWidth} > ${overflow.innerWidth})`
          ).toBeLessThanOrEqual(overflow.innerWidth + 1);

          // 2. Visible primary navigation / header action controls
          if (routePath === '/dev') {
            const mobileMenuBtn = page.getByTestId('mobile-menu-toggle');
            await expect(
              mobileMenuBtn,
              `/dev @ ${vp.width}x${vp.height}: mobile menu toggle must be visible`
            ).toBeVisible();
            await mobileMenuBtn.click();
            await expect(page.getByTestId('mobile-nav')).toBeVisible();
            await mobileMenuBtn.click();
          } else if (routePath === '/') {
            await expect(
              page.getByRole('navigation', { name: /Role-specific sign-in paths/i })
            ).toBeVisible();
          } else {
            await expect(page.locator('header').first()).toBeVisible();
          }

          // 3. >= 44x44px tap targets on visible primary buttons and CTA links
          const smallTargets = await page.evaluate(() => {
            const hits: Array<{ label: string; width: number; height: number }> = [];
            const candidates = Array.from(
              document.querySelectorAll<HTMLElement>('button, a[href], [role="tab"]')
            );
            for (const el of candidates) {
              const style = getComputedStyle(el);
              if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
                continue;
              }
              if (el.closest('[aria-hidden="true"]')) continue;
              const rect = el.getBoundingClientRect();
              if (rect.width === 0 || rect.height === 0) continue;

              const isPrimaryAction =
                el.tagName === 'BUTTON' ||
                el.getAttribute('role') === 'tab' ||
                el.classList.contains('min-h-11') ||
                el.classList.contains('ao-focus') ||
                el.classList.contains('ao-touch-target');
              if (!isPrimaryAction) continue;

              if (rect.width < 43.5 || rect.height < 43.5) {
                hits.push({
                  label:
                    el.getAttribute('data-testid') ||
                    el.getAttribute('aria-label') ||
                    (el.textContent || '').trim().slice(0, 32) ||
                    el.tagName,
                  width: Math.round(rect.width * 10) / 10,
                  height: Math.round(rect.height * 10) / 10,
                });
              }
            }
            return hits.slice(0, 12);
          });

          expect(
            smallTargets,
            `${routePath} @ ${vp.width}x${vp.height}: primary interactive targets below 44x44px`
          ).toEqual([]);

          // 4. Zero uncaught page errors or console errors
          expect(pageErrors, `${routePath} @ ${vp.width}x${vp.height}: uncaught pageerror`).toEqual([]);
          expect(consoleErrors, `${routePath} @ ${vp.width}x${vp.height}: console.error`).toEqual([]);
        } finally {
          page.off('pageerror', onPageError);
          page.off('console', onConsole);
        }
      }
    }
  });
});
