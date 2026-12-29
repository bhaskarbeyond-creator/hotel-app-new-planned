import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const MIGRATION_032_REL = 'db/migrations/032_v4_08h2_standby_callouts.sql';
const MIGRATION_032_PATH = path.join(ROOT, MIGRATION_032_REL);

const EXPECTED_TABLES = [
  'standby_callout_batches',
  'standby_callout_offers',
  'standby_callout_events',
  'reliability_signal_events',
] as const;

function readMigrationSql(): string {
  assert.equal(fs.existsSync(MIGRATION_032_PATH), true, `Missing migration file ${MIGRATION_032_REL}`);
  return fs.readFileSync(MIGRATION_032_PATH, 'utf8');
}

function extractTableBlock(sql: string, tableName: string): string {
  const startRe = new RegExp(
    `CREATE\\s+TABLE\\s+IF\\s+NOT\\s+EXISTS\\s+atithi_product_v1\\.${tableName}\\s*\\(`,
    'i'
  );
  const m = startRe.exec(sql);
  assert.ok(m, `Missing CREATE TABLE IF NOT EXISTS atithi_product_v1.${tableName}`);
  let depth = 1;
  let i = m.index + m[0].length;
  while (i < sql.length && depth > 0) {
    const ch = sql[i];
    if (ch === '(') depth += 1;
    else if (ch === ')') depth -= 1;
    i += 1;
  }
  assert.equal(depth, 0, `Unbalanced parentheses in table definition for ${tableName}`);
  return sql.slice(m.index, i);
}

test('[V4-08H.2-PRE-01] Migration 032 defines all 4 append-only tables with double-apply idempotency guards', () => {
  const sql = readMigrationSql();

  assert.match(sql, /^\s*BEGIN;/m);
  assert.match(sql, /^\s*COMMIT;\s*$/m);
  assert.match(sql, /CREATE\s+SCHEMA\s+IF\s+NOT\s+EXISTS\s+atithi_product_v1\s*;/i);

  for (const table of EXPECTED_TABLES) {
    const block = extractTableBlock(sql, table);
    assert.match(block, /\btenant_id\s+UUID\s+NOT\s+NULL\b/i, `${table} must declare tenant_id UUID NOT NULL`);
    assert.match(block, /PRIMARY\s+KEY\s*\(\s*tenant_id\s*,\s*id\s*\)/i, `${table} must use composite PRIMARY KEY (tenant_id, id)`);

    // All FKs inside table block must be composite starting with tenant_id
    const fkMatches = [...block.matchAll(/FOREIGN\s+KEY\s*\(([^)]+)\)\s*REFERENCES\s+atithi_product_v1\.[a-z0-9_]+\s*\(([^)]+)\)/gi)];
    assert.ok(fkMatches.length >= 2, `${table} must declare composite tenant-scoped foreign keys`);
    for (const fk of fkMatches) {
      assert.match(fk[1], /^\s*tenant_id\s*,/i, `${table} FK local cols must begin with tenant_id: (${fk[1]})`);
      assert.match(fk[2], /^\s*tenant_id\s*,/i, `${table} FK target cols must begin with tenant_id: (${fk[2]})`);
    }
  }

  // Every CREATE INDEX must use IF NOT EXISTS
  const createIndexes = [...sql.matchAll(/CREATE\s+(?:UNIQUE\s+)?INDEX\b([^;]*);/gi)];
  assert.ok(createIndexes.length >= 9, 'Expected keyset + operational indexes across all 4 tables');
  for (const idx of createIndexes) {
    assert.match(idx[0], /^CREATE\s+(?:UNIQUE\s+)?INDEX\s+IF\s+NOT\s+EXISTS\b/i, `Non-idempotent index: ${idx[0]}`);
  }

  // Every CREATE TRIGGER must be preceded immediately by DROP TRIGGER IF EXISTS
  const triggerMatches = [...sql.matchAll(/CREATE\s+TRIGGER\s+([a-z0-9_]+)\b[\s\S]*?\bON\s+(atithi_product_v1\.[a-z0-9_]+)/gi)];
  assert.equal(triggerMatches.length, EXPECTED_TABLES.length * 2, 'Expected 2 triggers per table (8 total)');
  for (const trig of triggerMatches) {
    const dropRe = new RegExp(`DROP\\s+TRIGGER\\s+IF\\s+EXISTS\\s+${trig[1]}\\s+ON\\s+${trig[2].replace('.', '\\.')}`, 'i');
    assert.match(sql, dropRe, `Missing DROP TRIGGER IF EXISTS before ${trig[1]}`);
  }

  // Every CREATE POLICY must be preceded by DROP POLICY IF EXISTS
  const policyMatches = [...sql.matchAll(/CREATE\s+POLICY\s+([a-z0-9_]+)\s+ON\s+(atithi_product_v1\.[a-z0-9_]+)/gi)];
  assert.equal(policyMatches.length, EXPECTED_TABLES.length, 'Expected 1 tenant_isolation policy per table');
  for (const pol of policyMatches) {
    const dropRe = new RegExp(`DROP\\s+POLICY\\s+IF\\s+EXISTS\\s+${pol[1]}\\s+ON\\s+${pol[2].replace('.', '\\.')}`, 'i');
    assert.match(sql, dropRe, `Missing DROP POLICY IF EXISTS before ${pol[1]}`);
  }

  // Role existence guard for app_runtime
  assert.match(sql, /IF\s+EXISTS\s*\(\s*SELECT\s+1\s+FROM\s+pg_roles\s+WHERE\s+rolname\s*=\s*'app_runtime'\s*\)/i);
});

test('[V4-08H.2-PRE-02] Migration 032 enforces ENABLE + FORCE RLS with require_tenant_id() and least-privilege grants', () => {
  const sql = readMigrationSql();

  for (const table of EXPECTED_TABLES) {
    const enableRe = new RegExp(`ALTER\\s+TABLE\\s+atithi_product_v1\\.${table}\\s+ENABLE\\s+ROW\\s+LEVEL\\s+SECURITY`, 'i');
    const forceRe = new RegExp(`ALTER\\s+TABLE\\s+atithi_product_v1\\.${table}\\s+FORCE\\s+ROW\\s+LEVEL\\s+SECURITY`, 'i');
    assert.match(sql, enableRe, `Missing ENABLE ROW LEVEL SECURITY on ${table}`);
    assert.match(sql, forceRe, `Missing FORCE ROW LEVEL SECURITY on ${table}`);

    const policyRe = new RegExp(
      `CREATE\\s+POLICY\\s+tenant_isolation\\s+ON\\s+atithi_product_v1\\.${table}\\s+USING\\s*\\(\\s*tenant_id\\s*=\\s*atithi_product_v1\\.require_tenant_id\\(\\)\\s*\\)\\s+WITH\\s+CHECK\\s*\\(\\s*tenant_id\\s*=\\s*atithi_product_v1\\.require_tenant_id\\(\\)\\s*\\)`,
      'i'
    );
    assert.match(sql, policyRe, `Missing tenant_isolation USING + WITH CHECK policy on ${table}`);
  }

  // Explicit REVOKE ALL FROM PUBLIC and app_runtime, then GRANT SELECT, INSERT ONLY to app_runtime
  const revokePublicMatch = sql.match(/REVOKE\s+ALL\s+ON\s+TABLE([\s\S]*?)FROM\s+PUBLIC\s*;/i);
  assert.ok(revokePublicMatch, 'Missing REVOKE ALL ON TABLE ... FROM PUBLIC');
  const revokeRuntimeMatch = sql.match(/REVOKE\s+ALL\s+ON\s+TABLE([\s\S]*?)FROM\s+app_runtime\s*;/i);
  assert.ok(revokeRuntimeMatch, 'Missing REVOKE ALL ON TABLE ... FROM app_runtime');
  const grantRuntimeMatch = sql.match(/GRANT\s+SELECT\s*,\s*INSERT\s+ON\s+TABLE([\s\S]*?)TO\s+app_runtime\s*;/i);
  assert.ok(grantRuntimeMatch, 'Missing GRANT SELECT, INSERT ON TABLE ... TO app_runtime');

  for (const table of EXPECTED_TABLES) {
    assert.ok(revokePublicMatch[1].includes(`atithi_product_v1.${table}`), `PUBLIC revoke missing ${table}`);
    assert.ok(revokeRuntimeMatch[1].includes(`atithi_product_v1.${table}`), `app_runtime revoke missing ${table}`);
    assert.ok(grantRuntimeMatch[1].includes(`atithi_product_v1.${table}`), `app_runtime SELECT/INSERT grant missing ${table}`);
  }

  assert.equal(/\bGRANT\b[\s\S]{0,120}\b(?:UPDATE|DELETE|TRUNCATE)\b/i.test(sql), false, 'Must NEVER grant UPDATE/DELETE/TRUNCATE in 032');
});

test('[V4-08H.2-PRE-03] Migration 032 enforces append-only deny_row_mutation() incl. TRUNCATE without redefining function', () => {
  const sql = readMigrationSql();

  assert.equal(
    /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+atithi_product_v1\.deny_row_mutation/i.test(sql),
    false,
    'Migration 032 must reuse existing atithi_product_v1.deny_row_mutation(), never recreate it'
  );

  for (const table of EXPECTED_TABLES) {
    const updDelRe = new RegExp(
      `CREATE\\s+TRIGGER\\s+trg_${table}_immutable\\s+BEFORE\\s+UPDATE\\s+OR\\s+DELETE\\s+ON\\s+atithi_product_v1\\.${table}\\s+FOR\\s+EACH\\s+ROW\\s+EXECUTE\\s+FUNCTION\\s+atithi_product_v1\\.deny_row_mutation\\(\\)`,
      'i'
    );
    const truncRe = new RegExp(
      `CREATE\\s+TRIGGER\\s+trg_${table}_no_truncate\\s+BEFORE\\s+TRUNCATE\\s+ON\\s+atithi_product_v1\\.${table}\\s+FOR\\s+EACH\\s+STATEMENT\\s+EXECUTE\\s+FUNCTION\\s+atithi_product_v1\\.deny_row_mutation\\(\\)`,
      'i'
    );
    assert.match(sql, updDelRe, `Missing BEFORE UPDATE OR DELETE trigger on ${table}`);
    assert.match(sql, truncRe, `Missing BEFORE TRUNCATE trigger on ${table}`);
  }
});

test('[V4-08H.2-PRE-04] Migration 032 defines required keyset pagination indexes on all 4 tables', () => {
  const sql = readMigrationSql();

  for (const table of EXPECTED_TABLES) {
    const tenantCreatedIdxRe = new RegExp(
      `CREATE\\s+INDEX\\s+IF\\s+NOT\\s+EXISTS\\s+idx_${table}_tenant_created_id\\s+ON\\s+atithi_product_v1\\.${table}\\s*\\(\\s*tenant_id\\s*,\\s*created_at\\s+DESC\\s*,\\s*id\\s+DESC\\s*\\)`,
      'i'
    );
    assert.match(sql, tenantCreatedIdxRe, `Missing (tenant_id, created_at DESC, id DESC) keyset index on ${table}`);
  }

  for (const batchTable of ['standby_callout_offers', 'standby_callout_events']) {
    const batchIdxRe = new RegExp(
      `CREATE\\s+INDEX\\s+IF\\s+NOT\\s+EXISTS\\s+idx_${batchTable}_tenant_batch_created_id\\s+ON\\s+atithi_product_v1\\.${batchTable}\\s*\\(\\s*tenant_id\\s*,\\s*batch_id\\s*,\\s*created_at\\s+DESC\\s*,\\s*id\\s+DESC\\s*\\)`,
      'i'
    );
    assert.match(sql, batchIdxRe, `Missing (tenant_id, batch_id, created_at DESC, id DESC) index on ${batchTable}`);
  }
});

test('[V4-08H.2-PRE-05] Migration 032 stores ZERO raw phone/Aadhaar/PAN/GPS/message body columns', () => {
  const sql = readMigrationSql();
  const forbiddenColumnRe =
    /(?:^|_)(phone|mobile|aadhaar|aadhar|pan|gps|latitude|longitude|lat|lng|body|message|msg|email|notes|reason_text|address|whatsapp|whatsapp_number)(?:$|_)/i;
  for (const sample of ['contact_phone', 'message_body', 'gps_lat', 'customer_email']) {
    assert.equal(forbiddenColumnRe.test(sample), true, `PII regex must detect '${sample}'`);
  }

  for (const table of EXPECTED_TABLES) {
    const block = extractTableBlock(sql, table);
    const lines = block
      .split('\n')
      .map((line) => line.trim())
      .filter(
        (line) =>
          line &&
          !/^(CREATE|PRIMARY|CONSTRAINT|FOREIGN|UNIQUE|CHECK|\)|\/\*|--)/i.test(line)
      );

    for (const line of lines) {
      const colMatch = line.match(/^([a-z][a-z0-9_]*)\s+/i);
      if (!colMatch) continue;
      const colName = colMatch[1];
      assert.equal(
        forbiddenColumnRe.test(colName),
        false,
        `Forbidden raw PII/message column '${colName}' detected in ${table}`
      );
    }

    // All digest columns must enforce strict 64-hex lower-case SHA-256/HMAC check
    const digestCols = [...block.matchAll(/\b([a-z0-9_]+_digest)\s+TEXT\b/gi)].map((m) => m[1]);
    for (const dCol of digestCols) {
      const hexCheckRe = new RegExp(`${dCol}\\s*~\\s*'\\^\\[0-9a-f\\]\\{64\\}\\$'`, 'i');
      assert.match(block, hexCheckRe, `Digest column ${table}.${dCol} must enforce 64-hex regex CHECK`);
    }
  }
});

test('[V4-08H.2-PRE-06] Prior migrations 001_..031_ exist intact with zero edits', (t) => {
  const migDir = path.join(ROOT, 'db', 'migrations');
  const files = fs.readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort();
  const prior = files.filter((f) => /^(00[1-9]|0[12][0-9]|03[01])_/.test(f));
  assert.equal(prior.length, 31, `Expected all 31 prior migrations 001_..031_, found ${prior.length}`);
  assert.deepEqual(
    files.filter((f) => /^032_/.test(f)),
    ['032_v4_08h2_standby_callouts.sql']
  );

  if (fs.existsSync(path.join(ROOT, '.git'))) {
    const dirtyPrior = execFileSync(
      'git',
      ['status', '--porcelain', '--', ...prior.map((f) => `db/migrations/${f}`)],
      { cwd: ROOT, encoding: 'utf8' }
    ).trim();
    assert.equal(dirtyPrior, '', `Prior migrations 001_..031_ must have zero working-tree edits:\n${dirtyPrior}`);

    const ghBase = process.env.GITHUB_BASE_REF?.trim();
    if (ghBase && (!/^[A-Za-z0-9._/-]+$/.test(ghBase) || ghBase.includes('..'))) {
      assert.fail(`Invalid GITHUB_BASE_REF '${ghBase}'`);
    }
    const baseRef = ghBase
      ? execFileSync('git', ['merge-base', 'HEAD', `origin/${ghBase}`], {
          cwd: ROOT,
          encoding: 'utf8',
        }).trim()
      : 'HEAD~1';
    try {
      const committedDiff = execFileSync(
        'git',
        ['diff', '--name-only', baseRef, 'HEAD', '--', ...prior.map((f) => `db/migrations/${f}`)],
        { cwd: ROOT, encoding: 'utf8' }
      ).trim();
      assert.equal(
        committedDiff,
        '',
        `Prior migrations 001_..031_ must have zero committed edits vs ${baseRef}:\n${committedDiff}`
      );
    } catch (err) {
      if (ghBase || process.env.CI) {
        throw err;
      }
      t.diagnostic(`git diff vs ${baseRef} unavailable in shallow local history; verified working-tree clean.`);
    }
  } else {
    t.diagnostic('.git directory not present in local container workspace — verified 31 prior files 001_..031_ on disk; CI verifies git diff.');
  }
});
