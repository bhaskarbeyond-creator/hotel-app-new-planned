# Pan-India AtithiOps V4 — API Error Envelope, HTTP Semantics & RBAC Audit (AI Studio Snapshot)

> **Branch Caveat (`audit/v4-isolated-slices` vs `main`):** AI Studio 3 generated this audit against an earlier `main` snapshot (before `server/waveCE2eApi.ts`, `server/waveCBatch2Api.ts`, `server/stubGapPackAApi.ts`, `server/stubGapPackBApi.ts`, and `BUYER` MFA existed on `audit/v4-isolated-slices`). Treat Wave C / `BUYER` MFA statements here as stale for `audit/v4-isolated-slices`; keep the `index.ts`/`productApi.ts` `405 Allow`, envelope, rate-limit, and idempotency findings for live verification.

> **Audit Scope**: Endpoint-by-endpoint static audit of `server/index.ts` (2,651 lines), `server/productApi.ts` (4,329 lines), `server/auth.ts`, `openapi.product.v1.yaml` (345 lines), and all mounted sub-routers dispatched by `server/index.ts` (`lines 568–857`).
> **Absent Target Files Notice**: Four filenames listed in the audit brief — `server/waveCE2eApi.ts`, `server/waveCBatch2Api.ts`, `server/stubGapPackAApi.ts`, and `server/stubGapPackBApi.ts` — **do not exist in this workspace** (zero references across `server/`). Adjacent mounted Wave C / Wave / V4 routers (`server/waveCApi.ts`, `server/unifiedApprovalsApi.ts`, `server/safetySosApi.ts`, `server/waveRApi.ts`, `server/v4ReportsExportsApi.ts`, `server/v4FinalWorkerOpsApi.ts`, etc.) and unmounted `server/v4PendingWorkerApi.ts` were inspected instead.

---

## 1. Executive Summary of Findings

| Audit Control | Compliance Status | Concrete Gap (`file:line`) |
| --- | --- | --- |
| Canonical `{ ok, requestId, data \| error }` envelope | **FAIL (0 / 100%)** | `server/index.ts:301` & `server/productApi.ts:2553` emit bare `{ error, reason? }` / flat payloads (no `ok`, no `requestId`, no `data`). Sub-routers emit `{ ok: true, ...flat }` / `{ ok: false, code, error }` (no `requestId`, no `data`). |
| `405 Method Not Allowed` + `Allow` header | **FAIL** | `server/index.ts:530–2610` & `server/productApi.ts:2913–4278` have **zero `405` checks** (fall through to `404` at `index.ts:2605`, `productApi.ts:4277`). All 20 mounted sub-routers with `405` omit the `Allow` header; only unmounted `server/v4PendingWorkerApi.ts:17,517` emits `Allow`. |
| CSRF & Origin checks on mutations | **PARTIAL FAIL** | `productApi.ts:2827–2849` enforces Origin + `X-CSRF-Token` on cookie mutations (`authenticateProductRequest`). **12 `POST` routes in `server/index.ts`** (`L964,1189,1274,1508,1575,1679,1766,1972,2053,2277,2367,2452`) lack Origin/CSRF checks; 5 internal routes (`L1508–1972`) accept static bearer + raw `x-tenant-id`. |
| Strict 4 roles `ADMIN \| BUYER \| AGENCY \| WORKER` (`0 SYSTEM`) | **FAIL** | `server/auth.ts:5,11–16` defines `'SYSTEM'` in `AuthRole`. `server/index.ts:971,2140,2284` allow `['ADMIN', 'SYSTEM']`. All `productApi.ts` & Wave/V4 routers enforce 4 roles only (`waveRApi.ts:1106` explicitly denies `'OPERATOR'`). |
| `maker !== checker` enforcement | **PASS (with note)** | Enforced across approvals (`unifiedApprovalsApi.ts:1135,1234,…`), reports (`productApi.ts:4188`), disputes (`4244`), safety/appeals/DPDP (`safetySosApi.ts:1480,2157,2508`), compliance (`waveCApi.ts`), feature flags (`waveUApi.ts`), policy (`waveFApi.ts`), user self-suspend/demote (`productApi.ts:1476,1577`). |
| MFA step-up (`ADMIN`/`BUYER` only) | **DRIFT (`ADMIN` only)** | MFA routes (`productApi.ts:3192–3434`) & step-up gates (`productApi.ts:3591,3665`, `unifiedApprovalsApi.ts:174–176`, `safetySosApi.ts:607–656`) permit **`ADMIN` ONLY**. `BUYER` gets `403` on `/api/v1/auth/mfa/*` and has no step-up on buyer approvals/orders. `AGENCY`/`WORKER` cleanly excluded. |
| Rate limiting (`429`) | **FAIL (3 routes only)** | Present **only** on `POST /api/v1/auth/login` (`productApi.ts:2954`), `POST /api/integrations/whatsapp/send` (`index.ts:1059`), and `POST /api/wave-r/auth/otp-request` (`waveRApi.ts:622`). Missing on `/auth/mfa/*`, `/assignments/:id/clock`, `/bookings`, webhooks, payouts, and all other mutations. |
| Idempotency keys on mutations | **PARTIAL FAIL** | Present on `POST /api/v1/bookings`, WhatsApp send, Razorpay orders, sponsor reservations, and 7 sub-routers; **missing** on `PATCH /api/v1/bookings/:id`, `PUT .../assignments`, `PATCH /api/v1/assignments/:id`, `gate-token`, `reports`, `disputes`, `POST /api/v1/approvals/:kind/:id/decide`, `POST /api/payouts/claim`, `POST /api/qr/redeem`, etc. |
| Body-size caps | **PASS (uneven)** | `server/index.ts:131,346` & `productApi.ts:56,2582` cap at `1 MB`; sub-routers cap at `16 KB–256 KB`. Five Wave J–N / coverage / pending-worker routers are GET-only with no body reader. |
| `openapi.product.v1.yaml` parity | **FAIL (Stale)** | Documents **13 paths** vs **28 routes** in `server/productApi.ts` (misses `/auth/session`, `/auth/mfa/*`, `/auth/sessions*`, `/admin/users*`) and specifies `ErrorResponse { error, reason }` instead of `{ ok, requestId, error }`. |

---

## 2. Response Envelope & OpenAPI Drift Analysis

### 2.1 Three Incompatible Wire Envelopes Across Workspace

1. **Direct Routes (`server/index.ts:301–312` & `server/productApi.ts:2553–2569`)**:
   - Success: flat object (`{ token, user, ... }`, `{ booking, persistenceMode }`, `{ items, nextCursor, total }`) — **no `ok`, no `requestId`, no `data`**.
   - Error: `{ error: 'CODE', reason?: string, ...details }` — **no `ok: false`, no `requestId`**. Exceptions in `server/index.ts:1045,1054,1065` add `message`, and `server/index.ts:1624,2106` emit `{ valid: false, reason }` on `401`.
2. **Mounted Wave & V4 Sub-Routers (`unifiedApprovalsApi.ts:190–214`, `safetySosApi.ts`, `waveBApi.ts`–`waveXApi.ts`, `v4ReportsExportsApi.ts`, `v4FinalWorkerOpsApi.ts`, etc.)**:
   - Success: `sendOk` spreads payload directly onto `{ ok: true, ...payload }` — **no `requestId`, no `data` wrapper**.
   - Error: `sendErr` emits `{ ok: false, code, error, ...extra }` — **no `requestId`, `error` is a string message rather than `{ code, message }` object**.
   - *(Note: `waveFApi.ts:594` and `waveSApi.ts:1062` contain a `requestId` variable representing a DPDP domain UUID, not an HTTP request correlation ID.)*
3. **`openapi.product.v1.yaml` (`lines 18–25`)**:
   - Declares `ErrorResponse` with `required: [error]` and `properties: { error, reason }` (lacks `ok`, `requestId`, `code`), omits **15 endpoints** (`GET /api/v1/auth/session`, 6 routes under `/api/v1/auth/mfa/*`, 3 routes under `/api/v1/auth/sessions*`, 3 routes under `/api/v1/admin/users*`), and omits `405`/`415`/`429`/`503` responses on most routes.

---

## 3. Endpoint-by-Endpoint Audit: `server/index.ts` Direct Routes

Every `POST`/`GET` route handled directly in `server/index.ts` (`lines 530–2610`) enforces a `1 MB` body cap (`MAX_BODY_BYTES = 1024 * 1024` at `index.ts:131,346`) and emits non-standard envelopes without `ok`/`requestId`/`405 Allow`.

| Method & Route (`server/index.ts:line`) | Auth & Roles (`0 SYSTEM`?) | CSRF / Origin | Rate Limit (`429`) | Idempotency Key | `405` + `Allow` | Status Codes & Flagged Defects |
| --- | --- | --- | --- | --- | --- | --- |
| `GET /api/health` (`L530`) | Public (`none`) | N/A (GET) | Missing | N/A | **None** (`404` on `POST`) | Returns `200`/`503` `{ status, ... }` without `{ ok, requestId, data }`. |
| `GET /api/integrations/whatsapp/webhook` (`L860`) | Verify token query | N/A (GET) | Missing | N/A | **None** | `200` / `403` plain text (`L872,882`). |
| `POST /api/integrations/whatsapp/webhook` (`L891`) | `X-Hub-Signature-256` (`L896`) | N/A (webhook) | Missing | Payload keys (`L927`) | **None** | `503`/`401`/`400`/`200`; fails closed `503 DURABLE_STORE_REQUIRED` when durable store required (`L919`). |
| `POST /api/integrations/whatsapp/send` (`L964`) | **FAIL: `['ADMIN', 'SYSTEM']` (`L971`)** | **Missing** | **Present** (`L1059`, `429` + `Retry-After`) | **Present** `Idempotency-Key` (`L1009`) | **None** | Allows `'SYSTEM'` role (`auth.ts:5`); fails closed `503` (`L1050`); no CSRF on `authenticateRequest`. |
| `POST /api/integrations/razorpay/payments/webhook` (`L1120`) | Webhook sig (`L1134`) | N/A (webhook) | Missing | Delegated | **None** | `503`/`401`/`400`/`200`; no per-IP webhook rate cap. |
| `POST /api/integrations/razorpay/orders` (`L1189`) | `['BUYER','AGENCY','ADMIN']` (`L1196`) | **Missing** | Missing | **Present** `Idempotency-Key` (`L1205`) | **None** | Missing CSRF/Origin check, rate limit, and `405 Allow`. |
| `POST /api/invoices/draft-pdf` (`L1274`) | `['BUYER','AGENCY','ADMIN']` (`L1281`) | **Missing** | Missing | **Missing** | **None** | Missing rate limit, idempotency key, CSRF/Origin, `405 Allow`. |
| `POST /api/webhooks/razorpay` (`L1346`) | `x-razorpay-signature` (`L1347`) | N/A (webhook) | Missing | Payload `id` / SHA-256 (`L1378`) | **None** | `503`/`401`/`400`/`409`/`200`; no rate limit. |
| `POST /api/qr/mint` (`L1508`) | **Static `internalApiToken` + `x-tenant-id` (`L1515–1520`)** | **Missing** | Missing | **Missing** | **None** | No per-user RBAC (`authenticateProductRequest`), trusts `x-tenant-id`, no idempotency/rate-limit. |
| `POST /api/qr/verify` (`L1575`) | **Static `internalApiToken` + `x-tenant-id` (`L1582–1587`)** | **Missing** | Missing | **Missing** | **None** | Emits `{ valid: false, reason }` on `401` (`L1624`); no rate limit or per-user RBAC. |
| `POST /api/overrides/sign` (`L1679`) | **Static `internalApiToken` + `x-tenant-id` (`L1686–1691`)** | **Missing** | Missing | **Missing** | **None** | Bypasses session RBAC & MFA step-up; no rate limit or idempotency key. |
| `POST /api/settlements/evaluate` (`L1766`) | **Static `internalApiToken` + `x-tenant-id` (`L1774–1779`)** | **Missing** | Missing | **Missing** | **None** | Bypasses session RBAC; uses `422` for policy failures (`L1806–1965`). |
| `POST /api/chat/sanitize` (`L1972`) | **Static `internalApiToken` + `x-tenant-id` (`L1979–1984`)** | **Missing** | Missing | **Missing** | **None** | Bypasses session RBAC; no rate limit. |
| `POST /api/qr/redeem` (`L2053`) | `['AGENCY','ADMIN']` (`L2060`) | **Missing** | Missing | **Missing** (QR jti replay DB check) | **None** | `401` `{ valid: false, reason }` (`L2106`); no CSRF/Origin, no rate limit. |
| `GET /api/payouts/reconcile` (`L2133`) | **FAIL: `['ADMIN', 'SYSTEM']` (`L2140`)** | N/A (GET) | Missing | N/A | **None** | Allows `'SYSTEM'` role (`auth.ts:5`); no rate limit. |
| `POST /api/payouts/claim` (`L2277`) | **FAIL: `['ADMIN', 'SYSTEM']` (`L2284`)** | **Missing** | Missing | **Missing** | **None** | Allows `'SYSTEM'` role; mutation without CSRF, idempotency key, or rate limit. |
| `POST /api/chat/messages` (`L2367`) | `['BUYER','AGENCY','WORKER','ADMIN']` (`L2374`) | **Missing** | Missing | **Missing** | **None** | Mutation without CSRF/Origin, idempotency key, or rate limit. |
| `POST /api/sponsor/reservations` (`L2452`) | `['BUYER','ADMIN']` (`L2459`) | **Missing** | Missing | **Present** (`body.idempotencyKey`, `L2492`) | **None** | Missing CSRF/Origin (`authenticateRequest` only) and rate limit. |
| Static/unmatched paths (`L2605`) | — | — | — | — | **Fallthrough** | Returns `404 { error: 'NOT_FOUND', path }` (`L2605`); `413` at `L2608`. |

---

## 4. Endpoint-by-Endpoint Audit: `server/productApi.ts` vs `openapi.product.v1.yaml`

All 28 routes in `server/productApi.ts` (`lines 2912–4278`) share:
- **Body cap**: `MAX_BODY_BYTES = 1024 * 1024` (`1 MB` at `productApi.ts:56,2582` — returns `413 PAYLOAD_TOO_LARGE`).
- **Cookie CSRF + Origin (`productApi.ts:2827–2849`)**: Verified before session touch on `POST`/`PUT`/`PATCH`/`DELETE` when authenticated via `__Host-ao_session` cookie; Bearer-authenticated requests bypass CSRF by design.
- **Role allowlist**: Strictly `BUYER | AGENCY | WORKER | ADMIN` (`0 SYSTEM`).
- **Global Envelope & `405` Defects**: Every endpoint omits `{ ok, requestId, data | error }` (`sendJson` at `L2553`) and **every wrong-method request falls through to `404 NOT_FOUND` (`L4277`) with zero `405 Allow` headers**.

| Endpoint (`productApi.ts:line`) | In `openapi.product.v1.yaml`? | Roles Allowed | Maker!=Checker / MFA Step-Up | Rate Limit (`429`) | Idempotency Key | Flagged Gaps |
| --- | --- | --- | --- | --- | --- | --- |
| `POST /api/v1/auth/login` (`L2913`) | Yes (`L44`) | Public (4 roles) | N/A | **Present** (`L2954`, key+global+scrypt) | N/A | Checks Origin only if `Origin` present or `Sec-Fetch-Site: cross-site` (`L2918–2929`); checks `415` (`L2935`). |
| `POST /api/v1/auth/logout` (`L3125`) | Yes (`L64`) | Any authenticated | N/A | **Missing** | **Missing** | No `405 Allow`. |
| `GET /api/v1/auth/session` (`L3164`) | **NO** (undocumented) | Any authenticated | N/A | **Missing** | N/A | Undocumented in OpenAPI. |
| `GET /api/v1/auth/mfa/status` (`L3192`) | **NO** | `['ADMIN']` (`L3193`) | MFA `ADMIN` only | **Missing** | N/A | **`BUYER` blocked (`403`)**; undocumented in OpenAPI. |
| `POST /api/v1/auth/mfa/enroll/start` (`L3212`) | **NO** | `['ADMIN']` (`L3213`) | Optional step-up on re-enroll | **Missing** | **Missing** | **`BUYER` blocked (`403`)**; no rate limit; undocumented. |
| `POST /api/v1/auth/mfa/enroll/confirm` (`L3244`) | **NO** | `['ADMIN']` (`L3245`) | TOTP confirm (`ADMIN` only) | **Missing** | **Missing** | **No rate limit on TOTP brute-force (`429`)**; undocumented. |
| `POST /api/v1/auth/mfa/verify` (`L3281`) | **NO** | `['ADMIN']` (`L3282`) | TOTP verify (`ADMIN` only) | **Missing** | **Missing** | **No rate limit on TOTP verify (`429`)**; undocumented. |
| `POST /api/v1/auth/mfa/recover` (`L3310`) | **NO** | `['ADMIN']` (`L3311`) | Recovery code (`ADMIN` only) | **Missing** | **Missing** | **No rate limit on recovery code attempts**; undocumented. |
| `POST /api/v1/auth/mfa/step-up` (`L3345`) | **NO** | `['ADMIN']` (`L3346`) | Grants 5-min step-up (`ADMIN` only) | **Missing** | **Missing** | **`BUYER` blocked (`403`)**; no rate limit; undocumented. |
| `GET /api/v1/auth/sessions` (`L3437`) | **NO** | Own / `ADMIN` tenant | N/A | **Missing** | N/A | Undocumented in OpenAPI. |
| `POST /api/v1/auth/sessions/revoke-others` (`L3465`) | **NO** | Any authenticated | N/A | **Missing** | **Missing** | No idempotency/rate limit; undocumented. |
| `POST /api/v1/auth/sessions/:ref/revoke` (`L3486`) | **NO** | Owner / `ADMIN` | N/A | **Missing** | **Missing** | No idempotency/rate limit; undocumented. |
| `GET /api/v1/admin/users` (`L3536`) | **NO** | `['ADMIN']` (`L3537`) | N/A | **Missing** | N/A | Undocumented in OpenAPI. |
| `POST /api/v1/admin/users/:id/status` (`L3576`) | **NO** | `['ADMIN']` (`L3577`) | Self-suspend blocked (`L1476`) + **MFA step-up (`L3591`)** | **Missing** | **Missing** | Missing `Idempotency-Key` & rate limit; undocumented. |
| `POST /api/v1/admin/users/:id/role` (`L3646`) | **NO** | `['ADMIN']` (`L3647`) | Self-demote blocked (`L1577`) + **MFA step-up (`L3665`)** | **Missing** | **Missing** | Missing `Idempotency-Key` & rate limit; undocumented. |
| `GET /api/v1/me` (`L3719`) | Yes (`L70`) | Any authenticated | N/A | **Missing** | N/A | Missing `405 Allow` and canonical envelope. |
| `GET /api/v1/bookings` (`L3734`) | Yes (`L76`) | All 4 (scoped) | N/A | **Missing** | N/A | Missing `405 Allow`. |
| `POST /api/v1/bookings` (`L3755`) | Yes (`L89`) | `['BUYER','ADMIN']` (`L3756`) | Tenant+property scoped | **Missing** | **Present** (`Idempotency-Key`, `L3757`) | Missing rate limit; `405` falls to `404`. |
| `GET /api/v1/bookings/:id` (`L3852`) | Yes (`L118`) | Object-scoped 4 roles | N/A | **Missing** | N/A | Missing `405 Allow`. |
| `PATCH /api/v1/bookings/:id` (`L3903`) | Yes (`L131`) | `['BUYER','ADMIN']` (`L3904`) | CAS `expectedVersion` | **Missing** | **Missing** | No `Idempotency-Key` or rate limit. |
| `PUT /api/v1/bookings/:id/assignments` (`L3931`) | Yes (`L154`) | `['AGENCY','ADMIN']` (`L3932`) | CAS `expectedVersion` | **Missing** | **Missing** | No `Idempotency-Key` or rate limit. |
| `PATCH /api/v1/assignments/:id` (`L3977`) | Yes (`L186`) | `['WORKER','AGENCY','ADMIN']` (`L3978`) | CAS `expectedVersion` | **Missing** | **Missing** | No `Idempotency-Key` or rate limit. |
| `POST /api/v1/assignments/:id/gate-token` (`L4004`) | Yes (`L209`) | `['BUYER','AGENCY','ADMIN']` (`L4005`) | Property/agency scoped | **Missing** | **Missing** | No `Idempotency-Key` or rate limit on minting. |
| `POST /api/v1/assignments/:id/clock` (`L4100`) | Yes (`L231`) | `['AGENCY','WORKER','ADMIN']` (`L4101`) | Single-use QR `jti` | **Missing** | Single-use QR `jti` | No rate limit on clock scans. |
| `POST /api/v1/bookings/:id/reports` (`L4159`) | Yes (`L254`) | `['AGENCY','ADMIN']` (`L4160`) | Submitter recorded | **Missing** | **Missing** | No `Idempotency-Key` or rate limit. |
| `PATCH /api/v1/reports/:id` (`L4188`) | Yes (`L276`) | `['BUYER','ADMIN']` (`L4189`) | **Maker!=Checker (`L2233`)**; **no MFA on `BUYER`** | **Missing** | **Missing** | No `Idempotency-Key` or rate limit. |
| `POST /api/v1/bookings/:id/disputes` (`L4219`) | Yes (`L299`) | Participants (4 roles, `L4220`) | Opener recorded | **Missing** | **Missing** | No `Idempotency-Key` or rate limit. |
| `PATCH /api/v1/disputes/:id` (`L4244`) | Yes (`L321`) | `['ADMIN']` (`L4245`) | **Maker!=Checker** + CAS; no MFA step-up | **Missing** | **Missing** | Missing MFA step-up unlike `unifiedApprovalsApi.ts:75`; no `Idempotency-Key`. |

---

## 5. Mounted Sub-Routers Audit (`server/index.ts:568–854`)

All 21 mounted sub-routers delegate auth + Cookie CSRF/Origin to `authenticateProductRequest` (`server/productApi.ts:2732–2885`) and enforce only `ADMIN | BUYER | AGENCY | WORKER` (`waveRApi.ts:1106` explicitly denies `'OPERATOR'`), **but share systematic HTTP envelope, `Allow` header, rate-limit, and idempotency gaps**:

| Router File (`server/index.ts:line`) | Envelope & `requestId` | `405` Missing `Allow` (`file:line`) | Body Cap (`MAX_BODY_BYTES`) | Rate Limit (`429`) | Idempotency on Mutations | RBAC / Maker!=Checker / MFA Notes |
| --- | --- | --- | --- | --- | --- | --- |
| `unifiedApprovalsApi.ts` (`L808`) | `{ ok, code, error }` / no `requestId` | `L726, L987` | `16 KB` (`L54`) | **Missing** | **Missing** (CAS `expectedRowVersion` only) | `WORKER` `403`; Maker!=Checker DB+app; MFA step-up `ADMIN` only (`L174–176`, **absent for `BUYER`**). |
| `safetySosApi.ts` (`L819`) | `{ ok, code, error }` / no `requestId` | `L795,1275,1281,1736,1742,1969,1975,2243,2329,2387,2457` | `32 KB` | **Missing** | **Present** (`body.idempotencyKey` on SOS/proposals) | Immediate SOS ack skips MFA (`L1745`); terminal `decide` & DPDP approve enforce Maker!=Checker + **`ADMIN`-only MFA step-up** (`L607–656`). |
| `waveCApi.ts` (`L589`) | `{ ok, code, error }` / no `requestId` | `L764,770,1070,1077,1401,1407,1612,1618,1690` | `128 KB` | **Missing** | **Missing** (8 mutation branches) | Enforces Maker!=Checker on compliance doc review; `0 SYSTEM`. |
| `waveRApi.ts` (`L732`) | `{ ok, code, error }` / no `requestId` | `L494,564,578,701,859,1054,1061,1101,1158,1213` | `16 KB` (`L43`) | **Present** (`429` OTP cooldown, `L686`) | **Missing** (5 mutation branches) | Rejects `'OPERATOR'` (`L1106`); rate limit missing on non-OTP routes. |
| `waveBApi.ts` (`L569`), `pilotOpsApi.ts` (`L579`) | `{ ok, code, error }` / no `requestId` | `waveB:444,1020`; `pilotOps:676,846,1022,1028,1252,1258` | `128 KB` / `256 KB` | **Missing** | **Missing** | `pilotOpsApi` has 6 mutation paths without idempotency keys. |
| `waveDApi.ts` (`L599`), `waveEApi.ts` (`L609`), `waveFApi.ts` (`L619`) | `{ ok, code, error }` / no HTTP `requestId` (`waveF:594` is DPDP ID) | `waveD:626,692,901,907,1224,1386,1482`; `waveE:772,942,951,1207,1342,1465`; `waveF:625,634,842,851,920,1141,1251,1374` | `64 KB` | **Missing** | **Present** (body field only) | `waveFApi` enforces Maker!=Checker on `policy_approvals`; no `ADMIN` MFA step-up. |
| `standbyReplacementApi.ts` (`L798`), `schedulingApi.ts` (`L774`), `opsEngineApi.ts` (`L629`) | `{ ok, code, error }` / no `requestId` | `standby:1585,1688,2405`; `sched:358,362,366`; `ops:588,764,770` | `16 KB` / `16 KB` / `32 KB` | **Missing** | `standby`: **Present**; `sched`/`ops`: **Missing** | `standby` & `sched` enforce Maker!=Checker; `opsEngine` lacks idempotency keys. |
| `waveIApi.ts` (`L642`), `waveOApi.ts` (`L702`), `wavePApi.ts` (`L712`), `waveQApi.ts` (`L722`), `waveSApi.ts` (`L742`), `waveUApi.ts` (`L752`), `waveXApi.ts` (`L762`) | `{ ok, code, error }` / no HTTP `requestId` (`waveS:1062` is DPDP ID) | `I:670..1055`, `O:429..459`, `P:523..531`, `Q:652..1177`, `S:415`, `U:668..1055`, `X:939..2076` | `16 KB` (except `S`: `32 KB`) | **Missing** | **Missing** across all 7 routers | `I`, `P`, `U` enforce Maker!=Checker; `waveU` flag approval lacks `ADMIN` MFA step-up on direct route (vs `unifiedApprovalsApi`). |
| `v4ReportsExportsApi.ts` (`L842`), `v4FinalWorkerOpsApi.ts` (`L851`) | `{ ok, code, error }` / no `requestId` | Wrong methods fall through (`404`, no `405 Allow`) | `32 KB` | **Missing** | **Present** (`body.idempotencyKey`) | `v4ReportsExportsApi` enforces Maker!=Checker on export approvals; queries `036`/`037` slice tables. |
| `attendanceCoverageApi.ts` (`L785`), `waveJ/K/L/M/NApi.ts` (`L652–692`), *(unmounted)* `v4PendingWorkerApi.ts` | `{ ok, code, error }` / no `requestId` | `att:384`, `J:295`, `K:323`, `L:314`, `M:296`, `N:306`; `v4PendingWorker:517` (**has `Allow`!**) | GET-only (no body parser) | **Missing** | N/A (GET-only) | `v4PendingWorkerApi.ts:17,517` is the **only** file in `server/` emitting `Allow` on `405`, but is unmounted. |

---

## 6. Prioritized Remediation Action Plan

1. **P0 — Eliminate `'SYSTEM'` Role & Legacy Bypass in `server/auth.ts` + `server/index.ts`**:
   - Remove `'SYSTEM'` from `AuthRole` / `VALID_AUTH_ROLES` (`server/auth.ts:5,16`) and from `server/index.ts:971,2140,2284`; restrict strictly to `ADMIN | BUYER | AGENCY | WORKER`.
   - Migrate or deprecate the 5 static `internalApiToken` + `x-tenant-id` routes (`server/index.ts:1508,1575,1679,1766,1972`) and wire Origin + `X-CSRF-Token` validation for cookie-backed sessions across all `server/index.ts` mutation routes.
2. **P0 — Unify Canonical `{ ok, requestId, data | error }` Envelope & `405` + `Allow` Middleware**:
   - Introduce a shared response wrapper injecting per-request `requestId` (`crypto.randomUUID()`, echoed in `X-Request-Id`), `{ ok: true, requestId, data }`, and `{ ok: false, requestId, error: { code, message } }`.
   - Replace silent `404` wrong-method fallthroughs in `server/index.ts` & `server/productApi.ts` and add explicit `Allow: <METHODS>` headers to every `405` response across all routers.
3. **P1 — Align `MFA` Step-Up (`ADMIN` / `BUYER`), Rate Limits (`429`), Idempotency & `openapi.product.v1.yaml`**:
   - Decide whether `BUYER` high-value actions (`SHIFT_QUOTE` approve, `/api/sponsor/reservations`, `/api/integrations/razorpay/orders`) require `BUYER` MFA step-up or update policy explicitly; keep `AGENCY` & `WORKER` strictly barred from MFA step-up (`403`).
   - Add per-route rate limiting (`429` + `Retry-After`) to `/api/v1/auth/mfa/verify`, `/mfa/recover`, `/mfa/step-up`, `/assignments/:id/clock`, webhooks, and financial mutations.
   - Require `Idempotency-Key` on `POST /api/v1/approvals/:kind/:id/decide`, `POST /api/payouts/claim`, `PATCH /api/v1/disputes/:id`, `PATCH /api/v1/reports/:id`, and `waveC/P/U/X` mutations.
   - Update `openapi.product.v1.yaml` to cover all 28 `productApi.ts` routes, `405`/`415`/`429`/`503` responses, and the canonical `{ ok, requestId, data | error }` schema.
