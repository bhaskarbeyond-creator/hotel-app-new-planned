# AtithiOps V4 — UI Light-Mode, Accessibility & Performance Baselines

> **Snapshot Disclosure:** The repository currently defines design tokens and build budgets across `src/index.css`, `vite.config.ts`, `src/App.tsx`, and `src/i18n/`; `docs/UI_UX_CSS_JS_MANDATE.md` is not present as a separate file in this workspace snapshot.

---

## 1. Visual Theme & Design-Token Invariants (Light Mode Only)

| Control | Authoritative Rule | Workspace Anchor |
| :--- | :--- | :--- |
| Light Mode exclusive | Zero `.dark` theme toggles, zero `dark:` utility classes anywhere in rendered DOM or source | `src/index.css` (`@theme inline`), `e2e/v4CoreRenderBudgets.spec.ts` |
| Warm Ivory canvas | Surface palette anchored on `#F7F5F0` (`--ao-canvas`) and pure crisp surface cards (`--ao-surface`) | `vite.config.ts` (`theme_color` / `background_color`), `src/index.css` |
| Pure CSS tokens | Tailwind v4 `@import "tailwindcss";` + `--ao-*` CSS custom properties; zero inline `style={{}}` sprawl | `src/index.css`, `src/views/LandingPage.tsx` |
| Zero hidden worker fees | Prominent honesty pledge (`₹0 worker fee forever · No worker wallet · Direct bank DBT`) | `src/views/LandingPage.tsx` (`data-testid="landing-honesty-strip"`) |

---

## 2. Performance, Bundle & Render Budgets

| Metric / Budget | Target Baseline | Enforcement Mechanism |
| :--- | :--- | :--- |
| Initial client entry bundle | `<= 150 KB` gzipped for budget Android field devices | Route/tab `React.lazy()` code splitting in `src/App.tsx` + `manualChunks` in `vite.config.ts` |
| PWA offline precache exclusion | Heavy admin/analytics chunks (`recharts`, `leaflet`, `zipPackager`, `sqlSchema`) excluded from worker shell precache; zero `/api/*` caching | `vite.config.ts` (`workbox.globIgnores`, `navigateFallbackDenylist`) |
| Document interactive latency | `domContentLoaded <= 3500 ms` (local CI threshold) at `1280x720` and `375x812` with zero `404`/`500` static assets | `e2e/v4CoreRenderBudgets.spec.ts` |
| API TTFB / response budget | `<= 1000 ms` local latency on `/api/health` and `/api/v1/public/catalog`, zero `X-Powered-By` | `e2e/v4CoreRenderBudgets.spec.ts` |
| Console & runtime stability | `0` `console.error` events and `0` uncaught `pageerror` exceptions on initial load and navigation | `e2e/v4CoreRenderBudgets.spec.ts` |

---

## 3. WCAG 2.1 AA, Mobile (`375px`) & Multi-Locale Support

| Dimension | Baseline Requirement | Current Status / Verification |
| :--- | :--- | :--- |
| Semantic landmarks | Visible `<header>`, `<main>`, `<nav aria-label="...">`, single `<h1>` per page | Verified in `e2e/v4PanIndiaComplianceAndZeroFee.spec.ts` |
| Touch targets & reflow | Minimum `44x44px` (`min-h-11 min-w-11`) interactive buttons; zero horizontal scroll overflow (`<= 1px`) at `375x812` | `src/ui/LanguageSelectorPill.tsx`, `e2e/v4CoreRenderBudgets.spec.ts` |
| Accessibility contrast & focus | Explicit `.ao-focus` visible focus ring and accessible `aria-label` / `aria-pressed` state on toggles | `src/ui/LanguageSelectorPill.tsx`, `e2e/smoke.spec.ts` |
| Multi-locale coverage (`en/te/hi/ta/kn`) | Active `en`, `te`, `hi` switch cleanly with zero raw broken keys (`app.*`, `nav.*`, `undefined`, `NaN`) | `en/te/hi` verified live (`src/i18n/`); **`ta` (Tamil) & `kn` (Kannada) dictionaries remain pending authoring + native QA** |
| Session & storage hygiene | Zero `localStorage` or `sessionStorage` usage for auth/CSRF tokens; HttpOnly `__Host-ao_session` cookie + `X-CSRF-Token` | `server/cookieSession.ts`, `e2e/v4SessionAndCsrfFlow.spec.ts` |
