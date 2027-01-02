# AtithiOps V4 — External Audit Sign-Off 1-Pager (`CA + DPDP + VAPT`)

**Release / Branch Target:** AtithiOps V4 (`HEAD`: `________`) · **Current Gate Status:** **`NO-GO`**

## 1. Master Audit Sign-Off Table

| Item | Scope | Exact Repo Evidence Path | Pass/Fail Checkbox | Signatory Name & Date | PDF Ref |
| --- | --- | --- | --- | --- | --- |
| **CA-01: GST, SAC & Rule 46** | Confirm 6-digit SAC (`998513`/`998519`), 18% CGST+SGST (`37` AP) vs IGST `BigInt` paise math, Rule 46 serials (`<=16` chars), and append-only `CN`/`DN` cap (`409 NOTE_EXEDS_INVOICE`). | `src/domain/commercial.ts`, `server/waveEApi.ts`, `db/migrations/009_v14_55_wave_e.sql` | `[ ] PASS  [ ] FAIL` | `________________` | `CA-PDF-01` |
| **CA-02: TDS §194C & Escrow** | Ratify hotel-deducted **§194C TDS** (`1%`/`2%`, `5%` non-PAN) vs §393 (`0.1%`), double-entry `BigInt` settlement (`SUM(DR)=SUM(CR)`), `payout_outbox` UTR reconciliation, & non-cash B2B credits. | `server/hospitalityDomainRules.ts`, `server/gm25/gm25AtomicSettlementService.ts`, `server/webhooks.ts`, `db/migrations/009_v14_55_wave_e.sql` | `[ ] PASS  [ ] FAIL` | `________________` | `CA-PDF-02` |
| **CA-03: `₹0` Worker Fee & Direct DBT** | Attest permanent **`₹0` worker fee** (`CHECK (worker_fee_paise = 0)`), zero worker stored-value wallet (`WALLET_PAYOUT_FORBIDDEN`), and Direct Bank/UPI DBT settlement only. | `db/migrations/001_atithi_v14.sql`, `server/gm25/gm25CanonicalSchema.ts`, `server/v4BankUpiValidationGuard.ts`, `server/waveKApi.ts` | `[ ] PASS  [ ] FAIL` | `________________` | `CA-PDF-03` |
| **DPDP-01: `dpdp_consents` & Minimization** | Verify `dpdp-2026.1` itemized notices (`en/te/hi/ta/kn`), masked Aadhaar/PAN/UAN only, coarse gate zones (`M3 k >= 5`), and `display_name` stripped from live V4 sessions. | `db/migrations/010_v14_56_wave_f.sql`, `server/safetySosApi.ts`, `server/gm25/gm25CanonicalSchema.ts` | `[ ] PASS  [ ] FAIL` | `________________` | `DPDP-PDF-01` |
| **DPDP-02: DSAR & `409 LEGAL_HOLD_ACTIVE`** | Verify `EXPORT` bundle & `ERASURE` dry-run/closure enforce **`409 LEGAL_HOLD_ACTIVE`**, `409 STATUTORY_RETENTION_ACTIVE`, `Maker != Checker`, & single-use `X-MFA-Step-Up`. | `db/migrations/031_v4_08h1_safety_sos_incidents.sql`, `server/safetySosApi.ts`, `server/waveSApi.ts` | `[ ] PASS  [ ] FAIL` | `________________` | `DPDP-PDF-02` |
| **DPDP-03: Tracker-Stop Post-Withdrawal** | Confirm `WITHDRAW` consent blocks discretionary outbox outreach (`409 CONSENT_REQUIRED`), zero third-party ad/tracker telemetry, zero `localStorage` tokens, and logout/sync queue purge. | `server/waveFApi.ts`, `server/safetySosApi.ts`, `src/domain/offlineActionQueue.ts`, `vite.config.ts` | `[ ] PASS  [ ] FAIL` | `________________` | `DPDP-PDF-03` |
| **VAPT-01: Staging Pentest (`0 Crit / 0 High`)** | External staging test across all mounted API slices: `__Host-ao_session`, CSRF/`403 ORIGIN_FORBIDDEN`, `X-MFA-Step-Up` revocation, `FORCE RLS` (`app_runtime`), `Maker != Checker`, webhook HMAC (`0 Crit / 0 High`). | `server/index.ts`, `server/cookieSession.ts`, `server/adminMfa.ts`, `server/unifiedApprovalsApi.ts`, `server/v4RlsPolicyVerifier.ts`, `docs/SECURITY_PEN_TEST_ROE_TEMPLATE.md` | `[ ] PASS  [ ] FAIL` | `________________` | `VAPT-PDF-01` |

## 2. Final Release Decision Block (`NO-GO → GO`)
- **Current Decision:** `[x] NO-GO (Hold Live Launch)`  `[ ] GO (Authorized for Vizag Pilot)`
- **Verified Staging / Release Commit SHA:** `________________________` · **Open Crit / High:** `Crit: ___ | High: ___`

| Signatory Role | Full Name & License / Reg. ID | Organization | Signature | Date (UTC) | Attached PDF Ref |
| --- | --- | --- | --- | --- | --- |
| **Chartered Accountant (`CA_SAC_TDS_SIGN_OFF`)** | `______________________` | `________________` | `________________` | `YYYY-MM-DD` | `CA-PDF-FINAL` |
| **DPDP Legal Counsel (`DPDP_LEGAL_SIGN_OFF`)** | `______________________` | `________________` | `________________` | `YYYY-MM-DD` | `DPDP-PDF-FINAL` |
| **External VAPT Lead (`EXTERNAL_PEN_TEST_SIGN_OFF`)** | `______________________` | `________________` | `________________` | `YYYY-MM-DD` | `VAPT-PDF-FINAL` |
| **Platform Release Owner (`GO / NO-GO`)** | `______________________` | `AtithiOps` | `________________` | `YYYY-MM-DD` | `REL-GATE-FINAL` |
