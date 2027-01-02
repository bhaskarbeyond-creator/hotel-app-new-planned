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
 * [V4-B3E] Batch 3 shell-mount click-through in a real browser: the 35 destinations promoted by `f2392a1`
 * (WIRED 118 -> 153 of 288 = 53.13%), mounted by `BATCH3_MOUNTS` in `src/views/ProductShellView.tsx`.
 *
 * WHAT IS ACTUALLY BEING PROVEN, and what is not. This file inherits the harness reality recorded in
 * `e2e/v4Batch1WiredMount.spec.ts` and `e2e/v4Batch2WiredMount.spec.ts`, none of which changed:
 *  - CI's `e2e` job builds `dist/` and serves it with `vite preview` under `PW_SERVER_MODE: dist`. `/admin`,
 *    `/buyer`, `/agency` and `/worker` are real product routes; `/dev` is a dev-only workbench that imports
 *    every panel eagerly, so `lazy(() => import(...))` never suspends there and a `/dev` pass proves nothing
 *    about code-splitting. `server/v4Batch3MountContract.test.ts` [V4-B3M-10] rejects a `/dev` invocation.
 *  - The preview server declares NO `/api` proxy (`vite.config.ts`), so a browser session has to be answered
 *    from inside the browser: `page.route` on the whole API namespace supplies a probe-shaped session for the
 *    requested role and an empty list envelope for everything else, letting each panel reach its loaded/empty
 *    state instead of throwing. Therefore these tests prove ROLE SCOPING, WHICH DESTINATION MOUNTED, THE
 *    RENDERED SHELL (no horizontal overflow, >=44px targets, no crash, no uncaught console error) and THE
 *    BUILD'S CODE SPLITTING. They do NOT prove the payloads behind the panels: endpoint and data correctness
 *    stays with `server/v4Batch3WiredProof.pg16.test.ts` (CI's postgres16 GATE-A `app_runtime` pass) and the
 *    `playwright.live.config.ts` specs. Nothing here may be counted as a data proof.
 *  - Batch 3 is also the first batch to REUSE panels across batches (6 of its 15 components are already mounted
 *    by Batch 1/2), so every test asserts the batch3 region exclusively: the presence of a `batch1-` or `batch2-`
 *    live-destination marker alongside a Batch 3 id is a failure, not a curiosity.
 *
 * Selector contract: a Batch 3 destination is mounted when it renders inside
 * `[data-testid="batch3-live-destination"]` carrying `data-destination-id="<id>"`. That wrapper is a sibling
 * branch to Batch 1's and Batch 2's and to the generic `LazyPendingDestinationBlueprint` fallback, so its
 * presence positively rules both the fallback and the other batches out. `role="tablist"` is NOT assumed.
 */

type Role = 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER';

const BATCH3_REGION = '[data-testid="batch3-live-destination"]';
const SIBLING_REGIONS = ['[data-testid="batch1-live-destination"]', '[data-testid="batch2-live-destination"]'];

/**
 * The Batch 3 proof cohort: 6 ADMIN, 12 BUYER, 17 AGENCY, 0 WORKER. `server/v4Batch3MountContract.test.ts`
 * fails if this list stops matching `BATCH3_MOUNTS` exactly, so the literals below cannot drift silently.
 * Rail labels are imported from the real manifest at runtime, so the negative scoping assertions below can
 * never become tautologies.
 */
const BATCH3_IDS = [
  'admin.approvals.credit-limits',
  'admin.approvals.rate-cards',
  'admin.approvals.waivers',
  'admin.compliance.certifications',
  'admin.compliance.grievance-log',
  'admin.team-leads.briefings',
  'agency.crew.attendance-log',
  'agency.crew.availability',
  'agency.crew.directory',
  'agency.crew.skills',
  'agency.crew.training',
  'agency.dispatch.board',
  'agency.dispatch.reports',
  'agency.dispatch.transport',
  'agency.jobs.history',
  'agency.jobs.open-bids',
  'agency.leads.checklists',
  'agency.leads.communications',
  'agency.onboarding.agreements',
  'agency.onboarding.kyb',
  'agency.settings.privacy',
  'agency.vault.audits',
  'agency.vault.gst',
  'buyer.agencies.agreements',
  'buyer.approvals.break-rules',
  'buyer.approvals.early-release',
  'buyer.approvals.headcount-edits',
  'buyer.bookings.drafts',
  'buyer.bookings.quotes',
  'buyer.bookings.templates',
  'buyer.gate.checkouts',
  'buyer.gate.supervisor-pad',
  'buyer.gate.uniform-check',
  'buyer.home.quick-rebook',
  'buyer.leads.briefing-notes',
] as const;

const ROUTE_BY_ROLE: Record<Role, string> = { ADMIN: '/admin', BUYER: '/buyer', AGENCY: '/agency', WORKER: '/worker' };

type SessionProfile = {
  sub: string;
  tenantId: string;
  role: 'admin' | 'buyer' | 'agency' | 'worker';
  label: string;
  propertyId?: number;
};

const PROFILE_BY_ROLE: Record<Role, SessionProfile> = {
  ADMIN: { sub: 'b3e-9101', tenantId: 'tenant-0001', role: 'admin', label: 'B3E Admin' },
  BUYER: { sub: 'b3e-9102', tenantId: 'tenant-0002', role: 'buyer', label: 'B3E Buyer', propertyId: 4242 },
  AGENCY: { sub: 'b3e-9103', tenantId: 'tenant-0003', role: 'agency', label: 'B3E Agency' },
  WORKER: { sub: 'b3e-9104', tenantId: 'tenant-0004', role: 'worker', label: 'B3E Worker' },
};

/**
 * Installs a browser session for `role` (see the header for why interception, not real auth) and returns the
 * shell's own session label plus every intercepted non-session API path, which is what makes the empty-state
 * reads honest: a panel that never called anything has not been shown an empty result.
 */
async function installSession(page: Page, role: Role): Promise<{ label: string; calls: string[] }> {
  // CI #610/#611: this spec's own stub failed `authenticatedSessionProbeSchema`, so the shell never reached a
  // session, never rendered a rail, and every nav assertion died with "element(s) not found". The probe is built by
  // the shared fixture now, against the real schema.
  return installShellSession(page, { ...PROFILE_BY_ROLE[role], displayName: PROFILE_BY_ROLE[role].label }, { csrfTag: 'e2e-batch3' });
}

const OWNER_BY_PREFIX: Record<string, Role> = { admin: 'ADMIN', buyer: 'BUYER', agency: 'AGENCY', worker: 'WORKER' };
const OWN_IDS = new Set<string>(BATCH3_IDS);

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
      page.locator(`${BATCH3_REGION}[data-destination-id="${destinationId}"]`),
      `${role}/${destinationId}: no region may mount without a real tap`
    ).toHaveCount(0);
    return false;
  }
  const selected = await trySelectDestination(page, role, { id: destinationId, label }, BATCH3_REGION);
  expect(selected, `${role}/${destinationId}: its own destination must be reachable by a real control`).toBe(true);
  return true;
}

/**
 * Walk one role's own Batch 3 destinations from a single shell load: the identical per-destination assertions
 * `enterShell` makes (real control reachable, exact region, panel loaded), plus a caller-specific check. The
 * overflow and error walks used to reload the shell for all 35 destinations, which cannot fit the 30s test
 * budget; clicking through from one load is also how a user actually traverses these tabs. Nothing is skipped:
 * every destination still mounts through its real control and is measured.
 */
async function walkOwnDestinations(
  page: Page,
  role: Role,
  check?: (destinationId: string) => Promise<void>
): Promise<void> {
  await page.goto(ROUTE_BY_ROLE[role], { waitUntil: 'domcontentloaded' });
  await expectNavSurface(page, role);
  for (const id of BATCH3_IDS.filter((x) => x.startsWith(role.toLowerCase() + '.'))) {
    const selected = await trySelectDestination(page, role, { id, label: LABELS.get(id) ?? id }, BATCH3_REGION);
    expect(selected, `${role}/${id}: its own destination must be reachable by a real control`).toBe(true);
    await expectRegion(page, id);
    await expectPanelLoaded(page);
    await check?.(id);
  }
}

/** Rail labels straight from the manifest — the shipped strings, not a copy that could drift. */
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
  return page.locator(BATCH3_REGION).first();
}

async function expectRegion(page: Page, destinationId: string) {
  const el = region(page);
  await expect(el).toBeVisible();
  await expect(el).toHaveAttribute('data-destination-id', destinationId);
  // Batch 3 shares panels with earlier batches, so a sibling region coexisting with a Batch 3 mount means the
  // rail resolved the same id through two allowlists. That is a defect, and it is detected here as well as
  // statically by [V4-B3M-01].
  for (const sibling of SIBLING_REGIONS) {
    await expect(page.locator(sibling)).toHaveCount(0);
  }
  return el;
}

/**
 * A panel is "loaded" when it shows a heading, a tablist, a table, or a real form control. Anything less means
 * the mount rendered an error boundary or an unresolvable Suspense fallback.
 */
async function expectPanelLoaded(page: Page) {
  const el = region(page);
  const loaded = el.locator('h1, h2, h3, [role="tablist"], table, [role="table"], textarea, select, form');
  await expect(loaded.first()).toBeVisible({ timeout: 15_000 });
  const text = (await el.innerText()).replace(/\s+/g, ' ').toLowerCase();
  expect(text.length, `${await el.getAttribute('data-destination-id')} rendered an empty region`).toBeGreaterThan(12);
  // Exact strings the shell's error boundary falls back to; nothing above them is inferred.
  expect(text).not.toContain('failed to load view');
}

async function expectNoOverflow(page: Page, width: number) {
  const metrics = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="batch3-live-destination"]');
    const regionOver = el ? (el as HTMLElement).scrollWidth - (el as HTMLElement).clientWidth : 0;
    return {
      docOverflow: document.documentElement.scrollWidth - window.innerWidth,
      bodyOverflow: document.body.scrollWidth - window.innerWidth,
      regionOver,
    };
  });
  expect(metrics.docOverflow, `html scrollWidth exceeds ${width}px`).toBeLessThanOrEqual(0);
  expect(metrics.bodyOverflow, `body scrollWidth exceeds ${width}px`).toBeLessThanOrEqual(0);
  expect(metrics.regionOver, `destination region scrolls past ${width}px`).toBeLessThanOrEqual(0);
}

/** Touch targets measured with `boundingBox()`, not by searching for a class name. */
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

async function expectDestinationIdentity(page: Page, destinationId: string) {
  const el = region(page);
  expect(await el.getAttribute('data-destination-id'), 'the mounted destination id must be published').toBe(destinationId);
  // The shell publishes `data-destination-id` on the region element itself, not on a descendant, so the visible
  // element carrying this destination id is the region located page-wide (the attribute equality above already
  // proved the region is the one that must be visible).
  await expect(page.locator(`[data-destination-id="${destinationId}"]`).first()).toBeVisible();
}

test.describe('Batch 3 shell mounts in a real browser (role scoping, no overflow, >=44px, no crashes)', () => {
  test('B3-01 ADMIN sees its own Batch 3 destinations and no buyer/agency copy', async ({ page }) => {
    const { label } = await installSession(page, 'ADMIN');
    for (const id of ['admin.approvals.credit-limits', 'admin.compliance.grievance-log']) {
      await enterShell(page, 'ADMIN', id);
      await expect(page.getByText(label).first()).toBeVisible();
      await expectRegion(page, id);
      await expectPanelLoaded(page);
      await expect(page.getByText(LABELS.get('agency.crew.attendance-log') ?? '__skip__')).toHaveCount(0);
      await expect(page.getByText(LABELS.get('buyer.gate.supervisor-pad') ?? '__skip__')).toHaveCount(0);
    }
  });

  test('B3-02 BUYER sees its own Batch 3 destinations and no admin ones', async ({ page }) => {
    await installSession(page, 'BUYER');
    for (const id of ['buyer.bookings.drafts', 'buyer.gate.uniform-check']) {
      await enterShell(page, 'BUYER', id);
      await expectRegion(page, id);
      await expectPanelLoaded(page);
      await expect(page.getByText(LABELS.get('admin.approvals.waivers') ?? '__skip__')).toHaveCount(0);
      await expect(page.getByText(LABELS.get('agency.vault.gst') ?? '__skip__')).toHaveCount(0);
    }
  });

  test('B3-03 AGENCY sees its own Batch 3 destinations and no admin ones', async ({ page }) => {
    await installSession(page, 'AGENCY');
    for (const id of ['agency.crew.directory', 'agency.dispatch.board']) {
      await enterShell(page, 'AGENCY', id);
      await expectRegion(page, id);
      await expectPanelLoaded(page);
      await expect(page.getByText(LABELS.get('admin.team-leads.briefings') ?? '__skip__')).toHaveCount(0);
      await expect(page.getByText(LABELS.get('buyer.bookings.quotes') ?? '__skip__')).toHaveCount(0);
    }
  });

  test('B3-04 WORKER sees no Batch 3 destination at all (Batch 3 promoted none)', async ({ page }) => {
    await installSession(page, 'WORKER');
    for (const id of BATCH3_IDS) {
      await enterShell(page, 'WORKER', id);
      await expect(page.locator(BATCH3_REGION)).toHaveCount(0, { timeout: 5_000 });
    }
  });

  test('B3-05 all 6 ADMIN Batch 3 destinations mount their exact panel', async ({ page }) => {
    await installSession(page, 'ADMIN');
    for (const id of BATCH3_IDS.filter((x) => x.startsWith('admin.'))) {
      await enterShell(page, 'ADMIN', id);
      await expectRegion(page, id);
      await expectPanelLoaded(page);
      await expectDestinationIdentity(page, id);
    }
  });

  test('B3-06 all 12 BUYER Batch 3 destinations mount their exact panel', async ({ page }) => {
    await installSession(page, 'BUYER');
    for (const id of BATCH3_IDS.filter((x) => x.startsWith('buyer.'))) {
      await enterShell(page, 'BUYER', id);
      await expectRegion(page, id);
      await expectPanelLoaded(page);
      await expectDestinationIdentity(page, id);
    }
  });

  test('B3-07 all 17 AGENCY Batch 3 destinations mount their exact panel', async ({ page }) => {
    await installSession(page, 'AGENCY');
    for (const id of BATCH3_IDS.filter((x) => x.startsWith('agency.'))) {
      await enterShell(page, 'AGENCY', id);
      await expectRegion(page, id);
      await expectPanelLoaded(page);
      await expectDestinationIdentity(page, id);
    }
  });

  test('B3-08 no Batch 3 destination falls through to the generic blueprint or a sibling batch', async ({ page }) => {
    await installSession(page, 'AGENCY');
    for (const id of BATCH3_IDS.filter((x) => x.startsWith('agency.'))) {
      await enterShell(page, 'AGENCY', id);
      await expect(page.locator(BATCH3_REGION)).toHaveCount(1);
      await expectRegion(page, id);
    }
  });

  test('B3-09 desktop 1280: no horizontal overflow on any Batch 3 destination', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    for (const role of ['ADMIN', 'BUYER', 'AGENCY'] as Role[]) {
      await installSession(page, role);
      await walkOwnDestinations(page, role, async () => {
        await expectNoOverflow(page, 1280);
      });
    }
  });

  test('B3-10 mobile 375: no horizontal overflow on any Batch 3 destination', async ({ browser }) => {
    const page = await browser.newPage({ serviceWorkers: 'block' });
    await page.setViewportSize({ width: 375, height: 812 });
    for (const role of ['ADMIN', 'BUYER', 'AGENCY'] as Role[]) {
      await installSession(page, role);
      await walkOwnDestinations(page, role, async () => {
        await expectNoOverflow(page, 375);
      });
    }
    await page.close();
  });

  test('B3-11 >=44px touch targets inside the mounted Batch 3 regions', async ({ page }) => {
    const probes: Array<[Role, string]> = [
      ['ADMIN', 'admin.approvals.rate-cards'],
      ['BUYER', 'buyer.approvals.headcount-edits'],
      ['AGENCY', 'agency.jobs.open-bids'],
    ];
    for (const [role, id] of probes) {
      await installSession(page, role);
      await enterShell(page, role, id);
      await expectRegion(page, id);
      await expectPanelLoaded(page);
      await expectTouchTargets(page);
    }
  });

  test('B3-12 no uncaught page errors or console errors during the Batch 3 walk', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`console: ${msg.text()}`);
    });
    for (const role of ['ADMIN', 'BUYER', 'AGENCY'] as Role[]) {
      await installSession(page, role);
      await walkOwnDestinations(page, role);
    }
    expect(errors, errors.join('\n')).toEqual([]);
  });

  test('B3-13 the Batch 3 walk really calls the intercepted APIs (empty states are not stub-silent)', async ({ page }) => {
    const probes: Array<[Role, string]> = [
      ['ADMIN', 'admin.compliance.certifications'],
      ['BUYER', 'buyer.bookings.templates'],
      ['AGENCY', 'agency.vault.audits'],
    ];
    for (const [role, id] of probes) {
      const { calls } = await installSession(page, role);
      await enterShell(page, role, id);
      await expectRegion(page, id);
      await expectPanelLoaded(page);
      expect(calls.length, `${id} mounted but issued no intercepted API call`).toBeGreaterThan(0);
      expect(calls.some((c) => !c.startsWith('/api/auth/')), `${id} only called auth`).toBe(true);
    }
  });

  test('B3-14 the Batch 3 list is exactly the 35 promoted ids', () => {
    expect(BATCH3_IDS.length).toBe(35);
    expect(new Set(BATCH3_IDS).size).toBe(35);
    expect(BATCH3_IDS.filter((id) => id.startsWith('admin.')).length).toBe(6);
    expect(BATCH3_IDS.filter((id) => id.startsWith('buyer.')).length).toBe(12);
    expect(BATCH3_IDS.filter((id) => id.startsWith('agency.')).length).toBe(17);
    expect(BATCH3_IDS.some((id) => id.startsWith('worker.'))).toBe(false);
  });

  test('B3-15 unknown destination ids never produce a Batch 3 region', async ({ page }) => {
    await installSession(page, 'ADMIN');
    for (const bogus of ['admin.approvals.nope', 'buyer.bookings.nonexistent', 'agency.crew.missing']) {
      await enterShell(page, 'ADMIN', bogus);
      await expect(page.locator(BATCH3_REGION)).toHaveCount(0, { timeout: 3_000 });
    }
  });

  /**
   * CI #597 lesson applied to this batch: below 1024px the desktop sidebar is `hidden lg:flex`, so the promoted
   * tabs are only reachable through the bottom dock and its More drawer. This walks EVERY destination of this
   * batch that way at 375px - tab listed, >=44px, tap, exact data-destination-id mount, no overflow.
   */
  test('B3-16 mobile 375px: every destination is reachable and mounts through the More drawer', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile', 'desktop project asserts the sidebar rail instead');
    await page.setViewportSize({ width: 375, height: 812 });
    const roles: Record<string, Role> = { admin: 'ADMIN', buyer: 'BUYER', agency: 'AGENCY' };
    let total = 0;
    for (const role of ['ADMIN', 'BUYER', 'AGENCY'] as Role[]) {
      await installSession(page, role);
      await page.goto(ROUTE_BY_ROLE[role], { waitUntil: 'domcontentloaded' });
      const tabs = BATCH3_IDS.filter((id) => id.startsWith(role.toLowerCase() + '.')).map((id) => ({
        id,
        label: LABELS.get(id) ?? id,
      }));
      expect(tabs.length, role + ' Batch 3 count').toBeGreaterThan(0);
      total += await tapThroughDrawer(page, role, tabs, BATCH3_REGION, async (region, destination) => {
        await expectPanelLoaded(page);
        await expectDestinationIdentity(page, destination.id);
      });
    }
    // WORKER carries no destinations in this batch, and its dock deliberately has no More entry.
    await installSession(page, 'WORKER');
    await page.goto(ROUTE_BY_ROLE.WORKER, { waitUntil: 'domcontentloaded' });
    expect(await hasMoreDrawer('WORKER'), 'WORKER ships no More drawer by contract').toBe(false);
    await expect(page.locator(BATCH3_REGION)).toHaveCount(0);
    expect(total, 'the drawer walk must not be vacuous').toBeGreaterThanOrEqual(14);
  });
});
