# Razorpay Webhook Runbook: Test Mode to Live Cutover

RAZORPAY_WEBHOOK_RUNBOOK_TEST_TO_LIVE.md
Target Baseline: AtithiOps V4 (75a6d31, PG16.16 app_runtime with NOBYPASSRLS + FORCE RLS, Vizag Hospitality Pilot)
Workspace Honesty Caveat: Verified route handlers, crypto guards, and fail-closed gates reflect origin/main (5e29188). Migration 034d_gm25_canonical_utr.sql and any 75a6d31-specific live HTTP RazorpayX adapter changes are UNVERIFIED_IN_ORIGIN_MAIN and must be confirmed present and green in PG16 before Stage 2 cutover.
Execution Status: NOT_EXECUTED (RazorpayX live egress is NOT YET ENABLED; RazorpayXSandboxAdapter.isDispatchEnabled() fails closed with false).

1. Current State & Hard Security Invariants
Component / Gate	Verified Current State	Cutover Requirement
Payout Webhook Route	POST /api/webhooks/razorpay (server/index.ts, server/webhooks.ts) — CSRF-exempt, raw-byte Buffer HMAC-SHA256 (x-razorpay-signature), persisted atomically in atithi_v14.webhook_events + payout_outbox + payout_reversals.	Keep fail-closed (503 WEBHOOK_STORE_UNAVAILABLE if PG16 pool down).
P1-01 Tenant Spoof Fix	FIXED. Unsigned x-tenant-id header is ignored; tenantId resolves strictly server-side from RAZORPAY_WEBHOOK_TENANT_MAP (account_id -> tenant_uuid) or RAZORPAY_WEBHOOK_TENANT_ID. Unmapped account_id returns 403 UNMAPPED_WEBHOOK_ACCOUNT.	Populate RAZORPAY_WEBHOOK_TENANT_MAP with exact live RazorpayX account_id -> PG16 tenant_id UUIDs.
P1-02 Event-ID / Payload Spoof Fix	FIXED. Unsigned x-razorpay-event-id header is ignored; eventId derives from signed parsed.id (or fp_<sha256>), and duplicate eventId with altered payload SHA-256 returns 409 PAYLOAD_FINGERPRINT_MISMATCH.	Negative control mandatory in Stage 1 before live cutover.
Canonical UTR Uniqueness	origin/main enforces normalizeBankUtr() + strict [A-Za-z0-9_-]{6,128} (uq_payout_outbox_norm_utr). 75a6d31 adds 034d_gm25_canonical_utr.sql (UNVERIFIED_IN_ORIGIN_MAIN).	Apply & verify 034d_gm25_canonical_utr.sql against PG16 before Stage 2.
Payments Collection Webhook	POST /api/integrations/razorpay/payments/webhook requires dedicated RAZORPAY_PAYMENTS_WEBHOOK_SECRET (never falls back to RAZORPAY_WEBHOOK_SECRET) and fails closed (503 DURABLE_STORE_REQUIRED in prod on origin/main).	Keep strictly isolated from payout webhook secrets.
Outbound RazorpayX DBT Dispatch	v4ExternalProviderGate.ts (RAZORPAYX_DBT) enforces RAZORPAYX_KEY_ID matching /^rzp_live_[A-Za-z0-9_-]{8,}$/, RAZORPAYX_KEY_SECRET, and RAZORPAYX_ACCOUNT_NUMBER (8..20 digits). RazorpayXSandboxAdapter returns isDispatchEnabled() = false and throws LIVE_RAZORPAYX_NOT_ENABLED_IN_SANDBOX.	DO NOT enable live HTTP dispatch until Cloud NAT allowlist, 034d_gm25_canonical_utr.sql, negative controls, and ₹0 worker-fee invariants pass.
Financial Invariant	workerFeePaise === 0, Direct Bank/UPI DBT only (UPI, IMPS, NEFT, BANK_TRANSFER), zero worker wallet, [SUBMISSION_UNKNOWN_QUARANTINED] fail-closed quarantine on AMBIGUOUS_OUTCOME.	Immutable across all test and live runs.
2. Stage 0 — Pre-Cutover Infrastructure & Cloud NAT Allowlisting

Complete these prerequisites before touching rzp_live_* credentials in production:

Apply & Verify Database Migrations (including 034d_gm25_canonical_utr.sql):

Confirm schema version >= 034 on target PG16.16 instance (health_readiness_guard minimum baseline satisfied).

Verify app_runtime role retains NOBYPASSRLS, zero CASCADE triggers on financial tables, and FORCE ROW LEVEL SECURITY on atithi_v14.webhook_events, atithi_v14.payout_outbox, and atithi_v14.payout_reversals.

Confirm 034d_gm25_canonical_utr.sql unique constraint/index prevents duplicate UTR settlement across concurrent webhooks or worker claim cycles.

Cloud NAT Static Egress IP Allowlisting (Outbound RazorpayX Payouts):

Provision dedicated static external IP(s) on the production Cloud NAT router attached to the VPC connector / serverless egress for the Node runtime (never allow ephemeral Cloud Run/GCE egress IPs for RazorpayX).

Record exact static NAT /32 IPv4 address(es) in the change ticket (e.g., <NAT_EGRESS_IP_1>/32, <NAT_EGRESS_IP_2>/32).

Log into RazorpayX Live Dashboard → Account & Settings → API Keys & IP Whitelisting (dual-control operator + Finance reviewer):

Whitelist only the production Cloud NAT /32 IP(s).

Confirm developer laptop IPs and staging IPs are not whitelisted on rzp_live_*.

Verify outbound IP routing from runtime container/pod via metadata-safe egress check (curl -s https://api.ipify.org) matches <NAT_EGRESS_IP_1> before enabling isDispatchEnabled().

Secret Separation Check (Zero Secret Echo):

Confirm RAZORPAY_WEBHOOK_SECRET (RazorpayX payouts webhook) != RAZORPAY_PAYMENTS_WEBHOOK_SECRET (Standard Payments webhook).

Confirm RAZORPAYX_KEY_ID starts with rzp_live_ only in production Secret Manager; never store live keys in .env files, git history, or frontend VITE_* vars.

3. Stage 1 — Local rzp_test_* HMAC Dry-Run & Negative-Control Matrix

Run every test below against staging/local runtime backed by PG16.16 (app_runtime) using an rzp_test_* webhook secret (note: RAZORPAYX_DBT readiness gate rejects rzp_test_* for live outbound dispatch by design, so webhook verification + DB reconciliation is exercised via POST /api/webhooks/razorpay while outbound RazorpayX dispatch remains disabled).

3.1 Positive Dry-Run Checks (rzp_test_*)

Sign raw exact payload bytes (do not pretty-print or re-serialize after signing):

Compute X-Razorpay-Signature = HMAC_SHA256(RAZORPAY_WEBHOOK_SECRET, rawBodyBytes) as lowercase 64-char hex.

Send payout.processed matching an active DISPATCHING (non-terminal) row in atithi_v14.payout_outbox with exact amountPaise and valid providerUtr ([A-Za-z0-9_-]{6,128}):

Expected: HTTP 200, status: "PROCESSED", payoutReconciled: true, persistence: "PG16_WEBHOOK_EVENTS".

PG16 Verification: payout_outbox.status = 'SUCCEEDED', provider_utr upper-cased/normalized, settled_at >= last_dispatched_at >= created_at, lease_expires_at IS NULL, claim_owner IS NULL.

Replay exact identical payload + eventId:

Expected: HTTP 200, status: "DUPLICATE_IGNORED", payoutReconciled: false. Zero duplicate rows or mutations.

Send payout.reversed (full amount only, on SUCCEEDED row):

Expected: HTTP 200, status: "PROCESSED", payoutReconciled: true; row inserted into atithi_v14.payout_reversals.

3.2 Mandatory Negative-Control Matrix (All Must Fail Closed)
NC ID	Adversarial / Fault Test Input	Expected HTTP & JSON Error	Expected DB Side Effect	Pass/Fail
NC-01	Unset/blank RAZORPAY_WEBHOOK_SECRET	503 WEBHOOK_SECRET_NOT_CONFIGURED	Zero webhook_events / payout_outbox writes	[ ]
NC-02	Missing, empty, non-64-hex, or 1-bit flipped x-razorpay-signature	401 INVALID_WEBHOOK_SIGNATURE (HMAC_SIGNATURE_MISMATCH / MISSING_OR_MALFORMED_SIGNATURE_HEADER)	Zero DB writes	[ ]
NC-03	Whitespace-reformatted JSON body with signature from original bytes	401 INVALID_WEBHOOK_SIGNATURE (HMAC_SIGNATURE_MISMATCH)	Proves raw-byte verification (never re-serialized JSON)	[ ]
NC-04	P1-01 Spoof: Valid HMAC, unsigned x-tenant-id: <other-tenant-uuid>, payload account_id absent from RAZORPAY_WEBHOOK_TENANT_MAP	403 UNMAPPED_WEBHOOK_ACCOUNT	Zero cross-tenant access; x-tenant-id header ignored	[ ]
NC-05	P1-02 Spoof: Same signed parsed.id (eventId) resent with modified amount / utr (different raw bytes, valid HMAC), regardless of x-razorpay-event-id header	409 PAYLOAD_FINGERPRINT_MISMATCH (accepted: false)	Original webhook_events row & payout_outbox untouched	[ ]
NC-06	POST /api/integrations/razorpay/payments/webhook when only legacy RAZORPAY_WEBHOOK_SECRET is set	503 RAZORPAY_PAYMENTS_WEBHOOK_SECRET_NOT_CONFIGURED	Proves zero cross-secret fallback	[ ]
NC-07	PG16 pool down / unreachable during POST /api/webhooks/razorpay	503 WEBHOOK_STORE_UNAVAILABLE	Never returns 200 without durable PG persistence	[ ]
NC-08	payout.processed with amountPaise !== dbAmountPaise or missing amountPaise	200 IGNORED (reason: "AMOUNT_MISSING_OR_MISMATCH", payoutReconciled: false)	payout_outbox stays non-terminal; audit row IGNORED	[ ]
NC-09	payout.reversed on non-SUCCEEDED payout, partial reversal (amount < disbursed), or 2nd reversal	200 IGNORED (PAYOUT_NOT_SUCCEEDED / PARTIAL_REVERSAL_UNSUPPORTED / REVERSAL_EXCEEDS_DISBURSED)	Zero rows added to payout_reversals	[ ]
NC-10	payout.processed with control chars or <6 char invalid providerUtr	400 INVALID_PROVIDER_UTR	Transaction rolled back cleanly	[ ]
NC-11	Duplicate UTR across two distinct payout rows (034d_gm25_canonical_utr.sql)	Unique constraint violation / fail-closed rejection (never silent overwrite)	Both rows flagged for Finance recon	[ ]
NC-12	Simulated outbound dispatch timeout / HTTP 5xx (AMBIGUOUS_OUTCOME) with lookupPayoutStatus = NOT_FOUND	Job transitions to DEAD_LETTER with [SUBMISSION_UNKNOWN_QUARANTINED]	Zero automatic retry (prevents double payment)	[ ]

Hard Gate: All 12 negative controls (NC-01..NC-12) must pass and attach raw request/response/SQL logs before Stage 2 begins.

4. Stage 2 — Dual-Control Live rzp_live_* Cutover Sequence

Execute strictly in order during the pre-pilot maintenance window with two operators (Platform On-Call + Finance/Security Approver):

Pre-Flight Health & Backup Snapshot:

Trigger manual PG16.16 snapshot before config mutation.

Verify GET /api/health returns healthy DB + schema >= 034.

Confirm payout_outbox has zero stray DISPATCHING or PENDING test/synthetic jobs in target production tenant(s).

Configure Live Webhook Route First (Passive Listener Mode):

In Secret Manager, set:

RAZORPAY_WEBHOOK_SECRET = live RazorpayX Payouts webhook secret (from RazorpayX Live Dashboard).

RAZORPAY_WEBHOOK_TENANT_MAP = JSON map {"<live_rzp_account_id>":"<prod_tenant_uuid>"}.

In RazorpayX Live Dashboard → Webhooks:

Target URL: https://<PROD_DOMAIN>/api/webhooks/razorpay

Subscribe explicitly to: payout.processed, payout.failed, payout.reversed.

Trigger RazorpayX Dashboard webhook secret match / verification; confirm POST /api/webhooks/razorpay never returns 401 or 503.

Load Live RAZORPAYX_* Credentials & Verify Provider Gate:

In Secret Manager, populate:

RAZORPAYX_KEY_ID (rzp_live_...)

RAZORPAYX_KEY_SECRET

RAZORPAYX_ACCOUNT_NUMBER (8–20 digit RazorpayX source account)

Keep PAYOUT_DISPATCH_ENABLED=false (or Stage 4C adapter flag disabled) on initial rollout so v4ExternalProviderGate evaluates RAZORPAYX_DBT as ready: true (FORMAT_CHECK_ONLY) while worker dispatch stays safely paused.

Verify Cloud NAT /32 IP allowlist in RazorpayX Dashboard matches outbound traffic from the deployed revision.

Enable Live Dispatch & Execute Single Canary Penny-Test (₹1.00 / Pilot Seed Account):

Enable live RazorpayX HTTP dispatch adapter (isDispatchEnabled() => true, supportsProviderIdempotency verified against X-Payout-Idempotency live header behavior).

Dispatch 1 canary payout (100 paise = ₹1.00 or smallest pilot-approved verification payout, workerFeePaise = 0, mode = 'DIRECT_BANK') to a controlled internal QA bank/UPI account.

Verify End-to-End Loop within 5 minutes:

Outbox job claims -> dispatches via Cloud NAT IP -> SUCCEEDED or awaits async webhook.

RazorpayX delivers signed payout.processed webhook -> HTTP 200 -> webhook_events.status = 'PROCESSED'.

payout_outbox.provider_utr populated with real bank/NPCI UTR; workerFeePaise = 0; bank account receives exact ₹1.00.

Verify duplicate webhook replay yields DUPLICATE_IGNORED.

Open Pilot Batch Dispatch: Only after Canary passes, unpause Vizag pilot agency/hotel approved shift payouts.

5. Stage 3 — Post-Cutover Live Watchpoints (First 24 Hours)
Signal	Query / Telemetry Source	Healthy Threshold	Immediate Action Trigger
Webhook Auth / Replay Spoofs	HTTP 401 / 403 / 409 on /api/webhooks/razorpay	0 (403 UNMAPPED_WEBHOOK_ACCOUNT, 409 PAYLOAD_FINGERPRINT_MISMATCH)	Inspect raw account_id, verify secret rotation did not split active key; alert Security if spoofed.
Webhook Persistence Errors	HTTP 500 / 503 on /api/webhooks/razorpay	0 (WEBHOOK_STORE_UNAVAILABLE)	Check PG16 pool / app_runtime RLS immediately; RazorpayX will retry on non-2xx.
Ambiguous Payout Quarantine	payout_outbox where status = 'DEAD_LETTER' AND last_error LIKE '%[SUBMISSION_UNKNOWN_QUARANTINED]%'	0	NEVER blindly re-enqueue. Verify idempotency_key in RazorpayX Dashboard/GET API before manual resolution.
4-Hour DBT SLA Breach	payout_outbox where sla_breached_at IS NOT NULL or unsettled > 4h	0 on Vizag pilot shifts	Escalate to Finance Lead + check bank/NPCI downtime.
Duplicate / Malformed UTR	034d_gm25_canonical_utr.sql constraint violations or INVALID_PROVIDER_UTR	0	Freeze affected payout batch; run reconcileSettlementBatch() against RazorpayX CSV.
6. Stage 4 — Immediate Rollback Playbook (< 5 Minutes, Zero Double-Payout Risk)

Trigger immediate rollback if any of the following occur: >= 1 unexpected [SUBMISSION_UNKNOWN_QUARANTINED] burst, 401/403 IP-allowlist rejection from RazorpayX API, 034d UTR constraint conflict, non-zero worker_fee_paise anomaly, or 5xx surge.

6.1 Step-by-Step Rollback (Preserve In-Flight Webhook Reconciliation!)

Halt Outbound Dispatch Immediately (Do NOT disable webhook listener!):

Flip live dispatch kill-switch (PAYOUT_DISPATCH_ENABLED=false / revert to RazorpayXSandboxAdapter revision where isDispatchEnabled() => false).

Critical Rule: Keep POST /api/webhooks/razorpay (RAZORPAY_WEBHOOK_SECRET) ACTIVE so any already-submitted in-flight RazorpayX payouts still reconcile their payout.processed / payout.failed / payout.reversed webhooks into PG16.

Audit In-Flight DISPATCHING & DEAD_LETTER Rows (SQL Inspection):

code
SQL
download
content_copy
expand_less
SELECT id, tenant_id, idempotency_key, status, amount_paise, attempts, provider_utr, left(last_error, 200)
FROM atithi_v14.payout_outbox
WHERE status IN ('DISPATCHING', 'DEAD_LETTER')
   OR (status = 'RETRY_WAIT' AND last_error IS NOT NULL)
ORDER BY created_at DESC;

Reconcile Quarantined Rows Against RazorpayX Before Any Manual Replay:

For every DISPATCHING or [SUBMISSION_UNKNOWN_QUARANTINED] row:

Look up by X-Payout-Idempotency / reference_id in RazorpayX Live Dashboard (export CSV).

If settled at bank: update payout_outbox via audited dual-control recon script with exact bank UTR (or wait for delayed payout.processed webhook).

If confirmed NOT created at RazorpayX: only then issue a new reviewed outbox entry with fresh governance approval.

Revoke Compromised Keys (Only if Secret Compromise / Wrong Account Suspected):

Roll RAZORPAYX_KEY_SECRET and RAZORPAY_WEBHOOK_SECRET in RazorpayX Dashboard + Secret Manager per docs/VENDOR_CREDENTIAL_ROTATION_SCHEDULE.md.

Communicate Hold: Notify Ops & Pilot Agencies (BUYER/AGENCY dashboards show honest delayed-settlement status; never fake SUCCEEDED or UTRs).

7. Cutover Gate Sign-Off Record
Gate Item	Owner	Evidence Artifact	Status
034d_gm25_canonical_utr.sql applied & verified (NOBYPASSRLS + FORCE RLS)	Backend / DBA Lead	PG16 schema diff + SELECT constraint proof	NOT_EXECUTED
Cloud NAT static /32 IP(s) whitelisted in RazorpayX Live Dashboard	Infra / Security Lead	Cloud NAT IP output + RazorpayX allowlist screenshot	NOT_EXECUTED
NC-01..NC-12 negative-control suite green against PG16 (rzp_test_*)	QA / Security Lead	Signed curl/test transcript + SQL table dump	NOT_EXECUTED
Dedicated secrets verified (RAZORPAY_WEBHOOK_SECRET != RAZORPAY_PAYMENTS_WEBHOOK_SECRET)	Security Lead	Secret Manager version checksums (zero secret values)	NOT_EXECUTED
Live ₹1.00 Canary DBT + payout.processed + DUPLICATE_IGNORED verified	Finance + On-Call	Live UTR + webhook_events row + bank credit proof	NOT_EXECUTED
Rollback kill-switch verified (isDispatchEnabled() => false preserves webhook intake)	Platform On-Call	Revision rollback dry-run timing log (< 5 min)	NOT_EXECUTED

Overall RazorpayX Live Cutover Verdict: NO-GO / NOT_EXECUTED until every row above transitions to VERIFIED under dual control.
