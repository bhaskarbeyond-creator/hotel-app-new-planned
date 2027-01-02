# AtithiOps V4 — External Security Pen-Test (VAPT) Rules of Engagement (RoE) Template

> **Status:** **`DRAFT_PENDING_SIGN_OFF`** · **Target:** Dedicated Staging Only (`TBD_FROM_PROD_ENV`) · **Emergency Stop:** `TBD_FROM_PROD_ENV`

## 1. Authorized Scope
- `9/9 MOUNTED_V1` API slices (auth/sessions, CSRF, strict `Origin`).
- `X-MFA-Step-Up` (missing `403`, expired `> 300s`, cross-action replay, concurrent race).
- Cross-org `Maker != Checker` (`403` self-approval across `ADMIN`, `BUYER`, `AGENCY`).
- PG16 `FORCE RLS` (`app_runtime`), tenant/property isolation (`IDOR`), `v3` QR replay (`409`).
- Razorpay webhook HMAC (`401`/`403` forged, replay dedupe, canonical uppercase UTR `409 DUPLICATE_UTR`, `BigInt` paise, `₹0` worker fee).

## 2. Explicit Prohibitions
- **Zero live money / real payouts** (`test_` keys only).
- **Zero real worker PII** (synthetic pre-masked identities only; halt immediately if real PII seen).
- **Zero production touch**, zero DDoS (`<= 25 req/sec`), purge redacted traces within 14 days of re-test closure.

## 3. Sign-Off Gate (`EXTERNAL_PEN_TEST_SIGN_OFF`)
- `P0` / `P1` open findings must be **`0`** before pilot launch.
- Sign-offs required: Executive Authorizer · Security/Platform Lead · Lead Penetration Tester (`DRAFT_PENDING_SIGN_OFF`).
