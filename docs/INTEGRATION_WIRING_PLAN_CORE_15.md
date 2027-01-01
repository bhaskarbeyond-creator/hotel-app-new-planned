# AtithiOps V4 — Core 15 Integration Wiring Plan

> **Audit Basis**: Direct inspection of the live workspace files (`server/*.ts`, `db/migrations/*.sql`, `src/navigation/manifest.ts`, `package.json`, `docs/GUARD_WIRING_INTEGRATION_GUIDE.md`).  
> **Non-Negotiable Invariants**: Pan-India INR `BigInt` paise ONLY; zero worker fees (`worker_fee_paise === 0`); 4 roles ONLY (`ADMIN | BUYER | AGENCY | WORKER` — strip legacy `SYSTEM`); `app_runtime` least-privilege PG16 role (`ENABLE + FORCE ROW LEVEL SECURITY` on every tenant-scoped table, zero `DELETE`/`TRUNCATE` on immutable ledgers); strict ISO-8601 UTC timestamps; zero raw Aadhaar/PAN/bank account/IFSC/GPS/secrets in logs or error envelopes.

---

## 0. Honest Workspace Existence Matrix

Before wiring any route or migration, every module, file, and PG16 table named in planning docs must be reconciled against what **actually exists** in this workspace snapshot:

### A. Prompt-Named Files: Present vs Absent
| Named Path | Workspace Status | Real Equivalent / Observed Notes |
| --- | --- | --- |
| `server/index.ts` | **EXISTS** (`1..2635`) | HTTP server entry (`createServer`), webhooks, QR mint/verify/redeem, payout claim, router mounting (`:567-841`). |
| `server/productApi.ts` | **EXISTS** (`1..4329`) | Auth login/logout/session (`:2913-3170`), `authenticateProductRequest` (`:3114`), assignment gate-token & clock (`:4003-4155`), legacy disputes (`:4218-4275`). |
| `src/navigation/manifest.ts` | **EXISTS** (`1..862`) | 51 modules / 288 destinations (`ADMIN` 70, `BUYER` 68, `AGENCY` 69, `WORKER` 48, `PUBLIC` 33); mixes `wired(...)` and `planned(...)` (`capabilityStatus: 'PLANNED_BACKEND'`). |
| `server/waveCE2eApi.ts` | **DOES NOT EXIST** | Only `server/waveCApi.ts` exists (`/api/v1/marketplace/*`). |
| `server/waveCBatch2Api.ts` | **DOES NOT EXIST** | Not present in `/server`. Marketplace handlers live in `server/waveCApi.ts`. |
| `server/stubGapPackAApi.ts` | **DOES NOT EXIST** | Not present in `/server`. |
| `server/stubGapPackBApi.ts` | **DOES NOT EXIST** | Not present in `/server`. Venue geofences live in `server/waveOApi.ts:713-982` (`venue_geofence_configs`). |

### B. Real Route Modules Wired in `server/index.ts:567-841`
`waveBApi.ts`, `pilotOpsApi.ts`, `waveCApi.ts`, `waveDApi.ts`, `waveEApi.ts`, `waveFApi.ts`, `opsEngineApi.ts`, `waveIApi.ts`, `waveJApi.ts`, `waveKApi.ts`, `waveLApi.ts`, `waveMApi.ts`, `waveNApi.ts`, `waveOApi.ts`, `wavePApi.ts`, `waveQApi.ts`, `waveRApi.ts`, `waveSApi.ts`, `waveUApi.ts`, `waveXApi.ts`, `schedulingApi.ts`, `attendanceCoverageApi.ts`, `standbyReplacementApi.ts`, `unifiedApprovalsApi.ts`, `safetySosApi.ts`, `standbyCalloutsApi.ts`.

### C. Standalone `server/v4*.ts` Modules & Missing Domain Pieces
All `server/v4*.ts` modules listed below **EXIST** on disk, pass unit tests, and currently have **zero runtime imports** outside `server/*.test.ts` (confirmed via `grep` across `server/`):
- **Present (`v4*.ts`, unwired at runtime)**: `v4RuntimeGuardMiddleware.ts`, `v4KeyRingManager.ts`, `v4TenantQuotaEnforcer.ts`, `v4WebhookRetryPolicy.ts`, `v4IdempotencyReserveGuard.ts`, `v4MultiCityTaxZoneResolver.ts`, `v4GstInvoiceNumberingGuard.ts`, `v4TdsSection194cCalc.ts`, `v4EpfoEsicStatutoryCalc.ts`, `v4ShiftCheckinGeofenceGuard.ts`, `v4VenueGeometryValidator.ts`, `v4DpdpDsarWorkflowGuard.ts`, `v4DataRetentionPurgeCli.ts`, `v4ShiftReplacementSlaGuard.ts`, `v4MultiPropertyRbacMatrix.ts`, `v4PayoutReconciliationAlertRules.ts`, `v4NotificationPreferenceGuard.ts`.
- **DOES NOT EXIST anywhere in workspace (must be authored + migrated)**:
  1. **Minimum Wage guard module & PG16 schedule** (`v4MinimumWageGuard.ts` does not exist; `state_minimum_wage_schedules` table does not exist).
  2. **Banquet Meal / Break / Inter-Shift Turnaround rule guard** (`schedulingApi.ts` only checks strict overlap via PG16 GiST exclusion; no rest turnaround buffer or meal slot ledger exists).
  3. **Offline Sync Queue batch flush route & table** (`waveRApi.ts:570-581` only returns static `OFFLINE_QUEUE_POLICY` metadata; no `POST /api/v1/offline-sync/flush` or `offline_sync_queue` table exists).
  4. **Statutory return export routes** (`waveJApi.ts:251-258` lacks GSTR-1 JSON, TDS Form 26Q, EPFO ECR, and ESIC challan export endpoints).
  5. **Buyer Credit Limit ledger & booking/quote hold check** (`waveEApi.ts:969-1225` `service_credit_ledger` is strictly prepaid `CLOSED_SYSTEM_NON_CASH`, not credit limits).
  6. **PG16 Tables absent from `db/migrations/001..033k`**: `api_keys`, `tenant_quota_buckets`, `quota_reservations`, `idempotency_reservations`, `tds_194c_deductions`, `tds_vendor_fy_aggregates`, `statutory_pf_esic_entries`, `state_minimum_wage_schedules`, `offline_sync_queue`, `shift_meal_break_logs`, `buyer_credit_limits`, `user_property_memberships`, `retention_purge_runs`.
  7. **Active Migration Hold Found**: `server/waveEApi.ts:790-798` intentionally short-circuits every `POST /api/v1/commercial/adjustment-notes` request with `503 FEATURE_HELD_PENDING_035` before reaching the handler body at `:862-960`.

---

## 1. Cluster A — Runtime Guards, Session, API Keys, Rate Limits, Webhook Outbox & Inbound Deduper

| # | Concern | `v4*` Module & Exports | Exact Target File(s) & Line Ranges | HTTP Errors | PG16 Status (`Exists` vs `Needs Migration`) | Regression Tests |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | HTTP Runtime Guards | `server/v4RuntimeGuardMiddleware.ts` (`applyV4RuntimeGuards`, `readGuardedJsonBody`, `sendGuardedError`, `sendFailClosedServerError`) | `server/index.ts:502-527` (`http.createServer` handler; also cleanup `'SYSTEM'` role at `server/index.ts:955,2124,2268`, `server/auth.ts:5,16`, `server/pgRepositories.ts:497,568`) | `400`, `403`, `405`, `413`, `431`, `500`, `503` | None required (preserves raw stream for HMAC webhooks) | `v4RuntimeGuardMiddleware.test.ts`, `server.test.ts` |
| 2 | Session / Idle / MFA | `server/adminMfa.ts`, `server/cookieSession.ts` (already exists; harden idle + tenant check) | `server/productApi.ts:2913-3170` (`/auth/login`, `/logout`, `/session`, `authenticateProductRequest`), `server/waveUApi.ts:321-357` | `401`, `403`, `405`, `415`, `429`, `503` | **EXISTS**: `sessions` (`033`), `cookie_sessions` (`023`), `admin_mfa`, `admin_mfa_sessions`, `admin_step_up_grants` (`024`) | `cookieSession.test.ts`, `adminMfa.test.ts`, `sessionOutboxHardening.test.ts` |
| 3 | API Keys & Key Ring | `server/v4KeyRingManager.ts` (`createKeyRing`, `createKeyRingFromEnv`) | `server/index.ts:452-463`, `server/index.ts:1493-1575` (QR & session verification) + new B2B middleware | `401`, `403`, `405`, `503` | **MISSING**: `atithi_product_v1.api_keys` (prefix, SHA-256 digest, scopes, status, expires_at, revoked_at) | `v4KeyRingManager.test.ts`, `securityProviderPipelineMigration.test.ts` |
| 4 | Rate Limit & Tenant Quotas | `server/v4TenantQuotaEnforcer.ts` (`createTenantQuotaEnforcer`, `assertValidTenantId`) | `server/index.ts:469,474-496,1043-1055` (`whatsappSendRateBuckets`), `server/productApi.ts:2954-2967` (`checkLoginRateLimit`), `server/waveFApi.ts:859` | `401`, `403`, `409`, `422`, `429`, `503` | **MISSING**: `atithi_product_v1.tenant_quota_buckets`, `atithi_product_v1.quota_reservations` | `v4TenantQuotaEnforcer.test.ts`, `whatsapp.test.ts` |
| 5 | Webhook Outbox & Retry | `server/v4WebhookRetryPolicy.ts` (`evaluateWebhookDeliveryTransition`, `computeDeterministicBackoff`, `signTimestampedWebhookPayload`) | `server/waveFApi.ts:859-1153` (`/governance/outbox`, `/outbox/claim`, `/outbox/dead-letter`), `server/waveJApi.ts:464-562`, `server/index.ts:2261-2300` | `401`, `403`, `405`, `409`, `503` | **EXISTS**: `notification_outbox` (`010` + `033`), `atithi_v14.payout_outbox` | `v4WebhookRetryPolicy.test.ts`, `sessionOutboxHardening.test.ts`, `waveF.test.ts`, `waveJ.test.ts` |
| 6 | Inbound Deduper & Idempotency | `server/v4IdempotencyReserveGuard.ts` (`handleHttpIdempotency`, `createPgIdempotencyStore`), `server/webhooks.ts:133-371` | `server/index.ts:875-945` (`whatsapp/webhook` 503 stub), `server/index.ts:1104-1170` (`razorpay/payments/webhook` 503 stub), `server/index.ts:1330-1490` (`/api/webhooks/razorpay`) | `400`/`422`, `401`, `403`, `405`, `409`, `503` | **EXISTS**: `provider_webhook_events`, `provider_webhook_attempts` (`033:135-240`); **MISSING**: `idempotency_reservations` | `v4IdempotencyReserveGuard.test.ts`, `razorpayPayments.test.ts`, `whatsapp.test.ts`, `securityProviderPipelineMigration.test.ts` |

### Exact Wiring Specifications (Cluster A)

1. **Runtime Guards (`server/index.ts:502-527`)**
   - **Existing Code Gap**: `server/index.ts:505-506` creates `reqId = crypto.randomUUID()` inline and skips `applyV4RuntimeGuards` (already documented in `docs/GUARD_WIRING_INTEGRATION_GUIDE.md:10-20`). Legacy `'SYSTEM'` role appears in `server/index.ts:955, 2124, 2268`, `server/auth.ts:5, 16`, and `server/pgRepositories.ts:497, 568`.
   - **Wire Action**: Call `if (!applyV4RuntimeGuards(req, res)) return;` on line 503 before dispatch; use `readGuardedJsonBody(req, res)` inside JSON-only routes while leaving raw-body HMAC routes (`:882`, `:1111`, `:1333`) untouched; replace `'SYSTEM'` role checks with `'ADMIN'`.
   - **HTTP Errors**: `400` (`INVALID_REQUEST` / `MALFORMED_JSON`), `413` (`PAYLOAD_TOO_LARGE`), `431` (`HEADERS_TOO_LARGE`), `403` (`FORBIDDEN` when role != 4-role enum), `405` (`METHOD_NOT_ALLOWED`), `503` (`DB_UNAVAILABLE` fail-closed).

2. **Session, Idle Timeout & MFA (`server/productApi.ts:2913-3170`, `server/waveUApi.ts:321-357`)**
   - **Existing Code**: `authenticateProductRequest` (`productApi.ts:3114`) resolves sessions against `atithi_product_v1.sessions` (`033_v4_08s5_s6_security_provider_pipeline.sql:25-76` with `last_seen_at`, `idle_expires_at`). `admin_mfa_sessions` & `admin_step_up_grants` (`024_v4_08a3_mfa_step_up.sql:17-155`, 5-min TTL `chk_admin_step_up_grants_ttl`) exist.
   - **Wire Action**: Enforce idle-window slide/expiry from `sessions.idle_expires_at` (`401 SESSION_IDLE_TIMEOUT`), ensure `admin_step_up_grants` JTI single-use consumption inside sensitive endpoints (`waveEApi.ts` credit notes, `waveJApi.ts` statutory exports, `waveFApi.ts` DSAR terminal erasure), and enforce tenant suspension check (see Cluster D #19).
   - **HTTP Errors**: `401` (`UNAUTHORIZED`, `SESSION_IDLE_TIMEOUT`, `SESSION_EXPIRED`), `403` (`ORIGIN_FORBIDDEN`, `MFA_STEP_UP_REQUIRED`), `405`, `429` (`RATE_LIMITED`), `503` (`AUTH_NOT_CONFIGURED`).

3. **API Keys & Key Ring Rotation (`server/index.ts:452-463, 1493-1575`)**
   - **Existing Code Gap**: Single static strings (`internalApiToken`, `qrSigningSecret`, `sessionSecret`) are read at startup; zero key-ring overlap (`ACTIVE` + `VERIFY_ONLY`) or per-tenant B2B API keys exist.
   - **Wire Action**: Initialize `createKeyRingFromEnv` for `QR_SIGNING_KEYS` / `SESSION_SIGNING_KEYS` with graceful rotation overlap (`verify` accepts both `ACTIVE` and `VERIFY_ONLY`, `sign` uses `ACTIVE` `kid` only). Add `authenticateB2bApiKey` checking SHA-256 digest in `api_keys`.
   - **PG16 Migration (`034_v4_api_keys_quotas_idempotency.sql`)**:
     ```sql
     CREATE TABLE atithi_product_v1.api_keys (
       id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
       tenant_id TEXT NOT NULL,
       key_prefix TEXT NOT NULL CHECK (char_length(key_prefix) BETWEEN 8 AND 16),
       key_digest_sha256 TEXT NOT NULL UNIQUE CHECK (key_digest_sha256 ~ '^[0-9a-f]{64}$'),
       scopes TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
       status TEXT NOT NULL CHECK (status IN ('ACTIVE','VERIFY_ONLY','REVOKED')),
       expires_at TIMESTAMPTZ NOT NULL,
       revoked_at TIMESTAMPTZ NULL,
       created_at TIMESTAMPTZ NOT NULL DEFAULT now()
     );
     ALTER TABLE atithi_product_v1.api_keys ENABLE ROW LEVEL SECURITY;
     ALTER TABLE atithi_product_v1.api_keys FORCE ROW LEVEL SECURITY;
     GRANT SELECT, INSERT, UPDATE ON atithi_product_v1.api_keys TO app_runtime;
     ```
   - **HTTP Errors**: `401` (`INVALID_API_KEY`, `KEY_REVOKED`, `KEY_EXPIRED`), `403` (`INSUFFICIENT_SCOPE`), `503` (`KEYRING_NOT_CONFIGURED`).

4. **Rate Limiting & Tenant Quotas (`server/index.ts:469,474-496,1043-1055`, `server/productApi.ts:2954-2967`)**
   - **Existing Code Gap**: Both `whatsappSendRateBuckets` and `checkLoginRateLimit` use process-local `Map`s (reset on container restart; bypassed across multiple Node instances).
   - **Wire Action**: Replace `whatsappSendRateBuckets` check in `POST /api/integrations/whatsapp/send` and login/outbox quota checks with `createTenantQuotaEnforcer` backed by PG16 transaction-safe `tenant_quota_buckets` + `quota_reservations` leases (`reserve` -> `commit` / `release`).
   - **PG16 Migration (`034`)**: `atithi_product_v1.tenant_quota_buckets (tenant_id, metric_key, window_start, window_ms, used_units, limit_units, PRIMARY KEY (tenant_id, metric_key, window_start))` and `atithi_product_v1.quota_reservations (id, tenant_id, metric_key, units, idempotency_key, status, lease_expires_at, created_at)` with `ENABLE + FORCE RLS`.
   - **HTTP Errors**: `429` (`RATE_LIMITED`, `QUOTA_EXCEEDED` + `Retry-After` header), `409` (`RESERVATION_CONFLICT`), `422` (`INVALID_TENANT_ID`), `503` (`DB_UNAVAILABLE`).

5. **Webhook Outbox Retry & Signing (`server/waveFApi.ts:859-1153`, `server/waveJApi.ts:464-562`, `server/index.ts:2261-2300`)**
   - **Existing Code Gap**: `waveFApi.ts:908` hardcodes `now() + interval '5 minutes'` lease on `notification_outbox` claims and does not compute exponential backoff with jitter or dead-letter transition rules; outbound webhook signing is not uniformly timestamped (`t=...,v1=...`).
   - **Wire Action**: Wire `evaluateWebhookDeliveryTransition` and `computeDeterministicBackoff` inside outbox claim/nack transitions in `waveFApi.ts` (`notification_outbox` already upgraded with `lease_token`, `attempt_count`, `next_attempt_at` in `033:250-363`), and apply `signTimestampedWebhookPayload` on outbound HTTP webhook dispatches (`>= 32` byte secret required).
   - **HTTP Errors**: `401`, `403`, `405`, `409` (`CONSENT_REQUIRED`, `OUTBOX_LEASE_CONFLICT`), `422` (`INVALID_WEBHOOK_TARGET`), `503` (`DB_UNAVAILABLE`).

6. **Inbound Webhook Deduper & HTTP Idempotency (`server/index.ts:875-945, 1104-1170, 1330-1490`)**
   - **Existing Code Gap**:
     - `POST /api/webhooks/razorpay` (`index.ts:1330-1490`) already calls `processRazorpayWebhookEvent` (`webhooks.ts:133-371`) backed by `atithi_v14.webhook_events` and correctly emits `409` on `PAYLOAD_FINGERPRINT_MISMATCH` (`index.ts:1447-1457`).
     - In contrast, `POST /api/integrations/whatsapp/webhook` (`index.ts:875-945`) and `POST /api/integrations/razorpay/payments/webhook` (`index.ts:1104-1170`) still consult in-memory `Set`s (`:465-468`) and always fail closed with `503 DURABLE_STORE_REQUIRED` (`:903-909, :933-944, :1137-1143, :1158-1169`).
   - **PG16 Status**: `atithi_product_v1.provider_webhook_events` + `provider_webhook_attempts` + `provider_webhook_latest_status` **ALREADY EXIST** in `033:135-240`! Only `atithi_product_v1.idempotency_reservations` (used by `createPgIdempotencyStore` in `v4IdempotencyReserveGuard.ts:27`) is missing from migrations (`004` only has `idempotency_keys`).
   - **Wire Action**: Replace the `503` stubs at `index.ts:875-945` and `:1104-1170` with durable `INSERT INTO atithi_product_v1.provider_webhook_events ... ON CONFLICT (provider, provider_event_id)` + payload SHA-256 fingerprint verification, and add `idempotency_reservations` in migration `034` so `handleHttpIdempotency` wraps mutating `POST` routes (`Idempotency-Key` + `Idempotent-Replayed`).
   - **HTTP Errors**: `401` (`INVALID_WEBHOOK_SIGNATURE`), `403` (`UNMAPPED_WEBHOOK_ACCOUNT`), `409` (`PAYLOAD_FINGERPRINT_MISMATCH`, `IDEMPOTENCY_CONFLICT`), `400`/`422` (`MALFORMED_WEBHOOK_PAYLOAD`), `503` (`WEBHOOK_SECRET_NOT_CONFIGURED`).

---

## 2. Cluster B — Statutory Billing (GST Zone, Rule 46, TDS 194C, EPFO/ESIC, Minimum Wage, Statutory Exports)

| # | Concern | `v4*` Module & Exports | Exact Target File(s) & Line Ranges | HTTP Errors | PG16 Status (`Exists` vs `Needs Migration`) | Regression Tests |
| --- | --- | --- | --- | --- | --- | --- |
| 7 | GST Zone & Place of Supply | `server/v4MultiCityTaxZoneResolver.ts` (`resolveMultiCityTaxZone`, `validateGstinOrThrow`) | `server/waveEApi.ts:698-780` (`POST /api/v1/commercial/invoices`), `server/waveJApi.ts:430-461` (`GET /api/v1/finance-reports/tax-breakdown`) | `400`/`422`, `401`, `403`, `405`, `503` | **PARTIAL (`009:22-43`)**: `gst_invoices` lacks `supplier_state_code`, `place_of_supply_code`, `tax_split_mode`, `cgst_paise`, `sgst_paise`, `utgst_paise`, `igst_paise` | `v4MultiCityTaxZoneResolver.test.ts`, `waveE.test.ts`, `waveJ.test.ts` |
| 8 | Rule 46 Numbering & CN/DN | `server/v4GstInvoiceNumberingGuard.ts` (`GstInvoiceNumberingLedger`, `validateRule46DocumentNumber`, `resolveIndianFiscalYear`) | `server/waveEApi.ts:639-784` (`/invoices`), **CRITICAL**: `server/waveEApi.ts:790-798` (`503 FEATURE_HELD_PENDING_035` blocking `:862-960` `/adjustment-notes`) | `401`, `403`, `404`, `405`, `409`, `422`, `503` | **PARTIAL (`009:13-93`)**: `gst_serial_counters`, `gst_invoices`, `gst_adjustment_notes` exist (immutable triggers); need `035` cols (`series_prefix`, `maker_user_id`, `checker_user_id`, `step_up_jti`) | `v4GstInvoiceNumberingGuard.test.ts`, `waveE.test.ts` |
| 9 | TDS Section 194C | `server/v4TdsSection194cCalc.ts` (`calculateSection194cTds`, `aggregateForm26QByQuarter`, `maskPan`) | `server/waveEApi.ts` (invoice/agency settlement deduction hook) & `server/waveJApi.ts:35,251` (currently `STATUTORY_TAX_DISCLAIMER` stub; zero route exists) | `401`, `403`, `405`, `409`, `422`, `503` | **MISSING**: `atithi_product_v1.tds_194c_deductions`, `atithi_product_v1.tds_vendor_fy_aggregates` (masked PAN last-4 ONLY) | `v4TdsSection194cCalc.test.ts`, `v4GstTdsSettlementContract.test.ts` |
| 10a | EPFO / ESIC Statutory Calc | `server/v4EpfoEsicStatutoryCalc.ts` (`calculateWorkerEpfoEsic`, `calculatePayrollBatch`, `WORKER_PLATFORM_FEE_REQUIRED_PAISE`) + `v4PayoutReconciliationAlertRules.ts` | `server/waveSApi.ts:485-535` (`worker_payout_trackers` — `worker_fee_paise = 0`, lacks EPF/ESIC breakdown), `server/waveEApi.ts`, `server/waveJApi.ts` | `401`, `403`, `405`, `409`, `422`, `503` | **MISSING**: `atithi_product_v1.statutory_pf_esic_entries` (EPF 12%+12%/8.33% EPS, ESIC 0.75%+3.25%, masked UAN/ESIC last-4) | `v4EpfoEsicStatutoryCalc.test.ts`, `v4PayoutReconciliationAlertRules.test.ts`, `waveS.test.ts` |
| 10b | Minimum Wage Floor Guard | **DOES NOT EXIST** (author `server/v4MinimumWageGuard.ts`) | `server/wavePApi.ts:542-660` (`POST /api/v1/core-ops/bookings`), `server/standbyReplacementApi.ts` (quote create), `server/waveCApi.ts` (`quotes/:id/accept`) | `401`, `403`, `405`, `422` (`BELOW_MINIMUM_WAGE`), `503` | **MISSING**: `atithi_product_v1.state_minimum_wage_schedules` (`state_code`, `zone_tier`, `role_code`, `daily_min_paise`, `effective_from`) | New `v4MinimumWageGuard.test.ts`, `waveP.test.ts`, `waveC.test.ts` |
| 11 | GSTR-1 / 26Q / ECR / ESIC Exports | `v4MultiCityTaxZoneResolver.ts` + `v4TdsSection194cCalc.ts` (`aggregateForm26QByQuarter`) + `v4EpfoEsicStatutoryCalc.ts` | `server/waveJApi.ts:251-258` (`KNOWN_REPORT_ROUTES` lacks all 4 statutory export paths) | `401`, `403` (`MFA_STEP_UP_REQUIRED`), `405`, `503` | Reads migration `035` columns/tables (`gst_invoices` split, `tds_194c_deductions`, `statutory_pf_esic_entries`) + `report_export_jobs` (`waveJApi.ts`) | `waveJ.test.ts`, `v4TdsSection194cCalc.test.ts`, `v4EpfoEsicStatutoryCalc.test.ts` |

### Exact Wiring Specifications (Cluster B)

7. **GST Zone & Place-of-Supply Split (`server/waveEApi.ts:698-780`, `server/waveJApi.ts:430-461`)**
   - **Existing Code Gap**: `waveEApi.ts:745-766` writes only `(taxable_paise, gst_paise, total_paise, gst_rate_bps, sac_code)` into `gst_invoices` (`009_v14_55_wave_e.sql:22-43`) without validating supplier/recipient GSTIN Mod-36 checksum or splitting CGST+SGST (intra-state) vs CGST+UTGST (UTs: Chandigarh `04`, Dadra/Daman `26`, Ladakh `38`, Andaman `35`, Lakshadweep `31`, Puducherry `34` / Delhi `07` handled per GST Act rules) vs IGST (inter-state / SEZ).
   - **Wire Action**: Run `resolveMultiCityTaxZone` inside `POST /api/v1/commercial/invoices` using `BigInt` paise; store `cgst_paise + sgst_paise + utgst_paise + igst_paise === gst_paise` strictly; surface split totals in `GET /api/v1/finance-reports/tax-breakdown`.
   - **PG16 Migration (`035_v4_statutory_billing.sql`)**: `ALTER TABLE atithi_product_v1.gst_invoices ADD COLUMN supplier_state_code CHAR(2), ADD COLUMN place_of_supply_code CHAR(2), ADD COLUMN supplier_gstin_masked TEXT, ADD COLUMN recipient_gstin_masked TEXT, ADD COLUMN tax_split_mode TEXT CHECK (...), ADD COLUMN cgst_paise BIGINT NOT NULL DEFAULT 0, ADD COLUMN sgst_paise BIGINT NOT NULL DEFAULT 0, ADD COLUMN utgst_paise BIGINT NOT NULL DEFAULT 0, ADD COLUMN igst_paise BIGINT NOT NULL DEFAULT 0` + invariant `CHECK (cgst_paise + sgst_paise + utgst_paise + igst_paise = gst_paise)`.

8. **Rule 46 Numbering & Unblocking Credit/Debit Notes (`server/waveEApi.ts:639-964`)**
   - **Existing Code Blocker**: `server/waveEApi.ts:790-798` returns `503 FEATURE_HELD_PENDING_035` on **every** `POST /api/v1/commercial/adjustment-notes`, dead-ending the implementation at `:862-960`. Also `:862-960` does not enforce `admin_step_up_grants` MFA or `maker_user_id !== checker_user_id`.
   - **Wire Action**: Enforce `validateRule46DocumentNumber` (`<= 16` chars, `[A-Za-z0-9/-]`) & `resolveIndianFiscalYear` (`Apr–Mar` FY rollover) on invoice & note serial allocation; require `ADMIN`/`BUYER` + valid `admin_step_up_grants` + `maker !== checker` before issuing `CREDIT_NOTE`/`DEBIT_NOTE`; reject hard deletes (`405`/`409`, reversal via linked `CREDIT_NOTE` only); remove lines `:790-798` once migration `035` is applied.
   - **HTTP Errors**: `401`, `403` (`MFA_STEP_UP_REQUIRED`, `MAKER_CHECKER_VIOLATION`), `404` (`ORIGINAL_INVOICE_NOT_FOUND`), `405`, `409` (`SERIAL_CONTINUITY_CONFLICT`, `NOTE_EXCEEDS_INVOICE`), `422` (`INVALID_RULE46_DOC_NUMBER`), `503` (until `035` runs).

9. **TDS Section 194C (`server/waveEApi.ts`, `server/waveJApi.ts:35,251`)**
   - **Existing Code Gap**: `waveJApi.ts:35` explicitly admits TDS rates are not yet wired (`STATUTORY_TAX_DISCLAIMER`); no route or PG16 table tracks ₹30,000 single-payment / ₹1,00,000 FY cumulative 194C thresholds or 1% (Individual/HUF) vs 2% (Company/LLP) vs 20% (Sec 206AA missing PAN) withholding.
   - **Wire Action**: Add `calculateSection194cTds` during agency/vendor invoice approval & settlement in `waveEApi.ts` (asserting `workerFee === 0n` — TDS applies to commercial B2B agency contracts, never shifting platform fees onto workers), persisting into `tds_194c_deductions` + atomic FY aggregate counter `tds_vendor_fy_aggregates`. Expose `GET /api/v1/finance-reports/tds-26q` in `waveJApi.ts`.
   - **PG16 Migration (`035`)**: `atithi_product_v1.tds_194c_deductions` & `tds_vendor_fy_aggregates` (store `pan_last4` masked ONLY + `pan_hmac_sha256` lookup token, `fy_code`, `quarter`, `entity_kind`, `gross_paise`, `tds_rate_bps`, `tds_paise`, `ENABLE + FORCE RLS`).

10. **EPFO / ESIC (`server/waveSApi.ts:485-535`) & Minimum Wage (`server/wavePApi.ts:542-660`)**
    - **EPFO/ESIC**: Wire `calculateWorkerEpfoEsic` / `calculatePayrollBatch` (`12%` EPF / `8.33%` EPS / `0.75% + 3.25%` ESIC under ₹15k/₹21k ceilings) into payroll batch finalization (`POST /api/v1/commercial/payroll-statutory`), enforcing `WORKER_PLATFORM_FEE_REQUIRED_PAISE === 0n` and feeding `v4PayoutReconciliationAlertRules.ts` (`WORKER_FEE_NONZERO` -> `P0`) before UTR payout dispatch. Add `statutory_pf_esic_entries` in migration `035`.
    - **Minimum Wage (Gap — Build Required)**: Author `server/v4MinimumWageGuard.ts` + PG16 `state_minimum_wage_schedules` (state + urban zone tier + hospitality skill tier). Wire enforcement check inside `wavePApi.ts:542-660` (`POST /api/v1/core-ops/bookings`) and `waveCApi.ts` (`POST /api/v1/marketplace/quotes/:id/accept`) returning `422 BELOW_MINIMUM_WAGE` when offered shift rate < statutory daily/hourly floor.

11. **GSTR-1 / Form 26Q / EPFO ECR / ESIC Exports (`server/waveJApi.ts:251-258`)**
    - **Wire Action**: Extend `KNOWN_REPORT_ROUTES` in `waveJApi.ts` with 4 read-only `ADMIN` export routes gated by `admin_step_up_grants` MFA:
      - `GET /api/v1/finance-reports/exports/gstr1` (GSTIN-safe B2B/CDNR JSON matching `gst_invoices` + `gst_adjustment_notes`)
      - `GET /api/v1/finance-reports/exports/tds-26q` (via `aggregateForm26QByQuarter`)
      - `GET /api/v1/finance-reports/exports/epfo-ecr` (masked UAN/ECR `#~#` lines from `statutory_pf_esic_entries`)
      - `GET /api/v1/finance-reports/exports/esic-challan` (from `statutory_pf_esic_entries`)
    - **HTTP Errors**: `401`, `403` (`MFA_STEP_UP_REQUIRED`), `405`, `503` (if `035` schema missing).

---

## 3. Cluster C — Shift Ops (Dynamic QR Check-In, Offline Queue, Meal/Break/Turnaround, Credential Expiry, Attendance Dispute)

| # | Concern | `v4*` Module & Exports | Exact Target File(s) & Line Ranges | HTTP Errors | PG16 Status (`Exists` vs `Needs Migration`) | Regression Tests |
| --- | --- | --- | --- | --- | --- | --- |
| 12 | Dynamic QR Check-In & Venue Geometry | `server/v4ShiftCheckinGeofenceGuard.ts` (`evaluateShiftCheckinGeofence`, `assertShiftCheckinGeofence`), `server/v4VenueGeometryValidator.ts` (`validateVenueGeometry`) | `server/productApi.ts:4003-4155` (`/assignments/:id/gate-token`, `/clock`), `server/index.ts:1492-1661,2037-2115`, `server/waveOApi.ts:713-982` (`/onboarding/venues`) | `401`, `403`, `405`, `409`, `422`, `503` | **PARTIAL**: `qr_grants`, `attendance_events`, `qr_token_redemptions`, `venue_geofence_configs` (`014:38-53`) exist; add `centroid_lat/lng`, `polygon_geojson` (`036`), **zero** raw GPS persisted in audit logs | `v4ShiftCheckinGeofenceGuard.test.ts`, `v4VenueGeometryValidator.test.ts`, `waveO.test.ts`, `pg.integration.test.ts` |
| 13 | Offline Sync Queue | `server/v4IdempotencyReserveGuard.ts` + `consumeQrGrantAndClock` (`productApi.ts:4137`) | `server/waveRApi.ts:570-581` (currently static metadata `GET /api/wave-r/offline-queue-status` only — add `POST /api/v1/offline-sync/flush`) | `401`, `403`, `405`, `409`, `422`, `503` | **MISSING**: `atithi_product_v1.offline_sync_queue` (`op_kind CHECK ('CLOCK_QR')`, `client_op_id`, `status`, `conflict_code`) | `waveR.test.ts`, `v4IdempotencyReserveGuard.test.ts` |
| 14 | Banquet Meal / Break / Turnaround | **DOES NOT EXIST** (extend `schedulingApi.ts` + author `v4ShiftTurnaroundMealGuard.ts`) | `server/schedulingApi.ts:347+` (`schedule-changes`), `server/standbyReplacementApi.ts:2022` (`hasOtherOverlappingAssignment`), `server/wavePApi.ts:663-800` (`overtime`) | `401`, `403`, `405`, `409` (`TURNAROUND_REST_VIOLATION`), `422`, `503` | **PARTIAL**: `026` GiST non-overlap + `015:15-27` (`overtime_adjustments.break_minutes`) exist; **MISSING**: `shift_meal_break_logs` & `min_turnaround_minutes` enforcement | `schedulingApi.test.ts`, `waveP.test.ts`, `standbyReplacementApi.test.ts` |
| 15 | Worker Credential Expiry | Existing IST expiry logic (`waveCApi.ts:443-448,834-842`, `waveOApi.ts:985-1050`) | `server/standbyReplacementApi.ts:1874-2034` (`POST /api/v1/swap-requests/:id/apply` only checks `active && verified`), `server/productApi.ts` (assignment creation) | `401`, `403`, `405`, `409` (`CREDENTIAL_EXPIRED`), `503` | **EXISTS**: `agency_compliance_docs`, `specialist_licences` (`014:62-75`), `compliance_reviews` (`025`), `worker_kyc_docs` | `waveC.test.ts`, `waveO.test.ts`, `standbyReplacementApi.test.ts` |
| 16 | Attendance Disputes & Appeals | `server/v4PayoutReconciliationAlertRules.ts` (`WORKER_FEE_NONZERO` `P0`) + `attendanceCoverageApi.ts:677` | `server/productApi.ts:4218-4275` (`POST /bookings/:id/disputes`, `PATCH /disputes/:id`), `server/waveIApi.ts:452-850` (`/disputes/cases`, `/appeals`), `server/attendanceCoverageApi.ts:677` | `401`, `403`, `405`, `409` (`PAYOUT_DISPUTE_HOLD`), `422`, `503` | **EXISTS**: `disputes` (`004`), `dispute_cases`, `dispute_events`, `worker_appeals` (`013`), `attendance_events` (`027`) | `waveI.test.ts`, `attendanceCoverageApi.test.ts`, `pilotOps.test.ts`, `v4PayoutReconciliationAlertRules.test.ts` |

### Exact Wiring Specifications (Cluster C)

12. **Dynamic QR Check-In & Venue Geometry (`server/productApi.ts:4003-4155`, `server/waveOApi.ts:713-982`, `server/index.ts:1492-1661,2037-2115`)**
    - **Existing Code Gap**: `POST /api/v1/assignments/:id/clock` (`productApi.ts:4099-4155`) verifies HMAC QR grants and single-use consumption (`409` replay), **but never calls `evaluateShiftCheckinGeofence`** (no Haversine radius check, no GPS accuracy cap `<= 150m`, no null-island check, no impossible-travel `> 120 km/h` speed check). `waveOApi.ts:837` writes `venue_geofence_configs (venue_label, zone_code, radius_meters)` without validating geo-polygons (`validateVenueGeometry`) or storing centroid/polygon coordinates.
    - **Wire Action**:
      - On `POST /api/v1/onboarding/venues` (`waveOApi.ts:713-982`), validate floor/zone polygon via `validateVenueGeometry` (closed ring, non-self-intersecting, India bounds `6..38N / 68..98E`, positive area).
      - On `POST /api/v1/assignments/:id/clock` (`productApi.ts:4099`), evaluate `assertShiftCheckinGeofence` comparing worker coordinates against venue geometry/centroid and previous shift clock-out point; return boolean geofence verdict & quantized bucket only (never persist raw worker GPS coordinates into `audit_events`).
    - **HTTP Errors**: `401` (`INVALID_QR_TOKEN`), `403` (`PROPERTY_FORBIDDEN`), `409` (`QR_TOKEN_REPLAYED`, `GEOFENCE_OUTSIDE_RADIUS`, `IMPOSSIBLE_TRAVEL_SPEED`), `422` (`INVALID_VENUE_GEOMETRY`, `GPS_ACCURACY_POOR`).

13. **Offline Sync Queue (`server/waveRApi.ts:570-581`)**
    - **Existing Code Gap**: `GET /api/wave-r/offline-queue-status` only echoes static policy constants (`allowlistedKinds: ['CLOCK_QR']`). There is no flush endpoint or durable idempotent queue.
    - **Wire Action**: Add `POST /api/v1/offline-sync/flush` (`WORKER` role), reading array of client-signed `CLOCK_QR` actions ordered by `clientSeq`, gated by `offline_sync_queue` + `handleHttpIdempotency`, delegating each item to `consumeQrGrantAndClock` (`productApi.ts:4137`) + `evaluateShiftCheckinGeofence` with an explicit offline clock-skew ceiling (rejecting expired QR tokens cleanly per-item with `409`).

14. **Banquet Meal / Break / Turnaround Rules (`server/schedulingApi.ts:347+`, `server/standbyReplacementApi.ts:2022`, `server/wavePApi.ts:663-800`)**
    - **Existing Code Gap**: `schedulingApi.ts` relies on PG16 GiST exclusion (`23P01`) for strict time overlap, and `wavePApi.ts` only accepts `break_minutes` on overtime adjustments. Workers can currently be double-booked back-to-back across midnight banquets with `0` hours turnaround rest, and meal entitlements are untracked.
    - **Wire Action**: Add minimum turnaround gap (`>= 600` minutes / `10h` configurable per property floor) inside `schedulingApi.ts` & `standbyReplacementApi.ts:2022` (`hasOtherOverlappingAssignment` expanded by turnaround buffer, returning `409 TURNAROUND_REST_VIOLATION`); add `shift_meal_break_logs` migration (`036`) + `/api/v1/core-ops/breaks` tracking statutory meal/rest breaks on shifts `>= 5h`.

15. **Worker Credential & Compliance Expiry (`server/standbyReplacementApi.ts:1874-2034`, `server/waveCApi.ts:443-448,834-842`, `server/waveOApi.ts:985-1050`)**
    - **Existing Code Gap**: `waveCApi.ts` already blocks quote acceptance (`409 COMPLIANCE_EXPIRED`) when `agency_compliance_docs` are expired, and `waveOApi.ts` tags `specialist_licences` (`EXPIRED|EXPIRING_SOON|VALID`). However, `standbyReplacementApi.ts:1874-2034` (`POST /api/v1/swap-requests/:id/apply`) checks only `repWorker.active && repWorker.verified`.
    - **Wire Action**: Query `specialist_licences` / `worker_kyc_docs` / `agency_compliance_docs` expiry in IST against shift date on swap apply (`standbyReplacementApi.ts`) and assignment creation (`productApi.ts`), rejecting expired credentials with `409 CREDENTIAL_EXPIRED`.

16. **Attendance Disputes & Payout Freeze (`server/productApi.ts:4218-4275`, `server/waveIApi.ts:452-850`, `server/attendanceCoverageApi.ts:677`)**
    - **Wire Action**: When opening a dispute on `POST /api/v1/disputes/cases` (`waveIApi.ts`) or `POST /api/v1/bookings/:id/disputes` (`productApi.ts`), attach the shift's `attendance_events` evidence digest (`computeEvidenceFingerprint` from `attendanceCoverageApi.ts:677`), place an explicit `PAYOUT_DISPUTE_HOLD` on contested agency/buyer escrow legs (keeping `worker_fee_paise === 0n` enforced via `v4PayoutReconciliationAlertRules.ts`), and reject premature payout release with `409 PAYOUT_DISPUTE_HOLD`.

---

## 4. Cluster D — Governance (DPDP DSAR, Retention Purge, Tenant Suspension, Buyer Credit Limit, Replacement SLA, Multi-Property RBAC)

| # | Concern | `v4*` Module & Exports | Exact Target File(s) & Line Ranges | HTTP Errors | PG16 Status (`Exists` vs `Needs Migration`) | Regression Tests |
| --- | --- | --- | --- | --- | --- | --- |
| 17 | DPDP DSAR Workflow | `server/v4DpdpDsarWorkflowGuard.ts` (`submitDsarRequest`, `transitionDsarWorkflow`, `evaluateDsarSla`, `scrubPiiText`) | `server/waveFApi.ts:524-748` (`/governance/dpdp-requests`), `server/waveSApi.ts:1061-1218` (`/wave-s/dpdp/requests/:id/export-bundle`, `erasure-dry-run`), `server/safetySosApi.ts:2239` (`/safety/dpdp/requests/:id/decide`) | `401`, `403`, `405`, `409` (`LEGAL_HOLD_ACTIVE`, `MAKER_CHECKER_REQUIRED`), `422`, `503` | **PARTIAL**: `dpdp_requests` (`010:13-31`) only checks `('EXPORT','ERASURE')`; widen for `'CORRECTION','GRIEVANCE'`, add `legal_hold`, `sla_ack_due_at`, `sla_complete_due_at`, `receipt_hash_sha256` | `v4DpdpDsarWorkflowGuard.test.ts`, `waveF.test.ts`, `waveS.test.ts`, `safetySosApi.test.ts` |
| 18 | Retention Archival & Purge | `server/v4DataRetentionPurgeCli.ts` (`createRetentionPurgePlan`, `parseRetentionPurgeCliArgs`, `verifyRetentionPlanDigest`) | `package.json` (add `"retention:plan"` CLI script) + `server/waveSApi.ts` dry-run cross-check | Exit `0/1` CLI; API `401`, `403`, `409`, `503` | **MISSING**: `atithi_product_v1.retention_purge_runs` append-only audit ledger (`plan_digest_sha256`, `dry_run`, `executed_by`, `status`); respects `deny_row_mutation()` on immutable ledgers (`009/010`) | `v4DataRetentionPurgeCli.test.ts`, `securityProviderPipelineMigration.test.ts` |
| 19 | Tenant Suspension Gate | Existing `tenant_lifecycle_records` + global middleware gate | `server/waveUApi.ts:467-750` (manages lifecycle), **GAP**: `server/productApi.ts:3114` (`authenticateProductRequest`), `waveCApi.ts`, `waveEApi.ts`, `wavePApi.ts`, `standbyReplacementApi.ts` | `401`, `403` (`TENANT_SUSPENDED`), `503` | **EXISTS**: `atithi_product_v1.tenant_lifecycle_records` (`021_v14_72_wave_u_admin_controls.sql:19-44`: `PROVISIONED\|ACTIVE\|SUSPENDED\|ARCHIVED`) | `waveU.test.ts`, `server.test.ts` |
| 20 | Buyer Credit Limit | New check (do NOT confuse with `waveEApi.ts:969` prepaid `service_credit_ledger`) | `server/wavePApi.ts:542-660` (`POST /api/v1/core-ops/bookings`), `server/waveCApi.ts:778+` (`POST /quotes/:id/accept`), `server/waveUApi.ts` (limit updates) | `401`, `403` (`BUYER_CREDIT_HOLD`, `MFA_STEP_UP_REQUIRED`), `405`, `409` (`CREDIT_LIMIT_EXCEEDED`), `503` | **MISSING**: `atithi_product_v1.buyer_credit_limits` (`credit_limit_paise`, `util_exposure_paise`, `status`, `maker_user_id`, `checker_user_id`, `row_version`) | `waveE.test.ts`, `waveP.test.ts`, `unifiedApprovalsApi.test.ts` |
| 21 | Replacement SLA Guard | `server/v4ShiftReplacementSlaGuard.ts` (`evaluateShiftReplacementSla`, `classifyEscalationTier`, `TIER_CREDIT_BPS`) | `server/standbyReplacementApi.ts:1163-1300` (`POST /api/v1/swap-requests` hardcodes `DEFAULT_CONSENT_TTL_MINUTES = 120`), `server/attendanceCoverageApi.ts:620-636`, `server/standbyCalloutsApi.ts` | `401`, `403`, `405`, `409` (`SLA_WINDOW_BREACHED`), `422`, `503` | **PARTIAL**: `shift_alerts` (`027`), `swap_requests` (`028`), `standby_callouts` (`032`) exist; add `sla_tier`, `credit_proposal_paise`, `sla_receipt_hash` (`036`) | `v4ShiftReplacementSlaGuard.test.ts`, `standbyReplacementApi.test.ts`, `standbyCalloutsApi.test.ts`, `attendanceCoverageApi.test.ts` |
| 22 | Multi-Property RBAC | `server/v4MultiPropertyRbacMatrix.ts` (`evaluateMultiPropertyRbac`) | `server/productApi.ts:4045-4058`, `server/wavePApi.ts:599-624,1380-1572` (`buyer_delegations`), `server/waveCApi.ts:810-824`, `server/attendanceCoverageApi.ts:454-472,828-849` | `401`, `403` (`PROPERTY_FORBIDDEN`, `MEMBERSHIP_REVOKED`, `GRANT_EXPIRED`), `405`, `503` | **MISSING**: `atithi_product_v1.user_property_memberships` (`tenant_id`, `user_id`, `property_id`, `role`, `scopes`, `status`, `expires_at`) | `v4MultiPropertyRbacMatrix.test.ts`, `waveP.test.ts`, `attendanceCoverageApi.test.ts` |

*(Cross-Cluster Localization Gap Observed)*: `notification_templates` & `user_locale_preferences` (`010:76,94`, `014:87`) currently restrict locales via PG16 `CHECK (locale IN ('en','te','hi'))`, omitting `'ta'` and `'kn'` supported by `src/navigation/manifest.ts` and `server/v4NotificationPreferenceGuard.ts`. Include a `CHECK` widening migration alongside wiring `evaluateNotificationDispatch` (TRAI DLT `21:00–09:00 IST` quiet hours + immutable `SAFETY_SOS` / `PAYOUT_CONFIRMED`) before `waveFApi.ts:1042` outbox enqueue.

### Exact Wiring Specifications (Cluster D)

17. **DPDP DSAR Workflow (`server/waveFApi.ts:524-748`, `server/waveSApi.ts:1061-1218`, `server/safetySosApi.ts:2239`)**
    - **Wire Action**: Route DSAR intake through `submitDsarRequest` (validates strict 72h ack / 30d statutory deadlines + PII-scrubbed audit receipt hash); enforce `transitionDsarWorkflow` with `ADMIN` MFA step-up + `maker !== checker` + legal-hold and 8-year tax statutory retention guard (`StatutoryRetentionRecord`) inside `/api/v1/safety/dpdp/requests/:id/decide` (`safetySosApi.ts:2239`) and `/api/wave-s/dpdp/requests/:id/erasure-dry-run` (`waveSApi.ts:1061-1218`).

18. **Data Retention Archival & Purge (`server/v4DataRetentionPurgeCli.ts`, `package.json`)**
    - **Wire Action**: Add `"retention:plan": "tsx server/v4DataRetentionPurgeCli.ts"` to `package.json`; default `--mode dry-run` producing deterministic `plan_digest_sha256`; require MFA-attested approval + `retention_purge_runs` append-only row before executing cold archival/pseudonymization via a dedicated retention role (never granting `DELETE`/`TRUNCATE` to `app_runtime`, preserving `deny_row_mutation()` triggers on financial & audit ledgers).

19. **Global Tenant Suspension Enforcement (`server/waveUApi.ts:467-750`, `server/productApi.ts:3114`)**
    - **Existing Code Blocker**: `waveUApi.ts` writes `SUSPENDED` into `atithi_product_v1.tenant_lifecycle_records` (`021:19-44`), **but `authenticateProductRequest` (`productApi.ts:3114`) never reads it**, allowing suspended tenants to continue minting QR codes, creating bookings, and accepting quotes.
    - **Wire Action**: Inside `authenticateProductRequest` (and inside PG transaction context `app.current_tenant_id`), fetch `tenant_lifecycle_records.status`; if `SUSPENDED` or `ARCHIVED`, allow only `GET /api/v1/auth/session`, `POST /api/v1/auth/logout`, and `ADMIN` recovery under `/api/wave-u/*`, returning `403 TENANT_SUSPENDED` on every other request.

20. **Buyer Credit Limits (`server/wavePApi.ts:542-660`, `server/waveCApi.ts:778+`)**
    - **Wire Action**: Author additive table `buyer_credit_limits` (`036`, `ENABLE + FORCE RLS`, `BigInt` paise) updated only via `ADMIN` maker!=checker + MFA step-up; wrap booking creation (`wavePApi.ts:542`) and marketplace quote acceptance (`waveCApi.ts:778`) in `SELECT ... FOR UPDATE` exposure reservation checks, failing with `409 CREDIT_LIMIT_EXCEEDED` or `403 BUYER_CREDIT_HOLD` if `util_exposure_paise + new_booking_paise > credit_limit_paise`.

21. **Replacement SLA & Escalation Tiers (`server/standbyReplacementApi.ts:1163-1300`, `server/attendanceCoverageApi.ts:620-636`, `server/standbyCalloutsApi.ts`)**
    - **Wire Action**: Replace the fixed `DEFAULT_CONSENT_TTL_MINUTES = 120` in `POST /api/v1/swap-requests` (`standbyReplacementApi.ts:1163-1300`) with `evaluateShiftReplacementSla` so response windows tighten cleanly across `T-4h`, `T-2h`, and `T-30m` escalation tiers, automatically computing buyer `TIER_CREDIT_BPS` capped at `2500n` bps (`25%`) when standby replacement misses the shift start SLA.

22. **Multi-Property RBAC (`server/productApi.ts:4045-4058`, `server/wavePApi.ts:599-624,1380-1572`, `server/waveCApi.ts:810-824`, `server/attendanceCoverageApi.ts:454-472,828-849`)**
    - **Existing Code Gap**: Every property check currently compares only scalar `users.property_id === booking.property_id`, while `buyer_delegations` (`015:120-134`) only stores `delegate_label_masked`.
    - **Wire Action**: Add `user_property_memberships` (`036`) and replace scalar `users.property_id` equality checks across `productApi.ts`, `wavePApi.ts`, `waveCApi.ts`, and `attendanceCoverageApi.ts` with `evaluateMultiPropertyRbac({ principal, resource, action, nowIso })` — supporting multi-hotel `BUYER` groups and group-level `ADMIN`s while denying cross-tenant access (`403 TENANT_MISMATCH`), revoked/expired grants (`403 GRANT_EXPIRED`), and unassigned properties (`403 PROPERTY_FORBIDDEN`).

---

## 5. `src/navigation/manifest.ts` Promotion Synchronization

Once the backend wiring and migrations `034–036` pass PG16 integration + regression tests (`node --test` / `tsx --test`), promote only the matching `planned(...)` destinations in `src/navigation/manifest.ts` (never prematurely flip unwired screens):

| Manifest Destination ID (`src/navigation/manifest.ts`) | Current Status | Flip to `wired(...)` Only After |
| --- | --- | --- |
| `admin.approvals.credit-limits` (`:113`) | `planned` (`PLANNED_BACKEND`) | Cluster D #20 (`buyer_credit_limits` + `wavePApi.ts` / `waveCApi.ts` exposure reservation) live |
| `admin.finance.credit-notes` (`:129`) & `buyer.invoices.credit-notes` (`:358`) | `planned` (`PLANNED_BACKEND`) | Cluster B #8 (`waveEApi.ts:790-798` `FEATURE_HELD_PENDING_035` hold removed + `035` applied) |
| `admin.finance.tds-register` (`:130`) | `planned` (`PLANNED_BACKEND`) | Cluster B #9 (`tds_194c_deductions` + `GET /api/v1/finance-reports/tds-26q`) live |
| `admin.reports.scheduled-exports` (`:145`) | `planned` (`PLANNED_BACKEND`) | Cluster B #11 (`waveJApi.ts` GSTR-1 / 26Q / ECR / ESIC exports + scheduler) live |

---

## 6. Recommended Execution Sequence & Master Regression Gate

1. **Migration Batch `034` (Cluster A Security & Quotas)**: Add `api_keys`, `tenant_quota_buckets`, `quota_reservations`, `idempotency_reservations` with `ENABLE + FORCE RLS` + `app_runtime` grants (`REVOKE DELETE, TRUNCATE`). Wire Cluster A #1–#6.
2. **Migration Batch `035` (Cluster B Statutory & Unblock)**: Alter `gst_invoices` & `gst_adjustment_notes` (lift `waveEApi.ts:790-798`), add `tds_194c_deductions`, `tds_vendor_fy_aggregates`, `statutory_pf_esic_entries`, `state_minimum_wage_schedules`, widen locale `CHECK` to `('en','te','hi','ta','kn')`. Wire Cluster B #7–#11.
3. **Migration Batch `036` (Cluster C/D Ops & Governance)**: Add `offline_sync_queue`, `shift_meal_break_logs`, `buyer_credit_limits`, `user_property_memberships`, `retention_purge_runs`, plus polygon/geofence & SLA columns. Wire Cluster C #12–#16 & Cluster D #17–#22.
4. **Verification Command**:
   ```bash
   npx tsx --test \
     server/v4RuntimeGuardMiddleware.test.ts server/v4KeyRingManager.test.ts \
     server/v4TenantQuotaEnforcer.test.ts server/v4WebhookRetryPolicy.test.ts \
     server/v4IdempotencyReserveGuard.test.ts server/v4MultiCityTaxZoneResolver.test.ts \
     server/v4GstInvoiceNumberingGuard.test.ts server/v4TdsSection194cCalc.test.ts \
     server/v4EpfoEsicStatutoryCalc.test.ts server/v4ShiftCheckinGeofenceGuard.test.ts \
     server/v4VenueGeometryValidator.test.ts server/v4DpdpDsarWorkflowGuard.test.ts \
     server/v4DataRetentionPurgeCli.test.ts server/v4ShiftReplacementSlaGuard.test.ts \
     server/v4MultiPropertyRbacMatrix.test.ts server/v4PayoutReconciliationAlertRules.test.ts \
     server/v4NotificationPreferenceGuard.test.ts \
     server/server.test.ts server/waveE.test.ts server/waveF.test.ts \
     server/waveI.test.ts server/waveJ.test.ts server/waveO.test.ts \
     server/waveP.test.ts server/waveR.test.ts server/waveS.test.ts \
     server/waveU.test.ts server/waveC.test.ts server/schedulingApi.test.ts \
     server/attendanceCoverageApi.test.ts server/standbyReplacementApi.test.ts \
     server/safetySosApi.test.ts server/pg.integration.test.ts
   ```
