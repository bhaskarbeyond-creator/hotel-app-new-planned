# AtithiOps V4 — Staging & Pre-Production Readiness Checklist

This checklist separates controls verified automatically in code/tests from external credential, statutory filing, legal, and native localization gates requiring human sign-off prior to live hospitality settlements.

---

## 1. AI-Verifiable Automated Gates (Executed in Repo / CI)

| Gate | Scope & Verification Evidence | Target Artifact / Command | Status |
| :--- | :--- | :--- | :--- |
| TypeScript strictness | Zero compile/type errors across server, client, and E2E specs | `npx tsc --noEmit` | Automated |
| Production build & lint | Clean Vite bundle + ESLint checks | `npm run build && npm run lint` | Automated |
| BigInt paise & statutory accuracy | SAC `998519` GST/TDS, EPFO `12%+12%` (₹15k EPS cap), ESIC `0.75%+3.25%` (₹21k ceiling), `> Number.MAX_SAFE_INTEGER` precision | `server/v4GstInvoiceCalculator.test.ts`, `server/v4EpfoEsicStatutoryCalc.test.ts` | Automated |
| `₹0` worker fee & direct DBT | Fail closed on non-zero worker fees across invoices, payroll, and 3-way settlement reconciliation | `server/v4DomainIntegrationSmoke.test.ts` | Automated |
| HTTP security & runtime guard | Body/header limits, prototype-pollution/null-byte rejection, security headers, zero `X-Powered-By`, fail-closed JSON errors | `server/v4RuntimeGuardMiddleware.test.ts` | Automated |
| 4-role RBAC & fail-closed routes | Strict `401`/`403`/`405`, forged Bearer rejection, pagination bounds, unsigned paise strings across Admin, Buyer, Agency, Worker | `e2e/v4WaveCRbacAndSecurityHeaders.spec.ts`, `e2e/v4*SurfaceContract.spec.ts` | Automated |
| Light Mode, WCAG & public contract | Zero `.dark` theme activation, landmark roles (`<header>`, `<main>`, `<nav aria-label>`), Pan-India multi-corridor catalog, `en/te/hi` render | `e2e/v4PanIndiaComplianceAndZeroFee.spec.ts` | Automated |
| DPDP privacy & audit chain | Geofence coordinate redaction, regex/object PII scrubber, tamper-evident HMAC-SHA256 ledger + key rotation | `server/v4ShiftCheckinGeofenceGuard.test.ts`, `server/v4DomainIntegrationSmoke.test.ts` | Automated |

---

## 2. Human & External-Credential Gates (Mandatory Before Live Cutover)

| Workstream | Owner | Required External Credentials & Sign-Off Evidence |
| :--- | :--- | :--- |
| **RazorpayX / Bank DBT Rail** | Engineering + Finance Ops | Live RazorpayX Corporate Account KYC, `RAZORPAYX_KEY_ID` / `RAZORPAYX_KEY_SECRET`, signed webhook secret, IP allowlist, penny-drop/IMPS/NEFT DBT dry-run against verified beneficiary account, and live UTR webhook replay drill. |
| **EPFO & ESIC Statutory Filing** | Payroll Compliance / CA | Employer Establishment Code (`LIN` / `EPFO Code` + DSC) and ESIC Employer Code; dry-run ECR text upload & TRRN challan reconciliation against `v4EpfoEsicStatutoryCalc` batch totals. |
| **WhatsApp Cloud API & SMS DLT** | Growth / Comms Ops | Meta WABA verified business ID, permanent system-user token, approved utility templates (shift dispatch, gate QR fallback, DBT payout receipt), plus TRAI DLT Entity ID, Sender Header, and Content Template IDs for SMS OTP/alerts. |
| **Worker eKYC Verification** | Trust & Safety / Vendor | Production API contract & credentials for PAN/Aadhaar OKYC/DigiLocker and bank account IFSC penny-drop provider; confirm raw Aadhaar numbers are never persisted post-hash/tokenization. |
| **GST, TDS 194C & Tally Export** | Chartered Accountant | Chartered Accountant sign-off on SAC `998519` tax treatment, GST Rule 46 invoice numbering sequence per state GSTIN, IRP e-Invoice NIC/GSP sandbox-to-prod credentials (where turnover threshold applies), Section 194C TDS certificate cadence, and Tally XML/CSV voucher import test. |
| **DPDP Act Privacy & Legal** | Legal / DPO | Data Fiduciary notice text legal review (consent granularity, retention schedule, grievance officer contact), Data Processing Agreements (DPAs) with hotels and agencies, and confirmed automated erasure/anonymization jobs. |
| **Native Language QA (`TE / HI / TA / KN`)** | Regional Operations | Native-speaker hospitality proofreading of existing **Telugu (`te`)** and **Hindi (`hi`)** UI packs (`src/i18n/te.ts`, `src/i18n/hi.ts`), plus full authoring, integration, and native QA of **Tamil (`ta`)** and **Kannada (`kn`)** dictionaries (currently not yet implemented in `src/i18n/`). |

---

## 3. Go / No-Go Cutover Rule

Staging promotion is **BLOCKED** unless:
1. All automated gates in Section 1 pass on the release commit (`0` skipped critical checks).
2. All 7 workstreams in Section 2 hold signed evidence tickets with production secret rotation verified (`GM25_RECEIPT_SIGNING_SECRET`, `AUDIT_CHAIN_SECRET`, webhook HMAC secrets stored strictly in secret manager, never in code).
