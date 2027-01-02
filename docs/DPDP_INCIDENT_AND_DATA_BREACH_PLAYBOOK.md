# AtithiOps V4 — DPDP Act 2023 Incident Response & Data Breach Playbook (docs/DPDP_INCIDENT_AND_DATA_BREACH_PLAYBOOK.md)

> **Classification:** Operational Security & Compliance Runbook — **Zero Secrets / Zero Raw PII**
> **Regulatory Baseline:** Digital Personal Data Protection Act, 2023 (India) & DPDP Rules (TBD_LEGAL_SIGN_OFF on operative rule triggers, form fields, and exact notification clocks)
> **Workspace Snapshot Caveat:** Code references in this runbook were verified against the local workspace (origin/main); production infrastructure endpoints, legal contacts, and any audit/v4-isolated-slices-only projection hardening (such as stripping display_name at /api/v1/auth/session) must be cross-verified in the target deployment and are marked **TBD_FROM_PROD_ENV** or **TBD_LEGAL_SIGN_OFF** where unverified.

---

## 0. Zero-PII Architecture & Verified Isolation Guardrails

AtithiOps V4 minimizes Personal Data Principal blast radius by design:

| Control Domain | Verified Implementation | What Is Stored / Transmitted | Residual Breach Surface |
| --- | --- | --- | --- |
| **Aadhaar & KYC Identity** | src/domain/fraudGuard.ts (computeWorkerDocHash, computeServerKycHash, containsRawAadhaar), server/index.ts | **Never stores raw 12-digit Aadhaar.** Accepts AADHAAR_LAST4 / PAN / VOTER_ID + bankIfsc + bankAccountLast4 and derives HMAC-SHA256 digests keyed by SERVER_KYC_PEPPER. Raw 12-digit Aadhaar in shift/audit notes triggers C01_DPDP_RAW_AADHAAR_EXPOSED. | Leakage of unmasked PAN/IFSC in client payloads, free-text notes bypassing scrubbers, or compromise of SERVER_KYC_PEPPER. |
| **Session & Identity Projection** | server/cookieSession.ts, db/migrations/023_v14_83_wave_v4_08a1_cookie_sessions.sql | __Host-ao_session (HttpOnly; Secure; SameSite=Lax; Path=/, no Domain) stores **only** session_digest = SHA-256(rawToken) in atithi_product_v1.cookie_sessions; display_name is excluded from cookie_sessions storage (lookup_cookie_session_by_digest joins users). (Note: V4 target strips display_name from external session projection; in this snapshot /api/v1/auth/session in server/productApi.ts still emits user.displayName — verify deployment build.) | Compromise of PRODUCT_SESSION_SECRET / SESSION_SECRET, stolen __Host-ao_session cookie, or accidental logging of users.display_name / users.email. |
| **Tenant Isolation (PG16)** | server/db.ts (withTenantTx), db/migrations/033_v4_08s5_s6_security_provider_pipeline.sql | withTenantTx validates strict RFC UUID, optionally executes SET LOCAL ROLE app_runtime, and scopes set_config('app.tenant_id', $1, true). ENABLE + FORCE ROW LEVEL SECURITY enforced on tenant tables; app_runtime has rolsuper = false, rolbypassrls = false, and DELETE/TRUNCATE revoked. | Any route querying DB outside withTenantTx, unguarded SECURITY DEFINER function, or misconfigured connection running as migration/superuser role. |
| **Admin Audit & Webhook Hygiene** | server/waveUApi.ts (scrubAdminReason), db/migrations/033_* | scrubAdminReason() strips Bearer tokens, JWTs, emails, PAN, 12-digit Aadhaar, 10-digit/+91 phones, exact GPS pairs, and otp/token/api_key KV pairs. Webhook persistence (provider_webhook_events) stores zero raw payloads/PII. | Pre-scrubber ingress logs (CDN/reverse-proxy/APM) if request bodies or query strings are logged raw. |
| **DPDP Governance Ledger** | server/safetySosApi.ts, db/migrations/005_*, db/migrations/010_* | Append-only atithi_product_v1.dpdp_consents and atithi_product_v1.dpdp_request_outcomes (BEFORE UPDATE OR DELETE + BEFORE TRUNCATE immutability triggers). ERASURE completion enforces maker-checker, Admin MFA step-up, LEGAL_HOLD_ACTIVE (409), and STATUTORY_RETENTION_ACTIVE (409). | Unauthorized erasure suppression, delayed breach reporting, or failure to propagate erasure to downstream backups/logs (TBD_LEGAL_SIGN_OFF for immutable audit retention exemptions). |

---

## 1. Incident Severity Matrix (P0–P3)

Classify within **15 minutes** of detection using worst-case confirmed or suspected impact. Never downgrade solely because data was hashed unless key confidentiality is also proven intact.

| Severity | Classification | AtithiOps V4 Concrete Triggers | Target Acknowledge / Contain | Escalation & Legal Gate |
| --- | --- | --- | --- | --- |
| **P0** | **Critical Personal Data Breach / Systemic Isolation Failure** | • Confirmed or suspected cross-tenant read/write bypass of FORCE RLS (e.g., missing app.tenant_id, superuser pool leak, DB_ROLE_UNSAFE bypassed). • Unauthorized exfiltration of raw Aadhaar/PAN/bank account numbers, decrypted users.email/display_name bulk export, or unredacted PII in public logs/buckets. • Compromise of SERVER_KYC_PEPPER, ADMIN_MFA_ENC_KEY, DATABASE_URL (app_runtime or owner), SESSION_SECRET, PRODUCT_SESSION_SECRET, or INTERNAL_API_TOKEN. • Confirmed unauthorized ADMIN session hijack or MFA bypass. | **Ack:** <= 10 min **Contain:** <= 30 min | Incident Commander + DPO (DPDP_DPO_EMAIL / TBD_FROM_PROD_ENV) + CTO + External Legal Counsel (**mandatory DPB & Principal notification assessment — TBD_LEGAL_SIGN_OFF**). |
| **P1** | **High-Risk Security Incident / Scoped Breach** | • Single-tenant unauthorized account/session access (e.g., compromised BUYER/AGENCY cookie or stolen CSRF-bypassed token) without cross-tenant blast. • Accidental exposure of masked PII (display_name, email, phone) in support tickets, telemetry, or admin reason fields before scrubber coverage. • Provider credential leak (RAZORPAY_KEY_SECRET, RAZORPAY_*WEBHOOK_SECRET, WHATSAPP_APP_SECRET, DPDP_EXPORT_SIGNING_SECRET). • Unauthorized modification/rejection on dpdp_requests or erroneous erasure violating legal_hold. | **Ack:** <= 15 min **Contain:** <= 60 min | Incident Commander + Security On-Call + DPO (TBD_LEGAL_SIGN_OFF on whether threshold constitutes a reportable "personal data breach" under DPDP Sec. 8(6)). |
| **P2** | **Moderate Exposure / Control Degradation** | • Unauthenticated or cross-role probing blocked by withTenantTx / ADMIN MFA step-up, but revealing anomalous enumeration attempts. • DPDP request SLA backlog (PENDING aging risk) or dpdp_consents enforcement mismatch on a non-PII queue. • Non-sensitive secret exposure (e.g., staging-only token, test-mode key) with zero production user impact verified. | **Ack:** <= 1 hr **Contain:** <= 4 hr | Security On-Call + Engineering Lead; DPO weekly review. |
| **P3** | **Low / Near-Miss Hygiene Defect** | • Single-user benign display glitch, blocked malformed payload caught by scrubAdminReason, or automated scanner false positive with zero data egress. • Documentation/retention metadata drift with no live principal impact. | **Ack:** <= 1 business day **Remediate:** Next sprint | Engineering triage + post-incident control hardening ticket. |

---

## 2. Detection & Containment Checklist

**Golden Rule:** Contain **before** debugging root cause, and **never** paste raw PII, raw session tokens, Aadhaar/PAN digits, or env secrets into Slack, Jira, or incident channels. Reference only tenant_id, user_id, request_id, or truncated sess_<16hex> handles.

### Phase 2A — Immediate Triage & Forensic Verification (Read-Only, <= 15 min)

### Phase 2B — Session & Account Revocation

Choose the narrowest scope that eliminates active attacker persistence; for **P0**, execute **global revocation**.

1. **Targeted User / Session Revocation via Authenticated API (P1/P2):**
   
   - Revoke a specific active cookie session handle (sess_<16hex> from GET /api/v1/auth/sessions):
     
     - POST /api/v1/auth/sessions/:sessionRef/revoke (CSRF token + same-Origin required on cookie auth).
   - Revoke all other cookie sessions for a compromised user:
     
     - POST /api/v1/auth/sessions/revoke-others.
   - Disable a compromised user account (ADMIN only, requires ENFORCE_ADMIN_MFA_STEP_UP=true step-up grant + CSRF + Origin):
     
     - POST /api/v1/admin/users/:id/status with { "active": false, ... } — verified to automatically revoke active cookie and bearer sessions.
2. **Emergency Global or Tenant-Wide Session Kill in PostgreSQL (P0):**
   
   - Execute using the privileged maintenance role (since app_runtime is RLS-scoped to one tenant at a time):
   
    code SQL
   ```
   -- Scope to ONE tenant (remove WHERE tenant_id = ... ONLY for platform-wide P0)
   BEGIN;
   UPDATE atithi_product_v1.cookie_sessions
      SET revoked_at = COALESCE(revoked_at, clock_timestamp()),
          revoke_reason = COALESCE(revoke_reason, 'REVOKED')
    WHERE tenant_id = '<TENANT_UUID>'
      AND revoked_at IS NULL;
   
   UPDATE atithi_product_v1.sessions
      SET revoked_at = COALESCE(revoked_at, clock_timestamp()),
          last_seen_at = NULL,
          idle_expires_at = NULL
    WHERE tenant_id = '<TENANT_UUID>'
      AND revoked_at IS NULL;
   COMMIT;
   ```
   
   - (Note: chk_sessions_idle_window in db/migrations/033 requires last_seen_at = NULL and idle_expires_at = NULL whenever revoked_at IS NOT NULL on atithi_product_v1.sessions.)
3. **Deactivate Rogue / Compromised Admin MFA Enrollment (P0/P1):**
   
   - Revoke all active ADMIN sessions first (Step 2 above), then reset MFA enrollment / increment epoch via controlled admin recovery or KMS-backed maintenance procedure (TBD_FROM_PROD_ENV for break-glass ops ticket sign-off).

### Phase 2C — Secret, INTERNAL_API_TOKEN & Key Rotation Checklist

Rotate in **KMS / Secret Manager** (TBD_FROM_PROD_ENV) -> rolling restart app replicas -> verify /api/health -> purge old secret versions after grace window (**0 sec grace** for compromised keys).

| Secret / Env Var | Blast Radius / Impact on Rotation | Immediate Rotation Steps |
| --- | --- | --- |
| INTERNAL_API_TOKEN | Guards internal engine mutation routes (/api/qr/mint, /api/payouts/*, etc.) via crypto.timingSafeEqual. | 1. Generate >= 32-byte CSPRNG token in KMS. 2. Update both API server and authorized internal callers atomically. 3. Restart services; verify 401/403 with old token and 200 with new token. |
| SESSION_SECRET & PRODUCT_SESSION_SECRET | Signs bearer tokens (server/auth.ts, min 32 chars in prod) and derives session-bound CSRF HMAC (server/cookieSession.ts). | 1. Generate new 64-char CSPRNG secrets. 2. Deploy & restart — **all active bearer tokens and CSRF tokens invalidate immediately** (expected fail-closed behavior). 3. Re-authenticate operators. |
| ADMIN_MFA_ENC_KEY | 32-byte AES-256-GCM key encrypting ADMIN TOTP seeds (server/adminMfa.ts). | **CAUTION:** Rotating without re-encrypting stored encrypted_seed rows locks out all enrolled ADMINs! 1. First revoke all ADMIN sessions. 2. Run offline/maintenance key-version re-wrap (key_version bump) using old + new key in KMS, **OR** if old key is untrusted, wipe compromised TOTP enrollments and force clean re-enrollment with verified identities (TBD_FROM_PROD_ENV). |
| SERVER_KYC_PEPPER | Keyed HMAC-SHA256 pepper for computeWorkerDocHash & computeServerKycHash (src/domain/fraudGuard.ts). | **CAUTION:** Changing pepper alters deterministic deduplication digests for future submissions. 1. Immediately rotate SERVER_KYC_PEPPER in KMS if leaked. 2. Plan controlled re-verification / re-hashing of active worker KYC tuples (never store raw Aadhaar!) per legal/fraud review (TBD_LEGAL_SIGN_OFF). |
| QR_SIGNING_SECRET, OVERRIDE_SIGNING_SECRET, OTP_HMAC_SECRET | Offline QR shift tokens, supervisor overrides, and OTP HMAC digests. | 1. Rotate in KMS and restart. 2. Active QR tokens / OTPs minted under old secret fail closed immediately — notify on-site hotel supervisors to refresh QR sheets. |
| DPDP_EXPORT_SIGNING_SECRET | Signs DPDP portability/export bundles (server/v4ExternalAdapters.ts). | 1. Rotate immediately in KMS. 2. Invalidate any uncollected export download links signed by prior key. |
| DATABASE_URL (app_runtime) & Provider Keys | PGPASSWORD, RAZORPAY_KEY_SECRET, RAZORPAY_*WEBHOOK_SECRET, WHATSAPP_APP_SECRET, WHATSAPP_ACCESS_TOKEN. | 1. Rotate app_runtime DB password via ALTER ROLE app_runtime WITH PASSWORD ... + update KMS DATABASE_URL. 2. Rotate Razorpay/Meta webhook secrets in vendor dashboards + KMS simultaneously (503 fail-closed during swap window). |

### Phase 2D — Emergency Maintenance Mode & Tenant Suspension

- **Platform-Wide Freeze (P0 Cross-Tenant Suspected):**
  
  - Set MAINTENANCE_MODE=true in runtime env and restart/drain ingress (TBD_FROM_PROD_ENV for load balancer / WAF block rule).
- **Single-Tenant Isolation / Suspension (P0/P1 Tenant-Scoped Compromise):**
  
  - Verified lifecycle FSM (server/waveUApi.ts): PROVISIONED -> ACTIVE <-> SUSPENDED -> ARCHIVED (ARCHIVED is strictly terminal; cannot transition directly PROVISIONED -> SUSPENDED).
  - Suspend active tenant via PATCH /api/wave-u/admin/tenants/:id/status:
    
    - Requires ADMIN role, withTenantTx, expectedRowVersion, status: "SUSPENDED", and PII-free reason (>= 3 chars after scrubAdminReason()).
    - Immediately pair with Phase 2B SQL session revocation for tenant_id = '<TENANT_UUID>' because suspending the lifecycle record alone does not flush pre-existing cookie rows unless session revocation is also executed.
  - Enable legal_hold = true on any related open dpdp_requests rows via POST /api/v1/safety/dpdp/requests/:id/decide (non-terminal update first, as MIXED_HOLD_RELEASE_FORBIDDEN enforces separation of hold toggles and terminal decisions) to prevent premature deletion of forensic state during investigation.

---

## 3. Statutory DPB & Affected-Principal Notification Timelines

> **Legal Gate Notice:** Every statutory clock, threshold, materiality test, and submission portal workflow below is marked **TBD_LEGAL_SIGN_OFF** until confirmed in writing by designated Indian privacy counsel and the Data Protection Officer (DPDP_DPO_EMAIL: TBD_FROM_PROD_ENV).

### 3.1 Internal Escalation & Assessment Clock

| Milestone | Target Window | Owner | Legal Gate |
| --- | --- | --- | --- |
| Breach suspected -> IC + Security + DPO alerted | **<= 15 min** (P0) / **<= 60 min** (P1) | On-Call IC | Internal SLA |
| Initial scope memo (categories of personal data, estimated principal count, tenant count, key compromise status) | **<= 6 hours** from detection | IC + DPO | Supports statutory filing |
| Formal DPDP Section 8(6) breach determination ("personal data breach" occurrence vs false alarm) | **<= 12 hours** from detection | DPO + External Privacy Counsel | **TBD_LEGAL_SIGN_OFF** |
| **Data Protection Board of India (DPB) Initial Intimation** | **"Without delay" / exact statutory hours (TBD_LEGAL_SIGN_OFF under DPDP Sec. 8(6) & notified Rules)** | DPO + Legal Counsel | **TBD_LEGAL_SIGN_OFF** |
| **Affected Data Principal Notification** (workers, buyer/agency users in impacted tenant_ids) | **"Without delay" / exact statutory window (TBD_LEGAL_SIGN_OFF), in English + 8th Schedule language where required (te/hi/ta/kn)** | DPO + Comms Lead | **TBD_LEGAL_SIGN_OFF** |
| Detailed DPB Follow-Up / Root Cause & Remediation Filing | **Within statutory follow-up window (TBD_LEGAL_SIGN_OFF — confirm 72h / extended rule schedule)** | DPO + Legal Counsel + CTO | **TBD_LEGAL_SIGN_OFF** |

### 3.2 Required Elements Checklist for Statutory & Principal Notices (TBD_LEGAL_SIGN_OFF)

Confirm final schema against notified DPDP Rules before transmission:

1. **Nature, category, and approximate volume** of Personal Data impacted (explicitly note whether Aadhaar was masked/hashed-only or raw-exposed, whether SERVER_KYC_PEPPER remained confidential, and whether ₹0 worker-fee bank/payout hashes were affected).
2. **Date/time (IST)** of occurrence, detection, and containment.
3. **Likely consequences** for affected Data Principals (e.g., phishing/social engineering risk from display_name/email, vs low identity-theft risk if only salted digests leaked).
4. **Mitigation measures already taken** (session revocation, token/key rotation, FORCE RLS verification, tenant suspension).
5. **Recommended protective steps** for Data Principals (e.g., ignore unsolicited OTP/fee calls; AtithiOps never charges workers ₹1 or asks for PIN/OTP).
6. **DPO / Grievance Officer Contact:** DPDP_DPO_EMAIL = **TBD_FROM_PROD_ENV**, Portal/Phone = **TBD_FROM_PROD_ENV**.

---

## 4. Forensic Evidence Preservation & Postmortem Template

### 4.1 Chain-of-Custody & Evidence Preservation Rules

1. **Snapshot Before Cleanup:** Capture PG16 WAL position / PITR point-in-time marker (pg_current_wal_lsn(), TBD_FROM_PROD_ENV backup snapshot ID) and reverse-proxy/app log slices **before** log rotation or replica replacement.
2. **Immutable DB Trails:** Never alter or disable immutability triggers (trg_dpdp_consents_immutable, trg_dpdp_request_outcomes_immutable, audit log triggers). Export forensic subsets via read-only queries (BEGIN READ ONLY) inside encrypted WORM storage (TBD_FROM_PROD_ENV).
3. **Zero-PII Ticket Hygiene:** Hash or mask all user emails/phones/names when pasting into postmortem docs; store raw forensic artifacts exclusively in the restricted Security/Legal vault (TBD_FROM_PROD_ENV) with SHA-256 checksums and access logs.
4. **DPDP Legal Hold Synchronization:** Ensure any dpdp_requests (ERASURE) touching affected principals have legal_hold = true documented until DPO + Legal Counsel authorize lift (TBD_LEGAL_SIGN_OFF).

### 4.2 Blameless Postmortem Template

 code Markdown
```
# Incident Postmortem — <INCIDENT_ID> (<P0|P1|P2|P3>)

- **Date / Time Detected (IST):** YYYY-MM-DD HH:MM IST
- **Date / Time Contained (IST):** YYYY-MM-DD HH:MM IST
- **Incident Commander / DPO Liaison:** <Name/Handle> / <TBD_FROM_PROD_ENV>
- **Impacted Tenant IDs (UUIDs only):** `<uuid>` (Count: N)
- **DPDP Act 2023 Breach Classification:** <Not a Personal Data Breach | Reportable Breach — TBD_LEGAL_SIGN_OFF>
- **DPB / Principal Notice Filed:** <N/A | Yes — Filing Ref & IST Timestamp> (`TBD_LEGAL_SIGN_OFF`)

## 1. Executive Summary (Zero Raw PII / Zero Secrets)
What happened, which AtithiOps V4 surface failed (e.g., RLS guard, session projection, webhook ingress, secret hygiene), and verified blast radius.

## 2. Data Categories & Architectural Mitigations Confirmed
- Raw 12-digit Aadhaar present? `[NO / YES — cite evidence]`
- `SERVER_KYC_PEPPER` / `ADMIN_MFA_ENC_KEY` / `SESSION_SECRET` compromised? `[NO / YES — rotation timestamp]`
- `cookie_sessions` digest-only & `FORCE RLS` intact? `[YES / NO]`
- Evidence Vault Checksum (SHA-256): `<digest>` (`TBD_FROM_PROD_ENV`)

## 3. Timeline (IST)
| Timestamp (IST) | Event / Action | Owner |
|---|---|---|
| HH:MM | Detection signal | |
| HH:MM | Containment executed (sessions revoked / keys rotated / tenant suspended) | |
| HH:MM | Legal & DPO assessment (`TBD_LEGAL_SIGN_OFF`) | |
| HH:MM | Recovery verified (`/api/health`, `FORCE RLS` audit) | |

## 4. Root Cause & Contributing Factors (5 Whys)
- Direct technical cause:
- Why existing guardrails (`withTenantTx`, `scrubAdminReason`, fail-closed boot, CI tests) did not prevent it:

## 5. Corrective & Preventive Action Items
| ID | Action | Owner | Priority | Target Date | Verification Check |
|---|---|---|---|---|---|
| CAPA-1 | | | P0/P1 | YYYY-MM-DD | Unit/PG RLS test + CI gate |
```

---

## 5. Unverified Production Placeholders (TBD_FROM_PROD_ENV / TBD_LEGAL_SIGN_OFF)

| Parameter / Role | Status | Action Required Before Production Sign-Off |
| --- | --- | --- |
| DPDP_DPO_EMAIL, Grievance Officer phone & postal address | TBD_FROM_PROD_ENV | Populate KMS/env + privacy notice footer before onboarding production tenants. |
| On-Call IC, Security Lead, DB Owner & External Privacy Counsel pager/contacts | TBD_FROM_PROD_ENV | Wire PagerDuty/on-call rotation and legal retainer hotline. |
| KMS / Secret Manager CLI & WORM forensic bucket ARN/URI | TBD_FROM_PROD_ENV | Attach exact cloud project commands and immutable retention bucket policy. |
| DPB reporting window (hours), portal format, & Principal notice exemptions | TBD_LEGAL_SIGN_OFF | Obtain written sign-off from Indian privacy counsel under DPDP Act 2023 Sec. 8(6) & notified Rules. |
| Session projection display_name strip confirmation on target prod build | TBD_FROM_PROD_ENV | Verify whether production runs hardened audit/v4-isolated-slices projection or current origin/main /api/v1/auth/session shape. |
