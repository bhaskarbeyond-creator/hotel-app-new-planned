# AtithiOps V4 — Production Readiness Blockers Audit (Top 10: P0 -> P1)

> **Branch Caveat (`audit/v4-isolated-slices` vs `main`):** AI Studio 3 (/u/6) inspected `origin/main` (pre-Wave-C). Cross-check every citation against `audit/v4-isolated-slices` before editing.

## 1. Inspected Snapshot & Scope

- **Workspace root:** `/app/applet`
- **Git branch / commit:** `NO_GIT_BRANCH` / `NO_GIT_COMMIT` (unversioned workspace snapshot; `git status` reports `fatal: not a git repository`)
- **Primary audited files (mtime `2027-01-01T05:37:46Z`):**
  1. `server/index.ts` — 2,650 lines (`101,501` bytes)
  2. `server/productApi.ts` — 4,328 lines (`160,973` bytes)
  3. `src/views/ProductShellView.tsx` — 4,836 lines (`221,993` bytes)
- **Directly verified supporting files referenced in context:**
  - `server/adminMfa.ts` (5-strike lockout constants, lines 13–24)
  - `src/domain/pilotOpsClient.ts` (lines 250–335)
  - `src/domain/waveQClient.ts` and `src/domain/waveRClient.ts`
  - Sibling routers under `server/*.ts` checked via workspace scan for `405` and `Allow` headers.

---

## 2. Finding (a) — Every `405` Missing `Allow` Header

### Summary
- **`server/index.ts` and `server/productApi.ts` emit ZERO HTTP `405 Method Not Allowed` responses** (`0` occurrences in both files).
- **`server/` globally sets ZERO HTTP `Allow` response headers** (`0` occurrences across every `.ts` file under `server/`).

### Exact Behavior in Inspected Files
1. **`server/index.ts:530-2605`**
   - Every static route in `KNOWN_STATIC_ROUTES` (`server/index.ts:141-159`) pairs its HTTP method and path in a single `if (method === '...' && url === '...')` branch:
     - `GET /api/health` (`server/index.ts:530`)
     - `GET /api/integrations/whatsapp/webhook` (`server/index.ts:860`)
     - `POST /api/integrations/whatsapp/webhook` (`server/index.ts:891`)
     - `POST /api/integrations/whatsapp/send` (`server/index.ts:964`)
     - `POST /api/integrations/razorpay/payments/webhook` (`server/index.ts:1120`)
     - `POST /api/integrations/razorpay/orders` (`server/index.ts:1189`)
     - `POST /api/invoices/draft-pdf` (`server/index.ts:1274`)
     - `POST /api/webhooks/razorpay` (`server/index.ts:1346`)
     - `POST /api/qr/mint` (`server/index.ts:1508`)
     - `POST /api/qr/verify` (`server/index.ts:1575`)
     - `POST /api/overrides/sign` (`server/index.ts:1679`)
     - `POST /api/settlements/evaluate` (`server/index.ts:1766`)
     - `POST /api/chat/sanitize` (`server/index.ts:1972`)
     - `POST /api/qr/redeem` (`server/index.ts:2053`)
     - `GET /api/payouts/reconcile` (`server/index.ts:2133`)
     - `POST /api/payouts/claim` (`server/index.ts:2277`)
     - `POST /api/chat/messages` (`server/index.ts:2367`)
     - `POST /api/sponsor/reservations` (`server/index.ts:2452`)
   - Calling any of those valid URLs with an unsupported method (e.g., `GET /api/qr/mint`, `DELETE /api/sponsor/reservations`, `PUT /api/webhooks/razorpay`, `POST /api/health`) falls through to **`404 NOT_FOUND` at `server/index.ts:2605`** with **no `Allow` header**.

2. **`server/productApi.ts:2913-4278`**
   - All 20+ `/api/v1/*` endpoints match `(method === ... && pathname === ...)` or `(match && method === ...)` inline.
   - Calling an unsupported method on any valid route (e.g., `GET /api/v1/auth/login`, `DELETE /api/v1/bookings/:id`, `GET /api/v1/bookings/:id/reports`, `GET /api/v1/bookings/:id/disputes`, `POST /api/v1/me`) falls through to **`404 NOT_FOUND` at `server/productApi.ts:4277`** with **no `Allow` header**.
   - Even multi-method routes (`/api/v1/bookings` at `3734, 3755` and `/api/v1/bookings/:id` at `3845-3927`) fall directly through to `404 NOT_FOUND` when invoked with `PUT` or `DELETE`.

3. **Sibling Mounted Routers in `server/index.ts:568-853`**
   - Sibling router handlers (`waveBApi.ts`, `waveCApi.ts`, `waveDApi.ts`, `waveEApi.ts`, `waveFApi.ts`, `waveJApi.ts`, `waveLApi.ts`, `waveMApi.ts`, `waveNApi.ts`, `waveOApi.ts`, `wavePApi.ts`, `waveQApi.ts`, `waveRApi.ts`, `waveSApi.ts`, `waveXApi.ts`, `attendanceCoverageApi.ts`, `schedulingApi.ts`, `safetySosApi.ts`) do emit `405 METHOD_NOT_ALLOWED`, **but none of them set the required RFC-9110 `Allow` header** (`0` matches for `'Allow'` header across all files in `server/`).

---

## 3. Finding (b) — Every `POST`/`PATCH`/`PUT`/`DELETE` Mutation Missing `Idempotency-Key` or Rate Limiting (`429`)

*(Zero `DELETE` routes are implemented in `server/index.ts` or `server/productApi.ts`.)*

### 3.1 `server/productApi.ts` Mutations (21 routes)

| Endpoint | Lines | Role Guard | `Idempotency-Key` | `429` Rate Limit | Notes |
|---|---|---|---|---|---|
| `POST /api/v1/auth/login` | `2913-3111` | Public | N/A (auth) | **Partial (In-Memory)** | `L2954-2966` + `L3000-3003` use process-local `Map` (`L2472`) & raw `req.socket.remoteAddress` (`L2727-2730`) |
| `POST /api/v1/auth/logout` | `3125-3161` | Any authed | Missing (idempotent revoke) | **Missing** | — |
| `POST /api/v1/auth/mfa/enroll/start` | `3212-3241` | `ADMIN` | **Missing** | **Missing** | Rotates enrollment secret/token per call |
| `POST /api/v1/auth/mfa/enroll/confirm` | `3244-3278` | `ADMIN` | **Missing** | **Missing** | — |
| `POST /api/v1/auth/mfa/verify` | `3281-3307` | `ADMIN` | **Missing** | **Missing** | Has 5-strike `423` lockout in `server/adminMfa.ts:17-18`, zero route `429` burst cap |
| `POST /api/v1/auth/mfa/recover` | `3310-3342` | `ADMIN` | **Missing** | **Missing** | Same: 5-strike `423` in `adminMfa.ts`, zero route `429` |
| `POST /api/v1/auth/mfa/step-up` | `3345-3434` | `ADMIN` | **Missing** | **Missing** | Mints new grant on every repeat call |
| `POST /api/v1/auth/sessions/revoke-others` | `3465-3482` | Any authed | Missing (set revoke) | **Missing** | — |
| `POST /api/v1/auth/sessions/:sessionRef/revoke` | `3486-3533` | Any authed | Missing (session revoke) | **Missing** | — |
| `POST /api/v1/admin/users/:userId/status` | `3576-3642` | `ADMIN` | **Missing** | **Missing** | Retries append duplicate audit rows |
| `POST /api/v1/admin/users/:userId/role` | `3646-3716` | `ADMIN` | **Missing** | **Missing** | Retries append duplicate audit rows |
| `POST /api/v1/bookings` | `3755-3842` | `BUYER\|ADMIN` | **Enforced (`L3757-3760`)** | **Missing** | Only `/api/v1` route implementing `Idempotency-Key` |
| `PATCH /api/v1/bookings/:id` | `3903-3926` | `BUYER\|ADMIN` | Missing (uses `expectedVersion` CAS) | **Missing** | — |
| `PUT /api/v1/bookings/:id/assignments` | `3931-3973` | `AGENCY\|ADMIN` | Missing (uses `expectedVersion` CAS) | **Missing** | — |
| `PATCH /api/v1/assignments/:id` | `3977-4000` | `WORKER\|AGENCY\|ADMIN` | Missing (uses `expectedVersion` CAS) | **Missing** | — |
| `POST /api/v1/assignments/:id/gate-token` | `4004-4096` | `BUYER\|AGENCY\|ADMIN` | **Missing** | **Missing** | Each retry creates & persists a new `qr_grants` row |
| `POST /api/v1/assignments/:id/clock` | `4100-4155` | `AGENCY\|WORKER\|ADMIN` | **Ignored / Missing** | **Missing** | `ProductShellView.tsx:1625` sends `Idempotency-Key`, but server ignores header and rejects retries with `409 QR_ALREADY_USED` (`L2118-2120`) |
| `POST /api/v1/bookings/:id/reports` | `4159-4184` | `AGENCY\|ADMIN` | **Missing** | **Missing** | Network retry creates duplicate `revisionNo` rows |
| `PATCH /api/v1/reports/:id` | `4188-4215` | `BUYER\|ADMIN` | **Missing (No CAS either)** | **Missing** | Lacks `expectedVersion` check in `reviewReportRevision` (`L2225-2299`) |
| `POST /api/v1/bookings/:id/disputes` | `4219-4240` | All 4 (participant) | **Missing** | **Missing** | Network retry creates duplicate dispute rows |
| `PATCH /api/v1/disputes/:id` | `4244-4275` | `ADMIN` | Missing (uses `expectedVersion` CAS) | **Missing** | — |

### 3.2 `server/index.ts` Mutations (14 routes)

| Endpoint | Lines | Auth / Role | `Idempotency-Key` | `429` Rate Limit | Notes |
|---|---|---|---|---|---|
| `POST /api/integrations/whatsapp/webhook` | `891-961` | HMAC-SHA256 | Payload msg/status keys (memory `Set` `L467`) | **Missing** | Hard-fails **`503 DURABLE_STORE_REQUIRED`** (`L919-960`) |
| `POST /api/integrations/whatsapp/send` | `964-1117` | `ADMIN \| SYSTEM` | **Enforced (`L1009-1049`, memory `Set`)** | **Enforced (`L1059-1071`, memory `Map`)** | Hard-fails **`503 PERSISTENT_CONSENT_AND_IDEMPOTENCY_REQUIRED`** when sandbox=`false` (`L1051-1058`) |
| `POST /api/integrations/razorpay/payments/webhook` | `1120-1186` | HMAC-SHA256 | Payload event key (memory `Set` `L468`) | **Missing** | Hard-fails **`503 DURABLE_STORE_REQUIRED`** (`L1153-1185`) |
| `POST /api/integrations/razorpay/orders` | `1189-1271` | `BUYER\|AGENCY\|ADMIN` | Validated (`L1205-1210`) | **Missing** | Hard-fails **`503 PAYABLE_VERIFICATION_REQUIRED`** (`L1266-1270`) |
| `POST /api/invoices/draft-pdf` | `1274-1344` | `BUYER\|AGENCY\|ADMIN` | **Missing** | **Missing** | Unthrottled PDF generation |
| `POST /api/webhooks/razorpay` | `1346-1506` | HMAC-SHA256 | PG `webhook_events` (`L1453-1472`) | **Missing** | Requires `activePgPool` + tenant mapping |
| `POST /api/qr/mint` | `1508-1573` | Internal Bearer | **Missing** | **Missing** | Collapses all mint errors to `400 INVALID_TTL` (`L1569`) |
| `POST /api/qr/verify` | `1575-1677` | Internal Bearer | Replay check (`L1628-1668`) | **Missing** | Memory-only `Map` fallback if `activePgPool` is null |
| `POST /api/overrides/sign` | `1679-1764` | Internal Bearer | **Missing** | **Missing** | Re-signs new approval on every retry |
| `POST /api/settlements/evaluate` | `1766-1970` | Internal Bearer | **Missing** | **Missing** | Pure evaluation but unthrottled |
| `POST /api/chat/sanitize` | `1972-2050` | Internal Bearer | **Missing** | **Missing** | — |
| `POST /api/qr/redeem` | `2053-2131` | `AGENCY\|ADMIN` | Replay check (`409` on repeat) | **Missing** | — |
| `POST /api/payouts/claim` | `2277-2365` | `ADMIN \| SYSTEM` | **Missing** | **Missing** | Claims payout lease batches |
| `POST /api/chat/messages` | `2367-2450` | All 4 (shift access) | Optional body UUID `id` (`L2397, 2402`) | **Missing** | Does not honor `Idempotency-Key` header |
| `POST /api/sponsor/reservations` | `2452-2603` | `BUYER\|ADMIN` | Body `idempotencyKey` (`L2484, 2492-2493`) | **Missing** | — |

---

## 4. Finding (c) — Every `fetch` / `.catch` Path Swallowing Errors or Fabricating Fallback Arrays

1. **`src/views/ProductShellView.tsx:4812-4820` — Swallowed logout `fetch(...).catch(() => undefined)`**
   - Inside the Session Expiry modal ("Sign In Again" button), `void fetch('/api/v1/auth/logout', ...).catch(() => undefined)` silently discards network/server errors while `clearSession(undefined, { preserveDraft: true })` (`L4822`) immediately resets client state. Server cookie session may remain active until expiry with zero warning.
2. **`src/views/ProductShellView.tsx:1283-1286` — Degraded-logout local state trap**
   - `handleLogout` ignores `401`/`403` cleanly (`L1283`), but returns early on `500`/`503`/`NETWORK_ERROR` (`L1285`) **before** calling `clearSession()`, leaving an operator stuck signed-in inside the UI whenever `/api/v1/auth/logout` fails.
3. **`src/views/ProductShellView.tsx:593-595` — IndexedDB error swallowed in `refreshOfflineQueue`**
   - `try { ... } catch { // Keep fail-closed empty list if browser storage is blocked }` suppresses storage errors without updating UI state or displaying an error/warning banner, leaving prior queued items stale or masking storage failure on an offline banquet gate.
4. **`src/views/ProductShellView.tsx:644-650` & `663` — Initial notification load suppresses errors**
   - `loadNotifications(token, true)` on mount passes `silent = true`; `else if (!silent)` (`L648`) drops all network/API/schema errors silently.
5. **`src/views/ProductShellView.tsx:674-680` — 60-second session poll silently ignores non-OK / network errors**
   - `const res = await fetchSessionStatus(token)` only updates state on `if (res.ok && res.data.hasActiveMeta)` (`L678`). Any `401`, `403`, `503`, or `NETWORK_ERROR` is ignored with no `else` branch.
6. **`src/views/ProductShellView.tsx:1989-2002` — HTTP `400`, `404`, and `422` displayed under `500` error title**
   - `renderApiError()` handles `401`, `402`, `403`, `409`, `429`, and `503`, then falls through to `ErrorBanner` titled `${t('state.error-500.title')} (${apiError.status || 'Network'})` (`L1991`), mislabeling `422` domain validation rejections and `404` responses as 500 server failures.
7. **Fallback arrays audit (`src/views/ProductShellView.tsx`)**
   - **Zero fabricated fallback data arrays found** on fetch errors: `bookings` (`L474`), `availableWorkers` (`L477`), `notifItems` (`L452`), `pendingOfflineActions` (`L517`), and `expiredOfflineActions` (`L518`) initialize as `[]` and fail closed; `apiFetch` (`L958-982`) and `pilotOpsFetch` (`src/domain/pilotOpsClient.ts:302-330`) reject malformed/non-JSON responses as explicit error results rather than `{}` or `[]`.
8. **`server/index.ts:389-391` — Startup `RAZORPAY_WEBHOOK_TENANT_MAP` `catch` silently wipes map to `{}`**
   - If `RAZORPAY_WEBHOOK_TENANT_MAP` contains malformed JSON, `catch` resets `webhookTenantMap = {}` instead of throwing or logging at startup. Combined with `server/index.ts:1407` fallback to `webhookTenantId`, invalid multi-tenant config can silently route webhooks to the single default tenant.
9. **`server/index.ts:512-514` & `1569-1571` & `2636-2638` — Swallowed URL parse, over-broad QR mint catch, silent pool shutdown**
   - `L512-514`: malformed `req.url` falls back via `rawUrl.split('?')[0] || '/'` instead of failing cleanly (`400`).
   - `L1569-1571`: any exception from `mintBoundGateQrToken` is collapsed into `400 INVALID_TTL`.
   - `L2636-2638`: `pgPool.end()` failure during shutdown is swallowed with zero log.
10. **`server/productApi.ts:2455-2457` — Silent catch on `PRODUCT_DEMO_PASSWORD_MAP`**
    - Malformed `PRODUCT_DEMO_PASSWORD_MAP` JSON in non-production is silently ignored (`envDevPasswordMap = undefined`) without diagnostic logging.

---

## 5. Finding (d) — Top 10 Highest-Risk Production Fixes (Sorted `P0 -> P1`)

1. **[P0] Unblock & persist live payment/messaging integration stores (`503 DURABLE_STORE_REQUIRED` / `503 PAYABLE_VERIFICATION_REQUIRED`)**
   - **Citations:** `server/index.ts:464-472`, `server/index.ts:919-960`, `server/index.ts:1040-1058`, `server/index.ts:1153-1185`, `server/index.ts:1264-1270`
   - **Why blocker:** All production WhatsApp send/webhook traffic and Razorpay payments order/webhook traffic unconditionally fail closed with HTTP `503` (and rely on single-process `Set`/`Map` state in non-prod).
   - **Fix:** Implement tenant-scoped PostgreSQL persistence for webhook inbox/idempotency, WhatsApp opt-in/dispatch idempotency, and server-side payable verification before launching payments or messaging.

2. **[P0] Enforce distributed `429` rate limiting across all state-changing endpoints & proxy-safe IP keying**
   - **Citations:** `server/productApi.ts:2472, 2727-2730, 2954-2967` (login-only in-memory rate limit using raw `socket.remoteAddress`); missing `429` across `server/productApi.ts:3125-4275` (`20` mutating routes including bookings, QR mint/clock, MFA verify/recover, admin actions) and `server/index.ts:1120-2603` (`13` routes).
   - **Why blocker:** Unthrottled mutation routes allow flood exhaustion of PG connection pools, unbounded PDF generation (`/api/invoices/draft-pdf`), and login limiter bypass behind proxies or across multiple app instances.
   - **Fix:** Add shared store-backed rate limiting (keyed on `tenantId + userId` or trusted proxy IP + route bucket) returning `429` + `Retry-After` on all mutations and login/MFA routes.

3. **[P0] Wire durable `Idempotency-Key` support on `/clock` retries and duplicate-creating `POST` mutations (+ CAS on report review)**
   - **Citations:** `server/productApi.ts:4100-4155` & `server/productApi.ts:2118-2120` vs `src/views/ProductShellView.tsx:1619-1628`; un-deduped `POST` routes at `server/productApi.ts:4004-4096` (`gate-token`), `4159-4184` (`reports`), `4219-4240` (`disputes`), `3576-3716` (`admin/users/*`), `server/index.ts:1508` (`/api/qr/mint`), `2277` (`/api/payouts/claim`); missing `expectedVersion` CAS at `server/productApi.ts:2225-2299, 4188-4215` (`PATCH /api/v1/reports/:id`).
   - **Why blocker:** Network retries from banquet basements (`ProductShellView` already sends `Idempotency-Key` on queued `/clock` retries!) trigger false `409 QR_ALREADY_USED` failures or duplicate report/dispute/QR grant rows.
   - **Fix:** Honor `Idempotency-Key` persistence across `/clock`, `/gate-token`, `/reports`, `/disputes`, and `/admin/users/*`; require `expectedVersion` on `PATCH /api/v1/reports/:id`.

4. **[P0] Remove legacy `SYSTEM` role from live `server/index.ts` messaging & payout endpoints**
   - **Citations:** `server/index.ts:969-972` (`POST /api/integrations/whatsapp/send`), `server/index.ts:2138-2141` (`GET /api/payouts/reconcile`), `server/index.ts:2282-2285` (`POST /api/payouts/claim`); contrast with 4-role allowlist at `server/productApi.ts:165`.
   - **Why blocker:** Violates AtithiOps V4's strict 4-role RBAC (`ADMIN | BUYER | AGENCY | WORKER`) and creates a split-brain privileged role outside `productApi.ts`.
   - **Fix:** Restrict these endpoints to `ADMIN` (or dedicated service-to-service `internalApiToken` auth where worker daemons call internally).

5. **[P0] Fail fast on malformed `RAZORPAY_WEBHOOK_TENANT_MAP` startup config instead of silently catching to `{}`**
   - **Citations:** `server/index.ts:376-393` (silent `catch { webhookTenantMap = {}; }`), `server/index.ts:1399-1416` (fallback to `webhookTenantId`).
   - **Why blocker:** A malformed JSON map silently disables multi-tenant webhook account routing (`hasWebhookTenantMap = false`) and can divert financial webhooks into the default fallback tenant.
   - **Fix:** Throw a fatal configuration error at startup if `RAZORPAY_WEBHOOK_TENANT_MAP` fails JSON parsing or contains non-UUID values; apply the same explicit error handling to `PRODUCT_DEMO_PASSWORD_MAP` (`server/productApi.ts:2455-2457`).

6. **[P1] Return HTTP `405 METHOD_NOT_ALLOWED` with RFC-9110 `Allow` header on all routes**
   - **Citations:** `server/index.ts:530-2605`, `server/productApi.ts:2913-4278` (wrong methods fall through to `404 NOT_FOUND`), plus all sibling routers mounted at `server/index.ts:568-853` (emit `405` with zero `Allow` header anywhere in `server/`).
   - **Why risk:** Breaks strict API gateway / client contract compliance, hides supported methods from consumers, and complicates method-level error triage (`404` vs `405`).
   - **Fix:** Match route path independently of HTTP method first, then emit `405 METHOD_NOT_ALLOWED` with exact `Allow` header (e.g., `Allow: GET, POST`) across `index.ts`, `productApi.ts`, and every mounted sub-router.

7. **[P1] Fix swallowed logout `.catch` in expiry modal and degraded-logout lock-in in `ProductShellView.tsx`**
   - **Citations:** `src/views/ProductShellView.tsx:4812-4820` (`void fetch(...).catch(() => undefined)`), `src/views/ProductShellView.tsx:1283-1286` (blocks `clearSession()` on `500`/`503`/`NETWORK_ERROR`).
   - **Why risk:** "Sign In Again" silently drops server revocation errors; conversely, a `503` on normal Sign Out leaves active user/booking state mounted in the browser.
   - **Fix:** Always clear local session state/storage in `handleLogout` after recording any revocation warning, and surface non-abort logout failures cleanly rather than `.catch(() => undefined)`.

8. **[P1] Surface errors from 60s session poll, initial notification load, and blocked IndexedDB queue**
   - **Citations:** `src/views/ProductShellView.tsx:674-680` (no `else` on `!res.ok` in `fetchSessionStatus` poll), `src/views/ProductShellView.tsx:644-650, 663` (`silent = true` drops load errors), `src/views/ProductShellView.tsx:593-595` (`refreshOfflineQueue` empty `catch`).
   - **Why risk:** Expired sessions, backend brownouts, or blocked mobile IndexedDB storage go unreported while operators rely on stale countdowns or empty queue badges.
   - **Fix:** Trigger session-expired handling on `401`/`403` from `fetchSessionStatus`, show a storage-unavailable warning if IndexedDB rejects, and surface initial notification fetch failures non-destructively.

9. **[P1] Handle HTTP `400`, `404`, and `422` explicitly in `renderApiError()` instead of `500` error copy**
   - **Citations:** `src/views/ProductShellView.tsx:1875-2003` (fallthrough at `L1989-1991` renders `t('state.error-500.title')` for `400`, `404`, and `422`).
   - **Why risk:** Expected validation/business rejections (`422`) and missing records (`404`) alarm operators with generic "server error" messaging and wrong recovery actions.
   - **Fix:** Add explicit `400`/`422` (validation/policy rejection) and `404` (record not found) UI states inside `renderApiError()`.

10. **[P1] Stop collapsing QR mint exceptions to `INVALID_TTL`, reject malformed URLs (`400`), and enforce MFA step-up in staging**
    - **Citations:** `server/index.ts:1554-1571` (catch collapses all `mintBoundGateQrToken` errors into `400 INVALID_TTL`), `server/index.ts:510-514` (`rawUrl.split('?')[0]` fallback on invalid URL), `server/productApi.ts:2498-2506` (`isAdminMfaStepUpEnforced` defaults `false` when `NODE_ENV !== 'production'`).
    - **Why risk:** Masks server misconfigurations as client TTL mistakes, accepts malformed request targets, and allows admin role/status mutations without MFA step-up in staging environments unless overridden.
    - **Fix:** Differentiate `INVALID_TTL` validation errors from `500` signing failures, return `400 INVALID_REQUEST_URL` on `new URL(...)` failure, and enforce `ENFORCE_ADMIN_MFA_STEP_UP=true` in non-local staging baselines.
