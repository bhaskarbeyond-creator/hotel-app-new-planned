# AtithiOps V4 — Secret & Vendor Credential Rotation Schedule (docs/VENDOR_CREDENTIAL_ROTATION_SCHEDULE.md)

> **Security Policy:** **ZERO real secrets, tokens, peppers, or vendor keys** may ever be stored in Git, docs, tickets, or logs. All production secret values live exclusively in KMS / Secret Manager (TBD_FROM_PROD_ENV).
> **Scope:** Application signing/encryption keys and Razorpay / RazorpayX credentials in AtithiOps V4 (server/index.ts, server/auth.ts, server/productApi.ts, server/cookieSession.ts, server/adminMfa.ts, server/v4ExternalProviderGate.ts, src/domain/fraudGuard.ts).

---

## 1. Credential Inventory & Rotation Cadence

> Proposed routine rotation intervals require formal SecOps/Compliance approval (**TBD_SIGN_OFF**). Suspected or confirmed compromise triggers **immediate emergency rotation (0-hour SLA)** regardless of schedule.

| Env Variable | Purpose & Code Consumer | Format / Length Guardrail | Proposed Cadence (TBD_SIGN_OFF) | Dual-Control Required? | Rotation Impact (Single-Key Behavior) |
| --- | --- | --- | --- | --- | --- |
| SESSION_SECRET | Engine-audience HMAC bearer token signing (server/auth.ts) | >= 32 chars in prod (SESSION_SECRET_TOO_WEAK_IN_PRODUCTION); must differ from PRODUCT_SESSION_SECRET | Every **90 days** | Yes (2-person KMS approval) | **Immediate invalidation** of active engine bearer tokens. |
| PRODUCT_SESSION_SECRET | Product-audience bearer tokens + session-bound CSRF HMAC (server/productApi.ts, server/cookieSession.ts) | >= 32 chars in prod; must strictly differ from SESSION_SECRET | Every **90 days** | Yes (2-person KMS approval) | **Immediate invalidation** of active product bearer tokens and browser X-CSRF-Token values (users refresh/re-auth). |
| OTP_HMAC_SECRET | OTP challenge HMAC (server/v4ExternalProviderGate.ts) | >= 16 non-whitespace chars | Every **90 days** | Yes | In-flight unverified OTPs fail verification (users request fresh OTP). |
| INTERNAL_API_TOKEN | Timing-safe auth for internal engine mutation routes (server/index.ts) | >= 32 bytes CSPRNG (>= 64 hex / 43+ base64url chars) | Every **60–90 days** | Yes | Caller + API must swap together or via brief maintenance window (401/403 on mismatch). |
| QR_SIGNING_SECRET | Shift QR token mint/redeem signing (server/index.ts, server/productApi.ts) | >= 32 bytes CSPRNG (TBD_SIGN_OFF) | Every **90 days** (between shift peaks) | Yes | Previously printed/cached unredeemed QR tokens reject on scan; supervisors re-mint fresh shift QRs. |
| OVERRIDE_SIGNING_SECRET | Floor/supervisor override token signing (server/index.ts) | >= 32 bytes CSPRNG (TBD_SIGN_OFF) | Every **90 days** | Yes | Previously issued pending overrides expire/fail verification. |
| ADMIN_MFA_ENC_KEY | 32-byte master key deriving AES-256-GCM TOTP seed encryption & recovery-code digests (server/adminMfa.ts) | **Exact 32 bytes** (64 hex chars or 32-byte base64/base64url) | Every **180 days** (or immediate on leak) | **Mandatory** (IC + SecOps + Admin Lead) | **HIGH RISK:** Direct swap without key-version re-wrap (key_version bump) breaks decryption of stored ADMIN TOTP seeds and locks out admins! |
| SERVER_KYC_PEPPER | Deterministic KYC + bank last-4 HMAC-SHA256 pepper (computeWorkerDocHash, computeServerKycHash in src/domain/fraudGuard.ts) | >= 16 non-whitespace chars (recommended >= 32 bytes CSPRNG) | **Annual / Compromise-Only** (TBD_SIGN_OFF) | **Mandatory** (SecOps + DPO + Legal) | **HIGH RISK:** Deterministic dedup hash changes for new submissions; requires planned re-hash / re-verification workflow (TBD_LEGAL_SIGN_OFF). |
| RAZORPAY_KEY_ID & RAZORPAY_KEY_SECRET | Standard Payments API auth (server/index.ts) | rzp_test_* (test) / rzp_live_* (prod) + vendor secret | Every **90 days** (or per Razorpay dashboard cycle) | Yes (Treasury + Eng) | Razorpay supports overlapping key expiry window during cutover; revoke old key only after smoke check passes. |
| RAZORPAY_PAYMENTS_WEBHOOK_SECRET | HMAC-SHA256 check on POST /api/integrations/razorpay/payments/webhook | >= 16 non-whitespace chars (never falls back to RAZORPAY_WEBHOOK_SECRET) | Every **90 days** | Yes (Treasury + Eng) | Brief mismatch window if vendor & KMS swap are non-atomic (503 if unset -> Razorpay retries). |
| RAZORPAY_WEBHOOK_SECRET | HMAC-SHA256 check on POST /api/webhooks/razorpay | >= 16 non-whitespace chars | Every **90 days** | Yes (Treasury + Eng) | Brief mismatch window (503 fail-closed when unset -> Razorpay retries). |
| RAZORPAYX_KEY_ID, RAZORPAYX_KEY_SECRET, RAZORPAYX_ACCOUNT_NUMBER | Live RazorpayX DBT payouts (server/v4ExternalProviderGate.ts, server/payoutWorker.ts) | ^rzp_live_[A-Za-z0-9_-]{8,}$, >= 12 non-whitespace chars, ^\d{8,20}$ | Every **90 days** (after live gate) | **Mandatory** (Finance Controller + SecOps) | Currently sandbox-gated (isDispatchEnabled() === false, CA_ESCROW_RECONCILIATION_SIGN_OFF pending). Pause payout worker during swap. |

---

## 2. Dual-Control Verification Protocol

No single engineer or finance operator may unilaterally generate, inject, and approve production secret rotation:

1. **Change Request & Pre-Flight Ticket (Operator A — Initiator):**
   
   - Record secret name(s), reason (SCHEDULED vs EMERGENCY_COMPROMISE), planned IST maintenance/low-traffic window (**02:00–05:00 IST** recommended for session/QR keys), and rollback plan.
   - Verify target environment (staging first, never prod untested).
2. **Independent Generation & KMS Staging (Operator A):**
   
   - Generate CSPRNG secrets locally inside KMS / Hardware RNG or ephemeral memory (openssl rand -hex 32 — **never** echo to shell history or terminal logs saved to CI):
     
     - Use **64 hex chars** (32 bytes) for ADMIN_MFA_ENC_KEY (exact 32-byte constraint).
     - Use >= 48 random hex/base64url chars for SESSION_SECRET, PRODUCT_SESSION_SECRET, INTERNAL_API_TOKEN, QR_SIGNING_SECRET, OVERRIDE_SIGNING_SECRET, OTP_HMAC_SECRET, SERVER_KYC_PEPPER.
   - Confirm SESSION_SECRET !== PRODUCT_SESSION_SECRET.
3. **Peer & Governance Approval (Operator B — Approver):**
   
   - Verify ticket matches KMS secret path/version (TBD_FROM_PROD_ENV), confirm zero secret strings appear in PRs/tickets/CI logs, and verify scripts/check-secrets.mjs passes on repo.
   - For RAZORPAY_* / RAZORPAYX_*, **Treasury/Finance Approver** performs vendor dashboard key creation while **Platform Approver** stages KMS update.

---

## 3. Zero-Downtime Secret Swap Procedures

### 3.1 Vendor-Overlapping Credentials (RAZORPAY_KEY_*, RAZORPAYX_KEY_*)

1. **Pause Outbound Worker (RazorpayX only):** Pause runPayoutDispatchCycle cron/worker (TBD_FROM_PROD_ENV) so zero DISPATCHING jobs sit mid-flight during key swap.
2. **Create Secondary Key in Razorpay / RazorpayX Dashboard:** Keep old key temporarily active (vendor overlap window, typically 24h in Razorpay).
3. **Stage New Key Pair in KMS & Roll Replicas:** Update RAZORPAY_KEY_ID + RAZORPAY_KEY_SECRET (or RAZORPAYX_*), perform rolling restart of API containers, and verify /api/health (200).
4. **Run Post-Rotation Smoke Check (Section 4).**
5. **Deactivate Old Key in Razorpay Dashboard** immediately after smoke checks pass.

### 3.2 Webhook Secrets (RAZORPAY_PAYMENTS_WEBHOOK_SECRET, RAZORPAY_WEBHOOK_SECRET)

> Note: server/index.ts reads one active secret per route (503 if empty, 401/403 on signature mismatch). Perform during low webhook volume (02:00–05:00 IST) and replay any failed deliveries.

1. Generate new high-entropy webhook secret (>= 32 chars) in KMS (and copy directly into Razorpay Webhook Settings input without saving to disk/chat).
2. Update Razorpay Dashboard webhook secret and KMS secret version within the same **< 60s** cutover window -> rolling restart API replicas.
3. Verify GET /api/health shows webhookSecretConfigured: true (200).
4. Replay any webhook events that hit 401/503 during the < 60s cutover via Razorpay Dashboard **Resend Webhook** (idempotent via atithi_v14.webhook_events + payload_fingerprint).

### 3.3 Internal / Single-Key Signing Secrets (INTERNAL_API_TOKEN, SESSION_SECRET, PRODUCT_SESSION_SECRET, OTP_HMAC_SECRET, QR_SIGNING_SECRET, OVERRIDE_SIGNING_SECRET)

1. **Schedule Low-Traffic Window (02:00–05:00 IST)** unless emergency compromise dictates immediate rotation.
2. **Atomic Swap for INTERNAL_API_TOKEN:** Update KMS -> rolling-restart internal worker/caller + API service together so timingSafeEqual checks never drift across replicas.
3. **Session & CSRF Rotation (SESSION_SECRET, PRODUCT_SESSION_SECRET):**
   
   - Update KMS and perform rolling replica restart (readyz drains old pods gracefully).
   - Expect 401 / CSRF_INVALID (403) on stale client tabs until browser reloads /api/v1/auth/session (cookie-backed sessions re-derive fresh CSRF under the new PRODUCT_SESSION_SECRET automatically on session fetch/re-login).
4. **QR & Override Rotation (QR_SIGNING_SECRET, OVERRIDE_SIGNING_SECRET):**
   
   - Update KMS -> rolling restart -> instruct on-site Buyer/Agency coordinators to refresh active shift QR codes (/api/qr/mint).

### 3.4 High-Risk Stateful Keys (ADMIN_MFA_ENC_KEY, SERVER_KYC_PEPPER)

- **ADMIN_MFA_ENC_KEY (AES-256-GCM Seed Wrapping):**
  
  - **Routine Rotation:** Must run an offline/maintenance dual-key re-encryption job under migration_owner that decrypts each row's encrypted_seed with key_version = N (old key) and re-encrypts with key_version = N + 1 (new key), while also updating recovery code digests if digestKey changes (TBD_FROM_PROD_ENV maintenance script).
  - **Emergency Compromise:** Immediately revoke all ADMIN cookie sessions (docs/DPDP_INCIDENT_AND_DATA_BREACH_PLAYBOOK.md Phase 2B), swap ADMIN_MFA_ENC_KEY in KMS, purge compromised TOTP rows, and force verified out-of-band ADMIN MFA re-enrollment (/api/v1/auth/mfa/enroll/start).
- **SERVER_KYC_PEPPER (Deterministic KYC HMAC):**
  
  - Do **not** rotate casually in-place without a migration/re-verification plan (TBD_LEGAL_SIGN_OFF), because computeWorkerDocHash and computeServerKycHash will produce new digests for existing PAN/Voter/Bank tuples. On confirmed compromise, rotate KMS pepper immediately and flag active workers for silent/guided KYC re-verification on next onboarding touchpoint.

---

## 4. Post-Rotation Verification & Smoke Checks

Execute immediately after rolling deployment completes (and **never** print actual secret values in shell output):

---

## 5. Pending Environment & Governance Placeholders

| Item | Status | Owner |
| --- | --- | --- |
| Production KMS / Secret Manager paths, IAM dual-approval policy, & deploy reload CLI | TBD_FROM_PROD_ENV | SRE / Platform Ops |
| Approved routine rotation cadence (90d / 180d / annual SERVER_KYC_PEPPER policy) | TBD_SIGN_OFF | SecOps + CISO / Compliance |
| ADMIN_MFA_ENC_KEY dual-version re-encryption maintenance script (key_version bump) | TBD_FROM_PROD_ENV | Backend Engineering |
| Live RAZORPAYX_* cutover & CA_ESCROW_RECONCILIATION_SIGN_OFF | TBD_SIGN_OFF | Finance Controller + CA |
