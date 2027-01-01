# AtithiOps V4 — Payout & UTR Reconciliation Alerting Policy

> **Implementation Scope:** `server/v4PayoutReconciliationAlertRules.ts` (`10/10` unit tests verified offline). Enforces strict `BigInt` paise comparisons, `Map`/`Set` prototype-safe indexing, strict UTC ISO-8601 timestamp parsing (`Date.UTC`), and last-4-character masking of all financial identifiers.

---

## 1. Alert Severity Matrix & Escalation SLAs

| Rule Code | Severity | Trigger Condition | Escalation SLA |
| :--- | :--- | :--- | :--- |
| `WORKER_FEE_NONZERO` | **`P0`** | Any non-zero fee/deduction on a `WORKER` DBT payout (`₹0` invariant breach) | **Page On-Call Immediately (`<= 15m`)** — halt payout batch |
| `DUPLICATE_UTR` | **`P0`** | Single UTR reference linked across multiple distinct `payoutId`s | **Page Finance + Ops (`<= 15m`)** — freeze bank retry |
| `AMOUNT_MISMATCH` | **`P0`** | Exact `BigInt` paise mismatch between expected ledger and bank settlement/webhook | **Page Finance (`<= 30m`)** — manual ledger hold |
| `BANK_BOUNCE_CAP_REACHED` | **`P1`** | `bounceRetryCount >= maxBounceRetries` (default `3`) | **Ops Ticket (`<= 4h`)** — request verified alternate bank/UPI |
| `STUCK_INITIATED_GT_4H` | **`P1`** | Payout stays `INITIATED` or `PROCESSING` for `> 4h` past initiation | **Ops Ticket (`<= 4h`)** — poll bank status API |
| `ORPHAN_WEBHOOK_EVENT` | **`P2`** | Webhook `payoutId` missing from ledger (`Map.has` verified) | **Daily Ops Review (`<= 24h`)** — inspect dead-letter queue |

---

## 2. External RazorpayX & Bank Statement Webhook Gates

1. **RazorpayX Payouts Webhook Secret & Signature Verification:** Live `X-Razorpay-Signature` HMAC validation & IP allowlisting (`pending live RazorpayX credentials`).
2. **NPCI / Sponsor Bank CAMT.053 Statement Sync:** End-of-day bank statement UTR pull to catch silent missed webhooks (`pending sponsor bank onboarding`).
