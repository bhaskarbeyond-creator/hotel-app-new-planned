import { expect, test, type Page } from '@playwright/test';
import {
  expectNavSurface,
  expectNoAffordance,
  hasDestinationAffordance,
  hasMoreDrawer,
  installShellSession,
  tapThroughDrawer,
  trySelectDestination,
} from './fixtures/v4ShellNav';

/**
 * [V4-B11E] Batch 11 shell-mount click-through: 3 destinations on 3 brand-new panels —
 * `admin.approvals.inbox` / `admin.approvals.history` (ADMIN) and `worker.schedule.offers` (WORKER).
 * Browser half of `server/v4Batch11MountContract.test.ts`.
 *
 * WHAT IS PROVEN. On desktop the rail mounts each destination into `batch11-live-destination` with the exact
 * `data-destination-id`; the panel heading (`Approvals` / `Approval History` / `Shift Offers`) is asserted as
 * text, because none of the three panels ships a `data-testid`. On mobile, ADMIN walks the More drawer and
 * WORKER reaches `worker.schedule.offers` through the inline sheet (its dock still has no `More`, pinned
 * statically by `[V4-B11M-07]` and asserted here through `hasDestinationAffordance`).
 *
 * WHAT IS NOT PROVEN. `vite preview` has no `/api` proxy to the PG16 database, so every fetch is answered in
 * the browser by the fixture's generic envelope; these tests prove the SHELL. The data claims (maker-checker
 * decide, step-up, 409 conflict, standby respond) live in `engineering/blueprints/batch11-proof.json` (3/3 PASS)
 * and `server/v4Batch11Proof.pg16.test.ts`, which the postgres16 job runs.
 */

type Role = 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER';

const BATCH11_REGION = '[data-testid="batch11-live-destination"]';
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
];

const BATCH11_IDS = ['admin.approvals.inbox', 'admin.approvals.history', 'worker.schedule.offers'] as const;
const ROLE_BY_ID: Record<string, Role> = {
  'admin.approvals.inbox': 'ADMIN',
  'admin.approvals.history': 'ADMIN',
  'worker.schedule.offers': 'WORKER',
};
/** Panel heading each destination must render (the panels expose no testid). */
const HEADING_BY_ID: Record<string, string> = {
  'admin.approvals.inbox': 'Approvals',
  'admin.approvals.history': 'Approval History',
  'worker.schedule.offers': 'Shift Offers',
};

const PROFILE: Record<Role, { sub: string; tenantId: string; role: Role; displayName: string; propertyId: string | null }> = {
  ADMIN: { sub: 'usr_b11e_admin', tenantId: 'tnt_b11e', role: 'ADMIN', displayName: 'B11E Admin Operator', propertyId: null },
  BUYER: { sub: 'usr_b11e_buyer', tenantId: 'tnt_b11e', role: 'BUYER', displayName: 'B11E Buyer Operator', propertyId: 'prop_b11e_1' },
  AGENCY: { sub: 'usr_b11e_agency', tenantId: 'tnt_b11e', role: 'AGENCY', displayName: 'B11E Agency Operator', propertyId: null },
  WORKER: { sub: 'usr_b11e_worker', tenantId: 'tnt_b11e', role: 'WORKER', displayName: 'B11E Worker Operator', propertyId: null },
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
  return page.locator(BATCH11_REGION).first();
}

async function openShell(page: Page, role: Role): Promise<void> {
  await installShellSession(page, PROFILE[role], { csrfTag: 'e2e-batch11' });
  await page.goto(ROUTE_BY_ROLE[role], { waitUntil: 'domcontentloaded' });
  await expectNavSurface(page, role);
}

async function expectRegion(page: Page, destinationId: string) {
  const el = region(page);
  await expect(el, `${destinationId}: must render inside ${BATCH11_REGION}`).toBeVisible();
  await expect(el).toHaveAttribute('data-destination-id', destinationId);
  for (const sibling of SIBLING_REGIONS) {
    await expect(page.locator(sibling), `${destinationId}: a sibling batch region must not coexist`).toHaveCount(0);
  }
  return el;
}

async function expectPanelLoaded(page: Page, destinationId: string) {
  const el = region(page);
  await expect(el.getByRole('heading', { name: HEADING_BY_ID[destinationId], exact: true }), `${destinationId}: panel heading must render`).toBeVisible({
    timeout: 15_000,
  });
  const text = (await el.innerText()).replace(/\s+/g, ' ').toLowerCase();
  expect(text.length, `${destinationId} rendered an empty region`).toBeGreaterThan(12);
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

async function expectTouchTargets(page: Page, minPx = 44) {
  const el = region(page);
  const buttons = el.locator('button');
  const count = await buttons.count();
  expect(count, 'the batch11 region mounted no buttons').toBeGreaterThan(0);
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
  expect(small, `buttons below ${minPx}px tall inside batch11: ${small.join(', ')}`).toEqual([]);
}

async function selectOwn(page: Page, role: Role, id: string): Promise<void> {
  const reached = await trySelectDestination(page, role, row(id), BATCH11_REGION);
  expect(reached, `${role}/${id}: its own destination must be reachable by a real control`).toBe(true);
  await expectRegion(page, id);
  await expectPanelLoaded(page, id);
}

function idsFor(role: Role): string[] {
  return BATCH11_IDS.filter((id) => ROLE_BY_ID[id] === role);
}

test.describe('Batch 11 shell mounts in a real browser (2 ADMIN approvals + 1 WORKER offers)', () => {
  test.use({ serviceWorkers: 'block' });

  test('B11-01 desktop 1280: ADMIN mounts the inbox and history into batch11-live-destination', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openShell(page, 'ADMIN');
    for (const id of idsFor('ADMIN')) {
      await selectOwn(page, 'ADMIN', id);
      await expectTouchTargets(page);
    }
  });

  test('B11-02 desktop 1280: WORKER mounts shift offers into batch11-live-destination', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openShell(page, 'WORKER');
    await selectOwn(page, 'WORKER', 'worker.schedule.offers');
    await expectTouchTargets(page);
  });

  test('B11-03 mobile 375: ADMIN reaches both approvals through the More drawer', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await openShell(page, 'ADMIN');
    const tapped = await tapThroughDrawer(page, 'ADMIN', idsFor('ADMIN').map(row), BATCH11_REGION, async (_el, dest) => {
      await expectRegion(page, dest.id);
      await expectPanelLoaded(page, dest.id);
      await expectNoOverflow(page, 375);
    });
    expect(tapped, 'the drawer walk must tap both Batch 11 destinations').toBe(2);
  });

  test('B11-04 mobile 375: WORKER reaches shift offers through the inline sheet, not a drawer', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await openShell(page, 'WORKER');
    expect(await hasMoreDrawer('WORKER'), 'WORKER ships no More entry by contract (the sheet is its overflow surface)').toBe(false);
    expect(await hasDestinationAffordance(page, 'WORKER', 'worker.schedule.offers'), 'the sheet must offer worker.schedule.offers').toBe(true);
    await selectOwn(page, 'WORKER', 'worker.schedule.offers');
    await expectNoOverflow(page, 375);
  });

  test('B11-05 role scoping: no Batch 11 destination renders for the wrong role', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    for (const role of ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'] as const) {
      await openShell(page, role);
      for (const id of BATCH11_IDS) {
        if (ROLE_BY_ID[id] === role) continue;
        await expectNoAffordance(page, role, row(id));
      }
      await expect(page.locator(BATCH11_REGION), `${role}: no Batch 11 region may mount before a selection`).toHaveCount(0);
      await expectNavSurface(page, role);
    }
  });

  test('B11-06 unauthenticated: the shell renders no Batch 11 affordance', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/worker', { waitUntil: 'domcontentloaded' });
    await expect(page.locator(BATCH11_REGION)).toHaveCount(0);
  });

  test('B11-07 desktop 1280: the Batch 12/13 regions stay absent while Batch 11 mounts', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openShell(page, 'WORKER');
    await selectOwn(page, 'WORKER', 'worker.schedule.offers');
    await expect(page.locator('[data-testid="batch12-live-destination"]')).toHaveCount(0);
    await expect(page.locator('[data-testid="batch13-live-destination"]')).toHaveCount(0);
  });
});
