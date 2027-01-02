import { expect, test, type Page, type Route } from '@playwright/test';
import {
  expectNavSurface,
  expectNoAffordance,
  hasMoreDrawer,
  tapThroughDrawer,
  trySelectDestination,
} from './fixtures/v4ShellNav';

/**
 * [V4-B4E] Batch 4 shell-mount click-through in a real browser: the 6 finance/governance destinations promoted by
 * `669b677` (WIRED 153 -> 159 of 288 = 55.21%), mounted by `BATCH4_MOUNTS` in `src/views/ProductShellView.tsx`.
 *
 * WHAT IS PROVEN HERE. Exactly the same claim as Batches 1-3, plus the mobile surface that CI #597 showed was
 * missing: role scoping, which destination mounted, and the rendered shell (no horizontal overflow, >=44px targets,
 * no crash, no uncaught console error) on BOTH navigation affordances —
 *  - `[desktop]` project at 1280: the sidebar `nav[aria-label="Live workspace navigation"]`;
 *  - `[mobile]` project at 375: `nav[aria-label="Mobile live workspace navigation"]` (MobileBottomDock) plus the
 *    More drawer `div[role="dialog"][aria-label="More workspace sections"]`, because the desktop sidebar is
 *    `hidden lg:flex` (`ProductShellView.tsx:3229-3230`) and therefore cannot be visible below 1024px.
 *
 * WHAT IS NOT PROVEN, stated rather than implied. `vite.config.ts` declares no `/api` preview proxy, so the session
 * and every panel fetch are answered from inside the browser with `page.route`: a probe-shaped session for the
 * requested role and an empty list envelope elsewhere. These tests therefore prove the SHELL, not the payloads.
 * Batch 4's data claims live in `server/v4Batch4FinanceGovProof.pg16.test.ts`, which runs in the `postgres16` job's
 * GATE-A `app_runtime` pass and is excluded from the GATE-B owner pass so proofs are not run twice.
 *
 * Batch 4 also differs structurally from Batches 1-3 in one way worth testing: its `initialTab` strings are
 * panel-internal (`admin.governance.change-log` -> `initialTab="audit"`,
 * `admin.governance.board-evidence` -> `initialTab="evidence"`), so two destinations share one panel with
 * non-obvious tab state. `B4-06` therefore asserts the two renders are actually *different* content — the only way
 * to notice a mis-set tab without reading panel source.
 */

type Role = 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER';

const BATCH4_REGION = '[data-testid="batch4-live-destination"]';
const SIBLING_REGIONS = [
  '[data-testid="batch1-live-destination"]',
  '[data-testid="batch2-live-destination"]',
  '[data-testid="batch3-live-destination"]',
];

/** The Batch 4 proof cohort (4 ADMIN, 2 AGENCY). `server/v4Batch4MountContract.test.ts` pins this list exactly. */
const BATCH4_IDS = [
  'admin.finance.tds-register',
  'admin.finance.month-close',
  'admin.governance.change-log',
  'admin.governance.board-evidence',
  'agency.settlements.tds',
  'agency.settlements.exports',
] as const;

const ROLE_BY_PREFIX: Record<string, Role> = { admin: 'ADMIN', agency: 'AGENCY' };
const ROUTE_BY_ROLE: Record<Role, string> = { ADMIN: '/admin', BUYER: '/buyer', AGENCY: '/agency', WORKER: '/worker' };

type SessionProfile = { sub: string; tenantId: string; role: 'admin' | 'buyer' | 'agency' | 'worker'; label: string; propertyId?: number };

const PROFILE_BY_ROLE: Record<Role, SessionProfile> = {
  ADMIN: { sub: 'b4e-9201', tenantId: 'tenant-0001', role: 'admin', label: 'B4E Admin' },
  BUYER: { sub: 'b4e-9202', tenantId: 'tenant-0002', role: 'buyer', label: 'B4E Buyer', propertyId: 4242 },
  AGENCY: { sub: 'b4e-9203', tenantId: 'tenant-0003', role: 'agency', label: 'B4E Agency' },
  WORKER: { sub: 'b4e-9204', tenantId: 'tenant-0004', role: 'worker', label: 'B4E Worker' },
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

const OWNER_BY_PREFIX: Record<string, Role> = { admin: 'ADMIN', buyer: 'BUYER', agency: 'AGENCY', worker: 'WORKER' };
const OWN_IDS = new Set<string>(BATCH4_IDS);

/**
 * Navigate to the shell as `role` and reach `destinationId` the only way the product allows: by activating a real
 * control.
 *
 * THIS REPLACED A FALSE ASSUMPTION. These specs used to goto `?destination=<id>` and assert the panel mounted.
 * `src/views/ProductShellView.tsx` reads no such parameter - the only query string it consumes is `?wave-c=`
 * (`:681-705`, `:1570`), and that renders the pending-blueprint view rather than a batch mount region. So the
 * mount never happened and every such assertion was unfalsifiable in the wrong direction: the steps after Batch 1
 * were skipped in CI (`42a77c1`: Batch 1 failed, Batch 2/3/4 reported `skipped`), which is why this went unseen.
 *
 * Two honest outcomes are returned instead of one assumed one:
 *  - `true`: the destination belongs to this role, a control existed, it was clicked, and the exact region mounted;
 *  - `false`: the shell offers no control for it (foreign role, other batch, or an id that is not in the
 *    manifest), which is asserted as absence rather than as a mount.
 */
async function enterShell(page: Page, role: Role, destinationId: string): Promise<boolean> {
  await page.goto(ROUTE_BY_ROLE[role], { waitUntil: 'domcontentloaded' });
  await expectNavSurface(page, role);
  const label = LABELS.get(destinationId) ?? destinationId;
  const own =
    LABELS.has(destinationId) &&
    OWN_IDS.has(destinationId) &&
    OWNER_BY_PREFIX[destinationId.split('.')[0]] === role;
  if (!own) {
    await expectNoAffordance(page, role, { id: destinationId, label });
    await expect(
      page.locator(`${BATCH4_REGION}[data-destination-id="${destinationId}"]`),
      `${role}/${destinationId}: no region may mount without a real tap`
    ).toHaveCount(0);
    return false;
  }
  const selected = await trySelectDestination(page, role, { id: destinationId, label }, BATCH4_REGION);
  expect(selected, `${role}/${destinationId}: its own destination must be reachable by a real control`).toBe(true);
  return true;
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

function region(page: Page) {
  return page.locator(BATCH4_REGION).first();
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

async function expectNoOverflow(page: Page, width: number) {
  const metrics = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="batch4-live-destination"]');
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
  return BATCH4_IDS.filter((id) => id.startsWith(`${role.toLowerCase()}.`)).map((id) => ({
    id,
    label: LABELS.get(id) ?? id,
  }));
}

test.describe('Batch 4 shell mounts in a real browser (desktop rail + mobile More drawer)', () => {
  test('B4-01 desktop 1280: ADMIN tabs live in the sidebar rail and mount exactly', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await installSession(page, 'ADMIN');
    await page.goto('/admin', { waitUntil: 'domcontentloaded' });
    for (const destination of tabsOf('ADMIN')) {
      const tab = page.locator('nav[aria-label="Live workspace navigation"]').getByRole('button', { name: destination.label, exact: true });
      await expect(tab, `ADMIN/${destination.id}: sidebar tab`).toBeVisible();
      await tab.click();
      await expectRegion(page, destination.id);
      await expectPanelLoaded(page);
      await expectNoOverflow(page, 1280);
    }
  });

  test('B4-02 desktop 1280: AGENCY tabs live in the sidebar rail and mount exactly', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await installSession(page, 'AGENCY');
    await page.goto('/agency', { waitUntil: 'domcontentloaded' });
    for (const destination of tabsOf('AGENCY')) {
      const tab = page.locator('nav[aria-label="Live workspace navigation"]').getByRole('button', { name: destination.label, exact: true });
      await expect(tab, `AGENCY/${destination.id}: sidebar tab`).toBeVisible();
      await tab.click();
      await expectRegion(page, destination.id);
      await expectPanelLoaded(page);
    }
  });

  test('B4-03 mobile 375: every Batch 4 destination is reachable through the More drawer', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    let total = 0;
    for (const role of ['ADMIN', 'AGENCY'] as Role[]) {
      await installSession(page, role);
      await page.goto(ROUTE_BY_ROLE[role], { waitUntil: 'domcontentloaded' });
      total += await tapThroughDrawer(page, role, tabsOf(role), BATCH4_REGION, async (_region, destination) => {
        await expectPanelLoaded(page);
        await expectNoOverflow(page, 375);
        void destination;
      });
    }
    expect(total, 'the drawer walk must have tapped every Batch 4 destination').toBe(6);
  });

  test('B4-04 role scoping: no Batch 4 destination renders for the wrong role', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    for (const [role, foreign] of [
      ['BUYER', ['admin.finance.tds-register', 'agency.settlements.tds']],
      ['WORKER', ['admin.governance.change-log', 'agency.settlements.exports']],
      ['AGENCY', ['admin.finance.month-close', 'admin.governance.board-evidence']],
    ] as Array<[Role, string[]]>) {
      await installSession(page, role);
      for (const id of foreign) {
        await enterShell(page, role, id);
        await expect(page.locator(BATCH4_REGION), `${role} must never mount ${id}`).toHaveCount(0, { timeout: 5_000 });
        await expect(page.getByText(LABELS.get(id) ?? '__missing__', { exact: true })).toHaveCount(0);
      }
    }
  });

  test('B4-05 no Batch 4 destination falls through to the blueprint or a sibling batch', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await installSession(page, 'ADMIN');
    for (const id of BATCH4_IDS.filter((x) => x.startsWith('admin.'))) {
      await enterShell(page, 'ADMIN', id);
      await expect(page.locator(BATCH4_REGION)).toHaveCount(1);
      await expectRegion(page, id);
      await expectPanelLoaded(page);
    }
  });

  test('B4-06 the two governance destinations sharing one panel render different state', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await installSession(page, 'ADMIN');
    const texts = new Map<string, string>();
    for (const id of ['admin.governance.change-log', 'admin.governance.board-evidence']) {
      await enterShell(page, 'ADMIN', id);
      await expectRegion(page, id);
      await expectPanelLoaded(page);
      texts.set(id, (await region(page).innerText()).replace(/\s+/g, ' ').trim());
    }
    const [changeLog, boardEvidence] = ['admin.governance.change-log', 'admin.governance.board-evidence'].map((id) => texts.get(id)!);
    expect(changeLog.length).toBeGreaterThan(12);
    expect(boardEvidence.length).toBeGreaterThan(12);
    // Batch 4 reaches both through LazyGovernanceEvidencePanel with initialTab="audit" / "evidence". If either
    // string were wrong, both destinations would render the identical tab state and this would pass silently -
    // so the difference is asserted directly instead of trusting the mount source.
    expect(changeLog === boardEvidence, 'the two governance destinations must not render identical content').toBe(false);
  });

  test('B4-07 desktop 1280: no horizontal overflow and >=44px targets on every Batch 4 destination', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    for (const id of BATCH4_IDS) {
      const role = ROLE_BY_PREFIX[id.split('.')[0]];
      await installSession(page, role);
      await enterShell(page, role, id);
      await expectRegion(page, id);
      await expectPanelLoaded(page);
      await expectNoOverflow(page, 1280);
      await expectTouchTargets(page);
    }
  });

  test('B4-08 mobile 375: no horizontal overflow on any Batch 4 destination', async ({ browser }) => {
    const page = await browser.newPage({ serviceWorkers: 'block' });
    await page.setViewportSize({ width: 375, height: 812 });
    for (const id of BATCH4_IDS) {
      const role = ROLE_BY_PREFIX[id.split('.')[0]];
      await installSession(page, role);
      await enterShell(page, role, id);
      await expectRegion(page, id);
      await expectPanelLoaded(page);
      await expectNoOverflow(page, 375);
    }
    await page.close();
  });

  test('B4-09 no uncaught page errors or console errors during the Batch 4 walk', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`console: ${msg.text()}`);
    });
    await page.setViewportSize({ width: 1280, height: 900 });
    for (const id of BATCH4_IDS) {
      const role = ROLE_BY_PREFIX[id.split('.')[0]];
      await installSession(page, role);
      await enterShell(page, role, id);
      await expectRegion(page, id);
      await expectPanelLoaded(page);
    }
    expect(errors, errors.join('\n')).toEqual([]);
  });

  test('B4-10 the walk really calls the intercepted APIs (empty states are not stub-silent)', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    for (const [role, id] of [
      ['ADMIN', 'admin.finance.tds-register'],
      ['AGENCY', 'agency.settlements.exports'],
    ] as Array<[Role, string]>) {
      const { calls } = await installSession(page, role);
      await enterShell(page, role, id);
      await expectRegion(page, id);
      await expectPanelLoaded(page);
      expect(calls.length, `${id} mounted but issued no intercepted API call`).toBeGreaterThan(0);
      expect(calls.some((c) => !c.startsWith('/api/auth/') && !c.endsWith('/session')), `${id} only called auth`).toBe(true);
    }
  });

  test('B4-11 the Batch 4 list is exactly the 6 promoted ids, 4 ADMIN + 2 AGENCY', () => {
    expect(BATCH4_IDS.length).toBe(6);
    expect(new Set(BATCH4_IDS).size).toBe(6);
    expect(BATCH4_IDS.filter((id) => id.startsWith('admin.')).length).toBe(4);
    expect(BATCH4_IDS.filter((id) => id.startsWith('agency.')).length).toBe(2);
    expect(BATCH4_IDS.some((id) => id.startsWith('buyer.') || id.startsWith('worker.'))).toBe(false);
  });

  test('B4-12 WORKER keeps a drawer-free dock, so no Batch 4 affordance appears there', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await installSession(page, 'WORKER');
    await page.goto('/worker', { waitUntil: 'domcontentloaded' });
    expect(await hasMoreDrawer('WORKER'), 'WORKER ships no More entry by contract').toBe(false);
    await expect(page.locator('nav[aria-label="Mobile live workspace navigation"]')).toBeVisible();
    await expect(page.locator('div[role="dialog"][aria-label="More workspace sections"]')).toHaveCount(0);
    await expect(page.locator(BATCH4_REGION)).toHaveCount(0);
  });
});
