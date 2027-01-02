import { expect, test, type Locator, type Page } from '@playwright/test';

type TargetLocale = 'en' | 'te' | 'hi' | 'ta' | 'kn';

interface LocaleSpec {
  code: TargetLocale;
  ariaPattern: RegExp;
  nativePattern: RegExp;
  requiredByBaseline: boolean;
}

const FIVE_LOCALE_MATRIX: readonly LocaleSpec[] = [
  { code: 'en', ariaPattern: /English/i, nativePattern: /^EN$/i, requiredByBaseline: true },
  { code: 'te', ariaPattern: /Telugu/i, nativePattern: /^తె$/, requiredByBaseline: true },
  { code: 'hi', ariaPattern: /Hindi/i, nativePattern: /^हि$/, requiredByBaseline: true },
  { code: 'ta', ariaPattern: /Tamil/i, nativePattern: /^(?:த|TA)$/i, requiredByBaseline: true },
  { code: 'kn', ariaPattern: /Kannada/i, nativePattern: /^(?:ಕ|KN)$/i, requiredByBaseline: true },
] as const;

const RAW_KEY_RE =
  /\b(?:wave[A-Z]|common|state|action|nav|auth|myShift|muster|city|csv|dpdp|kyc|qrCard|qrScan|geofence|archetype)\.[a-zA-Z0-9_.-]+\b/g;
const UNINTERPOLATED_PLACEHOLDER_RE =
  /\{\{[^}]+\}\}|\{(?:count|ref|name|n|total|amount|date|city|role|eta|percent)\}/g;
const MISSING_GLYPH_RE = /\uFFFD/g;

async function findLocaleToggle(page: Page, spec: LocaleSpec): Promise<Locator | null> {
  const mobileMenuBtn = page.getByTestId('mobile-menu-toggle');
  if (await mobileMenuBtn.isVisible()) {
    const mobileNav = page.getByTestId('mobile-nav');
    if (!(await mobileNav.isVisible())) {
      await mobileMenuBtn.click();
    }
    const byAria = mobileNav.getByRole('button', { name: spec.ariaPattern }).first();
    if ((await byAria.count()) > 0) return byAria;
    const byNative = mobileNav.getByRole('button', { name: spec.nativePattern }).first();
    if ((await byNative.count()) > 0) return byNative;
    return null;
  }

  const globalToggle = page.getByTestId('global-lang-toggle');
  if ((await globalToggle.count()) > 0 && (await globalToggle.isVisible())) {
    const byAria = globalToggle.getByRole('button', { name: spec.ariaPattern }).first();
    if ((await byAria.count()) > 0) return byAria;
    const byNative = globalToggle.getByRole('button', { name: spec.nativePattern }).first();
    if ((await byNative.count()) > 0) return byNative;
    return null;
  }

  const byRole = page.getByRole('button', { name: spec.ariaPattern }).first();
  if ((await byRole.count()) > 0 && (await byRole.isVisible())) return byRole;
  return null;
}

async function inspectRenderedLocaleCopy(page: Page, locale: TargetLocale) {
  // The language changes only after its asynchronous dictionary is ready.
  await expect(page.locator('html')).toHaveAttribute('lang', locale);
  await expect.poll(async () => (await page.locator('main').innerText()).trim().length).toBeGreaterThan(60);
  const snapshot = await page.evaluate(() => {
    const rootText = (document.querySelector('main')?.innerText || document.body.innerText || '').trim();
    const headerNavText = Array.from(document.querySelectorAll('header, nav'))
      .map((el) => el.textContent || '')
      .join(' ')
      .trim();

    return {
      htmlLang: document.documentElement.lang,
      combinedText: `${headerNavText}\n${rootText}`,
      mainLength: rootText.length,
    };
  });

  expect(snapshot.htmlLang, `Expected <html lang="${locale}">`).toBe(locale);
  expect(snapshot.mainLength, `Locale ${locale} must render non-empty visible copy`).toBeGreaterThan(60);

  const rawKeyMatches = snapshot.combinedText.match(RAW_KEY_RE) || [];
  expect(rawKeyMatches, `Locale ${locale} leaked raw i18n keys`).toEqual([]);

  const placeholderMatches = snapshot.combinedText.match(UNINTERPOLATED_PLACEHOLDER_RE) || [];
  expect(placeholderMatches, `Locale ${locale} leaked uninterpolated placeholders`).toEqual([]);

  const replacementGlyphs = snapshot.combinedText.match(MISSING_GLYPH_RE) || [];
  expect(replacementGlyphs, `Locale ${locale} rendered U+FFFD replacement glyph`).toEqual([]);

  if (locale !== 'en') {
    const nativeNav = { te: 'కార్యనిర్వాహక', hi: 'कार्यकारी', ta: 'நிர்வாகம்', kn: 'ಕಾರ್ಯನಿರ್ವಾಹಕ' }[locale];
    // The shipped dictionaries use locale-specific nav labels, not merely a native toggle.
    const optionalMobileMenu = page.getByTestId('mobile-menu-toggle');
    if (await optionalMobileMenu.isVisible() && !(await page.getByTestId('mobile-nav').isVisible())) {
      await optionalMobileMenu.click();
    }
    const nav = await optionalMobileMenu.isVisible() ? page.getByTestId('mobile-nav') : page.getByTestId('primary-nav');
    await expect(nav).toContainText(nativeNav);
  }
  return snapshot.combinedText;
}

test.describe('Wave V4 Polishing Preflight — 5-Locale Parity & Pan-India Neutrality', () => {
  test('EN / TE / HI shipped locales switch cleanly on /dev with localized nav, zero raw keys, and zero placeholders', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/dev');

    const englishCopy = await inspectRenderedLocaleCopy(page, 'en');

    for (const code of ['te', 'hi'] as const) {
      const spec = FIVE_LOCALE_MATRIX.find((s) => s.code === code)!;
      const btn = await findLocaleToggle(page, spec);
      expect(btn, `Expected ${code} toggle button to be visible on /dev`).not.toBeNull();
      await btn!.click();

      const localizedCopy = await inspectRenderedLocaleCopy(page, code);
      expect(localizedCopy).not.toBe(englishCopy);
    }

    const enBtn = await findLocaleToggle(page, FIVE_LOCALE_MATRIX[0]);
    await enBtn!.click();
    await inspectRenderedLocaleCopy(page, 'en');
  });

  test('All 5 locales (en, te, hi, ta, kn) expose switcher parity with zero raw keys or missing glyphs on desktop & 375x812', async ({
    page,
  }) => {
    for (const vp of [
      { width: 1440, height: 900 },
      { width: 375, height: 812 },
    ]) {
      await page.setViewportSize(vp);
      await page.goto('/dev');

      const missingSwitchers: TargetLocale[] = [];
      for (const spec of FIVE_LOCALE_MATRIX) {
        const btn = await findLocaleToggle(page, spec);
        if (!btn) {
          missingSwitchers.push(spec.code);
          continue;
        }
        await btn.click();
        await inspectRenderedLocaleCopy(page, spec.code);
      }

      expect(
        missingSwitchers,
        `5-locale rollout parity requires visible switches for all 5 locales [en, te, hi, ta, kn] at ${vp.width}x${vp.height}`
      ).toEqual([]);
    }
  });

  test('Pan-India city neutrality & INR/Asia-Kolkata defaults hold on / and Workspace Hub city readiness', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');

    const landingText = await page.locator('main').innerText();
    expect(landingText).toContain('INR · Asia/Kolkata');
    expect(landingText).not.toMatch(/\bUSD\b|America\/New_York/i);
    expect(landingText).not.toMatch(/\bVizag only\b|\bexclusively in Visakhapatnam\b/i);

    await page.goto('/dev');
    const hubButton = page.getByTestId('primary-nav').getByRole('button', { name: /Workspace Hub/i });
    await hubButton.click();
    // The Hub defaults to Bookings; inspect the actual city-readiness tab.
    await page.getByRole('tab', { name: 'City Readiness' }).click();

    for (const city of ['Visakhapatnam', 'Hyderabad', 'Chennai', 'Bengaluru']) {
      await expect(page.locator('main'), `Multi-city Pan-India registry must include ${city}`).toContainText(city);
    }
  });
});

test.describe('Lazy locale request lifecycle', () => {
  test.use({ serviceWorkers: 'block' });

  const tamilChunk = /\/(?:src\/i18n\/ta\.ts|assets\/ta-[^/]+\.js)(?:\?|$)/;
  const kannadaChunk = /\/(?:src\/i18n\/kn\.ts|assets\/kn-[^/]+\.js)(?:\?|$)/;

  test('Cold locale loading is deferred; last selection wins and survives reload', async ({ page }) => {
    let tamilRequests = 0;
    let kannadaRequests = 0;
    let releaseTamil!: () => void;
    const delayed = new Promise<void>(resolve => { releaseTamil = resolve; });
    await page.route(tamilChunk, async route => {
      tamilRequests++;
      await delayed;
      await route.continue();
    });
    await page.route(kannadaChunk, async route => {
      kannadaRequests++;
      await route.continue();
    });
    await page.goto('/dev');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    const tamil = await findLocaleToggle(page, FIVE_LOCALE_MATRIX[3]);
    expect(tamil).not.toBeNull();
    expect(tamilRequests).toBe(0);
    expect(kannadaRequests).toBe(0);
    await tamil!.click();
    await expect.poll(() => tamilRequests).toBe(1);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByRole('status').filter({ hasText: 'Loading Tamil' })).toBeVisible();
    const kannada = await findLocaleToggle(page, FIVE_LOCALE_MATRIX[4]);
    expect(kannada).not.toBeNull();
    await kannada!.click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'kn');
    expect(kannadaRequests).toBe(1);
    const finished = page.waitForResponse(response => tamilChunk.test(response.url()));
    releaseTamil();
    await finished;
    await expect(kannada!).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('html')).toHaveAttribute('lang', 'kn');
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', 'kn');
    expect(await page.evaluate(() => localStorage.getItem('atithiops.lang'))).toBe('kn');
  });

  test('Failed lazy chunk retains the active language and does not persist a false selection', async ({ page }) => {
    await page.route(tamilChunk, route => route.abort());
    await page.goto('/dev');
    const tamil = await findLocaleToggle(page, FIVE_LOCALE_MATRIX[3]);
    expect(tamil).not.toBeNull();
    await tamil!.click();
    await expect(page.getByRole('status').filter({ hasText: 'Could not load Tamil' })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(tamil!).toHaveAttribute('aria-pressed', 'false');
    expect(await page.evaluate(() => localStorage.getItem('atithiops.lang'))).toBe('en');
  });
  test('A failed feature bundle cannot activate a partially translated locale', async ({ page }) => {
    const featureChunk = /\/(?:src\/i18n\/feature\.ta\.ts|assets\/feature\.ta-[^/]+\.js)(?:\?|$)/;
    let featureRequests = 0;
    await page.route(featureChunk, async route => {
      featureRequests++;
      await route.abort();
    });
    await page.goto('/dev');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    expect(featureRequests).toBe(0);
    const tamil = await findLocaleToggle(page, FIVE_LOCALE_MATRIX[3]);
    expect(tamil).not.toBeNull();
    await tamil!.click();
    await expect.poll(() => featureRequests).toBe(1);
    await expect(page.getByRole('status').filter({ hasText: 'Could not load Tamil' })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(tamil!).toHaveAttribute('aria-pressed', 'false');
    expect(await page.evaluate(() => localStorage.getItem('atithiops.lang'))).toBe('en');
  });

});
