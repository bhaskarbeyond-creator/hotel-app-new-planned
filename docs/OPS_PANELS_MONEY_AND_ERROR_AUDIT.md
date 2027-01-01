# Ops Panels: i18n, BigInt Paise & Error-Swallowing Audit

> **Branch Caveat (`audit/v4-isolated-slices` vs `main`):** AI Studio 2 (/u/0) inspected `origin/main` (pre-Wave-C). Cross-check citations against `audit/v4-isolated-slices`.

- **Inspected Branch / Snapshot:** `main` workspace snapshot (`V14.78` in `index.html:6-8`, `V4-08E.4b` UI baseline in `scripts/ui-rollout-baseline.json:2`, `V4-08NAV.1` + `V4-08F.1` backend in `server/unifiedApprovalsApi.ts`). *(`.git/` metadata is absent in this container workspace, so no synthetic commit SHA is cited; all files and line numbers are verified directly on disk.)*
- **Target File Presence in THIS Workspace:**
  - `src/components/UnifiedApprovalsPanel.tsx` — **Does NOT exist in THIS workspace snapshot.** Closest real equivalents audited instead:
    - `src/views/ProductShellView.tsx:3303-3450` (`admin-approvals-destination` / Approvals Inbox sub-tabs: `flags`, `ot`, `disputes`, `shift-close`)
    - `src/components/GovernanceOpsPanel.tsx:64, 214-221, 366-389, 1116-1254` (`Policy Approvals` tab)
    - `src/components/AdminControlsPanel.tsx` (mounted inside Approvals Inbox `'flags'` sub-tab at `ProductShellView.tsx:3345`)
  - `src/components/DisputesOpsPanel.tsx` — **Present** (`1,058` lines)
  - `src/components/FinanceReportsPanel.tsx` — **Present** (`532` lines)
  - Shared imported money & fetch layers audited: `src/domain/waveIClient.ts`, `src/domain/waveJClient.ts`, `src/domain/pilotOpsClient.ts`, `src/hooks/usePilotOpsResource.ts`.

---

## Executive Summary

| Dimension | `DisputesOpsPanel.tsx` (+ `waveIClient.ts`) | `FinanceReportsPanel.tsx` (+ `waveJClient.ts`) | Approvals Equivalents (`ProductShellView.tsx`, `GovernanceOpsPanel.tsx`, `AdminControlsPanel.tsx`) |
| --- | --- | --- | --- |
| **(a) Hardcoded English missing `t()`** | **100% untranslated** (`0` `useI18n` / `t()` calls; `~75` UI strings) | **100% untranslated** (`0` `useI18n` / `t()` calls; `~60` UI strings) | **100% untranslated** in Approvals Inbox (`ProductShellView.tsx:3303-3450`), `GovernanceOpsPanel.tsx:1116-1254`, `AdminControlsPanel.tsx` |
| **(b) `Number(...)` / float math on paise** | **P0 violation** at `DisputesOpsPanel.tsx:216,230` (`Number(newClaimedInr)` + `Math.round(parsedInr * 100)`), plus `waveIClient.ts:130-135` float `/ 100` & `z.number()` schemas | **P0 violation** at `FinanceReportsPanel.tsx:343-346` (`Math.round((gstPaise / taxablePaise) * 10000)`), plus `waveJClient.ts:167-172` float `/ 100` & `19` `z.number()` paise schemas | `0` paise `Number()` calls (`GovernanceOpsPanel.tsx:262,374` and `CoreOpsPanel.tsx:225,250-251,333,745` parse version/headcount/minutes only) |
| **(c) `fetch` / `.catch` swallowing errors** | **P0 silent offline mask** via `usePilotOpsResource.ts:136-145` + **P1 missing `catch` blocks** in 5 `try/finally` mutation handlers (`L227-355`) | **P0 silent offline mask** via `usePilotOpsResource.ts:136-145` hiding `NETWORK_ERROR` & `503` banners (`L306,389,409,429,445,479`) | **P1 swallowed JSON & missing `catch`**: `AdminControlsPanel.tsx:122` (`res.json().catch(() => ({}))`) + `try/finally` without `catch` (`L196-246`); `GovernanceOpsPanel.tsx:235-389` assumes non-throwing `pilotOpsClient` |

---

## Section (a): Hardcoded English Strings Missing `t()`

### 1. `src/components/DisputesOpsPanel.tsx` — Zero `useI18n()` / `t()` Usage
- `src/components/DisputesOpsPanel.tsx:1-56`: Does not import `useI18n`. Every visible label, validation message, status banner, column header, button, and placeholder is hardcoded English:
  - **Form validation & feedback (`L218, 223, 243, 257, 274, 293-294, 300, 325, 351`):**
    - `'Claimed amount must be between ₹0 and ₹10,00,000.'` (`L218`)
    - `'Evidence SHA-256 must be exactly 64 lowercase hex characters.'` (`L223, 257`)
    - `` `Opened dispute case (72h SLA due ...)` `` (`L243`), `` `Updated dispute to ...` `` (`L274`), `'Marked disqualified under zero-fee protection check'` (`L293`), `'Cleared zero-fee disqualifier flag'` (`L294`), `` `Zero-fee disqualifier set to ...` `` (`L300`), `` `Submitted ... fairness appeal.` `` (`L325`), `` `Appeal updated to ...` `` (`L351`)
  - **Table headers & cell literals (`L362, 369, 376, 384, 389, 395, 405, 414, 426, 439, 447, 459, 465, 472, 486, 495`):**
    - `'Case Summary'`, `'SHA-256 attached'`, `'Status'`, `'Claimed (₹0 Worker Fee)'`, `'Worker fee: ₹0.00'`, `'SLA Due'`, `'Inspect'`, `'Selected'`/`'Select'`, `'Appeal Reason'`, `'Resolution Note'`, `'Admin Review'`, `'Terminal'`, `'Optional resolution note'`, `'Uphold'`, `'Dismiss'`
  - **Header, tabs, KPI cards & auth banner (`L515, 522, 527, 531-532, 536, 549, 565, 578, 594, 601-629`):**
    - Section `aria-label`, `'Trust & Governance · Arbitration Triage Queue'`, `'Disputes, 55/45 Recovery Split & Worker Appeals'`, `'72h Arbitration SLA'`, tab labels (`'Dispute Cases & SLA'`, `'Zero-Fee Check & 55/45 Split'`, `'Worker Appeals'`), KPI labels (`'Worker Fee Lock'`, `'Recovery Split'`, `'Buyer / Agency / Worker'`, `'Loaded Cases'`, `'Loaded Appeals'`), signed-out notice (`L628-629`)
  - **Cases, Timeline, 55/45 Split & Appeals forms (`L653, 659, 668, 689-766, 776, 788-863, 880-965, 978, 984, 993, 1012-1046`):**
    - `'No live dispute cases found.'`, `'Filter status'`, `'Open Dispute Case'`, `'Claimed Amount (INR)'`, `'Evidence SHA-256 Digest (optional, 64 lowercase hex)'`, `'Summary (no raw PII or exact GPS)'`, `'Open Dispute (72h SLA)'`, `'Case Timeline & Transition'`, `'CLOSED — terminal audit summary (immutable).'`, `'Next Status'`, `'Attach SHA-256 (opt)'`, `'Event note (no raw PII)'`, `` `Record Update (v...)` ``, `'Zero-Fee Disqualifier Check & Deterministic 55/45 Recovery Split'`, `'Buyer Share (55%)'`, `'Agency Share (45%)'`, `'Worker Deduction'`, `'Clear Zero-Fee Disqualifier'`/`'Mark Disqualified (0/0/0)'`, `'Submit Worker Fairness Appeal'`, `'Appeal Kind'`, `'Reason (no raw PII or phone numbers)'`, `'Submit Appeal'`.
  - **Domain badge literals:** `src/domain/waveIClient.ts:17-18` (`DISPUTES_LIVE_BADGE`, `DISPUTES_OFFLINE_BADGE`).

### 2. `src/components/FinanceReportsPanel.tsx` — Zero `useI18n()` / `t()` Usage
- `src/components/FinanceReportsPanel.tsx:1-45`: Does not import `useI18n`. Every visible UI literal is hardcoded English:
  - **Tab labels (`L59-66`):** `'Trial Balance'`, `'Deferred Schedule'`, `'Tax Breakdown'`, `'Dead-Letter Review'`, `'Cash-Flow Reserve'`, `'Event Profitability'`
  - **Column headers & formatters (`L153-158, 165-169, 176-180, 189-219`):** `'FY Code'`, `'Month'`, `'Invoices'`, `'Taxable'`, `'GST'`, `'Total'`, `'SAC Code'`, `'GST Slab'`, `'Template Key'`, `'Purpose'`, `'Locale'`, `'Attempts'`, `'Updated'`, `'Booking'`, `seats`, `'Status'`, `'Net Billed'`, `'55/45 Recovery (Worker: not applicable)'`, `'Shift Close'`
  - **Header, notices, auth gates & KPI cards (`L231-300, 312-495`):**
    - `'Finance & GST · Read-Only Ledger Reconciliation'`, `'Finance Reconciliation & Ledger Reports'`, `'Worker Fee: ₹0'`, Tally export notice (`L266`), `'18% CGST / SGST · Formula-Safe CSV'`, signed-out & 403 banners (`L292-299`)
    - Trial Balance KPIs & charts (`L312-368`): `'Invoices Taxable'`, `'Invoices GST'`, `'Invoices Total'`, `'GST Balance Check'`, `'BALANCED'`/`'MISMATCH'`, `'Credit Notes (CN)'`, `'Debit Notes (DN)'`, `'Service Credits Net'`, `'Worker Fee Deductions'`, `'Invoice Value Bridge (live PG16 paise)'`, `'Illustrative equal-split GST view...'`
    - Tab empty states & fallbacks (`L379, 384, 390, 401, 404, 410, 420-430, 452-480`): `'Open / Active Bookings'`, `'No GST invoices recorded in this tenant yet.'`, `'TDS/TCS statutory rates pending signed CA confirmation'`, `'Live RazorpayX payout execution pending'`, `'Net Billed (Inv + DN - CN)'`, `'Service Credits Liability'`, `'Open Dispute Exposure'`, `'Commercial ledger position only — live bank balance integration not connected'`, `'No bookings found for profitability reconciliation.'`.
  - **Domain badge literals:** `src/domain/waveJClient.ts:12-13` (`FINANCE_LIVE_BADGE`, `FINANCE_OFFLINE_BADGE`).

### 3. Approvals UI Equivalents on `main` — Zero `useI18n()` / `t()` Usage
- **`src/views/ProductShellView.tsx:3303-3450`** (`ADMIN` Approvals Inbox): `'Approvals Inbox'`, `'Maker != Checker'`, `'Live PG16'`, sub-tab buttons (`'Feature Flags'`, `'OT & Corrections'`, `'Disputes Escalation'`, `'Shift Close'` at `L3325-3328`), lazy-load messages (`L3345, 3348, 3351`), `'Shift Close Report Approvals'` (`L3358`), `'Open Shift & QR Gate'` (`L3370`), `'Approve'` (`L3400`), `'Request Revision'` (`L3409`), `'Review Shift Close'` (`L3441`).
- **`src/components/GovernanceOpsPanel.tsx:570, 1116-1254`** (`Policy Approvals` tab): `'Policy Approvals'`, `'Latest Policy Decision: ...'`, `'Policy Version'`, `'Effective Date'`, `'Maker User UUID'`, `'Policy SHA-256 (64 hex)'`, `'Record Policy Decision'`, `'No policy approvals recorded yet.'` (`L1245`).

---

## Section (b): `Number(...)` & Floating-Point Operations on Paise / Currency Values

*Policy rule: Money must use integer / `BigInt` paise end-to-end without `Number()` float coercion or `* 100` / `/ 100` IEEE-754 arithmetic.*

1. **`src/components/DisputesOpsPanel.tsx:216, 230` — Float Rupee-to-Paise Conversion (`P0`):**
   - `L216`: `const parsedInr = Number(newClaimedInr);`
   - `L230`: `claimedPaise: Math.round(parsedInr * 100),`
   - **Defect:** Parses string rupee input into IEEE-754 float via `Number(...)` and scales by `* 100`, violating exact decimal-string-to-`BigInt` integer paise parsing (e.g. `parseRupeesToPaiseBigInt`).
2. **`src/components/FinanceReportsPanel.tsx:343-346` — Float Paise Ratio for `gstRateBps` (`P0`):**
   - `L344-345`: `tbRes.data.invoices.taxablePaise > 0 ? Math.round((tbRes.data.invoices.gstPaise / tbRes.data.invoices.taxablePaise) * 10000) : 1800`
   - **Defect:** Performs floating-point division & multiplication on invoice paise instead of `BigInt` integer basis-point calculation (`(gstPaise * 10000n + taxablePaise / 2n) / taxablePaise`).
3. **`src/domain/waveIClient.ts:130-135` & `src/domain/waveJClient.ts:167-172` — Float Display Formatting (`P1`):**
   - `waveIClient.ts:130-131` (`formatInrFromPaise`, called at `DisputesOpsPanel.tsx:388, 905, 911, 917, 923, 937-950`): `` `₹${(paise / 100).toLocaleString('en-IN', ...)}` `` divides `paise` by float `100`.
   - `waveJClient.ts:167-168` (`formatInrPaise`, called at `FinanceReportsPanel.tsx:156-158, 168-169, 201, 208, 312-314, 320-325, 453, 457, 461`): identical float `paise / 100`.
   - **Fix:** Accept `bigint | string | number` -> normalize to `BigInt`, compute `whole = paiseBigInt / 100n` and `rem = abs(paiseBigInt % 100n)`, format `whole` separately + zero-padded 2-digit paise.
4. **`src/domain/waveIClient.ts:36-46, 57, 94-100` & `src/domain/waveJClient.ts:16-45, 56-58, 75-76, 104, 127-132, 144-151` — `z.number()` Schemas for Paise Fields (`P1`):**
   - Both domain clients validate all `*Paise` fields using `z.number().check(z.int())` (`nonNegInt` / `safeInt`) instead of `BigInt` or `exactLegacyPaise` / `z.bigint()`, capping precision at `Number.MAX_SAFE_INTEGER`.
5. **Approvals Equivalents (`GovernanceOpsPanel.tsx:262, 374`, `CoreOpsPanel.tsx:225, 250-251, 333, 745`):**
   - `Number(...)` is used only on `rowVersion`, `version`, `headcount`, `extraMinutes`, `breakMinutes`, and `priorityRank` (non-currency integer counts). Zero currency `Number()` calls found there.

---

## Section (c): `fetch` / `.catch` Paths Swallowing Errors

1. **`src/hooks/usePilotOpsResource.ts:135-145` + `DisputesOpsPanel.tsx` & `FinanceReportsPanel.tsx` — Silent Error Suppression on `NETWORK_ERROR` / `401` / `503` (`P0`):**
   - `src/domain/pilotOpsClient.ts:243-259, 300`: Marks `NETWORK_ERROR`, `HTTP 401`, and `HTTP 503` with `mode: 'OFFLINE'`.
   - `src/hooks/usePilotOpsResource.ts:136-144`: Whenever `!res.ok && res.mode === 'OFFLINE'`, unconditionally sets `status: 'preview'` **even when `previewRef.current === null`** (never sets `status: 'error'`).
   - **Impact in `FinanceReportsPanel.tsx:306, 389, 409, 429, 445, 479` & `DisputesOpsPanel.tsx:658, 796, 897, 983`:** Error UI banners check strictly `status === 'error'`. Therefore, when a signed-in user experiences a backend `503` (DB unavailable), expired `401` session, or fetch exception caught inside `pilotOpsFetch`, `status` becomes `'preview'`, `error` is populated inside the hook, **but the error banner is never rendered** — the user only sees `—` values and the offline status pill.
2. **`src/domain/pilotOpsClient.ts:261-266` — Silent Non-JSON Body Masking (`P1`):**
   - `try { parsed = await res.json(); } catch { parsed = null; }` silently swallows JSON parse errors on HTML/text responses (e.g., `502` / `504` proxy pages or misrouted `200 OK` HTML fallback), converting them into generic `HTTP_${res.status}: Request failed` (`L290-298`) instead of reporting a distinct `INVALID_JSON_RESPONSE` parse failure.
3. **`src/components/DisputesOpsPanel.tsx:227-355` — Uncaught Mutation Handlers Fired with `void` (`P1`):**
   - All 5 mutation handlers — `handleCreateCase` (`L227-247`), `handlePatchCase` (`L261-280`), `handleToggleDisqualified` (`L288-305`), `handleCreateAppeal` (`L314-329`), `handleResolveAppeal` (`L340-355`) — use `try { ... } finally { setBusy(false); }` with **no `catch` block**, invoked via `void handle...(...)` at `L483, 492, 686, 821, 960, 1011`. Any synchronous or unexpected async throw bypasses `setActionErr(...)` cleanly.
4. **`src/components/AdminControlsPanel.tsx:116-123, 196-246` (Approvals Inbox `'flags'` Sub-Tab) — Direct `.catch(() => ({}))` & Uncaught `fetch` Rejections (`P0`):**
   - `L122`: `const json = (await res.json().catch(() => ({}))) as ...` explicitly swallows malformed/non-JSON response body errors into `{}`.
   - `L116`: `await fetch(path, ...)` inside `apiJson` has **no `try/catch`**.
   - `L196-212` (`loadActiveTab` invoked via `void loadActiveTab()` at `L216`), `L225-246` (`handleProvisionTenant`), and downstream handlers wrap `await apiJson(...)` in `try { ... } finally { setBusy(false); }` with **no `catch` block**, so network `fetch()` rejections become unhandled promise rejections instead of surfacing `setErrorMsg(...)`.
5. **`src/components/GovernanceOpsPanel.tsx:235-389` (`approvals` Tab) — No Local `try/catch` Around Async `onSubmit` Handlers (`P2`):**
   - `handleCreatePolicyApproval` (`L366-389`) relies solely on `pilotOpsFetch` never rejecting; if anything throws before or after `createPolicyApproval`, `setBusy(false)` (`L380`) is skipped and `setActionErr` stays `null` (no `try/catch/finally`).

---

## Prioritized Fix Targets

| Priority | File & Line(s) | Exact Fix |
| --- | --- | --- |
| **P0** | `src/components/DisputesOpsPanel.tsx:216,230`, `src/components/FinanceReportsPanel.tsx:343-346`, `src/domain/waveIClient.ts:130-135`, `src/domain/waveJClient.ts:167-172` | Replace `Number(newClaimedInr) * 100`, float `gstRateBps`, and `/ 100` currency formatters with exact decimal-string-to-`BigInt` paise parsing/division and safe `bigint` formatting. |
| **P0** | `src/hooks/usePilotOpsResource.ts:136-144` & `src/components/AdminControlsPanel.tsx:116-123,196-246` | Preserve `status: 'error'` in `usePilotOpsResource` when `previewRef.current === null` so `NETWORK_ERROR` / `503` / `401` errors render in `DisputesOpsPanel` & `FinanceReportsPanel`; add `try/catch` and `INVALID_JSON_RESPONSE` handling to `AdminControlsPanel.apiJson`. |
| **P1** | `src/components/DisputesOpsPanel.tsx`, `src/components/FinanceReportsPanel.tsx`, `src/components/GovernanceOpsPanel.tsx`, `src/views/ProductShellView.tsx:3303-3450` | Wire `useI18n()` / `t()` across all hardcoded English headings, tabs, KPI labels, column headers, validation messages, and badge strings (`en / te / hi / ta / kn`). |
| **P1** | `src/components/DisputesOpsPanel.tsx:227-355` & `src/components/GovernanceOpsPanel.tsx:366-389` | Wrap async form/button handlers in `try { ... } catch (err) { setActionErr(...); } finally { setBusy(false); }` so rejected promises never fail silently. |
