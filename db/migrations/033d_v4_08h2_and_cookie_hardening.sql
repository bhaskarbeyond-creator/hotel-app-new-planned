-- AtithiOps V15.06 — Pack B3: Standby Callouts H.2 & Cookie Session Role Hardening
-- Additive, double-apply idempotent migration in schema `atithi_product_v1`:
--   1. `reliability_signal_events`: rejects negative `weight_bps` when `signal_code = 'STANDBY_ACCEPTED'`
--      via CHECK constraint (`chk_reliability_signal_events_standby_accepted_nonnegative`).
--   2. `standby_callout_events`: BEFORE INSERT trigger (`guard_standby_callout_event_transition`)
--      blocking `OFFER_ACCEPTED` after `CLAIM_PROMOTED`.
--   3. `cookie_sessions`: BEFORE INSERT trigger (`guard_cookie_session_role_match`) enforcing
--      `NEW.role IS NOT DISTINCT FROM (SELECT role FROM atithi_product_v1.users WHERE id = NEW.user_id AND tenant_id = NEW.tenant_id)`
--      and raising `'COOKIE_SESSION_ROLE_MISMATCH'` on mismatch.
--   4. Verifies prerequisite tables exist with `to_regclass(...) IS NOT NULL` (raising an exception
--      if missing), strictly preserves ENABLE + FORCE ROW LEVEL SECURITY, `deny_row_mutation()`
--      incl. TRUNCATE on the 4 append-only standby callout tables, and least-privilege `app_runtime`
--      grants (`SELECT, INSERT` ONLY on standby callout tables; `SELECT, INSERT` + column-scoped
--      `UPDATE (last_seen_at, idle_expires_at, revoked_at, revoke_reason, rotated_to_digest)` on `cookie_sessions`).
--
-- Keeps all prior migrations (001..033c) and `atithi_v14` 100% untouched.
-- Safe to apply repeatedly on empty or populated databases.

BEGIN;

CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

-- 1. Trigger function: block OFFER_ACCEPTED after CLAIM_PROMOTED on standby_callout_events
--    Uses common pg_advisory_xact_lock(hashtextextended(...)) across OFFER_ACCEPTED & CLAIM_PROMOTED
--    to serialize concurrent promo-vs-accept transactions before reading transition state.
CREATE OR REPLACE FUNCTION atithi_product_v1.guard_standby_callout_event_transition()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = atithi_product_v1, pg_temp
AS $$
BEGIN
  IF NEW.event_code IN ('OFFER_ACCEPTED', 'CLAIM_PROMOTED') THEN
    PERFORM pg_advisory_xact_lock(
      hashtextextended('standby_callout_batch:' || NEW.tenant_id::text || ':' || NEW.batch_id::text, 0)
    );
    IF NEW.offer_id IS NOT NULL THEN
      PERFORM pg_advisory_xact_lock(
        hashtextextended(
          'standby_callout_offer:' || NEW.tenant_id::text || ':' || NEW.batch_id::text || ':' || NEW.offer_id::text,
          0
        )
      );
    END IF;
  END IF;

  IF NEW.event_code = 'OFFER_ACCEPTED' THEN
    IF EXISTS (
      SELECT 1
        FROM atithi_product_v1.standby_callout_events e
       WHERE e.tenant_id = NEW.tenant_id
         AND e.batch_id = NEW.batch_id
         AND (
           (NEW.offer_id IS NOT NULL AND e.offer_id = NEW.offer_id)
           OR e.offer_id IS NULL
         )
         AND e.event_code = 'CLAIM_PROMOTED'
    ) THEN
      RAISE EXCEPTION 'STANDBY_OFFER_ACCEPTED_AFTER_CLAIM_PROMOTED'
        USING ERRCODE = 'check_violation',
              DETAIL = 'OFFER_ACCEPTED cannot be recorded after CLAIM_PROMOTED.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION atithi_product_v1.guard_standby_callout_event_transition() FROM PUBLIC;

-- 2. Trigger function: enforce cookie_sessions.role matches users.role at insert time
CREATE OR REPLACE FUNCTION atithi_product_v1.guard_cookie_session_role_match()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = atithi_product_v1, pg_temp
AS $$
BEGIN
  IF NEW.role IS DISTINCT FROM (
    SELECT u.role
      FROM atithi_product_v1.users u
     WHERE u.id = NEW.user_id
       AND u.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'COOKIE_SESSION_ROLE_MISMATCH'
      USING ERRCODE = 'check_violation',
            DETAIL = 'cookie_sessions.role must match users.role for (tenant_id, user_id).';
  END IF;

  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION atithi_product_v1.guard_cookie_session_role_match() FROM PUBLIC;

-- 3. Standby callouts CHECK constraint, BEFORE INSERT trigger, FORCE RLS, deny_row_mutation() + TRUNCATE, and grants
DO $$
DECLARE
  v_table TEXT;
  v_standby_tables TEXT[] := ARRAY[
    'standby_callout_batches',
    'standby_callout_offers',
    'standby_callout_events',
    'reliability_signal_events'
  ];
BEGIN
  -- 3a. Reject negative weight_bps on STANDBY_ACCEPTED
  IF to_regclass('atithi_product_v1.reliability_signal_events') IS NULL THEN
    RAISE EXCEPTION 'MISSING_PREREQ_TABLE: atithi_product_v1.reliability_signal_events';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'atithi_product_v1'
       AND t.relname = 'reliability_signal_events'
       AND c.conname = 'chk_reliability_signal_events_standby_accepted_nonnegative'
  ) THEN
    ALTER TABLE atithi_product_v1.reliability_signal_events
      ADD CONSTRAINT chk_reliability_signal_events_standby_accepted_nonnegative
      CHECK (signal_code <> 'STANDBY_ACCEPTED' OR weight_bps >= 0);
  END IF;

  -- 3b. Block OFFER_ACCEPTED after CLAIM_PROMOTED on standby_callout_events
  IF to_regclass('atithi_product_v1.standby_callout_events') IS NULL THEN
    RAISE EXCEPTION 'MISSING_PREREQ_TABLE: atithi_product_v1.standby_callout_events';
  END IF;

  DROP TRIGGER IF EXISTS trg_standby_callout_events_transition_guard
    ON atithi_product_v1.standby_callout_events;
  CREATE TRIGGER trg_standby_callout_events_transition_guard
    BEFORE INSERT ON atithi_product_v1.standby_callout_events
    FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.guard_standby_callout_event_transition();

  -- 3c. Preserve append-only immutability (UPDATE/DELETE + TRUNCATE), FORCE RLS, and least-privilege grants
  FOREACH v_table IN ARRAY v_standby_tables LOOP
    IF to_regclass(format('atithi_product_v1.%I', v_table)) IS NULL THEN
      RAISE EXCEPTION 'MISSING_PREREQ_TABLE: atithi_product_v1.%', v_table;
    END IF;

    EXECUTE format('DROP TRIGGER IF EXISTS trg_%I_immutable ON atithi_product_v1.%I', v_table, v_table);
    EXECUTE format(
      'CREATE TRIGGER trg_%I_immutable BEFORE UPDATE OR DELETE ON atithi_product_v1.%I FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation()',
      v_table,
      v_table
    );

    EXECUTE format('DROP TRIGGER IF EXISTS trg_%I_no_truncate ON atithi_product_v1.%I', v_table, v_table);
    EXECUTE format(
      'CREATE TRIGGER trg_%I_no_truncate BEFORE TRUNCATE ON atithi_product_v1.%I FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation()',
      v_table,
      v_table
    );

    EXECUTE format('ALTER TABLE atithi_product_v1.%I ENABLE ROW LEVEL SECURITY', v_table);
    EXECUTE format('ALTER TABLE atithi_product_v1.%I FORCE ROW LEVEL SECURITY', v_table);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.%I', v_table);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON atithi_product_v1.%I USING (tenant_id = atithi_product_v1.require_tenant_id()) WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id())',
      v_table
    );

    EXECUTE format('REVOKE ALL ON TABLE atithi_product_v1.%I FROM PUBLIC', v_table);

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
      EXECUTE format('REVOKE ALL ON TABLE atithi_product_v1.%I FROM app_runtime', v_table);
      EXECUTE format('GRANT SELECT, INSERT ON TABLE atithi_product_v1.%I TO app_runtime', v_table);
    END IF;
  END LOOP;

  -- 4. Cookie sessions role match BEFORE INSERT trigger + FORCE RLS + column-scoped UPDATE privileges
  IF to_regclass('atithi_product_v1.cookie_sessions') IS NULL THEN
    RAISE EXCEPTION 'MISSING_PREREQ_TABLE: atithi_product_v1.cookie_sessions';
  END IF;

  DROP TRIGGER IF EXISTS trg_cookie_sessions_role_match
    ON atithi_product_v1.cookie_sessions;
  CREATE TRIGGER trg_cookie_sessions_role_match
    BEFORE INSERT ON atithi_product_v1.cookie_sessions
    FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.guard_cookie_session_role_match();

  ALTER TABLE atithi_product_v1.cookie_sessions ENABLE ROW LEVEL SECURITY;
  ALTER TABLE atithi_product_v1.cookie_sessions FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.cookie_sessions;
  CREATE POLICY tenant_isolation ON atithi_product_v1.cookie_sessions
    USING (tenant_id = atithi_product_v1.require_tenant_id())
    WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

  REVOKE ALL ON TABLE atithi_product_v1.cookie_sessions FROM PUBLIC;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    REVOKE UPDATE ON TABLE atithi_product_v1.cookie_sessions FROM app_runtime;
    REVOKE DELETE, TRUNCATE ON TABLE atithi_product_v1.cookie_sessions FROM app_runtime;
    GRANT SELECT, INSERT ON TABLE atithi_product_v1.cookie_sessions TO app_runtime;
    GRANT UPDATE (last_seen_at, idle_expires_at, revoked_at, revoke_reason, rotated_to_digest)
      ON TABLE atithi_product_v1.cookie_sessions TO app_runtime;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT USAGE ON SCHEMA atithi_product_v1 TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.require_tenant_id() TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.guard_standby_callout_event_transition() TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.guard_cookie_session_role_match() TO app_runtime;
  END IF;
END $$;

COMMIT;
