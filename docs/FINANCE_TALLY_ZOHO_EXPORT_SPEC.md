# AtithiOps V4 — Finance Tally / Zoho Export Contract Spec (docs/FINANCE_TALLY_ZOHO_EXPORT_SPEC.md)

> **Scope:** GST Rule 46 Tax Invoices (INV), Credit/Debit Notes (CN / DN), and §194C TDS Ledger Exports for TallyPrime & Zoho Books
> **Verified Live Endpoint (origin/main):** GET /api/v1/day-one/accounting-export/invoices?fyCode=NN-NN (ADMIN-only, server/waveQApi.ts, src/domain/waveQClient.ts)
> **Financial & Privacy Invariants:** Exact integer **BigInt paise** (0 IEEE-754 float math), CSV formula injection neutralization (escapeFormulae: true + server/v4CsvSafeExporter.ts), **workerFeePaise: 0** forever, masked PAN/GSTIN discipline, and **zero raw worker Aadhaar or phone numbers**.
> **Statutory Gate Caveat:** GST SAC selection (998513/998514/998519/998596/998315) and §194C / §194-O (ITA 2025 §393) TDS applicability/rate columns require CA confirmation (**TBD_CA_SIGN_OFF**). Live accounting-export/invoices currently emits the 11 core Rule 46 INV/CN/DN fields; the §194C TDS & counterparty tax-ID columns in Section 3 define the forward V4 Tally/Zoho export contract.

---

## 1. Security, Access Control & Integrity Headers

| Control | Contract Requirement | Verified Code Reference |
| --- | --- | --- |
| **RBAC & Auth** | Strictly **ADMIN-only** (403 FORBIDDEN for BUYER, AGENCY, WORKER; 401 if unauthenticated). GET only (405 METHOD_NOT_ALLOWED otherwise). | server/waveQApi.ts |
| **Tenant & DB Safety** | Runs inside withTenantTx with FORCE ROW LEVEL SECURITY and 60s DB_ROLE_UNSAFE (!rolsuper && !rolbypassrls) guard. Source tables gst_invoices, gst_adjustment_notes, gst_serial_counters are immutable (SELECT, INSERT only for app_runtime). | db/migrations/009_v14_55_wave_e.sql, server/waveEApi.ts |
| **Zero Worker Fee Lock** | Top-level JSON envelope asserts workerFeePaise: 0 (z.literal(0) in accountingExportResponseSchema). | src/domain/waveQClient.ts |
| **CSV Formula Injection Shield** | **Client (DayOneOpsPanel.tsx):** Papa.unparse(rowsForCsv, { escapeFormulae: true }). **Server (server/v4CsvSafeExporter.ts):** Neutralizes leading =, +, -, @, \t, \r (including after leading spaces/NBSP and embedded \r/\n line breaks) by prefixing '. | src/components/DayOneOpsPanel.tsx, server/v4CsvSafeExporter.ts |
| **Deterministic HTTP & Integrity Headers** | Content-Type: text/csv; charset=utf-8 X-Content-Type-Options: nosniff Cache-Control: no-store X-Content-SHA256, X-Checksum-SHA256, Content-Digest (sha-256=:...:) | server/v4CsvSafeExporter.ts |

---

## 2. Rule 46 GST Invoices (INV) & Credit/Debit Notes (CN/DN) Contract

### 2.1 Serial Numbering & Financial Year Rules (server/waveEApi.ts)

- **Indian FY Derivation (deriveIndianFyCode):** April 1 -> March 31 (Asia/Kolkata IST), formatted NN-NN (e.g., 26-27).
- **Rule 46 Serial Bound (formatRule46Serial):** Strictly **<= 16 characters**, atomically allocated per (tenant_id, fy_code, doc_kind) via atithi_product_v1.gst_serial_counters:
  
  - Format: AO<YY1><YY2><INV|CN|DN><6-digit zero-padded seq> (e.g., AO2627INV000001, AO2627CN000001, AO2627DN000001).
  - Hard ceiling: MAX_RULE_46_SEQ = 9_999_999 (7 digits -> 16 chars max; exceeding returns 409 SERIAL_OVERFLOW).
- **Allowlisted GST Rate Slabs (gst_rate_bps):** [0, 500, 1200, 1800, 2800] basis points (0%, 5%, 12%, 18%, 28%), where gst_paise = Math.round((taxable_paise * gst_rate_bps) / 10000) and total_paise = taxable_paise + gst_paise (DB CHECK).
- **Credit/Debit Note Coupling:** Every CN/DN row in gst_adjustment_notes must reference an existing (tenant_id, invoice_id) in gst_invoices; CN cumulative sum cannot exceed original invoice value.

### 2.2 Verified Live CSV Schema (accounting-export/invoices)

Sorted deterministically by issue_date ASC, invoice_number ASC, row_id ASC:

| Column Header | Type / Unit | Nullable | Validation / Formatting Rule | TallyPrime / Zoho Books Mapping |
| --- | --- | --- | --- | --- |
| doc_kind | Enum (INV, CN, DN) | No | Exact uppercase 2–3 char code | Tally: Sales / Credit Note / Debit Note voucher type |
| fy_code | String (NN-NN) | No | ^[0-9]{2}-[0-9]{2}$ | Accounting Period / FY tag |
| invoice_number | String (<= 16 chars) | No | Rule 46 serial (AO2627INV000001) | Voucher Number / Invoice# |
| issue_date | ISO Date (YYYY-MM-DD) | No | IST business date inside open FY | Voucher Date / Invoice Date |
| sac_code | String (6 digits) | No | ^[0-9]{6}$ (CA-confirmed SAC; TBD_CA_SIGN_OFF) | HSN/SAC (Services Accounting Code) |
| gst_rate_bps | Integer (bps) | No | 0, 500, 1200, 1800, or 2800 (0 on standalone adjustment notes) | Tax rate (gst_rate_bps / 100%) |
| taxable_paise | BigInt integer paise (>= 0) | No | Exact integer paise (0 floats); decimal INR only via paise_decimal (BigInt divmod) | Taxable Value (paise / 100) |
| gst_paise | BigInt integer paise (>= 0) | No | Exact integer paise (CGST + SGST or IGST split per Place of Supply TBD_CA_SIGN_OFF) | Output GST ledger amount |
| total_paise | BigInt integer paise (>= 0) | No | taxable_paise + gst_paise | Invoice Total / Party Dr/Cr |
| reference_invoice_number | String (<= 16 chars) | Yes ("" for INV) | Non-empty original INV serial when doc_kind IN ('CN', 'DN') | Original Invoice No. (mandatory for GSTR-1 Table 9B / Zoho CN/DN) |
| reason | Sanitized Text (1..200) | Yes ("" for INV) | Scrubbed of PII & formula-neutralized (escapeFormulae: true) | Narration / Adjustment Reason |

> **Dual-Precision Display Note:** When exporting for Tally/Zoho direct CSV import alongside machine reconciliation, keep *_paise columns as raw integer strings (toExactBigIntPaise) and, if formatted rupee columns (*_inr_decimal) are added, format strictly via BigInt quotient/remainder (paise / 100n, (paise % 100n).toString().padStart(2, '0')) — **never** Number(paise) / 100 above MAX_SAFE_INTEGER.

---

## 3. §194C TDS Export & Counterparty Tax-ID Extension Spec (TBD_CA_SIGN_OFF)

> **Implementation Status:** Current live accounting-export/invoices exports GST INV/CN/DN rows only. Adding the §194C TDS register requires CA sign-off on contractor vs manpower agency vs worker payment scope (**TBD_CA_SIGN_OFF**) and migration extension.

### 3.1 §194C Calculation & BigInt Paise Rules (TBD_CA_SIGN_OFF)

- **Zero Worker Wage Docking:** Platform software/marketplace fees (workerFeePaise = 0) and Buyer OVERDUE_GT_30 holds never reduce worker gross wages. Any §194C withholding applies solely to eligible contractor/agency vendor disbursements per Income-tax Act thresholds (₹30,000 single / ₹1,00,000 aggregate FY — **TBD_CA_SIGN_OFF**).
- **Exact Integer BigInt Math:**
  
  - tds_paise = (gross_taxable_paise * BigInt(tds_rate_bps) + 5000n) / 10000n (half-up integer rounding in paise, or CA-mandated ceiling TBD_CA_SIGN_OFF).
  - Allowlisted §194C slabs (tds_rate_bps): 100 (1% Individual/HUF), 200 (2% Company/Firm/LLP), 2000 (20% missing/inoperative PAN under §206AA — **TBD_CA_SIGN_OFF**), 0 (below threshold / valid §197 lower-deduction cert).

### 3.2 §194C TDS Export Column Specification (Tally / Zoho Vendor Journal)

| Column Header | Type / Format | Privacy / Masking Rule | TallyPrime / Zoho Mapping |
| --- | --- | --- | --- |
| tds_entry_id | UUID | Internal surrogate key (tenant_id-scoped) | Idempotency Reference |
| fy_code | String (NN-NN) | ^[0-9]{2}-[0-9]{2}$ | TDS Financial Year |
| quarter | Enum (Q1–Q4) | Derived from IST deduction date | Form 26Q Quarter |
| deduction_date | ISO Date (YYYY-MM-DD) | IST date of credit or payment (whichever earlier) | Voucher Date |
| section_code | String | '194C' (or '194O' if ECO mode confirmed TBD_CA_SIGN_OFF) | Nature of Payment / TDS Section |
| deductee_type | Enum | 'INDIVIDUAL_HUF' \| 'COMPANY_FIRM' | Deductee Status (1% vs 2%) |
| deductee_id | UUID | agency_user_id / org_user_id (never worker PII) | Party Ledger ID |
| gstin_masked | String (15 chars masked or state+last4) | **Mask rule:** 27XXXXX1234X1Z5 or 27****1Z5 (never expose full unmasked personal PAN embedded inside GSTIN in general support exports; TBD_CA_SIGN_OFF for GSTR-1 CA-restricted vault export) | Party GSTIN |
| pan_masked | String (10 chars masked) | **Mandatory Mask:** XXXXX1234X (first 5 + 10th masked; last 4 digits only) + pan_hmac_prefix if dedup needed. **Zero raw unmasked PAN in standard CSV.** | PAN Reference (26Q vault-only) |
| gross_amount_paise | BigInt integer paise | Exact integer (>= 0) | Gross Vendor Bill Value |
| tds_rate_bps | Integer (0 \| 100 \| 200 \| 2000) | Basis points | TDS Rate (tds_rate_bps / 100%) |
| tds_paise | BigInt integer paise | Exact integer (>= 0) | TDS Payable - 194C Cr |
| net_payable_paise | BigInt integer paise | gross_amount_paise - tds_paise | Party Net Payable Cr |
| worker_fee_paise | Literal 0 | Hard-locked 0 forever | Audit Invariant |
| source_doc_ref | String (<= 16 chars) | Linked INV/CN/DN or payout ref | Reference No. |

---

## 4. Masked PAN/GSTIN & Zero Raw Worker PII Rules

1. **Zero Raw Worker Aadhaar / Phone / Bank Account Numbers:**
   
   - Finance exports **must never** contain raw 12-digit Aadhaar (\d{4}[ ]?\d{4}[ ]?\d{4}), 10-digit/+91 phone numbers, worker email addresses, or unmasked bank account numbers (server/v4PrivacyPiiShield.ts, server/logger.ts).
   - Worker-side payout reconciliation exports emit only worker_id (UUID), bank_account_masked (****XXXX), and utr_masked (****XXXX) per atithi_product_v1.worker_payout_trackers.
2. **PAN & GSTIN Handling Tiering:**
   
   - **Standard Tally/Zoho Ops CSVs (ADMIN UI download):** Mask PAN to XXXXX1234X and mask the embedded PAN segment inside 15-char GSTIN (<2-digit state>XXXXX<last4><entity><Z><check>, or **...<last4>) so CSV exports leaked on laptops cannot dump raw PANs.
   - **Statutory GSTR-1 / Form 26Q Filing Feed (TBD_CA_SIGN_OFF):** Unmasked corporate GSTIN/PAN retrieval is gated behind a separate ADMIN MFA step-up + CA filing vault workflow with Cache-Control: no-store, encrypted transit, and X-Content-SHA256 audit logging (TBD_FROM_PROD_ENV).
3. **Free-Text Reason Sanitization:**
   
   - reason / narration fields pass **both** write-time PII rejection (containsCommercialPii in server/waveEApi.ts, rejecting emails, phones, PAN, Aadhaar, GPS) **and** export-time CSV formula neutralization (escapeFormulae: true / neutralizeCsvFormulaText covering =, +, -, @, \t, \r, and multiline vectors =\n...).

---

## 5. Accounting Reconciliation Verification Checklist (Pre-Import to Tally / Zoho)

---

## 6. Pending Statutory & Environment Sign-Offs

| Item | Status | Owner |
| --- | --- | --- |
| Final GST SAC code (998513 vs 998514 vs 998519), CGST/SGST vs IGST Place-of-Supply split, and §194C vs §194-O / §393 TDS matrix | TBD_CA_SIGN_OFF | Chartered Accountant + Tax Counsel |
| Restricted Form 26Q / GSTR-1 unmasked GSTIN/PAN vault export endpoint & MFA step-up policy | TBD_FROM_PROD_ENV | Engineering + Finance Controller |
| TallyPrime XML/CSV & Zoho Books API/CSV template import verification with live pilot accounting books | TBD_CA_SIGN_OFF | Finance Ops + CA |
