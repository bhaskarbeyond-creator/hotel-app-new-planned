/**
 * AtithiOps V4 — Static PostgreSQL 16 SQL Migration Linter (Double-Apply & FORCE RLS Guard)
 *
 * Checks PG16 migrations for zero-downtime & multi-tenant safety:
 *   - State-machine stripping of `--` line comments, slash-star block comments,
 *     and `'...'` / `$$...$$` string literals (immune to comment/string false positives)
 *   - Flags `DESTRUCTIVE_DROP_CASCADE` (P0)
 *   - Flags `NON_IDEMPOTENT_CREATE_TABLE` missing `IF NOT EXISTS` (P1)
 *   - Flags `MISSING_FORCE_RLS` whenever a table defines `tenant_id` (P0)
 *   - Flags `SESSION_SCOPED_SET_APP_GUC` missing `LOCAL` (P0)
 *   - Flags `UNSAFE_SUPERUSER_ROLE_GRANT` (P0)
 *   - Flags `UNCONCURRENT_INDEX_DROP` (P2), `MISSING_BEGIN_COMMIT_OR_LOCK_TIMEOUT` (P2),
 *     and `DOUBLE_SEMICOLON_SYNTAX_WARN` (P2)
 *   - Uses `Map`/`Set`/`Object.hasOwn` ONLY (zero `key in obj` operator usage)
 *   - Deterministic severity/code findings sort & SHA-256 lint report digest
 *
 * Uses Node built-ins only (`node:crypto`). Zero third-party dependencies.
 */

import crypto from 'node:crypto';

export type MigrationRuleSeverity = 'P0' | 'P1' | 'P2';

export type MigrationLintRuleCode =
  | 'INVALID_PROFILE'
  | 'DESTRUCTIVE_DROP_CASCADE'
  | 'MISSING_FORCE_RLS'
  | 'SESSION_SCOPED_SET_APP_GUC'
  | 'UNSAFE_SUPERUSER_ROLE_GRANT'
  | 'NON_IDEMPOTENT_CREATE_TABLE'
  | 'UNCONCURRENT_INDEX_DROP'
  | 'MISSING_BEGIN_COMMIT_OR_LOCK_TIMEOUT'
  | 'DOUBLE_SEMICOLON_SYNTAX_WARN';

export type MigrationProfile = 'standard' | 'concurrent_index' | 'backfill';

export const ALLOWED_MIGRATION_PROFILES: Readonly<Record<string, MigrationProfile>> = Object.freeze(
  Object.assign(Object.create(null) as Record<string, MigrationProfile>, {
    standard: 'standard',
    concurrent_index: 'concurrent_index',
    backfill: 'backfill',
  })
);

const SEVERITY_ORDER = new Map<MigrationRuleSeverity, number>([
  ['P0', 0],
  ['P1', 1],
  ['P2', 2],
]);

export interface MigrationLintFinding {
  readonly code: MigrationLintRuleCode;
  readonly severity: MigrationRuleSeverity;
  readonly lineNumber: number;
  readonly target: string;
  readonly message: string;
}

export interface RlsCoverage {
  readonly enabled: readonly string[];
  readonly forced: readonly string[];
}

export interface MigrationLintInput {
  migrationSql: string;
  profile?: string;
  /** Cross-file ENABLE/FORCE coverage gathered from the whole migration set (see lintPg16MigrationSet). */
  knownRlsCoverage?: RlsCoverage;
}

export interface MigrationLintReport {
  readonly passed: boolean;
  readonly profile: MigrationProfile | 'INVALID';
  readonly highestSeverity: MigrationRuleSeverity | 'NONE';
  readonly findings: readonly MigrationLintFinding[];
  readonly lintReportSha256: string;
}

interface SanitizedStatement {
  readonly text: string;
  readonly lineNumber: number;
}

/**
 * Strips `--` line comments, nested SQL block comments, and replaces `'...'` / `$$...$$`
 * string contents with empty literal markers while preserving line numbers.
 */
export function sanitizeSqlCommentsAndStrings(rawSql: string, keepStrings = false): string {
  const out: string[] = [];
  const len = rawSql.length;
  let i = 0;

  while (i < len) {
    const ch = rawSql[i];
    const next = i + 1 < len ? rawSql[i + 1] : '';

    // Line comment `-- ...`
    if (ch === '-' && next === '-') {
      i += 2;
      while (i < len && rawSql[i] !== '\n') {
        i += 1;
      }
      out.push(' ');
      continue;
    }

    // Block comment `/* ... */` (supports PG16 nested block comments)
    if (ch === '/' && next === '*') {
      let depth = 1;
      i += 2;
      while (i < len && depth > 0) {
        if (rawSql[i] === '/' && i + 1 < len && rawSql[i + 1] === '*') {
          depth += 1;
          i += 2;
        } else if (rawSql[i] === '*' && i + 1 < len && rawSql[i + 1] === '/') {
          depth -= 1;
          i += 2;
        } else {
          if (rawSql[i] === '\n') out.push('\n');
          i += 1;
        }
      }
      out.push(' ');
      continue;
    }

    // Single-quoted string literal `'...'` (with escaped `''`)
    if (ch === "'") {
      // PG E'...' escape strings: a backslash escapes the next character, so \' does not end the literal.
      const isEscapeString =
        i > 0 && (rawSql[i - 1] === 'E' || rawSql[i - 1] === 'e') && (i < 2 || !/[A-Za-z0-9_$]/.test(rawSql[i - 2]));
      const start = i;
      let lineBreaks = '';
      i += 1;
      while (i < len) {
        if (isEscapeString && rawSql[i] === '\\' && i + 1 < len) {
          if (rawSql[i + 1] === '\n') lineBreaks += '\n';
          i += 2;
          continue;
        }
        if (rawSql[i] === "'") {
          if (i + 1 < len && rawSql[i + 1] === "'") {
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        if (rawSql[i] === '\n') lineBreaks += '\n';
        i += 1;
      }
      out.push(keepStrings ? rawSql.slice(start, i) : "''" + lineBreaks);
      continue;
    }

    // Dollar-quoted literal `$$...$$` or `$tag$...$tag$`
    if (ch === '$') {
      const tagMatch = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(rawSql.slice(i));
      if (tagMatch) {
        const tag = tagMatch[0];
        const endIdx = rawSql.indexOf(tag, i + tag.length);
        if (endIdx !== -1) {
          const body = rawSql.slice(i + tag.length, endIdx);
          if (keepStrings) {
            out.push(rawSql.slice(i, endIdx + tag.length));
          } else {
            for (const bch of body) {
              if (bch === '\n') out.push('\n');
            }
            out.push("''");
          }
          i = endIdx + tag.length;
          continue;
        }
      }
    }

    out.push(ch);
    i += 1;
  }

  return out.join('');
}

function splitSanitizedStatements(sanitizedSql: string): {
  statements: SanitizedStatement[];
  doubleSemicolonLines: number[];
} {
  const statements: SanitizedStatement[] = [];
  const doubleSemicolonLines: number[] = [];

  let currentChars: string[] = [];
  let stmtStartLine = 1;
  let currentLine = 1;
  let lastNonWsWasSemi = false;

  for (let i = 0; i < sanitizedSql.length; i++) {
    const ch = sanitizedSql[i];
    if (ch === ';') {
      if (lastNonWsWasSemi) {
        doubleSemicolonLines.push(currentLine);
      } else {
        const text = currentChars.join('').trim();
        if (text.length > 0) {
          statements.push({ text, lineNumber: stmtStartLine });
        }
      }
      currentChars = [];
      stmtStartLine = currentLine;
      lastNonWsWasSemi = true;
    } else {
      if (currentChars.length === 0 && !/\s/.test(ch)) {
        stmtStartLine = currentLine;
      }
      if (!/\s/.test(ch)) {
        lastNonWsWasSemi = false;
      }
      currentChars.push(ch);
    }

    if (ch === '\n') {
      currentLine += 1;
    }
  }

  const trailing = currentChars.join('').trim();
  if (trailing.length > 0) {
    statements.push({ text: trailing, lineNumber: stmtStartLine });
  }

  return { statements, doubleSemicolonLines };
}

const RLS_TABLE_IDENT = '((?:[A-Za-z_][A-Za-z0-9_$]*\\.)?[A-Za-z_][A-Za-z0-9_$]*)';

function extractQuotedNames(list: string): string[] {
  return [...list.matchAll(/\x27([^\x27]*)\x27/g)].map((m) => normalizeTableIdentifier(m[1]));
}

/**
 * Credit rule for MISSING_FORCE_RLS. A schema-qualified table is credited only by the exact
 * qualified name, or by an unqualified credit (loop without a literal schema). An unqualified
 * table matches any credit with the same bare name. Same-named tables in another schema are not credited.
 */
function rlsCoverageCovers(credited: readonly string[], tableName: string): boolean {
  if (credited.includes(tableName)) return true;
  const bare = tableName.slice(tableName.lastIndexOf('.') + 1);
  if (tableName.includes('.')) return credited.includes(bare);
  return credited.some((c) => c === bare || c.endsWith(`.${bare}`));
}

/**
 * Collects ENABLE/FORCE ROW LEVEL SECURITY coverage from one migration file:
 *  - literal `ALTER TABLE <t> ENABLE|FORCE ROW LEVEL SECURITY` statements;
 *  - `FOREACH v IN ARRAY ARRAY['a','b'] LOOP ... format('ALTER TABLE s.%I ENABLE ...', v) ... END LOOP`
 *    where the listed names are credited only when the loop body itself carries ENABLE / FORCE;
 *  - the same loop over an array variable declared in the file (`v_tables text[] := ARRAY[...]`).
 * Dynamic schemas (`%I.%I`) are not credited, so they stay visible to MISSING_FORCE_RLS.
 */
export function collectRlsCoverage(migrationSql: string): RlsCoverage {
  const enabled = new Set<string>();
  const forced = new Set<string>();
  const code = sanitizeSqlCommentsAndStrings(migrationSql);
  const literalRe = new RegExp(
    `\\bALTER\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?(?:ONLY\\s+)?${RLS_TABLE_IDENT}\\s+(ENABLE|FORCE)\\s+ROW\\s+LEVEL\\s+SECURITY\\b`,
    'gi'
  );
  for (const m of code.matchAll(literalRe)) {
    (m[2].toUpperCase() === 'ENABLE' ? enabled : forced).add(normalizeTableIdentifier(m[1]));
  }

  const text = sanitizeSqlCommentsAndStrings(migrationSql, true);
  const arrays = new Map<string, string[]>();
  const declRe = /\b([A-Za-z_][A-Za-z0-9_]*)\s+(?:text|varchar|name)\s*\[\]\s*:=\s*ARRAY\s*\[([^\]]*)\]/gi;
  for (const m of text.matchAll(declRe)) {
    arrays.set(m[1].toLowerCase(), extractQuotedNames(m[2]));
  }
  const loopRe =
    /\bFOREACH\s+[A-Za-z_][A-Za-z0-9_]*\s+IN\s+ARRAY\s+(?:ARRAY\s*\[([^\]]*)\]|([A-Za-z_][A-Za-z0-9_]*))\s+LOOP([\s\S]*?)\bEND\s+LOOP\b/gi;
  const bodyRe = /\bALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?(?:([A-Za-z_][A-Za-z0-9_$]*)\.)?%I\s+(ENABLE|FORCE)\s+ROW\s+LEVEL\s+SECURITY\b/gi;
  for (const loop of text.matchAll(loopRe)) {
    const names = loop[1] !== undefined ? extractQuotedNames(loop[1]) : arrays.get(loop[2].toLowerCase()) ?? [];
    for (const body of loop[3].matchAll(bodyRe)) {
      const schema = body[1] ? normalizeTableIdentifier(body[1]) : '';
      const target = body[2].toUpperCase() === 'ENABLE' ? enabled : forced;
      for (const name of names) {
        target.add(schema ? `${schema}.${name}` : name);
      }
    }
  }
  return { enabled: [...enabled].sort(), forced: [...forced].sort() };
}

/**
 * Set-level lint: builds cross-file RLS coverage over the whole migration set, then lints each file
 * with that coverage. Per-file rules are otherwise unchanged.
 */
export function lintPg16MigrationSet(
  files: readonly { readonly name: string; readonly sql: string }[],
  profile?: string
): ReadonlyArray<{ readonly name: string; readonly report: MigrationLintReport }> {
  const enabled = new Set<string>();
  const forced = new Set<string>();
  for (const file of files) {
    const c = collectRlsCoverage(file.sql);
    c.enabled.forEach((t) => enabled.add(t));
    c.forced.forEach((t) => forced.add(t));
  }
  const knownRlsCoverage: RlsCoverage = { enabled: [...enabled].sort(), forced: [...forced].sort() };
  return files.map((file) => ({
    name: file.name,
    report: lintPg16SqlMigration({ migrationSql: file.sql, profile, knownRlsCoverage }),
  }));
}

function normalizeTableIdentifier(rawName: string): string {
  return rawName
    .trim()
    .replace(/"/g, '')
    .toLowerCase();
}

function buildLintReportDigest(params: {
  passed: boolean;
  profile: string;
  highestSeverity: string;
  findings: readonly MigrationLintFinding[];
}): string {
  const canonical = [
    params.passed ? 'PASS' : 'FAIL',
    params.profile,
    params.highestSeverity,
    params.findings.map((f) => `${f.severity}:${f.code}:${f.target}:${f.lineNumber}`).join(','),
  ].join('|');
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}

/**
 * Runs deterministic static PG16 double-apply & RLS safety lint checks against migration SQL.
 */
export function lintPg16SqlMigration(input: MigrationLintInput): MigrationLintReport {
  const rawProfile = input.profile ?? 'standard';
  if (typeof rawProfile !== 'string' || !Object.hasOwn(ALLOWED_MIGRATION_PROFILES, rawProfile)) {
    const invalidFinding: MigrationLintFinding = Object.freeze({
      code: 'INVALID_PROFILE',
      severity: 'P0',
      lineNumber: 1,
      target: String(rawProfile),
      message: `Unsupported migration profile "${String(rawProfile)}"`,
    });
    return Object.freeze({
      passed: false,
      profile: 'INVALID',
      highestSeverity: 'P0',
      findings: Object.freeze([invalidFinding]),
      lintReportSha256: buildLintReportDigest({
        passed: false,
        profile: 'INVALID',
        highestSeverity: 'P0',
        findings: [invalidFinding],
      }),
    });
  }

  const profile = ALLOWED_MIGRATION_PROFILES[rawProfile];
  const rawSql = typeof input.migrationSql === 'string' ? input.migrationSql : '';
  const sanitized = sanitizeSqlCommentsAndStrings(rawSql);
  const { statements, doubleSemicolonLines } = splitSanitizedStatements(sanitized);

  const findings: MigrationLintFinding[] = [];
  const pushFinding = (
    code: MigrationLintRuleCode,
    severity: MigrationRuleSeverity,
    lineNumber: number,
    target: string,
    message: string
  ) => {
    findings.push(Object.freeze({ code, severity, lineNumber, target, message }));
  };

  for (const lineNum of doubleSemicolonLines) {
    pushFinding(
      'DOUBLE_SEMICOLON_SYNTAX_WARN',
      'P2',
      lineNum,
      'syntax',
      'Duplicate semicolon (;;) detected in SQL migration'
    );
  }

  const tenantTablesCreated = new Map<string, number>();
  const rlsEnabledTables = new Set<string>();
  const rlsForcedTables = new Set<string>();

  let hasBegin = false;
  let hasCommit = false;
  let hasLockTimeout = false;
  let hasDdlStatement = false;
  let hasConcurrentOp = false;

  for (const stmt of statements) {
    const sql = stmt.text;

    if (/^BEGIN(?:\s+TRANSACTION)?$/i.test(sql) || /^START\s+TRANSACTION$/i.test(sql)) {
      hasBegin = true;
    }
    if (/^COMMIT(?:\s+TRANSACTION)?$/i.test(sql) || /^END(?:\s+TRANSACTION)?$/i.test(sql)) {
      hasCommit = true;
    }
    if (/\bSET\s+(?:LOCAL\s+)?lock_timeout\b/i.test(sql)) {
      hasLockTimeout = true;
    }
    if (/\bCONCURRENTLY\b/i.test(sql)) {
      hasConcurrentOp = true;
    }

    // 1. Destructive DROP ... CASCADE
    const dropCascadeRe =
      /\bDROP\s+(TABLE|SCHEMA|VIEW|MATERIALIZED\s+VIEW|FUNCTION|TYPE|SEQUENCE)\b[\s\S]*\bCASCADE\b/i;
    const dropMatch = dropCascadeRe.exec(sql);
    if (dropMatch) {
      pushFinding(
        'DESTRUCTIVE_DROP_CASCADE',
        'P0',
        stmt.lineNumber,
        dropMatch[1].toUpperCase(),
        `Destructive DROP ${dropMatch[1].toUpperCase()} ... CASCADE is forbidden in online PG16 migrations`
      );
    }

    // 2. CREATE TABLE idempotency + tenant_id RLS tracking
    const createTableMatch =
      /\bCREATE\s+(?:(?:GLOBAL|LOCAL)\s+)?(?:TEMP(?:ORARY)?\s+)?TABLE\s+(?:(IF\s+NOT\s+EXISTS)\s+)?((?:"?[A-Za-z_][A-Za-z0-9_$]*"?\.)?"?[A-Za-z_][A-Za-z0-9_$]*"?)/i.exec(
        sql
      );
    if (createTableMatch) {
      hasDdlStatement = true;
      const hasIfNotExists = Boolean(createTableMatch[1]);
      const tableName = normalizeTableIdentifier(createTableMatch[2]);

      if (!hasIfNotExists) {
        pushFinding(
          'NON_IDEMPOTENT_CREATE_TABLE',
          'P1',
          stmt.lineNumber,
          tableName,
          `CREATE TABLE "${tableName}" missing IF NOT EXISTS double-apply guard`
        );
      }

      if (/\btenant_id\b/i.test(sql)) {
        tenantTablesCreated.set(tableName, stmt.lineNumber);
      }
    }

    // Track ALTER TABLE ... ENABLE/FORCE ROW LEVEL SECURITY
    const alterRlsMatch =
      /\bALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?((?:"?[A-Za-z_][A-Za-z0-9_$]*"?\.)?"?[A-Za-z_][A-Za-z0-9_$]*"?)\s+[\s\S]*$/i.exec(
        sql
      );
    if (alterRlsMatch) {
      hasDdlStatement = true;
      const tableName = normalizeTableIdentifier(alterRlsMatch[1]);
      if (/\bENABLE\s+ROW\s+LEVEL\s+SECURITY\b/i.test(sql)) {
        rlsEnabledTables.add(tableName);
      }
      if (/\bFORCE\s+ROW\s+LEVEL\s+SECURITY\b/i.test(sql)) {
        rlsForcedTables.add(tableName);
      }
    }

    // 3. Session-scoped SET app.* without LOCAL
    const setAppMatch = /\bSET\s+(?:(LOCAL|SESSION)\s+)?(app\.[A-Za-z0-9_]+)(?:\s*=|\s+TO\b)/i.exec(sql);
    if (setAppMatch) {
      const scopeKw = setAppMatch[1] ? setAppMatch[1].toUpperCase() : 'SESSION';
      if (scopeKw !== 'LOCAL') {
        pushFinding(
          'SESSION_SCOPED_SET_APP_GUC',
          'P0',
          stmt.lineNumber,
          setAppMatch[2].toLowerCase(),
          `Session-scoped SET ${setAppMatch[2]} missing LOCAL causes PgBouncer tenant bleed`
        );
      }
    }

    // 4. Unconcurrent DROP INDEX
    const dropIndexMatch =
      /\bDROP\s+INDEX\s+(?!CONCURRENTLY\b)(?:IF\s+EXISTS\s+)?((?:"?[A-Za-z_][A-Za-z0-9_$]*"?\.)?"?[A-Za-z_][A-Za-z0-9_$]*"?)/i.exec(
        sql
      );
    if (dropIndexMatch) {
      hasDdlStatement = true;
      pushFinding(
        'UNCONCURRENT_INDEX_DROP',
        'P2',
        stmt.lineNumber,
        normalizeTableIdentifier(dropIndexMatch[1]),
        `DROP INDEX "${normalizeTableIdentifier(dropIndexMatch[1])}" without CONCURRENTLY takes an ACCESS EXCLUSIVE lock`
      );
    }

    // 5. Unsafe superuser / dangerous role grants / forbidden SYSTEM/OPERATOR SQL roles
    if (
      /\b(?:CREATE|ALTER)\s+ROLE\b[\s\S]*\bSUPERUSER\b/i.test(sql) ||
      /\bGRANT\s+(?:pg_execute_server_program|pg_read_server_files|pg_write_server_files|rds_superuser)\b/i.test(sql) ||
      /\bCREATE\s+ROLE\s+"?(?:system|operator)"?\b/i.test(sql)
    ) {
      pushFinding(
        'UNSAFE_SUPERUSER_ROLE_GRANT',
        'P0',
        stmt.lineNumber,
        'role_privilege',
        'Forbidden SUPERUSER / server-program / SYSTEM|OPERATOR role privilege in migration'
      );
    }
  }

  // Enforce ENABLE + FORCE RLS on every newly created tenant_id table
  const knownEnabled = input.knownRlsCoverage?.enabled ?? [];
  const knownForced = input.knownRlsCoverage?.forced ?? [];
  for (const [tableName, lineNumber] of tenantTablesCreated.entries()) {
    const enabledOk = rlsEnabledTables.has(tableName) || rlsCoverageCovers(knownEnabled, tableName);
    const forcedOk = rlsForcedTables.has(tableName) || rlsCoverageCovers(knownForced, tableName);
    if (!enabledOk || !forcedOk) {
      pushFinding(
        'MISSING_FORCE_RLS',
        'P0',
        lineNumber,
        tableName,
        `Multi-tenant table "${tableName}" with tenant_id missing ENABLE + FORCE ROW LEVEL SECURITY`
      );
    }
  }

  if (profile !== 'concurrent_index' && hasDdlStatement && !hasConcurrentOp) {
    if (!hasBegin || !hasCommit || !hasLockTimeout) {
      pushFinding(
        'MISSING_BEGIN_COMMIT_OR_LOCK_TIMEOUT',
        'P2',
        1,
        'transaction_guard',
        'DDL migration should wrap changes in BEGIN/COMMIT with explicit SET LOCAL lock_timeout'
      );
    }
  }

  // Deterministic order-invariant sort: severity P0 < P1 < P2, then rule code, target, lineNumber
  findings.sort((a, b) => {
    const sevA = SEVERITY_ORDER.get(a.severity) ?? 99;
    const sevB = SEVERITY_ORDER.get(b.severity) ?? 99;
    if (sevA !== sevB) return sevA - sevB;
    const codeCmp = a.code.localeCompare(b.code);
    if (codeCmp !== 0) return codeCmp;
    const targetCmp = a.target.localeCompare(b.target);
    if (targetCmp !== 0) return targetCmp;
    return a.lineNumber - b.lineNumber;
  });

  const hasBlocking = findings.some((f) => f.severity === 'P0' || f.severity === 'P1');
  const passed = !hasBlocking && findings.length === 0;
  const highestSeverity: MigrationRuleSeverity | 'NONE' =
    findings.length === 0 ? 'NONE' : findings[0].severity;

  return Object.freeze({
    passed,
    profile,
    highestSeverity,
    findings: Object.freeze(findings),
    lintReportSha256: buildLintReportDigest({
      passed,
      profile,
      highestSeverity,
      findings,
    }),
  });
}
