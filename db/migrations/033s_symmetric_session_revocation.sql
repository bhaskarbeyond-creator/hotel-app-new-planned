-- 033s: Symmetric paired-session revocation, DB-level user-control invariants,
-- booking-quota tenant-move guard, and validation of the strict payout mask.
-- Apply AFTER 033r. Additive and double-apply safe.
--
-- Fixes vs 033p/033q/033r as shipped in d1ce252:
--   1. 033p only propagated cookie -> bearer. A direct bearer revocation (incident
--      runbook, any other writer, privileged SQL) left the paired cookie fully
--      valid because cookie auth never consults `sessions`. This migration adds
--      the reverse propagation (bearer -> cookie) plus pair-consistency guards so
--      a pair can never be inserted with mismatched revocation states, and the
--      pairing itself cannot be re-pointed after insert.
--   2. 033r granted raw UPDATE(active, role) on `users` to app_runtime with the
--      last-admin / self-change invariants enforced only in application code.
--      The trigger below enforces them at the DB: last-active-ADMIN protection
--      under a per-tenant advisory lock, no self-demotion/self-suspension/
--      self-promotion, and fail-closed when no transaction-local actor context
--      (`app.actor_user_id`) is present. The canonical repository now sets that
--      actor context; its application-level checks run first, this is the backstop.
--   3. 033q's quota trigger did not fire on `tenant_id` moves, so a booking could
--      be moved into a capped-out tenant unchecked. The recreated trigger covers
--      UPDATE OF status, headcount, tenant_id and counts/locks the DESTINATION
--      tenant. Missing cap row remains fail-open BY DESIGN (documented in the
--      function): a tenant with no wave_c_quota_versions row has not been
--      onboarded to the quota policy yet; existing seeded/non-Wave-C writers must
--      not break. Onboarding a tenant to quotas = inserting its first version row.
--   4. chk_payout_masked_upi_strict was added NOT VALID, leaving legacy raw UPI
--      handles at rest indefinitely. Non-conforming legacy values are nulled
--      (read projections already hide them via safeMaskedPaymentId) and the
--      constraint is validated so future writes are strictly masked.

BEGIN;

-- ============================================================================
-- 1. Symmetric pair revocation: bearer (sessions) -> cookie (cookie_sessions)
-- ============================================================================
CREATE OR REPLACE FUNCTION atithi_product_v1.revoke_paired_cookie()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, atithi_product_v1 AS $$
BEGIN
  IF OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL THEN
    UPDATE atithi_product_v1.cookie_sessions
       SET revoked_at = NEW.revoked_at,
           revoke_reason = COALESCE(revoke_reason, 'REVOKED')
     WHERE tenant_id = NEW.tenant_id AND user_id = NEW.user_id
       AND bearer_jti = NEW.jti AND revoked_at IS NULL;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION atithi_product_v1.revoke_paired_cookie() FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT EXECUTE ON FUNCTION atithi_product_v1.revoke_paired_cookie() TO app_runtime;
  END IF;
END $$;
DROP TRIGGER IF EXISTS trg_bearer_revoke_paired_cookie ON atithi_product_v1.sessions;
CREATE TRIGGER trg_bearer_revoke_paired_cookie AFTER UPDATE OF revoked_at ON atithi_product_v1.sessions
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.revoke_paired_cookie();

-- ============================================================================
-- 2. Pair-consistency guards on cookie_sessions
--    - INSERT: paired bearer must exist (composite FK also enforces) and the
--      revocation states must agree — an active cookie over a revoked bearer
--      (or a revoked cookie over an active bearer) is rejected fail-closed.
--      Pair creation order in the repository is bearer first, then cookie, in
--      one transaction, so consistent pairs are unaffected.
--    - UPDATE: bearer_jti is immutable once paired; re-pointing a live cookie
--      at another device's bearer would defeat selective revocation.
-- ============================================================================
CREATE OR REPLACE FUNCTION atithi_product_v1.guard_session_pair_insert()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, atithi_product_v1 AS $$
DECLARE
  v_bearer_revoked_at timestamptz;
BEGIN
  IF NEW.bearer_jti IS NOT NULL THEN
    SELECT revoked_at INTO v_bearer_revoked_at
      FROM atithi_product_v1.sessions
     WHERE tenant_id = NEW.tenant_id AND user_id = NEW.user_id AND jti = NEW.bearer_jti
     FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'SESSION_PAIR_BEARER_NOT_FOUND' USING ERRCODE = '23503';
    END IF;
    IF (v_bearer_revoked_at IS NULL) <> (NEW.revoked_at IS NULL) THEN
      RAISE EXCEPTION 'SESSION_PAIR_REVOCATION_STATE_MISMATCH' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION atithi_product_v1.guard_session_pair_insert() FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT EXECUTE ON FUNCTION atithi_product_v1.guard_session_pair_insert() TO app_runtime;
  END IF;
END $$;
DROP TRIGGER IF EXISTS trg_cookie_pair_insert_guard ON atithi_product_v1.cookie_sessions;
CREATE TRIGGER trg_cookie_pair_insert_guard BEFORE INSERT ON atithi_product_v1.cookie_sessions
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.guard_session_pair_insert();

CREATE OR REPLACE FUNCTION atithi_product_v1.guard_session_pair_update()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, atithi_product_v1 AS $$
BEGIN
  IF NEW.bearer_jti IS DISTINCT FROM OLD.bearer_jti THEN
    RAISE EXCEPTION 'SESSION_PAIRING_IMMUTABLE' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION atithi_product_v1.guard_session_pair_update() FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT EXECUTE ON FUNCTION atithi_product_v1.guard_session_pair_update() TO app_runtime;
  END IF;
END $$;
DROP TRIGGER IF EXISTS trg_cookie_pair_update_guard ON atithi_product_v1.cookie_sessions;
CREATE TRIGGER trg_cookie_pair_update_guard BEFORE UPDATE ON atithi_product_v1.cookie_sessions
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.guard_session_pair_update();

-- ============================================================================
-- 3. DB-level user-control invariant (backstop for 033r's column grant)
--    The only legitimate writer of users.active/role is the canonical admin
--    user-control repository, which now sets app.actor_user_id transaction-
--    locally. Direct app_runtime SQL therefore fails closed:
--      * no actor context            -> 42501 USER_CONTROL_ACTOR_CONTEXT_REQUIRED
--      * actor == target             -> 42501 SELF_ROLE_OR_STATUS_CHANGE_FORBIDDEN
--        (covers self-demotion, self-suspension AND self-promotion)
--      * demoting/deactivating the   -> 23514 LAST_ADMIN_PROTECTED
--        last active ADMIN (advisory-locked per tenant)
--    No-op updates (values unchanged) are allowed so idempotent writers and
--    non-status column updates are unaffected (trigger is UPDATE OF active, role).
-- ============================================================================
CREATE OR REPLACE FUNCTION atithi_product_v1.guard_users_admin_control()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, atithi_product_v1 AS $$
DECLARE
  v_actor     text;
  v_actor_id  uuid;
  v_admins    integer;
BEGIN
  IF NEW.role IS NOT DISTINCT FROM OLD.role AND NEW.active IS NOT DISTINCT FROM OLD.active THEN
    RETURN NEW;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('atithi-users-admin-control:' || NEW.tenant_id::text, 0));
  v_actor := current_setting('app.actor_user_id', true);
  IF v_actor IS NULL OR btrim(v_actor) = '' THEN
    RAISE EXCEPTION 'USER_CONTROL_ACTOR_CONTEXT_REQUIRED' USING ERRCODE = '42501';
  END IF;
  BEGIN
    v_actor_id := btrim(v_actor)::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'USER_CONTROL_ACTOR_CONTEXT_INVALID' USING ERRCODE = '42501';
  END;
  IF v_actor_id = OLD.id THEN
    RAISE EXCEPTION 'SELF_ROLE_OR_STATUS_CHANGE_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF OLD.role = 'ADMIN' AND OLD.active AND (NEW.role <> 'ADMIN' OR NOT NEW.active) THEN
    SELECT count(*) INTO v_admins
      FROM atithi_product_v1.users
     WHERE tenant_id = NEW.tenant_id AND role = 'ADMIN' AND active;
    IF v_admins <= 1 THEN
      RAISE EXCEPTION 'LAST_ADMIN_PROTECTED' USING ERRCODE = '23514', CONSTRAINT = 'chk_users_last_active_admin';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION atithi_product_v1.guard_users_admin_control() FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT EXECUTE ON FUNCTION atithi_product_v1.guard_users_admin_control() TO app_runtime;
  END IF;
END $$;
DROP TRIGGER IF EXISTS trg_users_admin_control_guard ON atithi_product_v1.users;
CREATE TRIGGER trg_users_admin_control_guard BEFORE UPDATE OF active, role ON atithi_product_v1.users
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.guard_users_admin_control();

-- ============================================================================
-- 4. Booking quota: cover tenant_id moves (destination tenant locked/counted)
--    Missing-cap behaviour is unchanged and deliberate — see header note (3).
-- ============================================================================
CREATE OR REPLACE FUNCTION atithi_product_v1.guard_canonical_booking_quota()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,atithi_product_v1 AS $$
DECLARE cap record; new_active boolean; adds_active boolean; increases_count boolean;
BEGIN
  new_active := NEW.status NOT IN ('CLOSED','CANCELLED');
  IF NOT new_active THEN RETURN NEW; END IF;
  IF TG_OP='INSERT' THEN
    adds_active := true; increases_count := true;
  ELSE
    -- A tenant_id move makes the booking newly active IN THE DESTINATION tenant
    -- even when its status was already active in the source tenant.
    adds_active := OLD.status IN ('CLOSED','CANCELLED')
                OR OLD.tenant_id IS DISTINCT FROM NEW.tenant_id;
    increases_count := adds_active OR NEW.headcount>OLD.headcount;
  END IF;
  IF NOT adds_active AND NOT increases_count THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('wave-c-batch3-quota:' || NEW.tenant_id::text, 0));
  SELECT active_booking_cap,headcount_cap INTO cap
    FROM atithi_product_v1.wave_c_quota_versions WHERE tenant_id=NEW.tenant_id ORDER BY version DESC LIMIT 1;
  IF NOT FOUND THEN
    -- Fail-open only for tenants never onboarded to the quota policy (no cap
    -- version row exists). Once an admin sets caps, every writer is gated here.
    RETURN NEW;
  END IF;
  IF (increases_count AND NEW.headcount>cap.headcount_cap)
    OR (adds_active AND (SELECT count(*) FROM atithi_product_v1.bookings
       WHERE tenant_id=NEW.tenant_id AND status NOT IN ('CLOSED','CANCELLED'))>=cap.active_booking_cap) THEN
    RAISE EXCEPTION 'QUOTA_EXCEEDED' USING ERRCODE='23514', CONSTRAINT='wave_c_booking_quota';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION atithi_product_v1.guard_canonical_booking_quota() FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT EXECUTE ON FUNCTION atithi_product_v1.guard_canonical_booking_quota() TO app_runtime;
  END IF;
END $$;
DROP TRIGGER IF EXISTS trg_canonical_booking_quota ON atithi_product_v1.bookings;
CREATE TRIGGER trg_canonical_booking_quota BEFORE INSERT OR UPDATE OF status, headcount, tenant_id ON atithi_product_v1.bookings
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.guard_canonical_booking_quota();

-- ============================================================================
-- 5. Scrub legacy non-conforming payout masks, then VALIDATE the strict CHECK.
--    Read projections already hide these values (safeMaskedPaymentId); nulling
--    them removes raw identifiers at rest. Idempotent: once validated, skipped.
-- ============================================================================
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_payout_masked_upi_strict'
    AND conrelid='atithi_product_v1.worker_payout_trackers'::regclass AND NOT convalidated) THEN
    UPDATE atithi_product_v1.worker_payout_trackers
       SET upi_handle_masked = NULL
     WHERE upi_handle_masked IS NOT NULL
       AND upi_handle_masked COLLATE "C" !~ '^\*{4}[A-Za-z0-9]{4}$';
    ALTER TABLE atithi_product_v1.worker_payout_trackers VALIDATE CONSTRAINT chk_payout_masked_upi_strict;
  END IF;
END $$;

COMMIT;
