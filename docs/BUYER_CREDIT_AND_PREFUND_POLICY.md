# AtithiOps V4 — B2B Buyer Credit & Prefund Policy

## 1. Purpose & Worker Protection Principle
AtithiOps V4 enforces B2B buyer (hotel/hospitality venue) credit lines and overdue invoice aging **at shift-booking creation** to ensure workers receive timely direct-to-bank (DBT) wage payouts.
- **No Wallet / No Wage Custody:** AtithiOps never holds worker wages in a custodial wallet (`walletCustodyHeld = false`).
- **Zero Worker Docking:** Unpaid buyer invoices **never** reduce, delay, or dock wages for shifts already worked (`workerWageDeductionPaise = 0n`). Collections pressure is applied strictly upstream by blocking *new* buyer bookings.
- **INR BigInt Paise Only:** All credit limits, exposures, pending shift estimates, and aging buckets are evaluated in integer INR `BigInt` paise.

## 2. Aging Buckets & Blocking Thresholds
| Bucket | Window | Booking Gate Behavior |
|---|---|---|
| `CURRENT` | Within credit terms | Counted toward `activeUnpaidExposurePaise` |
| `DAYS_1_15` | 1–15 days past due | Soft finance reminder; allowed within credit limit |
| `DAYS_16_30` | 16–30 days past due | Escalation alert to Buyer & Finance Admin; allowed only within credit limit |
| `OVERDUE_GT_30` | > 30 days past due | **Hard Auto-Block** (`OVERDUE_GT_30_BLOCKED`) even if credit headroom remains |

New shift bookings also hard-block (`CREDIT_LIMIT_EXCEEDED`) whenever:
`activeUnpaidExposurePaise + pendingShiftEstimatePaise > approvedCreditLimitPaise`.

## 3. Dual-Control ADMIN MFA Override Rules
Automated roles (`SYSTEM`, `OPERATOR`) and non-admin actors (`BUYER`, `AGENCY`, `WORKER`) can **never** bypass credit or aging blocks (`UNAUTHORIZED_OVERRIDE_ROLE`).
An override is valid **only** when:
1. `overrideRole === 'ADMIN'` and `mfaVerified === true`.
2. Dual-control maker-checker separation holds (`makerUserId !== checkerUserId`).
3. A structured `reasonCode` is attached (e.g., `RTGS_UTR_CONFIRMED_PENDING_RECON`, `ESCROW_PREFUND_CONFIRMED`).
4. Validity window is active (`issuedAtUtcIso <= asOfUtcIso < expiresAtUtcIso`) and bounded to **≤ 24 hours**.

## 4. External Bank / Escrow Settlement Cutover Gates
Before enabling automated credit-line restoration or escrow/payout clearing in production:
1. Configure and verify webhook HMAC verification for incoming NEFT/RTGS/UPI virtual-account settlement callbacks (`RAZORPAYX_PAYOUT` / bank nodal webhook).
2. Confirm reconciliation job maps bank UTRs to `buyer_invoices` idempotently before clearing `OVERDUE_GT_30` balances.
3. Persist every `decisionReceiptSha256` from `evaluateBuyerCreditLimit` into the immutable audit log alongside the buyer booking request.
