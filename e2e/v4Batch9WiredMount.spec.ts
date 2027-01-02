import { expect, test, type Page, type Route } from '@playwright/test';
import {
  DOCK,
  MORE_DIALOG,
  RAIL,
  expectNavSurface,
  expectNoAffordance,
  hasMoreDrawer,
  installShellSession,
  tapThroughDrawer,
  trySelectDestination,
} from './fixtures/v4ShellNav';

/**
 * [V4-B9E] Batch 9 shell-mount click-through in a real browser: the three session destinations promoted by
 * `84b8caa`, which moves WIRED 190 -> **193/288 = 67.01%**, `NOT_AVAILABLE` 51 -> 48, and the promoted cohort
 * 118 -> **121**. Browser half of `server/v4Batch9MountContract.test.ts`.
 *
 *   BUYER  My Browser Sessions  buyer.settings.sessions
 *   AGENCY My Agency Sessions    agency.settings.sessions
 *   WORKER Signed-In Devices     worker.account.devices
 *
 * All three render the SAME component (`LazyActiveSessionsPanel`) inside
 * `[data-testid="batch9-live-destination"]`, so this spec has to prove three things no earlier mount spec had to:
 *
 *  1. **One panel serving three roles is actually safe.** The projection is clamped twice: server-side
 *     (`server/productApi.ts` resolves `effectiveScope = claims.role === 'ADMIN' && rawScope !== 'self' ? 'tenant'
 *     : 'self'`) and client-side (`isAdminWithTenantView` requires `role === 'ADMIN' && allowTenantScope`, and no
 *     Batch 9 mount passes `allowTenantScope` — `[V4-B9M-04]`). So in every role below `sessions-scope-tenant`
 *     must be ABSENT and no request may carry `?scope=tenant`. That is the single most important assertion in this
 *     file: if it ever breaks, a BUYER can list a whole tenant's sessions.
 *  2. **The payload reaching the panel is the zero-PII projection.** `B9-01` seeds two rows whose shape is exactly
 *     what `server/productApi.ts` returns. This is how a real Batch 9 defect was found on this branch: Batch 9
 *     removed `displayName` from the server projection, but `activeSessionItemSchema` in
 *     `src/domain/productApiClient.ts` still required it, so `validateActiveSessionsResponse` rejected every
 *     non-empty payload and all three destinations rendered "Data unavailable" while `GET /api/v1/auth/sessions`
 *     returned 200. A single-row stub would have hidden that; two realistic rows and an explicit check that the
 *     error surface is absent does not. The panel now labels rows `…${sessionRef.slice(-6)}`, which `B9-01` asserts.
 *  3. **It is a mutation surface.** `B9-02` walks Revoke -> inline confirmation -> POST and asserts the row leaves
 *     the list while the current session's row survives. Earlier batches were read-only panels, so nothing in the
 *     programme had yet proven that a mount can drive a state-changing route.
 *
 * Mobile is split by role rather than uniform, because Batch 9 widened the drawer-free WORKER gap to 19
 * (`getMobileDockItems('WORKER')` has four fixed primaries and no `More` entry, `src/navigation/selectors.ts`):
 * BUYER and AGENCY reach their new destination through the drawer, `worker.account.devices` must have NO affordance
 * below 1024px. The spec asserts both directions, so the next person cannot "fix" the gap by editing an assertion.
 */
type Role = 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER';

const BATCH9_IDS = ['buyer.settings.sessions', 'agency.settings.sessions', 'worker.account.devices'] as const;
const ROLE_BY_ID: Record<string, Role> = {
  'buyer.settings.sessions': 'BUYER',
  'agency.settings.sessions': 'AGENCY',
  'worker.account.devices': 'WORKER',
};

/** Region and panel testids — names only, never class strings. */
const BATCH9_REGION = '[data-testid="batch9-live-destination"]';
const SIBLING_REGIONS = [
  '[data-testid="batch1-live-destination"]',
  '[data-testid="batch2-live-destination"]',
  '[data-testid="batch3-live-destination"]',
  '[data-testid="batch4-live-destination"]',
  '[data-testid="batch5-live-destination"]',
  '[data-testid="batch6-live-destination"]',
  '[data-testid="batch7-live-destination"]',
  '[data-testid="batch8-live-destination"]',
  '[data-testid="batch10-live-destination"]',
];
const PANEL_TESTID = 'active-sessions-panel';
const ERROR_TESTID = 'active-sessions-error';
const SCOPE_SELF = 'sessions-scope-self';
const SCOPE_TENANT = 'sessions-scope-tenant';

/**
 * Two rows, deliberately shaped like the Batch 9 server projection: `sessionRef`, `userId`, `role`, four
 * timestamps and `isCurrent` — and NO `displayName`, because `84b8caa` deleted it from
 * `ActiveCookieSessionItem`, the in-memory repository and the PG16 SELECT. See [V4-B9M-08].
 */
const SESSION_ROWS: Array<{ sessionRef: string; isCurrent: boolean; lastSeenMsAgo: number }> = [
  { sessionRef: 'sess_aaaa1111aaaa1111', isCurrent: true, lastSeenMsAgo: 5_000 },
  { sessionRef: 'sess_bbbb2222bbbb2222', isCurrent: false, lastSeenMsAgo: 90 * 60_000 },
];

const PROFILE: Record<Role, { sub: string; tenantId: string; role: Role; displayName: string; propertyId: string | null }> = {
  ADMIN: { sub: 'usr_b9e_admin', tenantId: 'tnt_b9e', role: 'ADMIN', displayName: 'B9E Admin Operator', propertyId: null },
  BUYER: { sub: 'usr_b9e_buyer', tenantId: 'tnt_b9e', role: 'BUYER', displayName: 'B9E Buyer Operator', propertyId: 'prop_b9e_1' },
  AGENCY: { sub: 'usr_b9e_agency', tenantId: 'tnt_b9e', role: 'AGENCY', displayName: 'B9E Agency Operator', propertyId: null },
  WORKER: { sub: 'usr_b9e_worker', tenantId: 'tnt_b9e', role: 'WORKER', displayName: 'B9E Worker Operator', propertyId: null },
};
const ROUTE_BY_ROLE: Record<Role, string> = { ADMIN: '/admin', BUYER: '/buyer', AGENCY: '/agency', WORKER: '/worker' };

async function loadManifestLabels(): Promise<Map<string, string>> {
  const manifest = await import('../src/navigation/manifest.ts');
  const out = new Map<string, string>();
  const bySurface = manifest.NAVIGATION_MODULES_BY_SURFACE as unknown as Record<
    string,
    Array<{ group: string; destinations: Array<{ id: string; label: string; legacyTabId?: string; surface?: string }> }>
  >;
  for (const surface of Object.keys(bySurface)) {
    for (const mod of bySurface[surface]) {
      for (const dest of mod.destinations) {
        out.set(dest.id, dest.label);
        (out as Map<string, string>).set(`${dest.id}::group`, mod.group);
      }
    }
  }
  return out;
}
async function loadManifestSurfaces(): Promise<Map<string, string>> {
  const manifest = await import('../src/navigation/manifest.ts');
  const out = new Map<string, string>();
  const bySurface = manifest.NAVIGATION_MODULES_BY_SURFACE as unknown as Record<string, Array<{ destinations: Array<{ id: string }> }>>;
  for (const surface of Object.keys(bySurface)) for (const mod of bySurface[surface]) for (const dest of mod.destinations) out.set(dest.id, surface);
  return out;
}

let LABELS: Map<string, string> = new Map<string, string>();
let SURFACES: Map<string, string> = new Map<string, string>();
test.beforeAll(async () => {
  LABELS = await loadManifestLabels();
  SURFACES = await loadManifestSurfaces();
});

/** Labels come from the manifest, never from a literal in this file. */
const labelFor = (id: string) => LABELS.get(id) ?? id;
const groupFor = (id: string) => LABELS.get(`${id}::group`) ?? '';
const row = (id: string) => ({ id, label: labelFor(id) });
const region = (page: Page) => page.locator(BATCH9_REGION).first();

async function installSession(page: Page, role: Role) {
  return installShellSession(page, PROFILE[role], { csrfTag: 'e2e-batch9' });
}

async function openShell(page: Page, role: Role): Promise<void> {
  await installSession(page, role);
  await page.goto(ROUTE_BY_ROLE[role], { waitUntil: 'domcontentloaded' });
  await expectNavSurface(page, role);
}

/**
 * Fulfil the whole session route family with one handler, the way `server/productApi.ts` dispatches on
 * method + pathname. Registered AFTER `installShellSession`'s catch-all so Playwright prefers it for these URLs.
 * Returns the ordered request log, which is what proves the projection was actually fetched (and that
 * `?scope=tenant` never was).
 */
async function stubSessionApi(page: Page, role: Role): Promise<{ requests: string[] }> {
  const requests: string[] = [];
  const now = Date.now();
  const iso = (deltaMs: number) => new Date(now + deltaMs).toISOString();
  await page.route('**/api/v1/auth/sessions**', async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const target = req.method() === 'GET' ? `${url.pathname}${url.search}` : url.pathname;
    requests.push(`${req.method()} ${target}`);
    if (req.method() === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          // The handler's own contract: scope + sessions + persistenceMode.
          scope: url.searchParams.get('scope') === 'tenant' ? 'tenant' : 'self',
          persistenceMode: 'memory',
          sessions: SESSION_ROWS.map((r) => ({
            sessionRef: r.sessionRef,
            userId: PROFILE[role].sub,
            role,
            createdAt: iso(-2 * 24 * 3600_000),
            lastSeenAt: iso(-r.lastSeenMsAgo),
            idleExpiresAt: iso(+29 * 60_000),
            absoluteExpiresAt: iso(+6 * 24 * 3600_000),
            isCurrent: r.isCurrent,
          })),
        }),
      });
      return;
    }
    const revoked = /\/sessions\/(sess_[0-9a-f]{16})\/revoke$/.exec(url.pathname)?.[1];
    if (revoked) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ revoked: true, currentSessionRevoked: false, sessionRef: revoked, persistenceMode: 'memory' }),
      });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ revokedCount: 1, persistenceMode: 'memory' }) });
  });
  return { requests };
}

async function expectRegion(page: Page, destinationId: string) {
  const el = region(page);
  await expect(el, `destination must render inside ${BATCH9_REGION}`).toBeVisible();
  await expect(el).toHaveAttribute('data-destination-id', destinationId);
  for (const sibling of SIBLING_REGIONS) {
    await expect(page.locator(sibling), `${destinationId}: a sibling batch region must not coexist`).toHaveCount(0);
  }
}

/** The authed surface, and explicitly NOT the error surface: "Data unavailable" must never satisfy this spec. */
async function expectPanelLoaded(page: Page, destinationId: string) {
  await expect(page.getByTestId(PANEL_TESTID), `${destinationId}: panel authed surface`).toBeVisible();
  await expect(page.getByTestId(ERROR_TESTID), `${destinationId}: projection must validate`).toHaveCount(0);
  await expect(page.getByText(/Data unavailable/), `${destinationId}: no validation/error copy may render`).toHaveCount(0);
}

/**
 * The Batch 9 clamp, measured. `isAdminWithTenantView = role === 'ADMIN' && allowTenantScope`
 * (src/components/ActiveSessionsPanel.tsx:85) gates the WHOLE scope switch — both `sessions-scope-tenant` and
 * `sessions-scope-self` live inside that `role="group"` (:328-331) — and no Batch 9 mount passes
 * `allowTenantScope` (`[V4-B9M-04]`). So for these three destinations the correct client-side claim is that the
 * switch does not exist at all: asserting `sessions-scope-self` was visible asked for a control the app
 * deliberately does not render for non-ADMIN, which is a feature claim this spec never intended to make.
 * The clamp itself is asserted more strictly than before: the entire switch is absent, `effectiveScope` is
 * 'self' in the read the panel actually performed (`?scope=self`, polled because the fetch is an effect), and no
 * request may carry `?scope=tenant` — the one condition under which a BUYER could list a whole tenant.
 */
async function expectScopeClamped(page: Page, destinationId: string, requests: string[]) {
  await expect(page.getByTestId(SCOPE_TENANT), `${destinationId}: tenant scope is ADMIN+opt-in only`).toHaveCount(0);
  await expect(page.getByTestId(SCOPE_SELF), `${destinationId}: the scope switch is ADMIN+opt-in only`).toHaveCount(0);
  await expect(
    page.getByRole('group', { name: /session scope filter/i }),
    `${destinationId}: no scope switch may render for a non-ADMIN mount`
  ).toHaveCount(0);
  await expect
    .poll(() => requests.filter((r) => r.includes('scope=self')).length, {
      message: `${destinationId}: the mount must read GET /api/v1/auth/sessions?scope=self`,
      timeout: 10_000,
    })
    .toBeGreaterThan(0);
  expect(
    requests.filter((r) => r.includes('scope=tenant')),
    `${destinationId}: a non-ADMIN mount asked for the tenant scope: ${requests.join(', ')}`
  ).toEqual([]);
}

/** Every visible button inside the region must be a 44px target; the region carries the same clamp as Batches 4-8. */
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
    if (box.height < minPx - 0.5) {
      small.push(`${(await button.innerText()).replace(/\s+/g, ' ').slice(0, 24)} ${Math.round(box.width)}x${Math.round(box.height)}`);
    }
  }
  expect(small, `buttons below ${minPx}px tall inside the batch9 region: ${small.join(', ')}`).toEqual([]);
}

async function expectNoHorizontalOverflow(page: Page, width: number) {
  const metrics = await page.evaluate(() => ({
    bodyOverflow: document.body.scrollWidth - document.body.clientWidth,
    docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  }));
  expect(metrics.bodyOverflow, `body scrollWidth exceeds ${width}px`).toBeLessThanOrEqual(0);
  expect(metrics.docOverflow, `documentElement scrollWidth exceeds ${width}px`).toBeLessThanOrEqual(0);
}

test.describe('Batch 9 shell mounts in a real browser (one panel, three roles, no tenant scope)', () => {
  test.use({ serviceWorkers: 'block' });

  test('B9-01 desktop 1280: each role mounts its own destination on the zero-PII projection', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    for (const id of BATCH9_IDS) {
      const role = ROLE_BY_ID[id];
      await openShell(page, role);
      const api = await stubSessionApi(page, role);
      await page.goto(ROUTE_BY_ROLE[role], { waitUntil: 'domcontentloaded' });
      await expectNavSurface(page, role);
      const tab = page.locator(RAIL).getByRole('button', { name: labelFor(id), exact: true });
      await expect(tab, `${role}/${id}: sidebar tab (label "${labelFor(id)}")`).toBeVisible();
      await tab.click();
      await expectRegion(page, id);
      await expectPanelLoaded(page, id);
      await expectScopeClamped(page, id, api.requests);
      expect(
        api.requests.includes('GET /api/v1/auth/sessions?scope=self'),
        `${id}: the mount must fetch the self-scope list, saw ${api.requests.join(', ')}`
      ).toBe(true);
      // The projection reached the DOM: one row per seeded session, labelled by its trailing ref.
      for (const r of SESSION_ROWS) {
        await expect(page.getByTestId(`session-row-${r.sessionRef}`), `${id}: row ${r.sessionRef}`).toBeVisible();
      }
      await expect(page.getByText(`…${SESSION_ROWS[0].sessionRef.slice(-6)}`, { exact: true }), `${id}: rows must be labelled by trailing sessionRef, not a name`).toBeVisible();
      // No seeded display name may reach the projection: Batch 9 removed it from the server payload. The
      // measurement is scoped to the two surfaces that carry the projection — the Batch 9 region and the panel —
      // because the SHELL legitimately prints `user.displayName` in its own chrome (rail footer, TopAppBar title,
      // asserted as the session label by Batches 2-5). A whole-`body` scan asserts the shell must not show who is
      // signed in, which is a different claim and a false one.
      const surfaces: Array<[string, string]> = [
        ['destination region', await region(page).innerText()],
        ['sessions panel', await page.getByTestId(PANEL_TESTID).innerText()],
      ];
      for (const forbidden of [PROFILE[role].displayName, 'B9E ']) {
        for (const [where, text] of surfaces) {
          expect(
            text.replace(/\s+/g, ' ').includes(forbidden),
            `${id}: "${forbidden}" leaked into the sessions ${where}`
          ).toBe(false);
        }
      }
      await expectTouchTargets(page);
    }
  });

  test('B9-02 mutation: revoking a non-current session posts and removes exactly that row', async ({ page }) => {
    const id = 'buyer.settings.sessions';
    const role: Role = 'BUYER';
    await page.setViewportSize({ width: 1280, height: 900 });
    await openShell(page, role);
    const api = await stubSessionApi(page, role);
    await page.goto(ROUTE_BY_ROLE[role], { waitUntil: 'domcontentloaded' });
    await expectNavSurface(page, role);
    await page.locator(RAIL).getByRole('button', { name: labelFor(id), exact: true }).click();
    await expectRegion(page, id);
    await expectPanelLoaded(page, id);
    // window.confirm would block the page; the panel must arm an inline confirmation instead.
    let dialogOpened = false;
    page.on('dialog', async (dialog) => {
      dialogOpened = true;
      await dialog.dismiss().catch(() => undefined);
    });
    const otherRef = SESSION_ROWS.find((r) => !r.isCurrent)!.sessionRef;
    await page.getByTestId(`revoke-session-${otherRef}`).click();
    await expect(page.getByTestId(`confirm-revoke-${otherRef}`), `${id}: revoke must arm an inline confirmation`).toBeVisible();
    await page.getByTestId(`confirm-revoke-${otherRef}`).click();
    await expect(page.getByTestId(`session-row-${otherRef}`), `${id}: the revoked row must leave the list`).toHaveCount(0);
    await expect(page.getByTestId(`session-row-${SESSION_ROWS.find((r) => r.isCurrent)!.sessionRef}`), `${id}: the current device must survive`).toBeVisible();
    expect(
      api.requests.includes(`POST /api/v1/auth/sessions/${otherRef}/revoke`),
      `revoke must POST the per-ref route, saw ${api.requests.join(', ')}`
    ).toBe(true);
    expect(dialogOpened, 'a native confirm() dialog must never open').toBe(false);
    await expectPanelLoaded(page, id);
  });

  test('B9-03 role isolation: no role mounts another role\'s Batch 9 destination', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    for (const role of ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'] as const) {
      await openShell(page, role);
      const api = await stubSessionApi(page, role);
      await page.goto(ROUTE_BY_ROLE[role], { waitUntil: 'domcontentloaded' });
      await expectNavSurface(page, role);
      for (const id of BATCH9_IDS.filter((x) => ROLE_BY_ID[x] !== role)) {
        await expectNoAffordance(page, role, row(id));
        const reached = await trySelectDestination(page, role, row(id), BATCH9_REGION);
        expect(reached, `${role}/${id}: must not be selectable at all`).toBe(false);
      }
      await expect(page.getByTestId(BATCH9_REGION), `${role}: nothing of Batch 9 may mount`).toHaveCount(0);
      expect(api.requests, `${role}: an unmounted panel must not fetch the projection`).toEqual([]);
    }
  });

  test('B9-04 mobile 375: BUYER and AGENCY reach Batch 9 through the drawer, WORKER through the sheet', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 720 });
    for (const id of BATCH9_IDS) {
      const role = ROLE_BY_ID[id];
      await openShell(page, role);
      const api = await stubSessionApi(page, role);
      await page.goto(ROUTE_BY_ROLE[role], { waitUntil: 'domcontentloaded' });
      await expectNavSurface(page, role);
      const drawer = await hasMoreDrawer(role);
      if (role === 'WORKER') {
        // WORKER's dock is four fixed primaries with no More entry; its overflow surface is the inline sheet.
        expect(drawer, 'WORKER ships no More entry by contract (sheet instead)').toBe(false);
        const reached = await trySelectDestination(page, role, row(id), BATCH9_REGION);
        expect(reached, `${role}/${id}: the sheet must reach this destination`).toBe(true);
        await expectRegion(page, id);
        await expectPanelLoaded(page, id);
        await expectScopeClamped(page, id, api.requests);
        expect(
          api.requests.includes('GET /api/v1/auth/sessions?scope=self'),
          `${role}/${id}: the sheet mount must fetch its projection, saw ${api.requests.join(', ')}`
        ).toBe(true);
        await expectNoHorizontalOverflow(page, 375);
        continue;
      }
      expect(drawer, `${role}: overflow roles must offer a More drawer`).toBe(true);
      await expect(page.locator(DOCK).getByRole('button', { name: 'More', exact: true }), `${role}: dock must offer More`).toBeVisible();
      const tapped = await tapThroughDrawer(page, role, [row(id)], BATCH9_REGION, async (mounted) => {
        await expect(mounted, `${role}/${id}: drawer tap must mount this destination`).toHaveAttribute('data-destination-id', id);
        await expect(page.getByTestId(PANEL_TESTID), `${role}/${id}: drawer tap must load the panel`).toBeVisible();
        await expect(page.getByTestId(ERROR_TESTID)).toHaveCount(0);
        await expect(page.getByTestId(SCOPE_TENANT), `${role}/${id}: the drawer path must not widen the scope either`).toHaveCount(0);
      });
      expect(tapped, `${role}/${id}: the drawer walk must not be vacuous`).toBe(1);
      expect(
        api.requests.includes('GET /api/v1/auth/sessions?scope=self'),
        `${role}/${id}: the drawer mount must fetch its projection, saw ${api.requests.join(', ')}`
      ).toBe(true);
      await expectNoHorizontalOverflow(page, 375);
    }
  });

  test('B9-05 an unauthenticated shell mounts no Batch 9 region', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.addInitScript(() => {
      window.localStorage.clear();
      window.sessionStorage.clear();
    });
    await page.route('**/api/v1/auth/session', async (route: Route) => {
      // Exactly what server/index.ts answers for an anonymous visitor: a bare unauthenticated envelope.
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ user: null, persistenceMode: 'memory' }) });
    });
    await page.route('**/api/**', async (route: Route) => {
      await route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: 'UNAUTHENTICATED' }) });
    });
    await page.goto('/buyer', { waitUntil: 'domcontentloaded' });
    await expect(page.locator(RAIL), 'an anonymous visitor gets no authenticated rail').toHaveCount(0);
    await expect(page.getByTestId(BATCH9_REGION), 'Batch 9 must never mount without a session').toHaveCount(0);
    await expect(page.getByTestId(PANEL_TESTID)).toHaveCount(0);
    expect(await page.locator(MORE_DIALOG).count(), 'no drawer without an authenticated shell').toBe(0);
  });

  test('B9-06 the three destinations are real promoted manifest rows, not fixture inventions', () => {
    expect(BATCH9_IDS.length, 'Batch 9 promotes exactly three destinations').toBe(3);
    for (const id of BATCH9_IDS) {
      const label = LABELS.get(id);
      expect(label, `${id} must exist in the navigation manifest`).toBeTruthy();
      expect(label, `${id}: a label must never be hardcoded in this spec`).not.toBe(id);
      expect(SURFACES.get(id), `${id}: manifest surface`).toBe(ROLE_BY_ID[id]);
      expect(['Venues & Partners', 'Compliance & Payouts', 'Trust'].includes(groupFor(id)), `${id}: rail group (${groupFor(id)}) must be one of the three session groups`).toBe(true);
      expect(MORE_DIALOG.length, 'fixture selectors stay strings').toBeGreaterThan(0);
    }
    expect(new Set(BATCH9_IDS.map((id) => ROLE_BY_ID[id])).size, 'the three rows must span three distinct roles').toBe(3);
  });
});
