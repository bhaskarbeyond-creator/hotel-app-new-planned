/**
 * AtithiOps V4 — Zero-Dependency PostgreSQL RLS & Least-Privilege Static Migration Verifier
 *
 * Enforces fail-closed PostgreSQL security invariants across SQL migrations:
 *   1. Accurately strips `--` line comments and nested `/* ... *\/` block comments while
 *      preserving quoted SQL literals and identifiers before parsing DDL.
 *   2. Verifies every `CREATE TABLE` (and `ALTER TABLE ... ADD COLUMN`) with a `tenant_id`
 *      column has BOTH `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY` plus at
 *      least one active `CREATE POLICY` referencing `app.tenant_id` (directly or via a
 *      tenant-context helper function defined in the SQL).
 *   3. Verifies `app_runtime` (and `PUBLIC`) is never granted `TRUNCATE`, `DELETE`, or `ALL`
 *      on append-only immutable tables (`audit_events`, `journal_entries`, `journal_lines`,
 *      `payout_outbox`, `webhook_events`) or trigger-guarded append-only tables.
 *   4. Verifies zero `BYPASSRLS` or `SUPERUSER` grants exist in migrations (while allowing
 *      `NOBYPASSRLS`, `NOSUPERUSER`, and `RAISE EXCEPTION` diagnostic literals).
 */

export type RlsVerifierSeverity = 'CRITICAL' | 'ERROR';

export type RlsVerifierFindingCode =
  | 'INVALID_INPUT'
  | 'MALFORMED_SQL'
  | 'MISSING_ENABLE_RLS'
  | 'MISSING_FORCE_RLS'
  | 'RLS_DISABLED'
  | 'FORCE_RLS_DISABLED'
  | 'MISSING_TENANT_POLICY'
  | 'POLICY_MISSING_APP_TENANT_ID'
  | 'UNSAFE_IMMUTABLE_TABLE_GRANT'
  | 'PRIVILEGE_ESCALATION_GRANT';

export interface RlsVerifierFinding {
  readonly code: RlsVerifierFindingCode;
  readonly table: string;
  readonly message: string;
  readonly severity: RlsVerifierSeverity;
}

export interface RlsVerificationResult {
  readonly fileName: string;
  readonly ok: boolean;
  readonly tablesChecked: number;
  readonly tenantTablesChecked: number;
  readonly findings: readonly RlsVerifierFinding[];
}

export const APPEND_ONLY_IMMUTABLE_TABLES: ReadonlySet<string> = new Set([
  'audit_events',
  'journal_entries',
  'journal_lines',
  'payout_outbox',
  'webhook_events',
]);

interface CommentStripDiagnostic {
  readonly cleanSql: string;
  readonly hasUnclosedBlockComment: boolean;
}

/**
 * Strips SQL `--` line comments and nested `/* ... *\/` block comments while preserving
 * single-quoted string literals (`'...'`, `E'...'`), double-quoted identifiers (`"..."`),
 * and `$tag$...$tag$` dollar-quote delimiters.
 */
export function stripSqlComments(sql: string): string {
  return stripSqlCommentsWithDiag(sql).cleanSql;
}

function stripSqlCommentsWithDiag(sql: string): CommentStripDiagnostic {
  let out = '';
  let i = 0;
  const len = sql.length;
  let hasUnclosedBlockComment = false;
  let activeDollarTag: string | null = null;

  while (i < len) {
    const ch = sql[i];
    const next = i + 1 < len ? sql[i + 1] : '';

    // Dollar-quoted string bodies ($tag$ ... $tag$) are opaque to comment stripping:
    // PostgreSQL does not treat `--` or `/*` inside them as comment starts. Without this,
    // a `--` inside a DO block body could swallow the closing `$$` terminator and merge
    // following statements (fail-open bypass).
    if (activeDollarTag !== null) {
      const closeIdx = sql.indexOf(activeDollarTag, i);
      if (closeIdx === -1) {
        // Unterminated dollar quote: keep the remainder verbatim and stop.
        out += sql.slice(i);
        i = len;
        continue;
      }
      out += sql.slice(i, closeIdx + activeDollarTag.length);
      i = closeIdx + activeDollarTag.length;
      activeDollarTag = null;
      continue;
    }

    if (ch === '$') {
      const tag = readDollarTag(sql, i);
      if (tag) {
        activeDollarTag = tag;
        out += tag;
        i += tag.length;
        continue;
      }
    }

    // C-style escaped string E'...' / e'...'
    if ((ch === 'E' || ch === 'e') && next === "'") {
      out += ch + next;
      i += 2;
      while (i < len) {
        const cur = sql[i];
        out += cur;
        if (cur === '\\' && i + 1 < len) {
          out += sql[i + 1];
          i += 2;
          continue;
        }
        if (cur === "'") {
          if (i + 1 < len && sql[i + 1] === "'") {
            out += sql[i + 1];
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }

    // Standard single-quoted string literal
    if (ch === "'") {
      out += ch;
      i += 1;
      while (i < len) {
        const cur = sql[i];
        out += cur;
        if (cur === "'") {
          if (i + 1 < len && sql[i + 1] === "'") {
            out += sql[i + 1];
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }

    // Double-quoted SQL identifier
    if (ch === '"') {
      out += ch;
      i += 1;
      while (i < len) {
        const cur = sql[i];
        out += cur;
        if (cur === '"') {
          if (i + 1 < len && sql[i + 1] === '"') {
            out += sql[i + 1];
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }

    // Line comment `-- ...`
    if (ch === '-' && next === '-') {
      i += 2;
      while (i < len && sql[i] !== '\n') {
        i += 1;
      }
      out += ' ';
      continue;
    }

    // Block comment `/* ... */` (supports PostgreSQL nested block comments)
    if (ch === '/' && next === '*') {
      let depth = 1;
      i += 2;
      out += ' ';
      while (i < len && depth > 0) {
        if (sql[i] === '/' && i + 1 < len && sql[i + 1] === '*') {
          depth += 1;
          i += 2;
          continue;
        }
        if (sql[i] === '*' && i + 1 < len && sql[i + 1] === '/') {
          depth -= 1;
          i += 2;
          continue;
        }
        if (sql[i] === '\n') {
          out += '\n';
        }
        i += 1;
      }
      if (depth > 0) {
        hasUnclosedBlockComment = true;
      }
      continue;
    }

    out += ch;
    i += 1;
  }

  return { cleanSql: out, hasUnclosedBlockComment };
}

function readDollarTag(sql: string, start: number): string | null {
  if (sql[start] !== '$') return null;
  const end = sql.indexOf('$', start + 1);
  if (end === -1) return null;
  const inner = sql.slice(start + 1, end);
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(inner) && inner !== '') {
    return null;
  }
  return sql.slice(start, end + 1);
}

/**
 * Replaces single-quoted string literal contents with whitespace so keyword/privilege
 * scans cannot match inside `RAISE EXCEPTION` messages or `CHECK (...)` literals.
 */
function maskSingleQuotedStrings(sql: string): string {
  let out = '';
  let i = 0;
  const len = sql.length;

  while (i < len) {
    const ch = sql[i];
    const next = i + 1 < len ? sql[i + 1] : '';

    if ((ch === 'E' || ch === 'e') && next === "'") {
      out += "''";
      i += 2;
      while (i < len) {
        if (sql[i] === '\\' && i + 1 < len) {
          i += 2;
          continue;
        }
        if (sql[i] === "'") {
          if (i + 1 < len && sql[i + 1] === "'") {
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }

    if (ch === "'") {
      out += "''";
      i += 1;
      while (i < len) {
        if (sql[i] === "'") {
          if (i + 1 < len && sql[i + 1] === "'") {
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

/**
 * Splits top-level SQL into semicolon-delimited statements while keeping parenthesized
 * expressions, single/double quoted strings, and `$tag$...$tag$` blocks intact.
 */
function splitSqlStatements(sql: string): string[] {
  const stmts: string[] = [];
  let start = 0;
  let i = 0;
  let parenDepth = 0;
  let activeDollarTag: string | null = null;
  const len = sql.length;

  while (i < len) {
    if (activeDollarTag !== null) {
      if (sql.startsWith(activeDollarTag, i)) {
        i += activeDollarTag.length;
        activeDollarTag = null;
        continue;
      }
      i += 1;
      continue;
    }

    const ch = sql[i];
    const next = i + 1 < len ? sql[i + 1] : '';

    if ((ch === 'E' || ch === 'e') && next === "'") {
      i += 2;
      while (i < len) {
        if (sql[i] === '\\' && i + 1 < len) {
          i += 2;
          continue;
        }
        if (sql[i] === "'") {
          if (i + 1 < len && sql[i + 1] === "'") {
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }

    if (ch === "'") {
      i += 1;
      while (i < len) {
        if (sql[i] === "'") {
          if (i + 1 < len && sql[i + 1] === "'") {
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }

    if (ch === '"') {
      i += 1;
      while (i < len) {
        if (sql[i] === '"') {
          if (i + 1 < len && sql[i + 1] === '"') {
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }

    if (ch === '$') {
      const tag = readDollarTag(sql, i);
      if (tag) {
        activeDollarTag = tag;
        i += tag.length;
        continue;
      }
    }

    if (ch === '(') {
      parenDepth += 1;
    } else if (ch === ')' && parenDepth > 0) {
      parenDepth -= 1;
    } else if (ch === ';' && parenDepth === 0) {
      const chunk = sql.slice(start, i).trim();
      if (chunk.length > 0) {
        stmts.push(chunk);
      }
      start = i + 1;
    }

    i += 1;
  }

  const tail = sql.slice(start).trim();
  if (tail.length > 0) {
    stmts.push(tail);
  }
  return stmts;
}

function normalizeIdentifierPart(part: string): string {
  const trimmed = part.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    return trimmed.slice(1, -1).replace(/""/g, '"').toLowerCase();
  }
  return trimmed.toLowerCase();
}

function normalizeTableName(raw: string): string {
  const cleaned = raw.trim().replace(/;+$/, '');
  const parts: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
      current += ch;
    } else if (ch === '.' && !inQuotes) {
      parts.push(normalizeIdentifierPart(current));
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.length > 0) {
    parts.push(normalizeIdentifierPart(current));
  }
  return parts.join('.');
}

function shortTableName(normalizedTable: string): string {
  const idx = normalizedTable.lastIndexOf('.');
  return idx === -1 ? normalizedTable : normalizedTable.slice(idx + 1);
}

function splitTopLevelCommas(body: string): string[] {
  const items: string[] = [];
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let start = 0;

  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (inSingle) {
      if (ch === "'") {
        if (i + 1 < body.length && body[i + 1] === "'") {
          i += 1;
        } else {
          inSingle = false;
        }
      }
      continue;
    }
    if (inDouble) {
      if (ch === '"') {
        if (i + 1 < body.length && body[i + 1] === '"') {
          i += 1;
        } else {
          inDouble = false;
        }
      }
      continue;
    }
    if (ch === "'") {
      inSingle = true;
    } else if (ch === '"') {
      inDouble = true;
    } else if (ch === '(') {
      depth += 1;
    } else if (ch === ')' && depth > 0) {
      depth -= 1;
    } else if (ch === ',' && depth === 0) {
      items.push(body.slice(start, i).trim());
      start = i + 1;
    }
  }
  const last = body.slice(start).trim();
  if (last.length > 0) items.push(last);
  return items;
}

function findMatchingParen(str: string, openIdx: number): number {
  let depth = 0;
  let inSingle = false;
  let inDouble = false;

  for (let i = openIdx; i < str.length; i += 1) {
    const ch = str[i];
    if (inSingle) {
      if (ch === "'") {
        if (i + 1 < str.length && str[i + 1] === "'") i += 1;
        else inSingle = false;
      }
      continue;
    }
    if (inDouble) {
      if (ch === '"') {
        if (i + 1 < str.length && str[i + 1] === '"') i += 1;
        else inDouble = false;
      }
      continue;
    }
    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    else if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function tableBodyHasTenantIdColumn(body: string): boolean {
  const entries = splitTopLevelCommas(body);
  for (const entry of entries) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    // Skip table-level constraints and LIKE clauses
    if (/^(?:CONSTRAINT|PRIMARY\s+KEY|UNIQUE|CHECK|FOREIGN\s+KEY|EXCLUDE|LIKE)\b/i.test(trimmed)) {
      continue;
    }
    const colMatch = /^("[^"]+"|[A-Za-z_][A-Za-z0-9_$]*)\s+/.exec(trimmed);
    if (colMatch && normalizeIdentifierPart(colMatch[1]) === 'tenant_id') {
      return true;
    }
  }
  return false;
}

function extractSqlSingleQuotedStrings(expr: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < expr.length) {
    if (expr[i] === "'") {
      let buf = '';
      i += 1;
      while (i < expr.length) {
        if (expr[i] === "'") {
          if (i + 1 < expr.length && expr[i + 1] === "'") {
            buf += "'";
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        buf += expr[i];
        i += 1;
      }
      out.push(buf);
      continue;
    }
    i += 1;
  }
  return out;
}

/**
 * Expands `DO $$ ... $$` PL/pgSQL blocks (including `FOREACH ... IN ARRAY ... LOOP`
 * and `EXECUTE '...'` / `EXECUTE format('...', ...)` calls) into executable SQL statements
 * so static RLS & privilege verification inspects dynamic blocks accurately.
 */
function expandDoBlockStatements(doStmt: string): string[] {
  const openDollarMatch = /\bDO\s+(?:\$([A-Za-z_][A-Za-z0-9_]*)?\$)/i.exec(doStmt);
  if (!openDollarMatch) return [];
  const tag = openDollarMatch[0].slice(openDollarMatch[0].indexOf('$'));
  const bodyStart = openDollarMatch.index + openDollarMatch[0].length;
  const bodyEnd = doStmt.lastIndexOf(tag);
  if (bodyEnd <= bodyStart) return [];

  const block = doStmt.slice(bodyStart, bodyEnd);
  const expanded: string[] = [];

  // Parse declared array variables (e.g. v_tables TEXT[] := ARRAY['a', 'b'];)
  const declaredArrays = new Map<string, string[]>();
  const arrayDeclRe =
    /\b([A-Za-z_][A-Za-z0-9_]*)\s+[A-Za-z_][A-Za-z0-9_]*\[\]\s*:=\s*ARRAY\s*\[([\s\S]*?)\]\s*;/gi;
  let arrMatch: RegExpExecArray | null;
  while ((arrMatch = arrayDeclRe.exec(block)) !== null) {
    declaredArrays.set(arrMatch[1].toLowerCase(), extractSqlSingleQuotedStrings(arrMatch[2]));
  }

  // Expand FOREACH <var> IN ARRAY (<varRef> | ARRAY[...]) LOOP <body> END LOOP;
  const foreachRe =
    /\bFOREACH\s+([A-Za-z_][A-Za-z0-9_]*)\s+IN\s+ARRAY\s+(?:ARRAY\s*\[([\s\S]*?)\]|([A-Za-z_][A-Za-z0-9_]*))\s+LOOP([\s\S]*?)\bEND\s+LOOP\s*;/gi;
  const loopRanges: Array<[number, number]> = [];
  let loopMatch: RegExpExecArray | null;
  while ((loopMatch = foreachRe.exec(block)) !== null) {
    loopRanges.push([loopMatch.index, loopMatch.index + loopMatch[0].length]);
    const items = loopMatch[2]
      ? extractSqlSingleQuotedStrings(loopMatch[2])
      : declaredArrays.get((loopMatch[3] ?? '').toLowerCase()) ?? [];
    const loopBody = loopMatch[4];
    const loopStmts = splitSqlStatements(loopBody);

    for (const item of items) {
      for (const st of loopStmts) {
        const formatExec = /^\s*EXECUTE\s+format\s*\(([\s\S]*)\)\s*$/i.exec(st);
        if (formatExec) {
          const literals = extractSqlSingleQuotedStrings(formatExec[1]);
          if (literals.length > 0) {
            const sqlText = literals[0].replace(/%[Is]/g, item);
            expanded.push(...splitSqlStatements(sqlText));
          }
          continue;
        }
        const plainExec = /^\s*EXECUTE\s+('[\s\S]*')\s*$/i.exec(st);
        if (plainExec) {
          const lits = extractSqlSingleQuotedStrings(plainExec[1]);
          if (lits.length > 0) expanded.push(...splitSqlStatements(lits[0]));
        }
      }
    }
  }

  // Inspect remaining statements outside FOREACH loops (inside IF/BEGIN blocks)
  let remaining = '';
  let cursor = 0;
  for (const [s, e] of loopRanges) {
    remaining += block.slice(cursor, s) + '\n';
    cursor = e;
  }
  remaining += block.slice(cursor);

  const beginIdx = remaining.search(/\bBEGIN\b/i);
  const execRegion = beginIdx >= 0 ? remaining.slice(beginIdx + 5) : remaining;
  const unwrapped = execRegion
    .replace(/\bIF\b[\s\S]*?\bTHEN\b/gi, ';')
    .replace(/\bELSIF\b[\s\S]*?\bTHEN\b/gi, ';')
    .replace(/\bELSE\b/gi, ';')
    .replace(/\bEND\s+IF\s*;/gi, ';')
    .replace(/\bEND\s*$/gi, '');

  for (const st of splitSqlStatements(unwrapped)) {
    const plainExec = /^\s*EXECUTE\s+('[\s\S]*')\s*$/i.exec(st);
    if (plainExec) {
      const lits = extractSqlSingleQuotedStrings(plainExec[1]);
      if (lits.length > 0) {
        expanded.push(...splitSqlStatements(lits[0]));
      }
      continue;
    }
    const formatExec = /^\s*EXECUTE\s+format\s*\(([\s\S]*)\)\s*$/i.exec(st);
    if (formatExec) {
      const lits = extractSqlSingleQuotedStrings(formatExec[1]);
      if (lits.length > 0) {
        expanded.push(...splitSqlStatements(lits[0]));
      }
      continue;
    }
    expanded.push(st);
  }

  return expanded;
}

interface TableTrackingState {
  readonly normalizedName: string;
  readonly displayName: string;
  hasTenantId: boolean;
  rlsEnabled: boolean;
  rlsForced: boolean;
  readonly policies: Map<string, boolean>; // policyName -> referencesAppTenantId
}

/**
 * Verifies a PostgreSQL SQL migration script for:
 *   - Comment-stripped DDL parsing integrity
 *   - ENABLE + FORCE ROW LEVEL SECURITY + `app.tenant_id` policy on all `tenant_id` tables
 *   - Zero `DELETE`/`TRUNCATE`/`ALL` grants to `app_runtime` (or `PUBLIC`) on append-only tables
 *   - Zero `BYPASSRLS` / `SUPERUSER` role or privilege grants
 */
export function verifyRlsMigrationSql(
  sql: string,
  fileName = '<migration.sql>'
): RlsVerificationResult {
  const findings: RlsVerifierFinding[] = [];

  if (typeof sql !== 'string') {
    findings.push({
      code: 'INVALID_INPUT',
      table: fileName,
      message: 'SQL migration input must be a string',
      severity: 'CRITICAL',
    });
    return {
      fileName,
      ok: false,
      tablesChecked: 0,
      tenantTablesChecked: 0,
      findings,
    };
  }

  const { cleanSql, hasUnclosedBlockComment } = stripSqlCommentsWithDiag(sql);
  if (hasUnclosedBlockComment) {
    findings.push({
      code: 'MALFORMED_SQL',
      table: fileName,
      message: 'Unclosed SQL block comment (/* ... */) detected; failing closed',
      severity: 'CRITICAL',
    });
  }

  const topLevelStmts = splitSqlStatements(cleanSql);
  const allStatements: string[] = [];
  for (const stmt of topLevelStmts) {
    if (/^\s*DO\s+\$/i.test(stmt)) {
      allStatements.push(...expandDoBlockStatements(stmt));
    } else {
      allStatements.push(stmt);
    }
  }

  const tables = new Map<string, TableTrackingState>();
  const rlsEnabledAny = new Map<string, boolean>();
  const rlsForcedAny = new Map<string, boolean>();
  const policiesByTable = new Map<string, Map<string, boolean>>();
  const tenantHelperFunctions = new Set<string>();
  const dynamicImmutableTables = new Set<string>();
  const schemaToImmutableTables = new Map<string, Set<string>>();

  const registerImmutableTable = (rawName: string) => {
    const norm = normalizeTableName(rawName);
    dynamicImmutableTables.add(shortTableName(norm));
    if (norm.includes('.')) {
      const schema = norm.slice(0, norm.lastIndexOf('.'));
      let set = schemaToImmutableTables.get(schema);
      if (!set) {
        set = new Set<string>();
        schemaToImmutableTables.set(schema, set);
      }
      set.add(norm);
    }
  };

  for (const imm of APPEND_ONLY_IMMUTABLE_TABLES) {
    dynamicImmutableTables.add(imm);
  }

  const getOrCreateTablePolicies = (tableKey: string): Map<string, boolean> => {
    let map = policiesByTable.get(tableKey);
    if (!map) {
      map = new Map<string, boolean>();
      policiesByTable.set(tableKey, map);
    }
    return map;
  };

  const resolveTableKey = (rawName: string): string => {
    const norm = normalizeTableName(rawName);
    if (tables.has(norm)) return norm;
    if (!norm.includes('.')) {
      for (const k of tables.keys()) {
        if (shortTableName(k) === norm) return k;
      }
    } else {
      const short = shortTableName(norm);
      if (tables.has(short)) return short;
    }
    return norm;
  };

  // Pass 1: Collect helper functions (`CREATE FUNCTION ...`) referencing `app.tenant_id`
  for (const stmt of allStatements) {
    const fnMatch =
      /^\s*CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+("(?:[^"]|"")+"(?:\s*\.\s*"(?:[^"]|"")+")?|[A-Za-z_][A-Za-z0-9_$]*(?:\.[A-Za-z_][A-Za-z0-9_$]*)?)\s*\(/i.exec(
        stmt
      );
    if (fnMatch && /\bcurrent_setting\s*\(\s*'app\.tenant_id'/i.test(stmt)) {
      const normFn = normalizeTableName(fnMatch[1]);
      tenantHelperFunctions.add(normFn);
      tenantHelperFunctions.add(shortTableName(normFn));
    }
  }

  const policyReferencesAppTenantId = (policyStmt: string): boolean => {
    if (/['"]app\.tenant_id['"]/i.test(policyStmt)) {
      return true;
    }
    for (const fnName of tenantHelperFunctions) {
      const escaped = fnName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`\\b${escaped}\\s*\\(`, 'i').test(policyStmt)) {
        return true;
      }
    }
    return false;
  };

  // Pass 2: Inspect every normalized statement in order
  for (const stmt of allStatements) {
    const maskedStmt = maskSingleQuotedStrings(stmt);

    // 2a. Zero BYPASSRLS or SUPERUSER grants anywhere in DDL / role statements
    if (
      /^\s*(?:CREATE\s+(?:ROLE|USER)|ALTER\s+(?:ROLE|USER)|GRANT)\b/i.test(maskedStmt) &&
      /\b(BYPASSRLS|SUPERUSER)\b/i.test(maskedStmt)
    ) {
      const roleMatch =
        /^\s*(?:CREATE|ALTER)\s+(?:ROLE|USER)\s+("(?:[^"]|"")+"|[A-Za-z_][A-Za-z0-9_$]*)/i.exec(
          stmt
        );
      const privMatch = /\b(BYPASSRLS|SUPERUSER)\b/i.exec(maskedStmt);
      findings.push({
        code: 'PRIVILEGE_ESCALATION_GRANT',
        table: roleMatch ? normalizeIdentifierPart(roleMatch[1]) : fileName,
        message: `Forbidden ${privMatch ? privMatch[1].toUpperCase() : 'BYPASSRLS/SUPERUSER'} role privilege in migration`,
        severity: 'CRITICAL',
      });
    }

    // 2b. CREATE TABLE
    const createTableMatch =
      /^\s*CREATE\s+(?:(?:GLOBAL|LOCAL)\s+)?(?:TEMP|TEMPORARY|UNLOGGED\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?("(?:[^"]|"")+"(?:\s*\.\s*"(?:[^"]|"")+")?|[A-Za-z_][A-Za-z0-9_$]*(?:\.[A-Za-z_][A-Za-z0-9_$]*)?)\s*(\(|AS\b)/i.exec(
        stmt
      );
    if (createTableMatch) {
      const displayName = createTableMatch[1].trim();
      const normName = normalizeTableName(displayName);
      let hasTenantId = false;

      if (createTableMatch[2] === '(') {
        const openIdx = stmt.indexOf('(', createTableMatch.index + createTableMatch[0].length - 1);
        const closeIdx = openIdx >= 0 ? findMatchingParen(stmt, openIdx) : -1;
        if (closeIdx === -1) {
          findings.push({
            code: 'MALFORMED_SQL',
            table: normName,
            message: `Unclosed parenthesis in CREATE TABLE ${normName}`,
            severity: 'CRITICAL',
          });
        } else {
          const body = stmt.slice(openIdx + 1, closeIdx);
          hasTenantId = tableBodyHasTenantIdColumn(body);
        }
      } else {
        // `CREATE TABLE ... AS SELECT ...` / `... (LIKE ...)` forms: the tenant_id column
        // is inherited from the source table or query. Fail-closed: if tenant_id is
        // referenced anywhere in the statement, treat the table as tenant-scoped so the
        // ENABLE/FORCE RLS + policy checks still apply.
        hasTenantId = /\btenant_id\b/i.test(stmt);
      }

      if (APPEND_ONLY_IMMUTABLE_TABLES.has(shortTableName(normName))) {
        registerImmutableTable(normName);
      }

      const existing = tables.get(normName);
      if (existing) {
        existing.hasTenantId = existing.hasTenantId || hasTenantId;
      } else {
        tables.set(normName, {
          normalizedName: normName,
          displayName,
          hasTenantId,
          rlsEnabled: rlsEnabledAny.get(normName) ?? false,
          rlsForced: rlsForcedAny.get(normName) ?? false,
          policies: getOrCreateTablePolicies(normName),
        });
      }
      continue;
    }

    // 2c. Detect append-only triggers (`BEFORE ... DELETE` / `BEFORE TRUNCATE`)
    const triggerMatch =
      /\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:CONSTRAINT\s+)?TRIGGER\b[\s\S]*?\bBEFORE\s+(?:[A-Z]+\s+OR\s+)*(?:DELETE|TRUNCATE)\b[\s\S]*?\bON\s+("(?:[^"]|"")+"(?:\s*\.\s*"(?:[^"]|"")+")?|[A-Za-z_][A-Za-z0-9_$]*(?:\.[A-Za-z_][A-Za-z0-9_$]*)?)/i.exec(
        stmt
      );
    if (triggerMatch) {
      registerImmutableTable(triggerMatch[1]);
      continue;
    }

    // 2d. ALTER TABLE ... (ENABLE/DISABLE/FORCE/NO FORCE RLS, ADD COLUMN tenant_id)
    const alterTableMatch =
      /^\s*ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?("(?:[^"]|"")+"(?:\s*\.\s*"(?:[^"]|"")+")?|[A-Za-z_][A-Za-z0-9_$]*(?:\.[A-Za-z_][A-Za-z0-9_$]*)?)\s+([\s\S]+)$/i.exec(
        stmt
      );
    if (alterTableMatch) {
      const targetKey = resolveTableKey(alterTableMatch[1]);
      const actionsText = alterTableMatch[2];
      const actions = splitTopLevelCommas(actionsText);

      for (const action of actions) {
        if (/\bENABLE\s+ROW\s+LEVEL\s+SECURITY\b/i.test(action)) {
          rlsEnabledAny.set(targetKey, true);
          const tbl = tables.get(targetKey);
          if (tbl) tbl.rlsEnabled = true;
        }
        if (/\bDISABLE\s+ROW\s+LEVEL\s+SECURITY\b/i.test(action)) {
          rlsEnabledAny.set(targetKey, false);
          const tbl = tables.get(targetKey);
          if (tbl) tbl.rlsEnabled = false;
          findings.push({
            code: 'RLS_DISABLED',
            table: targetKey,
            message: `Table "${targetKey}" explicitly runs DISABLE ROW LEVEL SECURITY`,
            severity: 'CRITICAL',
          });
        }
        if (/\bNO\s+FORCE\s+ROW\s+LEVEL\s+SECURITY\b/i.test(action)) {
          rlsForcedAny.set(targetKey, false);
          const tbl = tables.get(targetKey);
          if (tbl) tbl.rlsForced = false;
          findings.push({
            code: 'FORCE_RLS_DISABLED',
            table: targetKey,
            message: `Table "${targetKey}" explicitly runs NO FORCE ROW LEVEL SECURITY`,
            severity: 'CRITICAL',
          });
        } else if (/\bFORCE\s+ROW\s+LEVEL\s+SECURITY\b/i.test(action)) {
          rlsForcedAny.set(targetKey, true);
          const tbl = tables.get(targetKey);
          if (tbl) tbl.rlsForced = true;
        }

        const addTenantCol =
          /\bADD\s+(?:COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+)?("tenant_id"|tenant_id)\b/i.test(action);
        if (addTenantCol) {
          const tbl = tables.get(targetKey);
          if (tbl) {
            tbl.hasTenantId = true;
          } else {
            tables.set(targetKey, {
              normalizedName: targetKey,
              displayName: alterTableMatch[1].trim(),
              hasTenantId: true,
              rlsEnabled: rlsEnabledAny.get(targetKey) ?? false,
              rlsForced: rlsForcedAny.get(targetKey) ?? false,
              policies: getOrCreateTablePolicies(targetKey),
            });
          }
        }
      }
      continue;
    }

    // 2e. CREATE POLICY / DROP POLICY
    const createPolicyMatch =
      /^\s*CREATE\s+POLICY\s+("(?:[^"]|"")+"|[A-Za-z_][A-Za-z0-9_$]*)\s+ON\s+("(?:[^"]|"")+"(?:\s*\.\s*"(?:[^"]|"")+")?|[A-Za-z_][A-Za-z0-9_$]*(?:\.[A-Za-z_][A-Za-z0-9_$]*)?)\b/i.exec(
        stmt
      );
    if (createPolicyMatch) {
      const policyName = normalizeIdentifierPart(createPolicyMatch[1]);
      const targetKey = resolveTableKey(createPolicyMatch[2]);
      const refsTenant = policyReferencesAppTenantId(stmt);
      getOrCreateTablePolicies(targetKey).set(policyName, refsTenant);

      if (!refsTenant) {
        findings.push({
          code: 'POLICY_MISSING_APP_TENANT_ID',
          table: targetKey,
          message: `Policy "${policyName}" on "${targetKey}" does not reference app.tenant_id`,
          severity: 'CRITICAL',
        });
      }
      continue;
    }

    const dropPolicyMatch =
      /^\s*DROP\s+POLICY\s+(?:IF\s+EXISTS\s+)?("(?:[^"]|"")+"|[A-Za-z_][A-Za-z0-9_$]*)\s+ON\s+("(?:[^"]|"")+"(?:\s*\.\s*"(?:[^"]|"")+")?|[A-Za-z_][A-Za-z0-9_$]*(?:\.[A-Za-z_][A-Za-z0-9_$]*)?)\b/i.exec(
        stmt
      );
    if (dropPolicyMatch) {
      const policyName = normalizeIdentifierPart(dropPolicyMatch[1]);
      const targetKey = resolveTableKey(dropPolicyMatch[2]);
      getOrCreateTablePolicies(targetKey).delete(policyName);
      continue;
    }

    // 2f. GRANT checks for `app_runtime` (or inherited `PUBLIC`) on append-only tables
    const grantMatch =
      /^\s*(?:ALTER\s+DEFAULT\s+PRIVILEGES[\s\S]*?)?\bGRANT\s+([\s\S]+?)\s+ON\s+([\s\S]+?)\s+TO\s+([\s\S]+?)(?:\s+WITH\s+GRANT\s+OPTION)?\s*$/i.exec(
        maskedStmt
      );
    if (grantMatch) {
      const privRaw = grantMatch[1].trim();
      const targetRaw = grantMatch[2].trim();
      const granteesRaw = grantMatch[3].trim();

      const grantees = granteesRaw
        .split(',')
        .map((g) => normalizeIdentifierPart(g))
        // Strip optional GRANT role-specifier keywords (ROLE/GROUP) so grants written
        // as `TO ROLE app_runtime` / `TO GROUP app_runtime` cannot evade detection.
        .map((g) => g.replace(/^(?:role|group)\s+/i, '').trim())
        .filter(Boolean);
      const targetsRuntime = grantees.some((g) => g === 'app_runtime' || g === 'public');
      if (!targetsRuntime) continue;

      const privTokens = privRaw
        .split(',')
        .map((p) => p.trim().toUpperCase())
        .filter(Boolean);
      const dangerousPrivs = privTokens.filter((p) =>
        /^(?:DELETE|TRUNCATE|ALL(?:\s+PRIVILEGES)?)(?:\s*\(|$)/.test(p)
      );
      if (dangerousPrivs.length === 0) continue;

      const allTablesInSchemaMatch = /^ALL\s+TABLES\s+IN\s+SCHEMA\s+([^\s,;]+)$/i.exec(targetRaw);
      if (allTablesInSchemaMatch) {
        const schemaNorm = normalizeIdentifierPart(allTablesInSchemaMatch[1]);
        const schemaImmutables = schemaToImmutableTables.get(schemaNorm);
        const targetLabel =
          schemaImmutables && schemaImmutables.size > 0
            ? `${schemaNorm} (${[...schemaImmutables].join(', ')})`
            : `${schemaNorm}.*`;
        findings.push({
          code: 'UNSAFE_IMMUTABLE_TABLE_GRANT',
          table: targetLabel,
          message: `Granting ${dangerousPrivs.join(', ')} on ALL TABLES IN SCHEMA ${schemaNorm} to ${grantees.join(', ')} violates append-only least privilege`,
          severity: 'CRITICAL',
        });
        continue;
      }

      if (/^TABLES$/i.test(targetRaw)) {
        findings.push({
          code: 'UNSAFE_IMMUTABLE_TABLE_GRANT',
          table: fileName,
          message: `Default privilege GRANT ${dangerousPrivs.join(', ')} ON TABLES to ${grantees.join(', ')} exposes append-only tables`,
          severity: 'CRITICAL',
        });
        continue;
      }

      // Skip non-table objects (SCHEMA, FUNCTION, SEQUENCE, DATABASE, etc.)
      if (/^(?:SCHEMA|FUNCTION|PROCEDURE|ROUTINE|SEQUENCE|DATABASE|DOMAIN|TYPE)\b/i.test(targetRaw)) {
        continue;
      }

      const cleanedTargetList = targetRaw.replace(/^TABLE\s+/i, '');
      const targetNames = cleanedTargetList
        .split(',')
        .map((t) => normalizeTableName(t))
        .filter(Boolean);

      for (const normTarget of targetNames) {
        const short = shortTableName(normTarget);
        if (APPEND_ONLY_IMMUTABLE_TABLES.has(short) || dynamicImmutableTables.has(short)) {
          findings.push({
            code: 'UNSAFE_IMMUTABLE_TABLE_GRANT',
            table: normTarget,
            message: `Role ${grantees.join(', ')} must never be granted ${dangerousPrivs.join(', ')} on append-only table "${normTarget}"`,
            severity: 'CRITICAL',
          });
        }
      }
    }
  }

  // Pass 3: Enforce ENABLE RLS, FORCE RLS, and app.tenant_id policy on every tenant_id table
  let tenantTablesChecked = 0;
  for (const tbl of tables.values()) {
    if (!tbl.hasTenantId) continue;
    tenantTablesChecked += 1;

    const enabled = tbl.rlsEnabled || rlsEnabledAny.get(tbl.normalizedName) === true;
    const forced = tbl.rlsForced || rlsForcedAny.get(tbl.normalizedName) === true;

    if (!enabled) {
      findings.push({
        code: 'MISSING_ENABLE_RLS',
        table: tbl.normalizedName,
        message: `Tenant-scoped table "${tbl.normalizedName}" has tenant_id column without ENABLE ROW LEVEL SECURITY`,
        severity: 'CRITICAL',
      });
    }
    if (!forced) {
      findings.push({
        code: 'MISSING_FORCE_RLS',
        table: tbl.normalizedName,
        message: `Tenant-scoped table "${tbl.normalizedName}" has tenant_id column without FORCE ROW LEVEL SECURITY`,
        severity: 'CRITICAL',
      });
    }

    const tablePols = policiesByTable.get(tbl.normalizedName) ?? tbl.policies;
    const hasAppTenantPolicy = [...tablePols.values()].some(Boolean);
    if (tablePols.size === 0) {
      findings.push({
        code: 'MISSING_TENANT_POLICY',
        table: tbl.normalizedName,
        message: `Tenant-scoped table "${tbl.normalizedName}" has no CREATE POLICY referencing app.tenant_id`,
        severity: 'CRITICAL',
      });
    } else if (!hasAppTenantPolicy) {
      findings.push({
        code: 'POLICY_MISSING_APP_TENANT_ID',
        table: tbl.normalizedName,
        message: `Tenant-scoped table "${tbl.normalizedName}" has policies, but none reference app.tenant_id`,
        severity: 'CRITICAL',
      });
    }
  }

  return {
    fileName,
    ok: findings.length === 0,
    tablesChecked: tables.size,
    tenantTablesChecked,
    findings,
  };
}
