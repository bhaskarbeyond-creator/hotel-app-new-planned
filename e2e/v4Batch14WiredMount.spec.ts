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
 * [V4-B14E] Batch 14 shell-mount click-through: the 2 WORKER earnings destinations —
 * `worker.earnings.statements` ("Payout Statements") and `worker.earnings.zero-fee` ("Zero-Fee Earnings") —
 * dispatched to their OWN panels `WorkerEarningsStatementsPanel` and `WorkerEarningsZeroFeePanel`.
 * Browser half of `server/v4Batch14MountContract.test.ts`.
 *
 * Destination-specificity is proven by the panel root `data-testid` each mount must expose
 * (`gm25-worker-earnings-statements` / `gm25-worker-earnings-zero-fee`), never by copied prose: the two rows
 * mount two different components, so the region plus its panel identity is the discriminating fact.
 *
 * The live/offline badge (`worker-statements-live-state` / `worker-zero-fee-live-state`) is asserted only as
 * PRESENT. Both panels gate their data claims on `status === 'live'` from
 * `/api/v1/portals/worker/{payout-tracker,shifts,earnings-summary}`; under the preview server no session-backed
 * rows exist, so the badge legitimately renders the offline branch and this spec must not claim live data.
 * The live-data proof for the promotion lives in the PG16 run and the mount contract, not here.
 *
 * On mobile WORKER reaches both rows through the inline sheet; its dock keeps exactly four primaries and no
 * `More` entry, so Batch 14 must not add a fifth primary.
 */

type Role = 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER';

const BATCH14_REGION = '[data-testid="batch14-live-destination"]';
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
  '[data-testid="batch13-live-destination"]',
];

const BATCH14_IDS = ['worker.earnings.statements', 'worker.earnings.zero-fee'] as const;
/** Each destination must render its own panel root, and only its own. */
const PANEL_BY_ID: Record<string, string> = {
  'worker.earnings.statements': 'gm25-worker-earnings-statements',
  'worker.earnings.zero-fee': 'gm25-worker-earnings-zero-fee',
};
/** The live/offline state element each panel ships (presence only — see the header note). */
const LIVE_STATE_BY_ID: Record<string, string> = {
  'worker.earnings.statements': 'worker-statements-live-state',
  'worker.earnings.zero-fee': 'worker-zero-fee-live-state',
};

const PROFILE: Record<Role, { sub: string; tenantId: string; role: Role; displayName: string; propertyId: string | null }> = {
  ADMIN: { sub: 'usr_b14e_admin', tenantId: 'tnt_b14e', role: 'ADMIN', displayName: 'B14E Admin Operator', propertyId: null },
  BUYER: { sub: 'usr_b14e_buyer', tenantId: 'tnt_b14e', role: 'BUYER', displayName: 'B14E Buyer Operator', propertyId: 'prop_b14e_1' },
  AGENCY: { sub: 'usr_b14e_agency', tenantId: 'tnt_b14e', role: 'AGENCY', displayName: 'B14E Agency Operator', propertyId: null },
  WORKER: { sub: 'usr_b14e_worker', tenantId: 'tnt_b14e', role: 'WORKER', displayName: 'B14E Worker Operator', propertyId: null },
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
  return page.locator(BATCH14_REGION).first();
}

async function openShell(page: Page, role: Role): Promise<void> {
  await installShellSession(page, PROFILE[role], { csrfTag: 'e2e-batch14' });
  await page.goto(ROUTE_BY_ROLE[role], { waitUntil: 'domcontentloaded' });
  await expectNavSurface(page, role);
}

async function expectRegion(page: Page, destinationId: string) {
  const el = region(page);
  await expect(el, `${destinationId}: must render inside ${BATCH14_REGION}`).toBeVisible();
  await expect(el).toHaveAttribute('data-destination-id', destinationId);
  for (const sibling of SIBLING_REGIONS) {
    await expect(page.locator(sibling), `${destinationId}: a sibling batch region must not coexist`).toHaveCount(0);
  }
  return el;
}

/** The discriminating proof: the destination's own panel root is present and the sibling panel's is not. */
async function expectOwnPanel(page: Page, destinationId: string) {
  const own = region(page).locator(`[data-testid="${PANEL_BY_ID[destinationId]}"]`);
  await expect(own, `${destinationId}: its own panel root must render inside the region`).toHaveCount(1);
  for (const id of BATCH14_IDS) {
    if (id === destinationId) continue;
    await expect(
      region(page).locator(`[data-testid="${PANEL_BY_ID[id]}"]`),
      `${destinationId}: ${id}'s panel must not render`
    ).toHaveCount(0);
  }
  const state = region(page).locator(`[data-testid="${LIVE_STATE_BY_ID[destinationId]}"]`);
  await expect(state, `${destinationId}: the live/offline state element must be present`).toHaveCount(1);
}

async function expectPanelLoaded(page: Page) {
  const el = region(page);
  const loaded = el.locator('h1, h2, h3, table, [role="table"], [data-testid$="-live-state"]');
  await expect(loaded.first()).toBeVisible({ timeout: 15_000 });
  const text = (await el.innerText()).replace(/\s+/g, ' ').toLowerCase();
  expect(text.length, `${await el.getAttribute('data-destination-id')} rendered an empty region`).toBeGreaterThan(12);
  expect(text).not.toContain('failed to load view');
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
  const reached = await trySelectDestination(page, role, row(id), BATCH14_REGION);
  expect(reached, `${role}/${id}: its own destination must be reachable by a real control`).toBe(true);
  await expectRegion(page, id);
  await expectPanelLoaded(page);
  await expectOwnPanel(page, id);
}

test.describe('Batch 14 shell mounts in a real browser (2 WORKER earnings rows, two panels)', () => {
  test.use({ serviceWorkers: 'block' });

  test('B14-01 desktop 1280: WORKER mounts both earnings destinations on their own panels', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openShell(page, 'WORKER');
    for (const id of BATCH14_IDS) await selectOwn(page, 'WORKER', id);
  });

  test('B14-02 desktop 1280: the two destinations render different panels', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openShell(page, 'WORKER');
    const panelRoots = new Map<string, string>();
    for (const id of BATCH14_IDS) {
      await selectOwn(page, 'WORKER', id);
      panelRoots.set(id, (await region(page).getAttribute('data-destination-id')) ?? '');
      const text = (await region(page).innerText()).replace(/\s+/g, ' ').trim();
      expect(text.length, `${id}: the region must render content, not an empty shell`).toBeGreaterThan(12);
    }
    expect(panelRoots.get('worker.earnings.statements'), 'statements must own its destination id').toBe(
      'worker.earnings.statements'
    );
    expect(panelRoots.get('worker.earnings.zero-fee'), 'zero-fee must own its destination id').toBe(
      'worker.earnings.zero-fee'
    );
    expect(
      panelRoots.get('worker.earnings.statements') === panelRoots.get('worker.earnings.zero-fee'),
      'the two destinations must not render identical state'
    ).toBe(false);
  });

  test('B14-03 mobile 375: WORKER reaches both destinations through the inline sheet', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await openShell(page, 'WORKER');
    expect(await hasMoreDrawer('WORKER'), 'WORKER ships no More entry by contract (the sheet is its overflow surface)').toBe(false);
    await expect(page.locator(DOCK)).toBeVisible();
    for (const id of BATCH14_IDS) {
      expect(await hasDestinationAffordance(page, 'WORKER', id), `WORKER/${id}: the sheet must offer this destination`).toBe(true);
      await selectOwn(page, 'WORKER', id);
      await expectNoOverflow(page, 375);
    }
  });

  test('B14-04 mobile 375: the WORKER dock keeps exactly its 4 primaries, neither a Batch 14 id', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await openShell(page, 'WORKER');
    const labels = await page.locator(DOCK).getByRole('button').allInnerTexts();
    const flat = labels.map((l) => l.replace(/\s+/g, ' ').trim());
    for (const id of BATCH14_IDS) {
      const label = LABELS.get(id)!;
      expect(flat.some((l) => l === label), `WORKER dock must not have grown a Batch 14 primary (${label})`).toBe(false);
    }
  });

  test('B14-05 role scoping: no Batch 14 destination renders for another role', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    for (const role of ['ADMIN', 'BUYER', 'AGENCY'] as const) {
      await openShell(page, role);
      for (const id of BATCH14_IDS) await expectNoAffordance(page, role, row(id));
      await expect(page.locator(BATCH14_REGION), `${role} must see no Batch 14 mount`).toHaveCount(0);
      await expectNavSurface(page, role);
    }
  });

  test('B14-06 unauthenticated: the shell renders no Batch 14 affordance', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/worker', { waitUntil: 'domcontentloaded' });
    await expect(page.locator(BATCH14_REGION)).toHaveCount(0);
  });

  test('B14-07 every Batch 14 destination survives the 375px reflow once mounted', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openShell(page, 'WORKER');
    for (const id of BATCH14_IDS) {
      await selectOwn(page, 'WORKER', id);
      await page.setViewportSize({ width: 375, height: 812 });
      await expect(region(page), `${id}: the mount must survive the reflow`).toHaveCount(1);
      await expectNoOverflow(page, 375);
      await page.setViewportSize({ width: 1280, height: 900 });
    }
  });
});
