/**
 * AtithiOps Pack W15 — Static WCAG 2.1 AA Landmark & Light-Mode Hygiene Audit Tests
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  A11Y_AUDIT_RULES,
  auditA11yFileContent,
  auditA11yLandmarks,
  extractNavElements,
  stripCommentsPreserveLines,
} from '../scripts/audit-a11y-landmarks.mjs';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const AUDIT_SCRIPT = path.join(REPO_ROOT, 'scripts', 'audit-a11y-landmarks.mjs');

test('[W15-A11Y-01] Live repo scan of src/views/*.tsx and src/components/*.tsx passes with 0 violations', () => {
  const result = auditA11yLandmarks({ rootDir: REPO_ROOT });

  assert.equal(result.ok, true, `Expected clean audit, got violations: ${JSON.stringify(result.violations)}`);
  assert.equal(result.exitCode, 0);
  assert.ok(result.filesScanned >= 60, `Expected >= 60 scanned TSX files, got ${result.filesScanned}`);
  assert.ok(result.totalNavs >= 5, `Expected >= 5 <nav> landmarks across views/components, got ${result.totalNavs}`);
  assert.equal(result.violationCount, 0);
  assert.deepEqual(result.byRule, {
    [A11Y_AUDIT_RULES.MISSING_NAV_LABEL]: 0,
    [A11Y_AUDIT_RULES.DUPLICATE_NAV_LABEL]: 0,
    [A11Y_AUDIT_RULES.DARK_TAILWIND_CLASS]: 0,
    [A11Y_AUDIT_RULES.VIZAG_PILOT_STRING]: 0,
    [A11Y_AUDIT_RULES.POSITIVE_TABINDEX]: 0,
  });
});

test('[W15-A11Y-02] CLI subprocess exits 0 and emits valid JSON telemetry on current repo', () => {
  const stdout = execFileSync(process.execPath, [AUDIT_SCRIPT, '--json'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
  const parsed = JSON.parse(stdout);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.exitCode, 0);
  assert.equal(parsed.violationCount, 0);
  assert.ok(parsed.totalNavs >= 5);
});

test('[W15-A11Y-03] Pure helper accepts accessible multiline <nav>, roving tabIndex, and comment docs mentioning dark:', () => {
  const validTsx = `
/**
 * Light-mode enterprise UI ONLY (zero \`dark:\`, zero <nav> without label, zero tabIndex={5}).
 */
export function ValidPanel({ selected, idx }: { selected: boolean; idx: number }) {
  return (
    <div>
      {/* Another comment: tabIndex={9} and dark:bg-black */}
      <nav
        aria-label="Primary sections"
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') e.preventDefault();
        }}
        className="flex items-center gap-2"
      >
        <a href="https://example.com/overview" tabIndex={selected ? 0 : -1}>Overview</a>
        <button type="button" tabIndex={idx === 1 ? 0 : -1}>Shifts</button>
      </nav>
      <nav aria-labelledby="secondary-nav-heading" className="mt-2">
        <span id="secondary-nav-heading" tabIndex={0}>Shortcuts</span>
        <span tabIndex={-1}>Hidden focus target</span>
      </nav>
    </div>
  );
}
`;

  const stripped = stripCommentsPreserveLines(validTsx);
  assert.equal(stripped.split('\n').length, validTsx.split('\n').length, 'Line count must stay identical');

  const navs = extractNavElements(stripped);
  assert.equal(navs.length, 2);
  assert.equal(navs[0].ariaLabel.staticValue, 'Primary sections');
  assert.equal(navs[1].ariaLabelledBy.staticValue, 'secondary-nav-heading');

  const res = auditA11yFileContent('src/components/ValidPanel.tsx', validTsx);
  assert.equal(res.navCount, 2);
  assert.deepEqual(res.violations, []);
});

test('[W15-A11Y-04] Synthetic audit catches missing <nav> label, empty aria-label, duplicate <nav>, dark:bg-black, Vizag Pilot, and tabIndex > 0', () => {
  const syntheticMissingNav = `
export function BadNav() {
  return (
    <div>
      <nav className="flex gap-2">
        <a href="/a">A</a>
      </nav>
      <nav aria-label="   ">
        <a href="/b">B</a>
      </nav>
      <nav aria-label={"Primary sections"}><a href="/c">C</a></nav>
      <nav aria-label="primary sections"><a href="/d">D</a></nav>
    </div>
  );
}
`;
  const navViolations = auditA11yFileContent('src/views/BadNav.tsx', syntheticMissingNav).violations;
  const missingNavHits = navViolations.filter((v) => v.rule === A11Y_AUDIT_RULES.MISSING_NAV_LABEL);
  const dupNavHits = navViolations.filter((v) => v.rule === A11Y_AUDIT_RULES.DUPLICATE_NAV_LABEL);
  assert.equal(missingNavHits.length, 2, 'Expected both unlabeled and blank-labeled <nav> to fail');
  assert.equal(dupNavHits.length, 1, 'Expected duplicate <nav aria-label="primary sections"> to fail');

  const syntheticDarkVizagTabIndex = `
export function BadHygiene({ active }: { active: boolean }) {
  return (
    <section className="bg-[var(--ao-surface)] dark:bg-black">
      <p>Queued behind Vizag Pilot #001 completion</p>
      <button type="button" tabIndex={5}>Step 5</button>
      <button type="button" tabIndex="2">Step 2</button>
      <button type="button" tabIndex={active ? 3 : -1}>Branch Positive</button>
    </section>
  );
}
`;
  const hygieneViolations = auditA11yFileContent(
    'src/components/BadHygiene.tsx',
    syntheticDarkVizagTabIndex
  ).violations;

  assert.equal(
    hygieneViolations.filter((v) => v.rule === A11Y_AUDIT_RULES.DARK_TAILWIND_CLASS).length,
    1,
    'Expected dark:bg-black to trigger DARK_TAILWIND_CLASS'
  );
  assert.equal(
    hygieneViolations.filter((v) => v.rule === A11Y_AUDIT_RULES.VIZAG_PILOT_STRING).length,
    1,
    'Expected "Vizag Pilot" to trigger VIZAG_PILOT_STRING'
  );
  assert.equal(
    hygieneViolations.filter((v) => v.rule === A11Y_AUDIT_RULES.POSITIVE_TABINDEX).length,
    3,
    'Expected tabIndex={5}, tabIndex="2", and positive ternary branch to trigger POSITIVE_TABINDEX'
  );
});

test('[W15-A11Y-05] CLI subprocess exits non-zero (1) when scanned fixture contains synthetic WCAG/Light-Mode violations', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atithi-w15-a11y-'));
  try {
    const viewDir = path.join(tmpDir, 'src', 'views');
    fs.mkdirSync(viewDir, { recursive: true });
    fs.writeFileSync(
      path.join(viewDir, 'SyntheticBadView.tsx'),
      `
export function SyntheticBadView() {
  return (
    <div className="dark:bg-black">
      <nav><a href="/one">One</a></nav>
      <nav aria-label="Main Links"><a href="/two">Two</a></nav>
      <nav aria-label="Main Links"><a href="/three">Three</a></nav>
      <span>Vizag Pilot</span>
      <button type="button" tabIndex={5}>Jump</button>
    </div>
  );
}
`,
      'utf8'
    );

    let exitCode = 0;
    let outputJson = '';
    try {
      outputJson = execFileSync(process.execPath, [AUDIT_SCRIPT, '--root', tmpDir, '--json'], {
        cwd: REPO_ROOT,
        encoding: 'utf8',
      });
    } catch (err) {
      const execErr = err as { status?: number; stdout?: string };
      exitCode = execErr.status ?? 1;
      outputJson = execErr.stdout ?? '';
    }

    assert.equal(exitCode, 1, 'Expected non-zero exit code 1 when violations exist');
    const report = JSON.parse(outputJson);
    assert.equal(report.ok, false);
    assert.equal(report.filesScanned, 1);
    assert.equal(report.byRule[A11Y_AUDIT_RULES.MISSING_NAV_LABEL], 1);
    assert.equal(report.byRule[A11Y_AUDIT_RULES.DUPLICATE_NAV_LABEL], 1);
    assert.equal(report.byRule[A11Y_AUDIT_RULES.DARK_TAILWIND_CLASS], 1);
    assert.equal(report.byRule[A11Y_AUDIT_RULES.VIZAG_PILOT_STRING], 1);
    assert.equal(report.byRule[A11Y_AUDIT_RULES.POSITIVE_TABINDEX], 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
