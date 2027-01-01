# AtithiOps V4 — Production Cutover Go / No-Go Checklist

Authoritative pre-cutover checklist cleanly separating **completed automated engineering gates** from **remaining external human, vendor, legal, and native-localization gates** before flipping production DNS / load-balancer traffic.

---

## 1. Completed Automated Engineering Gates (`GO` Verified in Repo)

| Control Domain | Verified Status | Verification Evidence |
|---|---|---|
| Production Security & Multi-Tenancy | **DONE (`P0 = 0 / P1 = 0`)** | Forced-RLS `withTenantTx`, `app_runtime` `NOINHERIT NOBYPASSRLS`, keyset `1..100`, integer `BigInt` paise conservation, zero `SYSTEM`/`OPERATOR` role in product routes, `scripts/check-secrets.mjs --require-dist` |
| API Contracts & Public Surfaces | **DONE (`31/31` + support intake)** | `9` public catalog + `7` Buyer + `7` Agency + `1` Admin + `7` Worker routes fail-closed (`401`/`403`/`405`) + `v4PublicSupportTicketGuard` + `v4OpenApiContractVerifier` |
| PostgreSQL 16 & Worker Invariants | **DONE (`41+/42` PG16)** | Migrations `001..033` idempotent, `worker_fee_paise === '0'` permanently (direct DBT, no worker wallet), D-19 sealed journals, D-17 webhook replay locks |
| Runtime Safety, Env & Cutover Probe | **DONE** | `PAYMENT_PROVIDER=UNCONFIGURED` default enforced (`v4EnvAndSecretLeakVerifier`), `v4SloAndAlertThresholds`, `v4FeatureFlagRolloutGuard`, and `v4DeploymentSmokeCheck` (`<= 250ms`, headers, `401` probe) |

---

## 2. External Human / Vendor / Legal / i18n Gates (Required Before Live Traffic)

| Gate | Owner | Required Exit Criteria |
|---|---|---|
| **Wave C UI Polishing & A11y (`15:01 IST`)** | Frontend / Design | Close all `12` `UNLABELED_INPUT` hits (`CoreOpsPanel.tsx`, `DisputesOpsPanel.tsx`, `PrototypeView.tsx`), verify `390x844` + `1440x900` Light-Mode renders (`docs/A11Y_STATIC_REMEDIATION_GUIDE.md`) |
| **Remote GitHub CI `3/3 GREEN`** | Platform / CI | `verify`, `postgres16`, and `e2e` workflows all green on latest PR commit for `origin/audit/v4-isolated-slices` (`docs/REMOTE_CI_3OF3_RUNBOOK.md`) |
| **`22` `WIRED` Matrix Promotion** | Navigation / QA | Promote `INTEGRATION_PENDING` destinations across Buyer (`7`), Agency (`7`), Admin (`1`), Worker (`7`) after live PG16 + Playwright verification |
| **RazorpayX Live Credentials** | Finance / Infra | Provision corporate KYC, funded payout account, live key/secret & webhook secrets in KMS/Secret Manager (never git); keep `PAYMENT_PROVIDER=UNCONFIGURED` until signed off |
| **EPFO & ESIC Verification** | Compliance / Infra | Configure production employer/establishment & UAN verification credentials and verify timeout fallbacks |
| **WhatsApp Business & DLT SMS** | Messaging / Ops | Provision Meta WABA ID, phone number ID, app secret, TRAI DLT approved templates (`WHATSAPP_PRODUCTION_ENABLED=true` only after sandbox soak) |
| **eKYC Provider Integration** | Identity / Legal | Provision UIDAI-compliant verification partner API creds, pepper rotation (`v4KeyRingManager`), and zero-Aadhaar-persistence audit |
| **GST & Tally Rule 46 Sign-Off** | Chartered Accountant | Sign off SAC `9985`/`9997` classification, CGST/SGST vs IGST logic, TDS/TCS withholding formulas, and Tally purchase voucher CSV schema |
| **DPDP Act 2023 Legal Sign-Off** | Legal / DPO | Designate DPO contact, approve multi-language DPDP notice & Rule 14 grievance SLA, finalize statutory payroll retention schedule (`v4DpdpConsentLedger`) |
| **Native 5-Locale QA (`TE / HI / TA / KN`)** | Localization / Ops | Native linguistic review for Telugu (`te`) & Hindi (`hi`), plus complete Tamil (`ta`) & Kannada (`kn`) translation packs verified via `v4MultiLangI18nParityGuard` |

---

## 3. Cutover Execution Sequence (DNS / Load-Balancer Flip)

1. **Deploy container** behind load balancer dark pool with `PAYMENT_PROVIDER=UNCONFIGURED`, `MAINTENANCE_MODE=false`, `REQUIRE_DURABLE_WEBHOOK_STORE=true`.
2. **Execute pre-cutover smoke check** via `runDeploymentSmokeCheck({ baseUrl, requireDatabaseConnected: true, requireHsts: true })`:
   - Confirm `/api/health` (`200`, `paymentMode === "UNCONFIGURED"`, `databaseConnected === true`), `/api/v1/public/catalog` (`200`), unauthenticated protected probe (`401`), headers (`nosniff`, `DENY`, zero `X-Powered-By`), and latency `<= 250ms` -> status MUST be **`GO`**.
3. **Flip DNS / ALB weighted target (`5% -> 25% -> 100%`)** following `docs/CANARY_ROLLOUT_PLAYBOOK.md`.
4. **Monitor 15-minute soak** via `v4SloAndAlertThresholds` (`p95 <= 250ms`, `5xx <= 0.5%`, `0` worker-fee `P0_PAGE`); trigger instant rollback (`docs/INCIDENT_RESPONSE_AND_ROLLBACK_RUNBOOK.md`) on any breach.
