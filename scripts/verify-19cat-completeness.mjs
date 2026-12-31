#!/usr/bin/env node
/**
 * Pack W11 — 19-Category Test Completeness Matrix & Strict 100.00% Gate Enforcer
 *
 * Covers ALL 19 mandatory test categories with dynamic `fs.existsSync` file verification
 * (zero fabricated entries), honest live-dependency readiness disclosure, and strict
 * 100.00% PASS / 0 fail / 0 skip / 0 todo gate enforcement (99.99% = VETO).
 *
 * Usage:
 *   node scripts/verify-19cat-completeness.mjs
 *   node scripts/verify-19cat-completeness.mjs --strict
 *   node scripts/verify-19cat-completeness.mjs --json [output.json]
 *   node scripts/verify-19cat-completeness.mjs --report <results.json> --strict
 */

import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);

export const MANDATORY_19_CATEGORIES = Object.freeze([
  'Smoke Test',
  'Authentication Test',
  'Authorization Test',
  'Core Workflow Test',
  'CRUD Test',
  'Form Validation Test',
  'Navigation Test',
  'UI Test',
  'API Integration Test',
  'Database Integration Test',
  'Notification Test',
  'Error Handling Test',
  'Recovery Test',
  'Security Test',
  'Compatibility Test',
  'Accessibility Test',
  'Localization Test',
  'Regression Test',
  'Performance Test',
]);

export const NINETEEN_CAT_COVERAGE_MATRIX = Object.freeze([
  {
    index: 1,
    category: 'Smoke Test',
    gateCategory: 'Smoke',
    testFiles: [
      'e2e/smoke.spec.ts',
      'e2e/v4-09-isolated-smoke.spec.ts',
      'e2e/v4FinalBatch3.spec.ts',
      'server/server.test.ts',
    ],
    runtimeRequires: ['playwright-chromium'],
    scopeNote: 'Health/build sanity, isolated light-mode smoke, and worker Batch-3 smoke contract',
  },
  {
    index: 2,
    category: 'Authentication Test',
    gateCategory: 'Authentication',
    testFiles: ['server/cookieSession.test.ts', 'server/adminMfa.test.ts'],
    runtimeRequires: [],
    scopeNote: 'HttpOnly cookie session lifecycle, rotation/idle timeouts, and admin MFA TOTP recovery',
  },
  {
    index: 3,
    category: 'Authorization Test',
    gateCategory: 'Authorization',
    testFiles: [
      'server/v4ReportsExportsApi.test.ts',
      'server/v4FinalWorkerOps.test.ts',
      'server/safetySosApi.test.ts',
    ],
    runtimeRequires: [],
    scopeNote: 'Cross-surface & same-tenant ownership RBAC (ADMIN/BUYER propertyId/AGENCY/WORKER)',
  },
  {
    index: 4,
    category: 'Core Workflow Test',
    gateCategory: 'Core Workflow',
    testFiles: [
      'server/pilotGoldenPath.test.ts',
      'server/schedulingApi.test.ts',
      'server/standbyReplacementApi.test.ts',
    ],
    runtimeRequires: [],
    scopeNote: 'Booking lifecycle, shift scheduling, QR attendance, standby replacement, and payout flows',
  },
  {
    index: 5,
    category: 'CRUD Test',
    gateCategory: 'CRUD',
    testFiles: [
      'server/pilotOps.test.ts',
      'server/opsEngine.test.ts',
      'server/unifiedApprovalsApi.test.ts',
    ],
    runtimeRequires: [],
    scopeNote: 'Append-only revision creation, keyset listing, approvals CAS state transitions',
  },
  {
    index: 6,
    category: 'Form Validation Test',
    gateCategory: 'Form Validation',
    testFiles: ['src/domain/domain.test.ts', 'server/v4FinalWorkerOps.test.ts'],
    runtimeRequires: [],
    scopeNote: 'Zod schema bounds, NFKC PII/GPS text guards, k>=5 & numerator/denominator constraints',
  },
  {
    index: 7,
    category: 'Navigation Test',
    gateCategory: 'Navigation',
    testFiles: [
      'src/navigation/manifest.test.ts',
      'server/v4ChunkCWiring.test.ts',
      'scripts/check-all-slices-reconciliation.mjs',
    ],
    runtimeRequires: [],
    scopeNote: '288-destination manifest integrity, Chunk C lazy registry parity, and cross-slice reconciliation',
  },
  {
    index: 8,
    category: 'UI Test',
    gateCategory: 'UI',
    testFiles: [
      'src/ui/v3Primitives.test.ts',
      'scripts/check-ui-rollout-gates.mjs',
      'e2e/v4-09-isolated-smoke.spec.ts',
    ],
    runtimeRequires: ['playwright-chromium'],
    scopeNote: 'Light Mode UI primitives, token ratchet, and live UI component rendering',
  },
  {
    index: 9,
    category: 'API Integration Test',
    gateCategory: 'API Integration',
    testFiles: [
      'server/integrations.test.ts',
      'server/attendanceCoverageApi.test.ts',
      'server/razorpayPayments.test.ts',
    ],
    runtimeRequires: [],
    scopeNote: 'External adapter contracts, coverage aggregation, and Razorpay webhook signature integration',
  },
  {
    index: 10,
    category: 'Database Integration Test',
    gateCategory: 'Database Integration',
    testFiles: [
      'server/pg.integration.test.ts',
      'e2e/verify-core15.pg16.spec.ts',
      'scripts/verify-isolated-pg16.mjs',
    ],
    runtimeRequires: ['DATABASE_URL'],
    scopeNote: 'PostgreSQL 16 FORCE RLS, app_runtime least privilege, append-only triggers & CHECK constraints',
  },
  {
    index: 11,
    category: 'Notification Test',
    gateCategory: 'Notification',
    testFiles: ['server/whatsapp.test.ts', 'server/waveK.test.ts'],
    runtimeRequires: [],
    scopeNote: 'WhatsApp Meta webhook signature verification & safe notification delivery states',
  },
  {
    index: 12,
    category: 'Error Handling Test',
    gateCategory: 'Error Handling',
    testFiles: [
      'server/waveD.test.ts',
      'server/waveF.test.ts',
      'server/v4ReportsExportsApi.test.ts',
    ],
    runtimeRequires: [],
    scopeNote: 'Structured 400/401/403/409/413/503 fail-closed JSON envelopes and keep-alive socket safety',
  },
  {
    index: 13,
    category: 'Recovery Test',
    gateCategory: 'Recovery',
    testFiles: ['server/standbyCalloutsMigration.test.ts', 'server/waveB.test.ts'],
    runtimeRequires: [],
    scopeNote: 'Idempotent replay, double-apply DDL migrations, and standby/replacement callout recovery',
  },
  {
    index: 14,
    category: 'Security Test',
    gateCategory: 'Security',
    testFiles: [
      'server/securityProviderPipelineMigration.test.ts',
      'scripts/check-secrets.mjs',
      'server/safetySosApi.test.ts',
    ],
    runtimeRequires: [],
    scopeNote: 'Secrets scanning, CSV formula escape, CSRF/Origin checks, maker-checker, and RLS safety',
  },
  {
    index: 15,
    category: 'Compatibility Test',
    gateCategory: 'Compatibility',
    testFiles: ['e2e/v4-19cat-accessibility-compat.spec.ts', 'e2e/mobile.spec.ts'],
    runtimeRequires: ['playwright-chromium'],
    scopeNote: 'Mobile 390x844 / 375x812 and desktop 1440x900 viewport overflow & layout compatibility',
  },
  {
    index: 16,
    category: 'Accessibility Test',
    gateCategory: 'Accessibility',
    testFiles: ['e2e/v4-19cat-accessibility-compat.spec.ts', 'e2e/smoke.spec.ts'],
    runtimeRequires: ['playwright-chromium'],
    scopeNote: 'WCAG 2.1 AA axe-core scan, unique <nav aria-label>, 44px touch targets, focus-visible & live regions',
  },
  {
    index: 17,
    category: 'Localization Test',
    gateCategory: 'Localization',
    testFiles: [
      'scripts/check-pending-blueprints.mjs',
      'server/v4ReportsExportsApi.test.ts',
      'e2e/v4-09-isolated-smoke.spec.ts',
    ],
    runtimeRequires: [],
    scopeNote: 'EN/TE/HI full dictionary parity across core Chrome, 33 PUBLIC routes, and 233 pending entries',
  },
  {
    index: 18,
    category: 'Regression Test',
    gateCategory: 'Regression',
    testFiles: [
      'scripts/check-isolated-hardening.test.mjs',
      'scripts/run-19cat-gate.test.mjs',
      'src/ui/v3Primitives.test.ts',
    ],
    runtimeRequires: [],
    scopeNote: 'Cross-slice reconciliation, silent-skip guard, 037_batch3 GPS regex matrix, and UI/gate regressions',
  },
  {
    index: 19,
    category: 'Performance Test',
    gateCategory: 'Performance',
    testFiles: ['e2e/stress.spec.ts', 'scripts/check-ui-rollout-gates.mjs'],
    runtimeRequires: [],
    scopeNote: 'Gzipped JS/CSS non-increasing bundle ratchet and E2E stress budget verification',
  },
]);

/**
 * Exact two-decimal percentage calculation that NEVER rounds <100% up to 100.00%.
 * Any passed < total caps at 99.99 so 99.99% can never masquerade as 100.00%.
 */
export function computeExactPassRate(passed, total) {
  if (!Number.isFinite(total) || total <= 0) return 0;
  if (!Number.isFinite(passed) || passed <= 0) return 0;
  if (passed >= total) return 100;
  const rawPct = (passed / total) * 100;
  const rounded = Math.round(rawPct * 100) / 100;
  return rounded >= 100 ? 99.99 : rounded;
}

/**
 * Enforces brutal 100.00% pass / 0 fail / 0 skip / 0 todo release gate.
 * Accepts either aggregate metrics ({ passed, total, failed, skipped, todo, unverified, passRate })
 * or per-category result arrays ({ categories: [...] }) or both.
 *
 * VETO triggers whenever:
 *   - passRate !== 100 (including 99.99%)
 *   - failed > 0
 *   - skipped > 0
 *   - todo > 0
 *   - unverified > 0
 *   - any mandatory category is missing, duplicate, or uncovered
 */
export function evaluate19CatGate(input = {}) {
  const vetoReasons = [];
  const rawCategories = Array.isArray(input)
    ? input
    : Array.isArray(input?.categories)
      ? input.categories
      : null;

  let passed = typeof input?.passed === 'number' && Number.isFinite(input.passed) ? Math.trunc(input.passed) : 0;
  let total = typeof input?.total === 'number' && Number.isFinite(input.total) ? Math.trunc(input.total) : 0;
  let failed = typeof input?.failed === 'number' && Number.isFinite(input.failed) ? Math.trunc(input.failed) : 0;
  let skipped = typeof input?.skipped === 'number' && Number.isFinite(input.skipped) ? Math.trunc(input.skipped) : 0;
  let todo = typeof input?.todo === 'number' && Number.isFinite(input.todo) ? Math.trunc(input.todo) : 0;
  let unverified =
    typeof input?.unverified === 'number' && Number.isFinite(input.unverified) ? Math.trunc(input.unverified) : 0;

  const missingCategories = [];
  const duplicateCategories = [];
  const uncoveredCategories = [];

  if (rawCategories) {
    const seenCounts = new Map();
    const byNormName = new Map();
    for (const item of rawCategories) {
      if (!item || typeof item !== 'object') continue;
      const catName = String(item.category ?? item.name ?? '').trim();
      if (!catName) continue;
      seenCounts.set(catName, (seenCounts.get(catName) ?? 0) + 1);
      if (!byNormName.has(catName.toLowerCase())) {
        byNormName.set(catName.toLowerCase(), item);
      }
    }

    for (const [catName, count] of seenCounts.entries()) {
      if (count > 1) {
        duplicateCategories.push(catName);
      }
    }

    let derivedTotal = 0;
    let derivedPassed = 0;
    let derivedFailed = 0;
    let derivedSkipped = 0;
    let derivedTodo = 0;
    let derivedUnverified = 0;

    for (const reqName of MANDATORY_19_CATEGORIES) {
      const entry = byNormName.get(reqName.toLowerCase());
      if (!entry) {
        missingCategories.push(reqName);
        derivedTotal += 1;
        derivedUnverified += 1;
        continue;
      }

      const status = typeof entry.status === 'string' ? entry.status.trim().toUpperCase() : '';
      const entryFiles = Array.isArray(entry.presentFiles) ? entry.presentFiles : entry.testFiles;
      if (Array.isArray(entryFiles) && entryFiles.length === 0) {
        uncoveredCategories.push(reqName);
      }

      const eTotal =
        typeof entry.total === 'number' && Number.isFinite(entry.total)
          ? Math.max(0, Math.trunc(entry.total))
          : typeof entry.checksTotal === 'number' && Number.isFinite(entry.checksTotal)
            ? Math.max(0, Math.trunc(entry.checksTotal))
            : 1;
      const eFailed =
        typeof entry.failed === 'number' && Number.isFinite(entry.failed)
          ? Math.max(0, Math.trunc(entry.failed))
          : typeof entry.checksFailed === 'number' && Number.isFinite(entry.checksFailed)
            ? Math.max(0, Math.trunc(entry.checksFailed))
            : status === 'FAIL'
              ? 1
              : 0;
      const eSkipped =
        typeof entry.skipped === 'number' && Number.isFinite(entry.skipped)
          ? Math.max(0, Math.trunc(entry.skipped))
          : typeof entry.checksSkipped === 'number' && Number.isFinite(entry.checksSkipped)
            ? Math.max(0, Math.trunc(entry.checksSkipped))
            : status === 'SKIPPED'
              ? 1
              : 0;
      const eTodo =
        typeof entry.todo === 'number' && Number.isFinite(entry.todo)
          ? Math.max(0, Math.trunc(entry.todo))
          : typeof entry.checksTodo === 'number' && Number.isFinite(entry.checksTodo)
            ? Math.max(0, Math.trunc(entry.checksTodo))
            : status === 'TODO'
              ? 1
              : 0;
      const ePassed =
        typeof entry.passed === 'number' && Number.isFinite(entry.passed)
          ? Math.max(0, Math.trunc(entry.passed))
          : typeof entry.checksPassed === 'number' && Number.isFinite(entry.checksPassed)
            ? Math.max(0, Math.trunc(entry.checksPassed))
            : status === 'PASS' || status === 'COVERED'
              ? eTotal
              : 0;

      derivedTotal += eTotal;
      derivedPassed += Math.min(eTotal, ePassed);
      derivedFailed += eFailed;
      derivedSkipped += eSkipped;
      derivedTodo += eTodo;
      if (status === 'UNVERIFIED' || status === 'UNCOVERED' || status === 'MISSING') {
        derivedUnverified += 1;
      }
    }

    if (total === 0) total = derivedTotal;
    if (passed === 0 && input?.passed === undefined) passed = derivedPassed;
    failed = Math.max(failed, derivedFailed);
    skipped = Math.max(skipped, derivedSkipped);
    todo = Math.max(todo, derivedTodo);
    unverified = Math.max(unverified, derivedUnverified);
  }

  let passRate;
  if (typeof input?.passRate === 'number' && Number.isFinite(input.passRate)) {
    const computed = total > 0 ? computeExactPassRate(passed, total) : 100;
    passRate = total > 0 ? Math.min(input.passRate, computed) : input.passRate;
  } else {
    passRate = computeExactPassRate(passed, total);
  }

  if (duplicateCategories.length > 0) {
    vetoReasons.push(`Duplicate categories detected: ${duplicateCategories.join(', ')}`);
  }
  if (missingCategories.length > 0) {
    vetoReasons.push(`Missing mandatory categories (${missingCategories.length}): ${missingCategories.join(', ')}`);
  }
  if (uncoveredCategories.length > 0) {
    vetoReasons.push(`Uncovered categories (${uncoveredCategories.length}): ${uncoveredCategories.join(', ')}`);
  }
  if (failed > 0) {
    vetoReasons.push(`Non-zero failures: failed=${failed} (must be 0)`);
  }
  if (skipped > 0) {
    vetoReasons.push(`Non-zero skips: skipped=${skipped} (must be 0)`);
  }
  if (todo > 0) {
    vetoReasons.push(`Non-zero todos: todo=${todo} (must be 0)`);
  }
  if (unverified > 0) {
    vetoReasons.push(`Unverified entries: unverified=${unverified} (must be 0)`);
  }
  if (total > 0 && passed < total) {
    vetoReasons.push(`Incomplete pass count: ${passed}/${total} (${passRate.toFixed(2)}% < 100.00%)`);
  } else if (passRate !== 100) {
    vetoReasons.push(`Pass rate ${Number(passRate).toFixed(2)}% < 100.00% required (VETO)`);
  }

  const ok = vetoReasons.length === 0;
  return {
    ok,
    verdict: ok ? 'PASS' : 'VETO',
    exitCode: ok ? 0 : 1,
    passRate,
    passed,
    total,
    failed,
    skipped,
    todo,
    unverified,
    missingCategories,
    duplicateCategories,
    uncoveredCategories,
    vetoReasons,
  };
}

function detectPlaywrightChromiumAvailable() {
  try {
    const pw = require('@playwright/test');
    const execPath = pw?.chromium?.executablePath?.();
    return Boolean(typeof execPath === 'string' && fs.existsSync(execPath));
  } catch {
    return false;
  }
}

/**
 * Audits the 19-category test coverage matrix against real files on disk via `fs.existsSync`.
 * Zero fabricated paths: every missing file or uncovered category is explicitly surfaced.
 *
 * @param {{
 *   rootDir?: string;
 *   matrix?: ReadonlyArray<{
 *     index?: number;
 *     category: string;
 *     gateCategory?: string;
 *     testFiles: ReadonlyArray<string>;
 *     runtimeRequires?: ReadonlyArray<string>;
 *     scopeNote?: string;
 *   }>;
 *   env?: NodeJS.ProcessEnv;
 * }} [options]
 */
export function audit19CatCompleteness({
  rootDir = DEFAULT_ROOT,
  matrix = NINETEEN_CAT_COVERAGE_MATRIX,
  env = process.env,
} = {}) {
  const resolvedRoot = path.resolve(rootDir);
  const hasDatabaseUrl = Boolean((env.DATABASE_URL ?? '').trim());
  const hasChromium = detectPlaywrightChromiumAvailable();

  const seenCategoryNames = new Map();
  const duplicateCategories = [];
  const byCategoryName = new Map();

  for (const row of matrix) {
    const name = String(row?.category ?? '').trim();
    seenCategoryNames.set(name, (seenCategoryNames.get(name) ?? 0) + 1);
    if (!byCategoryName.has(name)) {
      byCategoryName.set(name, row);
    }
  }
  for (const [name, count] of seenCategoryNames.entries()) {
    if (count > 1) duplicateCategories.push(name);
  }

  const extraUnknownCategories = [...seenCategoryNames.keys()].filter(
    (name) => !MANDATORY_19_CATEGORIES.includes(name)
  );

  const missingCategories = [];
  const uncoveredCategories = [];
  const missingFiles = [];

  const categories = MANDATORY_19_CATEGORIES.map((categoryName, idx) => {
    const spec = byCategoryName.get(categoryName);
    if (!spec) {
      missingCategories.push(categoryName);
      uncoveredCategories.push(categoryName);
      return {
        index: idx + 1,
        category: categoryName,
        gateCategory: null,
        status: 'MISSING',
        coverageRate: 0,
        testFiles: [],
        presentFiles: [],
        missingFiles: [],
        runtimeRequires: [],
        runtimeBlockers: ['Category omitted from completeness matrix'],
        scopeNote: 'Missing category definition',
      };
    }

    const declaredFiles = Array.isArray(spec.testFiles) ? spec.testFiles : [];
    const presentFiles = [];
    const catMissingFiles = [];

    for (const relPath of declaredFiles) {
      const fullPath = path.resolve(resolvedRoot, relPath);
      if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
        presentFiles.push(relPath);
      } else {
        catMissingFiles.push(relPath);
        missingFiles.push({ category: categoryName, file: relPath });
      }
    }

    if (presentFiles.length === 0) {
      uncoveredCategories.push(categoryName);
    }

    const runtimeRequires = Array.isArray(spec.runtimeRequires) ? [...spec.runtimeRequires] : [];
    const runtimeBlockers = [];
    if (runtimeRequires.includes('DATABASE_URL') && !hasDatabaseUrl) {
      runtimeBlockers.push('DATABASE_URL unset (PG16 suite skipped offline)');
    }
    if (runtimeRequires.includes('playwright-chromium') && !hasChromium) {
      runtimeBlockers.push('Playwright Chromium browser binary unavailable');
    }

    let status;
    if (presentFiles.length === 0) {
      status = 'UNCOVERED';
    } else if (catMissingFiles.length > 0) {
      status = 'PARTIAL';
    } else {
      status = 'COVERED';
    }

    return {
      index: idx + 1,
      category: categoryName,
      gateCategory: spec.gateCategory ?? null,
      status,
      coverageRate: computeExactPassRate(presentFiles.length, declaredFiles.length),
      testFiles: [...declaredFiles],
      presentFiles,
      missingFiles: catMissingFiles,
      runtimeRequires,
      runtimeBlockers,
      scopeNote: typeof spec.scopeNote === 'string' ? spec.scopeNote : '',
    };
  });

  const coveredCount = categories.filter((c) => c.status === 'COVERED').length;
  const partialCount = categories.filter((c) => c.status === 'PARTIAL').length;
  const uncoveredCount = uncoveredCategories.length;
  const totalMappedFiles = categories.reduce((acc, c) => acc + c.testFiles.length, 0);
  const presentMappedFiles = categories.reduce((acc, c) => acc + c.presentFiles.length, 0);

  const matrixIntegrityOk =
    coveredCount === MANDATORY_19_CATEGORIES.length &&
    partialCount === 0 &&
    uncoveredCount === 0 &&
    missingCategories.length === 0 &&
    duplicateCategories.length === 0 &&
    extraUnknownCategories.length === 0 &&
    missingFiles.length === 0 &&
    presentMappedFiles > 0;

  return {
    generatedAt: new Date().toISOString(),
    rootDir: resolvedRoot,
    totalCategories: MANDATORY_19_CATEGORIES.length,
    coveredCount,
    partialCount,
    uncoveredCount,
    missingCategories,
    uncoveredCategories,
    duplicateCategories,
    extraUnknownCategories,
    totalMappedFiles,
    presentMappedFiles,
    missingFiles,
    matrixCoverageRate: computeExactPassRate(coveredCount, MANDATORY_19_CATEGORIES.length),
    matrixIntegrityOk,
    gatePolicy: {
      requiredPassRate: 100,
      vetoPassRateExample: '99.99% => VETO',
      maxFailed: 0,
      maxSkipped: 0,
      maxTodo: 0,
      maxUnverified: 0,
    },
    runtimeEnvironment: {
      hasDatabaseUrl,
      hasPlaywrightChromium: hasChromium,
      livePg16Status: hasDatabaseUrl ? 'READY' : 'SKIPPED_NO_DATABASE_URL',
      liveBrowserStatus: hasChromium ? 'READY' : 'UNVERIFIED_NO_CHROMIUM',
    },
    categories,
  };
}

function parseArgs(argv) {
  let rootDir = DEFAULT_ROOT;
  let strict = false;
  let jsonOut = null;
  let jsonStdout = false;
  let reportPath = null;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--strict') {
      strict = true;
    } else if (arg === '--root') {
      rootDir = argv[++i] ?? rootDir;
    } else if (arg.startsWith('--root=')) {
      rootDir = arg.slice('--root='.length);
    } else if (arg === '--report') {
      reportPath = argv[++i] ?? null;
      if (!reportPath) throw new Error('--report requires a JSON file path');
    } else if (arg.startsWith('--report=')) {
      reportPath = arg.slice('--report='.length);
    } else if (arg === '--json') {
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) {
        jsonOut = next;
        i += 1;
      } else {
        jsonStdout = true;
      }
    } else if (arg.startsWith('--json=')) {
      jsonOut = arg.slice('--json='.length);
    } else if (arg === '--help' || arg === '-h') {
      help = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return { rootDir, strict, jsonOut, jsonStdout, reportPath, help };
}

const isDirectEntry =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectEntry) {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`19-CAT COMPLETENESS CLI ERROR: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }

  if (opts.help) {
    console.log(
      'Usage: node scripts/verify-19cat-completeness.mjs [--strict] [--json [path]] [--root <dir>] [--report <results.json>]'
    );
    process.exit(0);
  }

  const audit = audit19CatCompleteness({ rootDir: opts.rootDir });

  let gateResult = null;
  if (opts.reportPath) {
    try {
      const resolvedReport = path.resolve(process.cwd(), opts.reportPath);
      const rawReport = JSON.parse(fs.readFileSync(resolvedReport, 'utf8'));
      gateResult = evaluate19CatGate(rawReport);
    } catch (err) {
      console.error(
        `19-CAT REPORT READ ERROR: failed to read ${opts.reportPath}: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
      process.exit(1);
    }
  } else {
    gateResult = evaluate19CatGate({
      passed: audit.presentMappedFiles,
      total: audit.totalMappedFiles,
      failed: audit.missingFiles.length,
      skipped: 0,
      todo: 0,
      unverified: audit.uncoveredCount,
      categories: audit.categories.map((c) => ({
        category: c.category,
        status: c.status === 'COVERED' ? 'PASS' : c.status,
        total: c.testFiles.length,
        passed: c.presentFiles.length,
        failed: c.missingFiles.length,
        skipped: 0,
        todo: 0,
        presentFiles: c.presentFiles,
      })),
    });
  }

  const outputPayload = {
    ...audit,
    gateEvaluation: gateResult,
  };

  if (opts.jsonOut) {
    const outPath = path.resolve(process.cwd(), opts.jsonOut);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, `${JSON.stringify(outputPayload, null, 2)}\n`, 'utf8');
  }

  if (opts.jsonStdout) {
    console.log(JSON.stringify(outputPayload, null, 2));
  } else {
    console.log('=== 19-CATEGORY TEST COMPLETENESS MATRIX (100.00% GATE POLICY) ===');
    for (const c of audit.categories) {
      const idxStr = String(c.index).padStart(2, ' ');
      const statusStr = c.status.padEnd(9, ' ');
      const nameStr = c.category.padEnd(26, ' ');
      const runtimeNote =
        c.runtimeBlockers.length > 0 ? ` | runtime=${c.runtimeBlockers.join('; ')}` : '';
      console.log(
        `  ${idxStr}. [${statusStr}] ${nameStr} (${c.presentFiles.length}/${c.testFiles.length} files: ${c.presentFiles.join(', ') || 'NONE'})${runtimeNote}`
      );
    }
    console.log('------------------------------------------------------------------------');
    console.log(
      `Matrix Coverage:   ${audit.coveredCount}/${audit.totalCategories} COVERED (${audit.matrixCoverageRate.toFixed(2)}%), partial=${audit.partialCount}, uncovered=${audit.uncoveredCount}, missingFiles=${audit.missingFiles.length}`
    );
    console.log(
      `Gate Enforcement:  verdict=${gateResult.verdict} passRate=${gateResult.passRate.toFixed(2)}% failed=${gateResult.failed} skipped=${gateResult.skipped} todo=${gateResult.todo} (100.00% required; 99.99%=VETO)`
    );
    console.log(
      `Runtime Readiness: PG16=${audit.runtimeEnvironment.livePg16Status}, Browser=${audit.runtimeEnvironment.liveBrowserStatus}`
    );
    if (audit.uncoveredCategories.length > 0) {
      console.error(`Uncovered Categories: ${audit.uncoveredCategories.join(', ')}`);
    }
    if (audit.missingFiles.length > 0) {
      console.error(
        `Missing Mapped Files: ${audit.missingFiles.map((m) => `${m.category}:${m.file}`).join(', ')}`
      );
    }
    if (gateResult.vetoReasons.length > 0) {
      console.error(`Gate Veto Reasons: ${gateResult.vetoReasons.join(' | ')}`);
    }
  }

  const shouldFail =
    !audit.matrixIntegrityOk || (opts.reportPath && !gateResult.ok) || (opts.strict && !gateResult.ok);
  process.exit(shouldFail ? 1 : 0);
}
