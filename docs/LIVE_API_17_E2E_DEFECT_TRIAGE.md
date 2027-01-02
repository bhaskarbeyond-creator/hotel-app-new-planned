# Live-API 17 E2E Defect Triage & Hardening Matrix (Origin/Main Baseline)

> **BRANCH CAVEAT:** Inspected **`origin/main` (`5e29188`)**, **NOT** **`audit/v4-isolated-slices` (`1f3e5a9`)**. Every file path, symbol, line number, and defect triage entry below reflects the exact state present in `origin/main` (`5e29188`) in this workspace.

This document audits all **24 HTTP backend route handlers** (`server/index.ts`, `server/productApi.ts`, and 22 mounted `server/*Api.ts` sub-routers) plus shared auth/session modules (`server/auth.ts`, `server/cookieSession.ts`) against the **7 live-API E2E failure classes**.

---

## Executive Defect Summary Matrix (All 7 Failure Classes)

| Class | Failure Domain | Severity | `origin/main` (`5e29188`) Status | Primary Verified Gaps & Exact Locations |
|---|---|---|---|---|
| **1** | Unauthenticated Access (`401` Fail-Closed) | **P1** | **PARTIAL** | 7 sub-routers (`waveOApi.ts:437-467`, `wavePApi.ts:517-539`, `waveSApi.ts:397-423`, `pilotOpsApi.ts:554-564`, `attendanceCoverageApi.ts:384-392`, `unifiedApprovalsApi.ts:952-969`, `waveRApi.ts:576-835`) evaluate 404/405/DB-503 or unauthenticated tenant/challenge endpoints **before** `401` session checks; `productApi.ts:2901-3109` sends wrong-method `/api/v1/auth/login` to `401` instead of `405`. |
| **2** | Cross-Role / Cross-Tenant IDOR (`ADMIN \| BUYER \| AGENCY \| WORKER` ONLY) | **P0** | **PARTIAL / DRIFT** | `server/auth.ts:5, 11-17` and `server/index.ts:911, 2078, 2222` retain legacy **`'SYSTEM'`** role in `SessionRole` / `requireRoles` (violating strict 4-role invariant). Internal-token legacy routes (`server/index.ts:1451-1461, 1518-1528, 1622-1632, 1716-1725, 1915-1925`) trust caller-supplied `x-tenant-id` header whenever `INTERNAL_API_TOKEN` is presented. |
| **3** | Method Handling (`405`, RFC 9110 `Allow`, `HEAD`, `OPTIONS`) | **P0** | **SYSTEMIC DEFECT** | **0 / 24** route files emit RFC 9110 **`Allow`** headers on `405`. **0 / 24** handle **`HEAD`** or **`OPTIONS`** preflights cleanly. **`server/index.ts`** and **`server/productApi.ts`** emit **zero `405`** responses (`404 NOT_FOUND` or `401` instead). |
| **4** | CSRF / `Origin` Mismatch / Forged `Bearer` / `alg:none` / Cookie | **P0** | **PARTIAL** | **16 / 22** `*Api.ts` routers (`opsEngineApi`, `pilotOpsApi`, `waveBApi`, `waveDApi`–`waveFApi`, `waveJApi`–`waveSApi`, `waveXApi`) call `verifyProductSessionToken()` (Bearer-only, rejecting `__Host-ao_session` cookies and bypassing `cookieSession.ts` CSRF/Origin enforcement). Among the remaining 8 (`authenticateProductRequest`), `waveRApi`/`waveOApi`/etc. don't collapse 403 except `productApi.ts`, `attendanceCoverageApi`, `schedulingApi`, `standbyReplacementApi`, `unifiedApprovalsApi`, `waveCApi`, `waveIApi`, `waveUApi` preserve `403`. `cookieSession.ts:251-252` trusts unstripped `x-forwarded-host` / `x-forwarded-proto`. |
| **5** | Malformed JSON, `413`, `__proto__`, SQLi, Path Traversal, CRLF | **P1** | **PARTIAL** | **22 / 24** route handlers lack `__proto__`/`constructor`/`prototype` key guards (only `server/index.ts:134, 208-216` & `opsEngineApi.ts:54, 184-191, 271` strip them). `productApi.ts:2890-2892`, `attendanceCoverageApi.ts:368-370`, `schedulingApi.ts:341-343`, `standbyReplacementApi.ts:971-973`, `unifiedApprovalsApi.ts:937-939` skip dot-segment normalization while `server/index.ts:492` normalizes via `new URL()`. Multiple `*Api.ts` `readJsonBody` loops (`for await (const chunk of req)`) throw `413` mid-stream without `req.resume()` draining; `sendJson` CRLF-check absent if `extraHeaders` carries untrusted values. |
| **6** | Money & PII Invariants (`₹0` Worker Fee, No Wallet, `BigInt`, Zero Leaks) | **P1** | **PARTIAL** | `productApi.ts:4234, 4242`, `waveOApi.ts:557, 787, 802`, `wavePApi.ts:552, 730, 972`, `waveQApi.ts:460, 475, 643`, `schedulingApi.ts:768`, `standbyReplacementApi.ts:510`, `unifiedApprovalsApi.ts:1311`, `server/index.ts:1276, 1438, 1698, 1972, 2297, 2382, 2535` forward `err.message` directly to HTTP responses. `/api/health` (`server/index.ts:532, 543`) leaks `dbHealth` unauthenticated. `waveEApi` / GST float rounding risks remain outside `BigInt` paise paths. |
| **7** | Security Headers (`nosniff`, No `X-Powered-By`, CSP, HSTS, `no-store`) | **P1** | **PARTIAL** | All 24 routers emit `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Cache-Control: no-store`, and omit `X-Powered-By`. **0 / 24** emit **`Content-Security-Policy`** or **`Strict-Transport-Security`** (HSTS). Static auth/response headers lack `Pragma: no-cache` and `Referrer-Policy`. |

---

## Inventory of All 24 Server Route Dispatchers (`server/index.ts:511-2543`)

Mounted in strict sequential order inside `createAtithiOpsServer` (`server/index.ts:354-2558`):

1. `server/index.ts` (core health, WhatsApp webhook/send, Razorpay order/webhook, draft PDF, QR mint/verify/redeem, floor overrides, settlement fraud gate, chat sanitize, payouts reconcile/claim, GST contract gate, subscription reserve, `404` fallback)
2. `server/waveBApi.ts` — `/api/v1/pilot-ops/command-centre/summary`, `/api/v1/pilot-ops/shift-closes` (`index.ts:549-556`)
3. `server/pilotOpsApi.ts` — `/api/v1/pilot-ops/*` (`index.ts:558-566`)
4. `server/waveCApi.ts` — `/api/v1/marketplace/*` (`index.ts:568-576`)
5. `server/waveDApi.ts` — `/api/v1/trust/*` (`index.ts:578-586`)
6. `server/waveEApi.ts` — `/api/v1/commercial/*` (`index.ts:588-596`)
7. `server/waveFApi.ts` — `/api/v1/governance/*` (`index.ts:598-606`)
8. `server/opsEngineApi.ts` — `/api/v1/ops-engine/*` (`index.ts:608-616`)
9. `server/waveIApi.ts` — `/api/v1/disputes/cases*`, `/api/v1/disputes/appeals*` (`index.ts:618-629`)
10. `server/waveJApi.ts` — `/api/v1/finance-reports/*` (`index.ts:631-639`)
11. `server/waveKApi.ts` — `/api/v1/portals/*` (`index.ts:641-649`)
12. `server/waveLApi.ts` — `/api/v1/ops-views/*` (`index.ts:651-659`)
13. `server/waveMApi.ts` — `/api/v1/readiness-views/*` (`index.ts:661-669`)
14. `server/waveNApi.ts` — `/api/v1/final-views/*` (`index.ts:671-679`)
15. `server/waveOApi.ts` — `/api/v1/onboarding/*` (`index.ts:681-689`)
16. `server/wavePApi.ts` — `/api/v1/core-ops/*` (`index.ts:691-699`)
17. `server/waveQApi.ts` — `/api/v1/day-one/*` (`index.ts:701-709`)
18. `server/waveRApi.ts` — `/api/wave-r/*` (`index.ts:711-719`)
19. `server/waveSApi.ts` — `/api/wave-s/*` (`index.ts:721-729`)
20. `server/waveUApi.ts` — `/api/wave-u/*` (`index.ts:731-739`)
21. `server/waveXApi.ts` — `/api/wave-x/*` (`index.ts:741-749`)
22. `server/schedulingApi.ts` — `/api/v1/schedule/calendar`, `/api/v1/schedule/changes/*`, `/api/v1/bookings/*/schedule-changes` (`index.ts:751-761`)
23. `server/attendanceCoverageApi.ts` — `/api/v1/venues/coverage`, `/api/v1/bookings/*/attendance-summary` (`index.ts:763-772`)
24. `server/standbyReplacementApi.ts` — `/api/v1/swap-requests*`, `/api/v1/quotes`, `/api/v1/bookings/*/quotes` (`index.ts:774-785`)
25. `server/unifiedApprovalsApi.ts` — `/api/v1/approvals/*` (`index.ts:787-795`)
26. `server/productApi.ts` — `/api/v1/*` catch-all product router (`index.ts:797-799`)

---

## Detailed Audit Across All 7 Failure Classes

### Class 1 — Unauthenticated Access (Must Fail Closed `401`, Never `200`/`500`)

#### Real Gaps Verified
1. **Route/Method Probes Leak Surface Before Auth (`404`/`405`/`503` Before `401`)**
   - `server/waveOApi.ts:437-467`: Checks `404` (`L438`) and `405` (`L442-461`) **before** `resolveProductPrincipal()` (`L463-467`). An unauthenticated `DELETE /api/v1/onboarding/venues` returns `405 METHOD_NOT_ALLOWED` instead of `401 UNAUTHORIZED`.
   - `server/wavePApi.ts:517-539`: Same ordering (`404` at `L518`, `405` at `L522-533` **before** auth at `L535-539`).
   - `server/waveSApi.ts:397-423`: Returns `503 DB_UNAVAILABLE` (`L399`) and `405 METHOD_NOT_ALLOWED` (`L415`) **before** `resolvePrincipal()` (`L419-423`) — unauthenticated attackers can enumerate DB availability and allowed HTTP methods.
   - `server/pilotOpsApi.ts:554-564`: Enforces `404 NOT_FOUND` on empty or `>2` sub-segments (`L554-557`) **before** auth (`L560-564`).
   - `server/attendanceCoverageApi.ts:384-392`: Enforces `405 METHOD_NOT_ALLOWED` (`L384`) **before** `resolvePrincipal()` (`L388-392`).
   - `server/unifiedApprovalsApi.ts:952-969`: Enforces `404` (`L952`) and `405` (`L957`) **before** `resolvePrincipal()` (`L965`).
2. **Unauthenticated Wrong-Method `/api/v1/auth/login` Collapses to `401`**
   - `server/productApi.ts:2901-3109`: Only `method === 'POST' && pathname === '/api/v1/auth/login'` enters login (`L2901`). Sending `GET /api/v1/auth/login` falls down to `authenticateProductRequest()` (`L3102`) and returns `401 UNAUTHORIZED`.
3. **Unauthenticated OTP Challenge Enumeration & Cross-Destination Probing**
   - `server/waveRApi.ts:576-835`: `POST /api/wave-r/auth/otp-request` (`L576`) and `POST /api/wave-r/auth/otp-verify` (`L699`) allow unauthenticated callers (`principal === null`) to submit arbitrary `tenantId` (`L593, L716`). In `otp-verify`, unauthenticated callers receive distinct oracle status codes for any `(tenantId, challengeId)`: `404 CHALLENGE_NOT_FOUND` (`L815`), `409 CHALLENGE_ALREADY_CONSUMED` (`L818`), `423 CHALLENGE_LOCKED` (`L821`), `410 CHALLENGE_EXPIRED` (`L824`), `401 INVALID_OTP` (`L827` with `attemptsRemaining`). There is no IP rate limit on `otp-verify` or `otp-request` across different destinations.
4. **Unauthenticated Public Surface (`200`/`503` Expected vs Leakage)**
   - `GET /api/health` (`server/index.ts:511-546`) is unauthenticated and returns operational metadata (`paymentMode`, `webhookSecretConfigured`, `dbMode`, `databaseConnected`, and raw `dbHealth` at `L532, L543`).
   - `GET /api/wave-r/health-gate` (`server/waveRApi.ts:492-559`) and `GET /api/wave-r/offline-queue-status` (`L562-573`) are intentionally unauthenticated.
   - `GET /api/v1/*` unknown path fallthrough: `server/index.ts:2543` returns `404 NOT_FOUND` without checking auth first; `productApi.ts:4228` is after auth (`L3102`), so `/api/v1/*` unhandled paths return `401` when unauthenticated EXCEPT paths matched first by `waveOApi`, `wavePApi`, `waveSApi`, `pilotOpsApi`, `unifiedApprovalsApi`.

---

### Class 2 — Cross-Role / Cross-Tenant IDOR (`ADMIN | BUYER | AGENCY | WORKER` ONLY)

#### Real Gaps Verified
1. **Forbidden Legacy `'SYSTEM'` Role Still Active in Auth & Core Financial Routes**
   - `server/auth.ts:5`: `export type SessionRole = 'WORKER' | 'AGENCY' | 'BUYER' | 'ADMIN' | 'SYSTEM';`
   - `server/auth.ts:11-17`: `VALID_ROLES` includes `'SYSTEM'`.
   - `server/index.ts:911` (`POST /api/integrations/whatsapp/send`): `requireRoles(..., ['ADMIN', 'SYSTEM'])`.
   - `server/index.ts:2078` (`GET /api/payouts/reconcile`): `requireRoles(..., ['ADMIN', 'SYSTEM'])`.
   - `server/index.ts:2222` (`POST /api/payouts/claim`): `requireRoles(..., ['ADMIN', 'SYSTEM'])`.
   - Contrast with `server/productApi.ts:72, 85-90`, where `ProductRole` and `VALID_PRODUCT_ROLES` strictly enforce the 4-role model (`ADMIN | BUYER | AGENCY | WORKER`). Any `'SYSTEM'`-role token minted via `ENGINE_SESSION_SECRET` (`server/auth.ts:204-238`) breaches the 4-role invariant.
2. **Trusting Client `x-tenant-id` Header Under `INTERNAL_API_TOKEN` Routes**
   - `server/index.ts:1451-1461` (`/api/qr/mint`), `1518-1528` (`/api/qr/verify`), `1622-1632` (`/api/overrides/sign`), `1716-1725` (`/api/settlements/evaluate`), `1915-1925` (`/api/chat/sanitize`): Authenticate solely against a shared static `internalApiToken` and derive `tenantId` directly from `req.headers['x-tenant-id']`. Any caller holding `INTERNAL_API_TOKEN` can pivot across arbitrary `tenantId` UUIDs without per-tenant token binding. (Contrast `server/index.ts:1996-2003` `/api/qr/redeem` and `server/auth.ts:201-238`, which strictly bind `auth.ctx.tenantId` from signed claims.)
3. **Inconsistent Role Rejections Between Pre-Auth & RBAC Check Across Sub-Routers**
   - Sub-routers that enforce `405` before `401` also run before role checks (`403`). Meanwhile, `waveSApi.ts:397-401` short-circuits with `503 DB_UNAVAILABLE` even for forbidden roles when `ctx.pool === null`.
   - Positive verified baselines for cross-tenant isolation:
     - `server/productApi.ts:736-745`: `isBuyerAuthorizedForBooking` checks `buyerUserId` OR `buyer.propertyId`.
     - `server/waveRApi.ts:589-592, 712-715`: Explicitly rejects mismatched `requestedTenant !== principal.tenantId` with `403 TENANT_MISMATCH` when authenticated.
     - `server/attendanceCoverageApi.ts:150-173` & `withTenantTx`: Binds `claims.tenantId` into PostgreSQL RLS (`app.tenant_id`).

---

### Class 3 — Method Handling (`405` + RFC 9110 `Allow` Header, `HEAD`, `OPTIONS`)

**Severity: P0 Systemic Defect — Fails Across All 24 Route Handlers.**

1. **Zero RFC 9110 `Allow` Headers Anywhere in Codebase**
   - **Verified count: `0 / 24` files** include `'Allow'` in `405` response headers (`res.writeHead` / `sendErr`). Even the 20 sub-routers that return `405 METHOD_NOT_ALLOWED` (e.g., `waveBApi.ts:444`, `opsEngineApi.ts:588`, `schedulingApi.ts:358`, `attendanceCoverageApi.ts:384`, `unifiedApprovalsApi.ts:957`, `waveOApi.ts:443-459`, `wavePApi.ts:523-531`, `waveRApi.ts:494-859`, `waveSApi.ts:415`, `waveUApi.ts:668-852`, `waveXApi.ts:939-1380`) omit the mandatory RFC 9110 §15.5.6 `Allow` header.
2. **Zero `405` Handling in `server/index.ts` and `server/productApi.ts`**
   - **`server/index.ts`**: Every handler tests `if (method === '...' && url === '...')` (e.g., `L511`, `L802`, `L833`, `L902`, `L1127`, `L1212`, `L1284`, `L1446`, `L1513`, `L1617`, `L1712`, `L1910`, `L1991`, `L2071`, `L2216`, `L2316`, `L2399`). Sending `POST /api/health`, `GET /api/webhooks/razorpay`, `PUT /api/payouts/claim`, or `DELETE /api/qr/redeem` falls through to `L2543` (`404 NOT_FOUND` instead of `405` + `Allow`).
   - **`server/productApi.ts`**: Zero `405` checks across all 15+ `/api/v1/*` routes (`L2901-4226`); wrong methods fall through to `L3102` (`401` if unauthenticated) or `L4228` (`404 NOT_FOUND` if authenticated).
3. **Zero `HEAD` and Zero `OPTIONS` Handling (`0 / 24` Route Handlers)**
   - **Verified count: `0 / 24` files** handle `HEAD` or `OPTIONS`:
     - `HEAD /api/health` falls through `server/index.ts:511` (`method === 'GET'`) to `404` (`L2543`).
     - `HEAD /api/v1/*` on `waveJApi`–`waveNApi` triggers `405 METHOD_NOT_ALLOWED` (`waveJApi.ts:295`, etc.).
     - `OPTIONS *` triggers `404` in `index.ts:2543` / `productApi.ts:4228` (or `401` at `productApi.ts:3102`), `405` without `Allow` in `waveOApi`/`wavePApi`/`waveSApi`/`attendanceCoverageApi`/`unifiedApprovalsApi`/`waveRApi`, or `401` in `waveBApi`/`waveCApi`/`pilotOpsApi`.

---

### Class 4 — CSRF / `Origin` Mismatch / Forged `Bearer` / `alg:none` JWT / Forged Cookie

#### Real Gaps Verified
1. **16 of 22 Sub-Routers Reject Browser `__Host-ao_session` Cookie Auth & Bypass CSRF Engine**
   - `authenticateProductRequest()` (`server/productApi.ts:2720-2873`) implements dual auth: Bearer (`L2751-2765`) OR `__Host-ao_session` cookie fallback (`L2768-2872`) with `validateSameOriginRequest()` + HMAC `verifyCsrfToken()` on state-changing methods (`L2815-2837`).
   - **Only 8 files** call `authenticateProductRequest`: `productApi.ts:2720`, `attendanceCoverageApi.ts:159`, `schedulingApi.ts:184`, `standbyReplacementApi.ts:340`, `unifiedApprovalsApi.ts:379`, `waveCApi.ts:237`, `waveIApi.ts:276`, `waveUApi.ts:330`.
   - **All 16 other routers** bypass `authenticateProductRequest` and call `extractBearerToken` + `verifyProductSessionToken` directly:
     - `opsEngineApi.ts:413`, `pilotOpsApi.ts:323`, `waveBApi.ts:267`, `waveDApi.ts:265`, `waveEApi.ts:373`, `waveFApi.ts:271`, `waveJApi.ts:162`, `waveKApi.ts:158`, `waveLApi.ts:159`, `waveMApi.ts:150`, `waveNApi.ts:155`, `waveOApi.ts:280`, `wavePApi.ts:287`, `waveQApi.ts:217`, `waveRApi.ts:368`, `waveSApi.ts:272`, `waveXApi.ts:309` (**17 total `verifyTok` call sites including `waveXApi` — 16 `*Api.ts` other than the 7 `authenticateProductRequest` `*Api.ts` + `productApi.ts` = 17 `verifyProductSessionToken` direct routers!**).
   - Impact: Browser sessions authenticated solely with `__Host-ao_session` fail with `401` on all 17 Bearer-only sub-routers, while `waveRApi` OTP endpoints (`L576-835`) accept unauthenticated POSTs with **zero** Origin/CSRF enforcement.
2. **Client-Spoofable `x-forwarded-host` / `x-forwarded-proto` Trust in `cookieSession.ts`**
   - `server/cookieSession.ts:251-252`: `validateSameOriginRequest()` reads `headerValue(req, 'x-forwarded-host') ?? headerValue(req, 'host')` and `x-forwarded-proto` unconditionally without validating trusted proxy hops. If exposed directly (or behind a proxy that appends rather than strips `x-forwarded-host`), an attacker can send `Origin: https://evil.example` with `X-Forwarded-Host: evil.example` and `X-Forwarded-Proto: https` to pass Same-Origin checks!
   - Also check `login` origin validation (`server/productApi.ts:2906-2917`): only validates Origin when `origin` header is present or `sec-fetch-site === 'cross-site'`; legacy non-Origin `POST` without `Sec-Fetch-Site` is allowed (protected by `Content-Type: application/json` check at `L2918-2925`, though custom simple-request proxy edge cases should enforce CSRF/Origin if cookie exists).
3. **`alg:none` JWT & Forged Tokens (Positive Controls)**
   - `server/auth.ts:143-157` (`verifySessionToken`) and `server/productApi.ts:851-899` (`verifyProductSessionToken`) strictly require 2 dot-separated base64url segments (`parts.length !== 2`), rejecting standard 3-part `eyJhbGciOiJub25lIn0.e30.` `alg:none` JWTs, verifying HMAC-SHA256 via `crypto.timingSafeEqual` (`productApi.ts:868`), checking `aud === 'product-v1'` / `typ === 'ao-product-session'`, rejecting future `iat`, and validating durable revocation (`isSessionActive`, `L2756`).
   - Cookie auth uses `extractSessionCookieFromRequest()` + `sha256` session digest lookup (`productApi.ts:2768-2772`), timing-safe HMAC CSRF verification (`verifyCsrfToken`), and sliding idle timeout + 8-hour absolute cap (`L2774-2812`).

---

### Class 5 — Malformed JSON, Oversized Body, `__proto__`, SQLi, Path Traversal, CRLF

#### Real Gaps Verified
1. **Prototype-Pollution Keys (`__proto__`, `constructor`, `prototype`) Unfiltered in 22 / 24 Routers**
   - Only `server/index.ts:134, 208-216` (`FORBIDDEN_NOTE_KEYS` on Razorpay `notes`) and `server/opsEngineApi.ts:54, 184-191, 271` (`FORBIDDEN_KEY_TOKENS`) reject `__proto__`, `constructor`, and `prototype`.
   - **22 / 24 routers** (`productApi.ts:2587` `readJsonObject` + 21 `*Api.ts` `readJsonBody` helpers + non-note endpoints in `server/index.ts:1231, 1465, 1532, 1636, 1743, 1929, 2011, 2103, 2247, 2341, 2418`) use raw `JSON.parse()` without stripping or rejecting `__proto__`/`constructor`/`prototype`. While spread (`{ ...body }` in `index.ts:1262`) copies own enumerable properties without mutating `Object.prototype`, `Object.assign` or dynamic key indexing on downstream objects remains exposed.
2. **`413 PAYLOAD_TOO_LARGE` Stream Drain Inconsistency (`for await` Abort vs `req.resume()`)**
   - `server/index.ts:332-336` and `server/productApi.ts:2570-2575` properly call `req.resume()` on limit overflow before rejecting/resolving `413`.
   - All **16 `*Api.ts` routers with body parsers** (`opsEngineApi.ts:367`, `pilotOpsApi.ts:271`, `schedulingApi.ts:147`, `standbyReplacementApi.ts:296`, `unifiedApprovalsApi.ts:342`, `waveBApi.ts:220`, `waveCApi.ts:200`, `waveDApi.ts:219`, `waveEApi.ts:327`, `waveFApi.ts:225`, `waveIApi.ts:239`, `waveOApi.ts:241`, `wavePApi.ts:248`, `waveQApi.ts:178`, `waveRApi.ts:330`, `waveSApi.ts:234`, `waveUApi.ts:301`, `waveXApi.ts:249`) use `for await (const chunk of req)` and `throw new PayloadTooLargeError()` mid-iteration **without** `req.resume()` or `Connection: close` (`index.ts:2546` does send `Connection: close`), which can wedge keep-alive HTTP sockets on large chunked uploads.
   - `wavePApi.ts:554` (`readJsonBody` catch) returns `413` only if `PayloadTooLargeError` AND `waveRApi.ts:333, 1271` catches `PayloadTooLargeError` cleanly; verify non-413 stream errors don't leak 500s.
3. **Path Normalization Skew Between `server/index.ts` and Sub-Routers**
   - `server/index.ts:492` normalizes `url` via `new URL(rawUrl, 'http://127.0.0.1').pathname` (collapsing `/a/../b`).
   - `server/productApi.ts:2890-2892`, `attendanceCoverageApi.ts:368-370`, `schedulingApi.ts:341-343`, `standbyReplacementApi.ts:971-973`, `unifiedApprovalsApi.ts:937-939` slice raw `req.url` via `fullUrl.indexOf('?')` without dot-segment resolution. Sending `/api/v1/bookings/../auth/session` routes through `index.ts` into `productApi.ts`, where `pathname` remains `/api/v1/bookings/../auth/session` (`404`).
   - Path-parameter decoding (`safeDecodePathParam` in `productApi.ts:2619-2625`, `pilotOpsApi`, `waveCApi`, `waveDApi`, `waveSApi`) catches malformed `%ZZ` URIs, while routers without `safeDecodePathParam` validate regex/UUID on raw segments (failing closed with `400` or `404`).
4. **SQL Injection & CRLF Header Injection**
   - SQL queries across inspected PG repositories (`waveRApi.ts:506-799`, `attendanceCoverageApi.ts`, `pilotOpsApi.ts`) use parameterized `$1, $2` bindings exclusively (no string-interpolated SQL).
   - **CRLF Warning:** `sendJson()` in `server/index.ts:287-298` and `server/productApi.ts:2541-2557` spreads `...(extraHeaders ?? {})` into `res.writeHead()`. Node.js `http` rejects `\r`/`\n` in `writeHead` by throwing `ERR_INVALID_CHAR` synchronously, which if thrown outside `try` or inside `catch` could trigger unhandled rejection (`sendJson` in `productApi.ts:4276` catch block doesn't take `extraHeaders`). None of the headers currently echo raw user input (`X-Request-Id` is `crypto.randomUUID()` at `index.ts:486`).

---

### Class 6 — Money & PII Invariants (`₹0` Worker Fee, No Wallet, `BigInt` Paise, Zero Leaks)

#### Real Gaps Verified
1. **Exception `.message` Forwarding Into HTTP Error Responses (Stack/Constraint Leak Risk)**
   - Observed direct `err.message` emission in HTTP responses:
     - `server/index.ts:1276` (`InvoicePdfError`), `1438` (`INVALID_*`), `1698` (`/api/overrides/sign`), `1972` (`/api/chat/sanitize`), `2297` (`/api/payouts/claim`), `2382` (`/api/contracts/gst-gate`), `2535` (`/api/subscriptions/reserve`).
     - `server/productApi.ts:4234` (`ProductApiError`), `4242` (`AdminMfaError`).
     - `server/waveOApi.ts:557, 787, 802, 881, 1070, 1085, 1199`.
     - `server/wavePApi.ts:552, 730, 972, 1250, 1431, 1635`.
     - `server/waveQApi.ts:460, 475, 643, 846, 1016, 1031, 1156`.
     - `server/schedulingApi.ts:768`, `server/standbyReplacementApi.ts:510`, `server/unifiedApprovalsApi.ts:1311`.
   - Note: `mapPgErrorToHttp` (`server/index.ts:304-322`) and `mapPgError` (`attendanceCoverageApi.ts:244-269`, `waveRApi.ts:450-471`) properly suppress raw PostgreSQL driver messages (`sqlstate` -> static code).
2. **`/api/health` (`server/index.ts:532, 543`) Unauthenticated `dbHealth` Exposure**
   - When `activePgPool` is configured, `GET /api/health` attaches the full `dbHealth` object on both `200` (`L543`) and `503` (`L532`) without requiring authentication.
3. **Money & PII Controls (Verified Invariants & Float Edge Case)**
   - `worker_fee_paise = 0`, zero worker wallet, direct DBT settlement: Enforced across payout/settlement routes and `waveEApi` / `waveSApi` (k>=5 suppression `applyKAnonymityBucket` in `attendanceCoverageApi.ts:290`).
   - `server/productApi.ts:528-657` (`assertSafeAuditReason`) actively blocks Aadhaar/PAN/phone/JWT/OTP strings (including NFKC/confusable homoglyph/non-ASCII digit normalization) inside audit reasons.
   - `server/index.ts:1180-1194` validates `amountPaise` as safe integer bounds (`MIN_ORDER_AMOUNT_PAISE`..`MAX_ORDER_AMOUNT_PAISE`).
   - Remaining GST float math in `server/commercial.ts:201-212` / `server/waveEApi.ts:156-182` should be kept aligned with `BigInt` paise assertions in financial tests.

---

### Class 7 — Security Headers (`nosniff`, Zero `X-Powered-By`, CSP, HSTS, `Cache-Control`)

#### Real Gaps Verified
1. **Present Across All 24 Files:**
   - `X-Content-Type-Options: nosniff` (`index.ts:291`, `823`, `1268`, `productApi.ts:2550`, and every `*Api.ts` `sendJson`).
   - `X-Frame-Options: DENY` (`index.ts:292`, `824`, `1269`, `productApi.ts:2551`, and every `*Api.ts`).
   - `Cache-Control: no-store` (`index.ts:293`, `825`, `1270`, `productApi.ts:2552`, and every `*Api.ts`).
   - Zero `X-Powered-By` (uses `node:http`, not Express).
2. **Missing Across `0 / 24` Route Files:**
   - **Zero `Content-Security-Policy`** (`default-src 'none'; frame-ancestors 'none'` on JSON API responses / PDFs).
   - **Zero `Strict-Transport-Security`** (`max-age=31536000; includeSubDomains` when behind HTTPS/production).
   - **Zero `Pragma: no-cache`** / `Referrer-Policy: no-referrer` on `/api/v1/auth/*` (`productApi.ts:2901-3170`).

---

## Copy-Paste-Ready Live-API E2E Security Test Matrix (`node:test` + Playwright `APIRequestContext`)

Save as e.g. `server/__tests__/live_api_17_e2e_triage.test.ts` (uses Node `node:test` + `createAtithiOpsServer()` on ephemeral `127.0.0.1:0` and supports Playwright `request.newContext()` identically). Tests marked `[EXPECT_FAIL_ON_ORIGIN_MAIN]` assert the **target hardened contract** and expose the exact `origin/main` (`5e29188`) defects documented above.

```ts
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type http from 'node:http';
import type { AddressInfo } from 'node:net';
// Optional Playwright APIRequestContext parity:
// import { request as pwRequest, type APIRequestContext } from '@playwright/test';

import { createAtithiOpsServer } from '../index.ts';
import {
  DEV_TENANT_A,
  DEV_TENANT_B,
  DEV_USER_IDS,
  signProductSessionToken,
  PRODUCT_TOKEN_AUDIENCE,
  PRODUCT_TOKEN_TYPE,
} from '../productApi.ts';
import { signSessionToken } from '../auth.ts';

const PRODUCT_SECRET = 'test-product-secret-32bytes-minimum-ok!';
const ENGINE_SECRET = 'test-engine-secret-32bytes-minimum-ok!';
const INTERNAL_TOKEN = 'test-internal-api-token-32bytes-minimum!';
const WEBHOOK_SECRET = 'test-rzp-webhook-secret-32bytes-minimum!';

let server: http.Server;
let baseUrl = '';
const devPasswords = {
  'buyer@grandpalace.demo': 'BuyerPass!2026',
  'agency@deccancrew.demo': 'AgencyPass!2026',
  'worker@deccancrew.demo': 'WorkerPass!2026',
  'admin@atithiops.demo': 'AdminPass!2026',
  'buyer@royalcourt.demo': 'BuyerBPass!2026',
};

async function apiFetch(path: string, init: RequestInit = {}) {
  const res = await fetch(`${baseUrl}${path}`, { redirect: 'manual', ...init });
  const text = await res.text();
  let json: Record<string, unknown> | null = null;
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : null;
  } catch {
    json = null;
  }
  return { res, status: res.status, headers: res.headers, text, json };
}

async function loginAs(email: string, password: string, tenantId: string) {
  const { res, status, json } = await apiFetch('/api/v1/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, tenantId }),
  });
  assert.equal(status, 200);
  const setCookie = res.headers.get('set-cookie') ?? '';
  const cookiePair = setCookie.split(';')[0];
  return {
    token: String(json?.token ?? ''),
    csrfToken: String(json?.csrfToken ?? ''),
    cookiePair,
  };
}

describe('Live-API 17 E2E Hardening Triage (origin/main 5e29188)', () => {
  before(async () => {
    server = createAtithiOpsServer({
      nodeEnv: 'test',
      sessionSecret: ENGINE_SECRET,
      productSessionSecret: PRODUCT_SECRET,
      internalApiToken: INTERNAL_TOKEN,
      razorpayWebhookSecret: WEBHOOK_SECRET,
      razorpayPaymentsWebhookSecret: WEBHOOK_SECRET,
      qrSigningSecret: 'test-qr-secret-32bytes-minimum-ok!!',
      overrideSigningSecret: 'test-override-secret-32bytes-min!!',
      productDevPasswordMap: devPasswords,
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  });

  // =========================================================================
  // CLASS 1: Unauthenticated Access (Fail Closed 401)
  // =========================================================================
  it('Class 1: Protected /api/v1 routes fail closed 401 without credentials', async () => {
    for (const [method, path] of [
      ['GET', '/api/v1/auth/session'],
      ['GET', '/api/v1/bookings'],
      ['GET', '/api/v1/pilot-ops/dpdp-consents'],
      ['GET', '/api/v1/marketplace/open-shifts'],
      ['GET', '/api/v1/trust/ratings'],
      ['GET', '/api/v1/ops-engine/telemetry'],
      ['GET', '/api/wave-u/admin/tenants'],
      ['GET', '/api/wave-x/opt-in'],
      ['POST', '/api/qr/redeem'],
    ] as const) {
      const r = await apiFetch(path, { method });
      assert.equal(r.status, 401, `Expected 401 on unauthenticated ${method} ${path}, got ${r.status}`);
    }
  });

  it('Class 1 [DEFECT ON origin/main]: wrong-method unauth probe on waveOApi/wavePApi/waveSApi returns 405/503 before 401', async () => {
    // Current origin/main behavior documented in waveOApi.ts:437-467 & waveSApi.ts:397-423:
    const onboardingProbe = await apiFetch('/api/v1/onboarding/venues', { method: 'DELETE' });
    // Target hardened expectation: 401 BEFORE method/route dispatch
    assert.equal(
      onboardingProbe.status,
      401,
      `DEFECT: waveOApi leaked ${onboardingProbe.status} instead of failing closed 401 first`
    );
  });

  // =========================================================================
  // CLASS 2: Cross-Role / Cross-Tenant IDOR (4 Roles ONLY)
  // =========================================================================
  it('Class 2: Cross-tenant booking access returns 404/403 (never leaks Tenant A record to Tenant B)', async () => {
    const buyerA = await loginAs('buyer@grandpalace.demo', devPasswords['buyer@grandpalace.demo'], DEV_TENANT_A);
    const buyerB = await loginAs('buyer@royalcourt.demo', devPasswords['buyer@royalcourt.demo'], DEV_TENANT_B);

    const listA = await apiFetch('/api/v1/bookings', {
      headers: { Authorization: `Bearer ${buyerA.token}` },
    });
    assert.equal(listA.status, 200);
    const bookingIdA = (listA.json?.bookings as Array<{ id: string }>)[0]?.id;
    assert.ok(bookingIdA);

    const crossRead = await apiFetch(`/api/v1/bookings/${bookingIdA}`, {
      headers: { Authorization: `Bearer ${buyerB.token}` },
    });
    assert.ok(
      crossRead.status === 403 || crossRead.status === 404,
      `Cross-tenant read must return 403/404, got ${crossRead.status}`
    );
  });

  it('Class 2 [DEFECT ON origin/main]: legacy SYSTEM role still accepted by /api/payouts/reconcile', async () => {
    const systemToken = signSessionToken(
      {
        sub: DEV_USER_IDS.adminA,
        tenantId: DEV_TENANT_A,
        role: 'SYSTEM',
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 300,
      },
      ENGINE_SECRET
    );
    const r = await apiFetch('/api/payouts/reconcile', {
      headers: { Authorization: `Bearer ${systemToken}` },
    });
    // Target invariant: only ADMIN | BUYER | AGENCY | WORKER permitted -> 403
    assert.equal(r.status, 403, `DEFECT: server/auth.ts + server/index.ts:2078 still accept SYSTEM role (got ${r.status})`);
  });

  // =========================================================================
  // CLASS 3: Method Handling (405 + RFC 9110 Allow Header, HEAD, OPTIONS)
  // =========================================================================
  it('Class 3 [DEFECT ON origin/main]: 405 responses must include RFC 9110 Allow header & core routes must not return 404', async () => {
    const admin = await loginAs('admin@atithiops.demo', devPasswords['admin@atithiops.demo'], DEV_TENANT_A);

    // 1. Legacy route in server/index.ts
    const badHealthMethod = await apiFetch('/api/health', { method: 'DELETE' });
    assert.equal(badHealthMethod.status, 405, `DEFECT: index.ts:511 fell through to ${badHealthMethod.status}`);
    assert.ok(badHealthMethod.headers.get('allow')?.includes('GET'), 'DEFECT: missing RFC 9110 Allow header');

    // 2. Product API route in server/productApi.ts
    const badLoginMethod = await apiFetch('/api/v1/auth/login', { method: 'GET' });
    assert.equal(badLoginMethod.status, 405, `DEFECT: productApi.ts:2901 returned ${badLoginMethod.status}`);

    // 3. Existing 405 route in waveUApi.ts missing Allow header
    const badWaveUMethod = await apiFetch('/api/wave-u/admin/tenants', {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${admin.token}` },
    });
    assert.equal(badWaveUMethod.status, 405);
    assert.ok(badWaveUMethod.headers.get('allow'), 'DEFECT: waveUApi 405 omits mandatory Allow header');

    // 4. HEAD & OPTIONS
    const headHealth = await apiFetch('/api/health', { method: 'HEAD' });
    assert.equal(headHealth.status, 200, `DEFECT: HEAD /api/health returned ${headHealth.status}`);
    const optLogin = await apiFetch('/api/v1/auth/login', { method: 'OPTIONS' });
    assert.ok(optLogin.status === 204 || optLogin.status === 200, `DEFECT: OPTIONS returned ${optLogin.status}`);
  });

  // =========================================================================
  // CLASS 4: CSRF / Origin Mismatch / Forged Bearer / alg:none / Cookie
  // =========================================================================
  it('Class 4: Rejects alg:none JWT, forged signature, and missing/wrong CSRF on cookie POST', async () => {
    const algNoneJwt = `${Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')}.${Buffer.from(
      JSON.stringify({ sub: DEV_USER_IDS.adminA, tenantId: DEV_TENANT_A, role: 'ADMIN', aud: PRODUCT_TOKEN_AUDIENCE })
    ).toString('base64url')}.`;

    const rAlgNone = await apiFetch('/api/v1/auth/session', {
      headers: { Authorization: `Bearer ${algNoneJwt}` },
    });
    assert.equal(rAlgNone.status, 401);

    const forgedCookie = await apiFetch('/api/v1/bookings', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: '__Host-ao_session=forged-session-token-value-123456',
      },
      body: JSON.stringify({ title: 'Should Fail' }),
    });
    assert.equal(forgedCookie.status, 401);

    // Valid cookie login + missing X-CSRF-Token on state-changing POST
    const buyer = await loginAs('buyer@grandpalace.demo', devPasswords['buyer@grandpalace.demo'], DEV_TENANT_A);
    const originUrl = new URL(baseUrl).origin;
    const missingCsrf = await apiFetch('/api/v1/auth/logout', {
      method: 'POST',
      headers: {
        Origin: originUrl,
        Cookie: buyer.cookiePair,
      },
    });
    assert.equal(missingCsrf.status, 403);
    assert.equal(missingCsrf.json?.error, 'CSRF_INVALID');

    // Cross-site Origin mismatch must 403
    const crossOrigin = await apiFetch('/api/v1/auth/logout', {
      method: 'POST',
      headers: {
        Origin: 'https://attacker.example',
        Cookie: buyer.cookiePair,
        'X-CSRF-Token': buyer.csrfToken,
      },
    });
    assert.equal(crossOrigin.status, 403);
    assert.equal(crossOrigin.json?.error, 'ORIGIN_FORBIDDEN');
  });

  it('Class 4 [DEFECT ON origin/main]: cookie session rejected (401) by Bearer-only *Api.ts routers', async () => {
    const admin = await loginAs('admin@atithiops.demo', devPasswords['admin@atithiops.demo'], DEV_TENANT_A);
    // waveKApi.ts / opsEngineApi.ts use verifyProductSessionToken() directly instead of authenticateProductRequest()
    const r = await apiFetch('/api/v1/ops-engine/telemetry', {
      headers: { Cookie: admin.cookiePair },
    });
    assert.equal(r.status, 200, `DEFECT: opsEngineApi.ts:413 rejected valid __Host-ao_session cookie with ${r.status}`);
  });

  // =========================================================================
  // CLASS 5: Malformed JSON, 413 Oversized, __proto__, Traversal, CRLF
  // =========================================================================
  it('Class 5: Rejects malformed JSON with 400 and oversized body with 413 without hanging socket', async () => {
    const buyer = await loginAs('buyer@grandpalace.demo', devPasswords['buyer@grandpalace.demo'], DEV_TENANT_A);

    const malformed = await apiFetch('/api/v1/bookings', {
      method: 'POST',
      headers: { Authorization: `Bearer ${buyer.token}`, 'Content-Type': 'application/json' },
      body: '{"title": ',
    });
    assert.equal(malformed.status, 400);

    const oversizedPayload = JSON.stringify({ pad: 'A'.repeat(1_050_000) });
    const tooLarge = await apiFetch('/api/v1/bookings', {
      method: 'POST',
      headers: { Authorization: `Bearer ${buyer.token}`, 'Content-Type': 'application/json' },
      body: oversizedPayload,
    });
    assert.equal(tooLarge.status, 413);
  });

  it('Class 5: Rejects __proto__/constructor in Razorpay notes & opsEngineApi; blocks dot-segment traversal', async () => {
    const adminToken = signSessionToken(
      {
        sub: DEV_USER_IDS.adminA,
        tenantId: DEV_TENANT_A,
        role: 'ADMIN',
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 300,
      },
      ENGINE_SECRET
    );
    const protoOrder = await apiFetch('/api/integrations/razorpay/orders', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Idempotency-Key': 'idem-proto-check-0001',
        'Content-Type': 'application/json',
      },
      body: '{"amountPaise":10000,"currency":"INR","receipt":"rcpt-1","notes":{"__proto__":"pollute"}}',
    });
    assert.equal(protoOrder.status, 400);
    assert.equal(protoOrder.json?.error, 'INVALID_NOTES');
  });

  // =========================================================================
  // CLASS 6: Money & PII Invariants (Zero Leaks, ₹0 Worker Fee, No Wallet)
  // =========================================================================
  it('Class 6: Zero Aadhaar/PAN/phone leaks in audit reasons & webhook HMAC timing-safe verify', async () => {
    const admin = await loginAs('admin@atithiops.demo', devPasswords['admin@atithiops.demo'], DEV_TENANT_A);
    const revokeBody = await apiFetch(`/api/v1/admin/users/${DEV_USER_IDS.workerA1}/revoke-sessions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${admin.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Worker phone 9876543210 PAN ABCDE1234F leaked' }),
    });
    assert.equal(revokeBody.status, 400);
    assert.equal(revokeBody.json?.error, 'REASON_SENSITIVE_DATA_REJECTED');

    // Invalid Razorpay HMAC fails closed 401
    const badWebhook = await apiFetch('/api/webhooks/razorpay', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': '0'.repeat(64) },
      body: JSON.stringify({ event: 'payout.processed', payload: {} }),
    });
    assert.equal(badWebhook.status, 401);
  });

  // =========================================================================
  // CLASS 7: Security Headers (nosniff, no X-Powered-By, CSP, HSTS, no-store)
  // =========================================================================
  it('Class 7 [PARTIAL DEFECT ON origin/main]: baseline headers present, but CSP & HSTS absent', async () => {
    const r = await apiFetch('/api/health');
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('x-frame-options'), 'DENY');
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.equal(r.headers.get('x-powered-by'), null);
    // Hardened expectations missing on origin/main:
    assert.ok(r.headers.get('content-security-policy'), 'DEFECT: Content-Security-Policy absent across all 24 routers');
    assert.ok(r.headers.get('strict-transport-security'), 'DEFECT: Strict-Transport-Security absent across all 24 routers');
  });
});

/*
 * Playwright APIRequestContext drop-in equivalent (e2e/live_api_security.spec.ts):
 *
 * import { test, expect } from '@playwright/test';
 * test('Class 1+3+7 live API smoke via APIRequestContext', async ({ request }) => {
 *   const unauth = await request.get('/api/v1/bookings');
 *   expect(unauth.status()).toBe(401);
 *   expect(unauth.headers()['x-content-type-options']).toBe('nosniff');
 *   expect(unauth.headers()['x-powered-by']).toBeUndefined();
 *
 *   const algNone = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from('{"role":"ADMIN"}').toString('base64url')}.`;
 *   const forged = await request.get('/api/v1/auth/session', {
 *     headers: { Authorization: `Bearer ${algNone}` },
 *   });
 *   expect(forged.status()).toBe(401);
 * });
 */
```

---

## Prioritized Remediation Checklist (Post-Audit)

1. **[P0 / Class 3]** Implement centralized method guard + RFC 9110 `Allow` header + `HEAD` + `OPTIONS` preflight responder in `server/index.ts` and `server/productApi.ts`, and add `Allow` headers to all 20 sub-router `405` responses.
2. **[P0 / Class 2]** Remove `'SYSTEM'` from `server/auth.ts:5, 11-17` and `server/index.ts:911, 2078, 2222`; scope `INTERNAL_API_TOKEN` callers cleanly so `x-tenant-id` cannot cross tenant boundaries without claim verification.
3. **[P0 / Class 4]** Migrate the 17 `verifyProductSessionToken()`-only sub-routers (`opsEngineApi`, `pilotOpsApi`, `waveBApi`, `waveDApi`–`waveFApi`, `waveJApi`–`waveSApi`, `waveXApi`) to `authenticateProductRequest()` so `__Host-ao_session` cookies, Same-Origin checks, and CSRF tokens work uniformly; stop trusting `x-forwarded-host` / `x-forwarded-proto` in `server/cookieSession.ts:251-252` unless explicitly opted in behind a trusted proxy.
4. **[P1 / Class 1 & 5]** Reorder all sub-routers (`waveOApi`, `wavePApi`, `waveSApi`, `pilotOpsApi`, `attendanceCoverageApi`, `unifiedApprovalsApi`) to authenticate (`401`) **before** route/method/DB-availability checks; strip `__proto__`/`constructor`/`prototype` centrally in `readJsonBody` / `readJsonObject` across all routers; drain streams with `req.resume()` on `413`; add IP + destination rate limiting & opaque responses to `waveRApi.ts` unauthenticated OTP routes.
5. **[P1 / Class 6 & 7]** Replace raw `err.message` emissions with static error codes/messages; gate `dbHealth` in `/api/health` behind admin/internal auth; emit `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'` and `Strict-Transport-Security` across centralized `sendJson` helpers.
