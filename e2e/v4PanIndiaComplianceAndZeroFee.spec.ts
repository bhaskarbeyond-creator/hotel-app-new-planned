import { expect, test, type APIResponse } from '@playwright/test';

/**
 * AtithiOps V4 — Pan-India Coverage, ₹0 Worker Fee, Light Mode, WCAG 2.1 AA & i18n Contract Spec
 *
 * Scope & Snapshot Note:
 *   - Public UI checks target `E2E_BASE_URL` (default `http://127.0.0.1:4173` preview build).
 *   - Public catalog API checks target `E2E_API_BASE_URL` (default `http://127.0.0.1:4000`).
 *   - Currently `src/i18n/` ships 3 UI dictionaries (`en`, `te`, `hi`); Tamil (`ta`) and Kannada (`kn`)
 *     are validated opportunistically if mounted and tracked in `docs/STAGING_READINESS_CHECKLIST.md`.
 */

const UI_BASE_URL = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:4173';
const API_BASE_URL = process.env.E2E_API_BASE_URL ?? 'http://127.0.0.1:4000';

const DOTTED_RAW_KEY_PATTERNS: readonly RegExp[] = [
  /\b(?:app|nav|header|landing|executive|audit|commercial|product|hub)\.[a-z0-9_.-]+\b/,
  /\bundefined\b/i,
  /\bNaN\b/,
  /\[missing/i,
];

function assertSafePublicApiHeaders(response: APIResponse, label: string): void {
  const headers = response.headers();
  expect((headers['content-type'] ?? '').toLowerCase(), `${label}: Content-Type`).toMatch(
    /^application\/json\b/,
  );
  expect(headers['x-content-type-options']?.toLowerCase(), `${label}: nosniff`).toBe('nosniff');
  expect(headers['x-powered-by'], `${label}: X-Powered-By absent`).toBeUndefined();
}

test.describe('Public Pages: Light Mode, WCAG 2.1 AA, ₹0 Worker Fee & i18n', () => {
  test('landing page "/" enforces Light Mode only, WCAG landmarks, and ₹0 worker fee / direct DBT', async ({
    page,
  }) => {
    await page.goto(`${UI_BASE_URL}/`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

    // Light Mode only enforcement (no dark class active, light canvas luminance)
    const themeAudit = await page.evaluate(() => {
      const htmlEl = document.documentElement;
      const bodyEl = document.body;
      const htmlHasDark = htmlEl.classList.contains('dark');
      const bodyHasDark = bodyEl.classList.contains('dark');
      const darkPrefClasses = Array.from(document.querySelectorAll('[class*="dark:"]')).filter(
        (el) => {
          const style = window.getComputedStyle(el);
          return style.display !== 'none' && htmlHasDark;
        },
      ).length;

      const rootWrapper = bodyEl.firstElementChild ?? bodyEl;
      let bg = 'rgba(0, 0, 0, 0)';
      for (const el of [rootWrapper, bodyEl, htmlEl]) {
        const candidate = window.getComputedStyle(el).backgroundColor;
        if (candidate && candidate !== 'transparent' && !/^rgba\(\s*\d+,\s*\d+,\s*\d+,\s*0(?:\.0+)?\s*\)$/.test(candidate)) {
          bg = candidate;
          break;
        }
      }
      const match = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      const rgbSum = match ? Number(match[1]) + Number(match[2]) + Number(match[3]) : -1;

      return {
        htmlHasDark,
        bodyHasDark,
        darkPrefClasses,
        colorScheme: window.getComputedStyle(htmlEl).colorScheme,
        rgbSum,
      };
    });

    expect(themeAudit.htmlHasDark).toBe(false);
    expect(themeAudit.bodyHasDark).toBe(false);
    expect(themeAudit.darkPrefClasses).toBe(0);
    expect(themeAudit.colorScheme).not.toBe('dark');
    expect(themeAudit.rgbSum).toBeGreaterThan(600);

    // WCAG 2.1 AA landmarks & accessible names
    await expect(page.locator('header')).toBeVisible();
    await expect(page.locator('main')).toBeVisible();
    const h1Count = await page.locator('h1').count();
    expect(h1Count).toBe(1);

    const labeledNavs = await page.evaluate(() =>
      Array.from(document.querySelectorAll('nav')).map((nav) => ({
        ariaLabel: nav.getAttribute('aria-label')?.trim() ?? '',
        ariaLabelledBy: nav.getAttribute('aria-labelledby')?.trim() ?? '',
      })),
    );
    expect(labeledNavs.length).toBeGreaterThanOrEqual(1);
    for (const nav of labeledNavs) {
      expect(nav.ariaLabel.length > 0 || nav.ariaLabelledBy.length > 0).toBe(true);
    }

    // ₹0 worker fee forever & Direct Bank DBT honesty strip
    const honestyStrip = page.getByTestId('landing-honesty-strip');
    await expect(honestyStrip).toBeVisible();
    await expect(honestyStrip).toContainText('₹0 worker fee forever');
    await expect(honestyStrip).toContainText('No worker wallet');
    await expect(honestyStrip).toContainText('Direct bank DBT');

    // No raw i18n keys, NaN, or undefined in visible copy
    const bodyText = await page.locator('main').innerText();
    for (const pattern of DOTTED_RAW_KEY_PATTERNS) {
      expect(bodyText).not.toMatch(pattern);
    }
  });

  test('workbench "/dev" switches active Indian locales without broken keys and stays Light Mode', async ({
    page,
  }) => {
    await page.goto(`${UI_BASE_URL}/dev`, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('main')).toBeVisible();

    const isDarkActive = await page.evaluate(
      () =>
        document.documentElement.classList.contains('dark') ||
        document.body.classList.contains('dark'),
    );
    expect(isDarkActive).toBe(false);

    // Check desktop or mobile primary navigation landmark
    const mobileMenu = page.getByTestId('mobile-menu-toggle');
    const isMobile = await mobileMenu.isVisible();

    const localeMatchers: ReadonlyArray<{
      code: 'en' | 'te' | 'hi' | 'ta' | 'kn';
      buttonRegex: RegExp;
      required: boolean;
    }> = [
      { code: 'en', buttonRegex: /English/i, required: true },
      { code: 'te', buttonRegex: /Telugu/i, required: true },
      { code: 'hi', buttonRegex: /Hindi/i, required: true },
      // Opportunity checks for future ta / kn rollout:
      { code: 'ta', buttonRegex: /Tamil/i, required: false },
      { code: 'kn', buttonRegex: /Kannada/i, required: false },
    ];

    const globalToggle = page.getByTestId('global-lang-toggle');
    const hasGlobalToggle = (await globalToggle.count()) > 0;
    const scope = isMobile ? page : hasGlobalToggle ? globalToggle : page;
    if (isMobile) {
      await mobileMenu.click();
    }

    for (const loc of localeMatchers) {
      const btn = scope.getByRole('button', { name: loc.buttonRegex });
      const count = await btn.count();
      if (loc.required) {
        expect(count, `Required locale toggle missing for "${loc.code}"`).toBeGreaterThan(0);
      }
      if (count > 0 && (await btn.first().isVisible())) {
        await btn.first().click();
        await expect(btn.first()).toHaveAttribute('aria-pressed', 'true');
        const mainText = await page.locator('main').innerText();
        expect(mainText.trim().length).toBeGreaterThan(40);
        for (const bad of DOTTED_RAW_KEY_PATTERNS) {
          expect(mainText, `Broken copy detected under locale "${loc.code}"`).not.toMatch(bad);
        }
      }
    }

    if (isMobile && (await mobileMenu.isVisible())) {
      await mobileMenu.click();
    }
  });
});

test.describe('Public Catalog API: Pan-India Multi-City Coverage & ₹0 Worker Fee Contract', () => {
  test('GET /api/v1/public/catalog exposes multi-corridor Pan-India coverage and ₹0 worker fee', async ({
    request,
  }) => {
    const res = await request.get(`${API_BASE_URL}/api/v1/public/catalog`, {
      headers: { Accept: 'application/json' },
    });
    expect(res.status()).toBe(200);
    assertSafePublicApiHeaders(res, 'GET /api/v1/public/catalog');

    const body = (await res.json()) as {
      ok: boolean;
      data: {
        workerFeeGuarantee: { amountInr: number; amountPaise: string; permanentGuarantee: boolean };
        panIndiaCities: Array<{ code: string; corridor: string }>;
        destinations: Array<{ slug: string; panIndiaCoverage: boolean; singleCityLocked: boolean }>;
      };
    };

    expect(body.ok).toBe(true);
    expect(body.data.workerFeeGuarantee.amountInr).toBe(0);
    expect(body.data.workerFeeGuarantee.amountPaise).toBe('0');
    expect(body.data.workerFeeGuarantee.permanentGuarantee).toBe(true);

    expect(body.data.panIndiaCities.length).toBeGreaterThanOrEqual(16);
    const corridors = new Set(body.data.panIndiaCities.map((c) => c.corridor));
    for (const corridor of ['NORTH', 'WEST', 'SOUTH', 'EAST']) {
      expect(corridors.has(corridor), `Missing Pan-India corridor ${corridor}`).toBe(true);
    }

    expect(body.data.destinations.length).toBe(9);
    for (const dest of body.data.destinations) {
      expect(dest.panIndiaCoverage).toBe(true);
      expect(dest.singleCityLocked).toBe(false);
    }
  });

  test('GET /api/v1/public/catalog/public.overview.cities and zero-fee confirm Pan-India & direct DBT invariants', async ({
    request,
  }) => {
    const citiesRes = await request.get(
      `${API_BASE_URL}/api/v1/public/catalog/public.overview.cities`,
      { headers: { Accept: 'application/json' } },
    );
    expect(citiesRes.status()).toBe(200);
    assertSafePublicApiHeaders(citiesRes, 'GET public.overview.cities');
    const citiesPayload = (await citiesRes.json()) as {
      ok: boolean;
      data: {
        panIndiaCoverage: boolean;
        singleCityLocked: boolean;
        metadata: { cities: Array<{ code: string }> };
      };
    };
    expect(citiesPayload.ok).toBe(true);
    expect(citiesPayload.data.panIndiaCoverage).toBe(true);
    expect(citiesPayload.data.singleCityLocked).toBe(false);
    const codes = new Set(citiesPayload.data.metadata.cities.map((c) => c.code));
    for (const requiredCity of ['DELHI_NCR', 'MUMBAI', 'BENGALURU', 'HYDERABAD', 'KOLKATA', 'VISAKHAPATNAM']) {
      expect(codes.has(requiredCity), `Missing expected city code ${requiredCity}`).toBe(true);
    }

    const zeroFeeRes = await request.get(
      `${API_BASE_URL}/api/v1/public/catalog/public.overview.zero-fee`,
      { headers: { Accept: 'application/json' } },
    );
    expect(zeroFeeRes.status()).toBe(200);
    assertSafePublicApiHeaders(zeroFeeRes, 'GET public.overview.zero-fee');
    const zeroFeePayload = (await zeroFeeRes.json()) as {
      ok: boolean;
      data: {
        workerFeeGuarantee: { amountInr: number; amountPaise: string };
        metadata: { workerFeeInr: number; workerFeePaise: string; workerWalletDisabled: boolean };
      };
    };
    expect(zeroFeePayload.ok).toBe(true);
    expect(zeroFeePayload.data.workerFeeGuarantee.amountInr).toBe(0);
    expect(zeroFeePayload.data.workerFeeGuarantee.amountPaise).toBe('0');
    expect(zeroFeePayload.data.metadata.workerFeeInr).toBe(0);
    expect(zeroFeePayload.data.metadata.workerFeePaise).toBe('0');
    expect(zeroFeePayload.data.metadata.workerWalletDisabled).toBe(true);
  });
});
