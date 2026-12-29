-- AtithiOps V14.88 — Wave V4-08A.3 (Commit 1 of 2): ADMIN TOTP MFA & Step-Up Grants
-- Additive tables in schema `atithi_product_v1`:
--   1. `admin_mfa`                (AES-256-GCM encrypted TOTP seed, key_version, anti-replay last_step, durable lockout, epoch)
--   2. `admin_mfa_recovery_codes` (128-bit single-use recovery codes, keyed HMAC-SHA256 digest only)
--   3. `admin_mfa_sessions`       (session-bound MFA state machine: PENDING / RECOVERY / VERIFIED)
--   4. `admin_step_up_grants`     (action-bound 5-min single-use step-up tokens: token_digest + intent_digest)
--
-- Keeps all prior migrations (001..023) and `atithi_v14` 100% untouched.
-- Reuses canonical `atithi_product_v1.require_tenant_id()`.
-- Fully idempotent (safe to apply repeatedly).
-- Enforces ENABLE + FORCE ROW LEVEL SECURITY scoped to `app.tenant_id`.

BEGIN;

CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

CREATE TABLE IF NOT EXISTS atithi_product_v1.admin_mfa (
  tenant_id             UUID NOT NULL,
  user_id               UUID NOT NULL,
  encrypted_seed        BYTEA NOT NULL,
  key_version           INTEGER NOT NULL DEFAULT 1 CHECK (key_version >= 1),
  enabled_at            TIMESTAMPTZ NULL,
  last_step             BIGINT NOT NULL DEFAULT -1 CHECK (last_step >= -1),
  failed_attempts       SMALLINT NOT NULL DEFAULT 0 CHECK (failed_attempts BETWEEN 0 AND 5),
  locked_until          TIMESTAMPTZ NULL,
  epoch                 INTEGER NOT NULL DEFAULT 1 CHECK (epoch >= 1),
  enrollment_digest     TEXT NULL CHECK (
    enrollment_digest IS NULL OR enrollment_digest ~ '^[0-9a-f]{64}$'
  ),
  enrollment_expires_at TIMESTAMPTZ NULL,
  PRIMARY KEY (tenant_id, user_id),
  CONSTRAINT fk_admin_mfa_user
    FOREIGN KEY (tenant_id, user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS atithi_product_v1.admin_mfa_recovery_codes (
  tenant_id   UUID NOT NULL,
  id          UUID NOT NULL,
  user_id     UUID NOT NULL,
  code_digest TEXT NOT NULL CHECK (code_digest ~ '^[0-9a-f]{64}$'),
  epoch       INTEGER NOT NULL CHECK (epoch >= 1),
  used_at     TIMESTAMPTZ NULL,
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT uq_admin_mfa_recovery_codes_digest
    UNIQUE (tenant_id, user_id, epoch, code_digest),
  CONSTRAINT fk_admin_mfa_recovery_codes_user
    FOREIGN KEY (tenant_id, user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_admin_mfa_recovery_codes_active
  ON atithi_product_v1.admin_mfa_recovery_codes (tenant_id, user_id, epoch)
  WHERE used_at IS NULL;

CREATE TABLE IF NOT EXISTS atithi_product_v1.admin_mfa_sessions (
  tenant_id      UUID NOT NULL,
  session_digest TEXT NOT NULL CHECK (session_digest ~ '^[0-9a-f]{64}$'),
  user_id        UUID NOT NULL,
  epoch          INTEGER NOT NULL CHECK (epoch >= 1),
  state          TEXT NOT NULL CHECK (state IN ('PENDING', 'RECOVERY', 'VERIFIED')),
  verified_at    TIMESTAMPTZ NULL,
  expires_at     TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (tenant_id, session_digest),
  CONSTRAINT chk_admin_mfa_sessions_verified_ts
    CHECK ((state <> 'VERIFIED') OR verified_at IS NOT NULL),
  CONSTRAINT fk_admin_mfa_sessions_user
    FOREIGN KEY (tenant_id, user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_admin_mfa_sessions_cookie_session
    FOREIGN KEY (tenant_id, session_digest)
    REFERENCES atithi_product_v1.cookie_sessions (tenant_id, session_digest)
);

CREATE INDEX IF NOT EXISTS idx_admin_mfa_sessions_user_expiry
  ON atithi_product_v1.admin_mfa_sessions (tenant_id, user_id, expires_at DESC);

CREATE TABLE IF NOT EXISTS atithi_product_v1.admin_step_up_grants (
  tenant_id      UUID NOT NULL,
  token_digest   TEXT NOT NULL CHECK (token_digest ~ '^[0-9a-f]{64}$'),
  session_digest TEXT NOT NULL CHECK (session_digest ~ '^[0-9a-f]{64}$'),
  user_id        UUID NOT NULL,
  intent_digest  TEXT NOT NULL CHECK (intent_digest ~ '^[0-9a-f]{64}$'),
  issued_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at     TIMESTAMPTZ NOT NULL,
  consumed_at    TIMESTAMPTZ NULL,
  PRIMARY KEY (tenant_id, token_digest),
  CONSTRAINT chk_admin_step_up_grants_ttl
    CHECK (
      expires_at >= issued_at
      AND (expires_at - issued_at) <= interval '5 minutes'
    ),
  CONSTRAINT fk_admin_step_up_grants_user
    FOREIGN KEY (tenant_id, user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_admin_step_up_grants_cookie_session
    FOREIGN KEY (tenant_id, session_digest)
    REFERENCES atithi_product_v1.cookie_sessions (tenant_id, session_digest)
);

CREATE INDEX IF NOT EXISTS idx_admin_step_up_grants_session_intent
  ON atithi_product_v1.admin_step_up_grants (tenant_id, session_digest, intent_digest)
  WHERE consumed_at IS NULL;

-- Enforce ENABLE + FORCE ROW LEVEL SECURITY scoped to `app.tenant_id` on all 4 tables
ALTER TABLE atithi_product_v1.admin_mfa ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.admin_mfa FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.admin_mfa;
CREATE POLICY tenant_isolation ON atithi_product_v1.admin_mfa
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

ALTER TABLE atithi_product_v1.admin_mfa_recovery_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.admin_mfa_recovery_codes FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.admin_mfa_recovery_codes;
CREATE POLICY tenant_isolation ON atithi_product_v1.admin_mfa_recovery_codes
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

ALTER TABLE atithi_product_v1.admin_mfa_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.admin_mfa_sessions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.admin_mfa_sessions;
CREATE POLICY tenant_isolation ON atithi_product_v1.admin_mfa_sessions
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

ALTER TABLE atithi_product_v1.admin_step_up_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.admin_step_up_grants FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.admin_step_up_grants;
CREATE POLICY tenant_isolation ON atithi_product_v1.admin_step_up_grants
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

-- Least-privilege grants for `app_runtime` (SELECT, INSERT, UPDATE only — durable audit/lockout/consumption state never deleted)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT USAGE ON SCHEMA atithi_product_v1 TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.require_tenant_id() TO app_runtime;

    GRANT SELECT, INSERT, UPDATE ON
      atithi_product_v1.admin_mfa,
      atithi_product_v1.admin_mfa_recovery_codes,
      atithi_product_v1.admin_mfa_sessions,
      atithi_product_v1.admin_step_up_grants
      TO app_runtime;
    REVOKE DELETE, TRUNCATE ON
      atithi_product_v1.admin_mfa,
      atithi_product_v1.admin_mfa_recovery_codes,
      atithi_product_v1.admin_mfa_sessions,
      atithi_product_v1.admin_step_up_grants
      FROM app_runtime;
  END IF;
END $$;

COMMIT;
