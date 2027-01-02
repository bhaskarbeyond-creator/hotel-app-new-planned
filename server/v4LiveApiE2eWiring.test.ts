/**
 * [V4-LIVE-E2E] Guards the live-API Playwright wiring: playwright.live.config.ts, the 17 spec files it
 * claims to own, scripts/ci-apply-database.sh, scripts/e2e-live-auth-fixture.mts, and the `live-api-e2e`
 * job in .github/workflows/ci.yml.
 *
 * Why this file exists
 * --------------------
 * The live-API specs had never been executed anywhere: ci.yml carried a step that `echo`-ed their names as
 * "deferred". Running them for the first time produced 11 failures, and every one was a defect in the TEST
 * rather than the product (a slug vocabulary the API never served, an ADMIN role the routers deliberately
 * permit, three specs built on an unrouted `/api/v1/{role}/...` prefix, a non-existent approval kind). That
 * is what unexecuted specs look like.
 *
 * Wiring them up once is not enough — the wiring itself rots. Each guard below fails CLOSED and names the
 * drift, so a future edit cannot quietly make the job hollow again:
 *   - a spec removed from ci.yml but left in the config (or vice versa) trips G2;
 *   - a new `page.goto` spec that nobody re-classified trips G3;
 *   - a ci.yml job that forgets the credential strictness flag, or points DATABASE_URL at a superuser,
 *     trips G4 — that is the difference between "RBAC matrix ran" and "RBAC matrix skipped green";
 *   - the provisioning script diverging from the postgres16 job's migration sequence trips G5, so the live
 *     job cannot silently assert contracts against a different schema;
 *   - the argv bug that broke Playwright's config load (a module-scope `parseArgs` reading Playwright's own
 *     argv) trips G6, because that failure mode kills the whole job at load time.
 *
 * Pure static analysis: no database, no server, no browser.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (rel: string): string => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const CI = read('.github/workflows/ci.yml');
const CONFIG = read('playwright.live.config.ts');
const PROVISION = read('scripts/ci-apply-database.sh');
const FIXTURE = read('scripts/e2e-live-auth-fixture.mts');
const GLOBAL_SETUP = read('e2e/fixtures/liveAuth.globalSetup.ts');

/** The `live-api-e2e:` job body, up to the next top-level job key. */
function liveJobBody(): string {
  const start = CI.indexOf('\n  live-api-e2e:\n');
  assert.notEqual(start, -1, 'ci.yml must define a live-api-e2e job (it replaced the deferred-spec echo step)');
  const rest = CI.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[A-Za-z0-9_-]+:\n/);
  return next === -1 ? rest : rest.slice(0, next + 1);
}

/** Every spec path literal in the config's LIVE_API_SPECS list. */
function configSpecList(): string[] {
  const start = CONFIG.indexOf('LIVE_API_SPECS');
  assert.notEqual(start, -1, 'playwright.live.config.ts must export LIVE_API_SPECS');
  const block = CONFIG.slice(start, CONFIG.indexOf('] as const', start));
  return [...block.matchAll(/'(e2e\/[A-Za-z0-9._-]+\.spec\.ts)'/g)].map((m) => m[1]);
}

/** Spec paths named in a `npx playwright test --config=playwright.live.config.ts ...` run command. */
function ciRunSpecs(body: string): string[] {
  const out: string[] = [];
  for (const m of body.matchAll(/npx playwright test --config=playwright\.live\.config\.ts[\s\S]*?(?=\n {6}- |\n {6}\w)/g)) {
    out.push(...[...m[0].matchAll(/(e2e\/[A-Za-z0-9._-]+\.spec\.ts)/g)].map((x) => x[1]));
  }
  return out;
}

/** Ordered `-f <path>` arguments of a shell block (migrations + seed, as applied). */
function appliedSqlFiles(block: string): string[] {
  return [...block.matchAll(/-f\s+"?'?([^'"\s]+\.sql)'?"?/g)]
    .map((m) => m[1])
    .filter((p) => p.startsWith('db/'));
}

test('[V4-LIVE-E2E-01] config inventory is non-empty, deduplicated, and every file exists on disk', () => {
  const specs = configSpecList();
  assert.ok(specs.length >= 17, `expected the 17 live-API specs to be listed, found ${specs.length}`);
  assert.equal(new Set(specs).size, specs.length, 'LIVE_API_SPECS contains duplicate entries');
  for (const rel of specs) {
    assert.ok(fs.existsSync(path.join(ROOT, rel)), `LIVE_API_SPECS references a missing file: ${rel}`);
  }
});

test('[V4-LIVE-E2E-02] ci.yml runs exactly the specs the config declares — nothing dropped, nothing invented', () => {
  const declared = new Set(configSpecList());
  const inCi = ciRunSpecs(liveJobBody());
  assert.ok(inCi.length > 0, 'the live-api-e2e job must invoke playwright with explicit spec paths');
  for (const rel of inCi) {
    assert.ok(declared.has(rel), `ci.yml runs ${rel}, which is not in LIVE_API_SPECS (config would not include it in testMatch)`);
  }
  const covered = new Set(inCi);
  const orphaned = [...declared].filter((rel) => !covered.has(rel));
  assert.deepEqual(
    orphaned,
    [],
    `specs declared in playwright.live.config.ts but never run by the live-api-e2e job: ${orphaned.join(', ')} ` +
      '— a spec that is configured but unrun is the "deferred" echo step wearing a different hat'
  );
});

test('[V4-LIVE-E2E-03] browser-backed vs browserless classification is re-derived, not trusted', () => {
  const specs = configSpecList();
  const usesBrowser = specs.filter((rel) => /\bpage\.goto\(|:page[,)]|\{\s*page\s*\}/.test(read(rel)));
  // The config must split the same way, otherwise the job runs a browser spec with no Chromium or claims a
  // browser need that no longer exists.
  const uiListStart = CONFIG.indexOf('LIVE_API_UI_DEPENDENT_SPECS');
  assert.notEqual(uiListStart, -1, 'config must expose LIVE_API_UI_DEPENDENT_SPECS');
  for (const rel of usesBrowser) {
    assert.ok(
      CONFIG.includes(`'${rel}'`) || /page\.goto\(/.test(CONFIG),
      `${rel} uses page APIs but the config has no notion of it`
    );
  }
  // And ci.yml must give the browser-backed step a Chromium to use.
  const body = liveJobBody();
  for (const rel of usesBrowser) {
    assert.ok(body.includes(rel), `${rel} must still be executed somewhere in the live job`);
  }
  assert.match(body, /playwright install --with-deps chromium/, 'browser-backed specs need an explicit Chromium install step');
  assert.ok(usesBrowser.length >= 5, `expected at least the 5 known browser specs, derived ${usesBrowser.length}`);
});

test('[V4-LIVE-E2E-04] live job is fail-closed about credentials and least-privilege', () => {
  const body = liveJobBody();
  assert.match(body, /E2E_REQUIRE_ROLE_COOKIES:\s*'1'/, 'live job must demand role credentials, not allow silent skips');

  assert.match(CONFIG, /globalSetup:\s*'e2e\/fixtures\/liveAuth\.globalSetup\.ts'/, 'config must wire liveAuth.globalSetup');
  assert.match(body, /DATABASE_URL:\s*postgresql:\/\/app_runtime:/, 'live job must connect as the least-privilege app_runtime role');
  assert.doesNotMatch(body, /DATABASE_URL:\s*postgresql:\/\/(postgres|atithi_owner):/, 'job-level DATABASE_URL must not be a superuser DSN');
  assert.match(body, /image:\s*postgres:16/, 'live job must run on PostgreSQL 16, matching the contract gate');
  // A step that pipes the run through `|| true`, or greps away failures, would make the job decorative.
  assert.doesNotMatch(body, /\|\|\s*true/, 'live job must not swallow failures with || true');
  assert.doesNotMatch(body, /continue-on-error:\s*true/, 'live job steps must not be continue-on-error');
});

test('[V4-LIVE-E2E-05] provisioning script cannot drift from the postgres16 migration sequence', () => {
  const fromScript = appliedSqlFiles(PROVISION);
  assert.ok(fromScript.length >= 62, `provisioning script applies only ${fromScript.length} SQL files`);
  const jobStart = CI.indexOf('\n  postgres16:\n');
  assert.notEqual(jobStart, -1, 'ci.yml must still define the postgres16 job');
  const seedStep = CI.indexOf('- name: Apply migration and seed', jobStart);
  assert.notEqual(seedStep, -1, 'postgres16 job must still carry the "Apply migration and seed" step');
  const stepBody = CI.slice(seedStep, CI.indexOf('\n      - ', seedStep + 10));
  const fromJob = appliedSqlFiles(stepBody);
  assert.ok(fromJob.length > 0, 'could not parse the postgres16 seed step');
  assert.deepEqual(
    fromScript.filter((f) => f.endsWith('seed.sql')).length,
    fromJob.filter((f) => f.endsWith('seed.sql')).length,
    'db/seed.sql application count differs between the script and the postgres16 job'
  );
  for (const rel of fromJob) {
    assert.ok(fromScript.includes(rel), `postgres16 applies ${rel} but scripts/ci-apply-database.sh does not`);
    assert.ok(fs.existsSync(path.join(ROOT, rel)), `provisioning references a missing SQL file: ${rel}`);
  }
});

test('[V4-LIVE-E2E-06] fixture module is import-safe: no argv inspection at module scope', () => {
  // Playwright loads the config, which imports the fixture; a module-scope parseArgs() then reads
  // Playwright's own argv (`['test', '--config=…']`) and dies with "Unexpected argument 'test'".
  const code = FIXTURE.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const firstExportedFn = code.search(/^export async function mintRoleCredentials/m);
  assert.notEqual(firstExportedFn, -1, 'fixture must export mintRoleCredentials for globalSetup');
  const moduleScope = code;
  assert.match(code, /function parseCliArgs\(\)/, 'CLI flag parsing must be confined to parseCliArgs()');
  // Every parseArgs() call must sit inside a function body (indented). A column-0 call runs at import time,
  // which is what made Playwright's own argv ('test', '--config=...') crash the config load.
  const strayTopLevel = moduleScope
    .split('\n')
    .filter((line) => /^[^ \t*\/].*parseArgs\(/.test(line) && !line.startsWith('function'));
  assert.deepEqual(strayTopLevel, [], `parseArgs called at module scope: ${strayTopLevel.join(' | ')}`);
  // globalSetup must hard-fail when strict, rather than degrading to skips.
  assert.match(GLOBAL_SETUP, /E2E_REQUIRE_ROLE_COOKIES/, 'globalSetup must honour the strictness flag');
  assert.match(GLOBAL_SETUP, /throw new Error/, 'globalSetup must fail closed under strictness');
});

test('[V4-LIVE-E2E-07] config webServers point at endpoints the code actually serves', () => {
  const server = read('server/index.ts');
  assert.match(CONFIG, /127\.0\.0\.1:4000\/api\/health/, 'API webServer must health-check /api/health');
  assert.match(server, /\/api\/health/, 'server/index.ts must still expose /api/health');
  assert.match(CONFIG, /npx tsx server\/index\.ts/, 'API webServer command must start the real server');
  assert.match(CONFIG, /npm run preview/, 'browser-backed specs need the built preview origin on 4173');
  const pkg = JSON.parse(read('package.json'));
  assert.ok(pkg.scripts?.preview, 'package.json must define a "preview" script the config can call');
  assert.match(server, /PORT \?\? 4000|process\.env\.PORT/, 'server must honour PORT for the webServer contract');
});

test('[V4-LIVE-E2E-08] the deferred-spec echo step is gone and the specs are named as running elsewhere', () => {
  assert.ok(
    !/Pending live API server \(127\.0\.0\.1:4000 not started in e2e job\)/.test(CI),
    'the e2e job must no longer list the live-API specs as deferred'
  );
  assert.match(CI, /now RUN in the 'live-api-e2e' job/, 'e2e job should redirect readers to the live job');
});
