/**
 * AtithiOps V15.08 — Wave V4-09-EXT-038-ISOLATED: Playwright Smoke & Fail-Closed Contract Spec
 *
 * Isolated Playwright spec verifying EXT-038 API fail-closed behavior and static binding integrity.
 * Does not modify playwright.config.ts or require wiring into ProductShellView.tsx.
 */

import { test, expect } from '@playwright/test';

test.describe('EXT-038 Final 38 Destinations — Fail-Closed API & Surface Smoke', () => {
  test('unauthenticated requests to /api/v1/ext-038/* fail closed when backend mounted', async ({
    request,
    baseURL,
  }) => {
    const targetUrl = `${baseURL ?? 'http://127.0.0.1:3000'}/api/v1/ext-038/overview`;
    let status = 0;
    try {
      const res = await request.get(targetUrl);
      status = res.status();
    } catch (err) {
      test.skip(
        true,
        `Dev server not listening at ${targetUrl}: ${err instanceof Error ? err.message : String(err)}`
      );
      return;
    }

    // Isolated server/index.ts is untouched; if not yet mounted returns 404 or if mounted returns 401/403.
    // Unauthenticated requests must NEVER return 200.
    expect([401, 403, 404]).toContain(status);
  });
});
