-- AtithiOps V15.07 — Wave C Canonical Effects (A): Batch-2 Approval Workflows
-- Additive, double-apply idempotent migration in schema `atithi_product_v1`:
--   [A] Six maker/checker request tables for the Batch-2 approval workflows:
--         rate-cards        -> wave_c_rate_card_requests
--         credit-limits     -> wave_c_credit_limit_requests
--         payout-releases   -> wave_c_payout_release_requests
--         waivers           -> wave_c_waiver_requests
--         early-release     -> wave_c_early_release_requests
--         break-rules       -> wave_c_break_rule_requests
--       Each carries `status` ('SUBMITTED'|'APPROVED'|'REJECTED'), monotonic `row_version`
--       (CAS), `maker_user_id` / `decided_by_user_id` with a DB-level Maker!=Checker CHECK,
--       composite tenant-scoped FK indexes, and BIGINT paise money columns.
--   [B] Append-only canonical effect ledger `wave_c_canonical_effects` — exactly-once per
--       (tenant, workflow, request) business mutation, hash-independent, linked by FK to the
--       audit chain sequence that authorised it.
--   [C] Append-only hash-chained audit ledger `wave_c_canonical_audit_chain`
--       (per-tenant monotonic `seq`, `prev_hash` -> `entry_hash` SHA-256 linkage,
--        Maker!=Checker CHECK, immutability triggers, UNIQUE (tenant_id, entry_hash)).
--   [D] ENABLE + FORCE ROW LEVEL SECURITY + `tenant_isolation` policy on all 8 new tables,
--       `REVOKE ALL ... FROM PUBLIC`, and least-privilege `app_runtime` grants
--       (SELECT/INSERT/UPDATE on request tables, SELECT/INSERT on the two ledgers,
--        DELETE/TRUNCATE revoked everywhere).
--
-- Money is transported as decimal strings by the API and stored here as BIGINT paise only.
-- ZERO wallet columns. ZERO worker-fee columns. ZERO raw PII, phone, PAN, Aadhaar or bank data.
-- Keeps all prior migrations (001..033) and `atithi_v14` 100% untouched.
-- Reuses canonical `atithi_product_v1.require_tenant_id()` & `atithi_product_v1.deny_row_mutation()`.
-- Safe to apply repeatedly on empty or populated databases.

BEGIN;

CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

-- ============================================================================
-- [A] Maker/checker request tables (one per Batch-2 approval workflow)
-- ============================================================================

-- A1. rate-cards — nightly rate card change proposal (biggest blast radius on revenue)
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_rate_card_requests (
  tenant_id           UUID NOT NULL,
  id                  UUID NOT NULL DEFAULT gen_random_uuid(),
  maker_user_id       UUID NOT NULL,
  property_id         UUID NOT NULL,
  role_code           TEXT NOT NULL CHECK (role_code COLLATE "C" ~ '^[a-z0-9_.-]{1,40}$'),
  nightly_rate_paise  BIGINT NOT NULL CHECK (nightly_rate_paise BETWEEN 0 AND 9007199254740991),
  effective_from      DATE NOT NULL,
  status              TEXT NOT NULL DEFAULT 'SUBMITTED'
                        CHECK (status IN ('SUBMITTED', 'APPROVED', 'REJECTED')),
  reason              TEXT NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 5 AND 240),
  row_version         INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  decided_by_user_id  UUID NULL,
  decided_at          TIMESTAMPTZ NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT chk_wave_c_rate_card_requests_no_self
    CHECK (decided_by_user_id IS NULL OR decided_by_user_id <> maker_user_id),
  CONSTRAINT chk_wave_c_rate_card_requests_decision_state CHECK (
    (status = 'SUBMITTED' AND decided_by_user_id IS NULL AND decided_at IS NULL)
    OR (status IN ('APPROVED', 'REJECTED') AND decided_by_user_id IS NOT NULL AND decided_at IS NOT NULL)
  ),
  CONSTRAINT fk_wave_c_rate_card_requests_maker
    FOREIGN KEY (tenant_id, maker_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_wave_c_rate_card_requests_decider
    FOREIGN KEY (tenant_id, decided_by_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

-- A2. credit-limits — buyer credit ceiling revision (payment risk)
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_credit_limit_requests (
  tenant_id            UUID NOT NULL,
  id                   UUID NOT NULL DEFAULT gen_random_uuid(),
  maker_user_id        UUID NOT NULL,
  buyer_user_id        UUID NOT NULL,
  previous_limit_paise BIGINT NOT NULL DEFAULT 0 CHECK (previous_limit_paise BETWEEN 0 AND 9007199254740991),
  limit_paise          BIGINT NOT NULL CHECK (limit_paise BETWEEN 0 AND 9007199254740991),
  status               TEXT NOT NULL DEFAULT 'SUBMITTED'
                         CHECK (status IN ('SUBMITTED', 'APPROVED', 'REJECTED')),
  reason               TEXT NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 5 AND 240),
  row_version          INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  decided_by_user_id   UUID NULL,
  decided_at           TIMESTAMPTZ NULL,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT chk_wave_c_credit_limit_requests_no_self
    CHECK (decided_by_user_id IS NULL OR decided_by_user_id <> maker_user_id),
  CONSTRAINT chk_wave_c_credit_limit_requests_decision_state CHECK (
    (status = 'SUBMITTED' AND decided_by_user_id IS NULL AND decided_at IS NULL)
    OR (status IN ('APPROVED', 'REJECTED') AND decided_by_user_id IS NOT NULL AND decided_at IS NOT NULL)
  ),
  CONSTRAINT fk_wave_c_credit_limit_requests_maker
    FOREIGN KEY (tenant_id, maker_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_wave_c_credit_limit_requests_decider
    FOREIGN KEY (tenant_id, decided_by_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_wave_c_credit_limit_requests_buyer
    FOREIGN KEY (tenant_id, buyer_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

-- A3. payout-releases — authorised crew payout release (money out of the building)
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_payout_release_requests (
  tenant_id           UUID NOT NULL,
  id                  UUID NOT NULL DEFAULT gen_random_uuid(),
  maker_user_id       UUID NOT NULL,
  worker_user_id      UUID NOT NULL,
  shift_close_id      UUID NULL,
  amount_paise        BIGINT NOT NULL CHECK (amount_paise BETWEEN 0 AND 9007199254740991),
  status              TEXT NOT NULL DEFAULT 'SUBMITTED'
                        CHECK (status IN ('SUBMITTED', 'APPROVED', 'REJECTED')),
  reason              TEXT NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 5 AND 240),
  row_version         INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  decided_by_user_id  UUID NULL,
  decided_at          TIMESTAMPTZ NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT chk_wave_c_payout_release_requests_no_self
    CHECK (decided_by_user_id IS NULL OR decided_by_user_id <> maker_user_id),
  CONSTRAINT chk_wave_c_payout_release_requests_decision_state CHECK (
    (status = 'SUBMITTED' AND decided_by_user_id IS NULL AND decided_at IS NULL)
    OR (status IN ('APPROVED', 'REJECTED') AND decided_by_user_id IS NOT NULL AND decided_at IS NOT NULL)
  ),
  CONSTRAINT fk_wave_c_payout_release_requests_maker
    FOREIGN KEY (tenant_id, maker_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_wave_c_payout_release_requests_decider
    FOREIGN KEY (tenant_id, decided_by_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_wave_c_payout_release_requests_worker
    FOREIGN KEY (tenant_id, worker_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

-- A4. waivers — penalty / fee waiver grant
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_waiver_requests (
  tenant_id             UUID NOT NULL,
  id                    UUID NOT NULL DEFAULT gen_random_uuid(),
  maker_user_id         UUID NOT NULL,
  counterparty_user_id  UUID NOT NULL,
  booking_id            UUID NULL,
  waived_amount_paise   BIGINT NOT NULL CHECK (waived_amount_paise BETWEEN 0 AND 9007199254740991),
  status                TEXT NOT NULL DEFAULT 'SUBMITTED'
                          CHECK (status IN ('SUBMITTED', 'APPROVED', 'REJECTED')),
  reason                TEXT NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 5 AND 240),
  row_version           INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  decided_by_user_id    UUID NULL,
  decided_at            TIMESTAMPTZ NULL,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT chk_wave_c_waiver_requests_no_self
    CHECK (decided_by_user_id IS NULL OR decided_by_user_id <> maker_user_id),
  CONSTRAINT chk_wave_c_waiver_requests_decision_state CHECK (
    (status = 'SUBMITTED' AND decided_by_user_id IS NULL AND decided_at IS NULL)
    OR (status IN ('APPROVED', 'REJECTED') AND decided_by_user_id IS NOT NULL AND decided_at IS NOT NULL)
  ),
  CONSTRAINT fk_wave_c_waiver_requests_maker
    FOREIGN KEY (tenant_id, maker_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_wave_c_waiver_requests_decider
    FOREIGN KEY (tenant_id, decided_by_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_wave_c_waiver_requests_counterparty
    FOREIGN KEY (tenant_id, counterparty_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_wave_c_waiver_requests_booking
    FOREIGN KEY (tenant_id, booking_id)
    REFERENCES atithi_product_v1.bookings (tenant_id, id)
);

-- A5. early-release — buyer releases crew earlier than the contracted end time
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_early_release_requests (
  tenant_id        UUID NOT NULL,
  id               UUID NOT NULL DEFAULT gen_random_uuid(),
  maker_user_id    UUID NOT NULL,
  buyer_user_id    UUID NOT NULL,
  booking_id       UUID NOT NULL,
  property_id      UUID NOT NULL,
  headcount        INTEGER NOT NULL CHECK (headcount BETWEEN 1 AND 500),
  release_after_at TIMESTAMPTZ NOT NULL,
  status           TEXT NOT NULL DEFAULT 'SUBMITTED'
                     CHECK (status IN ('SUBMITTED', 'APPROVED', 'REJECTED')),
  reason           TEXT NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 5 AND 240),
  row_version      INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  decided_by_user_id UUID NULL,
  decided_at       TIMESTAMPTZ NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT chk_wave_c_early_release_requests_no_self
    CHECK (decided_by_user_id IS NULL OR decided_by_user_id <> maker_user_id),
  CONSTRAINT chk_wave_c_early_release_requests_decision_state CHECK (
    (status = 'SUBMITTED' AND decided_by_user_id IS NULL AND decided_at IS NULL)
    OR (status IN ('APPROVED', 'REJECTED') AND decided_by_user_id IS NOT NULL AND decided_at IS NOT NULL)
  ),
  CONSTRAINT fk_wave_c_early_release_requests_maker
    FOREIGN KEY (tenant_id, maker_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_wave_c_early_release_requests_buyer
    FOREIGN KEY (tenant_id, buyer_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_wave_c_early_release_requests_decider
    FOREIGN KEY (tenant_id, decided_by_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_wave_c_early_release_requests_booking
    FOREIGN KEY (tenant_id, booking_id)
    REFERENCES atithi_product_v1.bookings (tenant_id, id)
);

-- A6. break-rules — statutory break window change for a property
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_break_rule_requests (
  tenant_id            UUID NOT NULL,
  id                   UUID NOT NULL DEFAULT gen_random_uuid(),
  maker_user_id        UUID NOT NULL,
  buyer_user_id        UUID NOT NULL,
  property_id          UUID NOT NULL,
  break_minutes        INTEGER NOT NULL CHECK (break_minutes BETWEEN 5 AND 180),
  break_window_minutes INTEGER NOT NULL CHECK (break_window_minutes BETWEEN 30 AND 720),
  applies_to_role      TEXT NOT NULL DEFAULT 'ALL'
                         CHECK (applies_to_role COLLATE "C" ~ '^[A-Z_]{3,20}$'),
  status               TEXT NOT NULL DEFAULT 'SUBMITTED'
                         CHECK (status IN ('SUBMITTED', 'APPROVED', 'REJECTED')),
  reason               TEXT NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 5 AND 240),
  row_version          INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  decided_by_user_id   UUID NULL,
  decided_at           TIMESTAMPTZ NULL,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT chk_wave_c_break_rule_requests_no_self
    CHECK (decided_by_user_id IS NULL OR decided_by_user_id <> maker_user_id),
  CONSTRAINT chk_wave_c_break_rule_requests_decision_state CHECK (
    (status = 'SUBMITTED' AND decided_by_user_id IS NULL AND decided_at IS NULL)
    OR (status IN ('APPROVED', 'REJECTED') AND decided_by_user_id IS NOT NULL AND decided_at IS NOT NULL)
  ),
  CONSTRAINT fk_wave_c_break_rule_requests_maker
    FOREIGN KEY (tenant_id, maker_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_wave_c_break_rule_requests_buyer
    FOREIGN KEY (tenant_id, buyer_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_wave_c_break_rule_requests_decider
    FOREIGN KEY (tenant_id, decided_by_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

-- Keyset pagination + FK indexes for every request table
CREATE INDEX IF NOT EXISTS idx_wave_c_rate_card_requests_tenant_status_created_id
  ON atithi_product_v1.wave_c_rate_card_requests (tenant_id, status, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_wave_c_rate_card_requests_tenant_maker
  ON atithi_product_v1.wave_c_rate_card_requests (tenant_id, maker_user_id);
CREATE INDEX IF NOT EXISTS idx_wave_c_rate_card_requests_tenant_decider
  ON atithi_product_v1.wave_c_rate_card_requests (tenant_id, decided_by_user_id);

CREATE INDEX IF NOT EXISTS idx_wave_c_credit_limit_requests_tenant_status_created_id
  ON atithi_product_v1.wave_c_credit_limit_requests (tenant_id, status, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_wave_c_credit_limit_requests_tenant_maker
  ON atithi_product_v1.wave_c_credit_limit_requests (tenant_id, maker_user_id);
CREATE INDEX IF NOT EXISTS idx_wave_c_credit_limit_requests_tenant_decider
  ON atithi_product_v1.wave_c_credit_limit_requests (tenant_id, decided_by_user_id);
CREATE INDEX IF NOT EXISTS idx_wave_c_credit_limit_requests_tenant_buyer
  ON atithi_product_v1.wave_c_credit_limit_requests (tenant_id, buyer_user_id);

CREATE INDEX IF NOT EXISTS idx_wave_c_payout_release_requests_tenant_status_created_id
  ON atithi_product_v1.wave_c_payout_release_requests (tenant_id, status, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_wave_c_payout_release_requests_tenant_maker
  ON atithi_product_v1.wave_c_payout_release_requests (tenant_id, maker_user_id);
CREATE INDEX IF NOT EXISTS idx_wave_c_payout_release_requests_tenant_decider
  ON atithi_product_v1.wave_c_payout_release_requests (tenant_id, decided_by_user_id);
CREATE INDEX IF NOT EXISTS idx_wave_c_payout_release_requests_tenant_worker
  ON atithi_product_v1.wave_c_payout_release_requests (tenant_id, worker_user_id);

CREATE INDEX IF NOT EXISTS idx_wave_c_waiver_requests_tenant_status_created_id
  ON atithi_product_v1.wave_c_waiver_requests (tenant_id, status, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_wave_c_waiver_requests_tenant_maker
  ON atithi_product_v1.wave_c_waiver_requests (tenant_id, maker_user_id);
CREATE INDEX IF NOT EXISTS idx_wave_c_waiver_requests_tenant_decider
  ON atithi_product_v1.wave_c_waiver_requests (tenant_id, decided_by_user_id);
CREATE INDEX IF NOT EXISTS idx_wave_c_waiver_requests_tenant_counterparty
  ON atithi_product_v1.wave_c_waiver_requests (tenant_id, counterparty_user_id);
CREATE INDEX IF NOT EXISTS idx_wave_c_waiver_requests_tenant_booking
  ON atithi_product_v1.wave_c_waiver_requests (tenant_id, booking_id);

CREATE INDEX IF NOT EXISTS idx_wave_c_early_release_requests_tenant_status_created_id
  ON atithi_product_v1.wave_c_early_release_requests (tenant_id, status, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_wave_c_early_release_requests_tenant_maker
  ON atithi_product_v1.wave_c_early_release_requests (tenant_id, maker_user_id);
CREATE INDEX IF NOT EXISTS idx_wave_c_early_release_requests_tenant_decider
  ON atithi_product_v1.wave_c_early_release_requests (tenant_id, decided_by_user_id);
CREATE INDEX IF NOT EXISTS idx_wave_c_early_release_requests_tenant_buyer
  ON atithi_product_v1.wave_c_early_release_requests (tenant_id, buyer_user_id);
CREATE INDEX IF NOT EXISTS idx_wave_c_early_release_requests_tenant_booking
  ON atithi_product_v1.wave_c_early_release_requests (tenant_id, booking_id);
CREATE INDEX IF NOT EXISTS idx_wave_c_early_release_requests_tenant_property
  ON atithi_product_v1.wave_c_early_release_requests (tenant_id, property_id);

CREATE INDEX IF NOT EXISTS idx_wave_c_break_rule_requests_tenant_status_created_id
  ON atithi_product_v1.wave_c_break_rule_requests (tenant_id, status, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_wave_c_break_rule_requests_tenant_maker
  ON atithi_product_v1.wave_c_break_rule_requests (tenant_id, maker_user_id);
CREATE INDEX IF NOT EXISTS idx_wave_c_break_rule_requests_tenant_decider
  ON atithi_product_v1.wave_c_break_rule_requests (tenant_id, decided_by_user_id);
CREATE INDEX IF NOT EXISTS idx_wave_c_break_rule_requests_tenant_buyer
  ON atithi_product_v1.wave_c_break_rule_requests (tenant_id, buyer_user_id);
CREATE INDEX IF NOT EXISTS idx_wave_c_break_rule_requests_tenant_property
  ON atithi_product_v1.wave_c_break_rule_requests (tenant_id, property_id);

-- ============================================================================
-- [B] Append-only canonical effect ledger (exactly-once business mutation)
-- ============================================================================
-- NOTE: intentionally NO wallet / wallet_balance / worker_fee_paise / bank columns exist here.
-- A canonical effect records only WHAT business state became true, WHO authorised it, and the
-- audit-chain sequence that authorised it. Settlement/ledger posting stays in its own slices.
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_canonical_effects (
  tenant_id            UUID NOT NULL,
  id                   UUID NOT NULL DEFAULT gen_random_uuid(),
  workflow             TEXT NOT NULL CHECK (
    workflow IN (
      'rate-cards',
      'credit-limits',
      'payout-releases',
      'waivers',
      'early-release',
      'break-rules'
    )
  ),
  request_id           UUID NOT NULL,
  effect_kind          TEXT NOT NULL CHECK (
    effect_kind IN (
      'RATE_CARD_LIVE',
      'CREDIT_LIMIT_GRANTED',
      'PAYOUT_RELEASE_AUTHORIZED',
      'WAIVER_GRANTED',
      'EARLY_RELEASE_GRANTED',
      'BREAK_RULE_ACTIVATED'
    )
  ),
  amount_paise         BIGINT NULL CHECK (amount_paise IS NULL OR amount_paise BETWEEN 0 AND 9007199254740991),
  counterparty_user_id UUID NULL,
  property_id          UUID NULL,
  booking_id           UUID NULL,
  target_version       INTEGER NOT NULL CHECK (target_version >= 1),
  audit_seq            BIGINT NOT NULL CHECK (audit_seq >= 1),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT uq_wave_c_canonical_effects_workflow_request UNIQUE (tenant_id, workflow, request_id),
  CONSTRAINT fk_wave_c_canonical_effects_counterparty
    FOREIGN KEY (tenant_id, counterparty_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_wave_c_canonical_effects_booking
    FOREIGN KEY (tenant_id, booking_id)
    REFERENCES atithi_product_v1.bookings (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_wave_c_canonical_effects_tenant_created_id
  ON atithi_product_v1.wave_c_canonical_effects (tenant_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_wave_c_canonical_effects_tenant_workflow_request
  ON atithi_product_v1.wave_c_canonical_effects (tenant_id, workflow, request_id);
CREATE INDEX IF NOT EXISTS idx_wave_c_canonical_effects_tenant_counterparty
  ON atithi_product_v1.wave_c_canonical_effects (tenant_id, counterparty_user_id);
CREATE INDEX IF NOT EXISTS idx_wave_c_canonical_effects_tenant_booking
  ON atithi_product_v1.wave_c_canonical_effects (tenant_id, booking_id);

-- ============================================================================
-- [C] Append-only hash-chained audit ledger for every canonical effect mutation
-- ============================================================================
CREATE TABLE IF NOT EXISTS atithi_product_v1.wave_c_canonical_audit_chain (
  tenant_id            UUID NOT NULL,
  seq                  BIGINT NOT NULL CHECK (seq >= 1),
  id                   UUID NOT NULL DEFAULT gen_random_uuid(),
  workflow             TEXT NOT NULL CHECK (
    workflow IN (
      'rate-cards',
      'credit-limits',
      'payout-releases',
      'waivers',
      'early-release',
      'break-rules'
    )
  ),
  target_id            UUID NOT NULL,
  event                TEXT NOT NULL CHECK (event IN ('SUBMITTED', 'APPROVED', 'REJECTED')),
  target_version       INTEGER NOT NULL CHECK (target_version >= 1),
  maker_user_id        UUID NOT NULL,
  checker_user_id      UUID NULL,
  amount_paise         BIGINT NULL CHECK (amount_paise IS NULL OR amount_paise BETWEEN 0 AND 9007199254740991),
  reason               TEXT NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 5 AND 240),
  mfa_grant_hash       TEXT NULL CHECK (
    mfa_grant_hash IS NULL OR mfa_grant_hash COLLATE "C" ~ '^[0-9a-f]{64}$'
  ),
  idempotency_key_hash TEXT NOT NULL CHECK (idempotency_key_hash COLLATE "C" ~ '^[0-9a-f]{64}$'),
  prev_hash            TEXT NOT NULL CHECK (prev_hash COLLATE "C" ~ '^[0-9a-f]{64}$'),
  entry_hash           TEXT NOT NULL CHECK (entry_hash COLLATE "C" ~ '^[0-9a-f]{64}$'),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, seq),
  CONSTRAINT uq_wave_c_canonical_audit_chain_entry_hash UNIQUE (tenant_id, entry_hash),
  CONSTRAINT chk_wave_c_canonical_audit_chain_no_self
    CHECK (checker_user_id IS NULL OR checker_user_id <> maker_user_id),
  CONSTRAINT chk_wave_c_canonical_audit_chain_event_state CHECK (
    (event = 'SUBMITTED' AND checker_user_id IS NULL AND mfa_grant_hash IS NULL)
    OR (event IN ('APPROVED', 'REJECTED') AND checker_user_id IS NOT NULL)
  ),
  CONSTRAINT fk_wave_c_canonical_audit_chain_maker
    FOREIGN KEY (tenant_id, maker_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_wave_c_canonical_audit_chain_checker
    FOREIGN KEY (tenant_id, checker_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_wave_c_canonical_audit_chain_tenant_created_id
  ON atithi_product_v1.wave_c_canonical_audit_chain (tenant_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_wave_c_canonical_audit_chain_tenant_workflow_target
  ON atithi_product_v1.wave_c_canonical_audit_chain (tenant_id, workflow, target_id, seq DESC);
CREATE INDEX IF NOT EXISTS idx_wave_c_canonical_audit_chain_tenant_maker
  ON atithi_product_v1.wave_c_canonical_audit_chain (tenant_id, maker_user_id);
CREATE INDEX IF NOT EXISTS idx_wave_c_canonical_audit_chain_tenant_checker
  ON atithi_product_v1.wave_c_canonical_audit_chain (tenant_id, checker_user_id);

-- Effects are FK-linked to the exact audit-chain sequence that authorised them
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'atithi_product_v1'
       AND t.relname = 'wave_c_canonical_effects'
       AND c.conname = 'fk_wave_c_canonical_effects_audit_seq'
  ) THEN
    ALTER TABLE atithi_product_v1.wave_c_canonical_effects
      ADD CONSTRAINT fk_wave_c_canonical_effects_audit_seq
      FOREIGN KEY (tenant_id, audit_seq)
      REFERENCES atithi_product_v1.wave_c_canonical_audit_chain (tenant_id, seq);
  END IF;
END $$;

-- Strictly append-only ledgers (UPDATE, DELETE, TRUNCATE denied)
DROP TRIGGER IF EXISTS trg_wave_c_canonical_effects_immutable
  ON atithi_product_v1.wave_c_canonical_effects;
CREATE TRIGGER trg_wave_c_canonical_effects_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.wave_c_canonical_effects
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_wave_c_canonical_effects_no_truncate
  ON atithi_product_v1.wave_c_canonical_effects;
CREATE TRIGGER trg_wave_c_canonical_effects_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.wave_c_canonical_effects
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_wave_c_canonical_audit_chain_immutable
  ON atithi_product_v1.wave_c_canonical_audit_chain;
CREATE TRIGGER trg_wave_c_canonical_audit_chain_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.wave_c_canonical_audit_chain
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_wave_c_canonical_audit_chain_no_truncate
  ON atithi_product_v1.wave_c_canonical_audit_chain;
CREATE TRIGGER trg_wave_c_canonical_audit_chain_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.wave_c_canonical_audit_chain
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

-- ============================================================================
-- [D] FORCE RLS + tenant isolation + least-privilege grants on all 8 new tables
-- ============================================================================
DO $$
DECLARE
  v_table  TEXT;
  v_tables TEXT[] := ARRAY[
    'wave_c_rate_card_requests',
    'wave_c_credit_limit_requests',
    'wave_c_payout_release_requests',
    'wave_c_waiver_requests',
    'wave_c_early_release_requests',
    'wave_c_break_rule_requests',
    'wave_c_canonical_effects',
    'wave_c_canonical_audit_chain'
  ];
BEGIN
  FOREACH v_table IN ARRAY v_tables LOOP
    EXECUTE format('ALTER TABLE atithi_product_v1.%I ENABLE ROW LEVEL SECURITY', v_table);
    EXECUTE format('ALTER TABLE atithi_product_v1.%I FORCE ROW LEVEL SECURITY', v_table);
    EXECUTE format('REVOKE ALL ON TABLE atithi_product_v1.%I FROM PUBLIC', v_table);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.%I', v_table);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON atithi_product_v1.%I USING (tenant_id = atithi_product_v1.require_tenant_id()) WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id())',
      v_table
    );
  END LOOP;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT USAGE ON SCHEMA atithi_product_v1 TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.require_tenant_id() TO app_runtime;

    -- Request tables: SELECT/INSERT/UPDATE only (CAS status transitions); never DELETE/TRUNCATE
    REVOKE ALL ON TABLE
      atithi_product_v1.wave_c_rate_card_requests,
      atithi_product_v1.wave_c_credit_limit_requests,
      atithi_product_v1.wave_c_payout_release_requests,
      atithi_product_v1.wave_c_waiver_requests,
      atithi_product_v1.wave_c_early_release_requests,
      atithi_product_v1.wave_c_break_rule_requests
    FROM app_runtime;
    GRANT SELECT, INSERT, UPDATE ON TABLE
      atithi_product_v1.wave_c_rate_card_requests,
      atithi_product_v1.wave_c_credit_limit_requests,
      atithi_product_v1.wave_c_payout_release_requests,
      atithi_product_v1.wave_c_waiver_requests,
      atithi_product_v1.wave_c_early_release_requests,
      atithi_product_v1.wave_c_break_rule_requests
    TO app_runtime;
    REVOKE DELETE, TRUNCATE ON TABLE
      atithi_product_v1.wave_c_rate_card_requests,
      atithi_product_v1.wave_c_credit_limit_requests,
      atithi_product_v1.wave_c_payout_release_requests,
      atithi_product_v1.wave_c_waiver_requests,
      atithi_product_v1.wave_c_early_release_requests,
      atithi_product_v1.wave_c_break_rule_requests
    FROM app_runtime;

    -- Ledgers: SELECT/INSERT only, strictly append-only for the runtime role
    REVOKE ALL ON TABLE
      atithi_product_v1.wave_c_canonical_effects,
      atithi_product_v1.wave_c_canonical_audit_chain
    FROM app_runtime;
    GRANT SELECT, INSERT ON TABLE
      atithi_product_v1.wave_c_canonical_effects,
      atithi_product_v1.wave_c_canonical_audit_chain
    TO app_runtime;
    REVOKE UPDATE, DELETE, TRUNCATE ON TABLE
      atithi_product_v1.wave_c_canonical_effects,
      atithi_product_v1.wave_c_canonical_audit_chain
    FROM app_runtime;

    -- Scoped idempotency ledger (004_): replay protection for these mutating endpoints
    GRANT SELECT, INSERT ON TABLE atithi_product_v1.idempotency_keys TO app_runtime;
    REVOKE UPDATE, DELETE, TRUNCATE ON TABLE atithi_product_v1.idempotency_keys FROM app_runtime;
  END IF;
END $$;

COMMIT;
