# AtithiOps — Chartered Accountant (CA) Sign-Off Questionnaire: GST, Sec 52 TCS, §393 TDS, Ledger Adjustments & Payment Rail Exemptions

> **IMPORTANT BRANCH CAVEAT: You inspect `origin/main` (`5e29188`), NOT `audit/v4-isolated-slices` (`1f3e5a9`).**

**Purpose:** Actionable statutory sign-off pack for external Chartered Accountant (CA) review before transitioning tax invoicing (`caApproved: true`), GST ERP exports, e-Commerce Operator (ECO) withholding/collection, or live payment-split rails out of sandbox/draft mode (`DRAFT — PENDING CA TAX SIGN-OFF` in `server/invoicePdf.ts:17`). Every approval gate defaults to **`BLOCKED_EXTERNAL`** until signed below.

---

## 1. GST 18% Invoicing, SAC Classification, Tax Split & Rule 46 Numbering

| ID | Topic & Decision Required from CA | Current Repo Implementation (`origin/main` `5e29188`) | CA Question / Action |
|---|---|---|---|
| **GST-01** | **6-Digit SAC Confirmation** | Schema & validators enforce `^[0-9]{6}$` (`server/waveEApi.ts:43,211`; `db/migrations/009_v14_55_wave_e.sql:32`). `src/domain/commercial.ts:216,375` lists candidate SACs **`998513`** (agency), **`998514`**, **`998519`**, **`998596`**, **`998315`** and rejects predetermined **`998434`** SaaS SAC. `server/invoicePdf.ts:355,376` defaults unapproved drafts to `'PENDING_CA'` and blocks `caApproved: true` without 6-digit SAC. | Confirm exact SAC per invoice stream: (a) platform SaaS/facilitation fee to hotels/agencies, (b) hotel-to-agency or agency-to-hotel manpower placement vs contract staffing, and (c) Tier-2 shortfall/recovery fee invoices. |
| **GST-02** | **Intra-State (`CGST+SGST`) vs Inter-State (`IGST`) Place-of-Supply & Odd-Paisa Split Harmonization** | Two distinct rounding strategies currently exist in repo:<br>1. `server/invoicePdf.ts:392,402-405` & `src/domain/commercial.ts:230-232`: Computes total 18% tax half-up `(subtotal * 1800 + 5000) / 10000`, then sets `cgst = floor(tax / 2)` and `sgst = tax - cgst` (remainder to SGST).<br>2. `server/hospitalityDomainRules.ts:802-809`: Computes 9% `CGST` (`divRoundHalfUpBigInt(taxable * 900n, 10000n)`) and 9% `SGST` independently.<br>3. `server/gm25/gm25AtomicSettlementService.ts:548-566`: Enforces `INTRA_STATE => igst === 0n` and `INTER_STATE => cgst === 0n && sgst === 0n`.<br>4. **Schema gap:** `atithi_product_v1.gst_invoices` (`db/migrations/009_v14_55_wave_e.sql:29-31`) stores combined `gst_paise` without separate `cgst_paise`, `sgst_paise`, `igst_paise`, `place_of_supply`, or `is_inter_state` columns, and `server/waveEApi.ts:156,178` uses `Math.round`. | Confirm: (1) Place-of-Supply rule under Sec 12(2) IGST Act (supplier GSTIN state code vs recipient GSTIN / hotel property state code vs `UNREGISTERED` B2C hotel/event); (2) Whether odd-paisa split MUST follow **Method A** (`invoicePdf.ts`: 18% first, remainder to SGST) or **Method B** (`hospitalityDomainRules.ts`: 9% + 9% half-up each, which yields `22` paise vs `21` paise on `₹1.17` taxable); (3) Required additive columns on `gst_invoices` for GSTR-1 B2B JSON export. |
| **GST-03** | **Rule 46 Sequential Document Numbering (`<= 16` chars)** | `formatRule46Serial(fyCode, docKind, seq)` (`server/waveEApi.ts:40,97-113`) generates `AO{YY}{YY}{INV\|CN\|DN}{seq6}` (e.g., `AO2627INV000001`, 15 chars up to `999,999`, capped at `9_999_999` = 16 chars) backed by `atithi_product_v1.gst_serial_counters` (`db/migrations/009_v14_55_wave_e.sql:13-19,28,36`) and `CHECK (char_length(invoice_number) BETWEEN 1 AND 16)`. Indian FY (`04-01` to `03-31`) enforced in Asia/Kolkata IST (`server/waveEApi.ts:85-94,137-140`). | Confirm: (1) Is a single tenant-scoped series (`INV`/`CN`/`DN`) compliant when AtithiOps is the sole supplier of record, OR must state-wise GSTIN prefixes (e.g., `KA`/`TS`/`MH` branch registrations) be embedded within the 16-char Rule 46 ceiling? (2) Confirm gap-prevention policy if a `POST /api/v1/commercial/invoices` transaction rolls back after incrementing `gst_serial_counters`. |
| **GST-04** | **180-Day Unpaid AP ITC Reversal Alerting & Draft Watermark Gate** | `src/domain/fraudGuard.ts:89-90,612-620` warns at `>= 150d` (`C01_GST_ITC_150D_WARNING`) and flags `HOLD_REVIEW` at `>= 180d` (`C01_GST_ITC_180D_REVERSAL_RISK`). `server/invoicePdf.ts:17,442-470` stamps `DRAFT — PENDING CA TAX SIGN-OFF` unless `caApproved: true` with 15-char `supplierGstin`, `supplierAddress`, and 6-digit SAC. `server/waveJApi.ts:34-35,453` attaches `STATUTORY_TAX_DISCLAIMER`. | Confirm second-proviso Sec 16(2) CGST Act tracking requirements (including interest accrual & re-availment audit trail) and sign off on production conditions required to flip `caApproved: true`. |

---

## 2. CGST Section 52 TCS (0.5%) & GSTR-8 Reporting Rules

| ID | Topic & Decision Required from CA | Current Repo Implementation (`origin/main` `5e29188`) | CA Question / Action |
|---|---|---|---|
| **TCS-01** | **Sec 52 ECO Trigger: SaaS Principal vs Marketplace Collection** | `src/domain/commercial.ts:219,234-236` computes `ecoTcs05Paise = Math.round((safeTaxable * 5) / 1000)` (`0.5%`, CGST 0.25% + SGST 0.25% or IGST 0.5%) **only when `isEcoMarketplaceMode: true`**. `src/domain/ledger.ts:86-92` routes tax liabilities to `TAXES_PAYABLE`, while `server/waveJApi.ts:34-35` displays `STATUTORY_TAX_DISCLAIMER`. | Confirm exact boundary by payment rail: (a) Under `DIRECT_BANK_B2B` (`src/domain/paymentProvider.ts:9,82`) where hotels pay agencies directly and AtithiOps only invoices its SaaS/booking fee, is AtithiOps **exempt from Sec 52** because it does not collect consideration on behalf of suppliers? (b) If `RAZORPAY_ROUTE` is activated above ₹40L, does AtithiOps act as an ECO collecting consideration on behalf of hospitality staffing agencies, triggering mandatory **Sec 52 registration + 0.5% TCS**? |
| **TCS-02** | **Taxable Base, Intra/Inter TCS Split & Monthly GSTR-8** | Currently `ecoTcs05Paise` is a single aggregate figure in `src/domain/commercial.ts:219`; no `gstr8_monthly_returns` export table exists yet on `origin/main`, and `waveJApi.ts:438-468` only aggregates `gst_invoices` by `(sac_code, gst_rate_bps)`. | Confirm: (1) Net value of taxable supplies formula (`gross agency taxable supplies collected by ECO - supplies returned/CN` excluding GST); (2) Whether any exempt/non-GST manpower supply qualifies for Sec 52 exclusion; (3) Monthly **GSTR-8** filing schema (supplier GSTIN, state-wise CGST 0.25% + SGST 0.25% vs IGST 0.5%, due by 10th of following month). |

---

## 3. Income-Tax Act 2025 §393 TDS (0.1%, formerly §194-O) vs §194C / Contractor TDS & ₹5L Exemption

| ID | Topic & Decision Required from CA | Current Repo Implementation (`origin/main` `5e29188`) | CA Question / Action |
|---|---|---|---|
| **TDS-01** | **§393 (formerly §194-O) 0.1% vs §194C (1% / 2%) Classification** | Repo contains two distinct TDS models awaiting CA consolidation:<br>1. `src/domain/commercial.ts:220,238-241` & `src/domain/domain.test.ts:4035,4064-4086`: Models **§393 (Income-tax Act 2025, formerly 194-O)** ECO TDS at **0.1%** (`1/1000`) when `isEcoMarketplaceMode && !isIndividualUnder5L`.<br>2. `server/hospitalityDomainRules.ts:671,771,813-814`: Uses configurable `tdsRateBps` (default **`200n` = 2%**, contractor corporate rate vs `100n` = 1% individual/HUF) calculated on `totalTaxable` excluding GST (`divRoundHalfUpBigInt(totalTaxable * tdsRateBps, 10000n)`).<br>3. `server/waveKApi.ts:34-35,939` explicitly warns: `'Disbursement amounts & FY TDS threshold tracking pending live RazorpayX/CA'`. | Confirm per party relationship: (1) If AtithiOps operates as ECO paying/crediting agencies under `RAZORPAY_ROUTE`, does **§393 0.1%** govern, OR does B2B hotel-to-agency payment fall under **§194C (1% Ind/HUF, 2% Company/LLP)** deducted by the hotel buyer? (2) Confirm **5% higher-rate / non-PAN** withholding rule (`0.1% -> 5%` under §393 when PAN missing/inoperative). (3) Confirm treatment for individual banquet workers receiving wages from their employing agency (zero platform fee, direct bank DBT — salary vs casual daily engagement). |
| **TDS-02** | **₹5,00,000 (`₹5L`) Individual/HUF Cumulative FY Exemption Tracking** | `src/domain/commercial.ts:226,239` currently accepts a boolean `isIndividualUnder5L` flag, without a persistent per-PAN cumulative FY turnover table in `db/migrations/001..033j`. | Confirm: (1) Exact PAN-level aggregation logic across April 1 – March 31 IST FY (gross sale/service amount credited or paid without excluding GST? CA to confirm base for ₹5L threshold calculation); (2) Whether retro-catchup TDS is required when an Individual/HUF crosses `₹5,00,000` mid-year, or prospective deduction on incremental payout. |

---

## 4. Credit / Debit Note Adjustments (Immutable Ledger, Zero Mutation)

| ID | Topic & Decision Required from CA | Current Repo Implementation (`origin/main` `5e29188`) | CA Question / Action |
|---|---|---|---|
| **CDN-01** | **Append-Only Immutability & DB Triggers** | `db/migrations/009_v14_55_wave_e.sql:52-93,227-238` attaches `deny_row_mutation()` `BEFORE UPDATE OR DELETE` and `BEFORE TRUNCATE` triggers to `gst_invoices`, `gst_adjustment_notes`, `service_credit_ledger`, and `referral_attributions`, and revokes `UPDATE, DELETE, TRUNCATE` from `app_runtime`. `db/migrations/001_atithi_v14.sql:392-530` & `src/domain/ledger.ts:2-10,116-120` enforce balanced two-sided double-entry (`trg_entry_min_lines`, `trg_entry_balanced`, `trg_journal_line_same_tx`) with explicit `RECOVERY_REVERSAL` entries (no row edits). | Confirm statutory audit acceptability of immutable `gst_invoices` + append-only `CN`/`DN` + `RECOVERY_REVERSAL` journal entries for Income Tax & GST audit logs (`audit_trail` / MCA rules). |
| **CDN-02** | **Credit/Debit Note Cap, Date Sequencing & Missing Tax-Component Columns** | `server/waveEApi.ts:779-944` enforces: (1) `pg_advisory_xact_lock` serializing concurrent `CN` issuances against an invoice (`line 889`); (2) `409 NOTE_EXCEEDS_INVOICE` when `SUM(CN) + new_cn > invoice.total_paise` (`line 899`); (3) `400 INVALID_ISSUE_DATE` if note precedes original invoice date (`line 883`) or falls outside open Indian FY (`line 863`); (4) `WORKER_INVOICE_FORBIDDEN` (`line 765`) & `FORBIDDEN` for worker role (`line 780`).<br>**Gap for CA review:** `gst_adjustment_notes` (`db/migrations/009_v14_55_wave_e.sql:63-78`) records a single `amount_paise` without separate `taxable_paise`, `cgst_paise`, `sgst_paise`, `igst_paise`, or `gst_rate_bps` columns, and does not enforce Sec 34(2) statutory deadline (**30th November** following end of FY). | Confirm: (1) Must `gst_adjustment_notes` be extended (additive migration) to split `taxable_paise` + `CGST/SGST/IGST` matching the original invoice's place-of-supply & rate slab for GSTR-1 Table 9B? (2) Confirm enforcement of Sec 34(2) CGST Act cutoff (Nov 30 of next FY or GSTR-9 annual return date) on `CN` tax reduction vs commercial-only credit notes (without GST adjustment). |

---

## 5. ₹40L Razorpay Route Threshold & RBI PPI Exemption (`₹0` Worker Fee, Direct Bank DBT, Zero Wallet)

| ID | Topic & Decision Required from CA | Current Repo Implementation (`origin/main` `5e29188`) | CA Question / Action |
|---|---|---|---|
| **RAIL-01** | **> ₹40L GSTR-3B Gate for Razorpay Route & Cashfree 45-Day Split Rule** | `src/domain/paymentProvider.ts:78-119` (`checkPaymentProviderEligibility`) enforces strictly `annualDomesticTurnoverPaise > 40_00_000 * 100` (`> ₹40,00,000.00`) substantiated by GSTR-3B before allowing `RAZORPAY_ROUTE`, and documents Cashfree Easy Split's 45-day unsplit auto-settlement & chargeback withholding risk (`lines 109-118`). `server/razorpayPayments.ts:20-26,245-286` handles `v1/orders` + fail-closed webhook HMAC verification (`RAZORPAY_PAYMENTS_WEBHOOK_SECRET`), and `server/payoutWorker.ts:51-79` keeps `RazorpayXSandboxAdapter.isDispatchEnabled() === false`. | Confirm: (1) Before crossing ₹40L GSTR-3B turnover, is `DIRECT_BANK_B2B` + standard SaaS fee collection via `v1/orders` (hotel -> AtithiOps SaaS fee only; hotels settle staffing agency bills directly or via agency payroll) clean for Stage A/B pilot? (2) Once > ₹40L, confirm linked-account KYC, payer-payee transparency disclosures, and reconciliation between Razorpay PG TDR + 18% GST vs gross agency split. |
| **RAIL-02** | **RBI PPI Exemption: Permanent `₹0` Worker Fee, Zero Worker Wallet & Direct-DBT Only** | 1. **DB `CHECK (worker_fee_paise = 0)`:** `db/migrations/001_atithi_v14.sql:128`; `db/migrations/013_v14_60_wave_i_disputes.sql:6,22` (`worker_fee_deduction_paise = 0`); `db/migrations/033j_gm25_tenant_unique_and_ledger_guards.sql:86-99`.<br>2. **Service Guards:** `server/gm25/gm25AtomicSettlementService.ts:540` (`assertZeroWorkerFee`); `server/waveKApi.ts:13,937-938` (`walletBalanceSupported: false`, `workerFeePaise: 0`).<br>3. **Direct Bank/UPI Only:** `server/v4BankUpiValidationGuard.ts:8-24,68-75` (`WALLET_PAYOUT_FORBIDDEN` — strictly `DIRECT_DBT_BANK` or `DIRECT_DBT_UPI`).<br>4. **Closed-System B2B Service Credits:** `db/migrations/009_v14_55_wave_e.sql:95-115` & `server/waveEApi.ts:954-1000` restrict `service_credit_ledger` strictly to `CLOSED_SYSTEM_NON_CASH` B2B org accounts (`nonTransferable: true`, `nonWithdrawable: true`), **forbidding all worker accounts**. | Confirm legal/CA comfort that: (1) Having zero worker stored-value wallets and settling strictly via external bank/PA direct-DBT rails keeps AtithiOps outside RBI Master Direction on Prepaid Payment Instruments (PPI) authorization; (2) B2B non-cash, non-transferable, non-withdrawable `service_credit_ledger` grants/consumptions qualify as issuer-only closed-system credits and how GST applies when `GRANT` vs `CONSUME` offsets a future B2B SaaS invoice (trade discount vs consideration under Sec 15 CGST Act). |

---

## 6. Worked Integer-Paise Ledger Examples (Verified Against Repo Code)

All amounts below are exact **64-bit integer paise** (`BigInt` / PG `BIGINT`, zero floating-point division) verified directly against the functions in `origin/main` (`5e29188`).

### Example A — Odd-Paisa 18% GST Rounding & Intra-State CGST+SGST Split (`117` paise = `₹1.17`)

Shows the exact **1-paisa divergence** between `server/invoicePdf.ts` and `server/hospitalityDomainRules.ts` requiring CA standardization:

| Calculation Step | `server/invoicePdf.ts:392-405` (Method A — Recommended) | `server/hospitalityDomainRules.ts:802-815` (Method B) |
|---|---|---|
| Taxable Base (`subtotal`) | `117` paise (`₹1.17`) | `117` paise (`₹1.17`) |
| Tax Formula (`INTRA_STATE`, 1800 bps) | `(117 * 1800 + 5000) / 10000 = 21` paise | CGST `(117*900 + 5000)/10000 = 11`; SGST `= 11` |
| `cgstPaise` | `floor(21 / 2) = 10` paise (`₹0.10`) | `11` paise (`₹0.11`) |
| `sgstPaise` | `21 - 10 = 11` paise (`₹0.11`) *(remainder to SGST)* | `11` paise (`₹0.11`) |
| `igstPaise` *(if `INTER_STATE`)* | `21` paise (`0` CGST, `0` SGST) | `21` paise (`0` CGST, `0` SGST) |
| `totalGstPaise` / `totalPaise` | `21` / **`138` paise** (`₹1.38`) | `22` / **`139` paise** (`₹1.39`) |
| `workerFeePaise` | **`0` paise** (`₹0.00`) | **`0` paise** (`₹0.00`) |

### Example B — ₹10,000.00 Agency Banquet Settlement (GST 18%, Sec 52 TCS 0.5%, §393 TDS 0.1%, `₹0` Worker Fee)

Inputs from `src/domain/commercial.ts:224-252` (`taxableValuePaise = 1_000_000`, `isEcoMarketplaceMode = true`, `isIndividualUnder5L = false`) + `db/migrations/001_atithi_v14.sql:418-430` balanced double-entry (`SUM(DEBIT) === SUM(CREDIT)`):

- **Tax Breakdown (`INTRA_STATE`, SAC `998513`):**
  - `taxableValuePaise` = `1,000,000` (`₹10,000.00`)
  - `cgst9Paise` = `90,000` (`₹900.00`)
  - `sgst9Paise` = `90,000` (`₹900.00`)
  - `gst18Paise` = `180,000` (`₹1,800.00`) -> `grossInvoiceTotalPaise` = **`1,180,000`** (`₹11,800.00`)
  - `ecoTcs05Paise` (CGST Sec 52 @ `0.5%` on taxable) = **`5,000`** (`₹50.00`)
  - `tds194O01Paise` (§393 / former 194-O @ `0.1%` on taxable; `0` if Individual/HUF `<= ₹5L`) = **`1,000`** (`₹10.00`)
  - `netAgencyPayablePaise` (`1,180,000 - 5,000 - 1,000`) = **`1,174,000`** (`₹11,740.00`)
  - `workerFeePaise` = **`0`** (`₹0.00` permanent invariant)

- **Double-Entry Journal (`journal_lines` — Balanced `1,180,000 === 1,180,000` paise):**

| `line_no` | Account (`LEDGER_ACCOUNTS` in `src/domain/ledger.ts:36-107`) | Direction | Amount (Paise) | Amount (`₹`) | Proof / Memo |
|---:|---|---|---:|---:|---|
| 1 | `CASH_BANK_CLEARING` *(or `CUSTOMER_ADVANCES` release)* | `DEBIT` | `1,180,000` | `₹11,800.00` | Hotel gross settlement inflow (incl. 18% GST) |
| 2 | `AGENCY_OBLIGATIONS` | `CREDIT` | `1,174,000` | `₹11,740.00` | Net agency payable (`gross - TCS 0.5% - §393 TDS 0.1%`; `worker_fee_paise = 0`) |
| 3 | `TAXES_PAYABLE` | `CREDIT` | `5,000` | `₹50.00` | CGST Sec 52 ECO TCS (0.5%, GSTR-8) |
| 4 | `TAXES_PAYABLE` | `CREDIT` | `1,000` | `₹10.00` | Income-tax Act 2025 §393 TDS (0.1%, Form 26Q) |
| **Check** | **Sum(`DEBIT`) − Sum(`CREDIT`)** | **0** | **1,180,000 − 1,180,000** | **`₹0.00`** | Enforced by `verify_entry_complete_and_balanced()` (`001_atithi_v14.sql:468-502`) |

### Example C — Partial Credit Note & Odd-Paisa Customer-Favoring Cancellation Refund

1. **Credit Note (`CN`, `server/waveEApi.ts:887-902`):** Original invoice `AO2627INV000001` = `1,180,000` paise (`₹11,800.00`). Partial service shortfall `CN` (`AO2627CN000001`) = `118,000` paise (`₹1,180.00`: ₹1,000.00 taxable + ₹180.00 GST). `118,000 <= 1,180,000` -> permitted; subsequent `CN` > `1,062,000` rejected `409 NOTE_EXCEEDS_INVOICE`; original `gst_invoices` row stays untouched (`deny_row_mutation()`).
2. **Odd-Paisa Cancellation Refund (`src/domain/paymentProvider.ts:52-58`):** `advancePaidPaise = 101` (`₹1.01`), notice `30h` (`24-47h` tier = 25% retained mobilization fee):
   - `retainedCancellationFeePaise = Math.floor((101 * 25) / 100) = 25` paise (`₹0.25`)
   - `refundablePaise = 101 - 25 = 76` paise (`₹0.76`) -> odd `0.25` paisa remainder always favors the hotel customer; `worker_fee_paise = 0`.

---

## 7. Chartered Accountant Approval, Observation & Signature Matrix (`BLOCKED_EXTERNAL`)

| Review Scope | Code / Migration Basis (`origin/main` `5e29188`) | Sign-Off Status | CA Observation / Required Code Change | CA Signature & Date |
|---|---|---|---|---|
| **1. GST 18%, SAC Codes & Odd-Paisa Split Rule** | `waveEApi.ts:40-188`, `invoicePdf.ts:392-470`, `hospitalityDomainRules.ts:802-815`, `009_v14_55_wave_e.sql` | `BLOCKED_EXTERNAL` | | |
| **2. CGST Sec 52 TCS (0.5%) & GSTR-8 Scope** | `commercial.ts:219,234-236`, `waveJApi.ts:34-35,438-468`, `paymentProvider.ts:78-119` | `BLOCKED_EXTERNAL` | | |
| **3. §393 TDS (0.1%) vs §194C & ₹5L PAN Threshold** | `commercial.ts:220,238-241`, `hospitalityDomainRules.ts:771,813-814`, `waveKApi.ts:34-35,939` | `BLOCKED_EXTERNAL` | | |
| **4. Immutable Invoices, CN/DN Split & Reversals** | `009_v14_55_wave_e.sql:52-93`, `waveEApi.ts:779-944`, `001_atithi_v14.sql:468-530` | `BLOCKED_EXTERNAL` | | |
| **5. ₹40L Razorpay Route Gate & RBI PPI Exemption** | `paymentProvider.ts:78-119`, `v4BankUpiValidationGuard.ts:8-24`, `waveKApi.ts:937-938`, `waveEApi.ts:983-990` | `BLOCKED_EXTERNAL` | | |
| **6. Integer-Paise Worked Ledger Examples (A–C)** | `invoicePdf.ts:392-405`, `commercial.ts:224-252`, `ledger.ts:36-107`, `paymentProvider.ts:52-65` | `BLOCKED_EXTERNAL` | | |

**External CA Sign-Off Attestation (`BLOCKED_EXTERNAL` until completed):**
- **Firm / Chartered Accountant Name:** `______________________________`
- **ICAI Membership No. / FRN:** `______________________________`
- **UDIN (if issued):** `______________________________`
- **Place & Date (IST):** `______________________________`
- **Signature & Seal:** `______________________________`
