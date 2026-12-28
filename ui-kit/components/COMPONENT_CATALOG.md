# AtithiOps V3.4.2 — Universal 100% UI Kit Component Catalog (`100` Canonical Elements × `17` States × `3` Platforms)

> **Version:** `3.4.2` · **Format:** DTCG-inspired AtithiOps token format (`$value`, `$type`, `$extensions.com.atithiops`; pragmatic hex/number/CSS-string leaves) · **Coverage:** Complete **universal design system** covering **every standard element** for **Web (React/CSS)**, **Android (Jetpack Compose M3)**, and **iOS (SwiftUI HIG)**.
> **Mode:** **Light Mode ONLY (NO dark mode).**
> **Touch Targets:** Web `44×44px` · iOS `44×44pt` · Android `48×48dp` (**always `minHeight`, never fixed `height`** for Indic matra safety at 200% scale).
> **Accessibility:** WCAG 2.1 AA (`>= 4.5:1` text, `>= 3.0:1` UI/icons, keyboard roving `tabIndex`, `focus-visible`, screen-reader labels, reduced motion).
> **Icons:** Single shared geometric **AtithiOps Brand Mark** across all platforms; UI system icons are native-idiomatic (`lucide-react` Web-only `1.75px` stroke · `Material Symbols Rounded` Android · `SF Symbols` iOS). See `ui-kit/tokens/media-packs.json#/icons`.

---

## 1. Foundations & Core Primitives (`8`)
| # | Element | Web | Android (Compose) | iOS (SwiftUI) | Contract |
|---:|---|---|---|---|---|
| 1 | `ColorToken` | CSS var | `ColorScheme` | `Color` | Light-only, contrast-verified pairs (15/15 AA) |
| 2 | `TypographyScale` | Font classes | `Typography` | `Font` + Dynamic Type | `Fraunces` + `Inter` + `IBM Plex Mono` (`tnum`), Indic lh `1.45/1.6/1.55` |
| 3 | `SpacingGrid` | `4px` / `8px` | `4dp` / `8dp` | `4pt` / `8pt` | Zero arbitrary magic offsets |
| 4 | `ElevationSurface` | Hairline + shadow | `Surface(tonalElevation)` | `.aoElevation(...)` | Canonical 5 levels (`0`..`4`) |
| 5 | `BorderRadius` | `8..999px` | `Shapes` | `RoundedRectangle` | Consistent corner hierarchy |
| 6 | `Divider` | `<hr>` | `HorizontalDivider` | `Divider()` | `1px #E2DED6` warm hairline |
| 7 | `Icon` | `lucide-react` (`1.75px` Web-only) | `Material Symbols Rounded` (w400) | `SF Symbols` (Reg/Med) | `14/16/20/24/32px`, native optical weight |
| 8 | `BrandMonogram` | Inline SVG mark | VectorDrawable XML | PDF/SVG Asset Catalog | Single canonical shared emblem across all apps |

## 2. Layout & Responsive Grid (`8`)
| # | Element | Web | Android | iOS | Contract |
|---:|---|---|---|---|---|
| 9 | `Container` | Max-width wrapper | `BoxWithConstraints` | `GeometryReader` | `xs..2xl` responsive margins |
| 10 | `Grid12` | CSS Grid 12-col | `LazyVerticalGrid` | `LazyVGrid` | Asymmetric bento support |
| 11 | `Stack` | Flex row/col | `Row` / `Column` | `HStack` / `VStack` | Strict `gap` tokens |
| 12 | `ScrollArea` | Custom thin scroll | `verticalScroll` | `ScrollView` | Momentum + safe-area insets |
| 13 | `SurfaceCard` | `.ao-card` | `ElevatedCard` | `GroupBox` / Card | Default / tonal / interactive |
| 14 | `SplitPane` | Resizable 2-pane | `ListDetailPaneScaffold` | `NavigationSplitView` | Collapses cleanly on mobile |
| 15 | `AspectRatioBox` | `aspect-ratio` | `Modifier.aspectRatio` | `.aspectRatio()` | Prevents CLS layout shift |
| 16 | `StickyFooterBar` | `position: sticky` | `Scaffold(bottomBar)` | `.safeAreaInset` | Always clears home indicator + IME |

## 3. Navigation (`10`)
| # | Element | Web | Android | iOS | Contract |
|---:|---|---|---|---|---|
| 17 | `TopAppBar` | `<header>` | `TopAppBar` | `.toolbar` | Max 1 primary + 2 secondary actions |
| 18 | `SideNavRail` | 212px rail | `NavigationRail` | Sidebar | Collapses to drawer `<980px` |
| 19 | `NavigationDrawer` | Slide-over `<nav>` | `ModalNavigationDrawer` | Sheet menu | Focus trap + Esc close |
| 20 | `BottomTabBar` | 68px frosted dock | `NavigationBar` (`48dp`) | `TabView` (`44pt`) | 3–5 primary destinations max |
| 21 | `Tabs` | Roving `tabIndex` | `PrimaryTabRow` | `Picker(.segmented)` | `aria-controls` + arrow keys |
| 22 | `SegmentedControl` | Pill track | `SingleChoiceSegmentedButtonRow` | `Picker(.segmented)` | Instant toggle, no layout jump |
| 23 | `Breadcrumb` | `<nav aria-label>` | Text row | Path bar | Truncates middle gracefully |
| 24 | `Pagination` | Keyset / page | `LoadState` footer | `ProgressView` tail | Microsecond keyset compatible |
| 25 | `Stepper` | Wizard bar | Custom `Row` | Custom `HStack` | Completed / active / error / locked |
| 26 | `Link` | `<a>` | `ClickableText` | `Link` | Underline or clear petrol contrast |

## 4. Actions & Buttons (`8`)
| # | Element | Web | Android | iOS | Contract |
|---:|---|---|---|---|---|
| 27 | `ButtonPrimary` | Petrol gradient | `Button` | `.borderedProminent` | `>= 44px`/`48dp` `minHeight`, loading spinner |
| 28 | `ButtonSecondary` | Hairline ghost | `OutlinedButton` | `.bordered` | Clear hover/pressed/disabled |
| 29 | `ButtonTertiary` | Text action | `TextButton` | `.plain` | Still `>= 44px`/`48dp` hit area |
| 30 | `ButtonAccent` | Brass tint | `FilledTonalButton` | Tinted `Button` | Hospitality highlight CTA |
| 31 | `ButtonDanger` | Crimson tint/solid | Error `Button` | `.role(.destructive)` | Always paired with confirm for irreversible ops |
| 32 | `IconButton` | Square `44px` | `IconButton` (`48dp`) | `Button(label: Image)` | Mandatory `aria-label` / `contentDescription` |
| 33 | `FloatingActionButton` | Fixed bottom-end | `FloatingActionButton` | Floating overlay | Clears bottom dock + safe area |
| 34 | `SplitButton` | Primary + menu | Button + `DropdownMenu` | `Menu` | Primary action + secondary list |

## 5. Form Inputs & Controls (`12`)
| # | Element | Web | Android | iOS | Contract |
|---:|---|---|---|---|---|
| 35 | `TextField` | `<input type="text">` | `OutlinedTextField` | `TextField` | Label, helper, error, char count |
| 36 | `PasswordField` | Show/hide toggle | `PasswordVisualTransformation` | `SecureField` | Never logs or caches plaintext |
| 37 | `TextArea` | Auto-grow `<textarea>` | Multi-line `OutlinedTextField` | `TextEditor` | Max length + PII scrub hint |
| 38 | `NumberStepperInput` | `-` value `+` | Stepper row | `Stepper` | Exact integer validation |
| 39 | `CurrencyInput` | `₹` + `tabular-nums` | Formatted `OutlinedTextField` | Currency `TextField` | Integer paise internally |
| 40 | `PhoneInput` | `+91` masked input | Phone keyboard | `.keyboardType(.phonePad)` | Masks after submit; never echoed raw |
| 41 | `OtpCodeInput` | 6-box paste-ready | Custom 6-slot row | `.textContentType(.oneTimeCode)` | Cooldown timer + accessible label |
| 42 | `SearchBar` | Clear + shortcut `/` | `SearchBar` | `.searchable()` | Debounced + zero-results reset |
| 43 | `Checkbox` | Native + custom | `Checkbox` | Custom toggle box | Indeterminate state supported |
| 44 | `RadioGroup` | `<fieldset>` | `RadioButton` group | `Picker(.inline)` | Single choice + descriptions |
| 45 | `SwitchToggle` | `role="switch"` | `Switch` | `Toggle` | Instant feedback + disabled reason |
| 46 | `Slider` | Single / range | `Slider` / `RangeSlider` | `Slider` | Keyboard arrow step + value label |

## 6. Selection, Pickers & Menus (`9`)
| # | Element | Web | Android | iOS | Contract |
|---:|---|---|---|---|---|
| 47 | `SelectDropdown` | Accessible listbox | `ExposedDropdownMenuBox` | `Picker` | Typeahead + empty state |
| 48 | `MultiSelectComboBox` | Tag chips + search | Chip + sheet | Multi-pick list | Clear-all + count badge |
| 49 | `Autocomplete` | Async suggestion list | `DropdownMenu` | Search sheet | Loading + no-match states |
| 50 | `DatePicker` | Calendar popover | `DatePickerDialog` | `DatePicker` | `Asia/Kolkata` IST-aware |
| 51 | `DateRangePicker` | Dual calendar | `DateRangePicker` | Dual `DatePicker` | Min/max constraints |
| 52 | `TimePicker` | 12h/24h IST | `TimePicker` | `DatePicker(.hourAndMinute)` | Shift-window friendly |
| 53 | `ContextMenu` | Right-click / `⋮` | `DropdownMenu` | `.contextMenu` | Keyboard Esc + arrow keys |
| 54 | `CommandPalette` | `⌘K` modal | Search action sheet | Spotlight-style sheet | Quick jump & keyboard-first |
| 55 | `LanguageSelectorPill` | `EN · తెలుగు · हिन्दी` | `SegmentedButton` | `Picker(.segmented)` | Flagless, persists preference |

## 7. Data Display & Tables (`10`)
| # | Element | Web | Android | iOS | Contract |
|---:|---|---|---|---|---|
| 56 | `Avatar` | Image / initials / ring | `Box` + `AsyncImage` | `AsyncImage` / Circle | Mask-safe initials fallback |
| 57 | `AvatarGroup` | Overlapping stack | Offset `Row` | Negative-spacing `HStack` | `+N` overflow chip |
| 58 | `StatusPill` | Tinted + dot + border | `AssistChip` | Capsule badge | Never low-contrast white-on-gold |
| 59 | `TagChip` | Removable pill | `InputChip` | Capsule + `×` | `44px`/`48dp` dismiss hit target |
| 60 | `DataTable` | `@tanstack/react-table` | Card list fallback | `Table` / `List` | Sort, filter, sticky col, card fallback `≤640px` |
| 61 | `KeyValueList` | `<dl>` | 2-col `Row` list | `LabeledContent` | Hairline separated, mono values |
| 62 | `Accordion` | `<details>` / panel | Animated expand | `DisclosureGroup` | `aria-expanded`, smooth height |
| 63 | `TimelineFeed` | Vertical rail + dots | Custom `Column` | Timeline `VStack` | Append-only audit events |
| 64 | `CodeDiffViewer` | Inline `- / +` | Styled text rows | `AttributedString` | Maker-checker before/after diff |
| 65 | `MaskedIdentifierChip` | `••••4821` | `AssistChip` | Mono capsule | Zero raw PII / PAN / Aadhaar |

## 8. Data Visualization (`8`)
| # | Element | Web | Android | iOS | Contract |
|---:|---|---|---|---|---|
| 66 | `MetricHeroCard` | Display KPI + delta | `Card` + canvas | Card + chart | Never bare number without context |
| 67 | `Sparkline` | SVG path + range | `Canvas` | Swift Charts `LineMark` | Mandatory time window + min/max |
| 68 | `RadialProgressRing` | SVG arc | `Canvas` arc | Swift Charts / `Circle.trim` | Accessible text equivalent |
| 69 | `BarChart` | SVG / ECharts | `Canvas` / Vico | Swift Charts `BarMark` | `tabular-nums` + labeled axes |
| 70 | `DonutChart` | SVG thin-stroke | `Canvas` | `SectorMark` | Legend + center total + % |
| 71 | `StepDropFunnel` | Stepped bars | Custom layout | Custom bars | Exact per-step `%` drop + cumulative `%` |
| 72 | `WaterfallChart` | Floating bars | Custom `Canvas` | Swift Charts `BarMark` | Reconciles to exact integer paise |
| 73 | `HeatmapMatrix` | Grid + legend | `LazyVerticalGrid` | `Grid` | Explicit legend + k-anonymity `≥ 5` + differencing protection |

## 9. Feedback, Overlays & Dialogs (`9`)
| # | Element | Web | Android | iOS | Contract |
|---:|---|---|---|---|---|
| 74 | `ModalDialog` | `<dialog>` focus-trap | `AlertDialog` | `.sheet` / `.alert` | Esc closes, restores focus |
| 75 | `ConfirmDialog` | Destructive confirm | `AlertDialog` | `.confirmationDialog` | Clear impact summary |
| 76 | `SlideOverDrawer` | Right-side sheet | `ModalBottomSheet` | `.sheet(detents)` | For shift close / row detail |
| 77 | `BottomSheet` | Mobile drag sheet | `ModalBottomSheet` | `.presentationDetents` | Drag handle + backdrop tap |
| 78 | `Popover` | Floating card | `Popup` | `.popover` | Auto-flips inside viewport |
| 79 | `Tooltip` | Hover + focus | `TooltipBox` | `.help()` | Never holds critical-only info |
| 80 | `BannerAlert` | Inline tinted bar | `Card` banner | Inline bar | Info / success / warn / danger / offline |
| 81 | `ToastSnackbar` | `role="status"` | `Snackbar` | Floating capsule | Auto-dismiss `4–6s`, undo optional |
| 82 | `ProgressSkeleton` | Shimmer block | Placeholder | `.redacted(reason: .placeholder)` | Respects reduced motion |

## 10. Messaging, Activity & Trust (`6`)
| # | Element | Web | Android | iOS | Contract |
|---:|---|---|---|---|---|
| 83 | `EmptyState` | Illustration + CTA | Centered `Column` | `ContentUnavailableView` | Uses `ui-kit/illustrations/*.svg` |
| 84 | `ErrorStateSafeId` | Error + trace ref | Card + retry | Error view + copy ID | Zero stack traces or secrets |
| 85 | `NotificationCenter` | Bell + popover list | Sheet list | Inbox list | Unread dot + mark-read |
| 86 | `SyncStatusIndicator` | `Synced` / `Queue N` | Top chip | Toolbar badge | Always honest live status |
| 87 | `ZeroFeeTrustShield` | Emerald banner | Tonal card | Shield row | `₹0 Worker Fee Forever` |
| 88 | `GuaranteedPaySplitCard` | Base vs conditional | Split card | Split row | Never merges conditional bonus into guaranteed pay |

## 11. Media, Capture, Maps & Files (`6`)
| # | Element | Web | Android | iOS | Contract |
|---:|---|---|---|---|---|
| 89 | `FileDropzone` | Drag/drop + browse | Document picker | `fileImporter` | Max size, type check, PII reject summary |
| 90 | `ImageHeroCard` | Photo + dark scrim | `AsyncImage` + gradient | `AsyncImage` + gradient | `>= 4.5:1` text over bottom scrim |
| 91 | `QrScannerView` | Camera + manual fallback | CameraX / ML Kit | AVFoundation | Offline-queue compatible |
| 92 | `SignaturePad` | Canvas draw + clear | `Canvas` stroke | PencilKit / Path | Undo/clear + accessible confirm |
| 93 | `CoarseZoneMap` | Local zone SVG | Compose Canvas | SwiftUI Shape/Path | **Zero exact GPS + k>=5 + differencing guards** |
| 94 | `Carousel` | Swipeable cards | `HorizontalPager` | `TabView(.page)` | Arrow buttons + dots + reduced motion |

## 12. Workforce & Hospitality Domain Signatures (`6`)
| # | Element | Web | Android | iOS | Contract |
|---:|---|---|---|---|---|
| 95 | `SwipeToScanQrDock` | Track + thumb + tap | Draggable + `Button` | `DragGesture` + `Button` | Mandatory non-drag tap fallback for a11y |
| 96 | `QuickActionPair` | `Running Late` / `SOS` | Equal-width `Row` | Equal-width `HStack` | `>= 44px`/`48dp` height, crimson SOS |
| 97 | `MakerCheckerDiffCard` | Diff + disabled self-approve | Card + guarded CTA | Card + guarded CTA | Visually disabled with `403` explanation |
| 98 | `VenueScheduleGantt` | Time-axis swimlanes | Horizontal scroll bar | Horizontal timeline | `NOW` marker + Team Lead diamond |
| 99 | `CityReadinessMatrix` | Table + `✓`/`…`/`—` | Card matrix | `Grid` | Explicit legend + numeric score (`3/5`) |
| 100 | `ComplianceCountdownRing` | IST expiry arc | `Canvas` arc | `Circle.trim` | Days left + `HARD_BLOCK` warning |

---

## Per-Family Default 17-State Applicability Matrix

Legend: **`✓`** Applicable & required · **`—`** Not Applicable (structural/non-interactive) · **`↑`** Inherits family cell in per-component table below.

States: `default` · `hover` · `focus` · `active` · `disabled` · `loading` · `empty` · `error` · `success` · `warning` · `selected` · `checked` · `indeterminate` · `readonly` · `skeleton` · `offline` · `pressed`

| Family | def | hov | foc | act | dis | load | emp | err | suc | wrn | sel | chk | ind | ro | skl | off | prs |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| **F1** Foundations & Primitives (`1–8`) | ✓ | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| **F2** Layout & Responsive Grid (`9–16`) | ✓ | — | — | — | — | — | — | — | — | — | — | — | — | — | ✓ | — | — |
| **F3** Navigation (`17–26`) | ✓ | ✓ | ✓ | ✓ | ✓ | — | — | — | — | — | ✓ | — | — | — | — | ✓ | ✓ |
| **F4** Actions & Buttons (`27–34`) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — | — | — | — | — | — | — | — | — | ✓ | ✓ |
| **F5** Form Inputs & Controls (`35–46`) | ✓ | ✓ | ✓ | ✓ | ✓ | — | — | ✓ | ✓ | ✓ | — | — | — | ✓ | — | ✓ | ✓ |
| **F6** Selection, Pickers & Menus (`47–55`) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — | — | ✓ | — | — | ✓ | — | ✓ | ✓ |
| **F7** Data Display & Tables (`56–65`) | ✓ | — | — | — | — | ✓ | ✓ | ✓ | ✓ | ✓ | — | — | — | ✓ | ✓ | ✓ | — |
| **F8** Data Visualization (`66–73`) | ✓ | ✓ | ✓ | — | — | ✓ | ✓ | ✓ | — | ✓ | — | — | — | ✓ | ✓ | ✓ | — |
| **F9** Feedback, Overlays & Dialogs (`74–82`) | ✓ | — | ✓ | ✓ | — | ✓ | — | ✓ | ✓ | ✓ | — | — | — | — | — | ✓ | — |
| **F10** Messaging, Activity & Trust (`83–88`) | ✓ | — | — | — | — | ✓ | ✓ | ✓ | ✓ | ✓ | — | — | — | ✓ | ✓ | ✓ | — |
| **F11** Media, Capture, Maps & Files (`89–94`) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — | — | — | — | ✓ | ✓ | ✓ |
| **F12** Domain Signatures (`95–100`) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — | — | ✓ | ✓ | ✓ | ✓ |

---

## Per-Component × 17-State Specification Matrix (All `100` Canonical Elements)

Every single element `#1`–`#100` explicitly declares its state contract (`↑` = inherits family default, `✓` = override **enabled**, `—` = override **N/A**) with concrete component-specific overrides/notes.

| # | Element (Family) | def | hov | foc | act | dis | load | emp | err | suc | wrn | sel | chk | ind | ro | skl | off | prs | Overrides & State Notes |
|---:|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|---|
| 1 | `ColorToken` (F1) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | DTCG-inspired token leaf; contrast-verified pairs only |
| 2 | `TypographyScale` (F1) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | Scales with Dynamic Type / `200%` Indic font |
| 3 | `SpacingGrid` (F1) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | Pure layout metric; `4px/4dp/4pt` base |
| 4 | `ElevationSurface` (F1) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | Levels `0..4`; shadow tint uses `#132532` ink |
| 5 | `BorderRadius` (F1) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | Static corner geometry (`8..999px`) |
| 6 | `Divider` (F1) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | Decorative `#E2DED6`; `aria-hidden` when redundant |
| 7 | `Icon` (F1) | ↑ | ↑ | ↑ | ↑ | ✓ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | `disabled` uses `#52606C`; decorative unless labeled |
| 8 | `BrandMonogram` (F1) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | Immutable single mark; never recolored dark/neon |
| 9 | `Container` (F2) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | — | ↑ | ↑ | Structural wrapper; no skeleton state |
| 10 | `Grid12` (F2) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ✓ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | `empty` renders `EmptyState` spanning full row |
| 11 | `Stack` (F2) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | — | ↑ | ↑ | Flex/Row/Column primitive; zero state chrome |
| 12 | `ScrollArea` (F2) | ↑ | ↑ | ✓ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | — | ↑ | ↑ | `focus` ring on keyboard-scrollable region |
| 13 | `SurfaceCard` (F2) | ↑ | ✓ | ✓ | ✓ | ✓ | ↑ | ✓ | ✓ | ✓ | ✓ | ✓ | ↑ | ↑ | ↑ | ↑ | ✓ | ✓ | Interactive card variant enables full hover/focus/press/select/status |
| 14 | `SplitPane` (F2) | ↑ | ✓ | ✓ | ✓ | ↑ | ↑ | ✓ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ✓ | Divider handle supports drag `active`/`focus`/`pressed` |
| 15 | `AspectRatioBox` (F2) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | `skeleton` prevents CLS before media loads |
| 16 | `StickyFooterBar` (F2) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ✓ | ↑ | ↑ | ↑ | ↑ | — | ✓ | ↑ | `offline` shows queued badge; clears safe-area + IME |
| 17 | `TopAppBar` (F3) | ↑ | — | — | — | — | ↑ | ↑ | ↑ | ↑ | ↑ | — | ↑ | ↑ | ↑ | ↑ | ↑ | — | Bar chrome non-interactive; child actions handle press; `offline` chip |
| 18 | `SideNavRail` (F3) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | `selected` uses `#E8F1F2` tint + petrol text |
| 19 | `NavigationDrawer` (F3) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | Focus trap; `Esc` closes and restores focus |
| 20 | `BottomTabBar` (F3) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | `44pt`/`48dp` minHeight; max 5 items |
| 21 | `Tabs` (F3) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | Roving `tabIndex` + arrow keys + `aria-selected` |
| 22 | `SegmentedControl` (F3) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | Active pill slides with `fast` (`160ms`) motion |
| 23 | `Breadcrumb` (F3) | ↑ | ↑ | ↑ | ↑ | — | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | Current leaf is `aria-current="page"` (`selected`) |
| 24 | `Pagination` (F3) | ↑ | ↑ | ↑ | ↑ | ↑ | ✓ | ↑ | ✓ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | Keyset tail shows `loading` spinner / retry `error` |
| 25 | `Stepper` (F3) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ✓ | ✓ | ✓ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | Steps reflect `error`, `success` (done), `warning` (review) |
| 26 | `Link` (F3) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | — | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | Never disabled silently; underline on hover/focus |
| 27 | `ButtonPrimary` (F4) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | `disabled` uses `#EFEEE9`/`#52606C`; `loading` locks double-submit |
| 28 | `ButtonSecondary` (F4) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | Border uses accessible `border.control` (`#7D766A`) |
| 29 | `ButtonTertiary` (F4) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | Text-only visual, still `>= 44px`/`48dp` hit area |
| 30 | `ButtonAccent` (F4) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | Brass tint (`#7A4E14` on `#FBF4E6`, `6.55:1`) |
| 31 | `ButtonDanger` (F4) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ✓ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | Always pairs irreversible ops with `ConfirmDialog` |
| 32 | `IconButton` (F4) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ✓ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | Optional `selected` toggle (e.g., bookmark/mute); mandatory label |
| 33 | `FloatingActionButton` (F4) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | Elevation `3`; clears bottom tab bar + safe area |
| 34 | `SplitButton` (F4) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ✓ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | Menu trigger tracks open (`selected`/`active`) state |
| 35 | `TextField` (F5) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | `border.control` boundary; helper + `aria-describedby` error |
| 36 | `PasswordField` (F5) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | Show/hide toggle button; zero plaintext logging |
| 37 | `TextArea` (F5) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | Auto-grow; `warning` near max length / PII pattern hint |
| 38 | `NumberStepperInput` (F5) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | — | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | Exact integer min/max clamps `-`/`+` to `disabled` |
| 39 | `CurrencyInput` (F5) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | `tabular-nums`, integer paise internally |
| 40 | `PhoneInput` (F5) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | Masks to `••••XXXX` in `readonly` post-submit view |
| 41 | `OtpCodeInput` (F5) | ↑ | ↑ | ↑ | ↑ | ↑ | ✓ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | `loading` during verify; cooldown `disabled` on resend |
| 42 | `SearchBar` (F5) | ↑ | ↑ | ↑ | ↑ | ↑ | ✓ | ✓ | ↑ | — | — | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | Shows `loading` during async query + `empty` zero-results hint |
| 43 | `Checkbox` (F5) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | — | — | ↑ | ✓ | ✓ | ↑ | ↑ | ↑ | ↑ | Full tri-state: unchecked, `checked`, `indeterminate` |
| 44 | `RadioGroup` (F5) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | — | — | ✓ | ✓ | ↑ | ↑ | ↑ | ↑ | ↑ | Mutual exclusion; arrow keys move `checked`/`selected` |
| 45 | `SwitchToggle` (F5) | ↑ | ↑ | ↑ | ↑ | ↑ | ✓ | ↑ | ↑ | — | ↑ | ↑ | ✓ | ↑ | ↑ | ↑ | ↑ | ↑ | `role="switch"`; `checked` = ON; `loading` during server save |
| 46 | `Slider` (F5) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | — | — | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | Arrow-key step + `aria-valuenow` label |
| 47 | `SelectDropdown` (F6) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | `aria-expanded` + typeahead + empty listbox state |
| 48 | `MultiSelectComboBox` (F6) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ✓ | ✓ | ↑ | ↑ | ↑ | ↑ | `indeterminate` "Select all" header + checked rows |
| 49 | `Autocomplete` (F6) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | Debounced async fetch; stale-response guard |
| 50 | `DatePicker` (F6) | ↑ | ↑ | ↑ | ↑ | ↑ | — | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | `Asia/Kolkata` IST; out-of-range dates `disabled` |
| 51 | `DateRangePicker` (F6) | ↑ | ↑ | ↑ | ↑ | ↑ | — | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | Highlights start/end (`selected`) and in-between span |
| 52 | `TimePicker` (F6) | ↑ | ↑ | ↑ | ↑ | ↑ | — | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | 12h/24h IST shift-window validation |
| 53 | `ContextMenu` (F6) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | — | ↑ | ↑ | ↑ | ✓ | ↑ | — | ↑ | ↑ | ↑ | Checkable menu items support `checked`; `Esc` closes |
| 54 | `CommandPalette` (F6) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | — | ↑ | ↑ | ↑ | Elevation `4`; `⌘K` opens, arrow keys highlight `selected` |
| 55 | `LanguageSelectorPill` (F6) | ↑ | ↑ | ↑ | ↑ | — | — | — | — | ↑ | ↑ | ↑ | ✓ | ↑ | — | ↑ | — | ↑ | Works `offline` too; `EN · తెలుగు · हिन्दी` flagless |
| 56 | `Avatar` (F7) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ✓ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | — | ↑ | `empty`/`error` falls back to mask-safe initials |
| 57 | `AvatarGroup` (F7) | ↑ | ✓ | ✓ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | — | ↑ | `+N` overflow chip opens hover/click popover |
| 58 | `StatusPill` (F7) | ↑ | ↑ | ↑ | ↑ | ↑ | — | — | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | — | ✓ | ↑ | Semantic border + dot + `>= 6.5:1` foreground |
| 59 | `TagChip` (F7) | ↑ | ✓ | ✓ | ✓ | ✓ | ↑ | — | ↑ | ↑ | ↑ | ✓ | ↑ | ↑ | ↑ | — | ↑ | ✓ | Interactive filter/removable chip (`44px`/`48dp` dismiss target) |
| 60 | `DataTable` (F7) | ↑ | ✓ | ✓ | ✓ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ✓ | ✓ | ✓ | ↑ | ↑ | ↑ | ↑ | Row hover/focus/select + header checkbox `indeterminate`; card view `≤640px` |
| 61 | `KeyValueList` (F7) | ↑ | ↑ | ↑ | ↑ | ↑ | — | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | Tabular mono values; masks sensitive IDs |
| 62 | `Accordion` (F7) | ↑ | ✓ | ✓ | ✓ | ✓ | ↑ | ↑ | ↑ | ↑ | ↑ | ✓ | ↑ | ↑ | ↑ | ↑ | ↑ | ✓ | Header toggles `aria-expanded` (`selected`/`active`) |
| 63 | `TimelineFeed` (F7) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | Append-only audit events with status dots |
| 64 | `CodeDiffViewer` (F7) | ↑ | ↑ | ↑ | ↑ | ↑ | — | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | Before/after maker-checker diff; `-`/`+` accessible prefix |
| 65 | `MaskedIdentifierChip` (F7) | ↑ | ✓ | ✓ | ↑ | ↑ | — | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | — | — | ↑ | Shows `••••4821` only; optional copy-masked feedback |
| 66 | `MetricHeroCard` (F8) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ✓ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | Adds `success` delta tint; never bare KPI without window/unit |
| 67 | `Sparkline` (F8) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | Hover/focus tooltip with min/max & IST time window |
| 68 | `RadialProgressRing` (F8) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ✓ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | Screen-reader text equivalent + `success` when `100%` |
| 69 | `BarChart` (F8) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ✓ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | Cross-filter `selected` bar; `brassChart` `#8C6226` `5.32:1` |
| 70 | `DonutChart` (F8) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ✓ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | Slice `selected` syncs with legend; shows center total |
| 71 | `StepDropFunnel` (F8) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | Always shows cumulative `%` AND exact per-step `%` drop |
| 72 | `WaterfallChart` (F8) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | Reconciles to exact integer paise (positive/negative/total) |
| 73 | `HeatmapMatrix` (F8) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ✓ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | Hatched `kSuppressed` cells (`k>=5`) + rounded buckets |
| 74 | `ModalDialog` (F9) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | — | ↑ | ↑ | Elevation `4`; focus trap + `Esc` close + restore focus |
| 75 | `ConfirmDialog` (F9) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | — | ↑ | ↑ | Destructive impact summary; primary confirms disabled while loading |
| 76 | `SlideOverDrawer` (F9) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ✓ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ✓ | ↑ | ↑ | Supports `empty`/`skeleton` while fetching shift/row detail |
| 77 | `BottomSheet` (F9) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ✓ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ✓ | ↑ | ✓ | Drag handle `pressed` + `sheet` (`320ms`) slide curve |
| 78 | `Popover` (F9) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | — | ↑ | ↑ | Elevation `3`; auto-flips inside viewport bounds |
| 79 | `Tooltip` (F9) | ↑ | ✓ | ↑ | — | ↑ | — | ↑ | — | — | — | ↑ | ↑ | ↑ | ↑ | — | — | ↑ | Opens on `hover` or `focus`; never holds critical-only info |
| 80 | `BannerAlert` (F9) | ↑ | ↑ | ↑ | ↑ | ↑ | — | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | — | ↑ | ↑ | Persistent inline alert; never auto-dismisses errors |
| 81 | `ToastSnackbar` (F9) | ↑ | ✓ | ↑ | ↑ | ↑ | — | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | — | ↑ | ✓ | `role="status"`; hover pauses auto-dismiss (`4–6s`); optional undo |
| 82 | `ProgressSkeleton` (F9) | ↑ | ↑ | ↑ | — | ↑ | ✓ | ↑ | — | — | — | ↑ | ↑ | ↑ | ↑ | ✓ | ↑ | ↑ | Static block when `prefers-reduced-motion: reduce` |
| 83 | `EmptyState` (F10) | ↑ | ↑ | ↑ | ↑ | ↑ | — | ↑ | — | — | — | ↑ | ↑ | ↑ | ↑ | — | ↑ | ↑ | Always pairs `ui-kit/illustrations/*.svg` + next-action CTA |
| 84 | `ErrorStateSafeId` (F10) | ↑ | ↑ | ↑ | ↑ | ↑ | — | — | ↑ | — | — | ↑ | ↑ | ↑ | ↑ | — | ↑ | ↑ | Shows human message + copyable safe trace ID (zero stack/secret) |
| 85 | `NotificationCenter` (F10) | ↑ | ✓ | ✓ | ✓ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ✓ | ↑ | ↑ | ↑ | ↑ | ↑ | ✓ | Unread dot + mark-read interaction + empty inbox SVG |
| 86 | `SyncStatusIndicator` (F10) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | — | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | — | ↑ | ↑ | Honest live status: `Synced`, `Syncing…`, `Queue N`, `Error` |
| 87 | `ZeroFeeTrustShield` (F10) | ↑ | ↑ | ↑ | ↑ | ↑ | — | — | — | ↑ | — | ↑ | ↑ | ↑ | ↑ | — | ↑ | ↑ | Immutable `₹0 Worker Fee Forever` emerald trust banner |
| 88 | `GuaranteedPaySplitCard` (F10) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | Visually separates guaranteed pay from conditional incentives |
| 89 | `FileDropzone` (F11) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ✓ | ↑ | ↑ | ↑ | — | ↑ | ↑ | Drag-over (`selected`/`active`) + size/type/PII reject summary |
| 90 | `ImageHeroCard` (F11) | ↑ | ↑ | ↑ | ↑ | — | ↑ | ✓ | ✓ | — | — | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | Gradient scrim enforces `>= 4.5:1` text; fallback SVG on error |
| 91 | `QrScannerView` (F11) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | Camera-denied fallback -> manual code; queues scans `offline` |
| 92 | `SignaturePad` (F11) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ✓ | — | ↑ | ↑ | `readonly` displays locked signed image; clear/undo controls |
| 93 | `CoarseZoneMap` (F11) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | — | ↑ | ✓ | ↑ | ↑ | ✓ | ↑ | ↑ | ↑ | Zero exact GPS; hatch-filled `kSuppressed` + rounded buckets |
| 94 | `Carousel` (F11) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | — | — | ✓ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | Arrow buttons + dot `selected`; disables auto-slide on reduced motion |
| 95 | `SwipeToScanQrDock` (F12) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | — | ↑ | ↑ | ↑ | — | ↑ | ↑ | — | ↑ | ↑ | ↑ | Mandatory non-drag tap button fallback for accessibility |
| 96 | `QuickActionPair` (F12) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | — | ↑ | ↑ | ↑ | — | ↑ | ↑ | — | ↑ | ↑ | ↑ | Equal-width `Running Late` / crimson `SOS` (`>= 44px`/`48dp`) |
| 97 | `MakerCheckerDiffCard` (F12) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | — | ↑ | ↑ | ↑ | — | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | Self-approve strictly `disabled` with `403` human explanation |
| 98 | `VenueScheduleGantt` (F12) | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | `NOW` marker + Team Lead diamond + swimlane `selected` |
| 99 | `CityReadinessMatrix` (F12) | ↑ | ↑ | ↑ | ↑ | — | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | ✓ | ✓ | ↑ | ↑ | ↑ | ↑ | Explicit `✓`/`…`/`—` legend + numeric score (`3/5`) |
| 100 | `ComplianceCountdownRing` (F12) | ↑ | ↑ | ↑ | ↑ | — | ↑ | ↑ | ↑ | ↑ | ↑ | — | ↑ | ↑ | ↑ | ↑ | ↑ | ↑ | IST expiry arc; `error` = expired `HARD_BLOCK`, `warning` = `<14d` |

---

## Companion Screen / View-Level Runtime UX States (`17`)

In addition to the 17 component-level states above, every **data-backed screen/route** maps API and lifecycle outcomes cleanly:
`1. loading` · `2. empty` · `3. populated` · `4. partial` · `5. error-500` · `6. offline` · `7. 401-unauth` · `8. 403-forbidden` · `9. 409-conflict` · `10. 429-rate-limit` · `11. 503-maintenance` · `12. stale-data` · `13. batch-partial-success` · `14. session-expiry-draft-safe` · `15. prepaid-exhausted` · `16. doc-expired-hard-block` · `17. success-toast` (`role="status"`).
