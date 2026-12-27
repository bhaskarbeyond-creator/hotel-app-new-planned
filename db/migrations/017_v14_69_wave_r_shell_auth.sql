-- AtithiOps V14.69 — Wave R Shell & Auth Operations
-- Tables in schema `atithi_product_v1`:
--   1. `client_error_reports` (append-only: SELECT, INSERT only + deny_row_mutation triggers)
--   2. `auth_otp_challenges`  (SHA-256 OTP digest + masked destination only; ZERO raw OTP/PII)
--   3. `tenant_role_contexts` (assigned active tenant/role contexts per user)
--   4. `auth_sessions_meta`   (session expiry metadata only; ZERO bearer tokens/secrets)
--
-- Keeps all prior migrations (001..016) and `atithi_v14` 100% untouched.
-- Reuses canonical `atithi_product_v1.require_tenant_id()` & `atithi_product_v1.deny_row_mutation()`.
-- Fully idempotent (safe to apply repeatedly).
-- Enforces ENABLE + FORCE ROW LEVEL SECURITY scoped to `app.tenant_id`.
-- ₹0 worker fee forever. ZERO worker wallet/balance columns.
-- ZERO raw OTP, bearer tokens, passwords, Aadhaar, PAN, phone, email, or exact GPS.

BEGIN;

CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

-- 1. client_error_reports (X-02: append-only scrubbed client error reports)
CREATE TABLE IF NOT EXISTS atithi_product_v1.client_error_reports (
  id                 UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id          UUID NOT NULL,
  actor_user_id      UUID NULL,
  error_ref          TEXT NOT NULL CHECK (char_length(error_ref) BETWEEN 6 AND 64),
  route_key          TEXT NOT NULL CHECK (char_length(route_key) BETWEEN 1 AND 120),
  error_code         TEXT NOT NULL CHECK (char_length(error_code) BETWEEN 1 AND 64),
  scrubbed_message   TEXT NOT NULL CHECK (char_length(scrubbed_message) BETWEEN 1 AND 240),
  user_agent_family  TEXT NOT NULL CHECK (char_length(user_agent_family) BETWEEN 1 AND 64),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT uq_client_error_reports_ref
    UNIQUE (tenant_id, error_ref),
  CONSTRAINT fk_client_error_reports_actor
    FOREIGN KEY (tenant_id, actor_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_client_error_reports_tenant_created
  ON atithi_product_v1.client_error_reports (tenant_id, created_at DESC, id DESC);

DROP TRIGGER IF EXISTS trg_client_error_reports_no_row_mut ON atithi_product_v1.client_error_reports;
CREATE TRIGGER trg_client_error_reports_no_row_mut
  BEFORE UPDATE OR DELETE ON atithi_product_v1.client_error_reports
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_client_error_reports_no_truncate ON atithi_product_v1.client_error_reports;
CREATE TRIGGER trg_client_error_reports_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.client_error_reports
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

-- 2. auth_otp_challenges (A1/A2: SHA-256 OTP digest & last-4 masked destination ONLY)
CREATE TABLE IF NOT EXISTS atithi_product_v1.auth_otp_challenges (
  id                  UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id           UUID NOT NULL,
  channel             TEXT NOT NULL CHECK (channel IN ('PHONE', 'EMAIL')),
  destination_masked  TEXT NOT NULL CHECK (char_length(destination_masked) BETWEEN 4 AND 32),
  otp_sha256          TEXT NOT NULL CHECK (char_length(otp_sha256) = 64 AND otp_sha256 ~ '^[0-9a-f]{64}$'),
  attempts            INT NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts        INT NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 10),
  cooldown_until      TIMESTAMPTZ NOT NULL,
  expires_at          TIMESTAMPTZ NOT NULL,
  consumed_at         TIMESTAMPTZ NULL,
  status              TEXT NOT NULL CHECK (status IN ('PENDING', 'VERIFIED', 'EXPIRED', 'LOCKED')),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT chk_auth_otp_attempts_bound
    CHECK (attempts <= max_attempts)
);

CREATE INDEX IF NOT EXISTS idx_auth_otp_challenges_tenant_dest_created
  ON atithi_product_v1.auth_otp_challenges (tenant_id, channel, destination_masked, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_auth_otp_challenges_tenant_status_exp
  ON atithi_product_v1.auth_otp_challenges (tenant_id, status, expires_at);

-- 3. tenant_role_contexts (A3: assigned active tenant/role contexts per user)
CREATE TABLE IF NOT EXISTS atithi_product_v1.tenant_role_contexts (
  id             UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id      UUID NOT NULL,
  user_id        UUID NOT NULL,
  role_code      TEXT NOT NULL CHECK (role_code IN ('ADMIN', 'BUYER', 'AGENCY', 'WORKER', 'OPERATOR')),
  display_label  TEXT NOT NULL CHECK (char_length(display_label) BETWEEN 1 AND 120),
  is_active      BOOLEAN NOT NULL DEFAULT true,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT uq_tenant_role_contexts_user_role
    UNIQUE (tenant_id, user_id, role_code),
  CONSTRAINT fk_tenant_role_contexts_user
    FOREIGN KEY (tenant_id, user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_tenant_role_contexts_tenant_user_active
  ON atithi_product_v1.tenant_role_contexts (tenant_id, user_id, is_active);

-- 4. auth_sessions_meta (A4: metadata-only session expiry tracking — ZERO tokens)
CREATE TABLE IF NOT EXISTS atithi_product_v1.auth_sessions_meta (
  id            UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL,
  user_id       UUID NOT NULL,
  role_code     TEXT NOT NULL CHECK (role_code IN ('ADMIN', 'BUYER', 'AGENCY', 'WORKER', 'OPERATOR')),
  expires_at    TIMESTAMPTZ NOT NULL,
  last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at    TIMESTAMPTZ NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT fk_auth_sessions_meta_user
    FOREIGN KEY (tenant_id, user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_auth_sessions_meta_tenant_user_active
  ON atithi_product_v1.auth_sessions_meta (tenant_id, user_id, created_at DESC);

-- Enforce ENABLE + FORCE ROW LEVEL SECURITY on all four Wave R tables
DO $$
DECLARE
  v_table TEXT;
  v_tables TEXT[] := ARRAY[
    'client_error_reports',
    'auth_otp_challenges',
    'tenant_role_contexts',
    'auth_sessions_meta'
  ];
BEGIN
  FOREACH v_table IN ARRAY v_tables LOOP
    EXECUTE format('ALTER TABLE atithi_product_v1.%I ENABLE ROW LEVEL SECURITY', v_table);
    EXECUTE format('ALTER TABLE atithi_product_v1.%I FORCE ROW LEVEL SECURITY', v_table);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.%I', v_table);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON atithi_product_v1.%I USING (tenant_id = atithi_product_v1.require_tenant_id()) WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id())',
      v_table
    );
  END LOOP;
END $$;

-- Least-privilege grants for `app_runtime`
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT USAGE ON SCHEMA atithi_product_v1 TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.require_tenant_id() TO app_runtime;

    -- client_error_reports is append-only (SELECT, INSERT only)
    GRANT SELECT, INSERT ON atithi_product_v1.client_error_reports TO app_runtime;
    REVOKE UPDATE, DELETE, TRUNCATE ON atithi_product_v1.client_error_reports FROM app_runtime;

    -- auth_otp_challenges, tenant_role_contexts, auth_sessions_meta: SELECT, INSERT, UPDATE only
    GRANT SELECT, INSERT, UPDATE ON
      atithi_product_v1.auth_otp_challenges,
      atithi_product_v1.tenant_role_contexts,
      atithi_product_v1.auth_sessions_meta
    TO app_runtime;
    REVOKE DELETE, TRUNCATE ON
      atithi_product_v1.auth_otp_challenges,
      atithi_product_v1.tenant_role_contexts,
      atithi_product_v1.auth_sessions_meta
    FROM app_runtime;
  END IF;
END $$;

COMMIT;
