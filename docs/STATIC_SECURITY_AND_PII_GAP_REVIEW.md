# AtithiOps V4 — Static Security, Secret & PII Scanner Gap Review (AI Studio Snapshot)

> **Branch Caveat (`audit/v4-isolated-slices` vs `main`):** AI Studio 1 generated this audit against an earlier `main` snapshot (before `server/v4StaticSecurityAudit.ts` and `package-lock.json` were present on `audit/v4-isolated-slices`). On `audit/v4-isolated-slices`, `v4StaticSecurityAudit.ts` exists (`prod P0=0/P1=0`), `package-lock.json` is intact, and `check-secrets.mjs --require-dist` exits `0`. Keep the valid `index.ts`/`productApi.ts` DLP notes as backlog only.

**Scope Audited**:
- `scripts/check-secrets.mjs` (`1..440`)
- `scripts/fix-report-static-sec.mjs` (`1..779`)
- `server/v4PrePushGateCheck.ts` (`1..351`)
- `server/v4StaticSecurityAudit.ts` (**MISSING IN WORKSPACE**)
- Runtime DLP / scrubbers & non-test code across `server/` (`96` prod `.ts`/`.mjs` files) and `src/` (`169` prod `.ts`/`.tsx` files)

---

## 0. Scanner Inventory & Missing File Reality Check

1. **`server/v4StaticSecurityAudit.ts` DOES NOT EXIST in this workspace snapshot.**
   - `scripts/fix-report-static-sec.mjs` therefore falls back to `mode: "LOCAL_SERVER_FALLBACK_SCAN"` (`96` server files scanned -> `170` total findings: `128` P0 `UNPARAMETERIZED_SQL_INTERPOLATION`, `25` P1 `UNSAFE_NUMBER_PAISE`, `17` P2 `EMPTY_CATCH_BLOCK`).
2. **`server/gm25/gm25PiiScrubber.ts` does not exist** — the active runtime scrubber is `server/gm25/gm25PiiScrubberMiddleware.ts`.
3. **`server/v4PrePushGateCheck.ts` is currently RED on this repo** when executed live:
   - `PROTECTED_FILE_MISSING`: `package-lock.json` is absent.
   - `7` `FORBIDDEN_SYSTEM_ROLE_LITERAL` violations in non-test code: `server/auth.ts:5,16`, `server/index.ts:955,2124,2268`, `server/pgRepositories.ts:497,568`.
   - Reports `consoleSecretLeaks: 0` solely because its regex misses non-`console.log` calls and obfuscated/raw PII literals (see Section 1B).

---

## 1. Regex & Scanner Blind Spots (Secrets, PII, SQLi)

### 1A. `scripts/check-secrets.mjs` (`78..111`, `114..130`)
- **Zero Slack token coverage**: No rules for Slack bot/user/app/session tokens (`xoxb-`, `xoxp-`, `xoxa-`, `xoxr-`, `xoxs-`, `xapp-`) or Slack incoming webhook URLs.
- **Razorpay & Stripe non-live / webhook / HMAC key blind spots**: `SECRET_RULES` (`80..86`) only catches `sk_`+`live_` and `rzp_`+`live_`. It completely ignores:
  - Test/staging credentials (`rzp_test_...`, `sk_test_...`) that frequently grant sandbox/dashboard access
  - Stripe/Razorpay webhook signing secrets (`whsec_...`)
  - Generic `RAZORPAYX_*` / `RAZORPAY_KEY_SECRET` / `PRODUCT_SESSION_SECRET` / HMAC high-entropy string assignments, `Bearer <token>`, `Basic <b64>`, and embedded database credentials (`postgres://user:pass@host`).
- **Trivial string-concatenation & encoding bypass**: Because `SECRET_RULES` runs literal single-token regexes on raw source text, splitting (`'rzp_' + 'live_...'`), template interpolation, or base64-encoded PEM/key blocks passes `check-secrets.mjs` silently.
- **JWT blind spots (`104..105`)**: Requires 3 segments where **both header AND payload start with `eyJ`**. Misses:
  - Signed compact 2-part HMAC tokens (`<b64urlPayload>.<b64urlSig>`) used by `server/auth.ts` (`PRODUCT_TOKEN` / session tokens)
  - Encrypted JWE tokens (5-segment `eyJ...`) or JWTs whose payload starts differently / is wrapped across lines.
- **Zero Indian PII scanning in repo/dist**: `check-secrets.mjs` has **zero** patterns for Aadhaar (12-digit / `4-4-4`), PAN (`[A-Z]{5}[0-9]{4}[A-Z]`), Indian mobile numbers (`[6-9]\d{9}`), IFSC (`[A-Z]{4}0[A-Z0-9]{6}`), GSTIN, or UPI VPAs (`name@okaxis`, `phone@ybl`).
- **Comment / `dev-dist` asymmetry**: `scripts/check-secrets.mjs` skips `dev-dist` during `SECRET_RULES` source walk (`70..75`) and only checks `BLUEPRINT_LEAK_TOKENS` (`153..160`) in `dev-dist`, leaving leaked test secrets inside cached PWA bundles undetected.

### 1B. `server/v4PrePushGateCheck.ts` (`76..82`, `116..144`)
- **Only scans `console.log(...)` (`76`)**: `CONSOLE_CALL_RE = /\bconsole\.log\s*\(([^;\n]{1,400})/g` ignores:
  - `console.info(...)` (e.g., `server/index.ts:1739`), `console.error(...)` (e.g., `src/App.tsx:103`, `server/v4PendingBuyerApi.ts:1025`), `console.warn(...)`, and `console.debug(...)`.
  - Multi-line `console.log(\n  payload\n)` calls (no `\n` allowed inside `[^;\n]{1,400}`) and arguments past char `400`.
  - Indirect logging (`const msg = secret; console.log(msg);`) — `CONSOLE_SENSITIVE_TERM_RE` (`77..78`) matches variable/identifier names (`secret`, `aadhaar`, `panNumber`), NOT raw PAN/Aadhaar/phone/JWT/Slack/Razorpay-test formats, so `console.log(row)` or `console.log('id:', val)` passes clean.
- **Broken comment stripper (`116..144`)**: `stripJsCommentsPreserveLineNumbers` toggles `inBlock = true` whenever `/*` appears **even inside string or regex literals** (e.g. glob `'server/*'`), potentially masking real production code below it until a stray `*/` appears.

### 1C. `scripts/fix-report-static-sec.mjs` (`29..34`, `469..574`)
- **Skips `server/index.ts` and `src/` by default**:
  - `FROZEN_BATCH_EXCLUSIONS` skips `server/index.ts` (`29..34`, `frozenFilesSkipped: ["server/index.ts"]` in default mode) — meaning the primary HTTP entrypoint, Razorpay webhook handler, floor-override routes, and startup shutdown paths go unaudited unless `--include-frozen` is forced.
  - `listRuntimeServerFiles` (`579..585`) only scans `server/`, ignoring all `169` `src/` files.
- **SQLi blind spots + 128 false-positive storm (`469..481`)**:
  - Only flags single backtick literals matching `` `... (SELECT|INSERT INTO|UPDATE \w+|DELETE FROM) ... ${...} ...` ``.
  - **Misses**:
    - String `+` concatenation (`"SELECT ... " + userSort`) and `Array.join` SQL assembly outside a single backtick.
    - Non-matching SQL verbs/clauses (`WITH ...` CTEs, `EXECUTE`, `COPY`, `ALTER`, `TRUNCATE`) or `ORDER BY ${col}` constructed in helpers before interpolation.
    - **`UNPARAMETERIZED_SQL_INTERPOLATION` P0 inflation**: `128` P0 alerts overwhelm real triage because safe allowlisted fragments (`${ks.predicateSql}`, `${ks.orderBySql}`, `$${paramIdx}`) trigger the identical P0 rule (see Section 2).
- **Over-narrow catch & secret checks (`484`, `552..574`)**:
  - `liveKeyRe` (`484`) checks ONLY `sk_live_`, `rzp_live_`, `ghp_` — omits AWS `AKIA`, Google `AIza`, Slack `xox*`, fine-grained `github_pat_`, JWTs, PEMs, and `rzp_test_`/`whsec_`.
  - `EMPTY_CATCH_BLOCK` (`564`) checks ONLY empty `{}` — completely blind to comment-only catches (`catch { /* ignore */ }`), fallback swallows (`catch { return false; }`, `catch { existingRecord = null; }`), and `.catch(() => null)` / `.catch(() => undefined)`.

### 1D. Runtime PII & Secret Scrubber Gaps (`logger.ts`, `waveRApi.ts`, `v4RuntimeGuardMiddleware.ts`, `gm25PiiScrubberMiddleware.ts`)
- **`server/logger.ts:50..72` (Pino log redactor)**:
  - `AADHAAR_VALUE_PATTERN` (`71`) matches `1234 5678 9012` (spaces) or 12 digits — **fails on hyphenated Aadhaar `1234-5678-9012`** (even though `waveRApi.ts:53`, `v4RuntimeGuardMiddleware.ts:79`, and `gm25PiiScrubberMiddleware.ts:37` handle `[\s-]`)!
  - `PROVIDER_KEY_PATTERN` (`68`) catches only `rzp_(test|live)_` and `sk_(test|live)_` — **misses `xoxb-`/`xoxp-` Slack tokens, `whsec_`, `ghp_`, `github_pat_`, `AKIA`, `AIza`, 3-segment JWT `eyJ...`, IFSC codes, and UPI VPAs**.
  - `REDACT_PATHS` (`40..48`) covers only 1-level wildcards (`*.token`), relying on regex scrubbing for deeper payloads, and raw `console.*` calls in `server/index.ts` bypass `logger.ts` altogether.
- **`server/waveRApi.ts:45..58, 218..240` (`scrubClientErrorMessage`)**:
  - Strips ASCII control chars (`45`), **NOT Unicode zero-width characters (`\u200B`, `\u200D`, `\uFEFF`) or NBSP (`\u00A0`)** — inserting `\u200B` breaks `\b` word boundaries on PAN/Aadhaar/JWT/phone regexes while still rendering identically to humans.
  - Misses Slack (`xox*`), Razorpay/Stripe (`rzp_`, `sk_`, `whsec_`), `Basic <b64>` outside `Authorization:` header syntax, IFSC (`[A-Z]{4}0[A-Z0-9]{6}`), and raw bank account numbers (`9–18` digits — `AADHAAR_REGEX` only matches 12 digits and `TEN_DIGIT_REGEX` matches 10 digits, leaving 11/13–18 digit bank accounts exposed!).
- **`server/v4RuntimeGuardMiddleware.ts:72..83` (`scrubSensitiveErrorText`)**:
  - Misses `xox*`, `ghp_`, `github_pat_`, `AKIA`, `AIza`, JWT `eyJ...`, `Basic` credentials, `Cookie:`/`Set-Cookie:` headers, GPS coordinates, and 10-digit phones **without** `+91`/`91` prefix (`77` requires `\+?91` prefix!).
- **`server/gm25/gm25PiiScrubberMiddleware.ts:17..42` (`scrubGm25Text`)**:
  - Strongest of the four scrubbers (covers GPS, JWT, Bearer, Cookie, PAN, Aadhaar before phone), **still misses** Slack `xox*`, `ghp_`/`github_pat_`/`AKIA`/`AIza`/`whsec_` provider keys, `Basic <b64>` auth headers, and IFSC / 11–18 digit bank account numbers.

---

## 2. Honest SQL Injection Audit (`server/`)

Across all `96` server production files, **`128` P0 `UNPARAMETERIZED_SQL_INTERPOLATION` alerts from `scripts/fix-report-static-sec.mjs` are structural/allowlist compositions rather than raw user-input concatenation**, for example:
- `server/attendanceCoverageApi.ts:852,881,903` interpolates parameterized predicate snippets referencing `$${agencyIdx}::uuid` and `clause.predicateSql`.
- `server/waveCApi.ts:965` interpolates static role-branched `projectionSql` (`957..963`) plus `buildKeysetClause` (`server/keyset.ts:192`) whose `spec.sqlExpr` comes from a server-side sort-map allowlist and values bind as `$1..$n`.
- `server/productPgRepository.ts:708..730` escapes `%`, `_`, `\` and binds `ILIKE $${paramIdx} ESCAPE '\\'` safely; `server/opsEngineApi.ts:667` does the same.
- `server/v4IdempotencyReserveGuard.ts:574,593,665,711,744` interpolates `tableName`, which is validated at adapter construction time against `SAFE_TABLE_IDENT_RE`.

**Real Risk**: The `128` false-positive P0s create **alert fatigue** that masks genuine dynamic SQL drift (`keyset.ts:192` trusting callers to pass validated `idSqlExpr` and `params.spec.sqlExpr`; future `WITH`/`ORDER BY` edits bypassing `fix-report-static-sec.mjs`). Adding an explicit static SQL-fragment allowlist or query-builder tag would drop false positives from `128` toward `0` while catching real `+` string concatenation.

---

## 3. `console.*`, Error-Response & HTTP Header Exposure Paths

| Surface | Location | Concrete Exposure / Gap | Risk |
|---|---|---|---|
| **Raw `console.*` bypassing Pino redactor** | `server/index.ts:1739` | `console.info(JSON.stringify(auditEvent))` prints `tenantId`, `quoteId`, `approverId`, `minAllowedArrPaise` directly to stdout, bypassing `server/logger.ts`. | Low–Med |
| **Unredacted client error console dump** | `src/App.tsx:103` | `console.error('[AtithiOps]', error?.message, info?.componentStack?.slice(0, 500))` prints uncaught React error messages & component tree paths to DevTools/telemetry capture without PII scrubbing. | Med |
| **Direct `err.message` in HTTP 400** | `server/index.ts:1322` | `InvoicePdfError` returns `{ error: err.code, message: err.message }` verbatim on `/api/invoices/draft-pdf`. | Low–Med |
| **Direct `err.message` in HTTP 400 (`INVALID_*`)** | `server/index.ts:1484, 2343, 2428, 2581` | `if (err instanceof Error && err.message.startsWith('INVALID_')) sendJson(res, 400, { error: err.message })` echoes arbitrary `INVALID_*` error strings without `scrubSensitiveErrorText()`. | Low |
| **Raw override rejection `err.message`** | `server/index.ts:1744` | `reason: err instanceof Error ? err.message : ...` forwards `signFloorOverrideApproval` exception message verbatim in HTTP 400. | Low |
| **Cursor / Domain `err.message` passthrough** | `server/waveOApi.ts:787,1070`, `server/wavePApi.ts:730,972,1250,1431,1635`, `server/waveQApi.ts:460,643,1016,1156`, `server/schedulingApi.ts:778`, `server/standbyCalloutsApi.ts:191,1370`, `server/teamReliabilityApi.ts:218` | Emits `KeysetCursorError.message`, `SwapDomainError.message`, `ProductApiError.message` verbatim in JSON `400/4xx` responses (currently static codes/messages, but zero scrubber safeguard if an upstream throw interpolates input). | Low |
| **Static server logs (`console.*`)** | `server/db.ts:74,153`, `server/razorpayPayments.ts:405`, `server/whatsappClient.ts:494`, `server/v4PendingBuyerApi.ts:1025`, `server/productPgRepository.ts:291,453`, `server/cookieSession.ts:185`, `server/attendanceCoverageApi.ts:211`, `server/opsEngineApi.ts:465`, `server/pilotOpsApi.ts:382`, `server/schedulingApi.ts:235`, `server/standbyReplacementApi.ts:391`, `server/unifiedApprovalsApi.ts:403`, `server/v4PendingBuyerApi.ts:282,331`, `server/wave{B,C,D,E,F}Api.ts`, `src/domain/webVitalsReporter.ts:33`, `server/index.ts:2632` | Mostly safe (`safeCode`/`safeName` allowlisted to `[A-Za-z0-9_]`), **but bypass `server/logger.ts` structured JSON logs** and `v4PrePushGateCheck.ts` ignores `console.warn`/`console.error`/`console.info` completely. | Low |
| **HTTP Header Hygiene** | `server/v4RuntimeGuardMiddleware.ts:115..120`, `server/index.ts:1311..1318` | `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Cache-Control: no-store`, `X-Powered-By` stripped; `resolveOrGenerateRequestId` (`v4RuntimeGuardMiddleware.ts:89..101`) rejects CRLF/`%0d`/`%0a`/BiDi. No header PII/token reflection observed in audited endpoints. | Good |

---

## 4. Silent / Swallowed `catch` Blocks (DB, Auth, Payment, Frontend)

| Category | Location | Behavior Observed | Verdict / Risk |
|---|---|---|---|
| **DB Query Degraded Silently to `200 OK`** | `server/waveRApi.ts:759..766` | Unread notification count failure triggers `ROLLBACK TO SAVEPOINT` (with empty `catch {}` on `:762`), then **silently sets `unreadNotificationCount = 0`** and returns HTTP `200` `PG16_LIVE` with zero error log or metric! | **P1 — Silent data corruption / UX lie** |
| **Duplicate UTR Lookup Swallowed** | `server/gm25/gm25PgHistoricalUtrAdapter.ts:465..470` | On PG `23505`, `this.getSettledUtr(...)` failure is caught and silently sets `existingRecord = null` (plus empty rollback `catch {}` at `:382`). Returns `409 DUPLICATE_UTR` without logging the failed read / aborted outer TX. | **P2 — Blind audit/reconcile trail** |
| **Payment / Webhook Config Swallowed** | `server/index.ts:389..391` | Malformed `RAZORPAY_WEBHOOK_TENANT_MAP` JSON is **silently caught and overwritten with `{}`** instead of failing startup (`fail-closed`). Causes webhooks to silently fail tenant lookup or fall back unexpectedly. | **P1 — Misconfig silent fallback** |
| **DB Role Probe & Rollback Swallows** | `server/waveRApi.ts:418,434`, `server/waveIApi.ts:316,332`, `server/safetySosApi.ts:426`, `server/wave{J,K,L,M,N,O,P,Q,S}Api.ts` (`waveJApi:203,219`, `waveKApi:199,215`, `waveLApi:200,216`, `waveMApi:191,207`, `waveNApi:196,212`, `waveOApi:321,337`, `wavePApi:328,344`, `waveQApi:258,274,362`, `waveSApi:313,329`) | Outer `catch` returns `false` / `'unavailable'` (fail-closed `503`), **but completely swallows the PG error + rollback error without emitting any structured alert**, masking pool exhaustion or RLS privilege drift as generic `503`. | **P2 — Zero observability on DB role/TX failures** |
| **Auth Env Map Swallowed** | `server/productApi.ts:2455..2457` | Invalid `PRODUCT_DEMO_PASSWORD_MAP` JSON is silently caught (`envDevPasswordMap = undefined`) without warning log. | **P2 — Silent config fallback** |
| **Auth / Path Decode Swallows** | `server/productApi.ts:679,790,874,2634`, `server/waveCApi.ts:395`, `server/waveDApi.ts:418`, `server/unifiedApprovalsApi.ts:256`, `server/safetySosApi.ts:333`, `server/gm25/gm25WebhookMiddleware.ts:173` | Fail-closed (`return null` / `return false`, or deferred to signed webhook processor in `gm25WebhookMiddleware.ts:173`) — functionally safe, though opaque under incident triage. | Low (Safe fail-closed) |
| **Payment & WhatsApp External JSON Parse** | `server/razorpayPayments.ts:415`, `server/whatsappClient.ts:504` | Invalid JSON body sets `parsedBody = null`, then both cleanly fall through to allowlisted HTTP status handling (`!response.ok` -> `HTTP_${status}` or `RETRYABLE = false`). Safe fail-closed behavior; only `rawText` is intentionally dropped (`P2-04`). | Low (Safe fail-closed) |
| **Idempotency Lease Release** | `server/v4IdempotencyReserveGuard.ts:865..869` | Empty `catch {}` around `releaseOnFailure()` after handler error, relying on 30s lease TTL so the original handler exception isn't masked. Should log a `warn` counter so Redis/PG leak spikes are visible. | Low–P2 |
| **Pool Shutdown** | `server/index.ts:2618..2622` | Empty `catch {}` around `pgPool.end()` inside `SIGTERM`/`SIGINT` exit handler (`:2620`). | Low |
| **Frontend Logout / Storage Swallows** | `src/views/ProductShellView.tsx:595,4911` | `:595` silently ignores storage block for offline queue; `:4911` ignores `/api/auth/logout` network errors via `.catch(() => undefined)` (client still clears session, server cookie stays live until expiry if offline). | Low–P2 |

---

## 5. Prioritized Hardening Recommendations

1. **[P0] Close Secret & PII Scanner Gaps (`scripts/check-secrets.mjs`, `server/v4PrePushGateCheck.ts`)**:
   - Add rules for Slack (`xox[baprs]-`, `xapp-`, webhook URLs), `rzp_test_`/`sk_test_`/`whsec_`, `Bearer`/`Basic` auth literals, DB connection URLs with passwords, and raw Indian PII (PAN, Aadhaar including hyphenated, Indian mobile, IFSC).
   - Scan `dev-dist` with `SECRET_RULES` (not just blueprint tokens), expand `v4PrePushGateCheck.ts` to scan `console.(log|info|warn|error|debug)` across multi-line calls with proper lexer-aware comment stripping, and clear the `7` remaining `'SYSTEM'` literals + `package-lock.json` blocker.
2. **[P0] Unify Runtime DLP Scrubbers & Normalize Zero-Width Unicode**:
   - Consolidate `logger.ts`, `waveRApi.ts`, `v4RuntimeGuardMiddleware.ts`, and `gm25PiiScrubberMiddleware.ts` into one shared scrubber that strips zero-width/NBSP characters before regex matching, adds hyphenated Aadhaar to `logger.ts:71`, adds 10-digit non-`+91` phones to `v4RuntimeGuardMiddleware.ts:77`, and covers `xox*`/`whsec_`/`ghp_`/`AKIA`/`AIza`/IFSC/11–18 digit bank accounts.
3. **[P1] Eliminate Silent Fail-Open DB & Webhook Config Swallows**:
   - In `server/waveRApi.ts:759..766`, stop returning `unreadNotificationCount: 0` with HTTP `200` on PG query failure (or explicitly return a degraded flag + structured error log).
   - In `server/index.ts:389..391`, fail startup or reject webhooks with `503` when `RAZORPAY_WEBHOOK_TENANT_MAP` is invalid JSON rather than mutating to `{}`.
4. **[P1] Triage `fix-report-static-sec.mjs` Signal-to-Noise**:
   - Remove `server/index.ts` from `FROZEN_BATCH_EXCLUSIONS` (`scripts/fix-report-static-sec.mjs:29..34`), scan `src/`, extend SQLi detection to `+` string concatenation and `WITH`/`ORDER BY`, and distinguish parameterized `$n`/allowlisted fragments (`buildKeysetClause`) from raw user interpolations so real SQLi can't hide in 128 false positives.
5. **[P2] Route All Server Logs Through `logger.ts` & Wrap `err.message`**:
   - Replace `server/index.ts:1739` (`console.info`) and `DB role` silent catches with structured `logger` events; pass `err.message` in `server/index.ts:1322,1484,1744,2343,2428,2581` through `scrubSensitiveErrorText()`.
