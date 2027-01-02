import fs from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const EXPECTED_OFFLINE_CONSOLE_ERROR =
  /Failed to load resource: net::ERR_(?:FAILED|CONNECTION_REFUSED)/i;

async function openNavTab(page: Page, desktopLabel: string) {
  const mobileMenuBtn = page.getByTestId('mobile-menu-toggle');
  if (await mobileMenuBtn.isVisible()) {
    if ((await mobileMenuBtn.getAttribute('aria-expanded')) !== 'true') {
      await mobileMenuBtn.click();
    }
    const mobileNav = page.getByTestId('mobile-nav');
    await expect(mobileNav).toBeVisible();
    await mobileNav.getByRole('button', { name: desktopLabel }).click();
  } else {
    await page.getByTestId('primary-nav').getByRole('button', { name: desktopLabel }).click();
  }
}

async function switchLanguage(page: Page, targetAria: RegExp) {
  const mobileMenuBtn = page.getByTestId('mobile-menu-toggle');
  if (await mobileMenuBtn.isVisible()) {
    if ((await mobileMenuBtn.getAttribute('aria-expanded')) !== 'true') {
      await mobileMenuBtn.click();
    }
    const mobileNav = page.getByTestId('mobile-nav');
    await expect(mobileNav).toBeVisible();
    await mobileNav.getByRole('button', { name: targetAria }).click();
    // Close drawer via locale-independent testid so underlying view remains interactive
    if ((await mobileMenuBtn.getAttribute('aria-expanded')) === 'true') {
      await mobileMenuBtn.click();
    }
  } else {
    await page.getByTestId('global-lang-toggle').getByRole('button', { name: targetAria }).click();
  }
}

test.describe('AtithiOps V14.46.1 Deep Stress Playwright E2E', () => {
  test('offline / aborted /api/v1 login fails honestly with zero fake success', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.route('**/api/v1/**', (route) => route.abort('failed'));

    await page.goto('/dev');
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
        // Ignore only expected offline/aborted network errors when API server is absent in static preview
        if (!EXPECTED_OFFLINE_CONSOLE_ERROR.test(text)) {
          consoleErrors.push(text);
        }
      }
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.route('**/api/v1/auth/session', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ authenticated: false, user: null, csrfToken: null }),
      })
    );

    await page.goto('/dev');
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

  test('CSV stress: malformed quotes fail honestly and exported formula-injection payload is escaped', async ({
    page,
  }) => {
    const dialogs: string[] = [];
    page.on('dialog', async (d) => {
      dialogs.push(d.message());
      await d.dismiss();
    });
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/dev');
    await openNavTab(page, 'Workspace Hub');
    await page.getByRole('tab', { name: /CSV Import/i }).click();
    await expect(page.getByTestId('csv-onboarding-panel')).toBeVisible();

    const pasteBox = page.locator('#agency-csv-paste');

    // 1. Malformed quote payload triggers honest error alert without crashing
    await pasteBox.fill('name,phone,role,city\n"Unclosed quote,9876543210,Captain,Vizag');
    await expect(page.getByRole('alert').first()).toBeVisible();

    // 2. Formula injection payload parses cleanly and escapes formulae on CSV export
    await pasteBox.fill(
      [
        'name,phone,role,city',
        "=CMD|' /C calc'!A0,9876543210,Captain,Vizag",
        '+SUM(1+1),9123456789,Steward,Hyderabad',
      ].join('\n')
    );
    await expect(page.getByTestId('csv-total-count')).toHaveText('2');
    const downloadBtn = page.getByRole('button', { name: /Download Normalized CSV/i });
    await expect(downloadBtn).toBeEnabled();

    const [download] = await Promise.all([page.waitForEvent('download'), downloadBtn.click()]);
    const downloadPath = await download.path();
    expect(downloadPath).toBeTruthy();
    const exportedCsv = fs.readFileSync(downloadPath as string, 'utf8');
    expect(exportedCsv).toContain("'=CMD|");
    expect(exportedCsv).toContain("'+SUM(1+1)");

    expect(dialogs).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('Multi-city policy packs AP-VIZAG-001 & TS-HYD-001 remain ACTIVATION BLOCKED across languages', async ({
    page,
  }) => {
    await page.goto('/dev');
    await openNavTab(page, 'Workspace Hub');
    await page.getByRole('tab', { name: /City Readiness/i }).click();

    // AP-VIZAG-001
    await expect(page.getByText(/AP-VIZAG-001/).first()).toBeVisible();
    await expect(page.getByText('ACTIVATION BLOCKED').first()).toBeVisible();
    const vizagBlockers = await page.getByTestId('policy-blocker-count').textContent();
    expect(vizagBlockers).toMatch(/[1-9]\d*/);

    // Switch language to Telugu and verify still blocked
    await switchLanguage(page, /Telugu/i);
    await expect(page.getByText(/ACTIVATION BLOCKED|యాక్టివేషన్ నిలిపివేయబడింది/i).first()).toBeVisible();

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
    await page.goto('/dev');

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
