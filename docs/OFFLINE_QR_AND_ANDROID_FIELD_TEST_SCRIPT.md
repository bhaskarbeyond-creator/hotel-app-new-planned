> **⚠️ STALE BASELINE CAVEAT (origin/main `5e29188`):** Generated read-only from Google AI Studio `/apps/`, which reads stale `origin/main` (`5e29188`), NOT active integration branch `audit/v4-isolated-slices`. Verify exact paths, routes, and DB tables against `audit/v4-isolated-slices` before editing code. External sign-offs and `ta/kn` native QA remain `PENDING_PROVISION` / `PENDING_NATIVE_QA`.

# Offline QR & Physical Android 10–14 Field Test Script (2GB–4GB RAM)

> **IMPORTANT BRANCH CAVEAT:** This audit inspects `origin/main` (`5e29188`), **NOT** `audit/v4-isolated-slices` (`1f3e5a9`). All file paths, line numbers, error codes, IndexedDB constants, i18n coverage, and session timers cited in this field QA runbook are grounded in `origin/main` (`5e29188`). No application source code was modified and no runtime device tests were executed.

---

## 1. Pre-Flight Device Matrix & Known Repo Readiness Gaps (`origin/main` `5e29188`)

### Target Hardware & Network Matrix
| Slot | Device Tier | OS / WebView | RAM | Display Width | Network Profiles Tested |
|---|---|---|---|---|---|
| **D1** | Budget Entry (Android Go / Redmi A-series / Moto E) | Android 10/11, Chrome 110+ | **2 GB RAM** | `360x800` (`mdpi`/`hdpi`) | Basement Offline (Airplane), Flaky 3G ("Lie-Fi" 400ms RTT / 400kbps) |
| **D2** | Mid-Budget Banquet Standard (Redmi / Samsung M / Realme) | Android 12/13, Chrome 120+ | **3 GB RAM** | `360x800` / `393x851` | Handoff: 4G -> Basement Offline -> Weak 3G -> 4G |
| **D3** | Modern Android Baseline | Android 14, Chrome Latest | **4 GB RAM** | `412x915` (Large Font +130%) | Normal 4G + Background OS Doze Sleep (30m+) |

### Verified Codebase Constraints & Blocking Field Gaps on `origin/main`
1. **Tamil (`ta`) & Kannada (`kn`) i18n Gap:** `src/i18n/index.tsx:9-21` ONLY registers `en`, `te` (Telugu), and `hi` (Hindi); `ui-kit/tokens/web.css:47` ONLY lists `Inter, "Noto Sans Telugu", "Noto Sans Devanagari"`. **No `ta.ts` or `kn.ts` translation files exist yet.** Tamil/Kannada field tests must verify whether fallback strings render legibly or fail pilot localization gates for Chennai/Bengaluru.
2. **Biometric / WebAuthn Absence:** Zero Android BiometricPrompt / WebAuthn / Passkey login exists on `origin/main` (`5e29188`). Auth uses `__Host-ao_session` cookies (`server/cookieSession.ts:18-22`) with `15m` Admin / `30m` standard sliding idle timeout and `8h` hard ceiling, plus `ADMIN` TOTP step-up (`STEP_UP_TTL_SEC = 300`, `server/adminMfa.ts:21`).
3. **6-Character Paper Backup Code Gap:** `OfflineQrTokenCard.tsx:33-41,218-223` displays a derived 6-char code (`XXX-XXX`), whereas `QrCameraScannerPanel.tsx:284-307` manual fallback submits a full 8-segment `v3` token to `POST /api/v1/assignments/:id/clock` (`server/productApi.ts:4060-4086`). Operators must verify full `v3` copy/paste fallback when printed QR is unreadable.
4. **HTTPS Camera Requirement:** `navigator.mediaDevices.getUserMedia` (used by `qr-scanner` in `QrCameraScannerPanel.tsx:82-103`) requires HTTPS (or `localhost`). Never run field camera QA over plain `http://` LAN IPs.

---

## 2. Step-by-Step Field QA Protocol

### Suite A: Cold Boot, Memory Pressure & 2GB–4GB RAM Stability (Device D1, D2, D3)

| Step | Action on Physical Android Device | Repo Anchor (`origin/main`) | Expected Behaviour & Telemetry Threshold | Pass / Fail |
|---|---|---|---|---|
| **A1** | Force-close Chrome, clear site cache (keep OS apps running to mimic low free RAM), open staging HTTPS URL over **Slow 3G** (`400ms RTT`). | `index.html:1-31`, `src/components/QrCameraScannerPanel.tsx:2-4` | Initial login shell loads without importing `qr-scanner`, `qrcode.react`, or `leaflet`. TTI `<= 6.0s` on 3G; zero OOM tab crashes. | ☐ Pass / ☐ Fail |
| **A2** | Sign in as `WORKER`, open `worker.shift.today` (`WorkerMyShiftPanel`), tap **Scan Check-In QR** (`data-testid="myshift-scan-qr-cta"`). | `src/components/WorkerMyShiftPanel.tsx:252-260`, `src/components/QrCameraScannerPanel.tsx:82-113` | Lazy chunk loads cleanly; rear camera (`preferredCamera: 'environment'`) opens within `<= 2.5s`; `<video muted playsInline>` renders smoothly without freezing UI. | ☐ Pass / ☐ Fail |
| **A3** | Tap **Start Camera** and immediately tap **Close** (`qrScan.closeBtn`) or press Android Back **< 300ms** later before camera preview renders; repeat **5x** rapidly. | `src/components/QrCameraScannerPanel.tsx:54-135` | `startupGenRef` (`L55-111`) aborts stale async startup and destroys `MediaStream` tracks. Android green camera privacy indicator dot disappears within `<= 1s`; zero orphaned camera lock. | ☐ Pass / ☐ Fail |
| **A4** | Background Chrome to Android home screen, open 3 heavy apps (WhatsApp, Camera, Maps) to trigger low-memory trim on **2GB D1**, then switch back to Chrome. | `src/domain/offlineActionQueue.ts:354-449`, `src/views/ProductShellView.tsx:586-587` | If Android killed the Chrome renderer tab, reload restores authenticated session cookie (if `< 30m`) and hydrates queued scans from IndexedDB `atithiops-offline-queue` (`DB_VERSION = 3`). | ☐ Pass / ☐ Fail |

---

### Suite B: QR Glare, Basement Low-Light & Hardware Fallback (Printed Matte + Supervisor Screen)

| Step | Action in Physical Banquet Hall / Basement | Repo Anchor (`origin/main`) | Expected Behaviour & Assertion | Pass / Fail |
|---|---|---|---|---|
| **B1** | **Optimal Baseline:** Supervisor opens Booking Detail -> mints `CHECK_IN` QR (`POST /api/v1/assignments/:id/gate-token`); worker scans `OfflineQrTokenCard` (`220x220` SVG, `marginSize=4`, `level="M"`) at 20–30 cm. | `src/components/OfflineQrTokenCard.tsx:197-209`, `server/productApi.ts:3969-4047` | Single scan populates `lastScanned`, stops camera, shows green local confirmation banner (`qrScan.capturedLocal`). Submitting online hits `200 OK` with exact `jti` + `CHECK_IN` match (`ProductShellView.tsx:1580-1610`). | ☐ Pass / ☐ Fail |
| **B2** | **Specular Screen Glare (100% Brightness / Overhead Halogen):** Tilt supervisor phone under banquet spotlight so white glare crosses 20% of the QR quiet zone; scan from D1 (2MP/5MP budget camera). | `src/components/OfflineQrTokenCard.tsx:197-206`, `src/components/QrCameraScannerPanel.tsx:96-100` | Either `qr-scanner` decodes despite glare via `level="M"` + `marginSize=4`, OR worker tilts 15° / uses printed matte card without scanner hanging/crashing. Record time-to-decode (`target <= 4s`). | ☐ Pass / ☐ Fail |
| **B3** | **Basement Low-Light (< 5 lux):** Enter unlit service corridor / basement service lift lobby. Open camera scanner and tap **Torch On** (`qrScan.torchOn`). | `src/components/QrCameraScannerPanel.tsx:114-149,236-250` | On devices supporting `scanner.hasFlash()`, button `Torch On` illuminates LED flash and toggles to `Torch Off`. If D1 budget hardware lacks torch API or throws, app catches cleanly, hides torch button (`hasFlash = false`), and never crashes. | ☐ Pass / ☐ Fail |
| **B4** | **Camera Permission Denied / Broken Lens Fallback:** Deny Android Camera permission in Site Settings, reload, tap **Start Camera**, then paste supervisor's signed `v3` token into `#qr-manual-token-<assignmentId>`. | `src/components/QrCameraScannerPanel.tsx:129-134,268-307` | Honest red `role="alert"` displays `cameraErrorDefault`; manual paste input (`min-h-11`, 44px touch height) submits signed `v3` token cleanly. | ☐ Pass / ☐ Fail |
| **B5** | **Clipboard Copy Guard (On Non-Clipboard / Restricted WebView):** On supervisor phone, test **Copy** button on `OfflineQrTokenCard` under normal HTTPS vs blocked clipboard permission. | `src/components/OfflineQrTokenCard.tsx:77-90,123-134,242-250` | When `navigator.clipboard.writeText` fails, `copyState` transitions to `'failed'` and shows honest alert with readable `XXX-XXX` code — never fakes green check. | ☐ Pass / ☐ Fail |
| **B6** | **Re-scan Consumed / Expired QR:** Attempt to scan a QR whose status already flipped to `REDEEMED` or `EXPIRED` on supervisor screen. | `src/components/OfflineQrTokenCard.tsx:173-186`, `server/productApi.ts:4084-4095` | Supervisor card hides `QRCodeSVG` when `REDEEMED`/`EXPIRED`. If previously photographed QR is re-scanned online, server rejects (`409`/`401`), never double-recording attendance. | ☐ Pass / ☐ Fail |

---

### Suite C: 3G / Basement Offline Queue Replay, Cap & Clock-Skew Escalation

| Step | Action / Condition | Repo Anchor (`origin/main`) | Expected Queue State & Assertion | Pass / Fail |
|---|---|---|---|---|
| **C1** | **Genuine Offline Enqueue (Airplane Mode):** Enable Airplane Mode in basement (`online === false`), scan/submit valid `v3` `CHECK_IN` QR. | `src/views/ProductShellView.tsx:1534-1548`, `src/domain/offlineActionQueue.ts:376-449` | Toast states: *"Queued CHECK_IN locally as Pending verification ... Not confirmed by server."* Item appears in `#live-offline-queue-section` with `status: 'PENDING'` and server attendance remains unconfirmed. | ☐ Pass / ☐ Fail |
| **C2** | **Non-v3 Token Rejection:** Paste a 3-segment JWT, 2-segment session token, or arbitrary 6-char text offline and submit. | `src/domain/offlineActionQueue.ts:127-146,382-385` | Rejected before IndexedDB write with `OFFLINE_QUEUE_ERROR` (*"Only 8-segment v3 gate QR tokens are accepted"*). Zero raw session tokens persisted in IndexedDB. | ☐ Pass / ☐ Fail |
| **C3** | **Slow 3G Replay & Duplicate-Tap Idempotency:** Exit Airplane Mode onto **throttled 3G** (`400ms RTT`). Tap **Retry Online** on `#live-offline-queue-section` twice rapidly (or simulate response drop after server commit). | `src/views/ProductShellView.tsx:1619-1719`, `src/domain/offlineActionQueue.ts:547-564` | Request sends exact stored `Idempotency-Key` header (`L1631`). Only after exact `jti` + `action` match (`L1682`) does `markSynced()` delete the record from IndexedDB (`L1713`); otherwise ambiguous replay marks `AMBIGUOUS_USED` (*"Already used / verify attendance status"*, `L1647-1658`). | ☐ Pass / ☐ Fail |
| **C4** | **"Lie-Fi" Stalled Socket Test:** Enable weak 1-bar 3G where `navigator.onLine === true` but packets drop (`>15s` hang), then submit scan. | `src/views/ProductShellView.tsx:1559-1571` | Verify whether fetch aborts/errors cleanly and allows user to switch to Airplane Mode / offline queue without showing false success. *(Note any UI spin > 15s as UX friction defect).* | ☐ Pass / ☐ Fail |
| **C5** | **15-Minute Outage Expiry (`> 15m`):** Mint `v3` QR (max `MAX_V3_TOKEN_TTL_MS = 15 * 60 * 1000`, `L33`), enqueue offline, keep Airplane Mode ON for **16 minutes**, then reconnect and inspect queue / tap **Retry Online**. | `src/domain/offlineActionQueue.ts:33,238-248,487-502`, `src/views/ProductShellView.tsx:1661-1673,2971-2995` | Item moves to **Expired / Rejected Queued Items** (`listExpiredForOwner`) or server returns `401 INVALID_QR_TOKEN`, marking `FAILED_EXPIRED`. Operator must **Discard** and escalate to **Supervised Offline Recovery**. | ☐ Pass / ☐ Fail |
| **C6** | **Device Clock Skew (`+20 min` & `-20 min`):** Set Android system time manually `+20m` forward (and retry at `-20m` back) against server UTC, mint & scan online and offline. | `server/productApi.ts:4075-4086`, `src/domain/geoLocation.ts:313-314`, `src/domain/offlineActionQueue.ts:281-296` | Server checks `nowMs < iat` (*"QR token issued in the future"*) and `nowMs >= exp` (*"QR token expired"*) strictly against server `Date.now()`. Verify client `listPendingForOwner` warnings if local device clock suppresses valid token prematurely. | ☐ Pass / ☐ Fail |
| **C7** | **Per-Owner Cap (`100`) & Logout Purge (Shared Android Device):** Seed/enqueue 100 items for Worker A, attempt 101st; then tap **Sign Out** and sign in as Worker B on same phone. | `src/domain/offlineActionQueue.ts:31,439-444,581-593`, `src/views/ProductShellView.tsx:1297` | 101st throws cap error (*"Offline queue limit reached (100 pending actions...)"*). Worker A logout awaits `clearForOwner`; Worker B sees `0` items from Worker A in `#live-offline-queue-section` and DevTools -> Application -> IndexedDB. | ☐ Pass / ☐ Fail |

---

### Suite D: Multilingual Scripts (`te`, `hi`, `ta`, `kn`) & 360px Font Overflow QA

> **Note:** On `origin/main` (`5e29188`), **Telugu (`te`)** and **Hindi (`hi`)** dictionaries exist (`src/i18n/te.ts`, `src/i18n/hi.ts`). **Tamil (`ta`)** and **Kannada (`kn`)** are **NOT implemented** (`SupportedLang = 'en' | 'te' | 'hi'`, `src/i18n/index.tsx:9`). Tests D4–D5 verify fallback resilience today and mark `ta`/`kn` pilot launches as **NO-GO** until dictionaries + fonts land.

| Step | Language / Viewport Condition | Repo Anchor (`origin/main`) | Visual & Functional Checks (360×800 Viewport, System Font Scaling 100% & 130%) | Pass / Fail |
|---|---|---|---|---|
| **D1** | **Telugu (`te` / `తె`) — Android 10–14 System Fallback:** Switch language pill to `తె`, set Android Accessibility Display Font Size = **Large (130%)**, inspect `WorkerMyShiftPanel`, `QrCameraScannerPanel`, `OfflineQrTokenCard`, and `Pending Offline Actions`. | `src/i18n/te.ts:219-247,334-346`, `ui-kit/tokens/web.css:47-50`, `src/components/QrCameraScannerPanel.tsx:204-251,300-306` | Verify Telugu conjuncts/vowels (ఒత్తులు/గుణింతాలు, e.g., `కెమెరా స్కాన్ ప్రారంభించు`, `క్యూ చేయండి (Pending verification)`) do **NOT** clip vertically at `line-height: 1.6`, buttons retain `min-h-11` (44px) without overflowing `360px` width horizontally (`scrollWidth <= clientWidth`), and `StatusPill` badges stay readable. | ☐ Pass / ☐ Fail |
| **D2** | **Hindi (`hi` / `हि`) — Android 10–14 Devanagari Matra Check:** Switch language pill to `हि` at 130% OS font scale; inspect same QR, Geofence fallback, and Worker Trust tabs. | `src/i18n/hi.ts`, `ui-kit/tokens/web.css:47,51` | Verify upper/lower Devanagari matras (इ/ई/उ/ऊ/अनुस्वार) do not clip against button borders or tab strip (`.no-scrollbar`, `src/index.css:41-47`), and long offline toast/alert text wraps cleanly. | ☐ Pass / ☐ Fail |
| **D3** | **Offline Text-First Geofence Fallback (`te` & `hi`):** Disable GPS permission in Android Quick Settings while inside basement and open geofence proximity readout. | `src/domain/geofence.ts:133-162`, `src/i18n/te.ts:239-247` | Displays honest `UNKNOWN` (`తెలియదు` / `GPS సిగ్నల్ లేదు`), never fabricates `INSIDE`, and wraps distance text cleanly on `360px` screen. | ☐ Pass / ☐ Fail |
| **D4** | **Tamil (`ta`) & Kannada (`kn`) Readiness Gate (Missing Dictionaries):** Attempt to select `ta` / `kn` in header switcher & Worker Locale onboarding (`W-00`). | `src/i18n/index.tsx:9-21`, `db/migrations/014_v14_66_wave_o_onboarding.sql:87` | **EXPECTED GAP ON `origin/main`:** Header switcher shows only `EN / తె / हि`; DB `user_locale_preferences` restricts `locale IN ('en','te','hi')`. Mark **BLOCKED FOR TN/KA PILOTS** until `ta.ts`, `kn.ts`, and `Noto Sans Tamil` / `Noto Sans Kannada` CSS stacks are added. | ☐ Gap Confirmed |
| **D5** | **OS-Missing Font Check (Android Go Custom ROMs):** Inspect Telugu/Hindi rendering on D1 (Android 10 Go) for tofu boxes (`□□□`) or missing glyphs inside `QRCodeSVG` alt labels, `StatusBadge`, and `₹0` rupee symbol (`U+20B9`). | `index.html:1-31`, `ui-kit/tokens/web.css:47` | Zero `□` tofu glyphs for Telugu/Hindi/₹ (`₹0`). Because `index.html` has no bundled/CDN WOFF2 webfont, record device OS font fallback result on Android 10 Go. | ☐ Pass / ☐ Fail |

---

### Suite E: Biometric Scope, OS Screen-Lock, Session Expiry & Offline Retention

| Step | Action / Condition | Repo Anchor (`origin/main`) | Expected Behaviour & Security Assertion | Pass / Fail |
|---|---|---|---|---|
| **E1** | **Biometric Login Reality Check:** Inspect login screen (`/login`) and `ADMIN` MFA panel on Android 12–14 with enrolled fingerprint/face unlock. | `server/productApi.ts:2901-3333`, `server/adminMfa.ts:21-22` | Confirm zero native WebAuthn/BiometricPrompt integration on `origin/main` (`5e29188`); `WORKER`/`BUYER`/`AGENCY` sign in with credentials and `ADMIN` uses TOTP/recovery codes. (Any OS password-manager autofill must not break React controlled inputs). | ☐ Pass / ☐ Fail |
| **E2** | **Session Idle Countdown Modal & Android Doze Resume:** Wait until `sessionSecondsRemaining < 120` (or shorten test TTL in staging env: standard 30m / admin 15m); lock Android screen for **3 minutes** mid-countdown, then unlock. | `server/cookieSession.ts:20-22`, `src/views/ProductShellView.tsx:4887-4950` | Upon unlock, countdown modal `[data-testid="idle-timeout-modal"]` immediately reflects true wall-clock remaining seconds (not frozen JS timer). Tapping **Refresh Timer** triggers session check; tapping **Sign In Again** navigates to `/login` with `preserveDraft: true`. | ☐ Pass / ☐ Fail |
| **E3** | **8-Hour Hard Absolute Session Ceiling:** Maintain active shift beyond 8h (`ABSOLUTE_SESSION_LIFETIME_SEC = 28800`, `server/cookieSession.ts:22`) and attempt QR clock-in. | `server/cookieSession.ts:22,34`, `server/productApi.ts:1301` | Server rejects with `401` (`ABSOLUTE_EXPIRED`); **if offline scan was queued before expiry**, `classifyOfflineRetryError` classifies `AUTH_REQUIRED` (`ProductShellView.tsx:1640-1645`) and **preserves the pending queue item** in IndexedDB while prompting re-login. | ☐ Pass / ☐ Fail |
| **E4** | **ADMIN 300s MFA Step-Up Expiry Under Field Latency:** As `ADMIN` on 3G mobile, trigger TOTP step-up (`POST /api/v1/auth/mfa/step-up`), wait **305 seconds**, then approve a high-risk action (user status/role/shift-close). | `server/adminMfa.ts:21`, `server/productApi.ts:3333-3420,3587` | Fails closed with `403 STEP_UP_EXPIRED` / `MFA_STEP_UP_REQUIRED`; re-entering TOTP succeeds without double-applying stale step-up grant (`STEP_UP_ALREADY_CONSUMED` if replayed). | ☐ Pass / ☐ Fail |
| **E5** | **Explicit Sign-Out Security Hygiene:** With 1 pending scan in IndexedDB, tap **Sign Out** (`handleLogout`) and inspect Chrome DevTools (via USB ADB `chrome://inspect`). | `src/views/ProductShellView.tsx:1293-1305`, `server/cookieSession.ts:100-103`, `server/productApi.ts:3113-3150` | `__Host-ao_session` cookie cleared (`Max-Age=0`), server session digest revoked, `clearForOwner()` awaited so IndexedDB `atithiops-offline-queue` contains `0` records for that user, and `localStorage` contains zero raw session/QR tokens. | ☐ Pass / ☐ Fail |

---

## 3. Pilot Go / No-Go Sign-Off Sheet (Physical Field QA)

| Gate | Requirement | Evidence Needed | Status |
|---|---|---|---|
| **G1 — Camera & Torch** | Suites A & B pass on Android 10 (2GB) & Android 14 (4GB); camera track stops `< 1s` on close; printed matte QR `<= 4s` decode. | ADB video + device log | ☐ PASS / ☐ FAIL |
| **G2 — Offline Queue & Replay** | Suite C passes across Airplane Mode + 3G; `Idempotency-Key` dedupes retries; `>15m` expired tokens blocked cleanly; logout purges IndexedDB. | ADB IndexedDB screenshot + server logs | ☐ PASS / ☐ FAIL |
| **G3 — Indic Typography (`360px`)** | Suite D1–D3 pass in `te` & `hi` at 130% OS font scale with zero overflow or clipped matras. (**TN/KA blocked until `ta`/`kn` added.**) | Device screenshots (`360x800`) | ☐ PASS / ☐ FAIL |
| **G4 — Session & Timeout Hygiene** | Suite E passes across screen lock, 8h cap, 300s Admin MFA step-up, and explicit sign-out cleanup. | Device recording + 401/403 check | ☐ PASS / ☐ FAIL |
