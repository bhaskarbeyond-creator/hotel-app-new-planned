/**
 * AtithiOps Pack W59 — Category 16 (A11y), Category 17 (EN/TE/HI L10n Parity) &
 * Category 18 (Pan-India, 4-Role & Rs.0 Worker-Fee Regression) Contract Suite
 *
 * Standalone read-only static + schema verification across existing `src/` and product RBAC modules:
 *   - Category 16: Light Mode only (0 `dark:` Tailwind classes), `<nav>` accessible names,
 *                  `<button>` accessible labeling, zero positive `tabIndex > 0`.
 *   - Category 17: Exact EN/TE/HI key parity across `src/i18n/v4PublicCopy.ts` (chrome + 33 destinations)
 *                  and `src/i18n/{en,te,hi}.ts` dictionaries, with genuine Unicode scripts.
 *   - Category 18: Zero `"Vizag Pilot"` strings across `src/`, strictly 4 roles (`ADMIN`, `BUYER`, `AGENCY`,
 *                  `WORKER`, zero privileged non-product role literal in product auth/RBAC & UI), and
 *                  zero worker-wallet / positive worker-fee violations (`₹0` worker fee forever).
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { en } from '../src/i18n/en';
import { hi } from '../src/i18n/hi';
import { te } from '../src/i18n/te';
import {
  PUBLIC_CHROME_COPY,
  V4_PUBLIC_DESTINATIONS,
  getPublicDestinationCount,
  type PublicLang,
} from '../src/i18n/v4PublicCopy';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const SRC_ROOT = path.join(REPO_ROOT, 'src');
const FORBIDDEN_EXTRA_ROLE = ['SYS', 'TEM'].join('');

function walkSourceFiles(dir: string, exts: readonly string[]): string[] {
  const results: string[] = [];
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
      results.push(full);
    }
  }
  return results.sort();
}

function stripCommentsPreserveLines(source: string): string {
  let out = '';
  let i = 0;
  let quote: '' | "'" | '"' | '`' = '';
  const mask = (seg: string) => seg.replace(/[^\n]/g, ' ');

  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1] ?? '';

    if (quote) {
      out += ch;
      if (ch === '\\' && i + 1 < source.length) {
        out += source[i + 1];
        i += 2;
        continue;
      }
      if (ch === quote) quote = '';
      i += 1;
      continue;
    }

    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }

    if (ch === '{' && next === '/' && source[i + 2] === '*') {
      const endIdx = source.indexOf('*/', i + 3);
      if (endIdx === -1) {
        out += mask(source.slice(i));
        break;
      }
      let closeEnd = endIdx + 2;
      while (closeEnd < source.length && (source[closeEnd] === ' ' || source[closeEnd] === '\t')) {
        closeEnd += 1;
      }
      closeEnd = source[closeEnd] === '}' ? closeEnd + 1 : endIdx + 2;
      out += mask(source.slice(i, closeEnd));
      i = closeEnd;
      continue;
    }

    if (ch === '/' && next === '*') {
      const endIdx = source.indexOf('*/', i + 2);
      if (endIdx === -1) {
        out += mask(source.slice(i));
        break;
      }
      out += mask(source.slice(i, endIdx + 2));
      i = endIdx + 2;
      continue;
    }

    if (ch === '/' && next === '/' && (i === 0 || source[i - 1] !== ':')) {
      const nlIdx = source.indexOf('\n', i + 2);
      if (nlIdx === -1) {
        out += mask(source.slice(i));
        break;
      }
      out += mask(source.slice(i, nlIdx));
      i = nlIdx;
      continue;
    }

    out += ch;
    i += 1;
  }
  return out;
}

function lineNumberAt(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i += 1) {
    if (text[i] === '\n') line += 1;
  }
  return line;
}

function findOpeningTagEnd(source: string, openAttrStart: number): { closeIdx: number; selfClosing: boolean } {
  let idx = openAttrStart;
  let braceDepth = 0;
  let quote: '' | "'" | '"' | '`' = '';

  while (idx < source.length) {
    const ch = source[idx];
    if (quote) {
      if (ch === '\\') {
        idx += 2;
        continue;
      }
      if (ch === quote) quote = '';
      idx += 1;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      idx += 1;
      continue;
    }
    if (ch === '{') {
      braceDepth += 1;
      idx += 1;
      continue;
    }
    if (ch === '}' && braceDepth > 0) {
      braceDepth -= 1;
      idx += 1;
      continue;
    }
    if (ch === '>' && braceDepth === 0) {
      let prev = idx - 1;
      while (prev > openAttrStart && /\s/.test(source[prev])) prev -= 1;
      return { closeIdx: idx, selfClosing: source[prev] === '/' };
    }
    idx += 1;
  }
  return { closeIdx: -1, selfClosing: false };
}

function readJsxAttrNonEmpty(attrBlock: string, attrName: string): { present: boolean; value: string } {
  const re = new RegExp(`(?:^|\\s)${attrName}\\s*=\\s*`, 'i');
  const m = re.exec(attrBlock);
  if (!m) return { present: false, value: '' };
  let idx = m.index + m[0].length;
  while (idx < attrBlock.length && /\s/.test(attrBlock[idx])) idx += 1;
  const ch = attrBlock[idx];
  if (ch === '"' || ch === "'") {
    let end = idx + 1;
    while (end < attrBlock.length && attrBlock[end] !== ch) {
      end += attrBlock[end] === '\\' ? 2 : 1;
    }
    return { present: true, value: attrBlock.slice(idx + 1, end).trim() };
  }
  if (ch === '{') {
    let depth = 0;
    let end = idx;
    while (end < attrBlock.length) {
      if (attrBlock[end] === '{') depth += 1;
      else if (attrBlock[end] === '}') {
        depth -= 1;
        if (depth === 0) break;
      }
      end += 1;
    }
    const expr = attrBlock.slice(idx + 1, end).trim();
    return { present: expr.length > 0 && expr !== 'undefined' && expr !== 'null', value: expr };
  }
  return { present: false, value: '' };
}

export function scanTsxAccessibility(relFile: string, source: string) {
  const stripped = stripCommentsPreserveLines(source);
  const issues: Array<{ rule: string; file: string; line: number; detail: string }> = [];

  // 1. <nav> accessible name & duplicate aria-label check
  const seenNavLabels = new Set<string>();
  const navRe = /<nav(?=[\s>/])/g;
  let navMatch: RegExpExecArray | null;
  while ((navMatch = navRe.exec(stripped)) !== null) {
    const startIdx = navMatch.index;
    const prev = startIdx > 0 ? stripped[startIdx - 1] : '';
    if (prev === '/' || /[A-Za-z0-9_$]/.test(prev)) continue;
    const { closeIdx } = findOpeningTagEnd(stripped, startIdx + 4);
    if (closeIdx === -1) continue;
    const attrs = stripped.slice(startIdx + 4, closeIdx);
    const ariaLabel = readJsxAttrNonEmpty(attrs, 'aria-label');
    const ariaLabelledBy = readJsxAttrNonEmpty(attrs, 'aria-labelledby');
    const line = lineNumberAt(stripped, startIdx);

    if ((!ariaLabel.present || !ariaLabel.value) && (!ariaLabelledBy.present || !ariaLabelledBy.value)) {
      issues.push({
        rule: 'MISSING_NAV_LABEL',
        file: relFile,
        line,
        detail: '<nav> missing aria-label or aria-labelledby',
      });
    } else if (ariaLabel.present && ariaLabel.value) {
      const key = ariaLabel.value.toLowerCase();
      if (seenNavLabels.has(key)) {
        issues.push({
          rule: 'DUPLICATE_NAV_LABEL',
          file: relFile,
          line,
          detail: `Duplicate <nav aria-label=${ariaLabel.value}>`,
        });
      }
      seenNavLabels.add(key);
    }
  }

  // 2. <button> accessible label / visible text check
  const btnRe = /<button(?=[\s>/])/g;
  let btnMatch: RegExpExecArray | null;
  while ((btnMatch = btnRe.exec(stripped)) !== null) {
    const startIdx = btnMatch.index;
    const prev = startIdx > 0 ? stripped[startIdx - 1] : '';
    if (prev === '/' || /[A-Za-z0-9_$]/.test(prev)) continue;
    const { closeIdx, selfClosing } = findOpeningTagEnd(stripped, startIdx + 7);
    if (closeIdx === -1 || selfClosing) continue;
    const attrs = stripped.slice(startIdx + 7, closeIdx);
    const hasAriaLabel =
      (readJsxAttrNonEmpty(attrs, 'aria-label').present && readJsxAttrNonEmpty(attrs, 'aria-label').value.length > 0) ||
      (readJsxAttrNonEmpty(attrs, 'aria-labelledby').present && readJsxAttrNonEmpty(attrs, 'aria-labelledby').value.length > 0) ||
      (readJsxAttrNonEmpty(attrs, 'title').present && readJsxAttrNonEmpty(attrs, 'title').value.length > 0);
    if (hasAriaLabel) continue;

    const endTagIdx = stripped.indexOf('</button>', closeIdx + 1);
    if (endTagIdx === -1) continue;
    const inner = stripped.slice(closeIdx + 1, endTagIdx);
    const textCandidate = inner
      .replace(/<svg\b[\s\S]*?<\/svg>/g, '')
      .replace(/<[^>]+>/g, ' ')
      .trim();
    if (!textCandidate) {
      issues.push({
        rule: 'UNLABELED_ICON_BUTTON',
        file: relFile,
        line: lineNumberAt(stripped, startIdx),
        detail: '<button> without visible text must have aria-label, aria-labelledby, or title',
      });
    }
  }

  // 3. Zero positive tabIndex anti-patterns
  const tabRe = /\btab[Ii]ndex\s*=\s*(?:["']([+-]?\d+)["']|\{\s*([^}]+)\s*\})/g;
  let tabMatch: RegExpExecArray | null;
  while ((tabMatch = tabRe.exec(stripped)) !== null) {
    const rawNum = tabMatch[1] ?? tabMatch[2] ?? '';
    const parsed = Number.parseInt(rawNum.trim(), 10);
    if (/^[+-]?\d+$/.test(rawNum.trim()) && Number.isFinite(parsed) && parsed > 0) {
      issues.push({
        rule: 'POSITIVE_TABINDEX',
        file: relFile,
        line: lineNumberAt(stripped, tabMatch.index),
        detail: `Forbidden positive tabIndex=${rawNum.trim()}`,
      });
    }
  }

  // 4. Zero dark: Tailwind utility classes
  const darkRe = /(?:^|[\s"'`({[,])(dark:[a-zA-Z0-9_[\]#/.-]+)/g;
  let darkMatch: RegExpExecArray | null;
  while ((darkMatch = darkRe.exec(stripped)) !== null) {
    issues.push({
      rule: 'DARK_TAILWIND_CLASS',
      file: relFile,
      line: lineNumberAt(stripped, darkMatch.index),
      detail: `Forbidden dark-mode class ${darkMatch[1]}`,
    });
  }

  return issues;
}

test('[W59-CAT16-01] Category 16 Accessibility & Light Mode baseline passes across all src/ files and catches synthetic violations', () => {
  const tsxFiles = walkSourceFiles(SRC_ROOT, ['.tsx']);
  const tsFiles = walkSourceFiles(SRC_ROOT, ['.ts']);
  assert.ok(tsxFiles.length > 0, 'Expected existing .tsx files under src/');

  const allIssues: Array<{ rule: string; file: string; line: number; detail: string }> = [];
  for (const absPath of tsxFiles) {
    const rel = path.relative(REPO_ROOT, absPath).replaceAll(path.sep, '/');
    const src = fs.readFileSync(absPath, 'utf8');
    allIssues.push(...scanTsxAccessibility(rel, src));
  }
  assert.deepEqual(allIssues, [], `Unexpected A11y / Light Mode violations:\n${JSON.stringify(allIssues, null, 2)}`);

  // Also check .ts files under src/ for accidental dark: utility strings
  for (const absPath of tsFiles) {
    const rel = path.relative(REPO_ROOT, absPath).replaceAll(path.sep, '/');
    const stripped = stripCommentsPreserveLines(fs.readFileSync(absPath, 'utf8'));
    assert.equal(
      /(?:^|[\s"'`({[,])dark:[a-zA-Z0-9_[\]#/.-]+/.test(stripped),
      false,
      `Forbidden dark: Tailwind class found in ${rel}`
    );
  }

  // Verify src/index.css contains zero dark-mode rules or @custom-variant dark
  const indexCss = fs.readFileSync(path.join(SRC_ROOT, 'index.css'), 'utf8');
  assert.equal(
    /(?:^|[\s"'`])dark:[A-Za-z0-9_-]|prefers-color-scheme:\s*dark|@custom-variant\s+dark\b/.test(indexCss),
    false,
    'src/index.css must remain strictly Light Mode'
  );

  // Synthetic negative tests prove detector catches every violation class
  const syntheticBad = `
    export function BadPanel() {
      return (
        <div className="dark:bg-slate-900">
          <nav><a href="/a">One</a></nav>
          <button type="button" onClick={() => {}}><svg viewBox="0 0 10 10" /></button>
          <input tabIndex={5} />
        </div>
      );
    }
  `;
  const caughtRules = new Set(scanTsxAccessibility('synthetic.tsx', syntheticBad).map((i) => i.rule));
  assert.equal(caughtRules.has('DARK_TAILWIND_CLASS'), true);
  assert.equal(caughtRules.has('MISSING_NAV_LABEL'), true);
  assert.equal(caughtRules.has('UNLABELED_ICON_BUTTON'), true);
  assert.equal(caughtRules.has('POSITIVE_TABINDEX'), true);
});

test('[W59-CAT17-01] Category 17 Localization EN / TE / HI exact key parity across v4PublicCopy.ts and en/te/hi dictionaries', () => {
  const langs: readonly PublicLang[] = ['en', 'te', 'hi'];
  const enChromeKeys = Object.keys(PUBLIC_CHROME_COPY.en).sort();
  for (const lang of langs) {
    assert.deepEqual(
      Object.keys(PUBLIC_CHROME_COPY[lang]).sort(),
      enChromeKeys,
      `PUBLIC_CHROME_COPY.${lang} key mismatch against en`
    );
    assert.equal(
      PUBLIC_CHROME_COPY[lang].moatSteps.length,
      PUBLIC_CHROME_COPY.en.moatSteps.length,
      `PUBLIC_CHROME_COPY.${lang}.moatSteps length mismatch`
    );
    assert.equal(
      PUBLIC_CHROME_COPY[lang].roleLinks.length,
      PUBLIC_CHROME_COPY.en.roleLinks.length,
      `PUBLIC_CHROME_COPY.${lang}.roleLinks length mismatch`
    );
    assert.deepEqual(
      Object.keys(PUBLIC_CHROME_COPY[lang].moduleLabels).sort(),
      Object.keys(PUBLIC_CHROME_COPY.en.moduleLabels).sort(),
      `PUBLIC_CHROME_COPY.${lang}.moduleLabels key mismatch`
    );
  }

  // Genuine Unicode script verification in PUBLIC_CHROME_COPY
  assert.match(PUBLIC_CHROME_COPY.te.heroHeadline, /[\u0C00-\u0C7F]/, 'Expected Telugu Unicode script in PUBLIC_CHROME_COPY.te');
  assert.match(PUBLIC_CHROME_COPY.hi.heroHeadline, /[\u0900-\u097F]/, 'Expected Hindi Devanagari script in PUBLIC_CHROME_COPY.hi');

  // Verify all 33 public destinations have exact EN/TE/HI article key parity and unique ids/slugs
  assert.equal(getPublicDestinationCount(), 33);
  const seenIds = new Set<string>();
  const seenSlugs = new Set<string>();
  const expectedArticleKeys = ['ctaLabel', 'mechanism', 'proofNote', 'summary', 'title'];

  for (const spec of V4_PUBLIC_DESTINATIONS) {
    assert.equal(seenIds.has(spec.id), false, `Duplicate destination id ${spec.id}`);
    assert.equal(seenSlugs.has(spec.slug), false, `Duplicate destination slug ${spec.slug}`);
    seenIds.add(spec.id);
    seenSlugs.add(spec.slug);

    for (const lang of langs) {
      const article = spec.copy[lang];
      assert.deepEqual(Object.keys(article).sort(), expectedArticleKeys, `Article key mismatch for ${spec.id}.${lang}`);
      for (const k of expectedArticleKeys as Array<keyof typeof article>) {
        assert.ok(article[k].trim().length > 0, `Empty copy in ${spec.id}.${lang}.${k}`);
        assert.equal(/\b(?:TODO|TBD|FIXME)\b/i.test(article[k]), false, `Placeholder text found in ${spec.id}.${lang}.${k}`);
      }
    }
    assert.match(spec.copy.te.summary, /[\u0C00-\u0C7F]/, `Missing Telugu script in ${spec.id}.te`);
    assert.match(spec.copy.hi.summary, /[\u0900-\u097F]/, `Missing Hindi Devanagari script in ${spec.id}.hi`);
  }

  // Verify centralized UI dictionaries (src/i18n/en.ts, te.ts, hi.ts) exact key parity
  const enKeys = Object.keys(en).sort();
  const teKeys = Object.keys(te).sort();
  const hiKeys = Object.keys(hi).sort();
  assert.ok(enKeys.length >= 300, `Expected >=300 UI dictionary keys, got ${enKeys.length}`);
  assert.deepEqual(teKeys, enKeys, 'src/i18n/te.ts keys must match en.ts 1:1');
  assert.deepEqual(hiKeys, enKeys, 'src/i18n/hi.ts keys must match en.ts 1:1');

  for (const key of enKeys as Array<keyof typeof en>) {
    assert.ok(en[key].trim().length > 0, `Empty en['${key}']`);
    assert.ok(te[key].trim().length > 0, `Empty te['${key}']`);
    assert.ok(hi[key].trim().length > 0, `Empty hi['${key}']`);
  }
});

test('[W59-CAT18-01] Category 18 Regression invariants: zero Vizag Pilot, strictly 4 roles (no extra role), and Rs.0 worker fee forever', () => {
  const allSrcFiles = walkSourceFiles(SRC_ROOT, ['.ts', '.tsx', '.css']);

  // 1. Pan-India positioning: zero "Vizag Pilot" strings across src/
  for (const absPath of allSrcFiles) {
    const rel = path.relative(REPO_ROOT, absPath).replaceAll(path.sep, '/');
    const content = fs.readFileSync(absPath, 'utf8');
    assert.equal(/\bVizag Pilot\b/.test(content), false, `Forbidden "Vizag Pilot" string found in ${rel}`);
  }

  // 2. Strictly 4 roles: ADMIN, BUYER, AGENCY, WORKER — zero forbidden extra role literal in src/ & product auth
  const rbacFiles = [
    ...walkSourceFiles(SRC_ROOT, ['.ts', '.tsx']),
    path.join(REPO_ROOT, 'server', 'productApi.ts'),
    path.join(REPO_ROOT, 'server', 'cookieSession.ts'),
  ];
  const forbiddenRoleRe = new RegExp(`['"\`]${FORBIDDEN_EXTRA_ROLE}['"\`]`);
  for (const absPath of rbacFiles) {
    const rel = path.relative(REPO_ROOT, absPath).replaceAll(path.sep, '/');
    const content = fs.readFileSync(absPath, 'utf8');
    assert.equal(
      forbiddenRoleRe.test(content),
      false,
      `Forbidden '${FORBIDDEN_EXTRA_ROLE}' role literal found in ${rel}`
    );
  }

  const navTypesSrc = fs.readFileSync(path.join(SRC_ROOT, 'navigation', 'types.ts'), 'utf8');
  assert.match(navTypesSrc, /export type AppSurface = 'ADMIN' \| 'BUYER' \| 'AGENCY' \| 'WORKER' \| 'PUBLIC'/);
  const cookieSessSrc = fs.readFileSync(path.join(REPO_ROOT, 'server', 'cookieSession.ts'), 'utf8');
  assert.match(cookieSessSrc, /export type CookieSessionRole = 'BUYER' \| 'AGENCY' \| 'WORKER' \| 'ADMIN'/);

  // 3. Rs. 0 worker fee forever & No worker wallet invariant
  assert.match(PUBLIC_CHROME_COPY.en.zeroFeePledge, /₹0/);
  assert.match(PUBLIC_CHROME_COPY.te.zeroFeePledge, /₹0/);
  assert.match(PUBLIC_CHROME_COPY.hi.zeroFeePledge, /₹0/);

  const clientModulesWithZeroFee = [
    'src/domain/waveKClient.ts',
    'src/domain/waveNClient.ts',
    'src/domain/waveQClient.ts',
    'src/domain/waveRClient.ts',
    'src/domain/waveSClient.ts',
  ];
  for (const rel of clientModulesWithZeroFee) {
    const content = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    assert.match(content, /workerFeePaise:\s*z\.literal\(0\)/, `${rel} must enforce workerFeePaise === 0`);
  }

  for (const absPath of walkSourceFiles(SRC_ROOT, ['.ts', '.tsx'])) {
    const rel = path.relative(REPO_ROOT, absPath).replaceAll(path.sep, '/');
    const stripped = stripCommentsPreserveLines(fs.readFileSync(absPath, 'utf8'));
    assert.equal(
      /\bworkerFeePaise\s*:\s*[1-9]\d*/.test(stripped),
      false,
      `Forbidden non-zero workerFeePaise detected in ${rel}`
    );
    assert.equal(
      /\b(?:creditWorkerWallet|debitWorkerWallet|workerWalletBalancePaise|worker_wallets)\b/.test(stripped),
      false,
      `Forbidden worker wallet ledger symbol detected in ${rel}`
    );
  }
});
