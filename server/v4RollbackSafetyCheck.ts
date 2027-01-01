/**
 * AtithiOps V4 — Static SQL Rollback & Down-Migration Safety Analyzer
 *
 * Pure zero-dependency static SQL analyzer verifying:
 *   1. Transaction boundaries: explicit `BEGIN;` ... `COMMIT;` wrapping all DDL.
 *   2. Guarded drops: every `DROP {TABLE|TRIGGER|FUNCTION|SCHEMA|VIEW|INDEX|POLICY|TYPE|SEQUENCE}`
 *      MUST specify `IF EXISTS` (rejects unguarded `DROP TABLE foo;`).
 *   3. No unsafe `CASCADE` wipes by default (protects unrelated schemas).
 *   4. Strict teardown dependency ordering:
 *        - `DROP TRIGGER` before `DROP TABLE`
 *        - `DROP TABLE` before `DROP FUNCTION`
 *        - `DROP FUNCTION` / `DROP TABLE` before `DROP SCHEMA`
 *        - Child FK tables dropped before referenced parent tables (when schema migrations supplied)
 *   5. Orphan detection against up-migrations (`CREATE TRIGGER`, `CREATE FUNCTION`, `CREATE TABLE`):
 *        - Flags triggers or functions belonging to rolled-back schemas that remain orphaned
 *        - Reports uncovered schemas & cross-schema foreign keys referencing rolled-back schemas
 */

import fs from 'node:fs';
import path from 'node:path';

export type RollbackViolationSeverity = 'ERROR' | 'WARNING';

export type RollbackViolationCode =
  | 'EMPTY_ROLLBACK_SQL'
  | 'MISSING_BEGIN'
  | 'MISSING_COMMIT'
  | 'DDL_OUTSIDE_TRANSACTION'
  | 'MISSING_IF_EXISTS'
  | 'UNSAFE_CASCADE'
  | 'DROP_ORDER_TRIGGER_AFTER_TABLE'
  | 'DROP_ORDER_FUNCTION_BEFORE_TRIGGER'
  | 'DROP_ORDER_FUNCTION_BEFORE_TABLE'
  | 'DROP_ORDER_SCHEMA_BEFORE_OBJECT'
  | 'DROP_ORDER_PARENT_BEFORE_CHILD_FK'
  | 'ORPHANED_TRIGGER'
  | 'ORPHANED_FUNCTION'
  | 'CROSS_SCHEMA_FK_BLOCKER'
  | 'UNCOVERED_MIGRATION_SCHEMA';

export interface RollbackViolation {
  readonly severity: RollbackViolationSeverity;
  readonly code: RollbackViolationCode;
  readonly statementIndex: number | null;
  readonly objectName: string | null;
  readonly message: string;
}

export interface UpMigrationCatalog {
  readonly tables: readonly { readonly name: string; readonly schema: string; readonly file: string }[];
  readonly foreignKeys: readonly {
    readonly childTable: string;
    readonly parentTable: string;
    readonly constraintName: string | null;
    readonly file: string;
  }[];
  readonly triggers: readonly {
    readonly name: string;
    readonly schema: string;
    readonly table: string;
    readonly functionName: string | null;
    readonly file: string;
  }[];
  readonly functions: readonly { readonly name: string; readonly schema: string; readonly file: string }[];
}

export interface AnalyzeRollbackOptions {
  /** Allow `DROP ... CASCADE` statements (default: `false`). */
  readonly allowCascade?: boolean;
  /** Optional up-migration catalog (e.g. from `db/migrations/*.sql`) for FK order & orphan detection. */
  readonly upCatalog?: UpMigrationCatalog;
  /** Treat uncovered extra schemas (like `atithi_product_v1`) as warnings rather than errors (default: `true`). */
  readonly warnUncoveredSchemasOnly?: boolean;
}

export interface RollbackAnalysisReport {
  readonly safe: boolean;
  readonly hasBegin: boolean;
  readonly hasCommit: boolean;
  readonly statementCount: number;
  readonly droppedTriggers: readonly string[];
  readonly droppedTables: readonly string[];
  readonly droppedFunctions: readonly string[];
  readonly droppedSchemas: readonly string[];
  readonly rolledBackSchemas: readonly string[];
  readonly orphanedTriggersInScope: readonly string[];
  readonly orphanedFunctionsInScope: readonly string[];
  readonly crossSchemaFkBlockers: readonly string[];
  readonly uncoveredSchemas: readonly string[];
  readonly errors: readonly RollbackViolation[];
  readonly warnings: readonly RollbackViolation[];
}

type DropKind =
  | 'TRIGGER'
  | 'VIEW'
  | 'TABLE'
  | 'INDEX'
  | 'POLICY'
  | 'FUNCTION'
  | 'TYPE'
  | 'SEQUENCE'
  | 'SCHEMA';

interface ParsedDropStatement {
  readonly index: number;
  readonly kind: DropKind;
  readonly hasIfExists: boolean;
  readonly hasCascade: boolean;
  readonly targets: readonly string[];
  readonly onTable: string | null;
  readonly raw: string;
}

const DROP_PHASE_RANK: Record<DropKind, number> = {
  POLICY: 1,
  TRIGGER: 1,
  VIEW: 2,
  INDEX: 2,
  TABLE: 3,
  FUNCTION: 4,
  TYPE: 4,
  SEQUENCE: 4,
  SCHEMA: 5,
};

/**
 * Strips SQL `--` line comments and `/* ... *\/` block comments cleanly,
 * preserving single-quoted string literals and `$$...$$` / `$tag$...$tag$` dollar-quoted bodies.
 */
export function stripSqlCommentsAndLiteralsForDdl(
  sql: string,
  options: { stripDollarBody?: boolean } = {}
): string {
  let out = '';
  let i = 0;
  let inLineComment = false;
  let inBlockComment = false;
  let inSingleQuote = false;
  let dollarTag: string | null = null;

  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (inLineComment) {
      if (ch === '\n') {
        inLineComment = false;
        out += '\n';
      }
      i += 1;
      continue;
    }

    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i += 2;
      } else {
        if (ch === '\n') out += '\n';
        i += 1;
      }
      continue;
    }

    if (dollarTag !== null) {
      if (sql.startsWith(dollarTag, i)) {
        const endLen = dollarTag.length;
        out += options.stripDollarBody ? ' ' : dollarTag;
        dollarTag = null;
        i += endLen;
        continue;
      }
      if (!options.stripDollarBody) {
        out += ch;
      } else if (ch === '\n') {
        out += '\n';
      }
      i += 1;
      continue;
    }

    if (inSingleQuote) {
      if (!options.stripDollarBody) out += ch;
      if (ch === "'" && next === "'") {
        if (!options.stripDollarBody) out += next;
        i += 2;
        continue;
      }
      if (ch === "'") {
        inSingleQuote = false;
        if (options.stripDollarBody) out += "''";
      }
      i += 1;
      continue;
    }

    if (ch === '-' && next === '-') {
      inLineComment = true;
      i += 2;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i += 2;
      continue;
    }
    if (ch === "'") {
      inSingleQuote = true;
      if (!options.stripDollarBody) out += ch;
      i += 1;
      continue;
    }
    if (ch === '$') {
      const m = /^\$[A-Za-z0-9_]*\$/.exec(sql.slice(i));
      if (m) {
        dollarTag = m[0];
        out += options.stripDollarBody ? ' ' : dollarTag;
        i += dollarTag.length;
        continue;
      }
    }

    out += ch;
    i += 1;
  }

  return out;
}

function normalizeSqlIdent(raw: string): string {
  return raw
    .trim()
    .replace(/"/g, '')
    .replace(/\s*\.\s*/g, '.')
    .toLowerCase();
}

function schemaOfIdent(ident: string, fallbackSchema = 'public'): string {
  const parts = ident.split('.');
  return parts.length > 1 ? parts[0] : fallbackSchema;
}

function unqualifiedOfIdent(ident: string): string {
  const parts = ident.split('.');
  return parts[parts.length - 1];
}

function splitTopLevelSqlStatements(cleanSql: string): string[] {
  const statements: string[] = [];
  let current = '';
  let depth = 0;

  for (let i = 0; i < cleanSql.length; i += 1) {
    const ch = cleanSql[i];
    if (ch === '(') depth += 1;
    else if (ch === ')' && depth > 0) depth -= 1;

    if (ch === ';' && depth === 0) {
      const trimmed = current.trim();
      if (trimmed.length > 0) {
        statements.push(trimmed);
      }
      current = '';
    } else {
      current += ch;
    }
  }
  const tail = current.trim();
  if (tail.length > 0) {
    statements.push(tail);
  }
  return statements;
}

function parseDropStatement(stmt: string, index: number): ParsedDropStatement | null {
  const dropMatch =
    /^\s*DROP\s+(TRIGGER|VIEW|MATERIALIZED\s+VIEW|TABLE|INDEX|POLICY|FUNCTION|TYPE|SEQUENCE|SCHEMA)(?:\s+CONCURRENTLY)?\s+([\s\S]+)$/i.exec(
      stmt
    );
  if (!dropMatch) return null;

  const rawKind = dropMatch[1].toUpperCase().includes('VIEW')
    ? 'VIEW'
    : (dropMatch[1].toUpperCase() as DropKind);
  let rest = dropMatch[2].trim();

  let hasIfExists = false;
  if (/^IF\s+EXISTS\b/i.test(rest)) {
    hasIfExists = true;
    rest = rest.replace(/^IF\s+EXISTS\s+/i, '').trim();
  }

  let hasCascade = false;
  if (/\bCASCADE\s*$/i.test(rest)) {
    hasCascade = true;
    rest = rest.replace(/\bCASCADE\s*$/i, '').trim();
  } else if (/\bRESTRICT\s*$/i.test(rest)) {
    rest = rest.replace(/\bRESTRICT\s*$/i, '').trim();
  }

  let onTable: string | null = null;
  if (rawKind === 'TRIGGER' || rawKind === 'POLICY') {
    const onMatch = /^([\s\S]+?)\s+ON\s+((?:"[^"]+"|[A-Za-z0-9_$.]+))\s*$/i.exec(rest);
    if (onMatch) {
      rest = onMatch[1].trim();
      onTable = normalizeSqlIdent(onMatch[2]);
    }
  }

  // Strip function parameter list `(arg1, arg2)` before comma-splitting
  const withoutFnArgs = rawKind === 'FUNCTION' ? rest.replace(/\([^)]*\)/g, '') : rest;
  const targets = withoutFnArgs
    .split(',')
    .map((t) => normalizeSqlIdent(t))
    .filter(Boolean);

  return {
    index,
    kind: rawKind,
    hasIfExists,
    hasCascade,
    targets,
    onTable,
    raw: stmt,
  };
}

/**
 * Builds an up-migration catalog from SQL files (e.g. `db/migrations/*.sql`)
 * for FK ordering and orphaned trigger/function checks.
 */
export function buildUpMigrationCatalogFromSqlFiles(
  files: readonly { readonly file: string; readonly sql: string }[]
): UpMigrationCatalog {
  const tables: { name: string; schema: string; file: string }[] = [];
  const foreignKeys: {
    childTable: string;
    parentTable: string;
    constraintName: string | null;
    file: string;
  }[] = [];
  const triggers: {
    name: string;
    schema: string;
    table: string;
    functionName: string | null;
    file: string;
  }[] = [];
  const functions: { name: string; schema: string; file: string }[] = [];

  const createTableRe =
    /\bCREATE\s+(?:UNLOGGED\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?((?:"[^"]+"|[A-Za-z_][A-Za-z0-9_$]*)(?:\s*\.\s*(?:"[^"]+"|[A-Za-z_][A-Za-z0-9_$]*))?)\s*\(([\s\S]*?)\)\s*;/gi;
  const alterFkRe =
    /\bALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?((?:"[^"]+"|[A-Za-z_][A-Za-z0-9_$]*)(?:\s*\.\s*(?:"[^"]+"|[A-Za-z_][A-Za-z0-9_$]*))?)\s+ADD\s+(?:CONSTRAINT\s+([A-Za-z0-9_"]+)\s+)?FOREIGN\s+KEY\s*\([^)]+\)\s*REFERENCES\s+((?:"[^"]+"|[A-Za-z_][A-Za-z0-9_$]*)(?:\s*\.\s*(?:"[^"]+"|[A-Za-z_][A-Za-z0-9_$]*))?)/gi;
  const inlineRefRe =
    /(?:CONSTRAINT\s+([A-Za-z0-9_"]+)\s+FOREIGN\s+KEY\s*\([^)]+\)\s*)?\bREFERENCES\s+((?:"[^"]+"|[A-Za-z_][A-Za-z0-9_$]*)(?:\s*\.\s*(?:"[^"]+"|[A-Za-z_][A-Za-z0-9_$]*))?)/gi;
  const createTriggerRe =
    /\bCREATE\s+(?:OR\s+REPLACE\s+)?TRIGGER\s+([A-Za-z0-9_"]+)\s+[\s\S]*?\bON\s+((?:"[^"]+"|[A-Za-z_][A-Za-z0-9_$]*)(?:\s*\.\s*(?:"[^"]+"|[A-Za-z_][A-Za-z0-9_$]*))?)\s+[\s\S]*?\bEXECUTE\s+(?:FUNCTION|PROCEDURE)\s+((?:"[^"]+"|[A-Za-z_][A-Za-z0-9_$]*)(?:\s*\.\s*(?:"[^"]+"|[A-Za-z_][A-Za-z0-9_$]*))?)\s*\(/gi;
  const createFuncRe =
    /\bCREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+((?:"[^"]+"|[A-Za-z_][A-Za-z0-9_$]*)(?:\s*\.\s*(?:"[^"]+"|[A-Za-z_][A-Za-z0-9_$]*))?)\s*\(/gi;

  for (const item of files) {
    // Strip comments & single-quoted literals while keeping DO $$ ... END $$; DDL visible,
    // and stripping CREATE FUNCTION ... AS $$ ... $$ bodies to avoid inner pseudo-DDL noise.
    const noComments = stripSqlCommentsAndLiteralsForDdl(item.sql, { stripDollarBody: false });
    const clean = noComments
      .replace(/'(?:''|[^'])*'/g, "''")
      .replace(/\bAS\s+(\$[A-Za-z0-9_]*\$)[\s\S]*?\1/gi, 'AS $$ $$');

    // Track SET [LOCAL] search_path = ... context so unqualified DDL names resolve to the
    // schema the migration actually targets at that statement's position. Search paths are
    // recorded with their offset; resolveSchema uses the most recent one at or before the
    // DDL match index (falling back to 'public' when none is in scope).
    const searchPathEvents: Array<{ offset: number; parts: string[] }> = [];
    const searchPathRe = /\bSET\s+(?:LOCAL\s+)?search_path\s*=\s*([^;]+);/gi;
    let spMatch;
    while ((spMatch = searchPathRe.exec(clean)) !== null) {
      const parts = spMatch[1]
        .split(',')
        .map((s) => s.trim().replace(/["']/g, ''))
        .filter(Boolean);
      searchPathEvents.push({ offset: spMatch.index, parts });
    }
    const resolveSchema = (ident: string, atOffset: number): string => {
      if (ident.includes('.')) return schemaOfIdent(ident);
      let active: string[] | undefined;
      for (const ev of searchPathEvents) {
        if (ev.offset <= atOffset) active = ev.parts;
        else break;
      }
      if (active && active.length > 0 && active[0] !== 'pg_catalog') return active[0];
      return 'public';
    };

    createTableRe.lastIndex = 0;
    let tm;
    while ((tm = createTableRe.exec(clean)) !== null) {
      const tableName = normalizeSqlIdent(tm[1]);
      tables.push({
        name: tableName,
        schema: resolveSchema(tableName, tm.index),
        file: item.file,
      });

      const body = tm[2];
      inlineRefRe.lastIndex = 0;
      let rm;
      while ((rm = inlineRefRe.exec(body)) !== null) {
        const parentTable = normalizeSqlIdent(rm[2]);
        foreignKeys.push({
          childTable: tableName,
          parentTable,
          constraintName: rm[1] ? normalizeSqlIdent(rm[1]) : null,
          file: item.file,
        });
      }
    }

    alterFkRe.lastIndex = 0;
    let afm;
    while ((afm = alterFkRe.exec(clean)) !== null) {
      foreignKeys.push({
        childTable: normalizeSqlIdent(afm[1]),
        parentTable: normalizeSqlIdent(afm[3]),
        constraintName: afm[2] ? normalizeSqlIdent(afm[2]) : null,
        file: item.file,
      });
    }

    createTriggerRe.lastIndex = 0;
    let trm;
    while ((trm = createTriggerRe.exec(clean)) !== null) {
      const tableName = normalizeSqlIdent(trm[2]);
      triggers.push({
        name: normalizeSqlIdent(trm[1]),
        schema: resolveSchema(tableName, trm.index),
        table: tableName,
        functionName: normalizeSqlIdent(trm[3]),
        file: item.file,
      });
    }

    createFuncRe.lastIndex = 0;
    let fm;
    while ((fm = createFuncRe.exec(clean)) !== null) {
      const rawName = normalizeSqlIdent(fm[1]);
      const schema = resolveSchema(rawName, fm.index);
      // Store the schema-qualified name so orphan checks match DROP FUNCTION keys exactly.
      const fnName = rawName.includes('.') ? rawName : `${schema}.${rawName}`;
      functions.push({
        name: fnName,
        schema,
        file: item.file,
      });
    }
  }

  return Object.freeze({
    tables: Object.freeze(tables),
    foreignKeys: Object.freeze(foreignKeys),
    triggers: Object.freeze(triggers),
    functions: Object.freeze(functions),
  });
}

/**
 * Loads `db/migrations/*.sql` from disk and builds an `UpMigrationCatalog`.
 */
export function loadUpCatalogFromRepo(rootDir: string): UpMigrationCatalog {
  const migrationsDir = path.join(rootDir, 'db/migrations');
  if (!fs.existsSync(migrationsDir)) {
    return buildUpMigrationCatalogFromSqlFiles([]);
  }
  const files = fs
    .readdirSync(migrationsDir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.sql'))
    .map((e) => e.name)
    .sort()
    .map((name) => ({
      file: `db/migrations/${name}`,
      sql: fs.readFileSync(path.join(migrationsDir, name), 'utf8'),
    }));
  return buildUpMigrationCatalogFromSqlFiles(files);
}

/**
 * Performs static safety analysis on any `rollback.sql` / down-migration SQL text.
 */
export function analyzeRollbackSql(
  rawSql: string,
  options: AnalyzeRollbackOptions = {}
): RollbackAnalysisReport {
  const allowCascade = options.allowCascade ?? false;
  const warnUncoveredSchemasOnly = options.warnUncoveredSchemasOnly ?? true;

  const clean = stripSqlCommentsAndLiteralsForDdl(rawSql, { stripDollarBody: false });
  const statements = splitTopLevelSqlStatements(clean);

  const violations: RollbackViolation[] = [];

  if (statements.length === 0) {
    violations.push({
      severity: 'ERROR',
      code: 'EMPTY_ROLLBACK_SQL',
      statementIndex: null,
      objectName: null,
      message: 'Rollback SQL contains zero executable statements.',
    });
  }

  let beginIdx = -1;
  let commitIdx = -1;
  let inTx = false;
  let txClosed = false;

  const drops: ParsedDropStatement[] = [];
  const droppedTriggerKeys = new Set<string>();
  const droppedTriggerNames = new Set<string>();
  const droppedTableOrder = new Map<string, number>();
  const droppedFunctionOrder = new Map<string, number>();
  const droppedSchemaOrder = new Map<string, number>();
  const droppedConstraints = new Map<string, number>();

  for (let i = 0; i < statements.length; i += 1) {
    const stmt = statements[i];
    const upper = stmt.trim().toUpperCase();

    if (/^(?:BEGIN(?:\s+TRANSACTION)?|START\s+TRANSACTION)\b/.test(upper)) {
      if (beginIdx === -1) beginIdx = i;
      inTx = true;
      continue;
    }

    if (/^(?:COMMIT(?:\s+TRANSACTION)?|END(?:\s+TRANSACTION)?)\b/.test(upper)) {
      commitIdx = i;
      inTx = false;
      txClosed = true;
      continue;
    }

    const dropConMatch =
      /^\s*ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?((?:"[^"]+"|[A-Za-z0-9_$.]+))\s+DROP\s+CONSTRAINT\s+(?:IF\s+EXISTS\s+)?([A-Za-z0-9_"]+)/i.exec(
        stmt
      );
    if (dropConMatch) {
      const tbl = normalizeSqlIdent(dropConMatch[1]);
      const con = normalizeSqlIdent(dropConMatch[2]);
      droppedConstraints.set(`${tbl}:${con}`, i);
      continue;
    }

    const parsedDrop = parseDropStatement(stmt, i);
    if (parsedDrop) {
      drops.push(parsedDrop);

      if (!inTx || txClosed) {
        violations.push({
          severity: 'ERROR',
          code: 'DDL_OUTSIDE_TRANSACTION',
          statementIndex: i,
          objectName: parsedDrop.targets[0] ?? null,
          message: `Statement #${i + 1} (${parsedDrop.kind}) executes outside BEGIN/COMMIT transaction.`,
        });
      }

      if (!parsedDrop.hasIfExists) {
        violations.push({
          severity: 'ERROR',
          code: 'MISSING_IF_EXISTS',
          statementIndex: i,
          objectName: parsedDrop.targets[0] ?? null,
          message: `Statement #${i + 1}: DROP ${parsedDrop.kind} "${parsedDrop.targets.join(', ')}" is missing IF EXISTS.`,
        });
      }

      if (parsedDrop.hasCascade && !allowCascade) {
        violations.push({
          severity: 'ERROR',
          code: 'UNSAFE_CASCADE',
          statementIndex: i,
          objectName: parsedDrop.targets[0] ?? null,
          message: `Statement #${i + 1}: DROP ${parsedDrop.kind} uses unsafe CASCADE which can wipe unrelated schemas.`,
        });
      }

      if (parsedDrop.kind === 'TRIGGER') {
        for (const trig of parsedDrop.targets) {
          droppedTriggerNames.add(unqualifiedOfIdent(trig));
          if (parsedDrop.onTable) {
            droppedTriggerKeys.add(`${parsedDrop.onTable}:${unqualifiedOfIdent(trig)}`);
          }
        }
        // Dropping trigger AFTER its table was already dropped is out of order
        if (parsedDrop.onTable && droppedTableOrder.has(parsedDrop.onTable)) {
          violations.push({
            severity: 'ERROR',
            code: 'DROP_ORDER_TRIGGER_AFTER_TABLE',
            statementIndex: i,
            objectName: parsedDrop.targets[0] ?? parsedDrop.onTable,
            message: `DROP TRIGGER on "${parsedDrop.onTable}" appears AFTER DROP TABLE "${parsedDrop.onTable}".`,
          });
        }
      }

      if (parsedDrop.kind === 'TABLE') {
        for (const tbl of parsedDrop.targets) {
          if (!droppedTableOrder.has(tbl)) {
            droppedTableOrder.set(tbl, i);
          }
          const schema = schemaOfIdent(tbl);
          if (droppedSchemaOrder.has(schema)) {
            violations.push({
              severity: 'ERROR',
              code: 'DROP_ORDER_SCHEMA_BEFORE_OBJECT',
              statementIndex: i,
              objectName: tbl,
              message: `DROP TABLE "${tbl}" appears AFTER DROP SCHEMA "${schema}".`,
            });
          }
        }
      }

      if (parsedDrop.kind === 'FUNCTION') {
        for (const fn of parsedDrop.targets) {
          if (!droppedFunctionOrder.has(fn)) {
            droppedFunctionOrder.set(fn, i);
          }
          const schema = schemaOfIdent(fn);
          if (droppedSchemaOrder.has(schema)) {
            violations.push({
              severity: 'ERROR',
              code: 'DROP_ORDER_SCHEMA_BEFORE_OBJECT',
              statementIndex: i,
              objectName: fn,
              message: `DROP FUNCTION "${fn}" appears AFTER DROP SCHEMA "${schema}".`,
            });
          }
        }
      }

      if (parsedDrop.kind === 'SCHEMA') {
        for (const sch of parsedDrop.targets) {
          if (!droppedSchemaOrder.has(sch)) {
            droppedSchemaOrder.set(sch, i);
          }
        }
      }
    }
  }

  if (statements.length > 0 && beginIdx === -1) {
    violations.push({
      severity: 'ERROR',
      code: 'MISSING_BEGIN',
      statementIndex: 0,
      objectName: null,
      message: 'Rollback SQL must begin with an explicit BEGIN; transaction.',
    });
  }
  if (statements.length > 0 && (commitIdx === -1 || commitIdx < beginIdx)) {
    violations.push({
      severity: 'ERROR',
      code: 'MISSING_COMMIT',
      statementIndex: statements.length - 1,
      objectName: null,
      message: 'Rollback SQL must terminate cleanly with an explicit COMMIT; statement.',
    });
  }

  // Phase ordering checks across the whole file
  let maxTriggerIdx = -1;
  let maxTableIdx = -1;
  let minTableIdx = Infinity;
  let minFunctionIdx = Infinity;
  let maxFunctionIdx = -1;
  let minSchemaIdx = Infinity;

  for (const d of drops) {
    if (d.kind === 'TRIGGER') maxTriggerIdx = Math.max(maxTriggerIdx, d.index);
    if (d.kind === 'TABLE') {
      maxTableIdx = Math.max(maxTableIdx, d.index);
      minTableIdx = Math.min(minTableIdx, d.index);
    }
    if (d.kind === 'FUNCTION') {
      minFunctionIdx = Math.min(minFunctionIdx, d.index);
      maxFunctionIdx = Math.max(maxFunctionIdx, d.index);
    }
    if (d.kind === 'SCHEMA') minSchemaIdx = Math.min(minSchemaIdx, d.index);
  }

  if (maxTriggerIdx !== -1 && minTableIdx < maxTriggerIdx) {
    const offendingTrigger = drops.find((d) => d.kind === 'TRIGGER' && d.index > minTableIdx);
    if (
      offendingTrigger &&
      !violations.some(
        (v) =>
          v.code === 'DROP_ORDER_TRIGGER_AFTER_TABLE' && v.statementIndex === offendingTrigger.index
      )
    ) {
      violations.push({
        severity: 'ERROR',
        code: 'DROP_ORDER_TRIGGER_AFTER_TABLE',
        statementIndex: offendingTrigger.index,
        objectName: offendingTrigger.targets[0] ?? null,
        message: `DROP TRIGGER "${offendingTrigger.targets.join(', ')}" appears after DROP TABLE statements.`,
      });
    }
  }

  if (maxTriggerIdx !== -1 && minFunctionIdx < maxTriggerIdx) {
    const earlyFn = drops.find((d) => d.kind === 'FUNCTION' && d.index < maxTriggerIdx);
    if (earlyFn) {
      violations.push({
        severity: 'ERROR',
        code: 'DROP_ORDER_FUNCTION_BEFORE_TRIGGER',
        statementIndex: earlyFn.index,
        objectName: earlyFn.targets[0] ?? null,
        message: `DROP FUNCTION "${earlyFn.targets.join(', ')}" runs before all DROP TRIGGER statements complete.`,
      });
    }
  }

  if (maxTableIdx !== -1 && minFunctionIdx < maxTableIdx) {
    const earlyFn = drops.find((d) => d.kind === 'FUNCTION' && d.index < maxTableIdx);
    if (earlyFn) {
      violations.push({
        severity: 'ERROR',
        code: 'DROP_ORDER_FUNCTION_BEFORE_TABLE',
        statementIndex: earlyFn.index,
        objectName: earlyFn.targets[0] ?? null,
        message: `DROP FUNCTION "${earlyFn.targets.join(', ')}" runs before all DROP TABLE statements complete.`,
      });
    }
  }

  if (minSchemaIdx !== Infinity) {
    const maxNonSchemaIdx = Math.max(maxTriggerIdx, maxTableIdx, maxFunctionIdx);
    if (minSchemaIdx < maxNonSchemaIdx) {
      violations.push({
        severity: 'ERROR',
        code: 'DROP_ORDER_SCHEMA_BEFORE_OBJECT',
        statementIndex: minSchemaIdx,
        objectName: drops.find((d) => d.index === minSchemaIdx)?.targets[0] ?? null,
        message: 'DROP SCHEMA appears before object teardowns (triggers/tables/functions) finish.',
      });
    }
  }

  // Cross-check against up-migration catalog when provided
  const rolledBackSchemasSet = new Set<string>([
    ...droppedSchemaOrder.keys(),
    ...[...droppedTableOrder.keys()].map((t) => schemaOfIdent(t)),
  ]);

  const orphanedTriggersInScope: string[] = [];
  const orphanedFunctionsInScope: string[] = [];
  const crossSchemaFkBlockers: string[] = [];
  const uncoveredSchemas: string[] = [];

  if (options.upCatalog) {
    const catalog = options.upCatalog;

    // 1. FK dependency ordering: child table must be dropped BEFORE parent table
    for (const fk of catalog.foreignKeys) {
      if (fk.childTable === fk.parentTable) continue; // self-referencing FK is fine
      const childDropIdx = droppedTableOrder.get(fk.childTable);
      const parentDropIdx = droppedTableOrder.get(fk.parentTable);

      const fkConstraintDroppedIdx = fk.constraintName
        ? droppedConstraints.get(`${fk.childTable}:${fk.constraintName}`)
        : undefined;

      if (
        parentDropIdx !== undefined &&
        childDropIdx === undefined &&
        (fkConstraintDroppedIdx === undefined || fkConstraintDroppedIdx > parentDropIdx)
      ) {
        const msg = `Parent table "${fk.parentTable}" is dropped while referencing child table "${fk.childTable}" (${fk.constraintName ?? 'FK'}) is NOT dropped in rollback.`;
        crossSchemaFkBlockers.push(msg);
        violations.push({
          severity: 'ERROR',
          code: 'CROSS_SCHEMA_FK_BLOCKER',
          statementIndex: parentDropIdx,
          objectName: fk.childTable,
          message: msg,
        });
      } else if (
        parentDropIdx !== undefined &&
        childDropIdx !== undefined &&
        parentDropIdx < childDropIdx
      ) {
        violations.push({
          severity: 'ERROR',
          code: 'DROP_ORDER_PARENT_BEFORE_CHILD_FK',
          statementIndex: parentDropIdx,
          objectName: fk.parentTable,
          message: `Parent table "${fk.parentTable}" is dropped BEFORE child FK table "${fk.childTable}".`,
        });
      }
    }

    // 2. Orphaned triggers in rolled-back tables/schemas
    for (const trig of catalog.triggers) {
      const tableDropped = droppedTableOrder.has(trig.table);
      const schemaRolledBack = rolledBackSchemasSet.has(trig.schema);
      if (tableDropped || schemaRolledBack) {
        const trigDropped =
          droppedTriggerKeys.has(`${trig.table}:${trig.name}`) ||
          droppedTriggerNames.has(trig.name);
        if (!trigDropped) {
          const label = `${trig.name} ON ${trig.table}`;
          orphanedTriggersInScope.push(label);
          violations.push({
            severity: 'ERROR',
            code: 'ORPHANED_TRIGGER',
            statementIndex: droppedTableOrder.get(trig.table) ?? null,
            objectName: label,
            message: `Trigger "${label}" (from ${trig.file}) is not explicitly dropped in rollback.`,
          });
        }
      }
    }

    // 3. Orphaned functions in rolled-back schemas (e.g. atithi_v14)
    for (const fn of catalog.functions) {
      if (rolledBackSchemasSet.has(fn.schema)) {
        const fnDropped = droppedFunctionOrder.has(fn.name);
        if (!fnDropped) {
          orphanedFunctionsInScope.push(fn.name);
          violations.push({
            severity: 'ERROR',
            code: 'ORPHANED_FUNCTION',
            statementIndex: droppedSchemaOrder.get(fn.schema) ?? null,
            objectName: fn.name,
            message: `Function "${fn.name}" (from ${fn.file}) in rolled-back schema "${fn.schema}" is not explicitly dropped in rollback.`,
          });
        }
      }
    }

    // 4. Identify migration schemas left completely uncovered by rollback
    const allMigrationSchemas = new Set<string>(catalog.tables.map((t) => t.schema));
    for (const sch of allMigrationSchemas) {
      if (!rolledBackSchemasSet.has(sch)) {
        uncoveredSchemas.push(sch);
        violations.push({
          severity: warnUncoveredSchemasOnly ? 'WARNING' : 'ERROR',
          code: 'UNCOVERED_MIGRATION_SCHEMA',
          statementIndex: null,
          objectName: sch,
          message: `Migration schema "${sch}" has tables in db/migrations/ with no rollback/DROP coverage in this script.`,
        });
      }
    }
  }

  // Also check in-script consistency: any DROP TABLE without any DROP SCHEMA/FUNCTION/TRIGGER check?
  // Already verified via phase checks & catalog checks cleanly.

  const errors = Object.freeze(violations.filter((v) => v.severity === 'ERROR'));
  const warnings = Object.freeze(violations.filter((v) => v.severity === 'WARNING'));

  return Object.freeze({
    safe: errors.length === 0,
    hasBegin: beginIdx !== -1,
    hasCommit: commitIdx !== -1 && commitIdx > beginIdx,
    statementCount: statements.length,
    droppedTriggers: Object.freeze([...droppedTriggerNames]),
    droppedTables: Object.freeze([...droppedTableOrder.keys()]),
    droppedFunctions: Object.freeze([...droppedFunctionOrder.keys()]),
    droppedSchemas: Object.freeze([...droppedSchemaOrder.keys()]),
    rolledBackSchemas: Object.freeze([...rolledBackSchemasSet].sort()),
    orphanedTriggersInScope: Object.freeze(orphanedTriggersInScope),
    orphanedFunctionsInScope: Object.freeze(orphanedFunctionsInScope),
    crossSchemaFkBlockers: Object.freeze(crossSchemaFkBlockers),
    uncoveredSchemas: Object.freeze(uncoveredSchemas.sort()),
    errors,
    warnings,
  });
}
