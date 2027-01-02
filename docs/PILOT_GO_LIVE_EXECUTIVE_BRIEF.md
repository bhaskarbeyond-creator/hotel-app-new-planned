# AtithiOps V4 — Pilot Go-Live Executive Brief (`docs/PILOT_GO_LIVE_EXECUTIVE_BRIEF.md`)

**Branch / Revision:** `origin/audit/v4-isolated-slices` (`fb0231a`) · **Live Customer Launch Verdict:** **`NO-GO`** (`VERIFIED = 0 / 288`)

---

## 1. What Is Truly Done Today

- **Core Product Wiring (`202 / 288 = 70.14% WIRED`):**
  - **9 / 9** backend API router slices are mounted (`MOUNTED_V1`).
  - Authenticated surface coverage: **`ADMIN` `52/70`**, **`BUYER` `58/68`**, **`AGENCY` `60/69`**, **`WORKER` `32/48`**, plus **`PUBLIC` `0/33`** (marketing/static catalog).
  - Remaining **`86 / 288 (29.86%)`** are explicitly unshipped stubs (**`19 INTEGRATION_PENDING` + `24 STATIC_LOCAL` + `43 NOT_AVAILABLE`**).
- **Mobile & UI Budget Fixed:** All **`32 / 32`** wired `WORKER` destinations are now reachable on `<1024px` mobile screens with `BP-03` intact and CSS bundle size flat at **`9,532 / 9,724 B (+0 B)`**.
- **Core Money & Governance Rules Intact:** **`₹0` worker fee forever**, **no worker wallet**, **direct bank DBT**, integer **`BigInt` paise** accounting, and cross-org **`Maker != Checker`** controls are enforced.
- **CI & Sandbox Connectivity Baseline:** Remote CI **#617** passed **`verify`** and **`Live-API`**; Razorpay **Test Mode** read-only API returned **`HTTP 200`**.

---

## 2. Why We Cannot Take Real Customers Yet (Plain English)

1. **Zero End-to-End Live Verification (`VERIFIED = 0 / 288`):** Wiring screens and APIs is not the same as proving them in live production rails. Not a single workflow has been verified under real customer conditions yet.
2. **Real Money Cannot Move Safely Yet:** Only Razorpay **Test Mode** read-only checks (`HTTP 200`) have passed. We have **`0` live webhooks**, **`RazorpayX` live payouts are NOT enabled**, and **`CA_ESCROW_RECONCILIATION_SIGN_OFF`** is still pending—so we cannot legally collect, reconcile, or pay out real rupees to workers or agencies.
3. **19 Flows Are Waiting on External Integrations:** **`19` `INTEGRATION_PENDING`** destinations still lack live third-party connections/sign-offs, while `24 STATIC_LOCAL` and `43 NOT_AVAILABLE` destinations remain stubbed.
4. **Release Gate Is Not Yet Clean:** Remote CI **#617** still has **`8` failures to clear in `GATE-A` (`2,404 / 2,414`)**, and the **`Batch 2/3/4` Chromium E2E** fix is still in flight.

---

## 3. Exact 5-Step Ranked Path from `NO-GO` → Vizag Pilot `GO`

| Rank | Action to Close Blocker | Owner Type | Exit Criteria for Step |
|---|---|---|---|
| **1** | **Clear `GATE-A` (`8` failures) & land `Batch 2/3/4` Chromium E2E fix** so remote CI is 100% green on `verify`, `Live-API`, `GATE-A`, and Chromium E2E. | **Engineering** | `GATE-A = 2,414/2,414` (0 failures) and all Batch Chromium E2E suites pass cleanly. |
| **2** | **Complete `CA_ESCROW_RECONCILIATION_SIGN_OFF`** covering escrow/collection flow, direct bank DBT (`₹0` worker fee, no wallet, `BigInt` paise), and tax/reconciliation rules. | **Legal-CA** | Written CA sign-off received on escrow & settlement reconciliation. |
| **3** | **Enable live Razorpay webhooks & `RazorpayX` payouts** and wire the `19 INTEGRATION_PENDING` vendor rails behind real credentials (with fail-closed guards intact). | **Vendor + Engineering** | Live webhooks verified (`> 0` events), `RazorpayX` live test payout settles via direct DBT, zero mock fallbacks. |
| **4** | **Run field validation on `<1024px` mobile & end-to-end Vizag pilot scenarios** across `ADMIN`, `BUYER`, `AGENCY`, and all `32/32` wired `WORKER` screens on real devices. | **Field QA** | Zero blocking field bugs; mobile worker flows, attendance/payout loops, and `Maker != Checker` verified end-to-end. |
| **5** | **Promote pilot destinations from `WIRED` to `VERIFIED > 0`** and execute Vizag pilot launch sign-off (keeping `43 NOT_AVAILABLE` / non-pilot stubs locked). | **Engineering + Legal-CA + Field QA** | Pilot-critical workflows move from `VERIFIED = 0` to `VERIFIED` and launch stakeholders sign **`GO`**. |
