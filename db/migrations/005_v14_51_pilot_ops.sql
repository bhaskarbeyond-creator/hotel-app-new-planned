-- AtithiOps V14.51.1 — Wave A Additive Pilot #001 Operational Schema (`atithi_product_v1`)
-- Keeps all prior migrations (001..004) and `atithi_v14` 100% untouched.
-- Safe to run repeatedly (fully idempotent, including upgrades from V14.51).
-- All 4 tables enforce ROW LEVEL SECURITY + FORCE ROW LEVEL SECURITY scoped to `app.tenant_id`.

BEGIN;

CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

-- Helper reused from 004_v14_29_product_v1.sql (created idempotently if missing)
CREATE OR REPLACE FUNCTION atithi_product_v1.require_tenant_id() RETURNS UUID
LANGUAGE plpgsql STABLE
SET search_path = atithi_product_v1, pg_temp AS $$
DECLARE
  v_raw TEXT;
BEGIN
  v_raw := current_setting('app.tenant_id', true);
  IF v_raw IS NULL OR btrim(v_raw) = '' THEN
    RAISE EXCEPTION 'Missing app.tenant_id session setting for tenant isolation'
      USING ERRCODE = '42501';
  END IF;
  RETURN v_raw::uuid;
END; $$;

CREATE OR REPLACE FUNCTION atithi_product_v1.deny_row_mutation() RETURNS trigger
LANGUAGE plpgsql
SET search_path = atithi_product_v1, pg_temp AS $$
BEGIN
  RAISE EXCEPTION '% is append-only (do not mutate, delete, or truncate records).', TG_TABLE_NAME;
END; $$;

-- 1. dpdp_consents (L1/L2) — append-only immutable consent / withdrawal / export audit log
CREATE TABLE IF NOT EXISTS atithi_product_v1.dpdp_consents (
  tenant_id       UUID NOT NULL,
  id              UUID NOT NULL,
  user_id         UUID NOT NULL,
  purpose         TEXT NOT NULL CHECK (char_length(btrim(purpose)) BETWEEN 1 AND 80),
  granted         BOOLEAN NOT NULL,
  request_type    TEXT NOT NULL CHECK (request_type IN ('CONSENT', 'WITHDRAW', 'EXPORT')),
  locale          TEXT NOT NULL CHECK (locale IN ('en', 'te', 'hi')),
  policy_version  TEXT NOT NULL CHECK (char_length(btrim(policy_version)) BETWEEN 1 AND 32),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_dpdp_consents_tenant_user_created
  ON atithi_product_v1.dpdp_consents (tenant_id, user_id, created_at DESC);

DROP TRIGGER IF EXISTS trg_dpdp_consents_immutable ON atithi_product_v1.dpdp_consents;
CREATE TRIGGER trg_dpdp_consents_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.dpdp_consents
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_dpdp_consents_no_truncate ON atithi_product_v1.dpdp_consents;
CREATE TRIGGER trg_dpdp_consents_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.dpdp_consents
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

-- 2. worker_kyc_docs (W-05) — masked last-4 metadata ONLY (ZERO raw Aadhaar/PAN columns)
-- A51-13: Strictly SELECT, INSERT only for `app_runtime` (no KYC update route exists).
CREATE TABLE IF NOT EXISTS atithi_product_v1.worker_kyc_docs (
  tenant_id       UUID NOT NULL,
  id              UUID NOT NULL,
  worker_user_id  UUID NOT NULL,
  doc_type        TEXT NOT NULL CHECK (doc_type IN ('AADHAAR', 'PAN')),
  last4_masked    TEXT NOT NULL,
  expiry_date     DATE NOT NULL,
  status          TEXT NOT NULL CHECK (status IN ('PENDING', 'VERIFIED', 'EXPIRING_SOON', 'EXPIRED', 'REJECTED')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT chk_worker_kyc_docs_masked_last4 CHECK (
    (doc_type = 'AADHAAR' AND last4_masked ~ '^[0-9]{4}$')
    OR (doc_type = 'PAN' AND last4_masked ~ '^[0-9]{3}[A-Za-z]$')
  )
);

CREATE INDEX IF NOT EXISTS idx_worker_kyc_docs_tenant_worker_created
  ON atithi_product_v1.worker_kyc_docs (tenant_id, worker_user_id, created_at DESC);

-- 3. shift_alerts (W-10) — worker running late / cannot make it / SOS standby alerts
CREATE TABLE IF NOT EXISTS atithi_product_v1.shift_alerts (
  tenant_id           UUID NOT NULL,
  id                  UUID NOT NULL,
  worker_user_id      UUID NOT NULL,
  created_by_user_id  UUID,
  shift_ref           TEXT NOT NULL CHECK (char_length(btrim(shift_ref)) BETWEEN 1 AND 64),
  alert_type          TEXT NOT NULL CHECK (alert_type IN ('RUNNING_LATE', 'CANNOT_MAKE_IT', 'SOS_STANDBY')),
  eta_minutes         INTEGER CHECK (eta_minutes IS NULL OR eta_minutes BETWEEN 0 AND 240),
  note                TEXT CHECK (note IS NULL OR char_length(note) <= 200),
  status              TEXT NOT NULL CHECK (status IN ('OPEN', 'ACKNOWLEDGED', 'RESOLVED')),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at         TIMESTAMPTZ,
  PRIMARY KEY (tenant_id, id)
);

-- A51-06: Idempotent upgrade for V14.51 databases
ALTER TABLE atithi_product_v1.shift_alerts
  ADD COLUMN IF NOT EXISTS created_by_user_id UUID;

CREATE INDEX IF NOT EXISTS idx_shift_alerts_tenant_status_created
  ON atithi_product_v1.shift_alerts (tenant_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_shift_alerts_tenant_worker_created
  ON atithi_product_v1.shift_alerts (tenant_id, worker_user_id, created_at DESC);

-- 4. agency_standby_pool (C2/C4) — masked standby roster for no-show replacement
CREATE TABLE IF NOT EXISTS atithi_product_v1.agency_standby_pool (
  tenant_id            UUID NOT NULL,
  id                   UUID NOT NULL,
  owner_agency_id      UUID,
  worker_label_masked  TEXT NOT NULL,
  role_name            TEXT NOT NULL CHECK (char_length(btrim(role_name)) BETWEEN 1 AND 64),
  priority_rank        INTEGER NOT NULL CHECK (priority_rank BETWEEN 1 AND 999),
  availability_status  TEXT NOT NULL CHECK (availability_status IN ('READY', 'ASSIGNED', 'UNAVAILABLE')),
  swap_reason          TEXT CHECK (swap_reason IS NULL OR char_length(swap_reason) <= 200),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id)
);

-- A51-06: Idempotent upgrade adding agency ownership scoping
ALTER TABLE atithi_product_v1.agency_standby_pool
  ADD COLUMN IF NOT EXISTS owner_agency_id UUID;

-- A511-04: Strict positive allowlist for generated masked roster aliases (e.g. WKR-1042, STF-0089).
-- Mathematically rejects Aadhaar, PAN, phones, Devanagari digits, spaces, and unmasked names.
ALTER TABLE atithi_product_v1.agency_standby_pool
  DROP CONSTRAINT IF EXISTS chk_agency_standby_label_masked;
ALTER TABLE atithi_product_v1.agency_standby_pool
  ADD CONSTRAINT chk_agency_standby_label_masked CHECK (
    char_length(worker_label_masked) BETWEEN 7 AND 11
    AND worker_label_masked::text COLLATE "C" ~ '^[A-Z]{2,4}-[0-9A-F]{4,6}$'
  );

-- A511-07: Constrain owner_agency_id to real users within the same tenant
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'atithi_product_v1'
      AND t.relname = 'agency_standby_pool'
      AND c.conname = 'fk_agency_standby_owner_agency'
  ) THEN
    ALTER TABLE atithi_product_v1.agency_standby_pool
      ADD CONSTRAINT fk_agency_standby_owner_agency
      FOREIGN KEY (tenant_id, owner_agency_id)
      REFERENCES atithi_product_v1.users(tenant_id, id);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_agency_standby_pool_tenant_status_rank
  ON atithi_product_v1.agency_standby_pool (tenant_id, availability_status, priority_rank ASC);

CREATE INDEX IF NOT EXISTS idx_agency_standby_pool_tenant_owner_rank
  ON atithi_product_v1.agency_standby_pool (tenant_id, owner_agency_id, availability_status, priority_rank ASC);

-- Force RLS + strict tenant isolation policy on ALL 4 Pilot Ops tables
DO $$
DECLARE
  v_table TEXT;
  v_tables TEXT[] := ARRAY[
    'dpdp_consents',
    'worker_kyc_docs',
    'shift_alerts',
    'agency_standby_pool'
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
    -- dpdp_consents and worker_kyc_docs are strictly SELECT, INSERT only (no UPDATE/DELETE/TRUNCATE)
    GRANT SELECT, INSERT ON
      atithi_product_v1.dpdp_consents,
      atithi_product_v1.worker_kyc_docs
    TO app_runtime;
    REVOKE UPDATE, DELETE, TRUNCATE ON
      atithi_product_v1.dpdp_consents,
      atithi_product_v1.worker_kyc_docs
    FROM app_runtime;
    -- shift_alerts and agency_standby_pool allow SELECT, INSERT, UPDATE (no DELETE or TRUNCATE)
    GRANT SELECT, INSERT, UPDATE ON
      atithi_product_v1.shift_alerts,
      atithi_product_v1.agency_standby_pool
    TO app_runtime;
    REVOKE DELETE, TRUNCATE ON
      atithi_product_v1.shift_alerts,
      atithi_product_v1.agency_standby_pool
    FROM app_runtime;
  END IF;
END $$;

COMMIT;
