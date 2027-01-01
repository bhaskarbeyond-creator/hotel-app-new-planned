# AtithiOps Production Incident Response & Rollback Runbook

Operational containment, key-ring revocation, webhook kill-switches, and PostgreSQL 16 rollback procedures driven by `server/v4SloAndAlertThresholds.ts`.

---

## 1. Incident Severity & Escalation Matrix

| Severity | Triggers (`v4SloAndAlertThresholds`) | Response & Escalation |
|---|---|---|
| **`P0_PAGE`** | Any `workerFeePaise > 0n` or `WALLET` payout channel (`WORKER_ZERO_FEE_VIOLATION`), `pgPoolUtilizationPercent >= 95%`, `errorRatePercent >= 2.0%`, `apiP95Ms > 500ms` / `apiP99Ms > 1500ms`, `webhookDeadLetterCount >= 10`, or auth/RLS breach | Immediate page (< 5 min ack); freeze payout outbox & egress; convene Incident Commander + Security/DB lead within 15 min |
| **`P1_HIGH`** | `apiP95Ms > 250ms`, `apiP99Ms > 800ms`, `errorRatePercent > 0.5%`, or `pgPoolUtilizationPercent >= 85%` | Page on-call engineer (< 15 min ack); throttle non-essential exports/jobs; inspect slow PG queries & connection leaks |
| **`P2_TICKET`** | `webhookDeadLetterCount` `1..9` or `pgPoolWaitingCount` `1..9` | Next-business-hour triage (< 4h); replay dead-letter payloads after idempotency verification |

- **Strict 4-Role Containment**: Incident operator actions run ONLY as authenticated `ADMIN` with valid MFA step-up grant (`ENFORCE_ADMIN_MFA_STEP_UP=true`) and Maker != Checker dual approval — zero `SYSTEM`/`OPERATOR` accounts.

---

## 2. Webhook Egress & Settlement Kill-Switches

Execute immediately in order during suspected payment drift, signature failures, or webhook flood:
1. **Freeze Payout & Gateway Egress (Env Kill-Switch)**:
   - Set `PAYMENT_PROVIDER=UNCONFIGURED` (stops `server/payoutWorker.ts` dispatch cycles and blocks live Razorpay order creation with fail-closed `503`).
   - Set `WHATSAPP_PRODUCTION_ENABLED=false` and `WHATSAPP_SANDBOX_MODE=true` to halt outbound notifications while preserving `DEAD_LETTER` auditability.
   - Set `REQUIRE_DURABLE_WEBHOOK_STORE=true` so memory-fallback webhook processing is disabled fail-closed.
2. **Enable Platform Read-Only Maintenance Mode / Feature Flag Freeze**:
   - Flip `MAINTENANCE_MODE=true` for immediate mutation freeze, or disable the affected flow via `/api/wave-u/admin/feature-flags/propose` + dual-control `/decide` (different `ADMIN` approver).
3. **Preserve Forensic State**: Never delete rows from `atithi_v14.webhook_events`, `atithi_v14.payout_outbox`, or `atithi_product_v1.provider_webhook_events` (append-only triggers enforce immutability).

---

## 3. Key-Ring Emergency Revocation (`v4KeyRingManager`) & Session Purge

Use when a signing key, webhook secret, bearer secret, or admin session may be compromised:
1. **Emergency Key Rotation via `v4KeyRingManager`**:
   - Mint a fresh >= 32-byte random key (`openssl rand -hex 32`) under a new `kid` (e.g. `prod-k2`) and promote it to `ACTIVE` primary signing key.
   - Transition the compromised `kid` to `REVOKED` immediately in the key-ring config (never keep a compromised `kid` in `VERIFY_ONLY` grace mode).
   - Rotate isolated secrets independently (`SESSION_SECRET`, `PRODUCT_SESSION_SECRET`, `QR_SIGNING_SECRET`, `ADMIN_MFA_ENC_KEY`, `RAZORPAY_PAYMENTS_WEBHOOK_SECRET`, `WHATSAPP_APP_SECRET`) — never reuse keys across domains.
2. **Durable Session & MFA Grant Revocation**:
   - Terminate active cookie/Bearer sessions by setting `revoked_at = now()` on affected `atithi_product_v1.cookie_sessions` / `sessions` and `admin_step_up_grants`.
   - Confirm 401 fail-closed responses against old tokens before re-opening traffic.

---

## 4. PostgreSQL 16 Database Rollback (`db/rollback.sql`)

**Warning**: `db/rollback.sql` drops `atithi_v14` triggers, tables, and functions explicitly (**without `CASCADE`**, protecting unrelated schemas like `atithi_product_v1` unless explicitly restored).

1. **Snapshot First**: Take a point-in-time / logical backup before touching schema state:
   `pg_dump -h "$PGHOST" -U postgres -Fc -f "/tmp/pre_rollback_$(date +%Y%m%dT%H%M%S).dump" "$PGDATABASE"`
2. **Drain Traffic**: Enable `MAINTENANCE_MODE=true` and confirm zero active write transactions on `app_runtime`.
3. **Execute Controlled Teardown**:
   `psql -h "$PGHOST" -U postgres -d "$PGDATABASE" -v ON_ERROR_STOP=1 -f db/rollback.sql`
4. **Restore or Clean Remigrate**:
   - For bad migration rollback: run idempotent migrations `db/migrations/001_..033_` up to the target known-good version (`-v ON_ERROR_STOP=1`), verify `app_runtime` `NOINHERIT NOBYPASSRLS` grants/revokes (`L-18` `42501`, `D-19` `P0001`), and restore data backup.
5. **Post-Recovery Exit Gate**:
   - Confirm `v4SloAndAlertThresholds` reports `overallSeverity === 'OK'`, `zeroFeeInvariantIntact === true`, and `node scripts/check-secrets.mjs` exits `0` before lifting `MAINTENANCE_MODE`.
