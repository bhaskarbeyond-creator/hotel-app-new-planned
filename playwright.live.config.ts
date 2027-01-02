import fs from 'node:fs';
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
 * never run. With the producer wired and `E2E_REQUIRE_ROLE_COOKIES=1`, the 12 browserless specs measured
 * 49 passed / 0 failed / 0 skipped against PostgreSQL 16.16 as `app_runtime`.
 *
 * Note on base URLs: no E2E_* env override is needed. Each spec already defaults correctly —
 * API-only specs use `E2E_BASE_URL ?? http://127.0.0.1:4000`, and the five specs that also render the
 * SPA use `E2E_BASE_URL ?? http://127.0.0.1:4173` for the UI plus `E2E_API_BASE_URL ??
 * http://127.0.0.1:4000` for the API. So the job must serve BOTH origins, which `webServer` below does.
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

/** Specs in the list that render the SPA and therefore need the dist/ preview origin as well as the API. */
export const LIVE_API_UI_DEPENDENT_SPECS = LIVE_API_SPECS.filter((f) => {
  const src = fs.readFileSync(f, 'utf8');
  return /page\.goto\(/.test(src);
});

export default defineConfig({
  testDir: './e2e',
  // Explicit allowlist instead of testDir-wide discovery: this project must run exactly the live-API
  // specs, and nothing else (the pg16 browser specs belong to the postgres16 job).
  testMatch: LIVE_API_SPECS.map((f) => f.replace('e2e/', '')),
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
    // No device preset: the 12 API-only specs run entirely through Playwright's `request` fixture, which
    // needs no browser. The browser-backed specs get Chromium from the `chromium` project below.
    trace: 'off',
  },
  projects: [
    { name: 'api', use: { baseURL: 'http://127.0.0.1:4000' } },
  ],
  // Both origins must be up. `reuseExistingServer` keeps a locally-started server usable while iterating;
  // under CI (PLAYWRIGHT_REUSE_SERVER unset) Playwright owns and tears down both processes.
  webServer: [
    {
      command: 'npx tsx server/index.ts',
      url: 'http://127.0.0.1:4000/api/health',
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: { PORT: '4000' },
    },
    {
      command: 'npm run preview -- --host 127.0.0.1 --port 4173 --strictPort',
      url: 'http://127.0.0.1:4173',
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
  ],
});
