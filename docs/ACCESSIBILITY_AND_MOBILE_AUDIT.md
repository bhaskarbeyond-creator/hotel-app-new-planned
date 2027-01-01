# AtithiOps V4 — WCAG 2.1 AA Accessibility & `375px` Mobile Readiness Audit

> **Branch Caveat (`audit/v4-isolated-slices` vs `main`):** AI Studio 3 (/u/6) inspected `origin/main` (pre-Wave-C). Cross-check citations against `audit/v4-isolated-slices`.

## Inspected Workspace Snapshot
- **Branch / Commit**: `NO_GIT_BRANCH` / `NO_GIT_COMMIT` (unversioned `/app/applet` workspace snapshot; no `.git` metadata present).
- **Primary Audited Files (verified present)**:
  - `src/views/ProductShellView.tsx` (4,837 lines)
  - `src/components/AppStates.tsx` (495 lines)
  - `src/components/DataTableShell.tsx` (227 lines)
- **Directly Invoked Supporting UI Primitives & Tokens (verified present)**:
  - `src/ui/AppShellRail.tsx` (201 lines)
  - `src/ui/MobileBottomDock.tsx` (69 lines)
  - `src/ui/TopAppBar.tsx` (69 lines)
  - `src/ui/LanguageSelectorPill.tsx` (62 lines)
  - `src/ui/Button.tsx` (84 lines)
  - `src/ui/CommandPalette.tsx` (291 lines)
  - `ui-kit/tokens/web.css` (176 lines)
  - `src/index.css` (55 lines)
- **Honest Scope Note**: Lazy-loaded sub-panels (`src/components/waveC/*`, `QrCameraScannerPanel`, etc.) were not deep-audited line-by-line in this pass; every finding below is directly observed in the listed files.

---

## Executive Summary

| Audit Domain | P0 Blockers | P1 Issues | P2 Polish / Spec Gaps |
| :--- | :---: | :---: | :---: |
| Navigation Landmarks & `<nav aria-label>` | 1 | 3 | 1 |
| Labels, Focus Rings & Live Regions | 1 | 3 | 1 |
| Keyboard Traps & Modal Focus Management | 2 | 4 | 0 |
| `375px` Viewport & Horizontal Overflow | 2 | 3 | 1 |
| Touch Targets (`< 44px` / `< 48px`) | 0 | 2 | 2 |

---

## 1. Navigation Landmarks, `<nav aria-label>`, & Heading Hierarchy

### 1.1 Duplicate `aria-label` Across `<aside>` and Nested `<nav>` (`P1` — `SC 1.3.1` / `SC 2.4.1`)
- **Locations**: `src/views/ProductShellView.tsx:2844-2850` passing `ariaLabel="Live workspace navigation"` into `src/ui/AppShellRail.tsx:122-123` (`<aside aria-label={ariaLabel}>`) and `src/ui/AppShellRail.tsx:160` (`<nav aria-label={ariaLabel}>`).
- **Issue**: Both the outer `complementary` (`<aside>`) landmark and inner `navigation` (`<nav>`) landmark carry the identical accessible name `"Live workspace navigation"`. Screen-reader landmark lists announce two adjacent landmarks with the same name, making landmark navigation ambiguous.
- **Fix**: Give `<aside>` a distinct region/landmark name (e.g., `"Workspace sidebar"`) or omit `aria-label` on `<aside>` when `<nav aria-label="Live workspace navigation">` already names the primary rail navigation.

### 1.2 Missing `<main>` Landmark and Skip-to-Content Link (`P0` — `SC 2.4.1 Bypass Blocks`, `SC 1.3.1`)
- **Locations**:
  - `src/views/ProductShellView.tsx:2407` (root wrapper is a generic `<div>`, not semantic layout landmarks)
  - `src/views/ProductShellView.tsx:2652-2660` (unauthenticated & standalone container is `<div>`)
  - `src/views/ProductShellView.tsx:2877` (primary workspace content column is `<div className="flex-1 min-w-0 w-full ...">`, not `<main>`)
- **Issue**: Neither authenticated nor unauthenticated views render a `<main>` landmark or a visible-on-focus "Skip to main content" anchor. Keyboard-only users on desktop (21 `ADMIN` rail items at `ProductShellView.tsx:2022-2043`) must tab through the entire top bar, language selector, notification triggers, and full navigation rail before reaching workspace content.
- **Fix**: Add a skip link (`<a href="#main-content" className="sr-only focus:not-sr-only ao-focus ...">`) as the first focusable element inside the standalone shell and change the main workspace wrapper (`ProductShellView.tsx:2877` and unauthenticated login container `ProductShellView.tsx:2652`) to `<main id="main-content" tabIndex={-1}>`.

### 1.3 Zero Visible `<h1>` on Mobile (`< 768px`) `WORKER` Portal (`P1` — `SC 1.3.1`, `SC 2.4.6`)
- **Locations**:
  - `src/views/ProductShellView.tsx:2426-2479` (`worker-mobile-header`, visible below `md` only — contains `<span>AtithiOps</span>` at `L2433`, no `<h1>`)
  - `src/views/ProductShellView.tsx:2480-2589` (wraps `<TopAppBar>` — which renders the only `<h1>` at `src/ui/TopAppBar.tsx:50` — inside `className="hidden md:flex flex-col"`)
  - `src/views/ProductShellView.tsx:3461-3645` (`earnings`, `trust-kyc`, and `scan-qr` sections use `<p>` or `<h2>` at `L3600` / `L3629`, never `<h1>`)
- **Issue**: On a `375px` mobile viewport signed in as `WORKER`, `TopAppBar` is `display: none` (`hidden md:flex`), so the document contains **zero visible `<h1>` headings**. Heading hierarchy starts at `<h2>` or `<p>`.
- **Fix**: Render a real `<h1>` in the mobile header or view title for `WORKER` (or visually compact `<h1>` in `worker-mobile-header` / active mobile view title).

### 1.4 Inline `<nav>` Audit Summary (Verified Good vs Missing)
- **Verified Present**:
  - `src/ui/AppShellRail.tsx:160`: `<nav aria-label={ariaLabel}>` (distinct when `<aside>` duplicate is removed)
  - `src/ui/MobileBottomDock.tsx:31-32`: `<nav aria-label={ariaLabel}>` (receives `"Mobile live workspace navigation"` at `ProductShellView.tsx:4403`)
  - `src/views/ProductShellView.tsx:3062-3065`: `<nav aria-label="Event context quick jumps">`
- **Action-Group Semantics Gap (`P2`)**:
  - `src/views/ProductShellView.tsx:3304-3333` (`reports` sub-switcher): Uses a plain `<div>` with `aria-pressed` buttons (`6-Category Reports`, `Tally CSV Export`, `DPDP Export`) — functional with `aria-pressed`, though adding `role="group" aria-label="Reports views"` (or `tablist`/`tab` for view switching) clarifies the control group for screen readers.
- **Repeated `Refresh` / `Offline Queue` Controls (`P1`)**:
  - `ProductShellView.tsx:2507-2567` vs `2590-2648`: Desktop `TopAppBar` secondary actions (`hidden sm:flex`) and the mobile bar (`sm:hidden`) duplicate `cmd-palette-trigger`, `notifications-bell-trigger`, `active-sessions-trigger`, `LanguageSelectorPill`, and `StaleDataChip` safely by CSS media query (never both visible simultaneously), whereas `WORKER` sees `worker-mobile-header` (`md:hidden`) and `TopAppBar` (`hidden md:flex`) cleanly separated.

---

## 2. Missing Labels, Stripped Focus Rings & Live-Region Semantics

### 2.1 Thirty Raw Form Controls & Action Buttons Omit `.ao-focus` (`P0` — `SC 2.4.7 Focus Visible`, `SC 2.4.11`)
- **Token Root Cause**: `ui-kit/tokens/web.css:164-167` defines the canonical high-contrast focus ring only on `.ao-focus:focus-visible` (`outline: 2px solid var(--ao-focus-ring); outline-offset: 2px;`). `src/ui/Button.tsx:61`, `src/components/DataTableShell.tsx:90,108,148,215`, and interactive buttons in `src/components/AppStates.tsx:214,244,487` include `ao-focus`.
- **Violation List in `src/views/ProductShellView.tsx` (every control below omits `ao-focus`)**:
  1. `L3661-3665`: Bookings Refresh `<button>`
  2. `L3680-3686`: `#booking-search` `<input type="text">`
  3. `L3692-3696`: `#booking-status-filter` `<select>`
  4. `L3750-3758`: Booking list row selection `<button>`
  5. `L3774-3781`: `Load More Bookings` `<button>`
  6. `L3801-3809`: `#new-booking-title` `<input>`
  7. `L3816-3823`: `#new-booking-role` `<input>`
  8. `L3829-3838`: `#new-booking-headcount` `<input>`
  9. `L3846-3856`: `#new-booking-start` `<input type="datetime-local">`
  10. `L3862-3872`: `#new-booking-end` `<input type="datetime-local">`
  11. `L3883-3887`: `Create Booking` submit `<button>`
  12. `L3930-3936`: Booking status transition buttons (`→ OPEN`, `→ ALLOCATED`, etc.)
  13. `L3996-4004`: `#assign-seat-no` `<input>`
  14. `L4010-4015`: `#assign-worker-select` `<select>`
  15. `L4024-4029`: `Assign Seat` `<button>`
  16. `L4064-4079`: `Accept` and `Decline` assignment `<button>`s
  17. `L4084-4101`: `Mint CHECK_IN QR` and `Mint CHECK_OUT QR` `<button>`s
  18. `L4107-4114`: `Redeem {qr.purpose} QR` `<button>`
  19. `L4117-4123`: `Scan QR / Paste Token` `<button>`
  20. `L4176-4183`: `#report-notes` `<input>`
  21. `L4184-4188`: `Submit Report Revision` submit `<button>`
  22. `L4215-4230`: `Approve` and `Request Revision` `<button>`s
  23. `L4247-4254`: `#dispute-evidence` `<input>`
  24. `L4255-4260`: `Open Dispute` submit `<button>`
  25. `L4290-4298`: `#res-note-${d.id}` `<input>`
  26. `L4300-4315`: `Resolve` and `Reject` `<button>`s
- **Impact**: Keyboard focus relies strictly on default browser UA outlines, which often fail `3:1` non-text contrast (`SC 1.4.11`) against `--ao-petrol` (`#14454C`) / `--ao-ink` (`#132532`) solid fills and `--ao-tonal-soft` surfaces.
- **Fix**: Replace raw `<button>` elements with the shared `<Button>` primitive (`src/ui/Button.tsx`) or apply `ao-focus` in `@layer base` for `:focus-visible` across `button, input, select, summary, a[href]`.

### 2.2 Interactive Control Nested Inside `role="status"` Live Region (`P1` — `SC 4.1.3`)
- **Location**: `src/components/AppStates.tsx:191-219` (`StaleDataChip`) and `src/components/AppStates.tsx:231-249` (`SuccessToast`).
- **Issue**: Both components place an interactive `<button>` inside a `role="status"` container (`AppStates.tsx:192,209` and `232,241`). When `lastSyncedLabel` ticks or `toast` updates, screen readers can re-announce the button text alongside the status message, and in `StaleDataChip` the live region holds the terse text `"Synced"` while full timestamp context sits only in a hover `title` attribute (`AppStates.tsx:205`).
- **Fix**: Scope `role="status"` exclusively to the text status `<span>`, move the refresh/dismiss `<button>` into a sibling wrapper outside the live region, and avoid `title`-only timestamps (`sr-only` text for `lastSyncedLabel` next to `"Synced"`).

### 2.3 Table Cell Repurposed as `role="status"` (`P1` — `SC 1.3.1`)
- **Location**: `src/components/DataTableShell.tsx:174-182` (`<td colSpan={...} role="status">Loading records…</td>`).
- **Issue**: Overriding a `<td>` native `gridcell`/`cell` role with `role="status"` breaks table row/column announcements for screen readers during loading.
- **Fix**: Keep `<td role="cell">` (no `role` override) and nest `<div role="status" aria-live="polite">Loading records…</div>` inside the `<td>`.

### 2.4 Missing Explicit Label Association / Missing `aria-label` on `DataTableShell` Filter `<select>` vs Visible Label (`P2` — Verified Pattern)
- **Location**: `src/components/DataTableShell.tsx:84-99`.
- **Observation**: Wrapping `<label>` encloses both `<span>{filterLabel}</span>` and `<select aria-label={filterLabel}>` without `htmlFor`/`id`. While valid HTML implicit labeling, adding an explicit `React.useId()` (`htmlFor={filterId}` / `id={filterId}`) and removing redundant `aria-label` avoids double announcements in VoiceOver/NVDA.
- **Also Verified Good**: Form inputs in `ProductShellView.tsx:2321-2379` (login), `2740,2761` (OTP), `3676,3689,3798,3813,3826,3843,3859,3993,4007,4173,4244,4287` all have explicit `<label htmlFor=...>` or `aria-label`.

---

## 3. Keyboard Traps, Focus Management & Dialog Semantics

By contrast with `src/ui/CommandPalette.tsx:81-147`—which properly focuses its input on open, handles `Escape`, traps `Tab` / `Shift+Tab`, and restores focus to `previousFocusRef.current` on close—**all five other dialogs/drawers in `src/views/ProductShellView.tsx` fail WCAG `2.1.2`, `2.4.3`, and `4.1.2`**:

### 3.1 Mobile "More" Drawer Missing `aria-modal`, `Escape`, Backdrop Dismiss, Focus Move & Focus Trap (`P0` — `SC 2.4.3`, `SC 4.1.2`)
- **Location**: `src/views/ProductShellView.tsx:4332-4398` (`moreDrawerOpen && hasOverflowDockItems`).
- **Defects**:
  1. `role="dialog"` at `L4334` **omits `aria-modal="true"`**.
  2. No `onKeyDown` / `Escape` listener to close the drawer (`setMoreDrawerOpen(false)`).
  3. No backdrop overlay or outside-click dismiss (`sticky bottom-0` sits inline above `MobileBottomDock`).
  4. Opening the drawer via `__more__` (`ProductShellView.tsx:2251-2254`) neither moves focus into the drawer (`h2`/close button) nor traps `Tab` inside it nor restores focus to the `"More"` dock button on close.
  5. Header title uses `<span className="text-xs font-semibold ...">More Sections</span>` (`L4339`) instead of a heading (`<h2>`), with no `aria-labelledby`.

### 3.2 Idle Session Timeout Blocking Modal Has NO Focus Trap & Background Remains Keyboard-Reachable (`P0` — `SC 2.4.3 Focus Order`)
- **Location**: `src/views/ProductShellView.tsx:4768-4831` (`sessionSecondsRemaining !== null && sessionSecondsRemaining < 120`).
- **Defects**:
  1. Renders a fullscreen `fixed inset-0 z-50 bg-black/50` blocking modal with `role="dialog" aria-modal="true"`, yet implements **no focus move on mount**, **no `Tab`/`Shift+Tab` trap**, and **no `inert` / `aria-hidden` on background content**.
  2. A keyboard user actively filling out a form keeps tabbing into obscured controls behind the backdrop (`Tab` cycles through the whole page instead of `Sign Out` / `Refresh Timer` / `Sign In Again`), and when dismissed, focus is lost to `document.body`.
  3. **Z-Index Collision**: Toast container at `ProductShellView.tsx:2701` uses `z-50` instead of `var(--ao-z-toast)` (`80` in `ui-kit/tokens/web.css:111`), matching the modal backdrop `z-50` (`L4769`) so modals/drawers can cover or fight with live toasts.

### 3.3 Three Side Drawers Lack `Escape` Close, Focus Trap & Focus Restoration (`P1` — `SC 2.1.1`, `SC 2.4.3`)
- **Locations**:
  1. `Notifications` drawer: `src/views/ProductShellView.tsx:4569-4665` (`notifOpen`)
  2. `Active Sessions` drawer: `src/views/ProductShellView.tsx:4667-4711` (`sessionsDrawerOpen`)
  3. `Coming Soon` drawer: `src/views/ProductShellView.tsx:4713-4766` (`comingSoonDrawerOpen`)
- **Defects**: All three have `role="dialog" aria-modal="true"` and backdrop `onMouseDown` close, **but none bind an `Escape` key handler**, **none move focus to the drawer on open**, **none trap `Tab` within the drawer**, and **none return focus to the trigger button (`notifications-bell-trigger` / `active-sessions-trigger` / `rail-coming-soon-btn`) when closed**. Additionally, nested `<aside role="dialog">` inside a `<div className="fixed inset-0 ...">` mixes `complementary` tag semantics with `dialog` role.

### 3.4 `CommandPalette` Verified Compliant (Reference Pattern) (`PASS`)
- **Location**: `src/ui/CommandPalette.tsx:81-147`.
- **Verified Behavior**: Saves `document.activeElement`, focuses search input (`L89`), closes on `Escape` (`L103-105`), traps `Tab` / `Shift+Tab` inside dialog (`L107-125`), and restores focus on cleanup (`L92-96`). One minor polish item (`P2`): `CommandPalette.tsx:167` (`role="dialog"`) could add `aria-modal="true"` explicitly for strict AT parity.

---

## 4. `375px` Mobile Viewport & Horizontal Overflow Audit

Width budget at `375px`: `ProductShellView.tsx:2877` applies `px-3 py-3` (`24px` horizontal padding → `351px` inner width). Cards at `L3655` / `L3791` / `L3912` / `L3982` apply `p-4` (`32px`) or `p-5` (`40px`), leaving only **`311px–319px`** of usable content width inside cards on `375px` viewports.

### 4.1 `grid-cols-2` Dual `datetime-local` Inputs Overflow at `375px` (`P0` — `SC 1.4.10 Reflow`)
- **Location**: `src/views/ProductShellView.tsx:3841-3874` (`#new-booking-start` & `#new-booking-end`).
- **Issue**: Uses un-prefixed `grid grid-cols-2 gap-2` inside a `p-4` card (`319px` available → `155.5px` per column). Native `<input type="datetime-local">` date+time+calendar-picker widgets in Chromium/iOS WebKit carry an intrinsic minimum width around `175px–195px` and neither column has `min-w-0`. On `375px`, the two inputs either force horizontal page overflow or clip the right-side clock/picker controls.
- **Sibling Defect**: `src/views/ProductShellView.tsx:3811-3840` (`Role Code` + `Headcount`) also uses `grid grid-cols-2 gap-2` without `min-w-0` (`grid-cols-1 sm:grid-cols-2` is safer for Telugu/Hindi labels and narrow fonts).
- **Fix**: Change `L3841` (and `L3811`) to `grid-cols-1 sm:grid-cols-2` and add `min-w-0` to grid children.

### 4.2 Booking Search + Status Filter Flex Row Crushes/Overflows on `375px` (`P0` — `SC 1.4.10 Reflow`)
- **Location**: `src/views/ProductShellView.tsx:3674-3706`.
- **Issue**: `<div className="flex gap-2">` (no `flex-col sm:flex-row` or `flex-wrap`) puts `<div className="relative flex-1">` (**missing `min-w-0`**) alongside `<select id="booking-status-filter">` (**missing `max-w-full` / `min-w-0`**) containing `t('action.filterAll')` + `RECONCILING` + `IN_PROGRESS`. With localized `te`/`hi` labels or long options, `<select>` steals ~140–170px and `flex-1` without `min-w-0` refuses to shrink below input intrinsic width (`~170px`), overflowing the `319px` card width.
- **Fix**: Use `flex flex-col sm:flex-row gap-2`, add `min-w-0` on the search wrapper (`L3675`), and apply `w-full sm:w-auto` on `#booking-status-filter`.

### 4.3 Unwrapped Flex Rows with Arbitrary Strings (`Reports`, `Disputes`, `Toast`, `Booking Header`) (`P1` — `SC 1.4.10`)
- **Locations**:
  - `src/views/ProductShellView.tsx:4200-4207`: Report revision header `flex items-center justify-between gap-2` lacks `flex-wrap` and `min-w-0 break-words` on `Rev #{r.revisionNo} — {r.notes}` (`L4201`), while badge `L4204` lacks `shrink-0`.
  - `src/views/ProductShellView.tsx:4270-4277`: Dispute item header `flex items-center justify-between gap-2` lacks `flex-wrap` and `min-w-0 break-words` on `{d.evidenceNote}` (`L4271`), while badge `L4274` lacks `shrink-0`.
  - `src/components/AppStates.tsx:238`: `SuccessToast` uses `<span className="truncate">{message}</span>`, truncating multi-word error/confirmation feedback to a single clipped line at `375px` (`ProductShellView.tsx:2701` `max-w-sm` = `384px` fits at `375px` via `w-full`, but hides wrapped confirmation text).
  - `src/views/ProductShellView.tsx:4349`: Mobile "More" drawer uses `grid-cols-2 gap-2`; safe visually via `truncate` (`L4364`), **but** long Telugu/Hindi navigation labels truncate without tooltips (`title`) or wrapping fallback.

### 4.4 `DataTableShell` Horizontal Scroll Container Lacks Keyboard Focus (`P1` — `SC 2.1.1 Keyboard`)
- **Location**: `src/components/DataTableShell.tsx:127-128` (`<div className="overflow-x-auto"><table ...>`) and `DataTableShell.tsx:86` (`<select>` filter).
- **Issues**:
  1. Wide operational tables scroll horizontally on `375px` inside `<div className="overflow-x-auto">`, which has no `tabIndex={0}`, `role="region"`, or `aria-label={ariaLabel}` — keyboard-only users cannot focus the scroll container to scroll right/left with arrow keys.
  2. `<label className="inline-flex items-center gap-2">` at `DataTableShell.tsx:84-99` does not wrap cleanly or constrain `<select>` (`max-w-full`), risking overflow on `375px` if `filterLabel` or option labels are long in Telugu/Hindi.

### 4.5 Login Card & Non-Worker Mobile Bar Check (`P2` — Verified Mostly Safe, 1 Tight Fit)
- **Location**: `src/views/ProductShellView.tsx:2591-2647` (non-worker `sm:hidden` utility bar).
- **Observation**: Uses `flex-wrap`, so at `375px` the 3 icon buttons (`44px`), `LanguageSelectorPill` (`~138px`), and `StaleDataChip` wrap safely onto a second line without overflow—though the wrap happens nearly every time on `375px` (`44*3 + 138 + ~125 > 343px`), adding vertical header height (`~104px` + `TopAppBar`).

---

## 5. Interactive Touch Target Size Audit (`< 44px` / `< 48px`)

Token baseline in `ui-kit/tokens/web.css:97,100`:
- `--ao-touch-min: 44px` (`min-h-11` / `min-w-11` in Tailwind = `2.75rem` = `44px`)
- `--ao-safe-android-nav: 48px` (`min-h-12` / `min-w-12` = `3rem` = `48px`, Android Material minimum)

### 5.1 Targets Failing `44 × 44px` Minimum Dimension (`P1` — `SC 2.5.5` / `SC 2.5.8`)
1. **Sortable Table Header Buttons Missing `min-w-11` (`< 44px` width)**:
   - `src/components/DataTableShell.tsx:148`: `className="ao-focus min-h-11 inline-flex items-center gap-1 ..."` guarantees `44px` height **only**; short headers like `#`, `ID`, or `Age` are `< 44px` wide. Fix: add `min-w-11`.
2. **`StaleDataChip` Pill Visual/Hit-Area Geometry Overlap (`44px` inside rounded pill)**:
   - `src/components/AppStates.tsx:193-218`: Outer status pill (`px-2.5 py-1`) is ~28–30px visually until its inline refresh `<button className="... min-h-11 min-w-11 ...">` expands the pill asymmetrically on the right (`L214`), and at `L193` it sits tightly beside `LanguageSelectorPill` (`ProductShellView.tsx:2630-2645`) with `gap-2` (`8px`). Keep `min-h-11 min-w-11` and give the status chip consistent pill padding or detach the refresh button cleanly.
3. **Inline Text Links Inside Mobile/Footer Without Width Padding**:
   - `src/views/ProductShellView.tsx:4423`: `Engineering Workbench → /dev` has `min-h-11 px-1` (wide enough via label text, though `px-2.5` provides safer edge affordance).
   - `src/views/ProductShellView.tsx:2804`: `← Back to home` has `min-h-11 px-1` (safe width via label, `px-2` recommended).

### 5.2 All Primary Mobile Interactive Targets Are `44px` (`min-h-11`), Falling `4px` Short of the `48px` Material/Android Spec (`--ao-safe-android-nav: 48px`) (`P2`)
Across the mobile shell (`375px`), touch targets enforce `min-h-11` (`44px`) rather than `min-h-12` (`48px`), creating mis-tap risk for field crew (`WORKER` / `AGENCY`) in banquet halls:
- **Bottom Navigation Dock (`src/ui/MobileBottomDock.tsx:46`)**: `min-h-11 min-w-11` (`44px`), placed flush at the bottom of `375px` Android screens where gesture/nav bars sit (`--ao-safe-android-nav: 48px`).
- **Shared `<Button>` Primitive (`src/ui/Button.tsx:61`)**: `min-h-11 min-w-11` (`44px`).
- **Mobile Header Icon Triggers (`src/views/ProductShellView.tsx:2459,2473,2599,2610,2624`)**: `min-h-11 min-w-11` (`44px`) with `gap-1.5` (`6px`) between `worker-mobile-bell` (`L2459`) and `worker-mobile-sessions` (`L2473`) — `< 8px` target separation (`--ao-space-2`).
- **`LanguageSelectorPill` Segment Buttons (`src/ui/LanguageSelectorPill.tsx:49`)**: `min-h-11 min-w-11` (`44px`) with only `gap-0.5` (`2px`) between `EN`, `తె`, `हि`.
- **QR Mint/Redeem/Scan Action Cluster (`src/views/ProductShellView.tsx:4068,4076,4088,4097,4111,4122`)**: All `min-h-11` (`44px`) stacked/wrapped with `gap-2` (`8px`).
- **`DataTableShell` Filter `<select>`, Refresh, & `Next Page` (`src/components/DataTableShell.tsx:90,108,215`)**: `min-h-11` (`44px`).
- **Drawer Close `[X]` Buttons (`src/views/ProductShellView.tsx:4344,4605,4693,4739`)**: `min-h-11 min-w-11` (`44px`); in `Notifications` (`L4591-4608`), Refresh and Close sit only `gap-1` (`4px`) apart.

---

## 6. Prioritized Remediation Plan (`P0 → P2`)

| Priority | File & Lines | Defect Summary | Recommended Fix |
| :--- | :--- | :--- | :--- |
| **P0** | `src/views/ProductShellView.tsx:2407,2652,2877` | Missing `<main>` landmark and skip-to-content link | Add skip link (`#main-content`) and convert primary content wrapper to `<main id="main-content" tabIndex={-1}>` |
| **P0** | `src/views/ProductShellView.tsx:3661..4315` (30 controls) | Raw `<button>`, `<input>`, `<select>` omit `.ao-focus` | Use `<Button>` primitive or add `ao-focus` / global `:focus-visible` rule matching `--ao-focus-ring` |
| **P0** | `src/views/ProductShellView.tsx:4332-4398` | Mobile "More" drawer lacks `aria-modal`, `Escape`, focus move, focus trap, focus restore | Extract shared `AccessibleDialog` hook/wrapper (matching `CommandPalette.tsx:81-147`) + `aria-modal="true"` + backdrop |
| **P0** | `src/views/ProductShellView.tsx:4768-4831,2701` | Idle timeout modal lacks focus trap/move + toast collides on `z-50` | Trap focus inside `idle-timeout-modal`, mark background `inert`, move toast to `z-[var(--ao-z-toast)]` (`80`) |
| **P0** | `src/views/ProductShellView.tsx:3811-3874` | `grid-cols-2` `datetime-local` inputs overflow `375px` card (`~155px`/col) | Switch `L3811` & `L3841` to `grid-cols-1 sm:grid-cols-2` with `min-w-0` |
| **P0** | `src/views/ProductShellView.tsx:3674-3706` | Booking search (`flex-1` without `min-w-0`) + filter `<select>` crowd/overflow `375px` | Switch `L3674` to `flex flex-col sm:flex-row gap-2` + `min-w-0` |
| **P1** | `src/ui/AppShellRail.tsx:122,160` + `ProductShellView.tsx:2849` | Duplicate `aria-label="Live workspace navigation"` on `<aside>` & `<nav>` | Label `<aside>` differently (or drop `<aside aria-label>`) and keep `<nav aria-label="Live workspace navigation">` |
| **P1** | `src/views/ProductShellView.tsx:4569-4766` | Notifications, Active Sessions, and Coming Soon drawers lack `Escape` close & focus trap/restore | Apply shared dialog keyboard/focus management (`Escape`, `Tab` wrap, return focus to trigger) |
| **P1** | `src/views/ProductShellView.tsx:2426-2480` + `TopAppBar.tsx:50` | `WORKER` mobile (`< 768px`) hides `TopAppBar` and has zero visible `<h1>` | Render `<h1>` in `worker-mobile-header` or active mobile screen header |
| **P1** | `src/components/AppStates.tsx:191-249` | Interactive buttons nested inside `role="status"` in `StaleDataChip` & `SuccessToast` + clipped toast text | Separate status live region from action buttons; allow toast message wrapping (`break-words`) on `375px` |
| **P1** | `src/components/DataTableShell.tsx:127-148,177` | `overflow-x-auto` wrapper lacks `tabIndex={0}`, sort buttons lack `min-w-11`, `<td>` uses `role="status"` | Add `tabIndex={0}` + `role="region"` + `aria-label` on scroll wrapper; add `min-w-11` on sort buttons; nest `<div role="status">` inside `<td>` |
| **P1** | `src/views/ProductShellView.tsx:4200-4207,4270-4277` | Unwrapped report/dispute header flex rows without `min-w-0`/`break-words` | Add `flex-wrap`, `min-w-0 break-words` on note text, and `shrink-0` on status badges |
| **P2** | `MobileBottomDock.tsx:46`, `Button.tsx:61`, `ProductShellView.tsx:2459,2473,4597,4605` | Mobile touch targets stop at `44px` (`min-h-11`, `< 48px` `--ao-safe-android-nav`) with `4px–6px` icon gaps | Bump primary mobile dock/header targets to `min-h-12 min-w-12` (`48px`) below `sm` and increase icon gap to `gap-2` (`8px`) |
| **P2** | `DataTableShell.tsx:84-99`, `CommandPalette.tsx:167`, `ProductShellView.tsx:3304` | Implicit `<label>` wrapping `<select>`, missing `aria-modal="true"` on palette, ungrouped report switcher | Wire `useId()` `htmlFor`/`id` on `DataTableShell` select; add `aria-modal="true"` on `CommandPalette`; add `role="group"` on report switcher |
