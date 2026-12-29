/**
 * AtithiOps V15.08 — Wave V4-09-EXT-038-ISOLATED: Playwright Smoke & Fail-Closed Contract Spec
 *
 * Isolated Playwright spec verifying EXT-038 API fail-closed behavior for the 37 remaining destinations.
 * Does not modify playwright.config.ts or require wiring into ProductShellView.tsx.
 */

import { test, expect } from '@playwright/test';

test.describe('EXT-038 Final 37 Destinations — Fail-Closed API Smoke', () => {
  test('unauthenticated requests to /api/v1/ext-038/* fail closed with 401/403', async ({
    request,
    baseURL,
  }) => {
    const targetUrl = `${baseURL ?? 'http://127.0.0.1:3000'}/api/v1/ext-038/overview`;
    const res = await request.get(targetUrl);
    expect([401, 403]).toContain(res.status());
  });
});
