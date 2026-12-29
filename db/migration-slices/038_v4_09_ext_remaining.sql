-- AtithiOps V15.08 — Wave V4-09-EXT-038-ISOLATED: Final 37 Deduplicated Destinations
-- Additive, double-apply idempotent migration slice in schema `atithi_product_v1`:
--   1. `ext038_ops_records`: Strictly append-only operational, compliance, reliability & rights
--      records across the 37 remaining deduplicated manifest destinations (`ADMIN`, `BUYER`, `AGENCY`, `WORKER`).
--   2. `ext038_governance_proposals`: Strictly append-only Maker proposals for dual-control actions
--      (rate cards, credit limits, payout releases, waivers, tenant quotas/rollouts, buyer gate/approvals)
--      with `maker_property_id` BUYER scoping and composite `(tenant_id, id, maker_user_id)` uniqueness.
--   3. `ext038_governance_decisions`: Strictly append-only Checker decisions referencing
--      `ext038_governance_proposals (tenant_id, id, maker_user_id) ON DELETE RESTRICT` with DB-enforced
--      `maker_user_id <> checker_user_id`, mandatory non-NULL `mfa_grant_id` on `APPROVED` & `ADMIN` decisions,
--      guarded `users.role` / `users.property_id` triggers, and single terminal decision unique index.
--   4. Extends `atithi_product_v1.unified_approval_decisions` `kind` CHECK constraint via
--      guarded `pg_constraint` lookup preserving ALL prior slice kinds + `'EXT_038_GOVERNANCE'`.
--
-- Security, Tenant & Economic Invariants:
--   - Reuses canonical `atithi_product_v1.require_tenant_id()` & `atithi_product_v1.deny_row_mutation()`.
--   - ENABLE + FORCE ROW LEVEL SECURITY scoped to `app.tenant_id`.
--   - Least-privilege `app_runtime` grants: SELECT, INSERT ONLY (NO UPDATE/DELETE/TRUNCATE).
--   - Append-only row + statement immutability triggers (`BEFORE UPDATE OR DELETE` + `BEFORE TRUNCATE`).
--   - Strict 4-role CHECK (`ADMIN`, `BUYER`, `AGENCY`, `WORKER`) — NO `SYSTEM` role.
--   - Economic lock: `worker_fee_paise = 0`, `settlement_channel = 'DIRECT_BANK_DBT'`,
--     `wallet_allowed = false`, `c2b_profit_paise = 0`.
--   - Zero raw Aadhaar, PAN, phone, email, OTP, token, bank account, or exact GPS columns.
--   - Keeps all prior migrations (001..037) and `atithi_v14` 100% untouched.

BEGIN;

CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

-- ============================================================================
-- 1. `ext038_ops_records` (strictly append-only operational ledger)
-- ============================================================================
CREATE TABLE IF NOT EXISTS atithi_product_v1.ext038_ops_records (
  tenant_id           UUID NOT NULL,
  id                  UUID NOT NULL DEFAULT gen_random_uuid(),
  owner_user_id       UUID NOT NULL,
  actor_user_id       UUID NOT NULL,
  surface_role        TEXT NOT NULL CHECK (surface_role IN ('ADMIN', 'BUYER', 'AGENCY', 'WORKER')),
  domain_key          TEXT NOT NULL CHECK (
    domain_key IN (
      'ADMIN_APPROVALS',
      'ADMIN_FINANCE',
      'ADMIN_WORKFORCE',
      'ADMIN_COMPLIANCE',
      'ADMIN_PLATFORM',
      'BUYER_GATE',
      'BUYER_APPROVALS',
      'BUYER_RELATIONS',
      'AGENCY_COMPLIANCE',
      'AGENCY_RELIABILITY',
      'WORKER_RIGHTS'
    )
  ),
  destination_id      TEXT NOT NULL CHECK (
    destination_id::text COLLATE "C" ~ '^(admin|buyer|agency|worker)\.[a-z0-9-]+\.[a-z0-9-]+$'
  ),
  target_ref          TEXT NOT NULL CHECK (target_ref::text COLLATE "C" ~ '^[A-Za-z0-9_.:-]{2,80}$'),
  status_code         TEXT NOT NULL CHECK (
    status_code IN (
      'LOGGED',
      'ACKNOWLEDGED',
      'PENDING_REVIEW',
      'PROVIDER_DISABLED',
      'VERIFIED_ZERO_FEE',
      'ARCHIVED'
    )
  ),
  masked_tax_ref      TEXT NULL CHECK (
    masked_tax_ref IS NULL OR (
      masked_tax_ref::text COLLATE "C" ~ '^[A-Za-z0-9X*-]{4,24}$'
      AND masked_tax_ref !~ '^\*{4}0{4}$'
    )
  ),
  summary_text        TEXT NOT NULL CHECK (
    char_length(btrim(summary_text)) BETWEEN 3 AND 240
    AND summary_text !~ E'[\\r\\n\\t]'
  ),
  payload_sha256      TEXT NOT NULL CHECK (payload_sha256 ~ '^[0-9a-f]{64}$'),
  worker_fee_paise    INTEGER NOT NULL DEFAULT 0 CHECK (worker_fee_paise = 0),
  settlement_channel  TEXT NOT NULL DEFAULT 'DIRECT_BANK_DBT' CHECK (settlement_channel = 'DIRECT_BANK_DBT'),
  wallet_allowed      BOOLEAN NOT NULL DEFAULT false CHECK (wallet_allowed = false),
  c2b_profit_paise    INTEGER NOT NULL DEFAULT 0 CHECK (c2b_profit_paise = 0),
  idempotency_key     TEXT NOT NULL CHECK (
    char_length(btrim(idempotency_key)) BETWEEN 4 AND 128
    AND idempotency_key !~ E'[\\r\\n\\t]'
  ),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT uq_ext038_ops_records_idem
    UNIQUE (tenant_id, owner_user_id, idempotency_key),
  CONSTRAINT fk_ext038_ops_records_owner
    FOREIGN KEY (tenant_id, owner_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_ext038_ops_records_actor
    FOREIGN KEY (tenant_id, actor_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_ext038_ops_records_tenant_created_id
  ON atithi_product_v1.ext038_ops_records (tenant_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_ext038_ops_records_tenant_domain_created
  ON atithi_product_v1.ext038_ops_records (tenant_id, domain_key, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_ext038_ops_records_tenant_owner_created
  ON atithi_product_v1.ext038_ops_records (tenant_id, owner_user_id, created_at DESC, id DESC);

DROP TRIGGER IF EXISTS trg_ext038_ops_records_immutable
  ON atithi_product_v1.ext038_ops_records;
CREATE TRIGGER trg_ext038_ops_records_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.ext038_ops_records
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_ext038_ops_records_no_truncate
  ON atithi_product_v1.ext038_ops_records;
CREATE TRIGGER trg_ext038_ops_records_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.ext038_ops_records
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

ALTER TABLE atithi_product_v1.ext038_ops_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.ext038_ops_records FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.ext038_ops_records;
CREATE POLICY tenant_isolation ON atithi_product_v1.ext038_ops_records
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

REVOKE ALL ON TABLE atithi_product_v1.ext038_ops_records FROM PUBLIC;

-- ============================================================================
-- 2. `ext038_governance_proposals` (append-only Maker proposals)
-- ============================================================================
CREATE TABLE IF NOT EXISTS atithi_product_v1.ext038_governance_proposals (
  tenant_id           UUID NOT NULL,
  id                  UUID NOT NULL DEFAULT gen_random_uuid(),
  maker_user_id       UUID NOT NULL,
  maker_role          TEXT NOT NULL CHECK (maker_role IN ('ADMIN', 'BUYER')),
  maker_property_id   UUID NULL,
  domain_key          TEXT NOT NULL CHECK (
    domain_key IN (
      'ADMIN_APPROVALS',
      'ADMIN_FINANCE',
      'ADMIN_WORKFORCE',
      'ADMIN_COMPLIANCE',
      'ADMIN_PLATFORM',
      'BUYER_GATE',
      'BUYER_APPROVALS',
      'BUYER_RELATIONS',
      'AGENCY_COMPLIANCE',
      'AGENCY_RELIABILITY',
      'WORKER_RIGHTS'
    )
  ),
  destination_id      TEXT NOT NULL CHECK (
    destination_id::text COLLATE "C" ~ '^(admin|buyer|agency|worker)\.[a-z0-9-]+\.[a-z0-9-]+$'
  ),
  action_code         TEXT NOT NULL CHECK (
    action_code IN (
      'RATE_CARD_CHANGE',
      'CREDIT_LIMIT_ADJUST',
      'PAYOUT_RELEASE_APPROVAL',
      'FEE_WAIVER_APPROVAL',
      'TENANT_QUOTA_PROVISION',
      'COMPLIANCE_HOLD_ACTION',
      'BUYER_EARLY_RELEASE',
      'BUYER_BREAK_RULE_EDIT',
      'BUYER_HEADCOUNT_EDIT',
      'AGENCY_RESTRICT_STATUS',
      'WORKER_RIGHTS_REVIEW'
    )
  ),
  target_ref          TEXT NOT NULL CHECK (target_ref::text COLLATE "C" ~ '^[A-Za-z0-9_.:-]{2,80}$'),
  amount_paise        BIGINT NOT NULL DEFAULT 0 CHECK (amount_paise >= 0),
  worker_fee_paise    INTEGER NOT NULL DEFAULT 0 CHECK (worker_fee_paise = 0),
  settlement_channel  TEXT NOT NULL DEFAULT 'DIRECT_BANK_DBT' CHECK (settlement_channel = 'DIRECT_BANK_DBT'),
  reason              TEXT NOT NULL CHECK (
    char_length(btrim(reason)) BETWEEN 5 AND 240
    AND reason !~ E'[\\r\\n\\t]'
  ),
  proposal_sha256     TEXT NOT NULL CHECK (proposal_sha256 ~ '^[0-9a-f]{64}$'),
  idempotency_key     TEXT NOT NULL CHECK (
    char_length(btrim(idempotency_key)) BETWEEN 4 AND 128
    AND idempotency_key !~ E'[\\r\\n\\t]'
  ),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT chk_ext038_proposals_buyer_property
    CHECK (maker_role <> 'BUYER' OR maker_property_id IS NOT NULL),
  CONSTRAINT chk_ext038_proposals_buyer_domain
    CHECK (maker_role <> 'BUYER' OR domain_key LIKE 'BUYER_%'),
  CONSTRAINT uq_ext038_governance_proposals_idem
    UNIQUE (tenant_id, maker_user_id, idempotency_key),
  CONSTRAINT uq_ext038_governance_proposals_tenant_id_maker
    UNIQUE (tenant_id, id, maker_user_id),
  CONSTRAINT fk_ext038_governance_proposals_maker
    FOREIGN KEY (tenant_id, maker_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

-- Idempotent additive upgrades if `ext038_governance_proposals` existed from an earlier run
ALTER TABLE atithi_product_v1.ext038_governance_proposals
  ADD COLUMN IF NOT EXISTS maker_property_id UUID NULL;

DO $$
DECLARE
  v_role_con TEXT;
BEGIN
  SELECT c.conname
    INTO v_role_con
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
   WHERE n.nspname = 'atithi_product_v1'
     AND t.relname = 'ext038_governance_proposals'
     AND c.contype = 'c'
     AND pg_get_constraintdef(c.oid) ~ '\mmaker_role\M'
     AND pg_get_constraintdef(c.oid) ~ 'AGENCY'
   LIMIT 1;
  IF v_role_con IS NOT NULL THEN
    EXECUTE format('ALTER TABLE atithi_product_v1.ext038_governance_proposals DROP CONSTRAINT %I', v_role_con);
    ALTER TABLE atithi_product_v1.ext038_governance_proposals
      ADD CONSTRAINT chk_ext038_governance_proposals_maker_role CHECK (maker_role IN ('ADMIN', 'BUYER'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'atithi_product_v1'
      AND t.relname = 'ext038_governance_proposals'
      AND c.conname = 'uq_ext038_governance_proposals_tenant_id_maker'
  ) THEN
    ALTER TABLE atithi_product_v1.ext038_governance_proposals
      ADD CONSTRAINT uq_ext038_governance_proposals_tenant_id_maker UNIQUE (tenant_id, id, maker_user_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'atithi_product_v1'
      AND t.relname = 'ext038_governance_proposals'
      AND c.conname = 'chk_ext038_proposals_buyer_property'
  ) THEN
    ALTER TABLE atithi_product_v1.ext038_governance_proposals
      ADD CONSTRAINT chk_ext038_proposals_buyer_property CHECK (maker_role <> 'BUYER' OR maker_property_id IS NOT NULL);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'atithi_product_v1'
      AND t.relname = 'ext038_governance_proposals'
      AND c.conname = 'chk_ext038_proposals_buyer_domain'
  ) THEN
    ALTER TABLE atithi_product_v1.ext038_governance_proposals
      ADD CONSTRAINT chk_ext038_proposals_buyer_domain CHECK (maker_role <> 'BUYER' OR domain_key LIKE 'BUYER_%');
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_ext038_governance_proposals_tenant_created
  ON atithi_product_v1.ext038_governance_proposals (tenant_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_ext038_governance_proposals_tenant_domain
  ON atithi_product_v1.ext038_governance_proposals (tenant_id, domain_key, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_ext038_governance_proposals_tenant_property_created
  ON atithi_product_v1.ext038_governance_proposals (tenant_id, maker_property_id, created_at DESC, id DESC);

CREATE OR REPLACE FUNCTION atithi_product_v1.ext038_guard_proposal_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_role TEXT;
  v_prop_id UUID;
BEGIN
  IF to_regclass('atithi_product_v1.users') IS NOT NULL THEN
    SELECT u.role, u.property_id
      INTO v_role, v_prop_id
      FROM atithi_product_v1.users u
     WHERE u.tenant_id = NEW.tenant_id
       AND u.id = NEW.maker_user_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'EXT038_MAKER_USER_NOT_FOUND';
    END IF;
    IF v_role IS DISTINCT FROM NEW.maker_role THEN
      RAISE EXCEPTION 'EXT038_MAKER_ROLE_MISMATCH: expected %, got %', v_role, NEW.maker_role;
    END IF;
    IF NEW.maker_role = 'BUYER' AND (v_prop_id IS NULL OR NEW.maker_property_id IS DISTINCT FROM v_prop_id) THEN
      RAISE EXCEPTION 'EXT038_BUYER_PROPERTY_MISMATCH';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION atithi_product_v1.ext038_guard_proposal_insert() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_ext038_governance_proposals_guard
  ON atithi_product_v1.ext038_governance_proposals;
CREATE TRIGGER trg_ext038_governance_proposals_guard
  BEFORE INSERT ON atithi_product_v1.ext038_governance_proposals
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.ext038_guard_proposal_insert();

DROP TRIGGER IF EXISTS trg_ext038_governance_proposals_immutable
  ON atithi_product_v1.ext038_governance_proposals;
CREATE TRIGGER trg_ext038_governance_proposals_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.ext038_governance_proposals
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_ext038_governance_proposals_no_truncate
  ON atithi_product_v1.ext038_governance_proposals;
CREATE TRIGGER trg_ext038_governance_proposals_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.ext038_governance_proposals
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

ALTER TABLE atithi_product_v1.ext038_governance_proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.ext038_governance_proposals FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.ext038_governance_proposals;
CREATE POLICY tenant_isolation ON atithi_product_v1.ext038_governance_proposals
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

REVOKE ALL ON TABLE atithi_product_v1.ext038_governance_proposals FROM PUBLIC;

-- ============================================================================
-- 3. `ext038_governance_decisions` (append-only Checker decisions; Maker!=Checker)
-- ============================================================================
CREATE TABLE IF NOT EXISTS atithi_product_v1.ext038_governance_decisions (
  tenant_id           UUID NOT NULL,
  id                  UUID NOT NULL DEFAULT gen_random_uuid(),
  proposal_id         UUID NOT NULL,
  maker_user_id       UUID NOT NULL,
  checker_user_id     UUID NOT NULL,
  checker_role        TEXT NOT NULL CHECK (checker_role IN ('ADMIN', 'BUYER')),
  decision            TEXT NOT NULL CHECK (decision IN ('APPROVED', 'REJECTED')),
  mfa_grant_id        TEXT NULL CHECK (
    mfa_grant_id IS NULL
    OR (
      char_length(btrim(mfa_grant_id)) BETWEEN 8 AND 128
      AND mfa_grant_id !~ E'[\\r\\n\\t]'
    )
  ),
  reason              TEXT NOT NULL CHECK (
    char_length(btrim(reason)) BETWEEN 5 AND 240
    AND reason !~ E'[\\r\\n\\t]'
  ),
  decision_sha256     TEXT NOT NULL CHECK (decision_sha256 ~ '^[0-9a-f]{64}$'),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT chk_ext038_governance_decisions_maker_checker
    CHECK (maker_user_id <> checker_user_id),
  CONSTRAINT chk_ext038_governance_decisions_mfa_required
    CHECK (
      (checker_role <> 'ADMIN' AND decision <> 'APPROVED')
      OR (
        mfa_grant_id IS NOT NULL
        AND char_length(btrim(mfa_grant_id)) BETWEEN 8 AND 128
        AND mfa_grant_id !~ E'[\\r\\n\\t]'
      )
    ),
  CONSTRAINT fk_ext038_governance_decisions_proposal
    FOREIGN KEY (tenant_id, proposal_id, maker_user_id)
    REFERENCES atithi_product_v1.ext038_governance_proposals (tenant_id, id, maker_user_id)
    ON DELETE RESTRICT,
  CONSTRAINT fk_ext038_governance_decisions_maker
    FOREIGN KEY (tenant_id, maker_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_ext038_governance_decisions_checker
    FOREIGN KEY (tenant_id, checker_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

-- Idempotent upgrade for `ext038_governance_decisions` composite FK & MFA CHECK
DO $$
DECLARE
  v_fk_def TEXT;
BEGIN
  SELECT pg_get_constraintdef(c.oid)
    INTO v_fk_def
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
   WHERE n.nspname = 'atithi_product_v1'
     AND t.relname = 'ext038_governance_decisions'
     AND c.conname = 'fk_ext038_governance_decisions_proposal'
   LIMIT 1;
  IF v_fk_def IS NOT NULL AND v_fk_def NOT ILIKE '%maker_user_id%' THEN
    ALTER TABLE atithi_product_v1.ext038_governance_decisions
      DROP CONSTRAINT fk_ext038_governance_decisions_proposal;
    ALTER TABLE atithi_product_v1.ext038_governance_decisions
      ADD CONSTRAINT fk_ext038_governance_decisions_proposal
      FOREIGN KEY (tenant_id, proposal_id, maker_user_id)
      REFERENCES atithi_product_v1.ext038_governance_proposals (tenant_id, id, maker_user_id)
      ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'atithi_product_v1'
      AND t.relname = 'ext038_governance_decisions'
      AND c.conname = 'chk_ext038_governance_decisions_mfa_required'
  ) THEN
    ALTER TABLE atithi_product_v1.ext038_governance_decisions
      ADD CONSTRAINT chk_ext038_governance_decisions_mfa_required
      CHECK (
        (checker_role <> 'ADMIN' AND decision <> 'APPROVED')
        OR (
          mfa_grant_id IS NOT NULL
          AND char_length(btrim(mfa_grant_id)) BETWEEN 8 AND 128
          AND mfa_grant_id !~ E'[\\r\\n\\t]'
        )
      );
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_ext038_governance_decisions_proposal
  ON atithi_product_v1.ext038_governance_decisions (tenant_id, proposal_id);

CREATE INDEX IF NOT EXISTS idx_ext038_governance_decisions_tenant_created
  ON atithi_product_v1.ext038_governance_decisions (tenant_id, created_at DESC, id DESC);

CREATE OR REPLACE FUNCTION atithi_product_v1.ext038_guard_decision_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_checker_role TEXT;
  v_checker_prop UUID;
  v_prop_domain TEXT;
  v_prop_maker_prop UUID;
BEGIN
  SELECT p.domain_key, p.maker_property_id
    INTO v_prop_domain, v_prop_maker_prop
    FROM atithi_product_v1.ext038_governance_proposals p
   WHERE p.tenant_id = NEW.tenant_id
     AND p.id = NEW.proposal_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'EXT038_PROPOSAL_NOT_FOUND';
  END IF;
  IF NEW.checker_role = 'BUYER' AND v_prop_domain NOT LIKE 'BUYER_%' THEN
    RAISE EXCEPTION 'EXT038_BUYER_DOMAIN_FORBIDDEN';
  END IF;

  IF to_regclass('atithi_product_v1.users') IS NOT NULL THEN
    SELECT u.role, u.property_id
      INTO v_checker_role, v_checker_prop
      FROM atithi_product_v1.users u
     WHERE u.tenant_id = NEW.tenant_id
       AND u.id = NEW.checker_user_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'EXT038_CHECKER_USER_NOT_FOUND';
    END IF;
    IF v_checker_role IS DISTINCT FROM NEW.checker_role THEN
      RAISE EXCEPTION 'EXT038_CHECKER_ROLE_MISMATCH: expected %, got %', v_checker_role, NEW.checker_role;
    END IF;
    IF NEW.checker_role = 'BUYER' AND (v_checker_prop IS NULL OR v_checker_prop IS DISTINCT FROM v_prop_maker_prop) THEN
      RAISE EXCEPTION 'EXT038_BUYER_PROPERTY_MISMATCH';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION atithi_product_v1.ext038_guard_decision_insert() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_ext038_governance_decisions_guard
  ON atithi_product_v1.ext038_governance_decisions;
CREATE TRIGGER trg_ext038_governance_decisions_guard
  BEFORE INSERT ON atithi_product_v1.ext038_governance_decisions
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.ext038_guard_decision_insert();

DROP TRIGGER IF EXISTS trg_ext038_governance_decisions_immutable
  ON atithi_product_v1.ext038_governance_decisions;
CREATE TRIGGER trg_ext038_governance_decisions_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.ext038_governance_decisions
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_ext038_governance_decisions_no_truncate
  ON atithi_product_v1.ext038_governance_decisions;
CREATE TRIGGER trg_ext038_governance_decisions_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.ext038_governance_decisions
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

ALTER TABLE atithi_product_v1.ext038_governance_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.ext038_governance_decisions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.ext038_governance_decisions;
CREATE POLICY tenant_isolation ON atithi_product_v1.ext038_governance_decisions
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

REVOKE ALL ON TABLE atithi_product_v1.ext038_governance_decisions FROM PUBLIC;

-- ============================================================================
-- 4. Strictly additive guarded `pg_constraint` extension on `unified_approval_decisions`
-- ============================================================================
DO $$
DECLARE
  v_conname TEXT;
  v_has_ext038 BOOLEAN := false;
BEGIN
  IF to_regclass('atithi_product_v1.unified_approval_decisions') IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1
        FROM pg_constraint c
        JOIN pg_class t ON t.oid = c.conrelid
        JOIN pg_namespace n ON n.oid = t.relnamespace
       WHERE n.nspname = 'atithi_product_v1'
         AND t.relname = 'unified_approval_decisions'
         AND c.conname = 'chk_unified_approval_decisions_kind'
         AND pg_get_constraintdef(c.oid) ~ 'BOOKING_CORRECTION'
         AND pg_get_constraintdef(c.oid) ~ 'WORKER_SWAP'
         AND pg_get_constraintdef(c.oid) ~ 'SHIFT_QUOTE'
         AND pg_get_constraintdef(c.oid) ~ 'GOVERNANCE_SETTING'
         AND pg_get_constraintdef(c.oid) ~ 'FINANCE_CONTROL'
         AND pg_get_constraintdef(c.oid) ~ 'EXT_038_GOVERNANCE'
    ) INTO v_has_ext038;

    IF NOT v_has_ext038 THEN
      FOR v_conname IN
        SELECT c.conname
          FROM pg_constraint c
          JOIN pg_class t ON t.oid = c.conrelid
          JOIN pg_namespace n ON n.oid = t.relnamespace
         WHERE n.nspname = 'atithi_product_v1'
           AND t.relname = 'unified_approval_decisions'
           AND c.contype = 'c'
           AND pg_get_constraintdef(c.oid) ~ '\mkind\M'
      LOOP
        EXECUTE format(
          'ALTER TABLE atithi_product_v1.unified_approval_decisions DROP CONSTRAINT %I',
          v_conname
        );
      END LOOP;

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
            'GOVERNANCE_SETTING',
            'FINANCE_CONTROL',
            'EXT_038_GOVERNANCE'
          )
        );
    END IF;
  END IF;
END $$;

-- ============================================================================
-- 5. Least-privilege `app_runtime` grants (SELECT, INSERT ONLY; zero UPDATE/DELETE/TRUNCATE)
-- ============================================================================
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT USAGE ON SCHEMA atithi_product_v1 TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.require_tenant_id() TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.ext038_guard_proposal_insert() TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.ext038_guard_decision_insert() TO app_runtime;

    REVOKE ALL ON TABLE
      atithi_product_v1.ext038_ops_records,
      atithi_product_v1.ext038_governance_proposals,
      atithi_product_v1.ext038_governance_decisions
    FROM app_runtime;

    GRANT SELECT, INSERT ON TABLE
      atithi_product_v1.ext038_ops_records,
      atithi_product_v1.ext038_governance_proposals,
      atithi_product_v1.ext038_governance_decisions
    TO app_runtime;

    REVOKE UPDATE, DELETE, TRUNCATE ON TABLE
      atithi_product_v1.ext038_ops_records,
      atithi_product_v1.ext038_governance_proposals,
      atithi_product_v1.ext038_governance_decisions
    FROM app_runtime;
  END IF;
END $$;

COMMIT;
