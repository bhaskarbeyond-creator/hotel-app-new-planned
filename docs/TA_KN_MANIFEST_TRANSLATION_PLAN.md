# `ta` (Tamil) & `kn` (Kannada) Parity + 288-Destination Manifest Translation Gap Plan

> **Branch Caveat (`audit/v4-isolated-slices` vs `main`):** AI Studio 2 (/u/0) inspected `origin/main` (pre-Wave-C). Cross-check every citation against `audit/v4-isolated-slices` before editing.

- **Inspected Branch / Snapshot:** `main` workspace snapshot (`V14.78` in `index.html:6-8`, `V4-08E.4b` UI baseline in `scripts/ui-rollout-baseline.json:2`, `V4-08NAV.1` public pending copy in `src/navigation/pendingPublicCopy.ts:2`). *(`.git/` metadata is absent in this container workspace, so no synthetic commit SHA is cited; all counts and line numbers are verified directly on workspace files.)*
- **Files Audited in THIS Workspace:**
  - `src/navigation/manifest.ts` (`862` lines) & `src/navigation/types.ts` (`67` lines) & `src/navigation/selectors.ts` (`206` lines)
  - `src/navigation/pendingPublicCopy.ts` (`771` lines)
  - `src/i18n/index.tsx` (`99` lines), `src/i18n/en.ts` (`376` lines), `src/i18n/te.ts` (`374` lines), `src/i18n/hi.ts` (`374` lines)
  - `src/ui/LanguageSelectorPill.tsx` (`62` lines)
- **Constraint Check:** Audit & planning artifact only (`0` runtime code edits; `0` invented file paths).

---

## 1. Exact Translation Gap Inventory (Measured on Disk)

| Area / Source File | Current Coverage | Missing Gap for Full `en / te / hi / ta / kn` + 288 Manifest Parity |
| --- | --- | --- |
| **Core i18n Dictionaries** (`src/i18n/en.ts`, `te.ts`, `hi.ts`) | `333` keys across `18` namespaces (`en`, `te`, `hi` at `100%` parity; `0` drift; `1` ICU token `{ref}` in `myShift.savedToPostgresRef` at `en.ts:370`) | **`src/i18n/ta.ts` & `src/i18n/kn.ts` do not exist** (`333 × 2 = 666` strings missing). `SupportedLang` at `src/i18n/index.tsx:9` is `'en' | 'te' | 'hi'` only; `readStoredLang()` (`L29`) rejects `'ta'` / `'kn'`. |
| **Language Selector Pill** (`src/ui/LanguageSelectorPill.tsx`) | `3` options in `DEFAULT_LANGUAGE_OPTIONS` (`L9-13`): `EN`, `తె`, `हि` (`min-h-11 min-w-11` at `L49`) | `SupportedLocaleCode` (`L1`) excludes `'ta'` and `'kn'`. Missing `{ code: 'ta', shortLabel: 'த', ariaLabel: 'Switch language to Tamil' }` and `{ code: 'kn', shortLabel: 'ಕ', ariaLabel: 'Switch language to Kannada' }`. |
| **Navigation Manifest — 288 Destinations** (`src/navigation/manifest.ts`) | `51` modules / `288` destinations (`48` `wired` + `240` `planned`): `ADMIN` (`12`/`70`), `BUYER` (`12`/`68`), `AGENCY` (`12`/`69`), `WORKER` (`8`/`48`), `PUBLIC` (`7`/`33`) — **English only** | Missing localization for all **`51` module `label`s**, **`16` unique `group` labels**, **`288` destination `label`s**, **`288` destination `description`s**, and **`48` wired `shortLabel`s** across `te`, `hi`, `ta`, `kn` (`~2,540` missing destination/module strings across 4 non-EN locales; plus `15` unique mobile dock labels in `src/navigation/selectors.ts:45-74`). |
| **Pending Public Copy** (`src/navigation/pendingPublicCopy.ts`) | `119` category/UI keys in `en`, `te`, `hi` (`L24-467`) mapped across all `240` planned IDs via `PENDING_PUBLIC_BY_ID` (`L480-730`) | 1) `SupportedPublicLang` (`L11`) omits `ta` & `kn` (`119 × 2 = 238` missing keys).<br>2) `resolvePendingPublicCopy()` (`L758`) still returns untranslated `title: dest.label`, exposing English destination titles in `te`/`hi`/`ta`/`kn`. |
| **Component `Record<SupportedLang, ...>` Maps** (`src/components/*`, `src/views/*`) | Compile-time `Record<SupportedLang, ...>` inline dictionaries in `en`, `te`, `hi` only | Expanding `SupportedLang` will break `tsc` at `src/components/StandbyReplacementsPanel.tsx:607,703`, `src/components/BuyerMusterPanel.tsx:132,138,260`, `src/components/SupervisorSignOffPad.tsx:56`, and `src/views/EnterpriseHubView.tsx:295`. |

### Verified `src/i18n/en.ts` Key Breakdown (`333` Keys)

- `app` (`4`), `nav` (`12`), `header` (`7`), `footer` (`2`), `auth` (`16`), `action` (`18`), `state` (`34`), `wave` (`7`), `archetype` (`13`), `csv` (`38`), `city` (`22`), `qrCard` (`16`), `qrScan` (`16`), `geofence` (`11`), `dpdp` (`27`), `kyc` (`31`), `muster` (`20`), `myShift` (`39`).
- **Placeholder Invariant:** `{ref}` (`myShift.savedToPostgresRef` at `en.ts:370`, `te.ts:368`, `hi.ts:368`) MUST remain untouched in `ta.ts` and `kn.ts`.
- **Policy Guard Note:** `state.prepaid-exhausted-mid-flow.cta` (`en.ts:101`: `'Top up wallet'`, `te.ts:102`, `hi.ts:102`) should be normalized to `'Top up prepaid balance'` / B2B-float wording when authoring `ta` and `kn` so `"No worker wallet"` policy terminology stays conflict-free.

---

## 2. Canonical Translation Pack JSON Schema (Draft 2020-12)

Use one validated JSON schema for per-locale translation packs (`src/i18n/packs/{en,te,hi,ta,kn}.manifest.json` or generated typed TS modules) so CI can validate **100% key parity**, **zero empty strings**, **ICU placeholder preservation**, and **288-destination ID lock** against `NAVIGATION_MANIFEST`:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://atithiops.internal/schemas/v4-locale-manifest-pack.schema.json",
  "title": "AtithiOpsLocaleManifestPack",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "schemaVersion",
    "locale",
    "bcp47",
    "nativeShortLabel",
    "nativeName",
    "navigationGroups",
    "navigationModules",
    "mobileDockLabels",
    "destinations"
  ],
  "properties": {
    "schemaVersion": {
      "type": "string",
      "const": "v4.locale-manifest.1"
    },
    "locale": {
      "type": "string",
      "enum": ["en", "te", "hi", "ta", "kn"]
    },
    "bcp47": {
      "type": "string",
      "enum": ["en-IN", "te-IN", "hi-IN", "ta-IN", "kn-IN"]
    },
    "nativeShortLabel": {
      "type": "string",
      "enum": ["EN", "తె", "हि", "த", "ಕ"]
    },
    "nativeName": {
      "type": "string",
      "minLength": 2,
      "maxLength": 40
    },
    "navigationGroups": {
      "type": "object",
      "description": "Exact map of the 16 NavModule.group values in src/navigation/manifest.ts",
      "required": [
        "Command",
        "Operations & Finance",
        "Trust & Compliance",
        "Platform & Access",
        "Operations",
        "Venues & Partners",
        "Finance & Issues",
        "Dispatch",
        "Crew & Supply",
        "Compliance & Payouts",
        "Work",
        "Pay",
        "Trust",
        "Platform",
        "Solutions",
        "Access"
      ],
      "additionalProperties": false,
      "patternProperties": {
        "^.+$": { "type": "string", "minLength": 1, "maxLength": 48 }
      }
    },
    "navigationModules": {
      "type": "object",
      "description": "Exact map of all 51 NavModule.id keys in src/navigation/manifest.ts",
      "minProperties": 51,
      "maxProperties": 51,
      "additionalProperties": false,
      "patternProperties": {
        "^(admin|buyer|agency|worker|public)-[a-z0-9-]+$": {
          "type": "string",
          "minLength": 1,
          "maxLength": 48
        }
      }
    },
    "mobileDockLabels": {
      "type": "object",
      "description": "Exact map of the 19 EXPLICIT_MOBILE_DOCKS slot IDs in src/navigation/selectors.ts:45-74",
      "minProperties": 19,
      "maxProperties": 19,
      "additionalProperties": false,
      "patternProperties": {
        "^(admin|buyer|agency|worker)-dock-[a-z0-9-]+$": {
          "type": "string",
          "minLength": 1,
          "maxLength": 18
        }
      }
    },
    "destinations": {
      "type": "object",
      "description": "Exact map of all 288 NavDestination.id keys in src/navigation/manifest.ts (48 wired + 240 planned)",
      "minProperties": 288,
      "maxProperties": 288,
      "additionalProperties": false,
      "patternProperties": {
        "^(admin|buyer|agency|worker|public)\\.[a-z0-9-]+\\.[a-z0-9-]+$": {
          "type": "object",
          "additionalProperties": false,
          "required": ["label", "description"],
          "properties": {
            "label": {
              "type": "string",
              "minLength": 1,
              "maxLength": 64
            },
            "shortLabel": {
              "type": "string",
              "minLength": 1,
              "maxLength": 24,
              "description": "Required when manifest destination defines shortLabel (48 wired destinations)."
            },
            "description": {
              "type": "string",
              "minLength": 4,
              "maxLength": 200
            }
          }
        }
      }
    }
  }
}
```

### Sample Payload Excerpt (`ta` — Non-Breaking Overlay on `manifest.ts`)

```json
{
  "schemaVersion": "v4.locale-manifest.1",
  "locale": "ta",
  "bcp47": "ta-IN",
  "nativeShortLabel": "த",
  "nativeName": "தமிழ்",
  "navigationModules": {
    "admin-command": "கட்டளை மையம்",
    "worker-earnings": "வருமானம்",
    "public-security": "நம்பிக்கை & பாதுகாப்பு"
  },
  "mobileDockLabels": {
    "worker-dock-shift": "என் ஷிப்ட்",
    "worker-dock-scan": "QR ஸ்கேன்",
    "worker-dock-earnings": "வருமானம்",
    "worker-dock-trust": "நம்பிக்கை & KYC"
  },
  "destinations": {
    "admin.command.overview": {
      "label": "கட்டளை மையம்",
      "shortLabel": "கட்டளை",
      "description": "நேரடி செயல்பாட்டு மேலோட்டம், ஷிப்ட் நிலை மற்றும் விதிவிலக்கு பதிவு இணைப்புகள்."
    },
    "worker.earnings.overview": {
      "label": "வருமானம்",
      "shortLabel": "வருமானம்",
      "description": "படிக்க மட்டும் ஷிப்ட் ஊதிய விவரம் — தொழிலாளர் கட்டணம் ₹0 · தொழிலாளர் வாலட் இல்லை · நேரடி வங்கி DBT."
    }
  }
}
```

---

## 3. Concrete Rollout Plan (Zero-Drift, Non-Breaking Order)

### Phase 1 — Core 5-Locale Type Expansion & Inline Component Parity
1. Create `src/i18n/ta.ts` and `src/i18n/kn.ts` implementing all `333` `I18nKey` entries from `src/i18n/en.ts`, keeping `{ref}` intact in `myShift.savedToPostgresRef` and avoiding `"wallet"` wording in `state.prepaid-exhausted-mid-flow.cta`.
2. Add `ta` and `kn` entries to the compile-checked `Record<SupportedLang, ...>` maps in:
   - `src/components/StandbyReplacementsPanel.tsx:607,703` (`'ta-IN'`, `'kn-IN'`)
   - `src/components/BuyerMusterPanel.tsx:132,138,260` (`'ta-IN'`, `'kn-IN'`)
   - `src/components/SupervisorSignOffPad.tsx:56`
   - `src/views/EnterpriseHubView.tsx:295+` (localized enterprise/DPDP tab labels)
3. Expand `src/i18n/index.tsx:9-29`:
   - `export type SupportedLang = 'en' | 'te' | 'hi' | 'ta' | 'kn';`
   - Update `SUPPORTED_LANGUAGES`, `I18N_DICTIONARIES`, `readStoredLang()`, and `src/i18n/index.tsx` exports (`ta`, `kn`).

### Phase 2 — 5-Locale Selector Pill & `375px` Mobile Layout Check
1. Update `src/ui/LanguageSelectorPill.tsx:1,9-13`:
   - Expand `SupportedLocaleCode = 'en' | 'te' | 'hi' | 'ta' | 'kn'`.
   - Append `'ta'` (`த`, `Switch language to Tamil`) and `'kn'` (`ಕ`, `Switch language to Kannada`) to `DEFAULT_LANGUAGE_OPTIONS`.
   - Preserve `min-h-11 min-w-11` (`44×44px` tap targets at `L49`) and add responsive wrapping (`flex-wrap`) if needed so 5 pills never cause horizontal overflow at `375px`.

### Phase 3 — 288-Destination Manifest Localization Overlay (Pure TS, Preserving `manifest.ts` Invariants)
1. Keep `src/navigation/manifest.ts` canonical IDs, status flags (`API_READY` / `PLANNED_BACKEND`, `WIRED` / `NOT_AVAILABLE`), and structural tests unchanged.
2. Add pure locale overlay lookup in `src/navigation/selectors.ts` (e.g., `resolveLocalizedModule(mod, lang)` and `resolveLocalizedDestination(dest, lang)`) backed by the schema-validated `288`-destination locale packs (`en` baseline derived cleanly; `te`, `hi`, `ta`, `kn` translated and lazy-chunked where appropriate to protect `scripts/ui-rollout-baseline.json` entry JS budget of `28 KB gz`).
3. Localize the `19` mobile dock labels from `EXPLICIT_MOBILE_DOCKS` (`src/navigation/selectors.ts:45-74`) using `mobileDockLabels` (respecting `<= 18` chars so 4-item `WORKER` and 5-item `ADMIN`/`BUYER`/`AGENCY` mobile bottom bars never wrap or truncate on `375px`).

### Phase 4 — Eliminate Untranslated Fallback in `src/navigation/pendingPublicCopy.ts`
1. Align `SupportedPublicLang` (`src/navigation/pendingPublicCopy.ts:11`) to `'en' | 'te' | 'hi' | 'ta' | 'kn'` and populate `ta` & `kn` blocks in `PENDING_PUBLIC_DICTIONARY` (`238` new entries + updated category copy).
2. Update `resolvePendingPublicCopy(dest, lang)` at `src/navigation/pendingPublicCopy.ts:758` so `title` reads `manifestPack[lang].destinations[dest.id]?.label ?? dest.label` instead of raw `dest.label`, guaranteeing zero English leakage on any of the `240` planned destinations.

### Phase 5 — Automated Verification Gates (CI Tests)
Extend `src/navigation/manifest.test.ts` and `src/domain/domain.test.ts` with deterministic `node:test` assertions checking:
1. Exact `333`-key set equality across `en`, `te`, `hi`, `ta`, `kn`, zero blank strings, and exact `{ref}` placeholder parity.
2. Exact schema compliance for all `5` locale manifest packs: `51` module IDs, `16` group labels, `19` mobile dock labels (`<= 18` chars), and all `288` destination IDs (`shortLabel` present on all `48` `WIRED` destinations).
3. Pan-India & policy hygiene: zero raw `i18n` key leakage, zero `$` / USD literals, and zero contradictory `"wallet"` terminology on worker/shared CTAs.
4. `tsc --noEmit`, Vite bundle budget (`scripts/ui-rollout-baseline.json`), and Playwright `375px` mobile selector pill + 5-locale UI parity check.
