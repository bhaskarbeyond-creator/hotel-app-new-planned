import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

async function openNavTab(page: Page, desktopLabel: string) {
  const mobileMenuBtn = page.getByRole('button', { name: /Open menu/i });
  if (await mobileMenuBtn.isVisible()) {
    await mobileMenuBtn.click();
    await page.getByRole('navigation', { name: /Mobile navigation/i }).getByRole('button', { name: desktopLabel }).click();
  } else {
    await page.getByRole('navigation', { name: /Primary navigation/i }).getByRole('button', { name: desktopLabel }).click();
  }
}

test.describe('AtithiOps V14.40 E2E & Accessibility Smoke', () => {
  test('initial load, EN/తె/हि toggle, and 0 critical axe violations', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'AtithiOps' })).toBeVisible();

    const axeResults = await new AxeBuilder({ page }).analyze();
    const critical = axeResults.violations.filter((v) => v.impact === 'critical');
    expect(critical, JSON.stringify(critical, null, 2)).toEqual([]);

    // Switch EN -> తెలుగు -> हिन्दी -> EN
    const mobileMenuBtn = page.getByRole('button', { name: /Open menu/i });
    if (await mobileMenuBtn.isVisible()) {
      await mobileMenuBtn.click();
      await page.getByRole('navigation', { name: /Mobile navigation/i }).getByRole('button', { name: /Telugu/i }).click();
      await expect(page.getByRole('navigation', { name: /Mobile navigation/i }).getByRole('button', { name: 'వర్క్‌స్పేస్ హబ్' })).toBeVisible();
      await page.getByRole('navigation', { name: /Mobile navigation/i }).getByRole('button', { name: /Hindi/i }).click();
      await expect(page.getByRole('navigation', { name: /Mobile navigation/i }).getByRole('button', { name: 'वर्कस्पेस हब' })).toBeVisible();
      await page.getByRole('navigation', { name: /Mobile navigation/i }).getByRole('button', { name: /English/i }).click();
      await expect(page.getByRole('navigation', { name: /Mobile navigation/i }).getByRole('button', { name: 'Workspace Hub' })).toBeVisible();
    } else {
      const langGroup = page.getByTestId('global-lang-toggle');
      await langGroup.getByRole('button', { name: /Telugu/i }).click();
      await expect(page.getByRole('navigation', { name: /Primary navigation/i }).getByRole('button', { name: 'వర్క్‌స్పేస్ హబ్' })).toBeVisible();
      await langGroup.getByRole('button', { name: /Hindi/i }).click();
      await expect(page.getByRole('navigation', { name: /Primary navigation/i }).getByRole('button', { name: 'वर्कस्पेस हब' })).toBeVisible();
      await langGroup.getByRole('button', { name: /English/i }).click();
      await expect(page.getByRole('navigation', { name: /Primary navigation/i }).getByRole('button', { name: 'Workspace Hub' })).toBeVisible();
    }
  });

  test('Product Shell lazy tab exposes login validation & Tenant ID field', async ({ page }) => {
    await page.goto('/');
    await openNavTab(page, 'Live App (/api/v1)');

    await expect(page.locator('#product-email')).toBeVisible();
    await expect(page.locator('#product-tenant-id')).toBeVisible();
    await expect(page.locator('#product-password')).toBeVisible();

    const passwordRequired = await page.locator('#product-password').evaluate((el) => (el as HTMLInputElement).required);
    expect(passwordRequired).toBe(true);

    const axeResults = await new AxeBuilder({ page }).analyze();
    const critical = axeResults.violations.filter((v) => v.impact === 'critical');
    expect(critical, JSON.stringify(critical, null, 2)).toEqual([]);
  });

  test('Workspace Hub lazy tab shows ACTIVATION BLOCKED and parses CSV onboarding roster', async ({ page }) => {
    await page.goto('/');
    await openNavTab(page, 'Workspace Hub');

    await page.getByRole('tab', { name: /City Readiness/i }).click();
    await expect(page.getByText('ACTIVATION BLOCKED').first()).toBeVisible();

    await page.getByRole('tab', { name: /CSV Import/i }).click();
    await expect(page.getByTestId('csv-onboarding-panel')).toBeVisible();
    await expect(page.getByText(/Preview & normalize locally/i)).toBeVisible();

    const pasteBox = page.locator('#agency-csv-paste');
    await pasteBox.fill(
      [
        'Worker Name,WhatsApp Number,Skill,Zone',
        'Ravi Kumar,+91 98765 43210,Captain,Vizag',
        'Suresh Reddy,9123456789,Steward,Hyderabad',
        'Bad Row,123,Runner,Vizag',
        'Dup Ravi,09876543210,Captain,Vizag',
      ].join('\n')
    );

    await expect(page.getByTestId('csv-total-count')).toHaveText('4');
    await expect(page.getByTestId('csv-valid-count')).toHaveText('2');
    await expect(page.getByTestId('csv-invalid-count')).toHaveText('2');
    await expect(page.getByTestId('csv-duplicate-count')).toHaveText('1');
    await expect(page.getByRole('button', { name: /Download Normalized CSV/i })).toBeEnabled();

    const axeResults = await new AxeBuilder({ page }).analyze();
    const critical = axeResults.violations.filter((v) => v.impact === 'critical');
    expect(critical, JSON.stringify(critical, null, 2)).toEqual([]);
  });
});
