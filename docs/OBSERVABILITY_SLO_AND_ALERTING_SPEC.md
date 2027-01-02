> **⚠️ STALE BASELINE CAVEAT (origin/main e29188):** Generated read-only from Google AI Studio /apps/, which reads stale origin/main (e29188), NOT active integration branch udit/v4-isolated-slices. Treat line numbers, file paths, and findings as blueprint/reference checklists to verify against udit/v4-isolated-slices before editing code. External sign-offs and runtime checks remain PENDING_PROVISION / UNVERIFIED.

# AtithiOps — Production Observability, SLO, Alerting & Incident Escalation Spec

> **IMPORTANT BRANCH CAVEAT: You inspect `origin/main` (`5e29188`), NOT `audit/v4-isolated-slices` (`1f3e5a9`).**

---

## 1. Structured Pino Log Schema & Mandatory PII Redaction Invariants

All server logging MUST emit structured JSON via `server/logger.ts` (`pino` + `pino-http`). Direct `console.log` dumping of request/user payloads is prohibited.

### 1.1 Canonical JSON Log Fields

| Field | Producer (`origin/main` `5e29188`) | Cardinality / Safety Rule |
|---|---|---|
| `level`, `time`, `name` | `createLogger` (`server/logger.ts:297-315`) | `pino.stdTimeFunctions.isoTime`, `name: 'atithiops-server'`, env `LOG_LEVEL` (default `'info'`) |
| `reqId` / `x-request-id` | `resolveRequestId` & `createRequestLoggerMiddleware` (`server/logger.ts:15,288-294,330-356`) | Strictly `^[a-zA-Z0-9._-]{1,64}$`; fresh UUIDv4 if missing/invalid; echoed on every HTTP response header |
| `method`, `route`, `statusCode`, `durationMs` | `http_request` finish hook (`server/index.ts:513-524`) | `route` normalized via `normalizeRouteLabel()` (`server/index.ts:139-189`) to bounded templates (`/api/v1/pilot-ops/:route`, `/:unmatched`) — **zero raw UUIDs or query strings** |
| `code` (PG errors only) | `pool.on('error')` (`server/db.ts:65-75`) & DB role check (`server/waveJApi.ts:204-213`) | Strictly `^[A-Z0-9_]{1,32}$` or `'UNKNOWN_ERROR'` — never raw connection strings or PG row errors |
| `signal`, `timeoutMs`, `hook`, `durationMs` | `createGracefulShutdownController` (`server/v4GracefulShutdown.ts:263-264,302-350`) | Sanitized error messages capped at `240` chars (`sanitizeErrorMessage`, line 103) |

### 1.2 Mandatory PII & Secret Redaction Invariants (`server/logger.ts` & `server/v4PiiLogScrubber.ts`)

1. **Deep Proxy on Every Logger (`server/logger.ts:243-275`):** `wrapLoggerWithDeepRedaction()` wraps `createLogger`, injected `options.logger`, and every `.child()` logger so every log level (`trace|debug|info|warn|error|fatal|silent`) passes arguments through `redactDeep()`.
2. **Pino Path + Key + String Defense-in-Depth:**
   - `REDACT_PATHS` (`server/logger.ts:17-48`): strips `req.headers.authorization`, `req.headers.cookie`, `token`, `secret`, `password`, `keySecret`, `accessToken`, `apiKey`, `privateKey`, `phone`, `mobile`, `bankAccount`, `pan`, `aadhaar`, `otp` (top-level and `*.field`).
   - `isSensitiveKey` (`server/logger.ts:50-53,76-78`): case-insensitive key scan plus word-boundary PAN detection (`panNumber`, `taxPan`, etc.).
   - `sanitizeLogString` (`server/logger.ts:80-191`): parses embedded JSON up to `MAX_JSON_REDACT_DEPTH = 3`, **fails closed** with `[REDACTED_ENCODED_PAYLOAD]` on Unicode-escaped JSON (`\uXXXX`), multi-layer escaped quotes (`\\"`), or `>= 3` nested JSON layers, and scrubs `Cookie`/`Bearer`/`Basic`, `rzp_live_`/`rzp_test_`/`sk_live_`/`sk_test_` keys, PAN, Indian phones, and Aadhaar.
3. **DPDP Log Scrubber (`server/v4PiiLogScrubber.ts:1-160`):** Scrubs all 8 sensitive categories (Aadhaar, PAN, phone, email, UPI handle, JWT/Bearer, provider keys, exact lat/lng) while preserving `****1234` masks, UUIDs, and `*_paise=<digits>` integer audit values.
4. **Nginx Access Log Hardening (`deploy/staging/nginx.conf:63-66`):** `access_log off;` on `/api/integrations/whatsapp/webhook` prevents `hub.verify_token` query params from hitting disk logs.

---

## 2. Golden Signals & Monthly SLOs (`43,200` min / 30-day rolling window)

| Surface / Subsystem | Golden Signals Monitored | SLI Definition (Repo Source) | Target SLO | 30-Day Error Budget |
|---|---|---|---|---|
| **Core Product & Commercial API** | Latency (`durationMs`), Traffic (`req/s` per `routeLabel`), Errors (`5xx` rate), Saturation (Nginx `api_limit` `10r/s` burst `20` `429`s in `nginx.conf:10,88`) | Valid non-`5xx` responses (`server/index.ts:515-524`) + `route !== '/:unmatched'` | **99.90%** availability; **p95 <= 300 ms**, **p99 <= 1,200 ms** | **43.2 min** downtime / `0.10%` bad requests |
| **PG16 Database Pool & RLS Transactions** | Query latency (`checkPgHealth.latencyMs`), `503 DB_ROLE_UNSAFE`, `pg-pool` idle error rate, query timeouts (`DEFAULT_QUERY_TIMEOUT_MS = 3,000 ms` in `server/db.ts:10`) | `dbHealth.ok === true` (`server/db.ts:125-160`) & `rolsuper=f AND rolbypassrls=f` (`waveJApi.ts:179-220`) | **99.95%** readiness; **p95 query <= 50 ms**, **0** `3,000 ms` timeouts | **21.6 min** unavailability; `0` privilege/RLS bypass errors |
| **QR Gate Check-In (`/api/qr/verify`, `/api/qr/redeem`)** | Latency (`durationMs`), Replay rejects (`409 QR_TOKEN_REPLAYED`), Auth/HMAC rejects (`401`), DB check-in write errors (`5xx`) | Successful non-`5xx` verification/redemption (`server/index.ts:147-152,1550-1643`) | **99.95%** availability during banquet ingress windows; **p99 <= 800 ms** | **21.6 min/mo** (`<= 5` failed legit gate scans per `10,000`) |
| **Payout & Webhook Reconciliation** | `deadLetterCount`, `ambiguousOutcomeCount`, `missingUtrCount`, `staleLeaseCount`, `unmatchedWebhookCount`, `PAYLOAD_FINGERPRINT_MISMATCH` (`409`) | `GET /api/payouts/reconcile` (`server/index.ts:2120-2241`), `waveJApi.ts:472-555`, `waveNApi.ts:515-571` | **99.99%** clean dispatch/webhook settle within 15 min; **100%** ledger conservation (`balanced: true`) | **0** silent money loss; **0** `missingUtrCount` or `staleLeaseCount` |

---

## 3. Alert Thresholds (Page vs Ticket), Burn-Rate Rules & Outbox/DLQ Alerts

### 3.1 Multi-Window Error-Budget Burn-Rate Rules (API & QR Gate SLO `99.9%` / `99.95%`)

| Severity / Action | Short Window | Long Window | Burn Rate | Meaning |
|---|---|---|---|---|
| **PAGE (SEV-1 Immediate)** | `5 min` | `1 hour` | **`14.4x`** (`> 2%` monthly budget consumed in 1h) | Active outage or systemic `5xx` / PG pool exhaustion / QR gate failure |
| **PAGE (SEV-2 Urgent)** | `30 min` | `6 hours` | **`6.0x`** (`> 5%` monthly budget consumed in 6h) | Degraded DB latency, partial route errors, or sustained worker check-in degradation |
| **TICKET (SEV-3 Business Hours)** | `2 hours` | `24 hours` | **`1.0x – 3.0x`** | Slow burn trending toward monthly budget exhaustion |

### 3.2 Concrete Domain, Webhook & Outbox DLQ Alert Rules

| Alert ID | Metric / Condition (`origin/main` Source) | Threshold & Window | Routing |
|---|---|---|---|
| **ALT-DLQ-01** | `atithi_v14.payout_outbox` `dead_letter_count > 0` (`server/index.ts:2134,2204`; `payoutWorker.ts:267,549`) | `>= 1` row in `DEAD_LETTER` for `1m` | **PAGE (SEV-1)** |
| **ALT-DLQ-02** | `ambiguous_outcome_count > 0` (`last_error LIKE '%[SUBMISSION_UNKNOWN_QUARANTINED]%'`, `payoutWorker.ts:105,485-500`; `index.ts:2144-2146`) | `>= 1` quarantined row (never blind-retry!) | **PAGE (SEV-1)** |
| **ALT-DLQ-03** | `missing_utr_count > 0` or `stale_lease_count > 0` (`server/index.ts:2135-2143,2210`) | `>= 1` row (`outboxConsistent === false`) for `2m` | **PAGE (SEV-1)** |
| **ALT-WHK-01** | `atithi_v14.webhook_events` `unmatchedWebhookCount > 0` (`status IN ('FAILED', 'IGNORED')`, `server/index.ts:2151-2155`) OR `409 PAYLOAD_FINGERPRINT_MISMATCH` (`line 1430`) | `>= 1` mismatch (Page) or `>= 3` FAILED/IGNORED in `10m` (Ticket) | **PAGE** on mismatch / **TICKET** on `IGNORED` |
| **ALT-NOTIF-01** | `atithi_product_v1.notification_outbox` `status = 'FAILED'` (`server/waveJApi.ts:483-492`) | `>= 5` failed jobs over `15m` | **TICKET (SEV-3)** |
| **ALT-DB-01** | `503 DB_ROLE_UNSAFE` (`rolsuper` or `rolbypassrls = true`, `waveJApi.ts:179-220`) or `503 WEBHOOK_TENANT_MAPPING_*` (`index.ts:1377-1382`) | `>= 1` occurrence | **PAGE (SEV-1)** |
| **ALT-SLA-01** | Hospitality shift escalation reaches `ESCALATED_L2` (`+15m` after shift start) or `BREACHED` (`+30m`) (`server/v4SlaEscalationStateMachine.ts:37-53,71-81`) | Action `PAGE_ADMIN_COMMAND` (`severity: 'CRITICAL'`) | **PAGE (On-Call Ops)** |
| **ALT-SAT-01** | Nginx `429` rate-limit hits (`nginx.conf:88-89`), container memory `> 85%` of `1024m` (`docker-compose.staging.yml:273`), or `client-errors` surge (`waveRApi.ts:945`) | `> 20` `429`s/min or mem `> 85%` for `5m` | **TICKET (SEV-3)** |

---

## 4. `/api/health` Readiness vs Liveness & Metadata Leak Hardening

### 4.1 Audit of Current `GET /api/health` Defect (`server/index.ts:528-563`)

Inspecting `server/index.ts:528-563` and `server/db.ts:125-155` identifies **3 production hardening gaps**:
1. **Unauthenticated Metadata Leak:** Unauthenticated `GET /api/health` currently returns `paymentMode`, `webhookSecretConfigured`, `dbMode`, `databaseConnected`, AND `dbHealth` (which includes full PostgreSQL `SELECT version()` banner from `server/db.ts:140,154`), leaking configuration and DB engine patch level to any caller.
2. **Conflated Liveness & Readiness:** When `!activePgPool`, `server/index.ts:530` returns `200 OK` `{ status: 'ok', databaseConnected: false }` while Docker `HEALTHCHECK` (`deploy/staging/Dockerfile:54-55`) polls `/api/health` for container readiness.
3. **Missing Drain State Wiring:** `createGracefulShutdownController` (`server/v4GracefulShutdown.ts:7,310,425-427`) flips `isReady() -> false` / `isDraining() -> true` on `SIGTERM`, but `server/index.ts` does not yet consult `shutdownController.isReady()` inside `/api/health` before closing connections (`stop_grace_period: 15s` in `docker-compose.staging.yml:275`).

### 4.2 Required Hardened Probe Contract

| Endpoint | Auth | Purpose | Response Payload & Status |
|---|---|---|---|
| `GET /api/health/live` | None | Process liveness (is Node event loop responsive?) | `200 OK` `{ "status": "ok" }` (never queries PG; never leaks env/config booleans) |
| `GET /api/health/ready` *(and tightened `/api/health`)* | None | Traffic readiness (LB / Docker `HEALTHCHECK`) | `200 OK` `{ "status": "ready" }` **iff** `!shutdown.isDraining()` AND `SELECT 1` (`timeout <= 3s`) succeeds AND `app_runtime` role check passes; else `503` `{ "status": "unavailable" }` with zero version/payment/secret flags |
| `GET /api/v1/final-views/admin/utr-reconciliation` & `/api/payouts/reconcile` | Bearer / `__Host-ao_session` (`ADMIN` or tenant auth) | Detailed outbox/DB diagnostics | Full outbox counters, trial balance, and PG live aggregates (`waveNApi.ts:515-571`, `index.ts:2120-2241`) |

---

## 5. Incident Escalation Playbook (Repo Commands & Endpoints)

### Severity Triage & Escalation Chain
- **Hospitality Shift Operations SLA (`server/v4SlaEscalationStateMachine.ts:4-81`):** `PENDING` -> `-15m` `WARN_15M` (`NOTIFY_AGENCY`) -> `0m` `ESCALATED_L1` (`TRIGGER_STANDBY_DISPATCH`) -> `+15m` `ESCALATED_L2` (`PAGE_ADMIN_COMMAND`) -> `+30m` `BREACHED` (terminal; or `SATISFIED` on check-in).
- **Platform SEV-1 (5-min Ack):** Security / RLS bypass (`DB_ROLE_UNSAFE`), DLQ/ambiguous payout (`[SUBMISSION_UNKNOWN_QUARANTINED]`), QR gate check-in outage, or `14.4x` burn rate.

### Step-by-Step Runbook Using Exact Repo Endpoints & Scripts

1. **Correlate Request & Check Process Readiness:**
   - Capture failing `x-request-id` response header (`server/logger.ts:333-355`) and grep Pino JSON logs by `reqId` (never grep for raw phone/PAN/UTR — always masked).
   - Check container health & `app_runtime` identity (`deploy/staging/docker-compose.staging.yml:209-213`):
     ```bash
     psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -Atc "SELECT current_user, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user;"
     # Must return: app_runtime|f|f
     ```
2. **Quarantined Payout / Webhook Incident (`ALT-DLQ-01..03`, `ALT-WHK-01`):**
   - Inspect tenant outbox counters (`server/index.ts:2120-2241`):
     ```bash
     curl -sS -H "Authorization: Bearer $ADMIN_TOKEN" -H "X-Tenant-Id: $TENANT_UUID" http://127.0.0.1:4000/api/payouts/reconcile
     ```
   - Inspect dead-lettered notification/payout rows & UTR status (`server/waveJApi.ts:472-555`, `server/waveNApi.ts:515-571`):
     - `GET /api/v1/finance-reports/dead-letter-review`
     - `GET /api/v1/final-views/admin/utr-reconciliation`
     - `GET /api/v1/finance-reports/trial-balance` (`balanced: true`, `workerFeeZeroInvariant: true`)
   - **Rule:** NEVER reset `[SUBMISSION_UNKNOWN_QUARANTINED]` rows to `PENDING` blindly (`server/payoutWorker.ts:485-500`); reconcile against provider UTR first to prevent double disbursement.
3. **Shift SLA / QR Check-In Degradation (`POST /api/qr/verify`):**
   - Query live shift alerts (`GET /api/v1/pilot-ops/shift-alerts` in `server/pilotOpsApi.ts:853`) and client-side camera/network failures (`GET /api/wave-r/client-errors` in `server/waveRApi.ts:5-6`).
   - Verify no replay table lock contention on `qr_token_redemptions` (`server/index.ts:1595-1612`).
4. **Database Recovery / Verification Drill (`deploy/staging/restore-drill.sh`):**
   - Run full regression + shutdown/scrubber verification and non-destructive PG16 restore drill:
     ```bash
     npm test && npm run lint && npm run build
     npx tsx --test server/v4GracefulShutdown.test.ts server/v4PiiLogScrubber.test.ts server/v4SlaEscalationStateMachine.test.ts
     PGHOST=127.0.0.1 PGPORT=5432 PGUSER=postgres ./deploy/staging/restore-drill.sh /path/to/backup.dump.age /path/to/age.key
     ```
