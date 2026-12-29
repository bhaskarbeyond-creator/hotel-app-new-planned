-- AtithiOps V15.08 — Wave V4-09A-ISOLATED: Finance Period Close, GST CN/DN, TDS, Exports & Worker DBT Pay Terms
-- Double-apply idempotent migration in schema `atithi_product_v1`:
--   1. `finance_control_proposals`   (append-only Maker proposals + partial unique open proposal per period)
--   2. `finance_period_events`       (append-only period lifecycle: DRAFT->RECONCILED->PROPOSED->CLOSED->REOPENED)
--   3. `finance_reconciliation_lines`(append-only reconciliation ledger with variance checks)
--   4. `finance_worker_pay_terms`    (append-only worker pay statements: worker_fee_paise=0, DIRECT_BANK_DBT, ZERO wallet)
--   5. `finance_tds_entries`         (append-only statutory TDS register with Maker!=Checker + MFA grant)
--   6. `finance_export_artifacts`    (append-only PDF/CSV/Tally XML export SHA-256 ledger)
--   7. Extends `atithi_product_v1.unified_approval_decisions` CHECK constraint via `pg_constraint` lookup
--      to include `'FINANCE_CONTROL'`.
--
-- Security, Privacy & Integrity Invariants:
--   - Reuses canonical `atithi_product_v1.require_tenant_id()` & `atithi_product_v1.deny_row_mutation()`.
--   - Composite `(tenant_id, id)` foreign keys with `ON DELETE RESTRICT` across all relationships.
--   - ENABLE + FORCE ROW LEVEL SECURITY scoped to `app.tenant_id`.
--   - Least-privilege `app_runtime` grants: SELECT, INSERT ONLY (NO UPDATE/DELETE/TRUNCATE).
--   - Append-only triggers (`BEFORE UPDATE OR DELETE` + `BEFORE TRUNCATE`) on all 6 tables.
--   - Zero raw bank account numbers, IFSC, UPI, PAN, Aadhaar, phones, or emails.
--   - Worker fee permanently locked to 0 (`worker_fee_paise = 0`) and Direct Bank DBT ONLY.

BEGIN;

CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

-- ============================================================================
-- 1. `finance_control_proposals` (append-only proposals + partial unique open period lock)
-- ============================================================================
CREATE TABLE IF NOT EXISTS atithi_product_v1.finance_control_proposals (
  tenant_id         UUID NOT NULL,
  id                UUID NOT NULL DEFAULT gen_random_uuid(),
  proposal_kind     TEXT NOT NULL CHECK (
    proposal_kind IN (
      'PERIOD_CLOSE',
      'PERIOD_REOPEN',
      'CN_ISSUE',
      'DN_ISSUE',
      'TDS_ENTRY_APPROVE',
      'EXPORT_SIGNOFF'
    )
  ),
  resolution_state  TEXT NOT NULL DEFAULT 'OPEN' CHECK (resolution_state IN ('OPEN', 'SEALED')),
  fy_code           TEXT NOT NULL CHECK (fy_code::text COLLATE "C" ~ '^[0-9]{2}-[0-9]{2}$'),
  period_month      TEXT NOT NULL CHECK (period_month::text COLLATE "C" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  invoice_id        UUID NULL,
  adjustment_kind   TEXT NULL CHECK (adjustment_kind IS NULL OR adjustment_kind IN ('CN', 'DN')),
  amount_paise      BIGINT NULL CHECK (amount_paise IS NULL OR amount_paise > 0),
  taxable_paise     BIGINT NULL CHECK (taxable_paise IS NULL OR taxable_paise >= 0),
  gst_paise         BIGINT NULL CHECK (gst_paise IS NULL OR gst_paise >= 0),
  worker_fee_paise  BIGINT NOT NULL DEFAULT 0 CHECK (worker_fee_paise = 0),
  quarter_code      TEXT NULL CHECK (quarter_code IS NULL OR quarter_code IN ('Q1', 'Q2', 'Q3', 'Q4')),
  section_code      TEXT NULL CHECK (section_code IS NULL OR section_code IN ('194C', '194J', '194O', '194H')),
  subject_role      TEXT NULL CHECK (subject_role IS NULL OR subject_role IN ('AGENCY', 'BUYER')),
  subject_user_id   UUID NULL,
  tax_ref_masked    TEXT NULL CHECK (
    tax_ref_masked IS NULL OR (
      tax_ref_masked::text COLLATE "C" ~ '^[A-Za-z0-9X*-]{4,20}$'
      AND tax_ref_masked !~* '^[A-Z]{5}[0-9]{4}[A-Z]$'
      AND tax_ref_masked !~* '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'
      AND tax_ref_masked !~ '^\*{4}0{4}$'
    )
  ),
  tds_rate_bps      INTEGER NULL CHECK (tds_rate_bps IS NULL OR tds_rate_bps BETWEEN 0 AND 3000),
  tds_paise         BIGINT NULL CHECK (tds_paise IS NULL OR tds_paise >= 0),
  export_format     TEXT NULL CHECK (
    export_format IS NULL OR export_format IN ('GST_DRAFT_PDF', 'TALLY_CSV', 'TALLY_XML', 'TDS_CSV')
  ),
  maker_user_id     UUID NOT NULL,
  reason            TEXT NOT NULL CHECK (
    char_length(btrim(reason)) BETWEEN 5 AND 240
    AND reason !~ E'[\\r\\n\\t]'
  ),
  payload_sha256    TEXT NOT NULL CHECK (payload_sha256 ~ '^[0-9a-f]{64}$'),
  idempotency_key   TEXT NOT NULL CHECK (
    char_length(btrim(idempotency_key)) BETWEEN 4 AND 128
    AND idempotency_key !~ E'[\\r\\n\\t]'
  ),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT uq_finance_control_proposals_idem
    UNIQUE (tenant_id, idempotency_key),
  CONSTRAINT chk_finance_control_proposals_tds_complete
    CHECK (
      proposal_kind <> 'TDS_ENTRY_APPROVE'
      OR (
        quarter_code IS NOT NULL
        AND section_code IS NOT NULL
        AND subject_role IS NOT NULL
        AND subject_user_id IS NOT NULL
        AND tax_ref_masked IS NOT NULL
        AND tds_rate_bps IS NOT NULL
        AND amount_paise IS NOT NULL
        AND tds_paise IS NOT NULL
        AND tds_paise = (amount_paise * tds_rate_bps) / 10000
      )
    ),
  CONSTRAINT chk_finance_control_proposals_export_format
    CHECK (
      proposal_kind <> 'EXPORT_SIGNOFF'
      OR export_format IS NOT NULL
    ),
  CONSTRAINT fk_finance_control_proposals_maker
    FOREIGN KEY (tenant_id, maker_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
    ON DELETE RESTRICT,
  CONSTRAINT fk_finance_control_proposals_subject
    FOREIGN KEY (tenant_id, subject_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
    ON DELETE RESTRICT,
  CONSTRAINT fk_finance_control_proposals_invoice
    FOREIGN KEY (tenant_id, invoice_id)
    REFERENCES atithi_product_v1.gst_invoices (tenant_id, id)
    ON DELETE RESTRICT
);

-- Double-apply idempotent upgrades for already-provisioned `finance_control_proposals`
ALTER TABLE atithi_product_v1.finance_control_proposals
  ADD COLUMN IF NOT EXISTS quarter_code TEXT NULL,
  ADD COLUMN IF NOT EXISTS section_code TEXT NULL,
  ADD COLUMN IF NOT EXISTS subject_role TEXT NULL,
  ADD COLUMN IF NOT EXISTS subject_user_id UUID NULL,
  ADD COLUMN IF NOT EXISTS tax_ref_masked TEXT NULL,
  ADD COLUMN IF NOT EXISTS tds_rate_bps INTEGER NULL,
  ADD COLUMN IF NOT EXISTS tds_paise BIGINT NULL,
  ADD COLUMN IF NOT EXISTS export_format TEXT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'atithi_product_v1' AND t.relname = 'finance_control_proposals'
      AND c.conname = 'chk_finance_control_proposals_quarter'
  ) THEN
    ALTER TABLE atithi_product_v1.finance_control_proposals
      ADD CONSTRAINT chk_finance_control_proposals_quarter
      CHECK (quarter_code IS NULL OR quarter_code IN ('Q1', 'Q2', 'Q3', 'Q4'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'atithi_product_v1' AND t.relname = 'finance_control_proposals'
      AND c.conname = 'chk_finance_control_proposals_section'
  ) THEN
    ALTER TABLE atithi_product_v1.finance_control_proposals
      ADD CONSTRAINT chk_finance_control_proposals_section
      CHECK (section_code IS NULL OR section_code IN ('194C', '194J', '194O', '194H'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'atithi_product_v1' AND t.relname = 'finance_control_proposals'
      AND c.conname = 'chk_finance_control_proposals_subject_role'
  ) THEN
    ALTER TABLE atithi_product_v1.finance_control_proposals
      ADD CONSTRAINT chk_finance_control_proposals_subject_role
      CHECK (subject_role IS NULL OR subject_role IN ('AGENCY', 'BUYER'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'atithi_product_v1' AND t.relname = 'finance_control_proposals'
      AND c.conname = 'chk_finance_control_proposals_tax_ref_masked'
  ) THEN
    ALTER TABLE atithi_product_v1.finance_control_proposals
      ADD CONSTRAINT chk_finance_control_proposals_tax_ref_masked
      CHECK (
        tax_ref_masked IS NULL OR (
          tax_ref_masked::text COLLATE "C" ~ '^[A-Za-z0-9X*-]{4,20}$'
          AND tax_ref_masked !~* '^[A-Z]{5}[0-9]{4}[A-Z]$'
          AND tax_ref_masked !~* '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'
          AND tax_ref_masked !~ '^\*{4}0{4}$'
        )
      );
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'atithi_product_v1' AND t.relname = 'finance_control_proposals'
      AND c.conname = 'chk_finance_control_proposals_tds_rate_bps'
  ) THEN
    ALTER TABLE atithi_product_v1.finance_control_proposals
      ADD CONSTRAINT chk_finance_control_proposals_tds_rate_bps
      CHECK (tds_rate_bps IS NULL OR tds_rate_bps BETWEEN 0 AND 3000);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'atithi_product_v1' AND t.relname = 'finance_control_proposals'
      AND c.conname = 'chk_finance_control_proposals_tds_paise'
  ) THEN
    ALTER TABLE atithi_product_v1.finance_control_proposals
      ADD CONSTRAINT chk_finance_control_proposals_tds_paise
      CHECK (tds_paise IS NULL OR tds_paise >= 0);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'atithi_product_v1' AND t.relname = 'finance_control_proposals'
      AND c.conname = 'chk_finance_control_proposals_tds_complete'
  ) THEN
    ALTER TABLE atithi_product_v1.finance_control_proposals
      ADD CONSTRAINT chk_finance_control_proposals_tds_complete
      CHECK (
        proposal_kind <> 'TDS_ENTRY_APPROVE'
        OR (
          quarter_code IS NOT NULL
          AND section_code IS NOT NULL
          AND subject_role IS NOT NULL
          AND subject_user_id IS NOT NULL
          AND tax_ref_masked IS NOT NULL
          AND tds_rate_bps IS NOT NULL
          AND amount_paise IS NOT NULL
          AND tds_paise IS NOT NULL
          AND tds_paise = (amount_paise * tds_rate_bps) / 10000
        )
      );
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'atithi_product_v1' AND t.relname = 'finance_control_proposals'
      AND c.conname = 'chk_finance_control_proposals_export_format'
  ) THEN
    ALTER TABLE atithi_product_v1.finance_control_proposals
      ADD CONSTRAINT chk_finance_control_proposals_export_format
      CHECK (proposal_kind <> 'EXPORT_SIGNOFF' OR export_format IS NOT NULL);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'atithi_product_v1' AND t.relname = 'finance_control_proposals'
      AND c.conname = 'fk_finance_control_proposals_subject'
  ) THEN
    ALTER TABLE atithi_product_v1.finance_control_proposals
      ADD CONSTRAINT fk_finance_control_proposals_subject
      FOREIGN KEY (tenant_id, subject_user_id)
      REFERENCES atithi_product_v1.users (tenant_id, id)
      ON DELETE RESTRICT;
  END IF;
END $$;


CREATE INDEX IF NOT EXISTS idx_finance_control_proposals_tenant_created_id
  ON atithi_product_v1.finance_control_proposals (tenant_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_finance_control_proposals_tenant_period_created
  ON atithi_product_v1.finance_control_proposals (tenant_id, period_month, created_at DESC, id DESC);

-- Partial unique index: at most one OPEN period governance proposal per (tenant_id, period_month, proposal_kind)
CREATE UNIQUE INDEX IF NOT EXISTS uq_finance_control_proposals_open_period
  ON atithi_product_v1.finance_control_proposals (tenant_id, period_month, proposal_kind)
  WHERE resolution_state = 'OPEN' AND proposal_kind IN ('PERIOD_CLOSE', 'PERIOD_REOPEN');

DROP TRIGGER IF EXISTS trg_finance_control_proposals_immutable
  ON atithi_product_v1.finance_control_proposals;
CREATE TRIGGER trg_finance_control_proposals_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.finance_control_proposals
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_finance_control_proposals_no_truncate
  ON atithi_product_v1.finance_control_proposals;
CREATE TRIGGER trg_finance_control_proposals_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.finance_control_proposals
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

ALTER TABLE atithi_product_v1.finance_control_proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.finance_control_proposals FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.finance_control_proposals;
CREATE POLICY tenant_isolation ON atithi_product_v1.finance_control_proposals
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

REVOKE ALL ON TABLE atithi_product_v1.finance_control_proposals FROM PUBLIC;

-- ============================================================================
-- 2. `finance_period_events` (DRAFT -> RECONCILED -> PROPOSED -> CLOSED -> REOPENED)
-- ============================================================================
CREATE TABLE IF NOT EXISTS atithi_product_v1.finance_period_events (
  tenant_id           UUID NOT NULL,
  id                  UUID NOT NULL DEFAULT gen_random_uuid(),
  fy_code             TEXT NOT NULL CHECK (fy_code::text COLLATE "C" ~ '^[0-9]{2}-[0-9]{2}$'),
  period_month        TEXT NOT NULL CHECK (period_month::text COLLATE "C" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  from_state          TEXT NULL CHECK (
    from_state IS NULL OR from_state IN ('DRAFT', 'RECONCILED', 'PROPOSED', 'CLOSED', 'REOPENED')
  ),
  to_state            TEXT NOT NULL CHECK (
    to_state IN ('DRAFT', 'RECONCILED', 'PROPOSED', 'CLOSED', 'REOPENED')
  ),
  proposal_id         UUID NULL,
  maker_user_id       UUID NULL,
  actor_user_id       UUID NOT NULL,
  mfa_grant_id        TEXT NULL CHECK (
    mfa_grant_id IS NULL
    OR (char_length(btrim(mfa_grant_id)) BETWEEN 8 AND 128 AND mfa_grant_id !~ E'[\\r\\n\\t]')
  ),
  reconciliation_sha256 TEXT NOT NULL CHECK (reconciliation_sha256 ~ '^[0-9a-f]{64}$'),
  reason              TEXT NOT NULL CHECK (
    char_length(btrim(reason)) BETWEEN 5 AND 240
    AND reason !~ E'[\\r\\n\\t]'
  ),
  idempotency_key     TEXT NOT NULL CHECK (
    char_length(btrim(idempotency_key)) BETWEEN 4 AND 128
    AND idempotency_key !~ E'[\\r\\n\\t]'
  ),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT uq_finance_period_events_idem
    UNIQUE (tenant_id, idempotency_key),
  CONSTRAINT chk_finance_period_events_no_self
    CHECK (maker_user_id IS NULL OR maker_user_id <> actor_user_id),
  CONSTRAINT chk_finance_period_events_mfa_maker
    CHECK (
      (to_state NOT IN ('CLOSED', 'REOPENED'))
      OR (proposal_id IS NOT NULL AND maker_user_id IS NOT NULL AND mfa_grant_id IS NOT NULL)
    ),
  CONSTRAINT fk_finance_period_events_proposal
    FOREIGN KEY (tenant_id, proposal_id)
    REFERENCES atithi_product_v1.finance_control_proposals (tenant_id, id)
    ON DELETE RESTRICT,
  CONSTRAINT fk_finance_period_events_maker
    FOREIGN KEY (tenant_id, maker_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
    ON DELETE RESTRICT,
  CONSTRAINT fk_finance_period_events_actor
    FOREIGN KEY (tenant_id, actor_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
    ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_finance_period_events_tenant_period_created
  ON atithi_product_v1.finance_period_events (tenant_id, period_month, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_finance_period_events_tenant_created
  ON atithi_product_v1.finance_period_events (tenant_id, created_at DESC, id DESC);

-- State-transition & Maker != Checker trigger: DRAFT -> RECONCILED -> PROPOSED -> CLOSED -> REOPENED
CREATE OR REPLACE FUNCTION atithi_product_v1.guard_finance_period_transition()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = atithi_product_v1, pg_temp
AS $$
DECLARE
  v_prev_state TEXT;
  v_maker UUID;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.tenant_id::text || ':period:' || NEW.period_month, 0));

  SELECT e.to_state
    INTO v_prev_state
    FROM atithi_product_v1.finance_period_events e
   WHERE e.tenant_id = NEW.tenant_id
     AND e.period_month = NEW.period_month
   ORDER BY e.created_at DESC, e.id DESC
   LIMIT 1;

  IF v_prev_state IS NULL THEN
    IF NEW.from_state IS NOT NULL OR NEW.to_state <> 'DRAFT' THEN
      RAISE EXCEPTION 'INVALID_PERIOD_TRANSITION: initial state must be DRAFT' USING ERRCODE = '23514';
    END IF;
  ELSE
    IF NEW.from_state IS DISTINCT FROM v_prev_state THEN
      RAISE EXCEPTION 'INVALID_PERIOD_TRANSITION: stale from_state' USING ERRCODE = '23514';
    END IF;

    IF v_prev_state = 'DRAFT' AND NEW.to_state <> 'RECONCILED' THEN
      RAISE EXCEPTION 'INVALID_PERIOD_TRANSITION: DRAFT must transition to RECONCILED' USING ERRCODE = '23514';
    ELSIF v_prev_state = 'RECONCILED' AND NEW.to_state <> 'PROPOSED' THEN
      RAISE EXCEPTION 'INVALID_PERIOD_TRANSITION: RECONCILED must transition to PROPOSED' USING ERRCODE = '23514';
    ELSIF v_prev_state = 'PROPOSED' AND NEW.to_state NOT IN ('CLOSED', 'RECONCILED') THEN
      RAISE EXCEPTION 'INVALID_PERIOD_TRANSITION: PROPOSED must transition to CLOSED or RECONCILED' USING ERRCODE = '23514';
    ELSIF v_prev_state = 'CLOSED' AND NEW.to_state <> 'REOPENED' THEN
      RAISE EXCEPTION 'INVALID_PERIOD_TRANSITION: CLOSED must transition to REOPENED' USING ERRCODE = '23514';
    ELSIF v_prev_state = 'REOPENED' AND NEW.to_state NOT IN ('RECONCILED', 'PROPOSED') THEN
      RAISE EXCEPTION 'INVALID_PERIOD_TRANSITION: REOPENED must transition to RECONCILED or PROPOSED' USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW.to_state IN ('CLOSED', 'REOPENED') THEN
    SELECT p.maker_user_id
      INTO v_maker
      FROM atithi_product_v1.finance_control_proposals p
     WHERE p.tenant_id = NEW.tenant_id
       AND p.id = NEW.proposal_id;

    IF v_maker IS NULL THEN
      RAISE EXCEPTION 'FINANCE_PROPOSAL_NOT_FOUND' USING ERRCODE = '23503';
    END IF;
    IF v_maker = NEW.actor_user_id THEN
      RAISE EXCEPTION 'SELF_APPROVAL_FORBIDDEN: maker cannot decide own finance period proposal'
        USING ERRCODE = '42501';
    END IF;
    NEW.maker_user_id := v_maker;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_finance_period_events_transition
  ON atithi_product_v1.finance_period_events;
CREATE TRIGGER trg_finance_period_events_transition
  BEFORE INSERT ON atithi_product_v1.finance_period_events
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.guard_finance_period_transition();

DROP TRIGGER IF EXISTS trg_finance_period_events_immutable
  ON atithi_product_v1.finance_period_events;
CREATE TRIGGER trg_finance_period_events_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.finance_period_events
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_finance_period_events_no_truncate
  ON atithi_product_v1.finance_period_events;
CREATE TRIGGER trg_finance_period_events_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.finance_period_events
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

ALTER TABLE atithi_product_v1.finance_period_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.finance_period_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.finance_period_events;
CREATE POLICY tenant_isolation ON atithi_product_v1.finance_period_events
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

REVOKE ALL ON TABLE atithi_product_v1.finance_period_events FROM PUBLIC;

-- ============================================================================
-- 3. `finance_reconciliation_lines` (append-only reconciliation line ledger)
-- ============================================================================
CREATE TABLE IF NOT EXISTS atithi_product_v1.finance_reconciliation_lines (
  tenant_id           UUID NOT NULL,
  id                  UUID NOT NULL DEFAULT gen_random_uuid(),
  fy_code             TEXT NOT NULL CHECK (fy_code::text COLLATE "C" ~ '^[0-9]{2}-[0-9]{2}$'),
  period_month        TEXT NOT NULL CHECK (period_month::text COLLATE "C" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  period_event_id     UUID NULL,
  invoice_id          UUID NULL,
  booking_id          UUID NULL,
  line_kind           TEXT NOT NULL CHECK (
    line_kind IN ('INVOICE_MATCH', 'ADJUSTMENT_NET', 'PAYOUT_MATCH', 'VARIANCE')
  ),
  expected_paise      BIGINT NOT NULL CHECK (expected_paise >= 0),
  recorded_paise      BIGINT NOT NULL CHECK (recorded_paise >= 0),
  variance_paise      BIGINT NOT NULL CHECK (variance_paise = recorded_paise - expected_paise),
  match_status        TEXT NOT NULL CHECK (match_status IN ('MATCHED', 'VARIANCE_OPEN', 'VARIANCE_WAIVED')),
  worker_fee_paise    BIGINT NOT NULL DEFAULT 0 CHECK (worker_fee_paise = 0),
  recorded_by_user_id UUID NOT NULL,
  line_sha256         TEXT NOT NULL CHECK (line_sha256 ~ '^[0-9a-f]{64}$'),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT fk_finance_recon_lines_period_event
    FOREIGN KEY (tenant_id, period_event_id)
    REFERENCES atithi_product_v1.finance_period_events (tenant_id, id)
    ON DELETE RESTRICT,
  CONSTRAINT fk_finance_recon_lines_invoice
    FOREIGN KEY (tenant_id, invoice_id)
    REFERENCES atithi_product_v1.gst_invoices (tenant_id, id)
    ON DELETE RESTRICT,
  CONSTRAINT fk_finance_recon_lines_booking
    FOREIGN KEY (tenant_id, booking_id)
    REFERENCES atithi_product_v1.bookings (tenant_id, id)
    ON DELETE RESTRICT,
  CONSTRAINT fk_finance_recon_lines_actor
    FOREIGN KEY (tenant_id, recorded_by_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
    ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_finance_reconciliation_lines_tenant_period_created
  ON atithi_product_v1.finance_reconciliation_lines (tenant_id, period_month, created_at DESC, id DESC);

DROP TRIGGER IF EXISTS trg_finance_reconciliation_lines_immutable
  ON atithi_product_v1.finance_reconciliation_lines;
CREATE TRIGGER trg_finance_reconciliation_lines_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.finance_reconciliation_lines
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_finance_reconciliation_lines_no_truncate
  ON atithi_product_v1.finance_reconciliation_lines;
CREATE TRIGGER trg_finance_reconciliation_lines_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.finance_reconciliation_lines
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

ALTER TABLE atithi_product_v1.finance_reconciliation_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.finance_reconciliation_lines FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.finance_reconciliation_lines;
CREATE POLICY tenant_isolation ON atithi_product_v1.finance_reconciliation_lines
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

REVOKE ALL ON TABLE atithi_product_v1.finance_reconciliation_lines FROM PUBLIC;

-- ============================================================================
-- 4. `finance_worker_pay_terms` (Rs. 0 worker fee FOREVER, Direct Bank DBT, ZERO wallet)
-- ============================================================================
CREATE TABLE IF NOT EXISTS atithi_product_v1.finance_worker_pay_terms (
  tenant_id                 UUID NOT NULL,
  id                        UUID NOT NULL DEFAULT gen_random_uuid(),
  worker_id                 UUID NOT NULL,
  booking_id                UUID NULL,
  payout_tracker_id         UUID NULL,
  fy_code                   TEXT NOT NULL CHECK (fy_code::text COLLATE "C" ~ '^[0-9]{2}-[0-9]{2}$'),
  period_month              TEXT NOT NULL CHECK (period_month::text COLLATE "C" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  base_pay_paise            BIGINT NOT NULL CHECK (base_pay_paise >= 0),
  overtime_paise            BIGINT NOT NULL DEFAULT 0 CHECK (overtime_paise >= 0),
  bonus_paise               BIGINT NOT NULL DEFAULT 0 CHECK (bonus_paise >= 0),
  worker_fee_paise          BIGINT NOT NULL DEFAULT 0 CHECK (worker_fee_paise = 0),
  gross_payable_paise       BIGINT NOT NULL CHECK (gross_payable_paise = base_pay_paise + overtime_paise + bonus_paise),
  net_dbt_paise             BIGINT NOT NULL CHECK (net_dbt_paise = gross_payable_paise AND worker_fee_paise = 0),
  settlement_channel        TEXT NOT NULL DEFAULT 'DIRECT_BANK_DBT' CHECK (settlement_channel = 'DIRECT_BANK_DBT'),
  approved_overtime_minutes INTEGER NOT NULL DEFAULT 0 CHECK (approved_overtime_minutes >= 0 AND approved_overtime_minutes <= 1440),
  bank_ref_masked           TEXT NULL CHECK (bank_ref_masked IS NULL OR bank_ref_masked::text COLLATE "C" ~ '^X{2,8}[0-9A-Za-z]{2,6}$'),
  idempotency_key           TEXT NOT NULL CHECK (char_length(btrim(idempotency_key)) BETWEEN 4 AND 128),
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT uq_finance_worker_pay_terms_idem
    UNIQUE (tenant_id, worker_id, idempotency_key),
  CONSTRAINT fk_finance_worker_pay_terms_worker
    FOREIGN KEY (tenant_id, worker_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
    ON DELETE RESTRICT,
  CONSTRAINT fk_finance_worker_pay_terms_booking
    FOREIGN KEY (tenant_id, booking_id)
    REFERENCES atithi_product_v1.bookings (tenant_id, id)
    ON DELETE RESTRICT,
  CONSTRAINT fk_finance_worker_pay_terms_payout_tracker
    FOREIGN KEY (tenant_id, payout_tracker_id)
    REFERENCES atithi_product_v1.worker_payout_trackers (tenant_id, id)
    ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_finance_worker_pay_terms_tenant_worker_created
  ON atithi_product_v1.finance_worker_pay_terms (tenant_id, worker_id, created_at DESC, id DESC);

DROP TRIGGER IF EXISTS trg_finance_worker_pay_terms_immutable
  ON atithi_product_v1.finance_worker_pay_terms;
CREATE TRIGGER trg_finance_worker_pay_terms_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.finance_worker_pay_terms
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_finance_worker_pay_terms_no_truncate
  ON atithi_product_v1.finance_worker_pay_terms;
CREATE TRIGGER trg_finance_worker_pay_terms_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.finance_worker_pay_terms
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

ALTER TABLE atithi_product_v1.finance_worker_pay_terms ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.finance_worker_pay_terms FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.finance_worker_pay_terms;
CREATE POLICY tenant_isolation ON atithi_product_v1.finance_worker_pay_terms
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

REVOKE ALL ON TABLE atithi_product_v1.finance_worker_pay_terms FROM PUBLIC;

-- ============================================================================
-- 5. `finance_tds_entries` (append-only statutory TDS register w/ Maker!=Checker + MFA)
-- ============================================================================
CREATE TABLE IF NOT EXISTS atithi_product_v1.finance_tds_entries (
  tenant_id           UUID NOT NULL,
  id                  UUID NOT NULL DEFAULT gen_random_uuid(),
  fy_code             TEXT NOT NULL CHECK (fy_code::text COLLATE "C" ~ '^[0-9]{2}-[0-9]{2}$'),
  period_month        TEXT NOT NULL CHECK (period_month::text COLLATE "C" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  quarter_code        TEXT NOT NULL CHECK (quarter_code IN ('Q1', 'Q2', 'Q3', 'Q4')),
  section_code        TEXT NOT NULL CHECK (section_code IN ('194C', '194J', '194O', '194H')),
  subject_role        TEXT NOT NULL CHECK (subject_role IN ('AGENCY', 'BUYER')),
  subject_user_id     UUID NOT NULL,
  tax_ref_masked      TEXT NOT NULL CONSTRAINT chk_finance_tds_entries_tax_ref_masked CHECK (
    tax_ref_masked::text COLLATE "C" ~ '^[A-Za-z0-9X*-]{4,20}$'
    AND tax_ref_masked !~* '^[A-Z]{5}[0-9]{4}[A-Z]$'
    AND tax_ref_masked !~* '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'
    AND tax_ref_masked !~ '^\*{4}0{4}$'
  ),
  gross_paise         BIGINT NOT NULL CHECK (gross_paise >= 0),
  tds_rate_bps        INTEGER NOT NULL CHECK (tds_rate_bps BETWEEN 0 AND 3000),
  tds_paise           BIGINT NOT NULL CHECK (tds_paise >= 0 AND tds_paise <= gross_paise),
  net_after_tds_paise BIGINT NOT NULL CHECK (net_after_tds_paise = gross_paise - tds_paise),
  worker_fee_paise    BIGINT NOT NULL DEFAULT 0 CHECK (worker_fee_paise = 0),
  proposal_id         UUID NOT NULL,
  maker_user_id       UUID NOT NULL,
  checker_user_id     UUID NOT NULL,
  mfa_grant_id        TEXT NOT NULL CHECK (
    char_length(btrim(mfa_grant_id)) BETWEEN 8 AND 128
    AND mfa_grant_id !~ E'[\\r\\n\\t]'
  ),
  challan_status      TEXT NOT NULL DEFAULT 'ACCRUED' CHECK (
    challan_status IN ('ACCRUED', 'CHALLAN_PENDING', 'DEPOSITED_MANUAL_ATTESTED')
  ),
  idempotency_key     TEXT NOT NULL CHECK (char_length(btrim(idempotency_key)) BETWEEN 4 AND 128),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT uq_finance_tds_entries_idem
    UNIQUE (tenant_id, idempotency_key),
  CONSTRAINT chk_finance_tds_entries_no_self
    CHECK (maker_user_id <> checker_user_id),
  CONSTRAINT chk_finance_tds_entries_math
    CHECK (tds_paise = (gross_paise * tds_rate_bps) / 10000),
  CONSTRAINT fk_finance_tds_entries_subject
    FOREIGN KEY (tenant_id, subject_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
    ON DELETE RESTRICT,
  CONSTRAINT fk_finance_tds_entries_proposal
    FOREIGN KEY (tenant_id, proposal_id)
    REFERENCES atithi_product_v1.finance_control_proposals (tenant_id, id)
    ON DELETE RESTRICT,
  CONSTRAINT fk_finance_tds_entries_maker
    FOREIGN KEY (tenant_id, maker_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
    ON DELETE RESTRICT,
  CONSTRAINT fk_finance_tds_entries_checker
    FOREIGN KEY (tenant_id, checker_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
    ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_finance_tds_entries_tenant_period_created
  ON atithi_product_v1.finance_tds_entries (tenant_id, fy_code, quarter_code, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_finance_tds_entries_tenant_subject_created
  ON atithi_product_v1.finance_tds_entries (tenant_id, subject_user_id, created_at DESC, id DESC);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'atithi_product_v1' AND t.relname = 'finance_tds_entries'
      AND c.conname = 'chk_finance_tds_entries_tax_ref_no_raw_pan'
  ) THEN
    ALTER TABLE atithi_product_v1.finance_tds_entries
      ADD CONSTRAINT chk_finance_tds_entries_tax_ref_no_raw_pan
      CHECK (
        tax_ref_masked !~* '^[A-Z]{5}[0-9]{4}[A-Z]$'
        AND tax_ref_masked !~* '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'
        AND tax_ref_masked !~ '^\*{4}0{4}$'
      );
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'atithi_product_v1' AND t.relname = 'finance_tds_entries'
      AND c.conname = 'chk_finance_tds_entries_math'
  ) THEN
    ALTER TABLE atithi_product_v1.finance_tds_entries
      ADD CONSTRAINT chk_finance_tds_entries_math
      CHECK (tds_paise = (gross_paise * tds_rate_bps) / 10000);
  END IF;
END $$;

DROP TRIGGER IF EXISTS trg_finance_tds_entries_immutable
  ON atithi_product_v1.finance_tds_entries;
CREATE TRIGGER trg_finance_tds_entries_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.finance_tds_entries
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_finance_tds_entries_no_truncate
  ON atithi_product_v1.finance_tds_entries;
CREATE TRIGGER trg_finance_tds_entries_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.finance_tds_entries
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

ALTER TABLE atithi_product_v1.finance_tds_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.finance_tds_entries FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.finance_tds_entries;
CREATE POLICY tenant_isolation ON atithi_product_v1.finance_tds_entries
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

REVOKE ALL ON TABLE atithi_product_v1.finance_tds_entries FROM PUBLIC;

-- ============================================================================
-- 6. `finance_export_artifacts` (append-only SHA-256 export registry)
-- ============================================================================
CREATE TABLE IF NOT EXISTS atithi_product_v1.finance_export_artifacts (
  tenant_id           UUID NOT NULL,
  id                  UUID NOT NULL DEFAULT gen_random_uuid(),
  fy_code             TEXT NOT NULL CHECK (fy_code::text COLLATE "C" ~ '^[0-9]{2}-[0-9]{2}$'),
  period_month        TEXT NOT NULL CHECK (period_month::text COLLATE "C" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  export_format       TEXT NOT NULL CHECK (
    export_format IN ('GST_DRAFT_PDF', 'TALLY_CSV', 'TALLY_XML', 'TDS_CSV')
  ),
  scope_role          TEXT NOT NULL CHECK (scope_role IN ('ADMIN', 'BUYER', 'AGENCY')),
  scope_user_id       UUID NULL,
  row_count           INTEGER NOT NULL CHECK (row_count >= 0),
  total_taxable_paise BIGINT NOT NULL CHECK (total_taxable_paise >= 0),
  total_gst_paise     BIGINT NOT NULL CHECK (total_gst_paise >= 0),
  artifact_sha256     TEXT NOT NULL CHECK (artifact_sha256 ~ '^[0-9a-f]{64}$'),
  proposal_id         UUID NULL,
  maker_user_id       UUID NULL,
  actor_user_id       UUID NOT NULL,
  mfa_grant_id        TEXT NULL CHECK (
    mfa_grant_id IS NULL
    OR (char_length(btrim(mfa_grant_id)) BETWEEN 8 AND 128 AND mfa_grant_id !~ E'[\\r\\n\\t]')
  ),
  watermark_text      TEXT NOT NULL CHECK (
    char_length(btrim(watermark_text)) BETWEEN 3 AND 120
    AND watermark_text !~ E'[\\r\\n\\t]'
    AND watermark_text !~* 'CA[_ ]APPROVED'
  ),
  idempotency_key     TEXT NOT NULL CHECK (char_length(btrim(idempotency_key)) BETWEEN 4 AND 128),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT uq_finance_export_artifacts_idem
    UNIQUE (tenant_id, actor_user_id, idempotency_key),
  CONSTRAINT chk_finance_export_artifacts_no_self
    CHECK (maker_user_id IS NULL OR maker_user_id <> actor_user_id),
  CONSTRAINT chk_finance_export_artifacts_proposal_evidence
    CHECK (proposal_id IS NULL OR (maker_user_id IS NOT NULL AND mfa_grant_id IS NOT NULL)),
  CONSTRAINT fk_finance_export_artifacts_scope_user
    FOREIGN KEY (tenant_id, scope_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
    ON DELETE RESTRICT,
  CONSTRAINT fk_finance_export_artifacts_proposal
    FOREIGN KEY (tenant_id, proposal_id)
    REFERENCES atithi_product_v1.finance_control_proposals (tenant_id, id)
    ON DELETE RESTRICT,
  CONSTRAINT fk_finance_export_artifacts_maker
    FOREIGN KEY (tenant_id, maker_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
    ON DELETE RESTRICT,
  CONSTRAINT fk_finance_export_artifacts_actor
    FOREIGN KEY (tenant_id, actor_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
    ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_finance_export_artifacts_tenant_created
  ON atithi_product_v1.finance_export_artifacts (tenant_id, created_at DESC, id DESC);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'atithi_product_v1' AND t.relname = 'finance_export_artifacts'
      AND c.conname = 'chk_finance_export_artifacts_proposal_evidence'
  ) THEN
    ALTER TABLE atithi_product_v1.finance_export_artifacts
      ADD CONSTRAINT chk_finance_export_artifacts_proposal_evidence
      CHECK (proposal_id IS NULL OR (maker_user_id IS NOT NULL AND mfa_grant_id IS NOT NULL));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'atithi_product_v1' AND t.relname = 'finance_export_artifacts'
      AND c.conname = 'chk_finance_export_artifacts_watermark_no_ca'
  ) THEN
    ALTER TABLE atithi_product_v1.finance_export_artifacts
      ADD CONSTRAINT chk_finance_export_artifacts_watermark_no_ca
      CHECK (watermark_text !~* 'CA[_ ]APPROVED');
  END IF;
END $$;

DROP TRIGGER IF EXISTS trg_finance_export_artifacts_immutable
  ON atithi_product_v1.finance_export_artifacts;
CREATE TRIGGER trg_finance_export_artifacts_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.finance_export_artifacts
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_finance_export_artifacts_no_truncate
  ON atithi_product_v1.finance_export_artifacts;
CREATE TRIGGER trg_finance_export_artifacts_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.finance_export_artifacts
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

ALTER TABLE atithi_product_v1.finance_export_artifacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.finance_export_artifacts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.finance_export_artifacts;
CREATE POLICY tenant_isolation ON atithi_product_v1.finance_export_artifacts
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

REVOKE ALL ON TABLE atithi_product_v1.finance_export_artifacts FROM PUBLIC;

-- ============================================================================
-- 7. Extend `unified_approval_decisions` kind CHECK via `pg_constraint` lookup
-- ============================================================================
DO $$
DECLARE
  v_conname TEXT;
  v_has_finance BOOLEAN := false;
BEGIN
  SELECT EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'atithi_product_v1'
       AND t.relname = 'unified_approval_decisions'
       AND c.conname = 'chk_unified_approval_decisions_kind'
       AND pg_get_constraintdef(c.oid) ~ 'FINANCE_CONTROL'
  ) INTO v_has_finance;

  IF NOT v_has_finance THEN
    FOR v_conname IN
      SELECT c.conname
        FROM pg_constraint c
        JOIN pg_class t ON t.oid = c.conrelid
        JOIN pg_namespace n ON n.oid = t.relnamespace
       WHERE n.nspname = 'atithi_product_v1'
         AND t.relname = 'unified_approval_decisions'
         AND c.contype = 'c'
         AND pg_get_constraintdef(c.oid) ~ '\mkind\M'
         AND pg_get_constraintdef(c.oid) ~ 'BOOKING_CORRECTION'
    LOOP
      EXECUTE format('ALTER TABLE atithi_product_v1.unified_approval_decisions DROP CONSTRAINT %I', v_conname);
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
          'FINANCE_CONTROL'
        )
      );
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_unified_approval_decisions_finance_control_target
  ON atithi_product_v1.unified_approval_decisions (tenant_id, target_id)
  WHERE kind = 'FINANCE_CONTROL';

-- ============================================================================
-- 8. Least-privilege `app_runtime` grants (SELECT, INSERT ONLY; zero UPDATE/DELETE/TRUNCATE)
-- ============================================================================
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT USAGE ON SCHEMA atithi_product_v1 TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.require_tenant_id() TO app_runtime;

    REVOKE ALL ON TABLE
      atithi_product_v1.finance_control_proposals,
      atithi_product_v1.finance_period_events,
      atithi_product_v1.finance_reconciliation_lines,
      atithi_product_v1.finance_worker_pay_terms,
      atithi_product_v1.finance_tds_entries,
      atithi_product_v1.finance_export_artifacts
    FROM app_runtime;

    GRANT SELECT, INSERT ON TABLE
      atithi_product_v1.finance_control_proposals,
      atithi_product_v1.finance_period_events,
      atithi_product_v1.finance_reconciliation_lines,
      atithi_product_v1.finance_worker_pay_terms,
      atithi_product_v1.finance_tds_entries,
      atithi_product_v1.finance_export_artifacts
    TO app_runtime;

    REVOKE UPDATE, DELETE, TRUNCATE ON TABLE
      atithi_product_v1.finance_control_proposals,
      atithi_product_v1.finance_period_events,
      atithi_product_v1.finance_reconciliation_lines,
      atithi_product_v1.finance_worker_pay_terms,
      atithi_product_v1.finance_tds_entries,
      atithi_product_v1.finance_export_artifacts
    FROM app_runtime;
  END IF;
END $$;

COMMIT;
