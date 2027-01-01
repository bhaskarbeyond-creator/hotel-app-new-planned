# AtithiOps V4 Statutory Return Formats & Invariants

Deterministic formatter specifications implemented in `server/v4StatutoryReturnFormatter.ts`.

## 1. Core Financial & Privacy Rules
- **INR `BigInt` Paise Only**: Every monetary input and total uses `bigint` paise (`100n` = ₹1). Passing any JavaScript `number` / float throws `FLOAT_FORBIDDEN`.
- **₹0 Worker Fee Forever**: Any `workerFeePaise !== 0n` throws `WORKER_FEE_FORBIDDEN`. Workers hold no platform wallet and receive direct employer/agency DBT payouts only.
- **Zero Raw Identifier Leakage**: Validation errors for invalid 12-digit UANs, 15-char GSTINs, or 10-digit ESIC IP numbers emit masked last-4 strings only (e.g. `*******3445`).
- **Fail-Closed Non-Fabrication**: Missing GSTIN, UAN, ESIC IP numbers, or required EPFO TRRNs throw `MISSING_REQUIRED_FIELD` instead of generating synthetic values.

## 2. Format Specifications & Rounding Rules

### A. GSTR-1 B2B (`formatGstr1B2bRows`)
- Validates 15-character supplier and recipient GSTINs (`GSTIN_REGEX`), Rule 46 invoice numbers (`<= 16` chars), `YYYY-MM-DD` dates, and Place of Supply state codes (`01`..`38`).
- **Tax Mode Invariant**: Intra-state (`supplierState === pos`) requires `igstPaise === 0n` and `cgstPaise === sgstPaise`; inter-state requires `cgstPaise === 0n` and `sgstPaise === 0n`.
- **Exact Line Reconciliation**: `sum(taxable + cgst + sgst + igst + cess)` across all lines must equal `totalPaise` exactly in `BigInt` paise.

### B. EPFO ECR 2.0 (`formatEpfoEcrLines`)
- Emits `#~#`-delimited 11-column lines (`UAN#~#NAME#~#GROSS#~#EPF#~#EPS#~#EDLI#~#EPF_REMITTED#~#EPS_REMITTED#~#DIFF#~#NCP_DAYS#~#REFUND`).
- **Integer Rupee Rounding & Cap**: Converts `bigint` paise to whole rupees using half-up integer math (`(paise + 50n) / 100n`). Enforces statutory `EPS_WAGE_CAP_PAISE = 1_500_000n` (`₹15,000`) and `EPS_MAX_CONTRIB_RUPEES = 1_250n` (`12%` EPF, `8.33%` EPS, exact `EPF - EPS` difference).
- **Injection Defense**: Rejects `#~#`, `#`, `\r`, `\n`, and NUL in member names (`DELIMITER_INJECTION`) and prefixes leading `=`, `+`, `-`, `@`, `\t` with `'`.

### C. ESIC Monthly CSV (`formatEsicMonthlyCsv`)
- Emits RFC-4180 CSV (`CRLF`-terminated) with formula-injection neutralization (`'`), RFC-4180 quoting, and deterministic `SHA-256` body + header checksums (`checksumSha256`, `headerChecksumSha256`).
- **Contribution Rates (`BigInt` Ceiling Paise)**: Employee `0.75%` (`ceilDiv(wages * 75n, 10000n)`) and employer `3.25%` (`ceilDiv(wages * 325n, 10000n)`).

## 3. Unprovisioned External Portal Filing Gates
Formatting is deterministic and offline-ready, but live portal submission remains **gated fail-closed** until external credentials and signing secrets are provisioned via `v4VendorCredentialGate`:
- **GSTN GSP / e-Invoice (`GST_TALLY_SYNC`)**: Requires live GSP client credentials, taxpayer GSTIN, and webhook secret (`503 PROVIDER_UNCONFIGURED` when unset).
- **EPFO ECR / TRRN (`EPFO_ESIC_FILING`)**: Requires live establishment ID, API credentials, and verified upstream TRRN receipt; missing TRRNs are never synthesized.
- **ESIC Portal Filing (`EPFO_ESIC_FILING`)**: Requires verified employer code and challan receipt before marking a monthly return filed.
