# AtithiOps V4 — Integration-Gap Diff Spec: Zero-Wallet DBT Copy & `ta`/`kn` Parity Outside Wave C

> **Branch Caveat (`audit/v4-isolated-slices` vs `main`):** AI Studio 1 (/u/5) inspected `origin/main` (note `src/i18n/{en,te,hi}.ts` wallet CTA was ALREADY fixed in Arena 2 Turn 11 `ab1169b` on `audit/v4-isolated-slices`).

## Snapshot & Branch Provenance (Verified on Workspace Disk)

- **Workspace inspected**: `/app/applet` (sandbox snapshot).
- **Git metadata status**: **No `.git` directory is present in `/app/applet`** (`git rev-parse --abbrev-ref HEAD` / `git rev-parse HEAD` fail with `fatal: not a git repository`). Exact commit hash cannot be confirmed from local git history.
- **Observed snapshot version markers on disk**:
  - `index.html:6,9`: `AtithiOps — Banquet & Event Staffing Trust OS (V14.78)`, meta description lists `EN/తె/हि worker shift preview`.
  - `ui-kit/tokens/web.css:1`: generated from `ui-kit/tokens/tokens.json` `v3.4.2` (SHA-256: `1d568de858a2972eb0df0f87cc425c923a62194e4036b289edfe591e145afbed`, 4,760 bytes).
  - `scripts/ui-rollout-baseline.json:2-3`: `"wave": "V4-08F.1"`, `"uiKitVersion": "3.4.2"`.
  - `src/i18n/index.tsx:9`: `export type SupportedLang = 'en' | 'te' | 'hi';`.
  - `src/i18n/` directory contents: `en.ts`, `hi.ts`, `index.tsx`, `te.ts` only (`src/i18n/ta.ts` and `src/i18n/kn.ts` **do not exist** in this snapshot).
- **Branch / file gaps vs `audit/v4-isolated-slices` (`>= b4efe4c`)**:
  - Commit `b4efe4c` and branch `audit/v4-isolated-slices`: **not present in this snapshot, verify on `audit/v4-isolated-slices` >= `b4efe4c`**.
  - `src/components/WaveCDestinationRoute.tsx` and `src/views/WaveCDestinationRoute.tsx` (Wave C destination wrapper / locale-switching host): **not present in this snapshot, verify on `audit/v4-isolated-slices` >= `b4efe4c`**.
  - Partial `ta`/`kn` groundwork *is* present in this snapshot's newer server guards (`server/v4AdminBuyerPolishRules.ts:5,39`, `server/v4IncidentCommsTemplateGuard.ts:10,53`, `server/v4LocaleDraftPreserver.ts:4,98`, `server/v4NotificationPreferenceGuard.ts:103`) and Indic numeral ranges (`0x0BE6..0x0BEF` Tamil, `0x0CE6..0x0CEF` Kannada in `src/components/StandbyReplacementsPanel.tsx:309,311`, `src/domain/commGuard.ts:67,69`, `src/domain/fraudGuard.ts:207,209`, `server/unifiedApprovalsApi.ts:90,92`, `server/waveBApi.ts:43,45`), confirming `server/` V4 slices are ahead of `src/i18n/` & `ui-kit/tokens/`.

---

## Part 1 — Wire `src/i18n/en.ts:101` (`'Top up wallet'`) & Coupled UI to Zero-Wallet Direct Bank DBT Copy

### 1.1 Policy Mismatch Diagnosed

AtithiOps's core financial guarantee — explicitly encoded in `src/i18n/en.ts:357`, `src/i18n/te.ts:358`, `src/i18n/hi.ts:358`, `src/views/LandingPage.tsx:123`, and `src/views/ProductShellView.tsx:3562,3565` — is:

> `₹0 worker fee forever · No worker wallet · Direct bank DBT`
> `No stored-value wallet balance or hidden platform deductions. Payout status mirrors verified shift closes only.`

However, `state.prepaid-exhausted-mid-flow.*` and its coupled UI surfaces still use consumer/stored-value **"wallet"** wording (`Top up wallet`, `வాలెట్` / `వాలెట్`, `वॉलेट रिचार्ज करें`, `Self-serve wallet top-up`, `Sponsor wallet`):

| File & Line | Current Text / Code in Snapshot | Violation |
| --- | --- | --- |
| `src/i18n/en.ts:100` | `'state.prepaid-exhausted-mid-flow.title': 'Prepaid balance exhausted'` | Ambiguous stored-value framing |
| `src/i18n/en.ts:101` | `'state.prepaid-exhausted-mid-flow.cta': 'Top up wallet'` | **Explicitly violates zero-wallet DBT mandate** |
| `src/i18n/te.ts:101` | `'state.prepaid-exhausted-mid-flow.title': 'ప్రీపెయిడ్ బ్యాలెన్స్ అయిపోయింది'` | Same as `en.ts:100` |
| `src/i18n/te.ts:102` | `'state.prepaid-exhausted-mid-flow.cta': 'వాలెట్ టాప్-అప్'` ("Wallet top-up") | **Uses "వాలెట్" (wallet)** |
| `src/i18n/hi.ts:101` | `'state.prepaid-exhausted-mid-flow.title': 'प्रीपेड बैलेंस समाप्त'` | Same as `en.ts:100` |
| `src/i18n/hi.ts:102` | `'state.prepaid-exhausted-mid-flow.cta': 'वॉलेट रिचार्ज करें'` ("Recharge wallet") | **Uses "वॉलेट" (wallet)** |
| `src/views/ProductShellView.tsx:1912` | `'Self-serve wallet top-up is not enabled in this pilot shell. Contact Operations to credit your account before retrying.'` | **Hardcoded unlocalized string containing "wallet top-up"** |
| `src/components/AppStates.tsx:418-427` | Hardcoded `'Prepaid Balance Exhausted'`, `'Top up before confirming new bookings.'`, button `'Add Prepaid Credit'`, prop `onTopUp` | Hardcoded English (ignores `useI18n()` / `en.ts:100-101` completely) |
| `src/data/screenRegistry.ts:63` | `trigger: 'Sponsor wallet or prepaid event pack hits 0 paise'`, `requiredBehavior: '... guide user to top-up flow.'` | Uses `'Sponsor wallet'` terminology in canonical state spec |

*(Note: Lucide icon import `<Wallet>` in `src/views/ProductShellView.tsx:2032,2062,2145` is purely a visual icon next to `'Finance & GST'` / `'Earnings'` labels and does NOT display stored-value wallet copy.)*

### 1.2 Exact Diffs Required Across `en` / `te` / `hi` (plus new `ta` / `kn`)

#### A. `src/i18n/en.ts:100-101` (and optional body/note key for `ProductShellView.tsx:1912` & `AppStates.tsx:418-428`)

```diff
--- a/src/i18n/en.ts
+++ b/src/i18n/en.ts
@@ -98,8 +98,10 @@
   'state.session-expiry-with-draft.title': 'Session expired — draft preserved',
   'state.session-expiry-with-draft.cta': 'Sign in & resume',
-  'state.prepaid-exhausted-mid-flow.title': 'Prepaid balance exhausted',
-  'state.prepaid-exhausted-mid-flow.cta': 'Top up wallet',
+  'state.prepaid-exhausted-mid-flow.title': 'Prepaid shift allocation exhausted',
+  'state.prepaid-exhausted-mid-flow.body': 'Available allocation: {available}{requiredPart}. No stored-value wallet is used — settle or allocate an invoice/DBT shift pack before confirming bookings.',
+  'state.prepaid-exhausted-mid-flow.cta': 'Request prepaid allocation (DBT)',
+  'state.prepaid-exhausted-mid-flow.pilotHint': 'Self-serve prepaid allocation top-up is not enabled in this pilot shell (direct bank DBT settlement only, no wallet). Contact Operations to credit your B2B allocation before retrying.',
   'state.document-expired-block.title': 'Required document expired',
   'state.document-expired-block.cta': 'Upload renewed document',
```

#### B. `src/i18n/te.ts:101-102`

```diff
--- a/src/i18n/te.ts
+++ b/src/i18n/te.ts
@@ -99,8 +99,10 @@
   'state.session-expiry-with-draft.title': 'సెషన్ ముగిసింది — డ్రాఫ్ట్ భద్రంగా ఉంది',
   'state.session-expiry-with-draft.cta': 'సైన్ ఇన్ చేసి కొనసాగించు',
-  'state.prepaid-exhausted-mid-flow.title': 'ప్రీపెయిడ్ బ్యాలెన్స్ అయిపోయింది',
-  'state.prepaid-exhausted-mid-flow.cta': 'వాలెట్ టాప్-అప్',
+  'state.prepaid-exhausted-mid-flow.title': 'ప్రీపెయిడ్ షిఫ్ట్ కేటాయింపు పూర్తయింది',
+  'state.prepaid-exhausted-mid-flow.body': 'అందుబాటులో ఉన్న కేటాయింపు: {available}{requiredPart}. వాలెట్ లేదు — కొత్త బుకింగ్‌ల ముందు ఇన్‌వాయిస్ / నేరుగా బ్యాంక్ DBT ప్రీపెయిడ్ ప్యాక్ జోడించండి.',
+  'state.prepaid-exhausted-mid-flow.cta': 'ప్రీపెయిడ్ కేటాయింపు కోరండి (DBT)',
+  'state.prepaid-exhausted-mid-flow.pilotHint': 'ఈ పైలట్ షెల్‌లో సెల్ఫ్-సర్వ్ ప్రీపెయిడ్ కేటాయింపు అందుబాటులో లేదు (వాలెట్ లేదు — నేరుగా బ్యాంక్ DBT మాత్రమే). మళ్లీ ప్రయత్నించే ముందు ఆపరేషన్స్‌ను సంప్రదించండి.',
   'state.document-expired-block.title': 'అవసరమైన డాక్యుమెంట్ గడువు ముగిసింది',
```

#### C. `src/i18n/hi.ts:101-102`

```diff
--- a/src/i18n/hi.ts
+++ b/src/i18n/hi.ts
@@ -99,8 +99,10 @@
   'state.session-expiry-with-draft.title': 'सेशन समाप्त — ड्राफ्ट सुरक्षित है',
   'state.session-expiry-with-draft.cta': 'साइन इन करें और जारी रखें',
-  'state.prepaid-exhausted-mid-flow.title': 'प्रीपेड बैलेंस समाप्त',
-  'state.prepaid-exhausted-mid-flow.cta': 'वॉलेट रिचार्ज करें',
+  'state.prepaid-exhausted-mid-flow.title': 'प्रीपेड शिफ्ट आवंटन समाप्त',
+  'state.prepaid-exhausted-mid-flow.body': 'उपलब्ध आवंटन: {available}{requiredPart}। कोई वॉलेट नहीं है — नई बुकिंग की पुष्टि से पहले इनवॉइस / डायरेक्ट बैंक DBT प्रीपेड आवंटन जोड़ें।',
+  'state.prepaid-exhausted-mid-flow.cta': 'प्रीपेड आवंटन अनुरोध करें (DBT)',
+  'state.prepaid-exhausted-mid-flow.pilotHint': 'इस पायलट शेल में सेल्फ़-सर्व प्रीपेड आवंटन उपलब्ध नहीं है (कोई वॉलेट नहीं — केवल डायरेक्ट बैंक DBT)। दोबारा प्रयास से पहले ऑपरेशंस से संपर्क करें।',
   'state.document-expired-block.title': 'आवश्यक दस्तावेज़ की अवधि समाप्त',
```

#### D. Seed Entries for New `src/i18n/ta.ts` & `src/i18n/kn.ts` (aligning with `myShift.zeroFeeDbtGuarantee`)

- **`src/i18n/ta.ts`**:
  - `'state.prepaid-exhausted-mid-flow.title'`: `'ப்ரீபெய்ட் ஷிப்ட் ஒதுக்கீடு முடிந்துவிட்டது'`
  - `'state.prepaid-exhausted-mid-flow.body'`: `'கிடைக்கும் ஒதுக்கீடு: {available}{requiredPart}. பணப்பை (வாலெட்) இல்லை — புதிய பதிவுகளை உறுதிசெய்யும் முன் இன்வாய்ஸ் / நேரடி வங்கி DBT ப்ரீபெய்ட் ஒதுக்கீட்டைச் சேர்க்கவும்.'`
  - `'state.prepaid-exhausted-mid-flow.cta'`: `'ப்ரீபெய்ட் ஒதுக்கீடு கோரவும் (DBT)'`
  - `'state.prepaid-exhausted-mid-flow.pilotHint'`: `'இந்த பைலட் ஷெல்லில் சுய-சேவை ப்ரீபெய்ட் ஒதுக்கீடு இயக்கப்படவில்லை (வாலெட் இல்லை — நேரடி வங்கி DBT மட்டுமே). மீண்டும் முயற்சிக்கும் முன் ஆபரேஷன்ஸ் குழுவைத் தொடர்பு கொள்ளவும்.'`
  - `'myShift.zeroFeeDbtGuarantee'`: `'பணியாளர் கட்டணம் ₹0 · வாலெட் இல்லை · நேரடி வங்கி DBT'`
- **`src/i18n/kn.ts`**:
  - `'state.prepaid-exhausted-mid-flow.title'`: `'ಪ್ರಿಪೇಯ್ಡ್ ಶಿಫ್ಟ್ ಹಂಚಿಕೆ ಮುಗಿದಿದೆ'`
  - `'state.prepaid-exhausted-mid-flow.body'`: `'ಲಭ್ಯವಿರುವ ಹಂಚಿಕೆ: {available}{requiredPart}. ಯಾವುದೇ ವಾಲೆಟ್ ಇಲ್ಲ — ಹೊಸ ಬುಕಿಂಗ್‌ಗಳನ್ನು ದೃಢೀಕರಿಸುವ ಮೊದಲು ಇನ್‌ವಾಯ್ಸ್ / ನೇರ ಬ್ಯಾಂಕ್ DBT ಪ್ರಿಪೇಯ್ಡ್ ಹಂಚಿಕೆಯನ್ನು ಸೇರಿಸಿ.'`
  - `'state.prepaid-exhausted-mid-flow.cta'`: `'ಪ್ರಿಪೇಯ್ಡ್ ಹಂಚಿಕೆ ವಿನಂತಿಸಿ (DBT)'`
  - `'state.prepaid-exhausted-mid-flow.pilotHint'`: `'ಈ ಪೈಲಟ್ ಶೆಲ್‌ನಲ್ಲಿ ಸ್ವಯಂ-ಸೇವಾ ಪ್ರಿಪೇಯ್ಡ್ ಹಂಚಿಕೆ ಸಕ್ರಿಯವಾಗಿಲ್ಲ (ವಾಲೆಟ್ ಇಲ್ಲ — ನೇರ ಬ್ಯಾಂಕ್ DBT ಮಾತ್ರ). ಮತ್ತೆ ಪ್ರಯತ್ನಿಸುವ ಮೊದಲು ಆಪರೇಷನ್ಸ್ ಅನ್ನು ಸಂಪರ್ಕಿಸಿ.'`
  - `'myShift.zeroFeeDbtGuarantee'`: `'ಕಾರ್ಮಿಕರಿಗೆ ₹0 ಶುಲ್ಕ · ವಾಲೆಟ್ ಇಲ್ಲ · ನೇರ ಬ್ಯಾಂಕ್ DBT'`

#### E. Coupled Component, Shell & Registry Wiring

1. **`src/components/AppStates.tsx:401-432` (`PrepaidExhaustedCard`)**:
   - Currently does **not** import or call `useI18n()`. Wire `const { t } = useI18n();` so heading (`:418`), description (`:419-422`), and CTA button (`:427`) render `t('state.prepaid-exhausted-mid-flow.title')`, `t('state.prepaid-exhausted-mid-flow.body')` (with `{available}` and optional ` · Required to confirm: ${requiredLabel}`), and `t('state.prepaid-exhausted-mid-flow.cta')` instead of hardcoded `'Prepaid Balance Exhausted'` / `'Top up before confirming new bookings.'` / `'Add Prepaid Credit'`.
   - Keep prop name `onTopUp` backwards-compatible (or alias `onRequestAllocation?: () => void`) so `src/components/ScreenCatalogWorkbench.tsx:322-326` continues compiling cleanly.
2. **`src/views/ProductShellView.tsx:1901-1916`**:
   - Note that `:1905` retains `upperCode.includes('WALLET_EXHAUSTED')` **only as an error-code matcher** for legacy/API 402 codes (keep matcher for backwards compatibility), while `:1912` UI copy MUST replace `'Self-serve wallet top-up is not enabled in this pilot shell...'` with `{t('state.prepaid-exhausted-mid-flow.pilotHint')}`.
3. **`src/data/screenRegistry.ts:63`**:
   - Update `trigger`: `'Sponsor B2B prepaid shift pack or DBT allocation hits 0 paise'` (replacing `'Sponsor wallet...'`), and `requiredBehavior`: `'Block reservation atomically at DB boundary and guide user to direct bank DBT / invoice prepaid allocation flow (no consumer/worker stored-value wallet).'`.

---

## Part 2 — Adding `ta` (Tamil) & `kn` (Kannada) Parity Outside Wave C

### 2.1 Core i18n Provider & Dictionary Parity

| Target File & Exact Lines | Current Snapshot State | Required Integration Change |
| --- | --- | --- |
| `src/i18n/ta.ts` *(missing)* | File does not exist in `src/i18n/` | Create `export const ta: I18nDictionary = { ... };` covering all **376** keys of `I18nKey` (`src/i18n/en.ts:374-375`) + any newly added keys (`state.prepaid-exhausted-mid-flow.body`, `.pilotHint`). Note `en.ts` has 376 lines (`I18nKey` type enforced by `Record<I18nKey, string>`). |
| `src/i18n/kn.ts` *(missing)* | File does not exist in `src/i18n/` | Create `export const kn: I18nDictionary = { ... };` covering every key in `I18nKey` (`Record<I18nKey, string>`). |
| `src/i18n/index.tsx:2,5-21,29,98` | Line `:9` `export type SupportedLang = 'en' \| 'te' \| 'hi';`; `:11-15` only EN/TE/HI; `:17-21` `I18N_DICTIONARIES` missing `ta`/`kn`; `:29` `readStoredLang()` checks only `'en' \| 'te' \| 'hi'`; `:98` exports `{ en, te, hi }`. | 1. Import `{ ta } from './ta'` and `{ kn } from './kn'` (`:6-7`).<br>2. Expand `SupportedLang = 'en' \| 'te' \| 'hi' \| 'ta' \| 'kn'` (`:9`).<br>3. Add `{ code: 'ta', nativeLabel: 'த', ariaLabel: 'Tamil' }` and `{ code: 'kn', nativeLabel: 'ಕ', ariaLabel: 'Kannada' }` to `SUPPORTED_LANGUAGES` (`:11-15`).<br>4. Register `ta, kn` in `I18N_DICTIONARIES` (`:17-21`) and re-export `{ en, te, hi, ta, kn }` (`:98`).<br>5. Update `readStoredLang()` (`:29`) guard to allow `'ta'` and `'kn'`. |

Exact diff for `src/i18n/index.tsx`:

```diff
--- a/src/i18n/index.tsx
+++ b/src/i18n/index.tsx
@@ -1,24 +1,30 @@
 /**
- * AtithiOps V14.30 — Centralized i18n Provider & Hook (EN / TE / HI)
+ * AtithiOps V4 — Centralized i18n Provider & Hook (EN / TE / HI / TA / KN)
  */
 import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
 import { en, type I18nDictionary, type I18nKey } from './en';
 import { te } from './te';
 import { hi } from './hi';
+import { ta } from './ta';
+import { kn } from './kn';
 
-export type SupportedLang = 'en' | 'te' | 'hi';
+export type SupportedLang = 'en' | 'te' | 'hi' | 'ta' | 'kn';
 
 export const SUPPORTED_LANGUAGES: ReadonlyArray<{ code: SupportedLang; nativeLabel: string; ariaLabel: string }> = [
   { code: 'en', nativeLabel: 'EN', ariaLabel: 'English' },
   { code: 'te', nativeLabel: 'తె', ariaLabel: 'Telugu' },
   { code: 'hi', nativeLabel: 'हि', ariaLabel: 'Hindi' },
+  { code: 'ta', nativeLabel: 'த', ariaLabel: 'Tamil' },
+  { code: 'kn', nativeLabel: 'ಕ', ariaLabel: 'Kannada' },
 ];
 
 export const I18N_DICTIONARIES: Record<SupportedLang, I18nDictionary> = {
   en,
   te,
   hi,
+  ta,
+  kn,
 };
 
 const STORAGE_KEY = 'atithiops.lang';
 
 function readStoredLang(): SupportedLang {
   try {
     if (typeof window === 'undefined' || !window.localStorage) return 'en';
     const raw = window.localStorage.getItem(STORAGE_KEY);
-    if (raw === 'en' || raw === 'te' || raw === 'hi') return raw;
+    if (raw === 'en' || raw === 'te' || raw === 'hi' || raw === 'ta' || raw === 'kn') return raw;
   } catch {
```

### 2.2 `src/ui/LanguageSelectorPill.tsx` & 375px Mobile Layout Impact

1. **`src/ui/LanguageSelectorPill.tsx:1,9-13,24,38`**:
   - `:1` currently defines `export type SupportedLocaleCode = 'en' | 'te' | 'hi';` separately from `SupportedLang`. Expand to `'en' | 'te' | 'hi' | 'ta' | 'kn'`.
   - `:9-13` `DEFAULT_LANGUAGE_OPTIONS`: add `{ code: 'ta', shortLabel: 'த', ariaLabel: 'Switch language to Tamil' }` and `{ code: 'kn', shortLabel: 'ಕ', ariaLabel: 'Switch language to Kannada' }`.
   - **375px width hazard on `:38`**: With 5 buttons at `min-w-11` (`44px`), `gap-0.5` (`2px`), and `p-0.5`, the pill width grows from `~142px` (3 locales) to `~234px` (5 locales). Update `:38` from `inline-flex items-center ...` to `inline-flex flex-wrap items-center max-w-full ...` so narrow mobile headers wrap gracefully instead of causing horizontal overflow, while preserving `min-h-11 min-w-11` (`44x44px` touch target).

```diff
--- a/src/ui/LanguageSelectorPill.tsx
+++ b/src/ui/LanguageSelectorPill.tsx
@@ -1,4 +1,4 @@
-export type SupportedLocaleCode = 'en' | 'te' | 'hi';
+export type SupportedLocaleCode = 'en' | 'te' | 'hi' | 'ta' | 'kn';
 
 export interface LanguageOption {
   code: SupportedLocaleCode;
@@ -10,6 +10,8 @@ export const DEFAULT_LANGUAGE_OPTIONS: readonly LanguageOption[] = [
   { code: 'en', shortLabel: 'EN', ariaLabel: 'Switch language to English' },
   { code: 'te', shortLabel: 'తె', ariaLabel: 'Switch language to Telugu' },
   { code: 'hi', shortLabel: 'हि', ariaLabel: 'Switch language to Hindi' },
+  { code: 'ta', shortLabel: 'த', ariaLabel: 'Switch language to Tamil' },
+  { code: 'kn', shortLabel: 'ಕ', ariaLabel: 'Switch language to Kannada' },
 ] as const;
@@ -35,7 +37,7 @@ export function LanguageSelectorPill({
     <div
       role="group"
       aria-label={groupLabel}
-      className={`inline-flex items-center p-0.5 rounded-full bg-[var(--ao-tonal)] border border-[var(--ao-border-control)] gap-0.5 ${className}`.trim()}
+      className={`inline-flex flex-wrap items-center max-w-full p-0.5 rounded-[var(--ao-radius-card)] sm:rounded-full bg-[var(--ao-tonal)] border border-[var(--ao-border-control)] gap-0.5 ${className}`.trim()}
     >
```

2. **Caller Layout Fixes Required for 375px & Responsive Headers**:
   - **`src/App.tsx:261`**: `<div data-testid="global-lang-toggle" className="hidden sm:inline-flex ...">` sits beside `view-mode-toggle` + PWA + Pack buttons; confirm `sm:` (`640px`) width accommodates 5 × `min-w-11` (`~234px`) cleanly without crowding `view-mode-toggle`.
   - **`src/App.tsx:334`**: Mobile drawer uses `className="grid grid-cols-3 gap-1.5 ..."`! With 5 `SUPPORTED_LANGUAGES`, `grid-cols-3` creates an uneven 3+2 grid with an orphan gap. Change to `grid-cols-5 gap-1` (5 × `~62px` fits `375px - 32px = 343px` comfortably while exceeding `44px` width & `min-h-11` height!).
   - **`src/views/ProductShellView.tsx:2611`**: Inside `{user && user.role !== 'WORKER' && (<div className="sm:hidden flex flex-wrap items-center justify-between gap-2 px-4 py-2 ...">)}`, the inner container at `:2611` is `<div className="flex items-center gap-2">` without `flex-wrap`. With `standalone` showing 3 × `44px` utility buttons (`Search`, `Bell`, `KeyRound` = `144px` + gaps) alongside 5-locale `LanguageSelectorPill` (`~234px`), total row width (`~386px`) **overflows a `375px` viewport (`343px` inner width)**. Add `flex-wrap min-w-0` at `:2611`.
   - **`src/views/ProductShellView.tsx:2437,2571,2649,3592`** and **`src/views/LandingPage.tsx:92,163`**: All inherit 5 locales automatically once `DEFAULT_LANGUAGE_OPTIONS` expands (`LandingPage.tsx:162` and `ProductShellView.tsx:3591` already use stacked/wrapping containers).
   - **`src/views/ProductShellView.tsx:4624-4635`**: Command palette locale actions currently only expose `te` & `hi` — add `ta` (`keywords: ['ta', 'tamil', 'language']`, `onSelect: () => setLang('ta')`) and `kn` (`keywords: ['kn', 'kannada', 'language']`, `onSelect: () => setLang('kn')`).
   - **`index.html:9`**: Update meta description `"EN/తె/हि worker shift preview"` -> `"EN/తె/हि/த/ಕ worker shift preview"`. *(Do NOT alter `<title>` at `index.html:6` without updating `EXPECTED_TITLE` in `scripts/check-ui-rollout-gates.mjs`!)*

### 2.3 Downstream TypeScript Compile-Time Blast Radius (`Record<SupportedLang, ...>` & Hardcoded Locale Lists)

Expanding `SupportedLang` in `src/i18n/index.tsx:9` will immediately break `tsc --noEmit` across **8 UI modules** (11 typed records) plus pending public copy and city config unless updated in the same commit:

1. **`src/components/BuyerMusterPanel.tsx:97,103,225`**: `LOCALE_BY_LANG` (`ta: 'ta-IN'`, `kn: 'kn-IN'`), `COVERAGE_BAND_LABELS`, `MUSTER_COPY`. *(Note: `src/domain/domain.test.ts:9478,9481-9482` tests these mappings; keep test expectations in sync.)*
2. **`src/components/SafetySosIncidentsPanel.tsx:196,914`**: `locale: z.enum(['en', 'te', 'hi'])` (`:196`) + `SAFETY_PANEL_COPY` (`:914`).
3. **`src/components/StandbyCalloutsPanel.tsx:148,156`**: `LOCALE_BY_LANG` (`:148`) + `COPY` (`:156`).
4. **`src/components/StandbyReplacementsPanel.tsx:607,703`**: `STANDBY_LOCALE_BY_LANG` (`:607`) + `STANDBY_REPLACEMENT_COPY` (`:703`). *(Note: Indic digit normalizer at `:309,311` already supports Tamil & Kannada!)*
5. **`src/components/SupervisorSignOffPad.tsx:56`**: `DEFAULT_LABELS: Record<SupportedLang, SupervisorSignOffLabels>`.
6. **`src/components/TeamReliabilityPanel.tsx:158,166`**: `LOCALE_BY_LANG` (`:158`) + `COPY` (`:166`).
7. **`src/components/UnifiedApprovalsPanel.tsx:412`**: `UNIFIED_APPROVALS_COPY`.
8. **`src/views/EnterpriseHubView.tsx:294-295`**: `HUB_COPY: Record<SupportedLang, ...>`.
9. **`src/navigation/pendingPublicCopy.ts:11,24-26`**: `export type SupportedPublicLang = 'en' | 'te' | 'hi';` & `PENDING_PUBLIC_DICTIONARY` (`src/navigation/manifest.test.ts:558` checks `['en', 'te', 'hi']` and `scripts/check-pending-blueprints.mjs:179` loops `['en', 'te', 'hi']`). Expand both when `PendingDestinationBlueprint` supports `ta`/`kn`, or keep typed separation until `PENDING_PUBLIC_DICTIONARY` adds `ta`/`kn` keys.
10. **`src/data/cityLaunchConfig.ts:108-136`**:
    - Chennai (`MAA`, `:114`): change `defaultLangOrder: ['en', 'hi', 'te']` -> `['ta', 'en', 'hi', 'te']` and clear/update `:120` note (`'Tamil language pack planned prior to Chennai activation.'`).
    - Bengaluru (`BLR`, `:129`): change `defaultLangOrder: ['en', 'hi', 'te']` -> `['kn', 'en', 'hi', 'te']` and clear/update `:135` note (`'Kannada language pack planned prior to Bengaluru activation.'`).
11. **Backend & PG16 Migration Sync (`server/` + `db/migrations/`)** *(frozen on UI-only rollout branches unless included in server/DB allowlist!)*:
    - Server enums restricted to `['en', 'te', 'hi']`: `server/waveOApi.ts:66,1207`, `server/waveFApi.ts:58`, `server/waveDApi.ts:55,170`, `server/safetySosApi.ts:218`, `server/pilotOpsApi.ts:63,139`.
    - PostgreSQL `CHECK (locale IN ('en', 'te', 'hi'))` constraints requiring forward `ALTER TABLE ... DROP CONSTRAINT / ADD CONSTRAINT` migrations if `PUT /api/v1/onboarding/locale`, DPDP consents, PoSH acknowledgements, or notifications store `'ta'`/`'kn'`:
      - `db/migrations/005_v14_51_pilot_ops.sql:40` (`dpdp_consents.locale`)
      - `db/migrations/008_v14_54_wave_d.sql:149` (`posh_acknowledgements.locale`)
      - `db/migrations/010_v14_56_wave_f.sql:76,94` (`notification_templates.locale`, `notification_outbox.locale`)
      - `db/migrations/014_v14_66_wave_o_onboarding.sql:87` (`user_locale_preferences.locale`)
12. **Wave C Route Guard Integration (`WaveCDestinationRoute.tsx`)**:
    - **Not present in this snapshot, verify on `audit/v4-isolated-slices` >= `b4efe4c`**. When verifying on `audit/v4-isolated-slices`, ensure its locale selector/prop types consume `SupportedLang` (`'en' | 'te' | 'hi' | 'ta' | 'kn'`) and wire `server/v4LocaleDraftPreserver.ts` (which already supports `'ta' | 'kn'` at `:4,98`) so switching to Tamil/Kannada mid-form preserves non-PII drafts.

---

## Owner-Gated Frozen Asset Section — `ui-kit/tokens/web.css` (and `ui-kit/tokens/tokens.json`)

> **DO NOT MODIFY IN STANDARD FEATURE PRs WITHOUT EXPLICIT DESIGN-SYSTEM OWNER APPROVAL.**

### Why `ui-kit/tokens/web.css` Is Owner-Gated / Frozen

1. **Pre-Push SHA-256 Gate (`server/v4PrePushGateCheck.ts:22`)**:
   - `'ui-kit/tokens/web.css'` is listed in `PROTECTED_FILES` (`:19-24`). Any unapproved byte change causes `PROTECTED_FILE_HASH_MISMATCH` against expected SHA-256 (`1d568de858a2972eb0df0f87cc425c923a62194e4036b289edfe591e145afbed` in this snapshot).
2. **UI Rollout Frozen-Path Gate (`scripts/check-ui-rollout-gates.mjs:360-373`)**:
   - `'ui-kit/'` is in `FROZEN_PATHS` (`:361`) and is **not** in `V4_08A1_ALLOWED_PATHS` (`:292-359`). Modifying any file under `ui-kit/` fails `check-ui-rollout-gates.mjs` on rollout branches unless approved.
3. **Single-Source Token Generation (`ui-kit/tokens/web.css:1-2`, `ui-kit/scripts/generate-tokens.mjs`)**:
   - `web.css` is **generated** from `ui-kit/tokens/tokens.json` (`v3.4.2`) via `node ui-kit/scripts/generate-tokens.mjs`, which simultaneously generates iOS (`ios.swift`) & Android (`android.kt`) token files and asserts parity across `tokens.json`, `elevation-motion-z.json`, and `media-packs.json`. Manual edits to `web.css` fail `--check` mode and break multi-platform parity.

### Exact Gaps Observed in `ui-kit/tokens/tokens.json` & `ui-kit/tokens/web.css`

1. **UI font stack (`ui-kit/tokens/tokens.json:81`, `ui-kit/tokens/web.css:47`)**:
   - Current: `'Inter, "Noto Sans Telugu", "Noto Sans Devanagari", system-ui, -apple-system, "Segoe UI", sans-serif'`
   - Missing: `"Noto Sans Tamil"` and `"Noto Sans Kannada"` fallback families (zero external Google Fonts CDN calls permitted — enforced by `scripts/check-ui-rollout-gates.mjs:210-227` — so system/local `@font-face` / OS fonts apply).
2. **Indic line-height tokens (`ui-kit/tokens/tokens.json:84-88`, `ui-kit/tokens/web.css:49-51`)**:
   - Current: `--ao-lh-en: 1.45;`, `--ao-lh-te: 1.6;`, `--ao-lh-hi: 1.55;`
   - Missing: `--ao-lh-ta: 1.6;` and `--ao-lh-kn: 1.6;` to prevent top vowel sign (`Kombu`, `Ottakshara`) clipping in Tamil and Kannada scripts on dense table cells, buttons (`min-h-11`), and pills.
3. **`:lang(...)` selectors (`ui-kit/scripts/generate-tokens.mjs:303-305`, `ui-kit/tokens/web.css:142-144`)**:
   - Current: `:lang(en)`, `:lang(te)`, `:lang(hi)` only (`src/i18n/index.tsx:77` sets `document.documentElement.lang = lang`).
   - Missing: `:lang(ta) { line-height: var(--ao-lh-ta); }` and `:lang(kn) { line-height: var(--ao-lh-kn); }`.

### Owner-Approved Diff Spec (`ui-kit/` + `generate-tokens.mjs`)

1. **`ui-kit/tokens/tokens.json:81,84-88`** (bump `meta.version` & matching manifests if version-bumped per `generate-tokens.mjs:70-72`):
```diff
--- a/ui-kit/tokens/tokens.json
+++ b/ui-kit/tokens/tokens.json
@@ -78,10 +78,12 @@
   "typography": {
     "family": {
       "display": { "$type": "fontFamily", "$value": "Fraunces, Georgia, serif", "$description": "KPI & section display face with Georgia fallback" },
-      "ui": { "$type": "fontFamily", "$value": "Inter, \"Noto Sans Telugu\", \"Noto Sans Devanagari\", system-ui, -apple-system, \"Segoe UI\", sans-serif", "$description": "UI text stack with offline-safe system fallbacks" },
+      "ui": { "$type": "fontFamily", "$value": "Inter, \"Noto Sans Telugu\", \"Noto Sans Devanagari\", \"Noto Sans Tamil\", \"Noto Sans Kannada\", system-ui, -apple-system, \"Segoe UI\", sans-serif", "$description": "UI text stack with offline-safe Indic & system fallbacks" },
       "mono": { "$type": "fontFamily", "$value": "\"IBM Plex Mono\", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace", "$description": "Tabular numerals for currency, IDs, and timers" }
     },
     "indicLineHeight": {
       "en": { "$type": "number", "$value": 1.45, "$description": "English UI line-height multiplier" },
       "te": { "$type": "number", "$value": 1.6, "$description": "Telugu line-height multiplier (prevents matra clipping)" },
-      "hi": { "$type": "number", "$value": 1.55, "$description": "Hindi/Devanagari line-height multiplier (prevents matra clipping)" }
+      "hi": { "$type": "number", "$value": 1.55, "$description": "Hindi/Devanagari line-height multiplier (prevents matra clipping)" },
+      "ta": { "$type": "number", "$value": 1.6, "$description": "Tamil line-height multiplier (prevents vowel-sign clipping)" },
+      "kn": { "$type": "number", "$value": 1.6, "$description": "Kannada line-height multiplier (prevents ottakshara clipping)" }
     },
```

2. **`ui-kit/scripts/generate-tokens.mjs:245-248,303-305`**:
```diff
--- a/ui-kit/scripts/generate-tokens.mjs
+++ b/ui-kit/scripts/generate-tokens.mjs
@@ -245,6 +245,8 @@ const css = `/* GENERATED FROM ui-kit/tokens/tokens.json (v${version}) — DO NO
   --ao-lh-en: ${val(ty.indicLineHeight.en)};
   --ao-lh-te: ${val(ty.indicLineHeight.te)};
   --ao-lh-hi: ${val(ty.indicLineHeight.hi)};
+  --ao-lh-ta: ${val(ty.indicLineHeight.ta)};
+  --ao-lh-kn: ${val(ty.indicLineHeight.kn)};
...
 :lang(en) { line-height: var(--ao-lh-en); }
 :lang(te) { line-height: var(--ao-lh-te); }
 :lang(hi) { line-height: var(--ao-lh-hi); }
+:lang(ta) { line-height: var(--ao-lh-ta); }
+:lang(kn) { line-height: var(--ao-lh-kn); }
```

3. **Resulting generated `ui-kit/tokens/web.css:47,49-51,142-144`**:
   - Run `node ui-kit/scripts/generate-tokens.mjs` (updates `web.css`, `ios.swift`, `android.kt`), compute the new SHA-256 of `ui-kit/tokens/web.css`, and register the new digest in the pre-push gate configuration (`PrePushGateOptions.expectedSha256ByPath`).

### Interim App-Level Fallback (If `ui-kit/` Stays Frozen During Feature PR)

Because `src/index.css` (`1..48`) is **not** inside `FROZEN_PATHS` (`scripts/check-ui-rollout-gates.mjs:360-369`) or `PROTECTED_FILES` (`server/v4PrePushGateCheck.ts:19-24`), an interim unblocked PR can override `:root` / `:lang(ta)` / `:lang(kn)` cleanly in `src/index.css:26-38` until the owner-gated `ui-kit/` token bump lands:

```css
/* Interim app-level ta/kn support in src/index.css while ui-kit/tokens/web.css is frozen */
:root {
  --ao-lh-ta: 1.6;
  --ao-lh-kn: 1.6;
}
:lang(ta) {
  line-height: var(--ao-lh-ta);
  font-family: Inter, "Noto Sans Tamil", system-ui, -apple-system, "Segoe UI", sans-serif;
}
:lang(kn) {
  line-height: var(--ao-lh-kn);
  font-family: Inter, "Noto Sans Kannada", system-ui, -apple-system, "Segoe UI", sans-serif;
}
```

---

## Verification Checklist (Post-Wiring)

1. `npx tsc --noEmit` — verifies `ta.ts`/`kn.ts` completeness against `I18nKey` and all 8+ `Record<SupportedLang, ...>` UI panels.
2. `npm run build` & `node scripts/check-ui-rollout-gates.mjs` — verifies zero `dark:*`, zero Google Fonts CDN refs, `src/ui/` token purity, and frozen-path integrity.
3. `node ui-kit/scripts/generate-tokens.mjs --check` *(after owner-approved `ui-kit/` update)* — verifies token generator parity & WCAG AA contrast matrix (`15/15`).
4. Locale + zero-wallet grep audit:
   - `grep -rnE "Top up wallet|వాలెట్ టాప్-అప్|वॉलेट रिचार्ज|Self-serve wallet|Sponsor wallet" src/` returns **0 matches**.
   - Switch to `ta` and `kn` across `/` (`LandingPage`), `/app` (`ProductShellView` `ADMIN`/`BUYER`/`AGENCY`/`WORKER`), and mobile drawer (`375x812`): zero horizontal overflow (`document.documentElement.scrollWidth <= 375`), `document.documentElement.lang` updates to `'ta'`/`'kn'`, no clipped Indic diacritics inside `min-h-11` buttons.
5. Verify Wave C route on target branch: checkout `audit/v4-isolated-slices` (`>= b4efe4c`) and confirm `WaveCDestinationRoute.tsx` wires `SupportedLang` + `v4LocaleDraftPreserver` without dropping edits when toggling `en/te/hi/ta/kn`.
