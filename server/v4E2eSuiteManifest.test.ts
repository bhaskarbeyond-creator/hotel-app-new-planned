import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  DEFAULT_BASE_URL,
  discoverV4Specs,
  extractSpecMetadata,
  parseRunnerArgs,
  REPO_ROOT,
} from '../scripts/run-e2e-contract-suite.mjs';

const EXPECTED_V4_SPECS = [
  'e2e/v4-09-isolated-smoke.spec.ts',
  'e2e/v4-19cat-accessibility-compat.spec.ts',
  'e2e/v4-market-ready-19cat.spec.ts',
  'e2e/v4AdminSurfaceContract.spec.ts',
  'e2e/v4AgencyWorkerSurfaceContract.spec.ts',
  // discoverV4Specs() matches every e2e/v4*.spec.ts, so the Batch 1-10 shell-mount click-through suites are
  // part of this inventory (sorted). They were missing from the list when they landed, which made suiteCount
  // and the deepEqual below fail against disk. Keep this list derived from the sorted directory listing whenever
  // a v4 spec is added or removed — including the Batch 9/10 specs, which is what took this from 32 to 34.
  // Sorting note that bites people: lexicographically 'v4Batch10' < 'v4Batch1' ('0' < 'W'), so the Batch 10 spec
  // has to be listed FIRST, not after Batch 9.
  'e2e/v4Batch10WiredMount.spec.ts',
  'e2e/v4Batch1WiredMount.spec.ts',
  'e2e/v4Batch2WiredMount.spec.ts',
  'e2e/v4Batch3WiredMount.spec.ts',
  'e2e/v4Batch4WiredMount.spec.ts',
  'e2e/v4Batch5WiredMount.spec.ts',
  'e2e/v4Batch6WiredMount.spec.ts',
  'e2e/v4Batch7WiredMount.spec.ts',
  'e2e/v4Batch8WiredMount.spec.ts',
  'e2e/v4Batch9WiredMount.spec.ts',
  'e2e/v4BuyerSurfaceContract.spec.ts',
  'e2e/v4CoreRenderBudgets.spec.ts',
  'e2e/v4ErrorHandlingAndOfflineState.spec.ts',
  'e2e/v4FinalBatch1.spec.ts',
  'e2e/v4FinalBatch2.spec.ts',
  'e2e/v4FinalBatch3.spec.ts',
  'e2e/v4FiveLocaleParity.spec.ts',
  'e2e/v4InjectionAndPathTraversal.spec.ts',
  'e2e/v4JourneyAgencyComplianceDispatch.spec.ts',
  'e2e/v4JourneyBuyerShiftLifecycle.spec.ts',
  'e2e/v4JourneyWorkerScanAndZeroFee.spec.ts',
  'e2e/v4MobileViewportTouchTargets.spec.ts',
  'e2e/v4PanIndiaComplianceAndZeroFee.spec.ts',
  'e2e/v4PendingAuthFailClosed.spec.ts',
  'e2e/v4PendingPublicCatalog.spec.ts',
  'e2e/v4PiiZeroLeakE2e.spec.ts',
  'e2e/v4SessionAndCsrfFlow.spec.ts',
  'e2e/v4WaveCRbacAndSecurityHeaders.spec.ts',
  'e2e/v4Wcag21AaLightMode.spec.ts',
] as const;

test('01. discoverV4Specs matches all e2e/v4*.spec.ts suites on disk', () => {
  const discovered = discoverV4Specs(REPO_ROOT);
  assert.ok(discovered.length >= 9, `Expected >= 9 v4 specs, got ${discovered.length}`);
  for (const expected of EXPECTED_V4_SPECS) {
    assert.ok(discovered.includes(expected), `Missing expected spec: ${expected}`);
  }
});

test('02. Every e2e/v4*.spec.ts imports @playwright/test and declares at least one test', () => {
  const specs = discoverV4Specs(REPO_ROOT);
  for (const spec of specs) {
    const content = fs.readFileSync(path.join(REPO_ROOT, spec), 'utf8');
    assert.match(content, /from\s+['"]@playwright\/test['"]/, `${spec} must import @playwright/test`);
    const meta = extractSpecMetadata(spec, REPO_ROOT);
    assert.ok(meta.testCount >= 1, `${spec} must define at least 1 test() block`);
  }
});

test('03. Zero .only() or unconditional .skip() abuse across all e2e/v4*.spec.ts files', () => {
  const specs = discoverV4Specs(REPO_ROOT);
  for (const spec of specs) {
    const content = fs.readFileSync(path.join(REPO_ROOT, spec), 'utf8');
    assert.equal(
      /\b(?:test|describe|it)\.only\s*\(/.test(content),
      false,
      `${spec} must not contain .only()`
    );
    assert.equal(
      /\b(?:test\.describe|it)\.skip\s*\(|\btest\.skip\s*\(\s*['"`]/.test(content),
      false,
      `${spec} must not unconditionally skip entire tests/suites`
    );
    assert.equal(
      /\btest\.fixme\s*\(/.test(content),
      false,
      `${spec} must not contain test.fixme()`
    );
  }
});

test('04. Zero hardcoded live secrets, tokens, or real production cookies in e2e/v4*.spec.ts', () => {
  const specs = discoverV4Specs(REPO_ROOT);
  const liveSecretPatterns = [
    /['"`]AKIA[0-9A-Z]{16}['"`]/,
    /['"`]AIza[0-9A-Za-z\-_]{35}['"`]/,
    /['"`](?:rzp|sk)_live_[A-Za-z0-9]{10,}['"`]/,
    /['"`]ghp_[A-Za-z0-9]{20,}['"`]/,
    /['"`]-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/,
    /['"`]atithiops_session=[A-Za-z0-9._-]{16,}['"`]/,
    // Mirrors scripts/check-secrets.mjs' "Hardcoded 3-segment JWT" rule, quoted-anchored so the PII control in
    // v4PendingPublicCatalog.spec.ts may still ASSEMBLE a token from fragments (`['eyJ', 'hbGci…']`): that file has
    // to plant a JWT-shaped string to prove the runtime scanner catches one, and it must do it without writing a
    // literal the repo-wide secret gate rejects. CI #611 proved a red SECRETS gate is invisible until you run it.
    /['"`]eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}['"`]/,
  ];

  for (const spec of specs) {
    const content = fs.readFileSync(path.join(REPO_ROOT, spec), 'utf8');
    for (const pattern of liveSecretPatterns) {
      assert.equal(
        pattern.test(content),
        false,
        `${spec} matched forbidden hardcoded secret literal ${pattern}`
      );
    }
  }
});

test('05. parseRunnerArgs supports --dry-run and --base-url and rejects malformed URLs/flags', () => {
  const defaults = parseRunnerArgs([]);
  assert.equal(defaults.dryRun, false);
  assert.equal(defaults.baseUrl, DEFAULT_BASE_URL);

  const parsed = parseRunnerArgs(['--dry-run', '--base-url', 'http://127.0.0.1:4173/path']);
  assert.equal(parsed.dryRun, true);
  assert.equal(parsed.baseUrl, 'http://127.0.0.1:4173');

  const inline = parseRunnerArgs(['--base-url=https://staging.atithiops.example']);
  assert.equal(inline.baseUrl, 'https://staging.atithiops.example');

  assert.throws(() => parseRunnerArgs(['--base-url', 'javascript:alert(1)']), /Unsupported/);
  assert.throws(() => parseRunnerArgs(['--base-url']), /Missing value/);
  assert.throws(() => parseRunnerArgs(['--unknown-flag']), /Unknown flag/);
});

test('06. run-e2e-contract-suite.mjs --dry-run exits 0 cleanly and emits valid JSON suite manifest', () => {
  const stdout = execFileSync(
    process.execPath,
    [
      'scripts/run-e2e-contract-suite.mjs',
      '--dry-run',
      '--skip-playwright-list',
      '--base-url',
      'http://127.0.0.1:4000',
    ],
    { cwd: REPO_ROOT, encoding: 'utf8' }
  );

  const report = JSON.parse(stdout) as {
    mode: string;
    baseUrl: string;
    suiteCount: number;
    declaredTests: number;
    suites: Array<{ file: string; testCount: number; endpoints: string[] }>;
  };

  assert.equal(report.mode, 'dry-run');
  assert.equal(report.baseUrl, 'http://127.0.0.1:4000');
  assert.equal(report.suiteCount, EXPECTED_V4_SPECS.length);
  assert.ok(report.declaredTests >= 18, `Expected >= 18 total tests, got ${report.declaredTests}`);
  assert.deepEqual(
    report.suites.map((s) => s.file),
    [...EXPECTED_V4_SPECS]
  );
});

test('07. playwright.config.ts defines testDir ./e2e and both desktop and mobile projects', () => {
  const cfg = fs.readFileSync(path.join(REPO_ROOT, 'playwright.config.ts'), 'utf8');
  assert.match(cfg, /testDir:\s*['"]\.\/e2e['"]/);
  assert.match(cfg, /name:\s*['"]desktop['"]/);
  assert.match(cfg, /name:\s*['"]mobile['"]/);
});
