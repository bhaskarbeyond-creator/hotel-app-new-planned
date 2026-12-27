-- AtithiOps V14.60 — Wave I Disputes, Recovery Split 55/45, Arbitration SLA & Worker Appeals (`atithi_product_v1`)
-- Keeps all prior migrations (001..012) and `atithi_v14` 100% untouched.
-- Reuses canonical `atithi_product_v1.require_tenant_id()` and `atithi_product_v1.deny_row_mutation()`.
-- Safe to run repeatedly (fully idempotent).
-- Enforces ENABLE + FORCE ROW LEVEL SECURITY scoped to `app.tenant_id`.
-- ₹0 worker fee forever (`worker_fee_deduction_paise = 0`). ZERO worker wallet/balance columns.
-- Hash-only evidence metadata (`evidence_sha256` 64 lowercase hex); ZERO binary storage or raw PII columns.

BEGIN;

CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

-- 1. dispute_cases (`D1..D5`) — tenant-isolated dispute records with deterministic 55/45 split & ₹0 worker fee
CREATE TABLE IF NOT EXISTS atithi_product_v1.dispute_cases (
  id                         UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id                  UUID NOT NULL,
  booking_id                 UUID NULL,
  opened_by_user_id          UUID NOT NULL,
  dispute_kind               TEXT NOT NULL CHECK (dispute_kind IN ('SHORTFALL', 'ATTENDANCE', 'QUALITY', 'INVOICE', 'OTHER')),
  status                     TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'UNDER_REVIEW', 'ARBITRATION', 'CLOSED')),
  claimed_paise              INTEGER NOT NULL CHECK (claimed_paise BETWEEN 0 AND 100000000),
  worker_fee_deduction_paise INTEGER NOT NULL DEFAULT 0 CHECK (worker_fee_deduction_paise = 0),
  disqualified_zero_fee      BOOLEAN NOT NULL DEFAULT false,
  recovery_split_buyer_pct   SMALLINT NOT NULL DEFAULT 55 CHECK (recovery_split_buyer_pct = 55),
  recovery_split_agency_pct  SMALLINT NOT NULL DEFAULT 45 CHECK (recovery_split_agency_pct = 45),
  evidence_sha256            TEXT NULL CHECK (evidence_sha256 IS NULL OR evidence_sha256::text COLLATE "C" ~ '^[0-9a-f]{64}$'),
  summary                    TEXT NOT NULL CHECK (char_length(btrim(summary)) BETWEEN 1 AND 300),
  sla_due_at                 TIMESTAMPTZ NOT NULL,
  row_version                INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT fk_dispute_cases_booking
    FOREIGN KEY (tenant_id, booking_id)
    REFERENCES atithi_product_v1.bookings (tenant_id, id),
  CONSTRAINT fk_dispute_cases_opened_by
    FOREIGN KEY (tenant_id, opened_by_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_dispute_cases_tenant_created
  ON atithi_product_v1.dispute_cases (tenant_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_dispute_cases_tenant_opener_created
  ON atithi_product_v1.dispute_cases (tenant_id, opened_by_user_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_dispute_cases_tenant_status_sla
  ON atithi_product_v1.dispute_cases (tenant_id, status, sla_due_at ASC);

-- 2. dispute_events — strictly append-only timeline for every dispute lifecycle action
CREATE TABLE IF NOT EXISTS atithi_product_v1.dispute_events (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID NOT NULL,
  dispute_id     UUID NOT NULL,
  actor_user_id  UUID NOT NULL,
  event_type     TEXT NOT NULL CHECK (event_type IN ('OPENED', 'EVIDENCE_ATTACHED', 'ESCALATED', 'CLOSED')),
  note           TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 300),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_dispute_events_case
    FOREIGN KEY (tenant_id, dispute_id)
    REFERENCES atithi_product_v1.dispute_cases (tenant_id, id),
  CONSTRAINT fk_dispute_events_actor
    FOREIGN KEY (tenant_id, actor_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_dispute_events_tenant_dispute_created
  ON atithi_product_v1.dispute_events (tenant_id, dispute_id, created_at ASC, id ASC);

DROP TRIGGER IF EXISTS trg_dispute_events_immutable ON atithi_product_v1.dispute_events;
CREATE TRIGGER trg_dispute_events_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.dispute_events
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_dispute_events_no_truncate ON atithi_product_v1.dispute_events;
CREATE TRIGGER trg_dispute_events_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.dispute_events
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

-- 3. worker_appeals (`W-09`) — worker fairness appeal records scoped to worker or admin
CREATE TABLE IF NOT EXISTS atithi_product_v1.worker_appeals (
  id               UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id        UUID NOT NULL,
  worker_user_id   UUID NOT NULL,
  booking_id       UUID NULL,
  appeal_kind      TEXT NOT NULL CHECK (appeal_kind IN ('RATING', 'PUNCTUALITY', 'NO_SHOW_FLAG')),
  status           TEXT NOT NULL DEFAULT 'SUBMITTED' CHECK (status IN ('SUBMITTED', 'UNDER_REVIEW', 'UPHELD', 'DISMISSED')),
  reason           TEXT NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 300),
  resolution_note  TEXT NULL CHECK (resolution_note IS NULL OR char_length(resolution_note) <= 300),
  row_version      INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT fk_worker_appeals_worker
    FOREIGN KEY (tenant_id, worker_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_worker_appeals_booking
    FOREIGN KEY (tenant_id, booking_id)
    REFERENCES atithi_product_v1.bookings (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_worker_appeals_tenant_created
  ON atithi_product_v1.worker_appeals (tenant_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_worker_appeals_tenant_worker_created
  ON atithi_product_v1.worker_appeals (tenant_id, worker_user_id, created_at DESC, id DESC);

-- Enforce ENABLE + FORCE ROW LEVEL SECURITY on all three Wave I tables
DO $$
DECLARE
  v_table TEXT;
  v_tables TEXT[] := ARRAY['dispute_cases', 'dispute_events', 'worker_appeals'];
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
    GRANT SELECT, INSERT, UPDATE ON atithi_product_v1.dispute_cases, atithi_product_v1.worker_appeals TO app_runtime;
    REVOKE DELETE, TRUNCATE ON atithi_product_v1.dispute_cases, atithi_product_v1.worker_appeals FROM app_runtime;
    GRANT SELECT, INSERT ON atithi_product_v1.dispute_events TO app_runtime;
    REVOKE UPDATE, DELETE, TRUNCATE ON atithi_product_v1.dispute_events FROM app_runtime;
  END IF;
END $$;

COMMIT;
