/**
 * AtithiOps V4 — Database Migration Order, Idempotency & Rollback Safety Guard
 *
 * Pure, zero-dependency verifier (`tsc --noEmit` & Node-ready) enforcing:
 *   1. Sequential migration numbering (`NNN[a-z]{1,2}_slug.sql`), zero duplicates,
 *      strictly ascending order, and zero unexpected gaps.
 *   2. Double-apply idempotency markers (`IF NOT EXISTS` for tables/indexes/schemas,
 *      `CREATE OR REPLACE FUNCTION`, guarded policies & triggers, zero `DROP ... CASCADE`).
 *   3. `FORCE ROW LEVEL SECURITY` parity on every table / dynamic loop with
 *      `ENABLE ROW LEVEL SECURITY`.
 *   4. `db/rollback.sql` reverse-order safety: zero `CASCADE`, triggers dropped before
 *      tables, tables dropped before functions/schemas, reverse parent/child table order,
 *      and balanced `BEGIN`/`COMMIT` transaction boundaries.
 */

export interface MigrationFileInput {
  readonly filename: string;
  readonly sql: string;
}

export type MigrationGuardIssueCode =
  | 'INVALID_FILENAME'
  | 'DUPLICATE_MIGRATION_NUMBER'
  | 'MIGRATION_NUMBER_GAP'
  | 'OUT_OF_ORDER_SEQUENCE'
  | 'NON_IDEMPOTENT_DDL'
  | 'UNSAFE_FORWARD_CASCADE'
  | 'MISSING_FORCE_RLS'
  | 'UNSAFE_ROLLBACK_CASCADE'
  | 'ROLLBACK_ORDER_VIOLATION'
  | 'UNBALANCED_TRANSACTION';

export interface MigrationGuardIssue {
  readonly code: MigrationGuardIssueCode;
  readonly file: string;
  readonly message: string;
}

export interface ParsedMigrationName {
  readonly filename: string;
  readonly num: number;
  readonly suffix: string;
  readonly slug: string;
}

export interface MigrationGuardOptions {
  /** Known historical migration numbers skipped before an intentional sub-slice (e.g. [32]). */
  readonly allowGaps?: readonly number[];
  /** Enforce contiguous numbering starting at 1 unless in allowGaps. Defaults to true. */
  readonly requireStartAtOne?: boolean;
  /** Table pairs `[childTable, parentTable]` where `childTable` MUST be dropped before `parentTable`. */
  readonly rollbackChildBeforeParent?: ReadonlyArray<readonly [string, string]>;
}

export interface MigrationGuardReport {
  readonly ok: boolean;
  readonly issues: readonly MigrationGuardIssue[];
  readonly parsedMigrations: readonly ParsedMigrationName[];
  readonly stats: {
    readonly migrationCount: number;
    readonly forceRlsStatements: number;
    readonly enableRlsStatements: number;
    readonly rollbackDropTriggers: number;
    readonly rollbackDropTables: number;
    readonly rollbackDropFunctions: number;
    readonly rollbackDropSchemas: number;
  };
}

const MIGRATION_FILENAME_RE = /^(\d{3})([a-z]{0,2})_([a-z0-9_]+)\.sql$/;

/**
 * Strips SQL line comments (`-- ...`) and block comments (`/* ... *\/`) while
 * preserving string literals to prevent comment text from skewing DDL inspection.
 */
export function stripSqlComments(sql: string): string {
  let out = '';
  let i = 0;
  const len = sql.length;
  while (i < len) {
    const ch = sql[i];
    const next = i + 1 < len ? sql[i + 1] : '';

    // Single-quoted SQL literal
    if (ch === "'") {
      out += ch;
      i += 1;
      while (i < len) {
        out += sql[i];
        if (sql[i] === "'") {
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

    // Line comment
    if (ch === '-' && next === '-') {
      i += 2;
      while (i < len && sql[i] !== '\n') {
        i += 1;
      }
      out += ' ';
      continue;
    }

    // Block comment
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < len && !(sql[i] === '*' && i + 1 < len && sql[i + 1] === '/')) {
        i += 1;
      }
      i += 2;
      out += ' ';
      continue;
    }

    out += ch;
    i += 1;
  }
  return out;
}

export function parseMigrationFilename(filename: string): ParsedMigrationName | null {
  const match = MIGRATION_FILENAME_RE.exec(filename.trim());
  if (!match) return null;
  const num = Number.parseInt(match[1], 10);
  if (!Number.isSafeInteger(num) || num < 1) return null;
  return {
    filename: filename.trim(),
    num,
    suffix: match[2] ?? '',
    slug: match[3],
  };
}

function compareParsedMigrations(a: ParsedMigrationName, b: ParsedMigrationName): number {
  if (a.num !== b.num) return a.num - b.num;
  if (a.suffix === b.suffix) return a.filename.localeCompare(b.filename);
  if (a.suffix === '') return -1;
  if (b.suffix === '') return 1;
  return a.suffix.localeCompare(b.suffix);
}

/**
 * Validates sequential migration filenames, uniqueness, sorting, and gap invariants.
 */
export function validateMigrationSequence(
  filenames: readonly string[],
  options: Pick<MigrationGuardOptions, 'allowGaps' | 'requireStartAtOne'> = {}
): { readonly issues: MigrationGuardIssue[]; readonly parsed: ParsedMigrationName[] } {
  const issues: MigrationGuardIssue[] = [];
  const parsed: ParsedMigrationName[] = [];
  const allowGaps = new Set(options.allowGaps ?? []);
  const requireStartAtOne = options.requireStartAtOne !== false;

  for (const name of filenames) {
    const p = parseMigrationFilename(name);
    if (!p) {
      issues.push({
        code: 'INVALID_FILENAME',
        file: name,
        message: `Migration filename "${name}" does not match NNN[a-z]?_slug.sql`,
      });
      continue;
    }
    parsed.push(p);
  }

  // Verify input order matches canonical ascending migration order
  for (let i = 1; i < parsed.length; i += 1) {
    if (compareParsedMigrations(parsed[i - 1], parsed[i]) > 0) {
      issues.push({
        code: 'OUT_OF_ORDER_SEQUENCE',
        file: parsed[i].filename,
        message: `Migration "${parsed[i].filename}" appears out of order after "${parsed[i - 1].filename}"`,
      });
    }
  }

  const sorted = [...parsed].sort(compareParsedMigrations);
  const seenKeys = new Set<string>();
  const distinctNums: number[] = [];

  for (const item of sorted) {
    const key = `${item.num}:${item.suffix}`;
    if (seenKeys.has(key)) {
      issues.push({
        code: 'DUPLICATE_MIGRATION_NUMBER',
        file: item.filename,
        message: `Duplicate migration slot ${String(item.num).padStart(3, '0')}${item.suffix}`,
      });
    } else {
      seenKeys.add(key);
    }
    if (distinctNums.length === 0 || distinctNums[distinctNums.length - 1] !== item.num) {
      distinctNums.push(item.num);
    }
  }

  if (requireStartAtOne && distinctNums.length > 0 && distinctNums[0] !== 1) {
    issues.push({
      code: 'MIGRATION_NUMBER_GAP',
      file: sorted[0].filename,
      message: `Migration sequence must start at 001, found ${String(distinctNums[0]).padStart(3, '0')}`,
    });
  }

  for (let i = 1; i < distinctNums.length; i += 1) {
    const prev = distinctNums[i - 1];
    const curr = distinctNums[i];
    for (let missing = prev + 1; missing < curr; missing += 1) {
      if (!allowGaps.has(missing)) {
        const ownerFile = sorted.find((s) => s.num === curr)?.filename ?? sorted[0].filename;
        issues.push({
          code: 'MIGRATION_NUMBER_GAP',
          file: ownerFile,
          message: `Missing migration number ${String(missing).padStart(3, '0')} between ${String(prev).padStart(3, '0')} and ${String(curr).padStart(3, '0')}`,
        });
      }
    }
  }

  return { issues, parsed: sorted };
}

/**
 * Validates double-apply idempotency markers and RLS FORCE coverage on a single migration file.
 */
export function checkMigrationSqlSafety(migration: MigrationFileInput): {
  readonly issues: MigrationGuardIssue[];
  readonly enableRlsCount: number;
  readonly forceRlsCount: number;
} {
  const issues: MigrationGuardIssue[] = [];
  const cleanSql = stripSqlComments(migration.sql);

  // 1. Idempotent DDL checks
  const bareTables = [...cleanSql.matchAll(/\bCREATE\s+TABLE\s+(?!IF\s+NOT\s+EXISTS\b)([^\s(;]+)/gi)];
  for (const m of bareTables) {
    issues.push({
      code: 'NON_IDEMPOTENT_DDL',
      file: migration.filename,
      message: `CREATE TABLE ${m[1]} is missing IF NOT EXISTS`,
    });
  }

  const bareSchemas = [...cleanSql.matchAll(/\bCREATE\s+SCHEMA\s+(?!IF\s+NOT\s+EXISTS\b)([^\s;]+)/gi)];
  for (const m of bareSchemas) {
    issues.push({
      code: 'NON_IDEMPOTENT_DDL',
      file: migration.filename,
      message: `CREATE SCHEMA ${m[1]} is missing IF NOT EXISTS`,
    });
  }

  const bareIndexes = [
    ...cleanSql.matchAll(/\bCREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:CONCURRENTLY\s+)?(?!IF\s+NOT\s+EXISTS\b)([^\s(]+)/gi),
  ];
  for (const m of bareIndexes) {
    issues.push({
      code: 'NON_IDEMPOTENT_DDL',
      file: migration.filename,
      message: `CREATE INDEX ${m[1]} is missing IF NOT EXISTS`,
    });
  }

  const bareFunctions = [...cleanSql.matchAll(/\bCREATE\s+FUNCTION\s+([^\s(]+)/gi)];
  for (const m of bareFunctions) {
    issues.push({
      code: 'NON_IDEMPOTENT_DDL',
      file: migration.filename,
      message: `CREATE FUNCTION ${m[1]} must use CREATE OR REPLACE FUNCTION`,
    });
  }

  const createPolicies = [...cleanSql.matchAll(/\bCREATE\s+POLICY\s+([^\s]+)/gi)];
  if (createPolicies.length > 0) {
    const hasPolicyGuard =
      /\bDROP\s+POLICY\s+IF\s+EXISTS\b/i.test(cleanSql) || /\bpg_policies\b/i.test(cleanSql);
    if (!hasPolicyGuard) {
      issues.push({
        code: 'NON_IDEMPOTENT_DDL',
        file: migration.filename,
        message: `CREATE POLICY ${createPolicies[0][1]} lacks DROP POLICY IF EXISTS or pg_policies guard`,
      });
    }
  }

  const createTriggers = [...cleanSql.matchAll(/\bCREATE\s+(?:CONSTRAINT\s+)?TRIGGER\s+([^\s]+)/gi)];
  if (createTriggers.length > 0) {
    const hasTriggerGuard =
      /\bDROP\s+TRIGGER\s+IF\s+EXISTS\b/i.test(cleanSql) || /\bpg_trigger\b/i.test(cleanSql);
    if (!hasTriggerGuard) {
      issues.push({
        code: 'NON_IDEMPOTENT_DDL',
        file: migration.filename,
        message: `CREATE TRIGGER ${createTriggers[0][1]} lacks DROP TRIGGER IF EXISTS or pg_trigger guard`,
      });
    }
  }

  if (/\bDROP\s+(?:TABLE|SCHEMA)\s+(?:IF\s+EXISTS\s+)?[^\s;]+\s+CASCADE\b/i.test(cleanSql)) {
    issues.push({
      code: 'UNSAFE_FORWARD_CASCADE',
      file: migration.filename,
      message: 'Forward migration must not run DROP TABLE/SCHEMA ... CASCADE',
    });
  }

  // 2. ENABLE ROW LEVEL SECURITY -> FORCE ROW LEVEL SECURITY parity
  const enableTargets = [
    ...cleanSql.matchAll(/\bALTER\s+TABLE\s+([^\s;]+)\s+ENABLE\s+ROW\s+LEVEL\s+SECURITY\b/gi),
  ].map((m) => m[1].toLowerCase());
  const forceTargets = [
    ...cleanSql.matchAll(/\bALTER\s+TABLE\s+([^\s;]+)\s+FORCE\s+ROW\s+LEVEL\s+SECURITY\b/gi),
  ].map((m) => m[1].toLowerCase());

  const forceSet = new Set(forceTargets);
  for (const target of enableTargets) {
    if (!forceSet.has(target)) {
      issues.push({
        code: 'MISSING_FORCE_RLS',
        file: migration.filename,
        message: `Table or dynamic target "${target}" enables RLS without FORCE ROW LEVEL SECURITY`,
      });
    }
  }

  return {
    issues,
    enableRlsCount: enableTargets.length,
    forceRlsCount: forceTargets.length,
  };
}

function normalizeSqlIdentifier(raw: string): string {
  const cleaned = raw.trim().replace(/;+$/, '').toLowerCase();
  const parts = cleaned.split('.');
  return parts[parts.length - 1] ?? cleaned;
}

/**
 * Validates `db/rollback.sql` for non-CASCADE safety, balanced transactions,
 * trigger -> table -> function -> schema drop phases, and reverse dependency ordering.
 */
export function validateRollbackSql(
  rollbackSql: string,
  options: Pick<MigrationGuardOptions, 'rollbackChildBeforeParent'> = {},
  filename = 'db/rollback.sql'
): {
  readonly issues: MigrationGuardIssue[];
  readonly counts: {
    readonly dropTriggers: number;
    readonly dropTables: number;
    readonly dropFunctions: number;
    readonly dropSchemas: number;
  };
} {
  const issues: MigrationGuardIssue[] = [];
  const cleanSql = stripSqlComments(rollbackSql);

  if (/\bCASCADE\b/i.test(cleanSql)) {
    issues.push({
      code: 'UNSAFE_ROLLBACK_CASCADE',
      file: filename,
      message: 'Rollback SQL must never use CASCADE (must drop objects explicitly without affecting unrelated schemas)',
    });
  }

  const begins = (cleanSql.match(/\bBEGIN\s*;/gi) ?? []).length;
  const commits = (cleanSql.match(/\bCOMMIT\s*;/gi) ?? []).length;
  if (begins !== commits) {
    issues.push({
      code: 'UNBALANCED_TRANSACTION',
      file: filename,
      message: `Unbalanced transaction statements in ${filename} (BEGIN=${begins}, COMMIT=${commits})`,
    });
  }

  const stmtRe =
    /\bDROP\s+(TRIGGER|TABLE|FUNCTION|SCHEMA)\s+(?:IF\s+EXISTS\s+)?([^\s;(]+)/gi;
  const events: Array<{ kind: 'TRIGGER' | 'TABLE' | 'FUNCTION' | 'SCHEMA'; target: string; pos: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = stmtRe.exec(cleanSql)) !== null) {
    events.push({
      kind: m[1].toUpperCase() as 'TRIGGER' | 'TABLE' | 'FUNCTION' | 'SCHEMA',
      target: normalizeSqlIdentifier(m[2]),
      pos: m.index,
    });
  }

  const phaseRank: Record<'TRIGGER' | 'TABLE' | 'FUNCTION' | 'SCHEMA', number> = {
    TRIGGER: 1,
    TABLE: 2,
    FUNCTION: 3,
    SCHEMA: 4,
  };

  let highestRank = 0;
  let highestKind = '';
  for (const ev of events) {
    const rank = phaseRank[ev.kind];
    if (rank < highestRank) {
      issues.push({
        code: 'ROLLBACK_ORDER_VIOLATION',
        file: filename,
        message: `DROP ${ev.kind} (${ev.target}) appears after DROP ${highestKind}; expected TRIGGER -> TABLE -> FUNCTION -> SCHEMA order`,
      });
    } else if (rank > highestRank) {
      highestRank = rank;
      highestKind = ev.kind;
    }
  }

  // Verify explicit child-before-parent reverse table drop order when both are dropped
  const droppedTableIndex = new Map<string, number>();
  events
    .filter((e) => e.kind === 'TABLE')
    .forEach((e, idx) => {
      droppedTableIndex.set(e.target, idx);
    });

  for (const [child, parent] of options.rollbackChildBeforeParent ?? []) {
    const cIdx = droppedTableIndex.get(child.toLowerCase());
    const pIdx = droppedTableIndex.get(parent.toLowerCase());
    if (cIdx !== undefined && pIdx !== undefined && cIdx > pIdx) {
      issues.push({
        code: 'ROLLBACK_ORDER_VIOLATION',
        file: filename,
        message: `Child table "${child}" is dropped after parent table "${parent}" in ${filename}`,
      });
    }
  }

  return {
    issues,
    counts: {
      dropTriggers: events.filter((e) => e.kind === 'TRIGGER').length,
      dropTables: events.filter((e) => e.kind === 'TABLE').length,
      dropFunctions: events.filter((e) => e.kind === 'FUNCTION').length,
      dropSchemas: events.filter((e) => e.kind === 'SCHEMA').length,
    },
  };
}

/**
 * Full end-to-end verification across migration sequence, idempotency, FORCE RLS, and rollback safety.
 */
export function verifyMigrationSetAndRollback(
  migrations: readonly MigrationFileInput[],
  rollbackSql: string,
  options: MigrationGuardOptions = {}
): MigrationGuardReport {
  const seq = validateMigrationSequence(
    migrations.map((m) => m.filename),
    options
  );
  const issues: MigrationGuardIssue[] = [...seq.issues];

  let enableRlsStatements = 0;
  let forceRlsStatements = 0;

  for (const m of migrations) {
    const res = checkMigrationSqlSafety(m);
    issues.push(...res.issues);
    enableRlsStatements += res.enableRlsCount;
    forceRlsStatements += res.forceRlsCount;
  }

  const rb = validateRollbackSql(rollbackSql, options);
  issues.push(...rb.issues);

  return {
    ok: issues.length === 0,
    issues,
    parsedMigrations: seq.parsed,
    stats: {
      migrationCount: migrations.length,
      forceRlsStatements,
      enableRlsStatements,
      rollbackDropTriggers: rb.counts.dropTriggers,
      rollbackDropTables: rb.counts.dropTables,
      rollbackDropFunctions: rb.counts.dropFunctions,
      rollbackDropSchemas: rb.counts.dropSchemas,
    },
  };
}
