import { expect, test, type Page, type Route } from '@playwright/test';
import {
  expectNavSurface,
  expectNoAffordance,
  hasMoreDrawer,
  tapThroughDrawer,
  trySelectDestination,
} from './fixtures/v4ShellNav';

/**
 * [V4-B5E] Batch 5 shell-mount click-through in a real browser: the 11 Chunk C `reports-exports/analytics`
 * destinations promoted by `5c88af4` (WIRED 159 -> 170 of 288 = 59.03%, promoted cohort 87 -> 98).
 *
 * WHAT IS PROVEN HERE. The same claim as Batches 1-4, on both navigation affordances:
 *  - `[desktop]` at 1280: the sidebar `nav[aria-label="Live workspace navigation"]` offers the tab, tapping it
 *    mounts `[data-testid="batch5-live-destination"][data-destination-id="<id>"]`;
 *  - `[mobile]` at 375: the bottom dock plus the More drawer (`div[role="dialog"][aria-label="More workspace
 *    sections"]`), because the desktop sidebar is `hidden lg:flex` and cannot be visible below 1024px.
 *
 * WHY NAVIGATION GOES THROUGH CONTROLS AND NOT A QUERY STRING. `ProductShellView.tsx` reads no destination deep
 * link: its only query parameter is `?wave-c=` (`:681-705`, `:1570`), which renders the pending-blueprint view.
 * The Batch 2-4 specs of earlier turns navigated to `?destination=<id>`, which the shell ignores, and CI never
 * caught it because the Batch 1 step aborted the job first (`42a77c1`: Batch 1 `failure`, Batch 2/3/4 `skipped`).
 * Everything here therefore clicks a control a user actually has, and where no control exists it asserts that
 * absence rather than a mount.
 *
 * Batch 5 additionally ships real `role="tab"` controls (`V4AdminReportsPanel.tsx:469-490`,
 * `V4BuyerReportsPanel.tsx:300-315`), so `B5-06` can read `aria-selected` to prove the right section opened -
 * destination-specificity measured, not inferred from rendered text.
 *
 * WHAT IS NOT PROVEN. `vite.config.ts` declares no `/api` preview proxy, so the session and every panel fetch are
 * answered from inside the browser with `page.route`: a probe-shaped session per role and an empty list envelope.
 * These tests prove the SHELL; the data claims live with the PG16 proofs
 * (`engineering/blueprints/batch5-reports-proof.json`, 11/11 PASS).
 */

type Role = 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER';

const BATCH5_REGION = '[data-testid="batch5-live-destination"]';
const SIBLING_REGIONS = [
  '[data-testid="batch1-live-destination"]',
  '[data-testid="batch2-live-destination"]',
  '[data-testid="batch3-live-destination"]',
  '[data-testid="batch4-live-destination"]',
];

/** The Batch 5 cohort: 5 ADMIN + 6 BUYER, equal to the PG16 PASS set. `[V4-B5M-02]` pins this exactly. */
const BATCH5_IDS = [
  'admin.reports.fill-rate',
  'admin.reports.attendance-sla',
  'admin.reports.dispute-ratios',
  'admin.reports.scheduled-exports',
  'admin.reports.board-pack',
  'buyer.analytics.spend',
  'buyer.analytics.role-mix',
  'buyer.analytics.overtime',
  'buyer.analytics.fill-speed',
  'buyer.analytics.exports',
  'buyer.agencies.scorecards',
] as const;

const ROLE_BY_PREFIX: Record<string, Role> = { admin: 'ADMIN', buyer: 'BUYER', agency: 'AGENCY', worker: 'WORKER' };
const ROUTE_BY_ROLE: Record<Role, string> = { ADMIN: '/admin', BUYER: '/buyer', AGENCY: '/agency', WORKER: '/worker' };

type SessionProfile = { sub: string; tenantId: string; role: 'admin' | 'buyer' | 'agency' | 'worker'; label: string; propertyId?: number };

const PROFILE_BY_ROLE: Record<Role, SessionProfile> = {
  ADMIN: { sub: 'b5e-9301', tenantId: 'tenant-0001', role: 'admin', label: 'B5E Admin' },
  BUYER: { sub: 'b5e-9302', tenantId: 'tenant-0002', role: 'buyer', label: 'B5E Buyer', propertyId: 4242 },
  AGENCY: { sub: 'b5e-9303', tenantId: 'tenant-0003', role: 'agency', label: 'B5E Agency' },
  WORKER: { sub: 'b5e-9304', tenantId: 'tenant-0004', role: 'worker', label: 'B5E Worker' },
};

const EMPTY_ENVELOPE = { items: [], nextCursor: null, total: 0 };

async function fulfill(route: Route, status: number, body: unknown) {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

async function installSession(page: Page, role: Role): Promise<{ label: string; calls: string[] }> {
  const profile = PROFILE_BY_ROLE[role];
  const label = `${profile.label} · ${profile.tenantId}`;
  const session = {
    ok: true,
    data: {
      sub: profile.sub,
      tenantId: profile.tenantId,
      role: profile.role,
      label,
      propertyId: profile.propertyId ?? null,
    },
  };
  const calls: string[] = [];
  await page.addInitScript(() => {
    try {
      window.localStorage.clear();
      window.sessionStorage.clear();
    } catch {
      /* storage may be unavailable before commit; the session route is the source of truth */
    }
  });
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/auth/session' || url.pathname === '/api/v1/auth/session') {
      await fulfill(route, 200, session);
      return;
    }
    calls.push(url.pathname);
    await fulfill(route, 200, EMPTY_ENVELOPE);
  });
  return { label, calls };
}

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
  return page.locator(BATCH5_REGION).first();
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

async function expectPanelLoaded(page: Page) {
  const el = region(page);
  const loaded = el.locator('h1, h2, h3, [role="tablist"], table, [role="table"], textarea, select, form');
  await expect(loaded.first()).toBeVisible({ timeout: 15_000 });
  const text = (await el.innerText()).replace(/\s+/g, ' ').toLowerCase();
  expect(text.length, `${await el.getAttribute('data-destination-id')} rendered an empty region`).toBeGreaterThan(12);
  expect(text).not.toContain('failed to load view');
}

/**
 * The destination-specificity proof Batch 4 could not make: Batch 5's panels carry a real tablist whose
 * `aria-selected` control must be the destination that was chosen, labelled with the manifest's rail label.
 */
async function expectSelectedTab(page: Page, destinationId: string) {
  const label = LABELS.get(destinationId) ?? destinationId;
  const selected = region(page).locator('[role="tab"][aria-selected="true"]');
  await expect(selected, `${destinationId}: exactly one section must be selected`).toHaveCount(1);
  await expect(selected).toHaveText(label);
}

async function expectNoOverflow(page: Page, width: number) {
  const metrics = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="batch5-live-destination"]');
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
    if (box.height < minPx || box.width < minPx) {
      small.push(`${(await button.innerText()).replace(/\s+/g, ' ').slice(0, 24)} ${Math.round(box.width)}x${Math.round(box.height)}`);
    }
  }
  expect(small, `buttons below ${minPx}x${minPx}px: ${small.join(', ')}`).toEqual([]);
}

function tabsOf(role: Role) {
  return BATCH5_IDS.filter((id) => id.startsWith(`${role.toLowerCase()}.`)).map(row);
}

/** Open the shell as `role` and select `id` through a real control, asserting the exact mount. */
async function selectOwn(page: Page, role: Role, id: string): Promise<void> {
  const reached = await trySelectDestination(page, role, row(id), BATCH5_REGION);
  expect(reached, `${role}/${id}: its own destination must be reachable by a real control`).toBe(true);
  await expectRegion(page, id);
  await expectPanelLoaded(page);
}

test.describe('Batch 5 shell mounts in a real browser (desktop rail + mobile More drawer)', () => {
  test('B5-01 desktop 1280: the 5 ADMIN tabs live in the sidebar rail and mount exactly', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await installSession(page, 'ADMIN');
    await page.goto('/admin', { waitUntil: 'domcontentloaded' });
    await expectNavSurface(page, 'ADMIN');
    for (const destination of tabsOf('ADMIN')) {
      const tab = page.locator('nav[aria-label="Live workspace navigation"]').getByRole('button', { name: destination.label, exact: true });
      await expect(tab, `ADMIN/${destination.id}: sidebar tab`).toBeVisible();
      await tab.click();
      await expectRegion(page, destination.id);
      await expectPanelLoaded(page);
      await expectSelectedTab(page, destination.id);
      await expectNoOverflow(page, 1280);
    }
  });

  test('B5-02 desktop 1280: the 6 BUYER tabs live in the sidebar rail and mount exactly', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await installSession(page, 'BUYER');
    await page.goto('/buyer', { waitUntil: 'domcontentloaded' });
    await expectNavSurface(page, 'BUYER');
    for (const destination of tabsOf('BUYER')) {
      const tab = page.locator('nav[aria-label="Live workspace navigation"]').getByRole('button', { name: destination.label, exact: true });
      await expect(tab, `BUYER/${destination.id}: sidebar tab`).toBeVisible();
      await tab.click();
      await expectRegion(page, destination.id);
      await expectPanelLoaded(page);
      await expectSelectedTab(page, destination.id);
    }
  });

  test('B5-03 mobile 375: every Batch 5 destination is reachable and mounts through the More drawer', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    let total = 0;
    for (const role of ['ADMIN', 'BUYER'] as Role[]) {
      await installSession(page, role);
      await page.goto(ROUTE_BY_ROLE[role], { waitUntil: 'domcontentloaded' });
      total += await tapThroughDrawer(page, role, tabsOf(role), BATCH5_REGION, async (_region, destination) => {
        await expectPanelLoaded(page);
        await expectSelectedTab(page, destination.id);
        await expectNoOverflow(page, 375);
      });
    }
    expect(total, 'the drawer walk must have tapped every Batch 5 destination').toBe(11);
  });

  test('B5-04 role scoping: no Batch 5 destination renders for the wrong role', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    for (const [role, foreign] of [
      ['BUYER', ['admin.reports.fill-rate', 'admin.reports.board-pack']],
      ['ADMIN', ['buyer.analytics.spend', 'buyer.agencies.scorecards']],
      ['AGENCY', ['admin.reports.dispute-ratios', 'buyer.analytics.overtime']],
      ['WORKER', ['admin.reports.scheduled-exports', 'buyer.analytics.exports']],
    ] as Array<[Role, string[]]>) {
      await installSession(page, role);
      await page.goto(ROUTE_BY_ROLE[role], { waitUntil: 'domcontentloaded' });
      await expectNavSurface(page, role);
      for (const id of foreign) {
        await expectNoAffordance(page, role, row(id));
        await expect(page.locator(`${BATCH5_REGION}[data-destination-id="${id}"]`), `${role} must never mount ${id}`).toHaveCount(0);
        await expect(page.locator(BATCH5_REGION)).toHaveCount(0);
      }
    }
  });

  test('B5-05 no Batch 5 destination falls through to the blueprint or a sibling batch', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await installSession(page, 'ADMIN');
    await page.goto('/admin', { waitUntil: 'domcontentloaded' });
    await expectNavSurface(page, 'ADMIN');
    for (const id of BATCH5_IDS.filter((x) => x.startsWith('admin.'))) {
      await selectOwn(page, 'ADMIN', id);
      await expect(page.locator(BATCH5_REGION)).toHaveCount(1);
    }
  });

  test('B5-06 the two admin panels sections sharing a panel are distinct, not the same state', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await installSession(page, 'ADMIN');
    await page.goto('/admin', { waitUntil: 'domcontentloaded' });
    await expectNavSurface(page, 'ADMIN');
    const texts = new Map<string, string>();
    for (const id of ['admin.reports.fill-rate', 'admin.reports.board-pack']) {
      await selectOwn(page, 'ADMIN', id);
      texts.set(id, (await region(page).innerText()).replace(/\s+/g, ' ').trim());
    }
    const [fillRate, boardPack] = [texts.get('admin.reports.fill-rate')!, texts.get('admin.reports.board-pack')!];
    expect(fillRate.length).toBeGreaterThan(12);
    expect(boardPack.length).toBeGreaterThan(12);
    expect(fillRate === boardPack, 'two destinations on one panel must not render identical state').toBe(false);
  });

  test('B5-07 desktop 1280: no horizontal overflow and >=44px targets on every Batch 5 destination', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    for (const id of BATCH5_IDS) {
      const role = ROLE_BY_PREFIX[id.split('.')[0]];
      await installSession(page, role);
      await page.goto(ROUTE_BY_ROLE[role], { waitUntil: 'domcontentloaded' });
      await expectNavSurface(page, role);
      await selectOwn(page, role, id);
      await expectNoOverflow(page, 1280);
      await expectTouchTargets(page);
    }
  });

  test('B5-08 mobile 375: no horizontal overflow on any Batch 5 destination', async ({ browser }) => {
    const page = await browser.newPage({ serviceWorkers: 'block' });
    await page.setViewportSize({ width: 375, height: 812 });
    for (const id of BATCH5_IDS) {
      const role = ROLE_BY_PREFIX[id.split('.')[0]];
      await installSession(page, role);
      await page.goto(ROUTE_BY_ROLE[role], { waitUntil: 'domcontentloaded' });
      await expectNavSurface(page, role);
      await selectOwn(page, role, id);
      await expectNoOverflow(page, 375);
    }
    await page.close();
  });

  test('B5-09 no uncaught page errors or console errors during the Batch 5 walk', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`console: ${msg.text()}`);
    });
    await page.setViewportSize({ width: 1280, height: 900 });
    for (const id of BATCH5_IDS) {
      const role = ROLE_BY_PREFIX[id.split('.')[0]];
      await installSession(page, role);
      await page.goto(ROUTE_BY_ROLE[role], { waitUntil: 'domcontentloaded' });
      await expectNavSurface(page, role);
      await selectOwn(page, role, id);
    }
    expect(errors, errors.join('\n')).toEqual([]);
  });

  test('B5-10 the walk really calls the reports-exports APIs (empty states are not stub-silent)', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    for (const [role, id] of [
      ['ADMIN', 'admin.reports.fill-rate'],
      ['BUYER', 'buyer.analytics.exports'],
    ] as Array<[Role, string]>) {
      const { calls } = await installSession(page, role);
      await page.goto(ROUTE_BY_ROLE[role], { waitUntil: 'domcontentloaded' });
      await expectNavSurface(page, role);
      await selectOwn(page, role, id);
      expect(calls.length, `${id} mounted but issued no intercepted API call`).toBeGreaterThan(0);
      expect(
        calls.some((c) => c.startsWith('/api/v1/reports-exports/')),
        `${id} must reach the reports-exports slice, saw: ${calls.join(', ')}`
      ).toBe(true);
    }
  });

  test('B5-11 the Batch 5 list is exactly the 11 promoted ids, 5 ADMIN + 6 BUYER', () => {
    expect(BATCH5_IDS.length).toBe(11);
    expect(new Set(BATCH5_IDS).size).toBe(11);
    expect(BATCH5_IDS.filter((id) => id.startsWith('admin.')).length).toBe(5);
    expect(BATCH5_IDS.filter((id) => id.startsWith('buyer.')).length).toBe(6);
    expect(BATCH5_IDS.some((id) => id.startsWith('agency.') || id.startsWith('worker.'))).toBe(false);
    expect(BATCH5_IDS.includes('buyer.disputes.patterns' as never), 'unproven section must stay out').toBe(false);
    for (const id of BATCH5_IDS) expect(LABELS.get(id), `${id}: manifest label missing`).toBeTruthy();
  });

  test('B5-12 WORKER keeps a drawer-free dock, so no Batch 5 affordance appears there', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await installSession(page, 'WORKER');
    await page.goto('/worker', { waitUntil: 'domcontentloaded' });
    expect(await hasMoreDrawer('WORKER'), 'WORKER ships no More entry by contract').toBe(false);
    await expect(page.locator('nav[aria-label="Mobile live workspace navigation"]')).toBeVisible();
    await expect(page.locator('div[role="dialog"][aria-label="More workspace sections"]')).toHaveCount(0);
    await expect(page.locator(BATCH5_REGION)).toHaveCount(0);
  });
});
