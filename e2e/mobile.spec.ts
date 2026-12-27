import { expect, test, type Page } from '@playwright/test';

test.use({ viewport: { width: 375, height: 812 } });

async function openMobileNavTab(page: Page, label: string) {
  const menuBtn = page.getByRole('button', { name: /Open menu/i });
  await expect(menuBtn).toBeVisible();
  const menuBox = await menuBtn.boundingBox();
  expect(menuBox, 'Mobile menu button bounding box').not.toBeNull();
  expect(menuBox!.height, 'Mobile menu button height >= 44px').toBeGreaterThanOrEqual(44);
  expect(menuBox!.width, 'Mobile menu button width >= 44px').toBeGreaterThanOrEqual(44);

  await menuBtn.click();
  const mobileNav = page.getByTestId('mobile-nav');
  await expect(mobileNav).toBeVisible();

  const targetBtn = mobileNav.getByRole('button', { name: label });
  await expect(targetBtn).toBeVisible();
  const targetBox = await targetBtn.boundingBox();
  expect(targetBox, `Mobile nav button "${label}" bounding box`).not.toBeNull();
  expect(targetBox!.height, `Mobile nav button "${label}" height >= 44px`).toBeGreaterThanOrEqual(44);
  expect(targetBox!.width, `Mobile nav button "${label}" width >= 44px`).toBeGreaterThanOrEqual(44);

  await targetBtn.click();
}

async function assertNoHorizontalOverflow(page: Page, contextLabel: string) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    metrics.scrollWidth,
    `${contextLabel}: horizontal overflow (${metrics.scrollWidth} > ${metrics.innerWidth + 1})`
  ).toBeLessThanOrEqual(metrics.innerWidth + 1);
}

async function assertPrimaryTouchTargets(page: Page, contextLabel: string) {
  const violations = await page.evaluate(() => {
    const selectors = ['button[role="tab"]', '[role="tablist"] button', 'header button', 'button[type="submit"]'];
    const seen = new Set<Element>();
    const bad: Array<{ text: string; width: number; height: number }> = [];
    for (const sel of selectors) {
      for (const el of document.querySelectorAll(sel)) {
        if (seen.has(el)) continue;
        seen.add(el);
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden') continue;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        if (rect.height < 44 || rect.width < 44) {
          bad.push({
            text: (el.textContent || el.getAttribute('aria-label') || el.tagName).trim().slice(0, 60),
            width: Math.round(rect.width * 100) / 100,
            height: Math.round(rect.height * 100) / 100,
          });
        }
      }
    }
    return bad;
  });
  expect(violations, `${contextLabel} primary button/tab touch targets < 44x44px`).toEqual([]);
}

test.describe('AtithiOps Wave T Mobile Viewport & Offline Recovery (375x812)', () => {
  test('zero horizontal overflow, >=44px primary buttons/tabs, offline->online recovery, zero uncaught errors', async ({
    page,
    context,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });

    await page.goto('/');
    await expect(page.getByRole('button', { name: 'AtithiOps' })).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Initial load');
    await assertPrimaryTouchTargets(page, 'Initial load');

    // Navigate to Live App (/api/v1)
    await openMobileNavTab(page, 'Live App (/api/v1)');
    await expect(page.locator('#product-email')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Live App (/api/v1)');
    await assertPrimaryTouchTargets(page, 'Live App (/api/v1)');

    // Navigate to Workspace Hub
    await openMobileNavTab(page, 'Workspace Hub');
    await expect(page.getByRole('tab', { name: /City Readiness/i })).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Workspace Hub');
    await assertPrimaryTouchTargets(page, 'Workspace Hub');

    // Offline -> Online recovery check
    await context.setOffline(true);
    await page.getByRole('tab', { name: /City Readiness/i }).click();
    await expect(page.getByText('ACTIVATION BLOCKED').first()).toBeVisible();

    await context.setOffline(false);
    await page.getByRole('tab', { name: /CSV Import/i }).click();
    await expect(page.getByTestId('csv-onboarding-panel')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Workspace Hub post-recovery');

    expect(pageErrors, `Uncaught page errors: ${pageErrors.join(' | ')}`).toEqual([]);
  });
});
