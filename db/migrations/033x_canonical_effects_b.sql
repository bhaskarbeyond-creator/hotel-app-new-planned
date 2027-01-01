-- 033x_canonical_effects_b.sql
-- Canonical atomic business effects for the remaining six Wave C Batch 2 approval workflows:
--   1. admin.finance.month-close          -> wave_c_ceb_finance_closes
--   2. admin.disputes.arbitration         -> wave_c_ceb_arbitration_outcomes
--   3. admin.disputes.preventive-actions  -> wave_c_ceb_preventive_executions
--   4. admin.compliance.certifications    -> wave_c_ceb_certification_reviews
--   5. agency.onboarding.agreements       -> wave_c_ceb_signed_agreements
--   6. agency.settlements.holds           -> wave_c_ceb_settlement_holds
-- Plus wave_c_ceb_effect_journal: append-only, idempotency-bound receipt per (tenant, workflow, decision).
--
-- Strictly additive, idempotent and double-apply safe (CREATE IF NOT EXISTS / DROP IF EXISTS /
-- CREATE OR REPLACE / guarded constraint additions). No existing table, constraint or grant is altered.
-- All tables: tenant-scoped ENABLE + FORCE ROW LEVEL SECURITY via require_tenant_id(),
-- append-only (no UPDATE/DELETE/TRUNCATE), leading (tenant_id, <fk>) FK indexes, and
-- least-privilege app_runtime SELECT,INSERT grants only. Monetary values are exact BIGINT paise
-- bounded below 10^18 and returned as decimal strings by the application (never Number casts).

BEGIN;

-- ── Shared append-only guard ────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION atithi_product_v1.wave_c_ceb_deny_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path = atithi_product_v1, pg_temp AS $$
BEGIN
  PERFORM atithi_product_v1.deny_row_mutation();
  RETURN NULL;
END $$;

-- ── 0. Unified idempotent effect journal ────────────────────────────────────
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_ceb_effect_journal (
  tenant_id             UUID NOT NULL,
  id                    UUID NOT NULL,
  workflow_id           TEXT NOT NULL CHECK (workflow_id IN (
    'admin.finance.month-close', 'admin.disputes.arbitration',
    'admin.disputes.preventive-actions', 'admin.compliance.certifications',
    'agency.onboarding.agreements', 'agency.settlements.holds')),
  decision_id           UUID NOT NULL,
  target_id             UUID NOT NULL,
  actor_id              UUID NOT NULL,
  effect_id             UUID NOT NULL,
  effect_code           TEXT NOT NULL CHECK (effect_code ~ '^[A-Z][A-Z0-9_]{2,47}$'),
  effect_digest_sha256  TEXT NOT NULL CHECK (effect_digest_sha256 ~ '^[0-9a-f]{64}$'),
  idempotency_key       TEXT NOT NULL CHECK (char_length(btrim(idempotency_key)) BETWEEN 4 AND 128),
  -- Checker verdict recorded by the journal; authority is re-verified against the decision tables by
  -- wave_c_ceb_journal_authority (BEFORE INSERT). A forged APPROVED cannot reach this table.
  decision              TEXT NOT NULL CHECK (decision IN ('APPROVED', 'REJECTED')),
  -- Single-use MFA step-up binding: one consumed grant can authorize at most one canonical effect.
  grant_hash            TEXT CHECK (grant_hash IS NULL OR grant_hash ~ '^[0-9a-f]{64}$'),
  -- Tamper-evident per-tenant SHA-256 hash chain (genesis prev_hash = 64 zeros).
  chain_seq             BIGINT NOT NULL CHECK (chain_seq >= 1),
  prev_hash             TEXT NOT NULL CHECK (prev_hash ~ '^[0-9a-f]{64}$'),
  entry_hash            TEXT NOT NULL CHECK (entry_hash ~ '^[0-9a-f]{64}$'),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, workflow_id, decision_id),
  UNIQUE (tenant_id, idempotency_key),
  UNIQUE (tenant_id, grant_hash),
  UNIQUE (tenant_id, chain_seq),
  UNIQUE (tenant_id, prev_hash),
  UNIQUE (tenant_id, entry_hash),
  CHECK ((chain_seq = 1 AND prev_hash = repeat('0', 64)) OR chain_seq > 1),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES atithi_product_v1.users (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS idx_ceb_effect_journal_actor
  ON atithi_product_v1.wave_c_ceb_effect_journal (tenant_id, actor_id);
CREATE INDEX IF NOT EXISTS idx_ceb_effect_journal_target
  ON atithi_product_v1.wave_c_ceb_effect_journal (tenant_id, target_id);
CREATE INDEX IF NOT EXISTS idx_ceb_effect_journal_created
  ON atithi_product_v1.wave_c_ceb_effect_journal (tenant_id, created_at DESC, id DESC);

-- ── 1. admin.finance.month-close: sealed reconciliation period ──────────────
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_ceb_finance_closes (
  tenant_id             UUID NOT NULL,
  id                    UUID NOT NULL,
  period_id             UUID NOT NULL,
  period_month          TEXT NOT NULL CHECK (period_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  fy_code               TEXT NOT NULL CHECK (fy_code ~ '^[0-9]{2}-[0-9]{2}$'),
  from_state            TEXT NOT NULL CHECK (from_state = 'RECONCILED'),
  to_state              TEXT NOT NULL CHECK (to_state = 'CLOSED'),
  -- Exact paise ledger seal; TEXT-bind of BIGINT preserves 64-bit precision as a decimal string.
  sealed_amount_paise   BIGINT NOT NULL CHECK (sealed_amount_paise BETWEEN 0 AND 999999999999999999),
  reconciliation_sha256 TEXT NOT NULL CHECK (reconciliation_sha256 ~ '^[0-9a-f]{64}$'),
  proposal_id           UUID NOT NULL,
  actor_id              UUID NOT NULL,
  idempotency_key       TEXT NOT NULL CHECK (char_length(btrim(idempotency_key)) BETWEEN 4 AND 128),
  reason                TEXT NOT NULL CHECK (atithi_product_v1.wave_c_safe_note(reason) AND length(reason) >= 3),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, period_id),
  UNIQUE (tenant_id, proposal_id),
  UNIQUE (tenant_id, idempotency_key),
  FOREIGN KEY (tenant_id, proposal_id) REFERENCES atithi_product_v1.wave_c_review_proposals (tenant_id, id),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES atithi_product_v1.users (tenant_id, id)
);
-- finance_period_events arrives in the 035_ slice; CI applies 033x before 035_, so guard the FK.
DO $$
BEGIN
  IF to_regclass('atithi_product_v1.finance_period_events') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint
                      WHERE conrelid = 'atithi_product_v1.wave_c_ceb_finance_closes'::regclass
                        AND conname = 'fk_ceb_finance_closes_period') THEN
    ALTER TABLE atithi_product_v1.wave_c_ceb_finance_closes
      ADD CONSTRAINT fk_ceb_finance_closes_period
      FOREIGN KEY (tenant_id, period_id) REFERENCES atithi_product_v1.finance_period_events (tenant_id, id);
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_ceb_finance_closes_period_fk
  ON atithi_product_v1.wave_c_ceb_finance_closes (tenant_id, period_id);
CREATE INDEX IF NOT EXISTS idx_ceb_finance_closes_proposal_fk
  ON atithi_product_v1.wave_c_ceb_finance_closes (tenant_id, proposal_id);
CREATE INDEX IF NOT EXISTS idx_ceb_finance_closes_actor_fk
  ON atithi_product_v1.wave_c_ceb_finance_closes (tenant_id, actor_id);
CREATE INDEX IF NOT EXISTS idx_ceb_finance_closes_month
  ON atithi_product_v1.wave_c_ceb_finance_closes (tenant_id, period_month, created_at DESC);

-- ── 2. admin.disputes.arbitration: neutral outcome + canonical case transition ──
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_ceb_arbitration_outcomes (
  tenant_id             UUID NOT NULL,
  id                    UUID NOT NULL,
  dispute_id            UUID NOT NULL,
  proposal_id           UUID NOT NULL,
  outcome               TEXT NOT NULL CHECK (outcome IN ('UPHOLD', 'DISMISS', 'REMAND')),
  from_status           TEXT NOT NULL CHECK (from_status = 'ARBITRATION'),
  to_status             TEXT NOT NULL CHECK (to_status IN ('CLOSED', 'UNDER_REVIEW')),
  claimed_paise         BIGINT NOT NULL CHECK (claimed_paise BETWEEN 0 AND 999999999999999999),
  award_paise           BIGINT NOT NULL CHECK (award_paise BETWEEN 0 AND 999999999999999999),
  -- Canonical 55/45 recovery split, zero worker fee deduction.
  buyer_recovery_paise  BIGINT NOT NULL CHECK (buyer_recovery_paise BETWEEN 0 AND 999999999999999999),
  agency_recovery_paise BIGINT NOT NULL CHECK (agency_recovery_paise BETWEEN 0 AND 999999999999999999),
  worker_fee_paise      BIGINT NOT NULL DEFAULT 0 CHECK (worker_fee_paise = 0),
  actor_id              UUID NOT NULL,
  reason                TEXT NOT NULL CHECK (atithi_product_v1.wave_c_safe_note(reason) AND length(reason) >= 3),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, dispute_id),
  UNIQUE (tenant_id, proposal_id),
  CHECK (award_paise <= claimed_paise),
  CHECK (buyer_recovery_paise + agency_recovery_paise = award_paise),
  CHECK ((outcome = 'UPHOLD' AND to_status = 'CLOSED' AND award_paise > 0)
      OR (outcome IN ('DISMISS', 'REMAND') AND award_paise = 0)),
  FOREIGN KEY (tenant_id, dispute_id) REFERENCES atithi_product_v1.dispute_cases (tenant_id, id),
  FOREIGN KEY (tenant_id, proposal_id) REFERENCES atithi_product_v1.wave_c_review_proposals (tenant_id, id),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES atithi_product_v1.users (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS idx_ceb_arbitration_dispute_fk
  ON atithi_product_v1.wave_c_ceb_arbitration_outcomes (tenant_id, dispute_id);
CREATE INDEX IF NOT EXISTS idx_ceb_arbitration_proposal_fk
  ON atithi_product_v1.wave_c_ceb_arbitration_outcomes (tenant_id, proposal_id);
CREATE INDEX IF NOT EXISTS idx_ceb_arbitration_actor_fk
  ON atithi_product_v1.wave_c_ceb_arbitration_outcomes (tenant_id, actor_id);

-- ── 3. admin.disputes.preventive-actions: executed + verified remediation ────
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_ceb_preventive_executions (
  tenant_id             UUID NOT NULL,
  id                    UUID NOT NULL,
  plan_id               UUID NOT NULL,
  dispute_id            UUID NOT NULL,
  evidence_id           UUID NOT NULL,
  execution_state       TEXT NOT NULL CHECK (execution_state = 'VERIFIED'),
  owner_id              UUID NOT NULL,
  verified_by           UUID NOT NULL,
  verification_sha256   TEXT NOT NULL CHECK (verification_sha256 ~ '^[0-9a-f]{64}$'),
  due_at                TIMESTAMPTZ NOT NULL,
  reason                TEXT NOT NULL CHECK (atithi_product_v1.wave_c_safe_note(reason) AND length(reason) >= 3),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, plan_id),
  UNIQUE (tenant_id, evidence_id),
  FOREIGN KEY (tenant_id, plan_id) REFERENCES atithi_product_v1.wave_c_prevention_plans (tenant_id, id),
  FOREIGN KEY (tenant_id, dispute_id) REFERENCES atithi_product_v1.dispute_cases (tenant_id, id),
  FOREIGN KEY (tenant_id, evidence_id) REFERENCES atithi_product_v1.wave_c_dispute_evidence (tenant_id, id),
  FOREIGN KEY (tenant_id, owner_id) REFERENCES atithi_product_v1.users (tenant_id, id),
  FOREIGN KEY (tenant_id, verified_by) REFERENCES atithi_product_v1.users (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS idx_ceb_preventive_plan_fk
  ON atithi_product_v1.wave_c_ceb_preventive_executions (tenant_id, plan_id);
CREATE INDEX IF NOT EXISTS idx_ceb_preventive_dispute_fk
  ON atithi_product_v1.wave_c_ceb_preventive_executions (tenant_id, dispute_id);
CREATE INDEX IF NOT EXISTS idx_ceb_preventive_evidence_fk
  ON atithi_product_v1.wave_c_ceb_preventive_executions (tenant_id, evidence_id);
CREATE INDEX IF NOT EXISTS idx_ceb_preventive_owner_fk
  ON atithi_product_v1.wave_c_ceb_preventive_executions (tenant_id, owner_id);
CREATE INDEX IF NOT EXISTS idx_ceb_preventive_verified_fk
  ON atithi_product_v1.wave_c_ceb_preventive_executions (tenant_id, verified_by);

-- ── 4. admin.compliance.certifications: certification lifecycle ─────────────
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_ceb_certification_reviews (
  tenant_id             UUID NOT NULL,
  id                    UUID NOT NULL,
  evidence_id           UUID NOT NULL,
  outcome_event_id      UUID NOT NULL,
  proposal_id           UUID NOT NULL,
  certification_state   TEXT NOT NULL CHECK (certification_state IN ('CERTIFIED', 'REMEDIATION_REQUIRED')),
  control_domain        TEXT NOT NULL CHECK (control_domain ~ '^[A-Z]{2,20}$'),
  control_ref           TEXT NOT NULL CHECK (control_ref ~ '^[A-Za-z0-9_.:-]{2,80}$'),
  source_digest_sha256  TEXT NOT NULL CHECK (source_digest_sha256 ~ '^[0-9a-f]{64}$'),
  decision_digest_sha256 TEXT NOT NULL CHECK (decision_digest_sha256 ~ '^[0-9a-f]{64}$'),
  valid_until           TIMESTAMPTZ,
  actor_id              UUID NOT NULL,
  reason                TEXT NOT NULL CHECK (atithi_product_v1.wave_c_safe_note(reason) AND length(reason) >= 3),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, proposal_id),
  UNIQUE (tenant_id, evidence_id, certification_state),
  CHECK ((certification_state = 'CERTIFIED' AND valid_until IS NOT NULL)
      OR (certification_state = 'REMEDIATION_REQUIRED' AND valid_until IS NULL)),
  FOREIGN KEY (tenant_id, evidence_id) REFERENCES atithi_product_v1.governance_evidence_events (tenant_id, id),
  FOREIGN KEY (tenant_id, outcome_event_id) REFERENCES atithi_product_v1.governance_evidence_events (tenant_id, id),
  FOREIGN KEY (tenant_id, proposal_id) REFERENCES atithi_product_v1.wave_c_review_proposals (tenant_id, id),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES atithi_product_v1.users (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS idx_ceb_certification_evidence_fk
  ON atithi_product_v1.wave_c_ceb_certification_reviews (tenant_id, evidence_id);
CREATE INDEX IF NOT EXISTS idx_ceb_certification_outcome_fk
  ON atithi_product_v1.wave_c_ceb_certification_reviews (tenant_id, outcome_event_id);
CREATE INDEX IF NOT EXISTS idx_ceb_certification_proposal_fk
  ON atithi_product_v1.wave_c_ceb_certification_reviews (tenant_id, proposal_id);
CREATE INDEX IF NOT EXISTS idx_ceb_certification_actor_fk
  ON atithi_product_v1.wave_c_ceb_certification_reviews (tenant_id, actor_id);

-- ── 5. agency.onboarding.agreements: countersigned agreement + go-live gate ──
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_ceb_signed_agreements (
  tenant_id               UUID NOT NULL,
  id                      UUID NOT NULL,
  profile_id              UUID NOT NULL,
  agency_id               UUID NOT NULL,
  proposal_id             UUID NOT NULL,
  agreement_digest_sha256 TEXT NOT NULL CHECK (agreement_digest_sha256 ~ '^[0-9a-f]{64}$'),
  execution_digest_sha256 TEXT NOT NULL CHECK (execution_digest_sha256 ~ '^[0-9a-f]{64}$'),
  agreement_state         TEXT NOT NULL CHECK (agreement_state = 'COUNTERSIGNED'),
  profile_status          TEXT NOT NULL CHECK (profile_status = 'VERIFIED'),
  source_version          INTEGER NOT NULL CHECK (source_version >= 1),
  actor_id                UUID NOT NULL,
  reason                  TEXT NOT NULL CHECK (atithi_product_v1.wave_c_safe_note(reason) AND length(reason) >= 3),
  created_at              TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, profile_id),
  UNIQUE (tenant_id, proposal_id),
  FOREIGN KEY (tenant_id, profile_id) REFERENCES atithi_product_v1.onboarding_profiles (tenant_id, id),
  FOREIGN KEY (tenant_id, agency_id) REFERENCES atithi_product_v1.users (tenant_id, id),
  FOREIGN KEY (tenant_id, proposal_id) REFERENCES atithi_product_v1.wave_c_agency_reviews (tenant_id, id),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES atithi_product_v1.users (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS idx_ceb_agreement_profile_fk
  ON atithi_product_v1.wave_c_ceb_signed_agreements (tenant_id, profile_id);
CREATE INDEX IF NOT EXISTS idx_ceb_agreement_agency_fk
  ON atithi_product_v1.wave_c_ceb_signed_agreements (tenant_id, agency_id);
CREATE INDEX IF NOT EXISTS idx_ceb_agreement_proposal_fk
  ON atithi_product_v1.wave_c_ceb_signed_agreements (tenant_id, proposal_id);
CREATE INDEX IF NOT EXISTS idx_ceb_agreement_actor_fk
  ON atithi_product_v1.wave_c_ceb_signed_agreements (tenant_id, actor_id);

-- ── 6. agency.settlements.holds: canonical invoice-linked hold ledger ────────
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_ceb_settlement_holds (
  tenant_id           UUID NOT NULL,
  id                  UUID NOT NULL,
  hold_id             UUID NOT NULL,
  source_version      INTEGER NOT NULL CHECK (source_version IN (1, 2)),
  agency_id           UUID NOT NULL,
  invoice_id          UUID NOT NULL,
  hold_state          TEXT NOT NULL CHECK (hold_state IN ('HELD', 'RELEASED')),
  amount_paise        BIGINT NOT NULL CHECK (amount_paise BETWEEN 1 AND 999999999999999999),
  invoice_total_paise BIGINT NOT NULL CHECK (invoice_total_paise BETWEEN 0 AND 999999999999999999),
  available_paise     BIGINT NOT NULL CHECK (available_paise BETWEEN 0 AND 999999999999999999),
  idempotency_key     TEXT NOT NULL CHECK (char_length(btrim(idempotency_key)) BETWEEN 4 AND 128),
  actor_id            UUID NOT NULL,
  reason              TEXT NOT NULL CHECK (atithi_product_v1.wave_c_safe_note(reason) AND length(reason) >= 3),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, hold_id, source_version),
  UNIQUE (tenant_id, idempotency_key),
  CHECK ((hold_state = 'HELD' AND available_paise + amount_paise = invoice_total_paise)
      OR (hold_state = 'RELEASED' AND available_paise = invoice_total_paise)),
  FOREIGN KEY (tenant_id, hold_id, source_version)
    REFERENCES atithi_product_v1.wave_c_agency_hold_versions (tenant_id, id, version),
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES atithi_product_v1.gst_invoices (tenant_id, id),
  FOREIGN KEY (tenant_id, agency_id) REFERENCES atithi_product_v1.users (tenant_id, id),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES atithi_product_v1.users (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS idx_ceb_settlement_hold_fk
  ON atithi_product_v1.wave_c_ceb_settlement_holds (tenant_id, hold_id, source_version);
CREATE INDEX IF NOT EXISTS idx_ceb_settlement_invoice_fk
  ON atithi_product_v1.wave_c_ceb_settlement_holds (tenant_id, invoice_id);
CREATE INDEX IF NOT EXISTS idx_ceb_settlement_agency_fk
  ON atithi_product_v1.wave_c_ceb_settlement_holds (tenant_id, agency_id);
CREATE INDEX IF NOT EXISTS idx_ceb_settlement_actor_fk
  ON atithi_product_v1.wave_c_ceb_settlement_holds (tenant_id, actor_id);

-- ── Journal authority: a canonical effect exists only if a checker-bound decision authorizes it ──
-- Defense in depth below the application: even a buggy or forged caller cannot journal an APPROVED or
-- REJECTED verdict that the decision tables do not back (same checker, same verdict, maker != checker).
-- Holds have no checker-bound decision source yet, so they are always refused here (fail closed).
CREATE OR REPLACE FUNCTION atithi_product_v1.wave_c_ceb_journal_authority() RETURNS trigger
LANGUAGE plpgsql SET search_path = atithi_product_v1, pg_temp AS $$
DECLARE
  v_ok BOOLEAN := false;
BEGIN
  IF NEW.workflow_id = 'agency.settlements.holds' THEN
    RAISE EXCEPTION 'WAVE_C_CEB_HOLD_CHECKER_BINDING_REQUIRED' USING ERRCODE = '28000';
  ELSIF NEW.workflow_id IN ('admin.finance.month-close', 'admin.disputes.arbitration', 'admin.compliance.certifications') THEN
    SELECT EXISTS (
      SELECT 1 FROM atithi_product_v1.wave_c_review_proposals p
        JOIN atithi_product_v1.wave_c_review_decisions d ON (d.tenant_id, d.proposal_id) = (p.tenant_id, p.id)
       WHERE p.tenant_id = NEW.tenant_id AND p.id = NEW.decision_id AND p.destination_id = NEW.workflow_id
         AND d.version = 2 AND d.checker_id = NEW.actor_id AND d.decision = NEW.decision
         AND p.maker_id <> NEW.actor_id
    ) INTO v_ok;
  ELSIF NEW.workflow_id = 'admin.disputes.preventive-actions' THEN
    SELECT EXISTS (
      SELECT 1 FROM atithi_product_v1.wave_c_prevention_plans p
        JOIN atithi_product_v1.wave_c_prevention_decisions d ON (d.tenant_id, d.plan_id) = (p.tenant_id, p.id)
       WHERE p.tenant_id = NEW.tenant_id AND p.id = NEW.decision_id
         AND d.version = 2 AND d.checker_id = NEW.actor_id AND d.decision = NEW.decision
         AND p.maker_id <> NEW.actor_id
    ) INTO v_ok;
  ELSIF NEW.workflow_id = 'agency.onboarding.agreements' THEN
    SELECT EXISTS (
      SELECT 1 FROM atithi_product_v1.wave_c_agency_reviews p
        JOIN atithi_product_v1.wave_c_agency_review_decisions d ON (d.tenant_id, d.proposal_id) = (p.tenant_id, p.id)
       WHERE p.tenant_id = NEW.tenant_id AND p.id = NEW.decision_id AND p.review_kind = 'AGREEMENT'
         AND d.version = 2 AND d.checker_id = NEW.actor_id AND d.decision = NEW.decision
         AND p.maker_id <> NEW.actor_id
    ) INTO v_ok;
  END IF;
  IF NOT v_ok THEN
    RAISE EXCEPTION 'WAVE_C_CEB_AUTHORITY_MISMATCH' USING ERRCODE = '28000';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS wave_c_ceb_journal_authority ON atithi_product_v1.wave_c_ceb_effect_journal;
CREATE TRIGGER wave_c_ceb_journal_authority BEFORE INSERT ON atithi_product_v1.wave_c_ceb_effect_journal
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.wave_c_ceb_journal_authority();

-- ── RLS, append-only triggers, least-privilege grants ───────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'wave_c_ceb_effect_journal',
    'wave_c_ceb_finance_closes',
    'wave_c_ceb_arbitration_outcomes',
    'wave_c_ceb_preventive_executions',
    'wave_c_ceb_certification_reviews',
    'wave_c_ceb_signed_agreements',
    'wave_c_ceb_settlement_holds'
  ] LOOP
    EXECUTE format('ALTER TABLE atithi_product_v1.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE atithi_product_v1.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.%I', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON atithi_product_v1.%I USING (tenant_id = atithi_product_v1.require_tenant_id()) WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id())', t);
    EXECUTE format('DROP TRIGGER IF EXISTS wave_c_ceb_no_update ON atithi_product_v1.%I', t);
    EXECUTE format('CREATE TRIGGER wave_c_ceb_no_update BEFORE UPDATE ON atithi_product_v1.%I FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.wave_c_ceb_deny_mutation()', t);
    EXECUTE format('DROP TRIGGER IF EXISTS wave_c_ceb_no_delete ON atithi_product_v1.%I', t);
    EXECUTE format('CREATE TRIGGER wave_c_ceb_no_delete BEFORE DELETE ON atithi_product_v1.%I FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.wave_c_ceb_deny_mutation()', t);
    EXECUTE format('DROP TRIGGER IF EXISTS wave_c_ceb_no_truncate ON atithi_product_v1.%I', t);
    EXECUTE format('CREATE TRIGGER wave_c_ceb_no_truncate BEFORE TRUNCATE ON atithi_product_v1.%I FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.wave_c_ceb_deny_mutation()', t);
    EXECUTE format('REVOKE ALL ON atithi_product_v1.%I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
      EXECUTE format('REVOKE ALL ON atithi_product_v1.%I FROM app_runtime', t);
      EXECUTE format('GRANT SELECT, INSERT ON atithi_product_v1.%I TO app_runtime', t);
    END IF;
  END LOOP;
END $$;

COMMIT;
