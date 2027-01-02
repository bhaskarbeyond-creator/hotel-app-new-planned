# Worker App Offline Resilience Test Matrix

WORKER_APP_OFFLINE_RESILIENCE_TEST_MATRIX.md)

Status: NOT_EXECUTED (PENDING_PHYSICAL_ANDROID_FIELD_QA)
Target Pilot & Build: Visakhapatnam Hospitality Pilot — Branch tip 75a6d31 (32/32 wired WORKER scope, generateSW 178 precache entries, en/te/hi/ta/kn, ₹0 worker fee, direct bank DBT only, zero worker wallet)
Codebase Verification Baseline: Invariants, IndexedDB queue (atithiops-offline-queue v3), QR v3 cryptographic verification, and Workbox generateSW rules below were verified directly in origin/main (5e29188). Target-branch additions on 75a6d31 not present in origin/main (178 exact precache entries, 32/32 wired WORKER destinations vs 9/48, ta/kn i18n bundles, and any explicit mid-shift SW update prompt override vs registerType: 'autoUpdate' in vite.config.ts:14) are flagged UNVERIFIED_ON_75A6D31_DELTA and MUST be verified against the 75a6d31 built dist/ bundle before sign-off.

1. Test Environment, Hardware & Architecture Preconditions
1.1 Physical Android Device & Network Matrix
Tier	Target Hardware / OS Profile	Network Simulation / Real Location	Preconditions
Tier-A (Budget Banquet Worker Phone)	2–3 GB RAM Android 10–12 (WebView / Chrome Mobile), 360x800 / 375x812 CSS px	Real hotel basement / service stairwell + Chrome DevTools / Network Link Conditioner (Slow 2G 50 kbps, 3G 400 kbps, packet drop -> Offline)	Installed PWA (display: standalone, vite-plugin-pwa generateSW) over HTTPS (__Host-ao_session cookie requires HTTPS)
Tier-B (Mid-Range Supervisor / Agency Phone)	4–6 GB RAM Android 13–15, dual-SIM handoff (Wi-Fi -> weak 4G -> offline)	Transition between basement service elevator (0 bars) and lobby (4G)	Torch/flash capable rear camera for low-light service-gate QR scan (QrCameraScannerPanel.tsx)
1.2 Non-Negotiable Architecture Invariants Verified Under Failure

SW Cache Boundary (vite.config.ts:50-65): navigateFallbackDenylist: [/^\/api\//] and runtimeCaching: []. Service Worker caches static app shell assets ONLY (globs exclude recharts, leaflet, zipPackager, sqlSchema, PendingDestinationBlueprint, pendingPublicCopy). Zero /api/* JSON responses or worker PII may ever be served from SW cache.

Owner-Scoped IndexedDB Queue (src/domain/offlineActionQueue.ts): DB 'atithiops-offline-queue' (v3), object store 'actions', key idempotencyKey, index 'by-owner' ([userId, tenantId]). Enqueues strictly 8-segment v3 gate tokens (MAX_QR_TTL_MS = 15m, MAX_OFFLINE_QUEUE_PER_OWNER = 100). Enqueuing offline NEVER shows "Verified" / server-confirmed attendance (myShift.offlineSaved, qrScan.offlineNote).

Auth Preservation on Bad QR (src/domain/productApiClient.ts:586-603): shouldClearSessionFor401(401, 'INVALID_QR_TOKEN' | 'QR_ALREADY_USED' | ...) is false — queued QR errors MUST NEVER sign the worker out or destroy unsynced queue items. Only genuine session expiry/revocation (SESSION_IDLE_TIMEOUT, SESSION_EXPIRED, TOKEN_REVOKED, 403 CSRF_INVALID) triggers draft-preserving re-auth while keeping the item queued until the rightful owner signs back in.

Financial & Safety Honesty: ₹0 worker fee (workerFeePaise = 0, ZeroFeeTrustShield visible offline & online), direct bank DBT only (zero wallet balance UI), persistent tel:112 SOS button + 12,000 ms bounded timeout (sos-retry-same-key-btn) when network drops mid-SOS.

2. Field Resilience Test Matrix (OFFLINE-01 through OFFLINE-14)
2.1 Flaky 2G/3G Hotel Basements & Network Transitions
ID	Scenario & Exact Steps	Expected App, API & IndexedDB Behavior	Mandatory Pass Evidence	Result
OFFLINE-01	Cold PWA Boot in Zero-Signal Basement: Open installed PWA in Airplane Mode inside service basement; test all active WORKER tabs (My Shift + wired off-dock views) across en/te/hi/ta/kn.	Shell loads 100% from generateSW precache (178 entries on 75a6d31, UNVERIFIED_ON_75A6D31_DELTA). OfflineBanner displays honestly. Zero TypeError/white screen, zero synthetic shift/payout rows, ZeroFeeTrustShield (₹0 fee) & tel:112 remain visible and clickable (>=44px).	Video + DevTools Application -> Service Workers + 0 uncaught pageerrors	NOT_EXECUTED
OFFLINE-02	Flaky 2G/3G Hang Mid-Request (15s+ Stall -> Timeout): Throttle to Slow 2G / 90% packet loss; tap Emergency SOS (POST /api/v1/safety/sos) and shift status refresh.	SOS request aborts cleanly at SAFETY_SOS_REQUEST_TIMEOUT_MS = 12,000 ms (DELIVERY_UNCONFIRMED), renders sos-retry-same-key-btn preserving original idempotencyKey, and highlights persistent tel:112 fallback. Switching network back -> retry succeeds idempotently (200 replayed: true or 201) with 1 DB SOS row.	Video + Network HAR showing <=12s abort + idempotencyKey reuse + tel:112 tap check	NOT_EXECUTED
OFFLINE-03	Basement Low-Light Camera QR + GPS-Denied Fallback (verifyVenueGeofence): Deny GPS/location (no GPS fix in basement); open QrCameraScannerPanel, toggle camera torch/flash, scan CHECK_IN v3 QR (and test manual paste fallback).	App does not crash on GPS failure; VenueGeofenceCard shows text-first guidance ("scan dynamic service-gate QR code"). Torch toggles cleanly without freezing camera preview; closing panel releases MediaStream track (stopCamera(), green camera LED turns off).	Physical video showing camera LED off on Close + screenshot of GPS-denied fallback copy	NOT_EXECUTED
OFFLINE-04	API Bypass Guard on SW Navigation: Attempt direct navigation/fetch to /api/v1/me and /api/wave-s/worker/payout-tracker while offline.	navigateFallbackDenylist: [/^\/api\//] prevents SW from returning index.html for /api/*; fetch rejects cleanly and UI shows offline empty state with zero stale/cached cross-user PII.	Network/SW log proving /api/* never intercepts to 200 index.html	NOT_EXECUTED
2.2 Offline CHECK_IN/CHECK_OUT QR Queue & Single-Use Replay (409 QR_ALREADY_USED)
ID	Scenario & Exact Steps	Expected App, API & IndexedDB Behavior	Mandatory Pass Evidence	Result
OFFLINE-05	Offline CHECK_IN Enqueue + Online Auto/Manual Flush: Issue v3 CHECK_IN QR (<=15m TTL), go offline before worker scans, scan/submit -> return to 4G within <5m and sync.	Offline submit validates v3 structure locally (parseV3GateTokenStructure), stores 1 record in idb 'actions' with status: 'PENDING' and UUID idempotencyKey, shows "Offline — saved on phone (1)" (NEVER "Confirmed"). Online retry sends POST /api/v1/assignments/:id/clock with Idempotency-Key, verifies exact isClockConfirmationMatched(jti, action), deletes idb record, and updates assignment to CHECK_IN.	idb dump before/after sync + HTTP 200 response JSON (clocked: true, jti match)	NOT_EXECUTED
OFFLINE-06	Single-Use jti Replay (409 QR_ALREADY_USED): Scan & enqueue v3 QR offline on Phone A -> redeem same QR online via Phone B (or supervisor desk) -> bring Phone A online and flush queue.	Server returns 409 QR_ALREADY_USED (server/productPgRepository.ts:1774). classifyOfflineRetryError sets idb record status = 'AMBIGUOUS_USED' with message "Already used / verify attendance status on the booking before discarding". Record is NOT silently deleted, session stays logged in (shouldClearSessionFor401 = false), zero duplicate attendance_events row in PG16.	HTTP 409 QR_ALREADY_USED capture + idb screenshot showing AMBIGUOUS_USED	NOT_EXECUTED
OFFLINE-07	Strict CHECK_OUT Sequence Enforcement: Attempt offline enqueue/sync of CHECK_OUT QR before any CHECK_IN exists on assignment.	Online flush receives 409 INVALID_CLOCK_SEQUENCE; queue preserves clear error message instead of faking checkout; booking cannot close until real CHECK_IN -> CHECK_OUT completes.	HTTP 409 INVALID_CLOCK_SEQUENCE capture + UI error screenshot	NOT_EXECUTED
OFFLINE-08	Expired Queued v3 Token (>15m) & Foreign-Token Rejection: Queue a v3 QR offline, wait past expiresAt (5m/15m), then reconnect; also paste a session cookie/JWT/junk string into manual QR field.	Non-v3 strings are rejected before idb insert (parseV3GateTokenStructure). Expired v3 tokens fail cleanly (FAILED_EXPIRED / 401 INVALID_QR_TOKEN 'QR token expired.') without logging the worker out, prompting supervisor to mint a fresh QR.	Screenshot of FAILED_EXPIRED banner + proof invalid text rejected pre-idb	NOT_EXECUTED
OFFLINE-09	Owner Isolation & Queue Purge on Logout / User Switch: Worker A enqueues 1 offline scan -> logs out (or 30m idle session expires and Worker B logs in on same shared phone).	Logging out / switching (userId, tenantId) never exposes or replays Worker A's queued token under Worker B (by-owner index + clearForOwner / owner filter). Re-auth by Worker A within TTL can still reconcile Worker A's item safely.	idb state inspection across Worker A -> Worker B login on same browser profile	NOT_EXECUTED
2.3 Clock Skew Detection (Android System Time Ahead / Behind)
ID	Scenario & Exact Steps	Expected App, API & IndexedDB Behavior	Mandatory Pass Evidence	Result
OFFLINE-10	Phone Clock Skewed Backward (-10 min vs Server IST): Set Android system clock -10 min; scan freshly minted v3 QR (5m TTL) offline, wait 6 min real wall-clock time, then sync online.	Local client may display remaining TTL inaccurately due to skewed device clock, but server clock (nowMs = Date.now() in productApi.ts:4124) is authoritative: server rejects stale token (nowMs >= exp -> 401 INVALID_QR_TOKEN), marks FAILED_EXPIRED, and NEVER trusts device timestamp for attendance.	Server 401 response + device clock screenshot + verification that no attendance row was forged	NOT_EXECUTED
OFFLINE-11	Phone Clock Skewed Forward (+15 min) or Future GPS Timestamp (>30s): Set Android clock +15 min forward; attempt offline enqueue of newly minted 5m QR and GPS check-in.	Client isOfflineRecordExpired(record, Date.now()) flags immediate local expiry (> exp) — verify UI clearly warns "Device clock may be out of sync — check automatic network time or verify with gate supervisor" rather than silently losing scan; server verifyBoundGateQrToken checks nowMs < iat ('QR token issued in the future.') and verifyVenueGeofence rejects ageMs < -30_000.	Device clock screenshot + UI clock-skew warning check (file defect if silent drop occurs)	NOT_EXECUTED
2.4 Service Worker Update, Low-Memory WebView & Battery/Screen-Lock Persistence
ID	Scenario & Exact Steps	Expected App, API & IndexedDB Behavior	Mandatory Pass Evidence	Result
OFFLINE-12	Mid-Shift Service Worker Update (registerType: 'autoUpdate' vs Update Prompt): Keep Worker PWA open on My Shift with 1 pending idb QR scan + open Running Late / SOS note draft; deploy a new dist/ build; trigger SW update check (visibilitychange / reconnect).	Check 75a6d31 delta (UNVERIFIED_ON_75A6D31_DELTA): On origin/main, autoUpdate activates immediately without user confirmation (vite.config.ts:14) — verify whether 75a6d31 presents a non-destructive reload/update prompt mid-shift instead of blowing away unsaved React form state or interrupting camera scan! In all cases, idb 'atithiops-offline-queue' and __Host-ao_session cookie survive SW update cleanly with zero stale-chunk ChunkLoadError.	Screen recording across dist/ v1 -> v2 deploy showing idb count preserved & 0 broken lazy chunks	NOT_EXECUTED
OFFLINE-13	Low-Memory Android WebView / Background Tab Kill (2 GB RAM Stress): Open PWA, capture 1 offline CHECK_IN QR in idb, open camera scanner once, then switch to 4–5 heavy apps (Maps, YouTube, WhatsApp) to force Android OS process kill of Chrome/PWA WebView; tap PWA icon again (display: standalone).	Cold-restarted PWA restores authenticated session (if within 30m idle / 8h max TTL; else shows clean SESSION_IDLE_TIMEOUT re-auth banner without wiping owner's unexpired idb scan), displays accurate pendingOfflineCount, and flushes cleanly once online. Zero infinite spinner or stuck camera lock.	Android adb logcat / screen recording of cold WebView relaunch + idb count intact	NOT_EXECUTED
OFFLINE-14	Mid-Scan Screen Lock, Battery Saver & Doze Mode (15–30 min): Start QrCameraScannerPanel (camera active), press hardware Power button to lock screen for 5 min (then test 20 min Doze with Battery Saver ON); unlock screen in en/te/hi/ta/kn.	On visibilitychange / screen lock, camera gracefully pauses/stops without crashing WebView or draining battery; unlocking either recovers camera cleanly or offers 1-tap Start Camera + manual fallback (>=44px). idb queue survives 20 min Doze intact; after 30 min inactivity, server returns SESSION_IDLE_TIMEOUT (formatReauthBannerMessage) prompting re-login while preserving drafts/offline awareness.	Battery/lock screen recording + unlock recovery + idle-reauth verification	NOT_EXECUTED
3. Pass / Fail Criteria & Required Evidence Artifacts
3.1 Gate Thresholds

Automatic FAIL (Launch Blocker — P0):

Any fake server "Confirmed" attendance status while offline or when jti confirmation mismatches (isClockConfirmationMatched === false).

Any duplicate attendance clock-in (409 QR_ALREADY_USED fails to block replay) or silent deletion of AMBIGUOUS_USED item.

Any /api/* user PII/payout response cached in SW (workbox cache hit on /api/*), OR cross-worker idb leak on shared device.

Worker logged out on QR error (shouldClearSessionFor401 violated), OR workerFeePaise != 0 / wallet UI appears anywhere, OR tel:112 SOS fallback unreachable offline.

Major (P1 — Fix Before Day-1 Gate):

Mid-shift SW autoUpdate silently reloads tab and wipes open form/camera state without an update prompt/guard.

Device clock skew (+15m) causes silent queue discard with no clear user notice (OFFLINE-11).

QrCameraScannerPanel leaves hardware camera stream/flashlight locked after screen lock or Close tap.

te/hi/ta/kn offline/error banners clip or fail >=44px tap targets at 360px–375px width.

3.2 Mandatory Evidence Bundle Per Run

For each release candidate (75a6d31+), attach all 5 artifacts to the QA sign-off folder (Status: PENDING_FIELD_EXECUTION):

sw-precache-audit.json: Built dist/sw.js precache URL count (178 expected on 75a6d31), confirming 0 /api/* entries and 0 recharts/leaflet precache leaks.

idb-replay-traces.json: DevTools/Playwright export of atithiops-offline-queue (PENDING -> AMBIGUOUS_USED / FAILED_EXPIRED / deleted on 200 jti match) across OFFLINE-05–OFFLINE-09.

android-screen-recordings/: MP4 captures on physical Tier-A (<=3 GB RAM) and Tier-B Android devices covering basement OFFLINE-01–OFFLINE-03, clock-skew OFFLINE-10–OFFLINE-11, and process-kill/lock OFFLINE-12–OFFLINE-14.

network-har-logs/: Sanitized HAR traces (cookies/secrets scrubbed) proving 12s SOS timeout + idempotencyKey reuse, 409 QR_ALREADY_USED, 409 INVALID_CLOCK_SEQUENCE, and SESSION_IDLE_TIMEOUT preservation.

locale-mobile-screenshots/: 375px offline/SOS/QR screenshots across en, te, hi, ta, kn.

4. Field QA Sign-Off Table (Status: NOT_EXECUTED)
Verification Scope	Tester Name & Device Model	Commit SHA	Precache Count (dist/sw.js)	Cases Passed (14/14 Req)	Blocking Defects	Status
Android Tier-A (<=3GB RAM, Basement 2G/Offline)	TBD_FIELD_QA	75a6d31 (target)	TBD (178 exp.)	0 / 14	—	NOT_EXECUTED
Android Tier-B (Camera Torch + Lock + Low-Mem Kill)	TBD_FIELD_QA	75a6d31 (target)	TBD (178 exp.)	0 / 14	—	NOT_EXECUTED
Multi-Locale te/hi/ta/kn Offline Copy Check	TBD_NATIVE_QA	75a6d31 (target)	—	0 / 14	ta/kn unverified in origin/main	PENDING_NATIVE_QA_SIGN_OFF
Engineering / Pilot Ops Release Sign-Off	TBD_PILOT_OPS	75a6d31 (target)	—	0 / 14	—	NOT_EXECUTED
