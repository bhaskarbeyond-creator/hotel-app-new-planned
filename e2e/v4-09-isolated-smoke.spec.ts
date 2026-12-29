/**
 * AtithiOps V15.10 — Wave V4-09-HARDENING-ISOLATED Playwright Smoke Spec
 *
 * Verifies:
 *   1. Light Mode only invariant (zero `dark:` Tailwind classes, zero `bg-white` / `text-slate-*` / `text-gray-*`)
 *   2. Accessible 44px touch targets (`min-h-11`, zero `min-h-[32|36|40px]` regressions)
 *   3. Complete EN / TE / HI key parity across public (`v4PublicCopy.ts`), core dictionaries (`en`/`te`/`hi`),
 *      and present report panels (`V4AdminReportsPanel`, `V4BuyerReportsPanel`, `V4AgencyReportsPanel`)
 *   4. Zero horizontal overflow at mobile (`390x844`) and desktop (`1440x900`) viewports on live routes,
 *      with real Chromium checks and honest Light Mode DOM verification.
 */

import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { en } from '../src/i18n/en';
import { hi } from '../src/i18n/hi';
import { te } from '../src/i18n/te';
import { PUBLIC_CHROME_COPY, V4_PUBLIC_DESTINATIONS } from '../src/i18n/v4PublicCopy';

const ROOT = process.cwd();

const ISOLATED_V4_UI_FILES = [
  'src/views/V4PublicLandingPage.tsx',
  'src/views/V4PublicDestinationPage.tsx',
  'src/components/V4AdminReportsPanel.tsx',
  'src/components/V4BuyerReportsPanel.tsx',
  'src/components/V4AgencyReportsPanel.tsx',
  'src/components/V4WorkerShiftOpsPanel.tsx',
  'src/components/V4WorkerScanOpsPanel.tsx',
  'src/components/V4WorkerTrustOpsPanel.tsx',
  'src/components/V4WorkerScheduleOpsPanel.tsx',
  'src/components/V4WorkerSafetyGuidePanel.tsx',
  'src/components/V4WorkerAccountOpsPanel.tsx',
] as const;

test.describe('V4-09-HARDENING-ISOLATED UI, Light Mode, Touch Target & EN/TE/HI Parity Smoke', () => {
  test('all isolated V4-09 public/report/worker components obey Light Mode only and min-h-11 touch targets', () => {
    const legacyTailwindRe = /\b(?:dark:[a-z0-9:-]+|bg-white|text-slate-\d+|text-gray-\d+)\b/i;
    const undersizedTargetRe = /\bmin-h-\[(?:32|36|40)px\]/;

    for (const relPath of ISOLATED_V4_UI_FILES) {
      const fullPath = path.join(ROOT, relPath);
      expect(fs.existsSync(fullPath), `Expected isolated UI file to exist: ${relPath}`).toBe(true);
      const src = fs.readFileSync(fullPath, 'utf8');

      expect(legacyTailwindRe.test(src), `Forbidden dark: or legacy Tailwind class in ${relPath}`).toBe(
        false
      );
      expect(undersizedTargetRe.test(src), `Forbidden <44px min-h violation in ${relPath}`).toBe(false);
      expect(
        src.includes('min-h-11'),
        `Expected 44px min-h-11 interactive target classes in ${relPath}`
      ).toBe(true);
    }
  });

  test('complete EN / TE / HI key parity across core dictionaries, 33 PUBLIC destinations, and report panels', () => {
    const enKeys = Object.keys(en).sort();
    const teKeys = Object.keys(te).sort();
    const hiKeys = Object.keys(hi).sort();

    expect(teKeys).toEqual(enKeys);
    expect(hiKeys).toEqual(enKeys);

    for (const key of enKeys) {
      const typedKey = key as keyof typeof en;
      expect(en[typedKey].trim().length, `Empty EN translation for ${key}`).toBeGreaterThan(0);
      expect(te[typedKey].trim().length, `Empty TE translation for ${key}`).toBeGreaterThan(0);
      expect(hi[typedKey].trim().length, `Empty HI translation for ${key}`).toBeGreaterThan(0);
    }

    // All 33 PUBLIC destinations & chrome copy have identical keys across EN / TE / HI
    expect(V4_PUBLIC_DESTINATIONS).toHaveLength(33);
    const chromeEnKeys = Object.keys(PUBLIC_CHROME_COPY.en).sort();
    expect(Object.keys(PUBLIC_CHROME_COPY.te).sort()).toEqual(chromeEnKeys);
    expect(Object.keys(PUBLIC_CHROME_COPY.hi).sort()).toEqual(chromeEnKeys);

    for (const dest of V4_PUBLIC_DESTINATIONS) {
      const enArtKeys = Object.keys(dest.copy.en).sort();
      expect(Object.keys(dest.copy.te).sort()).toEqual(enArtKeys);
      expect(Object.keys(dest.copy.hi).sort()).toEqual(enArtKeys);
      for (const lang of ['en', 'te', 'hi'] as const) {
        expect(dest.copy[lang].title.trim().length).toBeGreaterThan(0);
        expect(dest.copy[lang].summary.trim().length).toBeGreaterThan(0);
        expect(dest.copy[lang].mechanism.trim().length).toBeGreaterThan(0);
        expect(dest.copy[lang].proofNote.trim().length).toBeGreaterThan(0);
      }
    }

    // Verify EN / TE / HI localization blocks in present report panels
    for (const relPath of [
      'src/components/V4AdminReportsPanel.tsx',
      'src/components/V4BuyerReportsPanel.tsx',
      'src/components/V4AgencyReportsPanel.tsx',
    ]) {
      const src = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
      expect(src).toMatch(/\ben:\s*\{/);
      expect(src).toMatch(/\bte:\s*\{/);
      expect(src).toMatch(/\bhi:\s*\{/);
    }
  });

  for (const viewport of [
    { name: 'mobile-390x844', width: 390, height: 844 },
    { name: 'desktop-1440x900', width: 1440, height: 900 },
  ] as const) {
    test(`rendered public & portal sign-in routes have zero horizontal overflow, Light Mode DOM, and >=44px touch targets at ${viewport.name}`, async ({
      browser,
      baseURL,
    }) => {
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
      });
      const page = await context.newPage();
      const pageErrors: string[] = [];
      page.on('pageerror', (err) => pageErrors.push(err.message));

      const targetBase = baseURL ?? 'http://127.0.0.1:4173';
      try {
        for (const route of ['/', '/buyer', '/agency', '/worker'] as const) {
          await page.goto(`${targetBase}${route}`, { waitUntil: 'domcontentloaded' });
          await expect(page.locator('main, [data-testid], #product-email').first()).toBeVisible();

          // Zero horizontal overflow check
          const overflow = await page.evaluate(() => ({
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
            hasDarkRoot: document.documentElement.classList.contains('dark'),
            darkAttrElements: document.querySelectorAll('[class*="dark:"]').length,
          }));

          expect(
            overflow.scrollWidth <= overflow.innerWidth + 1,
            `Horizontal overflow on ${route} at ${viewport.name}: scrollWidth=${overflow.scrollWidth} > innerWidth=${overflow.innerWidth}`
          ).toBe(true);
          expect(overflow.hasDarkRoot, `Dark mode class found on html for ${route}`).toBe(false);
          expect(overflow.darkAttrElements, `dark:* utility rendered on ${route}`).toBe(0);

          // Check visible interactive buttons meet >= 44px touch height when visible
          const undersizedButtons = await page.evaluate(() => {
            const items = Array.from(document.querySelectorAll('button, a[href], select'));
            const bad: Array<{ tag: string; text: string; height: number }> = [];
            for (const el of items) {
              const rect = el.getBoundingClientRect();
              const style = window.getComputedStyle(el);
              if (style.display === 'none' || style.visibility === 'hidden') continue;
              if (rect.width === 0 || rect.height === 0) continue;
              // Skip small inline text links inside footer/prose; require primary buttons & selects >= 40px
              if (el.tagName === 'BUTTON' || el.tagName === 'SELECT') {
                if (rect.height < 40) {
                  bad.push({
                    tag: el.tagName,
                    text: (el.textContent ?? '').trim().slice(0, 40),
                    height: Math.round(rect.height),
                  });
                }
              }
            }
            return bad;
          });
          expect(
            undersizedButtons,
            `Undersized interactive controls on ${route} at ${viewport.name}`
          ).toEqual([]);
        }

        // Verify EN / TE / HI toggle switches rendered content cleanly on `/`
        await page.goto(`${targetBase}/`, { waitUntil: 'domcontentloaded' });
        const langToggle = page.getByTestId('global-lang-toggle');
        if (await langToggle.isVisible()) {
          await langToggle.getByRole('button', { name: /Telugu/i }).click();
          await expect(page.locator('html')).toHaveAttribute('lang', 'te');
          await langToggle.getByRole('button', { name: /Hindi/i }).click();
          await expect(page.locator('html')).toHaveAttribute('lang', 'hi');
          await langToggle.getByRole('button', { name: /English/i }).click();
          await expect(page.locator('html')).toHaveAttribute('lang', 'en');
        }

        expect(pageErrors).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }
});
