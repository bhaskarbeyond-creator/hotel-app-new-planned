> **⚠️ STALE BASELINE CAVEAT (origin/main `5e29188`):** Generated read-only from Google AI Studio `/apps/`, which reads stale `origin/main` (`5e29188`), NOT active integration branch `audit/v4-isolated-slices`. Verify exact paths, routes, and DB tables against `audit/v4-isolated-slices` before editing code. External sign-offs and CA sign-off remain `PENDING_PROVISION`.

# AtithiOps V4 — Missing 7 Tables PostgreSQL 16 Reference DDL & 0-CASCADE Rollback Blueprint

> **IMPORTANT BRANCH CAVEAT:** This read-only audit inspects **`origin/main` (`5e29188`)**, **NOT** `audit/v4-isolated-slices` (`1f3e5a9`). This is a **reference blueprint only** — **ZERO** repository files (`db/`, `server/`, `src/`, config) were modified and **ZERO** database migrations or runtime tests were executed.

---

## 1. Ground-Truth Gap Audit on `origin/main` (`5e29188`)

Inspection of all 33 existing migrations (`db/migrations/001_atithi_v14.sql` .. `033_v4_08s5_s6_security_provider_pipeline.sql`), `db/rollback.sql`, and `server/*.ts` confirms that **none** of the 7 requested `(schema, table)` pairs exist under those exact schema-qualified names on `origin/main` (`5e29188`). Several have sibling tables in the other schema or under a feature-scoped name:

| # | Requested Table | Present on `origin/main` (`5e29188`)? | Closest Existing Table / Reference (`file:line`) | Key Design Alignments in This Draft |
|---|---|---|---|---|
| 1 | `atithi_product_v1.tenants` | **NO** | `atithi_v14.tenants` (`db/migrations/001_atithi_v14.sql:40-45`), `atithi_product_v1.tenant_lifecycle_records` (`db/migrations/021_v14_72_wave_u_admin_controls.sql:19-44`) | Adds `tenant_id UUID NOT NULL` with `CHECK (tenant_id = id)` and `PRIMARY KEY (tenant_id, id)` so `app_tenant_isolation` uses `tenant_id = atithi_product_v1.require_tenant_id()` uniformly. |
| 2 | `atithi_product_v1.compliance_reviews` | **NO** | `atithi_product_v1.agency_compliance_doc_reviews` (`db/migrations/025_v4_08s4_compliance_reviews.sql:47-97`) | Polymorphic review ledger (`AGENCY_DOC`, `SPECIALIST_LICENCE`, `ONBOARDING_PROFILE`, `WORKER_KYC`), `Maker != Checker`, strictly append-only. |
| 3 | `atithi_product_v1.shift_closes` | **NO** | `atithi_product_v1.finance_shift_closes` (`db/migrations/006_v14_52_wave_b.sql:14-64`, `027_v4_08e2_attendance_coverage.sql:86-152`) | Append-only shift close with `BigInt` paise columns (`gross_payout_paise`, `platform_fee_paise`, `gst_paise`), `worker_fee_paise = 0`, `Maker != Checker`. |
| 4 | `atithi_product_v1.shift_messages` | **NO** | `atithi_v14.shift_messages` (`db/migrations/001_atithi_v14.sql:761-793`, `002_v14_25_upgrade.sql:29-30`, `server/pgRepositories.ts:604-666`) | Product-schema DLP-redacted shift chat (`body_sanitized`, `leak_blocked`, `leak_codes`), scoped to `atithi_product_v1.bookings` & `users`. |
| 5 | `atithi_product_v1.worker_availability` | **NO** | `atithi_product_v1.agency_standby_pool` (`005_v14_51_pilot_ops.sql:108`), `atithi_product_v1.worker_shift_assignments` (`007_v14_53_wave_c.sql:67-93`) | PG16 `btree_gist` `EXCLUDE USING gist` overlap guard on `tstzrange(available_from, available_until, '[)')` per `(tenant_id, worker_id)`. |
| 6 | `atithi_v14.dpdp_consents` | **NO** | `atithi_product_v1.dpdp_consents` (`db/migrations/005_v14_51_pilot_ops.sql:33-57`) | Engine-schema append-only consent/withdrawal/export ledger supporting `en`/`te`/`hi`/`ta`/`kn`, FK to `atithi_v14.tenants` & `actors`. |
| 7 | `atithi_v14.ledger_entries` | **NO** | `atithi_v14.journal_entries` + `journal_lines` (`001_atithi_v14.sql:392-531`), `atithi_product_v1.service_credit_ledger` (`009_v14_55_wave_e.sql:97-130`) | Append-only integer-paise financial ledger (`BIGINT`, `1..9007199254740991`), permanent `worker_fee_paise = 0`, sealed `created_xid`. |

> **Policy Naming Note:** Existing `origin/main` (`5e29188`) migrations name RLS policies `tenant_isolation` (and `tenant_self_isolation` on `atithi_v14.tenants`). Per specification, every table in this blueprint enforces policy **`app_tenant_isolation`** alongside `ENABLE + FORCE ROW LEVEL SECURITY`.

---

## 2. Invariants Enforced Across All 7 Tables

1. **Double-Apply Idempotency**: Uses `CREATE SCHEMA IF NOT EXISTS`, `CREATE EXTENSION IF NOT EXISTS btree_gist`, `CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`, `DROP TRIGGER IF EXISTS ...; CREATE TRIGGER ...`, and `DROP POLICY IF EXISTS app_tenant_isolation ...; CREATE POLICY app_tenant_isolation ...` inside explicit `BEGIN; ... COMMIT;` transactions.
2. **Fail-Closed Pooled Multi-Tenancy**: Every table defines `tenant_id UUID NOT NULL` with composite `(tenant_id, id)` primary keys / foreign keys, `ENABLE ROW LEVEL SECURITY`, `FORCE ROW LEVEL SECURITY`, and `app_tenant_isolation` bound to `require_tenant_id()` (SQLSTATE `42501` when `app.tenant_id` is unset).
3. **BigInt Integer Paise & ₹0 Worker Fee**: All monetary columns use `BIGINT` bounded by `<= 9007199254740991` (`Number.MAX_SAFE_INTEGER`), zero floating-point/numeric money types, zero worker wallet columns, and `CHECK (worker_fee_paise = 0)` on financial/close records.
4. **Zero Raw PII / Zero Secrets**: Stores sanitized/masked/hashed identifiers only (`payload_sha256`, `evidence_sha256`, `evidence_fingerprint`, `body_sanitized`, `zone_code`).
5. **Least-Privilege `app_runtime` Grants**: Role-existence guarded (`DO $$ ... IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime')`); `REVOKE DELETE, TRUNCATE` on all 7 tables and `REVOKE UPDATE` on all 5 append-only tables (`compliance_reviews`, `shift_closes`, `shift_messages`, `dpdp_consents`, `ledger_entries`).
6. **Zero-`CASCADE` Rollback**: Dependency-ordered `DROP TRIGGER IF EXISTS`, `DROP POLICY IF EXISTS`, `DROP TABLE IF EXISTS`, and `DROP FUNCTION IF EXISTS` with strictly zero destructive cascading drops.

---

## 3. Forward DDL — `atithi_product_v1` (5 Missing Tables)

> **Prerequisite on `origin/main` (`5e29188`):** Assumes migrations `004_v14_29_product_v1.sql` (`users`, `bookings`, `workers`, `require_tenant_id()`, `deny_row_mutation()`) are already applied. `require_tenant_id()` and `deny_row_mutation()` are also ensured idempotently below.

```sql
-- =============================================================================
-- REFERENCE BLUEPRINT ONLY — DO NOT COMMIT WITHOUT MIGRATION NUMBERING REVIEW
-- PG16 Idempotent DDL for 5 Missing Tables in `atithi_product_v1`
-- =============================================================================
BEGIN;

CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE SCHEMA IF NOT EXISTS atithi_product_v1;

CREATE OR REPLACE FUNCTION atithi_product_v1.require_tenant_id() RETURNS UUID
LANGUAGE plpgsql STABLE
SET search_path = atithi_product_v1, pg_temp AS $$
DECLARE
  v_raw TEXT;
BEGIN
  v_raw := NULLIF(btrim(current_setting('app.tenant_id', true)), '');
  IF v_raw IS NULL THEN
    RAISE EXCEPTION 'Missing app.tenant_id session setting for tenant isolation'
      USING ERRCODE = '42501';
  END IF;
  RETURN v_raw::uuid;
END; $$;

CREATE OR REPLACE FUNCTION atithi_product_v1.deny_row_mutation() RETURNS trigger
LANGUAGE plpgsql
SET search_path = atithi_product_v1, pg_temp AS $$
BEGIN
  RAISE EXCEPTION '% is append-only (do not mutate, delete, or truncate records).', TG_TABLE_NAME;
END; $$;

CREATE OR REPLACE FUNCTION atithi_product_v1.deny_row_delete_or_truncate() RETURNS trigger
LANGUAGE plpgsql
SET search_path = atithi_product_v1, pg_temp AS $$
BEGIN
  RAISE EXCEPTION '% cannot be deleted or truncated — mark status inactive/archived instead.', TG_TABLE_NAME;
END; $$;

-- -----------------------------------------------------------------------------
-- 1. atithi_product_v1.tenants
--    Self-isolated tenant root (CHECK tenant_id = id enables standard app_tenant_isolation)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS atithi_product_v1.tenants (
  tenant_id     UUID NOT NULL,
  id            UUID NOT NULL DEFAULT gen_random_uuid(),
  slug          TEXT NOT NULL CHECK (
                  slug::text COLLATE "C" ~ '^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$'
                ),
  display_name  TEXT NOT NULL CHECK (char_length(btrim(display_name)) BETWEEN 2 AND 120),
  status        TEXT NOT NULL DEFAULT 'PROVISIONED' CHECK (
                  status IN ('PROVISIONED', 'ACTIVE', 'SUSPENDED', 'ARCHIVED')
                ),
  plan_code     TEXT NOT NULL DEFAULT 'PAY_PER_EVENT' CHECK (
                  plan_code IN ('PAY_PER_EVENT', 'STARTER_15', 'STARTER_4999', 'GROWTH_6999', 'ANNUAL_59990', 'CHAIN_9999')
                ),
  row_version   INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT uq_product_tenants_slug UNIQUE (slug),
  CONSTRAINT chk_product_tenants_self_tenant CHECK (tenant_id = id)
);

CREATE INDEX IF NOT EXISTS idx_product_tenants_status_created
  ON atithi_product_v1.tenants (tenant_id, status, created_at DESC, id DESC);

DROP TRIGGER IF EXISTS trg_product_tenants_no_delete ON atithi_product_v1.tenants;
CREATE TRIGGER trg_product_tenants_no_delete
  BEFORE DELETE ON atithi_product_v1.tenants
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_delete_or_truncate();

DROP TRIGGER IF EXISTS trg_product_tenants_no_truncate ON atithi_product_v1.tenants;
CREATE TRIGGER trg_product_tenants_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.tenants
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_delete_or_truncate();

-- -----------------------------------------------------------------------------
-- 2. atithi_product_v1.compliance_reviews
--    Append-only Maker != Checker compliance decision audit log
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS atithi_product_v1.compliance_reviews (
  tenant_id          UUID NOT NULL,
  id                 UUID NOT NULL DEFAULT gen_random_uuid(),
  subject_kind       TEXT NOT NULL CHECK (
                       subject_kind IN ('AGENCY_DOC', 'SPECIALIST_LICENCE', 'ONBOARDING_PROFILE', 'WORKER_KYC')
                     ),
  subject_id         UUID NOT NULL,
  submitter_user_id  UUID NOT NULL,
  reviewer_user_id   UUID NOT NULL,
  decision           TEXT NOT NULL CHECK (decision IN ('VERIFIED', 'REJECTED', 'NEEDS_REVISION')),
  review_note        TEXT NULL CHECK (review_note IS NULL OR char_length(btrim(review_note)) <= 500),
  evidence_sha256    TEXT NULL CHECK (evidence_sha256 IS NULL OR evidence_sha256::text COLLATE "C" ~ '^[0-9a-f]{64}$'),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT chk_compliance_reviews_maker_checker
    CHECK (reviewer_user_id <> submitter_user_id),
  CONSTRAINT fk_compliance_reviews_submitter
    FOREIGN KEY (tenant_id, submitter_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_compliance_reviews_reviewer
    FOREIGN KEY (tenant_id, reviewer_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_compliance_reviews_tenant_subject_created
  ON atithi_product_v1.compliance_reviews (tenant_id, subject_kind, subject_id, created_at DESC, id DESC);

DROP TRIGGER IF EXISTS trg_compliance_reviews_immutable ON atithi_product_v1.compliance_reviews;
CREATE TRIGGER trg_compliance_reviews_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.compliance_reviews
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_compliance_reviews_no_truncate ON atithi_product_v1.compliance_reviews;
CREATE TRIGGER trg_compliance_reviews_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.compliance_reviews
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

-- -----------------------------------------------------------------------------
-- 3. atithi_product_v1.shift_closes
--    Append-only shift settlement close with BigInt paise & ₹0 worker fee invariant
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS atithi_product_v1.shift_closes (
  tenant_id             UUID NOT NULL,
  id                    UUID NOT NULL DEFAULT gen_random_uuid(),
  booking_id            UUID NOT NULL,
  closed_by_user_id     UUID NOT NULL,
  approved_by_user_id   UUID NULL,
  actor_role            TEXT NOT NULL CHECK (actor_role IN ('BUYER', 'AGENCY', 'ADMIN')),
  verified_headcount    INTEGER NOT NULL CHECK (verified_headcount BETWEEN 0 AND 10000),
  approved_headcount    INTEGER NOT NULL CHECK (approved_headcount BETWEEN 0 AND verified_headcount),
  gross_payout_paise    BIGINT NOT NULL CHECK (gross_payout_paise >= 0 AND gross_payout_paise <= 9007199254740991),
  worker_fee_paise      BIGINT NOT NULL DEFAULT 0 CHECK (worker_fee_paise = 0),
  platform_fee_paise    BIGINT NOT NULL DEFAULT 0 CHECK (platform_fee_paise >= 0 AND platform_fee_paise <= 9007199254740991),
  gst_paise             BIGINT NOT NULL DEFAULT 0 CHECK (gst_paise >= 0 AND gst_paise <= 9007199254740991),
  status                TEXT NOT NULL CHECK (status IN ('SUBMITTED', 'FINANCE_APPROVED', 'DISPUTED')),
  evidence_fingerprint  TEXT NULL CHECK (evidence_fingerprint IS NULL OR evidence_fingerprint::text COLLATE "C" ~ '^[0-9a-f]{64}$'),
  notes                 TEXT NULL CHECK (notes IS NULL OR char_length(btrim(notes)) <= 300),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT chk_shift_closes_maker_checker
    CHECK (approved_by_user_id IS NULL OR approved_by_user_id <> closed_by_user_id),
  CONSTRAINT chk_shift_closes_approved_actor
    CHECK (status <> 'FINANCE_APPROVED' OR approved_by_user_id IS NOT NULL),
  CONSTRAINT fk_shift_closes_booking
    FOREIGN KEY (tenant_id, booking_id)
    REFERENCES atithi_product_v1.bookings (tenant_id, id),
  CONSTRAINT fk_shift_closes_closed_by
    FOREIGN KEY (tenant_id, closed_by_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_shift_closes_approved_by
    FOREIGN KEY (tenant_id, approved_by_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_shift_closes_tenant_booking_created
  ON atithi_product_v1.shift_closes (tenant_id, booking_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_shift_closes_tenant_status_created
  ON atithi_product_v1.shift_closes (tenant_id, status, created_at DESC, id DESC);

DROP TRIGGER IF EXISTS trg_shift_closes_immutable ON atithi_product_v1.shift_closes;
CREATE TRIGGER trg_shift_closes_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.shift_closes
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_shift_closes_no_truncate ON atithi_product_v1.shift_closes;
CREATE TRIGGER trg_shift_closes_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.shift_closes
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

-- -----------------------------------------------------------------------------
-- 4. atithi_product_v1.shift_messages
--    Append-only DLP-sanitized relay messages in product schema (zero raw contact PII)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS atithi_product_v1.shift_messages (
  tenant_id       UUID NOT NULL,
  id              UUID NOT NULL DEFAULT gen_random_uuid(),
  booking_id      UUID NOT NULL,
  sender_user_id  UUID NOT NULL,
  sender_role     TEXT NOT NULL CHECK (sender_role IN ('BUYER', 'AGENCY', 'WORKER', 'ADMIN')),
  body_sanitized  TEXT NOT NULL CHECK (
                    char_length(body_sanitized) BETWEEN 1 AND 2000
                    AND char_length(btrim(body_sanitized)) > 0
                  ),
  leak_blocked    BOOLEAN NOT NULL DEFAULT false,
  leak_codes      TEXT[] NOT NULL DEFAULT '{}',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT chk_product_shift_messages_leak_consistency
    CHECK (leak_blocked = (cardinality(leak_codes) > 0)),
  CONSTRAINT chk_product_shift_messages_leak_codes
    CHECK (leak_codes <@ ARRAY['PHONE_NUMBER_LEAK', 'UPI_HANDLE_LEAK', 'EMAIL_LEAK', 'OFF_APP_LINK_LEAK']::text[]),
  CONSTRAINT fk_product_shift_messages_booking
    FOREIGN KEY (tenant_id, booking_id)
    REFERENCES atithi_product_v1.bookings (tenant_id, id),
  CONSTRAINT fk_product_shift_messages_sender
    FOREIGN KEY (tenant_id, sender_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_product_shift_messages_tenant_booking_created
  ON atithi_product_v1.shift_messages (tenant_id, booking_id, created_at ASC, id ASC);

DROP TRIGGER IF EXISTS trg_product_shift_messages_immutable ON atithi_product_v1.shift_messages;
CREATE TRIGGER trg_product_shift_messages_immutable
  BEFORE UPDATE OR DELETE ON atithi_product_v1.shift_messages
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

DROP TRIGGER IF EXISTS trg_product_shift_messages_no_truncate ON atithi_product_v1.shift_messages;
CREATE TRIGGER trg_product_shift_messages_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.shift_messages
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_mutation();

-- -----------------------------------------------------------------------------
-- 5. atithi_product_v1.worker_availability
--    Non-overlapping worker availability windows enforced via PG16 btree_gist
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS atithi_product_v1.worker_availability (
  tenant_id            UUID NOT NULL,
  id                   UUID NOT NULL DEFAULT gen_random_uuid(),
  worker_id            UUID NOT NULL,
  available_from       TIMESTAMPTZ NOT NULL CHECK (isfinite(available_from)),
  available_until      TIMESTAMPTZ NOT NULL CHECK (isfinite(available_until) AND available_until > available_from),
  availability_status  TEXT NOT NULL DEFAULT 'AVAILABLE' CHECK (
                         availability_status IN ('AVAILABLE', 'RESERVED', 'UNAVAILABLE')
                       ),
  zone_code            TEXT NULL CHECK (zone_code IS NULL OR zone_code::text COLLATE "C" ~ '^[A-Z0-9_-]{2,24}$'),
  row_version          INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT fk_worker_availability_worker
    FOREIGN KEY (tenant_id, worker_id)
    REFERENCES atithi_product_v1.workers (tenant_id, id),
  CONSTRAINT excl_worker_availability_overlap
    EXCLUDE USING gist (
      tenant_id WITH =,
      worker_id WITH =,
      tstzrange(available_from, available_until, '[)') WITH &&
    ) WHERE (availability_status IN ('AVAILABLE', 'RESERVED'))
);

CREATE INDEX IF NOT EXISTS idx_worker_availability_tenant_window
  ON atithi_product_v1.worker_availability (tenant_id, availability_status, available_from ASC, available_until ASC);

DROP TRIGGER IF EXISTS trg_worker_availability_no_delete ON atithi_product_v1.worker_availability;
CREATE TRIGGER trg_worker_availability_no_delete
  BEFORE DELETE ON atithi_product_v1.worker_availability
  FOR EACH ROW EXECUTE FUNCTION atithi_product_v1.deny_row_delete_or_truncate();

DROP TRIGGER IF EXISTS trg_worker_availability_no_truncate ON atithi_product_v1.worker_availability;
CREATE TRIGGER trg_worker_availability_no_truncate
  BEFORE TRUNCATE ON atithi_product_v1.worker_availability
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_product_v1.deny_row_delete_or_truncate();

-- -----------------------------------------------------------------------------
-- ENABLE + FORCE ROW LEVEL SECURITY & `app_tenant_isolation` Policy (All 5 Tables)
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  v_table TEXT;
  v_tables TEXT[] := ARRAY[
    'tenants',
    'compliance_reviews',
    'shift_closes',
    'shift_messages',
    'worker_availability'
  ];
BEGIN
  FOREACH v_table IN ARRAY v_tables LOOP
    EXECUTE format('ALTER TABLE atithi_product_v1.%I ENABLE ROW LEVEL SECURITY', v_table);
    EXECUTE format('ALTER TABLE atithi_product_v1.%I FORCE ROW LEVEL SECURITY', v_table);
    EXECUTE format('DROP POLICY IF EXISTS app_tenant_isolation ON atithi_product_v1.%I', v_table);
    EXECUTE format(
      'CREATE POLICY app_tenant_isolation ON atithi_product_v1.%I USING (tenant_id = atithi_product_v1.require_tenant_id()) WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id())',
      v_table
    );
    EXECUTE format('REVOKE ALL ON TABLE atithi_product_v1.%I FROM PUBLIC', v_table);
  END LOOP;
END $$;

-- Least-privilege grants for `app_runtime` (guarded if role exists)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT USAGE ON SCHEMA atithi_product_v1 TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_product_v1.require_tenant_id() TO app_runtime;

    -- Append-only tables: SELECT, INSERT ONLY
    GRANT SELECT, INSERT ON
      atithi_product_v1.compliance_reviews,
      atithi_product_v1.shift_closes,
      atithi_product_v1.shift_messages
      TO app_runtime;
    REVOKE UPDATE, DELETE, TRUNCATE ON
      atithi_product_v1.compliance_reviews,
      atithi_product_v1.shift_closes,
      atithi_product_v1.shift_messages
      FROM app_runtime;

    -- Mutable-state tables (no DELETE/TRUNCATE): SELECT, INSERT, UPDATE ONLY
    GRANT SELECT, INSERT, UPDATE ON
      atithi_product_v1.tenants,
      atithi_product_v1.worker_availability
      TO app_runtime;
    REVOKE DELETE, TRUNCATE ON
      atithi_product_v1.tenants,
      atithi_product_v1.worker_availability
      FROM app_runtime;
  END IF;
END $$;

COMMIT;
```

---

## 4. Forward DDL — `atithi_v14` (2 Missing Tables)

> **Prerequisite on `origin/main` (`5e29188`):** Assumes `001_atithi_v14.sql` (`tenants`, `actors`, `bookings`, `journal_entries`, `require_tenant_id()`) is already applied. Dedicated table-scoped trigger functions are created in `atithi_v14` so errors never emit misleading `RECOVERY_REVERSAL` messages.

```sql
-- =============================================================================
-- REFERENCE BLUEPRINT ONLY — DO NOT COMMIT WITHOUT MIGRATION NUMBERING REVIEW
-- PG16 Idempotent DDL for 2 Missing Tables in `atithi_v14`
-- =============================================================================
BEGIN;

CREATE SCHEMA IF NOT EXISTS atithi_v14;

CREATE OR REPLACE FUNCTION atithi_v14.require_tenant_id() RETURNS uuid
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

-- -----------------------------------------------------------------------------
-- 6. atithi_v14.dpdp_consents
--    Append-only DPDP Act 2023 Rule 3/14 consent, withdrawal & export audit ledger
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS atithi_v14.dpdp_consents (
  tenant_id       UUID NOT NULL,
  id              UUID NOT NULL DEFAULT gen_random_uuid(),
  actor_id        UUID NOT NULL,
  purpose         TEXT NOT NULL CHECK (char_length(btrim(purpose)) BETWEEN 1 AND 80),
  granted         BOOLEAN NOT NULL,
  request_type    TEXT NOT NULL CHECK (request_type IN ('CONSENT', 'WITHDRAW', 'EXPORT')),
  locale          TEXT NOT NULL CHECK (locale IN ('en', 'te', 'hi', 'ta', 'kn')),
  policy_version  TEXT NOT NULL CHECK (char_length(btrim(policy_version)) BETWEEN 1 AND 32),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT fk_v14_dpdp_consents_tenant
    FOREIGN KEY (tenant_id) REFERENCES atithi_v14.tenants (id),
  CONSTRAINT fk_v14_dpdp_consents_actor
    FOREIGN KEY (tenant_id, actor_id) REFERENCES atithi_v14.actors (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_v14_dpdp_consents_tenant_actor_created
  ON atithi_v14.dpdp_consents (tenant_id, actor_id, created_at DESC, id DESC);

CREATE OR REPLACE FUNCTION atithi_v14.deny_dpdp_consent_mutation() RETURNS trigger
LANGUAGE plpgsql
SET search_path = atithi_v14, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'atithi_v14.dpdp_consents is append-only (do not mutate, delete, or truncate consent records).';
END; $$;

DROP TRIGGER IF EXISTS trg_v14_dpdp_consents_immutable ON atithi_v14.dpdp_consents;
CREATE TRIGGER trg_v14_dpdp_consents_immutable
  BEFORE UPDATE OR DELETE ON atithi_v14.dpdp_consents
  FOR EACH ROW EXECUTE FUNCTION atithi_v14.deny_dpdp_consent_mutation();

DROP TRIGGER IF EXISTS trg_v14_dpdp_consents_no_truncate ON atithi_v14.dpdp_consents;
CREATE TRIGGER trg_v14_dpdp_consents_no_truncate
  BEFORE TRUNCATE ON atithi_v14.dpdp_consents
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_v14.deny_dpdp_consent_mutation();

-- -----------------------------------------------------------------------------
-- 7. atithi_v14.ledger_entries
--    Append-only BigInt paise financial ledger with ₹0 worker fee invariant
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS atithi_v14.ledger_entries (
  tenant_id         UUID NOT NULL,
  id                UUID NOT NULL DEFAULT gen_random_uuid(),
  journal_entry_id  UUID NULL,
  idempotency_key   TEXT NOT NULL CHECK (char_length(btrim(idempotency_key)) BETWEEN 1 AND 128),
  entry_kind        TEXT NOT NULL CHECK (
                      entry_kind IN (
                        'BOOKING_ADVANCE', 'SHIFT_RECOGNITION', 'WORKER_DBT_PAYOUT',
                        'AGENCY_SETTLEMENT', 'GST_LIABILITY', 'DISPUTE_HOLD',
                        'CANCELLATION_REFUND', 'RECOVERY_REVERSAL'
                      )
                    ),
  account_code      TEXT NOT NULL CHECK (
                      account_code IN (
                        'CASH_BANK_CLEARING', 'CUSTOMER_ADVANCES', 'EARNED_PLATFORM_REVENUE',
                        'WORKER_OBLIGATIONS', 'AGENCY_OBLIGATIONS', 'REFUND_LIABILITIES',
                        'DISPUTED_AMOUNTS', 'TAXES_PAYABLE', 'OPERATING_FUNDS', 'SHUTDOWN_RESERVE'
                      )
                    ),
  direction         TEXT NOT NULL CHECK (direction IN ('DEBIT', 'CREDIT')),
  amount_paise      BIGINT NOT NULL CHECK (amount_paise > 0 AND amount_paise <= 9007199254740991),
  worker_fee_paise  BIGINT NOT NULL DEFAULT 0 CHECK (worker_fee_paise = 0),
  currency          CHAR(3) NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  booking_id        UUID NULL,
  reverses_id       UUID NULL,
  payload_sha256    TEXT NOT NULL CHECK (payload_sha256::text COLLATE "C" ~ '^[0-9a-f]{64}$'),
  created_xid       xid8 NOT NULL DEFAULT pg_current_xact_id(),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT uq_v14_ledger_entries_idem_account
    UNIQUE (tenant_id, idempotency_key, account_code, direction),
  CONSTRAINT chk_v14_ledger_entries_reversal
    CHECK (entry_kind <> 'RECOVERY_REVERSAL' OR reverses_id IS NOT NULL),
  CONSTRAINT fk_v14_ledger_entries_tenant
    FOREIGN KEY (tenant_id) REFERENCES atithi_v14.tenants (id),
  CONSTRAINT fk_v14_ledger_entries_journal
    FOREIGN KEY (tenant_id, journal_entry_id) REFERENCES atithi_v14.journal_entries (tenant_id, id),
  CONSTRAINT fk_v14_ledger_entries_booking
    FOREIGN KEY (tenant_id, booking_id) REFERENCES atithi_v14.bookings (tenant_id, id),
  CONSTRAINT fk_v14_ledger_entries_reverses
    FOREIGN KEY (tenant_id, reverses_id) REFERENCES atithi_v14.ledger_entries (tenant_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_v14_ledger_entries_one_reversal
  ON atithi_v14.ledger_entries (tenant_id, reverses_id)
  WHERE entry_kind = 'RECOVERY_REVERSAL';

CREATE INDEX IF NOT EXISTS idx_v14_ledger_entries_tenant_created
  ON atithi_v14.ledger_entries (tenant_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_v14_ledger_entries_tenant_booking_created
  ON atithi_v14.ledger_entries (tenant_id, booking_id, created_at DESC)
  WHERE booking_id IS NOT NULL;

CREATE OR REPLACE FUNCTION atithi_v14.deny_ledger_entry_mutation() RETURNS trigger
LANGUAGE plpgsql
SET search_path = atithi_v14, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'atithi_v14.ledger_entries is append-only (append a RECOVERY_REVERSAL instead).';
END; $$;

DROP TRIGGER IF EXISTS trg_v14_ledger_entries_immutable ON atithi_v14.ledger_entries;
CREATE TRIGGER trg_v14_ledger_entries_immutable
  BEFORE UPDATE OR DELETE ON atithi_v14.ledger_entries
  FOR EACH ROW EXECUTE FUNCTION atithi_v14.deny_ledger_entry_mutation();

DROP TRIGGER IF EXISTS trg_v14_ledger_entries_no_truncate ON atithi_v14.ledger_entries;
CREATE TRIGGER trg_v14_ledger_entries_no_truncate
  BEFORE TRUNCATE ON atithi_v14.ledger_entries
  FOR EACH STATEMENT EXECUTE FUNCTION atithi_v14.deny_ledger_entry_mutation();

-- -----------------------------------------------------------------------------
-- ENABLE + FORCE ROW LEVEL SECURITY & `app_tenant_isolation` Policy (Both Tables)
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  v_table TEXT;
  v_tables TEXT[] := ARRAY['dpdp_consents', 'ledger_entries'];
BEGIN
  FOREACH v_table IN ARRAY v_tables LOOP
    EXECUTE format('ALTER TABLE atithi_v14.%I ENABLE ROW LEVEL SECURITY', v_table);
    EXECUTE format('ALTER TABLE atithi_v14.%I FORCE ROW LEVEL SECURITY', v_table);
    EXECUTE format('DROP POLICY IF EXISTS app_tenant_isolation ON atithi_v14.%I', v_table);
    EXECUTE format(
      'CREATE POLICY app_tenant_isolation ON atithi_v14.%I USING (tenant_id = atithi_v14.require_tenant_id()) WITH CHECK (tenant_id = atithi_v14.require_tenant_id())',
      v_table
    );
    EXECUTE format('REVOKE ALL ON TABLE atithi_v14.%I FROM PUBLIC', v_table);
  END LOOP;
END $$;

-- Least-privilege grants for `app_runtime` (guarded if role exists)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT USAGE ON SCHEMA atithi_v14 TO app_runtime;
    GRANT EXECUTE ON FUNCTION atithi_v14.require_tenant_id() TO app_runtime;

    GRANT SELECT, INSERT ON
      atithi_v14.dpdp_consents,
      atithi_v14.ledger_entries
      TO app_runtime;
    REVOKE UPDATE, DELETE, TRUNCATE ON
      atithi_v14.dpdp_consents,
      atithi_v14.ledger_entries
      FROM app_runtime;
  END IF;
END $$;

COMMIT;
```

---

## 5. Strict `0 CASCADE` Idempotent Rollback Script (All 7 Tables)

Drops only the triggers, policies, tables, and newly added helper functions defined by this blueprint, in reverse dependency order, with **zero `CASCADE`** statements (protecting pre-existing `atithi_product_v1` and `atithi_v14` tables and `require_tenant_id()` / `deny_row_mutation()`).

```sql
-- =============================================================================
-- Safe Explicit 0-CASCADE Rollback (protects all pre-existing schemas & tables)
-- =============================================================================
BEGIN;

-- 1. Drop RLS policies (safe if tables exist)
DROP POLICY IF EXISTS app_tenant_isolation ON atithi_v14.ledger_entries;
DROP POLICY IF EXISTS app_tenant_isolation ON atithi_v14.dpdp_consents;
DROP POLICY IF EXISTS app_tenant_isolation ON atithi_product_v1.worker_availability;
DROP POLICY IF EXISTS app_tenant_isolation ON atithi_product_v1.shift_messages;
DROP POLICY IF EXISTS app_tenant_isolation ON atithi_product_v1.shift_closes;
DROP POLICY IF EXISTS app_tenant_isolation ON atithi_product_v1.compliance_reviews;
DROP POLICY IF EXISTS app_tenant_isolation ON atithi_product_v1.tenants;

-- 2. Drop triggers before functions/tables
DROP TRIGGER IF EXISTS trg_v14_ledger_entries_no_truncate ON atithi_v14.ledger_entries;
DROP TRIGGER IF EXISTS trg_v14_ledger_entries_immutable ON atithi_v14.ledger_entries;
DROP TRIGGER IF EXISTS trg_v14_dpdp_consents_no_truncate ON atithi_v14.dpdp_consents;
DROP TRIGGER IF EXISTS trg_v14_dpdp_consents_immutable ON atithi_v14.dpdp_consents;

DROP TRIGGER IF EXISTS trg_worker_availability_no_truncate ON atithi_product_v1.worker_availability;
DROP TRIGGER IF EXISTS trg_worker_availability_no_delete ON atithi_product_v1.worker_availability;
DROP TRIGGER IF EXISTS trg_product_shift_messages_no_truncate ON atithi_product_v1.shift_messages;
DROP TRIGGER IF EXISTS trg_product_shift_messages_immutable ON atithi_product_v1.shift_messages;
DROP TRIGGER IF EXISTS trg_shift_closes_no_truncate ON atithi_product_v1.shift_closes;
DROP TRIGGER IF EXISTS trg_shift_closes_immutable ON atithi_product_v1.shift_closes;
DROP TRIGGER IF EXISTS trg_compliance_reviews_no_truncate ON atithi_product_v1.compliance_reviews;
DROP TRIGGER IF EXISTS trg_compliance_reviews_immutable ON atithi_product_v1.compliance_reviews;
DROP TRIGGER IF EXISTS trg_product_tenants_no_truncate ON atithi_product_v1.tenants;
DROP TRIGGER IF EXISTS trg_product_tenants_no_delete ON atithi_product_v1.tenants;

-- 3. Drop only the 7 draft tables (leaf-first, strictly ZERO CASCADE)
DROP TABLE IF EXISTS atithi_v14.ledger_entries;
DROP TABLE IF EXISTS atithi_v14.dpdp_consents;
DROP TABLE IF EXISTS atithi_product_v1.worker_availability;
DROP TABLE IF EXISTS atithi_product_v1.shift_messages;
DROP TABLE IF EXISTS atithi_product_v1.shift_closes;
DROP TABLE IF EXISTS atithi_product_v1.compliance_reviews;
DROP TABLE IF EXISTS atithi_product_v1.tenants;

-- 4. Drop only blueprint-introduced trigger functions (preserve shared require_tenant_id/deny_row_mutation)
DROP FUNCTION IF EXISTS atithi_v14.deny_ledger_entry_mutation();
DROP FUNCTION IF EXISTS atithi_v14.deny_dpdp_consent_mutation();
DROP FUNCTION IF EXISTS atithi_product_v1.deny_row_delete_or_truncate();

COMMIT;
```

---

## 6. Post-Apply Verification Queries (PG16 Catalog Assertions)

```sql
-- Verify all 7 tables have tenant_id NOT NULL, ENABLE+FORCE RLS, and policy `app_tenant_isolation`
SELECT n.nspname AS schema_name,
       c.relname AS table_name,
       a.attnotnull AS tenant_id_not_null,
       c.relrowsecurity AS rls_enabled,
       c.relforcerowsecurity AS rls_forced,
       p.polname AS policy_name
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped
  LEFT JOIN pg_policy p ON p.polrelid = c.oid AND p.polname = 'app_tenant_isolation'
 WHERE (n.nspname = 'atithi_product_v1' AND c.relname IN ('tenants', 'compliance_reviews', 'shift_closes', 'shift_messages', 'worker_availability'))
    OR (n.nspname = 'atithi_v14' AND c.relname IN ('dpdp_consents', 'ledger_entries'))
 ORDER BY 1, 2;

-- Verify least-privilege app_runtime cannot DELETE or TRUNCATE any of the 7 tables
SELECT n.nspname || '.' || c.relname AS table_fqn,
       has_table_privilege('app_runtime', c.oid, 'DELETE') AS can_delete,
       has_table_privilege('app_runtime', c.oid, 'TRUNCATE') AS can_truncate,
       has_table_privilege('app_runtime', c.oid, 'UPDATE') AS can_update
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE (n.nspname = 'atithi_product_v1' AND c.relname IN ('tenants', 'compliance_reviews', 'shift_closes', 'shift_messages', 'worker_availability'))
    OR (n.nspname = 'atithi_v14' AND c.relname IN ('dpdp_consents', 'ledger_entries'))
 ORDER BY 1;
```
