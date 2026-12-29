-- AtithiOps V15.10 — Wave V4-09C/D-BATCH3: Worker Operations Migration Slice
-- Double-apply idempotent migration in schema `atithi_product_v1`:
--   1. `worker_availability_events`
--   2. `shift_execution_events`
--   3. `worker_qualification_events`
--   4. `support_ticket_events`
--   5. `user_preference_versions`
--
-- Security & Compliance Guarantees:
--   - ENABLE ROW LEVEL SECURITY + FORCE ROW LEVEL SECURITY scoped to `atithi_product_v1.require_tenant_id()`
--   - Reuses canonical `atithi_product_v1.require_tenant_id()` & `atithi_product_v1.deny_row_mutation()`
--   - Append-only immutability triggers on UPDATE/DELETE (FOR EACH ROW) AND TRUNCATE (FOR EACH STATEMENT)
--   - Least-privilege `app_runtime` grants: SELECT + INSERT only (REVOKE UPDATE, DELETE, TRUNCATE)
--   - Zero raw PII, phone, email, Aadhaar, PAN, GPS, latitude, longitude, or bank account columns
--   - Rs. 0 worker fee forever (`fee_paise = 0` enforced on worker support tickets)

BEGIN;

CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

-- ============================================================================
-- 1. `worker_availability_events`
-- ============================================================================
CREATE TABLE IF NOT EXISTS atithi_product_v1.worker_availability_events (
  tenant_id       UUID NOT NULL,
  id              UUID NOT NULL DEFAULT gen_random_uuid(),
  worker_user_id  UUID NOT NULL,
  event_kind      TEXT NOT NULL CHECK (
    event_kind IN ('AVAILABILITY_SLOT', 'REMINDER_PREF', 'CANCELLATION_ACK', 'LATE_ARRIVAL_NOTE', 'SAFE_RETURN_NOTE')
  ),
  shift_date      DATE NULL,
  window_code     TEXT NOT NULL CHECK (
    window_code IN ('MORNING', 'AFTERNOON', 'EVENING', 'NIGHT', 'ANY', 'LATE_SHIFT')
  ),
  city_code       TEXT NOT NULL CHECK (char_length(btrim(city_code)) BETWEEN 2 AND 16),
  is_available    BOOLEAN NOT NULL DEFAULT true,
  safe_note       TEXT NULL CHECK (safe_note IS NULL OR char_length(btrim(safe_note)) BETWEEN 1 AND 240),
  booking_id      UUID NULL,
  idempotency_key TEXT NOT NULL CHECK (char_length(btrim(idempotency_key)) BETWEEN 1 AND 128),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT uq_worker_availability_events_idem
    UNIQUE (tenant_id, worker_user_id, idempotency_key),
  CONSTRAINT chk_worker_availability_safe_note_no_pii CHECK (
    safe_note IS NULL OR (
      safe_note !~ '[6-9][0-9]{9}'
      AND safe_note !~ '(^|[^0-9])(\+?91[- .]?)?[6-9][0-9]{4}[- .][0-9]{5}([^0-9]|$)'
      AND safe_note !~ '(^|[^0-9])[6-9][0-9]{2}[- .][0-9]{3}[- .][0-9]{4}([^0-9]|$)'
      AND safe_note !~ '[0-9]{12}'
      AND safe_note !~ '(^|[^0-9])[0-9]{4}[- ][0-9]{4}[- ][0-9]{4}([^0-9]|$)'
      AND safe_note !~ '[A-Za-z]{5}[0-9]{4}[A-Za-z]'
      AND safe_note !~ '(^|[^0-9.])[+-]?[0-9]{1,3}\.[0-9]{2,}([[:space:]]+|[[:space:]]*[,;/][[:space:]]*)[+-]?[0-9]{1,3}\.[0-9]{2,}'
      AND safe_note !~* '(^|[^a-z])(lat|lng|lon|long|latitude|longitude|gps)[[:space:]]*[:=][[:space:]]*[+-]?[0-9]{1,3}(\.[0-9]+)?'
      AND safe_note !~* '((^|[^a-z0-9])geo:[[:space:]]*[+-]?[0-9]{1,3}(\.[0-9]+)?|[0-9]{1,3}(\.[0-9]+)?[[:space:]]*°([[:space:]]*[0-9]{1,2}(\.[0-9]+)?[''′]?([[:space:]]*[0-9]{1,2}(\.[0-9]+)?["″]?)?)?[[:space:]]*[NSEW]|[0-9]{1,3}[[:space:]]*°[[:space:]]*[0-9]{1,2}[''′]|[NSEW][[:space:]]*[0-9]{1,3}(\.[0-9]+)?[[:space:]]*°)'
    )
  )
);

CREATE INDEX IF NOT EXISTS idx_worker_availability_events_keyset
  ON atithi_product_v1.worker_availability_events (tenant_id, worker_user_id, created_at DESC, id DESC);

DROP TRIGGER IF EXISTS trg_worker_availability_events_immutable ON atithi_product_v1.worker_availability_events;
CREATE TRIGGER trg_worker_availability_events_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.worker_availability_events
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_worker_availability_events_no_truncate ON atithi_product_v1.worker_availability_events;
CREATE TRIGGER trg_worker_availability_events_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.worker_availability_events
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

ALTER TABLE atithi_product_v1.worker_availability_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.worker_availability_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.worker_availability_events;
CREATE POLICY tenant_isolation ON atithi_product_v1.worker_availability_events
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

REVOKE ALL ON TABLE atithi_product_v1.worker_availability_events FROM PUBLIC;

-- ============================================================================
-- 2. `shift_execution_events`
-- ============================================================================
CREATE TABLE IF NOT EXISTS atithi_product_v1.shift_execution_events (
  tenant_id       UUID NOT NULL,
  id              UUID NOT NULL DEFAULT gen_random_uuid(),
  worker_user_id  UUID NOT NULL,
  booking_id      UUID NULL,
  assignment_id   UUID NULL,
  event_kind      TEXT NOT NULL CHECK (
    event_kind IN (
      'REPORTING_ACK',
      'CHECKLIST_DONE',
      'BREAK_START',
      'BREAK_END',
      'SUMMARY_CONFIRM',
      'CAPTAIN_PING',
      'SCAN_OFFLINE_QUEUED',
      'SCAN_FALLBACK_DESK',
      'SCAN_RECEIPT_VIEW'
    )
  ),
  checklist_code  TEXT NULL CHECK (checklist_code IS NULL OR checklist_code::text COLLATE "C" ~ '^[A-Z0-9_.:-]{2,48}$'),
  status_tag      TEXT NOT NULL CHECK (
    status_tag IN ('LOGGED', 'VERIFIED', 'QUEUED', 'ESCALATED', 'ACKNOWLEDGED')
  ),
  coarse_zone     TEXT NULL CHECK (coarse_zone IS NULL OR char_length(btrim(coarse_zone)) BETWEEN 2 AND 64),
  receipt_sha256  TEXT NULL CHECK (receipt_sha256 IS NULL OR receipt_sha256 ~ '^[0-9a-f]{64}$'),
  safe_note       TEXT NULL CHECK (safe_note IS NULL OR char_length(btrim(safe_note)) BETWEEN 1 AND 240),
  idempotency_key TEXT NOT NULL CHECK (char_length(btrim(idempotency_key)) BETWEEN 1 AND 128),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT uq_shift_execution_events_idem
    UNIQUE (tenant_id, worker_user_id, idempotency_key),
  CONSTRAINT chk_shift_execution_coarse_zone_no_pii CHECK (
    coarse_zone IS NULL OR (
      coarse_zone !~ '[6-9][0-9]{9}'
      AND coarse_zone !~ '(^|[^0-9])(\+?91[- .]?)?[6-9][0-9]{4}[- .][0-9]{5}([^0-9]|$)'
      AND coarse_zone !~ '(^|[^0-9])[6-9][0-9]{2}[- .][0-9]{3}[- .][0-9]{4}([^0-9]|$)'
      AND coarse_zone !~ '[0-9]{12}'
      AND coarse_zone !~ '(^|[^0-9])[0-9]{4}[- ][0-9]{4}[- ][0-9]{4}([^0-9]|$)'
      AND coarse_zone !~ '[A-Za-z]{5}[0-9]{4}[A-Za-z]'
      AND coarse_zone !~ '(^|[^0-9.])[+-]?[0-9]{1,3}\.[0-9]{2,}([[:space:]]+|[[:space:]]*[,;/][[:space:]]*)[+-]?[0-9]{1,3}\.[0-9]{2,}'
      AND coarse_zone !~* '(^|[^a-z])(lat|lng|lon|long|latitude|longitude|gps)[[:space:]]*[:=][[:space:]]*[+-]?[0-9]{1,3}(\.[0-9]+)?'
      AND coarse_zone !~* '((^|[^a-z0-9])geo:[[:space:]]*[+-]?[0-9]{1,3}(\.[0-9]+)?|[0-9]{1,3}(\.[0-9]+)?[[:space:]]*°([[:space:]]*[0-9]{1,2}(\.[0-9]+)?[''′]?([[:space:]]*[0-9]{1,2}(\.[0-9]+)?["″]?)?)?[[:space:]]*[NSEW]|[0-9]{1,3}[[:space:]]*°[[:space:]]*[0-9]{1,2}[''′]|[NSEW][[:space:]]*[0-9]{1,3}(\.[0-9]+)?[[:space:]]*°)'
    )
  ),
  CONSTRAINT chk_shift_execution_safe_note_no_pii CHECK (
    safe_note IS NULL OR (
      safe_note !~ '[6-9][0-9]{9}'
      AND safe_note !~ '(^|[^0-9])(\+?91[- .]?)?[6-9][0-9]{4}[- .][0-9]{5}([^0-9]|$)'
      AND safe_note !~ '(^|[^0-9])[6-9][0-9]{2}[- .][0-9]{3}[- .][0-9]{4}([^0-9]|$)'
      AND safe_note !~ '[0-9]{12}'
      AND safe_note !~ '(^|[^0-9])[0-9]{4}[- ][0-9]{4}[- ][0-9]{4}([^0-9]|$)'
      AND safe_note !~ '[A-Za-z]{5}[0-9]{4}[A-Za-z]'
      AND safe_note !~ '(^|[^0-9.])[+-]?[0-9]{1,3}\.[0-9]{2,}([[:space:]]+|[[:space:]]*[,;/][[:space:]]*)[+-]?[0-9]{1,3}\.[0-9]{2,}'
      AND safe_note !~* '(^|[^a-z])(lat|lng|lon|long|latitude|longitude|gps)[[:space:]]*[:=][[:space:]]*[+-]?[0-9]{1,3}(\.[0-9]+)?'
      AND safe_note !~* '((^|[^a-z0-9])geo:[[:space:]]*[+-]?[0-9]{1,3}(\.[0-9]+)?|[0-9]{1,3}(\.[0-9]+)?[[:space:]]*°([[:space:]]*[0-9]{1,2}(\.[0-9]+)?[''′]?([[:space:]]*[0-9]{1,2}(\.[0-9]+)?["″]?)?)?[[:space:]]*[NSEW]|[0-9]{1,3}[[:space:]]*°[[:space:]]*[0-9]{1,2}[''′]|[NSEW][[:space:]]*[0-9]{1,3}(\.[0-9]+)?[[:space:]]*°)'
    )
  )
);

CREATE INDEX IF NOT EXISTS idx_shift_execution_events_keyset
  ON atithi_product_v1.shift_execution_events (tenant_id, worker_user_id, created_at DESC, id DESC);

DROP TRIGGER IF EXISTS trg_shift_execution_events_immutable ON atithi_product_v1.shift_execution_events;
CREATE TRIGGER trg_shift_execution_events_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.shift_execution_events
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_shift_execution_events_no_truncate ON atithi_product_v1.shift_execution_events;
CREATE TRIGGER trg_shift_execution_events_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.shift_execution_events
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

ALTER TABLE atithi_product_v1.shift_execution_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.shift_execution_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.shift_execution_events;
CREATE POLICY tenant_isolation ON atithi_product_v1.shift_execution_events
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

REVOKE ALL ON TABLE atithi_product_v1.shift_execution_events FROM PUBLIC;

-- ============================================================================
-- 3. `worker_qualification_events`
-- ============================================================================
CREATE TABLE IF NOT EXISTS atithi_product_v1.worker_qualification_events (
  tenant_id       UUID NOT NULL,
  id              UUID NOT NULL DEFAULT gen_random_uuid(),
  worker_user_id  UUID NOT NULL,
  record_kind     TEXT NOT NULL CHECK (
    record_kind IN ('BADGE_EARNED', 'TRAINING_COMPLETED', 'CONDUCT_CHARTER_ACK', 'RIGHTS_ACK')
  ),
  code            TEXT NOT NULL CHECK (code::text COLLATE "C" ~ '^[A-Z0-9_.:-]{2,64}$'),
  locale          TEXT NOT NULL DEFAULT 'en' CHECK (locale IN ('en', 'te', 'hi')),
  status          TEXT NOT NULL CHECK (status IN ('VERIFIED', 'ACKNOWLEDGED', 'ACTIVE')),
  milestone_count INT NOT NULL DEFAULT 0 CHECK (milestone_count >= 0),
  evidence_sha256 TEXT NULL CHECK (evidence_sha256 IS NULL OR evidence_sha256 ~ '^[0-9a-f]{64}$'),
  idempotency_key TEXT NOT NULL CHECK (char_length(btrim(idempotency_key)) BETWEEN 1 AND 128),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT uq_worker_qualification_events_idem
    UNIQUE (tenant_id, worker_user_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_worker_qualification_events_keyset
  ON atithi_product_v1.worker_qualification_events (tenant_id, worker_user_id, created_at DESC, id DESC);

DROP TRIGGER IF EXISTS trg_worker_qualification_events_immutable ON atithi_product_v1.worker_qualification_events;
CREATE TRIGGER trg_worker_qualification_events_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.worker_qualification_events
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_worker_qualification_events_no_truncate ON atithi_product_v1.worker_qualification_events;
CREATE TRIGGER trg_worker_qualification_events_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.worker_qualification_events
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

ALTER TABLE atithi_product_v1.worker_qualification_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.worker_qualification_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.worker_qualification_events;
CREATE POLICY tenant_isolation ON atithi_product_v1.worker_qualification_events
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

REVOKE ALL ON TABLE atithi_product_v1.worker_qualification_events FROM PUBLIC;

-- ============================================================================
-- 4. `support_ticket_events`
-- ============================================================================
CREATE TABLE IF NOT EXISTS atithi_product_v1.support_ticket_events (
  tenant_id       UUID NOT NULL,
  id              UUID NOT NULL DEFAULT gen_random_uuid(),
  worker_user_id  UUID NOT NULL,
  ticket_ref      TEXT NOT NULL CHECK (ticket_ref::text COLLATE "C" ~ '^WKSUP-[A-Z0-9-]{4,32}$'),
  category        TEXT NOT NULL CHECK (
    category IN ('TRUST_ESCALATION', 'SCAN_FALLBACK', 'SHIFT_REPORTING', 'SAFETY_HELP', 'FAQ_ESCALATION')
  ),
  event_kind      TEXT NOT NULL CHECK (
    event_kind IN ('OPENED', 'WORKER_NOTE', 'CAPTAIN_RESPONSE', 'CLOSED')
  ),
  actor_role      TEXT NOT NULL CHECK (actor_role IN ('WORKER', 'ADMIN')),
  safe_summary    TEXT NOT NULL CHECK (char_length(btrim(safe_summary)) BETWEEN 3 AND 280),
  fee_paise       INT NOT NULL DEFAULT 0 CHECK (fee_paise = 0),
  idempotency_key TEXT NOT NULL CHECK (char_length(btrim(idempotency_key)) BETWEEN 1 AND 128),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT uq_support_ticket_events_idem
    UNIQUE (tenant_id, worker_user_id, idempotency_key),
  CONSTRAINT chk_support_ticket_safe_summary_no_pii CHECK (
    safe_summary !~ '[6-9][0-9]{9}'
    AND safe_summary !~ '(^|[^0-9])(\+?91[- .]?)?[6-9][0-9]{4}[- .][0-9]{5}([^0-9]|$)'
    AND safe_summary !~ '(^|[^0-9])[6-9][0-9]{2}[- .][0-9]{3}[- .][0-9]{4}([^0-9]|$)'
    AND safe_summary !~ '[0-9]{12}'
    AND safe_summary !~ '(^|[^0-9])[0-9]{4}[- ][0-9]{4}[- ][0-9]{4}([^0-9]|$)'
    AND safe_summary !~ '[A-Za-z]{5}[0-9]{4}[A-Za-z]'
    AND safe_summary !~ '(^|[^0-9.])[+-]?[0-9]{1,3}\.[0-9]{2,}([[:space:]]+|[[:space:]]*[,;/][[:space:]]*)[+-]?[0-9]{1,3}\.[0-9]{2,}'
    AND safe_summary !~* '(^|[^a-z])(lat|lng|lon|long|latitude|longitude|gps)[[:space:]]*[:=][[:space:]]*[+-]?[0-9]{1,3}(\.[0-9]+)?'
    AND safe_summary !~* '((^|[^a-z0-9])geo:[[:space:]]*[+-]?[0-9]{1,3}(\.[0-9]+)?|[0-9]{1,3}(\.[0-9]+)?[[:space:]]*°([[:space:]]*[0-9]{1,2}(\.[0-9]+)?[''′]?([[:space:]]*[0-9]{1,2}(\.[0-9]+)?["″]?)?)?[[:space:]]*[NSEW]|[0-9]{1,3}[[:space:]]*°[[:space:]]*[0-9]{1,2}[''′]|[NSEW][[:space:]]*[0-9]{1,3}(\.[0-9]+)?[[:space:]]*°)'
  )
);

CREATE INDEX IF NOT EXISTS idx_support_ticket_events_keyset
  ON atithi_product_v1.support_ticket_events (tenant_id, worker_user_id, created_at DESC, id DESC);

DROP TRIGGER IF EXISTS trg_support_ticket_events_immutable ON atithi_product_v1.support_ticket_events;
CREATE TRIGGER trg_support_ticket_events_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.support_ticket_events
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_support_ticket_events_no_truncate ON atithi_product_v1.support_ticket_events;
CREATE TRIGGER trg_support_ticket_events_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.support_ticket_events
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

ALTER TABLE atithi_product_v1.support_ticket_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.support_ticket_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.support_ticket_events;
CREATE POLICY tenant_isolation ON atithi_product_v1.support_ticket_events
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

REVOKE ALL ON TABLE atithi_product_v1.support_ticket_events FROM PUBLIC;

-- ============================================================================
-- 5. `user_preference_versions`
-- ============================================================================
CREATE TABLE IF NOT EXISTS atithi_product_v1.user_preference_versions (
  tenant_id        UUID NOT NULL,
  id               UUID NOT NULL DEFAULT gen_random_uuid(),
  user_id          UUID NOT NULL,
  version_no       INT NOT NULL CHECK (version_no >= 1),
  locale           TEXT NOT NULL CHECK (locale IN ('en', 'te', 'hi')),
  preferred_city   TEXT NOT NULL CHECK (char_length(btrim(preferred_city)) BETWEEN 2 AND 16),
  preferred_role   TEXT NOT NULL CHECK (
    preferred_role IN ('BANQUET_SERVER', 'STEWARD', 'KITCHEN_HELPER', 'HOUSEKEEPING', 'CAPTAIN', 'ALL')
  ),
  notify_offers    BOOLEAN NOT NULL DEFAULT true,
  notify_reminders BOOLEAN NOT NULL DEFAULT true,
  notify_payouts   BOOLEAN NOT NULL DEFAULT true,
  notify_safety    BOOLEAN NOT NULL DEFAULT true,
  idempotency_key  TEXT NOT NULL CHECK (char_length(btrim(idempotency_key)) BETWEEN 1 AND 128),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT uq_user_preference_versions_seq
    UNIQUE (tenant_id, user_id, version_no),
  CONSTRAINT uq_user_preference_versions_idem
    UNIQUE (tenant_id, user_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_user_preference_versions_keyset
  ON atithi_product_v1.user_preference_versions (tenant_id, user_id, created_at DESC, id DESC);

DROP TRIGGER IF EXISTS trg_user_preference_versions_immutable ON atithi_product_v1.user_preference_versions;
CREATE TRIGGER trg_user_preference_versions_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.user_preference_versions
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_user_preference_versions_no_truncate ON atithi_product_v1.user_preference_versions;
CREATE TRIGGER trg_user_preference_versions_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.user_preference_versions
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

ALTER TABLE atithi_product_v1.user_preference_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.user_preference_versions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.user_preference_versions;
CREATE POLICY tenant_isolation ON atithi_product_v1.user_preference_versions
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

REVOKE ALL ON TABLE atithi_product_v1.user_preference_versions FROM PUBLIC;

-- ============================================================================
-- Least-privilege `app_runtime` grants under role-existence guard (SELECT+INSERT only)
-- ============================================================================
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT USAGE ON SCHEMA atithi_product_v1 TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.require_tenant_id() TO app_runtime;

    REVOKE ALL ON TABLE
      atithi_product_v1.worker_availability_events,
      atithi_product_v1.shift_execution_events,
      atithi_product_v1.worker_qualification_events,
      atithi_product_v1.support_ticket_events,
      atithi_product_v1.user_preference_versions
    FROM app_runtime;

    GRANT SELECT, INSERT ON TABLE
      atithi_product_v1.worker_availability_events,
      atithi_product_v1.shift_execution_events,
      atithi_product_v1.worker_qualification_events,
      atithi_product_v1.support_ticket_events,
      atithi_product_v1.user_preference_versions
    TO app_runtime;

    REVOKE UPDATE, DELETE, TRUNCATE ON TABLE
      atithi_product_v1.worker_availability_events,
      atithi_product_v1.shift_execution_events,
      atithi_product_v1.worker_qualification_events,
      atithi_product_v1.support_ticket_events,
      atithi_product_v1.user_preference_versions
    FROM app_runtime;
  END IF;
END $$;

-- ============================================================================
-- Idempotent upgrade path for pre-existing tables: enforce zero-PII/GPS CHECKs
-- ============================================================================
DO $$
BEGIN
  IF to_regclass('atithi_product_v1.worker_availability_events') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM pg_constraint
       WHERE conname = 'chk_worker_availability_safe_note_no_pii'
         AND conrelid = 'atithi_product_v1.worker_availability_events'::regclass
         AND pg_get_constraintdef(oid) LIKE '%[A-Za-z]{5}[0-9]{4}[A-Za-z]%'
         AND pg_get_constraintdef(oid) LIKE '%[0-9]{2,}%'
         AND pg_get_constraintdef(oid) LIKE '%NSEW%'
     ) THEN
    ALTER TABLE atithi_product_v1.worker_availability_events
      DROP CONSTRAINT IF EXISTS chk_worker_availability_safe_note_no_pii;
    ALTER TABLE atithi_product_v1.worker_availability_events
      ADD CONSTRAINT chk_worker_availability_safe_note_no_pii CHECK (
        safe_note IS NULL OR (
          safe_note !~ '[6-9][0-9]{9}'
          AND safe_note !~ '(^|[^0-9])(\+?91[- .]?)?[6-9][0-9]{4}[- .][0-9]{5}([^0-9]|$)'
          AND safe_note !~ '(^|[^0-9])[6-9][0-9]{2}[- .][0-9]{3}[- .][0-9]{4}([^0-9]|$)'
          AND safe_note !~ '[0-9]{12}'
          AND safe_note !~ '(^|[^0-9])[0-9]{4}[- ][0-9]{4}[- ][0-9]{4}([^0-9]|$)'
          AND safe_note !~ '[A-Za-z]{5}[0-9]{4}[A-Za-z]'
          AND safe_note !~ '(^|[^0-9.])[+-]?[0-9]{1,3}\.[0-9]{2,}([[:space:]]+|[[:space:]]*[,;/][[:space:]]*)[+-]?[0-9]{1,3}\.[0-9]{2,}'
          AND safe_note !~* '(^|[^a-z])(lat|lng|lon|long|latitude|longitude|gps)[[:space:]]*[:=][[:space:]]*[+-]?[0-9]{1,3}(\.[0-9]+)?'
          AND safe_note !~* '((^|[^a-z0-9])geo:[[:space:]]*[+-]?[0-9]{1,3}(\.[0-9]+)?|[0-9]{1,3}(\.[0-9]+)?[[:space:]]*°([[:space:]]*[0-9]{1,2}(\.[0-9]+)?[''′]?([[:space:]]*[0-9]{1,2}(\.[0-9]+)?["″]?)?)?[[:space:]]*[NSEW]|[0-9]{1,3}[[:space:]]*°[[:space:]]*[0-9]{1,2}[''′]|[NSEW][[:space:]]*[0-9]{1,3}(\.[0-9]+)?[[:space:]]*°)'
        )
      ) NOT VALID;
  END IF;

  IF to_regclass('atithi_product_v1.shift_execution_events') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM pg_constraint
       WHERE conname = 'chk_shift_execution_coarse_zone_no_pii'
         AND conrelid = 'atithi_product_v1.shift_execution_events'::regclass
         AND pg_get_constraintdef(oid) LIKE '%[A-Za-z]{5}[0-9]{4}[A-Za-z]%'
         AND pg_get_constraintdef(oid) LIKE '%[0-9]{2,}%'
         AND pg_get_constraintdef(oid) LIKE '%NSEW%'
     ) THEN
    ALTER TABLE atithi_product_v1.shift_execution_events
      DROP CONSTRAINT IF EXISTS chk_shift_execution_coarse_zone_no_pii;
    ALTER TABLE atithi_product_v1.shift_execution_events
      ADD CONSTRAINT chk_shift_execution_coarse_zone_no_pii CHECK (
        coarse_zone IS NULL OR (
          coarse_zone !~ '[6-9][0-9]{9}'
          AND coarse_zone !~ '(^|[^0-9])(\+?91[- .]?)?[6-9][0-9]{4}[- .][0-9]{5}([^0-9]|$)'
          AND coarse_zone !~ '(^|[^0-9])[6-9][0-9]{2}[- .][0-9]{3}[- .][0-9]{4}([^0-9]|$)'
          AND coarse_zone !~ '[0-9]{12}'
          AND coarse_zone !~ '(^|[^0-9])[0-9]{4}[- ][0-9]{4}[- ][0-9]{4}([^0-9]|$)'
          AND coarse_zone !~ '[A-Za-z]{5}[0-9]{4}[A-Za-z]'
          AND coarse_zone !~ '(^|[^0-9.])[+-]?[0-9]{1,3}\.[0-9]{2,}([[:space:]]+|[[:space:]]*[,;/][[:space:]]*)[+-]?[0-9]{1,3}\.[0-9]{2,}'
          AND coarse_zone !~* '(^|[^a-z])(lat|lng|lon|long|latitude|longitude|gps)[[:space:]]*[:=][[:space:]]*[+-]?[0-9]{1,3}(\.[0-9]+)?'
          AND coarse_zone !~* '((^|[^a-z0-9])geo:[[:space:]]*[+-]?[0-9]{1,3}(\.[0-9]+)?|[0-9]{1,3}(\.[0-9]+)?[[:space:]]*°([[:space:]]*[0-9]{1,2}(\.[0-9]+)?[''′]?([[:space:]]*[0-9]{1,2}(\.[0-9]+)?["″]?)?)?[[:space:]]*[NSEW]|[0-9]{1,3}[[:space:]]*°[[:space:]]*[0-9]{1,2}[''′]|[NSEW][[:space:]]*[0-9]{1,3}(\.[0-9]+)?[[:space:]]*°)'
        )
      ) NOT VALID;
  END IF;

  IF to_regclass('atithi_product_v1.shift_execution_events') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM pg_constraint
       WHERE conname = 'chk_shift_execution_safe_note_no_pii'
         AND conrelid = 'atithi_product_v1.shift_execution_events'::regclass
         AND pg_get_constraintdef(oid) LIKE '%[A-Za-z]{5}[0-9]{4}[A-Za-z]%'
         AND pg_get_constraintdef(oid) LIKE '%[0-9]{2,}%'
         AND pg_get_constraintdef(oid) LIKE '%NSEW%'
     ) THEN
    ALTER TABLE atithi_product_v1.shift_execution_events
      DROP CONSTRAINT IF EXISTS chk_shift_execution_safe_note_no_pii;
    ALTER TABLE atithi_product_v1.shift_execution_events
      ADD CONSTRAINT chk_shift_execution_safe_note_no_pii CHECK (
        safe_note IS NULL OR (
          safe_note !~ '[6-9][0-9]{9}'
          AND safe_note !~ '(^|[^0-9])(\+?91[- .]?)?[6-9][0-9]{4}[- .][0-9]{5}([^0-9]|$)'
          AND safe_note !~ '(^|[^0-9])[6-9][0-9]{2}[- .][0-9]{3}[- .][0-9]{4}([^0-9]|$)'
          AND safe_note !~ '[0-9]{12}'
          AND safe_note !~ '(^|[^0-9])[0-9]{4}[- ][0-9]{4}[- ][0-9]{4}([^0-9]|$)'
          AND safe_note !~ '[A-Za-z]{5}[0-9]{4}[A-Za-z]'
          AND safe_note !~ '(^|[^0-9.])[+-]?[0-9]{1,3}\.[0-9]{2,}([[:space:]]+|[[:space:]]*[,;/][[:space:]]*)[+-]?[0-9]{1,3}\.[0-9]{2,}'
          AND safe_note !~* '(^|[^a-z])(lat|lng|lon|long|latitude|longitude|gps)[[:space:]]*[:=][[:space:]]*[+-]?[0-9]{1,3}(\.[0-9]+)?'
          AND safe_note !~* '((^|[^a-z0-9])geo:[[:space:]]*[+-]?[0-9]{1,3}(\.[0-9]+)?|[0-9]{1,3}(\.[0-9]+)?[[:space:]]*°([[:space:]]*[0-9]{1,2}(\.[0-9]+)?[''′]?([[:space:]]*[0-9]{1,2}(\.[0-9]+)?["″]?)?)?[[:space:]]*[NSEW]|[0-9]{1,3}[[:space:]]*°[[:space:]]*[0-9]{1,2}[''′]|[NSEW][[:space:]]*[0-9]{1,3}(\.[0-9]+)?[[:space:]]*°)'
        )
      ) NOT VALID;
  END IF;

  IF to_regclass('atithi_product_v1.support_ticket_events') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM pg_constraint
       WHERE conname = 'chk_support_ticket_safe_summary_no_pii'
         AND conrelid = 'atithi_product_v1.support_ticket_events'::regclass
         AND pg_get_constraintdef(oid) LIKE '%[A-Za-z]{5}[0-9]{4}[A-Za-z]%'
         AND pg_get_constraintdef(oid) LIKE '%[0-9]{2,}%'
         AND pg_get_constraintdef(oid) LIKE '%NSEW%'
     ) THEN
    ALTER TABLE atithi_product_v1.support_ticket_events
      DROP CONSTRAINT IF EXISTS chk_support_ticket_safe_summary_no_pii;
    ALTER TABLE atithi_product_v1.support_ticket_events
      ADD CONSTRAINT chk_support_ticket_safe_summary_no_pii CHECK (
        safe_summary !~ '[6-9][0-9]{9}'
        AND safe_summary !~ '(^|[^0-9])(\+?91[- .]?)?[6-9][0-9]{4}[- .][0-9]{5}([^0-9]|$)'
        AND safe_summary !~ '(^|[^0-9])[6-9][0-9]{2}[- .][0-9]{3}[- .][0-9]{4}([^0-9]|$)'
        AND safe_summary !~ '[0-9]{12}'
        AND safe_summary !~ '(^|[^0-9])[0-9]{4}[- ][0-9]{4}[- ][0-9]{4}([^0-9]|$)'
        AND safe_summary !~ '[A-Za-z]{5}[0-9]{4}[A-Za-z]'
        AND safe_summary !~ '(^|[^0-9.])[+-]?[0-9]{1,3}\.[0-9]{2,}([[:space:]]+|[[:space:]]*[,;/][[:space:]]*)[+-]?[0-9]{1,3}\.[0-9]{2,}'
        AND safe_summary !~* '(^|[^a-z])(lat|lng|lon|long|latitude|longitude|gps)[[:space:]]*[:=][[:space:]]*[+-]?[0-9]{1,3}(\.[0-9]+)?'
        AND safe_summary !~* '((^|[^a-z0-9])geo:[[:space:]]*[+-]?[0-9]{1,3}(\.[0-9]+)?|[0-9]{1,3}(\.[0-9]+)?[[:space:]]*°([[:space:]]*[0-9]{1,2}(\.[0-9]+)?[''′]?([[:space:]]*[0-9]{1,2}(\.[0-9]+)?["″]?)?)?[[:space:]]*[NSEW]|[0-9]{1,3}[[:space:]]*°[[:space:]]*[0-9]{1,2}[''′]|[NSEW][[:space:]]*[0-9]{1,3}(\.[0-9]+)?[[:space:]]*°)'
      ) NOT VALID;
  END IF;
END $$;

COMMIT;
