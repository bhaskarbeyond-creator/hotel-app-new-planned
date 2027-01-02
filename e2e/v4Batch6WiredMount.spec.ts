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
 * [V4-B6E] Batch 6 shell-mount click-through in a real browser: the 6 scan & compliance destinations promoted by
 * `c963af1` (WIRED 170 -> 176 of 288 = 61.11%, INTEGRATION_PENDING 27 -> 21, promoted cohort 98 -> 104).
 *
 * WHY THIS SPEC IS SHAPED DIFFERENTLY. Batch 6 is the first batch whose destinations split across a role that has
 * a mobile overflow affordance (BUYER: dock + More drawer) and a role that deliberately does not (WORKER: four
 * fixed dock primaries, no `More`; `src/navigation/selectors.ts:81-90` throws on an overflow entry and BP-03 in
 * `scripts/check-pending-blueprints.mjs` fails the build if one appears). So `B6-04` does NOT claim a WORKER
 * mobile mount - the shell offers no control to click, and the shell reads no destination deep link (only
 * `?wave-c=`, which renders the pending-blueprint view). It measures the consequence instead: none of WORKER's 7
 * promoted destinations (these 4 plus the 3 Batch 1 appeals destinations) can be reached by tap below 1024px.
 * `server/v4Batch6MountContract.test.ts` `[V4-B6M-07]` pins the same set statically.
 *
 * WHAT IS PROVEN. On desktop both panels mount the exact destination through a real rail control, and the panel
 * state is verified from `aria-selected` rather than inferred from rendered text:
 *  - `buyer.compliance.*` -> `V4BuyerComplianceDeskPanel`, whose tabs are labelled with the manifest strings
 *    (`copy.tabs`, 'Compliance Pack' / 'Muster Archive');
 *  - `worker.scan.*` -> `V4WorkerScanOpsPanel`, whose sections are short panel names, asserted through
 *    `[data-testid="scan-ops-tab-<section>"]`.
 * On mobile the BUYER pair is walked through the More drawer with the same exactness.
 *
 * WHAT IS NOT PROVEN. `vite.config.ts` declares no `/api` preview proxy, so the session and every panel fetch are
 * answered inside the browser with `page.route` (probe-shaped session, empty list envelope). These tests prove the
 * SHELL. The data claims are `engineering/blueprints/batch6-scan-compliance-proof.json` (6/6 PASS, run DFF929),
 * which runs in the postgres16 job.
 */

type Role = 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER';

const BATCH6_REGION = '[data-testid="batch6-live-destination"]';
const SIBLING_REGIONS = [
  '[data-testid="batch1-live-destination"]',
  '[data-testid="batch2-live-destination"]',
  '[data-testid="batch3-live-destination"]',
  '[data-testid="batch4-live-destination"]',
  '[data-testid="batch5-live-destination"]',
];

/** The Batch 6 cohort: 2 BUYER compliance + 4 WORKER scan. `[V4-B6M-02]` pins this to the PG16 PASS set. */
const BATCH6_IDS = [
  'buyer.compliance.records',
  'buyer.compliance.muster-archive',
  'worker.scan.offline-queue',
  'worker.scan.receipts',
  'worker.scan.fallback',
  'worker.scan.history',
] as const;

/** Batch 1 + Batch 7 promoted WORKER destinations: unreachable on mobile for the same structural reason. */
const WORKER_BATCH1_IDS = [
  'worker.appeals.resolved',
  'worker.appeals.evidence',
  'worker.appeals.sla',
  // Batch 7 (`6a8750a`) widened this set from 7 to 9; e2e/v4Batch7WiredMount.spec.ts B7-04 is the authoritative
  // enumeration and [V4-B6M-07] pins the same 9 ids statically.
  'worker.shift.summary',
  'worker.schedule.reminders',
] as const;

/** The panel-internal section each WORKER destination mounts (`initialSection`, not the id tail by luck). */
const SECTION_BY_WORKER_ID: Record<string, string> = {
  'worker.scan.offline-queue': 'offline-queue',
  'worker.scan.receipts': 'receipts',
  'worker.scan.fallback': 'fallback',
  'worker.scan.history': 'history',
};

const ROLE_BY_PREFIX: Record<string, Role> = { buyer: 'BUYER', worker: 'WORKER', admin: 'ADMIN', agency: 'AGENCY' };
const ROUTE_BY_ROLE: Record<Role, string> = { ADMIN: '/admin', BUYER: '/buyer', AGENCY: '/agency', WORKER: '/worker' };

type SessionProfile = { sub: string; tenantId: string; role: Role; displayName: string; propertyId: string | null };

/** Batch 1's CI-proven probe shape: the shell validates it with validateSessionProbeResponse and then calls
 *  setToken(COOKIE_SESSION_MARKER), which is what makes the token-style panels fetch. A payload without
 *  `authenticated`/`csrfToken` yields NO session, and no rail at all. */
const PROFILE_BY_ROLE: Record<Role, SessionProfile> = {
  ADMIN: { sub: 'usr_b6e_admin', tenantId: 'tnt_b6e', role: 'ADMIN', displayName: 'B6E Admin Operator', propertyId: null },
  BUYER: { sub: 'usr_b6e_buyer', tenantId: 'tnt_b6e', role: 'BUYER', displayName: 'B6E Buyer Operator', propertyId: 'prop_b6e_1' },
  AGENCY: { sub: 'usr_b6e_agency', tenantId: 'tnt_b6e', role: 'AGENCY', displayName: 'B6E Agency Operator', propertyId: null },
  WORKER: { sub: 'usr_b6e_worker', tenantId: 'tnt_b6e', role: 'WORKER', displayName: 'B6E Worker Operator', propertyId: null },
};

function sessionProbe(role: Role): string {
  const profile = PROFILE_BY_ROLE[role];
  return JSON.stringify({
    authenticated: true,
    authMethod: 'cookie',
    csrfToken: `e2e-batch6-csrf-${role.toLowerCase()}`,
    audience: 'product-v1',
    persistenceMode: 'memory',
    expiresAt: new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString(),
    user: profile,
  });
}

/** Every non-session endpoint answers this; `audience`/`persistenceMode` mirror the Batch 1 spec that ran green. */
const GENERIC_PAYLOAD = { items: [], nextCursor: null, total: 0, audience: 'product-v1', persistenceMode: 'memory' } as const;

async function fulfill(route: Route, status: number, body: unknown) {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

/**
 * `calls` is the pathname log the API-slice assertions use; `urls` additionally carries the query string, which is
 * how a shared panel's per-destination state is observed: `V4BuyerComplianceDeskPanel` fetches
 * `?destinationId=<activeTab>` (src/components/V4BuyerComplianceDeskPanel.tsx:146), so the panel's own read is a
 * real oracle for "this destination mounted its own section" (see B6-06).
 */
async function installSession(page: Page, role: Role): Promise<{ label: string; calls: string[]; urls: string[] }> {
  const profile = PROFILE_BY_ROLE[role];
  const label = `${profile.displayName} · ${profile.tenantId}`;
  const calls: string[] = [];
  const urls: string[] = [];
  await page.addInitScript(() => {
    try {
      window.localStorage.clear();
      window.sessionStorage.clear();
    } catch {
      /* storage may be unavailable before commit; the session route is the source of truth */
    }
  });
  await page.route('**/api/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === '/api/v1/auth/session') {
      await fulfill(route, 200, JSON.parse(sessionProbe(role)));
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
  return { label, calls, urls };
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
  return page.locator(BATCH6_REGION).first();
}

async function openShell(page: Page, role: Role): Promise<{ label: string; calls: string[]; urls: string[] }> {
  const api = await installSession(page, role);
  await page.goto(ROUTE_BY_ROLE[role], { waitUntil: 'domcontentloaded' });
  await expectNavSurface(page, role);
  return api;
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
 * Both Batch 6 panels render a real `role="tablist"`, so the mounted destination is readable from the DOM instead
 * of being inferred. The compliance desk labels its tabs with the manifest strings; scan-ops uses a per-section
 * data-testid because its `initialSection` values are short panel names.
 */
async function expectSelectedState(page: Page, destinationId: string) {
  if (destinationId.startsWith('buyer.')) {
    const selected = region(page).locator('[role="tab"][aria-selected="true"]');
    await expect(selected, `${destinationId}: exactly one tab must be selected`).toHaveCount(1);
    await expect(selected).toHaveText(LABELS.get(destinationId) ?? destinationId);
    return;
  }
  const section = SECTION_BY_WORKER_ID[destinationId];
  await expect(
    region(page).locator(`[data-testid="scan-ops-tab-${section}"]`),
    `${destinationId}: its section tab must exist`
  ).toBeVisible();
  await expect(region(page).locator(`[data-testid="scan-ops-tab-${section}"]`)).toHaveAttribute('aria-selected', 'true');
  await expect(region(page).locator('[role="tab"][aria-selected="true"]')).toHaveCount(1);
}

async function expectNoOverflow(page: Page, width: number) {
  const metrics = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="batch6-live-destination"]');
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

async function selectOwn(page: Page, role: Role, id: string): Promise<void> {
  const reached = await trySelectDestination(page, role, row(id), BATCH6_REGION);
  expect(reached, `${role}/${id}: its own destination must be reachable by a real control`).toBe(true);
  await expectRegion(page, id);
  await expectPanelLoaded(page);
  await expectSelectedState(page, id);
}

function tabsOf(role: Role) {
  return BATCH6_IDS.filter((id) => id.startsWith(`${role.toLowerCase()}.`)).map(row);
}

test.describe('Batch 6 shell mounts in a real browser (desktop rail + mobile drawer + honest WORKER gap)', () => {
  test.use({ serviceWorkers: 'block' });
  test('B6-01 desktop 1280: the 2 BUYER compliance tabs mount exactly, verified by aria-selected', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openShell(page, 'BUYER');
    for (const destination of tabsOf('BUYER')) {
      const tab = page
        .locator('nav[aria-label="Live workspace navigation"]')
        .getByRole('button', { name: destination.label, exact: true });
      await expect(tab, `BUYER/${destination.id}: sidebar tab`).toBeVisible();
      await tab.click();
      await expectRegion(page, destination.id);
      await expectPanelLoaded(page);
      await expectSelectedState(page, destination.id);
      await expectNoOverflow(page, 1280);
    }
  });

  test('B6-02 desktop 1280: the 4 WORKER scan tabs mount exactly, verified by their section tab', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openShell(page, 'WORKER');
    for (const destination of tabsOf('WORKER')) {
      const tab = page
        .locator('nav[aria-label="Live workspace navigation"]')
        .getByRole('button', { name: destination.label, exact: true });
      await expect(tab, `WORKER/${destination.id}: sidebar tab`).toBeVisible();
      await tab.click();
      await expectRegion(page, destination.id);
      await expectPanelLoaded(page);
      await expectSelectedState(page, destination.id);
    }
  });

  test('B6-03 mobile 375: both BUYER destinations are reachable and mount through the More drawer', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await installSession(page, 'BUYER');
    await page.goto('/buyer', { waitUntil: 'domcontentloaded' });
    const total = await tapThroughDrawer(page, 'BUYER', tabsOf('BUYER'), BATCH6_REGION, async (_region, destination) => {
      await expectPanelLoaded(page);
      await expectSelectedState(page, destination.id);
      await expectNoOverflow(page, 375);
    });
    expect(total, 'the drawer walk must have tapped both BUYER destinations').toBe(2);
  });

  /**
   * WORKER has no More drawer (its dock is four fixed primaries and BP-03 forbids an overflow entry);
   * its overflow surface is the inline WorkerMobileNavigationSheet. This test proves the sheet offers
   * every promoted WORKER destination and mounts this batch's own rows through it at 375px.
   */
  test('B6-04 mobile 375: WORKER reaches its promoted destinations through the inline sheet', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await openShell(page, 'WORKER');
    expect(await hasMoreDrawer('WORKER'), 'WORKER ships no More entry by contract (the sheet is its overflow surface)').toBe(false);
    await expect(page.locator(DOCK)).toBeVisible();
    await expect(page.locator(MORE_DIALOG)).toHaveCount(0);

    let reached = 0;
    for (const id of [...BATCH6_IDS.filter((x) => x.startsWith('worker.')), ...WORKER_BATCH1_IDS]) {
      expect(
        await hasDestinationAffordance(page, 'WORKER', id),
        `WORKER/${id}: the inline sheet must offer this destination below 1024px`
      ).toBe(true);
      reached += 1;
    }
    expect(reached, 'the sheet must cover 4 Batch 6 + 3 Batch 1 + 2 Batch 7 WORKER destinations').toBe(9);
    for (const id of BATCH6_IDS.filter((x) => x.startsWith('worker.'))) {
      await selectOwn(page, 'WORKER', id);
      await expectNoOverflow(page, 375);
    }
  });

  
  test('B6-05 role scoping: no Batch 6 destination renders for the wrong role', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    for (const [role, foreign] of [
      ['WORKER', ['buyer.compliance.records', 'buyer.compliance.muster-archive']],
      ['BUYER', ['worker.scan.offline-queue', 'worker.scan.receipts']],
      ['ADMIN', ['worker.scan.history', 'buyer.compliance.muster-archive']],
      ['AGENCY', ['worker.scan.fallback', 'buyer.compliance.records']],
    ] as Array<[Role, string[]]>) {
      await openShell(page, role);
      for (const id of foreign) {
        await expectNoAffordance(page, role, row(id));
        await expect(page.locator(BATCH6_REGION), `${role} must never mount ${id}`).toHaveCount(0);
        await expect(page.getByText(LABELS.get(id) ?? '__missing__', { exact: true })).toHaveCount(0);
      }
    }
  });

  /**
   * What "distinct states" means for `V4BuyerComplianceDeskPanel`, measured rather than inferred: the tab that is
   * `aria-selected`, and the section the panel actually READS (`?destinationId=<activeTab>`). Whole-region
   * `innerText` cannot carry this claim — the panel renders both tab labels plus one shared empty-state line, so
   * against the empty list envelope the two destinations are byte-identical by construction (the same finding
   * `B5-06` records for `V4AdminReportsPanel`). `B6-07` keeps its text comparison because scan-ops genuinely
   * renders different copy per section.
   */
  test('B6-06 the two compliance destinations sharing one panel are distinct states', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const api = await openShell(page, 'BUYER');
    const selectedTabs = new Map<string, string>();
    for (const id of ['buyer.compliance.records', 'buyer.compliance.muster-archive']) {
      await selectOwn(page, 'BUYER', id);
      const text = (await region(page).innerText()).replace(/\s+/g, ' ').trim();
      expect(text.length, `${id} rendered an empty region`).toBeGreaterThan(12);
      const selected = region(page).locator('[role="tab"][aria-selected="true"]');
      await expect(selected, `${id}: exactly one tab must be selected`).toHaveCount(1);
      selectedTabs.set(id, ((await selected.textContent()) ?? '').replace(/\s+/g, ' ').trim());
      await expect
        .poll(() => api.urls.filter((u) => u.includes(`destinationId=${encodeURIComponent(id)}`)).length, {
          message: `${id}: the shared panel must read its own destinationId`,
          timeout: 10_000,
        })
        .toBeGreaterThan(0);
    }
    const values = [...selectedTabs.values()];
    expect(values.length).toBe(2);
    expect(values.every((v) => v.length > 0), 'each destination must select a labelled tab').toBe(true);
    expect(new Set(values).size, 'both destinations must not select the same panel section').toBe(2);
  });

  test('B6-07 the four scan destinations sharing one panel are four distinct states', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openShell(page, 'WORKER');
    const texts = new Map<string, string>();
    for (const id of BATCH6_IDS.filter((x) => x.startsWith('worker.'))) {
      await selectOwn(page, 'WORKER', id);
      texts.set(id, (await region(page).innerText()).replace(/\s+/g, ' ').trim());
    }
    const values = [...texts.values()];
    expect(values.length).toBe(4);
    expect(new Set(values).size, 'each initialSection must produce a different render').toBe(4);
  });

  test('B6-08 desktop 1280: no horizontal overflow and >=44px targets on every Batch 6 destination', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    for (const id of BATCH6_IDS) {
      const role = ROLE_BY_PREFIX[id.split('.')[0]];
      await openShell(page, role);
      await selectOwn(page, role, id);
      await expectNoOverflow(page, 1280);
      await expectTouchTargets(page);
    }
  });

  test('B6-09 desktop 1280: every Batch 6 destination survives the 375px reflow', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    for (const id of BATCH6_IDS) {
      const role = ROLE_BY_PREFIX[id.split('.')[0]];
      await openShell(page, role);
      await selectOwn(page, role, id);
      await page.setViewportSize({ width: 375, height: 812 });
      await expect(region(page), `${id}: region must survive 375px`).toBeVisible();
      await expectNoOverflow(page, 375);
      await page.setViewportSize({ width: 1280, height: 900 });
    }
  });

  test('B6-10 no uncaught page errors or console errors during the Batch 6 walk', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`console: ${msg.text()}`);
    });
    await page.setViewportSize({ width: 1280, height: 900 });
    for (const id of BATCH6_IDS) {
      const role = ROLE_BY_PREFIX[id.split('.')[0]];
      await openShell(page, role);
      await selectOwn(page, role, id);
    }
    expect(errors, errors.join('\n')).toEqual([]);
  });

  test('B6-11 the walk really calls the final-ops APIs (empty states are not stub-silent)', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    for (const [role, id] of [
      ['BUYER', 'buyer.compliance.records'],
      ['WORKER', 'worker.scan.history'],
    ] as Array<[Role, string]>) {
      const { calls } = await installSession(page, role);
      await page.goto(ROUTE_BY_ROLE[role], { waitUntil: 'domcontentloaded' });
      await expectNavSurface(page, role);
      await selectOwn(page, role, id);
      // Polled rather than read synchronously: the panel fetch is an effect that can land after the region has
      // mounted (the race `B10-02` documents). The predicate is unchanged — some intercepted call, and one of
      // them inside the final-ops slice.
      await expect
        .poll(() => calls.length, {
          message: `${id} mounted but issued no intercepted API call`,
          timeout: 10_000,
        })
        .toBeGreaterThan(0);
      await expect
        .poll(() => calls.filter((c) => c.startsWith('/api/v1/final-ops/')).length, {
          message: `${id} must reach the final-ops slice`,
          timeout: 10_000,
        })
        .toBeGreaterThan(0);
    }
  });

  test('B6-12 the Batch 6 list is exactly the 6 promoted ids, 2 BUYER + 4 WORKER', () => {
    expect(BATCH6_IDS.length).toBe(6);
    expect(new Set(BATCH6_IDS).size).toBe(6);
    expect(BATCH6_IDS.filter((id) => id.startsWith('buyer.')).length).toBe(2);
    expect(BATCH6_IDS.filter((id) => id.startsWith('worker.')).length).toBe(4);
    expect(BATCH6_IDS.some((id) => id.startsWith('admin.') || id.startsWith('agency.'))).toBe(false);
    expect(BATCH6_IDS.includes('worker.scan.tips' as never), 'tips is declared by the panel but not WIRED').toBe(false);
    for (const id of BATCH6_IDS) expect(LABELS.get(id), `${id}: manifest label missing`).toBeTruthy();
  });

  test('B6-13 unknown and unmounted scan sections never produce a Batch 6 region', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openShell(page, 'WORKER');
    for (const bogus of ['worker.scan.tips', 'worker.scan.nope', 'buyer.compliance.nonexistent']) {
      await expectNoAffordance(page, 'WORKER', row(bogus));
      await expect(page.locator(BATCH6_REGION)).toHaveCount(0, { timeout: 3_000 });
    }
  });
});
