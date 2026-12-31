-- 033u_stub_gap_pack_a.sql
-- Closes three STUB_OR_GAP destinations with persisted PG16 backend state:
--   A. admin.command.sla-timers        -> sla_timers + sla_timer_events (append-only transition log)
--   B. admin.reports.scheduled-exports -> export_schedules + export_jobs (queue, lease, frozen CSV artifact)
--   C. admin.adapters.webhooks         -> webhook_endpoints + webhook_deliveries + webhook_attempts (retry/dead-letter)
-- Additive and double-apply safe: IF NOT EXISTS, DROP ... IF EXISTS before CREATE, CREATE OR REPLACE functions.
-- Every table is tenant-scoped with ENABLE + FORCE ROW LEVEL SECURITY via atithi_product_v1.require_tenant_id().
-- app_runtime receives least-privilege grants only (no DELETE/TRUNCATE on any table in this pack).
-- Append-only logs deny UPDATE/DELETE/TRUNCATE; mutable queue rows deny DELETE/TRUNCATE and freeze identity columns.

BEGIN;

-- ── Shared guards ───────────────────────────────────────────────────────────
-- Identity columns of mutable rows (tenant, id, actor, idempotency key, request hash, timer windows,
-- artifact checksum inputs) may never change after insert. TG_ARGV lists the columns that ARE allowed to change.
CREATE OR REPLACE FUNCTION atithi_product_v1.stub_gap_guard_identity() RETURNS trigger
LANGUAGE plpgsql SET search_path = atithi_product_v1, pg_temp AS $$
BEGIN
  IF (to_jsonb(NEW) - TG_ARGV) IS DISTINCT FROM (to_jsonb(OLD) - TG_ARGV) THEN
    RAISE EXCEPTION '% identity columns are immutable', TG_TABLE_NAME USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

-- ── A. SLA timers ───────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS atithi_product_v1.sla_timers (
  tenant_id       UUID NOT NULL,
  id              UUID NOT NULL,
  booking_id      UUID NOT NULL,
  timer_kind      TEXT NOT NULL CHECK (timer_kind IN ('DISPATCH', 'CHECK_IN')),
  starts_at       TIMESTAMPTZ NOT NULL,
  escalate_at     TIMESTAMPTZ NOT NULL,
  breach_at       TIMESTAMPTZ NOT NULL,
  state           TEXT NOT NULL DEFAULT 'PENDING' CHECK (state IN ('PENDING', 'ESCALATED', 'BREACHED', 'SATISFIED')),
  version         INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  idempotency_key TEXT NOT NULL CHECK (char_length(idempotency_key) BETWEEN 4 AND 128),
  request_sha256  TEXT NOT NULL CHECK (request_sha256 ~ '^[0-9a-f]{64}$'),
  created_by      UUID NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, idempotency_key),
  UNIQUE (tenant_id, booking_id, timer_kind),
  CHECK (escalate_at <= breach_at),
  FOREIGN KEY (tenant_id, booking_id) REFERENCES atithi_product_v1.bookings (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS atithi_product_v1.sla_timer_events (
  tenant_id     UUID NOT NULL,
  id            UUID NOT NULL,
  timer_id      UUID NOT NULL,
  from_state    TEXT NOT NULL CHECK (from_state IN ('PENDING', 'ESCALATED', 'BREACHED', 'SATISFIED')),
  to_state      TEXT NOT NULL CHECK (to_state IN ('ESCALATED', 'BREACHED', 'SATISFIED')),
  reason_code   TEXT NOT NULL CHECK (reason_code IN ('ESCALATION_THRESHOLD_REACHED', 'BREACH_DETECTED', 'MANUAL_SATISFIED')),
  actor_user_id UUID NOT NULL,
  server_now    TIMESTAMPTZ NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, timer_id, from_state, to_state),
  CHECK (from_state <> to_state),
  FOREIGN KEY (tenant_id, timer_id) REFERENCES atithi_product_v1.sla_timers (tenant_id, id),
  FOREIGN KEY (tenant_id, actor_user_id) REFERENCES atithi_product_v1.users (tenant_id, id)
);

-- ── B. Scheduled exports ────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS atithi_product_v1.export_schedules (
  tenant_id       UUID NOT NULL,
  id              UUID NOT NULL,
  report_kind     TEXT NOT NULL CHECK (report_kind IN ('BOOKINGS_CSV')),
  cadence         TEXT NOT NULL CHECK (cadence IN ('DAILY', 'WEEKLY')),
  state           TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (state IN ('ACTIVE', 'PAUSED')),
  next_run_at     TIMESTAMPTZ NOT NULL,
  version         INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  idempotency_key TEXT NOT NULL CHECK (char_length(idempotency_key) BETWEEN 4 AND 128),
  request_sha256  TEXT NOT NULL CHECK (request_sha256 ~ '^[0-9a-f]{64}$'),
  created_by      UUID NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, idempotency_key),
  FOREIGN KEY (tenant_id, created_by) REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS atithi_product_v1.export_jobs (
  tenant_id        UUID NOT NULL,
  id               UUID NOT NULL,
  schedule_id      UUID,
  requested_by     UUID NOT NULL,
  report_kind      TEXT NOT NULL CHECK (report_kind IN ('BOOKINGS_CSV')),
  period_start     TIMESTAMPTZ NOT NULL,
  period_end       TIMESTAMPTZ NOT NULL,
  state            TEXT NOT NULL DEFAULT 'QUEUED' CHECK (state IN ('QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED')),
  attempts         INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 10),
  max_attempts     INTEGER NOT NULL DEFAULT 3 CHECK (max_attempts BETWEEN 1 AND 10),
  run_after        TIMESTAMPTZ NOT NULL,
  lease_until      TIMESTAMPTZ,
  version          INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  row_count        INTEGER CHECK (row_count IS NULL OR row_count >= 0),
  artifact_csv     TEXT CHECK (artifact_csv IS NULL OR octet_length(artifact_csv) <= 1048576),
  artifact_sha256  TEXT CHECK (artifact_sha256 IS NULL OR artifact_sha256 ~ '^[0-9a-f]{64}$'),
  last_error_code  TEXT CHECK (last_error_code IS NULL OR last_error_code ~ '^[A-Z0-9_]{3,40}$'),
  idempotency_key  TEXT NOT NULL CHECK (char_length(idempotency_key) BETWEEN 4 AND 128),
  request_sha256   TEXT NOT NULL CHECK (request_sha256 ~ '^[0-9a-f]{64}$'),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  finished_at      TIMESTAMPTZ,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, idempotency_key),
  UNIQUE (tenant_id, schedule_id, period_start),
  CHECK (period_end > period_start),
  CHECK ((state = 'SUCCEEDED') = (artifact_csv IS NOT NULL AND artifact_sha256 IS NOT NULL AND row_count IS NOT NULL)),
  CHECK (state NOT IN ('SUCCEEDED', 'FAILED') OR finished_at IS NOT NULL),
  FOREIGN KEY (tenant_id, schedule_id) REFERENCES atithi_product_v1.export_schedules (tenant_id, id),
  FOREIGN KEY (tenant_id, requested_by) REFERENCES atithi_product_v1.users (tenant_id, id)
);

-- ── C. Outbound webhooks ────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS atithi_product_v1.webhook_endpoints (
  tenant_id       UUID NOT NULL,
  id              UUID NOT NULL,
  label           TEXT NOT NULL CHECK (char_length(label) BETWEEN 3 AND 60),
  target_url      TEXT NOT NULL CHECK (char_length(target_url) BETWEEN 12 AND 512 AND target_url ~ '^https://'),
  state           TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (state IN ('ACTIVE', 'DISABLED')),
  version         INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  idempotency_key TEXT NOT NULL CHECK (char_length(idempotency_key) BETWEEN 4 AND 128),
  request_sha256  TEXT NOT NULL CHECK (request_sha256 ~ '^[0-9a-f]{64}$'),
  created_by      UUID NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, idempotency_key),
  FOREIGN KEY (tenant_id, created_by) REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS atithi_product_v1.webhook_deliveries (
  tenant_id         UUID NOT NULL,
  id                UUID NOT NULL,
  endpoint_id       UUID NOT NULL,
  event_type        TEXT NOT NULL CHECK (event_type ~ '^[A-Z][A-Z_.]{2,63}$'),
  envelope_json     JSONB NOT NULL CHECK (jsonb_typeof(envelope_json) = 'object' AND octet_length(envelope_json::text) <= 8192),
  body_sha256       TEXT NOT NULL CHECK (body_sha256 ~ '^[0-9a-f]{64}$'),
  state             TEXT NOT NULL DEFAULT 'QUEUED' CHECK (state IN ('QUEUED', 'SENDING', 'DELIVERED', 'DEAD_LETTER')),
  attempts          INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 20),
  max_attempts      INTEGER NOT NULL DEFAULT 6 CHECK (max_attempts BETWEEN 1 AND 20),
  next_attempt_at   TIMESTAMPTZ NOT NULL,
  lease_until       TIMESTAMPTZ,
  version           INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  last_status_code  INTEGER CHECK (last_status_code IS NULL OR last_status_code BETWEEN 100 AND 599),
  last_error_code   TEXT CHECK (last_error_code IS NULL OR last_error_code ~ '^[A-Z0-9_]{3,40}$'),
  idempotency_key   TEXT NOT NULL CHECK (char_length(idempotency_key) BETWEEN 4 AND 128),
  request_sha256    TEXT NOT NULL CHECK (request_sha256 ~ '^[0-9a-f]{64}$'),
  created_by        UUID NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  delivered_at      TIMESTAMPTZ,
  dead_lettered_at  TIMESTAMPTZ,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, idempotency_key),
  CHECK ((state = 'DELIVERED') = (delivered_at IS NOT NULL)),
  CHECK ((state = 'DEAD_LETTER') = (dead_lettered_at IS NOT NULL)),
  FOREIGN KEY (tenant_id, endpoint_id) REFERENCES atithi_product_v1.webhook_endpoints (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS atithi_product_v1.webhook_attempts (
  tenant_id       UUID NOT NULL,
  id              UUID NOT NULL,
  delivery_id     UUID NOT NULL,
  attempt_no      INTEGER NOT NULL CHECK (attempt_no >= 1),
  outcome         TEXT NOT NULL CHECK (outcome IN ('DELIVERED', 'RETRY_SCHEDULED', 'DEAD_LETTERED')),
  status_code     INTEGER CHECK (status_code IS NULL OR status_code BETWEEN 100 AND 599),
  error_code      TEXT CHECK (error_code IS NULL OR error_code ~ '^[A-Z0-9_]{3,40}$'),
  backoff_seconds INTEGER NOT NULL DEFAULT 0 CHECK (backoff_seconds BETWEEN 0 AND 3600),
  server_now      TIMESTAMPTZ NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, delivery_id, attempt_no),
  FOREIGN KEY (tenant_id, delivery_id) REFERENCES atithi_product_v1.webhook_deliveries (tenant_id, id)
);

-- ── Queue / sweep indexes ───────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_sg_a_sla_timers_sweep ON atithi_product_v1.sla_timers (tenant_id, state, escalate_at);
CREATE INDEX IF NOT EXISTS idx_sg_a_export_jobs_queue ON atithi_product_v1.export_jobs (tenant_id, state, run_after);
CREATE INDEX IF NOT EXISTS idx_sg_a_webhook_deliveries_queue ON atithi_product_v1.webhook_deliveries (tenant_id, state, next_attempt_at);

-- ── FK covering indexes (every FK in this pack has a leading (tenant_id, <fk col>) index) ──
CREATE INDEX IF NOT EXISTS idx_sg_a_fk_sla_timers_booking ON atithi_product_v1.sla_timers (tenant_id, booking_id);
CREATE INDEX IF NOT EXISTS idx_sg_a_fk_sla_timers_created_by ON atithi_product_v1.sla_timers (tenant_id, created_by);
CREATE INDEX IF NOT EXISTS idx_sg_a_fk_sla_timer_events_timer ON atithi_product_v1.sla_timer_events (tenant_id, timer_id);
CREATE INDEX IF NOT EXISTS idx_sg_a_fk_sla_timer_events_actor ON atithi_product_v1.sla_timer_events (tenant_id, actor_user_id);
CREATE INDEX IF NOT EXISTS idx_sg_a_fk_export_schedules_created_by ON atithi_product_v1.export_schedules (tenant_id, created_by);
CREATE INDEX IF NOT EXISTS idx_sg_a_fk_export_jobs_schedule ON atithi_product_v1.export_jobs (tenant_id, schedule_id);
CREATE INDEX IF NOT EXISTS idx_sg_a_fk_export_jobs_requested_by ON atithi_product_v1.export_jobs (tenant_id, requested_by);
CREATE INDEX IF NOT EXISTS idx_sg_a_fk_webhook_endpoints_created_by ON atithi_product_v1.webhook_endpoints (tenant_id, created_by);
CREATE INDEX IF NOT EXISTS idx_sg_a_fk_webhook_deliveries_endpoint ON atithi_product_v1.webhook_deliveries (tenant_id, endpoint_id);
CREATE INDEX IF NOT EXISTS idx_sg_a_fk_webhook_deliveries_created_by ON atithi_product_v1.webhook_deliveries (tenant_id, created_by);
CREATE INDEX IF NOT EXISTS idx_sg_a_fk_webhook_attempts_delivery ON atithi_product_v1.webhook_attempts (tenant_id, delivery_id);

-- ── RLS, triggers and least-privilege grants ────────────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['sla_timers','sla_timer_events','export_schedules','export_jobs',
                           'webhook_endpoints','webhook_deliveries','webhook_attempts'] LOOP
    EXECUTE format('ALTER TABLE atithi_product_v1.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE atithi_product_v1.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.%I', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON atithi_product_v1.%I USING (tenant_id = atithi_product_v1.require_tenant_id()) WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id())', t);
    EXECUTE format('DROP TRIGGER IF EXISTS stub_gap_no_delete ON atithi_product_v1.%I', t);
    EXECUTE format('CREATE TRIGGER stub_gap_no_delete BEFORE DELETE ON atithi_product_v1.%I FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation()', t);
    EXECUTE format('DROP TRIGGER IF EXISTS stub_gap_no_truncate ON atithi_product_v1.%I', t);
    EXECUTE format('CREATE TRIGGER stub_gap_no_truncate BEFORE TRUNCATE ON atithi_product_v1.%I FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation()', t);
    EXECUTE format('REVOKE ALL ON atithi_product_v1.%I FROM PUBLIC', t);
  END LOOP;

  -- Append-only logs: no UPDATE at all.
  FOREACH t IN ARRAY ARRAY['sla_timer_events','webhook_attempts'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS stub_gap_no_update ON atithi_product_v1.%I', t);
    EXECUTE format('CREATE TRIGGER stub_gap_no_update BEFORE UPDATE ON atithi_product_v1.%I FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation()', t);
  END LOOP;
END $$;

-- Mutable rows: only state/progress columns may change; identity columns are frozen by trigger.
DROP TRIGGER IF EXISTS stub_gap_guard_identity ON atithi_product_v1.sla_timers;
CREATE TRIGGER stub_gap_guard_identity BEFORE UPDATE ON atithi_product_v1.sla_timers FOR EACH ROW
  EXECUTE FUNCTION atithi_product_v1.stub_gap_guard_identity('state', 'version', 'updated_at');
DROP TRIGGER IF EXISTS stub_gap_guard_identity ON atithi_product_v1.export_schedules;
CREATE TRIGGER stub_gap_guard_identity BEFORE UPDATE ON atithi_product_v1.export_schedules FOR EACH ROW
  EXECUTE FUNCTION atithi_product_v1.stub_gap_guard_identity('state', 'next_run_at', 'version', 'updated_at');
DROP TRIGGER IF EXISTS stub_gap_guard_identity ON atithi_product_v1.export_jobs;
CREATE TRIGGER stub_gap_guard_identity BEFORE UPDATE ON atithi_product_v1.export_jobs FOR EACH ROW
  EXECUTE FUNCTION atithi_product_v1.stub_gap_guard_identity('state', 'attempts', 'run_after', 'lease_until', 'version', 'row_count', 'artifact_csv', 'artifact_sha256', 'last_error_code', 'finished_at', 'updated_at');
DROP TRIGGER IF EXISTS stub_gap_guard_identity ON atithi_product_v1.webhook_endpoints;
CREATE TRIGGER stub_gap_guard_identity BEFORE UPDATE ON atithi_product_v1.webhook_endpoints FOR EACH ROW
  EXECUTE FUNCTION atithi_product_v1.stub_gap_guard_identity('state', 'version', 'updated_at');
DROP TRIGGER IF EXISTS stub_gap_guard_identity ON atithi_product_v1.webhook_deliveries;
CREATE TRIGGER stub_gap_guard_identity BEFORE UPDATE ON atithi_product_v1.webhook_deliveries FOR EACH ROW
  EXECUTE FUNCTION atithi_product_v1.stub_gap_guard_identity('state', 'attempts', 'max_attempts', 'next_attempt_at', 'lease_until', 'version', 'last_status_code', 'last_error_code', 'delivered_at', 'dead_lettered_at', 'updated_at');

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    -- Mutable state tables: SELECT, INSERT, UPDATE (never DELETE/TRUNCATE).
    REVOKE ALL ON atithi_product_v1.sla_timers, atithi_product_v1.export_schedules, atithi_product_v1.export_jobs,
                  atithi_product_v1.webhook_endpoints, atithi_product_v1.webhook_deliveries FROM app_runtime;
    GRANT SELECT, INSERT, UPDATE ON atithi_product_v1.sla_timers, atithi_product_v1.export_schedules, atithi_product_v1.export_jobs,
                  atithi_product_v1.webhook_endpoints, atithi_product_v1.webhook_deliveries TO app_runtime;
    -- Append-only logs: SELECT, INSERT only.
    REVOKE ALL ON atithi_product_v1.sla_timer_events, atithi_product_v1.webhook_attempts FROM app_runtime;
    GRANT SELECT, INSERT ON atithi_product_v1.sla_timer_events, atithi_product_v1.webhook_attempts TO app_runtime;
    -- Read-only source tables for SLA windows and booking-period CSV exports.
    GRANT SELECT ON atithi_product_v1.bookings TO app_runtime;
  END IF;
END $$;

COMMIT;
