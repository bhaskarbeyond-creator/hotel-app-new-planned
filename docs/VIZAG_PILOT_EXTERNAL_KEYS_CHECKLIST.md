# Visakhapatnam (Vizag) Pilot — External Keys & Go-Live Activation Checklist

Target Pilot Corridor: **Visakhapatnam (`VIZ`, Andhra Pradesh — Pilot City #1)**  
Timezone & Currency: **`Asia/Kolkata` (`IST`) · `INR` (integer paise)**  
Pre-live posture: Every external provider adapter fails closed (`503` / `UNCONFIGURED` / `DISABLED` / `SANDBOX`) until each credential and sign-off below is completed.

---

## 1. Payments, Sponsor Escrow & Direct Bank DBT (Razorpay / RazorpayX)

> Worker invariant: **`₹0` worker fee forever · Zero worker wallet · Direct bank DBT only.**

| Key / Control | Repo Module / Gate | Action Required Before Go-Live | Status |
| :--- | :--- | :--- | :--- |
| `PAYMENT_PROVIDER` | `server/index.ts` | Switch from `UNCONFIGURED` to live provider identifier (`razorpay`) | [ ] |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | `server/razorpayPayments.ts` | Generate live Key ID & Secret from verified Razorpay Merchant dashboard; store in secrets manager only | [ ] |
| `RAZORPAY_PAYMENTS_WEBHOOK_SECRET` | `server/razorpayPayments.ts`, `server/index.ts` | Provision live Standard Payments webhook endpoint over TLS and bind signing secret | [ ] |
| `RAZORPAYX_KEY_ID`, `RAZORPAYX_KEY_SECRET`, `RAZORPAYX_ACCOUNT_NUMBER` | `server/payoutWorker.ts` | Enable RazorpayX current/virtual payout account, whitelist server egress IP, fund payout float | [ ] |
| `RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_WEBHOOK_TENANT_ID` / `RAZORPAY_WEBHOOK_TENANT_MAP` | `server/index.ts` | Register payout webhook secret and JSON tenant mapping for webhook reconciliation | [ ] |
| `REQUIRE_DURABLE_WEBHOOK_STORE` | `server/index.ts` | Set `true` in production (`NODE_ENV=production`) so webhook idempotency relies strictly on PG16 | [ ] |

---

## 2. SMS DLT & Phone OTP Gateway

| Key / Control | Repo Module / Gate | Action Required Before Go-Live | Status |
| :--- | :--- | :--- | :--- |
| `OTP_HMAC_SECRET` | `server/waveRApi.ts` | Set dedicated 32+ byte high-entropy HMAC secret distinct from `SESSION_SECRET` | [ ] |
| TRAI DLT Registration (PE ID, Header/Sender ID, Template IDs) | `server/waveLApi.ts` (`TRAI_DLT`) | Register Principal Entity ID, 6-char SMS header, and OTP/shift-callout templates in EN/TE/HI | [ ] |
| Live SMS Aggregator API Key & Sandbox Flag | `server/waveSApi.ts`, `server/waveRApi.ts` | Replace sandbox OTP simulation with live DLT-tagged provider credentials | [ ] |

---

## 3. Meta WhatsApp Business Platform (WABA Cloud API v25.0)

| Key / Control | Repo Module / Gate | Action Required Before Go-Live | Status |
| :--- | :--- | :--- | :--- |
| `WHATSAPP_ACCESS_TOKEN` | `server/whatsappClient.ts`, `server/index.ts` | Generate non-expiring System User token in Meta Business Manager | [ ] |
| `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_WABA_ID` | `server/whatsappClient.ts` | Bind verified Meta Business Phone Number ID (6–32 digits) & WABA ID | [ ] |
| `WHATSAPP_APP_SECRET`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN` | `server/whatsappClient.ts` | Configure Meta App Secret (HMAC-SHA256 verification) & webhook verify token | [ ] |
| `WHATSAPP_API_VERSION` | `server/whatsappClient.ts` | Confirm pinned Graph version (`v25.0`) | [ ] |
| Meta Utility Templates (EN / TE / HI) | `server/whatsappClient.ts` | Submit & get Meta approval for shift offer, standby callout, and payout notice templates | [ ] |
| `WHATSAPP_SANDBOX_MODE`, `WHATSAPP_SANDBOX_ALLOWLIST`, `WHATSAPP_PRODUCTION_ENABLED` | `server/whatsappClient.ts` | During staged rollout set `SANDBOX` allowlist; flip `WHATSAPP_SANDBOX_MODE=false` + `WHATSAPP_PRODUCTION_ENABLED=true` ONLY after coexistence & template approval | [ ] |

---

## 4. GST IRP / GSP E-Invoice & Chartered Accountant Sign-Off

| Key / Control | Repo Module / Gate | Action Required Before Go-Live | Status |
| :--- | :--- | :--- | :--- |
| Supplier GSTIN & State Code (`37-AP-PENDING-CA` -> verified AP `37`) | `src/data/cityLaunchConfig.ts`, `server/invoicePdf.ts` | Obtain CA sign-off confirming entity GSTIN (`37...` for Andhra Pradesh) and SAC classification | [ ] |
| CA TDS & GST Slab Sign-Off (Sec 194C / 194J / 18% GST) | `server/invoicePdf.ts`, `server/waveLApi.ts` | Written CA/legal sign-off clearing `STATUTORY_REGISTER_DISCLAIMER` & invoice `caApproved` flag | [ ] |
| GST IRP / GSP API Credentials (IRN + QR generation) | Tax/invoicing pipeline | Provision NIC/IRP GSP client ID, secret, and username/password for automated e-Invoice IRN when turnover threshold applies | [ ] |

---

## 5. Worker eKYC (DigiLocker / PAN Verification)

> Compliance invariant: Store ONLY SHA-256/HMAC digests & masked last-4 suffixes (`****1234`) in PostgreSQL — **zero raw Aadhaar numbers, zero raw PAN strings**.

| Key / Control | Repo Module / Gate | Action Required Before Go-Live | Status |
| :--- | :--- | :--- | :--- |
| `SERVER_KYC_PEPPER` | `server/pilotOpsApi.ts`, `.env.example` | Generate 32+ byte cryptographic pepper; store only in secrets manager | [ ] |
| DigiLocker OAuth / Meripehchaan Client ID & Secret | Worker KYC onboarding | Complete MeitY DigiLocker entity onboarding & redirect URI whitelisting over TLS | [ ] |
| NSDL / Protean PAN Verification Key (if agency/entity KYC active) | Agency onboarding | Provision live PAN status verification credentials & rate limits | [ ] |

---

## 6. Managed PostgreSQL 16, Core Secrets & Restricted Runtime Role

| Key / Control | Repo Module / Gate | Action Required Before Go-Live | Status |
| :--- | :--- | :--- | :--- |
| Managed PG16 Instance + Migrations `001_`..`033e_` | `db/migrations/`, `server/db.ts` | Provision managed PG16; apply `001_` through `033e_v4_fk_indexes.sql` cleanly | [ ] |
| `DATABASE_URL` (`app_runtime`) & `PGSSLMODE=require` | `server/db.ts` | Connect runtime EXCLUSIVELY as `app_runtime` (`NOINHERIT NOBYPASSRLS`, `search_path = atithi_v14, pg_temp`); keep migration/owner role separate | [ ] |
| Core Auth & Crypto Secrets | `server/index.ts`, `server/productApi.ts`, `server/adminMfa.ts` | Generate independent 32+ byte random secrets for `PRODUCT_SESSION_SECRET`, `SESSION_SECRET`, `QR_SIGNING_SECRET`, `ADMIN_MFA_ENC_KEY`, `OVERRIDE_SIGNING_SECRET`, `INTERNAL_API_TOKEN` | [ ] |
| `ENFORCE_ADMIN_MFA_STEP_UP=true` | `server/adminMfa.ts`, `server/productApi.ts` | Enforce TOTP MFA step-up grants (<= 300s TTL, single-use) for sensitive `ADMIN` and `BUYER` mutations | [ ] |
| `ALLOWED_ORIGINS`, `APP_TIMEZONE=Asia/Kolkata` | `server/productApi.ts`, `server/cookieSession.ts` | Pin exact HTTPS production origins for strict CSRF/Origin enforcement; lock `Asia/Kolkata` | [ ] |

---

## 7. Infrastructure, TLS Domain, Backups & Disaster Recovery

| Control | Acceptance Requirement | Status |
| :--- | :--- | :--- |
| TLS Domain & Reverse Proxy Headers | Public HTTPS (`TLS 1.2+`) for app/API domain; confirm `__Host-ao_session` cookie sets `HttpOnly; Secure; SameSite=Lax; Path=/` with no `Domain` attribute | [ ] |
| Automated PG16 Backups & WAL PITR | Continuous WAL archiving + encrypted daily snapshots in India region (`ap-south-1` / Mumbai) | [ ] |
| RPO / RTO Restore Drill | Execute full restore into staging PG16; verify **RPO <= 5 min**, **RTO <= 30 min**, and confirm `0` RLS/trigger regressions | [ ] |
| VAPT & External Security Sign-Off | Complete pre-pilot vulnerability assessment & penetration test (`VAPT` gate) | [ ] |

---

## 8. Legal, DPDP Act 2023 & Pre-Launch Live Reconciliation Drill

| Control | Acceptance Requirement | Status |
| :--- | :--- | :--- |
| DPDP Act 2023 Privacy Notice & ToS | Publish English, Telugu, and Hindi privacy notice, Terms of Service, and explicit consent capture aligned with Rule 3 | [ ] |
| Grievance Officer Details | Publish appointed Indian Grievance Officer name/contact and SLA inside worker/agency notices | [ ] |
| **Live Rs. 1 (`100` paise) DBT Payout & Webhook Drill** | Execute an end-to-end live **INR 1.00 (`100` paise)** RazorpayX test/penny-drop payout to a verified pilot control account, confirm RazorpayX webhook (`payout.processed`) updates `payout_outbox` idempotently (`workerFeePaise = 0`), and reconcile ledger journal entry `DEBIT = CREDIT` before admitting pilot bookings | [ ] |
