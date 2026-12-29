-- AtithiOps V15.04 — Wave V4-08H.1 (1/2): Safety, SOS, Incidents, Worker Appeals & DPDP
-- Additive, idempotent migration in schema `atithi_product_v1`:
--   1. Reuses 100% of existing tables (`dpdp_consents`, `worker_grievances`, `grievance_events`,
--      `incident_reports`, `sos_events`, `posh_acknowledgements`, `dpdp_requests`,
--      `dpdp_request_outcomes`, `worker_appeals`). ZERO duplicate tables.
--   2. Extends `incident_reports` with optimistic-locking `row_version` + composite `(tenant_id, id)`
--      unique keys on `incident_reports` and `sos_events`, plus supporting keyset-pagination indexes.
--   3. Creates append-only `atithi_product_v1.safety_case_events` with:
--        - Exact single-target XOR check (`num_nonnulls(incident_id, sos_id, appeal_id) = 1`)
--        - Self-referencing composite FK `(tenant_id, proposal_event_id)`
--        - DB-enforced Maker != Checker checks on terminal decisions
--        - Immutability triggers (`BEFORE UPDATE OR DELETE`, `BEFORE TRUNCATE`)
--        - ENABLE + FORCE ROW LEVEL SECURITY (`require_tenant_id()`)
--        - Least-privilege `app_runtime` grants (`SELECT, INSERT` ONLY; NO `UPDATE`/`DELETE`/`TRUNCATE`)
--
-- Keeps all prior migrations (001..030) and `atithi_v14` 100% untouched.
-- Safe to run repeatedly on empty or populated databases.

BEGIN;

CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

-- 1. Extend existing safety/appeal/DPDP tables cleanly (additive & idempotent)
ALTER TABLE atithi_product_v1.incident_reports
  ADD COLUMN IF NOT EXISTS row_version INTEGER NOT NULL DEFAULT 1;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_incident_reports_row_version'
      AND conrelid = 'atithi_product_v1.incident_reports'::regclass
  ) THEN
    ALTER TABLE atithi_product_v1.incident_reports
      ADD CONSTRAINT chk_incident_reports_row_version
      CHECK (row_version >= 1);
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'uq_incident_reports_tenant_id'
      AND conrelid = 'atithi_product_v1.incident_reports'::regclass
  ) THEN
    ALTER TABLE atithi_product_v1.incident_reports
      ADD CONSTRAINT uq_incident_reports_tenant_id
      UNIQUE (tenant_id, id);
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'uq_sos_events_tenant_id'
      AND conrelid = 'atithi_product_v1.sos_events'::regclass
  ) THEN
    ALTER TABLE atithi_product_v1.sos_events
      ADD CONSTRAINT uq_sos_events_tenant_id
      UNIQUE (tenant_id, id);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_incident_reports_tenant_status_created_id
  ON atithi_product_v1.incident_reports (tenant_id, status, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_incident_reports_tenant_reporter_created_id
  ON atithi_product_v1.incident_reports (tenant_id, reporter_user_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_sos_events_tenant_booking_created_id
  ON atithi_product_v1.sos_events (tenant_id, booking_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_worker_appeals_tenant_status_created_id
  ON atithi_product_v1.worker_appeals (tenant_id, status, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_dpdp_requests_tenant_status_created_id
  ON atithi_product_v1.dpdp_requests (tenant_id, status, created_at DESC, id DESC);

-- 2. Append-only `safety_case_events` ledger (SOS acks without mutating `sos_events`, proposals, and terminal decisions)
CREATE TABLE IF NOT EXISTS atithi_product_v1.safety_case_events (
  tenant_id         UUID NOT NULL,
  id                UUID NOT NULL DEFAULT gen_random_uuid(),
  incident_id       UUID NULL,
  sos_id            UUID NULL,
  appeal_id         UUID NULL,
  proposal_event_id UUID NULL,
  proposer_user_id  UUID NULL,
  actor_user_id     UUID NOT NULL,
  event_kind        TEXT NOT NULL CHECK (
    event_kind IN (
      'REPORTED',
      'TRIAGED',
      'SOS_ACKED',
      'SOS_ESCALATED',
      'PROPOSAL_SUBMITTED',
      'DECISION_COMMITTED'
    )
  ),
  reason            TEXT NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 300),
  mfa_grant_id      TEXT NULL CHECK (
    mfa_grant_id IS NULL
    OR (
      char_length(btrim(mfa_grant_id)) BETWEEN 8 AND 128
      AND mfa_grant_id !~ E'[\\r\\n\\t]'
    )
  ),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT chk_safety_case_events_single_target
    CHECK (num_nonnulls(incident_id, sos_id, appeal_id) = 1),
  CONSTRAINT chk_safety_case_events_maker_checker
    CHECK (proposer_user_id IS NULL OR proposer_user_id <> actor_user_id),
  CONSTRAINT chk_safety_case_events_decision_requires_proposal
    CHECK (
      event_kind <> 'DECISION_COMMITTED'
      OR (proposal_event_id IS NOT NULL AND proposer_user_id IS NOT NULL)
    ),
  CONSTRAINT fk_safety_case_events_incident
    FOREIGN KEY (tenant_id, incident_id)
    REFERENCES atithi_product_v1.incident_reports (tenant_id, id),
  CONSTRAINT fk_safety_case_events_sos
    FOREIGN KEY (tenant_id, sos_id)
    REFERENCES atithi_product_v1.sos_events (tenant_id, id),
  CONSTRAINT fk_safety_case_events_appeal
    FOREIGN KEY (tenant_id, appeal_id)
    REFERENCES atithi_product_v1.worker_appeals (tenant_id, id),
  CONSTRAINT fk_safety_case_events_proposal
    FOREIGN KEY (tenant_id, proposal_event_id)
    REFERENCES atithi_product_v1.safety_case_events (tenant_id, id),
  CONSTRAINT fk_safety_case_events_actor
    FOREIGN KEY (tenant_id, actor_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_safety_case_events_proposer
    FOREIGN KEY (tenant_id, proposer_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_safety_case_events_tenant_created_id
  ON atithi_product_v1.safety_case_events (tenant_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_safety_case_events_tenant_incident_created
  ON atithi_product_v1.safety_case_events (tenant_id, incident_id, created_at DESC, id DESC)
  WHERE incident_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_safety_case_events_tenant_sos_created
  ON atithi_product_v1.safety_case_events (tenant_id, sos_id, created_at DESC, id DESC)
  WHERE sos_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_safety_case_events_tenant_appeal_created
  ON atithi_product_v1.safety_case_events (tenant_id, appeal_id, created_at DESC, id DESC)
  WHERE appeal_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_safety_case_events_tenant_proposal
  ON atithi_product_v1.safety_case_events (tenant_id, proposal_event_id)
  WHERE proposal_event_id IS NOT NULL;

-- Enforce matching target and proposer != checker on referenced proposal_event_id
CREATE OR REPLACE FUNCTION atithi_product_v1.guard_safety_case_event_proposal()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = atithi_product_v1, pg_temp
AS $$
DECLARE
  v_prop RECORD;
BEGIN
  IF NEW.proposal_event_id IS NOT NULL THEN
    SELECT p.id, p.event_kind, p.incident_id, p.sos_id, p.appeal_id, p.actor_user_id
      INTO v_prop
      FROM atithi_product_v1.safety_case_events p
     WHERE p.tenant_id = NEW.tenant_id
       AND p.id = NEW.proposal_event_id;

    IF NOT FOUND OR v_prop.event_kind <> 'PROPOSAL_SUBMITTED' THEN
      RAISE EXCEPTION 'Referenced proposal_event_id % must be an active PROPOSAL_SUBMITTED event', NEW.proposal_event_id
        USING ERRCODE = '23514';
    END IF;

    IF v_prop.incident_id IS DISTINCT FROM NEW.incident_id
       OR v_prop.sos_id IS DISTINCT FROM NEW.sos_id
       OR v_prop.appeal_id IS DISTINCT FROM NEW.appeal_id THEN
      RAISE EXCEPTION 'Proposal event % target does not match safety case target', NEW.proposal_event_id
        USING ERRCODE = '23514';
    END IF;

    IF NEW.actor_user_id = v_prop.actor_user_id THEN
      RAISE EXCEPTION 'Maker-checker violation: proposer cannot decide their own safety proposal'
        USING ERRCODE = '23514';
    END IF;

    NEW.proposer_user_id := v_prop.actor_user_id;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_safety_case_events_guard_proposal ON atithi_product_v1.safety_case_events;
CREATE TRIGGER trg_safety_case_events_guard_proposal
  BEFORE INSERT ON atithi_product_v1.safety_case_events
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.guard_safety_case_event_proposal();

-- Strictly append-only triggers (UPDATE, DELETE, TRUNCATE denied)
DROP TRIGGER IF EXISTS trg_safety_case_events_immutable ON atithi_product_v1.safety_case_events;
CREATE TRIGGER trg_safety_case_events_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.safety_case_events
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_safety_case_events_no_truncate ON atithi_product_v1.safety_case_events;
CREATE TRIGGER trg_safety_case_events_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.safety_case_events
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

-- Enforce ENABLE + FORCE ROW LEVEL SECURITY scoped to `app.tenant_id`
ALTER TABLE atithi_product_v1.safety_case_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.safety_case_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.safety_case_events;
CREATE POLICY tenant_isolation ON atithi_product_v1.safety_case_events
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

-- Least-privilege grants for `app_runtime` (SELECT, INSERT ONLY on `safety_case_events`; NO DELETE/TRUNCATE anywhere)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT USAGE ON SCHEMA atithi_product_v1 TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.require_tenant_id() TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.guard_safety_case_event_proposal() TO app_runtime;
    GRANT SELECT, INSERT, UPDATE ON
      atithi_product_v1.incident_reports,
      atithi_product_v1.worker_appeals,
      atithi_product_v1.dpdp_requests
    TO app_runtime;
    REVOKE DELETE, TRUNCATE ON
      atithi_product_v1.incident_reports,
      atithi_product_v1.worker_appeals,
      atithi_product_v1.dpdp_requests
    FROM app_runtime;
    GRANT SELECT, INSERT ON
      atithi_product_v1.safety_case_events,
      atithi_product_v1.sos_events
    TO app_runtime;
    REVOKE UPDATE, DELETE, TRUNCATE ON
      atithi_product_v1.safety_case_events,
      atithi_product_v1.sos_events
    FROM app_runtime;
  END IF;
END $$;

COMMIT;
