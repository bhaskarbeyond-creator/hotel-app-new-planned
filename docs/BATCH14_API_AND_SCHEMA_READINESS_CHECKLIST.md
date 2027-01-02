# Batch 14 API & Schema Readiness Checklist (`75a6d31`)

## Gate Posture
- **Baseline Revision:** AtithiOps V4 (`75a6d31` · `origin/audit/v4-isolated-slices`; live launch remains `NO-GO` / `VERIFIED = 0 / 288`).
- **Scope:** Mandatory engineering checklist before promoting any remaining `INTEGRATION_PENDING` (`19`) or `NOT_AVAILABLE` (`43`) destinations in Batch 14.

## 1. PG16 Schema, Privilege & RLS Proof (`C1–C7`)
- **`C1` — Double-Apply Idempotency:** Apply `db/migrations/*` + promoted Batch 14 slice twice back-to-back with `psql -v ON_ERROR_STOP=1` (`0` errors, `0 DROP`, `0 db/rollback.sql`).
- **`C2` — `app_runtime NOBYPASSRLS` Lock:** `NOINHERIT`, `rolsuper=false`, `rolbypassrls=false`, zero DDL ownership; 60s TTL `DB_ROLE_UNSAFE` (`503`) guard rejects escalated roles.
- **`C3` — `ENABLE + FORCE ROW LEVEL SECURITY`:** Every tenant-scoped table enables `ENABLE + FORCE RLS`, fail-closed `require_tenant_id()`, raises SQLSTATE `42501` when `app.tenant_id` absent/empty/cross-tenant.
- **`C4` — Zero Cascading Deletes (`0 CASCADE`):** `grep -i 'ON DELETE CASCADE'` = `0` matches.
- **`C5` — Economic & Precision Invariants:** `BigInt` paise `>= 0`, `CHECK (worker_fee_paise = 0)` (`23514`), `DIRECT_BANK_DBT`, `wallet_allowed = false`, `c2b_profit_paise = 0`.
- **`C6` — Append-Only Audit & Zero Raw PII:** Immutable audit/ledger/webhook tables reject `UPDATE`/`DELETE` via trigger (`42501`), masked regexes (`^X{2,8}[0-9A-Za-z]{2,6}$`), `0` raw Aadhaar/PAN/full bank/exact GPS.
- **`C7` — Canonical Uniqueness & Replay Safety (`P1-01`/`P1-02`):** Commit-only webhook replay registration & canonical uppercase index `upper(btrim(provider_utr))` / `23505 -> 409 DUPLICATE_UTR`.

## 2. Static Integrity, Blob Lock & CI Suite Gates
- **`RUN_LETTERS` Digit-Bounded Markers:** Strict letter-only encoding so random markers never collide with `assertSafeAuditReason()` or `ext-038` digit-stripping scanners.
- **`audit-inherited-exact-blobs.json`:** Exact git blob SHA match with `0` unapproved drift outside declared Batch 14 paths.
- **`GATE-A`:** `0` failures + `check-silent-skips.mjs` + `check-secrets.mjs --require-dist` (`SECRETS=0`) + `check-ui-rollout-gates.mjs` (`initialCssGzBytes <= 9,724 B`) + `0` server packages in `dist/`.
- **`GATE-B`:** Route mount parity, `VITE_*=0`, Cookie+CSRF, `Maker != Checker` + `X-MFA-Step-Up`, unmounted/unready routes fail closed (`503 PROVIDER_UNAVAILABLE` / `503 SLICE_NOT_MOUNTED`).
- **`W161`:** `server/v4TailwindSourceHygiene.test.ts` `5/5 PASS` (exact `3` `@source` directives, `0 @source not`).
- **Chromium Built-`dist/` E2E:** Desktop + `<1024px` mobile dock/sheet, `axe-core` AA check, `0` `console.error` / `pageerror`.

## 3. Honest Promotion Rules
- **`NOT_AVAILABLE (43) -> WIRED` (non-vendor internal slices only):** ONLY after `C1–C7`, `GATE-A`, `GATE-B`, `W161`, `RUN_LETTERS`, `audit-inherited-exact-blobs.json`, and Chromium built-`dist/` E2E pass.
- **`INTEGRATION_PENDING (19)` Rail Guard:** UI/route wiring ONLY if failing closed (`503 PROVIDER_UNAVAILABLE` / `503 DURABLE_STORE_REQUIRED` / `501 PROVIDER_EXECUTION_DISABLED`) until live KMS credentials/webhooks are provisioned.
- **Strict `VERIFIED = 0 / 288` Lock:** Engineering checks promote to `WIRED` — **NEVER** `VERIFIED` until CA/DPDP/VAPT, native `te/hi/ta/kn` + budget Android QA, prod PG16 PITR drill, and ₹1 live canary DBT pass.
