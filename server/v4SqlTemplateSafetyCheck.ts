/**
 * AtithiOps V4 — Pure Zero-Dependency TypeScript SQL Template Interpolation Verifier
 *
 * Security Invariants:
 *   - Zero external dependencies (pure TypeScript lexer & static constant resolver).
 *   - Strictly distinguishes proven same-file uppercase static `const` identifiers/arrays
 *     (e.g., `${P}table_name`, `${SLA_COLUMNS}`) from unparameterized SQL injection risks.
 *   - Fails closed (`UNSAFE_INTERPOLATION`, severity `'P0'`) on:
 *       * dynamic variables, property accesses (`obj.prop`, `req.query.x`), function/method calls
 *       * mutable bindings (`let` / `var` / function params / shadowed or duplicate declarations)
 *       * dynamic or non-literal `const` initializers (e.g., `const TBL = getTable()`)
 *       * nested template literals inside `${...}`
 *       * ternary expressions unless condition is safe and BOTH branches are verified constants
 *       * undeclared/imported uppercase symbols or constants containing unsafe SQL characters
 */

export type SqlFindingSeverity = 'P0';
export type SqlFindingCode = 'UNSAFE_INTERPOLATION';

export interface SqlTemplateFinding {
  line: number;
  snippet: string;
  reason: string;
  severity: SqlFindingSeverity;
  code: SqlFindingCode;
  expression: string;
  filePath?: string;
}

export interface SqlTemplateAuditResult {
  filePath: string;
  safeCount: number;
  unsafeCount: number;
  ok: boolean;
  findings: SqlTemplateFinding[];
}

interface ParsedInterpolation {
  expression: string;
  line: number;
  containsNestedTemplate: boolean;
}

interface ParsedTemplateLiteral {
  startLine: number;
  rawText: string;
  staticSegments: string[];
  interpolations: ParsedInterpolation[];
  inQueryCallContext: boolean;
}

const UPPERCASE_CONST_NAME_RE = /^[A-Z][A-Z0-9_]{0,63}$/;
const SAFE_CONST_CONTENT_RE = /^[A-Za-z0-9_.,():\s*]+$/;
const UNSAFE_CONST_PHRASE_RE = /\b(?:UNION\s+(?:ALL\s+)?SELECT|DROP\s+TABLE|TRUNCATE\s+TABLE|INTO\s+OUTFILE|PG_SLEEP)\b/i;

const SQL_STATEMENT_RE =
  /\b(?:SELECT\s+[\s\S]*?\bFROM\b|INSERT\s+INTO\b|UPDATE\s+[A-Za-z0-9_."`${}]+\s+SET\b|DELETE\s+FROM\b|CREATE\s+(?:TEMP\s+|TEMPORARY\s+)?(?:TABLE|VIEW|INDEX|TRIGGER|POLICY)\b|ALTER\s+TABLE\b|DROP\s+(?:TABLE|VIEW|INDEX|TRIGGER)\b|WITH\s+[A-Za-z_][A-Za-z0-9_]*\s+AS\s*\()/i;

const SQL_CLAUSE_FRAGMENT_RE =
  /(?:\bFROM\s+(?:__EXPR__|[A-Za-z_][A-Za-z0-9_.]*)|\bWHERE\b[\s\S]*(?:=|!=|<>|<|>|\bIN\b|\bIS\s+(?:NOT\s+)?NULL\b|\bLIKE\b|\bILIKE\b|\bAND\b|\bOR\b)|\b(?:INNER|LEFT|RIGHT|FULL|CROSS)\s+JOIN\b|\bORDER\s+BY\b|\bGROUP\s+BY\b|\bON\s+CONFLICT\b|\bRETURNING\b|\bSET\s+[A-Za-z_][A-Za-z0-9_.]*\s*=)/i;

function computeLineStarts(source: string): number[] {
  const starts = [0];
  for (let i = 0; i < source.length; i += 1) {
    if (source.charCodeAt(i) === 10) {
      starts.push(i + 1);
    }
  }
  return starts;
}

function offsetToLine(lineStarts: number[], offset: number): number {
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
  return hi + 1;
}

function isIdentChar(ch: string): boolean {
  const c = ch.charCodeAt(0);
  return (
    (c >= 65 && c <= 90) ||
    (c >= 97 && c <= 122) ||
    (c >= 48 && c <= 57) ||
    c === 95 ||
    c === 36
  );
}

function skipQuotedString(source: string, start: number, quote: string): number {
  let i = start + 1;
  while (i < source.length) {
    const ch = source[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === quote) {
      return i + 1;
    }
    i += 1;
  }
  return source.length;
}

function skipLineComment(source: string, start: number): number {
  let i = start + 2;
  while (i < source.length && source[i] !== '\n') {
    i += 1;
  }
  return i;
}

function skipBlockComment(source: string, start: number): number {
  const end = source.indexOf('*/', start + 2);
  return end === -1 ? source.length : end + 2;
}

function decodeSimpleQuotedLiteral(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length < 2) return null;
  const quote = trimmed[0];
  if ((quote !== "'" && quote !== '"' && quote !== '`') || trimmed[trimmed.length - 1] !== quote) {
    return null;
  }
  if (quote === '`' && trimmed.includes('${')) {
    return null;
  }
  let out = '';
  for (let i = 1; i < trimmed.length - 1; i += 1) {
    const ch = trimmed[i];
    if (ch === '\\') {
      if (i + 1 >= trimmed.length - 1) return null;
      const next = trimmed[i + 1];
      if (next === 'n') out += '\n';
      else if (next === 'r') out += '\r';
      else if (next === 't') out += '\t';
      else out += next;
      i += 1;
    } else if (ch === quote) {
      return null; // Unescaped quote inside literal
    } else {
      out += ch;
    }
  }
  return out;
}

function isSafeStaticSqlFragment(value: string): boolean {
  if (typeof value !== 'string' || value.length === 0) return false;
  if (/[\u0000-\u001F\u007F]/.test(value)) return false;
  if (value.includes(';') || value.includes('--') || value.includes('/*') || value.includes('*/')) {
    return false;
  }
  if (value.includes("'") || value.includes('"') || value.includes('`') || value.includes('${')) {
    return false;
  }
  if (!SAFE_CONST_CONTENT_RE.test(value)) {
    return false;
  }
  if (UNSAFE_CONST_PHRASE_RE.test(value)) {
    return false;
  }
  return true;
}

function stripTsConstSuffixes(expr: string): string {
  let out = expr.trim();
  // Strip trailing `as const` or `as readonly string[]` / `satisfies ...` safely
  let changed = true;
  while (changed) {
    changed = false;
    const asConstMatch = out.match(/^([\s\S]+?)\s+as\s+const$/);
    if (asConstMatch) {
      out = asConstMatch[1].trim();
      changed = true;
      continue;
    }
    const freezeMatch = out.match(/^Object\.freeze\s*\(\s*([\s\S]+)\s*\)$/);
    if (freezeMatch) {
      out = freezeMatch[1].trim();
      changed = true;
      continue;
    }
  }
  return out;
}

function splitTopLevelCommas(inner: string): string[] | null {
  const parts: string[] = [];
  let start = 0;
  let i = 0;
  let depth = 0;
  while (i < inner.length) {
    const ch = inner[i];
    if (ch === "'" || ch === '"' || ch === '`') {
      i = skipQuotedString(inner, i, ch);
      continue;
    }
    if (ch === '/' && inner[i + 1] === '/') {
      i = skipLineComment(inner, i);
      continue;
    }
    if (ch === '/' && inner[i + 1] === '*') {
      i = skipBlockComment(inner, i);
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') depth += 1;
    else if (ch === ')' || ch === ']' || ch === '}') {
      depth -= 1;
      if (depth < 0) return null;
    } else if (ch === ',' && depth === 0) {
      parts.push(inner.slice(start, i).trim());
      start = i + 1;
    }
    i += 1;
  }
  if (depth !== 0) return null;
  const tail = inner.slice(start).trim();
  if (tail.length > 0) parts.push(tail);
  return parts;
}

function parseSafeConstInitializer(rawRhs: string): { safe: boolean; resolvedPreview?: string } {
  const clean = stripTsConstSuffixes(rawRhs);

  // 1. Direct string literal: 'atithi_product_v1.' or "id, tenant_id" or `col_a, col_b`
  const directStr = decodeSimpleQuotedLiteral(clean);
  if (directStr !== null) {
    return isSafeStaticSqlFragment(directStr)
      ? { safe: true, resolvedPreview: directStr }
      : { safe: false };
  }

  // 2. Static string array: ['id', 'tenant_id'] or ['id', 'tenant_id'].join(', ')
  let arrayCandidate = clean;
  const joinMatch = clean.match(/^(\[[\s\S]*\])\s*\.join\s*\(\s*(['"][^'"]*['"])\s*\)$/);
  if (joinMatch) {
    const sep = decodeSimpleQuotedLiteral(joinMatch[2]);
    if (sep === null || !/^[,.\s]+$/.test(sep)) {
      return { safe: false };
    }
    arrayCandidate = joinMatch[1].trim();
  }

  if (arrayCandidate.startsWith('[') && arrayCandidate.endsWith(']')) {
    const inner = arrayCandidate.slice(1, -1).trim();
    if (!inner) return { safe: false };
    const elems = splitTopLevelCommas(inner);
    if (!elems || elems.length === 0) return { safe: false };
    const decoded: string[] = [];
    for (const el of elems) {
      const s = decodeSimpleQuotedLiteral(el);
      if (s === null || !isSafeStaticSqlFragment(s)) {
        return { safe: false };
      }
      decoded.push(s);
    }
    return { safe: true, resolvedPreview: decoded.join(', ') };
  }

  return { safe: false };
}

function collectDisqualifiedNames(source: string): Set<string> {
  const disqualified = new Set<string>();
  const constCount = new Map<string, number>();

  // Strip comments and string/template contents so we scan real declarations accurately
  let masked = '';
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (ch === '/' && source[i + 1] === '/') {
      const end = skipLineComment(source, i);
      masked += ' '.repeat(end - i);
      i = end;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      const end = skipBlockComment(source, i);
      masked += ' '.repeat(end - i);
      i = end;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      const end = skipQuotedString(source, i, ch);
      masked += `${ch}${' '.repeat(Math.max(0, end - i - 2))}${ch}`;
      i = end;
      continue;
    }
    masked += ch;
    i += 1;
  }

  // Mutable bindings (`let` or `var`)
  for (const m of masked.matchAll(/\b(?:let|var)\s+([A-Z][A-Z0-9_]*)\b/g)) {
    disqualified.add(m[1]);
  }

  // Destructured or multi-declared constants (e.g., `const { P } = obj` or `const [P] = arr`)
  for (const m of masked.matchAll(/\bconst\s*\{([^}]+)\}/g)) {
    for (const idMatch of m[1].matchAll(/\b([A-Z][A-Z0-9_]*)\b/g)) {
      disqualified.add(idMatch[1]);
    }
  }
  for (const m of masked.matchAll(/\bconst\s*\[([^\]]+)\]/g)) {
    for (const idMatch of m[1].matchAll(/\b([A-Z][A-Z0-9_]*)\b/g)) {
      disqualified.add(idMatch[1]);
    }
  }

  // Parameters matching uppercase names (`function f(P: string)` or `(P) =>`)
  for (const m of masked.matchAll(/\(([^()]{1,200})\)\s*(?::\s*[A-Za-z0-9_<>\[\]|&\s]+)?\s*(?:=>|\{)/g)) {
    for (const idMatch of m[1].matchAll(/\b([A-Z][A-Z0-9_]*)\b\s*(?::|,|=|$)/g)) {
      disqualified.add(idMatch[1]);
    }
  }

  // Explicit reassignments (`P = ...` not preceded by `const `)
  for (const m of masked.matchAll(/\b([A-Z][A-Z0-9_]*)\s*(?:\+|-|\*|\/)?=(?!=)/g)) {
    const idx = m.index ?? 0;
    const prefix = masked.slice(Math.max(0, idx - 24), idx);
    if (!/\bconst\s+$/.test(prefix)) {
      disqualified.add(m[1]);
    }
  }

  // Duplicate `const NAME =` declarations across scopes -> ambiguous, fail closed
  for (const m of masked.matchAll(/\bconst\s+([A-Z][A-Z0-9_]*)\b(?:\s*:[^=]+)?\s*=/g)) {
    const name = m[1];
    constCount.set(name, (constCount.get(name) ?? 0) + 1);
  }
  for (const [name, count] of constCount.entries()) {
    if (count > 1) {
      disqualified.add(name);
    }
  }

  return disqualified;
}

function collectSafeStaticConstants(source: string): Map<string, string> {
  const disqualified = collectDisqualifiedNames(source);
  const safeMap = new Map<string, string>();

  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (ch === '/' && source[i + 1] === '/') {
      i = skipLineComment(source, i);
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      i = skipBlockComment(source, i);
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      i = skipQuotedString(source, i, ch);
      continue;
    }

    if (
      source.startsWith('const', i) &&
      (i === 0 || !isIdentChar(source[i - 1])) &&
      i + 5 < source.length &&
      /\s/.test(source[i + 5])
    ) {
      let j = i + 5;
      while (j < source.length && /\s/.test(source[j])) j += 1;
      const nameStart = j;
      while (j < source.length && isIdentChar(source[j])) j += 1;
      const name = source.slice(nameStart, j);

      if (UPPERCASE_CONST_NAME_RE.test(name)) {
        // Skip optional type annotation `: Type` before `=`
        let k = j;
        let typeDepth = 0;
        while (k < source.length) {
          const tc = source[k];
          if (tc === '(' || tc === '[' || tc === '{' || tc === '<') typeDepth += 1;
          else if ((tc === ')' || tc === ']' || tc === '}' || tc === '>') && typeDepth > 0) {
            typeDepth -= 1;
          } else if (tc === '=' && source[k + 1] !== '>' && typeDepth === 0) {
            break;
          } else if (tc === ';' && typeDepth === 0) {
            break;
          }
          k += 1;
        }

        if (source[k] === '=') {
          const rhsStart = k + 1;
          let r = rhsStart;
          let depth = 0;
          let foundStatementEnd = false;
          while (r < source.length) {
            const rc = source[r];
            if (rc === "'" || rc === '"' || rc === '`') {
              r = skipQuotedString(source, r, rc);
              continue;
            }
            if (rc === '/' && source[r + 1] === '/') {
              r = skipLineComment(source, r);
              continue;
            }
            if (rc === '/' && source[r + 1] === '*') {
              r = skipBlockComment(source, r);
              continue;
            }
            if (rc === '(' || rc === '[' || rc === '{') depth += 1;
            else if (rc === ')' || rc === ']' || rc === '}') {
              depth -= 1;
              if (depth < 0) break;
            } else if (rc === ';' && depth === 0) {
              foundStatementEnd = true;
              break;
            } else if (rc === '\n' && depth === 0) {
              // Handle ASI cleanly if next non-space token starts a new statement
              const prevNonSpace = source.slice(rhsStart, r).trimEnd();
              if (
                prevNonSpace.endsWith("'") ||
                prevNonSpace.endsWith('"') ||
                prevNonSpace.endsWith('`') ||
                prevNonSpace.endsWith(']') ||
                prevNonSpace.endsWith(')') ||
                prevNonSpace.endsWith('const')
              ) {
                foundStatementEnd = true;
                break;
              }
            }
            r += 1;
          }

          if (foundStatementEnd || r === source.length) {
            const rhs = source.slice(rhsStart, r).trim();
            if (!disqualified.has(name)) {
              const parsed = parseSafeConstInitializer(rhs);
              if (parsed.safe && parsed.resolvedPreview !== undefined) {
                safeMap.set(name, parsed.resolvedPreview);
              }
            }
            i = r + 1;
            continue;
          }
        }
      }
    }

    i += 1;
  }

  return safeMap;
}

function parseTemplateAt(
  source: string,
  backtickStart: number,
  lineStarts: number[]
): { literal: ParsedTemplateLiteral; nextOffset: number } {
  const startLine = offsetToLine(lineStarts, backtickStart);
  const staticSegments: string[] = [];
  const interpolations: ParsedInterpolation[] = [];

  let i = backtickStart + 1;
  let segStart = i;

  // Check if preceding non-whitespace context looks like `.query(`
  const before = source.slice(Math.max(0, backtickStart - 64), backtickStart);
  const inQueryCallContext = /\.(?:query|executeSql|rawQuery)\s*\(\s*$/i.test(before);

  while (i < source.length) {
    const ch = source[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '`') {
      staticSegments.push(source.slice(segStart, i));
      return {
        literal: {
          startLine,
          rawText: source.slice(backtickStart, i + 1),
          staticSegments,
          interpolations,
          inQueryCallContext,
        },
        nextOffset: i + 1,
      };
    }
    if (ch === '$' && source[i + 1] === '{') {
      staticSegments.push(source.slice(segStart, i));
      const interpLine = offsetToLine(lineStarts, i);
      const exprStart = i + 2;
      let j = exprStart;
      let braceDepth = 1;
      let containsNestedTemplate = false;

      while (j < source.length && braceDepth > 0) {
        const ec = source[j];
        if (ec === "'" || ec === '"') {
          j = skipQuotedString(source, j, ec);
          continue;
        }
        if (ec === '`') {
          containsNestedTemplate = true;
          const nested = parseTemplateAt(source, j, lineStarts);
          j = nested.nextOffset;
          continue;
        }
        if (ec === '/' && source[j + 1] === '/') {
          j = skipLineComment(source, j);
          continue;
        }
        if (ec === '/' && source[j + 1] === '*') {
          j = skipBlockComment(source, j);
          continue;
        }
        if (ec === '{') {
          braceDepth += 1;
        } else if (ec === '}') {
          braceDepth -= 1;
          if (braceDepth === 0) break;
        }
        j += 1;
      }

      const expression = source.slice(exprStart, j);
      interpolations.push({
        expression,
        line: interpLine,
        containsNestedTemplate,
      });

      i = j + 1;
      segStart = i;
      continue;
    }
    i += 1;
  }

  staticSegments.push(source.slice(segStart));
  return {
    literal: {
      startLine,
      rawText: source.slice(backtickStart),
      staticSegments,
      interpolations,
      inQueryCallContext,
    },
    nextOffset: source.length,
  };
}

function extractAllTemplateLiterals(source: string, lineStarts: number[]): ParsedTemplateLiteral[] {
  const templates: ParsedTemplateLiteral[] = [];
  let i = 0;

  while (i < source.length) {
    const ch = source[i];
    if (ch === '/' && source[i + 1] === '/') {
      i = skipLineComment(source, i);
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      i = skipBlockComment(source, i);
      continue;
    }
    if (ch === "'" || ch === '"') {
      i = skipQuotedString(source, i, ch);
      continue;
    }
    if (ch === '`') {
      const parsed = parseTemplateAt(source, i, lineStarts);
      templates.push(parsed.literal);
      i = parsed.nextOffset;
      continue;
    }
    i += 1;
  }

  return templates;
}

function isSqlTemplateLiteral(tpl: ParsedTemplateLiteral): boolean {
  const combinedForScan = tpl.staticSegments.join(' __EXPR__ ');
  if (tpl.inQueryCallContext && combinedForScan.trim().length > 0) {
    // Reject non-SQL telemetry/error strings even if accidentally near query
    if (
      SQL_STATEMENT_RE.test(combinedForScan) ||
      SQL_CLAUSE_FRAGMENT_RE.test(combinedForScan)
    ) {
      return true;
    }
  }
  return SQL_STATEMENT_RE.test(combinedForScan) || SQL_CLAUSE_FRAGMENT_RE.test(combinedForScan);
}

function parseTopLevelTernary(expr: string): { cond: string; whenTrue: string; whenFalse: string } | null {
  let i = 0;
  let paren = 0;
  let bracket = 0;
  let brace = 0;
  let qMarkIdx = -1;
  let colonIdx = -1;
  let nestedTernaryDepth = 0;

  while (i < expr.length) {
    const ch = expr[i];
    if (ch === "'" || ch === '"' || ch === '`') {
      i = skipQuotedString(expr, i, ch);
      continue;
    }
    if (ch === '(') paren += 1;
    else if (ch === ')') paren -= 1;
    else if (ch === '[') bracket += 1;
    else if (ch === ']') bracket -= 1;
    else if (ch === '{') brace += 1;
    else if (ch === '}') brace -= 1;
    else if (paren === 0 && bracket === 0 && brace === 0) {
      if (ch === '?' && expr[i + 1] !== '?' && expr[i + 1] !== '.') {
        if (qMarkIdx === -1) qMarkIdx = i;
        else nestedTernaryDepth += 1;
      } else if (ch === ':' && qMarkIdx !== -1) {
        if (nestedTernaryDepth === 0) {
          colonIdx = i;
          break;
        }
        nestedTernaryDepth -= 1;
      }
    }
    i += 1;
  }

  if (qMarkIdx === -1 || colonIdx === -1) return null;
  return {
    cond: expr.slice(0, qMarkIdx).trim(),
    whenTrue: expr.slice(qMarkIdx + 1, colonIdx).trim(),
    whenFalse: expr.slice(colonIdx + 1).trim(),
  };
}

function evaluateInterpolationSafety(
  interp: ParsedInterpolation,
  safeConstants: Map<string, string>
): { safe: true } | { safe: false; reason: string } {
  if (interp.containsNestedTemplate) {
    return {
      safe: false,
      reason: 'UNSAFE_INTERPOLATION: nested template literal inside SQL interpolation is forbidden',
    };
  }

  const trimmed = interp.expression.trim();
  if (!trimmed) {
    return {
      safe: false,
      reason: 'UNSAFE_INTERPOLATION: empty interpolation expression in SQL template',
    };
  }

  // 1. Direct uppercase same-file static constant identifier
  if (UPPERCASE_CONST_NAME_RE.test(trimmed)) {
    if (safeConstants.has(trimmed)) {
      return { safe: true };
    }
    return {
      safe: false,
      reason: `UNSAFE_INTERPOLATION: identifier "${trimmed}" is not a verified immutable same-file uppercase static constant`,
    };
  }

  // 2. Ternary expression allowed ONLY when condition is free of calls/assignments and BOTH branches are verified safe constants
  const ternary = parseTopLevelTernary(trimmed);
  if (ternary) {
    if (!ternary.cond || /[(=`'"\\]/.test(ternary.cond)) {
      return {
        safe: false,
        reason: `UNSAFE_INTERPOLATION: ternary condition "${ternary.cond}" contains disallowed call/assignment/template syntax`,
      };
    }
    const trueOk =
      UPPERCASE_CONST_NAME_RE.test(ternary.whenTrue) && safeConstants.has(ternary.whenTrue);
    const falseOk =
      UPPERCASE_CONST_NAME_RE.test(ternary.whenFalse) && safeConstants.has(ternary.whenFalse);
    if (trueOk && falseOk) {
      return { safe: true };
    }
    const badBranches = [
      !trueOk ? ternary.whenTrue : null,
      !falseOk ? ternary.whenFalse : null,
    ]
      .filter(Boolean)
      .join(', ');
    return {
      safe: false,
      reason: `UNSAFE_INTERPOLATION: ternary branch (${badBranches}) is not a verified same-file static constant`,
    };
  }

  // 3. Explicit descriptive classification of common injection vectors (fail closed P0)
  if (/\(/.test(trimmed)) {
    return {
      safe: false,
      reason: `UNSAFE_INTERPOLATION: function or method call "${trimmed}" is forbidden inside SQL template literal`,
    };
  }
  if (/\./.test(trimmed) || /\[/.test(trimmed)) {
    return {
      safe: false,
      reason: `UNSAFE_INTERPOLATION: dynamic property or index access "${trimmed}" is forbidden inside SQL template literal`,
    };
  }

  return {
    safe: false,
    reason: `UNSAFE_INTERPOLATION: dynamic or unallowlisted expression "${trimmed}" inside SQL template literal`,
  };
}

function buildLineSnippet(sourceLines: string[], lineNumber: number): string {
  const raw = sourceLines[lineNumber - 1] ?? '';
  return raw.trim().slice(0, 200);
}

/**
 * Audits TypeScript/JavaScript source text for unsafe SQL template interpolations.
 * Distinguishes strictly allowlisted same-file immutable uppercase constants
 * (`${P}table_name`, `${SLA_COLUMNS}`) from dynamic variables, property accesses,
 * function calls, template nesting, untrusted ternary branches, and non-const bindings.
 */
/**
 * Names proven to be same-file, literal, uppercase `const` bindings (no reassignment,
 * shadowing, or duplicate declarations). Used by the static security audit as the only
 * allowlist for ALL_CAPS SQL interpolations.
 */
export function collectProvenStaticConstantNames(source: string): ReadonlySet<string> {
  if (typeof source !== 'string') {
    throw new TypeError('INVALID_SOURCE_STRING');
  }
  return new Set(collectSafeStaticConstants(source).keys());
}

export function auditSqlTemplates(
  source: string,
  filePath: string = '<memory>'
): SqlTemplateAuditResult {
  if (typeof source !== 'string') {
    throw new TypeError('INVALID_SOURCE_STRING');
  }

  const lineStarts = computeLineStarts(source);
  const sourceLines = source.split(/\r?\n/);
  const safeConstants = collectSafeStaticConstants(source);
  const templates = extractAllTemplateLiterals(source, lineStarts);

  let safeCount = 0;
  const findings: SqlTemplateFinding[] = [];

  for (const tpl of templates) {
    if (tpl.interpolations.length === 0) continue;
    if (!isSqlTemplateLiteral(tpl)) continue;

    for (const interp of tpl.interpolations) {
      const verdict = evaluateInterpolationSafety(interp, safeConstants);
      if (verdict.safe) {
        safeCount += 1;
      } else {
        findings.push({
          line: interp.line,
          snippet: buildLineSnippet(sourceLines, interp.line),
          reason: verdict.reason,
          severity: 'P0',
          code: 'UNSAFE_INTERPOLATION',
          expression: interp.expression.trim(),
          filePath,
        });
      }
    }
  }

  return {
    filePath,
    safeCount,
    unsafeCount: findings.length,
    ok: findings.length === 0,
    findings,
  };
}
