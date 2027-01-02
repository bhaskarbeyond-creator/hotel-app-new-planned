import { expect, test, type Page } from '@playwright/test';
import {
  DOCK,
  MORE_DIALOG,
  RAIL,
  expectNavSurface,
  expectNoAffordance,
  hasDestinationAffordance,
  hasMoreDrawer,
  installShellSession,
  tapThroughDrawer,
  trySelectDestination,
} from './fixtures/v4ShellNav';

/**
 * [V4-B8E] Batch 8 shell-mount click-through in a real browser: the 9 WORKER destinations promoted by `a48667f`
 * (`fb7dc65`), which moves WIRED 181 -> **190/288 = 65.97%** and the promoted cohort 109 -> **118**.
 *
 * WHY THIS SPEC IS SINGLE-ROLE AND STILL THE INTERESTING ONE. Every Batch 8 row is a WORKER row. ADMIN, BUYER,
 * AGENCY and PUBLIC must not see any of them (`B8-05`), and because `getMobileDockItems('WORKER')` is exactly
 * `my-shift|scan-qr|earnings|trust-kyc` with no `More` entry — `src/navigation/selectors.ts` throws on an overflow
 * item and BP-03 in `scripts/check-pending-blueprints.mjs` fails the build if one ships — all 9 promotions are
 * rail-only. `B8-04` therefore measures the consequence instead of hiding it: **18 of 18** promoted WORKER
 * destinations have no affordance below 1024px, up from 9. Static half: `server/v4Batch8MountContract.test.ts`
 * `[V4-B8M-07]`.
 *
 * WHAT IS PROVEN HERE. `V4WorkerShiftOpsPanel` and `V4WorkerScheduleOpsPanel` were already mounted by Batch 7 on
 * `summary`/`reminders`, so `B8-03` is the specificity proof: the SAME panel component renders in the batch7 region
 * with one section selected and in the batch8 region with a different section, never both at once. Selected state is
 * read from `aria-selected` on `shift-ops-tab-<section>` / `schedule-ops-tab-<section>` / `trust-ops-tab-<section>` /
 * `account-ops-tab-<section>`, never inferred from text. `B8-06` pins the two brand-new panels' authenticated
 * surface (`v4-worker-trust-ops-panel`, `v4-worker-account-ops-panel`) against their `*-unauth` placeholder, which
 * is what a broken session stub would regress to.
 *
 * WHAT IS NOT PROVEN. The data claims come from `engineering/blueprints/batch8-worker-proof.json` (run `F34F32`,
 * 9 PASS, `PG16.16 app_runtime`) executed in the postgres16 job. `vite.config.ts` declares no `/api` preview proxy,
 * so the session and every panel fetch are answered by `installShellSession()` — the shared fixture, because
 * CI #610/#611 proved that a per-batch hand-rolled `{ ok, data }` envelope renders no rail at all.
 */

type Role = 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER';

const BATCH8_REGION = '[data-testid="batch8-live-destination"]';
const BATCH7_REGION = '[data-testid="batch7-live-destination"]';
const SIBLING_REGIONS = [
  '[data-testid="batch1-live-destination"]',
  '[data-testid="batch2-live-destination"]',
  '[data-testid="batch3-live-destination"]',
  '[data-testid="batch4-live-destination"]',
  '[data-testid="batch5-live-destination"]',
  '[data-testid="batch6-live-destination"]',
  BATCH7_REGION,
];

const BATCH8_IDS = [
  'worker.shift.captain',
  'worker.shift.checklist',
  'worker.shift.break-timer',
  'worker.schedule.availability',
  'worker.schedule.cancellation',
  'worker.trust.badges',
  'worker.account.language',
  'worker.account.profile',
  'worker.account.notifications',
] as const;

/** The 9 promoted WORKER destinations Batch 8 inherited from Batches 1, 6 and 7. */
const WORKER_OTHER_UNREACHABLE = [
  'worker.scan.offline-queue',
  'worker.scan.receipts',
  'worker.scan.fallback',
  'worker.scan.history',
  'worker.appeals.resolved',
  'worker.appeals.evidence',
  'worker.appeals.sla',
  'worker.shift.summary',
  'worker.schedule.reminders',
] as const;

/** Every Batch 8 section is a bare panel-internal token, never a destination-id tail. */
const SECTION_BY_ID: Record<string, string> = {
  'worker.shift.captain': 'captain',
  'worker.shift.checklist': 'checklist',
  'worker.shift.break-timer': 'break-timer',
  'worker.schedule.availability': 'availability',
  'worker.schedule.cancellation': 'cancellation',
  'worker.trust.badges': 'badges',
  'worker.account.language': 'language',
  'worker.account.profile': 'profile',
  'worker.account.notifications': 'notifications',
};
const PANEL_BY_PREFIX: Record<string, string> = {
  'worker.shift.': 'shift',
  'worker.schedule.': 'schedule',
  'worker.trust.': 'trust',
  'worker.account.': 'account',
};
const PANEL_TESTID: Record<string, string> = {
  shift: 'v4-worker-shift-ops-panel',
  schedule: 'v4-worker-schedule-ops-panel',
  trust: 'v4-worker-trust-ops-panel',
  account: 'v4-worker-account-ops-panel',
};
const UNAUTH_TESTID: Record<string, string> = {
  shift: 'v4-worker-shift-ops-unauth',
  schedule: 'v4-worker-schedule-ops-unauth',
  trust: 'v4-worker-trust-ops-unauth',
  account: 'v4-worker-account-ops-unauth',
};

const PROFILE: Record<Role, { sub: string; tenantId: string; role: Role; displayName: string; propertyId: string | null }> = {
  ADMIN: { sub: 'usr_b8e_admin', tenantId: 'tnt_b8e', role: 'ADMIN', displayName: 'B8E Admin Operator', propertyId: null },
  BUYER: { sub: 'usr_b8e_buyer', tenantId: 'tnt_b8e', role: 'BUYER', displayName: 'B8E Buyer Operator', propertyId: 'prop_b8e_1' },
  AGENCY: { sub: 'usr_b8e_agency', tenantId: 'tnt_b8e', role: 'AGENCY', displayName: 'B8E Agency Operator', propertyId: null },
  WORKER: { sub: 'usr_b8e_worker', tenantId: 'tnt_b8e', role: 'WORKER', displayName: 'B8E Worker Operator', propertyId: null },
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
    for (const mod of bySurface[surface]) for (const dest of mod.destinations) out.set(dest.id, dest.label);
  }
  return out;
}

let LABELS: Map<string, string> = new Map<string, string>();
test.beforeAll(async () => {
  LABELS = await loadManifestLabels();
});

const row = (id: string) => ({ id, label: labelFor(id) });
/** One accessor for every click, so nothing can match a substring instead of the whole accessible name. */
const labelFor = (id: string) => LABELS.get(id) ?? id;
const region = (page: Page) => page.locator(BATCH8_REGION).first();
const panelKey = (id: string) => PANEL_BY_PREFIX[Object.keys(PANEL_BY_PREFIX).sort((a, b) => b.length - a.length).find((p) => id.startsWith(p))!];
const tabTestId = (id: string) => `${panelKey(id)}-ops-tab-${SECTION_BY_ID[id]}`;
const sectionTestId = (id: string) => `${panelKey(id)}-section-${SECTION_BY_ID[id]}`;

async function installSession(page: Page, role: Role) {
  return installShellSession(page, PROFILE[role], { csrfTag: 'e2e-batch8' });
}

async function openShell(page: Page, role: Role): Promise<void> {
  await installSession(page, role);
  await page.goto(ROUTE_BY_ROLE[role], { waitUntil: 'domcontentloaded' });
  await expectNavSurface(page, role);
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

async function expectPanelLoaded(page: Page, destinationId: string) {
  const el = region(page);
  const loaded = el.locator('h1, h2, h3, [role="tablist"], table, [role="table"], textarea, select, form');
  await expect(loaded.first(), `${destinationId}: panel content must render`).toBeVisible({ timeout: 15_000 });
  const text = (await el.innerText()).replace(/\s+/g, ' ').toLowerCase();
  expect(text.length, `${destinationId} rendered an empty region`).toBeGreaterThan(12);
  expect(text).not.toContain('failed to load view');
  // The authed surface, not the cookie-less placeholder: token-style panels render *-unauth cards without a token.
  for (const key of Object.keys(UNAUTH_TESTID)) {
    await expect(el.locator(`[data-testid="${UNAUTH_TESTID[key]}"]`), `${destinationId}: ${key} must render authed`).toHaveCount(0);
  }
}

async function expectSelectedState(page: Page, destinationId: string) {
  const el = region(page);
  const tab = el.locator(`[data-testid="${tabTestId(destinationId)}"]`);
  await expect(tab, `${destinationId}: its section tab must exist`).toBeVisible();
  await expect(tab).toHaveAttribute('role', 'tab');
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  await expect(el.locator('[role="tab"][aria-selected="true"]'), `${destinationId}: exactly one tab may be selected`).toHaveCount(1);
  await expect(el.locator(`[data-testid="${sectionTestId(destinationId)}"]`), `${destinationId}: its section body must render`).toHaveCount(1);
  // A short section token must never be confused with the destination id.
  await expect(el.locator(`[data-testid="${tabTestId(destinationId).replace(SECTION_BY_ID[destinationId], destinationId)}"]`)).toHaveCount(0);
}

async function expectNoOverflow(page: Page, width: number) {
  const metrics = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="batch8-live-destination"]');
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
    if (box.height < minPx - 0.5) {
      small.push(`${(await button.innerText()).replace(/\s+/g, ' ').slice(0, 24)} ${Math.round(box.width)}x${Math.round(box.height)}`);
    }
  }
  expect(small, `buttons below ${minPx}px tall inside batch8: ${small.join(', ')}`).toEqual([]);
}

async function selectOwn(page: Page, role: Role, id: string): Promise<void> {
  const reached = await trySelectDestination(page, role, row(id), BATCH8_REGION);
  expect(reached, `${role}/${id}: its own destination must be reachable by a real control`).toBe(true);
  await expectRegion(page, id);
  await expectPanelLoaded(page, id);
  await expectSelectedState(page, id);
}

test.describe('Batch 8 shell mounts in a real browser (9 WORKER rows, and the gap doubling to 18)', () => {
  test.use({ serviceWorkers: 'block' });

  test('B8-01 desktop 1280: all 9 WORKER tabs mount exactly, verified by aria-selected', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openShell(page, 'WORKER');
    for (const id of BATCH8_IDS) {
      const tab = page.locator(RAIL).getByRole('button', { name: labelFor(id), exact: true });
      await expect(tab, `WORKER/${id}: sidebar tab (label "${LABELS.get(id)}")`).toBeVisible();
      await tab.click();
      await expectRegion(page, id);
      await expectPanelLoaded(page, id);
      await expectSelectedState(page, id);
      await expectNoOverflow(page, 1280);
    }
    // After the full walk the first tab must still resolve to exactly one control: two Batch 8 rows sharing an
    // accessible name would make the rail ambiguous and the last click would win silently.
    const firstTab = page.locator(RAIL).getByRole('button', { name: labelFor(BATCH8_IDS[0]), exact: true });
    await expect(firstTab, `${BATCH8_IDS[0]}: its label must stay unique on the rail`).toHaveCount(1);
    await firstTab.click();
    await expectRegion(page, BATCH8_IDS[0]);
  });

  test('B8-02 the 9 destinations land on 4 panels, 2 new and 2 re-used, each rendering its own state', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openShell(page, 'WORKER');
    const texts = new Map<string, string>();
    for (const id of BATCH8_IDS) {
      await selectOwn(page, 'WORKER', id);
      await expect(region(page).locator(`[data-testid="${PANEL_TESTID[panelKey(id)]}"]`), `${id}: authed panel surface`).toHaveCount(1);
      await expect(region(page).locator('[role="tablist"]').first()).toBeVisible();
      texts.set(id, (await region(page).innerText()).replace(/\s+/g, ' ').trim());
    }
    expect(texts.size, 'all 9 destinations must have been mounted').toBe(9);
    for (const id of BATCH8_IDS) expect(texts.get(id)!.length, `${id}: empty render`).toBeGreaterThan(12);
    // Sections inside one shared panel must not collapse into the same render.
    expect(new Set(['worker.shift.captain', 'worker.shift.checklist', 'worker.shift.break-timer'].map((id) => texts.get(id))).size, 'shift-ops sections must render distinctly').toBe(3);
    expect(new Set(['worker.schedule.availability', 'worker.schedule.cancellation'].map((id) => texts.get(id))).size, 'schedule-ops sections must render distinctly').toBe(2);
    expect(new Set(['worker.account.language', 'worker.account.profile', 'worker.account.notifications'].map((id) => texts.get(id))).size, 'account-ops sections must render distinctly').toBe(3);
  });

  /**
   * The strongest Batch 8 assertion: two of the four panels are already mounted by Batch 7. Clicking a Batch 8 id
   * must mount the batch8 region on its own section, and Batch 7's `worker.shift.summary` must mount the batch7
   * region on `summary` — same component, different region, different state. A regression that keyed both batches to
   * one map entry would fail here while B8-01 still passed.
   */
  test('B8-03 the two panels Batch 7 already mounts are reached with different sections in different regions', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openShell(page, 'WORKER');
    await selectOwn(page, 'WORKER', 'worker.shift.captain');
    const captainText = (await region(page).innerText()).replace(/\s+/g, ' ').trim();
    await expect(page.locator(BATCH7_REGION)).toHaveCount(0);

    const summaryLabel = LABELS.get('worker.shift.summary');
    expect(summaryLabel, 'worker.shift.summary must have a manifest label').toBeTruthy();
    const summaryTab = page.locator(RAIL).getByRole('button', { name: summaryLabel!, exact: true });
    await expect(summaryTab, 'Batch 7 must still offer its own tab next to Batch 8 on the same panel').toBeVisible();
    await summaryTab.click();
    await expect(page.locator(BATCH7_REGION), 'the Batch 7 destination must mount the Batch 7 region').toHaveCount(1);
    await expect(page.locator(BATCH7_REGION).first()).toHaveAttribute('data-destination-id', 'worker.shift.summary');
    await expect(page.locator(BATCH7_REGION).first().locator('[data-testid="shift-ops-tab-summary"]')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator(BATCH8_REGION), 'the Batch 8 region must be gone').toHaveCount(0);
    const summaryText = (await page.locator(BATCH7_REGION).first().innerText()).replace(/\s+/g, ' ').trim();
    expect(summaryText.length).toBeGreaterThan(12);
    expect(summaryText === captainText, 'summary and captain must not render identical state').toBe(false);
  });

  test('B8-04 mobile 375: WORKER ships no affordance for any of its 18 promoted destinations', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await openShell(page, 'WORKER');
    expect(await hasMoreDrawer('WORKER'), 'WORKER ships no More entry by contract').toBe(false);
    await expect(page.locator(DOCK)).toBeVisible();
    await expect(page.locator(MORE_DIALOG)).toHaveCount(0);

    let unreachable = 0;
    for (const id of [...BATCH8_IDS, ...WORKER_OTHER_UNREACHABLE]) {
      expect(
        await hasDestinationAffordance(page, 'WORKER', id),
        `WORKER/${id}: expected no <1024px affordance while BP-03 forbids a More entry`
      ).toBe(false);
      await expectNoAffordance(page, 'WORKER', row(id));
      await expect(
        page
          .locator(`${BATCH8_REGION}[data-destination-id="${id}"]`)
          .or(page.locator(`${BATCH7_REGION}[data-destination-id="${id}"]`))
          .or(page.locator(`[data-testid="batch6-live-destination"][data-destination-id="${id}"]`))
          .or(page.locator(`[data-testid="batch1-live-destination"][data-destination-id="${id}"]`)),
        `WORKER/${id}: nothing may mount without a control`
      ).toHaveCount(0);
      unreachable += 1;
    }
    expect(unreachable, 'the gap must be 9 Batch 8 + 2 Batch 7 + 4 Batch 6 + 3 Batch 1 = 18').toBe(18);
    expect(unreachable - WORKER_OTHER_UNREACHABLE.length, 'Batch 8 alone doubled the gap').toBe(9);
  });

  test('B8-05 role scoping: no Batch 8 destination renders for another role', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    for (const role of ['ADMIN', 'BUYER', 'AGENCY'] as const) {
      await openShell(page, role);
      for (const id of BATCH8_IDS) {
        await expectNoAffordance(page, role, row(id));
        await expect(page.locator(BATCH8_REGION), `${role} must never mount ${id}`).toHaveCount(0);
      }
    }
  });

  test('B8-06 the two brand-new panels expose an authed surface, not the signed-out placeholder', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openShell(page, 'WORKER');
    for (const id of ['worker.trust.badges', 'worker.account.language', 'worker.account.profile', 'worker.account.notifications']) {
      await selectOwn(page, 'WORKER', id);
      await expect(region(page).locator(`[data-testid="${PANEL_TESTID[panelKey(id)]}"]`)).toHaveCount(1);
      await expect(region(page).locator(`[data-testid="${UNAUTH_TESTID[panelKey(id)]}"]`)).toHaveCount(0);
    }
    // Tabs are the affordance the section is chosen by, so they must be 44px and single-select.
    for (const id of BATCH8_IDS) {
      await selectOwn(page, 'WORKER', id);
      const tab = region(page).locator(`[data-testid="${tabTestId(id)}"]`);
      const box = await tab.boundingBox();
      expect(box, `${id}: its tab must be measurable`).not.toBeNull();
      expect(box!.height, `${id}: tab must be at least 44px tall`).toBeGreaterThanOrEqual(43.5);
    }
  });

  test('B8-07 desktop 1280: no horizontal overflow and >=44px targets on every Batch 8 destination', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    for (const id of BATCH8_IDS) {
      await openShell(page, 'WORKER');
      await selectOwn(page, 'WORKER', id);
      await expectNoOverflow(page, 1280);
      await expectTouchTargets(page);
    }
  });

  test('B8-08 every Batch 8 destination survives the 375px reflow once mounted', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openShell(page, 'WORKER');
    for (const id of BATCH8_IDS) {
      await selectOwn(page, 'WORKER', id);
      await page.setViewportSize({ width: 375, height: 812 });
      await expect(region(page), `${id}: the mount must survive the reflow`).toHaveCount(1);
      await expectNoOverflow(page, 375);
      await page.setViewportSize({ width: 1280, height: 900 });
    }
  });

  /**
   * WORKER must still be able to reach its own destinations through the only mobile affordance it ships: the dock.
   * If a Batch 8 id ever appears in the dock, `tapThroughDrawer` finds no drawer for WORKER and the assertion below
   * documents that the walk is a no-op by contract, not by accident.
   */
  test('B8-09 mobile 375: the WORKER dock keeps exactly its 4 primaries, none of them a Batch 8 id', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await openShell(page, 'WORKER');
    const labels = await page.locator(DOCK).getByRole('button').allInnerTexts();
    const flat = labels.map((l) => l.replace(/\s+/g, ' ').trim());
    for (const id of BATCH8_IDS) {
      const label = LABELS.get(id)!;
      expect(flat.some((l) => l === label), `WORKER dock must not have grown a Batch 8 primary (${label})`).toBe(false);
    }
    // The drawer walk is the affordance-first path the other roles use; for WORKER it must report nothing to tap.
    const tapped = await tapThroughDrawer(page, 'WORKER', BATCH8_IDS.map(row), BATCH8_REGION, async () => {
      throw new Error('WORKER has no drawer, so this callback may never run');
    });
    expect(tapped, 'WORKER must not reach any Batch 8 destination through a drawer').toBe(0);
  });
});
