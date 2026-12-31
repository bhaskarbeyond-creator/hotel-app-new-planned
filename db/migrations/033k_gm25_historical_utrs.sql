-- AtithiOps V4 — GM25 Cross-Day Tenant-Scoped Historical UTR Ledger (`033k_`)
--
-- Additive, double-apply-safe PostgreSQL 16 migration closing W158 #2:
--   1. `gm25_historical_utrs` table storing normalized uppercase UTRs scoped strictly by `tenant_id`
--      with BIGINT paise monetary columns (`amount_paise >= 0`, `worker_fee_paise = 0` invariant).
--   2. Composite tenant-scoped `UNIQUE (tenant_id, normalized_utr)` (no bare global UNIQUE).
--   3. Query indexes on `(tenant_id, settled_at DESC)` and `(tenant_id, settlement_id)`.
--   4. `ENABLE` + `FORCE ROW LEVEL SECURITY` with tenant isolation policies on `app.tenant_id`.
--   5. Append-only `BEFORE UPDATE OR DELETE` trigger blocking mutations.
--   6. Guarded `app_runtime` role grants for `SELECT, INSERT` ONLY (zero UPDATE/DELETE grants).

BEGIN;

CREATE TABLE IF NOT EXISTS gm25_historical_utrs (
  id                BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id         TEXT        NOT NULL,
  normalized_utr    TEXT        NOT NULL,
  settlement_id     TEXT        NOT NULL,
  settled_at        TIMESTAMPTZ NOT NULL,
  amount_paise      BIGINT      NOT NULL,
  worker_fee_paise  BIGINT      NOT NULL DEFAULT 0,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT chk_gm25_historical_utrs_tenant_nonempty
    CHECK (char_length(btrim(tenant_id)) >= 3 AND tenant_id = btrim(tenant_id)),
  CONSTRAINT chk_gm25_historical_utrs_normalized_utr
    CHECK (
      char_length(normalized_utr) >= 4
      AND normalized_utr = UPPER(btrim(normalized_utr))
      AND normalized_utr !~ '\s'
    ),
  CONSTRAINT chk_gm25_historical_utrs_settlement_nonempty
    CHECK (char_length(btrim(settlement_id)) >= 3 AND settlement_id = btrim(settlement_id)),
  CONSTRAINT chk_gm25_historical_utrs_amount_paise_nonneg
    CHECK (amount_paise >= 0),
  CONSTRAINT chk_gm25_historical_utrs_worker_fee_zero
    CHECK (worker_fee_paise = 0),
  CONSTRAINT uq_gm25_historical_utrs_tenant_utr
    UNIQUE (tenant_id, normalized_utr)
);

CREATE INDEX IF NOT EXISTS idx_gm25_historical_utrs_tenant_settled
  ON gm25_historical_utrs (tenant_id, settled_at DESC);

CREATE INDEX IF NOT EXISTS idx_gm25_historical_utrs_tenant_settlement
  ON gm25_historical_utrs (tenant_id, settlement_id);

-- ============================================================================
-- Row-Level Security (Strict Tenant Isolation via app.tenant_id)
-- ============================================================================
ALTER TABLE gm25_historical_utrs ENABLE ROW LEVEL SECURITY;
ALTER TABLE gm25_historical_utrs FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS pol_gm25_historical_utrs_select ON gm25_historical_utrs;
CREATE POLICY pol_gm25_historical_utrs_select
  ON gm25_historical_utrs
  FOR SELECT
  USING (tenant_id = current_setting('app.tenant_id', true));

DROP POLICY IF EXISTS pol_gm25_historical_utrs_insert ON gm25_historical_utrs;
CREATE POLICY pol_gm25_historical_utrs_insert
  ON gm25_historical_utrs
  FOR INSERT
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

-- ============================================================================
-- Append-Only Mutation Guard Trigger (Blocks UPDATE / DELETE)
-- ============================================================================
CREATE OR REPLACE FUNCTION prevent_gm25_historical_utrs_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'gm25_historical_utrs is append-only; % is forbidden', TG_OP
    USING ERRCODE = 'P0001';
END;
$$;

REVOKE ALL ON FUNCTION prevent_gm25_historical_utrs_mutation() FROM PUBLIC;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_trigger
     WHERE tgname = 'trg_gm25_historical_utrs_append_only'
       AND tgrelid = 'gm25_historical_utrs'::regclass
       AND NOT tgisinternal
  ) THEN
    CREATE TRIGGER trg_gm25_historical_utrs_append_only
      BEFORE UPDATE OR DELETE ON gm25_historical_utrs
      FOR EACH ROW
      EXECUTE FUNCTION prevent_gm25_historical_utrs_mutation();
  END IF;
END $$;

-- ============================================================================
DROP TRIGGER IF EXISTS trg_gm25_historical_utrs_no_truncate ON gm25_historical_utrs;
CREATE TRIGGER trg_gm25_historical_utrs_no_truncate
  BEFORE TRUNCATE ON gm25_historical_utrs
  FOR EACH STATEMENT EXECUTE FUNCTION prevent_gm25_historical_utrs_mutation();

-- Least-Privilege Runtime Grants (SELECT & INSERT ONLY — Zero UPDATE / DELETE)
-- ============================================================================
REVOKE ALL ON TABLE gm25_historical_utrs FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    REVOKE ALL ON TABLE gm25_historical_utrs FROM app_runtime;
    GRANT SELECT, INSERT ON TABLE gm25_historical_utrs TO app_runtime;
  END IF;
END $$;

COMMIT;
