-- AtithiOps V14.54 — Wave D Additive Worker Trust & Safety Schema (`atithi_product_v1`)
-- Keeps all prior migrations (001..007) and `atithi_v14` 100% untouched.
-- Reuses canonical `atithi_product_v1.require_tenant_id()` and `atithi_product_v1.deny_row_mutation()`.
-- Safe to run repeatedly (fully idempotent).
-- Enforces ENABLE + FORCE ROW LEVEL SECURITY scoped to `app.tenant_id`.
-- ZERO wallet/balance columns, ZERO raw Aadhaar/PAN/phone/email columns, ZERO signature images.

BEGIN;

CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

-- 1. worker_grievances — worker complaints & SLA tracking with optimistic locking
CREATE TABLE IF NOT EXISTS atithi_product_v1.worker_grievances (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID NOT NULL,
  worker_user_id  UUID NOT NULL,
  category        TEXT NOT NULL CHECK (
    category IN ('PAY_DELAY', 'SAFETY', 'MISCONDUCT', 'SHIFT_DISPUTE', 'OTHER')
  ),
  severity        TEXT NOT NULL CHECK (
    severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')
  ),
  status          TEXT NOT NULL CHECK (
    status IN ('OPEN', 'TRIAGED', 'RESOLVED', 'CLOSED')
  ),
  summary         TEXT NOT NULL CHECK (char_length(btrim(summary)) BETWEEN 1 AND 300),
  sla_due_at      TIMESTAMPTZ NOT NULL,
  row_version     INT NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_worker_grievances_tenant_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_worker_grievances_worker
    FOREIGN KEY (tenant_id, worker_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_worker_grievances_tenant_created_id
  ON atithi_product_v1.worker_grievances (tenant_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_worker_grievances_tenant_worker_created
  ON atithi_product_v1.worker_grievances (tenant_id, worker_user_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_worker_grievances_tenant_status_sla
  ON atithi_product_v1.worker_grievances (tenant_id, status, sla_due_at ASC, id ASC);

-- 2. grievance_events — strictly append-only timeline for worker grievances
CREATE TABLE IF NOT EXISTS atithi_product_v1.grievance_events (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID NOT NULL,
  grievance_id   UUID NOT NULL,
  actor_user_id  UUID NOT NULL,
  event_type     TEXT NOT NULL CHECK (char_length(btrim(event_type)) BETWEEN 1 AND 64),
  note           TEXT CHECK (note IS NULL OR char_length(note) <= 300),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_grievance_events_grievance
    FOREIGN KEY (tenant_id, grievance_id)
    REFERENCES atithi_product_v1.worker_grievances (tenant_id, id),
  CONSTRAINT fk_grievance_events_actor
    FOREIGN KEY (tenant_id, actor_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_grievance_events_tenant_grievance_created
  ON atithi_product_v1.grievance_events (tenant_id, grievance_id, created_at DESC, id DESC);

DROP TRIGGER IF EXISTS trg_grievance_events_immutable ON atithi_product_v1.grievance_events;
CREATE TRIGGER trg_grievance_events_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.grievance_events
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_grievance_events_no_truncate ON atithi_product_v1.grievance_events;
CREATE TRIGGER trg_grievance_events_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.grievance_events
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

-- 3. incident_reports — idempotent masked safety/venue incident log
CREATE TABLE IF NOT EXISTS atithi_product_v1.incident_reports (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         UUID NOT NULL,
  booking_id        UUID,
  reporter_user_id  UUID NOT NULL,
  ref_masked        TEXT NOT NULL CHECK (
    char_length(ref_masked) BETWEEN 7 AND 13
    AND ref_masked::text COLLATE "C" ~ '^[A-Z]{2,4}-[0-9A-F]{4,8}$'
  ),
  category          TEXT NOT NULL CHECK (
    category IN ('INJURY', 'PROPERTY', 'HARASSMENT', 'NO_SHOW_SAFETY', 'OTHER')
  ),
  status            TEXT NOT NULL CHECK (
    status IN ('OPEN', 'UNDER_REVIEW', 'CLOSED')
  ),
  summary           TEXT NOT NULL CHECK (char_length(btrim(summary)) BETWEEN 1 AND 300),
  idempotency_key   TEXT NOT NULL CHECK (char_length(btrim(idempotency_key)) BETWEEN 1 AND 128),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_incident_reports_tenant_idem UNIQUE (tenant_id, idempotency_key),
  CONSTRAINT fk_incident_reports_booking
    FOREIGN KEY (tenant_id, booking_id)
    REFERENCES atithi_product_v1.bookings (tenant_id, id),
  CONSTRAINT fk_incident_reports_reporter
    FOREIGN KEY (tenant_id, reporter_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_incident_reports_tenant_created_id
  ON atithi_product_v1.incident_reports (tenant_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_incident_reports_tenant_booking
  ON atithi_product_v1.incident_reports (tenant_id, booking_id, created_at DESC, id DESC);

-- 4. sos_events — strictly append-only worker SOS signals (coarse zone only, zero exact GPS)
CREATE TABLE IF NOT EXISTS atithi_product_v1.sos_events (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID NOT NULL,
  worker_user_id   UUID NOT NULL,
  booking_id       UUID,
  coarse_zone      TEXT NOT NULL CHECK (char_length(btrim(coarse_zone)) BETWEEN 1 AND 64),
  status           TEXT NOT NULL CHECK (status IN ('TRIGGERED', 'BROADCAST')),
  idempotency_key  TEXT NOT NULL CHECK (char_length(btrim(idempotency_key)) BETWEEN 1 AND 128),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_sos_events_tenant_idem UNIQUE (tenant_id, idempotency_key),
  CONSTRAINT fk_sos_events_worker
    FOREIGN KEY (tenant_id, worker_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_sos_events_booking
    FOREIGN KEY (tenant_id, booking_id)
    REFERENCES atithi_product_v1.bookings (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_sos_events_tenant_created_id
  ON atithi_product_v1.sos_events (tenant_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_sos_events_tenant_worker_created
  ON atithi_product_v1.sos_events (tenant_id, worker_user_id, created_at DESC, id DESC);

DROP TRIGGER IF EXISTS trg_sos_events_immutable ON atithi_product_v1.sos_events;
CREATE TRIGGER trg_sos_events_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.sos_events
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_sos_events_no_truncate ON atithi_product_v1.sos_events;
CREATE TRIGGER trg_sos_events_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.sos_events
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

-- 5. posh_acknowledgements — strictly append-only PoSH policy hash log (NO signature image stored)
CREATE TABLE IF NOT EXISTS atithi_product_v1.posh_acknowledgements (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID NOT NULL,
  worker_user_id  UUID NOT NULL,
  policy_version  TEXT NOT NULL CHECK (char_length(btrim(policy_version)) BETWEEN 1 AND 64),
  ack_sha256      TEXT NOT NULL CHECK (ack_sha256::text COLLATE "C" ~ '^[0-9a-f]{64}$'),
  locale          TEXT NOT NULL CHECK (locale IN ('en', 'te', 'hi')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_posh_ack_worker
    FOREIGN KEY (tenant_id, worker_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_posh_ack_tenant_worker_created
  ON atithi_product_v1.posh_acknowledgements (tenant_id, worker_user_id, created_at DESC, id DESC);

DROP TRIGGER IF EXISTS trg_posh_ack_immutable ON atithi_product_v1.posh_acknowledgements;
CREATE TRIGGER trg_posh_ack_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.posh_acknowledgements
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_posh_ack_no_truncate ON atithi_product_v1.posh_acknowledgements;
CREATE TRIGGER trg_posh_ack_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.posh_acknowledgements
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

-- Enforce ENABLE + FORCE ROW LEVEL SECURITY on ALL 5 Wave D tables
DO $$
DECLARE
  v_table TEXT;
  v_tables TEXT[] := ARRAY[
    'worker_grievances',
    'grievance_events',
    'incident_reports',
    'sos_events',
    'posh_acknowledgements'
  ];
BEGIN
  FOREACH v_table IN ARRAY v_tables LOOP
    EXECUTE format('ALTER TABLE atithi_product_v1.%I ENABLE ROW LEVEL SECURITY', v_table);
    EXECUTE format('ALTER TABLE atithi_product_v1.%I FORCE ROW LEVEL SECURITY', v_table);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.%I', v_table);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON atithi_product_v1.%I USING (tenant_id = atithi_product_v1.require_tenant_id()) WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id())',
      v_table
    );
  END LOOP;
END $$;

-- Minimal least-privilege grants for `app_runtime` (guarded if role does not exist yet)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT USAGE ON SCHEMA atithi_product_v1 TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.require_tenant_id() TO app_runtime;
    GRANT SELECT, INSERT, UPDATE ON
      atithi_product_v1.worker_grievances,
      atithi_product_v1.incident_reports
    TO app_runtime;
    REVOKE DELETE, TRUNCATE ON
      atithi_product_v1.worker_grievances,
      atithi_product_v1.incident_reports
    FROM app_runtime;
    GRANT SELECT, INSERT ON
      atithi_product_v1.grievance_events,
      atithi_product_v1.sos_events,
      atithi_product_v1.posh_acknowledgements
    TO app_runtime;
    REVOKE UPDATE, DELETE, TRUNCATE ON
      atithi_product_v1.grievance_events,
      atithi_product_v1.sos_events,
      atithi_product_v1.posh_acknowledgements
    FROM app_runtime;
  END IF;
END $$;

COMMIT;
