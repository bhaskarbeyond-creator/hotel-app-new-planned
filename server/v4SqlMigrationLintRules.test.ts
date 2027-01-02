import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { lintPg16SqlMigration } from './v4SqlMigrationLintRules';

const MODULE_PATH = path.resolve(import.meta.dirname, 'v4SqlMigrationLintRules.ts');

test('[V4-MGL-01] Passes compliant idempotent PG16 migration with FORCE RLS and enforces zero key-in-obj', () => {
  const src = fs.readFileSync(MODULE_PATH, 'utf8');
  const codeLines = src
    .split('\n')
    .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
    .join('\n')
    .replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g, '""');
  assert.equal(/\bin\s+[A-Za-z_$]/.test(codeLines), false);

  const compliantSql = `
    BEGIN;
    SET LOCAL lock_timeout = '2500ms';
    SET LOCAL app.tenant_id = 'tenant-bootstrap';

    CREATE TABLE IF NOT EXISTS public.shift_allocations (
      allocation_id UUID PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      worker_fee_paise BIGINT NOT NULL CHECK (worker_fee_paise = 0)
    );

    ALTER TABLE public.shift_allocations ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.shift_allocations FORCE ROW LEVEL SECURITY;
    COMMIT;
  `;

  const report = lintPg16SqlMigration({ migrationSql: compliantSql });
  assert.equal(report.passed, true);
  assert.equal(report.highestSeverity, 'NONE');
  assert.equal(report.findings.length, 0);
});

test('[V4-MGL-02] Flags DESTRUCTIVE_DROP_CASCADE as P0', () => {
  const report = lintPg16SqlMigration({
    migrationSql: `
      BEGIN;
      SET LOCAL lock_timeout = '2500ms';
      DROP TABLE public.old_rosters CASCADE;
      COMMIT;
    `,
  });

  assert.equal(report.passed, false);
  assert.equal(report.highestSeverity, 'P0');
  assert.ok(report.findings.some((f) => f.code === 'DESTRUCTIVE_DROP_CASCADE' && f.severity === 'P0'));
});

test('[V4-MGL-03] Flags CREATE TABLE missing IF NOT EXISTS as NON_IDEMPOTENT_CREATE_TABLE P1', () => {
  const report = lintPg16SqlMigration({
    migrationSql: `
      BEGIN;
      SET LOCAL lock_timeout = '2500ms';
      CREATE TABLE public.lookup_states (
        state_code TEXT PRIMARY KEY
      );
      COMMIT;
    `,
  });

  assert.equal(report.passed, false);
  assert.equal(report.highestSeverity, 'P1');
  assert.ok(report.findings.some((f) => f.code === 'NON_IDEMPOTENT_CREATE_TABLE' && f.severity === 'P1'));
});

test('[V4-MGL-04] Flags tenant_id table missing FORCE ROW LEVEL SECURITY as P0 MISSING_FORCE_RLS', () => {
  const report = lintPg16SqlMigration({
    migrationSql: `
      BEGIN;
      SET LOCAL lock_timeout = '2500ms';
      CREATE TABLE IF NOT EXISTS public.buyer_invoices (
        invoice_id UUID PRIMARY KEY,
        tenant_id TEXT NOT NULL
      );
      ALTER TABLE public.buyer_invoices ENABLE ROW LEVEL SECURITY;
      COMMIT;
    `,
  });

  assert.equal(report.passed, false);
  assert.equal(report.highestSeverity, 'P0');
  assert.ok(report.findings.some((f) => f.code === 'MISSING_FORCE_RLS' && f.severity === 'P0'));
});

test('[V4-MGL-05] Flags session-scoped SET app.tenant_id missing LOCAL as P0', () => {
  const report = lintPg16SqlMigration({
    migrationSql: `
      BEGIN;
      SET LOCAL lock_timeout = '2500ms';
      SET app.tenant_id = 'tenant-hyd-01';
      COMMIT;
    `,
  });

  assert.equal(report.passed, false);
  assert.equal(report.highestSeverity, 'P0');
  assert.ok(report.findings.some((f) => f.code === 'SESSION_SCOPED_SET_APP_GUC' && f.severity === 'P0'));
});

test('[V4-MGL-06] Allows transaction-scoped SET LOCAL app.tenant_id cleanly', () => {
  const report = lintPg16SqlMigration({
    migrationSql: `
      BEGIN;
      SET LOCAL lock_timeout = '2500ms';
      SET LOCAL app.tenant_id = 'tenant-hyd-01';
      SET LOCAL app.role = 'BUYER';
      COMMIT;
    `,
  });

  assert.equal(report.passed, true);
  assert.equal(report.findings.length, 0);
});

test('[V4-MGL-07] Remains immune to false positives inside comments and string or dollar literals', () => {
  const sqlWithDecoys = `
    BEGIN;
    SET LOCAL lock_timeout = '2500ms';
    -- DROP TABLE prod CASCADE; SET app.tenant_id = 'bad';
    /* CREATE TABLE unguarded (tenant_id TEXT); /* nested comment DROP SCHEMA public CASCADE */ */
    INSERT INTO public.migration_notes (note_id, body, pg_proc_doc)
    VALUES (
      'n-1',
      'Audit example: DROP TABLE foo CASCADE; SET app.tenant_id = ''leak''; CREATE TABLE no_if_not_exists (tenant_id TEXT);',
      $$DROP INDEX idx_old; ALTER ROLE admin SUPERUSER;;$$
    );
    COMMIT;
  `;

  const report = lintPg16SqlMigration({ migrationSql: sqlWithDecoys });
  assert.equal(report.passed, true);
  assert.equal(report.findings.length, 0);
});

test('[V4-MGL-08] Protects migration profile via Object.hasOwn and catches superuser, unconcurrent index drop, lock guard, and ;;', () => {
  for (const protoKey of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
    const protoReport = lintPg16SqlMigration({
      migrationSql: 'BEGIN; COMMIT;',
      profile: protoKey,
    });
    assert.equal(protoReport.passed, false);
    assert.equal(protoReport.profile, 'INVALID');
    assert.equal(protoReport.findings[0].code, 'INVALID_PROFILE');
  }

  const multiWarn = lintPg16SqlMigration({
    migrationSql: `
      ALTER ROLE ops_worker SUPERUSER;
      DROP INDEX idx_old_shifts;;
    `,
  });

  const codes = new Set(multiWarn.findings.map((f) => f.code));
  assert.equal(codes.has('UNSAFE_SUPERUSER_ROLE_GRANT'), true);
  assert.equal(codes.has('UNCONCURRENT_INDEX_DROP'), true);
  assert.equal(codes.has('DOUBLE_SEMICOLON_SYNTAX_WARN'), true);
  assert.equal(codes.has('MISSING_BEGIN_COMMIT_OR_LOCK_TIMEOUT'), true);
});

test('[V4-MGL-09] Sorts findings deterministically P0 -> P1 -> P2 regardless of SQL statement order', () => {
  const report = lintPg16SqlMigration({
    migrationSql: `
      DROP INDEX idx_alpha;;
      CREATE TABLE public.simple_catalog (id INT PRIMARY KEY);
      SET app.tenant_id = 't-1';
      DROP TABLE public.legacy_dump CASCADE;
    `,
  });

  assert.deepEqual(
    report.findings.map((f) => `${f.severity}:${f.code}`),
    [
      'P0:DESTRUCTIVE_DROP_CASCADE',
      'P0:SESSION_SCOPED_SET_APP_GUC',
      'P1:NON_IDEMPOTENT_CREATE_TABLE',
      'P2:DOUBLE_SEMICOLON_SYNTAX_WARN',
      'P2:MISSING_BEGIN_COMMIT_OR_LOCK_TIMEOUT',
      'P2:UNCONCURRENT_INDEX_DROP',
    ]
  );
});

test('[V4-MGL-10] Emits deterministic SHA-256 lint report digest', () => {
  const sql = `
    BEGIN;
    SET LOCAL lock_timeout = '2500ms';
    CREATE TABLE public.unprotected_tbl (tenant_id TEXT NOT NULL);
    COMMIT;
  `;
  const a = lintPg16SqlMigration({ migrationSql: sql });
  const b = lintPg16SqlMigration({ migrationSql: sql });
  const c = lintPg16SqlMigration({ migrationSql: `${sql}\nDROP INDEX idx_extra;` });

  assert.match(a.lintReportSha256, /^[0-9a-f]{64}$/);
  assert.equal(a.lintReportSha256, b.lintReportSha256);
  assert.notEqual(a.lintReportSha256, c.lintReportSha256);
});

// ---------------------------------------------------------------------------
// Turn 9 R-tests: parser defects found by the live 62-file lint run.
// R1-R2: E'...' escape strings were mis-sanitised (backslash-quote ended the
//        string early, so a `--` or `;` inside it hid or split real SQL).
// R3-R8: MISSING_FORCE_RLS was file-scoped and blind to cross-file and
//        loop-driven (FOREACH + format()) ENABLE/FORCE statements.
// ---------------------------------------------------------------------------
import {
  sanitizeSqlCommentsAndStrings,
  lintPg16MigrationSet,
  collectRlsCoverage,
} from './v4SqlMigrationLintRules';

test('[V4-MGL-R1] E-string backslash-quote does not hide a following destructive DROP on the same line', () => {
  const sql = "SELECT E'x\\'--' ; DROP TABLE atithi_v14.tenants CASCADE;\n";
  const report = lintPg16SqlMigration({ migrationSql: sql, profile: 'standard' });
  assert.ok(
    report.findings.some((f) => f.code === 'DESTRUCTIVE_DROP_CASCADE'),
    'DROP ... CASCADE after an E-string must still be flagged'
  );
});

test('[V4-MGL-R2] E-string with escaped quote keeps its semicolon inside one literal token', () => {
  const out = sanitizeSqlCommentsAndStrings("SELECT E'a\\'b;c' AS x;\nSELECT 2;");
  assert.equal((out.match(/;/g) ?? []).length, 2, 'only the two real statement terminators may remain');
});

test('[V4-MGL-R3] Cross-file ENABLE+FORCE RLS satisfies MISSING_FORCE_RLS in set-level lint', () => {
  const files = [
    { name: '033a_create.sql', sql: 'CREATE TABLE IF NOT EXISTS atithi_v14.ledger_x (id uuid PRIMARY KEY, tenant_id uuid NOT NULL);\n' },
    {
      name: '033b_rls.sql',
      sql: 'ALTER TABLE atithi_v14.ledger_x ENABLE ROW LEVEL SECURITY;\nALTER TABLE atithi_v14.ledger_x FORCE ROW LEVEL SECURITY;\n',
    },
  ];
  const results = lintPg16MigrationSet(files, 'standard');
  const createReport = results.find((r) => r.name === '033a_create.sql')!.report;
  assert.equal(createReport.findings.filter((f) => f.code === 'MISSING_FORCE_RLS').length, 0);
});

test('[V4-MGL-R4] FOREACH literal-array loop with ENABLE+FORCE in format() credits listed tables only', () => {
  const sql = `
    CREATE TABLE IF NOT EXISTS atithi_v14.loop_a (id uuid PRIMARY KEY, tenant_id uuid NOT NULL);
    CREATE TABLE IF NOT EXISTS atithi_v14.loop_b (id uuid PRIMARY KEY, tenant_id uuid NOT NULL);
    DO $$
    DECLARE t text;
    BEGIN
      FOREACH t IN ARRAY ARRAY['loop_a'] LOOP
        EXECUTE format('ALTER TABLE atithi_v14.%I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('ALTER TABLE atithi_v14.%I FORCE ROW LEVEL SECURITY', t);
      END LOOP;
    END $$;
  `;
  const coverage = collectRlsCoverage(sql);
  assert.ok(coverage.forced.includes('atithi_v14.loop_a'), 'listed table must be credited');
  assert.equal(coverage.forced.includes('atithi_v14.loop_b'), false, 'unlisted table must not be credited');
});

test('[V4-MGL-R5] DECLARE array-variable loop (FOREACH v IN ARRAY v_tables) is resolved to its literal', () => {
  const sql = `
    DO $$
    DECLARE v_table text; v_tables text[] := ARRAY['loop_c','loop_d'];
    BEGIN
      FOREACH v_table IN ARRAY v_tables LOOP
        EXECUTE format('ALTER TABLE atithi_v14.%I ENABLE ROW LEVEL SECURITY', v_table);
        EXECUTE format('ALTER TABLE atithi_v14.%I FORCE ROW LEVEL SECURITY', v_table);
      END LOOP;
    END $$;
  `;
  const coverage = collectRlsCoverage(sql);
  assert.ok(coverage.enabled.includes('atithi_v14.loop_c'));
  assert.ok(coverage.forced.includes('atithi_v14.loop_d'));
});

test('[V4-MGL-R6] A loop that only ENABLEs (no FORCE) does not satisfy MISSING_FORCE_RLS', () => {
  const sql = `
    CREATE TABLE IF NOT EXISTS atithi_v14.loop_e (id uuid PRIMARY KEY, tenant_id uuid NOT NULL);
    DO $$
    DECLARE t text;
    BEGIN
      FOREACH t IN ARRAY ARRAY['loop_e'] LOOP
        EXECUTE format('ALTER TABLE atithi_v14.%I ENABLE ROW LEVEL SECURITY', t);
      END LOOP;
    END $$;
  `;
  const report = lintPg16SqlMigration({ migrationSql: sql, profile: 'standard', knownRlsCoverage: collectRlsCoverage(sql) });
  assert.ok(report.findings.some((f) => f.code === 'MISSING_FORCE_RLS' && f.target === 'atithi_v14.loop_e'));
});

test('[V4-MGL-R7] Schema-qualified credit does not leak to a same-named table in another schema', () => {
  const coverageSql = `
    DO $$
    DECLARE t text;
    BEGIN
      FOREACH t IN ARRAY ARRAY['shared_name'] LOOP
        EXECUTE format('ALTER TABLE atithi_product_v1.%I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('ALTER TABLE atithi_product_v1.%I FORCE ROW LEVEL SECURITY', t);
      END LOOP;
    END $$;
  `;
  const victimSql = 'CREATE TABLE IF NOT EXISTS atithi_v14.shared_name (id uuid PRIMARY KEY, tenant_id uuid NOT NULL);\n';
  const report = lintPg16SqlMigration({ migrationSql: victimSql, profile: 'standard', knownRlsCoverage: collectRlsCoverage(coverageSql) });
  assert.ok(report.findings.some((f) => f.code === 'MISSING_FORCE_RLS' && f.target === 'atithi_v14.shared_name'));
});

test('[V4-MGL-R8] Real 65-file migration set: every tenant_id table is covered by literal or loop RLS statements', () => {
  const dir = path.resolve(import.meta.dirname, '..', 'db', 'migrations');
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .map((name) => ({ name, sql: fs.readFileSync(path.join(dir, name), 'utf8') }));
  // 63 = the previous 62 plus 034c_finance_shift_close_integrity.sql (additive constraints only; it
  // creates no table, so no new RLS coverage is owed).
  // 64 adds the tenant-scoped canonical UTR unique-index migration.
  // 65 adds 034e_payout_outbox_pending_reconciliation.sql, whose new tenant_id table
  // payout_worker_pending_reconciliation is covered by literal ENABLE/FORCE RLS + policy statements, so
  // MISSING_FORCE_RLS stays empty (asserted below) - the count move does not mask an RLS gap.
  assert.equal(files.length, 65);
  const results = lintPg16MigrationSet(files, 'standard');
  const unresolved = results.flatMap((r) =>
    r.report.findings.filter((f) => f.code === 'MISSING_FORCE_RLS').map((f) => `${r.name}:${f.target}`)
  );
  assert.deepEqual(unresolved, [], 'no MISSING_FORCE_RLS may remain once cross-file and loop coverage is applied');
});
