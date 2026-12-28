-- AtithiOps V14.83 — Wave V4-08A.1 Enterprise HttpOnly Cookie Sessions
-- Table & helper in schema `atithi_product_v1`:
--   1. `cookie_sessions` (digest-only SHA-256 storage; ZERO raw tokens; sliding idle + 8h absolute cap; rotation & durable revocation)
--   2. `lookup_cookie_session_by_digest(TEXT)` (SECURITY DEFINER pre-tenant resolution helper matching `lookup_user_for_login`)
--
-- Keeps all prior migrations (001..022) and `atithi_v14` 100% untouched.
-- Reuses canonical `atithi_product_v1.require_tenant_id()`.
-- Fully idempotent (safe to apply repeatedly).
-- Enforces ENABLE + FORCE ROW LEVEL SECURITY scoped to `app.tenant_id`.

BEGIN;

CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

CREATE TABLE IF NOT EXISTS atithi_product_v1.cookie_sessions (
  session_digest      TEXT NOT NULL CHECK (session_digest ~ '^[0-9a-f]{64}$'),
  tenant_id           UUID NOT NULL,
  user_id             UUID NOT NULL,
  role                TEXT NOT NULL CHECK (role IN ('BUYER', 'AGENCY', 'WORKER', 'ADMIN')),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  idle_expires_at     TIMESTAMPTZ NOT NULL,
  absolute_expires_at TIMESTAMPTZ NOT NULL,
  revoked_at          TIMESTAMPTZ NULL,
  revoke_reason       TEXT NULL CHECK (
    revoke_reason IS NULL OR revoke_reason IN (
      'LOGOUT',
      'ROTATED',
      'IDLE_TIMEOUT',
      'ABSOLUTE_EXPIRED',
      'ROLE_CHANGED',
      'REVOKED'
    )
  ),
  rotated_to_digest   TEXT NULL CHECK (
    rotated_to_digest IS NULL OR rotated_to_digest ~ '^[0-9a-f]{64}$'
  ),
  PRIMARY KEY (tenant_id, session_digest),
  CONSTRAINT uq_cookie_sessions_digest
    UNIQUE (session_digest),
  CONSTRAINT chk_cookie_sessions_lifetime_bounds
    CHECK (
      absolute_expires_at >= created_at
      AND idle_expires_at <= absolute_expires_at
      AND (absolute_expires_at - created_at) <= interval '8 hours'
    ),
  CONSTRAINT fk_cookie_sessions_user
    FOREIGN KEY (tenant_id, user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_cookie_sessions_digest_active
  ON atithi_product_v1.cookie_sessions (session_digest)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_cookie_sessions_tenant_user_active
  ON atithi_product_v1.cookie_sessions (tenant_id, user_id, created_at DESC)
  WHERE revoked_at IS NULL;

-- Enforce ENABLE + FORCE ROW LEVEL SECURITY scoped to `app.tenant_id`
ALTER TABLE atithi_product_v1.cookie_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.cookie_sessions FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.cookie_sessions;
CREATE POLICY tenant_isolation ON atithi_product_v1.cookie_sessions
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

-- SECURITY DEFINER lookup helper for pre-tenant digest resolution (never lists or exposes raw tokens).
CREATE OR REPLACE FUNCTION atithi_product_v1.lookup_cookie_session_by_digest(p_session_digest TEXT)
RETURNS TABLE (
  session_digest      TEXT,
  tenant_id           UUID,
  user_id             UUID,
  role                TEXT,
  created_at          TIMESTAMPTZ,
  last_seen_at        TIMESTAMPTZ,
  idle_expires_at     TIMESTAMPTZ,
  absolute_expires_at TIMESTAMPTZ,
  revoked_at          TIMESTAMPTZ,
  revoke_reason       TEXT,
  rotated_to_digest   TEXT,
  user_role           TEXT,
  user_display_name   TEXT,
  user_property_id    UUID,
  user_active         BOOLEAN
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = atithi_product_v1, pg_temp
AS $$
  SELECT
    cs.session_digest,
    cs.tenant_id,
    cs.user_id,
    cs.role,
    cs.created_at,
    cs.last_seen_at,
    cs.idle_expires_at,
    cs.absolute_expires_at,
    cs.revoked_at,
    cs.revoke_reason,
    cs.rotated_to_digest,
    u.role AS user_role,
    u.display_name AS user_display_name,
    u.property_id AS user_property_id,
    u.active AS user_active
  FROM atithi_product_v1.cookie_sessions cs
  JOIN atithi_product_v1.users u
    ON u.tenant_id = cs.tenant_id AND u.id = cs.user_id
  WHERE cs.session_digest = lower(btrim(p_session_digest))
    AND p_session_digest ~ '^[0-9a-f]{64}$'
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION atithi_product_v1.lookup_cookie_session_by_digest(TEXT) FROM PUBLIC;

DO $$
DECLARE
  v_proc_oid    OID;
  v_secdef      BOOLEAN;
  v_owner_name  TEXT;
  v_can_bypass  BOOLEAN;
BEGIN
  SELECT p.oid, p.prosecdef, r.rolname, (r.rolsuper OR r.rolbypassrls)
    INTO v_proc_oid, v_secdef, v_owner_name, v_can_bypass
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  JOIN pg_roles r ON r.oid = p.proowner
  WHERE n.nspname = 'atithi_product_v1'
    AND p.proname = 'lookup_cookie_session_by_digest'
    AND pg_get_function_identity_arguments(p.oid) = 'p_session_digest text';

  IF v_proc_oid IS NULL THEN
    RAISE EXCEPTION 'V4-08A.1: atithi_product_v1.lookup_cookie_session_by_digest(text) not found';
  END IF;
  IF NOT COALESCE(v_secdef, false) THEN
    RAISE EXCEPTION 'V4-08A.1: lookup_cookie_session_by_digest must be SECURITY DEFINER';
  END IF;
  IF NOT COALESCE(v_can_bypass, false) THEN
    RAISE EXCEPTION 'V4-08A.1: lookup_cookie_session_by_digest owner (%) must have SUPERUSER or BYPASSRLS', v_owner_name;
  END IF;
  IF has_function_privilege('public', v_proc_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'V4-08A.1: PUBLIC EXECUTE privilege must be revoked on lookup_cookie_session_by_digest';
  END IF;
END $$;

-- Least-privilege grants for `app_runtime` (SELECT, INSERT, UPDATE only — durable audit/revocation rows never deleted)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT USAGE ON SCHEMA atithi_product_v1 TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.require_tenant_id() TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.lookup_cookie_session_by_digest(TEXT) TO app_runtime;

    GRANT SELECT, INSERT, UPDATE ON atithi_product_v1.cookie_sessions TO app_runtime;
    REVOKE DELETE, TRUNCATE ON atithi_product_v1.cookie_sessions FROM app_runtime;
  END IF;
END $$;

COMMIT;
