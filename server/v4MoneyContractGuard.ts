import fs from 'node:fs';
import path from 'node:path';

export type MoneyContractViolationCode =
  | 'RAW_NUMBER_PAISE_CAST'
  | 'PARSE_FLOAT_OR_INT_PAISE'
  | 'FORBIDDEN_BALANCE_FIELD'
  | 'NONZERO_WORKER_FEE_PAISE'
  | 'FLOAT_RUPEE_MATH'
  | 'UNSAFE_ZOD_PAISE_NUMBER';

export interface MoneyContractViolation {
  code: MoneyContractViolationCode;
  filePath: string;
  line: number;
  column: number;
  snippet: string;
  message: string;
}

export const DEFAULT_LEGACY_ALLOWLIST: readonly string[] = ['src/domain/waveCClient.ts'];

export interface MoneyGuardScanOptions {
  /**
   * Relative or suffix paths to skip during scanning.
   * Defaults to `DEFAULT_LEGACY_ALLOWLIST` (`['src/domain/waveCClient.ts']`).
   * Pass `[]` to disable the legacy allowlist.
   */
  allowlist?: readonly string[];
  /**
   * Include `*.test.*` / `*.spec.*` files when scanning a directory (default: `true`).
   */
  includeTests?: boolean;
  /**
   * File extensions to inspect when scanning a directory.
   */
  extensions?: readonly string[];
  /**
   * Optional workspace root used to normalize `filePath` values.
   */
  rootDir?: string;
}

export interface MoneyGuardScanReport {
  scannedFiles: number;
  skippedAllowlistedFiles: string[];
  violations: MoneyContractViolation[];
  countsByCode: Record<MoneyContractViolationCode, number>;
  countsByFile: Record<string, number>;
}

const DEFAULT_EXTENSIONS: readonly string[] = ['.ts', '.tsx', '.mts', '.cts', '.js', '.mjs'];

const PAISE_IDENT_RE = /\b[a-zA-Z0-9_$]*paise\b/i;
const PAISE_PROP_NAME_RE = /(?<![.$\w])([a-zA-Z0-9_$]*paise)\b\s*:(?!:)/gi;
const PAISE_SCHEMA_VAR_RE =
  /\b(?:const|let|var)\s+([a-zA-Z0-9_$]*paise[a-zA-Z0-9_$]*)\b(?:\s*:[^=]+)?\s*=/gi;
const RAW_CAST_CALL_RE =
  /(?<![.$\w])(Number\.parseFloat|Number\.parseInt|Number|parseFloat|parseInt)\s*\(/g;
const FORBIDDEN_BALANCE_RE = /\b(walletBalance|storedBalance|wallet_balance|stored_balance)\b/g;
const WORKER_FEE_ASSIGN_RE =
  /(?<![.$\w])(worker_fee_paise|workerFeePaise)\b\s*(\+=|-=|\*=|\/=|:(?!:)|=(?![=>]))/g;
const MUL_100_RIGHT_RE = /(?<!\*)\*\s*100(?![0-9_n.])/g;
const MUL_100_LEFT_RE = /\b100(?![0-9_n.])\s*\*(?!\*)/g;

const SAFE_PAISE_WRAPPER_RE =
  /\b(?:exactLegacyPaise|exactNonNegativeLegacyPaise|BigInt)\b|z\.bigint\s*\(/;
const ZERO_NUMERIC_LITERAL_RE = /^[+-]?0(?:_0)*(?:\.0+)?n?$/;
const CURRENCY_CONTEXT_RE =
  /(?:rupee|inr|amount|price|fee|rate|cost|wage|salary|stipend|bonus|payout|invoice|gst|tax|total|subtotal|discount|cac|arpu|balance|revenue|charge|paise|money|fare|rent|deposit|budget)/i;
const RATIO_COUNT_NAME_RE =
  /(?:count|headcount|arrived|committed|pct|percent|ratio|score|width|height|progress|quota|filled|requested|capacity|totalRows|seconds|minutes|hours)/i;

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

function isIdentStart(ch: string): boolean {
  return (
    (ch >= 'a' && ch <= 'z') ||
    (ch >= 'A' && ch <= 'Z') ||
    ch === '_' ||
    ch === '$'
  );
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
 * Replaces comments (`//`, `/* * /`), string literals (`'...'`, `"..."`),
 * regex literals (`/.../`), and static template literal spans (`` `...${ `` / `` }...` ``)
 * with ASCII spaces while preserving newlines and exact character offsets.
 * Expressions inside `${ ... }` interpolations remain unmasked for static scanning.
 */
export function maskCommentsAndStrings(sourceText: string): string {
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
        blankSpan(out, i, i + 2);
        i += 2;
        continue;
      }
      if (ch === '$' && i + 1 < n && sourceText[i + 1] === '{') {
        blankSpan(out, i, i + 2);
        templateBraceStack.push(0);
        mode = 'code';
        canStartRegex = true;
        i += 2;
        continue;
      }
      if (ch === '`') {
        if (out[i] !== '\n' && out[i] !== '\r') out[i] = ' ';
        mode = 'code';
        canStartRegex = false;
        i += 1;
        continue;
      }
      if (ch !== '\n' && ch !== '\r') out[i] = ' ';
      i += 1;
      continue;
    }

    // mode === 'code'
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === '\v') {
      i += 1;
      continue;
    }

    // Line comment
    if (ch === '/' && i + 1 < n && sourceText[i + 1] === '/') {
      const start = i;
      i += 2;
      while (i < n && sourceText[i] !== '\n' && sourceText[i] !== '\r') {
        i += 1;
      }
      blankSpan(out, start, i);
      continue;
    }

    // Block comment
    if (ch === '/' && i + 1 < n && sourceText[i + 1] === '*') {
      const start = i;
      i += 2;
      while (i + 1 < n && !(sourceText[i] === '*' && sourceText[i + 1] === '/')) {
        i += 1;
      }
      i = i + 1 < n ? i + 2 : n;
      blankSpan(out, start, i);
      continue;
    }

    // Potential regex literal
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
          while (j < n && ((sourceText[j] >= 'a' && sourceText[j] <= 'z') || (sourceText[j] >= 'A' && sourceText[j] <= 'Z'))) {
            j += 1;
          }
          break;
        }
        j += 1;
      }
      if (closed) {
        blankSpan(out, i, j);
        canStartRegex = false;
        i = j;
        continue;
      }
    }

    // Single or double quoted string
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
        if (sc === '\n' || sc === '\r') {
          break;
        }
        i += 1;
      }
      blankSpan(out, start, i);
      canStartRegex = false;
      continue;
    }

    // Template literal start
    if (ch === '`') {
      if (out[i] !== '\n' && out[i] !== '\r') out[i] = ' ';
      mode = 'template';
      i += 1;
      continue;
    }

    // Braces for template interpolation nesting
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
          if (out[i] !== '\n' && out[i] !== '\r') out[i] = ' ';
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

    // Identifiers / keywords
    if (isIdentStart(ch)) {
      const start = i;
      i += 1;
      while (i < n && isIdentPart(sourceText[i])) {
        i += 1;
      }
      const word = sourceText.slice(start, i);
      canStartRegex = REGEX_PRECEDING_KEYWORDS.has(word);
      continue;
    }

    // Numeric literals
    if (isDigit(ch)) {
      i += 1;
      while (i < n && (isIdentPart(sourceText[i]) || sourceText[i] === '.')) {
        i += 1;
      }
      canStartRegex = false;
      continue;
    }

    // Increment / decrement operators don't precede regex literals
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
    if (text[i] === '\n') {
      starts.push(i + 1);
    }
  }
  return starts;
}

function offsetToLineCol(lineStarts: readonly number[], offset: number): { line: number; column: number } {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lineStarts[mid] <= offset) {
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  const lineIdx = Math.max(0, hi);
  return {
    line: lineIdx + 1,
    column: offset - lineStarts[lineIdx] + 1,
  };
}

function getLineSnippet(originalText: string, lineStarts: readonly number[], line: number): string {
  const start = lineStarts[line - 1] ?? 0;
  const rawEnd = line < lineStarts.length ? lineStarts[line] - 1 : originalText.length;
  return originalText.slice(start, rawEnd).replace(/\r$/, '').trim();
}

function findMatchingDelim(text: string, openIndex: number, openChar: string, closeChar: string): number {
  let depth = 0;
  for (let i = openIndex; i < text.length; i++) {
    const ch = text[i];
    if (ch === openChar) depth += 1;
    else if (ch === closeChar) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return text.length - 1;
}

/**
 * Reads an expression slice starting at `startIndex` up to the first top-level
 * terminator (`,`, `;`, `}`, `)`, `]`), or a top-level newline when continuing
 * expression chains are absent.
 */
function readExpressionUntilTerminator(text: string, startIndex: number): { expr: string; endIndex: number } {
  let parenDepth = 0;
  let bracketDepth = 0;
  let braceDepth = 0;

  let i = startIndex;
  while (i < text.length && (text[i] === ' ' || text[i] === '\t')) i++;

  const exprStart = i;
  for (; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(') {
      parenDepth += 1;
    } else if (ch === ')') {
      if (parenDepth === 0 && bracketDepth === 0 && braceDepth === 0) break;
      if (parenDepth > 0) parenDepth -= 1;
    } else if (ch === '[') {
      bracketDepth += 1;
    } else if (ch === ']') {
      if (parenDepth === 0 && bracketDepth === 0 && braceDepth === 0) break;
      if (bracketDepth > 0) bracketDepth -= 1;
    } else if (ch === '{') {
      braceDepth += 1;
    } else if (ch === '}') {
      if (parenDepth === 0 && bracketDepth === 0 && braceDepth === 0) break;
      if (braceDepth > 0) braceDepth -= 1;
    } else if (parenDepth === 0 && bracketDepth === 0 && braceDepth === 0) {
      if (ch === ',' || ch === ';') break;
      if (ch === '\n' || ch === '\r') {
        const prev = text.slice(exprStart, i).trim();
        let nextNonWs = i + 1;
        while (nextNonWs < text.length && /\s/.test(text[nextNonWs])) nextNonWs += 1;
        const nextChar = text[nextNonWs] ?? '';
        const continuesLine =
          prev.length === 0 ||
          /[=+\-*/|&?:(]$/.test(prev) ||
          /^[.|&?:+\-*/]/.test(nextChar);
        if (!continuesLine) break;
      }
    }
  }

  return { expr: text.slice(exprStart, i).trim(), endIndex: i };
}

function isTsTypeDeclarationContext(masked: string, propMatchStart: number): boolean {
  // Check backwards on the same line or enclosing block header for interface/type/function parameter
  const lineStart = masked.lastIndexOf('\n', propMatchStart) + 1;
  const linePrefix = masked.slice(lineStart, propMatchStart);
  if (/^\s*(?:export\s+)?(?:readonly\s+)?$/.test(linePrefix)) {
    // Find enclosing `{`
    let depth = 0;
    for (let i = propMatchStart - 1; i >= 0; i--) {
      const ch = masked[i];
      if (ch === '}') depth += 1;
      else if (ch === '{') {
        if (depth === 0) {
          const header = masked.slice(Math.max(0, i - 160), i);
          if (/\b(?:interface|type)\s+[a-zA-Z0-9_$]+[^=;{]*$/.test(header)) {
            return true;
          }
          if (/:\s*\{[^}]*$/.test(header) || /\b(?:Promise|Readonly|Partial|Record)\s*<[^<>]*$/.test(header)) {
            return true;
          }
          break;
        }
        depth -= 1;
      }
    }
  }
  return false;
}

function isDestructuringBinding(masked: string, propMatchStart: number, exprEnd: number): boolean {
  // Find enclosing `{ ... }` around propMatchStart -> check if followed by `=` (not `==`/`===`/`=>`)
  let depth = 0;
  let openBrace = -1;
  for (let i = propMatchStart - 1; i >= 0; i--) {
    const ch = masked[i];
    if (ch === '}') depth += 1;
    else if (ch === '{') {
      if (depth === 0) {
        openBrace = i;
        break;
      }
      depth -= 1;
    } else if (ch === ';' || ch === '(') {
      break;
    }
  }
  if (openBrace === -1) return false;

  const closeBrace = findMatchingDelim(masked, openBrace, '{', '}');
  if (closeBrace < exprEnd - 1) return false;

  let after = closeBrace + 1;
  while (after < masked.length && /\s/.test(masked[after])) after++;
  if (masked[after] === '=' && masked[after + 1] !== '=' && masked[after + 1] !== '>') {
    return true;
  }
  return false;
}

function isPureTsTypeExpr(rhs: string): boolean {
  const cleaned = rhs.replace(/\s+/g, ' ').trim();
  if (!cleaned) return false;
  // Matches union/intersection of primitive TS types or 0/0n
  const parts = cleaned.split(/[|&]/).map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return false;
  const primitiveTypeSet = new Set([
    'number',
    'string',
    'bigint',
    'boolean',
    'null',
    'undefined',
    'unknown',
    'never',
    'any',
    '0',
    '0n',
  ]);
  return parts.every((p) => primitiveTypeSet.has(p));
}

function isZeroWorkerFeeExpr(rawRhs: string): boolean {
  let expr = rawRhs.trim();
  // Strip trailing `as const`, `as 0`, `as number`, `satisfies ...`
  expr = expr.replace(/\s+(?:as|satisfies)\s+.+$/s, '').trim();
  while (expr.startsWith('(') && expr.endsWith(')')) {
    const innerClose = findMatchingDelim(expr, 0, '(', ')');
    if (innerClose !== expr.length - 1) break;
    expr = expr.slice(1, -1).trim();
  }
  if (!expr) return true;
  if (ZERO_NUMERIC_LITERAL_RE.test(expr)) return true;
  if (expr === 'null' || expr === 'undefined') return true;
  if (/^z\.literal\s*\(\s*0n?\s*\)$/.test(expr)) return true;
  return false;
}

function extractMulLeftOperand(masked: string, starIndex: number): string {
  let i = starIndex - 1;
  while (i >= 0 && /\s/.test(masked[i])) i--;
  if (i < 0) return '';

  if (masked[i] === ')') {
    let depth = 0;
    let open = i;
    for (let j = i; j >= 0; j--) {
      if (masked[j] === ')') depth += 1;
      else if (masked[j] === '(') {
        depth -= 1;
        if (depth === 0) {
          open = j;
          break;
        }
      }
    }
    // Include preceding callee identifier chain e.g. `Math.max(...)` or `Number(...)`
    let k = open - 1;
    while (k >= 0 && /\s/.test(masked[k])) k--;
    while (k >= 0 && (isIdentPart(masked[k]) || masked[k] === '.')) k--;
    return masked.slice(k + 1, i + 1).trim();
  }

  let start = i;
  while (start >= 0 && (isIdentPart(masked[start]) || masked[start] === '.' || masked[start] === '?' )) {
    start--;
  }
  return masked.slice(start + 1, i + 1).trim();
}

function extractMulRightOperand(masked: string, starIndex: number): string {
  let i = starIndex + 1;
  while (i < masked.length && /\s/.test(masked[i])) i++;
  if (i >= masked.length) return '';

  if (masked[i] === '(') {
    const close = findMatchingDelim(masked, i, '(', ')');
    return masked.slice(i, close + 1).trim();
  }

  let end = i;
  while (end < masked.length && (isIdentPart(masked[end]) || masked[end] === '.' || masked[end] === '?')) {
    end++;
  }
  if (masked[end] === '(') {
    const close = findMatchingDelim(masked, end, '(', ')');
    return masked.slice(i, close + 1).trim();
  }
  return masked.slice(i, end).trim();
}

function isInsideMathRoundCall(masked: string, opIndex: number): boolean {
  // Check if `* 100` sits directly inside `Math.(round|floor|ceil|trunc)(...)`
  let depth = 0;
  for (let i = opIndex - 1; i >= 0; i--) {
    const ch = masked[i];
    if (ch === ')') depth += 1;
    else if (ch === '(') {
      if (depth === 0) {
        const callee = masked.slice(Math.max(0, i - 24), i).trim();
        return /\bMath\.(?:round|floor|ceil|trunc)$/.test(callee);
      }
      depth -= 1;
    } else if (depth === 0 && (ch === ';' || ch === '{' || ch === '}')) {
      return false;
    }
  }
  return false;
}

function getStatementSliceAround(masked: string, index: number): string {
  let start = index;
  while (start > 0 && masked[start - 1] !== ';' && masked[start - 1] !== '\n' && masked[start - 1] !== '{') {
    start--;
  }
  let end = index;
  while (end < masked.length && masked[end] !== ';' && masked[end] !== '\n' && masked[end] !== '}') {
    end++;
  }
  return masked.slice(start, end);
}

function isSuspectFloatRupeeMultiply(
  masked: string,
  operand: string,
  opIndex: number
): boolean {
  if (!operand) return false;

  // Division ratios `(a / b) * 100` are percentage calculations, not rupee->paise conversions
  if (operand.includes('/')) return false;

  // Explicit float literals e.g. `12.5 * 100`
  if (/^\d+\.\d+$/.test(operand)) return true;

  // Raw float parsing / coercion multiplied by 100
  if (/\b(?:parseFloat|Number)\s*\(/.test(operand)) return true;

  const stmt = getStatementSliceAround(masked, opIndex);
  if (stmt.includes('/')) return false;

  // Integer percentage threshold comparisons e.g. `arrivedCount * 100 >= committedHeadcount * 80`
  if (
    RATIO_COUNT_NAME_RE.test(operand) &&
    !CURRENCY_CONTEXT_RE.test(operand) &&
    !CURRENCY_CONTEXT_RE.test(stmt)
  ) {
    return false;
  }

  // `Math.round(val * 100)` without division `/` is almost always rupee-to-paise float rounding
  if (isInsideMathRoundCall(masked, opIndex)) {
    return true;
  }

  // Currency/rupee/amount variable or assignment target with `* 100`
  if (CURRENCY_CONTEXT_RE.test(operand) || /\b[a-zA-Z0-9_$]*paise\b\s*[:=]/i.test(stmt)) {
    return true;
  }

  return false;
}

function normalizePathForAllowlist(filePath: string, rootDir?: string): string {
  let norm = filePath.replace(/\\/g, '/').replace(/^\.\//, '');
  if (rootDir) {
    const normRoot = rootDir.replace(/\\/g, '/').replace(/\/+$/, '') + '/';
    if (norm.startsWith(normRoot)) {
      norm = norm.slice(normRoot.length);
    }
  }
  return norm;
}

export function isAllowlistedPath(
  filePath: string,
  allowlist: readonly string[] = DEFAULT_LEGACY_ALLOWLIST,
  rootDir?: string
): boolean {
  if (allowlist.length === 0) return false;
  const norm = normalizePathForAllowlist(filePath, rootDir);
  return allowlist.some((rawEntry) => {
    const entry = rawEntry.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
    if (!entry) return false;
    return norm === entry || norm.endsWith(`/${entry}`);
  });
}

function createViolation(
  code: MoneyContractViolationCode,
  filePath: string,
  lineStarts: readonly number[],
  originalText: string,
  offset: number,
  message: string
): MoneyContractViolation {
  const { line, column } = offsetToLineCol(lineStarts, offset);
  return {
    code,
    filePath,
    line,
    column,
    snippet: getLineSnippet(originalText, lineStarts, line),
    message,
  };
}

export function scanSourceTextForMoneyViolations(
  filePath: string,
  sourceText: string,
  options: MoneyGuardScanOptions = {}
): MoneyContractViolation[] {
  const allowlist = options.allowlist ?? DEFAULT_LEGACY_ALLOWLIST;
  if (isAllowlistedPath(filePath, allowlist, options.rootDir)) {
    return [];
  }

  const masked = maskCommentsAndStrings(sourceText);
  const lineStarts = buildLineStarts(sourceText);
  const violations: MoneyContractViolation[] = [];

  // 1 & 2. Raw Number(*paise), parseFloat(*paise), parseInt(*paise)
  for (const match of masked.matchAll(RAW_CAST_CALL_RE)) {
    const matchIndex = match.index ?? 0;
    const fnName = match[1];
    const openParen = masked.indexOf('(', matchIndex);
    const closeParen = findMatchingDelim(masked, openParen, '(', ')');
    const inner = masked.slice(openParen + 1, closeParen);

    if (!PAISE_IDENT_RE.test(inner)) continue;

    if (fnName === 'Number') {
      const trimmedInner = inner.trim();
      if (/^(?:exactLegacyPaise|exactNonNegativeLegacyPaise)\s*\(/.test(trimmedInner)) {
        continue;
      }
      violations.push(
        createViolation(
          'RAW_NUMBER_PAISE_CAST',
          filePath,
          lineStarts,
          sourceText,
          matchIndex,
          `Raw Number() cast on paise expression (${fnName}(...)) — use BigInt or exactLegacyPaise/exactNonNegativeLegacyPaise.`
        )
      );
    } else {
      violations.push(
        createViolation(
          'PARSE_FLOAT_OR_INT_PAISE',
          filePath,
          lineStarts,
          sourceText,
          matchIndex,
          `Unsafe ${fnName}() parse on paise expression — use BigInt or validated integer-paise parser.`
        )
      );
    }
  }

  // 3. Forbidden walletBalance / storedBalance identifiers or properties
  for (const match of masked.matchAll(FORBIDDEN_BALANCE_RE)) {
    const matchIndex = match.index ?? 0;
    violations.push(
      createViolation(
        'FORBIDDEN_BALANCE_FIELD',
        filePath,
        lineStarts,
        sourceText,
        matchIndex,
        `Forbidden wallet/stored balance identifier "${match[1]}" — zero worker wallet invariant violated.`
      )
    );
  }

  // 4. Nonzero worker_fee_paise / workerFeePaise assignments
  for (const match of masked.matchAll(WORKER_FEE_ASSIGN_RE)) {
    const matchIndex = match.index ?? 0;
    const fieldName = match[1];
    const op = match[2];
    const opEnd = matchIndex + match[0].length;

    const { expr, endIndex } = readExpressionUntilTerminator(masked, opEnd);
    if (!expr) continue;

    if (op === ':') {
      if (isDestructuringBinding(masked, matchIndex, endIndex)) continue;
      if (isTsTypeDeclarationContext(masked, matchIndex) && isPureTsTypeExpr(expr)) continue;
      if (isPureTsTypeExpr(expr)) continue;
    }

    if (op === '=' || op === ':') {
      if (isZeroWorkerFeeExpr(expr)) continue;
    } else {
      // Compound assignments (+=, -=, *=, /=) are nonzero unless literal 0
      if (isZeroWorkerFeeExpr(expr)) continue;
    }

    violations.push(
      createViolation(
        'NONZERO_WORKER_FEE_PAISE',
        filePath,
        lineStarts,
        sourceText,
        matchIndex,
        `Nonzero or dynamic assignment to ${fieldName} ("${expr}") — worker_fee_paise must remain constant 0.`
      )
    );
  }

  // 5. Floating-point * 100 rupee math
  const seenMulOffsets = new Set<number>();
  for (const match of masked.matchAll(MUL_100_RIGHT_RE)) {
    const starIndex = match.index ?? 0;
    const leftOperand = extractMulLeftOperand(masked, starIndex);
    if (isSuspectFloatRupeeMultiply(masked, leftOperand, starIndex)) {
      seenMulOffsets.add(starIndex);
      violations.push(
        createViolation(
          'FLOAT_RUPEE_MATH',
          filePath,
          lineStarts,
          sourceText,
          starIndex,
          `Floating-point "* 100" rupee math on "${leftOperand}" — store/compute integer paise or BigInt instead.`
        )
      );
    }
  }
  for (const match of masked.matchAll(MUL_100_LEFT_RE)) {
    const matchStart = match.index ?? 0;
    const starIndex = masked.indexOf('*', matchStart);
    if (starIndex === -1 || seenMulOffsets.has(starIndex)) continue;
    const rightOperand = extractMulRightOperand(masked, starIndex);
    if (isSuspectFloatRupeeMultiply(masked, rightOperand, starIndex)) {
      violations.push(
        createViolation(
          'FLOAT_RUPEE_MATH',
          filePath,
          lineStarts,
          sourceText,
          matchStart,
          `Floating-point "100 *" rupee math on "${rightOperand}" — store/compute integer paise or BigInt instead.`
        )
      );
    }
  }

  // 6. Unsafe z.number() on *_paise / *Paise fields & schemas
  // Pass A: collect local unsafe z.number() helper aliases (excluding safe paise wrappers)
  const unsafeZodNumberAliases = new Set<string>();
  const LOCAL_SCHEMA_DECL_RE = /\b(?:const|let|var)\s+([a-zA-Z0-9_$]+)\b(?:\s*:[^=]+)?\s*=/g;
  for (const match of masked.matchAll(LOCAL_SCHEMA_DECL_RE)) {
    const ident = match[1];
    if (ident === 'exactLegacyPaise' || ident === 'exactNonNegativeLegacyPaise') continue;
    const rhsStart = (match.index ?? 0) + match[0].length;
    const { expr } = readExpressionUntilTerminator(masked, rhsStart);
    if (
      /\bz\.(?:coerce\.)?number\s*\(/.test(expr) &&
      !SAFE_PAISE_WRAPPER_RE.test(expr)
    ) {
      unsafeZodNumberAliases.add(ident);
    }
  }

  const checkUnsafeZodExpr = (expr: string): string | null => {
    if (SAFE_PAISE_WRAPPER_RE.test(expr)) return null;
    if (/\bz\.(?:coerce\.)?number\s*\(/.test(expr)) {
      return 'z.number()';
    }
    for (const alias of unsafeZodNumberAliases) {
      if (new RegExp(`\\b${alias}\\b`).test(expr)) {
        return `alias "${alias}" (wraps z.number())`;
      }
    }
    return null;
  };

  // Pass B1: object/schema properties named *_paise or *Paise
  for (const match of masked.matchAll(PAISE_PROP_NAME_RE)) {
    const matchIndex = match.index ?? 0;
    const propName = match[1];
    const rhsStart = matchIndex + match[0].length;
    const { expr, endIndex } = readExpressionUntilTerminator(masked, rhsStart);
    if (!expr) continue;
    if (isDestructuringBinding(masked, matchIndex, endIndex)) continue;

    const reason = checkUnsafeZodExpr(expr);
    if (reason) {
      violations.push(
        createViolation(
          'UNSAFE_ZOD_PAISE_NUMBER',
          filePath,
          lineStarts,
          sourceText,
          matchIndex,
          `Unsafe ${reason} schema on paise field "${propName}" — use exactLegacyPaise, exactNonNegativeLegacyPaise, or BigInt.`
        )
      );
    }
  }

  // Pass B2: standalone schema variables containing `paise`
  for (const match of masked.matchAll(PAISE_SCHEMA_VAR_RE)) {
    const matchIndex = match.index ?? 0;
    const varName = match[1];
    if (varName === 'exactLegacyPaise' || varName === 'exactNonNegativeLegacyPaise') continue;
    const rhsStart = matchIndex + match[0].length;
    const { expr } = readExpressionUntilTerminator(masked, rhsStart);
    if (!expr) continue;

    const reason = checkUnsafeZodExpr(expr);
    if (reason) {
      violations.push(
        createViolation(
          'UNSAFE_ZOD_PAISE_NUMBER',
          filePath,
          lineStarts,
          sourceText,
          matchIndex,
          `Unsafe ${reason} schema declaration "${varName}" — use exactLegacyPaise, exactNonNegativeLegacyPaise, or BigInt.`
        )
      );
    }
  }

  violations.sort((a, b) => a.line - b.line || a.column - b.column || a.code.localeCompare(b.code));
  return violations;
}

function emptyCountsByCode(): Record<MoneyContractViolationCode, number> {
  return {
    RAW_NUMBER_PAISE_CAST: 0,
    PARSE_FLOAT_OR_INT_PAISE: 0,
    FORBIDDEN_BALANCE_FIELD: 0,
    NONZERO_WORKER_FEE_PAISE: 0,
    FLOAT_RUPEE_MATH: 0,
    UNSAFE_ZOD_PAISE_NUMBER: 0,
  };
}

export function scanFilesForMoneyViolations(
  files: readonly { path: string; content: string }[],
  options: MoneyGuardScanOptions = {}
): MoneyGuardScanReport {
  const allowlist = options.allowlist ?? DEFAULT_LEGACY_ALLOWLIST;
  const includeTests = options.includeTests ?? true;
  const countsByCode = emptyCountsByCode();
  const countsByFile: Record<string, number> = {};
  const skippedAllowlistedFiles: string[] = [];
  const allViolations: MoneyContractViolation[] = [];
  let scannedFiles = 0;

  for (const file of files) {
    const normPath = normalizePathForAllowlist(file.path, options.rootDir);
    if (!includeTests && /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(normPath)) {
      continue;
    }
    if (isAllowlistedPath(normPath, allowlist, options.rootDir)) {
      skippedAllowlistedFiles.push(normPath);
      continue;
    }

    scannedFiles += 1;
    const found = scanSourceTextForMoneyViolations(normPath, file.content, options);
    if (found.length > 0) {
      countsByFile[normPath] = found.length;
      for (const v of found) {
        countsByCode[v.code] += 1;
        allViolations.push(v);
      }
    }
  }

  return {
    scannedFiles,
    skippedAllowlistedFiles,
    violations: allViolations,
    countsByCode,
    countsByFile,
  };
}

function collectFilesRecursive(
  dirPath: string,
  extensions: readonly string[],
  out: string[]
): void {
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

export function scanDirectoryForMoneyViolations(
  targetDir: string,
  options: MoneyGuardScanOptions = {}
): MoneyGuardScanReport {
  const extensions = options.extensions ?? DEFAULT_EXTENSIONS;
  const rootDir = options.rootDir ?? process.cwd();
  const absTarget = path.isAbsolute(targetDir) ? targetDir : path.resolve(rootDir, targetDir);

  const absFiles: string[] = [];
  collectFilesRecursive(absTarget, extensions, absFiles);

  const fileInputs = absFiles.map((absFile) => ({
    path: normalizePathForAllowlist(path.relative(rootDir, absFile), rootDir),
    content: fs.readFileSync(absFile, 'utf8'),
  }));

  return scanFilesForMoneyViolations(fileInputs, {
    ...options,
    rootDir,
  });
}
