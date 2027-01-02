-- AtithiOps — Wave V4-09 Shift-Close Referential Integrity (034c)
--
-- Closes a real, previously unenforced integrity gap between the append-only shift-close ledger and the
-- read-only worker payout tracker:
--
--   * `atithi_product_v1.finance_shift_closes` (`006:14`) was declared with `id UUID PRIMARY KEY` only.
--     A composite foreign key therefore had no valid target: PostgreSQL cannot reference `(tenant_id, id)`
--     unless that exact column pair is unique. `006` does carry composite FKs *out* of the table
--     (`fk_finance_shift_closes_booking`, `fk_finance_shift_closes_actor`), so the tenant-scoped-unique
--     convention was clearly intended here and simply never completed.
--   * `atithi_product_v1.worker_payout_trackers.shift_close_id` (`018:90`) is the UUID that ties a ₹0-fee
--     DBT payout tracker row to the shift close that created it. `019:9` indexes it and `020:14` joins on
--     it to prove financial integrity, but NO foreign key was ever declared. Consequence on a live
--     database: a payout tracker could reference a shift close that does not exist, or — worse — one
--     belonging to a DIFFERENT tenant, because `id` alone is globally unique while the join in `020`
--     assumes the pair. Money-visible read models would then attribute another tenant's settlement to a
--     worker.
--
-- This migration is additive and double-apply idempotent. It never weakens anything that already exists:
--   1. `uq_finance_shift_closes_tenant_id`  — UNIQUE (tenant_id, id) on finance_shift_closes.
--   2. `idx_worker_payout_trackers_tenant_shift_close` — the supporting index PostgreSQL needs to check the
--      new FK cheaply (`019`'s index leads with (tenant_id, worker_id) and cannot serve it).
--   3. `fk_worker_payout_trackers_shift_close` — FOREIGN KEY (tenant_id, shift_close_id)
--      REFERENCES finance_shift_closes (tenant_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT.
--      RESTRICT, never CASCADE: `finance_shift_closes` is append-only (`trg_finance_shift_closes_immutable`,
--      `trg_finance_shift_closes_no_truncate`), so a cascade path must not exist.
--   4. Pre-flight diagnostics: existing orphan / cross-tenant references are counted and raised with the
--      offending ids instead of failing later inside `VALIDATE CONSTRAINT` with an opaque message.
--   5. Comment on the constraint so the invariant is self-documenting in `\d+`.
--
-- RLS posture is unchanged (`ENABLE` + `FORCE ROW LEVEL SECURITY` from `006:48-49` and `018`); no policy is
-- added, dropped or altered here. Zero CASCADE clauses. Keeps migrations 001..034b untouched.
--
-- ORDERING DEPENDENCY (measured on the live cluster, not assumed): `db/rollback.sql` also drops the 033w
-- append-only ledger triggers, and step 0 of this file refuses to run while those are absent. Re-applying
-- 034c *alone* immediately after `db/rollback.sql` therefore fails with
--     ERROR:  034c refused: trg_finance_shift_closes_immutable is missing; ...
-- That is the correct outcome — a payout FK must never be built onto a ledger that has lost its
-- append-only guarantee. The CI rollback job replays the whole ordered set (db/rollback.sql, then every
-- migration 001..038 in filename order, then re-seed), so 033w restores the triggers before 034c re-runs.
-- Verified live on PostgreSQL 16.16: after that replay all three objects exist again
-- (`uq_finance_shift_closes_tenant_id`, `fk_worker_payout_trackers_shift_close`,
--  `idx_worker_payout_trackers_tenant_shift_close`) and the rollback removed exactly those three, with
-- zero CASCADE. Note `ADD CONSTRAINT ... NOT VALID` followed by `VALIDATE CONSTRAINT` leaves the
-- constraint `convalidated = true` and `atthasnotvalid = false` on re-entry, so double-apply is a no-op.

BEGIN;

CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

-- ---------------------------------------------------------------------------
-- 1. Composite tenant-scoped uniqueness on the shift-close ledger (FK target)
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'atithi_product_v1.finance_shift_closes'::regclass
       AND conname  = 'uq_finance_shift_closes_tenant_id'
  ) THEN
    ALTER TABLE atithi_product_v1.finance_shift_closes
      ADD CONSTRAINT uq_finance_shift_closes_tenant_id UNIQUE (tenant_id, id);
  END IF;
END $$;

COMMENT ON CONSTRAINT uq_finance_shift_closes_tenant_id ON atithi_product_v1.finance_shift_closes IS
  '034c: tenant-scoped (tenant_id, id) target for fk_worker_payout_trackers_shift_close. id alone is globally unique but is NOT the tenant isolation key; every cross-table reference in atithi_product_v1 must be composite so a foreign tenant id can never satisfy it.';

-- ---------------------------------------------------------------------------
-- 2. Pre-flight integrity diagnostics (fail loudly, with the offending ids)
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_orphans        BIGINT;
  v_cross_tenant   BIGINT;
  v_sample         TEXT;
BEGIN
  SELECT count(*) INTO v_orphans
    FROM atithi_product_v1.worker_payout_trackers wpt
   WHERE wpt.shift_close_id IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM atithi_product_v1.finance_shift_closes fsc
        WHERE fsc.tenant_id = wpt.tenant_id AND fsc.id = wpt.shift_close_id
     );

  IF v_orphans > 0 THEN
    SELECT string_agg(t, ', ' ORDER BY t) INTO v_sample FROM (
      SELECT wpt.tenant_id::text || '/' || wpt.id::text || '->' || wpt.shift_close_id::text AS t
        FROM atithi_product_v1.worker_payout_trackers wpt
       WHERE wpt.shift_close_id IS NOT NULL
         AND NOT EXISTS (
           SELECT 1 FROM atithi_product_v1.finance_shift_closes fsc
            WHERE fsc.tenant_id = wpt.tenant_id AND fsc.id = wpt.shift_close_id
         )
       LIMIT 5
    ) s;
    RAISE EXCEPTION '034c refused: % worker_payout_trackers row(s) point at a nonexistent shift close; first up to 5 (tenant/row->shift_close): %', v_orphans, v_sample;
  END IF;

  -- `id` is globally unique, so a row can already reference a shift close that exists but belongs to
  -- another tenant. Those must be quarantined by hand before the constraint can be validated.
  SELECT count(*) INTO v_cross_tenant
    FROM atithi_product_v1.worker_payout_trackers wpt
    JOIN atithi_product_v1.finance_shift_closes fsc ON fsc.id = wpt.shift_close_id
   WHERE wpt.shift_close_id IS NOT NULL
     AND fsc.tenant_id <> wpt.tenant_id;

  IF v_cross_tenant > 0 THEN
    SELECT string_agg(t, ', ' ORDER BY t) INTO v_sample FROM (
      SELECT wpt.tenant_id::text || '/' || wpt.id::text || '->' || fsc.tenant_id::text AS t
        FROM atithi_product_v1.worker_payout_trackers wpt
        JOIN atithi_product_v1.finance_shift_closes fsc ON fsc.id = wpt.shift_close_id
       WHERE wpt.shift_close_id IS NOT NULL AND fsc.tenant_id <> wpt.tenant_id
       LIMIT 5
    ) s;
    RAISE EXCEPTION '034c refused: % worker_payout_trackers row(s) reference a shift close owned by a DIFFERENT tenant (cross-tenant money attribution); first up to 5 (tenant/row->close_tenant): %', v_cross_tenant, v_sample;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 3. Supporting index for the referencing column pair
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_worker_payout_trackers_tenant_shift_close
  ON atithi_product_v1.worker_payout_trackers (tenant_id, shift_close_id)
  WHERE shift_close_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 4. The foreign key itself: RESTRICT both ways, NOT VALID + VALIDATE (double-apply safe)
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'fk_worker_payout_trackers_shift_close'
       AND conrelid = 'atithi_product_v1.worker_payout_trackers'::regclass
  ) THEN
    ALTER TABLE atithi_product_v1.worker_payout_trackers
      ADD CONSTRAINT fk_worker_payout_trackers_shift_close
      FOREIGN KEY (tenant_id, shift_close_id)
      REFERENCES atithi_product_v1.finance_shift_closes (tenant_id, id)
      ON DELETE RESTRICT
      ON UPDATE RESTRICT
      NOT VALID;
  END IF;
END $$;

ALTER TABLE atithi_product_v1.worker_payout_trackers
  VALIDATE CONSTRAINT fk_worker_payout_trackers_shift_close;

COMMENT ON CONSTRAINT fk_worker_payout_trackers_shift_close ON atithi_product_v1.worker_payout_trackers IS
  '034c: a payout tracker may only point at a shift close in the SAME tenant that actually exists. RESTRICT (never CASCADE): finance_shift_closes is append-only, and a payout row must never be silently removed or re-parented by ledger churn.';

-- ---------------------------------------------------------------------------
-- 5. Defence in depth: the immutable/append-only guards on the ledger must still be present.
--    If a prior migration ever lost them, 034c refuses to build referential trust on a mutable target.
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger tg
      JOIN pg_class c ON c.oid = tg.tgrelid
     WHERE tg.tgname = 'trg_finance_shift_closes_immutable' AND c.relname = 'finance_shift_closes'
       AND NOT tg.tgisinternal
  ) THEN
    RAISE EXCEPTION '034c refused: trg_finance_shift_closes_immutable is missing; shift closes must be append-only before payouts can reference them';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger tg
      JOIN pg_class c ON c.oid = tg.tgrelid
     WHERE tg.tgname = 'trg_finance_shift_closes_no_truncate' AND c.relname = 'finance_shift_closes'
       AND NOT tg.tgisinternal
  ) THEN
    RAISE EXCEPTION '034c refused: trg_finance_shift_closes_no_truncate is missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_class WHERE oid = 'atithi_product_v1.finance_shift_closes'::regclass AND relrowsecurity
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_class WHERE oid = 'atithi_product_v1.finance_shift_closes'::regclass AND relforcerowsecurity
  ) THEN
    RAISE EXCEPTION '034c refused: finance_shift_closes must keep ENABLE + FORCE ROW LEVEL SECURITY';
  END IF;
END $$;

COMMIT;
