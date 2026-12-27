# AtithiOps — Brutal Competitor SWOT & `10 / 10` Standard Operations Plan

> **Certified Baseline:** `v14.68.2-wave-q-frozen @ 2dc0284` (`CI 52147869348: 3/3 GREEN`, `0 P0 · 0 P1`, **`9 / 10` Engineering**, **`28` certified tags live**, `0` frozen-file edits)
> **Live Screen Census:** `132` total (**`94` `API_READY` / `87.0%` of `108` operational**, `16` `SPEC_TAB_PREVIEW`, `22` `WIREFRAME_SPEC`, `0` `MISSING`)
> **Independent Blind Review:** **`arena.ai` Agent** + **DeepSeek** (`DeepResearch` OFF) + **ChatGPT `AtithiOps Audit`** (all 3 reviewed blind without seeing each other's output)
> **Update Status:** **Wave P (`v14.67.1-wave-p-frozen @ 6f42b20`) — DONE & FROZEN** · **Wave Q (`v14.68.2-wave-q-frozen @ 2dc0284`) — DONE & FROZEN** · **Wave R — External-Gate Integration Only (awaiting provider/legal clearances)**

---

## 1. Brutal Honest Ratings Today (Zero Sugar-Coating)

| Dimension | `arena.ai` | DeepSeek | ChatGPT | Consensus Average | Brutal Reality |
|---|---:|---:|---:|---:|---|
| **Code & Security Architecture** | `8.0 / 10` | `9.0 / 10` | `9.0 / 10` | **`8.7 / 10`** | Strong PG16 `FORCE RLS`, `app_runtime`, `0` CVEs, `26` certified tags, strict privacy. |
| **Standard Feature Completeness** | `3.0 / 10` | `4.0 / 10` | `6.5 / 10` | **`4.5 / 10`** | *"87 `API_READY` screens are heavily read-views & registers — the core Day-1 operating loop still lacks `B2`, `B7`, `B8`, `A-02`, `B-03`, `C9`, and live shift-swap/no-show claims."* |
| **Mobile Worker Day-1 Usability** | `2.0 / 10` | `3.0 / 10` | `5.5 / 10` | **`3.5 / 10`** | Needs complete auth/OTP UX, notifications bell, live alerts, shift-swap, and verified Android field UX. |
| **Commercial / Launch Readiness** | `2.0 / 10` | `3.5 / 10` | `5.0 / 10` | **`3.5 / 10`** | Pending external gates + proven live events, reconciled payouts, and measurable fill rates. |

> **Unanimous Verdict:** **`GO` for Waves P → Q → R** · **`NO-GO` for unrestricted commercial launch.** True `10 / 10` requires real staffed events, reconciled payouts, and worker trust — never screen counts alone.

---

## 2. Unanimous Competitor SWOT (vs. Instawork, Qwick, Coople, Wonolo, Apna/WorkIndia & WhatsApp Contractors)

### Strengths (Where AtithiOps Genuinely Differs)
1. **Permanent `₹0` Worker Fee & Zero Worker Wallet (DB-Enforced):** CHECK-constrained `worker_fee_deduction_paise = 0`, zero stored-value wallet, zero pooled investor/marketer money — lower regulatory surface (RBI PPI-safe design pending legal opinion).
2. **India-Specific Statutory Fit:** Rule 46 FY GST serials (`<= 16` chars), GST/SAC slab validation, capped immutable Credit/Debit notes, IST-aware KYC/licence expiry, DPDP consent & legal-hold queues, and PoSH SHA-256 acknowledgements.
3. **Multi-Agency Hotel Orchestration + PG16 `FORCE RLS`:** Cross-agency worker overlap blocked at DB level (`EXCLUDE USING gist`), masked last-4 metadata only, zero raw Aadhaar/PAN/OTP/exact GPS stored.
4. **Honest Engineering Rigor:** `LIVE PG16` vs `PREVIEW` badges, zero fabricated KPIs, `26` frozen certified tags, `CI 3/3 GREEN`, `0` prod vulnerabilities.

### Weaknesses (Top 5 Brutal Day-1 Gaps Users Will Punish)
1. **No Live Event / Staffing Requirement Creation (`B2`)** — *Single biggest product hole.* A staffing manager cannot post a live banquet shift end-to-end in the app yet.
2. **Incomplete Auth / OTP / Delegation UX (`X-01..X-04`, `A1..A4`, `B-03`, `C9`)** — Manager delegation, agency staff permissions, and live OTP recovery UX are not finished.
3. **No Live Shift-Swap / No-Show Replacement Write Flow (`C4`)** — #1 pain point for banquet managers; WhatsApp contractors solve it by phone in 2 minutes.
4. **No Real CSV Bulk Roster Import (`A-02`) or Overtime/Break/Correction Approvals (`B7`, `B8`)** — Agencies onboard rosters in bulk spreadsheets; payroll-adjacent disputes kill trust without formal OT/correction workflows.
5. **No Push / WhatsApp Alerts (`C10`), Notifications Bell, Ratings/Reviews, Search/Filters, Help Page, or Instant Attendance-to-Payout (`W-06`, `I2`)** — Table-stakes expectations vs. Instawork/Qwick.

### Opportunities
- **WhatsApp-Native Ops + Regional Languages (`EN / తె / हि`):** `W-00` locale preference is live in PG16 — pair with Coexistence QR (`+91 7032294339`) for instant adoption.
- **Digitize Existing Local Banquet Contractors:** SaaS wedge solves cold-start supply without competing head-on with Apna's ad spend.
- **Audit-Ready Hospitality Compliance:** Sell verified GST/PoSH/DPDP compliance to hotel chains that WhatsApp contractors cannot match.

### Threats
- **WhatsApp-Native Contractors:** Zero software cost, instant phone calls, cash settlement, deep manager trust.
- **Apna / WorkIndia:** Large free worker supply + capital to move up-market into hospitality.
- **Instawork / Qwick & Indian Staffing Majors (TeamLease/Quess):** Payout float, ratings flywheel, workers' comp/insurance, and enterprise contracts.
- **Regulatory Drift:** RBI PPI rules, DPDP enforcement, Labour Codes, or WhatsApp policy changes.

---

## 3. Unanimous 3-Wave Execution Plan to True `10 / 10` Standard Operations

> **Drop-In Package Mandate (`3 / 3` Unanimous):** **ZERO new npm packages** for Waves P & Q! Reuse already-installed CVE-clean **`papaparse`** (`escapeFormulae: true`), **`zod/mini`**, **`@tanstack/react-table@8.21.3`**, **`vite-plugin-pwa`**, **`libphonenumber-js/max`**, and existing `withTenantTx` + `FORCE RLS`.

### Wave P (`V14.67`) — Complete the Core Operating Loop (**Highest Priority**)
- **`B2`** — Live **Create Event & Staffing Requirement** (`POST /api/v1/core-ops/bookings`, role/headcount/IST shift start & end, `withTenantTx` forced-RLS, creates real `OPEN` booking row!).
- **`B7`** — Live **Overtime / Break Adjustment Approval** (`overtime_adjustments` table, `BUYER`/`AGENCY` submit, **`ADMIN`/authorized approver** with `row_version` optimistic lock, zero worker fee deduction!).
- **`B8`** — Live **Pending v2 Correction Flow** (`booking_corrections` table, maker-checker `SUBMITTED → APPROVED/REJECTED`, append-only event trail).
- **`A-02`** — Real **CSV Bulk Roster Import** (uses existing **`papaparse`** + `zod/mini` client validation + server dry-run/commit endpoint `POST /api/v1/core-ops/roster-imports`, masked alias allowlist `^[A-Z]{2,4}-[0-9A-F]{4,6}$` only — ZERO raw Aadhaar/PAN/phone persisted!).
- **`B-03`** & **`C9`** — Live **Manager Delegation (`buyer_delegations`)** & **Agency Staff Permissions (`agency_staff_permissions`)** records with real scoped RBAC lookup!
- **Result:** Moves **`+6` core workflow screens** (`87 → 93` `API_READY` = **`86.1%` of `108` operational screens!**) — **eliminates the #1 "read-only views" gap!**

### Wave Q (`V14.68`) — Day-1 Usability, Notifications Bell, Shift-Swap & Ratings
- **Atomic Shift-Swap / No-Show Replacement** write flow (`C4` upgrade: swap active assignment safely under PG16 `EXCLUDE USING gist`).
- **In-App Notifications Bell** (reads live tenant-scoped `notification_outbox` + `shift_alerts` + `dpdp_requests` counts, mark-read state!).
- **Post-Shift Mutual Ratings** (linked to `W-09` fairness appeal workflow, zero punitive fee deductions).
- **App Shell UX Polish (`X-01..X-04`, `A1..A4`):** Complete error boundaries, `503` maintenance gate, offline banner, session-expiry draft-safe re-auth modal, global search/filters, Help/Support page, and verified mobile compact layout.
- **CSV Export for Accounting (`I3` offline adapter):** Zero-API Tally-compatible CSV export via **`papaparse`** (`escapeFormulae: true`, clearly labeled *"Tally CSV export — live API sync pending"*).

### Wave R (`V14.69` — External-Gate Integration Wave)
- **ONLY execute when external credentials/approvals clear:**
  - Dedicated **RazorpayX Test Mode** live payout + reversal proof (`I2`, `W-06`)
  - **WhatsApp Coexistence QR** (`+91 7032294339`) live template blast (`C10`)
  - **TRAI DLT** registered SMS/OTP templates
  - **Automated DPDP Export/Erasure Execution** (`L2`)
  - **Signed CA & Legal opinions** + **External VAPT** + **Budget Android field test**
  - **`M2` (Multi-Hotel Bidding)** & **`M3` (Supply Density Heatmap)** stay **explicitly DEFERRED** until Vizag Pilot `#001` proves core retention & fill rate.

---

## 4. Verification Status of This Plan
- **Grounded in Repo Code:** `arena.ai` Agent (`bcf6317` live audit)
- **Market / India Strategy:** DeepSeek (`DeepResearch` OFF)
- **Executive 3-Auditor Synthesis:** ChatGPT (`AtithiOps Audit`)
- **Consensus:** **`3 / 3` UNANIMOUS** on **Wave P → Wave Q → Wave R**, **zero new npm packages**, **zero frozen-file edits**, **honest `NO-GO` for commercial launch until core workflows + external gates clear**.
