# AtithiOps V4 — Field UX, `375px` Mobile & Offline Failure Audit

> **Branch Caveat (`audit/v4-isolated-slices` vs `main`):** AI Studio 3 (/u/6) inspected `origin/main` (pre-Wave-C). Cross-check citations against `audit/v4-isolated-slices`.

## Inspected Workspace Snapshot
- **Branch / Commit**: `NO_GIT_BRANCH` / `NO_GIT_COMMIT` (unversioned `/app/applet` workspace snapshot; no `.git` metadata exists).
- **Primary Audited Files (verified present)**:
  - `src/views/ProductShellView.tsx` (4,837 lines)
  - `src/components/QrCameraScannerPanel.tsx` (311 lines)
  - `src/components/SupervisorSignOffPad.tsx` (526 lines)
- **Directly Coupled Supporting Modules Verified in Workspace**:
  - `src/components/OfflineQrTokenCard.tsx` (266 lines — rendered by `ProductShellView.tsx:4132`)
  - `src/domain/offlineActionQueue.ts` (611 lines — imported by `ProductShellView.tsx:54`)
  - `src/components/WorkerMyShiftPanel.tsx` (545 lines — rendered by `ProductShellView.tsx:3443`)
  - `src/ui/AppShellRail.tsx` (201 lines), `src/ui/MobileBottomDock.tsx` (69 lines), `src/ui/TopAppBar.tsx` (69 lines), `src/ui/CommandPalette.tsx` (291 lines), `ui-kit/tokens/web.css` (176 lines).

---

## Executive Summary

| Category | P0 Blockers | P1 Issues | P2 Polish |
| :--- | :---: | :---: | :---: |
| `375px` Mobile Layout & Touch Traps | 3 | 3 | 1 |
| Camera QR & Signature Offline / Failure States | 3 | 4 | 1 |
| Keyboard Focus Traps & Dialog Management | 2 | 3 | 1 |
| Landmarks & `aria-label` Semantics | 1 | 3 | 1 |

---

## 1. Mobile `375px` Layout & Reflow Traps

On a `375px` phone screen (`--ao-bp-xs`), `ProductShellView.tsx:2877` uses `px-3 py-3` (`24px` horizontal padding → `351px` column width). Standard cards (`p-4` = `32px`, `p-5` = `40px`) leave `311px–319px`; nested seat-assignment + QR cards (`L3982, L4049`, `OfflineQrTokenCard.tsx:140`) strip another `52px` (`p-3` + `p-3.5` + borders), leaving only **`253px–259px`**.

### 1.1 Un-Prefixed `grid-cols-2` `datetime-local` Inputs Overflow at `375px` (`P0`)
- **Locations**: `src/views/ProductShellView.tsx:3841-3874` (`#new-booking-start`, `#new-booking-end`) and `src/views/ProductShellView.tsx:3811-3840` (`#new-booking-role`, `#new-booking-headcount`).
- **Trap**: Both rows use `grid grid-cols-2 gap-2` with no `sm:` breakpoint and no `min-w-0` on grid children (`319px` card → `155.5px`/column). Native `<input type="datetime-local">` date+time+icon controls have intrinsic minimum widths of `175px–195px` in mobile Chromium/WebKit, forcing horizontal overflow or clipping the clock picker at `375px`.
- **Fix**: Switch `L3811` and `L3841` to `grid-cols-1 sm:grid-cols-2` with `min-w-0`.

### 1.2 Non-Wrapping Booking Search + Status Filter Flex Row Crushes on `375px` (`P0`)
- **Location**: `src/views/ProductShellView.tsx:3674-3706`.
- **Trap**: `<div className="flex gap-2">` places `<div className="relative flex-1">` (**no `min-w-0`**) next to `<select id="booking-status-filter">` (**no `max-w-full`**). Under Telugu/Hindi strings (`t('action.filterAll')`) or `RECONCILING` status width, `<select>` + unshrunk `flex-1` exceed `319px` and push right off the card edge.
- **Fix**: Use `flex flex-col sm:flex-row gap-2`, add `min-w-0` to the search wrapper (`L3675`), and set `w-full sm:w-auto` on `<select>` (`L3696`).

### 1.3 Mobile "More" Drawer Sticky Height Trap & `2-Col` Telugu/Hindi Clipping (`P0`)
- **Location**: `src/views/ProductShellView.tsx:4331-4405` (`moreDrawerOpen`).
- **Trap**: Instead of a `fixed inset-0` sheet/modal with backdrop scroll lock, `moreDrawerOpen` renders inline inside `<div className="lg:hidden sticky bottom-0 z-[var(--ao-z-header)] w-full">`. Expanding "Coming Soon" (`<details>` at `L4370-4395` with `max-h-48`) stacks on top of the overflow grid (`L4349`) + `MobileBottomDock` (`L4399`), consuming `> 55%` of mobile viewport height while background content continues scrolling underneath. Overflow buttons at `L4349` use `grid-cols-2 gap-2` (`~167px`/button at `375px`) with `.truncate` (`L4364`), silently clipping localized `BUYER`/`AGENCY`/`ADMIN` destination names with no `title` tooltip.

### 1.4 Signature Canvas Full-Width `touch-none` Scroll Trap (`P1`)
- **Location**: `src/components/SupervisorSignOffPad.tsx:412-426` (`<canvas className="block h-40 w-full touch-none">`).
- **Trap**: `touch-action: none` spans 100% of the mobile column (`h-40` = `160px` tall) edge-to-edge inside a vertical scroll view (`ProductShellView.tsx:3944-3979`). Swiping anywhere across the card to scroll down the `BUYER` detail page starts an unintended pen stroke instead of scrolling the page; only the outer `p-5`/`p-4` margins remain scrollable.
- **Fix**: Add explicit inner padding / scroll margin or clear visual "Draw inside box" cue + keep typed attestation toggle prominent above/near the pad on `< 640px`.

### 1.5 Unwrapped Note Headers & `220px` Fixed QR Width Budget (`P1`)
- **Report & Dispute Item Headers**: `src/views/ProductShellView.tsx:4200-4207` and `L4270-4277` use `flex items-center justify-between gap-2` without `flex-wrap`, `min-w-0 break-words` on note spans (`L4201`, `L4271`), or `shrink-0` on badges (`L4204`, `L4274`). Long unbroken IDs/URLs push past `375px`.
- **Nested QR Card Tight Fit**: `src/components/OfflineQrTokenCard.tsx:198-209` renders a fixed `size={220}` `<QRCodeSVG>` inside `p-2 border-2` (`240px` width) inside stacked `p-5` + `p-3` + `p-3.5` cards (`253px` usable at `375px`), leaving only `~13px` horizontal slack before overflowing. Making QR sizing responsive (`max-w-full h-auto` or `size={196}` below `sm`) prevents horizontal squeeze.
- **Worker Mobile `<header>` Dual Utility Strip (`ProductShellView.tsx:2590-2648`)**: For `BUYER`/`AGENCY`/`ADMIN` on `375px`, 3 icon triggers + `LanguageSelectorPill` + `StaleDataChip` always wrap onto two rows inside a `border-b` bar, pushing shift content down below the fold.

### 1.6 Mobile Touch Targets Under `48px` Android Material Baseline (`P2`)
- **Locations**: `src/ui/MobileBottomDock.tsx:46`, `src/views/ProductShellView.tsx:2459,2473,2599,2610,2624,4068-4122,4344,4605`, `src/components/QrCameraScannerPanel.tsx:212` (`select`), `src/components/SupervisorSignOffPad.tsx:445,450`.
- **Finding**: Controls consistently enforce `min-h-11` (`44px`, matching `--ao-touch-min`), passing `44px` iOS HIG, **but** stop `4px` short of `--ao-safe-android-nav: 48px` (`ui-kit/tokens/web.css:100`) and pair adjacent header buttons (`worker-mobile-bell` / `worker-mobile-sessions` at `ProductShellView.tsx:2437,2459,2473`) with `gap-1.5` (`6px`) or `gap-1` (`4px` at `L4591`).

---

## 2. Camera (`QrCameraScannerPanel`) & Signature (`SupervisorSignOffPad`) Offline & Failure States

### 2.1 `WORKER` Cannot Open Camera QR Scanner Until Booking Detail Is Explicitly Loaded — Failing Cold / Offline (`P0`)
- **Locations**:
  - `src/views/ProductShellView.tsx:1269` (`handleLogin` calls `loadBookings(...)`, never `loadBookingDetail(...)`)
  - `src/views/ProductShellView.tsx:1078-1112` (`loadBookings` never pre-selects `selectedId` or loads `detail`)
  - `src/views/ProductShellView.tsx:3455-3456` (`my-shift` passes `hasActiveAssignment={Boolean(detail?.assignments[0])}` and `onScanQrClick={detail?.assignments[0] ? ... : undefined}`)
  - `src/views/ProductShellView.tsx:3596-3645` (`scan-qr` mounts `LazyQrCameraScannerPanel` ONLY when `detail?.assignments[0]` is truthy; otherwise renders `"No active shift assigned yet"` at `L3620-3644`).
- **Field Failure**: When a `WORKER` logs in and navigates via the bottom dock directly to `My Shift` (`L3441`) or `Scan QR` (`L3596`), `detail` is `null`! If the worker enters a low-signal/offline banquet hall (`!online`) before fetching a specific booking detail page, **`LazyQrCameraScannerPanel` is completely inaccessible (`L3620`)**, AND `handleRedeemSignedToken` (`L1524`: `if (!selectedId || !user) return;`) refuses to enqueue offline scans without `selectedId`!
- **Fix**: Persist or preload the worker's active assignment from `/api/v1/bookings` (or allow offline-first `QrCameraScannerPanel` to extract `assignmentId` directly from the scanned `v3.<tenant>.<venue>.<assignment>...` token via `parseV3GateTokenStructure` without requiring prior `detail` fetch).

### 2.2 `SupervisorSignOffPad` Captures Never Persist to Server or Offline Sync Queue — Silent Volatile Memory Loss (`P0`)
- **Locations**:
  - `src/components/SupervisorSignOffPad.tsx:61-62` (disclaimer explicitly warns: *"caller must bind to authenticated session & server timestamp on submit"*)
  - `src/views/ProductShellView.tsx:424-425, 3944-3979` (`onCapture` at `L3971-3974` only writes `setLastSignOff(capture)` in React state and fires a 4-second auto-dismissing toast at `L653-659, L3973`).
- **Field Failure**:
  1. Captured PNG signatures (`DRAWN_CANVAS`) and typed attestations (`TYPED_ATTESTATION`) are **never submitted to any `/api/v1/*` backend endpoint** and **never bound to report approval or shift sign-off** (`handleReviewReport` at `L1771-1802` ignores `lastSignOff`).
  2. When offline (`!online`), `ProductShellView.tsx:3968-3974` does **not disable** the pad or warn about offline status (`disabled={actionBusy}` only), and **never writes captures to IndexedDB (`offlineActionQueue`)**. Switching bookings (`detail` change), refreshing the tab, or letting the 120s idle timer expire (`L4768`) **silently destroys the supervisor's signature**.
  3. On session timeout/clear (`clearSession` at `L807-867`), `lastSignOff` and `showSignOffPad` are **not cleared** (only `handleLogin` clears them at `L1262-1263`).

### 2.3 Hard Failure in `SupervisorSignOffPad` When `crypto.subtle` Is Unavailable (LAN HTTP / Android WebView) (`P0`)
- **Location**: `src/components/SupervisorSignOffPad.tsx:115-123` (`computeSha256Hex`) called at `L335` (`handleCaptureDrawn`) and `L366` (`handleCaptureTyped`).
- **Failure**: Throws `WEB_CRYPTO_UNAVAILABLE` whenever `globalThis.crypto?.subtle` is undefined (which happens on non-HTTPS LAN IPs `http://192.168.x.x` in field testing or restricted WebViews). Both drawn signature AND typed fallback attestation catch the error and display `labels.hashError` (`L348, L379`), leaving the supervisor with **zero path to complete sign-off**!

### 2.4 Offline QR Queue Expiry & Paper Backup Code Mismatch (`P1`)
- **5-Min Token Expiry Outlasts Offline Basements**: `ProductShellView.tsx:1492` mints gate QRs with `ttlMs = 5 * 60 * 1000` (and `src/domain/offlineActionQueue.ts:33,294-296` rejects/quarantines records once `tokenExpMs <= nowMs`). If a basement venue stays offline for >5 minutes, valid gate scans transition to `expiredOfflineActions` (`ProductShellView.tsx:2972-2996`: *"cannot be synced — discard and mint fresh QR"*) before connectivity returns.
- **6-Char Paper Backup Code Unusable in Manual Paste Box**: `src/components/OfflineQrTokenCard.tsx:33-41, 218-223` prominently displays a 6-character code (e.g. `K7M-4PR`) with `"Copy Backup Code"`. Pasting that 6-character code into `QrCameraScannerPanel.tsx:291-298` (`#qr-manual-token-${assignmentId}`) fails locally when offline (`offlineActionQueue.ts:141-145` requires full 8-segment `v3.*` tokens) or 400/401s online, and neither UI warns operators that `K7M-4PR` is for paper register logging rather than token redemption.

### 2.5 `QrCameraScannerPanel` Camera Error, Stream & Offline Sync Visibility Gaps (`P1`)
- **Locations & Gaps**:
  1. **Raw Exception Messages Without Permission Recovery Steps (`QrCameraScannerPanel.tsx:129-133`)**: Displays raw `err.message` (e.g., `"Permission denied"`) without explaining how to grant camera permission in mobile Chrome/Safari or pointing clearly to manual token entry when camera hardware fails in insecure contexts.
  2. **Global Error Banner Above `375px` Fold (`ProductShellView.tsx:1545-1550, 2705`)**: When IndexedDB fails (`OFFLINE_QUEUE_ERROR`) or `handleRedeemSignedToken` hits a server error (`400`/`401`/`409`), `setApiError` renders at `ProductShellView.tsx:2705` (top of page) while the operator stays scrolled down inside `QrCameraScannerPanel` (`L3596` or `L4146`), giving **no inline error feedback** inside the scanner card itself!
  3. **Inconsistent Close Callback on Standalone `scan-qr` (`ProductShellView.tsx:1541, 1566` vs `3613`)**: `handleRedeemSignedToken` calls `setActiveScannerAssignmentId(null)`, which closes the inline booking-detail scanner (`L4140`), **but does NOT close/exit standalone `WORKER` `scan-qr` view** (`L3596` stays mounted on screen after queueing offline).
  4. **Hidden Unlabeled `<video>` & No Decode Timeout Guidance (`QrCameraScannerPanel.tsx:260-265`)**: `<video ref={videoRef} muted playsInline>` lacks an `aria-label` (e.g. `"Live QR camera viewfinder"`) and remains `display: none` (`hidden`) until `cameraActive === true`, offering no guidance if autofocus hangs on low-light venue gates.
  5. **Clipboard Permission Failure on Offline Card (`OfflineQrTokenCard.tsx:123-134, 242-250`)**: Good: `copyBackupCodeSafely` avoids faking copy success and renders `role="alert"` on failure (`L244`) — wait-free manual `select-all` (`L220`) works cleanly. Minor polish (`P2`): `setTimeout` (`L130`) is not cleared on unmount.

### 2.6 `Canvas` DPR / Stroke Scaling Edge Case (`P2`)
- **Location**: `src/components/SupervisorSignOffPad.tsx:186-223, 286-299`.
- **Observation**: Properly keeps `<canvas>` mounted via `hidden` (`L417`), skips resize when `rawWidth <= 0` (`L194`), scales strokes proportionally (`L207-209`), and re-arms `matchMedia` DPR listeners (`L292-298`). Good hardening; note `lastSizeRef.current.height` is hardcoded to `160` (`L197`), which assumes `h-40` CSS class (`L423`) is never overridden.

---

## 3. Keyboard Focus Traps & Modal / Drawer Semantics

Only `src/ui/CommandPalette.tsx:81-147` implements full dialog keyboard management (initial focus, `Escape`, `Tab`/`Shift+Tab` wrap trap, and trigger focus restoration). **Every other overlay in `ProductShellView.tsx` has keyboard/focus gaps:**

### 3.1 Mobile "More" Drawer Missing `aria-modal`, `Escape`, Backdrop & Focus Trap (`P0`)
- **Location**: `src/views/ProductShellView.tsx:4332-4398` (`moreDrawerOpen`).
- **Failures**:
  1. `<div role="dialog" aria-label="More workspace sections">` (`L4334-4335`) **is missing `aria-modal="true"`**.
  2. **No `Escape` key handler** to dismiss (`setMoreDrawerOpen(false)`).
  3. **No focus move into drawer** on open, **no `Tab` focus trap**, and **no focus restoration** back to the `"More"` dock button (`MobileBottomDock.tsx:41`) on close.
  4. Header uses `<span>More Sections</span>` (`L4339`) instead of a heading + `aria-labelledby`.

### 3.2 Idle Timeout Blocking Modal Fails to Trap Keyboard Focus (`P0`)
- **Location**: `src/views/ProductShellView.tsx:4768-4831` (`idle-timeout-modal`).
- **Failures**:
  1. `role="dialog" aria-modal="true"` (`L4771-4773`) renders `fixed inset-0 z-50` over the entire viewport, **but never moves focus into the modal** and **does not trap `Tab`/`Shift+Tab`**. Background page inputs and nav links stay in the `Tab` order underneath the dark backdrop (`inert` / `aria-hidden` missing).
  2. Background toast container at `ProductShellView.tsx:2701` sits on the exact same `z-50` layer instead of `z-[var(--ao-z-toast)]` (`80`, defined in `ui-kit/tokens/web.css:111`).

### 3.3 Side Drawers (`Notifications`, `Active Sessions`, `Coming Soon`) Lack `Escape` & Focus Containment (`P1`)
- **Locations**:
  - `Notifications` drawer: `src/views/ProductShellView.tsx:4569-4665` (`notifOpen`)
  - `Active Sessions` drawer: `src/views/ProductShellView.tsx:4667-4711` (`sessionsDrawerOpen`)
  - `Coming Soon` drawer: `src/views/ProductShellView.tsx:4713-4766` (`comingSoonDrawerOpen`)
- **Failures**: All three bind backdrop `onMouseDown` dismiss (`L4572, L4670, L4716`), **yet lack `Escape` key listeners**, **never focus the drawer/close control on open**, **allow `Tab` to escape into hidden background elements**, and **drop focus to `<body>` instead of returning focus to the trigger button** on close.

### 3.4 Signature Canvas Keyboard Focus / Escape Behavior (`P1` — `SupervisorSignOffPad.tsx`)
- **Location**: `src/components/SupervisorSignOffPad.tsx:421-425, 474-487`.
- **Observation**: `<canvas>` is not keyboard-focusable (`tabIndex` omitted — intentional for pointer-only canvas, paired cleanly with the typed attestation toggle `L474-487`). **However**, when switching to `useTypedFallback` (`L480`), focus stays on the toggle button rather than moving cleanly to `#nameInputId` (`L438`), and `aria-controls` is missing between toggle button (`L474`) and typed fallback region (`L429`).

### 3.5 Positive Reference Worth Preserving (`WorkerMyShiftPanel.tsx` & `CommandPalette.tsx`) (`P2`)
- **Verified Compliant**: `src/components/WorkerMyShiftPanel.tsx:106-120, 205-210` properly closes inline `LATE` / `SOS` drawers on `Escape` and restores focus to `lateToggleRef` / `sosToggleRef`. Reuse that exact hook pattern (+ `Tab` wrap from `CommandPalette.tsx:107-125`) for all `ProductShellView.tsx` drawers/modals (and add `aria-modal="true"` on `CommandPalette.tsx:167`).

---

## 4. Missing / Duplicate `aria-label` Landmarks & Regions

### 4.1 Missing `<main>` Landmark & Skip Link (`P0` — `SC 2.4.1`, `SC 1.3.1`)
- **Locations**: `src/views/ProductShellView.tsx:2407, 2652-2660, 2877`.
- **Issue**: Top-level shell and workspace body render `<div>` containers instead of `<main id="main-content">` and omit a skip-to-main link ahead of the desktop/mobile navigation chrome (`21` rail buttons in `ADMIN` at `L2022-2043`).

### 4.2 Duplicate `aria-label` Between `<aside>` and `<nav>` (`P1` — `SC 1.3.1`)
- **Locations**: `src/views/ProductShellView.tsx:2849` → `src/ui/AppShellRail.tsx:122-123` (`<aside aria-label="Live workspace navigation">`) AND `src/ui/AppShellRail.tsx:160` (`<nav aria-label="Live workspace navigation">`).
- **Issue**: Two nested landmarks share the exact same accessible name. Screen-reader landmark navigation cannot distinguish the sidebar container from the navigation list.

### 4.3 Duplicate `role="region"` Wrapping or Nested Landmark Confusion (`P1`)
- **Locations**:
  - `src/views/ProductShellView.tsx:4576, 4674, 4720`: Uses `<aside role="dialog" aria-modal="true" ...>` (`<aside>` implies `complementary` landmark natively, overridden to `dialog`, though semantically a `<div>` is cleaner for modal dialogs).
  - `src/components/QrCameraScannerPanel.tsx:164-168`: Renders `<SurfaceCard as="div" role="region" aria-label={t('qrScan.ariaLabel')}>`. When multiple assignment rows expand or multiple cards mount, identical `qrScan.ariaLabel` strings lack per-seat/assignment disambiguation (unlike `qr-manual-token-${assignmentId}` at `L286`).

### 4.4 Mobile `WORKER` View Missing Visible `<h1>` & Unlabelled Raw Controls (`P1` / `P2`)
- **`WORKER` `< md` Missing `<h1>` (`P1`)**: `ProductShellView.tsx:2480` hides `TopAppBar` (`hidden md:flex`), while `worker-mobile-header` (`L2426-2479`) and `WorkerMyShiftPanel` (`L242`) / `scan-qr` (`L3600, L3629`) use `<span>` or `<h2>` — leaving zero visible `<h1>` at `375px`.
- **`<video>` Missing `aria-label` (`P2`)**: `QrCameraScannerPanel.tsx:260-265` omits `aria-label` on the camera preview `<video>` element.
- **30 Raw Inputs/Buttons Without `.ao-focus` (`P0` cross-ref)**: `ProductShellView.tsx:3661..4315` renders raw `<button>`, `<input>`, and `<select>` without `ao-focus` (`#booking-search`, `#booking-status-filter`, `Create Booking` fields, `Assign Seat`, `Mint`/`Redeem`/`Scan QR`, `Approve`/`Revision`, `Open Dispute`/`Resolve`/`Reject`).

---

## 5. Prioritized Remediation Matrix (`P0 → P2`)

| Priority | Location | Issue | Actionable Fix |
| :--- | :--- | :--- | :--- |
| **P0** | `ProductShellView.tsx:1269,3455,3596-3645` | `WORKER` cannot open `QrCameraScannerPanel` cold or offline (`detail` is `null`) | Auto-hydrate active assignment or allow `scan-qr` to scan & decode `assignmentId` from `v3` QR tokens offline |
| **P0** | `ProductShellView.tsx:425,3944-3979` + `SupervisorSignOffPad.tsx:61` | Supervisor sign-off stays only in RAM (`setLastSignOff`) + silent drop offline | Submit captured signature/attestation to backend API and queue in IndexedDB when offline; clear in `clearSession` (`L807`) |
| **P0** | `SupervisorSignOffPad.tsx:115-123,335,366` | `crypto.subtle` missing on non-HTTPS LAN / WebViews throws `WEB_CRYPTO_UNAVAILABLE` | Add pure-JS SHA-256 fallback or surface explicit HTTPS requirement with fallback attestation flow |
| **P0** | `ProductShellView.tsx:3811-3874,3674-3706` | `grid-cols-2` `datetime-local` + `flex-1` search/filter overflow at `375px` | Switch to `grid-cols-1 sm:grid-cols-2` and `flex-col sm:flex-row` with `min-w-0` |
| **P0** | `ProductShellView.tsx:4331-4405,4768-4831` | Mobile "More" drawer (`!aria-modal`, no `Escape`, sticky height trap) & idle modal lack focus trap | Convert to modal/drawer hook with `aria-modal="true"`, `Escape`, `Tab` trap, focus restore, and backdrop lock |
| **P0** | `ProductShellView.tsx:2407,2652,2877,3661-4315` | Missing `<main>` + skip link; 30 raw controls omit `.ao-focus` | Add `#main-content` `<main>` + skip link; migrate raw buttons/inputs to `<Button>` / `.ao-focus` |
| **P1** | `QrCameraScannerPanel.tsx:129-133,260-298` + `ProductShellView.tsx:1524,1541,2705` | Raw camera error strings, `apiError` above fold, scanner stays open on standalone `scan-qr`, 6-char code confusion | Render inline `role="alert"` inside `QrCameraScannerPanel`; invoke `onClose` on offline queue; clarify 8-seg `v3` token vs 6-char paper code |
| **P1** | `ProductShellView.tsx:1492` + `offlineActionQueue.ts:33,294` | 5-minute QR TTL expires in IndexedDB during extended basement offline shifts | Document/align offline grace window with server policy or highlight expiry countdown clearly before enqueue |
| **P1** | `ProductShellView.tsx:4569-4766` | Notifications, Active Sessions, and Coming Soon drawers lack `Escape`, focus move, trap & restore | Apply shared focus-trap + `Escape` + focus-restoration utility matching `CommandPalette.tsx:81-147` |
| **P1** | `SupervisorSignOffPad.tsx:423,474` | Full-width `touch-none` traps mobile vertical swipe scroll; fallback toggle doesn't focus input | Add scroll-safe margin/padding around canvas; move focus to `#nameInputId` when opening typed fallback |
| **P1** | `AppShellRail.tsx:122,160` + `ProductShellView.tsx:2426-2480,2849,4200,4270` | Duplicate `aside`/`nav` `aria-label`; missing mobile `<h1>` for `WORKER`; unwrapped report/dispute headers | Deduplicate `<aside>` vs `<nav>` label; add `<h1>` on `WORKER` mobile view; add `flex-wrap min-w-0 break-words` |
| **P1** | `OfflineQrTokenCard.tsx:198-209` | `220px` fixed SVG QR sits inside `253px` nested mobile card width budget | Cap QR container width with `max-w-full` / responsive size (`196px` on `xs`) |
| **P2** | `MobileBottomDock.tsx:46`, `ProductShellView.tsx:2459,2473,4591` | Mobile targets stop at `44px` (`< 48px` `--ao-safe-android-nav`) with `4px–6px` gaps | Upgrade mobile dock/header triggers to `min-h-12 min-w-12` (`48px`) and `gap-2` (`8px`) |
| **P2** | `QrCameraScannerPanel.tsx:167,260` + `CommandPalette.tsx:167` | Disambiguate scanner `aria-label` by assignment, label `<video>`, add `aria-modal="true"` on palette | Include seat/assignment suffix in region label, add `<video aria-label=...>`, set `aria-modal="true"` |
