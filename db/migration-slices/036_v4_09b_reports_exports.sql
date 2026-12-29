-- AtithiOps V15.10 — Wave V4-09B: Reports, Analytics & Safe Exports Migration Slice
-- Double-apply idempotent migration in schema `atithi_product_v1`:
--   1. `saved_report_revisions`
--   2. `report_schedule_revisions`
--   3. `report_export_jobs`
--   4. `report_export_events`
--   5. `report_source_events`
--
-- Security & Compliance Guarantees:
--   - ENABLE ROW LEVEL SECURITY + FORCE ROW LEVEL SECURITY scoped to `atithi_product_v1.require_tenant_id()`
--   - Reuses canonical `atithi_product_v1.require_tenant_id()` & `atithi_product_v1.deny_row_mutation()`
--   - Append-only immutability triggers on UPDATE/DELETE (FOR EACH ROW) AND TRUNCATE (FOR EACH STATEMENT)
--   - Least-privilege `app_runtime` grants: SELECT + INSERT only (REVOKE UPDATE, DELETE, TRUNCATE)
--   - Zero raw PII, phone, email, Aadhaar, PAN, GPS, bank account, or worker wallet columns
--   - M3 k >= 5 anonymity minimum & band-only suppression enforced at schema CHECK layer

BEGIN;

CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

-- ============================================================================
-- 1. `saved_report_revisions`
-- ============================================================================
CREATE TABLE IF NOT EXISTS atithi_product_v1.saved_report_revisions (
  tenant_id          UUID NOT NULL,
  id                 UUID NOT NULL DEFAULT gen_random_uuid(),
  report_key         TEXT NOT NULL CHECK (report_key::text COLLATE "C" ~ '^[a-z0-9.-]{4,64}$'),
  surface            TEXT NOT NULL CHECK (surface IN ('ADMIN', 'BUYER', 'AGENCY')),
  revision_no        INT NOT NULL CHECK (revision_no >= 1),
  title              TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 120),
  scope_role         TEXT NOT NULL CHECK (scope_role IN ('ADMIN', 'BUYER', 'AGENCY')),
  window_days        INT NOT NULL CHECK (window_days BETWEEN 1 AND 90),
  k_anonymity_min    INT NOT NULL DEFAULT 5 CHECK (k_anonymity_min >= 5),
  suppression_mode   TEXT NOT NULL DEFAULT 'BAND_ONLY' CHECK (suppression_mode = 'BAND_ONLY'),
  filter_summary     JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by_user_id UUID NOT NULL,
  idempotency_key    TEXT NOT NULL CHECK (char_length(btrim(idempotency_key)) BETWEEN 1 AND 128),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT uq_saved_report_revisions_seq
    UNIQUE (tenant_id, report_key, created_by_user_id, revision_no),
  CONSTRAINT uq_saved_report_revisions_idem
    UNIQUE (tenant_id, created_by_user_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_saved_report_revisions_keyset
  ON atithi_product_v1.saved_report_revisions (tenant_id, surface, created_at DESC, id DESC);

DROP TRIGGER IF EXISTS trg_saved_report_revisions_immutable ON atithi_product_v1.saved_report_revisions;
CREATE TRIGGER trg_saved_report_revisions_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.saved_report_revisions
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_saved_report_revisions_no_truncate ON atithi_product_v1.saved_report_revisions;
CREATE TRIGGER trg_saved_report_revisions_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.saved_report_revisions
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

ALTER TABLE atithi_product_v1.saved_report_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.saved_report_revisions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.saved_report_revisions;
CREATE POLICY tenant_isolation ON atithi_product_v1.saved_report_revisions
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

REVOKE ALL ON TABLE atithi_product_v1.saved_report_revisions FROM PUBLIC;

-- ============================================================================
-- 2. `report_schedule_revisions`
-- ============================================================================
CREATE TABLE IF NOT EXISTS atithi_product_v1.report_schedule_revisions (
  tenant_id          UUID NOT NULL,
  id                 UUID NOT NULL DEFAULT gen_random_uuid(),
  schedule_ref       TEXT NOT NULL CHECK (schedule_ref::text COLLATE "C" ~ '^RPT-SCH-[A-Z0-9-]{4,32}$'),
  report_key         TEXT NOT NULL CHECK (report_key::text COLLATE "C" ~ '^[a-z0-9.-]{4,64}$'),
  surface            TEXT NOT NULL CHECK (surface IN ('ADMIN', 'BUYER', 'AGENCY')),
  cadence            TEXT NOT NULL CHECK (cadence IN ('DAILY', 'WEEKLY', 'MONTHLY')),
  export_format      TEXT NOT NULL CHECK (export_format IN ('CSV', 'JSON_SUMMARY')),
  window_days        INT NOT NULL CHECK (window_days BETWEEN 1 AND 90),
  k_anonymity_min    INT NOT NULL DEFAULT 5 CHECK (k_anonymity_min >= 5),
  is_active          BOOLEAN NOT NULL DEFAULT true,
  revision_no        INT NOT NULL CHECK (revision_no >= 1),
  created_by_user_id UUID NOT NULL,
  idempotency_key    TEXT NOT NULL CHECK (char_length(btrim(idempotency_key)) BETWEEN 1 AND 128),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT uq_report_schedule_revisions_seq
    UNIQUE (tenant_id, schedule_ref, revision_no),
  CONSTRAINT uq_report_schedule_revisions_idem
    UNIQUE (tenant_id, created_by_user_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_report_schedule_revisions_keyset
  ON atithi_product_v1.report_schedule_revisions (tenant_id, surface, created_at DESC, id DESC);

DROP TRIGGER IF EXISTS trg_report_schedule_revisions_immutable ON atithi_product_v1.report_schedule_revisions;
CREATE TRIGGER trg_report_schedule_revisions_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.report_schedule_revisions
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_report_schedule_revisions_no_truncate ON atithi_product_v1.report_schedule_revisions;
CREATE TRIGGER trg_report_schedule_revisions_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.report_schedule_revisions
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

ALTER TABLE atithi_product_v1.report_schedule_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.report_schedule_revisions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.report_schedule_revisions;
CREATE POLICY tenant_isolation ON atithi_product_v1.report_schedule_revisions
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

REVOKE ALL ON TABLE atithi_product_v1.report_schedule_revisions FROM PUBLIC;

-- ============================================================================
-- 3. `report_export_jobs`
-- ============================================================================
CREATE TABLE IF NOT EXISTS atithi_product_v1.report_export_jobs (
  tenant_id               UUID NOT NULL,
  id                      UUID NOT NULL DEFAULT gen_random_uuid(),
  export_ref              TEXT NOT NULL CHECK (export_ref::text COLLATE "C" ~ '^RPT-EXP-[A-Z0-9-]{4,32}$'),
  report_key              TEXT NOT NULL CHECK (report_key::text COLLATE "C" ~ '^[a-z0-9.-]{4,64}$'),
  surface                 TEXT NOT NULL CHECK (surface IN ('ADMIN', 'BUYER', 'AGENCY')),
  export_format           TEXT NOT NULL CHECK (export_format IN ('CSV', 'JSON_SUMMARY')),
  window_days             INT NOT NULL CHECK (window_days BETWEEN 1 AND 90),
  k_anonymity_min         INT NOT NULL DEFAULT 5 CHECK (k_anonymity_min >= 5),
  suppression_mode        TEXT NOT NULL DEFAULT 'BAND_ONLY' CHECK (suppression_mode = 'BAND_ONLY'),
  row_count               INT NOT NULL DEFAULT 0 CHECK (row_count >= 0),
  suppressed_bucket_count INT NOT NULL DEFAULT 0 CHECK (suppressed_bucket_count >= 0),
  unknown_bucket_count    INT NOT NULL DEFAULT 0 CHECK (unknown_bucket_count >= 0),
  digest_sha256           TEXT NOT NULL CHECK (digest_sha256 ~ '^[0-9a-f]{64}$'),
  frozen_csv_body         TEXT NULL,
  requested_by_user_id    UUID NOT NULL,
  requested_by_role       TEXT NOT NULL CHECK (requested_by_role IN ('ADMIN', 'BUYER', 'AGENCY')),
  idempotency_key         TEXT NOT NULL CHECK (char_length(btrim(idempotency_key)) BETWEEN 1 AND 128),
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT uq_report_export_jobs_ref
    UNIQUE (tenant_id, export_ref),
  CONSTRAINT uq_report_export_jobs_idem
    UNIQUE (tenant_id, requested_by_user_id, idempotency_key)
);

-- Upgrade pre-existing report_export_jobs tables idempotently on double-apply
DO $$
BEGIN
  IF to_regclass('atithi_product_v1.report_export_jobs') IS NOT NULL THEN
    ALTER TABLE atithi_product_v1.report_export_jobs
      ADD COLUMN IF NOT EXISTS frozen_csv_body TEXT NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_report_export_jobs_keyset
  ON atithi_product_v1.report_export_jobs (tenant_id, surface, created_at DESC, id DESC);

DROP TRIGGER IF EXISTS trg_report_export_jobs_immutable ON atithi_product_v1.report_export_jobs;
CREATE TRIGGER trg_report_export_jobs_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.report_export_jobs
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_report_export_jobs_no_truncate ON atithi_product_v1.report_export_jobs;
CREATE TRIGGER trg_report_export_jobs_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.report_export_jobs
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

ALTER TABLE atithi_product_v1.report_export_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.report_export_jobs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.report_export_jobs;
CREATE POLICY tenant_isolation ON atithi_product_v1.report_export_jobs
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

REVOKE ALL ON TABLE atithi_product_v1.report_export_jobs FROM PUBLIC;

-- ============================================================================
-- 4. `report_export_events`
-- ============================================================================
CREATE TABLE IF NOT EXISTS atithi_product_v1.report_export_events (
  tenant_id       UUID NOT NULL,
  id              UUID NOT NULL DEFAULT gen_random_uuid(),
  export_job_id   UUID NOT NULL,
  export_ref      TEXT NOT NULL CHECK (export_ref::text COLLATE "C" ~ '^RPT-EXP-[A-Z0-9-]{4,32}$'),
  event_kind      TEXT NOT NULL CHECK (
    event_kind IN ('QUEUED', 'GENERATED', 'DOWNLOADED', 'SUPPRESSED_LOW_N', 'FAILED')
  ),
  actor_user_id   UUID NOT NULL,
  actor_role      TEXT NOT NULL CHECK (actor_role IN ('ADMIN', 'BUYER', 'AGENCY')),
  note_safe       TEXT NULL CHECK (note_safe IS NULL OR char_length(btrim(note_safe)) BETWEEN 1 AND 240),
  idempotency_key TEXT NOT NULL CHECK (char_length(btrim(idempotency_key)) BETWEEN 1 AND 128),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT fk_report_export_events_job
    FOREIGN KEY (tenant_id, export_job_id)
    REFERENCES atithi_product_v1.report_export_jobs (tenant_id, id),
  CONSTRAINT uq_report_export_events_idem
    UNIQUE (tenant_id, actor_user_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_report_export_events_keyset
  ON atithi_product_v1.report_export_events (tenant_id, export_job_id, created_at DESC, id DESC);

DROP TRIGGER IF EXISTS trg_report_export_events_immutable ON atithi_product_v1.report_export_events;
CREATE TRIGGER trg_report_export_events_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.report_export_events
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_report_export_events_no_truncate ON atithi_product_v1.report_export_events;
CREATE TRIGGER trg_report_export_events_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.report_export_events
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

ALTER TABLE atithi_product_v1.report_export_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.report_export_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.report_export_events;
CREATE POLICY tenant_isolation ON atithi_product_v1.report_export_events
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

REVOKE ALL ON TABLE atithi_product_v1.report_export_events FROM PUBLIC;

-- ============================================================================
-- 5. `report_source_events`
-- ============================================================================
CREATE TABLE IF NOT EXISTS atithi_product_v1.report_source_events (
  tenant_id          UUID NOT NULL,
  id                 UUID NOT NULL DEFAULT gen_random_uuid(),
  source_domain      TEXT NOT NULL CHECK (
    source_domain IN (
      'FILL_RATE',
      'ATTENDANCE_SLA',
      'DISPUTE_RATIO',
      'SPEND',
      'ROLE_MIX',
      'OVERTIME',
      'AGENCY_SCORECARD',
      'RELIABILITY_VARIANCE'
    )
  ),
  surface            TEXT NOT NULL CHECK (surface IN ('ADMIN', 'BUYER', 'AGENCY')),
  metric_date        DATE NOT NULL,
  city_code          TEXT NOT NULL CHECK (char_length(btrim(city_code)) BETWEEN 2 AND 16),
  role_tag           TEXT NOT NULL CHECK (char_length(btrim(role_tag)) BETWEEN 2 AND 48),
  bucket_cohort_key  TEXT NOT NULL CHECK (bucket_cohort_key::text COLLATE "C" ~ '^[A-Za-z0-9_.:-]{2,64}$'),
  cohort_size        INT NOT NULL CONSTRAINT chk_report_source_events_cohort_k5 CHECK (cohort_size >= 5),
  metric_numerator   BIGINT NULL CHECK (metric_numerator IS NULL OR metric_numerator >= 0),
  metric_denominator BIGINT NULL CONSTRAINT chk_report_source_events_denom_k5 CHECK (metric_denominator IS NULL OR metric_denominator >= 5),
  amount_paise       BIGINT NULL CHECK (amount_paise IS NULL OR amount_paise >= 0),
  actor_user_id      UUID NOT NULL,
  idempotency_key    TEXT NOT NULL CHECK (char_length(btrim(idempotency_key)) BETWEEN 1 AND 128),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT chk_report_source_events_fraction_bounds CHECK (
    (metric_numerator IS NULL AND metric_denominator IS NULL)
    OR (
      metric_numerator IS NOT NULL
      AND metric_denominator IS NOT NULL
      AND metric_numerator >= 0
      AND metric_denominator >= 5
      AND metric_numerator <= metric_denominator
    )
  ),
  CONSTRAINT uq_report_source_events_idem
    UNIQUE (tenant_id, source_domain, idempotency_key)
);

-- Upgrade pre-existing report_source_events tables idempotently on double-apply
DO $$
BEGIN
  IF to_regclass('atithi_product_v1.report_source_events') IS NOT NULL THEN
    ALTER TABLE atithi_product_v1.report_source_events
      DROP CONSTRAINT IF EXISTS report_source_events_cohort_size_check,
      DROP CONSTRAINT IF EXISTS report_source_events_metric_denominator_check,
      DROP CONSTRAINT IF EXISTS chk_report_source_events_cohort_k5,
      DROP CONSTRAINT IF EXISTS chk_report_source_events_denom_k5,
      DROP CONSTRAINT IF EXISTS chk_report_source_events_fraction_bounds;

    ALTER TABLE atithi_product_v1.report_source_events
      ADD CONSTRAINT chk_report_source_events_cohort_k5 CHECK (cohort_size >= 5),
      ADD CONSTRAINT chk_report_source_events_denom_k5 CHECK (metric_denominator IS NULL OR metric_denominator >= 5),
      ADD CONSTRAINT chk_report_source_events_fraction_bounds CHECK (
        (metric_numerator IS NULL AND metric_denominator IS NULL)
        OR (
          metric_numerator IS NOT NULL
          AND metric_denominator IS NOT NULL
          AND metric_numerator >= 0
          AND metric_denominator >= 5
          AND metric_numerator <= metric_denominator
        )
      );
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_report_source_events_keyset
  ON atithi_product_v1.report_source_events (tenant_id, surface, metric_date DESC, created_at DESC, id DESC);

DROP TRIGGER IF EXISTS trg_report_source_events_immutable ON atithi_product_v1.report_source_events;
CREATE TRIGGER trg_report_source_events_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.report_source_events
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_report_source_events_no_truncate ON atithi_product_v1.report_source_events;
CREATE TRIGGER trg_report_source_events_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.report_source_events
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

ALTER TABLE atithi_product_v1.report_source_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.report_source_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.report_source_events;
CREATE POLICY tenant_isolation ON atithi_product_v1.report_source_events
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

REVOKE ALL ON TABLE atithi_product_v1.report_source_events FROM PUBLIC;

-- ============================================================================
-- Least-privilege `app_runtime` grants under role-existence guard (SELECT+INSERT only)
-- ============================================================================
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT USAGE ON SCHEMA atithi_product_v1 TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.require_tenant_id() TO app_runtime;

    REVOKE ALL ON TABLE
      atithi_product_v1.saved_report_revisions,
      atithi_product_v1.report_schedule_revisions,
      atithi_product_v1.report_export_jobs,
      atithi_product_v1.report_export_events,
      atithi_product_v1.report_source_events
    FROM app_runtime;

    GRANT SELECT, INSERT ON TABLE
      atithi_product_v1.saved_report_revisions,
      atithi_product_v1.report_schedule_revisions,
      atithi_product_v1.report_export_jobs,
      atithi_product_v1.report_export_events,
      atithi_product_v1.report_source_events
    TO app_runtime;

    REVOKE UPDATE, DELETE, TRUNCATE ON TABLE
      atithi_product_v1.saved_report_revisions,
      atithi_product_v1.report_schedule_revisions,
      atithi_product_v1.report_export_jobs,
      atithi_product_v1.report_export_events,
      atithi_product_v1.report_source_events
    FROM app_runtime;
  END IF;
END $$;

COMMIT;
