/**
 * AtithiOps V15.10 — 19-Category Accessibility & Compatibility Playwright Spec
 *
 * Covers Category 15 (Compatibility @compat) & Category 16 (Accessibility @a11y):
 *   1. WCAG 2.1 AA unique <nav aria-label> landmarks & 0 critical/serious axe violations
 *   2. Keyboard focus visibility across Tab navigation
 *   3. role="alert" / role="status" accessible feedback regions
 *   4. min-h-11 (>= 44px) touch targets on interactive controls (0 <44px regressions)
 *   5. Light Mode only (0 dark: Tailwind classes, html.dark === false)
 *   6. Zero horizontal overflow at 390x844 (mobile) & 1440x900 (desktop)
 *   7. tabular-nums alignment on numeric / KPI metrics
 *   8. Zero console.error and zero uncaught pageerror across visited routes
 */

import fs from 'node:fs';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const ROOT = process.cwd();

const V4_UI_FILES = [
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

const REPORT_AND_WORKER_PANELS = V4_UI_FILES.slice(2);

test.describe('V4-09 19-Category Accessibility & Compatibility Spec', () => {
  test('@a11y @compat static source contract: Light Mode only, min-h-11, role=alert/status, tabular-nums', () => {
    const darkClassRe = /(?:^|[\s"'`])dark:[a-z0-9:_-]+/i;
    const legacyClassRe = /\b(?:bg-white|text-slate-\d+|text-gray-\d+)\b/;
    const undersizedRe = /\bmin-h-\[(?:32|36|40)px\]/;

    for (const relPath of V4_UI_FILES) {
      const fullPath = path.join(ROOT, relPath);
      expect(fs.existsSync(fullPath), `Missing UI file ${relPath}`).toBe(true);
      const src = fs.readFileSync(fullPath, 'utf8');

      expect(darkClassRe.test(src), `dark: class forbidden in ${relPath}`).toBe(false);
      expect(legacyClassRe.test(src), `Legacy light-bg/slate/gray class forbidden in ${relPath}`).toBe(false);
      expect(undersizedRe.test(src), `Undersized <44px target forbidden in ${relPath}`).toBe(false);
      expect(src.includes('min-h-11'), `Expected min-h-11 touch target class in ${relPath}`).toBe(true);
    }

    // All operational worker & report panels expose role="alert" and role="status" live regions
    for (const relPath of REPORT_AND_WORKER_PANELS) {
      const src = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
      expect(src, `Expected role="alert" in ${relPath}`).toContain('role="alert"');
      expect(src, `Expected role="status" in ${relPath}`).toContain('role="status"');
    }

    // Landing & report KPI surfaces use tabular-nums for numeric alignment
    for (const relPath of [
      'src/views/V4PublicLandingPage.tsx',
      'src/components/V4AdminReportsPanel.tsx',
      'src/components/V4BuyerReportsPanel.tsx',
      'src/components/V4AgencyReportsPanel.tsx',
    ]) {
      const src = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
      expect(src, `Expected tabular-nums numeric alignment in ${relPath}`).toContain('tabular-nums');
    }
  });

  for (const vp of [
    { name: 'mobile-390x844', width: 390, height: 844 },
    { name: 'desktop-1440x900', width: 1440, height: 900 },
  ] as const) {
    test(`@compat @a11y viewport ${vp.name}: zero overflow, Light Mode, unique <nav aria-label>, 44px targets, tabular-nums, 0 console/pageerrors`, async ({
      browser,
      baseURL,
    }) => {
      const context = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
      });
      const page = await context.newPage();
      const consoleErrors: string[] = [];
      const pageErrors: string[] = [];

      page.on('pageerror', (err) => pageErrors.push(err.message));
      page.on('console', (msg) => {
        if (msg.type() === 'error') {
          consoleErrors.push(msg.text());
        }
      });

      // Static vite preview serves without API backend; return unauthenticated session envelope cleanly
      await page.route('**/api/v1/auth/session', (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ authenticated: false, user: null, csrfToken: null }),
        })
      );

      const targetBase = baseURL ?? 'http://127.0.0.1:4173';

      try {
        for (const route of ['/', '/buyer', '/agency', '/worker', '/dev'] as const) {
          await page.goto(`${targetBase}${route}`, { waitUntil: 'domcontentloaded' });
          await expect(page.locator('main:visible, [data-testid]:visible, #product-email:visible').first()).toBeVisible();

          // 1. Zero horizontal overflow & Light Mode DOM invariants
          const domState = await page.evaluate(() => ({
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
            hasDarkClassOnRoot: document.documentElement.classList.contains('dark'),
            darkUtilityCount: document.querySelectorAll('[class*="dark:"]').length,
          }));
          expect(
            domState.scrollWidth,
            `Horizontal overflow on ${route} at ${vp.name} (${domState.scrollWidth} > ${domState.innerWidth + 1})`
          ).toBeLessThanOrEqual(domState.innerWidth + 1);
          expect(domState.hasDarkClassOnRoot, `Unexpected html.dark on ${route}`).toBe(false);
          expect(domState.darkUtilityCount, `Unexpected dark: classes on ${route}`).toBe(0);

          // 2. WCAG 2.1 AA unique <nav aria-label> landmarks
          const navAudit = await page.evaluate(() => {
            const visibleNavs = Array.from(document.querySelectorAll('nav')).filter((el) => {
              const style = window.getComputedStyle(el);
              const rect = el.getBoundingClientRect();
              return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
            });
            const labels = visibleNavs.map((nav) => {
              const ariaLabel = nav.getAttribute('aria-label')?.trim() ?? '';
              const labelledBy = nav.getAttribute('aria-labelledby')?.trim() ?? '';
              return ariaLabel || (labelledBy ? `labelledby:${labelledBy}` : '');
            });
            return {
              navCount: visibleNavs.length,
              missingLabels: labels.filter((l) => l.length === 0).length,
              duplicateLabels: labels.length - new Set(labels.filter(Boolean)).size,
              labels,
            };
          });
          expect(navAudit.missingLabels, `Unlabelled <nav> on ${route}: ${JSON.stringify(navAudit)}`).toBe(0);
          expect(navAudit.duplicateLabels, `Duplicate <nav aria-label> on ${route}: ${JSON.stringify(navAudit)}`).toBe(0);

          // 3. >= 44px touch target audit on visible primary buttons / selects / form inputs
          const smallTargets = await page.evaluate(() => {
            const els = Array.from(document.querySelectorAll('button, select, input:not([type="hidden"])'));
            const bad: Array<{ tag: string; label: string; height: number }> = [];
            for (const el of els) {
              const style = window.getComputedStyle(el);
              const rect = el.getBoundingClientRect();
              if (style.display === 'none' || style.visibility === 'hidden') continue;
              if (rect.width === 0 || rect.height === 0) continue;
              if (rect.height < 44) {
                bad.push({
                  tag: el.tagName,
                  label: (el.getAttribute('aria-label') || el.textContent || el.id || '').trim().slice(0, 40),
                  height: Math.round(rect.height),
                });
              }
            }
            return bad;
          });
          expect(smallTargets, `Touch target < 44px on ${route} at ${vp.name}`).toEqual([]);

          // 4. tabular-nums check where numeric/KPI elements are present
          const tabularIssues = await page.evaluate(() => {
            const nodes = Array.from(document.querySelectorAll('.tabular-nums'));
            return nodes
              .filter((el) => {
                const style = window.getComputedStyle(el);
                return style.display !== 'none' && !style.fontVariantNumeric.includes('tabular-nums');
              })
              .map((el) => (el.textContent || '').trim().slice(0, 30));
          });
          expect(tabularIssues, `tabular-nums CSS mismatch on ${route}`).toEqual([]);

          // 5. Axe-core WCAG 2.1 AA scan (0 critical / 0 serious violations)
          const axe = await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
            .analyze();
          const severe = axe.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
          expect(severe, `WCAG 2.1 AA severe axe violations on ${route} (${vp.name})`).toEqual([]);
        }

        // 6. Keyboard focus visibility & role="alert" / role="status" live region check
        await page.goto(`${targetBase}/`, { waitUntil: 'domcontentloaded' });
        await expect(page.locator('main:visible').first()).toBeVisible();
        let visibleFocusObserved = false;
        for (let step = 0; step < 6; step += 1) {
          await page.keyboard.press('Tab');
          const focused = await page.evaluate(() => {
            const el = document.activeElement;
            if (!el || el === document.body || el === document.documentElement) return null;
            const style = window.getComputedStyle(el);
            const rect = el.getBoundingClientRect();
            const hasOutline = style.outlineStyle !== 'none' && parseFloat(style.outlineWidth || '0') > 0;
            const hasShadow = style.boxShadow !== 'none';
            const matchesFocusVisible = el.matches(':focus-visible');
            return {
              tag: el.tagName,
              visible: rect.width > 0 && rect.height > 0,
              indicator: hasOutline || hasShadow || matchesFocusVisible,
            };
          });
          if (focused && focused.visible && focused.indicator) {
            visibleFocusObserved = true;
            break;
          }
        }
        expect(visibleFocusObserved, `Keyboard Tab focus visibility not observed on / (${vp.name})`).toBe(true);

        // Verify role="alert" / role="status" presence in live rendered workspace/sign-in views
        await page.goto(`${targetBase}/dev`, { waitUntil: 'domcontentloaded' });
        const roleCount = await page.evaluate(
          () => document.querySelectorAll('[role="alert"], [role="status"]').length
        );
        expect(roleCount, 'Expected live role="alert" or role="status" landmark in DOM').toBeGreaterThan(0);

        expect(pageErrors, `Uncaught pageerrors (${vp.name}): ${pageErrors.join(' | ')}`).toEqual([]);
        expect(consoleErrors, `Console errors (${vp.name}): ${consoleErrors.join(' | ')}`).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }
});
