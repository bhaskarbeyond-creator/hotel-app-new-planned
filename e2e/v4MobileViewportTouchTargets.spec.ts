import { expect, test } from '@playwright/test';

const BASE_URL = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:4173';

test.use({ baseURL: BASE_URL });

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
        const onConsole = (msg: { type: () => string; text: () => string; location: () => { url?: string } }) => {
          if (msg.type() === 'error') {
            const text = msg.text();
            const url = msg.location().url ?? '';
            // Standalone dist/ preview does not proxy /api/v1/auth/session; allow strictly that unauth probe.
            if (
              url.endsWith('/api/v1/auth/session') &&
              /responded with a status of (?:401|404)\b/.test(text)
            ) {
              return;
            }
            consoleErrors.push(text);
          }
        };

        page.on('pageerror', onPageError);
        page.on('console', onConsole);

        try {
          await page.goto(routePath);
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
            if ((await mobileMenuBtn.count()) > 0) {
              await expect(
                mobileMenuBtn,
                `/dev @ ${vp.width}x${vp.height}: mobile menu toggle must be visible`
              ).toBeVisible();
              await mobileMenuBtn.click();
              await expect(page.getByTestId('mobile-nav')).toBeVisible();
              await mobileMenuBtn.click();
            } else {
              // In dist/ preview, /dev intentionally falls back to the public shell (no dev workbench leak).
              await expect(page.locator('header').first()).toBeVisible();
            }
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
