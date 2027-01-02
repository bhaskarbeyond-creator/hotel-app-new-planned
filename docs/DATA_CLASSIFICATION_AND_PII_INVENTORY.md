# AtithiOps V4 — Data Classification & PII Inventory

> **Scope:** PostgreSQL 16 (`atithi_v14`, role `app_runtime`, `ENABLE + FORCE RLS`), Express `/api/v1/*`, Pino scrubber (`v4PiiLogScrubber`), and browser/PWA storage.

| Tier | Examples | Storage & Access Rule | Retention / Purge |
| --- | --- | --- | --- |
| **`RESTRICTED`** | Masked Aadhaar/KYC (`XXXX-XXXX-1234`), masked PAN (`ABCXX****F`), masked UAN/ESIC, SHA-256 `phone_hash`, Direct DBT bank refs, DPDP consents/erasures, PoSH/SOS | Forced-RLS PG16 (`app_runtime`), pre-masked at rest/export, `Maker != Checker` + `X-MFA-Step-Up` | Statutory GST/CLRA/PoSH window (`5–8 FY` or `legal_hold`), else tombstone (`PENDING_LEGAL_SIGN_OFF`) |
| **`INTERNAL`** | Bookings, quotes, assignments, standby swaps, `v3` rotating gate QRs (`<= 15m`), `BigInt` paise GST invoices/CN/DN/ledgers, B2B non-cash service credits | Forced-RLS (`app.tenant_id`), `delegatedPropertyIds`, append-only `deny_row_mutation()` | CGST §36 / IT Act (`PENDING_LEGAL_SIGN_OFF`) |
| **`NON_PII`** | Zero-PII session projection (`display_name` stripped), coarse gate zones, `M3 k >= 5` bands, offline `CLOCK_QR` queue (`v3` only), static UI bundles | Zero raw personal identifiers; `sw.js` never caches `/api/*` | Offline queue purged on sync/logout (`15m` TTL) |
| **`FORBIDDEN`** | Raw 12-digit Aadhaar/UAN, exact GPS (`lat`/`lng`), cleartext secrets/tokens, worker wallets (`PPI`), non-zero worker fees (`> 0`) | **Fail-closed rejected at schema, API, DB `CHECK`, Pino scrubber & CI gates** | Zero tolerance (`P0` incident) |
