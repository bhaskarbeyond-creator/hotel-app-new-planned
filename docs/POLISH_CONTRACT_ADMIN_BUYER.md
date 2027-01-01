# AtithiOps V4 — ADMIN & BUYER UI/UX Polish Contract

Authoritative Light-Mode UI/UX polish contract for **`ADMIN`** (70 navigation destinations) and **`BUYER`** (68 navigation destinations) surfaces, aligned with `docs/UI_LIGHT_MODE_AND_PERF_BASELINES.md` and live workspace design tokens in `src/index.css`, `vite.config.ts`, `src/App.tsx`, and `src/i18n/`.

> **Scope & Roles:** Light Mode only (`#F7F5F0` Warm Ivory canvas). Strictly 4 roles (`ADMIN`, `BUYER`, `AGENCY`, `WORKER`). 5 target Indian locales (`en`, `te`, `hi`, `ta`, `kn`). Zero secrets or raw PII in DOM copy.

---

## 1. Light-Mode Surface & Elevation Tokens

All `ADMIN` and `BUYER` screens MUST render exclusively in Light Mode:
- **Zero `dark:` utilities** or `.dark` selectors anywhere in TSX/CSS.
- **Canvas & Surfaces (`src/index.css`):**
  - App canvas: `--ao-canvas` (`#F7F5F0` Warm Ivory)
  - Primary card / data surface: `--ao-surface` (`#FFFFFF`) with crisp hairline border (`--ao-border`)
  - Secondary recessed toolbar / table header: `--ao-surface-muted`
  - Modal / drawer / popover elevation: `--ao-surface-elevated` with soft neutral shadow (never harsh pure black `#000` drop-shadows)
- **WCAG 2.1 AA Contrast & Focus:**
  - Body text contrast `>= 4.5:1`; large headings & interactive borders/icons `>= 3.0:1`.
  - Visible keyboard focus ring (`.ao-focus`) on every button, link, input, tab, and row action.

---

## 2. Sticky Header & Unique `<nav aria-label="...">` Landmarks

- **Header Budget:** Sticky top header capped at `<= 56px` on `375px` mobile and `<= 64px` on desktop, leaving vertical viewport room for operational tables and shift rosters.
- **Heading Hierarchy:** Exactly one `<h1>` per active route/tab summarizing the current `ADMIN` or `BUYER` workspace.
- **Unique `<nav>` Landmarks:**
  - Every `<nav>` MUST define a non-empty, unique `aria-label` (or `aria-labelledby`), e.g.:
    - `<nav aria-label="Primary buyer workspace navigation">`
    - `<nav aria-label="Invoice table pagination">`
    - `<nav aria-label="Compliance audit sections">`
  - Duplicate or unlabeled `<nav>` blocks are rejected by `server/v4AdminBuyerPolishRules.ts`.

---

## 3. `375px` Mobile Table -> Card Collapse Patterns

Desktop operational tables (`ADMIN` payout reconciliation, GST ledger, DSAR queue; `BUYER` shift rosters, attendance sign-off, invoice approvals) MUST never overflow `375x812` viewports (`<= 1px` horizontal scroll tolerance):
- **Mandatory Collapse Pattern:**
  - Hide multi-column `<table>` below `768px` (`hidden md:block`) OR wrap in responsive container while rendering a stacked mobile card list (`md:hidden`) showing primary ID, status badge, INR `BigInt` total, and primary action.
  - **No Wide Fixed Widths:** Unprefixed classes like `w-[480px]` or `min-w-[600px]` or CSS `width: 500px;` without `max-w-full` / responsive breakpoint prefix (`md:w-[480px]`) are rejected.
  - **Touch Targets:** Minimum `44x44px` (`min-h-11 min-w-11`) for all icon buttons, drawer toggles, pagination arrows, and row action triggers.
  - **Icon-Only Buttons:** Every icon-only `<button>` MUST carry an explicit `aria-label` (or `<span className="sr-only">`).

---

## 4. Required Async States (Empty, Loading, Error, Offline)

Every `ADMIN` (70 dests) and `BUYER` (68 dests) view MUST implement all four operational states cleanly:
1. **Loading:** Structural skeleton placeholders matching final card/row height (`aria-busy="true"`) to avoid layout shift.
2. **Empty:** Explanatory plain-language message + safe next action button (never an unlabelled blank panel).
3. **Error:** Non-destructive inline alert banner (`role="alert"`) with retry action and masked correlation ref (zero stack traces, zero SQL fragments, zero raw secrets).
4. **Offline:** Clear top/inline offline advisory banner disabling irreversible financial submissions cleanly while preserving read-only cached views.

---

## 5. Exact `BigInt` INR `₹` Currency & GST Rules

- **INR Only (`₹`):** Every wage bill, agency fee, §194C TDS deduction, CGST/SGST/UTGST/IGST split, and DBT payout figure MUST format integer `BigInt` paise into Indian numbering (`₹1,25,000.00`).
- **Zero `$` / `USD`:** Hardcoded dollar symbols (`$`) or `USD` strings are flagged immediately by the polish linter.
- **Worker Fee Honesty:** `BUYER` shift & invoice summaries must never depict negative deductions or platform fees charged to workers (`₹0 worker fee`).

---

## 6. MFA Step-Up Dialog Clarity & Zero Dead Buttons

- **Dual-Control / High-Risk Modals:** `ADMIN` DSAR erasure, retention purge apply, invoice cancellation credit notes, and `BUYER` high-value payout approvals require an accessible modal (`role="dialog" aria-modal="true"`) stating:
  - Target entity & masked identifier (last 4 chars only)
  - Remaining MFA grant freshness window (`<= 15m`)
  - Distinct primary confirm vs explicit cancel button (`44x44px` minimum), keyboard `Escape` dismiss, focus return on close.
- **Zero Dead Buttons:** Empty stubs (`onClick={() => {}}`, lowercase `onclick=""`, `href="#"`) are strictly forbidden. Controls awaiting external provisioning MUST display honest status or `disabled` + `aria-disabled="true"` with clear remediation tooltip/copy.
- **5-Locale Hygiene (`en/te/hi/ta/kn`):** Zero raw i18n keys (`app.*`, `nav.*`), `undefined`, or `NaN` rendered in any supported Indian locale.
