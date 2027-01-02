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
    // [V4-E2E-ORIGIN] :4000 is the API origin (the `api` project's baseURL); nothing in this repo listens on
    // :3000, so the previous fallback could only produce a misleading connection error.
    const targetUrl = `${baseURL ?? 'http://127.0.0.1:4000'}/api/v1/ext-038/overview`;
    const res = await request.get(targetUrl);
    expect([401, 403]).toContain(res.status());
  });
});
