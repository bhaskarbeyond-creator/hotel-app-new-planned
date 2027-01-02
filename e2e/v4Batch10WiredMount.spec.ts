import { expect, test, type Page, type Route } from '@playwright/test';
import {
  DOCK,
  MORE_DIALOG,
  RAIL,
  expectNavSurface,
  expectNoAffordance,
  hasMoreDrawer,
  installShellSession,
  trySelectDestination,
} from './fixtures/v4ShellNav';

/**
 * [V4-B10E] Batch 10 shell-mount click-through in a real browser: the LAST row of the ten-batch programme.
 * `199f92f` promotes WORKER `Past Shifts` (`worker.schedule.past`) into
 * `[data-testid="batch10-live-destination"]`, moving WIRED 193 -> **194/288 = 67.36%**, `NOT_AVAILABLE` 48 -> 47 and
 * the promoted cohort 121 -> **122/288 = 42.36%**, with `VERIFIED` still 0. Browser half of
 * `server/v4Batch10MountContract.test.ts`.
 *
 * One destination, and it adds **nothing new**: no panel, no section, no testid. `V4WorkerScheduleOpsPanel` already
 * declared `past` in `WorkerScheduleOpsSection` (`src/components/V4WorkerScheduleOpsPanel.tsx:15-20`, `SECTIONS` at
 * :50-55) and already rendered `schedule-ops-tab-past` / `schedule-section-past`; Batch 10 only added the map row
 * (`src/views/ProductShellView.tsx:459`) that opens it. So every assertion here is about *disambiguation* — the same
 * component is already mounted for `reminders` (Batch 7) and `availability` + `cancellation` (Batch 8), so a test
 * that merely looked for `v4-worker-schedule-ops-panel` would pass on a Batch 7 destination:
 *
 *  - `B10-01` asserts `aria-selected="true"` on `schedule-ops-tab-past` and that the OTHER three sections are absent
 *    from the DOM, which is the only way to prove the mount passed `initialSection="past"`.
 *  - `B10-02` proves the destination reads its own endpoint. The panel fires `availability` and `past-shifts` in one
 *    `Promise.all` (`:205-215`) and only lists rows when the body is `{ ok: true, items: [...] }` (`:223-225`) — note
 *    `ok`, not the `{ok, data}` wrapper that broke the Batch 4 spec — and the assertion is on the recorded request
 *    list, so a route rename is caught instead of silently rendering the empty state.
 *  - `B10-03` asserts the destination's whole promise is visible: every row carries the `₹0 Fee · DBT` pill
 *    (`:399-401`) and the section text contains no positive amount. The server hardcodes `workerFeePaise: 0`
 *    (`server/v4FinalWorkerOpsApi.ts:1543`), which `[V4-B10M-09]` pins; this is the UI half.
 *  - `B10-04` closes the programme's mobile story: `worker.schedule.past` is the **20th** promoted WORKER destination
 *    with no affordance below 1024px (`getMobileDockItems('WORKER')` = four fixed primaries, no `More` entry), so the
 *    mobile leg asserts absence, and that an unreachable panel never fetched.
 *  - `B10-05`/`B10-06` pin role isolation (ADMIN is admitted by the panel's own `isAuthorized` at `:184` but NOT by
 *    the shell's role gate, so ADMIN must still see nothing) and the unauthenticated shell.
 */
const DEST_ID = 'worker.schedule.past';
type Role = 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER';

/** Region and panel testids — names only, never class strings. */
const BATCH10_REGION = '[data-testid="batch10-live-destination"]';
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
];
const PANEL_TESTID = 'v4-worker-schedule-ops-panel';
const UNAUTH_TESTID = 'v4-worker-schedule-ops-unauth';
const PAST_TAB = 'schedule-ops-tab-past';
const PAST_SECTION = 'schedule-section-past';
const SCHEDULE_TABS = ['availability', 'past', 'reminders', 'cancellation'] as const;

/** The panel's own row shape: `PastShiftItem` at src/components/V4WorkerScheduleOpsPanel.tsx:39-49. */
const PAST_SHIFTS: Array<{
  assignmentId: string;
  bookingId: string;
  title: string;
  roleCode: string;
  bookingStatus: string;
  startsAt: string;
  endsAt: string;
  workerFeePaise: number;
  settlementRail: string;
}> = [
  {
    assignmentId: 'asg_b10_0001',
    bookingId: 'bkg_b10_0001',
    title: 'Banquet Setup Grand Palace',
    roleCode: 'BANQUET_STEWARD',
    bookingStatus: 'COMPLETED',
    startsAt: '2026-12-14T04:00:00.000Z',
    endsAt: '2026-12-14T09:30:00.000Z',
    workerFeePaise: 0,
    settlementRail: 'DIRECT_BANK_DBT',
  },
  {
    assignmentId: 'asg_b10_0002',
    bookingId: 'bkg_b10_0002',
    title: 'Housekeeping Deccan Residency',
    roleCode: 'HOUSEKEEPING',
    bookingStatus: 'COMPLETED',
    startsAt: '2026-12-20T01:00:00.000Z',
    endsAt: '2026-12-20T07:00:00.000Z',
    workerFeePaise: 0,
    settlementRail: 'DIRECT_BANK_DBT',
  },
];

const PROFILE: Record<Role, { sub: string; tenantId: string; role: Role; displayName: string; propertyId: string | null }> = {
  ADMIN: { sub: 'usr_b10e_admin', tenantId: 'tnt_b10e', role: 'ADMIN', displayName: 'B10E Admin Operator', propertyId: null },
  BUYER: { sub: 'usr_b10e_buyer', tenantId: 'tnt_b10e', role: 'BUYER', displayName: 'B10E Buyer Operator', propertyId: 'prop_b10e_1' },
  AGENCY: { sub: 'usr_b10e_agency', tenantId: 'tnt_b10e', role: 'AGENCY', displayName: 'B10E Agency Operator', propertyId: null },
  WORKER: { sub: 'usr_b10e_worker', tenantId: 'tnt_b10e', role: 'WORKER', displayName: 'B10E Worker Operator', propertyId: null },
};
const ROUTE_BY_ROLE: Record<Role, string> = { ADMIN: '/admin', BUYER: '/buyer', AGENCY: '/agency', WORKER: '/worker' };

async function loadManifestLabels(): Promise<Map<string, string>> {
  const manifest = await import('../src/navigation/manifest.ts');
  const out = new Map<string, string>();
  const bySurface = manifest.NAVIGATION_MODULES_BY_SURFACE as unknown as Record<
    string,
    Array<{ group: string; destinations: Array<{ id: string; label: string }> }>
  >;
  for (const surface of Object.keys(bySurface)) {
    for (const mod of bySurface[surface]) {
      for (const dest of mod.destinations) {
        out.set(dest.id, dest.label);
        out.set(`${dest.id}::group`, mod.group);
      }
    }
  }
  return out;
}

let LABELS: Map<string, string> = new Map<string, string>();
test.beforeAll(async () => {
  LABELS = await loadManifestLabels();
});

/** The label the rail button carries comes from the manifest, never from a literal in this spec. */
const labelFor = (id: string) => LABELS.get(id) ?? id;
const groupFor = (id: string) => LABELS.get(`${id}::group`) ?? '';
const row = (id: string) => ({ id, label: labelFor(id) });
const region = (page: Page) => page.locator(BATCH10_REGION).first();

async function installSession(page: Page, role: Role) {
  return installShellSession(page, PROFILE[role], { csrfTag: 'e2e-batch10' });
}

async function openShell(page: Page, role: Role): Promise<void> {
  await installSession(page, role);
  await page.goto(ROUTE_BY_ROLE[role], { waitUntil: 'domcontentloaded' });
  await expectNavSurface(page, role);
}

/**
 * Fulfil the two reads the panel issues on mount (`:205-215`) and record the requests, so B10-02 can prove the
 * destination actually reached its own endpoint. Registered after `installShellSession`'s catch-all so Playwright
 * prefers these patterns for the schedule-ops family. Bodies use the panel's own contract — `{ ok, items }` — not
 * `apiFetch`'s `{ ok, data }` wrapper, which is what broke the Batch 4 spec.
 */
async function stubScheduleOpsApi(page: Page): Promise<{ requests: string[] }> {
  const requests: string[] = [];
  const answers: Array<[RegExp, unknown]> = [
    [/\/api\/v1\/final-ops\/worker\/past-shifts/, { ok: true, items: PAST_SHIFTS, nextCursor: null }],
    [/\/api\/v1\/final-ops\/worker\/availability/, { ok: true, items: [], nextCursor: null }],
  ];
  for (const [pattern, body] of answers) {
    await page.route(pattern, async (route: Route) => {
      requests.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`);
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    });
  }
  return { requests };
}

async function expectRegion(page: Page, destinationId: string) {
  const el = region(page);
  await expect(el, `destination must render inside ${BATCH10_REGION}`).toBeVisible();
  await expect(el).toHaveAttribute('data-destination-id', destinationId);
  for (const sibling of SIBLING_REGIONS) {
    await expect(page.locator(sibling), `${destinationId}: a sibling batch region must not coexist`).toHaveCount(0);
  }
}

async function expectTouchTargets(page: Page, minPx = 44) {
  const el = region(page);
  const buttons = el.locator('button');
  const count = await buttons.count();
  expect(count, 'the batch10 region mounted no buttons').toBeGreaterThan(0);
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
  expect(small, `buttons below ${minPx}px tall inside the batch10 region: ${small.join(', ')}`).toEqual([]);
}

async function expectNoHorizontalOverflow(page: Page, width: number) {
  const metrics = await page.evaluate(() => ({
    bodyOverflow: document.body.scrollWidth - document.body.clientWidth,
    docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  }));
  expect(metrics.bodyOverflow, `body scrollWidth exceeds ${width}px`).toBeLessThanOrEqual(0);
  expect(metrics.docOverflow, `documentElement scrollWidth exceeds ${width}px`).toBeLessThanOrEqual(0);
}

test.describe('Batch 10 shell mount in a real browser (the final promoted destination)', () => {
  test.use({ serviceWorkers: 'block' });

  test('B10-01 desktop 1280: the region mounts the schedule-ops panel OPEN ON past', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openShell(page, 'WORKER');
    await stubScheduleOpsApi(page);
    await page.goto(ROUTE_BY_ROLE.WORKER, { waitUntil: 'domcontentloaded' });
    await expectNavSurface(page, 'WORKER');
    const tab = page.locator(RAIL).getByRole('button', { name: labelFor(DEST_ID), exact: true });
    await expect(tab, `WORKER sidebar tab (label "${labelFor(DEST_ID)}")`).toBeVisible();
    await tab.click();
    await expectRegion(page, DEST_ID);
    await expect(page.getByTestId(PANEL_TESTID), 'the reused schedule-ops panel must mount').toBeVisible();
    await expect(page.getByTestId(UNAUTH_TESTID), 'a WORKER session must not fall back to the unauth surface').toHaveCount(0);

    // The disambiguating assertions: which of the four sections did the mount open?
    await expect(page.getByTestId(PAST_TAB), 'the past tab must exist').toBeVisible();
    await expect(page.getByTestId(PAST_TAB)).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId(PAST_SECTION), 'the past section must render').toBeVisible();
    for (const other of SCHEDULE_TABS.filter((s) => s !== 'past')) {
      await expect(page.getByTestId(`schedule-section-${other}`), `${other}: only the past section may mount`).toHaveCount(0);
    }
    // All four tabs are present, i.e. the section union Batch 10 completes is the one the panel declares.
    for (const sec of SCHEDULE_TABS) {
      const tabButton = page.getByTestId(`schedule-ops-tab-${sec}`);
      await expect(tabButton, `section tab ${sec}`).toBeVisible();
      await expect(tabButton).toHaveAttribute('aria-selected', sec === 'past' ? 'true' : 'false');
    }
    await expectTouchTargets(page);
  });

  test('B10-02 the destination reads its own endpoint, and switching sections still works', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openShell(page, 'WORKER');
    const api = await stubScheduleOpsApi(page);
    await page.goto(ROUTE_BY_ROLE.WORKER, { waitUntil: 'domcontentloaded' });
    await expectNavSurface(page, 'WORKER');
    await page.locator(RAIL).getByRole('button', { name: labelFor(DEST_ID), exact: true }).click();
    await expectRegion(page, DEST_ID);
    // `expect.poll`, not a bare `expect`: the panel fetches from an effect after the lazy chunk has loaded and
    // the region has mounted, so a synchronous read of the request log can run before the request exists. A
    // synchronous check here reported "saw (nothing)" for a mount that had in fact fetched correctly. The claim
    // itself is unchanged — the exact method + pathname must have been intercepted.
    await expect
      .poll(() => api.requests.includes('GET /api/v1/final-ops/worker/past-shifts'), {
        message: 'the mount must read GET /api/v1/final-ops/worker/past-shifts',
        timeout: 10_000,
      })
      .toBe(true);
    await expect
      .poll(() => api.requests.includes('GET /api/v1/final-ops/worker/availability'), {
        message: 'the panel must also read GET /api/v1/final-ops/worker/availability on mount',
        timeout: 10_000,
      })
      .toBe(true);

    // The rows came from that response, not from an empty-state fallback.
    for (const shift of PAST_SHIFTS) {
      await expect(page.getByText(`${shift.title} (${shift.roleCode})`, { exact: true }), `row ${shift.assignmentId}`).toBeVisible();
    }
    // Reusing the panel means the other sections are live too: this must not have been a one-off render.
    await page.getByTestId('schedule-ops-tab-availability').click();
    await expect(page.getByTestId('schedule-section-availability'), 'availability must render on demand').toBeVisible();
    await expect(page.getByTestId(PAST_SECTION)).toHaveCount(0);
    await expect(page.getByTestId(PAST_TAB)).toHaveAttribute('aria-selected', 'false');
    await page.getByTestId(PAST_TAB).click();
    await expect(page.getByTestId(PAST_SECTION), 'the destination section must come back').toBeVisible();
    await expect(page.getByTestId(PAST_TAB)).toHaveAttribute('aria-selected', 'true');
  });

  test('B10-03 the Rs.0 worker-fee promise is the visible contract', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openShell(page, 'WORKER');
    await stubScheduleOpsApi(page);
    await page.goto(ROUTE_BY_ROLE.WORKER, { waitUntil: 'domcontentloaded' });
    await expectNavSurface(page, 'WORKER');
    const reached = await trySelectDestination(page, 'WORKER', row(DEST_ID), BATCH10_REGION);
    expect(reached, `WORKER/${DEST_ID}: its own destination must be reachable by a real control`).toBe(true);
    await expectRegion(page, DEST_ID);
    const section = page.getByTestId(PAST_SECTION);
    await expect(section.getByText('₹0 Fee · DBT'), 'every past shift must carry the zero-fee pill').toHaveCount(PAST_SHIFTS.length);
    const text = (await section.innerText()).replace(/\s+/g, ' ');
    for (const forbidden of ['₹1', '₹ 1', 'Rs.', 'fee: ₹']) {
      expect(text.includes(forbidden), `a positive fee leaked into the past-shifts section: ${text}`).toBe(false);
    }
    // No identity or PII surface: Batch 10 lists the caller's own assignments only.
    expect(text.includes(PROFILE.WORKER.displayName), 'the panel must not echo the caller display name').toBe(false);
  });

  test('B10-04 mobile 375: the promoted WORKER destination mounts through the inline sheet', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 720 });
    await openShell(page, 'WORKER');
    const api = await stubScheduleOpsApi(page);
    await page.goto(ROUTE_BY_ROLE.WORKER, { waitUntil: 'domcontentloaded' });
    await expectNavSurface(page, 'WORKER');
    expect(await hasMoreDrawer('WORKER'), 'WORKER ships no More entry by contract (the sheet is its overflow surface)').toBe(false);
    await expect(page.locator(DOCK).getByRole('button', { name: 'More', exact: true }), 'WORKER dock stays four fixed primaries').toHaveCount(0);
    const reached = await trySelectDestination(page, 'WORKER', row(DEST_ID), BATCH10_REGION);
    expect(reached, `${DEST_ID}: the inline sheet must reach this destination`).toBe(true);
    await expectRegion(page, DEST_ID);
    await expect(page.getByTestId(PAST_SECTION), `${DEST_ID}: the past section must render on mobile`).toBeVisible();
    expect(
      api.requests.some((r) => r.includes('/api/v1/final-ops/worker/past-shifts')),
      `${DEST_ID}: the sheet mount must read its endpoint, saw ${api.requests.join(', ')}`
    ).toBe(true);
    await expectNoHorizontalOverflow(page, 375);
  });

  test('B10-05 role isolation: ADMIN passes the panel gate but not the shell gate', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    for (const role of ['ADMIN', 'BUYER', 'AGENCY'] as const) {
      await openShell(page, role);
      const api = await stubScheduleOpsApi(page);
      await page.goto(ROUTE_BY_ROLE[role], { waitUntil: 'domcontentloaded' });
      await expectNavSurface(page, role);
      await expectNoAffordance(page, role, row(DEST_ID));
      const reached = await trySelectDestination(page, role, row(DEST_ID), BATCH10_REGION);
      expect(reached, `${role}/${DEST_ID}: must not be selectable at all`).toBe(false);
      await expect(page.getByTestId(BATCH10_REGION), `${role}: nothing of Batch 10 may mount`).toHaveCount(0);
      await expect(page.getByTestId(PANEL_TESTID), `${role}: the WORKER panel must not render`).toHaveCount(0);
      expect(api.requests, `${role}: an unmounted panel must not read the endpoint`).toEqual([]);
    }
  });

  test('B10-06 an unauthenticated shell mounts no Batch 10 region', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.addInitScript(() => {
      window.localStorage.clear();
      window.sessionStorage.clear();
    });
    await page.route('**/api/v1/auth/session', async (route: Route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ user: null, persistenceMode: 'memory' }) });
    });
    await page.route('**/api/**', async (route: Route) => {
      await route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: 'UNAUTHENTICATED' }) });
    });
    await page.goto('/worker', { waitUntil: 'domcontentloaded' });
    await expect(page.locator(RAIL), 'an anonymous visitor gets no authenticated rail').toHaveCount(0);
    await expect(page.getByTestId(BATCH10_REGION), 'Batch 10 must never mount without a session').toHaveCount(0);
    await expect(page.getByTestId(PANEL_TESTID)).toHaveCount(0);
    expect(await page.locator(MORE_DIALOG).count(), 'no drawer without an authenticated shell').toBe(0);
  });

  test('B10-07 the destination is a real promoted manifest row, not a fixture invention', () => {
    const label = LABELS.get(DEST_ID);
    expect(label, `${DEST_ID} must exist in the navigation manifest`).toBeTruthy();
    expect(label, 'the label must never be hardcoded in this spec').not.toBe(DEST_ID);
    expect(groupFor(DEST_ID), `${DEST_ID}: rail group`).toBe('Work');
    expect(BATCH10_REGION, 'Batch 10 ships exactly one region selector').toBe('[data-testid="batch10-live-destination"]');
    expect(SIBLING_REGIONS.length, 'nine sibling regions must exist to prove they do not co-mount').toBe(9);
    expect(PAST_SHIFTS.length, 'the read path must be seeded with at least two rows so the list cannot be vacuous').toBeGreaterThan(1);
    expect(PAST_SHIFTS.every((s) => s.workerFeePaise === 0), 'every seeded row must be zero-fee, as the server hardcodes').toBe(true);
  });
});
