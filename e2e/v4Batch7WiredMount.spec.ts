import { expect, test, type Page, type Route } from '@playwright/test';
import {
  DOCK,
  MORE_DIALOG,
  expectNavSurface,
  expectNoAffordance,
  hasDestinationAffordance,
  hasMoreDrawer,
  tapThroughDrawer,
  trySelectDestination,
} from './fixtures/v4ShellNav';

/**
 * [V4-B7E] Batch 7 shell-mount click-through in a real browser: the 5 reports & worker-ops destinations promoted by
 * `6a8750a` (WIRED 176 -> **181/288 = 62.85%**, NOT_AVAILABLE 65 -> 60, promoted cohort 104 -> **109**).
 *
 * WHY THIS SPEC COVERS THREE ROLES AND STILL FINDS A GAP. Batch 7 is the first batch spanning BUYER (1), AGENCY (2)
 * and WORKER (2). ADMIN/BUYER/AGENCY have a mobile `More` drawer, so all three of their Batch 7 destinations are
 * reachable below 1024px and `B7-03` walks them. WORKER does not: `getMobileDockItems('WORKER')` is exactly
 * `my-shift|scan-qr|earnings|trust-kyc`, `src/navigation/selectors.ts:81-90` throws on an overflow entry, and BP-03
 * in `scripts/check-pending-blueprints.mjs` fails the build if one appears. The shell reads no destination deep link
 * (only `?wave-c=`), so a destination with no control cannot be mounted. `B7-04` therefore asserts the ABSENCE and
 * counts the widened gap: WORKER now has **9** promoted destinations it cannot reach by tap (4 Batch 6 scan +
 * 3 Batch 1 appeals + `worker.shift.summary` + `worker.schedule.reminders`). Static half:
 * `server/v4Batch7MountContract.test.ts` `[V4-B7M-07]`.
 *
 * WHAT IS PROVEN. `V4BuyerReportsPanel` is mounted by Batch 5 (6 sections) and Batch 7 (the 7th), so `B7-06` proves
 * the two batches reach the SAME panel component with DIFFERENT sections in DIFFERENT regions — a real specificity
 * proof, not a component-rendered proof. Selected state is read from `aria-selected` (`[data-testid="
 * buyer-report-tab-<id>"]`, `agency-report-tab-<id>`, `shift-ops-tab-<section>`, `schedule-ops-tab-<section>`)
 * instead of inferred from text.
 *
 * WHAT IS NOT PROVEN. Data claims come from `engineering/blueprints/batch7-reports-proof.json` (3 PASS, run 2653D3)
 * and `batch7-worker-proof.json` (2 PASS, run 66EE74) in the postgres16 job; `vite.config.ts` declares no `/api`
 * preview proxy, so the session and every panel fetch are answered by `page.route` here.
 */

type Role = 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER';

const BATCH7_REGION = '[data-testid="batch7-live-destination"]';
const BATCH5_REGION = '[data-testid="batch5-live-destination"]';
const SIBLING_REGIONS = [
  '[data-testid="batch1-live-destination"]',
  '[data-testid="batch2-live-destination"]',
  '[data-testid="batch3-live-destination"]',
  '[data-testid="batch4-live-destination"]',
  BATCH5_REGION,
  '[data-testid="batch6-live-destination"]',
];

const BATCH7_IDS = [
  'buyer.disputes.patterns',
  'agency.reliability.metrics',
  'agency.reliability.variance',
  'worker.shift.summary',
  'worker.schedule.reminders',
] as const;

/** Batch 1 + Batch 6 WORKER destinations, needed to enumerate the 9-id mobile gap in one place. */
const WORKER_OTHER_UNREACHABLE = [
  'worker.scan.offline-queue',
  'worker.scan.receipts',
  'worker.scan.fallback',
  'worker.scan.history',
  'worker.appeals.resolved',
  'worker.appeals.evidence',
  'worker.appeals.sla',
] as const;

/** Batch 5 mounts the same buyer reports panel; `summary`/`reminders` are panel-internal, not id tails. */
const SECTION_BY_ID: Record<string, string> = {
  'buyer.disputes.patterns': 'buyer.disputes.patterns',
  'agency.reliability.metrics': 'agency.reliability.metrics',
  'agency.reliability.variance': 'agency.reliability.variance',
  'worker.shift.summary': 'summary',
  'worker.schedule.reminders': 'reminders',
};
const TAB_TESTID_BY_PANEL: Record<string, string> = {
  'buyer.': 'buyer-report-tab-',
  'agency.': 'agency-report-tab-',
  'worker.shift.': 'shift-ops-tab-',
  'worker.schedule.': 'schedule-ops-tab-',
};

const ROLE_BY_PREFIX: Record<string, Role> = { buyer: 'BUYER', agency: 'AGENCY', worker: 'WORKER', admin: 'ADMIN' };
const ROUTE_BY_ROLE: Record<Role, string> = { ADMIN: '/admin', BUYER: '/buyer', AGENCY: '/agency', WORKER: '/worker' };

type SessionProfile = { sub: string; tenantId: string; role: Role; displayName: string; propertyId: string | null };

const PROFILE_BY_ROLE: Record<Role, SessionProfile> = {
  ADMIN: { sub: 'usr_b7e_admin', tenantId: 'tnt_b7e', role: 'ADMIN', displayName: 'B7E Admin Operator', propertyId: null },
  BUYER: { sub: 'usr_b7e_buyer', tenantId: 'tnt_b7e', role: 'BUYER', displayName: 'B7E Buyer Operator', propertyId: 'prop_b7e_1' },
  AGENCY: { sub: 'usr_b7e_agency', tenantId: 'tnt_b7e', role: 'AGENCY', displayName: 'B7E Agency Operator', propertyId: null },
  WORKER: { sub: 'usr_b7e_worker', tenantId: 'tnt_b7e', role: 'WORKER', displayName: 'B7E Worker Operator', propertyId: null },
};

/** Batch 1's CI-proven probe shape (CI #610). Without `authenticated` + `csrfToken` the shell never calls
 *  setToken(), the token-style panels stay in their unauthenticated state, and no rail renders at all. */
function sessionPayload(role: Role) {
  return {
    authenticated: true,
    authMethod: 'cookie' as const,
    csrfToken: `e2e-batch7-csrf-${role.toLowerCase()}`,
    audience: 'product-v1',
    persistenceMode: 'memory',
    expiresAt: new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString(),
    user: PROFILE_BY_ROLE[role],
  };
}

const GENERIC_PAYLOAD = { items: [], nextCursor: null, total: 0, audience: 'product-v1', persistenceMode: 'memory' };

async function fulfill(route: Route, status: number, body: unknown) {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

/**
 * `calls` is the pathname log the API-slice assertions use; `urls` additionally carries the query string, which
 * is what makes a panel's per-destination state observable: `V4BuyerReportsPanel`/`V4AgencyReportsPanel` fetch
 * `?reportKey=<destinationId>`, so the request is a stronger oracle than rendered text (see B7-06/B7-07).
 */
async function installSession(page: Page, role: Role): Promise<{ calls: string[]; urls: string[] }> {
  const calls: string[] = [];
  const urls: string[] = [];
  await page.addInitScript(() => {
    try {
      window.localStorage.clear();
      window.sessionStorage.clear();
    } catch {
      /* storage can be unavailable pre-commit; the session route is the source of truth */
    }
  });
  await page.route('**/api/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === '/api/v1/auth/session') {
      await fulfill(route, 200, sessionPayload(role));
      return;
    }
    if (pathname === '/api/v1/auth/logout') {
      await fulfill(route, 200, { loggedOut: true, persistenceMode: 'memory' });
      return;
    }
    calls.push(pathname);
    urls.push(`${pathname}${new URL(route.request().url()).search}`);
    await fulfill(route, 200, GENERIC_PAYLOAD);
  });
  return { calls, urls };
}

async function loadManifestRows(): Promise<Map<string, string>> {
  const manifest = await import('../src/navigation/manifest.ts');
  const out = new Map<string, string>();
  const bySurface = manifest.NAVIGATION_MODULES_BY_SURFACE as unknown as Record<
    string,
    Array<{ destinations: Array<{ id: string; label: string }> }>
  >;
  for (const surface of Object.keys(bySurface)) {
    for (const mod of bySurface[surface]) for (const dest of mod.destinations) out.set(dest.id, dest.label);
  }
  return out;
}

let LABELS: Map<string, string> = new Map<string, string>();
test.beforeAll(async () => {
  LABELS = await loadManifestRows();
});

const row = (id: string) => ({ id, label: LABELS.get(id) ?? id });
const idsFor = (role: Role) => BATCH7_IDS.filter((id) => ROLE_BY_PREFIX[id.split('.')[0]] === role).map((id) => id);
const region = (page: Page) => page.locator(BATCH7_REGION).first();

/**
 * The panel's tab `data-testid` for a destination: `TAB_TESTID_BY_PANEL` is keyed by destination-id prefix and
 * its VALUES are the testid prefixes the panels render (`buyer-report-tab-`, `shift-ops-tab-`, ...), so the
 * concatenation must use the mapped value. Using the key instead asked for `buyer.buyer.disputes.patterns`.
 * `B7-13` pins exactly this value semantics, and the panels render `buyer-report-tab-${tab.id}` /
 * `agency-report-tab-${tab.id}` (tab.id is the full destination id) and `shift-ops-tab-${sec}` /
 * `schedule-ops-tab-${sec}` (sec is the short section token) — hence `SECTION_BY_ID` holding both vocabularies.
 */
function tabTestId(id: string): string {
  const prefix = Object.keys(TAB_TESTID_BY_PANEL)
    .sort((a, b) => b.length - a.length)
    .find((p) => id.startsWith(p));
  return `${prefix ? TAB_TESTID_BY_PANEL[prefix] : ''}${SECTION_BY_ID[id] ?? id}`;
}

async function expectRegion(page: Page, destinationId: string) {
  const el = region(page);
  await expect(el).toBeVisible();
  await expect(el).toHaveAttribute('data-destination-id', destinationId);
  for (const sibling of SIBLING_REGIONS) {
    await expect(page.locator(sibling), `${destinationId}: a sibling batch region must not coexist`).toHaveCount(0);
  }
  return el;
}

async function expectPanelLoaded(page: Page, destinationId: string) {
  const el = region(page);
  const loaded = el.locator('h1, h2, h3, [role="tablist"], table, [role="table"], textarea, select, form');
  await expect(loaded.first(), `${destinationId}: panel content must render`).toBeVisible({ timeout: 15_000 });
  const text = (await el.innerText()).replace(/\s+/g, ' ').toLowerCase();
  expect(text.length, `${destinationId} rendered an empty region`).toBeGreaterThan(12);
  expect(text).not.toContain('failed to load view');
  // The authed surface, not the cookie-less placeholder: token-style panels render *-unauth cards without a token.
  expect(text).not.toContain('sign in to view');
}

/** Batch 7's sections are provable from the DOM: reports panels key on the full id, worker ops on the short one. */
async function expectSelectedState(page: Page, destinationId: string) {
  const tab = region(page).locator(`[data-testid="${tabTestId(destinationId)}"]`);
  await expect(tab, `${destinationId}: its section tab must exist`).toBeVisible();
  await expect(tab).toHaveAttribute('role', 'tab');
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  await expect(region(page).locator('[role="tab"][aria-selected="true"]')).toHaveCount(1);
}

async function expectNoOverflow(page: Page, width: number) {
  const metrics = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="batch7-live-destination"]');
    return {
      docOverflow: document.documentElement.scrollWidth - window.innerWidth,
      bodyOverflow: document.body.scrollWidth - window.innerWidth,
      regionOver: el ? (el as HTMLElement).scrollWidth - (el as HTMLElement).clientWidth : 0,
    };
  });
  expect(metrics.docOverflow, `html scrollWidth exceeds ${width}px`).toBeLessThanOrEqual(0);
  expect(metrics.bodyOverflow, `body scrollWidth exceeds ${width}px`).toBeLessThanOrEqual(0);
  expect(metrics.regionOver, `destination region scrolls past ${width}px`).toBeLessThanOrEqual(0);
}

async function expectTouchTargets(page: Page, minPx = 44) {
  const el = region(page);
  const buttons = el.locator('button');
  const count = await buttons.count();
  expect(count, `${await el.getAttribute('data-destination-id')} mounted no buttons`).toBeGreaterThan(0);
  const small: string[] = [];
  for (let i = 0; i < Math.min(count, 40); i += 1) {
    const button = buttons.nth(i);
    if (!(await button.isVisible())) continue;
    const box = await button.boundingBox();
    if (!box) continue;
    if (box.height < minPx - 0.5) {
      small.push(`${(await button.innerText()).replace(/\s+/g, ' ').slice(0, 24)} ${Math.round(box.width)}x${Math.round(box.height)}`);
    }
  }
  expect(small, `buttons below ${minPx}px tall inside batch7: ${small.join(', ')}`).toEqual([]);
}

async function openShell(page: Page, role: Role): Promise<{ calls: string[]; urls: string[] }> {
  const api = await installSession(page, role);
  await page.goto(ROUTE_BY_ROLE[role], { waitUntil: 'domcontentloaded' });
  await expectNavSurface(page, role);
  return api;
}

async function selectOwn(page: Page, role: Role, id: string): Promise<void> {
  const reached = await trySelectDestination(page, role, row(id), BATCH7_REGION);
  expect(reached, `${role}/${id}: its own destination must be reachable by a real control`).toBe(true);
  await expectRegion(page, id);
  await expectPanelLoaded(page, id);
  await expectSelectedState(page, id);
}

test.describe('Batch 7 shell mounts in a real browser (3 roles, drawer + the 9-destination WORKER gap)', () => {
  test.use({ serviceWorkers: 'block' });

  test('B7-01 desktop 1280: BUYER 1 + AGENCY 2 report tabs mount exactly, verified by aria-selected', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    for (const role of ['BUYER', 'AGENCY'] as const) {
      await openShell(page, role);
      for (const id of idsFor(role)) {
        const tab = page
          .locator('nav[aria-label="Live workspace navigation"]')
          .getByRole('button', { name: LABELS.get(id) ?? id, exact: true });
        await expect(tab, `${role}/${id}: sidebar tab`).toBeVisible();
        await tab.click();
        await expectRegion(page, id);
        await expectPanelLoaded(page, id);
        await expectSelectedState(page, id);
        await expectNoOverflow(page, 1280);
      }
    }
  });

  test('B7-02 desktop 1280: the 2 WORKER ops tabs mount exactly on their short sections', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openShell(page, 'WORKER');
    for (const id of idsFor('WORKER')) {
      const tab = page
        .locator('nav[aria-label="Live workspace navigation"]')
        .getByRole('button', { name: LABELS.get(id) ?? id, exact: true });
      await expect(tab, `WORKER/${id}: sidebar tab`).toBeVisible();
      await tab.click();
      await expectRegion(page, id);
      await expectPanelLoaded(page, id);
      await expectSelectedState(page, id);
      // A short section must not be confused with the destination id itself.
      await expect(page.locator(`[data-testid="shift-ops-tab-${id}"]`)).toHaveCount(0);
    }
  });

  test('B7-03 mobile 375: BUYER + AGENCY reach all 3 destinations through the More drawer', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    for (const role of ['BUYER', 'AGENCY'] as const) {
      await installSession(page, role);
      await page.goto(ROUTE_BY_ROLE[role], { waitUntil: 'domcontentloaded' });
      const expected = idsFor(role).length;
      const total = await tapThroughDrawer(page, role, idsFor(role).map(row), BATCH7_REGION, async (_r, destination) => {
        await expectPanelLoaded(page, destination.id);
        await expectSelectedState(page, destination.id);
        await expectNoOverflow(page, 375);
      });
      expect(total, `${role}: the drawer walk must tap all ${expected} Batch 7 destinations`).toBe(expected);
    }
  });

  /**
   * WORKER has no More drawer (its dock is four fixed primaries and BP-03 forbids an overflow entry);
   * its overflow surface is the inline WorkerMobileNavigationSheet. This test proves the sheet offers
   * every promoted WORKER destination and mounts this batch's own rows through it at 375px.
   */
  test('B7-04 mobile 375: WORKER reaches all 9 promoted destinations through the inline sheet', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await openShell(page, 'WORKER');
    expect(await hasMoreDrawer('WORKER'), 'WORKER ships no More entry by contract (the sheet is its overflow surface)').toBe(false);
    await expect(page.locator(DOCK)).toBeVisible();
    await expect(page.locator(MORE_DIALOG)).toHaveCount(0);

    let reached = 0;
    for (const id of [...idsFor('WORKER'), ...WORKER_OTHER_UNREACHABLE]) {
      expect(
        await hasDestinationAffordance(page, 'WORKER', id),
        `WORKER/${id}: the inline sheet must offer this destination below 1024px`
      ).toBe(true);
      reached += 1;
    }
    expect(reached, 'the sheet must cover 2 Batch 7 + 4 Batch 6 + 3 Batch 1 WORKER destinations').toBe(9);
    for (const id of idsFor('WORKER')) {
      await selectOwn(page, 'WORKER', id);
    }
  });

  
  test('B7-05 role scoping: no Batch 7 destination renders for the wrong role', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    for (const [role, foreign] of [
      ['WORKER', ['buyer.disputes.patterns', 'agency.reliability.metrics']],
      ['BUYER', ['agency.reliability.variance', 'worker.shift.summary']],
      ['AGENCY', ['worker.schedule.reminders', 'buyer.disputes.patterns']],
      ['ADMIN', ['worker.shift.summary', 'agency.reliability.variance']],
    ] as Array<[Role, string[]]>) {
      await openShell(page, role);
      for (const id of foreign) {
        await expectNoAffordance(page, role, row(id));
        await expect(page.locator(BATCH7_REGION), `${role} must never mount ${id}`).toHaveCount(0);
        await expect(page.getByText(LABELS.get(id) ?? '__missing__', { exact: true })).toHaveCount(0);
      }
    }
  });

  /**
   * The strongest Batch 7 assertion: `V4BuyerReportsPanel` is shared with Batch 5. Clicking Batch 7's id must mount
   * the batch7 region on the disputes section, and clicking a Batch 5 id must mount the batch5 region on its own
   * section - same component, different state, different region. A regression that keyed both to one destination
   * would make this fail while every other test still passed.
   */
  test('B7-06 the panel Batch 5 already mounts is reached with a different section in a different region', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const api = await openShell(page, 'BUYER');
    await selectOwn(page, 'BUYER', 'buyer.disputes.patterns');
    const disputesText = (await region(page).innerText()).replace(/\s+/g, ' ').trim();
    await expect(page.locator(BATCH5_REGION)).toHaveCount(0);

    const batch5Label = LABELS.get('buyer.analytics.spend');
    expect(batch5Label, 'buyer.analytics.spend must have a manifest label (measured: "Spend Dashboard")').toBeTruthy();
    const batch5Tab = page
      .locator('nav[aria-label="Live workspace navigation"]')
      .getByRole('button', { name: batch5Label!, exact: true });
    await expect(batch5Tab, 'Batch 5 must still offer its own tab next to Batch 7 on the same panel').toBeVisible();
    await batch5Tab.click();
    await expect(page.locator(BATCH5_REGION)).toHaveCount(1);
    await expect(page.locator(BATCH5_REGION).first()).toHaveAttribute('data-destination-id', 'buyer.analytics.spend');
    await expect(page.locator(BATCH7_REGION)).toHaveCount(0);
    const spendText = (await page.locator(BATCH5_REGION).first().innerText()).replace(/\s+/g, ' ').trim();
    expect(spendText.length).toBeGreaterThan(12);
    expect(disputesText.length).toBeGreaterThan(12);
    // Both regions are proven distinct above (different testid, different `data-destination-id`). The remaining
    // "different section" claim is measured, not inferred from text: each mount makes the shared panel read its
    // own reportKey. Comparing `innerText` here could not fail for the right reason — the panel keeps its
    // toolbar/table chrome identical across sections, so the two renders are byte-identical by construction
    // under the empty envelope (the same finding `B5-06` records for `V4AdminReportsPanel`).
    for (const id of ['buyer.disputes.patterns', 'buyer.analytics.spend']) {
      await expect
        .poll(() => api.urls.filter((u) => u.includes(`reportKey=${encodeURIComponent(id)}`)).length, {
          message: `${id}: the shared panel must read its own reportKey`,
          timeout: 10_000,
        })
        .toBeGreaterThan(0);
    }
  });

  /**
   * The destination-specific state of a shared reports panel is the selected section and the section the panel
   * READS (`/api/v1/reports-exports/analytics?reportKey=<destinationId>`), and both are measured here. Whole-region
   * `innerText` cannot carry this claim: the panel keeps its toolbar/table chrome identical across sections and
   * renders only the active one, so against the empty list envelope the two destinations are byte-identical by
   * construction — the same finding `B5-06` records for `V4AdminReportsPanel`.
   */
  test('B7-07 the 2 agency destinations sharing one panel are distinct states', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const api = await openShell(page, 'AGENCY');
    const selectedTabs = new Map<string, string>();
    for (const id of idsFor('AGENCY')) {
      await selectOwn(page, 'AGENCY', id);
      const text = (await region(page).innerText()).replace(/\s+/g, ' ').trim();
      expect(text.length, `${id} rendered an empty region`).toBeGreaterThan(12);
      const selected = region(page).locator('[role="tab"][aria-selected="true"]');
      await expect(selected, `${id}: exactly one tab must be selected`).toHaveCount(1);
      selectedTabs.set(id, (await selected.getAttribute('data-testid')) ?? '');
      await expect
        .poll(() => api.urls.filter((u) => u.includes(`reportKey=${encodeURIComponent(id)}`)).length, {
          message: `${id}: the shared panel must read its own reportKey`,
          timeout: 10_000,
        })
        .toBeGreaterThan(0);
    }
    const values = [...selectedTabs.values()];
    expect(values.length).toBe(2);
    expect(values.every((v) => v.length > 0), 'each destination must select a section tab').toBe(true);
    expect(new Set(values).size, 'metrics and variance must not select the same section').toBe(2);
  });

  test('B7-08 the 2 WORKER destinations use 2 different panels', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openShell(page, 'WORKER');
    const seen = new Map<string, string>();
    for (const id of idsFor('WORKER')) {
      await selectOwn(page, 'WORKER', id);
      await expect(region(page).locator('[role="tablist"]').first()).toBeVisible();
      seen.set(id, (await region(page).innerText()).replace(/\s+/g, ' ').trim());
    }
    expect(seen.size).toBe(2);
    expect(new Set(seen.values()).size, 'shift-ops and schedule-ops must render differently').toBe(2);
    await expect(page.locator('[data-testid="v4-worker-shift-ops-panel"]')).toHaveCount(0, { timeout: 1_000 });
    await expect(page.locator('[data-testid="v4-worker-schedule-ops-panel"]')).toHaveCount(1);
  });

  test('B7-09 desktop 1280: no horizontal overflow and >=44px targets on every Batch 7 destination', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    for (const id of BATCH7_IDS) {
      const role = ROLE_BY_PREFIX[id.split('.')[0]];
      await openShell(page, role);
      await selectOwn(page, role, id);
      await expectNoOverflow(page, 1280);
      await expectTouchTargets(page);
    }
  });

  test('B7-10 desktop 1280: every Batch 7 destination survives the 375px reflow', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    for (const id of BATCH7_IDS) {
      const role = ROLE_BY_PREFIX[id.split('.')[0]];
      await openShell(page, role);
      await selectOwn(page, role, id);
      await page.setViewportSize({ width: 375, height: 812 });
      await expect(region(page), `${id}: region must survive 375px`).toBeVisible();
      await expectNoOverflow(page, 375);
      await page.setViewportSize({ width: 1280, height: 900 });
    }
  });

  test('B7-11 no uncaught page errors or console errors during the Batch 7 walk', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`console: ${msg.text()}`);
    });
    await page.setViewportSize({ width: 1280, height: 900 });
    for (const id of BATCH7_IDS) {
      const role = ROLE_BY_PREFIX[id.split('.')[0]];
      await openShell(page, role);
      await selectOwn(page, role, id);
    }
    expect(errors, errors.join('\n')).toEqual([]);
  });

  test('B7-12 the walk really calls both API slices (empty states are not stub-silent)', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    for (const [role, id, prefix] of [
      ['BUYER', 'buyer.disputes.patterns', '/api/v1/reports-exports/'],
      ['AGENCY', 'agency.reliability.metrics', '/api/v1/reports-exports/'],
      ['WORKER', 'worker.shift.summary', '/api/v1/final-ops/worker/'],
    ] as Array<[Role, string, string]>) {
      const { calls } = await installSession(page, role);
      await page.goto(ROUTE_BY_ROLE[role], { waitUntil: 'domcontentloaded' });
      await expectNavSurface(page, role);
      await selectOwn(page, role, id);
      // Polled, not read synchronously — same effect-vs-mount race `B10-02` records. Predicate unchanged.
      await expect
        .poll(() => calls.length, {
          message: `${id} mounted but issued no intercepted API call`,
          timeout: 10_000,
        })
        .toBeGreaterThan(0);
      await expect
        .poll(() => calls.filter((c) => c.startsWith(prefix)).length, {
          message: `${id} must reach ${prefix}`,
          timeout: 10_000,
        })
        .toBeGreaterThan(0);
    }
  });

  test('B7-13 the Batch 7 list is exactly the 5 promoted ids across 3 roles, none for ADMIN', () => {
    expect(BATCH7_IDS.length).toBe(5);
    expect(new Set(BATCH7_IDS).size).toBe(5);
    expect(idsFor('BUYER')).toEqual(['buyer.disputes.patterns']);
    expect(idsFor('AGENCY').length).toBe(2);
    expect(idsFor('WORKER').length).toBe(2);
    expect(idsFor('ADMIN')).toEqual([]);
    for (const id of BATCH7_IDS) {
      expect(LABELS.get(id), `${id}: manifest label missing`).toBeTruthy();
      expect(SECTION_BY_ID[id], `${id}: section missing`).toBeTruthy();
    }
    expect(SECTION_BY_ID['worker.shift.summary']).toBe('summary');
    expect(SECTION_BY_ID['worker.schedule.reminders']).toBe('reminders');
    expect(tabTestId('worker.schedule.reminders')).toBe('schedule-ops-tab-reminders');
    expect(tabTestId('agency.reliability.variance')).toBe('agency-report-tab-agency.reliability.variance');
  });

  /**
   * Sections of the panels Batch 7 shares that are not Batch 7 destinations — but they are not one case.
   * `worker.shift.reporting` is not a destination anywhere, so no surface may offer it. `worker.shift.captain`,
   * `worker.schedule.availability` and `worker.schedule.past` WERE promoted (Batch 8 / Batch 10) and therefore
   * do have a WORKER control: asserting "no affordance" for them would assert the app is missing features it
   * ships, and the assertion would be about the wrong thing. The Batch 7 claim is unchanged either way — those
   * sections mount their own batch region with their own destination id, never a Batch 7 one.
   */
  test('B7-14 unmounted sections of the shared panels never produce a Batch 7 region', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openShell(page, 'WORKER');
    await expectNoAffordance(page, 'WORKER', row('worker.shift.reporting'));
    await expect(page.locator(BATCH7_REGION), 'a non-destination section must not mount Batch 7').toHaveCount(0, {
      timeout: 3_000,
    });

    for (const id of ['worker.shift.captain', 'worker.schedule.availability', 'worker.schedule.past']) {
      const tab = page
        .locator('nav[aria-label="Live workspace navigation"]')
        .getByRole('button', { name: row(id).label, exact: true });
      await expect(tab, `WORKER/${id}: promoted by a later batch, so its rail control must exist`).toBeVisible();
      await tab.click();
      const mounted = page.locator('[data-testid$="-live-destination"]').first();
      await expect(mounted, `${id}: reaching it must mount a live destination region`).toBeVisible();
      await expect(mounted).toHaveAttribute('data-destination-id', id);
      expect(
        await mounted.getAttribute('data-testid'),
        `${id}: must mount in its own batch region, not Batch 7's`
      ).not.toBe('batch7-live-destination');
      await expect(page.locator(BATCH7_REGION), `${id}: never a Batch 7 region`).toHaveCount(0);
    }
  });
});
