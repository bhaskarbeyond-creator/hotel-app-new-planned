# `docs/RAZORPAY_LIVE_CUTOVER_GATE_CHECKLIST.md` — Razorpay TEST → LIVE Go/No-Go Checklist

> **Verdict:** **`HARD NO-GO`** — TEST mode read-only API `HTTP 200`, `0` live webhooks, `RazorpayX` NOT enabled, `CA_ESCROW_RECONCILIATION_SIGN_OFF` pending, `VERIFIED = 0 / 288`.

## 1. Hard Pre-Cutover Blockers
| # | Gate | Requirement | Status |
|---|---|---|---|
| 1 | `P1-01` & `P1-02` Webhook Fixes | Commit-only replay + canonical uppercase UTR unique index (`034d`) **GREEN** on remote PG16 CI | `IN_CI` |
| 2 | `CA_ESCROW_RECONCILIATION_SIGN_OFF` | Written CA sign-off on `₹0` worker fee, no wallet, Direct Bank DBT, `BigInt` paise, GST/TDS | `PENDING` |
| 3 | Durable Payable & `finance_worker_pay_terms` Writers | Replace `503 PAYABLE_VERIFICATION_REQUIRED` / `DURABLE_STORE_REQUIRED` | `PENDING` |
| 4 | `SECRETS=0` & `0 VITE_*` | `check-secrets.mjs --require-dist` PASS + PG16 `app_runtime` + `FORCE RLS` | `REQUIRED` |

## 2. Zero-Secret Vault & Pre-Canary Checks
- Provision `PAYMENT_PROVIDER`, `RAZORPAY_KEY_ID`/`SECRET`, `RAZORPAY_PAYMENTS_WEBHOOK_SECRET`, `RAZORPAYX_*`, `RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_WEBHOOK_TENANT_MAP`, `REQUIRE_DURABLE_WEBHOOK_STORE=true` in KMS/Vault only.
- Enforce raw-body HMAC first (`401`/`503`), `403 UNMAPPED_WEBHOOK_ACCOUNT`, `409 PAYLOAD_FINGERPRINT_MISMATCH`, `409 DUPLICATE_UTR`, `DEAD_LETTER` quarantine on timeouts.

## 3. ₹1 Live Canary & Rollback Triggers
- Capture ₹1 internal test payment & disburse ₹1 internal staff DBT payout (`worker_fee_paise = '0'`, unique uppercase UTR reconciled across outbox/webhook/tracker/pay-terms).
- Immediate halt on: any `worker_fee_paise != 0`, paise variance `> 0`, duplicate UTR storm, or `500 WEBHOOK_PERSISTENCE_FAILED` spike.
