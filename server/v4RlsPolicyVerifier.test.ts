/**
 * AtithiOps V4 — Unit Tests for `server/v4RlsPolicyVerifier.ts`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  APPEND_ONLY_IMMUTABLE_TABLES,
  stripSqlComments,
  verifyRlsMigrationSql,
} from './v4RlsPolicyVerifier';

test('[RLS-VERIFIER-01] Strips -- line and nested /* ... */ block comments while preserving string literals', () => {
  const raw = `
    -- ALTER TABLE evil DISABLE ROW LEVEL SECURITY;
    /* Outer /* inner comment CREATE ROLE bad SUPERUSER; */ still comment */
    CREATE TABLE IF NOT EXISTS public.sample_docs (
      id UUID PRIMARY KEY,
      note TEXT NOT NULL DEFAULT '-- not a comment /* also literal */'
    );
    -- GRANT DELETE ON audit_events TO app_runtime;
  `;
  const stripped = stripSqlComments(raw);
  assert.equal(stripped.includes('evil'), false);
  assert.equal(stripped.includes('SUPERUSER'), false);
  assert.equal(stripped.includes('GRANT DELETE'), false);
  assert.equal(stripped.includes("'-- not a comment /* also literal */'"), true);

  const report = verifyRlsMigrationSql(raw, '01_comments.sql');
  assert.equal(report.ok, true);
  assert.equal(report.tablesChecked, 1);
  assert.equal(report.findings.length, 0);
});

test('[RLS-VERIFIER-02] Passes compliant tenant_id tables with ENABLE + FORCE RLS + app.tenant_id policy and skips non-tenant tables', () => {
  const sql = `
    CREATE TABLE IF NOT EXISTS public.public_leads (
      id UUID PRIMARY KEY,
      email_masked TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS app_v4.shift_assignments (
      tenant_id UUID NOT NULL,
      id UUID NOT NULL,
      worker_id UUID NOT NULL,
      PRIMARY KEY (tenant_id, id)
    );

    ALTER TABLE app_v4.shift_assignments ENABLE ROW LEVEL SECURITY;
    ALTER TABLE app_v4.shift_assignments FORCE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS tenant_isolation ON app_v4.shift_assignments;
    CREATE POLICY tenant_isolation ON app_v4.shift_assignments
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
  `;
  const report = verifyRlsMigrationSql(sql, '02_valid_rls.sql');
  assert.equal(report.ok, true);
  assert.equal(report.tablesChecked, 2);
  assert.equal(report.tenantTablesChecked, 1);
  assert.deepEqual(report.findings, []);
});

test('[RLS-VERIFIER-03] Fails closed when tenant_id table is missing ENABLE ROW LEVEL SECURITY or FORCE ROW LEVEL SECURITY', () => {
  const missingBoth = `
    CREATE TABLE IF NOT EXISTS app_v4.invoices (
      tenant_id UUID NOT NULL,
      id UUID NOT NULL PRIMARY KEY
    );
    CREATE POLICY p_tenant ON app_v4.invoices
      USING (tenant_id = current_setting('app.tenant_id', true)::uuid);
  `;
  const r1 = verifyRlsMigrationSql(missingBoth, '03a_missing_enable_force.sql');
  assert.equal(r1.ok, false);
  assert.deepEqual(
    r1.findings.map((f) => f.code).sort(),
    ['MISSING_ENABLE_RLS', 'MISSING_FORCE_RLS']
  );

  const missingForceOnly = `
    CREATE TABLE IF NOT EXISTS app_v4.invoices (
      tenant_id UUID NOT NULL,
      id UUID NOT NULL PRIMARY KEY
    );
    ALTER TABLE app_v4.invoices ENABLE ROW LEVEL SECURITY;
    CREATE POLICY p_tenant ON app_v4.invoices
      USING (tenant_id = current_setting('app.tenant_id', true)::uuid);
  `;
  const r2 = verifyRlsMigrationSql(missingForceOnly, '03b_missing_force.sql');
  assert.equal(r2.ok, false);
  assert.equal(r2.findings.length, 1);
  assert.equal(r2.findings[0].code, 'MISSING_FORCE_RLS');
  assert.equal(r2.findings[0].table, 'app_v4.invoices');
});

test('[RLS-VERIFIER-04] Fails closed when tenant_id table lacks CREATE POLICY or policy omits app.tenant_id', () => {
  const noPolicy = `
    CREATE TABLE IF NOT EXISTS app_v4.allocations (
      tenant_id UUID NOT NULL,
      id UUID NOT NULL PRIMARY KEY
    );
    ALTER TABLE app_v4.allocations ENABLE ROW LEVEL SECURITY;
    ALTER TABLE app_v4.allocations FORCE ROW LEVEL SECURITY;
  `;
  const rNoPol = verifyRlsMigrationSql(noPolicy, '04a_no_policy.sql');
  assert.equal(rNoPol.ok, false);
  assert.equal(rNoPol.findings[0].code, 'MISSING_TENANT_POLICY');

  const permissivePolicy = `
    CREATE TABLE IF NOT EXISTS app_v4.allocations (
      tenant_id UUID NOT NULL,
      id UUID NOT NULL PRIMARY KEY
    );
    ALTER TABLE app_v4.allocations ENABLE ROW LEVEL SECURITY;
    ALTER TABLE app_v4.allocations FORCE ROW LEVEL SECURITY;
    CREATE POLICY allow_all ON app_v4.allocations USING (true) WITH CHECK (true);
  `;
  const rPerm = verifyRlsMigrationSql(permissivePolicy, '04b_permissive_policy.sql');
  assert.equal(rPerm.ok, false);
  assert.ok(rPerm.findings.some((f) => f.code === 'POLICY_MISSING_APP_TENANT_ID'));
  assert.ok(rPerm.findings.every((f) => f.table === 'app_v4.allocations'));
});

test('[RLS-VERIFIER-05] Fails closed if ALTER TABLE disables RLS or adds tenant_id without RLS', () => {
  const disabledSql = `
    CREATE TABLE IF NOT EXISTS app_v4.workers (
      tenant_id UUID NOT NULL,
      id UUID NOT NULL PRIMARY KEY
    );
    ALTER TABLE app_v4.workers ENABLE ROW LEVEL SECURITY;
    ALTER TABLE app_v4.workers FORCE ROW LEVEL SECURITY;
    CREATE POLICY tenant_iso ON app_v4.workers USING (tenant_id = current_setting('app.tenant_id', true)::uuid);
    ALTER TABLE app_v4.workers NO FORCE ROW LEVEL SECURITY;
  `;
  const r1 = verifyRlsMigrationSql(disabledSql, '05a_no_force.sql');
  assert.equal(r1.ok, false);
  assert.ok(r1.findings.some((f) => f.code === 'FORCE_RLS_DISABLED'));
  assert.ok(r1.findings.some((f) => f.code === 'MISSING_FORCE_RLS'));

  const alterAddedTenant = `
    CREATE TABLE IF NOT EXISTS app_v4.legacy_items (
      id UUID NOT NULL PRIMARY KEY
    );
    ALTER TABLE app_v4.legacy_items ADD COLUMN IF NOT EXISTS tenant_id UUID NOT NULL;
  `;
  const r2 = verifyRlsMigrationSql(alterAddedTenant, '05b_add_tenant.sql');
  assert.equal(r2.ok, false);
  assert.equal(r2.tenantTablesChecked, 1);
  assert.deepEqual(
    r2.findings.map((f) => f.code).sort(),
    ['MISSING_ENABLE_RLS', 'MISSING_FORCE_RLS', 'MISSING_TENANT_POLICY']
  );
});

test('[RLS-VERIFIER-06] Blocks TRUNCATE, DELETE, and ALL grants to app_runtime across all 5 immutable tables while allowing SELECT/INSERT and REVOKE', () => {
  for (const immutableTable of APPEND_ONLY_IMMUTABLE_TABLES) {
    const deleteGrant = `GRANT SELECT, DELETE ON atithi_v14.${immutableTable} TO app_runtime;`;
    const rDel = verifyRlsMigrationSql(deleteGrant, `del_${immutableTable}.sql`);
    assert.equal(rDel.ok, false);
    assert.equal(rDel.findings[0].code, 'UNSAFE_IMMUTABLE_TABLE_GRANT');

    const truncateGrant = `
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
          GRANT TRUNCATE ON ${immutableTable} TO app_runtime;
        END IF;
      END $$;
    `;
    const rTrunc = verifyRlsMigrationSql(truncateGrant, `trunc_${immutableTable}.sql`);
    assert.equal(rTrunc.ok, false);
    assert.equal(rTrunc.findings[0].code, 'UNSAFE_IMMUTABLE_TABLE_GRANT');

    const allGrant = `GRANT ALL PRIVILEGES ON TABLE atithi_product_v1.${immutableTable} TO app_runtime;`;
    const rAll = verifyRlsMigrationSql(allGrant, `all_${immutableTable}.sql`);
    assert.equal(rAll.ok, false);
    assert.equal(rAll.findings[0].code, 'UNSAFE_IMMUTABLE_TABLE_GRANT');
  }

  const safeGrants = `
    GRANT SELECT, INSERT ON audit_events, journal_entries, journal_lines, payout_outbox, webhook_events TO app_runtime;
    REVOKE UPDATE, DELETE, TRUNCATE ON audit_events, journal_entries, journal_lines, payout_outbox, webhook_events FROM app_runtime;
  `;
  const rSafe = verifyRlsMigrationSql(safeGrants, 'safe_grants.sql');
  assert.equal(rSafe.ok, true);
  assert.deepEqual(rSafe.findings, []);
});

test('[RLS-VERIFIER-07] Blocks BYPASSRLS and SUPERUSER grants while permitting NOSUPERUSER, NOBYPASSRLS, and RAISE EXCEPTION literals', () => {
  const bypassRole = `ALTER ROLE app_runtime WITH LOGIN NOSUPERUSER BYPASSRLS;`;
  const rBypass = verifyRlsMigrationSql(bypassRole, '07a_bypassrls.sql');
  assert.equal(rBypass.ok, false);
  assert.equal(rBypass.findings[0].code, 'PRIVILEGE_ESCALATION_GRANT');

  const superUserRole = `CREATE USER emergency_admin WITH SUPERUSER;`;
  const rSuper = verifyRlsMigrationSql(superUserRole, '07b_superuser.sql');
  assert.equal(rSuper.ok, false);
  assert.equal(rSuper.findings[0].code, 'PRIVILEGE_ESCALATION_GRANT');

  const dynamicEscalation = `
    DO $$
    BEGIN
      EXECUTE 'ALTER ROLE app_runtime SUPERUSER';
    END $$;
  `;
  const rDyn = verifyRlsMigrationSql(dynamicEscalation, '07c_dynamic_escalation.sql');
  assert.equal(rDyn.ok, false);
  assert.equal(rDyn.findings[0].code, 'PRIVILEGE_ESCALATION_GRANT');

  const safeRolesAndMessage = `
    ALTER ROLE app_runtime NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
    DO $$
    BEGIN
      IF false THEN
        RAISE EXCEPTION 'Owner must have SUPERUSER or BYPASSRLS';
      END IF;
    END $$;
  `;
  const rSafe = verifyRlsMigrationSql(safeRolesAndMessage, '07d_safe_roles.sql');
  assert.equal(rSafe.ok, true);
  assert.deepEqual(rSafe.findings, []);
});

test('[RLS-VERIFIER-08] Fails closed on unclosed block comments and verifies real repository migrations', () => {
  const unclosed = `
    /* unclosed comment
    CREATE TABLE app_v4.foo (tenant_id UUID NOT NULL);
  `;
  const rUnclosed = verifyRlsMigrationSql(unclosed, '08a_unclosed.sql');
  assert.equal(rUnclosed.ok, false);
  assert.equal(rUnclosed.findings[0].code, 'MALFORMED_SQL');

  // Verify real migrations with self-contained tenant helper + RLS + immutable grants
  const realFiles = [
    'db/migrations/004_v14_29_product_v1.sql',
    'db/migrations/033i_gm25_tables_and_rls.sql',
    'db/migrations/033j_gm25_tenant_unique_and_ledger_guards.sql',
  ];
  for (const relPath of realFiles) {
    const absPath = path.join(process.cwd(), relPath);
    if (!fs.existsSync(absPath)) continue;
    const content = fs.readFileSync(absPath, 'utf8');
    const res = verifyRlsMigrationSql(content, relPath);
    assert.equal(
      res.ok,
      true,
      `Expected ${relPath} to pass RLS policy verifier, got: ${JSON.stringify(res.findings)}`
    );
  }
});

test('[RLS-VERIFIER-09] Ensures module has zero external imports', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'server/v4RlsPolicyVerifier.ts'), 'utf8');
  const imports = [...src.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)].map((m) => m[1]);
  assert.deepEqual(imports, []);
});
