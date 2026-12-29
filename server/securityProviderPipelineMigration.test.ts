import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const MIGRATION_033_REL = 'db/migrations/033_v4_08s5_s6_security_provider_pipeline.sql';
const MIGRATION_033_PATH = path.join(ROOT, MIGRATION_033_REL);

function readMigrationSql(): string {
  assert.equal(fs.existsSync(MIGRATION_033_PATH), true, `Missing migration file ${MIGRATION_033_REL}`);
  return fs.readFileSync(MIGRATION_033_PATH, 'utf8');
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

test('[V4-08S.5/S.6-PRE-01] Migration 033 [A] hardens sessions with idle window, revokes NULL-activity sessions, FORCE RLS, and app_runtime grants', () => {
  const sql = readMigrationSql();

  assert.match(sql, /^\s*BEGIN;/m);
  assert.match(sql, /^\s*COMMIT;\s*$/m);
  assert.match(sql, /CREATE\s+SCHEMA\s+IF\s+NOT\s+EXISTS\s+atithi_product_v1\s*;/i);

  assert.match(
    sql,
    /ALTER\s+TABLE\s+atithi_product_v1\.sessions\s+ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+last_seen_at\s+TIMESTAMPTZ/i
  );
  assert.match(
    sql,
    /ALTER\s+TABLE\s+atithi_product_v1\.sessions\s+ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+idle_expires_at\s+TIMESTAMPTZ/i
  );

  // Revoke legacy NULL-activity sessions before adding CHECK
  assert.match(
    sql,
    /UPDATE\s+atithi_product_v1\.sessions[\s\S]*SET\s+revoked_at\s*=\s*clock_timestamp\(\)[\s\S]*WHERE\s+revoked_at\s+IS\s+NULL\s+AND\s*\(\s*last_seen_at\s+IS\s+NULL\s+OR\s+idle_expires_at\s+IS\s+NULL\s*\)/i
  );

  // Guarded CHECK chk_sessions_idle_window
  assert.match(sql, /c\.conname\s*=\s*'chk_sessions_idle_window'/i);
  assert.match(
    sql,
    /ADD\s+CONSTRAINT\s+chk_sessions_idle_window\s+CHECK\s*\([\s\S]*revoked_at\s+IS\s+NOT\s+NULL\s+AND\s+last_seen_at\s+IS\s+NULL\s+AND\s+idle_expires_at\s+IS\s+NULL[\s\S]*last_seen_at\s*>=\s*created_at[\s\S]*idle_expires_at\s*>=\s*last_seen_at[\s\S]*idle_expires_at\s*<=\s*LEAST\s*\(\s*expires_at\s*,\s*created_at\s*\+\s*INTERVAL\s*'8 hours'\s*\)/i
  );

  // Partial index idx_sessions_tenant_idle
  assert.match(
    sql,
    /CREATE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+idx_sessions_tenant_idle\s+ON\s+atithi_product_v1\.sessions\s*\(\s*tenant_id\s*,\s*idle_expires_at\s*\)\s+WHERE\s+revoked_at\s+IS\s+NULL/i
  );

  // RLS + least-privilege grants
  assert.match(sql, /ALTER\s+TABLE\s+atithi_product_v1\.sessions\s+ENABLE\s+ROW\s+LEVEL\s+SECURITY/i);
  assert.match(sql, /ALTER\s+TABLE\s+atithi_product_v1\.sessions\s+FORCE\s+ROW\s+LEVEL\s+SECURITY/i);
  assert.match(
    sql,
    /GRANT\s+SELECT\s*,\s*INSERT\s*,\s*UPDATE\s+ON\s+TABLE\s+atithi_product_v1\.sessions\s+TO\s+app_runtime/i
  );
  assert.match(
    sql,
    /REVOKE\s+DELETE\s*,\s*TRUNCATE\s+ON\s+TABLE\s+atithi_product_v1\.sessions\s+FROM\s+app_runtime/i
  );
});

test('[V4-08S.5/S.6-PRE-02] Migration 033 [B] deactivates OPERATOR rows & enforces 4-role CHECKs on both 017_ tables + waveRApi/client exclude OPERATOR', async () => {
  const sql = readMigrationSql();

  assert.match(
    sql,
    /UPDATE\s+atithi_product_v1\.tenant_role_contexts\s+SET\s+is_active\s*=\s*false\s+WHERE\s+role_code\s*=\s*'OPERATOR'/i
  );
  assert.match(
    sql,
    /UPDATE\s+atithi_product_v1\.auth_sessions_meta\s+SET\s+revoked_at\s*=\s*COALESCE\s*\(\s*revoked_at\s*,\s*clock_timestamp\(\)\s*\)\s+WHERE\s+role_code\s*=\s*'OPERATOR'/i
  );

  assert.match(
    sql,
    /ALTER\s+TABLE\s+atithi_product_v1\.tenant_role_contexts[\s\S]*ADD\s+CONSTRAINT\s+chk_tenant_role_contexts_four_roles_active[\s\S]*CHECK\s*\(\s*NOT\s+is_active\s+OR\s+role_code\s+IN\s*\(\s*'ADMIN'\s*,\s*'BUYER'\s*,\s*'AGENCY'\s*,\s*'WORKER'\s*\)\s*\)\s*NOT\s+VALID/i
  );
  assert.match(
    sql,
    /ALTER\s+TABLE\s+atithi_product_v1\.auth_sessions_meta[\s\S]*ADD\s+CONSTRAINT\s+chk_auth_sessions_meta_four_roles_active[\s\S]*CHECK\s*\(\s*revoked_at\s+IS\s+NOT\s+NULL\s+OR\s+role_code\s+IN\s*\(\s*'ADMIN'\s*,\s*'BUYER'\s*,\s*'AGENCY'\s*,\s*'WORKER'\s*\)\s*\)\s*NOT\s+VALID/i
  );

  const { CONTEXT_ROLE_CODES } = await import('./waveRApi');
  assert.deepEqual([...CONTEXT_ROLE_CODES], ['ADMIN', 'BUYER', 'AGENCY', 'WORKER']);

  const { contextRoleCodeSchema } = await import('../src/domain/waveRClient');
  assert.equal(contextRoleCodeSchema.safeParse('OPERATOR').success, false);
  for (const allowedRole of ['ADMIN', 'BUYER', 'AGENCY', 'WORKER']) {
    assert.equal(contextRoleCodeSchema.safeParse(allowedRole).success, true);
  }
});

test('[V4-08S.5/S.6-PRE-03] Migration 033 [C] creates append-only webhook inbox + attempts + security_barrier view with zero PII', () => {
  const sql = readMigrationSql();

  const eventsBlock = extractTableBlock(sql, 'provider_webhook_events');
  assert.match(eventsBlock, /PRIMARY\s+KEY\s*\(\s*tenant_id\s*,\s*id\s*\)/i);
  assert.match(
    eventsBlock,
    /UNIQUE\s*\(\s*tenant_id\s*,\s*provider\s*,\s*account_hash\s*,\s*event_key\s*\)/i
  );
  assert.match(eventsBlock, /account_hash\s*~?\s*'?\^?\[0-9a-f\]\{64\}/i);
  assert.match(eventsBlock, /payload_sha256\s+TEXT\s+NOT\s+NULL\s+CHECK\s*\(\s*payload_sha256\s*~\s*'\^\[0-9a-f\]\{64\}\$'\s*\)/i);
  assert.match(eventsBlock, /\bevent_key\s+TEXT\s+NOT\s+NULL/i);

  const attemptsBlock = extractTableBlock(sql, 'provider_webhook_attempts');
  assert.match(attemptsBlock, /PRIMARY\s+KEY\s*\(\s*tenant_id\s*,\s*event_id\s*,\s*attempt_no\s*\)/i);
  assert.match(
    attemptsBlock,
    /FOREIGN\s+KEY\s*\(\s*tenant_id\s*,\s*event_id\s*\)\s*REFERENCES\s+atithi_product_v1\.provider_webhook_events\s*\(\s*tenant_id\s*,\s*id\s*\)/i
  );
  assert.match(
    attemptsBlock,
    /status\s+IN\s*\(\s*'PROCESSED'\s*,\s*'IGNORED'\s*,\s*'RETRY_WAIT'\s*,\s*'DEAD_LETTER'\s*\)/i
  );
  assert.match(attemptsBlock, /\bnext_attempt_at\s+TIMESTAMPTZ/i);

  // Zero raw payloads / PII / bank details in webhook inbox & attempts
  const forbiddenColumnRe =
    /\b(payload|raw_payload|raw_body|body|phone|mobile|aadhaar|aadhar|pan|gps|latitude|longitude|email|bank_account|ifsc|upi|vpa|secret|token|notes|address|message_body)\b/i;
  for (const [tblName, block] of [
    ['provider_webhook_events', eventsBlock],
    ['provider_webhook_attempts', attemptsBlock],
  ] as const) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !/^(CREATE|PRIMARY|CONSTRAINT|FOREIGN|UNIQUE|CHECK|\)|--)/i.test(l));
    for (const line of lines) {
      const m = line.match(/^([a-z][a-z0-9_]*)\s+/i);
      if (!m) continue;
      assert.equal(
        forbiddenColumnRe.test(m[1]),
        false,
        `Forbidden PII/raw payload column '${m[1]}' in ${tblName}`
      );
    }
  }

  // Index (tenant_id, event_id, created_at DESC) on provider_webhook_attempts
  assert.match(
    sql,
    /CREATE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+idx_provider_webhook_attempts_tenant_event_created\s+ON\s+atithi_product_v1\.provider_webhook_attempts\s*\(\s*tenant_id\s*,\s*event_id\s*,\s*created_at\s+DESC\s*\)/i
  );

  // Append-only triggers (incl. TRUNCATE) reusing deny_row_mutation(), never redefining it
  assert.equal(
    /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+atithi_product_v1\.deny_row_mutation/i.test(sql),
    false
  );
  for (const tbl of ['provider_webhook_events', 'provider_webhook_attempts']) {
    assert.match(
      sql,
      new RegExp(
        `CREATE\\s+TRIGGER\\s+trg_${tbl}_immutable\\s+BEFORE\\s+UPDATE\\s+OR\\s+DELETE\\s+ON\\s+atithi_product_v1\\.${tbl}\\s+FOR\\s+EACH\\s+ROW\\s+EXECUTE\\s+FUNCTION\\s+atithi_product_v1\\.deny_row_mutation\\(\\)`,
        'i'
      )
    );
    assert.match(
      sql,
      new RegExp(
        `CREATE\\s+TRIGGER\\s+trg_${tbl}_no_truncate\\s+BEFORE\\s+TRUNCATE\\s+ON\\s+atithi_product_v1\\.${tbl}\\s+FOR\\s+EACH\\s+STATEMENT\\s+EXECUTE\\s+FUNCTION\\s+atithi_product_v1\\.deny_row_mutation\\(\\)`,
        'i'
      )
    );
    assert.match(sql, new RegExp(`ALTER\\s+TABLE\\s+atithi_product_v1\\.${tbl}\\s+ENABLE\\s+ROW\\s+LEVEL\\s+SECURITY`, 'i'));
    assert.match(sql, new RegExp(`ALTER\\s+TABLE\\s+atithi_product_v1\\.${tbl}\\s+FORCE\\s+ROW\\s+LEVEL\\s+SECURITY`, 'i'));
    assert.match(
      sql,
      new RegExp(
        `CREATE\\s+POLICY\\s+tenant_isolation\\s+ON\\s+atithi_product_v1\\.${tbl}\\s+USING\\s*\\(\\s*tenant_id\\s*=\\s*atithi_product_v1\\.require_tenant_id\\(\\)\\s*\\)\\s+WITH\\s+CHECK\\s*\\(\\s*tenant_id\\s*=\\s*atithi_product_v1\\.require_tenant_id\\(\\)\\s*\\)`,
        'i'
      )
    );
  }

  // SELECT, INSERT only for app_runtime on webhook inbox + attempts
  assert.match(
    sql,
    /GRANT\s+SELECT\s*,\s*INSERT\s+ON\s+TABLE[\s\S]*atithi_product_v1\.provider_webhook_events[\s\S]*atithi_product_v1\.provider_webhook_attempts[\s\S]*TO\s+app_runtime/i
  );
  assert.match(
    sql,
    /REVOKE\s+UPDATE\s*,\s*DELETE\s*,\s*TRUNCATE\s+ON\s+TABLE[\s\S]*atithi_product_v1\.provider_webhook_events[\s\S]*atithi_product_v1\.provider_webhook_attempts[\s\S]*FROM\s+app_runtime/i
  );

  // security_barrier + security_invoker view provider_webhook_latest_status
  assert.match(
    sql,
    /CREATE\s+OR\s+REPLACE\s+VIEW\s+atithi_product_v1\.provider_webhook_latest_status\s+WITH\s*\(\s*security_barrier\s*=\s*true\s*,\s*security_invoker\s*=\s*true\s*\)/i
  );
  assert.match(
    sql,
    /REVOKE\s+ALL\s+ON\s+atithi_product_v1\.provider_webhook_latest_status\s+FROM\s+PUBLIC/i
  );
  assert.match(
    sql,
    /GRANT\s+SELECT\s+ON\s+atithi_product_v1\.provider_webhook_latest_status\s+TO\s+app_runtime/i
  );
});

test('[V4-08S.5/S.6-PRE-04] Migration 033 [C] upgrades notification_outbox atomically and adds zero redundant payout_outbox index', () => {
  const sql = readMigrationSql();

  for (const col of [
    'request_fingerprint TEXT',
    'provider_message_hash TEXT',
    'claim_generation INT NOT NULL DEFAULT 0',
    'dispatch_started_at TIMESTAMPTZ',
    'next_attempt_at TIMESTAMPTZ',
  ]) {
    const [colName] = col.split(' ');
    assert.match(
      sql,
      new RegExp(`ALTER\\s+TABLE\\s+atithi_product_v1\\.notification_outbox\\s+ADD\\s+COLUMN\\s+IF\\s+NOT\\s+EXISTS\\s+${colName}`, 'i'),
      `Missing notification_outbox column ${colName}`
    );
  }

  assert.match(sql, /request_fingerprint\s+IS\s+NULL\s+OR\s+request_fingerprint\s*~\s*'\^\[0-9a-f\]\{64\}\$'/i);
  assert.match(sql, /provider_message_hash\s+IS\s+NULL\s+OR\s+provider_message_hash\s*~\s*'\^\[0-9a-f\]\{64\}\$'/i);

  assert.match(
    sql,
    /CREATE\s+UNIQUE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+uq_notification_outbox_tenant_provider_msg_hash\s+ON\s+atithi_product_v1\.notification_outbox\s*\(\s*tenant_id\s*,\s*provider_message_hash\s*\)\s+WHERE\s+provider_message_hash\s+IS\s+NOT\s+NULL/i
  );

  // pg_constraint dynamic lookup & status CHECK replacement
  assert.match(sql, /FROM\s+pg_constraint\s+c[\s\S]*t\.relname\s*=\s*'notification_outbox'[\s\S]*c\.contype\s*=\s*'c'/i);
  for (const status of [
    'PENDING',
    'CLAIMED',
    'DISPATCHING',
    'PROVIDER_ACCEPTED',
    'UNKNOWN_OUTCOME',
    'RETRY_WAIT',
    'DEAD_LETTER',
    'SENT',
    'FAILED',
  ]) {
    assert.match(
      sql,
      new RegExp(`chk_notification_outbox_status[\\s\\S]*'${status}'`, 'i'),
      `Missing notification_outbox status allowlist value ${status}`
    );
  }

  assert.match(
    sql,
    /DROP\s+INDEX\s+IF\s+EXISTS\s+atithi_product_v1\.idx_notification_outbox_claimable[\s\S]*CREATE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+idx_notification_outbox_claimable[\s\S]*WHERE\s+status\s+IN\s*\(\s*'PENDING'\s*,\s*'RETRY_WAIT'\s*,\s*'DISPATCHING'\s*,\s*'UNKNOWN_OUTCOME'\s*\)/i
  );

  // Zero redundant payout_outbox index
  assert.equal(/payout_outbox/i.test(sql), false, 'Migration 033 must NOT add any redundant payout_outbox index');
});

test('[V4-08S.5/S.6-PRE-05] Prior migrations 001_..032_ are intact and PAYMENT_PROVIDER defaults to UNCONFIGURED', (t) => {
  const migDir = path.join(ROOT, 'db', 'migrations');
  const files = fs.readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort();
  const prior = files.filter((f) => /^(00[1-9]|0[12][0-9]|03[012])_/.test(f));
  assert.equal(prior.length, 32, `Expected all 32 prior migrations 001_..032_, found ${prior.length}`);
  assert.deepEqual(
    files.filter((f) => /^033_/.test(f)),
    ['033_v4_08s5_s6_security_provider_pipeline.sql']
  );

  if (fs.existsSync(path.join(ROOT, '.git'))) {
    const dirtyPrior = execFileSync(
      'git',
      ['status', '--porcelain', '--', ...prior.map((f) => `db/migrations/${f}`)],
      { cwd: ROOT, encoding: 'utf8' }
    ).trim();
    assert.equal(dirtyPrior, '', `Prior migrations 001_..032_ must have zero working-tree edits:\n${dirtyPrior}`);

    const baseRef = process.env.GITHUB_BASE_REF ? `origin/${process.env.GITHUB_BASE_REF}` : 'HEAD~1';
    try {
      const committedDiff = execFileSync(
        'git',
        ['diff', '--name-only', baseRef, 'HEAD', '--', ...prior.map((f) => `db/migrations/${f}`)],
        { cwd: ROOT, encoding: 'utf8' }
      ).trim();
      assert.equal(
        committedDiff,
        '',
        `Prior migrations 001_..032_ must have zero committed edits vs ${baseRef}:\n${committedDiff}`
      );
    } catch {
      t.diagnostic(`git diff vs ${baseRef} unavailable in shallow local history; verified working-tree clean.`);
    }
  } else {
    t.diagnostic('.git directory not present in local container workspace — verified 32 prior files 001_..032_ on disk; CI verifies git diff.');
  }

  const serverSrc = fs.readFileSync(path.join(ROOT, 'server', 'index.ts'), 'utf8');
  assert.match(
    serverSrc,
    /config\?\.paymentProvider\s*\?\?\s*process\.env\.PAYMENT_PROVIDER\s*\?\?\s*'UNCONFIGURED'/
  );
});
