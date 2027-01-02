# `docs/UI_POLISH_SPRINT_PLAN_POST_CI.md` — Post-`4/4 GREEN` CI UI/UX Polish Sprint Plan

**Trigger Gate:** Starts **ONLY** after remote CI on `origin/audit/v4-isolated-slices` is **`4/4 GREEN`** and `P1-01`/`P1-02` fixes are landed.  
**Hard Guardrails:** `initialCssGzBytes <= 9,724 B` (baseline `9,532 B`, **`192 B` headroom**) · `GATES = 0` · `SECRETS = 0` · `0 VITE_*` secrets · Light Mode only (`0 dark:*`) · `₹0` worker fee / zero wallet / direct DBT.

---

## 1. CSS Budget Relief (`9,532 / 9,724 B` — Only `192 B` Headroom Left)
- [ ] Run Phase 0 byte breakdown of `dist/assets/index-*.css` (Arena Lane A).
- [ ] Reuse existing `src/ui/` primitives (`SurfaceCard`, `Button`, `StatusPill`, `AppShellRail`, `MobileBottomDock`) — ban net-new arbitrary bracket classes in PRs.
- [ ] Deduplicate repeated inline utility strings into shared components / compact helpers so `initialCssGzBytes` drops `< 9,000 B` (`>= 700 B` headroom).
- [ ] Keep third-party widget CSS (`leaflet`, charts, signatures) out of initial shell precache.

## 2. Human-Friendly Search Pickers on Top 10 `BUYER` & `AGENCY` Flows
Replace raw UUID inputs with keyboard-accessible, debounced, keyset-paginated (`limit <= 25`) zero-PII search pickers:
1. Venue & Zone Picker (`BUYER`)
2. Verified Worker Pool Picker (`AGENCY`)
3. Standby Replacement & Emergency Swap Picker (`AGENCY`/`BUYER`)
4. Gate Attendance & Exception Booking Picker (`BUYER`)
5. Overtime Adjustment Shift & Worker Picker (`BUYER`/`AGENCY`)
6. Headcount Edit / Booking Correction Picker (`BUYER`)
7. Dispute & Fairness Appeal Reference Picker (`BUYER`/`AGENCY`)
8. Buyer Invoice & FY Schedule Lookup Picker (`BUYER`)
9. Agency Settlement & Holds Batch Picker (`AGENCY`)
10. Team Lead Delegation & Shift Briefing Picker (`BUYER`/`AGENCY`)

## 3. 2-Tap Mobile Speed Loops (`<1024px`, `>= 44px` Touch Targets)
- Worker Clock-In / Offline QR (`WORKER`): Dock → Scan / Token Card.
- Worker Direct-DBT Pay & `₹0` Fee Check (`WORKER`): Dock → Breakdown.
- Emergency `112` Safety SOS (`WORKER`/`BUYER`): Trigger → `tel:112` / Case Escalation.
- Supervisor Attendance Sign-Off (`BUYER`): Today Shifts → `SupervisorSignOffPad`.
- Agency Urgent Standby Fill (`AGENCY`): Urgent Callouts → Offer Dispatch.

## 4. Native `TE / HI / TA / KN` + Budget Android Screenshot Review Pass
- [ ] Automated multi-locale Playwright screenshot matrix (`360×800` + `1280×800`, Light Mode) across `en`, `te`, `hi`, `ta`, `kn`.
- [ ] Indic typography & layout clipping audit (`te`/`ta`/`kn`).
- [ ] Signed native-speaker QA clearing `PENDING_NATIVE_QA`.
- [ ] Physical budget Android (`3G` / low-RAM / dim basement QR autofocus) field pass.
