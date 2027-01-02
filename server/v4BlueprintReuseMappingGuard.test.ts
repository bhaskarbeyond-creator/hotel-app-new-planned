// [V4-BPM-T10] Blueprint reuse-table mapping guard + waveCBatch2Api queue index guard.
//
// Decision recorded by this suite (turn 10):
//   The four blueprint reuse tables are NOT created. Each has a wired, existing
//   equivalent in the live schema, so creating the canonical name would duplicate
//   a table that server routes already read and write:
//     shift_closes        -> atithi_product_v1.finance_shift_closes
//     worker_availability -> atithi_product_v1.worker_availability_events
//     ledger_entries      -> atithi_v14.journal_entries / journal_lines (+ service_credit_ledger)
//     compliance_reviews  -> per-subject review tables (agency_compliance_doc_reviews,
//                            worker_kyc_docs, specialist_licences)
//   If any canonical name appears in a migration, this suite fails so the change is
//   a deliberate, reviewed remap rather than a silent duplicate.
//
// Static checks run everywhere. The live catalogue check needs DATABASE_URL (PG16)
// and is skipped otherwise.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const ROOT = process.cwd();
const MIG_DIR = path.join(ROOT, 'db', 'migrations');
const SLICE_DIR = path.join(ROOT, 'db', 'migration-slices');
const QUEUE_API = path.join(ROOT, 'server', 'waveCBatch2Api.ts');
const MIG_033N = path.join(MIG_DIR, '033n_wave_c_batch2_tables.sql');

const CANONICAL_BLUEPRINT_TABLES = [
  'shift_closes',
  'worker_availability',
  'ledger_entries',
  'compliance_reviews',
] as const;

// Catalogue reads need the owner role (app_runtime lacks USAGE on atithi_v14).
const DATABASE_URL = (process.env.MIGRATION_DATABASE_URL?.trim() || process.env.DATABASE_URL?.trim()) ?? '';
const liveSkip = DATABASE_URL ? false : 'MIGRATION_DATABASE_URL or DATABASE_URL not set (requires live PG16)';

function sqlFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .map((f) => path.join(dir, f));
}

function stripSqlComments(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, '');
}

test('[V4-BPM-T10-R1] no migration or slice creates a canonical blueprint reuse table name', () => {
  const offenders: string[] = [];
  for (const file of [...sqlFiles(MIG_DIR), ...sqlFiles(SLICE_DIR)]) {
    const body = stripSqlComments(fs.readFileSync(file, 'utf8'));
    for (const table of CANONICAL_BLUEPRINT_TABLES) {
      const re = new RegExp(
        String.raw`CREATE\s+TABLE\s+(IF\s+NOT\s+EXISTS\s+)?((atithi_product_v1|atithi_v14|public)\.)?${table}\b`,
        'i',
      );
      if (re.test(body)) offenders.push(`${path.basename(file)} -> ${table}`);
    }
  }
  assert.deepEqual(offenders, [], `canonical blueprint name created; remap instead of duplicating: ${offenders.join(', ')}`);
});

test('[V4-BPM-T10-R2] the verified equivalent tables are still defined by migrations', () => {
  const all = [...sqlFiles(MIG_DIR), ...sqlFiles(SLICE_DIR)].map((f) => stripSqlComments(fs.readFileSync(f, 'utf8'))).join('\n');
  const required = [
    'atithi_product_v1.finance_shift_closes',
    'atithi_product_v1.worker_availability_events',
    'atithi_v14.journal_entries',
    'atithi_v14.journal_lines',
    'atithi_product_v1.service_credit_ledger',
    'atithi_product_v1.agency_compliance_doc_reviews',
    'atithi_product_v1.worker_kyc_docs',
    'atithi_product_v1.specialist_licences',
  ];
  const missing = required.filter((name) => {
    const bare = name.split('.')[1];
    return !new RegExp(String.raw`CREATE\s+TABLE\s+(IF\s+NOT\s+EXISTS\s+)?((atithi_product_v1|atithi_v14|public)\.)?${bare}\b`, 'i').test(all);
  });
  assert.deepEqual(missing, [], `verified mapping target no longer defined: ${missing.join(', ')}`);
});

test('[V4-BPM-T10-R3] queue keyset ORDER BY and cursor match the composite index column order', () => {
  const src = fs.readFileSync(QUEUE_API, 'utf8');
  assert.match(src, /const QUEUE_ORDER_SQL = ' ORDER BY p\.created_at DESC,p\.id DESC';/, 'keyset ORDER BY changed');
  assert.match(src, /const QUEUE_CURSOR_SQL = ' AND \(p\.created_at,p\.id\)<\(\$3::timestamptz,\$4::uuid\)';/, 'keyset cursor predicate changed');
  const idx = fs.readFileSync(MIG_033N, 'utf8');
  assert.match(
    idx,
    /CREATE INDEX IF NOT EXISTS wave_c_review_dest ON atithi_product_v1\.wave_c_review_proposals\(tenant_id,destination_id,created_at,id\);/,
    'wave_c_review_dest composite index (tenant_id, destination_id, created_at, id) missing or changed',
  );
});

test('[V4-BPM-T10-R4] migration count is unchanged (no 034c added without an index gap)', () => {
  const count = sqlFiles(MIG_DIR).length;
  // 63 = the previous 62 plus 034c_finance_shift_close_integrity.sql.
  // 64 adds the tenant-scoped canonical UTR unique-index migration.
  // 65 adds 034e_payout_outbox_pending_reconciliation.sql (0847207 lineage): it creates
  // payout_worker_pending_reconciliation with tenant_id + ENABLE/FORCE RLS + policies, so it owes new
  // RLS coverage (covered by V4-MGL-R8 below) and it passes verifyMigrationSetAndRollback (MIG-GUARD-08)
  // with no gap, no CASCADE and no rollback-order violation. Count raised by exactly one, guards intact.
  assert.equal(count, 65, `expected 65 migrations, found ${count}`);
  assert.equal(fs.existsSync(path.join(MIG_DIR, '034c_wave_c_queue_indexes.sql')), false);
});

test('[V4-BPM-T10-R5] live catalogue: canonical names absent and queue index present', { skip: liveSkip }, async () => {
  const require = createRequire(import.meta.url);
  const pg = require('pg') as typeof import('pg');
  const client = new pg.Client({ connectionString: DATABASE_URL });
  await client.connect();
  try {
    for (const table of CANONICAL_BLUEPRINT_TABLES) {
      for (const schema of ['atithi_product_v1', 'atithi_v14']) {
        const r = await client.query<{ r: string | null }>('SELECT to_regclass($1) AS r', [`${schema}.${table}`]);
        assert.equal(r.rows[0].r, null, `${schema}.${table} exists live; remap decision must be revisited`);
      }
    }
    const ix = await client.query<{ indexdef: string }>(
      "SELECT indexdef FROM pg_indexes WHERE schemaname='atithi_product_v1' AND indexname='wave_c_review_dest'",
    );
    assert.equal(ix.rows.length, 1, 'wave_c_review_dest index missing live');
    assert.match(ix.rows[0].indexdef, /\(tenant_id, destination_id, created_at, id\)/);
  } finally {
    await client.end();
  }
});
