-- =============================================================================
-- AtithiOps V14.23.2 — Hardened Pooled Multi-Tenant PostgreSQL 16 Schema (18/18 Forced RLS)
-- Run as migration owner; runtime API MUST connect as app_runtime (NOSUPERUSER, NOBYPASSRLS).
--
-- [D-02] MANDATORY RUNTIME ROLE CONTRACT (run once per cluster / database;
--   CREATE ROLE / ALTER ROLE requires cluster admin/superuser, NOT the migration owner role):
--   CREATE ROLE app_runtime LOGIN PASSWORD '<secret-from-vault>' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
--   ALTER ROLE app_runtime SET search_path = atithi_v14, pg_temp;
--   GRANT USAGE ON SCHEMA atithi_v14 TO app_runtime;
--   GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA atithi_v14 TO app_runtime;
--   REVOKE UPDATE, DELETE, TRUNCATE ON atithi_v14.commands, atithi_v14.attendance_events,
--     atithi_v14.journal_entries, atithi_v14.journal_lines FROM app_runtime;
--   -- [V14.22.3 L-19 / V14.23.1 L-18 / V14.23.2 L-25] app_runtime MUST NOT hold table-level DML/TRUNCATE
--   -- on sponsor_budget_wallets or direct EXECUTE on reserve_sponsor_budget_atomic(); funding adjustments go through a separate privileged path.
--   REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON atithi_v14.sponsor_budget_wallets FROM app_runtime;
--   REVOKE EXECUTE ON FUNCTION atithi_v14.reserve_sponsor_budget_atomic() FROM app_runtime;
--   ALTER DEFAULT PRIVILEGES IN SCHEMA atithi_v14 GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_runtime;
-- NOTE: Verified on live PostgreSQL 16.16 in CI; re-verify in staging before production deployment.
-- =============================================================================

BEGIN;
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE SCHEMA IF NOT EXISTS atithi_v14;
SET LOCAL search_path = atithi_v14, public, pg_catalog;

-- Fail-closed tenant context helper: raises 42501 instead of silently returning 0 rows
CREATE OR REPLACE FUNCTION require_tenant_id() RETURNS uuid
LANGUAGE plpgsql STABLE
SET search_path = atithi_v14, pg_temp AS $$
DECLARE v_raw TEXT;
BEGIN
  v_raw := NULLIF(btrim(current_setting('app.tenant_id', true)), '');
  IF v_raw IS NULL THEN
    RAISE EXCEPTION 'Missing tenant context: app.tenant_id must be set for every query'
      USING ERRCODE = '42501';
  END IF;
  RETURN v_raw::uuid;
END; $$;

CREATE TABLE IF NOT EXISTS tenants (
  id              UUID PRIMARY KEY,
  slug            TEXT NOT NULL UNIQUE,
  status          TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','SUSPENDED')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS properties (
  tenant_id       UUID NOT NULL REFERENCES tenants(id),
  id              UUID NOT NULL,
  name            TEXT NOT NULL,
  timezone        TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  plan_code       TEXT NOT NULL CHECK (plan_code IN ('STARTER_4999','GROWTH_6999','ANNUAL_59990','CHAIN_9999')),
  PRIMARY KEY (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS actors (
  tenant_id       UUID NOT NULL REFERENCES tenants(id),
  id              UUID NOT NULL,
  role            TEXT NOT NULL CHECK (role IN (
                    'HOTEL_MANAGER','HOTEL_FINANCE','OPERATOR_ADMIN',
                    'AGENCY_DISPATCHER','WORKER','SUPPORT_AUDITOR','FINANCE_OPS')),
  active          BOOLEAN NOT NULL DEFAULT true,
  PRIMARY KEY (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS property_delegations (
  tenant_id       UUID NOT NULL,
  actor_id        UUID NOT NULL,
  property_id     UUID NOT NULL,
  granted_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at      TIMESTAMPTZ,
  PRIMARY KEY (tenant_id, actor_id, property_id),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES actors(tenant_id, id),
  FOREIGN KEY (tenant_id, property_id) REFERENCES properties(tenant_id, id)
);

-- Idempotent Command Journal bound to actor + operation + true FIPS 180-4 SHA-256 fingerprint
CREATE TABLE IF NOT EXISTS commands (
  tenant_id       UUID NOT NULL,
  request_id      UUID NOT NULL,
  actor_id        UUID NOT NULL,
  operation       TEXT NOT NULL CHECK (length(operation) BETWEEN 1 AND 64),
  fingerprint     TEXT NOT NULL CHECK (fingerprint ~ '^[a-f0-9]{64}$'),
  result_id       UUID NOT NULL,
  response_code   SMALLINT NOT NULL,
  recorded_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, request_id),
  UNIQUE (tenant_id, result_id),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES actors(tenant_id, id)
);

CREATE TABLE IF NOT EXISTS bookings (
  tenant_id       UUID NOT NULL,
  property_id     UUID NOT NULL,
  id              UUID NOT NULL,
  starts_at       TIMESTAMPTZ NOT NULL,
  ends_at         TIMESTAMPTZ NOT NULL,
  seats           SMALLINT NOT NULL CHECK (seats BETWEEN 1 AND 500),
  command_id      UUID NOT NULL,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, id, seats, starts_at, ends_at),
  CHECK (isfinite(starts_at) AND isfinite(ends_at) AND ends_at > starts_at),
  FOREIGN KEY (tenant_id, property_id) REFERENCES properties(tenant_id, id),
  FOREIGN KEY (tenant_id, command_id) REFERENCES commands(tenant_id, result_id)
);

CREATE TABLE IF NOT EXISTS cancellations (
  tenant_id       UUID NOT NULL,
  booking_id      UUID NOT NULL,
  reason          TEXT NOT NULL CHECK (reason IN ('HOTEL_CANCEL','SERVICE_FAILURE')),
  cancelled_by    UUID NOT NULL,
  cancelled_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, booking_id),
  FOREIGN KEY (tenant_id, booking_id) REFERENCES bookings(tenant_id, id),
  FOREIGN KEY (tenant_id, cancelled_by) REFERENCES actors(tenant_id, id)
);

CREATE TABLE IF NOT EXISTS assignments (
  tenant_id       UUID NOT NULL,
  id              UUID NOT NULL,
  booking_id      UUID NOT NULL,
  worker_code     TEXT NOT NULL,
  seat            SMALLINT NOT NULL,
  seats           SMALLINT NOT NULL CHECK (seat BETWEEN 1 AND seats),
  starts_at       TIMESTAMPTZ NOT NULL,
  ends_at         TIMESTAMPTZ NOT NULL,
  status          TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','REPLACED')),
  worker_fee_paise BIGINT NOT NULL DEFAULT 0 CHECK (worker_fee_paise = 0), -- Hard Rs. 0 worker fee
  replaces_id     UUID, -- Linked replacement preserves original worker's partial/waiting minutes
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, booking_id, seat, id),
  FOREIGN KEY (tenant_id, booking_id, seats, starts_at, ends_at)
    REFERENCES bookings(tenant_id, id, seats, starts_at, ends_at),
  FOREIGN KEY (tenant_id, replaces_id) REFERENCES assignments(tenant_id, id),
  -- Per-tenant overlap protection for ACTIVE assignments (requires btree_gist)
  EXCLUDE USING gist (
    tenant_id WITH =,
    worker_code WITH =,
    tstzrange(starts_at, ends_at, '[)') WITH &&
  ) WHERE (status = 'ACTIVE')
);

-- [V14.1 FIX] True seat uniqueness for ACTIVE seats only (allows linked replacement on same seat)
CREATE UNIQUE INDEX IF NOT EXISTS idx_active_seat_per_booking
  ON assignments (tenant_id, booking_id, seat)
  WHERE status = 'ACTIVE';

-- [D-01 FIX] True seat capacity enforcement with pinned search_path, schema-qualified refs & row-level lock
CREATE OR REPLACE FUNCTION enforce_assignment_seat_capacity() RETURNS trigger
LANGUAGE plpgsql
SET search_path = atithi_v14, pg_temp AS $$
DECLARE
  v_max_seats SMALLINT;
  v_active_count INTEGER;
  v_prev_booking UUID;
BEGIN
  SELECT seats INTO v_max_seats
    FROM atithi_v14.bookings
   WHERE tenant_id = NEW.tenant_id AND id = NEW.booking_id
   FOR UPDATE;

  IF v_max_seats IS NULL THEN
    RAISE EXCEPTION 'Booking % not found in tenant %', NEW.booking_id, NEW.tenant_id;
  END IF;

  IF NEW.replaces_id IS NOT NULL THEN
    SELECT booking_id INTO v_prev_booking
      FROM atithi_v14.assignments
     WHERE tenant_id = NEW.tenant_id AND id = NEW.replaces_id;
    IF v_prev_booking IS NULL OR v_prev_booking <> NEW.booking_id THEN
      RAISE EXCEPTION 'Replacement assignment must belong to the same booking_id';
    END IF;
  END IF;

  IF NEW.status = 'ACTIVE' THEN
    IF NEW.seat > v_max_seats THEN
      RAISE EXCEPTION 'Seat % exceeds booking capacity %', NEW.seat, v_max_seats
        USING ERRCODE = '23514';
    END IF;
    SELECT COUNT(*) INTO v_active_count
      FROM atithi_v14.assignments
     WHERE tenant_id = NEW.tenant_id
       AND booking_id = NEW.booking_id
       AND status = 'ACTIVE'
       AND id <> NEW.id;
    IF v_active_count >= v_max_seats THEN
      RAISE EXCEPTION 'Booking % seat capacity exceeded (active=%, max=%)',
        NEW.booking_id, v_active_count + 1, v_max_seats
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS trg_assignment_seat_capacity ON assignments;
CREATE TRIGGER trg_assignment_seat_capacity
  BEFORE INSERT OR UPDATE ON assignments
  FOR EACH ROW EXECUTE FUNCTION enforce_assignment_seat_capacity();

-- Append-only attendance chain with DB-enforced role, delegation, window & SoD checks
CREATE TABLE IF NOT EXISTS attendance_events (
  tenant_id       UUID NOT NULL,
  assignment_id   UUID NOT NULL,
  step            SMALLINT NOT NULL CHECK (step BETWEEN 1 AND 3), -- 1=IN, 2=OUT, 3=VERIFY
  previous_step   SMALLINT GENERATED ALWAYS AS (CASE WHEN step > 1 THEN step - 1 END) STORED,
  previous_time   TIMESTAMPTZ,
  at_time         TIMESTAMPTZ NOT NULL CHECK (isfinite(at_time)),
  actor_id        UUID NOT NULL,
  device_tz       TEXT NOT NULL,
  offline_seq     INTEGER,
  PRIMARY KEY (tenant_id, assignment_id, step),
  UNIQUE (tenant_id, assignment_id, step, at_time),
  UNIQUE (tenant_id, assignment_id, offline_seq),
  CHECK ((step = 1 AND previous_time IS NULL) OR (step > 1 AND previous_time IS NOT NULL AND at_time > previous_time)),
  FOREIGN KEY (tenant_id, assignment_id) REFERENCES assignments(tenant_id, id),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES actors(tenant_id, id),
  FOREIGN KEY (tenant_id, assignment_id, previous_step, previous_time)
    REFERENCES attendance_events(tenant_id, assignment_id, step, at_time)
);

CREATE OR REPLACE FUNCTION enforce_attendance_integrity() RETURNS trigger
LANGUAGE plpgsql
SET search_path = atithi_v14, pg_temp AS $$
DECLARE
  v_prop UUID; v_start TIMESTAMPTZ; v_end TIMESTAMPTZ;
  v_step1_actor UUID; v_step2_actor UUID; v_role TEXT; v_active BOOLEAN;
BEGIN
  SELECT b.property_id, b.starts_at, b.ends_at INTO v_prop, v_start, v_end
    FROM atithi_v14.assignments a JOIN atithi_v14.bookings b
      ON b.tenant_id = a.tenant_id AND b.id = a.booking_id
   WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.assignment_id;

  SELECT role, active INTO v_role, v_active FROM atithi_v14.actors
   WHERE tenant_id = NEW.tenant_id AND id = NEW.actor_id;
  IF NOT COALESCE(v_active, false) THEN
    RAISE EXCEPTION 'Inactive actor cannot record attendance events';
  END IF;

  IF NEW.step IN (1, 2) THEN
    IF NEW.at_time < v_start - interval '3 hours' OR NEW.at_time > v_end + interval '3 hours' THEN
      RAISE EXCEPTION 'Clock timestamp outside scheduled event window (+/- 3h)';
    END IF;
  ELSE
    IF NEW.at_time > v_end + interval '48 hours' THEN
      RAISE EXCEPTION 'Verification exceeds 48h post-event sign-off window';
    END IF;
    IF v_role <> 'HOTEL_MANAGER' THEN
      RAISE EXCEPTION 'Only HOTEL_MANAGER may verify step 3 attendance';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM atithi_v14.property_delegations
       WHERE tenant_id = NEW.tenant_id AND actor_id = NEW.actor_id
         AND property_id = v_prop AND revoked_at IS NULL
    ) THEN
      RAISE EXCEPTION 'Manager lacks active delegation for this property';
    END IF;
    SELECT actor_id INTO v_step1_actor FROM atithi_v14.attendance_events
     WHERE tenant_id = NEW.tenant_id AND assignment_id = NEW.assignment_id AND step = 1;
    SELECT actor_id INTO v_step2_actor FROM atithi_v14.attendance_events
     WHERE tenant_id = NEW.tenant_id AND assignment_id = NEW.assignment_id AND step = 2;
    IF NEW.actor_id IN (v_step1_actor, v_step2_actor) THEN
      RAISE EXCEPTION 'Self-verification blocked: verifier must differ from clock-in and clock-out actors';
    END IF;
  END IF;
  RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS trg_attendance_integrity ON attendance_events;
CREATE TRIGGER trg_attendance_integrity
  BEFORE INSERT ON attendance_events
  FOR EACH ROW EXECUTE FUNCTION enforce_attendance_integrity();

-- First-class Signed Banquet Report lifecycle (immutable version chain, strict INSERT/UPDATE/DELETE guards)
CREATE TABLE IF NOT EXISTS banquet_reports (
  tenant_id       UUID NOT NULL,
  booking_id      UUID NOT NULL,
  id              UUID NOT NULL,
  version         INTEGER NOT NULL CHECK (version >= 1),
  supersedes_id   UUID,
  billing_period  CHAR(7) NOT NULL CHECK (billing_period ~ '^\d{4}-\d{2}$'),
  status          TEXT NOT NULL CHECK (status IN ('DRAFT','SUBMITTED','ACCEPTED','REJECTED','SUPERSEDED')),
  submitted_by    UUID NOT NULL,
  reviewed_by     UUID,
  evidence_hash   TEXT NOT NULL CHECK (evidence_hash ~ '^[a-f0-9]{64}$'),
  accepted_at     TIMESTAMPTZ,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, booking_id, version),
  CHECK (reviewed_by IS NULL OR reviewed_by <> submitted_by),
  CHECK (status <> 'ACCEPTED' OR (reviewed_by IS NOT NULL AND accepted_at IS NOT NULL)),
  CHECK ((version = 1 AND supersedes_id IS NULL) OR (version > 1 AND supersedes_id IS NOT NULL)),
  FOREIGN KEY (tenant_id, booking_id) REFERENCES bookings(tenant_id, id),
  FOREIGN KEY (tenant_id, supersedes_id) REFERENCES banquet_reports(tenant_id, id),
  FOREIGN KEY (tenant_id, submitted_by) REFERENCES actors(tenant_id, id),
  FOREIGN KEY (tenant_id, reviewed_by) REFERENCES actors(tenant_id, id)
);

-- At most ONE active ACCEPTED billable report per booking
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_accepted_report_per_booking
  ON banquet_reports (tenant_id, booking_id)
  WHERE status = 'ACCEPTED';

-- [V14.2 FIX] Strict INSERT, UPDATE, DELETE lifecycle & delegation guards + pinned search_path
CREATE OR REPLACE FUNCTION guard_banquet_report_integrity() RETURNS trigger
LANGUAGE plpgsql
SET search_path = atithi_v14, pg_temp AS $$
DECLARE
  v_prop UUID;
  v_role TEXT;
  v_active BOOLEAN;
  v_prev_booking UUID;
  v_prev_version INTEGER;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Banquet reports cannot be deleted — issue a linked correction version instead';
  END IF;

  SELECT property_id INTO v_prop FROM atithi_v14.bookings WHERE tenant_id = NEW.tenant_id AND id = NEW.booking_id;
  IF v_prop IS NULL THEN
    RAISE EXCEPTION 'Booking % not found in tenant %', NEW.booking_id, NEW.tenant_id;
  END IF;

  IF TG_OP = 'INSERT' THEN
    -- Prevent inserting pre-ACCEPTED / pre-REJECTED / pre-SUPERSEDED rows bypassing workflow
    IF NEW.status NOT IN ('DRAFT','SUBMITTED') THEN
      RAISE EXCEPTION 'New banquet reports must start in DRAFT or SUBMITTED status (got %)', NEW.status;
    END IF;
    IF EXISTS (SELECT 1 FROM atithi_v14.cancellations WHERE tenant_id = NEW.tenant_id AND booking_id = NEW.booking_id) THEN
      RAISE EXCEPTION 'Cannot create banquet report on a cancelled booking';
    END IF;
    SELECT role, active INTO v_role, v_active FROM atithi_v14.actors WHERE tenant_id = NEW.tenant_id AND id = NEW.submitted_by;
    IF NOT COALESCE(v_active, false) OR NOT EXISTS (
      SELECT 1 FROM atithi_v14.property_delegations
       WHERE tenant_id = NEW.tenant_id AND actor_id = NEW.submitted_by
         AND property_id = v_prop AND revoked_at IS NULL
    ) THEN
      RAISE EXCEPTION 'Report submitter must be active and delegated to this property';
    END IF;
    IF NEW.version > 1 THEN
      SELECT booking_id, version INTO v_prev_booking, v_prev_version
        FROM atithi_v14.banquet_reports
       WHERE tenant_id = NEW.tenant_id AND id = NEW.supersedes_id;
      IF v_prev_booking IS NULL OR v_prev_booking <> NEW.booking_id OR v_prev_version <> NEW.version - 1 THEN
        RAISE EXCEPTION 'supersedes_id must reference version % of the same booking', NEW.version - 1;
      END IF;
    END IF;
    IF NEW.reviewed_by IS NOT NULL OR NEW.accepted_at IS NOT NULL THEN
      RAISE EXCEPTION 'New reports cannot carry pre-populated reviewer sign-off fields';
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.id <> OLD.id OR NEW.tenant_id <> OLD.tenant_id
       OR NEW.booking_id <> OLD.booking_id OR NEW.version <> OLD.version
       OR NEW.supersedes_id IS DISTINCT FROM OLD.supersedes_id
       OR NEW.evidence_hash <> OLD.evidence_hash OR NEW.submitted_by <> OLD.submitted_by
       OR NEW.billing_period <> OLD.billing_period THEN
      RAISE EXCEPTION 'Report evidence and chain fields are immutable — create a new version instead';
    END IF;
    IF NOT (
      (OLD.status = 'DRAFT'     AND NEW.status = 'SUBMITTED') OR
      (OLD.status = 'SUBMITTED' AND NEW.status IN ('ACCEPTED','REJECTED')) OR
      (OLD.status = 'ACCEPTED'  AND NEW.status = 'SUPERSEDED')
    ) THEN
      RAISE EXCEPTION 'Illegal report transition % -> %', OLD.status, NEW.status;
    END IF;
  END IF;

  IF NEW.status = 'ACCEPTED' THEN
    IF EXISTS (SELECT 1 FROM atithi_v14.cancellations WHERE tenant_id = NEW.tenant_id AND booking_id = NEW.booking_id) THEN
      RAISE EXCEPTION 'Cannot accept banquet report on a cancelled booking';
    END IF;
    SELECT role, active INTO v_role, v_active FROM atithi_v14.actors WHERE tenant_id = NEW.tenant_id AND id = NEW.reviewed_by;
    IF v_role <> 'HOTEL_MANAGER' OR NOT COALESCE(v_active, false) OR NOT EXISTS (
      SELECT 1 FROM atithi_v14.property_delegations
       WHERE tenant_id = NEW.tenant_id AND actor_id = NEW.reviewed_by
         AND property_id = v_prop AND revoked_at IS NULL
    ) THEN
      RAISE EXCEPTION 'Report acceptance requires active HOTEL_MANAGER delegated to this property';
    END IF;
  END IF;
  RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS trg_banquet_report_integrity ON banquet_reports;
CREATE TRIGGER trg_banquet_report_integrity
  BEFORE INSERT OR UPDATE OR DELETE ON banquet_reports
  FOR EACH ROW EXECUTE FUNCTION guard_banquet_report_integrity();

-- Append-only Double-Entry Ledger WITH Reversal & Dispute Support
-- [D-04 FIX] Canonical 9-event taxonomy matched 1:1 with TypeScript LEDGER_EVENT_TYPES
-- (Legacy aliases mapped: EARN->SHIFT_RECOGNITION, REFUND->CANCELLATION_REFUND, REVERSAL->RECOVERY_REVERSAL)
CREATE TABLE IF NOT EXISTS journal_entries (
  tenant_id       UUID NOT NULL,
  id              UUID NOT NULL,
  idempotency_key TEXT NOT NULL,
  fingerprint     TEXT NOT NULL CHECK (fingerprint ~ '^[a-f0-9]{64}$'),
  event_type      TEXT NOT NULL CHECK (event_type IN (
                    'SAAS_SUBSCRIPTION','BOOKING_ADVANCE','SHIFT_RECOGNITION',
                    'WORKER_PAYOUT','CANCELLATION_REFUND','DISPUTE_HOLD',
                    'RECOVERY_RECOGNITION','RECOVERY_REVERSAL','RESERVE_ALLOCATION')),
  booking_id      UUID,
  report_id       UUID,
  reverses_id     UUID,
  created_xid     xid8 NOT NULL DEFAULT pg_current_xact_id(),
  recorded_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, idempotency_key),
  CHECK (event_type <> 'RECOVERY_REVERSAL' OR reverses_id IS NOT NULL),
  FOREIGN KEY (tenant_id, booking_id) REFERENCES bookings(tenant_id, id),
  FOREIGN KEY (tenant_id, report_id) REFERENCES banquet_reports(tenant_id, id),
  FOREIGN KEY (tenant_id, reverses_id) REFERENCES journal_entries(tenant_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_one_reversal_per_entry
  ON journal_entries (tenant_id, reverses_id)
  WHERE event_type = 'RECOVERY_REVERSAL';

CREATE TABLE IF NOT EXISTS journal_lines (
  tenant_id       UUID NOT NULL,
  entry_id        UUID NOT NULL,
  line_no         SMALLINT NOT NULL CHECK (line_no >= 1),
  account         TEXT NOT NULL CHECK (account IN (
                    'CASH_BANK_CLEARING','CUSTOMER_ADVANCES','EARNED_PLATFORM_REVENUE',
                    'WORKER_OBLIGATIONS','AGENCY_OBLIGATIONS','REFUND_LIABILITIES',
                    'DISPUTED_AMOUNTS','TAXES_PAYABLE','OPERATING_FUNDS','SHUTDOWN_RESERVE')),
  direction       TEXT NOT NULL CHECK (direction IN ('DEBIT','CREDIT')),
  amount_paise    BIGINT NOT NULL CHECK (amount_paise > 0),
  PRIMARY KEY (tenant_id, entry_id, line_no),
  FOREIGN KEY (tenant_id, entry_id) REFERENCES journal_entries(tenant_id, id)
);

CREATE OR REPLACE FUNCTION guard_earn_requires_acceptance() RETURNS trigger
LANGUAGE plpgsql
SET search_path = atithi_v14, pg_temp AS $$
BEGIN
  IF NEW.event_type = 'SHIFT_RECOGNITION' THEN
    IF NEW.booking_id IS NULL OR NEW.report_id IS NULL THEN
      RAISE EXCEPTION 'SHIFT_RECOGNITION requires both booking_id and report_id';
    END IF;
    IF EXISTS (SELECT 1 FROM atithi_v14.cancellations WHERE tenant_id = NEW.tenant_id AND booking_id = NEW.booking_id) THEN
      RAISE EXCEPTION 'Cannot recognize SHIFT_RECOGNITION on a cancelled booking';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM atithi_v14.banquet_reports
       WHERE tenant_id = NEW.tenant_id AND id = NEW.report_id
         AND booking_id = NEW.booking_id AND status = 'ACCEPTED'
    ) THEN
      RAISE EXCEPTION 'SHIFT_RECOGNITION requires an ACCEPTED banquet report matching this exact booking_id';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM atithi_v14.assignments a
      JOIN atithi_v14.attendance_events e
        ON e.tenant_id = a.tenant_id AND e.assignment_id = a.id AND e.step = 3
      WHERE a.tenant_id = NEW.tenant_id AND a.booking_id = NEW.booking_id
    ) THEN
      RAISE EXCEPTION 'SHIFT_RECOGNITION blocked: booking lacks step-3 verified attendance event';
    END IF;
  END IF;
  RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS trg_guard_earn ON journal_entries;
CREATE TRIGGER trg_guard_earn
  BEFORE INSERT ON journal_entries
  FOR EACH ROW EXECUTE FUNCTION guard_earn_requires_acceptance();

-- [V14.1/V14.2 P0 FIX] Explicit IF TG_TABLE_NAME branch (prevents 42703) + pinned search_path (prevents 42P01)
CREATE OR REPLACE FUNCTION verify_entry_complete_and_balanced() RETURNS trigger
LANGUAGE plpgsql
SET search_path = atithi_v14, pg_temp AS $$
DECLARE v_entry UUID; v_count INTEGER; v_delta BIGINT;
BEGIN
  IF TG_TABLE_NAME = 'journal_entries' THEN
    v_entry := NEW.id;
  ELSE
    v_entry := NEW.entry_id;
  END IF;

  SELECT COUNT(*), COALESCE(SUM(CASE WHEN direction='DEBIT' THEN amount_paise ELSE -amount_paise END), 0)
    INTO v_count, v_delta FROM atithi_v14.journal_lines
   WHERE tenant_id = NEW.tenant_id AND entry_id = v_entry;

  IF v_count < 2 THEN
    RAISE EXCEPTION 'Incomplete journal entry % (lines=%, min 2 required)', v_entry, v_count;
  END IF;
  IF v_delta <> 0 THEN
    RAISE EXCEPTION 'Unbalanced journal entry % (delta=% paise)', v_entry, v_delta;
  END IF;
  RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS trg_entry_min_lines ON journal_entries;
CREATE CONSTRAINT TRIGGER trg_entry_min_lines
  AFTER INSERT ON journal_entries
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION verify_entry_complete_and_balanced();

DROP TRIGGER IF EXISTS trg_entry_balanced ON journal_lines;
CREATE CONSTRAINT TRIGGER trg_entry_balanced
  AFTER INSERT ON journal_lines
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION verify_entry_complete_and_balanced();

-- [D-06 FIX] Pin search_path on deny_mutation()
CREATE OR REPLACE FUNCTION deny_mutation() RETURNS trigger
LANGUAGE plpgsql
SET search_path = atithi_v14, pg_temp AS $$
BEGIN RAISE EXCEPTION 'Append-only ledger/audit table — append a RECOVERY_REVERSAL instead'; END; $$;

-- [D-19 P0 FIX] Seal committed journal entries: reject any journal_lines INSERT outside the entry's creating transaction
CREATE OR REPLACE FUNCTION guard_journal_line_same_tx() RETURNS trigger
LANGUAGE plpgsql
SET search_path = atithi_v14, pg_temp AS $$
DECLARE v_created_xid xid8;
BEGIN
  SELECT created_xid INTO v_created_xid
    FROM atithi_v14.journal_entries
   WHERE tenant_id = NEW.tenant_id AND id = NEW.entry_id;
  IF v_created_xid IS NULL THEN
    RAISE EXCEPTION 'Journal entry % not found in tenant %', NEW.entry_id, NEW.tenant_id;
  END IF;
  IF v_created_xid <> pg_current_xact_id() THEN
    RAISE EXCEPTION 'Journal entry % is already committed and sealed — append a linked RECOVERY_REVERSAL or adjustment entry instead', NEW.entry_id;
  END IF;
  RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS trg_journal_line_same_tx ON atithi_v14.journal_lines;
CREATE TRIGGER trg_journal_line_same_tx
  BEFORE INSERT ON atithi_v14.journal_lines
  FOR EACH ROW EXECUTE FUNCTION atithi_v14.guard_journal_line_same_tx();

-- [D-17 P1 FIX] Persistent, restart-safe webhook replay table with fail-closed RLS + monotonic transition guard
CREATE TABLE IF NOT EXISTS atithi_v14.webhook_events (
  tenant_id           UUID NOT NULL,
  provider            TEXT NOT NULL CHECK (provider IN ('RAZORPAY','RAZORPAY_ROUTE','MANUAL_SANDBOX')),
  provider_event_id   TEXT NOT NULL CHECK (length(provider_event_id) BETWEEN 1 AND 128),
  payload_fingerprint TEXT NOT NULL CHECK (payload_fingerprint ~ '^[a-f0-9]{64}$'),
  signature_verified  BOOLEAN NOT NULL CHECK (signature_verified = true),
  status              TEXT NOT NULL CHECK (status IN ('RECEIVED','PROCESSED','FAILED','IGNORED')),
  received_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  processed_at        TIMESTAMPTZ,
  PRIMARY KEY (tenant_id, provider, provider_event_id),
  FOREIGN KEY (tenant_id) REFERENCES atithi_v14.tenants(id)
);

CREATE OR REPLACE FUNCTION atithi_v14.guard_webhook_event_transition() RETURNS trigger
LANGUAGE plpgsql
SET search_path = atithi_v14, pg_temp AS $$
BEGIN
  IF OLD.status = 'PROCESSED' AND NEW.status <> 'PROCESSED' THEN
    RAISE EXCEPTION 'Illegal webhook_events rollback % -> %', OLD.status, NEW.status;
  END IF;
  IF OLD.status = 'IGNORED' AND NEW.status <> 'IGNORED' THEN
    RAISE EXCEPTION 'Illegal webhook_events rollback % -> %', OLD.status, NEW.status;
  END IF;
  IF OLD.status = 'FAILED' AND NEW.status = 'RECEIVED' THEN
    RAISE EXCEPTION 'Illegal webhook_events rollback % -> %', OLD.status, NEW.status;
  END IF;
  IF NEW.payload_fingerprint <> OLD.payload_fingerprint THEN
    RAISE EXCEPTION 'webhook_events payload_fingerprint is immutable';
  END IF;
  IF NEW.provider_event_id IS DISTINCT FROM OLD.provider_event_id THEN
    RAISE EXCEPTION 'webhook_events provider_event_id is immutable';
  END IF;
  IF NEW.provider IS DISTINCT FROM OLD.provider THEN
    RAISE EXCEPTION 'webhook_events provider is immutable';
  END IF;
  RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS trg_webhook_event_transition ON atithi_v14.webhook_events;
CREATE TRIGGER trg_webhook_event_transition
  BEFORE UPDATE ON atithi_v14.webhook_events
  FOR EACH ROW EXECUTE FUNCTION atithi_v14.guard_webhook_event_transition();

-- [V14.21.1 P3] Dedicated TRUNCATE guard with accurate error message (not RECOVERY_REVERSAL)
CREATE OR REPLACE FUNCTION atithi_v14.deny_webhook_event_truncate() RETURNS trigger
LANGUAGE plpgsql SET search_path = atithi_v14, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'webhook_events is append-only (do not truncate webhook audit records).';
END; $$;

DROP TRIGGER IF EXISTS trg_webhook_events_no_truncate ON atithi_v14.webhook_events;
CREATE TRIGGER trg_webhook_events_no_truncate
  BEFORE TRUNCATE ON atithi_v14.webhook_events
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_v14.deny_webhook_event_truncate();

-- [V14.21 S-10] Block row-level deletion of webhook_events audit records
CREATE OR REPLACE FUNCTION atithi_v14.deny_webhook_event_delete() RETURNS trigger
LANGUAGE plpgsql SET search_path = atithi_v14, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'webhook_events is append-only (do not delete webhook audit records).';
END; $$;

DROP TRIGGER IF EXISTS trg_webhook_events_no_delete ON atithi_v14.webhook_events;
CREATE TRIGGER trg_webhook_events_no_delete
  BEFORE DELETE ON atithi_v14.webhook_events
  FOR EACH ROW EXECUTE FUNCTION atithi_v14.deny_webhook_event_delete();

-- [F-02 / V14.14 / V14.20 FIX] Durable transactional payout outbox table with tenant-scoped idempotency, SLA timestamps & RLS
-- NOTE: U+0000 (NUL) is natively rejected by PostgreSQL TEXT input (SQLSTATE 22021); \u0000 is invalid in PG E'...' literals.
CREATE TABLE IF NOT EXISTS atithi_v14.payout_outbox (
  tenant_id           UUID NOT NULL,
  id                  UUID NOT NULL,
  idempotency_key     TEXT NOT NULL CHECK (length(idempotency_key) BETWEEN 1 AND 128 AND length(regexp_replace(idempotency_key, E'[\\s\\u000B\\u00A0\\u00AD\\u034F\\u061C\\u115F\\u1160\\u180E\\u2007-\\u200F\\u2028-\\u202F\\u205F\\u2060\\u2061-\\u2069\\u3000\\u3164\\uFE0F\\uFEFF]+', '', 'g')) > 0),
  amount_paise        BIGINT NOT NULL CHECK (amount_paise > 0 AND amount_paise <= 9007199254740991),
  channel             TEXT NOT NULL CHECK (channel IN ('UPI','IMPS','NEFT','BANK_TRANSFER')),
  status              TEXT NOT NULL CHECK (status IN ('PENDING','DISPATCHING','RETRY_WAIT','SUCCEEDED','DEAD_LETTER')),
  attempts            SMALLINT NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts        SMALLINT NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 12),
  provider_utr        TEXT,
  last_error          TEXT,
  next_attempt_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_dispatched_at  TIMESTAMPTZ,
  settled_at          TIMESTAMPTZ,
  claim_owner         TEXT,
  claim_generation    INTEGER NOT NULL DEFAULT 0 CHECK (claim_generation >= 0),
  lease_expires_at    TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, idempotency_key),
  CHECK (
    status <> 'SUCCEEDED'
    OR (
      provider_utr IS NOT NULL
      AND length(regexp_replace(provider_utr, E'[\\s\\u000B\\u00A0\\u00AD\\u034F\\u061C\\u115F\\u1160\\u180E\\u2007-\\u200F\\u2028-\\u202F\\u205F\\u2060\\u2061-\\u2069\\u3000\\u3164\\uFE0F\\uFEFF]+', '', 'g')) >= 6
      AND regexp_replace(provider_utr, E'[\\s\\u000B\\u0085\\u00A0\\u00AD\\u034F\\u061C\\u115F\\u1160\\u180E\\u2007-\\u200F\\u2028-\\u202F\\u205F\\u2060\\u2061-\\u2069\\u3000\\u3164\\uFE0F\\uFEFF]+', '', 'g') ~ '^(?=.*[A-Za-z0-9])[A-Za-z0-9_-]{6,}$'
      AND last_dispatched_at IS NOT NULL
      AND settled_at IS NOT NULL
    )
  ),
  CHECK (last_dispatched_at IS NULL OR last_dispatched_at >= created_at),
  CHECK (
    settled_at IS NULL
    OR (
      last_dispatched_at IS NOT NULL
      AND settled_at >= last_dispatched_at
      AND settled_at >= created_at
    )
  ),
  FOREIGN KEY (tenant_id) REFERENCES atithi_v14.tenants(id)
);

-- [V14.15.1 / V14.16 N-2] Case-insensitive unique UTR index aligned with CHECK (strips ALL whitespace incl. spaces inside UTR)
CREATE UNIQUE INDEX IF NOT EXISTS uq_payout_outbox_norm_utr
  ON atithi_v14.payout_outbox (
    upper(
      regexp_replace(
        provider_utr,
        E'[\\s\\u000B\\u00A0\\u00AD\\u034F\\u061C\\u115F\\u1160\\u180E\\u2007-\\u200F\\u2028-\\u202F\\u205F\\u2060\\u2061-\\u2069\\u3000\\u3164\\uFE0F\\uFEFF]+',
        '',
        'g'
      )
    )
  )
  WHERE provider_utr IS NOT NULL;

-- [V14.15.1] Prevent timestamp backdating and lock SUCCEEDED payout_outbox rows immutable (except audit notes in last_error)
CREATE OR REPLACE FUNCTION atithi_v14.guard_payout_outbox_update() RETURNS trigger
LANGUAGE plpgsql SET search_path = atithi_v14, pg_temp AS $$
BEGIN
  IF NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'payout_outbox.created_at is immutable';
  END IF;
  IF OLD.last_dispatched_at IS NOT NULL AND (NEW.last_dispatched_at IS NULL OR NEW.last_dispatched_at < OLD.last_dispatched_at) THEN
    RAISE EXCEPTION 'payout_outbox.last_dispatched_at cannot be cleared or backdated';
  END IF;
  IF OLD.settled_at IS NOT NULL AND (NEW.settled_at IS NULL OR NEW.settled_at < OLD.settled_at) THEN
    RAISE EXCEPTION 'payout_outbox.settled_at cannot be cleared or backdated';
  END IF;
  IF OLD.status IN ('SUCCEEDED', 'DEAD_LETTER') THEN
    IF NEW.tenant_id <> OLD.tenant_id
      OR NEW.id <> OLD.id
      OR NEW.idempotency_key <> OLD.idempotency_key
      OR NEW.amount_paise <> OLD.amount_paise
      OR NEW.channel <> OLD.channel
      OR NEW.status <> OLD.status
      OR NEW.attempts <> OLD.attempts
      OR NEW.max_attempts <> OLD.max_attempts
      OR NEW.provider_utr IS DISTINCT FROM OLD.provider_utr
      OR NEW.next_attempt_at <> OLD.next_attempt_at
      OR NEW.last_dispatched_at IS DISTINCT FROM OLD.last_dispatched_at
      OR NEW.settled_at IS DISTINCT FROM OLD.settled_at
      OR NEW.claim_owner IS DISTINCT FROM OLD.claim_owner
      OR NEW.claim_generation <> OLD.claim_generation
      OR NEW.lease_expires_at IS DISTINCT FROM OLD.lease_expires_at
    THEN
      RAISE EXCEPTION 'Terminal payout_outbox rows (SUCCEEDED / DEAD_LETTER) are immutable except audit notes (last_error)';
    END IF;
  END IF;
  RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS trg_payout_outbox_immutable ON atithi_v14.payout_outbox;
CREATE TRIGGER trg_payout_outbox_immutable
  BEFORE UPDATE ON atithi_v14.payout_outbox
  FOR EACH ROW EXECUTE FUNCTION atithi_v14.guard_payout_outbox_update();

-- [V14.17 P1] Block deletion of terminal SUCCEEDED / DEAD_LETTER payout_outbox rows (audit trail immutability)
CREATE OR REPLACE FUNCTION atithi_v14.guard_payout_outbox_delete() RETURNS trigger
LANGUAGE plpgsql SET search_path = atithi_v14, pg_temp AS $$
BEGIN
  IF OLD.status IN ('SUCCEEDED', 'DEAD_LETTER') THEN
    RAISE EXCEPTION 'Terminal payout_outbox row (%) cannot be deleted (audit trail immutable)', OLD.status;
  END IF;
  RETURN OLD;
END; $$;

DROP TRIGGER IF EXISTS trg_payout_outbox_no_delete_terminal ON atithi_v14.payout_outbox;
CREATE TRIGGER trg_payout_outbox_no_delete_terminal
  BEFORE DELETE ON atithi_v14.payout_outbox
  FOR EACH ROW EXECUTE FUNCTION atithi_v14.guard_payout_outbox_delete();

-- [V14.21.1 P3] Dedicated TRUNCATE guard with accurate error message (not RECOVERY_REVERSAL)
CREATE OR REPLACE FUNCTION atithi_v14.deny_payout_outbox_truncate() RETURNS trigger
LANGUAGE plpgsql SET search_path = atithi_v14, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'payout_outbox is audit-protected (do not truncate payout outbox records).';
END; $$;

DROP TRIGGER IF EXISTS trg_payout_outbox_no_truncate ON atithi_v14.payout_outbox;
CREATE TRIGGER trg_payout_outbox_no_truncate
  BEFORE TRUNCATE ON atithi_v14.payout_outbox
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_v14.deny_payout_outbox_truncate();

-- [V14.15 / V14.16 N-1] Persistent single-use QR token redemption registry (global jti uniqueness + full Unicode whitespace CHECK + tenant RLS)
CREATE TABLE IF NOT EXISTS atithi_v14.qr_token_redemptions (
  tenant_id      UUID NOT NULL,
  jti            TEXT NOT NULL CHECK (length(jti) BETWEEN 1 AND 128 AND regexp_replace(jti, E'[\\s\\u000B\\u00A0\\u00AD\\u034F\\u061C\\u115F\\u1160\\u180E\\u2007-\\u200F\\u2028-\\u202F\\u205F\\u2060\\u2061-\\u2069\\u3000\\u3164\\uFE0F\\uFEFF]+', '', 'g') <> ''),
  venue_id       TEXT NOT NULL CHECK (length(venue_id) BETWEEN 1 AND 128 AND regexp_replace(venue_id, E'[\\s\\u000B\\u00A0\\u00AD\\u034F\\u061C\\u115F\\u1160\\u180E\\u2007-\\u200F\\u2028-\\u202F\\u205F\\u2060\\u2061-\\u2069\\u3000\\u3164\\uFE0F\\uFEFF]+', '', 'g') <> ''),
  assignment_id  TEXT NOT NULL CHECK (length(assignment_id) BETWEEN 1 AND 128 AND regexp_replace(assignment_id, E'[\\s\\u000B\\u00A0\\u00AD\\u034F\\u061C\\u115F\\u1160\\u180E\\u2007-\\u200F\\u2028-\\u202F\\u205F\\u2060\\u2061-\\u2069\\u3000\\u3164\\uFE0F\\uFEFF]+', '', 'g') <> ''),
  expires_at     TIMESTAMPTZ NOT NULL,
  redeemed_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, jti),
  CHECK (expires_at >= redeemed_at),
  FOREIGN KEY (tenant_id) REFERENCES atithi_v14.tenants(id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_qr_redemptions_jti
  ON atithi_v14.qr_token_redemptions (jti);

-- [V14.17 P1 / V14.18 P2-E] Append-only QR redemption registry: accurate error message (no RECOVERY_REVERSAL reference)
CREATE OR REPLACE FUNCTION atithi_v14.deny_qr_redemption_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path = atithi_v14, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'qr_token_redemptions is append-only (do not mutate or un-redeem QR tokens).';
END; $$;

DROP TRIGGER IF EXISTS trg_qr_token_redemptions_immutable ON atithi_v14.qr_token_redemptions;
CREATE TRIGGER trg_qr_token_redemptions_immutable
  BEFORE UPDATE OR DELETE ON atithi_v14.qr_token_redemptions
  FOR EACH ROW EXECUTE FUNCTION atithi_v14.deny_qr_redemption_mutation();

DROP TRIGGER IF EXISTS trg_qr_token_redemptions_no_truncate ON atithi_v14.qr_token_redemptions;
CREATE TRIGGER trg_qr_token_redemptions_no_truncate
  BEFORE TRUNCATE ON atithi_v14.qr_token_redemptions
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_v14.deny_qr_redemption_mutation();

-- [V14.18 / V14.20] Append-only sanitized in-app shift messages (DLP-redacted body, consistency CHECKs, TRUNCATE guard, forced RLS)
CREATE TABLE IF NOT EXISTS atithi_v14.shift_messages (
  id              UUID NOT NULL,
  tenant_id       UUID NOT NULL,
  shift_id        TEXT NOT NULL CHECK (length(shift_id) BETWEEN 1 AND 128 AND length(regexp_replace(shift_id, E'[\\s\\u000B\\u00A0\\u00AD\\u034F\\u061C\\u115F\\u1160\\u180E\\u2007-\\u200F\\u2028-\\u202F\\u205F\\u2060\\u2061-\\u2069\\u3000\\u3164\\uFE0F\\uFEFF]+', '', 'g')) > 0),
  sender_role     TEXT NOT NULL CHECK (length(sender_role) BETWEEN 1 AND 64),
  sender_id       TEXT,
  body_sanitized  TEXT NOT NULL CHECK (length(body_sanitized) BETWEEN 1 AND 2000 AND length(regexp_replace(body_sanitized, E'[\\s\\u000B\\u00A0\\u00AD\\u034F\\u061C\\u115F\\u1160\\u180E\\u2007-\\u200F\\u2028-\\u202F\\u205F\\u2060\\u2061-\\u2069\\u3000\\u3164\\uFE0F\\uFEFF]+', '', 'g')) > 0),
  leak_blocked    BOOLEAN NOT NULL DEFAULT false,
  leak_codes      TEXT[] NOT NULL DEFAULT '{}',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CHECK (leak_blocked = (cardinality(leak_codes) > 0)),
  CHECK (leak_codes <@ ARRAY['PHONE_NUMBER_LEAK','UPI_HANDLE_LEAK','EMAIL_LEAK','OFF_APP_LINK_LEAK']::text[]),
  FOREIGN KEY (tenant_id) REFERENCES atithi_v14.tenants(id)
);

-- [V14.19 C-09] Dedicated append-only chat audit trigger with accurate error message
CREATE OR REPLACE FUNCTION atithi_v14.deny_shift_message_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path = atithi_v14, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'shift_messages is append-only (do not mutate or delete audit chat logs).';
END; $$;

DROP TRIGGER IF EXISTS trg_shift_messages_immutable ON atithi_v14.shift_messages;
CREATE TRIGGER trg_shift_messages_immutable
  BEFORE UPDATE OR DELETE ON atithi_v14.shift_messages
  FOR EACH ROW EXECUTE FUNCTION atithi_v14.deny_shift_message_mutation();

DROP TRIGGER IF EXISTS trg_shift_messages_no_truncate ON atithi_v14.shift_messages;
CREATE TRIGGER trg_shift_messages_no_truncate
  BEFORE TRUNCATE ON atithi_v14.shift_messages
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_v14.deny_shift_message_mutation();

-- [V14.21] Atomic Sponsor Budget Wallets & Append-Only Reservations (zero out-of-pocket trial subsidy burn)
CREATE TABLE IF NOT EXISTS atithi_v14.sponsor_budget_wallets (
  tenant_id           UUID NOT NULL,
  id                  UUID NOT NULL,
  label               TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 128 AND btrim(label) <> ''),
  owner_user_id       TEXT,
  total_funded_paise  BIGINT NOT NULL DEFAULT 0 CHECK (total_funded_paise >= 0 AND total_funded_paise <= 9007199254740991),
  reserved_paise      BIGINT NOT NULL DEFAULT 0 CHECK (reserved_paise >= 0 AND reserved_paise <= total_funded_paise),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id) REFERENCES atithi_v14.tenants(id)
);

CREATE TABLE IF NOT EXISTS atithi_v14.sponsor_budget_reservations (
  tenant_id           UUID NOT NULL,
  id                  UUID NOT NULL,
  wallet_id           UUID NOT NULL,
  idempotency_key     TEXT NOT NULL CHECK (length(idempotency_key) BETWEEN 1 AND 128 AND btrim(idempotency_key) <> ''),
  trial_hotel_ref     TEXT NOT NULL CHECK (length(trial_hotel_ref) BETWEEN 1 AND 128 AND btrim(trial_hotel_ref) <> ''),
  amount_paise        BIGINT NOT NULL CHECK (amount_paise > 0 AND amount_paise <= 9007199254740991) CHECK (amount_paise >= 77500),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, idempotency_key),
  FOREIGN KEY (tenant_id) REFERENCES atithi_v14.tenants(id),
  FOREIGN KEY (tenant_id, wallet_id) REFERENCES atithi_v14.sponsor_budget_wallets(tenant_id, id)
);

CREATE OR REPLACE FUNCTION atithi_v14.deny_sponsor_budget_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path = atithi_v14, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'sponsor_budget_wallets/reservations are audit-protected (do not truncate or mutate reservations).';
END; $$;

-- [V14.22.1 L-01] Role-based & pg_trigger_depth() guard (no forgeable custom GUC).
-- Direct UPDATE outside a nested SECURITY DEFINER reservation trigger has pg_trigger_depth() = 1
-- (and non-trigger context has pg_trigger_depth() = 0), so blocking pg_trigger_depth() < 2
-- plus blocking current_user = 'app_runtime' prevents untrusted tampering with both columns.
CREATE OR REPLACE FUNCTION atithi_v14.guard_sponsor_budget_wallet_update() RETURNS trigger
LANGUAGE plpgsql SET search_path = atithi_v14, pg_temp AS $$
BEGIN
  IF (NEW.reserved_paise IS DISTINCT FROM OLD.reserved_paise
      OR NEW.total_funded_paise IS DISTINCT FROM OLD.total_funded_paise)
     AND (pg_trigger_depth() = 0 OR pg_trigger_depth() < 2 OR current_user = 'app_runtime') THEN
    RAISE EXCEPTION 'Direct update of sponsor_budget_wallets.reserved_paise or total_funded_paise is forbidden; insert into sponsor_budget_reservations instead.';
  END IF;
  RETURN NEW;
END; $$;

-- [V14.22.2 L-16] Reject pre-tampered initial reserved_paise <> 0 on wallet creation
CREATE OR REPLACE FUNCTION atithi_v14.guard_sponsor_budget_wallet_insert() RETURNS trigger
LANGUAGE plpgsql SET search_path = atithi_v14, pg_temp AS $$
BEGIN
  IF NEW.reserved_paise <> 0 THEN
    RAISE EXCEPTION 'Initial sponsor_budget_wallets.reserved_paise must be 0 on INSERT (got %)', NEW.reserved_paise
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END; $$;

-- [V14.22.1 L-01 + V14.22.2 L-16 + R-02] SECURITY DEFINER + exact trigger context guard + tenant-bound FOR NO KEY UPDATE
CREATE OR REPLACE FUNCTION atithi_v14.reserve_sponsor_budget_atomic() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = atithi_v14, pg_temp AS $$
DECLARE
  v_total BIGINT;
  v_reserved BIGINT;
BEGIN
  IF TG_TABLE_SCHEMA <> 'atithi_v14'
     OR TG_RELID <> 'atithi_v14.sponsor_budget_reservations'::regclass
     OR TG_TABLE_NAME <> 'sponsor_budget_reservations'
     OR TG_OP <> 'INSERT'
     OR TG_LEVEL <> 'ROW'
     OR TG_WHEN <> 'AFTER' THEN
    RAISE EXCEPTION 'Unauthorized trigger invocation';
  END IF;

  SELECT total_funded_paise, reserved_paise
    INTO v_total, v_reserved
    FROM atithi_v14.sponsor_budget_wallets
   WHERE id = NEW.wallet_id AND tenant_id = NEW.tenant_id
   FOR NO KEY UPDATE;

  IF v_total IS NULL THEN
    RAISE EXCEPTION 'Sponsor budget wallet % not found in tenant %', NEW.wallet_id, NEW.tenant_id;
  END IF;

  IF NEW.amount_paise > (v_total - v_reserved) THEN
    RAISE EXCEPTION 'Insufficient sponsor budget (available=% < requested=%)',
      (v_total - v_reserved), NEW.amount_paise
      USING ERRCODE = '23514';
  END IF;

  UPDATE atithi_v14.sponsor_budget_wallets
     SET reserved_paise = reserved_paise + NEW.amount_paise,
         updated_at = now()
   WHERE id = NEW.wallet_id AND tenant_id = NEW.tenant_id;

  RETURN NEW;
END; $$;

REVOKE ALL ON FUNCTION atithi_v14.reserve_sponsor_budget_atomic() FROM PUBLIC;
-- [V14.22.3 L-19 / V14.23.1 L-18 / V14.23.2 L-25] Least-privilege lock: funding adjustments use a separate privileged funding path.
REVOKE INSERT, UPDATE, DELETE ON atithi_v14.sponsor_budget_wallets FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON atithi_v14.sponsor_budget_wallets FROM app_runtime;
    REVOKE EXECUTE ON FUNCTION atithi_v14.reserve_sponsor_budget_atomic() FROM app_runtime;
  END IF;
END $$;

DROP TRIGGER IF EXISTS trg_sponsor_budget_wallets_guard_insert ON atithi_v14.sponsor_budget_wallets;
CREATE TRIGGER trg_sponsor_budget_wallets_guard_insert
  BEFORE INSERT ON atithi_v14.sponsor_budget_wallets
  FOR EACH ROW EXECUTE FUNCTION atithi_v14.guard_sponsor_budget_wallet_insert();

DROP TRIGGER IF EXISTS trg_sponsor_budget_wallets_guard_reserved ON atithi_v14.sponsor_budget_wallets;
CREATE TRIGGER trg_sponsor_budget_wallets_guard_reserved
  BEFORE UPDATE ON atithi_v14.sponsor_budget_wallets
  FOR EACH ROW EXECUTE FUNCTION atithi_v14.guard_sponsor_budget_wallet_update();

DROP TRIGGER IF EXISTS trg_sponsor_budget_wallets_no_truncate ON atithi_v14.sponsor_budget_wallets;
CREATE TRIGGER trg_sponsor_budget_wallets_no_truncate
  BEFORE TRUNCATE ON atithi_v14.sponsor_budget_wallets
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_v14.deny_sponsor_budget_mutation();

-- [V14.21.2 U-01] AFTER INSERT ensures INSERT ... ON CONFLICT DO NOTHING retries never double-debit wallet
DROP TRIGGER IF EXISTS trg_sponsor_budget_reservations_atomic ON atithi_v14.sponsor_budget_reservations;
CREATE TRIGGER trg_sponsor_budget_reservations_atomic
  AFTER INSERT ON atithi_v14.sponsor_budget_reservations
  FOR EACH ROW EXECUTE FUNCTION atithi_v14.reserve_sponsor_budget_atomic();

DROP TRIGGER IF EXISTS trg_sponsor_budget_reservations_immutable ON atithi_v14.sponsor_budget_reservations;
CREATE TRIGGER trg_sponsor_budget_reservations_immutable
  BEFORE UPDATE OR DELETE ON atithi_v14.sponsor_budget_reservations
  FOR EACH ROW EXECUTE FUNCTION atithi_v14.deny_sponsor_budget_mutation();

DROP TRIGGER IF EXISTS trg_sponsor_budget_reservations_no_truncate ON atithi_v14.sponsor_budget_reservations;
CREATE TRIGGER trg_sponsor_budget_reservations_no_truncate
  BEFORE TRUNCATE ON atithi_v14.sponsor_budget_reservations
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_v14.deny_sponsor_budget_mutation();

-- [V14.26.2 P1-05] Dedicated append-only payout_reversals table (forced RLS, never truncated via last_error)
CREATE TABLE IF NOT EXISTS atithi_v14.payout_reversals (
  tenant_id         UUID NOT NULL,
  id                UUID NOT NULL,
  payout_id         UUID NOT NULL,
  provider_event_id TEXT NOT NULL CHECK (length(provider_event_id) BETWEEN 1 AND 128),
  amount_paise      BIGINT NOT NULL CHECK (amount_paise > 0 AND amount_paise <= 9007199254740991),
  reason            TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, provider_event_id),
  FOREIGN KEY (tenant_id) REFERENCES atithi_v14.tenants(id),
  FOREIGN KEY (tenant_id, payout_id) REFERENCES atithi_v14.payout_outbox(tenant_id, id)
);

CREATE OR REPLACE FUNCTION atithi_v14.deny_payout_reversal_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path = atithi_v14, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'payout_reversals is append-only (do not mutate, delete, or truncate reversal audit records).';
END; $$;

DROP TRIGGER IF EXISTS trg_payout_reversals_immutable ON atithi_v14.payout_reversals;
CREATE TRIGGER trg_payout_reversals_immutable
  BEFORE UPDATE OR DELETE ON atithi_v14.payout_reversals
  FOR EACH ROW EXECUTE FUNCTION atithi_v14.deny_payout_reversal_mutation();

DROP TRIGGER IF EXISTS trg_payout_reversals_no_truncate ON atithi_v14.payout_reversals;
CREATE TRIGGER trg_payout_reversals_no_truncate
  BEFORE TRUNCATE ON atithi_v14.payout_reversals
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_v14.deny_payout_reversal_mutation();

-- [D-03 / V14.21] Pooled Multi-Tenant RLS across ALL 18 tables (including tenants, webhook_events, payout_outbox, qr_token_redemptions, shift_messages, sponsor_budget_wallets & sponsor_budget_reservations) + payout_reversals (V14.26.2)
ALTER TABLE atithi_v14.tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_v14.tenants FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_self_isolation ON atithi_v14.tenants;
CREATE POLICY tenant_self_isolation ON atithi_v14.tenants
  USING (id = atithi_v14.require_tenant_id())
  WITH CHECK (id = atithi_v14.require_tenant_id());

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'properties','actors','property_delegations','commands','bookings',
    'cancellations','assignments','attendance_events','banquet_reports',
    'journal_entries','journal_lines','webhook_events','payout_outbox',
    'payout_reversals','qr_token_redemptions','shift_messages',
    'sponsor_budget_wallets','sponsor_budget_reservations'
  ] LOOP
    EXECUTE format('ALTER TABLE atithi_v14.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE atithi_v14.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON atithi_v14.%I', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON atithi_v14.%I USING (tenant_id = atithi_v14.require_tenant_id()) WITH CHECK (tenant_id = atithi_v14.require_tenant_id())',
      t
    );
  END LOOP;
  FOREACH t IN ARRAY ARRAY['commands','attendance_events','journal_entries','journal_lines'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS immutable_%s ON atithi_v14.%I', t, t);
    EXECUTE format('CREATE TRIGGER immutable_%s BEFORE UPDATE OR DELETE OR TRUNCATE ON atithi_v14.%I FOR EACH STATEMENT EXECUTE FUNCTION atithi_v14.deny_mutation()', t, t);
  END LOOP;
END $$;

COMMIT;
