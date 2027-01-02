# AtithiOps V4 — Vizag Pilot Onboarding Kit (3 Hotels & 2 Staffing Agencies)

> **Pilot Scope:** First **3 Vizag Banquet-Hall Hotels (`BUYER`)** and **2 Staffing Agencies (`AGENCY`)** in Visakhapatnam (`VIZ`, `IN-AP`, GST State Code `37`).  
> **Core Financial Guardrails:** **`₹0` worker fee forever · Zero worker wallet UI · Direct DBT bank/UPI payouts only**  
> **Prerequisite Gate:** Live customer onboarding remains **`HOLD / NO-GO`** until Gate-A PG16 verification (`fail = 0`), staging smoke tests, and required CA/DPDP/VAPT sign-offs close.

---

## 1. Day-0 Account & Multi-Property Setup Checklist (`3` Hotels + `2` Agencies)

### A. First 3 Vizag Hotels (`BUYER` Accounts)
- [ ] **Legal Entity & GST Registration:** Capture hotel legal name, Andhra Pradesh GSTIN (`37...`, intra-state `CGST 9% + SGST 9%`), and billing contact email/phone (pre-masked in intake/audit logs).
- [ ] **Multi-Property Hierarchy & Isolation:** Register each physical hall/lawn property under parent org ID and explicitly assign `delegatedPropertyIds` per manager (`403` / zero records on cross-property access).
- [ ] **Role Separation (`Maker` vs `Checker`):** Provision **at least 2 distinct operator accounts** per hotel so attendance corrections and OT approvals never allow self-approval.
- [ ] **Venue Coarse Gate Zones:** Define coarse gate zone names (e.g., `Main Lawn Gate`, `Crystal Hall Service Entry`) for `v3` rotating gate QR check-in/out and `k >= 5` zone supply privacy (never store exact worker GPS coordinates).
- [ ] **Preferred Language & Mobile Baseline:** Verify Android Chrome (`375px`, Light Mode, `>=44px` buttons) in `EN` and `TE` (తెలుగు) or `HI` (हिन्दी).

### B. First 2 Vizag Staffing Agencies (`AGENCY` Accounts)
- [ ] **Primary Agency Entity Setup:** Provision each agency tenant (`tenant_id`), registered office address, GSTIN (`37...`), and separate `Maker` + `Checker` logins.
- [ ] **Bank Account Verification (Direct DBT Only):** Confirm agency corporate bank details and worker bank/UPI readiness for **Direct DBT payout** (`₹0` fee).
- [ ] **Crew CSV Dry-Run:** Import an initial masked roster CSV and verify zero wallet balances.

---

## 2. Agency Compliance Vault Checklist (`PF / ESIC / GSTIN / PAN Masked`, `Maker != Checker`)

| Document / Identifier | Validation & Masking Rule | Review Control (`Maker != Checker`) |
| --- | --- | --- |
| **GSTIN** | Active 15-char GSTIN (`37` for AP) | Agency submits (`Maker`) → Independent `Checker` approves |
| **PAN** | Masked display/export only (`ABCXX****F`) | Agency submits → `ADMIN` `Checker` (`X-MFA-Step-Up`) |
| **EPFO / PF TRRN** | Masked UANs only (`XXXXXX1234`) | Agency uploads TRRN → Independent `Checker` verifies |
| **ESIC Employer Code** | Masked sub-codes; `HARD_BLOCK` if expired | Agency uploads challan → Independent `Checker` approves |
| **PSARA / Labour License** | `IN-AP` license + hard `expiryDate` | Agency uploads → `ADMIN` `Checker` (`X-MFA-Step-Up`) |
| **DPDP & POSH Attestation** | `dpdp-2026.1` consent logged; `₹0` fee & `112` SOS | Signed before Day-1 shift activation |

---

## 3. B2B Credit Limit & §194C TDS Acknowledgment Summary
1. **Permanently `₹0` Worker Fee & Direct DBT Payout (No Wallet):** `workerFeePaise = 0` enforced in DB `CHECK`s and settlement services.
2. **Closed-System B2B Service Credits (`BUYER` & `AGENCY` Only):** Non-transferable, non-withdrawable, non-cash; strictly blocked from `WORKER` accounts.
3. **§194C TDS & GST (`PENDING_EXTERNAL_SIGN_OFF` by Pilot CA):** Buyer deducts statutory §194C TDS (`1%` Individual/HUF, `2%` Company/Partnership, `5%` invalid/missing PAN); platform fee GST `18%` pending `CA_SAC_TDS_SIGN_OFF`.

---

## 4. Pilot Feedback & Escalation SLA
| Priority | Trigger | First Response SLA | Escalation Path |
| --- | --- | --- | --- |
| **P0 (Critical)** | Life safety; `> ₹0` worker fee or worker wallet; cross-hotel data leak | **Immediate (`< 5 min`)** | **Call `112` first** → In-app SOS → On-Call Lead & Hotel GM |
| **P1 (High)** | Gate QR blocked across shift; offline sync `409`; CSV upload blocked | **15 minutes** | Site Coordinator → Agency Ops Lead → Engineering On-Call |
| **P2 (Normal)** | `en/te/hi/ta/kn` copy improvements, `375px` layout tweaks | **Same business day** | Daily wrap-up → Product & L10n Queue |
