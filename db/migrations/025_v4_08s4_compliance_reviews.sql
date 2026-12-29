-- AtithiOps V14.89 — Wave V4-08S.4: Append-only Maker!=Checker Compliance Reviews
-- Additive migration in schema `atithi_product_v1`:
--   1. Adds nullable `submitted_by_user_id UUID` + composite tenant FK to `agency_compliance_docs`
--   2. Ensures `UNIQUE (tenant_id, id)` on `agency_compliance_docs` for composite FK integrity
--   3. Creates append-only `agency_compliance_doc_reviews` table (ENABLE + FORCE ROW LEVEL SECURITY)
--   4. Grants `app_runtime` least-privilege `SELECT, INSERT` ONLY (NO UPDATE/DELETE/TRUNCATE)
--
-- Keeps all prior migrations (001..024) and `atithi_v14` 100% untouched.
-- Reuses canonical `atithi_product_v1.require_tenant_id()` and `atithi_product_v1.deny_row_mutation()`.
-- Fully idempotent (safe to apply repeatedly).

BEGIN;

CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

-- 1. Track submitting actor alongside agency_user_id for Maker != Checker verification
ALTER TABLE atithi_product_v1.agency_compliance_docs
  ADD COLUMN IF NOT EXISTS submitted_by_user_id UUID NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'fk_agency_compliance_docs_submitter'
      AND conrelid = 'atithi_product_v1.agency_compliance_docs'::regclass
  ) THEN
    ALTER TABLE atithi_product_v1.agency_compliance_docs
      ADD CONSTRAINT fk_agency_compliance_docs_submitter
      FOREIGN KEY (tenant_id, submitted_by_user_id)
      REFERENCES atithi_product_v1.users (tenant_id, id);
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'uq_agency_compliance_docs_tenant_id'
      AND conrelid = 'atithi_product_v1.agency_compliance_docs'::regclass
  ) THEN
    ALTER TABLE atithi_product_v1.agency_compliance_docs
      ADD CONSTRAINT uq_agency_compliance_docs_tenant_id
      UNIQUE (tenant_id, id);
  END IF;
END $$;

-- 2. Append-only compliance document review ledger (Maker != Checker)
CREATE TABLE IF NOT EXISTS atithi_product_v1.agency_compliance_doc_reviews (
  tenant_id        UUID NOT NULL,
  id               UUID NOT NULL DEFAULT gen_random_uuid(),
  doc_id           UUID NOT NULL,
  decision         TEXT NOT NULL CHECK (decision IN ('VERIFIED', 'REJECTED')),
  reviewer_user_id UUID NOT NULL,
  review_note      TEXT NULL CHECK (review_note IS NULL OR char_length(btrim(review_note)) <= 500),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT fk_agency_compliance_doc_reviews_doc
    FOREIGN KEY (tenant_id, doc_id)
    REFERENCES atithi_product_v1.agency_compliance_docs (tenant_id, id),
  CONSTRAINT fk_agency_compliance_doc_reviews_reviewer
    FOREIGN KEY (tenant_id, reviewer_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_agency_compliance_doc_reviews_tenant_doc_created
  ON atithi_product_v1.agency_compliance_doc_reviews (tenant_id, doc_id, created_at DESC, id DESC);

-- Strictly append-only triggers (mirroring marketplace_audit_log)
DROP TRIGGER IF EXISTS trg_agency_compliance_doc_reviews_immutable
  ON atithi_product_v1.agency_compliance_doc_reviews;
CREATE TRIGGER trg_agency_compliance_doc_reviews_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.agency_compliance_doc_reviews
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_agency_compliance_doc_reviews_no_truncate
  ON atithi_product_v1.agency_compliance_doc_reviews;
CREATE TRIGGER trg_agency_compliance_doc_reviews_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.agency_compliance_doc_reviews
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

-- Enforce ENABLE + FORCE ROW LEVEL SECURITY scoped to `app.tenant_id`
ALTER TABLE atithi_product_v1.agency_compliance_doc_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.agency_compliance_doc_reviews FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.agency_compliance_doc_reviews;
CREATE POLICY tenant_isolation ON atithi_product_v1.agency_compliance_doc_reviews
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

-- Least-privilege grants for `app_runtime`: SELECT, INSERT ONLY (append-only)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT USAGE ON SCHEMA atithi_product_v1 TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.require_tenant_id() TO app_runtime;
    GRANT SELECT, INSERT ON atithi_product_v1.agency_compliance_doc_reviews TO app_runtime;
    REVOKE UPDATE, DELETE, TRUNCATE ON atithi_product_v1.agency_compliance_doc_reviews FROM app_runtime;
  END IF;
END $$;

COMMIT;
