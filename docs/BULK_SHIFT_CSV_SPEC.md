# AtithiOps V4 — Bulk Banquet Shift Upload CSV Specification

## 1. CSV Header Schema Allowlist
All uploads MUST include exact allowlisted header names (RFC-4180 UTF-8 CSV):
- **Required Columns:** `shiftSlotCode`, `venueRef`, `roleCategory`, `startIso`, `endIso`, `headcount`, `hourlyRatePaise`
- **Optional Columns:** `safeTransportAttested` (`true` | `false`), `notes`

| Column | Constraint | Example |
|---|---|---|
| `shiftSlotCode` | Unique 1..64 char clean ID (no `\|`, no control chars, no PII) | `VZG_BANQ_20270601_01` |
| `venueRef` | Buyer property identifier (no PII) | `VIZAG_NOVOTEL_MAIN` |
| `roleCategory` | `FOH_BANQUET \| KITCHEN_PREP \| HOUSEKEEPING \| STEWARDING` | `FOH_BANQUET` |
| `startIso` / `endIso` | Strict ISO-8601 UTC (`Z`) or IST (`+05:30`); duration `60..720` min | `2027-06-01T09:00:00+05:30` |
| `headcount` | Integer `1..500` | `15` |
| `hourlyRatePaise` | Positive integer INR `BigInt` paise (`> 0n`, never float rupees) | `18500` (`₹185.00/hr`) |

## 2. Batch Caps, Sanitization & Privacy
- **Max Row Cap:** Strictly **`<= 500` data rows** per CSV upload (`MAX_ROWS_EXCEEDED`).
- **Formula Neutralization:** Leading `=`, `+`, `-`, `@`, `\t`, `\r` in text cells are prefixed with `'` before downstream export.
- **Zero PII in Error Reports:** Row errors cite `(rowNumber, column, code, message)` without echoing raw CSV cell values, mobile numbers, or email addresses.

## 3. Upload UX Contract
1. Render clear downloadable template CSV with example IST timestamps and `BigInt` paise guidance.
2. On row validation failures, display a crisp Light Mode summary table mapping row number + column error without losing valid context, allowing clean re-upload before final submission.
3. Attach `batchDigestSha256` to the idempotent batch import request so duplicate file submissions never double-create banquet shifts.
