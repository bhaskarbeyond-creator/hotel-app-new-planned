-- 034e_payout_outbox_pending_reconciliation.sql
--
-- Fixes P0 funds-reconciliation defect:
--   When a payout provider accepts a payout and returns status = 'PENDING' (normal IMPS/NEFT processing),
--   payoutWorker.ts previously quarantined the row to immutable 'DEAD_LETTER', which caused PostgreSQL trigger
--   enforcements in 001_atithi_v14.sql (OLD.status IN ('SUCCEEDED', 'DEAD_LETTER')) to REJECT genuine later
--   payout.processed settlement webhooks.
--
-- Design:
--   * Adds non-terminal status 'PENDING_RECONCILIATION' to atithi_v14.payout_outbox.status CHECK constraint.
--   * 'SUCCEEDED' and 'DEAD_LETTER' remain 100% immutable (zero weakening of audit/terminal triggers).
--   * 'PENDING_RECONCILIATION' is NOT claimed for redispatch by claimNextPayoutBatch (zero double-payout risk).
--   * Genuine later webhooks (server/webhooks.ts: status NOT IN ('SUCCEEDED', 'DEAD_LETTER')) settle it forward.
--   * Strictly additive, idempotent, no destructive table drops, no cascading deletes.

DO $$
DECLARE
  v_conname TEXT;
  v_condef  TEXT;
BEGIN
  SELECT c.conname, pg_get_constraintdef(c.oid)
    INTO v_conname, v_condef
  FROM pg_constraint c
  JOIN pg_class t ON t.oid = c.conrelid
  JOIN pg_namespace n ON n.oid = t.relnamespace
  WHERE n.nspname = 'atithi_v14'
    AND t.relname = 'payout_outbox'
    AND c.contype = 'c'
    AND pg_get_constraintdef(c.oid) LIKE '%DEAD_LETTER%'
    AND pg_get_constraintdef(c.oid) LIKE '%RETRY_WAIT%'
  LIMIT 1;

  IF v_conname IS NULL THEN
    RAISE EXCEPTION 'Expected status CHECK constraint on atithi_v14.payout_outbox not found';
  END IF;

  IF v_condef NOT LIKE '%PENDING_RECONCILIATION%' THEN
    EXECUTE format('ALTER TABLE atithi_v14.payout_outbox DROP CONSTRAINT %I', v_conname);
    EXECUTE format(
      'ALTER TABLE atithi_v14.payout_outbox ADD CONSTRAINT %I CHECK (status IN (''PENDING'',''DISPATCHING'',''RETRY_WAIT'',''PENDING_RECONCILIATION'',''SUCCEEDED'',''DEAD_LETTER''))',
      v_conname
    );
  END IF;
END $$;
