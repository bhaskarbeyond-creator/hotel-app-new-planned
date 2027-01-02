> **⚠️ STALE BASELINE CAVEAT (origin/main e29188):** Generated read-only from Google AI Studio /apps/, which reads stale origin/main (e29188), NOT active integration branch udit/v4-isolated-slices. Treat line numbers, file paths, and findings as blueprint/reference checklists to verify against udit/v4-isolated-slices before editing code. External sign-offs and runtime checks remain PENDING_PROVISION / UNVERIFIED.

# AtithiOps V4 — WCAG 2.2 AA Keyboard, Touch-Target, Live-Region & Light-Mode Contrast Checklist

> **BRANCH CAVEAT:** This audit inspects `origin/main` (`5e29188`), **NOT** `audit/v4-isolated-slices` (`1f3e5a9`). Every file path, line number, CSS variable, and E2E assertion below is verified directly against `origin/main` (`5e29188`).

---

## Executive Scorecard Summary

| Audit Area | Current Baseline on `origin/main` (`5e29188`) | Blocking Defects Found | Priority |
|---|---|---|---|
| 1. Focus Rings, Focus Traps & `Escape` | `.ao-focus` (`2px solid #14454C`, `10.43:1`) + `CommandPalette` & `UserDirectoryPanel` inspector verified | 5 drawers/modals lack `Escape`/focus-trap/focus-return (`ProductShellView.tsx`, `PWAInstallButton.tsx`); `App.tsx` mobile nav lacks `Escape`; `SubNavTabs` & `EnterpriseHubView` tablists lack Arrow/roving `tabIndex` | **P0** |
| 2. Touch Targets (`>= 44x44px` at `375px`) | Production shell, `Button`, `MobileBottomDock`, `LanguageSelectorPill`, `AppShellRail`, and `e2e/mobile.spec.ts` enforce `min-h-11 min-w-11` | `ProductShellView.tsx:257` error boundary button unstyled (`<44px`); `UserDirectoryPanel.tsx:1062` inline inspect button lacks `min-h-11`; 5 `/dev` workbench views use `py-1`/`py-1.5` controls | **P1** |
| 3. WCAG 2.5.3 Label-in-Name, Landmarks & Headings | Top nav & mobile nav (`App.tsx`) localized; `LandingPage.tsx` has `<main>` & clean `h1->h2->h3` | Language pill (`LanguageSelectorPill.tsx:10-12`, `App.tsx:267,340`, `FieldMobileFlow.tsx:56`) violates WCAG 2.5.3 (`తె`/`हि` absent from English `aria-label`); `ProductShellView.tsx` has **0 `<main>` landmarks** on `/login`, `/admin`, `/buyer`, `/agency`, `/worker`; `AppShellRail.tsx:123,160` duplicate `<aside>`/`<nav>` name; `OwnerCommandCentrePanel.tsx:252` creates dual `<h1>` on `/admin` | **P0** |
| 4. Live Regions (`role="alert"`/`status`/`aria-busy`) | `AppStates.tsx` ships 15 ARIA-live primitives; `Button.tsx:60` sets `aria-busy` when loading | `LoadingSkeleton` (`AppStates.tsx:45`) & `DataTableShell.tsx:177` omit `aria-busy="true"`; `ProductShellView.tsx:4695-4703` (notifications loading/empty) & `:4113` omit live regions; `QrCameraScannerPanel.tsx:277` success banner lacks `role="status"` | **P1** |
| 5. Indic (`te`/`hi`/`ta`/`kn`) Line-Height, Clipping & Light-Mode Contrast | `0 dark:*` classes in `src/`; all `--ao-*` text tokens score `4.93:1` to `15.47:1`; `:lang(te)` `1.6` & `:lang(hi)` `1.55` set | Missing `Noto Sans Tamil` / `Noto Sans Kannada` & `:lang(ta)`/`:lang(kn)` in `ui-kit/tokens/web.css:47,142-144` + `src/i18n/index.tsx:9`; `--ao-border-strong` (`1.62:1` on `--ao-surface`) fails WCAG 1.4.11 (`3.0:1`) on form inputs (`ProductShellView.tsx`, `StandbyReplacementsPanel.tsx`); `truncate` + `h-6`/`text-[11px]` risks matra/ottulu clipping | **P1** |

---

## 1. Keyboard Focus Rings, Tab Order, Focus Traps & `Escape` Dismissal

### Verified Passing Controls
- **Global Focus Ring (`ui-kit/tokens/web.css:78,164-167`)**: `--ao-focus-ring: #14454C` with `.ao-focus:focus-visible { outline: 2px solid var(--ao-focus-ring); outline-offset: 2px; }` (`10.43:1` against `#FFFDFC` surface). Reduced-motion clamp present at `ui-kit/tokens/web.css:169-175`.
- **Command Palette Dialog (`src/ui/CommandPalette.tsx:74,81-97,113-147,183-189`)**: Implements `role="dialog"` + `aria-modal="true"`, stores `previousFocusRef` on open, moves focus to combobox input (`inputRef`), traps `Tab`/`Shift+Tab` inside `dialogRef`, dismisses on `Escape`, and restores trigger focus on close. Enforced by `e2e/smoke.spec.ts:476-496`.
- **User Inspector Drawer (`src/components/UserDirectoryPanel.tsx:275-363,1253-1258`)**: Implements `role="dialog"` + `aria-modal="true"`, focuses `inspectorCloseBtnRef`, traps `Tab`/`Shift+Tab` inside `inspectorDialogRef`, handles `Escape`, and restores focus to the row/button trigger via `restoreInspectorFocus()`.
- **Worker Shift Inline Drawers (`src/components/WorkerMyShiftPanel.tsx:98-112,177-182`)**: Handles `Escape` keydown to collapse Running Late / SOS inline panels and returns focus to `lateToggleRef` / `sosToggleRef` (`e2e/smoke.spec.ts:1090-1102`).
- **Roving `tabIndex` Tablists**: `src/components/AdminControlsPanel.tsx:179,407-430`, `src/components/FinalSixOpsPanel.tsx:98,316-341`, `src/components/ShellAuthOpsPanel.tsx:90,431-454`, `src/components/TeamLeadOpsPanel.tsx:251,510-520`, `src/components/SafetySosIncidentsPanel.tsx:2934,3032-3045`, and `src/views/WireframesView.tsx:466,719` implement `tabIndex={selected ? 0 : -1}` with Arrow key movement.

### Exact File:Line Defects & Remediation Checklist

| Check ID | File & Exact Lines | Defect | Required Fix & Acceptance Test |
|---|---|---|---|
| **KBD-01** | `src/views/ProductShellView.tsx:4646-4742`, `:4744-4788`, `:4790-4843` | Notifications, Active Sessions, and Coming Soon drawers have `role="dialog" aria-modal="true"`, **but** lack `Escape` key listeners, initial focus placement, `Tab`/`Shift+Tab` focus traps, and focus restoration to trigger buttons (`:2586`, `:2603`, `:2516`, `:2532`). | Extract shared `useFocusTrapDialog(open, onClose, triggerRef)` hook (matching `UserDirectoryPanel.tsx:323-363`): focus header close button on open, trap `Tab`, close on `Escape`, restore focus on close. |
| **KBD-02** | `src/views/ProductShellView.tsx:4409-4475` | Mobile dock overflow sheet (`moreDrawerOpen`) renders `role="dialog"` **without `aria-modal="true"`**, no `Escape` handler, no focus trap, and no focus return. | Add `aria-modal="true"`, trap `Tab` inside the drawer sheet, bind `Escape`, and restore focus to the `More` dock button. |
| **KBD-03** | `src/views/ProductShellView.tsx:4845-4908` | Idle timeout modal (`idle-timeout-modal`, `role="dialog" aria-modal="true"`) does **not** move focus into the modal on appearance or trap `Tab` (allowing keyboard users to tab behind the `bg-black/50` backdrop). | Move focus to the `"Sign In Again"` or `"Refresh Timer"` button on open and trap `Tab`/`Shift+Tab` within `idle-timeout-modal` (keep `Escape` disabled or map explicitly if dismissal is permitted). |
| **KBD-04** | `src/components/PWAInstallButton.tsx:105-144` | iOS Safari install guide (`role="dialog" aria-modal="true"`) lacks `Escape` dismissal, backdrop click close, initial focus move, `Tab` trap, and focus restoration to `"Install App"` (`:94-102`). | Wire `useFocusTrapDialog` with close button initial focus, `Escape` close, `Tab` wrap, and focus restore. |
| **KBD-05** | `src/App.tsx:317-390` | Mobile hamburger menu (`mobileMenuOpen`, `[data-testid="mobile-nav"]`) has no `Escape` key listener and does not return focus to `[data-testid="mobile-menu-toggle"]` (`:318`). | Add `keydown` `Escape` listener while `mobileMenuOpen` is true and call `mobileMenuBtnRef.current?.focus()`. |
| **KBD-06** | `src/components/SafetySosIncidentsPanel.tsx:1633-1658` | Pending MFA overlay focuses `mfaTotpInputRef` and restores `mfaTriggerRef` on close, **but** lacks `Escape` key handler and `Tab` trap inside the overlay. | Add `Escape` -> `closeMfaDrawerAndRestoreFocus()` and constrain `Tab`/`Shift+Tab` to the MFA container. |
| **KBD-07** | `src/components/ui.tsx:58-82`, `src/views/EnterpriseHubView.tsx:830-850` | `SubNavTabs` (`ui.tsx`) and Hub tablist (`EnterpriseHubView.tsx`) implement `role="tablist"` / `role="tab"`, **but** lack roving `tabIndex` and `ArrowLeft`/`ArrowRight`/`Home`/`End` navigation (violating WAI-ARIA Authoring Practices Tabs pattern). | Add `tabIndex={isActive ? 0 : -1}` and `onKeyDown` handler cycling focus + selection across tabs. |
| **KBD-08** | `src/views/ProductShellView.tsx:257`, `:3851-3966`, `:4007-4015`, `:4073-4108`; `src/components/StandbyReplacementsPanel.tsx:2603,2615,2652-2779` | Interactive `<button>`, `<input>`, and `<select>` controls omit `.ao-focus`, falling back to browser-default UA focus rings instead of high-contrast `--ao-focus-ring` (`#14454C`). | Append `ao-focus` utility to every interactive element in `ProductShellView.tsx` and `StandbyReplacementsPanel.tsx`. |

---

## 2. Mobile `375px` Touch Target Audit (`>= 44x44px` / `min-h-11 min-w-11`)

### Verified Passing Baseline
- Token rule (`ui-kit/tokens/web.css:97,158-162`): `--ao-touch-min: 44px`, `.ao-touch-target` uses `min-width`/`min-height` (never fixed height so multi-line Indic glyphs expand cleanly).
- Primitives & E2E gate: `src/ui/Button.tsx:61` (`min-h-11 min-w-11`), `src/ui/MobileBottomDock.tsx:46` (`min-h-11 min-w-11`), `src/ui/LanguageSelectorPill.tsx:49` (`min-h-11 min-w-11`), `src/ui/AppShellRail.tsx:84,148,173`, `src/App.tsx:244,270,293,310,322,343,365,382,407`, `src/components/DataTableShell.tsx:108,148,215`, `src/components/SafetySosIncidentsPanel.tsx:4068,4210-4225` (checkbox inside `min-h-11` `<label>`), `src/components/SupervisorSignOffPad.tsx:452`, and `e2e/mobile.spec.ts:38-63` (`assertPrimaryTouchTargets` checks `>=44x44px` at `375x812`).

### Sub-44px Target Defects

| Check ID | File & Exact Lines | Current Markup / Size Risk | Required Fix |
|---|---|---|---|
| **TOUCH-01** | `src/views/ProductShellView.tsx:257-265` | `<button type="button" onClick={...}>Back to overview</button>` inside `LazyDestinationErrorBoundary` has **zero Tailwind/token classes** (renders unstyled ~20px native button). | Apply `className="ao-focus mt-3 inline-flex items-center justify-center min-h-11 min-w-11 px-4 py-2 text-xs font-semibold rounded-[var(--ao-radius-md)] bg-[var(--ao-petrol)] text-[var(--ao-inverse)]"`. |
| **TOUCH-02** | `src/components/UserDirectoryPanel.tsx:1062-1073` | Table name button (`user-inspect-btn-${item.id}`) uses `text-left font-semibold ...` **without `min-h-11`** or vertical padding (~20px tall hit box). | Add `min-h-11 py-2 inline-flex items-center` so keyboard/touch target independently clears `44px` height regardless of row click propagation. |
| **TOUCH-03** | `src/views/WireframesView.tsx:540,558,805,827,868-882,1009,1324,1453` | Role/state switcher buttons (`px-2.5 py-1.5 text-xs`) and inline inputs/selects (`px-2.5 py-1.5` / `py-2`) measure `~28-34px` tall on `375px` mobile `/dev`. | Add `ao-focus min-h-11` (and `min-w-11` on icon/narrow controls) across switcher pills and inputs. |
| **TOUCH-04** | `src/views/PrototypeView.tsx:313,316,322,363,366,373,376,382,401-402` | Interactive status-transition pills (`px-2.5 py-1 text-xs`) measure `~24-28px` tall. | Add `ao-focus min-h-11 min-w-11 py-2` to all interactive action buttons and inputs. |
| **TOUCH-05** | `src/views/CommercialView.tsx:565-606,1682-1717`, `src/views/ArchitectureView.tsx:202,214,233`, `src/views/AuditView.tsx:274` | Workbench simulator inputs/buttons (`py-1` / `py-1.5`) fall below `44px` on `375px`. | Standardize `/dev` inputs/buttons to `ao-focus min-h-11`. |

---

## 3. WCAG 2.5.3 `label-content-name-mismatch`, Landmarks & Heading Hierarchy

### 3A. WCAG 2.5.3 Label in Name (`aria-label` vs Visible Text)

| Check ID | File & Exact Lines | Visible Text | `aria-label` / Accessible Name | WCAG 2.5.3 Verdict & Fix |
|---|---|---|---|---|
| **LNM-01** | `src/ui/LanguageSelectorPill.tsx:10-12,46,55` | `EN` / `తె` / `हि` | `Switch language to English` / `Switch language to Telugu` / `Switch language to Hindi` | **FAIL**: Visible `'తె'` and `'हि'` do **not** appear inside `aria-label`. Voice-control users speaking visible text cannot trigger them. Render `"తె (Telugu)"` or `"EN — English"` so accessible name begins with visible string. |
| **LNM-02** | `src/i18n/index.tsx:11-15`, `src/App.tsx:263-278,336-351`, `src/components/archetypes/FieldMobileFlow.tsx:52-65` | `SUPPORTED_LANGUAGES` `nativeLabel`: `'EN'`, `'తె'`, `'हि'` | `opt.ariaLabel`: `'English'`, `'Telugu'`, `'Hindi'` | **FAIL**: Same mismatch across desktop header toggle, mobile nav toggle, and `FieldMobileFlow` preview. Update `ariaLabel` to include verbatim `nativeLabel` first (e.g. `'తె (Telugu)'`, `'हि (Hindi)'`, `'EN (English)'`). |
| **LNM-03** | `src/views/ProductShellView.tsx:2575-2584` | Visible `<span className="font-mono text-[11px]">⌘K</span>` | `aria-label="Search commands (Cmd+K)"` | **FAIL**: Visible `"⌘K"` is not present verbatim inside `aria-label`. Add `aria-hidden="true"` on the decorative shortcut chip `<span>⌘K</span>` (leaving icon+hint button cleanly named), **or** visibly include `"Search"`. |
| **LNM-04** | `src/views/ProductShellView.tsx:2603-2612` | `<span className="hidden lg:inline">Sessions</span>` | `aria-label="Active sessions"` | **AT RISK (WCAG 2.5.3 Best Practice)**: Contains `"sessions"` case-insensitively, **but** does not start with `"Sessions"` on `lg+` screens. Change to `aria-label="Sessions (Active devices)"` or conditionally omit `aria-label` when visible text is shown. |
| **LNM-05** | `src/components/UserDirectoryPanel.tsx:1062-1073` | `{item.displayName}` | ``aria-label={`Inspect account ${item.displayName}`}`` | **AT RISK**: Starts with `"Inspect account"` instead of `{item.displayName}`. Change to `` `${item.displayName} — inspect account` ``. |
| **LNM-06** | `src/components/DataTableShell.tsx:107-112,214-219` | `Refresh` / `Next Page` | `Refresh ${ariaLabel}` / `Next page of ${ariaLabel}` | **PASS**: Accessible name contains visible text in exact order (case-insensitive). |

### 3B. `<main>` & Unique `<nav aria-label>` Landmarks

| Check ID | File & Exact Lines | Finding | Severity & Fix |
|---|---|---|---|
| **LND-01** | `src/App.tsx:202-218,393`; `src/views/ProductShellView.tsx:2715-4486` | `<main>` exists **only** on `/` (`src/views/LandingPage.tsx:105`) and `/dev` (`src/App.tsx:393`). All standalone portal routes (`/login`, `/admin`, `/buyer`, `/agency`, `/worker`) mounted via `<ProductShellView standalone />` render **zero `<main>` landmarks** (content sits inside `<div>` wrappers at `ProductShellView.tsx:2715` and `:3060+`). | **P0 FAIL (`landmark-one-main`)**: Wrap the primary portal content pane in `<main id="main-content" className=...>` in `ProductShellView.tsx` (both unauthenticated login block `:2771` and authenticated workspace pane `:3060`), plus add a skip-to-content link. |
| **LND-02** | `src/ui/AppShellRail.tsx:122-123,160`; `src/views/ProductShellView.tsx:2912` | `<aside aria-label={ariaLabel}>` and inner `<nav aria-label={ariaLabel}>` receive the **exact same accessible name** (`'Primary workspace navigation'` default, or `'Live workspace navigation'` from `ProductShellView.tsx:2912`). | **P1 FAIL (`landmark-unique`)**: Keep `<aside aria-label={`${ariaLabel} container`}>` (or drop redundant `aria-label` on `<aside>`/`role` wrapper) so `<nav aria-label={ariaLabel}>` is uniquely named. |
| **LND-03** | `src/App.tsx:236,330`; `src/ui/MobileBottomDock.tsx:31`; `src/views/ProductShellView.tsx:3125,4480`; `src/views/LandingPage.tsx:145`; `src/components/OwnerCommandCentrePanel.tsx:399` | Verified unique `<nav aria-label>` values across header (`Primary`/`Mobile navigation`), quick jumps (`Event context quick jumps`), bottom dock (`Mobile live workspace navigation`), landing role links (`Role-specific sign-in paths`), and owner links (`Exception-to-record destinations`). | **PASS** (keep distinct when refactoring `AppShellRail.tsx`). |

### 3C. Heading Hierarchy (`<h1>` -> `<h2>` -> `<h3>` -> `<h4>`)

| Check ID | File & Exact Lines | Finding | Fix |
|---|---|---|---|
| **HDG-01** | `src/ui/TopAppBar.tsx:50` + `src/components/OwnerCommandCentrePanel.tsx:252` | Standalone `/admin` renders **two `<h1>` elements** simultaneously (`TopAppBar` outputs `<h1>{user.displayName}</h1>` and `OwnerCommandCentrePanel` outputs `<h1>` Command Centre title). | Make `TopAppBar` title a `<p>` or `<span>` when an inner view provides page `<h1>` (or pass `headingLevel="h2"` into `OwnerCommandCentrePanel`). |
| **HDG-02** | `src/views/ProductShellView.tsx:2003`; `src/views/EnterpriseHubView.tsx:811,918,972,1314,1345` | `EnterpriseHubView` jumps from `<h1>` (`:811`) straight to `<h3>` (`:918`) skipping `<h2>`; `ProductShellView:2003` renders `<h3>` directly beneath `TopAppBar` `<h1>`. | Promote section headings `:918`, `:972`, `:1314`, `:1345` in `EnterpriseHubView.tsx` and `:2003` in `ProductShellView.tsx` to `<h2>`. |
| **HDG-03** | `src/App.tsx:115,227-234,393`; `src/views/ArchitectureView.tsx:123`; `AuditView.tsx:104`; `CommercialView.tsx:554`; `PrototypeView.tsx:395`; `WireframesView.tsx:582` | On `/dev` (`workbench` route), top bar uses a brand `<button>` (`App.tsx:227`) with **no `<h1>` anywhere**, so ErrorBoundary (`h2` `:115`) and all 5 views (`h3`) start with skipped heading levels (only `ExecutiveView.tsx:147` and `EnterpriseHubView.tsx:811` provide `<h1>`). | Render a visually integrated or `sr-only` `<h1>` per `/dev` view or make active view title `<h1>` (`page-has-heading-one`). |

---

## 4. Live Regions (`role="alert"`, `role="status"`, `aria-busy="true"`)

### Verified Passing Primitives
- `src/components/AppStates.tsx`: `EmptyState` (`role="status"` `:27`), `ErrorBanner` (`role="alert" aria-live="assertive"` `:74-75`), `ConflictBanner` (`role="alert" aria-live="assertive"` `:119-120`), `RateLimitBanner` (`role="alert" aria-live="polite"` `:149-150`), `MaintenanceBanner` (`role="alert" aria-live="polite"` `:168-169`), `StaleDataChip` (`role="status"` `:192`), `SuccessToast` (`role="status" aria-live="polite"` `:232-233`), `ForbiddenCard` (`role="alert"` `:262`), `ZeroResultsCard` (`role="status"` `:285`), `UnauthenticatedCard` (`role="alert"` `:313`), `PartialSuccessPanel` (`role="status" aria-live="polite"` `:345-346`), `SessionExpiryDraftBar` (`role="alert"` `:379`), `PrepaidExhaustedCard` (`role="alert"` `:412`), `DocumentExpiredCard` (`role="alert"` `:445`), `OtpCooldownTimer` (`role="status" aria-live="polite"` `:476-477`).
- `src/ui/Button.tsx:60`: sets `aria-busy={loading || undefined}`.
- `src/views/ProductShellView.tsx:2502-2505`: worker mobile header sync dot uses `role="status"` + explicit `aria-label` (`'Online and synced'` / `'Offline'`).

### Live-Region Gaps & Defects

| Check ID | File & Exact Lines | Gap | Fix |
|---|---|---|---|
| **LIVE-01** | `src/components/AppStates.tsx:45` | `LoadingSkeleton` sets `role="status" aria-live="polite"` **without `aria-busy="true"`**. | Add `aria-busy="true"` to the loading container `<div>`. |
| **LIVE-02** | `src/components/DataTableShell.tsx:128,173-182` | `loading` row renders `<td role="status">Loading records…</td>` **without `aria-busy="true"`** on the `<table>`/`<tbody>` region. | Add `aria-busy={loading || undefined}` on `<table>` (`:128`) and keep `role="status"` on the loading cell. |
| **LIVE-03** | `src/views/ProductShellView.tsx:4695-4703` | Notifications drawer loading (`notifLoading && notifItems.length === 0`) and empty state (`"All caught up"`) render plain `<p>`/`<div>` with **zero `role="status"`, `aria-live`, or `aria-busy="true"`**. | Add `role="status" aria-busy="true"` on `:4696` and `role="status"` on `:4698`. |
| **LIVE-04** | `src/views/ProductShellView.tsx:3165,4113` | `Suspense` fallback (`:3165`) has `role="status"` without `aria-busy="true"`; empty roster copy (`:4113` `"No crew assigned yet."`) is unannounced `<p>`. | Add `aria-busy="true"` on loading fallbacks and `role="status"` on empty-roster container. |
| **LIVE-05** | `src/components/QrCameraScannerPanel.tsx:277-281` | `lastScanned` QR decode success confirmation lacks `role="status"` / `aria-live="polite"` (unlike `cameraError` which has `role="alert"` at `:270`). | Add `role="status" aria-live="polite"` so screen readers announce successful camera/QR decode in noisy banquet venues. |
| **LIVE-06** | `src/components/AppStates.tsx:99-102` | `OfflineBanner` pairs `role="alert"` (spec-implicit `assertive`) with `aria-live="polite"`, which causes double or inconsistent announcements in VoiceOver/NVDA. | Use `role="status" aria-live="polite"` (or `role="alert"` alone without conflicting `aria-live="polite"`). |

---

## 5. Indic (`te`, `hi`, `ta`, `kn`) Line-Height, Clipping & Light-Mode Contrast (`0 dark:*`)

### 5A. Indic Font & Line-Height Token Gaps

| Check ID | File & Exact Lines | Finding | Fix |
|---|---|---|---|
| **IND-01** | `ui-kit/tokens/web.css:47,49-51,142-144` | `--ao-font-ui` loads `Noto Sans Telugu` and `Noto Sans Devanagari` **only**; CSS defines `:lang(en) { line-height: 1.45 }`, `:lang(te) { line-height: 1.6 }`, `:lang(hi) { line-height: 1.55 }` — **missing Tamil (`ta`) and Kannada (`kn`) font fallbacks & line-heights**. | Add `"Noto Sans Tamil", "Noto Sans Kannada"` to `--ao-font-ui` in `ui-kit/tokens/tokens.json` + regenerate `web.css`; add `--ao-lh-ta: 1.6; --ao-lh-kn: 1.6;` and `:lang(ta)` / `:lang(kn)` selectors. |
| **IND-02** | `src/i18n/index.tsx:9,29,75-79` | `I18nProvider` syncs `document.documentElement.lang = lang` cleanly (good!), **but** `SupportedLang` is hard-locked to `'en' | 'te' | 'hi'`. When `ta`/`kn` ship, `:lang(ta)`/`:lang(kn)` rules won't activate unless `SupportedLang` & `readStoredLang()` accept `'ta' | 'kn'`. | Extend `SupportedLang` union & `document.documentElement.lang` guard when onboarding `ta.ts` and `kn.ts`. |
| **IND-03** | `src/ui/VenueScheduleGantt.tsx:181,187,191` | Fixed `h-6` (`24px`) track + `overflow-hidden` + `text-[11px]` + `truncate` clips tall Telugu *ottulu*, Hindi *anusvara/matras*, Tamil *kombu*, and Kannada *vattu* descenders/ascenders. | Change `h-6` to `min-h-8 py-1` (`>=32px` track, removing rigid `h-6` clipping) or rely on outer row height with safe `leading-normal`. |
| **IND-04** | `src/ui/MobileBottomDock.tsx:46,60`; `src/components/AppStates.tsx:238` | `MobileBottomDock` pairs `text-[11px]` with `truncate` across 5 tabs at `375px` (`~68px`/item); `SuccessToast` (`AppStates.tsx:238`) applies `truncate` on toast message `<span className="truncate">`, risking single-line clipping of Indic vowels (`ీ`, `ై`, `ూ`, `ू`). | Replace `truncate` with `line-clamp-2 leading-[1.45] break-words` on `MobileBottomDock` and `whitespace-normal break-words` on `SuccessToast`. |
| **IND-05** | `src/views/ProductShellView.tsx:3839,3967,4281,4351,4441,4467,4663,4761,4807,4836`; `src/ui/AppShellRail.tsx:98,136,175`; `src/ui/CommandPalette.tsx:258,260` | Multiple sub-12px badges (`text-[10px]`) and single-line `truncate` wrappers on drawers, rail items, and command palette rows risk clipping Indic descenders on narrow mobile widths. | Bump `text-[10px]` labels to `text-xs` (`12px`, Indic-legible minimum) and remove `truncate` on drawer `<h2>` titles. |

### 5B. Light-Mode Only & Exact Contrast Ratio Verification (`0 dark:*`)

- **Zero Dark Mode Verification**: Workspace `grep` across `src/` confirms **0 Tailwind `dark:` classes** in production UI (`src/components/ActiveSessionsPanel.tsx:5` is a JSDoc comment; `src/index.css:19` is `--color-petrol-dark`).
- **Verified `--ao-*` Color Token Pairs (`ui-kit/tokens/web.css:8-43`)**:

| Foreground Token (Hex) | Background Token (Hex) | Exact Contrast Ratio | WCAG 2.2 AA (`>= 4.5:1` Text / `>= 3.0:1` UI) |
|---|---|---|---|
| `--ao-ink` (`#132532`) | `--ao-surface` (`#FFFDFC`) | **15.47:1** | PASS (`>= 4.5:1`) |
| `--ao-ink` (`#132532`) | `--ao-canvas` (`#F7F5F0`) | **14.40:1** | PASS (`>= 4.5:1`) |
| `--ao-ink` (`#132532`) | `--ao-tonal` (`#EFEEE9`) | **13.51:1** | PASS (`>= 4.5:1`) |
| `--ao-ink-soft` (`#3B4E5E`) | `--ao-surface` / `--ao-canvas` / `--ao-tonal` | **8.50:1** / **7.91:1** / **7.42:1** | PASS (`>= 4.5:1`) |
| `--ao-muted` (`#52606C`) | `--ao-surface` / `--ao-canvas` / `--ao-tonal` | **6.37:1** / **5.93:1** / **5.56:1** | PASS (`>= 4.5:1`) |
| `--ao-muted` (`#52606C`) | `--ao-petrol-tint` (`#E8F1F2`) / `--ao-brass-tint` (`#FBF4E6`) | **5.63:1** / **5.91:1** | PASS (`>= 4.5:1`) |
| `--ao-petrol` (`#14454C`) | `--ao-surface` / `--ao-canvas` / `--ao-petrol-tint` (`#E8F1F2`) | **10.43:1** / **9.71:1** / **9.22:1** | PASS (`>= 4.5:1`) |
| `--ao-petrol-dark` (`#0D3035`) | `--ao-petrol-tint` (`#E8F1F2`) | **12.27:1** | PASS (`>= 4.5:1`) |
| `--ao-inverse` (`#FFFDFC`) | `--ao-petrol` (`#14454C`) / `--ao-petrol-dark` (`#0D3035`) | **10.43:1** / **13.89:1** | PASS (`>= 4.5:1`) |
| `--ao-brass` (`#7A4E14`) | `--ao-surface` / `--ao-canvas` / `--ao-brass-tint` (`#FBF4E6`) | **7.07:1** / **6.58:1** / **6.55:1** | PASS (`>= 4.5:1`) |
| `--ao-brass-chart` (`#8C6226`) | `--ao-surface` / `--ao-canvas` / `--ao-brass-tint` (`#FBF4E6`) | **5.32:1** / **4.95:1** / **4.93:1** | PASS (`>= 4.5:1`) |
| `--ao-success-fg` (`#166534`) | `--ao-success-bg` (`#ECFDF5`) / `--ao-surface` | **6.77:1** / **7.03:1** | PASS (`>= 4.5:1`) |
| `--ao-warn-fg` (`#92400E`) | `--ao-warn-bg` (`#FFFBEB`) / `--ao-surface` | **6.84:1** / **6.99:1** | PASS (`>= 4.5:1`) |
| `--ao-danger-fg` (`#991B1B`) | `--ao-danger-bg` (`#FEF2F2`) / `--ao-surface` | **7.60:1** / **8.19:1** | PASS (`>= 4.5:1`) |
| `--ao-border-control` (`#7D766A`) | `--ao-surface` (`#FFFDFC`) / `--ao-canvas` (`#F7F5F0`) | **4.43:1** / **4.13:1** | PASS (`>= 3.0:1` WCAG 1.4.11) |
| `--ao-border-strong` (`#CFC9BE`) | `--ao-surface` (`#FFFDFC`) | **1.62:1** | **FAIL (`< 3.0:1`) when used as input border** |

### Concrete Contrast & Token Defects
1. **Form Control Border Failure (`1.62:1` < `3.0:1` WCAG 1.4.11)**: `src/views/ProductShellView.tsx:3885,3899,3914,3932,3948,4080,4091`, `src/components/StandbyReplacementsPanel.tsx:2652-2779`, and `src/views/WireframesView.tsx:805-1978` style interactive `<input>`/`<select>` borders with `border-[var(--ao-border-strong)]` (`#CFC9BE`, `1.62:1` on `#FFFDFC`) instead of `border-[var(--ao-border-control)]` (`#7D766A`, `4.43:1`). Swap all interactive form borders to `--ao-border-control` (`ui-kit/tokens/web.css:13` explicitly notes `--ao-border-control`).
2. **Undefined Token Reference (`src/components/UserDirectoryPanel.tsx:1077`)**: `text-[var(--ao-primary)]` references a token not defined in `ui-kit/tokens/web.css`; replace with `text-[var(--ao-petrol)]` (`9.22:1` / `10.43:1`).
3. **Hardcoded White Text Utility (`src/views/ProductShellView.tsx:3963,4105`, `src/views/ArchitectureView.tsx:214,233`, `src/views/PrototypeView.tsx:313,363,376,382,402`)**: Uses `text-white` (`#FFFFFF`, `10.74:1` on `--ao-petrol`) instead of `text-[var(--ao-inverse)]` (`#FFFDFC`).
4. **Legacy Hex Colors on Offline QR Card (`src/components/OfflineQrTokenCard.tsx:205-206`)**: Passes `fgColor="#0F172A"` / `bgColor="#FFFFFF"` to QR canvas (high contrast `17.8:1` is safe for QR optics, though `--ao-ink` `#132532` on `#FFFFFF` is `15.65:1`).

---

## 6. Automated Pre-Release Verification Gate (`e2e/` + Token Audit)

| Gate / Test | File:Line Coverage | Recommended Addition |
|---|---|---|
| Mobile Touch Targets (`375x812`) | `e2e/mobile.spec.ts:38-63,419-457` (`>=44x44px` on primary controls) | Extend selector to include `.user-inspect-btn`, `LazyDestinationErrorBoundary` retry button, and `/dev` wireframe/prototype action tabs. |
| Keyboard Focus Trap & `Escape` | `e2e/smoke.spec.ts:476-496` (`CommandPalette`), `:1090-1102` (`WorkerMyShiftPanel`) | Add tests asserting `Escape` + `Tab` wrap + focus restore on Notifications drawer, Sessions drawer, Coming Soon drawer, Mobile More sheet, and Mobile nav menu. |
| Automated WCAG 2.2 AA Axe Audit | Not yet wired in `e2e/` | Add `@axe-core/playwright` scan in `e2e/` across `/`, `/login`, `/buyer`, `/agency`, `/worker`, `/admin` testing `landmark-one-main`, `landmark-unique`, `heading-order`, `label-content-name-mismatch`, and `color-contrast` in `en`, `te`, `hi` (and `ta`, `kn` once wired). |
