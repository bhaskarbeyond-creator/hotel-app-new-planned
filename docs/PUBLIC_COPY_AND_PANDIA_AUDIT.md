# Public Copy & Pan-India Hospitality Terminology Audit

> **Branch Caveat (`audit/v4-isolated-slices` vs `main`):** AI Studio 2 (/u/0) inspected `origin/main` (note `src/i18n/{en,te,hi}.ts` wallet CTA was ALREADY fixed in Arena 2 Turn 11 `ab1169b` on `audit/v4-isolated-slices`).

- **Inspected Branch / Snapshot:** `main` workspace snapshot (`V14.78` in `index.html:6-8`, `V4-08E.4b` UI baseline in `scripts/ui-rollout-baseline.json:2`, `V4-08NAV.1` public pending copy in `src/navigation/pendingPublicCopy.ts:2`) — **not** `audit/v4-isolated-slices`. *(Note: `.git/` metadata is absent in this container workspace, so branch identity is established from workspace manifests and headers rather than `git rev-parse`.)*
- **Audit Scope & File Presence in THIS Workspace:**
  - `src/views/LandingPage.tsx` — **Present** (295 lines)
  - `src/navigation/manifest.ts` — **Present** (862 lines; `PUBLIC_MODULES` at `748–845`)
  - `src/i18n/landingCopy.ts` — **Does NOT exist in this workspace snapshot** (`src/i18n/` contains only `en.ts`, `te.ts`, `hi.ts`, `index.tsx`)
  - `src/i18n/v4PublicCopy.ts` — **Does NOT exist in this workspace snapshot** (closest equivalent present on `main` is `src/navigation/pendingPublicCopy.ts`, 771 lines)
- **Constraint Check:** Documentation & audit pack only (`0` runtime code edits). All line numbers cited below come directly from files in this workspace.

---

## Executive Summary

| Audit Dimension | Status | Findings Summary (Verified in Workspace) |
| --- | --- | --- |
| **Requested `src/i18n/landingCopy.ts` & `src/i18n/v4PublicCopy.ts`** | **Missing on `main`** | Neither module exists in `src/i18n/`. Landing copy lives inline in `src/views/LandingPage.tsx`, and pending public copy lives in `src/navigation/pendingPublicCopy.ts`. |
| **`$` / USD Literals** | **Pass (0 hits)** | Zero `$` / `USD` currency literals found in `LandingPage.tsx`, `manifest.ts`, `pendingPublicCopy.ts`, or `src/i18n/{en,te,hi,index}`. Platform standard `INR · Asia/Kolkata` and `₹0` are used consistently. |
| **Vizag-Only Assumptions** | **Mostly Clean (Public) / Flagged (Shared i18n & Admin/Agency)** | `LandingPage.tsx` and `manifest.ts` use pan-India hospitality terminology (`"Indian Banquet & Event Staffing Trust OS"`). `src/i18n/en.ts:177` (`te.ts:178`, `hi.ts:178`) retains `"Vizag (VIZ) is Pilot #001"` for the 8-gate readiness subtitle, and non-public components retain `"Visakhapatnam"` / `"Grand Vizag Banquet"` placeholders/fixtures. |
| **`'wallet'` vs `No worker wallet / Direct DBT`** | **P1 Conflict Found** | Public landing (`LandingPage.tsx:56,63,123,289`) and worker copy (`manifest.ts:660`, `en.ts:357`) explicitly forbid worker wallets, **but** shared i18n `state.prepaid-exhausted-mid-flow.cta` uses `'Top up wallet'` (`src/i18n/en.ts:101`), `'వాలెట్ టాప్-అప్'` (`src/i18n/te.ts:102`), and `'वॉलेट रिचार्ज करें'` (`src/i18n/hi.ts:102`). |
| **`ta` (Tamil) & `kn` (Kannada) Parity** | **P0 Missing** | Only `en`, `te`, `hi` exist across `src/i18n/index.tsx:9-21`, `src/ui/LanguageSelectorPill.tsx:1,9-13`, `src/navigation/pendingPublicCopy.ts:11,24-26`, and `LandingPage.tsx:56,64`. Zero `ta` or `kn` dictionaries or selector options exist. |
| **Hardcoded English in PUBLIC Landing & Legal Flows** | **P0 Missing Localization & Legal Wiring** | `LandingPage.tsx:28-66,98-290` imports `useI18n()` (`L69`) but hardcodes every visible heading, card, CTA, and footer in English (only `app.langSelectorLabel` uses `t()`). `manifest.ts:748-845` hardcodes all 33 `PUBLIC` labels/descriptions in English, and legal destinations (`public.security.dpdp` `L813`, `public.security.terms` `L816`) remain `NOT_AVAILABLE` / `UNAVAILABLE` (`pendingPublicCopy.ts:718,721`). |

---

## Detailed Findings by Target File & Category

### 1. Missing Audit Target Modules on `main`

1. **`src/i18n/landingCopy.ts` (Not Present):**
   - Expected dedicated i18n dictionary for public landing copy is absent from `src/i18n/`.
   - Impact: `src/views/LandingPage.tsx` embeds all strings inline (`L28–L66`, `L98–L290`), making language switching on `/` a no-op except for `aria-label` on `LanguageSelectorPill` (`L95, L166`).
2. **`src/i18n/v4PublicCopy.ts` (Not Present):**
   - Public-safe pending copy exists instead at `src/navigation/pendingPublicCopy.ts` (`1–771`), covering `cat.*` and `ui.*` strings only in `en`, `te`, and `hi` (`L11`).

---

### 2. `$` / USD Literals & Currency Formatting

- **Result:** **0 violations** across `src/views/LandingPage.tsx`, `src/navigation/manifest.ts`, `src/navigation/pendingPublicCopy.ts`, and `src/i18n/{en.ts, te.ts, hi.ts, index.tsx}`.
- Verified pan-India currency/timezone markers:
  - `src/views/LandingPage.tsx:53,62,65,123,202,272,288,289` (`₹0`, `INR · Asia/Kolkata`)
  - `src/navigation/manifest.ts:660,663,760,798` (`₹0 worker fee`, `GST Invoicing` at `L827`)

---

### 3. Vizag-Only Assumptions & Pan-India Hospitality Terminology

- **Clean Pan-India Public Framing:**
  - `src/views/LandingPage.tsx:111`: `"Indian Banquet & Event Staffing Trust OS"` (pan-India wording, zero Vizag-only strings).
  - `src/navigation/manifest.ts:758`: `'public.overview.cities'` — `"Current metropolitan hospitality coverage"` (zero Vizag-only strings in `PUBLIC_MODULES`).
- **Flagged Vizag Pilot / City References in Shared & Internal Surfaces:**
  1. **`src/i18n/en.ts:177` (mirrored in `src/i18n/te.ts:178` and `src/i18n/hi.ts:178`)** — **Severity: P1**
     - `'city.subtitle': 'Vizag (VIZ) is Pilot #001. Six expansion cities remain pre-configured and blocked until all 8 mandatory gates pass.'`
     - Context: Accurately reflects Pilot #001 gating in the City Readiness panel, but couples shared UI copy to a static `'Six expansion cities'` count and Vizag pilot phrasing rather than parameterized city-pack metadata.
  2. **Non-public components containing hardcoded Vizag defaults/placeholders (flag for pan-India cleanup):**
     - `src/components/GovernanceOpsPanel.tsx:1065`: `placeholder="Visakhapatnam"`
     - `src/components/AdminControlsPanel.tsx:489`: `placeholder="Grand Vizag Banquet"`
     - `src/components/CityReadinessPanel.tsx:83-84,92`: `'Target: verified Vizag pilot staffing agencies onboarded with KYC'` / `'Queued behind Vizag Pilot #001 completion'`
     - `src/components/ScreenCatalogWorkbench.tsx:906`: `{ value: 'VIZ_PILOT_001', label: 'Vizag (VIZ) — Pilot #001' }`
     - `src/components/AgencyCsvImportPanel.tsx:33,35-36,40,135`: sample CSV fixture defaults `'Visakhapatnam'` / `'Vizag'`.

---

### 4. `'wallet'` Copy Contradicting `"No worker wallet / Direct bank DBT"`

- **Explicit Non-Wallet Policy in Public & Worker Copy (Compliant):**
  - `src/views/LandingPage.tsx:56`: `"track direct-bank DBT payouts with zero wallet."`
  - `src/views/LandingPage.tsx:63`: `{ label: 'Worker wallet', value: 'None · Direct bank DBT' }`
  - `src/views/LandingPage.tsx:123` & `L289`: `"₹0 worker fee forever · No worker wallet · Direct bank DBT"`
  - `src/navigation/manifest.ts:660`: `"Read-only shift pay mirror — ₹0 worker fee forever · No worker wallet · Direct bank DBT."`
  - `src/i18n/en.ts:357`: `'myShift.zeroFeeDbtGuarantee': '₹0 worker fee forever · No worker wallet · Direct bank DBT'`
- **Contradicting `'wallet'` Copy Found in Shared i18n Dictionaries (Severity: P1):**
  - **`src/i18n/en.ts:101`**: `'state.prepaid-exhausted-mid-flow.cta': 'Top up wallet'` (paired with `L100`: `'Prepaid balance exhausted'`)
  - **`src/i18n/te.ts:102`**: `'state.prepaid-exhausted-mid-flow.cta': 'వాలెట్ టాప్-అప్'`
  - **`src/i18n/hi.ts:102`**: `'state.prepaid-exhausted-mid-flow.cta': 'वॉलेट रिचार्ज करें'`
  - **Why this violates policy:** Even though `prepaid-exhausted-mid-flow` relates to B2B buyer/sponsor prepaid balance, the generic CTA `'Top up wallet'` introduces `'wallet'` terminology into the shared universal-state dictionary (`state.*`) that is also type-shared with worker/public flows, directly conflicting with the zero-wallet promise and forbidden stored-wallet balance semantics.
  - **Recommended Replacement:** `'Top up prepaid balance'` / `'Recharge employer float'` (and matching `te` / `hi` / `ta` / `kn` translations without the word "wallet").

---

### 5. Missing `ta` (Tamil) and `kn` (Kannada) Copy

For pan-India metropolitan hospitality coverage (e.g., Chennai / Tamil Nadu and Bengaluru / Karnataka), `ta` and `kn` are completely missing from the runtime language system and public selector:

1. **`src/i18n/index.tsx:9-21`** — **Severity: P0**
   - `SupportedLang` is restricted to `'en' | 'te' | 'hi'` (`L9`).
   - `SUPPORTED_LANGUAGES` (`L11–L15`) and `I18N_DICTIONARIES` (`L17–L21`) omit `'ta'` (`தமிழ்`) and `'kn'` (`ಕನ್ನಡ`), and `readStoredLang()` (`L29`) drops stored `'ta'`/`'kn'` values back to `'en'`.
2. **`src/ui/LanguageSelectorPill.tsx:1,9-13,24`** — **Severity: P0**
   - `SupportedLocaleCode = 'en' | 'te' | 'hi'` (`L1`) and `DEFAULT_LANGUAGE_OPTIONS` (`L9–L13`) expose only `EN`, `తె`, `हि`.
3. **`src/views/LandingPage.tsx:56,64`** — **Severity: P0**
   - `L56` explicitly advertises `"View upcoming shifts in English, Telugu, or Hindi"`, excluding Tamil and Kannada.
   - `L64` hardcodes `{ label: 'Languages', value: 'EN · తె · हि' }` in the Operating Standard card.
4. **`src/navigation/pendingPublicCopy.ts:11,24-26`** — **Severity: P0**
   - `SupportedPublicLang = 'en' | 'te' | 'hi'` (`L11`) and `PENDING_PUBLIC_DICTIONARY` (`L24–L468`) provide copy only for `en`, `te`, `hi` — no `ta` or `kn` keys exist.
5. **`index.html:8`** — **Severity: P2**
   - `<meta name="description">` advertises `"EN/తె/हि worker shift preview"` rather than 5-locale `en / te / hi / ta / kn`.

---

### 6. Hardcoded English Strings in PUBLIC Landing & Legal Flows

1. **`src/views/LandingPage.tsx` (Severity: P0):**
   - Calls `const { lang, setLang, t } = useI18n();` at `L69`, **but `t(...)` is invoked ONLY for `groupLabel={t('app.langSelectorLabel')}` at `L95` and `L166`**.
   - Every visible copy block is hardcoded English:
     - Brand & Header CTA (`L87`, `L99`: `'AtithiOps'`, `'Sign In'`)
     - `ROLE_CARDS` (`L28–L59`: `'Hotels & Caterers'`, `'Hotel / Caterer'`, `'Staffing Partners'`, `'Staffing Agency'`, `'₹0 Worker Fee Forever'`, `'Hospitality Crew'`, descriptions, and CTAs)
     - `PILLARS` (`L61–L66`: labels and values `'Worker fee deduction'`, `'Worker wallet'`, `'Languages'`, `'Timezone & currency'`)
     - Hero Eyebrow, H1, Lead, Primary/Secondary CTAs, Role Nav `aria-label` (`L110–L160`)
     - Operating Standard Card & Trust Shield (`L175–L204`: `'Operating Standard'`, `'Hospitality Intelligence'`, `'₹0 Worker Fee · Direct Bank DBT'`)
     - Role Portals Section Heading/Subtitle (`L219–L224`)
     - Sandbox Disclosure Strip (`L267–L280`: `'Interactive Sandbox'`, `'Live PostgreSQL Forced-RLS Backend'`, `'Sign in to sandbox'`)
     - Footer (`L288–L289`: `'AtithiOps · Banquet & Event Staffing Trust OS · INR · Asia/Kolkata'`, `'₹0 worker fee forever · No worker wallet · Direct bank DBT'`)
2. **`src/navigation/manifest.ts:748-845` (`PUBLIC_MODULES`, 7 modules / 33 destinations) (Severity: P1):**
   - All 7 module labels (`'Overview'`, `'For Hotels'`, `'For Agencies'`, `'For Workers'`, `'Trust & Security'`, `'Pricing Model'`, `'Sign In & Support'`) and all 33 `label` / `description` strings are hardcoded English literals (zero `labelKey` / `descriptionKey` references to `src/i18n/`).
   - **Legal / Compliance Gap in PUBLIC surface:**
     - `manifest.ts:813` (`public.security.dpdp` — `'DPDP Privacy Notice'`) and `manifest.ts:816` (`public.security.terms` — `'Terms of Service'`) are `planned(..., deliveryStatus: 'NOT_AVAILABLE')`.
     - Correspondingly, `src/navigation/pendingPublicCopy.ts:718,721` maps both to `'UNAVAILABLE'` with generic placeholder notices (`'cat.public-security.desc'` at `L198–L199`, `L331`, `L461`) rather than live localized legal pages.
     - No public `/privacy`, `/dpdp`, or `/terms` routes exist in `src/App.tsx`; footer on `LandingPage.tsx:286–291` contains no links to DPDP Privacy Notice or Terms of Service.
3. **`src/App.tsx:442` (Severity: P2):**
   - App shell footer falls back to hardcoded `'AtithiOps V14.21 · Pre-Production Engineering Baseline (Synthetic Data Only — Not Yet Live)'` whenever `lang === 'en'`, rather than resolving uniformly through `t('footer.baseline')`.

---

## Prioritized Remediation Checklist (For Next Polishing Wave)

| Priority | Target File & Line | Exact Change Needed |
| --- | --- | --- |
| **P0** | `src/i18n/en.ts`, `te.ts`, `hi.ts` + new `ta.ts`, `kn.ts`, `src/i18n/index.tsx:9-29`, `src/ui/LanguageSelectorPill.tsx:1,9-13` | Add `ta` (`தமிழ்`) and `kn` (`ಕನ್ನಡ`) dictionaries and expand `SupportedLang` / `SupportedLocaleCode` to `'en' | 'te' | 'hi' | 'ta' | 'kn'`. |
| **P0** | Create `src/i18n/landingCopy.ts` (or `landing.*` keys in `src/i18n/`) & wire `src/views/LandingPage.tsx:28-66,98-290` | Move all `ROLE_CARDS`, `PILLARS`, hero, sandbox strip, and footer strings out of hardcoded English into 5-locale `t(...)` lookups; update `L56` and `L64` (`EN · తె · हि · த · ಕ`). |
| **P0** | `src/navigation/pendingPublicCopy.ts:11,24-468` (or rename/export `src/i18n/v4PublicCopy.ts`) | Add full `ta` and `kn` dictionaries to `PENDING_PUBLIC_DICTIONARY` and align module export expectations if `v4PublicCopy.ts` is required by downstream routes. |
| **P1** | `src/i18n/en.ts:101`, `te.ts:102`, `hi.ts:102` | Replace `'Top up wallet'` / `'వాలెట్ టాప్-అప్'` / `'वॉलेट रिचार्ज करें'` on `state.prepaid-exhausted-mid-flow.cta` with `'Top up prepaid balance'` and matching localized equivalents (zero `'wallet'` word). |
| **P1** | `src/navigation/manifest.ts:748-845` | Add i18n key bindings for all `PUBLIC_MODULES` labels/descriptions and wire live localized `/privacy` (`public.security.dpdp` at `L813`) and `/terms` (`public.security.terms` at `L816`) linked from `LandingPage.tsx` footer. |
| **P2** | `src/i18n/en.ts:177` (`te.ts:178`, `hi.ts:178`) + `src/components/{GovernanceOpsPanel.tsx:1065, AdminControlsPanel.tsx:489, AgencyCsvImportPanel.tsx:33-40,135}` | Parameterize city pilot subtitle counts (`{pilotCity}`, `{expansionCount}`) and replace hardcoded `"Visakhapatnam"` / `"Grand Vizag Banquet"` placeholders with neutral pan-India hospitality examples. |
