import { expect, test, type Locator, type Page } from '@playwright/test';
import { NAVIGATION_MODULES_BY_SURFACE } from '../src/navigation/manifest';
import { getVisibleRailModules } from '../src/navigation/selectors';

/**
 * [V4-B1MOUNT] Batch 1 shell mount — real browser click-through of all 32 promoted WIRED destinations.
 *
 * Batch 1 (`226b3e6`) flipped 32 manifest rows from `planned` to `wired` and added the `BATCH1_MOUNTS`
 * allowlist to `src/views/ProductShellView.tsx`. Counting WIRED rows proves nothing about the shell: the
 * promotion is a three-way join (manifest row × mount map × lazy component), and every leg can rot on its own.
 * The static half of that contract runs without a browser in `server/v4Batch1MountContract.test.ts`; this spec
 * is the rendered half, in Chromium, against the built `dist/` preview.
 *
 * What the shell guarantees, and what is asserted here:
 *   - `batch1RailItems` (ProductShellView.tsx:2352-2361) adds a tab only when
 *     `dest.legacyTabId === dest.id && BATCH1_MOUNTS.get(dest.id)?.role === user.role`;
 *   - `batch1Mount` (ProductShellView.tsx:2382-2384, rendered at :3349) is gated again on
 *     `batch1RailItems.some(item => item.id === effectiveNavId)` and `batch1Mount.role === user.role`;
 *   - the mounted subtree lives inside `<div data-testid="batch1-live-destination"
 *     data-destination-id={effectiveNavId}>`, which is the ELSE branch of the generic
 *     `LazyPendingDestinationBlueprint` fallback — so that test id appearing is positive proof the
 *     destination mounted its OWN panel rather than the generic pending view.
 *
 * SESSION MODEL (deliberate, and the reason this spec is honest about its scope): the `live-api-e2e` job runs
 * the UI on :4173 and the API on :4000, and `vite.config.ts` declares no proxy for the preview server, while
 * the client fetches `/api/...` relatively (`src/views/ProductShellView.tsx:1286`,
 * `src/domain/productApiClient.ts`). No existing browser spec in this repository carries a cross-origin
 * session, so this spec installs one with `page.route()`: `GET /api/v1/auth/session` answers the real
 * `authenticatedSessionProbeSchema` shape for the role under test and every other `/api/**` call returns an
 * empty, schema-shaped payload. That makes the assertions about THE SHELL — role-scoped rail visibility, exact
 * legacyTabId resolution, lazy chunk mount, layout, and console cleanliness — and says nothing about whether a
 * panel's own endpoint returns correct data; those contracts belong to the live-API specs in
 * `playwright.live.config.ts`. Intercepting every `/api/` request also means no request 404s, so the
 * zero-console-error assertions below are not silently filtering anything.
 */

const BATCH1_DESTINATIONS = [
  'admin.disputes.arbitration',
  'admin.disputes.evidence-hashes',
  'admin.disputes.recovery-ledger',
  'admin.team-leads.escalations',
  'admin.tenants.provisioning',
  'admin.tenants.quotas',
  'admin.tenants.rollouts',
  'agency.disputes.appeals',
  'agency.disputes.evidence',
  'agency.disputes.history',
  'agency.disputes.sla',
  'agency.disputes.splits',
  'agency.onboarding.service-cities',
  'agency.settings.notifications',
  'agency.settings.profile',
  'agency.settings.team',
  'agency.settings.templates',
  'buyer.agencies.preferences',
  'buyer.agencies.restrictions',
  'buyer.settings.approvals',
  'buyer.settings.notifications',
  'buyer.settings.profile',
  'buyer.settings.team',
  'buyer.venues.assets',
  'buyer.venues.check-in-rules',
  'buyer.venues.map',
  'buyer.venues.multi-property',
  'buyer.venues.walkthrough',
  'buyer.venues.zones',
  'worker.appeals.evidence',
  'worker.appeals.resolved',
  'worker.appeals.sla',
] as const;

type Role = 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER';
const ROLES: readonly Role[] = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'];

/** `src/App.tsx:51-54` maps these standalone routes to the shell + a role hint. */
const ROUTE_BY_ROLE: Record<Role, string> = {
  ADMIN: '/admin',
  BUYER: '/buyer',
  AGENCY: '/agency',
  WORKER: '/worker',
};

/** Expected per-role tab counts from the promotion itself (also pinned in the contract test). */
const COUNT_BY_ROLE: Record<Role, number> = { ADMIN: 7, BUYER: 12, AGENCY: 10, WORKER: 3 };

import {
  DOCK,
  MORE_DIALOG,
  RAIL as SHARED_RAIL,
  closeDrawer,
  hasDestinationAffordance,
  selectDestination,
  expectNavSurface,
  expectTabsReachable,
  hasMoreDrawer,
} from './fixtures/v4ShellNav';

const RAIL = SHARED_RAIL;
const BATCH1_REGION = '[data-testid="batch1-live-destination"]';
/** `src/i18n/en.ts:403-404` — the LazyDestinationErrorBoundary's own copy. */
const BACK_TO_OVERVIEW = 'Back to overview';
const FAILED_TO_LOAD = 'Failed to load view.';

const GENERIC_PAYLOAD = {
  items: [],
  nextCursor: null,
  total: 0,
  audience: 'product-v1',
  persistenceMode: 'memory',
} as const;

function sessionProbe(role: Role): string {
  return JSON.stringify({
    authenticated: true,
    authMethod: 'cookie',
    csrfToken: `e2e-batch1-csrf-${role.toLowerCase()}`,
    audience: 'product-v1',
    persistenceMode: 'memory',
    expiresAt: new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString(),
    user: {
      sub: `usr_batch1_${role.toLowerCase()}`,
      tenantId: 'tnt_batch1_e2e',
      role,
      displayName: `Batch1 ${role} Operator`,
      propertyId: role === 'BUYER' ? 'prop_batch1_1' : null,
    },
  });
}

/**
 * Manifest truth for this surface: the promoted destinations with their exact rail labels. Read from the same
 * module the app imports, so the spec can never assert against a stale copy of the labels.
 */
function batch1RowsFor(surface: Role): Array<{ id: string; label: string }> {
  const rows: Array<{ id: string; label: string }> = [];
  for (const mod of NAVIGATION_MODULES_BY_SURFACE[surface]) {
    for (const dest of mod.destinations) {
      const id = String(dest.id);
      if (
        dest.legacyTabId === id &&
        dest.deliveryStatus === 'WIRED' &&
        dest.capabilityStatus === 'API_READY' &&
        (BATCH1_DESTINATIONS as readonly string[]).includes(id)
      ) {
        rows.push({ id, label: dest.label });
      }
    }
  }
  return rows;
}

async function installSession(page: Page, role: Role): Promise<void> {
  await page.route('**/api/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === '/api/v1/auth/session') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: sessionProbe(role) });
      return;
    }
    if (pathname === '/api/v1/auth/logout') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ loggedOut: true, persistenceMode: 'memory' }),
      });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(GENERIC_PAYLOAD) });
  });
}

/** Collect the two failure channels a mount regression shows up in, without filtering anything away. */
function attachFailureCollectors(page: Page): { consoleErrors: string[]; pageErrors: string[] } {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));
  return { consoleErrors, pageErrors };
}

/**
 * A Batch 1 tab is a `min-h-11` (44px) button inside `src/ui/AppShellRail.tsx`. Measured, not class-matched,
 * because a class that is present but overridden computes to a smaller target.
 */
async function expectTouchTarget(button: Locator, label: string): Promise<void> {
  const box = await button.boundingBox();
  expect(box, `rail button '${label}' must have a measurable box`).not.toBeNull();
  expect(box!.height, `rail button '${label}' height`).toBeGreaterThanOrEqual(43.5);
  expect(box!.width, `rail button '${label}' width`).toBeGreaterThanOrEqual(24);
}

/**
 * Open the shell as `role` and assert the navigation surface THIS viewport is supposed to have.
 *
 * CI #597 evidence: the `[desktop]` project passed every Batch 1 test in real Chromium on its first run, while
 * the `[mobile]` project failed - because the desktop sidebar is `hidden lg:flex`
 * (`src/views/ProductShellView.tsx:3229-3230`), so below 1024px it is present but not visible and a rail
 * `toBeVisible()` can never pass. Mobile is not broken; it uses `MobileBottomDock` plus a More drawer. Both
 * surfaces are now asserted through `e2e/fixtures/v4ShellNav.ts`, with identical exact-label tab resolution,
 * mount, touch-target and overflow checks on each viewport.
 */
async function openShellAs(page: Page, role: Role): Promise<void> {
  await installSession(page, role);
  await page.goto(ROUTE_BY_ROLE[role], { waitUntil: 'domcontentloaded' });
  await expectNavSurface(page, role);
}

test.describe('Batch 1 WIRED destinations mount in the real shell', () => {
  test.use({ serviceWorkers: 'block' });

  test('the fixture authenticates the shell: 32 promoted ids are known and no session means no rails', async ({
    page,
  }) => {
    const total = ROLES.reduce((sum, role) => sum + batch1RowsFor(role).length, 0);
    expect(total).toBe(32);

    // Fail closed: with an unauthenticated probe the shell must show no Batch 1 region at all.
    await page.route('**/api/**', async (route) => {
      const pathname = new URL(route.request().url()).pathname;
      const body =
        pathname === '/api/v1/auth/session'
          ? JSON.stringify({ authenticated: false, user: null, csrfToken: null })
          : JSON.stringify(GENERIC_PAYLOAD);
      await route.fulfill({ status: 200, contentType: 'application/json', body });
    });
    await page.goto(ROUTE_BY_ROLE.ADMIN, { waitUntil: 'domcontentloaded' });
    await expect(page.locator(BATCH1_REGION)).toHaveCount(0);
    await expect(page.locator(RAIL)).toHaveCount(0);
  });

  for (const role of ROLES) {
    test(`${role}: exactly its ${COUNT_BY_ROLE[role]} Batch 1 tabs render, and foreign-role tabs never do`, async ({
      page,
    }) => {
      const { consoleErrors, pageErrors } = attachFailureCollectors(page);
      await openShellAs(page, role);

      const mine = batch1RowsFor(role);
      expect(mine.length, `${role} promoted count`).toBe(COUNT_BY_ROLE[role]);

      // Replaces the old rail-only loop: resolves each tab through the sidebar on desktop and through the dock
      // / More drawer on mobile, and checks the foreign-role labels are absent from whichever surface opened.
      const foreign = ROLES.filter((other) => other !== role).flatMap((other) => batch1RowsFor(other));
      expect(foreign.length).toBe(32 - COUNT_BY_ROLE[role]);
      await expectTabsReachable(page, role, mine, foreign.map((row) => row.label));

      expect(pageErrors, `page errors as ${role}: ${pageErrors.join(' | ')}`).toEqual([]);
      expect(consoleErrors, `console errors as ${role}: ${consoleErrors.join(' | ')}`).toEqual([]);
    });
  }

  for (const role of ROLES) {
    test(`${role}: click-through mounts the exact destination panel, with >=44px targets and no page overflow`, async ({
      page,
    }, testInfo) => {
      const { consoleErrors, pageErrors } = attachFailureCollectors(page);
      // Both projects do real work: `desktop` measures the 1280 rail layout, `mobile` measures 375 directly.
      const desktop = testInfo.project.name === 'mobile' ? { width: 375, height: 812 } : { width: 1280, height: 900 };
      await page.setViewportSize(desktop);
      await openShellAs(page, role);
      const mine = batch1RowsFor(role);

      let tappedCount = 0;
      const unreachable: string[] = [];
      for (const { id, label } of mine) {
        // The worker's inline sheet is a real tap affordance, not a deep link or dock overflow.
        const result = await selectDestination(page, role, { id, label }, BATCH1_REGION);
        if (result.kind === 'unreachable') {
          expect(
            await hasDestinationAffordance(page, role, id),
            `${role}/${id}: reported unreachable but an affordance exists`
          ).toBe(false);
          await expect(
            page.locator(`${BATCH1_REGION}[data-destination-id="${id}"]`),
            `${role}/${id}: nothing may mount without a tap`
          ).toHaveCount(0);
          unreachable.push(id);
          continue;
        }
        tappedCount += 1;
        // Measured on the tab the user actually tapped (rail button on desktop, dock or drawer button on
        // mobile), never on the mounted panel: a panel-sized box would pass no matter how small the control is.
        expect(result.tabBox.height, `${role}/${label} [${result.mode}] tab height`).toBeGreaterThanOrEqual(43.5);
        expect(result.tabBox.width, `${role}/${label} [${result.mode}] tab width`).toBeGreaterThanOrEqual(24);

        // Exact resolution: the destination id itself must appear on the mount region. This div is the ELSE
        // branch of the generic LazyPendingDestinationBlueprint fallback, so its presence rules out the fallback.
        const region = page.locator(`${BATCH1_REGION}[data-destination-id="${id}"]`);
        await expect(region, `${role}/${id}: batch1 region must mount for this exact destination`).toBeVisible();
        await expect(
          page.locator(`${BATCH1_REGION}:not([data-destination-id="${id}"])`),
          `${role}/${id}: no other destination may stay mounted`,
        ).toHaveCount(0);

        // The lazy chunk resolved and the error boundary never fired.
        await expect(region.getByRole('button', { name: BACK_TO_OVERVIEW, exact: true })).toHaveCount(0);
        await expect(region.getByText(FAILED_TO_LOAD, { exact: false })).toHaveCount(0);

        // Real content, not an empty shell: a heading plus at least one interactive or labelled region.
        await expect(region.locator('h1, h2').first(), `${role}/${id}: panel heading`).toBeVisible();
        await expect(
          region.locator('[role="tablist"], section[aria-label], [data-testid^="v4-"]').first(),
          `${role}/${id}: panel must render destination UI`,
        ).toBeVisible();

        // Zero dark-mode-only utility leaked into the rendered markup.
        const darkClasses = await region.evaluate((root) => {
          const nodes = [root, ...Array.from(root.querySelectorAll('[class]'))];
          return nodes.filter((n) => ` ${n.getAttribute('class') ?? ''} `.includes('dark:')).length;
        });
        expect(darkClasses, `${role}/${id}: rendered markup carries dark:* classes`).toBe(0);

        // Mobile width: the shell must never create horizontal page overflow. The mount region is allowed its
        // own `overflow-x-auto` scroller by design; the document is not.
        if (desktop.width === 375) {
          await page.setViewportSize({ width: 375, height: 812 });
        }
        const overflow = await page.evaluate((width) => {
          const doc = document.documentElement;
          const offenders = Array.from(document.body.querySelectorAll<HTMLElement>('*'))
            .filter((el) => el.getBoundingClientRect().right > width + 1)
            .slice(0, 4)
            .map((el) => `${el.tagName.toLowerCase()}${el.getAttribute('data-testid') ? `[${el.getAttribute('data-testid')}]` : ''}`);
          return { scrollWidth: doc.scrollWidth, offenders };
        }, desktop.width);
        expect(
          overflow.scrollWidth,
          `${role}/${id}: horizontal page overflow at ${desktop.width}px (${overflow.offenders.join(', ') || 'no offending node'})`,
        ).toBeLessThanOrEqual(desktop.width);

        if (desktop.width === 1280) {
          // Prove the same destination survives the 375px reflow without unmounting or overflowing.
          await page.setViewportSize({ width: 375, height: 812 });
          await expect(region, `${role}/${id}: region must survive 375px`).toBeVisible();
          const narrow = await page.evaluate(() => document.documentElement.scrollWidth);
          expect(narrow, `${role}/${id}: overflow at 375px after reflow`).toBeLessThanOrEqual(375);
          await page.setViewportSize(desktop);
        }
      }

      // Every promoted WIRED destination now has a real tap affordance at either viewport.
      expect(tappedCount, `${role}: tapped every promoted destination`).toBe(mine.length);
      expect(unreachable, `${role}: no WIRED navigation gaps`).toEqual([]);

      expect(pageErrors, `${role} page errors: ${pageErrors.join(' | ')}`).toEqual([]);
      expect(consoleErrors, `${role} console errors: ${consoleErrors.join(' | ')}`).toEqual([]);
    });
  }

  /**
   * The 375px counterpart to the sidebar assertions above, and the test that CI #596/#597 needed: at mobile
   * widths the promoted tabs must be reachable through the shell's real mobile affordances - the bottom dock
   * plus its More drawer (`role="dialog"`), not the `hidden lg:flex` sidebar.
   */
  test('mobile 375px: the More drawer exposes every promoted tab for the roles that ship one', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile', 'desktop project asserts the sidebar rail instead');
    await page.setViewportSize({ width: 375, height: 812 });
    const { consoleErrors, pageErrors } = attachFailureCollectors(page);

    for (const role of ROLES) {
      await installSession(page, role);
      await page.goto(ROUTE_BY_ROLE[role], { waitUntil: 'domcontentloaded' });
      const dock = page.locator(DOCK);
      await expect(dock, `${role}: mobile dock must be visible at 375px`).toBeVisible();
      await expect(page.locator(RAIL).first(), `${role}: sidebar must stay hidden at 375px`).toBeHidden();

      const more = dock.getByRole('button', { name: 'More', exact: true });
      if (!(await hasMoreDrawer(role))) {
        // Shipped WORKER dock contract (also pinned in src/navigation/manifest.test.ts): four primaries and no
        // More entry, so no drawer. Asserting a drawer here would be asserting a feature the product removes.
        await expect(more, `${role}: dock must not offer More`).toHaveCount(0);
        await expect(page.locator(MORE_DIALOG)).toHaveCount(0);
        continue;
      }

      await expect(more, `${role}: dock must offer More`).toBeVisible();
      await expectTouchTarget(more, `${role}/More`);
      await expect(more).toHaveAttribute('aria-expanded', 'false');
      const controlledId = await more.getAttribute('aria-controls');
      expect(controlledId).toBeTruthy();
      await expect(page.locator(`[id="${controlledId}"]`)).toHaveCount(1);
      await more.click();

      const dialog = page.locator(MORE_DIALOG);
      const close = dialog.getByRole('button', { name: 'Close more menu', exact: true });
      await expect(dialog, `${role}: More must open the overflow drawer`).toBeVisible();
      await expect(dialog.getByText('More Sections', { exact: true })).toBeVisible();
      await expect(more).toHaveAttribute('aria-expanded', 'true');
      await expect(close).toBeFocused();

      // Every current WIRED target, not just the Batch 1 cohort, has a unique
      // enabled control on the real mobile dock or the open overflow dialog.
      const expectedTargets = NAVIGATION_MODULES_BY_SURFACE[role].flatMap((mod) => mod.destinations)
        .filter((dest) => dest.deliveryStatus === 'WIRED').map((dest) => dest.legacyTabId);
      const liveControls = await page.locator(`${DOCK} button[data-nav-id], ${MORE_DIALOG} button[data-nav-id]`)
        .evaluateAll((nodes) => nodes.map((node) => ({
          id: node.getAttribute('data-nav-id'),
          label: node.getAttribute('aria-label'),
          disabled: (node as HTMLButtonElement).disabled,
        })));
      expect(liveControls.filter((row) => row.id === '__more__')).toHaveLength(1);
      expect(liveControls.filter((row) => row.id === 'roadmap-browser')).toHaveLength(role === 'ADMIN' ? 1 : 0);
      const actualTargets = liveControls.filter((row) => row.id !== '__more__' && row.id !== 'roadmap-browser');
      expect(actualTargets.map((row) => row.id).sort()).toEqual([...expectedTargets].sort());
      expect(liveControls.filter((row) => row.disabled || !row.label)).toEqual([]);

      const checkMobileGeometry = async () => {
        const sizes = await page.locator(`${DOCK} button:visible, ${MORE_DIALOG} button:visible, ${MORE_DIALOG} summary:visible`)
          .evaluateAll((nodes) => nodes.map((node) => {
            const { width, height } = node.getBoundingClientRect();
            return { label: node.getAttribute('aria-label') ?? node.textContent, width, height };
          }));
        expect(sizes.length).toBeGreaterThan(4);
        for (const { label, width, height } of sizes) {
          expect(width, `${role}/${label} width`).toBeGreaterThanOrEqual(44);
          expect(height, `${role}/${label} height`).toBeGreaterThanOrEqual(44);
        }
      };
      await checkMobileGeometry();
      const comingSoon = dialog.getByTestId('more-coming-soon-section').locator('summary');
      if (await comingSoon.count()) {
        await comingSoon.click();
        await checkMobileGeometry();
      }

      // Escape works from within the dialog, not just while its opener is focused.
      await dialog.locator('button[data-nav-id]').first().focus();
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(more).toHaveAttribute('aria-expanded', 'false');
      await expect(more).toBeFocused();
      await more.click();
      await expect(close).toBeFocused();
      await close.click();
      await expect(dialog).toHaveCount(0);
      await expect(more).toBeFocused();
      await more.click();

      const mine = batch1RowsFor(role);
      for (const { id, label } of mine) {
        const tab = dialog.getByRole('button', { name: label, exact: true });
        await expect(tab, `${role}/${id}: promoted tab must be listed in the drawer`).toBeVisible();
        await expectTouchTarget(tab, `${role}/drawer/${label}`);
      }

      // Foreign-role copy must not leak into the drawer either, using the same exact-name rule as the rail.
      for (const other of ROLES.filter((x) => x !== role)) {
        for (const { label } of batch1RowsFor(other)) {
          await expect(
            dialog.getByRole('button', { name: label, exact: true }),
            `${label} must not appear in the ${role} drawer`
          ).toHaveCount(0);
        }
      }

      // Tapping a drawer tab must navigate AND collapse the drawer (handleShellNavSelect closes it).
      const first = mine[0];
      await dialog.getByRole('button', { name: first.label, exact: true }).click();
      await expect(page.locator(MORE_DIALOG)).toHaveCount(0);
      await expect(more).toHaveAttribute('aria-expanded', 'false');
      await expect(more).toBeFocused();
      await expect(
        page.locator(`${BATCH1_REGION}[data-destination-id="${first.id}"]`),
        `${role}/${first.id}: drawer tap must mount the exact destination`
      ).toBeVisible();
      const narrow = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(narrow, `${role}: drawer navigation must not introduce 375px overflow`).toBeLessThanOrEqual(375);

      // Re-open and close through the drawer's own control, so the close affordance is exercised too.
      await more.click();
      await expect(dialog).toBeVisible();
      await closeDrawer(page);
      await expect(more).toBeFocused();

      // The drawer is still usable at 1023px and is reset when the rail becomes visible.
      await more.click();
      await page.setViewportSize({ width: 1023, height: 812 });
      await expect(dialog).toBeVisible();
      await expect(page.locator(RAIL)).toBeHidden();
      await page.setViewportSize({ width: 1024, height: 812 });
      await expect(page.locator(RAIL)).toBeVisible();
      await expect(dialog).toHaveCount(0);
      await page.setViewportSize({ width: 375, height: 812 });
      await expect(more).toHaveAttribute('aria-expanded', 'false');
    }

    expect(pageErrors, `page errors: ${pageErrors.join(' | ')}`).toEqual([]);
    expect(consoleErrors, `console errors: ${consoleErrors.join(' | ')}`).toEqual([]);
  });
});

test.describe('WORKER mobile inline navigation sheet', () => {
  test.use({ serviceWorkers: 'block' });
  const rows = getVisibleRailModules('WORKER').flatMap((mod) => mod.destinations);
  test('all WIRED targets selectable at 375px; focus, tap size, exact mount and 1024px boundary', async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 375, height: 812 });
    await openShellAs(page, 'WORKER');
    const root = page.getByTestId('worker-mobile-navigation');
    const trigger = page.getByTestId('worker-mobile-sheet-toggle');
    const sheet = page.getByTestId('worker-mobile-sheet');
    await expect(page.locator(RAIL)).toBeHidden();
    await expect(page.locator(DOCK).getByRole('button', { name: 'More', exact: true })).toHaveCount(0);
    await expect(page.getByRole('dialog', { name: 'More workspace sections' })).toHaveCount(0);
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await expect(sheet).toBeHidden();
    await trigger.focus();
    await page.keyboard.press('Enter');
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await expect(sheet).toBeVisible();
    expect(await trigger.getAttribute('aria-controls')).toBe(await sheet.getAttribute('id'));
    await expect(sheet.getByRole('button')).toHaveCount(rows.length);
    expect(rows.length).toBeGreaterThan(4);
    const actualIds = await sheet.getByRole('button').evaluateAll((buttons) =>
      buttons.map((button) => button.getAttribute('data-testid')));
    expect(actualIds).toEqual(rows.map((dest) => 'worker-mobile-destination-' + dest.id));
    const sizes = await root.getByRole('button').evaluateAll((buttons) =>
      buttons.map((button) => {
        const box = button.getBoundingClientRect();
        return { width: box.width, height: box.height, label: button.getAttribute('aria-label') };
      }));
    expect(sizes.length).toBe(rows.length + 1);
    for (const size of sizes) {
      expect(size.width, size.label ?? '').toBeGreaterThanOrEqual(44);
      expect(size.height, size.label ?? '').toBeGreaterThanOrEqual(44);
    }
    expect(await root.evaluate((el) => [el, ...el.querySelectorAll('[class]')]
      .flatMap((node) => [...node.classList]).filter((token) => token.startsWith('dark:')))).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    await page.keyboard.press('Tab');
    await expect(sheet.getByRole('button').first()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await expect(sheet).toBeHidden();

    for (const dest of rows) {
      await trigger.click();
      const target = sheet.getByTestId('worker-mobile-destination-' + dest.id);
      await expect(target).toBeVisible();
      await expect(target).toHaveAccessibleName(dest.label);
      await target.click();
      await expect(sheet).toBeHidden();
      await expect(trigger).toBeFocused();
      // The actual shell dispatches promoted identifiers to their existing
      // Batch-N mounted region, not NOT_AVAILABLE or a fabricated screen.
      if (dest.legacyTabId === dest.id) {
        await expect(page.locator(`[data-testid^="batch"][data-testid$="-live-destination"][data-destination-id="${dest.id}"]`)).toBeVisible();
      }
      // For both legacy aliases and promotions, confirm the effective shell
      // selection (not a local button-only selection in the sheet).
      await trigger.click();
      await expect(target).toHaveAttribute('aria-current', 'page');
      await expect(sheet.locator('[aria-current="page"]')).toHaveCount(1);
      await trigger.click();
    }

    await page.setViewportSize({ width: 1023, height: 812 });
    await expect(trigger).toBeVisible();
    await trigger.click();
    await expect(sheet.getByRole('button')).toHaveCount(rows.length);
    await page.setViewportSize({ width: 1024, height: 812 });
    await expect(root).toBeHidden();
    await expect(page.locator(RAIL)).toBeVisible();
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });

  for (const role of ['ADMIN', 'BUYER', 'AGENCY'] as const) {
    test(`${role} has no WORKER disclosure or entries`, async ({ page }) => {
      await page.setViewportSize({ width: 375, height: 812 });
      await openShellAs(page, role);
      await expect(page.getByTestId('worker-mobile-navigation')).toHaveCount(0);
      await expect(page.getByTestId('worker-mobile-sheet-toggle')).toHaveCount(0);
      await expect(page.locator('[data-testid^="worker-mobile-destination-"]')).toHaveCount(0);
    });
  }

  test('unauthenticated worker route has no disclosure or entries', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.route('**/api/**', (route) => route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ authenticated: false, user: null, csrfToken: null }),
    }));
    await page.goto('/worker', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#product-email')).toBeVisible();
    await expect(page.getByTestId('worker-mobile-sheet-toggle')).toHaveCount(0);
  });
});
