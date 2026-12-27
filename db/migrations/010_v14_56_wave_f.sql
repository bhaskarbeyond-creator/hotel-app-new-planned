-- AtithiOps V14.56 — Wave F Additive Governance, DPDP Export/Erasure, Outbox, Multi-City Config & Maker-Checker Approvals (`atithi_product_v1`)
-- Keeps all prior migrations (001..009) and `atithi_v14` 100% untouched.
-- Reuses canonical `atithi_product_v1.require_tenant_id()` and `atithi_product_v1.deny_row_mutation()`.
-- Safe to run repeatedly (fully idempotent).
-- Enforces ENABLE + FORCE ROW LEVEL SECURITY scoped to `app.tenant_id`.
-- ZERO raw Aadhaar/PAN/OTP/tokens/secrets, ZERO worker wallets, ZERO pooled funds.

BEGIN;

CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

-- 1. dpdp_requests — DPDP Rule 14 export/erasure request workflow with optimistic locking & retention/legal hold flags
CREATE TABLE IF NOT EXISTS atithi_product_v1.dpdp_requests (
  id                         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id                  UUID NOT NULL,
  requester_user_id          UUID NOT NULL,
  request_kind               TEXT NOT NULL CHECK (request_kind IN ('EXPORT', 'ERASURE')),
  status                     TEXT NOT NULL DEFAULT 'REQUESTED' CHECK (
    status IN ('REQUESTED', 'VERIFIED', 'BLOCKED_LEGAL_HOLD', 'BLOCKED_RETENTION', 'COMPLETED', 'REJECTED')
  ),
  legal_hold                 BOOLEAN NOT NULL DEFAULT false,
  statutory_retention_until  DATE NULL,
  reason_note                TEXT NOT NULL CHECK (char_length(btrim(reason_note)) BETWEEN 1 AND 250),
  row_version                INT NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_dpdp_requests_tenant_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_dpdp_requests_requester
    FOREIGN KEY (tenant_id, requester_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_dpdp_requests_tenant_created_id
  ON atithi_product_v1.dpdp_requests (tenant_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_dpdp_requests_tenant_requester_created
  ON atithi_product_v1.dpdp_requests (tenant_id, requester_user_id, created_at DESC, id DESC);

-- 2. dpdp_request_outcomes — strictly append-only audit trail for every DPDP request lifecycle transition
CREATE TABLE IF NOT EXISTS atithi_product_v1.dpdp_request_outcomes (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID NOT NULL,
  request_id      UUID NOT NULL,
  actor_user_id   UUID NOT NULL,
  outcome_status  TEXT NOT NULL CHECK (
    outcome_status IN ('REQUESTED', 'VERIFIED', 'BLOCKED_LEGAL_HOLD', 'BLOCKED_RETENTION', 'COMPLETED', 'REJECTED')
  ),
  summary         TEXT NOT NULL CHECK (char_length(btrim(summary)) BETWEEN 1 AND 250),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_dpdp_request_outcomes_request
    FOREIGN KEY (tenant_id, request_id)
    REFERENCES atithi_product_v1.dpdp_requests (tenant_id, id),
  CONSTRAINT fk_dpdp_request_outcomes_actor
    FOREIGN KEY (tenant_id, actor_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_dpdp_request_outcomes_tenant_request_created
  ON atithi_product_v1.dpdp_request_outcomes (tenant_id, request_id, created_at DESC, id DESC);

DROP TRIGGER IF EXISTS trg_dpdp_request_outcomes_immutable ON atithi_product_v1.dpdp_request_outcomes;
CREATE TRIGGER trg_dpdp_request_outcomes_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.dpdp_request_outcomes
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_dpdp_request_outcomes_no_truncate ON atithi_product_v1.dpdp_request_outcomes;
CREATE TRIGGER trg_dpdp_request_outcomes_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.dpdp_request_outcomes
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

-- 3. notification_templates — localized EN/TE/HI templates with approval flag
CREATE TABLE IF NOT EXISTS atithi_product_v1.notification_templates (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID NOT NULL,
  template_key   TEXT NOT NULL CHECK (template_key::text COLLATE "C" ~ '^[a-z0-9_.-]{3,64}$'),
  purpose        TEXT NOT NULL CHECK (char_length(btrim(purpose)) BETWEEN 1 AND 64),
  locale         TEXT NOT NULL CHECK (locale IN ('en', 'te', 'hi')),
  body_template  TEXT NOT NULL CHECK (char_length(btrim(body_template)) BETWEEN 1 AND 500),
  approved       BOOLEAN NOT NULL DEFAULT false,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_notification_templates_key_locale UNIQUE (tenant_id, template_key, locale)
);

CREATE INDEX IF NOT EXISTS idx_notification_templates_tenant_created_id
  ON atithi_product_v1.notification_templates (tenant_id, created_at DESC, id DESC);

-- 4. notification_outbox — queue & atomic claim state machine ONLY (NO live WhatsApp dispatch)
CREATE TABLE IF NOT EXISTS atithi_product_v1.notification_outbox (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          UUID NOT NULL,
  recipient_user_id  UUID NOT NULL,
  template_key       TEXT NOT NULL CHECK (template_key::text COLLATE "C" ~ '^[a-z0-9_.-]{3,64}$'),
  purpose            TEXT NOT NULL CHECK (char_length(btrim(purpose)) BETWEEN 1 AND 64),
  locale             TEXT NOT NULL CHECK (locale IN ('en', 'te', 'hi')),
  idempotency_key    TEXT NOT NULL CHECK (char_length(btrim(idempotency_key)) BETWEEN 1 AND 128),
  status             TEXT NOT NULL DEFAULT 'PENDING' CHECK (
    status IN ('PENDING', 'CLAIMED', 'SENT', 'FAILED', 'CANCELLED')
  ),
  attempts           INT NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts       INT NOT NULL DEFAULT 3 CHECK (max_attempts BETWEEN 1 AND 10),
  lease_until        TIMESTAMPTZ NULL,
  claimed_by         TEXT NULL CHECK (claimed_by IS NULL OR char_length(btrim(claimed_by)) BETWEEN 1 AND 128),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_notification_outbox_tenant_idem UNIQUE (tenant_id, idempotency_key),
  CONSTRAINT fk_notification_outbox_recipient
    FOREIGN KEY (tenant_id, recipient_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_notification_outbox_tenant_created_id
  ON atithi_product_v1.notification_outbox (tenant_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_notification_outbox_claimable
  ON atithi_product_v1.notification_outbox (tenant_id, status, lease_until, created_at ASC, id ASC)
  WHERE status IN ('PENDING', 'CLAIMED');

-- 5. city_launch_configs — default-deny per city launch gating
CREATE TABLE IF NOT EXISTS atithi_product_v1.city_launch_configs (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           UUID NOT NULL,
  city_code           TEXT NOT NULL CHECK (city_code::text COLLATE "C" ~ '^[A-Z]{2,8}$'),
  city_name           TEXT NOT NULL CHECK (char_length(btrim(city_name)) BETWEEN 1 AND 80),
  launch_enabled      BOOLEAN NOT NULL DEFAULT false,
  pilot_tier          TEXT NOT NULL DEFAULT 'DARK' CHECK (pilot_tier IN ('DARK', 'PILOT_ONLY', 'GENERAL')),
  updated_by_user_id  UUID NOT NULL,
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_city_launch_configs_tenant_code UNIQUE (tenant_id, city_code),
  CONSTRAINT fk_city_launch_configs_updated_by
    FOREIGN KEY (tenant_id, updated_by_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_city_launch_configs_tenant_updated_id
  ON atithi_product_v1.city_launch_configs (tenant_id, updated_at DESC, id DESC);

-- 6. policy_approvals — strictly append-only maker-checker ledger (DB-enforced no self-approval)
CREATE TABLE IF NOT EXISTS atithi_product_v1.policy_approvals (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID NOT NULL,
  policy_key       TEXT NOT NULL CHECK (policy_key::text COLLATE "C" ~ '^[a-z0-9_.-]{3,64}$'),
  version          INT NOT NULL CHECK (version >= 1),
  policy_sha256    TEXT NOT NULL CHECK (policy_sha256::text COLLATE "C" ~ '^[0-9a-f]{64}$'),
  maker_user_id    UUID NOT NULL,
  checker_user_id  UUID NOT NULL,
  decision         TEXT NOT NULL CHECK (decision IN ('APPROVED', 'REJECTED')),
  effective_date   DATE NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_policy_approvals_no_self CHECK (maker_user_id <> checker_user_id),
  CONSTRAINT uq_policy_approvals_key_version UNIQUE (tenant_id, policy_key, version),
  CONSTRAINT fk_policy_approvals_maker
    FOREIGN KEY (tenant_id, maker_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_policy_approvals_checker
    FOREIGN KEY (tenant_id, checker_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_policy_approvals_tenant_created_id
  ON atithi_product_v1.policy_approvals (tenant_id, created_at DESC, id DESC);

DROP TRIGGER IF EXISTS trg_policy_approvals_immutable ON atithi_product_v1.policy_approvals;
CREATE TRIGGER trg_policy_approvals_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.policy_approvals
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_policy_approvals_no_truncate ON atithi_product_v1.policy_approvals;
CREATE TRIGGER trg_policy_approvals_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.policy_approvals
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

-- Enforce ENABLE + FORCE ROW LEVEL SECURITY on ALL 6 Wave F tables
DO $$
DECLARE
  v_table TEXT;
  v_tables TEXT[] := ARRAY[
    'dpdp_requests',
    'dpdp_request_outcomes',
    'notification_templates',
    'notification_outbox',
    'city_launch_configs',
    'policy_approvals'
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

-- Minimal least-privilege grants for `app_runtime` (guarded if role does not exist yet)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT USAGE ON SCHEMA atithi_product_v1 TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.require_tenant_id() TO app_runtime;
    GRANT SELECT, INSERT, UPDATE ON
      atithi_product_v1.dpdp_requests,
      atithi_product_v1.notification_templates,
      atithi_product_v1.notification_outbox,
      atithi_product_v1.city_launch_configs
    TO app_runtime;
    REVOKE DELETE, TRUNCATE ON
      atithi_product_v1.dpdp_requests,
      atithi_product_v1.notification_templates,
      atithi_product_v1.notification_outbox,
      atithi_product_v1.city_launch_configs
    FROM app_runtime;
    GRANT SELECT, INSERT ON
      atithi_product_v1.dpdp_request_outcomes,
      atithi_product_v1.policy_approvals
    TO app_runtime;
    REVOKE UPDATE, DELETE, TRUNCATE ON
      atithi_product_v1.dpdp_request_outcomes,
      atithi_product_v1.policy_approvals
    FROM app_runtime;
  END IF;
END $$;

COMMIT;
