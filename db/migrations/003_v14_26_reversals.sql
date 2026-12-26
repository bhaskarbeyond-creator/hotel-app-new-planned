-- AtithiOps V14.26.2 — Idempotent Upgrade Migration: append-only payout_reversals & webhook_events IGNORED status
-- Safe to run repeatedly on live PostgreSQL 16 databases without dropping tables or data.
BEGIN;

-- Expand webhook_events.status CHECK constraint to allow IGNORED (P1-04)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'atithi_v14.webhook_events'::regclass
      AND conname = 'webhook_events_status_check'
  ) THEN
    ALTER TABLE atithi_v14.webhook_events DROP CONSTRAINT webhook_events_status_check;
  END IF;
  ALTER TABLE atithi_v14.webhook_events
    ADD CONSTRAINT webhook_events_status_check CHECK (status IN ('RECEIVED','PROCESSED','FAILED','IGNORED'));
END $$;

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

-- Dedicated append-only payout_reversals table with forced RLS (P1-05)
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

ALTER TABLE atithi_v14.payout_reversals ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_v14.payout_reversals FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_v14.payout_reversals;
CREATE POLICY tenant_isolation ON atithi_v14.payout_reversals
  USING (tenant_id = atithi_v14.require_tenant_id())
  WITH CHECK (tenant_id = atithi_v14.require_tenant_id());

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT SELECT, INSERT ON atithi_v14.payout_reversals TO app_runtime;
    REVOKE UPDATE, DELETE, TRUNCATE ON atithi_v14.payout_reversals FROM app_runtime;
  END IF;
END $$;

-- Idempotent legacy reversal backfill from payout_outbox.last_error marker (V14.26.4 P1-08)
INSERT INTO atithi_v14.payout_reversals (
  tenant_id,
  id,
  payout_id,
  provider_event_id,
  amount_paise,
  reason
)
SELECT
  po.tenant_id,
  md5(po.tenant_id::text || ':legacy_reversal:' || po.id::text)::uuid,
  po.id,
  'legacy_backfill_' || po.id::text,
  LEAST(parsed.max_reversed_paise, po.amount_paise::numeric)::bigint,
  'LEGACY_LAST_ERROR_BACKFILL'
FROM atithi_v14.payout_outbox po
CROSS JOIN LATERAL (
  SELECT MAX(m[1]::numeric) AS max_reversed_paise
  FROM regexp_matches(po.last_error, '\[REVERSED_PAISE:([0-9]+)\]', 'g') AS m
) parsed
WHERE po.status = 'SUCCEEDED'
  AND po.last_error ~ '\[REVERSED_PAISE:[0-9]+\]'
  AND parsed.max_reversed_paise > 0
  AND parsed.max_reversed_paise <= 9007199254740991
  AND NOT EXISTS (
    SELECT 1
    FROM atithi_v14.payout_reversals r
    WHERE r.tenant_id = po.tenant_id
      AND r.payout_id = po.id
  )
ON CONFLICT (tenant_id, provider_event_id) DO NOTHING;

COMMIT;
