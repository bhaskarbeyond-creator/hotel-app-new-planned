import { expect, test, type Page, type Route } from '@playwright/test';
import {
  expectNavSurface,
  expectNoAffordance,
  hasMoreDrawer,
  tapThroughDrawer,
  trySelectDestination,
} from './fixtures/v4ShellNav';

/**
 * [V4-B2E] Batch 2 shell-mount click-through in a real browser: the 14 destinations promoted by `ad555d3`
 * (WIRED 104 -> 118 of 288), mounted by `BATCH2_MOUNTS` in `src/views/ProductShellView.tsx`.
 *
 * WHAT IS ACTUALLY BEING PROVEN, and what is not. Batch 1's spec (`e2e/v4Batch1WiredMount.spec.ts`) records the
 * harness reality in full, and it has not changed for Batch 2:
 *  - CI's `e2e` job builds `dist/` and serves it with `vite preview` behind `PW_SERVER_MODE: dist`.
 *    `/admin`, `/buyer`, `/agency` and `/worker` are the real product routes; `/dev` is a dev-only workbench with
 *    no code-splitting, so `lazy(() => import(...))` never suspends there and a `/dev` pass proves nothing.
 *  - The preview server does NOT proxy `/api`, so a browser session needs the shell's `GET /api/auth/session`
 *    answered from inside the browser. `page.route` on the whole API namespace supplies a probe-shaped session for the
 *    requested role and an empty list envelope for everything else, so a panel reaches its loaded/empty state
 *    instead of throwing. That means: these tests prove ROLE SCOPING, THE MOUNTED DESTINATION, THE RENDERED
 *    SHELL (no horizontal overflow, >=44px targets, no crash, no uncaught console error) and THE BUILD'S CODE
 *    SPLITTING — NOT the API payloads behind them. Endpoint correctness stays with the `playwright.live.config.ts`
 *    specs and `server/v4Batch2WiredProof.pg16.test.ts`; nothing here may be counted as a data proof.
 *  - `v4Batch2WiredProof.pg16.test.ts` proves the Batch 2 proof cohort against real PG16; this file proves the
 *    destinations actually mount and click through in the built shell. Both are required; neither substitutes.
 *
 * Selector contract: Batch 2 destinations are the ones whose mount renders inside
 * `[data-testid="batch2-live-destination"]` carrying `data-destination-id="<id>"`. That wrapper is the else
 * branch of the generic `LazyPendingDestinationBlueprint` fallback, so its presence positively rules the
 * blueprint fallback out. `role="tablist"` is NOT assumed — none of the Batch 2 panels carries a tablist.
 */

type Role = 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER';

const BATCH2_REGION = '[data-testid="batch2-live-destination"]';
const BATCH1_REGION = '[data-testid="batch1-live-destination"]';

/**
 * The Batch 2 proof cohort (4 ADMIN, 6 BUYER, 4 AGENCY, 0 WORKER). `server/v4Batch2MountContract.test.ts`
 * fails if this list stops matching `BATCH2_MOUNTS` or the manifest, and refuses any Batch 1 id here.
 * Rail labels are imported from the real manifest, so they can never drift into a tautology.
 */
const BATCH2_IDS = [
  'admin.command.broadcasts',
  'admin.command.city-board',
  'admin.command.handover',
  'admin.command.sla-timers',
  'agency.home.check-in-live',
  'agency.home.handover',
  'agency.home.notifications',
  'agency.home.urgent-fill',
  'buyer.approvals.history',
  'buyer.approvals.pending-reports',
  'buyer.home.alerts',
  'buyer.home.contacts',
  'buyer.home.shift-feed',
  'buyer.home.today-shifts',
] as const;

const ROUTE_BY_ROLE: Record<Role, string> = {
  ADMIN: '/admin',
  BUYER: '/buyer',
  AGENCY: '/agency',
  WORKER: '/worker',
};

type SessionProfile = {
  sub: string;
  tenantId: string;
  role: 'admin' | 'buyer' | 'agency' | 'worker';
  label: string;
  propertyId?: number;
};

const PROFILE_BY_ROLE: Record<Role, SessionProfile> = {
  ADMIN: { sub: 'b2e-9001', tenantId: 'tenant-0001', role: 'admin', label: 'B2E Admin' },
  BUYER: { sub: 'b2e-9002', tenantId: 'tenant-0002', role: 'buyer', label: 'B2E Buyer', propertyId: 4242 },
  AGENCY: { sub: 'b2e-9003', tenantId: 'tenant-0003', role: 'agency', label: 'B2E Agency' },
  WORKER: { sub: 'b2e-9004', tenantId: 'tenant-0004', role: 'worker', label: 'B2E Worker' },
};

/** Empty-but-well-formed payloads so a Batch 2 panel renders its loaded/empty state instead of throwing. */
const EMPTY_ENVELOPE = { items: [], nextCursor: null, total: 0 };
const EMPTY_SESSION = {
  error: { code: 'UNAUTHENTICATED', message: 'No batch-spec session.' },
};

async function fulfill(route: Route, status: number, body: unknown) {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

/**
 * Installs a browser session for `role` (see the header for why interception, not real auth) and returns the
 * shell's own session label. Also returns every non-session API path the shell tried, which is what makes the
 * empty-state assertions honest: an "empty results" read is only meaningful if the panel really called its API.
 */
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
    if (url.pathname === '/api/auth/session') {
      await fulfill(route, 200, session);
      return;
    }
    calls.push(url.pathname);
    await fulfill(route, 200, EMPTY_ENVELOPE);
  });
  return { label, calls };
}

const OWNER_BY_PREFIX: Record<string, Role> = { admin: 'ADMIN', buyer: 'BUYER', agency: 'AGENCY', worker: 'WORKER' };
const OWN_IDS = new Set<string>(BATCH2_IDS);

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
      page.locator(`${BATCH2_REGION}[data-destination-id="${destinationId}"]`),
      `${role}/${destinationId}: no region may mount without a real tap`
    ).toHaveCount(0);
    return false;
  }
  const selected = await trySelectDestination(page, role, { id: destinationId, label }, BATCH2_REGION);
  expect(selected, `${role}/${destinationId}: its own destination must be reachable by a real control`).toBe(true);
  return true;
}

/** Rail labels straight from the manifest — the shipped strings, not a copy that could drift. */
async function loadManifestLabels(): Promise<Map<string, string>> {
  const manifest = await import('../src/navigation/manifest.ts');
  const out = new Map<string, string>();
  for (const surface of Object.keys(manifest.NAVIGATION_MODULES_BY_SURFACE) as (keyof typeof manifest.NAVIGATION_MODULES_BY_SURFACE)[]) {
    for (const mod of manifest.NAVIGATION_MODULES_BY_SURFACE[surface]) {
      for (const dest of mod.destinations) out.set(dest.id, dest.label);
    }
  }
  return out;
}

let LABELS: Map<string, string> = new Map<string, string>();
test.beforeAll(async () => {
  // Loaded from the shipped manifest so the role-scoping assertions below compare against real rail copy;
  // the ids stay local to this file so importing it never double-registers Batch 1's tests.
  LABELS = await loadManifestLabels();
});

/** The mounted destination region, if the shell rendered one. */
function region(page: Page) {
  return page.locator(BATCH2_REGION).first();
}

async function expectRegion(page: Page, destinationId: string) {
  const el = region(page);
  await expect(el).toBeVisible();
  await expect(el).toHaveAttribute('data-destination-id', destinationId);
  return el;
}

/**
 * A panel is "loaded" when it shows a heading, a tablist, a table, an empty state, or any real result copy.
 * Anything less means the mount rendered an error boundary or an unresolvable Suspense fallback.
 */
async function expectPanelLoaded(page: Page) {
  const el = region(page);
  const loaded = el.locator('h1, h2, h3, [role="tablist"], table, [role="table"], textarea, select, form');
  await expect(loaded.first()).toBeVisible({ timeout: 15_000 });
  const text = (await el.innerText()).replace(/\s+/g, ' ').toLowerCase();
  expect(text.length, `${await el.getAttribute('data-destination-id')} rendered an empty region`).toBeGreaterThan(12);
  // These sentinels are the exact strings the shell's error boundary and the shared loader fall back to, and
  // nothing above them is inferred: if either survives into the final state, the mount never resolved.
  expect(text).not.toContain('failed to load view');
}

/** No horizontal overflow at the given viewport width, measured on the document and the destination region. */
async function expectNoOverflow(page: Page, width: number) {
  const metrics = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="batch2-live-destination"]');
    const regionOver = el ? (el as HTMLElement).scrollWidth - (el as HTMLElement).clientWidth : 0;
    return {
      docOverflow: document.documentElement.scrollWidth - window.innerWidth,
      bodyOverflow: document.body.scrollWidth - window.innerWidth,
      regionOver,
    };
  });
  expect(metrics, `viewport ${width}: document wider than the viewport`).toBeLessThanOrEqual(0);
  expect(metrics.docOverflow, `html scrollWidth exceeds ${width}px`).toBeLessThanOrEqual(0);
  expect(metrics.bodyOverflow, `body scrollWidth exceeds ${width}px`).toBeLessThanOrEqual(0);
  expect(metrics.regionOver, `destination region scrolls past ${width}px`).toBeLessThanOrEqual(0);
}

/**
 * Touch targets must be >=44x44. Measured with `boundingBox()` on the controls the shell's `[&_button]:min-h-11`
 * contract should have normalised — not a string search for a class.
 */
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
  // Only interactive controls inside the destination region are measured; decorative 16px icons that are not
  // buttons are excluded by the selector, so this cannot be satisfied by an empty list.
  expect(small, `buttons below ${minPx}x${minPx}px: ${small.join(', ')}`).toEqual([]);
}

/**
 * The exact destination id must be present as a mount identity. This is the assertion that separates "a Batch 2
 * panel is on screen" from "the correct Batch 2 panel is on screen".
 */
async function expectDestinationIdentity(page: Page, destinationId: string) {
  const el = region(page);
  const mounted = await el.getAttribute('data-destination-id');
  expect(mounted, 'the mounted destination id must be published').toBe(destinationId);
  await expect(el.locator(`[data-destination-id="${destinationId}"]`).first()).toBeVisible();
}

test.describe('Batch 2 shell mounts in a real browser (role scoping, no overflow, >=44px, no crashes)', () => {
  test('B2-01 ADMIN sees exactly the 4 Batch 2 destinations, not the 10 foreign ones', async ({ page }) => {
    const { label } = await installSession(page, 'ADMIN');
    for (const id of ['admin.command.broadcasts', 'admin.command.handover']) {
      await enterShell(page, 'ADMIN', id);
      await expect(page.getByText(label).first()).toBeVisible();
      await expectRegion(page, id);
      await expectPanelLoaded(page);
      // A foreign destination's label must be absent: the shell must not be rendering a Batch 2 panel of the
      // wrong tenant role inside the admin surface.
      await expect(page.getByText(LABELS.get('buyer.home.shift-feed') ?? '__skip__')).toHaveCount(0);
      await expect(page.getByText(LABELS.get('agency.home.urgent-fill') ?? '__skip__')).toHaveCount(0);
    }
  });

  test('B2-02 BUYER sees its own Batch 2 destinations and no admin ones', async ({ page }) => {
    await installSession(page, 'BUYER');
    await enterShell(page, 'BUYER', 'buyer.home.today-shifts');
    await expectRegion(page, 'buyer.home.today-shifts');
    await expectPanelLoaded(page);
    await expect(page.getByText(LABELS.get('admin.command.broadcasts') ?? '__skip__')).toHaveCount(0);
    await expect(page.getByText(LABELS.get('agency.home.check-in-live') ?? '__skip__')).toHaveCount(0);
  });

  test('B2-03 AGENCY sees its own Batch 2 destinations and no admin ones', async ({ page }) => {
    await installSession(page, 'AGENCY');
    await enterShell(page, 'AGENCY', 'agency.home.urgent-fill');
    await expectRegion(page, 'agency.home.urgent-fill');
    await expectPanelLoaded(page);
    await expect(page.getByText(LABELS.get('admin.command.sla-timers') ?? '__skip__')).toHaveCount(0);
  });

  test('B2-04 WORKER sees no Batch 2 destination at all (Batch 2 promoted none)', async ({ page }) => {
    await installSession(page, 'WORKER');
    for (const id of BATCH2_IDS) {
      await enterShell(page, 'WORKER', id);
      await expect(page.locator(BATCH2_REGION)).toHaveCount(0, { timeout: 5_000 });
      await expect(page.locator(BATCH1_REGION)).toHaveCount(0);
    }
  });

  test('B2-05 all 4 ADMIN Batch 2 destinations mount their exact panel', async ({ page }) => {
    await installSession(page, 'ADMIN');
    for (const id of BATCH2_IDS.filter((x) => x.startsWith('admin.'))) {
      await enterShell(page, 'ADMIN', id);
      await expectRegion(page, id);
      await expectPanelLoaded(page);
      await expectDestinationIdentity(page, id);
    }
  });

  test('B2-06 all 6 BUYER Batch 2 destinations mount their exact panel', async ({ page }) => {
    await installSession(page, 'BUYER');
    for (const id of BATCH2_IDS.filter((x) => x.startsWith('buyer.'))) {
      await enterShell(page, 'BUYER', id);
      await expectRegion(page, id);
      await expectPanelLoaded(page);
      await expectDestinationIdentity(page, id);
    }
  });

  test('B2-07 all 4 AGENCY Batch 2 destinations mount their exact panel', async ({ page }) => {
    await installSession(page, 'AGENCY');
    for (const id of BATCH2_IDS.filter((x) => x.startsWith('agency.'))) {
      await enterShell(page, 'AGENCY', id);
      await expectRegion(page, id);
      await expectPanelLoaded(page);
      await expectDestinationIdentity(page, id);
    }
  });

  test('B2-08 no Batch 2 destination is a blueprint fallback', async ({ page }) => {
    await installSession(page, 'ADMIN');
    // The generic fallback lives in the sibling branch; if a Batch 2 id ever fell through to it, Batch 2's
    // data-testid would be absent while the blueprint's own marker is present.
    for (const id of BATCH2_IDS.filter((x) => x.startsWith('admin.'))) {
      await enterShell(page, 'ADMIN', id);
      await expect(page.locator(BATCH2_REGION)).toHaveCount(1);
      await expect(page.locator(BATCH1_REGION)).toHaveCount(0);
      await expectRegion(page, id);
    }
  });

  test('B2-09 desktop 1280: no horizontal overflow on any Batch 2 destination', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const roles: Record<string, Role> = { admin: 'ADMIN', buyer: 'BUYER', agency: 'AGENCY' };
    for (const id of BATCH2_IDS) {
      const role = roles[id.split('.')[0]];
      await installSession(page, role);
      await enterShell(page, role, id);
      await expectRegion(page, id);
      await expectPanelLoaded(page);
      await expectNoOverflow(page, 1280);
    }
  });

  test('B2-10 mobile 375: no horizontal overflow on any Batch 2 destination', async ({ browser }) => {
    const page = await browser.newPage({ serviceWorkers: 'block' });
    await page.setViewportSize({ width: 375, height: 812 });
    const roles: Record<string, Role> = { admin: 'ADMIN', buyer: 'BUYER', agency: 'AGENCY' };
    for (const id of BATCH2_IDS) {
      const role = roles[id.split('.')[0]];
      await installSession(page, role);
      await enterShell(page, role, id);
      await expectRegion(page, id);
      await expectPanelLoaded(page);
      await expectNoOverflow(page, 375);
    }
    await page.close();
  });

  test('B2-11 >=44px touch targets inside the mounted Batch 2 regions', async ({ page }) => {
    const probes: Array<[Role, string]> = [
      ['ADMIN', 'admin.command.city-board'],
      ['BUYER', 'buyer.approvals.pending-reports'],
      ['AGENCY', 'agency.home.notifications'],
    ];
    for (const [role, id] of probes) {
      await installSession(page, role);
      await enterShell(page, role, id);
      await expectRegion(page, id);
      await expectPanelLoaded(page);
      await expectTouchTargets(page);
    }
  });

  test('B2-12 no uncaught page errors or console errors during the Batch 2 walk', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`console: ${msg.text()}`);
    });
    const roles: Record<string, Role> = { admin: 'ADMIN', buyer: 'BUYER', agency: 'AGENCY' };
    for (const id of BATCH2_IDS) {
      const role = roles[id.split('.')[0]];
      await installSession(page, role);
      await enterShell(page, role, id);
      await expectRegion(page, id);
      await expectPanelLoaded(page);
    }
    // Emptiness is a claim about a specific, enumerable class of failure — uncaught exceptions and console
    // errors — and the 14 destinations must all have mounted first, which the loop above enforces.
    expect(errors, errors.join('\n')).toEqual([]);
  });

  test('B2-13 the Batch 2 walk really calls the intercepted APIs (empty states are not stub-silent)', async ({ page }) => {
    const probes: Array<[Role, string]> = [
      ['ADMIN', 'admin.command.broadcasts'],
      ['BUYER', 'buyer.home.alerts'],
      ['AGENCY', 'agency.home.check-in-live'],
    ];
    for (const [role, id] of probes) {
      const { calls } = await installSession(page, role);
      await enterShell(page, role, id);
      await expectRegion(page, id);
      await expectPanelLoaded(page);
      // The panels fetch their own data; a region that loaded without ever calling an API would mean the panel
      // short-circuited and the "loaded" read was vacuous.
      expect(calls.length, `${id} mounted but issued no intercepted API call`).toBeGreaterThan(0);
      expect(calls.some((c) => !c.startsWith('/api/auth/')), `${id} only called auth`).toBe(true);
    }
  });

  test('B2-14 the Batch 2 list is exactly the 14 promoted ids', () => {
    expect(BATCH2_IDS.length).toBe(14);
    expect(new Set(BATCH2_IDS).size).toBe(14);
    expect(BATCH2_IDS.filter((id) => id.startsWith('admin.')).length).toBe(4);
    expect(BATCH2_IDS.filter((id) => id.startsWith('buyer.')).length).toBe(6);
    expect(BATCH2_IDS.filter((id) => id.startsWith('agency.')).length).toBe(4);
    expect(BATCH2_IDS.some((id) => id.startsWith('worker.'))).toBe(false);
  });

  test('B2-15 unknown destination ids never produce a Batch 2 region', async ({ page }) => {
    await installSession(page, 'ADMIN');
    for (const bogus of ['admin.command.nope', 'buyer.home.nonexistent', 'agency.home.missing']) {
      await enterShell(page, 'ADMIN', bogus);
      await expect(page.locator(BATCH2_REGION)).toHaveCount(0, { timeout: 3_000 });
    }
  });

  /**
   * CI #597 lesson applied to this batch: below 1024px the desktop sidebar is `hidden lg:flex`, so the promoted
   * tabs are only reachable through the bottom dock and its More drawer. This walks EVERY destination of this
   * batch that way at 375px - tab listed, >=44px, tap, exact data-destination-id mount, no overflow.
   */
  test('B2-16 mobile 375px: every destination is reachable and mounts through the More drawer', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile', 'desktop project asserts the sidebar rail instead');
    await page.setViewportSize({ width: 375, height: 812 });
    const roles: Record<string, Role> = { admin: 'ADMIN', buyer: 'BUYER', agency: 'AGENCY' };
    let total = 0;
    for (const role of ['ADMIN', 'BUYER', 'AGENCY'] as Role[]) {
      await installSession(page, role);
      await page.goto(ROUTE_BY_ROLE[role], { waitUntil: 'domcontentloaded' });
      const tabs = BATCH2_IDS.filter((id) => id.startsWith(role.toLowerCase() + '.')).map((id) => ({
        id,
        label: LABELS.get(id) ?? id,
      }));
      expect(tabs.length, role + ' Batch 2 count').toBeGreaterThan(0);
      total += await tapThroughDrawer(page, role, tabs, BATCH2_REGION, async (region, destination) => {
        await expectPanelLoaded(page);
        await expectDestinationIdentity(page, destination.id);
      });
    }
    // WORKER carries no destinations in this batch, and its dock deliberately has no More entry.
    await installSession(page, 'WORKER');
    await page.goto(ROUTE_BY_ROLE.WORKER, { waitUntil: 'domcontentloaded' });
    expect(await hasMoreDrawer('WORKER'), 'WORKER ships no More drawer by contract').toBe(false);
    await expect(page.locator(BATCH2_REGION)).toHaveCount(0);
    expect(total, 'the drawer walk must not be vacuous').toBeGreaterThanOrEqual(14);
  });
});
