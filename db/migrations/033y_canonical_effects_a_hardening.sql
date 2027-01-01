-- AtithiOps V15.08 — Wave C Canonical Effects (A) HARDENING (P0-2 / P0-3 / P1-1)
-- Additive, double-apply idempotent hardening for 033w. 033w itself is NOT modified.
--
-- Closes three audit findings:
--   [P0-1] Idempotency-Key reservation: every maker/checker request table gains
--          `idempotency_key_hash` + a partial UNIQUE (tenant_id, idempotency_key_hash), so a
--          concurrent retry storm can never create two canonical requests under one key.
--   [P0-2] Direct `UPDATE ... SET status='APPROVED'` forgery by `app_runtime`:
--          `wave_c_guard_request_insert()` forces new rows to be SUBMITTED with no decider, and
--          `wave_c_guard_request_decision()` only permits SUBMITTED -> APPROVED/REJECTED when
--          (a) material columns are untouched, (b) row_version advances by exactly 1,
--          (c) a matching hash-chained audit row for THIS target/version/event/checker already
--              exists, and (d) that audit row carries an MFA grant hash (and, when the grant row
--              exists in `admin_step_up_grants`, it must be consumed inside its 5-minute window).
--   [P0-3] Unkeyed chain + synthesizable effects:
--          `wave_c_canonical_audit_chain` gains `entry_hmac`, `hmac_key_id` and `request_sha256`;
--          `wave_c_guard_audit_insert()` rejects chain rows without an out-of-DB keyed HMAC, and
--          `wave_c_guard_effect_linkage()` only accepts effects that reference an APPROVED chain
--          row for the same workflow/request/version.
--
-- Keeps `atithi_product_v1.require_tenant_id()` / `deny_row_mutation()` and every prior migration
-- (001..033w) untouched. No DELETE/TRUNCATE is granted to `app_runtime` anywhere in this file.
-- Safe to apply repeatedly on empty or populated databases.

BEGIN;

CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

-- ============================================================================
-- [1] Idempotency reservation + tamper commitment columns on the six request tables
-- ============================================================================
ALTER TABLE atithi_product_v1.wave_c_rate_card_requests
  ADD COLUMN IF NOT EXISTS idempotency_key_hash TEXT NULL,
  ADD COLUMN IF NOT EXISTS request_sha256 TEXT NULL;
ALTER TABLE atithi_product_v1.wave_c_credit_limit_requests
  ADD COLUMN IF NOT EXISTS idempotency_key_hash TEXT NULL,
  ADD COLUMN IF NOT EXISTS request_sha256 TEXT NULL;
ALTER TABLE atithi_product_v1.wave_c_payout_release_requests
  ADD COLUMN IF NOT EXISTS idempotency_key_hash TEXT NULL,
  ADD COLUMN IF NOT EXISTS request_sha256 TEXT NULL;
ALTER TABLE atithi_product_v1.wave_c_waiver_requests
  ADD COLUMN IF NOT EXISTS idempotency_key_hash TEXT NULL,
  ADD COLUMN IF NOT EXISTS request_sha256 TEXT NULL;
ALTER TABLE atithi_product_v1.wave_c_early_release_requests
  ADD COLUMN IF NOT EXISTS idempotency_key_hash TEXT NULL,
  ADD COLUMN IF NOT EXISTS request_sha256 TEXT NULL;
ALTER TABLE atithi_product_v1.wave_c_break_rule_requests
  ADD COLUMN IF NOT EXISTS idempotency_key_hash TEXT NULL,
  ADD COLUMN IF NOT EXISTS request_sha256 TEXT NULL;

DO $$
DECLARE
  v RECORD;
BEGIN
  FOR v IN
    SELECT * FROM (VALUES
      ('wave_c_rate_card_requests', 'chk_wave_c_rate_card_requests_idem_hash',
       'chk_wave_c_rate_card_requests_request_sha'),
      ('wave_c_credit_limit_requests', 'chk_wave_c_credit_limit_requests_idem_hash',
       'chk_wave_c_credit_limit_requests_request_sha'),
      ('wave_c_payout_release_requests', 'chk_wave_c_payout_release_requests_idem_hash',
       'chk_wave_c_payout_release_requests_request_sha'),
      ('wave_c_waiver_requests', 'chk_wave_c_waiver_requests_idem_hash',
       'chk_wave_c_waiver_requests_request_sha'),
      ('wave_c_early_release_requests', 'chk_wave_c_early_release_requests_idem_hash',
       'chk_wave_c_early_release_requests_request_sha'),
      ('wave_c_break_rule_requests', 'chk_wave_c_break_rule_requests_idem_hash',
       'chk_wave_c_break_rule_requests_request_sha')
    ) AS t(tbl, idem_ck, sha_ck)
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint c
        JOIN pg_class t2 ON t2.oid = c.conrelid
        JOIN pg_namespace n ON n.oid = t2.relnamespace
       WHERE n.nspname = 'atithi_product_v1' AND t2.relname = v.tbl AND c.conname = v.idem_ck
    ) THEN
      EXECUTE format(
        'ALTER TABLE atithi_product_v1.%I ADD CONSTRAINT %I CHECK (idempotency_key_hash IS NULL OR idempotency_key_hash COLLATE "C" ~ ''^[0-9a-f]{64}$'')',
        v.tbl, v.idem_ck);
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint c
        JOIN pg_class t2 ON t2.oid = c.conrelid
        JOIN pg_namespace n ON n.oid = t2.relnamespace
       WHERE n.nspname = 'atithi_product_v1' AND t2.relname = v.tbl AND c.conname = v.sha_ck
    ) THEN
      EXECUTE format(
        'ALTER TABLE atithi_product_v1.%I ADD CONSTRAINT %I CHECK (request_sha256 IS NULL OR request_sha256 COLLATE "C" ~ ''^[0-9a-f]{64}$'')',
        v.tbl, v.sha_ck);
    END IF;
  END LOOP;
END $$;

-- Partial UNIQUE: the authoritative Idempotency-Key reservation for every workflow.
CREATE UNIQUE INDEX IF NOT EXISTS uq_wave_c_rate_card_requests_idempotency_key_hash
  ON atithi_product_v1.wave_c_rate_card_requests (tenant_id, idempotency_key_hash)
  WHERE idempotency_key_hash IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_wave_c_credit_limit_requests_idempotency_key_hash
  ON atithi_product_v1.wave_c_credit_limit_requests (tenant_id, idempotency_key_hash)
  WHERE idempotency_key_hash IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_wave_c_payout_release_requests_idempotency_key_hash
  ON atithi_product_v1.wave_c_payout_release_requests (tenant_id, idempotency_key_hash)
  WHERE idempotency_key_hash IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_wave_c_waiver_requests_idempotency_key_hash
  ON atithi_product_v1.wave_c_waiver_requests (tenant_id, idempotency_key_hash)
  WHERE idempotency_key_hash IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_wave_c_early_release_requests_idempotency_key_hash
  ON atithi_product_v1.wave_c_early_release_requests (tenant_id, idempotency_key_hash)
  WHERE idempotency_key_hash IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_wave_c_break_rule_requests_idempotency_key_hash
  ON atithi_product_v1.wave_c_break_rule_requests (tenant_id, idempotency_key_hash)
  WHERE idempotency_key_hash IS NOT NULL;

-- ============================================================================
-- [2] Keyed HMAC + tamper commitment on the hash-chained audit ledger
-- ============================================================================
ALTER TABLE atithi_product_v1.wave_c_canonical_audit_chain
  ADD COLUMN IF NOT EXISTS request_sha256 TEXT NULL,
  ADD COLUMN IF NOT EXISTS entry_hmac TEXT NULL,
  ADD COLUMN IF NOT EXISTS hmac_key_id TEXT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'atithi_product_v1'
       AND t.relname = 'wave_c_canonical_audit_chain'
       AND c.conname = 'chk_wave_c_canonical_audit_chain_hmac_hex'
  ) THEN
    ALTER TABLE atithi_product_v1.wave_c_canonical_audit_chain
      ADD CONSTRAINT chk_wave_c_canonical_audit_chain_hmac_hex
      CHECK (
        (entry_hmac IS NULL OR entry_hmac COLLATE "C" ~ '^[0-9a-f]{64}$')
        AND (hmac_key_id IS NULL OR hmac_key_id COLLATE "C" ~ '^[a-z0-9_-]{2,32}$')
        AND (request_sha256 IS NULL OR request_sha256 COLLATE "C" ~ '^[0-9a-f]{64}$')
        AND ((entry_hmac IS NULL) = (hmac_key_id IS NULL))
      );
  END IF;
END $$;

-- Every NEW chain row must carry an out-of-DB keyed HMAC and the request commitment.
-- (Legacy rows written before this migration stay readable; they simply fail keyed verification.)
CREATE OR REPLACE FUNCTION atithi_product_v1.wave_c_guard_audit_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, atithi_product_v1 AS $$
BEGIN
  IF NEW.entry_hmac IS NULL OR NEW.hmac_key_id IS NULL THEN
    RAISE EXCEPTION 'WAVE_C_AUDIT_HMAC_REQUIRED'
      USING ERRCODE = '42501', CONSTRAINT = 'chk_wave_c_canonical_audit_chain_hmac_hex';
  END IF;
  IF NEW.request_sha256 IS NULL THEN
    RAISE EXCEPTION 'WAVE_C_AUDIT_REQUEST_COMMITMENT_REQUIRED'
      USING ERRCODE = '42501', CONSTRAINT = 'chk_wave_c_canonical_audit_chain_request_sha';
  END IF;
  IF NEW.checker_user_id IS NOT NULL AND NEW.checker_user_id = NEW.maker_user_id THEN
    RAISE EXCEPTION 'WAVE_C_AUDIT_SELF_APPROVAL_FORBIDDEN'
      USING ERRCODE = '42501', CONSTRAINT = 'chk_wave_c_canonical_audit_chain_no_self';
  END IF;
  IF NEW.seq > 1 AND NOT EXISTS (
    SELECT 1 FROM atithi_product_v1.wave_c_canonical_audit_chain c
     WHERE c.tenant_id = NEW.tenant_id AND c.seq = NEW.seq - 1 AND c.entry_hash = NEW.prev_hash
  ) THEN
    RAISE EXCEPTION 'WAVE_C_AUDIT_CHAIN_BROKEN'
      USING ERRCODE = '23514', CONSTRAINT = 'chk_wave_c_canonical_audit_chain_linkage';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION atithi_product_v1.wave_c_guard_audit_insert() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_wave_c_audit_insert_guard ON atithi_product_v1.wave_c_canonical_audit_chain;
CREATE TRIGGER trg_wave_c_audit_insert_guard
  BEFORE INSERT ON atithi_product_v1.wave_c_canonical_audit_chain
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.wave_c_guard_audit_insert();

-- ============================================================================
-- [2b] Effect ledger may only reference an APPROVED chain row for the same target
-- ============================================================================
CREATE OR REPLACE FUNCTION atithi_product_v1.wave_c_guard_effect_linkage()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, atithi_product_v1 AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM atithi_product_v1.wave_c_canonical_audit_chain c
     WHERE c.tenant_id = NEW.tenant_id
       AND c.seq = NEW.audit_seq
       AND c.event = 'APPROVED'
       AND c.workflow = NEW.workflow
       AND c.target_id = NEW.request_id
       AND c.target_version = NEW.target_version
  ) THEN
    RAISE EXCEPTION 'WAVE_C_EFFECT_WITHOUT_APPROVED_AUDIT'
      USING ERRCODE = '23514', CONSTRAINT = 'fk_wave_c_canonical_effects_audit_seq';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION atithi_product_v1.wave_c_guard_effect_linkage() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_wave_c_effect_linkage ON atithi_product_v1.wave_c_canonical_effects;
CREATE TRIGGER trg_wave_c_effect_linkage
  BEFORE INSERT ON atithi_product_v1.wave_c_canonical_effects
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.wave_c_guard_effect_linkage();

-- ============================================================================
-- [2c] Request tables: no pre-approved INSERT, no forged UPDATE
-- ============================================================================
CREATE OR REPLACE FUNCTION atithi_product_v1.wave_c_guard_request_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, atithi_product_v1 AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM 'SUBMITTED'
     OR NEW.decided_by_user_id IS NOT NULL
     OR NEW.decided_at IS NOT NULL
     OR NEW.row_version IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'WAVE_C_REQUEST_MUST_START_SUBMITTED'
      USING ERRCODE = '23514', CONSTRAINT = 'chk_wave_c_request_insert_state';
  END IF;
  IF NEW.idempotency_key_hash IS NULL OR NEW.request_sha256 IS NULL THEN
    RAISE EXCEPTION 'WAVE_C_REQUEST_IDEMPOTENCY_KEY_REQUIRED'
      USING ERRCODE = '42501', CONSTRAINT = 'chk_wave_c_request_idempotency_reservation';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION atithi_product_v1.wave_c_guard_request_insert() FROM PUBLIC;

CREATE OR REPLACE FUNCTION atithi_product_v1.wave_c_guard_request_decision()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, atithi_product_v1 AS $$
DECLARE
  v_workflow TEXT := TG_ARGV[0];
  v_chain    RECORD;
  v_grant    RECORD;
BEGIN
  -- (a) Material columns are frozen: only the decision quartet may change.
  IF (to_jsonb(NEW) - ARRAY['status', 'decided_by_user_id', 'decided_at', 'row_version'])
     IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['status', 'decided_by_user_id', 'decided_at', 'row_version']) THEN
    RAISE EXCEPTION 'WAVE_C_REQUEST_MATERIAL_FROZEN'
      USING ERRCODE = '23514', CONSTRAINT = 'chk_wave_c_request_material_frozen';
  END IF;

  -- (b) One-way state machine with mandatory CAS step.
  IF OLD.status <> 'SUBMITTED' THEN
    RAISE EXCEPTION 'WAVE_C_REQUEST_ALREADY_DECIDED'
      USING ERRCODE = '23514', CONSTRAINT = 'chk_wave_c_request_transition';
  END IF;
  IF NEW.status NOT IN ('APPROVED', 'REJECTED') THEN
    RAISE EXCEPTION 'WAVE_C_REQUEST_INVALID_TRANSITION'
      USING ERRCODE = '23514', CONSTRAINT = 'chk_wave_c_request_transition';
  END IF;
  IF NEW.row_version IS DISTINCT FROM OLD.row_version + 1 THEN
    RAISE EXCEPTION 'WAVE_C_REQUEST_CAS_REQUIRED'
      USING ERRCODE = '23514', CONSTRAINT = 'chk_wave_c_request_transition';
  END IF;
  IF NEW.decided_by_user_id IS NULL OR NEW.decided_at IS NULL THEN
    RAISE EXCEPTION 'WAVE_C_REQUEST_CHECKER_REQUIRED'
      USING ERRCODE = '23514', CONSTRAINT = 'chk_wave_c_request_transition';
  END IF;

  -- (c) Maker != Checker, enforced again with an authorization SQLSTATE.
  IF NEW.decided_by_user_id = OLD.maker_user_id THEN
    RAISE EXCEPTION 'WAVE_C_REQUEST_SELF_APPROVAL_FORBIDDEN'
      USING ERRCODE = '42501', CONSTRAINT = 'chk_wave_c_request_no_self';
  END IF;

  -- (d) A hash-chained (HMAC-protected) audit row for THIS target/version/event must exist.
  SELECT c.event, c.checker_user_id, c.mfa_grant_hash
    INTO v_chain
    FROM atithi_product_v1.wave_c_canonical_audit_chain c
   WHERE c.tenant_id = NEW.tenant_id
     AND c.workflow = v_workflow
     AND c.target_id = NEW.id
     AND c.event = NEW.status
     AND c.target_version = NEW.row_version
   ORDER BY c.seq DESC
   LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'WAVE_C_DECISION_WITHOUT_AUDIT'
      USING ERRCODE = '23514', CONSTRAINT = 'chk_wave_c_request_decision_audited';
  END IF;
  IF v_chain.checker_user_id IS DISTINCT FROM NEW.decided_by_user_id THEN
    RAISE EXCEPTION 'WAVE_C_DECISION_AUDIT_CHECKER_MISMATCH'
      USING ERRCODE = '23514', CONSTRAINT = 'chk_wave_c_request_decision_audited';
  END IF;

  -- (e) The decision must carry the MFA step-up grant the audit chain recorded.
  IF v_chain.mfa_grant_hash IS NULL THEN
    RAISE EXCEPTION 'WAVE_C_DECISION_WITHOUT_MFA'
      USING ERRCODE = '42501', CONSTRAINT = 'chk_wave_c_request_decision_mfa';
  END IF;
  SELECT g.consumed_at, g.expires_at, g.user_id
    INTO v_grant
    FROM atithi_product_v1.admin_step_up_grants g
   WHERE g.tenant_id = NEW.tenant_id AND g.token_digest = v_chain.mfa_grant_hash
   LIMIT 1;
  -- FAIL CLOSED: a decision whose recorded grant hash matches NO grant row is rejected. Without
  -- this, a chain row carrying an arbitrary (or stale/deleted) mfa_grant_hash would skip the entire
  -- grant validation below and the decision would commit without a consumed step-up grant.
  IF NOT FOUND THEN
    RAISE EXCEPTION 'WAVE_C_DECISION_GRANT_INVALID'
      USING ERRCODE = '42501', CONSTRAINT = 'chk_wave_c_request_decision_mfa';
  END IF;
  IF FOUND THEN
    IF v_grant.user_id IS DISTINCT FROM NEW.decided_by_user_id THEN
      RAISE EXCEPTION 'WAVE_C_DECISION_GRANT_USER_MISMATCH'
        USING ERRCODE = '42501', CONSTRAINT = 'chk_wave_c_request_decision_mfa';
    END IF;
    IF v_grant.consumed_at IS NULL
       OR v_grant.consumed_at > v_grant.expires_at
       OR v_grant.consumed_at < now() - INTERVAL '10 minutes' THEN
      RAISE EXCEPTION 'WAVE_C_DECISION_GRANT_INVALID'
        USING ERRCODE = '42501', CONSTRAINT = 'chk_wave_c_request_decision_mfa';
    END IF;
  END IF;

  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION atithi_product_v1.wave_c_guard_request_decision() FROM PUBLIC;

DO $$
DECLARE
  v RECORD;
BEGIN
  FOR v IN
    SELECT * FROM (VALUES
      ('wave_c_rate_card_requests', 'rate-cards'),
      ('wave_c_credit_limit_requests', 'credit-limits'),
      ('wave_c_payout_release_requests', 'payout-releases'),
      ('wave_c_waiver_requests', 'waivers'),
      ('wave_c_early_release_requests', 'early-release'),
      ('wave_c_break_rule_requests', 'break-rules')
    ) AS t(tbl, wf)
  LOOP
    EXECUTE format(
      'DROP TRIGGER IF EXISTS trg_wave_c_request_insert_guard ON atithi_product_v1.%I', v.tbl);
    EXECUTE format(
      'CREATE TRIGGER trg_wave_c_request_insert_guard BEFORE INSERT ON atithi_product_v1.%I '
      'FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.wave_c_guard_request_insert()', v.tbl);
    EXECUTE format(
      'DROP TRIGGER IF EXISTS trg_wave_c_request_decision_guard ON atithi_product_v1.%I', v.tbl);
    EXECUTE format(
      'CREATE TRIGGER trg_wave_c_request_decision_guard BEFORE UPDATE ON atithi_product_v1.%I '
      'FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.wave_c_guard_request_decision(%L)', v.tbl, v.wf);
    EXECUTE format(
      'DROP TRIGGER IF EXISTS trg_wave_c_request_no_delete ON atithi_product_v1.%I', v.tbl);
    EXECUTE format(
      'CREATE TRIGGER trg_wave_c_request_no_delete BEFORE DELETE ON atithi_product_v1.%I '
      'FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation()', v.tbl);
  END LOOP;
END $$;

-- ============================================================================
-- [3] Least-privilege re-assertion (unchanged shape, DELETE/TRUNCATE denied)
-- ============================================================================
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT USAGE ON SCHEMA atithi_product_v1 TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.wave_c_guard_audit_insert() TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.wave_c_guard_effect_linkage() TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.wave_c_guard_request_insert() TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.wave_c_guard_request_decision() TO app_runtime;

    REVOKE DELETE, TRUNCATE ON TABLE
      atithi_product_v1.wave_c_rate_card_requests,
      atithi_product_v1.wave_c_credit_limit_requests,
      atithi_product_v1.wave_c_payout_release_requests,
      atithi_product_v1.wave_c_waiver_requests,
      atithi_product_v1.wave_c_early_release_requests,
      atithi_product_v1.wave_c_break_rule_requests,
      atithi_product_v1.wave_c_canonical_effects,
      atithi_product_v1.wave_c_canonical_audit_chain
    FROM app_runtime;
  END IF;
END $$;

COMMIT;
