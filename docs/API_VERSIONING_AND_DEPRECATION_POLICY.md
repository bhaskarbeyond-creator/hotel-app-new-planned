# AtithiOps V4 — API Versioning & Deprecation Policy (docs/API_VERSIONING_AND_DEPRECATION_POLICY.md)

**Status:** DRAFT_POLICY (TBD_SIGN_OFF for formal effective & sunset dates)
**Verified Baseline:** Repository origin/main (5e29188)
**Ground-Truth Caveat:** In origin/main, the 9-slice Hub registry and dual-prefix router exist in server/v4HubMountHelper.ts, server/v4HubWaveXAlias.ts, and server/v4HubIndexWiring.ts, while server/index.ts still invokes handlers directly (9/9 MOUNTED_V1 live runtime enforcement and standalone slice handlers for financeControlsApi, v4ReportsExportsApi, and remainingOps038Api belong to the target release branch audit/v4-isolated-slices and are marked UNVERIFIED_IN_ORIGIN_MAIN where applicable).

---

## 1. Current API Surface Inventory

### 1.1 V4 Hub 9-Slice Registry (HUB_SLICE_KEYS in server/v4HubMountHelper.ts)

| # | Slice Key | Canonical /api/v1/* Prefix (v4HubMountHelper.ts) | Legacy / Alternate Prefix | origin/main Wiring Note |
| --- | --- | --- | --- | --- |
| 1 | financeControlsApi | /api/v1/finance-controls | — | Optional isolated slice (503 SLICE_NOT_MOUNTED when unmounted) |
| 2 | v4ReportsExportsApi | /api/v1/reports/exports | /api/v1/reports-exports (v4HubIndexWiring.ts) | Prefix variance must be reconciled before GA (UNVERIFIED_IN_ORIGIN_MAIN) |
| 3 | remainingOps038Api | /api/v1/ops/038, /api/v1/hub/038 | /api/v1/ext-038 (v4HubIndexWiring.ts) | Prefix variance must be reconciled before GA (UNVERIFIED_IN_ORIGIN_MAIN) |
| 4 | waveBApi | /api/v1/pilot-ops/ | — | Mounted in server/index.ts |
| 5 | waveXApi | /api/v1/wave-x/ (alias) | /api/wave-x/ (internal canonical) | Dual-prefix via rewriteWaveXAliasUrl |
| 6 | waveEApi | /api/v1/commercial/ | — | Mounted in server/index.ts |
| 7 | waveQApi | /api/v1/day-one/ | — | Mounted in server/index.ts |
| 8 | attendanceCoverageApi | /api/v1/venues/coverage, /api/v1/bookings/:id/attendance-summary | — | Mounted in server/index.ts |
| 9 | safetySosApi | /api/v1/safety/ | — | Mounted in server/index.ts |

### 1.2 Other Active Route Families (server/index.ts)

- **Core & Auth (/api/v1/*):** /api/v1/auth/*, /api/v1/admin/*, /api/v1/bookings/*, /api/v1/assignments/*, /api/v1/reports/*, /api/v1/disputes/*, /api/v1/marketplace/*, /api/v1/trust/*, /api/v1/governance/*, /api/v1/ops-engine/*, /api/v1/finance-reports/*, /api/v1/portals/*, /api/v1/ops-views/*, /api/v1/readiness-views/*, /api/v1/final-views/*, /api/v1/onboarding/*, /api/v1/core-ops/*, /api/v1/approvals/*.
- **Legacy Non-v1 Prefixes:** /api/wave-r/*, /api/wave-s/* (server/waveSApi.ts), /api/wave-x/* (server/waveXApi.ts).
- **Infra, Integration & Engine Endpoints:** /api/health, /livez, /readyz, /startupz, /api/webhooks/razorpay, /api/integrations/razorpay/*, /api/integrations/whatsapp/*, /api/qr/*, /api/payouts/*, /api/settlements/*, /api/invoices/draft-pdf.

---

## 2. Versioning Rules

1. **Major Version in URI Path Only:** All new product and hub APIs MUST be mounted under /api/v1/<domain>/*. Query-string or custom-header versioning (?v=2, Accept-Version) is prohibited.
2. **Coarse-Grained Major Versions:** Minor and patch releases occur inside /api/v1/* strictly via backward-compatible additive changes. Bump to /api/v2/* **only** when breaking changes cannot be avoided.
3. **Allowed Additive Changes within /api/v1/* (Non-Breaking):**
   
   - Adding new endpoints or optional query parameters.
   - Adding new **optional** request fields (z.optional(...)) or relaxing validation bounds (except security/PII/financial guards).
   - Adding new JSON response properties (clients MUST ignore unknown response fields).
   - Adding new enum values only on documented extensible status/reason fields where clients handle unknown strings safely.
4. **Prohibited In-Place Breaking Changes on /api/v1/*:**
   
   - Removing, renaming, or changing the JSON type of an existing response field (e.g., amountPaise MUST stay safe integer / stringified BigInt paise — never convert paise to INR float).
   - Adding new **required** request fields on existing endpoints (z.strictObject rejects unexpected client keys with 400).
   - Tightening auth, CSRF, Origin, or MFA requirements without prior client migration and deprecation notice (except emergency P0 security fixes).
   - Changing HTTP status code contracts for known invariants (e.g., 409 VERSION_CONFLICT, 403 SELF_APPROVAL_FORBIDDEN, 503 SLICE_NOT_MOUNTED, 503 DB_ROLE_UNSAFE).
5. **Fail-Closed Routing Contract:** Unmounted optional slices (createV4HubMountDispatcher, createUnifiedHubDispatcher) MUST return HTTP 503 { ok: false, error: 'SLICE_NOT_MOUNTED', code: 'SLICE_NOT_MOUNTED', slice }. Synthetic 200 fallbacks are forbidden.
6. **Prefix Consistency Rule:** Every Hub descriptor route prefix in V4_HUB_SLICE_DESCRIPTORS (v4HubMountHelper.ts) and UNIFIED_HUB_SLICE_PREFIXES (v4HubIndexWiring.ts) MUST resolve to a single canonical path before GA (/api/v1/reports/exports vs /api/v1/reports-exports, /api/v1/ops/038 vs /api/v1/ext-038).

---

## 3. Legacy Prefix Compatibility (waveXApi & Wave Prefixes)

### 3.1 waveXApi Dual-Prefix Compatibility (server/v4HubWaveXAlias.ts)

- **Behavior:** rewriteWaveXAliasUrl() maps incoming /api/v1/wave-x/<subpath>?<query> requests cleanly to /api/wave-x/<subpath>?<query> before invoking waveXApi (req.url is restored in finally), while continuing to accept direct /api/wave-x/* calls identically.
- **Consumer Rule:** All new frontend/API callers MUST target **/api/v1/wave-x/***. Direct calls to /api/wave-x/* are legacy-compatibility only and frozen for new feature additions.
- **Other Unversioned Wave Prefixes (/api/wave-r/*, /api/wave-s/*):** Remain supported for existing UI/integrations on v1; any future /api/v1/* aliases MUST reuse the same alias-rewrite pattern (rewrite...AliasUrl) with zero response-shape drift.

---

## 4. Backward-Compatibility Window & Deprecation Headers

### 4.1 Support & Compatibility Windows (TBD_SIGN_OFF)

| Change Category | Minimum Overlap / Notice Window | Removal Precondition |
| --- | --- | --- |
| **Legacy Prefix Alias** (e.g., /api/wave-x/* -> /api/v1/wave-x/*, /api/wave-s/*) | >= 90 days post-GA (TBD_SIGN_OFF) | 0 non-health production requests on legacy prefix for 14 consecutive days |
| **Major Version Coexistence** (/api/v1/* alongside future /api/v2/*) | >= 180 days (TBD_SIGN_OFF) | Explicit client migration confirmed across Web PWA + scheduled jobs |
| **Single Endpoint / Field Deprecation** | >= 60 days (TBD_SIGN_OFF) | Replaced by documented additive field/endpoint; telemetry shows 0 active callers |
| **Emergency Security / DPDP / Zero-Fee Fix** | **Immediate (0 days)** | Required to block PII leak, RLS bypass, CSRF/auth bypass, or workerFeePaise != 0 violation |

### 4.2 Standard Deprecation Response Headers

> **Implementation Gap (origin/main):** As of 5e29188, neither server/v4HubWaveXAlias.ts nor server/index.ts emits HTTP deprecation headers on /api/wave-x/*, /api/wave-r/*, or /api/wave-s/*. Adding these headers is required before starting any official deprecation countdown.

When an endpoint or legacy prefix enters DEPRECATED state, every HTTP response on the deprecated path MUST emit:

 code Http
```
Deprecation: @1767225600
Sunset: Wed, 01 Apr 2027 00:00:00 GMT
Link: <https://api.atithiops.example/api/v1/wave-x/>; rel="successor-version"
Cache-Control: no-store
```

- Deprecation: RFC 9745 Unix-epoch @<timestamp> (or true only if legacy proxy requires) marking deprecation start.
- Sunset: RFC 8594 HTTP-date marking the earliest non-emergency removal date (TBD_SIGN_OFF).
- Link: rel="successor-version" (or rel="deprecation" docs URI) pointing to the canonical /api/v1/* route (never expose internal hostnames or secrets).
- Deprecated routes MUST log route-level usage counts (via normalizeRouteLabel — zero raw IDs, tokens, or PII) for sunset gating.

---

## 5. Breaking-Change Governance & Sign-Off Gate

No PR introducing a breaking API change, removing a legacy prefix (/api/wave-x/*, /api/wave-r/*, /api/wave-s/*), or bumping to /api/v2/* may merge or deploy without completing all gates below:

1. **Contract & Invariant Check:**
   
   - Confirms workerFeePaise === 0, direct-bank DBT only (no worker wallet), BigInt/safe-integer paise precision, and zero raw PII/GPS in responses or logs.
   - Confirms 4-role RBAC (ADMIN, BUYER, AGENCY, WORKER), app_runtime restricted role (!rolsuper && !rolbypassrls), FORCE RLS, and cookie + CSRF + Origin checks remain intact.
   - Confirms unmounted slices fail closed with 503 SLICE_NOT_MOUNTED.
2. **Schema & Zero-Downtime Alignment:** Coupled DB schema changes follow expand-and-contract (0 ON DELETE CASCADE, no destructive column drop while v1 code still reads the column).
3. **Telemetry & Dual-Read Proof:** Legacy route hit counter verified at 0 for the grace window (14d minimum) or all Pilot buyers/agencies/admin portals confirmed migrated.
4. **Tests Green:** Server contract tests, v4HubMountHelper.test.ts, v4HubWaveXAlias.test.ts, and Chromium E2E suite pass against the final routes.

### 5.1 Required Sign-Off Matrix

| Gate | Owner | Criteria | Status |
| --- | --- | --- | --- |
| **API / Platform Engineering Lead** | TBD_FROM_PROD_ENV | Prefix reconciliation (reports/exports, ops/038), Deprecation/Sunset headers wired, contract tests pass | PENDING_SIGN_OFF |
| **Security & DPDP Lead** | TBD_FROM_PROD_ENV | Auth/CSRF/MFA step-up, fail-closed 503, and zero-PII guarantees unchanged | PENDING_SIGN_OFF |
| **Frontend / Client Lead** | TBD_FROM_PROD_ENV | Zero frontend references to deprecated prefixes; en/te/hi (+ ta/kn when landed) unaffected | PENDING_SIGN_OFF |
| **Product / Pilot Ops Lead** | TBD_PILOT_OPS | Overlap window (TBD_SIGN_OFF) communicated; zero hotel/agency disruption | PENDING_SIGN_OFF |
