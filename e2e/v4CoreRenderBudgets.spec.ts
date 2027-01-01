import { expect, test } from '@playwright/test';

/**
 * AtithiOps V4 — Core Render Budgets, Static Asset Health & Viewport Telemetry Spec
 *
 * Measures:
 *   1. Public API response latency / TTFB budgets on `/api/health` and `/api/v1/public/catalog`.
 *   2. Landing page `"/"` domContentLoaded latency, zero console errors, zero uncaught page errors,
 *      zero failed static assets (`404`/`500`), zero `dark:` classes, and zero horizontal overflow
 *      at both desktop (`1280x720`) and budget mobile (`375x812`).
 */

const UI_BASE_URL = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:4173';
const API_BASE_URL = process.env.E2E_API_BASE_URL ?? 'http://127.0.0.1:4000';
const MAX_API_LATENCY_MS = Number(process.env.E2E_MAX_API_MS ?? '1000');
const MAX_DCL_MS = Number(process.env.E2E_MAX_DCL_MS ?? '3500');

const VIEWPORTS = [
  { name: 'desktop-1280x720', width: 1280, height: 720 },
  { name: 'mobile-375x812', width: 375, height: 812 },
] as const;

test.describe('API Latency & TTFB Budgets', () => {
  test('GET /api/health and GET /api/v1/public/catalog meet latency, header, and zero-leak budgets', async ({
    request,
  }) => {
    // 1. /api/health latency & fail-closed secret hygiene
    const healthStart = performance.now();
    const healthRes = await request.get(`${API_BASE_URL}/api/health`, {
      headers: { Accept: 'application/json' },
    });
    const healthLatencyMs = performance.now() - healthStart;

    expect([200, 503]).toContain(healthRes.status());
    expect(
      healthLatencyMs,
      `GET /api/health exceeded ${MAX_API_LATENCY_MS}ms budget (${healthLatencyMs.toFixed(1)}ms)`,
    ).toBeLessThanOrEqual(MAX_API_LATENCY_MS);

    const healthHeaders = healthRes.headers();
    expect((healthHeaders['content-type'] ?? '').toLowerCase()).toMatch(/^application\/json\b/);
    expect(healthHeaders['x-content-type-options']?.toLowerCase()).toBe('nosniff');
    expect(healthHeaders['x-powered-by']).toBeUndefined();

    const healthBody = (await healthRes.json()) as Record<string, unknown>;
    expect(healthBody.service).toBe('atithiops-api');
    expect(typeof healthBody.status).toBe('string');
    const healthRaw = JSON.stringify(healthBody);
    expect(healthRaw).not.toMatch(/\b(?:SESSION_SECRET|DATABASE_URL|RAZORPAY_KEY_SECRET)\b/);

    // 2. /api/v1/public/catalog latency & payload budget
    const catStart = performance.now();
    const catRes = await request.get(`${API_BASE_URL}/api/v1/public/catalog`, {
      headers: { Accept: 'application/json' },
    });
    const catLatencyMs = performance.now() - catStart;

    expect(catRes.status()).toBe(200);
    expect(
      catLatencyMs,
      `GET /api/v1/public/catalog exceeded ${MAX_API_LATENCY_MS}ms budget (${catLatencyMs.toFixed(1)}ms)`,
    ).toBeLessThanOrEqual(MAX_API_LATENCY_MS);

    const catHeaders = catRes.headers();
    expect((catHeaders['content-type'] ?? '').toLowerCase()).toMatch(/^application\/json\b/);
    expect(catHeaders['x-content-type-options']?.toLowerCase()).toBe('nosniff');
    expect(catHeaders['x-powered-by']).toBeUndefined();

    const catBytes = (await catRes.body()).byteLength;
    expect(catBytes).toBeGreaterThan(200);
    expect(catBytes).toBeLessThan(256 * 1024);
  });
});

test.describe('UI Render Budgets, Asset Health & Light-Mode Viewport Checks', () => {
  for (const vp of VIEWPORTS) {
    test(`"/" at ${vp.name} meets DCL budget with zero errors, failed assets, dark: classes, or overflow`, async ({
      browser,
    }) => {
      const context = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
      });
      const page = await context.newPage();

      const consoleErrors: string[] = [];
      const pageErrors: string[] = [];
      const failedStaticAssets: Array<{ url: string; status: number }> = [];

      page.on('console', (msg) => {
        if (msg.type() === 'error') {
          consoleErrors.push(msg.text());
        }
      });
      page.on('pageerror', (err) => {
        pageErrors.push(err.message);
      });
      page.on('response', (res) => {
        const reqUrl = res.url();
        const status = res.status();
        // Verify every HTML/JS/CSS/image/font asset loads cleanly without 4xx/5xx
        if (!reqUrl.includes('/api/') && status >= 400) {
          failedStaticAssets.push({ url: reqUrl, status });
        }
      });

      const navStart = performance.now();
      await page.goto(`${UI_BASE_URL}/`, { waitUntil: 'domcontentloaded' });
      const dclWallMs = performance.now() - navStart;

      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await page.waitForLoadState('networkidle');

      const metrics = await page.evaluate(() => {
        const nav = performance.getEntriesByType('navigation')[0] as
          | PerformanceNavigationTiming
          | undefined;
        const ttfbMs = nav ? nav.responseStart - nav.requestStart : -1;
        const dclPerfMs = nav ? nav.domContentLoadedEventEnd - nav.fetchStart : -1;

        const darkAttrMatches = document.querySelectorAll('[class*="dark:"]').length;
        const htmlHasDark = document.documentElement.classList.contains('dark');
        const bodyHasDark = document.body.classList.contains('dark');
        const horizontalOverflowPx =
          document.documentElement.scrollWidth - window.innerWidth;

        return {
          ttfbMs,
          dclPerfMs,
          darkAttrMatches,
          htmlHasDark,
          bodyHasDark,
          horizontalOverflowPx,
        };
      });

      expect(consoleErrors, `Console errors at ${vp.name}`).toEqual([]);
      expect(pageErrors, `Uncaught page errors at ${vp.name}`).toEqual([]);
      expect(failedStaticAssets, `Failed static assets at ${vp.name}`).toEqual([]);

      expect(dclWallMs, `DCL wall time exceeded ${MAX_DCL_MS}ms`).toBeLessThanOrEqual(MAX_DCL_MS);
      if (metrics.dclPerfMs >= 0) {
        expect(metrics.dclPerfMs).toBeLessThanOrEqual(MAX_DCL_MS);
      }
      if (metrics.ttfbMs >= 0) {
        expect(metrics.ttfbMs).toBeLessThanOrEqual(MAX_API_LATENCY_MS);
      }

      expect(metrics.htmlHasDark).toBe(false);
      expect(metrics.bodyHasDark).toBe(false);
      expect(metrics.darkAttrMatches, 'Light Mode only: zero dark: utility classes').toBe(0);
      expect(
        metrics.horizontalOverflowPx,
        `Horizontal overflow detected at ${vp.name}`,
      ).toBeLessThanOrEqual(1);

      await context.close();
    });
  }
});
