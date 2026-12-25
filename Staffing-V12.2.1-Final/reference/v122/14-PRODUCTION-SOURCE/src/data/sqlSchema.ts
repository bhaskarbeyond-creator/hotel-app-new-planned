/**
 * Executable PostgreSQL 16 Schema, Rollback, Synthetic Seed SQL, and OpenAPI 3.1 Spec
 */

export const POSTGRES_MIGRATION_SQL = `-- AtithiOps V12.2 — Production Database Migration (001_initial_schema.sql)
-- Target Engine: PostgreSQL 16 (Asia-South1 Mumbai recommended)
-- Money Representation: BIGINT integer paise (1 INR = 100 paise) — zero floating-point money
-- Time Representation: TIMESTAMPTZ (stored UTC, formatted Asia/Kolkata)
-- Isolation: Row-Level Security (RLS) keyed by app.current_org_id

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Organizations, Users, RBAC & Sessions
CREATE TABLE organizations (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_type        TEXT NOT NULL CHECK (org_type IN ('HOTEL','OPERATOR','AGENCY','PLATFORM')),
  legal_name      TEXT NOT NULL,
  gstin           TEXT UNIQUE,
  pan             TEXT,
  status          TEXT NOT NULL DEFAULT 'PENDING_KYC' CHECK (status IN ('PENDING_KYC','ACTIVE','SUSPENDED','CLOSED')),
  row_version     INTEGER NOT NULL DEFAULT 1,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE properties (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hotel_org_id    UUID NOT NULL REFERENCES organizations(id),
  name            TEXT NOT NULL,
  city            TEXT NOT NULL,
  state_code      TEXT NOT NULL,
  timezone        TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  active          BOOLEAN NOT NULL DEFAULT true,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          UUID NOT NULL REFERENCES organizations(id),
  email           TEXT UNIQUE NOT NULL,
  phone_e164      TEXT UNIQUE NOT NULL,
  full_name       TEXT NOT NULL,
  role            TEXT NOT NULL CHECK (role IN (
    'HOTEL_MANAGER','HOTEL_FINANCE','OPERATOR_ADMIN','AGENCY_DISPATCHER','WORKER','PLATFORM_ADMIN','FINANCE_OPS'
  )),
  password_hash   TEXT NOT NULL,
  active          BOOLEAN NOT NULL DEFAULT true,
  dpdp_consent_at TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE user_sessions (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  refresh_hash    TEXT UNIQUE NOT NULL,
  expires_at      TIMESTAMPTZ NOT NULL,
  revoked_at      TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE workers (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL UNIQUE REFERENCES users(id),
  agency_org_id   UUID NOT NULL REFERENCES organizations(id),
  skill_role      TEXT NOT NULL CHECK (skill_role IN ('CAPTAIN','STEWARD','BARTENDER','HOUSEKEEPING','KITCHEN_HELPER','HOST')),
  bank_verified   BOOLEAN NOT NULL DEFAULT false,
  pan_verified    BOOLEAN NOT NULL DEFAULT false,
  zero_fee_lock   BOOLEAN NOT NULL DEFAULT true CHECK (zero_fee_lock = true), -- Hard invariant: ₹0 software fee
  fy_earnings_p   BIGINT NOT NULL DEFAULT 0 CHECK (fy_earnings_p >= 0), -- Tracks Sec 194-O ₹5L threshold
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Events, Shifts, Assignments, Attendance & Replacements
CREATE TABLE events (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hotel_org_id        UUID NOT NULL REFERENCES organizations(id),
  property_id         UUID NOT NULL REFERENCES properties(id),
  code                TEXT NOT NULL UNIQUE,
  title               TEXT NOT NULL,
  starts_at           TIMESTAMPTZ NOT NULL,
  ends_at             TIMESTAMPTZ NOT NULL,
  required_headcount  INTEGER NOT NULL CHECK (required_headcount > 0),
  status              TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','ADVANCE_PENDING','CONFIRMED','LIVE','COMPLETED','CANCELLED')),
  row_version         INTEGER NOT NULL DEFAULT 1,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at)
);

CREATE TABLE shifts (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id            UUID NOT NULL REFERENCES events(id),
  role_needed         TEXT NOT NULL,
  required_count      INTEGER NOT NULL CHECK (required_count > 0),
  filled_count        INTEGER NOT NULL DEFAULT 0 CHECK (filled_count >= 0 AND filled_count <= required_count),
  wage_rate_paise     BIGINT NOT NULL CHECK (wage_rate_paise > 0),
  agency_fee_paise    BIGINT NOT NULL CHECK (agency_fee_paise >= 0),
  starts_at           TIMESTAMPTZ NOT NULL,
  ends_at             TIMESTAMPTZ NOT NULL,
  is_standby          BOOLEAN NOT NULL DEFAULT false,
  row_version         INTEGER NOT NULL DEFAULT 1,
  CHECK (ends_at > starts_at)
);

CREATE TABLE shift_assignments (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shift_id            UUID NOT NULL REFERENCES shifts(id),
  worker_id           UUID NOT NULL REFERENCES workers(id),
  operator_org_id     UUID NOT NULL REFERENCES organizations(id),
  status              TEXT NOT NULL DEFAULT 'INVITED' CHECK (status IN (
    'INVITED','ACCEPTED','DECLINED','CHECKED_IN','CHECKED_OUT','VERIFIED','SETTLED','NO_SHOW','REPLACED','DISPUTED'
  )),
  replaced_by_id      UUID REFERENCES shift_assignments(id),
  check_in_at         TIMESTAMPTZ,
  check_out_at        TIMESTAMPTZ,
  verified_by_user_id UUID REFERENCES users(id),
  row_version         INTEGER NOT NULL DEFAULT 1,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (shift_id, worker_id),
  CHECK (check_out_at IS NULL OR (check_in_at IS NOT NULL AND check_out_at > check_in_at))
);

-- 3. Commercial Agreements, Advances, Invoices & Immutable Double-Entry Ledger
CREATE TABLE commercial_agreements (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id                  UUID NOT NULL REFERENCES organizations(id),
  tier1_base_paise        BIGINT NOT NULL DEFAULT 23000, -- ₹230
  tier1_unit_paise        BIGINT NOT NULL DEFAULT 2200,  -- ₹22
  tier1_ramp_slope_paise  BIGINT NOT NULL DEFAULT 4500,  -- ₹45
  tier1_ramp_offset_paise BIGINT NOT NULL DEFAULT 1100,  -- ₹11
  tier2_platform_bps      INTEGER NOT NULL DEFAULT 5500 CHECK (tier2_platform_bps = 5500), -- 55.00%
  addon_admin_paise       BIGINT NOT NULL DEFAULT 0,
  addon_gst_export_paise  BIGINT NOT NULL DEFAULT 0,
  effective_from          DATE NOT NULL,
  effective_to            DATE,
  approved_by_user_id     UUID REFERENCES users(id)
);

CREATE TABLE booking_advances (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id            UUID NOT NULL REFERENCES events(id),
  hotel_org_id        UUID NOT NULL REFERENCES organizations(id),
  amount_paise        BIGINT NOT NULL CHECK (amount_paise > 0),
  provider_code       TEXT NOT NULL CHECK (provider_code IN ('DIRECT_BANK_B2B','RAZORPAY_ROUTE','CASHFREE_EASY_SPLIT','MOCK_SANDBOX')),
  provider_ref        TEXT NOT NULL,
  idempotency_key     TEXT NOT NULL UNIQUE,
  status              TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','CONFIRMED','PARTIALLY_RELEASED','REFUNDED','DISPUTED')),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE ledger_accounts (
  code                TEXT PRIMARY KEY,
  name                TEXT NOT NULL,
  classification      TEXT NOT NULL CHECK (classification IN ('ASSET','LIABILITY','REVENUE','RESERVE')),
  normal_balance      TEXT NOT NULL CHECK (normal_balance IN ('DEBIT','CREDIT'))
);

CREATE TABLE journal_entries (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key     TEXT NOT NULL UNIQUE,
  event_type          TEXT NOT NULL,
  reference_id        TEXT NOT NULL,
  description         TEXT NOT NULL,
  reversal_of_id      UUID REFERENCES journal_entries(id),
  posted_by_user_id   UUID REFERENCES users(id),
  posted_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE journal_lines (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  journal_entry_id    UUID NOT NULL REFERENCES journal_entries(id) ON DELETE RESTRICT,
  account_code        TEXT NOT NULL REFERENCES ledger_accounts(code),
  direction           TEXT NOT NULL CHECK (direction IN ('DEBIT','CREDIT')),
  amount_paise        BIGINT NOT NULL CHECK (amount_paise > 0),
  memo                TEXT NOT NULL
);

-- Enforce strict zero-sum double-entry invariant at COMMIT time
CREATE OR REPLACE FUNCTION enforce_balanced_journal() RETURNS TRIGGER AS $$
DECLARE
  v_debit BIGINT;
  v_credit BIGINT;
BEGIN
  SELECT
    COALESCE(SUM(CASE WHEN direction = 'DEBIT' THEN amount_paise ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN direction = 'CREDIT' THEN amount_paise ELSE 0 END), 0)
  INTO v_debit, v_credit
  FROM journal_lines
  WHERE journal_entry_id = NEW.journal_entry_id;

  IF v_debit <> v_credit THEN
    RAISE EXCEPTION 'Unbalanced journal entry %: debits=% credits=%', NEW.journal_entry_id, v_debit, v_credit;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER trg_balanced_journal
AFTER INSERT ON journal_lines
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION enforce_balanced_journal();

-- 4. Recovery Claims, Disputes, Refunds, Evidence, Reserve & Audit Logs
CREATE TABLE recovery_claims (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_ref             TEXT NOT NULL,
  gross_recovered_paise   BIGINT NOT NULL CHECK (gross_recovered_paise >= 0),
  direct_expense_paise    BIGINT NOT NULL DEFAULT 0 CHECK (direct_expense_paise >= 0),
  cross_inv_expense_paise BIGINT NOT NULL DEFAULT 0 CHECK (cross_inv_expense_paise >= 0),
  prior_recognized_paise  BIGINT NOT NULL DEFAULT 0 CHECK (prior_recognized_paise >= 0),
  disqualifier            TEXT NOT NULL DEFAULT 'NONE',
  evidence_verified_by    UUID REFERENCES users(id),
  status                  TEXT NOT NULL DEFAULT 'SUBMITTED' CHECK (status IN ('SUBMITTED','VERIFIED','REJECTED','REVERSED')),
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE refunds (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  advance_id          UUID NOT NULL REFERENCES booking_advances(id),
  refundable_paise    BIGINT NOT NULL CHECK (refundable_paise >= 0),
  retained_paise      BIGINT NOT NULL CHECK (retained_paise >= 0),
  policy_tier         TEXT NOT NULL,
  status              TEXT NOT NULL DEFAULT 'CALCULATED' CHECK (status IN ('CALCULATED','APPROVED','EXECUTED','FAILED')),
  idempotency_key     TEXT NOT NULL UNIQUE,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE disputes (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference_type      TEXT NOT NULL CHECK (reference_type IN ('ATTENDANCE','INVOICE','RECOVERY','REFUND')),
  reference_id        TEXT NOT NULL,
  raised_by_org_id    UUID NOT NULL REFERENCES organizations(id),
  amount_frozen_paise BIGINT NOT NULL CHECK (amount_frozen_paise >= 0),
  status              TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','UNDER_REVIEW','RESOLVED_UPHELD','RESOLVED_REJECTED')),
  resolution_note     TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE shutdown_reserve_snapshots (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  monthly_infra_paise BIGINT NOT NULL,
  wind_down_months    INTEGER NOT NULL DEFAULT 3,
  refund_liab_paise   BIGINT NOT NULL,
  disputed_paise      BIGINT NOT NULL,
  worker_oblig_paise  BIGINT NOT NULL,
  required_paise      BIGINT NOT NULL,
  funded_paise        BIGINT NOT NULL,
  captured_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE audit_logs (
  id                  BIGSERIAL PRIMARY KEY,
  actor_user_id       UUID REFERENCES users(id),
  actor_role          TEXT NOT NULL,
  org_id              UUID,
  action              TEXT NOT NULL,
  entity_type         TEXT NOT NULL,
  entity_id           TEXT NOT NULL,
  before_json         JSONB,
  after_json          JSONB,
  ip_addr             INET,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE background_jobs (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_type            TEXT NOT NULL,
  idempotency_key     TEXT NOT NULL UNIQUE,
  payload_json        JSONB NOT NULL,
  status              TEXT NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED','RUNNING','SUCCEEDED','DEAD_LETTER')),
  attempts            INTEGER NOT NULL DEFAULT 0,
  run_after           TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Indexes for hot operational paths
CREATE INDEX idx_events_hotel_starts ON events(hotel_org_id, starts_at DESC);
CREATE INDEX idx_assignments_status ON shift_assignments(status);
CREATE INDEX idx_journal_lines_account ON journal_lines(account_code);
CREATE INDEX idx_audit_entity ON audit_logs(entity_type, entity_id, created_at DESC);
CREATE INDEX idx_jobs_poll ON background_jobs(status, run_after) WHERE status = 'QUEUED';

-- Row-Level Security (tenant isolation)
ALTER TABLE events ENABLE ROW LEVEL SECURITY;
CREATE POLICY events_tenant_iso ON events
  USING (hotel_org_id = current_setting('app.current_org_id', true)::uuid
         OR current_setting('app.current_role', true) IN ('PLATFORM_ADMIN','FINANCE_OPS'));

COMMIT;
`;

export const POSTGRES_ROLLBACK_SQL = `-- AtithiOps V12.2 — Safe Rollback (001_initial_schema.down.sql)
-- WARNING: Only execute in non-production or pre-launch environments.
BEGIN;
DROP TABLE IF EXISTS background_jobs, audit_logs, shutdown_reserve_snapshots, disputes,
  refunds, recovery_claims, journal_lines, journal_entries, ledger_accounts,
  booking_advances, commercial_agreements, shift_assignments, shifts, events,
  workers, user_sessions, users, properties, organizations CASCADE;
DROP FUNCTION IF EXISTS enforce_balanced_journal();
COMMIT;
`;

export const POSTGRES_SEED_SQL = `-- AtithiOps V12.2 — Synthetic Indian Hospitality Seed Data
-- Strictly fictional records. Zero real PII.
BEGIN;

INSERT INTO ledger_accounts (code, name, classification, normal_balance) VALUES
  ('CASH_BANK_CLEARING', 'Bank / Authorized PA Clearing', 'ASSET', 'DEBIT'),
  ('CUSTOMER_ADVANCES', 'Customer Booking Advances', 'LIABILITY', 'CREDIT'),
  ('EARNED_PLATFORM_REVENUE', 'Earned Platform Revenue', 'REVENUE', 'CREDIT'),
  ('WORKER_OBLIGATIONS', 'Worker Wage Obligations', 'LIABILITY', 'CREDIT'),
  ('AGENCY_OBLIGATIONS', 'Agency / Operator Obligations', 'LIABILITY', 'CREDIT'),
  ('REFUND_LIABILITIES', 'Refund Liabilities', 'LIABILITY', 'CREDIT'),
  ('DISPUTED_AMOUNTS', 'Disputed / Frozen Amounts', 'LIABILITY', 'CREDIT'),
  ('TAXES_PAYABLE', 'Taxes Payable (GST / TCS / TDS)', 'LIABILITY', 'CREDIT'),
  ('OPERATING_FUNDS', 'Platform Operating Funds', 'ASSET', 'DEBIT'),
  ('SHUTDOWN_RESERVE', 'Dynamic Shutdown Reserve', 'RESERVE', 'CREDIT')
ON CONFLICT (code) DO NOTHING;

INSERT INTO organizations (id, org_type, legal_name, gstin, status) VALUES
  ('11111111-1111-1111-1111-111111111111', 'PLATFORM', 'AtithiOps Technologies Pvt Ltd (Sandbox)', '27AAECA0000A1Z5', 'ACTIVE'),
  ('22222222-2222-2222-2222-222222222222', 'HOTEL', 'Taj Heritage Banquet Hall Pune (Synthetic)', '27AAACT0000H1Z2', 'ACTIVE'),
  ('33333333-3333-3333-3333-333333333333', 'AGENCY', 'Royal Marigold Hospitality Staffing (Synthetic)', '27AAACR0000S1Z9', 'ACTIVE'),
  ('44444444-4444-4444-4444-444444444444', 'OPERATOR', 'Deccan Banquet Operations (Synthetic)', '27AAACD0000P1Z1', 'ACTIVE')
ON CONFLICT (id) DO NOTHING;

COMMIT;
`;

export const OPENAPI_YAML_SPEC = `openapi: 3.1.0
info:
  title: AtithiOps Platform API
  version: 1.0.0-v12.2
  description: >
    Versioned REST API contract for the AtithiOps Hotel & Banquet Staffing Platform.
    All monetary values are integer paise. Mutating endpoints require Idempotency-Key
    headers and optimistic concurrency via rowVersion. No live payment calls in sandbox.
servers:
  - url: https://api.sandbox.atithiops.example/v1
    description: Private staging / sandbox (no live PII or real payments)
security:
  - bearerAuth: []
paths:
  /health:
    get:
      summary: Liveness & readiness probe
      security: []
      responses:
        '200':
          description: Healthy service with DB and queue status
  /auth/sessions:
    post:
      summary: Authenticate user and issue short-lived JWT + HttpOnly refresh cookie
      security: []
      responses:
        '200': { description: Authenticated }
        '401': { description: Invalid credentials }
  /events:
    get:
      summary: List events scoped to tenant organization
      parameters:
        - { in: query, name: status, schema: { type: string } }
        - { in: query, name: cursor, schema: { type: string } }
        - { in: query, name: limit, schema: { type: integer, maximum: 100 } }
      responses:
        '200': { description: Paginated event list }
    post:
      summary: Create banquet event & staffing requirement
      parameters:
        - { in: header, name: Idempotency-Key, required: true, schema: { type: string } }
      responses:
        '201': { description: Event created in DRAFT state }
        '422': { description: Validation error }
  /events/{eventId}/advances:
    post:
      summary: Record booking-specific advance intent (unearned liability)
      parameters:
        - { in: path, name: eventId, required: true, schema: { type: string, format: uuid } }
        - { in: header, name: Idempotency-Key, required: true, schema: { type: string } }
      responses:
        '201': { description: Advance intent recorded (NOT earned revenue) }
  /shifts/{shiftId}/assignments:
    post:
      summary: Assign verified worker or standby replacement (row_version guarded)
      parameters:
        - { in: path, name: shiftId, required: true, schema: { type: string, format: uuid } }
        - { in: header, name: Idempotency-Key, required: true, schema: { type: string } }
      responses:
        '201': { description: Assignment created }
        '409': { description: Final slot already claimed (optimistic lock conflict) }
  /assignments/{assignmentId}/clock:
    post:
      summary: Clock-in or clock-out with strict ISO-8601 monotonicity check
      parameters:
        - { in: path, name: assignmentId, required: true, schema: { type: string, format: uuid } }
        - { in: header, name: Idempotency-Key, required: true, schema: { type: string } }
      responses:
        '200': { description: Attendance timestamp recorded }
        '409': { description: Duplicate check-in or illegal state transition }
  /assignments/{assignmentId}/verify:
    post:
      summary: Hotel manager verifies attendance and triggers balanced ledger posting
      responses:
        '200': { description: Verified and queued for settlement }
  /webhooks/payments/{provider}:
    post:
      summary: HMAC-verified idempotent webhook ingestion for payment provider notifications
      parameters:
        - { in: path, name: provider, required: true, schema: { type: string } }
        - { in: header, name: X-Webhook-Signature, required: true, schema: { type: string } }
      responses:
        '200': { description: Accepted or idempotently ignored duplicate }
        '401': { description: Invalid HMAC signature }
  /recovery-claims:
    post:
      summary: Submit recovery claim for independent evidence verification (₹0 until verified)
      responses:
        '201': { description: Claim queued for Finance Ops verification }
  /recovery-claims/{claimId}/verify:
    post:
      summary: Finance Ops approves/rejects recovery claim (55/45 split or ₹0 disqualifier)
      responses:
        '200': { description: Recovery determination posted }
  /refunds/quote:
    post:
      summary: Deterministic cancellation refund calculation by notice window
      responses:
        '200': { description: Exact refundablePaise and retainedPaise returned }
  /ledger/trial-balance:
    get:
      summary: Returns all 10 segregated accounts and confirms zero-sum invariant
      responses:
        '200': { description: Balanced trial balance report }
  /disputes:
    post:
      summary: Open dispute and freeze disputed amount in DISPUTED_AMOUNTS bucket
      responses:
        '201': { description: Dispute opened and quarantined }
  /privacy/data-export:
    post:
      summary: DPDP Rule 14 data principal export request (max 90-day statutory SLA)
      responses:
        '202': { description: Asynchronous export job queued }
  /organizations/{orgId}/suspend:
    post:
      summary: Platform Admin revokes active sessions and pauses new bookings
      responses:
        '200': { description: Organization suspended }
components:
  securitySchemes:
    bearerAuth:
      type: http
      scheme: bearer
      bearerFormat: JWT
  schemas:
    ErrorEnvelope:
      type: object
      required: [code, message, requestId]
      properties:
        code: { type: string }
        message: { type: string }
        requestId: { type: string }
        details: { type: object }
`;
