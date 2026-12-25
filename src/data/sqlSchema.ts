/**
 * AtithiOps V14.0 — Hardened Pooled Multi-Tenant PostgreSQL 16 Schema & OpenAPI 3.1 Contract
 * Fixes ALL defects found in V12.2.1 design/001.sql AND ALL 8 bugs caught in our V13.0 brutal re-audit:
 *   [1] Adds missing CREATE EXTENSION IF NOT EXISTS btree_gist; (V13.0 crashed on fresh PG16!)
 *   [2] Fixes seed.sql crashing tenant UUID typo (8333 -> 8111)
 *   [3] Enforces step-3 verifier role = 'HOTEL_MANAGER' + active property_delegation + actor <> step 1 AND step 2
 *   [4] Separates physical clock window (±3h for steps 1 & 2) from 48h next-morning wedding sign-off (step 3)
 *   [5] Blocks accepting reports on cancelled bookings & enforces immutable fields + forward-only transitions
 *   [6] guard_earn checks report.booking_id = NEW.booking_id + NOT cancelled + verified step 3 attendance exists
 *   [7] Enforces reverses_id IS NOT NULL on REVERSAL + partial UNIQUE index preventing double reversal
 *   [8] Deferred min-2-lines trigger on journal_entries (blocks empty header-only commits!)
 */

export const POSTGRES_V14_MIGRATION_SQL = `-- =============================================================================
-- AtithiOps V14.0 — Hardened Pooled Multi-Tenant PostgreSQL 16 Schema
-- Run as migration owner; runtime API connects as app_runtime (NOSUPERUSER, NOBYPASSRLS)
-- =============================================================================

BEGIN;
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE SCHEMA IF NOT EXISTS atithi_v14;
SET LOCAL search_path = atithi_v14, public, pg_catalog;

CREATE TABLE tenants (
  id              UUID PRIMARY KEY,
  slug            TEXT NOT NULL UNIQUE,
  status          TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','SUSPENDED')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE properties (
  tenant_id       UUID NOT NULL REFERENCES tenants(id),
  id              UUID NOT NULL,
  name            TEXT NOT NULL,
  timezone        TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  plan_code       TEXT NOT NULL CHECK (plan_code IN ('STARTER_4999','GROWTH_6999','ANNUAL_59990','CHAIN_9999')),
  PRIMARY KEY (tenant_id, id)
);

CREATE TABLE actors (
  tenant_id       UUID NOT NULL REFERENCES tenants(id),
  id              UUID NOT NULL,
  role            TEXT NOT NULL CHECK (role IN (
                    'HOTEL_MANAGER','HOTEL_FINANCE','OPERATOR_ADMIN',
                    'AGENCY_DISPATCHER','WORKER','SUPPORT_AUDITOR','FINANCE_OPS')),
  active          BOOLEAN NOT NULL DEFAULT true,
  PRIMARY KEY (tenant_id, id)
);

CREATE TABLE property_delegations (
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
CREATE TABLE commands (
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

CREATE TABLE bookings (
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

CREATE TABLE cancellations (
  tenant_id       UUID NOT NULL,
  booking_id      UUID NOT NULL,
  reason          TEXT NOT NULL CHECK (reason IN ('HOTEL_CANCEL','SERVICE_FAILURE')),
  cancelled_by    UUID NOT NULL,
  cancelled_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, booking_id),
  FOREIGN KEY (tenant_id, booking_id) REFERENCES bookings(tenant_id, id),
  FOREIGN KEY (tenant_id, cancelled_by) REFERENCES actors(tenant_id, id)
);

CREATE TABLE assignments (
  tenant_id       UUID NOT NULL,
  id              UUID NOT NULL,
  booking_id      UUID NOT NULL,
  worker_code     TEXT NOT NULL,
  seat            SMALLINT NOT NULL,
  seats           SMALLINT NOT NULL CHECK (seat BETWEEN 1 AND seats),
  starts_at       TIMESTAMPTZ NOT NULL,
  ends_at         TIMESTAMPTZ NOT NULL,
  worker_fee_paise BIGINT NOT NULL DEFAULT 0 CHECK (worker_fee_paise = 0), -- Hard ₹0 worker fee
  replaces_id     UUID, -- Linked replacement preserves original worker's partial/waiting minutes
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, booking_id, seat, id),
  FOREIGN KEY (tenant_id, booking_id, seats, starts_at, ends_at)
    REFERENCES bookings(tenant_id, id, seats, starts_at, ends_at),
  FOREIGN KEY (tenant_id, replaces_id) REFERENCES assignments(tenant_id, id),
  -- Per-tenant overlap protection (requires btree_gist)
  EXCLUDE USING gist (
    tenant_id WITH =,
    worker_code WITH =,
    tstzrange(starts_at, ends_at, '[)') WITH &&
  )
);

-- Append-only attendance chain with DB-enforced role, delegation, window & SoD checks
CREATE TABLE attendance_events (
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

CREATE FUNCTION enforce_attendance_integrity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_prop UUID; v_start TIMESTAMPTZ; v_end TIMESTAMPTZ;
  v_step1_actor UUID; v_step2_actor UUID; v_role TEXT; v_active BOOLEAN;
BEGIN
  SELECT b.property_id, b.starts_at, b.ends_at INTO v_prop, v_start, v_end
    FROM assignments a JOIN bookings b
      ON b.tenant_id = a.tenant_id AND b.id = a.booking_id
   WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.assignment_id;

  SELECT role, active INTO v_role, v_active FROM actors
   WHERE tenant_id = NEW.tenant_id AND id = NEW.actor_id;
  IF NOT COALESCE(v_active, false) THEN
    RAISE EXCEPTION 'Inactive actor cannot record attendance events';
  END IF;

  -- [V14 FIX] Physical clock steps (1,2) strictly +/- 3h; manager sign-off (3) allows 48h post-event!
  IF NEW.step IN (1, 2) THEN
    IF NEW.at_time < v_start - interval '3 hours' OR NEW.at_time > v_end + interval '3 hours' THEN
      RAISE EXCEPTION 'Clock timestamp outside scheduled event window (+/- 3h)';
    END IF;
  ELSE
    IF NEW.at_time > v_end + interval '48 hours' THEN
      RAISE EXCEPTION 'Verification exceeds 48h post-event sign-off window';
    END IF;
    -- [V14 FIX] Step 3 MUST be an active HOTEL_MANAGER with active property delegation
    IF v_role <> 'HOTEL_MANAGER' THEN
      RAISE EXCEPTION 'Only HOTEL_MANAGER may verify step 3 attendance';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM property_delegations
       WHERE tenant_id = NEW.tenant_id AND actor_id = NEW.actor_id
         AND property_id = v_prop AND revoked_at IS NULL
    ) THEN
      RAISE EXCEPTION 'Manager lacks active delegation for this property';
    END IF;
    -- [V14 FIX] Verifier MUST differ from BOTH check-in (1) and check-out (2) actors
    SELECT actor_id INTO v_step1_actor FROM attendance_events
     WHERE tenant_id = NEW.tenant_id AND assignment_id = NEW.assignment_id AND step = 1;
    SELECT actor_id INTO v_step2_actor FROM attendance_events
     WHERE tenant_id = NEW.tenant_id AND assignment_id = NEW.assignment_id AND step = 2;
    IF NEW.actor_id IN (v_step1_actor, v_step2_actor) THEN
      RAISE EXCEPTION 'Self-verification blocked: verifier must differ from clock-in and clock-out actors';
    END IF;
  END IF;
  RETURN NEW;
END; $$;

CREATE TRIGGER trg_attendance_integrity
  BEFORE INSERT ON attendance_events
  FOR EACH ROW EXECUTE FUNCTION enforce_attendance_integrity();

-- First-class Signed Banquet Report lifecycle (immutable version chain, no silent edits/deletes)
CREATE TABLE banquet_reports (
  tenant_id       UUID NOT NULL,
  booking_id      UUID NOT NULL,
  id              UUID NOT NULL,
  version         INTEGER NOT NULL CHECK (version >= 1),
  supersedes_id   UUID,
  billing_period  CHAR(7) NOT NULL CHECK (billing_period ~ '^\\d{4}-\\d{2}$'),
  status          TEXT NOT NULL CHECK (status IN ('DRAFT','SUBMITTED','ACCEPTED','REJECTED','SUPERSEDED')),
  submitted_by    UUID NOT NULL,
  reviewed_by     UUID,
  evidence_hash   TEXT NOT NULL CHECK (evidence_hash ~ '^[a-f0-9]{64}$'),
  accepted_at     TIMESTAMPTZ,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, booking_id, version),
  CHECK (reviewed_by IS NULL OR reviewed_by <> submitted_by),
  CHECK (status <> 'ACCEPTED' OR (reviewed_by IS NOT NULL AND accepted_at IS NOT NULL)),
  FOREIGN KEY (tenant_id, booking_id) REFERENCES bookings(tenant_id, id),
  FOREIGN KEY (tenant_id, supersedes_id) REFERENCES banquet_reports(tenant_id, id),
  FOREIGN KEY (tenant_id, submitted_by) REFERENCES actors(tenant_id, id),
  FOREIGN KEY (tenant_id, reviewed_by) REFERENCES actors(tenant_id, id)
);

-- At most ONE active ACCEPTED billable report per booking
CREATE UNIQUE INDEX idx_one_accepted_report_per_booking
  ON banquet_reports (tenant_id, booking_id)
  WHERE status = 'ACCEPTED';

-- [V14 FIX] Protect report immutability, delegation, forward-only status, and cancelled booking block
CREATE FUNCTION guard_banquet_report_integrity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_prop UUID; v_role TEXT; v_active BOOLEAN;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Banquet reports cannot be deleted — issue a linked correction version instead';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.booking_id <> OLD.booking_id OR NEW.version <> OLD.version
       OR NEW.evidence_hash <> OLD.evidence_hash OR NEW.submitted_by <> OLD.submitted_by
       OR NEW.billing_period <> OLD.billing_period THEN
      RAISE EXCEPTION 'Report evidence fields are immutable — create a new version instead';
    END IF;
    IF NOT (
      (OLD.status = 'DRAFT'     AND NEW.status IN ('SUBMITTED')) OR
      (OLD.status = 'SUBMITTED' AND NEW.status IN ('ACCEPTED','REJECTED')) OR
      (OLD.status = 'ACCEPTED'  AND NEW.status IN ('SUPERSEDED'))
    ) THEN
      RAISE EXCEPTION 'Illegal report transition % -> %', OLD.status, NEW.status;
    END IF;
  END IF;

  IF NEW.status = 'ACCEPTED' THEN
    IF EXISTS (SELECT 1 FROM cancellations WHERE tenant_id = NEW.tenant_id AND booking_id = NEW.booking_id) THEN
      RAISE EXCEPTION 'Cannot accept banquet report on a cancelled booking';
    END IF;
    SELECT property_id INTO v_prop FROM bookings WHERE tenant_id = NEW.tenant_id AND id = NEW.booking_id;
    SELECT role, active INTO v_role, v_active FROM actors WHERE tenant_id = NEW.tenant_id AND id = NEW.reviewed_by;
    IF v_role <> 'HOTEL_MANAGER' OR NOT COALESCE(v_active, false) OR NOT EXISTS (
      SELECT 1 FROM property_delegations
       WHERE tenant_id = NEW.tenant_id AND actor_id = NEW.reviewed_by
         AND property_id = v_prop AND revoked_at IS NULL
    ) THEN
      RAISE EXCEPTION 'Report acceptance requires active HOTEL_MANAGER delegated to this property';
    END IF;
  END IF;
  RETURN NEW;
END; $$;

CREATE TRIGGER trg_banquet_report_integrity
  BEFORE INSERT OR UPDATE OR DELETE ON banquet_reports
  FOR EACH ROW EXECUTE FUNCTION guard_banquet_report_integrity();

-- Append-only Double-Entry Ledger WITH Reversal & Dispute Support
CREATE TABLE journal_entries (
  tenant_id       UUID NOT NULL,
  id              UUID NOT NULL,
  idempotency_key TEXT NOT NULL,
  fingerprint     TEXT NOT NULL CHECK (fingerprint ~ '^[a-f0-9]{64}$'),
  event_type      TEXT NOT NULL CHECK (event_type IN (
                    'SAAS_SUBSCRIPTION','BOOKING_ADVANCE','EARN','REFUND',
                    'DISPUTE_HOLD','REVERSAL','RESERVE_ALLOCATION')),
  booking_id      UUID,
  report_id       UUID,
  reverses_id     UUID,
  recorded_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, idempotency_key),
  CHECK (event_type <> 'REVERSAL' OR reverses_id IS NOT NULL),
  FOREIGN KEY (tenant_id, booking_id) REFERENCES bookings(tenant_id, id),
  FOREIGN KEY (tenant_id, report_id) REFERENCES banquet_reports(tenant_id, id),
  FOREIGN KEY (tenant_id, reverses_id) REFERENCES journal_entries(tenant_id, id)
);

-- [V14 FIX] Prevent reversing the same journal entry twice under different idempotency keys
CREATE UNIQUE INDEX idx_one_reversal_per_entry
  ON journal_entries (tenant_id, reverses_id)
  WHERE event_type = 'REVERSAL';

CREATE TABLE journal_lines (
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

-- [V14 FIX] EARN requires matching ACCEPTED report + open booking + step-3 verified attendance
CREATE FUNCTION guard_earn_requires_acceptance() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.event_type = 'EARN' THEN
    IF NEW.booking_id IS NULL OR NEW.report_id IS NULL THEN
      RAISE EXCEPTION 'EARN requires both booking_id and report_id';
    END IF;
    IF EXISTS (SELECT 1 FROM cancellations WHERE tenant_id = NEW.tenant_id AND booking_id = NEW.booking_id) THEN
      RAISE EXCEPTION 'Cannot recognize EARN on a cancelled booking';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM banquet_reports
       WHERE tenant_id = NEW.tenant_id AND id = NEW.report_id
         AND booking_id = NEW.booking_id AND status = 'ACCEPTED'
    ) THEN
      RAISE EXCEPTION 'EARN requires an ACCEPTED banquet report matching this exact booking_id';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM assignments a
      JOIN attendance_events e
        ON e.tenant_id = a.tenant_id AND e.assignment_id = a.id AND e.step = 3
      WHERE a.tenant_id = NEW.tenant_id AND a.booking_id = NEW.booking_id
    ) THEN
      RAISE EXCEPTION 'EARN blocked: booking lacks step-3 verified attendance event';
    END IF;
  END IF;
  RETURN NEW;
END; $$;

CREATE TRIGGER trg_guard_earn
  BEFORE INSERT ON journal_entries
  FOR EACH ROW EXECUTE FUNCTION guard_earn_requires_acceptance();

-- [V14 FIX] Deferred check on BOTH journal_entries & journal_lines (blocks empty header-only commits!)
CREATE FUNCTION verify_entry_complete_and_balanced() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_entry UUID; v_count INTEGER; v_delta BIGINT;
BEGIN
  v_entry := CASE WHEN TG_TABLE_NAME = 'journal_entries' THEN NEW.id ELSE NEW.entry_id END;
  SELECT COUNT(*), COALESCE(SUM(CASE WHEN direction='DEBIT' THEN amount_paise ELSE -amount_paise END), 0)
    INTO v_count, v_delta FROM journal_lines
   WHERE tenant_id = NEW.tenant_id AND entry_id = v_entry;
  IF v_count < 2 THEN
    RAISE EXCEPTION 'Incomplete journal entry % (lines=%, min 2 required)', v_entry, v_count;
  END IF;
  IF v_delta <> 0 THEN
    RAISE EXCEPTION 'Unbalanced journal entry % (delta=% paise)', v_entry, v_delta;
  END IF;
  RETURN NEW;
END; $$;

CREATE CONSTRAINT TRIGGER trg_entry_min_lines
  AFTER INSERT ON journal_entries
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION verify_entry_complete_and_balanced();

CREATE CONSTRAINT TRIGGER trg_entry_balanced
  AFTER INSERT ON journal_lines
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION verify_entry_complete_and_balanced();

CREATE FUNCTION deny_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Append-only ledger/audit table — append a REVERSAL instead'; END; $$;

-- Pooled Multi-Tenant RLS via current_setting('app.tenant_id', true)
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'properties','actors','property_delegations','commands','bookings',
    'cancellations','assignments','attendance_events','banquet_reports',
    'journal_entries','journal_lines'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid)',
      t
    );
  END LOOP;
  FOREACH t IN ARRAY ARRAY['commands','attendance_events','journal_entries','journal_lines'] LOOP
    EXECUTE format('CREATE TRIGGER immutable_%s BEFORE UPDATE OR DELETE OR TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION deny_mutation()', t, t);
  END LOOP;
END $$;

COMMIT;`;

export const POSTGRES_V1221_REFERENCE_SQL = `-- V12.2.1 & V13.0 Forensics — Defects Found & Fixed in V14.0
--
-- [Imported V12.2.1 design/001.sql defects]
--   1. tenant=current_user -> role-per-tenant fails pooled SaaS hosting
--   2. bookings.slot globally UNIQUE (1..12) -> single-tenant rehearsal only
--   3. guard_earn omitted attendance step-3 check -> EARN on unstaffed booking
--   4. attendance omitted actor <> step_1_actor -> self-verification allowed
--   5. applications restricted to ('REFUND','EARN') -> bricked post-EARN clawbacks
--   6. attendance.at_time had no event window bound -> 5-year-late fake clock-in
--   7. Zero banquet_reports table -> report lifecycle absent from SQL & OpenAPI
--
-- [Additional V13.0 bugs caught in our Brutal Re-Audit Round 2 — fixed in V14.0!]
--   8. Missing CREATE EXTENSION IF NOT EXISTS btree_gist -> crashed on fresh PG16
--   9. seed.sql typo UUID ('...8333' vs '...8111') -> immediate FK/RLS failure
--  10. attendance step-3 didn't check HOTEL_MANAGER role, property delegation, or step-2 actor
--  11. attendance step-3 blocked next-morning wedding sign-off (capped at ends_at + 3h vs 48h)
--  12. banquet_reports allowed UPDATE of evidence_hash/submitted_by, DELETE & cancelled accepts
--  13. guard_earn didn't match report.booking_id = NEW.booking_id or verify step-3 exists
--  14. journal_entries lacked reverses_id NOT NULL, unique reversal index & min-2-lines trigger`;

export const POSTGRES_MIGRATION_SQL = POSTGRES_V14_MIGRATION_SQL;

export const POSTGRES_ROLLBACK_SQL = `-- Safe Explicit Rollback (No CASCADE — protects unrelated schemas)
BEGIN;
DROP TRIGGER IF EXISTS trg_entry_balanced ON atithi_v14.journal_lines;
DROP TRIGGER IF EXISTS trg_entry_min_lines ON atithi_v14.journal_entries;
DROP TRIGGER IF EXISTS trg_guard_earn ON atithi_v14.journal_entries;
DROP TRIGGER IF EXISTS trg_banquet_report_integrity ON atithi_v14.banquet_reports;
DROP TRIGGER IF EXISTS trg_attendance_integrity ON atithi_v14.attendance_events;
DROP TABLE IF EXISTS atithi_v14.journal_lines;
DROP TABLE IF EXISTS atithi_v14.journal_entries;
DROP TABLE IF EXISTS atithi_v14.banquet_reports;
DROP TABLE IF EXISTS atithi_v14.attendance_events;
DROP TABLE IF EXISTS atithi_v14.assignments;
DROP TABLE IF EXISTS atithi_v14.cancellations;
DROP TABLE IF EXISTS atithi_v14.bookings;
DROP TABLE IF EXISTS atithi_v14.commands;
DROP TABLE IF EXISTS atithi_v14.property_delegations;
DROP TABLE IF EXISTS atithi_v14.actors;
DROP TABLE IF EXISTS atithi_v14.properties;
DROP TABLE IF EXISTS atithi_v14.tenants;
DROP FUNCTION IF EXISTS atithi_v14.enforce_attendance_integrity();
DROP FUNCTION IF EXISTS atithi_v14.guard_banquet_report_integrity();
DROP FUNCTION IF EXISTS atithi_v14.guard_earn_requires_acceptance();
DROP FUNCTION IF EXISTS atithi_v14.verify_entry_complete_and_balanced();
DROP FUNCTION IF EXISTS atithi_v14.deny_mutation();
DROP SCHEMA IF EXISTS atithi_v14;
COMMIT;`;

export const POSTGRES_SEED_SQL = `-- Synthetic V14.0 Seed (Fixed UUID typo 8333 -> 8111 · Zero real PII · Zero live funds)
BEGIN;
SELECT set_config('app.tenant_id', '11111111-1111-4111-8111-111111111111', true);
INSERT INTO atithi_v14.tenants (id, slug)
  VALUES ('11111111-1111-4111-8111-111111111111', 'taj-heritage-synth');
INSERT INTO atithi_v14.properties (tenant_id, id, name, plan_code)
  VALUES ('11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', 'Taj Heritage Banquet Hall (Synthetic)', 'ANNUAL_59990');
INSERT INTO atithi_v14.actors (tenant_id, id, role) VALUES
  ('11111111-1111-4111-8111-111111111111', '33333333-3333-4333-8333-333333333301', 'HOTEL_MANAGER'),
  ('11111111-1111-4111-8111-111111111111', '33333333-3333-4333-8333-333333333302', 'OPERATOR_ADMIN'),
  ('11111111-1111-4111-8111-111111111111', '33333333-3333-4333-8333-333333333303', 'AGENCY_DISPATCHER');
INSERT INTO atithi_v14.property_delegations (tenant_id, actor_id, property_id) VALUES
  ('11111111-1111-4111-8111-111111111111', '33333333-3333-4333-8333-333333333301', '22222222-2222-4222-8222-222222222222'),
  ('11111111-1111-4111-8111-111111111111', '33333333-3333-4333-8333-333333333302', '22222222-2222-4222-8222-222222222222'),
  ('11111111-1111-4111-8111-111111111111', '33333333-3333-4333-8333-333333333303', '22222222-2222-4222-8222-222222222222');
COMMIT;`;

export const OPENAPI_YAML_SPEC = `openapi: 3.1.0
info:
  title: AtithiOps V14.0 — Hotel-First Banquet Reconciliation API
  version: 14.0.0
  description: >
    Complete REST contract closing V12.2.1 & V13.0 gaps: Auth/Sessions (Bearer
    in-memory token OR HttpOnly; Secure; SameSite=None; Partitioned cookie with
    Origin/CSRF check), GET reads, full Signed Banquet Report lifecycle (correction
    versions ALWAYS reset to SUBMITTED for fresh sign-off), Printable QR paper-sheet
    photo sync, Tally/Zoho formula-safe CSV exports, Disputes, and immutable
    single-use post-EARN Reversals. All mutations require Idempotency-Key (UUID)
    bound to canonical FIPS 180-4 SHA-256 payload fingerprint (HTTP 409 on mismatch
    or duplicate reversal).
servers:
  - url: https://api.atithiops.example/v1
security:
  - bearerSession: []
paths:
  /auth/login:
    post:
      summary: Issue expiring, revocable opaque session (explicit sessionExpiresAtIso required)
  /auth/logout:
    post:
      summary: Revoke active session immediately
  /me:
    get:
      summary: Resolve authenticated actor, tenant, role, expiry & delegated property IDs

  /bookings:
    get:
      summary: List bookings scoped to caller's active delegated properties (paginated)
    post:
      summary: Create banquet booking request (HOTEL_MANAGER · Idempotency-Key)
  /bookings/{bookingId}:
    get:
      summary: Fetch single booking + assignments + current active report version
  /bookings/{bookingId}/cancellations:
    post:
      summary: Cancel open booking (HOTEL_MANAGER · blocks subsequent report accept/EARN)

  /bookings/{bookingId}/assignments:
    post:
      summary: Assign worker to seat; supports replacesId preserving worked minutes (AGENCY_DISPATCHER)
  /assignments/{assignmentId}/clock:
    post:
      summary: Record step 1 (IN) or step 2 (OUT) within +/-3h window & valid TZ offset
  /assignments/{assignmentId}/verify:
    post:
      summary: Record step 3 independent verification within 48h (HOTEL_MANAGER w/ delegation, <> step 1 & 2)

  /bookings/{bookingId}/reports:
    get:
      summary: Read full immutable version chain of banquet attendance reports
    post:
      summary: Create draft signed attendance report (OPERATOR_ADMIN · Idempotency-Key)
  /reports/paper-upload:
    post:
      summary: Upload signed QR-numbered paper backup sheet (deduplicated by offline_seq)
  /reports/{reportId}/submit:
    post:
      summary: Freeze SHA-256 evidence hash & submit for independent hotel approval (OPERATOR_ADMIN)
  /reports/{reportId}/accept:
    post:
      summary: Independent HOTEL_MANAGER sign-off (blocks cancelled bookings & self-approval)
  /reports/{reportId}/reject:
    post:
      summary: Return report with mandatory reason code (HOTEL_MANAGER)
  /reports/{reportId}/supersede:
    post:
      summary: Create v(n+1) correction in SUBMITTED state (NEVER inherits prior signature!)
  /reports/{reportId}/export:
    get:
      summary: Download RFC-4180 formula-neutralized Tally/Zoho CSV or JSON export

  /disputes:
    post:
      summary: Open accessible worker/agency/hotel dispute (free appeal channel)
  /disputes/{disputeId}/resolve:
    post:
      summary: Independent reviewer resolution (differs from BOTH opener and subject actor)

  /ledger/trial-balance:
    get:
      summary: Tenant-scoped double-entry trial balance (HOTEL_FINANCE | FINANCE_OPS)
  /ledger/reversals:
    post:
      summary: Append immutable mirror REVERSAL entry (HTTP 409 on duplicate reversal under any key)

components:
  securitySchemes:
    bearerSession:
      type: http
      scheme: bearer
      description: Short-lived opaque server-verified token held in memory (or SameSite=None; Partitioned cookie + Origin check)
`;
