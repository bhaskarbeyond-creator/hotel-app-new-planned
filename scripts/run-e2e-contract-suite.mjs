#!/usr/bin/env node
/**
 * AtithiOps V4 — 288-Destination & Security/Journey E2E Contract Runner
 *
 * Lists and executes all `e2e/v4*.spec.ts` Playwright suites with `--dry-run`
 * (config + Playwright test-list verification + JSON summary without live server)
 * and `--base-url` override (default: `http://127.0.0.1:4000`).
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const REPO_ROOT = path.resolve(__dirname, '..');
export const DEFAULT_BASE_URL = 'http://127.0.0.1:4000';

/**
 * Build the npx invocation. On Windows, Node refuses to spawn `npx.cmd` without a shell (EINVAL, CVE-2024-27980
 * hardening), and a shell would re-parse the arguments. Instead run npm's `npx-cli.js` with the current Node binary:
 * no shell is used, so arguments are passed verbatim and cannot be interpreted as shell syntax.
 */
export function npxInvocation(args) {
  if (process.platform !== 'win32') return { command: 'npx', args };
  const nodeDir = path.dirname(process.execPath);
  // Windows installer layout first (node_modules beside node.exe), then the Unix-style layout (../lib/node_modules).
  const candidates = [
    path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npx-cli.js'),
    path.join(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npx-cli.js'),
  ];
  const npxCli = candidates.find((c) => fs.existsSync(c));
  if (!npxCli) {
    throw new Error(`npx-cli.js not found next to Node (${candidates.join(' | ')}); reinstall Node.js with npm`);
  }
  return { command: process.execPath, args: [npxCli, ...args] };
}

export function discoverV4Specs(rootDir = REPO_ROOT) {
  const e2eDir = path.join(rootDir, 'e2e');
  if (!fs.existsSync(e2eDir)) return [];
  return fs
    .readdirSync(e2eDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /^v4.*\.spec\.ts$/.test(entry.name))
    .map((entry) => `e2e/${entry.name}`)
    .sort();
}

export function extractSpecMetadata(specRelPath, rootDir = REPO_ROOT) {
  const fullPath = path.join(rootDir, specRelPath);
  const content = fs.readFileSync(fullPath, 'utf8');
  const testTitles = [...content.matchAll(/\btest\(\s*(['"`])([\s\S]*?)\1\s*,/g)].map((m) =>
    m[2].replace(/\s+/g, ' ').trim()
  );
  const endpoints = [
    ...new Set([...content.matchAll(/['"`](\/api\/[^'"`\s?]+(?:\?[^'"`\s]*)?|\/(?:login|buyer|agency|worker|admin|dev)\b)/g)].map((m) => m[1])),
  ].sort();

  return {
    file: specRelPath,
    testCount: testTitles.length,
    tests: testTitles,
    endpoints,
  };
}

export function parseRunnerArgs(argv) {
  let dryRun = false;
  // [V4-E2E-ORIGIN] This runner probes the API, so E2E_API_BASE_URL wins; E2E_BASE_URL is the UI origin in
  // the live job and is kept only as a legacy single-URL fallback.
  let baseUrl =
    process.env.E2E_API_BASE_URL?.trim() || process.env.E2E_BASE_URL?.trim() || DEFAULT_BASE_URL;
  let skipPlaywrightList = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--skip-playwright-list') {
      skipPlaywrightList = true;
    } else if (arg === '--base-url') {
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        throw new Error('Missing value for --base-url');
      }
      baseUrl = next.trim();
      i += 1;
    } else if (arg.startsWith('--base-url=')) {
      baseUrl = arg.slice('--base-url='.length).trim();
    } else if (arg === '--help' || arg === '-h') {
      return { help: true, dryRun, baseUrl, skipPlaywrightList };
    } else {
      throw new Error(`Unknown flag: ${arg}`);
    }
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(baseUrl);
  } catch {
    throw new Error(`Invalid --base-url: "${baseUrl}"`);
  }
  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    throw new Error(`Unsupported --base-url protocol: "${parsedUrl.protocol}"`);
  }

  return { help: false, dryRun, baseUrl: parsedUrl.origin, skipPlaywrightList };
}

export function verifyPlaywrightDiscovery(specs, baseUrl, rootDir = REPO_ROOT) {
  const configPath = path.join(rootDir, 'playwright.config.ts');
  if (!fs.existsSync(configPath)) {
    throw new Error('Missing playwright.config.ts');
  }
  const inv = npxInvocation(['playwright', 'test', '--list', '--config=playwright.config.ts', ...specs]);
  const res = spawnSync(inv.command, inv.args, {
    cwd: rootDir,
    env: { ...process.env, E2E_BASE_URL: baseUrl },
    encoding: 'utf8',
  });
  if (res.status !== 0) {
    const details = (res.stderr || res.stdout || '').trim();
    throw new Error(`Playwright discovery failed (exit=${res.status}): ${details}`);
  }
  const match = (res.stdout || '').match(/Total:\s*(\d+)\s+tests?\s+in\s+(\d+)\s+files?/i);
  return {
    discoveredTests: match ? Number(match[1]) : null,
    discoveredFiles: match ? Number(match[2]) : specs.length,
  };
}

export function runE2eContractSuite(argv = process.argv.slice(2), rootDir = REPO_ROOT) {
  const opts = parseRunnerArgs(argv);
  if (opts.help) {
    console.log(
      'Usage: node scripts/run-e2e-contract-suite.mjs [--dry-run] [--base-url http://127.0.0.1:4000]'
    );
    return { exitCode: 0, summary: null };
  }

  const specs = discoverV4Specs(rootDir);
  if (specs.length === 0) {
    console.error('FAIL: No e2e/v4*.spec.ts files found.');
    return { exitCode: 1, summary: null };
  }

  const suites = specs.map((spec) => extractSpecMetadata(spec, rootDir));
  const discovery = opts.skipPlaywrightList
    ? { discoveredTests: null, discoveredFiles: specs.length }
    : verifyPlaywrightDiscovery(specs, opts.baseUrl, rootDir);

  const summary = {
    mode: opts.dryRun ? 'dry-run' : 'live',
    baseUrl: opts.baseUrl,
    playwrightConfig: 'playwright.config.ts',
    suiteCount: suites.length,
    declaredTests: suites.reduce((acc, s) => acc + s.testCount, 0),
    playwrightListCount: discovery.discoveredTests,
    suites,
  };

  if (opts.dryRun) {
    console.log(JSON.stringify(summary, null, 2));
    return { exitCode: 0, summary };
  }

  const inv = npxInvocation(['playwright', 'test', '--config=playwright.config.ts', ...specs]);
  const run = spawnSync(inv.command, inv.args, {
    cwd: rootDir,
    env: { ...process.env, E2E_BASE_URL: opts.baseUrl },
    stdio: 'inherit',
  });
  const exitCode = typeof run.status === 'number' ? run.status : 1;
  return { exitCode, summary };
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  try {
    const result = runE2eContractSuite(process.argv.slice(2), REPO_ROOT);
    process.exitCode = result.exitCode;
  } catch (err) {
    console.error(`ERROR: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  }
}
