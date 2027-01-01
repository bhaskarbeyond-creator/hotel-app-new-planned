# Polishing Preflight Checklist (15:01 IST Rollout)

> **Mandate Reference Note:** `docs/UI_UX_CSS_JS_MANDATE.md` is not present in the repository tree; requirements below align directly with the active frozen UI contract in `ui-kit/tokens/web.css` (`v3.4.2`, light-only), `scripts/check-ui-rollout-gates.mjs`, and `scripts/ui-rollout-baseline.json` (`V4-08E.4b`).

## 1. Non-Negotiable UI & Copy Guardrails

- **Light Mode `--ao-*` Only:** Zero `dark:` utility classes, zero `@media (prefers-color-scheme: dark)`, zero `bg-white`, `text-slate-*`, `text-gray-*`, and zero external Google Font links (`index.html`, `vite.config.ts`, `src/`).
- **Non-Increasing Ratchet (`scripts/ui-rollout-baseline.json`):** Maintain `legacyHexOccurrences <= 8`, `legacyTailwind.total === 0`, and `touchTargetViolations === 0`.
- **WCAG 2.1 AA Landmarks & Focus:** Every routed surface renders one visible `<main>` landmark, uniquely `aria-label`ed `<nav>` landmarks, visible `.ao-focus:focus-visible` outlines (`#14454C`, `2px`), and `>= 44x44px` (`min-h-11 min-w-11`) interactive touch targets with zero horizontal overflow at `375x812`.
- **Money & Neutrality Copy Contract:** Preserve exact trust copy `₹0 worker fee forever · No worker wallet · Direct bank DBT`, `INR · Asia/Kolkata`, and Pan-India city neutrality (`Visakhapatnam`, `Vijayawada`, `Hyderabad`, `Tirupati`, `Rajahmundry`, `Chennai`, `Bengaluru`) across all locales.

## 2. Preflight Audit — Wave C Surfaces

| Surface File | Current Status | Polishing Action Needed |
| --- | --- | --- |
| `src/components/MarketplaceOpsPanel.tsx` | Light-mode tokens, `min-h-11` tabs, honest unauth empty state | Localize static labels/status pills into 5-locale i18n keys (`en`/`te`/`hi`/`ta`/`kn`) — eliminate hardcoded English strings inside `DataTableShell` headers. |
| `src/components/CommercialOpsPanel.tsx` | Owner/B2B-restricted tabs, honest states | Ensure horizontal tab strip uses `min-h-11` without clipping at `375x812` and translate all headings/empty states into 5-locale keys. |
| `src/components/ReadinessViewsPanel.tsx` | Read-only PG16 tabs, `--ao-*` surface cards | Verify unique `aria-label` on internal sub-navs and localized labels for `ta`/`kn`. |
| `src/components/GovernanceOpsPanel.tsx` | Uses `--ao-*` tokens | Replace placeholder city `"Visakhapatnam"` with Pan-India neutral city example / localized hint. |
| `src/components/FinanceReportsPanel.tsx` | Uses `--ao-*` tabular numerals | Confirm table wrappers keep `overflow-x-auto min-w-0` at `375px`. |
| `src/components/StandbyReplacementsPanel.tsx` | `min-h-11`, `--ao-*`, trust badge, `useId()` | Verify `en`/`te`/`hi`/`ta`/`kn` parity for replacement status tags & zero raw key leakage. |
| `src/components/BuyerMusterPanel.tsx` | `min-h-11`, suppressed cohort safe | Verify tabular shortfall badges meet AA contrast and localized headers work in `ta`/`kn`. |

## 3. Preflight Audit — Non-Wave-C Surfaces & Core Shell

| Surface / Primitive | Finding from Preflight Scan | Polishing Action Needed |
| --- | --- | --- |
| `src/views/ProductShellView.tsx` | Standalone routes (`/login`, `/buyer`, `/agency`, `/worker`, `/admin`) omit `<main>` landmark wrapper (`LandingPage.tsx` & `App.tsx` `/dev` include `<main>`) | **P0 Fix:** Wrap the primary standalone workspace body in `<main>` so screen readers and `v4Wcag21AaLightMode.spec.ts` see an explicit `<main>` landmark on every route. |
| `src/ui/AppShellRail.tsx` (`L123`, `L160`) | Shares identical `ariaLabel` on both `<aside>` and inner `<nav>` | **P1 Fix:** Keep `aria-label={ariaLabel}` solely on `<nav>` (or differentiate `<aside>` via `aria-labelledby`) so landmark lists never announce duplicate labels. |
| `src/i18n/` (`en.ts`, `te.ts`, `hi.ts`, `index.tsx`) + `src/ui/LanguageSelectorPill.tsx` | Only `en`, `te`, `hi` (`333` keys each) exist; `ta` (Tamil) & `kn` (Kannada) are not wired yet | **P0 Gap (`v4FiveLocaleParity.spec.ts`):** Add `src/i18n/ta.ts` & `src/i18n/kn.ts` (`333` keys matching `en.ts`), update `SupportedLang` + `LanguageSelectorPill`, and add `:lang(ta)`/`:lang(kn)` line heights in `ui-kit/tokens/web.css`. |
| `src/views/LandingPage.tsx`, `src/components/AgencyCsvImportPanel.tsx`, `src/components/AdminControlsPanel.tsx` | Static English role descriptions and single-corridor sample hints | Route copy through `useI18n()` for 5-locale parity and Pan-India sample variety. |
| `src/views/ExecutiveView.tsx`, `AuditView.tsx`, `CommercialView.tsx`, `ArchitectureView.tsx`, `PrototypeView.tsx`, `WireframesView.tsx`, `EnterpriseHubView.tsx` | `/dev` workbench views | Verify zero `dark:` leakage, `>= 44x44px` sub-tabs, and zero overflow at `375px`. |

## 4. Rollout Verification Commands (`15:01 IST`)

```bash
npm run build
node scripts/check-ui-rollout-gates.mjs
npx tsc --noEmit
npx playwright test e2e/v4Wcag21AaLightMode.spec.ts e2e/v4FiveLocaleParity.spec.ts
```
