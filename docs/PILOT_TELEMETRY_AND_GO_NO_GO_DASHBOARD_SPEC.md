# Vizag Pilot Telemetry & Go/No-Go Dashboard Spec

PILOT_TELEMETRY_AND_GO_NO_GO_DASHBOARD_SPEC.md — AtithiOps V4 Telemetry & Go/No-Go Dashboard Spec

TRUTH & REVISION HEADER

Target Revision: 75a6d31 (202 / 288 WIRED · 0 / 288 VERIFIED · Verdict: NO-GO)

Hardened Payment Fixes Included in Spec: P1-01 (commit-only webhook replay) & P1-02 (canonical uppercase UTR normalization + 034d_gm25_canonical_utr.sql).

Current Payment Posture: Razorpay Test Mode (rzp_test_*) read-only HTTP 200 only; live rzp_live_* & RazorpayX DBT remain blocked (NO-GO).

Local Workspace Note: 034d_gm25_canonical_utr.sql & 75a6d31 live on the target branch (not present in /app/applet local snapshot without .git); verify exact Prometheus/log metric hooks against 75a6d31 before deploy.

1. Go / No-Go Gate Table (Automated Code/CI vs External Verification)

Dashboard Rule: The top-level Launch Readiness Banner MUST remain NO-GO (VERIFIED = 0 / 288) until 100% of both Section 1A and Section 1B gates hold signed, timestamped pass artifacts. Automated green CI never auto-promotes VERIFIED.

1A. Automated Code, Schema & CI Gates (Engineering Baseline — 75a6d31)
Gate ID	Control Surface	Verification Source	Current Status (75a6d31)
CI-01	Destination Coverage	manifest.ts + batch mount suites (202/288 WIRED, 0/288 VERIFIED)	WIRED (202/288)
CI-02	P1-01 Commit-Only Webhook Replay	No in-memory replay registration prior to DB commit; 500 WEBHOOK_PERSISTENCE_FAILED leaves retries unpoisoned	FIXED_IN_CODE (verify PG16 CI)
CI-03	P1-02 Canonical UTR & 034d Migration	.trim().toUpperCase() normalization + 034d_gm25_canonical_utr.sql unique uppercase index (409 DUPLICATE_UTR / 23505)	FIXED_IN_CODE (verify PG16 CI)
CI-04	DB Isolation & Zero Cascade	app_runtime (NOINHERIT NOBYPASSRLS), ENABLE + FORCE RLS, 0 ON DELETE CASCADE, BigInt paise	PASS (CI postgres16)
CI-05	Secrets, PII & CSS Budget	SECRETS=0, 0 VITE_* secrets, initialCssGzBytes <= 9,724 B, server modules excluded from dist/	PASS (CI verify)
CI-06	Razorpay Sandbox Read-Only	rzp_test_* connectivity HTTP 200; RazorpayXSandboxAdapter.isDispatchEnabled() === false	TEST_ONLY (no live DBT)
1B. External Verification & Launch Gates (NO-GO → GO Blockers)
Gate ID	External / Human Verification Gate	Required Evidence to Flip PASS	Current Status
EXT-01	Live Vendor Credentials Provisioned	rzp_live_*, RazorpayX, TRAI DLT SMS, Aadhaar/DigiLocker eKYC + penny-drop, Transactional Email (admin.access.invitations), GST_IRP_* + ₹1 live canary DBT settled with unique uppercase UTR	PENDING (NO-GO)
EXT-02	Chartered Accountant (CA) Sign-Off	Written CA_ESCROW_RECONCILIATION_SIGN_OFF + GST HSN/SAC, PoS, Rule 46, TDS & ₹0-fee DBT approval	PENDING (NO-GO)
EXT-03	DPDP Act 2023 Sign-Off	Signed DPO consent/erasure/retention & Grievance Officer readiness approval	PENDING (NO-GO)
EXT-04	Independent External VAPT	Zero Critical/High open findings across auth/CSRF/X-MFA-Step-Up, RLS, webhook HMAC/replay & SSRF	PENDING (NO-GO)
EXT-05	Native te / hi / ta / kn Linguistic QA	Native speaker sign-off across UI copy, support macros & DLT templates (zero EN key leakage)	PENDING (NO-GO)
EXT-06	Physical Budget Android Field QA (<1024px)	Verified QR scan, tel:112, offline queue sync & 2-tap loops on real low-end Android devices (360×800)	PENDING (NO-GO)
EXT-07	Prod PG16 & Timed PITR Restore Drill	Live WAL/base PITR restore verified on isolated PG16 instance (app_runtime RLS intact post-restore)	PENDING (NO-GO)
2. Telemetry Panels & Alert Thresholds

All metrics aggregate tenant-keyed counts/timers only (zero PII labels). Empirical baselines remain TBD_PILOT_BASELINE until Week-1 Vizag pilot data is collected; hard security/commercial invariants use assert = 0.

Panel #	Dashboard Panel	Metric / Query Signal	Hard Invariant / Alert Threshold	Severity on Breach
T-01	Webhook Replay & Persistence Integrity (P1-01)	Count by outcome (PROCESSED, IDEMPOTENT_REPLAY, 409 PAYLOAD_FINGERPRINT_MISMATCH, 401 HMAC_INVALID, 500 WEBHOOK_PERSISTENCE_FAILED) + invariant audit comparing IDEMPOTENT_REPLAY against committed DB rows	• Phantom 200 after 500: assert = 0
• 409 PAYLOAD_FINGERPRINT_MISMATCH: >= 1 alert
• 401 HMAC_INVALID spike / 500 persistence rate: TBD_PILOT_BASELINE (>= 3 consecutive 500s → alert)	Phantom replay: SEV-1
Tamper 409 / 500 burst: SEV-2
T-02	Canonical UTR Duplicate Collisions (P1-02 / 034d)	Count of 409 DUPLICATE_UTR & PG SQLSTATE 23505 on 034d uppercase normalized UTR index (upper(btrim(provider_utr))), plus DB audit verifying 0 mixed-case stored UTRs	• Stored lowercase/mixed-case UTRs or duplicate UTR commits: assert = 0
• 409 DUPLICATE_UTR events: >= 1 triggers payout-audit alert	Duplicate UTR stored: SEV-1
Blocked 409 replay: SEV-2
T-03	Buyer Credit vs Razorpay Settlement Reconciliation Lag	Distribution (p50, p95, max) of elapsed time between Razorpay payment/payout webhook receipt (atithi_v14.webhook_events) / payout_outbox.created_at and settled ledger match (finance_worker_pay_terms / gst_invoices), plus DEAD_LETTER ([SUBMISSION_UNKNOWN_QUARANTINED]) & slaBreachedAtMs (> 4h) counts	• paise ledger mismatch (BigInt diff != 0): assert = 0
• Unreconciled DEAD_LETTER / > 4h SLA breach count: >= 1 alerts FinOps (T+1 reconciliation lag threshold TBD_PILOT_BASELINE)	Paise mismatch: SEV-1
DEAD_LETTER / > 4h lag: SEV-2
T-04	₹0 Worker Fee & No-Wallet Invariant Monitor	Continuous DB/API check on finance_worker_pay_terms, assignments, worker_payout_trackers: count where worker_fee_paise != 0, net_dbt_paise != gross_payable_paise, or settlement_channel != 'DIRECT_BANK_DBT'	assert = 0 (Every transaction & 1-min synthetic ledger check; 100% zero-tolerance)	SEV-1 (Immediate Freeze)
T-05	Cross-Org Maker ≠ Checker & Step-Up Violations	Count of approval/decision attempts or committed rows where maker_user_id = checker_user_id, cross-org role violation (403), or missing/expired X-MFA-Step-Up (STEP_UP_GRANT_EXPIRED)	• Committed self-approval (maker = checker) or missing MFA grant on APPROVED sensitive decision: assert = 0
• Blocked 403/STEP_UP attempts: spike threshold TBD_PILOT_BASELINE	Committed bypass: SEV-1
Blocked probe spike: SEV-2
T-06	API Latency (p50 / p95 / p99)	HTTP duration histograms grouped by route family (/api/v1/shell/*, /api/v1/bookings*, QR clock-in, /api/v1/finance-controls*, /api/webhooks/*) + 503 DB_UNAVAILABLE count	• 503 DB_UNAVAILABLE / 503 DB_ROLE_UNSAFE: >= 1 alert
• p95 latency targets: TBD_PILOT_BASELINE (separate gate-scan vs heavy export endpoints)	DB_ROLE_UNSAFE: SEV-1
Latency breach: SEV-2/SEV-3
T-07	Offline QR Sync Queue Depth & 409 QR_ALREADY_USED Spikes	Client telemetry histogram of IndexedDB offlineActionQueue depth (max 100), FAILED_EXPIRED (> 15m TTL) count, and server 409 QR_ALREADY_USED count per hotel gate	• Queue saturation (>= 80 items) / FAILED_EXPIRED spike / 409 QR_ALREADY_USED burst: TBD_PILOT_BASELINE (monitor per banquet check-in window)	Gate outage / spike: SEV-2 (switch to Supervisor Sign-Off)
T-08	RLS SQLSTATE 42501 Fail-Closed Audit Count	Counter of PostgreSQL 42501 (insufficient_privilege / RLS policy / append-only trigger rejection) captured by withTenantTx error mapper (tagged by route family, excluding known synthetic CI tests)	• Production cross-tenant data leakage (!= 42501 cross-tenant read): assert = 0
• Prod 42501 count: >= 1 unexpected write/RLS denial alerts immediately for investigation (TBD_PILOT_BASELINE for noise floor)	Leakage: SEV-1
Unexpected 42501: SEV-2
3. Day-1 Vizag Pilot Stop-the-Line Rollback Triggers & Escalation Matrix
3.1 Severity Tiers & Automated / Operator Actions
Tier	Trigger Condition (Stop-the-Line Criteria)	Immediate Automated / Operator Action	Rollback / Recovery Path
SEV-1 (Immediate Freeze)	• Any worker_fee_paise != 0, worker wallet deduction, or BigInt paise mismatch (assert = 0 violated)
• Any P1-01 phantom 200 replay loss, P1-02 duplicate UTR commit, or cross-tenant / raw PII leak
• Any DB_ROLE_UNSAFE (app_runtime privilege escalation) or committed Maker = Checker bypass
• Unacknowledged 112 SOS incident	1. Stop payout engine immediately: set PAYMENT_PROVIDER=sandbox / MAINTENANCE_MODE=true on money routes.
2. Instruct tel:112 immediately for active safety SOS.
3. Snapshot PG16 WAL/logs without mutating append-only tables.	Freeze live RazorpayX egress; execute git revert -m 1 on offending release if code regression; run PG16 PITR verification if corrupted schema/writes occurred before writes.
SEV-2 (Degrade & Fallback)	• Gate QR scanner / offline sync failure spike (FAILED_EXPIRED or 409 QR_ALREADY_USED burst at hotel gate)
• DEAD_LETTER ([SUBMISSION_UNKNOWN_QUARANTINED]) payout cluster or > 4h settlement SLA breach
• Repeated 42501 errors on a legitimate role flow (BUYER/AGENCY/WORKER) or 503 vendor outage (SMS/WhatsApp/Email)	1. Keep failed-closed 503 guards armed (zero mock 200 fallback).
2. Activate Concierge Gate Fallback: Buyer uses SupervisorSignOffPad / fresh gate QR refresh.
3. Quarantine DEAD_LETTER rows and reconcile via RazorpayX lookup API before manual checker approval.	Roll back isolated UI/API slice if regression localized; stay on degraded manual SOP (Supervisor Sign-Off + T+1 reconciliation check) until root cause verified.
SEV-3 (Monitor)	• Single transient webhook retry (RETRY_WAIT clearing within 30s–120s backoff)
• Non-blocking p95 latency drift on async exports (<= 100 rows) or localized te/hi/ta/kn label truncation	Log telemetry correlation ID (requestId / traceId); batch into post-shift UI_POLISH_SPRINT_PLAN_POST_CI / backlog triage.	No live rollback; resolve in scheduled release window.
3.2 Owner Escalation Matrix
Tier	L1 First Responder	L2 Technical / Domain Escalation	Exec / Sign-Off Authority
SEV-1	Vizag Ops Duty Lead (Venue & 112 coordination)	On-Call SRE + Backend Lead + Platform Security (Freeze, RLS/DB audit, git revert)	Founder + FinOps/CA + DPO (Mandatory sign-off to unfreeze)
SEV-2	Vizag Ops Duty Lead (Gate fallback SOP)	On-Call Backend Engineer + FinOps Ops (DEAD_LETTER / UTR lookup)	Engineering Lead
SEV-3	Pilot Support Coordinator	Frontend / Backend Sprint Owner + Native QA	Product Owner
4. Zero-PII Logging & Telemetry Redaction Rules

Every dashboard panel, Prometheus label, OpenTelemetry span, structured pino log, last_error column (<= 500 chars), and Slack/PagerDuty alert MUST enforce fail-closed redaction before serialization:

Prohibited Data Class	Detection / Blocking Pattern	Mandatory Telemetry Replacement
Aadhaar Numbers (Raw 12-Digit)	\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b (excluding valid hyphenated RFC-4122 UUIDs via RAW_AADHAAR_RE)	[REDACTED_AADHAAR] (or attestation ref XXXX-XXXX-1234 only)
PAN / GSTIN	\b[A-Z]{5}\d{4}[A-Z]\b · ^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$	[REDACTED_TAX_ID] (or masked TAX-XXXX ref)
Phone Numbers / Emails	(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}\b · [A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}	[REDACTED_CONTACT] (masked ******3210 only when required)
Auth Tokens, Cookies, OTPs, Secrets	Bearer ..., eyJ... JWTs, __Host-ao_session, X-CSRF-Token, X-MFA-Step-Up, otp=, api_key=, rzp_live_*, sk_live_*	[REDACTED_SECRET] (never emit HTTP Authorization, Cookie, or raw webhook secret headers)
Bank Accounts / IFSC / Raw UPI VPA	Unmasked account digits (>= 9 digits), IFSC, raw VPA (@upi / @ok*)	[REDACTED_BANK] (masked ^X{2,8}[0-9A-Za-z]{2,6} e.g. XXXX1234 only)
Exact GPS Coordinates	-?\d{1,3}\.\d{3,}\s*,\s*-?\d{1,3}\.\d{3,}	Venue/Zone code only (zoneCode, e.g., GATE-NORTH) — never log raw lat,lng in telemetry

Cardinality & Storage Rule: Dashboard metrics may label only low-cardinality enums (route_group, role, status_code, error_code, tenant_short_hash) — never put user_id, worker_id, display_name, utr, or request_body into Prometheus time-series labels.
