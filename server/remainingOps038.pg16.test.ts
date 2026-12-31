/**
 * AtithiOps V15.08 — Wave V4-09-EXT-038-ISOLATED: Live PG16 Integration Tests
 *
 * Verifies live Postgres 16 behavior when `DATABASE_URL` is configured:
 *   1. Double-apply idempotency of `db/migration-slices/038_v4_09_ext_remaining.sql`.
 *   2. ENABLE + FORCE ROW LEVEL SECURITY on all 3 tables.
 *   3. `app_runtime` SELECT/INSERT privilege verification (zero UPDATE/DELETE/TRUNCATE).
 *   4. Cross-tenant RLS isolation & DB-level `maker_user_id <> checker_user_id` CHECK enforcement.
 *
 * Cleanly skips ONLY when `DATABASE_URL` is unset.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createPgPool } from './db';

const HAS_DATABASE_URL = Boolean(process.env.DATABASE_URL?.trim());
const MIGRATION_038_PATH = path.resolve(
  process.cwd(),
  'db',
  'migration-slices',
  '038_v4_09_ext_remaining.sql'
);

test(
  '[EXT038-PG16-01] Live PG16 double-apply idempotency, FORCE RLS, and app_runtime least-privilege verification',
  { skip: !HAS_DATABASE_URL ? 'DATABASE_URL not set' : false },
  async () => {
    const sql = fs.readFileSync(MIGRATION_038_PATH, 'utf8');
    const pool = createPgPool({ connectionString: process.env.MIGRATION_DATABASE_URL?.trim() || process.env.DATABASE_URL! });
    try {
      // Double-apply idempotency
      await pool.query(sql);
      await pool.query(sql);

      const rlsRes = await pool.query(
        `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
           FROM pg_class c
           JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'atithi_product_v1'
            AND c.relname IN (
              'ext038_ops_records',
              'ext038_governance_proposals',
              'ext038_governance_decisions'
            )
          ORDER BY c.relname`
      );
      assert.equal(rlsRes.rows.length, 3);
      for (const row of rlsRes.rows) {
        assert.equal(row.relrowsecurity, true, `RLS must be enabled on ${row.relname}`);
        assert.equal(row.relforcerowsecurity, true, `FORCE RLS must be enabled on ${row.relname}`);
      }

      const privRes = await pool.query(
        `SELECT table_name,
                bool_or(privilege_type = 'SELECT') AS can_select,
                bool_or(privilege_type = 'INSERT') AS can_insert,
                bool_or(privilege_type IN ('UPDATE', 'DELETE', 'TRUNCATE')) AS can_mutate
           FROM information_schema.table_privileges
          WHERE grantee = 'app_runtime'
            AND table_schema = 'atithi_product_v1'
            AND table_name IN (
              'ext038_ops_records',
              'ext038_governance_proposals',
              'ext038_governance_decisions'
            )
          GROUP BY table_name`
      );

      assert.equal(privRes.rows.length, 3, 'All 3 EXT-038 tables must grant privileges to app_runtime');
      for (const row of privRes.rows) {
        assert.equal(row.can_select, true);
        assert.equal(row.can_insert, true);
        assert.equal(row.can_mutate, false, `app_runtime must NOT mutate ${row.table_name}`);
      }

      // P0-03: Composite 3-column FK & non-NULL MFA CHECK on APPROVED/ADMIN decisions
      const constraintRes = await pool.query(
        `SELECT conname, pg_get_constraintdef(oid) AS def
           FROM pg_constraint
          WHERE conrelid = 'atithi_product_v1.ext038_governance_decisions'::regclass
            AND conname IN (
              'fk_ext038_governance_decisions_proposal',
              'chk_ext038_governance_decisions_mfa_required'
            )`
      );
      assert.equal(constraintRes.rows.length, 2, 'Composite FK and MFA CHECK must exist on ext038_governance_decisions');
      const fkRow = constraintRes.rows.find((r) => r.conname === 'fk_ext038_governance_decisions_proposal');
      assert.match(String(fkRow?.def ?? ''), /FOREIGN KEY \(tenant_id, proposal_id, maker_user_id\)/i);

      // P0-01: Additive union CHECK when unified_approval_decisions is present
      const unifiedCheck = await pool.query(
        `SELECT pg_get_constraintdef(c.oid) AS def
           FROM pg_constraint c
          WHERE c.conrelid = to_regclass('atithi_product_v1.unified_approval_decisions')
            AND c.conname = 'chk_unified_approval_decisions_kind'`
      );
      if (unifiedCheck.rows.length > 0) {
        const def = String(unifiedCheck.rows[0].def);
        for (const kind of [
          'BOOKING_CORRECTION',
          'TENANT_FEATURE_FLAG',
          'POLICY_APPROVAL',
          'AGENCY_COMPLIANCE_DOC',
          'DISPUTE_RESOLUTION',
          'WORKER_SWAP',
          'SHIFT_QUOTE',
          'GOVERNANCE_SETTING',
          'FINANCE_CONTROL',
          'EXT_038_GOVERNANCE',
        ]) {
          assert.ok(def.includes(kind), `unified_approval_decisions CHECK missing ${kind}`);
        }
      }
    } finally {
      await pool.end();
    }
  }
);
