# DPDP Audit Evidence Collection Script

DPDP_AUDIT_EVIDENCE_COLLECTION_SCRIPT.md — AtithiOps V4 Audit Evidence Collection Script (CA · DPDP Counsel · VAPT)

AUDIT REVISION & READINESS HEADER

Target Code Revision: origin/audit/v4-isolated-slices (75a6d31)

Current Launch Status: 0 / 288 VERIFIED (NO-GO) — awaiting independent sign-off from Chartered Accountant (CA), DPDP Legal Counsel / DPO, and External VAPT Firm.

Zero-Secret Rule: This script never exports .env, KMS keys, or raw database credentials. All database checks execute as read-only inspection queries or sandboxed PG16 test runs against CI/staging fixtures.

Local Snapshot Note: Run Step 1 on a clean git checkout 75a6d31 (specifically needed for db/migrations/034d_gm25_canonical_utr.sql, src/domain/gm25/, server/gm25/, and 75a6d31 session-list PII stripping, which are absent from pre-merge /app/applet snapshots lacking .git).

Step 1: Export Exact Repo Paths & Audit Artifacts Bundle

Run from a clean checkout of 75a6d31 to assemble the non-secret auditor evidence packet:

code
Bash
download
content_copy
expand_less
git fetch origin --prune
git checkout --detach 75a6d31
mkdir -p /tmp/atithi-audit-75a6d31

# Export deterministic git metadata + file manifest (zero .env or keys)
git rev-parse HEAD > /tmp/atithi-audit-75a6d31/COMMIT_SHA.txt
git status --short > /tmp/atithi-audit-75a6d31/GIT_STATUS.txt

# Package read-only audit bundle by firm responsibility
tar -czf /tmp/atithi-audit-75a6d31/evidence-bundle.tar.gz \
  .env.example \
  .github/workflows/ci.yml \
  db/migrations/ \
  db/migration-slices/ \
  scripts/check-secrets.mjs \
  scripts/check-silent-skips.mjs \
  scripts/check-ui-rollout-gates.mjs \
  server/productApi.ts \
  server/cookieSession.ts \
  server/adminMfa.ts \
  server/unifiedApprovalsApi.ts \
  server/governanceSettingsApi.ts \
  server/financeControlsApi.ts \
  server/remainingOps038Api.ts \
  server/waveFApi.ts \
  server/waveOApi.ts \
  server/waveRApi.ts \
  server/waveEApi.ts \
  server/payoutWorker.ts \
  server/webhooks.ts \
  server/gm25/ \
  src/domain/gm25/ \
  src/domain/payoutOutbox.ts \
  docs/
Auditor Track	Primary Files / Paths to Review
Chartered Accountant (CA)	db/migration-slices/035_v4_09a_finance_gst_tally.sql, db/migrations/009_v14_55_wave_e.sql, 034d_gm25_canonical_utr.sql, server/financeControlsApi.ts, server/waveEApi.ts, server/payoutWorker.ts, server/webhooks.ts, v4_pack_gst_invoice_tally_zoho_export_spec.json
DPDP Legal Counsel / DPO	db/migrations/004_v14_29_product_v1.sql, 010_v14_56_wave_f.sql, 008_v14_54_wave_d.sql, 031_v4_08h1_safety_sos_incidents.sql, server/waveFApi.ts, server/waveOApi.ts, server/waveRApi.ts, server/safetySosApi.ts, docs/EXTERNAL_VENDOR_INTEGRATION_CONTRACTS.md
External VAPT Firm	.github/workflows/ci.yml, server/productApi.ts, server/cookieSession.ts, server/adminMfa.ts, server/unifiedApprovalsApi.ts, server/gm25/, 023_, 024_, 030_, 033_, 033c_, 034_, 038_, scripts/check-secrets.mjs
Step 2: Zero-PII Redaction & Secret Verification Commands

Execute and attach verbatim stdout/exit codes to the audit folder:

code
Bash
download
content_copy
expand_less
# 1. Secret, dangerous DOM sink, dev-dist & blueprint leak scan (MUST exit 0)
npm ci && npm run build
node scripts/check-secrets.mjs --require-dist

# 2. Zero client-exposed VITE_* secrets (MUST return 0 matches / exit 1)
grep -rnIE 'VITE_' src/ server/ .env.example index.html && exit 1 || echo "PASS: 0 VITE_* references"

# 3. Zero ON DELETE CASCADE across all SQL migrations & slices (MUST return 0 matches)
grep -rnIE 'ON DELETE CASCADE' db/migrations/ db/migration-slices/ && exit 1 || echo "PASS: 0 ON DELETE CASCADE"

# 4. Server-only module exclusion from built frontend dist/ (MUST exit 1 from grep)
grep -rnE "(pg-pool|pg-protocol|pg-connection-string|from ['\"]pg['\"]|node_modules/pg|@cantoo/pdf-lib|libphonenumber-js|pino-http|node_modules/pino|from ['\"]pino['\"]|invoicePdf|phoneValidation|server/logger)" dist/ dist/assets/*.js && exit 1 || echo "PASS: 0 server imports in dist/"

# 5. Verify 75a6d31 PII hygiene: display_name stripped from session list & RAW_AADHAAR_RE UUID mask test
npx tsx --test server/waveR.test.ts server/waveO.test.ts server/waveU.test.ts server/financeControlsApi.test.ts

Manual PII Spot-Check: Inspect sample responses from GET /api/v1/shell/sessions, GET /api/v1/governance/outbox, GET /api/v1/finance-controls/worker-statements, and GET /api/v1/safety/cases — confirm zero raw Aadhaar (\d{12}), PAN, GSTIN, raw phone numbers, emails, bank account numbers, OTPs, or exact lat,lng coordinates appear.

Step 3: FORCE RLS + app_runtime NOBYPASSRLS Proof Bundle

Execute against the target PostgreSQL 16 instance ($AUDIT_DB_URL superuser/read-only metadata check, plus $APP_RUNTIME_URL test):

code
SQL
download
content_copy
expand_less
-- 3A. Verify app_runtime has NOINHERIT, NOBYPASSRLS, !rolsuper, and restricted search_path
SELECT rolname, rolsuper, rolinherit, rolbypassrls, rolcreatedb, rolcreaterole, rolconfig
FROM pg_roles
WHERE rolname = 'app_runtime';
-- PASS requires: rolsuper = false, rolinherit = false, rolbypassrls = false

-- 3B. Verify EVERY tenant table in atithi_v14 & atithi_product_v1 has ENABLE + FORCE RLS
SELECT n.nspname, c.relname, c.relrowsecurity, c.relforcerowsecurity
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname IN ('atithi_v14', 'atithi_product_v1')
  AND c.relkind = 'r'
  AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity);
-- PASS requires: 0 rows returned (exceptions, if any global lookup tables, must be documented)

-- 3C. Verify app_runtime holds ZERO DELETE/TRUNCATE on atithi_product_v1 & zero UPDATE on append-only ledgers
SELECT table_schema, table_name, privilege_type
FROM information_schema.role_table_grants
WHERE grantee = 'app_runtime'
  AND table_schema = 'atithi_product_v1'
  AND privilege_type IN ('DELETE', 'TRUNCATE');
-- PASS requires: 0 rows returned

-- 3D. Negative cross-tenant & immutability runtime proof (via app_runtime role)
-- Confirm PG16 integration suite passes under app_runtime (captures 42501 & P0001 denials):
code
Bash
download
content_copy
expand_less
DATABASE_URL="$APP_RUNTIME_DB_URL" npx tsx --test \
  server/pg.integration.test.ts \
  server/waveF.test.ts \
  server/waveD.test.ts \
  server/unifiedApprovalsApi.test.ts \
  | node scripts/check-silent-skips.mjs
Step 4: Maker ≠ Checker Cross-Org Approval Log Sample Checklist

Pull anonymized approval evidence (user_id UUIDs + role codes only — zero names/emails) from unified_approval_decisions and related proposal tables:

code
SQL
download
content_copy
expand_less
-- 4A. Verify ZERO self-approvals (maker = checker) or missing MFA grant on sensitive APPROVED decisions
SELECT id, kind, decision, maker_user_id, checker_user_id, checker_role, mfa_grant_id, created_at::text
FROM atithi_product_v1.unified_approval_decisions
WHERE decision = 'APPROVED'
  AND (maker_user_id = checker_user_id OR mfa_grant_id IS NULL);
-- PASS requires: 0 rows returned

-- 4B. Export 10-row non-PII audit sample for CA & VAPT inspection
SELECT uad.id, uad.kind, uad.decision, uad.checker_role,
       (uad.maker_user_id <> uad.checker_user_id) AS maker_ne_checker,
       (g.consumed_at IS NOT NULL AND g.expires_at > g.consumed_at) AS mfa_grant_valid,
       uad.created_at::text
FROM atithi_product_v1.unified_approval_decisions uad
LEFT JOIN atithi_product_v1.admin_step_up_grants g
  ON g.tenant_id = uad.tenant_id AND g.id = uad.mfa_grant_id
ORDER BY uad.created_at DESC
LIMIT 10;

Confirm negative test proof (server/unifiedApprovalsApi.test.ts, server/financeControlsApi.test.ts, 034_/035_/038_ suites) rejects maker === checker, wrong role scope (BUYER/AGENCY attempting ADMIN checks), expired X-MFA-Step-Up (STEP_UP_GRANT_EXPIRED), and replayed mfa_grant_id.

Confirm append-only lock: UPDATE/DELETE/TRUNCATE on unified_approval_decisions raises 42501 / P0001.

Step 5: Consent / DSAR / Retention / Breach-Playbook Sign-Off Table
DPDP / Statutory Control	On-Disk Technical Mechanism Verified	Operational / Counsel Policy Gate	Evidence Status
Purpose-Bound Consent (dpdp_consents)	Append-only atithi_product_v1.dpdp_consents; notification_outbox (server/waveFApi.ts:1084) enforces latest granted consent (409 CONSENT_REQUIRED if missing/withdrawn)	Privacy Notice & consent copy verified across en/te/hi/ta/kn + eKYC pre-redirect capture	PENDING_COUNSEL_SIGN_OFF
DSAR & Erasure (dpdp_requests + dpdp_request_outcomes)	dpdp_requests + immutable dpdp_request_outcomes ledger (server/waveFApi.ts); zero raw Aadhaar stored (RAW_AADHAAR_RE + SERVER_KYC_PEPPER HMAC)	SLA window (<= 72h / statutory timeline), identity verification SOP & Grievance Officer contact verification	PENDING_COUNSEL_SIGN_OFF
Retention & Legal Hold (legal_hold, statutory_retention_until)	010_v14_56_wave_f.sql enforces legal_hold & statutory_retention_until; statutory GST (8 yrs Rule 46 / Sec 36) & DBT/TDS ledgers immutable (0 CASCADE) while non-statutory PII anonymizes post-retention	Written CA + DPDP counsel sign-off reconciling GST/labour statutory retention vs DPDP erasure exemption	PENDING_COUNSEL_SIGN_OFF
72-Hour Data Breach & Incident Playbook	SEV-1 freeze triggers (docs/PILOT_TELEMETRY_AND_GO_NO_GO_DASHBOARD_SPEC.md), immutable audit_events & 42501 logs, WAL/PITR snapshot rule	Signed incident runbook covering CERT-In (6h) & DPDP Board / Data Principal notification templates & DPO authority	PENDING_COUNSEL_SIGN_OFF
Step 6: External Auditor Go / No-Go Sign-Off Block

CURRENT LAUNCH VERDICT: NO-GO (0 / 288 VERIFIED) — Promotion to GO requires all three independent sign-offs below plus cleared external vendor & field QA gates.

Audit Firm / Counsel Role	Organization & Reviewer Name	Scope Reviewed	Critical / High Open Issues	Decision (NO-GO / GO) & Date
Chartered Accountant (CA)	TBD_CA_FIRM / TBD_REVIEWER	GST SAC/PoS/Rule 46, 194C/J TDS, ₹0-fee DBT, Razorpay escrow reconciliation	TBD	NO-GO (Pending Sign-Off)
DPDP Legal Counsel / DPO	TBD_LEGAL_COUNSEL / TBD_DPO	Consent notice, DSAR/erasure, Aadhaar zero-raw attestation, retention & breach playbook	TBD	NO-GO (Pending Sign-Off)
External VAPT Firm	TBD_VAPT_VENDOR / TBD_LEAD_PENTESTER	Auth/CSRF/X-MFA-Step-Up, PG16 FORCE RLS, webhook HMAC/replay (P1-01/P1-02), SSRF, SECRETS=0	TBD	NO-GO (Pending Sign-Off)
