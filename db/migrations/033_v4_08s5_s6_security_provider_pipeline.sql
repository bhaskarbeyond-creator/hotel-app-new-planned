-- AtithiOps V15.06 — Wave V4-08S.5/S.6-PRE: Security & Provider Pipeline Migration
-- Additive, double-apply idempotent migration in schema `atithi_product_v1`:
--   [A] Hardens `atithi_product_v1.sessions` (004_) with `last_seen_at`, `idle_expires_at`,
--       revokes legacy NULL-activity sessions, adds `chk_sessions_idle_window` and partial
--       index `idx_sessions_tenant_idle`, and reaffirms FORCE RLS + `app_runtime` SELECT/INSERT/UPDATE only.
--   [B] Enforces strict 4-role allowlist ('ADMIN', 'BUYER', 'AGENCY', 'WORKER') on active rows
--       of `tenant_role_contexts` and `auth_sessions_meta` (017_) via guarded NOT VALID CHECKs
--       and deactivates/revokes any existing 'OPERATOR' records.
--   [C] Creates append-only `provider_webhook_events` and `provider_webhook_attempts`, creates
--       `security_barrier` + `security_invoker` view `provider_webhook_latest_status`, and
--       upgrades `notification_outbox` (010_) for durable dispatch lease/state transitions.
--
-- Keeps all prior migrations (001..032) and `atithi_v14` 100% untouched.
-- Reuses canonical `atithi_product_v1.require_tenant_id()` & `atithi_product_v1.deny_row_mutation()`.
-- Stores ZERO raw webhook payloads, PII, phones, Aadhaar, PAN, or bank account details.
-- Safe to apply repeatedly on empty or populated databases.

BEGIN;

CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

-- ============================================================================
-- [A] Sessions hardening (`atithi_product_v1.sessions` from 004_:47-59)
-- ============================================================================
ALTER TABLE atithi_product_v1.sessions
  ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ NULL;

ALTER TABLE atithi_product_v1.sessions
  ADD COLUMN IF NOT EXISTS idle_expires_at TIMESTAMPTZ NULL;

-- Revoke any legacy active sessions lacking activity/idle-window bounds before CHECK
UPDATE atithi_product_v1.sessions
   SET revoked_at = clock_timestamp(),
       last_seen_at = NULL,
       idle_expires_at = NULL
 WHERE revoked_at IS NULL
   AND (last_seen_at IS NULL OR idle_expires_at IS NULL);

-- Normalize any pre-revoked rows with half-null activity timestamps before CHECK
UPDATE atithi_product_v1.sessions
   SET last_seen_at = NULL,
       idle_expires_at = NULL
 WHERE revoked_at IS NOT NULL
   AND ((last_seen_at IS NULL) <> (idle_expires_at IS NULL));

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'atithi_product_v1'
       AND t.relname = 'sessions'
       AND c.conname = 'chk_sessions_idle_window'
  ) THEN
    ALTER TABLE atithi_product_v1.sessions
      ADD CONSTRAINT chk_sessions_idle_window CHECK (
        (revoked_at IS NOT NULL AND last_seen_at IS NULL AND idle_expires_at IS NULL)
        OR (
          last_seen_at IS NOT NULL
          AND idle_expires_at IS NOT NULL
          AND last_seen_at >= created_at
          AND idle_expires_at >= last_seen_at
          AND idle_expires_at <= LEAST(expires_at, created_at + INTERVAL '8 hours')
        )
      );
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_sessions_tenant_idle
  ON atithi_product_v1.sessions (tenant_id, idle_expires_at)
  WHERE revoked_at IS NULL;

ALTER TABLE atithi_product_v1.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.sessions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.sessions;
CREATE POLICY tenant_isolation ON atithi_product_v1.sessions
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

REVOKE ALL ON TABLE atithi_product_v1.sessions FROM PUBLIC;

-- ============================================================================
-- [B] 4-Role Enforcement on `017_` context & session metadata tables
-- ============================================================================
UPDATE atithi_product_v1.tenant_role_contexts
   SET is_active = false
 WHERE role_code = 'OPERATOR'
   AND is_active = true;

UPDATE atithi_product_v1.auth_sessions_meta
   SET revoked_at = COALESCE(revoked_at, clock_timestamp())
 WHERE role_code = 'OPERATOR'
   AND revoked_at IS NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'atithi_product_v1'
       AND t.relname = 'tenant_role_contexts'
       AND c.conname = 'chk_tenant_role_contexts_four_roles_active'
  ) THEN
    ALTER TABLE atithi_product_v1.tenant_role_contexts
      ADD CONSTRAINT chk_tenant_role_contexts_four_roles_active
      CHECK (NOT is_active OR role_code IN ('ADMIN', 'BUYER', 'AGENCY', 'WORKER'))
      NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'atithi_product_v1'
       AND t.relname = 'auth_sessions_meta'
       AND c.conname = 'chk_auth_sessions_meta_four_roles_active'
  ) THEN
    ALTER TABLE atithi_product_v1.auth_sessions_meta
      ADD CONSTRAINT chk_auth_sessions_meta_four_roles_active
      CHECK (revoked_at IS NOT NULL OR role_code IN ('ADMIN', 'BUYER', 'AGENCY', 'WORKER'))
      NOT VALID;
  END IF;
END $$;

-- ============================================================================
-- [C] Durable Webhook Inbox, Attempts, Latest-Status View & Outbox Hardening
-- ============================================================================

-- 1. Append-only `provider_webhook_events` (zero raw payloads/PII/bank details)
CREATE TABLE IF NOT EXISTS atithi_product_v1.provider_webhook_events (
  tenant_id           UUID NOT NULL,
  id                  UUID NOT NULL DEFAULT gen_random_uuid(),
  provider            TEXT NOT NULL CHECK (
    provider IN ('RAZORPAY', 'RAZORPAY_PAYMENTS', 'RAZORPAYX', 'WHATSAPP', 'META_WA', 'CASHFREE')
  ),
  account_hash        TEXT NOT NULL CHECK (account_hash ~ '^[0-9a-f]{64}$'),
  event_key           TEXT NOT NULL CHECK (char_length(btrim(event_key)) BETWEEN 1 AND 160),
  event_type          TEXT NOT NULL CHECK (event_type::text COLLATE "C" ~ '^[A-Za-z0-9_.:-]{2,80}$'),
  payload_sha256      TEXT NOT NULL CHECK (payload_sha256 ~ '^[0-9a-f]{64}$'),
  signature_verified  BOOLEAN NOT NULL,
  received_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT uq_provider_webhook_events_dedup
    UNIQUE (tenant_id, provider, account_hash, event_key)
);

CREATE INDEX IF NOT EXISTS idx_provider_webhook_events_tenant_received_id
  ON atithi_product_v1.provider_webhook_events (tenant_id, received_at DESC, id DESC);

DROP TRIGGER IF EXISTS trg_provider_webhook_events_immutable ON atithi_product_v1.provider_webhook_events;
CREATE TRIGGER trg_provider_webhook_events_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.provider_webhook_events
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_provider_webhook_events_no_truncate ON atithi_product_v1.provider_webhook_events;
CREATE TRIGGER trg_provider_webhook_events_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.provider_webhook_events
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

ALTER TABLE atithi_product_v1.provider_webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.provider_webhook_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.provider_webhook_events;
CREATE POLICY tenant_isolation ON atithi_product_v1.provider_webhook_events
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

REVOKE ALL ON TABLE atithi_product_v1.provider_webhook_events FROM PUBLIC;

-- 2. Append-only `provider_webhook_attempts`
CREATE TABLE IF NOT EXISTS atithi_product_v1.provider_webhook_attempts (
  tenant_id        UUID NOT NULL,
  event_id         UUID NOT NULL,
  attempt_no       INT NOT NULL CHECK (attempt_no >= 1),
  status           TEXT NOT NULL CHECK (
    status IN ('PROCESSED', 'IGNORED', 'RETRY_WAIT', 'DEAD_LETTER')
  ),
  reason_code      TEXT NOT NULL CHECK (reason_code::text COLLATE "C" ~ '^[A-Z0-9_]{2,64}$'),
  http_status      INT NULL CHECK (http_status IS NULL OR http_status BETWEEN 100 AND 599),
  next_attempt_at  TIMESTAMPTZ NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, event_id, attempt_no),
  CONSTRAINT fk_provider_webhook_attempts_event
    FOREIGN KEY (tenant_id, event_id)
    REFERENCES atithi_product_v1.provider_webhook_events (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_provider_webhook_attempts_tenant_event_created
  ON atithi_product_v1.provider_webhook_attempts (tenant_id, event_id, created_at DESC);

DROP TRIGGER IF EXISTS trg_provider_webhook_attempts_immutable ON atithi_product_v1.provider_webhook_attempts;
CREATE TRIGGER trg_provider_webhook_attempts_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.provider_webhook_attempts
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_provider_webhook_attempts_no_truncate ON atithi_product_v1.provider_webhook_attempts;
CREATE TRIGGER trg_provider_webhook_attempts_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.provider_webhook_attempts
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

ALTER TABLE atithi_product_v1.provider_webhook_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.provider_webhook_attempts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.provider_webhook_attempts;
CREATE POLICY tenant_isolation ON atithi_product_v1.provider_webhook_attempts
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

REVOKE ALL ON TABLE atithi_product_v1.provider_webhook_attempts FROM PUBLIC;

-- 3. Security-barrier view `provider_webhook_latest_status` (derives latest attempt without updating inbox)
CREATE OR REPLACE VIEW atithi_product_v1.provider_webhook_latest_status
WITH (security_barrier = true, security_invoker = true) AS
SELECT
  e.tenant_id,
  e.id AS event_id,
  e.provider,
  e.account_hash,
  e.event_key,
  e.event_type,
  e.payload_sha256,
  e.signature_verified,
  e.received_at,
  COALESCE(a.attempt_no, 0) AS latest_attempt_no,
  COALESCE(a.status, 'PENDING') AS latest_status,
  a.reason_code AS latest_reason_code,
  a.next_attempt_at,
  a.created_at AS latest_attempt_at
FROM atithi_product_v1.provider_webhook_events e
LEFT JOIN LATERAL (
  SELECT
    pa.attempt_no,
    pa.status,
    pa.reason_code,
    pa.next_attempt_at,
    pa.created_at
  FROM atithi_product_v1.provider_webhook_attempts pa
  WHERE pa.tenant_id = e.tenant_id
    AND pa.event_id = e.id
  ORDER BY pa.created_at DESC, pa.attempt_no DESC
  LIMIT 1
) a ON true;

REVOKE ALL ON atithi_product_v1.provider_webhook_latest_status FROM PUBLIC;

-- 4. `atithi_product_v1.notification_outbox` (010_:88-116) upgrades
ALTER TABLE atithi_product_v1.notification_outbox
  ADD COLUMN IF NOT EXISTS request_fingerprint TEXT NULL;

ALTER TABLE atithi_product_v1.notification_outbox
  ADD COLUMN IF NOT EXISTS provider_message_hash TEXT NULL;

ALTER TABLE atithi_product_v1.notification_outbox
  ADD COLUMN IF NOT EXISTS claim_generation INT NOT NULL DEFAULT 0;

ALTER TABLE atithi_product_v1.notification_outbox
  ADD COLUMN IF NOT EXISTS dispatch_started_at TIMESTAMPTZ NULL;

ALTER TABLE atithi_product_v1.notification_outbox
  ADD COLUMN IF NOT EXISTS next_attempt_at TIMESTAMPTZ NULL;

DO $$
DECLARE
  v_conname TEXT;
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'atithi_product_v1'
       AND t.relname = 'notification_outbox'
       AND c.conname = 'chk_notification_outbox_request_fingerprint_hex'
  ) THEN
    ALTER TABLE atithi_product_v1.notification_outbox
      ADD CONSTRAINT chk_notification_outbox_request_fingerprint_hex
      CHECK (request_fingerprint IS NULL OR request_fingerprint ~ '^[0-9a-f]{64}$');
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'atithi_product_v1'
       AND t.relname = 'notification_outbox'
       AND c.conname = 'chk_notification_outbox_provider_message_hash_hex'
  ) THEN
    ALTER TABLE atithi_product_v1.notification_outbox
      ADD CONSTRAINT chk_notification_outbox_provider_message_hash_hex
      CHECK (provider_message_hash IS NULL OR provider_message_hash ~ '^[0-9a-f]{64}$');
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'atithi_product_v1'
       AND t.relname = 'notification_outbox'
       AND c.conname = 'chk_notification_outbox_claim_generation_nonneg'
  ) THEN
    ALTER TABLE atithi_product_v1.notification_outbox
      ADD CONSTRAINT chk_notification_outbox_claim_generation_nonneg
      CHECK (claim_generation >= 0);
  END IF;

  -- Look up unnamed inline `status` CHECK via pg_constraint and replace atomically in same tx
  FOR v_conname IN
    SELECT c.conname
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'atithi_product_v1'
       AND t.relname = 'notification_outbox'
       AND c.contype = 'c'
       AND c.conname <> 'chk_notification_outbox_status'
       AND pg_get_constraintdef(c.oid) ~ '\mstatus\M'
       AND pg_get_constraintdef(c.oid) ~ 'PENDING'
  LOOP
    EXECUTE format('ALTER TABLE atithi_product_v1.notification_outbox DROP CONSTRAINT %I', v_conname);
  END LOOP;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'atithi_product_v1'
       AND t.relname = 'notification_outbox'
       AND c.conname = 'chk_notification_outbox_status'
  ) THEN
    ALTER TABLE atithi_product_v1.notification_outbox
      ADD CONSTRAINT chk_notification_outbox_status CHECK (
        status IN (
          'PENDING',
          'CLAIMED',
          'DISPATCHING',
          'PROVIDER_ACCEPTED',
          'UNKNOWN_OUTCOME',
          'RETRY_WAIT',
          'DEAD_LETTER',
          'SENT',
          'FAILED'
        )
      );
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_notification_outbox_tenant_provider_msg_hash
  ON atithi_product_v1.notification_outbox (tenant_id, provider_message_hash)
  WHERE provider_message_hash IS NOT NULL;

DROP INDEX IF EXISTS atithi_product_v1.idx_notification_outbox_claimable;
CREATE INDEX IF NOT EXISTS idx_notification_outbox_claimable
  ON atithi_product_v1.notification_outbox (tenant_id, status, lease_until, next_attempt_at, created_at ASC, id ASC)
  WHERE status IN ('PENDING', 'RETRY_WAIT', 'DISPATCHING', 'UNKNOWN_OUTCOME');

ALTER TABLE atithi_product_v1.notification_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.notification_outbox FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.notification_outbox;
CREATE POLICY tenant_isolation ON atithi_product_v1.notification_outbox
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

REVOKE ALL ON TABLE atithi_product_v1.notification_outbox FROM PUBLIC;

-- ============================================================================
-- Least-privilege `app_runtime` grants under role-existence guard
-- ============================================================================
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT USAGE ON SCHEMA atithi_product_v1 TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.require_tenant_id() TO app_runtime;

    REVOKE ALL ON TABLE atithi_product_v1.sessions FROM app_runtime;
    GRANT SELECT, INSERT, UPDATE ON TABLE atithi_product_v1.sessions TO app_runtime;
    REVOKE DELETE, TRUNCATE ON TABLE atithi_product_v1.sessions FROM app_runtime;

    REVOKE ALL ON TABLE atithi_product_v1.notification_outbox FROM app_runtime;
    GRANT SELECT, INSERT, UPDATE ON TABLE atithi_product_v1.notification_outbox TO app_runtime;
    REVOKE DELETE, TRUNCATE ON TABLE atithi_product_v1.notification_outbox FROM app_runtime;

    REVOKE ALL ON TABLE
      atithi_product_v1.provider_webhook_events,
      atithi_product_v1.provider_webhook_attempts
    FROM app_runtime;
    GRANT SELECT, INSERT ON TABLE
      atithi_product_v1.provider_webhook_events,
      atithi_product_v1.provider_webhook_attempts
    TO app_runtime;
    REVOKE UPDATE, DELETE, TRUNCATE ON TABLE
      atithi_product_v1.provider_webhook_events,
      atithi_product_v1.provider_webhook_attempts
    FROM app_runtime;

    REVOKE ALL ON atithi_product_v1.provider_webhook_latest_status FROM app_runtime;
    GRANT SELECT ON atithi_product_v1.provider_webhook_latest_status TO app_runtime;
  END IF;
END $$;

COMMIT;
