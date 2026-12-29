#!/usr/bin/env node
/**
 * Zero-dependency Secrets, Dangerous Sinks, Dev Artifacts & Blueprint Leak Gate
 *
 * Scans tracked repository files plus built dist/ + dist/sw.js (when present) for:
 *  - Hardcoded API keys, tokens, JWTs, and PEM private keys
 *  - Dangerous DOM/code-execution sinks (React HTML injection, inner/outer HTML sinks, dynamic code execution)
 *  - Unsafe dev-dist/ service-worker artifacts
 *  - Internal blueprint leakage into dist/ or dist/sw.js
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const TEXT_EXTS = new Set([
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.map',
  '.json',
  '.html',
  '.htm',
  '.css',
  '.svg',
  '.xml',
  '.md',
  '.txt',
  '.yml',
  '.yaml',
  '.toml',
  '.ini',
  '.conf',
  '.cfg',
  '.properties',
  '.sql',
  '.sh',
  '.py',
  '.rb',
  '.go',
  '.rs',
  '.php',
  '.kt',
  '.kts',
  '.swift',
  '.java',
  '.gradle',
  '.csv',
  '.env',
  '.example',
  '.sample',
  '.template',
  '.lock',
  '.sha256',
  '.webmanifest',
]);

const SKIP_WALK_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'dev-dist',
  'playwright-report',
  'test-results',
  '.aistudio',
]);

// Constructed dynamically so this script never matches its own source lines.
const SECRET_RULES = [
  {
    name: 'Stripe live key',
    re: new RegExp(`\\b${'sk_'}${'live_'}[A-Za-z0-9]{4,}`, 'g'),
  },
  {
    name: 'Razorpay live key',
    re: new RegExp(`\\b${'rzp_'}${'live_'}[A-Za-z0-9]{4,}`, 'g'),
  },
  {
    name: 'GitHub classic PAT',
    re: new RegExp(`\\b${'ghp_'}[A-Za-z0-9]{4,}`, 'g'),
  },
  {
    name: 'GitHub fine-grained PAT',
    re: new RegExp(`\\b${'github_'}${'pat_'}[A-Za-z0-9_]{4,}`, 'g'),
  },
  {
    name: 'AWS access key',
    re: new RegExp(`\\b${'AK'}${'IA'}[0-9A-Z]{16}\\b`, 'g'),
  },
  {
    name: 'Google API key',
    re: new RegExp(`\\b${'AI'}${'za'}[0-9A-Za-z_-]{20,}`, 'g'),
  },
  {
    name: 'Hardcoded 3-segment JWT',
    re: new RegExp(`\\b${'eyJ'}[A-Za-z0-9_-]{8,}\\.${'eyJ'}[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}\\b`, 'g'),
  },
  {
    name: 'PEM private key block',
    re: new RegExp(`-----${'BEGIN'} (?:[A-Z0-9 ]+ )?${'PRIVATE KEY'}-----`, 'g'),
  },
];

// Explicit allowlist ONLY for intentional synthetic DLP / scrubber regression fixtures in *.test.ts.
const TEST_FIXTURE_ALLOWLIST = new Map([
  ['server/pilotModules.test.ts', new Set([`${'rzp_'}${'live_'}SynthKey99`])],
  ['server/waveR.test.ts', new Set([`${'ghp_'}secret1234`, `${'sk_'}${'live_'}12345`])],
  ['server/cookieSession.test.ts', new Set([`${'sk_'}${'live_'}demo999`])],
  [
    'server/waveX.test.ts',
    new Set([`${'eyJ'}hbGciOiJIUzI1NiJ9.abcdef12.sig12345`]),
  ],
  [
    'src/domain/domain.test.ts',
    new Set([
      `${'eyJ'}hbGciOiJIUzI1NiJ9.eyJhdWQiOiJwcm9kdWN0LXYxIn0.sig`,
      `${'eyJ'}hbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.abc`,
      `${'AI'}${'za'}SyDummyGoogleKey1234567890abcd`,
    ]),
  ],
]);

const DOM_DANGEROUS_KEY = `${'dangerously'}${'SetInnerHTML'}`;
const DOM_INNER = `${'inner'}${'HTML'}`;
const DOM_OUTER = `${'outer'}${'HTML'}`;
const DOM_INSERT_ADJACENT = `${'insert'}${'AdjacentHTML'}`;
const DOM_DOC_WRITE = `${'document'}.${'write'}`;
const DOM_SRCDOC = `${'src'}${'doc'}`;

const EVAL_LABEL = `${'ev'}${'al'}(`;
const NEW_FUNC_LABEL = `new ${'Func'}${'tion'}(`;

const SINK_RULES = [
  { name: DOM_DANGEROUS_KEY, re: new RegExp(DOM_DANGEROUS_KEY, 'g') },
  { name: DOM_INNER, re: new RegExp(`\\b${DOM_INNER}\\b`, 'g') },
  { name: DOM_OUTER, re: new RegExp(`\\b${DOM_OUTER}\\b`, 'g') },
  { name: DOM_INSERT_ADJACENT, re: new RegExp(`\\b${DOM_INSERT_ADJACENT}\\b`, 'g') },
  { name: DOM_DOC_WRITE, re: new RegExp(`\\b${'docu'}${'ment'}\\s*\\.\\s*${'wri'}${'te'}(?:ln)?\\s*\\(`, 'g') },
  { name: DOM_SRCDOC, re: new RegExp(`\\b${DOM_SRCDOC}\\b`, 'g') },
  { name: EVAL_LABEL, re: new RegExp(`\\b${'ev'}${'al'}\\s*\\(`, 'g') },
  { name: NEW_FUNC_LABEL, re: new RegExp(`\\bnew\\s+${'Func'}${'tion'}\\s*\\(`, 'g') },
];

const BLUEPRINT_LEAK_TOKENS = [
  'engineering/blueprints',
  'pendingBlueprints',
  'PENDING_BLUEPRINTS',
  'auditorExitCriteria',
  'architectureContract',
  'acceptanceTestIds',
  'securityTaint',
  'whatToBuild',
];

const VENDOR_DOM_SINK_ALLOWLIST = [
  {
    pattern: /^react-[A-Za-z0-9_-]{8}\.js$/,
    allowedSinks: new Set([DOM_DANGEROUS_KEY, DOM_INNER, DOM_OUTER, DOM_SRCDOC]),
    verifyContent: (text) =>
      text.includes('react.transitional.element') ||
      text.includes('react.element') ||
      text.includes('react-dom'),
  },
  {
    pattern: /^recharts-[A-Za-z0-9_-]{8}\.js$/,
    allowedSinks: new Set([DOM_DANGEROUS_KEY]),
    verifyContent: () => true,
  },
  {
    pattern: /^leaflet-[A-Za-z0-9_-]{8}\.js$/,
    allowedSinks: new Set([DOM_INNER]),
    verifyContent: () => true,
  },
  {
    pattern: /^signature_pad-[A-Za-z0-9_-]{8}\.js$/,
    allowedSinks: new Set([DOM_OUTER]),
    verifyContent: () => true,
  },
];

function isAllowedVendorDomSink(relPath, base, ruleName, text) {
  if (!relPath.startsWith('dist/assets/')) return false;
  for (const spec of VENDOR_DOM_SINK_ALLOWLIST) {
    if (spec.pattern.test(base) && spec.allowedSinks.has(ruleName) && spec.verifyContent(text)) {
      return true;
    }
  }
  return false;
}

function rel(filePath) {
  return path.relative(ROOT, filePath).replaceAll(path.sep, '/');
}

function isLikelyText(filePath) {
  const base = path.basename(filePath);
  if (TEXT_EXTS.has(path.extname(base).toLowerCase())) return true;
  if (base.startsWith('.env')) return true;
  return (
    base === 'Dockerfile' ||
    base === 'LICENSE' ||
    base === '.gitignore' ||
    base === '.gitattributes' ||
    base === '.dockerignore' ||
    base === '.npmrc' ||
    base === '.yarnrc'
  );
}

function walkDir(dir, { skipDirs = SKIP_WALK_DIRS } = {}) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (skipDirs.has(entry.name)) continue;
      results.push(...walkDir(full, { skipDirs }));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results.sort();
}

function collectTrackedFiles() {
  if (fs.existsSync(path.join(ROOT, '.git'))) {
    const raw = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT });
    const files = raw
      .toString('utf8')
      .split('\0')
      .filter(Boolean)
      .map((p) => path.join(ROOT, p))
      .filter((full) => fs.existsSync(full) && fs.statSync(full).isFile());
    return { mode: 'git ls-files', files };
  }
  return { mode: 'workspace walk (no .git directory)', files: walkDir(ROOT) };
}

function lineNumberAt(text, index) {
  let line = 1;
  for (let i = 0; i < index; i += 1) {
    if (text.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

const failures = [];
function fail(category, message) {
  failures.push(`[${category}] ${message}`);
}

// 1. Unsafe dev-dist/ artifacts check (fail on tracked dev-dist/, dist/dev-dist/, un-ignored dev-dist/, or CI dev-dist/)
const rootDevDist = path.join(ROOT, 'dev-dist');
const gitignorePath = path.join(ROOT, '.gitignore');
const gitignoreHasDevDist =
  fs.existsSync(gitignorePath) &&
  /(?:^|\n)\s*dev-dist\/?\s*(?:\n|$)/.test(fs.readFileSync(gitignorePath, 'utf8'));
let localDevDistNote = 'absent';
if (fs.existsSync(rootDevDist)) {
  if (process.env.CI || process.argv.includes('--strict-dev-dist')) {
    fail('DEV-DIST', 'Unsafe dev-dist/ directory present in CI/strict workspace');
  } else if (!gitignoreHasDevDist) {
    fail('DEV-DIST', 'Unsafe dev-dist/ directory present and NOT ignored in .gitignore');
  } else {
    localDevDistNote = 'present locally (gitignored vite-plugin-pwa dev artifact; forbidden in tracked files, dist/, and CI)';
    for (const devFile of walkDir(rootDevDist, { skipDirs: new Set() })) {
      if (!isLikelyText(devFile)) continue;
      const text = fs.readFileSync(devFile, 'utf8');
      for (const token of BLUEPRINT_LEAK_TOKENS) {
        if (text.includes(token)) {
          fail('DEV-DIST', `Blueprint token '${token}' leaked into ${rel(devFile)}`);
        }
      }
    }
  }
}

// 2. Scan tracked repository files
const { mode: trackedMode, files: trackedFiles } = collectTrackedFiles();
let trackedScanned = 0;

for (const file of trackedFiles) {
  const relPath = rel(file);
  if (relPath.startsWith('dev-dist/') || relPath.includes('/dev-dist/')) {
    fail('DEV-DIST', `Unsafe dev-dist artifact tracked: ${relPath}`);
  }
  if (!isLikelyText(file)) continue;
  const text = fs.readFileSync(file, 'utf8');
  trackedScanned += 1;

  // 2a. Secrets / tokens / JWTs / PEMs across ALL tracked text files
  const allowedTestTokens = TEST_FIXTURE_ALLOWLIST.get(relPath);
  for (const rule of SECRET_RULES) {
    rule.re.lastIndex = 0;
    let m;
    while ((m = rule.re.exec(text)) !== null) {
      if (allowedTestTokens && allowedTestTokens.has(m[0])) continue;
      fail('SECRET', `${rule.name} detected in ${relPath}:${lineNumberAt(text, m.index)}`);
    }
  }

  // 2b. Dangerous DOM / eval / Function sinks in first-party source, scripts, tests, and HTML
  const isLegacyArchiveHtml = relPath.startsWith('Staffing-V12.2.1-Final/');
  const isE2e = relPath.startsWith('e2e/');
  for (const rule of SINK_RULES) {
    if (isLegacyArchiveHtml && rule.name === DOM_INNER) continue;
    rule.re.lastIndex = 0;
    let m;
    while ((m = rule.re.exec(text)) !== null) {
      if (isE2e && rule.name === DOM_OUTER) {
        const lineStart = text.lastIndexOf('\n', m.index) + 1;
        const lineEnd = text.indexOf('\n', m.index);
        const lineText = text.slice(lineStart, lineEnd === -1 ? text.length : lineEnd);
        if (new RegExp(`\\.${DOM_OUTER}\\.slice\\(`).test(lineText)) continue;
      }
      fail('DOM-SINK', `Forbidden ${rule.name} usage in ${relPath}:${lineNumberAt(text, m.index)}`);
    }
  }
}

// 3. Scan built dist/ + dist/sw.js when present (or fail if CI / --require-dist and missing)
const distDir = path.join(ROOT, 'dist');
const requireDist = process.argv.includes('--require-dist') || Boolean(process.env.CI);
let distFilesScanned = 0;
let swScanned = false;

if (!fs.existsSync(distDir)) {
  if (requireDist) {
    fail('DIST', 'dist/ directory is missing — run `npm run build` before `scripts/check-secrets.mjs`');
  } else {
    console.log('DIST & SW.JS SCAN: SKIP (dist/ directory not built yet)');
  }
} else {
  if (fs.existsSync(path.join(distDir, 'dev-dist'))) {
    fail('DEV-DIST', 'Unsafe dist/dev-dist/ artifact present inside dist/');
  }
  const swPath = path.join(distDir, 'sw.js');
  if (!fs.existsSync(swPath)) {
    fail('SW', 'Built dist/ directory is missing dist/sw.js');
  } else {
    swScanned = true;
    const swText = fs.readFileSync(swPath, 'utf8');
    if (/PendingDestinationBlueprint|pendingPublicCopy/i.test(swText)) {
      fail('BLUEPRINT-LEAK', 'dist/sw.js precache manifest references PendingDestinationBlueprint or pendingPublicCopy');
    }
  }

  const distFiles = walkDir(distDir, { skipDirs: new Set() }).filter((f) =>
    /\.(js|mjs|cjs|html|css|json|webmanifest|map)$/i.test(f)
  );
  for (const file of distFiles) {
    const relPath = rel(file);
    const base = path.basename(file);
    const text = fs.readFileSync(file, 'utf8');
    distFilesScanned += 1;

    // Zero tolerance for hardcoded secrets/keys/JWTs/PEMs in built artifacts & sw.js
    for (const rule of SECRET_RULES) {
      rule.re.lastIndex = 0;
      let m;
      while ((m = rule.re.exec(text)) !== null) {
        fail('DIST-SECRET', `${rule.name} leaked into ${relPath}`);
      }
    }

    // Zero tolerance for internal blueprint metadata in built artifacts & sw.js
    for (const token of BLUEPRINT_LEAK_TOKENS) {
      if (text.includes(token)) {
        fail('BLUEPRINT-LEAK', `Internal blueprint token '${token}' leaked into ${relPath}`);
      }
    }

    if (base === 'index.html' && /PendingDestinationBlueprint|pendingPublicCopy/i.test(text)) {
      fail('BLUEPRINT-LEAK', 'dist/index.html must not reference PendingDestinationBlueprint or pendingPublicCopy');
    }

    // Zero tolerance for dynamic code execution across ALL dist/ files
    for (const rule of SINK_RULES) {
      if (rule.name === EVAL_LABEL || rule.name === NEW_FUNC_LABEL) {
        rule.re.lastIndex = 0;
        if (rule.re.test(text)) {
          fail('DIST-SINK', `Forbidden ${rule.name} present in built file ${relPath}`);
        }
        continue;
      }

      // First-party dist/ chunks, .map files, dist/index.html, and dist/sw.js must have 0 DOM sinks;
      // only permit exact, hash-bound vendor chunks to contain their known internal sink primitives.
      if (isAllowedVendorDomSink(relPath, base, rule.name, text)) continue;

      rule.re.lastIndex = 0;
      let m;
      while ((m = rule.re.exec(text)) !== null) {
        if (
          relPath.startsWith('dist/assets/') &&
          /^QrCameraScannerPanel-[A-Za-z0-9_-]{8}\.js$/.test(base)
        ) {
          const ctxSlice = text.slice(Math.max(0, m.index - 40), m.index + 80);
          if (
            rule.name === DOM_INNER &&
            ctxSlice.includes('$overlay.') &&
            ctxSlice.includes('scan-region-highlight-svg')
          ) {
            continue;
          }
          if (
            rule.name === DOM_INSERT_ADJACENT &&
            ctxSlice.includes('$overlay.') &&
            ctxSlice.includes('code-outline-highlight')
          ) {
            continue;
          }
        }
        fail('DIST-SINK', `Forbidden ${rule.name} in built first-party artifact ${relPath}`);
      }
    }
  }
}

if (failures.length > 0) {
  console.error(`SECRETS & SINKS GATE FAILED (${failures.length}):`);
  for (const item of failures) {
    console.error(`  - ${item}`);
  }
  process.exit(1);
}

console.log(
  `SECRETS & SINKS GATE: PASS (tracked=${trackedScanned} via ${trackedMode}; distFiles=${distFilesScanned}; sw.js=${swScanned ? 'SCANNED' : 'ABSENT'}; dev-dist=${localDevDistNote}; 0 secrets, 0 first-party sinks, 0 blueprint leaks)`
);
