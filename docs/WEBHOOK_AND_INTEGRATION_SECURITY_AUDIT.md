# Webhook & Integration Security Audit (V4 Snapshot)

> **Branch Caveat (`audit/v4-isolated-slices` vs `main`):** AI Studio 1 (/u/5) inspected `origin/main` (pre-Wave-C). Cross-check citations against `audit/v4-isolated-slices`.

**Workspace Snapshot Inspected:** No `.git` directory present in workspace root; on-disk build markers observed at `index.html:6` (`V14.78`), `scripts/ui-rollout-baseline.json:2` (`V4-08F.1`), and `server/productApi.ts:2` (`V14.29`).  
**Audit Scope:** Webhook signature verification, raw-body HMAC timing-safe comparison, idempotency, replay windows, and inbound/outbound retry security paths across `server/index.ts`, `server/productApi.ts`, and all `*webhook*` / integration outbox files present in this workspace snapshot.

---

## 1. Snapshot Inventory & Live Wiring Status

| File | Total Lines | Live Wiring Status in `server/index.ts` | Role in Audit |
| --- | ---: | --- | --- |
| `server/index.ts` | 2,635 | **Live entrypoint** | Mounts `/api/webhooks/razorpay`, `/api/integrations/whatsapp/{webhook,send}`, `/api/integrations/razorpay/{payments/webhook,orders}`, `/api/payouts/{claim,reconcile}`. |
| `server/productApi.ts` | 4,329 | **Wired** (`:799-825`) | Handles authenticated `/api/v1/*` routes only (`:2905`); relies on `server/index.ts` for webhooks/integrations. |
| `server/productPgRepository.ts` | 2,128 | **Wired** (`:405`) | PG16 `atithi_product_v1.idempotency_keys` advisory lock + `withTenantTx` persistence. |
| `server/webhooks.ts` | 372 | **Wired** (`:1437`) | Razorpay payout webhook HMAC verifier & `atithi_v14.webhook_events` transactional processor. |
| `server/razorpayPayments.ts` | 759 | **Wired** (`:1112,1132`) | Razorpay checkout/order client, HMAC verifier, discriminated webhook parser. |
| `server/whatsappClient.ts` | 791 | **Wired** (`:846,883,910,1060`) | Meta WhatsApp challenge, `X-Hub-Signature-256` verifier, template send client. |
| `server/payoutWorker.ts` | 668 | **Partially wired** | Exports `sanitizeDiagnosticError` (used in `webhooks.ts:4`) and `RazorpayXSandboxAdapter`, **but `runPayoutDispatchCycle` (`:371`) is not imported/invoked by `server/index.ts`**. |
| `server/pgRepositories.ts` | 836 | **Wired** (`:2094,2319,2334`) | PG16 QR redemption + `payout_outbox` leased claim/complete/reclaim queries. |
| `server/v4WebhookRetryPolicy.ts` | 540 | **Orphaned / Unwired** | Stripe-style `t=...,v1=...` replay verifier + deterministic jittered retry/DLQ state machine; **zero imports in `server/index.ts`**. |
| `server/gm25/gm25WebhookMiddleware.ts` | 279 | **Orphaned / Unwired** | Fail-closed GM25 HTTP middleware; **zero imports in `server/index.ts`**. |
| `server/gm25/gm25WebhookRoutes.ts` | 288 | **Orphaned / Unwired** | `POST /api/v1/webhooks/razorpayx-settlement` handler; **zero imports in `server/index.ts`**. |
| `src/domain/gm25/gm25WebhookIntakeContract.ts` | 645 | **Orphaned / Unwired** | Imported only by `server/gm25/*` (`WebhookIntakeProcessor`, HMAC + replay check). |
| `server/waveSApi.ts` | 1,338 | **Wired** (`:742`) | Exposes read-only integration status (`:1230-1244`) & `connector_webhook_events` metadata (`:1247-1320`). |
| `server/waveFApi.ts` | 1,400 | **Wired** (`:619`) | Exposes `/api/v1/governance/outbox` notification queue + `FOR UPDATE SKIP LOCKED` claim (`:859-1153`). |
| `server/adapters/{index,config}.ts` | 134 / 192 | Standalone adapter registry | Fail-closed 6-provider stub (`invokeFailClosed` returns 503 `PROVIDER_NOT_CONFIGURED`). |

**Missing from Workspace Runtime Wiring:** `POST /api/v1/webhooks/razorpayx-settlement` (`server/gm25/gm25WebhookRoutes.ts:32`) and `atithi_product_v1.provider_webhook_events` / `provider_webhook_attempts` (`db/migrations/033_v4_08s5_s6_security_provider_pipeline.sql:140-213`) have **zero live server callers** in `server/index.ts`.

---

## 2. Severity Summary Matrix

| ID | Sev | Area | Location (`file:line`) | Issue |
| --- | --- | --- | --- | --- |
| WH-01 | **P0** | Replay Window | `server/index.ts:875-945,1104-1170,1330-1490`; `server/webhooks.ts:133-199` | Zero timestamp freshness / replay-window enforcement on all 3 live webhook routes. |
| WH-02 | **P0** | Idempotency & State | `server/index.ts:1361-1365`; `server/webhooks.ts:144-146,290-305` | `parsed.id` misses real Razorpay payout payloads (falls back to `fp_...`); `payout.failed` leaves `payout_outbox.status` stuck in `DISPATCHING`. |
| WH-03 | **P0** | Unwired & Faulty Contract | `server/index.ts:1-2635`; `src/domain/gm25/gm25WebhookIntakeContract.ts:486-488,587-605` | `gm25WebhookRoutes` & `v4WebhookRetryPolicy` unwired; GM25 uses global unbounded non-tenant Maps and rejects `PROVIDER_ACK_QUEUED` -> `PROVIDER_SETTLED` with `409 UTR_REPLAY_CONFLICT`. |
| WH-04 | **P0** | Non-Durable Stores | `server/index.ts:197-205,465-468,903-944,1023-1077,1137-1169` | FIFO 10k `Set` eviction forgets seen keys; WhatsApp send idempotency ignores payload hash (returns 409 on safe retry); dev webhooks mutate dedupe Sets then emit `503`. |
| WH-05 | **P1** | Secret Entropy & Headers | `server/webhooks.ts:29-36`; `server/razorpayPayments.ts:539-581`; `server/whatsappClient.ts:613-644`; `server/index.ts:880,1109,1331` | Weak/placeholder signing secrets (`"test"`, `"changeme"`) accepted on live verifiers; duplicate signature headers silently pick `[0]` instead of failing closed. |
| WH-06 | **P1** | Raw-Body Transcoding | `server/gm25/gm25WebhookMiddleware.ts:115-119,137`; `server/index.ts:1333` | GM25 converts raw `Buffer` to UTF-8 string before HMAC (corrupts non-UTF8 bytes); `/api/webhooks/razorpay` buffers 1 MB before checking if secret is configured. |
| WH-07 | **P1** | Outbound Worker Crash | `server/payoutWorker.ts:169-177,210-218,275-278` | `Promise.race` lacks late-rejection `.catch()` on adapter calls (unhandled rejection crash risk while holding claim); backoff lacks jitter. |
| WH-08 | **P1** | API Idempotency & Content-Type | `server/productApi.ts:2594,3757-3760,4004-4240` | Mutations (`gate-token`, `clock`, `reports`, `disputes`) lack `Idempotency-Key`; `/bookings` key skips `IDEMPOTENCY_KEY_REGEX`; non-login `POST/PATCH/PUT` routes omit `application/json` check. |
| WH-09 | **P1** | Outbound Retry Gaps | `server/razorpayPayments.ts:380-437`; `server/whatsappClient.ts:470-528`; `server/waveFApi.ts:893-918`; `server/v4WebhookRetryPolicy.ts:34,220-233` | Outbound clients ignore `Retry-After` on 429; `waveFApi.ts` notification outbox claim ignores `claim_generation` (`033:257`) & lacks exponential backoff. |
| WH-10 | **P2** | HTTP `405` / `Allow` Headers | `server/index.ts:844,875,1104,1330,2589`; `server/gm25/gm25WebhookRoutes.ts:132-138`; `server/waveSApi.ts:415`; `server/waveFApi.ts:861,930,1151`; `server/productApi.ts:4277` | Live webhook & product routes return `404` on wrong HTTP methods; explicit `405` handlers omit RFC 9110 `Allow` header. |
| WH-11 | **P2** | Rate Limits & Legacy `'SYSTEM'` | `server/index.ts:875,955,1104,1330,2124,2268`; `server/productApi.ts:2954` | No per-IP/route rate limiting on webhook endpoints or auth MFA/clock endpoints; `'SYSTEM'` role retained on WhatsApp/payout routes. |
| WH-12 | **P2** | Diagnostic Leakage | `server/index.ts:536,548,559,889,1118,1345,1468`; `src/domain/gm25/gm25WebhookIntakeContract.ts:205` | Unauthenticated `/api/health` exposes `webhookSecretConfigured` & `dbMode`; webhook 401/409 responses leak internal verifier reason codes & hex-length expectations. |

---

## 3. Detailed Audit Findings & Drop-in Fixes

### [P0] WH-01 — Zero Replay-Window Check on All 3 Live Webhook Endpoints
* **Citations:**
  * `server/index.ts:1330-1490` (`POST /api/webhooks/razorpay`) & `server/webhooks.ts:133-199`: `parsed.created_at` is completely ignored. Any historical valid HMAC payload captured before row retention purge or lacking `parsed.id` replays forever without rejection.
  * `server/index.ts:1104-1170` (`POST /api/integrations/razorpay/payments/webhook`) & `server/razorpayPayments.ts:636-639`: `parseRazorpayPaymentWebhook` checks only `createdAt > 0`, never bounding `Math.abs(nowSec - createdAt) <= 300`.
  * `server/index.ts:875-945` (`POST /api/integrations/whatsapp/webhook`) & `server/whatsappClient.ts:726,768`: `parseStrictUnixTimestamp` validates positive integer format only, never checking staleness against `Math.floor(Date.now() / 1000)`.
* **Minimal Drop-in Fix:** Enforce signed timestamp freshness immediately after HMAC verification and JSON parsing (using `nowSec = Math.floor(Date.now() / 1000)`, max age `300s`, max future skew `60s`):
```ts
// Shared guard in server/webhooks.ts (or import from server/v4WebhookRetryPolicy.ts bounds)
export function isWithinReplayWindowSec(eventCreatedAtSec: unknown, nowSec: number, maxAgeSec = 300, maxFutureSec = 60): boolean {
  if (typeof eventCreatedAtSec !== 'number' || !Number.isSafeInteger(eventCreatedAtSec) || eventCreatedAtSec <= 0) {
    return false;
  }
  return eventCreatedAtSec <= nowSec + maxFutureSec && nowSec - eventCreatedAtSec <= maxAgeSec;
}
```
```ts
// In server/index.ts (/api/webhooks/razorpay after line 1366, and /api/integrations/razorpay/payments/webhook after line 1136)
const nowSec = Math.floor(Date.now() / 1000);
if (!isWithinReplayWindowSec(parsed.created_at, nowSec)) {
  sendJson(res, 401, { error: 'WEBHOOK_TIMESTAMP_OUTSIDE_REPLAY_WINDOW' });
  return;
}
```

---

### [P0] WH-02 — `POST /api/webhooks/razorpay` Misses Real Razorpay Event IDs & Leaves `payout.failed` Stuck in `DISPATCHING`
* **Citations:**
  * `server/index.ts:1362-1365`: `const rawEventId = typeof parsed.id === 'string' && parsed.id.trim() ? parsed.id.trim() : \`fp_${crypto.createHash('sha256').update(rawBuf).digest('hex')}\`;` — Standard Razorpay payout webhooks place no top-level `id` field on the event JSON envelope (top-level keys are `entity`, `account_id`, `event`, `contains`, `payload`, `created_at`), causing almost all real payloads to fall back to `fp_...` rather than `${eventType}:${payoutEntity.id}:${created_at}` (note comment at `:1361` rightly forbids trusting unsigned `x-razorpay-event-id`).
  * `server/webhooks.ts:290-305`: On `eventType === 'payout.failed'`, `processRazorpayWebhookEvent` updates only `last_error` and **never updates `status`**. If the payout row was `'DISPATCHING'`, it stays stuck in `'DISPATCHING'` (blocking clean settlement/alerting until lease expiry).
  * `server/webhooks.ts:191-198`: When a duplicate `eventId` matches an earlier row whose `status` was `'IGNORED'`, it returns `{ status: 'DUPLICATE_IGNORED' }`, masking `IGNORED` audit diagnostics; additionally, `:266-271` throws `INVALID_PROVIDER_UTR` inside `withTenantTx`, rolling back the `webhook_events` insert so repeated malformed `payout.processed` retries hit 400 repeatedly without persistent forensic record.
* **Minimal Drop-in Fix:**
```ts
// server/index.ts:1361-1366 — derive deterministic signed event key from payload entity + created_at when parsed.id is absent
const entityId = typeof payoutEntity?.id === 'string' && payoutEntity.id.trim() ? payoutEntity.id.trim() : '';
const createdAtNum = typeof parsed.created_at === 'number' && Number.isSafeInteger(parsed.created_at) ? parsed.created_at : 0;
const rawEventId =
  typeof parsed.id === 'string' && parsed.id.trim()
    ? parsed.id.trim()
    : entityId && createdAtNum > 0
      ? `${eventType}:${entityId}:${createdAtNum}`
      : `fp_${crypto.createHash('sha256').update(rawBuf).digest('hex')}`;
```
```sql
-- server/webhooks.ts:295-303 — transition non-terminal DISPATCHING/PENDING/RETRY_WAIT rows on payout.failed
UPDATE atithi_v14.payout_outbox
SET status = CASE WHEN status IN ('SUCCEEDED', 'DEAD_LETTER') THEN status WHEN attempts >= max_attempts THEN 'DEAD_LETTER' ELSE 'RETRY_WAIT' END,
    next_attempt_at = CASE WHEN status IN ('SUCCEEDED', 'DEAD_LETTER') OR attempts >= max_attempts THEN next_attempt_at ELSE now() + interval '60 seconds' END,
    lease_expires_at = NULL,
    claim_owner = NULL,
    last_error = CASE WHEN last_error IS NULL OR btrim(last_error) = '' THEN $3 ELSE left(last_error || ' | ' || $3, 2000) END
WHERE tenant_id = $1 AND id = $2::uuid
RETURNING id
```

---

### [P0] WH-03 — Hardened Webhook Modules Unwired + GM25 Unbounded Global Maps & Transition Bug
* **Citations:**
  * `server/index.ts:1-2635`: Zero imports of `server/gm25/gm25WebhookRoutes.ts` (`POST /api/v1/webhooks/razorpayx-settlement`), `server/gm25/gm25WebhookMiddleware.ts`, `server/v4WebhookRetryPolicy.ts`, or `server/payoutWorker.ts:runPayoutDispatchCycle`. PG16 tables `atithi_product_v1.provider_webhook_events` and `provider_webhook_attempts` (`db/migrations/033_v4_08s5_s6_security_provider_pipeline.sql:140-213`) are unused.
  * `src/domain/gm25/gm25WebhookIntakeContract.ts:486-488`: `WebhookIntakeProcessor` stores `byIdempotencyKey` and `byUtrReference` in unbounded, non-tenant-scoped in-memory `Map` instances (cross-tenant collision risk + OOM + lost on restart).
  * `src/domain/gm25/gm25WebhookIntakeContract.ts:587-605`: If `PROVIDER_ACK_QUEUED` (`202`) arrives for a `utr_reference` followed by `PROVIDER_SETTLED` (`200`) with a new `idempotency_key` or changed `eventType`, `priorByUtr` returns `409 UTR_REPLAY_CONFLICT` before reaching `resolveWebhookTransition` (`:608`).
* **Minimal Drop-in Fix:**
  1. Key `WebhookIntakeProcessor` state by `(tenantId, idempotency_key)` and allow forward lifecycle progression (`resolveWebhookTransition`) when `settlementId` & `amountPaise` match, persisting to `atithi_product_v1.provider_webhook_events` (`033_...:140`) with `tenant_id` RLS (`uq_provider_webhook_events_dedup`).
  2. Mount `createGm25WebhookRoutes` in `server/index.ts` alongside a PG-backed `Gm25WebhookSettlementRepository`.

---

### [P0] WH-04 — Non-Durable FIFO Sets & Flawed Integration Idempotency in `server/index.ts`
* **Citations:**
  * `server/index.ts:197-205,465-468`: `seenWhatsAppIdempotencyKeys`, `seenWhatsAppWebhookKeys`, and `seenRazorpayPaymentWebhookKeys` evict oldest entries FIFO at `MAX_INTEGRATION_DEDUPE_ENTRIES = 10_000`. Under volume or process restart, replay protection silently drops earlier keys.
  * `server/index.ts:920,933-944` & `:1148,1158-1170`: In non-production mode (`isDurableWebhookStoreRequired() === false`), both `/api/integrations/whatsapp/webhook` and `/api/integrations/razorpay/payments/webhook` mutate in-memory `Set`s and then respond `503 DURABLE_STORE_REQUIRED` containing `{ signatureVerified: true, duplicate, ... }`.
  * `server/index.ts:1023-1033,1072-1074`: `/api/integrations/whatsapp/send` keys `seenWhatsAppIdempotencyKeys` on `${tenantId}:${idemKey}` **without comparing a SHA-256 request fingerprint** (`to`, `templateName`, `languageCode`, `components`) and returns `409 DUPLICATE_SEND_REQUEST` unconditionally on retries instead of returning the stored response for matching payload hashes (`200`) and `409` on mismatch.
* **Minimal Drop-in Fix:** Persist WhatsApp/Razorpay Payments webhooks into `atithi_product_v1.provider_webhook_events` + `provider_webhook_attempts` (`033_...sql:140-213`), and persist `POST /api/integrations/whatsapp/send` idempotency in `atithi_product_v1.notification_outbox` (`request_fingerprint` added in `033_...sql:250`). Return uniform fail-closed `503` without mutating ephemeral Sets or leaking `duplicate` flags when DB persistence is absent.

---

### [P1] WH-05 — Weak Secret Acceptance & Duplicate Signature Header Ambiguity
* **Citations:**
  * `server/webhooks.ts:29-36` (`verifyRazorpayWebhookSignature`), `server/razorpayPayments.ts:539-542,578-581`, and `server/whatsappClient.ts:613-616,641-644`: Only check non-empty trimmed string; single-character or placeholder strings (e.g., `"changeme"`, `"test_secret"`) are accepted as valid signing keys. Contrast `server/v4WebhookRetryPolicy.ts:31-32,303-313` (requires `>= 32` bytes + placeholder regex + non-repetitive check) and `server/adapters/config.ts:12,107`.
  * `server/index.ts:880,1109,1331` and `server/gm25/gm25WebhookMiddleware.ts:85`: Extract `Array.isArray(sigHeader) ? sigHeader[0] : sigHeader`, silently ignoring duplicate headers instead of rejecting them (contrast `server/v4WebhookRetryPolicy.ts:387`).
  * `src/domain/gm25/gm25WebhookIntakeContract.ts:162,178`: Accepts 16-byte secrets without placeholder blocklist, and signs raw JSON without binding a header timestamp (`t=...`).
* **Minimal Drop-in Fix:**
```ts
// Shared secret entropy & single-header guards
const PLACEHOLDER_RE = /^(changeme|placeholder|todo|your[_-].*|<.*>|example|sample|dummy|test[_-]?secret)$/i;
export function isStrongWebhookSecret(s: string, minBytes = 32): boolean {
  return Buffer.byteLength(s, 'utf8') >= minBytes && !PLACEHOLDER_RE.test(s) && !/^(.)\1+$/.test(s);
}
export function readSingleHeader(raw: string | string[] | undefined): string | null {
  return typeof raw === 'string' ? raw : null; // reject Array.isArray(raw) duplicate headers
}
```

---

### [P1] WH-06 — Raw-Body UTF-8 Transcoding Before HMAC & Pre-Config Buffering
* **Citations:**
  * `server/gm25/gm25WebhookMiddleware.ts:115-119,137`: Converts `Buffer` `rawBody` to UTF-8 string (`params.rawBody.toString('utf8')`) **before** passing it to `verifyWebhookHmacSha256` (`src/domain/gm25/gm25WebhookIntakeContract.ts:198`), which alters non-UTF8 bytes to `U+FFFD` and breaks raw-byte HMAC parity. Also `gm25WebhookRoutes.ts:75-108` vs `gm25WebhookMiddleware.ts:230-256` duplicate body-streaming logic (`413` in routes vs `400` in middleware on `> 256 KB`).
  * `server/index.ts:1330-1340` (`/api/webhooks/razorpay`): Awaits `readRawBodyBytes(req)` (up to `1 MB`) **before** verifying that `webhookSecret` is configured (unlike `:876` and `:1105` which fail closed immediately before reading the socket).
* **Minimal Drop-in Fix:**
  1. Update `verifyWebhookHmacSha256` (`gm25WebhookIntakeContract.ts:172-198`) to accept `string | Buffer` and hash `Buffer` bytes directly without calling `.toString('utf8')` prior to HMAC.
  2. Move `if (!webhookSecret.trim())` check above `await readRawBodyBytes(req)` at `server/index.ts:1331`.

---

### [P1] WH-07 — Unhandled Rejection Risk & Thundering-Herd Retry in `server/payoutWorker.ts`
* **Citations:**
  * `server/payoutWorker.ts:169-177` (`dispatchWithTimeout`) & `:210-218` (`lookupWithTimeout`): Uses `Promise.race([adapter.dispatchPayout(...), deadline])` without attaching `.catch()` to the adapter promise. If `dispatchPayout` or `lookupPayoutStatus` rejects *after* the timeout resolves `Promise.race`, Node triggers an `unhandledRejection` (potential process termination while holding an active DB lease). *(Contrast `server/razorpayPayments.ts:395-406` and `server/whatsappClient.ts:484-495`, which both attach late-rejection `.catch()` handlers.)*
  * `server/payoutWorker.ts:275-278`: `delaySeconds = Math.min(maxBackoffSeconds, baseBackoffSeconds * Math.pow(2, Math.max(0, job.attempts - 1)))` uses deterministic powers of 2 with zero jitter (unlike `server/v4WebhookRetryPolicy.ts:156-200`).
* **Minimal Drop-in Fix:**
```ts
// In server/payoutWorker.ts:168 & 209 — attach late-rejection trap before Promise.race
const callPromise = adapter.dispatchPayout(job, controller.signal);
callPromise.catch(() => { /* trapped to prevent unhandledRejection after deadline */ });
```
Add deterministic SHA-256 jitter (`±20%`, seeded by `${job.id}:attempt:${job.attempts}`) inside `transitionToRetryWait` (`:275-278`).

---

### [P1] WH-08 — Missing `Idempotency-Key` & `Content-Type` Guards on `server/productApi.ts` Mutations
* **Citations:**
  * `server/productApi.ts:3757-3760` (`POST /api/v1/bookings`): Enforces `idempotency-key` via `pg_advisory_xact_lock` + `atithi_product_v1.idempotency_keys` (`server/productPgRepository.ts:1234-1284`), **but** validates only trimmed length `1..128` (no control-character / `^[A-Za-z0-9._:-]{1,128}$` check as in `server/index.ts:133`).
  * **Missing `Idempotency-Key` on retry-sensitive `POST` mutations:** `POST /api/v1/assignments/:id/gate-token` (`server/productApi.ts:4004-4096`), `POST /api/v1/assignments/:id/clock` (`:4100-4155`), `POST /api/v1/bookings/:id/reports` (`:4159-4184`), and `POST /api/v1/bookings/:id/disputes` (`:4219-4240`). Network timeouts + client retries create duplicate report revisions, duplicate dispute records, or orphaned QR grants. *(Note: `PATCH` routes `:3903,3977,4244` and `PUT` `:3931` are protected by CAS `expectedVersion`.)*
  * `server/productApi.ts:2930-2937` vs `:3214,3583,3761,3905,3937,3983,4011,4107,4165,4194,4225,4250`: Only `POST /api/v1/auth/login` enforces `Content-Type: application/json`; all other authenticated mutating endpoints skip media-type validation, and `readJsonObject` (`:2594`) treats an empty body as `{}`.
* **Minimal Drop-in Fix:** Enforce `IDEMPOTENCY_KEY_REGEX` on `POST /api/v1/bookings`, enforce optional/required `Idempotency-Key` via `ctx.repository.getIdempotencyRecord` / `saveIdempotencyRecord` (`server/productPgRepository.ts:1068-1108`) on `reports` & `disputes`, and require `Content-Type: application/json` (`415 UNSUPPORTED_MEDIA_TYPE`) on non-empty POST/PATCH/PUT bodies in `server/productApi.ts`.

---

### [P1] WH-09 — Outbound Clients Ignore `Retry-After` & `waveFApi.ts` Outbox Ignores `claim_generation`
* **Citations:**
  * `server/razorpayPayments.ts:429-437` & `server/whatsappClient.ts:518-528`: Treat HTTP `429` as `{ retryable: true }`, but ignore `response.headers.get('retry-after')`, risking immediate tight-loop retries. Neither client sends an outbound idempotency key header (`Idempotency-Key` / `X-Razorpay-Idempotency`).
  * `server/waveFApi.ts:882-918`: `POST /api/v1/governance/outbox/claim` checks `attempts < max_attempts` (`:900`) and sets `lease_until = now() + interval '5 minutes'` (`:908`), **ignoring**:
    - `claim_generation` and `dispatch_started_at` columns added by `db/migrations/033_v4_08s5_s6_security_provider_pipeline.sql:257-260`, leaving stale reclaimed notification workers unfenced on completion;
    - exponential backoff (`next_attempt_at`) and ambiguous-outcome quarantine (exhausted `CLAIMED` rows only flip to `FAILED` on the next claim pass `:884-890`).
  * `server/v4WebhookRetryPolicy.ts:34,206-233`: `PERMANENT_NON_RETRYABLE_STATUSES` immediately dead-letters `404` and `401` and has no optional `retryAfterMs` parameter to honor `Retry-After` on `429`/`503`.
* **Minimal Drop-in Fix:** Parse numeric `Retry-After` (capped e.g. `<= 300s`) in `razorpayPayments.ts`, `whatsappClient.ts`, and `v4WebhookRetryPolicy.ts`; increment & return `claim_generation = o.claim_generation + 1` in `waveFApi.ts:905-915`.

---

### [P2] WH-10 — Missing HTTP `405` + `Allow` Headers Across Webhooks & Product API
* **Citations:**
  * `server/index.ts:844,875,1104,1330,2589`: Wrong HTTP methods on `/api/webhooks/razorpay` (`GET`/`PUT`/`DELETE`), `/api/integrations/razorpay/payments/webhook`, `/api/integrations/whatsapp/webhook` (`DELETE`/`PUT`), and `/api/integrations/whatsapp/send` fall through to `404 NOT_FOUND` (`:2589`).
  * `server/gm25/gm25WebhookRoutes.ts:132-138`: Returns `405 METHOD_NOT_ALLOWED` without an `Allow: POST` header (`sendJson` at `:65-72` takes no `extraHeaders` arg). Same omission in `server/waveSApi.ts:415` and `server/waveFApi.ts:861,930,1151`.
  * `server/productApi.ts:4277`: Wrong HTTP methods on `/api/v1/bookings`, `/api/v1/bookings/:id`, `/api/v1/assignments/:id`, etc., fall through to `404 NOT_FOUND` instead of `405` with `Allow`.
* **Minimal Drop-in Fix:** Return `405` with explicit `Allow` header (e.g., `'Allow': 'POST'` on `/api/webhooks/razorpay` & `gm25WebhookRoutes.ts:133`, `'Allow': 'GET, POST'` on `/api/integrations/whatsapp/webhook` and `/api/v1/bookings`).

---

### [P2] WH-11 — Missing Rate Limits on Webhook Intake & Auth MFA/Clock; Legacy `'SYSTEM'` Role
* **Citations:**
  * `server/index.ts:875,1104,1330`: Unauthenticated webhook endpoints allow up to `1 MB` body buffering (`:346`) + HMAC-SHA256 computation per request with zero per-IP or per-route rate limit (`server/v4TenantQuotaEnforcer.ts:29` defines `webhooksPerTenant`, unused).
  * `server/index.ts:955,2124,2268`: Retains `'SYSTEM'` in `requireRoles(..., ['ADMIN', 'SYSTEM'])`, violating the strict 4-role matrix (`ADMIN | BUYER | AGENCY | WORKER`).
  * `server/productApi.ts:2954`: Rate-limits `POST /api/v1/auth/login`, whereas `POST /api/v1/auth/mfa/verify` (`:3281`), `POST /api/v1/auth/mfa/recover` (`:3310`), and `POST /api/v1/assignments/:id/clock` (`:4100`) have no route-level HTTP rate limiter in `productApi.ts`.
* **Minimal Drop-in Fix:** Replace `['ADMIN', 'SYSTEM']` with `['ADMIN']` at `server/index.ts:955,2124,2268`; add a `256 KB` cap on webhook payloads (matching `gm25WebhookRoutes.ts:33`) plus bounded token-bucket/window limiters per IP (`webhooks`) and per `(tenantId, userId)` (`mfa/*`, `clock`).

---

### [P2] WH-12 — Diagnostic & Readiness Info Leakage on Unauthenticated Endpoints
* **Citations:**
  * `server/index.ts:530-565` (`GET /api/health`): Publicly exposes `paymentMode`, `webhookSecretConfigured`, `dbMode`, `databaseConnected`, and `dbHealth`.
  * `server/index.ts:889,1118,1345,1468`: Unauthenticated webhook `401`/`200` responses include `reason: sigCheck.reason`, `reason: check.reason`, and `reason: outcome.reason` (`AMOUNT_MISSING_OR_MISMATCH`, `PAYOUT_NOT_FOUND`, etc.).
  * `src/domain/gm25/gm25WebhookIntakeContract.ts:205` & `server/gm25/gm25WebhookMiddleware.ts:148,195`: Returns internal secret-entropy error wording (`does not meet minimum entropy length`) and `candidate.length vs expectedHex.length` to external callers.
* **Minimal Drop-in Fix:** Keep `GET /api/health` minimal (`{ status: 'ok' | 'degraded' }`), return generic public codes (`INVALID_WEBHOOK_SIGNATURE`, `WEBHOOK_UNAVAILABLE`) in HTTP JSON bodies, and log detailed diagnostics server-side via structured `logger` / `scrubber.sanitizeLogRecord` only.

---

## 4. Verified Safeguards Already Present (No Regression Risk if Preserved)
* **Constant-time HMAC over raw `Buffer` bytes (`timingSafeEqual` + hex/length pre-checks):** `server/webhooks.ts:24-71`, `server/razorpayPayments.ts:535-603`, `server/whatsappClient.ts:599-665`, `server/v4WebhookRetryPolicy.ts:435-539`.
* **Unsigned header spoofing blocked:** `server/index.ts:1361,1382` ignores `x-razorpay-event-id` and `x-tenant-id`, deriving tenant strictly from server-side `webhookTenantMap[rawAccountId]` / `RAZORPAY_WEBHOOK_TENANT_ID` (`P1-01`).
* **PG16 append-only & RLS webhook/outbox protection:** `db/migrations/001_atithi_v14.sql:534-599` (immutable `payload_fingerprint` / transition trigger + deny delete/truncate), `db/migrations/033_v4_08s5_s6_security_provider_pipeline.sql:140-213` (`FORCE ROW LEVEL SECURITY` + composite FK), `db/migrations/018_v14_70_wave_s_final_six.sql:114-170` (`connector_webhook_events` sanitized SHA-256 metadata, zero raw payloads).
* **Fenced payout lease & pre-dispatch lookup:** `server/payoutWorker.ts:231-264,507-618` and `server/pgRepositories.ts:287-420` prevent split-brain double payout dispatch via `claim_generation`, `FOR UPDATE SKIP LOCKED`, and `[SUBMISSION_UNKNOWN_QUARANTINED]` (`DEAD_LETTER`) on ambiguous outcomes.
* **Cookie/CSRF/Origin & PG transactional idempotency (`POST /api/v1/bookings`):** `server/productApi.ts:2826-2849` & `server/productPgRepository.ts:1231-1286` (`pg_advisory_xact_lock` + request fingerprint conflict `409`).
