> **BRANCH CAVEAT**: This QA review pack inspects `origin/main` (`5e29188`), **NOT** `audit/v4-isolated-slices` (`1f3e5a9`). Note: the workspace snapshot on disk has no `.git` metadata; all file paths, keys, and English source strings below were verified directly from the files present on disk.

# AtithiOps V4 — Tamil (`ta`) & Kannada (`kn`) Native-Speaker QA Review Pack

## 1. Current Localization Baseline on `origin/main` (`5e29188`)

Before native-speaker sign-off begins, reviewers and engineers should account for three verified codebase gaps:

1. **No `ta.ts` or `kn.ts` Dictionaries Yet (`src/i18n/`)**:
   - `src/i18n/` currently contains `en.ts` (372 keys), `te.ts`, `hi.ts`, `index.tsx`, and `panIndiaFormat.ts`.
   - `SupportedLang` (`src/i18n/index.tsx`), `PanIndiaTimeLocale` (`src/i18n/panIndiaFormat.ts`), `DpdpConsentPanel.tsx` (`safeLocale`), `OnboardingOpsPanel.tsx` (`localeChoice`), and inline `COPY` maps (`StandbyReplacementsPanel.tsx`, `SafetySosIncidentsPanel.tsx`, `BuyerMusterPanel.tsx`) restrict locale choices to `'en' | 'te' | 'hi'`.
2. **Navigation Manifest Is Hardcoded English (`src/navigation/manifest.ts`)**:
   - All 51 modules and 288 destinations across `ADMIN`, `BUYER`, `AGENCY`, `WORKER`, and `PUBLIC` use English literal strings for `label`, `shortLabel`, and `description` without i18n key bindings.
3. **Mixed Hardcoded Component Copy & Legacy Float Formatting Hotspots**:
   - `src/components/AppStates.tsx`, `src/components/FinanceReportsPanel.tsx`, `src/components/CommercialOpsPanel.tsx`, `src/components/OnboardingOpsPanel.tsx`, `src/components/DayOneOpsPanel.tsx`, `src/components/WorkerTrustPanel.tsx`, and `src/components/PortalReadViewsPanel.tsx` still contain hardcoded English labels.
   - `src/i18n/panIndiaFormat.ts` (`formatPaiseToInr`) and `src/domain/waveIClient.ts`, `waveJClient.ts`, `waveLClient.ts` implement pure `BigInt` paise formatting with Indian digit grouping (`##,##,###.##`), whereas `CommercialOpsPanel.tsx` (`abs / 100`) and `WorkerMyShiftPanel.tsx` (`Math.round(paise) / 100`) still divide numbers as floats.

---

## 2. Domain & Linguistic Guardrails for Reviewers

### A. Financial Invariants (`₹0 Worker Fee`, `Direct Bank DBT`, Zero `Wallet`, `BigInt` Paise)
- **Permanent ₹0 Worker Fee**: Must clearly state **zero cost to the worker** (`தொழிலாளர் கட்டணம் ₹0` / `ಕಾರ್ಮಿಕ ಶುಲ್ಕ ₹0`) — never imply "₹0 fee trial" or "free until..."; keep `forever` (`என்றென்றும்` / `ಶಾಶ್ವತವಾಗಿ`).
- **Direct Bank DBT vs Prohibited Worker Wallets**:
  - Translate `Direct bank DBT` cleanly as direct bank transfer while keeping `DBT` intact: Tamil `நேரடி வங்கி DBT பரிமாற்றம்`, Kannada `ನೇರ ಬ್ಯಾಂಕ್ DBT ವರ್ಗಾವಣೆ`.
  - **CRITICAL AMBIGUITY ALERT (`state.prepaid-exhausted-mid-flow.cta`)**: `src/i18n/en.ts` still contains `'Top up wallet'` (while `AppStates.tsx` `PrepaidExhaustedCard` corrected the visible CTA to `'Add Prepaid Credit'`). Never use `வாலெட்` / `ವಾಲೆಟ್` (`wallet`) on any key reachable by workers; align `ta`/`kn` with **prepaid booking credit** (`முன்பணம் செலுத்திய கடன் சேர்` / `ಪ್ರಿಪೇಯ್ಡ್ ಕ್ರೆಡಿಟ್ ಸೇರಿಸಿ`) and explicitly preserve **Zero worker wallet** (`தொழிலாளர் வாலெட் இல்லை` / `ಕಾರ್ಮಿಕ ವಾಲೆಟ್ ಇಲ್ಲ`) across `myShift.*`, `WorkerTrustPanel.tsx`, and `StandbyReplacementsPanel.tsx`.
  - **Closed-System Commercial Credits (`CommercialOpsPanel.tsx`)**: Distinguish B2B non-cash service credits (`not a cash wallet or PPI`) clearly from cash custody.
- **Exact `BigInt` INR & IST Formatting (`panIndiaFormat.ts`, `BuyerMusterPanel.tsx`)**:
  - Preserve `₹` symbol, Western/Latin digits `0-9` (`numberingSystem: 'latn'`), and Indian lakh/crore grouping (`₹12,34,567.89`) for amounts converted via `BigInt` integer quotient/remainder math.
  - Do **not** localize digits into Tamil (`௧௨`) or Kannada (`೧೨`) numerals in financial cards, tables, or QR fallback codes.
  - Keep `IST` suffix uppercase with Latin digits (`17:40 IST`). Expand `panIndiaFormat.ts` `LOCALE_TO_BCP47` to include `'ta-IN'` and `'kn-IN'` when wiring `ta`/`kn`.

### B. Statutory & Legal Terms (`GST`, `TCS`, `TDS`, `EPFO`, `ESIC`, `DPDP`)
- **Keep Statutory Acronyms in Latin Script**: Do **not** phonetically transliterate statutory codes (`GST`, `TCS`, `TDS`, `EPFO`, `PF`, `ESIC`, `DPDP`, `POSH`, `PAN`, `CLRA`, `UUID`, `OTP`, `QR`, `SOS`).
- **Pair Acronyms with Concise Native Glosses Where Space Permits**:
  - `GST`: Tamil `GST (சரக்கு மற்றும் சேவை வரி)` on explanatory headers; short `GST` in compact table headers.
  - `TDS` / `TCS`: Tamil `TDS / TCS (வரிப் பிடித்தம் / வசூல்)`; Kannada `TDS / TCS (ಮೂಲದಲ್ಲಿ ತೆರಿಗೆ ಕಡಿತ / ಸಂಗ್ರಹ)`.
  - `EPFO / ESIC`: Keep `PF / ESIC` or `EPFO / ESIC` paired with `சட்டப்பூர்வ ஆவணங்கள்` (`ta`) / `ಶಾಸನಬದ್ಧ ದಾಖಲೆಗಳು` (`kn`); never equate PF/ESIC deductions with platform worker fees.
  - `DPDP`: Refer to `DPDP சட்டம் 2023 தனியுரிமை` (`ta`) / `DPDP ಕಾಯಿದೆ 2023 ಗೌಪ್ಯತೆ` (`kn`).

### C. Politeness Register & Natural Idioms (No Lazy Transliteration)
- **Formal Respectful Register (`ta` & `kn`)**: All worker (`WORKER`), hotel (`BUYER`), and agency (`AGENCY`) copy must use respectful plural/polite forms:
  - **Tamil (`ta`)**: Use `-ங்கள்` / `-வும்` / `தங்கள்` (e.g., `பயணத்தைத் தொடங்கவும்`, `மீண்டும் முயற்சிக்கவும்`, `தங்கள் பணி விவரங்கள்`). Avoid abrupt singular imperatives (`செய்`, `நிறுத்து`) in confirmation/warning banners; allow crisp polite verbs on compact buttons (`சேமி`, `ரத்து செய்`, `சமர்ப்பி`, `மூடு`).
  - **Kannada (`kn`)**: Use `-ಇ` / `-ರಿ` / `ತಮ್ಮ` (e.g., `ಮರುಪ್ರಯತ್ನಿಸಿ`, `ಸಲ್ಲಿಸಿ`, `ಉಳಿಸಿ`, `ತಮ್ಮ ಶಿಫ್ಟ್ ವಿವರಗಳು`). Avoid informal singular `-ಉ` (`ಮಾಡು`, `ಕಳುಹಿಸು`).
- **Reject Anglish Transliteration**: Do not write `அப்ரூவ்` / `ಅಪ್ರೂವ್` (use `ஒப்புதல் அளி` / `ಅನುಮೋದಿಸಿ`), `ரிஜெக்ட்` / `ರಿಜೆಕ್ಟ್` (use `நிராகரி` / `ತಿರಸ್ಕರಿಸಿ`), or `எரர்` / `ಎರರ್` (use `பிழை` / `ದೋಷ`). Keep `QR`, `OTP`, `SOS`, `CSV`, `GPS` as standard operational terms (`QR ஸ்கேன் செய்யவும்` / `QR ಸ್ಕ್ಯಾನ್ ಮಾಡಿ`).

### D. `375px` Mobile Viewport Truncation & Wrapping Risks
- **Indic String Expansion**: Agglutinative Tamil and Kannada phrases typically expand **35%–85%** in character/pixel width over English.
- **Audited Layout Pressure Points at `375px` (`WorkerMyShiftPanel.tsx`, `FieldMobileFlow.tsx`, `AppStates.tsx`, `manifest.ts`)**:
  1. `AppStates.tsx` `SuccessToast` (`className="truncate"` on line 238): Long `ta`/`kn` confirmation sentences will clip mid-word with `...` at `375px`; switch to `line-clamp-2` or keep toast titles concise.
  2. `AppStates.tsx` `ErrorBanner`, `ConflictBanner`, `UnauthenticatedCard`, `PrepaidExhaustedCard`, `DocumentExpiredCard`: Action buttons have `whitespace-nowrap` — long Tamil/Kannada CTA labels (`உங்கள் ஆவணத்தைப் புதுப்பித்து பதிவேற்றவும்`) risk horizontal overflow inside `375px` cards; cap button CTAs at <= 22 graphemes or allow `whitespace-normal`.
  3. `WorkerMyShiftPanel.tsx` 2-column pay summary (`grid-cols-2` on line 231): Side-by-side labels (`myShift.guaranteedBasePay`, `myShift.waitingBankPayout`, `myShift.optionalBooster`) have ~140px usable width per column on `375px` screens; require crisp 2–3 word phrasing.
  4. `FieldMobileFlow.tsx` (`max-w-[360px]`): Adding `த` (`ta`) and `ಕ` (`kn`) alongside `EN / తె / हि` increases the 3-button toggle (`SUPPORTED_LANGUAGES`) to 5 buttons (`min-w-11` = 44px each -> 220px), which crowds `<h3 className="truncate">` in the 360px header.
  5. `src/navigation/manifest.ts` `mobilePrimary` `shortLabel` items: Keep localized mobile bottom-nav/tab `shortLabel` values under ~14 characters so tabs never collide at `375px`.

---

## 3. Native-Speaker QA Sign-Off Checklist

| Key | Context | en | Risk | Native QA Status |
|---|---|---|---|---|
| `app.errorBoundaryTitle` | `src/i18n/en.ts` | `Something went wrong while rendering this view` | Politeness register; avoid technical word "rendering" in `ta`/`kn`; keep actionable at `375px`. | `PENDING_NATIVE_QA` |
| `auth.signIn` | `src/i18n/en.ts` | `Sign In` | Avoid lazy transliteration (`சைன் இன்` / `ಸೈನ್ ಇನ್`); pair `உள்நுழைக` / `ಲಾಗಿನ್ ಆಗಿ` naturally for workers. | `PENDING_NATIVE_QA` |
| `auth.role.WORKER` | `src/i18n/en.ts` | `Field Worker` | Respectful hospitality dignity framing (`களப் பணியாளர்` / `ಕ್ಷೇತ್ರ ಸಿಬ್ಬಂದಿ` or `ಕೆಲಸಗಾರರು`) without demeaning tone. | `PENDING_NATIVE_QA` |
| `action.approve` | `src/i18n/en.ts` | `Approve` | High-stakes maker-checker CTA; avoid `அப்ரூவ்` / `ಅಪ್ರೂವ್`; test compact table button fit. | `PENDING_NATIVE_QA` |
| `action.reject` | `src/i18n/en.ts` | `Reject` | High-stakes rejection CTA; avoid `ரிஜெக்ட்` / `ತಿರಸ್ಕರಿಸು` informal tone (`நிராகரி` / `ತಿರಸ್ಕರಿಸಿ`). | `PENDING_NATIVE_QA` |
| `action.sos` | `src/i18n/en.ts` · `FieldMobileFlow.tsx` | `Emergency SOS` | Must keep `SOS` unmistakable + concise within full-width mobile tap target. | `PENDING_NATIVE_QA` |
| `state.401-unauth.title` | `src/i18n/en.ts` · `AppStates.tsx` | `Authentication required (401)` | Keep `(401)` HTTP code for supportability; prevent wrapping overflow on compact alert card. | `PENDING_NATIVE_QA` |
| `state.403-forbidden.title` | `src/i18n/en.ts` · `AppStates.tsx` | `Access restricted (403)` | Neutral non-accusatory phrasing for role mismatch across Buyer/Agency/Worker views. | `PENDING_NATIVE_QA` |
| `state.409-conflict.title` | `src/i18n/en.ts` · `AppStates.tsx` | `Version conflict (409)` | Explain stale concurrent edit plainly (avoid literal "version war/fight" calques in `ta`/`kn`). | `PENDING_NATIVE_QA` |
| `state.429-rate-limited.title` | `src/i18n/en.ts` · `AppStates.tsx` | `Too many requests (429)` | Polite wait prompt (`தயவுசெய்து சற்றுப் பொறுத்து...` / `ದಯವಿಟ್ಟು ಸ್ವಲ್ಪ ಕಾಯಿರಿ`). | `PENDING_NATIVE_QA` |
| `state.503-maintenance.title` | `src/i18n/en.ts` · `AppStates.tsx` | `Service unavailable (503)` | Honest fail-closed outage copy without false "saved" reassurance. | `PENDING_NATIVE_QA` |
| `state.prepaid-exhausted-mid-flow.cta` | `src/i18n/en.ts` (vs `AppStates.tsx`: `Add Prepaid Credit`) | `Top up wallet` | **P0 INVARIANT RISK**: Do NOT translate `wallet` literally (`வாலெட்` / `ವಾಲೆಟ್`); use B2B prepaid credit wording aligned with `AppStates.tsx`. | `PENDING_NATIVE_QA` |
| `state.document-expired-block.cta` | `src/i18n/en.ts` (`AppStates.tsx`: `Upload Renewal`) | `Upload renewed document` | Button uses `whitespace-nowrap`; Indic translation can exceed `375px` card width if verbose. | `PENDING_NATIVE_QA` |
| `state.session-expiry-with-draft.title` | `src/i18n/en.ts` · `AppStates.tsx` | `Session expired — draft preserved` | Reassure user their unsaved shift/booking entry is safe in polite formal register. | `PENDING_NATIVE_QA` |
| `state.success-toast.title` | `src/i18n/en.ts` · `AppStates.tsx` | `Saved and confirmed` | `SuccessToast` applies CSS `truncate`; verify zero mid-word clipping in `ta`/`kn` at `375px`. | `PENDING_NATIVE_QA` |
| `myShift.zeroFeeNote` | `src/i18n/en.ts` · `WorkerMyShiftPanel.tsx` | `₹0 worker fee · Free forever` | Non-negotiable zero-fee guarantee; preserve `₹0` and permanent meaning (`என்றென்றும்` / `ಶಾಶ್ವತವಾಗಿ`). | `PENDING_NATIVE_QA` |
| `myShift.zeroFeeDbtGuarantee` | `src/i18n/en.ts` · `WorkerMyShiftPanel.tsx` · `ZeroFeeTrustShield.tsx` | `₹0 worker fee forever · No worker wallet · Direct bank DBT` | **P0 FINANCIAL INVARIANT**: Keep `DBT` + explicit denial of any worker wallet inside compact pill wrapping at `375px`. | `PENDING_NATIVE_QA` |
| `myShift.guaranteedBasePay` | `src/i18n/en.ts` · `WorkerMyShiftPanel.tsx` | `Guaranteed Base Pay` | Placed inside 2-column `grid-cols-2` box (~140px wide at `375px`); prevent awkward word split. | `PENDING_NATIVE_QA` |
| `myShift.waitingBankPayout` | `src/i18n/en.ts` · `WorkerMyShiftPanel.tsx` | `Waiting for bank payout` | Clarify pending direct bank settlement vs platform custody in short 11px label. | `PENDING_NATIVE_QA` |
| `myShift.scanCheckInQrBtn` | `src/i18n/en.ts` · `WorkerMyShiftPanel.tsx` | `Scan Check-In QR` | Primary 64px worker thumb CTA; keep `QR` + polite imperative (`செக்-இன் QR ஸ்கேன் செய்க` / `ಚೆಕ್-ಇನ್ QR ಸ್ಕ್ಯಾನ್ ಮಾಡಿ`). | `PENDING_NATIVE_QA` |
| `myShift.sosSwapBtn` | `src/i18n/en.ts` · `WorkerMyShiftPanel.tsx` | `Can't Make It — Trigger SOS Swap` | Critical shift-replacement trigger; avoid blaming worker while clearly distinguishing from `112` life safety. | `PENDING_NATIVE_QA` |
| `myShift.realEmergencyNote` | `src/i18n/en.ts` · `WorkerMyShiftPanel.tsx` | `For an immediate safety emergency, call 112 directly.` | Life-safety emergency instruction; verify immediate clarity & `112` Latin digits. | `PENDING_NATIVE_QA` |
| `qrCard.badgeActive` | `src/i18n/en.ts` · `OfflineQrTokenCard` | `Manual Contingency (Unverified)` | Honesty contract: never imply manual QR display confirms server attendance. | `PENDING_NATIVE_QA` |
| `qrScan.offlineNote` | `src/i18n/en.ts` · `QrCameraScannerPanel` | `Offline — scanned tokens are queued locally as Pending verification and do NOT confirm server attendance until synced online.` | Must preserve strong negation (`do NOT confirm`) in `ta`/`kn` without softening failure warning. | `PENDING_NATIVE_QA` |
| `dpdp.title` | `src/i18n/en.ts` · `DpdpConsentPanel.tsx` | `DPDP Rule 3 Privacy Notice & Consent` | Statutory accuracy under DPDP Act 2023; keep `DPDP` acronym + native legal consent term (`ஒப்புதல்` / `ಸಮ್ಮತಿ`). | `PENDING_NATIVE_QA` |
| `dpdp.withdrawBtn` | `src/i18n/en.ts` · `DpdpConsentPanel.tsx` | `Withdraw All Consent` | Legal right to revoke consent cleanly; verify compact button alignment beside Save/Export at `375px`. | `PENDING_NATIVE_QA` |
| `kyc.errFullAadhaar` | `src/i18n/en.ts` · `WorkerKycPanel.tsx` | `Full 12-digit Aadhaar rejected for your privacy. Enter only the last 4 digits.` | PII privacy guard; politely warn workers **not** to type full 12 digits (`12` & `4` in Latin digits). | `PENDING_NATIVE_QA` |
| `kyc.statusHardBlock` | `src/i18n/en.ts` · `WorkerKycPanel.tsx` | `HARD_BLOCK` | Enum badge / status label: decide whether to keep code token or render localized status badge (`கட்டாயத் தடை` / `ಕಡ್ಡಾಯ ತಡೆ`). | `PENDING_NATIVE_QA` |
| `StandbyReplacementsPanel.trustBadge` (inline) | `src/components/StandbyReplacementsPanel.tsx` | `Rs. 0 worker fee forever · No worker wallet · Direct bank DBT` | Inline `COPY` object currently omits `ta`/`kn` (and leaves `te`/`hi` `trustBadge` untranslated in English!). | `PENDING_NATIVE_QA` |
| `SafetySosIncidentsPanel.footerPoshReminder` (inline) | `src/components/SafetySosIncidentsPanel.tsx` | `POSH Dignity Charter & DPDP Act 2023 controls enforced server-side.` | Inline `COPY` only covers `en`/`te`/`hi`; keep `POSH` and `DPDP` acronyms + dignified tone in `ta`/`kn`. | `PENDING_NATIVE_QA` |
| `FinanceReportsPanel` tax disclaimer (hardcoded) | `src/components/FinanceReportsPanel.tsx` | `TDS/TCS statutory rates pending signed CA confirmation` | Hardcoded English; verify `TDS`/`TCS` + `CA` statutory precision once extracted to `src/i18n/`. | `PENDING_NATIVE_QA` |
| `CommercialOpsPanel` credits note (hardcoded) | `src/components/CommercialOpsPanel.tsx` | `Closed-system non-cash service credits only. Non-transferable, non-withdrawable, and redeemable solely for platform service fees — not a cash wallet or PPI.` | Hardcoded English + uses float `abs / 100` (`formatPaiseInr`); must distinguish B2B service credit from cash wallet/PPI. | `PENDING_NATIVE_QA` |
| `DayOneOpsPanel` PF/ESIC label (hardcoded) | `src/components/DayOneOpsPanel.tsx` | `Statutory Docs (PF / ESIC)` | Verify whether workers/agencies recognize `EPFO / PF` and `ESIC` directly in `ta`/`kn` vs adding parenthetical gloss. | `PENDING_NATIVE_QA` |
| `WorkerTrustPanel` payout mirror (hardcoded) | `src/components/WorkerTrustPanel.tsx` | `Read-only status mirror only — zero worker wallet or balance ledger is maintained here.` | **P0 FINANCIAL INVARIANT**: Hardcoded English; confirm unambiguous translation of "read-only mirror" + zero wallet custody. | `PENDING_NATIVE_QA` |
| `manifest: worker.earnings.overview` | `src/navigation/manifest.ts` | `Earnings` (`shortLabel: 'Earnings'`) | `mobilePrimary: true`; `ta` (`வருமானம்`) / `kn` (`ಗಳಿಕೆ`) must fit `375px` mobile primary nav slot cleanly. | `PENDING_NATIVE_QA` |
| `manifest: worker.appeals.submit` | `src/navigation/manifest.ts` | `Raise Appeal` (`shortLabel: 'Appeals'`) | Zero-fee fairness appeal navigation item; avoid court/criminal connotations in `ta`/`kn` (`மேல்முறையீடு` / `ಮೇಲ್ಮನವಿ`). | `PENDING_NATIVE_QA` |
| `manifest: buyer.gate.live-muster` | `src/navigation/manifest.ts` | `Live Muster Sheet` (`shortLabel: 'Live Muster'`) | Hospitality operations idiom (`Muster` = attendance roll call: `நேரடி வருகைப் பட்டியல்` / `ಲೈವ್ ಹಾಜರಾತಿ ಪಟ್ಟಿ`); avoid literal military calques. | `PENDING_NATIVE_QA` |
| `manifest: agency.vault.pf-esic` | `src/navigation/manifest.ts` | `PF & ESIC Proof` | Statutory deposit verification label; preserve `PF & ESIC` acronyms verbatim. | `PENDING_NATIVE_QA` |
| `manifest: public.overview.zero-fee` | `src/navigation/manifest.ts` | `₹0 Worker Fee Pledge` | Public pledge headline; ensure `₹0` leads cleanly without grammatical particle collision in `ta`/`kn`. | `PENDING_NATIVE_QA` |
