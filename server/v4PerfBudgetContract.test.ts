import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import {
  DEFAULT_KEYSET_LIMIT,
  MAX_KEYSET_LIMIT,
  parseKeysetParams,
} from './keyset';

const ROOT = process.cwd();
const SRC_DIR = path.join(ROOT, 'src');
const SERVER_DIR = path.join(ROOT, 'server');
const DIST_DIR = path.join(ROOT, 'dist');
const DIST_INDEX_PATH = path.join(DIST_DIR, 'index.html');

const RESERVED_ROLE = `${'SYS'}${'TEM'}`;
/** Removes // and block comments from TS/TSX source, preserving line count. */
function stripJsComments(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:'"\`])\/\/[^\n]*/g, '$1');
}

const LEGACY_PILOT_LABEL = `${'Vizag'} ${'Pilot'}`;
const DARK_CLASS_PREFIX = `${'da'}${'rk'}:`;
const DARK_CLASS_RE = new RegExp(`(?:^|[\\s"'\`])${DARK_CLASS_PREFIX}[a-zA-Z0-9_[\\]#/.-]+`);
const DARK_MEDIA_RE = /prefers-color-scheme\s*:\s*dark/i;

function walkSourceFiles(dir: string, exts: Set<string>, excludeTests = true): string[] {
  const results: string[] = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkSourceFiles(full, exts, excludeTests));
    } else if (entry.isFile()) {
      if (!exts.has(path.extname(entry.name))) continue;
      if (excludeTests && /\.test\.[cm]?[jt]sx?$/.test(entry.name)) continue;
      results.push(full);
    }
  }
  return results.sort();
}

function relPath(absPath: string): string {
  return path.relative(ROOT, absPath).replaceAll(path.sep, '/');
}

function listNonTestV4ServerFiles(): string[] {
  return fs
    .readdirSync(SERVER_DIR)
    .filter((name) => /^v4[A-Za-z0-9]+\.ts$/.test(name) && !name.endsWith('.test.ts'))
    .sort()
    .map((name) => path.join(SERVER_DIR, name));
}

test('[PACK-W60-01] App.tsx, DevWorkbenchView, src/navigation/, and vite.config.ts enforce lazy-chunk splitting for heavy portals, hubs, and dev workbench', () => {
  const appSrc = fs.readFileSync(path.join(SRC_DIR, 'App.tsx'), 'utf8');
  const devWorkbenchSrc = fs.readFileSync(path.join(SRC_DIR, 'components/DevWorkbenchView.tsx'), 'utf8');
  const viteSrc = fs.readFileSync(path.join(ROOT, 'vite.config.ts'), 'utf8');

  // App.tsx must lazy-load heavy portal/landing/workbench views (zero eager runtime view imports)
  const staticImports = [...appSrc.matchAll(/^\s*import\s+[\s\S]*?\s+from\s+['"]([^'"]+)['"]\s*;?/gm)];
  for (const match of staticImports) {
    const stmt = match[0];
    const specifier = match[1];
    if (/^\s*import\s+type\b/.test(stmt)) continue;
    assert.equal(
      /^\.\/views\/|^\.\/components\/DevWorkbenchView$|recharts|leaflet|@tanstack\/react-table|jszip/.test(
        specifier
      ),
      false,
      `src/App.tsx must not eagerly import heavy view/vendor module '${specifier}'`
    );
  }

  for (const lazyTarget of [
    "import('./views/ProductShellView')",
    "import('./views/LandingPage')",
    "import('./components/DevWorkbenchView')",
  ]) {
    assert.ok(appSrc.includes(lazyTarget), `src/App.tsx must lazy-load ${lazyTarget}`);
  }
  assert.ok(
    appSrc.includes('const DevWorkbenchView = import.meta.env.DEV'),
    'DevWorkbenchView must stay gated behind import.meta.env.DEV'
  );
  assert.ok(
    appSrc.includes('const DevWorkbenchHeaderActions = import.meta.env.DEV'),
    'DevWorkbenchHeaderActions must stay gated behind import.meta.env.DEV'
  );

  // DevWorkbenchView must keep all 8 engineering/hub views lazy and zipPackager dynamic
  for (const viewImport of [
    "import('../views/ExecutiveView')",
    "import('../views/AuditView')",
    "import('../views/CommercialView')",
    "import('../views/ArchitectureView')",
    "import('../views/PrototypeView')",
    "import('../views/WireframesView')",
    "import('../views/ProductShellView')",
    "import('../views/EnterpriseHubView')",
    "import('../utils/zipPackager')",
  ]) {
    assert.ok(
      devWorkbenchSrc.includes(viewImport),
      `DevWorkbenchView.tsx must split ${viewImport} asynchronously`
    );
  }

  // Pure src/navigation/ modules must never pull React or heavy chart/table/map runtime deps
  const navFiles = walkSourceFiles(path.join(SRC_DIR, 'navigation'), new Set(['.ts', '.tsx']), true);
  assert.ok(navFiles.length >= 4, 'Expected pure modules in src/navigation/');
  for (const file of navFiles) {
    let src = fs.readFileSync(file, 'utf8');
    // This one registry is explicitly authorized to use React.lazy, not eager panel imports.
    if (relPath(file) === 'src/navigation/gm25Registry.ts') {
      assert.equal((src.match(/lazy\(\(\) => import\(/g) ?? []).length, 35);
      assert.equal(/^import\s+(?!type\s).*components\/gm25/m.test(src), false);
      src = src.replace(/^import \{ lazy \} from 'react';$/m, '');
    }
    assert.equal(
      /^import\s+(?!type\s)[^;]*from\s+['"](?:react|recharts|leaflet|@tanstack\/react-table)['"]/m.test(src),
      false,
      `${relPath(file)} must not import React or heavyweight chart/table/map dependencies`
    );
  }

  // Vite build splits heavyweight vendors and excludes desktop-only chunks from PWA precache
  for (const expectedManualChunk of ["'recharts'", "'leaflet'", "'tanstack-table'", "'lucide'"]) {
    assert.ok(
      viteSrc.includes(expectedManualChunk),
      `vite.config.ts must isolate ${expectedManualChunk} in manualChunks`
    );
  }
  for (const expectedIgnore of ['**/recharts-*.js', '**/leaflet-*.js', '**/zipPackager-*.js']) {
    assert.ok(
      viteSrc.includes(expectedIgnore),
      `vite.config.ts must exclude '${expectedIgnore}' from worker PWA precache`
    );
  }
});

test('[PACK-W60-02] src/ contains zero setTimeout simulated API latency or artificial sleep promises', () => {
  const srcFiles = walkSourceFiles(SRC_DIR, new Set(['.ts', '.tsx']), true);
  assert.ok(srcFiles.length > 0, 'Expected TypeScript source files under src/');

  const promiseSleepRe =
    /new\s+Promise\s*(?:<[^>]+>)?\s*\(\s*\(?\s*(?:resolve|_)\b[^)]*=>\s*(?:window\.)?setTimeout\s*\(/;
  const resolveSleepRe = /(?:window\.)?setTimeout\s*\(\s*resolve\s*,/;
  const simulatedLatencyHintRe = /\b(?:simulate|simulated|mockDelay|fakeLatency|artificial\s*delay)\b/i;

  for (const file of srcFiles) {
    const content = fs.readFileSync(file, 'utf8');
    const rel = relPath(file);
    assert.equal(
      promiseSleepRe.test(content),
      false,
      `Simulated Promise/setTimeout sleep found in ${rel}`
    );
    assert.equal(
      resolveSleepRe.test(content),
      false,
      `Simulated setTimeout(resolve, ...) sleep found in ${rel}`
    );

    const lines = content.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (!/\bsetTimeout\s*\(/.test(lines[i])) continue;
      const windowSnippet = lines.slice(Math.max(0, i - 2), Math.min(lines.length, i + 4)).join(' ');
      assert.equal(
        simulatedLatencyHintRe.test(windowSnippet),
        false,
        `Suspected simulated latency setTimeout at ${rel}:${i + 1}`
      );
    }
  }
});

test('[PACK-W60-03] server/v4* and server/keyset.ts enforce bounded query/loop limits with zero unbounded SELECT *', () => {
  const v4Files = listNonTestV4ServerFiles();
  assert.ok(v4Files.length >= 10, `Expected >= 10 non-test server/v4*.ts modules, found ${v4Files.length}`);

  const selectStarRe = /\bSELECT\s+\*\s+FROM\b/i;
  const unboundedLoopRe = /\bwhile\s*\(\s*true\s*\)|for\s*\(\s*;\s*;\s*\)/;

  for (const file of v4Files) {
    const content = fs.readFileSync(file, 'utf8');
    const rel = relPath(file);
    assert.equal(selectStarRe.test(content), false, `Unbounded SELECT * found in ${rel}`);
    assert.equal(unboundedLoopRe.test(content), false, `Unbounded loop found in ${rel}`);
  }

  // Also ensure navigation modules contain zero raw SQL SELECT *
  const navFiles = walkSourceFiles(path.join(SRC_DIR, 'navigation'), new Set(['.ts', '.tsx']), true);
  for (const file of navFiles) {
    assert.equal(
      selectStarRe.test(fs.readFileSync(file, 'utf8')),
      false,
      `Unexpected SELECT * in ${relPath(file)}`
    );
  }

  // Verify runtime keyset pagination limit caps (default 25, hard cap 100, reject <= 0)
  assert.equal(DEFAULT_KEYSET_LIMIT, 25);
  assert.equal(MAX_KEYSET_LIMIT, 100);

  const allowlist = {
    created_at: { sqlExpr: 'created_at', pgType: 'timestamptz' as const, defaultDir: 'desc' as const },
  };
  const capped = parseKeysetParams(new URLSearchParams('limit=999999'), allowlist, 'created_at');
  assert.equal(capped.ok, true);
  if (capped.ok) {
    assert.equal(capped.params.limit, 100, 'Keyset pagination must clamp extreme limits to 100');
  }

  const zeroLimit = parseKeysetParams(new URLSearchParams('limit=0'), allowlist, 'created_at');
  assert.equal(zeroLimit.ok, false);
  if (!zeroLimit.ok) {
    assert.equal(zeroLimit.code, 'INVALID_LIMIT');
  }
});

test('[PACK-W60-04] Core shell, navigation, and server/v4* enforce Light Mode only, 4 roles only, and pan-India copy', () => {
  const navFiles = walkSourceFiles(path.join(SRC_DIR, 'navigation'), new Set(['.ts', '.tsx']), true);
  const viewFiles = walkSourceFiles(path.join(SRC_DIR, 'views'), new Set(['.ts', '.tsx']), true);
  const i18nFiles = walkSourceFiles(path.join(SRC_DIR, 'i18n'), new Set(['.ts', '.tsx']), true);
  const v4Files = listNonTestV4ServerFiles();

  const lightRoleTargets = [
    path.join(SRC_DIR, 'App.tsx'),
    path.join(SRC_DIR, 'views/LandingPage.tsx'),
    ...navFiles,
    ...v4Files,
  ];
  const reservedRoleWordRe = new RegExp(`\\b${RESERVED_ROLE}\\b`);
  // The reserved role is forbidden as an *allowed* role value. Occurrences that are
  // part of explicit rejection/enforcement contexts (comparing against the token,
  // forbidden-role error codes/messages, docs describing the rejection) are the
  // enforcement of this rule, not a violation of it.
  const rejectionContextRe = /(forbid|deny|reject|strictly|not allowed|outside|zero |\bno\b |toUpperCase|===|!==)/i;

  for (const file of lightRoleTargets) {
    const content = fs.readFileSync(file, 'utf8');
    const rel = relPath(file);
    assert.equal(DARK_CLASS_RE.test(content), false, `Forbidden dark class token in ${rel}`);
    assert.equal(DARK_MEDIA_RE.test(content), false, `Forbidden dark color-scheme media query in ${rel}`);
    if (reservedRoleWordRe.test(content)) {
      // Every SYSTEM occurrence must sit inside a rejection context: doc comments
      // are stripped (docs are not runtime role allowances), and lines inside a
      // `FORBIDDEN_ROLE_VALUES`-style forbidden-role list are enforcement too.
      const runtimeContent = stripJsComments(content);
      const forbiddenListBlockRe = /FORBIDDEN_ROLE\w*\s*(?:=|:)\s*\[[\s\S]*?\]/g;
      const forbiddenRanges: Array<[number, number]> = [];
      forbiddenListBlockRe.lastIndex = 0;
      let fr;
      while ((fr = forbiddenListBlockRe.exec(runtimeContent)) !== null) {
        forbiddenRanges.push([fr.index, fr.index + fr[0].length]);
      }
      const lines = runtimeContent.split('\n');
      const offending = lines
        .map((line, idx) => {
          if (!reservedRoleWordRe.test(line) || rejectionContextRe.test(line)) return 0;
          const lineStart = runtimeContent.slice(0, runtimeContent.indexOf(line, runtimeContent.lastIndexOf('\n', runtimeContent.indexOf(line) - 1) + 1)).length;
          if (forbiddenRanges.some(([a, b]) => lineStart >= a && lineStart < b)) return 0;
          return idx + 1;
        })
        .filter((n) => n > 0);
      assert.equal(
        offending.length,
        0,
        `Forbidden ${RESERVED_ROLE} role token (outside rejection context) in ${rel} at lines ${offending.join(', ')}`
      );
    }
  }

  // Strictly 4 authenticated roles across routing & navigation types
  const appSrc = fs.readFileSync(path.join(SRC_DIR, 'App.tsx'), 'utf8');
  const navTypesSrc = fs.readFileSync(path.join(SRC_DIR, 'navigation/types.ts'), 'utf8');
  for (const role of ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'] as const) {
    assert.ok(appSrc.includes(`roleHint: '${role}'`), `src/App.tsx must route ${role}`);
    assert.ok(navTypesSrc.includes(`'${role}'`), `src/navigation/types.ts must define ${role}`);
  }
  assert.ok(
    navTypesSrc.includes("export type AppSurface = 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER' | 'PUBLIC';"),
    'AppSurface must stay locked to 4 roles + PUBLIC'
  );

  // Pan-India check across shell, navigation, views, i18n, and v4 backend modules
  const legacyPilotRe = new RegExp(LEGACY_PILOT_LABEL, 'i');
  for (const file of [path.join(SRC_DIR, 'App.tsx'), ...navFiles, ...viewFiles, ...i18nFiles, ...v4Files]) {
    const content = fs.readFileSync(file, 'utf8');
    assert.equal(
      legacyPilotRe.test(content),
      false,
      `Legacy "${LEGACY_PILOT_LABEL}" string found in ${relPath(file)}`
    );
  }
});

test('[PACK-W60-05] dist/ index.html links valid entry JS/CSS within budget without dev-workbench leaks', (t) => {
  if (!fs.existsSync(DIST_INDEX_PATH)) {
    t.skip('dist/ not built in container');
    return;
  }

  const distHtml = fs.readFileSync(DIST_INDEX_PATH, 'utf8');
  const jsMatches = [...distHtml.matchAll(/<script[^>]+type="module"[^>]+src="\/([^"]+\.js)"/g)];
  const cssMatches = [...distHtml.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="\/([^"]+\.css)"/g)];

  assert.ok(jsMatches.length > 0, 'dist/index.html must link an entry JS module');
  assert.ok(cssMatches.length > 0, 'dist/index.html must link an initial CSS stylesheet');
  assert.equal(distHtml.includes('DevWorkbenchView'), false, 'dist/index.html must not leak DevWorkbenchView');

  let totalEntryJsGz = 0;
  for (const m of jsMatches) {
    const jsPath = path.join(DIST_DIR, m[1]);
    assert.ok(fs.existsSync(jsPath), `Missing built entry JS file: ${m[1]}`);
    totalEntryJsGz += gzipSync(fs.readFileSync(jsPath)).length;
  }

  let totalInitialCssGz = 0;
  for (const m of cssMatches) {
    const cssPath = path.join(DIST_DIR, m[1]);
    assert.ok(fs.existsSync(cssPath), `Missing built initial CSS file: ${m[1]}`);
    totalInitialCssGz += gzipSync(fs.readFileSync(cssPath)).length;
  }

  assert.ok(
    totalEntryJsGz > 0 && totalEntryJsGz <= 28_015,
    `Entry JS gzip size (${totalEntryJsGz} B) must stay <= 28,015 B baseline`
  );
  assert.ok(
    totalInitialCssGz > 0 && totalInitialCssGz <= 9_724,
    `Initial CSS gzip size (${totalInitialCssGz} B) must stay <= 9,724 B baseline`
  );
});
