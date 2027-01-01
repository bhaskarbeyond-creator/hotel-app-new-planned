# AtithiOps V4 — UI/UX Polish Contract (`AGENCY` & `WORKER`)

## 1. Scope & Non-Negotiable Visual Baseline
- **Surfaces Covered:** `AGENCY` (**69 destinations**) and `WORKER` (**48 destinations**).
- **Light Mode ONLY:** Zero `dark:` Tailwind classes, zero dark-surface tokens, and crisp light surfaces (`#FFFFFF` cards on `#F8FAFC` / `#F1F5F9` canvas with `#0F172A` primary ink).
- **WCAG 2.1 AA Accessibility:** Body copy `>= 4.5:1` contrast, large headings/status icons `>= 3.0:1`, visible `2px` focus rings on keyboard/switch navigation, semantic `<button>` / `<a>` / `<label>` elements.
- **375px Mobile Baseline:** Zero horizontal overflow at `375px` viewport width; single-column stacked cards with `16px` horizontal page padding and `>= 12px` vertical spacing between tap controls.

## 2. Mobile Touch Targets (`48x48px` Worker Standard)
- Every interactive control on `WORKER` flows (shift accept, GPS check-in, SOS trigger, grievance file, language switcher, payout receipt expand) MUST measure at least **`48x48px`** (`min-h-[48px] min-w-[48px]` / `h-12`).
- Secondary icon buttons on `AGENCY` desktop tables MUST still maintain **`>= 44x44px`** hit areas on touch breakpoints (never `h-6 w-6` or `p-0` naked icon buttons).

## 3. Trust Badge Placement (`₹0 Worker Fee · Direct Bank DBT · No Wallet`)
Place the immutable light-mode emerald/teal trust badge — **`₹0 Worker Fee · Direct Bank DBT · No Wallet`** — directly above or adjacent to:
1. Shift invitation accept CTA and hourly/shift gross payout readout (`WORKER`).
2. Bank account verification / NPCI DBT onboarding summary (`WORKER`).
3. Shift billing vs worker payout split breakdown (`AGENCY` roster dispatch & settlement screen), showing agency margin clearly separate from full worker DBT pay (`₹0` worker deduction).
- Never use misleading wallet wording (`worker wallet`, `add money`, `withdraw fee`, `platform fee deducted`) in worker copy.

## 4. 5-Locale `+35%` Text Expansion Overflow Guard (`en`, `te`, `hi`, `ta`, `kn`)
Telugu (`te`), Hindi (`hi`), Tamil (`ta`), and Kannada (`kn`) labels regularly run **25%–35% wider** than English:
- **Never apply `truncate` or `overflow-hidden` to shift pay figures (`₹`), shift start/end times, or legal/consent headings.**
- Buttons and status tags MUST allow `whitespace-normal leading-snug py-2.5` or flexible `min-h-[48px]` auto-growth rather than fixed `h-10 overflow-hidden` clipping.
- Always route alert/banner/toast strings through `t('...')` i18n keys with verified placeholder parity (`{amount}`, `{time}`).

## 5. Offline Shift Check-In Banner & Retry Queue UX
- Hospitality basements and banquet halls often lose cellular signal during clock-in.
- When `navigator.onLine === false` or check-in submission hits network timeout:
  - Render a high-contrast amber warning banner (`bg-amber-50 border-amber-300 text-amber-950`) stating honestly that check-in is **Queued Offline** (never display a false green "Confirmed" tick).
  - Show exact local capture timestamp, queued item count, an explicit **Retry Sync Now** (`48px` tall) button, and auto-flush idempotently when connectivity returns.

## 6. Agency-Maker / Admin-Checker Visual Clarity
- For roster adjustments, worker credential uploads, and attendance dispute resolutions submitted by `AGENCY` (**Maker**):
  - Display a two-step provenance chip row: `Submitted by AGENCY (Maker)` → `Pending/Verified by ADMIN (Checker)`.
  - Disable self-approval UI affordances visually and label `ADMIN` verification timestamps clearly in IST (`UTC+05:30`).
