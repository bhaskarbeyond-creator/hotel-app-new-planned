import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  WCAG_AUDIT_RULES,
  auditWcagSourceFile,
  auditWcagSourceFiles,
  stripCommentsPreserveLines,
  type WcagSourceFileInput,
} from './v4WcagStaticSourceAudit';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const SRC_ROOT = path.join(REPO_ROOT, 'src');
const MODULE_PATH = path.join(REPO_ROOT, 'server', 'v4WcagStaticSourceAudit.ts');

function walkSourceFiles(dir: string, exts: readonly string[]): WcagSourceFileInput[] {
  const results: WcagSourceFileInput[] = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkSourceFiles(full, exts));
    } else if (
      entry.isFile() &&
      exts.some((ext) => entry.name.endsWith(ext)) &&
      !/\.(?:test|spec)\.[cm]?tsx?$/.test(entry.name)
    ) {
      const rel = path.relative(REPO_ROOT, full).replaceAll(path.sep, '/');
      results.push({
        file: rel,
        content: fs.readFileSync(full, 'utf8'),
      });
    }
  }
  return results.sort((a, b) => a.file.localeCompare(b.file));
}

test('[V4-WCAG-01] Auditor module has strictly zero external runtime dependencies (zero import/require)', () => {
  const src = stripCommentsPreserveLines(fs.readFileSync(MODULE_PATH, 'utf8'));
  assert.equal(/^\s*(?:import|export\s+\*\s+from)\b/m.test(src), false, 'Unexpected module import in v4WcagStaticSourceAudit.ts');
  assert.equal(/\brequire\s*\(/.test(src), false, 'Unexpected require() call in v4WcagStaticSourceAudit.ts');
});

test('[V4-WCAG-02] Live scan of repository src/ validates clean baseline across imgs, clickable elements, navs, and Light Mode', () => {
  const srcFiles = walkSourceFiles(SRC_ROOT, ['.tsx', '.ts', '.css']);
  assert.ok(srcFiles.length >= 90, `Expected >= 90 files in src/, found ${srcFiles.length}`);

  const report = auditWcagSourceFiles(srcFiles);
  assert.ok(report.totals.navs >= 5, `Expected >= 5 <nav> landmarks, found ${report.totals.navs}`);
  assert.ok(report.totals.inputs >= 200, `Expected >= 200 <input> elements, found ${report.totals.inputs}`);
  assert.ok(report.totals.imgs >= 1, `Expected >= 1 <img> elements, found ${report.totals.imgs}`);

  assert.equal(report.byRule[WCAG_AUDIT_RULES.MISSING_IMG_ALT], 0);
  assert.equal(report.byRule[WCAG_AUDIT_RULES.CLICKABLE_STATIC_ELEMENT], 0);
  assert.equal(report.byRule[WCAG_AUDIT_RULES.MISSING_NAV_LABEL], 0);
  assert.equal(report.byRule[WCAG_AUDIT_RULES.DUPLICATE_NAV_LABEL], 0);
  assert.equal(report.byRule[WCAG_AUDIT_RULES.POSITIVE_TABINDEX], 0);
  assert.equal(report.byRule[WCAG_AUDIT_RULES.DARK_TAILWIND_CLASS], 0);

  // Only the 3 tracked Wave C placeholder-input files (12 inputs) may surface UNLABELED_INPUT until fixed at 15:01 IST
  const trackedWaveCInputFiles = new Set([
    'src/components/CoreOpsPanel.tsx',
    'src/components/DisputesOpsPanel.tsx',
    'src/views/PrototypeView.tsx',
  ]);
  const unexpectedViolations = report.violations.filter(
    (v) => !(v.rule === WCAG_AUDIT_RULES.UNLABELED_INPUT && trackedWaveCInputFiles.has(v.file))
  );
  assert.deepEqual(
    unexpectedViolations,
    [],
    `Unexpected WCAG static violations across src/:\n${JSON.stringify(unexpectedViolations, null, 2)}`
  );
});

test('[V4-WCAG-03] Detects missing alt on <img> while allowing descriptive alt, empty decorative alt="", and valid expressions', () => {
  const tsx = `
    export function Gallery({ label }: { label: string }) {
      return (
        <div>
          <img src="/bad-missing.png" className="w-10" />
          <img src="/bad-undef.png" alt={undefined} />
          <img src="/bad-null.png" alt={null} />
          <img src="/good-text.png" alt="Banquet check-in badge" />
          <img src="/good-decorative.png" alt="" aria-hidden="true" />
          <img src="/good-expr.png" alt={label} />
        </div>
      );
    }
  `;
  const res = auditWcagSourceFile('src/components/Gallery.tsx', tsx);
  assert.equal(res.imgCount, 6);
  assert.equal(res.violations.length, 3);
  assert.ok(res.violations.every((v) => v.rule === WCAG_AUDIT_RULES.MISSING_IMG_ALT));
  assert.deepEqual(
    res.violations.map((v) => v.line),
    [5, 6, 7]
  );
});

test('[V4-WCAG-04] Flags clickable <div>/<span> lacking interactive role or keyboard handler without false spoofing from inner callbacks', () => {
  const tsx = `
    export function CardList({ onSelect }: { onSelect: () => void }) {
      return (
        <section>
          <div onClick={onSelect} className="cursor-pointer">No role or key</div>
          <span onClick={onSelect} role="button">Role without keyboard handler</span>
          <div onClick={onSelect} onKeyDown={(e) => { if (e.key === 'Enter') onSelect(); }}>
            Keyboard without role
          </div>
          <div
            onClick={() => renderInner(<span role="button">Nested Trap</span>)}
            className="trap"
          >
            Callback inner span role must not spoof outer div
          </div>
          <div
            role="button"
            tabIndex={0}
            onClick={onSelect}
            onKeyDown={(e) => { if (e.key === 'Enter') onSelect(); }}
          >
            Compliant composite button
          </div>
          <div aria-hidden="true" onClick={onSelect}>Backdrop click dismiss</div>
          <span role="presentation" onClick={onSelect}>Presentational stopPropagation</span>
        </section>
      );
    }
  `;
  const res = auditWcagSourceFile('src/components/CardList.tsx', tsx);
  assert.equal(res.clickableStaticCount, 7);
  assert.equal(res.violations.length, 4);
  assert.ok(res.violations.every((v) => v.rule === WCAG_AUDIT_RULES.CLICKABLE_STATIC_ELEMENT));
  assert.match(res.violations[0].detail, /interactive role.*keyboard handler/);
  assert.match(res.violations[1].detail, /keyboard handler/);
  assert.match(res.violations[2].detail, /interactive role/);
  assert.match(res.violations[3].detail, /interactive role.*keyboard handler/);
});

test('[V4-WCAG-05] Catches missing, blank, intra-file duplicate, and cross-file duplicate <nav aria-label> landmarks', () => {
  const navA = `
    export function NavPanelA() {
      return (
        <header>
          <nav><a href="/a">Unlabeled</a></nav>
          <nav aria-label="   "><a href="/b">Blank</a></nav>
          <nav aria-label="Shift Controls"><a href="/c">One</a></nav>
          <nav aria-label={"shift controls"}><a href="/d">Duplicate</a></nav>
          <nav aria-labelledby="custom-nav-hdr"><a href="/e">LabelledBy</a></nav>
        </header>
      );
    }
  `;
  const navB = `
    export function NavPanelB() {
      return (
        <aside>
          <nav aria-label="Shift Controls"><a href="/f">Cross-file dupe</a></nav>
        </aside>
      );
    }
  `;
  const singleRes = auditWcagSourceFile('src/components/NavPanelA.tsx', navA);
  assert.equal(singleRes.navCount, 5);
  assert.equal(
    singleRes.violations.filter((v) => v.rule === WCAG_AUDIT_RULES.MISSING_NAV_LABEL).length,
    2
  );
  assert.equal(
    singleRes.violations.filter((v) => v.rule === WCAG_AUDIT_RULES.DUPLICATE_NAV_LABEL).length,
    1
  );

  const crossReport = auditWcagSourceFiles(
    [
      { file: 'src/components/NavPanelA.tsx', content: navA },
      { file: 'src/components/NavPanelB.tsx', content: navB },
    ],
    { checkCrossFileNavDuplicates: true }
  );
  assert.equal(crossReport.byRule[WCAG_AUDIT_RULES.MISSING_NAV_LABEL], 2);
  assert.equal(crossReport.byRule[WCAG_AUDIT_RULES.DUPLICATE_NAV_LABEL], 2);
});

test('[V4-WCAG-06] Enforces accessible labeling on <input> across placeholder-only failures, htmlFor matching, wrapped labels, and hidden inputs', () => {
  const tsx = `
    export function ShiftForm({ dynamicId }: { dynamicId: string }) {
      return (
        <form>
          <input type="text" placeholder="Phone number only placeholder" />
          <label htmlFor="mismatched-for">Shift Title</label>
          <input id="actual-title-id" type="text" />

          <label htmlFor="ok-static">Site Code</label>
          <input id="ok-static" type="text" />

          <label htmlFor={dynamicId}>Notes</label>
          <input id={dynamicId} type="text" />

          <label className="flex items-center gap-2">
            <input type="checkbox" />
            <span>Accept DPDP terms</span>
          </label>

          <input type="search" aria-label="Search workers" />
          <input type="text" aria-labelledby="ext-label" />
          <input type="text" title="Direct badge code" />
          <input type="hidden" name="csrf" value="abc" />
        </form>
      );
    }
  `;
  const res = auditWcagSourceFile('src/components/ShiftForm.tsx', tsx);
  assert.equal(res.inputCount, 9);
  assert.equal(res.violations.length, 2);
  assert.ok(res.violations.every((v) => v.rule === WCAG_AUDIT_RULES.UNLABELED_INPUT));
  assert.deepEqual(
    res.violations.map((v) => v.line),
    [5, 7]
  );
});

test('[V4-WCAG-07] Enforces Light-Mode-only policy (TSX + CSS) and zero positive tabIndex while ignoring comments', () => {
  const tsx = `
    // Commented dark:bg-black and tabIndex={9} should be ignored
    /* Multi-line comment: dark:text-white */
    export function ThemeCheck({ ok }: { ok: boolean }) {
      return (
        <div className={\`bg-[var(--ao-surface)] \${ok ? 'text-slate-900' : 'dark:bg-slate-900'}\`}>
          {/* JSX comment: <img src="ignored.png" /> dark:border-red-500 */}
          <button type="button" tabIndex={4}>Bad Focus Jump</button>
          <button type="button" tabIndex={ok ? 0 : -1}>Valid Roving Focus</button>
          <a href="https://example.com/guide">Valid Link</a>
        </div>
      );
    }
  `;
  const css = `
    /* prefers-color-scheme: dark is ignored in comments */
    @custom-variant dark (&:where(.dark, .dark *));
    @media (prefers-color-scheme: dark) { body { background: #000; } }
  `;

  const tsxRes = auditWcagSourceFile('src/components/ThemeCheck.tsx', tsx);
  assert.equal(tsxRes.violations.length, 2);
  assert.equal(tsxRes.violations[0].rule, WCAG_AUDIT_RULES.POSITIVE_TABINDEX);
  assert.equal(tsxRes.violations[1].rule, WCAG_AUDIT_RULES.DARK_TAILWIND_CLASS);

  const cssRes = auditWcagSourceFile('src/index.css', css);
  assert.equal(cssRes.violations.length, 2);
  assert.ok(cssRes.violations.every((v) => v.rule === WCAG_AUDIT_RULES.DARK_TAILWIND_CLASS));
});

test('[V4-WCAG-08] Respects ignoredFiles option and computes accurate batch rule aggregations', () => {
  const report = auditWcagSourceFiles(
    [
      { file: 'src/views/LegacySkipped.tsx', content: '<div className="dark:bg-zinc-900"><img src="/x.png" /></div>' },
      { file: 'src/views/CleanView.tsx', content: '<main><img src="/ok.png" alt="Verified" /></main>' },
      { file: 'src/views/BrokenView.tsx', content: '<main><img src="/bad.png" /></main>' },
    ],
    { ignoredFiles: ['src/views/LegacySkipped.tsx'] }
  );

  assert.equal(report.ok, false);
  assert.equal(report.filesScanned, 3);
  assert.equal(report.filesWithViolations, 1);
  assert.equal(report.violationCount, 1);
  assert.equal(report.byRule[WCAG_AUDIT_RULES.MISSING_IMG_ALT], 1);
  assert.equal(report.byRule[WCAG_AUDIT_RULES.DARK_TAILWIND_CLASS], 0);
  assert.equal(report.totals.imgs, 2);
});

test('[V4-WCAG-09] Handles multiline TSX arrow callbacks and generic casts without premature opening-tag truncation', () => {
  const tsx = `
    export function ComplexField({ onVal }: { onVal: (v: string) => void }) {
      return (
        <div>
          <label htmlFor="complex-id">Settlement Reference</label>
          <input
            id="complex-id"
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
              if (e.target.value.length > 0) onVal(e.target.value);
            }}
            className="min-h-11 px-3"
          />
          <img
            src="/arrow-prop.png"
            onError={(ev) => {
              if (ev.currentTarget.width > 0) onVal('err');
            }}
          />
        </div>
      );
    }
  `;
  const res = auditWcagSourceFile('src/components/ComplexField.tsx', tsx);
  assert.equal(res.inputCount, 1);
  assert.equal(res.imgCount, 1);
  assert.equal(res.violations.length, 1);
  assert.equal(res.violations[0].rule, WCAG_AUDIT_RULES.MISSING_IMG_ALT);
  assert.equal(res.violations[0].line, 13);
});
