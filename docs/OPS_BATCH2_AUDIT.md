# Ops Panels Batch 2 Audit (`DayOneOpsPanel`, `CommercialOpsPanel`, `GovernanceOpsPanel`)

> **Branch Caveat (`audit/v4-isolated-slices` vs `main`):** AI Studio 2 (/u/0) inspected `origin/main` (pre-Wave-C). Cross-check citations against `audit/v4-isolated-slices`.

- **Inspected Branch / Snapshot:** `main` workspace snapshot (`V14.78` in `index.html:6-8`, `V4-08E.4b` UI baseline in `scripts/ui-rollout-baseline.json:2`, `V4-08NAV.1` + `V4-08F.1`). *(`.git/` metadata is absent in this container workspace, so no synthetic commit SHA is cited; all files and line numbers are verified directly on disk.)*
- **Target File Presence in THIS Workspace:**
  - `src/components/DayOneOpsPanel.tsx` — **Present** (`866` lines)
  - `src/components/CommercialOpsPanel.tsx` — **Present** (`1,181` lines)
  - `src/components/GovernanceOpsPanel.tsx` — **Present** (`1,260` lines)
  - Imported client/hook layers verified alongside: `src/domain/waveQClient.ts`, `src/domain/waveEClient.ts`, `src/domain/waveFClient.ts`, `src/domain/pilotOpsClient.ts`, `src/hooks/usePilotOpsResource.ts`.

---

## Executive Matrix

| Dimension | `DayOneOpsPanel.tsx` (`866` LOC) | `CommercialOpsPanel.tsx` (`1,181` LOC) | `GovernanceOpsPanel.tsx` (`1,260` LOC) |
| --- | --- | --- | --- |
| **(a) Vizag-only hardcoded text** | **Clean (`0` hits)** | **Clean (`0` Vizag hits)**; `HYD-REF-01` placeholder (`L1148`) | **P2 Vizag placeholders**: `'VTZ'` (`L1053`), `'Visakhapatnam'` (`L1065`); + 3-locale restriction (`L946`) |
| **(b) `Number(...)` / float paise** | **P1 float `/ 100`** (`L69-71`, `L424,432,440`) | **P0 heavy paise `Number()` & float math** (`L63-71`, `L238-239`, `L261`, `L278`, `L390-464`, `L710-733`) | **Clean on money (`0` currency `Number()`)**; integer version parsing at `L262,374` |
| **(c) Swallowed errors / `.catch`** | **P0 `status === 'error'` mask** via `usePilotOpsResource` (`L676,723,798,857`) + **no `try/catch/finally`** (`L175-242`) | **P1 `balanceRes.error` unrendered** (`L908-913`) + **no `try/catch/finally`** (`L230-354`) + shared `pilotOpsClient` JSON swallow | **P1 no `try/catch/finally`** in all 7 async handlers (`L229-389`) + shared `pilotOpsClient` JSON swallow |
| **(d) Missing `t()` calls** | **100% untranslated** (`0` `useI18n` / `t()` calls) | **100% untranslated** (`0` `useI18n` / `t()` calls) | **100% untranslated** (`0` `useI18n` / `t()` calls) |

---

## (a) Remaining Vizag-Only Hardcoded Text & Regional Skew

1. **`src/components/GovernanceOpsPanel.tsx:1053, 1065` — Vizag Placeholders in Multi-City Launch Form (`P2`):**
   - `L1053`: `placeholder="VTZ"` (Visakhapatnam city/airport code)
   - `L1065`: `placeholder="Visakhapatnam"`
   - *Fix:* Replace placeholders with neutral format hints (e.g. `placeholder="CITY_CODE"` or neutral pan-India hospitality sample).
2. **`src/components/GovernanceOpsPanel.tsx:946` & `src/domain/waveFClient.ts:33` — 3-Locale Skew Missing `ta` & `kn` (`P1`):**
   - `GovernanceOpsPanel.tsx:946`: `'Localized notification templates (EN / తెలుగు / हिन्दी). Non-admin accounts only see approved templates.'`
   - `src/domain/waveFClient.ts:33`: `export const SUPPORTED_LOCALES = ['en', 'te', 'hi'] as const;` (consumed at `GovernanceOpsPanel.tsx:847, 980`), excluding `ta` and `kn`.
3. **`src/components/CommercialOpsPanel.tsx:1148` (`P2`):**
   - Uses single-city referral example `placeholder="HYD-REF-01"`; zero Vizag-only strings (`0` matches in `DayOneOpsPanel.tsx` and `CommercialOpsPanel.tsx`).

---

## (b) `Number(...)` & Floating-Point Operations on Paise / Currency

*Contract requirement: Currency amounts must use integer / `BigInt` paise end-to-end without `Number()` float coercion or `* 100` / `/ 100` division.*

### 1. `src/components/DayOneOpsPanel.tsx` (+ `src/domain/waveQClient.ts`)
- **`DayOneOpsPanel.tsx:69-71` — Float Rupee Formatting (`P1`):**
  - `function formatPaiseInr(paise: number): string { return \`₹${(paise / 100).toFixed(2)}\`; }`
  - Invoked on invoice export table cells at `L424` (`taxablePaise`), `L432` (`gstPaise`), and `L440` (`totalPaise`).
- **`waveQClient.ts:108-110` (`P1`):** Validates `taxablePaise`, `gstPaise`, `totalPaise` with `nonNegInt` (`z.number().check(z.int())`) instead of `BigInt`.
- *(Non-currency check: `DayOneOpsPanel.tsx:228` uses `score: Number(ratingScore)` for a 1–5 star score, which is safe integer non-money data.)*

### 2. `src/components/CommercialOpsPanel.tsx` (+ `src/domain/waveEClient.ts`)
- **`CommercialOpsPanel.tsx:63-71` — Float `formatPaiseInr` Helper (`P1`):**
  - `const rupees = abs / 100;` (`L66`), called across feedback messages, KPI cards, balance card, and table cells (`L248, 271, 302, 303, 390, 397, 404, 444, 464, 739, 743, 747, 911`).
- **`CommercialOpsPanel.tsx:238-239` — Invoice Submit `Number()` (`P0`):**
  - `taxablePaise: Number(invTaxable)` (`L238`), `gstPaise: Number(invGst)` (`L239`).
- **`CommercialOpsPanel.tsx:261` — Adjustment Note `Number()` (`P0`):**
  - `amountPaise: Number(noteAmount)` (`L261`).
- **`CommercialOpsPanel.tsx:278, 284` — Service Credit Delta `Number()` + `Math.trunc` (`P0`):**
  - `const rawAbs = Math.abs(Math.trunc(Number(creditDelta)));` (`L278`) — coerces user input to IEEE-754 float before truncating, losing precision above `2^53 - 1`.
- **`CommercialOpsPanel.tsx:390, 397, 404, 444, 464` — Table Cell `Number(getValue())` (`P1`):**
  - Invokes `formatPaiseInr(Number(getValue()))` on `taxablePaise` (`L390`), `gstPaise` (`L397`), `totalPaise` (`L404`), `amountPaise` (`L444`), and `deltaPaise` (`L464`).
- **`CommercialOpsPanel.tsx:710-720` — Draft Invoice Preview Float Ratio (`P0`):**
  - Evaluates `Number(invTaxable)`, `Number(invGst)`, and float `Math.round((Number(invGst) / Number(invTaxable)) * 10000)` (`L719`).
- **`CommercialOpsPanel.tsx:730-733` — Page Aggregate & GST Rate Float Math (`P0`):**
  - Reduces `r.taxablePaise` / `r.gstPaise` as JS `number`s (`L730-731`) and computes `gstRateBps = taxablePaise > 0 ? Math.round((gstPaise / taxablePaise) * 10000) : 1800` (`L733`).
- **`src/domain/waveEClient.ts:43-45, 60, 72, 88, 97, 105` (`P1`):** All money fields use `z.number().check(z.int())` instead of `BigInt`.

### 3. `src/components/GovernanceOpsPanel.tsx`
- **Zero currency/paise violations.** `Number(patchRowVersion)` (`L262`) and `Number(polVersion)` (`L374`) parse optimistic lock & policy version integers only.

---

## (c) Empty `.catch` / Swallowed Errors & Unprotected Async Flows

While none of these 3 components directly invoke raw `fetch().catch(() => ({}))` inside the TSX file, all 3 rely on `src/domain/pilotOpsClient.ts` + `src/hooks/usePilotOpsResource.ts` and contain unprotected mutation handlers:

1. **Shared Network / JSON Swallow in `src/domain/pilotOpsClient.ts:251-266, 300` (`P1`):**
   - `try { parsed = await res.json(); } catch { parsed = null; }` (`L262-265`) silently ignores JSON parse errors on HTML proxy responses (`502`/`504` or misrouted `200 OK`), returning `HTTP_${res.status}: Request failed` instead of `INVALID_JSON_RESPONSE`.
2. **`src/components/DayOneOpsPanel.tsx:676, 723, 798, 857` + `src/hooks/usePilotOpsResource.ts:136-144` — Silent Offline Mask (`P0`):**
   - `usePilotOpsResource` maps `!res.ok && res.mode === 'OFFLINE'` (`NETWORK_ERROR`, `401`, `503`) to `status: 'preview'` even when `previewData: null`.
   - Because `DayOneOpsPanel` gates `DataTableShell` errors on `status === 'error'` (`swapsRes.status === 'error' ? swapsRes.error : null` at `L676`, `L723`, `L798`, `L857`), network failures and `503 DB_UNAVAILABLE` responses for signed-in users are **never shown in table error alerts**.
3. **`src/components/CommercialOpsPanel.tsx:908-913` — Unrendered Service Credit Balance Error (`P1`):**
   - Table views (`L778, 875, 996, 1096, 1165`) pass `.error` directly regardless of `status`, **but** the live balance card (`L908-913`) only checks `balanceRes.status === 'loading'` and `balanceRes.data`, silently collapsing any `balanceRes.error` into `'—'`.
4. **Missing `try/catch/finally` in Async Mutation Handlers Across All 3 Panels (`P1`):**
   - **`DayOneOpsPanel.tsx:175-242` (`handleSwapSubmit`, `handleMarkRead` fired via `void` at `L339`, `handleRatingSubmit`):** No `try/catch/finally`; any unexpected exception leaves `saving === true` stuck disabled and rejects silently without `setMutError`. `handleExportCsv` (`L244-270`) also lacks `try/catch` around `Papa.unparse` / `Blob`.
   - **`CommercialOpsPanel.tsx:230-354` (`handleIssueInvoice`, `handleIssueNote`, `handlePostCredit`, `handleCreateAdSlot`, `handleCreateReferral`):** All 5 call `setBusy(true)` -> `await ...` -> `setBusy(false)` with **no `try/catch/finally`**.
   - **`GovernanceOpsPanel.tsx:229-389` (`handleCreateDpdp`, `handlePatchDpdp`, `handleEnqueueOutbox`, `handleClaimOutbox`, `handleUpsertTemplate`, `handleUpsertCity`, `handleCreatePolicyApproval`):** All 7 call `setBusy(true)` -> `await ...` -> `setBusy(false)` with **no `try/catch/finally`**.

---

## (d) Missing `t()` Calls (`100%` Hardcoded English in All 3 Panels)

Neither `DayOneOpsPanel.tsx`, `CommercialOpsPanel.tsx`, nor `GovernanceOpsPanel.tsx` imports `useI18n()` or invokes `t(...)`. Representative untranslated scopes:

1. **`src/components/DayOneOpsPanel.tsx` (~90+ UI strings + `waveQClient.ts` badges):**
   - Tabs (`L57-60`: `'Shift Swaps'`, `'Notifications'`, `'Mutual Ratings'`, `'Tally CSV'`), header/funnel/compliance countdown (`L466-563`: `'Agency Command'`, `'Crew Operations & Compliance'`, `'Live Activity Funnel (Loaded Records)'`, `'Compliance Countdown'`, `'Verify in Vault'`), table headers (`L275-451`), validation/toast strings (`L192, 215, 236, 269`), all forms & empty states (`L617-858`).
2. **`src/components/CommercialOpsPanel.tsx` (~105+ UI strings + `waveEClient.ts` badges):**
   - Tabs (`L558-564`: `'GST Invoices'`, `'Credit/Debit Notes'`, `'Service Credits (Non-Cash)'`, `'Approved Ad Slots'`, `'Referral Attribution'`), header & notices (`L575-592, 635-640, 899, 1020, 1111`), KPI & chart titles (`L715, 738-766`), table headers (`L360-546`), all 5 forms, feedback messages (`L248, 271, 280, 302, 330, 352`), and empty messages (`L780-1166`).
3. **`src/components/GovernanceOpsPanel.tsx` (~115+ UI strings + `waveFClient.ts` badges):**
   - Tabs (`L566-570`: `'DPDP Requests'`, `'Notification Outbox'`, `'Templates'`, `'Multi-City Launch'`, `'Policy Approvals'`), header & policy notes (`L580-583, 633-636, 804, 946, 1039, 1119`), table headers (`L395-556`), Maker-Checker diff labels (`L1123-1152`), all 7 action feedback strings (`L251-387`), all 7 forms & empty messages (`L640-1246`).

---

## Prioritized Fix Summary

| Priority | Scope | Exact Remediation |
| --- | --- | --- |
| **P0** | `CommercialOpsPanel.tsx:63-71,238-239,261,278,390-464,710-733` & `DayOneOpsPanel.tsx:69-71,424-440` | Replace `Number(...)` currency coercions and `/ 100` / `* 10000` float math with `BigInt` integer paise parsing, BPS calculation, and safe `bigint` INR formatting. |
| **P0** | `DayOneOpsPanel.tsx:676,723,798,857` & `usePilotOpsResource.ts:136-144` | Ensure `NETWORK_ERROR` / `503` / `401` with `previewData: null` enters `status: 'error'` so table alerts render instead of hiding errors. |
| **P1** | `DayOneOpsPanel.tsx:175-270`, `CommercialOpsPanel.tsx:230-354`, `GovernanceOpsPanel.tsx:229-389` | Wrap every async form/button handler in `try { ... } catch (err) { setError(...); } finally { setBusy(false); }` and surface `balanceRes.error` in `CommercialOpsPanel.tsx:908-913`. |
| **P1** | All 3 panels + `src/domain/waveFClient.ts:33` | Wire `useI18n()` / `t()` across all ~310+ UI literals and expand `SUPPORTED_LOCALES` + template copy note (`GovernanceOpsPanel.tsx:946`) to 5 locales (`en/te/hi/ta/kn`). |
| **P2** | `GovernanceOpsPanel.tsx:1053,1065` & `CommercialOpsPanel.tsx:1148` | Replace `"VTZ"`, `"Visakhapatnam"`, and `"HYD-REF-01"` placeholders with neutral Pan-India hospitality format hints. |
