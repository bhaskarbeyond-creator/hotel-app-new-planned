/**
 * AtithiOps V4 — Zero-Dependency Static WCAG 2.1 AA & Light-Mode JSX/TSX Auditor
 *
 * Pure static source scanner checking UI source files (`src/` components, views,
 * hooks, styles) across 6 mandatory engineering controls:
 *   1. `MISSING_IMG_ALT`          — WCAG 1.1.1: `<img>` elements missing `alt` prop
 *      (explicit empty `alt=""` decorative images and `alt={expr}` are accepted;
 *       missing `alt` or `alt={undefined}`/`alt={null}` fails closed).
 *   2. `CLICKABLE_STATIC_ELEMENT` — WCAG 2.1.1 / 4.1.2: clickable `<div>` / `<span>`
 *      (`onClick`) lacking an interactive `role` OR keyboard handler (`onKeyDown` /
 *      `onKeyUp` / `onKeyPress`), unless explicitly `aria-hidden="true"` or
 *      `role="presentation" | "none"`.
 *   3. `MISSING_NAV_LABEL`        — WCAG 1.3.1 / 2.4.1: `<nav>` missing non-empty
 *      `aria-label` or `aria-labelledby`.
 *   4. `DUPLICATE_NAV_LABEL`      — WCAG 2.4.1: duplicate static `<nav aria-label>` /
 *      `aria-labelledby` within a component file (or across files if opted in).
 *   5. `UNLABELED_INPUT`          — WCAG 1.3.1 / 4.1.2: `<input>` (excluding
 *      `type="hidden"` / `hidden`) lacking `aria-label`, `aria-labelledby`,
 *      `title`, enclosing `<label>...</label>`, or matching `<label htmlFor=...>`.
 *   6. `DARK_TAILWIND_CLASS` & `POSITIVE_TABINDEX` — Light-Mode-only enforcement
 *      (zero `dark:` Tailwind classes / dark CSS variants) & WCAG 2.4.3 zero
 *      `tabIndex > 0`.
 *
 * Zero external runtime dependencies (zero `import` / `require`).
 */

export const WCAG_AUDIT_RULES = {
  MISSING_IMG_ALT: 'MISSING_IMG_ALT',
  CLICKABLE_STATIC_ELEMENT: 'CLICKABLE_STATIC_ELEMENT',
  MISSING_NAV_LABEL: 'MISSING_NAV_LABEL',
  DUPLICATE_NAV_LABEL: 'DUPLICATE_NAV_LABEL',
  UNLABELED_INPUT: 'UNLABELED_INPUT',
  POSITIVE_TABINDEX: 'POSITIVE_TABINDEX',
  DARK_TAILWIND_CLASS: 'DARK_TAILWIND_CLASS',
} as const;

export type WcagAuditRule = (typeof WCAG_AUDIT_RULES)[keyof typeof WCAG_AUDIT_RULES];

export type WcagSeverity = 'ERROR' | 'WARN';

export interface WcagViolation {
  rule: WcagAuditRule;
  severity: WcagSeverity;
  wcagCriterion: string;
  file: string;
  line: number;
  column: number;
  snippet: string;
  detail: string;
  remediation: string;
}

export interface WcagSourceFileInput {
  file: string;
  content: string;
}

export interface WcagAuditOptions {
  checkCrossFileNavDuplicates?: boolean;
  ignoredFiles?: readonly string[];
}

export interface WcagFileAuditResult {
  file: string;
  ok: boolean;
  navCount: number;
  imgCount: number;
  inputCount: number;
  clickableStaticCount: number;
  violations: WcagViolation[];
}

export interface WcagBatchAuditReport {
  ok: boolean;
  filesScanned: number;
  filesWithViolations: number;
  violationCount: number;
  totals: {
    navs: number;
    imgs: number;
    inputs: number;
    clickableStatics: number;
  };
  byRule: Record<WcagAuditRule, number>;
  violations: WcagViolation[];
}

export const INTERACTIVE_ARIA_ROLES = new Set<string>([
  'button',
  'checkbox',
  'combobox',
  'gridcell',
  'link',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'option',
  'radio',
  'row',
  'slider',
  'spinbutton',
  'switch',
  'tab',
  'textbox',
  'treeitem',
]);

const PRESENTATIONAL_ROLES = new Set<string>(['presentation', 'none']);

interface ParsedJsxAttr {
  name: string;
  kind: 'boolean' | 'string' | 'expr';
  raw: string;
  staticValue: string | null;
}

interface ParsedOpeningTag {
  tagName: string;
  startIdx: number;
  attrStartIdx: number;
  closeIdx: number;
  selfClosing: boolean;
  attrs: Map<string, ParsedJsxAttr>;
}

/**
 * Strips line (`//`), block (`/* ... *\/`), and JSX (`{/* ... *\/}`) comments
 * while preserving exact line breaks (`\n`) for accurate line reporting.
 */
export function stripCommentsPreserveLines(source: string): string {
  let out = '';
  let i = 0;
  let quote: '' | "'" | '"' | '`' = '';
  const mask = (seg: string): string => seg.replace(/[^\n]/g, ' ');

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

function getLocation(source: string, offset: number): { line: number; column: number; snippet: string } {
  const safeOffset = Math.max(0, Math.min(offset, source.length));
  let line = 1;
  let lineStart = 0;
  for (let i = 0; i < safeOffset; i += 1) {
    if (source[i] === '\n') {
      line += 1;
      lineStart = i + 1;
    }
  }
  const nlIdx = source.indexOf('\n', lineStart);
  const rawLine = nlIdx === -1 ? source.slice(lineStart) : source.slice(lineStart, nlIdx);
  return {
    line,
    column: safeOffset - lineStart + 1,
    snippet: rawLine.trim().slice(0, 140),
  };
}

function extractStaticStringIfSimple(expr: string): string | null {
  const trimmed = expr.trim();
  if (trimmed.length >= 2) {
    const first = trimmed[0];
    const last = trimmed[trimmed.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return trimmed.slice(1, -1);
    }
    if (first === '`' && last === '`' && !trimmed.includes('${')) {
      return trimmed.slice(1, -1);
    }
  }
  return null;
}

function isNullishLiteral(expr: string): boolean {
  const t = expr.trim();
  return t === 'undefined' || t === 'null' || t === 'false' || t === 'void 0';
}

function findOpeningTagEnd(source: string, openAttrStart: number): { closeIdx: number; selfClosing: boolean } {
  let idx = openAttrStart;
  let braceDepth = 0;
  let quote: '' | "'" | '"' | '`' = '';

  while (idx < source.length) {
    const ch = source[idx];
    if (quote) {
      if (ch === '\\' && idx + 1 < source.length) {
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

function skipBalancedBraces(text: string, startBraceIdx: number): number {
  let depth = 0;
  let idx = startBraceIdx;
  let quote: '' | "'" | '"' | '`' = '';
  while (idx < text.length) {
    const ch = text[idx];
    if (quote) {
      if (ch === '\\' && idx + 1 < text.length) {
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
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return idx;
    }
    idx += 1;
  }
  return text.length - 1;
}

function parseJsxAttributes(attrBlock: string): Map<string, ParsedJsxAttr> {
  const attrs = new Map<string, ParsedJsxAttr>();
  let idx = 0;
  const len = attrBlock.length;

  while (idx < len) {
    while (idx < len && /\s/.test(attrBlock[idx])) idx += 1;
    if (idx >= len) break;

    if (attrBlock[idx] === '/' && idx === len - 1) break;
    if (attrBlock[idx] === '{') {
      idx = skipBalancedBraces(attrBlock, idx) + 1;
      continue;
    }

    const nameStart = idx;
    while (idx < len && /[A-Za-z0-9_.:$-]/.test(attrBlock[idx])) idx += 1;
    const rawName = attrBlock.slice(nameStart, idx);
    if (!rawName || rawName === '/') {
      idx += 1;
      continue;
    }

    while (idx < len && /\s/.test(attrBlock[idx])) idx += 1;
    if (idx < len && attrBlock[idx] === '=') {
      idx += 1;
      while (idx < len && /\s/.test(attrBlock[idx])) idx += 1;
      if (idx >= len) break;

      const quote = attrBlock[idx];
      if (quote === '"' || quote === "'") {
        let end = idx + 1;
        while (end < len && attrBlock[end] !== quote) {
          end += attrBlock[end] === '\\' ? 2 : 1;
        }
        const val = attrBlock.slice(idx + 1, Math.min(end, len));
        attrs.set(rawName, {
          name: rawName,
          kind: 'string',
          raw: val,
          staticValue: val,
        });
        idx = Math.min(end + 1, len);
        continue;
      }

      if (quote === '{') {
        const end = skipBalancedBraces(attrBlock, idx);
        const expr = attrBlock.slice(idx + 1, end).trim();
        attrs.set(rawName, {
          name: rawName,
          kind: 'expr',
          raw: expr,
          staticValue: extractStaticStringIfSimple(expr),
        });
        idx = end + 1;
        continue;
      }
    }

    attrs.set(rawName, {
      name: rawName,
      kind: 'boolean',
      raw: 'true',
      staticValue: 'true',
    });
  }

  return attrs;
}

function getAttr(attrs: Map<string, ParsedJsxAttr>, ...names: string[]): ParsedJsxAttr | undefined {
  for (const name of names) {
    const exact = attrs.get(name);
    if (exact) return exact;
  }
  const lowered = names.map((n) => n.toLowerCase());
  for (const [k, v] of attrs.entries()) {
    if (lowered.includes(k.toLowerCase())) return v;
  }
  return undefined;
}

function isAttrNonEmpty(attr: ParsedJsxAttr | undefined): boolean {
  if (!attr) return false;
  if (attr.kind === 'boolean') return true;
  if (attr.kind === 'string') return attr.raw.trim().length > 0;
  if (isNullishLiteral(attr.raw)) return false;
  if (attr.staticValue !== null) return attr.staticValue.trim().length > 0;
  return attr.raw.trim().length > 0;
}

function isAttrTruthyBoolean(attr: ParsedJsxAttr | undefined): boolean {
  if (!attr) return false;
  if (attr.kind === 'boolean') return true;
  if (attr.kind === 'string') return attr.raw.trim().toLowerCase() === 'true';
  return attr.raw.trim() === 'true';
}

function normalizeTokenKey(attr: ParsedJsxAttr | undefined): string | null {
  if (!attr || attr.kind === 'boolean') return null;
  if (attr.staticValue !== null) {
    const trimmed = attr.staticValue.trim();
    return trimmed.length > 0 ? `lit:${trimmed}` : null;
  }
  const expr = attr.raw.replace(/\s+/g, '');
  return expr.length > 0 && !isNullishLiteral(expr) ? `expr:${expr}` : null;
}

function collectOpeningTags(source: string, tagNames: readonly string[]): ParsedOpeningTag[] {
  const tags: ParsedOpeningTag[] = [];
  const pattern = new RegExp(`<(${tagNames.join('|')})(?=[\\s>/])`, 'g');
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(source)) !== null) {
    const startIdx = match.index;
    const prev = startIdx > 0 ? source[startIdx - 1] : '';
    if (prev === '/' || /[A-Za-z0-9_$]/.test(prev)) continue;

    const tagName = match[1];
    const attrStartIdx = startIdx + 1 + tagName.length;
    const { closeIdx, selfClosing } = findOpeningTagEnd(source, attrStartIdx);
    if (closeIdx === -1) continue;

    const sliceEnd = selfClosing ? closeIdx - 1 : closeIdx;
    const attrBlock = source.slice(attrStartIdx, sliceEnd);
    tags.push({
      tagName,
      startIdx,
      attrStartIdx,
      closeIdx,
      selfClosing,
      attrs: parseJsxAttributes(attrBlock),
    });
  }

  return tags;
}

function collectLabelRanges(source: string): Array<{ start: number; end: number }> {
  const tokens: Array<{ type: 'open' | 'close'; start: number; closeIdx: number; selfClosing: boolean }> = [];
  const openRe = /<label(?=[\s>/])/g;
  let m: RegExpExecArray | null;
  while ((m = openRe.exec(source)) !== null) {
    const prev = m.index > 0 ? source[m.index - 1] : '';
    if (prev === '/' || /[A-Za-z0-9_$]/.test(prev)) continue;
    const { closeIdx, selfClosing } = findOpeningTagEnd(source, m.index + 6);
    if (closeIdx === -1) continue;
    tokens.push({ type: 'open', start: m.index, closeIdx, selfClosing });
  }
  const closeRe = /<\/label\s*>/g;
  while ((m = closeRe.exec(source)) !== null) {
    tokens.push({ type: 'close', start: m.index, closeIdx: m.index + m[0].length - 1, selfClosing: false });
  }
  tokens.sort((a, b) => a.start - b.start);

  const stack: number[] = [];
  const ranges: Array<{ start: number; end: number }> = [];
  for (const tok of tokens) {
    if (tok.type === 'open') {
      if (!tok.selfClosing) stack.push(tok.closeIdx + 1);
    } else if (stack.length > 0) {
      const openContentStart = stack.pop()!;
      ranges.push({ start: openContentStart, end: tok.start });
    }
  }
  return ranges;
}

function isInsideLabelRange(offset: number, ranges: ReadonlyArray<{ start: number; end: number }>): boolean {
  for (const r of ranges) {
    if (offset >= r.start && offset <= r.end) return true;
  }
  return false;
}

/**
 * Audits a single JSX/TSX/TS/CSS source file against all WCAG 2.1 AA and
 * Light-Mode hygiene rules.
 */
export function auditWcagSourceFile(
  filePath: string,
  source: string,
  options: WcagAuditOptions = {}
): WcagFileAuditResult {
  const normalizedFile = filePath.replace(/\\/g, '/');
  if (options.ignoredFiles?.includes(normalizedFile)) {
    return {
      file: normalizedFile,
      ok: true,
      navCount: 0,
      imgCount: 0,
      inputCount: 0,
      clickableStaticCount: 0,
      violations: [],
    };
  }

  const violations: WcagViolation[] = [];
  const stripped = stripCommentsPreserveLines(source);
  const isCssFile = /\.(?:css|scss)$/i.test(normalizedFile);

  if (isCssFile) {
    const cssDarkRe = /(?:@custom-variant\s+dark\b|prefers-color-scheme:\s*dark|(?:^|[\s"'`({[,])dark:[a-zA-Z0-9_[\]#/.-]+)/g;
    let cm: RegExpExecArray | null;
    while ((cm = cssDarkRe.exec(stripped)) !== null) {
      const loc = getLocation(stripped, cm.index);
      violations.push({
        rule: WCAG_AUDIT_RULES.DARK_TAILWIND_CLASS,
        severity: 'ERROR',
        wcagCriterion: '1.4.3 Light Mode Governance',
        file: normalizedFile,
        line: loc.line,
        column: loc.column,
        snippet: loc.snippet,
        detail: `Forbidden dark-mode CSS rule/utility "${cm[0].trim()}"`,
        remediation: 'Remove dark-mode CSS variants; AtithiOps enforces Light Mode design tokens only.',
      });
    }
    return {
      file: normalizedFile,
      ok: violations.length === 0,
      navCount: 0,
      imgCount: 0,
      inputCount: 0,
      clickableStaticCount: 0,
      violations,
    };
  }

  // Only perform JSX tag audits on TSX/JSX files (still check dark: & tabIndex on .ts helpers)
  const isJsxFile = /\.[jt]sx$/i.test(normalizedFile);
  let navCount = 0;
  let imgCount = 0;
  let inputCount = 0;
  let clickableStaticCount = 0;

  if (isJsxFile) {
    const tags = collectOpeningTags(stripped, ['img', 'div', 'span', 'nav', 'input', 'label']);
    const labelRanges = collectLabelRanges(stripped);
    const declaredLabelFors = new Set<string>();

    for (const tag of tags) {
      if (tag.tagName === 'label') {
        const forAttr = getAttr(tag.attrs, 'htmlFor', 'for');
        const key = normalizeTokenKey(forAttr);
        if (key) declaredLabelFors.add(key);
      }
    }

    const seenNavLabels = new Set<string>();

    for (const tag of tags) {
      const loc = getLocation(stripped, tag.startIdx);

      // 1. <img alt> check
      if (tag.tagName === 'img') {
        imgCount += 1;
        const altAttr = getAttr(tag.attrs, 'alt');
        const hasValidAlt =
          altAttr !== undefined &&
          (altAttr.kind === 'string' || (altAttr.kind === 'expr' && !isNullishLiteral(altAttr.raw) && altAttr.raw.length > 0));
        if (!hasValidAlt) {
          violations.push({
            rule: WCAG_AUDIT_RULES.MISSING_IMG_ALT,
            severity: 'ERROR',
            wcagCriterion: '1.1.1 Non-text Content',
            file: normalizedFile,
            line: loc.line,
            column: loc.column,
            snippet: loc.snippet,
            detail: '<img> element is missing a valid alt attribute',
            remediation: 'Add a descriptive alt="..." for meaningful images, or alt="" aria-hidden="true" for decorative graphics.',
          });
        }
        continue;
      }

      // 2. Clickable <div> / <span> without keyboard handler or interactive role
      if (tag.tagName === 'div' || tag.tagName === 'span') {
        const onClickAttr = getAttr(tag.attrs, 'onClick');
        if (!onClickAttr) continue;
        clickableStaticCount += 1;

        const ariaHidden = isAttrTruthyBoolean(getAttr(tag.attrs, 'aria-hidden'));
        const roleAttr = getAttr(tag.attrs, 'role');
        const roleVal = roleAttr?.staticValue?.trim().toLowerCase() ?? '';
        if (ariaHidden || PRESENTATIONAL_ROLES.has(roleVal)) continue;

        const hasInteractiveRole =
          roleAttr !== undefined &&
          ((roleVal.length > 0 && INTERACTIVE_ARIA_ROLES.has(roleVal)) ||
            (roleAttr.kind === 'expr' && roleAttr.staticValue === null && !isNullishLiteral(roleAttr.raw)));
        const hasKeyHandler = Boolean(getAttr(tag.attrs, 'onKeyDown', 'onKeyUp', 'onKeyPress'));

        if (!hasInteractiveRole || !hasKeyHandler) {
          const missingParts: string[] = [];
          if (!hasInteractiveRole) missingParts.push('interactive role (e.g. role="button")');
          if (!hasKeyHandler) missingParts.push('keyboard handler (onKeyDown/onKeyUp)');
          violations.push({
            rule: WCAG_AUDIT_RULES.CLICKABLE_STATIC_ELEMENT,
            severity: 'ERROR',
            wcagCriterion: '2.1.1 Keyboard / 4.1.2 Name, Role, Value',
            file: normalizedFile,
            line: loc.line,
            column: loc.column,
            snippet: loc.snippet,
            detail: `<${tag.tagName}> with onClick is missing ${missingParts.join(' and ')}`,
            remediation: `Replace clickable <${tag.tagName}> with a native <button type="button"> (preferred) or add role="button", tabIndex={0}, and Enter/Space onKeyDown.`,
          });
        }
        continue;
      }

      // 3. <nav> accessible label & duplicate label check
      if (tag.tagName === 'nav') {
        navCount += 1;
        const ariaLabelAttr = getAttr(tag.attrs, 'aria-label');
        const ariaLabelledByAttr = getAttr(tag.attrs, 'aria-labelledby');
        const hasLabel = isAttrNonEmpty(ariaLabelAttr) || isAttrNonEmpty(ariaLabelledByAttr);

        if (!hasLabel) {
          violations.push({
            rule: WCAG_AUDIT_RULES.MISSING_NAV_LABEL,
            severity: 'ERROR',
            wcagCriterion: '1.3.1 Info & Relationships / 2.4.1 Bypass Blocks',
            file: normalizedFile,
            line: loc.line,
            column: loc.column,
            snippet: loc.snippet,
            detail: '<nav> landmark is missing aria-label or aria-labelledby',
            remediation: 'Add a unique descriptive aria-label="..." (or aria-labelledby) to distinguish this navigation landmark.',
          });
        } else {
          const navStatic = ariaLabelAttr?.staticValue?.trim();
          if (navStatic) {
            const key = navStatic.toLowerCase();
            if (seenNavLabels.has(key)) {
              violations.push({
                rule: WCAG_AUDIT_RULES.DUPLICATE_NAV_LABEL,
                severity: 'ERROR',
                wcagCriterion: '2.4.1 Bypass Blocks',
                file: normalizedFile,
                line: loc.line,
                column: loc.column,
                snippet: loc.snippet,
                detail: `Duplicate <nav aria-label="${navStatic}"> within component`,
                remediation: 'Assign distinct aria-label names so screen reader landmark menus can differentiate each <nav>.',
              });
            }
            seenNavLabels.add(key);
          }
        }
        continue;
      }

      // 4. <input> accessible label check
      if (tag.tagName === 'input') {
        inputCount += 1;
        const typeAttr = getAttr(tag.attrs, 'type');
        const hiddenAttr = getAttr(tag.attrs, 'hidden');
        if (typeAttr?.staticValue?.trim().toLowerCase() === 'hidden' || isAttrTruthyBoolean(hiddenAttr)) {
          continue;
        }

        const hasDirectLabel =
          isAttrNonEmpty(getAttr(tag.attrs, 'aria-label')) ||
          isAttrNonEmpty(getAttr(tag.attrs, 'aria-labelledby')) ||
          isAttrNonEmpty(getAttr(tag.attrs, 'title'));

        const idKey = normalizeTokenKey(getAttr(tag.attrs, 'id'));
        const hasMatchingHtmlFor = idKey !== null && declaredLabelFors.has(idKey);
        const hasWrappingLabel = isInsideLabelRange(tag.startIdx, labelRanges);

        if (!hasDirectLabel && !hasMatchingHtmlFor && !hasWrappingLabel) {
          violations.push({
            rule: WCAG_AUDIT_RULES.UNLABELED_INPUT,
            severity: 'ERROR',
            wcagCriterion: '1.3.1 Info & Relationships / 4.1.2 Name, Role, Value',
            file: normalizedFile,
            line: loc.line,
            column: loc.column,
            snippet: loc.snippet,
            detail: '<input> lacks an associated <label>, aria-label, aria-labelledby, or title',
            remediation: 'Pair <label htmlFor="field-id"> with <input id="field-id">, wrap inside <label>, or add aria-label="...". Placeholder text alone is insufficient.',
          });
        }
      }
    }
  }

  // 5. Positive tabIndex > 0 check
  const tabRe = /\btab[Ii]ndex\s*=\s*(?:["']([+-]?\d+)["']|\{\s*([^}]+)\s*\})/g;
  let tabMatch: RegExpExecArray | null;
  while ((tabMatch = tabRe.exec(stripped)) !== null) {
    const rawExpr = (tabMatch[1] ?? tabMatch[2] ?? '').trim();
    const numericLiteralMatches = /^[+-]?\d+$/.test(rawExpr)
      ? [Number.parseInt(rawExpr, 10)]
      : rawExpr.includes('?') || rawExpr.includes(':')
        ? (rawExpr.match(/(?<![A-Za-z0-9_.$-])[1-9]\d*(?![A-Za-z0-9_])/g) ?? []).map((n) => Number.parseInt(n, 10))
        : [];
    if (numericLiteralMatches.some((n) => Number.isFinite(n) && n > 0)) {
      const loc = getLocation(stripped, tabMatch.index);
      violations.push({
        rule: WCAG_AUDIT_RULES.POSITIVE_TABINDEX,
        severity: 'ERROR',
        wcagCriterion: '2.4.3 Focus Order',
        file: normalizedFile,
        line: loc.line,
        column: loc.column,
        snippet: loc.snippet,
        detail: `Forbidden positive tabIndex expression "${rawExpr}" disrupts DOM focus order`,
        remediation: 'Use semantic DOM order with tabIndex={0} or roving focus tabIndex={active ? 0 : -1}.',
      });
    }
  }

  // 6. Dark-mode Tailwind class regression check
  const darkRe = /(?:^|[\s"'`({[,])(dark:[a-zA-Z0-9_[\]#/.-]+)/g;
  let darkMatch: RegExpExecArray | null;
  while ((darkMatch = darkRe.exec(stripped)) !== null) {
    const loc = getLocation(stripped, darkMatch.index);
    violations.push({
      rule: WCAG_AUDIT_RULES.DARK_TAILWIND_CLASS,
      severity: 'ERROR',
      wcagCriterion: '1.4.3 Light Mode Governance',
      file: normalizedFile,
      line: loc.line,
      column: loc.column,
      snippet: loc.snippet,
      detail: `Forbidden dark-mode Tailwind utility "${darkMatch[1]}"`,
      remediation: 'Replace dark: utilities with Light Mode surface/ink CSS custom properties (--ao-surface, --ao-ink, --ao-border).',
    });
  }

  return {
    file: normalizedFile,
    ok: violations.length === 0,
    navCount,
    imgCount,
    inputCount,
    clickableStaticCount,
    violations,
  };
}

/**
 * Audits a batch of source files and optionally detects duplicate `<nav aria-label>`
 * values across files.
 */
export function auditWcagSourceFiles(
  files: readonly WcagSourceFileInput[],
  options: WcagAuditOptions = {}
): WcagBatchAuditReport {
  const byRule: Record<WcagAuditRule, number> = {
    MISSING_IMG_ALT: 0,
    CLICKABLE_STATIC_ELEMENT: 0,
    MISSING_NAV_LABEL: 0,
    DUPLICATE_NAV_LABEL: 0,
    UNLABELED_INPUT: 0,
    POSITIVE_TABINDEX: 0,
    DARK_TAILWIND_CLASS: 0,
  };

  const violations: WcagViolation[] = [];
  let filesWithViolations = 0;
  let navs = 0;
  let imgs = 0;
  let inputs = 0;
  let clickableStatics = 0;

  const sorted = [...files].sort((a, b) => a.file.localeCompare(b.file));
  for (const entry of sorted) {
    const res = auditWcagSourceFile(entry.file, entry.content, options);
    navs += res.navCount;
    imgs += res.imgCount;
    inputs += res.inputCount;
    clickableStatics += res.clickableStaticCount;
    if (res.violations.length > 0) {
      filesWithViolations += 1;
      for (const v of res.violations) {
        byRule[v.rule] += 1;
        violations.push(v);
      }
    }
  }

  if (options.checkCrossFileNavDuplicates) {
    const globalNavOwner = new Map<string, string>();
    for (const entry of sorted) {
      if (options.ignoredFiles?.includes(entry.file.replace(/\\/g, '/'))) continue;
      if (!/\.[jt]sx$/i.test(entry.file)) continue;
      const stripped = stripCommentsPreserveLines(entry.content);
      const navTags = collectOpeningTags(stripped, ['nav']);
      const perFileSeen = new Set<string>();
      for (const tag of navTags) {
        const navStatic = getAttr(tag.attrs, 'aria-label')?.staticValue?.trim();
        if (!navStatic) continue;
        const key = navStatic.toLowerCase();
        if (perFileSeen.has(key)) continue;
        perFileSeen.add(key);
        const owner = globalNavOwner.get(key);
        if (owner && owner !== entry.file) {
          const loc = getLocation(stripped, tag.startIdx);
          byRule.DUPLICATE_NAV_LABEL += 1;
          violations.push({
            rule: WCAG_AUDIT_RULES.DUPLICATE_NAV_LABEL,
            severity: 'ERROR',
            wcagCriterion: '2.4.1 Bypass Blocks',
            file: entry.file,
            line: loc.line,
            column: loc.column,
            snippet: loc.snippet,
            detail: `<nav aria-label="${navStatic}"> duplicates landmark already defined in ${owner}`,
            remediation: 'Qualify each <nav aria-label> by portal/panel scope (e.g. "Buyer Portal Navigation").',
          });
        } else {
          globalNavOwner.set(key, entry.file);
        }
      }
    }
  }

  return {
    ok: violations.length === 0,
    filesScanned: sorted.length,
    filesWithViolations,
    violationCount: violations.length,
    totals: {
      navs,
      imgs,
      inputs,
      clickableStatics,
    },
    byRule,
    violations,
  };
}
