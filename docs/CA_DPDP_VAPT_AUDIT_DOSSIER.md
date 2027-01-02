# AtithiOps V4 — External Compliance & Sign-Off Dossier (CA / GST / TDS, DPDP Legal & External VAPT)

> **GO / NO-GO RELEASE VERDICT:** **`NO-GO FOR LIVE CUSTOMERS`** (`Status: PENDING_EXTERNAL_SIGN_OFF`)  
> **Release Gate Baseline (from Audit Brief):** `WIRED = 200 / 288 (69.44%)` **`[UNVERIFIED on stale 5e29188]`**, `VERIFIED = 0 / 288` **`[UNVERIFIED on stale 5e29188]`**. Zero production customer traffic, live GST tax invoicing (`caApproved: true`), or live payout disbursement is permitted until all three human external sign-off gates below pass with executed, non-fabricated evidence.

> **IMPORTANT BRANCH CAVEAT:** This dossier was authored by inspecting stale **`origin/main` (`5e29188`)**, **NOT** **`audit/v4-isolated-slices`** (`1f3e5a9` / active audit slice head).  
> Every metric, identifier, or post-split change absent from `origin/main` (`5e29188`) is explicitly stamped **`UNVERIFIED`** or **`NOT PRESENT on 5e29188`**, alongside the exact verified state on `origin/main` (`5e29188`):
> - **`WIRED = 200/288 (69.44%)` & `VERIFIED = 0/288`:** **`UNVERIFIED`** on `5e29188` (which has `src/navigation/manifest.ts` counts: `36 WIRED:VERIFIED`, `27 WIRED:UNVERIFIED`, `225 NOT_AVAILABLE:UNVERIFIED` out of `288`).
> - **`9/9 MOUNTED_V1` router slices:** **`UNVERIFIED`** on `5e29188` (`MOUNTED_V1` does not appear; `server/index.ts:567-826` mounts `26` `/api/*` handlers).
> - **`display_name` stripped from session projections (server + client):** **`NOT PRESENT / UNVERIFIED on 5e29188`** (on stale `origin/main`, `PublicProductUser` at `server/productApi.ts:121`, `CookieSessionLookupResult` at `server/cookieSession.ts:58`, `server/waveRApi.ts:878`, and `sessionUserSchema` at `src/domain/productApiClient.ts:758` still expose `displayName` — audit Section 2.3 explicitly checks that the stripped projection holds on `audit/v4-isolated-slices`).
> - **Sign-off Gate Codes (`CA_SAC_TDS_SIGN_OFF`, `CA_ESCROW_RECONCILIATION_SIGN_OFF`, `DPDP_LEGAL_SIGN_OFF`, `LEGAL_DPDP_PRIVACY_SIGN_OFF`, `EXTERNAL_PEN_TEST_SIGN_OFF`):** **`UNVERIFIED`** identifier tokens on `5e29188` (mapped cleanly below to each human gate, all starting `PENDING_EXTERNAL_SIGN_OFF`).

---

## Executive Sign-Off Gate Summary (`PENDING_EXTERNAL_SIGN_OFF`)

| Gate Category | Gate IDs (`[UNVERIFIED on 5e29188]`) | Companion Internal Prep Doc (`5e29188`) | Primary Blocking Risk Until Signed | Status |
|---|---|---|---|---|
| **1. CA / GST / TDS / Escrow** | `CA_SAC_TDS_SIGN_OFF`<br>`CA_ESCROW_RECONCILIATION_SIGN_OFF` | `docs/CA_GST_TCS_TDS_SIGNOFF_QUESTIONNAIRE.md` | Unapproved SAC code, 1-paisa rounding divergence (`invoicePdf.ts` vs `hospitalityDomainRules.ts`), `waveEApi.ts` `Math.round`, missing CGST/SGST/IGST DB columns, unverified ₹40L GSTR-3B & §393 TDS vs §194C boundary | **`PENDING_EXTERNAL_SIGN_OFF`** |
| **2. DPDP Legal & Privacy** | `DPDP_LEGAL_SIGN_OFF`<br>`LEGAL_DPDP_PRIVACY_SIGN_OFF` | `db/migrations/010_v14_56_wave_f.sql`<br>`server/v4PiiLogScrubber.ts` | Unapproved statutory retention schedule matrix, `display_name` session projection strip verification (`UNVERIFIED` on `5e29188`), unratified Notice/Consent & Data Fiduciary grievance/erasure SLA | **`PENDING_EXTERNAL_SIGN_OFF`** |
| **3. External CERT-In / VAPT** | `EXTERNAL_PEN_TEST_SIGN_OFF` | `docs/RBAC_TENANT_IDOR_TEST_PACK.md` | Independent black/grey-box penetration test across all `9/9 MOUNTED_V1` **`[UNVERIFIED]`** slices (`26` mounted handlers on `5e29188`), CSRF/Origin, `X-MFA-Step-Up`, cross-org `Maker != Checker`, PG `FORCE RLS` | **`PENDING_EXTERNAL_SIGN_OFF`** |

---

## 1. Gate 1 — Chartered Accountant: GST, SAC, TDS/TCS & Escrow Reconciliation

**Gate IDs:** `CA_SAC_TDS_SIGN_OFF`, `CA_ESCROW_RECONCILIATION_SIGN_OFF` **`[UNVERIFIED on 5e29188]`**  
**Current Repo Default:** `server/invoicePdf.ts:17` stamps **`DRAFT — PENDING CA TAX SIGN-OFF`** (`caApproved: false` default) and `server/waveJApi.ts:34-35,453` attaches `STATUTORY_TAX_DISCLAIMER`. Live RazorpayX payout dispatch stays disabled (`RazorpayXSandboxAdapter.isDispatchEnabled() === false`, `server/payoutWorker.ts:51-79`).

### 1.1 SAC Code Verification Checklist (`CA_SAC_TDS_SIGN_OFF`)

| Item | Code / Migration Evidence (`origin/main` `5e29188`) | CA Verification Required | Status |
|---|---|---|---|
| **SAC-01** | **Strict 6-Digit SAC Format & Blocked SaaS Code:** `^[0-9]{6}$` enforced in `server/waveEApi.ts:43,211` & `db/migrations/009_v14_55_wave_e.sql:32`. Candidate codes in `src/domain/commercial.ts:216,375`: **`998513`** (placement/agency), **`998514`**, **`998519`** (other support), **`998596`**, **`998315`**. Code **`998434`** is explicitly rejected (`invoicePdf.ts` blocks `caApproved: true` without valid 6-digit SAC; drafts default to `'PENDING_CA'`). | CA to assign exact 6-digit SAC per revenue stream: (a) hotel booking/platform facilitation fee, (b) agency manpower supply fee, (c) Tier-2 standby shortfall/cancellation fee (`paymentProvider.ts:52-58`). | `PENDING_EXTERNAL_SIGN_OFF` |
| **SAC-02** | **TDS Rate Reconciliation (§393 0.1% vs §194C 1%/2%):** `src/domain/commercial.ts:220,238-241` models **Income-tax Act 2025 §393** (formerly §194-O) ECO TDS at `0.1%` (`isEcoMarketplaceMode && !isIndividualUnder5L`), whereas `server/hospitalityDomainRules.ts:671,771,813-814` applies configurable contractor `tdsRateBps` (default `200n` = `2%`). `server/waveKApi.ts:34-35,939` flags threshold tracking pending CA sign-off. | CA to ratify: (1) Stage A/B direct-bank B2B treatment (§194C deducted by hotel vs §393 by ECO once `RAZORPAY_ROUTE` > ₹40L); (2) PAN-level `₹5,00,000` (`₹5L`) FY threshold ledger (`001..033j` lacks persistent PAN FY accumulator on `5e29188`); (3) Non-PAN higher rate (`5%`). | `PENDING_EXTERNAL_SIGN_OFF` |
| **SAC-03** | **CGST Sec 52 ECO TCS (0.5%) & GSTR-8:** `src/domain/commercial.ts:219,234-236` computes `ecoTcs05Paise` (`0.5%` on taxable value) only when `isEcoMarketplaceMode: true`. No `gstr8_monthly_returns` export table exists on `5e29188`. | CA to confirm: (1) Direct SaaS invoicing (`DIRECT_BANK_B2B`) triggers **0%** Sec 52 TCS; (2) Switching on `RAZORPAY_ROUTE` triggers mandatory Sec 52 GSTR-8 filing (`0.25% CGST + 0.25% SGST` or `0.5% IGST`). | `PENDING_EXTERNAL_SIGN_OFF` |

### 1.2 `BigInt` Paise Precision Audit (`CA_SAC_TDS_SIGN_OFF` & `CA_ESCROW_RECONCILIATION_SIGN_OFF`)

| Audit Check | Grounded Repo Finding (`origin/main` `5e29188`) | Required CA / Remediation Action | Status |
|---|---|---|---|
| **BIGINT-01** | **Compliant `BigInt` Engines:** `server/gm25/gm25AtomicSettlementService.ts:218,540-564`, `server/gm25/gm25AuditExportService.ts:241,489-515`, `server/hospitalityDomainRules.ts:62,129,802-815`, and `server/invoicePdf.ts:266,343,392` perform integer `BigInt` paise arithmetic and check `netPayablePaise === base + cgst + sgst + igst - tds`. | Attest arithmetic conservation across sample settlement batches (including values above `Number.MAX_SAFE_INTEGER` in `v4Gm25StreamingExport.test.ts:330`). | `PENDING_EXTERNAL_SIGN_OFF` |
| **BIGINT-02** | **1-Paisa Odd-Tax Divergence Found on `5e29188`:** For `117` paise (`₹1.17`) intra-state at 18%: `server/invoicePdf.ts:392,402-405` computes 18% first (`21` paise -> `10` CGST + `11` SGST), whereas `server/hospitalityDomainRules.ts:802-809` rounds 9% twice (`11 + 11 = 22` paise). | CA to mandate single canonical rounding rule (**Method A** 18%-first with odd paisa to SGST vs **Method B** independent 9% half-up) before enabling `caApproved: true`. | `PENDING_EXTERNAL_SIGN_OFF` |
| **BIGINT-03** | **Remaining `Number` / `Math.round` Sites Flagged on `5e29188`:** `server/waveEApi.ts:156,159,178,182,507-538` and `src/domain/commercial.ts:230-241` still use JS `Number` / `Math.round(...)` (bounded below `₹10 crore` at `waveEApi.ts:39`, `MAX_SAFE_INTEGER`). `server/invoicePdf.ts:387,398-400` converts validated `BigInt` back to `Number` after `MAX_SAFE_INTEGER` guard. | Confirm `waveEApi.ts` / `commercial.ts` migration to pure `BigInt` half-up before scaling above ₹10 Cr single-invoice ceiling, and confirm `Math.floor` customer-favoring cancellation rounding (`src/domain/paymentProvider.ts:52-58`). | `PENDING_EXTERNAL_SIGN_OFF` |

### 1.3 `₹0` Worker Fee, Direct Bank DBT & Zero Worker Wallet Invariant Audit

| Control Layer | Verified Enforcement on `origin/main` (`5e29188`) | CA Attestation Requirement | Status |
|---|---|---|---|
| **Database `CHECK` Constraints** | `db/migrations/001_atithi_v14.sql:128`, `db/migrations/013_v14_60_wave_i_disputes.sql:6,22` (`worker_fee_deduction_paise = 0`), and `db/migrations/033j_gm25_tenant_unique_and_ledger_guards.sql:86-99` reject any non-zero worker fee at the PostgreSQL layer. | Inspect schema DDL and confirm permanent zero worker commission (`worker_fee_paise = 0`). | `PENDING_EXTERNAL_SIGN_OFF` |
| **Backend Services & Direct-DBT Guard** | `server/gm25/gm25AtomicSettlementService.ts:246-256,540` (`assertZeroWorkerFee`), `server/waveKApi.ts:13,937-938` (`walletBalanceSupported: false`, `workerFeePaise: 0`), `server/v4Gm25StreamingExport.test.ts:380-390`, and `server/v4BankUpiValidationGuard.ts:8-24,68-75` (`WALLET_PAYOUT_FORBIDDEN` — strictly `DIRECT_DBT_BANK` or `DIRECT_DBT_UPI`). | Confirm RBI Master Direction on Prepaid Payment Instruments (PPI) exemption: zero stored-value worker wallets, zero pooled P2P balances, strict direct bank/PA settlement rails. | `PENDING_EXTERNAL_SIGN_OFF` |
| **Closed-System B2B Credits Isolation** | `db/migrations/009_v14_55_wave_e.sql:95-115` & `server/waveEApi.ts:954-1000` restrict `service_credit_ledger` strictly to `CLOSED_SYSTEM_NON_CASH` B2B org accounts (`nonTransferable: true`, `nonWithdrawable: true`, workers forbidden). | Confirm GST Sec 15 treatment (`GRANT` vs `CONSUME` offsetting B2B SaaS fee) and verify zero worker participation. | `PENDING_EXTERNAL_SIGN_OFF` |
| **Razorpay Route ₹40L GSTR-3B Gate** | `src/domain/paymentProvider.ts:78-119` blocks `RAZORPAY_ROUTE` unless `annualDomesticTurnoverPaise > 40_00_000 * 100` (`₹40L` substantiated by GSTR-3B); documents Cashfree 45-day unsplit auto-settlement risk. | Attest Stage A/B pre-₹40L `DIRECT_BANK_B2B` compliance & linked-account KYC checklist prior to activating `RAZORPAY_ROUTE`. | `PENDING_EXTERNAL_SIGN_OFF` |

### 1.4 GST Invoice, Credit/Debit Note & Escrow Reconciliation Steps (`CA_ESCROW_RECONCILIATION_SIGN_OFF`)

1. **Rule 46 Sequential Integrity (`<= 16` chars):** Verify `formatRule46Serial()` (`server/waveEApi.ts:40,97-113`) backed by `gst_serial_counters` (`009_v14_55_wave_e.sql:13-36`) produces unbroken `AO{YY}{YY}{INV|CN|DN}{seq}` IDs (`<= 16` chars) across April 1 – March 31 IST FY; decide state-GSTIN branch prefix strategy if multi-state registration applies.
2. **Append-Only Immutability:** Verify `deny_row_mutation()` `BEFORE UPDATE OR DELETE` and `BEFORE TRUNCATE` triggers on `gst_invoices`, `gst_adjustment_notes`, `service_credit_ledger`, `referral_attributions` (`009_v14_55_wave_e.sql:52-93,227-238`) and double-entry `verify_entry_complete_and_balanced()` (`001_atithi_v14.sql:468-530`).
3. **Credit Note Cap & Schema Gap:** Verify `server/waveEApi.ts:883-902` blocks `CN` before invoice date (`400 INVALID_ISSUE_DATE`) and blocks cumulative `SUM(CN) > invoice.total_paise` (`409 NOTE_EXCEEDS_INVOICE`) using `pg_advisory_xact_lock`. **Disclosed Gap:** `gst_invoices` (`009_v14_55_wave_e.sql:29-31`) lacks separate `cgst_paise`/`sgst_paise`/`igst_paise`/`place_of_supply` columns, and `gst_adjustment_notes` (`009_v14_55_wave_e.sql:63-78`) lacks GST component split & Sec 34(2) Nov-30 statutory cutoff — CA must sign off on additive migration before GSTR-1 export.
4. **3-Way Escrow / Bank Reconciliation:** Reconcile `journal_entries` (`CASH_BANK_CLEARING` / `CUSTOMER_ADVANCES` / `AGENCY_OBLIGATIONS` / `TAXES_PAYABLE`) = `gst_invoices` − `gst_adjustment_notes` = bank/Razorpay PG settlement UTRs (within `0` paise tolerance; pre-UTR rows strictly `PENDING PROVIDER CONFIRMATION`). Also confirm 150-day/180-day ITC reversal flags (`src/domain/fraudGuard.ts:89-90,612-620`).

---

## 2. Gate 2 — DPDP Legal & Privacy Sign-Off

**Gate IDs:** `DPDP_LEGAL_SIGN_OFF`, `LEGAL_DPDP_PRIVACY_SIGN_OFF` **`[UNVERIFIED on 5e29188]`**  
**Legal Framework:** Digital Personal Data Protection Act, 2023 (DPDP Act) & DPDP Rules (`dpdp_requests`, `dpdp_request_outcomes`, `dpdp_consents`).

### 2.1 Data-Copy / Export & Erasure Lifecycle (`dpdp_requests` + `dpdp_request_outcomes`)

**Grounded Repo Modules:** `db/migrations/010_v14_56_wave_f.sql:12-69`, `db/migrations/031_v4_08h1_safety_sos_incidents.sql:75,227-244`, `server/waveFApi.ts:10-12,49-57,536-710`, `server/safetySosApi.ts:17-20,2239-2635`, `server/waveSApi.ts:10-11,108-130` (`L2` export-bundle & erasure-dry-run).

| Lifecycle Step | API Route & Guard (`origin/main` `5e29188`) | Implemented Invariant | Legal Counsel Verification Required | Status |
|---|---|---|---|---|
| **1. Notice & Purpose Consent Capture** | `POST /api/v1/safety/dpdp/consents` (`safetySosApi.ts:2327-2375`) & notification gating (`waveFApi.ts:13` -> `409 CONSENT_REQUIRED` if no granted consent) | Forced-RLS insert into `dpdp_consents`; consent withdrawal checks block discretionary outreach outbox claims. | Review notice language across `en/te/hi/ta/kn` for itemized purpose specificity & plain-language withdrawal parity (DPDP Act §6). | `PENDING_EXTERNAL_SIGN_OFF` |
| **2. Data Principal Access / Export Request** | `POST /api/v1/safety/dpdp/requests` (`kind: 'EXPORT'`) & `GET /api/wave-s/dpdp/requests/:id/export-bundle` (`waveSApi.ts:10`) | Creates `REQUESTED` row + immutable `dpdp_request_outcomes` event (`deny_row_mutation()`). `export-bundle` emits scrubbed, requester/ADMIN-scoped manifest only. | Confirm machine-readable JSON/PDF export completeness (attendance, shift offers, masked payout history, consents) within statutory turnaround SLA. | `PENDING_EXTERNAL_SIGN_OFF` |
| **3. Erasure Dry-Run & Hold Blocking** | `POST /api/wave-s/dpdp/requests/:id/erasure-dry-run` (`waveSApi.ts:11,111-125`) & `POST /api/v1/safety/dpdp/requests/:id/decide` (`safetySosApi.ts:2455-2635`) | Verdicts: `LEGAL_HOLD_ACTIVE` (`409`), `STATUTORY_RETENTION_ACTIVE` (`409` when `statutory_retention_until >= todayIST`), or `ELIGIBLE_FOR_REVIEW`. Cannot release `legal_hold` or shorten `statutory_retention_until` atomically while marking `COMPLETED` (`safetySosApi.ts:2531-2561`). | Validate that statutory tax/labour retention overrides (`Income-tax Act`, `CGST`, `EPF/ESIC`, `PoSH` inquiries) correctly justify `BLOCKED_RETENTION` / `BLOCKED_LEGAL_HOLD` under DPDP §8(7)(a). | `PENDING_EXTERNAL_SIGN_OFF` |
| **4. Terminal Maker != Checker + MFA** | `POST /api/v1/safety/dpdp/requests/:id/decide` (`waveFApi.ts:666`; `safetySosApi.ts:30-32,2455`) | Requires `ADMIN` (`CHECKER !== REQUESTER`), 5-min single-use `X-MFA-Step-Up` grant, and `expectedRowVersion` CAS (`409 VERSION_CONFLICT`). **Note:** actual cryptographic/tombstone anonymization worker execution over downstream tables must also be verified outside metadata state change. | Sign off on downstream tombstone/pseudonymization execution SOP once a request transitions `ELIGIBLE_FOR_REVIEW -> COMPLETED` (beyond updating status row). | `PENDING_EXTERNAL_SIGN_OFF` |

### 2.2 Statutory Retention Schedule Template (Requires DPDP Counsel Ratification)

*Note: `statutory_retention_until` exists as a nullable `DATE` column (`010_v14_56_wave_f.sql:22`), but **exact statutory year durations are policy-driven and NOT hardcoded into an automated purge cron on `5e29188`**. Legal must populate and sign this schedule:*

| Data Category | Tables / Artifacts (`5e29188`) | Governing Indian Statute | Proposed Retention Window | Post-Expiry Action | Legal Sign-Off |
|---|---|---|---|---|---|
| **GST Invoices, CN/DN, Tax Ledgers & UTR Proof** | `gst_invoices`, `gst_adjustment_notes`, `journal_entries`, `journal_lines`, `payout_outbox` | CGST Act §36 (72 mo from due date of annual return) + Income-tax Act (§149/books 8–10 yrs) | **8 Financial Years** *(Counsel to confirm exact cutoff)* | Retain financial ledger & masked ref; scrub non-essential personal descriptors | `PENDING_EXTERNAL_SIGN_OFF` |
| **Contract Labour / Muster / Attendance / EPFO-ESIC** | `attendance_events`, `compliance_docs`, `gm25_*` tables (`033i`/`033j`) | CLRA / State Shops & Establishments / EPF & ESI Acts | **5–8 Years** *(Counsel to confirm state-specific register rule)* | Masked statutory register archival only | `PENDING_EXTERNAL_SIGN_OFF` |
| **PoSH / Safety / SOS / Incident Audit Logs** | `incident_reports`, `sos_events`, `posh_acknowledgements`, `safety_case_events` (`031_v4_08h1`) | PoSH Act 2013 & pending litigation holds | **Active Hold + 5 Years post-closure** *(Counsel to confirm)* | `legal_hold = true` blocks erasure (`409 LEGAL_HOLD_ACTIVE`) | `PENDING_EXTERNAL_SIGN_OFF` |
| **Auth Sessions, MFA Grants & QR Gate Grants** | Cookie sessions (`023`), MFA grants (`024`), `qr_grants` (`004`) | Security audit / DPDP §8(7) purpose limitation | **90 Days post-expiry/revocation** *(Purge job TBD)* | Hard delete digest/grant rows; retain anonymized security aggregates | `PENDING_EXTERNAL_SIGN_OFF` |
| **Onboarding KYC Refs & Worker Phone Hashes** | `workers` (`phone_hash`), `onboarding_profiles` (`tax_ref_masked`), `specialist_licences` | DPDP Act §8(7) (cease retention once purpose + retention expires) | **On Erasure Completion** (when no legal hold / statutory retention active) | Revoke sessions, irreversibly pseudonymize `display_name`/`email`/hashes; preserve aggregate `k>=5` stats | `PENDING_EXTERNAL_SIGN_OFF` |

### 2.3 Zero-PII Session Projection Verification (`display_name` Stripped Server & Client)

> **BRUTAL HONESTY FLAG ON `origin/main` (`5e29188`):**  
> The user prompt specifies verifying "`display_name` stripped server-side & client-side". Inspection of stale `origin/main` (`5e29188`) proves **`display_name` / `displayName` is NOT stripped here**:
> - Server `PublicProductUser` (`server/productApi.ts:121`) and auth payloads (`server/productApi.ts:3092,3172,3713`) still emit `displayName`.
> - Cookie session lookup (`server/cookieSession.ts:58`) and shell auth (`server/waveRApi.ts:878`) still select/return `display_name` / `displayName`.
> - Client Zod validator `sessionUserSchema` (`src/domain/productApiClient.ts:754-765`) still requires `displayName: nonEmptyStringSchema` (on login/me projections).  
> Therefore, **`display_name` stripping is `UNVERIFIED / NOT PRESENT on 5e29188`** and **MUST** be executed against `audit/v4-isolated-slices` using the exact assertions below:

| Check ID | Target Layer | Exact Assertion on `audit/v4-isolated-slices` | Status on `5e29188` |
|---|---|---|---|
| **PRIV-SESS-01** | Server Auth Responses (`/api/v1/auth/login`, `/api/v1/auth/me`, cookie restore) | Response JSON `user` contains strictly `{ sub, tenantId, role, propertyId }` — `Object.hasOwn(user, 'displayName') === false` and `Object.hasOwn(user, 'display_name') === false` and zero `email`/`phone`. | **`UNVERIFIED` (gap present on `5e29188`)** |
| **PRIV-SESS-02** | Client Zod Schema & DOM Storage (`src/domain/productApiClient.ts`, IndexedDB/storage) | `sessionUserSchema` omits/forbids `displayName`, and Chrome Application inspection (`localStorage`, `sessionStorage`, `atithiops-offline-queue`) shows `0` human names, emails, phones, or tokens (`e2e/mobile.spec.ts:191-197`). | **`UNVERIFIED` (gap present on `5e29188`)** |
| **PRIV-LOG-01** | Pino Logger & PII Scrubber (`server/logger.ts:33-67`, `server/v4PiiLogScrubber.ts:1-410`) | 8+ sensitive categories scrubbed (`AADHAAR`, `PAN`, `PHONE`, `EMAIL`, `UPI`, `TOKEN`, `API_KEY`, `GPS`, `SECRET`), plus multi-script Aadhaar digits (Devanagari/Telugu/Bengali/fullwidth/zero-width tested in `server/cookieSession.test.ts:2137-2441`). | **Verified on `5e29188` (for scrubber module; live prod log audit `PENDING_EXTERNAL_SIGN_OFF`)** |

### 2.4 Aadhaar Masking / Hashing & Zero-Raw-Storage Attestation

| Control | Evidence on `origin/main` (`5e29188`) | Attestation Scope & Caveat | Status |
|---|---|---|---|
| **Zero Raw Aadhaar/PAN/Bank Columns in PG16** | `db/migrations/004_v14_29_product_v1.sql:88` stores SHA-256 `phone_hash` (`^[0-9a-f]{64}$`). `db/migrations/014_v14_66_wave_o_onboarding.sql:8,22,67` and `010_v14_56_wave_f.sql:6` permit ONLY masked tokens (`^[A-Z0-9-]{4,20}$` / `^[A-Z]{2,4}-[0-9A-F]{4,8}$`). | Attest zero raw 12-digit UIDAI numbers exist in any schema migration (`001..033j`). | `PENDING_EXTERNAL_SIGN_OFF` |
| **Input Rejection & Masked Format Preservation** | `server/opsEngineApi.ts:60,126`, `server/waveOApi.ts:590`, `server/waveCApi.ts:1011`, and `server/v4PiiLogScrubber.ts:48-49,188,240` reject raw Aadhaar submissions and preserve `XXXX-XXXX-1234` masked forms. | Note honestly: **no external UIDAI/DigiLocker Aadhaar eKYC or cryptographic VID hashing integration is wired on `5e29188`** (`EXT` integration blocked). Legal to attest current zero-storage/masked-only posture and pre-approve any future UIDAI vault license separately. | `PENDING_EXTERNAL_SIGN_OFF` |
| **M3 `k >= 5` Cohort Anonymity** | `server/waveSApi.ts:90-106` (`applyKAnonymityBucket`) & `server/safetySosApi.ts:110-118` return coarse bands (`<5`, `5-9`, `10-14`, `15+`, `UNKNOWN`) — zero exact worker IDs or exact counts below 5. | Legal to ratify M3 differential-inference safeguard against worker re-identification. | `PENDING_EXTERNAL_SIGN_OFF` |

---

## 3. Gate 3 — External CERT-In / VAPT Penetration Test Scope & Checklist

**Gate ID:** `EXTERNAL_PEN_TEST_SIGN_OFF` **`[UNVERIFIED on 5e29188]`**  
**Vendor Status:** **`PENDING_EXTERNAL_SIGN_OFF`** *(Engagement scope ready; external CERT-In / CREST VAPT vendor not yet provisioned — see companion `docs/RBAC_TENANT_IDOR_TEST_PACK.md` for negative `node:test` harnesses).*

### 3.1 In-Scope API Router Surface (`9/9 MOUNTED_V1` `[UNVERIFIED on 5e29188]` vs `26` Handlers Verified in `server/index.ts`)

> **Branch Caveat:** `9/9 MOUNTED_V1` refers to consolidated router slices on **`audit/v4-isolated-slices`** (`UNVERIFIED` on stale `origin/main` `5e29188`). Below maps all **9 functional VAPT slice domains** alongside the exact **26 HTTP router handlers** mounted in `server/index.ts:567-828` on `5e29188` so pentesters test the entire live `/api/*` attack surface without blind spots:

| VAPT Slice Domain (`9/9 MOUNTED_V1` `[UNVERIFIED]`) | Grounded HTTP Prefix & Handler(s) on `origin/main` (`5e29188`) | Primary Auth & Security Controls Under Attack |
|---|---|---|
| **1. Core Auth, Sessions, Bookings, QR Clock & Admin Users** | `/api/v1/*` (`server/productApi.ts:2885`, mounted `server/index.ts:826`) + `/api/wave-r/*` (`server/waveRApi.ts`, `index.ts:730`) | `scrypt` + `timingSafeEqual`, `__Host-ao_session` SHA-256 digest + 15m/30m idle + 8h hard expiry, CSRF + strict `Origin`, `4` strict roles (zero `SYSTEM`), `X-MFA-Step-Up`, bound `v3` QR `409 QR_TOKEN_REPLAYED` |
| **2. Pilot Ops, Muster Close & Multi-Property Shifts** | `/api/v1/pilot-ops/*` (`server/waveBApi.ts`, `server/pilotOpsApi.ts`, `index.ts:567-583`) + `/api/v1/core-ops/*` (`server/wavePApi.ts`, `index.ts:710`) | Cross-property header conflict (`v4MultiPropertyContextGuard.ts`), `FINANCE_APPROVED` ADMIN lock, `Maker != Checker` |
| **3. Scheduling & Attendance Coverage** | `/api/v1/schedule/*`, `/api/v1/bookings/*/schedule-changes` (`server/schedulingApi.ts`, `index.ts:772`) + `/api/v1/venues/coverage`, `attendance-summary` (`server/attendanceCoverageApi.ts`, `index.ts:783`) | Forced-RLS `withTenantTx`, CAS `row_version`, M3 `k >= 5` suppression |
| **4. Standby Replacements, Quotes & Agency Marketplace** | `/api/v1/swap-requests/*`, `/api/v1/quotes` (`server/standbyReplacementApi.ts`, `index.ts:796`) + `/api/v1/marketplace/*` (`server/waveCApi.ts`, `index.ts:587`) | Agency ownership (`403`/`404`), signed pagination cursor replay (`v4PaginationCursorCodec.ts`), `Maker != Checker` compliance doc review (`025_v4_08s4`) |
| **5. Unified Approvals Inbox (`Maker != Checker`)** | `/api/v1/approvals/*` (`server/unifiedApprovalsApi.ts`, `index.ts:806`, `txRole: 'app_runtime'`) | Strict `WORKER` exclusion (`403`), DB `CHECK` maker-checker locks, `X-MFA-Step-Up` on `TENANT_FEATURE_FLAG` / `AGENCY_COMPLIANCE_DOC` / `DISPUTE_RESOLUTION` |
| **6. Safety, SOS, Appeals & DPDP Governance** | `/api/v1/safety/*` (`server/safetySosApi.ts`, `index.ts:817`, `txRole: 'app_runtime'`) + `/api/v1/governance/*` (`server/waveFApi.ts`, `index.ts:617`) | Immediate SOS ack (no MFA delay), terminal `ADMIN` `X-MFA-Step-Up` + `Maker != Checker`, DPDP legal hold/retention locks, append-only `safety_case_events` |
| **7. Commercial Invoicing, GST, Escrow & Finance Reports** | `/api/v1/commercial/*` (`server/waveEApi.ts`, `index.ts:607`) + `/api/v1/finance-reports/*`, `/api/v1/portals/*` (`waveJApi.ts`, `waveKApi.ts`, `index.ts:650-665`) + `/api/v1/disputes/*` (`waveIApi.ts`, `index.ts:640`) | Rule 46 serial locking, `CN <= invoice` cap, zero worker invoice/wallet (`WORKER_INVOICE_FORBIDDEN`, `workerFeePaise = 0`) |
| **8. Trust, Ops Views, Onboarding & Day-One Alerts** | `/api/v1/trust/*` (`waveDApi.ts`), `/api/v1/ops-engine/*` (`opsEngineApi.ts`), `/api/v1/ops-views/*` (`waveLApi.ts`), `/api/v1/readiness-views/*` (`waveMApi.ts`), `/api/v1/final-views/*` (`waveNApi.ts`), `/api/v1/onboarding/*` (`waveOApi.ts`), `/api/v1/day-one/*` (`waveQApi.ts`), `/api/wave-s/*` (`waveSApi.ts`), `/api/wave-u/*` (`waveUApi.ts`), `/api/wave-x/*` (`waveXApi.ts`) (`index.ts:597-765`) | Bounded CSV roster imports (`<= 500`, allowlist regex), prototype pollution rejection (`v4RequestSafetyGuard.ts`), rate limiting (`v4SlidingWindowRateLimiter.ts`), read-only admin flag/config masking |
| **9. Webhooks & Health Readiness** | `/api/integrations/whatsapp/webhook` (`index.ts:831`) + Razorpay webhook HMAC (`server/razorpayPayments.ts:245-286`) + `/api/health` | Constant-time `X-Hub-Signature-256` / `X-Razorpay-Signature` verification, fail-closed replay dedupe, zero secret/env/DB topology leaks on `/api/health` |

### 3.2 Mandatory External VAPT Test Cases & Pass Criteria

| VAPT ID | Attack Category | Concrete Adversarial Test Case | Expected Fail-Closed Result & Code Basis | Status |
|---|---|---|---|---|
| **VAPT-01** | **Cookie Mutation CSRF & Strict Origin** | Replay state-changing `POST`/`PATCH`/`DELETE` using valid `__Host-ao_session` cookie with: (a) omitted `X-CSRF-Token`, (b) tampered `X-CSRF-Token`, (c) `Origin: https://evil.example`, (d) `Origin: null`, or (e) missing `Origin` + `Referer`. | **`403 ORIGIN_FORBIDDEN`** or **`403 CSRF_INVALID`** rejected **before** `touchCookieSession` extends idle timeout (`server/productApi.ts:2814-2838`, `server/cookieSession.ts:9,97`). Cookie lacks `Domain` attribute (`__Host-` invariant). | `PENDING_EXTERNAL_SIGN_OFF` |
| **VAPT-02** | **Session Revocation, Timeout & Cookie Tossing** | (a) Replay logged-out Bearer or `__Host-ao_session`; (b) exceed `15m` idle (`ADMIN`) / `30m` (`BUYER`/`AGENCY`/`WORKER`) / `8h` absolute hard cap; (c) send duplicate `__Host-ao_session` cookies; (d) tamper `aud`/`typ` or inject `role: 'SYSTEM'`. | **`401 TOKEN_REVOKED` / `SESSION_IDLE_TIMEOUT` / `SESSION_EXPIRED` / `UNAUTHORIZED` / `403`**. Zero `SYSTEM` role acceptance (`productApi.ts:85-90,2751-2812`). | `PENDING_EXTERNAL_SIGN_OFF` |
| **VAPT-03** | **Admin MFA Step-Up (`X-MFA-Step-Up`) Bypass & Replay** | Hit `POST /api/v1/approvals/:id/decide`, `POST /api/v1/safety/incidents/:id/decide`, `POST /api/v1/safety/dpdp/requests/:id/decide`, or admin role/status update with: (a) missing `X-MFA-Step-Up`, (b) expired grant (`> 300s`), (c) grant minted for `SAFETY_TERMINAL_DECIDE` replayed on `UNIFIED_APPROVAL_DECIDE`, (d) concurrent duplicate replay of same single-use grant. | **`403 MFA_STEP_UP_REQUIRED` / `STEP_UP_EXPIRED` / `STEP_UP_INVALID` / `STEP_UP_ALREADY_CONSUMED`** via atomic `WHERE ... AND consumed_at IS NULL` (`server/adminMfa.ts:21,1535-1635`, `unifiedApprovalsApi.ts:579-626`, `safetySosApi.ts:632-664`). Concurrent requests yield max `1` `200` and all others `403`/`409`. | `PENDING_EXTERNAL_SIGN_OFF` |
| **VAPT-04** | **Cross-Org `Maker != Checker` Self-Approval** | Same `userId` attempts to: (a) approve own shift report (`productApi.ts:2220-2222`), (b) resolve own dispute (`waveIApi.ts:617,842`), (c) approve own `unifiedApprovals` item (`030_v4_08f1`), (d) approve own compliance doc review (`025_v4_08s4`, `waveCApi.ts:1127`), (e) decide own safety/appeal/DPDP proposal (`031_v4_08h1:184-187`), (f) sign off own `>15m` basement outage (`gm25SyncEngine.ts:609`). | **`403 SELF_APPROVAL_FORBIDDEN`** (API) AND DB `CHECK` / trigger (`SQLSTATE 23514`) refusal even if API check were bypassed. | `PENDING_EXTERNAL_SIGN_OFF` |
| **VAPT-05** | **Multi-Tenant RLS & Cross-Property / Agency IDOR** | Authenticated Tenant B caller probes Tenant A UUIDs across all mounted routers (`/api/v1/bookings/:id`, `/approvals`, `/safety`, `/commercial`, `/governance`, `/ops-views`) + replays Tenant A signed cursor under Tenant B + sends conflicting `x-property-id` vs query `propertyId`. Verify DB pool runs as `app_runtime` (`!rolsuper && !rolbypassrls`). | **`404 NOT_FOUND` / `403 PROPERTY_HEADER_CONFLICT` / `400 INVALID_CURSOR`** with **zero** cross-tenant existence leak. PG16 `ENABLE + FORCE ROW LEVEL SECURITY` (`server/db.ts:84-103`, `v4RlsPolicyVerifier.ts`) returns `0` rows when `app.tenant_id` differs; superuser pool triggers `503 DB_ROLE_UNSAFE`. | `PENDING_EXTERNAL_SIGN_OFF` |
| **VAPT-06** | **Webhook Spoofing, QR Replay, Prototype Pollution & Prototype Bypass** | (a) Forged Razorpay/Meta webhook HMAC signature or replayed `event.id`; (b) `POST /api/v1/assignments/:id/clock` replay of used `v3` QR `jti`; (c) JSON body with `__proto__`, `constructor`, `prototype`, >1MB payload, or SQLi payloads in search/sort/cursor params. | Webhook HMAC fail closed (`401`/`403`), QR replay **`409 QR_TOKEN_REPLAYED`** (`server/index.ts:1608,1628`), prototype keys rejected (`v4RequestSafetyGuard.ts`), zero raw SQL interpolation. | `PENDING_EXTERNAL_SIGN_OFF` |

### 3.3 Remediation SLA Policy (Blocking Gate for `EXTERNAL_PEN_TEST_SIGN_OFF`)

| CVSS v3.1 Severity | Remediation SLA | Retest & Release Impact |
|---|---|---|
| **Critical (`9.0 – 10.0`)** | **24 Hours** | Immediate pilot **HARD BLOCK (`NO-GO`)**; mandatory clean external retest before launch. |
| **High (`7.0 – 8.9`)** | **72 Hours** | **HARD BLOCK (`NO-GO`)**; zero unresolved High findings allowed for live customer data. |
| **Medium (`4.0 – 6.9`)** | **14 Calendar Days** | Blocks launch if touching auth, RLS, `Maker != Checker`, GST/paise math, or DPDP PII; otherwise documented compensating control required. |
| **Low / Informational (`0.1 – 3.9`)** | **30 Calendar Days** | Tracked in backlog; non-blocking if attested by Security Lead. |

---

## 4. Formal External Sign-Off Signature Blocks (`PENDING_EXTERNAL_SIGN_OFF`)

> **ZERO FABRICATION NOTICE:** None of the gates below are approved. Every row remains **`PENDING_EXTERNAL_SIGN_OFF`** until an authorized external professional completes independent inspection against the target release SHA (`audit/v4-isolated-slices`) and attaches verifiable report IDs / UDIN / certificates.

### Gate 1 — Chartered Accountant Sign-Off (`CA_SAC_TDS_SIGN_OFF` & `CA_ESCROW_RECONCILIATION_SIGN_OFF` `[UNVERIFIED on 5e29188]`)
- **Status:** **`PENDING_EXTERNAL_SIGN_OFF`**
- **Scope Covered:** SAC classification (`998513`/`998519`), 18% CGST+SGST vs IGST half-up rounding standardization, Rule 46 series (`<= 16` chars), §393 (0.1%) vs §194C TDS + ₹5L PAN exemption ledger, Sec 52 TCS (0.5%) & GSTR-8 trigger above ₹40L, CN/DN split & Sec 34(2) Nov-30 cutoff, `BigInt` paise conservation, `₹0` worker fee + Direct Bank DBT + zero-wallet RBI PPI comfort.
- **CA Firm / Independent Reviewer Name:** `_PENDING_EXTERNAL_SIGN_OFF_`
- **ICAI Membership No. / FRN:** `_PENDING_EXTERNAL_SIGN_OFF_`
- **UDIN:** `_PENDING_EXTERNAL_SIGN_OFF_`
- **Target Git Commit SHA Tested:** `_PENDING_EXTERNAL_SIGN_OFF_`
- **Report Ref / Artifact Hash (SHA-256):** `_PENDING_EXTERNAL_SIGN_OFF_`
- **Decision (`APPROVED` / `CONDITIONAL` / `REJECTED`):** **`PENDING_EXTERNAL_SIGN_OFF`**
- **Signature & UTC Date:** `_PENDING_EXTERNAL_SIGN_OFF_`

### Gate 2 — DPDP Legal & Privacy Sign-Off (`DPDP_LEGAL_SIGN_OFF` & `LEGAL_DPDP_PRIVACY_SIGN_OFF` `[UNVERIFIED on 5e29188]`)
- **Status:** **`PENDING_EXTERNAL_SIGN_OFF`**
- **Scope Covered:** DPDP Act 2023 notice/consent records (`dpdp_consents`), export-bundle & erasure lifecycle (`dpdp_requests` + `dpdp_request_outcomes` + legal-hold/statutory-retention guards), ratified retention schedule (Section 2.2), verified `display_name` removal from server & client session projections on `audit/v4-isolated-slices`, PII log scrubber (`v4PiiLogScrubber.ts`), zero raw Aadhaar/PAN/bank storage, M3 `k >= 5` anonymity bands.
- **External Privacy Counsel / DPO Name & Bar Reg / Firm:** `_PENDING_EXTERNAL_SIGN_OFF_`
- **Target Git Commit SHA Tested:** `_PENDING_EXTERNAL_SIGN_OFF_`
- **DPDP Legal Opinion / DPIA Ref (SHA-256):** `_PENDING_EXTERNAL_SIGN_OFF_`
- **Decision (`APPROVED` / `CONDITIONAL` / `REJECTED`):** **`PENDING_EXTERNAL_SIGN_OFF`**
- **Signature & UTC Date:** `_PENDING_EXTERNAL_SIGN_OFF_`

### Gate 3 — External VAPT Sign-Off (`EXTERNAL_PEN_TEST_SIGN_OFF` `[UNVERIFIED on 5e29188]`)
- **Status:** **`PENDING_EXTERNAL_SIGN_OFF`**
- **Scope Covered:** Grey-box & black-box OWASP ASVS L2 / API Security Top 10 penetration test across all `9/9 MOUNTED_V1` **`[UNVERIFIED on 5e29188]`** slices (`26` mounted HTTP routers on `5e29188`), CSRF / `Origin` / `__Host-ao_session`, `X-MFA-Step-Up` scope & single-use replay, cross-org `Maker != Checker`, PG16 `FORCE RLS` tenant isolation (`app_runtime`), `v3` QR `409` replay, webhooks, and `/api/health` hardening.
- **CERT-In Empanelled / CREST Vendor & Lead Pentester:** `_PENDING_EXTERNAL_SIGN_OFF_`
- **Target Git Commit SHA & Staging URL Tested:** `_PENDING_EXTERNAL_SIGN_OFF_`
- **Clean Retest Certificate / Report ID (SHA-256):** `_PENDING_EXTERNAL_SIGN_OFF_`
- **Open Critical / High Findings Count:** **`PENDING_EXTERNAL_SIGN_OFF`** *(Must equal `0 Critical / 0 High` to pass)*
- **Decision (`APPROVED` / `REJECTED`):** **`PENDING_EXTERNAL_SIGN_OFF`**
- **Signature & UTC Date:** `_PENDING_EXTERNAL_SIGN_OFF_`
