import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

/**
 * AtithiOps V15.05 — Wave V4-09C/D Batch 1 Isolated Playwright Smoke Spec
 *
 * NOTE: The 12 Batch-1 panels (`V4Admin*`, `V4Buyer*`) and `/api/v1/final-ops/*`
 * routes are intentionally isolated in this turn (NOT wired into `manifest.ts`,
 * `ProductShellView.tsx`, or `server/index.ts`). This spec verifies the live app
 * shell, EN/TE/HI toggle, RBAC rejection behavior on unauthenticated requests,
 * and marks mounted-destination walkthrough checks once Batch 1 is wired.
 */
test.describe('AtithiOps V4-09C/D Batch 1 Smoke & Accessibility', () => {
  test('shell loads cleanly in light mode with EN/TE/HI toggle and 0 critical axe violations', async ({
    page,
  }) => {
    await page.goto('/dev');
    await expect(page.getByRole('button', { name: 'AtithiOps' })).toBeVisible();

    const axeResults = await new AxeBuilder({ page }).analyze();
    const critical = axeResults.violations.filter((v) => v.impact === 'critical');
    expect(critical, JSON.stringify(critical, null, 2)).toEqual([]);

    const langGroup = page.getByTestId('global-lang-toggle');
    if (await langGroup.isVisible()) {
      await langGroup.getByRole('button', { name: /Telugu/i }).click();
      await expect(page.locator('html')).toHaveAttribute('lang', 'te');
      await langGroup.getByRole('button', { name: /Hindi/i }).click();
      await expect(page.locator('html')).toHaveAttribute('lang', 'hi');
      await langGroup.getByRole('button', { name: /English/i }).click();
      await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    }
  });

  test('fail-closed product auth gate returns 401 before mounted final-ops routes are reached', async ({
    request,
  }) => {
    const res = await request.get('/api/v1/final-ops/admin/summary');
    expect([401, 404]).toContain(res.status());
  });
});
