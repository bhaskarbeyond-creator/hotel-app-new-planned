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

/**
 * Drop comments before scanning source text.
 *
 * This is not cosmetic: a guard that forbids `devices[...]` in the chromium project failed because the comment
 * explaining WHY the preset is absent contained the very string. Any "this must not come back" check has to be
 * blind to the prose that documents it, or the documentation becomes a test failure.
 */
const stripComments = (src: string): string =>
  src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const read = (rel: string): string => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const CI = read('.github/workflows/ci.yml');

/**
 * ci.yml with YAML comments and `echo` statements removed, for coverage arithmetic.
 *
 * A spec named in a comment or printed by an echo is not a spec any job RUNS. Turn 5's gap existed precisely
 * because the workflow's prose claimed pg16 coverage the invocation did not deliver, so coverage must never be
 * derived from prose — including the honest-report echoes and my own explanatory comments.
 */
const CI_EXECUTABLE = CI.split('\n')
  .filter((line) => !/^\s*#/.test(line) && !/\becho\b/.test(line))
  .join('\n');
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
  // The URL is built from the API_ORIGIN constant (introduced so the same origin can be reused for the
  // `api` project's baseURL), so the guard resolves the constant instead of grepping for one literal:
  // a stale literal check would fail on a correct refactor, and a lenient one would pass on a wrong port.
  const apiOrigin = /const API_ORIGIN = '([^']+)'/.exec(CONFIG)?.[1];
  assert.equal(apiOrigin, 'http://127.0.0.1:4000', 'API_ORIGIN must be the port server/index.ts listens on');
  assert.ok(
    CONFIG.includes('url: `${API_ORIGIN}/api/health`') || CONFIG.includes(`url: '${apiOrigin}/api/health'`),
    'API webServer must health-check <API_ORIGIN>/api/health'
  );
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

/**
 * [V4-E2E-ORIGIN] The config promised a `chromium` project that did not exist: ci.yml had a step named
 * "browser-backed, needs dist/ preview on 4173", but the config declared a single project called `api`, so
 * `--project=chromium` would have been a hard "Project not found" error and the five SPA specs were being
 * collected into a project with no device preset and no UI baseURL. This guard pins the two-project split.
 */
test('[V4-LIVE-E2E-09] config declares a real api + chromium split, not just prose about browsers', () => {
  const names = [...CONFIG.matchAll(/^\s{6}name: '([a-z]+)',/gm)].map((m) => m[1]);
  assert.deepEqual(names.sort(), ['api', 'chromium'], `expected exactly the api and chromium projects, got ${names.join(',')}`);

  // Each project must own its files through testMatch derived from the exported lists, so classification
  // cannot drift from what the projects actually run.
  for (const list of ['LIVE_API_BROWSERLESS_SPECS', 'LIVE_API_UI_DEPENDENT_SPECS']) {
    assert.ok(CONFIG.includes(`export const ${list}`), `config must export ${list}`);
    assert.ok(
      new RegExp(`testMatch:\\s*basenames\\(${list}\\)`).test(CONFIG),
      `a project must set testMatch from ${list}; otherwise the file is collected by the wrong project`
    );
  }

  // The chromium project is the one that must carry the UI origin; a browser project pointing at :4000
  // reproduces the exact bug this guard exists to prevent (server/index.ts serves no SPA).
  const chromiumBlock = stripComments(CONFIG.slice(CONFIG.indexOf("name: 'chromium'")));
  assert.match(chromiumBlock, /baseURL:\s*UI_ORIGIN/, 'chromium project must navigate the preview origin');
  assert.match(CONFIG, /const UI_ORIGIN = 'http:\/\/127\.0\.0\.1:4173'/, 'UI origin must be the vite preview port');
  assert.match(CONFIG, /const API_ORIGIN = 'http:\/\/127\.0\.0\.1:4000'/, 'API origin must be the live server port');
  // No device preset, on purpose, and pinned so nobody adds one casually: these five specs are green in CI
  // #582 under a project whose only `use` value was a baseURL, i.e. Playwright's default Chromium viewport.
  // `devices['Desktop Chrome']` sets isMobile/hasTouch/deviceScaleFactor/channel too, and this sandbox cannot
  // download a Chromium binary to re-measure the effect (cdn.playwright.dev is outside the allowed egress), so
  // an unverifiable behavioural change to a green half is not acceptable. Specs that need a viewport set one
  // themselves (`browser.newContext({ viewport })`, `page.setViewportSize`).
  assert.ok(
    !/devices\[/.test(chromiumBlock),
    'chromium project must stay on Playwright default browser options (only its baseURL is pinned) until a ' +
      'runner with Chromium can re-measure the browser-backed half'
  );
  assert.ok(
    !/\bdevices\b/.test(stripComments(CONFIG.split('projects:')[0])),
    'the unused `devices` import must be removed, not left as a hint that a preset is coming'
  );

  // Classification must be derived from the spec text, never a hand-maintained list.
  assert.match(CONFIG, /LIVE_API_SPECS\.filter\(\(f\) => specNeedsBrowser\(f\)\)/, 'UI list must be derived');
  assert.match(CONFIG, /LIVE_API_SPECS\.filter\(\(f\) => !specNeedsBrowser\(f\)\)/, 'browserless list must be derived');
});

/**
 * ci.yml used to set E2E_BASE_URL AND E2E_API_BASE_URL both to http://127.0.0.1:4000. That is self-
 * contradictory: the same variable name is the SPA origin in five specs and the API origin in ten. Measured
 * consequence of the fix: the API-only suite still reports 49 passed / 0 failed / 0 skipped with
 * E2E_BASE_URL=:4173, and v4PendingAuthFailClosed went from 4 passing to 4 failing before its resolver was
 * reordered — proof that the two variables genuinely resolve to different servers.
 */
test('[V4-LIVE-E2E-10] live job gives the UI and API origins distinct values', () => {
  const body = liveJobBody();
  const ui = /E2E_BASE_URL:\s*(\S+)/.exec(body);
  const api = /E2E_API_BASE_URL:\s*(\S+)/.exec(body);
  assert.ok(ui, 'live job must set E2E_BASE_URL (UI/preview origin)');
  assert.ok(api, 'live job must set E2E_API_BASE_URL (server under test)');
  assert.notEqual(ui[1], api[1], `E2E_BASE_URL and E2E_API_BASE_URL cannot be the same origin (got ${ui[1]})`);
  assert.equal(ui[1], 'http://127.0.0.1:4173', 'E2E_BASE_URL must be the dist/ preview origin');
  assert.equal(api[1], 'http://127.0.0.1:4000', 'E2E_API_BASE_URL must be the live API origin');
  // And the job must actually serve both.
  assert.match(CONFIG, /url: `\$\{API_ORIGIN\}\/api\/health`|url: 'http:\/\/127\.0\.0\.1:4000\/api\/health'/, 'webServer must health-check the API');
  assert.match(CONFIG, /url: UI_ORIGIN|url: 'http:\/\/127\.0\.0\.1:4173'/, 'webServer must start the preview origin');
  // Both ci.yml steps must pin the project they mean to run.
  const browserlessStep = /--project=api --reporter=line/.test(body);
  const browserStep = /--project=chromium --reporter=line/.test(body);
  assert.ok(browserlessStep, 'browserless step must select --project=api');
  assert.ok(browserStep, 'browser-backed step must select --project=chromium');

  // The browser-backed step also carries step-level E2E_* values (kept from the CI #582 green run). They must
  // agree with the job-level pair: two mechanisms setting the same variable to different origins is precisely
  // the defect this file guards, and a step-level override would silently win over any future job-level fix.
  const stepEnv = /env:\n\s+E2E_BASE_URL:\s*(\S+)\n\s+E2E_API_BASE_URL:\s*(\S+)/.exec(body);
  assert.ok(stepEnv, 'the browser-backed step is expected to keep its step-level origin pins');
  assert.equal(stepEnv[1], ui[1], 'step-level E2E_BASE_URL must match the job-level UI origin');
  assert.equal(stepEnv[2], api[1], 'step-level E2E_API_BASE_URL must match the job-level API origin');
});

/**
 * The bug this catches is not hypothetical: `resolveTargetBaseUrl` in v4PendingAuthFailClosed.spec.ts ranked
 * `E2E_BASE_URL` first while that variable named the UI origin, so all 22 unauthenticated probes hit the
 * static preview and got 404 — a fail-CLOSED auth assertion satisfied by a route that does not exist. A
 * 404 is not a 401, but `.toBe(401)` was not what was asserting authorization here anyway; the point is that
 * an API-only spec must never let the UI origin decide where its API calls go.
 */
test('[V4-LIVE-E2E-11] no browserless live spec ranks the UI origin above the API origin', () => {
  const browserless = configSpecList().filter((rel) => !/\bpage\.(goto|content|evaluate|reload|waitFor)/.test(read(rel)));
  assert.ok(browserless.length >= 12, `expected >= 12 browserless specs, derived ${browserless.length}`);
  const offenders: string[] = [];
  for (const rel of browserless) {
    const src = read(rel);
    const first = src.search(/process\.env\.E2E_(?:API_)?BASE_URL/);
    if (first === -1) continue; // uses only the project baseURL fixture
    const window = src.slice(first, first + 400);
    const uiIdx = window.indexOf('E2E_BASE_URL');
    const apiIdx = window.indexOf('E2E_API_BASE_URL');
    if (uiIdx === -1) continue; // reads E2E_API_BASE_URL/baseURL only: correct
    if (apiIdx === -1 || apiIdx > uiIdx) offenders.push(rel);
  }
  assert.deepEqual(offenders, [], `these API-only specs would send /api probes to the SPA origin: ${offenders.join(', ')}`);
});

/**
 * "Deferred" in a CI echo is how these two files stayed uncovered for an entire release cycle. The recorded
 * blockers were both stale: `src/i18n/ta.ts` and `src/i18n/kn.ts` exist with exactly 371 leaf keys each and
 * zero missing/extra against `en.ts`, and `SUPPORTED_LANGUAGES` publishes both codes. A spec that no job
 * invokes has zero coverage regardless of what the echo says, so both now run.
 */
test('[V4-LIVE-E2E-12] the formerly deferred browser specs are actually invoked', () => {
  const jobStart = CI.indexOf('\n  e2e:\n');
  assert.notEqual(jobStart, -1, 'ci.yml must define the e2e job');
  const rest = CI.slice(jobStart + 1);
  const next = rest.slice(1).search(/\n {2}[A-Za-z0-9_-]+:\n/);
  const e2eBody = next === -1 ? rest : rest.slice(0, next + 1);
  for (const rel of ['e2e/v4FiveLocaleParity.spec.ts', 'e2e/v4-market-ready-19cat.spec.ts']) {
    assert.ok(e2eBody.includes(rel), `${rel} must be invoked by a playwright run step in the e2e job`);
    assert.ok(!/Pending.*19cat|Pending ta\/kn/.test(e2eBody), `${rel} must not also be reported as pending`);
  }
  // These specs navigate /dev and /, which only exist on the built/served SPA, so the step must run in dev
  // server mode like the other /dev steps.
  assert.match(e2eBody, /PW_SERVER_MODE: dev/, 'the /dev workbench specs need dev server mode');
});

/**
 * [V4-E2E-DECL-INVENTORY] Written while reconciling the merge, because ci.yml was asserting something untrue.
 *
 * The `e2e` job ends with a step that reports which specs it does not run. It claimed
 * "PG16 (*.pg16.spec.ts): run in postgres16 job (gm25, verify-core15, waveC, waveCE2e)" — but only
 * `waveC.pg16.spec.ts` and `waveCE2e.pg16.spec.ts` are ever invoked. `gm25.pg16.spec.ts` is matched by
 * `playwright.gm25.config.ts`'s testMatch yet that step passes two explicit file args, which filters the
 * collection down to those two; and `playwright.core15.config.ts` (whose testMatch is
 * `verify-core15\.pg16\.spec\.ts`) is referenced nowhere in the workflow. So the honest uncovered set is those
 * two specs, and a prose echo that says otherwise is worse than silence: it makes the gap look closed.
 *
 * This guard therefore pins the *verified* inventory rather than a narrative: every v4 contract spec plus
 * `remaining038` must be executed by some step, the uncovered set must equal exactly the two named pg16
 * browser specs, and a new unexecuted spec fails the run. It cannot be satisfied by editing a comment.
 */
test('[V4-LIVE-E2E-13] spec inventory is computed from ci.yml, and NO spec on disk is left unexecuted', () => {
  const onDisk = fs
    .readdirSync(path.join(ROOT, 'e2e'))
    .filter((f) => f.endsWith('.spec.ts'))
    .map((f) => `e2e/${f}`)
    .sort();
  // Batch 1-3 added their mount specs, then Batches 4-10 added theirs, so the whole-repo inventory is 42 files
  // and every one of them must have an executor. Pinning the count is the point: a new spec that nobody runs would otherwise
  // only show up as a missing entry in the uncovered list, and a deleted spec would vanish silently.
  assert.equal(onDisk.length, 42, `expected the full 42-spec e2e inventory, found ${onDisk.length}`);

  // Files named literally by some RUN step: comments and echo text are excluded by CI_EXECUTABLE.
  const literal = new Set([...CI_EXECUTABLE.matchAll(/(e2e\/[A-Za-z0-9._-]+\.spec\.ts)/g)].map((m) => m[1]));

  // A `--config=C` invocation with NO file args runs C's whole testMatch; with file args it runs only those.
  // That distinction is the entire bug above, so it is modelled rather than assumed.
  for (const m of CI_EXECUTABLE.matchAll(/--config=(playwright\.[a-z0-9]+\.config\.ts)([^\n]*)/g)) {
    const cfgRel = m[1];
    const tail = m[2];
    if (/(e2e\/[A-Za-z0-9._-]+\.spec\.ts)/.test(tail)) continue;
    if (!fs.existsSync(path.join(ROOT, cfgRel))) {
      assert.fail(`${cfgRel} is referenced by ci.yml but does not exist`);
    }
    const cfg = read(cfgRel);
    const matcher = /testMatch:\s*(\/[^\n]+\/|[^\n]+)/.exec(cfg);
    assert.ok(matcher, `${cfgRel} has no testMatch to evaluate`);
    for (const rel of onDisk) {
      const base = rel.replace('e2e/', '');
      const asRegex = /^\/(.*)\/[a-z]*$/.exec(matcher[1].trim());
      const hits = asRegex ? new RegExp(asRegex[1]).test(base) : false;
      if (hits) literal.add(rel);
    }
  }

  const uncovered = onDisk.filter((rel) => !literal.has(rel));
  assert.deepEqual(
    uncovered,
    [],
    `every e2e/*.spec.ts on disk must be invoked by some job (a spec nobody runs has zero coverage, ` +
      `whatever an echo says): ${uncovered.join(', ')}`
  );
  assert.ok(onDisk.includes('e2e/gm25.pg16.spec.ts'), 'gm25.pg16.spec.ts must exist to be covered');
  assert.ok(onDisk.includes('e2e/verify-core15.pg16.spec.ts'), 'verify-core15.pg16.spec.ts must exist to be covered');

  // Mechanism guard: the original silent gap was file args overriding a config's testMatch. If either pg16
  // config is ever invoked with explicit file args again, gm25.pg16 / verify-core15 can drop out of the run
  // while the workflow still reads as if it executed — so reject that invocation form outright.
  for (const cfgRel of ['playwright.gm25.config.ts', 'playwright.core15.config.ts']) {
    for (const m of CI.matchAll(new RegExp('--config=' + cfgRel + '([^\\n]*)', 'g'))) {
      assert.equal(
        /(e2e\/[A-Za-z0-9._-]+\.spec\.ts)/.test(m[1]),
        false,
        `${cfgRel} must be run with no file args so its testMatch decides the spec set`,
      );
    }
  }

  // The 19 specs this mission targets must ALL run: 17 live-API + the two formerly-deferred browser specs.
  const required = [...configSpecList(), 'e2e/v4FiveLocaleParity.spec.ts', 'e2e/v4-market-ready-19cat.spec.ts'];
  for (const rel of required) {
    assert.ok(literal.has(rel), `${rel} must be invoked by a ci.yml step (0 deferred target)`);
  }
  assert.equal(required.length, 19, 'the live+browser target inventory is 19 specs');

  // And the workflow's own reporting must match this computed reality: no blanket claim, and no stale
  // "known gap" text now that both configs run in the postgres16 job.
  assert.ok(
    !/echo "PG16 \(\*\.pg16\.spec\.ts\): run in postgres16 job/.test(CI),
    'ci.yml must not claim pg16 browser coverage in a way that is not computed from the invocations'
  );
  assert.ok(!/PG16 KNOWN GAP/.test(CI), 'the 2-spec gap is closed; the workflow must not keep advertising it');
  assert.match(CI_EXECUTABLE, /npx playwright test --config=playwright\.gm25\.config\.ts\n/, 'gm25 config must run file-arg-free');
  assert.match(CI_EXECUTABLE, /npx playwright test --config=playwright\.core15\.config\.ts\n/, 'core15 config must run');

  // Batch 1's mount spec must run against the BUILT dist/ preview: the claim it makes is that each promoted
  // destination's lazy CHUNK resolves, which the /dev workbench cannot demonstrate (no code-splitting there).
  assert.match(
    CI_EXECUTABLE,
    /npx playwright test e2e\/v4Batch1WiredMount\.spec\.ts\n/,
    'e2e/v4Batch1WiredMount.spec.ts must be invoked against built dist/, not merely mentioned',
  );
  assert.match(
    CI_EXECUTABLE,
    /npx playwright test e2e\/v4Batch2WiredMount\.spec\.ts\n/,
    'e2e/v4Batch2WiredMount.spec.ts must be invoked against built dist/, not merely mentioned',
  );
  assert.match(
    CI_EXECUTABLE,
    /npx playwright test e2e\/v4Batch3WiredMount\.spec\.ts\n/,
    'e2e/v4Batch3WiredMount.spec.ts must be invoked against built dist/, not merely mentioned',
  );
  assert.match(
    CI_EXECUTABLE,
    /npx playwright test e2e\/v4Batch4WiredMount\.spec\.ts\n/,
    'e2e/v4Batch4WiredMount.spec.ts must be invoked against built dist/, not merely mentioned',
  );
  assert.match(
    CI_EXECUTABLE,
    /npx playwright test e2e\/v4Batch5WiredMount\.spec\.ts\n/,
    'e2e/v4Batch5WiredMount.spec.ts must be invoked against built dist/, not merely mentioned',
  );
  assert.match(
    CI_EXECUTABLE,
    /npx playwright test e2e\/v4Batch6WiredMount\.spec\.ts\n/,
    'e2e/v4Batch6WiredMount.spec.ts must be invoked against built dist/, not merely mentioned',
  );
  assert.match(
    CI_EXECUTABLE,
    /npx playwright test e2e\/v4Batch7WiredMount\.spec\.ts\n/,
    'e2e/v4Batch7WiredMount.spec.ts must be invoked against built dist/, not merely mentioned',
  );

  // Which step a spec belongs to has to be read from the whole step, not from the line after `PW_SERVER_MODE:`,
  // because a folded `run: >-` scalar puts each spec name on its own line. A single-line regex silently misses
  // those, which is how a spec could be "proven dist-only" while actually running in /dev.
  const stepBlocks = CI_EXECUTABLE.split(/\n(?=\s{6}- name: )/);
  const devSteps = stepBlocks.filter((block) => /PW_SERVER_MODE:\s*dev/.test(block));
  assert.equal(
    devSteps.length,
    3,
    `the workflow must hold exactly the three known /dev-workbench steps (smoke+stress+mobile+a11y, mobile ` +
      `viewport, 5-locale+19cat), found ${devSteps.length}: ${devSteps.map((b) => (b.match(/- name: (.*)/) ?? ['', '?'])[1]).join(' | ')}`,
  );
  for (const block of devSteps) {
    for (const mountSpec of ['v4Batch1WiredMount', 'v4Batch2WiredMount', 'v4Batch3WiredMount', 'v4Batch4WiredMount', 'v4Batch5WiredMount', 'v4Batch6WiredMount', 'v4Batch7WiredMount']) {
      assert.equal(
        block.includes(`${mountSpec}.spec.ts`),
        false,
        `the ${mountSpec} mount spec must not be moved into a /dev-workbench step`,
      );
    }
  }
  assert.equal(
    stepBlocks.filter(
      (b) => /- name: Run Batch \d+ shell mount click-through/.test(b) && !/npx playwright test e2e\/v4Batch\d+WiredMount\.spec\.ts/.test(b),
    ).length,
    0,
    'each Batch mount step must actually invoke its spec',
  );
  assert.equal(
    stepBlocks.filter((b) => /- name: Run Batch \d+ shell mount click-through/.test(b)).length,
    10,
    'all ten Batch mount steps must exist (32 + 14 + 35 + 6 + 11 + 6 + 5 + 9 + 3 + 1 = 122 promoted destinations need executors)',
  );
});

test('[V4-LIVE-E2E-14] every ci.yml step item is structurally valid and carries run: or uses:', () => {
  // WHY THIS EXISTS. Turn 11 annotated the Batch mount steps by inserting `- if: ${{ !cancelled() }}` on its own
  // line before `- name: ...`. In YAML that is a SEPARATE sequence item - a step containing only `if:` - which is
  // invalid, and GitHub then rejects the whole workflow: runs 53275649304 / 53275701704 on audit/v4-isolated-slices
  // completed with **0 jobs** and 0s duration. Nothing in the existing gate caught it, because `stepBlocks` splits
  // on `- name:` and so absorbed the orphan into the preceding block. This parses sequence items directly and
  // fails on the shape, so the workflow can never be silently unrunnable again.
  const lines = CI.split('\n');
  const items: Array<{ start: number; body: string }> = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (/^      - /.test(lines[i])) {
      const body: string[] = [lines[i]];
      for (let j = i + 1; j < lines.length && !/^      (- |$)/.test(lines[j]); j += 1) body.push(lines[j]);
      items.push({ start: i + 1, body: body.join('\n') });
    }
  }
  assert.ok(items.length > 40, `expected to find the job steps in ci.yml, found ${items.length} items`);
  const invalid = items.filter((item) => !/\n\s{8}(run|uses):|^      - (uses|run):/.test(item.body));
  assert.deepEqual(
    invalid.map((item) => `line ${item.start}: ${item.body.split('\n')[0].trim()}`),
    [],
    'each step item must contain run: or uses: at step level; a key on its own `- ` line becomes a separate, invalid step'
  );
  // The !cancelled() annotations must exist, and must live INSIDE their step.
  const annotated = items.filter((item) => /^        if: \$\{\{ !cancelled\(\) \}\}$/m.test(item.body));
  assert.equal(annotated.length, 10, 'all ten Batch mount steps must carry if: !cancelled() inside the step');

  // Duplicate mapping keys are the OTHER way this file can be rejected: merging two branches that each added an
  // `if:` (one before `run:`, one after) yields `- name:/if:/run:/if:`, which GitHub's parser refuses even though
  // it is still valid-looking YAML to a line-based checker.
  const duplicated: string[] = [];
  for (const item of items) {
    const keys = item.body
      .split('\n')
      .slice(1)
      .map((line) => /^\s{8}([A-Za-z][A-Za-z0-9_-]*):/.exec(line)?.[1])
      .filter((k): k is string => Boolean(k));
    const seen = new Set<string>();
    for (const key of keys) {
      if (seen.has(key)) duplicated.push(`${item.body.split('\n')[0].trim().slice(0, 60)} :: ${key}`);
      seen.add(key);
    }
  }
  assert.deepEqual(duplicated, [], 'a step item must not repeat a mapping key (duplicate if:/run: breaks the parser)');
});

/**
 * [V4-LIVE-E2E-15] Every Batch mount spec must install a session the SHELL can actually validate.
 *
 * CI #610/#611 evidence: `Run Batch 1 shell mount click-through` was 100% green while Batch 2, 3, 4 and 5 all died
 * with `desktop sidebar nav must be visible above 1024px` / `mobile dock must be visible below 1024px`
 * (`element(s) not found`). No rail exists without a session: `ProductShellView.tsx:1468-1478` GETs
 * `/api/v1/auth/session` and only calls `setToken(COOKIE_SESSION_MARKER)` when `validateSessionProbeResponse`
 * (`src/domain/productApiClient.ts`, `authenticatedSessionProbeSchema`) succeeds. Those four specs each carried
 * their own copy-pasted stub, and three independent defects made every one of them invalid:
 *   1. body `{ ok: true, data: {...} }` — that wrapper is `apiFetch`'s RESULT, not the HTTP body, so the union
 *      schema rejected it and the shell stayed signed out;
 *   2. Batches 2/3 intercepted only `/api/auth/session`, never the `/api/v1/auth/session` the shell calls;
 *   3. `user.role` lowercase (schema wants `z.enum(['BUYER','AGENCY','WORKER','ADMIN'])`) and `propertyId` the
 *      NUMBER 4242 (schema wants `nullable(string())`).
 * So the specs, not the shell, were broken - and no static test noticed, because nothing asserted the shape.
 * This guard is that assertion. All four now delegate to `installShellSession()` in `e2e/fixtures/v4ShellNav.ts`.
 */
test('[V4-LIVE-E2E-15] every Batch mount spec installs a schema-valid session probe', () => {
  const mountSpecs = [
    'e2e/v4Batch1WiredMount.spec.ts',
    'e2e/v4Batch2WiredMount.spec.ts',
    'e2e/v4Batch3WiredMount.spec.ts',
    'e2e/v4Batch4WiredMount.spec.ts',
    'e2e/v4Batch5WiredMount.spec.ts',
    'e2e/v4Batch6WiredMount.spec.ts',
    'e2e/v4Batch7WiredMount.spec.ts',
    'e2e/v4Batch8WiredMount.spec.ts',
    'e2e/v4Batch9WiredMount.spec.ts',
    'e2e/v4Batch10WiredMount.spec.ts',
  ];
  const REQUIRED_PROBE_KEYS = ['authenticated', 'csrfToken', 'audience', 'persistenceMode', 'user'];

  for (const rel of mountSpecs) {
    const src = read(rel);
    assert.ok(
      src.includes('/api/v1/auth/session') || src.includes('installShellSession('),
      `${rel}: must intercept /api/v1/auth/session (directly or via the shared fixture), or the shell never authenticates`
    );
    const delegates = src.includes('installShellSession(');
    if (!delegates) {
      for (const key of REQUIRED_PROBE_KEYS) {
        assert.ok(
          new RegExp(`\\b${key}\\b\\s*:`).test(src),
          `${rel}: a hand-rolled probe must carry ${key}, which authenticatedSessionProbeSchema requires`
        );
      }
      assert.match(src, /authenticated:\s*true/, `${rel}: the probe must assert authenticated: true`);
      assert.equal(
        /\{\s*ok:\s*true,\s*data:\s*\{[\s\S]{0,240}sub/.test(src),
        false,
        `${rel}: { ok: true, data: {...} } is apiFetch's result wrapper, not the HTTP body — it fails validation`
      );
    }
    // Role casing is part of the schema, not a style preference.
    assert.equal(
      /role:\s*['"](admin|buyer|agency|worker)['"]/.test(src) && !delegates,
      false,
      `${rel}: user.role must be upper-cased for userRoleSchema unless the fixture builds the probe`
    );
    // The one affordance every mount test depends on: the rail/dock only exists for an authenticated shell.
    assert.ok(src.includes('expectNavSurface'), `${rel}: must assert the viewport-correct nav surface`);
  }

  // The fixture is the single proven implementation, and it must stay aligned with the real schema.
  const helper = read('e2e/fixtures/v4ShellNav.ts');
  for (const key of REQUIRED_PROBE_KEYS) {
    assert.ok(helper.includes(key), `installShellSession must emit ${key} (authenticatedSessionProbeSchema)`);
  }
  assert.match(helper, /role:\s*profile\.role\.toUpperCase\(\)/, 'the fixture must upper-case user.role');
  assert.match(helper, /String\(profile\.propertyId\)/, 'the fixture must coerce propertyId to string|null');
  assert.match(helper, /audience:\s*'product-v1'/, 'audience must equal EXPECTED_PRODUCT_AUDIENCE');
  assert.match(helper, /persistenceMode:\s*'memory'/, 'persistenceMode must be a schema member');
  assert.equal(
    (mountSpecs.filter((rel) => read(rel).includes('installShellSession(')).length),
    7,
    'Batches 2-5 and 8-10 delegate to the shared fixture; Batch 1 keeps its CI-proven inline probe and 6/7 their own fixed copies'
  );
});
