# AtithiOps V4 — LIVE ADAPTER SWAP READINESS: DLT OTP + RAZORPAYX

**P0 | Base `38439cae31313ab27d59d948c1be806b6ea109e4` (following `b378bb0`) | Verdict: SPEC READY; IMPLEMENTATION HOLD — OWNER UNFREEZE REQUIRED | 02 Jan 2027**

## 0. Surgical boundary / evidence

Read-only inspection of the requested Git revision. **No patch against frozen files, no network dispatch, no live keys, no repository/integration test execution or VERIFIED increment.** The current freeze gate protects `server/`, `db/`, `docs/`, `.env.example`, etc. The exact-blob manifest at this revision explicitly pins the following:

| Path | Exact baseline blob | Required change after authorization |
|---|---|---|
| `server/adapters/index.ts` | `a0ea772007e7ecec1dc9e2224bb7b06ad905c067` | Typed live selection; keep other providers fail closed |
| `server/waveRApi.ts` | `b57c2462bee49ebfa6a7b2ea816eca23da2470bf` | Replace both unconditional 503 branches (665–683, 719–736) |
| `server/payoutWorker.ts` | `09d17903db336e54b73020f3f82d2c7cdb93aa5f` | Pending/unknown-safe lifecycle and live adapter selection |
| `server/pgRepositories.ts` | `6f917b45a4806f2b400483b3c653ef1636ac3f1f` | Durable beneficiary/intent binding, claim exclusion/fencing |
| `server/index.ts` | `61986c2be504e721eacdfeea5c69c075dca07e35` | Route raw Razorpay events to the authoritative reconciler |

Other required owner-authorized changes: `server/adapters/config.ts`, `server/adapters/types.ts`, `server/webhooks.ts`, `server/waveR.test.ts` (new exact error contract only), and a new additive migration plus CI registration if required. `server/productApi.ts` / session repository and GM25 files only if the additional identity/settlement integration described below is approved. Exact final allowlist must follow the actual diff, not a wildcard. Existing migration `034d_gm25_canonical_utr.sql` stays unchanged. Do not refresh `scripts/audit-inherited-exact-blobs.json` or relax `scripts/check-ui-rollout-gates.mjs` without separate explicit approval. New proposed files: `server/adapters/liveSmsOtp.ts`, `server/adapters/liveRazorpayX.ts`, `server/liveProviderIntentRepository.ts`, `server/liveAdapterSwapReadiness.test.ts`, `server/liveAdapterSwapReadiness.pg16.spec.ts`. Assign next unused migration number with coordinator; never collide with another arena. **Zero overlap:** do not edit Arena C's `server/v4ExternalMockContracts.test.ts`, Arena D's `server/v4Pg16RegressionSentinel.test.ts`, PITR scripts or their configuration; no UI/CSS/dependency edits.

Source facts:
- `server/adapters/config.ts:evaluateProviderConfig` never reaches VERIFIED_CONNECTED; `getProviderAdapter('SMS_OTP')` returns a fail-closed singleton. Changing keys or status alone cannot enable SMS.
- `RazorpayXSandboxAdapter.isDispatchEnabled()` is always false; dispatch throws. Existing `PayoutDispatchOutcome` has no accepted/pending outcome. Existing worker may quarantine a provider-pending lookup into immutable DEAD_LETTER. **Do not simply replace its class with an HTTP POST.**
- `PayoutOutboxRecord` exposes amount/channel/id but **no beneficiary fund-account ID**. A durable authorized payable-to-beneficiary join is mandatory.
- `/api/webhooks/razorpay` accepts standard-shaped Razorpay payouts; `/api/v1/webhooks/razorpayx-settlement` expects a different custom GM25 envelope, including non-null UTR and custom event types. Its current replay uniqueness cannot represent multiple lifecycle events for the same payout/UTR. **Do not paste the raw Razorpay webhook into GM25 or fabricate a UTR.**

## 1. Single server-only readiness gate

New env flags (exact case-sensitive values; unset/empty/anything else = disabled). Config is server-only, never VITE_*.

| Name | Default | Live requirement |
|---|---|---|
| `LIVE_SMS_OTP_ENABLED` | `false` | `true` + approved DLT/account + durable challenge and rate storage |
| `LIVE_RAZORPAYX_PAYOUTS_ENABLED` | `false` | `true` + owner/CA approval + durable payable, intent, signed webhook and reconciliation stores |
| `SMS_OTP_PROVIDER` | unset | `EXOTEL` for the reference implementation below |
| `SMS_OTP_SANDBOX_MODE`, `RAZORPAYX_SANDBOX_MODE` | unset | literal `false` for the respective live adapter |
| `PAYMENT_PROVIDER_MODE` | unset | literal `live` for live payout; no implicit mode switch |
| `PROVIDER_LEGAL_SIGNOFF_SMS_OTP`, `PROVIDER_LEGAL_SIGNOFF_RAZORPAYX_DBT` | absent | literal `approved`, backed by recorded owner approvals; CA_ESCROW_RECONCILIATION_SIGN_OFF for payouts |
| `LIVE_SMS_OTP_CANARY_ONLY`, `LIVE_RAZORPAYX_CANARY_ONLY` | `true` | keep true through pilot smoke; exact owner-controlled allowlists in secure deployment config |

**SMS key reconciliation:** existing registry reads `SMS_OTP_PROVIDER_KEY` while `v4VendorCredentialGate.ts` expects `SMS_OTP_API_KEY` for the combined WhatsApp/SMS gate. Standardize on `SMS_OTP_API_KEY` as Exotel API key; alias `SMS_OTP_PROVIDER_KEY` server-side only during migration, and reject differing simultaneous values. Existing `SMS_OTP_SENDER_ID` is the DLT header. Require `SMS_OTP_API_TOKEN`, `SMS_OTP_ACCOUNT_SID`, `SMS_OTP_DLT_PE_ID`, per-locale `SMS_OTP_DLT_TEMPLATE_{EN,TE,HI,TA,KN}`, approved template text/version manifest for all supported locales, `OTP_HMAC_SECRET` ≥32 random bytes. No fallback to SESSION_SECRET. Meta sibling gate remains independently unverified.

**Payout:** require `RAZORPAYX_KEY_ID` starts `rzp_live_`, `RAZORPAYX_KEY_SECRET`, `RAZORPAYX_ACCOUNT_NUMBER`, `RAZORPAY_WEBHOOK_SECRET`, explicit signed-account → tenant map `RAZORPAY_WEBHOOK_TENANT_MAP`, `REQUIRE_DURABLE_WEBHOOK_STORE=true`, fixed allowlisted Cloud NAT IP, production endpoint with trusted TLS. `PAYMENT_PROVIDER_MODE` must agree with existing provider configuration; do not modify buyer collections mode just to dispatch. Reject missing/placeholder/test keys and mismatched account mapping.

Readiness predicate (implement as pure function, recheck before egress):

```ts
type LiveProvider = 'SMS_OTP' | 'RAZORPAYX_DBT';
type Readiness = { ready: true; provider: LiveProvider } |
  { ready: false; provider: LiveProvider; reason:
    'DISABLED' | 'MODE_MISMATCH' | 'CREDENTIALS_INVALID' |
    'APPROVAL_MISSING' | 'DURABLE_STORE_UNAVAILABLE' |
    'CANARY_SCOPE_DENIED' | 'ADAPTER_UNAVAILABLE' };
type PublicUnavailable = {
  ok: false; code: 'PROVIDER_UNAVAILABLE'; error: string;
};
```

For every syntactically valid request requiring a disabled, unready or misconfigured provider: HTTP **503**, `Cache-Control: no-store`, body `{"ok":false,"code":"PROVIDER_UNAVAILABLE","error":"Provider temporarily unavailable."}`; OTP copy may say use password sign-in. Return only safe enumerated diagnostics internally. Existing malformed input/auth/origin checks retain 400/401/403/405/415; do not let disabled status bypass authorization. Existing tests expect OTP_SECRET_MISSING / OTP_DELIVERY_NOT_CONFIGURED; explicitly rebaseline only those exact public codes to PROVIDER_UNAVAILABLE while preserving 503 + zero inserts/egress assertions. No other error assertion relaxation.

For background payouts, gate BEFORE reclaim/claim: return existing zero summary with skippedReason, no attempts/leases/POST. HTTP caller surfaces 503, not a fake successful payout. Pure config status stays CONFIGURED_UNVERIFIED until persisted real evidence matches deployment; adapter readiness is permission to attempt, not VERIFIED. Kill switch stops new sends but **does not disable authenticated inbound webhooks/read-only reconciliation for previously submitted payouts**. Never select a sandbox adapter as a live fallback; tests inject fake transport explicitly only in test processes.

### HTTP transport common

Native server `fetch`, fixed HTTPS host, `redirect:'error'`, AbortSignal composed with caller cancellation and 8s SMS / 10s payout timeout including bounded body read (64 KiB); abort beyond cap. Never follow callback/response-provided URLs. Restrict egress to vendor hosts, reject unapproved hosts/region changes. Strict content-type and schema, no truthy-success parsing. No automatic HTTP-client retries on POST. Use known provider IDs and response fields only. Drop raw bodies, Authorization/Basic, API keys, account numbers, OTP, phone, message Body, PAN/Aadhaar, entire vendor errors, request/response objects and URLs containing sensitive query fields from logs/APM; log internal random correlation ID, provider enum, HTTP status, allowlisted reason, duration and masked operational counters. No raw vendor error forwarding; no secrets in fixtures/evidence. Dedicated secret rotation procedures; retain old webhook signing key only for controlled outstanding deliveries.

## 2. SMS OTP — concrete DLT provider contract (Exotel reference)

**Decision not made by owner:** Exotel is the documented reference protocol because no selected aggregator was supplied. Activate only if owner chooses Exotel and confirms account endpoint, Indian route, PE/header/template mapping and approved binding chain. Otherwise implement that provider's documented transport to the same typed contract; never pretend TRAI itself is an SMS API. [TRAI](https://www.trai.gov.in/advice-to-senders) · [Send SMS API](https://developer.exotel.com/docs/sms-api/api-reference/send-sms) · [SMS Details API](https://developer.exotel.com/docs/sms-api/api-reference/sms-details).

### 2.1 Wire contract

```http
POST https://api.exotel.com/v1/Accounts/{account_sid}/Sms/send
Authorization: Basic base64(api_key + ":" + api_token)
Content-Type: application/x-www-form-urlencoded
Accept: application/json

From={approved_header}&To={urlencoded_+91_E164}&Body={urlencoded_exact_DLT_template_with_otp}
&DltEntityId={PE_ID}&DltTemplateId={locale_template_ID}&CustomField={challenge_uuid}&Priority=high&EncodingType={plain_or_unicode}
```

Actual body built by URLSearchParams, no embedded newlines or string interpolation into the URL. Use `SmsType=transactional` only when the provider approves that API classification for the exact OTP template; do not assume regulatory category. RTM chain bound at provider before enablement. Every template uses exactly one approved OTP variable, no user-supplied body or arbitrary URL. EN plain if ASCII; TE/HI/TA/KN Unicode. Locale absent defaults en; unsupported locale 400; missing requested approved template 503, no language substitution. Normalize PHONE to +91 + ten valid Indian mobile digits, reject other inputs and malformed prefixes. EMAIL is a separate unimplemented provider, 503 even when SMS is on.

```ts
type SmsSendInput = {
  challengeId: string; toE164: string; otp: string;
  locale: 'en' | 'te' | 'hi' | 'ta' | 'kn';
};
type SmsSendResult =
  | { kind: 'ACCEPTED'; providerMessageId: string }
  | { kind: 'REJECTED'; reason: 'BAD_REQUEST' | 'AUTH' | 'RATE_LIMIT' | 'DELIVERY_FAILED' }
  | { kind: 'UNKNOWN'; reason: 'TIMEOUT' | 'NETWORK' | 'UPSTREAM' | 'MALFORMED' };
```

| Provider result | Internal/public outcome |
|---|---|
| HTTP 200, JSON `SMSMessage.Sid` valid, `AccountSid` equals configured SID, normalized To matches recipient, Status in queued/sending/submitted/sent | ACCEPTED, persist SID after redaction; only then request HTTP 202, delivery pending; never claim delivered |
| HTTP 200 with failed/failed-dnd | REJECTED, 503 PROVIDER_UNAVAILABLE, invalidate challenge |
| 400 / 401 or 403 / 429 | REJECTED BAD_REQUEST/AUTH/RATE_LIMIT; 503 externally; local rate cap uses 429 + Retry-After. Trip ops alert on auth or DLT rejection. |
| 5xx, timeout, socket failure, unexpected status, redirect, missing/mismatched schema or account | UNKNOWN; 503; no usable OTP; no blind retry |
| Authenticated GET `/v1/Accounts/{account_sid}/SMS/Messages/{Sid}.json` | read-only receipt verification; compare expected SID/account/to in memory; keep bounded status and receipt timestamp only |

No documented create-idempotency guarantee for this SMS API: `CustomField` is correlation, not an idempotency key. Do not retry POST on 429/5xx/timeout automatically. A new explicit request after cooldown issues a new code; old reservations are invalidated. Optional DLR callback is not trusted for authentication without an approved provider signature mechanism; use authenticated status GET for evidence. DLR never marks challenge VERIFIED.

### 2.2 Durable challenge handling (not just transport)

Baseline `017_v14_69_wave_r_shell_auth.sql` creates `atithi_product_v1.auth_otp_challenges`: tenant/id composite PK, channel, masked destination, HMAC-compatible `otp_sha256`, attempts/max_attempts, cooldown/expiry, consumed_at, PENDING/VERIFIED/EXPIRED/LOCKED. Do not infer account identity from masked last four. Extend via a single new migration (owner assigned number) with a companion `atithi_product_v1.live_otp_dispatch` row per challenge:

- PK/FK (tenant_id, challenge_id) → auth_otp_challenges(tenant_id,id); user_id FK → users(tenant_id,id); purpose fixed `PHONE_VERIFICATION`, optional pre-auth login only after separate authorization below. Store session binding HMAC (never cookie/bearer), destination_key HMAC(tenant/channel/full canonical phone), IP HMAC, locale, template version/hash, state RESERVING/ACCEPTED/REJECTED/UNKNOWN, provider_account_sid (nonsecret identifier), nullable provider_sid, created_at/accepted_at. Unique (provider account, provider_sid) where not null; index (tenant_id,destination_key,created_at DESC), (tenant_id,user_id,created_at DESC). No raw recipient/text/code in either table.
- FORCE + ENABLE RLS using existing `atithi_product_v1.require_tenant_id()`; tenant-filtered SELECT/INSERT and narrow state updates for app_runtime; no DELETE/TRUNCATE; all identity/digest fields immutable after insert; terminal REJECTED/UNKNOWN cannot become ACCEPTED via callback. Expiration/consumption only through guarded transactions. Migration owner applies twice; test role grants after clean apply.
- Initial safe launch: require existing authenticated subject (four roles only), same-origin/CSRF, a tenant-scoped active account, eligible phone-verification purpose and server-authorized subject/destination binding. For worker cohort use the verified `workers.user_id`/phone_hash mapping only after confirming the deployed normalization/hash contract; do not accept arbitrary user/role in body. If no authoritative enrollment proof exists, **keep that cohort disabled**. Public login cannot use this verification endpoint as authentication merely because OTP matched.

Request sequence (all database times use now(), no in-process map as source of truth):

1. Preserve method/schema/origin/tenant checks. Require ready adapter, safe PG16 app_runtime, canary allowlist and eligibility before any reservation. Add optional `locale` enum. For unauthenticated request during initial phone-verification rollout return 503 PROVIDER_UNAVAILABLE (no public login support); authenticated invalid/cross-tenant subject 403. Apply durable global ingress limiter + 5 requests/hour per destination and subject, 20/hour per IP, max one /60s per tenant+destination across all app instances. Use HMAC for limiter keys and transaction advisory locks in deterministic sorted order, PG clock and bounded retention; deny on limiter/store unavailable.
2. In one tenant transaction lock destination/subject limits; expire old unconsumed PENDING challenges; generate `crypto.randomInt(0,1_000_000).toString().padStart(6,'0')`, UUID; compute `HMAC-SHA256(secret, "otp:v1:"+tenantId+":"+challengeId+":"+code)`; insert PENDING challenge with masked last4, max_attempts=5, expiry=now()+300s, cooldown=now()+60s; companion RESERVING row; commit **before** provider call. Retry/crash/ambiguous reservation remains unusable. Use code only in memory then release references.
3. Send exactly once outside DB transaction. On ACCEPTED, transaction CAS RESERVING→ACCEPTED with SID and timestamp only if unexpired; after commit `202 {"ok":true,"data":{"challengeId":"…","expiresInSec":300,"cooldownSec":60,"deliveryStatus":"ACCEPTED"}}` (expiry/cooldown values are actual remaining time rounded down, not reset). On rejection/timeout/CAS failure mark companion REJECTED/UNKNOWN + expire challenge where possible, 503. If write fails, never return usable challenge; background expire unresolved RESERVING. No SMS cost or worker fee recorded against worker.
4. Verify: same subject/tenant/session/purpose, companion ACCEPTED, PENDING, unexpired, unconsumed, attempts <5, check digest using timingSafeEqual (64 lower hex → 32 bytes). Lock challenge and companion in tenant transaction, compare then update atomically. Wrong OTP increments attempts once, 401 INVALID_OTP, fifth locks + 423 CHALLENGE_LOCKED. Expired 410 OTP_EXPIRED; consumed 409 OTP_ALREADY_CONSUMED; unknown/mismatched generic 401. Correct sets VERIFIED + consumed_at exactly once; commit then HTTP 200 `{"ok":true,"data":{"verified":true,"purpose":"PHONE_VERIFICATION"}}`. Concurrent correct calls: one success. Disabled verify 503, no mutation. No user impersonation, no ADMIN MFA step-up substituting OTP.

**Separate P0 if product needs passwordless OTP sign-in:** users table has email/password/role, not a general verified-phone login directory; workers has phone_hash, not a universal 4-role identity binding. To enable public sign-in explicitly approve immutable audited phone-enrollment mapping unique (tenant, canonical keyed phone), server-selected active user/role and short-lived pre-auth transaction binding; apply same origin/rate/tenant/anti-enumeration controls, revalidate user and ADMIN IP policy, and atomically consume grant + issue existing paired durable product session/cookie using the real `/api/v1/auth/login` issuer (cookie rotation/audience/CSRF; no token in local storage or response beyond existing contract). Do not mint credentials from a bare challenge verification, permit public phone claim, or bypass MFA. Until that separate reviewed change passes PG16/E2E, OTP sign-in remains HOLD even if SMS transport/phone verification succeeds.

## 3. RazorpayX payouts — exact outbound and durable lifecycle

[India bank-account payout API](https://razorpay.com/docs/api/x/payouts/create/bank-account) · [Payout GET](https://razorpay.com/docs/api/x/payouts/fetch-with-id) · [Payout list](https://razorpay.com/docs/api/x/payouts/fetch-all) · [Payout API overview](https://razorpay.com/docs/api/x/payouts) · [Idempotency](https://razorpay.com/docs/api/x/payout-idempotency/make-request). Provider keys authorize external money movement; enable only after owner, CA and security controls, not on credential arrival.

### 3.1 Intent contract and safe wire mapping

No direct payout endpoint accepting arbitrary worker/client amount or bank IDs. From tenant-scoped approved payable and worker pay terms resolve worker/payable identities, immutable positive net payable, verified bank fund account `fa_...` and debit account mapping; verify worker fee=0n, zero wallet, currency INR, rail DIRECT_BANK_DBT, maker≠checker and existing single-use ≤300s MFA, CA and funding/reserve guard. Agency cannot override destination. Provider verification and payable authorization must be durable, not a UI flag. Reject UPI, wallets, ambiguous BANK_TRANSFER (unless explicitly resolved to authorized IMPS/NEFT); first canary IMPS only.

Proposed additive `atithi_v14.live_razorpayx_intents` (legacy outbox dispatch path only): composite PK/FK (tenant_id,payout_id) → payout_outbox; unique payable allocation key (tenant,payable_id), global unique provider_key UUID and unique provider account + provider_payout_id if present; immutable tenant/payable/worker/fund-account binding, amount_paise BIGINT check 100..9007199254740991, worker_fee_paise BIGINT CHECK =0, currency INR, rail DIRECT_BANK_DBT, mode IMPS/NEFT, debit-account secret **reference** and immutable version, reference_id = payout_id UUID (36 chars), canonical request SHA-256, state PREPARED/SUBMITTING/PENDING/UNKNOWN/PROCESSED/FAILED/REVERSED, nullable canonical UTR and provider_payout_id, version/time; store no raw bank account credentials. Use UUIDv4 persisted once from randomUUID for X-Payout-Idempotency (provider permits 4–36 characters; not arbitrary legacy idempotencyKey text). Enforce same business payable globally per tenant through durable approved writer; no second intent while unresolved or paid. For GM25 select its own durable payable/settlement FK instead of the legacy outbox only after explicit architecture approval; NEVER create both dispatch jobs for one obligation. ENABLE/FORCE RLS with existing atithi_v14 tenant policy, narrow grants/immutable binding trigger, no DELETE/TRUNCATE. Append-only event evidence and adjustment journals; state CAS.

```ts
function toProviderAmount(paise: bigint): number {
  if (paise < 100n || paise > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error('PAYOUT_AMOUNT_OUT_OF_RANGE');
  }
  const n = Number(paise);
  if (!Number.isSafeInteger(n) || BigInt(n) !== paise) throw new Error('PAYOUT_AMOUNT_OUT_OF_RANGE');
  return n; // only at unavoidable provider integer JSON boundary
}
function canonicalUtr(value: string): string {
  if (/[\x00-\x1F\x7F-\x9F]/.test(value)) throw new Error('INVALID_PROVIDER_UTR');
  const v = value.trim();
  if (!/^[A-Za-z0-9_-]{6,64}$/.test(v)) throw new Error('INVALID_PROVIDER_UTR');
  return v.toUpperCase();
}
```

No floating-point arithmetic. The legacy outbox mapper already bounds its number; convert with exact guard / preferably read amount_paise::text and BigInt at repository boundary. Never clamp/round a payable. UTR strict ASCII, reject inner whitespace/control and synthetic refs (including configured test fixture prefixes); use canonical uppercase for matching and P1-02 persistence; don't rewrite historical fingerprints. DB uniqueness `034d` plus legacy UTR uniqueness remains enabled. For real provider responses, validate origin, fund account, amount, currency, mode, reference and expected payout ID, so regex alone does not constitute UTR authenticity.

```http
POST https://api.razorpay.com/v1/payouts
Authorization: Basic base64(RAZORPAYX_KEY_ID + ":" + RAZORPAYX_KEY_SECRET)
Content-Type: application/json
Accept: application/json
X-Payout-Idempotency: {stored_provider_uuid}
```
```json
{
  "account_number": "<approved_live_debit_account>",
  "fund_account_id": "<verified_bank_fund_account_id>",
  "amount": 100,
  "currency": "INR",
  "mode": "IMPS",
  "purpose": "payout",
  "queue_if_low_balance": false,
  "reference_id": "<durable_outbox_uuid>",
  "narration": "AtithiOps DBT",
  "notes": {"payout_id": "<durable_outbox_uuid>"}
}
```

Example amount 100 paise is a proposed internal canary only; real amount from approved payable. Provider fees/tax are charged to approved business funding, never deducted from worker DBT. Serialize fields in fixed order, SHA-256 exact bytes; persist fingerprint before dispatch, reconstitute identical bytes using immutable secret version; don't persist raw debit account or credentials. Amount in arbitrary notes forbidden; notes only opaque payout UUID. No virtual wallet/UPI payout. Validate known provider minimum, configured max and approval. First canary has one single-use intent for one authorized control beneficiary and exact 100 paise if permitted; otherwise leave gates off until amount separately approved.

### 3.2 HTTP/result/retry mapping

Extend `PayoutDispatchOutcome` with `{status:'SUBMITTED_PENDING'; providerPayoutId:string}` and explicit unknown state; `lookupPayoutStatus` must be tenant+intent scoped (existing key alone is inadequate unless adapter instance bound to tenant and persisted mapping). Never set `supportsProviderIdempotency=true` solely from config. For initial pilot use **zero automatically repeated POSTs** even though provider supports same-key retries; permit only reconciled, owner-approved same-key exact-byte retry if Razorpay confirms the first attempt is safely retryable within its guarantee. No new key on timeout.

| Observed response/event | Adapter result and action |
|---|---|
| 200/201 valid payout entity, queued/pending/processing | SUBMITTED_PENDING; persist provider payout ID; no final success, no fake UTR |
| 200/201 processed with valid UTR | Store provider ID, verified observation; reconcile through single authoritative transition; success only on durable commit |
| processed but UTR null/invalid | Pending confirmation / UNKNOWN + alert; lookup using provider ID; no SUCCEEDED |
| valid explicit failed/rejected/cancelled/reversed entity | Persist provider status; FAILED or REVERSED via reconciler; no retry/replacement automatically |
| 400 with explicit failed payout or provider documented definitive validation error | Persist definitive evidence; terminal failed or unresolved as appropriate; no assumption that all 400 mean no payout |
| 401/403, 429, 409, 5xx, timeout/abort/network, unexpected/malformed 2xx/status/mismatch | UNKNOWN once POST may have occurred; stop repeated dispatch, operator alert, lookup; 401/403 also trip readiness circuit |
| Local readiness/auth/invalid intent before HTTP attempt | NOT_DISPATCHED, no provider call, release fenced claim without burning attempt; never misclassify a timeout as pre-dispatch rejection |

Map safe terminal results into public state only after commit; provider 2xx is not HTTP payout success. Where a synchronous submission endpoint exists, 202 only after durable pending acceptance; 503 PROVIDER_UNAVAILABLE on unavailable/ambiguous with status lookup reference if authorized, never fake 200. Default polling interval 30s, exponential 30/60/120/240/300s cap; ≤10s read deadline, maximum 24h automated reconciliation then alert/manual hold, never auto-cancel/new payout. GET known ID `/v1/payouts/{pout_id}`; if unknown, read-only paginated account/fund-account list matching exact reference_id + amount + fund-account + mode + currency, verify exactly one candidate then GET by ID. Zero/multiple matches ≠ NOT_FOUND proof; unknown stays locked. Do not invent GET-by-idempotency endpoint.

Critical persistence sequence:
1. In tenant transaction validate claim owner/generation/lease headroom and authorized payable; create immutable PREPARED intent (unique obligation/key). Set SUBMITTING before leaving transaction. Only PREPARED→SUBMITTING CAS grants one initial POST. Recheck owner flag and fence; if lost before call record proven local non-dispatch, hold for explicitly authorized resume.
2. Dispatch outside locks. Commit known provider ID/observation with CAS. Webhook may arrive first and wins by valid state transition; a late POST response cannot regress it. Crash after SUBMITTING is UNKNOWN until reconciliation; never treat restart as first attempt.
3. Modify claim/reclaim SQL to exclude any payout with a live intent beyond PREPARED; keep unresolved outbox nonterminal in RETRY_WAIT (clear lease, no retry attempt consumption), and resolver polls intent records independently. Atomic recovery for expired SUBMITTING lease moves to UNKNOWN + non-dispatchable RETRY_WAIT; no generic reclaim/dead-letter exhaustion. Lock intent and outbox with tenant/claim/version predicates. Only reconciler may settle that row; use separate fenced reconciliation transition, not stale completePayoutClaim. Preserve terminal-row immutability. No pending → DEAD_LETTER just because provider takes time. Existing ambiguous legacy DEAD_LETTERs require separate finance adjustment workflow, never unlock/delete terminal records.
4. In single durable transaction apply final provider observation, outbox state and payable/pay-terms/journal effects. PROCESSED with authentic UTR → SUCCEEDED; definitive FAILED → DEAD_LETTER with retained intent evidence and no false paid ledger; pending/unknown remain nonterminal; REVERSED uses adjustment path below. If any matched durable writer is unavailable, hold live gate off.

## 4. Signed payout webhooks / P1-01 / P1-02

Use provider-native raw ingress **POST /api/webhooks/razorpay** for this legacy adapter. Register payout.processed, payout.failed, payout.reversed (also pending/queued/initiated/updated/rejected/cancelled where available), separate from buyer payment webhooks. Raw-body buffer cap 1 MiB; check single X-Razorpay-Signature using HMAC-SHA256 of exact bytes with `RAZORPAY_WEBHOOK_SECRET`, timingSafeEqual with validated lengths before parse. 503 missing signing/store, 401 invalid signature, 400 malformed JSON/entity, 403 unmapped signed account_id. Map tenant through exact deployment account map, no unsigned tenant header or default-tenant fallback for live. Do not trust custom top-level payoutId/amountPaise overrides; extract only signed `payload.payout.entity` and match the bound intent.

Required native payload: signed account_id, event name, entity.id (`pout_...`), entity.status, integer amount, INR currency, fund_account_id, mode, reference_id, notes.payout_id (if present must match), optional utr, status_details.reason. Event names and entity state must agree. For a callback before POST response, bind provider ID only to the unique verified intent via reference + all immutable fields. No matching intent → durable quarantine + 409 (or 503 if dependency transient); no state/ledger write. Reject mismatched amount/beneficiary/status/currency/reference. New live event dedupe = account/tenant + signed payload id when available, otherwise SHA-256 of raw bytes (existing route derives identity this way); unsigned X-Razorpay-Event-Id is diagnostic only. Store raw fingerprint, not body; unique identity with exact-byte replay returns 200 **after** durable commit, mutated fingerprint 409. Additionally lifecycle event key (provider account+payout ID+normalized status+effect kind) ensures semantically duplicate events with different transport IDs never repeat monetary effects. Preserve native timestamps; late legitimate events must be reconciled (do not force them through GM25 five-minute custom envelope); stale events cannot regress state. 503/5xx on persistence failure; no replay reservation left committed after rollback.

| Signed event | Durable rule |
|---|---|
| payout.processed | Confirm actual amount and normalized UTR; missing UTR → PENDING + authenticated GET; valid UTR writes once only. Different payout claiming same uppercase UTR → 409 DUPLICATE_UTR + kill/alert. Older processed after reversal must not reopen paid state. |
| payout.failed | Treat matching confirmed failed provider payout as terminal failure only if no settled credit; stop retry; retain payable for separately approved remediation. Existing legacy webhook only appends last_error; fix live route so authoritative status actually changes. |
| payout.reversed | Full reversal after processed: append exactly one compensating adjustment/journal and outbox reversal evidence, preserve original immutable SUCCEEDED/UTR, projection shows REVERSED / net disbursed zero. Reversal before processed: store definitive provider final evidence, no invented previous credit, no auto retry. Require exact full amount; partial/contradictory amount → quarantine. A later stale processed event does not restore funds. |
| other known pending events | Persist observation, only nonterminal state, no paid ledger. Unknown type: durable ignored audit, never payout success. |

**GM25/P1-02:** `034d` creates tenant-scoped unique uppercase/trimmed UTR indexes on both GM25 final tables. Do not remove them. Existing GM25 envelope needs non-null `utr_reference`, event types PROVIDER_ACK_QUEUED / PROVIDER_SETTLED / PROVIDER_FAILED and idempotency uniqueness; its current contract disallows reversal after confirmed without adjustment. Therefore native payout event ledger lives separately from final UTR identity. If the actual pilot payable authority is GM25, first authorize native ingress → intent matching → transaction-level GM25 repository mapping: pending/failure-without-UTR stored in intent/events, no fake final UTR row; valid processed invokes one final settlement write with canonical UTR; reversal uses one append-only adjustment linked to original rather than attempting second insert with same UTR/idempotency key. No synthesized re-signed HTTP request and no dual legacy+GM25 financial writes. Until this mapping, valid payable writer and projection are proven, keep GM25 live payouts disabled. Require explicit owner selection of one authoritative accounting route at cutover.

## 5. Exact test contract (new isolated files only, after unfreeze)

Names: `server/liveAdapterSwapReadiness.test.ts` (node:test, injected fetch, fixed clock, no internet), `server/liveAdapterSwapReadiness.pg16.spec.ts` (real PG16 app_runtime, mounted route, two tenants, no provider network). IDs below are required independent assertions, not a claim that tests are implemented or passing. Run tests with env restored per case; live flags must never be inherited by CI. Use generated synthetic values; no production data. Each no-egress case asserts fetch spy calls===0, each no-write case proves row counts before/after.

| ID | Given → action → exact expected |
|---|---|
| G01–04 | Unset, false, malformed flag, credentials only → each 503 PROVIDER_UNAVAILABLE; zero claims/challenges/calls. Missing signing/store/approval or test credentials → same fail closed even flag true. Valid configured status never implies VERIFIED. |
| G05–06 | Sandbox true, conflicting SMS legacy/new key, or unknown vendor/URL → no egress. Disable midflight → no new POST; known signed callbacks still processed and committed. |
| S01 | Valid PH + registered subject + all gates → one form POST; exact path, Basic auth, PE/header/template/locale, one OTP variable; mocked 200 valid SID → 202 ACCEPTED, no raw OTP/phone response. |
| S02 | Same last4, different phones and tenants → independent cooldown; 10 concurrent requests same destination → one send/one usable challenge; others 429, no duplicate sends. |
| S03 | en/te/hi/ta/kn templates and Unicode encoding exact; unmapped locale or DLT template → 400/503 and zero call; EMAIL always 503. |
| S04 | 400/401/403/429, failed-dnd, timeout, malformed 200, account/recipient mismatch → each 503, zero usable challenges, no retry; rejection stays recorded for cooldown. |
| S05 | Crash after reserve or after provider 200 before DB commit → no accepted challenge/verification; retry within 60s 429; next explicit request invalidates earlier code. |
| S06 | Correct active OTP → one 200 VERIFIED; parallel replay → 409; wrong code 1–4 → 401, fifth 423; expiry at 300s → 410; disable 503 no mutation. |
| S07 | Wrong tenant/session/subject, spoofed role/destination, unauthenticated initial rollout → 403/401/503 as above, no access/session minted; ADMIN MFA untouched. |
| S08 | DB/audit/log/APM dump: OTP, full phone, body, creds, raw vendor errors absent; same OTP across challenge IDs has different digests. |
| P01 | Flag off, missing entitlement/CA/store/fund mapping/verification, UPI/wallet/nonzero fee/unauthorized maker → no POST; no claim for globally unready adapter. |
| P02 | 99n, >MAX_SAFE_INTEGER, fractional input, mismatch with approved payable → reject before POST. 100n → JSON amount 100; provider charges not subtracted. |
| P03 | Parallel workers/two tenants, restart after SUBMITTING → one POST per payable; stored provider key UUID, exact body hash stable, same key never reused across tenants. |
| P04 | 2xx queued/pending/processing with pout ID → durable pending, no UTR/SUCCEEDED; poll/restart/reclaim cannot re-POST or dead-letter while unresolved. |
| P05 | 2xx processed null UTR → pending; later authentic GET/processed callback with valid UTR → one successful commit; canonical uppercase. |
| P06 | Timeout, 429/5xx, malformed 2xx, crash after HTTP → UNKNOWN, GET/list only, no automatic POST; no match or >1 match retains lock. |
| P07 | Genuine provider failed/rejected/reversed before credit → no paid ledger; no automatic new intent. Pending expiry alerts without terminal fabrication. |
| P08 | Valid signed processed → actual intent/amount/worker/account match, one settlement + balanced journal. Same raw event 200 replay, changed body same identity 409, duplicated semantic effect different event IDs still only one credit. |
| P09 | Signed full reversal after processed → exactly one compensation and net zero credited; stale processed cannot reopen; repeated reversal no second adjustment; partial reversal quarantined. |
| P10 | Lower/uppercase UTR for two distinct payouts same tenant → duplicate rejected by 034d (GM25) or existing legacy index; 409, no second journal. Prove same-UTR reversal does not attempt second final identity insert; don't weaken existing cross-tenant/global uniqueness. |
| P11 | Tampered signature, unsigned tenant header, unmapped signed account, mismatched amount/fund ID/payout ID, unknown intent → 401/403/409; no financial mutation. |
| P12 | Inject failure before COMMIT, retry same event → first 503/5xx and zero committed replay state, second succeeds once. |
| P13 | Late POST response after webhook, lease loss, double worker race → state monotonic/fenced, zero duplicate payments, correct reconciliation. |
| P14 | Captured Authorization/account/UTR/raw response absent from logs; no VITE_* secrets; worker fee always 0n; no worker wallet. |
| P15 | Legacy terminal historical rows immutable, no synthetic GM25 UTR, no double legacy+GM25 writes; declared authoritative route required. |

Representative pure test block (implementation must expose the named pure helpers or equivalent tested public adapter):
```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canonicalUtr, toProviderAmount } from './adapters/liveRazorpayX';

test('P02: exact paise and provider boundary', () => {
  assert.equal(toProviderAmount(100n), 100);
  assert.equal(toProviderAmount(9007199254740991n), Number.MAX_SAFE_INTEGER);
  assert.throws(() => toProviderAmount(99n), /PAYOUT_AMOUNT_OUT_OF_RANGE/);
  assert.throws(() => toProviderAmount(9007199254740992n), /PAYOUT_AMOUNT_OUT_OF_RANGE/);
});
test('P10: canonical uppercase UTR rejects whitespace/control', () => {
  assert.equal(canonicalUtr(' abcdef123 '), 'ABCDEF123');
  assert.equal(canonicalUtr('ABCDEF123'), 'ABCDEF123');
  assert.throws(() => canonicalUtr('ABC DEF123'), /INVALID_PROVIDER_UTR/);
  assert.throws(() => canonicalUtr('ABCDEF123\n'), /INVALID_PROVIDER_UTR/);
});
```

Run after owner-authorized implementation:
```bash
npx tsx --test server/liveAdapterSwapReadiness.test.ts
# Use the existing CI PG16 integration harness; DATABASE_URL must be preloaded from the secure app_runtime connection, not superuser:
: "${DATABASE_URL:?PG16 app_runtime connection required}"
npx tsx --test server/liveAdapterSwapReadiness.pg16.spec.ts
npx tsx --test server/waveR.test.ts server/externalAdapters.test.ts server/v4ExternalAdapters.test.ts server/v4ExternalProviderGate.test.ts server/v4RazorpayWebhookDryRun.test.ts server/v4Gm25DbAndWebhookContracts.test.ts
npm run lint
npm test
npm run build
node scripts/check-ui-rollout-gates.mjs
git diff --check
```
Register PG16 test in existing workflow; assert PostgreSQL 16, role app_runtime/no superuser/no bypass-RLS and test count >0; fail on skip/vacuous proof. Coordinator runs 4,859 prior PG16 contracts (or current count) green, both Arena C/D suites unchanged, full CI + secret scan (dist), migration double-apply and RLS/forbidden mutations. No dependency or UI budgets changed. The two pure-helper examples were extracted and evaluated locally; the proposed adapter, repository, HTTP and PG16 tests are not implemented or run. Do not claim integration test completion from this spec.

## 6. Owner live credential arrival: precise go/no-go smoke

### A. Preparation (both flags FALSE)
- [ ] Owner approves narrowly scoped unfreeze, implementation review, deployed SHA, current CI green; CA signed payout model + DPDP approved OTP scope, confirmed staging/pilot owner allowlists; select exact DLT aggregator and authoritative payout ledger.
- [ ] Vault secrets provisioned, no terminal echo/screenshots; validate account IDs/PE/header/templates/license, DLT binding and provider webhook settings. Verify outbound static IP matches Razorpay allowlisting; TLS and DNS/egress configured.
- [ ] PG16 real check (app_runtime/NOBYPASSRLS), approved challenge/intent migrations twice, signed-account tenant map, durable payable/terms, bound fund account and reversal writers. Negative gate smoke: valid OTP request 503, payout worker no claims, no vendor traffic, zero new rows; wrong signature 401.
- [ ] Use owner-approved isolated tenant and control handset/account, synthetic records only; verify no real worker receives test messages or funds; canary flags true. Do NOT toggle a production-wide flag or put live secrets into test automation.

### B. DLT SMS OTP first
- [ ] Confirm approved template per supported locale and activated route. Turn only LIVE_SMS_OTP_ENABLED=true in controlled deployment; payout stays false.
- [ ] Use authenticated eligible control subject; POST /api/wave-r/auth/otp-request with PHONE, own tenant and approved locale. Expect 202 + challenge ID after vendor acceptance; actual handset receives exact approved text. Verify real message SID/status via authenticated GET, not raw screenshot containing OTP/phone.
- [ ] Submit /api/wave-r/auth/otp-verify using code on device, expect one 200 verified. Prove 60s cooldown, 300s expiry, five-attempt lock, replay rejection, tenant/role denial and no public sessions. Run en/te/hi/ta/kn on consented test devices and relevant Jio/Airtel/Vi networks; record provider receipt and no OTP value.
- [ ] Kill flag; next valid request 503 and no call. Re-enable only on owner acceptance. If public OTP login is in scope, additionally prove real durable session/cookie issuance/revocation, no cross-tenant/role escalation and ADMIN MFA; otherwise leave sign-in gate unverified. SMS transport and PHONE_VERIFICATION may be independently evidenced.

### C. RazorpayX — last / only with written approval
- [ ] Provider dashboard shows live payout entitlement, correct account, allowlisted NAT, verified fund account and signed webhook URL/subscriptions; distinct maker/checker, MFA, authorized payable (100 paise if provider/CA permit), one-time canary permit, zero worker fee. Capture opening balances and ledger sums in restricted evidence.
- [ ] Switch only LIVE_RAZORPAYX_PAYOUTS_ENABLED=true in controlled deployment. Run one approved outbox job; prove one POST, stable X-Payout-Idempotency, provider payout ID, pending state honest. Stop new payout dispatch immediately after first attempt; reconcile via callback/GET even with flag off.
- [ ] Genuine payout.processed + actual bank confirmation/UTR, uppercase unique UTR, exact amount, fees separate, event/intent/payable/journal/outbox reconciled, debits=credits, worker_fee_paise=0, no wallet. If UTR missing/pending/unknown, HOLD and investigate; no retry/new payout.
- [ ] Safely prove signed duplicate/out-of-order/failed/reversed and rollback paths in sandbox/controlled integration tests; obtain genuine provider reversal evidence if available without creating artificial transactions involving workers. Do not manufacture a live reversal; mark unobserved production paths separately. Obtain CA/owner acceptance and provider evidence. Stop on any mismatch, duplicate, unauthorized bank destination, nonzero fee, webhook persistence failure or secret leak. Rollback flags off, preserve all financial and audit data, continue reconciliation and incident response.
- [ ] Attach restricted evidence bundle (redacted approvals, deployed SHA, provider request/receipt refs, timestamps, PG16/CI IDs, negative test outputs, bank statement/UTR match, signed reconciliation). Mark each destination VERIFIED only after its actual owned end-to-end proof; credentials, mock tests, sandbox pass or adapter readiness are not production verification.

**Final rule:** No frozen change authorized by this document. No live money or SMS dispatched. Neither provider is VERIFIED from this work.
