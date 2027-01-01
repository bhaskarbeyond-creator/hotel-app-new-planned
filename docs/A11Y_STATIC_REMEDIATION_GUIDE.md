# AtithiOps V4 — WCAG 2.1 AA & 5-Locale Static Remediation Guide (Wave C Pass — `15:01 IST`)

Prioritized static + visual accessibility remediation playbook engineered to run alongside the Wave C UI polishing pass across `src/` components and views (`390x844` mobile & `1440x900` desktop, strict Light Mode).

---

## 1. Prioritized Remediation Matrix

| Priority | Audit Rule / Check | WCAG 2.1 AA Criterion | Live `src/` Baseline (`154` files) | Exact Action / Fix Pattern |
|---|---|---|---|---|
| **P0 (Immediate Fix)** | `UNLABELED_INPUT` | `1.3.1` / `4.1.2` | **12 real hits found across 3 files** (out of `253` `<input>`): `CoreOpsPanel.tsx` (`9`), `DisputesOpsPanel.tsx` (`2`), `PrototypeView.tsx` (`1`) | Add explicit `<label htmlFor="...">` + `id="..."` or `aria-label="..."`. **Never** rely on `placeholder` alone. |
| **P0 (Immediate Guard)** | `CLICKABLE_STATIC_ELEMENT` | `2.1.1` / `4.1.2` | `0` hits currently; high regression risk during Wave C card polish | Never attach `onClick` to raw `<div>` or `<span>`. Prefer native `<button type="button">` or `<a href>`. If unavoidable on custom composite widgets, include interactive `role` (`button`/`tab`), `tabIndex={0}`, and `onKeyDown` handling `Enter` + `Space`. |
| **P0 (Immediate Guard)** | `DARK_TAILWIND_CLASS` | `1.4.3` Light-Mode Policy | `0` hits across `src/` JSX/TS/`index.css` | Strictly **Light Mode only**. Replace any `dark:*` Tailwind class or `@custom-variant dark` / `prefers-color-scheme: dark` rule with semantic `--ao-*` surface/ink/border CSS tokens (`--ao-surface`, `--ao-ink`, `--ao-border-control`). |
| **P1 (Landmark & Media)** | `MISSING_NAV_LABEL` / `DUPLICATE_NAV_LABEL` | `1.3.1` / `2.4.1` | `9` `<nav>` landmarks (`0` missing, `0` intra-file dupes) | Keep every `<nav>` uniquely named with `aria-label` or `aria-labelledby` scoped by surface (e.g., `"Worker Primary Navigation"`, `"Buyer Shift Filters"`). |
| **P1 (Landmark & Media)** | `MISSING_IMG_ALT` | `1.1.1` Non-text Content | `1` `<img>` (`src/ui/Illustration.tsx`, `0` violations) | Every `<img>` requires explicit `alt`: use descriptive `alt="..."` for informative imagery, or explicit `alt=""` + `aria-hidden={true}` for decorative motifs. |
| **P1 (Focus Hygiene)** | `POSITIVE_TABINDEX` + Target Size | `2.4.3` Focus Order / `2.5.5` Touch Targets | `0` positive `tabIndex` hits; all primary interactive controls require `min-h-11` (`>= 44px`) | Eliminate any `tabIndex > 0`; use DOM order (`tabIndex={0}`) or roving focus (`tabIndex={active ? 0 : -1}`). Verify `min-h-11` tap targets & `focus-visible` `.ao-focus` outlines during `390x844` QA. |

---

## 2. Exact Wave C Remediation Targets (`12` Open `UNLABELED_INPUT` Hits)

1. **`src/components/CoreOpsPanel.tsx` (`9` inputs — lines `878, 885, 895, 905, 946, 963, 971, 1065, 1105`)**
   - Overtime & Ops form fields use `placeholder="..."` without accessible labels (`Booking UUID`, `Extra min (1–480)`, `Break min (0–120)`, `Reason`, etc.).
   - **Fix**: Add `aria-label` (or paired `<label htmlFor>` + `sr-only` label) matching each field's label/purpose.
2. **`src/components/DisputesOpsPanel.tsx` (`2` inputs — lines `469, 854`)**
   - Admin appeal resolution note (`line 469`, `placeholder="Optional resolution note"`) and dispute evidence input (`line 854`).
   - **Fix**: Add `aria-label={`Resolution note for appeal ${a.id}`}` on line `469` and matching `aria-label`/`<label>` on line `854`.
3. **`src/views/PrototypeView.tsx` (`1` input — line `401`)**
   - Offline banquet paper-sheet sync sequence `<input type="number" value={offlineInputSeq} ... />`.
   - **Fix**:
     ```tsx
     <label htmlFor="prototype-offline-seq" className="sr-only">
       Offline paper-sheet sequence number
     </label>
     <input
       id="prototype-offline-seq"
       type="number"
       value={offlineInputSeq}
       onChange={(e) => setOfflineInputSeq(e.target.value)}
       className="w-28 px-3 py-2 min-h-11 font-mono text-sm border border-[var(--ao-border-strong)] rounded"
     />
     ```

---

## 3. 5-Locale (`en` / `te` / `hi` / `ta` / `kn`) Copy & Accessibility Alignment

Wave C layout polish must be validated against Pan-India multi-script text expansion and screen-reader semantics:

1. **Dynamic `<html lang>` Synchronization**: Ensure locale switcher updates `document.documentElement.lang` (`en | te | hi | ta | kn`) so Indic TTS/screen readers select native Telugu (`తెలుగు`), Hindi (`हिन्दी`), Tamil (`தமிழ்`), and Kannada (`ಕನ್ನಡ`) voice synthesis.
2. **Localized Accessible Names**: Keep `aria-label`, `title`, and `alt` attributes sourced from `src/i18n/` rather than hardcoded English strings on Worker (`scan`, `earnings`, `status`) and Buyer gatekeeper screens.
3. **Zero Key Drift & Safe Expansion Budgets**:
   - Currently `src/i18n/` ships `en`, `te`, and `hi`; Tamil (`ta`) and Kannada (`kn`) remain **pre-launch release blockers** (per `docs/RELEASE_GATE_AUDIT_SUMMARY.md`).
   - Run `server/v4MultiLangI18nParityGuard.ts` on all 5 dictionaries to lock 100% key parity, matching `{placeholder}` ICU tokens, zero single-city regressions, and zero raw HTML/script injection.
   - Budget **`+25%` to `+35%` horizontal width** on buttons, badges, and `<nav>` pills so Telugu/Tamil/Kannada glyphs never wrap off-screen or clip at `390px` viewport width.

---

## 4. Verification Commands (Run Before Merging Wave C)

```bash
npx tsc --noEmit
node --import tsx --test server/v4WcagStaticSourceAudit.test.ts
node --import tsx --test server/v4A11yL10nRegression.test.ts
node --import tsx --test server/v4A11yLandmarks.test.ts
node --import tsx --test server/v4MultiLangI18nParityGuard.test.ts
```
