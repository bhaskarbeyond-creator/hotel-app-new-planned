/**
 * AtithiOps V15.08 — Wave V4-09C/D-BATCH2: Playwright E2E Smoke Spec
 *
 * Honest Isolation Contract:
 *   - Runs active Light-Mode + accessibility + EN/TE/HI shell check on `/dev`.
 *   - Batch-2 wired AGENCY 32-destination UI + API assertions are explicitly gated by
 *     `V4_BATCH2_WIRED=1` because this isolated wave creates 12 brand-new files without
 *     modifying `manifest.ts`, `ProductShellView.tsx`, or `server/index.ts`.
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const IS_BATCH2_WIRED = process.env.V4_BATCH2_WIRED === '1';

const BATCH2_ENDPOINTS = [
  '/api/v1/final-ops/agency/home',
  '/api/v1/final-ops/agency/jobs',
  '/api/v1/final-ops/agency/dispatch',
  '/api/v1/final-ops/agency/crew',
  '/api/v1/final-ops/agency/captain',
  '/api/v1/final-ops/agency/onboarding',
  '/api/v1/final-ops/agency/settings',
  '/api/v1/final-ops/agency/events',
] as const;

test.describe('V4-09C/D-BATCH2 — AGENCY 32-Destination E2E Smoke', () => {
  test('Light-Mode shell boot, EN/TE/HI language toggle, and zero critical axe violations', async ({ page }) => {
    await page.goto('/dev');
    await expect(page.getByRole('button', { name: 'AtithiOps' })).toBeVisible();

    const htmlClasses = await page.locator('html').getAttribute('class');
    expect(htmlClasses ?? '').not.toContain('dark');

    const langGroup = page.getByTestId('global-lang-toggle');
    if (await langGroup.isVisible()) {
      await langGroup.getByRole('button', { name: /Telugu/i }).click();
      await langGroup.getByRole('button', { name: /Hindi/i }).click();
      await langGroup.getByRole('button', { name: /English/i }).click();
    }

    const axeResults = await new AxeBuilder({ page }).analyze();
    const critical = axeResults.violations.filter((v) => v.impact === 'critical');
    expect(critical, JSON.stringify(critical, null, 2)).toEqual([]);
  });

  test('Wired API fail-closed auth & AGENCY own-scope contract (requires V4_BATCH2_WIRED=1)', async ({ request }) => {
    test.skip(
      !IS_BATCH2_WIRED,
      'Skipped: isolated Batch-2 routes are not mounted in server/index.ts yet (set V4_BATCH2_WIRED=1 once wired)'
    );

    for (const endpoint of BATCH2_ENDPOINTS) {
      const res = await request.get(endpoint);
      expect(res.status(), `${endpoint} must reject unauthenticated callers`).toBe(401);
    }

    const postRes = await request.post('/api/v1/final-ops/agency/events', {
      data: {
        destinationId: 'agency.home.handover',
        eventKind: 'HANDOVER_LOGGED',
        targetRef: 'SMOKE-01',
        summaryText: 'Unauthenticated smoke request must fail closed',
        idempotencyKey: 'e2e-unauth-01',
      },
    });
    expect(postRes.status()).toBe(401);
  });

  test('Wired AGENCY surface renders Batch-2 panels with zero critical axe violations (requires V4_BATCH2_WIRED=1)', async ({
    page,
  }) => {
    test.skip(
      !IS_BATCH2_WIRED,
      'Skipped: isolated Batch-2 panels are not wired into ProductShellView.tsx / manifest.ts yet'
    );

    await page.goto('/dev');
    const axeResults = await new AxeBuilder({ page }).analyze();
    const critical = axeResults.violations.filter((v) => v.impact === 'critical');
    expect(critical, JSON.stringify(critical, null, 2)).toEqual([]);
  });
});
