-- AtithiOps V4 — PACK-W138: GM25 PostgreSQL 16 DDL, FORCE RLS, Append-Only Ledger & CAS Seat Swap
-- Idempotent, double-apply-safe DDL aligned with `server/gm25/gm25SqlBuilders.ts` column contracts:
--   1. gm25_webhook_idempotency
--   2. gm25_public_intake_submissions
--   3. gm25_event_ledger_chain
--   4. gm25_supervised_offline_recoveries
--   5. gm25_seat_swap_cas
--
-- Security & Integrity Guarantees:
--   - ENABLE ROW LEVEL SECURITY + FORCE ROW LEVEL SECURITY + tenant_isolation policies
--     using `current_setting('app.tenant_id', true)` on ALL 4 tenant-owned tables.
--   - Non-negative BIGINT paise checks + strict `CHECK (worker_fee_paise = 0)`.
--   - UNIQUE constraints on `idempotency_key`, `utr_reference`, and `(tenant_id, booking_id, seq)`.
--   - Append-only BEFORE UPDATE OR DELETE trigger (+ BEFORE TRUNCATE) on `gm25_event_ledger_chain`.
--   - Least-privilege `app_runtime` grants guarded by `pg_roles` check (zero DELETE grants).
--   - Zero DROP TABLE, zero destructive DDL, zero hardcoded credentials.

BEGIN;

-- ── 1. gm25_webhook_idempotency (tenant-owned) ──
CREATE TABLE IF NOT EXISTS gm25_webhook_idempotency (
  tenant_id        UUID        NOT NULL,
  webhook_id       TEXT        NOT NULL,
  provider         TEXT        NOT NULL,
  event_type       TEXT        NOT NULL,
  utr_reference    TEXT        NOT NULL,
  idempotency_key  TEXT        NOT NULL,
  amount_paise     BIGINT      NOT NULL CHECK (amount_paise >= 0),
  worker_fee_paise BIGINT      NOT NULL DEFAULT 0 CHECK (worker_fee_paise = 0),
  payload_sha256   TEXT        NOT NULL CHECK (payload_sha256 ~ '^[0-9a-f]{64}$'),
  status           TEXT        NOT NULL CHECK (status IN ('PROCESSED', 'REJECTED')),
  received_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, webhook_id),
  CONSTRAINT uq_gm25_webhook_idempotency_key UNIQUE (idempotency_key),
  CONSTRAINT uq_gm25_webhook_utr_reference   UNIQUE (utr_reference),
  CONSTRAINT uq_gm25_webhook_conflict_key    UNIQUE (tenant_id, provider, utr_reference, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_gm25_webhook_tenant_received
  ON gm25_webhook_idempotency (tenant_id, received_at DESC);

-- ── 2. gm25_public_intake_submissions (public pre-tenant masked-PII intake) ──
CREATE TABLE IF NOT EXISTS gm25_public_intake_submissions (
  intake_id            TEXT        NOT NULL PRIMARY KEY,
  submission_type      TEXT        NOT NULL CHECK (submission_type IN ('DEMO_REQUEST', 'SUPPORT_TICKET')),
  requester_role       TEXT        NOT NULL,
  organization_name    TEXT        NOT NULL CHECK (char_length(btrim(organization_name)) BETWEEN 1 AND 160),
  city_code            TEXT        NOT NULL CHECK (char_length(btrim(city_code)) BETWEEN 2 AND 16),
  contact_phone_masked TEXT        NOT NULL CHECK (contact_phone_masked ~ '[X*]{4,}'),
  contact_email_masked TEXT        NULL     CHECK (contact_email_masked IS NULL OR position('***' IN contact_email_masked) > 0),
  contact_hash_sha256  TEXT        NOT NULL CHECK (contact_hash_sha256 ~ '^[0-9a-f]{64}$'),
  summary_note         TEXT        NOT NULL CHECK (char_length(btrim(summary_note)) BETWEEN 1 AND 500),
  locale               TEXT        NOT NULL CHECK (locale IN ('en', 'te', 'hi', 'ta', 'kn')),
  idempotency_key      TEXT        NOT NULL,
  submitted_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_gm25_public_intake_idempotency_key UNIQUE (idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_gm25_public_intake_type_submitted
  ON gm25_public_intake_submissions (submission_type, submitted_at DESC);

-- ── 3. gm25_event_ledger_chain (tenant-owned, append-only hash-chained ledger) ──
CREATE TABLE IF NOT EXISTS gm25_event_ledger_chain (
  tenant_id          UUID        NOT NULL,
  event_id           TEXT        NOT NULL,
  booking_id         TEXT        NOT NULL,
  seq                INTEGER     NOT NULL CHECK (seq >= 1),
  event_type         TEXT        NOT NULL,
  actor_user_id      TEXT        NOT NULL,
  actor_role         TEXT        NOT NULL,
  prev_hash          TEXT        NOT NULL CHECK (prev_hash ~ '^[0-9a-f]{64}$'),
  payload_hash       TEXT        NOT NULL CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
  amount_delta_paise BIGINT      NOT NULL,
  worker_fee_paise   BIGINT      NOT NULL DEFAULT 0 CHECK (worker_fee_paise = 0),
  occurred_at        TIMESTAMPTZ NOT NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, event_id),
  CONSTRAINT uq_gm25_event_ledger_chain_booking_seq UNIQUE (tenant_id, booking_id, seq)
);

CREATE INDEX IF NOT EXISTS idx_gm25_event_ledger_chain_tenant_booking_seq
  ON gm25_event_ledger_chain (tenant_id, booking_id, seq DESC);

-- ── 4. gm25_supervised_offline_recoveries (tenant-owned, Maker != Checker) ──
CREATE TABLE IF NOT EXISTS gm25_supervised_offline_recoveries (
  tenant_id              UUID        NOT NULL,
  recovery_id            TEXT        NOT NULL,
  idempotency_key        TEXT        NOT NULL,
  worker_user_id         TEXT        NOT NULL,
  assignment_id          TEXT        NOT NULL,
  supervisor_user_id     TEXT        NOT NULL,
  supervisor_role        TEXT        NOT NULL,
  approval_id            TEXT        NOT NULL,
  recovery_reason        TEXT        NOT NULL CHECK (char_length(btrim(recovery_reason)) >= 5),
  queued_at_client_ms    BIGINT      NOT NULL CHECK (queued_at_client_ms >= 0),
  approved_at_server_ms  BIGINT      NOT NULL CHECK (approved_at_server_ms >= 0),
  committed_at_server_ms BIGINT      NOT NULL CHECK (committed_at_server_ms >= 0),
  status                 TEXT        NOT NULL DEFAULT 'RECOVERED' CHECK (status IN ('RECOVERED', 'REJECTED')),
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, recovery_id),
  CONSTRAINT chk_gm25_recovery_maker_checker     CHECK (lower(worker_user_id) <> lower(supervisor_user_id)),
  CONSTRAINT uq_gm25_supervised_recovery_idem    UNIQUE (idempotency_key),
  CONSTRAINT uq_gm25_supervised_recovery_t_idem  UNIQUE (tenant_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_gm25_supervised_recoveries_tenant_worker
  ON gm25_supervised_offline_recoveries (tenant_id, worker_user_id, committed_at_server_ms DESC);

-- ── 5. gm25_seat_swap_cas (tenant-owned, optimistic CAS concurrency lock) ──
CREATE TABLE IF NOT EXISTS gm25_seat_swap_cas (
  tenant_id                 UUID        NOT NULL,
  id                        TEXT        NOT NULL,
  booking_id                TEXT        NOT NULL,
  seat_no                   INTEGER     NOT NULL CHECK (seat_no >= 1),
  worker_user_id            TEXT        NOT NULL,
  replaced_by_assignment_id TEXT        NULL,
  swap_request_id           TEXT        NULL,
  status                    TEXT        NOT NULL CHECK (status IN ('BOOKED', 'CHECKED_IN', 'SWAPPED_OUT', 'COMPLETED', 'CANCELLED')),
  version                   INTEGER     NOT NULL DEFAULT 0 CHECK (version >= 0),
  worker_fee_paise          BIGINT      NOT NULL DEFAULT 0 CHECK (worker_fee_paise = 0),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT uq_gm25_seat_swap_cas_booking_seat UNIQUE (tenant_id, booking_id, seat_no),
  CONSTRAINT uq_gm25_seat_swap_cas_swap_request UNIQUE (tenant_id, swap_request_id)
);

CREATE INDEX IF NOT EXISTS idx_gm25_seat_swap_cas_tenant_booking_version
  ON gm25_seat_swap_cas (tenant_id, booking_id, version);

-- ── 6. Append-Only Immutability Trigger on gm25_event_ledger_chain ──
CREATE OR REPLACE FUNCTION gm25_deny_ledger_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'gm25_event_ledger_chain is strictly append-only; % is forbidden', TG_OP
    USING ERRCODE = '23514';
END;
$$;

DROP TRIGGER IF EXISTS trg_gm25_event_ledger_chain_immutable ON gm25_event_ledger_chain;
CREATE TRIGGER trg_gm25_event_ledger_chain_immutable
  BEFORE UPDATE OR DELETE ON gm25_event_ledger_chain
  FOR EACH ROW EXECUTE FUNCTION gm25_deny_ledger_mutation();

DROP TRIGGER IF EXISTS trg_gm25_event_ledger_chain_no_truncate ON gm25_event_ledger_chain;
CREATE TRIGGER trg_gm25_event_ledger_chain_no_truncate
  BEFORE TRUNCATE ON gm25_event_ledger_chain
  FOR EACH STATEMENT EXECUTE FUNCTION gm25_deny_ledger_mutation();

-- ── 7. ENABLE + FORCE ROW LEVEL SECURITY & Tenant Isolation Policies ──
ALTER TABLE gm25_webhook_idempotency ENABLE ROW LEVEL SECURITY;
ALTER TABLE gm25_webhook_idempotency FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON gm25_webhook_idempotency;
CREATE POLICY tenant_isolation ON gm25_webhook_idempotency
  USING (tenant_id = NULLIF(btrim(current_setting('app.tenant_id', true)), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(btrim(current_setting('app.tenant_id', true)), '')::uuid);

ALTER TABLE gm25_event_ledger_chain ENABLE ROW LEVEL SECURITY;
ALTER TABLE gm25_event_ledger_chain FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON gm25_event_ledger_chain;
CREATE POLICY tenant_isolation ON gm25_event_ledger_chain
  USING (tenant_id = NULLIF(btrim(current_setting('app.tenant_id', true)), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(btrim(current_setting('app.tenant_id', true)), '')::uuid);

ALTER TABLE gm25_supervised_offline_recoveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE gm25_supervised_offline_recoveries FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON gm25_supervised_offline_recoveries;
CREATE POLICY tenant_isolation ON gm25_supervised_offline_recoveries
  USING (tenant_id = NULLIF(btrim(current_setting('app.tenant_id', true)), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(btrim(current_setting('app.tenant_id', true)), '')::uuid);

ALTER TABLE gm25_seat_swap_cas ENABLE ROW LEVEL SECURITY;
ALTER TABLE gm25_seat_swap_cas FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON gm25_seat_swap_cas;
CREATE POLICY tenant_isolation ON gm25_seat_swap_cas
  USING (tenant_id = NULLIF(btrim(current_setting('app.tenant_id', true)), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(btrim(current_setting('app.tenant_id', true)), '')::uuid);

-- ── 8. Guarded Least-Privilege Grants for `app_runtime` (Zero DELETE Grants) ──
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT SELECT, INSERT ON
      gm25_webhook_idempotency,
      gm25_public_intake_submissions,
      gm25_event_ledger_chain,
      gm25_supervised_offline_recoveries
    TO app_runtime;

    GRANT SELECT, INSERT, UPDATE ON
      gm25_seat_swap_cas
    TO app_runtime;

    REVOKE UPDATE, DELETE, TRUNCATE ON
      gm25_webhook_idempotency,
      gm25_public_intake_submissions,
      gm25_event_ledger_chain,
      gm25_supervised_offline_recoveries
    FROM app_runtime;

    REVOKE DELETE, TRUNCATE ON
      gm25_seat_swap_cas
    FROM app_runtime;
  END IF;
END $$;

COMMIT;
