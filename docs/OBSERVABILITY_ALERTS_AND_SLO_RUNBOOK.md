# AtithiOps V4 — Observability, Alerts & SLO Runbook (docs/OBSERVABILITY_ALERTS_AND_SLO_RUNBOOK.md)

> **Runtime Architecture:** Node.js HTTP/Express API + PostgreSQL 16.16 (app_runtime least-privilege pool, FORCE RLS) + pino structured redacting logger
> **Verified Health Surface (server/index.ts, server/v4HealthReadinessGuard.ts):** GET /api/health (live in server/index.ts, returns { status, service, paymentMode, webhookSecretConfigured, dbMode, databaseConnected, dbHealth } with 200/503) + fail-closed probe guard (/livez, /readyz, /startupz checking DRAINING, SECRET_MISSING, MEMORY_PRESSURE, DB_TIMEOUT, DB_UNAVAILABLE, MIGRATION_BEHIND)
> **Workspace Snapshot Caveat:** The 9/9 MOUNTED_V1 router slice registry and WEBHOOK_PERSISTENCE_FAILED failure code referenced for V4 rollout target audit/v4-isolated-slices; in the current origin/main snapshot, server/index.ts mounts all wave/domain handlers directly and emits DURABLE_STORE_REQUIRED (503) / WEBHOOK_CHALLENGE_FAILED (403) on webhook failures. Both are covered below; external Prometheus/PagerDuty/Loki endpoints are marked **TBD_FROM_PROD_ENV** and final SLA/SLO commitments **TBD_SIGN_OFF**.

---

## 1. Golden-Signal SLO Targets (TBD_SIGN_OFF)

All numeric external availability and tail-latency SLOs require formal product/business sign-off (**TBD_SIGN_OFF**). Internal engine timeouts and fail-closed thresholds already enforced in code are listed alongside proposed SLO targets.

| Golden Signal | Scope / Endpoint Group | Proposed SLO Target | Error Budget / Window | Verified Code Guardrails |
| --- | --- | --- | --- | --- |
| **Availability** | Core API & Auth (/api/health, /api/v1/auth/*, 4-role product APIs) | **>= 99.9%** (TBD_SIGN_OFF) | ~43.2 min / 30d (TBD_SIGN_OFF) | /readyz fails closed (503) on drain, SECRET_MISSING, DB_TIMEOUT, MIGRATION_BEHIND (server/v4HealthReadinessGuard.ts) |
| **Latency (Reads)** | Tenant-scoped GET list/detail endpoints (withTenantTx + keyset pagination) | **p95 <= 250 ms**, **p99 <= 800 ms** (TBD_SIGN_OFF) | Rolling 30d (TBD_SIGN_OFF) | DEFAULT_QUERY_TIMEOUT_MS = 3_000 ms, DEFAULT_DB_PING_TIMEOUT_MS = 1_500 ms (server/db.ts, server/v4HealthReadinessGuard.ts) |
| **Latency (Mutations & Webhooks)** | Check-in/out, approvals, Razorpay/WhatsApp webhooks | **p95 <= 500 ms**, **p99 <= 1,500 ms** (TBD_SIGN_OFF) | Rolling 30d (TBD_SIGN_OFF) | DEFAULT_DISPATCH_TIMEOUT_MS = 5_000 ms, DEFAULT_LOOKUP_TIMEOUT_MS = 5_000 ms (server/payoutWorker.ts) |
| **Traffic / Rate Protection** | Per-bucket & global API ingress | **Zero unthrottled bursts past cap** (TBD_SIGN_OFF) | Continuous | Sliding window: 60 req / 60s per bucket, 2,000 req / 60s global (429 RATE_LIMITED, server/v4SecurityMiddlewareBundle.ts) |
| **Errors (Server 5xx)** | Unhandled 5xx across mounted API routers | **< 0.1%** of valid requests (TBD_SIGN_OFF) | Excluding intentional 503 maintenance/unconfigured gates | Every request logged with reqId (X-Request-Id), method, route (normalized), statusCode, durationMs (server/index.ts) |
| **Saturation (Memory & DB Pool)** | Node heap/RSS & pg pool (max: 10 default per replica) | **Heap < 80%** of limit, **0** pool exhaustion errors (TBD_SIGN_OFF) | Continuous | /readyz trips MEMORY_PRESSURE at 1024 MiB heap / 1536 MiB RSS / 0.92 heap ratio (server/v4HealthReadinessGuard.ts) |
| **Domain Financial SLO** | Approved worker DBT outbox (atithi_v14.payout_outbox) | **>= 99.5% settled < 4h** (TBD_SIGN_OFF) | Per IST payout day | PAYOUT_SLA_BREACH_MS = 4 * 60 * 60 * 1000 (4h) permanently latches slaBreachedAtMs (src/domain/payoutOutbox.ts) |

---

## 2. Exact P0 / P1 Alert Rules

Metrics/log queries assume structured JSON logs emitted by server/index.ts (msg: "http_request", statusCode, route, durationMs, reqId) and server/v4SecurityMiddlewareBundle.ts (event: "UNHANDLED_ROUTE_ERROR", code, status). Wire exact PromQL/LogQL pipelines in **TBD_FROM_PROD_ENV**.

| Alert ID | Severity | Condition / Signal | Trigger Threshold & Window | Immediate Meaning & Blast Radius |
| --- | --- | --- | --- | --- |
| **ALT-5XX-CRIT** | **P0** | HTTP 5xx ratio (statusCode >= 500) across non-maintenance traffic OR /api/health returning 503 (status: "degraded", databaseConnected: false) | **> 2% for 3 min** OR **2 consecutive /api/health 503 probes** (TBD_SIGN_OFF) | Active outage, DB down, DB_ROLE_UNSAFE (503 if rolsuper/rolbypassrls misconfigured), or unhandled router crash across 9/9 slices. |
| **ALT-5XX-WARN** | **P1** | Elevated 5xx rate on a single route group (route label) | **> 0.5% for 10 min** (TBD_SIGN_OFF) | Localized regression or downstream dependency degradation. |
| **ALT-DB-POOL** | **P0** | [pg-pool] idle client error log surge OR DB_TIMEOUT / 55P03 / 57014 (statement_timeout 3_000 ms) / connectionTimeoutMillis (5_000 ms) spikes | **>= 5 pool/timeout errors in 2 min** OR **p95 durationMs > 2,500 ms for 5 min** (TBD_SIGN_OFF) | pg pool exhaustion (max: 10 per replica in server/db.ts), lock contention, or PG16 saturation blocking withTenantTx. |
| **ALT-WH-PERSIST** | **P0** | WEBHOOK_PERSISTENCE_FAILED (target V4) OR 503 DURABLE_STORE_REQUIRED / WEBHOOK_EVENT_RECORDING_FAILED on /api/webhooks/* or /api/integrations/* | **>= 1 occurrence in production** (P0) or **>= 3 in 5 min** (TBD_SIGN_OFF) | Incoming Razorpay/WhatsApp webhooks cannot persist durably to PG16 (atithi_v14.webhook_events / provider_webhook_events); payment/DBT reconciliation stalled. |
| **ALT-DBT-QUARANTINE** | **P0** | payout_outbox transitions to DEAD_LETTER containing [SUBMISSION_UNKNOWN_QUARANTINED] (AMBIGUOUS_OUTCOME, DISPATCH_TIMEOUT_5000MS, INVALID_PROVIDER_UTR_ON_SUCCEEDED, or PRE_DISPATCH_LOOKUP_*) | **>= 1 quarantined job** (AMBIGUOUS_OUTCOME) | **Fail-closed double-payout freeze:** provider submission state unknown. Worker payout blocked until bank/provider lookup confirms non-settlement (T+1). |
| **ALT-DBT-SLA** | **P1** | payout_outbox jobs still in PENDING / RETRY_WAIT / **PENDING_RECONCILIATION** with now() - created_at > interval '4 hours' OR DEAD_LETTER from permanent bounce. `PENDING_RECONCILIATION` rows are the ones `server/payoutWorker.ts` parks with `last_error` containing **`[PROVIDER_PENDING_RECONCILIATION]`** (`PRE_DISPATCH_LOOKUP_PENDING`, post-dispatch `lookup=PENDING`, and **`DUPLICATE_PROVIDER_UTR_PENDING_RECONCILIATION`** from the `uq_payout_outbox_norm_utr` 23505 guard). They are deliberately non-terminal per `db/migrations/034e_payout_outbox_pending_reconciliation.sql` (so `server/webhooks.ts` can still settle them and `claimNextPayoutBatch` never re-dispatches them) - which means **no other alert fires while one sits unresolved**, and this row is the only signal. | **>= 1 row > 4h** (PAYOUT_SLA_BREACH_MS); a `PENDING_RECONCILIATION` breach is escalated to the on-call payments owner, never auto-closed | Worker bank DBT delayed past 4-hour anti-delay guarantee. For a `PENDING_RECONCILIATION` row the provider may already have moved the money: resolve it with the real `payout.processed` webhook or an authorized manual reconciliation correction. Do NOT hand-set SUCCEEDED/DEAD_LETTER - `atithi_v14.guard_payout_outbox_update` (`db/migrations/001_atithi_v14.sql:689`) freezes terminal rows except `last_error`. |
| **ALT-AUTH-CSRF-STEPUP** | **P1** (P0 if ADMIN) | Burst of 403 with code in (CSRF_INVALID, ORIGIN_FORBIDDEN, MFA_STEP_UP_REQUIRED, STEP_UP_INTENT_MISMATCH, STEP_UP_INVALID, STEP_UP_EPOCH_MISMATCH) OR 423 MFA_LOCKED (5 failed TOTP attempts -> 15m lock) | **>= 10 events in 5 min** per IP/tenant, OR **>= 3 ADMIN MFA_LOCKED / STEP_UP_* failures in 5 min** (TBD_SIGN_OFF) | Active CSRF/cross-origin attack attempt, stale client build sending mismatched bodyDigest, or credential/TOTP brute force against ADMIN controls. |

---

## 3. Log Scrubbing Rules (Zero PII, Aadhaar, PAN, Tokens, or Secrets)

AtithiOps V4 enforces multi-layer log & audit sanitization in **server/logger.ts**, **server/v4SecurityMiddlewareBundle.ts**, **server/v4PrivacyPiiShield.ts**, and **server/waveUApi.ts**. **Never bypass createLogger() / redactDeep() with raw console.log(req) or JSON.stringify(err)!**

### Mandatory Redacted Fields & Patterns (Verified)

| Category | Verified Enforcement (server/logger.ts & server/v4PrivacyPiiShield.ts) | Never Logged / Output |
| --- | --- | --- |
| **Auth Tokens, Cookies & Secrets** | REDACT_PATHS + SENSITIVE_KEY_REGEX + COOKIE_HEADER_PATTERN + BEARER_PATTERN + BASIC_AUTH_PATTERN + PROVIDER_KEY_PATTERN | __Host-ao_session, Authorization: Bearer ..., Set-Cookie, X-CSRF-Token, X-MFA-Step-Up, INTERNAL_API_TOKEN, SESSION_SECRET, PRODUCT_SESSION_SECRET, ADMIN_MFA_ENC_KEY, SERVER_KYC_PEPPER, rzp_test_* / rzp_live_* / sk_test_* / sk_live_*. |
| **Aadhaar & Government IDs** | AADHAAR_VALUE_PATTERN, REDACT_PATHS (aadhaar, *.aadhaar), SENSITIVE_PAN_REGEX + PAN_VALUE_PATTERN, scrubAdminReason() | Any 12-digit Aadhaar (\d{4}[ ]?\d{4}[ ]?\d{4}), 10-char PAN ([A-Z]{5}\d{4}[A-Z]), Voter ID. Only AADHAAR_LAST4 / HMAC digests exist downstream. |
| **Bank & Contact PII** | REDACT_PATHS (phone, mobile, bankAccount, otp), INDIAN_PHONE_PATTERN, redactPii() | Full bank account numbers, +91/10-digit Indian mobile numbers, raw emails, OTPs/PINs, UPI handles (*@upi), exact lat, lng GPS pairs. |
| **Encoded / Nested Payloads** | redactEmbeddedJson() (MAX_JSON_REDACT_DEPTH = 3), UNICODE_ESCAPE_PATTERN, MULTI_LAYER_ESCAPED_QUOTE_PATTERN | Embedded JSON strings inside error messages and obfuscated/unicode-escaped payloads collapse to [REDACTED_ENCODED_PAYLOAD]. |
| **Health & Probe Responses** | server/v4HealthReadinessGuard.ts | Zero stack traces, zero DB hostnames/ports/CSNs, zero PG/Node versions, zero env values (Cache-Control: no-store, X-Content-Type-Options: nosniff). |

### Forbidden Logging Anti-Patterns (Fail Code Review / CI)

1. Logging raw req.headers, req.body, or full URL query strings (use normalizeRouteLabel(url) + reqId as in server/index.ts).
2. Printing raw DB connection errors (use safeCode extraction as in server/db.ts:66-74: [pg-pool] idle client error code=${safeCode}).
3. Emitting raw count/cohortSize for cohorts < 5 in analytics logs/responses (applyM3BandSuppression in server/v4PrivacyPiiShield.ts enforces M3 k>=5 band-only output).

---

## 4. On-Call Triage Checklist

Follow this exact sequence when any **P0/P1** alert pages (TBD_FROM_PROD_ENV pager rotation). Keep all ticket notes **zero-PII** (log reqId, tenant_id UUID, payout_id UUID, route, and error code only).

### Step 1 — Verify Blast Radius & Health (0–5 min)

### Step 2 — Route Alert by Class (5–15 min)

- **If ALT-5XX-CRIT / ALT-DB-POOL:**
  
  - Filter structured logs by reqId / statusCode >= 500 / [pg-pool] idle client error code=*.
  - Run read-only PG16 lock/connection check (migration_owner / read-only ops role):
    
     code SQL
    ```
    SELECT state, wait_event_type, wait_event, COUNT(*)::int AS conns
    FROM pg_stat_activity
    WHERE usename = 'app_runtime'
    GROUP BY 1, 2, 3
    ORDER BY 4 DESC;
    ```
  - If blocked by DDL or runaway query, terminate blocking backend (pg_terminate_backend — TBD_FROM_PROD_ENV DBA escalation) and confirm p95 durationMs recovers < 250 ms.
- **If ALT-WH-PERSIST (WEBHOOK_PERSISTENCE_FAILED / DURABLE_STORE_REQUIRED):**
  
  - Confirm DATABASE_URL is active (production never allows in-memory webhook fallback) and check atithi_v14.webhook_events / atithi_product_v1.connector_webhook_events insert health + PG disk/WAL space.
  - Note: Razorpay/Meta will retry on 503; once DB persistence recovers, inspect missed deliveries in vendor dashboard (TBD_FROM_PROD_ENV).
- **If ALT-DBT-QUARANTINE (AMBIGUOUS_OUTCOME / [SUBMISSION_UNKNOWN_QUARANTINED]):**
  
  - **STOP — DO NOT RE-RUN OR CREATE A NEW PAYOUT.** Quarantine protects against double payout.
  - Pull id, idempotency_key, amount_paise, last_dispatched_at, last_error from atithi_v14.payout_outbox (status = 'DEAD_LETTER') and execute the provider lookup reconciliation procedure in docs/WORKER_DBT_RECONCILIATION_AND_DISPUTE_SOP.md.
- **If ALT-AUTH-CSRF-STEPUP (403 CSRF_INVALID / ORIGIN_FORBIDDEN / MFA_STEP_UP_* / 423 MFA_LOCKED):**
  
  - Check whether a single tenant_id / IP is firing bursts (WAF/rate-limit block, TBD_FROM_PROD_ENV) vs a fresh frontend deploy mismatching ALLOWED_ORIGINS / bodyDigest (STEP_UP_INTENT_MISMATCH).
  - If unauthorized ADMIN probing or MFA_LOCKED is confirmed, follow docs/DPDP_INCIDENT_AND_DATA_BREACH_PLAYBOOK.md Phase 2B to revoke active ADMIN sessions immediately.

### Step 3 — Resolve, Verify & Hand Off (<= 30 min)

---

## 5. Unverified Environment & Business Sign-Off Placeholders

| Item | Status | Owner |
| --- | --- | --- |
| Final numeric SLO percentages, error budgets, & alert thresholds | TBD_SIGN_OFF | Engineering + Product + Finance Lead |
| Prometheus / Alertmanager / Loki / Grafana / PagerDuty rule URIs & channels | TBD_FROM_PROD_ENV | SRE / Platform Ops |
| Production WAF / Load Balancer rate-limit & drain timeout settings | TBD_FROM_PROD_ENV | Infrastructure / SRE |
| Verification of 9/9 MOUNTED_V1 router slice metrics & WEBHOOK_PERSISTENCE_FAILED code on audit/v4-isolated-slices | UNVERIFIED_IN_ORIGIN_MAIN | Release Engineering |
