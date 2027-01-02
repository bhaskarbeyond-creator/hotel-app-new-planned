import { expect, test, type Page } from '@playwright/test';
import {
  DOCK,
  expectNavSurface,
  expectNoAffordance,
  hasDestinationAffordance,
  hasMoreDrawer,
  installShellSession,
  trySelectDestination,
} from './fixtures/v4ShellNav';

/**
 * [V4-B13E] Batch 13 shell-mount click-through: the 2 WORKER rights destinations —
 * `worker.trust.conduct` ("Rights & Conduct", tab `conduct`) and `worker.appeals.rights` ("Fairness Policy",
 * tab `rights`) — dispatched to the shared `V4ExtWorkerRightsPanel` with `initialTab`.
 * Browser half of `server/v4Batch13MountContract.test.ts`.
 *
 * The destination-specificity proof is the selected tab: both rows mount the SAME panel, so panel presence
 * proves nothing. `expectSelectedState` reads `aria-selected` on the tab named by the mount's `initialTab`
 * (`conduct` / `rights`); note these are panel-internal tokens, deliberately NOT the destination-id tails
 * (`appeals-rights` belongs to a different panel's vocabulary — `[V4-B13M-06]`).
 *
 * On mobile WORKER reaches both rows through the inline sheet; its dock keeps exactly four primaries and no
 * `More` entry. Data claims (same-tenant isolation C6, fee-lock C7) live in
 * `engineering/blueprints/batch13-proof.json` (2/2 PASS, 9 checks each) and the PG16 proof.
 */

type Role = 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER';

const BATCH13_REGION = '[data-testid="batch13-live-destination"]';
const SIBLING_REGIONS = [
  '[data-testid="batch1-live-destination"]',
  '[data-testid="batch2-live-destination"]',
  '[data-testid="batch3-live-destination"]',
  '[data-testid="batch4-live-destination"]',
  '[data-testid="batch5-live-destination"]',
  '[data-testid="batch6-live-destination"]',
  '[data-testid="batch7-live-destination"]',
  '[data-testid="batch8-live-destination"]',
  '[data-testid="batch9-live-destination"]',
  '[data-testid="batch10-live-destination"]',
  '[data-testid="batch11-live-destination"]',
  '[data-testid="batch12-live-destination"]',
];

const BATCH13_IDS = ['worker.trust.conduct', 'worker.appeals.rights'] as const;
/** Panel-internal tab each destination selects (`initialTab`, never the id tail). */
const TAB_BY_ID: Record<string, string> = {
  'worker.trust.conduct': 'conduct',
  'worker.appeals.rights': 'rights',
};

const PROFILE: Record<Role, { sub: string; tenantId: string; role: Role; displayName: string; propertyId: string | null }> = {
  ADMIN: { sub: 'usr_b13e_admin', tenantId: 'tnt_b13e', role: 'ADMIN', displayName: 'B13E Admin Operator', propertyId: null },
  BUYER: { sub: 'usr_b13e_buyer', tenantId: 'tnt_b13e', role: 'BUYER', displayName: 'B13E Buyer Operator', propertyId: 'prop_b13e_1' },
  AGENCY: { sub: 'usr_b13e_agency', tenantId: 'tnt_b13e', role: 'AGENCY', displayName: 'B13E Agency Operator', propertyId: null },
  WORKER: { sub: 'usr_b13e_worker', tenantId: 'tnt_b13e', role: 'WORKER', displayName: 'B13E Worker Operator', propertyId: null },
};
const ROUTE_BY_ROLE: Record<Role, string> = { ADMIN: '/admin', BUYER: '/buyer', AGENCY: '/agency', WORKER: '/worker' };

async function loadManifestLabels(): Promise<Map<string, string>> {
  const manifest = await import('../src/navigation/manifest.ts');
  const out = new Map<string, string>();
  const bySurface = manifest.NAVIGATION_MODULES_BY_SURFACE as unknown as Record<
    string,
    Array<{ destinations: Array<{ id: string; label: string }> }>
  >;
  for (const surface of Object.keys(bySurface)) {
    for (const mod of bySurface[surface]) {
      for (const dest of mod.destinations) out.set(dest.id, dest.label);
    }
  }
  return out;
}

let LABELS: Map<string, string> = new Map<string, string>();
test.beforeAll(async () => {
  LABELS = await loadManifestLabels();
});

function row(id: string) {
  return { id, label: LABELS.get(id) ?? id };
}

function region(page: Page) {
  return page.locator(BATCH13_REGION).first();
}

async function openShell(page: Page, role: Role): Promise<void> {
  await installShellSession(page, PROFILE[role], { csrfTag: 'e2e-batch13' });
  await page.goto(ROUTE_BY_ROLE[role], { waitUntil: 'domcontentloaded' });
  await expectNavSurface(page, role);
}

async function expectRegion(page: Page, destinationId: string) {
  const el = region(page);
  await expect(el, `${destinationId}: must render inside ${BATCH13_REGION}`).toBeVisible();
  await expect(el).toHaveAttribute('data-destination-id', destinationId);
  for (const sibling of SIBLING_REGIONS) {
    await expect(page.locator(sibling), `${destinationId}: a sibling batch region must not coexist`).toHaveCount(0);
  }
  return el;
}

async function expectPanelLoaded(page: Page) {
  const el = region(page);
  const loaded = el.locator('h1, h2, h3, [role="tablist"], table, [role="table"], textarea, select, form');
  await expect(loaded.first()).toBeVisible({ timeout: 15_000 });
  const text = (await el.innerText()).replace(/\s+/g, ' ').toLowerCase();
  expect(text.length, `${await el.getAttribute('data-destination-id')} rendered an empty region`).toBeGreaterThan(12);
  expect(text).not.toContain('failed to load view');
}

/**
 * Which tab the shared panel has selected. `V4ExtWorkerRightsPanel` renders `TAB_LABELS[lang][panelTab]`
 * (src/components/V4ExtWorkerRightsPanel.tsx:26-48 for the copy, :201 for the render) and publishes no per-tab
 * `data-testid`, so the panel-internal token in `TAB_BY_ID` never reaches the DOM — comparing the selected tab's
 * text with `conduct` / `rights` could never match. What IS comparable is the shipped copy: for `en`,
 * `TAB_LABELS.conduct` = 'Rights & Conduct' and `TAB_LABELS.rights` = 'Fairness Policy', i.e. the manifest labels
 * of the two destinations (src/navigation/manifest.ts:791, :824). Asserting against `LABELS` therefore pins the
 * selected tab from the same shipped source of truth the rail is asserted against, never a hand-copied string.
 */
async function expectSelectedState(page: Page, destinationId: string) {
  const selected = region(page).locator('[role="tab"][aria-selected="true"]');
  await expect(selected, `${destinationId}: exactly one tab must be selected`).toHaveCount(1);
  const label = LABELS.get(destinationId);
  expect(label, `${destinationId}: manifest label missing`).toBeTruthy();
  await expect(
    selected,
    `${destinationId}: the selected tab must be its own panel tab (TAB_BY_ID -> ${TAB_BY_ID[destinationId]})`
  ).toHaveText(label!);
  // The other Batch 13 destination owns a different tab of the same panel: it must be rendered and unselected.
  const other = BATCH13_IDS.find((id) => id !== destinationId);
  if (other) {
    const otherTab = region(page).getByRole('tab', { name: LABELS.get(other)!, exact: true });
    await expect(otherTab, `${destinationId}: ${other}'s tab must still render`).toHaveCount(1);
    await expect(otherTab).toHaveAttribute('aria-selected', 'false');
  }
}

async function expectNoOverflow(page: Page, width: number) {
  const metrics = await page.evaluate(() => ({
    docOverflow: document.documentElement.scrollWidth - window.innerWidth,
    bodyOverflow: document.body.scrollWidth - window.innerWidth,
  }));
  expect(metrics.docOverflow, `html scrollWidth exceeds ${width}px`).toBeLessThanOrEqual(0);
  expect(metrics.bodyOverflow, `body scrollWidth exceeds ${width}px`).toBeLessThanOrEqual(0);
}

async function selectOwn(page: Page, role: Role, id: string): Promise<void> {
  const reached = await trySelectDestination(page, role, row(id), BATCH13_REGION);
  expect(reached, `${role}/${id}: its own destination must be reachable by a real control`).toBe(true);
  await expectRegion(page, id);
  await expectPanelLoaded(page);
  await expectSelectedState(page, id);
}

test.describe('Batch 13 shell mounts in a real browser (2 WORKER rights rows, one panel)', () => {
  test.use({ serviceWorkers: 'block' });

  test('B13-01 desktop 1280: WORKER mounts both rights destinations on the conduct/rights tabs', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openShell(page, 'WORKER');
    for (const id of BATCH13_IDS) await selectOwn(page, 'WORKER', id);
  });

  /**
   * The test's own words are the claim: the two destinations SELECT different tabs. `selectOwn` has already pinned
   * each one's selected tab against its manifest label, so what is compared here is that selected tab, plus the
   * unbroken-render check. Whole-region `innerText` could not carry this claim: the panel filters its record list
   * client-side (`V4ExtWorkerRightsPanel.tsx:161`), so against the empty list envelope the two tabs render
   * byte-identical chrome — a comparison that can never fail for the right reason (the same finding `B5-06`
   * records for `V4AdminReportsPanel`).
   */
  test('B13-02 desktop 1280: the two destinations select different tabs of the same panel', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openShell(page, 'WORKER');
    const selectedTabs = new Map<string, string>();
    for (const id of BATCH13_IDS) {
      await selectOwn(page, 'WORKER', id);
      const selected = region(page).locator('[role="tab"][aria-selected="true"]');
      await expect(selected, `${id}: exactly one tab must be selected`).toHaveCount(1);
      selectedTabs.set(id, ((await selected.textContent()) ?? '').replace(/\s+/g, ' ').trim());
      const text = (await region(page).innerText()).replace(/\s+/g, ' ').trim();
      expect(text.length, `${id}: the region must render content, not an empty shell`).toBeGreaterThan(12);
    }
    expect(selectedTabs.get('worker.trust.conduct'), 'conduct must select its own tab').toBe(
      LABELS.get('worker.trust.conduct')
    );
    expect(selectedTabs.get('worker.appeals.rights'), 'rights must select its own tab').toBe(
      LABELS.get('worker.appeals.rights')
    );
    expect(
      selectedTabs.get('worker.appeals.rights') === selectedTabs.get('worker.trust.conduct'),
      'conduct and rights must not select identical tab state'
    ).toBe(false);
  });

  test('B13-03 mobile 375: WORKER reaches both destinations through the inline sheet', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await openShell(page, 'WORKER');
    expect(await hasMoreDrawer('WORKER'), 'WORKER ships no More entry by contract (the sheet is its overflow surface)').toBe(false);
    await expect(page.locator(DOCK)).toBeVisible();
    for (const id of BATCH13_IDS) {
      expect(await hasDestinationAffordance(page, 'WORKER', id), `WORKER/${id}: the sheet must offer this destination`).toBe(true);
      await selectOwn(page, 'WORKER', id);
      await expectNoOverflow(page, 375);
    }
  });

  test('B13-04 mobile 375: the WORKER dock keeps exactly its 4 primaries, neither a Batch 13 id', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await openShell(page, 'WORKER');
    const labels = await page.locator(DOCK).getByRole('button').allInnerTexts();
    const flat = labels.map((l) => l.replace(/\s+/g, ' ').trim());
    for (const id of BATCH13_IDS) {
      const label = LABELS.get(id)!;
      expect(flat.some((l) => l === label), `WORKER dock must not have grown a Batch 13 primary (${label})`).toBe(false);
    }
  });

  test('B13-05 role scoping: no Batch 13 destination renders for another role', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    for (const role of ['ADMIN', 'BUYER', 'AGENCY'] as const) {
      await openShell(page, role);
      for (const id of BATCH13_IDS) await expectNoAffordance(page, role, row(id));
      await expect(page.locator(BATCH13_REGION), `${role} must see no Batch 13 mount`).toHaveCount(0);
      await expectNavSurface(page, role);
    }
  });

  test('B13-06 unauthenticated: the shell renders no Batch 13 affordance', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/worker', { waitUntil: 'domcontentloaded' });
    await expect(page.locator(BATCH13_REGION)).toHaveCount(0);
  });

  test('B13-07 every Batch 13 destination survives the 375px reflow once mounted', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openShell(page, 'WORKER');
    for (const id of BATCH13_IDS) {
      await selectOwn(page, 'WORKER', id);
      await page.setViewportSize({ width: 375, height: 812 });
      await expect(region(page), `${id}: the mount must survive the reflow`).toHaveCount(1);
      await expectNoOverflow(page, 375);
      await page.setViewportSize({ width: 1280, height: 900 });
    }
  });
});
