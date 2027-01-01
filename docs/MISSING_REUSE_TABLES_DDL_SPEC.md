# AtithiOps V4 — Missing Blueprint Reuse Tables & PG16 DDL Specification (AI Studio Snapshot)

> **Branch Caveat (`audit/v4-isolated-slices` vs `main`):** AI Studio 1 generated this audit against stale `origin/main` (`36` migrations, pre-Wave-C). On **`audit/v4-isolated-slices`** (`62` migrations, live PG16 verified in Arena 2 Turn 10 `4ed5586`), `worker_availability_events`, `waveCE2eApi.ts`, `waveCBatch2Api.ts`, `waveCBatch3Api.ts`, and `034b_venue_zone_geometry.sql` **DO exist** — ZERO duplicate tables should be created. Retain only the secondary hardening observations (`finance_shift_closes` `(tenant_id, id)` FK note and `pendingBlueprints.ts:536` `dpdp_consents` schema typo).

> **Audit Basis**: Direct workspace inspection of `server/productApi.ts`, `server/productPgRepository.ts`, `engineering/blueprints/pendingBlueprints.ts`, and all 36 files in `db/migrations/` (`001_atithi_v14.sql` .. `033k_gm25_historical_utrs.sql`).

---

## 0. Honest Workspace Reality Check (Existing vs. Missing Paths)

| Requested / Referenced Path | Status in Workspace | Observed Reality |
|---|---|---|
| `server/productApi.ts` | **EXISTS** (`4,329` lines) | Delegates SQL persistence to `server/productPgRepository.ts` across `14` `atithi_product_v1.*` objects (`users`, `sessions`, `cookie_sessions`, `bookings`, `workers`, `assignments`, `qr_grants`, `attendance_events`, `idempotency_keys`, `report_revisions`, `disputes`, `audit_events`, `lookup_user_for_login`, `lookup_cookie_session_by_digest`). **Zero** direct references to `shift_closes`, `worker_availability`, `ledger_entries`, or `compliance_reviews`. |
| `server/waveCE2eApi.ts` | **DOES NOT EXIST** | Actual module is `server/waveCApi.ts` (`agency_compliance_docs` + `agency_compliance_doc_reviews`). |
| `server/waveCBatch2Api.ts` | **DOES NOT EXIST** | Zero files by this name in workspace. |
| `server/waveCBatch3Api.ts` | **DOES NOT EXIST** | Zero files by this name in workspace. |
| `db/migrations/` | **EXISTS** (`36` SQL files) | Highest migrations are `033_v4_08s5_s6_security_provider_pipeline.sql`, `033b_v4_08h2_standby_callouts_hardening.sql`, `033c_v4_08s5_s6_hardening.sql`, and `033k_gm25_historical_utrs.sql`. |
| `db/migrations/034b_*.sql` | **DOES NOT EXIST** | Zero matches repo-wide for `034b`. PG16 `FORCE RLS` + composite tenant FK + `NOT VALID`/`VALIDATE` hardening conventions reside in `025_`, `030_`, `033_`, `033b_`, `033c_`, and `033k_`. |

---

## 1. Blueprint Table Triage (Zero-Duplicate Audit)

All four table names come from `engineering/blueprints/pendingBlueprints.ts:353,376,399,491,536`. Auditing them against actual PG16 migrations avoids creating dangerous duplicate tables:

| Blueprint `reuseTables` Entry | Actual Existing PG16 Table(s) | Verdict | Concrete Gap Found in Existing Schema |
|---|---|---|---|
| `atithi_product_v1.shift_closes` (`pendingBlueprints.ts:353,399,491`) | `atithi_product_v1.finance_shift_closes` (`006_v14_52_wave_b.sql:14-64`, extended `027_v4_08e2_attendance_coverage.sql:85-154`) | **ALREADY EXISTS** (**DO NOT DUPLICATE TABLE**) | `finance_shift_closes` uses single-column `PRIMARY KEY (id)` (`006_:15`) and lacks `UNIQUE (tenant_id, id)`. Consequently `worker_payout_trackers.shift_close_id` (`018_v14_70_wave_s_final_six.sql:90`) has **no composite FK** back to `finance_shift_closes`. If legacy SQL expects identifier `atithi_product_v1.shift_closes`, expose a `security_barrier` + `security_invoker` read-only view only after adding `(tenant_id, id)` uniqueness. |
| `atithi_product_v1.compliance_reviews` (`pendingBlueprints.ts:536`) | `atithi_product_v1.agency_compliance_doc_reviews` (`025_v4_08s4_compliance_reviews.sql:47-97`) + `atithi_product_v1.unified_approval_decisions` (`030_v4_08f1_unified_approvals.sql:40-115`) | **ALREADY EXISTS** (**DO NOT DUPLICATE TABLE**) | `agency_compliance_doc_reviews` already enforces `PRIMARY KEY (tenant_id, id)`, composite FKs to `agency_compliance_docs(tenant_id, id)` and `users(tenant_id, id)`, `deny_row_mutation()` triggers, `FORCE RLS`, and `app_runtime` `SELECT, INSERT` only. Minor hardening gap vs `030_`: Maker!=Checker is enforced in TS (`server/waveCApi.ts`, `server/unifiedApprovalsApi.ts`) rather than a DB constraint, and `pendingBlueprints.ts:536` mis-states schema `atithi_v14.dpdp_consents` (actual table is `atithi_product_v1.dpdp_consents` in `005_v14_51_pilot_ops.sql:33`). |
| `atithi_product_v1.worker_availability` (`pendingBlueprints.ts:376`) | Snapshot only in `atithi_product_v1.agency_standby_pool.availability_status` (`005_:108-157`, `028_:18-43`, `033b_:262-284`); shift blocks in `atithi_product_v1.assignments.schedule_worker_key` (`026_:17-91`, `029_:27-113`) | **GENUINELY MISSING** (as a time-windowed worker availability/blackout table) | Neither `worker_availability` nor `worker_availability_events` exists anywhere in `db/migrations/`. `agency_standby_pool` only holds a single scalar `READY \| ASSIGNED \| UNAVAILABLE` per standby worker, not dated `[window_start, window_end)` availability or leave holds. |
| `atithi_v14.ledger_entries` (`pendingBlueprints.ts:399`) | `atithi_v14.journal_entries` + `atithi_v14.journal_lines` (`001_atithi_v14.sql:392-430`), `atithi_product_v1.service_credit_ledger` (`009_:97-130`), `atithi_product_v1.worker_payout_trackers` (`018_:86-111`), `gm25_historical_utrs` (`033k_:14-40`) | **EXISTS AS `atithi_v14.journal_entries` + `journal_lines`**; **MISSING IN `atithi_product_v1`** for Product V1 billing/shift-close entries | `atithi_v14.journal_entries` FKs target `atithi_v14.bookings` and `atithi_v14.banquet_reports` (`001_:409-410`), so Product V1 tables (`atithi_product_v1.bookings`, `finance_shift_closes`, `gst_invoices`, `shift_quotes`) cannot hold composite FKs to `atithi_v14.journal_entries`. Creating `atithi_v14.ledger_entries` would duplicate `journal_entries`, whereas `atithi_product_v1.ledger_entries` cleanly bridges `V4-08G.1` commercial sub-ledger postings without touching `atithi_v14`. |

---

## 2. Additive Idempotent PG16 DDL (`db/migrations/034_v4_08g_f3_reuse_tables_hardening.sql`)

Matches `025_`/`026_`/`030_`/`033_`/`033b_`/`033c_` conventions:
- Schema-qualified `atithi_product_v1`, `PRIMARY KEY (tenant_id, id)`, composite `(tenant_id, ...)` FKs
- `NOT VALID` -> `VALIDATE CONSTRAINT` for tenant root FKs to `atithi_v14.tenants(id)` (`033c_:244-273`)
- `ENABLE` + `FORCE ROW LEVEL SECURITY` scoped to `atithi_product_v1.require_tenant_id()`
- `REVOKE ALL FROM PUBLIC`, append-only `deny_row_mutation()` triggers on ledger rows, least-privilege `app_runtime` grants (`SELECT, INSERT` on ledger; `SELECT, INSERT, UPDATE` on availability)
- Zero raw Aadhaar/PAN/phone/OTP/bank-account/GPS-home columns (`worker_fee_paise = 0` invariant preserved)

```sql
-- Additive, double-apply idempotent PG16 migration
-- 1. Hardens existing `finance_shift_closes` & `worker_payout_trackers` (no duplicate `shift_closes`)
-- 2. Exposes read-only `security_barrier` + `security_invoker` alias view `compliance_reviews`
--    backed by existing `agency_compliance_doc_reviews` (no duplicate compliance table)
-- 3. Creates `atithi_product_v1.worker_availability` with btree_gist window exclusion & FORCE RLS
-- 4. Creates append-only `atithi_product_v1.ledger_entries` for Product V1 commercial sub-ledger
--    (keeps `atithi_v14.journal_entries` + `journal_lines` 100% untouched)

BEGIN;

CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

-- ============================================================================
-- [A] Harden existing `finance_shift_closes` for composite FKs (NO duplicate table)
-- ============================================================================
CREATE UNIQUE INDEX IF NOT EXISTS uq_finance_shift_closes_tenant_id
  ON atithi_product_v1.finance_shift_closes (tenant_id, id);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'atithi_product_v1'
       AND t.relname = 'finance_shift_closes'
       AND c.conname = 'uq_finance_shift_closes_tenant_id'
  ) THEN
    ALTER TABLE atithi_product_v1.finance_shift_closes
      ADD CONSTRAINT uq_finance_shift_closes_tenant_id
      UNIQUE USING INDEX uq_finance_shift_closes_tenant_id;
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'atithi_product_v1'
       AND t.relname = 'finance_shift_closes'
       AND c.conname = 'fk_finance_shift_closes_tenant'
  ) THEN
    ALTER TABLE atithi_product_v1.finance_shift_closes
      ADD CONSTRAINT fk_finance_shift_closes_tenant
      FOREIGN KEY (tenant_id)
      REFERENCES atithi_v14.tenants (id)
      NOT VALID;
  END IF;

  IF EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'atithi_product_v1'
       AND t.relname = 'finance_shift_closes'
       AND c.conname = 'fk_finance_shift_closes_tenant'
       AND NOT c.convalidated
  ) THEN
    ALTER TABLE atithi_product_v1.finance_shift_closes
      VALIDATE CONSTRAINT fk_finance_shift_closes_tenant;
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'atithi_product_v1'
       AND t.relname = 'worker_payout_trackers'
       AND c.conname = 'fk_worker_payout_trackers_shift_close'
  ) THEN
    ALTER TABLE atithi_product_v1.worker_payout_trackers
      ADD CONSTRAINT fk_worker_payout_trackers_shift_close
      FOREIGN KEY (tenant_id, shift_close_id)
      REFERENCES atithi_product_v1.finance_shift_closes (tenant_id, id)
      NOT VALID;
  END IF;

  IF EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'atithi_product_v1'
       AND t.relname = 'worker_payout_trackers'
       AND c.conname = 'fk_worker_payout_trackers_shift_close'
       AND NOT c.convalidated
  ) THEN
    ALTER TABLE atithi_product_v1.worker_payout_trackers
      VALIDATE CONSTRAINT fk_worker_payout_trackers_shift_close;
  END IF;
END $$;

-- Optional read-only compatibility view for callers expecting `shift_closes`
CREATE OR REPLACE VIEW atithi_product_v1.shift_closes
WITH (security_barrier = true, security_invoker = true) AS
SELECT
  id,
  tenant_id,
  booking_id,
  closed_by_user_id,
  actor_role,
  approved_headcount,
  status,
  notes,
  verified_completed_count,
  attendance_as_of,
  attendance_evidence_fingerprint,
  created_at
FROM atithi_product_v1.finance_shift_closes;

REVOKE ALL ON atithi_product_v1.shift_closes FROM PUBLIC;

-- ============================================================================
-- [B] Compatibility View for existing `agency_compliance_doc_reviews` (NO duplicate table)
-- ============================================================================
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'atithi_product_v1'
       AND t.relname = 'agency_compliance_doc_reviews'
       AND c.conname = 'fk_agency_compliance_doc_reviews_tenant'
  ) THEN
    ALTER TABLE atithi_product_v1.agency_compliance_doc_reviews
      ADD CONSTRAINT fk_agency_compliance_doc_reviews_tenant
      FOREIGN KEY (tenant_id)
      REFERENCES atithi_v14.tenants (id)
      NOT VALID;
  END IF;

  IF EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'atithi_product_v1'
       AND t.relname = 'agency_compliance_doc_reviews'
       AND c.conname = 'fk_agency_compliance_doc_reviews_tenant'
       AND NOT c.convalidated
  ) THEN
    ALTER TABLE atithi_product_v1.agency_compliance_doc_reviews
      VALIDATE CONSTRAINT fk_agency_compliance_doc_reviews_tenant;
  END IF;
END $$;

CREATE OR REPLACE VIEW atithi_product_v1.compliance_reviews
WITH (security_barrier = true, security_invoker = true) AS
SELECT
  tenant_id,
  id,
  doc_id,
  decision,
  reviewer_user_id,
  review_note,
  created_at
FROM atithi_product_v1.agency_compliance_doc_reviews;

REVOKE ALL ON atithi_product_v1.compliance_reviews FROM PUBLIC;

-- ============================================================================
-- [C] New Table: `atithi_product_v1.worker_availability` (V4-08F.3)
-- ============================================================================
CREATE TABLE IF NOT EXISTS atithi_product_v1.worker_availability (
  tenant_id            UUID NOT NULL,
  id                   UUID NOT NULL DEFAULT gen_random_uuid(),
  worker_id            UUID NOT NULL,
  declared_by_user_id  UUID NOT NULL,
  schedule_worker_key  TEXT NOT NULL CHECK (
    schedule_worker_key::text COLLATE "C" ~ '^(?:USER:[0-9a-f-]{36}|PHONE:[0-9a-f]{64})$'
  ),
  availability_kind    TEXT NOT NULL CHECK (availability_kind IN ('AVAILABLE', 'UNAVAILABLE', 'LEAVE_HOLD')),
  status               TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'CANCELLED', 'SUPERSEDED')),
  window_start         TIMESTAMPTZ NOT NULL,
  window_end           TIMESTAMPTZ NOT NULL CHECK (window_end > window_start),
  zone_code            TEXT NULL CHECK (zone_code IS NULL OR zone_code::text COLLATE "C" ~ '^[A-Z0-9_-]{2,24}$'),
  reason_code          TEXT NULL CHECK (reason_code IS NULL OR reason_code::text COLLATE "C" ~ '^[A-Z0-9_]{2,48}$'),
  row_version          INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT fk_worker_availability_worker
    FOREIGN KEY (tenant_id, worker_id)
    REFERENCES atithi_product_v1.workers (tenant_id, id),
  CONSTRAINT fk_worker_availability_declared_by
    FOREIGN KEY (tenant_id, declared_by_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT excl_worker_availability_active_overlap
    EXCLUDE USING gist (
      tenant_id WITH =,
      schedule_worker_key WITH =,
      tstzrange(window_start, window_end, '[)') WITH &&
    ) WHERE (status = 'ACTIVE')
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'atithi_product_v1'
       AND t.relname = 'worker_availability'
       AND c.conname = 'fk_worker_availability_tenant'
  ) THEN
    ALTER TABLE atithi_product_v1.worker_availability
      ADD CONSTRAINT fk_worker_availability_tenant
      FOREIGN KEY (tenant_id)
      REFERENCES atithi_v14.tenants (id)
      NOT VALID;
  END IF;

  IF EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'atithi_product_v1'
       AND t.relname = 'worker_availability'
       AND c.conname = 'fk_worker_availability_tenant'
       AND NOT c.convalidated
  ) THEN
    ALTER TABLE atithi_product_v1.worker_availability
      VALIDATE CONSTRAINT fk_worker_availability_tenant;
  END IF;
END $$;

-- Authoritative trigger deriving `schedule_worker_key` from `workers` (matching migration 029_)
CREATE OR REPLACE FUNCTION atithi_product_v1.sync_worker_availability_fields()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = atithi_product_v1, pg_temp
AS $$
DECLARE
  v_user_id    UUID;
  v_phone_hash TEXT;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
       OR NEW.id IS DISTINCT FROM OLD.id
       OR NEW.worker_id IS DISTINCT FROM OLD.worker_id THEN
      RAISE EXCEPTION 'worker_availability immutable identity columns cannot change'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  SELECT w.user_id, w.phone_hash
    INTO v_user_id, v_phone_hash
    FROM atithi_product_v1.workers w
   WHERE w.tenant_id = NEW.tenant_id
     AND w.id = NEW.worker_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Referenced worker % does not exist in tenant %', NEW.worker_id, NEW.tenant_id
      USING ERRCODE = '23503';
  END IF;

  NEW.schedule_worker_key := CASE
    WHEN v_user_id IS NOT NULL THEN 'USER:' || v_user_id::text
    ELSE 'PHONE:' || v_phone_hash
  END;
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_worker_availability_sync ON atithi_product_v1.worker_availability;
CREATE TRIGGER trg_worker_availability_sync
  BEFORE INSERT OR UPDATE ON atithi_product_v1.worker_availability
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.sync_worker_availability_fields();

CREATE INDEX IF NOT EXISTS idx_worker_availability_tenant_worker_window
  ON atithi_product_v1.worker_availability (tenant_id, worker_id, window_start ASC, id ASC)
  WHERE status = 'ACTIVE';

CREATE INDEX IF NOT EXISTS idx_worker_availability_tenant_kind_window
  ON atithi_product_v1.worker_availability (tenant_id, availability_kind, window_start ASC, id ASC)
  WHERE status = 'ACTIVE';

ALTER TABLE atithi_product_v1.worker_availability ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.worker_availability FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.worker_availability;
CREATE POLICY tenant_isolation ON atithi_product_v1.worker_availability
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

REVOKE ALL ON TABLE atithi_product_v1.worker_availability FROM PUBLIC;

-- ============================================================================
-- [D] New Append-Only Table: `atithi_product_v1.ledger_entries` (V4-08G.1)
--     Product V1 commercial sub-ledger (keeps `atithi_v14.journal_entries` intact)
-- ============================================================================
CREATE TABLE IF NOT EXISTS atithi_product_v1.ledger_entries (
  tenant_id            UUID NOT NULL,
  id                   UUID NOT NULL DEFAULT gen_random_uuid(),
  booking_id           UUID NULL,
  shift_close_id       UUID NULL,
  gst_invoice_id       UUID NULL,
  actor_user_id        UUID NOT NULL,
  checker_user_id      UUID NULL,
  entry_type           TEXT NOT NULL CHECK (
    entry_type IN (
      'SHIFT_CHARGE',
      'AGENCY_COMMISSION',
      'TDS_194C_WITHHOLDING',
      'GST_OUTPUT_LIABILITY',
      'CREDIT_NOTE_ADJUSTMENT',
      'DEBIT_NOTE_ADJUSTMENT',
      'WORKER_DBT_EARNING',
      'SERVICE_FAILURE_RECOVERY'
    )
  ),
  direction            TEXT NOT NULL CHECK (direction IN ('DEBIT', 'CREDIT')),
  amount_paise         BIGINT NOT NULL CHECK (amount_paise > 0),
  worker_fee_paise     BIGINT NOT NULL DEFAULT 0 CHECK (worker_fee_paise = 0),
  currency_code        TEXT NOT NULL DEFAULT 'INR' CHECK (currency_code = 'INR'),
  idempotency_key      TEXT NOT NULL CHECK (char_length(btrim(idempotency_key)) BETWEEN 1 AND 128),
  payload_sha256       TEXT NOT NULL CHECK (payload_sha256::text COLLATE "C" ~ '^[0-9a-f]{64}$'),
  reverses_entry_id    UUID NULL,
  recorded_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT uq_product_ledger_entries_tenant_idem
    UNIQUE (tenant_id, idempotency_key),
  CONSTRAINT chk_product_ledger_entries_no_self_approval
    CHECK (checker_user_id IS NULL OR checker_user_id <> actor_user_id),
  CONSTRAINT fk_product_ledger_entries_booking
    FOREIGN KEY (tenant_id, booking_id)
    REFERENCES atithi_product_v1.bookings (tenant_id, id),
  CONSTRAINT fk_product_ledger_entries_shift_close
    FOREIGN KEY (tenant_id, shift_close_id)
    REFERENCES atithi_product_v1.finance_shift_closes (tenant_id, id),
  CONSTRAINT fk_product_ledger_entries_gst_invoice
    FOREIGN KEY (tenant_id, gst_invoice_id)
    REFERENCES atithi_product_v1.gst_invoices (tenant_id, id),
  CONSTRAINT fk_product_ledger_entries_actor
    FOREIGN KEY (tenant_id, actor_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_product_ledger_entries_checker
    FOREIGN KEY (tenant_id, checker_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_product_ledger_entries_reverses
    FOREIGN KEY (tenant_id, reverses_entry_id)
    REFERENCES atithi_product_v1.ledger_entries (tenant_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_product_ledger_entries_single_reversal
  ON atithi_product_v1.ledger_entries (tenant_id, reverses_entry_id)
  WHERE reverses_entry_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_product_ledger_entries_tenant_recorded_id
  ON atithi_product_v1.ledger_entries (tenant_id, recorded_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_product_ledger_entries_tenant_booking
  ON atithi_product_v1.ledger_entries (tenant_id, booking_id, recorded_at DESC, id DESC)
  WHERE booking_id IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'atithi_product_v1'
       AND t.relname = 'ledger_entries'
       AND c.conname = 'fk_product_ledger_entries_tenant'
  ) THEN
    ALTER TABLE atithi_product_v1.ledger_entries
      ADD CONSTRAINT fk_product_ledger_entries_tenant
      FOREIGN KEY (tenant_id)
      REFERENCES atithi_v14.tenants (id)
      NOT VALID;
  END IF;

  IF EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'atithi_product_v1'
       AND t.relname = 'ledger_entries'
       AND c.conname = 'fk_product_ledger_entries_tenant'
       AND NOT c.convalidated
  ) THEN
    ALTER TABLE atithi_product_v1.ledger_entries
      VALIDATE CONSTRAINT fk_product_ledger_entries_tenant;
  END IF;
END $$;

-- Strictly append-only triggers (UPDATE, DELETE, TRUNCATE denied)
DROP TRIGGER IF EXISTS trg_product_ledger_entries_immutable
  ON atithi_product_v1.ledger_entries;
CREATE TRIGGER trg_product_ledger_entries_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.ledger_entries
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_product_ledger_entries_no_truncate
  ON atithi_product_v1.ledger_entries;
CREATE TRIGGER trg_product_ledger_entries_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.ledger_entries
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

ALTER TABLE atithi_product_v1.ledger_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE atithi_product_v1.ledger_entries FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.ledger_entries;
CREATE POLICY tenant_isolation ON atithi_product_v1.ledger_entries
  USING (tenant_id = atithi_product_v1.require_tenant_id())
  WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id());

REVOKE ALL ON TABLE atithi_product_v1.ledger_entries FROM PUBLIC;

-- ============================================================================
-- [E] Least-Privilege `app_runtime` Grants
-- ============================================================================
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT USAGE ON SCHEMA atithi_product_v1 TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.require_tenant_id() TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.sync_worker_availability_fields() TO app_runtime;

    -- Read-only compatibility views (RLS enforced via security_invoker = true)
    GRANT SELECT ON atithi_product_v1.shift_closes TO app_runtime;
    GRANT SELECT ON atithi_product_v1.compliance_reviews TO app_runtime;

    -- worker_availability: SELECT, INSERT, UPDATE only (NO DELETE/TRUNCATE)
    GRANT SELECT, INSERT, UPDATE ON atithi_product_v1.worker_availability TO app_runtime;
    REVOKE DELETE, TRUNCATE ON atithi_product_v1.worker_availability FROM app_runtime;

    -- ledger_entries: SELECT, INSERT ONLY (strictly append-only)
    GRANT SELECT, INSERT ON atithi_product_v1.ledger_entries TO app_runtime;
    REVOKE UPDATE, DELETE, TRUNCATE ON atithi_product_v1.ledger_entries FROM app_runtime;
  END IF;
END $$;

COMMIT;
```

---

## 3. Rollback DDL (Reverse Dependency Order, Pre-Existing Tables Preserved)

```sql
-- Rollback for Section 2 DDL (safe to run via migration rollback; leaves all pre-existing 001..033k tables intact)
BEGIN;

-- 1. Drop new append-only commercial sub-ledger
DROP TRIGGER IF EXISTS trg_product_ledger_entries_no_truncate ON atithi_product_v1.ledger_entries;
DROP TRIGGER IF EXISTS trg_product_ledger_entries_immutable ON atithi_product_v1.ledger_entries;
DROP TABLE IF EXISTS atithi_product_v1.ledger_entries;

-- 2. Drop new worker availability table & trigger function
DROP TRIGGER IF EXISTS trg_worker_availability_sync ON atithi_product_v1.worker_availability;
DROP TABLE IF EXISTS atithi_product_v1.worker_availability;
DROP FUNCTION IF EXISTS atithi_product_v1.sync_worker_availability_fields();

-- 3. Drop compatibility views
DROP VIEW IF EXISTS atithi_product_v1.compliance_reviews;
DROP VIEW IF EXISTS atithi_product_v1.shift_closes;

-- 4. Drop additive FKs / unique constraints added to pre-existing tables (DO NOT drop pre-existing tables or 009_ constraints)
ALTER TABLE atithi_product_v1.agency_compliance_doc_reviews
  DROP CONSTRAINT IF EXISTS fk_agency_compliance_doc_reviews_tenant;

ALTER TABLE atithi_product_v1.worker_payout_trackers
  DROP CONSTRAINT IF EXISTS fk_worker_payout_trackers_shift_close;

ALTER TABLE atithi_product_v1.finance_shift_closes
  DROP CONSTRAINT IF EXISTS fk_finance_shift_closes_tenant;

ALTER TABLE atithi_product_v1.finance_shift_closes
  DROP CONSTRAINT IF EXISTS uq_finance_shift_closes_tenant_id;

COMMIT;
```

---

## 4. Blueprint Alignment Actions Required (Non-SQL)

1. Update `engineering/blueprints/pendingBlueprints.ts:353,399,491` from `atithi_product_v1.shift_closes` -> `atithi_product_v1.finance_shift_closes` (or rely on view `atithi_product_v1.shift_closes` read-only).
2. Update `engineering/blueprints/pendingBlueprints.ts:536` from `atithi_v14.dpdp_consents` -> `atithi_product_v1.dpdp_consents` (`005_v14_51_pilot_ops.sql:33`) and `atithi_product_v1.compliance_reviews` -> `atithi_product_v1.agency_compliance_doc_reviews` (`025_v4_08s4_compliance_reviews.sql:47`).
3. Update `engineering/blueprints/pendingBlueprints.ts:399` from `atithi_v14.ledger_entries` -> `atithi_v14.journal_entries` (for V14 core accounting) or `atithi_product_v1.ledger_entries` (for Product V1 commercial sub-ledger).
