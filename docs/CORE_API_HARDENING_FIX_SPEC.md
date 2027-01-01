# AtithiOps V4 — Core API Security & Reliability Hardening Spec (`server/auth.ts`, `server/index.ts`, `server/productApi.ts`)

> **Branch Caveat (`audit/v4-isolated-slices` vs `main`):** AI Studio 1 (`/u/5`) inspected `origin/main` (pre-Wave-C). On `audit/v4-isolated-slices`, `waveCE2eApi.ts` already emits `Allow` headers on all `405`s and `WIRED_CORE_ROUTER` = `20`.

## Snapshot & Branch Provenance (Verified on Workspace Disk)

- **Workspace inspected**: `/app/applet` (sandbox snapshot).
- **Git branch / commit state**: **No `.git` directory is present in `/app/applet`** (`git rev-parse --abbrev-ref HEAD` / `git rev-parse HEAD` fail with `fatal: not a git repository`). Exact branch name and commit SHA cannot be verified from disk.
- **Exact audited file sizes & workspace markers**:
  - `server/auth.ts`: 239 lines (`export type AuthRole` includes `'SYSTEM'`).
  - `server/index.ts`: 2,635 lines (`KNOWN_STATIC_ROUTES` at `:140-158`, routes up to `:2589`).
  - `server/productApi.ts`: 4,329 lines (hardened `/api/v1` router, `handleProductApiRequest` `:2897-4328`).
  - `server/pgRepositories.ts`: 836 lines (referenced only where `AuthRole` couples to `:497,568`).
  - `server/productPgRepository.ts` & `server/adminMfa.ts`: existing durable `idempotency_keys` (`:1068-1105`) and 5-strike MFA lockout (`:17,810-811`) inspected for reuse.
  - `index.html:6`: `V14.78` · `scripts/ui-rollout-baseline.json:2`: `"wave": "V4-08F.1"`.
  - Upstream reference branch `audit/v4-isolated-slices` (`>= b4efe4c`) is **not verifiable from disk** due to stripped `.git` metadata.

---

## Executive Gap Summary

| Hardening Category | `server/auth.ts` | `server/index.ts` | `server/productApi.ts` |
| --- | --- | --- | --- |
| **1. `405` + `Allow` Header** | N/A (helper only) | **MISSING** — all 17 static routes fall through to `404` (`:2589`) on wrong method; `0` `Allow` headers emitted | **MISSING** — all `/api/v1/*` routes fall through to `404` (`:4277`) or `401` (`:3114` on `/api/v1/auth/login` non-`POST`); `0` `Allow` headers emitted |
| **2. `Idempotency-Key` on Mutations** | N/A | **PARTIAL** — enforced only on `/api/integrations/whatsapp/send` (`:993`) & `/api/integrations/razorpay/orders` (`:1189`); **missing** on `POST /api/payouts/claim` (`:2261`), `POST /api/chat/messages` (`:2351`), `POST /api/overrides/sign` (`:1663`) *(note: `/api/sponsor/reservations` uses body `idempotencyKey` `:2465,2476`)* | **PARTIAL** — enforced only on `POST /api/v1/bookings` (`:3757`); **missing** on `POST /api/v1/bookings/:id/reports` (`:4159`), `POST /api/v1/bookings/:id/disputes` (`:4219`), `POST /api/v1/assignments/:id/gate-token` (`:4004`), `POST /api/v1/auth/mfa/recover` (`:3310`), `POST /api/v1/admin/users/:userId/{status,role}` (`:3576,3646`) |
| **3. Rate Limits (`/auth/*`, `/payouts/*`)** | N/A | **MISSING on all `/payouts/*`** (`GET /api/payouts/reconcile` `:2117`, `POST /api/payouts/claim` `:2261`); only WhatsApp send has a bucket (`:474,1043`) | **PARTIAL on `/auth/*`** — only `POST /api/v1/auth/login` (`:2954`) is throttled; **missing** on all `/api/v1/auth/mfa/*` (`:3192-3434`), `/auth/session*` (`:3164,3437,3465,3486`), `/auth/logout` (`:3125`); plus login bucket omits IP-only cap (`:2727-2730`) |
| **4. Legacy `'SYSTEM'` Role Literal** | **PRESENT (`:5,16`)** — `AuthRole` & `VALID_AUTH_ROLES` allow minting/verifying `'SYSTEM'` tokens | **PRESENT (`:947,955,962,2124,2268`)** — 3 endpoints permit `'SYSTEM'` (`whatsapp/send`, `payouts/reconcile`, `payouts/claim`) | **CLEAN** — `ProductRole` & `VALID_PRODUCT_ROLES` (`:72,85-90`) strictly enforce 4 roles (`BUYER \| AGENCY \| WORKER \| ADMIN`) |

---

## Finding 1 — Missing `405 Method Not Allowed` & RFC 9110 `Allow` Header

### 1.1 Exact Problem Locations

1. **`server/index.ts`**:
   - Routes at `:530` (`/api/health`), `:844` & `:875` (`/api/integrations/whatsapp/webhook`), `:948` (`/api/integrations/whatsapp/send`), `:1104` (`/api/integrations/razorpay/payments/webhook`), `:1173` (`/api/integrations/razorpay/orders`), `:1258` (`/api/invoices/draft-pdf`), `:1330` (`/api/webhooks/razorpay`), `:1492` (`/api/qr/mint`), `:1559` (`/api/qr/verify`), `:1663` (`/api/overrides/sign`), `:1750` (`/api/settlements/evaluate`), `:1956` (`/api/chat/sanitize`), `:2037` (`/api/qr/redeem`), `:2117` (`/api/payouts/reconcile`), `:2261` (`/api/payouts/claim`), `:2351` (`/api/chat/messages`), and `:2436` (`/api/sponsor/reservations`) each guard with `if (method === '...' && url === '...')`.
   - Any valid path sent with an unsupported HTTP verb (e.g., `POST /api/payouts/reconcile`, `GET /api/payouts/claim`, `GET /api/qr/redeem`) skips all `if` blocks and hits line `:2589`:
     `sendJson(res, 404, { error: 'NOT_FOUND', path: url });`
   - `sendJson` (`server/index.ts:301-312`) already accepts `extraHeaders?: Record<string, string>`, so no helper rewrite is needed.
2. **`server/productApi.ts`**:
   - Unauthenticated `GET /api/v1/auth/login` skips line `:2913` (`if (method === 'POST' && pathname === '/api/v1/auth/login')`) and falls into `:3114` (`authenticateProductRequest`), incorrectly returning **`401 UNAUTHORIZED`** instead of **`405 METHOD_NOT_ALLOWED` + `Allow: POST`**.
   - Routes 2–15 (`:3125–4275`) skip their `if (method === ...)` guards and hit `:4277`:
     `sendJson(res, 404, { error: 'NOT_FOUND', path: pathname });`
   - Even exact parameterized matchers (`:3845` `/api/v1/bookings/:id` only checks `GET` `:3852` and `PATCH` `:3903` then falls out; `:3931`, `:3977`, `:4004`, `:4100`, `:4159`, `:4188`, `:4219`, `:4244` require both regex match and exact method in the same `if`) return `404` instead of `405` + `Allow`.
3. **Existing V4 reference pattern in repo**:
   - `server/v4PendingBuyerApi.ts:437-442` and `server/v4PendingPublicApi.ts:366-373` already implement the V4 contract: return status `405`, JSON `{ error: 'METHOD_NOT_ALLOWED' }` (or `code: 'METHOD_NOT_ALLOWED'`), and response header `{ Allow: '...' }`.

### 1.2 Minimal Drop-In Diff Guidance

#### A. `server/index.ts` (static route map before `:2589`)

Define a `STATIC_ROUTE_ALLOWED_METHODS` map derived from `KNOWN_STATIC_ROUTES` (`:140-158`) and check it right before line `:2589` *(after sub-routers `:568-837` and static handlers `:530-2587` have had first chance)*:

```diff
--- a/server/index.ts
+++ b/server/index.ts
@@ -156,6 +156,26 @@ const KNOWN_STATIC_ROUTES = new Set([
   '/api/chat/messages',
   '/api/sponsor/reservations',
 ]);
+
+const STATIC_ROUTE_ALLOWED_METHODS: ReadonlyMap<string, readonly string[]> = new Map([
+  ['/api/health', ['GET']],
+  ['/api/integrations/whatsapp/webhook', ['GET', 'POST']],
+  ['/api/integrations/whatsapp/send', ['POST']],
+  ['/api/integrations/razorpay/payments/webhook', ['POST']],
+  ['/api/integrations/razorpay/orders', ['POST']],
+  ['/api/invoices/draft-pdf', ['POST']],
+  ['/api/webhooks/razorpay', ['POST']],
+  ['/api/qr/mint', ['POST']],
+  ['/api/qr/verify', ['POST']],
+  ['/api/overrides/sign', ['POST']],
+  ['/api/settlements/evaluate', ['POST']],
+  ['/api/chat/sanitize', ['POST']],
+  ['/api/qr/redeem', ['POST']],
+  ['/api/payouts/reconcile', ['GET']],
+  ['/api/payouts/claim', ['POST']],
+  ['/api/chat/messages', ['POST']],
+  ['/api/sponsor/reservations', ['POST']],
+]);
@@ -2586,6 +2606,16 @@ export function createAtithiOpsServer(config?: ServerConfig): http.Server {
         return;
       }
 
+      const allowedMethods = STATIC_ROUTE_ALLOWED_METHODS.get(url);
+      if (allowedMethods) {
+        const allowHeader = allowedMethods.join(', ');
+        sendJson(
+          res,
+          405,
+          { error: 'METHOD_NOT_ALLOWED', path: url, allowedMethods },
+          { Allow: allowHeader }
+        );
+        return;
+      }
+
       sendJson(res, 404, { error: 'NOT_FOUND', path: url });
```

#### B. `server/productApi.ts` (method-allow resolver matching exact `/api/v1` paths)

Because sub-routers (`/api/v1/pilot-ops/*`, `/api/v1/marketplace/*`, `/api/v1/safety/*`, etc.) are dispatched BEFORE `handleProductApiRequest` at `server/index.ts:568-837`, `handleProductApiRequest` owns only the concrete routes defined at `:2913–4275`. Add a helper `resolveProductRouteAllowedMethods(pathname)` used BOTH before `:3114` for `/api/v1/auth/login` (or before matching any protected route if returning `405` before `401` is desired — note if keeping auth-first on protected routes is preferred, handle `/api/v1/auth/login` right after `:3111` and fall back to `:4277` for routes 2–15):

```ts
// Recommended helper inside server/productApi.ts:
const PRODUCT_STATIC_METHODS: ReadonlyMap<string, readonly string[]> = new Map([
  ['/api/v1/auth/login', ['POST']],
  ['/api/v1/auth/logout', ['POST']],
  ['/api/v1/auth/session', ['GET']],
  ['/api/v1/auth/mfa/status', ['GET']],
  ['/api/v1/auth/mfa/enroll/start', ['POST']],
  ['/api/v1/auth/mfa/enroll/confirm', ['POST']],
  ['/api/v1/auth/mfa/verify', ['POST']],
  ['/api/v1/auth/mfa/recover', ['POST']],
  ['/api/v1/auth/mfa/step-up', ['POST']],
  ['/api/v1/auth/sessions', ['GET']],
  ['/api/v1/auth/sessions/revoke-others', ['POST']],
  ['/api/v1/admin/users', ['GET']],
  ['/api/v1/me', ['GET']],
  ['/api/v1/bookings', ['GET', 'POST']],
]);

function resolveProductAllowedMethods(pathname: string): readonly string[] | null {
  const exact = PRODUCT_STATIC_METHODS.get(pathname);
  if (exact) return exact;
  if (/^\/api\/v1\/auth\/sessions\/[^/]+\/revoke$/.test(pathname)) return ['POST'];
  if (/^\/api\/v1\/admin\/users\/[^/]+\/(status|role)$/.test(pathname)) return ['POST'];
  if (/^\/api\/v1\/bookings\/[^/]+$/.test(pathname)) return ['GET', 'PATCH'];
  if (/^\/api\/v1\/bookings\/[^/]+\/assignments$/.test(pathname)) return ['PUT'];
  if (/^\/api\/v1\/bookings\/[^/]+\/(reports|disputes)$/.test(pathname)) return ['POST'];
  if (/^\/api\/v1\/assignments\/[^/]+$/.test(pathname)) return ['PATCH'];
  if (/^\/api\/v1\/assignments\/[^/]+\/(gate-token|clock)$/.test(pathname)) return ['POST'];
  if (/^\/api\/v1\/(reports|disputes)\/[^/]+$/.test(pathname)) return ['PATCH'];
  return null;
}
```

Wiring points in `server/productApi.ts`:
- Immediately after `:3111` (after the `POST /api/v1/auth/login` block): if `pathname === '/api/v1/auth/login'`, return `sendJson(res, 405, { error: 'METHOD_NOT_ALLOWED', path: pathname }, { Allow: 'POST' }); return true;`.
- Inside `:3846-3927` (`/api/v1/bookings/:id`), right before `:3927` add `sendJson(res, 405, { error: 'METHOD_NOT_ALLOWED', path: pathname }, { Allow: 'GET, PATCH' }); return true;`.
- At `:4277`, replace unconditional `404` with: check `resolveProductAllowedMethods(pathname)`; if non-null, emit `405` + `{ Allow: allowed.join(', ') }`, else `404 NOT_FOUND`.

---

## Finding 2 — Missing `Idempotency-Key` Checks on State-Changing Mutations

### 2.1 Audit of Every Mutation Endpoint

1. **Already guarded (with one regex gap)**:
   - `POST /api/integrations/whatsapp/send` (`server/index.ts:993-1077`): validates header against `IDEMPOTENCY_KEY_REGEX` (`/^[A-Za-z0-9._:-]{1,128}$/` at `:133`), tracks in-flight keys + bounded replay set, and intentionally avoids burning keys on `NOT_CONFIGURED`/validation failures (`:1071-1074`).
   - `POST /api/integrations/razorpay/orders` (`server/index.ts:1189-1194`): validates header against `IDEMPOTENCY_KEY_REGEX` (`:133`), currently fails closed with `503 PAYABLE_VERIFICATION_REQUIRED` (`:1250`).
   - `POST /api/v1/bookings` (`server/productApi.ts:3757-3760, 3812-3839`): reads `headerValue(req, 'idempotency-key')` and enforces `(tenant_id, actor_id, operation, idempotency_key)` + SHA-256 fingerprint match via `atithi_product_v1.idempotency_keys` (`server/productPgRepository.ts:1231-1284`).
     - **Minor regex gap (`server/productApi.ts:3758`)**: currently checks `!idempotencyKey || idempotencyKey.length > 128` — does **not** reject control chars or spaces using `IDEMPOTENCY_KEY_REGEX` (`^[A-Za-z0-9._:-]{1,128}$`).
   - `POST /api/sponsor/reservations` (`server/index.ts:2465,2476-2480`): uses JSON body `idempotencyKey` (not HTTP `Idempotency-Key` header) backed by DB uniqueness.

2. **P0 High-Risk Un-Guarded State-Changing Mutations (Duplicate Side-Effects / Lost Replay on Retry)**:
   - **`POST /api/payouts/claim` (`server/index.ts:2261-2349`)**:
     - Mutates `atithi_v14.payout_outbox` leases (`claimNextPayoutBatch` / `reclaimExpiredPayoutClaims`).
     - **No `Idempotency-Key` check**: if the payout worker crashes or hits a network timeout after `claimNextPayoutBatch` commits up to 50 leases (`:2299`), retrying silently claims a *second* distinct batch while the first batch sits wedged in `DISPATCHING` until `leaseSeconds` expires.
   - **`POST /api/v1/bookings/:id/reports` (`server/productApi.ts:4159-4184`)**:
     - Calls `ctx.repository.submitReportRevision(...)` which creates an incrementally numbered report revision on each request.
     - **No `Idempotency-Key` check**: client retry on slow mobile networks inserts duplicate revisions (`revisionNo: 1, 2...`).
   - **`POST /api/v1/bookings/:id/disputes` (`server/productApi.ts:4219-4240`)**:
     - Calls `ctx.repository.openDispute(...)` which inserts a new dispute UUID row per call.
     - **No `Idempotency-Key` check**: retry creates duplicate dispute cases for the same booking.
   - **`POST /api/v1/assignments/:id/gate-token` (`server/productApi.ts:4004-4096`)**:
     - Inserts a new `qr_grants` row (`jti = crypto.randomUUID()`, `:4062,4073`) per request.
     - **No `Idempotency-Key` check**: retry mints orphaned active QR grants.
   - **`POST /api/v1/auth/mfa/recover` (`server/productApi.ts:3310-3342`)**:
     - Consumes a single-use recovery code (`redeemRecoveryCode`). Without `Idempotency-Key` keyed by `(tenantId, sub, sessionDigest, idemKey)`, a dropped response leaves the user thinking recovery failed and subsequent retry fails because the code is already burned.

3. **CAS / Natural-Key Mutations (Safer on Retry, but Return `409`/Inconsistent Count Without `Idempotency-Key`)**:
   - `POST /api/chat/messages` (`server/index.ts:2351-2434`): `id` UUID (`:2381`) is optional — omitting `id` means double-submits duplicate messages.
   - `POST /api/overrides/sign` (`server/index.ts:1663-1748`): stateless HMAC mint + `console.info` audit event (`:1739`) — no `Idempotency-Key` deduplication.
   - `POST /api/v1/admin/users/:userId/status` (`:3576`) & `POST /api/v1/admin/users/:userId/role` (`:3646`): protected by single-use MFA step-up when `isAdminMfaStepUpEnforced(ctx)` is true, but when disabled in dev/staging, retries append duplicate `USER_SUSPENDED` / `USER_ROLE_CHANGED` audit events.
   - CAS-guarded transitions (`PATCH /api/v1/bookings/:id` `:3903`, `PUT /api/v1/bookings/:id/assignments` `:3931`, `PATCH /api/v1/assignments/:id` `:3977`, `PATCH /api/v1/reports/:id` `:4188`, `PATCH /api/v1/disputes/:id` `:4244`) & `POST /api/v1/assignments/:id/clock` (`:4100`, single-use `jti`): protected against corrupting state by `row_version` / `qr_grants.consumed_at`, though `Idempotency-Key` would allow returning cached `200` instead of `409` on dropped responses.

### 2.2 Minimal Drop-In Diff Guidance

Good news: `ProductRepository` (`server/productApi.ts:399-411`) and `productPgRepository.ts:1068-1105` **already implement** `getIdempotencyRecord` and `saveIdempotencyRecord` backed by `atithi_product_v1.idempotency_keys`! No schema migration is required to guard the `/api/v1/*` routes above:

```ts
// Helper inside server/productApi.ts:
const IDEMPOTENCY_KEY_REGEX = /^[A-Za-z0-9._:-]{1,128}$/;

async function runWithIdempotency(
  ctx: ProductApiContext,
  input: {
    tenantId: string;
    actorId: string;
    operation: string;
    idempotencyKey: string;
    requestBody: unknown;
  },
  execute: () => Promise<{ status: number; body: Record<string, unknown> }>
): Promise<{ status: number; body: Record<string, unknown> }> {
  const fingerprint = crypto
    .createHash('sha256')
    .update(JSON.stringify(input.requestBody))
    .digest('hex');
  const existing = await ctx.repository.getIdempotencyRecord(
    input.tenantId,
    input.actorId,
    input.operation,
    input.idempotencyKey
  );
  if (existing) {
    if (existing.requestFingerprint !== fingerprint) {
      throw new ProductApiError(409, 'IDEMPOTENCY_KEY_CONFLICT');
    }
    return {
      status: existing.responseStatus,
      body: { ...existing.responseBody, idempotentReplay: true },
    };
  }
  const fresh = await execute();
  await ctx.repository.saveIdempotencyRecord(
    input.tenantId,
    input.actorId,
    input.operation,
    input.idempotencyKey,
    {
      requestFingerprint: fingerprint,
      responseStatus: fresh.status,
      responseBody: fresh.body,
    }
  );
  return fresh;
}
```

- **Important concurrency note**: `getIdempotencyRecord` + `saveIdempotencyRecord` outside the same DB transaction still has a tiny TOCTOU race under simultaneous double-taps unless wrapped inside the same repository transaction (`pg.ts` `ON CONFLICT (tenant_id, actor_id, operation, idempotency_key)`) like `createBooking` at `server/productPgRepository.ts:1231-1284`. Use `runWithIdempotency` immediately for fast rollout on `reports`, `disputes`, `gate-token`, `admin/users/*`, and follow up by pushing the `INSERT INTO idempotency_keys` inside each PG transaction.
- **Tighten `server/productApi.ts:3757-3760`**: validate `IDEMPOTENCY_KEY_REGEX.test(idempotencyKey)` consistently with `server/index.ts:133`.
- **On `server/index.ts:2261` (`POST /api/payouts/claim`)**: require `Idempotency-Key` (`IDEMPOTENCY_KEY_REGEX`, `:133`) scoped by `tenantId:actorSub:claim` and persist claimed IDs (or bounded in-memory replay map keyed by `tenantId:idemKey` with request fingerprint `{ limit, leaseSeconds, reclaimExpired }` matching `:993-1077` pattern in non-PG/pre-migration stage).
- **Backward-compatibility watch-out**: Existing tests (`server/server.test.ts`, `server/pilotGoldenPath.test.ts`, `server/pg.integration.test.ts`) calling `POST /api/v1/bookings/:id/reports`, `disputes`, `gate-token`, or `/api/payouts/claim` without `Idempotency-Key` will fail if the header becomes mandatory abruptly — roll out in a synced API+client+test slice (or require header in `NODE_ENV === 'production'` while honoring when supplied everywhere).

---

## Finding 3 — Missing Rate Limits on `/auth/*` & `/payouts/*`

### 3.1 Exact Problem Locations

1. **In `server/productApi.ts`**:
   - **Covered**: ONLY `POST /api/v1/auth/login` (`:2954-2967`) calls `checkLoginRateLimit` (`:2658-2725`, `10/min` per key, `200/min` global, `5,000` max map entries).
   - **Bypass / weakness in `/api/v1/auth/login` (`:2727-2730`)**: `getClientRateKey(req, email)` builds `${ip}:${email}`. Because `email` is part of the key, an attacker from one `ip` testing 10 passwords across 19 different emails never triggers per-key lockout (`190` tries before hitting `GLOBAL_LOGIN_RATE_LIMIT_MAX = 200`). There is **no IP-only sliding window**. *(Also note: behind reverse proxies, `req.socket?.remoteAddress` reflects the proxy unless trusted proxy hops are resolved safely.)*
   - **Completely unthrottled `/auth/*` endpoints in `server/productApi.ts`**:
     - `POST /api/v1/auth/mfa/verify` (`:3281-3307`) — *(While `server/adminMfa.ts:17,810-811` enforces a 5-strike per-user durable lockout, `productApi.ts` has zero HTTP/IP throttle, allowing a single caller with a stolen session or flood of invalid payloads to trigger rapid lockouts/DB writes.)*
     - `POST /api/v1/auth/mfa/recover` (`:3310-3342`) — zero HTTP rate limit.
     - `POST /api/v1/auth/mfa/step-up` (`:3345-3434`) — zero HTTP rate limit on signing/inserting 5-min step-up tokens.
     - `POST /api/v1/auth/mfa/enroll/start` (`:3212-3241`) & `enroll/confirm` (`:3244-3278`) — zero HTTP rate limit on AES-256-GCM seed generation/encryption.
     - `GET /api/v1/auth/session` (`:3164-3189`), `GET /api/v1/auth/sessions` (`:3437-3462`) — zero rate limit; every cookie hit executes `touchCookieSession` (`UPDATE` write at `:2851`).
     - `POST /api/v1/auth/logout` (`:3125-3161`), `POST /api/v1/auth/sessions/revoke-others` (`:3465-3482`), `POST /api/v1/auth/sessions/:sessionRef/revoke` (`:3486-3533`) — zero rate limit.

2. **In `server/index.ts`**:
   - The only rate limiter in `server/index.ts` is `checkWhatsAppSendRateLimit` (`:474-496`), used exclusively by `POST /api/integrations/whatsapp/send` (`:1043-1055`).
   - **Completely unthrottled `/payouts/*` endpoints**:
     - `GET /api/payouts/reconcile` (`:2117-2259`): runs 3 aggregate scans inside `withTenantTx` (`COUNT(*) FILTER` + `SUM(amount_paise)` across `atithi_v14.payout_outbox`, `webhook_events`, and `payout_reversals`, lines `:2135-2185`) with **zero rate limit**. An authenticated `ADMIN` (or compromised token) can spam `/api/payouts/reconcile` to saturate PostgreSQL connections.
     - `POST /api/payouts/claim` (`:2261-2349`): executes `FOR UPDATE SKIP LOCKED` mutations (`claimNextPayoutBatch` / `reclaimExpiredPayoutClaims`) with **zero rate limit**.

### 3.2 Minimal Drop-In Diff Guidance

1. **Generalize `checkLoginRateLimit` in `server/productApi.ts:2658-2725`** into a parameterized sliding-window helper `checkSlidingRateLimit(state, key, nowMs, { windowMs, maxPerKey, maxEntries, globalTimestamps?, globalMax? })`:
   - Enforce **both** `ip:${ip}` (e.g., `20 req / 60s`) AND `ip_email:${ip}:${email}` (`10 req / 60s`) on `POST /api/v1/auth/login` (`:2954`).
   - Add dedicated rate-limit buckets on `ProductApiContext` (never sharing the same map with login so an admin cannot be locked out of `/mfa/verify` by failed logins, bounded to `MAX_RATE_LIMIT_ENTRIES`):
     - `mfa:${claims.tenantId}:${claims.sub}` (`10 req / 60s`) on `/api/v1/auth/mfa/{enroll/start,enroll/confirm,verify,recover,step-up}` (`:3212,3244,3281,3310,3345`).
     - `authRead:${claims.tenantId}:${claims.sub}` (`120 req / 60s`) on `/api/v1/auth/session` & `/api/v1/auth/sessions` (`:3164,3437`).
     - `authMut:${claims.tenantId}:${claims.sub}` (`30 req / 60s`) on `/api/v1/auth/logout` & `/api/v1/auth/sessions/*/revoke*` (`:3125,3465,3486`).
   - Emit standard `429` JSON `{ error: 'RATE_LIMITED', scope, retryAfterSec }` with `Retry-After` header matching `:2960-2965`.

2. **Add `checkPayoutRateLimit` in `server/index.ts`** modeled directly on `checkWhatsAppSendRateLimit` (`:474-496`, using bounded `MAX_RATE_LIMIT_TENANTS = 10_000`):
   - `GET /api/payouts/reconcile` (`:2129`, right after `requireRoles`): bucket `${auth.ctx.tenantId}:reconcile`, max `30 req / 60_000 ms` -> `429 { error: 'RATE_LIMITED' }` with `{ 'Retry-After': String(rateCheck.retryAfterSec) }`.
   - `POST /api/payouts/claim` (`:2273`, right after `requireRoles`): bucket `${auth.ctx.tenantId}:${auth.ctx.sub}:claim`, max `60 req / 60_000 ms` -> `429 { error: 'RATE_LIMITED' }` with `{ 'Retry-After': String(rateCheck.retryAfterSec) }`.

---

## Finding 4 — Legacy `'SYSTEM'` Role Literal Still Alive in `server/auth.ts` & `server/index.ts`

### 4.1 Exact Occurrences & Blast Radius

AtithiOps V4 enforces a strict **4-role invariant** (`BUYER | AGENCY | WORKER | ADMIN`, verified cleanly in `server/productApi.ts:72,85-90` and enforced across production builds by `server/v4PrePushGateCheck.ts:9`). However, `'SYSTEM'` remains live in legacy Stage 4 server files:

| File & Line | Live Code / Literal | Impact |
| --- | --- | --- |
| `server/auth.ts:5` | `export type AuthRole = 'BUYER' \| 'AGENCY' \| 'WORKER' \| 'ADMIN' \| 'SYSTEM';` | Exposes 5th role in shared Stage 4 auth type |
| `server/auth.ts:16` | `'SYSTEM',` inside `VALID_AUTH_ROLES` (`:11-17`) | Allows `signSessionToken` (`:98`) and `verifySessionToken` (`:171`) to mint and accept `'SYSTEM'` tokens |
| `server/index.ts:947,955,962` | `requireRoles(..., ['ADMIN', 'SYSTEM'])` (`:955`), `'ADMIN or SYSTEM role required...'` (`:962`) | `POST /api/integrations/whatsapp/send` accepts `'SYSTEM'` role tokens |
| `server/index.ts:2124` | `requireRoles(..., ['ADMIN', 'SYSTEM'])` | `GET /api/payouts/reconcile` accepts `'SYSTEM'` role tokens |
| `server/index.ts:2268` | `requireRoles(..., ['ADMIN', 'SYSTEM'])` | `POST /api/payouts/claim` accepts `'SYSTEM'` role tokens |
| *(Coupled dependency)* `server/pgRepositories.ts:497,568` | `role: 'BUYER' \| 'AGENCY' \| 'WORKER' \| 'ADMIN' \| 'SYSTEM';` | Required so `auth.ctx.role` (`AuthRole`) compiles at `server/index.ts:2396,2536`; dead-branches in both functions already deny `'SYSTEM'` at `:555` / owner check |

### 4.2 Minimal Drop-In Diff & Migration Guidance

```diff
--- a/server/auth.ts
+++ b/server/auth.ts
@@ -2,18 +2,17 @@ import crypto from 'node:crypto';
 import type { IncomingMessage } from 'node:http';
 import { STRICT_UUID_REGEX } from './db';
 
-export type AuthRole = 'BUYER' | 'AGENCY' | 'WORKER' | 'ADMIN' | 'SYSTEM';
+export type AuthRole = 'BUYER' | 'AGENCY' | 'WORKER' | 'ADMIN';
 
 export const MIN_PRODUCTION_SESSION_SECRET_LEN = 32;
 export const MAX_SESSION_LIFETIME_SEC = 86_400; // 24 hours max session lifetime
 const MAX_IAT_FUTURE_SKEW_SEC = 60;
 
 export const VALID_AUTH_ROLES: ReadonlySet<string> = new Set<AuthRole>([
   'BUYER',
   'AGENCY',
   'WORKER',
   'ADMIN',
-  'SYSTEM',
 ]);
```

```diff
--- a/server/index.ts
+++ b/server/index.ts
@@ -944,7 +944,7 @@ export function createAtithiOpsServer(config?: ServerConfig): http.Server {
-      // V14.48.2 H-13/H-14: ADMIN/SYSTEM-only WhatsApp template send with consent, idempotency, and per-tenant rate limit
+      // V14.48.2 H-13/H-14: ADMIN-only WhatsApp template send with consent, idempotency, and per-tenant rate limit
       if (method === 'POST' && url === '/api/integrations/whatsapp/send') {
         if (!sessionSecret) {
           sendJson(res, 503, { error: 'AUTH_NOT_CONFIGURED' });
           return;
         }
         const auth = requireRoles(
           authenticateRequest(req, { secret: sessionSecret }),
-          ['ADMIN', 'SYSTEM']
+          ['ADMIN']
         );
         if (!auth.ok) {
           sendJson(res, auth.status, {
             error: auth.error,
             message:
               auth.status === 403
-                ? 'ADMIN or SYSTEM role required for WhatsApp dispatch.'
+                ? 'ADMIN role required for WhatsApp dispatch.'
                 : 'Internal engine session Bearer token required for WhatsApp dispatch.',
           });
@@ -2121,7 +2121,7 @@ export function createAtithiOpsServer(config?: ServerConfig): http.Server {
         const auth = requireRoles(
           authenticateRequest(req, { secret: sessionSecret }),
-          ['ADMIN', 'SYSTEM']
+          ['ADMIN']
         );
@@ -2265,7 +2265,7 @@ export function createAtithiOpsServer(config?: ServerConfig): http.Server {
         const auth = requireRoles(
           authenticateRequest(req, { secret: sessionSecret }),
-          ['ADMIN', 'SYSTEM']
+          ['ADMIN']
         );
```

- **Also update coupled files in the same slice**:
  - `server/pgRepositories.ts:497,568`: remove `| 'SYSTEM'` from `verifyShiftAccess` and `verifySponsorWalletAccess` signatures (replace with `AuthRole`).
  - Existing tests that intentionally sign or assert `'SYSTEM'` tokens must migrate to `'ADMIN'` (or assert `INVALID_SESSION_ROLE` / `null` rejection for `'SYSTEM'`):
    - `server/server.test.ts:308` (`requireRoles(authed, ['ADMIN'])`)
    - `server/pg.integration.test.ts:660,1155,1193,1248,1297,1316,1377,1723` (migrate synthetic worker/sweeper/finisher tokens from `'SYSTEM'` -> `'ADMIN'`).
  - **Pre-push gate impact**: After applying this diff, run `server/v4PrePushGateCheck.test.ts` — `'server/auth.ts'`, `'server/index.ts'`, and `'server/pgRepositories.ts'` will emit `0` `'SYSTEM'` role hits without requiring `allowedLegacySystemRoleFiles`.

---

## Verification Commands (After Applying Hardening Patch)

1. `npx tsc --noEmit` — verifies strict 4-role `AuthRole` propagation across `server/auth.ts`, `server/index.ts`, `server/pgRepositories.ts`, and tests.
2. `node --import tsx --test server/server.test.ts server/productApi.test.ts server/v4PrePushGateCheck.test.ts` — confirms `405` + `Allow` headers, idempotency replay/conflict (`409`), `429` + `Retry-After` on `/auth/*` & `/payouts/*`, and `'SYSTEM'` rejection (`401`/`null` on JWT + `INVALID_SESSION_ROLE` on signing).
3. `grep -rnE "'SYSTEM'|\"SYSTEM\"" server/auth.ts server/index.ts server/pgRepositories.ts` — must return **0 matches**.
4. Integration check (when PG16 `DATABASE_URL` is configured): `node --import tsx --test server/pg.integration.test.ts`.
