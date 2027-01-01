# Environment Provisioning & Runbook Audit (`.env.example` vs Server Runtime)

> **Branch Caveat (`audit/v4-isolated-slices` vs `main`):** AI Studio 2 (/u/0) inspected `origin/main` (pre-Wave-C). Cross-check citations against `audit/v4-isolated-slices`.

- **Inspected Branch / Snapshot:** `main` workspace snapshot (`V14.78` in `index.html:6-8`, `V4-08E.4b` UI baseline in `scripts/ui-rollout-baseline.json:2`, `V4-08NAV.1` + `V4-08F.1` in `server/unifiedApprovalsApi.ts`). *(`.git/` metadata is absent in this container workspace, so no synthetic commit SHA is cited; all symbols and line numbers are verified directly on workspace files.)*
- **Target File Presence in THIS Workspace:**
  - `.env.example` — **Present** (`55` lines, `31` defined keys)
  - `server/productApi.ts` — **Present** (`4,280` lines)
  - `server/index.ts` — **Present** (`2,589` lines)
  - `server/v4VendorCredentialGate.ts` — **Does NOT exist in THIS workspace snapshot**
  - `server/v4ExternalProviderGate.ts` — **Does NOT exist in THIS workspace snapshot**
  - Supporting `process.env.*` consumers verified on `main`: `server/auth.ts`, `server/db.ts`, `server/adminMfa.ts`, `server/unifiedApprovalsApi.ts`, `server/waveRApi.ts`, `server/waveSApi.ts`, `server/payoutWorker.ts`, `server/razorpayPayments.ts`, `server/whatsappClient.ts`, `server/logger.ts`, `server/cookieSession.ts`.

---

## Executive Delta Summary

| Finding Category | Count | Details |
| --- | --- | --- |
| **Missing / Undocumented Env Vars** *(read in server, absent from `.env.example`)* | **3** | `ALLOWED_ORIGINS` (`server/productApi.ts:2452`), `ENFORCE_ADMIN_MFA_STEP_UP` (`server/productApi.ts:2490`, `server/unifiedApprovalsApi.ts:210`), `ADMIN_MFA_ENC_KEY` (`server/adminMfa.ts:169`) |
| **Dead / Unread Vars in `.env.example`** *(declared, `0` direct reads in `server/*.ts`)* | **5** | `APP_TIMEZONE` (`.env.example:7`), `PGHOST`, `PGDATABASE`, `PGUSER`, `PGPASSWORD` (`.env.example:14-17`) |
| **Documented & Consumed Env Vars** | **26** | All remaining keys in `.env.example` (`31 - 5 = 26`) |
| **Total Unique Env Vars Evaluated** | **34** | Complete matrix below covering validation rules, defaults/fail-closed behavior, and Dev vs Staging vs Live Prod requirements |

---

## 1. Missing / Undocumented Env Vars (CRITICAL GAPS)

### 1.1 `ADMIN_MFA_ENC_KEY` *(Severity: P0 — Staging & Production Crash/500 Risk)*
- **Where Read:** `server/adminMfa.ts:169, 178-197` (invoked via `getOrInitAdminMfaService` in `server/productApi.ts:2496-2508`)
- **Validation Rule:** Decoded by `decodeEncryptionKey()` (`server/adminMfa.ts:136-154`). Must decode to **exact `32` bytes** (`AES_KEY_BYTES`), accepted as:
  - 64-character hex (`/^[0-9a-fA-F]{64}$/`), OR
  - 32-byte `base64` / `base64url`.
  - Invalid lengths throw `AdminMfaError('ADMIN_MFA_KEY_INVALID', 500)`.
- **Default / Fail-Closed Behavior:**
  - Checks `isExplicitDevOrTest = (NODE_ENV === 'development' || NODE_ENV === 'test')` (`adminMfa.ts:168`).
  - **Outside explicit `development`/`test` (including staging, `production`, or unset `NODE_ENV`):** fails closed with `AdminMfaError('ADMIN_MFA_KEY_REQUIRED', 500)` (`L180-185`).
  - **In explicit `development`/`test` only:** derives a deterministic key via HMAC-SHA256 of `PRODUCT_SESSION_SECRET` (`L186-191`); throws `500 ADMIN_MFA_KEY_REQUIRED` if `PRODUCT_SESSION_SECRET` is also empty (`L192-196`).
- **Environment Matrix:** Optional in Local Dev (if `NODE_ENV=development` and `PRODUCT_SESSION_SECRET` set) | **REQUIRED** in Staging | **REQUIRED** in Live Prod.

### 1.2 `ALLOWED_ORIGINS` *(Severity: P1 — Cookie Auth / CSRF CORS Blocking)*
- **Where Read:** `server/productApi.ts:2452`, parsed by `parseOriginAllowlist()` (`server/cookieSession.ts:172-188`)
- **Validation Rule:** Comma-separated URLs. Each token is parsed via `new URL(candidate)`; accepts only `http:` or `https:` with non-`'null'` origin (`origin.toLowerCase()` added to `Set<string>`). Invalid URL entries are silently ignored (`L183-185`).
- **Default / Fail-Closed Behavior:** Defaults to empty `Set<string>()`. Any cross-origin cookie-authenticated state-changing or protected request fails closed with `403 ORIGIN_FORBIDDEN` (`cookieSession.ts:196+`) unless the `Origin` matches the server host or an allowlisted origin.
- **Environment Matrix:** Optional in Local Dev (same-origin Vite proxy) | **REQUIRED** in Staging/Preview if frontend & API origins differ | **REQUIRED** in Live Prod whenever multi-domain or reverse-proxy origins are configured.

### 1.3 `ENFORCE_ADMIN_MFA_STEP_UP` *(Severity: P1 — Security Policy Override Risk)*
- **Where Read:** `server/productApi.ts:2490-2494` (`isAdminMfaStepUpEnforced`), `server/unifiedApprovalsApi.ts:210` (`isMfaStepUpRequiredForDecision`)
- **Validation Rule:** Trimmed lowercase string (`'true'` or `'false'`).
- **Default / Fail-Closed Behavior:**
  - If `'true'`: step-up MFA enforced in all environments.
  - If `'false'`: disables step-up MFA (note: `unifiedApprovalsApi.ts:210` returns `false` even for high-risk approvals `TENANT_FEATURE_FLAG`, `POLICY_APPROVAL`, `PAYOUT_RELEASE`, `FEE_WAIVER`, `CREDIT_LIMIT` when `'false'` is explicitly set).
  - If **unset**: `isAdminMfaStepUpEnforced` defaults to `ctx.nodeEnv === 'production'`, while `isMfaStepUpRequiredForDecision` still forces `true` (`L211`) for high-risk approval kinds (`HIGH_RISK_MFA_APPROVAL_KINDS`).
- **Environment Matrix:** Optional (`'false'` or unset) in Local Dev | Optional/Recommended `'true'` in Staging | **Must NEVER be `'false'`** in Live Prod (leave unset or `'true'`).

---

## 2. `.env.example` Vars Unused Directly by `server/*.ts`

| Variable | `.env.example` Line | Runtime Status & Risk |
| --- | --- | --- |
| `APP_TIMEZONE` | `:7` | **0 reads** in `server/*.ts`. `Asia/Kolkata` timezone semantics are hardcoded in engines/UI; setting `APP_TIMEZONE` has no runtime effect. |
| `PGHOST`, `PGDATABASE`, `PGUSER`, `PGPASSWORD` | `:14-17` | **0 direct reads** in `server/*.ts`. Both `createPgPool()` (`server/db.ts:46-49`) and `server/index.ts:382-386, 2564` fail closed with `DATABASE_URL_REQUIRED` unless `DATABASE_URL` is non-empty, making `PG*` vars ineffective without `DATABASE_URL`. |

---

## 3. Exhaustive Audit Matrix (All 34 Runtime & Template Env Vars)

### A. Core Runtime & Server Controls

| Env Var | Documented? | Code Read Site(s) | Exact Validation Rule & Default / Fail-Closed Behavior | Local Dev | Staging | Live Prod |
| --- | --- | --- | --- | --- | --- | --- |
| `NODE_ENV` | Yes (`:4`) | `server/index.ts:380`, `server/productApi.ts:2413`, `server/auth.ts:72`, `server/adminMfa.ts:167`, `server/waveRApi.ts:115` | Defaults to `'development'` in `index.ts`/`productApi.ts`/`auth.ts`; **strict check `=== 'production'` gates fail-closed DB, secrets, MFA & OTP HMAC checks**, while `adminMfa.ts:168` treats anything except `'development'`/`'test'` as non-dev. | `'development'` | `'production'` (or non-dev with explicit secrets) | **REQUIRED** (`'production'`) |
| `PORT` | Yes (`:5`) | `server/index.ts:2563` | `Number(process.env.PORT ?? 4000)`; binds `127.0.0.1:${port}` (`L2585`). Invalid string yields `NaN` (no explicit numeric guard). | Optional (`4000`) | Optional (`4000`/platform port) | Optional / Platform-set |
| `LOG_LEVEL` | Yes (`:6`) | `server/index.ts:480`, `server/logger.ts:298` | Passed to Pino (`'silent'` forced when `NODE_ENV === 'test'`; otherwise defaults to `'info'`). | Optional (`'debug'`/`'info'`) | Optional (`'info'`) | Optional (`'info'`) |
| `APP_TIMEZONE` | Yes (`:7`) | **None** | **Unused** by `server/*.ts`. | Optional | Optional | Optional (`Asia/Kolkata` convention) |
| `MAINTENANCE_MODE` | Yes (`:8`) | `server/waveRApi.ts:250` | Strictly checks `=== 'true'` (`false` otherwise). Gates Wave R mutation freeze during maintenance windows. | Optional (`false`) | Optional | Optional (`false` normally) |
| `REQUIRE_DURABLE_WEBHOOK_STORE` | Yes (`:9`) | `server/index.ts:452-453, 861, 1093` | `nodeEnv === 'production' || process.env.REQUIRE_DURABLE_WEBHOOK_STORE === 'true'`. When `true` and PostgreSQL pool unavailable, inbound WhatsApp & Razorpay webhooks fail closed instead of using in-memory idempotency sets. | Optional (`false`) | Recommended `'true'` | Implicitly `'true'` in prod |
| `ALLOWED_ORIGINS` | **NO** | `server/productApi.ts:2452`, `server/cookieSession.ts:172-188` | Comma-separated `http:`/`https:` origins; default empty `Set`. Blocks cross-origin cookie calls with `403 ORIGIN_FORBIDDEN`. | Optional | **Required** if cross-origin | **Required** if cross-origin |

### B. PostgreSQL Persistence

| Env Var | Documented? | Code Read Site(s) | Exact Validation Rule & Default / Fail-Closed Behavior | Local Dev | Staging | Live Prod |
| --- | --- | --- | --- | --- | --- | --- |
| `DATABASE_URL` | Yes (`:13`) | `server/db.ts:46-49`, `server/index.ts:382-388, 2564`, `server/productApi.ts:2419-2421` | Non-empty trimmed string. In `NODE_ENV=production`, startup **throws `DATABASE_URL_REQUIRED_IN_PRODUCTION`** if unset (`index.ts:385`, `productApi.ts:2420`). Outside prod, falls back to in-memory repositories if omitted. | Optional (in-memory OK) / Recommended | **REQUIRED** | **REQUIRED** |
| `PGSSLMODE` | Yes (`:18`) | `server/db.ts:51, 60` | Lowercased; strictly when `'require'`, sets `ssl: { rejectUnauthorized: true }` on PG pool. | Optional | Recommended `'require'` | **REQUIRED** (`'require'` over network) |
| `PGHOST`, `PGDATABASE`, `PGUSER`, `PGPASSWORD` | Yes (`:14-17`) | **None directly** | Unused directly by `createPgPool()` (`DATABASE_URL` overrides). | Optional | Unused if `DATABASE_URL` set | Unused if `DATABASE_URL` set |

### C. Auth, Session, Admin MFA & Cryptographic Secrets

| Env Var | Documented? | Code Read Site(s) | Exact Validation Rule & Default / Fail-Closed Behavior | Local Dev | Staging | Live Prod |
| --- | --- | --- | --- | --- | --- | --- |
| `SESSION_SECRET` | Yes (`:21`) | `server/auth.ts:71-81`, `server/index.ts:381`, `server/productApi.ts:2415, 2428-2430`, `server/waveRApi.ts:113` | Trimmed string. In `production`: **throws `SESSION_SECRET_REQUIRED_IN_PRODUCTION`** if empty, or **`SESSION_SECRET_TOO_WEAK_IN_PRODUCTION`** if `< 32` chars (`MIN_PRODUCTION_SESSION_SECRET_LEN`, `auth.ts:7`). Must differ from `PRODUCT_SESSION_SECRET` (`productApi.ts:2428`). | Recommended (`>=32`B) | **REQUIRED** (`>=32`B) | **REQUIRED** (`>=32`B distinct) |
| `PRODUCT_SESSION_SECRET` | Yes (`:22`) | `server/productApi.ts:2414, 2422-2430, 2448-2449`, `server/adminMfa.ts:170` | Trimmed string. In `production`: **throws `PRODUCT_SESSION_SECRET_REQUIRED_IN_PRODUCTION`** if empty, **`PRODUCT_SESSION_SECRET_TOO_WEAK_IN_PRODUCTION`** if `< 32` chars (`MIN_SECRET_LEN = 32`), or **`PRODUCT_SESSION_SECRET_MUST_DIFFER_FROM_SESSION_SECRET`** if equal to `SESSION_SECRET`. Outside prod, generates ephemeral random 32B hex per boot (`L2449`). | Recommended (stable dev key) | **REQUIRED** (`>=32`B distinct) | **REQUIRED** (`>=32`B distinct) |
| `ADMIN_MFA_ENC_KEY` | **NO** | `server/adminMfa.ts:169, 178-197` | 64 hex chars or 32-byte base64/base64url (`decodeEncryptionKey`). Fails closed (`500 ADMIN_MFA_KEY_REQUIRED`) outside explicit `development`/`test`. | Optional (with `PRODUCT_SESSION_SECRET`) | **REQUIRED** (32B key) | **REQUIRED** (32B key) |
| `ENFORCE_ADMIN_MFA_STEP_UP` | **NO** | `server/productApi.ts:2490-2494`, `server/unifiedApprovalsApi.ts:210` | `'true' \| 'false'`; unset defaults to `nodeEnv === 'production'` globally + always `true` for high-risk unified approval kinds. | Optional | Optional (`'true'`) | Unset or `'true'` (never `'false'`) |
| `PRODUCT_DEMO_PASSWORD_MAP` | Yes (`:23`) | `server/productApi.ts:2434-2446` | Valid JSON object `{ email: password }` with string values (keys lowercased). **Ignored completely when `NODE_ENV === 'production'`** (`L2434`). Malformed JSON safely ignored. | Optional | Unset (disabled in prod) | **Must stay unset** |
| `INTERNAL_API_TOKEN` | Yes (`:24`) | `server/index.ts:357, 1447, 1514, 1618, 1706, 1911` | Constant-time bearer comparison (`isAuthorizedBearer`). Unset = internal QR/override/KYC routes **fail closed (503/disabled)**. | Optional (needed for internal ops routes) | **REQUIRED** if internal ops enabled | **REQUIRED** (`>=32`B secret) |
| `QR_SIGNING_SECRET` | Yes (`:25`) | `server/index.ts:358, 1447, 1514, 1992`, `server/productApi.ts:2416, 2450-2451, 3972, 4053` | In `productApi.ts`: random 32B ephemeral hex outside prod; empty in prod causes `503 QR_SIGNING_NOT_CONFIGURED` on `/qr-tokens` & `/qr-scan`! In `index.ts`: empty disables legacy/internal QR routes. | Optional (random ephemeral) | **REQUIRED** (`>=32`B) | **REQUIRED** (`>=32`B) |
| `SERVER_KYC_PEPPER` | Yes (`:26`) | `server/index.ts:359, 1706, 1797, 1887` | Empty fails closed (`503`) on `/api/v1/internal/kyc-hash` & worker doc hashing. | Optional | **REQUIRED** if KYC hashing active | **REQUIRED** (immutable per vault) |
| `OVERRIDE_SIGNING_SECRET` | Yes (`:27`) | `server/index.ts:360, 1618, 1682` | Empty fails closed (`503`) on internal shift/invoice cryptographic override signing endpoints. | Optional | **REQUIRED** if overrides enabled | **REQUIRED** |
| `OTP_HMAC_SECRET` | Yes (`:28`) | `server/waveRApi.ts:112-117` | Falls back to `SESSION_SECRET`; outside prod falls back to `'atithi-dev-only-otp-hmac-key-not-for-prod'`; **in `NODE_ENV=production` returns `null` -> `503 OTP_SECRET_MISSING`** if both empty. | Optional | Recommended distinct | **REQUIRED** (or via `SESSION_SECRET`) |

### D. Razorpay Standard Payments & Webhook Tenancy

| Env Var | Documented? | Code Read Site(s) | Exact Validation Rule & Default / Fail-Closed Behavior | Local Dev | Staging | Live Prod |
| --- | --- | --- | --- | --- | --- | --- |
| `PAYMENT_PROVIDER` | Yes (`:31`) | `server/index.ts:355` | Defaults to `'MOCK_SANDBOX'`. Surfaced on health/diagnostics payloads (`paymentMode`). | `'MOCK_SANDBOX'` | `'MOCK_SANDBOX'` or test mode | `'RAZORPAY_LIVE'` |
| `RAZORPAY_KEY_ID` | Yes (`:34`) | `server/index.ts:440`, `server/razorpayPayments.ts:131, 145-147`, `server/waveSApi.ts:1231` | Trimmed non-empty string with **no whitespace** (`!/\s/.test(keyId)`). Unset = `isRazorpayPaymentsConfigured() === false` (fail-closed, zero mock orders). | Unset or `rzp_test_*` | `rzp_test_*` | **REQUIRED** (`rzp_live_*`) when live |
| `RAZORPAY_KEY_SECRET` | Yes (`:35`) | `server/index.ts:441`, `server/razorpayPayments.ts:132, 146-148`, `server/waveSApi.ts:1232` | Trimmed non-empty string with **no whitespace** (`!/\s/.test(keySecret)`). Paired with `RAZORPAY_KEY_ID`. | Unset or test secret | Test secret | **REQUIRED** when live |
| `RAZORPAY_PAYMENTS_WEBHOOK_SECRET` | Yes (`:36`) | `server/index.ts:434-443, 1062, 1071`, `server/razorpayPayments.ts:134`, `server/waveSApi.ts:1234` | Dedicated HMAC secret (**never falls back to `RAZORPAY_WEBHOOK_SECRET`** per H-10 at `index.ts:433`). Empty = **`503 RAZORPAY_PAYMENTS_WEBHOOK_SECRET_NOT_CONFIGURED`**. | Unset | Test webhook secret | **REQUIRED** when live |
| `RAZORPAY_WEBHOOK_SECRET` | Yes (`:37`) | `server/index.ts:356, 1290`, `server/waveSApi.ts:1233` | Payouts webhook HMAC secret. Empty = **`503 WEBHOOK_SECRET_NOT_CONFIGURED`**. | Unset | Test webhook secret | **REQUIRED** when payouts live |
| `RAZORPAY_WEBHOOK_TENANT_ID` | Yes (`:38`) | `server/index.ts:361, 1345-1354` | Fallback single-tenant UUID when `RAZORPAY_WEBHOOK_TENANT_MAP` is absent. Must match `STRICT_UUID_REGEX` (`503 WEBHOOK_TENANT_MAPPING_INVALID`), else `503 WEBHOOK_TENANT_MAPPING_NOT_CONFIGURED`. | Unset (or pilot UUID) | Optional (prefer map) | Optional (prefer map) |
| `RAZORPAY_WEBHOOK_TENANT_MAP` | Yes (`:39`) | `server/index.ts:365-379, 1339-1344` | JSON object `{ razorpayAccountId: tenantUuid }`. Unmapped `account_id` fails closed with `403 UNMAPPED_WEBHOOK_ACCOUNT`; malformed JSON degrades to `{}` (`L375-377`). | Unset | Recommended | **REQUIRED** for multi-tenant webhooks |

### E. RazorpayX Payouts (`server/payoutWorker.ts`)

| Env Var | Documented? | Code Read Site(s) | Exact Validation Rule & Default / Fail-Closed Behavior | Local Dev | Staging | Live Prod |
| --- | --- | --- | --- | --- | --- | --- |
| `RAZORPAYX_KEY_ID` | Yes (`:42`) | `server/payoutWorker.ts:59, 65`, `server/waveSApi.ts:1235` | Trimmed non-empty string. All 3 `RAZORPAYX_*` vars required for `isConfigured() === true`, **and `RazorpayXSandboxAdapter.isDispatchEnabled()` still strictly returns `false` on this `main` snapshot (`L68-71`)**. | Unset | Unset / Test | **Blocked until CA/legal + egress wave** |
| `RAZORPAYX_KEY_SECRET` | Yes (`:43`) | `server/payoutWorker.ts:60, 65`, `server/waveSApi.ts:1236` | Paired with `RAZORPAYX_KEY_ID` & `RAZORPAYX_ACCOUNT_NUMBER`; throws `PROVIDER_NOT_CONFIGURED` / `LIVE_RAZORPAYX_NOT_ENABLED_IN_SANDBOX`. | Unset | Unset / Test | **Blocked until CA/legal + egress wave** |
| `RAZORPAYX_ACCOUNT_NUMBER` | Yes (`:44`) | `server/payoutWorker.ts:61, 65`, `server/waveSApi.ts:1237` | Paired source virtual/current account string; empty keeps `isConfigured() === false`. | Unset | Unset | **Blocked until CA/legal + egress wave** |

### F. WhatsApp Cloud API (`server/whatsappClient.ts`, `server/index.ts`)

| Env Var | Documented? | Code Read Site(s) | Exact Validation Rule & Default / Fail-Closed Behavior | Local Dev | Staging | Live Prod |
| --- | --- | --- | --- | --- | --- | --- |
| `WHATSAPP_ACCESS_TOKEN` | Yes (`:47`) | `server/index.ts:422`, `server/whatsappClient.ts:170, 185`, `server/waveSApi.ts:1238` | Trimmed non-empty bearer token. Missing sets `mode = 'DISABLED'` (fail-closed outbound). | Unset | Test token (with sandbox) | **REQUIRED** when WA live |
| `WHATSAPP_API_VERSION` | Yes (`:48`) | `server/index.ts:425`, `server/whatsappClient.ts:18, 24, 174-176, 187` | Must match `/^v\d+\.\d+$/`; defaults to `'v25.0'` (`DEFAULT_WHATSAPP_API_VERSION`) when empty. Invalid format forces `mode = 'DISABLED'`. | Optional (`v25.0`) | Optional (`v25.0`) | Optional (`v25.0`) |
| `WHATSAPP_APP_SECRET` | Yes (`:49`) | `server/index.ts:419, 428, 835, 844`, `server/whatsappClient.ts:179` | Meta HMAC-SHA256 webhook signature secret. Empty = **`503 WHATSAPP_APP_SECRET_NOT_CONFIGURED`** on webhook POST. | Unset | Test app secret | **REQUIRED** when WA webhooks live |
| `WHATSAPP_PHONE_NUMBER_ID` | Yes (`:50`) | `server/index.ts:423`, `server/whatsappClient.ts:25, 171-172, 186` | Must match `/^\d{6,32}$/`. Non-matching or empty forces `mode = 'DISABLED'`. | Unset | Test Phone ID | **REQUIRED** when WA live |
| `WHATSAPP_WABA_ID` | Yes (`:51`) | `server/index.ts:424`, `server/whatsappClient.ts:173` | Optional trimmed WhatsApp Business Account ID string (stored on config for diagnostics/metadata). | Unset | Optional | Recommended |
| `WHATSAPP_WEBHOOK_VERIFY_TOKEN` | Yes (`:52`) | `server/index.ts:417, 427, 814`, `server/whatsappClient.ts:177-178`, `server/waveSApi.ts:1239` | Challenge verification token. Empty = **`503 WHATSAPP_VERIFY_TOKEN_NOT_CONFIGURED`** on Meta webhook GET verification. | Unset | Set random verify token | **REQUIRED** when WA webhooks live |
| `WHATSAPP_SANDBOX_MODE` | Yes (`:53`) | `server/index.ts:429, 991`, `server/whatsappClient.ts:146-151, 180, 191` | `false`/`0`/`no` disables sandbox; **defaults to `true` (fail-safe sandbox)** whenever unset or any other string! | Unset / `'true'` | **Must stay `'true'`** | `'false'` only for prod go-live |
| `WHATSAPP_SANDBOX_ALLOWLIST` | Yes (`:54`) | `server/index.ts:431`, `server/whatsappClient.ts:157-166, 182` | Comma-separated phone numbers normalized via `normalizeWhatsAppRecipient` to `91XXXXXXXXXX`; invalid numbers dropped. In sandbox mode, non-allowlisted recipients are blocked. | Optional | **Required** QA test numbers when WA enabled | Ignored once `SANDBOX_MODE=false` |
| `WHATSAPP_PRODUCTION_ENABLED` | Yes (`:55`) | `server/index.ts:430`, `server/whatsappClient.ts:153-155, 181` | Strictly `=== 'true'` enables live WA dispatch flag (`false` by default). | `'false'` / Unset | `'false'` / Unset | `'true'` only when WA go-live approved |

---

## 4. Recommended Remediation Actions

1. **Add the 3 undocumented env vars to `.env.example`:**
   - Under Core Runtime: `ALLOWED_ORIGINS=`
   - Under Auth / MFA: `ADMIN_MFA_ENC_KEY=` (64-char hex or 32B base64) and `ENFORCE_ADMIN_MFA_STEP_UP=`
2. **Resolve `.env.example` dead vars (`APP_TIMEZONE`, `PGHOST`/`PGDATABASE`/`PGUSER`/`PGPASSWORD`):**
   - Either mark `PG*` as optional psql/libpq helper vars (clarifying `DATABASE_URL` is mandatory for Node server startup) and read/validate `APP_TIMEZONE` explicitly on boot, or remove unused keys so the runbook matches runtime reads 1:1.
3. **Align Staging defaults:** Document explicitly that setting `NODE_ENV=staging` triggers `ADMIN_MFA_KEY_REQUIRED` unless `ADMIN_MFA_ENC_KEY` is provided (`server/adminMfa.ts:168-185`).
