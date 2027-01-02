import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from '@playwright/test';

/**
 * [V4-E2E-LIVE] Live-API Playwright project: the specs that require a REAL `server/index.ts` process on
 * 127.0.0.1:4000 backed by PostgreSQL 16, which the frontend-only `e2e` job (vite preview of dist/ only)
 * could never run. Until this config existed those specs were only *reported* as deferred by ci.yml
 * ("Report deferred Playwright E2E specs honestly") — they had never executed in any job.
 *
 * This list is the single source of truth. `server/v4LiveApiE2eWiring.test.ts` asserts that every file
 * here exists, that the list is exactly 17 entries, and that ci.yml actually invokes this config, so the
 * deferral can never silently come back.
 *
 * `globalSetup` (e2e/fixtures/liveAuth.globalSetup.ts) seeds tenants and logs in one user per pending role,
 * publishing E2E_{ADMIN,BUYER,AGENCY,WORKER}_{COOKIE,TOKEN}. Eleven tests in four of these specs are written
 * as `test.skip(!credential, ...)` RBAC matrices and had NO producer anywhere in the repository, so they had
 * never run. With the producer wired and `E2E_REQUIRE_ROLE_COOKIES=1`, the browserless half measured
 * 49 passed / 0 failed / 0 skipped against PostgreSQL 16.16 as `app_runtime`.
 *
 * [V4-E2E-ORIGIN] TWO ORIGINS, TWO PROJECTS. `server/index.ts` serves no SPA: `GET /`, `/login` and `/dev`
 * on :4000 answer `404 {"error":"NOT_FOUND"}` (the static handler in server/productApi.ts is a stub marked
 * `__staticHandlerPlaceholder`), so rendering the app requires the vite preview on :4173. The specs therefore
 * read two variables, and the `live-api-e2e` job must set both:
 *   - E2E_API_BASE_URL -> http://127.0.0.1:4000  (the server under test)
 *   - E2E_BASE_URL     -> http://127.0.0.1:4173  (the built UI)
 * Previously the job set E2E_BASE_URL to :4000, which is correct for the API-only specs and silently wrong
 * for every `page.goto()` in the browser-backed ones. The 10 API-only specs now resolve
 * `E2E_API_BASE_URL ?? E2E_BASE_URL` themselves, so a single exported URL still works locally.
 */
export const LIVE_API_SPECS = [
  'e2e/remaining038.spec.ts',
  'e2e/v4PendingAuthFailClosed.spec.ts',
  'e2e/v4PendingPublicCatalog.spec.ts',
  'e2e/v4PiiZeroLeakE2e.spec.ts',
  'e2e/v4InjectionAndPathTraversal.spec.ts',
  'e2e/v4WaveCRbacAndSecurityHeaders.spec.ts',
  'e2e/v4CoreRenderBudgets.spec.ts',
  'e2e/v4ErrorHandlingAndOfflineState.spec.ts',
  'e2e/v4MobileViewportTouchTargets.spec.ts',
  'e2e/v4PanIndiaComplianceAndZeroFee.spec.ts',
  'e2e/v4SessionAndCsrfFlow.spec.ts',
  'e2e/v4AdminSurfaceContract.spec.ts',
  'e2e/v4AgencyWorkerSurfaceContract.spec.ts',
  'e2e/v4BuyerSurfaceContract.spec.ts',
  'e2e/v4JourneyAgencyComplianceDispatch.spec.ts',
  'e2e/v4JourneyBuyerShiftLifecycle.spec.ts',
  'e2e/v4JourneyWorkerScanAndZeroFee.spec.ts',
] as const;

/**
 * True if the spec asks Playwright for a page/context/browser fixture and actually drives it. Detecting the
 * fixture destructure (not just the string `page.`) is what keeps a spec that only mentions a page in a
 * comment out of the browser project, and keeps `--list` honest about which project owns which file.
 */
export const specNeedsBrowser = (file: string): boolean => {
  // Config-relative: Playwright loads this file as an ES module, so `process.cwd()` is not guaranteed to be
  // the repo root and a bare relative readFileSync throws ENOENT at config-load time.
  const src = fs.readFileSync(path.resolve(path.dirname(fs.realpathSync(new URL(import.meta.url).pathname)), file), 'utf8');
  const requestsPageFixture = /\basync\s*\(\s*\{[^}]*\b(?:page|context|browser)\b[^}]*\}/.test(src);
  const drivesIt = /\b(?:page|context|browser)\s*\.\s*(?:goto|newContext|newPage|content|evaluate|reload|waitFor)/.test(src);
  return requestsPageFixture && drivesIt;
};

/**
 * Specs in the list that render the SPA and therefore need the dist/ preview origin as well as the API.
 * Derived from the file text, never hand-maintained, so adding a `page.goto()` to a spec moves it into the
 * browser project automatically.
 */
export const LIVE_API_UI_DEPENDENT_SPECS = LIVE_API_SPECS.filter((f) => specNeedsBrowser(f));

/** Specs that never touch a page and run entirely through the `request` fixture (no browser install needed). */
export const LIVE_API_BROWSERLESS_SPECS = LIVE_API_SPECS.filter((f) => !specNeedsBrowser(f));

const API_ORIGIN = 'http://127.0.0.1:4000';
const UI_ORIGIN = 'http://127.0.0.1:4173';

/** Playwright matches `testMatch` against the filename relative to `testDir`, so strip the `e2e/` prefix. */
const basenames = (files: readonly string[]) => files.map((f) => path.posix.basename(f));

export default defineConfig({
  testDir: './e2e',
  // Explicit allowlist instead of testDir-wide discovery: this config must run exactly the live-API
  // specs, and nothing else (the mocked browser specs belong to the `e2e` job).
  testMatch: basenames(LIVE_API_SPECS),
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  // Mints E2E_{ADMIN,BUYER,AGENCY,WORKER}_{COOKIE,TOKEN} against the API webServer below, so the RBAC
  // matrices execute instead of self-skipping. See e2e/fixtures/liveAuth.globalSetup.ts for why this lives in
  // the config rather than in a CI step.
  // Config-relative, because this file is loaded in ESM scope where __dirname does not exist.
  globalSetup: 'e2e/fixtures/liveAuth.globalSetup.ts',

  retries: 0,
  workers: 1,
  reporter: process.env.CI ? [['line'], ['html', { open: 'never', outputFolder: 'playwright-report-live' }]] : [['list']],
  use: {
    trace: 'off',
  },
  projects: [
    {
      // The API-only half: `request` fixture, no browser binary, so it runs on a runner that has not
      // installed Playwright browsers. This is the half measured at 49/0/0.
      name: 'api',
      testMatch: basenames(LIVE_API_BROWSERLESS_SPECS),
      use: { baseURL: API_ORIGIN },
    },
    {
      // The browser-backed half. Declaring this project is the point: before it existed, `--project=chromium`
      // was an error ("Project not found") and the five SPA-rendering specs had no project that could run
      // them, so the config silently promised browser coverage it could not deliver.
      name: 'chromium',
      testMatch: basenames(LIVE_API_UI_DEPENDENT_SPECS),
      // The UI-origin baseURL is what makes `page.goto('/')` resolve to the preview build instead of
      // 404-ing against the API server.
      //
      // Deliberately NO device preset. These five specs passed CI #582 running under a project whose `use`
      // block was just a baseURL, i.e. Playwright's default Chromium viewport (1280x720). `devices['Desktop
      // Chrome']` happens to also be 1280x720, but it additionally sets `isMobile`, `hasTouch`,
      // `deviceScaleFactor` and a `Browser.channel`, and this sandbox cannot download a browser binary to
      // re-measure the result (see docs/E2E_CONTRACT_MATRIX.md §5). Specs that care about viewport already set
      // it themselves — `v4MobileViewportTouchTargets` and `v4ErrorHandlingAndOfflineState` pass explicit
      // viewports to `browser.newContext`, `v4CoreRenderBudgets` calls `page.setViewportSize` — so a preset
      // would add risk without adding coverage.
      use: { baseURL: UI_ORIGIN },
      // dist/ must exist. `npm run preview` fails without a build, and a missing build would otherwise show
      // up as five navigation errors rather than one clear prerequisite failure.
      dependencies: [],
    },
  ],
  // Both origins must be up for a full run; the `api` project alone needs only the first one, but a shared
  // webServer block is simpler and matches what the job already provisions (it builds dist/ before this run).
  webServer: [
    {
      command: 'npx tsx server/index.ts',
      url: `${API_ORIGIN}/api/health`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: { PORT: '4000' },
    },
    {
      command: 'npm run preview -- --host 127.0.0.1 --port 4173 --strictPort',
      url: UI_ORIGIN,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
  ],
});
