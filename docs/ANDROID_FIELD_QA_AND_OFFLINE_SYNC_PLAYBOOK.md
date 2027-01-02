# AtithiOps — Physical Low-End Android Field QA & Offline Sync Playbook

> **IMPORTANT BRANCH CAVEAT: You inspect `origin/main` (`5e29188`), NOT `audit/v4-isolated-slices` (`1f3e5a9`).**

---

## Pre-Flight Device & Build Matrix

- **Target Hardware Tier:** Budget Android (2 GB – 4 GB RAM, Android 10–14, Chrome / Android System WebView >= 115, physical rear camera with flash LED).
- **Mandatory Viewport & Mode:** `375px` portrait mobile width (`0` horizontal overflow), **Light Mode only** (`0 dark:*` classes; `--ao-*` canvas `#F7F5F0` from `ui-kit/tokens/web.css`).
- **Build Under Test:** Capture exact `git rev-parse --short HEAD` (`5e29188` or target release SHA) before starting.
- **Test Accounts Required:** Pre-provisioned `WORKER` and `BUYER` supervisor accounts inside the same `tenant_id` (plus one cross-tenant `WORKER` for isolation tests). Never use real Aadhaar/PAN/bank numbers during field QA.

---

## 1. Multi-Script Typography (`375px`): Telugu, Hindi, Tamil & Kannada

**Grounded Repo Modules:** `src/i18n/index.tsx` (`SUPPORTED_LANGUAGES`: `en`, `te`, `hi`), `src/i18n/en.ts`, `src/i18n/te.ts`, `src/i18n/hi.ts`, `src/domain/gm25/gm25L10nKeys.ts` (`en`, `te`, `hi`, `ta`, `kn`), `src/components/WorkerMyShiftPanel.tsx`, `src/index.css`.

> **Honest Branch Gap (`ta` / `kn`):** On `origin/main`, live UI language switching (`LanguageSelectorPill`) covers **`en`**, **`te`**, and **`hi`** only. Tamil (`ta`) and Kannada (`kn`) exist in `src/domain/gm25/gm25L10nKeys.ts` and DB check constraints (`db/migrations/033i_gm25_tables_and_rls.sql`), not yet wired into `src/i18n/index.tsx`. Test live switching for `en`/`te`/`hi`, and inspect `ta`/`kn` strings from `gm25L10nKeys.ts` on device until `ta`/`kn` are wired into `src/i18n/`.

### Steps
1. Open `/worker` at `375px` width (portrait, system font scale `100%` and `130%`).
2. Switch language toggle (`EN` -> `తె` -> `हि`) in top bar (`WorkerMyShiftPanel.tsx` + `PendingDestinationBlueprint.tsx`).
3. Verify `gm25L10nKeys.ts` preview strings for **`ta`** and **`kn`** (if previewed or via localization harness) render native glyphs cleanly with zero tofu boxes (`□`).
4. Measure interactive controls: Scan QR CTA (`min-h-12` / `>= 48px`), Running Late / SOS Swap drawers, Notification bell (`data-testid="worker-mobile-bell"`), Bottom dock items (`>= 44px` / `min-h-11`).

### Expected Results
- **Line-height & Diacritics:** No clipped ascenders/descenders (*matras* / *ottulu* / *halant* combinations) on `<h1>`–`<h3>`, `StatusPill`, or wrapped button text.
- **Zero Overflow & Truncation:** `document.documentElement.scrollWidth <= 375`; no mid-word character slicing or `undefined` / `[object Object]` fallback keys.

---

## 2. Dim Banquet-Hall Camera QR Scan & Fail-Closed Token Checks

**Grounded Repo Modules:** `src/components/QrCameraScannerPanel.tsx` (`qr-scanner`), `src/components/OfflineQrTokenCard.tsx` (`QRCodeSVG`, `derivePaperBackupCode`), `src/domain/offlineActionQueue.ts` (`parseV3GateTokenStructure`).

### Steps
1. Dim test room to basement/service-corridor lighting (`< 30 lux`); mount a printed or secondary-screen `OfflineQrTokenCard` (`QRCodeSVG` + 6-char contingency code `XXX-XXX`).
2. Open Gate QR Scanner (`QrCameraScannerPanel.tsx`) -> tap Start Camera -> confirm rear (`environment`) camera stream opens.
3. Toggle **Torch / Flashlight** (`hasFlash` / `scanner.toggleFlash()`): verify flash illuminates QR without freezing video preview.
4. Scan valid `CHECK_IN` `v3.<tenant>.<venue>.<assignment>.<jti>.<iat>.<exp>.<hmac64>` token -> confirm camera stops immediately on decode and transitions cleanly to submit.
5. Tap **Stop / Close** mid-scan -> confirm hardware camera LED turns off within `<= 500ms` (`startupGenRef` + `stopCamera()` cleanup).
6. **Fail-Closed Negative Matrix (Camera + Manual Fallback Input `#qr-manual-token-${assignmentId}`):**
   - Scan/submit **2-segment session token** or **3-segment JWT** -> rejected by `parseV3GateTokenStructure`.
   - Scan/submit **tampered HMAC** or **wrong tenant/assignment token** -> rejected (`401`/`403`/`INVALID_TOKEN`); zero optimistic check-in badge.
   - Scan/submit **expired QR (`> 15 min`)** -> shows honest expired rejection; never silently extends expiry.
   - Scan/submit **already-redeemed QR** -> rejected idempotently (`lifecycleStatus: 'REDEEMED'` hidden on `OfflineQrTokenCard`).
7. Deny OS camera permission -> confirm honest error banner (`role="alert"`) and functional manual signed-token paste + 6-char backup code (`derivePaperBackupCode` excluding `0/O/1/I`).

---

## 3. Airplane-Mode Offline Queue, Dedupe & Idempotent Reconnect Replay

**Grounded Repo Modules:** `src/domain/offlineActionQueue.ts` (`defaultOfflineActionQueue`, IndexedDB `atithiops-offline-queue` v3), `src/views/ProductShellView.tsx`, `src/components/ShellAuthOpsPanel.tsx`, `src/domain/gm25/gm25SyncEngine.ts`.

### Steps
1. Sign in as `WORKER` on an active shift, then enable **Airplane Mode** (Wi-Fi + Cellular OFF).
2. Confirm offline banner (`WifiOff` / `OFFLINE_BADGE_LABEL`) appears in `WorkerMyShiftPanel.tsx` and `QrCameraScannerPanel.tsx` — CTA changes to offline queue wording.
3. Scan a valid active `v3` `CHECK_IN` QR -> submit while offline.
   - **Check 3a (Honest State):** UI shows `PENDING` local queue status (`"Saved offline; queued for reconnect sync"`). It MUST **NOT** report `"Checked in"` or green server confirmation.
4. Scan the **exact same `jti` / token** or double-tap submit rapidly while offline.
   - **Check 3b (Dedupe & Cap):** Verify queue count stays bounded (`MAX_OFFLINE_QUEUE_PER_OWNER = 100`), duplicate `jti` does not create duplicate attendance rows on replay, and IndexedDB entries match `[userId, tenantId]` owner scope.
5. Force-close browser tab, wait 10s, reopen `/worker` while still in Airplane Mode -> confirm `PENDING` entry survives restart in `atithiops-offline-queue` (`ShellAuthOpsPanel.tsx` queue counter).
6. Toggle **Airplane Mode OFF** (`< 15 min` from token `iat`):
   - **Check 3c (Idempotent Replay):** Auto/manual retry sends ONE `/api/v1/assignments/:id/clock` call with `Idempotency-Key` -> `defaultOfflineActionQueue.markSynced()` clears queue entry and records **exactly 1** check-in in server attendance.
7. **>15-Minute Basement Outage Test:** Hold queued scan past QR `expiresAtMs` (`> 15m`), then reconnect -> verify client marks record `FAILED_EXPIRED` / triggers **Supervised Offline Recovery** (`gm25SyncEngine.ts`: `ESCALATED_SUPERVISOR_RECOVERY`, requiring Buyer/Supervisor `checker !== worker`, never silently auto-passing expired QR!).

---

## 4. Push / Bell Notification Alerts & Quiet-Hours Behavior

**Grounded Repo Modules:** `src/views/ProductShellView.tsx` (`data-testid="worker-mobile-bell"`, `data-testid="notifications-bell-trigger"`), `src/domain/waveQClient.ts` (`/api/v1/day-one/notifications`), `server/waveQApi.ts`, `src/domain/waveFClient.ts` (`/api/v1/governance/outbox`).

### Steps
1. Trigger a shift assignment/alert event (`SHIFT_ALERT`) for the worker and tap `worker-mobile-bell` on mobile `375px`.
2. Confirm unread badge increments cleanly (`unreadCount`), tapping an item calls `markNotificationRead`, and unread badge decrements and persists across reload.
3. Put phone in Airplane Mode and open Notifications -> confirm honest `"Notifications unavailable offline."` notice (`0` uncaught exceptions or crash loops).
4. **Web Push / Quiet-Hours Check (`22:00–07:00 IST`):**
   - Note that on `origin/main` (`5e29188`), browser Push API / WhatsApp BSP quiet-hours scheduling is **not yet configured** without external BSP credentials (`EXT-03`). Verify no unexpected audible chime/ring fires from the web shell during `22:00–07:00 IST` and record live SMS/WhatsApp quiet-hours gating as **`BLOCKED (External BSP pending)`** until sandbox BSP keys are connected.

---

## 5. Low-End Android Battery, Thermal, Memory & Cold-Boot Targets

**Grounded Repo Targets:** `scripts/ui-rollout-baseline.json` (entry JS `28,015 B` gz, initial CSS `9,724 B` gz, largest lazy chunk `124,732 B` gz `<= 150 KB` budget), `src/domain/webVitalsReporter.ts` (`LCP`, `INP`, `CLS`).

| Metric | Target Threshold (Budget Android, Chrome Remote Inspect + Slow 4G) | Pass Method |
|---|---|---|
| **Cold Boot (Entry `/worker`)** | `FCP <= 1.8s`, `LCP <= 2.5s`, `CLS <= 0.1`, `INP <= 200ms` | DevTools Lighthouse / `[web-vitals]` dev telemetry |
| **Main-Thread JS Heap** | `<= 80 MB` live heap across 10 min portal navigation (`Shift -> QR -> Earnings -> Bell`) | Chrome Memory Heap Snapshot + `performance.memory` |
| **Camera Session Thermal / Battery** | Active scan `<= 45s`; camera hardware stops **immediately** on decode/Close (`0` orphan `MediaStream` tracks); battery drain `< 3%` over 15-min standby test | Android Battery Historian / `chrome://media-internals` |
| **Offline Queue Overhead** | `<= 5 MB` IndexedDB footprint at full `100`-item owner cap | Chrome Application -> Storage -> IndexedDB |

---

## 6. `₹0` Worker Fee, Direct Bank DBT & Zero Worker Wallet Clarity

**Grounded Repo Modules:** `src/components/WorkerMyShiftPanel.tsx`, `src/views/ProductShellView.tsx` (`line 3702`, `line 4647`), `src/ui` (`ZeroFeeTrustShield`), `server/v4BankUpiValidationGuard.ts`.

### Steps & Checks
1. Inspect Worker Home, Shift Summary, and Earnings views on `375px`.
2. Confirm explicit copy: **`₹0 worker fee forever · No worker wallet · Direct bank DBT`** (`StatusPill: "DBT Only · ₹0 Fee"`).
3. Fail if ANY screen displays: `Rs.` instead of `₹`, a stored-value `"wallet balance"` / `"top-up"` control for a worker, or any non-zero fee deduction (`workerFeePaise !== 0`).
4. Confirm pre-settlement states honestly show **`PENDING PROVIDER CONFIRMATION`** (never fabricated `"Paid"` UTRs).

---

## 7. Zero PII in Screenshots, Logs, Crash Traces & Clipboard Exports

**Grounded Repo Modules:** `src/domain/commGuard.ts`, `server/v4PiiLogScrubber.ts`, `src/components/OfflineQrTokenCard.tsx` (`copyBackupCodeSafely`), `src/components/WorkerMyShiftPanel.tsx`.

### Steps & Checks
1. Inspect all visible worker cards & QA screenshots: Aadhaar/UAN/ESIC/Bank/UPI MUST appear masked only (e.g. `UAN-XXXX-XXXX-4321`, `****7890`, `a***@okaxis`); phone/email never shown raw in logs or notes.
2. Attach ADB (`adb logcat`) + Chrome Remote DevTools (`Console` + `Network`): reproduce offline scan, camera denial, and `401`/`409`/`503` errors.
   - Verify **zero** occurrence of: raw 12-digit Aadhaar/UAN, raw 10-digit mobile (`+91...`), PAN (`[A-Z]{5}\d{4}[A-Z]`), raw UPI handle, Bearer/cookie session secrets, or exact GPS `lat`/`lng` in console warnings or error boundaries (`AppErrorBoundary` in `src/App.tsx`).
3. Tap **Copy** on `OfflineQrTokenCard`: verify clipboard receives ONLY the 6-char manual contingency code (`XXX-XXX`), never the full signed token or session cookie, and fails honestly if clipboard permissions are denied.

---

## 8. Physical Device Field QA Recording Sheet

| Case ID | Scenario | Device | Android Ver | Network | Build SHA | Result (`Pass`/`Fail`/`Blocked`) | Evidence Link |
|---|---|---|---|---|---|---|---|
| **QA-01** | `375px` EN/TE/HI UI + TA/KN glyph rendering & >=44px targets | | | Online / Offline | | | |
| **QA-02** | Dim-room (<30 lux) Camera QR + Torch + Stop cleanup | | | Online | | | |
| **QA-03** | Fail-closed QR matrix (expired >15m, tampered, cross-tenant, redeemed) | | | Online / Offline | | | |
| **QA-04** | Airplane-mode `atithiops-offline-queue` persistence, dedupe & reconnect replay | | | Airplane -> 4G | | | |
| **QA-05** | >15m Outage escalated to Supervised Recovery (`Maker != Checker`) | | | Airplane -> 4G | | | |
| **QA-06** | Notification bell unread/read persistence + offline honest notice + quiet-hours check | | | 4G / Airplane | | | |
| **QA-07** | Cold boot (`<= 2.5s` LCP), JS heap (`<= 80 MB`), zero orphan camera track | | | Slow 4G | | | |
| **QA-08** | `₹0` worker fee, Direct Bank DBT only, zero worker wallet copy | | | Online | | | |
| **QA-09** | Zero raw PII/tokens in screenshots, DevTools, `adb logcat`, and clipboard | | | Online / Offline | | | |
