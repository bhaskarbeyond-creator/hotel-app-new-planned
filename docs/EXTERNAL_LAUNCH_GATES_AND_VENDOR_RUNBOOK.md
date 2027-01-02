# External Launch Gates & Vendor Provisioning Runbook

> **IMPORTANT BRANCH CAVEAT:** This runbook inspects **`origin/main` (`5e29188`)**, **NOT** **`audit/v4-isolated-slices` (`1f3e5a9`)**.  
> All environment variables, API routes, migrations, scripts, and fail-closed gates cited below are verified directly against `origin/main` (`5e29188`) in this workspace snapshot. Zero secret values or synthetic approvals are included.

---

## Global Pre-Flight Invariants (`origin/main` `5e29188`)

Before activating any external vendor credential in production (`NODE_ENV=production`):
- **Core Auth & Crypto Secrets:** Populate distinct `>= 32`-byte cryptographically random values (`openssl rand -hex 32`) for `SESSION_SECRET`, `PRODUCT_SESSION_SECRET` (must differ per `server/productApi.ts:2428`), `ADMIN_MFA_ENC_KEY` (exact 64 hex or 32B base64/base64url per `server/adminMfa.ts:136-197`, currently missing from `.env.example`), `INTERNAL_API_TOKEN`, `QR_SIGNING_SECRET`, `SERVER_KYC_PEPPER` (immutable once KYC hashes exist), `OVERRIDE_SIGNING_SECRET`, and `OTP_HMAC_SECRET`.
- **Policy Overrides:** Keep `PRODUCT_DEMO_PASSWORD_MAP` **unset** (`server/productApi.ts:2434`), set `ALLOWED_ORIGINS` (`server/productApi.ts:2452`) to exact HTTPS origins, and never set `ENFORCE_ADMIN_MFA_STEP_UP=false` (`server/productApi.ts:2490`, `server/unifiedApprovalsApi.ts:210`).
- **4-Role & Financial Invariants:** Only `ADMIN`, `BUYER`, `AGENCY`, `WORKER` roles exist (`₹0` worker fee forever, direct bank DBT, zero worker wallet/stored balance).

---

## 1. Razorpay Route / RazorpayX Live KYC, Keys, Webhook Secret & Settlement Reconciliation Drill

### 1.1 Exact Code & Env Var Contract on `origin/main`
- **Standard Payments (`server/razorpayPayments.ts:131-135`, `server/index.ts:434-443`):**
  - Env vars: `PAYMENT_PROVIDER` (`MOCK_SANDBOX` vs `RAZORPAY_LIVE`), `RAZORPAY_KEY_ID` (`rzp_live_*`, no whitespace), `RAZORPAY_KEY_SECRET`, `RAZORPAY_PAYMENTS_WEBHOOK_SECRET` (strictly distinct from payout secret per `H-10` at `server/index.ts:433`).
  - **Current Code Gate (`docs/FREEZE_NOTES_V14_48_4.md:15`):** `POST /api/integrations/razorpay/orders` fails closed with `503 NOT_CONFIGURED` when unset and `503 PAYABLE_VERIFICATION_REQUIRED` when keys are configured until the authoritative server-side payable lookup table is wired.
- **RazorpayX Payouts & Webhooks (`server/payoutWorker.ts:51-79`, `server/webhooks.ts:24-71`, `server/index.ts:356-379, 1284-1380`):**
  - Env vars: `RAZORPAYX_KEY_ID`, `RAZORPAYX_KEY_SECRET`, `RAZORPAYX_ACCOUNT_NUMBER`, `RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_WEBHOOK_TENANT_MAP` (JSON `{ "acc_...": "<tenant_uuid>" }`, preferred for multi-tenant) or `RAZORPAY_WEBHOOK_TENANT_ID` (single UUID fallback), `REQUIRE_DURABLE_WEBHOOK_STORE=true`.
  - **Current Code Gate:** `RazorpayXSandboxAdapter.isDispatchEnabled()` (`server/payoutWorker.ts:68-71`) hardcodes `false`, and `dispatchPayout()` throws `LIVE_RAZORPAYX_NOT_ENABLED_IN_SANDBOX` (`L78`). Wave N reconciliation (`GET /api/v1/final-views/admin/utr-reconciliation`, `server/waveNApi.ts:494`, `src/domain/waveNClient.ts:129`) returns `executionStatus: 'PENDING_EXTERNAL_RAZORPAYX'`.

### 1.2 Step-by-Step Operator Checklist (`BLOCKED_EXTERNAL`)
1. **Merchant KYC & Route / RazorpayX Activation:** Complete Razorpay/RazorpayX legal entity KYC, GSTIN/PAN verification, current/escrow virtual account activation, and Razorpay Route marketplace split onboarding. Obtain CA sign-off (Gate 4) before requesting live payouts activation.
2. **Scoped Key Provisioning (Secret Manager Only — Never Commit or Echo):**
   - Create separate **Test** (`rzp_test_*`) and **Live** (`rzp_live_*`) API keys for Standard Payments and RazorpayX.
   - Store keys strictly in the runtime secret store / host `.env` (`chmod 600`), never in git or container build layers (`deploy/staging/Dockerfile:34-49`).
3. **Dedicated Webhook Endpoints & Account Mapping:**
   - Register Payments webhook `https://<prod-domain>/api/integrations/razorpay/payments/webhook` with events (`payment.captured`, `payment.failed`, `order.paid`) and copy signing secret to `RAZORPAY_PAYMENTS_WEBHOOK_SECRET`.
   - Register Payouts webhook `https://<prod-domain>/api/webhooks/razorpay` with events (`payout.processed`, `payout.failed`, `payout.reversed`) (`server/webhooks.ts:8-12`) and copy a **distinct** signing secret to `RAZORPAY_WEBHOOK_SECRET`.
   - Populate `RAZORPAY_WEBHOOK_TENANT_MAP` mapping each merchant/sub-account `account_id` to its exact `atithi_v14.tenants.id` UUID (`server/index.ts:1337-1344`).
4. **Preflight Config Boolean Check (`ADMIN` only — Zero Secret Values Exposed):**
   - Call `GET /api/wave-s/integrations/razorpay-sandbox` (`server/waveSApi.ts:1221-1244`) and confirm expected `*Configured: true` booleans without any raw secret values returned.
5. **Sandbox Settlement & Reconciliation Drill:**
   - Dispatch a simulated ₹100.00 (`10000` paise) batch through test mode (`payout_outbox` + signed `x-razorpay-signature` webhook replay test).
   - Verify duplicate UTR/event-id replay returns `DUPLICATE_IGNORED` (`server/webhooks.ts:95`) and `PAYLOAD_FINGERPRINT_MISMATCH` triggers on altered payload bytes (`L103`).
   - Run `GET /api/payouts/reconcile` (`server/index.ts:2071-2210`) and confirm `outboxConsistent: true`, `staleLeaseCount: 0`, `missingUtrCount: 0`, `ambiguousOutcomeCount: 0`, `unmatchedWebhookCount: 0`, and `reconciled: true`.
   - Inspect `GET /api/wave-s/integrations/webhook-events` (`server/waveSApi.ts:1247-1320`) and confirm `rawPayloadsStored: false` and `signatureVerified: true`.

---

## 2. Penny-Drop Bank / UPI KYC Verification & Failure Fallback

### 2.1 Exact Code & Env Var Contract on `origin/main`
- **Implemented:**
  - `server/index.ts:1704-1790`: `/api/settlements/evaluate` hashes worker `kycIdentity` (`docType`, `idNormalized`, `bankIfsc`, `bankAccountLast4`) with `SERVER_KYC_PEPPER` (fails closed `503` if unset).
  - `server/waveBApi.ts:799-950`, `server/waveSApi.ts:128-132, 489-525`: `atithi_product_v1.worker_payout_trackers` and `worker_kyc_docs` persist strictly masked `bank_account_masked` (`****1234`), `upi_handle_masked`, `LAST4` refs (`docs/FREEZE_NOTES_V14_48_4.md:22`).
  - `server/waveMApi.ts:34-35`: `COMPLIANCE_VAULT_NOTE = 'PAN/binary document verification pending external KYC'`.
- **Missing / `BLOCKED_EXTERNAL` on `origin/main`:** No live penny-drop / Fund Account Validation HTTP client (`https://api.razorpay.com/v1/fund_accounts/validations` or NPCI UPI VPA verify) exists on `origin/main` (`5e29188`).

### 2.2 Step-by-Step Operator Checklist (`BLOCKED_EXTERNAL`)
1. **Enable Vendor API:** Request RazorpayX Fund Account Validation (FAV) / Penny-drop (`₹1` bank account verification & UPI VPA validation) on the live RazorpayX merchant account and define per-tenant daily validation rate caps.
2. **Pre-Validation Format Gate:** Validate IFSC (`^[A-Z]{4}0[A-Z0-9]{6}$`), bank account mask-on-write, and UPI VPA syntax server-side before invoking external FAV so typos never incur ₹1–₹3 vendor charges.
3. **Fuzzy Beneficiary Name-Match Policy:** Define threshold (e.g., exact / Levenshtein >= 85% match between Aadhaar/PAN verified name and CBS `registered_name`). Route partial matches (`60–84%`) to dual-control `AGENCY`/`ADMIN` maker-checker manual review (`atithi_product_v1.policy_approvals`), never auto-failing valid Indian spelling variants.
4. **Failure Fallback Protocol (Strict Isolation):**
   - If NPCI/beneficiary bank returns `IMPS_TIMEOUT` / `PENNY_DROP_DOWN`: place worker payout record in `KYC_PENDING_RETRY` (never dispatch payout blindly to an unverified account).
   - Fallback #1: Reverse-penny-drop (RPD ₹1 UPI intent link) OR bank-statement / cancelled-cheque upload hash review by Operations `ADMIN`.
   - Fallback #2 (Zero Blast Radius): Exclude only the unverified worker from an approved shift payout batch (`payout_outbox` quarantine) so co-workers on the same shift still receive timely DBT without penalty.
5. **Reconciliation Audit:** Reconcile monthly ₹1 FAV credits/reversals separately from `payout_outbox` shift wages so worker `gross_amount_paise` and `worker_fee_paise = 0` stay exact.

---

## 3. WhatsApp Business Cloud API Templates (DLT / Quiet Hours 21:00–09:00 IST), SMS/OTP & SMTP Provisioning

### 3.1 Exact Code & Env Var Contract on `origin/main`
- **WhatsApp Cloud API (`server/whatsappClient.ts`, `server/index.ts:417-431, 814-1000`, `server/waveFApi.ts:850-1130`, `server/waveLApi.ts:39-40`):**
  - Read env vars: `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` (`/^\d{6,32}$/`), `WHATSAPP_WABA_ID`, `WHATSAPP_API_VERSION` (`v25.0`), `WHATSAPP_WEBHOOK_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_SANDBOX_MODE` (defaults `true`), `WHATSAPP_SANDBOX_ALLOWLIST`, `WHATSAPP_PRODUCTION_ENABLED` (`'true'` required for prod).
  - External gates explicitly flagged in `server/waveLApi.ts:39-40`: `'WHATSAPP_COEXISTENCE'`, `'TRAI_DLT'`.
  - Current fail-closed block (`docs/FREEZE_NOTES_V14_48_4.md:13-14`, `server/index.ts:991-996`): `POST /api/integrations/whatsapp/send` returns `503 PERSISTENT_CONSENT_AND_IDEMPOTENCY_REQUIRED` whenever `WHATSAPP_SANDBOX_MODE=false`, and webhook verification logs are suppressed on `nginx.conf:63-65`.
  - `server/waveFApi.ts:981-1129` (`notification_outbox` + `notification_templates`) enforces latest `dpdp_consents` (`409 CONSENT_REQUIRED`), **but note:** `21:00–09:00 IST` quiet-hours deferral is **not enforced in server code on `origin/main` (`5e29188`)** and must be implemented/verified before automated dispatch goes live.
- **SMS / OTP (`server/waveRApi.ts:76, 113-117, 575-670`):**
  - Reads `OTP_HMAC_SECRET` (fallback `SESSION_SECRET`; fails closed `503 OTP_SECRET_MISSING` in `production` if both empty). Persists SHA-256 HMAC challenges (`PHONE` and `EMAIL` channels, 60s cooldown, 300s TTL, max 5 attempts) in `auth_otp_challenges`.
  - **Missing on `origin/main`:** No third-party SMS provider env vars (`SMS_PROVIDER`, `MSG91_*` / `TWILIO_*`, `DLT_ENTITY_ID`, `DLT_TEMPLATE_ID`) or HTTP delivery worker exist in `server/`.
- **SMTP (`origin/main` Gap):** Zero `SMTP_*` (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`) env vars or outbound mailer clients exist in `server/` on `origin/main` (`5e29188`).

### 3.2 Step-by-Step Operator Checklist (`BLOCKED_EXTERNAL`)
1. **Meta WABA & Business Verification:**
   - Complete Meta Business Manager verification for AtithiOps legal entity, register dedicated display phone number (`WHATSAPP_PHONE_NUMBER_ID`), configure System User permanent token (`WHATSAPP_ACCESS_TOKEN`), set App Secret (`WHATSAPP_APP_SECRET`) and Webhook Verify Token (`WHATSAPP_WEBHOOK_VERIFY_TOKEN`).
   - Register webhook `https://<prod-domain>/api/integrations/whatsapp/webhook` and test `GET` challenge + `POST` `x-hub-signature-256` (`server/whatsappClient.ts`). Confirm nginx `access_log off` (`deploy/staging/nginx.conf:64-65`).
2. **Multilingual Utility Templates (`en`, `te`, `hi`, `ta`, `kn`):**
   - Submit Meta-approved Utility templates (shift offer, QR gate check-in reminder, ₹0-fee DBT payout confirmation, DPDP consent notice) with zero raw Aadhaar/PAN/bank variables.
   - Mirror approved `template_key` records into `atithi_product_v1.notification_templates` (`waveFApi.ts:113-119`, expanding `SUPPORTED_LOCALES` beyond `['en', 'te', 'hi']` at `waveFApi.ts:58` to include `ta`, `kn`).
3. **Quiet Hours (`21:00–09:00 IST`) Policy Enforcement:**
   - Enforce `Asia/Kolkata` window check on non-SOS `roster_blasts` (`waveSApi.ts`) and `notification_outbox` dispatch workers: hold non-urgent promotional/roster messages queued during `21:00:00–08:59:59 IST` until `09:00:00 IST`, allowing only urgent active-shift SOS / OTP / transactional gate notifications.
4. **TRAI DLT SMS & OTP Provisioning:**
   - Register Principal Entity (PE) ID, Sender Headers (6-char alpha, e.g., `ATITHI`), and OTP/transactional SMS Content Templates (with exact `{#var#}` placeholders) on TRAI DLT portal (Vilpower/Jio/Airtel DLT).
   - Wire SMS adapter + PE/Template env vars (`DLT_ENTITY_ID`, `DLT_OTP_TEMPLATE_ID`, vendor API credentials) to deliver `PHONE` challenges from `waveRApi.ts` (`auth_otp_challenges`).
5. **Transactional SMTP / Email Provisioning:**
   - Provision dedicated transactional email provider (AWS SES Mumbai `ap-south-1` / Postmark / Mailgun) with verified domain SPF, DKIM (2048-bit), and DMARC (`p=quarantine` -> `p=reject`), plus bounce/complaint suppression.
   - Wire `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` for `EMAIL` OTP delivery (`waveRApi.ts:76`) and invoice PDF attachments (`server/invoicePdf.ts`).
6. **Sandbox-to-Production Flip Order:** Keep `WHATSAPP_SANDBOX_MODE=true` and `WHATSAPP_SANDBOX_ALLOWLIST=<QA numbers>` during staging QA; flip `WHATSAPP_SANDBOX_MODE=false` + `WHATSAPP_PRODUCTION_ENABLED=true` only after persistent consent & idempotency dispatch worker is deployed (`server/index.ts:991-996`).

---

## 4. Chartered Accountant (CA) Sign-Off Checklist

### 4.1 Exact Code Evidence on `origin/main`
- **Tax Engine:** `src/domain/commercial.ts:190-223` (`gst18Paise`, `cgst9Paise`, `sgst9Paise`, `ecoTcs05Paise` 0.5% Sec 52, `tds194O01Paise` 0.1% §393 with `isIndividualUnder5L` exemption flag); `server/waveEApi.ts:147-188` (`ALLOWED_GST_RATE_BPS`, slab validation). *(Prerequisite code fix: apply `Batch 1` `BigInt` rounding patch per `docs/MONEY_AND_SQL_RATCHET_FIX_PLAN.md` so large-value taxes match `invoicePdf.ts:383`.)*
- **Rule 46 Invoices & Ledger:** `server/invoicePdf.ts:334-405`, `db/migrations/009_v14_55_wave_e.sql` (`gst_serial_counters`, `gst_invoices`, `gst_adjustment_notes`, `service_credit_ledger`), `server/waveMApi.ts:36-37, 549-619, 670-690` (`caLegalOpinionStatus: 'PENDING_EXTERNAL'`, `MONTHLY_CLOSE_NOTE`), `server/waveQApi.ts:48` (`GET /api/v1/day-one/accounting-export/invoices`, `TALLY_EXPORT_NOTE`).
- **Worker Invariant:** `server/waveMApi.ts:680` (`workerFeeInvariant: 'DB_ENFORCED_ZERO'`), `server/pgRepositories.ts`, `db/migrations/020_v14_71_wave_t4_financial_integrity.sql`.

### 4.2 CA Verification & Written Opinion Checklist (`BLOCKED_EXTERNAL`)
1. **GST SAC 9985 & Rate Confirmation (18%):** Written confirmation of 6-digit SAC codes (`998513`/`998519` or exact hospitality manpower/platform fee classification), intra-state (`9% CGST + 9% SGST`) vs inter-state (`18% IGST`) place-of-supply rules, and `caApproved === true` enforcement (`server/invoicePdf.ts:354-372`).
2. **Rule 46 Sequential Invoice Numbering (`<= 16` chars):** Verify FY prefix format (e.g., `AO2627... <= 16 chars`, tested in `src/domain/domain.test.ts:7164`) via `gst_serial_counters`, monotonic gap-free sequence per GSTIN, and immutable CN/DN adjustments (`gst_adjustment_notes` — never mutating issued `gst_invoices`).
3. **CGST Sec 52 TCS (0.5%) & GSTR-8 Workflow:** Validate whether marketplace collections trigger ECO 0.5% TCS (`0.25% CGST + 0.25% SGST` or `0.5% IGST`) on agency/supplier taxable value, and confirm Tally/Zoho Books export format from `GET /api/v1/day-one/accounting-export/invoices`.
4. **Income-tax Act 2025 §393 (formerly 194-O) TDS (0.1%) Compliance:** Written CA opinion confirming ECO applicability vs agency/B2B service boundaries, PAN collection & validation rules, ₹5 lakh individual/HUF exemption tracking (`isIndividualUnder5L`), and Form 26Q/quarterly challan reconciliation.
5. **₹0 Worker Fee, Direct DBT & Zero Worker Wallet Attestation:** Legal + CA written attestation that platform fees are billed strictly B2B (Buyer/Agency), `worker_fee_paise = 0` permanently, workers are never charged fees or held in stored-value PPI wallets (RBI PPI exemption), and `service_credit_ledger` B2B credits are non-cash/non-withdrawable (`closedSystemCreditsOnly: true` at `waveMApi.ts:682`).

---

## 5. DPDP Act & Rules Legal Counsel Sign-Off Checklist

### 5.1 Exact Code Evidence on `origin/main`
- **Consent & Request Ledgers:** `db/migrations/005_v14_51_pilot_ops.sql` (`dpdp_consents` append-only), `db/migrations/010_v14_56_wave_f.sql` (`dpdp_requests`, `dpdp_request_outcomes`), `server/waveFApi.ts:49-58, 520-700, 1083-1095` (outbox blocked unless latest `dpdp_consents` row has `granted = true`, else `409 CONSENT_REQUIRED`).
- **Rule 14 Export & Erasure Endpoints:**
  - `GET /api/wave-s/dpdp/requests/:id/export-bundle` (`server/waveSApi.ts:1060-1150`) currently returns scrubbed table counts + SHA-256 manifest with **`automatedExportPending: true`** (`L1130`).
  - `POST /api/wave-s/dpdp/requests/:id/erasure-dry-run` (`server/waveSApi.ts:1152-1218`) evaluates `legal_hold` & `statutory_retention_until` (`evaluateErasureDryRunVerdict`, `L111-125`) with **`dryRunOnly: true`** (`L1199`) and **`automatedErasureEnabled: false`** (`L1200`).

### 5.2 Legal Counsel Sign-Off Checklist (`BLOCKED_EXTERNAL`)
1. **DPDP Rule 3 Privacy Notice & Multilingual Parity:** Sign off on verbatim Notice copy (`en`, `te`, `hi`, `ta`, `kn`) detailing itemized personal data collected (masked KYC hashes, masked bank last-4, coarse zone/venue geofence, shift timestamps — never raw Aadhaar storage) and purpose strings matching `dpdp_consents.purpose`.
2. **Data Protection Officer (DPO) / Grievance Officer Appointment:** Designate named India-based Grievance/DPO contact, publish escalation SLA email/address in Notice and `LEGAL` footer, and verify appeal routing (`waveIApi.ts`).
3. **Rule 14 Export & Erasure SLA (`<= 90` days; internal target `< 24h–72h`):** Replace `automatedExportPending: true` (`waveSApi.ts:1130`) with encrypted downloadable JSON/ZIP Data Principal export generator, and define manual + scripted DPO erasure runbook for expired data not under hold.
4. **Statutory Retention vs Legal Hold Matrix:** Written legal schedule defining exact `statutory_retention_until` durations for Tax/GST invoices (8 years under CGST Sec 36), Labour/Attendance logs, Incident/POSH/SOS records, and active Dispute `legal_hold` locks (`409 LEGAL_HOLD_ACTIVE` / `409 STATUTORY_RETENTION_ACTIVE` in `waveFApi.ts:10-11`).
5. **Rule 6 Security Safeguards & Rule 7 Breach Notification SOP:** Sign off on encryption at rest/in transit, PII log redaction (`server/logger.ts`, `containsObviousRawPii`), and 72-hour CERT-In / DPDP Board + Data Principal breach reporting SOP.

---

## 6. Independent VAPT Penetration Test Scope & Evidence Sign-Off

### 6.1 Pre-VAPT Code Prerequisites (Must Clear Staging Gate First)
- Remediate all live-API defects documented in `docs/LIVE_API_17_E2E_DEFECT_TRIAGE.md` (`C-1` to `C-7`, e.g., `ALLOWED_ORIGINS` / CSRF checks on webhook & cookie routes, RFC 9110 `405` + `Allow` headers, `__proto__` sanitization, `productApi.ts` fail-closed startup/headers) and complete `Batch 1–3` from `docs/MONEY_AND_SQL_RATCHET_FIX_PLAN.md`.
- Baseline static gates must be green: `server/v4StaticSecurityAudit.test.ts`, `server/v4FourRoleRbacMatrix.test.ts`, `server/adminMfa.test.ts`, `e2e/v4InjectionAndPathTraversal.spec.ts`, `e2e/v4PiiZeroLeakE2e.spec.ts`.

### 6.2 VAPT Scope & Sign-Off Evidence (`BLOCKED_EXTERNAL`)
1. **Authorization & Target Environment:** Issue signed Rules of Engagement (RoE) against isolated staging URL (mirroring production `deploy/staging/nginx.conf`, TLS edge, and managed PG16 `app_runtime`). Never test against live customer data.
2. **Mandatory Attack Surface Scope (OWASP ASVS L2 / API Top 10):**
   - Authentication, Cookie Session rotation (`cookieSession.ts`), OTP brute-force/lockout (`waveRApi.ts`), and Admin Step-up MFA TOTP/AES-GCM (`adminMfa.ts`).
   - Horizontal & Vertical IDOR/BOLA across all **4 roles (`ADMIN`, `BUYER`, `AGENCY`, `WORKER`)** and across multiple PG16 RLS tenants (`withTenantTx`, `app_runtime` role privilege escalation checks).
   - Webhook tampering & replay (`/api/webhooks/razorpay`, `/api/integrations/razorpay/payments/webhook`, `/api/integrations/whatsapp/webhook`).
   - Monetary integrity tampering (`worker_fee_paise` > 0 attempts, negative/float/MAX_SAFE_INTEGER+1 paise, race-condition double-spend/double-claim on standby & approvals).
   - QR token forgery/replay (`/api/v1/assignments/:id/gate-token`, `/clock`), CSV formula injection, PDF parser/export abuse, and infrastructure/headers scan.
3. **Closure Criteria:** Zero open Critical/High findings; all Medium findings remediated or risk-accepted in writing; independent VAPT firm issues signed **Retest / Safe-to-Host Certificate** + evidence report.

---

## 7. Physical Low-End Android QR Camera + Offline Check-In Field QA Script

### 7.1 Target Hardware & Software Context on `origin/main`
- **Frontend QR & Offline Components:**
  - Camera Scanner: `src/components/QrCameraScannerPanel.tsx` (`qr-scanner@^1.4.2`, lazy-loaded).
  - Offline Queue: `src/domain/offlineActionQueue.ts` (`idb@^8.0.4`), wired in `src/views/ProductShellView.tsx:579, 1295, 1500, 1562, 1626, 2918` (strictly stores structurally validated 8-segment `v3` gate tokens; wipes owner queue on logout).
  - Backend Endpoints: `POST /api/v1/assignments/:id/gate-token` (`server/productApi.ts:3969-4047`, requires `QR_SIGNING_SECRET`) and `POST /api/v1/assignments/:id/clock` (`server/productApi.ts:4050-4106`, strictly enforces `CHECK_IN -> CHECK_OUT` order & single-use `jti` consumption in `qr_grants`).
  - Automated E2E Baseline: `e2e/mobile.spec.ts`, `e2e/v4MobileViewportTouchTargets.spec.ts`, `e2e/v4ErrorHandlingAndOfflineState.spec.ts`.

### 7.2 Field QA Script (Execute Physically Before Pilot Launch)
- **Test Device Minimum Spec:** Budget Android smartphone (e.g., 2–3 GB RAM, Android 11/12/13, Chrome Android, 360–375px CSS width, older 5–8 MP rear autofocus camera). Print matte & glossy paper gate QR codes (A4 and laminated badge) plus display QR on a second phone screen.
- **Step-by-Step Field Procedure:**
  1. **Touch Targets & Viewport Fit (`360px`/`375px`):** Sign in as `WORKER` on Staging URL over HTTPS (`Permissions-Policy: camera=(self)` in `nginx.conf:28`). Verify zero horizontal scroll, readable `>= 44x44px` Check-In / Language switcher buttons (`te`/`hi`/`ta`/`kn`), and PWA install prompt works cleanly (`src/components/PWAInstallButton.tsx`).
  2. **Camera Permission & Focus Stress:** Open QR scanner (`QrCameraScannerPanel.tsx`). Deny permission once -> confirm friendly recovery instruction renders (no crash). Re-grant camera permission -> scan QR under:
     - Bright daylight outdoor gate
     - Dimly lit (<50 lux) banquet service corridor (test torch/flash toggle if supported or glare angle on laminated badge).
     - Record median scan-to-decode time (target `< 2.5s`) and memory stability (zero Chrome tab reload).
  3. **Offline Basement `CHECK_IN` Queuing (`Airplane Mode ON`):**
     - Enable Airplane Mode inside hotel service basement.
     - Buyer/Supervisor displays minted 8-segment `v3` gate token QR; Worker scans QR.
     - Confirm UI queues scan cleanly into IndexedDB (`offlineActionQueue.ts`) with idempotency key and honest `Queued offline — unverified until online sync` indicator (`ProductShellView.tsx:2918`, never showing fake "Paid" or "Verified" server confirmation).
     - Test malformed/non-`v3` QR string while offline -> confirm immediate rejection without queueing.
  4. **Online Replay & Idempotency (`Airplane Mode OFF`):**
     - Walk outdoors and disable Airplane Mode; restore 4G connectivity.
     - Trigger/observe automatic sync to `POST /api/v1/assignments/:id/clock` (`CHECK_IN`). Verify server returns `200 { clocked: true, action: 'CHECK_IN' }`, and re-triggering the same queued record produces idempotent conflict/duplicate handling without double-clocking (`consumeQrGrantAndClock`).
  5. **Shift `CHECK_OUT` & Token Expiry / Replay Checks:**
     - Attempt `CHECK_OUT` before `CHECK_IN` on a fresh assignment -> confirm fail-closed rejection (`409` / sequence error).
     - Complete `CHECK_IN`, attempt re-scanning same `CHECK_IN` `jti` -> confirm single-use rejection (`401`/`409`).
     - Wait past short `ttlMs` on a test QR -> confirm expired QR fails closed with `401 INVALID_QR_TOKEN`.
  6. **Shared-Device Logout Hygiene:** Log out of `WORKER` session on the device and inspect Chrome DevTools -> Application -> IndexedDB (`atithi_offline*`) to verify queued owner tokens were purged (`ProductShellView.tsx:1295`).

---

## 8. Managed PG16 Provisioning, TLS/HSTS, Automated Backups, PITR Restore Drill & Monitoring/Alert Thresholds

### 8.1 Exact Code & Infra Gap Check on `origin/main`
- **Migrations Drift Alert (`db/migrations/` vs `deploy/staging/docker-compose.staging.yml`):**
  - `db/migrations/` contains **`001` through `030`** (`030_v4_08f1_unified_approvals.sql` plus `023`–`029` cookie sessions, MFA step-up, scheduling, coverage, standby).
  - However, `deploy/staging/docker-compose.staging.yml:57-75` ONLY runs `001` through `018` (`018_v14_70_wave_s_final_six.sql`), whereas `.github/workflows/ci.yml:103-176` runs `001..029` and grants permissions for `cookie_sessions`, `admin_mfa*`, `worker_swap_requests`, etc.!
  - **Mandatory Action Before Production:** Update production/staging migration runner and `app_runtime` grant script to apply **all `001..030` migrations idempotently** (`db/migrations/030_v4_08f1_unified_approvals.sql` included) and grant exact least-privilege `SELECT`/`INSERT`/`UPDATE` + `REVOKE UPDATE/DELETE/TRUNCATE` per `.github/workflows/ci.yml:163-181`.
- **TLS & HSTS Gap (`deploy/staging/nginx.conf`):**
  - `nginx.conf:24-28` sets `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, and `server_tokens off`, **but does NOT emit `Strict-Transport-Security` (HSTS) or a `Content-Security-Policy` header** because staging assumes an upstream host TLS terminator / Cloudflare Tunnel (`docker-compose.staging.yml:3`).
- **Docker Image Digests (`deploy/staging/Dockerfile` & `docker-compose.staging.yml:13-18`):**
  - Unpinned tags (`node:22-alpine`, `nginx:1.27-alpine`, `postgres:16-alpine`) must be pinned to `@sha256:<digest>` before production deploy.

### 8.2 Provisioning, TLS/HSTS, Backup & PITR Checklist (`BLOCKED_EXTERNAL`)
1. **Managed PostgreSQL 16 (India Region — Mumbai `ap-south-1` / Hyderabad `ap-south-2`):**
   - Provision Managed PG16 inside a private VPC subnet (zero public IP / zero port `5432` internet exposure; enforce `PGSSLMODE=require` so `server/db.ts:51,60` uses `{ rejectUnauthorized: true }`).
   - Run migrations `001`–`030` idempotently using admin role, then configure `app_runtime` (`NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS LOGIN`, `ALTER ROLE app_runtime SET search_path = atithi_v14, pg_temp;`).
   - Point `DATABASE_URL` strictly to `app_runtime` credentials; verify `SELECT current_user, rolsuper, rolbypassrls` returns `app_runtime|f|f` (`docker-compose.staging.yml:209-213`).
2. **TLS 1.2/1.3 & HSTS / Edge Headers:**
   - Terminate TLS 1.2+ (preferring TLS 1.3) at managed ALB / Cloudflare / host reverse proxy with automated ACME/ACM cert renewal.
   - Enforce HTTP->HTTPS `301` redirect and emit `Strict-Transport-Security: max-age=31536000; includeSubDomains` (plus CSP) consistently on every response (remembering nginx's `add_header` inheritance rule noted at `nginx.conf:6-8`).
   - Confirm `__Host-` / `Secure` / `HttpOnly` / `SameSite=Lax` cookies (`server/cookieSession.ts`) work cleanly over production HTTPS origin listed in `ALLOWED_ORIGINS`.
3. **Automated Encrypted Backups & Continuous WAL PITR:**
   - Enable Managed PG16 automated daily snapshots + continuous WAL archiving supporting Point-in-Time Recovery (PITR) to any second within retention window (minimum 35 days; multi-AZ/cross-region immutable backup bucket in India region for DPDP localization).
   - If running self-hosted encrypted off-host `pg_dump` (`docker-compose.staging.yml:327-356`), deploy dedicated `pg_backup_ro` read-only user, encrypt strictly with `AGE_RECIPIENT_PUBLIC_KEY` (`age`), keep the `age` private identity key **offline** in vault, and upload to Object Lock bucket.
4. **PITR & Schema Restore Verification Drill (`deploy/staging/restore-drill.sh`):**
   - Execute a non-destructive PITR / dump restore into an isolated temporary PG16 instance (`restore-drill.sh:79-216`), verifying:
     - Both `atithi_v14` and `atithi_product_v1` schemas exist (`L93-99`).
     - Zero tenant tables have `relrowsecurity = false` OR `relforcerowsecurity = false` (`L154-173`).
     - `app_runtime` has `rolsuper = false`, `rolbypassrls = false`, expected grants, and sealed triggers pass.
   - Record RTO (target `< 30 min`) and RPO (target `<= 5 min` via WAL PITR).
5. **Monitoring, Pino Log Routing & Initial Alert Thresholds:**
   - Route container stdout JSON logs (`pino` at `server/logger.ts:298`, `LOG_LEVEL=info`) and `/api/health` (`Dockerfile:54-55`) into central alerting with PII log scrubbing audit.
   - Configure pager/alert thresholds before pilot traffic:
     - **Availability / 5xx Spike:** `HTTP 5xx > 1%` over 5m, OR `/api/health` probe fails 2 consecutive checks (`30s` interval), OR `DB_ROLE_UNSAFE` (`503`) appears even once (**Immediate P0 Page**).
     - **Webhook & Payout Integrity:** `unmatchedWebhookCount > 0` (`GET /api/payouts/reconcile`, `server/index.ts:2179`) for `> 15m`, `staleLeaseCount > 0`, `missingUtrCount > 0`, `ambiguousOutcomeCount > 0`, OR `deadLetterCount > 0` -> **P0 Finance Alert**.
     - **Notification Outbox DLQ:** `failedCount > 0` on `GET /api/v1/governance/outbox/dead-letter` (`server/waveFApi.ts:919-977`) -> **P1 Ops Alert**.
     - **Auth / Abuse:** Sustained `401`/`403 ORIGIN_FORBIDDEN` or `CHALLENGE_LOCKED` (`423`, `waveRApi.ts`) spike `> 50 req/min` from single IP -> **P1 Security Alert**.
     - **Database Saturation:** PG16 CPU `> 75%` for 5m, active connections `> 80% max_connections`, replication/WAL lag `> 60s`, or free storage `< 20%`.

---

## 9. Production Go / No-Go Sign-Off Matrix

| Gate ID | Launch Gate | Owner | Evidence Required | Verification Command (Repo Grounded) | Status |
|---|---|---|---|---|---|
| **G-01** | **Razorpay Payments, RazorpayX Live KYC & Reconciliation Drill** | Founders + Finance Ops | Live `rzp_live_*` / RazorpayX creds in secret store, separate webhook secrets, `RAZORPAY_WEBHOOK_TENANT_MAP`, signed sandbox reconciliation trace (`utr-reconciliation` + `/api/payouts/reconcile`) | `npx tsx --test server/razorpayPayments.test.ts server/integrations.test.ts server/waveN.test.ts` + live `curl -fsS -H "Cookie: ..." https://<host>/api/wave-s/integrations/razorpay-sandbox` | `BLOCKED_EXTERNAL` |
| **G-02** | **Penny-Drop Bank/UPI KYC & Fallback Workflow** | Engineering + Operations | RazorpayX FAV enabled, threshold policy doc, quarantine fallback + cheque/RPD SOP verified on staging | `npx tsx --test server/waveB.test.ts server/waveS.test.ts` *(plus staging FAV integration smoke once FAV adapter wired)* | `BLOCKED_EXTERNAL` |
| **G-03** | **WhatsApp Templates (Quiet Hours), TRAI DLT SMS & SMTP** | Growth/Ops + Engineering | Meta WABA verified, `en/te/hi/ta/kn` utility templates approved, `21:00–09:00 IST` quiet-hours guard deployed, TRAI DLT PE/Template IDs active, SES/SMTP SPF/DKIM/DMARC verified | `npx tsx --test server/whatsapp.test.ts server/waveF.test.ts server/waveR.test.ts` | `BLOCKED_EXTERNAL` |
| **G-04** | **Chartered Accountant (CA) Tax & Ledger Opinion** | External CA Firm + Finance | Written memo approving 18% GST SAC 9985, Rule 46 `<=16`-char serials, Sec 52 TCS 0.5%, §393 (194-O) TDS 0.1%, `₹0` worker fee, direct DBT, zero wallet, plus `Batch 1` BigInt rounding merged | `npx tsx --test src/domain/domain.test.ts server/waveE.test.ts server/waveM.test.ts server/waveQ.test.ts` | `BLOCKED_EXTERNAL` |
| **G-05** | **DPDP Counsel Legal & Rule 14 SLA Sign-Off** | External DPDP Counsel / DPO | Signed Rule 3 multilingual Privacy Notice, named DPO, Retention/Legal Hold schedule, automated Rule 14 export pack verified (`automatedExportPending: false`) & erasure SOP | `npx tsx --test server/waveF.test.ts server/waveS.test.ts server/v4DataExportAuditContract.test.ts` | `BLOCKED_EXTERNAL` |
| **G-06** | **Independent VAPT Penetration Test & Retest** | External CERT-In / CREST Pen-Test Vendor | Signed RoE, VAPT report with 0 Critical/High open findings (covering `ADMIN|BUYER|AGENCY|WORKER` IDOR, MFA, webhooks, SQL/money guards), signed Retest Certificate | `npx tsx --test server/v4StaticSecurityAudit.test.ts server/v4FourRoleRbacMatrix.test.ts server/adminMfa.test.ts` + `node scripts/run-e2e-contract-suite.mjs --dry-run` | `BLOCKED_EXTERNAL` |
| **G-07** | **Physical Android QR Camera + Offline Basement QA** | QA Lead + Field Ops | Signed device test sheet on 2–3 GB budget Android phone covering daylight/dim QR scan, offline `idb` enqueue, online idempotent `/clock` sync, `CHECK_IN -> CHECK_OUT`, logout purge | `npx playwright test e2e/mobile.spec.ts e2e/v4MobileViewportTouchTargets.spec.ts e2e/v4ErrorHandlingAndOfflineState.spec.ts` | `BLOCKED_EXTERNAL` |
| **G-08** | **Managed PG16, Migrations `001..030`, TLS/HSTS, PITR & Alerts** | DevOps / SRE | PG16 `app_runtime` role (`app_runtime|f|f`), all `001..030` migrations + grants synced, HSTS + TLS 1.3 edge headers verified, PITR restore drill log (`restore-drill.sh`), alert rules tested | `PGHOST=... PGUSER=postgres ./deploy/staging/restore-drill.sh <backup.dump.age> <key>` + `curl -fsSI https://<host>/api/health` | `BLOCKED_EXTERNAL` |
| **G-09** | **Final CI, UI Rollout & Release Build Gate** | Engineering Lead | Clean `origin/main` build, zero server leaks in `dist/`, `v4MoneyContractGuard` & `v4StaticSecurityAudit` green, env preflight validated | `npm run lint && npm test && npm run build && node ui-kit/scripts/generate-tokens.mjs --check && node scripts/check-ui-rollout-gates.mjs` | `BLOCKED_EXTERNAL` |
