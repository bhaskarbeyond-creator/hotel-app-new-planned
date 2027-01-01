# UI L10n, Copy Compliance & Touch-Target Fix Spec

> **Branch Caveat (`audit/v4-isolated-slices` vs `main`):** AI Studio 1 (/u/5) inspected `origin/main` (pre-Wave-C). Cross-check citations against `audit/v4-isolated-slices`.

- **Branch / Snapshot Inspected:** Static filesystem workspace at `/app/applet` (no `.git` directory present in workspace; cannot verify git branch/HEAD commit locally). Snapshot version markers observed on disk:
  - `index.html:6` (`V14.78`)
  - `scripts/ui-rollout-baseline.json:2` (`V4-08F.1`)
  - `ui-kit/tokens/web.css:1` (`v3.4.2`)
  - `src/i18n/index.tsx:9` (`SupportedLang = 'en' | 'te' | 'hi'`)
- **Files Audited (100% read in this snapshot):**
  1. `src/components/AppStates.tsx` (495 lines)
  2. `src/components/StandbyReplacementsPanel.tsx` (2,857 lines)
  3. `src/components/WorkerTrustPanel.tsx` (715 lines)
- **Supporting Primitives & Dictionaries Checked:**
  - `src/ui/Button.tsx` (84 lines — base `<Button>` primitive sets `min-h-11 min-w-11` at `:61`)
  - `src/components/DataTableShell.tsx` (227 lines — shared table shell used by `WorkerTrustPanel.tsx`)
  - `src/i18n/en.ts`, `src/i18n/te.ts`, `src/i18n/hi.ts` (`state.*` keys at `:80-110`)

---

## Executive Summary

| File | (a) Hardcoded English / Missing `useI18n()` | (b) `Rs.` / `INR` / `'wallet'` / `'top up'` Leaks | (c) Interactive `min-h- < 44px` Violations |
| :--- | :--- | :--- | :--- |
| `src/components/AppStates.tsx` | **Critical** — 0 calls to `useI18n()` / `t()`; all 13 state components hardcode English defaults/JSX despite `state.*` keys existing in `src/i18n/` | **1 copy leak + 1 prop naming leak** (`'Top up before confirming...'` at `:421`, `onTopUp` at `:404,408,425,426`, paired with `src/i18n/en.ts:101` `'Top up wallet'`); 0 `Rs.` | **0** (all `<button>` use `min-h-11 min-w-11`; `<Button>` inherits `min-h-11 min-w-11`) |
| `src/components/StandbyReplacementsPanel.tsx` | **High** — imports `useI18n()`, yet leaks ~35 English strings outside `STANDBY_REPLACEMENT_COPY` AND leaves English inside `te`/`hi` entries (`:782,852,857,927`) | **10 `Rs.`/`రూ.`/`INR` leaks** (`:10,623,707,708,777,782,783,852,857,927,1017`); 0 `'top up'`; `'No worker wallet'` at `:10,707,782,857,1017` | **1** (`<summary>` disclosure toggle at `:2172` lacks `min-h-11`, rendering ~16–20px high) |
| `src/components/WorkerTrustPanel.tsx` | **Critical** — 0 calls to `useI18n()` / `t()`; 100% hardcoded English across all 6 tabs + `DataTableShell.tsx` children; PoSH `<select>` lacks `ta`/`kn` | **1 ambiguous `'wallet'` pill** (`'Zero wallet balance'` at `:455` + negated `'zero worker wallet...'` at `:451`, `'No worker wallet'` at `:454`); 0 `Rs.`; 0 `'top up'` | **0** (tabs/selects/inputs use `min-h-11`; `<Button>` uses `min-h-11 min-w-11`; canvas `:670` is `h-[140px]`) |

---

## Audit 1 — `src/components/AppStates.tsx` (495 lines)

### 1(a) Hardcoded English Missing `useI18n()` / `t()`

`AppStates.tsx:1-12` does **not** import or invoke `useI18n()`. Notably, `src/i18n/en.ts:80-110`, `src/i18n/te.ts:80-110`, and `src/i18n/hi.ts:80-110` already define `state.*` keys (`state.error-500.cta`, `state.409-conflict.cta`, `state.success-toast.cta`, `state.zero-results-search.cta`, `state.otp-cooldown.cta`, etc.), but `AppStates.tsx` never reads them.

| Component | Exact Line(s) | Hardcoded English Literal | Existing / Recommended `i18n` Key |
| :--- | :--- | :--- | :--- |
| `LoadingSkeleton` | `:43` | `label = 'Loading records...'` | `state.loading.title` |
| `ErrorBanner` | `:64` | `title = 'Request failed'` | `state.error-500.title` (or new `appState.requestFailed`) |
| `ErrorBanner` | `:90` | `Retry` | `state.error-500.cta` (exists at `src/i18n/en.ts:81`) |
| `OfflineBanner` | `:97` | `message = 'You appear to be offline. Financial commits are paused fail-closed until connectivity returns.'` | `appState.offline.banner` |
| `ConflictBanner` | `:126`, `:135` | `Conflict (409):`, `Refresh State` | `state.409-conflict.title`, `state.409-conflict.cta` (`en.ts:88-89`) |
| `RateLimitBanner` | `:155` | `` `Too many requests (429). Please wait${retryAfterSec ? ` ${retryAfterSec}s` : ' a moment'} before retrying.` `` | `appState.rateLimit.waitSeconds` / `appState.rateLimit.waitMoment` |
| `MaintenanceBanner` | `:162` | `message = 'Service temporarily unavailable (503). Requests fail closed until dependencies recover.'` | `appState.maintenance.banner` |
| `StaleDataChip` | `:205`, `:206`, `:212`, `:213` | `` `Last synced ${lastSyncedLabel}` ``, `'Offline'` / `'Sync issue'` / `'Synced'`, `` `Refresh data (synced ${lastSyncedLabel})` ``, `` `Refresh (synced ${lastSyncedLabel})` `` | `appState.stale.lastSynced`, `appState.stale.offline`, `appState.stale.syncIssue`, `appState.stale.synced`, `appState.stale.refreshAria` |
| `SuccessToast` | `:246` | `Dismiss` | `state.success-toast.cta` (`en.ts:105`) |
| `ForbiddenCard` | `:255`, `:268` | `message = 'Your current role does not have permission to perform this action.'`, `Access Restricted (403)`, `` ` · Role: ${roleLabel}` `` | `state.403-forbidden.title`, `appState.forbidden.defaultMessage`, `appState.forbidden.rolePrefix` |
| `ZeroResultsCard` | `:290`, `:292`, `:294` | `No matching records`, `` ` for "${query}"` ``, `Try clearing your search or status filter.`, `Reset Filters` | `state.zero-results-search.title`, `appState.zeroResults.hint`, `state.zero-results-search.cta` (`en.ts:106-107`) |
| `UnauthenticatedCard` | `:301`, `:302`, `:303` | `title = 'Sign in required (401)'`, `message = 'Your session is missing or has expired. Sign in again to access tenant-scoped records.'`, `actionLabel = 'Go to Sign In'` | `state.401-unauth.title`, `appState.unauth.defaultMessage`, `state.401-unauth.cta` (`en.ts:84-85`) |
| `PartialSuccessPanel` | `:351`, `:361` | `` `Partial Success: ${succeededCount} succeeded, ${failedCount} failed` ``, `Retry Failed` | `state.partial-success.title`, `appState.partial.summaryCounts`, `state.partial-success.cta` (`en.ts:96-97`) |
| `SessionExpiryDraftBar` | `:369`, `:383`, `:388`, `:393` | `draftLabel = 'unsaved booking draft'`, `Your session expired, and your ... was held safely for this tab until you sign in or clear it.`, `Sign In & Resume`, `Discard Draft` | `appState.draft.defaultLabel`, `appState.draft.heldMessage`, `state.session-expiry-with-draft.cta`, `archetype.discardDraft` (`en.ts:99,129`) |
| `PrepaidExhaustedCard` | `:418`, `:420-421`, `:427` | `Prepaid Balance Exhausted`, `Available balance: ... · Required to confirm: ... Top up before confirming new bookings.`, `Add Prepaid Credit` | `state.prepaid-exhausted-mid-flow.title`, `appState.prepaid.summary`, `appState.prepaid.addCreditCta` |
| `DocumentExpiredCard` | `:435`, `:451`, `:453`, `:459` | `documentName = 'PSARA / Labour Licence'`, `Compliance Hold: ... Expired`, `Expired on ... Settlements and roster dispatch are blocked fail-closed until a renewed document is verified.`, `Upload Renewal` | `appState.docExpired.defaultDoc`, `appState.docExpired.title`, `appState.docExpired.body`, `state.document-expired-block.cta` (`en.ts:103`) |
| `OtpCooldownTimer` | `:482`, `:489` | `` `Resend OTP in ${secondsRemaining}s` ``, `Resend OTP` | `appState.otp.cooldownSeconds`, `state.otp-cooldown.cta` (`en.ts:109`) |

### 1(b) `Rs.` / `'wallet'` / `'top up'` Copy Leaks in `AppStates.tsx`

- **`Rs.` leaks:** None (uses `₹0` at `:402`).
- **`'top up'` / `'wallet'` leaks:**
  - `src/components/AppStates.tsx:404,408,425,426` — Prop name `onTopUp?: () => void`. Keep `onTopUp` temporarily as a `@deprecated` alias if callers pass it, and add `onAddPrepaidCredit?: () => void`.
  - `src/components/AppStates.tsx:421` — `'... Top up before confirming new bookings.'` directly uses `'Top up'` wording. Replace with buyer escrow / prepaid settlement terminology: `'Add buyer prepaid credit before confirming shifts (₹0 worker fee · No worker wallet · direct DBT).'`.
  - **Paired dictionary leak (`src/i18n/*`):** `src/i18n/en.ts:101` (`'Top up wallet'`), `src/i18n/te.ts:102` (`'వాలెట్ టాప్-అప్'`), and `src/i18n/hi.ts:102` (`'वॉलेट रिचार्ज करें'`) are the canonical `state.prepaid-exhausted-mid-flow.cta` strings referenced alongside `PrepaidExhaustedCard` — rewrite all three to buyer prepaid credit (`'Add buyer prepaid credit'`, etc.) so `AppStates.tsx` can consume `t('state.prepaid-exhausted-mid-flow.cta')` cleanly.

### 1(c) Touch Targets (`min-h- < 44px`) in `AppStates.tsx`

- **Result: 0 violations.**
  - Raw `<button>` elements explicitly carry `min-h-11 min-w-11` (`44px × 44px`): `StaleDataChip` (`:214`), `SuccessToast` (`:244`), `OtpCooldownTimer` (`:487`).
  - All `<Button>` components (`:35,85,130,293,324,356,387,392,426,458`) inherit `min-h-11 min-w-11` from `src/ui/Button.tsx:61` without overriding `min-h-*` or `h-*`.

### Drop-in Diff Guidance (`src/components/AppStates.tsx`)

```diff
--- a/src/components/AppStates.tsx
+++ b/src/components/AppStates.tsx
@@ -10,6 +10,7 @@ import {
   Wrench,
 } from 'lucide-react';
 import { Button, Illustration } from '../ui';
+import { useI18n } from '../i18n';
 
 // Pattern for every state component: resolve defaults inside component body via useI18n()
 // instead of static English default parameters. Example for ErrorBanner & PrepaidExhaustedCard:
@@ -61,13 +62,15 @@ export function LoadingSkeleton({ rows = 3, label = 'Loading records...' }...
 }
 
 export function ErrorBanner({
-  title = 'Request failed',
+  title,
   message,
   onRetry,
 }: {
   title?: string;
   message: string;
   onRetry?: () => void;
 }) {
+  const { t } = useI18n();
+  const resolvedTitle = title ?? t('appState.requestFailed');
   return ( ...
-          <strong className="font-semibold">{title}:</strong> {message}
+          <strong className="font-semibold">{resolvedTitle}:</strong> {message}
 ...
-          Retry
+          {t('state.error-500.cta')}
```

```diff
@@ -401,25 +404,29 @@ export function SessionExpiryDraftBar(...
 export function PrepaidExhaustedCard({
   availableLabel = '₹0',
   requiredLabel,
-  onTopUp,
+  onAddPrepaidCredit,
+  onTopUp,
 }: {
   availableLabel?: string;
   requiredLabel?: string;
+  onAddPrepaidCredit?: () => void;
+  /** @deprecated Prefer onAddPrepaidCredit (zero-wallet copy compliance) */
   onTopUp?: () => void;
 }) {
+  const { t } = useI18n();
+  const handleAction = onAddPrepaidCredit ?? onTopUp;
   return (
 ...
-          <h3 className="font-semibold text-sm">Prepaid Balance Exhausted</h3>
+          <h3 className="font-semibold text-sm">{t('state.prepaid-exhausted-mid-flow.title')}</h3>
           <p>
-            Available balance: <strong className="ao-tabular">{availableLabel}</strong>
-            {requiredLabel ? ` · Required to confirm: ${requiredLabel}` : ''}. Top up before confirming new bookings.
+            {t('appState.prepaid.availableBalance')} <strong className="ao-tabular">{availableLabel}</strong>
+            {requiredLabel ? ` · ${t('appState.prepaid.requiredToConfirm')} ${requiredLabel}` : ''}. {t('appState.prepaid.escrowNotice')}
           </p>
 ...
-      {onTopUp && (
-        <Button variant="accent" onClick={onTopUp} className="text-xs whitespace-nowrap self-start sm:self-center">
-          Add Prepaid Credit
+      {handleAction && (
+        <Button variant="accent" onClick={handleAction} className="text-xs whitespace-nowrap self-start sm:self-center">
+          {t('state.prepaid-exhausted-mid-flow.cta')}
         </Button>
       )}
```

---

## Audit 2 — `src/components/StandbyReplacementsPanel.tsx` (2,857 lines)

`StandbyReplacementsPanel.tsx` already imports `useI18n()` (`:35`, `:1033`) and maintains `STANDBY_REPLACEMENT_COPY: Record<SupportedLang, StandbyReplacementCopy>` (`:703-929`). However, coverage is incomplete in **three** places: (1) English leaked inside `te`/`hi` entries, (2) helper functions and JSX controls bypassing `copy`, and (3) `STANDBY_LOCALE_BY_LANG` / `STANDBY_REPLACEMENT_COPY` missing `ta` & `kn` parity once `SupportedLang` expands.

### 2(a) Hardcoded / Untranslated English Occurrences

#### (i) Untranslated English Inside `STANDBY_REPLACEMENT_COPY` (`te` & `hi`)
- `:782` (`te.trustBadge`): `'Rs. 0 worker fee forever · No worker wallet · Direct bank DBT'` (untranslated English)
- `:852` (`te.workerFeeTag`): `'Rs. 0 worker fee'` (untranslated English)
- `:857` (`hi.trustBadge`): `'Rs. 0 worker fee forever · No worker wallet · Direct bank DBT'` (untranslated English)
- `:927` (`hi.workerFeeTag`): `'Rs. 0 worker fee'` (untranslated English)

#### (ii) Module-Level Helpers Returning Hardcoded English
- `:188,194,200,206,212` `runZod` & validators: `` `${label} failed schema validation.` `` with hardcoded `'Swap requests list'`, `'Swap request record'`, `'Swap apply result'`, `'Shift quote response'`
- `:623` `formatInrFromPaiseCompact`: fallback `` `INR ${inr.toFixed(2)}` ``
- `:959` `readServerError`: fallback `` `Request failed (${code})` ``
- `:1004-1019` `formatSwapInspectorSummary(swap, lang)`: accepts `lang` yet hardcodes all descriptive text in English:
  - `:1004` `'Hospitality Shift'`
  - `:1005` `'Scheduled Hospitality Booking'`
  - `:1006` `` ` · Seat #${swap.seatNo}` ``
  - `:1010` `'Shift schedule synced from booking'`
  - `:1011` `'Assigned hospitality property'`
  - `:1012` `` ` · Zone ${swap.zoneCode.trim()}` ``
  - `:1017` `` `Rs. ${swap.workerFeePaise} worker fee forever · No worker wallet · Direct bank DBT` ``

#### (iii) Network Catch Fallbacks & Client Validation Errors
- `:1299` `loadSwaps`: `'Network error'`
- `:1364` `inspectSwap`: `'Unable to load swap detail'`
- `:1442` `handleWorkerDecision`: `'Unable to submit swap decision'`
- `:1497` `handleApplySwap`: `` `${copy.applySuccessPrefix}: Seat #${...} · expired QR grants: ${...} · booking v${...}` ``
- `:1505` `handleApplySwap`: `'Unable to apply swap replacement'`
- `:1519` `handleCancelSwap`: `'Cancellation reason must be 5–250 safe characters without phone, PAN, Aadhaar, or GPS.'`
- `:1572` `handleCancelSwap`: `'Unable to cancel swap request'`
- `:1589` `handleProposeSwap`: `'Valid booking UUID and original assignment UUID are required.'`
- `:1599` `handleProposeSwap`: `'Provide replacement worker UUID, standby claim UUID, or standby pool UUID.'`
- `:1606` `handleProposeSwap`: `'Replacement worker, standby claim, and standby pool IDs must be valid UUIDs when provided.'`
- `:1613` `handleProposeSwap`: `'Reason must be 5–250 safe characters without phone, email, PAN, Aadhaar, UPI, or GPS.'`
- `:1668` `handleProposeSwap`: `'Unable to propose replacement swap'`
- `:1704` `handleSubmitQuote`: `` `Quote validation failed (${check.code}). Check booking UUID, rate, headcount (1–500), Idempotency-Key, and PII-free notes.` ``
- `:1779` `handleSubmitQuote`: `'Unable to submit shift quote'`

#### (iv) JSX Controls, Table Headers, Inspector Labels, Placeholders & Select Options
- `:1854` `aria-label="Standby and Quote sections"`
- `:1939` `aria-label="Filter swap status"`
- `:1951` Status filter pill renders raw enum codes (`REQUESTED`, `OFFERED`, `CONSENTED`, `APPLIED`, `REJECTED`, `CANCELLED`, `EXPIRED`) instead of localized labels (or localized label + status pill)
- `:2027-2032` Table headers: `'Shift Role & Venue'`, `'Shift Window (IST)'`, `'Status'`, `'Reason & Fee Guarantee'`, `'Expires (IST)'`, `'Action'`
- `:2062-2063` `` {copy.workerFeeTag} · Direct bank DBT `` and `` ` · Incoming: ${row.replacementWorkerName}` ``
- `:2149,2156,2163,2166` Inspector labels: `'Role & Shift Timing (IST)'`, `'Venue & Operational Reason'`, `'Fee Guarantee & Consent Window'`, `'Offer expires: ...'`
- `:2173,2177,2180,2183` `<details>` technical block: `'Technical audit IDs & optimistic versions'`, `'Swap ...'`, `'Booking ... Orig Asg ...'`, `'Worker ... New Asg ... Pending apply ... Requested by ... Decided by ... Awaiting decision'`
- `:2256` `'Expires pending unconsumed QR grants atomically'`
- `:2301-2307` Apply result card: `'Applied Seat #... · New Assignment: ...'`, `'expiredQrGrantsCount=...'`
- `:2352,2357,2369` `'Booking UUID'`, `aria-label="Quick select booking"`, `'Quick-fill from loaded bookings…'`
- `:2395,2400,2412,2417` `'Original assignment UUID'`, `aria-label="Quick select assignment"`, `'Quick-fill from selected booking seats…'`, `'Seat #...'`
- `:2438,2443,2448` `'Worker UUID'`, `aria-label="Quick select replacement worker"`, `'Select roster worker…'`
- `:2470` `'Optional claim UUID'`
- `:2487` `'Optional standby pool UUID'`
- `:2658` `'Booking UUID'`
- `:2678` `'Target Agency user UUID'`
- `:2840-2846` Quote result card: `'Quote ... · Status: ... · Rate: ... · Headcount: ...'`, `'Booking: ...'`

### 2(b) `Rs.` / `INR` / `'wallet'` / `'top up'` Copy Leaks in `StandbyReplacementsPanel.tsx`

| Line(s) | Current Literal | Classification | Required Fix |
| :--- | :--- | :--- | :--- |
| `:10` | `Rs. 0 worker fee forever · No worker wallet · Direct bank DBT.` | Comment `Rs.` leak | `₹0 worker fee · No worker wallet · direct DBT.` |
| `:623` | `` return `INR ${inr.toFixed(2)}`; `` | Currency code fallback instead of `₹` | `` return `₹${inr.toFixed(2)}`; `` |
| `:707` | `trustBadge: 'Rs. 0 worker fee forever · No worker wallet · Direct bank DBT'` | **`Rs.` leak** (`en`) | `'₹0 worker fee · No worker wallet · direct DBT'` |
| `:708` | `trustSubtitle: '... preserved with Rs. 0 worker fee ...'` | **`Rs.` leak** (`en`) | Replace `'Rs. 0'` with `'₹0'` |
| `:777` | `workerFeeTag: 'Rs. 0 worker fee'` | **`Rs.` leak** (`en`) | `'₹0 worker fee'` |
| `:782` | `trustBadge: 'Rs. 0 worker fee forever · No worker wallet · Direct bank DBT'` | **`Rs.` leak + untranslated English** (`te`) | Translate cleanly to Telugu with `₹0` (no `Rs.` / `రూ.`) |
| `:783` | `trustSubtitle: '... రూ. 0 కార్మికుల రుసుము ...'` | Regional abbreviation `రూ.` instead of `₹0` (`te`) | Replace `'రూ. 0'` with `'₹0'` |
| `:852` | `workerFeeTag: 'Rs. 0 worker fee'` | **`Rs.` leak + untranslated English** (`te`) | `'₹0 కార్మికుల రుసుము'` |
| `:857` | `trustBadge: 'Rs. 0 worker fee forever · No worker wallet · Direct bank DBT'` | **`Rs.` leak + untranslated English** (`hi`) | `'₹0 कामगार शुल्क · कोई कामगार वॉलेट नहीं · सीधा बैंक DBT'` |
| `:927` | `workerFeeTag: 'Rs. 0 worker fee'` | **`Rs.` leak + untranslated English** (`hi`) | `'₹0 कामगार शुल्क'` |
| `:1017` | `` `Rs. ${swap.workerFeePaise} worker fee forever · No worker wallet · Direct bank DBT` `` | **`Rs.` leak + raw paise unit bug** | Read localized `STANDBY_REPLACEMENT_COPY[lang].trustBadge` (`₹0 worker fee · No worker wallet · direct DBT`) |

- **`'top up'` leaks:** 0 hits.
- **`'wallet'` note:** Only appears inside negated invariant phrasing (`'No worker wallet'` at `:10,707,782,857,1017`). Do **not** blindly strip `'No worker wallet'` (it states the zero-wallet guarantee), **but** verify any CI copy regex (`/\bwallet\b/i`) uses negative lookbehind/exclusion for `No worker wallet` / `zero worker wallet`.

### 2(c) Touch Targets (`min-h- < 44px`) in `StandbyReplacementsPanel.tsx`

- **1 violation found:**
  - `src/components/StandbyReplacementsPanel.tsx:2172`: `<summary className="cursor-pointer font-semibold text-[var(--ao-ink-soft)]">` inside `<details>` (`:2171-2186`) has no `min-h-11` class (`text-[11px]` collapses to ~16–20px clickable strip). Fix: add `min-h-11 flex items-center ao-focus rounded-[var(--ao-radius-sm)]` to `<summary>`, moving vertical container padding carefully so the disclosure trigger spans full `44px` height.
- **Verified passing controls:** Tabs (`:1862,1878,1892`), status filters (`:1945,1960`), quote route toggle buttons (`:2610,2622`), all `<input>`/`<select>` elements (`:2276,2353,2367,2396,2410,2439,2446,2471,2488,2511,2531,2549,2570,2659,2679,2702,2722,2740,2761,2786`), and all `<Button>` buttons (`src/ui/Button.tsx:61`) have `min-h-11`.

### Drop-in Diff Guidance (`src/components/StandbyReplacementsPanel.tsx`)

```diff
--- a/src/components/StandbyReplacementsPanel.tsx
+++ b/src/components/StandbyReplacementsPanel.tsx
@@ -620,7 +620,7 @@ export function formatInrFromPaiseCompact(paise: number, lang: SupportedLang = '
     }).format(inr);
   } catch {
-    return `INR ${inr.toFixed(2)}`;
+    return `₹${inr.toFixed(2)}`;
   }
 }
@@ -704,10 +704,10 @@ export const STANDBY_REPLACEMENT_COPY: Record<SupportedLang, StandbyReplacementC
   en: {
     title: 'Standby Pool, Atomic Swaps & Quotes',
     subtitle: 'Two-party replacement workflow with strict lock order, QR invalidation, and idempotent shift quotes.',
-    trustBadge: 'Rs. 0 worker fee forever · No worker wallet · Direct bank DBT',
-    trustSubtitle: 'Direct Bank Transfer (DBT) architectural commitment — original seat preserved with Rs. 0 worker fee (pilot sandbox; live bank payout rails disabled).',
+    trustBadge: '₹0 worker fee · No worker wallet · direct DBT',
+    trustSubtitle: 'Direct Bank Transfer (DBT) architectural commitment — original seat preserved with ₹0 worker fee (pilot sandbox; live bank payout rails disabled).',
@@ -774,14 +774,14 @@ export const STANDBY_REPLACEMENT_COPY: Record<SupportedLang, StandbyReplacementC
-    workerFeeTag: 'Rs. 0 worker fee',
+    workerFeeTag: '₹0 worker fee',
   },
   te: {
 ...
-    trustBadge: 'Rs. 0 worker fee forever · No worker wallet · Direct bank DBT',
-    trustSubtitle: 'నేరుగా బ్యాంక్ DBT ఆర్కిటెక్చర్ నిబద్ధత — అసలు సీటు మరియు రూ. 0 కార్మికుల రుసుము సంరక్షించబడతాయి (పైలట్ శాండ్‌బాక్స్; లైవ్ బ్యాంక్ చెల్లింపు రైళ్లు నిలిపివేయబడ్డాయి).',
+    trustBadge: '₹0 కార్మికుల రుసుము · కార్మికుల వాలెట్ లేదు · నేరుగా బ్యాంక్ DBT',
+    trustSubtitle: 'నేరుగా బ్యాంక్ DBT ఆర్కిటెక్చర్ నిబద్ధత — అసలు సీటు మరియు ₹0 కార్మికుల రుసుము సంరక్షించబడతాయి (పైలట్ శాండ్‌బాక్స్; లైవ్ బ్యాంక్ చెల్లింపు రైళ్లు నిలిపివేయబడ్డాయి).',
@@ -849,14 +849,14 @@ export const STANDBY_REPLACEMENT_COPY: Record<SupportedLang, StandbyReplacementC
-    workerFeeTag: 'Rs. 0 worker fee',
+    workerFeeTag: '₹0 కార్మికుల రుసుము',
   },
   hi: {
 ...
-    trustBadge: 'Rs. 0 worker fee forever · No worker wallet · Direct bank DBT',
+    trustBadge: '₹0 कामगार शुल्क · कोई कामगार वॉलेट नहीं · सीधा बैंक DBT',
@@ -924,7 +924,7 @@ export const STANDBY_REPLACEMENT_COPY: Record<SupportedLang, StandbyReplacementC
-    workerFeeTag: 'Rs. 0 worker fee',
+    workerFeeTag: '₹0 कामगार शुल्क',
   },
 };
@@ -1014,7 +1014,7 @@ export function formatSwapInspectorSummary(
     roleAndShiftLabel: `${rolePrefix} — ${titleText}${seatPart}`,
     shiftTimingLabel,
     venueLabel: `${venueMain}${zonePart}`,
-    compensationLabel: `Rs. ${swap.workerFeePaise} worker fee forever · No worker wallet · Direct bank DBT`,
+    compensationLabel: (STANDBY_REPLACEMENT_COPY[lang] ?? STANDBY_REPLACEMENT_COPY.en).trustBadge,
     expiresLabel: `${formatIsoTime(swap.expiresAt, lang)} IST`,
   };
 }
@@ -2169,8 +2169,8 @@ export function StandbyReplacementsPanel({
               </div>
 
-              <details className="rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-surface)] px-3 py-2 text-[11px]">
-                <summary className="cursor-pointer font-semibold text-[var(--ao-ink-soft)]">
-                  Technical audit IDs &amp; optimistic versions
+              <details className="rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-surface)] px-3 py-1 text-[11px]">
+                <summary className="ao-focus min-h-11 flex items-center cursor-pointer font-semibold text-[var(--ao-ink-soft)] rounded-[var(--ao-radius-sm)]">
+                  {copy.technicalAuditSummaryLabel}
                 </summary>
```

---

## Audit 3 — `src/components/WorkerTrustPanel.tsx` (715 lines)

### 3(a) Hardcoded English Missing `useI18n()` / `t()`

`WorkerTrustPanel.tsx:1-44` does **not** import or invoke `useI18n()`. All labels, tab names, form controls, feedback banners, TanStack table column headers, and empty/loading messages are hardcoded English.

| Area | Exact Line(s) | Hardcoded English String(s) |
| :--- | :--- | :--- |
| Imports & State | `:1-44`, `:81`, `:82` | No `useI18n()` import; default `sosZone = 'Main Banquet Hall - Zone A'`; `poshLocale` state hardcodes `'en' \| 'te' \| 'hi'` without defaulting from `lang` or supporting `'ta'` / `'kn'` |
| Mutation Toasts / Errors | `:197`, `:216`, `:239`, `:243` | `` `Grievance submitted (${...} · SLA ${...}Z).` ``, `` `SOS logged for "${...}". In an emergency, dial 112 immediately.` ``, `` `PoSH policy acknowledged (SHA-256 ${...}…).` ``, `'Unable to hash signature locally in this browser.'` |
| Grievance Columns | `:251,254,260,264,267,271` | `'Category'`, `'Severity'`, `'Status'`, `'Summary'`, `'SLA Due (UTC)'`, `'Rev'` |
| Incident Columns | `:278,279,282,286,289` | `'Ref'`, `'Category'`, `'Status'`, `'Summary'`, `'Logged'` |
| SOS Columns | `:299,302,308` | `'Coarse Zone'`, `'Status'`, `'Time (UTC)'` |
| PoSH Columns | `:318,319,322,329` | `'Policy'`, `'Locale'`, `'SHA-256 Digest'`, `'Signed At'` |
| Section Tabs & Header | `:338-343`, `:346`, `:354`, `:357`, `:372` | `'Passport'`, `'Payout Status'`, `'Grievances'`, `'Incidents'`, `'SOS Safety'`, `'PoSH Ack'`; external `TRUST_LIVE_BADGE`/`TRUST_OFFLINE_BADGE` (`:18-19`); `'Worker Trust & Safety'`; subtitle (`:357`); `aria-label="Worker trust sections"` |
| Passport Tab | `:411-412`, `:415`, `:421,425,429,433`, `:436-437`, `:442` | Auth/role errors, `'Loading live shift passport…'`, `'Active Shifts'`, `'Completed Shifts'`, `'Open Grievances'`, `'PoSH Ack'`, `` `Signed (${...})` `` / `'Pending'`, `'No passport records found.'` |
| Payout Tab | `:451`, `:454`, `:455`, `:459`, `:461`, `:477` | `'Read-only status mirror only — zero worker wallet or balance ledger is maintained here.'`, `'₹0 worker fee forever · No worker wallet · Direct bank DBT'`, `'Zero wallet balance'`, sign-in/loading/empty strings |
| Grievances Tab | `:488`, `:494-498`, `:502`, `:508-511`, `:516`, `:522`, `:532`, `:537`, `:543` | `'Category'`, raw enum `<option>` labels (`PAY_DELAY`, `SAFETY`, `MISCONDUCT`, `SHIFT_DISPUTE`, `OTHER`), `'Severity'`, `'LOW (7d SLA)'`..`'CRITICAL (4h SLA)'`, `'Summary (no phone, Aadhaar, PAN, or email)'`, placeholder, `'Submit Grievance'`, `ariaLabel="Worker grievances"`, empty strings |
| Incidents Tab | `:562`, `:565`, `:570`, `:576` | `'Safety & SOS Incident Queue (O-05) — Masked Incidents'`, `'Tenant-wide operator review queue for masked venue and safety incident reports.'`, `ariaLabel="Incident reports"`, empty strings |
| SOS Safety Tab | `:595`, `:598`, `:605`, `:613`, `:622`, `:628`, `:634` | `'Safety & SOS Incident Queue (O-05) — Append-Only SOS Signals'`, monitor subtitle, `'In a life-safety emergency, call 112 immediately...'`, `aria-label="Coarse venue zone"`, `'Trigger SOS Alert'`, `ariaLabel="SOS events"`, empty strings |
| PoSH Ack Tab | `:649`, `:653`, `:659-661`, `:669`, `:681`, `:689`, `:694`, `:700` | PoSH signature instructions, `'Language'`, `<option>` list (`en`, `te`, `hi` only), `aria-label="PoSH acknowledgement signature pad"`, `'Clear'`, `'Acknowledge Policy (Hash Only)'`, `ariaLabel="PoSH acknowledgements"`, empty strings |
| Delegated Child (`DataTableShell.tsx`) | `WorkerTrustPanel.tsx:536,569,627,693` → `DataTableShell.tsx:47,52,92,107,111,180,214,217` | `WorkerTrustPanel` renders `DataTableShell` for 4 tables; `DataTableShell.tsx` itself does not call `useI18n()` and hardcodes `'No records available.'`, `'Filter status'`, `'All'`, `'Refresh'`, `'Loading records…'`, `'Next Page'` |

### 3(b) `Rs.` / `'wallet'` / `'top up'` Copy Leaks in `WorkerTrustPanel.tsx`

- **`Rs.` leaks:** None (`₹0` is used at `:454`).
- **`'top up'` leaks:** None.
- **`'wallet'` mentions:**
  - `WorkerTrustPanel.tsx:451`: `'Read-only status mirror only — zero worker wallet or balance ledger is maintained here.'` (negated explanation; safe in intent once moved into `useI18n()` keys).
  - `WorkerTrustPanel.tsx:454`: `<ZeroFeeTrustShield compact label="₹0 worker fee forever · No worker wallet · Direct bank DBT" />` (should use `t('trust.zeroFeeStrip')` / `'₹0 worker fee · No worker wallet · direct DBT'`).
  - `WorkerTrustPanel.tsx:455`: `<StatusPill tone="success" label="Zero wallet balance" showDot={false} />` — **Replace this pill text.** Calling it `"Zero wallet balance"` reads like an empty stored-value wallet (`balance = 0`) rather than confirming **no wallet exists**. Replace with `"Direct DBT · ₹0 Fee"` (localized via `t()`).

### 3(c) Touch Targets (`min-h- < 44px`) in `WorkerTrustPanel.tsx`

- **Result: 0 violations.**
  - All 6 tab buttons (`:382`), 3 `<select>` dropdowns (`:492,506,657`), and 2 `<input>` fields (`:523,614`) explicitly declare `min-h-11` (`44px`).
  - All 4 `<Button>` actions (`:526,616,673,683`) inherit `min-h-11 min-w-11` from `src/ui/Button.tsx:61`.
  - Signature canvas (`:670`) uses `h-[140px]`.
  - `DataTableShell.tsx` interactive controls (`:90,108,148,215`) all declare `min-h-11`.

### Drop-in Diff Guidance (`src/components/WorkerTrustPanel.tsx`)

```diff
--- a/src/components/WorkerTrustPanel.tsx
+++ b/src/components/WorkerTrustPanel.tsx
@@ -13,6 +13,7 @@ import SignaturePad from 'signature_pad';
 import { AlertOctagon, CheckCircle2, FileWarning, Info, ShieldCheck, UserCheck } from 'lucide-react';
 import { DataTableShell } from './DataTableShell';
 import { usePilotOpsResource } from '../hooks/usePilotOpsResource';
+import { useI18n, type SupportedLang } from '../i18n';
 import type { ClientSessionUser } from '../domain/productApiClient';
 import { Button, StatusPill, SurfaceCard, ZeroFeeTrustShield, type StatusPillTone } from '../ui';
@@ -66,6 +67,7 @@ function TrustBadge({ value }: { value: string }) {
 }
 
 export function WorkerTrustPanel({ authToken, authUser }: WorkerTrustPanelProps) {
+  const { lang, t } = useI18n();
   const [activeTab, setActiveTab] = useState<TrustTab>('passport');
 ...
-  const [poshLocale, setPoshLocale] = useState<'en' | 'te' | 'hi'>('en');
+  const [poshLocale, setPoshLocale] = useState<SupportedLang>(lang);
@@ -335,12 +337,12 @@ export function WorkerTrustPanel({ authToken, authUser }: WorkerTrustPanelProps)
   const tabs: Array<{ id: TrustTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
-    { id: 'passport', label: 'Passport', icon: UserCheck },
-    { id: 'payout', label: 'Payout Status', icon: CheckCircle2 },
-    { id: 'grievances', label: 'Grievances', icon: FileWarning },
-    { id: 'incidents', label: 'Incidents', icon: Info },
-    { id: 'sos', label: 'SOS Safety', icon: AlertOctagon },
-    { id: 'posh', label: 'PoSH Ack', icon: ShieldCheck },
+    { id: 'passport', label: t('trust.tabs.passport'), icon: UserCheck },
+    { id: 'payout', label: t('trust.tabs.payout'), icon: CheckCircle2 },
+    { id: 'grievances', label: t('trust.tabs.grievances'), icon: FileWarning },
+    { id: 'incidents', label: t('trust.tabs.incidents'), icon: Info },
+    { id: 'sos', label: t('trust.tabs.sos'), icon: AlertOctagon },
+    { id: 'posh', label: t('trust.tabs.posh'), icon: ShieldCheck },
   ];
@@ -448,11 +450,11 @@ export function WorkerTrustPanel({ authToken, authUser }: WorkerTrustPanelProps)
           <div className="flex flex-wrap items-center justify-between gap-2">
             <p className="text-xs text-[var(--ao-ink-soft)]">
-              Read-only status mirror only — zero worker wallet or balance ledger is maintained here.
+              {t('trust.payout.mirrorNotice')}
             </p>
             <div className="flex flex-wrap items-center gap-2">
-              <ZeroFeeTrustShield compact label="₹0 worker fee forever · No worker wallet · Direct bank DBT" />
-              <StatusPill tone="success" label="Zero wallet balance" showDot={false} />
+              <ZeroFeeTrustShield compact label={t('trust.zeroFeeStrip')} />
+              <StatusPill tone="success" label={t('trust.payout.directDbtPill')} showDot={false} />
             </div>
           </div>
```

---

## Consolidated Remediation Order & Verification

1. **Fix `src/i18n/{en,te,hi}.ts` first** (`state.prepaid-exhausted-mid-flow.cta` -> remove `'wallet'` / `'Top up'` and add `appState.*` + `trust.*` keys; extend `SupportedLang` to `'en' | 'te' | 'hi' | 'ta' | 'kn'` per `docs/I18N_WALLET_AND_TA_KN_PARITY_SPEC.md`).
2. **Fix `src/components/StandbyReplacementsPanel.tsx` (`:623,707-708,777,782-783,852,857,927,1004-1019,2172`)**:
   - Eliminate all `Rs.` / `రూ.` / `INR ` literals and `swap.workerFeePaise` raw interpolation in `formatSwapInspectorSummary`.
   - Translate `:782,852,857,927` in `te`/`hi` dictionaries and move the remaining JSX/error strings into `STANDBY_REPLACEMENT_COPY`.
   - Add `min-h-11 flex items-center` to `<summary>` at `:2172`.
3. **Wire `useI18n()` into `src/components/AppStates.tsx` and `src/components/WorkerTrustPanel.tsx`** (plus `src/components/DataTableShell.tsx` defaults), replacing `'Top up before confirming new bookings.'` (`AppStates.tsx:421`) and `'Zero wallet balance'` (`WorkerTrustPanel.tsx:455`).
4. **Post-patch verification checks:**
   - Copy/touch grep gate on target files (expect zero `Rs.`, zero `top up`, zero `<summary>` without `min-h-11`):
     `grep -nE "Rs\.|top.?up" src/components/AppStates.tsx src/components/StandbyReplacementsPanel.tsx src/components/WorkerTrustPanel.tsx`
   - Run `npm run lint` and `npm run build` cleanly after edits.
