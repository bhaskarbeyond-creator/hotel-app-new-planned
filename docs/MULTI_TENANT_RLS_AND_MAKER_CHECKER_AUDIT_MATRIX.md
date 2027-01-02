# AtithiOps V4 — Multi-Tenant RLS, `Maker != Checker` & MFA Step-Up Audit Matrix

> **Target Baseline:** AtithiOps V4 (`HEAD = 75a6d31`)  
> **Scope:** Comprehensive negative & positive security test matrix covering PostgreSQL 16 `ENABLE + FORCE ROW LEVEL SECURITY`, `app_runtime NOBYPASSRLS`, missing `app.tenant_id` (`42501`), cross-tenant `403`/`404` isolation, cross-org `Maker != Checker`, and single-use `X-MFA-Step-Up` revocation across all **4 authenticated roles (`ADMIN`, `BUYER`, `AGENCY`, `WORKER`)**.  
> **Workspace Caveat (`5e29188` vs `75a6d31`):** Local snapshot inspection ran against stale `origin/main` (`5e29188`). Core PG16/MFA/RLS modules cited (`server/db.ts`, `server/adminMfa.ts`, `server/v4RlsPolicyVerifier.ts`, `server/waveXApi.ts`, `server/v4PendingAgencyApi.ts`) exist on `5e29188`; `75a6d31`-only additions remain `UNVERIFIED` locally until executed against live PG16 (`app_runtime`) on the `75a6d31` build.

---

## 1. PostgreSQL 16 `FORCE RLS`, `app_runtime NOBYPASSRLS` & Missing `app.tenant_id` (`42501`)

All runtime handlers must execute inside `withTenantTx` (`server/db.ts:84-114`) using restricted role `app_runtime` (`SET LOCAL ROLE app_runtime`, `SELECT set_config('app.tenant_id', $1, true)`).

| Test ID | Invariant / Attack Vector | Execution Preconditions & Probe | Expected Outcome (Fail-Closed) |
| --- | --- | --- | --- |
| **RLS-01** | **`app_runtime NOBYPASSRLS` Role Privileges** | Inspect `pg_roles` for `app_runtime` and probe runtime pool health when a pool connects as `SUPERUSER` or `BYPASSRLS`. | `rolsuper = false`, `rolbypassrls = false`, `rolcreatedb = false`, `rolcreaterole = false`; `SELECT`/`INSERT`/`UPDATE` only (zero `DELETE`/`TRUNCATE`). Unsafe DB roles abort requests with **`503 DB_ROLE_UNSAFE`**. |
| **RLS-02** | **`ENABLE + FORCE ROW LEVEL SECURITY` DDL Coverage** | Query `pg_class` & `pg_policies` across all `atithi_v14` tenant-owned tables (`relkind = 'r'` with `tenant_id` column). Run `v4RlsPolicyVerifier`. | **100%** of tenant tables have `relrowsecurity = true` **and** `relforcerowsecurity = true`, plus active `CREATE POLICY` referencing `NULLIF(btrim(current_setting('app.tenant_id', true)), '')::uuid`. Zero `NO FORCE ROW LEVEL SECURITY`. |
| **RLS-03** | **Missing `app.tenant_id` (`SQLSTATE 42501`)** | Connect as `app_runtime` without calling `set_config('app.tenant_id', ...)`: (a) run `INSERT`/`UPDATE` on a forced-RLS tenant table, (b) run `SELECT`, (c) call `withTenantTx` with invalid/empty `tenantId`. | (a) Write aborts immediately with **`SQLSTATE 42501`** (`insufficient_privilege` / RLS policy violation); (b) `SELECT` returns **`0` rows**; (c) `withTenantTx` throws `INVALID_TENANT_ID` **before `BEGIN`**. |
| **RLS-04** | **Cross-Tenant Transaction Pin Mismatch (`42501`)** | Inside an `app_runtime` transaction scoped to `tenant_A` (`set_config`), attempt `INSERT`/`UPDATE` carrying `tenant_id = tenant_B`. | PostgreSQL `WITH CHECK` policy rejects the write atomically with **`SQLSTATE 42501`**; transaction rolls back cleanly (`ROLLBACK`). |
| **RLS-05** | **Tx-Local Scope Reset (`is_local = true`)** | Execute Tenant A request inside `withTenantTx`, release client back to pool, then run a bare pool query without `set_config`. | `current_setting('app.tenant_id', true)` is empty (`NULL`/blank) on pooled client reuse — zero cross-request tenant bleed. |

---

## 2. Cross-Tenant `403`/`404` & Multi-Property Isolation Matrix (All 4 Roles)

Every role operates strictly inside its own authenticated `tenantId` (zero `SYSTEM` role accepted). Cross-tenant resource lookups must never confirm foreign resource existence (`404` or `403`, zero leaked rows).

| Test ID | Caller Role | Cross-Tenant / Cross-Property Attack Probe | Expected HTTP Status & Isolation Invariant |
| --- | --- | --- | --- |
| **ISO-A1** | **`ADMIN`** (Tenant A) | Probe Tenant B booking, approval item, compliance doc, DPDP request, or invoice UUID via `/api/v1/*` and `/api/v1/approvals/*` / `/api/v1/safety/*`. | **`404 NOT_FOUND`** / **`403 FORBIDDEN`** with zero Tenant B fields or existence disclosure; PG16 `app_runtime` returns `0` rows. |
| **ISO-A2** | **`ADMIN`** (Tenant A) | Replay a signed pagination cursor (`v4PaginationCursorCodec`) minted under Tenant B against a Tenant A list endpoint. | **`400 INVALID_CURSOR`** / **`403`** — tenant-bound HMAC/scope check rejects cross-tenant cursor replay. |
| **ISO-B1** | **`BUYER`** (Hotel A, Prop 1) | Read or mutate (`PUT /api/v1/bookings/:id/assignments`, muster edits, commercial terms) a booking belonging to **Tenant B** OR to **Tenant A Property 2** when only `[Prop 1]` is in `delegatedPropertyIds`. | **`404`** / **`403 PROPERTY_NOT_DELEGATED`** (`CROSS_TENANT_FORBIDDEN`); conflicting `x-property-id` header vs query returns **`403 PROPERTY_HEADER_CONFLICT`**. |
| **ISO-B2** | **`BUYER`** (Hotel A) | Call `AGENCY`-only or `ADMIN`-only terminal approval/safety endpoints (e.g., appeals list or `ADMIN` DPDP decision). | **`403 FORBIDDEN`** (RBAC role gate blocks before DB read; zero PII `display_name` in session projections). |
| **ISO-G1** | **`AGENCY`** (Agency A) | Fetch or submit standby quotes, swap offers, compliance vault docs, or CSV crew dispatch against a booking/agency belonging to **Agency B** or an unassigned hotel tenant. | **`403 FORBIDDEN`** / **`404 NOT_FOUND`**; Agency A cannot enumerate or overwrite Agency B crew rosters or UTR settlement targets. |
| **ISO-W1** | **`WORKER`** (Worker A) | Attempt `POST /api/v1/assignments/:id/clock` or standby offer accept/decline on an assignment belonging to **Worker B** (same or different tenant), or replay a `v3` gate QR across tenants/venues. | **`403 FORBIDDEN`** / **`404 NOT_FOUND`** on foreign assignment; **`409 QR_ALREADY_USED`** on single-use `jti` replay; **`403`/`400`** on venue/tenant mismatch inside `v3` token. |
| **ISO-W2** | **`WORKER`** | Probe B2B `/api/v1/commercial/*` invoices/credits, `/api/v1/approvals/*` inbox, or `ADMIN` user directory endpoints. | **`403 FORBIDDEN`** (`WORKER_INVOICE_FORBIDDEN` / role exclusion); zero access to B2B credits or other workers' payout/KYC data. |

---

## 3. Cross-Org `Maker != Checker` Matrix (`ADMIN`, `BUYER`, `AGENCY`, `WORKER`)

Sensitive workflows enforce dual-actor governance in **both** Express handlers (`403 SELF_APPROVAL_FORBIDDEN`) **and** PostgreSQL `CHECK` / trigger constraints (`SQLSTATE 23514`), ensuring `checkerUserId !== makerUserId` (and cross-org independence where mandated).

| Test ID | Workflow / Surface | Negative Probe (Same Actor / Unauthorized Role) | Positive Cross-Actor Verification |
| --- | --- | --- | --- |
| **MC-01** | **Unified Approvals Inbox (`030_v4_08f1`)** | 1. `ADMIN` Maker tries `POST /api/v1/approvals/:id/decide` on own submitted item -> **`403 SELF_APPROVAL_FORBIDDEN`** (and DB `CHECK` blocks direct SQL override).<br>2. `WORKER` calls `/api/v1/approvals/*` -> **`403`**. | Distinct `ADMIN` Checker (`checker !== maker` + valid `X-MFA-Step-Up` where required + CAS `expectedRowVersion`) returns **`200`**. |
| **MC-02** | **Agency Compliance Vault (`025_v4_08s4`)** | `AGENCY` user who uploaded PF/ESIC/PAN/License doc attempts to approve/reject their own review item, or `AGENCY` tries to self-certify compliance status -> **`403`**. | Independent `ADMIN` Checker verifies masked compliance doc using **`X-MFA-Step-Up`** -> **`200`**. |
| **MC-03** | **OT Corrections & Muster Close (`BUYER` <-> `AGENCY`)** | 1. `BUYER` Captain who raised OT/attendance adjustment (`Maker`) attempts to approve the same edit -> **`403 SELF_APPROVAL_FORBIDDEN`**.<br>2. `WORKER` attempts to approve OT/muster -> **`403`**. | Distinct authorized `BUYER` Checker approves edit (`row_version` increments cleanly); post-`FINANCE_APPROVED` locks further edits (`409`). |
| **MC-04** | **Safety Incidents, Worker Appeals & DPDP (`031_v4_08h1`)** | 1. `AGENCY` files punctuality/no-show appeal (`Maker`) and tries to decide/close it -> **`403`**.<br>2. `WORKER` files DPDP `ERASURE` or appeal and probes terminal `/decide` -> **`403`**.<br>3. Same `ADMIN` tries to open and close a case -> **`403`** + DB constraint block. | Independent `ADMIN` Checker (`checker !== maker` + `X-MFA-Step-Up`) resolves eligible item; `legal_hold` / `statutory_retention_until` returns **`409 LEGAL_HOLD_ACTIVE` / `STATUTORY_RETENTION_ACTIVE`**. |
| **MC-05** | **Disputes & >15m Basement Outage Sign-Off** | Dispute submitter (`BUYER`/`AGENCY`) or outage `Maker` attempts terminal resolution / sign-off on own record -> **`403 SELF_APPROVAL_FORBIDDEN`**. | Independent `Checker` resolves with CAS `expectedRowVersion` (`409 VERSION_CONFLICT` on stale version) and append-only audit row. |

---

## 4. Single-Use `X-MFA-Step-Up` Enforcement & Revocation Matrix

Terminal `ADMIN` mutations enforce action-bound 5-minute (`300s`), single-use `X-MFA-Step-Up` grants (`server/adminMfa.ts`) backed by atomic SQL `UPDATE ... SET consumed_at = NOW() WHERE ... AND consumed_at IS NULL`.

| Test ID | Role & Scenario | Probe Details | Expected Status & Revocation Guarantee |
| --- | --- | --- | --- |
| **MFA-01** | **`ADMIN` — Missing Header** | Call `POST /api/v1/approvals/:id/decide`, `POST /api/v1/safety/incidents/:id/decide`, `POST /api/v1/safety/dpdp/requests/:id/decide`, or admin role mutation without `X-MFA-Step-Up`. | **`403 MFA_STEP_UP_REQUIRED`** (or unenrolled admin fails closed to MFA enrollment). |
| **MFA-02** | **`ADMIN` — Expired Grant (`> 300s`)** | Mint valid `X-MFA-Step-Up` grant, advance clock / wait past `STEP_UP_TTL_SEC = 300`, then submit terminal decision. | **`403 STEP_UP_EXPIRED`** / **`MFA_STEP_UP_EXPIRED`** — zero grace bypass. |
| **MFA-03** | **`ADMIN` — Wrong Action Scope** | Mint `X-MFA-Step-Up` bound to action `SAFETY_TERMINAL_DECIDE`, replay it against `UNIFIED_APPROVAL_DECIDE` (or admin directory role change). | **`403 STEP_UP_INVALID`** — step-up grant remains unusable outside its bound intent. |
| **MFA-04** | **`ADMIN` — Single-Use & Concurrent Race Revocation** | 1. Execute valid decision -> `200`, then immediately replay same `X-MFA-Step-Up` token.<br>2. Fire 5 concurrent `Promise.all` requests sharing the same fresh `X-MFA-Step-Up` token. | 1. Replay returns **`403 STEP_UP_ALREADY_CONSUMED`**.<br>2. Atomic `consumed_at IS NULL` lock permits **max `1` `200`**; remaining 4 requests fail closed (`403`/`409`). |
| **MFA-05** | **`ADMIN` — Session Logout, Epoch Bump & 5-Strike Lockout** | 1. Log out (`__Host-ao_session` revoked) or bump MFA `epoch` (re-enroll/recover) and replay a previously issued `X-MFA-Step-Up` token.<br>2. Submit `5` wrong 6-digit TOTP codes. | 1. Previously issued session & unconsumed step-up grants become unusable (`401`/`403`).<br>2. `5` invalid TOTP attempts trigger **15-minute lockout (`900s`)** cleanly (`423`/`429`/`403`). |
| **MFA-06** | **`BUYER` / `AGENCY` / `WORKER` — Cross-Role Step-Up Probe** | Non-`ADMIN` sessions (`BUYER`, `AGENCY`, `WORKER`) attempt to mint or replay an `ADMIN` `X-MFA-Step-Up` header on `ADMIN`-only routes. | **`403 FORBIDDEN`** — step-up tokens never elevate RBAC role permissions. |
| **MFA-07** | **`WORKER` / Coordinator — `112` SOS Exception Check** | Trigger SOS alert (`POST /api/v1/safety/sos`) and responder immediate SOS acknowledgment without MFA enrollment or `X-MFA-Step-Up`. | **`201`/`200` immediate success** — life-safety SOS logging & initial ack **never** block on MFA delay. |

---

## 5. Safe PG16 Audit Verification Commands

Run strictly against live PostgreSQL 16 as restricted `app_runtime` (never mock repositories, never `SUPERUSER`/`BYPASSRLS`):

```bash
# 1. Verify PG16 app_runtime least privilege + ENABLE/FORCE ROW LEVEL SECURITY on every tenant_id table
psql "$DATABASE_URL_ADMIN" -c "\
  SELECT rolname, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'app_runtime';"

psql "$DATABASE_URL_ADMIN" -c "\
  SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity \
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace \
  WHERE n.nspname = 'atithi_v14' AND c.relkind = 'r' \
  ORDER BY 1;"

# 2. Run RLS verifier, admin MFA, unified approvals, and safety/DPDP suites against live PG16
DATABASE_URL="postgresql://app_runtime:<password>@127.0.0.1:5432/<db>" \
  npx tsx --test server/v4RlsPolicyVerifier.test.ts server/adminMfa.test.ts \
  server/unifiedApprovalsApi.test.ts server/safetySosApi.test.ts
```
