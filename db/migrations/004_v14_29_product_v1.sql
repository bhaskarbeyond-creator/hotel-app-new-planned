-- AtithiOps V14.29 — Additive Product V1 Schema (`atithi_product_v1`)
-- Keeps `atithi_v14` 100% untouched. Safe to run repeatedly (fully idempotent).
-- All 12 tables enforce ROW LEVEL SECURITY + FORCE ROW LEVEL SECURITY scoped to `app.tenant_id`.

BEGIN;

CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

CREATE OR REPLACE FUNCTION atithi_product_v1.require_tenant_id() RETURNS UUID
LANGUAGE plpgsql STABLE
SET search_path = atithi_product_v1, pg_temp AS $$
DECLARE
  v_raw TEXT;
BEGIN
  v_raw := current_setting('app.tenant_id', true);
  IF v_raw IS NULL OR btrim(v_raw) = '' THEN
    RAISE EXCEPTION 'Missing app.tenant_id session setting for tenant isolation'
      USING ERRCODE = '42501';
  END IF;
  RETURN v_raw::uuid;
END; $$;

-- Helper trigger for append-only audit tables
CREATE OR REPLACE FUNCTION atithi_product_v1.deny_row_mutation() RETURNS trigger
LANGUAGE plpgsql
SET search_path = atithi_product_v1, pg_temp AS $$
BEGIN
  RAISE EXCEPTION '% is append-only (do not mutate, delete, or truncate records).', TG_TABLE_NAME;
END; $$;

-- 1. users — per-user salted scrypt password hash (never shared passcode)
CREATE TABLE IF NOT EXISTS atithi_product_v1.users (
  tenant_id     UUID NOT NULL,
  id            UUID NOT NULL,
  email         TEXT NOT NULL CHECK (length(btrim(email)) BETWEEN 3 AND 254),
  role          TEXT NOT NULL CHECK (role IN ('BUYER', 'AGENCY', 'WORKER', 'ADMIN')),
  display_name  TEXT NOT NULL CHECK (length(btrim(display_name)) BETWEEN 1 AND 120),
  property_id   UUID,
  password_hash TEXT NOT NULL CHECK (password_hash LIKE 'scrypt$%'),
  active        BOOLEAN NOT NULL DEFAULT true,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, email)
);

-- 2. sessions — durable token revocation store scoped by audience
CREATE TABLE IF NOT EXISTS atithi_product_v1.sessions (
  tenant_id   UUID NOT NULL,
  jti         UUID NOT NULL,
  user_id     UUID NOT NULL,
  token_hash  TEXT NOT NULL CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  audience    TEXT NOT NULL CHECK (audience = 'product-v1'),
  expires_at  TIMESTAMPTZ NOT NULL,
  revoked_at  TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, jti),
  UNIQUE (tenant_id, token_hash),
  FOREIGN KEY (tenant_id, user_id) REFERENCES atithi_product_v1.users(tenant_id, id)
);

-- 3. bookings — optimistic locking via row_version
CREATE TABLE IF NOT EXISTS atithi_product_v1.bookings (
  tenant_id         UUID NOT NULL,
  id                UUID NOT NULL,
  buyer_user_id     UUID NOT NULL,
  agency_tenant_id  UUID,
  property_id       UUID NOT NULL,
  title             TEXT NOT NULL DEFAULT 'Banquet Booking' CHECK (length(btrim(title)) BETWEEN 3 AND 120),
  role_code         TEXT NOT NULL CHECK (length(btrim(role_code)) BETWEEN 1 AND 40),
  headcount         INTEGER NOT NULL CHECK (headcount BETWEEN 1 AND 500),
  starts_at         TIMESTAMPTZ NOT NULL,
  ends_at           TIMESTAMPTZ NOT NULL,
  status            TEXT NOT NULL CHECK (status IN ('OPEN', 'ALLOCATED', 'IN_PROGRESS', 'RECONCILING', 'CLOSED', 'CANCELLED')),
  row_version       INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, buyer_user_id) REFERENCES atithi_product_v1.users(tenant_id, id)
);

-- 4. workers — tenant-scoped roster directory
CREATE TABLE IF NOT EXISTS atithi_product_v1.workers (
  tenant_id     UUID NOT NULL,
  id            UUID NOT NULL,
  user_id       UUID,
  agency_id     UUID,
  display_name  TEXT NOT NULL CHECK (length(btrim(display_name)) BETWEEN 1 AND 120),
  phone_hash    TEXT NOT NULL CHECK (phone_hash ~ '^[0-9a-f]{64}$'),
  verified      BOOLEAN NOT NULL DEFAULT false,
  active        BOOLEAN NOT NULL DEFAULT true,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES atithi_product_v1.users(tenant_id, id)
);

-- 5. assignments — non-destructive seat allocations with CAS row_version
CREATE TABLE IF NOT EXISTS atithi_product_v1.assignments (
  tenant_id    UUID NOT NULL,
  id           UUID NOT NULL,
  booking_id   UUID NOT NULL,
  seat_no      INTEGER NOT NULL CHECK (seat_no BETWEEN 1 AND 500),
  worker_id    UUID NOT NULL,
  status       TEXT NOT NULL CHECK (status IN ('OFFERED', 'ACCEPTED', 'DECLINED', 'REPLACED')),
  replaces_id  UUID,
  row_version  INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, booking_id) REFERENCES atithi_product_v1.bookings(tenant_id, id),
  FOREIGN KEY (tenant_id, worker_id) REFERENCES atithi_product_v1.workers(tenant_id, id),
  FOREIGN KEY (tenant_id, replaces_id) REFERENCES atithi_product_v1.assignments(tenant_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_product_active_assignment_seat
  ON atithi_product_v1.assignments (tenant_id, booking_id, seat_no)
  WHERE status IN ('OFFERED', 'ACCEPTED');

-- 6. qr_grants — purpose-bound, single-use gate QR grants
CREATE TABLE IF NOT EXISTS atithi_product_v1.qr_grants (
  tenant_id     UUID NOT NULL,
  jti           UUID NOT NULL,
  assignment_id UUID NOT NULL,
  purpose       TEXT NOT NULL CHECK (purpose IN ('CHECK_IN', 'CHECK_OUT')),
  expires_at    TIMESTAMPTZ NOT NULL,
  consumed_at   TIMESTAMPTZ,
  created_by    UUID NOT NULL,
  PRIMARY KEY (tenant_id, jti),
  FOREIGN KEY (tenant_id, assignment_id) REFERENCES atithi_product_v1.assignments(tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES atithi_product_v1.users(tenant_id, id)
);

-- 7. attendance_events — append-only check-in/out log
CREATE TABLE IF NOT EXISTS atithi_product_v1.attendance_events (
  tenant_id      UUID NOT NULL,
  id             UUID NOT NULL,
  assignment_id  UUID NOT NULL,
  booking_id     UUID NOT NULL,
  event_type     TEXT NOT NULL CHECK (event_type IN ('CHECK_IN', 'CHECK_OUT')),
  qr_jti         UUID NOT NULL,
  actor_id       UUID NOT NULL,
  recorded_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, qr_jti),
  UNIQUE (tenant_id, assignment_id, event_type),
  FOREIGN KEY (tenant_id, assignment_id) REFERENCES atithi_product_v1.assignments(tenant_id, id),
  FOREIGN KEY (tenant_id, booking_id) REFERENCES atithi_product_v1.bookings(tenant_id, id),
  FOREIGN KEY (tenant_id, qr_jti) REFERENCES atithi_product_v1.qr_grants(tenant_id, jti),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES atithi_product_v1.users(tenant_id, id)
);

-- Idempotent constraint guard when re-running migration on existing V14.29 schema
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'atithi_product_v1'
      AND t.relname = 'attendance_events'
      AND c.conname = 'uq_attendance_assignment_event_type'
  ) AND NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'atithi_product_v1'
      AND t.relname = 'attendance_events'
      AND c.contype = 'u'
      AND pg_get_constraintdef(c.oid) = 'UNIQUE (tenant_id, assignment_id, event_type)'
  ) THEN
    ALTER TABLE atithi_product_v1.attendance_events
      ADD CONSTRAINT uq_attendance_assignment_event_type
      UNIQUE (tenant_id, assignment_id, event_type);
  END IF;
END $$;

DROP TRIGGER IF EXISTS trg_attendance_events_immutable ON atithi_product_v1.attendance_events;
CREATE TRIGGER trg_attendance_events_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.attendance_events
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_attendance_events_no_truncate ON atithi_product_v1.attendance_events;
CREATE TRIGGER trg_attendance_events_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.attendance_events
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

-- 8. idempotency_keys — scoped to (tenant_id, actor_id, operation, idempotency_key)
CREATE TABLE IF NOT EXISTS atithi_product_v1.idempotency_keys (
  tenant_id            UUID NOT NULL,
  actor_id             UUID NOT NULL,
  operation            TEXT NOT NULL CHECK (length(btrim(operation)) BETWEEN 1 AND 80),
  idempotency_key      TEXT NOT NULL CHECK (length(btrim(idempotency_key)) BETWEEN 1 AND 128),
  request_fingerprint  TEXT NOT NULL CHECK (request_fingerprint ~ '^[0-9a-f]{64}$'),
  response_status      INTEGER NOT NULL CHECK (response_status BETWEEN 100 AND 599),
  response_body        JSONB NOT NULL,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, actor_id, operation, idempotency_key),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES atithi_product_v1.users(tenant_id, id)
);

-- 9. report_revisions — server-computed verified_headcount & dedicated evidence_fingerprint, no self-approval
CREATE TABLE IF NOT EXISTS atithi_product_v1.report_revisions (
  tenant_id            UUID NOT NULL,
  id                   UUID NOT NULL,
  booking_id           UUID NOT NULL,
  revision_no          INTEGER NOT NULL CHECK (revision_no >= 1),
  submitted_by         UUID NOT NULL,
  verified_headcount   INTEGER NOT NULL CHECK (verified_headcount >= 0),
  approved_by          UUID,
  status               TEXT NOT NULL CHECK (status IN ('SUBMITTED', 'APPROVED', 'REVISION_REQUESTED')),
  notes                TEXT NOT NULL DEFAULT '',
  evidence_fingerprint TEXT CHECK (evidence_fingerprint IS NULL OR evidence_fingerprint ~ '^[0-9a-f]{64}$'),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (approved_by IS NULL OR approved_by <> submitted_by),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, booking_id, revision_no),
  FOREIGN KEY (tenant_id, booking_id) REFERENCES atithi_product_v1.bookings(tenant_id, id),
  FOREIGN KEY (tenant_id, submitted_by) REFERENCES atithi_product_v1.users(tenant_id, id),
  FOREIGN KEY (tenant_id, approved_by) REFERENCES atithi_product_v1.users(tenant_id, id)
);

-- P1-06: Idempotent upgrade for existing V14.29..V14.29.4 databases
ALTER TABLE atithi_product_v1.report_revisions
  ADD COLUMN IF NOT EXISTS evidence_fingerprint TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'atithi_product_v1'
      AND t.relname = 'report_revisions'
      AND c.conname = 'chk_report_revisions_evidence_fingerprint'
  ) THEN
    ALTER TABLE atithi_product_v1.report_revisions
      ADD CONSTRAINT chk_report_revisions_evidence_fingerprint
      CHECK (evidence_fingerprint IS NULL OR evidence_fingerprint ~ '^[0-9a-f]{64}$');
  END IF;
END $$;

-- 10. disputes — CAS row_version, no self-resolution
CREATE TABLE IF NOT EXISTS atithi_product_v1.disputes (
  tenant_id        UUID NOT NULL,
  id               UUID NOT NULL,
  booking_id       UUID NOT NULL,
  opened_by        UUID NOT NULL,
  resolved_by      UUID,
  status           TEXT NOT NULL CHECK (status IN ('OPEN', 'UNDER_REVIEW', 'RESOLVED', 'REJECTED')),
  evidence_note    TEXT NOT NULL CHECK (length(btrim(evidence_note)) BETWEEN 1 AND 2000),
  resolution_note  TEXT,
  row_version      INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (resolved_by IS NULL OR resolved_by <> opened_by),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, booking_id) REFERENCES atithi_product_v1.bookings(tenant_id, id),
  FOREIGN KEY (tenant_id, opened_by) REFERENCES atithi_product_v1.users(tenant_id, id),
  FOREIGN KEY (tenant_id, resolved_by) REFERENCES atithi_product_v1.users(tenant_id, id)
);

-- 11. audit_events — append-only product audit trail
CREATE TABLE IF NOT EXISTS atithi_product_v1.audit_events (
  tenant_id      UUID NOT NULL,
  id             UUID NOT NULL,
  actor_id       UUID NOT NULL,
  action         TEXT NOT NULL CHECK (length(btrim(action)) BETWEEN 1 AND 80),
  target_type    TEXT NOT NULL CHECK (length(btrim(target_type)) BETWEEN 1 AND 60),
  target_id      TEXT NOT NULL CHECK (length(btrim(target_id)) BETWEEN 1 AND 128),
  metadata_json  JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES atithi_product_v1.users(tenant_id, id)
);

DROP TRIGGER IF EXISTS trg_product_audit_events_immutable ON atithi_product_v1.audit_events;
CREATE TRIGGER trg_product_audit_events_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.audit_events
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_product_audit_events_no_truncate ON atithi_product_v1.audit_events;
CREATE TRIGGER trg_product_audit_events_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.audit_events
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

-- 12. invitations — invite-only onboarding tokens
CREATE TABLE IF NOT EXISTS atithi_product_v1.invitations (
  tenant_id    UUID NOT NULL,
  id           UUID NOT NULL,
  email        TEXT NOT NULL CHECK (length(btrim(email)) BETWEEN 3 AND 254),
  role         TEXT NOT NULL CHECK (role IN ('BUYER', 'AGENCY', 'WORKER', 'ADMIN')),
  token_hash   TEXT NOT NULL CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at   TIMESTAMPTZ NOT NULL,
  accepted_at  TIMESTAMPTZ,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, token_hash)
);

-- Force RLS + strict tenant isolation policy on ALL 12 tables
DO $$
DECLARE
  v_table TEXT;
  v_tables TEXT[] := ARRAY[
    'users',
    'sessions',
    'bookings',
    'workers',
    'assignments',
    'qr_grants',
    'attendance_events',
    'idempotency_keys',
    'report_revisions',
    'disputes',
    'audit_events',
    'invitations'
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

-- P1-14 Assertion: lookup_user_for_login(TEXT) MUST run as SECURITY DEFINER, be owned by a
-- role with BYPASSRLS or SUPERUSER (so forced RLS on users is safely traversed pre-auth),
-- return only active login columns, pin search_path, and have PUBLIC EXECUTE revoked.
CREATE OR REPLACE FUNCTION atithi_product_v1.lookup_user_for_login(p_email TEXT)
RETURNS TABLE (
  tenant_id     UUID,
  id            UUID,
  email         TEXT,
  role          TEXT,
  display_name  TEXT,
  property_id   UUID,
  password_hash TEXT,
  active        BOOLEAN
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = atithi_product_v1, pg_temp
AS $$
  SELECT u.tenant_id, u.id, u.email, u.role, u.display_name, u.property_id, u.password_hash, u.active
  FROM atithi_product_v1.users u
  WHERE lower(u.email) = lower(btrim(p_email))
    AND u.active = true;
$$;
REVOKE ALL ON FUNCTION atithi_product_v1.lookup_user_for_login(TEXT) FROM PUBLIC;

DO $$
DECLARE
  v_proc_oid    OID;
  v_secdef      BOOLEAN;
  v_owner_name  TEXT;
  v_can_bypass  BOOLEAN;
BEGIN
  SELECT p.oid, p.prosecdef, r.rolname, (r.rolsuper OR r.rolbypassrls)
    INTO v_proc_oid, v_secdef, v_owner_name, v_can_bypass
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  JOIN pg_roles r ON r.oid = p.proowner
  WHERE n.nspname = 'atithi_product_v1'
    AND p.proname = 'lookup_user_for_login'
    AND pg_get_function_identity_arguments(p.oid) = 'p_email text';

  IF v_proc_oid IS NULL THEN
    RAISE EXCEPTION 'P1-14: atithi_product_v1.lookup_user_for_login(text) not found';
  END IF;
  IF NOT COALESCE(v_secdef, false) THEN
    RAISE EXCEPTION 'P1-14: lookup_user_for_login must be SECURITY DEFINER';
  END IF;
  IF NOT COALESCE(v_can_bypass, false) THEN
    RAISE EXCEPTION 'P1-14: lookup_user_for_login owner (%) must have SUPERUSER or BYPASSRLS', v_owner_name;
  END IF;
  IF has_function_privilege('public', v_proc_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'P1-14: PUBLIC EXECUTE privilege must be revoked on lookup_user_for_login';
  END IF;
END $$;

-- Minimal least-privilege grants for `app_runtime` (guarded if role does not exist yet)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT USAGE ON SCHEMA atithi_product_v1 TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.require_tenant_id() TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.lookup_user_for_login(TEXT) TO app_runtime;
    GRANT SELECT, INSERT, UPDATE ON
      atithi_product_v1.users,
      atithi_product_v1.sessions,
      atithi_product_v1.bookings,
      atithi_product_v1.workers,
      atithi_product_v1.assignments,
      atithi_product_v1.qr_grants,
      atithi_product_v1.report_revisions,
      atithi_product_v1.disputes,
      atithi_product_v1.invitations
    TO app_runtime;
    GRANT SELECT, INSERT ON
      atithi_product_v1.attendance_events,
      atithi_product_v1.idempotency_keys,
      atithi_product_v1.audit_events
    TO app_runtime;
    REVOKE DELETE, TRUNCATE ON ALL TABLES IN SCHEMA atithi_product_v1 FROM app_runtime;
  END IF;
END $$;

COMMIT;
