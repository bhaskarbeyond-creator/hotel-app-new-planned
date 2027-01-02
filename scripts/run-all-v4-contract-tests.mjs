#!/usr/bin/env node
/**
 * Unified V4 Contract Test Gate Runner & Strict Skip Verifier (`PACK-W49`).
 *
 * Zero external dependencies — Node built-ins only.
 * Discovers and executes all `server/v4*.test.ts` suites, enforces:
 *   - 0 failures, 0 cancelled, 0 todos
 *   - strict allowlisted-only skips (exit 1 on any unallowlisted skip)
 *   - tamper-evident SHA-256 canonical JSON digest (`summarySha256`)
 *
 * Usage:
 *   node scripts/run-all-v4-contract-tests.mjs [--root <dir>] [--allow-skip <testName>]
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = path.resolve(__dirname, '..');

function canonicalizeValue(val) {
  if (Array.isArray(val)) {
    return val.map((item) => canonicalizeValue(item));
  }
  if (val && typeof val === 'object') {
    const out = {};
    for (const key of Object.keys(val).sort()) {
      out[key] = canonicalizeValue(val[key]);
    }
    return out;
  }
  return val;
}

export function computeGateSummarySha256(summaryWithoutDigest) {
  const { summarySha256: _ignored, digestAlgorithm: _algIgnored, ...body } =
    summaryWithoutDigest;
  const canonical = JSON.stringify(canonicalizeValue(body));
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export function verifyGateSummaryDigest(summary) {
  if (!summary || typeof summary !== 'object' || typeof summary.summarySha256 !== 'string') {
    return false;
  }
  if (!/^[a-f0-9]{64}$/i.test(summary.summarySha256)) {
    return false;
  }
  const expectedHex = computeGateSummarySha256(summary);
  const actualBuf = Buffer.from(summary.summarySha256.toLowerCase(), 'hex');
  const expectedBuf = Buffer.from(expectedHex.toLowerCase(), 'hex');
  if (actualBuf.length !== expectedBuf.length) {
    return false;
  }
  return timingSafeEqual(actualBuf, expectedBuf);
}

/**
 * Discovers all `server/v4*.test.ts` suites sorted deterministically.
 */
export function discoverV4ContractTests(rootDir = DEFAULT_ROOT, excludeSuites = []) {
  const serverDir = path.join(rootDir, 'server');
  if (!fs.existsSync(serverDir)) {
    return [];
  }
  const excludedSet = new Set(
    excludeSuites.map((p) => p.replaceAll(path.sep, '/'))
  );

  return fs
    .readdirSync(serverDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /^v4.*\.test\.ts$/.test(entry.name))
    .map((entry) => `server/${entry.name}`)
    .filter((relPath) => !excludedSet.has(relPath))
    .sort();
}

export function parseTapOutput(tapText) {
  const lines = String(tapText || '').split(/\r?\n/);
  const counts = {
    tests: 0,
    pass: 0,
    fail: 0,
    cancelled: 0,
    skipped: 0,
    todo: 0,
  };
  const skippedTests = [];
  const todoTests = [];
  const failedTests = [];

  for (const line of lines) {
    const trimmed = line.trim();
    const countMatch = trimmed.match(/^#\s+(tests|pass|fail|cancelled|skipped|todo)\s+(\d+)$/);
    if (countMatch) {
      counts[countMatch[1]] = Number(countMatch[2]);
      continue;
    }

    const tapCase = trimmed.match(/^(ok|not ok)\s+\d+\s+-\s+(.+)$/);
    if (!tapCase) continue;
    const status = tapCase[1];
    const desc = tapCase[2];

    const skipMarker = desc.match(/^(.*?)\s+#\s*SKIP(?:\b.*)?$/i);
    if (status === 'ok' && skipMarker) {
      skippedTests.push(skipMarker[1].trim());
      continue;
    }

    const todoMarker = desc.match(/^(.*?)\s+#\s*TODO(?:\b.*)?$/i);
    if (todoMarker) {
      todoTests.push(todoMarker[1].trim());
      continue;
    }

    if (status === 'not ok') {
      failedTests.push(desc.trim());
    }
  }

  return {
    ...counts,
    skippedTests,
    todoTests,
    failedTests,
  };
}

export function runAllV4ContractTests(options = {}) {
  const rootDir = path.resolve(options.rootDir || DEFAULT_ROOT);
  const excludeSuites = Array.isArray(options.excludeSuites) ? options.excludeSuites : [];
  const allowlistedSkips = Array.isArray(options.allowlistedSkips)
    ? [...options.allowlistedSkips]
    : [];
  const allowSet = new Set(allowlistedSkips);
  const suites = discoverV4ContractTests(rootDir, excludeSuites);

  const startedMs = Date.now();
  const failureReasons = [];

  let parsed = {
    tests: 0,
    pass: 0,
    fail: 0,
    cancelled: 0,
    skipped: 0,
    todo: 0,
    skippedTests: [],
    todoTests: [],
    failedTests: [],
  };
  let childExitCode = 1;
  let stdout = '';
  let stderr = '';

  if (suites.length === 0) {
    failureReasons.push('NO_V4_CONTRACT_TESTS_FOUND');
  } else {
    const childEnv = {
      ...process.env,
      ...(options.env || {}),
      V4_GATE_RUNNER_CHILD: '1',
    };
    delete childEnv.NODE_TEST_CONTEXT;

    let tsxLoader = 'tsx';
    try {
      tsxLoader = import.meta.resolve('tsx');
    } catch {
      tsxLoader = 'tsx';
    }

    const proc = spawnSync(
      process.execPath,
      ['--import', tsxLoader, '--test', '--test-reporter=tap', ...suites],
      {
        cwd: rootDir,
        encoding: 'utf8',
        env: childEnv,
        maxBuffer: 16 * 1024 * 1024,
      }
    );

    childExitCode = proc.status ?? 1;
    stdout = proc.stdout || '';
    stderr = proc.stderr || '';
    if (proc.error) {
      failureReasons.push(`SPAWN_ERROR:${proc.error.message}`);
    }
    parsed = parseTapOutput(stdout);
  }

  const durationMs = Math.max(0, Date.now() - startedMs);

  const unallowlistedSkips = parsed.skippedTests.filter((name) => !allowSet.has(name));
  if (parsed.fail > 0 || parsed.failedTests.length > 0) {
    failureReasons.push(`TEST_FAILURES:${parsed.fail}`);
  }
  if (parsed.cancelled > 0) {
    failureReasons.push(`TEST_CANCELLED:${parsed.cancelled}`);
  }
  if (parsed.todo > 0 || parsed.todoTests.length > 0) {
    failureReasons.push(`TODO_TESTS_FORBIDDEN:${parsed.todo}`);
  }
  if (unallowlistedSkips.length > 0) {
    failureReasons.push(`UNALLOWLISTED_SKIPS:${unallowlistedSkips.join(' | ')}`);
  } else if (parsed.skipped > parsed.skippedTests.length) {
    failureReasons.push(
      `UNTRACKED_SUBTEST_SKIPS:${parsed.skipped - parsed.skippedTests.length}`
    );
  }
  if (parsed.tests === 0) {
    failureReasons.push('ZERO_TESTS_EXECUTED');
  }
  if (childExitCode !== 0) {
    failureReasons.push(`CHILD_EXIT_CODE:${childExitCode}`);
  }

  const baseSummary = {
    ok: failureReasons.length === 0,
    rootDir,
    suiteCount: suites.length,
    suites,
    tests: parsed.tests,
    pass: parsed.pass,
    fail: parsed.fail,
    skipped: parsed.skipped,
    todo: parsed.todo,
    cancelled: parsed.cancelled,
    durationMs,
    allowlistedSkips,
    skippedTests: parsed.skippedTests,
    unallowlistedSkips,
    // Diagnostics, not gating: a red gate used to print only `TEST_FAILURES:24`, which is undiagnosable
    // in a CI log. These names come from the same TAP parse that produced `fail`, so they cannot disagree
    // with the counters, and adding a field cannot weaken a check (v4GateRunner's tamper test only proves
    // that changing a counter invalidates summarySha256).
    failedTests: parsed.failedTests,
    failureReasons,
    checkedAt: new Date().toISOString(),
  };

  const summarySha256 = computeGateSummarySha256(baseSummary);

  return {
    summary: {
      ...baseSummary,
      digestAlgorithm: 'sha256',
      summarySha256,
    },
    stdout,
    stderr,
  };
}

export function parseGateRunnerArgs(argv) {
  let rootDir = DEFAULT_ROOT;
  const allowlistedSkips = [];
  const excludeSuites = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--root' && i + 1 < argv.length) {
      rootDir = path.resolve(argv[i + 1]);
      i += 1;
    } else if (arg === '--allow-skip' && i + 1 < argv.length) {
      allowlistedSkips.push(argv[i + 1]);
      i += 1;
    } else if (arg === '--exclude' && i + 1 < argv.length) {
      excludeSuites.push(argv[i + 1]);
      i += 1;
    }
  }

  return { rootDir, allowlistedSkips, excludeSuites };
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  const cliArgs = parseGateRunnerArgs(process.argv.slice(2));
  const { summary } = runAllV4ContractTests(cliArgs);
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  if (!summary.ok) {
    process.exit(1);
  }
}
