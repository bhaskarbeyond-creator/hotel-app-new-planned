# Pan-India AtithiOps V4 — Database Migration & API Router Gap Audit

> **Audit Basis**: Static & AST cross-verification of all `db/migrations/*.sql` (`001`–`033`), `db/migration-slices/*.sql` (`035b`, `036`, `037`), `db/rollback.sql`, `.github/workflows/ci.yml`, `server/index.ts`, and `server/*Api.ts` routers in this workspace.
> **Important Notice**: Every SQL DDL block in Section 4 is **DRAFT ONLY — NOT EXECUTED** against PostgreSQL.

---

## 1. Executive Summary & Workspace Inventory

| Layer / Artifact Scope | Verified Count | Status / Notes |
| --- | ---: | --- |
| Base migrations (`db/migrations/001`–`033`) | 33 files | Applied & double-apply tested in `.github/workflows/ci.yml` (`postgres16` job) |
| Tables in `atithi_v14` (`001`–`003`) | 19 tables | All 19 have `FORCE ROW LEVEL SECURITY` |
| Tables in `atithi_product_v1` (`004`–`033`) | 85 tables + 1 view | All 85 tables have `FORCE ROW LEVEL SECURITY`; 1 view (`provider_webhook_latest_status`) |
| Unpromoted slice files (`db/migration-slices/`) | 3 files | `035b_v4_09a_tds_metadata_fix.sql`, `036_v4_09b_reports_exports.sql`, `037_batch3.sql` |
| Tables in `db/migration-slices/` (`036`–`037`) | 10 tables | All 10 have `FORCE ROW LEVEL SECURITY` + `app_runtime` grants inside slice SQL, **but are NOT wired in `.github/workflows/ci.yml`** |
| **Total distinct tables in repo** | **114 tables** | **104** in `db/migrations/` + **10** in `db/migration-slices/` |
| Active API routers (`server/*Api.ts`) | 29 files | Verified SQL `SELECT`/`INSERT`/`UPDATE`/`JOIN` table & column references |
| Missing blueprint reuse tables | 4 tables | `shift_closes`, `worker_availability`, `ledger_entries`, `compliance_reviews` (domain equivalents exist under different names) |

### Top Critical Findings
1. **P0 — `db/migration-slices/` Execution Disconnect vs Mounted Routers**:
   - `server/index.ts` (lines 95–96, 841–853) imports and mounts `handleV4ReportsExportsRequest` (`server/v4ReportsExportsApi.ts`) and `handleV4FinalWorkerOpsRequest` (`server/v4FinalWorkerOpsApi.ts`).
   - Those routers (plus unmounted `server/v4PendingWorkerApi.ts`) query **10 tables** (`saved_report_revisions`, `report_schedule_revisions`, `report_export_jobs`, `report_export_events`, `report_source_events` in `036_v4_09b_reports_exports.sql`; `worker_availability_events`, `shift_execution_events`, `worker_qualification_events`, `support_ticket_events`, `user_preference_versions` in `037_batch3.sql`).
   - **Gap**: `.github/workflows/ci.yml` (lines 113–178 and 526–591) applies **only `001`–`033`** and grants `app_runtime` access (lines 189–196) **only on the 85 tables + 1 view from `004`–`033`**. Provisioning PostgreSQL from `db/migrations/` alone causes `42P01` (`relation does not exist`) on `/api/v1/reports-exports/*` and `/api/v1/final-ops/worker/*`.
2. **P0 — `035b_v4_09a_tds_metadata_fix.sql` Targets Non-Existent Base Table**:
   - `db/migration-slices/035b_v4_09a_tds_metadata_fix.sql` alters `atithi_product_v1.finance_control_proposals` (`035_`), which **does not exist anywhere in `db/migrations/001`–`033` or `db/migration-slices/`**. Unless `app.strict_035b = 'on'` is set, `035b` silently skips via `RAISE NOTICE`.
3. **P0 — `db/rollback.sql` Covers Only 19 of 114 Tables**:
   - `db/rollback.sql` (70 lines) cleanly drops all 19 `atithi_v14` tables, 25 triggers, 21 functions, and `SCHEMA atithi_v14`, **leaving all 95 `atithi_product_v1` tables, functions, triggers, and 1 view completely unrolled back**.
4. **P1 — Router <-> Migration Orphan Mismatches**:
   - `db/migrations/032_v4_08h2_standby_callouts.sql` creates 4 tables (`standby_callout_batches`, `standby_callout_offers`, `standby_callout_events`, `reliability_signal_events`), but `server/standbyCalloutsApi.ts` does not exist (`server/index.ts` lines 828–829 skip it).
   - `server/v4PendingWorkerApi.ts` exists and queries `attendance_events`, `shift_execution_events`, `support_ticket_events`, `worker_payout_trackers`, but is **not imported or mounted in `server/index.ts`**.
5. **P1 — Money/Paise Type Inconsistency (`INTEGER` vs `BIGINT`)**:
   - Two tables store paise fields as 32-bit `INTEGER`/`INT` instead of the codebase standard 64-bit `BIGINT`.

---

## 2. Router-to-Schema Cross-Check (`server/*Api.ts` vs `db/migrations/*.sql`)

### 2.1 Missing Tables & Unmounted / Unmigrated Router Bindings

All `INSERT`, `UPDATE`, `SELECT`, and `JOIN` column names inside `server/*Api.ts` match the combined column definitions across `db/migrations/001`–`033` + `db/migration-slices/036`–`037` (zero misspelled or missing columns when slices `036`–`037` are included). However, the following **router-to-migration gaps** exist:

| Server Router / File | Queried Tables (`atithi_product_v1.*`) | Defined In | CI Migration Status | Router Mount Status (`server/index.ts`) | Gap Severity |
| --- | --- | --- | --- | --- | --- |
| `server/v4ReportsExportsApi.ts` | `saved_report_revisions`, `report_schedule_revisions`, `report_export_jobs`, `report_export_events`, `report_source_events` | `db/migration-slices/036_v4_09b_reports_exports.sql` | **Missing from CI** (`001`–`033` only) | **Mounted** (`/api/v1/reports-exports/*`, lines 841–844) | **P0** |
| `server/v4FinalWorkerOpsApi.ts` | `worker_availability_events`, `shift_execution_events`, `worker_qualification_events`, `support_ticket_events`, `user_preference_versions` (plus `assignments`, `bookings`, `workers` from `004`) | `db/migration-slices/037_batch3.sql` | **Missing from CI** (`001`–`033` only) | **Mounted** (`/api/v1/final-ops/worker/*`, lines 850–853) | **P0** |
| `server/v4PendingWorkerApi.ts` | `shift_execution_events`, `support_ticket_events`, `attendance_events`, `worker_payout_trackers` | `037_batch3.sql` + `004` + `018` | **Missing from CI** (`037` tables) | **Not mounted** in `server/index.ts` | **P1** |
| *(Missing)* `server/standbyCalloutsApi.ts` | `standby_callout_batches`, `standby_callout_offers`, `standby_callout_events`, `reliability_signal_events` | `db/migrations/032_v4_08h2_standby_callouts.sql` | Applied in CI | **Commented out / absent** (`server/index.ts:828-829`) | **P1** |
| *(Missing `035_` base table)* | `finance_control_proposals` | Referenced by `db/migration-slices/035b_v4_09a_tds_metadata_fix.sql` | Silently skips unless `app.strict_035b='on'` | N/A | **P0** |

> **Static Alias Note (`safetySosApi.ts`, `waveDApi.ts`)**: Subquery blocks use `EXISTS (... FROM atithi_product_v1.worker_shift_assignments a ...)` alongside `EXISTS (... FROM atithi_product_v1.assignments a JOIN atithi_product_v1.workers w ...)` inside the same SQL template string; column bindings inside each subquery match their respective table schemas (`worker_shift_assignments` carries `agency_user_id`/`worker_user_id`; `assignments` links through `workers`).

---

### 2.2 Money & Paise Column Type Mismatches (`INTEGER` vs `BIGINT`)

Platform financial ledgers (`atithi_v14.journal_lines.amount_paise`, `atithi_v14.payout_outbox.amount_paise`, `atithi_v14.sponsor_budget_wallets.*_paise`, `atithi_product_v1.assignments.worker_fee_paise`, `shift_quotes.quoted_rate_paise`, `gst_invoices.*_paise`, `worker_payout_trackers.*_paise`, `booking_team_leads.*_paise`) standardize on **`BIGINT` (`INT8`)**. Three columns violate that standard:

| Schema.Table | Column | Actual SQL Type | Defined In | Impact / Risk |
| --- | --- | --- | --- | --- |
| `atithi_product_v1.dispute_cases` | `claimed_paise` | `INTEGER` (`INT4`) | `013_v14_60_wave_i_disputes.sql:21` | Bounded `BETWEEN 0 AND 100000000` (₹10L cap), but breaks `INT8` uniformity with `gst_invoices`, `journal_lines`, and TypeScript `number`/BigInt paise DTOs if limit is raised. |
| `atithi_product_v1.dispute_cases` | `worker_fee_deduction_paise` | `INTEGER` (`INT4`) | `013_v14_60_wave_i_disputes.sql:22` | Constrained to `CHECK (worker_fee_deduction_paise = 0)`; safe today, type-inconsistent with `assignments.worker_fee_paise BIGINT`. |
| `atithi_product_v1.support_ticket_events` | `fee_paise` | `INT` (`INT4`) | `db/migration-slices/037_batch3.sql:225` | Constrained to `DEFAULT 0 CHECK (fee_paise = 0)`; type-inconsistent with `BIGINT` paise columns elsewhere. |

*(Non-paise `INT` columns such as `gst_invoices.gst_rate_bps INT`, `roster_import_batches.total_rows INT`, and `roster_blasts.total_recipients INT` are basis points / row counters, not currency paise.)*

---

### 2.3 `tenant_id` Index & Keyset Pagination Audit

Every table carrying a `tenant_id` column across `001`–`037` has `tenant_id` as the **leading column** of either its `PRIMARY KEY` (e.g., `PRIMARY KEY (tenant_id, id)`) or a secondary index. However, two distinct indexing gaps remain:

1. **Tables Using `PRIMARY KEY (id)` with Secondary `(tenant_id, ...)` Only (`004`–`006` legacy layout)**:
   - `atithi_product_v1.bookings`, `workers`, `assignments`, `qr_grants`, `attendance_events`, `idempotency_keys`, `report_revisions`, `disputes`, `audit_events`, `invitations` (`004`), `dpdp_consents`, `worker_kyc_docs`, `shift_alerts`, `agency_standby_pool` (`005`), and `finance_shift_closes` (`006`) put `tenant_id` in secondary indexes rather than leading the clustered PK, whereas `users` (`004`) uses `PRIMARY KEY (id)` plus `UNIQUE (tenant_id, id)`.
   - Tables from `004` lacking any `(tenant_id, created_at DESC, id DESC)` timeline index despite active audit/list queries: `users`, `report_revisions`, `disputes`, `audit_events`.
   - `atithi_v14` append-only/queue tables (`001`–`003`) lacking `(tenant_id, created_at DESC, id DESC)`: `payout_outbox`, `shift_messages`, `sponsor_budget_wallets`, `sponsor_budget_reservations`, `payout_reversals`.
2. **Approval Queue Keyset Pagination `(tenant_id, created_at DESC, id DESC)` Gaps (`unifiedApprovalsApi.ts` & `030_v4_08f1_unified_approvals.sql`)**:
   - `unifiedApprovalsApi.ts:763–951` executes a 6-branch `UNION ALL` keyset query sorted by `sort_at DESC, u.id DESC`.
   - `030_v4_08f1_unified_approvals.sql` created **status-prefixed** indexes `(tenant_id, status/decision/change_status, created_at/updated_at DESC, id DESC)` rather than standalone `(tenant_id, created_at DESC, id DESC)` indexes for unfiltered tenant-wide sweeps, **and**:
     - `atithi_product_v1.tenant_feature_flags` (`021_v14_72_wave_u_admin_controls.sql:60–87`) **does not even have a `created_at` column** (`updated_at` only), so `idx_tenant_feature_flags_tenant_status_updated_id` indexes `(tenant_id, change_status, updated_at DESC, id DESC)`.
     - `atithi_product_v1.agency_compliance_doc_reviews` (`025_v4_08s4_compliance_reviews.sql:64`) only indexes `(tenant_id, doc_id, created_at DESC, id DESC)`, missing `(tenant_id, created_at DESC, id DESC)`.
     - `atithi_product_v1.finance_shift_closes` (`006_v14_52_wave_b.sql:32–36`) indexes `(tenant_id, booking_id, created_at DESC)` and `(tenant_id, status, created_at DESC)` without `, id DESC` tie-breaker or standalone `(tenant_id, created_at DESC, id DESC)`.

---

## 3. `FORCE ROW LEVEL SECURITY` & `app_runtime` Grants Audit

### 3.1 `FORCE ROW LEVEL SECURITY` Coverage (All 114 Tables)

| Schema & Scope | Table Count | `ENABLE` + `FORCE ROW LEVEL SECURITY` | Policy Predicate Pattern |
| --- | ---: | ---: | --- |
| `atithi_v14` (`001`–`003`) | 19 | **19 / 19 (100%)** | `tenants` uses `id = atithi_v14.require_tenant_id()`; remaining 18 tables use `tenant_id = atithi_v14.require_tenant_id()`. |
| `atithi_product_v1` (`004`–`033`) | 85 | **85 / 85 (100%)** | Direct + `FOREACH v_table` loops (`004`–`033`) set `tenant_id = atithi_product_v1.require_tenant_id()`. |
| `atithi_product_v1` (`036`–`037` slices) | 10 | **10 / 10 (100%)** | Applied inside slice SQL (`036`, `037`), **not executed in CI**. |
| `atithi_product_v1.provider_webhook_latest_status` | 1 view | N/A (view on `033`) | Defined with `security_invoker = true` so underlying `provider_webhook_events` / `provider_webhook_attempts` RLS applies. |

### 3.2 `app_runtime` Least-Privilege Grant Audit

Three structural grant gaps exist across migrations vs CI:

1. **`001_atithi_v14.sql` Has ZERO Active `GRANT` Statements**:
   - All `GRANT` SQL in `001_atithi_v14.sql` is commented out. Only `003_v14_26_reversals.sql` contains an active `GRANT SELECT, INSERT ON atithi_v14.payout_reversals` (guarded by `IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime')`).
   - `.github/workflows/ci.yml` line 198 compensates by issuing `GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE ON ALL TABLES IN SCHEMA atithi_v14 TO app_runtime` specifically to test trigger-based immutability (`P0001`), plus `REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON atithi_v14.sponsor_budget_wallets` and `REVOKE EXECUTE ON FUNCTION atithi_v14.reserve_sponsor_budget_atomic()`.
   - **Production Risk**: Running `001`–`003` against a fresh DB where `app_runtime` exists grants `app_runtime` access **only** to `payout_reversals` unless an external bootstrap script grants the other 18 `atithi_v14` tables.
2. **Role Creation Timing Dependency in `004`–`037`**:
   - Every `GRANT` block in `004`–`037` is wrapped in `IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime')`. If `app_runtime` is created **after** migrations (as happens in `.github/workflows/ci.yml` line 182), migration `GRANT` blocks silently no-op and depend entirely on an external post-migration grant pass.
3. **Grant Parity Across All `atithi_product_v1` Tables & Functions**:
   - **CI-applied (`004`–`033`, 85 tables + 1 view)**: Matches `.github/workflows/ci.yml` lines 189–196 (`SELECT, INSERT` on `users` and 36 append-only tables; `SELECT, INSERT, UPDATE` on 48 mutable tables; `SELECT` on `provider_webhook_latest_status`; `REVOKE DELETE, TRUNCATE ON ALL TABLES IN SCHEMA atithi_product_v1`; `EXECUTE` on `lookup_user_for_login(TEXT)`, `lookup_cookie_session_by_digest(TEXT)`, `require_tenant_id()`).
   - **Missing from CI grants (10 tables in `036`–`037`)**: `saved_report_revisions`, `report_schedule_revisions`, `report_export_jobs`, `report_export_events`, `report_source_events`, `worker_availability_events`, `shift_execution_events`, `worker_qualification_events`, `support_ticket_events`, `user_preference_versions` (all designed as append-only `SELECT, INSERT` tables; `UPDATE/DELETE/TRUNCATE` revoked internally by `036`/`037`).

---

## 4. DRAFT Additive DDL Checklist (**NOT EXECUTED — REVIEW BEFORE PROMOTION**)

> **WARNING**: All SQL below is **DRAFT DDL FOR REVIEW ONLY** and has **NOT** been executed against any database. All tables preserve `(tenant_id, ...)` composite FKs, `ENABLE + FORCE ROW LEVEL SECURITY`, `require_tenant_id()`, `deny_row_mutation()` triggers on append-only logs, `₹0` worker fee rules, and coordinate-free DPDP privacy boundaries.

### 4.1 Missing Venue Geometry Storage (`atithi_product_v1.venue_geofence_configs`)

- **Current state** (`014_v14_66_wave_o_onboarding.sql:38-53` + `027_v4_08e2_attendance_coverage.sql:52-61`): `venue_geofence_configs` stores only `venue_label`, `zone_code` (`^[A-Z0-9_-]{2,24}$`), `radius_meters` (`50..1000`), and nullable `property_id` — zero spatial polygon / bounding perimeter / quantized geometry storage.
- **Draft Additive DDL (DPDP-Safe Quantized Perimeter Descriptor + Geometry Digest — zero raw worker lat/lng PII)**:

```sql
-- DRAFT ONLY — NOT EXECUTED
ALTER TABLE atithi_product_v1.venue_geofence_configs
  ADD COLUMN IF NOT EXISTS geometry_kind TEXT NOT NULL DEFAULT 'CIRCLE_ZONE'
    CHECK (geometry_kind IN ('CIRCLE_ZONE', 'QUANTIZED_POLYGON', 'FLOOR_BEACON_ZONE')),
  ADD COLUMN IF NOT EXISTS boundary_geohash_cells TEXT[] NULL,
  ADD COLUMN IF NOT EXISTS geometry_geojson JSONB NULL,
  ADD COLUMN IF NOT EXISTS geometry_sha256 TEXT NULL
    CHECK (geometry_sha256 IS NULL OR geometry_sha256 ~ '^[0-9a-f]{64}$');

-- Enforce non-empty quantized GeoJSON polygon & digest whenever geometry_kind = 'QUANTIZED_POLYGON'
ALTER TABLE atithi_product_v1.venue_geofence_configs
  ADD CONSTRAINT chk_venue_geofence_geometry_bundle
  CHECK (
    (geometry_kind <> 'QUANTIZED_POLYGON')
    OR (
      geometry_geojson IS NOT NULL
      AND geometry_geojson ->> 'type' IN ('Polygon', 'MultiPolygon')
      AND geometry_sha256 IS NOT NULL
    )
  ) NOT VALID;

CREATE INDEX IF NOT EXISTS idx_venue_geofence_configs_tenant_geometry_kind
  ON atithi_product_v1.venue_geofence_configs (tenant_id, geometry_kind, active);
```

---

### 4.2 Approval Pagination Indexes `(tenant_id, created_at DESC, id DESC)`

- **Draft Additive DDL (Covers `030` source queues, compliance reviews, shift closes, and `tenant_feature_flags`)**:

```sql
-- DRAFT ONLY — NOT EXECUTED
-- 1. Backfill created_at on tenant_feature_flags (021 omitted created_at; updated_at used as fallback)
ALTER TABLE atithi_product_v1.tenant_feature_flags
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now();

-- 2. Standalone tenant keyset pagination indexes (tenant_id, created_at DESC, id DESC)
CREATE INDEX IF NOT EXISTS idx_booking_corrections_tenant_created_id
  ON atithi_product_v1.booking_corrections (tenant_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_tenant_feature_flags_tenant_created_id
  ON atithi_product_v1.tenant_feature_flags (tenant_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_policy_approvals_tenant_created_id
  ON atithi_product_v1.policy_approvals (tenant_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_agency_compliance_docs_tenant_created_id
  ON atithi_product_v1.agency_compliance_docs (tenant_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_agency_compliance_doc_reviews_tenant_created_id
  ON atithi_product_v1.agency_compliance_doc_reviews (tenant_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_dispute_cases_tenant_created_id
  ON atithi_product_v1.dispute_cases (tenant_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_worker_swap_requests_tenant_created_id
  ON atithi_product_v1.worker_swap_requests (tenant_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_shift_quotes_tenant_created_id
  ON atithi_product_v1.shift_quotes (tenant_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_finance_shift_closes_tenant_created_id
  ON atithi_product_v1.finance_shift_closes (tenant_id, created_at DESC, id DESC);
```

---

### 4.3 Missing Blueprint Reuse Tables (`shift_closes`, `worker_availability`, `ledger_entries`, `compliance_reviews`)

All four canonical blueprint table names are **absent** from `db/migrations/001`–`033` and `db/migration-slices/`. Closest existing tables are domain-specific (`finance_shift_closes`, `worker_availability_events` in unpromoted slice `037`, `service_credit_ledger` / `atithi_v14.journal_lines`, and `agency_compliance_doc_reviews`).

```sql
-- DRAFT ONLY — NOT EXECUTED

-- A. Canonical `atithi_product_v1.shift_closes` (append-only shift close ledger w/ attendance evidence)
CREATE TABLE IF NOT EXISTS atithi_product_v1.shift_closes (
  tenant_id                     UUID NOT NULL,
  id                            UUID NOT NULL DEFAULT gen_random_uuid(),
  booking_id                    UUID NOT NULL,
  closed_by_user_id             UUID NOT NULL,
  actor_role                    TEXT NOT NULL CHECK (actor_role IN ('BUYER', 'AGENCY', 'ADMIN')),
  approved_headcount            INTEGER NOT NULL CHECK (approved_headcount BETWEEN 0 AND 10000),
  verified_completed_count      INTEGER NULL CHECK (verified_completed_count IS NULL OR verified_completed_count >= 0),
  attendance_as_of              TIMESTAMPTZ NULL,
  attendance_evidence_sha256    TEXT NULL CHECK (attendance_evidence_sha256 IS NULL OR attendance_evidence_sha256 ~ '^[0-9a-f]{64}$'),
  status                        TEXT NOT NULL CHECK (status IN ('SUBMITTED', 'FINANCE_APPROVED', 'DISPUTED')),
  notes                         TEXT NULL CHECK (notes IS NULL OR char_length(btrim(notes)) <= 300),
  created_at                    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT fk_shift_closes_booking FOREIGN KEY (tenant_id, booking_id)
    REFERENCES atithi_product_v1.bookings (tenant_id, id),
  CONSTRAINT fk_shift_closes_actor FOREIGN KEY (tenant_id, closed_by_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

-- B. Canonical `atithi_product_v1.worker_availability` (materialized current/slot availability with optimistic lock)
CREATE TABLE IF NOT EXISTS atithi_product_v1.worker_availability (
  tenant_id         UUID NOT NULL,
  id                UUID NOT NULL DEFAULT gen_random_uuid(),
  worker_user_id    UUID NOT NULL,
  slot_start_at     TIMESTAMPTZ NOT NULL,
  slot_end_at       TIMESTAMPTZ NOT NULL,
  availability_kind TEXT NOT NULL CHECK (availability_kind IN ('AVAILABLE', 'UNAVAILABLE', 'STANDBY_READY')),
  zone_code         TEXT NULL CHECK (zone_code IS NULL OR zone_code::text COLLATE "C" ~ '^[A-Z0-9_-]{2,24}$'),
  row_version       INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT chk_worker_availability_window CHECK (slot_end_at > slot_start_at),
  CONSTRAINT fk_worker_availability_user FOREIGN KEY (tenant_id, worker_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

-- C. Canonical `atithi_product_v1.ledger_entries` (append-only double-entry product sub-ledger; BIGINT paise!)
CREATE TABLE IF NOT EXISTS atithi_product_v1.ledger_entries (
  tenant_id        UUID NOT NULL,
  id               UUID NOT NULL DEFAULT gen_random_uuid(),
  journal_group_id UUID NOT NULL,
  account_code     TEXT NOT NULL CHECK (account_code::text COLLATE "C" ~ '^[A-Z][A-Z0-9_]{2,48}$'),
  direction        TEXT NOT NULL CHECK (direction IN ('DEBIT', 'CREDIT')),
  amount_paise     BIGINT NOT NULL CHECK (amount_paise > 0),
  worker_fee_paise BIGINT NOT NULL DEFAULT 0 CHECK (worker_fee_paise = 0),
  reference_kind   TEXT NOT NULL CHECK (reference_kind IN ('BOOKING', 'SHIFT_CLOSE', 'GST_INVOICE', 'CREDIT_NOTE', 'PAYOUT', 'REVERSAL')),
  reference_id     UUID NOT NULL,
  idempotency_key  TEXT NOT NULL CHECK (char_length(btrim(idempotency_key)) BETWEEN 8 AND 128),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, idempotency_key, direction, account_code)
);

-- D. Canonical `atithi_product_v1.compliance_reviews` (append-only Maker != Checker compliance review log)
CREATE TABLE IF NOT EXISTS atithi_product_v1.compliance_reviews (
  tenant_id        UUID NOT NULL,
  id               UUID NOT NULL DEFAULT gen_random_uuid(),
  subject_kind     TEXT NOT NULL CHECK (subject_kind IN ('AGENCY_DOC', 'WORKER_KYC', 'SPECIALIST_LICENCE')),
  subject_id       UUID NOT NULL,
  maker_user_id    UUID NOT NULL,
  checker_user_id  UUID NOT NULL,
  decision         TEXT NOT NULL CHECK (decision IN ('APPROVED', 'REJECTED', 'NEEDS_INFO')),
  reason           TEXT NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 5 AND 300),
  mfa_grant_id     TEXT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT chk_compliance_reviews_maker_checker CHECK (checker_user_id <> maker_user_id),
  CONSTRAINT fk_compliance_reviews_maker FOREIGN KEY (tenant_id, maker_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id),
  CONSTRAINT fk_compliance_reviews_checker FOREIGN KEY (tenant_id, checker_user_id)
    REFERENCES atithi_product_v1.users (tenant_id, id)
);

-- Shared security hardening for all 4 DRAFT tables (indexes + RLS + triggers + app_runtime grants)
CREATE INDEX IF NOT EXISTS idx_shift_closes_tenant_created_id ON atithi_product_v1.shift_closes (tenant_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_worker_availability_tenant_worker_slot ON atithi_product_v1.worker_availability (tenant_id, worker_user_id, slot_start_at, slot_end_at);
CREATE INDEX IF NOT EXISTS idx_ledger_entries_tenant_created_id ON atithi_product_v1.ledger_entries (tenant_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_compliance_reviews_tenant_created_id ON atithi_product_v1.compliance_reviews (tenant_id, created_at DESC, id DESC);

-- Append-only immutability triggers on shift_closes, ledger_entries, compliance_reviews
-- (`trg_*_immutable` BEFORE UPDATE OR DELETE + `trg_*_no_truncate` BEFORE TRUNCATE -> atithi_product_v1.deny_row_mutation())
-- ENABLE + FORCE ROW LEVEL SECURITY + tenant_isolation policy (`tenant_id = atithi_product_v1.require_tenant_id()`) on all 4 tables.
-- Grants: `SELECT, INSERT` on shift_closes/ledger_entries/compliance_reviews; `SELECT, INSERT, UPDATE` on worker_availability;
-- `REVOKE DELETE, TRUNCATE` on all 4 tables from PUBLIC and `app_runtime`.
```

*(Also draft `ALTER TABLE atithi_product_v1.dispute_cases ALTER COLUMN claimed_paise TYPE BIGINT, ALTER COLUMN worker_fee_deduction_paise TYPE BIGINT;` and `ALTER TABLE atithi_product_v1.support_ticket_events ALTER COLUMN fee_paise TYPE BIGINT;` during promotion of `036`/`037` so 100% of currency paise columns use `BIGINT`.)*

---

## 5. Rollback Coverage Gaps vs `db/rollback.sql`

`db/rollback.sql` currently stops at Wave `003` (`atithi_v14` only) and leaves the entire `atithi_product_v1` schema intact when invoked in CI (`Verify rollback and clean remigration` step, `.github/workflows/ci.yml:525`).

| Category | Present in DB (`001`–`037`) | Dropped by `db/rollback.sql` | Unrolled-Back Gap |
| --- | ---: | ---: | --- |
| `atithi_v14` tables | 19 | **19** (`lines 28–46`) | **0** (100% covered) |
| `atithi_v14` triggers / functions / schema | 25 triggers, 21 functions, 1 schema | **25 triggers, 21 functions, 1 schema** | **0** (100% covered) |
| `atithi_product_v1` tables (`004`–`033`) | 85 | **0** | **85 tables left behind** |
| `atithi_product_v1` slice tables (`036`–`037`) | 10 | **0** | **10 tables left behind** |
| `atithi_product_v1` views | 1 (`provider_webhook_latest_status`) | **0** | **1 view left behind** |
| `atithi_product_v1` triggers / functions / schema | All `004`–`037` objects (`require_tenant_id`, `deny_row_mutation`, `lookup_user_for_login`, `lookup_cookie_session_by_digest`, `sync_assignment_schedule_fields`, `resync_booking_assignment_schedules`, `resync_worker_assignment_schedules`, `guard_safety_case_event_proposal`, `enforce_tds_entry_approve_metadata`) | **0** | **Complete schema `atithi_product_v1` persists across rollback cycles** |

**Why CI Passes Despite This Gap**: Because `004`–`033` use `CREATE TABLE IF NOT EXISTS` and `DROP TRIGGER IF EXISTS`, re-running `004`–`033` after `db/rollback.sql` in CI (`ci.yml:531–590`) tests idempotent re-application on top of surviving `atithi_product_v1` tables — **not a clean tear-down / remigrate**. A true full-stack rollback script (`db/rollback_product_v1.sql` or expanded `db/rollback.sql` without `CASCADE`) must drop `atithi_product_v1.provider_webhook_latest_status` first, then drop all 95 tables in reverse dependency order (`037` → `004`), then drop functions and `DROP SCHEMA IF EXISTS atithi_product_v1`.
