import fs from 'node:fs';
import path from 'node:path';
import { collectProvenStaticConstantNames } from './v4SqlTemplateSafetyCheck';

export type SecurityAuditRule =
  | 'UNSAFE_DOM_SINK'
  | 'DYNAMIC_CODE_EXEC'
  | 'HARDCODED_SECRET'
  | 'FORBIDDEN_DARK_CLASS'
  | 'SWALLOWED_ERROR'
  | 'UNPARAMETERIZED_SQL';

export type SecurityAuditSeverity = 'P0' | 'P1';

export interface SecurityAuditFinding {
  filePath: string;
  line: number;
  rule: SecurityAuditRule;
  severity: SecurityAuditSeverity;
  snippet: string;
}

export interface SecurityAuditOptions {
  /** Include `*.test.*` / `*.spec.*` files when scanning directories (default: `true`). */
  includeTests?: boolean;
  /** Extensions scanned when traversing directories. */
  extensions?: readonly string[];
  /** Workspace root used to normalize returned `filePath` values. */
  rootDir?: string;
  /** Also check `FORBIDDEN_DARK_CLASS` outside `src/` (default: `false`). */
  checkDarkClassesOutsideSrc?: boolean;
}

const DEFAULT_EXTENSIONS: readonly string[] = [
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
];

const REGEX_PRECEDING_KEYWORDS = new Set([
  'return',
  'throw',
  'case',
  'in',
  'of',
  'typeof',
  'void',
  'delete',
  'await',
  'yield',
  'else',
  'do',
  'new',
  'export',
  'default',
]);

const UNSAFE_DOM_SINK_RE = new RegExp(
  `\\b${'dangerously' + 'SetInnerHTML'}\\b|\\.(?:${'inner' + 'HTML'}|${'outer' + 'HTML'})\\b|\\b${'document' + '.write'}(?:ln)?\\s*\\(`,
  'g'
);
const DYNAMIC_CODE_EXEC_RE =
  /(?<![.$\w])(?:(?:window|globalThis|global)\s*\.\s*)?eval\s*\(|\bnew\s+Function\s*\(/g;
const SWALLOWED_CATCH_PROMISE_RE =
  /\.catch\s*\(\s*(?:\(\s*(?:[a-zA-Z0-9_$]+(?:\s*:\s*[^)]+)?)?\s*\)|[a-zA-Z0-9_$]+)\s*=>\s*(?:\{\s*\}|undefined|void\s+0)\s*\)/g;
const EMPTY_CATCH_BLOCK_RE = /\bcatch\b(?:\s*\([^)]*\))?\s*\{\s*\}/g;

const HARDCODED_SECRET_PATTERNS: readonly { label: string; regex: RegExp }[] = [
  { label: 'AWS access key', regex: /(?<![A-Z0-9])AKIA[0-9A-Z]{16}(?![A-Z0-9])/g },
  { label: 'Private key block', regex: /-----BEGIN\s+(?:[A-Z0-9]+\s+)*PRIVATE KEY-----/g },
  { label: 'Stripe live key', regex: /\bsk_live_[A-Za-z0-9]{4,}\b/g },
  { label: 'Razorpay live key', regex: /\brzp_live_[A-Za-z0-9]{4,}\b/g },
  {
    label: 'Hardcoded Bearer token',
    regex: /\bBearer\s+(?!\[REDACTED\])[A-Za-z0-9._~+/=-]{6,}/g,
  },
];

const FORBIDDEN_DARK_CLASS_RE = /(?<![A-Za-z0-9_-])dark:[a-z0-9_[\]#/.-]+/g;
const SQL_QUERY_TEMPLATE_RE =
  /(?<![a-zA-Z0-9_$])(?:[a-zA-Z0-9_$]+\s*\.\s*)?query\s*(?:<[^>]*>)?\s*\(\s*`/g;

function isIdentStart(ch: string): boolean {
  return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_' || ch === '$';
}

function isIdentPart(ch: string): boolean {
  return isIdentStart(ch) || (ch >= '0' && ch <= '9');
}

function isDigit(ch: string): boolean {
  return ch >= '0' && ch <= '9';
}

function blankSpan(out: string[], start: number, end: number): void {
  for (let idx = start; idx < end; idx++) {
    if (out[idx] !== '\n' && out[idx] !== '\r') {
      out[idx] = ' ';
    }
  }
}

/**
 * Strips comments (`//`, `/* * /`) cleanly without corrupting strings or regexes,
 * with optional masking of regex literals and string/static-template contents.
 * Always preserves exact newlines and character offsets.
 */
export function stripCommentsForSecurityAudit(
  sourceText: string,
  options: { maskRegexes?: boolean; maskStrings?: boolean } = {}
): string {
  const maskRegexes = options.maskRegexes ?? false;
  const maskStrings = options.maskStrings ?? false;
  const n = sourceText.length;
  const out = sourceText.split('');
  const templateBraceStack: number[] = [];

  let i = 0;
  let mode: 'code' | 'template' = 'code';
  let canStartRegex = true;

  while (i < n) {
    const ch = sourceText[i];

    if (mode === 'template') {
      if (ch === '\\' && i + 1 < n) {
        if (maskStrings) blankSpan(out, i, i + 2);
        i += 2;
        continue;
      }
      if (ch === '$' && i + 1 < n && sourceText[i + 1] === '{') {
        if (maskStrings) blankSpan(out, i, i + 2);
        templateBraceStack.push(0);
        mode = 'code';
        canStartRegex = true;
        i += 2;
        continue;
      }
      if (ch === '`') {
        if (maskStrings && out[i] !== '\n' && out[i] !== '\r') out[i] = ' ';
        mode = 'code';
        canStartRegex = false;
        i += 1;
        continue;
      }
      if (maskStrings && ch !== '\n' && ch !== '\r') out[i] = ' ';
      i += 1;
      continue;
    }

    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === '\v') {
      i += 1;
      continue;
    }

    // Line comment
    if (ch === '/' && i + 1 < n && sourceText[i + 1] === '/') {
      const start = i;
      i += 2;
      while (i < n && sourceText[i] !== '\n' && sourceText[i] !== '\r') i += 1;
      blankSpan(out, start, i);
      continue;
    }

    // Block comment
    if (ch === '/' && i + 1 < n && sourceText[i + 1] === '*') {
      const start = i;
      i += 2;
      while (i + 1 < n && !(sourceText[i] === '*' && sourceText[i + 1] === '/')) i += 1;
      i = i + 1 < n ? i + 2 : n;
      blankSpan(out, start, i);
      continue;
    }

    // Regex literal
    if (ch === '/' && canStartRegex) {
      let j = i + 1;
      let inCharClass = false;
      let closed = false;
      while (j < n) {
        const rc = sourceText[j];
        if (rc === '\n' || rc === '\r') break;
        if (rc === '\\') {
          j += 2;
          continue;
        }
        if (rc === '[') {
          inCharClass = true;
          j += 1;
          continue;
        }
        if (rc === ']' && inCharClass) {
          inCharClass = false;
          j += 1;
          continue;
        }
        if (rc === '/' && !inCharClass) {
          closed = true;
          j += 1;
          while (
            j < n &&
            ((sourceText[j] >= 'a' && sourceText[j] <= 'z') ||
              (sourceText[j] >= 'A' && sourceText[j] <= 'Z'))
          ) {
            j += 1;
          }
          break;
        }
        j += 1;
      }
      if (closed) {
        if (maskRegexes) blankSpan(out, i, j);
        canStartRegex = false;
        i = j;
        continue;
      }
    }

    // Single/double quoted strings
    if (ch === "'" || ch === '"') {
      const quote = ch;
      const start = i;
      i += 1;
      while (i < n) {
        const sc = sourceText[i];
        if (sc === '\\') {
          i += 2;
          continue;
        }
        if (sc === quote) {
          i += 1;
          break;
        }
        if (sc === '\n' || sc === '\r') break;
        i += 1;
      }
      if (maskStrings) blankSpan(out, start, i);
      canStartRegex = false;
      continue;
    }

    // Template literal start
    if (ch === '`') {
      if (maskStrings && out[i] !== '\n' && out[i] !== '\r') out[i] = ' ';
      mode = 'template';
      i += 1;
      continue;
    }

    if (ch === '{') {
      if (templateBraceStack.length > 0) {
        templateBraceStack[templateBraceStack.length - 1] += 1;
      }
      canStartRegex = true;
      i += 1;
      continue;
    }

    if (ch === '}') {
      if (templateBraceStack.length > 0) {
        const depth = templateBraceStack[templateBraceStack.length - 1];
        if (depth === 0) {
          templateBraceStack.pop();
          if (maskStrings && out[i] !== '\n' && out[i] !== '\r') out[i] = ' ';
          mode = 'template';
          i += 1;
          continue;
        }
        templateBraceStack[templateBraceStack.length - 1] = depth - 1;
      }
      canStartRegex = false;
      i += 1;
      continue;
    }

    if (isIdentStart(ch)) {
      const start = i;
      i += 1;
      while (i < n && isIdentPart(sourceText[i])) i += 1;
      canStartRegex = REGEX_PRECEDING_KEYWORDS.has(sourceText.slice(start, i));
      continue;
    }

    if (isDigit(ch)) {
      i += 1;
      while (i < n && (isIdentPart(sourceText[i]) || sourceText[i] === '.')) i += 1;
      canStartRegex = false;
      continue;
    }

    if ((ch === '+' || ch === '-') && i + 1 < n && sourceText[i + 1] === ch) {
      i += 2;
      canStartRegex = false;
      continue;
    }

    if (ch === ')' || ch === ']') {
      canStartRegex = false;
      i += 1;
      continue;
    }

    canStartRegex = true;
    i += 1;
  }

  return out.join('');
}

function buildLineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\n') starts.push(i + 1);
  }
  return starts;
}

function offsetToLine(lineStarts: readonly number[], offset: number): number {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lineStarts[mid] <= offset) lo = mid + 1;
    else hi = mid - 1;
  }
  return Math.max(0, hi) + 1;
}

function getLineSnippet(originalText: string, lineStarts: readonly number[], line: number): string {
  const start = lineStarts[line - 1] ?? 0;
  const rawEnd = line < lineStarts.length ? lineStarts[line] - 1 : originalText.length;
  return originalText.slice(start, rawEnd).replace(/\r$/, '').trim();
}

function isInsideQuotedStringAt(commentAndRegexMasked: string, offset: number): boolean {
  const lineStart = commentAndRegexMasked.lastIndexOf('\n', offset) + 1;
  const segment = commentAndRegexMasked.slice(lineStart, offset);
  let quote: "'" | '"' | '`' | null = null;
  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i];
    if (ch === '\\') {
      i += 1;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
    }
  }
  if (quote !== null) return true;

  // Multi-line template literal fallback scan from start of file
  let activeBacktick = false;
  let interpDepth = 0;
  for (let i = 0; i < offset; i++) {
    const ch = commentAndRegexMasked[i];
    if (ch === '\\') {
      i += 1;
      continue;
    }
    if (activeBacktick) {
      if (ch === '$' && commentAndRegexMasked[i + 1] === '{') {
        interpDepth += 1;
        i += 1;
      } else if (ch === '`') {
        activeBacktick = false;
      }
    } else if (interpDepth > 0) {
      if (ch === '{') interpDepth += 1;
      else if (ch === '}') {
        interpDepth -= 1;
        if (interpDepth === 0) activeBacktick = true;
      }
    } else if (ch === '`') {
      activeBacktick = true;
    }
  }
  return activeBacktick;
}

function isSafeSqlExpr(
  expr: string,
  precededByDollar: boolean,
  insideSqlQuotes: boolean,
  provenConstants: ReadonlySet<string>
): boolean {
  const trimmed = expr.trim();
  if (!trimmed) return true;

  if (insideSqlQuotes) {
    return false;
  }

  // Raw request/user input objects are never safe to interpolate
  if (/\b(?:req|request|body|params|query|searchParams|url|input|payload|parsed)\s*\./.test(trimmed)) {
    if (precededByDollar && /\b(?:params|values|checkParams|listParams|queryParams|baseValues)\s*\./.test(trimmed)) {
      return true;
    }
    return false;
  }

  // PG parameter index `$${idx++}`, `$${params.length}`, `$${baseValues.length + clause.values.length + 1}`
  if (
    precededByDollar &&
    (/^(?:idx|nextIdx|paramIdx|limitIdx|offsetIdx)(?:\+\+)?$/.test(trimmed) ||
      /^[a-zA-Z0-9_$.]+\.length(?:\s*[+-]\s*[a-zA-Z0-9_$.\d]+)*$/.test(trimmed))
  ) {
    return true;
  }

  // ALL_CAPS identifiers are static only when proven in the same file as a literal `const`
  // (see collectProvenStaticConstantNames). Any other uppercase identifier (imported,
  // undeclared, mutable, or non-literal) fails closed here and is not passed to later rules.
  if (/^[A-Z][A-Z0-9_]*$/.test(trimmed)) {
    return provenConstants.has(trimmed);
  }

  // Static ternary returning single-quoted literal SQL fragments
  if (/^[a-zA-Z0-9_$.()\s]+\?\s*'[^']*'\s*:\s*'[^']*'$/.test(trimmed)) {
    return true;
  }

  // Explicit identifier quoting helpers
  if (/^(?:quoteIdent|escapeIdentifier|pgEscapeIdent|assertSafeSqlIdent|safeSqlIdent)\s*\(/.test(trimmed)) {
    return true;
  }

  // Allowlisted clause array `.join(' AND ' | ' OR ' | ', ')`
  if (
    /^[a-zA-Z0-9_$.]*(?:conds|clauses|sets|filters|checks|conditions|placeholders)\s*\.join\s*\(\s*'(?: AND | OR |, )'\s*\)$/i.test(
      trimmed
    )
  ) {
    return true;
  }

  // Structured server-side SQL builder variables (e.g. `ks.predicateSql`, `scopeSql`, `whereClause`, `txRole`, `extra`)
  if (
    trimmed === 'extra' ||
    /^(?:[a-zA-Z0-9_$]+\.)*[a-zA-Z0-9_$]*(?:Sql|Clause|Conds?|Sets?|Checks?|Cte|Where|OrderBy|Filter|Scope|Prefix|Expr|Join|Cols|Union|Exclusion|Select|Ident|Table|Column|Role|Sort|Dir|Predicate|Placeholder|LimitIdx|OffsetIdx)s?(?:\(\))?$/i.test(
      trimmed
    ) ||
    /^fyFilter[A-Z][a-zA-Z0-9]*$/.test(trimmed)
  ) {
    return true;
  }

  return false;
}

function findUnparameterizedSqlInTemplates(
  commentAndRegexMasked: string,
  provenConstants: ReadonlySet<string>
): number[] {
  const unsafeOffsets: number[] = [];
  for (const match of commentAndRegexMasked.matchAll(SQL_QUERY_TEMPLATE_RE)) {
    const matchStart = match.index ?? 0;
    if (isInsideQuotedStringAt(commentAndRegexMasked, matchStart)) continue;
    const templateStart = commentAndRegexMasked.indexOf('`', matchStart);
    if (templateStart === -1) continue;

    let i = templateStart + 1;
    let inSqlQuotes = false;
    while (i < commentAndRegexMasked.length) {
      const ch = commentAndRegexMasked[i];
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === "'") {
        inSqlQuotes = !inSqlQuotes;
        i += 1;
        continue;
      }
      if (ch === '`') {
        break;
      }
      if (ch === '$' && commentAndRegexMasked[i + 1] === '{') {
        const precededByDollar = i > templateStart + 1 && commentAndRegexMasked[i - 1] === '$';
        const interpOffset = i;
        i += 2;
        let braceDepth = 1;
        const exprStart = i;
        while (i < commentAndRegexMasked.length && braceDepth > 0) {
          const ic = commentAndRegexMasked[i];
          if (ic === '\\') {
            i += 2;
            continue;
          }
          if (ic === '{') braceDepth += 1;
          else if (ic === '}') braceDepth -= 1;
          i += 1;
        }
        const expr = commentAndRegexMasked.slice(exprStart, Math.max(exprStart, i - 1));
        if (!isSafeSqlExpr(expr, precededByDollar, inSqlQuotes, provenConstants)) {
          unsafeOffsets.push(interpOffset);
        }
        continue;
      }
      i += 1;
    }
  }
  return unsafeOffsets;
}

function normalizePath(filePath: string, rootDir?: string): string {
  let norm = filePath.replace(/\\/g, '/').replace(/^\.\//, '');
  if (rootDir) {
    const normRoot = rootDir.replace(/\\/g, '/').replace(/\/+$/, '') + '/';
    if (norm.startsWith(normRoot)) {
      norm = norm.slice(normRoot.length);
    }
  }
  return norm;
}

function isUnderSrcDir(normPath: string): boolean {
  return normPath.startsWith('src/') || normPath.includes('/src/');
}

function pushFinding(
  out: SecurityAuditFinding[],
  seenKeys: Set<string>,
  filePath: string,
  lineStarts: readonly number[],
  originalText: string,
  offset: number,
  rule: SecurityAuditRule,
  severity: SecurityAuditSeverity
): void {
  const line = offsetToLine(lineStarts, offset);
  const key = `${filePath}:${line}:${rule}`;
  if (seenKeys.has(key)) return;
  seenKeys.add(key);
  out.push({
    filePath,
    line,
    rule,
    severity,
    snippet: getLineSnippet(originalText, lineStarts, line),
  });
}

export function auditSourceTextForSecurityIssues(
  filePath: string,
  sourceText: string,
  options: SecurityAuditOptions = {}
): SecurityAuditFinding[] {
  const normPath = normalizePath(filePath, options.rootDir);
  const lineStarts = buildLineStarts(sourceText);
  const codeOnly = stripCommentsForSecurityAudit(sourceText, {
    maskRegexes: true,
    maskStrings: true,
  });
  const commentsAndRegexMasked = stripCommentsForSecurityAudit(sourceText, {
    maskRegexes: true,
    maskStrings: false,
  });

  const findings: SecurityAuditFinding[] = [];
  const seenKeys = new Set<string>();

  // 1. Unsafe DOM / HTML sinks (P0)
  for (const match of codeOnly.matchAll(UNSAFE_DOM_SINK_RE)) {
    pushFinding(
      findings,
      seenKeys,
      normPath,
      lineStarts,
      sourceText,
      match.index ?? 0,
      'UNSAFE_DOM_SINK',
      'P0'
    );
  }

  // 2. Dynamic code execution (P0)
  for (const match of codeOnly.matchAll(DYNAMIC_CODE_EXEC_RE)) {
    pushFinding(
      findings,
      seenKeys,
      normPath,
      lineStarts,
      sourceText,
      match.index ?? 0,
      'DYNAMIC_CODE_EXEC',
      'P0'
    );
  }

  // 3. Hardcoded secrets/token patterns inside non-comment, non-regex string/template literals (P0)
  for (const pattern of HARDCODED_SECRET_PATTERNS) {
    for (const match of commentsAndRegexMasked.matchAll(pattern.regex)) {
      const idx = match.index ?? 0;
      if (!isInsideQuotedStringAt(commentsAndRegexMasked, idx)) continue;
      pushFinding(
        findings,
        seenKeys,
        normPath,
        lineStarts,
        sourceText,
        idx,
        'HARDCODED_SECRET',
        'P0'
      );
    }
  }

  // 4. Forbidden `dark:` Tailwind utility classes in `src/` (P1)
  if (options.checkDarkClassesOutsideSrc || isUnderSrcDir(normPath)) {
    for (const match of commentsAndRegexMasked.matchAll(FORBIDDEN_DARK_CLASS_RE)) {
      const idx = match.index ?? 0;
      if (!isInsideQuotedStringAt(commentsAndRegexMasked, idx)) continue;
      pushFinding(
        findings,
        seenKeys,
        normPath,
        lineStarts,
        sourceText,
        idx,
        'FORBIDDEN_DARK_CLASS',
        'P1'
      );
    }
  }

  // 5. Swallowed errors `.catch(() => {})` / `.catch(() => undefined)` / empty `catch {}` (P1)
  for (const match of codeOnly.matchAll(SWALLOWED_CATCH_PROMISE_RE)) {
    pushFinding(
      findings,
      seenKeys,
      normPath,
      lineStarts,
      sourceText,
      match.index ?? 0,
      'SWALLOWED_ERROR',
      'P1'
    );
  }
  for (const match of codeOnly.matchAll(EMPTY_CATCH_BLOCK_RE)) {
    pushFinding(
      findings,
      seenKeys,
      normPath,
      lineStarts,
      sourceText,
      match.index ?? 0,
      'SWALLOWED_ERROR',
      'P1'
    );
  }

  // 6. Unparameterized SQL template interpolation `query(\`...\${...}...\`)` (P0)
  const provenConstants = collectProvenStaticConstantNames(sourceText);
  for (const offset of findUnparameterizedSqlInTemplates(commentsAndRegexMasked, provenConstants)) {
    pushFinding(
      findings,
      seenKeys,
      normPath,
      lineStarts,
      sourceText,
      offset,
      'UNPARAMETERIZED_SQL',
      'P0'
    );
  }

  findings.sort((a, b) => a.line - b.line || a.rule.localeCompare(b.rule));
  return findings;
}

export function auditFilesForSecurityIssues(
  files: readonly { path: string; content: string }[],
  options: SecurityAuditOptions = {}
): SecurityAuditFinding[] {
  const includeTests = options.includeTests ?? true;
  const allFindings: SecurityAuditFinding[] = [];

  for (const file of files) {
    const normPath = normalizePath(file.path, options.rootDir);
    if (!includeTests && /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(normPath)) {
      continue;
    }
    allFindings.push(...auditSourceTextForSecurityIssues(normPath, file.content, options));
  }

  allFindings.sort(
    (a, b) => a.filePath.localeCompare(b.filePath) || a.line - b.line || a.rule.localeCompare(b.rule)
  );
  return allFindings;
}

function collectFilesRecursive(
  dirPath: string,
  extensions: readonly string[],
  out: string[]
): void {
  if (!fs.existsSync(dirPath)) return;
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git') {
      continue;
    }
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      collectFilesRecursive(full, extensions, out);
    } else if (entry.isFile() && extensions.some((ext) => entry.name.endsWith(ext))) {
      out.push(full);
    }
  }
}

export function runStaticSecurityAudit(
  targets: readonly string[] = ['server', 'src'],
  options: SecurityAuditOptions = {}
): SecurityAuditFinding[] {
  const rootDir = options.rootDir ?? process.cwd();
  const extensions = options.extensions ?? DEFAULT_EXTENSIONS;
  const seenAbs = new Set<string>();
  const files: { path: string; content: string }[] = [];

  for (const target of targets) {
    const absTarget = path.isAbsolute(target) ? target : path.resolve(rootDir, target);
    const collected: string[] = [];
    if (fs.existsSync(absTarget) && fs.statSync(absTarget).isFile()) {
      collected.push(absTarget);
    } else {
      collectFilesRecursive(absTarget, extensions, collected);
    }
    for (const absFile of collected) {
      if (seenAbs.has(absFile)) continue;
      seenAbs.add(absFile);
      files.push({
        path: normalizePath(path.relative(rootDir, absFile), rootDir),
        content: fs.readFileSync(absFile, 'utf8'),
      });
    }
  }

  return auditFilesForSecurityIssues(files, { ...options, rootDir });
}
