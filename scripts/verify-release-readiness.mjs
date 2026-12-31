#!/usr/bin/env node
/**
 * Automated Release-Readiness Gate CLI (PACK-W32).
 *
 * Zero external dependencies — Node built-ins only.
 * Verifies:
 *   1. `package-lock.json` integrity & presence.
 *   2. Zero hardcoded `dark:*` classes in `src/views/*.tsx` & `src/components/*.tsx`.
 *   3. Zero legacy city-pilot branding strings in `src/`.
 *   4. Honest non-live DBT disclosure check (never claims live bank settlement without configured keys).
 *
 * Usage:
 *   node scripts/verify-release-readiness.mjs [--root <dir>] [--expected-lockfile-sha256 <hex>]
 *
 * Exits 0 ONLY when ALL checks pass; exits 1 otherwise. Prints crisp JSON summary.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = path.resolve(__dirname, '..');

const RAZORPAYX_DBT_ENV_KEYS = [
  'RAZORPAYX_KEY_ID',
  'RAZORPAYX_KEY_SECRET',
  'RAZORPAYX_ACCOUNT_NUMBER',
];

const PLACEHOLDER_RE =
  /^(?:changeme|change-me|change_me|replace_me|replace-me|placeholder|todo|tbd|none|null|undefined|dummy.*|mock.*|fake.*|sample.*|example.*|your_.*|your-.*|test_.*|test-.*|disabled|unconfigured|unset|x{3,}|\*+|<[^>]+>|\$\{[^}]+\}|\{\{[^}]+\}\})$/i;

const DARK_CLASS_RE = new RegExp(`(?:^|[\\s"'\`])${'da'}rk:[a-zA-Z0-9_[\\]#/.-]+`);
const VIZAG_PILOT_RE = new RegExp(['vizag', 'pilot'].join('\\s+'), 'i');
const LIVE_DBT_FLAG_RE = /\b(?:liveSettled|liveBankSettlement|dbtLive)\s*:\s*true\b/;
const LIVE_DBT_PHRASE_RE =
  /\blive\s+(?:bank\s+(?:settlement|payout|balance|transfer)s?|dbt(?:\s+(?:settlement|payout|rail|transfer)s?)?)\b/i;
const HONEST_NON_LIVE_QUALIFIER_RE =
  /\b(?:disabled|pending|not\s+connected|not\s+live|no\s+live|sandbox|non-live|not\s+configured|unconfigured|requires?|503|false|never|without\s+configured|never\s+claims?|fail[- ]closed)\b/i;

const SRC_SCAN_EXTS = new Set(['.ts', '.tsx', '.css', '.html', '.js', '.jsx', '.mjs', '.json']);

function relPath(rootDir, targetPath) {
  return path.relative(rootDir, targetPath).replaceAll(path.sep, '/');
}

function walkFiles(dirPath, filterFn) {
  const results = [];
  if (!fs.existsSync(dirPath)) return results;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full, filterFn));
    } else if (entry.isFile() && filterFn(full, entry.name)) {
      results.push(full);
    }
  }
  return results.sort();
}

function isTestFileName(name) {
  return /\.test\.[cm]?[jt]sx?$/.test(name) || /\.spec\.[cm]?[jt]sx?$/.test(name);
}

function isNonPlaceholderEnv(val) {
  if (typeof val !== 'string') return false;
  const trimmed = val.trim();
  if (!trimmed) return false;
  return !PLACEHOLDER_RE.test(trimmed);
}

export function isRazorpayxDbtConfigured(env = process.env) {
  return RAZORPAYX_DBT_ENV_KEYS.every((key) => isNonPlaceholderEnv(env[key]));
}

function checkPackageLock(rootDir, expectedSha256) {
  const lockPath = path.join(rootDir, 'package-lock.json');
  const errors = [];

  if (!fs.existsSync(lockPath)) {
    errors.push('package-lock.json is missing');
    return {
      ok: false,
      present: false,
      sha256: null,
      lockfileVersion: null,
      packageCount: 0,
      errors,
    };
  }

  let stat;
  try {
    stat = fs.statSync(lockPath);
  } catch (err) {
    errors.push(`Unable to stat package-lock.json: ${err instanceof Error ? err.message : String(err)}`);
    return {
      ok: false,
      present: false,
      sha256: null,
      lockfileVersion: null,
      packageCount: 0,
      errors,
    };
  }

  if (!stat.isFile() || stat.size === 0) {
    errors.push('package-lock.json is empty or not a regular file');
    return {
      ok: false,
      present: true,
      sha256: null,
      lockfileVersion: null,
      packageCount: 0,
      errors,
    };
  }

  const rawText = fs.readFileSync(lockPath, 'utf8');
  const normalized = rawText.replace(/\r\n/g, '\n');
  const sha256 = createHash('sha256').update(normalized, 'utf8').digest('hex');

  let parsed = null;
  let lockfileVersion = null;
  let packageCount = 0;

  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    errors.push(`package-lock.json is invalid JSON: ${err instanceof Error ? err.message : String(err)}`);
  }

  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    if (typeof parsed.name !== 'string' || parsed.name.trim().length === 0) {
      errors.push('package-lock.json missing non-empty name');
    }
    if (typeof parsed.lockfileVersion !== 'number' || parsed.lockfileVersion < 2) {
      errors.push('package-lock.json lockfileVersion must be a number >= 2');
    } else {
      lockfileVersion = parsed.lockfileVersion;
    }
    if (!parsed.packages || typeof parsed.packages !== 'object' || Array.isArray(parsed.packages)) {
      errors.push('package-lock.json missing packages map');
    } else {
      packageCount = Object.keys(parsed.packages).length;
      if (packageCount === 0) {
        errors.push('package-lock.json packages map is empty');
      }
    }
  } else if (parsed !== null) {
    errors.push('package-lock.json root must be a JSON object');
  }

  if (typeof expectedSha256 === 'string' && expectedSha256.trim().length > 0) {
    const normalizedExpected = expectedSha256.trim().toLowerCase();
    if (sha256 !== normalizedExpected) {
      errors.push(`package-lock.json sha256 mismatch (expected ${normalizedExpected}, got ${sha256})`);
    }
  }

  return {
    ok: errors.length === 0,
    present: true,
    sha256,
    lockfileVersion,
    packageCount,
    errors,
  };
}

function checkDarkModeBan(rootDir) {
  const dirs = [path.join(rootDir, 'src', 'views'), path.join(rootDir, 'src', 'components')];
  const files = dirs.flatMap((dir) =>
    walkFiles(dir, (_full, name) => name.endsWith('.tsx') && !isTestFileName(name))
  );

  const violations = [];
  for (const file of files) {
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    for (let idx = 0; idx < lines.length; idx += 1) {
      const m = lines[idx].match(DARK_CLASS_RE);
      if (m) {
        violations.push({
          file: relPath(rootDir, file),
          line: idx + 1,
          match: m[0].trim(),
        });
      }
    }
  }

  return {
    ok: violations.length === 0,
    scannedFiles: files.length,
    violations,
  };
}

function checkVizagPilotBan(rootDir) {
  const srcDir = path.join(rootDir, 'src');
  const files = walkFiles(
    srcDir,
    (_full, name) => SRC_SCAN_EXTS.has(path.extname(name).toLowerCase()) && !isTestFileName(name)
  );

  const violations = [];
  for (const file of files) {
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    for (let idx = 0; idx < lines.length; idx += 1) {
      if (VIZAG_PILOT_RE.test(lines[idx])) {
        violations.push({
          file: relPath(rootDir, file),
          line: idx + 1,
        });
      }
    }
  }

  return {
    ok: violations.length === 0,
    scannedFiles: files.length,
    violations,
  };
}

function checkHonestDbtDisclosure(rootDir, env) {
  const razorpayxDbtConfigured = isRazorpayxDbtConfigured(env);
  const dirs = [path.join(rootDir, 'src'), path.join(rootDir, 'server')];
  const files = dirs.flatMap((dir) =>
    walkFiles(
      dir,
      (_full, name) =>
        (name.endsWith('.ts') || name.endsWith('.tsx')) && !isTestFileName(name)
    )
  );

  const violations = [];
  let qualifiedMentions = 0;

  if (!razorpayxDbtConfigured) {
    for (const file of files) {
      const rPath = relPath(rootDir, file);
      const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);

      for (let idx = 0; idx < lines.length; idx += 1) {
        const line = lines[idx];
        const prevLine = idx > 0 ? lines[idx - 1] : '';
        const nextLine = idx + 1 < lines.length ? lines[idx + 1] : '';
        const contextWindow = `${prevLine} ${line} ${nextLine}`;

        if (LIVE_DBT_FLAG_RE.test(line)) {
          violations.push({
            file: rPath,
            line: idx + 1,
            reason: 'LIVE_DBT_BOOLEAN_TRUE_WITHOUT_CONFIGURED_KEYS',
          });
        }

        if (LIVE_DBT_PHRASE_RE.test(line)) {
          if (HONEST_NON_LIVE_QUALIFIER_RE.test(contextWindow)) {
            qualifiedMentions += 1;
          } else {
            violations.push({
              file: rPath,
              line: idx + 1,
              reason: 'UNQUALIFIED_LIVE_DBT_CLAIM_WITHOUT_CONFIGURED_KEYS',
            });
          }
        }
      }
    }
  }

  return {
    ok: violations.length === 0,
    razorpayxDbtConfigured,
    scannedFiles: files.length,
    qualifiedMentions,
    violations,
  };
}

export function evaluateReleaseReadiness(options = {}) {
  const rootDir = path.resolve(options.rootDir || DEFAULT_ROOT);
  const env = options.env || process.env;
  const expectedLockfileSha256 = options.expectedLockfileSha256 ?? null;

  const packageLock = checkPackageLock(rootDir, expectedLockfileSha256);
  const darkModeBan = checkDarkModeBan(rootDir);
  const vizagPilotBan = checkVizagPilotBan(rootDir);
  const honestDbtDisclosure = checkHonestDbtDisclosure(rootDir, env);

  const checks = {
    packageLock,
    darkModeBan,
    vizagPilotBan,
    honestDbtDisclosure,
  };

  const failedChecks = Object.entries(checks)
    .filter(([, result]) => !result.ok)
    .map(([name]) => name);

  return {
    ok: failedChecks.length === 0,
    rootDir,
    checkedAt: new Date().toISOString(),
    checks,
    failedChecks,
  };
}

export function parseCliArgs(argv) {
  let rootDir = DEFAULT_ROOT;
  let expectedLockfileSha256 = null;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--root' && i + 1 < argv.length) {
      rootDir = path.resolve(argv[i + 1]);
      i += 1;
    } else if (arg === '--expected-lockfile-sha256' && i + 1 < argv.length) {
      expectedLockfileSha256 = argv[i + 1];
      i += 1;
    }
  }

  return { rootDir, expectedLockfileSha256 };
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  const cliOptions = parseCliArgs(process.argv.slice(2));
  const summary = evaluateReleaseReadiness(cliOptions);
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  if (!summary.ok) {
    process.exit(1);
  }
}
