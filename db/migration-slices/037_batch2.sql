-- AtithiOps V15.08 — Wave V4-09C/D-BATCH2: AGENCY 32-Destination Scope Events Slice
-- Double-apply idempotent migration in schema `atithi_product_v1`:
--   1. `agency_scope_events`: Strictly append-only AGENCY own-scope operational & evidence journal
--      covering all 32 Batch-2 AGENCY destinations across Home, Jobs, Dispatch, Crew, Captain,
--      Onboarding/Vault, Settings, and Disputes.
--
-- Security, Tenant & Economic Invariants:
--   - Reuses canonical `atithi_product_v1.require_tenant_id()` & `atithi_product_v1.deny_row_mutation()`.
--   - ENABLE + FORCE ROW LEVEL SECURITY scoped to `app.tenant_id`.
--   - Least-privilege `app_runtime` grants: SELECT, INSERT ONLY (NO UPDATE/DELETE/TRUNCATE).
--   - Append-only row + statement immutability triggers (`BEFORE UPDATE OR DELETE` + `BEFORE TRUNCATE`).
--   - Zero raw PII, secrets, phones, Aadhaar, PAN, emails, bank account numbers, UPI IDs, or GPS coordinates.
--   - DB-enforced Rs. 0 worker fee (`worker_fee_paise = 0`) and Direct Bank DBT (`settlement_channel = 'DIRECT_BANK_DBT'`).
--   - Keeps all prior migrations (001..034) and `atithi_v14` 100% untouched.

BEGIN;

CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

-- ============================================================================
-- 1. `agency_scope_events` (strictly append-only own-scope agency journal)
-- ============================================================================
CREATE TABLE IF NOT EXISTS atithi_product_v1.agency_scope_events (
  tenant_id           UUID NOT NULL,
  id                  UUID NOT NULL DEFAULT gen_random_uuid(),
  agency_user_id      UUID NOT NULL,
  actor_user_id       UUID NOT NULL,
  actor_role          TEXT NOT NULL CHECK (actor_role IN ('AGENCY', 'ADMIN')),
  destination_id      TEXT NOT NULL CHECK (
    destination_id::text COLLATE "C" ~ '^agency\.[a-z0-9.-]{2,64}$'
  ),
  event_kind          TEXT NOT NULL CHECK (
    event_kind IN (
      'URGENT_GAP_FLAGGED',
      'CHECKIN_PULSE_LOGGED',
      'NOTIFICATION_ACKED',
      'HANDOVER_LOGGED',
      'BID_SUBMITTED',
      'SHIFT_HISTORY_ATTESTED',
      'DISPATCH_BOARD_UPDATED',
      'REPORTING_LOGISTICS_SET',
      'SHIFT_REPORT_SUBMITTED',
      'CREW_PROFILE_TAGGED',
      'CREW_SKILL_TAGGED',
      'CREW_AVAILABILITY_SET',
      'CREW_ATTENDANCE_VERIFIED',
      'CREW_TRAINING_COMPLETED',
      'CAPTAIN_CHECKLIST_COMPLETED',
      'CAPTAIN_BRIEFING_SENT',
      'AGREEMENT_ATTESTED',
      'SERVICE_CITY_CONFIGURED',
      'GO_LIVE_CHECKED',
      'VAULT_LICENCE_LOGGED',
      'VAULT_PF_ESIC_LOGGED',
      'VAULT_INSURANCE_LOGGED',
      'VAULT_AUDIT_REMEDIATED',
      'SETTINGS_PROFILE_UPDATED',
      'SETTINGS_TEAM_REVIEWED',
      'SETTINGS_ALERTS_SET',
      'SETTINGS_TEMPLATE_SAVED',
      'SETTINGS_PRIVACY_ATTESTED',
      'DISPUTE_EVIDENCE_LOGGED',
      'DISPUTE_SLA_ACKED',
      'DISPUTE_SPLIT_REVIEWED',
      'DISPUTE_HISTORY_ARCHIVED'
    )
  ),
  target_ref          TEXT NOT NULL CHECK (target_ref::text COLLATE "C" ~ '^[A-Za-z0-9_.:-]{2,80}$'),
  city_code           TEXT NULL CHECK (
    city_code IS NULL OR city_code::text COLLATE "C" ~ '^[A-Z0-9_-]{2,24}$'
  ),
  summary_text        TEXT NOT NULL CHECK (
    char_length(btrim(summary_text)) BETWEEN 3 AND 240
    AND summary_text !~ E'[\\r\\n\\t]'
  ),
  metadata_sha256     TEXT NOT NULL CHECK (metadata_sha256 ~ '^[0-9a-f]{64}$'),
  worker_fee_paise    INTEGER NOT NULL DEFAULT 0 CHECK (worker_fee_paise = 0),
  settlement_channel  TEXT NOT NULL DEFAULT 'DIRECT_BANK_DBT' CHECK (settlement_channel = 'DIRECT_BANK_DBT'),
  idempotency_key     TEXT NOT NULL CHECK (
    char_length(btrim(idempotency_key)) BETWEEN 4 AND 128
    AND idempotency_key !~ E'[\\r\\n\\t]'
  ),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT uq_agency_scope_events_idem
    UNIQUE (tenant_id, agency_user_id, idempotency_key),
  CONSTRAINT fk_agency_scope_events_agency
    FOREIGN KEY (tenant_id, agency_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_agency_scope_events_actor
    FOREIGN KEY (tenant_id, actor_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_agency_scope_events_tenant_agency_created
  ON atithi_product_v1.agency_scope_events (tenant_id, agency_user_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_agency_scope_events_tenant_dest_created
  ON atithi_product_v1.agency_scope_events (tenant_id, destination_id, created_at DESC, id DESC);

DROP TRIGGER IF EXISTS trg_agency_scope_events_immutable
  ON atithi_product_v1.agency_scope_events;
CREATE TRIGGER trg_agency_scope_events_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.agency_scope_events
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_agency_scope_events_no_truncate
  ON atithi_product_v1.agency_scope_events;
CREATE TRIGGER trg_agency_scope_events_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.agency_scope_events
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

ALTER TABLE atithi_product_v1.agency_scope_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.agency_scope_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.agency_scope_events;
CREATE POLICY tenant_isolation ON atithi_product_v1.agency_scope_events
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

REVOKE ALL ON TABLE atithi_product_v1.agency_scope_events FROM PUBLIC;

-- ============================================================================
-- 2. Least-privilege `app_runtime` grants (SELECT, INSERT ONLY; no UPDATE/DELETE/TRUNCATE)
-- ============================================================================
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT USAGE ON SCHEMA atithi_product_v1 TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.require_tenant_id() TO app_runtime;

    REVOKE ALL ON TABLE atithi_product_v1.agency_scope_events FROM app_runtime;
    GRANT SELECT, INSERT ON TABLE atithi_product_v1.agency_scope_events TO app_runtime;
    REVOKE UPDATE, DELETE, TRUNCATE ON TABLE atithi_product_v1.agency_scope_events FROM app_runtime;
  END IF;
END $$;

COMMIT;
