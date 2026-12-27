-- AtithiOps V14.76.0 — Wave X Dynamic Event Team Lead & Optional Buyer Appreciation Bonus
-- Tables in schema `atithi_product_v1`:
--   1. `team_lead_opt_ins`       (worker opt-in; default false, zero penalty)
--   2. `booking_team_leads`      (Model 4 rotation assignments; DELETE/TRUNCATE denied; max 1 active lead per booking)
--   3. `team_lead_attestations`  (strictly append-only advisory witness notes; UPDATE/DELETE/TRUNCATE denied)
-- Additive column:
--   - `atithi_product_v1.worker_payout_trackers.bonus_paise` (BIGINT NOT NULL DEFAULT 0 CHECK >= 0)
--
-- Strict invariants:
--   - Keeps migrations 001..021 and `atithi_v14` 100% untouched.
--   - Reuses canonical `atithi_product_v1.require_tenant_id()` & `atithi_product_v1.deny_row_mutation()`.
--   - Fully idempotent (safe to apply repeatedly).
--   - ENABLE + FORCE ROW LEVEL SECURITY scoped to `app.tenant_id`.
--   - ₹0 worker fee forever (`worker_fee_paise = 0` untouched), zero worker wallets,
--     zero customer tip collection / escrow / pooling / cash splitting.
--   - Team Lead NEVER approves attendance, OT, payouts, or disputes and NEVER writes `attendance_events`.

BEGIN;

CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

-- 1. team_lead_opt_ins (worker voluntary opt-in; default false, zero penalty)
CREATE TABLE IF NOT EXISTS atithi_product_v1.team_lead_opt_ins (
  tenant_id    UUID NOT NULL,
  worker_id    UUID NOT NULL,
  lead_opt_in  BOOLEAN NOT NULL DEFAULT false,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, worker_id),
  CONSTRAINT fk_team_lead_opt_ins_worker
    FOREIGN KEY (tenant_id, worker_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

-- 2. booking_team_leads (Model 4 rotation assignment + fail-safe continuity)
CREATE TABLE IF NOT EXISTS atithi_product_v1.booking_team_leads (
  id                   UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id            UUID NOT NULL,
  booking_id           UUID NOT NULL,
  worker_id            UUID NULL,
  assigned_by_user_id  UUID NOT NULL,
  status               TEXT NOT NULL CHECK (
    status IN (
      'ASSIGNED',
      'AT_RISK',
      'BACKUP_ACTIVATED',
      'NO_LEAD_FALLBACK',
      'REVOKED',
      'COMPLETED'
    )
  ),
  is_cold_start        BOOLEAN NOT NULL DEFAULT false,
  valid_from           TIMESTAMPTZ NOT NULL,
  valid_until          TIMESTAMPTZ NOT NULL,
  stipend_paise        BIGINT NOT NULL DEFAULT 20000 CHECK (stipend_paise >= 0),
  booster_paise        BIGINT NOT NULL DEFAULT 10000 CHECK (booster_paise >= 0),
  booster_unlocked     BOOLEAN NOT NULL DEFAULT false,
  veto_reason          TEXT NULL CHECK (
    veto_reason IS NULL OR char_length(btrim(veto_reason)) BETWEEN 3 AND 240
  ),
  row_version          INT NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT chk_booking_team_leads_window
    CHECK (valid_until > valid_from),
  CONSTRAINT chk_booking_team_leads_worker_required
    CHECK ((status = 'NO_LEAD_FALLBACK') OR (worker_id IS NOT NULL)),
  CONSTRAINT fk_booking_team_leads_booking
    FOREIGN KEY (tenant_id, booking_id)
    REFERENCES atithi_product_v1.bookings (tenant_id, id),
  CONSTRAINT fk_booking_team_leads_worker
    FOREIGN KEY (tenant_id, worker_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_booking_team_leads_assigned_by
    FOREIGN KEY (tenant_id, assigned_by_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_booking_team_leads_active
  ON atithi_product_v1.booking_team_leads (tenant_id, booking_id)
  WHERE status IN ('ASSIGNED', 'BACKUP_ACTIVATED');

CREATE INDEX IF NOT EXISTS idx_booking_team_leads_tenant_booking
  ON atithi_product_v1.booking_team_leads (tenant_id, booking_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_booking_team_leads_tenant_worker_valid
  ON atithi_product_v1.booking_team_leads (tenant_id, worker_id, valid_until DESC)
  WHERE worker_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_booking_team_leads_no_delete ON atithi_product_v1.booking_team_leads;
CREATE TRIGGER trg_booking_team_leads_no_delete
  BEFORE DELETE ON atithi_product_v1.booking_team_leads
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_booking_team_leads_no_truncate ON atithi_product_v1.booking_team_leads;
CREATE TRIGGER trg_booking_team_leads_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.booking_team_leads
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

-- 3. team_lead_attestations (strictly append-only advisory notes; never read by booster or attendance)
CREATE TABLE IF NOT EXISTS atithi_product_v1.team_lead_attestations (
  id                  UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id           UUID NOT NULL,
  booking_id          UUID NOT NULL,
  lead_assignment_id  UUID NOT NULL,
  worker_alias        TEXT NOT NULL CHECK (char_length(btrim(worker_alias)) BETWEEN 2 AND 48),
  attestation_type    TEXT NOT NULL CHECK (
    attestation_type IN (
      'CHECK_IN_WITNESS',
      'CHECK_OUT_WITNESS',
      'INCIDENT',
      'QUALITY_NOTE'
    )
  ),
  note_scrubbed       TEXT NOT NULL CHECK (char_length(btrim(note_scrubbed)) BETWEEN 2 AND 240),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT fk_team_lead_attestations_booking
    FOREIGN KEY (tenant_id, booking_id)
    REFERENCES atithi_product_v1.bookings (tenant_id, id),
  CONSTRAINT fk_team_lead_attestations_lead
    FOREIGN KEY (tenant_id, lead_assignment_id)
    REFERENCES atithi_product_v1.booking_team_leads (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_team_lead_attestations_tenant_lead
  ON atithi_product_v1.team_lead_attestations (tenant_id, lead_assignment_id, created_at DESC, id DESC);

DROP TRIGGER IF EXISTS trg_team_lead_attestations_no_row_mut ON atithi_product_v1.team_lead_attestations;
CREATE TRIGGER trg_team_lead_attestations_no_row_mut
  BEFORE UPDATE OR DELETE ON atithi_product_v1.team_lead_attestations
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_team_lead_attestations_no_truncate ON atithi_product_v1.team_lead_attestations;
CREATE TRIGGER trg_team_lead_attestations_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.team_lead_attestations
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

-- 4. Optional hotel-funded appreciation bonus on worker_payout_trackers (worker_fee_paise = 0 stays locked)
ALTER TABLE atithi_product_v1.worker_payout_trackers
  ADD COLUMN IF NOT EXISTS bonus_paise BIGINT NOT NULL DEFAULT 0 CHECK (bonus_paise >= 0);

-- Enforce ENABLE + FORCE ROW LEVEL SECURITY on all three Wave X tables
DO $$
DECLARE
  v_table TEXT;
  v_tables TEXT[] := ARRAY[
    'team_lead_opt_ins',
    'booking_team_leads',
    'team_lead_attestations'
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

    -- team_lead_attestations is strictly append-only (SELECT, INSERT only)
    GRANT SELECT, INSERT ON atithi_product_v1.team_lead_attestations TO app_runtime;
    REVOKE UPDATE, DELETE, TRUNCATE ON atithi_product_v1.team_lead_attestations FROM app_runtime;

    -- team_lead_opt_ins & booking_team_leads: SELECT, INSERT, UPDATE only
    GRANT SELECT, INSERT, UPDATE ON
      atithi_product_v1.team_lead_opt_ins,
      atithi_product_v1.booking_team_leads
    TO app_runtime;
    REVOKE DELETE, TRUNCATE ON
      atithi_product_v1.team_lead_opt_ins,
      atithi_product_v1.booking_team_leads
    FROM app_runtime;
  END IF;
END $$;

COMMIT;
