# AtithiOps V4 — Field QA & Native Locale Sign-Off Pack

> **IMPORTANT BRANCH CAVEAT:** This document was authored by inspecting stale **`origin/main` (`5e29188`)**, **NOT** **`audit/v4-isolated-slices`** (`1f3e5a9` / current audit slice head).  
> Every slice-only baseline figure or rule identifier referenced in the V4 audit brief that is **absent** from `origin/main` (`5e29188`) is explicitly stamped **`UNVERIFIED`** below. Do **not** cite stale `origin/main` file counts as `audit/v4-isolated-slices` ground truth without re-running on the slice branch!

---

## 0. Honest Baseline Comparison & Zero-Fabrication Policy

### 0.1 Branch State Reconciliation (`origin/main` `5e29188` vs `audit/v4-isolated-slices`)

| Audit Dimension | `audit/v4-isolated-slices` Target (from Brief) | Observed on Stale `origin/main` (`5e29188`) | Verification Status on `5e29188` |
|---|---|---|---|
| **Verified Destinations Count** | `VERIFIED = 0 / 288` | `288` total (`36 WIRED:VERIFIED`, `27 WIRED:UNVERIFIED`, `225 NOT_AVAILABLE:UNVERIFIED`) in `src/navigation/manifest.ts` | **`UNVERIFIED`** (`0 / 288` count belongs to `audit/v4-isolated-slices`) |
| **Shell i18n Keys** | `en`, `te`, `hi`, `ta`, `kn` shell keys | `333` keys in each of `src/i18n/en.ts`, `src/i18n/te.ts`, `src/i18n/hi.ts`. **No `src/i18n/ta.ts` or `src/i18n/kn.ts` on disk.** | **Verified on `5e29188`** (`ta`/`kn` missing from live shell) |
| **Lazy Feature / Destination Keys** | `1,365` lazy feature keys | `225` entries in `src/navigation/pendingPublicCopy.ts` (`en/te/hi` only) + `146` 5-locale entries (`35 × 4 + 6`) in `src/domain/gm25/gm25L10nKeys.ts` | **`UNVERIFIED`** (`1,365` total not found on `5e29188`) |
| **Evidence Control Standard** | `[W71-CTL09-01]` evidence rules | Zero matches for `W71-CTL09` across `src/`, `server/`, `docs/` | **`UNVERIFIED`** (identifier exists on `audit/v4-isolated-slices` only) |
| **Existing Companion Playbook** | Physical low-end Android hardware playbook | `docs/ANDROID_FIELD_QA_AND_OFFLINE_SYNC_PLAYBOOK.md` exists (`134` lines) | **Verified on `5e29188`** |

### 0.2 Hard Gate Rules (Non-Negotiable)

1. **Zero Fabricated Sign-Offs:** Every single row in Sections 1, 2, and 3 begins at **`PENDING_HUMAN_QA`** (with Tamil `ta` and Kannada `kn` rows additionally flagged **`PENDING_NATIVE_QA`**). A destination **MUST NOT** be promoted to `VERIFIED` until a completed Section 4 evidence record (`PASS`) with an attached, redacted screenshot artifact and real `commitSha` is logged by a human QA engineer or native speaker.
2. **Strict 4-Role Boundary Only:** Only `ADMIN`, `BUYER`, `AGENCY`, and `WORKER` exist (`src/navigation/manifest.ts:9`). There is **NO** `SYSTEM` user role.
3. **Permanent `₹0` Worker Fee & Zero Worker Wallet:** Every `WORKER` screen must render `₹` (never `Rs.`), explicitly guarantee `₹0 worker fee forever · No worker wallet · Direct bank DBT`, and expose **zero** stored-value wallet balances or wallet top-up UI for workers.
4. **Light Mode Only:** `ui-kit/tokens/web.css:3` mandates Light Mode ONLY (`--ao-canvas: #F7F5F0`, zero `dark:` Tailwind classes), verified even when Android system Dark Theme is enabled.
5. **PII Redaction Invariant:** Zero raw 12-digit Aadhaar/UAN, raw 10-digit phone numbers (`+91...`), PANs, unmasked bank account/UPI handles, Bearer/session cookies, or exact GPS coordinates (`lat`/`lng`) may appear in screenshots, `adb logcat`, Chrome DevTools Console, IndexedDB `atithiops-offline-queue`, `localStorage`, or `sessionStorage`.

---

## 1. Native-Speaker QA Checklist (`en`, `te`, `hi`, `ta`, `kn`)

**Grounded Repo Modules:**
- Shell Dictionaries & Provider: `src/i18n/index.tsx` (`SUPPORTED_LANGUAGES = ['en', 'te', 'hi']`), `src/i18n/en.ts` (`333` keys), `src/i18n/te.ts` (`333` keys), `src/i18n/hi.ts` (`333` keys)
- Lazy / Feature Copy: `src/navigation/pendingPublicCopy.ts` (`225` pending destination entries in `en`/`te`/`hi`), `src/domain/gm25/gm25L10nKeys.ts` (`35` Pan-India destinations × `4` fields + `6` `GM25_SHARED_ACTION_KEYS` across `en`, `te`, `hi`, `ta`, `kn`), plus slice lazy feature dictionaries (`1,365` keys **`[UNVERIFIED on 5e29188]`**)
- Indic Typography Tokens & E2E Guard: `ui-kit/tokens/web.css:45-52,142-144` (`--ao-lh-en: 1.45`, `--ao-lh-te: 1.6`, `--ao-lh-hi: 1.55`), `e2e/mobile.spec.ts:373-417`

> **Critical Live-Shell Honest Gap (`ta` & `kn`):** On `origin/main` (`5e29188`), `src/i18n/ta.ts` and `src/i18n/kn.ts` **do not exist**, and `SUPPORTED_LANGUAGES` in `src/i18n/index.tsx:11-15` exposes only `EN`, `తె`, `हि`. Likewise, `ui-kit/tokens/web.css:142-144` defines `:lang(en)`, `:lang(te)`, `:lang(hi)` without `:lang(ta)` or `:lang(kn)` font/line-height rules yet. On `origin/main`, live UI toggling can only sign off `en`/`te`/`hi`; **`ta` and `kn` remain `PENDING_NATIVE_QA`** and are **blocked from Tamil Nadu / Karnataka pilot rollout** until wired into `src/i18n/` and tested in-app on `audit/v4-isolated-slices`.

### 1.1 Per-Locale Readiness & Scope Matrix

| Locale | Script / Code | Shell Keys Coverage (`src/i18n/*`) | Feature / Lazy Keys Coverage | Native-Speaker Reviewer Scope | Current Sign-Off Status |
|---|---|---|---|---|---|
| **English (`en`)** | Latin | `333 / 333` (`src/i18n/en.ts`) | `225` (`pendingPublicCopy.ts`) + `146` (`gm25L10nKeys.ts`); slice `1,365` **`[UNVERIFIED]`** | Clarity, Indian English hospitality/GST/DPDP phrasing, zero `Rs.`, zero internal codes | **`PENDING_HUMAN_QA`** |
| **Telugu (`te`)** | తెలుగు | `333 / 333` (`src/i18n/te.ts`) | `225` (`pendingPublicCopy.ts`) + `146` (`gm25L10nKeys.ts`); slice `1,365` **`[UNVERIFIED]`** | Telugized banquet ops terms, *ottulu*/*talakattu* clipping at `375px`, polite respectful worker tone | **`PENDING_HUMAN_QA`** |
| **Hindi (`hi`)** | देवनागरी | `333 / 333` (`src/i18n/hi.ts`) | `225` (`pendingPublicCopy.ts`) + `146` (`gm25L10nKeys.ts`); slice `1,365` **`[UNVERIFIED]`** | Natural workplace Hindi (not stiff sanskritized/machine prose), *shirorekha*/*matra* clearance | **`PENDING_HUMAN_QA`** |
| **Tamil (`ta`)** | தமிழ் | **MISSING on `5e29188`** (`src/i18n/ta.ts` absent) | `146` (`gm25L10nKeys.ts` only); slice shell + `1,365` **`[UNVERIFIED]`** | Chennai/TN hospitality terms, *uyirmei*/*kombu* vertical clearance, no awkward calques | **`PENDING_HUMAN_QA` / `PENDING_NATIVE_QA`** |
| **Kannada (`kn`)** | ಕನ್ನಡ | **MISSING on `5e29188`** (`src/i18n/kn.ts` absent) | `146` (`gm25L10nKeys.ts` only); slice shell + `1,365` **`[UNVERIFIED]`** | Bengaluru/KA hospitality terms, *ottakshara* subscript clearance, natural polite verbs | **`PENDING_HUMAN_QA` / `PENDING_NATIVE_QA`** |

### 1.2 Native-Speaker Execution Checklist (Test Across All 4 Authenticated Portals + Public Portal)

| Check ID | Verification Gate | Exact Inspection Procedure (Desktop `1280×800` & Mobile `375×812`) | Fail Condition (Automatic Reject) | `en` | `te` | `hi` | `ta` | `kn` |
|---|---|---|---|---|---|---|---|---|
| **L10N-01** | **Zero Raw Keys & Token Leaks** | Walk every module in `ADMIN`, `BUYER`, `AGENCY`, `WORKER`, and `PUBLIC` plus all lazy feature panels (`1,365` lazy keys **`[UNVERIFIED on 5e29188]`**). Inspect labels, empty states, error banners, modals, tooltips, and `StatusPill` tags. | Any visible `dot.key.path` (e.g. `myShift.scanQrCta`), `{variable}` placeholder, `undefined`, `NaN`, or `[object Object]`. | `PENDING_HUMAN_QA` | `PENDING_HUMAN_QA` | `PENDING_HUMAN_QA` | `PENDING_NATIVE_QA` | `PENDING_NATIVE_QA` |
| **L10N-02** | **Indic Glyph & Diacritic Clearance (`375px`)** | Switch language via `LanguageSelectorPill` (`src/views/ProductShellView.tsx:2445`) on `375px` viewport at both `100%` and `130%` Android font scale. Confirm `document.documentElement.lang` updates and `:lang(te)` (`>= 1.55`), `:lang(hi)` (`>= 1.50`), `:lang(ta)`/`kn` line-heights prevent clipping. | Clipped top *matras* / *shirorekha*, sliced bottom *ottulu* / *ottakshara*, tofu glyphs (`□`), overlapping lines inside `<h1>`–`<h3>`, `<Button>`, or `<StatusPill>`. | `PENDING_HUMAN_QA` | `PENDING_HUMAN_QA` | `PENDING_HUMAN_QA` | `PENDING_NATIVE_QA` | `PENDING_NATIVE_QA` |
| **L10N-03** | **Zero Horizontal Overflow & Clean Wrapping** | Capture `document.documentElement.scrollWidth <= window.innerWidth + 1` across `WorkerMyShiftPanel`, `BuyerMusterPanel`, `StandbyReplacementsPanel`, `UnifiedApprovalsPanel`, `SupervisorSignOffPad`. | Horizontal scroll bar on root page, text bleeding out of card borders, or mid-word character breaks without spaces. | `PENDING_HUMAN_QA` | `PENDING_HUMAN_QA` | `PENDING_HUMAN_QA` | `PENDING_NATIVE_QA` | `PENDING_NATIVE_QA` |
| **L10N-04** | **`₹0` Worker Fee & Direct Bank DBT Semantics** | Review `worker-earnings-zero-fee-banner`, `ZeroFeeTrustShield` (`myShift.zeroFeeDbtGuarantee`), shift offer pay cards, and settlement summaries across all 5 languages. | Any translation implying worker commission deduction, "wallet balance", "cashout fee", or `Rs.` instead of `₹`. | `PENDING_HUMAN_QA` | `PENDING_HUMAN_QA` | `PENDING_HUMAN_QA` | `PENDING_NATIVE_QA` | `PENDING_NATIVE_QA` |
| **L10N-05** | **Hospitality & Labour Operations Register** | Native speaker with hospitality/banquet ops familiarity reads: *Banquet Server / Steward*, *Muster Roll*, *Standby Replacement*, *Gate Check-In/Out*, *No-Show*, *Running Late / SOS Swap*, *EPFO TRRN / ESIC Challan*. | Machine-translated nonsense (e.g., literal "standing by" for standby steward, hostile imperative verbs to workers, or wrong statutory names). | `PENDING_HUMAN_QA` | `PENDING_HUMAN_QA` | `PENDING_HUMAN_QA` | `PENDING_NATIVE_QA` | `PENDING_NATIVE_QA` |
| **L10N-06** | **GST / TDS / TCS & DPDP Legal Accuracy** | Review commercial tax labels (GST 18% SAC `998519`, CGST §52 TCS `0.5%`, Income-tax Act 2025 §393 TDS `0.1%`, Credit/Debit Notes) and DPDP Rights notices (`access`, `correction`, `erasure`, `nominee`, `72h` breach escalation). | Misleading legal guarantees (e.g., stating worker is taxed TCS, stating drawn sign-off is a statutory Aadhaar DSC, or mistranslating erasure timelines). | `PENDING_HUMAN_QA` | `PENDING_HUMAN_QA` | `PENDING_HUMAN_QA` | `PENDING_NATIVE_QA` | `PENDING_NATIVE_QA` |
| **L10N-07** | **Honest Pre-Settlement & Offline Copy** | Inspect pre-UTR earnings (`PENDING PROVIDER CONFIRMATION`) and offline scan copy (`Saved offline; queued for reconnect sync` / `gm25L10nKeys.ts:90`). | Local wording telling worker `"Checked in verified"` or `"Money credited"` before server/bank confirmation. | `PENDING_HUMAN_QA` | `PENDING_HUMAN_QA` | `PENDING_HUMAN_QA` | `PENDING_NATIVE_QA` | `PENDING_NATIVE_QA` |

---

## 2. Android Chrome / PWA Field-Test Protocol

*Supplements `docs/ANDROID_FIELD_QA_AND_OFFLINE_SYNC_PLAYBOOK.md` with exact verification gates for PWA installability, QR replay `409` rejection, IndexedDB queue recovery, camera-denied fallback, and Slow 3G behavior.*

### 2.1 Grounded Technical Architecture on `origin/main` (`5e29188`)
- **PWA Manifest & Workbox (`vite.config.ts:13-70`):** `VitePWA` (`registerType: 'autoUpdate'`), `display: 'standalone'`, `orientation: 'portrait'`, `theme_color: '#F7F5F0'`, `navigateFallbackDenylist: [/^\/api\//]`, `runtimeCaching: []` (static shell only; `/api/*` responses are never cached in Service Worker), and `globIgnores` excluding desktop-heavy chunks (`recharts-*`, `leaflet-*`, `zipPackager-*`, `sqlSchema-*`, `PendingDestinationBlueprint-*`, `pendingPublicCopy-*`) on budget Android worker phones.
- **Offline Queue (`src/domain/offlineActionQueue.ts` & `e2e/mobile.spec.ts:123`):** IndexedDB database `atithiops-offline-queue` v3, store `actions` (`keyPath: 'idempotencyKey'`, indexes `by-status`, `by-owner` `['tenantId', 'userId']`), cap `MAX_OFFLINE_QUEUE_PER_OWNER = 100`, strict 8-segment `v3.<tenant>.<venue>.<assignment>.<jti>.<iat>.<exp>.<hmac64>` validation (`parseV3GateTokenStructure`), 15-minute TTL (`900_000 ms`), statuses `PENDING` | `FAILED_EXPIRED` | `AMBIGUOUS_USED`.
- **Replay Rejection (`server/index.ts:1606-1628`):** Re-submitting an already-redeemed QR `jti` returns **`HTTP 409`** with `error: 'QR_TOKEN_REPLAYED'`.
- **Camera & Manual Contingency (`src/components/QrCameraScannerPanel.tsx` & `src/components/OfflineQrTokenCard.tsx`):** `qr-scanner` (`preferredCamera: 'environment'`, `hasFlash` torch toggle), OS error banner `role="alert"`, manual token input `#qr-manual-token-${assignmentId}`, and 6-char unambiguous contingency code `derivePaperBackupCode(jti)` (`23456789ABCDEFGHJKLMNPQRSTUVWXYZ` — omits `0/O/1/I`).
- **Supervised Outage Recovery (`src/domain/gm25/gm25SyncEngine.ts:568-609`, `src/components/SupervisorSignOffPad.tsx`):** Outages `> 15 min` escalate to supervised sign-off enforcing **`supervisorUserId !== workerUserId`**, capturing either canvas PNG SHA-256 or accessible `TYPED_ATTESTATION` fallback.

### 2.2 Step-by-Step Field Protocol & Sign-Off Gates

| Step ID | Scenario / Condition | Exact Execution Steps on Android Chrome (Android 10–14, 2–4 GB RAM) | Pass Assertions | Initial Status |
|---|---|---|---|---|
| **AND-01** | **PWA Installability & Cold Shell Launch** | Open target URL in Android Chrome -> wait for Chrome **Install app / Add to Home Screen** prompt -> launch from home icon -> open DevTools `Application -> Service Workers` & `Network`. | Opens in `standalone` portrait mode (`#F7F5F0` splash); Workbox precaches shell JS/CSS cleanly while `runtimeCaching: []` ensures **0** `/api/*` payloads are stored in Cache Storage; `FCP <= 1.8s`, `LCP <= 2.5s` on Slow 4G. | **`PENDING_HUMAN_QA`** |
| **AND-02** | **Dim Banquet Hall Camera Scan + Torch (`< 30 lux`)** | Enter low-light corridor (`< 30 lux`). Open `WorkerMyShiftPanel` -> **Scan QR** -> **Start Camera** -> toggle **Torch** -> decode `OfflineQrTokenCard` `CHECK_IN` QR -> tap **Close** mid-scan on second run. | Rear camera initializes cleanly; torch lights without preview freeze; decode stops stream immediately (`0` lingering camera indicator LEDs); **Stop / Close** releases hardware track within `<= 500ms`. | **`PENDING_HUMAN_QA`** |
| **AND-03** | **Online `CHECK_IN` & `409 QR_TOKEN_REPLAYED` Check** | 1. Scan fresh `v3` `CHECK_IN` token online (`POST /api/v1/assignments/:id/clock`).<br>2. Immediately attempt to re-scan or manually paste the **exact same signed `v3` token** (`jti`) a second time (without using the first `Idempotency-Key`, or after card shows `REDEEMED`). | 1st scan succeeds once.<br>2nd scan receives **`HTTP 409 QR_TOKEN_REPLAYED`** (`server/index.ts:1608,1628`) — UI displays fail-closed error, creates **0** duplicate attendance rows, and `OfflineQrTokenCard` switches to `REDEEMED` hiding the QR SVG (`OfflineQrTokenCard.tsx:173-179`). | **`PENDING_HUMAN_QA`** |
| **AND-04** | **Airplane-Mode `offlineActionQueue` Enqueue, Dedupe & Reconnect Sync (`< 15m`)** | 1. Enable **Airplane Mode**.<br>2. Confirm offline banner (`WifiOff` / `OFFLINE_BADGE_LABEL`) appears.<br>3. Scan fresh `v3` `CHECK_IN` token and submit twice rapidly.<br>4. Force-close Chrome, wait `10s`, reopen PWA still offline.<br>5. Disable Airplane Mode within `15m` of token `iat`. | Queue holds **1** `PENDING` item in `atithiops-offline-queue` v3 (deduped by `idempotencyKey`, bounded `<= 100` per `[tenantId, userId]`). UI says `"Saved offline; queued for reconnect sync"` (never `"Checked in"`). survives restart, drains cleanly via single `Idempotency-Key` request on reconnect (`markSynced()`). Zero PII/JWT/GPS in IndexedDB/`localStorage`/`sessionStorage`. | **`PENDING_HUMAN_QA`** |
| **AND-05** | **Basement Outage `> 15m` Escalated Supervised Recovery** | Queue a valid scan in Airplane Mode, keep device offline **`> 15 minutes`** past `exp`, then restore connectivity and trigger sync. Also test self-sign-off rejection (`worker === supervisor`). | Client transitions expired token to `FAILED_EXPIRED` / `ESCALATED_SUPERVISOR_RECOVERY` (never fakes check-in). Supervisor opens `SupervisorSignOffPad.tsx` (`DRAWN_CANVAS` or `TYPED_ATTESTATION`) to recover shift. Attempting approval with `supervisor_user_id === worker_user_id` is blocked (`Maker != Checker`). | **`PENDING_HUMAN_QA`** |
| **AND-06** | **OS Camera Permission Denied Manual Fallback** | Revoke Camera permission in Android Chrome Site Settings -> tap **Start Camera** in `QrCameraScannerPanel` -> use `#qr-manual-token-${assignmentId}` + `OfflineQrTokenCard` `XXX-XXX` backup workflow (`Copy` button). | Honest `role="alert"` error displays (`cameraError`, `0` uncaught JS exceptions). Manual signed-token input submits normally; non-`v3` or tampered tokens fail closed; **Copy** copies ONLY the 6-char `XXX-XXX` code (excluding `0/O/1/I`) and reports honest error if clipboard denied (`copyBackupCodeSafely`). | **`PENDING_HUMAN_QA`** |
| **AND-07** | **Low-Bandwidth Slow 3G Profile (`~400 Kbps`, `400ms` RTT)** | Throttle network via Chrome DevTools Remote Inspect to **Slow 3G**. Cold-load `/worker`, submit shift alert (`LATE_15`) and QR redemption; tap submit twice during slow RTT. | Heavy desktop bundles (`recharts`, `leaflet`) are **not** fetched on `/worker`; loading state disables duplicate taps (`busy`); single `Idempotency-Key` prevents double-write; timed-out calls fail honestly with retry option and `0` zombie states. | **`PENDING_HUMAN_QA`** |

---

## 3. Pilot Persona UAT Sign-Off Matrix (`BUYER`, `AGENCY`, `WORKER`, `ADMIN`)

**Execution Requirements:** Every test row below must be verified visually and behaviorally on real pilot staging data at **Desktop (`1280×800`)** and **Mobile (`375×812`)** with **Android Dark Theme ON** (confirming app ignores dark scheme and renders **Light Mode only**, `0 dark:*` classes, `--ao-canvas: #F7F5F0`, WCAG 2.1 AA `>= 4.5:1` text contrast).

| UAT ID | Role Surface | Concrete UAT Scenario & Grounded Components / Endpoints | Mandatory Visual & Security Assertions | Status |
|---|---|---|---|---|
| **UAT-W01** | **`WORKER`** | **Shift Home, `₹0` Fee & Direct Bank DBT Clarity** (`src/components/WorkerMyShiftPanel.tsx`, `src/views/ProductShellView.tsx:3697-3708`) | `data-testid="worker-earnings-zero-fee-banner"` and `ZeroFeeTrustShield` visibly read `₹0 worker fee forever · No worker wallet · Direct bank DBT` (`DBT Only · ₹0 Fee`). Zero `Rs.` text. Masked bank/UPI only (`****7890`). Pre-UTR status reads `PENDING PROVIDER CONFIRMATION`. | **`PENDING_HUMAN_QA`** |
| **UAT-W02** | **`WORKER`** | **Zero Worker Wallet Absence Check** (All `WORKER` modules / `worker.*`) | Confirm **zero** worker wallet balance cards, wallet top-up buttons, or internal credit-ledger controls appear anywhere in `WORKER` UI. *(Note: `state.prepaid-exhausted-mid-flow.cta` in `src/i18n/en.ts:101` belongs solely to `BUYER` hotel prepaid booking flows.)* | **`PENDING_HUMAN_QA`** |
| **UAT-W03** | **`WORKER`** | **Mobile Ergonomics (`375×812`), Touch Targets & Bell Alerts** (`e2e/mobile.spec.ts`, `worker-mobile-bell`) | Primary CTAs (`Scan QR`, `Running Late`, `SOS Swap`, bottom dock, `worker-mobile-bell`) measure **`>= 44×44px`** (`Scan QR >= 48px`). `scrollWidth <= 376`. Switching `EN` / `తె` / `हि` renders cleanly without overflow or `dark:` bleed. | **`PENDING_HUMAN_QA`** |
| **UAT-B01** | **`BUYER`** (Pilot Hotel) | **Live Event Muster, M3 k-Anonymity & `Unknown != 0` Honesty** (`src/components/BuyerMusterPanel.tsx`, `src/components/StandbyReplacementsPanel.tsx`) | Live attendance / coverage tiles show honest empty/pending states when unconfirmed (`Unknown != 0`). Aggregate telemetry respects M3 (`k >= 5` distinct workers suppression). Cross-tenant venue IDs return `403`/`404` with zero existence leak. | **`PENDING_HUMAN_QA`** |
| **UAT-B02** | **`BUYER`** | **Standby Replacement & Muster Close Approval (`Maker != Checker`)** (`src/components/StandbyReplacementsPanel.tsx`, `src/components/UnifiedApprovalsPanel.tsx`) | Buyer A raises booking correction / standby approval / muster close (`Maker`). Buyer A attempts to approve own submission -> UI locks self-approval and server rejects **`403`/`409`** (`Maker != Checker`). Buyer B (different user) approves successfully. | **`PENDING_HUMAN_QA`** |
| **UAT-A01** | **`AGENCY`** | **Crew CSV Import, Dispatch Board & Masked Worker Vault** (`PendingDestinationBlueprint` / dispatch & compliance modules) | Valid worker onboarding + dispatch assignment succeeds (`44px` action buttons). Agency A cannot inspect Agency B roster/settlements (`403`). PF/ESIC/UAN fields display masked values only (`UAN-XXXX-XXXX-4321`). | **`PENDING_HUMAN_QA`** |
| **UAT-A02** | **`AGENCY`** | **Agency Report Submission -> Cross-Org Checker Sign-Off** (`src/views/ProductShellView.tsx:3392,3441`, `UnifiedApprovalsPanel.tsx`) | Agency submits shift/attendance report (`Maker`). Agency cannot self-approve (`Maker != Checker enforced: submitted reports cannot be approved by their own submitter`). Buyer or Admin (`Checker !== Maker`) completes decision cleanly. | **`PENDING_HUMAN_QA`** |
| **UAT-M01** | **`ADMIN`** | **Unified Approval Queue + 5-Min MFA Step-Up & Scope Lock** (`src/components/UnifiedApprovalsPanel.tsx:57-63`, `src/components/AdminMfaPanel.tsx`) | High-risk decisions (`TENANT_FEATURE_FLAG`, `AGENCY_COMPLIANCE_DOC`, `DISPUTE_RESOLUTION`) require fresh `X-MFA-Step-Up` grant (`<= 300s`). Replaying a used grant, using wrong action scope, or submitting without MFA fails closed (`403`/`409`). Cross-org `Maker != Checker` enforced. | **`PENDING_HUMAN_QA`** |
| **UAT-M02** | **`ADMIN`** | **Zero `SYSTEM` Role Leak & Forced Light Mode Audit** (`src/navigation/manifest.ts:9`, `ui-kit/tokens/web.css`) | Verify only 4 roles (`ADMIN`, `BUYER`, `AGENCY`, `WORKER`) appear in RBAC selectors/sessions; any `SYSTEM` or unknown role fails closed (`401`/`403`). All admin tables/tabs maintain Light Mode (`#F7F5F0` / `#FFFDFC`), `>= 4.5:1` contrast, and `>= 44px` controls at `375px`. | **`PENDING_HUMAN_QA`** |

---

## 4. Sign-Off Evidence Record Template (`[W71-CTL09-01] [UNVERIFIED on 5e29188]`)

> **Caveat:** Control code **`[W71-CTL09-01]`** is **`UNVERIFIED`** on stale `origin/main` (`5e29188`) because it does not appear in this snapshot's repo tree; verify exact field aliases against `audit/v4-isolated-slices` before automated CI ingestion.

### 4.1 Evidence Validation Rules (Mandatory Before Any Row Can Leave `PENDING_HUMAN_QA`)
1. **`commitSha` Must Match Deployed Build:** Record exact git SHA from `git rev-parse --short HEAD` (or full 40-char SHA) shown on staging `/api/health` or CI build tag — never `"latest"` or `"main"`.
2. **Mandatory Redacted Screenshot (`evidenceScreenshot`):** Attach relative path + SHA-256 checksum of an uncropped screenshot clearly showing the UI state, locale, and timestamp, **with all test emails/phones/bank digits masked**. Missing screenshot = automatic **`FAIL` / stays `UNVERIFIED`**.
3. **UTC Timestamp (`utcTimestamp`):** Strict ISO-8601 UTC (`YYYY-MM-DDTHH:mm:ssZ`). Local IST-only timestamps without offset are rejected.
4. **Blocker Escalation:** Any `FAIL` in `L10N-04` (`₹0` fee / wallet leak), `AND-03` (`409` replay bypass), `AND-04` (silent fake offline check-in or PII in IndexedDB), `UAT-B02`/`A02`/`M01` (`Maker === Checker` allowed), or Light Mode / PII leak blocks pilot go-live (`NO-GO`).

### 4.2 Sign-Off Ledger Table (All Rows Start `PENDING_HUMAN_QA`)

| `signOffId` | `gateOrDestId` | `testerName` | `locale / role` | `deviceOsBrowser` | `commitSha` | `passFail` | `evidenceScreenshot` (Path + SHA-256, PII-Free) | `utcTimestamp` |
|---|---|---|---|---|---|---|---|---|
| **SGN-L10N-EN** | `L10N-01..07 (en)` | `_PENDING_` | `en` / Multi-role | `_PENDING_` | `_PENDING_` | **`PENDING_HUMAN_QA`** | `_PENDING_` | `_PENDING_` |
| **SGN-L10N-TE** | `L10N-01..07 (te)` | `_PENDING_` | `te` / Native QA | `_PENDING_` | `_PENDING_` | **`PENDING_HUMAN_QA`** | `_PENDING_` | `_PENDING_` |
| **SGN-L10N-HI** | `L10N-01..07 (hi)` | `_PENDING_` | `hi` / Native QA | `_PENDING_` | `_PENDING_` | **`PENDING_HUMAN_QA`** | `_PENDING_` | `_PENDING_` |
| **SGN-L10N-TA** | `L10N-01..07 (ta)` | `_PENDING_` | `ta` / Native QA | `_PENDING_` | `_PENDING_` | **`PENDING_NATIVE_QA`** | `_PENDING_` | `_PENDING_` |
| **SGN-L10N-KN** | `L10N-01..07 (kn)` | `_PENDING_` | `kn` / Native QA | `_PENDING_` | `_PENDING_` | **`PENDING_NATIVE_QA`** | `_PENDING_` | `_PENDING_` |
| **SGN-AND-01** | `AND-01..02` (PWA & Dim QR) | `_PENDING_` | `en/te` / `WORKER` | `_PENDING_` | `_PENDING_` | **`PENDING_HUMAN_QA`** | `_PENDING_` | `_PENDING_` |
| **SGN-AND-02** | `AND-03..05` (Replay 409 & Offline Sync) | `_PENDING_` | `en/te` / `WORKER+BUYER` | `_PENDING_` | `_PENDING_` | **`PENDING_HUMAN_QA`** | `_PENDING_` | `_PENDING_` |
| **SGN-AND-03** | `AND-06..07` (Camera Deny & Slow 3G) | `_PENDING_` | `hi` / `WORKER` | `_PENDING_` | `_PENDING_` | **`PENDING_HUMAN_QA`** | `_PENDING_` | `_PENDING_` |
| **SGN-UAT-WRK** | `UAT-W01..W03` (`₹0` Fee / No Wallet / 44px) | `_PENDING_` | `en/te/hi` / `WORKER` | `_PENDING_` | `_PENDING_` | **`PENDING_HUMAN_QA`** | `_PENDING_` | `_PENDING_` |
| **SGN-UAT-BUY** | `UAT-B01..B02` (Muster & Maker!=Checker) | `_PENDING_` | `en` / `BUYER` | `_PENDING_` | `_PENDING_` | **`PENDING_HUMAN_QA`** | `_PENDING_` | `_PENDING_` |
| **SGN-UAT-AGN** | `UAT-A01..A02` (Dispatch / Masked Vault) | `_PENDING_` | `en` / `AGENCY` | `_PENDING_` | `_PENDING_` | **`PENDING_HUMAN_QA`** | `_PENDING_` | `_PENDING_` |
| **SGN-UAT-ADM** | `UAT-M01..M02` (MFA Step-Up / Light Mode) | `_PENDING_` | `en` / `ADMIN` | `_PENDING_` | `_PENDING_` | **`PENDING_HUMAN_QA`** | `_PENDING_` | `_PENDING_` |

### 4.3 Copy-Paste Machine-Readable Sign-Off Block (`YAML`)

```yaml
signOffRecord:
  controlRule: "W71-CTL09-01" # UNVERIFIED on stale origin/main (5e29188)
  signOffId: "SGN-AND-02"
  gateOrDestId: "AND-03..05"
  testerName: "<FULL_NAME_NO_PERSONAL_PHONE>"
  role: "WORKER" # Strictly ADMIN | BUYER | AGENCY | WORKER
  locale: "te"   # en | te | hi | ta (PENDING_NATIVE_QA) | kn (PENDING_NATIVE_QA)
  deviceOsBrowser: "<e.g. Samsung Galaxy A14 5G / Android 13 / Chrome 129.0 / 375x812 DPR 2.625>"
  commitSha: "<7-to-40-char git SHA under test>"
  passFail: "PENDING_HUMAN_QA" # Allowed after execution: PASS | FAIL | BLOCKED
  evidenceScreenshot: "<qa-artifacts/5e29188/SGN-AND-02-redacted.png (sha256: <64-hex>)>"
  piiRedactionAttested: true
  lightModeVerified: true
  zeroWorkerFeeAndNoWalletVerified: true
  utcTimestamp: "YYYY-MM-DDTHH:mm:ssZ"
  defectsOrNotes: ""
```
