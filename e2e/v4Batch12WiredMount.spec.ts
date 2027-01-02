import { expect, test, type Page } from '@playwright/test';
import {
  expectNavSurface,
  expectNoAffordance,
  hasMoreDrawer,
  installShellSession,
  tapThroughDrawer,
  trySelectDestination,
} from './fixtures/v4ShellNav';

/**
 * [V4-B12E] Batch 12 shell-mount click-through: the 3 Wave C destinations dispatched through the shared
 * `LazyWaveCDestinationRoute` (`navKey='wave-c:<id>'`) — `admin.tenants.maintenance` (ADMIN, preference shell),
 * `buyer.settings.integrations` (BUYER, preference shell), `agency.crew.csv-import` (AGENCY, intake shell).
 * Browser half of `server/v4Batch12MountContract.test.ts`.
 *
 * The destination-specificity proof is the wave-C dictionary `<h1>`: the route renders `copy.title`, and
 * `[V4-B12M-06]` pins that title to the manifest rail label, so asserting the visible heading (and the
 * `wave-c:` region key) proves the registry resolved THIS contract — a surface mismatch renders the
 * unavailable copy instead, which fails the heading assertion.
 *
 * On mobile all three roles walk the More drawer (`[V4-B12M-07]`); WORKER has no Batch 12 row at all.
 * Data claims live in `engineering/blueprints/batch12-proof.json` (3/3 PASS on PG16 app_runtime).
 */

type Role = 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER';

const BATCH12_REGION = '[data-testid="batch12-live-destination"]';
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
];

const BATCH12_IDS = ['admin.tenants.maintenance', 'buyer.settings.integrations', 'agency.crew.csv-import'] as const;
const ROLE_BY_ID: Record<string, Role> = {
  'admin.tenants.maintenance': 'ADMIN',
  'buyer.settings.integrations': 'BUYER',
  'agency.crew.csv-import': 'AGENCY',
};

const PROFILE: Record<Role, { sub: string; tenantId: string; role: Role; displayName: string; propertyId: string | null }> = {
  ADMIN: { sub: 'usr_b12e_admin', tenantId: 'tnt_b12e', role: 'ADMIN', displayName: 'B12E Admin Operator', propertyId: null },
  BUYER: { sub: 'usr_b12e_buyer', tenantId: 'tnt_b12e', role: 'BUYER', displayName: 'B12E Buyer Operator', propertyId: 'prop_b12e_1' },
  AGENCY: { sub: 'usr_b12e_agency', tenantId: 'tnt_b12e', role: 'AGENCY', displayName: 'B12E Agency Operator', propertyId: null },
  WORKER: { sub: 'usr_b12e_worker', tenantId: 'tnt_b12e', role: 'WORKER', displayName: 'B12E Worker Operator', propertyId: null },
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
  return page.locator(BATCH12_REGION).first();
}

async function openShell(page: Page, role: Role): Promise<void> {
  await installShellSession(page, PROFILE[role], { csrfTag: 'e2e-batch12' });
  await page.goto(ROUTE_BY_ROLE[role], { waitUntil: 'domcontentloaded' });
  await expectNavSurface(page, role);
}

async function expectRegion(page: Page, destinationId: string) {
  const el = region(page);
  await expect(el, `${destinationId}: must render inside ${BATCH12_REGION}`).toBeVisible();
  await expect(el).toHaveAttribute('data-destination-id', destinationId);
  for (const sibling of SIBLING_REGIONS) {
    await expect(page.locator(sibling), `${destinationId}: a sibling batch region must not coexist`).toHaveCount(0);
  }
  return el;
}

async function expectPanelLoaded(page: Page, destinationId: string) {
  const el = region(page);
  const label = LABELS.get(destinationId) ?? destinationId;
  // The wave-C route renders the dictionary title as its h1; a surface mismatch renders unavailable copy.
  await expect(el.getByRole('heading', { level: 1, name: label }), `${destinationId}: the wave-c dictionary title must be the heading`).toBeVisible({
    timeout: 15_000,
  });
  const text = (await el.innerText()).replace(/\s+/g, ' ').toLowerCase();
  expect(text.length, `${destinationId} rendered an empty region`).toBeGreaterThan(12);
  expect(text).not.toContain('failed to load view');
  expect(text).not.toContain('not available in this workspace');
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
  expect(count, 'the batch12 region mounted no buttons').toBeGreaterThan(0);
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
  expect(small, `buttons below ${minPx}px tall inside batch12: ${small.join(', ')}`).toEqual([]);
}

async function selectOwn(page: Page, role: Role, id: string): Promise<void> {
  const reached = await trySelectDestination(page, role, row(id), BATCH12_REGION);
  expect(reached, `${role}/${id}: its own destination must be reachable by a real control`).toBe(true);
  await expectRegion(page, id);
  await expectPanelLoaded(page, id);
}

function idsFor(role: Role): string[] {
  return BATCH12_IDS.filter((id) => ROLE_BY_ID[id] === role);
}

test.describe('Batch 12 shell mounts in a real browser (3 roles, wave-c dispatch)', () => {
  test.use({ serviceWorkers: 'block' });

  test('B12-01 desktop 1280: each role mounts its Batch 12 row through the wave-c route', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    for (const role of ['ADMIN', 'BUYER', 'AGENCY'] as const) {
      await openShell(page, role);
      const id = idsFor(role)[0];
      await selectOwn(page, role, id);
      await expectTouchTargets(page);
    }
  });

  test('B12-02 mobile 375: each role reaches its Batch 12 row through the More drawer', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    for (const role of ['ADMIN', 'BUYER', 'AGENCY'] as const) {
      await openShell(page, role);
      expect(await hasMoreDrawer(role), `${role} must keep a More drawer`).toBe(true);
      const id = idsFor(role)[0];
      const tapped = await tapThroughDrawer(page, role, [row(id)], BATCH12_REGION, async () => {
        await expectPanelLoaded(page, id);
        await expectNoOverflow(page, 375);
      });
      expect(tapped, `${role}: the drawer walk must tap ${id}`).toBe(1);
    }
  });

  test('B12-03 role scoping: no Batch 12 destination renders for the wrong role', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    for (const role of ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'] as const) {
      await openShell(page, role);
      for (const id of BATCH12_IDS) {
        if (ROLE_BY_ID[id] === role) continue;
        await expectNoAffordance(page, role, row(id));
      }
      await expectNavSurface(page, role);
    }
  });

  test('B12-04 WORKER sees no Batch 12 row and no drawer', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await openShell(page, 'WORKER');
    expect(await hasMoreDrawer('WORKER'), 'WORKER ships no More entry by contract').toBe(false);
    for (const id of BATCH12_IDS) await expectNoAffordance(page, 'WORKER', row(id));
    await expect(page.locator(BATCH12_REGION)).toHaveCount(0);
  });

  test('B12-05 unauthenticated: the shell renders no Batch 12 affordance', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/admin', { waitUntil: 'domcontentloaded' });
    await expect(page.locator(BATCH12_REGION)).toHaveCount(0);
  });

  test('B12-06 desktop 1280: the Batch 11/13 regions stay absent while Batch 12 mounts', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openShell(page, 'AGENCY');
    await selectOwn(page, 'AGENCY', 'agency.crew.csv-import');
    await expect(page.locator('[data-testid="batch11-live-destination"]')).toHaveCount(0);
    await expect(page.locator('[data-testid="batch13-live-destination"]')).toHaveCount(0);
  });
});
