# AtithiOps V4 — Vizag Pilot Onboarding Playbook (`5` Hotels & `3` Agencies)

> **Target Baseline:** AtithiOps V4 (`HEAD = 75a6d31` · `BUYER 58/68 WIRED` · `AGENCY 60/69 WIRED`)  
> **Pilot Cohort:** First **5 Vizag Banquet-Hall Hotels (`BUYER`)** and first **3 Staffing Agencies (`AGENCY`)** in Visakhapatnam (`VIZ`, `IN-AP`, GST State Code `37`).  
> **Core Financial & Governance Guardrails:** **B2B buyer service credits only (`CLOSED_SYSTEM_NON_CASH`) — NEVER a worker wallet** · **`₹0` worker fee forever** · **Direct Bank DBT payouts** · **GST / §194C TDS** (`PENDING_EXTERNAL_SIGN_OFF`) · **Cross-org `Maker != Checker`**.  
> **Workspace Caveat (`5e29188` vs `75a6d31`):** Workspace validation snapshot is `origin/main` (`5e29188`), which predates `75a6d31` (`BUYER 58/68`, `AGENCY 60/69` figures originate from the remote `75a6d31` branch). Live launch remains gated on staging smoke verification and external CA/DPDP/VAPT sign-offs.

---

## 1. KYB & Statutory Documents Checklist (`5` Hotels + `3` Agencies)

All organizations must complete Day-0 KYB verification before receiving production banquet rosters. **Zero raw 12-digit Aadhaar/UANs or raw unmasked mobile/PAN strings** may be uploaded to audit notes or CSV exports.

### A. First 5 Vizag Banquet Hotels (`BUYER`)
- [ ] **Entity & AP GSTIN (`37...`):** Active GST registration certificate matching Visakhapatnam (`IN-AP`, code `37` -> intra-state `CGST 9% + SGST 9%`).
- [ ] **Masked Entity PAN & §194C Deductor Profile:** Masked PAN (`ABCXX****F`) + TAN confirmation for statutory **§194C TDS** deduction on agency banquet contracts (`1%` Individual/HUF, `2%` Company/Firm; `PENDING_EXTERNAL_SIGN_OFF` CA sign-off).
- [ ] **Property & Multi-Hall Ownership Proof:** Address/trade license for each banquet hall / lawn property mapped explicitly to `delegatedPropertyIds` (enforces `403 PROPERTY_NOT_DELEGATED` cross-property isolation).
- [ ] **Dual Operator Roster (`Maker != Checker`):** At least 2 named staff accounts per hotel — e.g., Banquet Captain (`Maker`) and Duty Manager / Hotel Finance (`Checker`).
- [ ] **B2B Credit & Zero-Wallet Terms Signed:** Written acknowledgment that AtithiOps service credits are strictly **non-cash, non-transferable, non-withdrawable B2B buyer credits** and workers never hold an app wallet (`₹0` worker fee).

### B. First 3 Vizag Staffing Agencies (`AGENCY`)
- [ ] **GSTIN & Masked PAN:** Active GSTIN (`37...` for AP, or out-of-state prefix triggering `IGST 18%`) + masked PAN (`ABCXX****F`).
- [ ] **EPFO / PF & ESIC Registrations + Latest TRRN:** Agency employer codes + latest `YYYY-MM` paid challan/TRRN reference using **masked UANs only** (`XXXXXX1234`).
- [ ] **AP Shops & Establishment / CLRA / PSARA License:** Valid state license number + hard `expiryDate` (expired licenses trigger `HARD_BLOCK`).
- [ ] **Corporate Bank & Direct DBT Attestation:** Cancelled cheque / IFSC verification confirming Direct Bank DBT settlement for deployed crew (`WALLET_PAYOUT_FORBIDDEN`).
- [ ] **Dual Agency Accounts (`Maker != Checker`) + DPDP `dpdp-2026.1`:** Separate Dispatch Coordinator (`Maker`) and Compliance Officer (`Checker`), plus worker DPDP consent & `112` SOS briefing log.

---

## 2. Venue Geofence & Rotating Gate Setup (`BUYER` & `AGENCY`)

Banquet halls in Vizag frequently operate across basement service entries and multi-lawn compounds. Configure gates without ever storing live worker GPS trails:

1. **Coarse Gate Zone Naming (Zero Raw GPS Retention):**
   - Create human-readable coarse gate zones per hall (e.g., `Beach-Road-Lawn-Gate`, `Crystal-Ballroom-Service-Entry`) for QR attendance, `k >= 5` zone supply bands, and `112` SOS location tagging.
2. **Offline Text-First Geofence Radius (`geofence.ts`):**
   - Configure venue gate coordinates + `radiusMeters` (e.g., `145m` default baseline) strictly for on-device proximity evaluation (`INSIDE`, two-sided `[distance - accuracyMeters, distance + accuracyMeters]` `UNCERTAIN` tolerance, `OUTSIDE`, `LOW_ACCURACY`, `UNKNOWN` when offline/no GPS fix — works with zero map tiles).
3. **Rotating `v3` Gate QR Rules:**
   - Gate coordinators display live rotating **8-segment `v3` gate QR tokens** (`<= 15 min` TTL, single-use `jti`).
   - Remind workers: printed/screenshotted QRs fail with **`409 QR_ALREADY_USED`**. Basement offline scans stay `PENDING` in `atithiops-offline-queue` and must be synced upstairs **within 15 minutes**.

---

## 3. CSV Crew Roster Import Format & Validation Rules (`AGENCY`)

Agencies onboard banquet crews via **Crew -> CSV Import** (`AgencyCsvImportPanel`) using Excel or WhatsApp-exported `.csv` files.

### Canonical CSV Template
```csv
name,phone,role,city
Ravi Kumar,+91 98765 43210,Banquet Captain,Visakhapatnam
Suresh Reddy,09123456789,Steward,Visakhapatnam
Lakshmi Devi,9876543211,Buffet Runner,Visakhapatnam
```

### Mandatory Parsing & Validation Guardrails
| Rule | Enforced Limit / Behavior | Failure Outcome |
| --- | --- | --- |
| **Required Columns** | `name`, `phone`, `role`, `city` (auto-maps common aliases such as `Worker Full Name`, `WhatsApp Mobile`, `Trade Role`, `City Hub`) | Missing required header aborts import before row preview |
| **Size & Row Caps** | Client preview max **`2 MB`** & **`2,000` rows** (`MAX_CSV_BYTES` / `MAX_CSV_ROWS`); server bulk commit batches bounded **`<= 500` rows** | Oversized file / >2,000 rows rejected cleanly (`csv.errSizeCap` / `csv.errRowCap`) |
| **Indian Mobile Normalization** | Accepts `+91`, leading `0`, spaces/dashes; normalizes to 10-digit Indian mobile (`[6-9]\d{9}`) | Rejects invalid length/prefix (`INVALID_PHONE`) & in-file repeats (`DUPLICATE_PHONE`) |
| **Missing Name / Role & Malformed CSV** | Requires non-empty `name` and `role`; rejects unterminated quotes (`Papa.parse`) | Row flagged (`MISSING_NAME` / `MISSING_ROLE`) or `Malformed CSV` error |
| **CSV Formula Injection Defense** | Normalized export runs with **`escapeFormulae: true`** (neutralizes leading `=`, `+`, `-`, `@`) | Prevents Excel formula execution on coordinator downloads |
| **Zero Raw Aadhaar / Wallet Columns** | Do **not** include raw Aadhaar, full PAN, or wallet columns in roster CSVs | Sensitive IDs stripped/rejected by API & audit scanners |

---

## 4. Cross-Org Approval Threshold Matrix (`Maker != Checker`)

Every sensitive operational, compliance, or financial transition enforces strict actor separation (`403 SELF_APPROVAL_FORBIDDEN` if `Maker === Checker`) and optimistic concurrency (`expectedRowVersion` -> `409 VERSION_CONFLICT`):

| Action / Workflow | Initiator (`Maker`) | Required Approver (`Checker`) | Step-Up / Extra Guard |
| --- | --- | --- | --- |
| **Booking Draft & Roster Assignment (`PUT /api/v1/bookings/:id/assignments`)** | `BUYER` / `HOTEL_MANAGER` (within `delegatedPropertyIds`) | Confirmed by `AGENCY` acceptance + `expectedRowVersion` CAS | Rejects non-existent `POST /assign`; checks property delegation (`403`) |
| **Attendance / OT / Muster Edit** | Floor Supervisor / `BUYER` Captain or `AGENCY` Coordinator | Separate `BUYER` Duty Manager (`Checker`) — never same `userId` | `row_version` CAS; locked once `FINANCE_APPROVED` |
| **Agency Compliance Doc Review (PF/ESIC/PAN/License)** | `AGENCY` (`Maker`) uploads masked doc & expiry | Independent `ADMIN` `Checker` | **`X-MFA-Step-Up`** (5-min single-use) + DB `CHECK` `Maker != Checker` |
| **Punctuality / No-Show / Rating Appeal** | `AGENCY` (`Maker`) files evidence (`<= 500` chars, PII-free) | Independent `ADMIN` / designated cross-org `Checker` | Agency self-decision returns **`403`** |
| **Dispute, B2B Credit Note (`CN`) & DPDP Erasure Closure** | `BUYER`/`AGENCY`/`WORKER` (`Maker`) | Separate `ADMIN` `Checker` | **`X-MFA-Step-Up`**, `CN <= invoice` (`409`), `409 LEGAL_HOLD_ACTIVE` check |
| **Emergency `112` SOS Acknowledgment** | Any `WORKER` / on-site user | Immediate Responder / Coordinator | **Zero MFA delay** on SOS ack (`Maker != Checker` + MFA applies only on terminal closure) |

---

## 5. Dry-Run Banquet Booking Checklist (Mandatory Pre-Launch Rehearsal)

Run **one complete end-to-end staging dry run** per paired Hotel (`BUYER`) + Agency (`AGENCY`) before Day-1 shift kickoff:

- [ ] **1. Multi-Property Scope Check:** `BUYER` Manager A logs in -> verifies access to assigned Vizag hall (`200`) and confirms `403`/zero leak against another hotel's property ID.
- [ ] **2. Crew CSV Import & Readiness:** `AGENCY` imports a 5-worker synthetic CSV (`name, phone, role, city`), fixes 1 intentional bad-phone test row, and confirms `₹0` worker fee + Direct DBT bank readiness.
- [ ] **3. Booking & Roster Commit:** `BUYER` creates a dry-run banquet booking -> commits roster via **`PUT /api/v1/bookings/:id/assignments`** using `"Booking Row Version"` CAS guard.
- [ ] **4. Gate QR Clock & Replay Proof:** `WORKER` scans live `v3` QR on `375px` Android Chrome -> **`POST /api/v1/assignments/:id/clock`** returns `200` (`CHECK_IN`), duplicate scan returns **`409 QR_ALREADY_USED`**, and basement offline scan syncs within 15 minutes (`CHECK_OUT`).
- [ ] **5. `Maker != Checker` OT & Appeal Exercise:** Submit 1 synthetic OT correction and 1 appeal -> confirm same-user approval is blocked (`403`), then approve cleanly with distinct `Checker` account.
- [ ] **6. Rule 46 GST, B2B Credit & §194C Reconciliation:** Inspect generated B2B invoice (`CGST 9% + SGST 9%`, `BigInt` paise exact), verify B2B credit note never exceeds invoice total, verify **zero worker wallet UI**, and confirm `₹0` worker fee.
- [ ] **7. `112` Safety Drill:** Trigger a staging SOS test using coarse hall zone only (never real GPS/phone) -> verify immediate responder ack and `"Safety & SOS"` incident workflow.

---

## 6. Day-1 Escalation Contacts Template (Vizag Pilot Cohort)

> Populate every `TBD_FROM_PILOT_OPS` field before Day-1 morning briefing and distribute to all **5 Hotels**, **3 Agencies**, and site coordinators. **In any physical/medical emergency, dial `112` first.**

| Escalation Tier | Role / Organization | Primary Contact Name | Mobile / Hotline (`IST`) | Escalation Scope & SLA |
| --- | --- | --- | --- | --- |
| **Emergency** | Police / Fire / Ambulance | Public Emergency | **`112`** | Immediate life-safety, injury, harassment (`0 sec` wait) |
| **Tier 1 (Site)** | AtithiOps Vizag Pilot Coordinator | `TBD_FROM_PILOT_OPS` | `TBD_FROM_PILOT_OPS` | Gate QR dead-zones, offline sync `409`, shift muster (`< 10 min`) |
| **Tier 1 (Hotel x5)** | Pilot Hotels `H1–H5` Duty GMs (`BUYER`) | `TBD_FROM_PILOT_OPS` | `TBD_FROM_PILOT_OPS` | Property access, OT `Checker` approvals, venue entry |
| **Tier 1 (Agency x3)** | Pilot Agencies `A1–A3` Ops Leads (`AGENCY`) | `TBD_FROM_PILOT_OPS` | `TBD_FROM_PILOT_OPS` | Crew CSV fixes, standby replacements, worker DBT bank checks |
| **Tier 2 (Tech/Sec)** | Platform Engineering & Security On-Call | `TBD_FROM_PILOT_OPS` | `TBD_FROM_PILOT_OPS` | Auth/`403`/`500` outages, RLS/PII `P0` alerts (`< 15 min`) |
| **Tier 3 (Statutory)** | Pilot CA (§194C/GST) & DPDP Legal Counsel | `TBD_LEGAL_SIGN_OFF` | `TBD_LEGAL_SIGN_OFF` | Tax/invoice disputes, DPDP `EXPORT`/`ERASURE` holds (`< 24h`) |
