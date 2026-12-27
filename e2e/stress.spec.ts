import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

async function openNavTab(page: Page, desktopLabel: string) {
  const mobileMenuBtn = page.getByRole('button', { name: /Open menu/i });
  if (await mobileMenuBtn.isVisible()) {
    await mobileMenuBtn.click();
    const mobileNav = page.getByTestId('mobile-nav');
    await expect(mobileNav).toBeVisible();
    await mobileNav.getByRole('button', { name: desktopLabel }).click();
  } else {
    await page.getByTestId('primary-nav').getByRole('button', { name: desktopLabel }).click();
  }
}

async function switchLanguage(page: Page, targetAria: RegExp) {
  const mobileMenuBtn = page.getByRole('button', { name: /Open menu/i });
  if (await mobileMenuBtn.isVisible()) {
    await mobileMenuBtn.click();
    const mobileNav = page.getByTestId('mobile-nav');
    await expect(mobileNav).toBeVisible();
    await mobileNav.getByRole('button', { name: targetAria }).click();
    // Close drawer so underlying view remains interactive
    const closeBtn = page.getByRole('button', { name: /Close menu/i });
    if (await closeBtn.isVisible()) {
      await closeBtn.click();
    }
  } else {
    await page.getByTestId('global-lang-toggle').getByRole('button', { name: targetAria }).click();
  }
}

test.describe('AtithiOps V14.46 Deep Stress Playwright E2E', () => {
  test('offline / aborted /api/v1 login fails honestly with zero fake success', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.route('**/api/v1/**', (route) => route.abort('failed'));

    await page.goto('/');
    await openNavTab(page, 'Live App (/api/v1)');

    await page.locator('#product-tenant-id').fill('11111111-1111-4111-8111-111111111111');
    await page.locator('#product-email').fill('ops@example.com');
    await page.locator('#product-password').fill('SynthPassword!123');
    await page.locator('form button[type="submit"]').first().click();

    await expect(page.getByRole('alert').first()).toBeVisible();
    // Must stay on login form (never fake authenticated dashboard)
    await expect(page.locator('#product-password')).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('rapid tab & EN -> తెలుగు -> हिन्दी -> EN switching stress produces zero console/page errors', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        // Ignore expected failed network fetch logs when offline API is absent in preview dist/
        if (!text.includes('Failed to load resource') && !text.includes('ERR_')) {
          consoleErrors.push(text);
        }
      }
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/');
    await expect(page.getByRole('button', { name: 'AtithiOps' })).toBeVisible();

    for (let cycle = 0; cycle < 2; cycle += 1) {
      await switchLanguage(page, /Telugu/i);
      await switchLanguage(page, /Hindi/i);
      await switchLanguage(page, /English/i);
    }

    await openNavTab(page, 'Workspace Hub');
    await expect(page.getByRole('tab', { name: /City Readiness/i })).toBeVisible();

    await openNavTab(page, 'Live App (/api/v1)');
    await expect(page.locator('#product-email')).toBeVisible();

    await openNavTab(page, 'Workspace Hub');
    await expect(page.getByRole('tab', { name: /CSV Import/i })).toBeVisible();

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test('CSV stress: malformed quotes and formula-injection payload handled safely with zero script execution', async ({
    page,
  }) => {
    const dialogs: string[] = [];
    page.on('dialog', async (d) => {
      dialogs.push(d.message());
      await d.dismiss();
    });
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/');
    await openNavTab(page, 'Workspace Hub');
    await page.getByRole('tab', { name: /CSV Import/i }).click();
    await expect(page.getByTestId('csv-onboarding-panel')).toBeVisible();

    const pasteBox = page.locator('#agency-csv-paste');

    // 1. Malformed quote payload triggers honest error alert without crashing
    await pasteBox.fill('name,phone,role,city\n"Unclosed quote,9876543210,Captain,Vizag');
    await expect(page.getByRole('alert').first()).toBeVisible();

    // 2. Formula injection payload parses cleanly without script execution or dialogs
    await pasteBox.fill(
      [
        'name,phone,role,city',
        "=CMD|' /C calc'!A0,9876543210,Captain,Vizag",
        '+SUM(1+1),9123456789,Steward,Hyderabad',
      ].join('\n')
    );
    await expect(page.getByTestId('csv-total-count')).toHaveText('2');
    await expect(page.getByRole('button', { name: /Download Normalized CSV/i })).toBeEnabled();

    expect(dialogs).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('Multi-city policy packs AP-VIZAG-001 & TS-HYD-001 remain ACTIVATION BLOCKED across languages', async ({
    page,
  }) => {
    await page.goto('/');
    await openNavTab(page, 'Workspace Hub');
    await page.getByRole('tab', { name: /City Readiness/i }).click();

    // AP-VIZAG-001
    await expect(page.getByText(/AP-VIZAG-001/).first()).toBeVisible();
    await expect(page.getByText('ACTIVATION BLOCKED').first()).toBeVisible();
    const vizagBlockers = await page.getByTestId('policy-blocker-count').textContent();
    expect(vizagBlockers).toMatch(/[1-9]\d*/);

    // Switch language to Telugu and verify still blocked
    await switchLanguage(page, /Telugu/i);
    await expect(page.getByText('ACTIVATION BLOCKED').first()).toBeVisible();

    // Switch back to English and verify TS-HYD-001
    await switchLanguage(page, /English/i);
    await page.getByRole('tab', { name: /HYD/i }).click();
    await expect(page.getByText(/TS-HYD-001/).first()).toBeVisible();
    await expect(page.getByText('ACTIVATION BLOCKED').first()).toBeVisible();
    const hydBlockers = await page.getByTestId('policy-blocker-count').textContent();
    expect(hydBlockers).toMatch(/[1-9]\d*/);
  });

  test('Mobile Pixel 5 axe-core reports 0 critical violations across Product Shell and Workspace Hub', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 393, height: 851 });
    await page.goto('/');

    await openNavTab(page, 'Live App (/api/v1)');
    await expect(page.locator('#product-email')).toBeVisible();
    const shellAxe = await new AxeBuilder({ page }).analyze();
    expect(
      shellAxe.violations.filter((v) => v.impact === 'critical'),
      'Critical axe violations on Product Shell (Pixel 5)'
    ).toEqual([]);

    await openNavTab(page, 'Workspace Hub');
    await expect(page.getByRole('tab', { name: /City Readiness/i })).toBeVisible();
    const hubAxe = await new AxeBuilder({ page }).analyze();
    expect(
      hubAxe.violations.filter((v) => v.impact === 'critical'),
      'Critical axe violations on Workspace Hub (Pixel 5)'
    ).toEqual([]);
  });
});
