-- AtithiOps V14.70 — Wave S Final Six Operational Screens
-- Tables in schema `atithi_product_v1`:
--   1. `roster_blasts`            (C10 — sandbox-queued agency roster blasts; ZERO raw phones)
--   2. `roster_blast_recipients`  (C10 — masked worker aliases & response status; ZERO raw phones)
--   3. `worker_payout_trackers`   (W-06 — read-only DBT payout status; worker_fee_paise = 0 forever; ZERO wallet balance)
--   4. `connector_webhook_events` (I2 — append-only sanitized webhook metadata; SELECT, INSERT only + deny_row_mutation triggers)
--
-- Keeps all prior migrations (001..017) and `atithi_v14` 100% untouched.
-- Reuses canonical `atithi_product_v1.require_tenant_id()` & `atithi_product_v1.deny_row_mutation()`.
-- Fully idempotent (safe to apply repeatedly).
-- Enforces ENABLE + FORCE ROW LEVEL SECURITY scoped to `app.tenant_id`.
-- ₹0 worker fee forever. ZERO worker wallet/balance columns.
-- ZERO raw phone numbers, emails, PAN, Aadhaar, bank numbers, tokens, secrets, payloads, or exact GPS.

BEGIN;

CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

-- 1. roster_blasts (C10: sandbox-queued WhatsApp roster blast header)
CREATE TABLE IF NOT EXISTS atithi_product_v1.roster_blasts (
  id                UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id         UUID NOT NULL,
  agency_id         UUID NOT NULL,
  shift_request_id  UUID NULL,
  template_code     TEXT NOT NULL CHECK (template_code::text COLLATE "C" ~ '^[a-z0-9_.-]{3,64}$'),
  status            TEXT NOT NULL DEFAULT 'QUEUED_SANDBOX' CHECK (
    status IN ('QUEUED_SANDBOX', 'PARTIAL', 'COMPLETED', 'CANCELLED')
  ),
  total_recipients  INT NOT NULL DEFAULT 0 CHECK (total_recipients >= 0 AND total_recipients <= 500),
  confirmed_count   INT NOT NULL DEFAULT 0 CHECK (confirmed_count >= 0),
  declined_count    INT NOT NULL DEFAULT 0 CHECK (declined_count >= 0),
  created_by        UUID NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT chk_roster_blasts_counts_bound
    CHECK (confirmed_count + declined_count <= total_recipients),
  CONSTRAINT fk_roster_blasts_agency
    FOREIGN KEY (tenant_id, agency_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_roster_blasts_created_by
    FOREIGN KEY (tenant_id, created_by)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_roster_blasts_booking
    FOREIGN KEY (tenant_id, shift_request_id)
    REFERENCES atithi_product_v1.bookings (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_roster_blasts_tenant_created
  ON atithi_product_v1.roster_blasts (tenant_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_roster_blasts_tenant_agency_created
  ON atithi_product_v1.roster_blasts (tenant_id, agency_id, created_at DESC, id DESC);

-- 2. roster_blast_recipients (C10: masked alias recipients — ZERO raw phone numbers)
CREATE TABLE IF NOT EXISTS atithi_product_v1.roster_blast_recipients (
  id               UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id        UUID NOT NULL,
  blast_id         UUID NOT NULL,
  worker_alias     TEXT NOT NULL CHECK (char_length(btrim(worker_alias)) BETWEEN 2 AND 48),
  worker_id        UUID NULL,
  delivery_status  TEXT NOT NULL DEFAULT 'QUEUED_SANDBOX' CHECK (
    delivery_status IN ('QUEUED_SANDBOX', 'SENT', 'DELIVERED', 'FAILED')
  ),
  response_status  TEXT NOT NULL DEFAULT 'PENDING' CHECK (
    response_status IN ('PENDING', 'CONFIRMED', 'DECLINED')
  ),
  responded_at     TIMESTAMPTZ NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT fk_roster_blast_recipients_blast
    FOREIGN KEY (tenant_id, blast_id)
    REFERENCES atithi_product_v1.roster_blasts (tenant_id, id),
  CONSTRAINT fk_roster_blast_recipients_worker
    FOREIGN KEY (tenant_id, worker_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_roster_blast_recipients_tenant_blast
  ON atithi_product_v1.roster_blast_recipients (tenant_id, blast_id, created_at ASC, id ASC);

CREATE INDEX IF NOT EXISTS idx_roster_blast_recipients_tenant_worker
  ON atithi_product_v1.roster_blast_recipients (tenant_id, worker_id, created_at DESC)
  WHERE worker_id IS NOT NULL;

-- 3. worker_payout_trackers (W-06: read-only DBT payout tracker — ₹0 worker fee, ZERO wallet balance)
CREATE TABLE IF NOT EXISTS atithi_product_v1.worker_payout_trackers (
  id                   UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id            UUID NOT NULL,
  worker_id            UUID NOT NULL,
  shift_close_id       UUID NULL,
  bank_account_masked  TEXT NOT NULL CHECK (bank_account_masked::text COLLATE "C" ~ '^\*{4}[0-9A-Za-z]{4}$'),
  upi_handle_masked    TEXT NULL CHECK (upi_handle_masked IS NULL OR char_length(btrim(upi_handle_masked)) BETWEEN 4 AND 48),
  gross_amount_paise   BIGINT NOT NULL CHECK (gross_amount_paise >= 0),
  worker_fee_paise     BIGINT NOT NULL DEFAULT 0 CHECK (worker_fee_paise = 0),
  status               TEXT NOT NULL DEFAULT 'SCHEDULED_SANDBOX' CHECK (
    status IN ('SCHEDULED_SANDBOX', 'PROCESSING', 'PAID', 'FAILED')
  ),
  utr_masked           TEXT NULL CHECK (utr_masked IS NULL OR utr_masked::text COLLATE "C" ~ '^\*{4}[0-9A-Za-z]{4}$'),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT fk_worker_payout_trackers_worker
    FOREIGN KEY (tenant_id, worker_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_worker_payout_trackers_tenant_created
  ON atithi_product_v1.worker_payout_trackers (tenant_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_worker_payout_trackers_tenant_worker_created
  ON atithi_product_v1.worker_payout_trackers (tenant_id, worker_id, created_at DESC, id DESC);

-- 4. connector_webhook_events (I2: append-only sanitized metadata — ZERO raw payloads/secrets)
CREATE TABLE IF NOT EXISTS atithi_product_v1.connector_webhook_events (
  id                  UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id           UUID NOT NULL,
  provider            TEXT NOT NULL CHECK (provider IN ('RAZORPAY', 'RAZORPAYX', 'META_WA')),
  event_type          TEXT NOT NULL CHECK (event_type::text COLLATE "C" ~ '^[A-Za-z0-9_.:-]{2,80}$'),
  signature_verified  BOOLEAN NOT NULL,
  http_status         INT NOT NULL CHECK (http_status BETWEEN 100 AND 599),
  payload_sha256      TEXT NOT NULL CHECK (char_length(payload_sha256) = 64 AND payload_sha256::text COLLATE "C" ~ '^[0-9a-f]{64}$'),
  received_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_connector_webhook_events_tenant_received
  ON atithi_product_v1.connector_webhook_events (tenant_id, received_at DESC, id DESC);

DROP TRIGGER IF EXISTS trg_connector_webhook_events_no_row_mut ON atithi_product_v1.connector_webhook_events;
CREATE TRIGGER trg_connector_webhook_events_no_row_mut
  BEFORE UPDATE OR DELETE ON atithi_product_v1.connector_webhook_events
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_connector_webhook_events_no_truncate ON atithi_product_v1.connector_webhook_events;
CREATE TRIGGER trg_connector_webhook_events_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.connector_webhook_events
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

-- Enforce ENABLE + FORCE ROW LEVEL SECURITY on all four Wave S tables
DO $$
DECLARE
  v_table TEXT;
  v_tables TEXT[] := ARRAY[
    'roster_blasts',
    'roster_blast_recipients',
    'worker_payout_trackers',
    'connector_webhook_events'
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

-- Least-privilege grants for `app_runtime`
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT USAGE ON SCHEMA atithi_product_v1 TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.require_tenant_id() TO app_runtime;

    -- connector_webhook_events is strictly append-only (SELECT, INSERT only)
    GRANT SELECT, INSERT ON atithi_product_v1.connector_webhook_events TO app_runtime;
    REVOKE UPDATE, DELETE, TRUNCATE ON atithi_product_v1.connector_webhook_events FROM app_runtime;

    -- roster_blasts, roster_blast_recipients, worker_payout_trackers: SELECT, INSERT, UPDATE only
    GRANT SELECT, INSERT, UPDATE ON
      atithi_product_v1.roster_blasts,
      atithi_product_v1.roster_blast_recipients,
      atithi_product_v1.worker_payout_trackers
    TO app_runtime;
    REVOKE DELETE, TRUNCATE ON
      atithi_product_v1.roster_blasts,
      atithi_product_v1.roster_blast_recipients,
      atithi_product_v1.worker_payout_trackers
    FROM app_runtime;
  END IF;
END $$;

COMMIT;
