# Offline Queue & QR Security Test Matrix (`origin/main` @ `5e29188`)

> **IMPORTANT BRANCH CAVEAT:** You inspect **`origin/main` (`5e29188`)**, **NOT** **`audit/v4-isolated-slices` (`1f3e5a9`)**. Every file path, line number, schema constraint, error code, and queue invariant cited below is verified directly against `origin/main` (`5e29188`). Where `origin/main` lacks an automated `>15m` outage auto-escalation endpoint or differs from later isolated slices, that gap is stated explicitly.

---

## Executive Summary & Architecture Ground Truth (`origin/main` `5e29188`)

| Surface | Real File(s) on `origin/main` (`5e29188`) | Verified Guarantees & Honest Gaps |
| :--- | :--- | :--- |
| **1. `v3` Gate QR Token Mint & Verify** | `src/domain/geoLocation.ts:102,180-316`, `server/productApi.ts:66-67,3968-4106`, `server/productPgRepository.ts:1643-1809`, `server/index.ts:1525-1615,2020-2069`, `server/pgRepositories.ts:171-218`, `db/migrations/001_atithi_v14.sql:728-758`, `db/migrations/004_v14_29_product_v1.sql:116-183` | 8-segment `v3.<tenantB64u>.<venueB64u>.<assignmentB64u>.<jtiB64u>.<iatMs>.<expMs>.<hmac64Hex>`. HMAC-SHA256 verified **before** base64url decode via `constantTimeEqualHex`. Hard `15m` (`MAX_QR_TTL_MS = 900_000`) ceiling; server-enforced single-use `jti` consumption in both `atithi_product_v1.qr_grants` (`FOR UPDATE` + `consumed_at`) and `atithi_v14.qr_token_redemptions` (`ON CONFLICT DO NOTHING` + immutable triggers). |
| **2. IndexedDB Offline Action Queue** | `src/domain/offlineActionQueue.ts:1-611`, `src/domain/productApiClient.ts:529-678`, `src/views/ProductShellView.tsx:1278-1323,1525-1742,2897-2998`, `src/components/ShellAuthOpsPanel.tsx:7,26` | IndexedDB `atithiops-offline-queue` (`DB_VERSION = 3`, drops legacy v1/v2 stores on upgrade). Compound index `by-owner: ['userId', 'tenantId']`. `enqueue` atomically prunes expired/invalid owner entries, deduplicates same-owner `idempotencyKey`, blocks cross-owner key collision, and enforces `MAX_OFFLINE_QUEUE_PER_OWNER = 100`. `markSynced` deletes synced tokens immediately only after `isClockConfirmationMatched` (`jti` + `action` exact match). `handleLogout` awaits `clearForOwner`. |
| **3. Storage Hygiene (IndexedDB & `localStorage`)** | `src/i18n/index.tsx:23-43`, `src/domain/productApiClient.ts:148-201`, `src/domain/offlineActionQueue.ts:64-100,127-206,376-449`, `src/components/OfflineQrTokenCard.tsx:33-90,116,199` | `localStorage` holds **only** UI language preference (`atithiops.lang` ∈ `'en'|'te'|'hi'`). Session auth uses `HttpOnly` cookie + in-memory `COOKIE_SESSION_MARKER` and in-memory `inMemoryCsrfToken`. IndexedDB rejects 2-segment session tokens & 3-segment JWTs, stores zero Aadhaar/PAN/phone/GPS/HMAC secrets; retains only the server-signed 15m single-use `v3` token while `PENDING` (deleted on sync/expiry/logout). |
| **4. Clock-Skew & `>15m` Outage Escalation** | `src/domain/geoLocation.ts:313-314,375-383`, `server/productApi.ts:59,683-709`, `src/domain/offlineActionQueue.ts:33-47,238-298,487-502`, `src/components/SupervisorSignOffPad.tsx:1-148`, `server/wavePApi.ts:981-1188`, `server/schedulingApi.ts:975-1120`, `server/unifiedApprovalsApi.ts:1-85` | `verifyBoundGateQrToken` grants **0 ms** client clock-skew leeway (`nowMs < iat` or `nowMs >= exp` fails closed). GPS `verifyVenueGeofence` allows **`30_000 ms`** future reading skew (`ageMs < -30_000`) and `5m` staleness. Auth `iat` skew is `60s`. **Observed Gap (`origin/main` `5e29188`):** After `>15m` outage, queued scans move to `FAILED_EXPIRED` / `"cannot be synced — discard and mint fresh QR"`. There is **no dedicated automatic `>15m` outage -> `OFFLINE_RECOVERY` endpoint** on `origin/main`; manual recovery relies on paper backup codes (`OfflineQrTokenCard.tsx:33-41`) + `SupervisorSignOffPad` + `booking_corrections` / `unified_approvals` (`Maker != Checker` + 5m MFA step-up). |
| **5. Geofence Honesty & `CHECK_IN -> CHECK_OUT` Lock** | `src/domain/geofence.ts:54,122-200`, `src/domain/geoLocation.ts:319-428`, `src/components/VenueGeofenceCard.tsx:1-153`, `server/productApi.ts:2075-2160,4049-4106`, `server/productPgRepository.ts:1654-1809`, `db/migrations/004_v14_29_product_v1.sql:116-183` | `evaluateGeofenceProximity` never fabricates `INSIDE`: missing worker or missing/`<=0`/non-finite accuracy → `UNKNOWN`; `accuracy > 150m` → `LOW_ACCURACY`; two-sided interval check returns `INSIDE` iff `d + acc <= r`, `UNCERTAIN` iff `d - acc <= r`, else `OUTSIDE`. `VenueGeofenceCard` renders venue-pin-only (zero worker GPS). `consumeQrGrantAndClock` locks `bookings -> assignments -> qr_grants` (`P1-02`), enforces `CHECK_IN` (`ACCEPTED` required) strictly before `CHECK_OUT` (`409 INVALID_CLOCK_SEQUENCE`), and relies on DB `UNIQUE (tenant_id, assignment_id, event_type)` + `UNIQUE (tenant_id, qr_jti)`. |

---

## 1. Gate QR Token Structure (`v3` 8-Segment), HMAC, 15-Minute Expiry, Tenant/Venue/Assignment Binding & `jti` Replay

| Case ID | File:Line | Input | Expected Status | Queue State | Assertion |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **QR-01** | `src/domain/geoLocation.ts:193-241` | Mint `v3` token with `ttlMs = 300_000` (default `DEFAULT_QR_TTL_MS`), UUID `tenantId` (mixed case), `venueId`, `assignmentId`, `jti` | `200 OK` (API `POST /api/v1/assignments/:id/gate-token`) | N/A (minted in React state as `ACTIVE`) | Returned token has exact 8 dot-separated segments starting with `v3`; `tenantId` lowercased; all 4 IDs base64url-encoded without `=`; `sig` is 64-char hex HMAC-SHA256; total length `<= 1024` (`MAX_QR_TOKEN_LENGTH`). |
| **QR-02** | `src/domain/geoLocation.ts:207,221-226`; `server/productApi.ts:66,3985-3995` | `POST /gate-token` with `ttlMs: 900_001` (`> 15m`), `ttlMs: 0`, `ttlMs: -5000`, `ttlMs: 12.5`, or `mintBoundGateQrToken` with oversized `>128B` ID | `400 INVALID_TTL` (server) / `RangeError` (domain helper) | No grant inserted; nothing queued | Rejects any TTL above `MAX_QR_TTL_MS` (`900_000` ms) or non-positive/float integer; prevents minting long-lived QR credentials. |
| **QR-03** | `src/domain/geoLocation.ts:278-284`; `src/domain/offlineActionQueue.ts:140-153`; `server/productApi.ts:4076-4086` | Non-`v3` or malformed tokens: legacy `v2.<venue>.<iat>.<exp>.<sig>`, 7-segment, 9-segment, non-digit `iat`/`exp`, bad hex `sig`, length `> 1024` | `400 INVALID_QR_TOKEN` (if `>1024` / empty) or `401 INVALID_QR_TOKEN` | `enqueue()` throws; nothing persisted to IndexedDB | Both `parseV3GateTokenStructure` and `verifyBoundGateQrToken` fail closed with `'Invalid bound QR token format (v3 tenant-bound required).'`. |
| **QR-04** | `src/domain/geoLocation.ts:285-290`; `src/domain/paymentProvider.ts` (`constantTimeEqualHex`) | Valid `v3` token with 1 flipped hex nibble in `sig` (same length 64) OR valid structure signed with wrong secret OR modified payload segment | `401 INVALID_QR_TOKEN` (`Invalid QR token signature.`) | Marked `FAILED_EXPIRED` on retry (`ProductShellView.tsx:1660-1673`) | HMAC verified **before** `decodeVenueSegment` using constant-time hex comparison; fails closed on zero/empty `secret` (`geoLocation.ts:263`). |
| **QR-05** | `src/domain/geoLocation.ts:313-315`; `server/productApi.ts:2109-2111`; `server/productPgRepository.ts:1745-1747` | Boundary clock check: `nowMs = iat + ttlMs - 1` vs `nowMs = iat + ttlMs` (`nowMs === exp`) | `-1ms`: `200`; `=== exp`: `401 INVALID_QR_TOKEN` (`QR token expired.`) | At `nowMs >= exp`, excluded from `listPendingForOwner`, visible in `listExpiredForOwner` | Strict `>= exp` boundary (`geoLocation.ts:314`, `productPgRepository.ts:1745`); max lifetime `15m` (`exp - iat <= 900_000`) enforced even on forged timestamps. |
| **QR-06** | `src/domain/geoLocation.ts:304-306`; `server/productApi.ts:4076-4086`; `server/index.ts:1553-1564` | Valid HMAC `v3` token minted for `(tenantA, venue1, asg1)` submitted against `tenantB`, `venue2`, or `asg2` | `404 NOT_FOUND` (if cross-tenant assignment UUID absent in caller tenant) or `401 INVALID_QR_TOKEN` (same-tenant wrong `venueId`/`assignmentId`) | Cross-tenant/assignment rejected locally by `validateOfflineActionRecord` (`offlineActionQueue.ts:269-274`) | Cross-tenant/venue/assignment binding enforced cryptographically inside signed payload; `verifyBoundGateQrToken` returns `'QR token tenant/venue/assignment mismatch.'`. |
| **QR-07** | `server/productApi.ts:2103-2105`; `server/productPgRepository.ts:1739-1741` | Token minted with `purpose: 'CHECK_IN'` submitted to `/clock` with `action: 'CHECK_OUT'` (same tenant, venue, assignment, valid HMAC) | `409 QR_PURPOSE_MISMATCH` | Item kept or flagged rejected; never falls back to requested `action` | Purpose bound server-side in `qr_grants.purpose`; `POST /clock` rejects `CHECK_IN` token used for `CHECK_OUT` (`Token is bound to CHECK_IN.`). |
| **QR-08** | `server/productPgRepository.ts:1729-1744,1771-1774`; `server/pgRepositories.ts:171-218`; `db/migrations/001_atithi_v14.sql:728-758` | Concurrent duplicate redemption of the same `jti` (`Promise.all([clock, clock])` or retry of already-consumed QR on `/api/v1/assignments/:id/clock` or `/api/qr/verify` / `/api/qr/redeem`) | First: `200 OK`; Second: `409 QR_ALREADY_USED` (`/clock`) or `409 QR_TOKEN_REPLAYED` / `409 REPLAY_DETECTED` (`/api/qr/*`) | On `409 QR_ALREADY_USED`, `ProductShellView.tsx:1646-1659` transitions record to `AMBIGUOUS_USED` | Single winner via `FOR UPDATE` lock on `qr_grants` (`consumed_at IS NOT NULL -> 409`), PG `UNIQUE (tenant_id, qr_jti)` in `attendance_events`, and `INSERT ... ON CONFLICT DO NOTHING` in `qr_token_redemptions` (`uq_qr_redemptions_jti`). |
| **QR-09** | `db/migrations/001_atithi_v14.sql:743-758`; `src/domain/productApiClient.ts:529-558` | Attempt `UPDATE`/`DELETE`/`TRUNCATE` on `atithi_v14.qr_token_redemptions` OR server returns `200` with mismatched/missing `jti` or `action` | DB raises exception (`append-only`); Client throws `CLOCK_CONFIRMATION_MISMATCH` | Queued record moved to `AMBIGUOUS_USED` (`ProductShellView.tsx:1680-1703`) — NOT deleted | Redemptions cannot be un-redeemed in PG16; UI retains queued item & refuses to mark `REDEEMED` without literal exact `jti ===` & `action ===` confirmation. |

---

## 2. Offline IndexedDB Queue Deduplication, Owner Scoping, `MAX_OFFLINE_QUEUE_PER_OWNER` Cap & Logout Purge

| Case ID | File:Line | Input | Expected Status | Queue State | Assertion |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **IDB-01** | `src/domain/offlineActionQueue.ts:360-370` | Browser opens `atithiops-offline-queue` upgrading from `DB_VERSION` 1 or 2 to `3` | Upgrade succeeds cleanly | Legacy `actions` object store deleted & recreated with `by-status` and `by-owner` (`['userId', 'tenantId']`) indexes | Legacy un-scoped or already-synced v1/v2 records cannot survive schema upgrade (`L363-365`). |
| **IDB-02** | `src/domain/offlineActionQueue.ts:387-407,430-437`; `src/views/ProductShellView.tsx:1534-1548` | Offline scan enqueued twice with the same `(userId, tenantId, idempotencyKey)` | `enqueue()` resolves idempotently returning existing record | Exactly **1** record in IndexedDB (`status: 'PENDING'`) | Same-owner retry with same `idempotencyKey` deduplicates cleanly without creating duplicate queue entries (`L431-436`). |
| **IDB-03** | `src/domain/offlineActionQueue.ts:430-435,347-352` | Owner B (`userB`, `tenantA` or `tenantB`) calls `enqueue()` reusing an `idempotencyKey` already stored by Owner A (`userA`, `tenantA`) | `enqueue()` rejects (`Idempotency key collision across owners is forbidden.`) | Owner A's record intact; Owner B cannot overwrite or read it | `sameOwner` requires exact trimmed `userId` AND lowercased `tenantId` match (`L347-352`); cross-owner overwrite throws inside `readwrite` tx. |
| **IDB-04** | `src/domain/offlineActionQueue.ts:470-485,487-502,504-529,566-579` | User B calls `listPendingForOwner`, `listExpiredForOwner`, `markOutcome`, `markSynced`, or `discard` targeting User A's `idempotencyKey` | Lists return `[]`; mutations return `null` / `false` | Owner A's queue entries remain untouched | `by-owner` index + `sameOwner()` guard enforces strict multi-user shared-device isolation across users & tenants. |
| **IDB-05** | `src/domain/offlineActionQueue.ts:31,416-428,439-444` | Enqueue `100` active non-expired records for Owner A (`MAX_OFFLINE_QUEUE_PER_OWNER = 100`), then attempt `#101` (case 5a: all 100 unexpired; case 5b: 1 of the 100 is already expired) | 5a: Rejects (`Offline queue limit reached (100 pending actions...)`); 5b: Auto-prunes expired entry & succeeds | 5a: `100` active records; 5b: `100` active records (expired deleted atomically) | Cap check and expired-entry eviction execute atomically inside a single IndexedDB `readwrite` transaction (`L416-447`). |
| **IDB-06** | `src/domain/offlineActionQueue.ts:398,403,269-296` | Caller attempts `enqueue()` with spoofed `assignmentId` != token's `assignmentId`, `tenantId` != token's `tenantId`, or an already-expired token (`tokenExpMs <= nowMs`) | Throws validation error before IndexedDB write | `0` records added | `enqueue()` derives `jti` and `expiresAt` strictly from parsed `v3` token (`L398, 403`) and validates owner/assignment binding (`L269-277`). |
| **IDB-07** | `src/domain/offlineActionQueue.ts:547-564`; `src/views/ProductShellView.tsx:1619-1719` | Online retry receives `200 OK` with matching `jti` & `action` -> calls `markSynced(key, owner)` | Server `200 OK`; `markSynced` returns `true` | Record (and its `v3` token string) **immediately deleted** from IndexedDB | Synced QR tokens never linger in IndexedDB (`tx.store.delete(key)` at `L561`). |
| **IDB-08** | `src/views/ProductShellView.tsx:1639-1645`; `src/domain/productApiClient.ts:565-678` | Online retry receives `401 SESSION_IDLE_TIMEOUT` vs `401 INVALID_QR_TOKEN` vs `409 QR_ALREADY_USED` | Session `401` -> `AUTH_REQUIRED`; Bad QR `401` -> `QR_INVALID_OR_EXPIRED`; Used `409` -> `QR_ALREADY_USED` | Session `401`: stays `PENDING`; Bad QR `401`: becomes `FAILED_EXPIRED`; Used `409`: becomes `AMBIGUOUS_USED` | `classifyOfflineRetryError` checks `isQrDomainErrorCode` *before* `status === 401`, so `401 INVALID_QR_TOKEN` never destroys the worker's authenticated session (`L651-654`). |
| **IDB-09** | `src/views/ProductShellView.tsx:1278-1323`; `src/domain/offlineActionQueue.ts:581-593` | Worker logs out via `handleLogout()` while Owner A has 3 `PENDING`/`FAILED_EXPIRED` items and Owner B has 2 items in shared browser IndexedDB | Logout awaits `clearForOwner(OwnerA)` before `clearSession()` | Owner A: `0` items remaining; Owner B: `2` items intact; if IDB throws, `OFFLINE_QUEUE_CLEANUP_FAILED` is surfaced honestly | Guarantees shared-kiosk/shared-phone logout wipes the signing-out user's queued tokens while preserving other owners' records (`L1295-1315`). |

---

## 3. Zero Raw Secrets, PII, or Session Tokens Persisted in IndexedDB or `localStorage`

| Case ID | File:Line | Input | Expected Status | Queue State | Assertion |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **SEC-01** | `src/i18n/index.tsx:23-43`; `src/domain/productApiClient.ts:148-169` | User logs in via `/api/v1/auth/login`, switches language to `te`, refreshes page, inspects `window.localStorage` & `window.sessionStorage` | Auth works via `HttpOnly` cookie; CSRF kept in `inMemoryCsrfToken` closure | N/A | `Object.keys(localStorage)` contains at most `['atithiops.lang']` (`'en'|'te'|'hi'`). Zero session tokens, JWTs, CSRF tokens, Aadhaar, PAN, phone numbers, or GPS coordinates in `localStorage`/`sessionStorage`. |
| **SEC-02** | `src/domain/offlineActionQueue.ts:9,127-161,216-236` | Attempt to `enqueue()` a 2-segment AtithiOps HMAC session token (`payload.sig`), 3-segment JWT (`header.payload.sig`), or Bearer/OTP/password string | `parseV3GateTokenStructure` returns `{ ok: false }`; `enqueue()` throws | `0` records persisted in IndexedDB | Strict 8-segment `v3` positive allowlist blocks accidental persistence of session tokens, JWTs, or auth credentials into IndexedDB. |
| **SEC-03** | `src/domain/offlineActionQueue.ts:64-78,392-407`; `src/components/OfflineQrTokenCard.tsx:16,33-41` | Inspect stored `OfflineActionRecord` fields in IndexedDB while offline (`PENDING`) and after sync/logout | Valid `OfflineActionRecord` | Record contains only `{ idempotencyKey, kind: 'CLOCK_QR', userId, tenantId, assignmentId, jti, action, token, createdAt, expiresAt, status, lastErrorCode, lastErrorMessage }` | **Zero** raw HMAC signing secret (`qrSigningSecret`), zero session bearer/cookie, zero worker Aadhaar/PAN/phone/bank, zero lat/lng GPS coordinates stored in IndexedDB. **Nuance:** `record.token` holds the signed `v3` token string only until synced (`L561`), expired (`L424,539`), or logout (`L589`) — bounded to max 15m TTL & single-use server-side. |
| **SEC-04** | `src/domain/geoLocation.ts:24-31,191-236`; `src/components/VenueGeofenceCard.tsx:7,71-88` | Render `VenueGeofenceCard` and `OfflineQrTokenCard` and inspect DOM, Leaflet layers, and QR SVG payload | Map renders venue pin + radius circle only; QR SVG encodes signed `v3` token (never bare `jti`) | No geolocation persistence in `localStorage` or IDB | Worker GPS pin is never plotted on the venue map (`VenueGeofenceCard.tsx:71`), and KYC note `kyc.noStorageNote` (`src/i18n/en.ts:308`) guarantees KYC docs are never stored in browser storage. |

---

## 4. Device Clock-Skew Tolerance & `>15m` Outage Escalation to Supervised Offline Recovery (`Maker != Checker`)

> **Verified Reality on `origin/main` (`5e29188`):**
> - **Gate QR Verification (`verifyBoundGateQrToken`, `src/domain/geoLocation.ts:313-314`):** Enforces **0 ms client/server clock-skew tolerance** (`params.nowMs < iat` rejects as future-issued; `params.nowMs >= exp` rejects as expired). Both minting and verification happen against server `Date.now()` (`server/productApi.ts:4012,4075`).
> - **GPS Fix Freshness (`verifyVenueGeofence`, `src/domain/geoLocation.ts:375-383`):** Grants a **`30_000 ms` (30-second)** future-timestamp tolerance (`ageMs < -30_000`) to absorb minor handset GPS vs server NTP drift, and a **`300_000 ms` (5-minute)** staleness ceiling (`maxAgeMs`).
> - **Session Auth Token (`server/productApi.ts:59`):** Grants `MAX_IAT_FUTURE_SKEW_SEC = 60` (60s) on session token `iat`.
> - **`>15m` Outage Escalation Gap (`origin/main` `5e29188`):** There is **NO dedicated automatic `>15m` outage escalation API** (such as an `OFFLINE_RECOVERY` approval kind in `server/unifiedApprovalsApi.ts:63-71`) on `origin/main`. Instead, `offlineActionQueue.ts:294-296` + `ProductShellView.tsx:2971-2996` lock out expired scans (`FAILED_EXPIRED`), and recovery uses `OfflineQrTokenCard` paper backup code (`src/components/OfflineQrTokenCard.tsx:33-41`) + `SupervisorSignOffPad` (`src/components/SupervisorSignOffPad.tsx:19-148`) + `booking_corrections` / `unified_approvals` (`server/wavePApi.ts:981-1188`, `server/schedulingApi.ts:975-1120`, `server/unifiedApprovalsApi.ts:1-85`) enforcing **`Maker != Checker`** (`403 SELF_APPROVAL_FORBIDDEN`) and **5-minute MFA step-up**.

| Case ID | File:Line | Input | Expected Status | Queue State | Assertion |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **CLK-01** | `src/domain/geoLocation.ts:313-315`; `server/productApi.ts:4075-4086` | Handset clock behind or ahead of server; server verifies `v3` token at `nowMs = iat - 1` (even 1ms before `iat`) vs `nowMs = exp` | `401 INVALID_QR_TOKEN` (`QR token issued in the future.` / `QR token expired.`) | If client clock is far ahead `nowMs >= tokenExpMs`, client treats as expired (`isOfflineRecordExpired`); server clock is authoritative | Zero clock-skew grace on `v3` tokens (`geoLocation.ts:313-314`); device clock cannot extend the 15-minute `exp` ceiling. |
| **CLK-02** | `src/domain/geoLocation.ts:375-383` | `verifyVenueGeofence` with GPS reading timestamp `+29_000 ms` ahead of `nowMs` vs `+31_000 ms` ahead vs `300_001 ms` old | `+29s`: allowed (if within radius & accuracy); `+31s` or `>5m` old: `{ allowed: false, requiresQrFallback: true }` | N/A | Enforces exact `-30_000 <= ageMs <= 300_000` GPS freshness window; never fabricates GPS pass on drifted handset clocks. |
| **CLK-03** | `src/domain/offlineActionQueue.ts:36,41-47,282-290` | Offline record crafted with device clock `> 366` days in the future (`nowMs + 367d`) or negative timestamp (`-1`) | `validateOfflineActionRecord` returns `{ ok: false }` (`exceeds 366-day sanity horizon`); `enqueue()` throws | Rejected / auto-deleted on `listPending` / `pruneExpired` | Bounded date validator (`isBoundedValidTimestampMs`) stops wildly skewed or forged client clocks from poisoning IndexedDB forever. |
| **CLK-04** | `server/productApi.ts:683-709`; `server/productPgRepository.ts:1677` | Valid unexpired `v3` QR scanned offline during outage, synced after shift window (`>1h` after `endsAt` for `CHECK_IN`, `>4h` after `endsAt` for `CHECK_OUT`, or `< startsAt - 2h` for `CHECK_IN`) | `409 OUTSIDE_ATTENDANCE_WINDOW` | Retry classifies as non-QR-domain `TRANSIENT_OR_OTHER` (remains reviewable/discardable, never marks `clocked: true`) | Server attendance time window guards against stale offline tokens replayed outside the legal shift window. |
| **CLK-05** | `src/domain/offlineActionQueue.ts:294-296,487-502`; `src/views/ProductShellView.tsx:1660-1673,2971-2996`; `src/components/OfflineQrTokenCard.tsx:33-41` | Underground banquet hall outage lasts **`16 minutes` (`>15m`)**; worker goes back online and attempts sync or opens queue recovery UI | Client `isOfflineRecordExpired` returns `true` (`>15m`); if submitted to server, `401 INVALID_QR_TOKEN` (`QR token expired.`) | Listed under `Expired / Rejected Queued Items (cannot be synced — discard and mint fresh QR)`; on retry becomes `FAILED_EXPIRED` | System **never** silently backdates or honors a `>15m` expired QR; worker discards expired scan and escalates with the deterministic 6-char paper backup code (`derivePaperBackupCode`). |
| **CLK-06** | `server/wavePApi.ts:981-1188`; `server/schedulingApi.ts:975-1120`; `server/unifiedApprovalsApi.ts:22-26,63-71`; `src/components/SupervisorSignOffPad.tsx:19-148` | Post-outage supervised recovery via Booking Correction (`booking_corrections`) / Approval Queue + `SupervisorSignOffPad`: Maker submits correction, then **same Maker** attempts `PATCH`/`POST .../decide` `APPROVE` | `403 SELF_APPROVAL_FORBIDDEN` (`Maker cannot approve or reject their own ...`) | Approval queue item stays `SUBMITTED` | Strict `Maker != Checker` enforced in PG transaction (`requested_by_user_id === principal.userId`); distinct Buyer/Admin Checker with valid CAS `expectedRowVersion` & 5m MFA step-up (when enforced for `ADMIN`) required. *(Gap logged: no automated `>15m` QR-to-approval bridge exists yet on `origin/main`.)* |

---

## 5. Geo-Fence `UNKNOWN` / `UNCERTAIN` Honest States & `CHECK_IN -> CHECK_OUT` Sequence Lock

| Case ID | File:Line | Input | Expected Status | Queue State | Assertion |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **GEO-01** | `src/domain/geofence.ts:133-144` | `evaluateGeofenceProximity({ worker: null, gate, radiusMeters: 100 })` | `status: 'UNKNOWN'`, `distanceMeters: null`, `fallbackText: 'No GPS fix'` | Blocks blind GPS check-in; UI prompts basement QR gate fallback | Missing GPS fix **never** fabricates `INSIDE` or `0m`. |
| **GEO-02** | `src/domain/geofence.ts:128-131,150-162` | `worker` coords inside gate, but `accuracyMeters` is `undefined`, `null`, `0`, `-10`, or `NaN` | `status: 'UNKNOWN'`, `accuracyMeters: null`, `accuracyAllowanceMeters: 0` | Does not claim verified presence | Missing/non-positive `accuracyMeters` is **never** treated as `0m` certainty (`P2-GEO-02`). |
| **GEO-03** | `src/domain/geofence.ts:54,164-175`; `src/domain/geoLocation.ts:392-404` | `evaluateGeofenceProximity` with `accuracyMeters: 151` (`>150m` `MAX_TRUSTED_ACCURACY_METERS`); `verifyVenueGeofence` with `accuracyMeters: 51` (`>50m` `maxAcceptableAccuracyMeters`) | `geofence.ts`: `status: 'LOW_ACCURACY'`; `geoLocation.ts`: `{ allowed: false, requiresQrFallback: true }` | Requires signed dynamic gate QR | Noisy GPS fixes cannot pass proximity checks; `geofence.ts` returns `LOW_ACCURACY` cleanly. |
| **GEO-04** | `src/domain/geofence.ts:177-189` | `radiusMeters = 100`: (a) `distance = 60, acc = 40` (`d+acc = 100`); (b) `distance = 130, acc = 40` (`d+acc = 170 > 100`, `d-acc = 90 <= 100`); (c) `distance = 180, acc = 40` (`d-acc = 140 > 100`); (d) `distance = 190, acc = 120` (un-capped two-sided interval `70 <= 100`) | (a) `INSIDE`; (b) `UNCERTAIN`; (c) `OUTSIDE`; (d) `UNCERTAIN` | Only `INSIDE` asserts full containment; `UNCERTAIN` / `OUTSIDE` require gate QR fallback | Uses full un-capped `accuracyMeters` (no 75m cap) for `[distance - acc, distance + acc]` honest zone classification. |
| **GEO-05** | `src/domain/geoLocation.ts:74-92,350-366,406-416` | (a) Client sends `{ source: 'QR_GATE_FALLBACK' }` with `serverVerifiedQrGateToken: false`; (b) Consecutive fixes `50 km` apart in `60s` (`3000 km/h > 120 km/h`) | Both return `{ allowed: false, requiresQrFallback: true }` | Rejects spoofed GPS bypass | Client-supplied `source: 'QR_GATE_FALLBACK'` never bypasses geofence without server-verified QR; GPS teleport (`>120 km/h`) triggers QR fallback. |
| **SEQ-01** | `server/productApi.ts:2130-2136`; `server/productPgRepository.ts:1760-1769`; `src/domain/offlineActionQueue.ts:409` | Worker scans valid `CHECK_OUT` `v3` QR for an assignment with **no prior `CHECK_IN`** event (note: offline queue can store `CHECK_OUT` structurally, then sync fails on server) | `409 INVALID_CLOCK_SEQUENCE` (`Cannot CHECK_OUT before a recorded CHECK_IN event.`) | On sync failure `409 INVALID_CLOCK_SEQUENCE`: `classifyOfflineRetryError` -> `'TRANSIENT_OR_OTHER'`, item stays visible for error inspection (never recorded on booking!) | Strict server-enforced state machine guarantees `checkedInAt` is never fabricated on out-of-order `CHECK_OUT` (`server/server.test.ts:2203-2275`). |
| **SEQ-02** | `server/productApi.ts:2113-2128`; `server/productPgRepository.ts:1710-1721,1748-1759`; `db/migrations/004_v14_29_product_v1.sql:131-145` | (a) Worker with `OFFERED` or `REPLACED` assignment scans `CHECK_IN` QR; (b) Worker already `CHECK_IN`'d scans a second `CHECK_IN` QR (`new jti`) | (a) `409 ASSIGNMENT_NOT_ACCEPTED`; (b) `409 DUPLICATE_ATTENDANCE_EVENT` | Never mutates assignment attendance | Enforced in app tx AND PG constraint `UNIQUE (tenant_id, assignment_id, event_type)`. |
| **SEQ-03** | `server/productPgRepository.ts:1670-1676`; `server/productApi.ts:2089-2095` | Worker queued a `CHECK_OUT` scan offline; before sync, booking transitions to `CLOSED` or `CANCELLED` | `409 BOOKING_TERMINAL` | Retained in error state until worker discards; booking remains immutable | Terminal bookings reject all subsequent `/clock` mutations under `FOR UPDATE` row lock. |

---

## Copy-Paste-Ready `node:test` Verification Suite

Save as `tests/offlineQueueAndQrSecurity.test.ts` (run with `node --test`) to exercise all 5 domains directly against the real `origin/main` modules (`src/domain/geoLocation.ts`, `src/domain/geofence.ts`, `src/domain/offlineActionQueue.ts`, `src/domain/productApiClient.ts`) without any mock-pass shortcuts:

```ts
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  mintBoundGateQrToken,
  verifyBoundGateQrToken,
  verifyVenueGeofence,
} from '../src/domain/geoLocation';
import { evaluateGeofenceProximity } from '../src/domain/geofence';
import {
  MAX_OFFLINE_QUEUE_PER_OWNER,
  parseV3GateTokenStructure,
  validateOfflineActionRecord,
  isBoundedValidTimestampMs,
} from '../src/domain/offlineActionQueue';
import {
  classifyOfflineRetryError,
  isClockConfirmationMatched,
  shouldClearSessionFor401,
  shouldMarkQrRedeemed,
} from '../src/domain/productApiClient';

const SECRET = 'test-qr-hmac-secret-at-least-32-chars-long!!';
const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const VENUE_1 = 'prop-novotel-vizag-01';
const ASG_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

test('[Domain 1] v3 gate QR token enforces 15m TTL, HMAC constant-time check, zero clock skew & cross-tenant rejection', () => {
  const nowMs = 1_750_000_000_000;

  assert.throws(
    () =>
      mintBoundGateQrToken({
        tenantId: TENANT_A,
        venueId: VENUE_1,
        assignmentId: ASG_1,
        jti: 'jti-over-ttl',
        nowMs,
        secret: SECRET,
        ttlMs: 15 * 60 * 1000 + 1,
      }),
    RangeError
  );

  const token = mintBoundGateQrToken({
    tenantId: TENANT_A.toUpperCase(),
    venueId: VENUE_1,
    assignmentId: ASG_1,
    jti: 'jti-valid-001',
    nowMs,
    secret: SECRET,
    ttlMs: 5 * 60 * 1000,
  });

  const parts = token.split('.');
  assert.equal(parts.length, 8);
  assert.equal(parts[0], 'v3');
  assert.match(parts[7], /^[0-9a-f]{64}$/);

  // 1ms before iat => rejected (0ms clock skew leeway)
  const early = verifyBoundGateQrToken({
    token,
    expectedTenantId: TENANT_A,
    expectedVenueId: VENUE_1,
    expectedAssignmentId: ASG_1,
    nowMs: nowMs - 1,
    secret: SECRET,
  });
  assert.equal(early.valid, false);
  assert.match(early.reason ?? '', /future/i);

  // Exact exp boundary => rejected
  const atExp = verifyBoundGateQrToken({
    token,
    expectedTenantId: TENANT_A,
    expectedVenueId: VENUE_1,
    expectedAssignmentId: ASG_1,
    nowMs: nowMs + 5 * 60 * 1000,
    secret: SECRET,
  });
  assert.equal(atExp.valid, false);
  assert.match(atExp.reason ?? '', /expired/i);

  // 1-hex-nibble HMAC tamper => rejected
  const tamperedSig = `${parts.slice(0, 7).join('.')}.${parts[7].slice(0, -1)}${parts[7].endsWith('a') ? 'b' : 'a'}`;
  const tampered = verifyBoundGateQrToken({
    token: tamperedSig,
    expectedTenantId: TENANT_A,
    expectedVenueId: VENUE_1,
    expectedAssignmentId: ASG_1,
    nowMs: nowMs + 1000,
    secret: SECRET,
  });
  assert.equal(tampered.valid, false);
  assert.match(tampered.reason ?? '', /signature/i);

  // Wrong tenant => rejected
  const crossTenant = verifyBoundGateQrToken({
    token,
    expectedTenantId: TENANT_B,
    expectedVenueId: VENUE_1,
    expectedAssignmentId: ASG_1,
    nowMs: nowMs + 1000,
    secret: SECRET,
  });
  assert.equal(crossTenant.valid, false);
  assert.match(crossTenant.reason ?? '', /tenant mismatch/i);
});

test('[Domain 2 & 3] Offline queue positive v3 allowlist rejects 2-part session tokens & 3-part JWTs, binds owner/jti/exp, and honors auth error classification', () => {
  const nowMs = 1_750_000_000_000;

  // Reject 2-part session token and 3-part JWT
  assert.equal(parseV3GateTokenStructure('payloadB64u.hmacSigHex64').ok, false);
  assert.equal(parseV3GateTokenStructure('eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig').ok, false);

  const token = mintBoundGateQrToken({
    tenantId: TENANT_A,
    venueId: VENUE_1,
    assignmentId: ASG_1,
    jti: 'jti-offline-123',
    nowMs,
    secret: SECRET,
    ttlMs: 15 * 60 * 1000,
  });

  // Valid record check
  const validRec = validateOfflineActionRecord(
    {
      idempotencyKey: 'off-1',
      kind: 'CLOCK_QR',
      userId: 'worker-user-1',
      tenantId: TENANT_A,
      assignmentId: ASG_1,
      jti: 'jti-offline-123',
      action: 'CHECK_IN',
      token,
      createdAt: new Date(nowMs).toISOString(),
      expiresAt: new Date(nowMs + 15 * 60 * 1000).toISOString(),
      status: 'PENDING',
      lastErrorCode: null,
      lastErrorMessage: null,
    },
    nowMs + 60_000
  );
  assert.equal(validRec.ok, true);
  assert.equal(MAX_OFFLINE_QUEUE_PER_OWNER, 100);

  // >15m outage expiry check fails closed
  const expiredAfter15m = validateOfflineActionRecord(
    validRec.ok ? validRec.value : {},
    nowMs + 15 * 60 * 1000
  );
  assert.equal(expiredAfter15m.ok, false);

  // Bad QR 401 never wipes authenticated user session; SESSION_IDLE_TIMEOUT does
  assert.equal(shouldClearSessionFor401(401, 'INVALID_QR_TOKEN'), false);
  assert.equal(classifyOfflineRetryError(401, 'INVALID_QR_TOKEN'), 'QR_INVALID_OR_EXPIRED');
  assert.equal(shouldClearSessionFor401(401, 'SESSION_IDLE_TIMEOUT'), true);
  assert.equal(classifyOfflineRetryError(401, 'SESSION_IDLE_TIMEOUT'), 'AUTH_REQUIRED');
  assert.equal(classifyOfflineRetryError(409, 'QR_ALREADY_USED'), 'QR_ALREADY_USED');

  // Strict server confirmation matching prevents deleting wrong jti/action
  assert.equal(
    isClockConfirmationMatched(
      { jti: 'jti-offline-123', action: 'CHECK_IN' },
      { jti: 'jti-other-999', action: 'CHECK_IN' }
    ),
    false
  );
  assert.equal(
    shouldMarkQrRedeemed({ jti: 'jti-offline-123', purpose: 'CHECK_IN' }, 'jti-offline-123', 'CHECK_OUT'),
    false
  );
});

test('[Domain 4 & 5] Clock-skew bounds, honest UNKNOWN/UNCERTAIN/LOW_ACCURACY geofence states, and GPS spoof guards', () => {
  const gate = { lat: 17.7105, lng: 83.3186 };
  const nowMs = 1_750_000_000_000;

  // Bounded client timestamp sanity check rejects >366d clock drift
  assert.equal(isBoundedValidTimestampMs(nowMs + 367 * 24 * 60 * 60 * 1000, nowMs), false);

  // Missing fix or missing/zero accuracy => UNKNOWN (never INSIDE)
  assert.equal(evaluateGeofenceProximity({ worker: null, gate, radiusMeters: 100 }).status, 'UNKNOWN');
  assert.equal(evaluateGeofenceProximity({ worker: gate, gate, radiusMeters: 100, accuracyMeters: 0 }).status, 'UNKNOWN');
  assert.equal(evaluateGeofenceProximity({ worker: gate, gate, radiusMeters: 100, accuracyMeters: null }).status, 'UNKNOWN');

  // >150m noisy fix => LOW_ACCURACY
  assert.equal(
    evaluateGeofenceProximity({ worker: gate, gate, radiusMeters: 100, accuracyMeters: 151 }).status,
    'LOW_ACCURACY'
  );

  // Two-sided uncertainty (~111m north of gate, 30m accuracy => [81m, 141m] overlaps 100m gate => UNCERTAIN)
  const uncertain = evaluateGeofenceProximity({
    worker: { lat: gate.lat + 0.001, lng: gate.lng },
    gate,
    radiusMeters: 100,
    accuracyMeters: 30,
  });
  assert.equal(uncertain.status, 'UNCERTAIN');

  // Server geofence verifier rejects +31s future GPS reading and client-claimed QR_GATE_FALLBACK
  const futureGps = verifyVenueGeofence({
    venueGate: gate,
    nowMs,
    reading: { lat: gate.lat, lng: gate.lng, accuracyMeters: 10, timestampMs: nowMs + 31_000, source: 'GPS' },
  });
  assert.equal(futureGps.allowed, false);
  assert.equal(futureGps.requiresQrFallback, true);

  const spoofFallback = verifyVenueGeofence({
    venueGate: gate,
    nowMs,
    reading: { lat: gate.lat, lng: gate.lng, accuracyMeters: 10, timestampMs: nowMs, source: 'QR_GATE_FALLBACK' },
    serverVerifiedQrGateToken: false,
  });
  assert.equal(spoofFallback.allowed, false);
  assert.equal(spoofFallback.requiresQrFallback, true);
});
```
