# `docs/SLA_AND_ESCALATION_MATRIX_VIZAG.md` — Vizag Banquet-Hall Pilot SLA & Escalation Matrix

> **Scope:** Visakhapatnam (`Vizag`) 3-hotel / 2-agency pilot (`IST / Asia/Kolkata`). All numeric SLA timers are **`TBD_SIGN_OFF`** (`VERIFIED = 0 / 288`).  
> **Safety First:** Software triage **never** delays emergency response — **dial `112` immediately** (`tel:112`).

| Severity | Qualifying Incidents | Immediate Action | Ack / Resolution SLA | Escalation Chain |
|---|---|---|---|---|
| **`P0` — Critical** | Active SOS / safety (`112`); `₹0` worker fee breach or wallet; duplicate DBT / paise mismatch; cross-tenant / raw PII leak | Direct worker to **`112`**; freeze payout worker (`MAINTENANCE_MODE`); preserve PG16 audit rows | `TBD_SIGN_OFF` *(immediate freeze)* | L1: Vizag Ops Lead → L2: SRE + Security → Exec: Founder + DPO/FinOps-CA |
| **`P1` — High** | Gate QR / Supervisor Sign-Off down; shift confirmation/standby blocked; T+1 DBT batch stuck / `DEAD_LETTER` | Switch to fresh gate QR or Supervisor Sign-Off pad; hold payout batch & verify UTR | `TBD_SIGN_OFF` *(same-shift fallback)* | L1: Vizag Ops Lead → L2: Backend On-Call → Exec: Eng Lead + FinOps |
| **`P2` — Medium** | Non-blocking `en/te/hi` copy/truncation; minor Light Mode layout tweak | Log screenshot + viewport + locale into `UI_POLISH_SPRINT_PLAN_POST_CI` | `TBD_SIGN_OFF` *(next release)* | L1: Support Coord → L2: Frontend + Native QA |
| **`P3` — Low** | Feature request / backlog enhancement | Log into `POST_PILOT_BACKLOG_PRIORITIZATION.md` | `TBD_SIGN_OFF` *(triage)* | L1: Pilot Coord → L2: Product Owner |

## Hard Operational Rules
- `112` safety non-negotiable; no manual DB edits on append-only tables; never bypass `Maker != Checker` + `X-MFA-Step-Up`.
- Zero-PII escalation channels (use masked refs `XXXX1234` only — never raw Aadhaar/PAN/bank/OTPs/secrets).
- Sign-off required from Vizag Ops Lead, Engineering/SRE Lead, and Founder/FinOps-CA (`TBD_SIGN_OFF`).
