# `docs/PRODUCTION_ENV_VARS_MASTER_MATRIX.md` — AtithiOps V4 Zero-Secret Production Environment Matrix

> **STRICT ZERO-SECRET POLICY**
> - This document lists **environment variable names ONLY** — **NEVER** store or print real keys, tokens, passwords, HMAC secrets, peppers, or `.env` files in Git or documentation.
> - **Frontend Bundle Rule:** **`0 VITE_*` secret variables** are permitted (`grep -rnIE 'VITE_' src/ server/ .env.example index.html` = `0` matches). All credentials and cryptographic material stay strictly server-side (`process.env`).
> - **Vendor Cutover Baseline:** `VERIFIED = 0 / 288`. Vendor credentials not yet provisioned remain unset (`TBD_FROM_VENDOR`) so endpoints **fail closed (`503` / `501`)** rather than running synthetic fallbacks.

---

## 1. Core Authentication, Sessions & Cryptography

| Env Var Name | Required / Optional | Fail-Closed Behavior When Missing | Rotation Cadence | KMS / Vault Owner |
|---|---|---|---|---|
| `SESSION_SECRET` | **REQUIRED** (`>= 32` random bytes) | Legacy/core session verification & fallback OTP secret fail closed (`401` / `503`); server refuses unsafe production boot without secret | **90 days** *(dual-verify overlap or forced re-login)* | **Platform Security** (KMS Secret Manager) |
| `PRODUCT_SESSION_SECRET` | **REQUIRED** (`>= 32` random bytes) | Product shell cookie/Bearer session verification (`__Host-ao_session`) fails closed `401` / startup error; **must differ from `SESSION_SECRET`** | **90 days** *(with session invalidation window)* | **Platform Security** (KMS Secret Manager) |
| `OTP_HMAC_SECRET` | **REQUIRED** (`>= 32` random bytes) | `POST /api/v1/shell/auth/otp-request` & `otp-verify` fail closed **`503 OTP_SECRET_MISSING`** in production (refuses dev fallback) | **90 days** *(invalidate active 300s OTP challenges on cutover)* | **Platform Security** (KMS Secret Manager) |
| `INTERNAL_API_TOKEN` | **REQUIRED** (`>= 32` random bytes) | Admin/system internal routes (`/api/integrations/whatsapp/send`, internal cron/worker triggers) fail closed `401` / `403` / `503` | **60–90 days** *(zero-downtime dual-token header transition)* | **Platform Infra & Security** |
| `QR_SIGNING_SECRET` | **REQUIRED** (`>= 32` random bytes) | Attendance gate QR issuance (`qr_grants`) & offline/online token verification fail closed `503` / reject signature `401` | **90 days** *(after max 15m offline QR TTL expires)* | **Platform Security** (KMS Secret Manager) |
| `OVERRIDE_SIGNING_SECRET` | **REQUIRED** (`>= 32` random bytes) | Supervisor emergency attendance override token signing & verification fail closed `503` / reject `401` | **90 days** | **Platform Security** (KMS Secret Manager) |
| `SERVER_KYC_PEPPER` | **REQUIRED** (`>= 32` random bytes, KMS-pinned) | Masked KYC/Aadhaar/bank identity HMAC hashing fails closed `503` (prevents unsalted/reversible document hashing) | **Immutable per key-version** *(versioned re-hash migration if rotated; NEVER discard without re-keying)* | **Platform Security + DPO** (Dedicated KMS Key) |
| `ADMIN_MFA_ENC_KEY` | **REQUIRED** (32-byte AES-256-GCM key) | `ADMIN` TOTP secret enrollment, decryption, and `X-MFA-Step-Up` verification fail closed `503` | **180 days** *(envelope KMS key rotation / key-version wrapping)* | **Platform Security** (KMS Key Ring) |
| `ENFORCE_ADMIN_MFA_STEP_UP` | **REQUIRED** (`true` in prod) | Sensitive admin/governance/finance actions must treat missing/non-`true` in prod as non-compliant (`NO-GO` gate; step-up grants remain enforced) | **Static policy flag** *(audited via CI/config check)* | **Platform Security & Compliance** |
| `PRODUCT_DEMO_PASSWORD_MAP` | **FORBIDDEN IN PROD** (Optional dev/CI only) | When unset in production, demo credential shortcuts are completely disabled (`401` for non-provisioned users) | **N/A — Must be unset/empty in production** | **Platform Infra** |

---

## 2. PostgreSQL Database & Core Runtime Controls

| Env Var Name | Required / Optional | Fail-Closed Behavior When Missing | Rotation Cadence | KMS / Vault Owner |
|---|---|---|---|---|
| `DATABASE_URL` | **REQUIRED** (Runtime **`app_runtime`** ONLY) | All API/DB routes fail closed **`503 DB_UNAVAILABLE`**; if connected role has `rolsuper` or `rolbypassrls`, fail closed **`503 DB_ROLE_UNSAFE`** (`NOINHERIT NOBYPASSRLS` mandatory) | **30–90 days** *(IAM/Cloud SQL auth or dual-user password swap)* | **DB Admin / Platform Infra** |
| `MIGRATION_DATABASE_URL` *(CI / Deploy Job Only — **NEVER** in app runtime env)* | **REQUIRED FOR DEPLOY/CI ONLY** (Migration owner role) | App runtime **must NOT** receive DDL/owner credentials; CI/deploy migration job stops with `ON_ERROR_STOP=1` if unset | **Per-deploy ephemeral / 30 days** *(isolated from app runtime vault)* | **DB Admin / Release Engineering** |
| `PGHOST`, `PGDATABASE`, `PGUSER`, `PGPASSWORD` | **OPTIONAL** *(if `DATABASE_URL` set; discrete libpq fallback)* | Same `503 DB_UNAVAILABLE` / `503 DB_ROLE_UNSAFE` if pool cannot authenticate cleanly as `app_runtime` | **30–90 days** *(only `app_runtime` creds in runtime vault)* | **DB Admin / Platform Infra** |
| `PGSSLMODE` | **REQUIRED** (`verify-full` / `require` in prod) | Rejects unencrypted PG transport in production VPC/Cloud SQL if enforced by DB server | **Static policy flag** + **365d TLS CA/cert** | **DB Admin / Platform Infra** |
| `PORT` | **REQUIRED** (`3000` default) | Server fails to bind or defaults per container runtime contract (`3000` in AI Studio/Cloud Run) | **Static** | **Platform Infra** |
| `NODE_ENV` | **REQUIRED** (`production`) | Enforces prod fail-closed checks (`REQUIRE_DURABLE_WEBHOOK_STORE`, cookie `Secure` flag, disables dev fallbacks) | **Static** | **Platform Infra** |
| `ALLOWED_ORIGINS` | **REQUIRED** (Exact HTTPS origins, no `*`) | Cookie-session mutating CSRF `Origin` validator rejects unknown/missing origins with **`403 CSRF_INVALID`** | **Per domain change** | **Platform Security** |
| `APP_PUBLIC_BASE_URL` | **REQUIRED** (`https://app.<domain>`) | Invite/email link builders fail closed **`503 PROVIDER_UNAVAILABLE`** (prevents `Host`-header link poisoning) | **Per domain change** | **Platform Infra** |
| `APP_TIMEZONE` | **OPTIONAL** (`Asia/Kolkata` default) | Falls back to `Asia/Kolkata` for Indian FY (`YY-YY`) & quiet-hour cutoffs (`22:00–07:00 IST`) | **Static** | **Engineering** |
| `LOG_LEVEL` | **OPTIONAL** (`info` in prod; never `trace` w/ payloads) | Defaults safely to `info` with PII scrubber active | **Static** | **Platform Infra** |
| `MAINTENANCE_MODE` | **OPTIONAL** (`false` normal; `true` emergency drain) | Mutating routes fail closed **`503 MAINTENANCE_MODE`** when `'true'` | **Incident-driven** | **On-Call SRE** |

---

## 3. Payment, DBT Payout & Statutory Tax Vendor Gates

| Env Var Name | Required / Optional | Fail-Closed Behavior When Missing | Rotation Cadence | KMS / Vault Owner |
|---|---|---|---|---|
| `PAYMENT_PROVIDER` | **REQUIRED** (`razorpay` when live; `sandbox` while held) | Unset / non-live disables live order/payout dispatch (`503 PROVIDER_NOT_CONFIGURED` / sandbox lock) | **Static / feature-gate** | **FinOps + Engineering** |
| `RAZORPAY_KEY_ID` | **REQUIRED_WHEN_PAYMENTS_LIVE** | `POST /api/integrations/razorpay/orders` fails closed **`503 NOT_CONFIGURED`** (and `503 PAYABLE_VERIFICATION_REQUIRED` until DB payable wired) | **90 days** *(or immediate on key compromise)* | **FinOps + Platform Security** |
| `RAZORPAY_KEY_SECRET` | **REQUIRED_WHEN_PAYMENTS_LIVE** | Order API Basic Auth fails closed **`503 NOT_CONFIGURED`**; zero mock order creation | **90 days** | **FinOps + Platform Security** |
| `RAZORPAY_PAYMENTS_WEBHOOK_SECRET` | **REQUIRED_WHEN_PAYMENTS_LIVE** | `POST /api/integrations/razorpay/payments/webhook` fails closed **`503 RAZORPAY_PAYMENTS_WEBHOOK_SECRET_NOT_CONFIGURED`** (**never** falls back to `RAZORPAY_WEBHOOK_SECRET`); bad HMAC → `401` | **90 days** *(zero-downtime dual-secret support during cutover)* | **FinOps + Platform Security** |
| `RAZORPAYX_KEY_ID` | **REQUIRED_WHEN_DBT_LIVE** | `RazorpayXSandboxAdapter.isConfigured()` returns `false`; `runPayoutDispatchCycle` skips (`PROVIDER_NOT_CONFIGURED`) & `038_` returns `503` | **90 days** | **FinOps + Platform Security** |
| `RAZORPAYX_KEY_SECRET` | **REQUIRED_WHEN_DBT_LIVE** | Same as `RAZORPAYX_KEY_ID`; live DBT adapter refuses egress | **90 days** | **FinOps + Platform Security** |
| `RAZORPAYX_ACCOUNT_NUMBER` | **REQUIRED_WHEN_DBT_LIVE** | Same as `RAZORPAYX_KEY_ID`; prevents debiting an unconfigured/wrong bank account | **Per banking/escrow account change** | **FinOps / CA** |
| `RAZORPAY_WEBHOOK_SECRET` | **REQUIRED_WHEN_DBT_LIVE** | `POST /api/webhooks/razorpay` fails closed **`503 WEBHOOK_SECRET_NOT_CONFIGURED`**; invalid `x-razorpay-signature` → `401` | **90 days** | **FinOps + Platform Security** |
| `RAZORPAY_WEBHOOK_TENANT_MAP` | **REQUIRED_WHEN_DBT_LIVE** *(multi-tenant JSON)* | `POST /api/webhooks/razorpay` fails closed **`503 WEBHOOK_TENANT_MAPPING_NOT_CONFIGURED`** or **`403 UNMAPPED_WEBHOOK_ACCOUNT`** (never trusts `x-tenant-id`) | **Per tenant onboarding / RazorpayX account add** | **Platform Security + FinOps** |
| `RAZORPAY_WEBHOOK_TENANT_ID` | **OPTIONAL** *(single-tenant UUID fallback only)* | Used only if `RAZORPAY_WEBHOOK_TENANT_MAP` is unset; else `503 WEBHOOK_TENANT_MAPPING_NOT_CONFIGURED` | **Static per single-tenant pilot** | **Platform Security** |
| `REQUIRE_DURABLE_WEBHOOK_STORE` | **REQUIRED** (`true` in prod) | Forces webhook handlers to fail closed **`503 DURABLE_STORE_REQUIRED`** whenever PG `webhook_events` store is unavailable or unwired | **Static policy flag** | **Platform Security** |
| `GST_IRP_CLIENT_ID`, `GST_IRP_CLIENT_SECRET`, `GST_IRP_GSTIN` | **REQUIRED_WHEN_035_UNHELD** *(NIC e-Invoice)* | `financeControlsApi.ts` e-Invoice signing fails closed (`503` / `501`); exports stay watermarked `DRAFT - NOT CA APPROVED` | **90 days** *(per NIC portal password/client policy)* | **FinOps / CA + Platform Security** |
| `CASHFREE_APP_ID`, `CASHFREE_SECRET_KEY`, `CASHFREE_WEBHOOK_SECRET` | **OPTIONAL / UNUSED** *(health check only; zero client on disk)* | `governanceSettingsApi.ts` reports `NOT_CONFIGURED`; no live Cashfree path exists on disk | **90 days** *(if activated later; otherwise purge from health check)* | **FinOps + Platform Security** |

---

## 4. DLT SMS, Meta WhatsApp, Aadhaar/eKYC & Transactional Email Gates

| Env Var Name | Required / Optional | Fail-Closed Behavior When Missing | Rotation Cadence | KMS / Vault Owner |
|---|---|---|---|---|
| `SMS_PROVIDER`, `SMS_API_KEY`, `SMS_WEBHOOK_HMAC_SECRET` | **REQUIRED_WHEN_SMS_LIVE** *(currently `TBD_FROM_VENDOR`)* | Outbound DLT SMS OTP & fallback alerts fail closed **`503 PROVIDER_UNAVAILABLE`**; DLR webhook rejects unsigned requests `401` / `503` | **90 days** *(API key & DLR HMAC)* | **Platform Security + Ops Admin** |
| `TRAI_DLT_ENTITY_ID`, `TRAI_DLT_SENDER_ID`, `TRAI_DLT_TEMPLATE_OTP`, `TRAI_DLT_TEMPLATE_ALERT` | **REQUIRED_WHEN_SMS_LIVE** *(regulatory TRAI IDs)* | Unapproved/missing DLT template blocks dispatch (`503 PROVIDER_UNAVAILABLE` / `422 TEMPLATE_NOT_DLT_APPROVED`) | **Per TRAI DLT portal update / annual renewal** | **Ops Admin + Legal-Compliance** |
| `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_WABA_ID`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN` | **REQUIRED_WHEN_WA_LIVE** | `GET /whatsapp/webhook` → `503 WHATSAPP_VERIFY_TOKEN_NOT_CONFIGURED`; `POST /whatsapp/webhook` → `503 WHATSAPP_APP_SECRET_NOT_CONFIGURED` (+ `503 DURABLE_STORE_REQUIRED`) | **60–90 days** *(Meta system-user token & App Secret)* | **Platform Security + Ops Admin** |
| `WHATSAPP_SANDBOX_MODE`, `WHATSAPP_PRODUCTION_ENABLED`, `WHATSAPP_SANDBOX_ALLOWLIST` | **REQUIRED_POLICY_FLAGS** (`SANDBOX=true`, `PROD=false` until cutover) | `WHATSAPP_SANDBOX_MODE=false` fails closed **`503 PERSISTENT_CONSENT_AND_IDEMPOTENCY_REQUIRED`**; `sendTemplateMessage()` blocks live sends unless `WHATSAPP_PRODUCTION_ENABLED=true` | **Cutover-controlled** | **Platform Security + Release Owner** |
| `EKYC_PROVIDER`, `KYB_PROVIDER_API_KEY`, `KYB_CLIENT_SECRET`, `KYB_WEBHOOK_SECRET`, `DIGILOCKER_CLIENT_ID`, `DIGILOCKER_CLIENT_SECRET` | **REQUIRED_WHEN_KYC_LIVE** *(currently `TBD_FROM_VENDOR`)* | `agency.onboarding.bank` & eKYC sessions fail closed **`503 PROVIDER_NOT_CONFIGURED`** / **`501 PROVIDER_EXECUTION_DISABLED`**; zero raw Aadhaar accepted (`RAW_AADHAAR_RE`) | **90 days** *(OAuth/API secrets & webhook HMAC)* | **Platform Security + DPO** |
| `EMAIL_PROVIDER`, `EMAIL_API_KEY`, `EMAIL_FROM_ADDRESS`, `EMAIL_REPLY_TO`, `EMAIL_WEBHOOK_SECRET` | **REQUIRED_WHEN_EMAIL_LIVE** *(blocks `admin.access.invitations`)* | `admin.access.invitations` & outbound notices fail closed **`503 PROVIDER_UNAVAILABLE`**; bounce webhook rejects missing secret `503` / bad HMAC `401` | **90 days** *(SMTP/API key & webhook HMAC; annual DKIM 2048-bit rotation)* | **Platform Infra + Platform Security** |

---

## 5. Pre-Deploy Verification Checks (Zero-Secret Audit)

1. **No Secrets Committed:** `node scripts/check-secrets.mjs --require-dist` exits `0` (`SECRETS=0`).
2. **Zero Client Env Exposure:** `grep -rnIE 'VITE_' src/ server/ .env.example index.html` returns `0` matches.
3. **Restricted DB Role Check:** Runtime vault injects **only** `app_runtime` credentials (`NOINHERIT NOBYPASSRLS`); `MIGRATION_DATABASE_URL` is strictly scoped to CI / migration jobs and purged before runtime containers boot.
4. **Fail-Closed Dry Run:** Starting server with `TBD_FROM_VENDOR` / empty vendor keys returns **`503`** (never `200` mock success) on gated payout, SMS, eKYC, WhatsApp, and `admin.access.invitations` endpoints.
