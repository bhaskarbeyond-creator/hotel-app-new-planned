import { expect, type Locator, type Page } from '@playwright/test';

/**
 * Viewport-aware shell navigation helpers shared by the four `[V4-B*E]` mount specs.
 *
 * WHY THIS EXISTS. CI #597 ran `e2e/v4Batch1WiredMount.spec.ts` in real Chromium: the `[desktop]` project passed
 * 100% on its first execution, while the `[mobile]` project failed, because the specs asserted the desktop
 * sidebar `<nav>` unconditionally. That sidebar is wrapped in `hidden lg:flex`
 * (`src/views/ProductShellView.tsx:3229-3230`), i.e. `display:none` below Tailwind's 1024px breakpoint, so on the
 * mobile project (Pixel 5, 393px) the element exists but is hidden and `toBeVisible()` can never pass. The shell
 * deliberately switches affordances at the breakpoint; the inline sheet closes the former WORKER gap:
 *
 *   desktop  ->  <aside aria-label="Live workspace navigation"><nav aria-label=…>`   (AppShellRail, all items)
 *   mobile   ->  <nav aria-label="Mobile live workspace navigation">                  (MobileBottomDock, 4 taps)
 *                + a "More" button (id `__more__`) that opens
 *                <div role="dialog" aria-label="More workspace sections">             (the overflow grid)
 *
 * WORKER has four dock primaries and no overflow drawer (BP-03); other WIRED destinations are reached
 * through the independent, inline WORKER navigation sheet. The viewport mode name remains compatible
 * with existing callers; hasMoreDrawer() still means the literal dock overflow dialog.
 *
 * Nothing here weakens an assertion: the same exact-label tab lookup, the same `data-destination-id` mount check,
 * the same >=44px measurement and the same overflow measurement run on both viewports - only the container they
 * are performed in changes. Labels come from the real manifest (`src/navigation/manifest.ts`) and the real dock
 * spec (`getMobileDockItems`), so the expected reachability partition is computed, not hardcoded.
 */

export const RAIL = 'nav[aria-label="Live workspace navigation"]';
export const DOCK = 'nav[aria-label="Mobile live workspace navigation"]';
export const MORE_DIALOG = 'div[role="dialog"][aria-label="More workspace sections"]';
export const MORE_LABEL = 'More';
const WORKER_SHEET = '[data-testid="worker-mobile-sheet"]';
const WORKER_TOGGLE = '[data-testid="worker-mobile-sheet-toggle"]';

async function openWorkerSheetIfNeeded(page: Page): Promise<void> {
  if (await page.locator(WORKER_SHEET).isVisible()) return;
  await expect(page.locator(WORKER_TOGGLE)).toBeVisible();
  await page.locator(WORKER_TOGGLE).click();
  await expect(page.locator(WORKER_SHEET)).toBeVisible();
}

async function closeWorkerSheet(page: Page): Promise<void> {
  if (await page.locator(WORKER_SHEET).isVisible()) {
    await page.locator(WORKER_TOGGLE).click();
    await expect(page.locator(WORKER_SHEET)).toBeHidden();
  }
}
/** Tailwind `lg` - below this width the desktop sidebar is `hidden`. */
export const SIDEBAR_BREAKPOINT_PX = 1024;

export type NavMode = 'desktop-rail' | 'mobile-drawer';

type DockItem = { targetNavId: string; label: string; isMore?: boolean };

let dockCache: Map<string, DockItem[]> | null = null;

async function dockItemsFor(role: string): Promise<DockItem[]> {
  if (!dockCache) {
    const selectors = await import('../../src/navigation/selectors.ts');
    const map = new Map<string, DockItem[]>();
    for (const surface of ['ADMIN', 'BUYER', 'AGENCY', 'WORKER', 'PUBLIC']) {
      map.set(surface, (selectors.getMobileDockItems(surface as never) ?? []) as unknown as DockItem[]);
    }
    dockCache = map;
  }
  return dockCache.get(role) ?? [];
}

/** Detect from the *current* viewport, because the specs set 1280 / 375 inside individual tests. */
export async function navMode(page: Page): Promise<NavMode> {
  const size = page.viewportSize();
  const width = size?.width ?? (await page.evaluate(() => window.innerWidth));
  return width < SIDEBAR_BREAKPOINT_PX ? 'mobile-drawer' : 'desktop-rail';
}

/** True when the role's dock exposes the overflow affordance (WORKER's does not). */
export async function hasMoreDrawer(role: string): Promise<boolean> {
  const items = await dockItemsFor(role);
  return items.some((item) => item.isMore);
}

/** Dock-primary target ids for a role, with the labels the dock actually renders. */
export async function dockPrimaryTargets(role: string): Promise<Map<string, string>> {
  const items = await dockItemsFor(role);
  const out = new Map<string, string>();
  for (const item of items) {
    if (item.isMore) continue;
    out.set(item.targetNavId, item.label);
  }
  return out;
}

/**
 * Assert the shell rendered the navigation affordance this viewport is supposed to have, and that the desktop
 * sidebar is genuinely hidden on mobile rather than merely empty (the distinction matters: a `toBeVisible()`
 * failure on `hidden lg:flex` markup is a viewport mismatch, while a count of 1 means the rail rendered and
 * something else is wrong).
 */
export async function expectNavSurface(page: Page, role: string): Promise<NavMode> {
  const mode = await navMode(page);
  if (mode === 'desktop-rail') {
    await expect(page.locator(RAIL), `${role}: desktop sidebar nav must be visible above 1024px`).toBeVisible();
  } else {
    await expect(page.locator(DOCK), `${role}: mobile dock must be visible below 1024px`).toBeVisible();
    await expect(page.locator(RAIL).first(), `${role}: sidebar exists but must not be visible on mobile`).toBeHidden();
  }
  return mode;
}

async function openDrawerIfNeeded(page: Page): Promise<void> {
  const dialog = page.locator(MORE_DIALOG);
  if (await dialog.isVisible().catch(() => false)) return;
  const more = page.locator(DOCK).getByRole('button', { name: MORE_LABEL, exact: true });
  await expect(more, 'the dock must expose a More button when the role has overflow items').toBeVisible();
  await more.click();
  await expect(dialog, 'More must open the overflow drawer').toBeVisible();
  // The drawer's own caption is the proof we opened the product's overflow surface rather than any dialog the
  // shell might render. It is a span (ProductShellView.tsx:4911), not a heading, so it cannot be asserted by role.
  await expect(
    dialog.getByText('More Sections', { exact: true }),
    'the drawer must render the shell.more.title caption'
  ).toBeVisible();
}

/** Close the drawer through its own close control, which is also an asserted affordance. */
export async function closeDrawer(page: Page): Promise<void> {
  const dialog = page.locator(MORE_DIALOG);
  if (!(await dialog.isVisible().catch(() => false))) return;
  const close = dialog.getByRole('button', { name: 'Close more menu', exact: true });
  await expect(close, 'the drawer must expose shell.more.close as a button').toBeVisible();
  const box = await close.boundingBox();
  expect(box, 'the drawer close control must have a measurable box').not.toBeNull();
  // shell.more.close renders `min-h-11 min-w-11` (ProductShellView.tsx:4918) = 44px, the same bar as the panels.
  expect(box!.height, `drawer close control is ${Math.round(box!.height)}px tall`).toBeGreaterThanOrEqual(43.5);
  expect(box!.width, `drawer close control is ${Math.round(box!.width)}px wide`).toBeGreaterThanOrEqual(43.5);
  await close.click();
  await expect(dialog, 'the drawer must collapse when closed').toHaveCount(0);
}

/**
 * The tab control for a destination label, resolved for the current viewport:
 *  - desktop: the sidebar `<nav>` button, exact label;
 *  - mobile: dock primary, inline WORKER sheet, or the other roles' More drawer.
 */
export async function tabFor(page: Page, role: string, manifestLabel: string, dockLabel?: string): Promise<Locator> {
  const mode = await navMode(page);
  if (mode === 'desktop-rail') {
    return page.locator(RAIL).getByRole('button', { name: manifestLabel, exact: true });
  }
  if (dockLabel) {
    const dockTab = page.locator(DOCK).getByRole('button', { name: dockLabel, exact: true });
    if ((await dockTab.count()) > 0) return dockTab;
  }
  if (role === 'WORKER') {
    await openWorkerSheetIfNeeded(page);
    return page.locator(WORKER_SHEET).getByRole('button', { name: manifestLabel, exact: true });
  }
  await openDrawerIfNeeded(page);
  return page.locator(MORE_DIALOG).getByRole('button', { name: manifestLabel, exact: true });
}

/**
 * Verify every promoted tab is reachable for `role` at the current viewport, then leave the drawer closed.
 * Also asserts the strict-scoping half: no foreign-role label may appear in the surface the user can open.
 */
export async function expectTabsReachable(
  page: Page,
  role: string,
  tabs: Array<{ id: string; label: string }>,
  foreignLabels: string[]
): Promise<void> {
  const mode = await expectNavSurface(page, role);
  const primary = mode === 'mobile-drawer' ? await dockPrimaryTargets(role) : new Map<string, string>();
  const drawerExists = mode === 'mobile-drawer' ? await hasMoreDrawer(role) : true;
  for (const tab of tabs) {
    if (mode === 'mobile-drawer' && !drawerExists && role !== 'WORKER' && !primary.has(tab.id)) {
      throw new Error(`${role}/${tab.id}: no mobile navigation affordance`);
    }
    const locator = await tabFor(page, role, tab.label, primary.get(tab.id));
    await expect(locator, `${role}/${tab.id}: tab must be reachable on ${mode}`).toBeVisible();
  }
  for (const label of foreignLabels) {
    await expect(
      page.locator(RAIL).getByRole('button', { name: label, exact: true }),
      `${label} must never render in the desktop rail for ${role}`
    ).toHaveCount(0);
    if (mode === 'mobile-drawer' && role === 'WORKER') {
      await openWorkerSheetIfNeeded(page);
      await expect(page.locator(WORKER_SHEET).getByRole('button', { name: label, exact: true })).toHaveCount(0);
    } else if (mode === 'mobile-drawer' && (await hasMoreDrawer(role))) {
      await openDrawerIfNeeded(page);
      await expect(
        page.locator(MORE_DIALOG).getByRole('button', { name: label, exact: true }),
        `${label} must never render in the ${role} More drawer`
      ).toHaveCount(0);
      await closeDrawer(page);
    }
  }
  if (role === 'WORKER') await closeWorkerSheet(page);
}

/**
 * Select a destination if the shell offers a control for it, returning whether it did.
 *
 * The boolean matters: role scoping tests need to prove the *absence* of an affordance for foreign-role or
 * unknown destinations, while mount tests need to prove the click really mounted the exact region. A helper that
 * only ever clicks cannot express the first claim.
 */
export async function trySelectDestination(
  page: Page,
  role: string,
  destination: { id: string; label: string },
  regionSelector: string
): Promise<boolean> {
  const mode = await navMode(page);
  const primary = mode === 'mobile-drawer' ? await dockPrimaryTargets(role) : new Map<string, string>();
  let tab: Locator | null = null;
  if (mode === 'desktop-rail') {
    tab = page.locator(RAIL).getByRole('button', { name: destination.label, exact: true });
  } else if (primary.has(destination.id)) {
    tab = page.locator(DOCK).getByRole('button', { name: primary.get(destination.id)!, exact: true });
  } else if (role === 'WORKER') {
    await openWorkerSheetIfNeeded(page);
    tab = page.locator(WORKER_SHEET).getByTestId('worker-mobile-destination-' + destination.id);
  } else if (await hasMoreDrawer(role)) {
    await openDrawerIfNeeded(page);
    tab = page.locator(MORE_DIALOG).getByRole('button', { name: destination.label, exact: true });
  }
  if (!tab) return false;
  if ((await tab.count()) === 0) {
    await closeWorkerSheet(page);
    await closeDrawer(page);
    return false;
  }
  await tab.first().click();
  await expect(
    page.locator(`${regionSelector}[data-destination-id="${destination.id}"]`).first(),
    `${role}/${destination.id}: tapping the ${mode} control must mount exactly this destination`
  ).toBeVisible();
  return true;
}

/**
 * Assert that this role genuinely offers no control for `destination` on any surface it can open. Playwright's
 * role engine skips `display:none` subtrees, so the hidden desktop rail cannot satisfy this check on mobile and
 * the `lg:hidden` dock cannot satisfy it on desktop - which is exactly the discrimination being asserted.
 */
export async function expectNoAffordance(page: Page, role: string, destination: { id: string; label: string }): Promise<void> {
  await expect(
    page.locator(RAIL).getByRole('button', { name: destination.label, exact: true }),
    `${destination.label}: ${role} rail must not offer this destination`
  ).toHaveCount(0);
  await expect(
    page.locator(DOCK).getByRole('button', { name: destination.label, exact: true }),
    `${destination.label}: ${role} dock must not offer this destination`
  ).toHaveCount(0);
  // The More drawer and the WORKER sheet only exist below the sidebar breakpoint: on desktop the dock is
  // `lg:hidden` and the sheet toggle is hidden with it, so there is no further surface to open and the rail/dock
  // checks above are the complete desktop assertion. Trying to open them anyway asserts a hidden control is
  // visible, which fails for a reason that has nothing to do with the destination. Below the breakpoint the
  // drawer (or, for WORKER, the sheet) is where a foreign destination would hide, so it is opened and checked.
  if ((await navMode(page)) !== 'mobile-drawer') return;
  if (role === 'WORKER') {
    await expect(page.locator(MORE_DIALOG), `${role}: no drawer is expected without a More entry`).toHaveCount(0);
    await openWorkerSheetIfNeeded(page);
    await expect(page.locator(WORKER_SHEET).getByTestId('worker-mobile-destination-' + destination.id)).toHaveCount(0);
    await closeWorkerSheet(page);
    return;
  }
  if (await hasMoreDrawer(role)) {
    await openDrawerIfNeeded(page);
    await expect(
      page.locator(MORE_DIALOG).getByRole('button', { name: destination.label, exact: true }),
      `${destination.label}: ${role} More drawer must not list this destination`
    ).toHaveCount(0);
    await closeDrawer(page);
  } else {
    await expect(page.locator(MORE_DIALOG), `${role}: no drawer is expected without a More entry`).toHaveCount(0);
  }
}

/**
 * Does the shipped shell offer a tap affordance for this destination, for this role, at this viewport?
 *
 * This question has to be asked rather than assumed. `ProductShellView.tsx` reads NO destination deep link: the
 * only query parameter the shell consumes is `?wave-c=` (`:681-705`, `:1570`), and that path renders the
 * pending-blueprint view (`selectedPendingDest`), not a Batch N mount region. A spec that navigates to
 * `?destination=<id>` and expects a panel to mount is therefore asserting a feature that does not exist.
 */
export async function hasDestinationAffordance(page: Page, role: string, destinationId: string): Promise<boolean> {
  const mode = await navMode(page);
  if (mode === 'desktop-rail') return true;
  if ((await dockPrimaryTargets(role)).has(destinationId)) return true;
  if (role === 'WORKER') {
    await openWorkerSheetIfNeeded(page);
    const found = await page.locator(WORKER_SHEET).getByTestId('worker-mobile-destination-' + destinationId).count() === 1;
    await closeWorkerSheet(page);
    return found;
  }
  return hasMoreDrawer(role);
}

/**
 * Reach a destination the way a user does and report honestly which case happened:
 *  - `tapped`: a real control existed, it was measured before the click, and the exact destination mounted;
 *  - `unreachable`: no control exists; callers must fail any promised WIRED reachability.
 */
export async function selectDestination(
  page: Page,
  role: string,
  destination: { id: string; label: string },
  regionSelector: string
): Promise<
  | { kind: 'tapped'; tabBox: { height: number; width: number }; region: Locator; mode: NavMode }
  | { kind: 'unreachable'; mode: NavMode }
> {
  const mode = await navMode(page);
  const primary = mode === 'mobile-drawer' ? await dockPrimaryTargets(role) : new Map<string, string>();
  let tab: Locator;
  if (mode === 'desktop-rail') {
    tab = page.locator(RAIL).getByRole('button', { name: destination.label, exact: true });
  } else if (primary.has(destination.id)) {
    tab = page.locator(DOCK).getByRole('button', { name: primary.get(destination.id)!, exact: true });
  } else if (role === 'WORKER') {
    await openWorkerSheetIfNeeded(page);
    tab = page.locator(WORKER_SHEET).getByTestId('worker-mobile-destination-' + destination.id);
  } else if (await hasMoreDrawer(role)) {
    await openDrawerIfNeeded(page);
    tab = page.locator(MORE_DIALOG).getByRole('button', { name: destination.label, exact: true });
  } else {
    return { kind: 'unreachable', mode };
  }
  await expect(tab, `${role}/${destination.id}: tab must be reachable on ${mode}`).toBeVisible();
  const box = await tab.boundingBox();
  expect(box, `${role}/${destination.id}: the ${mode} tab must have a measurable box`).not.toBeNull();
  await tab.click();
  const region = page.locator(`${regionSelector}[data-destination-id="${destination.id}"]`).first();
  await expect(region, `${role}/${destination.id}: tapping its tab must mount exactly this destination`).toBeVisible();
  await expect(region).toHaveAttribute('data-destination-id', destination.id);
  return { kind: 'tapped', tabBox: box!, region, mode };
}

/**
 * Click a destination through the real affordance for this viewport, returning BOTH the control the user tapped
 * and the mounted destination region. The tab is returned deliberately: the 44px rule belongs on the affordance a
 * thumb has to hit, and a helper that hands back only the region invites callers to measure the panel instead —
 * which silently stops testing touch targets at all.
 *
 * Returns null only when no affordance is offered. WORKER uses its inline sheet.
 */
export async function clickTabAndMount(
  page: Page,
  role: string,
  destination: { id: string; label: string },
  regionSelector: string
): Promise<{ tab: Locator; tabBox: { height: number; width: number }; region: Locator; mode: NavMode } | null> {
  const mode = await navMode(page);
  const primary = mode === 'mobile-drawer' ? await dockPrimaryTargets(role) : new Map<string, string>();
  if (mode === 'mobile-drawer' && role !== 'WORKER' && !(await hasMoreDrawer(role)) && !primary.has(destination.id)) {
    return null;
  }
  const tab = await tabFor(page, role, destination.label, primary.get(destination.id));
  await expect(tab, `${role}/${destination.id}: tab must be reachable on ${mode}`).toBeVisible();
  // Measured BEFORE the tap. On mobile the drawer unmounts as soon as an item is tapped, so measuring afterwards
  // would either fail on a detached node or silently skip the touch-target rule for the whole drawer walk.
  const box = await tab.boundingBox();
  expect(box, `${role}/${destination.id}: the ${mode} tab must have a measurable box`).not.toBeNull();
  await tab.click();
  const region = page.locator(regionSelector).first();
  await expect(region, `${role}/${destination.id}: region must mount after tapping its tab`).toBeVisible();
  await expect(region).toHaveAttribute('data-destination-id', destination.id);
  return { tab, tabBox: box!, region, mode };
}

/**
 * Walk every promoted destination for `role` through the More drawer at the current (mobile) viewport:
 * assert the tab is listed, tap it, and confirm the exact destination mounted and the document did not overflow.
 * Returns the number of destinations actually tapped so a caller can assert the walk was not vacuous.
 *
 * Roles whose dock has no `More` entry (WORKER today) are skipped deliberately rather than silently: the shell
 * renders no drawer for them. WORKER sheet mounting is covered separately, so this drawer-only walk reports 0.
 */
export async function tapThroughDrawer(
  page: Page,
  role: string,
  tabs: Array<{ id: string; label: string }>,
  regionSelector: string,
  onMounted?: (region: Locator, destination: { id: string; label: string }) => Promise<void>
): Promise<number> {
  await expectNavSurface(page, role);
  if (!(await hasMoreDrawer(role))) return 0;

  const dock = page.locator(DOCK);
  const more = dock.getByRole('button', { name: MORE_LABEL, exact: true });
  await expect(more, `${role}: dock must offer More for a role with overflow destinations`).toBeVisible();

  let tapped = 0;
  for (const destination of tabs) {
    await expect(page.locator(MORE_DIALOG), `${role}: drawer must be closed before each tap`).toHaveCount(0);
    await more.click();
    const dialog = page.locator(MORE_DIALOG);
    await expect(dialog, `${role}: More must open the overflow drawer`).toBeVisible();
    const tab = dialog.getByRole('button', { name: destination.label, exact: true });
    await expect(tab, `${role}/${destination.id}: promoted tab must be listed in the drawer`).toBeVisible();
    const box = await tab.boundingBox();
    expect(box, `${role}/${destination.id}: drawer tab must be measurable`).not.toBeNull();
    expect(box!.height, `${role}/${destination.id}: drawer tab height`).toBeGreaterThanOrEqual(43.5);
    await tab.click();
    await expect(dialog, `${role}: drawer must collapse after a tap`).toHaveCount(0);

    const region = page.locator(`${regionSelector}[data-destination-id="${destination.id}"]`).first();
    await expect(region, `${role}/${destination.id}: tapping its drawer tab must mount exactly this destination`).toBeVisible();
    await expect(region).toHaveAttribute('data-destination-id', destination.id);
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(scrollWidth, `${role}/${destination.id}: drawer navigation must not overflow the viewport`).toBeLessThanOrEqual(
      (await page.viewportSize())?.width ?? 375
    );
    if (onMounted) await onMounted(region, destination);
    tapped += 1;
  }
  return tapped;
}

/**
 * Session installation, shared by every `[V4-B*E]` mount spec.
 *
 * WHY THIS EXISTS (CI #610/#611 evidence). `Batch 1 shell mount click-through` went 100% green while Batch 2, 3, 4
 * and 5 all failed with `desktop sidebar nav must be visible above 1024px` / `mobile dock must be visible below
 * 1024px` (`element(s) not found`). No rail renders at all without a session: `ProductShellView.tsx:1468-1478`
 * fetches `/api/v1/auth/session` through `validateSessionProbeResponse` (`src/domain/productApiClient.ts:757+`) and
 * only calls `setToken(COOKIE_SESSION_MARKER)` when that validation succeeds — and each of those four specs had
 * copy-pasted its own stub with THREE independent defects:
 *
 *  1. the payload was `{ ok: true, data: {...} }`, which matches neither `authenticatedSessionProbeSchema` nor
 *     `unauthenticatedSessionProbeSchema`, so validation failed and the shell stayed signed out (the `{ok,data}`
 *     wrapper belongs to `apiFetch`'s RESULT, not to the HTTP body);
 *  2. Batches 2 and 3 intercepted only `/api/auth/session`, never the `/api/v1/auth/session` path the shell calls;
 *  3. `user.role` was lowercase while `userRoleSchema = z.enum(['BUYER','AGENCY','WORKER','ADMIN'])`, and
 *     `propertyId` was the NUMBER 4242 while the schema wants `nullable(string())`.
 *
 * So the failures were the specs' fixtures, not the shell. One implementation now, asserted against the real
 * schema: `authenticated`/`csrfToken`/`audience: 'product-v1'`/`persistenceMode`/`user{sub,tenantId,role,
 * displayName,propertyId}`, with the role upper-cased and a numeric `propertyId` coerced, so a spec that keeps the
 * older lowercase literals still produces a valid probe. Nothing is weakened: without a session the specs fail.
 */

export type ShellRole = 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER';

export type ShellSessionProfile = {
  sub: string;
  tenantId: string;
  role: string;
  displayName: string;
  propertyId?: string | number | null;
};

/** Well-formed-but-empty body for every non-session endpoint, so panels render their loaded/empty state. */
export const SHELL_GENERIC_ENVELOPE = {
  items: [],
  nextCursor: null,
  total: 0,
  audience: 'product-v1',
  persistenceMode: 'memory',
} as const;

/** The authenticated probe exactly as `authenticatedSessionProbeSchema` demands. */
export function shellSessionPayload(profile: ShellSessionProfile, csrfTag: string) {
  const propertyId = profile.propertyId === undefined || profile.propertyId === null ? null : String(profile.propertyId);
  return {
    authenticated: true as const,
    authMethod: 'cookie' as const,
    csrfToken: `${csrfTag}-${profile.role.toLowerCase()}`,
    audience: 'product-v1' as const,
    persistenceMode: 'memory' as const,
    expiresAt: new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString(),
    user: {
      sub: profile.sub,
      tenantId: profile.tenantId,
      role: profile.role.toUpperCase(),
      displayName: profile.displayName,
      propertyId,
    },
  };
}

/**
 * Install the session and record every intercepted API path, so a spec can prove its walk really called the
 * backend rather than passing on an empty render. Also blocks storage rehydration and answers logout.
 */
export async function installShellSession(
  page: Page,
  profile: ShellSessionProfile,
  options: { csrfTag: string }
): Promise<{ label: string; calls: string[] }> {
  // The shell renders `user.displayName` as its own element (rail footer and TopAppBar title) and the tenant on
  // a separate line (`Tenant: {tenantId}`), so a combined `${displayName} · ${tenantId}` string never exists as
  // one text node and `getByText(label)` can never match it. The label a spec can honestly assert is the
  // display name the shell actually prints.
  const label = profile.displayName;
  const calls: string[] = [];
  await page.addInitScript(() => {
    try {
      window.localStorage.clear();
      window.sessionStorage.clear();
    } catch {
      /* storage can be unavailable pre-commit; the session route is the source of truth */
    }
  });
  await page.route('**/api/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    const body =
      pathname === '/api/v1/auth/session' || pathname === '/api/auth/session'
        ? shellSessionPayload(profile, options.csrfTag)
        : pathname === '/api/v1/auth/logout' || pathname === '/api/auth/logout'
          ? { loggedOut: true, persistenceMode: 'memory' }
          : SHELL_GENERIC_ENVELOPE;
    if (pathname !== '/api/v1/auth/session' && pathname !== '/api/auth/session' && !pathname.endsWith('logout')) {
      calls.push(pathname);
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  return { label, calls };
}
