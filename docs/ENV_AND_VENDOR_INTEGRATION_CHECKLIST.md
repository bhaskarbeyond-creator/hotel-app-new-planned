# AtithiOps V4 — Environment Variables & External Vendor Integration Checklist

> **Audit Scope**: Direct inspection of `server/` (runtime + `server/adapters/*`, `server/gm25/*`, `server/v4*`), `src/`, `vite.config.ts`, `.env.example`, `deploy/staging/docker-compose.staging.yml`, `.github/workflows/ci.yml`, `scripts/check-secrets.mjs`, and `server/*.test.ts`.  
> **Security Rule**: Key names, modes, fallback behaviors, and file:line references ONLY — **zero** real secret values are printed anywhere in this document.

---

## 1. Complete Environment Variable Inventory (`server/`, `src/`, `vite.config.ts`)

Categories used per specification: `CORE_DB`, `SESSION_CRYPTO`, `RAZORPAYX`, `EPFO_ESIC`, `WHATSAPP_SMS`, `EKYC`, `GST_TALLY`, `OBSERVABILITY`.

### 1.1 Runtime-Read Env Vars (`process.env.*` / `import.meta.env.*`)

| Env Var | Category | Code References (`file:line`) | `.env.example` | `docker-compose.staging.yml` | Fail-Closed vs Fallback Behavior |
| --- | --- | --- | --- | --- | --- |
| `DATABASE_URL` | `CORE_DB` | `server/db.ts:46`, `server/index.ts:396,2610`, `vite.config.ts:81` | **YES** (`:6`) | **YES** (`migrate:37`, `api:231`) | **Fail-closed in `NODE_ENV=production`** (`index.ts:398` throws `DATABASE_URL_REQUIRED_IN_PRODUCTION`); **UNSAFE SILENT FALLBACK in non-prod** (`index.ts:403` & `vite.config.ts:94` silently fall back to `dbMode='memory'`). |
| `PGSSLMODE` | `CORE_DB` | `server/db.ts:51` | **YES** (`:17`) | **NO** | **UNSAFE DEFAULT (`''`)**: TLS disabled unless `PGSSLMODE=require` (`db.ts:60`). Mismatch with `v4EnvConfigValidator.ts:22`, which expects `require\|verify-ca\|verify-full`. |
| `PGHOST`, `PGDATABASE`, `PGUSER`, `PGPASSWORD` | `CORE_DB` | Not read directly by runtime app (`pg` lib defaults + test cleanup in `server/waveI.test.ts:209-218`..`waveN.test.ts`); used in `migrate` (`POSTGRES_*` -> `PG*`) and CI (`PGPASSWORD` at `ci.yml:106`). | **YES** (`:14-16,18`) | **PARTIAL** (`migrate:31-35`, commented `pg_backup:340-343`; mapped from `POSTGRES_*`) | `migrate` / `postgres` require `POSTGRES_PASSWORD:?` fail-closed; `PGHOST`/`PGPORT` default to `postgres`/`5432` in compose. |
| `SESSION_SECRET` | `SESSION_CRYPTO` | `server/auth.ts:71,208`, `server/index.ts:395`, `server/productApi.ts:2427` | **YES** (`:33`) | **YES** (`api:232`) | **Fail-closed in `NODE_ENV=production`** (`auth.ts:74-78` requires `>= 32` chars); **UNSAFE FALLBACK outside `'production'`** (`auth.ts:72` defaults missing `NODE_ENV` to `'development'` and returns `''`). |
| `PRODUCT_SESSION_SECRET` | `SESSION_CRYPTO` | `server/productApi.ts:2426`, `server/adminMfa.ts:170` | **YES** (`:20`) | **YES** (`api:233`) | **Fail-closed in `NODE_ENV=production`** (`productApi.ts:2434-2441`, `>= 32` chars & distinct from `SESSION_SECRET`); ephemeral random hex generated per boot in non-prod (`:2461`). |
| `QR_SIGNING_SECRET` | `SESSION_CRYPTO` | `server/index.ts:372`, `server/productApi.ts:2428` | **YES** (`:21`) | **YES** (`api:235`) | **Startup soft fallback / request fail-closed**: `index.ts:372` defaults to `''`; `productApi.ts:2463` yields `''` in `production` (random in non-prod); endpoints fail closed `503 QR_MINT_NOT_CONFIGURED` (`index.ts:1494`) / `503 QR_SIGNING_NOT_CONFIGURED` (`productApi.ts:4006,4102`). |
| `ADMIN_MFA_ENC_KEY` | `SESSION_CRYPTO` | `server/adminMfa.ts:169` | **YES** (`:3`) | **NO (CRITICAL GAP!)** | **Fail-closed outside explicit `'development'\|'test'`** (`adminMfa.ts:180-185` throws 500 `ADMIN_MFA_KEY_REQUIRED`). In `dev`/`test`, derives from `PRODUCT_SESSION_SECRET`. **Omitted from `docker-compose.staging.yml` while `NODE_ENV=production`!** |
| `ENFORCE_ADMIN_MFA_STEP_UP` | `SESSION_CRYPTO` | `server/productApi.ts:2502` | **YES** (`:7`) | **NO** | Safe boolean default: defaults to `true` in `NODE_ENV=production`, `false` otherwise (`productApi.ts:2505`). |
| `INTERNAL_API_TOKEN` | `SESSION_CRYPTO` | `server/index.ts:371` | **YES** (`:8`) | **YES** (`api:234`) | Defaults to `''` at boot; internal endpoints (`/api/qr/mint`, `/api/qr/verify`, etc.) fail closed `503` when empty (`index.ts:1493,1560`). |
| `OVERRIDE_SIGNING_SECRET` | `SESSION_CRYPTO` | `server/index.ts:374` | **YES** (`:12`) | **YES** (`api:237`) | Defaults to `''` at boot; override token verification fails closed (`503`) if empty. |
| `ALLOWED_ORIGINS` | `SESSION_CRYPTO` | `server/productApi.ts:2464` | **YES** (`:4`) | **NO (GAP!)** | Empty allowlist if unset (falls back to strict same-origin `Host` match in `cookieSession.ts`, breaking split-origin frontends); `v4EnvConfigValidator.ts` errors in `production` when unset. |
| `PRODUCT_DEMO_PASSWORD_MAP` | `SESSION_CRYPTO` | `server/productApi.ts:2446,2448` | **YES** (`:19`) | **NO** (good; prod omits) | Safe guard: ignored whenever `NODE_ENV === 'production'` (`productApi.ts:2446`). |
| `OTP_HMAC_SECRET` | `WHATSAPP_SMS` | `server/waveRApi.ts:115` | **YES** (`:11`) | **NO (GAP!)** | **Strict fail-closed in ALL `NODE_ENV` modes** (`waveRApi.ts:114-125` requires `>= 32` UTF-8 bytes & non-placeholder -> `503 OTP_SECRET_MISSING`). Missing in `docker-compose.staging.yml` breaks OTP flows on staging! |
| `SERVER_KYC_PEPPER` | `EKYC` | `server/index.ts:373` | **YES** (`:32`) | **YES** (`api:236`) | Defaults to `''` at boot (`index.ts:373`); KYC hashing checks fail closed when empty. |
| `PAYMENT_PROVIDER` | `RAZORPAYX` | `server/index.ts:369` | **YES** (`:13`) | **NO** | Safe default `'UNCONFIGURED'`; payout/payment dispatch does not activate unless explicitly set. |
| `RAZORPAY_KEY_ID` | `RAZORPAYX` | `server/index.ts:459` | **YES** (`:25`) | **YES** (`api:247`) | Safe default `undefined` (`NOT_CONFIGURED` / `503` in `razorpayPayments.ts:142`). |
| `RAZORPAY_KEY_SECRET` | `RAZORPAYX` | `server/index.ts:460` | **YES** (`:26`) | **YES** (`api:248`) | Safe default `undefined` (`NOT_CONFIGURED` / `503`). |
| `RAZORPAY_PAYMENTS_WEBHOOK_SECRET` | `RAZORPAYX` | `server/index.ts:455,462` | **YES** (`:27`) | **YES** (`api:249`) | Fail-closed (`503`). Explicitly avoids falling back to legacy `RAZORPAY_WEBHOOK_SECRET` (`index.ts:452`). |
| `RAZORPAY_WEBHOOK_SECRET` | `RAZORPAYX` | `server/index.ts:370`, `src/domain/paymentProvider.ts:236` (JSDoc comment only) | **YES** (`:28`) | **YES** (`api:250`) | Defaults `''` at boot; webhook handler fails closed `503` (`webhooks.ts:30-35`). |
| `RAZORPAY_WEBHOOK_TENANT_ID` | `RAZORPAYX` | `server/index.ts:375` | **YES** (`:29`) | **YES** (`api:251`) | Defaults `''`; unmapped webhooks fail closed (`403 UNMAPPED_WEBHOOK_ACCOUNT`). |
| `RAZORPAY_WEBHOOK_TENANT_MAP` | `RAZORPAYX` | `server/index.ts:379,381` | **YES** (`:30`) | **NO** | Silent `catch` sets `{}` on invalid JSON (`index.ts:389-391`), falling back to single-tenant `RAZORPAY_WEBHOOK_TENANT_ID` or `403`. |
| `RAZORPAYX_KEY_ID` | `RAZORPAYX` | `server/payoutWorker.ts:89` | **YES** (`:23`) | **YES** (`api:252`) | Defaults `''`; `isConfigured()` returns `false`, throwing `PROVIDER_NOT_CONFIGURED`. **Stub adapter still blocks live dispatch (`isDispatchEnabled() === false`).** |
| `RAZORPAYX_KEY_SECRET` | `RAZORPAYX` | `server/payoutWorker.ts:90` | **YES** (`:24`) | **YES** (`api:253`) | Defaults `''`; fail-closed (`PROVIDER_NOT_CONFIGURED`). |
| `RAZORPAYX_ACCOUNT_NUMBER` | `RAZORPAYX` | `server/payoutWorker.ts:91` | **YES** (`:22`) | **YES** (`api:254`) | Defaults `''`; fail-closed (`PROVIDER_NOT_CONFIGURED`). |
| `REQUIRE_DURABLE_WEBHOOK_STORE` | `OBSERVABILITY` | `server/index.ts:472` | **YES** (`:31`) | **YES** (`api:230`) | Safe fail-closed when `NODE_ENV==='production'` OR `'true'`; **unsafe in dev/staging** if set `'false'` (uses in-memory `Set`s at `index.ts:465-468`). |
| `WHATSAPP_ACCESS_TOKEN` | `WHATSAPP_SMS` | `server/index.ts:441` -> `whatsappClient.ts:170` | **YES** (`:34`) | **YES** (`api:238`) | Defaults `''` -> mode `'DISABLED'` (`whatsappClient.ts:189`). |
| `WHATSAPP_PHONE_NUMBER_ID` | `WHATSAPP_SMS` | `server/index.ts:442` -> `whatsappClient.ts:172` | **YES** (`:37`) | **YES** (`api:239`) | Defaults `''`, requires `/^\d{6,32}$/` -> `'DISABLED'`. |
| `WHATSAPP_WABA_ID` | `WHATSAPP_SMS` | `server/index.ts:443` -> `whatsappClient.ts:173` | **YES** (`:41`) | **YES** (`api:240`) | Defaults `''`; optional for outbound send, used for webhook tenant mapping. |
| `WHATSAPP_API_VERSION` | `WHATSAPP_SMS` | `server/index.ts:444` -> `whatsappClient.ts:175` | **YES** (`:35`) | **YES** (`api:241`) | Safe default `'v25.0'` (`whatsappClient.ts:18,176`). |
| `WHATSAPP_APP_SECRET` | `WHATSAPP_SMS` | `server/index.ts:438,447` -> `whatsappClient.ts:179` | **YES** (`:36`) | **YES** (`api:243`) | Defaults `''`; webhook HMAC verification fails closed (`503`) if empty. |
| `WHATSAPP_WEBHOOK_VERIFY_TOKEN` | `WHATSAPP_SMS` | `server/index.ts:436,446` -> `whatsappClient.ts:178` | **YES** (`:42`) | **YES** (`api:242`) | Defaults `''`; Meta GET hub challenge fails closed if empty. |
| `WHATSAPP_SANDBOX_MODE` | `WHATSAPP_SMS` | `server/index.ts:448` -> `whatsappClient.ts:180` | **YES** (`:40`) | **YES** (`api:244`) | **Safe fail-closed default `true`** (`whatsappClient.ts:146-151` — must explicitly be `'false'\|'0'\|'no'` to exit sandbox). |
| `WHATSAPP_PRODUCTION_ENABLED` | `WHATSAPP_SMS` | `server/index.ts:449` -> `whatsappClient.ts:181` | **YES** (`:38`) | **YES** (`api:245`) | **Safe fail-closed default `false`** (`whatsappClient.ts:154` requires strict `'true'`). |
| `WHATSAPP_SANDBOX_ALLOWLIST` | `WHATSAPP_SMS` | `server/index.ts:450` -> `whatsappClient.ts:182` | **YES** (`:39`) | **YES** (`api:246`) | Defaults `[]` -> blocks all recipients in `SANDBOX` mode unless explicitly allowlisted. |
| `LOG_LEVEL` | `OBSERVABILITY` | `server/index.ts:499`, `server/logger.ts:308` | **YES** (`:9`) | **YES** (`api:229`) | Safe default `'info'` (`'silent'` when `NODE_ENV==='test'`). |
| `NODE_ENV` | `OBSERVABILITY` | `server/adminMfa.ts:167`, `server/auth.ts:72`, `server/index.ts:394`, `server/productApi.ts:2425` | **NO** | **YES** (`api:227` pinned `production`) | **UNSAFE DEFAULT `'development'`** in `auth.ts:72`, `index.ts:394`, `productApi.ts:2425` if unset (skips `DATABASE_URL` & `SESSION_SECRET` prod checks!). Only `adminMfa.ts:168` treats unset `NODE_ENV` as non-dev/fail-closed. |
| `PORT` | `OBSERVABILITY` | `server/index.ts:2609` | **NO** | **YES** (`api:228` `"4000"`) | Defaults to `4000` (`server/index.ts:2609`), whereas Vite dev/iFrame runtime binds port `3000` (`vite.config.ts:184`). |
| `MAINTENANCE_MODE` | `OBSERVABILITY` | `server/waveRApi.ts:258` | **YES** (`:10`) | **NO** | Safe default `false` (only active when strict `'true'`). |
| `DISABLE_HMR` | `OBSERVABILITY` | `vite.config.ts:188,190` | **NO** | **NO** (dev-only) | Dev server flag (`hmr` enabled unless `DISABLE_HMR==='true'`). |
| `import.meta.env.DEV` | `OBSERVABILITY` | `src/main.tsx:7`, `src/domain/webVitalsReporter.ts:21` | **NO** | N/A (Vite compile-time) | Standard Vite build boolean (gates dev-only logging/assertions). Zero `VITE_*` secrets exist in `src/` (enforced by `scripts/check-secrets.mjs` & `assertNoViteSecretKey`). |

### 1.2 Indirect / Contract-Only Env Vars (Referenced via String Literals in `server/adapters/config.ts`, `server/v4EnvConfigValidator.ts`, `server/v4KeyRingManager.ts`, `server/gm25/*`, but NEVER Read in `server/index.ts` or Listed in `.env.example`)

| Env Var Group | Category | Contract File & Line | `.env.example` / `compose` | Fail-Closed Status |
| --- | --- | --- | --- | --- |
| `APP_TIMEZONE` | `OBSERVABILITY` | **Documented ONLY in `.env.example:5`**; ZERO reads in `server/` or `src/`! (`waveB.test.ts:652` passes `TZ: 'Asia/Kolkata'`). | `.env.example=YES`, `compose=NO` | Dead/unused config key; IST math is hardcoded (`+330m`). |
| `V4_SIGNING_KEYRING_JSON` | `SESSION_CRYPTO` | `server/v4KeyRingManager.ts:547` | **NO** / **NO** | Fail-closed (`EMPTY_KEYRING` / `INVALID_KEYRING_JSON`), but unwired in `server/index.ts`. |
| `CSRF_SECRET` (aliases `CSRF_HMAC_SECRET`, `COOKIE_SECRET`, `HMAC_SECRET`, `AUDIT_HMAC_SECRET`) | `SESSION_CRYPTO` | `server/v4EnvConfigValidator.ts:91,97,102-103` | **NO** / **NO** | Required by `v4EnvConfigValidator` in production, yet runtime `cookieSession.ts` receives `productSessionSecret` instead and `.env.example` lacks `CSRF_SECRET`! |
| `RAZORPAYX_WEBHOOK_SECRET` | `RAZORPAYX` | `server/v4EnvConfigValidator.ts:120,152`, `server/gm25/gm25WebhookRoutes.ts:115` | **NO** / **NO** | **Mismatch**: `server/index.ts` only reads `RAZORPAY_WEBHOOK_SECRET` (`:370`) & `RAZORPAY_PAYMENTS_WEBHOOK_SECRET` (`:455`), never `RAZORPAYX_WEBHOOK_SECRET`. |
| `GM25_WEBHOOK_SECRET`, `GM25_RATE_LIMIT_SALT`, `GM25_METRICS_TOKEN` | `OBSERVABILITY` / `RAZORPAYX` | `server/gm25/gm25WebhookMiddleware.ts:67`, `gm25RateLimitGuard.ts:101`, `gm25HealthAndMetricsGuard.ts:36` | **NO** / **NO** | Fail-closed `503` in `server/gm25/*`, but routes/vars are unwired in `server/index.ts` & `.env.example`. |
| `EPFO_ESIC_CLIENT_ID`, `EPFO_ESIC_CLIENT_SECRET`, `EPFO_ESTABLISHMENT_CODE`, `ESIC_EMPLOYER_CODE` | `EPFO_ESIC` | `server/v4EnvConfigValidator.ts:157-172` | **NO** / **NO** | **Not even present in `server/adapters/config.ts` `PROVIDER_REQUIREMENTS`!** Pure env-validator stub. |
| `SMS_OTP_PROVIDER_KEY`, `SMS_OTP_SENDER_ID` | `WHATSAPP_SMS` | `server/adapters/config.ts:59`, `server/v4EnvConfigValidator.ts:178-179` | **NO** / **NO** | Fail-closed `503 PROVIDER_NOT_CONFIGURED`; zero SMS gateway HTTP client exists. |
| `DIGILOCKER_CLIENT_ID`, `DIGILOCKER_CLIENT_SECRET` | `EKYC` | `server/adapters/config.ts:52`, `server/v4EnvConfigValidator.ts:192` | **NO** / **NO** | Fail-closed `503 PROVIDER_NOT_CONFIGURED`; zero DigiLocker gateway HTTP client exists. |
| `GST_TALLY_PROVIDER_KEY`, `GST_TALLY_GSTIN` | `GST_TALLY` | `server/adapters/config.ts:66`, `server/v4EnvConfigValidator.ts:201` | **NO** / **NO** | Fail-closed `503 PROVIDER_NOT_CONFIGURED`; zero GSTN/Tally HTTP bridge exists. |
| `PROVIDER_LEGAL_SIGNOFF_{RAZORPAY_PAYMENTS,RAZORPAYX_DBT,META_WHATSAPP,DIGILOCKER_EKYC,SMS_OTP,GST_TALLY,EPFO_ESIC}` | Governance / Legal Gates | `server/adapters/config.ts:23,34,46,53,60,67`, `server/v4EnvConfigValidator.ts:154,172,187,196,205` | **NO** / **NO** | Fail-closed `false` when absent; omitted from `.env.example` and `docker-compose.staging.yml`. |
| Compose/CI Infrastructure Vars (`POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `APP_RUNTIME_PASSWORD`, `BACKUP_PG_USER`, `BACKUP_PG_PASSWORD`, `AGE_RECIPIENT_PUBLIC_KEY`, `RCLONE_DEST`, `GITHUB_BASE_REF`, `CI`) | `CORE_DB` / `OBSERVABILITY` | `deploy/staging/docker-compose.staging.yml:33-36,312-314,342-345`, `.github/workflows/ci.yml:96-97,106`, `scripts/check-secrets.mjs:269` | **NO** (`POSTGRES_*` / `APP_RUNTIME_PASSWORD` absent from `.env.example`) | Infra-only (scoped to `migrate` / `postgres` / `pg_backup` / CI runners; correctly excluded from `api` container env allowlist). |

---

## 2. Env & Secret Name Mismatches (Code vs Tests vs `.env.example` vs Staging Compose vs CI)

1. **`docker-compose.staging.yml` (`api` service, `NODE_ENV: production`) vs Runtime Requirements**:
   - **CRITICAL — Missing `ADMIN_MFA_ENC_KEY`**: `api` sets `NODE_ENV: production` (`docker-compose.staging.yml:227`), which forces `server/adminMfa.ts:180-185` to **fail closed with 500 `ADMIN_MFA_KEY_REQUIRED`** because `ADMIN_MFA_ENC_KEY` is omitted from `api.environment` (`:226-254`).
   - **HIGH — Missing `OTP_HMAC_SECRET`**: `server/waveRApi.ts:114-125` requires a `>= 32`-byte `OTP_HMAC_SECRET` in **all** modes; staging OTP routes will return `503 OTP_SECRET_MISSING`.
   - **HIGH — Missing `ALLOWED_ORIGINS`**: `server/productApi.ts:2464` and `v4EnvConfigValidator.ts` expect `ALLOWED_ORIGINS` in production, yet it is absent from `docker-compose.staging.yml`.
   - **MEDIUM — Missing `PAYMENT_PROVIDER`, `ENFORCE_ADMIN_MFA_STEP_UP`, `MAINTENANCE_MODE`, `RAZORPAY_WEBHOOK_TENANT_MAP`, `PGSSLMODE`**: Present in `.env.example`, absent from `docker-compose.staging.yml`.
   - **HIGH — Stale `migrate` list in `docker-compose.staging.yml:57-75`**: Runs only `001..018`, missing migrations `019..033c` & `033k` (whereas `.github/workflows/ci.yml:116-184` applies `001..033c`). Staging DB would lack `cookie_sessions` (`023`), `admin_mfa_*` (`024`), and `provider_webhook_events` (`033`).
2. **`PGSSLMODE` Contract Mismatch**:
   - `server/v4EnvConfigValidator.ts:22` considers `require | verify-ca | verify-full` valid TLS modes, **whereas `server/db.ts:60` ONLY enables TLS `{ ssl: { rejectUnauthorized: true } }` when `sslMode === 'require'`**, ignoring `verify-ca` and `verify-full`!
3. **`CSRF_SECRET` Mismatch**:
   - `server/v4EnvConfigValidator.ts:100-104` makes `CSRF_SECRET` (or `CSRF_HMAC_SECRET`) **mandatory in production** (`ERROR: SECRET_MISSING`), **yet zero runtime code in `server/` reads `CSRF_SECRET`** (`cookieSession.ts` derives CSRF tokens from `PRODUCT_SESSION_SECRET`), and neither `.env.example` nor `docker-compose.staging.yml` lists `CSRF_SECRET`.
4. **Razorpay / RazorpayX / GM25 Webhook Secret Fragmentation**:
   - Runtime uses **two** distinct names: `RAZORPAY_WEBHOOK_SECRET` (`server/index.ts:370` -> `/api/webhooks/razorpay`) and `RAZORPAY_PAYMENTS_WEBHOOK_SECRET` (`server/index.ts:455` -> `/api/integrations/razorpay/payments/webhook`).
   - Meanwhile `server/v4EnvConfigValidator.ts:120` & `server/gm25/gm25WebhookRoutes.ts:115,118` expect `RAZORPAYX_WEBHOOK_SECRET` or `GM25_WEBHOOK_SECRET` — neither exists in `.env.example`, `docker-compose.staging.yml`, or `server/index.ts`.
5. **`EPFO_ESIC` Adapter Spec Mismatch**:
   - `server/v4EnvConfigValidator.ts:157-173` validates `EPFO_ESIC` (`EPFO_ESIC_CLIENT_ID/SECRET`, `EPFO_ESTABLISHMENT_CODE`, `ESIC_EMPLOYER_CODE`, `PROVIDER_LEGAL_SIGNOFF_EPFO_ESIC`), **whereas `server/adapters/types.ts:12-19` & `server/adapters/config.ts:14-70` omit `EPFO_ESIC` completely** from `PROVIDER_IDS` / `PROVIDER_REQUIREMENTS`.
6. **`APP_TIMEZONE` vs `TZ` Dead Env Key**:
   - `.env.example:5` documents `APP_TIMEZONE=`, `server/waveB.test.ts:652` tests `TZ: 'Asia/Kolkata'`, and **zero** runtime files read `APP_TIMEZONE` or `TZ`.
7. **`DATABASE_URL` Required by Production Server vs Ignored in CI `verify` Job**:
   - `server/index.ts:398` throws `DATABASE_URL_REQUIRED_IN_PRODUCTION` in `NODE_ENV=production`.
   - In `.github/workflows/ci.yml`: `verify` runs unit tests without `DATABASE_URL` (tests with `{ skip: !process.env.DATABASE_URL }` skip PG blocks); `postgres16` runs with `DATABASE_URL="postgresql://app_runtime:ci_runtime_password@127.0.0.1:5432/atithi_ci"` (`:381-441`) and sets `PGPASSWORD: ci_test_password` (`:106`).
8. **Silent `catch` Risk on JSON Env Parsing**:
   - `server/index.ts:389-391` (`RAZORPAY_WEBHOOK_TENANT_MAP`) and `server/productApi.ts:2455-2457` (`PRODUCT_DEMO_PASSWORD_MAP`) silently swallow malformed JSON rather than failing closed at boot.

---

## 3. Honest Vendor Integration Readiness Matrix

| Vendor / Rail | Adapters / Files in Workspace | Real HTTP Client Exists? | Actual Runtime Status Today | Blockers Before Production Traffic |
| --- | --- | --- | --- | --- |
| **PostgreSQL 16 (`CORE_DB`)** | `server/db.ts`, `server/pgRepositories.ts`, `server/productPgRepository.ts`, `db/migrations/001..033c, 033k` | **YES** (`pg` Pool + `withTenantTx` + `app_runtime` `ENABLE + FORCE RLS`) | **LIVE-READY** (once `DATABASE_URL` is configured & migrations `001..033c` applied) | Align `docker-compose.staging.yml` migrate list (`019..033c`), fix `db.ts:60` for `verify-ca`/`verify-full`, prevent silent in-memory fallback outside test. |
| **Meta WhatsApp Cloud API (`WHATSAPP_SMS`)** | `server/whatsappClient.ts`, `server/index.ts:875-1096`, `server/adapters/index.ts` | **YES** (real HTTPS `fetch` Graph v25.0 client + HMAC webhook verifier) | **SANDBOX / CREDENTIAL-GATED** (defaults to `DISABLED`/`SANDBOX`, safe allowlist enforced; outbound ready once keys + `WHATSAPP_PRODUCTION_ENABLED=true` & `WHATSAPP_SANDBOX_MODE=false` are set) | **Inbound webhook blocker**: `server/index.ts:903-944` uses in-memory `Set`s and returns **`503 DURABLE_STORE_REQUIRED`** in production until wired to PG16 `provider_webhook_events` (`033`). `PROVIDER_ADAPTERS.META_WHATSAPP.invokeFailClosed` also returns `503` stub. |
| **Razorpay Standard Payments (`RAZORPAYX` — Buyer Escrow/Orders)** | `server/razorpayPayments.ts`, `server/index.ts:1104-1260`, `server/adapters/index.ts` | **YES** (real `POST https://api.razorpay.com/v1/orders` + checkout HMAC verify) | **CREDENTIAL-GATED / READY FOR SANDBOX** (`v1/orders` & checkout signature verify are real once `RAZORPAY_KEY_ID` + `RAZORPAY_KEY_SECRET` exist) | **Inbound webhook blocker**: `server/index.ts:1137-1169` returns **`503 DURABLE_STORE_REQUIRED`** in production until wired to PG16 `provider_webhook_events` (`033`). |
| **Razorpay Payout Webhook (`RAZORPAYX` — Reconciliation)** | `server/webhooks.ts`, `server/index.ts:1330-1490` | **YES (Webhook Intake Only)** -> `atithi_v14.webhook_events` + `payout_outbox` | **LIVE-READY FOR WEBHOOK INTAKE** (fail-closed `503` without `RAZORPAY_WEBHOOK_SECRET`, timing-safe HMAC, `409` on fingerprint mismatch) | Multi-tenant mapping requires `RAZORPAY_WEBHOOK_TENANT_MAP` or `RAZORPAY_WEBHOOK_TENANT_ID` to avoid `403 UNMAPPED_WEBHOOK_ACCOUNT`. |
| **RazorpayX Outbound DBT (`RAZORPAYX_DBT`)** | `server/payoutWorker.ts:81-113` (`RazorpayXSandboxAdapter`), `server/adapters/index.ts:117` | **NO — HARD-CODED SANDBOX STUB** | **STUB / DISPATCH DISABLED**: `isDispatchEnabled()` strictly returns `false`; `dispatchPayout()` always throws `PROVIDER_DISPATCH_DISABLED / LIVE_RAZORPAYX_NOT_ENABLED_IN_SANDBOX` even with keys present! | Implement live `https://api.razorpay.com/v1/payouts` HTTPS client + `RAZORPAYX_WEBHOOK_SECRET` alignment + legal sign-off (`PROVIDER_LEGAL_SIGNOFF_RAZORPAYX_DBT=true`). |
| **SMS / DLT OTP Gateway (`SMS_OTP`)** | `server/waveRApi.ts` (HMAC challenge storage only), `server/adapters/index.ts:120` | **NO** | **100% STUB / UNPROVISIONED**: `FailClosedProviderAdapter` always returns `503 PROVIDER_NOT_CONFIGURED` (`outboundCalled: false`); `waveRApi.ts` generates/verifies HMAC challenges in DB with no SMS carrier egress. | Integrate real DLT-registered India SMS carrier HTTP client (`SMS_OTP_PROVIDER_KEY`, `SMS_OTP_SENDER_ID`, TRAI DLT entity/template IDs, legal sign-off). |
| **DigiLocker / Aadhaar eKYC (`EKYC`)** | `server/adapters/index.ts:119`, `server/index.ts:373` (`SERVER_KYC_PEPPER`) | **NO** | **100% STUB / UNPROVISIONED**: Always returns `503 PROVIDER_NOT_CONFIGURED`; only local masked KYC document metadata & SHA-256 HMAC digests exist. | Implement real OAuth/PKCE DigiLocker gateway (`DIGILOCKER_CLIENT_ID/SECRET`, redirect URL, legal sign-off; UIDAI-compliant vaulting — never store raw Aadhaar). |
| **GSTN / Tally E-Invoice Bridge (`GST_TALLY`)** | `server/adapters/index.ts:121`, `server/waveEApi.ts`, `server/invoicePdf.ts` | **NO** | **100% STUB / UNPROVISIONED**: Always returns `503 PROVIDER_NOT_CONFIGURED`; local invoice JSON/PDF only (no IRP/GSTN IRN/e-Invoice JSON push). | Implement IRP/GSP e-Invoice & Tally export bridge (`GST_TALLY_PROVIDER_KEY`, `GST_TALLY_GSTIN`, legal sign-off) + lift `waveEApi.ts:790-798` migration hold. |
| **EPFO / ESIC Statutory Portal (`EPFO_ESIC`)** | `server/v4EnvConfigValidator.ts:157-173`, `server/v4EpfoEsicStatutoryCalc.ts` | **NO** | **100% STUB / UNPROVISIONED**: Not even registered in `server/adapters/config.ts` `PROVIDER_IDS`; pure calculation math exists only in unwired `v4EpfoEsicStatutoryCalc.ts`. | Add `EPFO_ESIC` to `server/adapters/`, add `statutory_pf_esic_entries` PG16 ledger, implement ECR/ESIC return submission/export workflow. |

---

## 4. Immediate Remediation Checklist Before Staging / Production

1. **Patch `deploy/staging/docker-compose.staging.yml`**:
   - Add `ADMIN_MFA_ENC_KEY`, `OTP_HMAC_SECRET`, `ALLOWED_ORIGINS`, `PAYMENT_PROVIDER`, `PGSSLMODE`, and `ENFORCE_ADMIN_MFA_STEP_UP` to `api.environment`.
   - Extend `migrate` entrypoint loop (`:57-75`) from `001..018` to apply `019..033c` + `033k` (mirroring `.github/workflows/ci.yml:116-184`).
2. **Reconcile `.env.example`, `server/db.ts`, & `server/v4EnvConfigValidator.ts`**:
   - Remove dead `APP_TIMEZONE` or wire `TZ` consistently; clarify `CSRF_SECRET` vs `PRODUCT_SESSION_SECRET` HMAC derivation; support `verify-ca` and `verify-full` in `server/db.ts:60`; standardize `RAZORPAYX_WEBHOOK_SECRET` vs `RAZORPAY_WEBHOOK_SECRET`.
3. **Wire Inbound Webhook Handlers (`server/index.ts:875-945, 1104-1170`) to PG16 `provider_webhook_events` (`033`)** so `REQUIRE_DURABLE_WEBHOOK_STORE=true` no longer returns `503 DURABLE_STORE_REQUIRED`.
4. **Fail Closed on Malformed Env JSON & Missing Secrets**: Reject malformed `RAZORPAY_WEBHOOK_TENANT_MAP` at startup in `production`; unify secret validation via `v4EnvConfigValidator.ts` inside `server/index.ts` startup.
