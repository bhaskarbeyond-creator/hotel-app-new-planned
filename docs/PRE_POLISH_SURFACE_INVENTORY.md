# Pre-Polish Surface Inventory (288 Manifest Destinations)

> Source of truth: `src/navigation/manifest.ts` (`51` modules · `288` destinations = `48` `WIRED` + `240` pending) + `scripts/ui-rollout-baseline.json` (`V4-08E.4b`, `ui-kit v3.4.2`).

## 1. Surface Rollup (`ADMIN 70 + BUYER 68 + AGENCY 69 + WORKER 48 + PUBLIC 33 = 288`)

| Surface | Modules | Total Destinations | Wired (`WIRED`) | Pending (`NOT_AVAILABLE`) | Primary Polish Focus (`15:01 IST` Wave) |
| --- | ---: | ---: | ---: | ---: | --- |
| `ADMIN` | 12 | **70** | 18 | 52 | Standalone `<main>`, `AppShellRail` unique `<nav aria-label>`, 5-locale table headers |
| `BUYER` | 12 | **68** | 12 | 56 | Standalone `<main>`, context bar `min-h-11` wrap at `375px`, cohort suppression copy |
| `AGENCY` | 12 | **69** | 12 | 57 | Standalone `<main>`, CSV/dispatch horizontal scroll bounds, 5-locale vault labels |
| `WORKER` | 8 | **48** | 6 | 42 | Thumb-zone `>=44x44px` drawers, `ta`/`kn` scripts, Rs. 0 direct-DBT shield |
| `PUBLIC` | 7 | **33** | 0 | 33 | Landing `/` & `/login` `<main>` + `<nav>`, 5-locale switcher, Pan-India copy |
| **Total** | **51** | **288** | **48** | **240** | **100% Light-Mode `--ao-*` (`0` `dark:`), WCAG 2.1 AA, `375x812`, `en/te/hi/ta/kn`** |

## 2. Module-by-Module Inventory & Polish Acceptance Gates

- **ADMIN (12 modules / 70 destinations):**
  - `admin-command` (6: `1` wired `command-centre`), `admin-alerts` (6: `6` wired `bookings`, `create`, `detail`, `live-muster`, `standby-replacements`, `schedule-calendar`), `admin-approvals` (6: `1` wired `approvals`), `admin-finance` (6: `1` wired `finance-gst`), `admin-reports` (6: `1` wired `reports`), `admin-workforce` (6: `1` wired `team-leads`), `admin-disputes` (6: `1` wired `disputes-trust`), `admin-compliance` (6: `1` wired `compliance-dpdp`), `admin-governance` (6: `1` wired `governance-ops`), `admin-adapters` (5: `1` wired `adapters-final`), `admin-tenants` (5: `1` wired `tenants-flags`), `admin-access` (6: `2` wired `user-directory`, `active-sessions`).
- **BUYER (12 modules / 68 destinations):**
  - `buyer-home` (6: `1` wired `hotel-command`), `buyer-bookings` (6: `3` wired `bookings`, `create`, `schedule-calendar`), `buyer-gate` (6: `3` wired `detail`, `live-muster`, `standby-replacements`), `buyer-approvals` (6: `1` wired `ot-corrections`), `buyer-venues` (6: `1` wired `venue-onboarding`), `buyer-leads` (5: `1` wired `team-leads`), `buyer-invoices` (6: `1` wired `invoices-gst`), `buyer-disputes` (6: `1` wired `disputes`), `buyer-analytics` (5: `0` wired), `buyer-agencies` (5: `0` wired), `buyer-compliance` (5: `0` wired), `buyer-settings` (6: `0` wired).
- **AGENCY (12 modules / 69 destinations):**
  - `agency-home` (6: `1` wired `agency-command`), `agency-jobs` (6: `3` wired `bookings`, `schedule-calendar`, `quote-builder`), `agency-dispatch` (6: `2` wired `detail`, `standby-replacements`), `agency-crew` (6: `1` wired `csv-import`), `agency-leads` (6: `1` wired `team-leads`), `agency-vault` (6: `1` wired `compliance-vault`), `agency-onboarding` (6: `1` wired `onboarding`), `agency-disputes` (6: `1` wired `disputes`), `agency-settlements` (5: `0` wired), `agency-reliability` (5: `0` wired), `agency-standby` (5: `1` wired `standby-pool`), `agency-settings` (6: `0` wired).
- **WORKER (8 modules / 48 destinations):**
  - `worker-shift` (6: `1` wired `my-shift`), `worker-scan` (6: `1` wired `scan-qr`), `worker-earnings` (6: `1` wired `earnings`), `worker-trust` (6: `1` wired `trust-kyc`), `worker-schedule` (6: `2` wired `standby-replacements`, `schedule-calendar`), `worker-appeals` (6: `0` wired), `worker-safety` (6: `0` wired), `worker-account` (6: `0` wired).
- **PUBLIC (7 modules / 33 destinations):**
  - `public-overview` (5), `public-hotels` (5), `public-agencies` (5), `public-workers` (5), `public-security` (5), `public-pricing` (4), `public-access` (4) — all `33` mapped in `PendingDestinationBlueprint` / `LandingPage`.

## 3. Non-Negotiable Polish Acceptance Gates (`15:01 IST` Wave)

1. **Light-Mode & Token Gate (`scripts/check-ui-rollout-gates.mjs`):** `0` `dark:` classes, `0` `bg-white`/`text-slate-*`/`text-gray-*`, `0` external font links, `legacyHexOccurrences <= 8`.
2. **WCAG 2.1 AA Landmark & Focus Gate (`e2e/v4Wcag21AaLightMode.spec.ts`):** 1 visible `<main>` per routed view (add `<main>` wrapper to standalone `ProductShellView.tsx`), deduplicated `aria-label` across `<aside>` and `<nav>` in `AppShellRail.tsx`, visible `.ao-focus` on `Tab`, `0` critical/serious Axe issues.
3. **Mobile `375x812` & `390x844` Gate (`e2e/v4MobileViewportTouchTargets.spec.ts`):** `documentElement.scrollWidth <= innerWidth + 1`, `>= 44x44px` primary tap targets, `0` console/page errors.
4. **5-Locale & Zero-Leak Integrity (`e2e/v4FiveLocaleParity.spec.ts`, `server/v4DataExportAuditContract.test.ts`):** Ship `ta` & `kn` (`333+` keys matching `en.ts`), zero raw i18n keys or dropped `{amount}`/`{ref}` placeholders, Pan-India city neutrality, `k >= 5` M3 cohort suppression, and CSV formula neutrality.
