# AtithiOps V4 — Multi-City Expansion Readiness Spec

> **Scope:** Engineering & compliance readiness specification for expanding AtithiOps V4 beyond the Vizag (`VIZ`) pilot into **Hyderabad (`HYD`)**, **Vijayawada (`VGA`)**, **Chennai (`MAA`)**, and **Bengaluru (`BLR`)** across **`en / te / hi / ta / kn`**.  
> **Non-Negotiable Invariants:** `workerFeePaise === 0n` (`₹0` worker fee forever), Direct DBT bank payout (zero wallet UI), exact `BigInt` paise arithmetic, `ENABLE + FORCE ROW LEVEL SECURITY` under PostgreSQL 16 `app_runtime`, and fail-closed policy packs (`TBD_LEGAL_SIGN_OFF` until dual `LEGAL_COUNSEL` + `CFO` approvals exist).  
> **Workspace Note (`5e29188`):** In the current workspace snapshot, `PAN_INDIA_REBOOK_CITIES` includes `VIZ`, `HYD`, `MAA`, and `BLR` (Vijayawada `VGA` must be registered explicitly), `src/i18n` bundles `en / te / hi` (`ta / kn` require `PENDING_NATIVE_QA`), and `VERIFIED = 0/288`.

---

## 1. Per-City Config & Tax-Zone Parameters

Every city launch requires an immutable city record + `asOfDate`-scoped `PolicyPack` (enforced by `src/domain/policyPack.ts` and `src/domain/v4BuyerRebookContract.ts`). Numeric minimum wages, overtime multipliers, and confirmed 6-digit SAC codes are **blocked by schema** unless independently signed by both `LEGAL_COUNSEL` and `CFO` with `https://` evidence URLs.

| City | Canonical Code | State ISO | GST State Code | Place-of-Supply / Tax Regime | Required City & Tax-Zone Parameters | Wage / Shift / SAC Compliance |
| --- | --- | --- | --- | --- | --- | --- |
| **Visakhapatnam (Pilot Baseline)** | `VIZ` *(in registry)* | `IN-AP` | `37` | Intra-state AP (`CGST 9% + SGST 9%`) vs Inter-state (`IGST 18%`) | Coarse venue geofence zones, `Asia/Kolkata` (`IST`), `en-IN` BigInt INR formatting | `TBD_LEGAL_SIGN_OFF` |
| **Vijayawada** | `VGA` *(register in `PAN_INDIA_REBOOK_CITIES`)* | `IN-AP` | `37` | Same state as Vizag (`IN-AP`, code `37` -> intra-AP `CGST + SGST` even for AP-registered agencies) | City entry in `PAN_INDIA_REBOOK_CITIES`, coarse Vijayawada/Guntur hall zone codes, agency AP-PSARA/shop-act expiry rules | `TBD_LEGAL_SIGN_OFF` |
| **Hyderabad** | `HYD` *(in registry)* | `IN-TS` | `36` | Telangana intra-state (`36`: `CGST + SGST`) vs AP/out-of-state supplier (`IGST` based on supplier GSTIN state vs venue state `36`) | Telangana GSTIN validation, coarse Hyderabad zone polygons, AP-to-TS cross-state agency TDS/IGST ledger split | `TBD_LEGAL_SIGN_OFF` |
| **Chennai** | `MAA` *(in registry)* | `IN-TN` | `33` | Tamil Nadu intra-state (`33`: `CGST + SGST`) vs inter-state (`IGST`) | TN GSTIN place-of-supply rules, coarse Chennai zone registry, state-specific holiday/shift-hour rules | `TBD_LEGAL_SIGN_OFF` |
| **Bengaluru** | `BLR` *(in registry)* | `IN-KA` | `29` | Karnataka intra-state (`29`: `CGST + SGST`) vs inter-state (`IGST`) | KA GSTIN place-of-supply rules, coarse Bengaluru zone registry, Karnataka S&E shift/overtime policy | `TBD_LEGAL_SIGN_OFF` |

### Mandatory Per-City Technical Parameters
1. **City Registry (`cityCode`, `stateIso`, `gstStateCode`, `region`):** Exact 3-letter IATA-style canonical code (`VGA` added alongside `VIZ`, `HYD`, `MAA`, `BLR`), zero single-city default assumptions.
2. **GST Place-of-Supply & SAC (`^\d{6}$`):** Compute `CGST + SGST` iff supplier GSTIN state prefix equals property `gstStateCode`, else `IGST` — all in `BigInt` paise; keep candidate SAC codes (`998513`/`998514`/`998519`/`998596`/`998315`) locked behind `CA_SAC_TDS_SIGN_OFF`.
3. **Shift, Minimum Wage & Overtime Limits (`PolicyPack`):** Effective `[effectiveFrom, effectiveTo]` window, state-specific daily/weekly shift caps, holiday rules, and minimum-wage floor per role — all marked **`TBD_LEGAL_SIGN_OFF`** until dual `LEGAL_COUNSEL` + `CFO` signatures exist.
4. **Coarse Zone Supply Privacy (`M3 k >= 5`):** Zone IDs per city must enforce `k >= 5` supply banding (`<5`, `5-9`, `10-14`, `15+`, `UNKNOWN`) with zero exact worker GPS or raw PII exposed.

---

## 2. Native Locale Gate (`en / te / hi / ta / kn`)

No city may accept live customers until every language required for its workforce passes native-speaker QA on a **`375px` mobile Android viewport** (zero raw i18n keys, zero clipped Indic ascenders/descenders/matras, accurate labour/GST/DPDP phrasing, and `>=44px` tap targets).

| State / City | Primary Locales | Fallback / Coordinator Locales | Gate Rule Before City Launch | Current Status |
| --- | --- | --- | --- | --- |
| **AP (`VIZ`, `VGA`)** | `te` (Telugu), `en` | `hi` | `te` + `hi` + `en` zero raw keys & `375px` pass on all `WORKER` (`32/32` wired) & `BUYER`/`AGENCY` flows | `PENDING_HUMAN_QA` |
| **Telangana (`HYD`)** | `te` (Telugu), `hi` (Hindi), `en` | — | Native Telangana `te` + `hi` terminology check (`shift`, `OT`, `DBT`, `POSH`, `112 SOS`, `DPDP`) | `PENDING_HUMAN_QA` |
| **Tamil Nadu (`MAA`)** | `ta` (Tamil), `en` | `hi`, `te` | **Hard Gate:** `ta` bundle wired + full `ta` native QA sign-off (`PENDING_NATIVE_QA` -> `PASSED`) | `PENDING_NATIVE_QA` |
| **Karnataka (`BLR`)** | `kn` (Kannada), `en` | `hi`, `te`, `ta` | **Hard Gate:** `kn` bundle wired + full `kn` native QA sign-off (`PENDING_NATIVE_QA` -> `PASSED`) | `PENDING_NATIVE_QA` |

### Locale Verification Invariants
- **Zero Static Leakage:** Every lazy feature chunk (`WORKER`, `BUYER`, `AGENCY`, `ADMIN`) resolves all keys for the city's primary locales without falling back to raw key strings (`dest.*`, `ui.*`).
- **Indic Typography at `375px`:** Verify multi-line Tamil (`ta`) and Kannada (`kn`) buttons/headers keep `>=44px` touch targets, `0px` horizontal overflow, and readable line-height (`Light Mode` only).
- **Mandatory Financial Wording Check:** In all 5 languages, worker earnings & offer screens must clearly express **`₹0` worker fee** and **Direct Bank Transfer (DBT)** — never "wallet", "commission", or "deduction".

---

## 3. Tenant / Property Isolation & RBAC Checks (`FORCE RLS`, `app_runtime`)

Expanding across cities introduces multi-property hotel buyers (e.g., same hospitality chain operating properties in `HYD`, `MAA`, and `BLR`) and cross-border staffing agencies. Isolation must hold at both PostgreSQL 16 and Express middleware layers:

1. **PostgreSQL 16 `ENABLE + FORCE ROW LEVEL SECURITY`:**
   - Every table containing `tenant_id` enforces `ENABLE ROW LEVEL SECURITY` **and** `FORCE ROW LEVEL SECURITY` with `tenant_isolation` policies bound to `NULLIF(btrim(current_setting('app.tenant_id', true)), '')::uuid` (verified by `server/v4RlsPolicyVerifier.ts`).
   - All runtime API queries execute strictly under least-privilege role **`app_runtime`** (`search_path = atithi_v14, pg_temp`; `SELECT, INSERT, UPDATE` only — zero `SUPERUSER`, `BYPASSRLS`, `DELETE`, or `TRUNCATE`) inside `withTenantTx` (`SELECT set_config('app.tenant_id', $1, true)`).
2. **Multi-Property Buyer Delegation Scope:**
   - A `BUYER` / `HOTEL_MANAGER` assigned to Property A (`VIZ`) must receive `403 PROPERTY_NOT_DELEGATED` / zero rows when attempting to read, post, rebook (`src/domain/v4BuyerRebookContract.ts`), or export GST data for Property B (`HYD` or `BLR`) even inside the same parent brand, unless explicitly delegated.
   - `CITY_MISMATCH` and `CROSS_TENANT_FORBIDDEN` checks must fail closed on quote/rebook/gate endpoints (`no admin bypass` on property mismatch).
3. **Cross-Org `Maker != Checker` & Step-Up Controls:**
   - Terminal financial/compliance/safety actions (OT corrections, muster approvals, appeals, DPDP erasure/export completions, city `PolicyPack` activation) enforce `Maker != Checker` + intent-bound `X-MFA-Step-Up` (`403` when missing/stale or self-approved).
   - `app_runtime` negative probe: `v3` gate QR tokens minted for `venueId` in `HYD` (`36`) must fail redemption at a `VGA` (`37`) gate (`403`/`409`).
   - Zero-PII session projection (`display_name` stripped) and `WORKER_FEE_FORBIDDEN` (`workerFeePaise === 0n`) hold identically in every city.

---

## 4. Go / No-Go City Launch Gate Table

A city moves from **`NO-GO`** to **`PILOT_GO`** only when **every** gate below holds a non-expired, evidence-backed pass. No manual overrides.

| Gate ID | Launch Criterion | Automated / Human Proof Required | Current Baseline Status |
| --- | --- | --- | --- |
| **MC-01** | **City & GST State Config Active** | Canonical code (`VIZ`/`VGA`/`HYD`/`MAA`/`BLR`), `gstStateCode`, CGST/SGST vs IGST BigInt tests pass (`0` float drift) | `OPEN` (`VGA` pending registry add) |
| **MC-02** | **State Labour & Tax `PolicyPack` Signed** | Valid `LEGAL_COUNSEL` + `CFO` + `CA_SAC_TDS_SIGN_OFF` receipts (`https://` evidence) replacing all `TBD_LEGAL_SIGN_OFF` placeholders | `TBD_LEGAL_SIGN_OFF` (**NO-GO**) |
| **MC-03** | **PG16 `app_runtime` & `FORCE RLS` Clean** | Live PG16 Gate-A suite passes (`0` failures as `app_runtime`), cross-tenant & cross-property (`PROPERTY_NOT_DELEGATED`) probes leak `0` rows | `OPEN_PENDING_PG16_FIX` |
| **MC-04** | **Native Locale & `375px` Mobile QA** | City primary locales (`te`/`hi`/`ta`/`kn`) + `en` pass native speaker review, `>=44px` tap targets, zero clipped Indic glyphs, offline QR sync | `PENDING_HUMAN_QA` (`ta`/`kn` `PENDING_NATIVE_QA`) |
| **MC-05** | **RBAC, CSRF, MFA & `Maker != Checker`** | Staging smoke tests pass: `401` unauth, `403` missing CSRF / missing `X-MFA-Step-Up` / self-approval, zero PII (`display_name` absent) | `NOT_RUN_ON_STAGING` |
| **MC-06** | **DPDP Privacy & External VAPT** | `DPDP_LEGAL_SIGN_OFF` + `EXTERNAL_PEN_TEST_SIGN_OFF` closed (`P0 = 0`, `P1 = 0`) & `112` SOS + coarse-zone (`k >= 5`) drill passed | `PENDING_EXTERNAL_SIGN_OFF` |
| **MC-07** | **`₹0` Worker Fee & Direct DBT E2E** | `workerFeePaise === 0n` asserted across quotes, muster, payroll export, and worker UI across all target locales; zero wallet UI | `OPEN` (`VERIFIED = 0/288`) |

**Current Expansion Decision:** **`NO-GO`** for `VIZ`, `VGA`, `HYD`, `MAA`, and `BLR` until Gates **MC-01 through MC-07** are closed with verified PG16 CI (`fail = 0`), native QA receipts, and legal/CA/VAPT sign-offs.
