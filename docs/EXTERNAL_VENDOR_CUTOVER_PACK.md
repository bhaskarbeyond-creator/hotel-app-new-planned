# AtithiOps V4 — External Vendor Cutover, Unhold & Production Writer Pack

> **WORKSPACE / REVISION CAVEAT (READ FIRST)**
> - **Requested Target**: `bhaskarbeyond-creator/hotel-app-new-planned` · branch `audit/v4-isolated-slices` · tip `a566f9a`
> - **Actual Local Workspace State (`/app/applet`)**: There is **no `.git` directory** in `/app/applet`, so commit `a566f9a` and branch `audit/v4-isolated-slices` **cannot be verified locally** and are marked **`UNVERIFIED`** unless directly observed on disk. Observed files match the pre-merge / isolated-slice layout seen at stale `origin/main` (`5e29188`) with unmounted slice files (`034_`, `035_`, `037_`, `038_`).
> - **Current Verification Baseline**: **`VERIFIED = 0 / 288`** live destinations.
> - **Structural Wiring Gap Observed Directly on Disk**:
>   1. `server/index.ts` does **not** mount `server/governanceSettingsApi.ts` (`034_`), `server/financeControlsApi.ts` (`035_`), `server/v4FinalAgencyOpsApi.ts` (`037_batch2`), or `server/remainingOps038Api.ts` (`038_`).
>   2. `db/migration-slices/035_v4_09a_finance_gst_tally.sql`, `037_batch2.sql`, and `038_v4_09_ext_remaining.sql` reside in `db/migration-slices/`, **not** `db/migrations/`.
>   3. `src/navigation/manifest.ts` still marks the gated/isolated destinations below as `planned(...)` (`capabilityStatus: 'PLANNED_BACKEND'`, `deliveryStatus: 'NOT_AVAILABLE'`, `verificationStatus: 'UNVERIFIED'`).
>   4. **No secrets** appear in this document — only environment variable **names**, fail-closed runtime guard contracts, and exact pre-cutover verification gates. Anything absent on disk (e.g. `FEATURE_HELD_PENDING_035`, live MSG91/DigiLocker/Cashfree/IRP HTTP clients, `a566f9a` commit diffs) is explicitly stamped **`UNVERIFIED`**.

---

## Executive Blocker Summary

Crossing from **`VERIFIED = 0 / 288`** to production live launch is blocked by **three non-UI / external-cutover workstreams** plus **core router/migration promotion**:

1. **13 External-Credential-Gated Destinations**: Currently blocked by missing vendor credentials (Razorpay / RazorpayX / NPCI, Meta WhatsApp Cloud + MSG91/TRAI DLT, DigiLocker/MCA KYB + Penny-Drop, Cashfree, GST IRP, Buyer Hotel ERP), unimplemented vendor HTTP execution adapters (`501 PROVIDER_EXECUTION_DISABLED` / `503 NOT_CONFIGURED` / `503 DURABLE_STORE_REQUIRED`), or unmounted slice routers.
2. **5 `FEATURE_HELD_PENDING_035` Invoice & Credit-Note Destinations**: Blocked behind `035_` PG16 promotion, `server/financeControlsApi.ts` mounting, Rule 46 serial generator convergence between `waveEApi.ts` and `financeControlsApi.ts`, GST IRP e-Invoice live signing (`GST_IRP_*`), monthly export filtering accuracy, and formal **CA sign-off** (`CA_SAC_TDS_SIGN_OFF = PENDING_PROVISION`). *(Note: the literal flag string `FEATURE_HELD_PENDING_035` does not exist on disk in this workspace -> `UNVERIFIED`.)*
3. **4 `worker.earnings.*` Destinations**: Blocked because `atithi_product_v1.finance_worker_pay_terms` (`035_`) has **zero production writer** anywhere in `server/` — only `GET /api/v1/finance-controls/worker-statements` (read path) and test fixtures exist, while `server/waveBApi.ts` only inserts placeholder rows (`'****0000'`, `'SCHEDULED_SANDBOX'`) into `worker_payout_trackers` without overtime/base/bonus split or FY/period attribution.

---

## 1. The 13 External-Credential-Gated Destinations

### 1.1 Exact Destination Matrix (Observed On-Disk Mapping)

| # | Destination ID | Current Code & Mount Status on Disk | Required External Vendor(s) | Required Env Var Names (Never Secrets) | Fail-Closed Guard / Blocker State on Disk |
|---|---|---|---|---|---|
| 1 | `admin.approvals.payout-releases` | **Unmounted** `server/remainingOps038Api.ts` (`POST /providers/execute` with `PAYOUT_BATCH_EXECUTE` / `RAZORPAYX_RELEASE`) + `V4ExtAdminApprovalsPanel.tsx`; `manifest.ts` = `PLANNED_BACKEND` | **RazorpayX / NPCI Direct Bank DBT** | `PAYMENT_PROVIDER`, `RAZORPAYX_KEY_ID`, `RAZORPAYX_KEY_SECRET`, `RAZORPAYX_ACCOUNT_NUMBER`, `RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_WEBHOOK_TENANT_MAP` (or `RAZORPAY_WEBHOOK_TENANT_ID`) | `RazorpayXSandboxAdapter.isDispatchEnabled() === false`; `remainingOps038Api` returns `503 PROVIDER_NOT_CONFIGURED` / `501 PROVIDER_EXECUTION_DISABLED`; requires Maker!=Checker + MFA `admin_step_up_grants` |
| 2 | `admin.finance.payout-batches` | **Unmounted** `server/remainingOps038Api.ts` + `V4ExtAdminFinancePanel.tsx`; paired with `server/payoutWorker.ts` (`atithi_v14.payout_outbox`) | **RazorpayX / NPCI Direct Bank DBT** | Same as #1 + `DATABASE_URL` / `PG*` | `runPayoutDispatchCycle()` skips/blocks unless `isConfigured() && isDispatchEnabled()`; live adapter throws `LIVE_RAZORPAYX_NOT_ENABLED_IN_SANDBOX` |
| 3 | `admin.finance.dead-letter` | **Unmounted** `server/remainingOps038Api.ts` + `V4ExtAdminFinancePanel.tsx`; backed conceptually by `atithi_v14.payout_outbox` (`status = 'DEAD_LETTER'`) in `server/payoutWorker.ts` | **RazorpayX / NPCI Direct Bank DBT** | Same as #1 | Ambiguous 5xx/timeout lookups quarantine rows to `DEAD_LETTER` (`[SUBMISSION_UNKNOWN_QUARANTINED]`); re-drive requires live RazorpayX status lookup API (not implemented -> `UNVERIFIED`) |
| 4 | `admin.adapters.webhooks` | `manifest.ts` = `PLANNED_BACKEND` (`ADAPTER_MESSAGING_EXTERNAL_SPEC`); **unmounted** `server/governanceSettingsApi.ts` (`GET /webhooks` reads `provider_webhook_latest_status`); **mounted** `server/waveSApi.ts` (`GET /api/wave-s/integrations/webhook-events`) | **Razorpay**, **RazorpayX**, **Meta WhatsApp Cloud**, *(planned: Cashfree, KYB, GST IRP)* | `RAZORPAY_PAYMENTS_WEBHOOK_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_WEBHOOK_TENANT_MAP`, `RAZORPAY_WEBHOOK_TENANT_ID`, `REQUIRE_DURABLE_WEBHOOK_STORE`, `WHATSAPP_APP_SECRET`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN`, `CASHFREE_WEBHOOK_SECRET`, `KYB_WEBHOOK_SECRET` | `POST /api/integrations/whatsapp/webhook` & `POST /api/integrations/razorpay/payments/webhook` fail closed `503 DURABLE_STORE_REQUIRED` unconditionally in `server/index.ts`; `POST /api/webhooks/razorpay` returns `503 WEBHOOK_SECRET_NOT_CONFIGURED` / `503 WEBHOOK_TENANT_MAPPING_NOT_CONFIGURED` / `403 UNMAPPED_WEBHOOK_ACCOUNT` |
| 5 | `admin.adapters.messaging` | `manifest.ts` = `PLANNED_BACKEND` (`ADAPTER_MESSAGING_EXTERNAL_SPEC`); **unmounted** `server/governanceSettingsApi.ts` (`GET /messaging` -> `notification_templates`, `notification_outbox`); **mounted** `server/whatsappClient.ts` + `server/index.ts` (`/api/integrations/whatsapp/*`) | **Meta WhatsApp Cloud API** (Graph `v25.0`) + **MSG91 / TRAI DLT** *(SMS/OTP — `UNVERIFIED`, zero client on disk)* | **On disk**: `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_API_VERSION`, `WHATSAPP_APP_SECRET`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_WABA_ID`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN`, `WHATSAPP_SANDBOX_MODE`, `WHATSAPP_PRODUCTION_ENABLED`, `WHATSAPP_SANDBOX_ALLOWLIST`. **Missing/UNVERIFIED**: `MSG91_*` / `TRAI_DLT_*` | `POST /api/integrations/whatsapp/send` fails closed `503 PERSISTENT_CONSENT_AND_IDEMPOTENCY_REQUIRED` when `WHATSAPP_SANDBOX_MODE=false`; `sendTemplateMessage()` blocks live sends unless `WHATSAPP_PRODUCTION_ENABLED=true`; MSG91 SMS adapter is **not present** on disk (`UNVERIFIED`) |
| 6 | `admin.adapters.payments` | `manifest.ts` = `PLANNED_BACKEND` (`PAYOUT_RAILS_GATED_SPEC`); **unmounted** `server/governanceSettingsApi.ts` (`GET /payments` checks `PAYMENT_PROVIDER`, `RAZORPAY_*`, `CASHFREE_*`); **mounted** `server/waveSApi.ts` (`GET /api/wave-s/integrations/razorpay-sandbox`) | **Razorpay** + **RazorpayX** *(primary)*; **Cashfree** *(health-checked only in `governanceSettingsApi.ts`, zero runtime Cashfree client on disk -> `UNVERIFIED`)* | `PAYMENT_PROVIDER`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_PAYMENTS_WEBHOOK_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `RAZORPAYX_KEY_ID`, `RAZORPAYX_KEY_SECRET`, `RAZORPAYX_ACCOUNT_NUMBER`, `CASHFREE_APP_ID`, `CASHFREE_SECRET_KEY`, `CASHFREE_WEBHOOK_SECRET` *(missing from `.env.example`)* | `POST /api/integrations/razorpay/orders` fails closed `503 NOT_CONFIGURED` or `503 PAYABLE_VERIFICATION_REQUIRED`; `governanceSettingsApi.ts` exposes `CONFIGURED_UNVERIFIED` only (no live probe); Cashfree SDK/REST client is **absent** |
| 7 | `admin.adapters.api-clients` | `manifest.ts` = `PLANNED_BACKEND` (`ADAPTER_MESSAGING_EXTERNAL_SPEC`); **unmounted** `server/governanceSettingsApi.ts` (`GET /clients` only queries browser/client error reports & `auth_sessions_meta` — **not** external B2B OAuth/API client provisioning) | **Internal / B2B Partner API Gateway Clients** *(tenant API key/HMAC rotation + `INTERNAL_API_TOKEN`)* | `INTERNAL_API_TOKEN`, `ALLOWED_ORIGINS`, `SESSION_SECRET`, `PRODUCT_SESSION_SECRET`, `ADMIN_MFA_ENC_KEY`, `ENFORCE_ADMIN_MFA_STEP_UP` | Zero external partner API-client provisioning/rotation table or credential vault on disk (`UNVERIFIED`); no secret rotation webhook or scoped client token registry |
| 8 | `buyer.invoices.payment-status` | `manifest.ts` = `PLANNED_BACKEND` (`PAYOUT_RAILS_GATED_SPEC`); `pendingPublicCopy.ts` = `UNAVAILABLE` | **Razorpay Standard Payments** (Orders/Checkout + Payments Webhook) | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_PAYMENTS_WEBHOOK_SECRET`, `REQUIRE_DURABLE_WEBHOOK_STORE` | `POST /api/integrations/razorpay/orders` hard-blocks `503 PAYABLE_VERIFICATION_REQUIRED` (`server/index.ts:1234`); `POST /api/integrations/razorpay/payments/webhook` hard-blocks `503 DURABLE_STORE_REQUIRED` (`server/index.ts:1150`); no buyer payable-to-invoice ledger link mounted |
| 9 | `buyer.settings.integrations` | `manifest.ts` = `PLANNED_BACKEND` (`VENUES_SETTINGS_TENANTS_SPEC` — blueprint cites `db/migrations/037_v4_09b_settings_zones.sql`, which does **not** exist on disk; `037_batch2.sql` is Agency Batch 2) | **Customer Hotel PMS / ERP Systems** (e.g. Tally/Zoho/Opera/IDS/Mews export & webhook sync) | `UNVERIFIED` *(no buyer ERP env vars or per-tenant encrypted secret table exists on disk)* | Blueprint table `037_v4_09b_settings_zones.sql` missing (`UNVERIFIED`); SSRF RFC1918 egress blocker + encrypted per-tenant ERP secret storage + HMAC outbound webhook signing not yet implemented |
| 10 | `agency.onboarding.bank` | **Unmounted** `server/remainingOps038Api.ts` (`POST /providers/execute` with `BANK_PENNY_DROP`) + `V4ExtAgencyCompliancePanel.tsx`; `manifest.ts` = `PLANNED_BACKEND` | **NPCI / RazorpayX Fund Account Validation (Penny-Drop)** + **DigiLocker / MCA KYB** | `KYB_PROVIDER_API_KEY`, `KYB_WEBHOOK_SECRET` *(checked in `remainingOps038Api.ts:1815`, **missing from `.env.example`**)*; `SERVER_KYC_PEPPER` | Returns `503 PROVIDER_NOT_CONFIGURED` when `KYB_*` missing and `501 PROVIDER_EXECUTION_DISABLED` even when env vars are set (`remainingOps038Api.ts:1814-1834`); zero runtime DigiLocker/MCA/penny-drop HTTP client on disk |
| 11 | `agency.settlements.summary` | **Unmounted** `server/remainingOps038Api.ts` + `V4ExtAgencyReliabilityPanel.tsx`; `manifest.ts` = `PLANNED_BACKEND` | **RazorpayX / NPCI Direct Bank DBT** | Same as #1 | Live payout settlement UTRs, bank clearing cycles, and SLA payout release state cannot sync while `RazorpayXSandboxAdapter` is disabled (`isDispatchEnabled() === false`) and `038_` is unmounted |
| 12 | `agency.settlements.holds` | **Unmounted** `server/financeControlsApi.ts` (`GET /api/v1/finance-controls/holds` reading `finance_reconciliation_lines`) + `AgencySettlementControlsPanel.tsx`; `manifest.ts` = `PLANNED_BACKEND` | **RazorpayX / NPCI** *(settlement clearing)* + **GST / Commercial Reconciliation** | `RAZORPAYX_KEY_ID`, `RAZORPAYX_KEY_SECRET`, `RAZORPAYX_ACCOUNT_NUMBER`, `RAZORPAY_WEBHOOK_SECRET`, `DATABASE_URL` | Blocked behind `035_` migration promotion, `server/financeControlsApi.ts` mount, and live RazorpayX clearing/reversal reconciliation (`atithi_v14.payout_reversals`) |
| 13 | `worker.earnings.status` | `manifest.ts` = `PLANNED_BACKEND` (`PAYOUT_RAILS_GATED_SPEC`); **mounted** read-only preview at `GET /api/wave-s/worker/payout-tracker` (`server/waveSApi.ts`, returns `SCHEDULED_SANDBOX` / `'****0000'`) | **RazorpayX / NPCI IMPS / NEFT Direct Bank DBT** *(Rs.0 worker fee; zero wallet)* | `RAZORPAYX_KEY_ID`, `RAZORPAYX_KEY_SECRET`, `RAZORPAYX_ACCOUNT_NUMBER`, `RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_WEBHOOK_TENANT_MAP` (or `RAZORPAY_WEBHOOK_TENANT_ID`) | `RazorpayXSandboxAdapter.isDispatchEnabled()` is hardcoded `false`; `/api/webhooks/razorpay` reconciles `payout.processed`/`payout.failed`/`payout.reversed` into `atithi_v14.payout_outbox` & `payout_reversals`, while `worker_payout_trackers` rows created by `waveBApi.ts` stay stuck in `SCHEDULED_SANDBOX` until live payout worker bridge runs |

---

### 1.2 Environment Variable Inventory (Names Only — Gap vs `.env.example`)

- **Present in `/.env.example` (41 variables total)**:
  - **Payment / Payout Providers**: `PAYMENT_PROVIDER`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_PAYMENTS_WEBHOOK_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_WEBHOOK_TENANT_ID`, `RAZORPAY_WEBHOOK_TENANT_MAP`, `REQUIRE_DURABLE_WEBHOOK_STORE`, `RAZORPAYX_KEY_ID`, `RAZORPAYX_KEY_SECRET`, `RAZORPAYX_ACCOUNT_NUMBER`.
  - **WhatsApp Cloud API**: `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_API_VERSION`, `WHATSAPP_APP_SECRET`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_WABA_ID`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN`, `WHATSAPP_SANDBOX_MODE`, `WHATSAPP_PRODUCTION_ENABLED`, `WHATSAPP_SANDBOX_ALLOWLIST`.
  - **Core Runtime / Security / PII Peppers**: `DATABASE_URL`, `PGHOST`, `PGDATABASE`, `PGUSER`, `PGPASSWORD`, `PGSSLMODE`, `PORT`, `ALLOWED_ORIGINS`, `APP_TIMEZONE`, `LOG_LEVEL`, `MAINTENANCE_MODE`, `INTERNAL_API_TOKEN`, `SESSION_SECRET`, `PRODUCT_SESSION_SECRET`, `PRODUCT_DEMO_PASSWORD_MAP`, `ADMIN_MFA_ENC_KEY`, `ENFORCE_ADMIN_MFA_STEP_UP`, `OTP_HMAC_SECRET`, `QR_SIGNING_SECRET`, `OVERRIDE_SIGNING_SECRET`, `SERVER_KYC_PEPPER`.
- **Referenced in Server Code but MISSING from `/.env.example` (Must Add Before Cutover)**:
  - `CASHFREE_APP_ID`, `CASHFREE_SECRET_KEY`, `CASHFREE_WEBHOOK_SECRET` *(checked in `server/governanceSettingsApi.ts:1099-1103`; **no runtime HTTP client exists on disk -> `UNVERIFIED`**)*
  - `KYB_PROVIDER_API_KEY`, `KYB_WEBHOOK_SECRET` *(checked in `server/remainingOps038Api.ts:1815`; **no runtime KYB/penny-drop HTTP client exists on disk -> `UNVERIFIED`**)*
  - `GST_IRP_CLIENT_ID`, `GST_IRP_CLIENT_SECRET`, `GST_IRP_GSTIN` *(checked in `server/financeControlsApi.ts:784`; **no runtime NIC/IRP HTTP client exists on disk -> `UNVERIFIED`**)*
- **Referenced in Blueprints / Comments Only — ZERO Env Vars or HTTP Clients on Disk (`UNVERIFIED`)**:
  - `MSG91` / `TRAI DLT` SMS & transactional OTP gateway (`server/waveLApi.ts`, `pendingBlueprints.ts` mention `TRAI_DLT`, zero env vars in `server/` or `.env.example`).
  - `DigiLocker` / `MCA` direct OAuth or API client credentials (`UNVERIFIED`).
  - Per-tenant `Buyer Hotel ERP / Outbound Webhook` encrypted credential vault (`UNVERIFIED`).

---

### 1.3 Webhook HMAC, Raw-Body, Idempotency & Fail-Closed `503`/`501` Guards (Verified on Disk)

| Vendor / Endpoint | HMAC & Signature Contract (Exact On-Disk Behavior) | Tenant & Replay / Idempotency Contract | Fail-Closed Guard Codes on Disk |
|---|---|---|---|
| **Meta WhatsApp Cloud Verification** `GET /api/integrations/whatsapp/webhook` (`server/index.ts`) | Constant-time `verifyMetaWebhookChallenge` (`server/whatsappClient.ts`) against `WHATSAPP_WEBHOOK_VERIFY_TOKEN` | Validates `hub.mode === 'subscribe'` + challenge echo; no DB write | `503 WHATSAPP_VERIFY_TOKEN_NOT_CONFIGURED` if token empty; `403` on mismatch |
| **Meta WhatsApp Cloud Webhook** `POST /api/integrations/whatsapp/webhook` (`server/index.ts:878-925`) | HMAC-SHA256 `x-hub-signature-256` (`sha256=<64hex>`) over **raw request body bytes** (`verifyMetaWebhookSignature`) via `WHATSAPP_APP_SECRET` | **Blocker**: No durable `webhook_events` insert wired on this route yet (`provider_webhook_events` only queried as read model in unmounted `governanceSettingsApi.ts`) | `503 WHATSAPP_APP_SECRET_NOT_CONFIGURED`; `401` on bad/missing signature; **unconditional `503 DURABLE_STORE_REQUIRED`** (`server/index.ts:890,920`) |
| **WhatsApp Outbound Template** `POST /api/integrations/whatsapp/send` (`server/index.ts:942+`) | ADMIN/SYSTEM Bearer auth; explicit `consentConfirmed === true`; strict Indian E.164 normalization (`91XXXXXXXXXX`, ASCII/Telugu/Devanagari digits) | `Idempotency-Key` header required; **blocker**: fails closed when `WHATSAPP_SANDBOX_MODE=false` until DB consent & idempotency ledger are wired | `503 PERSISTENT_CONSENT_AND_IDEMPOTENCY_REQUIRED` when `WHATSAPP_SANDBOX_MODE=false` (`server/index.ts:1022-1029`); `sendTemplateMessage()` requires `WHATSAPP_PRODUCTION_ENABLED=true` and `WHATSAPP_SANDBOX_ALLOWLIST` in `SANDBOX`; 5xx/timeout returns `outcome: 'UNKNOWN', retryable: false` |
| **Razorpay Standard Payments Webhook** `POST /api/integrations/razorpay/payments/webhook` (`server/index.ts:1106-1160`) | HMAC-SHA256 `x-razorpay-signature` over **raw bytes** (`verifyRazorpayPaymentsWebhook`) strictly using `RAZORPAY_PAYMENTS_WEBHOOK_SECRET` (**never** falls back to legacy `RAZORPAY_WEBHOOK_SECRET`) | **Blocker**: Must persist to durable tenant-scoped webhook store + order-to-invoice payable reconciliation before enabling `200` ACK | `503 RAZORPAY_PAYMENTS_WEBHOOK_SECRET_NOT_CONFIGURED`; `401` invalid signature; **unconditional `503 DURABLE_STORE_REQUIRED`** (`server/index.ts:1150`) |
| **Razorpay Order Creation** `POST /api/integrations/razorpay/orders` (`server/index.ts:1220+`, `server/razorpayPayments.ts`) | Basic Auth `RAZORPAY_KEY_ID:RAZORPAY_KEY_SECRET`; validates `INR`, integer paise `100..100_000_000`, receipt `1..40`, max 15 notes, strict 2xx amount/currency identity verification | **Blocker**: Must cross-verify server-computed payable amount in DB before creating Razorpay order | `503 NOT_CONFIGURED` if keys missing; **unconditional `503 PAYABLE_VERIFICATION_REQUIRED`** (`server/index.ts:1234`); 5xx/timeout mapped to `AMBIGUOUS_OUTCOME` (`outcome: 'UNKNOWN'`) |
| **RazorpayX Payouts Webhook** `POST /api/webhooks/razorpay` (`server/index.ts:1317-1477`, `server/webhooks.ts`) | HMAC-SHA256 `x-razorpay-signature` (`verifyRazorpayWebhookSignature`) via `RAZORPAY_WEBHOOK_SECRET`; raw-body payload digest (`payload_sha256`) | **Production-ready pattern on disk**: never trusts `x-tenant-id` header; resolves tenant strictly via `RAZORPAY_WEBHOOK_TENANT_MAP` (`account_id -> tenant_uuid`) or `RAZORPAY_WEBHOOK_TENANT_ID`; atomically deduplicates in `atithi_v14.webhook_events` (`409 PAYLOAD_FINGERPRINT_MISMATCH` on conflicting replay); updates `atithi_v14.payout_outbox` (`payout.processed`/`payout.failed`) & `atithi_v14.payout_reversals` (full reversal only) | `503 WEBHOOK_SECRET_NOT_CONFIGURED`; `401` invalid signature; `503 WEBHOOK_STORE_UNAVAILABLE` if pool missing; `503 WEBHOOK_TENANT_MAPPING_NOT_CONFIGURED`; `403 UNMAPPED_WEBHOOK_ACCOUNT` |
| **RazorpayX Live Payout Dispatch** (`server/payoutWorker.ts`) | Uses `RAZORPAYX_KEY_ID`, `RAZORPAYX_KEY_SECRET`, `RAZORPAYX_ACCOUNT_NUMBER`; `Idempotency-Key` / `reference_id` per outbox row | Claims pending rows via `withTenantTx`; quarantines ambiguous 5xx/timeouts to `DEAD_LETTER` (`[SUBMISSION_UNKNOWN_QUARANTINED]`) without blind retries | `RazorpayXSandboxAdapter.isDispatchEnabled() === false`; `dispatchPayout()` throws `LIVE_RAZORPAYX_NOT_ENABLED_IN_SANDBOX` |
| **038 Provider Execution Stub** (`server/remainingOps038Api.ts:1798-1842`) | Requires ADMIN auth, Maker!=Checker + MFA grant on sensitive actions; inspects env presence (`PAYOUT_BATCH_EXECUTE`, `RAZORPAYX_RELEASE`, `BANK_PENNY_DROP`, `KYB_VERIFY`, `GST_IRP_SIGN`) | Must enforce `tenant_id` + `idempotency_key` + ambiguous `UNKNOWN` quarantine | Always returns **`503 PROVIDER_NOT_CONFIGURED`** if env vars unset, or **`501 PROVIDER_EXECUTION_DISABLED`** if env vars set (until real vendor adapters replace stub) |
| **035 GST IRP Stub** (`server/financeControlsApi.ts:782-820`) | Checks `GST_IRP_CLIENT_ID`, `GST_IRP_CLIENT_SECRET`, `GST_IRP_GSTIN` | Must enforce immutable IRN/QR attachment to `gst_invoices` & `gst_adjustment_notes` | Fails closed (`503` / `501` unimplemented) — **zero** live NIC/IRP HTTP client on disk |

---

### 1.4 Sandbox-to-Production Cutover Checklist (All 13 Gated Destinations)

1. **Pre-Vendor Infrastructure & Secret Hygiene**
   - [ ] Populate secret manager (never commit `.env`) for all required vendor keys; add `CASHFREE_*`, `KYB_*`, `GST_IRP_*`, and `MSG91_*` / `TRAI_DLT_*` to `.env.example` once adapters are implemented.
   - [ ] Ensure `REQUIRE_DURABLE_WEBHOOK_STORE=true` and `NODE_ENV=production`; verify `server/db.ts` connects as non-superuser, non-bypassrls `app_runtime` role (`!rolsuper && !rolbypassrls`).
   - [ ] Mount `server/governanceSettingsApi.ts`, `server/financeControlsApi.ts`, `server/v4FinalAgencyOpsApi.ts`, and `server/remainingOps038Api.ts` in `server/index.ts` and apply `db/migration-slices/035_`, `037_`, `038_` cleanly in PG16.
2. **Razorpay Standard Payments (`buyer.invoices.payment-status`, `admin.adapters.payments`, `admin.adapters.webhooks`)**
   - [ ] Wire server-side payable verification inside `POST /api/integrations/razorpay/orders` (linking `booking_id` / `gst_invoices.id` total in paise) so `503 PAYABLE_VERIFICATION_REQUIRED` is safely removed.
   - [ ] Wire durable `atithi_v14.webhook_events` + tenant lookup + `payload_sha256` replay detection inside `POST /api/integrations/razorpay/payments/webhook` using `RAZORPAY_PAYMENTS_WEBHOOK_SECRET` (separate from `RAZORPAY_WEBHOOK_SECRET`), removing `503 DURABLE_STORE_REQUIRED`.
   - [ ] **Sandbox Test**: Trigger Razorpay test payment (`rzp_test_*`), verify order `amount` exact integer paise match, replay duplicate webhook (`200` idempotent), replay mutated payload (`409 PAYLOAD_FINGERPRINT_MISMATCH`), test invalid HMAC (`401`).
   - [ ] **Prod Flip**: Switch to `rzp_live_*`, confirm webhook secret rotation, test ₹1 live capture + refund & reconcile against `gst_invoices`.
3. **RazorpayX / NPCI Direct Bank DBT (`admin.approvals.payout-releases`, `admin.finance.payout-batches`, `admin.finance.dead-letter`, `agency.settlements.summary`, `agency.settlements.holds`, `worker.earnings.status`)**
   - [ ] Implement live `RazorpayXLiveAdapter` (extending `PayoutProviderAdapter` in `server/payoutWorker.ts`) plus status-polling reconciler for `DEAD_LETTER` (`[SUBMISSION_UNKNOWN_QUARANTINED]`) rows and fund-account lookup without storing raw bank accounts/IFSC in app logs.
   - [ ] Configure `RAZORPAY_WEBHOOK_TENANT_MAP` JSON (`{"acc_...": "<tenant_uuid>"}`) and verify `POST /api/webhooks/razorpay` transitions `payout_outbox` (`SENT -> PROCESSED / FAILED / REVERSED`), syncs `worker_payout_trackers` + `finance_worker_pay_terms`, and enforces `worker_fee_paise = 0` (`DIRECT_BANK_DBT`).
   - [ ] **Sandbox Test**: Dispatch RazorpayX test payout, simulate `payout.processed`, `payout.failed`, `payout.reversed` (verify partial reversal rejection / full reversal match), simulate 5xx timeout -> confirm `DEAD_LETTER` quarantine without duplicate bank transfer.
   - [ ] **Prod Flip**: Whitelist outbound NAT IP on RazorpayX dashboard, verify `RAZORPAYX_ACCOUNT_NUMBER` balance alerts, run controlled ₹100 internal staff DBT test with Maker!=Checker + MFA `admin_step_up_grants`.
4. **Meta WhatsApp Cloud API & MSG91 / TRAI DLT (`admin.adapters.messaging`, `admin.adapters.webhooks`)**
   - [ ] Wire durable `webhook_events` + `notification_outbox` persistence on `POST /api/integrations/whatsapp/webhook` and DB-backed consent + idempotency store on `POST /api/integrations/whatsapp/send`, replacing `503 DURABLE_STORE_REQUIRED` and `503 PERSISTENT_CONSENT_AND_IDEMPOTENCY_REQUIRED`.
   - [ ] Register Meta WABA templates (EN/TE/HI) and set `WHATSAPP_SANDBOX_MODE=true` + `WHATSAPP_SANDBOX_ALLOWLIST` during staging soak before flipping `WHATSAPP_PRODUCTION_ENABLED=true`.
   - [ ] **Gap to Build (`UNVERIFIED`)**: Implement MSG91 + TRAI DLT SMS client (`Sender ID`, `PE ID`, `Template ID` validation + DLT error mapping + fail-closed `503`) before claiming SMS fallback live.
5. **KYB / Bank Penny-Drop (`agency.onboarding.bank`) & Cashfree (`admin.adapters.payments`)**
   - [ ] **Gap to Build (`UNVERIFIED`)**: Implement real DigiLocker/MCA + RazorpayX/NPCI Penny-Drop adapter replacing `remainingOps038Api.ts` `501 PROVIDER_EXECUTION_DISABLED` stub; store only `SERVER_KYC_PEPPER`-hashed/masked bank & tax refs (`^X{2,8}[0-9A-Za-z]{2,6}$`), never raw PAN/Aadhaar/account numbers.
   - [ ] Decide whether Cashfree (`CASHFREE_*`) is removed from `governanceSettingsApi.ts` health check or implemented with full HMAC/idempotency parity; do **not** leave a half-wired health indicator in prod.
6. **Buyer ERP Integrations & Partner API Clients (`buyer.settings.integrations`, `admin.adapters.api-clients`)**
   - [ ] Implement missing buyer ERP settings schema & SSRF-hardened outbound webhook dispatcher (block RFC1918/link-local IPs, DNS rebinding protection, per-tenant HMAC secret envelope encryption).
   - [ ] Implement scoped B2B API client registry & key rotation for `admin.adapters.api-clients` (currently `GET /governance-settings/clients` only returns browser error/session telemetry).

---

## 2. `FEATURE_HELD_PENDING_035` Unhold Checklist (5 Blocked Invoice / Credit-Note Destinations)

> **ON-DISK STATUS FLAG CAVEAT (`UNVERIFIED`)**
> - A search across the entire workspace (`server/`, `src/`, `db/`, `docs/`, `engineering/`) returns **zero occurrences** of the literal identifier `FEATURE_HELD_PENDING_035`.
> - On disk, these 5 destinations are instead held via:
>   - `src/navigation/manifest.ts`: `planned(...)` entries (`capabilityStatus: 'PLANNED_BACKEND'`, `deliveryStatus: 'NOT_AVAILABLE'`, `verificationStatus: 'UNVERIFIED'`).
>   - `src/navigation/v4Finance09aBindings.ts`: `INTEGRATION_PENDING` bindings pointing to unmounted `AdminFinanceControlsPanel`, `BuyerInvoiceControlsPanel`, and `AgencySettlementControlsPanel`.

### 2.1 The 5 Blocked Destinations

| # | Destination ID | Role Scope | Isolated Panel & Endpoint (`server/financeControlsApi.ts`, Unmounted) |
|---|---|---|---|
| 1 | `admin.finance.credit-notes` | `ADMIN` | `AdminFinanceControlsPanel.tsx` -> `GET/POST /api/v1/finance-controls/proposals` (`CN_ISSUE` / `DN_ISSUE`), `POST /proposals/:id/decide`, `GET /exports/preview`, `POST /exports/generate` |
| 2 | `buyer.invoices.fy-schedule` | `BUYER` (own-scope `org_user_id`) | `BuyerInvoiceControlsPanel.tsx` -> `GET /api/v1/finance-controls/fy-summary` |
| 3 | `buyer.invoices.gst-downloads` | `BUYER` (own-scope `org_user_id`) | `BuyerInvoiceControlsPanel.tsx` -> `GET /api/v1/finance-controls/exports/preview`, `POST /exports/generate`, `GET /exports/:id/download` (`DRAFT - NOT CA APPROVED` PDF / Tally XML / Zoho CSV) |
| 4 | `buyer.invoices.credit-notes` | `BUYER` (own-scope `org_user_id`) | `BuyerInvoiceControlsPanel.tsx` -> `GET /api/v1/finance-controls/fy-summary` (CN/DN adjustment ledger view) |
| 5 | `agency.settlements.invoices` | `AGENCY` (own-scope `org_user_id`) | `AgencySettlementControlsPanel.tsx` -> `GET /api/v1/finance-controls/fy-summary`, `POST /exports/generate` |

### 2.2 Mandatory Pre-Unhold Checklist (Must Pass 100% Before Promoting Out of Held State)

- [ ] **1. Flag & Manifest Alignment (`UNVERIFIED` -> Explicit Gate)**
  - Confirm whether `FEATURE_HELD_PENDING_035` exists on target branch `audit/v4-isolated-slices@a566f9a`; if flipping in `manifest.ts` + server feature gates, require **all** checklist items below before changing `deliveryStatus` / `verificationStatus` from `PLANNED_BACKEND` / `UNVERIFIED`.
- [ ] **2. PG16 Migration Promotion (`035_`)**
  - Promote `db/migration-slices/035_v4_09a_finance_gst_tally.sql` into `db/migrations/` (double-apply idempotent).
  - Verify against live PG16 under restricted `app_runtime` role: `ENABLE` + `FORCE ROW LEVEL SECURITY`, `require_tenant_id()`, `SELECT + INSERT` grants only, `deny_row_mutation()` blocking `UPDATE`/`DELETE`/`TRUNCATE`, additive `FINANCE_CONTROL` check on `unified_approval_decisions`, `chk_finance_export_artifacts_watermark_no_ca`, and DB-level `guard_finance_tds_posting()` trigger + unique indexes (`uq_finance_tds_entries_proposal`, `uq_finance_decision_mfa`).
- [ ] **3. Mount & Auth/RBAC Cutover in `server/index.ts`**
  - Mount `handleFinanceControlsApi` for `/api/v1/finance-controls/*` in `server/index.ts`.
  - Confirm fail-closed `401` on invalid/expired durable product session, `503 DB_ROLE_UNSAFE` if PG role has `SUPERUSER`/`BYPASSRLS`, strict own-scope filtering (`org_user_id = principal.userId`) for `BUYER` and `AGENCY` (cross-tenant/cross-org `403`/`404`), and `Maker != Checker` + consumed MFA `admin_step_up_grants` (`<= 300s`) for `CN_ISSUE` / `DN_ISSUE` / `PERIOD_CLOSE` / `PERIOD_REOPEN` / `TDS_ENTRY_APPROVE`.
- [ ] **4. Fix Rule 46 Serial Format Divergence (`waveEApi.ts` vs `financeControlsApi.ts`)**
  - **Defect observed on disk**: Both `server/waveEApi.ts` (`formatRule46Serial`) and `server/financeControlsApi.ts:1857-1866` increment `atithi_product_v1.gst_serial_counters` for `'CN'`/`'DN'`, **but produce incompatible serial formats**:
    - `waveEApi.ts:108`: `AO${fyDigits}${docKind}${seq.padStart(6, '0')}` (e.g. `AO2627CN000001`, 14 chars <= 16 Rule 46 cap).
    - `financeControlsApi.ts:1866`: `${adjKind}${fyDigits}-${seq.padStart(5, '0')}` (e.g. `CN2627-00001`).
  - Converge `financeControlsApi.ts` onto `formatRule46Serial()` (<= 16 chars, canonical Rule 46 GSTIN-level sequence) so no invoice/CN serial series splits format mid-FY.
- [ ] **5. Fix Monthly Export Filter & `LIMIT 100` Silent Truncation (`financeControlsApi.ts:2665-2674`)**
  - **Defect observed on disk**: `POST /api/v1/finance-controls/exports/generate` queries `gst_invoices` filtered only by `gi.fy_code` with hardcoded `LIMIT 100`, **ignoring `periodMonth` (`YYYY-MM`)** and returning no truncation warning if >100 invoices exist in the FY.
  - Fix query to filter by the requested `periodMonth` (or full FY explicitly) and paginate/abort cleanly when exceeding export threshold so statutory Tally/Zoho/PDF exports cannot omit invoices silently.
- [ ] **6. Live GST IRP (NIC e-Invoice) Signing Before Removing `DRAFT` Watermark**
  - Implement real GST IRP client using `GST_IRP_CLIENT_ID`, `GST_IRP_CLIENT_SECRET`, `GST_IRP_GSTIN` to mint IRN + signed QR for B2B `gst_invoices` and `gst_adjustment_notes` where aggregate turnover threshold applies.
  - Keep `chk_finance_export_artifacts_watermark_no_ca` active in DB (`watermark_text` must equal `'DRAFT - NOT CA APPROVED'`) until both CA sign-off and IRP/GSTR-1 reconciliation pass.
- [ ] **7. Formal Chartered Accountant Sign-Off (`PENDING_PROVISION`)**
  - Obtain written **CA sign-off** (`CA_SAC_TDS_SIGN_OFF` — currently `PENDING_PROVISION` in `v4_pack_gst_invoice_tally_zoho_export_spec.json` and `STATUTORY_REGISTER_DISCLAIMER` in `server/waveLApi.ts`) covering SAC codes (`998519` / staffing vs hospitality), CGST/SGST vs IGST place-of-supply rules, Rule 46 sequential numbering, Section 194C/194J TDS rates, and Tally XML / Zoho Books CSV schemas.
- [ ] **8. End-to-End & PG16 Verification**
  - Execute `server/financeControlsApi.test.ts` + PG16 integration suite + Playwright EN/TE/HI UI checks for all 3 isolated panels (`AdminFinanceControlsPanel`, `BuyerInvoiceControlsPanel`, `AgencySettlementControlsPanel`) with zero console/network errors before flipping `manifest.ts` to `VERIFIED`.

---

## 3. `finance_worker_pay_terms` Production Writer Requirements (4 Blocked `worker.earnings.*` Destinations)

### 3.1 The 4 Blocked `worker.earnings.*` Destinations

| # | Destination ID | Intended Responsibility | Panel / Read Binding on Disk |
|---|---|---|---|
| 1 | `worker.earnings.statements` | Itemized shift pay breakdown (base + overtime + bonus = gross = net DBT, Rs.0 fee) & monthly summaries | `WorkerPayStatementsPanel.tsx` -> `GET /api/v1/finance-controls/worker-statements` (**unmounted**) |
| 2 | `worker.earnings.overtime` | Shift-level approved overtime minutes (`0..1440`) & exact `overtime_paise` payout attribution | `WorkerPayStatementsPanel.tsx` (`approvedOvertimeMinutes`, `overtimePaise`) |
| 3 | `worker.earnings.zero-fee` | Cryptographic/UI/ledger guarantee: `worker_fee_paise = '0'`, `zeroWorkerFee = true`, `walletSupported = false`, `DIRECT_BANK_DBT` | `WorkerPayStatementsPanel.tsx` strict Zod literal assertions + `035_` DB CHECK constraints |
| 4 | `worker.earnings.history` | Keyset-paginated (`createdAt` / `id`, 25 default / 100 max) own-scope historical worker DBT payout statements & masked bank ref | `WorkerPayStatementsPanel.tsx` -> `GET /api/v1/finance-controls/worker-statements` (keyset) |

### 3.2 Exact Schema & Invariant Contract Observed on Disk (`035_:504-562`)

Table: `atithi_product_v1.finance_worker_pay_terms` (append-only, `FORCE ROW LEVEL SECURITY`, `app_runtime` granted `SELECT, INSERT` **only**, `deny_row_mutation()` trigger on `UPDATE`/`DELETE`/`TRUNCATE`):

| Column | Type & DB Constraints (`035_v4_09a_finance_gst_tally.sql`) | Mandatory Production Writer Rules |
|---|---|---|
| `id` | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | Generated by PG16 |
| `tenant_id` | `UUID NOT NULL REFERENCES atithi_product_v1.tenants(id) ON DELETE RESTRICT` | Must come exclusively from verified session/tx context (`require_tenant_id()`) |
| `worker_id` | `UUID NOT NULL` + composite FK `(tenant_id, worker_id) -> users(tenant_id, id) ON DELETE RESTRICT` | Must match approved shift/worker assignment (`WORKER` user) |
| `booking_id` | `UUID NULL` + composite FK `(tenant_id, booking_id) -> bookings(tenant_id, id) ON DELETE RESTRICT` | Set to shift `booking_id` when shift-originated (never dangling UUID) |
| `payout_tracker_id` | `UUID NULL` + composite FK `(tenant_id, payout_tracker_id) -> worker_payout_trackers(tenant_id, id) ON DELETE RESTRICT` | **Must be populated atomically** linking to the companion `worker_payout_trackers` row created on closeout |
| `fy_code` | `TEXT NOT NULL CHECK (fy_code ~ '^[0-9]{2}-[0-9]{2}$')` | Derived via canonical `deriveIndianFyCode(istShiftDate)` (IST Apr 1 -> Mar 31) |
| `period_month` | `TEXT NOT NULL CHECK (period_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')` | Derived from shift settlement IST date (`YYYY-MM`) |
| `base_pay_paise` | `BIGINT NOT NULL CHECK (base_pay_paise >= 0)` | Exact integer paise from verified shift rate/booking contract (no float arithmetic) |
| `overtime_paise` | `BIGINT NOT NULL CHECK (overtime_paise >= 0)` | Computed strictly from buyer/supervisor-approved overtime minutes (`0` when unapproved) |
| `bonus_paise` | `BIGINT NOT NULL CHECK (bonus_paise >= 0)` | Computed strictly from verified shift bonus terms (`>= 0`) |
| `worker_fee_paise` | `BIGINT NOT NULL DEFAULT 0 CHECK (worker_fee_paise = 0)` | **ALWAYS `0`** — zero platform fee, zero withdrawal fee, zero convenience deduction |
| `gross_payable_paise` | `BIGINT NOT NULL CHECK (gross_payable_paise = base_pay_paise + overtime_paise + bonus_paise)` | Exact sum of components |
| `net_dbt_paise` | `BIGINT NOT NULL CHECK (net_dbt_paise = gross_payable_paise AND worker_fee_paise = 0)` | Exact 100% pass-through (`net === gross`) |
| `settlement_channel` | `TEXT NOT NULL DEFAULT 'DIRECT_BANK_DBT' CHECK (settlement_channel = 'DIRECT_BANK_DBT')` | Always `'DIRECT_BANK_DBT'`; **no wallet**, no ledger-stored balance, no TDS deduction on worker DBT (`worker_fee_paise = 0`) |
| `approved_overtime_minutes` | `INTEGER NOT NULL DEFAULT 0 CHECK (approved_overtime_minutes BETWEEN 0 AND 1440)` | Clamped/validated against shift attendance & approval record (`0..1440`) |
| `bank_ref_masked` | `TEXT NULL CHECK (bank_ref_masked IS NULL OR bank_ref_masked ~ '^X{2,8}[0-9A-Za-z]{2,6}$')` | **Strict mask regex**: e.g. `'XXXX1234'` (**note**: `waveBApi.ts:951` uses `'****0000'` with asterisks `*`, which **fails** `^X{2,8}[0-9A-Za-z]{2,6}$`!). Never store raw account numbers, IFSC, UPI IDs, PAN, or Aadhaar. |
| `idempotency_key` | `TEXT NOT NULL CHECK (length(trim(idempotency_key)) > 0)` + `UNIQUE (tenant_id, worker_id, idempotency_key)` (`uq_finance_worker_pay_terms_idem`) | Deterministic key, e.g. `shift-pay:<bookingId>:<workerId>` (or `<payoutTrackerId>`) so retries never double-credit |
| `created_at` | `TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()` | Keyset pagination tie-breaker `(created_at, id)` |

### 3.3 Exact Production Writer Gap Observed on Disk

1. **Zero `INSERT` statements in `server/`**: A repository-wide grep confirms `INSERT INTO atithi_product_v1.finance_worker_pay_terms` exists **only** in `server/financeControlsApi.test.ts:2323` (unit/integration test fixture). Production code (`server/financeControlsApi.ts:2424`) only `SELECT`s from it.
2. **Wave B closeout gap (`server/waveBApi.ts:944-964`)**: When a shift reaches `FINANCE_APPROVED`, `waveBApi.ts` currently inserts into `atithi_product_v1.worker_payout_trackers` with:
   - hardcoded `bank_account_masked = '****0000'` (asterisk format — incompatible with `035_` regex `^X{2,8}[0-9A-Za-z]{2,6}$` and not drawn from verified worker bank KYC profile),
   - hardcoded `status = 'SCHEDULED_SANDBOX'`,
   - single lump-sum `amount_paise` with **no** `base_pay_paise` / `overtime_paise` / `bonus_paise` breakdown, **no** `approved_overtime_minutes`, and **no** insert into `finance_worker_pay_terms`.
3. **Payout Webhook / Outbox Decoupling**: `server/webhooks.ts` (`POST /api/webhooks/razorpay`) updates `atithi_v14.payout_outbox` & `payout_reversals`, but does **not** bridge settlement completion (`payout.processed` UTR -> `worker_payout_trackers.utr_ref`) or expose settled DBT references back into the product-schema statement views.

### 3.4 Required Production Writer Implementation Contract

1. **Single Atomic Shift-Close Writer Transaction (`withTenantTx`)**:
   - Inside the shift finance-approval / closeout transaction (and any overtime-adjustment approval flow), execute in **one ACID transaction**:
     1. Lock the shift / booking / attendance / approved overtime records (`FOR UPDATE`), ensuring shift is in verified `FINANCE_APPROVED` state and not already closed (`uq_finance_worker_pay_terms_idem`).
     2. Look up the worker's verified masked bank destination suffix (strictly formatted `^X{2,8}[0-9A-Za-z]{2,6}$`, e.g. `XXXX` + last 4 digits from encrypted/tokenized beneficiary profile — or `NULL` if bank onboarding is incomplete, in which case block payout dispatch until `agency.onboarding.bank` / worker KYC penny-drop succeeds).
     3. `INSERT INTO atithi_product_v1.worker_payout_trackers (...)` **first** (`RETURNING id`), setting initial status `QUEUED` (sandbox/live gated by `RazorpayXSandboxAdapter` / `RazorpayXLiveAdapter`) and enqueuing into `atithi_v14.payout_outbox`.
     4. `INSERT INTO atithi_product_v1.finance_worker_pay_terms (...)` **in the same transaction** with `payout_tracker_id`, `booking_id`, IST-derived `fy_code` + `period_month`, exact `BigInt` integer paise components (`base_pay_paise`, `overtime_paise`, `bonus_paise`, `worker_fee_paise = 0`, `gross_payable_paise`, `net_dbt_paise`), `settlement_channel = 'DIRECT_BANK_DBT'`, `approved_overtime_minutes`, masked `bank_ref_masked`, and deterministic `idempotency_key` (`ON CONFLICT (tenant_id, worker_id, idempotency_key) DO NOTHING` with payload verification).
2. **Strict Immutable Correction Model (No `UPDATE` / `DELETE` Ever)**:
   - Because `finance_worker_pay_terms` rejects all `UPDATE`/`DELETE`/`TRUNCATE` at the PG16 trigger level, post-close overtime corrections or bonuses **must** append a new immutable `finance_worker_pay_terms` row (referencing an adjustment `idempotency_key` and new `payout_tracker_id`), never mutate historical rows.
3. **UI Contract Preservation (`WorkerPayStatementsPanel.tsx`)**:
   - Response from `GET /api/v1/finance-controls/worker-statements` must preserve exact API invariants asserted by `WorkerPayStatementsPanel.tsx`:
     - `workerFeePaise: '0'` (string literal)
     - `zeroWorkerFee: true`
     - `walletSupported: false`
     - `settlementChannel: 'DIRECT_BANK_DBT'`
     - Paise fields serialized as unsigned base-10 integer strings (`^[0-9]+$`) to prevent IEEE-754 float precision loss.
4. **Go-Live Acceptance Tests Required Before Unholding `worker.earnings.*`**:
   - [ ] PG16 concurrency test: parallel closeouts on same `(tenant_id, worker_id, booking_id)` produce **exactly 1** `worker_payout_trackers` row and **exactly 1** `finance_worker_pay_terms` row (`409` or idempotent replay, zero duplicate DBTs).
   - [ ] Cross-worker isolation test: `WORKER` token A cannot read `WORKER` B rows (`ownerSql = 'worker_id = $1::uuid'`), `BUYER` and `AGENCY` tokens receive `403 FORBIDDEN`.
   - [ ] Negative/PII/Fee invariant test: any attempt to write `worker_fee_paise > 0`, `net_dbt_paise != gross_payable_paise`, `settlement_channel != 'DIRECT_BANK_DBT'`, `approved_overtime_minutes > 1440`, or `'****0000'`/`raw account` fails closed at PG16 constraint level.
   - [ ] Live RazorpayX webhook round-trip: `payout.processed` UTR reconciles cleanly to worker settlement status (`worker.earnings.status`) with zero wallet UI elements.
