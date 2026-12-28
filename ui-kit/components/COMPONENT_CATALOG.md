# AtithiOps V3 — Universal 100% UI Kit Component Catalog (`100` Canonical Elements × `3` Platforms)

> **Coverage:** Complete **universal design system** covering **every standard element** for **Web (React/CSS)**, **Android (Jetpack Compose M3)**, and **iOS (SwiftUI HIG)** — not limited to AtithiOps' current screens.
> **Mode:** **Light Mode ONLY (NO dark mode).**
> **Touch Targets:** Web `44×44px` · iOS `44×44pt` · Android `48×48dp`.
> **Accessibility:** WCAG 2.1 AA (`>= 4.5:1` text, `>= 3.0:1` UI/icons, keyboard roving `tabIndex`, `focus-visible`, screen-reader labels, reduced motion).
> **States:** Every interactive/data element implements relevant states from the **17 canonical UX states** at the bottom of this file.

---

## 1. Foundations & Core Primitives (`8`)
| # | Element | Web | Android (Compose) | iOS (SwiftUI) | Contract |
|---:|---|---|---|---|---|
| 1 | `ColorToken` | CSS var | `ColorScheme` | `Color` | Light-only, contrast-verified pairs |
| 2 | `TypographyScale` | Font classes | `Typography` | `Font` + Dynamic Type | `Fraunces` + `Inter` + `IBM Plex Mono` (`tnum`) |
| 3 | `SpacingGrid` | `4px` / `8px` | `4dp` / `8dp` | `4pt` / `8pt` | Zero arbitrary magic offsets |
| 4 | `ElevationSurface` | Hairline + shadow | `Surface(tonalElevation)` | `RoundedRectangle` | 5 levels (`0`..`4`) |
| 5 | `BorderRadius` | `8..999px` | `Shapes` | `RoundedRectangle` | Consistent corner hierarchy |
| 6 | `Divider` | `<hr>` | `HorizontalDivider` | `Divider()` | `1px #E2DED6` warm hairline |
| 7 | `Icon` | `lucide-react` | Material Symbols Rounded | SF Symbols | `14/16/20/24/32px`, `1.75px` stroke |
| 8 | `BrandMonogram` | SVG mark | `Box` / Vector | `ZStack` / Asset | Single canonical emblem across all apps |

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
| 16 | `StickyFooterBar` | `position: sticky` | `Scaffold(bottomBar)` | `.safeAreaInset` | Always clears home indicator |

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
| 27 | `ButtonPrimary` | Petrol gradient | `Button` | `.borderedProminent` | `>= 44px`/`48dp`, loading spinner |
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
| 69 | `BarChart` | SVG / Recharts | `Canvas` / Vico | Swift Charts `BarMark` | `tabular-nums` + labeled axes |
| 70 | `DonutChart` | SVG thin-stroke | `Canvas` | `SectorMark` | Legend + center total + % |
| 71 | `StepDropFunnel` | Stepped bars | Custom layout | Custom bars | Exact per-step `%` drop + cumulative `%` |
| 72 | `WaterfallChart` | Floating bars | Custom `Canvas` | Swift Charts `BarMark` | Reconciles to exact integer paise |
| 73 | `HeatmapMatrix` | Grid + legend | `LazyVerticalGrid` | `Grid` | Explicit legend + k-anonymity `≥ 5` |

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
| 83 | `EmptyState` | Illustration + CTA | Centered `Column` | `ContentUnavailableView` | Never blank canvas |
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
| 93 | `CoarseZoneMap` | Geo-bucket map | Map stub / tile | MapKit | **Zero exact GPS exposure** |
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

## Mandatory 17-State Universal UX Matrix
Every applicable component/view defines:
`1. loading` · `2. empty` · `3. populated` · `4. partial` · `5. error-500` · `6. offline` · `7. 401-unauth` · `8. 403-forbidden` · `9. 409-conflict` · `10. 429-rate-limit` · `11. 503-maintenance` · `12. stale-data` · `13. batch-partial-success` · `14. session-expiry-draft-safe` · `15. prepaid-exhausted` · `16. doc-expired-hard-block` · `17. success-toast` (`role="status"`).
