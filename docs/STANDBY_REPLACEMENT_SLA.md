# AtithiOps V4 — Standby Replacement & No-Show SLA Policy

> **Permanent Worker Protection (`₹0` Worker Fee / Penalty Invariant):** Workers **never** pay fees, fines, or SLA penalties (`workerDeductionPaise === 0n` enforced at runtime). All SLA invoice credits operate strictly between **Buyer (Hotel/Caterer)** and **Agency** B2B contracts.

---

## 1. Escalation Tier Matrix (`server/v4ShiftReplacementSlaGuard.ts`)

| Tier | Notice Window Before Shift Start | Unfilled-Seat Billing Rule | Agency B2B SLA Credit (`bps` of Unfilled Value) |
| :--- | :--- | :--- | :--- |
| `EARLY_NOTICE` | `> 120` minutes prior | Unfilled seat-minutes credited back to Buyer | `0%` (`0n` bps) |
| `T_MINUS_120M` | `61`–`120` minutes prior | Unfilled seat-minutes credited back to Buyer | `5%` (`500n` bps) |
| `T_MINUS_60M` | `16`–`60` minutes prior | Unfilled seat-minutes credited back to Buyer | `10%` (`1000n` bps) |
| `T_MINUS_15M` | `0`–`15` minutes prior | Unfilled seat-minutes credited back to Buyer | `15%` (`1500n` bps) |
| `POST_START_NO_SHOW` | `< 0` minutes (after start) | Unfilled seat-minutes credited back to Buyer | `25%` (`2500n` bps) |

**On-Time Backfill Exemption:** If a qualified replacement checks in on time (`replacementArrivedOnTime: true`, `unfilledSeats: 0`), both the Buyer billing adjustment and Agency SLA credit drop to **`₹0` (`0n`)**.

---

## 2. Double-Billing Prevention & Credit Cap

- **Hotel Billing Protection:** Pro-rata unfilled value (`perSeatShiftPaise * unfilledSeats * unfilledMinutesPerSeat / scheduledShiftMinutes`) is deducted first so Hotels/Caterers are never billed for empty seats.
- **Bounded B2B Credit:** Agency SLA credit is capped at `25%` of total booked invoice (`DEFAULT_MAX_CREDIT_CAP_BPS = 2500n`) or any stricter contract cap (`maxAgencySlaCreditCapPaise`).
- **Role Scope:** Strictly 4 roles (`ADMIN`, `BUYER`, `AGENCY`, `WORKER`); only `ADMIN` or `BUYER` adjudicators can finalize SLA credit receipts.

---

## 3. Pilot Legal & Commercial Sign-Off Notes

1. **Master Services Agreement (MSA) Addendum:** B2B Agency commercial SLA cap percentages (`5%..25%`) require legal counsel approval before production hotel/agency MSA execution (`pending external sign-off`).
2. **Standby Callout Settlement Hooks:** Automated webhook/ERP credit-note ledger posting awaits live GST credit-note & RazorpayX settlement staging (`pending live environment`).
