import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  DOCK,
  expectNavSurface,
  expectNoAffordance,
  hasDestinationAffordance,
  hasMoreDrawer,
  installShellSession,
  trySelectDestination,
} from './fixtures/v4ShellNav';
import { BULK_WIRED_ROUTES } from '../src/domain/v4bulk/bulkWiredClients.ts';
import {
  BIG_PAISE,
  COHORT,
  FLOAT_COLLAPSE,
  PAGE_TWO,
  type CohortEntry,
} from './fixtures/v4BulkE1E6Payloads.ts';
import { bulkWiredText, type BulkWiredCopyKey } from '../src/i18n/bulkWiredCopy.ts';

/**
 * [V4-B14E] CPO Ruling #018 — browser proof for the bulk +6 cohort (E1–E6) mounted by `BATCH14_MOUNTS`.
 *
 * Browser half of `src/domain/v4BulkE1E6RouteContract.test.ts`. The split, stated honestly:
 *
 *   - `src/domain/v4BulkE1E6RouteContract.test.ts` boots the REAL request listener (`createAtithiOpsServer`, no
 *     network mocks) and proves the six paths are registered — never 404/405, never the router's
 *     `BINDING_NOT_IMPLEMENTED` — and enforce RBAC: 401 anonymous, 403 cross-role, cookie-only for the
 *     Wave C family, GET-only for the pending readers, 404 for unregistered siblings.
 *   - This spec proves the browser issues exactly those paths from the shipped strict clients, renders
 *     conforming payloads with `BigInt` paise fidelity, and fails closed on refusals at 1280px and 375px.
 *
 * The response bodies here are deterministic fixtures shaped like the live envelopes, because CI's
 * `playwright` job runs the built preview against an unprovisioned tenant, and a DB-less live handler answers
 * 503 (`DB_UNAVAILABLE`) — which is precisely what `E14-03` covers, and nothing more. So the money assertions
 * are written as *invariants of the wire format*: `E14-02` uses 9007199254740993 paise (2^53 + 1), which no
 * IEEE-754 double can hold, so the digit-for-digit assertion goes red on any `Number` round-trip. The
 * PG16 data claims (tenant isolation, row-level truth) live in the per-destination proofs, not here, and no
 * destination is upgraded to VERIFIED by this file: `verificationStatus` stays UNVERIFIED until
 * `scripts/check-verification-evidence.mjs` sees live PG16 + Playwright CI evidence.
 */

type Role = 'BUYER' | 'AGENCY' | 'WORKER';
type Locale = 'en' | 'te' | 'hi' | 'ta' | 'kn';

const REGION = '[data-testid="batch14-live-destination"]';
const SIBLING_REGIONS = Array.from({ length: 13 }, (_, i) => `[data-testid="batch${i + 1}-live-destination"]`);

const ROLES: readonly Role[] = ['BUYER', 'AGENCY', 'WORKER'];
const PROFILE: Record<Role, { sub: string; tenantId: string; role: Role; displayName: string; propertyId: string | null }> = {
  BUYER: { sub: 'usr_b14e_buyer', tenantId: 'tnt_b14e', role: 'BUYER', displayName: 'B14E Buyer Operator', propertyId: 'prop_b14e_1' },
  AGENCY: { sub: 'usr_b14e_agency', tenantId: 'tnt_b14e', role: 'AGENCY', displayName: 'B14E Agency Operator', propertyId: null },
  WORKER: { sub: 'usr_b14e_worker', tenantId: 'tnt_b14e', role: 'WORKER', displayName: 'B14E Worker Operator', propertyId: null },
};
const ROUTE_BY_ROLE: Record<Role, string> = { BUYER: '/buyer', AGENCY: '/agency', WORKER: '/worker' };
/** Destinations with a page-two fixture, so Load more is a real affordance to click. */
const CURSOR_TESTED: readonly string[] = Object.keys(PAGE_TWO);
const LOCALE_PATTERN: Record<Locale, RegExp> = {
  en: /English/i,
  te: /Telugu/i,
  hi: /Hindi/i,
  ta: /Tamil/i,
  kn: /Kannada/i,
};

let LABELS: Map<string, string> = new Map<string, string>();
test.beforeAll(async () => {
  const manifest = await import('../src/navigation/manifest.ts');
  const bySurface = manifest.NAVIGATION_MODULES_BY_SURFACE as unknown as Record<
    string,
    { destinations: { id: string; label: string }[] }[]
  >;
  const out = new Map<string, string>();
  for (const surface of Object.keys(bySurface)) {
    for (const mod of bySurface[surface]) for (const dest of mod.destinations) out.set(dest.id, dest.label);
  }
  LABELS = out;
});

function region(page: Page): Locator {
  return page.locator(REGION).first();
}

function row(id: string): { id: string; label: string } {
  return { id, label: LABELS.get(id) ?? id };
}

/**
 * `DataTableShell` always renders exactly one `<tbody><tr>` — a loading `role="status"` cell, an empty-message
 * cell, or the data rows. Placeholder cells carry `colspan`; data cells never do. So a real row count is
 * "rows without a colspan cell", which is what zero-mock-fallback assertions need.
 */
function dataRows(el: Locator): Locator {
  return el.locator('tbody tr:not(:has(td[colspan]))');
}

function digits(text: string): string {
  return text.replace(/\D+/g, '');
}

type StubOptions = {
  readonly responses?: Readonly<Record<string, { status: number } | { body: unknown }>>;
  /** When set, response bodies are consumed in order; the last entry repeats for further calls. */
  readonly sequence?: readonly unknown[];
  readonly onCall?: (info: { pathname: string; search: string; method: string; hasAuthHeader: boolean }) => void;
};

/**
 * Intercept exactly one cohort path — a blanket api wildcard would let another panel's traffic satisfy an
 * assertion — and record what the browser asked for.
 */
async function stubCohort(page: Page, entry: CohortEntry, options: StubOptions = {}): Promise<void> {
  const override = options.responses?.[entry.id];
  let seen = 0;
  await page.route(`**${entry.route}*`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    options.onCall?.({
      pathname: url.pathname,
      search: url.search,
      method: request.method(),
      hasAuthHeader: Boolean(request.headers()['authorization']),
    });
    const indexed = options.sequence ? options.sequence[Math.min(seen, options.sequence.length - 1)] : undefined;
    seen++;
    if (override && 'status' in override) {
      await route.fulfill({
        status: override.status,
        contentType: 'application/json',
        body: JSON.stringify({ ok: false, code: override.status === 403 ? 'FORBIDDEN' : 'UNAUTHENTICATED', error: 'refused' }),
      });
      return;
    }
    const body = indexed !== undefined ? indexed : override && 'body' in override ? override.body : entry.live;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
}

async function openShell(page: Page, role: Role): Promise<void> {
  await installShellSession(page, PROFILE[role], { csrfTag: 'e2e-batch14' });
  await page.goto(ROUTE_BY_ROLE[role], { waitUntil: 'domcontentloaded' });
  await expectNavSurface(page, role);
}

async function expectOwnRegion(page: Page, entry: CohortEntry): Promise<Locator> {
  const el = region(page);
  await expect(el, `${entry.id}: must render inside ${REGION}`).toBeVisible();
  await expect(el).toHaveAttribute('data-destination-id', entry.id);
  for (const sibling of SIBLING_REGIONS) {
    await expect(page.locator(sibling), `${entry.id}: no sibling batch region may coexist`).toHaveCount(0);
  }
  // The heading is the shipped copy for this destination — proves the cohort panel, not a lookalike.
  await expect(el.locator('h3').first(), `${entry.id}: the panel heading must be its own title`).toContainText(
    bulkWiredText('en', entry.titleKey),
    { timeout: 15_000 }
  );
  return el;
}

async function selectOwn(page: Page, entry: CohortEntry): Promise<Locator> {
  const reached = await trySelectDestination(page, entry.role, row(entry.id), REGION);
  expect(reached, `${entry.role}/${entry.id}: must be reachable through a real control`).toBe(true);
  return expectOwnRegion(page, entry);
}

/** Every visible control inside the cohort region must be a >=44px tap target at the current width. */
async function subThresholdTargets(page: Page): Promise<Array<{ label: string; w: number; h: number }>> {
  return page.evaluate(() => {
    const hits: Array<{ label: string; w: number; h: number }> = [];
    const root = document.querySelector('[data-testid="batch14-live-destination"]');
    if (!root) return hits;
    for (const el of Array.from(root.querySelectorAll<HTMLElement>('button, a[href], [role="tab"], input, select, textarea, summary'))) {
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      if (rect.width < 43.5 || rect.height < 43.5) {
        hits.push({
          label:
            el.getAttribute('data-testid') ||
            el.getAttribute('aria-label') ||
            (el.textContent || '').trim().slice(0, 28) ||
            el.tagName,
          w: Math.round(rect.width * 10) / 10,
          h: Math.round(rect.height * 10) / 10,
        });
      }
    }
    return hits;
  });
}

async function expectNoOverflow(page: Page): Promise<void> {
  const metrics = await page.evaluate(() => ({
    doc: document.documentElement.scrollWidth - window.innerWidth,
    body: document.body.scrollWidth - window.innerWidth,
    width: window.innerWidth,
  }));
  expect(metrics.doc, `html scrollWidth exceeds ${metrics.width}px`).toBeLessThanOrEqual(0);
  expect(metrics.body, 'body scrollWidth exceeds the viewport').toBeLessThanOrEqual(0);
}

async function setLocale(page: Page, locale: Locale): Promise<void> {
  const mobileMenu = page.getByTestId('mobile-menu-toggle');
  let container: Locator;
  if ((await mobileMenu.count()) > 0 && (await mobileMenu.isVisible())) {
    const nav = page.getByTestId('mobile-nav');
    if (!(await nav.isVisible())) await mobileMenu.click();
    container = nav;
  } else {
    container = page.getByTestId('global-lang-toggle');
  }
  const button = container.getByRole('button', { name: LOCALE_PATTERN[locale] }).first();
  await expect(button, `${locale}: the language control must exist`).toBeVisible();
  await button.click();
  await expect(page.locator('html'), `${locale}: the document language must follow`).toHaveAttribute('lang', locale);
}

test.describe('Batch 14 (E1–E6) real wiring in a browser: request path, paise fidelity, fail-closed, 375px, five locales', () => {
  test.use({ serviceWorkers: 'block' });

  /** E14-01 — each destination issues exactly its own client path, as a bounded GET. */
  for (const entry of COHORT) {
    test(`E14-01 ${entry.id}: mounts and issues its real backend request`, async ({ page }) => {
      test.setTimeout(60_000);
      await page.setViewportSize({ width: 1280, height: 900 });
      const calls: Array<{ pathname: string; search: string; method: string }> = [];
      await stubCohort(page, entry, { onCall: (c) => calls.push(c) });
      await openShell(page, entry.role);
      const el = await selectOwn(page, entry);
      await expect(el.locator('h3').first()).toBeVisible();

      await expect
        .poll(async () => calls.length, { timeout: 15_000, message: `${entry.id}: the panel must call its backend` })
        .toBeGreaterThan(0);
      expect(calls[0].pathname, `${entry.id}: wrong pathname requested`).toBe(entry.route);
      expect(calls[0].pathname, `${entry.id}: must be a real product API path`).toMatch(/^\/api\/v1\//);
      expect(calls[0].pathname.toLowerCase(), `${entry.id}: no mock/fixture endpoint may be wired`).not.toMatch(
        /mock|fixture|demo|sample|fake|stub/
      );
      expect(calls[0].method, `${entry.id}: a read destination must GET`).toBe('GET');
      for (const other of COHORT.filter((c) => c.id !== entry.id)) {
        expect(calls[0].pathname, `${entry.id}: must not request ${other.id}'s route`).not.toBe(other.route);
      }
      if (entry.kind === 'page') {
        expect(calls[0].search, `${entry.id}: the page must request a bounded page`).toContain('limit=25');
        await expect(dataRows(el).first(), `${entry.id}: a conforming page must render its row`).toBeVisible({ timeout: 15_000 });
        const text = (await el.innerText()).replace(/\s+/g, ' ');
        expect(text.length, `${entry.id}: rendered an empty region`).toBeGreaterThan(12);
        expect(text).not.toMatch(/failed to load view/i);
        expect(el.getByText(bulkWiredText('en', 'common.liveBadge'), { exact: true }), `${entry.id}: exactly one LIVE badge`).toHaveCount(1);
      } else {
        await expect(el.getByText('INR_10K_100K', { exact: true })).toBeVisible({ timeout: 15_000 });
      }
    });
  }

  /** E14-02 — paise above 2^53 render digit-for-digit; ₹0 fee and NO_WORKER_WALLET are printed, not implied. */
  for (const entry of COHORT.filter((c) => c.moneyStrings.length > 0)) {
    test(`E14-02 ${entry.id}: paise above 2^53 survive the render exactly (no Number round-trip)`, async ({ page }) => {
      test.setTimeout(60_000);
      await page.setViewportSize({ width: 1280, height: 900 });
      await stubCohort(page, entry);
      await openShell(page, entry.role);
      const el = await selectOwn(page, entry);
      // The row render is async, so the money assertions must be retryable rather than read once.
      await expect
        .poll(
          async () => {
            const digitsNow = digits((await el.innerText()).replace(/\s+/g, ' '));
            return entry.moneyStrings.every((paise) => digitsNow.includes(paise));
          },
          { timeout: 15_000, message: `${entry.id}: paise must render digit-for-digit` }
        )
        .toBe(true);

      const text = (await el.innerText()).replace(/\s+/g, ' ');
      expect(text, `${entry.id}: the panel must render rupee amounts`).toContain('₹');
      const stripped = digits(text);
      for (const paise of entry.moneyStrings) {
        expect(
          stripped.includes(paise),
          `${entry.id}: ${paise} paise must appear digit-for-digit. A double collapses it to ${FLOAT_COLLAPSE}; rendered: ${text.slice(0, 260)}`
        ).toBe(true);
      }
      expect(stripped.includes(FLOAT_COLLAPSE), `${entry.id}: a float-collapsed value leaked into the render`).toBe(false);
      // The ₹0 worker fee is structural, so it must be printed.
      expect(text, `${entry.id}: the ₹0 worker fee must be visible`).toContain('₹0');
      expect(text, `${entry.id}: no float/exponent artefacts may render`).not.toMatch(/NaN|Infinity|E\+|\.99\d{2,}/);
      const strip = el.locator('[role="status"]').filter({ hasText: '₹0' }).first();
      await expect(strip, `${entry.id}: the zero-fee DBT invariant strip must render`).toBeVisible();
      await expect(strip).toContainText(bulkWiredText('en', 'common.noWorkerWallet'));
    });
  }

  /** E14-03 — 401 / 403 / 503 fail closed: stated refusal, zero rows, retry available, nothing invented. */
  for (const status of [401, 403, 503] as const) {
    for (const entry of COHORT) {
      test(`E14-03 ${entry.id}: HTTP ${status} fails closed with no rows and no fallback`, async ({ page }) => {
        test.setTimeout(60_000);
        await page.setViewportSize({ width: 1280, height: 900 });
        let calls = 0;
        await stubCohort(page, entry, { responses: { [entry.id]: { status } }, onCall: () => calls++ });
        await openShell(page, entry.role);
        const el = await selectOwn(page, entry);

        const alert = el.locator('[role="alert"]').first();
        await expect(alert, `${entry.id}: ${status} must surface a stated refusal`).toBeVisible({ timeout: 15_000 });
        await expect(alert).toContainText(status === 503 ? bulkWiredText('en', 'common.unavailable') : bulkWiredText('en', 'common.invalid'));
        await expect(dataRows(el), `${entry.id}: a ${status} must render zero data rows`).toHaveCount(0);
        const text = await el.innerText();
        for (const marker of entry.recordMarkers) {
          expect(text, `${entry.id}: a ${status} must not print ${marker}`).not.toContain(marker);
        }
        for (const paise of entry.moneyStrings) {
          expect(digits(text), `${entry.id}: a ${status} must not print money`).not.toContain(paise);
        }
        expect(calls, `${entry.id}: the refusal must come from a real request`).toBeGreaterThan(0);

        const retry = el.getByRole('button').filter({ hasText: bulkWiredText('en', 'common.retry') }).first();
        await expect(retry, `${entry.id}: a refusal must offer a retry`).toBeVisible();
        const box = await retry.boundingBox();
        expect(box, `${entry.id}: retry must be measurable`).not.toBeNull();
        expect(box!.height, `${entry.id}: retry must be a >=44px tap target`).toBeGreaterThanOrEqual(43.5);
      });
    }
  }

  /** E14-08 — honest empty state for a conforming empty page. */
  for (const entry of COHORT) {
    test(`E14-08 ${entry.id}: an empty conforming page states it is empty and fabricates nothing`, async ({ page }) => {
      test.setTimeout(60_000);
      await page.setViewportSize({ width: 1280, height: 900 });
      await stubCohort(page, entry, { responses: { [entry.id]: { body: entry.empty } } });
      await openShell(page, entry.role);
      const el = await selectOwn(page, entry);
      const copy =
        entry.kind === 'metric' ? bulkWiredText('en', 'workerHistory.suppressed') : bulkWiredText('en', 'common.empty');
      await expect(el.getByText(copy, { exact: false }).first(), `${entry.id}: honest empty copy must render`).toBeVisible({
        timeout: 15_000,
      });
      await expect(dataRows(el), `${entry.id}: no row may be invented`).toHaveCount(0);
      await expect(el.locator('[role="alert"]'), `${entry.id}: an empty page is not an error`).toHaveCount(0);
    });
  }

  /** E14-09 — cursor continuation issues a second real request carrying the server's cursor. */
  for (const entry of COHORT.filter((c) => CURSOR_TESTED.includes(c.id))) {
    test(`E14-09 ${entry.id}: Load more sends the server cursor on a second request`, async ({ page }) => {
      test.setTimeout(60_000);
      await page.setViewportSize({ width: 1280, height: 900 });
      const pageTwo = PAGE_TWO[entry.id];
      const searches: string[] = [];
      await stubCohort(page, entry, { onCall: (c) => searches.push(c.search), sequence: [entry.live, pageTwo.body] });
      await openShell(page, entry.role);
      const el = await selectOwn(page, entry);
      await expect(el.locator('h3').first()).toBeVisible();

      const control = el.getByRole('button').filter({ hasText: bulkWiredText('en', 'common.loadMore') }).first();
      await expect(control, `${entry.id}: a page with nextCursor must offer Load more`).toBeVisible({ timeout: 15_000 });
      const box = await control.boundingBox();
      expect(box!.height, `${entry.id}: Load more must be a >=44px tap target`).toBeGreaterThanOrEqual(43.5);
      const before = searches.length;
      await control.click();
      await expect
        .poll(async () => searches.length, { timeout: 15_000, message: `${entry.id}: Load more must issue a request` })
        .toBeGreaterThan(before);
      expect(searches[searches.length - 1], `${entry.id}: the append request must carry the server cursor`).toContain(
        `cursor=${pageTwo.cursor}`
      );
    });
  }

  /** E14-10 — strictness: a well-formed-but-invalid 200 is a contract failure, never a partial render. */
  for (const entry of COHORT) {
    test(`E14-10 ${entry.id}: a non-conforming 200 envelope fails closed`, async ({ page }) => {
      test.setTimeout(60_000);
      await page.setViewportSize({ width: 1280, height: 900 });
      const hostile = entry.hostile;
      await stubCohort(page, entry, { responses: { [entry.id]: { body: hostile } } });
      await openShell(page, entry.role);
      const el = await selectOwn(page, entry);
      await expect(el.locator('[role="alert"]').first(), `${entry.id}: a contract violation must be stated`).toBeVisible({
        timeout: 15_000,
      });
      await expect(el.locator('[role="alert"]').first()).toContainText(bulkWiredText('en', 'common.invalid'));
      await expect(dataRows(el), `${entry.id}: nothing may render from an invalid envelope`).toHaveCount(0);
      const text = await el.innerText();
      for (const marker of entry.recordMarkers) expect(text, `${entry.id}: ${marker} leaked past strictness`).not.toContain(marker);
    });
  }

  /** E14-05 — 375px: reachable, >=44px controls, no horizontal overflow. */
  for (const entry of COHORT) {
    test(`E14-05 ${entry.id}: mobile 375 reaches it with >=44px targets and no overflow`, async ({ page }) => {
      test.setTimeout(60_000);
      await page.setViewportSize({ width: 375, height: 812 });
      await stubCohort(page, entry);
      await openShell(page, entry.role);
      expect(await hasMoreDrawer(entry.role), `${entry.role}: overflow-surface contract`).toBe(entry.role !== 'WORKER');
      expect(
        await hasDestinationAffordance(page, entry.role, entry.id),
        `${entry.role}/${entry.id}: must be offered on the mobile surface`
      ).toBe(true);
      const el = await selectOwn(page, entry);
      await expect(el.locator('h3').first()).toBeVisible();
      await expect(subThresholdTargets(page), `${entry.id}: 375px tap targets below 44px`).toEqual([]);
      await expectNoOverflow(page);
    });
  }

  /** E14-06 — the mobile dock keeps its primaries; cohort ids never become a fifth dock button. */
  test('E14-06 mobile dock stays free of Batch 14 primaries for BUYER and AGENCY', async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 375, height: 812 });
    for (const role of ['BUYER', 'AGENCY'] as const) {
      for (const entry of COHORT.filter((c) => c.role === role)) await stubCohort(page, entry);
      await installShellSession(page, PROFILE[role], { csrfTag: 'e2e-batch14' });
      await page.goto(ROUTE_BY_ROLE[role], { waitUntil: 'domcontentloaded' });
      await expectNavSurface(page, role);
      const labels = (await page.locator(DOCK).getByRole('button').allInnerTexts()).map((l) => l.replace(/\s+/g, ' ').trim());
      for (const entry of COHORT.filter((c) => c.role === role)) {
        const label = LABELS.get(entry.id)!;
        expect(labels.some((l) => l === label), `${role} dock must not grow a Batch 14 primary (${label})`).toBe(false);
      }
      for (const id of COHORT.filter((c) => c.role !== role).map((c) => c.id)) {
        await expect(page.locator(REGION), `${role} must not mount ${id}`).toHaveCount(0);
      }
    }
  });

  /** E14-07 — role scoping: no affordance, no mount, and no request for a foreign role. */
  for (const entry of COHORT) {
    test(`E14-07 ${entry.id}: invisible to the other roles, and never requested by them`, async ({ page }) => {
      test.setTimeout(90_000);
      await page.setViewportSize({ width: 1280, height: 900 });
      let hits = 0;
      await stubCohort(page, entry, { onCall: () => hits++ });
      for (const other of ROLES.filter((r) => r !== entry.role)) {
        await openShell(page, other);
        await expectNoAffordance(page, other, row(entry.id));
        await expect(page.locator(REGION), `${other} must see no Batch 14 mount for ${entry.id}`).toHaveCount(0);
        await expectNavSurface(page, other);
      }
      expect(hits, `${entry.id}: a role that cannot see it must never call it`).toBe(0);
    });
  }

  /** E14-04 — light mode is structural: the cohort renders the light surface even when the OS asks for dark. */
  test('E14-04 the cohort paints an identical light palette under prefers-color-scheme: dark', async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 1280, height: 900 });
    for (const entry of COHORT) {
      await stubCohort(page, entry);
      const samples: Record<string, unknown> = {};
      for (const scheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        await openShell(page, entry.role);
        const el = await selectOwn(page, entry);
        await expect(el.locator('h3').first(), `${entry.id}: must render under ${scheme} emulation`).toBeVisible({
          timeout: 15_000,
        });
        samples[scheme] = await page.evaluate(() => {
          const root = document.querySelector<HTMLElement>('[data-testid="batch14-live-destination"]');
          const heading = root?.querySelector('h3');
          const card = root?.querySelector('div');
          const styles = getComputedStyle(document.documentElement);
          return {
            htmlClass: document.documentElement.className,
            surfaceToken: styles.getPropertyValue('--ao-surface').trim(),
            inkToken: styles.getPropertyValue('--ao-ink').trim(),
            bodyBg: getComputedStyle(document.body).backgroundColor,
            canvasBg: card ? getComputedStyle(card).backgroundColor : '',
            inkColor: heading ? getComputedStyle(heading).color : '',
          };
        });
      }
      // Light-mode-only is a structural claim: the OS preference must not change a single resolved colour.
      expect(samples.dark, `${entry.id}: prefers-color-scheme: dark altered the palette`).toEqual(samples.light);
      const light = samples.light as { htmlClass: string; surfaceToken: string; inkToken: string };
      expect(light.htmlClass, `${entry.id}: no dark-mode class may be applied`).not.toMatch(/(^|\s)dark(\s|$)/);
      const luminance = (value: string): number | null => {
        const rgb = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(value);
        const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim());
        let r: number;
        let g: number;
        let b: number;
        if (rgb) {
          [, r, g, b] = rgb.map(Number) as [unknown, number, number, number];
        } else if (hex) {
          const digits = hex[1].length === 3 ? hex[1].split('').map((c) => c + c).join('') : hex[1];
          r = parseInt(digits.slice(0, 2), 16);
          g = parseInt(digits.slice(2, 4), 16);
          b = parseInt(digits.slice(4, 6), 16);
        } else {
          return null;
        }
        const chan = (c: number) => {
          const s = c / 255;
          return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        };
        return 0.2126 * chan(r) + 0.7152 * chan(g) + 0.0722 * chan(b);
      };
      const surfaceLum = luminance(light.surfaceToken);
      const inkLum = luminance(light.inkToken);
      expect(surfaceLum, `${entry.id}: --ao-surface must resolve to a light canvas`).not.toBeNull();
      expect(surfaceLum!, `${entry.id}: --ao-surface resolved dark: ${light.surfaceToken}`).toBeGreaterThan(0.7);
      expect(inkLum, `${entry.id}: --ao-ink must resolve to readable dark ink`).not.toBeNull();
      expect(inkLum!, `${entry.id}: --ao-ink resolved light: ${light.inkToken}`).toBeLessThan(0.4);
    }
  });

  /** E14-11 — five locales: shipped copy renders for every destination, no raw keys, no replacement glyphs. */
  test('E14-11 five locales: en/te/hi/ta/kn render cohort copy without leakage', async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 1280, height: 900 });
    for (const entry of COHORT) {
      await stubCohort(page, entry);
      await openShell(page, entry.role);
      await selectOwn(page, entry);
      const rendered = new Map<string, string>();
      for (const locale of ['te', 'hi', 'ta', 'kn', 'en'] as const) {
        await setLocale(page, locale);
        const el = region(page);
        await expect(el, `${entry.id}/${locale}: the mount must survive a locale switch`).toHaveCount(1);
        await expect(el.locator('h3').first(), `${entry.id}/${locale}: heading must use ${locale} copy`).toContainText(
          bulkWiredText(locale, entry.titleKey)
        );
        const text = await el.innerText();
        expect(text, `${entry.id}/${locale}: replacement glyph leaked`).not.toContain('\uFFFD');
        expect(
          text,
          `${entry.id}/${locale}: a raw copy key reached the DOM`
        ).not.toMatch(/\bcommon\.[a-zA-Z]+|buyerInvoices\.|agencySummary\.|agencyHold\.|workerOvertime\.|workerHistory\.|buyerDisputes\./);
        rendered.set(locale, text);
      }
      // The Indic passes must actually change the rendered copy — a silent en fallback is a failure here.
      const en = rendered.get('en') ?? '';
      for (const locale of ['te', 'hi', 'ta', 'kn'] as const) {
        expect(rendered.get(locale) !== en, `${entry.id}/${locale}: copy did not differ from English`).toBe(true);
      }
    }
  });
});
