> **⚠️ STALE BASELINE CAVEAT (origin/main `5e29188`):** Generated read-only from Google AI Studio `/apps/`, which reads stale `origin/main` (`5e29188`), NOT active integration branch `audit/v4-isolated-slices`. Treat line numbers, file paths, and findings as blueprint/reference checklists to verify against `audit/v4-isolated-slices` before editing code. External sign-offs and runtime checks remain `PENDING_PROVISION` / `UNVERIFIED`.

# AtithiOps V4 — Incident Response & On-Call Runbook

> **BRANCH & SNAPSHOT CAVEAT:** This read-only audit inspects workspace snapshot `origin/main` (`5e29188`), **NOT** `audit/v4-isolated-slices`. Every schema, table, column, endpoint, error code, and configuration key referenced below is grounded in `origin/main` (`5e29188`) only. No application source code was modified and no runtime commands or live database queries were executed during this audit.

---

## 1. Incident Severity Matrix (`SEV1` – `SEV4`)

| Severity | Impact Scope | Acknowledge / Page SLA | Stakeholder Update Cadence | Target Containment / Mitigation | AtithiOps V4 Flow Triggers (Verified on `origin/main` `5e29188`) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **SEV1 — Critical** | Cross-tenant data exposure, active financial double-credit, ledger integrity violation, or complete production outage | **5 min** (Immediate page to IC + Security/Finance Lead) | Every **15 min** | **<= 30 min** containment | **1. Tenant RLS Leak:** `app_runtime` returning `rolsuper = true` or `rolbypassrls = true` (`503 DB_ROLE_UNSAFE` in `server/attendanceCoverageApi.ts` / `server/v4DbSecurityGuards.ts`), missing `relrowsecurity` or `relforcerowsecurity` on `atithi_v14.*` / `atithi_product_v1.*`, or unguarded `SECURITY DEFINER` leak.<br>**2. DBT Double-Credit / Ledger Drift:** Duplicate disbursement or UTR collision (`uq_payout_outbox_norm_utr`), `missing_utr_count > 0`, `netDisbursedPaise < 0`, unreversed discrepancy across `atithi_v14.payout_outbox`, `atithi_v14.payout_reversals`, `atithi_product_v1.worker_payout_trackers`, or `atithi_v14.journal_entries`/`journal_lines`. (Platform invariant: **Rs. 0 worker fee**; zero worker wallets.) |
| **SEV2 — High** | Single regulated rail down, DBT payout halt, admin lockout/session revocation storm, or webhook persistence outage | **15 min** | Every **30 min** | **<= 2 hours** | **1. DBT Payout Hold / Stale Leases:** `RazorpayXSandboxAdapter.isDispatchEnabled()` disabled (`PROVIDER_DISPATCH_DISABLED`), `RAZORPAYX_*` credentials failing format gate (`503 PROVIDER_UNAVAILABLE` in `server/v4ExternalProviderGate.ts`), surge in `[SUBMISSION_UNKNOWN_QUARANTINED]` (`DEAD_LETTER`) or stale `DISPATCHING` leases (`lease_expires_at < now()`).<br>**2. Auth / MFA Lockout:** Mass `ADMIN` lockout (`423 MFA_LOCKED`, 5 failures -> 15 min in `server/adminMfa.ts`), `ADMIN_MFA_ENC_KEY` mismatch, `cookie_sessions` idle/absolute/revocation storm (`IDLE_TIMEOUT` 15m/30m, `ABSOLUTE_EXPIRED` 8h in `023_v14_83_wave_v4_08a1_cookie_sessions.sql`), or `AUDIENCE_MISMATCH` (`401`).<br>**3. Webhook Outage:** `/api/webhooks/razorpay`, `/api/integrations/razorpay/payments/webhook`, or `/api/integrations/whatsapp/webhook` returning `503 WEBHOOK_SECRET_NOT_CONFIGURED` / `503 DURABLE_STORE_REQUIRED` / `401 INVALID_WEBHOOK_SIGNATURE` / `403 UNMAPPED_WEBHOOK_ACCOUNT` / `409 PAYLOAD_FINGERPRINT_MISMATCH`, or `atithi_product_v1.provider_webhook_attempts` / `notification_outbox` stuck in `RETRY_WAIT` / `UNKNOWN_OUTCOME` / `DEAD_LETTER`. |
| **SEV3 — Medium** | Localized workflow failure with workaround (venue QR sync conflicts, single-tenant attendance/reconciliation drift) | **30 min** (Business hours / Pilot window) | Every **2 hours** | **<= 8 hours** | **1. QR Offline Sync Conflict:** `src/domain/offlineActionQueue.ts` entries stuck in `AMBIGUOUS_USED` or `FAILED_EXPIRED`, or server rejecting sync with `409 QR_ALREADY_USED`, `409 DUPLICATE_ATTENDANCE_EVENT`, `409 INVALID_CLOCK_SEQUENCE`, `409 ASSIGNMENT_NOT_ACCEPTED`, `409 BOOKING_TERMINAL` (`server/productPgRepository.ts`), `409 REPLAY_DETECTED` (`atithi_v14.qr_token_redemptions`), or `401 INVALID_QR_TOKEN` after 15-min `v3` TTL expiry.<br>**2. Reconciliation Drift:** `finance_shift_closes` failing `approved_headcount <= verified_completed_count` or `evidenceVerified = false` (`server/attendanceCoverageApi.ts`). |
| **SEV4 — Low** | Single-user operational issue, staging restore-drill warning, or non-blocking telemetry anomaly | **4 business hours** | Daily summary | Next business day | Isolated single-admin TOTP recovery-code usage (`state = 'RECOVERY'`), single-device `v3` QR TTL expiry at a basement gate, or staging `deploy/staging/restore-drill.sh` alert. |

---

## 2. Incident Playbooks (Containment, Read-Only SQL, Rollback & Mitigation)

### Ground Rules for All Forensic SQL Queries
1. **Strict Read-Only Mode:** Every diagnostic query below MUST start inside `BEGIN READ ONLY;`.
2. **Respect Least-Privilege & RLS:** Never run ad-hoc forensic reads as `postgres` unless auditing `pg_catalog` / RLS posture in **Playbook C**. Tenant queries MUST execute as `app_runtime` with `SELECT set_config('app.tenant_id', '<TENANT_UUID>', true);` (per `server/db.ts:84-115` and `require_tenant_id()`).
3. **Zero PII / Zero Secret Dumping:** Never paste `encrypted_seed`, `password_hash`, `token_hash`, `session_digest`, Aadhaar/PAN/bank account numbers, or raw webhook signatures into incident tickets or logs (`server/logger.ts` redacts these paths automatically).

---

### Playbook A — DBT Payout Hold / Suspected Double-Credit (`SEV1` / `SEV2`)

**Scope:** `server/payoutWorker.ts`, `server/pgRepositories.ts`, `server/webhooks.ts`, `atithi_v14.payout_outbox`, `atithi_v14.payout_reversals`, `atithi_v14.journal_entries`, `atithi_product_v1.worker_payout_trackers`, `atithi_product_v1.finance_shift_closes`.

#### Step-by-Step Containment
1. **Halt New Dispatch Claims Immediately:**
   - Stop any external payout dispatch scheduler/cron calling `runPayoutDispatchCycle()` or `POST /api/payouts/claim`.
   - Confirm fail-closed rail posture: in `origin/main` (`5e29188`), `RazorpayXSandboxAdapter.isDispatchEnabled()` (`server/payoutWorker.ts:68-71`) returns `false` (`PROVIDER_DISPATCH_DISABLED`), and `evaluateExternalProviderRail('RAZORPAYX_DBT')` (`server/v4ExternalProviderGate.ts:110-131`) fails closed with `503 PROVIDER_UNAVAILABLE` if `RAZORPAYX_KEY_ID`, `RAZORPAYX_KEY_SECRET`, or `RAZORPAYX_ACCOUNT_NUMBER` are unset/malformed.
2. **Capture Authoritative Reconciliation Snapshot:**
   - Call `GET /api/payouts/reconcile` (`server/index.ts:2222-2367`) with an `ADMIN`/`SYSTEM` bearer token (`aud: 'engine-v1'`). Record `staleLeaseCount`, `missingUtrCount`, `ambiguousOutcomeCount`, `deadLetterCount`, `unmatchedWebhookCount`, `totalSucceededPaise`, `reversalOutstandingPaise`, `netDisbursedPaise`, and `fullySettled`.
3. **Preserve Append-Only Evidence:**
   - Remember terminal `SUCCEEDED` and `DEAD_LETTER` rows in `atithi_v14.payout_outbox` cannot be deleted or overwritten (`trg_payout_outbox_immutable` / `trg_payout_outbox_no_delete_terminal` in `db/migrations/001_atithi_v14.sql:659-725`), and `atithi_v14.payout_reversals` is strictly append-only (`003_v14_26_reversals.sql:60-74`).

#### Forensic Read-Only SQL Queries
```sql
-- Query A1: Tenant Payout Outbox State, Quarantined Ambiguities & Stale Leases
BEGIN READ ONLY;
SET LOCAL ROLE app_runtime;
SELECT set_config('app.tenant_id', '<TENANT_UUID>', true);

SELECT
  status,
  COUNT(*) AS row_count,
  COALESCE(SUM(amount_paise), 0) AS sum_paise,
  COUNT(*) FILTER (
    WHERE status = 'DISPATCHING'
      AND COALESCE(lease_expires_at, next_attempt_at) < now()
  ) AS stale_leases,
  COUNT(*) FILTER (
    WHERE last_error LIKE '%[SUBMISSION_UNKNOWN_QUARANTINED]%'
  ) AS quarantined_unknown_count,
  COUNT(*) FILTER (
    WHERE status = 'SUCCEEDED'
      AND (provider_utr IS NULL OR btrim(provider_utr) = '')
  ) AS missing_utr_count
FROM atithi_v14.payout_outbox
WHERE tenant_id = '<TENANT_UUID>'::uuid
GROUP BY status
ORDER BY status;
COMMIT;
```

```sql
-- Query A2: Inspect Quarantined / Held Rows & Cross-Check Append-Only Reversals (No PII)
BEGIN READ ONLY;
SET LOCAL ROLE app_runtime;
SELECT set_config('app.tenant_id', '<TENANT_UUID>', true);

SELECT
  po.id AS payout_id,
  po.idempotency_key,
  po.channel,
  po.amount_paise,
  po.status,
  po.attempts,
  po.max_attempts,
  po.claim_generation,
  po.provider_utr,
  left(COALESCE(po.last_error, ''), 120) AS last_error_prefix,
  po.last_dispatched_at,
  po.settled_at,
  po.lease_expires_at,
  pr.id AS reversal_id,
  pr.amount_paise AS reversed_paise,
  pr.reason AS reversal_reason
FROM atithi_v14.payout_outbox po
LEFT JOIN atithi_v14.payout_reversals pr
  ON pr.tenant_id = po.tenant_id AND pr.payout_id = po.id
WHERE po.tenant_id = '<TENANT_UUID>'::uuid
  AND (
    po.status IN ('DISPATCHING', 'RETRY_WAIT', 'DEAD_LETTER')
    OR po.last_error LIKE '%[SUBMISSION_UNKNOWN_QUARANTINED]%'
    OR pr.id IS NOT NULL
  )
ORDER BY po.created_at DESC
LIMIT 100;
COMMIT;
```

```sql
-- Query A3: Double-Credit Check — Duplicate Idempotency/UTR Signals & Journal Entry Balance
BEGIN READ ONLY;
SET LOCAL ROLE app_runtime;
SELECT set_config('app.tenant_id', '<TENANT_UUID>', true);

SELECT
  je.id AS journal_entry_id,
  je.event_type,
  je.idempotency_key,
  je.booking_id,
  je.reverses_id,
  SUM(CASE WHEN jl.direction = 'DEBIT' THEN jl.amount_paise ELSE 0 END) AS total_debit_paise,
  SUM(CASE WHEN jl.direction = 'CREDIT' THEN jl.amount_paise ELSE 0 END) AS total_credit_paise,
  je.recorded_at
FROM atithi_v14.journal_entries je
JOIN atithi_v14.journal_lines jl
  ON jl.tenant_id = je.tenant_id AND jl.entry_id = je.id
WHERE je.tenant_id = '<TENANT_UUID>'::uuid
  AND je.event_type IN ('WORKER_PAYOUT', 'RECOVERY_REVERSAL', 'DISPUTE_HOLD')
GROUP BY je.id, je.event_type, je.idempotency_key, je.booking_id, je.reverses_id, je.recorded_at
HAVING SUM(CASE WHEN jl.direction = 'DEBIT' THEN jl.amount_paise ELSE -jl.amount_paise END) <> 0
    OR je.event_type IN ('WORKER_PAYOUT', 'RECOVERY_REVERSAL')
ORDER BY je.recorded_at DESC
LIMIT 100;
COMMIT;
```

```sql
-- Query A4: Product Worker Payout Trackers vs Finance Shift Closes (Zero Worker Fee Invariant)
BEGIN READ ONLY;
SET LOCAL ROLE app_runtime;
SELECT set_config('app.tenant_id', '<TENANT_UUID>', true);

SELECT
  wpt.booking_id,
  wpt.worker_id,
  wpt.payout_status,
  wpt.fee_paise,
  wpt.gross_paise,
  wpt.net_paise,
  wpt.utr_masked,
  fsc.status AS shift_close_status,
  fsc.approved_headcount,
  fsc.verified_completed_count,
  fsc.updated_at
FROM atithi_product_v1.worker_payout_trackers wpt
LEFT JOIN atithi_product_v1.finance_shift_closes fsc
  ON fsc.tenant_id = wpt.tenant_id AND fsc.booking_id = wpt.booking_id
WHERE wpt.tenant_id = '<TENANT_UUID>'::uuid
  AND (wpt.fee_paise <> 0 OR wpt.payout_status IN ('QUEUED', 'HOLD', 'REVERSED'))
ORDER BY wpt.updated_at DESC
LIMIT 100;
COMMIT;
```

#### Rollback & Mitigation
1. **Never Auto-Retry `[SUBMISSION_UNKNOWN_QUARANTINED]` Blindly:** Because `payoutWorker.ts:390-399,431-523` moves ambiguous timeouts/errors without `supportsProviderIdempotency === true` directly to `DEAD_LETTER`, Finance Ops must first reconcile the `idempotency_key` in the RazorpayX dashboard/bank statement before manual re-issuance.
2. **Reclaim Stale Leases Safely:** Once provider outage is cleared, call `POST /api/payouts/claim` with `{ "limit": 50, "reclaimExpired": true }` (`server/index.ts:2428-2442`), which respects `attempts >= max_attempts` (`DEAD_LETTER` transition) and preserves `claim_generation` fencing.
3. **Correcting a Confirmed Overpayment / Double-Credit:** Because `journal_entries`/`journal_lines` have `deny_mutation()` and `guard_journal_line_same_tx()` (`001_atithi_v14.sql:504-531`), append a balanced `RECOVERY_REVERSAL` journal entry referencing `reverses_id` and record provider reversal in `atithi_v14.payout_reversals` via webhook reconciliation or authorized correction workflow.
4. **Verify Clear:** Re-run `GET /api/payouts/reconcile` and confirm `outboxConsistent = true`, `staleLeaseCount = 0`, and `missingUtrCount = 0`.

---

### Playbook B — Auth / MFA Lockout & Session Storm (`SEV2`)

**Scope:** `server/adminMfa.ts`, `server/cookieSession.ts`, `server/productApi.ts`, `023_v14_83_wave_v4_08a1_cookie_sessions.sql`, `024_v4_08a3_mfa_step_up.sql`, `033_v4_08s5_s6_security_provider_pipeline.sql`.

#### Step-by-Step Containment
1. **Classify Failure Mode:**
   - `423 MFA_LOCKED`: 5 consecutive failed TOTP attempts (`MFA_MAX_FAILED_ATTEMPTS = 5`, `MFA_LOCKOUT_SEC = 900` = 15 min).
   - `503 ADMIN_MFA_KEY_REQUIRED` / decrypt failure: `ADMIN_MFA_ENC_KEY` missing or rotated without matching `key_version`.
   - `401 AUTH_REQUIRED` / `401 SESSION_REVOKED`: `cookie_sessions` idle timeout (`900s` for `ADMIN`, `1800s` for `BUYER`/`AGENCY`/`WORKER`), `8h` absolute cap (`28800s`), or mass revocation (`ROLE_CHANGED`, `REVOKED`), OR `SESSION_SECRET` / `PRODUCT_SESSION_SECRET` mismatch across containers.
   - `401 AUDIENCE_MISMATCH`: Caller using a `product-v1` cookie/token on `engine-v1` payout endpoints or vice versa (`server/index.ts:539-566,907-922`).
2. **Verify NTP / Clock Skew:** RFC-6238 TOTP (`verifyTotpCode` in `server/adminMfa.ts:358-398`) permits only `+/- 1` 30-second window step (`TOTP_WINDOW_STEPS = 1`) and strictly rejects reused steps (`REPLAY`). Host clock drift > 30s locks out all admins.
3. **Never Bypass Fail-Closed Guards:** Do NOT disable `enforceAdminMfaStepUp` or strip `__Host-ao_session` / Origin / CSRF checks in production.

#### Forensic Read-Only SQL Queries
```sql
-- Query B1: Inspect Admin MFA Lockouts, Failed Attempts & Epochs (NEVER select encrypted_seed)
BEGIN READ ONLY;
SET LOCAL ROLE app_runtime;
SELECT set_config('app.tenant_id', '<TENANT_UUID>', true);

SELECT
  m.user_id,
  u.role,
  u.active AS user_active,
  m.key_version,
  m.epoch,
  m.enabled_at,
  m.failed_attempts,
  m.locked_until,
  (m.locked_until IS NOT NULL AND m.locked_until > now()) AS is_currently_locked,
  m.enrollment_expires_at,
  COUNT(rc.id) FILTER (WHERE rc.used_at IS NULL AND rc.epoch = m.epoch) AS unused_recovery_codes
FROM atithi_product_v1.admin_mfa m
JOIN atithi_product_v1.users u
  ON u.tenant_id = m.tenant_id AND u.id = m.user_id
LEFT JOIN atithi_product_v1.admin_mfa_recovery_codes rc
  ON rc.tenant_id = m.tenant_id AND rc.user_id = m.user_id AND rc.epoch = m.epoch
WHERE m.tenant_id = '<TENANT_UUID>'::uuid
GROUP BY m.user_id, u.role, u.active, m.key_version, m.epoch, m.enabled_at,
         m.failed_attempts, m.locked_until, m.enrollment_expires_at
ORDER BY m.failed_attempts DESC, m.locked_until DESC NULLS LAST;
COMMIT;
```

```sql
-- Query B2: Cookie Session Revocation & Timeout Distribution (Digest Prefixes Only)
BEGIN READ ONLY;
SET LOCAL ROLE app_runtime;
SELECT set_config('app.tenant_id', '<TENANT_UUID>', true);

SELECT
  role,
  COALESCE(revoke_reason, 'ACTIVE') AS session_state,
  COUNT(*) AS session_count,
  MAX(last_seen_at) AS latest_seen_at,
  MAX(revoked_at) AS latest_revoked_at
FROM atithi_product_v1.cookie_sessions
WHERE tenant_id = '<TENANT_UUID>'::uuid
  AND created_at >= now() - interval '24 hours'
GROUP BY role, COALESCE(revoke_reason, 'ACTIVE')
ORDER BY role, session_state;
COMMIT;
```

```sql
-- Query B3: Active MFA Session States & Step-Up Grant Activity (Last 2 Hours)
BEGIN READ ONLY;
SET LOCAL ROLE app_runtime;
SELECT set_config('app.tenant_id', '<TENANT_UUID>', true);

SELECT
  ms.user_id,
  ms.epoch,
  ms.state AS mfa_session_state,
  ms.verified_at,
  ms.expires_at,
  COUNT(sg.token_digest) FILTER (WHERE sg.consumed_at IS NOT NULL) AS step_up_consumed,
  COUNT(sg.token_digest) FILTER (WHERE sg.consumed_at IS NULL AND sg.expires_at > now()) AS step_up_pending
FROM atithi_product_v1.admin_mfa_sessions ms
LEFT JOIN atithi_product_v1.admin_step_up_grants sg
  ON sg.tenant_id = ms.tenant_id AND sg.session_digest = ms.session_digest
WHERE ms.tenant_id = '<TENANT_UUID>'::uuid
  AND ms.expires_at >= now() - interval '2 hours'
GROUP BY ms.user_id, ms.epoch, ms.state, ms.verified_at, ms.expires_at
ORDER BY ms.expires_at DESC;
COMMIT;
```

#### Rollback & Mitigation
1. **Individual Admin Lockout (`423 MFA_LOCKED`):** Wait out the 15-minute `locked_until` window, or instruct the admin (once unlocked) to use a single-use 128-bit recovery code via `POST /api/v1/auth/mfa/recover` (`state = 'RECOVERY'`), then issue an `MFA_RESET` step-up grant (`POST /api/v1/auth/mfa/step-up` with `action: 'MFA_RESET'`) and complete `POST /api/v1/auth/mfa/enroll/start` + `/confirm` (`server/productApi.ts:3212-3434`), which increments `epoch` and invalidates prior step-up grants.
2. **Suspected Credential / Session Compromise:** Trigger immediate session revocation via `POST /api/v1/auth/sessions/:sessionRef/revoke` or `POST /api/v1/auth/sessions/revoke-others` (`server/productApi.ts:3465-3533`), or suspend user via `POST /api/v1/admin/users/:userId/status` (`active: false`), which atomically revokes both cookie and bearer sessions.
3. **Key / Env Config Regression:** If a recent deploy rotated `PRODUCT_SESSION_SECRET`, `SESSION_SECRET`, or `ADMIN_MFA_ENC_KEY` erroneously, roll back to the previous verified secret revision in the secrets manager and restart the `api` service (`docker compose up -d --no-deps api`).

---

### Playbook C — Tenant RLS Leak / Privilege Escalation (`SEV1`)

**Scope:** `server/db.ts`, `server/v4DbSecurityGuards.ts`, `server/attendanceCoverageApi.ts`, `deploy/staging/docker-compose.staging.yml`, `deploy/staging/restore-drill.sh`, `db/migrations/001..033`.

#### Step-by-Step Containment
1. **Immediate Traffic Isolation (Blast-Radius Freeze):**
   - Remove unhealthy `api` node(s) from ingress/load-balancer or run `docker compose -f deploy/staging/docker-compose.staging.yml stop api` immediately if `503 DB_ROLE_UNSAFE` (`ensureRestrictedDbRole` / `assertNonPrivilegedAppRole`) is bypassed or if any table reports `relrowsecurity = false` or `relforcerowsecurity = false`.
2. **Verify Runtime Connection Identity:**
   - Inspect the active `DATABASE_URL` username (without printing the password!) — `deploy/staging/docker-compose.staging.yml:45-55` rejects any `DATABASE_URL` not starting with `postgres://app_runtime:` / `postgresql://app_runtime:` or containing `?user=` overrides.
3. **Preserve Forensic State:** Do NOT run `DROP`, `TRUNCATE`, or `VACUUM FULL` before capturing PostgreSQL logs and WAL position (`pg_current_wal_lsn()`).

#### Forensic Read-Only SQL Queries
*(Run via read-only DB auditor / maintenance session inside `BEGIN READ ONLY;` — outputs catalog metadata and action counts only, ZERO tenant PII.)*
```sql
-- Query C1: Verify app_runtime Role Privilege Contract (MUST return app_runtime | f | f | f)
BEGIN READ ONLY;
SELECT
  rolname,
  rolsuper,
  rolbypassrls,
  rolinherit,
  rolcreatedb,
  rolcreaterole,
  rolconfig
FROM pg_roles
WHERE rolname IN (current_user, 'app_runtime');
COMMIT;
```

```sql
-- Query C2: Audit ENABLE + FORCE ROW LEVEL SECURITY Across ALL Application Schemas
BEGIN READ ONLY;
SELECT
  n.nspname AS schema_name,
  c.relname AS table_name,
  c.relrowsecurity AS rls_enabled,
  c.relforcerowsecurity AS force_rls,
  COUNT(p.polname) AS policy_count
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
LEFT JOIN pg_policy p ON p.polrelid = c.oid
WHERE n.nspname IN ('atithi_v14', 'atithi_product_v1')
  AND c.relkind = 'r'
GROUP BY n.nspname, c.relname, c.relrowsecurity, c.relforcerowsecurity
HAVING c.relrowsecurity = false
    OR c.relforcerowsecurity = false
    OR COUNT(p.polname) = 0
ORDER BY n.nspname, c.relname;
COMMIT;
```

```sql
-- Query C3: Audit SECURITY DEFINER Functions (Pinning search_path & Revoked PUBLIC Execute)
BEGIN READ ONLY;
SELECT
  n.nspname AS schema_name,
  p.proname AS function_name,
  pg_get_function_identity_arguments(p.oid) AS args,
  r.rolname AS owner_role,
  p.proconfig AS function_config,
  has_function_privilege('public', p.oid, 'EXECUTE') AS public_can_execute,
  has_function_privilege('app_runtime', p.oid, 'EXECUTE') AS app_runtime_can_execute
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
JOIN pg_roles r ON r.oid = p.proowner
WHERE n.nspname IN ('atithi_v14', 'atithi_product_v1')
  AND p.prosecdef = true
ORDER BY n.nspname, p.proname;
COMMIT;
```

```sql
-- Query C4: Inspect Recent Privilege / Role / Status Audit Events for One Tenant
BEGIN READ ONLY;
SET LOCAL ROLE app_runtime;
SELECT set_config('app.tenant_id', '<TENANT_UUID>', true);

SELECT
  id,
  actor_id,
  action,
  target_type,
  target_id,
  created_at
FROM atithi_product_v1.audit_events
WHERE tenant_id = '<TENANT_UUID>'::uuid
  AND created_at >= now() - interval '6 hours'
ORDER BY created_at DESC
LIMIT 100;
COMMIT;
```

#### Rollback & Mitigation
1. **Enforce Restricted Runtime Role:** Ensure `DATABASE_URL` authenticates strictly as `app_runtime` (`rolsuper = false`, `rolbypassrls = false`, `NOINHERIT`), matching the `Runtime identity` assertion (`app_runtime|f|f`) in `deploy/staging/docker-compose.staging.yml:209-213`.
2. **Close Unprotected Table(s):** Apply an explicit additive migration enabling `ENABLE ROW LEVEL SECURITY`, `FORCE ROW LEVEL SECURITY`, `CREATE POLICY tenant_isolation ... USING (tenant_id = atithi_product_v1.require_tenant_id()) WITH CHECK (tenant_id = atithi_product_v1.require_tenant_id())`, and revoking `DELETE, TRUNCATE` from `app_runtime`.
3. **Confirm via Non-Destructive Drill:** Validate latest backup against `./deploy/staging/restore-drill.sh` (`rls_disabled = 0`, `force_rls_disabled = 0`, `app_runtime grants OK`).
4. **Credential Rotation (If Confirmed Exposure):** Rotate `SESSION_SECRET`, `PRODUCT_SESSION_SECRET`, `INTERNAL_API_TOKEN`, `QR_SIGNING_SECRET`, and notify affected tenant(s) & DPDP Grievance Officer per legal escalation SLA.

---

### Playbook D — Webhook Outage (`SEV2`)

**Scope:** `server/webhooks.ts`, `server/razorpayPayments.ts`, `server/whatsappClient.ts`, `server/index.ts`, `atithi_v14.webhook_events`, `033_v4_08s5_s6_security_provider_pipeline.sql` (`provider_webhook_events`, `provider_webhook_attempts`, `provider_webhook_latest_status`, `notification_outbox`).

#### Step-by-Step Containment
1. **Pinpoint Failing Webhook Surface & Exact Status Code:**
   - **RazorpayX Payout Webhooks (`POST /api/webhooks/razorpay`, `server/index.ts:1435-1595`):**
     - `503 WEBHOOK_SECRET_NOT_CONFIGURED`: `RAZORPAY_WEBHOOK_SECRET` missing/blank.
     - `503 WEBHOOK_STORE_UNAVAILABLE`: `activePgPool` unavailable.
     - `503 WEBHOOK_TENANT_MAPPING_NOT_CONFIGURED` / `403 UNMAPPED_WEBHOOK_ACCOUNT`: `RAZORPAY_WEBHOOK_TENANT_ID` / `RAZORPAY_WEBHOOK_TENANT_MAP` missing or unmapped `account_id` (note: unsigned `x-tenant-id` header is never trusted).
     - `401 INVALID_WEBHOOK_SIGNATURE`: Raw body HMAC-SHA256 verification failed (`verifyRazorpayWebhookSignature`).
     - `409 PAYLOAD_FINGERPRINT_MISMATCH`: Same `(tenant_id, provider, provider_event_id)` arrived with a different SHA-256 payload digest.
   - **Razorpay Payments (`POST /api/integrations/razorpay/payments/webhook`, `server/index.ts:1204-1275`) & WhatsApp (`POST /api/integrations/whatsapp/webhook`, `server/index.ts:960-1035`):**
     - Intentionally fail closed with `503 DURABLE_STORE_REQUIRED` on `origin/main` when `NODE_ENV=production` or `REQUIRE_DURABLE_WEBHOOK_STORE=true` until `provider_webhook_events` wiring is enabled.
     - `RAZORPAY_PAYMENTS_WEBHOOK_SECRET` is strictly separate from `RAZORPAY_WEBHOOK_SECRET` (zero legacy fallback).
2. **Verify Edge Proxy Integrity:** Confirm nginx / Cloudflare Tunnel does **not** alter, re-encode, or truncate raw request JSON bytes (`readRawBodyBytes(req)` cap = 1 MB; altered whitespace breaks HMAC-SHA256) and passes `X-Razorpay-Signature` / `X-Hub-Signature-256` headers intact.

#### Forensic Read-Only SQL Queries
```sql
-- Query D1: atithi_v14.webhook_events Backlog, Failed & Ignored Events
BEGIN READ ONLY;
SET LOCAL ROLE app_runtime;
SELECT set_config('app.tenant_id', '<TENANT_UUID>', true);

SELECT
  provider,
  status,
  COUNT(*) AS event_count,
  MIN(received_at) AS oldest_received_at,
  MAX(received_at) AS newest_received_at
FROM atithi_v14.webhook_events
WHERE tenant_id = '<TENANT_UUID>'::uuid
GROUP BY provider, status
ORDER BY provider, status;
COMMIT;
```

```sql
-- Query D2: Unified Provider Webhook Pipeline Latest Status (Migration 033 View)
BEGIN READ ONLY;
SET LOCAL ROLE app_runtime;
SELECT set_config('app.tenant_id', '<TENANT_UUID>', true);

SELECT
  provider,
  event_type,
  latest_status,
  COUNT(*) AS total_events,
  MAX(attempt_no) AS max_attempts_seen,
  MIN(received_at) AS oldest_event_at
FROM atithi_product_v1.provider_webhook_latest_status
WHERE tenant_id = '<TENANT_UUID>'::uuid
GROUP BY provider, event_type, latest_status
ORDER BY provider, latest_status;
COMMIT;
```

```sql
-- Query D3: Notification Outbox Stuck / Dead-Letter Queue (Migration 033)
BEGIN READ ONLY;
SET LOCAL ROLE app_runtime;
SELECT set_config('app.tenant_id', '<TENANT_UUID>', true);

SELECT
  status,
  COUNT(*) AS row_count,
  MIN(created_at) AS oldest_created_at,
  MAX(next_attempt_at) AS furthest_retry_at
FROM atithi_product_v1.notification_outbox
WHERE tenant_id = '<TENANT_UUID>'::uuid
  AND status IN ('PENDING', 'CLAIMED', 'DISPATCHING', 'UNKNOWN_OUTCOME', 'RETRY_WAIT', 'DEAD_LETTER', 'FAILED')
GROUP BY status
ORDER BY status;
COMMIT;
```

#### Rollback & Mitigation
1. **Secret Rotation Alignment:** If `401 INVALID_WEBHOOK_SIGNATURE` started after rotating keys in Razorpay or Meta Dashboard, update `RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_PAYMENTS_WEBHOOK_SECRET`, or `WHATSAPP_APP_SECRET` in `staging.env` / secrets vault and restart `api`.
2. **Safe Replay & Deduplication:** Re-trigger missed webhooks from Razorpay Dashboard after secret/DB recovery. Identical `(provider_event_id, payload_fingerprint)` replays return `200` with `DUPLICATE_IGNORED` (`server/webhooks.ts`) without re-applying side effects. Investigate any `409 PAYLOAD_FINGERPRINT_MISMATCH` immediately as potential tampering or broken proxy normalization.
3. **Clear Unmatched Webhook Counter:** Confirm `unmatchedWebhookCount === 0` on `GET /api/payouts/reconcile` once recovery completes.

---

### Playbook E — QR Offline Sync Conflict (`SEV3`)

**Scope:** `src/domain/offlineActionQueue.ts` (IndexedDB store `atithiops-offline-queue`, DB v3), `src/domain/geoLocation.ts`, `server/productApi.ts` (`/api/v1/assignments/:id/gate-token` & `/clock`), `server/productPgRepository.ts` (`consumeQrGrantAndClock`), `server/index.ts` (`/api/qr/mint`, `/api/qr/verify`, `/api/qr/redeem`), `atithi_product_v1.qr_grants`, `atithi_product_v1.attendance_events`, `atithi_product_v1.idempotency_keys`, `atithi_v14.qr_token_redemptions`.

#### Step-by-Step Containment
1. **Do NOT Clear Browser Storage Prematurely:** Never instruct supervisors or workers to wipe IndexedDB (`atithiops-offline-queue`) before verifying server state in `attendance_events` and `qr_grants`, or unrecorded basement gate scans may be lost.
2. **Distinguish Root Cause by HTTP Response:**
   - `401 INVALID_QR_TOKEN` (`FAILED_EXPIRED`): `v3` gate token exceeded its <= 15-minute `MAX_V3_TOKEN_TTL_MS` before network recovery.
   - `409 QR_ALREADY_USED` / `409 REPLAY_DETECTED` (`AMBIGUOUS_USED`): `jti` already consumed in `atithi_product_v1.qr_grants` (`consumed_at IS NOT NULL`) or `atithi_v14.qr_token_redemptions` (often from double-tap or offline retry after timeout).
   - `409 DUPLICATE_ATTENDANCE_EVENT` / `409 INVALID_CLOCK_SEQUENCE`: `CHECK_IN` already recorded for `(tenant_id, assignment_id)`, or `CHECK_OUT` arrived before `CHECK_IN`.
   - `409 ASSIGNMENT_NOT_ACCEPTED` / `409 BOOKING_TERMINAL` / `409 ASSIGNMENT_BOOKING_MISMATCH`: Standby swap replaced the assignment (`status = 'REPLACED'`) or booking transitioned to `CLOSED` / `CANCELLED` while device was offline.

#### Forensic Read-Only SQL Queries
```sql
-- Query E1: Assignment, QR Grants & Recorded Attendance Events Timeline
BEGIN READ ONLY;
SET LOCAL ROLE app_runtime;
SELECT set_config('app.tenant_id', '<TENANT_UUID>', true);

SELECT
  b.id AS booking_id,
  b.status AS booking_status,
  b.starts_at,
  b.ends_at,
  a.id AS assignment_id,
  a.seat_no,
  a.status AS assignment_status,
  a.replaces_id,
  qg.jti,
  qg.purpose,
  qg.expires_at AS qr_expires_at,
  qg.consumed_at AS qr_consumed_at,
  ae.id AS attendance_event_id,
  ae.event_type,
  ae.recorded_at
FROM atithi_product_v1.assignments a
JOIN atithi_product_v1.bookings b
  ON b.tenant_id = a.tenant_id AND b.id = a.booking_id
LEFT JOIN atithi_product_v1.qr_grants qg
  ON qg.tenant_id = a.tenant_id AND qg.assignment_id = a.id
LEFT JOIN atithi_product_v1.attendance_events ae
  ON ae.tenant_id = a.tenant_id AND ae.qr_jti = qg.jti
WHERE a.tenant_id = '<TENANT_UUID>'::uuid
  AND a.booking_id = '<BOOKING_UUID>'::uuid
ORDER BY a.seat_no, qg.expires_at DESC;
COMMIT;
```

```sql
-- Query E2: Global Single-Use QR Redemption Check & Idempotency Key Replay Cache
BEGIN READ ONLY;
SET LOCAL ROLE app_runtime;
SELECT set_config('app.tenant_id', '<TENANT_UUID>', true);

SELECT
  r.jti,
  r.venue_id,
  r.assignment_id,
  r.expires_at,
  r.redeemed_at
FROM atithi_v14.qr_token_redemptions r
WHERE r.tenant_id = '<TENANT_UUID>'::uuid
  AND r.assignment_id = '<ASSIGNMENT_UUID_TEXT>'
ORDER BY r.redeemed_at DESC
LIMIT 50;
COMMIT;
```

```sql
-- Query E3: Idempotency Replay Results for Clock / Attendance Operations
BEGIN READ ONLY;
SET LOCAL ROLE app_runtime;
SELECT set_config('app.tenant_id', '<TENANT_UUID>', true);

SELECT
  actor_id,
  operation,
  idempotency_key,
  response_status,
  created_at
FROM atithi_product_v1.idempotency_keys
WHERE tenant_id = '<TENANT_UUID>'::uuid
  AND created_at >= now() - interval '6 hours'
ORDER BY created_at DESC
LIMIT 100;
COMMIT;
```

#### Rollback & Mitigation
1. **Already Landed on Server (`CHECK_IN` / `CHECK_OUT` Present in `attendance_events`):** Instruct supervisor/worker to click refresh (`state.409-conflict.cta`); safely purge redundant local entry via `markSynced()` or `discard()` once server attendance is visible in `GET /api/v1/bookings/:id/attendance-summary`.
2. **Offline > 15 Minutes (`FAILED_EXPIRED` / `401 INVALID_QR_TOKEN`):** Re-issue a fresh short-TTL `v3` gate token via `POST /api/v1/assignments/:id/gate-token` (`CHECK_IN` or `CHECK_OUT`) while within the shift window (`assertAttendanceTimeWindow`), scan once, and confirm online `200`.
3. **Assignment Replaced via Standby Swap (`409 ASSIGNMENT_NOT_ACCEPTED`):** Confirm the active replacement assignment (`a.status = 'ACCEPTED'`, `replaces_id` pointing to old ID) and mint the gate QR on the new active `assignment_id`.
4. **Finance Close Unblock:** Confirm `GET /api/v1/bookings/:id/attendance-summary` matches `finance_shift_closes.verified_completed_count` and `evidenceVerified = true` (`server/attendanceCoverageApi.ts:671-676`).

---

## 3. Multilingual Customer Communications Templates (`en`, `te`, `hi`, `ta`, `kn`)

> **Localization Note (Snapshot Audit):** On `origin/main` (`5e29188`), `src/i18n/` contains `en.ts`, `hi.ts`, and `te.ts`; Tamil (`ta`) and Kannada (`kn`) dictionaries are not yet separate files in `src/i18n/`, so `ta` and `kn` templates below should also undergo native-speaker QA prior to automated SMS/WhatsApp dispatch. All templates preserve AtithiOps financial invariants (**Rs. 0 worker fee**, **direct bank DBT**, **zero worker wallets**) and avoid exposing internal stack traces.

### Template 1: DBT Payout Delay / Verification Hold (Worker & Staffing Agency)
- **en (English):** `AtithiOps Update: Your shift payout for Booking [BOOKING_REF] is currently under bank/attendance verification hold. Rs. 0 platform fee is charged to workers, and the full amount will be sent directly via DBT to your verified bank account (no wallet transfer). Next update by [TIME_IST] IST. Ref: [INCIDENT_ID].`
- **te (Telugu):** `AtithiOps సమాచారం: బుకింగ్ [BOOKING_REF] కు సంబంధించిన మీ షిఫ్ట్ చెల్లింపు ప్రస్తుతం బ్యాంక్/హాజరు నిర్ధారణ కారణంగా తాత్కాలికంగా నిలిపివేయబడింది. కార్మికులకు రూ. 0 ప్లాట్‌ఫారమ్ ఫీజు మాత్రమే ఉంటుంది మరియు పూర్తి మొత్తం నేరుగా మీ ధృవీకరించిన బ్యాంక్ ఖాతాకు (DBT) పంపబడుతుంది. తదుపరి అప్‌డేట్ [TIME_IST] IST లోపు ఇవ్వబడుతుంది. Ref: [INCIDENT_ID].`
- **hi (Hindi):** `AtithiOps सूचना: बुकिंग [BOOKING_REF] के लिए आपका शिफ्ट भुगतान अभी बैंक/उपस्थिति सत्यापन के कारण अस्थायी रूप से रोका गया है। कर्मचारियों से ₹0 प्लेटफ़ॉर्म शुल्क लिया जाता है और पूरी राशि सीधे आपके सत्यापित बैंक खाते में (DBT) भेजी जाएगी (कोई वॉलेट नहीं)। अगला अपडेट [TIME_IST] IST तक दिया जाएगा। Ref: [INCIDENT_ID].`
- **ta (Tamil):** `AtithiOps அறிவிப்பு: முன்பதிவு [BOOKING_REF] தொடர்பான உங்கள் ஷிப்ட் ஊதியம் தற்போது வங்கி/வருகை சரிபார்ப்புக்காக தற்காலிகமாக நிறுத்தி வைக்கப்பட்டுள்ளது. பணியாளர்களுக்கு ₹0 கட்டணம் மட்டுமே; முழுத் தொகையும் நேரடியாக உங்கள் சரிபார்க்கப்பட்ட வங்கிக் கணக்கிற்கு (DBT) அனுப்பப்படும் (வாலட் இல்லை). அடுத்த தகவல் [TIME_IST] IST மணிக்குள் வழங்கப்படும். Ref: [INCIDENT_ID].`
- **kn (Kannada):** `AtithiOps ಮಾಹಿತಿ: ಬುಕಿಂಗ್ [BOOKING_REF] ಗೆ ಸಂಬಂಧಿಸಿದ ನಿಮ್ಮ ಶಿಫ್ಟ್ ಪಾವತಿಯು ಬ್ಯಾಂಕ್/ಹಾಜರಾತಿ ಪರಿಶೀಲನೆಯ ಕಾರಣದಿಂದ ತಾತ್ಕಾಲಿಕವಾಗಿ ತಡೆಹಿಡಿಯಲಾಗಿದೆ. ಕಾರ್ಮಿಕರಿಗೆ ₹0 ಶುಲ್ಕವಿರುತ್ತದೆ ಮತ್ತು ಸಂಪೂರ್ಣ ಮೊತ್ತವನ್ನು ನೇರವಾಗಿ ನಿಮ್ಮ ಪರಿಶೀಲಿತ ಬ್ಯಾಂಕ್ ಖಾತೆಗೆ (DBT) ಕಳುಹಿಸಲಾಗುತ್ತದೆ (ಯಾವುದೇ ವಾಲೆಟ್ ಇಲ್ಲ). ಮುಂದಿನ ಮಾಹಿತಿಯನ್ನು [TIME_IST] IST ಒಳಗೆ ನೀಡಲಾಗುವುದು. Ref: [INCIDENT_ID].`

### Template 2: Security / Auth Session Reset & MFA Recovery (Hotel Buyer / Agency / Admin)
- **en (English):** `AtithiOps Security Notice: As a precaution for incident [INCIDENT_ID], active web sessions were refreshed. Please sign in again on AtithiOps and complete TOTP verification if prompted. Do not share your password, OTP, or MFA recovery codes with anyone. Unsaved local form drafts remain preserved.`
- **te (Telugu):** `AtithiOps భద్రతా సమాచారం: [INCIDENT_ID] ముందుజాగ్రత్త చర్యగా యాక్టివ్ వెబ్ సెషన్లు రీసెట్ చేయబడ్డాయి. దయచేసి మళ్లీ సైన్ ఇన్ చేసి అవసరమైతే TOTP ధృవీకరణ పూర్తి చేయండి. మీ పాస్‌వర్డ్, OTP లేదా MFA రికవరీ కోడ్‌లను ఎవరితోనూ పంచుకోకండి. సేవ్ చేయని లోకల్ డ్రాఫ్ట్‌లు భద్రంగా ఉంటాయి.`
- **hi (Hindi):** `AtithiOps सुरक्षा सूचना: [INCIDENT_ID] की एहतियाती जांच के तहत सक्रिय वेब सेशन रीफ़्रेश किए गए हैं। कृपया पुनः साइन इन करें और आवश्यकता होने पर TOTP सत्यापन पूरा करें। अपना पासवर्ड, OTP या MFA रिकवरी कोड किसी से साझा न करें। आपका स्थानीय ड्राफ्ट सुरक्षित है।`
- **ta (Tamil):** `AtithiOps பாதுகாப்பு அறிவிப்பு: [INCIDENT_ID] முன்னெச்சரிக்கை நடவடிக்கையாக செயல்பாட்டில் இருந்த அமர்வுகள் புதுப்பிக்கப்பட்டுள்ளன. தயவுசெய்து மீண்டும் உள்நுழைந்து, தேவைப்பட்டால் TOTP சரிபார்ப்பை முடிக்கவும். உங்கள் கடவுச்சொல், OTP அல்லது MFA மீட்புக் குறியீடுகளை யாருடனும் பகிர வேண்டாம்.`
- **kn (Kannada):** `AtithiOps ಭದ್ರತಾ ಸೂಚನೆ: [INCIDENT_ID] ಮುನ್ನೆಚ್ಚರಿಕೆ ಕ್ರಮವಾಗಿ ಸಕ್ರಿಯ ವೆಬ್ ಸೆಷನ್‌ಗಳನ್ನು ರಿಫ್ರೆಶ್ ಮಾಡಲಾಗಿದೆ. ದಯವಿಟ್ಟು ಮತ್ತೆ ಸೈನ್ ಇನ್ ಮಾಡಿ ಮತ್ತು ಅಗತ್ಯವಿದ್ದರೆ TOTP ಪರಿಶೀಲನೆಯನ್ನು ಪೂರ್ಣಗೊಳಿಸಿ. ನಿಮ್ಮ ಪಾಸ್‌ವರ್ಡ್, OTP ಅಥವಾ MFA ರಿಕವರಿ ಕೋಡ್‌ಗಳನ್ನು ಯಾರೊಂದಿಗೂ ಹಂಚಿಕೊಳ್ಳಬೇಡಿ.`

### Template 3: QR Offline Sync Conflict / Gate Attendance Verification (Supervisor & Worker)
- **en (English):** `AtithiOps Attendance Notice: One or more offline QR check-in/check-out scans for Booking [BOOKING_REF] hit a sync conflict or expired past the 15-minute gate token window. Please refresh attendance status in the app; if missing, ask your venue supervisor to generate a fresh QR token. Ref: [INCIDENT_ID].`
- **te (Telugu):** `AtithiOps హాజరు సమాచారం: బుకింగ్ [BOOKING_REF] కోసం ఆఫ్‌లైన్ QR చెక్-ఇన్/చెక్-అవుట్ స్కాన్‌లలో సింక్ వైరుధ్యం లేదా 15 నిమిషాల టోకెన్ గడువు ముగిసింది. దయచేసి యాప్‌లో హాజరు స్థితిని రిఫ్రెష్ చేయండి; నమోదు కాకపోతే వేదిక సూపర్‌వైజర్ నుండి కొత్త QR టోకెన్ పొందండి. Ref: [INCIDENT_ID].`
- **hi (Hindi):** `AtithiOps उपस्थिति सूचना: बुकिंग [BOOKING_REF] के ऑफ़लाइन QR चेक-इन/चेक-आउट स्कैन में सिंक टकराव हुआ है या 15 मिनट की टोकन अवधि समाप्त हो गई है। कृपया ऐप में स्थिति रीफ़्रेश करें; यदि रिकॉर्ड न दिखे, तो वेन्यू सुपरवाइज़र से नया QR टोकन प्राप्त करें। Ref: [INCIDENT_ID].`
- **ta (Tamil):** `AtithiOps வருகை அறிவிப்பு: முன்பதிவு [BOOKING_REF] ஆஃப்லைன் QR உள்நுழைவு/வெளியேற்ற ஸ்கேனில் ஒத்திசைவு முரண்பாடு அல்லது 15 நிமிட டோக்கன் காலாவதி ஏற்பட்டுள்ளது. செயலியில் நிலையைப் புதுப்பிக்கவும்; பதிவு இல்லையெனில் மேற்பார்வையாளரிடம் புதிய QR டோக்கனைப் பெறவும். Ref: [INCIDENT_ID].`
- **kn (Kannada):** `AtithiOps ಹಾಜರಾತಿ ಸೂಚನೆ: ಬುಕಿಂಗ್ [BOOKING_REF] ಗಾಗಿ ಆಫ್‌ಲೈನ್ QR ಚೆಕ್-ಇನ್/ಚೆಕ್-ಔಟ್ ಸ್ಕ್ಯಾನ್‌ನಲ್ಲಿ ಸಿಂಕ್ ವ್ಯತ್ಯಾಸ ಅಥವಾ 15 ನಿಮಿಷಗಳ ಟೋಕನ್ ಅವಧಿ ಮುಗಿದಿದೆ. ದಯವಿಟ್ಟು ಆ್ಯಪ್‌ನಲ್ಲಿ ಸ್ಥಿತಿಯನ್ನು ರಿಫ್ರೆಶ್ ಮಾಡಿ; ದಾಖಲಾಗದಿದ್ದರೆ ಮೇಲ್ವಿಚಾರಕರಿಂದ ಹೊಸ QR ಟೋಕನ್ ಪಡೆಯಿರಿ. Ref: [INCIDENT_ID].`

### Template 4: Payment / Webhook Confirmation Delay (Hotel Buyer & Agency)
- **en (English):** `AtithiOps Billing Notice: Payment/webhook confirmation updates are temporarily delayed under incident [INCIDENT_ID]. Do not initiate duplicate transfers; GST invoice states and bank UTRs will reconcile automatically once queued provider events finish processing. Next update by [TIME_IST] IST.`
- **te (Telugu):** `AtithiOps బిల్లింగ్ సమాచారం: [INCIDENT_ID] కారణంగా చెల్లింపు/వెబ్‌హుక్ నిర్ధారణ అప్‌డేట్లు తాత్కాలికంగా ఆలస్యమవుతున్నాయి. దయచేసి మళ్లీ డబుల్ చెల్లింపు చేయవద్దు; ప్రాసెసింగ్ పూర్తయిన వెంటనే GST ఇన్‌వాయిస్ మరియు UTR వివరాలు ఆటోమేటిక్‌గా సరిపోలతాయి. తదుపరి అప్‌డేట్ [TIME_IST] IST లోపు.`
- **hi (Hindi):** `AtithiOps बिलिंग सूचना: [INCIDENT_ID] के कारण भुगतान/वेबहुक पुष्टि अपडेट अस्थायी रूप से विलंबित हैं। कृपया दोबारा भुगतान न करें; कतारबद्ध इवेंट्स प्रोसेस होते ही GST इनवॉइस और बैंक UTR स्वतः समन्वयित हो जाएँगे। अगला अपडेट [TIME_IST] IST तक।`
- **ta (Tamil):** `AtithiOps பில்லிங் அறிவிப்பு: [INCIDENT_ID] காரணமாக பணம்/வெப்ஹுக் உறுதிப்படுத்தல் தற்காலிகமாக தாமதமாகிறது. தயவுசெய்து மீண்டும் பணம் செலுத்த வேண்டாம்; நிகழ்வுகள் முடிந்ததும் GST ரசீது மற்றும் UTR விவரங்கள் தானாகச் சரிசெய்யப்படும். அடுத்த தகவல் [TIME_IST] IST மணிக்குள்.`
- **kn (Kannada):** `AtithiOps ಬಿಲ್ಲಿಂಗ್ ಸೂಚನೆ: [INCIDENT_ID] ಕಾರಣದಿಂದ ಪಾವತಿ/ವೆಬ್‌ಹುಕ್ ದೃಢೀಕರಣಗಳು ತಾತ್ಕಾಲಿಕವಾಗಿ ವಿಳಂಬವಾಗಿವೆ. ದಯವಿಟ್ಟು ಮರುಪಾವತಿ ಮಾಡಬೇಡಿ; ಪ್ರಕ್ರಿಯೆ ಪೂರ್ಣಗೊಂಡ ತಕ್ಷಣ GST ಇನ್‌ವಾಯ್ಸ್ ಮತ್ತು UTR ವಿವರಗಳು ಸ್ವಯಂಚಾಲಿತವಾಗಿ ಹೊಂದಾಣಿಕೆಯಾಗುತ್ತವೆ. ಮುಂದಿನ ಮಾಹಿತಿ [TIME_IST] IST ಒಳಗೆ.`

---

## 4. Blameless Post-Mortem Template

```markdown
# Post-Mortem: [INCIDENT_ID] — [Short Descriptive Title]
- **Severity:** SEV[1|2|3|4]
- **Date & Duration (IST + UTC):** YYYY-MM-DD HH:MM–HH:MM IST (HH:MM–HH:MM UTC) | Total: [X]m
- **Snapshot / Release Ref:** [git commit / container digest]
- **Incident Commander (IC):** [Name] | **Scribe:** [Name]

## 1. Executive Summary
Brief plain-language summary of what failed, which AtithiOps V4 flow was impacted (DBT Payout / Auth-MFA / Tenant RLS / Webhooks / QR Offline Sync), and how containment restored safety.

## 2. Quantified Blast Radius & Compliance Check
- **Tenants Affected:** [Count / UUID list]
- **Users / Shifts Affected:** [Buyers / Agencies / Workers count]
- **Financial Impact (Integer Paise):** [0 paise OR exact gross/reversed/net paise; confirm Rs. 0 worker fee intact]
- **RLS / Cross-Tenant Exposure:** [NONE confirmed via forensic SQL C1–C4 OR scoped detail]
- **DPDP PII / Secret Exposure:** [NONE OR notification status]

## 3. Detection & Timeline (IST / UTC)
| Time (IST) | Time (UTC) | Event / Signal / Action |
| :--- | :--- | :--- |
| | | Fault introduced (deploy / config change / provider outage) |
| | | Alert triggered / ticket opened |
| | | Containment executed |
| | | Read-only SQL & reconciliation verified |
| | | Incident resolved & stakeholders notified |

## 4. Root Cause Analysis (5 Whys)
1. Why?
2. Why?
3. Why?
4. Why?
5. Why (systemic control gap)?

## 5. What Went Well vs. What Slowed Recovery
- **Went well:** (e.g., fail-closed 503 gate, append-only ledger/outbox protection, RLS block)
- **Needs improvement:** (e.g., alert threshold latency, missing drill coverage)

## 6. Corrective & Preventive Action Items
| ID | Action Item | Type (Detect / Prevent / Recover) | Owner | Target Date | Regression Verification |
| :--- | :--- | :--- | :--- | :--- | :--- |
| CAPA-1 | | | | | `node:test` / SQL assertion |
```

---

## 5. Escalation Contacts & Provisioning Status

| Role / Escalation Desk | Scope | Primary Contact / Handle | Escalation Channel | Status |
| :--- | :--- | :--- | :--- | :--- |
| **Primary On-Call Engineer (IC)** | Triage, service containment, `/api/health` & container rollback | Internal On-Call Rotation | Internal Pager / Bridge | `PENDING_PROVISION` |
| **Secondary / DB & RLS Lead** | PostgreSQL 16 `app_runtime`, Forced RLS, PITR (`restore-drill.sh`) | Internal DBA / Security Rotation | Internal Pager | `PENDING_PROVISION` |
| **Finance Ops & DBT Reconciliation Lead** | `atithi_v14.payout_outbox`, `[SUBMISSION_UNKNOWN_QUARANTINED]`, UTR checks | Internal Finance Ops Desk | Internal Finance Queue | `PENDING_PROVISION` |
| **Comms & Customer Support Lead** | Tenant notices (`en`/`te`/`hi`/`ta`/`kn`), pilot property outreach | Internal Support Lead | Support Desk | `PENDING_PROVISION` |
| **Razorpay Standard Payments Support** | Payment orders, `RAZORPAY_PAYMENTS_WEBHOOK_SECRET`, order settlement | Vendor Portal / TAM | External Vendor Ticket | `PENDING_PROVISION` |
| **RazorpayX Payouts / Nodal Desk** | IMPS/NEFT/UPI DBT holds, reversal UTRs, webhook replays | Vendor Payouts Desk | External Banking Escalation | `PENDING_PROVISION` |
| **Meta WhatsApp Cloud / BSP Support** | Meta Graph v25.0 template dispatch, `WHATSAPP_APP_SECRET`, rate limits | Meta Business / BSP Portal | External Vendor Ticket | `PENDING_PROVISION` |
| **Cloud Hosting & Object Storage (OVHcloud / R2)** | Host network, TLS terminator, encrypted `age` backup bucket (`Object Lock`) | Hosting Support Portal | External Infra Ticket | `PENDING_PROVISION` |
| **Legal & DPDP Data Protection / Grievance Officer** | DPDP Act breach assessment, CERT-In 6-hour statutory clock (SEV1 leak) | DPO / Legal Counsel | Legal Hotline | `PENDING_PROVISION` |
| **Chartered Accountant / GST Filing Advisor** | GST invoice disputes, TCS/TDS ledger reconciliation, statutory lock | External CA Firm | Advisory Email / Phone | `PENDING_PROVISION` |
