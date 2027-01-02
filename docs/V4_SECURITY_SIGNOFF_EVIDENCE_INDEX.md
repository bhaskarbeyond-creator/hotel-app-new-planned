# AtithiOps V4 — Security Sign-Off Evidence Index (`docs/V4_SECURITY_SIGNOFF_EVIDENCE_INDEX.md`)

**Target Audit Revision:** `origin/audit/v4-isolated-slices` (`fb0231a`) · **Coverage:** `WIRED = 202 / 288 (70.14%)` · **Live Launch Status:** `VERIFIED = 0 / 288` (**`NO-GO`**)

> **Auditor Disclosure (Local Workspace vs `fb0231a`)**
> - Static controls (`0 ON DELETE CASCADE`, `0 VITE_*` references, `scripts/check-secrets.mjs`, `server/productApi.ts`, `server/adminMfa.ts`, `server/waveRApi.ts`, `server/waveOApi.ts`, and `db/migrations/001`–`034` + `035`/`037`/`038` slices) were verified directly on disk.
> - Cross-check `fb0231a`-specific branch assertions (`202/288`, `display_name` stripped from session list, `RAW_AADHAAR_RE` UUID false-positive fix, `prod P0=0 / P1=0`) directly against commit `fb0231a` in GitHub before formal external VAPT sign-off.

---

## 1. Authentication, MFA, CSRF & Step-Up Controls

| Control | Implementation & Enforcement Mechanism | Evidence Artifacts / Anchors |
|---|---|---|
| **Durable Session Auth** | HTTP-only `__Host-ao_session` cookie (and server-verified Bearer compatibility) backed by PostgreSQL `sessions` / `cookie_sessions`. Missing, expired, or revoked sessions fail closed `401`. | `server/cookieSession.ts`, `server/productApi.ts`, `db/migrations/023_v4_08a1_cookie_sessions.sql`, `db/migrations/033c_v4_08s5_s6_hardening.sql`, `server/cookieSession.test.ts` |
| **Origin + Session-Bound CSRF** | Mutating cookie-authenticated requests verify exact allowlisted `Origin` and timing-safe session-bound `X-CSRF-Token` **before** extending sliding idle timeout (`403 CSRF_INVALID` on mismatch/absence). | `server/productApi.ts`, `server/standbyReplacementApi.ts`, `server/remainingOps038Api.ts`, `server/financeControlsApi.test.ts` |
| **Admin MFA & `X-MFA-Step-Up`** | `ADMIN` enrollment & TOTP verification with encrypted secrets (`ADMIN_MFA_ENC_KEY`) and single-use `X-MFA-Step-Up` grants (`admin_step_up_grants`, `<= 300s` TTL). | `server/adminMfa.ts`, `db/migrations/024_v4_08a3_mfa_step_up.sql`, `db/migrations/033c_v4_08s5_s6_hardening.sql`, `server/adminMfa.test.ts` |
| **Cross-Org `Maker != Checker`** | Sensitive decisions require distinct `maker_user_id != checker_user_id`, valid role scope, row locks, and consumed `mfa_grant_id` enforced at both API and PostgreSQL trigger/CHECK level. | `server/unifiedApprovalsApi.ts`, `db/migrations/030_v4_08f1_unified_approvals.sql`, `db/migrations/034_v4_08h3_settings_governance.sql` |

---

## 2. Database Isolation, Immutability & Financial Integrity

| Control | Implementation & Enforcement Mechanism | Evidence Artifacts / Anchors |
|---|---|---|
| **`app_runtime` Least Privilege** | Queries execute inside `withTenantTx` using restricted PG16 role `app_runtime` (`NOINHERIT NOBYPASSRLS`). Fails closed `503 DB_ROLE_UNSAFE` if `rolsuper` or `rolbypassrls` is true. | `server/db.ts`, `server/waveRApi.ts`, `server/waveOApi.ts`, `.github/workflows/ci.yml` |
| **`ENABLE` + `FORCE ROW LEVEL SECURITY`** | Tenant-scoped tables enforce `ENABLE` and `FORCE ROW LEVEL SECURITY` bound to `atithi_product_v1.require_tenant_id()`. | `db/migrations/004`–`034`, `db/migration-slices/035`, `037`, `038` |
| **Zero `ON DELETE CASCADE`** | `0` `ON DELETE CASCADE` clauses across `db/migrations/` and `db/migration-slices/`. Append-only `deny_row_mutation()` triggers block `UPDATE`/`DELETE`/`TRUNCATE`. | `db/migrations/`, `db/migration-slices/` |
| **`BigInt` Paise & `₹0` Worker Fee** | Monetary columns use `BIGINT` integer paise serialized as decimal strings (`^[0-9]+$`). DB `CHECK`s enforce `worker_fee_paise = 0`, `settlement_channel = 'DIRECT_BANK_DBT'`, and no worker wallet balance. | `db/migration-slices/035_v4_09a_finance_gst_tally.sql`, `server/financeControlsApi.ts`, `src/domain/payoutOutbox.ts` |

---

## 3. Zero-PII & Secret Hygiene Controls

| Control | Verified Security Posture | Evidence Artifacts / Anchors |
|---|---|---|
| **Session List `display_name` Stripped (`fb0231a`)** | Strips `display_name` PII from session listing responses and client schema (`productApiClient.ts` aligned in Arena #3 `85cd56b`). | `server/productApi.ts`, `server/productPgRepository.ts`, `src/components/ActiveSessionsPanel.tsx` |
| **`RAW_AADHAAR_RE` UUID False-Positive Masked** | Masks only complete UUID values under correlation keys (`requestId`/`traceId`/`correlationId`) with positive control proving planted Aadhaar/PAN/+91/DB-URI/Bearer/JWT/PEM still fail. | `e2e/v4PendingPublicCatalog.spec.ts` (`3df423f`) |
| **`SECRETS = 0` & Safe Bundle Exclusion** | Zero hardcoded live keys, zero dangerous DOM/eval sinks, zero blueprint leaks, and zero server-only modules inside `dist/`. | `scripts/check-secrets.mjs --require-dist` |
| **`0 VITE_*` Secrets** | Zero `VITE_*` client env variables across `src/`, `server/`, `.env.example`, and `index.html`. | `.env.example` |

---

## 4. Static vs Live Evidence Status (`fb0231a`)

| Audit Layer | Status | Scope & Honest Limitations |
|---|---|---|
| **Static Code, Schema & CI Security (`prod P0 = 0 / P1 = 0`)** | **VERIFIED** *(on `fb0231a` / CI)* | Auth/CSRF/MFA step-up, `app_runtime` + `FORCE RLS`, `0 CASCADE`, `BigInt` paise, `SECRETS=0`, `0 VITE_*` secrets. |
| **External VAPT** | **`PENDING`** | Independent third-party penetration test not yet completed. |
| **Live Vendor Credentials & Production E2E** | **`PENDING`** (`VERIFIED = 0 / 288`) | RazorpayX live DBT payouts, TRAI DLT SMS, Aadhaar/DigiLocker eKYC, email (`admin.access.invitations` → `503`), and GST IRP unprovisioned. |
| **Statutory / Regulatory Sign-Offs** | **`PENDING`** | Written CA sign-off (`CA_ESCROW_RECONCILIATION_SIGN_OFF` / SAC/TDS) and DPDP DPO sign-off remain open (`NO-GO`). |
