-- AtithiOps V15.05 — Wave V4-09C/D Batch 1 (Isolated Migration Slice)
-- Targets ONLY 3 additive, strictly append-only operational tables in schema `atithi_product_v1`:
--   1. `atithi_product_v1.property_access_events` (venue access rules, walkthroughs, broadcasts, handover, duty contacts)
--   2. `atithi_product_v1.venue_rule_versions`    (retention/vendor/grievance rules, geofence/arrival/approval/ERP configs)
--   3. `atithi_product_v1.commercial_term_events` (templates, drafts, quotes, exports, partner terms, arbitration, 55/45 recovery)
--
-- Security, Immutability & Idempotency Guarantees:
--   - Double-apply safe (`IF NOT EXISTS`, `CREATE OR REPLACE`, `DROP ... IF EXISTS` before `CREATE`)
--   - Zero raw PII / zero secrets (`subject_ref`, `rule_key`, `term_ref` masked codes; SHA-256 digests only)
--   - `zero_worker_fee_locked = true` CHECK invariant on commercial term events
--   - DB-enforced Maker != Checker + proposal-guard triggers on governed ADMIN commits
--   - `atithi_product_v1.deny_row_mutation()` triggers blocking `UPDATE`, `DELETE`, AND `TRUNCATE`
--   - `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY` scoped to `atithi_product_v1.require_tenant_id()`
--   - Least-privilege `app_runtime` grants: `SELECT, INSERT` ONLY (`UPDATE, DELETE, TRUNCATE` explicitly revoked)

BEGIN;

CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

-- ---------------------------------------------------------------------------
-- 1. `atithi_product_v1.property_access_events`
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS atithi_product_v1.property_access_events (
  tenant_id         UUID NOT NULL,
  id                UUID NOT NULL DEFAULT gen_random_uuid(),
  property_id       UUID NULL,
  destination_id    TEXT NOT NULL CHECK (destination_id ~ '^(admin|buyer)\.[a-z0-9-]+\.[a-z0-9-]+$'),
  event_kind        TEXT NOT NULL CHECK (
    event_kind IN (
      'ADMIN_CITY_SNAPSHOT',
      'ADMIN_SLA_WATCH',
      'ADMIN_BROADCAST_POSTED',
      'ADMIN_SHIFT_HANDOVER',
      'DUTY_CONTACT_UPDATED',
      'SHIFT_TIMELINE_NOTE',
      'GATE_RULE_SET',
      'WALKTHROUGH_LOGGED',
      'BADGE_POLICY_SET',
      'MULTI_PROPERTY_LINKED',
      'TEAM_ACCESS_UPDATED',
      'BOOKING_CONFERENCE_NOTE'
    )
  ),
  subject_ref       TEXT NOT NULL CHECK (subject_ref ~ '^[A-Za-z0-9_.:-]{3,64}$'),
  zone_code         TEXT NULL CHECK (zone_code IS NULL OR zone_code ~ '^[A-Za-z0-9_-]{2,32}$'),
  proposer_user_id  UUID NULL,
  proposal_event_id UUID NULL,
  actor_user_id     UUID NOT NULL,
  reason            TEXT NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 300),
  metadata_digest   TEXT NOT NULL CHECK (metadata_digest ~ '^[0-9a-f]{64}$'),
  mfa_grant_id      TEXT NULL CHECK (
    mfa_grant_id IS NULL
    OR (
      char_length(btrim(mfa_grant_id)) BETWEEN 8 AND 128
      AND mfa_grant_id !~ E'[\\r\\n\\t]'
    )
  ),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT chk_property_access_events_property_scope CHECK (
    event_kind IN (
      'ADMIN_CITY_SNAPSHOT',
      'ADMIN_SLA_WATCH',
      'ADMIN_BROADCAST_POSTED',
      'ADMIN_SHIFT_HANDOVER'
    )
    OR property_id IS NOT NULL
  ),
  CONSTRAINT chk_property_access_events_maker_checker CHECK (
    proposer_user_id IS NULL OR proposer_user_id <> actor_user_id
  ),
  CONSTRAINT fk_property_access_events_actor
    FOREIGN KEY (tenant_id, actor_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_property_access_events_proposer
    FOREIGN KEY (tenant_id, proposer_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_property_access_events_proposal
    FOREIGN KEY (tenant_id, proposal_event_id)
    REFERENCES atithi_product_v1.property_access_events (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_property_access_events_tenant_created_id
  ON atithi_product_v1.property_access_events (tenant_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_property_access_events_tenant_prop_created_id
  ON atithi_product_v1.property_access_events (tenant_id, property_id, created_at DESC, id DESC)
  WHERE property_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_property_access_events_tenant_dest_created
  ON atithi_product_v1.property_access_events (tenant_id, destination_id, created_at DESC, id DESC);

-- ---------------------------------------------------------------------------
-- 2. `atithi_product_v1.venue_rule_versions`
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS atithi_product_v1.venue_rule_versions (
  tenant_id         UUID NOT NULL,
  id                UUID NOT NULL DEFAULT gen_random_uuid(),
  property_id       UUID NULL,
  destination_id    TEXT NOT NULL CHECK (destination_id ~ '^(admin|buyer)\.[a-z0-9-]+\.[a-z0-9-]+$'),
  rule_kind         TEXT NOT NULL CHECK (
    rule_kind IN (
      'RETENTION_POLICY_PROPOSAL',
      'RETENTION_POLICY_COMMIT',
      'VENDOR_DOC_PROPOSAL',
      'VENDOR_DOC_COMMIT',
      'GRIEVANCE_SLA_PROPOSAL',
      'GRIEVANCE_SLA_COMMIT',
      'GEOFENCE_ZONE_RULE',
      'ARRIVAL_INSTRUCTION',
      'APPROVAL_THRESHOLD',
      'NOTIFICATION_PREF',
      'ERP_MAPPING',
      'MUSTER_ARCHIVE_SNAP',
      'BRIEFING_NOTE',
      'CAPTAIN_PREFERENCE',
      'SHIFT_FEEDBACK'
    )
  ),
  version_no        INTEGER NOT NULL DEFAULT 1 CHECK (version_no >= 1),
  proposer_user_id  UUID NULL,
  proposal_event_id UUID NULL,
  actor_user_id     UUID NOT NULL,
  rule_key          TEXT NOT NULL CHECK (rule_key ~ '^[A-Za-z0-9_.:-]{2,64}$'),
  rule_summary      TEXT NOT NULL CHECK (char_length(btrim(rule_summary)) BETWEEN 3 AND 300),
  payload_sha256    TEXT NOT NULL CHECK (payload_sha256 ~ '^[0-9a-f]{64}$'),
  mfa_grant_id      TEXT NULL CHECK (
    mfa_grant_id IS NULL
    OR (
      char_length(btrim(mfa_grant_id)) BETWEEN 8 AND 128
      AND mfa_grant_id !~ E'[\\r\\n\\t]'
    )
  ),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT chk_venue_rule_versions_maker_checker CHECK (
    proposer_user_id IS NULL OR proposer_user_id <> actor_user_id
  ),
  CONSTRAINT chk_venue_rule_versions_commit_requires_proposal CHECK (
    rule_kind NOT IN ('RETENTION_POLICY_COMMIT', 'VENDOR_DOC_COMMIT', 'GRIEVANCE_SLA_COMMIT')
    OR (proposal_event_id IS NOT NULL AND proposer_user_id IS NOT NULL AND mfa_grant_id IS NOT NULL)
  ),
  CONSTRAINT fk_venue_rule_versions_actor
    FOREIGN KEY (tenant_id, actor_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_venue_rule_versions_proposer
    FOREIGN KEY (tenant_id, proposer_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_venue_rule_versions_proposal
    FOREIGN KEY (tenant_id, proposal_event_id)
    REFERENCES atithi_product_v1.venue_rule_versions (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_venue_rule_versions_tenant_created_id
  ON atithi_product_v1.venue_rule_versions (tenant_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_venue_rule_versions_tenant_prop_created_id
  ON atithi_product_v1.venue_rule_versions (tenant_id, property_id, created_at DESC, id DESC)
  WHERE property_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_venue_rule_versions_key_ver
  ON atithi_product_v1.venue_rule_versions (
    tenant_id,
    COALESCE(property_id, tenant_id),
    destination_id,
    rule_key,
    version_no
  );

-- ---------------------------------------------------------------------------
-- 3. `atithi_product_v1.commercial_term_events`
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS atithi_product_v1.commercial_term_events (
  tenant_id               UUID NOT NULL,
  id                      UUID NOT NULL DEFAULT gen_random_uuid(),
  property_id             UUID NULL,
  agency_id               UUID NULL,
  booking_id              UUID NULL,
  destination_id          TEXT NOT NULL CHECK (destination_id ~ '^(admin|buyer)\.[a-z0-9-]+\.[a-z0-9-]+$'),
  term_kind               TEXT NOT NULL CHECK (
    term_kind IN (
      'BOOKING_TEMPLATE_SAVED',
      'BOOKING_DRAFT_SAVED',
      'QUOTE_COMPARED',
      'QUICK_REBOOK_TRIGGERED',
      'REPORT_EXPORT_LOGGED',
      'BOARD_PACK_GENERATED',
      'AGREEMENT_RECORDED',
      'PARTNER_PREFERENCE_SET',
      'PARTNER_RESTRICTION_SET',
      'DISPUTE_ARBITRATION_PROPOSED',
      'DISPUTE_ARBITRATION_COMMITTED',
      'EVIDENCE_HASH_SEALED',
      'RECOVERY_LEDGER_PROPOSED',
      'RECOVERY_LEDGER_COMMITTED'
    )
  ),
  amount_paise            BIGINT NULL CHECK (amount_paise IS NULL OR amount_paise >= 0),
  zero_worker_fee_locked  BOOLEAN NOT NULL DEFAULT true CHECK (zero_worker_fee_locked = true),
  proposer_user_id        UUID NULL,
  proposal_event_id       UUID NULL,
  actor_user_id           UUID NOT NULL,
  term_ref                TEXT NOT NULL CHECK (term_ref ~ '^[A-Za-z0-9_.:-]{2,64}$'),
  evidence_sha256         TEXT NOT NULL CHECK (evidence_sha256 ~ '^[0-9a-f]{64}$'),
  reason                  TEXT NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 300),
  mfa_grant_id            TEXT NULL CHECK (
    mfa_grant_id IS NULL
    OR (
      char_length(btrim(mfa_grant_id)) BETWEEN 8 AND 128
      AND mfa_grant_id !~ E'[\\r\\n\\t]'
    )
  ),
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT chk_commercial_term_events_maker_checker CHECK (
    proposer_user_id IS NULL OR proposer_user_id <> actor_user_id
  ),
  CONSTRAINT chk_commercial_term_events_commit_requires_proposal CHECK (
    term_kind NOT IN ('DISPUTE_ARBITRATION_COMMITTED', 'RECOVERY_LEDGER_COMMITTED')
    OR (proposal_event_id IS NOT NULL AND proposer_user_id IS NOT NULL AND mfa_grant_id IS NOT NULL)
  ),
  CONSTRAINT fk_commercial_term_events_actor
    FOREIGN KEY (tenant_id, actor_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_commercial_term_events_proposer
    FOREIGN KEY (tenant_id, proposer_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_commercial_term_events_proposal
    FOREIGN KEY (tenant_id, proposal_event_id)
    REFERENCES atithi_product_v1.commercial_term_events (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_commercial_term_events_tenant_created_id
  ON atithi_product_v1.commercial_term_events (tenant_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_commercial_term_events_tenant_prop_created_id
  ON atithi_product_v1.commercial_term_events (tenant_id, property_id, created_at DESC, id DESC)
  WHERE property_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_commercial_term_events_tenant_proposal
  ON atithi_product_v1.commercial_term_events (tenant_id, proposal_event_id)
  WHERE proposal_event_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 4. Maker != Checker DB Proposal Guard Functions & Triggers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION atithi_product_v1.guard_venue_rule_proposal()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = atithi_product_v1, pg_temp
AS $$
DECLARE
  v_prop RECORD;
BEGIN
  IF NEW.proposal_event_id IS NOT NULL THEN
    SELECT r.id, r.rule_kind, r.destination_id, r.actor_user_id
      INTO v_prop
      FROM atithi_product_v1.venue_rule_versions r
     WHERE r.tenant_id = NEW.tenant_id
       AND r.id = NEW.proposal_event_id;

    IF NOT FOUND OR v_prop.rule_kind NOT IN (
      'RETENTION_POLICY_PROPOSAL',
      'VENDOR_DOC_PROPOSAL',
      'GRIEVANCE_SLA_PROPOSAL'
    ) THEN
      RAISE EXCEPTION 'Referenced proposal_event_id % is not an active compliance proposal', NEW.proposal_event_id
        USING ERRCODE = '23514';
    END IF;

    IF v_prop.destination_id IS DISTINCT FROM NEW.destination_id THEN
      RAISE EXCEPTION 'Compliance proposal destination mismatch'
        USING ERRCODE = '23514';
    END IF;

    IF NEW.actor_user_id = v_prop.actor_user_id THEN
      RAISE EXCEPTION 'Maker-checker violation: proposer cannot commit their own compliance rule'
        USING ERRCODE = '23514';
    END IF;

    NEW.proposer_user_id := v_prop.actor_user_id;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_venue_rule_versions_guard_proposal ON atithi_product_v1.venue_rule_versions;
CREATE TRIGGER trg_venue_rule_versions_guard_proposal
  BEFORE INSERT ON atithi_product_v1.venue_rule_versions
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.guard_venue_rule_proposal();

CREATE OR REPLACE FUNCTION atithi_product_v1.guard_commercial_term_proposal()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = atithi_product_v1, pg_temp
AS $$
DECLARE
  v_prop RECORD;
BEGIN
  IF NEW.proposal_event_id IS NOT NULL THEN
    SELECT c.id, c.term_kind, c.term_ref, c.actor_user_id
      INTO v_prop
      FROM atithi_product_v1.commercial_term_events c
     WHERE c.tenant_id = NEW.tenant_id
       AND c.id = NEW.proposal_event_id;

    IF NOT FOUND OR v_prop.term_kind NOT IN (
      'DISPUTE_ARBITRATION_PROPOSED',
      'RECOVERY_LEDGER_PROPOSED'
    ) THEN
      RAISE EXCEPTION 'Referenced proposal_event_id % is not an active commercial/dispute proposal', NEW.proposal_event_id
        USING ERRCODE = '23514';
    END IF;

    IF v_prop.term_ref IS DISTINCT FROM NEW.term_ref THEN
      RAISE EXCEPTION 'Commercial proposal reference mismatch'
        USING ERRCODE = '23514';
    END IF;

    IF NEW.actor_user_id = v_prop.actor_user_id THEN
      RAISE EXCEPTION 'Maker-checker violation: proposer cannot commit their own commercial/dispute action'
        USING ERRCODE = '23514';
    END IF;

    NEW.proposer_user_id := v_prop.actor_user_id;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_commercial_term_events_guard_proposal ON atithi_product_v1.commercial_term_events;
CREATE TRIGGER trg_commercial_term_events_guard_proposal
  BEFORE INSERT ON atithi_product_v1.commercial_term_events
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.guard_commercial_term_proposal();

-- ---------------------------------------------------------------------------
-- 5. Strict Append-Only Mutation & TRUNCATE Denial Triggers (All 3 Tables)
-- ---------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_property_access_events_immutable ON atithi_product_v1.property_access_events;
CREATE TRIGGER trg_property_access_events_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.property_access_events
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_property_access_events_no_truncate ON atithi_product_v1.property_access_events;
CREATE TRIGGER trg_property_access_events_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.property_access_events
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_venue_rule_versions_immutable ON atithi_product_v1.venue_rule_versions;
CREATE TRIGGER trg_venue_rule_versions_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.venue_rule_versions
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_venue_rule_versions_no_truncate ON atithi_product_v1.venue_rule_versions;
CREATE TRIGGER trg_venue_rule_versions_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.venue_rule_versions
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_commercial_term_events_immutable ON atithi_product_v1.commercial_term_events;
CREATE TRIGGER trg_commercial_term_events_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.commercial_term_events
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_commercial_term_events_no_truncate ON atithi_product_v1.commercial_term_events;
CREATE TRIGGER trg_commercial_term_events_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.commercial_term_events
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

-- ---------------------------------------------------------------------------
-- 6. ENABLE + FORCE ROW LEVEL SECURITY (`atithi_product_v1.require_tenant_id()`)
-- ---------------------------------------------------------------------------
ALTER TABLE atithi_product_v1.property_access_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.property_access_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.property_access_events;
CREATE POLICY tenant_isolation ON atithi_product_v1.property_access_events
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

ALTER TABLE atithi_product_v1.venue_rule_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.venue_rule_versions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.venue_rule_versions;
CREATE POLICY tenant_isolation ON atithi_product_v1.venue_rule_versions
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

ALTER TABLE atithi_product_v1.commercial_term_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.commercial_term_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.commercial_term_events;
CREATE POLICY tenant_isolation ON atithi_product_v1.commercial_term_events
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

-- ---------------------------------------------------------------------------
-- 7. Least-Privilege Grants (`SELECT, INSERT` ONLY for `app_runtime`)
-- ---------------------------------------------------------------------------
REVOKE ALL ON
  atithi_product_v1.property_access_events,
  atithi_product_v1.venue_rule_versions,
  atithi_product_v1.commercial_term_events
FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT USAGE ON SCHEMA atithi_product_v1 TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.require_tenant_id() TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.guard_venue_rule_proposal() TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.guard_commercial_term_proposal() TO app_runtime;
    GRANT SELECT, INSERT ON
      atithi_product_v1.property_access_events,
      atithi_product_v1.venue_rule_versions,
      atithi_product_v1.commercial_term_events
    TO app_runtime;
    REVOKE UPDATE, DELETE, TRUNCATE ON
      atithi_product_v1.property_access_events,
      atithi_product_v1.venue_rule_versions,
      atithi_product_v1.commercial_term_events
    FROM app_runtime;
  END IF;
END $$;

COMMIT;
