> **⚠️ STALE BASELINE CAVEAT (origin/main `5e29188`):** Generated read-only from Google AI Studio `/apps/`, which reads stale `origin/main` (`5e29188`), NOT active integration branch `audit/v4-isolated-slices`. Verify exact paths, routes, and DB tables against `audit/v4-isolated-slices` before editing code. External sign-offs and `ta/kn` native QA remain `PENDING_PROVISION` / `PENDING_NATIVE_QA`.

# Wave C & Shallow CRUD Depth Upgrade Specifications (Top 25 Panels)

> **IMPORTANT BRANCH CAVEAT:** This audit inspects `origin/main` (`5e29188`), **NOT** `audit/v4-isolated-slices` (`1f3e5a9`). All file paths, line numbers, migration schemas, API routes, and UI states cited below reflect the exact snapshot present on `origin/main` (`5e29188`). No application source files were modified and no live runtime checks were executed.

---

## Executive Summary & Promotion Policy (`INTEGRATION_PENDING -> WIRED`)

Across `src/navigation/manifest.ts` (`L1-862`), **0** destinations are currently marked `INTEGRATION_PENDING` — non-wired destinations remain `PLANNED_BACKEND` / `NOT_AVAILABLE`. Before any generic **Wave C** table tab (`src/components/MarketplaceOpsPanel.tsx`), **Wave H** metadata-driven JSON CRUD screen (`src/components/OpsEnginePanel.tsx`, `server/opsEngineConfig.ts`, `db/migrations/012_v14_58_wave_h_ops_records.sql`), or shallow domain CRUD panel across **Waves B/D/E/F/I/O/P/R/X** is promoted to `INTEGRATION_PENDING -> WIRED`, it must close its hospitality workflow depth gaps across five mandatory engineering pillars:

1. **Multi-Step Approval (`P1: APPROVAL`):** DB-enforced `Maker != Checker` (`maker_user_id <> checker_user_id`), `ADMIN` MFA step-up age `<= 300s` (`server/adminMfa.ts`), dual Buyer + Agency commercial/walkthrough sign-off, and optimistic concurrency locks (`row_version`).
2. **QR & Geofence State (`P2: QR_GEO`):** Server-side polygon/centroid evaluation without raw client GPS persistence, honest `IN_BOUNDS | OUT_OF_BOUNDS | UNCERTAIN | UNKNOWN` tri/quad-states, 15-minute HMAC `v3` QR tokens with single-use `jti` nonce replay lock, and Supervised Offline Recovery (`>15m` skew).
3. **GST / TDS / TCS Tax & Money Breakdown (`P3: GST_TDS`):** `BigInt` paise integer arithmetic, Rule 46 6-digit SAC (`998513`/`998519`), intra-state CGST/SGST (9%+9%) vs inter-state IGST (18%), Sec 52 `0.5%` TCS & `§393` `0.1%` TDS withholding, CA sign-off hard-gate (`caApproved === true` required for final PDF), and immutable `worker_fee_paise = 0` (`₹0` worker fee / direct DBT / zero worker wallet).
4. **Standby Auto-Fallback (`P4: STANDBY`):** Deterministic shortfall cascade triggered on missed check-in SLA or release, wave dispatch ordered by `(priority_rank ASC, zone_code_match DESC)`, worker consent TTL (`expires_at`), PG16 GiST shift-overlap skip, and atomic swap application under `SWAP_LOCK_ORDER`.
5. **Muster Lock (`P5: MUSTER_LOCK`):** Shift-level conservation invariant (`worked + no_show + swapped === scheduled`), server-verified SHA-256 supervisor muster digest, booking-level hard freeze on `attendance_events` + `assignments` once `FINANCE_APPROVED`, and automatic dispute/credit-note reconciliation lock.

---

## Master Matrix: Top 25 Panels Requiring Depth Upgrade

| # | Panel / Module | Current UI & Server Anchors (`origin/main` `5e29188`) | Primary Depth Pillars | Current Shallow State | Target Readiness Gate (`-> WIRED`) |
|---|---|---|---|---|---|
| 01 | **Quote Comparison & Rate-Lock Desk** | `MarketplaceOpsPanel.tsx:242-287`, `server/waveCApi.ts:608-880`, `007_v14_53_wave_c.sql:14-39`, `028_v4_08e3_standby_replacements.sql:80-100` | `P1`, `P3` | Flat single-rate table; `DRAFT/SENT/ACCEPTED/DECLINED/EXPIRED` | Tax split + counter-offer loop + compliance gate |
| 02 | **Worker Shift Assignment & Roster Grid** | `MarketplaceOpsPanel.tsx:289-335`, `server/waveCApi.ts:1191-1474`, `007_v14_53_wave_c.sql:67-99` | `P2`, `P4`, `P5` | GiST overlap + Release button only | Seat #, QR grant status, geofence check-in badge, swap lineage |
| 03 | **Compliance Vault Statutory Register** | `MarketplaceOpsPanel.tsx:337-346`, `server/waveCApi.ts:882-1190`, `025_v4_08s4_compliance_reviews.sql:17-99` | `P1` | Masked ref + expiry table; review endpoint exists without rich UI gate | Dual-pane Maker!=Checker review + shift-eligibility block preview |
| 04 | **Standby Pool & Auto-Fallback Desk** | `MarketplaceOpsPanel.tsx:348-375`, `StandbyReplacementsPanel.tsx:1022-2581`, `server/standbyReplacementApi.ts:59-88`, `028_v4_08e3_standby_replacements.sql:102-185` | `P1`, `P4` | Manual claim/release & manual 2-party swap | Automated shortfall wave cascade + consent TTL + auto-fallback |
| 05 | **Repeat-Event Template Library (`B12`)** | `OpsEnginePanel.tsx:73-750`, `server/opsEngineConfig.ts:70-77`, `012_v14_58_wave_h_ops_records.sql` | `P1`, `P3` | Freeform `JSON.parse()` blob in `ops_resource_records` | Typed role-mix schema + rate-card validation + atomic Clone-to-Booking |
| 06 | **Manager Delegation & Approval Matrix (`B-03`)** | `OpsEnginePanel.tsx`, `opsEngineConfig.ts:61-68`, `CoreOpsPanel.tsx`, `server/wavePApi.ts:1370-1573`, `015_v14_67_wave_p_core_loop.sql:120-140` | `P1` | Coarse enum toggle (`CREATE_EVENT/VIEW_QUOTES/APPROVE_OVERTIME/GATE_QR`) | Rupee ceiling + property scope + TTL + Maker!=Checker policy lock |
| 07 | **Bulk CSV Roster Intake & Batch Log (`A-02`)** | `AgencyCsvImportPanel.tsx:1-508`, `OpsEnginePanel.tsx`, `server/wavePApi.ts:1190-1369`, `015_v14_67_wave_p_core_loop.sql:83-118` | `P1`, `P4` | Client-only PapaParse preview (`AgencyCsvImportPanel.tsx:7`) + alias-only log | Two-phase dry-run -> atomic PG16 import + formula quarantine + phone-hash dedupe |
| 08 | **Agency Staff & Supervisor Scopes (`C9`)** | `OpsEnginePanel.tsx`, `opsEngineConfig.ts:88-95`, `server/wavePApi.ts:1574-1770`, `015_v14_67_wave_p_core_loop.sql:143-163` | `P1`, `P2` | Flat 4-flag boolean matrix | City/property binding + captain gate authority + MFA step-up for `SUBMIT_QUOTES` |
| 09 | **First-Event Walkthrough Readiness (`B-05`)** | `OpsEnginePanel.tsx`, `opsEngineConfig.ts:124-131` | `P1`, `P2` | Generic `DRAFT/ACTIVE` JSON note | Typed safety/QR-poster checklist + Buyer & Agency dual sign-off lock |
| 10 | **Hospitality Role Catalog & Rate Cards (`B3`)** | `OpsEnginePanel.tsx`, `opsEngineConfig.ts:133-140` | `P1`, `P3` | Unvalidated JSON payload for 16 roles | Min-wage floor (`BigInt` paise) + 6-digit SAC + GST tier + Maker!=Checker rate lock |
| 11 | **Owner Red-Flag Playbook (`O-03`)** | `OpsEnginePanel.tsx`, `opsEngineConfig.ts:34-41` | `P1`, `P4`, `P5` | Static text/JSON notes (`RF-01..RF-06`) | Live rule thresholds + automated booking freeze / payout hold workflow |
| 12 | **Stage C Gate & Pilot Readiness Trackers (`M1`, `O-08`)** | `OpsEnginePanel.tsx`, `opsEngineConfig.ts:52-59,97-104` | `P1`, `P3` | Manual checkbox text status | Automated SQL gate evaluator (vault %, CA tax flag, RazorpayX health) |
| 13 | **Venue Geofence Zones (`B-01`)** | `OnboardingOpsPanel.tsx`, `VenueGeofenceCard.tsx:18-30`, `ProductShellView.tsx:3547`, `server/waveOApi.ts:712-983`, `014_v14_66_wave_o_onboarding.sql:38-59`, `027_v4_08e2_attendance_coverage.sql:52-84` | `P2` | `zone_code` + `radius_meters` only; UI uses static city coords | Server-hashed gate centroid/polygon + honest `IN_BOUNDS/OUT_OF_BOUNDS/UNCERTAIN/UNKNOWN` |
| 14 | **Supervisor Muster Sign-Off & Shift Close** | `SupervisorSignOffPad.tsx:49-145`, `ProductShellView.tsx:4087`, `BuyerMusterPanel.tsx`, `server/waveBApi.ts:585-760`, `006_v14_52_wave_b.sql:14-67`, `027_v4_08e2_attendance_coverage.sql:86-154` | `P1`, `P5` | SHA-256 pad is React-local only; shift-close lacks full swap conservation | Server-verified muster digest + `worked+no_show+swapped === scheduled` + attendance freeze |
| 15 | **GST Invoicing & Rule 46 Tax Ledger** | `CommercialOpsPanel.tsx`, `server/waveEApi.ts:627-776`, `server/invoicePdf.ts:56-470`, `server/index.ts:1211-1262`, `009_v14_55_wave_e.sql:22-60` | `P1`, `P3` | Header `taxable+gst=total` only; `draft-pdf` forces `caApproved: false` | Line-item SAC, CGST/SGST vs IGST split, Sec 52 TCS 0.5%, §393 TDS 0.1%, CA sign-off unlock |
| 16 | **GST Credit & Debit Adjustment Notes** | `CommercialOpsPanel.tsx`, `server/waveEApi.ts:777-946`, `009_v14_55_wave_e.sql:63-93` | `P1`, `P3` | Flat `amount_paise` + reason insert | Proportional taxable/GST reversal + `SUM(CN) <= invoice.total` + Maker!=Checker |
| 17 | **Booking Corrections & Headcount Amendments (`B8`)** | `CoreOpsPanel.tsx`, `server/wavePApi.ts:905-1189`, `015_v14_67_wave_p_core_loop.sql:49-80` | `P1`, `P4` | Free-text `proposed_value` string | Typed amendment delta + atomic propagation to `bookings`/`quotes` + standby trigger |
| 18 | **Overtime & Meal-Break Exceptions (`B7`)** | `CoreOpsPanel.tsx`, `server/wavePApi.ts:662-904`, `015_v14_67_wave_p_core_loop.sql:15-46` | `P1`, `P3`, `P5` | Booking-aggregate minutes; no `WORKER` view | Assignment-level OT linked to `CHECK_OUT` delta + pass-through `worker_fee_paise=0` |
| 19 | **Shift Schedules & Worker Availability Grid** | `ScheduleCalendarPanel.tsx:35-165`, `server/schedulingApi.ts:5-10`, `026_v4_08e1_scheduling.sql` | `P4` | Booking change requests only; worker grid missing | Per-worker availability windows + 8h statutory rest-gap check + conflict matrix |
| 20 | **Dispute Case Intake & 55/45 Recovery SLA (`D1..D5`)** | `DisputesOpsPanel.tsx`, `server/waveIApi.ts:493-928`, `013_v14_60_wave_i_disputes.sql:14-78` | `P1`, `P3`, `P5` | Static 55/45 ratio + 72h date; no payout hold | Live SLA breach timer + payout-hold lock + auto CN/debit-note settlement trigger |
| 21 | **Worker Zero-Fee Fairness Appeals (`W-09`)** | `DisputesOpsPanel.tsx`, `server/waveIApi.ts:929-1110`, `013_v14_60_wave_i_disputes.sql:81-106` | `P1`, `P5` | `ADMIN`-only `PATCH`; no worker evidence attach or score auto-restore | Worker evidence append + SLA milestone bar + auto reversal of unverified `NO_SHOW` on `UPHELD` |
| 22 | **DPDP Export & Erasure Queue (`L1/L2`)** | `GovernanceOpsPanel.tsx`, `server/waveFApi.ts:512-741`, `server/waveSApi.ts:1130`, `010_v14_56_wave_f.sql:13-68` | `P1` | `automatedExportPending: true` stub; `COMPLETED` doesn't redact PII | Signed SHA-256 export bundle + deterministic tombstoning respecting 8y GST retention |
| 23 | **Notification Outbox & Quiet-Hours Dispatcher** | `GovernanceOpsPanel.tsx`, `server/waveFApi.ts:742-1146`, `010_v14_56_wave_f.sql:71-115` | `P1`, `P4` | Queue state only; no IST quiet hours or DLT binding | `21:00-09:00 IST` hold queue (except `EMERGENCY_STANDBY/SOS`) + DLT ID + DLQ escalation |
| 24 | **Team Lead Rotation, Attestations & Bonus** | `TeamLeadOpsPanel.tsx:30-145`, `server/waveXApi.ts:922-933` | `P2`, `P4`, `P5` | Advisory attestation + flat bonus; no backup promotion | Pre-shift briefing lock + `T-30m` standby captain auto-promotion + escalation thread |
| 25 | **Worker Onboarding, Masked KYC & Locale (`W-05`, `W-00`)** | `OnboardingOpsPanel.tsx`, `WorkerKycPanel.tsx:19-206`, `WorkerTrustPanel.tsx:45-693`, `server/pilotOpsApi.ts:681-850`, `server/waveOApi.ts:469-711,1159-1250`, `014_v14_66_wave_o_onboarding.sql:15-93` | `P1`, `P3` | `onboarding_profiles` returns 403 for WORKER; `ta/kn` locale missing; `incidents` tab read-only; no penny-drop state | Penny-drop KYC state machine + `en/te/hi/ta/kn` + incident submission + `₹0` DBT mirror |

---

## Detailed Field & State-Machine Upgrade Specifications (#01 – #25)

---

### 01. Quote Comparison & Rate-Lock Desk (Wave C)
- **Current Generic State:** `MarketplaceOpsPanel.tsx:242-287`, `server/waveCApi.ts:608-880`, `007_v14_53_wave_c.sql:14-39`, `028_v4_08e3_standby_replacements.sql:80-100`. Flat table displaying `quoted_rate_paise`, `headcount`, `status IN ('DRAFT','SENT','ACCEPTED','DECLINED','EXPIRED')`, with a single Accept button. Zero tax/commission split, zero compliance check before acceptance, and no counter-offer negotiation trail.
- **Depth Pillars Closed:** `P1: APPROVAL`, `P3: GST_TDS`.
- **Target Field & Constraint Specs:**
  - `worker_gross_wage_paise BIGINT NOT NULL CHECK (worker_gross_wage_paise > 0)`
  - `worker_fee_paise BIGINT NOT NULL DEFAULT 0 CHECK (worker_fee_paise = 0)` (enforces ₹0 worker fee invariant)
  - `agency_margin_paise BIGINT NOT NULL CHECK (agency_margin_paise >= 0)`
  - `platform_fee_paise BIGINT NOT NULL CHECK (platform_fee_paise >= 0)`
  - `taxable_subtotal_paise BIGINT NOT NULL CHECK (taxable_subtotal_paise = (worker_gross_wage_paise * headcount) + agency_margin_paise + platform_fee_paise)`
  - `gst_rate_bps INTEGER NOT NULL CHECK (gst_rate_bps IN (0, 1800))`
  - `sac_code TEXT NOT NULL CHECK (sac_code ~ '^[0-9]{6}$')` (default `'998513'`)
  - `revision_number INTEGER NOT NULL DEFAULT 1 CHECK (revision_number >= 1)`
  - `compliance_snapshot_ok BOOLEAN NOT NULL DEFAULT false` (computed server-side from `agency_compliance_docs`)
  - `row_version INTEGER NOT NULL DEFAULT 1` (already added in `028_v4_08e3_standby_replacements.sql:81`)
- **State-Machine Specification:**
  - **States:** `DRAFT -> SENT -> COUNTERED -> REVISED -> ACCEPTED | DECLINED | EXPIRED | SUPERSEDED`
  - **Transitions & Guards:**
    1. `DRAFT -> SENT`: `AGENCY` only; requires `valid_until > now() + interval '30 minutes'` and server check that agency has zero expired `FSSAI` / `LABOUR_LICENSE` / `GST_REG` docs (`422 COMPLIANCE_EXPIRED`).
    2. `SENT -> COUNTERED`: `BUYER` only; records `counter_rate_paise` and `counter_reason` without mutating original quote row (writes immutable `quote_revisions` child row).
    3. `COUNTERED -> REVISED`: `AGENCY` only; creates `revision_number + 1` while preserving `uq_shift_quotes_active_booking_agency`.
    4. `SENT | REVISED -> ACCEPTED`: `BUYER` or `ADMIN` (requires MFA step-up `<= 300s` for `ADMIN`); checks `now() <= valid_until` (else transitions to `EXPIRED` and returns `409 QUOTE_EXPIRED`), verifies CAS `row_version`, auto-declines competing quotes on same booking inside one `SERIALIZABLE` / `FOR UPDATE` tx, and writes `Idempotency-Key` lock.
- **Promotion Gate (`-> WIRED`):** Side-by-side quote comparison matrix UI showing per-worker DBT wage, agency margin, 18% GST, ₹0 worker fee badge, expiry countdown, and 409 conflict banner.

---

### 02. Worker Shift Assignment & Roster Grid (Wave C)
- **Current Generic State:** `MarketplaceOpsPanel.tsx:289-335`, `server/waveCApi.ts:1191-1474`, `007_v14_53_wave_c.sql:67-99`. Displays `worker_user_id`, `shift_start`, `shift_end`, `status IN ('ACTIVE','CONFIRMED','RELEASED','CANCELLED')` with GiST exclusion and a single Release button. Lacks seat slot, skill match, QR issuance state, and swap lineage.
- **Depth Pillars Closed:** `P2: QR_GEO`, `P4: STANDBY`, `P5: MUSTER_LOCK`.
- **Target Field & Constraint Specs:**
  - `seat_index INTEGER NOT NULL CHECK (seat_index BETWEEN 1 AND 10000)` with partial unique index `UNIQUE (tenant_id, booking_id, seat_index) WHERE status IN ('ACTIVE','CONFIRMED')`
  - `assigned_role_code TEXT NOT NULL` (FK/check against hospitality role catalog)
  - `gate_zone_code TEXT NOT NULL` (joins `venue_geofence_configs.zone_code`)
  - `qr_grant_status TEXT NOT NULL DEFAULT 'UNISSUED' CHECK (qr_grant_status IN ('UNISSUED','ACTIVE_GRANT','CONSUMED','REVOKED','OFFLINE_RECOVERY'))`
  - `attendance_state TEXT NOT NULL DEFAULT 'PENDING' CHECK (attendance_state IN ('PENDING','CHECKED_IN','CHECKED_OUT','NO_SHOW','SWAPPED'))`
  - `geofence_state TEXT NOT NULL DEFAULT 'UNKNOWN' CHECK (geofence_state IN ('IN_BOUNDS','OUT_OF_BOUNDS','UNCERTAIN','UNKNOWN'))`
  - `replaces_assignment_id UUID NULL` (links swap origin row)
  - `muster_locked BOOLEAN NOT NULL DEFAULT false`
- **State-Machine Specification:**
  - **States:** `ACTIVE -> CONFIRMED -> CHECKED_IN -> CHECKED_OUT | NO_SHOW | RELEASED | CANCELLED`
  - **Transitions & Guards:**
    1. `ACTIVE -> CONFIRMED`: `WORKER` confirms shift or `AGENCY` locks roster `>= T-4h`; enforces PG16 `excl_worker_no_overlapping_shift` (`409 WORKER_SHIFT_OVERLAP`).
    2. `CONFIRMED -> RELEASED`: Blocked if `muster_locked = true` (`409 MUSTER_LOCKED`) or `attendance_state IN ('CHECKED_IN','CHECKED_OUT')` (`409 ALREADY_CLOCKED`); atomically decrements filled seats and fires **Standby Auto-Fallback** (`Panel #04`) if `shift_start - now() <= interval '6 hours'`.
    3. `CONFIRMED -> CHECKED_IN -> CHECKED_OUT`: Driven strictly by `POST /api/v1/assignments/:id/clock` verifying single-use `jti` QR nonce and recording honest `geofence_state`.
- **Promotion Gate (`-> WIRED`):** Roster grid shows seat slots `1..N`, QR readiness pill, geofence status chip, and one-click "Trigger Standby Swap" bound to `worker_swap_requests`.

---

### 03. Compliance Vault Statutory Register (Wave C)
- **Current Generic State:** `MarketplaceOpsPanel.tsx:337-346`, `server/waveCApi.ts:882-1190`, `007_v14_53_wave_c.sql:42-64`, `025_v4_08s4_compliance_reviews.sql:17-99`. Frontend only renders `docType`, `refMasked`, `expiryDate`, `effectiveStatus` without surfacing the append-only `agency_compliance_doc_reviews` Maker!=Checker flow or shift-eligibility impact.
- **Depth Pillars Closed:** `P1: APPROVAL`.
- **Target Field & Constraint Specs:**
  - `doc_type TEXT CHECK (doc_type IN ('FSSAI','LABOUR_LICENSE','GST_REG','POLICE_VERIFICATION','INSURANCE','EPF_CHALLAN','ESIC_CHALLAN'))` (adds monthly PF/ESIC compliance)
  - `submitted_by_user_id UUID NOT NULL` (make non-null on new writes per `025:18`)
  - `checker_user_id UUID NULL` (denormalized latest reviewer from `agency_compliance_doc_reviews` with `CHECK (checker_user_id IS NULL OR checker_user_id <> submitted_by_user_id)`)
  - `evidence_sha256 TEXT NOT NULL CHECK (evidence_sha256 ~ '^[0-9a-f]{64}$')` (hash of statutory PDF/challan; zero raw file storage in DB)
  - `challan_period_ym TEXT NULL CHECK (challan_period_ym IS NULL OR challan_period_ym ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')`
  - `grace_until_date DATE NULL`
  - `blocks_shift_acceptance BOOLEAN GENERATED ALWAYS AS (status <> 'VERIFIED' OR expiry_date < CURRENT_DATE) STORED`
- **State-Machine Specification:**
  - **States:** `PENDING -> VERIFIED | REJECTED -> EXPIRED`
  - **Transitions & Guards:**
    1. `INSERT (PENDING)`: `AGENCY` submits masked ref + `evidence_sha256`; sets `submitted_by_user_id = actorId`.
    2. `PENDING -> VERIFIED | REJECTED`: `ADMIN` only with MFA step-up `<= 300s`; enforces `actorId !== submitted_by_user_id` (`403 MAKER_CHECKER_VIOLATION`); inserts immutable row into `agency_compliance_doc_reviews`; `REJECTED` requires non-empty `review_note`.
    3. `VERIFIED -> EXPIRED`: Computed dynamically in IST (`Asia/Kolkata`) whenever `expiry_date < istToday`, blocking `shift_quotes` accept and `standby_claims` claim.
- **Promotion Gate (`-> WIRED`):** Dual-pane reviewer workbench in `MarketplaceOpsPanel` showing agency compliance score %, hard-block banner on missing `LABOUR_LICENSE`/`GST_REG`, and MFA-gated Verify/Reject actions.

---

### 04. Standby Pool & Auto-Fallback Desk (Wave C + Standby Swaps)
- **Current Generic State:** `MarketplaceOpsPanel.tsx:348-375`, `StandbyReplacementsPanel.tsx:1022-2581`, `server/waveCApi.ts:1476-1684`, `server/standbyReplacementApi.ts:59-88`, `028_v4_08e3_standby_replacements.sql:18-237`. `MarketplaceOpsPanel` provides manual claim/release only; `StandbyReplacementsPanel` enforces `SWAP_LOCK_ORDER` and `ALLOWED_SWAP_TRANSITIONS` (`REQUESTED -> OFFERED -> CONSENTED -> APPLIED`), **but lacks automated shortfall auto-fallback wave dispatch**.
- **Depth Pillars Closed:** `P1: APPROVAL`, `P4: STANDBY`.
- **Target Field & Constraint Specs:**
  - `agency_standby_pool`: add `priority_rank SMALLINT NOT NULL DEFAULT 100 CHECK (priority_rank BETWEEN 1 AND 999)`, `home_zone_code TEXT NOT NULL`, `verified_role_codes TEXT[] NOT NULL`, `cooldown_until TIMESTAMPTZ NULL`
  - New `standby_fallback_waves` table:
    - `id UUID PRIMARY KEY`, `tenant_id UUID NOT NULL`, `booking_id UUID NOT NULL`, `shortfall_seats INT NOT NULL CHECK (shortfall_seats > 0)`
    - `wave_number SMALLINT NOT NULL CHECK (wave_number BETWEEN 1 AND 5)`
    - `trigger_reason TEXT NOT NULL CHECK (trigger_reason IN ('LATE_RELEASE','MISSED_CHECKIN_T15','NO_SHOW_MARKED','CAPACITY_CORRECTION'))`
    - `candidate_offer_ttl_sec INT NOT NULL DEFAULT 600 CHECK (candidate_offer_ttl_sec BETWEEN 120 AND 1800)`
    - `status TEXT NOT NULL CHECK (status IN ('ACTIVE','FILLED','EXHAUSTED','CANCELLED'))`
  - `worker_swap_requests`: add `fallback_wave_id UUID NULL`, `worker_consent_method TEXT CHECK (worker_consent_method IN ('IN_APP','WHATSAPP_OTP'))`.
- **State-Machine Specification:**
  - **Auto-Fallback Cascade:** `SHORTFALL_DETECTED -> WAVE_1_DISPATCH (zone match + verified role + rank 1..N) -> [TTL expires or REJECTED] -> WAVE_2_DISPATCH (adjacent zones) -> CONSENTED -> APPLIED (atomic SWAP_LOCK_ORDER) | EXHAUSTED -> BUYER_CONCESSION_ALERT`
  - **Guards:**
    1. Candidate selection excludes workers with overlapping `worker_shift_assignments` (GiST check), `kyc_status <> 'VERIFIED'`, or `cooldown_until > now()`.
    2. `OFFERED -> CONSENTED` requires explicit worker action before `expires_at` (`workerConsentRecorded = true`); never auto-consents on worker's behalf.
    3. `CONSENTED -> APPLIED` executes under `SWAP_LOCK_ORDER`: `booking -> standby_claim -> original_assignment -> swap_request -> new_assignment`.
- **Promotion Gate (`-> WIRED`):** Live shortfall countdown timer, wave escalation visualizer (Wave 1 -> Wave 2 -> Exhausted), and one-click auto-fallback enablement on bookings.

---

### 05. Repeat-Event Template Library (`B12` — Wave H Generic Metadata)
- **Current Generic State:** `OpsEnginePanel.tsx:73-750`, `server/opsEngineConfig.ts:70-77`, `012_v14_58_wave_h_ops_records.sql:1-101`. Stores arbitrary JSON in `ops_resource_records.payload` via `parseMetadataJson()` (`OpsEnginePanel.tsx:59-71`) with status `DRAFT|ACTIVE|PAUSED|ARCHIVED`. No typed shift schema and no booking creation hook.
- **Depth Pillars Closed:** `P1: APPROVAL`, `P3: GST_TDS`.
- **Target Field & Constraint Specs:** Replace generic `payload` blob with `event_templates` + `event_template_roles`:
  - `template_id UUID`, `buyer_user_id UUID`, `property_id UUID NOT NULL`, `venue_config_id UUID NOT NULL`
  - `default_start_local TIME NOT NULL`, `duration_minutes INT NOT NULL CHECK (duration_minutes BETWEEN 120 AND 960)`
  - `role_lines JSONB` validated by strict schema or child table: `[{ role_code, headcount (1..500), unit_rate_paise (BigInt >= min_wage_paise), sac_code ('998513') }]`
  - `estimated_taxable_paise BIGINT`, `estimated_gst_paise BIGINT`, `worker_fee_paise BIGINT CHECK (worker_fee_paise = 0)`
  - `row_version INT NOT NULL DEFAULT 1`
- **State-Machine Specification:**
  - **States:** `DRAFT -> PENDING_BUYER_APPROVAL -> ACTIVE -> ARCHIVED`
  - **Transitions & Guards:**
    1. `DRAFT -> PENDING_BUYER_APPROVAL`: validates `venue_config_id` is active and every role meets statutory minimum wage floor from `hospitality_role_catalog`.
    2. `PENDING_BUYER_APPROVAL -> ACTIVE`: requires `BUYER` owner or `BUYER` delegate with `CREATE_EVENT` scope.
    3. Action `CLONE_TO_BOOKING` (`ACTIVE` only): requires target `shift_date`, `Idempotency-Key`, creates `bookings` row + `booking_role_requirements` atomically in one transaction.
- **Promotion Gate (`-> WIRED`):** Replace raw JSON textarea with structured Role-Mix Builder, live GST 18% cost estimator, and "Launch Shift From Template" button.

---

### 06. Manager Delegation & Approval Matrix (`B-03` — Wave H + Wave P)
- **Current Generic State:** `OpsEnginePanel.tsx` (`buyer-delegation-notes`, `opsEngineConfig.ts:61-68`) + `CoreOpsPanel.tsx` + `server/wavePApi.ts:1370-1573` + `015_v14_67_wave_p_core_loop.sql:120-140`. `buyer_delegations` only stores `delegate_label_masked`, `permission_scope IN ('CREATE_EVENT','VIEW_QUOTES','APPROVE_OVERTIME','GATE_QR')`, `active BOOLEAN`. Zero financial ceilings, zero property boundaries, and zero expiry.
- **Depth Pillars Closed:** `P1: APPROVAL`.
- **Target Field & Constraint Specs:**
  - `delegate_user_id UUID NOT NULL` (FK `users(tenant_id, id)` alongside `delegate_label_masked`)
  - `property_id UUID NULL` (`NULL` = all buyer properties, else scoped to single property)
  - `max_approval_paise BIGINT NOT NULL CHECK (max_approval_paise BETWEEN 0 AND 100000000)` (rupee cap for `APPROVE_OVERTIME` / quote acceptance)
  - `valid_from TIMESTAMPTZ NOT NULL`, `valid_until TIMESTAMPTZ NOT NULL CHECK (valid_until > valid_from)`
  - `requires_dual_signoff_above_paise BIGINT NULL`
  - `status TEXT NOT NULL CHECK (status IN ('PROPOSED','ACTIVE','SUSPENDED','EXPIRED','REVOKED'))`
- **State-Machine Specification:**
  - **States:** `PROPOSED -> ACTIVE -> SUSPENDED | REVOKED | EXPIRED`
  - **Transitions & Guards:**
    1. `PROPOSED -> ACTIVE`: requires owner `BUYER` MFA/session confirmation (cannot self-delegate higher scope than granter holds).
    2. Runtime authorization check on `APPROVE_OVERTIME` / `ACCEPT_QUOTE` / `GATE_QR` enforces `now() BETWEEN valid_from AND valid_until`, `booking.property_id = property_id`, and `tx_amount_paise <= max_approval_paise` (`403 DELEGATION_LIMIT_EXCEEDED`).
    3. `ACTIVE -> REVOKED`: immediate soft-revocation incrementing `row_version`, writing immutable `marketplace_audit_log` entry.
- **Promotion Gate (`-> WIRED`):** Unify `buyer-delegation-notes` (Wave H) and `buyer_delegations` (Wave P) into one matrix UI with rupee limits, property selector, expiry date picker, and instant Revoke.

---

### 07. Bulk CSV Roster Intake & Batch Log (`A-02` — Wave H + Wave P)
- **Current Generic State:** `AgencyCsvImportPanel.tsx:1-508` explicitly notes at `L7`: *"Preview & normalize locally — bulk server import endpoint pending pilot activation."* Meanwhile `opsEngineConfig.ts:79-86` (`roster-import-batches`) and `server/wavePApi.ts:1190-1369` (`roster_import_batches`, `015:83-117`) only record masked alias summary arrays (`COMPLETED | PARTIAL`) without actually creating/updating worker profiles in PG16.
- **Depth Pillars Closed:** `P1: APPROVAL`, `P4: STANDBY`.
- **Target Field & Constraint Specs:**
  - `batch_sha256 TEXT NOT NULL CHECK (batch_sha256 ~ '^[0-9a-f]{64}$')` + `UNIQUE (tenant_id, agency_user_id, batch_sha256)` (prevents duplicate upload replay)
  - `import_mode TEXT NOT NULL CHECK (import_mode IN ('DRY_RUN','ATOMIC_COMMIT','STAGED_VALID_ONLY'))`
  - `quarantined_formula_rows INT NOT NULL DEFAULT 0` (count of rows stripped/blocked for `=+-@\t\r` DDE formula prefixes)
  - `duplicate_phone_hash_rows INT NOT NULL DEFAULT 0`
  - `phone_hmac_sha256` server-side keyed hash for deduplication (zero raw phone persistence in log table)
  - `status TEXT NOT NULL CHECK (status IN ('VALIDATED_DRY_RUN','COMMITTED_FULL','COMMITTED_PARTIAL','ROLLED_BACK','FAILED'))`
- **State-Machine Specification:**
  - **States:** `UPLOADED -> VALIDATED_DRY_RUN -> COMMITTED_FULL | COMMITTED_PARTIAL | ROLLED_BACK`
  - **Transitions & Guards:**
    1. `UPLOADED -> VALIDATED_DRY_RUN`: enforces UTF-8 BOM strip, `MAX_CSV_ROWS = 500`, DDE formula rejection (`=+-@\t\r`), Indian phone normalization (`libphonenumber-js`), and DB duplicate `phone_hmac_sha256` scan.
    2. `VALIDATED_DRY_RUN -> COMMITTED_FULL`: requires `rejected_rows === 0` in `ATOMIC_COMMIT` mode; runs single PG16 transaction inserting workers in `PENDING_KYC` state + optional standby pool opt-in; any constraint error triggers full `ROLLBACK`.
- **Promotion Gate (`-> WIRED`):** Wire `AgencyCsvImportPanel`'s "Confirm & Commit to PG16 Roster" button to `POST /api/v1/core-ops/roster-imports/commit`, showing dry-run diff table and quarantine report.

---

### 08. Agency Staff & Supervisor Scopes (`C9` — Wave H + Wave P)
- **Current Generic State:** `OpsEnginePanel.tsx` (`agency-supervisor-scopes`, `opsEngineConfig.ts:88-95`) + `CoreOpsPanel.tsx` + `server/wavePApi.ts:1574-1770` + `015_v14_67_wave_p_core_loop.sql:143-163`. Stores coarse `permission_scope IN ('MANAGE_ROSTER','SUBMIT_QUOTES','STANDBY_DESK','COMPLIANCE_READ')` against a masked label only.
- **Depth Pillars Closed:** `P1: APPROVAL`, `P2: QR_GEO`.
- **Target Field & Constraint Specs:**
  - `staff_user_id UUID NOT NULL` (links real authenticated sub-user account)
  - `allowed_city_codes TEXT[] NOT NULL` (validated against `city_launch_configs`)
  - `max_quote_value_paise BIGINT NULL` (ceiling when scope includes `SUBMIT_QUOTES`)
  - `on_site_captain_eligible BOOLEAN NOT NULL DEFAULT false` (required for QR Gate/Supervisor Sign-Off)
  - `mfa_required_for_quotes BOOLEAN NOT NULL DEFAULT true`
  - `status TEXT NOT NULL CHECK (status IN ('ACTIVE','SUSPENDED','REVOKED'))`
- **State-Machine Specification:**
  - **States:** `INVITED -> ACTIVE -> SUSPENDED -> REVOKED`
  - **Transitions & Guards:**
    1. `INVITED -> ACTIVE`: agency owner confirms `allowed_city_codes` and `on_site_captain_eligible`.
    2. Runtime guard: `SUBMIT_QUOTES` rejects requests exceeding `max_quote_value_paise` (`403 QUOTE_CAP_EXCEEDED`) or outside `allowed_city_codes` (`403 CITY_SCOPE_DENIED`).
    3. Captain assignment checks `on_site_captain_eligible = true` before issuing supervisor gate/sign-off authority.
- **Promotion Gate (`-> WIRED`):** Replace Wave H `agency-supervisor-scopes` JSON table with city-scoped staff matrix, captain toggle, and quote-limit inputs backed by `agency_staff_permissions`.

---

### 09. First-Event Walkthrough Readiness (`B-05` — Wave H Generic Metadata)
- **Current Generic State:** `OpsEnginePanel.tsx`, `server/opsEngineConfig.ts:124-131`. Generic `ops_resource_records` note (`DRAFT|ACTIVE|PAUSED|ARCHIVED`) with unstructured JSON payload.
- **Depth Pillars Closed:** `P1: APPROVAL`, `P2: QR_GEO`.
- **Target Field & Constraint Specs:** Structured `venue_walkthroughs` schema:
  - `booking_id UUID NULL`, `venue_config_id UUID NOT NULL`
  - Structured checklist booleans + evidence SHA-256: `service_gate_identified`, `qr_poster_mounted`, `geofence_test_ping_passed`, `first_aid_kit_verified`, `fire_exit_briefed`, `staging_area_confirmed`
  - `buyer_signed_by_user_id UUID NULL`, `buyer_signed_at TIMESTAMPTZ NULL`
  - `agency_captain_user_id UUID NULL`, `agency_signed_at TIMESTAMPTZ NULL`
  - `CHECK (buyer_signed_by_user_id IS NULL OR agency_captain_user_id IS NULL OR buyer_signed_by_user_id <> agency_captain_user_id)`
- **State-Machine Specification:**
  - **States:** `SCHEDULED -> IN_PROGRESS -> BUYER_SIGNED -> DUAL_VERIFIED | FAILED_REMEDIATION`
  - **Transitions & Guards:**
    1. `IN_PROGRESS -> BUYER_SIGNED`: requires all 6 safety/QR checks `true` + `geofence_test_ping_passed = true` (from real `IN_BOUNDS` test ping).
    2. `BUYER_SIGNED -> DUAL_VERIFIED`: requires distinct `agency_captain_user_id` co-sign; unlocks first-event booking transition to `LIVE_READY`.
- **Promotion Gate (`-> WIRED`):** Step-by-step pre-event walkthrough wizard with real QR test scan ping and dual Buyer + Agency Captain sign-off lock.

---

### 10. Hospitality Role Catalog & Rate Card Governance (`B3` — Wave H Generic Metadata)
- **Current Generic State:** `OpsEnginePanel.tsx`, `server/opsEngineConfig.ts:133-140`. Stores 16 hospitality roles inside generic `ops_resource_records` JSON blobs writable by `ADMIN` without rate floors, SAC codes, or approval chains.
- **Depth Pillars Closed:** `P1: APPROVAL`, `P3: GST_TDS`.
- **Target Field & Constraint Specs:**
  - `role_code TEXT PRIMARY KEY` (`STEWARD`, `BANQUET_CAPTAIN`, `BARTENDER`, `SOUS_CHEF`, `KITCHEN_HELPER`, etc.)
  - `city_code TEXT NOT NULL`, `effective_from DATE NOT NULL`
  - `min_hourly_wage_paise BIGINT NOT NULL CHECK (min_hourly_wage_paise > 0)` (statutory floor; blocks below-minimum bids)
  - `suggested_hourly_rate_paise BIGINT NOT NULL CHECK (suggested_hourly_rate_paise >= min_hourly_wage_paise)`
  - `sac_code TEXT NOT NULL CHECK (sac_code ~ '^[0-9]{6}$')`, `gst_rate_bps INT NOT NULL CHECK (gst_rate_bps IN (0, 1800))`
  - `requires_specialist_licence TEXT NULL CHECK (requires_specialist_licence IN ('BARTENDER','FSSAI_FOOD','FIRE_SAFETY','FIRST_AID'))`
  - `maker_user_id UUID NOT NULL`, `checker_user_id UUID NULL`, `CHECK (checker_user_id IS NULL OR checker_user_id <> maker_user_id)`
- **State-Machine Specification:**
  - **States:** `DRAFT -> PENDING_CHECKER -> APPROVED_ACTIVE -> SUPERSEDED`
  - **Transitions & Guards:**
    1. `DRAFT -> PENDING_CHECKER`: `ADMIN` maker submits rate card with 6-digit SAC & wage floor.
    2. `PENDING_CHECKER -> APPROVED_ACTIVE`: distinct `ADMIN` checker with MFA step-up `<= 300s` (`403 MAKER_CHECKER_VIOLATION` on self-approve); marks previous active version `SUPERSEDED`.
- **Promotion Gate (`-> WIRED`):** Rate-card governance table wired to `admin.approvals.rate-cards`, automatically enforcing wage floors in Quote (`#01`) and Booking creation.

---

### 11. Owner Red-Flag Playbook & Incident Enforcement (`O-03` — Wave H Generic Metadata)
- **Current Generic State:** `OpsEnginePanel.tsx`, `server/opsEngineConfig.ts:34-41`. Generic JSON CRUD log for `RF-01..RF-06` without automated telemetry linkage or enforcement actions.
- **Depth Pillars Closed:** `P1: APPROVAL`, `P4: STANDBY`, `P5: MUSTER_LOCK`.
- **Target Field & Constraint Specs:**
  - `rule_code TEXT CHECK (rule_code ~ '^RF-[0-9]{2}$')`
  - `metric_key TEXT NOT NULL CHECK (metric_key IN ('NO_SHOW_RATE_PCT','OFFLINE_SKEW_PCT','COMPLIANCE_EXPIRED','DISPUTE_SPIKE','CHECKIN_LATE_PCT'))`
  - `threshold_bps INTEGER NOT NULL CHECK (threshold_bps > 0)`
  - `enforcement_action TEXT NOT NULL CHECK (enforcement_action IN ('ALERT_ONLY','PAUSE_CITY_BOOKINGS','HOLD_AGENCY_PAYOUT_BATCH','REQUIRE_MFA_OVERRIDE'))`
  - `triggered_entity_id UUID NULL`, `override_checker_user_id UUID NULL`, `mfa_step_up_verified_at TIMESTAMPTZ NULL`
- **State-Machine Specification:**
  - **States:** `ARMED -> TRIGGERED -> ACKNOWLEDGED -> MITIGATED | OVERRIDDEN_WITH_MFA`
  - **Transitions & Guards:**
    1. `ARMED -> TRIGGERED`: telemetry worker detects breach (e.g., agency no-show > 15% over trailing 7 days) and inserts immutable incident + applies `HOLD_AGENCY_PAYOUT_BATCH` or standby alert.
    2. `TRIGGERED -> OVERRIDDEN_WITH_MFA`: `ADMIN` only with MFA step-up `<= 300s` + `Maker != Checker` sign-off + mandatory 50+ char justification.
- **Promotion Gate (`-> WIRED`):** Live red-flag breach feed showing active holds, metric vs threshold sparkline, and MFA-gated Lift Hold workflow.

---

### 12. Stage C Marketplace Gate & Pilot Readiness Trackers (`M1`, `O-08` — Wave H)
- **Current Generic State:** `OpsEnginePanel.tsx`, `server/opsEngineConfig.ts:52-59,97-104`. Manually toggled `DRAFT|ACTIVE` checklist notes (`pilot-readiness-checklist`, `stage-c-gate-tracker`).
- **Depth Pillars Closed:** `P1: APPROVAL`, `P3: GST_TDS`.
- **Target Field & Constraint Specs:** Read-only computed evidence assertions joined with explicit sign-off lock:
  - `gate_code TEXT`, `evaluator_query_key TEXT NOT NULL`
  - `auto_pass BOOLEAN NOT NULL`, `measured_value TEXT NOT NULL`, `required_threshold TEXT NOT NULL`, `evaluated_at TIMESTAMPTZ NOT NULL`
  - `signoff_maker_id UUID NULL`, `signoff_checker_id UUID NULL`, `ca_approval_ref TEXT NULL`, `vapt_report_sha256 TEXT NULL`
- **State-Machine Specification:**
  - **States:** `BLOCKED_AUTO_CHECK -> READY_FOR_SIGN_OFF -> SIGNED_OFF -> REVOKED_BY_REGRESSION`
  - **Transitions & Guards:**
    1. `READY_FOR_SIGN_OFF` cannot be entered manually; requires all automated predicates true (100% verified compliance docs, CA tax flag verified, RazorpayX adapter non-stub, zero open P0 incidents).
    2. `READY_FOR_SIGN_OFF -> SIGNED_OFF`: requires `ADMIN` `Maker != Checker` + MFA step-up `<= 300s`.
    3. Any subsequent regression automatically flips `SIGNED_OFF -> REVOKED_BY_REGRESSION` and freezes new city general-tier launches.
- **Promotion Gate (`-> WIRED`):** Real-time Go/No-Go gate board replacing manual JSON checkboxes, feeding `city_launch_configs`.

---

### 13. Venue Geofence Zones (`B-01` — Wave O Onboarding + Coverage)
- **Current Generic State:** `OnboardingOpsPanel.tsx`, `VenueGeofenceCard.tsx:18-30`, `ProductShellView.tsx:3547`, `server/waveOApi.ts:712-983`, `014_v14_66_wave_o_onboarding.sql:38-59`, `027_v4_08e2_attendance_coverage.sql:52-84`. Stores `venue_label`, `zone_code`, `radius_meters` (50..1000m) and `property_id` **with zero actual gate coordinates or polygon bounds**; UI preview falls back to static city map centers.
- **Depth Pillars Closed:** `P2: QR_GEO`.
- **Target Field & Constraint Specs:** Preserve zero raw worker GPS history while enabling server-side gate evaluation:
  - `centroid_lat_microdeg INTEGER NOT NULL` & `centroid_lng_microdeg INTEGER NOT NULL` (stored encrypted/server-only in `venue_geofence_configs`; never leaked to public worker endpoints)
  - `gate_label TEXT NOT NULL`, `qr_gate_secret_version SMALLINT NOT NULL DEFAULT 1`
  - `accuracy_ceiling_meters INTEGER NOT NULL DEFAULT 100 CHECK (accuracy_ceiling_meters BETWEEN 20 AND 250)`
  - `calibration_status TEXT NOT NULL DEFAULT 'UNVERIFIED' CHECK (calibration_status IN ('UNVERIFIED','CALIBRATED','FLAGGED_DRIFT'))`
  - Attendance evaluation enum persisted on `attendance_events`: `geofence_verdict IN ('IN_BOUNDS','OUT_OF_BOUNDS','UNCERTAIN','UNKNOWN')` (never fabricating `IN_BOUNDS` when `gps_accuracy_m > accuracy_ceiling_meters` or permission denied -> emits `UNCERTAIN` / `UNKNOWN`).
- **State-Machine Specification:**
  - **States:** `DRAFT_ZONE -> CALIBRATED_ACTIVE -> DRIFT_REVIEW -> DEACTIVATED`
  - **Transitions & Guards:**
    1. `DRAFT_ZONE -> CALIBRATED_ACTIVE`: requires test-ping inside `<= radius_meters` with `accuracy <= 50m`.
    2. Check-in evaluation: `distance <= radius_meters && accuracy <= accuracy_ceiling_meters` -> `IN_BOUNDS`; `accuracy > accuracy_ceiling_meters` -> `UNCERTAIN` (allows clock-in with supervisor flag); `gps unavailable` -> `UNKNOWN`; `distance > radius_meters + accuracy` -> `OUT_OF_BOUNDS` (blocks self check-in, routes to Captain Override).
- **Promotion Gate (`-> WIRED`):** Map pin calibration tool for Buyers, server-side Haversine/polygon verdict on `POST /api/v1/assignments/:id/clock`, and honest `UNCERTAIN`/`UNKNOWN` worker/captain UI badges.

---

### 14. Supervisor Muster Sign-Off & Shift Close (Wave B + Offline Recovery)
- **Current Generic State:** `SupervisorSignOffPad.tsx:49-145`, `ProductShellView.tsx:4087`, `BuyerMusterPanel.tsx`, `server/waveBApi.ts:585-760`, `006_v14_52_wave_b.sql:14-67`, `027_v4_08e2_attendance_coverage.sql:86-154`. `SupervisorSignOffPad` computes SHA-256 **strictly in React state** with no backend endpoint; `finance_shift_closes` is append-only (`SUBMITTED | FINANCE_APPROVED | DISPUTED`) and `027` checks `approved_headcount <= verified_completed_count`, **but does not enforce full seat conservation (`worked + no_show + swapped === scheduled`) or lock underlying attendance/assignments**.
- **Depth Pillars Closed:** `P1: APPROVAL`, `P5: MUSTER_LOCK`.
- **Target Field & Constraint Specs:**
  - On `finance_shift_closes`:
    - `scheduled_headcount INT NOT NULL CHECK (scheduled_headcount >= 0)`
    - `worked_count INT NOT NULL CHECK (worked_count >= 0)`
    - `no_show_count INT NOT NULL CHECK (no_show_count >= 0)`
    - `swapped_out_count INT NOT NULL CHECK (swapped_out_count >= 0)`
    - `CONSTRAINT chk_muster_conservation CHECK (worked_count + no_show_count + swapped_out_count = scheduled_headcount)`
    - `supervisor_signoff_sha256 TEXT NOT NULL CHECK (supervisor_signoff_sha256 ~ '^[0-9a-f]{64}$')`
    - `supervisor_user_id UUID NOT NULL`, `checker_user_id UUID NULL`, `CHECK (checker_user_id IS NULL OR checker_user_id <> closed_by_user_id)`
  - On `bookings`: add `muster_status TEXT NOT NULL DEFAULT 'OPEN' CHECK (muster_status IN ('OPEN','RECONCILING','MUSTER_LOCKED','DISPUTED'))`.
- **State-Machine Specification:**
  - **States:** `OPEN -> RECONCILING -> SUBMITTED -> FINANCE_APPROVED (MUSTER_LOCKED) | DISPUTED`
  - **Transitions & Guards:**
    1. `RECONCILING -> SUBMITTED`: server validates every seat `1..scheduled_headcount` has terminal attendance (`CHECKED_OUT`, `NO_SHOW`, or `SWAPPED`), verifies `chk_muster_conservation`, persists `supervisor_signoff_sha256` from `SupervisorSignOffPad`, and sets `bookings.muster_status = 'RECONCILING'`.
    2. `SUBMITTED -> FINANCE_APPROVED`: `ADMIN` only with MFA step-up `<= 300s`, `actorId !== closed_by_user_id`; atomically flips `bookings.muster_status = 'MUSTER_LOCKED'` and sets `assignments.muster_locked = true`, rejecting all future `clock`, `release`, or `swap` writes with `409 MUSTER_LOCKED`.
- **Promotion Gate (`-> WIRED`):** Connect `SupervisorSignOffPad` directly to `POST /api/v1/pilot-ops/shift-closes`, add live `worked + no_show + swapped === scheduled` conservation gauge, and lock mutation buttons when `MUSTER_LOCKED`.

---

### 15. GST Invoicing & Rule 46 Tax Ledger (Wave E Commercial)
- **Current Generic State:** `CommercialOpsPanel.tsx`, `server/waveEApi.ts:627-776`, `server/invoicePdf.ts:56-470`, `server/index.ts:1211-1262`, `009_v14_55_wave_e.sql:22-60`. Immutable `gst_invoices` stores only aggregate `taxable_paise + gst_paise = total_paise` + single `sac_code`. Missing CGST/SGST vs IGST intra/inter-state split, Sec 52 `0.5%` TCS & `§393` `0.1%` TDS fields, and `caApproved` workflow linking DB rows to `invoicePdf.ts`.
- **Depth Pillars Closed:** `P1: APPROVAL`, `P3: GST_TDS`.
- **Target Field & Constraint Specs:**
  - `supplier_state_code CHAR(2) NOT NULL`, `place_of_supply_code CHAR(2) NOT NULL`
  - `cgst_paise BIGINT NOT NULL DEFAULT 0`, `sgst_paise BIGINT NOT NULL DEFAULT 0`, `igst_paise BIGINT NOT NULL DEFAULT 0`
  - `CHECK (cgst_paise + sgst_paise + igst_paise = gst_paise)`
  - `CHECK ((supplier_state_code = place_of_supply_code AND igst_paise = 0 AND cgst_paise = sgst_paise) OR (supplier_state_code <> place_of_supply_code AND cgst_paise = 0 AND sgst_paise = 0))`
  - `sec52_tcs_paise BIGINT NOT NULL DEFAULT 0 CHECK (sec52_tcs_paise >= 0)` (0.5% e-commerce operator TCS where applicable)
  - `sec393_tds_paise BIGINT NOT NULL DEFAULT 0 CHECK (sec393_tds_paise >= 0)` (0.1% TDS withholding)
  - `worker_fee_paise BIGINT NOT NULL DEFAULT 0 CHECK (worker_fee_paise = 0)`
  - `ca_signoff_status TEXT NOT NULL DEFAULT 'DRAFT_PENDING_CA' CHECK (ca_signoff_status IN ('DRAFT_PENDING_CA','CA_APPROVED','VOIDED_BY_CN'))`
  - `ca_checker_user_id UUID NULL`, `ca_approved_at TIMESTAMPTZ NULL`
  - Child `gst_invoice_lines` table for multi-role SAC breakdown (`unit_rate_paise * qty_hours`).
- **State-Machine Specification:**
  - **States:** `DRAFT_PENDING_CA -> CA_APPROVED -> SETTLED | ADJUSTED_WITH_CN`
  - **Transitions & Guards:**
    1. Issuance requires linked `booking.muster_status = 'MUSTER_LOCKED'` (`409 MUSTER_NOT_LOCKED`), computes CGST/SGST vs IGST deterministically in `BigInt` paise using `HALF_EVEN`, and stamps draft PDF (`caApproved: false`).
    2. `DRAFT_PENDING_CA -> CA_APPROVED`: `ADMIN` with CA sign-off privilege + MFA step-up `<= 300s` + `Maker != Checker`; validates 15-char supplier/recipient GSTINs via `invoicePdf.ts:447-453` before unlocking final non-draft PDF export.
- **Promotion Gate (`-> WIRED`):** Tax breakdown drawer (CGST/SGST/IGST, TCS 0.5%, TDS 0.1%, ₹0 worker fee line), Rule 46 serial viewer, and CA Sign-Off unlock button.

---

### 16. GST Credit & Debit Adjustment Notes (Wave E Commercial)
- **Current Generic State:** `CommercialOpsPanel.tsx`, `server/waveEApi.ts:777-946`, `009_v14_55_wave_e.sql:63-93`. Flat `CN | DN` insert with `amount_paise` and 200-char `reason`; lacks taxable vs GST reversal breakdown, cumulative credit-note cap (`SUM(CN) <= invoice.total_paise`), and Maker!=Checker sign-off.
- **Depth Pillars Closed:** `P1: APPROVAL`, `P3: GST_TDS`.
- **Target Field & Constraint Specs:**
  - `taxable_delta_paise BIGINT NOT NULL CHECK (taxable_delta_paise > 0)`
  - `cgst_delta_paise BIGINT NOT NULL DEFAULT 0`, `sgst_delta_paise BIGINT NOT NULL DEFAULT 0`, `igst_delta_paise BIGINT NOT NULL DEFAULT 0`
  - `CHECK (taxable_delta_paise + cgst_delta_paise + sgst_delta_paise + igst_delta_paise = amount_paise)`
  - `dispute_case_id UUID NULL` (links 55/45 dispute recovery credit notes)
  - `maker_user_id UUID NOT NULL`, `checker_user_id UUID NOT NULL`, `CHECK (maker_user_id <> checker_user_id)`
  - `approval_status TEXT NOT NULL DEFAULT 'PROPOSED' CHECK (approval_status IN ('PROPOSED','ISSUED','REJECTED'))`
- **State-Machine Specification:**
  - **States:** `PROPOSED -> ISSUED (immutable FY Rule 46 CN/DN serial assigned) | REJECTED`
  - **Transitions & Guards:**
    1. `PROPOSED -> ISSUED`: locks parent `gst_invoices` row (`FOR UPDATE`), asserts `note_kind <> 'CN' OR (existing_cn_sum + amount_paise <= invoice.total_paise)` (`422 CREDIT_EXCEEDS_INVOICE`), assigns monotonic `gst_serial_counters` (`CN`/`DN`), and requires `Maker != Checker` + MFA step-up `<= 300s`.
- **Promotion Gate (`-> WIRED`):** Invoice-linked Credit/Debit Note modal auto-splitting taxable + GST proportionally, displaying remaining creditable balance, and requiring two-person approval.

---

### 17. Booking Corrections & Headcount Amendments (`B8` — Wave P Core Loop)
- **Current Generic State:** `CoreOpsPanel.tsx`, `server/wavePApi.ts:905-1189`, `015_v14_67_wave_p_core_loop.sql:49-80`. Stores untyped `proposed_value TEXT` (`HEADCOUNT | SHIFT_TIME | ROLE_CODE | TITLE`) with Maker!=Checker approval, **but `APPROVED` does not propagate changes to `bookings`, `shift_quotes`, or `worker_shift_assignments`**.
- **Depth Pillars Closed:** `P1: APPROVAL`, `P4: STANDBY`.
- **Target Field & Constraint Specs:**
  - Replace free-text `proposed_value` with typed fields: `proposed_headcount INT NULL`, `proposed_shift_start TIMESTAMPTZ NULL`, `proposed_shift_end TIMESTAMPTZ NULL`, `proposed_role_code TEXT NULL`, `prior_snapshot_json JSONB NOT NULL`
  - `expected_booking_version INT NOT NULL CHECK (expected_booking_version >= 1)`
  - `propagated_at TIMESTAMPTZ NULL`
- **State-Machine Specification:**
  - **States:** `SUBMITTED -> APPROVED_AND_PROPAGATED | REJECTED | CONFLICT_STALE`
  - **Transitions & Guards:**
    1. `SUBMITTED -> APPROVED_AND_PROPAGATED`: inside one PG16 tx locks `booking_corrections` and `bookings`; verifies `Maker != Checker`, `bookings.muster_status = 'OPEN'` (`409 MUSTER_LOCKED`), and `bookings.row_version = expected_booking_version` (`409 VERSION_CONFLICT`).
    2. For `HEADCOUNT` reduction: rejects if `proposed_headcount < active_assignments_count` (`409 ASSIGNMENTS_EXCEED_NEW_HEADCOUNT`); for increase: emits **Standby Auto-Fallback** wave if shift starts within 12h.
    3. For `SHIFT_TIME`: re-validates PG16 GiST shift overlaps across all active assignments before committing.
- **Promotion Gate (`-> WIRED`):** Structured typed diff UI ("Current: 12 stewards -> Proposed: 15 stewards"), conflict check preview, and atomic booking mutation upon approval.

---

### 18. Overtime & Meal-Break Exceptions (`B7` — Wave P Core Loop)
- **Current Generic State:** `CoreOpsPanel.tsx`, `server/wavePApi.ts:662-904`, `015_v14_67_wave_p_core_loop.sql:15-46`. Booking-level aggregate `extra_minutes` (1..480) and `break_minutes` (0..120) with no link to specific workers' actual `CHECK_OUT` timestamps, no payout calculation, and `403` blocked for `WORKER`.
- **Depth Pillars Closed:** `P1: APPROVAL`, `P3: GST_TDS`, `P5: MUSTER_LOCK`.
- **Target Field & Constraint Specs:**
  - `assignment_id UUID NOT NULL` (composite FK `(tenant_id, booking_id, assignment_id)` -> `assignments`)
  - `clock_verified_extra_minutes INT NULL` (server-computed `GREATEST(0, EXTRACT(EPOCH FROM (actual_check_out - scheduled_shift_end))/60)`)
  - `overtime_rate_multiplier_bps INT NOT NULL DEFAULT 15000 CHECK (overtime_rate_multiplier_bps BETWEEN 10000 AND 20000)` (1.0x–2.0x)
  - `worker_overtime_payout_paise BIGINT NOT NULL CHECK (worker_overtime_payout_paise >= 0)`
  - `worker_fee_paise BIGINT NOT NULL DEFAULT 0 CHECK (worker_fee_paise = 0)`
  - `gst_on_ot_paise BIGINT NOT NULL CHECK (gst_on_ot_paise >= 0)`
- **State-Machine Specification:**
  - **States:** `SUBMITTED -> BUYER_APPROVED -> INCLUDED_IN_MUSTER | REJECTED`
  - **Transitions & Guards:**
    1. `INSERT (SUBMITTED)`: blocked if `booking.muster_status = 'MUSTER_LOCKED'` (`409 MUSTER_LOCKED`); caps `extra_minutes <= clock_verified_extra_minutes + 15` whenever `CHECK_OUT` exists.
    2. `SUBMITTED -> BUYER_APPROVED`: requires `Maker != Checker` and buyer delegate `APPROVE_OVERTIME` ceiling check (`Panel #06`); feeds approved `worker_overtime_payout_paise` into Shift Close (`#14`) and GST Invoice (`#15`).
    3. Allow `WORKER` read-only `GET` scoped to `assignment.worker_user_id = actorId` so workers transparently verify ₹0-fee OT earnings.
- **Promotion Gate (`-> WIRED`):** Per-worker OT claim table showing clock-out variance, 1.5x OT payout in ₹ with ₹0 fee, and transparent Worker shift-summary visibility.

---

### 19. Shift Schedules & Worker Availability Grid (Scheduling V4-08E.1)
- **Current Generic State:** `ScheduleCalendarPanel.tsx:35-165`, `server/schedulingApi.ts:5-10`, `026_v4_08e1_scheduling.sql`. Supports calendar listing and booking-level schedule-change requests, but lacks per-worker shift availability windows (`worker.schedule.availability`), rest-gap enforcement, and standby readiness syncing.
- **Depth Pillars Closed:** `P4: STANDBY`.
- **Target Field & Constraint Specs:** New `worker_availability_windows` table:
  - `id UUID`, `tenant_id UUID`, `worker_user_id UUID`
  - `window_start TIMESTAMPTZ NOT NULL`, `window_end TIMESTAMPTZ NOT NULL CHECK (window_end > window_start)`
  - `preferred_zone_codes TEXT[] NOT NULL`, `min_rest_gap_minutes INT NOT NULL DEFAULT 480 CHECK (min_rest_gap_minutes BETWEEN 360 AND 720)` (8h statutory banquet rest gap)
  - `status TEXT NOT NULL CHECK (status IN ('AVAILABLE','BUSY_ASSIGNED','STANDBY_HOLD','UNAVAILABLE'))`
  - PG16 GiST exclusion blocking overlapping `AVAILABLE` + `UNAVAILABLE` blocks.
- **State-Machine Specification:**
  - **States:** `AVAILABLE -> STANDBY_HOLD (auto-locked during fallback wave) -> BUSY_ASSIGNED | UNAVAILABLE`
  - **Transitions & Guards:**
    1. Assignment or standby dispatch checks `min_rest_gap_minutes` against prior `worker_shift_assignments.shift_end` and next `shift_start`, raising soft/hard `409 REST_GAP_VIOLATION` if < 6h.
    2. `ScheduleCalendarPanel` conflict detector highlights overlapping shifts and auto-offers eligible `AVAILABLE` standby workers.
- **Promotion Gate (`-> WIRED`):** Weekly worker availability toggle grid (`worker.schedule.availability`), 8h rest-gap indicator, and synced calendar reschedule validation.

---

### 20. Dispute Case Intake & 55/45 Recovery SLA (`D1..D5` — Wave I)
- **Current Generic State:** `DisputesOpsPanel.tsx`, `server/waveIApi.ts:493-928`, `013_v14_60_wave_i_disputes.sql:14-78`. Enforces `recovery_split_buyer_pct = 55`, `recovery_split_agency_pct = 45`, `worker_fee_deduction_paise = 0`, and stores `sla_due_at`, **but lacks automated SLA escalation, payout-hold locking, and financial CN generation on resolution**.
- **Depth Pillars Closed:** `P1: APPROVAL`, `P3: GST_TDS`, `P5: MUSTER_LOCK`.
- **Target Field & Constraint Specs:**
  - `settlement_outcome TEXT NULL CHECK (settlement_outcome IN ('BUYER_55_45_SPLIT','FULL_AGENCY_FAULT','DISMISSED_NO_DEDUCTION','SETTLED_CREDIT_NOTE'))`
  - `approved_recovery_paise BIGINT NULL CHECK (approved_recovery_paise IS NULL OR approved_recovery_paise <= claimed_paise)`
  - `holds_agency_payout BOOLEAN NOT NULL DEFAULT true` (auto-holds settlement on booking while `status <> 'CLOSED'`)
  - `linked_credit_note_id UUID NULL` (FK `gst_adjustment_notes`)
  - `escalated_at TIMESTAMPTZ NULL`, `closed_by_user_id UUID NULL`, `CHECK (closed_by_user_id IS NULL OR closed_by_user_id <> opened_by_user_id)`
- **State-Machine Specification:**
  - **States:** `OPEN -> UNDER_REVIEW -> ARBITRATION (auto on sla_due_at breach) -> CLOSED`
  - **Transitions & Guards:**
    1. `OPEN -> UNDER_REVIEW`: requires `evidence_sha256` attachment; sets `holds_agency_payout = true` and marks `bookings.muster_status = 'DISPUTED'`.
    2. `UNDER_REVIEW -> ARBITRATION`: triggered automatically when `now() > sla_due_at` (72h SLA) or escalated by `BUYER`/`AGENCY`.
    3. `ARBITRATION | UNDER_REVIEW -> CLOSED`: `ADMIN` only with MFA step-up `<= 300s` + `actorId !== opened_by_user_id`; computes `BigInt` 55/45 split (`buyer + agency === approved_recovery_paise`, `worker_fee_deduction_paise = 0`), optionally proposes linked GST CN (`Panel #16`), and releases payout hold.
- **Promotion Gate (`-> WIRED`):** Live SLA countdown badge ("Breached" / "18h left"), Payout Hold lock chip, and 1-click CN generation upon arbitration close.

---

### 21. Worker Zero-Fee Fairness Appeals (`W-09` — Wave I)
- **Current Generic State:** `DisputesOpsPanel.tsx`, `server/waveIApi.ts:929-1110`, `013_v14_60_wave_i_disputes.sql:81-106`. `PATCH /api/v1/disputes/appeals/:id` is strictly `ADMIN`-only (`waveIApi.ts:1058`), workers cannot attach post-submission evidence hashes, and `UPHELD` resolution writes only a text `resolution_note` without restoring worker reliability/no-show flags.
- **Depth Pillars Closed:** `P1: APPROVAL`, `P5: MUSTER_LOCK`.
- **Target Field & Constraint Specs:**
  - `evidence_sha256 TEXT NULL CHECK (evidence_sha256 IS NULL OR evidence_sha256 ~ '^[0-9a-f]{64}$')`
  - `disputed_attendance_event_id UUID NULL`
  - `reliability_penalty_reversed BOOLEAN NOT NULL DEFAULT false`
  - `sla_due_at TIMESTAMPTZ NOT NULL` (48h worker appeal SLA)
  - `reviewer_user_id UUID NULL`, `CHECK (reviewer_user_id IS NULL OR reviewer_user_id <> worker_user_id)`
  - Append-only `worker_appeal_events` child timeline table.
- **State-Machine Specification:**
  - **States:** `SUBMITTED -> EVIDENCE_ADDED -> UNDER_REVIEW -> UPHELD (AUTO_RESTORE_SCORE) | DISMISSED`
  - **Transitions & Guards:**
    1. `SUBMITTED -> EVIDENCE_ADDED`: `WORKER` owner only while `status IN ('SUBMITTED','UNDER_REVIEW')`; appends evidence hash to `worker_appeal_events`.
    2. `UNDER_REVIEW -> UPHELD`: `ADMIN` only (`reviewer_user_id <> worker_user_id`); inside the same transaction reverses linked `NO_SHOW_FLAG` / reliability penalty (`reliability_penalty_reversed = true`) and records immutable audit event with `₹0` deduction guarantee.
- **Promotion Gate (`-> WIRED`):** Worker timeline stepper, post-submit evidence uploader (client SHA-256), and verified reliability-score restoration badge on `UPHELD`.

---

### 22. DPDP Export & Erasure Governance Queue (`L1/L2` — Wave F)
- **Current Generic State:** `GovernanceOpsPanel.tsx`, `server/waveFApi.ts:512-741`, `server/waveSApi.ts:1130`, `010_v14_56_wave_f.sql:13-68`. Tracks `REQUESTED -> VERIFIED -> BLOCKED_LEGAL_HOLD | BLOCKED_RETENTION | COMPLETED | REJECTED`, **but** export bundle endpoints return counts with `automatedExportPending: true` (`waveSApi.ts:1130`) and `COMPLETED` does not execute deterministic PII tombstoning across tables.
- **Depth Pillars Closed:** `P1: APPROVAL`.
- **Target Field & Constraint Specs:**
  - `export_manifest_sha256 TEXT NULL CHECK (export_manifest_sha256 ~ '^[0-9a-f]{64}$')`
  - `erasure_dry_run_summary JSONB NULL` (counts of redactable rows vs retained statutory rows)
  - `retention_exempt_tables TEXT[] NOT NULL DEFAULT ARRAY['gst_invoices','gst_adjustment_notes','marketplace_audit_log','dpdp_request_outcomes']` (8-year GST Rule & statutory logs)
  - `maker_user_id UUID NULL`, `checker_user_id UUID NULL`, `CHECK (maker_user_id IS NULL OR checker_user_id IS NULL OR maker_user_id <> checker_user_id)`
  - `sla_due_at TIMESTAMPTZ NOT NULL` (DPDP Rule 14 statutory window)
- **State-Machine Specification:**
  - **States:** `REQUESTED -> VERIFIED -> DRY_RUN_READY -> BLOCKED_LEGAL_HOLD | BLOCKED_RETENTION | COMPLETED | REJECTED`
  - **Transitions & Guards:**
    1. `VERIFIED -> DRY_RUN_READY`: computes exact redactable vs GST-8y/active-dispute-held counts.
    2. `DRY_RUN_READY -> COMPLETED`: for `EXPORT`, generates signed JSON export bundle + persists `export_manifest_sha256`; for `ERASURE`, blocks if `legal_hold = true` or active booking/dispute exists (`BLOCKED_LEGAL_HOLD`), requires `ADMIN` `Maker != Checker` + MFA step-up `<= 300s`, and runs deterministic tombstoning (`[ERASED-DPDP-<hash8>]`) on non-statutory profile fields while leaving GST/audit ledgers intact.
- **Promotion Gate (`-> WIRED`):** Dry-Run impact preview modal, downloadable SHA-256-verified Rule 14 export archive, and MFA-gated irreversible erasure confirmation.

---

### 23. Notification Outbox & Quiet-Hours Dispatcher (Wave F Governance)
- **Current Generic State:** `GovernanceOpsPanel.tsx`, `server/waveFApi.ts:742-1146`, `010_v14_56_wave_f.sql:71-115`. Provides localized `en|te|hi` templates and `PENDING -> CLAIMED -> SENT|FAILED|CANCELLED` outbox queue, **but lacks IST quiet hours (`21:00–09:00 IST`), DLT template IDs, and DLQ triage**.
- **Depth Pillars Closed:** `P1: APPROVAL`, `P4: STANDBY`.
- **Target Field & Constraint Specs:**
  - `notification_templates`: expand `locale IN ('en','te','hi','ta','kn')`; add `dlt_template_id TEXT NULL`, `whatsapp_template_name TEXT NULL`, `urgency_tier TEXT NOT NULL DEFAULT 'STANDARD' CHECK (urgency_tier IN ('STANDARD','URGENT_STANDBY','SOS_SAFETY'))`
  - `notification_outbox`: add `channel TEXT NOT NULL CHECK (channel IN ('WHATSAPP_CLOUD','SMS_DLT','EMAIL_SMTP','IN_APP'))`, `not_before_at TIMESTAMPTZ NOT NULL DEFAULT now()`, `quiet_hours_deferred BOOLEAN NOT NULL DEFAULT false`, `dlq_reason_code TEXT NULL`.
- **State-Machine Specification:**
  - **States:** `PENDING -> DEFERRED_QUIET_HOURS -> CLAIMED -> SENT | FAILED (DLQ) | CANCELLED`
  - **Transitions & Guards:**
    1. Enqueue / Claim check: compute local time in `Asia/Kolkata`; if `21:00 <= istHour || istHour < 09:00` AND `urgency_tier = 'STANDARD'`, auto-set `not_before_at` to next `09:00 IST` and `quiet_hours_deferred = true` (never sending non-urgent marketing/alerts at night).
    2. `CLAIMED -> FAILED`: after `attempts >= max_attempts`, moves to DLQ with sanitized error code (zero PII/tokens in `dlq_reason_code`) and allows `ADMIN` 1-click requeue.
- **Promotion Gate (`-> WIRED`):** Live IST quiet-hours indicator, DLT/WhatsApp template ID validator, and DLQ retry console.

---

### 24. Team Lead Rotation, Attestations & Appreciation Bonus (Wave X)
- **Current Generic State:** `TeamLeadOpsPanel.tsx:30-145`, `server/waveXApi.ts:922-933`. Tracks captain rotations, advisory attestations, and flat appreciation bonuses, but lacks pre-shift briefing gates, `T-30m` missed check-in backup promotion, and structured escalation threading.
- **Depth Pillars Closed:** `P2: QR_GEO`, `P4: STANDBY`, `P5: MUSTER_LOCK`.
- **Target Field & Constraint Specs:**
  - `primary_captain_assignment_id UUID NOT NULL`, `backup_captain_assignment_id UUID NULL`
  - `briefing_completed_at TIMESTAMPTZ NULL`, `briefing_geofence_verdict TEXT CHECK (briefing_geofence_verdict IN ('IN_BOUNDS','OUT_OF_BOUNDS','UNCERTAIN','UNKNOWN'))`
  - `bonus_paise BIGINT NOT NULL DEFAULT 0 CHECK (bonus_paise >= 0)`, `worker_fee_paise BIGINT NOT NULL DEFAULT 0 CHECK (worker_fee_paise = 0)`, `bonus_approved_by_buyer_id UUID NULL`
  - `rotation_status TEXT NOT NULL CHECK (rotation_status IN ('ASSIGNED','BRIEFED_ON_SITE','PROMOTED_BACKUP','COMPLETED','NO_SHOW_ESCALATED'))`
- **State-Machine Specification:**
  - **States:** `ASSIGNED -> BRIEFED_ON_SITE -> COMPLETED | PROMOTED_BACKUP | NO_SHOW_ESCALATED`
  - **Transitions & Guards:**
    1. `ASSIGNED -> BRIEFED_ON_SITE`: requires primary captain QR check-in + safety briefing ack.
    2. `ASSIGNED -> PROMOTED_BACKUP`: triggers automatically at `shift_start - 30 min` if primary captain has not checked in, promoting `backup_captain_assignment_id` and firing urgent notification.
    3. Bonus issuance requires `BUYER` approval (`Maker != Checker`), strictly `worker_fee_paise = 0`, and attaches to Shift Close (`#14`).
- **Promotion Gate (`-> WIRED`):** Captain pre-shift briefing checklist, `T-30m` backup promotion countdown, and zero-fee bonus approval drawer.

---

### 25. Worker Onboarding, Masked KYC & Multilingual Profile (`W-05`, `W-00` — Waves A/O/R)
- **Current Generic State:** `OnboardingOpsPanel.tsx`, `WorkerKycPanel.tsx:19-206`, `WorkerTrustPanel.tsx:45-693`, `server/pilotOpsApi.ts:681-850`, `server/waveOApi.ts:469-711,1159-1250`, `014_v14_66_wave_o_onboarding.sql:15-93`. `onboarding_profiles` allows only `BUYER | AGENCY` (`403` for `WORKER`); `user_locale_preferences` restricts `locale IN ('en','te','hi')` (missing `ta`/`kn`); `WorkerTrustPanel` `incidents` tab is read-only without a submit form; and `WorkerKycPanel` stores masked last-4 + expiry without bank/UPI penny-drop verification state.
- **Depth Pillars Closed:** `P1: APPROVAL`, `P3: GST_TDS`.
- **Target Field & Constraint Specs:**
  - Extend `user_locale_preferences.locale CHECK (locale IN ('en','te','hi','ta','kn'))` (matches Tamil/Kannada hospitality workforce & i18n coverage).
  - Add `worker_payout_kyc_profiles` (zero raw PAN/Aadhaar/account numbers — tokenized beneficiary ID + masked last-4 only):
    - `penny_drop_status TEXT NOT NULL DEFAULT 'NOT_STARTED' CHECK (penny_drop_status IN ('NOT_STARTED','INITIATED','VERIFIED','NAME_MISMATCH_REVIEW','FAILED'))`
    - `bank_account_last4 TEXT NULL CHECK (bank_account_last4 ~ '^[0-9]{4}$')`
    - `upi_handle_masked TEXT NULL`, `razorpayx_contact_ref TEXT NULL`, `beneficiary_match_score SMALLINT NULL CHECK (beneficiary_match_score BETWEEN 0 AND 100)`
    - `direct_dbt_only BOOLEAN NOT NULL DEFAULT true CHECK (direct_dbt_only = true)`, `worker_fee_paise INT NOT NULL DEFAULT 0 CHECK (worker_fee_paise = 0)`
  - Add `worker.incident.report` creation endpoint/form inside `WorkerTrustPanel` (`incidents` tab).
- **State-Machine Specification:**
  - **Penny-Drop KYC Machine:** `NOT_STARTED -> INITIATED -> VERIFIED | NAME_MISMATCH_REVIEW -> (ADMIN Maker!=Checker) VERIFIED | FAILED`
  - **Transitions & Guards:**
    1. `INITIATED -> VERIFIED`: automated penny-drop webhook returns `match_score >= 85`.
    2. `INITIATED -> NAME_MISMATCH_REVIEW`: `60 <= match_score < 85` routes to `ADMIN` manual review (`Maker != Checker`, MFA step-up `<= 300s`).
    3. Direct DBT payout dispatch blocks any worker whose `penny_drop_status <> 'VERIFIED'` or masked ID doc status is `HARD_BLOCK`.
- **Promotion Gate (`-> WIRED`):** 5-language selector (`en/te/hi/ta/kn`), Penny-Drop status stepper with honest Name-Mismatch fallback, in-panel Incident submission form, and ₹0-fee Direct DBT badge.

---

## Summary Checklist Before Batch Promotion (`INTEGRATION_PENDING -> WIRED`)
- [ ] **P1 (Approval):** Every state-changing admin/finance/compliance action enforces `Maker != Checker` in PostgreSQL `CHECK` constraints and `ADMIN` MFA step-up age `<= 300s`.
- [ ] **P2 (QR & Geofence):** Zero raw client GPS coordinates stored in IndexedDB or exposed in worker APIs; `UNKNOWN` and `UNCERTAIN` never coerce to `IN_BOUNDS`; 15-minute `v3` QR tokens consume single-use `jti` nonces.
- [ ] **P3 (GST / TDS / ₹0 Worker Fee):** All monetary columns remain `BIGINT` paise; `worker_fee_paise = 0` holds across quotes, overtime, disputes, bonuses, and DBT payouts; `caApproved === true` gates final Rule 46 PDF generation.
- [ ] **P4 (Standby Auto-Fallback):** Shortfall cascade uses `SWAP_LOCK_ORDER` + GiST overlap guard + explicit worker consent TTL (`expires_at`).
- [ ] **P5 (Muster Lock):** `worked + no_show + swapped === scheduled` enforced at shift close; `FINANCE_APPROVED` freezes assignments and attendance events atomically.
