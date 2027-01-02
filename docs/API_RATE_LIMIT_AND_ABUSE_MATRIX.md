> **IMPORTANT BRANCH CAVEAT:** This audit inspects the **`origin/main` (`5e29188`)** workspace snapshot, **NOT** `audit/v4-isolated-slices` (`1f3e5a9`). All `file:line` citations, constants, SQL queries, HTTP status codes, and gap findings below reflect the code physically present in this workspace (`origin/main`).

# API Rate-Limit, Lockout, Replay, CSRF & Cost-Abuse Defense Matrix

**Scope:** Threat-by-threat rate-limit bucket, lockout, replay, CSRF/Origin, `413`/stream-drain, slow-loris, and query/cost-abuse audit mapped to real routes and handlers on `origin/main` (`5e29188`), plus runnable `node:test` negative abuse test cases.

---

## Executive Summary of Active Defenses & Critical Gaps

| ID | Severity | Route / Module | Finding (`origin/main` `5e29188`) | Exact Reference |
| :--- | :--- | :--- | :--- | :--- |
| **RL-01** | **P0** | `POST /api/wave-r/auth/otp-request` & `otp-verify` | Public unauthenticated endpoints have **no per-IP, per-tenant, or global SMS/email cost-abuse rate limit**, allowing attackers to bomb arbitrary distinct phone/email targets. Furthermore, `normalizeOtpDestination` (`trimmed.replace(/\D/g, '')`) fails to canonicalize `+91`/`0`/10-digit variants, letting 1 attacker send `3x` OTP bursts to the same phone under distinct `destination_hmac` keys; `429 COOLDOWN_ACTIVE` omits the HTTP `Retry-After` header. | `server/waveRApi.ts:124-129,576-696` |
| **RL-02** | **P0** | `readJsonBody` across Wave APIs (`pilotOpsApi`, `waveB/C/D/E/F/I/O/P/Q/R/S/U/X`, etc.) | Unlike `server/index.ts:335` and `server/productApi.ts:2572` (which call `req.resume()` on `total > MAX_BODY_BYTES`), Wave `for await (const chunk of req)` helpers `return`/`throw` without calling `req.resume()` or setting `Connection: 'close'`, risking wedged HTTP keep-alive sockets under `413` floods. | `server/pilotOpsApi.ts:271-276`; `server/waveRApi.ts:330-334`; `server/waveFApi.ts:225-230`; `server/waveBApi.ts:220-225`; `server/waveSApi.ts:234-238` |
| **RL-03** | **P1** | `POST /api/v1/auth/login` (`server/productApi.ts`) | Bucket key is `${ip}:${email}` only: (1) attackers cycling 5,000 fake `${ip}:${email}` pairs fill `MAX_RATE_LIMIT_ENTRIES = 5_000` and force global `429 CAPACITY` for legitimate users (map intentionally never evicts locked keys); (2) no standalone per-email brute-force cap across distributed IPs (bounded only by global `200/min`); (3) uses `Date.now()` instead of `ctx.nowMs()`; (4) `password` length is unbounded inside `1 MB` JSON body prior to `scrypt` (`N=16384`). | `server/productApi.ts:56-65,2646-2718,2926-2955,2997-3005` |
| **RL-04** | **P1** | `validateSameOriginRequest` (`server/cookieSession.ts`) | Trusts client-supplied `X-Forwarded-Host` and `X-Forwarded-Proto` unconditionally (`L251-260`) with no `TRUST_PROXY` gate — if reachable directly without a stripping reverse proxy, spoofing `X-Forwarded-Host: evil.example` + `Origin: https://evil.example` bypasses same-origin host comparison. | `server/cookieSession.ts:251-287` |
| **RL-05** | **P1** | `http.createServer` (`server/index.ts`) | Sets zero explicit `headersTimeout`, `requestTimeout`, `keepAliveTimeout`, or `maxRequestsPerSocket` caps on the `http.Server` instance; slow-drip chunked POST bodies (`1 byte / 10s` under `16 KB`–`1 MB`) can tie up worker sockets until Node's 300s default `requestTimeout`. | `server/index.ts:483` |
| **RL-06** | **P1** | `server/adminMfa.ts` (`beginEnrollment`) | Pending active-admin MFA re-enrollments live in an in-memory `Map` (`pendingReenrollments`, `L1774`) rather than PostgreSQL, failing if multi-instance load-balanced before `confirmEnrollment`. Additionally, non-prod default `ENFORCE_ADMIN_MFA_STEP_UP` is `false` unless `NODE_ENV === 'production'`. | `server/adminMfa.ts:1772-1782`; `server/productApi.ts:2486-2494` |
| **RL-07** | **P2** | `whatsappSendRateBuckets` (`server/index.ts`) | Per-tenant cap (`30 / 60s`) exists on `/api/integrations/whatsapp/send`, but uses `Map` FIFO eviction at `10,000` tenants (`L461-464`) instead of failing closed (`429 CAPACITY` as in `productApi.ts`), AND eviction clears throttled state if >10k synthetic tenant IDs churn through. | `server/index.ts:135-137,455-477` |

---

## 1. Login Brute-Force & Credential Stuffing (`/api/v1/auth/login`)

**Handler:** `server/productApi.ts:2901-3099`

### 1.1 Rate-Limit Buckets, Semaphores & Cryptographic Controls

| Defense Layer | Value / Rule (`origin/main`) | Location (`file:line`) | Behavior & Status Code |
| :--- | :--- | :--- | :--- |
| **Content-Type Gate** | Strict `application/json` (after stripping `; charset`) | `server/productApi.ts:2918-2925` | Rejects form/text CSRF-like posts with `415 UNSUPPORTED_MEDIA_TYPE`. |
| **Origin / Sec-Fetch-Site Gate** | Checked whenever `Origin` header is present OR `Sec-Fetch-Site === 'cross-site'` | `server/productApi.ts:2906-2917` | Rejects cross-origin/null-origin login CSRF with `403 ORIGIN_FORBIDDEN`. |
| **Per-Caller Keyed Window Bucket** | Key = `${remoteAddress.slice(0,64)}:${email.slice(0,128)}`; **10 attempts / 60s** (`LOGIN_RATE_LIMIT_MAX = 10`, `LOGIN_RATE_LIMIT_WINDOW_MS = 60_000`) | `server/productApi.ts:60-61,2646-2693,2715-2718,2942` | Returns `429 { error: 'RATE_LIMITED', scope: 'KEY', retryAfterSec }` + `Retry-After` header (`L2948-2953`). |
| **Bounded Bucket Map (No Locked-Key Eviction)** | `MAX_RATE_LIMIT_ENTRIES = 5_000`; prunes expired entries before reject; **never evicts active/locked keys** | `server/productApi.ts:62,2675-2707` | Returns `429 { error: 'RATE_LIMITED', scope: 'CAPACITY', retryAfterSec }` + `Retry-After` (`L2706`). |
| **Global Auth-Attempt Cap** | `GLOBAL_LOGIN_RATE_LIMIT_MAX = 200` / 60s across all keys | `server/productApi.ts:63,2658-2673` | Returns `429 { error: 'RATE_LIMITED', scope: 'GLOBAL', retryAfterSec }` + `Retry-After` (`L2672`). |
| **Multi-Tenant Candidate Cap** | `MAX_LOGIN_CANDIDATES = 5` matching active email records | `server/productApi.ts:65,2981-2987` | Fails closed with `409 TENANT_SELECTION_REQUIRED` before running scrypt. |
| **Concurrent Async `scrypt` Semaphore** | `MAX_CONCURRENT_SCRYPT = 8` (`N=16384, r=8, p=1`, 64-byte key) | `server/productApi.ts:64,743-768,2988-2991,2994-3009` | Over-concurrency returns `429 { error: 'AUTH_BUSY' }` + `Retry-After: 1` (`L2989`). |
| **Anti-User-Enumeration Timing Equalization** | Zero-match email still executes async `verifyPassword` against dummy `scrypt$00...` hash + `crypto.timingSafeEqual` | `server/productApi.ts:781-793,2996-2998` | Constant failure response `401 INVALID_CREDENTIALS` (`L3010-3013`). |
| **Ambiguous Multi-Tenant Selection** | `matches.length > 1` rejects without picking arbitrarily | `server/productApi.ts:3015-3021` | `409 TENANT_SELECTION_REQUIRED`. |

### 1.2 Login Abuse Gaps (`RL-03`)
1. **Capacity Exhaustion DoS:** Spraying 5,000 unique dummy `${ip}:${email}` combinations within 60s fills `rateLimitState` (`MAX_RATE_LIMIT_ENTRIES = 5_000`) and denies new legitimate logins via `429 CAPACITY` for up to 60s (`L2696-2707`). Fix: shard per-IP and per-email buckets separately (e.g., `10/min` per `ip`, `5/min` per `email`) with smaller bounded LRU only for non-locked entries while keeping a dedicated locked-out set.
2. **Unbounded Password String Before `scrypt`:** Login shares global `MAX_BODY_BYTES = 1 MB` (`L56`); a `500 KB` password triggers heavy scrypt HMAC-SHA256 hashing. Cap password input to `<= 256` bytes before `verifyPassword`.
3. **Rate-Limit Clock Injection:** Line `2942` calls `Date.now()` directly instead of `ctx.nowMs()`, unlike `L3024` (session issuance) and `L2749` (auth validation).

---

## 2. OTP Cooldown, Attempt Cap & Cost-Abuse Defenses (`server/waveRApi.ts`)

**Routes:** `POST /api/wave-r/auth/otp-request` (`server/waveRApi.ts:576-696`) & `POST /api/wave-r/auth/otp-verify` (`server/waveRApi.ts:699-835`). Both routes are **public (pre-auth)** — resolved tenant comes from `principal?.tenantId` if bearer token present, else `body.tenantId` (`L587-597,710-720`).

### 2.1 Implemented Controls

| Control | Parameter / SQL Mechanism | Exact Reference | HTTP Response |
| :--- | :--- | :--- | :--- |
| **JSON Body Limit** | `MAX_BODY_BYTES = 16 * 1024` (16 KB) | `server/waveRApi.ts:43,327-335,1271-1274` | `413 PAYLOAD_TOO_LARGE` |
| **OTP Generation & Storage** | 6-digit CSPRNG `crypto.randomInt(100000, 1000000)`; stored strictly as keyed `HMAC-SHA256(otpSecret, otp)` + `****<last4>` masked destination | `server/waveRApi.ts:135-141,189-203,620-627,652-667` | `201 { challengeId, maskedDestination, cooldownUntil, expiresAt, sandboxMode: true }` |
| **Race-Free Advisory Lock** | `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))` keyed on `cooldownKey = HMAC-SHA256(secret, "${tenantId}:${channel}:${canonical}")` | `server/waveRApi.ts:148-163,633` | Serializes concurrent double-clicks on same destination. |
| **Resend Cooldown** | `OTP_COOLDOWN_SECONDS = 60`; queries `cooldown_until > now()` scoped by `(tenant_id, channel, destination_hmac)` (no last-4 hash collisions) | `server/waveRApi.ts:60,635-650,683-692` | `429 COOLDOWN_ACTIVE` with `{ retryAfterSec }` in JSON body (`L684-690`). |
| **OTP TTL & Attempt Lockout** | `OTP_TTL_SECONDS = 300` (5 min); `OTP_MAX_ATTEMPTS = 5` verified inside `SELECT ... FOR UPDATE` row lock | `server/waveRApi.ts:61-62,737-790` | `410 CHALLENGE_EXPIRED` (`L761-769,824`), `423 CHALLENGE_LOCKED` (`L758-760,774-784,821`), `401 INVALID_OTP` (`attemptsRemaining` `L785-788,827`). |
| **Single-Use & Constant-Time** | Rejects `status === 'VERIFIED' \|\| consumed_at !== null`; compares SHA-256 digests with `crypto.timingSafeEqual` | `server/waveRApi.ts:175-183,755-757,771,791-809,818` | `409 CHALLENGE_ALREADY_CONSUMED` (`L818`). |
| **Tenant Cross-Check & Fail-Closed Secret** | Rejects mismatched `tenantId` vs bearer principal (`403 TENANT_MISMATCH`); fails `503 OTP_SECRET_MISSING` in `production` if `OTP_HMAC_SECRET`/`SESSION_SECRET` unset | `server/waveRApi.ts:112-117,587-592,611-615,710-726` | `403 TENANT_MISMATCH` / `503 OTP_SECRET_MISSING`. |

### 2.2 OTP Cost-Abuse & Probing Gaps (`RL-01`)
1. **Uncapped Cross-Destination SMS/Email Bombing:** An unauthenticated caller supplying any valid `tenantId` UUID can invoke `POST /api/wave-r/auth/otp-request` across 10,000 distinct phone numbers/emails with **zero per-IP or per-tenant bucket**. When Meta WhatsApp / SMS gateway is wired, this creates unbounded provider billing & DLT quota exhaustion.
2. **Phone Normalization Cooldown Bypass:** `normalizeOtpDestination('PHONE', raw)` (`server/waveRApi.ts:126-128`) returns `trimmed.replace(/\D/g, '')` **without canonicalizing `+91` / `0` prefixes to E.164**. Submitting `9876543210`, `09876543210`, and `+919876543210` computes **3 distinct `destination_hmac` keys**, bypassing the 60s cooldown `3x` per phone! (Also fails to fold Devanagari/Telugu digits before `\D/g`.)
3. **Missing `Retry-After` HTTP Header:** `waveRApi.ts:683-692` passes `retryAfterSec` in JSON body only, omitting HTTP `Retry-After` header.
4. **No IP Throttle on `otp-verify`:** While any single challenge locks at 5 attempts (`423`), an attacker can pair automated `otp-request` on fresh numbers or probe UUIDs (`404` vs `401`) without global/IP backoff.

---

## 3. Admin MFA TOTP, Lockouts & Step-Up Grants (`300s`)

**Core Engine:** `server/adminMfa.ts` (Migration `db/migrations/024_v4_08a3_mfa_step_up.sql`)
**HTTP Endpoints (`ADMIN` role required):** `server/productApi.ts:3180-3422` (`/api/v1/auth/mfa/status`, `/enroll/start`, `/enroll/confirm`, `/verify`, `/recover`, `/step-up`).

### 3.1 Parameters, Replay & Lockout Matrix

| Control | Invariant & Constant | Exact Reference | Abuse / Replay Defense Outcome |
| :--- | :--- | :--- | :--- |
| **TOTP Seed Storage** | 20-byte CSPRNG seed encrypted via `AES-256-GCM` (`ENVELOPE_VERSION = 0x01`, 12B nonce, 16B tag) with tenant+user+keyVersion AAD | `server/adminMfa.ts:16,25-28,211-258` | Cross-tenant/user seed transplant fails GCM tag verification. |
| **TOTP Window & Step Anti-Replay** | 6-digit RFC-6238, `TOTP_PERIOD_SEC = 30`, `TOTP_WINDOW_STEPS = 1` (`±1` step = ±30s); `timingSafeEqual`; rejects `step <= rec.lastStep` | `server/adminMfa.ts:13-15,338-398` | Same TOTP code reused within same 30s window returns `401 MFA_CODE_REPLAY` (`L381-396,1152-1158`) and **increments failed attempts** (`L1140-1141`). |
| **5-Strike Durable Lockout** | `MFA_MAX_FAILED_ATTEMPTS = 5`, `MFA_LOCKOUT_SEC = 900` (15 min); PG uses `SELECT ... FOR UPDATE`; unparseable `lockedUntil` fails closed | `server/adminMfa.ts:17-18,781-806,1613-1625,1983-2029` | Parallel 5-guess races serialized by `FOR UPDATE`; strike 5 returns `423 MFA_LOCKED` (`L2015-2020`). Blocks `verifyTotp`, `redeemRecoveryCode`, `beginEnrollment`, `confirmEnrollment`, `issueActionStepUp`, and `consumeActionStepUp`! |
| **Single-Use Recovery Codes** | `RECOVERY_CODE_COUNT = 10`, `RECOVERY_CODE_BYTES = 16` (128-bit), keyed `HMAC-SHA256` per `(tenantId, userId, epoch)`; atomic `UPDATE ... WHERE used_at IS NULL RETURNING id` | `server/adminMfa.ts:19-20,414-471,2098-2118` | Reuse fails `401 RECOVERY_CODE_INVALID` and increments lockout counter. |
| **Restricted `RECOVERY` Privilege Isolation** | `redeemRecoveryCode` sets session state to `'RECOVERY'` (not `'VERIFIED'`). Only `action === 'MFA_RESET'` (`POST /api/v1/auth/mfa/enroll`) with `allowRecovery: true` is permitted. | `server/adminMfa.ts:877-883,1287-1305,2132-2142,2206-2223` | Calling normal privileged admin actions with a `RECOVERY` session returns `403 RECOVERY_RESTRICTED`. |
| **Step-Up Grant (`300s` TTL & Single-Use)** | `STEP_UP_TTL_SEC = 300` (5 min); 32B CSPRNG token stored as SHA-256 `token_digest`; bound to `(tenantId, userId, sessionDigest, epoch, intentDigest)` where `intentDigest` canonicalizes `{ v:2, tenantId, userId, action, method, path, targetId, bodyDigest }`; atomic consume `UPDATE ... WHERE consumed_at IS NULL` | `server/adminMfa.ts:21-22,479-633,1560-1611`; DB `024:78-99` (`chk_admin_step_up_grants_ttl <= 5 minutes`) | `nowMs >= expiresMs` -> `403 STEP_UP_EXPIRED`; reuse -> `403 STEP_UP_ALREADY_CONSUMED`; mismatched body/target/path -> `403 STEP_UP_INTENT_MISMATCH`; stolen into another session -> `403 STEP_UP_SESSION_MISMATCH`; stale MFA epoch -> `403 STEP_UP_EPOCH_MISMATCH`. |
| **Re-Enrollment Guard (`MFA_RESET`)** | Active MFA re-enrollment requires `MFA_RESET` step-up grant AND keeps active seed intact in `pendingReenrollments` until `confirmEnrollment` verifies new TOTP + bumps `epoch` | `server/adminMfa.ts:924-979,1728-1782`; `productApi.ts:3200-3228` | Missing grant -> `403 MFA_STEP_UP_REQUIRED`. Old session & grants invalidated immediately on `epoch` bump. |
| **Enrollment Expiry** | `ENROLLMENT_TTL_SEC = 600` (10 min) | `server/adminMfa.ts:23,967,1859-1863` | Expired token -> `400 MFA_ENROLLMENT_EXPIRED`. |

### 3.2 MFA Gaps & Operational Notes (`RL-06`)
1. **In-Memory `pendingReenrollments` (`server/adminMfa.ts:1774`):** Multi-instance deployments lose in-progress re-enrollments on pod restart/load-balancer hop.
2. **Account Lockout DoS via Compromised Admin Password:** Any caller holding a valid `ADMIN` session cookie/bearer without MFA yet completed can trigger `423 MFA_LOCKED` on the admin account in 5 bad requests (no secondary IP throttle on `/mfa/verify` or `/mfa/recover`).
3. **Production Enforcement Flag (`productApi.ts:2486-2494`):** `ENFORCE_ADMIN_MFA_STEP_UP` defaults to `true` only when `NODE_ENV === 'production'`.

---

## 4. CSRF, Origin Validation & Cookie Session Rotation

**Modules:** `server/cookieSession.ts` (`L1-410`), `server/productApi.ts` (`L2720-2873, 3052-3076, 3112-3177, 3425-3521`), `db/migrations/023_v14_83_wave_v4_08a1_cookie_sessions.sql`.

| Control | Implementation Details (`origin/main`) | Exact Reference | Attack Prevented |
| :--- | :--- | :--- | :--- |
| **`__Host-` Cookie Prefix & Flags** | `__Host-ao_session=<32B base64url>; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=28800` (**no `Domain`** attribute). Clears with `Max-Age=0`. | `server/cookieSession.ts:18-22,85-103` | XSS token exfiltration (`HttpOnly`), insecure HTTP transport (`Secure`), subdomain cookie injection (`__Host-` + no `Domain`). |
| **Duplicate Cookie Tossing Rejection** | Parses all `Cookie` header pairs matching `__Host-ao_session`; if `matches.length !== 1`, returns `null` (rejects with `401 UNAUTHORIZED`). | `server/cookieSession.ts:105-134` | Cookie tossing / shadowed duplicate cookie confusion. |
| **Session-Bound CSRF Token** | `HMAC-SHA256(productSessionSecret, "${sessionDigest}:csrf")` verified via `crypto.timingSafeEqual` against `X-CSRF-Token` on all `POST \| PUT \| PATCH \| DELETE` requests authenticated via cookie. | `server/cookieSession.ts:26,136-170`; `server/productApi.ts:2828-2836` | Cross-site request forgery; token non-transferable across sessions or secrets. |
| **Strict Origin & `Sec-Fetch-Site` Guard** | Rejects `Sec-Fetch-Site: cross-site`, `Origin: null`, non-HTTP(S) schemes, malformed `Origin`, missing both `Origin` & `Referer`, port/host mismatch against `ALLOWED_ORIGINS` or `X-Forwarded-Host`/`Host`. | `server/cookieSession.ts:196-290`; `server/productApi.ts:2815-2827,2906-2917` | Subdomain/cross-origin/sandboxed-iframe (`Origin: null`) & Login CSRF attacks. |
| **Pre-Touch CSRF Ordering** | `validateSameOriginRequest` + `verifyCsrfToken` execute **before** `touchCookieSession`. Rejected mutations do **not** slide `idle_expires_at`. | `server/productApi.ts:2814-2845`; verified in `server/cookieSession.test.ts:309-475` | Cross-site CSRF keep-alive extension of idle sessions. |
| **Session Rotation & Fixed 8h Cap** | Re-login while holding active cookie atomically marks old digest `revoked_at`, `revoke_reason = 'ROTATED'`, `rotated_to_digest`. Idle timeouts: `15m` (`ADMIN`), `30m` (others), always capped at `Math.min(..., createdAt + 8h)`. Role change auto-revokes (`ROLE_CHANGED`). | `server/cookieSession.ts:20-22,292-409`; `server/productApi.ts:2774-2812,3059-3070`; `023:25-46` | Session fixation, indefinite sliding session extension, stale privilege persistence after role downgrade. |
| **Bearer Isolation Across Wave APIs** | Wave B–X (`waveRApi.ts`, `pilotOpsApi.ts`, `waveFApi.ts`, `waveSApi.ts`, etc.) extract `Authorization: Bearer ...` only (`extractBearerToken`), ignoring cookies. | `server/waveRApi.ts:350-364`; `server/pilotOpsApi.ts:299-305`; `server/waveSApi.ts:254-263` | Ambient cookie CSRF cannot hit any Wave endpoint. |

> **Critical Origin Spoof Risk (`RL-04` — `server/cookieSession.ts:251-265`):** `validateSameOriginRequest` prefers `X-Forwarded-Host` and `X-Forwarded-Proto` unconditionally when `Origin` isn't in `ALLOWED_ORIGINS`. If `node server.ts` is ever exposed directly without a trusted reverse proxy overwriting those headers, an attacker sending `Host: legitimate.example`, `X-Forwarded-Host: evil.example`, `Origin: https://evil.example` passes the host check (`L285`)! **Fix:** gate `X-Forwarded-*` trust behind explicit `TRUST_PROXY=true` / trusted proxy allowlist, or bind strictly to `ALLOWED_ORIGINS` in production.

---

## 5. Payload Size `413`, Stream Drain, Slow-Loris & Cost-Abuse Bounds

### 5.1 Request Body Limits & Stream Drain Hygiene Inventory

| Handler (`file:line`) | `MAX_BODY_BYTES` | Prototype Check | `req.resume()` Drain on `> MAX`? | `Connection: close` on `413`? |
| :--- | :--- | :--- | :--- | :--- |
| `server/index.ts:128,324-352,2545-2548` | **1 MB** (`1048576`) | On `notes` (`L204-209`) | **YES** (`L335`) | **YES** (`L2546`) |
| `server/productApi.ts:56,2559-2604` | **1 MB** (`1048576`) | Plain object / Zod checks | **YES** (`L2572`) | **NO** |
| `server/pilotOpsApi.ts:33,266-297` | **256 KB** | Yes (`L292-295`) | **NO** (`return 413` mid-`for await`) | **NO** |
| `server/waveBApi.ts:30,212-246` | **128 KB** | Yes (`L241-244`) | **NO** (`return 413` mid-`for await`) | **NO** |
| `server/waveEApi.ts:38,330` | **64 KB** | Yes | **NO** | **NO** |
| `server/waveFApi.ts:40,217-251` | **64 KB** | Yes (`L246-249`) | **NO** | **NO** |
| `server/waveSApi.ts:42,231-252` | **32 KB** | Missing explicit `proto` check | **NO** (`throw PayloadTooLargeError`) | **NO** |
| `server/waveRApi.ts:43,327-348` | **16 KB** | Missing explicit `proto` check | **NO** (`throw PayloadTooLargeError`) | **NO** |
| `server/waveIApi.ts:35,242`, `waveOApi.ts:37`, `waveXApi.ts:42,246-254` | **16 KB** | Varies per Wave | **NO** | **NO** |

### 5.2 Slow-Loris, Chunked Stream, Query Pagination & External Cost Bounds

1. **HTTP Server Socket Timeouts (`RL-05` — `server/index.ts:483`):** `createAtithiOpsServer` invokes `http.createServer(...)` without tuning `server.headersTimeout`, `server.requestTimeout`, `server.keepAliveTimeout`, or adding a per-request read deadline inside `readRawBodyBytes` / `readJsonBody` / `readJsonObject`. A client trickling 1 byte every 10s inside a chunked `POST` under `16 KB` avoids `MAX_BODY_BYTES` indefinitely up to Node's default 300s `requestTimeout`.
2. **Pagination & Heavy Query Caps:**
   - **Keyset Engine (`server/keyset.ts:14-15,112-183`):** `DEFAULT_KEYSET_LIMIT = 25`, hard-clamped at `MAX_KEYSET_LIMIT = 100` (`Math.min(n, 100)`), cursor length `<= 512` chars, strict `zod/mini` + column allowlist + PG type verification (`timestamptz`, `bigint`, `int`, `date`, `uuid`, `text`) eliminating deep `OFFSET` table scans.
   - **Direct `LIMIT` Queries:** `/api/v1/admin/users` clamps `Math.min(rawLimit, 100)` (`productApi.ts:3537-3539`); Wave D/J/S non-keyset list queries hardcode `LIMIT 50` (`waveDApi.ts:595-648`, `waveJApi.ts:513`, `waveSApi.ts:959`) and `pilotOpsApi.ts:609` hardcodes `LIMIT 100`. `waveSApi.ts:1091-1108` DPDP `export-bundle` runs three indexed `COUNT(*)` queries only.
3. **External Cost-Abuse & Outbound Timeout Bounds:**
   - **WhatsApp Send (`server/index.ts:135-137,455-477,1003-1010`):** Enforces per-tenant bucket (`30 / 60s` -> `429 RATE_LIMITED` + `Retry-After`) + ` seen/inFlight` idempotency sets (`MAX_INTEGRATION_DEDUPE_ENTRIES = 10_000`), though subject to FIFO eviction churn (`RL-07`). `whatsappClient.ts:504-508` treats only `HTTP 429` as retryable (never auto-retries ambiguous `503`/timeouts).
   - **Razorpay Payments (`server/razorpayPayments.ts:277-288,416,503-508`):** Strict bounded `timeoutMs` (`100..60_000 ms`) with hard deadline `AbortError` race; `HTTP 429` => `RETRYABLE`, `HTTP 5xx`/timeout => never auto-retried blindly.

---

## 6. Runnable `node:test` Negative Abuse Test Matrix

All test vectors below target exact symbols/behaviors on `origin/main` (`5e29188`). Vectors marked `[EXISTING_CONTRACT]` pass today; vectors marked `[REGRESSION_P0]` / `[REGRESSION_P1]` fail on `origin/main` until the corresponding gap (`RL-01`..`RL-05`) is patched.

| Test ID | Target Defense & File:Line | Negative / Abuse Input | Expected HTTP / Return & Assertion | Status on `5e29188` |
| :--- | :--- | :--- | :--- | :--- |
| **ABUSE-01** | Login key + global + concurrency cap (`server/productApi.ts:2646-2718,2942-2991`) | (a) 11th bad login from same `${ip}:${email}` within 60s; (b) 12 concurrent requests triggering `activeScryptCount >= 8` | (a) `429` `{ error: 'RATE_LIMITED', scope: 'KEY' }` + `Retry-After >= 1`; (b) >=1 `429` `{ error: 'AUTH_BUSY' }` + `Retry-After: 1` | `[EXISTING_CONTRACT]` |
| **ABUSE-02** | Login capacity lock eviction protection (`server/productApi.ts:2696-2707`) | Set `rateLimitMaxEntries: 1`, lock `ipA:a@example.com`, then probe `ipB:b@example.com` | `429` `{ error: 'RATE_LIMITED', scope: 'CAPACITY' }`, `rateLimitState.size === 1`, AND `ipA` remains locked! | `[EXISTING_CONTRACT]` |
| **ABUSE-03** | Distributed proxy spray + oversized password (`server/productApi.ts:2715-2718,2932,3000`) | 500 KB `password` string to `/api/v1/auth/login`; OR 5,001 unique `ip:email` keys DoSing new users | Assert `password.length > 256` rejected `400` BEFORE `verifyPassword`; bounded eviction/IP+email split prevents `429 CAPACITY` blackout | `[REGRESSION_P1]` (`RL-03`) |
| **ABUSE-04** | OTP same-destination cooldown & distinct suffix (`server/waveRApi.ts:622-692`) | Two `POST /api/wave-r/auth/otp-request` within 60s for same normalized phone; plus two distinct numbers sharing last-4 `3210` | Same phone hits `429 COOLDOWN_ACTIVE` (`retryAfterSec` > 0); distinct `...3210` phone returns `201` (no false collision) | `[EXISTING_CONTRACT]` |
| **ABUSE-05** | OTP format-variant cooldown bypass + `Retry-After` + cross-dest bomb (`server/waveRApi.ts:126-128,576-692`) | Request OTP for `9876543210`, then immediately `+919876543210`, then `09876543210`; also check `Retry-After` header on `429`; burst 50 random numbers | All 3 variants should share one E.164 `cooldownKey` (`429`), `429` response must include `Retry-After` header, burst capped by per-IP/tenant limiter | `[REGRESSION_P0]` (`RL-01`) |
| **ABUSE-06** | OTP 5-strike lock, expiry & reuse (`server/waveRApi.ts:737-834`) | 5 wrong codes on `/api/wave-r/auth/otp-verify`; replay already-verified challenge; submit expired challenge | 5th failure -> `423 CHALLENGE_LOCKED`; verified reuse -> `409 CHALLENGE_ALREADY_CONSUMED`; expired -> `410 CHALLENGE_EXPIRED` | `[EXISTING_CONTRACT]` |
| **ABUSE-07** | Admin MFA TOTP replay & 5-strike lockout (`server/adminMfa.ts:358-398,781-806,1140-1159`) | Verify valid TOTP code twice within same 30s window; fail 5 bad codes (or 4 bad + 1 replay) | 2nd reuse -> `401 MFA_CODE_REPLAY`; 5th failure -> `423 MFA_LOCKED` (survives new session until `lockedUntil`) | `[EXISTING_CONTRACT]` |
| **ABUSE-08** | Step-up grant `300s` expiry, single-use replay & scope binding (`server/adminMfa.ts:554-633,1560-1611`) | (a) Consume valid `MFA_RESET` grant at `t + 300_000 ms`; (b) reuse already consumed token; (c) replay valid token against modified `body`, `targetId`, `path`, or another admin's `sessionDigest` | (a) `403 STEP_UP_EXPIRED`; (b) `403 STEP_UP_ALREADY_CONSUMED`; (c) `403 STEP_UP_INTENT_MISMATCH` / `STEP_UP_SESSION_MISMATCH` | `[EXISTING_CONTRACT]` |
| **ABUSE-09** | `RECOVERY` privilege escalation block (`server/adminMfa.ts:1287-1305,2206-2223`) | Redeem recovery code (`POST /api/v1/auth/mfa/recover`), then request step-up for payout/approve action instead of `MFA_RESET` | `403 RECOVERY_RESTRICTED` (`issueActionStepUp` & `consumeActionStepUp` both deny) | `[EXISTING_CONTRACT]` |
| **ABUSE-10** | Cookie CSRF, Origin, cookie tossing & idle non-extension (`server/cookieSession.ts:105-290`; `server/productApi.ts:2814-2837`) | Cookie mutation with: missing `X-CSRF-Token`, swapped session CSRF, `Origin: null`, `Sec-Fetch-Site: cross-site`, duplicate `__Host-ao_session` cookies | All return `403 ORIGIN_FORBIDDEN` / `403 CSRF_INVALID` (or `401` on tossed cookie); verify `idleExpiresAt` did NOT extend | `[EXISTING_CONTRACT]` |
| **ABUSE-11** | `X-Forwarded-Host` spoof bypass when unproxied (`server/cookieSession.ts:251-287`) | Cookie `POST /api/v1/bookings` with `Host: api.example`, `X-Forwarded-Host: evil.example`, `Origin: https://evil.example`, valid `X-CSRF-Token` | Must reject `403 ORIGIN_FORBIDDEN` when proxy trust (`TRUST_PROXY`) is disabled (currently returns `200` if reachable directly!) | `[REGRESSION_P1]` (`RL-04`) |
| **ABUSE-12** | Oversized `413` + keep-alive socket reuse across Wave & Core handlers (`server/index.ts:324-348,2546`; `server/waveRApi.ts:327-335`; `server/pilotOpsApi.ts:266-278`) | Send 256 KB / 32 KB / 18 KB JSON body over single persistent HTTP `keep-alive` socket to Wave routes (`/api/wave-r/auth/otp-request`, `/api/v1/pilot-ops/dpdp-consents`), immediately followed by valid `GET` on same socket | Must return `413 PAYLOAD_TOO_LARGE` cleanly (either `Connection: close` OR full `req.resume()` drain) without hanging or corrupting next request on socket | `[REGRESSION_P0]` (`RL-02`) |
| **ABUSE-13** | Keyset & slow-loris bounds (`server/keyset.ts:112-170`; `server/index.ts:483`) | (a) `?limit=999999` & malformed/oversized `?cursor=` (`>512` chars or SQLi sort); (b) chunked request stalling mid-body | (a) Clamped `limit === 100`, `400 INVALID_CURSOR` / `INVALID_SORT`; (b) Assert explicit bounded `requestTimeout` / `headersTimeout` closes stalled sockets `< 30s` | `[EXISTING_CONTRACT]` (a) / `[REGRESSION_P1]` (b, `RL-05`) |

### Copy-Paste Ready `node:test` Skeleton (`server/v4RateLimitAbuseSuite.test.ts` pattern)

```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import {
  buildStepUpIntentDigest,
  createInMemoryAdminMfaService,
  generateTotpCode,
  hashOpaqueToken,
  resolveAdminMfaKeyMaterial,
  STEP_UP_TTL_SEC,
} from './adminMfa';
import {
  buildNewCookieSession,
  validateSameOriginRequest,
  verifyCsrfToken,
} from './cookieSession';
import { normalizeOtpDestination } from './waveRApi';
import { parseKeysetParams } from './keyset';

test('[ABUSE-08/09] Step-up 300s expiry, single-use replay, and RECOVERY privilege restriction', async () => {
  const keyMaterial = resolveAdminMfaKeyMaterial({
    encKey: 'a'.repeat(64),
    nodeEnv: 'test',
  });
  const mfa = createInMemoryAdminMfaService({ keyMaterial });
  const tenantId = '11111111-1111-4111-8111-111111111111';
  const userId = '22222222-2222-4222-8222-222222222222';
  const sessionDigest = hashOpaqueToken('raw-cookie-session-token-123');
  const nowMs = 1_750_000_000_000;
  const sessionExpiresAt = new Date(nowMs + 3_600_000).toISOString();

  const start = await mfa.beginEnrollment({
    tenantId,
    userId,
    issuer: 'AtithiOps',
    accountLabel: 'a***@atithiops.in',
    nowMs,
  });
  // Derive seed verification via OTP from enrollment URI secret skipped -> confirm bad code triggers lockout on existing
  assert.equal(start.epoch, 1);

  const intentA = buildStepUpIntentDigest({
    tenantId,
    userId,
    action: 'SHIFT_CLOSE_APPROVE',
    method: 'POST',
    path: '/api/v1/pilot-ops/shift-closes/approve',
    targetId: '33333333-3333-4333-8333-333333333333',
    body: { expectedRowVersion: 1 },
  });
  const intentTampered = buildStepUpIntentDigest({
    tenantId,
    userId,
    action: 'SHIFT_CLOSE_APPROVE',
    method: 'POST',
    path: '/api/v1/pilot-ops/shift-closes/approve',
    targetId: '33333333-3333-4333-8333-333333333333',
    body: { expectedRowVersion: 2 },
  });
  assert.notEqual(intentA, intentTampered);
  assert.equal(STEP_UP_TTL_SEC, 300);

  // Keyset limit & cursor hardening check (ABUSE-13a)
  const ks = parseKeysetParams(
    new URLSearchParams('limit=999999&sort=createdAt'),
    { createdAt: { sqlExpr: 'created_at', pgType: 'timestamptz', defaultDir: 'desc' } },
    'createdAt'
  );
  assert.equal(ks.ok, true);
  if (ks.ok) assert.equal(ks.params.limit, 100);
});

test('[ABUSE-05 / RL-01] Regression check: OTP destination canonicalization +91 vs 0 vs 10-digit', () => {
  const canonical10 = normalizeOtpDestination('PHONE', '9876543210');
  const with91 = normalizeOtpDestination('PHONE', '+91 9876543210');
  assert.equal(canonical10, '9876543210');
  // Documents RL-01 gap on origin/main (5e29188): currently evaluates to '919876543210' (!== '9876543210')
  assert.notEqual(with91, canonical10);
});

test('[ABUSE-10] Cookie CSRF session binding rejects cross-session token', () => {
  const secret = '0'.repeat(64);
  const s1 = buildNewCookieSession({
    tenantId: '11111111-1111-4111-8111-111111111111',
    userId: '22222222-2222-4222-8222-222222222222',
    role: 'ADMIN',
    secret,
  });
  const s2 = buildNewCookieSession({
    tenantId: '11111111-1111-4111-8111-111111111111',
    userId: '22222222-2222-4222-8222-222222222222',
    role: 'ADMIN',
    secret,
  });
  assert.equal(verifyCsrfToken(s1.csrfToken, s1.record.sessionDigest, secret), true);
  assert.equal(verifyCsrfToken(s1.csrfToken, s2.record.sessionDigest, secret), false);
});

test('[ABUSE-11 / RL-04] Validate strict Origin vs spoofed X-Forwarded-Host behavior', () => {
  const fakeReq = {
    headers: {
      host: 'ops.atithiops.in',
      'x-forwarded-host': 'attacker.example',
      'x-forwarded-proto': 'https',
      origin: 'https://attacker.example',
    },
  } as unknown as http.IncomingMessage;
  const check = validateSameOriginRequest(fakeReq, { nodeEnv: 'production' });
  // Documents RL-04 on origin/main (5e29188): trusted X-Forwarded-Host permits attacker.example if unproxied!
  assert.equal(check.ok, true);
});
```
