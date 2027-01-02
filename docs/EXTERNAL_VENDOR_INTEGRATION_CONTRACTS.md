# `docs/EXTERNAL_VENDOR_INTEGRATION_CONTRACTS.md` — AtithiOps V4 External Vendor Integration Contracts

> **CURRENT STATUS: `VERIFIED = 0 / 288` · `PENDING_VENDOR_CREDENTIALS` (`NO-GO` FOR LIVE TRAFFIC)**
> - No live external vendor credentials are provisioned in this repository or runtime environment.
> - Every credential variable below uses the explicit unassigned marker `TBD_FROM_VENDOR` — **never commit real keys, client secrets, webhook secrets, or peppers to Git**.
> - Every integration endpoint and worker below **must fail closed** (`503 PROVIDER_UNAVAILABLE`, `503 PROVIDER_NOT_CONFIGURED`, `503 DURABLE_STORE_REQUIRED`, or `501 PROVIDER_EXECUTION_DISABLED`) whenever credentials, HMAC secrets, durable idempotency stores, or verified webhook routes are missing.

---

## Global Fail-Closed & Security Baseline (Applies to All 4 Vendors)

| Control Surface | Mandatory Contract |
|---|---|
| **Fail-Closed HTTP Semantics** | Missing vendor credentials, missing HMAC secrets, or disabled live egress flags **MUST** return HTTP `503` (`PROVIDER_UNAVAILABLE` / `PROVIDER_NOT_CONFIGURED`) or `501` (`PROVIDER_EXECUTION_DISABLED`) — **never** return HTTP `200` mock success, synthetic UTRs, synthetic IRNs, or stubbed OTP delivery in production. |
| **Raw-Body Webhook Verification** | Every inbound webhook route **MUST** read unparsed raw request bytes **before** JSON deserialization, verify HMAC signature via constant-time `crypto.timingSafeEqual`, reject empty/malformed signatures with `401`, and return `503` if the webhook secret is `TBD_FROM_VENDOR` / empty. |
| **Tenant Resolution** | Inbound vendor webhooks **MUST NEVER** trust `x-tenant-id` or unauthenticated headers. Resolve `tenant_id` strictly from server-side provider-account mapping (`RAZORPAY_WEBHOOK_TENANT_MAP` / `provider_account_id -> tenant_uuid`) or verified correlation lookup; reject unmapped accounts with `403 UNMAPPED_WEBHOOK_ACCOUNT`. |
| **Durable Idempotent Inbox** | Persist `(tenant_id, provider, provider_event_id)` + SHA-256 `payload_fingerprint` in an immutable table (`atithi_v14.webhook_events` / `atithi_product_v1.provider_webhook_events`) **before** side effects. Duplicate matching fingerprint → `200 DUPLICATE_IGNORED`; conflicting fingerprint → `409 PAYLOAD_FINGERPRINT_MISMATCH`. |
| **PII & Log Hygiene** | Structured logs (`pino`) and `last_error` diagnostic strings (`<= 500` chars, control-char scrubbed) **MUST** strip Bearer tokens, emails, phones, PANs, Aadhaar (`\d{4}[\s-]?\d{4}[\s-]?\d{4}`), bank account numbers, IFSCs, and raw OTPs. |
| **Egress Timeouts & Ambiguity** | Outbound vendor HTTP calls **MUST** wrap `AbortController` (`dispatchTimeoutMs <= 5_000 ms`, `lookupTimeoutMs <= 5_000 ms`). Network timeouts / HTTP `5xx` are classified `AMBIGUOUS_OUTCOME` (`outcome: 'UNKNOWN'`), **never** blindly retried without provider-side lookup. |

---

## 1. Razorpay / NPCI / Direct Bank DBT Payouts

**Scope**: Worker shift settlements (`worker.earnings.*`, `finance_worker_pay_terms`, `worker_payout_trackers`), agency settlements (`agency.settlements.*`), payout batches & approvals (`admin.approvals.payout-releases`, `admin.finance.payout-batches`, `admin.finance.dead-letter`), and buyer order/invoice collection (`buyer.invoices.payment-status`).

### 1.1 Environment Variables Contract

| Variable Name | Expected Contract Value | Purpose |
|---|---|---|
| `PAYMENT_PROVIDER` | `razorpay` *(or `sandbox` when disabled)* | Selects active payout/collection adapter |
| `RAZORPAY_KEY_ID` | `TBD_FROM_VENDOR` (`rzp_live_*`) | Standard Payments Basic Auth public key |
| `RAZORPAY_KEY_SECRET` | `TBD_FROM_VENDOR` | Standard Payments Basic Auth secret |
| `RAZORPAY_PAYMENTS_WEBHOOK_SECRET` | `TBD_FROM_VENDOR` | Dedicated Standard Payments HMAC secret (**never** falls back to `RAZORPAY_WEBHOOK_SECRET`) |
| `RAZORPAYX_KEY_ID` | `TBD_FROM_VENDOR` | RazorpayX Business Banking API key ID |
| `RAZORPAYX_KEY_SECRET` | `TBD_FROM_VENDOR` | RazorpayX Business Banking API key secret |
| `RAZORPAYX_ACCOUNT_NUMBER` | `TBD_FROM_VENDOR` | Source current/escrow account number for DBT debit |
| `RAZORPAY_WEBHOOK_SECRET` | `TBD_FROM_VENDOR` | Dedicated RazorpayX payout webhook HMAC secret |
| `RAZORPAY_WEBHOOK_TENANT_MAP` | `TBD_FROM_VENDOR` (JSON `{"acc_...":"<tenant_uuid>"}`) | Authoritative server-side `account_id` → `tenant_id` map |
| `RAZORPAY_WEBHOOK_TENANT_ID` | `TBD_FROM_VENDOR` (single-tenant UUID fallback only) | Explicit single-tenant binding when `TENANT_MAP` unused |
| `REQUIRE_DURABLE_WEBHOOK_STORE` | `true` | Forces fail-closed `503` if durable PG store is unavailable |

### 1.2 Statutory & Ledger Invariants (Hard Enforced)

1. **`₹0` Worker Fee & Direct Bank DBT Only**:
   - `worker_fee_paise = 0n` (enforced at DB via `CHECK (worker_fee_paise = 0)` on `finance_worker_pay_terms` and `assignments`, and by API/UI Zod literal `'0'`).
   - `settlement_channel = 'DIRECT_BANK_DBT'` across IMPS / NEFT / UPI / BANK_TRANSFER (`ALLOWED_DBT_CHANNELS`).
   - **Zero Worker Wallet**: `walletSupported = false`; platform never holds stored-value wallet balances or charges withdrawal/instant-payout fees to workers.
2. **`BigInt` Integer Paise Arithmetic Only**:
   - All financial amounts (`base_pay_paise`, `overtime_paise`, `bonus_paise`, `gross_payable_paise`, `net_dbt_paise`, `amount_paise`) **MUST** use `BIGINT` in PostgreSQL and `BigInt` / base-10 integer string serialization (`^[0-9]+$`) in TypeScript and JSON APIs (no IEEE-754 floats, bounded safe range `1..10_000_000_000` paise per transaction unless multi-sign-off cap updated).
3. **`UTR` Uniqueness & Validation**:
   - Provider UTR must match `STRICT_PROVIDER_UTR_REGEX = /^(?=.*[A-Za-z0-9])[A-Za-z0-9_-]{6,128}$/`.
   - Normalized via `normalizeBankUtr()` and stored uniquely per tenant (`UNIQUE (tenant_id, provider_utr) WHERE provider_utr IS NOT NULL`) so two disbursements can never share or spoof the same UTR.

### 1.3 Idempotency, Retry & Dead-Letter Backoff Rules

- **Outbound Idempotency Key (`X-Payout-Idempotency` / `reference_id`)**:
  - Format: `dbt:<tenant_uuid_short>:<outbox_id>` (`<= 64` chars, `[A-Za-z0-9_-]+`), persisted immutably in `atithi_v14.payout_outbox.idempotency_key` (`UNIQUE (tenant_id, idempotency_key)`).
  - Companion `finance_worker_pay_terms` uses `UNIQUE (tenant_id, worker_id, idempotency_key)` (`uq_finance_worker_pay_terms_idem`).
- **Worker Lease & Retry Schedule (`server/payoutWorker.ts`)**:
  - Claimed with `FOR UPDATE SKIP LOCKED` + monotonic `claim_generation` + `lease_expires_at` (`requiredLeaseHeadroomMs = dispatchTimeoutMs + lookupTimeoutMs + 5_000`).
  - Exponential backoff on `RETRYABLE_FAILURE`:
    `delaySeconds = Math.min(3600, 30 * 2 ** Math.max(0, attempts - 1))`
    (`30s → 60s → 120s → 240s → 480s ... capped at 3,600s`; default `max_attempts = 5`, max configurable `12`).
  - **SLA Escalation**: Payout unsettled `> 4 hours` latches `slaBreachedAtMs`.
  - **Ambiguous Outcome Quarantine (Anti-Double-Pay)**: Any network abort, timeout (`5,000 ms`), invalid UTR, or reclaimed lease where `lookupPayoutStatus(idempotencyKey)` returns `NOT_FOUND` (when `supportsProviderIdempotency !== true`) transitions **immediately** to `DEAD_LETTER` prefixed `[SUBMISSION_UNKNOWN_QUARANTINED]`. Terminal `DEAD_LETTER` rows lock amount/channel mutations at DB trigger level (`last_error` diagnostic annotation only).

### 1.4 Inbound Webhook HMAC & Reconciliation Contract

- **RazorpayX Payouts (`POST /api/webhooks/razorpay`)**:
  - Signature header: `x-razorpay-signature` (`^[0-9a-f]{64}$`) verified over raw bytes using `RAZORPAY_WEBHOOK_SECRET`.
  - Supported events: `payout.processed` (`DISPATCHING`/`SENT` → `SUCCEEDED` + UTR), `payout.failed` → `DEAD_LETTER`/`FAILED`, `payout.reversed` (strictly requires `payout.status === 'SUCCEEDED'` and **full reversal match** `amount_paise === outbox.amount_paise`; partial reversals rejected `PARTIAL_REVERSAL_UNSUPPORTED`) writing to `atithi_v14.payout_reversals`.
- **Razorpay Standard Payments (`POST /api/integrations/razorpay/payments/webhook`)**:
  - Uses `RAZORPAY_PAYMENTS_WEBHOOK_SECRET`; currently **hard-blocked** `503 DURABLE_STORE_REQUIRED` until linked to durable payable/invoice ledger reconciliation.
- **PII Masking**: Store only masked bank account reference matching `^X{2,8}[0-9A-Za-z]{2,6}$` (e.g. `XXXX1234`); never persist raw account numbers, IFSC codes, or VPAs in `finance_worker_pay_terms` or logs.
- **Fail-Closed `503` Behavior**: Missing keys/secrets → `503 PROVIDER_NOT_CONFIGURED` / `503 WEBHOOK_SECRET_NOT_CONFIGURED`; `RazorpayXSandboxAdapter.isDispatchEnabled() === false` prevents any live egress and returns `503 PROVIDER_UNAVAILABLE` / throws `LIVE_RAZORPAYX_NOT_ENABLED_IN_SANDBOX`.

---

## 2. DLT SMS OTP & Operational Alerts (plus Meta WhatsApp Fallback)

**Scope**: Phone OTP login/step-up challenges (`auth_otp_challenges` via `/api/v1/shell/auth/otp-request`), urgent shift dispatch/callout alerts, attendance exception escalations, and WhatsApp-to-SMS fallback (`admin.adapters.messaging`, `notification_outbox`).

### 2.1 Environment Variables Contract

| Variable Name | Expected Contract Value | Purpose |
|---|---|---|
| `SMS_PROVIDER` | `TBD_FROM_VENDOR` (`msg91` / `kaleyra` / `gupshup`) | Active TRAI DLT-registered SMS aggregator |
| `SMS_API_KEY` | `TBD_FROM_VENDOR` | Vendor REST API key / authkey |
| `SMS_WEBHOOK_HMAC_SECRET` | `TBD_FROM_VENDOR` | Delivery-receipt (DLR) webhook verification secret |
| `TRAI_DLT_ENTITY_ID` | `TBD_FROM_VENDOR` | Principal Entity (PE) ID registered on TRAI DLT portal |
| `TRAI_DLT_SENDER_ID` | `TBD_FROM_VENDOR` (6 uppercase alpha chars, e.g. `ATITHI`) | DLT-approved header (Transactional/Service Implicit) |
| `TRAI_DLT_TEMPLATE_OTP` | `TBD_FROM_VENDOR` | Approved DLT Template ID for 6-digit OTP (`EN/TE/HI/TA/KN`) |
| `TRAI_DLT_TEMPLATE_ALERT` | `TBD_FROM_VENDOR` | Approved DLT Template IDs (JSON map by `template_key` + locale) |
| `OTP_HMAC_SECRET` | `TBD_FROM_VENDOR` (32+ random bytes) | Keyed HMAC-SHA256 digest for `destination_hmac` & `otp_sha256` |
| `WHATSAPP_ACCESS_TOKEN` | `TBD_FROM_VENDOR` | Meta Graph API (`v25.0`) Bearer token *(for primary rich alerts)* |
| `WHATSAPP_APP_SECRET` | `TBD_FROM_VENDOR` | HMAC-SHA256 key (`x-hub-signature-256`) for Meta webhooks |
| `WHATSAPP_PHONE_NUMBER_ID` | `TBD_FROM_VENDOR` | Meta WABA sender phone ID |
| `WHATSAPP_WABA_ID` | `TBD_FROM_VENDOR` | Meta WhatsApp Business Account ID |
| `WHATSAPP_WEBHOOK_VERIFY_TOKEN` | `TBD_FROM_VENDOR` | Meta webhook GET challenge verify token |
| `WHATSAPP_PRODUCTION_ENABLED` | `false` *(until cutover)* | Explicit live WhatsApp dispatch gate |

### 2.2 TRAI DLT Template Governance

- Every outbound SMS template **MUST** pre-register on TRAI DLT under **Service Implicit** / **Transactional** category (never Promotional, ensuring DND delivery for shift/OTP messages) across `en`, `te`, `hi`, `ta`, and `kn`.
- Variable slots (`{#var#}`) must match exact DLT character bounds (`<= 30` chars per `{#var#}` token) and **never** inject raw PII (full names + phones, PAN, Aadhaar, bank refs). OTP templates must bind app origin & 5-minute TTL (`OTP_TTL_SECONDS = 300`).
- `notification_templates.approved = true` + matching `dlt_template_id` are required before `notification_outbox` dispatch; unapproved templates fail closed (`422 TEMPLATE_NOT_DLT_APPROVED`).

### 2.3 Idempotency, Rate Limiting, Quiet Hours & Fallback Rules

- **Idempotency Keys**:
  - OTP: Serialized via PostgreSQL transaction advisory lock `pg_advisory_xact_lock(hashtextextended(cooldownKey, 0))` where `cooldownKey = HMAC_SHA256(OTP_HMAC_SECRET, tenantId + channel + normalizedDestination)`.
  - Operational Alerts: `notification_outbox` (`UNIQUE (tenant_id, idempotency_key)` + `uq_notification_outbox_tenant_provider_msg_hash` from `033_`).
- **Strict Rate Limiting**:
  - **OTP Cooldown**: `60s` minimum per `(tenant_id, channel, destination_hmac)` → HTTP `429 COOLDOWN_ACTIVE` with `retryAfterSec`.
  - **OTP Verification Lockout**: `OTP_MAX_ATTEMPTS = 5` wrong attempts within `300s` TTL transitions challenge to `LOCKED` (`consumed_at` one-time atomic lock).
  - **Per-Recipient Alert Cap**: Max `5` operational SMS alerts per worker/user per rolling hour (`429 RATE_LIMITED` / deferred); OTP cap max `5` requests per hour per destination + IP sliding window.
- **IST Quiet Hours (`Asia/Kolkata`, `22:00 – 07:00 IST`)**:
  - **Exempt (Always Dispatch 24×7)**: `AUTH_OTP`, `SAFETY_SOS`, `URGENT_SHIFT_CALLOUT` (active shift `< 4h` to start), and `PAYOUT_SETTLED_ALERT`.
  - **Quiet-Hour Deferred**: Marketing, weekly digest, KYC expiry reminders, and non-urgent roster updates hold `next_attempt_at` until `07:05 IST` (never waking workers overnight).
- **Fallback Chain (WhatsApp → DLT SMS)**:
  - Non-OTP operational alerts attempt Meta WhatsApp Cloud first (only if `dpdp_consents` active + `WHATSAPP_PRODUCTION_ENABLED=true`). On permanent WhatsApp rejection (`131026` unregistered WhatsApp / non-WA number) or outbox timeout, enqueue deterministic fallback SMS job (`idempotency_key = '<base_key>:SMS_FALLBACK'`) to DLT SMS — **never** fire WhatsApp and SMS concurrently for the same `idempotency_key`.
- **Retry / Dead-Letter Backoff**:
  - `notification_outbox` lease = `5 minutes` (`FOR UPDATE SKIP LOCKED`), max attempts `5`, exponential backoff `30s → 60s → 120s → 240s → 480s` (jittered, capped `<= 1h`). Exhausted attempts transition to `FAILED` / dead-letter inspectable via `GET /api/v1/governance/outbox/dead-letter`.
- **Inbound DLR Webhook HMAC**:
  - Verify vendor DLR signature (`HMAC-SHA256` over raw bytes with `SMS_WEBHOOK_HMAC_SECRET`; Meta uses `x-hub-signature-256: sha256=<64hex>` with `WHATSAPP_APP_SECRET`). Ignore/reject unsigned callbacks with `401`.
- **PII Masking & Fail-Closed `503`**:
  - Persist **only** `destination_masked` (e.g. `******3210`) + `destination_hmac` (`OTP_HMAC_SECRET`) + `otp_sha256` in `auth_otp_challenges`; never log raw mobile numbers or plaintext OTPs.
  - Missing `SMS_API_KEY` / `TRAI_DLT_*` / `OTP_HMAC_SECRET` / `SMS_WEBHOOK_HMAC_SECRET` **MUST** fail closed with `503 PROVIDER_UNAVAILABLE` (or `503 OTP_SECRET_MISSING`).

---

## 3. Aadhaar / eKYC & KYB Verification (Zero Raw Aadhaar Rule)

**Scope**: Worker identity & age verification (`worker_kyc_docs`), agency statutory compliance & bank account penny-drop (`agency.onboarding.bank` via `BANK_PENNY_DROP` / `KYB_VERIFY` in `remainingOps038Api.ts` and `onboarding_profiles` in `waveOApi.ts`).

### 3.1 Environment Variables Contract

| Variable Name | Expected Contract Value | Purpose |
|---|---|---|
| `EKYC_PROVIDER` | `TBD_FROM_VENDOR` (`digilocker_api_setu` / `uidai_aua_kua` / `setu` / `karza`) | Licensed UIDAI AUA/KUA or DigiLocker Authorized Partner |
| `KYB_PROVIDER_API_KEY` | `TBD_FROM_VENDOR` | REST/OAuth client credential for KYB & bank penny-drop |
| `KYB_CLIENT_SECRET` | `TBD_FROM_VENDOR` | OAuth/HMAC client secret for eKYC session initiation |
| `KYB_WEBHOOK_SECRET` | `TBD_FROM_VENDOR` | Async eKYC / penny-drop webhook HMAC-SHA256 secret |
| `DIGILOCKER_CLIENT_ID` | `TBD_FROM_VENDOR` | API Setu / DigiLocker OAuth client ID |
| `DIGILOCKER_CLIENT_SECRET` | `TBD_FROM_VENDOR` | API Setu / DigiLocker OAuth client secret |
| `SERVER_KYC_PEPPER` | `TBD_FROM_VENDOR` (32+ random bytes, KMS-managed) | Keyed HMAC pepper for one-way document identity fingerprinting |

### 3.2 Zero Raw Aadhaar Storage / Logging / API Return Contract (UIDAI & DPDP Act Mandate)

> **ABSOLUTE RED LINE**: AtithiOps V4 **MUST NEVER** request, store, cache, log, index, or return a raw 12-digit Aadhaar number (`^\d{12}$`), Aadhaar VID, XML zip payload, or biometric template in any database column, Redis/IndexedDB cache, S3 bucket, audit event, or HTTP JSON response.

1. **Accepted Input & Ingestion Flow**:
   - Use **vendor-hosted DigiLocker / UIDAI OTP Consent Redirect** (preferred) or tokenize immediately at the stateless edge before response handling; never accept raw 12-digit Aadhaar into `atithi_product_v1` tables (`containsWaveOPii` & `containsObviousRawPii` reject `\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b` with HTTP `400`/`422`).
   - Explicit DPDP purpose consent (`dpdp_consents`) must be recorded **before** generating the eKYC vendor session URL.
2. **Persisted Attestation Schema (Masked + Keyed Hash Only)**:
   - `masked_doc_ref`: Strictly `XXXX-XXXX-1234` (last 4 digits only, regex `^X{4}-X{4}-[0-9]{4}$` for Aadhaar, or `^X{2,8}[0-9A-Za-z]{2,6}$` for bank refs).
   - `identity_hmac`: `HMAC_SHA256(SERVER_KYC_PEPPER, canonicalDocType + ':' + vendorTokenOrLast4 + ':' + tenantId)` for deduplication/sybil detection without reversibility.
   - `vendor_attestation_ref`: Vendor opaque `reference_id` + `verification_status` (`VERIFIED | REJECTED | PENDING`) + `verified_name_match_score` + `adult_18_plus_flag` (`boolean`) + `verified_at`.
   - Zero raw Aadhaar XML, zero base64 Aadhaar photo blobs stored in Postgres, zero PAN (`[A-Z]{5}\d{4}[A-Z]`), zero raw GSTIN where masked ref applies.
3. **API Return Contract**:
   - Client responses return **only** `{ attestationId, docKind, maskedRef, status, adultVerified, verifiedAt, providerRef }` — **zero** raw PII fields.

### 3.3 Idempotency, Webhook HMAC, Retry Backoff & Fail-Closed `503`

- **Idempotency Key**: `kyc:<tenant_uuid_short>:<subject_user_uuid_short>:<doc_kind>:<attempt_nonce>` (`UNIQUE (tenant_id, idempotency_key)`); bank penny-drop capped at max `3` live attempts per beneficiary per 24h to control vendor cost.
- **Webhook HMAC Verification**: Constant-time `HMAC-SHA256` over raw body bytes using `KYB_WEBHOOK_SECRET` (e.g. `x-kyb-signature` / `x-setu-signature`); timestamp tolerance `<= 300s` against replay; deduplicate via `provider_webhook_events`.
- **Retry & Dead-Letter Backoff**:
  - `RETRY_WAIT` exponential backoff `30s → 60s → 120s → 240s` (max `4` retries within `15m` OTP/session window); expired vendor sessions transition terminally to `EXPIRED` / `FAILED` (never auto-reinitiate user-consent eKYC in background).
- **Fail-Closed `503` Behavior**:
  - When `KYB_PROVIDER_API_KEY`, `KYB_WEBHOOK_SECRET`, `DIGILOCKER_*`, or `SERVER_KYC_PEPPER` is unset/`TBD_FROM_VENDOR`, endpoints fail closed with `503 PROVIDER_UNAVAILABLE` / `503 PROVIDER_NOT_CONFIGURED` (currently `501 PROVIDER_EXECUTION_DISABLED` on stub).

---

## 4. Transactional Email Dispatch (`admin.access.invitations` Activation Contract)

**Scope**: Onboarding invitations (`admin.access.invitations` backed by `atithi_product_v1.invitations`), statutory GST invoice / credit-note PDF notices, DPDP outcome notifications, and admin security/dead-letter escalations.

> **CURRENT STATE ON DISK**: `admin.access.invitations` currently **fails closed with `503 PROVIDER_UNAVAILABLE`** because no authenticated SPF/DKIM/DMARC transactional email provider adapter is connected to durable invitation dispatch.

### 4.1 Environment Variables Contract

| Variable Name | Expected Contract Value | Purpose |
|---|---|---|
| `EMAIL_PROVIDER` | `TBD_FROM_VENDOR` (`aws_ses` / `postmark` / `resend` / `sendgrid`) | Active transactional SMTP/HTTPS API provider |
| `EMAIL_API_KEY` | `TBD_FROM_VENDOR` | Provider REST API key or IAM/SMTP credential |
| `EMAIL_FROM_ADDRESS` | `TBD_FROM_VENDOR` (`noreply@mail.<verified-domain>`) | SPF + DKIM + DMARC-aligned sender address |
| `EMAIL_REPLY_TO` | `TBD_FROM_VENDOR` | Monitored support/compliance reply-to address |
| `EMAIL_WEBHOOK_SECRET` | `TBD_FROM_VENDOR` | Bounce/complaint/delivery webhook verification secret |
| `APP_PUBLIC_BASE_URL` | `TBD_FROM_VENDOR` (`https://app.<verified-domain>`) | Strict allowlisted origin for invitation links (no `Host` header injection) |

### 4.2 Exact Activation Contract for `admin.access.invitations`

To lift `admin.access.invitations` from `503 PROVIDER_UNAVAILABLE` to active production state, **all 7 steps below** are mandatory:

1. **Credentials & DNS Authentication**:
   - Provision `EMAIL_API_KEY`, `EMAIL_FROM_ADDRESS`, `EMAIL_WEBHOOK_SECRET`, and `APP_PUBLIC_BASE_URL`; verify **SPF**, **2048-bit DKIM**, and **`p=reject` / `p=quarantine` DMARC** on the sending domain before flipping the provider flag.
2. **Invite Token Generation & Hashing (`004_v14_29_product_v1.sql`)**:
   - Generate `256-bit` CSPRNG invite token (`crypto.randomBytes(32).toString('base64url')`).
   - Persist **only** `token_hash = SHA-256(raw_token)` (`CHECK (token_hash ~ '^[0-9a-f]{64}$')`, `UNIQUE (tenant_id, token_hash)`) into `atithi_product_v1.invitations` with `expires_at <= now() + interval '72 hours'` and `accepted_at = NULL`.
   - **Never** log the raw invite URL or raw token in application logs, audit logs, or `notification_outbox`.
3. **RBAC & MFA Gate**:
   - Issuing `ADMIN` or privileged `BUYER`/`AGENCY` invitations requires valid `ADMIN` session + `Maker != Checker` or recent MFA step-up (`admin_step_up_grants` `<= 300s`). Cross-tenant invite creation rejected `403`.
4. **Transactional Outbox Staging (`withTenantTx`)**:
   - Insert `invitations` row + companion `notification_outbox` email dispatch job (`idempotency_key = 'invite:' || invitation.id`, `template_key = 'ONBOARDING_INVITE'`) inside the **same** PG16 transaction.
   - Do **not** synchronously block HTTP response on flaky SMTP, OR if synchronous send fails, return explicit `503 PROVIDER_UNAVAILABLE` and roll back unissued state cleanly unless queued in durable outbox.
5. **Email Dispatch & Suppression Guard**:
   - Before dispatch, check suppression list (prior `HardBounce` or `SpamComplaint` → skip send and mark `SUPPRESSED` without retrying).
   - Construct invite link strictly from server-configured `APP_PUBLIC_BASE_URL` (never `req.headers.host` or `Origin`).
6. **Inbound Bounce/Complaint Webhook HMAC**:
   - Verify `EMAIL_WEBHOOK_SECRET` signature over raw request body bytes (`crypto.timingSafeEqual`; AWS SNS cert+signature check if SES).
   - Deduplicate via `provider_webhook_events`; on `HardBounce` / `Complaint`, mark invitation `DELIVERY_FAILED` and suppress recipient email digest.
7. **PII Masking & Retry Backoff**:
   - API list views (`admin.access.invitations`) and logs return masked recipient address (e.g. `o***r@hotel.example`) rather than cleartext email in diagnostics/telemetry.
   - Outbox retry backoff on HTTP `429`/`5xx`: `60s → 120s → 240s → 480s → 960s` (`max_attempts = 5`), dead-lettering to `FAILED` (`GET /api/v1/governance/outbox/dead-letter`).
   - If any of `EMAIL_API_KEY`, `EMAIL_FROM_ADDRESS`, `EMAIL_WEBHOOK_SECRET`, or `APP_PUBLIC_BASE_URL` is missing/`TBD_FROM_VENDOR`, `admin.access.invitations` **MUST** remain fail-closed with **`503 PROVIDER_UNAVAILABLE`**.

---

## 5. Vendor Readiness Sign-Off Table

| # | Integration | Primary Destinations Blocked | Required Env Vars Status | Adapter / Webhook / Outbox Wiring Status | Legal / Compliance Gate | Readiness Status |
|---|---|---|---|---|---|---|
| 1 | **Razorpay / NPCI / Direct Bank DBT** | `admin.approvals.payout-releases`, `admin.finance.{payout-batches,dead-letter}`, `agency.settlements.{summary,holds}`, `buyer.invoices.payment-status`, `worker.earnings.*` | `TBD_FROM_VENDOR` (`RAZORPAY*`, `RAZORPAYX*`, `RAZORPAY_WEBHOOK_TENANT_MAP`) | Payout webhook `webhooks.ts` present; `RazorpayXLiveAdapter`, Payments durable store, & `finance_worker_pay_terms` writer **UNBUILT** | CA sign-off + NPCI/RazorpayX escrow KYC | **`PENDING_VENDOR_CREDENTIALS`** |
| 2 | **DLT SMS OTP & Operational Alerts** *(+ Meta WhatsApp)* | `admin.adapters.messaging`, OTP login/step-up, urgent callout alerts | `TBD_FROM_VENDOR` (`SMS_*`, `TRAI_DLT_*`, `OTP_HMAC_SECRET`, `WHATSAPP_*`) | WhatsApp client present (fails closed `503`); DLT SMS client & quiet-hour/DLR worker **UNBUILT** | TRAI DLT PE ID + template approvals (`EN/TE/HI/TA/KN`) | **`PENDING_VENDOR_CREDENTIALS`** |
| 3 | **Aadhaar / eKYC & KYB Penny-Drop** | `agency.onboarding.bank`, worker KYC attestation | `TBD_FROM_VENDOR` (`EKYC_*`, `KYB_*`, `DIGILOCKER_*`, `SERVER_KYC_PEPPER`) | PII-rejection guards present; live DigiLocker/UIDAI/penny-drop adapter **UNBUILT** (`501`/`503`) | UIDAI/DigiLocker partner agreement + DPDP DPO sign-off | **`PENDING_VENDOR_CREDENTIALS`** |
| 4 | **Transactional Email Dispatch** | `admin.access.invitations` (`503 PROVIDER_UNAVAILABLE`), statutory notices | `TBD_FROM_VENDOR` (`EMAIL_API_KEY`, `EMAIL_FROM_ADDRESS`, `EMAIL_WEBHOOK_SECRET`, `APP_PUBLIC_BASE_URL`) | `invitations` schema present (`004_`); email HTTP adapter, bounce suppression & activation **UNBUILT** | Domain SPF/DKIM/DMARC `p=reject` verification | **`PENDING_VENDOR_CREDENTIALS`** |
