# `docs/ORIGIN_MAIN_RELEASE_CHECKLIST.md` — `origin/audit/v4-isolated-slices` (`93d0839`) → `origin/main` (`5e29188`)

> **RELEASE VERDICT**
> - **Branch Promotion (`93d0839` → `origin/main`)**: **CONDITIONAL `GO`** — **ONLY** after every Section 1 pre-merge gate is verified green against exact commit `93d0839` on a clean git checkout with zero untracked `.tmp.*` artifacts.
> - **Live Customer Production Launch**: **HARD `NO-GO`** (`VERIFIED = 0 / 288`). Promoting `93d0839` to `origin/main` consolidates audited code and CI teeth; it does **not** authorize live customer traffic or unholding `FEATURE_HELD_PENDING_035` / external payment rails until every Section 3 criterion flips to **`GO`**.
> - **Local Workspace Caveat**: `/app/applet` has **no `.git` directory** and reflects a pre-merge snapshot matching stale `origin/main` (`5e29188`). Remote `93d0839` metrics (`WIRED = 200/288`, `4/4 GREEN` remote CI, `12/12` Batch E2E, `initialCssGzBytes = 9,532 B`) must be re-verified directly on a fresh `git fetch origin` checkout of `93d0839` before merge; only script definitions (`ci.yml`, `ui-rollout-baseline.json`, `check-*.mjs`, `ProductShellView.tsx`) were directly inspected on disk here.

---

## 1. Pre-Merge Engineering Gate Table (`audit/v4-isolated-slices@93d0839` → `main`)

Every row below is **blocking**. A single `FAIL` or `UNVERIFIED` item on `93d0839` halts the merge to `origin/main`.

| # | Gate | Required Threshold / Contract | Branch Target (`93d0839`) | Exact Verification Command(s) |
|---|---|---|---|---|
| 1 | **Remote CI Suite** (`4/4 GREEN`) | `verify`, `Live-API` (`postgres16`), `GATE-A`, `GATE-B`, and `Playwright E2E` (`e2e` + `mobile`) all **GREEN** on `93d0839` (zero `continue-on-error`, zero skipped TAP tests) | `4/4 GREEN` *(verify on GH Actions run for `93d0839`)* | `gh run list --branch audit/v4-isolated-slices --commit 93d0839` and verify `.github/workflows/ci.yml` jobs pass without warnings/skips |
| 2 | **Batch Mount E2E** | All mounted Wave/Batch UI & route smoke specs execute and pass end-to-end against built `dist/` | `12/12` Batch mount E2E steps PASS | `npm run build && npm run test:e2e && npx playwright test e2e/mobile.spec.ts --project=mobile` |
| 3 | **TAP Silent-Skip Guard** | Zero empty TAP streams, zero `Bail out!`, zero skipped test suites | `0` silent skips | `node scripts/check-silent-skips.mjs --self-test` + pipe test runs through `node scripts/check-silent-skips.mjs` |
| 4 | **Secrets & Sink Scan (`SECRETS=0`)** | Zero hardcoded credentials, dangerous DOM sinks, dev `dist/`, or blueprint leaks in frontend bundle | `SECRETS=0` | `npm run build && node scripts/check-secrets.mjs --require-dist` |
| 5 | **Rollout & Blueprint Gates (`GATES=0`)** | Zero violations across `ui-kit` parity, legacy hex/Tailwind ratchets, touch-target floor, manifest integrity, and pending blueprints | `GATES=0` | `node ui-kit/scripts/generate-tokens.mjs --check && node scripts/check-ui-rollout-gates.mjs && npx tsx --test src/navigation/manifest.test.ts && node scripts/check-pending-blueprints.mjs` |
| 6 | **Initial CSS Gzip Budget** | Non-increasing ratchet: `bundle.initialCssGzBytes <= 9,724 B` (`scripts/ui-rollout-baseline.json`) | `9,532 B` (`+0 B`, `-192 B` headroom) | `npm run build && node scripts/check-ui-rollout-gates.mjs` (inspect `Bundle (gzipped): ... initialCss=...`) |
| 7 | **Server Bundle Exclusion** | Zero server-only imports (`pg`, `@cantoo/pdf-lib`, `libphonenumber-js`, `pino`, `invoicePdf`, `phoneValidation`) inside `dist/` | `0` matches in `dist/` | `grep -rnE "(pg-pool\|pg-protocol\|pg-connection-string\|from ['\"]pg['\"]\|node_modules/pg\|@cantoo/pdf-lib\|libphonenumber-js\|pino-http\|node_modules/pino\|from ['\"]pino['\"]\|invoicePdf\|phoneValidation\|server/logger)" dist/ dist/assets/*.js` (must exit `1`) |
| 8 | **Stray Temp File Hygiene** | Zero untracked or committed `*.tmp.*` artifacts anywhere in repo | `0` files | `find . -name '*.tmp.*' -not -path './node_modules/*' -not -path './.git/*'` + `git status --short` |
| 9 | **`RUNBOOK.md` Integrity** | `RUNBOOK.md` untouched vs base branch (`5e29188`) | `0` diff lines *(note: absent on local snapshot)* | `git diff --stat origin/main..origin/audit/v4-isolated-slices -- RUNBOOK.md` (must output empty) |
| 10 | **PG16 Migration & Restricted Role Check** | Double-apply idempotency + `app_runtime` (`NOINHERIT NOBYPASSRLS`) + D-19 sealed journals + D-17 webhook replay + RLS enforcement | `PASS` on PG16 | Execute `postgres16` job steps from `.github/workflows/ci.yml` including `db/migrations/*` (and promoted `db/migration-slices/*` if applicable) |

---

## 2. Honest Status Snapshot Table (`93d0839` Baseline)

> **Brutal Truth**: **`WIRED` means route/UI code is connected behind auth/session & PG16 contracts — it does NOT mean live-verified.** Until external vendors, legal/CA sign-offs, and field QA execute against production-like rails, **`VERIFIED` stays `0 / 288`**.

### 2.1 Portfolio Destination Coverage (`288` Total Manifest Destinations)

| Status Bucket | Count | Share of `288` | Meaning & Release Reality |
|---|---:|---:|---|
| **`WIRED`** | **200** | **69.44%** | Backend route + DB schema + UI panel wired with fail-closed auth/RLS/validation |
| **`VERIFIED`** | **0** | **0.00%** | **Zero** destinations cleared for live customer launch (`NO-GO` until Section 3 closes) |
| **`STUB` (Total)** | **88** | **30.56%** | Broken down into **`19 IP` + `26 SL` + `43 NA`** below |
| ↳ **`IP` (Integration Pending)** | **19** | 6.60% | Blocked on external vendor credentials / live HTTP execution adapters (Razorpay/RazorpayX, Meta WhatsApp + DLT SMS, KYB/Penny-drop, GST IRP, email) or missing production writers (`finance_worker_pay_terms`) |
| ↳ **`SL` (Slice-Locked / Held)** | **26** | 9.03% | Isolated or held slices awaiting safe unhold, migration promotion, or runtime flag flip (including `FEATURE_HELD_PENDING_035`) |
| ↳ **`NA` (Not Available / Planned)** | **43** | 14.93% | Still `PLANNED_BACKEND` / blueprint-only with no mounted runtime handler yet |
| **Total Manifest Surface** | **288** | **100.00%** | `200 WIRED + 88 STUB = 288` (`VERIFIED = 0`) |

### 2.2 Explicit Known Open Product & Architecture Items (Do Not Hide)

| # | Open Item | Current Observed Reality | Impact & Blocking Scope |
|---|---|---|---|
| 1 | **`WORKER` `<1024px` Mobile Navigation Gap** | In `src/views/ProductShellView.tsx`, `<AppShellRail>` is rendered inside `hidden lg:flex` (`>=1024px`). Viewports `<1024px` (phones & tablets used by 100% of field hospitality workers) lose the full left rail and depend solely on `<MobileBottomDock>` (4 primary items + `More` overflow drawer). Any worker sub-destination omitted from `dockPrimaryItems` / `dockOverflowItems` or deep-linkable only via rail cannot be ergonomically reached on `<1024px` viewports. | Blocks field worker adoption & Android field QA (`NO-GO` for worker launch until all `WORKER` destinations are reachable & regression-tested at `360px`–`1023px`) |
| 2 | **`admin.access.invitations` (`503 PROVIDER_UNAVAILABLE`)** | Invite-only onboarding link issuance/expiry fails closed with `503 PROVIDER_UNAVAILABLE` because no production transactional Email / DLT SMS / WhatsApp dispatch provider is wired with durable consent + outbox idempotency. | Admins cannot issue live external onboarding invitations without manual operator workaround |
| 3 | **`FEATURE_HELD_PENDING_035` (5 Blocked Invoice / Credit-Note + 4 `worker.earnings.*` Dependencies)** | Holds `admin.finance.credit-notes`, `buyer.invoices.fy-schedule`, `buyer.invoices.gst-downloads`, `buyer.invoices.credit-notes`, and `agency.settlements.invoices` behind `035_` PG16 promotion, `financeControlsApi.ts` mounting, Rule 46 serial generator convergence (`waveEApi.ts` `AO2627CN000001` vs `financeControlsApi.ts` `CN2627-00001`), monthly `periodMonth` export filter fix (`LIMIT 100` truncation gap), live GST IRP signing, **CA sign-off (`PENDING_PROVISION`)**, and zero production writer on `finance_worker_pay_terms`. | Blocks GST self-serve invoices, credit/debit notes, Tally/Zoho exports, and itemized `worker.earnings.*` DBT statements (`NO-GO` for statutory finance) |
| 4 | **`034_` / `035_` / `037_` / `038_` Runtime Wiring** | Isolated slice routers (`governanceSettingsApi.ts`, `financeControlsApi.ts`, `v4FinalAgencyOpsApi.ts`, `remainingOps038Api.ts`) and `db/migration-slices/` require explicit promotion/mounting in `server/index.ts` and `db/migrations/` where not yet unified on `main`. | Leaving slices unmounted preserves `503`/`404` fail-closed safety until unhold gates pass |

---

## 3. `NO-GO → GO` Flip Criteria Checklist (Production Launch Gate)

Production launch remains **`NO-GO`** until **100%** of the items below are completed with signed evidence attached.

### 3.1 External Vendor Credentials, Adapters & Fail-Closed Guards (Zero Secrets in Git)

- [ ] **Razorpay Standard Payments (`buyer.invoices.payment-status`, `admin.adapters.payments`)**:
  - Provision live `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and dedicated `RAZORPAY_PAYMENTS_WEBHOOK_SECRET` (strictly distinct from `RAZORPAY_WEBHOOK_SECRET`).
  - Implement server-side DB payable verification (replacing `503 PAYABLE_VERIFICATION_REQUIRED`) and durable `atithi_v14.webhook_events` + `payload_sha256` replay persistence on `POST /api/integrations/razorpay/payments/webhook` (replacing `503 DURABLE_STORE_REQUIRED`).
  - Verify ₹1 live capture, duplicate webhook idempotency (`200`), payload mismatch rejection (`409`), and invalid HMAC rejection (`401`).
- [ ] **RazorpayX / NPCI Direct Bank DBT (`admin.approvals.payout-releases`, `admin.finance.payout-batches`, `admin.finance.dead-letter`, `agency.settlements.{summary,holds}`, `worker.earnings.*`)**:
  - Provision live `RAZORPAYX_KEY_ID`, `RAZORPAYX_KEY_SECRET`, `RAZORPAYX_ACCOUNT_NUMBER`, `RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_WEBHOOK_TENANT_MAP`, and `REQUIRE_DURABLE_WEBHOOK_STORE=true`.
  - Implement `RazorpayXLiveAdapter` + `DEAD_LETTER` (`[SUBMISSION_UNKNOWN_QUARANTINED]`) status-reconciliation poller without blind retries.
  - Implement the atomic **production writer** for `atithi_product_v1.finance_worker_pay_terms` alongside `worker_payout_trackers` (`worker_fee_paise = 0`, `settlement_channel = 'DIRECT_BANK_DBT'`, `walletSupported = false`, strict `^X{2,8}[0-9A-Za-z]{2,6}$` bank mask replacing `'****0000'`).
  - Verify controlled ₹100 internal staff DBT end-to-end with `Maker != Checker` + consumed MFA `admin_step_up_grants` (`<= 300s`) and UTR webhook reconciliation.
- [ ] **TRAI DLT SMS & Meta WhatsApp Cloud (`admin.adapters.messaging`, OTP, Shift Alerts)**:
  - Complete **TRAI DLT** entity registration (`PE ID`), approved SMS headers (`Sender ID`), and template IDs for English, Telugu, Hindi, Tamil, Kannada; configure SMS gateway credentials (`MSG91_*` / `TRAI_DLT_*`).
  - Provision Meta WhatsApp Cloud (`WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_WABA_ID`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN`), wire DB-backed consent + idempotency store (replacing `503 PERSISTENT_CONSENT_AND_IDEMPOTENCY_REQUIRED` & `503 DURABLE_STORE_REQUIRED`), complete sandbox soak (`WHATSAPP_SANDBOX_MODE=true`), and then enable `WHATSAPP_PRODUCTION_ENABLED=true`.
- [ ] **Aadhaar / eKYC / Bank Penny-Drop (`agency.onboarding.bank`, Worker KYC)**:
  - Provision UIDAI-compliant eKYC / DigiLocker / MCA KYB + NPCI penny-drop credentials (`KYB_PROVIDER_API_KEY`, `KYB_WEBHOOK_SECRET`, `SERVER_KYC_PEPPER`).
  - Replace `501 PROVIDER_EXECUTION_DISABLED` stub in `remainingOps038Api.ts` and verify zero raw Aadhaar numbers, PANs, or full bank account numbers ever persist in Postgres or logs.
- [ ] **Transactional Email (`admin.access.invitations`, Invoice Dispatch, Audit Alerts)**:
  - Provision SPF/DKIM/DMARC-verified email provider credentials + durable outbox worker so `admin.access.invitations` cleanly flips from `503 PROVIDER_UNAVAILABLE` to audited, expiring invite delivery.
- [ ] **GST IRP (NIC e-Invoice) (`FEATURE_HELD_PENDING_035`)**:
  - Provision `GST_IRP_CLIENT_ID`, `GST_IRP_CLIENT_SECRET`, `GST_IRP_GSTIN`, wire live IRN + signed QR generation, unify `formatRule46Serial()`, and fix `POST /exports/generate` monthly `periodMonth` filtering before removing `'DRAFT - NOT CA APPROVED'` watermark.

### 3.2 Statutory, Compliance & Security Sign-Offs

- [ ] **Chartered Accountant (CA) Sign-Off (`CA_SAC_TDS_SIGN_OFF`)**: Written CA approval on HSN/SAC `998519` & hospitality slabs, CGST/SGST vs IGST place-of-supply logic, Rule 46 sequential numbering (`<= 16` chars), Section 194C/194J TDS rates & challan tracking, zero-fee worker DBT treatment, and Tally XML / Zoho Books CSV export fidelity.
- [ ] **DPDP Act 2023 Sign-Off**: Legal/DPO approval of notice & granular consent capture, withdrawal workflows (`dpdp_consents`, `dpdp_requests`, `dpdp_request_outcomes`), Grievance Officer SLA, erasure/retention purge jobs, and PII masking across all tables and telemetry.
- [ ] **Independent VAPT Closure**: External penetration test report covering auth/cookie sessions (`023_`/`033c_`), `ADMIN` MFA step-up (`024_`), PG16 cross-tenant RLS (`app_runtime`), Maker!=Checker enforcement, webhook HMAC/replay resistance, file/PDF/CSV formula injection (`escapeFormulae: true`), and SSRF blocking — **0 Critical / 0 High** open findings.

### 3.3 Native Language, Mobile & Resilience Verification

- [ ] **Native `TE / HI / TA / KN` Linguistic QA**: Native speaker sign-off across all 4 regional languages (`Telugu`, `Hindi`, `Tamil`, `Kannada`) + English for UI labels, dynamic interpolation, statutory/GST terms, DLT SMS & WhatsApp templates, and zero untranslated English bleed on `WORKER` & `AGENCY` flows.
- [ ] **Android Field QA (Real Devices, `<1024px`)**: Physical device pass on budget Android (`360x800`, Chrome Mobile, spotty 3G/4G):
  - Resolve `WORKER` `<1024px` mobile navigation gap (`ProductShellView.tsx` `hidden lg:flex` rail vs `MobileBottomDock` / `More` drawer reachability for all worker destinations),
  - Verify QR camera clock-in/out, offline queue sync & duplicate-scan recovery, Supervisor Sign-Off canvas, and >= 44px touch targets.
- [ ] **Production PG16 & PITR Restore Drill**:
  - Verify production PostgreSQL 16 runs application traffic strictly under non-superuser `NOINHERIT NOBYPASSRLS` role (`app_runtime`) with `ENABLE + FORCE ROW LEVEL SECURITY` on all tenant tables.
  - Execute a **live timed Point-In-Time Recovery (PITR) restore** from encrypted WAL/base backup to an isolated verification instance, confirming `RPO <= 5 min`, `RTO <= 30 min`, schema integrity, and clean `app_runtime` query execution post-restore.

---

## 4. Non-Destructive Cutover & Rollback Procedure

> **Rules**: **Zero `git push --force`**, **zero history rewrites**, **zero destructive DB `DROP` / `TRUNCATE`**. Preserve every commit SHA for audit traceability.

### 4.1 Pre-Cutover Verification (Fresh Clean Clone)

```bash
# 1. Fetch exact remote refs cleanly (never work from stale local state)
git fetch origin --prune

# 2. Confirm exact expected SHAs (abort if either ref drifted unexpectedly)
git rev-parse origin/main
# Expected: 5e29188...
git rev-parse origin/audit/v4-isolated-slices
# Expected: 93d0839...

# 3. Verify RUNBOOK.md is untouched and no stray .tmp.* files exist on 93d0839
git checkout --detach origin/audit/v4-isolated-slices
git diff --stat origin/main..HEAD -- RUNBOOK.md
find . -name '*.tmp.*' -not -path './node_modules/*' -not -path './.git/*'

# 4. Run full local engineering gate stack on exact 93d0839
npm ci
npm run lint
node ui-kit/scripts/generate-tokens.mjs --check
npm run build
node scripts/check-ui-rollout-gates.mjs
npx tsx --test src/navigation/manifest.test.ts
node scripts/check-pending-blueprints.mjs
node scripts/check-secrets.mjs --require-dist
node scripts/check-silent-skips.mjs --self-test
```

### 4.2 Non-Destructive Promotion to `origin/main`

```bash
# 1. Create an annotated pre-cutover snapshot tag on current origin/main (5e29188)
git checkout -B main origin/main
git tag -a pre-cutover-main-5e29188 -m "Pre-cutover safety tag before promoting 93d0839"
git push origin pre-cutover-main-5e29188

# 2. Merge via protected PR (preferred) OR non-fast-forward merge commit (never --force, never squash-erase audit trail)
git merge --no-ff origin/audit/v4-isolated-slices -m "Merge origin/audit/v4-isolated-slices (93d0839) into main"

# 3. Push main cleanly (will abort if remote moved concurrently)
git push origin main
```

### 4.3 Post-Merge Verification

```bash
# 1. Confirm 4/4 CI workflows go GREEN on the new main merge commit
gh run watch --exit-status

# 2. Verify live / staging health (while keeping gated/035 flags held until Section 3 closes)
curl -fsS https://<target-host>/api/health
# Confirm gated routes fail closed (503/501) rather than leaking mock 200s
```

### 4.4 Non-Destructive Rollback Procedure (If Post-Merge CI or Staging Regresses)

1. **Revert Code Without Rewriting History**:
   ```bash
   git fetch origin
   git checkout -B main origin/main
   # Create a clean revert commit targeting the merge commit (-m 1 keeps main parent)
   git revert -m 1 --no-edit <MERGE_COMMIT_SHA>
   git push origin main
   ```
   *(Verify `git diff pre-cutover-main-5e29188..HEAD` is empty once CI completes.)*
2. **Database Recovery (Additive Migrations Only)**:
   - Never run destructive `DROP` or `db/rollback.sql` against production data.
   - If a newly promoted migration introduced a schema defect before writes, restore from the pre-cutover **PG16 PITR snapshot** taken immediately before applying migrations; otherwise, keep additive schema forward-compatible and deploy the reverted app image (`pre-cutover-main-5e29188`).
3. **Post-Rollback Verification**:
   - Confirm `4/4` CI green on revert commit, `/api/health` returns `200`, and active sessions / `app_runtime` RLS checks pass cleanly.
