-- AtithiOps — Wave V4-08S.5/S.6 Hardening Migration (033c)
-- Double-apply idempotent hardening for `atithi_product_v1`:
--   1. `admin_step_up_grants` (`024:78`): `guard_step_up_grant()` BEFORE UPDATE trigger
--      forbidding resetting/mutating `consumed_at` once set + column-scoped `UPDATE (consumed_at)`.
--   2. `sessions` (`004:47`, `033:381`): `guard_bearer_session()` trigger locking immutable
--      `(tenant_id, jti, user_id, token_hash, audience, created_at, expires_at)`, forbidding un-revoke
--      (keeping re-revoke idempotent), skipping idle check when only setting `revoked_at`, enforcing
--      ADMIN 15m / others 30m idle + 8h abs lifetime via `SECURITY DEFINER` role lookup, and
--      column-scoped `UPDATE (last_seen_at, idle_expires_at, revoked_at)`.
--   3. `cookie_sessions` (`023:15`): `guard_cookie_session()` revocation & idle guard trigger.
--   4. `gst_serial_counters` (`009:13`): `guard_gst_serial_counter()` monotonic +1 guard trigger.
--   5. `provider_webhook_events`: `fk_provider_webhook_tenant` (`NOT VALID` + `VALIDATE CONSTRAINT`)
--      referencing `atithi_v14.tenants(id)`, preserving `'CASHFREE'` in the `provider` CHECK.
--   6. `idx_notification_outbox_claimable`: covers `'PENDING'`, `'CLAIMED'`, `'RETRY_WAIT'`,
--      `'DISPATCHING'`, `'UNKNOWN_OUTCOME'`.
--
-- Keeps all prior migrations (001..034) untouched and stores zero raw PII or secrets.

BEGIN;

CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

-- ============================================================================
-- 1. `atithi_product_v1.admin_step_up_grants`: single-use consumed_at guard
-- ============================================================================
CREATE OR REPLACE FUNCTION atithi_product_v1.guard_step_up_grant()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = atithi_product_v1, pg_temp
AS $$
BEGIN
  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.token_digest IS DISTINCT FROM OLD.token_digest
     OR NEW.session_digest IS DISTINCT FROM OLD.session_digest
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.intent_digest IS DISTINCT FROM OLD.intent_digest
     OR NEW.issued_at IS DISTINCT FROM OLD.issued_at
     OR NEW.expires_at IS DISTINCT FROM OLD.expires_at THEN
    RAISE EXCEPTION 'STEP_UP_GRANT_IMMUTABLE_COLUMN_UPDATE_FORBIDDEN'
      USING ERRCODE = '42501';
  END IF;

  IF OLD.consumed_at IS NOT NULL THEN
    RAISE EXCEPTION 'STEP_UP_GRANT_ALREADY_CONSUMED'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.consumed_at IS NULL THEN
    RAISE EXCEPTION 'STEP_UP_GRANT_CONSUMED_AT_REQUIRED'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.consumed_at IS NOT NULL AND NEW.expires_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'STEP_UP_GRANT_EXPIRED'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_admin_step_up_grants_guard_update ON atithi_product_v1.admin_step_up_grants;
CREATE TRIGGER trg_admin_step_up_grants_guard_update
  BEFORE UPDATE ON atithi_product_v1.admin_step_up_grants
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.guard_step_up_grant();

DROP TRIGGER IF EXISTS trg_admin_step_up_grants_no_delete ON atithi_product_v1.admin_step_up_grants;
CREATE TRIGGER trg_admin_step_up_grants_no_delete
  BEFORE DELETE ON atithi_product_v1.admin_step_up_grants
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_admin_step_up_grants_no_truncate ON atithi_product_v1.admin_step_up_grants;
CREATE TRIGGER trg_admin_step_up_grants_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.admin_step_up_grants
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

-- ============================================================================
-- 2. `atithi_product_v1.sessions`: SECURITY DEFINER role lookup & bearer guard
-- ============================================================================
CREATE OR REPLACE FUNCTION atithi_product_v1.lookup_session_user_role(
  p_tenant_id UUID,
  p_user_id UUID
)
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = atithi_product_v1, pg_temp
AS $$
  SELECT u.role
    FROM atithi_product_v1.users u
   WHERE u.tenant_id = p_tenant_id
     AND u.id = p_user_id
   LIMIT 1;
$$;
REVOKE ALL ON FUNCTION atithi_product_v1.lookup_session_user_role(UUID, UUID) FROM PUBLIC;

CREATE OR REPLACE FUNCTION atithi_product_v1.guard_bearer_session()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = atithi_product_v1, pg_temp
AS $$
DECLARE
  v_role     TEXT;
  v_idle_cap INTERVAL;
  v_abs_cap  TIMESTAMPTZ;
BEGIN
  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.jti IS DISTINCT FROM OLD.jti
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.token_hash IS DISTINCT FROM OLD.token_hash
     OR NEW.audience IS DISTINCT FROM OLD.audience
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.expires_at IS DISTINCT FROM OLD.expires_at THEN
    RAISE EXCEPTION 'BEARER_SESSION_IMMUTABLE_COLUMN_UPDATE_FORBIDDEN'
      USING ERRCODE = '42501';
  END IF;

  -- Forbid un-revocation
  IF OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS NULL THEN
    RAISE EXCEPTION 'BEARER_SESSION_UNREVOKE_FORBIDDEN'
      USING ERRCODE = '42501';
  END IF;

  -- Keep re-revoke idempotent while blocking post-revocation activity tampering
  IF OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS NOT NULL THEN
    IF NEW.last_seen_at IS DISTINCT FROM OLD.last_seen_at
       OR NEW.idle_expires_at IS DISTINCT FROM OLD.idle_expires_at THEN
      RAISE EXCEPTION 'BEARER_SESSION_ALREADY_REVOKED'
        USING ERRCODE = '42501';
    END IF;
    NEW.revoked_at := OLD.revoked_at;
    NEW.last_seen_at := OLD.last_seen_at;
    NEW.idle_expires_at := OLD.idle_expires_at;
    RETURN NEW;
  END IF;

  -- When ONLY transitioning to revoked_at IS NOT NULL, SKIP idle checks and
  -- clear activity columns to satisfy `chk_sessions_idle_window`.
  IF OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL THEN
    IF (NEW.last_seen_at IS NOT NULL AND NEW.last_seen_at IS DISTINCT FROM OLD.last_seen_at)
       OR (NEW.idle_expires_at IS NOT NULL AND NEW.idle_expires_at IS DISTINCT FROM OLD.idle_expires_at) THEN
      RAISE EXCEPTION 'BEARER_SESSION_REVOKE_ACTIVITY_MUTATION_FORBIDDEN'
        USING ERRCODE = '42501';
    END IF;
    NEW.last_seen_at := NULL;
    NEW.idle_expires_at := NULL;
    RETURN NEW;
  END IF;

  -- Active sliding-window update (`OLD.revoked_at IS NULL AND NEW.revoked_at IS NULL`)
  IF OLD.last_seen_at IS NULL
     OR OLD.idle_expires_at IS NULL
     OR NEW.last_seen_at IS NULL
     OR NEW.idle_expires_at IS NULL THEN
    RAISE EXCEPTION 'BEARER_SESSION_IDLE_BOUNDS_REQUIRED'
      USING ERRCODE = '42501';
  END IF;

  IF OLD.idle_expires_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'BEARER_SESSION_IDLE_EXPIRED'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.last_seen_at > clock_timestamp() + INTERVAL '1 second' THEN
    RAISE EXCEPTION 'BEARER_SESSION_FUTURE_LAST_SEEN_FORBIDDEN'
      USING ERRCODE = '42501';
  END IF;

  v_abs_cap := LEAST(OLD.expires_at, OLD.created_at + INTERVAL '8 hours');
  IF NEW.last_seen_at < OLD.last_seen_at
     OR NEW.last_seen_at > OLD.idle_expires_at
     OR NEW.last_seen_at > v_abs_cap THEN
    RAISE EXCEPTION 'BEARER_SESSION_IDLE_WINDOW_EXPIRED'
      USING ERRCODE = '42501';
  END IF;

  v_role := atithi_product_v1.lookup_session_user_role(OLD.tenant_id, OLD.user_id);
  v_idle_cap := CASE WHEN v_role = 'ADMIN' THEN INTERVAL '15 minutes' ELSE INTERVAL '30 minutes' END;

  IF NEW.idle_expires_at < NEW.last_seen_at
     OR NEW.idle_expires_at > LEAST(v_abs_cap, NEW.last_seen_at + v_idle_cap) THEN
    RAISE EXCEPTION 'BEARER_SESSION_IDLE_CAP_EXCEEDED'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION atithi_product_v1.guard_bearer_session_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = atithi_product_v1, pg_temp
AS $$
DECLARE
  v_role     TEXT;
  v_idle_cap INTERVAL;
  v_abs_cap  TIMESTAMPTZ;
BEGIN
  IF NEW.created_at < clock_timestamp() - INTERVAL '1 second'
     OR NEW.created_at > clock_timestamp() + INTERVAL '1 second' THEN
    RAISE EXCEPTION 'BEARER_SESSION_CREATED_AT_OUT_OF_WINDOW'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.expires_at < NEW.created_at
     OR NEW.expires_at > NEW.created_at + INTERVAL '8 hours' THEN
    RAISE EXCEPTION 'BEARER_SESSION_ABSOLUTE_CAP_EXCEEDED'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.revoked_at IS NOT NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.last_seen_at IS NULL OR NEW.idle_expires_at IS NULL THEN
    RAISE EXCEPTION 'BEARER_SESSION_IDLE_BOUNDS_REQUIRED'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.last_seen_at < NEW.created_at
     OR NEW.last_seen_at > clock_timestamp() + INTERVAL '1 second' THEN
    RAISE EXCEPTION 'BEARER_SESSION_FUTURE_LAST_SEEN_FORBIDDEN'
      USING ERRCODE = '42501';
  END IF;

  v_role := atithi_product_v1.lookup_session_user_role(NEW.tenant_id, NEW.user_id);
  v_idle_cap := CASE WHEN v_role = 'ADMIN' THEN INTERVAL '15 minutes' ELSE INTERVAL '30 minutes' END;
  v_abs_cap := LEAST(NEW.expires_at, NEW.created_at + INTERVAL '8 hours');

  IF NEW.idle_expires_at < NEW.last_seen_at
     OR NEW.idle_expires_at > LEAST(v_abs_cap, NEW.created_at + v_idle_cap) THEN
    RAISE EXCEPTION 'BEARER_SESSION_IDLE_CAP_EXCEEDED'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sessions_guard_insert ON atithi_product_v1.sessions;
CREATE TRIGGER trg_sessions_guard_insert
  BEFORE INSERT ON atithi_product_v1.sessions
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.guard_bearer_session_insert();

DROP TRIGGER IF EXISTS trg_sessions_guard_update ON atithi_product_v1.sessions;
CREATE TRIGGER trg_sessions_guard_update
  BEFORE UPDATE ON atithi_product_v1.sessions
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.guard_bearer_session();

DROP TRIGGER IF EXISTS trg_sessions_no_delete ON atithi_product_v1.sessions;
CREATE TRIGGER trg_sessions_no_delete
  BEFORE DELETE ON atithi_product_v1.sessions
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_sessions_no_truncate ON atithi_product_v1.sessions;
CREATE TRIGGER trg_sessions_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.sessions
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

-- ============================================================================
-- 3. `atithi_product_v1.cookie_sessions`: revocation & idle bounds guard
-- ============================================================================
CREATE OR REPLACE FUNCTION atithi_product_v1.guard_cookie_session()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = atithi_product_v1, pg_temp
AS $$
DECLARE
  v_idle_cap INTERVAL;
  v_abs_cap  TIMESTAMPTZ;
BEGIN
  IF NEW.session_digest IS DISTINCT FROM OLD.session_digest
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.role IS DISTINCT FROM OLD.role
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.absolute_expires_at IS DISTINCT FROM OLD.absolute_expires_at THEN
    RAISE EXCEPTION 'COOKIE_SESSION_IMMUTABLE_COLUMN_UPDATE_FORBIDDEN'
      USING ERRCODE = '42501';
  END IF;

  IF OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS NULL THEN
    RAISE EXCEPTION 'COOKIE_SESSION_UNREVOKE_FORBIDDEN'
      USING ERRCODE = '42501';
  END IF;

  -- Idempotent re-revoke while forbidding any post-revocation extension
  IF OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS NOT NULL THEN
    IF NEW.last_seen_at IS DISTINCT FROM OLD.last_seen_at
       OR NEW.idle_expires_at IS DISTINCT FROM OLD.idle_expires_at
       OR NEW.rotated_to_digest IS DISTINCT FROM OLD.rotated_to_digest THEN
      RAISE EXCEPTION 'COOKIE_SESSION_ALREADY_REVOKED'
        USING ERRCODE = '42501';
    END IF;
    NEW.revoked_at := OLD.revoked_at;
    NEW.revoke_reason := COALESCE(OLD.revoke_reason, NEW.revoke_reason);
    RETURN NEW;
  END IF;

  -- Transitioning from active -> revoked: skip idle window check so expired sessions can revoke cleanly
  IF OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL THEN
    IF NEW.last_seen_at IS DISTINCT FROM OLD.last_seen_at
       OR NEW.idle_expires_at IS DISTINCT FROM OLD.idle_expires_at THEN
      RAISE EXCEPTION 'COOKIE_SESSION_REVOKE_ACTIVITY_MUTATION_FORBIDDEN'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  -- Active sliding update: enforce ADMIN 15m / others 30m idle & 8h abs caps
  IF OLD.idle_expires_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'COOKIE_SESSION_IDLE_EXPIRED'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.last_seen_at > clock_timestamp() + INTERVAL '1 second' THEN
    RAISE EXCEPTION 'COOKIE_SESSION_FUTURE_LAST_SEEN_FORBIDDEN'
      USING ERRCODE = '42501';
  END IF;

  v_abs_cap := LEAST(OLD.absolute_expires_at, OLD.created_at + INTERVAL '8 hours');
  IF NEW.last_seen_at < OLD.last_seen_at
     OR NEW.last_seen_at > OLD.idle_expires_at
     OR NEW.last_seen_at > v_abs_cap THEN
    RAISE EXCEPTION 'COOKIE_SESSION_IDLE_WINDOW_EXPIRED'
      USING ERRCODE = '42501';
  END IF;

  v_idle_cap := CASE WHEN OLD.role = 'ADMIN' THEN INTERVAL '15 minutes' ELSE INTERVAL '30 minutes' END;
  IF NEW.idle_expires_at < NEW.last_seen_at
     OR NEW.idle_expires_at > LEAST(v_abs_cap, NEW.last_seen_at + v_idle_cap) THEN
    RAISE EXCEPTION 'COOKIE_SESSION_IDLE_CAP_EXCEEDED'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION atithi_product_v1.guard_cookie_session_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = atithi_product_v1, pg_temp
AS $$
DECLARE
  v_idle_cap INTERVAL;
  v_abs_cap  TIMESTAMPTZ;
BEGIN
  IF NEW.created_at < clock_timestamp() - INTERVAL '1 second'
     OR NEW.created_at > clock_timestamp() + INTERVAL '1 second' THEN
    RAISE EXCEPTION 'COOKIE_SESSION_CREATED_AT_OUT_OF_WINDOW'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.absolute_expires_at < NEW.created_at
     OR NEW.absolute_expires_at > NEW.created_at + INTERVAL '8 hours' THEN
    RAISE EXCEPTION 'COOKIE_SESSION_ABSOLUTE_CAP_EXCEEDED'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.last_seen_at < NEW.created_at
     OR NEW.last_seen_at > clock_timestamp() + INTERVAL '1 second' THEN
    RAISE EXCEPTION 'COOKIE_SESSION_FUTURE_LAST_SEEN_FORBIDDEN'
      USING ERRCODE = '42501';
  END IF;

  v_abs_cap := LEAST(NEW.absolute_expires_at, NEW.created_at + INTERVAL '8 hours');
  v_idle_cap := CASE WHEN NEW.role = 'ADMIN' THEN INTERVAL '15 minutes' ELSE INTERVAL '30 minutes' END;

  IF NEW.idle_expires_at < NEW.last_seen_at
     OR NEW.idle_expires_at > LEAST(v_abs_cap, NEW.created_at + v_idle_cap) THEN
    RAISE EXCEPTION 'COOKIE_SESSION_IDLE_CAP_EXCEEDED'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_cookie_sessions_guard_insert ON atithi_product_v1.cookie_sessions;
CREATE TRIGGER trg_cookie_sessions_guard_insert
  BEFORE INSERT ON atithi_product_v1.cookie_sessions
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.guard_cookie_session_insert();

DROP TRIGGER IF EXISTS trg_cookie_sessions_guard_update ON atithi_product_v1.cookie_sessions;
CREATE TRIGGER trg_cookie_sessions_guard_update
  BEFORE UPDATE ON atithi_product_v1.cookie_sessions
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.guard_cookie_session();

DROP TRIGGER IF EXISTS trg_cookie_sessions_no_delete ON atithi_product_v1.cookie_sessions;
CREATE TRIGGER trg_cookie_sessions_no_delete
  BEFORE DELETE ON atithi_product_v1.cookie_sessions
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_cookie_sessions_no_truncate ON atithi_product_v1.cookie_sessions;
CREATE TRIGGER trg_cookie_sessions_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.cookie_sessions
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

-- ============================================================================
-- 4. `atithi_product_v1.gst_serial_counters`: monotonic +1 counter guard
-- ============================================================================
CREATE OR REPLACE FUNCTION atithi_product_v1.guard_gst_serial_counter()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = atithi_product_v1, pg_temp
AS $$
BEGIN
  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.fy_code IS DISTINCT FROM OLD.fy_code
     OR NEW.doc_kind IS DISTINCT FROM OLD.doc_kind THEN
    RAISE EXCEPTION 'GST_SERIAL_COUNTER_KEY_IMMUTABLE'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.last_seq IS NULL OR NEW.last_seq <> OLD.last_seq + 1 THEN
    RAISE EXCEPTION 'GST_SERIAL_COUNTER_MONOTONIC_ADVANCE_REQUIRED'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_gst_serial_counters_monotonic ON atithi_product_v1.gst_serial_counters;
CREATE TRIGGER trg_gst_serial_counters_monotonic
  BEFORE UPDATE ON atithi_product_v1.gst_serial_counters
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.guard_gst_serial_counter();

DROP TRIGGER IF EXISTS trg_gst_serial_counters_no_delete ON atithi_product_v1.gst_serial_counters;
CREATE TRIGGER trg_gst_serial_counters_no_delete
  BEFORE DELETE ON atithi_product_v1.gst_serial_counters
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_gst_serial_counters_no_truncate ON atithi_product_v1.gst_serial_counters;
CREATE TRIGGER trg_gst_serial_counters_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.gst_serial_counters
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

-- ============================================================================
-- 5. `fk_provider_webhook_tenant` (NOT VALID + VALIDATE), keeping CASHFREE CHECK
-- ============================================================================
DO $$
DECLARE
  v_validated BOOLEAN;
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'atithi_product_v1'
       AND t.relname = 'provider_webhook_events'
       AND c.conname = 'fk_provider_webhook_tenant'
  ) THEN
    ALTER TABLE atithi_product_v1.provider_webhook_events
      ADD CONSTRAINT fk_provider_webhook_tenant
      FOREIGN KEY (tenant_id)
      REFERENCES atithi_v14.tenants (id)
      NOT VALID;
  END IF;

  SELECT c.convalidated
    INTO v_validated
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
   WHERE n.nspname = 'atithi_product_v1'
     AND t.relname = 'provider_webhook_events'
     AND c.conname = 'fk_provider_webhook_tenant';

  IF v_validated IS FALSE THEN
    ALTER TABLE atithi_product_v1.provider_webhook_events
      VALIDATE CONSTRAINT fk_provider_webhook_tenant;
  END IF;
END $$;

-- ============================================================================
-- 6. `idx_notification_outbox_claimable`: include all active claimable states
-- ============================================================================
DROP INDEX IF EXISTS atithi_product_v1.idx_notification_outbox_claimable;
CREATE INDEX IF NOT EXISTS idx_notification_outbox_claimable
  ON atithi_product_v1.notification_outbox (tenant_id, status, lease_until, next_attempt_at, created_at ASC, id ASC)
  WHERE status IN ('PENDING', 'CLAIMED', 'RETRY_WAIT', 'DISPATCHING', 'UNKNOWN_OUTCOME');

-- ============================================================================
-- 7. Column-scoped least-privilege grants for `app_runtime`
-- ============================================================================
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT EXECUTE ON FUNCTION atithi_product_v1.lookup_session_user_role(UUID, UUID) TO app_runtime;

    REVOKE ALL ON TABLE atithi_product_v1.admin_step_up_grants FROM app_runtime;
    GRANT SELECT, INSERT ON TABLE atithi_product_v1.admin_step_up_grants TO app_runtime;
    GRANT UPDATE (consumed_at) ON TABLE atithi_product_v1.admin_step_up_grants TO app_runtime;
    REVOKE DELETE, TRUNCATE ON TABLE atithi_product_v1.admin_step_up_grants FROM app_runtime;

    REVOKE ALL ON TABLE atithi_product_v1.sessions FROM app_runtime;
    GRANT SELECT, INSERT ON TABLE atithi_product_v1.sessions TO app_runtime;
    GRANT UPDATE (last_seen_at, idle_expires_at, revoked_at) ON TABLE atithi_product_v1.sessions TO app_runtime;
    REVOKE DELETE, TRUNCATE ON TABLE atithi_product_v1.sessions FROM app_runtime;

    REVOKE ALL ON TABLE atithi_product_v1.cookie_sessions FROM app_runtime;
    GRANT SELECT, INSERT ON TABLE atithi_product_v1.cookie_sessions TO app_runtime;
    GRANT UPDATE (last_seen_at, idle_expires_at, revoked_at, revoke_reason, rotated_to_digest)
      ON TABLE atithi_product_v1.cookie_sessions TO app_runtime;
    REVOKE DELETE, TRUNCATE ON TABLE atithi_product_v1.cookie_sessions FROM app_runtime;

    REVOKE ALL ON TABLE atithi_product_v1.gst_serial_counters FROM app_runtime;
    GRANT SELECT, INSERT ON TABLE atithi_product_v1.gst_serial_counters TO app_runtime;
    GRANT UPDATE (last_seq) ON TABLE atithi_product_v1.gst_serial_counters TO app_runtime;
    REVOKE DELETE, TRUNCATE ON TABLE atithi_product_v1.gst_serial_counters FROM app_runtime;
  END IF;
END $$;

COMMIT;
