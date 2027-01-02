# AtithiOps V4 — Disaster Recovery Tabletop Drill (docs/DISASTER_RECOVERY_TABLETOP_DRILL.md)

> **Drill Status:** **Status: NOT_EXECUTED**
> **Scope:** PostgreSQL 16.16 PITR (app_runtime, FORCE RLS), Durable Webhook Persistence (WEBHOOK_PERSISTENCE_FAILED / DURABLE_STORE_REQUIRED), Razorpay/RazorpayX Outage (AMBIGUOUS_OUTCOME quarantine), and SMS/Email/WhatsApp 503 PROVIDER_UNAVAILABLE Degradation
> **Environment Caveat:** Production cloud hosts, backup bucket URIs, and pager targets are marked **TBD_FROM_PROD_ENV**; business RTO/RPO approvals are marked **TBD_SIGN_OFF**. Note that in the current origin/main code snapshot, webhook persistence failure emits 503 DURABLE_STORE_REQUIRED / WEBHOOK_EVENT_RECORDING_FAILED (WEBHOOK_PERSISTENCE_FAILED maps to the V4 retry pipeline contract).

---

## 0. Drill Roles, Targets & Ground Rules

| Role | Assigned Owner | Primary Responsibility |
| --- | --- | --- |
| **Facilitator** | TBD_FROM_PROD_ENV | Injects scenario faults, tracks elapsed time, records Pass/Fail score |
| **Incident Commander (IC)** | TBD_FROM_PROD_ENV | Coordinates containment, maintenance mode, and stakeholder updates |
| **Database / Infra Lead** | TBD_FROM_PROD_ENV | Executes PG16 PITR restore, validates FORCE RLS and app_runtime ACLs |
| **Backend / Finance Ops Lead** | TBD_FROM_PROD_ENV | Triages webhook replay, payout_outbox quarantine, and notification_outbox |

- **Target RTO / RPO:** **TBD_SIGN_OFF** (proposed baseline: P0 RTO <= 60 min, PITR RPO <= 5 min WAL segment).
- **Zero-PII Rule:** All drill logs/tickets must strip raw 12-digit Aadhaar, PAN, bank account numbers, phone numbers, and secrets (server/logger.ts).

---

## 1. Scenario 1 — Primary PG16.16 Logical Corruption / Outage (PITR + FORCE RLS + app_runtime)

### Simulated Fault / Inject

- At T+00:00, a bad maintenance script run by migration_owner accidentally alters or corrupts active rows in atithi_product_v1.bookings (or primary PG16 node fails with storage corruption).
- /api/health transitions to **503** (status: "degraded", databaseConnected: false).

### Expected System Behavior

1. API refuses new writes cleanly (503 / readyz fails closed with DB_UNAVAILABLE or DB_TIMEOUT), emitting zero raw credentials or PG version strings (server/v4HealthReadinessGuard.ts).
2. app_runtime cannot mask or repair the disaster using TRUNCATE or DELETE because both privileges are revoked and rolsuper = false, rolbypassrls = false.
3. deploy/staging/restore-drill.sh / PITR restore preserves ACLs (--no-owner, **never** --no-acl), leaving all app_runtime grants and FORCE RLS policies intact.

### Operator Actions

1. **Freeze Mutating Traffic:** Enable MAINTENANCE_MODE=true (TBD_FROM_PROD_ENV ingress/LB gate) so no split-brain writes land during recovery.
2. **Identify Pre-Fault Target Timestamp / LSN:** Confirm exact recovery target just prior to the corrupt statement (TBD_FROM_PROD_ENV WAL archive / PG16 recovery_target_time).
3. **Execute Non-Destructive PITR / Staging Verification Restore:**
   
   - Restore backup + replay WAL up to target timestamp into recovery target (pg_basebackup + restore_command, TBD_FROM_PROD_ENV).
   - Run automated structural & security verification (modeled on deploy/staging/restore-drill.sh):
     
     - Confirm both atithi_v14 (>= 19 tables) and atithi_product_v1 (>= 12 tables) exist.
     - Confirm **0** tables have relrowsecurity = false or relforcerowsecurity = false.
     - Confirm app_runtime exists with rolsuper = false AND rolbypassrls = false, USAGE on both schemas, and EXECUTE on lookup_user_for_login(TEXT), lookup_cookie_session_by_digest(TEXT), and require_tenant_id().
4. **Promote & Re-Verify:** Point DATABASE_URL (app_runtime) to promoted PG16 primary, disable MAINTENANCE_MODE, confirm GET /api/health -> **200** (databaseConnected: true).

### Pass / Fail Criteria

---

## 2. Scenario 2 — WEBHOOK_PERSISTENCE_FAILED / DURABLE_STORE_REQUIRED Surge

### Simulated Fault / Inject

- At T+00:00, PG16 disk fills / read-only failover hits atithi_v14.webhook_events and atithi_product_v1.connector_webhook_events, causing POST /api/integrations/razorpay/payments/webhook and POST /api/webhooks/razorpay to fail durable persistence.

### Expected System Behavior

1. **Strict Fail-Closed (503):** Both webhook endpoints return HTTP **503** (WEBHOOK_PERSISTENCE_FAILED / DURABLE_STORE_REQUIRED) — production **never** falls back to ephemeral in-memory acceptance (REQUIRE_DURABLE_WEBHOOK_STORE=false is ignored in NODE_ENV=production).
2. Returning 503 instructs Razorpay / Meta WhatsApp to queue automated retries rather than silently dropping paid/settled events.
3. Error logs emitted by errorScrubberMiddleware (server/v4SecurityMiddlewareBundle.ts) scrub all HMAC secrets, tokens, and PII while preserving reqId and code.

### Operator Actions

1. **Acknowledge P0 Alert (ALT-WH-PERSIST):** Check /api/health and PG16 disk/IOPS/connection pool (pg_stat_activity for app_runtime).
2. **Mitigate Storage / DB Bottleneck:** Clear PG16 lock or expand volume/failover (TBD_FROM_PROD_ENV); confirm withTenantTx inserts succeed on test tenant probe.
3. **Verify Idempotent Catch-Up:** Monitor incoming Razorpay webhook redeliveries:
   
   - Duplicate eventId with identical payload_fingerprint returns DUPLICATE_IGNORED (server/webhooks.ts).
   - Mismatched payload_fingerprint fails closed with PAYLOAD_FINGERPRINT_MISMATCH (tampering signal).
   - For missed deliveries beyond Razorpay retry window, trigger controlled dashboard resend or HMAC-verified replay (per docs/RAZORPAY_TEST_MODE_DRY_RUN_PLAYBOOK.md).

### Pass / Fail Criteria

---

## 3. Scenario 3 — Razorpay / RazorpayX Outage & Mid-Dispatch Timeout

### Simulated Fault / Inject

- At T+00:00, upstream bank / RazorpayX payout gateway experiences elevated 5xx errors and > 5,000 ms timeouts during an active runPayoutDispatchCycle() batch (server/payoutWorker.ts).
- Simultaneously, a subset of workers file urgent pay-delay inquiries.

### Expected System Behavior

1. **Transient Errors -> Bounded Backoff:** Explicit retryable failures move DISPATCHING -> RETRY_WAIT (30s * 2^(attempts - 1), capped at 1h).
2. **Ambiguous Timeouts -> Immediate Quarantine (Zero Double Payout):** Any DISPATCH_TIMEOUT_5000MS, thrown adapter error, or AMBIGUOUS_OUTCOME quarantines the job directly to **DEAD_LETTER** with [SUBMISSION_UNKNOWN_QUARANTINED] in last_error.
3. **Lookup-Before-Redispatch:** Any reclaimed lease or attempts > 1 job must pass lookupPayoutStatus(job.idempotencyKey) before re-dispatching; if NOT_FOUND and !supportsProviderIdempotency, job quarantines to DEAD_LETTER.
4. **Invariants Hold Under Outage:** worker_fee_paise remains 0, no worker wallets are created, and PAYOUT_SLA_BREACH_MS (4h) latches slaBreachedAtMs permanently for late payouts.

### Operator Actions

1. **Halt Automated Retry Storms / Verify Adapter Gate:** Confirm RETRY_WAIT jobs respect backoff caps and no operator manually re-queues [SUBMISSION_UNKNOWN_QUARANTINED] jobs.
2. **Inspect Quarantined & SLA-Breached Outbox Rows:**
   
    code SQL
   ```
   SELECT id, idempotency_key, status, attempts, amount_paise::text, last_error, created_at
   FROM atithi_v14.payout_outbox
   WHERE status = 'DEAD_LETTER'
      OR (status <> 'SUCCEEDED' AND now() - created_at > interval '4 hours')
   ORDER BY created_at ASC;
   ```
3. **Reconcile with RazorpayX / Bank Portal Before Any Re-Issue:** Wait for provider recovery + status confirmation (PROCESSED with valid UTR vs FAILED/NOT_SUBMITTED at T+1 bank cut) per docs/WORKER_DBT_RECONCILIATION_AND_DISPUTE_SOP.md.
4. **Broadcast Zero-PII Worker Delay Notice:** Use masked/generic delay status communication; remind support never to charge fees or promise unverified UTRs.

### Pass / Fail Criteria

---

## 4. Scenario 4 — SMS / Email / WhatsApp 503 PROVIDER_UNAVAILABLE Degradation

### Simulated Fault / Inject

- At T+00:00, external DLT SMS / Meta WhatsApp Cloud / Email relay returns sustained failures or credential validation fails (SMS_PROVIDER_API_KEY / WHATSAPP_ACCESS_TOKEN revoked or upstream 5xx).

### Expected System Behavior

1. **Provider Rail Fails Closed (503 PROVIDER_UNAVAILABLE):** server/v4ExternalProviderGate.ts surfaces ready: false, error: 'PROVIDER_UNAVAILABLE' for SMS_WHATSAPP_OTP without crashing the Node process or leaking secret values.
2. **Durable Queue Preservation:** Outbound dispatch jobs remain in atithi_product_v1.notification_outbox (db/migrations/033_* lease/status state) with consent gates (dpdp_consents) still enforced.
3. **Core Operations Unblocked:**
   
   - Existing authenticated cookie sessions (__Host-ao_session), shift scheduling, QR check-in/out (including offline QR capability), and DBT payout outbox continue operating.
   - **Immediate SOS Acknowledgement (POST /api/v1/safety/sos/:id/ack)** stays 100% operational inside PG16 (server/safetySosApi.ts — never blocks on external messaging or MFA).

### Operator Actions

1. **Confirm Isolation of Failure:** Verify /api/health (200) and check external rail readiness state (503 PROVIDER_UNAVAILABLE isolated to messaging/OTP rail).
2. **Mitigate Auth / OTP Impact:** Direct logged-in users to active session workflows; if OTP login is impacted for external onboarding, issue operator advisory (TBD_FROM_PROD_ENV status page) while ADMIN TOTP MFA (server/adminMfa.ts) continues functioning offline via RFC-6238 authenticator apps + 128-bit recovery codes.
3. **Inspect notification_outbox Backlog & Drain Safely:**
   
    code SQL
   ```
   SELECT status, COUNT(*)::int AS cnt, MIN(created_at) AS oldest_queued
   FROM atithi_product_v1.notification_outbox
   GROUP BY 1
   ORDER BY 2 DESC;
   ```
4. **Recover Credentials / Provider & Verify Consent Check:** Rotate revoked WHATSAPP_* / SMS_* KMS credentials if auth error, confirm dpdp_consents purpose check before re-enabling queue drain, and verify zero stale-OTP/duplicate-blast floods.

### Pass / Fail Criteria

---

## 5. Pass / Fail Scoring Sheet (Status: NOT_EXECUTED)

| Metric / Scenario | Max Points | Score Achieved | Pass Threshold | Result (PASS / FAIL / NOT_EXECUTED) |
| --- | --- | --- | --- | --- |
| **Scenario 1:** PG16 PITR, FORCE RLS, app_runtime ACLs | 30 | TBD | >= 27 (0 RLS gaps = mandatory) | NOT_EXECUTED |
| **Scenario 2:** WEBHOOK_PERSISTENCE_FAILED / 503 fail-closed & replay | 25 | TBD | 25 (0 silent drops / 0 double credits) | NOT_EXECUTED |
| **Scenario 3:** Razorpay outage & [SUBMISSION_UNKNOWN_QUARANTINED] | 25 | TBD | 25 (0 double payouts / ₹0 fee) | NOT_EXECUTED |
| **Scenario 4:** SMS/Email/WA 503 PROVIDER_UNAVAILABLE graceful degradation | 20 | TBD | >= 18 (SOS + core flows unblocked) | NOT_EXECUTED |
| **Total Drill Score** | **100** | **TBD** | **>= 90 AND all mandatory gates passed** | **Status: NOT_EXECUTED** |

### Formal Drill Sign-Off

- **Execution Date (IST):** TBD_FROM_PROD_ENV
- **Overall Status:** **Status: NOT_EXECUTED**
- **Facilitator / IC / DBA / Finance Ops Sign-Off:** TBD_FROM_PROD_ENV (TBD_SIGN_OFF on measured RTO/RPO vs targets)
