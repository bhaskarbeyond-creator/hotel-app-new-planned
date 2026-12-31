import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

// [PACK-W161] Tailwind source hygiene: scan only app sources, never legacy/non-app trees.
const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '..');
const cssSrc = readFileSync(path.join(WORKSPACE_ROOT, 'src', 'index.css'), 'utf8');
const cssLines = cssSrc.split('\n').map((line) => line.trim());

const sourceDirectives = cssLines.filter((line) => /^@source\b/.test(line));
const forbiddenRoots = [
  'Staffing-V12.2.1-Final',
  '.github',
  'e2e',
  'server',
  'db',
  'docs',
  'scripts',
  'deploy',
  'engineering',
  'mockups',
  'public',
];

test('[PACK-W161-01] src/index.css imports Tailwind with source(none) and never the bare auto-scanning import', () => {
  assert.equal(
    cssLines.includes('@import "tailwindcss" source(none);'),
    true,
    'src/index.css must import Tailwind as: @import "tailwindcss" source(none);'
  );
  assert.equal(
    cssLines.some((line) => /^@import\s+"tailwindcss";/.test(line)),
    false,
    'bare @import "tailwindcss"; would re-enable automatic repo-wide scanning'
  );
});

test('[PACK-W161-02] src/index.css declares explicit @source roots for app code only', () => {
  for (const required of ['@source "../src";', '@source "../index.html";', '@source "../ui-kit";']) {
    assert.equal(cssLines.includes(required), true, `Missing explicit directive: ${required}`);
  }
  assert.equal(sourceDirectives.length, 3, `Expected exactly 3 @source directives, found ${sourceDirectives.length}`);
});

test('[PACK-W161-03] legacy Staffing-V12.2.1-Final/ and .github/ (and other non-app roots) cannot leak into Tailwind scanning', () => {
  for (const directive of sourceDirectives) {
    for (const root of forbiddenRoots) {
      assert.equal(
        directive.includes(root),
        false,
        `@source must not reference non-app root "${root}": ${directive}`
      );
    }
    // Broad globs that would re-include the whole repo are forbidden too.
    assert.equal(/@source\s+"(\.\.?\/?|\.\.\/\*\*|\.\/\*\*|\*\*)"/.test(directive), false, `Broad repo-wide @source forbidden: ${directive}`);
    assert.equal(/@source\s+not\b/.test(directive), false, `@source not exclusions are not the W161 pattern: ${directive}`);
  }
  // The legacy tree must not appear anywhere in the stylesheet's source configuration.
  assert.equal(/Staffing-V12\.2\.1-Final|\.github/.test(
    cssLines.filter((line) => line.startsWith('@source') || line.startsWith('@import')).join('\n')
  ), false);
});

test('[PACK-W161-04] ui-kit/tokens/web.css stays imported and Light Mode tokens + focus token remain intact', () => {
  assert.equal(cssLines.includes('@import "../ui-kit/tokens/web.css";'), true, 'ui-kit tokens import must remain');
  const webCss = readFileSync(path.join(WORKSPACE_ROOT, 'ui-kit', 'tokens', 'web.css'), 'utf8');
  assert.match(webCss, /Light Mode ONLY/, 'Light Mode mandate comment must remain in ui-kit tokens');
  assert.match(webCss, /\.ao-focus:focus-visible\s*\{/, 'shared .ao-focus:focus-visible rule must remain');
  assert.equal(/prefers-color-scheme|\.dark\b/.test(webCss), false, 'no dark-mode hooks may be introduced');
});

test('[PACK-W161-05] CSS budget is not raised: scripts/ui-rollout-baseline.json keeps initialCssGzBytes at 9,724 B', () => {
  const baseline = JSON.parse(
    readFileSync(path.join(WORKSPACE_ROOT, 'scripts', 'ui-rollout-baseline.json'), 'utf8')
  ) as { bundle?: { initialCssGzBytes?: number } };
  assert.equal(
    baseline.bundle?.initialCssGzBytes,
    9724,
    'initialCssGzBytes budget must remain 9,724 B (W161 reduces CSS, it never raises the ceiling)'
  );
});
