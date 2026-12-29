-- AtithiOps V15.05 — Wave V4-08H.2-PRE: Standby Callout Batches, Offers, Events & Reliability Signals (DDL Prerequisite ONLY)
-- Additive, double-apply idempotent migration in schema `atithi_product_v1`:
--   1. Creates append-only tables:
--        - `atithi_product_v1.standby_callout_batches`
--        - `atithi_product_v1.standby_callout_offers`
--        - `atithi_product_v1.standby_callout_events`
--        - `atithi_product_v1.reliability_signal_events`
--   2. Enforces composite `(tenant_id, id)` primary keys & composite tenant-scoped foreign keys.
--   3. Enforces append-only immutability via existing `atithi_product_v1.deny_row_mutation()` triggers
--      (`BEFORE UPDATE OR DELETE` and `BEFORE TRUNCATE`) on all 4 tables.
--   4. Enforces ENABLE + FORCE ROW LEVEL SECURITY scoped to `atithi_product_v1.require_tenant_id()`
--      in both `USING` and `WITH CHECK`.
--   5. Enforces least-privilege access (`REVOKE ALL` from `PUBLIC` & `app_runtime`, `GRANT SELECT, INSERT`
--      ONLY to `app_runtime` under `DO $$` role existence guards).
--   6. Stores ZERO raw phone, Aadhaar, PAN, GPS, email, or message body columns — strictly 64-hex
--      SHA-256 / HMAC-SHA-256 digests and allowlisted status/event/reason/signal codes.
--
-- Keeps all prior migrations (001..031) and `atithi_v14` 100% untouched.
-- Safe to apply repeatedly on empty or populated databases.

BEGIN;

CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

-- 1. Append-only `standby_callout_batches` (callout initiation ledger)
CREATE TABLE IF NOT EXISTS atithi_product_v1.standby_callout_batches (
  tenant_id               UUID NOT NULL,
  id                      UUID NOT NULL DEFAULT gen_random_uuid(),
  booking_id              UUID NOT NULL,
  original_assignment_id  UUID NULL,
  initiated_by_user_id    UUID NOT NULL,
  trigger_code            TEXT NOT NULL CHECK (
    trigger_code IN ('NO_SHOW_SHORTFALL', 'LAST_MINUTE_DROPOUT', 'AGENCY_ESCALATION', 'MANUAL_FILL')
  ),
  initial_status_code     TEXT NOT NULL DEFAULT 'DISPATCHED' CHECK (
    initial_status_code IN ('DISPATCHED')
  ),
  requested_headcount     INTEGER NOT NULL CHECK (requested_headcount BETWEEN 1 AND 500),
  candidate_count         INTEGER NOT NULL CHECK (candidate_count BETWEEN 1 AND 1000),
  idempotency_digest      TEXT NOT NULL CHECK (idempotency_digest ~ '^[0-9a-f]{64}$'),
  expires_at              TIMESTAMPTZ NOT NULL,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT uq_standby_callout_batches_idempotency
    UNIQUE (tenant_id, idempotency_digest),
  CONSTRAINT chk_standby_callout_batches_window
    CHECK (expires_at > created_at),
  CONSTRAINT fk_standby_callout_batches_booking
    FOREIGN KEY (tenant_id, booking_id)
    REFERENCES atithi_product_v1.bookings (tenant_id, id),
  CONSTRAINT fk_standby_callout_batches_original_assignment
    FOREIGN KEY (tenant_id, original_assignment_id)
    REFERENCES atithi_product_v1.assignments (tenant_id, id),
  CONSTRAINT fk_standby_callout_batches_initiator
    FOREIGN KEY (tenant_id, initiated_by_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_standby_callout_batches_tenant_created_id
  ON atithi_product_v1.standby_callout_batches (tenant_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_standby_callout_batches_tenant_booking_created_id
  ON atithi_product_v1.standby_callout_batches (tenant_id, booking_id, created_at DESC, id DESC);

-- 2. Append-only `standby_callout_offers` (targeted standby offer dispatch records; digest-only contact & token)
CREATE TABLE IF NOT EXISTS atithi_product_v1.standby_callout_offers (
  tenant_id            UUID NOT NULL,
  id                   UUID NOT NULL DEFAULT gen_random_uuid(),
  batch_id             UUID NOT NULL,
  booking_id           UUID NOT NULL,
  standby_pool_id      UUID NULL,
  worker_id            UUID NOT NULL,
  standby_claim_id     UUID NULL,
  priority_rank        INTEGER NOT NULL CHECK (priority_rank BETWEEN 1 AND 1000),
  channel_code         TEXT NOT NULL CHECK (
    channel_code IN ('IN_APP', 'SMS_TEMPLATE', 'WHATSAPP_TEMPLATE', 'VOICE_IVR')
  ),
  offer_status_code    TEXT NOT NULL DEFAULT 'SENT' CHECK (
    offer_status_code IN ('QUEUED', 'SENT')
  ),
  contact_hmac_digest  TEXT NOT NULL CHECK (contact_hmac_digest ~ '^[0-9a-f]{64}$'),
  token_sha256_digest  TEXT NOT NULL CHECK (token_sha256_digest ~ '^[0-9a-f]{64}$'),
  expires_at           TIMESTAMPTZ NOT NULL,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT uq_standby_callout_offers_batch_worker
    UNIQUE (tenant_id, batch_id, worker_id),
  CONSTRAINT uq_standby_callout_offers_token_digest
    UNIQUE (tenant_id, token_sha256_digest),
  CONSTRAINT chk_standby_callout_offers_window
    CHECK (expires_at > created_at),
  CONSTRAINT fk_standby_callout_offers_batch
    FOREIGN KEY (tenant_id, batch_id)
    REFERENCES atithi_product_v1.standby_callout_batches (tenant_id, id),
  CONSTRAINT fk_standby_callout_offers_booking
    FOREIGN KEY (tenant_id, booking_id)
    REFERENCES atithi_product_v1.bookings (tenant_id, id),
  CONSTRAINT fk_standby_callout_offers_pool
    FOREIGN KEY (tenant_id, standby_pool_id)
    REFERENCES atithi_product_v1.agency_standby_pool (tenant_id, id),
  CONSTRAINT fk_standby_callout_offers_worker
    FOREIGN KEY (tenant_id, worker_id)
    REFERENCES atithi_product_v1.workers (tenant_id, id),
  CONSTRAINT fk_standby_callout_offers_claim
    FOREIGN KEY (tenant_id, standby_claim_id)
    REFERENCES atithi_product_v1.standby_claims (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_standby_callout_offers_tenant_created_id
  ON atithi_product_v1.standby_callout_offers (tenant_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_standby_callout_offers_tenant_batch_created_id
  ON atithi_product_v1.standby_callout_offers (tenant_id, batch_id, created_at DESC, id DESC);

-- 3. Append-only `standby_callout_events` (state transitions for batches and offers)
CREATE TABLE IF NOT EXISTS atithi_product_v1.standby_callout_events (
  tenant_id              UUID NOT NULL,
  id                     UUID NOT NULL DEFAULT gen_random_uuid(),
  batch_id               UUID NOT NULL,
  offer_id               UUID NULL,
  actor_user_id          UUID NOT NULL,
  event_code             TEXT NOT NULL CHECK (
    event_code IN (
      'BATCH_CREATED',
      'BATCH_FILLED',
      'BATCH_CANCELLED',
      'BATCH_TIMED_OUT',
      'OFFER_SENT',
      'OFFER_DELIVERED',
      'OFFER_ACCEPTED',
      'OFFER_DECLINED',
      'OFFER_EXPIRED',
      'OFFER_SUPERSEDED',
      'CLAIM_PROMOTED'
    )
  ),
  reason_code            TEXT NOT NULL CHECK (
    reason_code IN (
      'INITIAL_DISPATCH',
      'PROVIDER_RECEIPT',
      'WORKER_ACCEPTED',
      'WORKER_DECLINED',
      'SEAT_ALREADY_FILLED',
      'WINDOW_EXPIRED',
      'ADMIN_CANCELLED',
      'AGENCY_CANCELLED',
      'QUORUM_MET'
    )
  ),
  receipt_sha256_digest  TEXT NULL CHECK (
    receipt_sha256_digest IS NULL OR receipt_sha256_digest ~ '^[0-9a-f]{64}$'
  ),
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT chk_standby_callout_events_offer_scope
    CHECK (
      (event_code LIKE 'BATCH_%' AND offer_id IS NULL)
      OR (event_code NOT LIKE 'BATCH_%' AND offer_id IS NOT NULL)
    ),
  CONSTRAINT fk_standby_callout_events_batch
    FOREIGN KEY (tenant_id, batch_id)
    REFERENCES atithi_product_v1.standby_callout_batches (tenant_id, id),
  CONSTRAINT fk_standby_callout_events_offer
    FOREIGN KEY (tenant_id, offer_id)
    REFERENCES atithi_product_v1.standby_callout_offers (tenant_id, id),
  CONSTRAINT fk_standby_callout_events_actor
    FOREIGN KEY (tenant_id, actor_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_standby_callout_events_tenant_created_id
  ON atithi_product_v1.standby_callout_events (tenant_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_standby_callout_events_tenant_batch_created_id
  ON atithi_product_v1.standby_callout_events (tenant_id, batch_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_standby_callout_events_tenant_offer_created_id
  ON atithi_product_v1.standby_callout_events (tenant_id, offer_id, created_at DESC, id DESC)
  WHERE offer_id IS NOT NULL;

-- 4. Append-only `reliability_signal_events` (non-PII coded reliability signal ledger)
CREATE TABLE IF NOT EXISTS atithi_product_v1.reliability_signal_events (
  tenant_id               UUID NOT NULL,
  id                      UUID NOT NULL DEFAULT gen_random_uuid(),
  worker_id               UUID NOT NULL,
  booking_id              UUID NULL,
  assignment_id           UUID NULL,
  callout_batch_id        UUID NULL,
  callout_offer_id        UUID NULL,
  actor_user_id           UUID NOT NULL,
  signal_code             TEXT NOT NULL CHECK (
    signal_code IN (
      'CONFIRMED_SHOW',
      'ON_TIME_CHECKIN',
      'LATE_ARRIVAL',
      'UNEXCUSED_NO_SHOW',
      'STANDBY_ACCEPTED',
      'STANDBY_FULFILLED',
      'STANDBY_DECLINED',
      'STANDBY_TIMEOUT',
      'EXCUSED_DISPUTED'
    )
  ),
  source_code             TEXT NOT NULL CHECK (
    source_code IN ('QR_ATTENDANCE', 'STANDBY_CALLOUT', 'SUPERVISOR_VERIFY', 'DISPUTE_APPEAL')
  ),
  evidence_sha256_digest  TEXT NOT NULL CHECK (evidence_sha256_digest ~ '^[0-9a-f]{64}$'),
  weight_bps              INTEGER NOT NULL CHECK (weight_bps BETWEEN -10000 AND 10000),
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT chk_reliability_signal_events_offer_requires_batch
    CHECK (callout_offer_id IS NULL OR callout_batch_id IS NOT NULL),
  CONSTRAINT fk_reliability_signal_events_worker
    FOREIGN KEY (tenant_id, worker_id)
    REFERENCES atithi_product_v1.workers (tenant_id, id),
  CONSTRAINT fk_reliability_signal_events_booking
    FOREIGN KEY (tenant_id, booking_id)
    REFERENCES atithi_product_v1.bookings (tenant_id, id),
  CONSTRAINT fk_reliability_signal_events_assignment
    FOREIGN KEY (tenant_id, assignment_id)
    REFERENCES atithi_product_v1.assignments (tenant_id, id),
  CONSTRAINT fk_reliability_signal_events_batch
    FOREIGN KEY (tenant_id, callout_batch_id)
    REFERENCES atithi_product_v1.standby_callout_batches (tenant_id, id),
  CONSTRAINT fk_reliability_signal_events_offer
    FOREIGN KEY (tenant_id, callout_offer_id)
    REFERENCES atithi_product_v1.standby_callout_offers (tenant_id, id),
  CONSTRAINT fk_reliability_signal_events_actor
    FOREIGN KEY (tenant_id, actor_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_reliability_signal_events_tenant_created_id
  ON atithi_product_v1.reliability_signal_events (tenant_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_reliability_signal_events_tenant_batch_created_id
  ON atithi_product_v1.reliability_signal_events (tenant_id, callout_batch_id, created_at DESC, id DESC)
  WHERE callout_batch_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_reliability_signal_events_tenant_worker_created_id
  ON atithi_product_v1.reliability_signal_events (tenant_id, worker_id, created_at DESC, id DESC);

-- 5. Strictly append-only triggers (UPDATE, DELETE, TRUNCATE denied) reusing deny_row_mutation()
DROP TRIGGER IF EXISTS trg_standby_callout_batches_immutable ON atithi_product_v1.standby_callout_batches;
CREATE TRIGGER trg_standby_callout_batches_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.standby_callout_batches
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_standby_callout_batches_no_truncate ON atithi_product_v1.standby_callout_batches;
CREATE TRIGGER trg_standby_callout_batches_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.standby_callout_batches
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_standby_callout_offers_immutable ON atithi_product_v1.standby_callout_offers;
CREATE TRIGGER trg_standby_callout_offers_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.standby_callout_offers
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_standby_callout_offers_no_truncate ON atithi_product_v1.standby_callout_offers;
CREATE TRIGGER trg_standby_callout_offers_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.standby_callout_offers
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_standby_callout_events_immutable ON atithi_product_v1.standby_callout_events;
CREATE TRIGGER trg_standby_callout_events_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.standby_callout_events
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_standby_callout_events_no_truncate ON atithi_product_v1.standby_callout_events;
CREATE TRIGGER trg_standby_callout_events_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.standby_callout_events
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_reliability_signal_events_immutable ON atithi_product_v1.reliability_signal_events;
CREATE TRIGGER trg_reliability_signal_events_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.reliability_signal_events
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_reliability_signal_events_no_truncate ON atithi_product_v1.reliability_signal_events;
CREATE TRIGGER trg_reliability_signal_events_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.reliability_signal_events
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

-- 6. Enforce ENABLE + FORCE ROW LEVEL SECURITY scoped to `app.tenant_id` on all 4 tables
ALTER TABLE atithi_product_v1.standby_callout_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.standby_callout_batches FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.standby_callout_batches;
CREATE POLICY tenant_isolation ON atithi_product_v1.standby_callout_batches
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

ALTER TABLE atithi_product_v1.standby_callout_offers ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.standby_callout_offers FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.standby_callout_offers;
CREATE POLICY tenant_isolation ON atithi_product_v1.standby_callout_offers
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

ALTER TABLE atithi_product_v1.standby_callout_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.standby_callout_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.standby_callout_events;
CREATE POLICY tenant_isolation ON atithi_product_v1.standby_callout_events
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

ALTER TABLE atithi_product_v1.reliability_signal_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.reliability_signal_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.reliability_signal_events;
CREATE POLICY tenant_isolation ON atithi_product_v1.reliability_signal_events
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

-- 7. Least-privilege permissions (`REVOKE ALL` from `PUBLIC` and `app_runtime`, `GRANT SELECT, INSERT` ONLY)
REVOKE ALL ON TABLE
  atithi_product_v1.standby_callout_batches,
  atithi_product_v1.standby_callout_offers,
  atithi_product_v1.standby_callout_events,
  atithi_product_v1.reliability_signal_events
FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT USAGE ON SCHEMA atithi_product_v1 TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.require_tenant_id() TO app_runtime;
    REVOKE ALL ON TABLE
      atithi_product_v1.standby_callout_batches,
      atithi_product_v1.standby_callout_offers,
      atithi_product_v1.standby_callout_events,
      atithi_product_v1.reliability_signal_events
    FROM app_runtime;
    GRANT SELECT, INSERT ON TABLE
      atithi_product_v1.standby_callout_batches,
      atithi_product_v1.standby_callout_offers,
      atithi_product_v1.standby_callout_events,
      atithi_product_v1.reliability_signal_events
    TO app_runtime;
  END IF;
END $$;

COMMIT;
