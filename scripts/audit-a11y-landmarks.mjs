#!/usr/bin/env node
/**
 * Pack W15 — Static WCAG 2.1 AA Landmark & Light-Mode Hygiene Audit Gate
 *
 * Scans `src/views/*.tsx` and `src/components/*.tsx` (including nested subfolders
 * such as `src/components/archetypes/*.tsx`, excluding test specs) for:
 *   1. MISSING_NAV_LABEL   — every `<nav>` must carry a non-empty `aria-label` or `aria-labelledby`.
 *   2. DUPLICATE_NAV_LABEL — duplicate `<nav aria-label="...">` names within the same file.
 *   3. DARK_TAILWIND_CLASS — zero `dark:*` Tailwind utility classes (light-mode only UI).
 *   4. VIZAG_PILOT_STRING  — zero `"Vizag Pilot"` strings in scanned UI components/views.
 *   5. POSITIVE_TABINDEX   — zero raw `tabIndex > 0` anti-patterns (`tabIndex={0}` / `{-1}` allowed).
 *
 * Usage:
 *   node scripts/audit-a11y-landmarks.mjs
 *   node scripts/audit-a11y-landmarks.mjs --json
 *   node scripts/audit-a11y-landmarks.mjs --root /path/to/repo
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = path.resolve(__dirname, '..');

export const DEFAULT_SCAN_DIRS = Object.freeze(['src/views', 'src/components']);

export const A11Y_AUDIT_RULES = Object.freeze({
  MISSING_NAV_LABEL: 'MISSING_NAV_LABEL',
  DUPLICATE_NAV_LABEL: 'DUPLICATE_NAV_LABEL',
  DARK_TAILWIND_CLASS: 'DARK_TAILWIND_CLASS',
  VIZAG_PILOT_STRING: 'VIZAG_PILOT_STRING',
  POSITIVE_TABINDEX: 'POSITIVE_TABINDEX',
});

/**
 * Strips JS/TS block comments, line comments, and JSX `{/* ... *\/}` comments while
 * preserving newlines so reported line numbers remain exact, and respecting quoted
 * strings / template literals so URLs like `https://...` inside strings stay intact.
 *
 * @param {string} source
 * @returns {string}
 */
export function stripCommentsPreserveLines(source) {
  let out = '';
  let i = 0;
  const len = source.length;
  /** @type {'' | "'" | '"' | '`'} */
  let quote = '';

  const maskComment = (segment) => segment.replace(/[^\n]/g, ' ');

  while (i < len) {
    const ch = source[i];
    const next = source[i + 1] ?? '';

    if (quote) {
      out += ch;
      if (ch === '\\' && i + 1 < len) {
        out += source[i + 1];
        i += 2;
        continue;
      }
      if (ch === quote) {
        quote = '';
      }
      i += 1;
      continue;
    }

    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }

    // JSX comment {/* ... */}
    if (ch === '{' && next === '/' && source[i + 2] === '*') {
      const endIdx = source.indexOf('*/', i + 3);
      if (endIdx === -1) {
        out += maskComment(source.slice(i));
        break;
      }
      let closeEnd = endIdx + 2;
      while (closeEnd < len && (source[closeEnd] === ' ' || source[closeEnd] === '\t')) {
        closeEnd += 1;
      }
      if (source[closeEnd] === '}') {
        closeEnd += 1;
      } else {
        closeEnd = endIdx + 2;
      }
      out += maskComment(source.slice(i, closeEnd));
      i = closeEnd;
      continue;
    }

    // Block comment /* ... */
    if (ch === '/' && next === '*') {
      const endIdx = source.indexOf('*/', i + 2);
      if (endIdx === -1) {
        out += maskComment(source.slice(i));
        break;
      }
      const closeEnd = endIdx + 2;
      out += maskComment(source.slice(i, closeEnd));
      i = closeEnd;
      continue;
    }

    // Line comment // ... (avoid matching `https://` if ever outside quotes)
    if (ch === '/' && next === '/' && (i === 0 || source[i - 1] !== ':')) {
      const nlIdx = source.indexOf('\n', i + 2);
      if (nlIdx === -1) {
        out += maskComment(source.slice(i));
        break;
      }
      out += maskComment(source.slice(i, nlIdx));
      i = nlIdx;
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

/**
 * Computes 1-based line number for a character offset.
 *
 * @param {string} content
 * @param {number} offset
 * @returns {number}
 */
function lineNumberAt(content, offset) {
  let line = 1;
  for (let i = 0; i < offset && i < content.length; i += 1) {
    if (content[i] === '\n') line += 1;
  }
  return line;
}

/**
 * Reads a JSX attribute (`aria-label` or `aria-labelledby`) from an opening tag slice.
 *
 * @param {string} attrBlock
 * @param {string} attrName
 * @returns {{ present: boolean; nonEmpty: boolean; staticValue: string | null; rawValue: string }}
 */
function parseJsxAttribute(attrBlock, attrName) {
  const attrRe = new RegExp(`(?:^|\\s)${attrName}\\s*=\\s*`, 'i');
  const match = attrRe.exec(attrBlock);
  if (!match) {
    return { present: false, nonEmpty: false, staticValue: null, rawValue: '' };
  }

  let idx = match.index + match[0].length;
  while (idx < attrBlock.length && /\s/.test(attrBlock[idx])) idx += 1;
  if (idx >= attrBlock.length) {
    return { present: true, nonEmpty: false, staticValue: null, rawValue: '' };
  }

  const startCh = attrBlock[idx];
  if (startCh === '"' || startCh === "'") {
    let end = idx + 1;
    while (end < attrBlock.length) {
      if (attrBlock[end] === '\\') {
        end += 2;
        continue;
      }
      if (attrBlock[end] === startCh) break;
      end += 1;
    }
    const raw = attrBlock.slice(idx + 1, end);
    const trimmed = raw.trim();
    return {
      present: true,
      nonEmpty: trimmed.length > 0,
      staticValue: trimmed,
      rawValue: raw,
    };
  }

  if (startCh === '{') {
    let depth = 0;
    let end = idx;
    /** @type {'' | "'" | '"' | '`'} */
    let q = '';
    while (end < attrBlock.length) {
      const c = attrBlock[end];
      if (q) {
        if (c === '\\') {
          end += 2;
          continue;
        }
        if (c === q) q = '';
        end += 1;
        continue;
      }
      if (c === "'" || c === '"' || c === '`') {
        q = c;
        end += 1;
        continue;
      }
      if (c === '{') depth += 1;
      else if (c === '}') {
        depth -= 1;
        if (depth === 0) {
          end += 1;
          break;
        }
      }
      end += 1;
    }

    const expr = attrBlock.slice(idx + 1, Math.max(idx + 1, end - 1)).trim();
    const quotedMatch = expr.match(/^(["'`])([\s\S]*)\1$/);
    if (quotedMatch) {
      const inner = quotedMatch[2].trim();
      return {
        present: true,
        nonEmpty: inner.length > 0,
        staticValue: inner,
        rawValue: inner,
      };
    }

    return {
      present: true,
      nonEmpty: expr.length > 0 && expr !== 'undefined' && expr !== 'null',
      staticValue: null,
      rawValue: expr,
    };
  }

  return { present: true, nonEmpty: false, staticValue: null, rawValue: '' };
}

/**
 * Extracts all `<nav ...>` opening elements from comment-stripped JSX/TSX source.
 *
 * @param {string} strippedContent
 * @returns {Array<{
 *   line: number;
 *   tag: string;
 *   ariaLabel: ReturnType<typeof parseJsxAttribute>;
 *   ariaLabelledBy: ReturnType<typeof parseJsxAttribute>;
 * }>}
 */
export function extractNavElements(strippedContent) {
  /** @type {Array<{ line: number; tag: string; ariaLabel: ReturnType<typeof parseJsxAttribute>; ariaLabelledBy: ReturnType<typeof parseJsxAttribute> }>} */
  const navs = [];
  const navOpenRe = /<nav(?=[\s>/])/g;
  let match;

  while ((match = navOpenRe.exec(strippedContent)) !== null) {
    const startIdx = match.index;
    const prevChar = startIdx > 0 ? strippedContent[startIdx - 1] : '';
    if (prevChar === '/' || /[A-Za-z0-9_$]/.test(prevChar)) {
      continue;
    }

    let idx = startIdx + 4;
    let braceDepth = 0;
    /** @type {'' | "'" | '"' | '`'} */
    let quote = '';
    let closeIdx = -1;

    while (idx < strippedContent.length) {
      const ch = strippedContent[idx];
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

      if (ch === '}') {
        if (braceDepth > 0) braceDepth -= 1;
        idx += 1;
        continue;
      }

      if (ch === '>' && braceDepth === 0) {
        closeIdx = idx;
        break;
      }

      idx += 1;
    }

    if (closeIdx === -1) continue;

    const fullTag = strippedContent.slice(startIdx, closeIdx + 1);
    const attrSlice = strippedContent.slice(startIdx + 4, closeIdx);
    navs.push({
      line: lineNumberAt(strippedContent, startIdx),
      tag: fullTag,
      ariaLabel: parseJsxAttribute(attrSlice, 'aria-label'),
      ariaLabelledBy: parseJsxAttribute(attrSlice, 'aria-labelledby'),
    });
  }

  return navs;
}

/**
 * Checks one TSX file's content for all Pack W15 WCAG 2.1 AA & light-mode rules.
 *
 * @param {string} filePath
 * @param {string} content
 * @returns {{
 *   file: string;
 *   navCount: number;
 *   violations: Array<{ rule: string; file: string; line: number; message: string; snippet?: string }>;
 * }}
 */
export function auditA11yFileContent(filePath, content) {
  const normFile = filePath.replaceAll(path.sep, '/');
  const stripped = stripCommentsPreserveLines(content);
  /** @type {Array<{ rule: string; file: string; line: number; message: string; snippet?: string }>} */
  const violations = [];

  // 1 & 2. <nav> accessible names and same-file duplicate aria-label guard
  const navs = extractNavElements(stripped);
  /** @type {Map<string, { raw: string; line: number }>} */
  const seenLabels = new Map();
  /** @type {Map<string, { raw: string; line: number }>} */
  const seenLabelledBy = new Map();

  for (const nav of navs) {
    const hasLabel = nav.ariaLabel.nonEmpty;
    const hasLabelledBy = nav.ariaLabelledBy.nonEmpty;

    if (!hasLabel && !hasLabelledBy) {
      violations.push({
        rule: A11Y_AUDIT_RULES.MISSING_NAV_LABEL,
        file: normFile,
        line: nav.line,
        message: '<nav> element must define a non-empty aria-label or aria-labelledby attribute',
        snippet: nav.tag.split('\n')[0].trim(),
      });
      continue;
    }

    if (hasLabel) {
      const labelText = nav.ariaLabel.staticValue ?? nav.ariaLabel.rawValue;
      const normKey = labelText.trim().toLowerCase();
      if (normKey) {
        const prior = seenLabels.get(normKey);
        if (prior) {
          violations.push({
            rule: A11Y_AUDIT_RULES.DUPLICATE_NAV_LABEL,
            file: normFile,
            line: nav.line,
            message: `Duplicate <nav aria-label="${labelText}"> in same file (first declared on line ${prior.line})`,
            snippet: labelText,
          });
        } else {
          seenLabels.set(normKey, { raw: labelText, line: nav.line });
        }
      }
    } else if (hasLabelledBy && nav.ariaLabelledBy.staticValue) {
      const normId = nav.ariaLabelledBy.staticValue.trim().toLowerCase();
      const prior = seenLabelledBy.get(normId);
      if (prior) {
        violations.push({
          rule: A11Y_AUDIT_RULES.DUPLICATE_NAV_LABEL,
          file: normFile,
          line: nav.line,
          message: `Duplicate <nav aria-labelledby="${nav.ariaLabelledBy.staticValue}"> in same file (first declared on line ${prior.line})`,
          snippet: nav.ariaLabelledBy.staticValue,
        });
      } else {
        seenLabelledBy.set(normId, { raw: nav.ariaLabelledBy.staticValue, line: nav.line });
      }
    }
  }

  // 3. Zero dark:* Tailwind classes (comment-stripped so JSDoc prohibition notes aren't flagged)
  const darkClassRe = /(?:^|[\s"'`({[,])(dark:[a-zA-Z0-9_[\]#/.-]+)/g;
  let darkMatch;
  while ((darkMatch = darkClassRe.exec(stripped)) !== null) {
    const token = darkMatch[1];
    const tokenOffset = darkMatch.index + darkMatch[0].indexOf(token);
    violations.push({
      rule: A11Y_AUDIT_RULES.DARK_TAILWIND_CLASS,
      file: normFile,
      line: lineNumberAt(stripped, tokenOffset),
      message: `Forbidden dark-mode Tailwind class '${token}' found in light-mode-only UI`,
      snippet: token,
    });
  }

  // 4. Zero "Vizag Pilot" strings across scanned UI files
  const vizagPilotRe = /\bVizag Pilot\b/g;
  let vpMatch;
  while ((vpMatch = vizagPilotRe.exec(content)) !== null) {
    violations.push({
      rule: A11Y_AUDIT_RULES.VIZAG_PILOT_STRING,
      file: normFile,
      line: lineNumberAt(content, vpMatch.index),
      message: 'Forbidden "Vizag Pilot" UI string found (use canonical "Pilot #001" or i18n city copy)',
      snippet: vpMatch[0],
    });
  }

  // 5. Zero raw tabIndex > 0 anti-patterns
  const tabIndexRe = /\btab[Ii]ndex\s*=\s*(?:(["'])\s*([+-]?\d+)\s*\1|\{([^}]+)\})/g;
  let tabMatch;
  while ((tabMatch = tabIndexRe.exec(stripped)) !== null) {
    const line = lineNumberAt(stripped, tabMatch.index);
    if (tabMatch[2] !== undefined) {
      const parsed = Number.parseInt(tabMatch[2], 10);
      if (Number.isFinite(parsed) && parsed > 0) {
        violations.push({
          rule: A11Y_AUDIT_RULES.POSITIVE_TABINDEX,
          file: normFile,
          line,
          message: `Forbidden positive tabIndex="${tabMatch[2]}" (use 0, -1, or roving tabIndex)`,
          snippet: tabMatch[0],
        });
      }
      continue;
    }

    const expr = (tabMatch[3] ?? '').trim();
    const simpleNumericMatch = expr.match(/^["']?\s*([+-]?\d+)\s*["']?$/);
    if (simpleNumericMatch) {
      const parsed = Number.parseInt(simpleNumericMatch[1], 10);
      if (Number.isFinite(parsed) && parsed > 0) {
        violations.push({
          rule: A11Y_AUDIT_RULES.POSITIVE_TABINDEX,
          file: normFile,
          line,
          message: `Forbidden positive tabIndex={${expr}} (use 0, -1, or roving tabIndex)`,
          snippet: tabMatch[0],
        });
      }
      continue;
    }

    // Also catch ternary / expression returning a positive numeric branch like `cond ? 5 : -1`
    const positiveBranchMatch = expr.match(/[?:]\s*\+?([1-9]\d*)(?![\w$.])/);
    if (positiveBranchMatch) {
      violations.push({
        rule: A11Y_AUDIT_RULES.POSITIVE_TABINDEX,
        file: normFile,
        line,
        message: `Forbidden positive tabIndex expression {${expr}} (use 0 or -1 only)`,
        snippet: tabMatch[0],
      });
    }
  }

  return {
    file: normFile,
    navCount: navs.length,
    violations,
  };
}

/**
 * Recursively gathers `.tsx` files under configured UI directories, excluding test files.
 *
 * @param {string} rootDir
 * @param {readonly string[]} dirs
 * @returns {string[]}
 */
export function collectUiTsxFiles(rootDir = DEFAULT_ROOT, dirs = DEFAULT_SCAN_DIRS) {
  /** @type {string[]} */
  const files = [];

  /** @param {string} dir */
  function walk(dir) {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (
        entry.isFile() &&
        entry.name.endsWith('.tsx') &&
        !/\.(?:test|spec)\.tsx$/.test(entry.name)
      ) {
        files.push(full);
      }
    }
  }

  for (const relDir of dirs) {
    walk(path.join(rootDir, relDir));
  }

  return files.sort();
}

/**
 * Audits all `.tsx` files in `src/views` and `src/components` under `rootDir`.
 *
 * @param {{ rootDir?: string; dirs?: readonly string[] }} [options]
 * @returns {{
 *   ok: boolean;
 *   exitCode: number;
 *   rootDir: string;
 *   scannedDirs: string[];
 *   filesScanned: number;
 *   totalNavs: number;
 *   violationCount: number;
 *   byRule: Record<string, number>;
 *   violations: Array<{ rule: string; file: string; line: number; message: string; snippet?: string }>;
 * }}
 */
export function auditA11yLandmarks(options = {}) {
  const rootDir = path.resolve(options.rootDir ?? DEFAULT_ROOT);
  const dirs = [...(options.dirs ?? DEFAULT_SCAN_DIRS)];
  const files = collectUiTsxFiles(rootDir, dirs);

  /** @type {Array<{ rule: string; file: string; line: number; message: string; snippet?: string }>} */
  const allViolations = [];
  let totalNavs = 0;

  for (const absPath of files) {
    const relPath = path.relative(rootDir, absPath).replaceAll(path.sep, '/');
    const content = fs.readFileSync(absPath, 'utf8');
    const res = auditA11yFileContent(relPath, content);
    totalNavs += res.navCount;
    allViolations.push(...res.violations);
  }

  /** @type {Record<string, number>} */
  const byRule = {
    [A11Y_AUDIT_RULES.MISSING_NAV_LABEL]: 0,
    [A11Y_AUDIT_RULES.DUPLICATE_NAV_LABEL]: 0,
    [A11Y_AUDIT_RULES.DARK_TAILWIND_CLASS]: 0,
    [A11Y_AUDIT_RULES.VIZAG_PILOT_STRING]: 0,
    [A11Y_AUDIT_RULES.POSITIVE_TABINDEX]: 0,
  };
  for (const v of allViolations) {
    byRule[v.rule] = (byRule[v.rule] ?? 0) + 1;
  }

  const ok = allViolations.length === 0;
  return {
    ok,
    exitCode: ok ? 0 : 1,
    rootDir,
    scannedDirs: dirs,
    filesScanned: files.length,
    totalNavs,
    violationCount: allViolations.length,
    byRule,
    violations: allViolations,
  };
}

/**
 * CLI entry point.
 *
 * @param {string[]} [argv]
 */
function runCli(argv = process.argv.slice(2)) {
  let rootDir = DEFAULT_ROOT;
  let jsonOut = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') {
      jsonOut = true;
    } else if (arg === '--root' && argv[i + 1]) {
      rootDir = path.resolve(process.cwd(), argv[i + 1]);
      i += 1;
    }
  }

  const result = auditA11yLandmarks({ rootDir });

  if (jsonOut) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log('=== PACK W15 — WCAG 2.1 AA LANDMARK & LIGHT-MODE AUDIT ===');
    console.log(
      `Scanned ${result.filesScanned} TSX file(s) across [${result.scannedDirs.join(', ')}] | <nav> landmarks=${result.totalNavs}`
    );
    console.log(
      `Checks: MISSING_NAV_LABEL=${result.byRule.MISSING_NAV_LABEL} | DUPLICATE_NAV_LABEL=${result.byRule.DUPLICATE_NAV_LABEL} | DARK_TAILWIND_CLASS=${result.byRule.DARK_TAILWIND_CLASS} | VIZAG_PILOT_STRING=${result.byRule.VIZAG_PILOT_STRING} | POSITIVE_TABINDEX=${result.byRule.POSITIVE_TABINDEX}`
    );
    if (result.violations.length > 0) {
      for (const v of result.violations) {
        console.error(`  [FAIL] ${v.rule} ${v.file}:${v.line} — ${v.message}`);
      }
    } else {
      console.log('VERDICT: PASS (0 violations across all WCAG 2.1 AA & Light-Mode checks)');
    }
  }

  process.exit(result.exitCode);
}

const isDirectExecution =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  runCli();
}
