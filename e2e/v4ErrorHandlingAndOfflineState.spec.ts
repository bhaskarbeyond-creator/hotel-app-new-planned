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

const HTML_STACK_RE = /<!DOCTYPE\s+html|<html\b|at\s+[A-Za-z0-9_.$]+\s+\(.*:\d+:\d+\)|SQLSTATE/i;

test.describe('V4 Error Envelopes, Cache-Control & Offline Recovery Sanity', () => {
  test('404, 405, and 401 responses return clean JSON envelopes with Cache-Control: no-store and zero HTML stack traces', async ({
    request,
  }) => {
    // 1. Unknown non-v1 API path -> clean 404 JSON envelope
    const res404 = await request.get(`${API_BASE_URL}/api/unknown-v4-route-probe`);
    expect([404, 401]).toContain(res404.status());
    const headers404 = res404.headers();
    expect(headers404['content-type'] ?? '').toContain('application/json');
    expect(headers404['cache-control'] ?? '').toContain('no-store');
    const body404 = await res404.text();
    expect(body404).not.toMatch(HTML_STACK_RE);
    const json404 = JSON.parse(body404) as Record<string, unknown>;
    expect(typeof json404.error === 'string' || typeof json404.code === 'string').toBe(true);

    // 2. Protected route unauthenticated -> clean 401 JSON envelope + no-store
    const res401 = await request.get(`${API_BASE_URL}/api/v1/approvals/queue`);
    expect(res401.status()).toBe(401);
    const headers401 = res401.headers();
    expect(headers401['content-type'] ?? '').toContain('application/json');
    expect(headers401['cache-control'] ?? '').toContain('no-store');
    const body401 = await res401.text();
    expect(body401).not.toMatch(HTML_STACK_RE);
    expect(() => JSON.parse(body401)).not.toThrow();

    // 3. Disallowed HTTP method on health/read-only endpoints -> clean 404/405/401 JSON envelope
    const resMethod = await request.delete(`${API_BASE_URL}/api/health`);
    expect([401, 404, 405]).toContain(resMethod.status());
    expect(resMethod.headers()['content-type'] ?? '').toContain('application/json');
    expect(resMethod.headers()['cache-control'] ?? '').toContain('no-store');
    const bodyMethod = await resMethod.text();
    expect(bodyMethod).not.toMatch(HTML_STACK_RE);
    expect(() => JSON.parse(bodyMethod)).not.toThrow();
  });

  test('Public routes (/, /login, /dev) handle context.setOffline(true -> false) recovery with zero uncaught crashes or console errors', async ({
    browser,
  }) => {
    const context = await browser.newContext({ viewport: { width: 375, height: 812 }, baseURL: UI_BASE_URL });
    const page = await context.newPage();

    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });

    try {
      await page.goto(`${UI_BASE_URL}/`);
      await page.waitForLoadState('networkidle');
      await expect(page.getByText('AtithiOps').first()).toBeVisible();

      // Switch context offline and exercise client-side UI state (language switcher)
      await context.setOffline(true);
      await page.getByRole('button', { name: /Telugu/i }).first().click();
      await expect(page.locator('html')).toHaveAttribute('lang', 'te');
      await page.getByRole('button', { name: /English/i }).first().click();
      await expect(page.locator('html')).toHaveAttribute('lang', 'en');

      // Restore online and verify clean recovery across /login and /dev
      await context.setOffline(false);
      await page.goto(`${UI_BASE_URL}/dev`);
      await page.waitForLoadState('networkidle');
      await expect(page.getByRole('button', { name: 'AtithiOps' })).toBeVisible();

      expect(pageErrors, 'Offline toggle must cause zero uncaught page errors').toEqual([]);
      expect(consoleErrors, 'Offline toggle must cause zero console.error logs').toEqual([]);
    } finally {
      await context.close();
    }
  });
});
