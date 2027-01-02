# `docs/V4_PILOT_KPI_AND_SUCCESS_METRICS.md` — Vizag 3-Hotel / 2-Agency Pilot KPI Framework

> **Pilot Scope:** **3 Hotels (`BUYER`) · 2 Staffing Agencies (`AGENCY`) · Visakhapatnam (Vizag)**  
> **Current State:** **`VERIFIED = 0 / 288`** (`NO-GO` until launch gates pass). Every operational target is **`TBD_PILOT_BASELINE`** except the hard invariant **`₹0` worker fee compliance = `100%`**.

| # | Metric | Definition | Target | Cadence |
|---|---|---|---|---|
| 1 | **Shift Fill Rate** | Confirmed checked-in seats / requested booking seats | `TBD_PILOT_BASELINE` | Daily (`IST`) & Weekly |
| 2 | **Time-to-Confirm** | Median & p95 minutes from booking creation to full confirmation | `TBD_PILOT_BASELINE` | Daily (`IST`) & Weekly |
| 3 | **Gate Scan Success Rate** | Valid `CLOCK_QR` accepted on 1st attempt / total attempts | `TBD_PILOT_BASELINE` | Daily (`IST`) |
| 4 | **Offline Sync Expiry Rate** | `FAILED_EXPIRED` (`> 15m` TTL) / total offline scans | `TBD_PILOT_BASELINE` | Daily (`IST`) |
| 5 | **`₹0` Worker Fee Compliance** | Shifts & payouts with `worker_fee_paise = 0` & `DIRECT_BANK_DBT` | **`100%`** *(hard invariant)* | Continuous |
| 6 | **T+1 DBT Reconciliation Accuracy** | Exact `BigInt` paise & unique uppercase UTR match across outbox/webhook/pay terms | `TBD_PILOT_BASELINE` *(0 duplicate/mismatch)* | Daily T+1 (`11:00 IST`) |
| 7 | **`112` SOS Acknowledgement SLA** | Elapsed time from `sos_events` creation to human acknowledgement | `TBD_PILOT_BASELINE` | Real-Time + Daily |
| 8 | **Worker Retention** | Active workers completing `>= 2` verified shifts in 30d cohort | `TBD_PILOT_BASELINE` | Weekly & Day-30 |

## Measurement Guardrails
- Zero raw PII in KPI queries (`app_runtime` + `FORCE RLS`, masked IDs only).
- Exact integer `BigInt` paise & canonical uppercase UTR uniqueness (`uq_gm25_webhook_tenant_utr_norm`).
- Any single `worker_fee_paise != 0` or wallet balance triggers immediate **P0 pilot freeze**.
