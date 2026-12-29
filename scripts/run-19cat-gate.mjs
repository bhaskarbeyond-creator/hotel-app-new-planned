#!/usr/bin/env node
/**
 * 19-Category Brutal 100.00% / 10/10 Release Gate Harness (Zero Fake Passes)
 *
 * Orchestrates & reports honest PASS / FAIL / SKIPPED / UNVERIFIED status across ALL 19 categories:
 *   1. Smoke                2. Authentication      3. Authorization
 *   4. Core Workflow        5. CRUD                6. Form Validation
 *   7. Navigation           8. UI                  9. API Integration
 *  10. Database Integration 11. Notification      12. Error Handling
 *  13. Recovery            14. Security            15. Compatibility
 *  16. Accessibility       17. Localization        18. Regression
 *  19. Performance
 *
 * Strict Mode (--strict):
 *   EXITS 1 unless passRate === 100.00 AND skipped === 0 AND failed === 0 AND unverified === 0
 *   (99.99% = FAIL / VETO!).
 *
 * Usage:
 *   node scripts/run-19cat-gate.mjs [--strict] [--json <path>] [--input <report.json>]
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeTapForSilentSkips } from './check-silent-skips.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);

export const MANDATORY_19_CATEGORIES = Object.freeze([
  'Smoke',
  'Authentication',
  'Authorization',
  'Core Workflow',
  'CRUD',
  'Form Validation',
  'Navigation',
  'UI',
  'API Integration',
  'Database Integration',
  'Notification',
  'Error Handling',
  'Recovery',
  'Security',
  'Compatibility',
  'Accessibility',
  'Localization',
  'Regression',
  'Performance',
]);

export const VALID_STATUSES = new Set(['PASS', 'FAIL', 'SKIPPED', 'UNVERIFIED']);

/**
 * Computes percentage with 2 decimal precision without ever rounding <100% up to 100.00%.
 */
export function computePassRate(passedCount, totalCount) {
  if (!Number.isFinite(totalCount) || totalCount <= 0) return 0;
  if (!Number.isFinite(passedCount) || passedCount <= 0) return 0;
  if (passedCount >= totalCount) return 100;
  const pct = (passedCount / totalCount) * 100;
  const rounded = Math.round(pct * 100) / 100;
  return rounded >= 100 ? 99.99 : rounded;
}

function normalizeCheckCounts(item, status) {
  const checksTotal =
    typeof item?.checksTotal === 'number' && Number.isFinite(item.checksTotal) && item.checksTotal >= 0
      ? Math.trunc(item.checksTotal)
      : 1;
  const checksPassed =
    typeof item?.checksPassed === 'number' && Number.isFinite(item.checksPassed) && item.checksPassed >= 0
      ? Math.min(checksTotal, Math.trunc(item.checksPassed))
      : status === 'PASS'
        ? checksTotal
        : 0;
  const checksFailed =
    typeof item?.checksFailed === 'number' && Number.isFinite(item.checksFailed) && item.checksFailed >= 0
      ? Math.trunc(item.checksFailed)
      : status === 'FAIL'
        ? Math.max(1, checksTotal - checksPassed)
        : 0;
  const checksSkipped =
    typeof item?.checksSkipped === 'number' && Number.isFinite(item.checksSkipped) && item.checksSkipped >= 0
      ? Math.trunc(item.checksSkipped)
      : status === 'SKIPPED'
        ? Math.max(1, checksTotal - checksPassed)
        : 0;
  return { checksTotal, checksPassed, checksFailed, checksSkipped };
}

/**
 * Pure strict evaluator for 19-category gate reports.
 * Never allows 99.99%, skipped > 0, failed > 0, or unverified > 0 to pass under --strict.
 */
export function evaluate19CatReport(
  rawInput,
  { strict = false, totalChecksOverride = null } = {}
) {
  const rawCategories = Array.isArray(rawInput)
    ? rawInput
    : Array.isArray(rawInput?.categories)
      ? rawInput.categories
      : [];

  const override =
    totalChecksOverride ??
    (!Array.isArray(rawInput) && rawInput?.totalChecksOverride ? rawInput.totalChecksOverride : null);

  const byName = new Map();
  for (const entry of rawCategories) {
    if (!entry || typeof entry !== 'object' || typeof entry.category !== 'string') continue;
    byName.set(entry.category.trim().toLowerCase(), entry);
  }

  const categories = MANDATORY_19_CATEGORIES.map((name, idx) => {
    const found = byName.get(name.toLowerCase());
    if (!found) {
      return {
        index: idx + 1,
        category: name,
        status: 'UNVERIFIED',
        detail: 'Missing verification entry for mandatory category',
        command: null,
        durationMs: 0,
        checksTotal: 1,
        checksPassed: 0,
        checksFailed: 0,
        checksSkipped: 0,
      };
    }

    const rawStatus = typeof found.status === 'string' ? found.status.trim().toUpperCase() : 'UNVERIFIED';
    const status = VALID_STATUSES.has(rawStatus) ? rawStatus : 'UNVERIFIED';
    const counts = normalizeCheckCounts(found, status);

    // If subchecks inside a PASS category show <100% pass or any fail/skip, downgrade honestly to FAIL
    let effectiveStatus = status;
    if (
      status === 'PASS' &&
      (counts.checksTotal === 0 ||
        counts.checksPassed < counts.checksTotal ||
        counts.checksFailed > 0 ||
        counts.checksSkipped > 0)
    ) {
      effectiveStatus = counts.checksSkipped > 0 && counts.checksFailed === 0 ? 'SKIPPED' : 'FAIL';
    }

    return {
      index: idx + 1,
      category: name,
      status: effectiveStatus,
      detail: typeof found.detail === 'string' ? found.detail : '',
      command: typeof found.command === 'string' ? found.command : null,
      durationMs:
        typeof found.durationMs === 'number' && Number.isFinite(found.durationMs) ? found.durationMs : 0,
      ...counts,
    };
  });

  let passed = 0;
  let failed = 0;
  let skipped = 0;
  let unverified = 0;
  let checksPassed = 0;
  let checksTotal = 0;

  for (const cat of categories) {
    if (cat.status === 'PASS') passed += 1;
    else if (cat.status === 'FAIL') failed += 1;
    else if (cat.status === 'SKIPPED') skipped += 1;
    else unverified += 1;

    checksPassed += cat.checksPassed;
    checksTotal += cat.checksTotal;
  }

  if (
    override &&
    typeof override.passed === 'number' &&
    typeof override.total === 'number' &&
    override.total > 0
  ) {
    checksPassed = Math.max(0, Math.min(override.total, Math.trunc(override.passed)));
    checksTotal = Math.trunc(override.total);
  }

  const totalCategories = categories.length;
  const categoryPassRate = computePassRate(passed, totalCategories);
  const checkPassRate = computePassRate(checksPassed, checksTotal);
  const passRate = Math.min(categoryPassRate, checkPassRate);

  const strictPassed =
    totalCategories === MANDATORY_19_CATEGORIES.length &&
    passed === totalCategories &&
    failed === 0 &&
    skipped === 0 &&
    unverified === 0 &&
    checksTotal > 0 &&
    checksPassed === checksTotal &&
    passRate === 100;

  const strictVerdict = strictPassed ? 'PASS' : 'VETO';
  const exitCode = strict ? (strictPassed ? 0 : 1) : failed > 0 ? 1 : 0;

  return {
    generatedAt: new Date().toISOString(),
    strict,
    strictVerdict,
    strictPassed,
    exitCode,
    summary: {
      totalCategories,
      passed,
      failed,
      skipped,
      unverified,
      checksPassed,
      checksTotal,
      categoryPassRate,
      checkPassRate,
      passRate,
    },
    categories,
  };
}

function resolveBin(name) {
  const localBin = path.join(ROOT, 'node_modules', '.bin', name);
  return fs.existsSync(localBin) ? localBin : name;
}

function runCommand(cmd, args, { env = {}, timeoutMs = 90_000 } = {}) {
  const started = Date.now();
  const res = spawnSync(cmd, args, {
    cwd: ROOT,
    env: { ...process.env, ...env },
    encoding: 'utf8',
    timeout: timeoutMs,
  });
  const durationMs = Date.now() - started;
  const stdout = res.stdout ?? '';
  const stderr = res.stderr ?? '';
  const combined = `${stdout}\n${stderr}`.trim();
  const status = res.status ?? (res.error ? 1 : 0);
  const errMsg = res.error ? res.error.message : '';
  return {
    ok: status === 0 && !res.error,
    exitCode: status,
    stdout,
    stderr,
    combined: errMsg ? `${combined}\n${errMsg}`.trim() : combined,
    durationMs,
    command: `${path.basename(cmd)} ${args.join(' ')}`.trim(),
  };
}

function parseTapSummary(tapText) {
  const normalized = String(tapText ?? '').replace(/\r\n/g, '\n');
  const tap = analyzeTapForSilentSkips(normalized);
  const sumNum = (re) => {
    let total = 0;
    const globalRe = new RegExp(re.source, 'gmi');
    let m;
    while ((m = globalRe.exec(normalized)) !== null) {
      total += Number(m[1]);
    }
    return total;
  };
  const totalTests = sumNum(/^\s*#\s*tests\s+(\d+)\s*$/);
  const passCount = sumNum(/^\s*#\s*pass\s+(\d+)\s*$/);
  const failCount = sumNum(/^\s*#\s*fail\s+(\d+)\s*$/);
  const skipCount = Math.max(tap.skippedCount, sumNum(/^\s*#\s*skipped\s+(\d+)\s*$/));
  const todoCount = Math.max(tap.todoCount, sumNum(/^\s*#\s*todo\s+(\d+)\s*$/));
  return {
    ok: tap.ok && failCount === 0 && skipCount === 0 && todoCount === 0,
    totalTests,
    passCount,
    failCount,
    skipCount,
    todoCount,
  };
}

function runTestSuiteFiles(files, { env = {} } = {}) {
  const existing = [];
  const missing = [];
  for (const rel of files) {
    if (fs.existsSync(path.join(ROOT, rel))) existing.push(rel);
    else missing.push(rel);
  }
  if (missing.length > 0) {
    return {
      status: 'FAIL',
      detail: `Missing required test file(s): ${missing.join(', ')}`,
      command: existing.join(', ') || files.join(', '),
      durationMs: 0,
      checksTotal: files.length,
      checksPassed: 0,
      checksFailed: missing.length,
      checksSkipped: 0,
    };
  }

  const tsxBin = resolveBin('tsx');
  const res = runCommand(tsxBin, ['--test', ...existing], { env });
  const tap = parseTapSummary(res.stdout);

  const checksTotal = Math.max(existing.length, tap.totalTests);
  const checksFailed = res.ok ? tap.failCount : Math.max(1, tap.failCount);
  const checksSkipped = tap.skipCount + tap.todoCount;
  const checksPassed =
    tap.passCount > 0 ? Math.min(checksTotal, tap.passCount) : Math.max(0, checksTotal - checksFailed - checksSkipped);

  if (!res.ok || checksFailed > 0) {
    const firstLine = res.combined.split(/\r?\n/).find((l) => l.trim().length > 0) ?? 'test suite failed';
    return {
      status: 'FAIL',
      detail: `${checksPassed}/${checksTotal} passed, ${checksFailed} failed (exit ${res.exitCode}): ${firstLine.slice(0, 110)}`,
      command: res.command,
      durationMs: res.durationMs,
      checksTotal,
      checksPassed,
      checksFailed,
      checksSkipped,
    };
  }

  if (!tap.ok || checksSkipped > 0) {
    return {
      status: 'SKIPPED',
      detail: `${checksPassed}/${checksTotal} passed, skipped=${tap.skipCount}, todo=${tap.todoCount} across ${existing.length} file(s)`,
      command: res.command,
      durationMs: res.durationMs,
      checksTotal,
      checksPassed,
      checksFailed: 0,
      checksSkipped,
    };
  }

  return {
    status: 'PASS',
    detail: `${checksPassed}/${checksTotal} test(s) passed cleanly across ${existing.length} file(s)`,
    command: res.command,
    durationMs: res.durationMs,
    checksTotal,
    checksPassed,
    checksFailed: 0,
    checksSkipped: 0,
  };
}

export function detectPlaywrightBrowserAvailable() {
  try {
    const pw = require('@playwright/test');
    const execPath = pw?.chromium?.executablePath?.();
    if (typeof execPath === 'string' && fs.existsSync(execPath)) {
      return { available: true, executablePath: execPath, reason: 'ok' };
    }
    return {
      available: false,
      executablePath: execPath ?? null,
      reason: `Playwright Chromium binary missing at ${execPath || 'unknown path'}`,
    };
  } catch (err) {
    return {
      available: false,
      executablePath: null,
      reason: err instanceof Error ? err.message : String(err),
    };
  }
}

export function collectLive19CatResults({ env = process.env } = {}) {
  const results = [];

  // 1. Smoke (tsc --noEmit + dist/index.html & dist/sw.js presence)
  {
    const tscBin = resolveBin('tsc');
    const tscRes = runCommand(tscBin, ['--noEmit']);
    const hasDistIndex = fs.existsSync(path.join(ROOT, 'dist', 'index.html'));
    const hasDistSw = fs.existsSync(path.join(ROOT, 'dist', 'sw.js'));
    if (!tscRes.ok) {
      results.push({
        category: 'Smoke',
        status: 'FAIL',
        detail: `tsc --noEmit failed (${tscRes.exitCode})`,
        command: tscRes.command,
        durationMs: tscRes.durationMs,
        checksTotal: 2,
        checksPassed: hasDistIndex && hasDistSw ? 1 : 0,
        checksFailed: 1,
        checksSkipped: 0,
      });
    } else if (!hasDistIndex || !hasDistSw) {
      results.push({
        category: 'Smoke',
        status: 'FAIL',
        detail: 'Built dist/index.html or dist/sw.js missing — run npm run build',
        command: tscRes.command,
        durationMs: tscRes.durationMs,
        checksTotal: 2,
        checksPassed: 1,
        checksFailed: 1,
        checksSkipped: 0,
      });
    } else {
      results.push({
        category: 'Smoke',
        status: 'PASS',
        detail: 'TypeScript 0 errors and built dist/ + dist/sw.js artifacts verified',
        command: tscRes.command,
        durationMs: tscRes.durationMs,
        checksTotal: 2,
        checksPassed: 2,
        checksFailed: 0,
        checksSkipped: 0,
      });
    }
  }

  // 2. Authentication
  results.push({
    category: 'Authentication',
    ...runTestSuiteFiles(['server/cookieSession.test.ts', 'server/adminMfa.test.ts']),
  });

  // 3. Authorization
  results.push({
    category: 'Authorization',
    ...runTestSuiteFiles(['server/v4ReportsExportsApi.test.ts', 'server/v4FinalWorkerOps.test.ts']),
  });

  // 4. Core Workflow
  results.push({
    category: 'Core Workflow',
    ...runTestSuiteFiles([
      'server/pilotGoldenPath.test.ts',
      'server/schedulingApi.test.ts',
      'server/standbyReplacementApi.test.ts',
    ]),
  });

  // 5. CRUD
  results.push({
    category: 'CRUD',
    ...runTestSuiteFiles(['server/pilotOps.test.ts', 'server/unifiedApprovalsApi.test.ts']),
  });

  // 6. Form Validation
  results.push({
    category: 'Form Validation',
    ...runTestSuiteFiles(['src/domain/domain.test.ts']),
  });

  // 7. Navigation (manifest integrity + 288-destination cross-slice strict reconciliation)
  {
    const manifestRes = runTestSuiteFiles(['src/navigation/manifest.test.ts']);
    const reconRes = runCommand(process.execPath, [
      path.join(ROOT, 'scripts', 'check-all-slices-reconciliation.mjs'),
      '--strict',
    ]);
    const totalMs = manifestRes.durationMs + reconRes.durationMs;
    if (manifestRes.status !== 'PASS') {
      results.push({
        category: 'Navigation',
        status: 'FAIL',
        detail: `manifest.test.ts failed: ${manifestRes.detail}`,
        command: manifestRes.command,
        durationMs: totalMs,
      });
    } else if (!reconRes.ok) {
      const coveredMatch = reconRes.combined.match(/Covered Unique IDs:\s*(\d+\s*\/\s*\d+)/);
      const uncoveredMatch = reconRes.combined.match(/Uncovered IDs:\s*(\d+)/);
      const collisionMatch = reconRes.combined.match(/Duplicate Collisions:\s*(\d+)/);
      const collisions = collisionMatch ? Number(collisionMatch[1]) : 0;
      const uncovered = uncoveredMatch ? Number(uncoveredMatch[1]) : 0;
      results.push({
        category: 'Navigation',
        status: collisions > 0 ? 'FAIL' : 'UNVERIFIED',
        detail: `Manifest tests passed (${manifestRes.detail}), cross-slice reconciliation incomplete (${coveredMatch ? coveredMatch[1] : 'partial'}, uncovered=${uncovered}, collisions=${collisions})`,
        command: reconRes.command,
        durationMs: totalMs,
        checksTotal: 2,
        checksPassed: 1,
        checksFailed: collisions > 0 ? 1 : 0,
        checksSkipped: 0,
      });
    } else {
      results.push({
        category: 'Navigation',
        status: 'PASS',
        detail: `Manifest tests + 288/288 strict slice reconciliation passed (${manifestRes.detail})`,
        command: reconRes.command,
        durationMs: totalMs,
        checksTotal: 2,
        checksPassed: 2,
        checksFailed: 0,
        checksSkipped: 0,
      });
    }
  }

  // 8. UI (Light Mode, token purity, touch-target ratchet + live browser UI status)
  {
    const uiRes = runCommand(process.execPath, [
      path.join(ROOT, 'scripts', 'check-ui-rollout-gates.mjs'),
    ]);
    const browserInfo = detectPlaywrightBrowserAvailable();
    if (!uiRes.ok) {
      results.push({
        category: 'UI',
        status: 'FAIL',
        detail: `check-ui-rollout-gates.mjs exited ${uiRes.exitCode}`,
        command: uiRes.command,
        durationMs: uiRes.durationMs,
        checksTotal: 2,
        checksPassed: 0,
        checksFailed: 1,
        checksSkipped: 0,
      });
    } else if (!browserInfo.available) {
      results.push({
        category: 'UI',
        status: 'UNVERIFIED',
        detail: `Static UI ratchet passed, but live DOM rendering cannot be verified (${browserInfo.reason})`,
        command: uiRes.command,
        durationMs: uiRes.durationMs,
        checksTotal: 2,
        checksPassed: 1,
        checksFailed: 0,
        checksSkipped: 0,
      });
    } else {
      results.push({
        category: 'UI',
        status: 'PASS',
        detail: 'Static UI Light Mode/token/ratchet gates passed and Playwright Chromium available',
        command: uiRes.command,
        durationMs: uiRes.durationMs,
        checksTotal: 2,
        checksPassed: 2,
        checksFailed: 0,
        checksSkipped: 0,
      });
    }
  }

  // 9. API Integration
  results.push({
    category: 'API Integration',
    ...runTestSuiteFiles(['server/integrations.test.ts', 'server/attendanceCoverageApi.test.ts']),
  });

  // 10. Database Integration (MUST report SKIPPED when DATABASE_URL is unset)
  {
    const dbUrl = (env.DATABASE_URL ?? '').trim();
    const pgScriptRes = runCommand(process.execPath, [
      path.join(ROOT, 'scripts', 'verify-isolated-pg16.mjs'),
    ]);
    if (!dbUrl || /\bSKIPPED\b/.test(pgScriptRes.combined)) {
      results.push({
        category: 'Database Integration',
        status: 'SKIPPED',
        detail: 'DATABASE_URL is not set — live PostgreSQL 16 + FORCE RLS + app_runtime tests were skipped',
        command: pgScriptRes.command,
        durationMs: pgScriptRes.durationMs,
        checksTotal: 2,
        checksPassed: 0,
        checksFailed: 0,
        checksSkipped: 2,
      });
    } else if (!pgScriptRes.ok) {
      results.push({
        category: 'Database Integration',
        status: 'FAIL',
        detail: `verify-isolated-pg16.mjs exited ${pgScriptRes.exitCode}`,
        command: pgScriptRes.command,
        durationMs: pgScriptRes.durationMs,
      });
    } else {
      const pgInt = runTestSuiteFiles(['server/pg.integration.test.ts']);
      results.push({
        category: 'Database Integration',
        status: pgInt.status,
        detail: `PG16 slices OK + ${pgInt.detail}`,
        command: `${pgScriptRes.command} && ${pgInt.command}`,
        durationMs: pgScriptRes.durationMs + pgInt.durationMs,
        checksTotal: 1 + pgInt.checksTotal,
        checksPassed: 1 + pgInt.checksPassed,
        checksFailed: pgInt.checksFailed,
        checksSkipped: pgInt.checksSkipped,
      });
    }
  }

  // 11. Notification
  results.push({
    category: 'Notification',
    ...runTestSuiteFiles(['server/whatsapp.test.ts', 'server/waveK.test.ts']),
  });

  // 12. Error Handling
  results.push({
    category: 'Error Handling',
    ...runTestSuiteFiles(['server/waveD.test.ts', 'server/waveF.test.ts']),
  });

  // 13. Recovery
  results.push({
    category: 'Recovery',
    ...runTestSuiteFiles(['server/standbyCalloutsMigration.test.ts', 'server/waveB.test.ts']),
  });

  // 14. Security
  {
    const secScript = runCommand(process.execPath, [path.join(ROOT, 'scripts', 'check-secrets.mjs')]);
    const secTests = runTestSuiteFiles(['server/securityProviderPipelineMigration.test.ts']);
    const totalMs = secScript.durationMs + secTests.durationMs;
    if (!secScript.ok) {
      const firstErr =
        secScript.combined
          .split(/\r?\n/)
          .find((l) => l.includes('['))
          ?.trim() ?? `check-secrets.mjs exited ${secScript.exitCode}`;
      results.push({
        category: 'Security',
        status: 'FAIL',
        detail: `check-secrets.mjs failed: ${firstErr.slice(0, 140)}`,
        command: secScript.command,
        durationMs: totalMs,
        checksTotal: 1 + secTests.checksTotal,
        checksPassed: secTests.status === 'PASS' ? secTests.checksPassed : 0,
        checksFailed: 1 + secTests.checksFailed,
        checksSkipped: secTests.checksSkipped,
      });
    } else if (secTests.status !== 'PASS') {
      results.push({
        category: 'Security',
        status: secTests.status,
        detail: secTests.detail,
        command: secTests.command,
        durationMs: totalMs,
      });
    } else {
      results.push({
        category: 'Security',
        status: 'PASS',
        detail: `check-secrets.mjs clean + ${secTests.detail}`,
        command: `${secScript.command} && ${secTests.command}`,
        durationMs: totalMs,
        checksTotal: 1 + secTests.checksTotal,
        checksPassed: 1 + secTests.checksPassed,
        checksFailed: 0,
        checksSkipped: 0,
      });
    }
  }

  // 15. Compatibility (390x844 mobile + 1440x900 desktop live Playwright matrix)
  {
    const browserInfo = detectPlaywrightBrowserAvailable();
    if (!browserInfo.available) {
      results.push({
        category: 'Compatibility',
        status: 'UNVERIFIED',
        detail: `Cannot execute 390x844 & 1440x900 browser matrix: ${browserInfo.reason}`,
        command: 'npx playwright test e2e/v4-19cat-accessibility-compat.spec.ts --grep @compat',
        durationMs: 0,
        checksTotal: 2,
        checksPassed: 0,
        checksFailed: 0,
        checksSkipped: 0,
      });
    } else {
      const pwBin = resolveBin('playwright');
      const pwRes = runCommand(
        pwBin,
        ['test', 'e2e/v4-19cat-accessibility-compat.spec.ts', '--grep', '@compat', '--reporter=list'],
        { timeoutMs: 120_000 }
      );
      results.push({
        category: 'Compatibility',
        status: pwRes.ok ? 'PASS' : 'FAIL',
        detail: pwRes.ok
          ? 'Playwright 390x844 & 1440x900 compatibility checks passed'
          : `Playwright @compat failed (exit ${pwRes.exitCode})`,
        command: pwRes.command,
        durationMs: pwRes.durationMs,
        checksTotal: 2,
        checksPassed: pwRes.ok ? 2 : 0,
        checksFailed: pwRes.ok ? 0 : 1,
        checksSkipped: 0,
      });
    }
  }

  // 16. Accessibility (WCAG 2.1 AA landmarks, focus-visible, alert/status, 44px touch targets)
  {
    const browserInfo = detectPlaywrightBrowserAvailable();
    if (!browserInfo.available) {
      results.push({
        category: 'Accessibility',
        status: 'UNVERIFIED',
        detail: `Cannot run live DOM accessibility & axe-core suite: ${browserInfo.reason}`,
        command: 'npx playwright test e2e/v4-19cat-accessibility-compat.spec.ts --grep @a11y',
        durationMs: 0,
        checksTotal: 2,
        checksPassed: 0,
        checksFailed: 0,
        checksSkipped: 0,
      });
    } else {
      const pwBin = resolveBin('playwright');
      const pwRes = runCommand(
        pwBin,
        ['test', 'e2e/v4-19cat-accessibility-compat.spec.ts', '--grep', '@a11y', '--reporter=list'],
        { timeoutMs: 120_000 }
      );
      results.push({
        category: 'Accessibility',
        status: pwRes.ok ? 'PASS' : 'FAIL',
        detail: pwRes.ok
          ? 'Playwright WCAG 2.1 AA accessibility checks passed'
          : `Playwright @a11y failed (exit ${pwRes.exitCode})`,
        command: pwRes.command,
        durationMs: pwRes.durationMs,
        checksTotal: 2,
        checksPassed: pwRes.ok ? 2 : 0,
        checksFailed: pwRes.ok ? 0 : 1,
        checksSkipped: 0,
      });
    }
  }

  // 17. Localization (EN / TE / HI parity + pending public copy)
  {
    const tsxBin = resolveBin('tsx');
    const started = Date.now();
    const inlineCheck = runCommand(tsxBin, [
      '-e',
      [
        "import { en } from './src/i18n/en.ts';",
        "import { te } from './src/i18n/te.ts';",
        "import { hi } from './src/i18n/hi.ts';",
        "import { V4_PUBLIC_DESTINATIONS, PUBLIC_CHROME_COPY } from './src/i18n/v4PublicCopy.ts';",
        'const enK = Object.keys(en).sort().join("|");',
        'if (Object.keys(te).sort().join("|") !== enK || Object.keys(hi).sort().join("|") !== enK) process.exit(2);',
        'if (V4_PUBLIC_DESTINATIONS.length !== 33) process.exit(3);',
        'const cEn = Object.keys(PUBLIC_CHROME_COPY.en).sort().join("|");',
        'if (Object.keys(PUBLIC_CHROME_COPY.te).sort().join("|") !== cEn || Object.keys(PUBLIC_CHROME_COPY.hi).sort().join("|") !== cEn) process.exit(4);',
        'console.log("L10N_OK", Object.keys(en).length, V4_PUBLIC_DESTINATIONS.length);',
      ].join(' '),
    ]);
    const bpRes = runCommand(process.execPath, [
      path.join(ROOT, 'scripts', 'check-pending-blueprints.mjs'),
    ]);
    const durationMs = Date.now() - started;
    if (inlineCheck.ok && bpRes.ok) {
      results.push({
        category: 'Localization',
        status: 'PASS',
        detail: `Complete EN/TE/HI parity verified across core + 33 PUBLIC + 233 pending entries`,
        command: inlineCheck.command,
        durationMs,
        checksTotal: 2,
        checksPassed: 2,
        checksFailed: 0,
        checksSkipped: 0,
      });
    } else {
      results.push({
        category: 'Localization',
        status: 'FAIL',
        detail: `Localization parity check failed (tsx=${inlineCheck.exitCode}, bp=${bpRes.exitCode})`,
        command: inlineCheck.command,
        durationMs,
        checksTotal: 2,
        checksPassed: (inlineCheck.ok ? 1 : 0) + (bpRes.ok ? 1 : 0),
        checksFailed: (inlineCheck.ok ? 0 : 1) + (bpRes.ok ? 0 : 1),
        checksSkipped: 0,
      });
    }
  }

  // 18. Regression
  {
    const hardRes = runCommand(process.execPath, [
      '--test',
      path.join(ROOT, 'scripts', 'check-isolated-hardening.test.mjs'),
    ]);
    const hardTap = parseTapSummary(hardRes.stdout);
    const primRes = runTestSuiteFiles(['src/ui/v3Primitives.test.ts']);
    const totalMs = hardRes.durationMs + primRes.durationMs;
    if (hardRes.ok && hardTap.ok && primRes.status === 'PASS') {
      const hardPassed = hardTap.passCount || hardTap.totalTests || 1;
      const hardTotal = hardTap.totalTests || 1;
      results.push({
        category: 'Regression',
        status: 'PASS',
        detail: `Hardening regression (${hardPassed}/${hardTotal} tests) + v3Primitives (${primRes.checksPassed}/${primRes.checksTotal} tests) passed cleanly`,
        command: `${hardRes.command} && ${primRes.command}`,
        durationMs: totalMs,
        checksTotal: hardTotal + primRes.checksTotal,
        checksPassed: hardPassed + primRes.checksPassed,
        checksFailed: 0,
        checksSkipped: 0,
      });
    } else {
      results.push({
        category: 'Regression',
        status: !hardTap.ok || primRes.status === 'SKIPPED' ? 'SKIPPED' : 'FAIL',
        detail: `Regression checks failed or skipped (hardening=${hardRes.exitCode}, primitives=${primRes.status})`,
        command: hardRes.command,
        durationMs: totalMs,
        checksTotal: (hardTap.totalTests || 1) + primRes.checksTotal,
        checksPassed: (hardTap.passCount || 0) + primRes.checksPassed,
        checksFailed: hardTap.failCount + primRes.checksFailed,
        checksSkipped: hardTap.skipCount + hardTap.todoCount + primRes.checksSkipped,
      });
    }
  }

  // 19. Performance (bundle gzipped budgets against baseline + web-vitals hookup)
  {
    const started = Date.now();
    const uiGate = runCommand(process.execPath, [
      path.join(ROOT, 'scripts', 'check-ui-rollout-gates.mjs'),
    ]);
    const mainSrc = fs.existsSync(path.join(ROOT, 'src', 'main.tsx'))
      ? fs.readFileSync(path.join(ROOT, 'src', 'main.tsx'), 'utf8')
      : '';
    const appSrc = fs.existsSync(path.join(ROOT, 'src', 'App.tsx'))
      ? fs.readFileSync(path.join(ROOT, 'src', 'App.tsx'), 'utf8')
      : '';
    const pkgJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    const hasWebVitalsDep = Boolean(pkgJson.dependencies?.['web-vitals']);
    const hasWebVitalsHook = /web-vitals|onCLS|onLCP|onINP/i.test(`${mainSrc}\n${appSrc}`);
    const bundleOk = uiGate.ok && /RATCHET GATE:\s*PASS/.test(uiGate.stdout);
    const durationMs = Date.now() - started;

    if (bundleOk && hasWebVitalsDep) {
      const bundleLine =
        uiGate.stdout.split(/\r?\n/).find((l) => l.startsWith('Bundle (gzipped):')) ??
        'Bundle gzip budget verified';
      results.push({
        category: 'Performance',
        status: 'PASS',
        detail: `${bundleLine}; web-vitals dep present (${hasWebVitalsHook ? 'runtime hook wired' : 'dep available'})`,
        command: uiGate.command,
        durationMs,
        checksTotal: 2,
        checksPassed: 2,
        checksFailed: 0,
        checksSkipped: 0,
      });
    } else {
      results.push({
        category: 'Performance',
        status: 'FAIL',
        detail: `Performance budget check failed (bundleOk=${bundleOk}, hasWebVitalsDep=${hasWebVitalsDep})`,
        command: uiGate.command,
        durationMs,
        checksTotal: 2,
        checksPassed: (bundleOk ? 1 : 0) + (hasWebVitalsDep ? 1 : 0),
        checksFailed: (bundleOk ? 0 : 1) + (hasWebVitalsDep ? 0 : 1),
        checksSkipped: 0,
      });
    }
  }

  return results;
}

function parseArgs(argv) {
  let strict = false;
  let jsonOut = null;
  let inputJson = null;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--strict') {
      strict = true;
    } else if (arg === '--json') {
      jsonOut = argv[++i] ?? null;
      if (!jsonOut) throw new Error('--json requires a file path');
    } else if (arg.startsWith('--json=')) {
      jsonOut = arg.slice('--json='.length);
    } else if (arg === '--input') {
      inputJson = argv[++i] ?? null;
      if (!inputJson) throw new Error('--input requires a file path');
    } else if (arg.startsWith('--input=')) {
      inputJson = arg.slice('--input='.length);
    } else if (arg === '--help' || arg === '-h') {
      help = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return { strict, jsonOut, inputJson, help };
}

function printReport(report) {
  console.log('=== 19-CATEGORY BRUTAL 100.00% / 10/10 RELEASE GATE ===');
  for (const cat of report.categories) {
    const idx = String(cat.index).padStart(2, ' ');
    const badge = cat.status.padEnd(10, ' ');
    const name = cat.category.padEnd(22, ' ');
    console.log(`  ${idx}. [${badge}] ${name} | ${cat.detail}`);
  }
  console.log('------------------------------------------------------------------------');
  console.log(
    `Categories: ${report.summary.passed}/${report.summary.totalCategories} PASS, ${report.summary.failed} FAIL, ${report.summary.skipped} SKIPPED, ${report.summary.unverified} UNVERIFIED`
  );
  console.log(
    `Checks:     ${report.summary.checksPassed}/${report.summary.checksTotal} PASS (passRate=${report.summary.passRate.toFixed(2)}%)`
  );
  console.log(
    `Verdict:    ${report.strictVerdict} (mode=${report.strict ? 'STRICT' : 'AUDIT'}; 100.00% with 0 fail/skip/unverified required)`
  );
}

const isDirectEntry =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectEntry) {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`19-CAT GATE CLI ERROR: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }

  if (opts.help) {
    console.log(
      'Usage: node scripts/run-19cat-gate.mjs [--strict] [--json <output.json>] [--input <input.json>]'
    );
    process.exit(0);
  }

  let reportInput;
  if (opts.inputJson) {
    try {
      const resolvedInput = path.resolve(process.cwd(), opts.inputJson);
      reportInput = JSON.parse(fs.readFileSync(resolvedInput, 'utf8'));
    } catch (err) {
      console.error(
        `19-CAT GATE INPUT ERROR: failed to read ${opts.inputJson}: ${err instanceof Error ? err.message : String(err)}`
      );
      process.exit(1);
    }
  } else {
    reportInput = collectLive19CatResults();
  }

  const report = evaluate19CatReport(reportInput, { strict: opts.strict });

  if (opts.jsonOut) {
    const outPath = path.resolve(process.cwd(), opts.jsonOut);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  }

  printReport(report);
  process.exit(report.exitCode);
}
