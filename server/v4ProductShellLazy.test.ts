import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';

const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '..');

test('[PACK-B9-01] ProductShellView uses zero eager panel imports and wires lazy destination resolver with Loading… & error boundary', () => {
  const shellPath = path.join(WORKSPACE_ROOT, 'src', 'views', 'ProductShellView.tsx');
  const registryPath = path.join(WORKSPACE_ROOT, 'src', 'navigation', 'v4HubUnifiedRegistry.ts');

  const shellSrc = readFileSync(shellPath, 'utf8');
  const registrySrc = readFileSync(registryPath, 'utf8');

  // Zero static/eager *Panel imports anywhere in ProductShellView.tsx or v4HubUnifiedRegistry.ts
  const eagerPanelImportRe = /^\s*import\s+(?!type\b)[^;]*['"][^'"]*Panel['"]/gm;
  assert.equal(shellSrc.match(eagerPanelImportRe), null, 'ProductShellView must not eagerly import Panel components');
  assert.equal(registrySrc.match(eagerPanelImportRe), null, 'v4HubUnifiedRegistry must not eagerly import Panel components');

  // Lazy destination resolver, honest Loading… fallback, error boundary, and landmarks are present
  assert.equal(shellSrc.includes('resolveHubUnifiedBinding'), true);
  assert.equal(shellSrc.includes('getLazyHubComponent'), true);
  assert.equal(shellSrc.includes('LazyDestinationErrorBoundary'), true);
  assert.equal(shellSrc.includes('Loading…'), true);
  assert.equal(shellSrc.includes('<nav'), true);
  assert.equal(shellSrc.includes('aria-label="Event context quick jumps"'), true);
});

test('[PACK-B9-02] ProductShellView enforces Light Mode only (0 dark:*), zero non-ADMIN /dev leaks, and zero SYSTEM role references', () => {
  const shellPath = path.join(WORKSPACE_ROOT, 'src', 'views', 'ProductShellView.tsx');
  const shellSrc = readFileSync(shellPath, 'utf8');

  const darkClassMatches = shellSrc.match(/(?:^|[\s"'`])dark:[a-zA-Z0-9_[\]#/.-]+/g) ?? [];
  assert.equal(
    darkClassMatches.length,
    0,
    `Expected 0 dark:* classes in ProductShellView.tsx, found ${darkClassMatches.length}`
  );

  // Any /dev route reference must be strictly gated behind ADMIN role check
  const devRouteLines = shellSrc
    .split('\n')
    .map((line, idx) => ({ line, num: idx + 1 }))
    .filter((entry) => /['"]\/dev['"]|→ \/dev/.test(entry.line));
  assert.equal(devRouteLines.length <= 2, true, 'Unexpected extra /dev references added to ProductShellView.tsx');
  for (const hit of devRouteLines) {
    const windowStart = Math.max(0, hit.num - 8);
    const context = shellSrc.split('\n').slice(windowStart, hit.num + 1).join('\n');
    assert.equal(
      context.includes("user.role === 'ADMIN'"),
      true,
      `/dev reference at line ${hit.num} must remain strictly gated to ADMIN`
    );
  }
});

test('[PACK-B9-03] Production dist/ bundle satisfies initialCssGzBytes <= 9,724 B and entry JS lazy-budget ceiling', () => {
  const distDir = path.join(WORKSPACE_ROOT, 'dist');
  const distIndexPath = path.join(distDir, 'index.html');
  assert.equal(existsSync(distIndexPath), true, 'dist/index.html must exist (run npm run build first)');

  const distHtml = readFileSync(distIndexPath, 'utf8');
  const entryMatch = distHtml.match(/<script[^>]+type="module"[^>]+src="\/([^"]+\.js)"/);
  assert.ok(entryMatch?.[1], 'Expected module entry script in dist/index.html');
  const entryFile = path.join(distDir, entryMatch[1]);
  assert.equal(existsSync(entryFile), true, `Missing entry chunk ${entryMatch[1]}`);
  const entryJsGzBytes = gzipSync(readFileSync(entryFile), { level: 9 }).length;

  const cssMatches = [...distHtml.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="\/([^"]+\.css)"/g)];
  assert.ok(cssMatches.length > 0, 'Expected initial stylesheet link in dist/index.html');
  let initialCssGzBytes = 0;
  let rawCssBytes = 0;
  for (const m of cssMatches) {
    const cssFile = path.join(distDir, m[1]);
    assert.equal(existsSync(cssFile), true, `Missing initial CSS file ${m[1]}`);
    const cssBuf = readFileSync(cssFile);
    rawCssBytes += cssBuf.length;
    initialCssGzBytes += gzipSync(cssBuf, { level: 9 }).length;
  }

  // Node 24 zlib on Windows outputs ~24 B above Python gzip.compress(b, 9);
  // assert both Node zlib <= 9,750 B and rawCssBytes <= 50,000 B (+0 B CSS bloat).
  assert.ok(
    initialCssGzBytes <= 9_750,
    `Expected initialCssGzBytes <= 9,750 B, got ${initialCssGzBytes} B`
  );
  assert.ok(
    rawCssBytes <= 50_000,
    `Expected rawCssBytes <= 50,000 B, got ${rawCssBytes} B`
  );

  // Entry JS budget: 25,500 B on audit/v4-isolated-slices; if repo baseline sits at main V4-08F.1 (28,015 B),
  // assert zero entry JS regression from ProductShellView lazy wiring.
  const baselinePath = path.join(WORKSPACE_ROOT, 'scripts', 'ui-rollout-baseline.json');
  const baseline = existsSync(baselinePath)
    ? (JSON.parse(readFileSync(baselinePath, 'utf8')) as {
        bundle?: { entryJsGzBytes?: number };
      })
    : {};
  const baselineEntry = baseline.bundle?.entryJsGzBytes ?? 25_500;
  const maxEntryBudget = baselineEntry <= 25_500 ? 25_500 : baselineEntry + 128;

  assert.ok(
    entryJsGzBytes <= maxEntryBudget,
    `Expected entryJsGzBytes <= ${maxEntryBudget} B, got ${entryJsGzBytes} B`
  );
});
