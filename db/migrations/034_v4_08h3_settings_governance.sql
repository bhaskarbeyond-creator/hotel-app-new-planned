-- AtithiOps V15.08 — Wave V4-08H.3-ISOLATED: Governance Settings & Evidence Migration
-- Double-apply idempotent migration in schema `atithi_product_v1`:
--   1. `governance_setting_proposals`: Strictly append-only setting change proposals (immutable, no UPDATE/DELETE/TRUNCATE).
--   2. `governance_evidence_events`: Strictly append-only governance decisions, attestations & evidence journal.
--      - Enforces Maker != Checker (`chk_governance_evidence_no_self` + BEFORE INSERT guard trigger).
--      - Enforces single terminal decision per proposal via partial unique index `uq_governance_evidence_events_proposal_decision`.
--      - Enforces ADMIN MFA cannot be disabled (`security.admin_mfa_required` locked to `'true'`).
--   3. Extends `atithi_product_v1.unified_approval_decisions` `kind` CHECK constraint via `pg_constraint` lookup
--      to include `'GOVERNANCE_SETTING'`.
--
-- Security & Privacy Invariants:
--   - Reuses canonical `atithi_product_v1.require_tenant_id()` & `atithi_product_v1.deny_row_mutation()`.
--   - ENABLE + FORCE ROW LEVEL SECURITY scoped to `app.tenant_id`.
--   - Least-privilege `app_runtime` grants: SELECT, INSERT ONLY (NO UPDATE/DELETE/TRUNCATE).
--   - Zero raw PII, secrets, tokens, phones, Aadhaar, PAN, or raw payloads.
--   - Keeps all prior migrations (001..033b) and `atithi_v14` 100% untouched.

BEGIN;

CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

-- ============================================================================
-- 1. `governance_setting_proposals` (strictly append-only immutable proposals)
-- ============================================================================
CREATE TABLE IF NOT EXISTS atithi_product_v1.governance_setting_proposals (
  tenant_id        UUID NOT NULL,
  id               UUID NOT NULL DEFAULT gen_random_uuid(),
  setting_key      TEXT NOT NULL CHECK (setting_key::text COLLATE "C" ~ '^[a-z][a-z0-9_.-]{2,79}$'),
  setting_scope    TEXT NOT NULL DEFAULT 'TENANT' CHECK (
    setting_scope IN ('TENANT', 'SECURITY', 'INTEGRATION', 'COMPLIANCE', 'MESSAGING')
  ),
  current_value    TEXT NOT NULL CHECK (char_length(btrim(current_value)) BETWEEN 1 AND 120),
  proposed_value   TEXT NOT NULL CHECK (char_length(btrim(proposed_value)) BETWEEN 1 AND 120),
  proposer_user_id UUID NOT NULL,
  reason           TEXT NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 5 AND 240),
  idempotency_key  TEXT NOT NULL CHECK (char_length(btrim(idempotency_key)) BETWEEN 4 AND 128),
  expires_at       TIMESTAMPTZ NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT uq_governance_setting_proposals_idem
    UNIQUE (tenant_id, idempotency_key),
  CONSTRAINT chk_governance_setting_proposals_changed
    CHECK (current_value <> proposed_value),
  CONSTRAINT chk_governance_setting_proposals_admin_mfa_locked
    CHECK (setting_key <> 'security.admin_mfa_required' OR lower(btrim(proposed_value)) = 'true'),
  CONSTRAINT fk_governance_setting_proposals_proposer
    FOREIGN KEY (tenant_id, proposer_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_governance_setting_proposals_tenant_created_id
  ON atithi_product_v1.governance_setting_proposals (tenant_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_governance_setting_proposals_tenant_key_created
  ON atithi_product_v1.governance_setting_proposals (tenant_id, setting_key, created_at DESC, id DESC);

DROP TRIGGER IF EXISTS trg_governance_setting_proposals_immutable
  ON atithi_product_v1.governance_setting_proposals;
CREATE TRIGGER trg_governance_setting_proposals_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.governance_setting_proposals
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_governance_setting_proposals_no_truncate
  ON atithi_product_v1.governance_setting_proposals;
CREATE TRIGGER trg_governance_setting_proposals_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.governance_setting_proposals
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

ALTER TABLE atithi_product_v1.governance_setting_proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.governance_setting_proposals FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.governance_setting_proposals;
CREATE POLICY tenant_isolation ON atithi_product_v1.governance_setting_proposals
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

REVOKE ALL ON TABLE atithi_product_v1.governance_setting_proposals FROM PUBLIC;

-- ============================================================================
-- 2. `governance_evidence_events` (append-only decisions & evidence ledger)
-- ============================================================================
CREATE TABLE IF NOT EXISTS atithi_product_v1.governance_evidence_events (
  tenant_id        UUID NOT NULL,
  id               UUID NOT NULL DEFAULT gen_random_uuid(),
  proposal_id      UUID NULL,
  proposer_user_id UUID NULL,
  actor_user_id    UUID NOT NULL,
  event_kind       TEXT NOT NULL CHECK (
    event_kind IN (
      'PROPOSAL_SUBMITTED',
      'PROPOSAL_APPROVED',
      'PROPOSAL_REJECTED',
      'EVIDENCE_ATTESTED',
      'HEALTH_SNAPSHOT',
      'RISK_FLAGGED'
    )
  ),
  control_domain   TEXT NOT NULL CHECK (
    control_domain IN (
      'SETTINGS',
      'RBAC',
      'MFA',
      'RLS',
      'DPDP',
      'WEBHOOKS',
      'MESSAGING',
      'PAYMENTS',
      'CLIENTS'
    )
  ),
  control_ref      TEXT NOT NULL CHECK (control_ref::text COLLATE "C" ~ '^[A-Za-z0-9_.:-]{2,80}$'),
  setting_key      TEXT NULL CHECK (
    setting_key IS NULL OR setting_key::text COLLATE "C" ~ '^[a-z][a-z0-9_.-]{2,79}$'
  ),
  applied_value    TEXT NULL CHECK (
    applied_value IS NULL OR char_length(btrim(applied_value)) BETWEEN 1 AND 120
  ),
  evidence_sha256  TEXT NOT NULL CHECK (evidence_sha256 ~ '^[0-9a-f]{64}$'),
  reason           TEXT NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 5 AND 240),
  mfa_grant_id     TEXT NULL CHECK (
    mfa_grant_id IS NULL
    OR (
      char_length(btrim(mfa_grant_id)) BETWEEN 8 AND 128
      AND mfa_grant_id !~ E'[\\r\\n\\t]'
    )
  ),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT chk_governance_evidence_no_self
    CHECK (proposer_user_id IS NULL OR proposer_user_id <> actor_user_id),
  CONSTRAINT chk_governance_evidence_decision_fields
    CHECK (
      (event_kind NOT IN ('PROPOSAL_APPROVED', 'PROPOSAL_REJECTED'))
      OR (
        proposal_id IS NOT NULL
        AND proposer_user_id IS NOT NULL
        AND setting_key IS NOT NULL
        AND mfa_grant_id IS NOT NULL
      )
    ),
  CONSTRAINT chk_governance_evidence_admin_mfa_locked
    CHECK (
      setting_key IS NULL
      OR setting_key <> 'security.admin_mfa_required'
      OR applied_value IS NULL
      OR lower(btrim(applied_value)) = 'true'
    ),
  CONSTRAINT fk_governance_evidence_proposal
    FOREIGN KEY (tenant_id, proposal_id)
    REFERENCES atithi_product_v1.governance_setting_proposals (tenant_id, id),
  CONSTRAINT fk_governance_evidence_proposer
    FOREIGN KEY (tenant_id, proposer_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_governance_evidence_actor
    FOREIGN KEY (tenant_id, actor_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_governance_evidence_events_tenant_created_id
  ON atithi_product_v1.governance_evidence_events (tenant_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_governance_evidence_events_tenant_domain_created
  ON atithi_product_v1.governance_evidence_events (tenant_id, control_domain, created_at DESC, id DESC);

CREATE UNIQUE INDEX IF NOT EXISTS uq_governance_evidence_events_proposal_decision
  ON atithi_product_v1.governance_evidence_events (tenant_id, proposal_id)
  WHERE event_kind IN ('PROPOSAL_APPROVED', 'PROPOSAL_REJECTED');

-- Guard trigger: validates Maker != Checker and ADMIN MFA lock against source proposal on decision insert
CREATE OR REPLACE FUNCTION atithi_product_v1.guard_governance_setting_decision()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = atithi_product_v1, pg_temp
AS $$
DECLARE
  v_proposer UUID;
  v_setting_key TEXT;
  v_current_value TEXT;
  v_proposed_value TEXT;
BEGIN
  IF NEW.event_kind IN ('PROPOSAL_APPROVED', 'PROPOSAL_REJECTED') THEN
    SELECT p.proposer_user_id, p.setting_key, p.current_value, p.proposed_value
      INTO v_proposer, v_setting_key, v_current_value, v_proposed_value
      FROM atithi_product_v1.governance_setting_proposals p
     WHERE p.tenant_id = NEW.tenant_id
       AND p.id = NEW.proposal_id;

    IF v_proposer IS NULL THEN
      RAISE EXCEPTION 'GOVERNANCE_PROPOSAL_NOT_FOUND' USING ERRCODE = '23503';
    END IF;

    IF v_proposer = NEW.actor_user_id THEN
      RAISE EXCEPTION 'SELF_APPROVAL_FORBIDDEN: maker cannot decide own governance setting proposal'
        USING ERRCODE = '42501';
    END IF;

    NEW.proposer_user_id := v_proposer;
    NEW.setting_key := v_setting_key;
    NEW.applied_value := CASE
      WHEN NEW.event_kind = 'PROPOSAL_APPROVED' THEN v_proposed_value
      ELSE v_current_value
    END;

    IF v_setting_key = 'security.admin_mfa_required' AND lower(btrim(NEW.applied_value)) <> 'true' THEN
      RAISE EXCEPTION 'ADMIN_MFA_LOCKED: security.admin_mfa_required cannot be disabled'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_governance_evidence_guard_decision
  ON atithi_product_v1.governance_evidence_events;
CREATE TRIGGER trg_governance_evidence_guard_decision
  BEFORE INSERT ON atithi_product_v1.governance_evidence_events
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.guard_governance_setting_decision();

DROP TRIGGER IF EXISTS trg_governance_evidence_events_immutable
  ON atithi_product_v1.governance_evidence_events;
CREATE TRIGGER trg_governance_evidence_events_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.governance_evidence_events
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_governance_evidence_events_no_truncate
  ON atithi_product_v1.governance_evidence_events;
CREATE TRIGGER trg_governance_evidence_events_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.governance_evidence_events
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

ALTER TABLE atithi_product_v1.governance_evidence_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.governance_evidence_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.governance_evidence_events;
CREATE POLICY tenant_isolation ON atithi_product_v1.governance_evidence_events
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

REVOKE ALL ON TABLE atithi_product_v1.governance_evidence_events FROM PUBLIC;

-- ============================================================================
-- 3. Extend `unified_approval_decisions` kind CHECK via `pg_constraint` lookup
-- ============================================================================
DO $$
DECLARE
  v_conname TEXT;
BEGIN
  FOR v_conname IN
    SELECT c.conname
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'atithi_product_v1'
       AND t.relname = 'unified_approval_decisions'
       AND c.contype = 'c'
       AND c.conname <> 'chk_unified_approval_decisions_kind'
       AND pg_get_constraintdef(c.oid) ~ '\mkind\M'
       AND pg_get_constraintdef(c.oid) ~ 'BOOKING_CORRECTION'
  LOOP
    EXECUTE format('ALTER TABLE atithi_product_v1.unified_approval_decisions DROP CONSTRAINT %I', v_conname);
  END LOOP;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'atithi_product_v1'
       AND t.relname = 'unified_approval_decisions'
       AND c.conname = 'chk_unified_approval_decisions_kind'
  ) THEN
    ALTER TABLE atithi_product_v1.unified_approval_decisions
      ADD CONSTRAINT chk_unified_approval_decisions_kind CHECK (
        kind IN (
          'BOOKING_CORRECTION',
          'TENANT_FEATURE_FLAG',
          'POLICY_APPROVAL',
          'AGENCY_COMPLIANCE_DOC',
          'DISPUTE_RESOLUTION',
          'WORKER_SWAP',
          'SHIFT_QUOTE',
          'GOVERNANCE_SETTING'
        )
      );
  END IF;
END $$;

-- ============================================================================
-- 4. Least-privilege `app_runtime` grants (SELECT, INSERT ONLY; zero UPDATE/DELETE/TRUNCATE)
-- ============================================================================
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT USAGE ON SCHEMA atithi_product_v1 TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.require_tenant_id() TO app_runtime;

    REVOKE ALL ON TABLE
      atithi_product_v1.governance_setting_proposals,
      atithi_product_v1.governance_evidence_events
    FROM app_runtime;

    GRANT SELECT, INSERT ON TABLE
      atithi_product_v1.governance_setting_proposals,
      atithi_product_v1.governance_evidence_events
    TO app_runtime;

    REVOKE UPDATE, DELETE, TRUNCATE ON TABLE
      atithi_product_v1.governance_setting_proposals,
      atithi_product_v1.governance_evidence_events
    FROM app_runtime;
  END IF;
END $$;

COMMIT;
