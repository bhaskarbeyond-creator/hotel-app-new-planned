# CHATGPT2 — Pending Buyer/Worker mount: 3-auditor forensic acceptance

**Date:** 2027-01-01 (India)
**Repository:** bhaskarbeyond-creator/hotel-app-new-planned
**Branch:** audit/v4-isolated-slices
**Exact Git base:** `5557b8666751c0ecdc7d6aa9cd4323357e3516ca`
**Local implementation commit:** `ef2630a881c7aedd2c74f3f814b175a8dd7b818f` (the report is committed separately; no remote push)
**Scope verdict:** **GO — 14/14 backend read contracts, unanimous 10/10 on the isolated scope.**
**Repository / production release verdict:** **HOLD. Not globally green, not UI-verified, not provider-verified.**

## 1. Brutal disclosure — blockers, skipped evidence, stale references FIRST

1. Final broad offline discovery remains RED: **1,777 passed / 22 failed / 107 skipped / 1,906 total**, exit 1. The clean detached base at the exact SHA had **1,772 passed / 22 failed / 106 skipped / 1,900 total**. Exact failing test-name sets are identical (base-only = empty; candidate-only = empty). The extra skip is the new PG16 suite deliberately reporting its missing DB in the offline phase; it passes with zero skips in the dedicated live runs. This is not a global pass.
2. Broad mixed offline+PG16 discovery earlier in implementation: **1,897 passed / 43 failed / 2 skipped / 1,942 total**, exit 1. Both DB env vars were provided to the broad discovery, including tests intended for memory/offline mode and tests needing other fixtures or an owner DSN. No blanket assertion that every one of the 43 failures is inherited: exact base comparison exists for all 22 offline failures and the two CI-designated owner failures only. This broad live run preceded the final extra regression file and final static SQL refactor; the final touched surface was retested twice on live PG16 after the refactor.
3. Canonical CI-designated sets executed locally with appropriately split DB roles: restricted runtime **188/188 pass**, owner **74/76 pass**. Both owner failures independently reproduced against untouched base on the same real cluster: PACK-B3-02 (MFA_NOT_ENROLLED vs FORBIDDEN) and SGA-PG16-04 (webhook retry/dead-letter expected 1, got 0). The protected Arena 1 file and provider/egress paths were not modified. No GitHub Actions run was triggered or claimed green.
4. Global integration matrix still rejects **22 WIRED reachability/auth gaps** (same on detached base). The authoritative current manifest at the pinned SHA is **288 destinations: 72 WIRED / 72 WIRED UNVERIFIED / 35 INTEGRATION_PENDING / 155 NOT_AVAILABLE**; 0 VERIFIED. The previous 55/233 snapshot is historical, not current. None of these classifications changes. The old alternate `server/v4IntegrationPendingAdapterMap.ts` still contains a stale 63/0/225 snapshot and route/role assumptions. That registry and UI mapping are outside this mission; no false WIRED promotion. Existing global matrix assertions remain untouched.
5. Two Worker queries require the canonical `db/migration-slices/037_batch3.sql` tables (`shift_execution_events`, `support_ticket_events`); they cannot both run on 001–033 alone. CI's existing full migration order applied that real slice. No schema/table fabrication or migration edits.
6. The checkout, supervisor, offline queue, receipts, fallback, earnings and payment endpoints are **read models**, not complete mutation workflows, device-sync or externally cleared bank payment flows. Invoice payment status is explicitly `UNKNOWN` because a finance close is not confirmed settlement evidence; close status is separate. QR grant identifiers are not returned or invented as cryptographic receipts. No evidence of external settlement provider activation, browser UI, or payment clearing. Unknown remains unknown.
7. The original repository lacks npm scripts named `db:migrate` or `db:rollback`. The actual migration SQL, original `db/rollback.sql`, and the exact CI grants were run directly via Node pg against real PG16. The original rollback removes legacy `atithi_v14` and selected provider dependents, not every product table; do not mistake that for a complete destructive schema teardown.
8. Upstream/general write-side PII constraints and static security/architecture gates remain as flagged by existing tests; response-side safeguards here are defense in depth, not a global database/log purge guarantee. The shared index policy gate may authenticate first and the pending handler authenticates again (session metadata refresh twice); no bypass is introduced and unrelated shared auth was not rewritten. M3 k>=5 is for reliability bands, not these single-tenant operational reads; no reliability aggregate is introduced.
9. The user explicitly forbade UI edits. Playwright **APIRequestContext** verifies live HTTP, not a rendered browser UI or axe/accessibility audit. No new UI, CSS, navigation, competitor UX or destination-completion claim. No new third-party runtime dependency; PostgreSQL binary provisioning was outside the repository; package-lock is unchanged.
10. Absolute future merge-conflict freedom with unknown concurrent commits cannot be guaranteed. This patch is narrow, derived from the exact agreed base, clean against all protected paths, verified by git apply --check on that base, and not pushed or force-pushed. Added CI and OpenAPI coverage are relevant additive backend contracts, not UI changes.

## 2. What was corrected (minimal backend contracts)

| Defect | Closure |
|---|---|
| 0/14 mounted | Both prefix handlers mounted before generic /api/v1 fallback; activePgPool, canonical authenticateProductRequest and explicit app_runtime transaction role. Auth 401/403 status preserved. |
| 0/14 mapped | 14 exact destination IDs added to DESTINATION_ID_ROUTE_MATRIX. Exact 200 JSON and item envelope required for every permitted role; 401 and each disallowed role's 403. Existing global assertions not relaxed. |
| Invalid compliance review timestamp | Actual migration 025 defines created_at, not reviewed_at. Latest review selected by created_at DESC/id DESC; tested two reviews. |
| Worker history/receipts wrong owner | Tenant-scoped attendance -> assignments -> workers.user_id; scanner actor may differ from seat owner. No QR grant JTI in response. |
| Separate/cacheable role check | Both handlers verify role flags in the same BEGIN READ ONLY transaction, set local role and tenant/user GUCs; no 60-second cache bypass. |
| Buyer property authority | Active Buyer role and property checked in DB; requests cannot override authoritative property. Owner + property filters preserve the stricter existing owner rule. |
| Runtime SQL and pagination | Fixed positional bind lists; no interpolated SQL identifiers/limits. Keyset timestamp + UUID tie-breaker; real nonempty pagination, malformed input guards. |
| Unknown and money semantics | Missing close approvedHeadcount null, settlement UNKNOWN, actual close separate; worker fee null/nonzero fails closed; exact BigInt integer paise strings; totalsScope PAGE; no worker wallet; direct bank DBT only. |
| Sensitive persisted free-text | Safe response redaction, Unicode digit normalization, GPS/OTP/PAN/token patterns, canonical invoice/ticket refs and masked accounts. No QR JTI; generic invariant/connection errors. Synthetic poison fixtures and offline tests. |
| CI and contract drift | New strict offline TAP gate checks positive count and zero fail/skip/todo; real test in existing owner-scoped CI step, runtime login asserted; 14 OpenAPI GET paths explicitly INTEGRATION_PENDING, role and auth parameters. OpenAPI response schema is envelope-level, not a claim of comprehensive DTO schema certification. |

## 3. Per-route evidence: real HTTP on actual PostgreSQL 16.16

Every row passed live 401 (no/invalid credentials), all forbidden-role 403 probes, permitted-role 200 JSON (nonempty exact expected items), tenant isolation, same-tenant horizontal scope, and full keyset walk; the separate Playwright API context repeated 401/403/200. For BUYER, ADMIN was also allowed in tenant; AGENCY/WORKER denied. Worker allowed WORKER only. No status promotion.

| Destination ID | GET path | Allowed roles | Live HTTP | Playwright API |
|---|---|---|---|---|
| `buyer.home.today-shifts` | `/api/v1/pending/buyer/today-shifts` | BUYER, ADMIN | 401 / 403 / 200 PASS | PASS |
| `buyer.home.shift-feed` | `/api/v1/pending/buyer/shift-feed` | BUYER, ADMIN | 401 / 403 / 200 PASS | PASS |
| `buyer.gate.checkouts` | `/api/v1/pending/buyer/gate/checkouts` | BUYER, ADMIN | 401 / 403 / 200 PASS | PASS |
| `buyer.gate.supervisor-pad` | `/api/v1/pending/buyer/gate/supervisor-pad` | BUYER, ADMIN | 401 / 403 / 200 PASS | PASS |
| `buyer.invoices.payment-status` | `/api/v1/pending/buyer/invoices/payment-status` | BUYER, ADMIN | 401 / 403 / 200 PASS | PASS |
| `buyer.compliance.records` | `/api/v1/pending/buyer/compliance/records` | BUYER, ADMIN | 401 / 403 / 200 PASS | PASS |
| `buyer.compliance.muster-archive` | `/api/v1/pending/buyer/compliance/muster-archive` | BUYER, ADMIN | 401 / 403 / 200 PASS | PASS |
| `worker.scan.offline-queue` | `/api/v1/pending/worker/scan/offline-queue` | WORKER | 401 / 403 / 200 PASS | PASS |
| `worker.scan.receipts` | `/api/v1/pending/worker/scan/receipts` | WORKER | 401 / 403 / 200 PASS | PASS |
| `worker.scan.fallback` | `/api/v1/pending/worker/scan/fallback` | WORKER | 401 / 403 / 200 PASS | PASS |
| `worker.scan.history` | `/api/v1/pending/worker/scan/history` | WORKER | 401 / 403 / 200 PASS | PASS |
| `worker.earnings.statements` | `/api/v1/pending/worker/earnings/statements` | WORKER | 401 / 403 / 200 PASS | PASS |
| `worker.earnings.zero-fee` | `/api/v1/pending/worker/earnings/zero-fee` | WORKER | 401 / 403 / 200 PASS | PASS |
| `worker.earnings.status` | `/api/v1/pending/worker/earnings/status` | WORKER | 401 / 403 / 200 PASS | PASS |

## 4. Three auditor verdicts

| Reviewer | Score on authorized touched backend surface | Evidence/limits |
|---|---:|---|
| Auditor 1 — Security/RBAC/RLS/₹0-worker-fee | **10/10** | Same-transaction restricted role, RLS, no cross-worker/tenant/property leaks; exact fee and redaction tests. Read both live 16/16 logs, independently reran units. No code edits by reviewer. |
| Auditor 2 — Live PG16/Runtime QA | **10/10** | Provisioned actual PG16.16; 133 + rollback + 133 migration executions, SELECT + ENABLE/FORCE RLS deps; separate runtime acceptance 16/16 and targeted units 21/21, CI split + detached base comparisons. No repository edits by reviewer. |
| Auditor 3 — Macro Contracts/Architecture | **10/10** | Initially 9.5 then 9.8; explicitly scheduled strict offline/PG integration gate and 14 OpenAPI entries; strict zero-skip checks; final named matrix independently reran. This reviewer authored the new PG acceptance fixture, so not a claim of wholly independent authorship review. |
| **Unanimous local backend scope** | **30/30** | **GO for isolated patch only. Global HOLD**: all 22 baseline offline failures and 2 owner baseline failures stay visible. |

Three separate auditor agents reviewed this work. Scores are engineering judgments for the stated contract surface backed by the evidence below, not synthetic percentage coverage or production assurance.

## 5. Exact verification outputs

Commands executed in the fresh Git-native checkout (Node v24.24.0, npm 11.21.3). Initial npm offline cache attempt failed (ENOTCACHED); reran `NODE_EXTRA_CA_CERTS="$CODEX_PROXY_CERT" npm ci --no-audit --no-fund --fetch-retries=0` successfully, 476 packages added, no lock edits. Original npx tsx CLI failed on sandbox Unix IPC socket EPERM; `node --import tsx --test` is the same Node test loader/harness and succeeded. No skips suppressed.

### TypeScript
`npx tsc --noEmit`: exit 0, zero TypeScript errors. Exact output:
```text
npm warn Unknown env config "http-proxy". This will stop working in the next major version of npm. See `npm help npmrc` for supported config options.
```

### Build
`npm run build`: exit 0. Exact tail:
```text
dist/assets/ProductShellView-Isdom9An.js                   239.40 kB │ gzip: 61.39 kB

✓ built in 479ms

PWA v2.0.0
mode      generateSW
precache  127 entries (2025.91 KiB)
files generated
  dist/sw.js
  dist/workbox-9c191d2f.js
```

### Runtime npm audit
`NODE_EXTRA_CA_CERTS=... npm audit --omit=dev --json`: exit 0. Exact audit output (environment warning included):
```text
npm warn Unknown env config "http-proxy". This will stop working in the next major version of npm. See `npm help npmrc` for supported config options.
{
  "auditReportVersion": 2,
  "vulnerabilities": {},
  "metadata": {
    "vulnerabilities": {
      "info": 0,
      "low": 0,
      "moderate": 0,
      "high": 0,
      "critical": 0,
      "total": 0
    },
    "dependencies": {
      "prod": 145,
      "dev": 366,
      "optional": 121,
      "peer": 1,
      "peerOptional": 0,
      "total": 585
    }
  }
}
```

### Strict offline units
`node --import tsx --test --test-reporter=tap server/v4PendingBuyerApi.test.ts server/v4PendingWorkerApi.test.ts`: exit 0. Exact TAP verdict:
```text
# tests 21
# suites 1
# pass 21
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 310.096903
```

### Strict targeted integration matrix (offline real HTTP, DB fixture double)
`node --import tsx --test --test-reporter=tap --test-name-pattern='14 pending Buyer/Worker contracts' server/v4IntegrationPendingMatrix.test.ts`: exit 0. Exact TAP verdict:
```text
# tests 1
# suites 0
# pass 1
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 936.229238
```

### Actual PG16 integration (final code, durable session repository, real HTTP)
`DATABASE_URL=<restricted runtime DSN> MIGRATION_DATABASE_URL=<owner fixture DSN> node --import tsx --test --test-reporter=tap server/v4PendingBuyerWorker.pg16.test.ts`: exit 0. Restricted app_runtime login, live PG16, owner only for fixture insertion. Real fixture seed initially hit overlap exclusion (23P01); fixed fixtures to legal non-overlapping shifts while keeping equal created_at tie-break coverage. No disabled constraints. Exact TAP output (final rerun):
```text
TAP version 13
# Subtest: [PENDING-PG16] 14 mounted read endpoints: durable auth, PG16/RLS, populated 401/403/200, privacy, precision and keyset isolation
    # Subtest: /api/v1/pending/buyer/today-shifts real 401/403/200 + populated keyset isolation
    ok 1 - /api/v1/pending/buyer/today-shifts real 401/403/200 + populated keyset isolation
      ---
      duration_ms: 87.54739
      type: 'test'
      ...
    # Subtest: /api/v1/pending/buyer/shift-feed real 401/403/200 + populated keyset isolation
    ok 2 - /api/v1/pending/buyer/shift-feed real 401/403/200 + populated keyset isolation
      ---
      duration_ms: 50.556205
      type: 'test'
      ...
    # Subtest: /api/v1/pending/buyer/gate/checkouts real 401/403/200 + populated keyset isolation
    ok 3 - /api/v1/pending/buyer/gate/checkouts real 401/403/200 + populated keyset isolation
      ---
      duration_ms: 61.008271
      type: 'test'
      ...
    # Subtest: /api/v1/pending/buyer/gate/supervisor-pad real 401/403/200 + populated keyset isolation
    ok 4 - /api/v1/pending/buyer/gate/supervisor-pad real 401/403/200 + populated keyset isolation
      ---
      duration_ms: 50.260531
      type: 'test'
      ...
    # Subtest: /api/v1/pending/buyer/invoices/payment-status real 401/403/200 + populated keyset isolation
    ok 5 - /api/v1/pending/buyer/invoices/payment-status real 401/403/200 + populated keyset isolation
      ---
      duration_ms: 46.949017
      type: 'test'
      ...
    # Subtest: /api/v1/pending/buyer/compliance/records real 401/403/200 + populated keyset isolation
    ok 6 - /api/v1/pending/buyer/compliance/records real 401/403/200 + populated keyset isolation
      ---
      duration_ms: 43.652852
      type: 'test'
      ...
    # Subtest: /api/v1/pending/buyer/compliance/muster-archive real 401/403/200 + populated keyset isolation
    ok 7 - /api/v1/pending/buyer/compliance/muster-archive real 401/403/200 + populated keyset isolation
      ---
      duration_ms: 43.236234
      type: 'test'
      ...
    # Subtest: /api/v1/pending/worker/scan/offline-queue real 401/403/200 + populated keyset isolation
    ok 8 - /api/v1/pending/worker/scan/offline-queue real 401/403/200 + populated keyset isolation
      ---
      duration_ms: 50.97682
      type: 'test'
      ...
    # Subtest: /api/v1/pending/worker/scan/receipts real 401/403/200 + populated keyset isolation
    ok 9 - /api/v1/pending/worker/scan/receipts real 401/403/200 + populated keyset isolation
      ---
      duration_ms: 62.424105
      type: 'test'
      ...
    # Subtest: /api/v1/pending/worker/scan/fallback real 401/403/200 + populated keyset isolation
    ok 10 - /api/v1/pending/worker/scan/fallback real 401/403/200 + populated keyset isolation
      ---
      duration_ms: 47.652222
      type: 'test'
      ...
    # Subtest: /api/v1/pending/worker/scan/history real 401/403/200 + populated keyset isolation
    ok 11 - /api/v1/pending/worker/scan/history real 401/403/200 + populated keyset isolation
      ---
      duration_ms: 58.150972
      type: 'test'
      ...
    # Subtest: /api/v1/pending/worker/earnings/statements real 401/403/200 + populated keyset isolation
    ok 12 - /api/v1/pending/worker/earnings/statements real 401/403/200 + populated keyset isolation
      ---
      duration_ms: 46.779322
      type: 'test'
      ...
    # Subtest: /api/v1/pending/worker/earnings/zero-fee real 401/403/200 + populated keyset isolation
    ok 13 - /api/v1/pending/worker/earnings/zero-fee real 401/403/200 + populated keyset isolation
      ---
      duration_ms: 48.102525
      type: 'test'
      ...
    # Subtest: /api/v1/pending/worker/earnings/status real 401/403/200 + populated keyset isolation
    ok 14 - /api/v1/pending/worker/earnings/status real 401/403/200 + populated keyset isolation
      ---
      duration_ms: 46.598247
      type: 'test'
      ...
    # Subtest: Playwright APIRequestContext: all 14 mounted paths, 401/403/200 with real PG16
    ok 15 - Playwright APIRequestContext: all 14 mounted paths, 401/403/200 with real PG16
      ---
      duration_ms: 251.838451
      type: 'test'
      ...
    1..15
ok 1 - [PENDING-PG16] 14 mounted read endpoints: durable auth, PG16/RLS, populated 401/403/200, privacy, precision and keyset isolation
  ---
  duration_ms: 1108.497852
  type: 'test'
  ...
1..1
# tests 16
# suites 0
# pass 16
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 2298.597287
```

### Second real PG16 run by Auditor 2 (separate migrated cluster)
Same command with independent localized test cluster; exit 0. Exact TAP verdict:
```text
# tests 16
# suites 0
# pass 16
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 2937.45859
```

### Canonical CI-designated PG suites, executed locally (earlier broad implementation snapshot)
Runtime: 42 CI-designated files, owner URL unset. Owner: 11 CI-designated files, owner URL step scoped. These are local replicas of existing CI-selected suite sets with canonical extra seed; not a remote CI run. The new explicit 16/16 suite is separately verified above.

Runtime exact TAP verdict:
```text
# tests 188
# suites 0
# pass 188
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 58995.811583
```

Owner exact TAP verdict:
```text
# tests 76
# suites 0
# pass 74
# fail 2
# cancelled 0
# skipped 0
# todo 0
# duration_ms 10659.735352
```

Both owner failures independently reproduced on base:
```text
# tests 12
# suites 0
# pass 10
# fail 2
# cancelled 0
# skipped 0
# todo 0
# duration_ms 1621.401
```

- [PACK-B3-02] BUYER MFA verify/step-up allowed with role/action allowlist, tenant-owned target, <=300s single-use grant, and AGENCY 403
- [SGA-PG16-04] Live: webhook cycle signs, retries with backoff, and dead-letters when the attempt budget is spent

### Full final offline discovery
`env -u DATABASE_URL -u MIGRATION_DATABASE_URL node --import tsx --test --test-concurrency=4 --test-reporter=tap server/*.test.ts src/domain/domain.test.ts src/navigation/manifest.test.ts`: exit 1. Exact verdict:
```text
# tests 1906
# suites 6
# pass 1777
# fail 22
# cancelled 0
# skipped 107
# todo 0
# duration_ms 36743.702236
```

Detached base same command and linked installed node_modules/build output:
```text
# tests 1900
# suites 6
# pass 1772
# fail 22
# cancelled 0
# skipped 106
# todo 0
# duration_ms 41319.552583
```

Exact failure-name set comparison: BASE_ONLY [] / FINAL_ONLY []. Candidate adds 5 passing tests and 1 expected PG-only skip. All final failure test names listed in appendix A; all skipped test names and reasons listed in appendix B.

### Broad mixed PG16 discovery (earlier implementation snapshot; not clean CI split)
`DATABASE_URL=<runtime> MIGRATION_DATABASE_URL=<owner> node --import tsx --test --test-concurrency=1 --test-reporter=tap server/*.test.ts src/domain/domain.test.ts src/navigation/manifest.test.ts`: exit 1. Exact verdict:
```text
# tests 1942
# suites 6
# pass 1897
# fail 43
# cancelled 0
# skipped 2
# todo 0
# duration_ms 167127.412474
```

This broad pass preceded final regression file discovery; it was followed by final real-PG acceptance twice. Unrelated tests can depend on memory mode, owner role or extra seed. Exact 43 failing names and 2 skip reasons in appendices C/D.

### PostgreSQL migration cycle
Actual PostgreSQL 16.16 binary from embedded-postgres package installed outside Git; initialized isolated PostgreSQL instance on loopback with real engine, no emulator. The sandbox Unix socket policy required TCP and tests launched in the same shell as postgres. `node pg16/migrate.mjs atithi_ci cycle` from scratch (temporary harness, not part of patch) executed repository SQL through pg.Client, with actual CI migration ordering, early restricted app_runtime creation for conditional grants, and CI grants. The first attempt at migration order hit 033h before its slice dependencies; corrected to canonical CI order in a clean DB. The reported clean run has 133 successful file executions in each pass, one exact 71-statement rollback, one seed. No files edited. Exact output (all migration filenames, statement counts, dependency checks, role flags):
```text
START atithi_ci cycle {
  version: 'PostgreSQL 16.16 on x86_64-pc-linux-gnu, compiled by gcc (Ubuntu 7.5.0-3ubuntu1~18.04) 7.5.0, 64-bit'
}
MIGRATION ORDER ["db/migrations/001_atithi_v14.sql","db/migrations/002_v14_25_upgrade.sql","db/migrations/003_v14_26_reversals.sql","db/migrations/004_v14_29_product_v1.sql","db/migrations/005_v14_51_pilot_ops.sql","db/migrations/006_v14_52_wave_b.sql","db/migrations/007_v14_53_wave_c.sql","db/migrations/008_v14_54_wave_d.sql","db/migrations/009_v14_55_wave_e.sql","db/migrations/010_v14_56_wave_f.sql","db/migrations/010b_v14_56_policy_proposals.sql","db/migrations/011_v14_57_wave_g_hardening.sql","db/migrations/012_v14_58_wave_h_ops_records.sql","db/migrations/013_v14_60_wave_i_disputes.sql","db/migrations/014_v14_66_wave_o_onboarding.sql","db/migrations/015_v14_67_wave_p_core_loop.sql","db/migrations/016_v14_68_wave_q_day_one.sql","db/migrations/017_v14_69_wave_r_shell_auth.sql","db/migrations/018_v14_70_wave_s_final_six.sql","db/migrations/019_v14_71_wave_t_hardening.sql","db/migrations/020_v14_71_wave_t4_financial_integrity.sql","db/migrations/021_v14_72_wave_u_admin_controls.sql","db/migrations/022_v14_76_wave_x_team_leads.sql","db/migrations/023_v14_83_wave_v4_08a1_cookie_sessions.sql","db/migrations/024_v4_08a3_mfa_step_up.sql","db/migrations/025_v4_08s4_compliance_reviews.sql","db/migrations/026_v4_08e1_scheduling.sql","db/migrations/027_v4_08e2_attendance_coverage.sql","db/migrations/028_v4_08e3_standby_replacements.sql","db/migrations/029_v4_08e_hardening.sql","db/migrations/030_v4_08f1_unified_approvals.sql","db/migrations/031_v4_08h1_safety_sos_incidents.sql","db/migrations/032_v4_08h2_standby_callouts.sql","db/migrations/033_v4_08s5_s6_security_provider_pipeline.sql","db/migrations/033c_v4_08s5_s6_hardening.sql","db/migrations/033b_v4_08h2_standby_callouts_hardening.sql","db/migrations/033d_v4_08h2_and_cookie_hardening.sql","db/migrations/033e_v4_fk_indexes.sql","db/migrations/033f_v4_remaining_fk_indexes.sql","db/migrations/033g_v4_08h2_standby_lock_and_capacity.sql","db/migrations/033i_gm25_tables_and_rls.sql","db/migrations/033j_gm25_tenant_unique_and_ledger_guards.sql","db/migrations/033k_gm25_historical_utrs.sql","db/migrations/033l_gm25_runtime_repository_tables.sql","db/migrations/033m_wave_c_e2e_tables.sql","db/migrations/033n_wave_c_batch2_tables.sql","db/migrations/033o_wave_c_batch3_tables.sql","db/migrations/033p_session_pair_revocation.sql","db/migrations/033q_booking_quota_and_mask.sql","db/migrations/033r_wave_c_fk_indexes_and_user_control.sql","db/migrations/033s_symmetric_session_revocation.sql","db/migrations/033u_stub_gap_pack_a.sql","db/migrations/033v_stub_gap_pack_b.sql","db/migrations/034_v4_08h3_settings_governance.sql","db/migration-slices/035_v4_09a_finance_gst_tally.sql","db/migration-slices/035c_v4_09a_closing_guards.sql","db/migration-slices/036_v4_09b_reports_exports.sql","db/migration-slices/037_batch1.sql","db/migration-slices/037_batch2.sql","db/migration-slices/037_batch3.sql","db/migration-slices/038_v4_09_ext_remaining.sql","db/migrations/033w_canonical_effects_a.sql","db/migrations/033x_canonical_effects_b.sql","db/migrations/033y_canonical_effects_a_hardening.sql","db/migrations/033z_webhook_egress_guard.sql","db/migrations/033e_v4_fk_indexes.sql","db/migrations/033h_ext035_038_fk_indexes.sql"]
PASS migrate1 pass1 db/migrations/001_atithi_v14.sql statements=108
PASS migrate1 pass1 db/migrations/002_v14_25_upgrade.sql statements=6
PASS migrate1 pass2 db/migrations/002_v14_25_upgrade.sql statements=6
PASS migrate1 pass1 db/migrations/003_v14_26_reversals.sql statements=16
PASS migrate1 pass2 db/migrations/003_v14_26_reversals.sql statements=16
PASS migrate1 pass1 db/migrations/004_v14_29_product_v1.sql statements=34
PASS migrate1 pass2 db/migrations/004_v14_29_product_v1.sql statements=34
PASS migrate1 pass1 db/migrations/005_v14_51_pilot_ops.sql statements=26
PASS migrate1 pass2 db/migrations/005_v14_51_pilot_ops.sql statements=26
PASS migrate1 pass1 db/migrations/006_v14_52_wave_b.sql statements=15
PASS migrate1 pass2 db/migrations/006_v14_52_wave_b.sql statements=15
PASS migrate1 pass1 db/migrations/007_v14_53_wave_c.sql statements=25
PASS migrate1 pass2 db/migrations/007_v14_53_wave_c.sql statements=25
PASS migrate1 pass1 db/migrations/008_v14_54_wave_d.sql statements=31
PASS migrate1 pass2 db/migrations/008_v14_54_wave_d.sql statements=31
PASS migrate1 pass1 db/migrations/009_v14_55_wave_e.sql statements=38
PASS migrate1 pass2 db/migrations/009_v14_55_wave_e.sql statements=38
PASS migrate1 pass1 db/migrations/010_v14_56_wave_f.sql statements=27
PASS migrate1 pass2 db/migrations/010_v14_56_wave_f.sql statements=27
PASS migrate1 pass1 db/migrations/010b_v14_56_policy_proposals.sql statements=15
PASS migrate1 pass2 db/migrations/010b_v14_56_policy_proposals.sql statements=15
PASS migrate1 pass1 db/migrations/011_v14_57_wave_g_hardening.sql statements=5
PASS migrate1 pass2 db/migrations/011_v14_57_wave_g_hardening.sql statements=5
PASS migrate1 pass1 db/migrations/012_v14_58_wave_h_ops_records.sql statements=14
PASS migrate1 pass2 db/migrations/012_v14_58_wave_h_ops_records.sql statements=14
PASS migrate1 pass1 db/migrations/013_v14_60_wave_i_disputes.sql statements=18
PASS migrate1 pass2 db/migrations/013_v14_60_wave_i_disputes.sql statements=18
PASS migrate1 pass1 db/migrations/014_v14_66_wave_o_onboarding.sql statements=14
PASS migrate1 pass2 db/migrations/014_v14_66_wave_o_onboarding.sql statements=14
PASS migrate1 pass1 db/migrations/015_v14_67_wave_p_core_loop.sql statements=24
PASS migrate1 pass2 db/migrations/015_v14_67_wave_p_core_loop.sql statements=24
PASS migrate1 pass1 db/migrations/016_v14_68_wave_q_day_one.sql statements=23
PASS migrate1 pass2 db/migrations/016_v14_68_wave_q_day_one.sql statements=23
PASS migrate1 pass1 db/migrations/017_v14_69_wave_r_shell_auth.sql statements=18
PASS migrate1 pass2 db/migrations/017_v14_69_wave_r_shell_auth.sql statements=18
PASS migrate1 pass1 db/migrations/018_v14_70_wave_s_final_six.sql statements=20
PASS migrate1 pass2 db/migrations/018_v14_70_wave_s_final_six.sql statements=20
PASS migrate1 pass1 db/migrations/019_v14_71_wave_t_hardening.sql statements=6
PASS migrate1 pass2 db/migrations/019_v14_71_wave_t_hardening.sql statements=6
PASS migrate1 pass1 db/migrations/020_v14_71_wave_t4_financial_integrity.sql statements=5
PASS migrate1 pass2 db/migrations/020_v14_71_wave_t4_financial_integrity.sql statements=5
PASS migrate1 pass1 db/migrations/021_v14_72_wave_u_admin_controls.sql statements=23
PASS migrate1 pass2 db/migrations/021_v14_72_wave_u_admin_controls.sql statements=23
PASS migrate1 pass1 db/migrations/022_v14_76_wave_x_team_leads.sql statements=21
PASS migrate1 pass2 db/migrations/022_v14_76_wave_x_team_leads.sql statements=21
PASS migrate1 pass1 db/migrations/023_v14_83_wave_v4_08a1_cookie_sessions.sql statements=14
PASS migrate1 pass2 db/migrations/023_v14_83_wave_v4_08a1_cookie_sessions.sql statements=14
PASS migrate1 pass1 db/migrations/024_v4_08a3_mfa_step_up.sql statements=27
PASS migrate1 pass2 db/migrations/024_v4_08a3_mfa_step_up.sql statements=27
PASS migrate1 pass1 db/migrations/025_v4_08s4_compliance_reviews.sql statements=16
PASS migrate1 pass2 db/migrations/025_v4_08s4_compliance_reviews.sql statements=16
PASS migrate1 pass1 db/migrations/026_v4_08e1_scheduling.sql statements=21
PASS migrate1 pass2 db/migrations/026_v4_08e1_scheduling.sql statements=21
PASS migrate1 pass1 db/migrations/027_v4_08e2_attendance_coverage.sql statements=14
PASS migrate1 pass2 db/migrations/027_v4_08e2_attendance_coverage.sql statements=14
PASS migrate1 pass1 db/migrations/028_v4_08e3_standby_replacements.sql statements=23
PASS migrate1 pass2 db/migrations/028_v4_08e3_standby_replacements.sql statements=23
PASS migrate1 pass1 db/migrations/029_v4_08e_hardening.sql statements=11
PASS migrate1 pass2 db/migrations/029_v4_08e_hardening.sql statements=11
PASS migrate1 pass1 db/migrations/030_v4_08f1_unified_approvals.sql statements=22
PASS migrate1 pass2 db/migrations/030_v4_08f1_unified_approvals.sql statements=22
PASS migrate1 pass1 db/migrations/031_v4_08h1_safety_sos_incidents.sql statements=28
PASS migrate1 pass2 db/migrations/031_v4_08h1_safety_sos_incidents.sql statements=28
PASS migrate1 pass1 db/migrations/032_v4_08h2_standby_callouts.sql statements=51
PASS migrate1 pass2 db/migrations/032_v4_08h2_standby_callouts.sql statements=51
PASS migrate1 pass1 db/migrations/033_v4_08s5_s6_security_provider_pipeline.sql statements=56
PASS migrate1 pass2 db/migrations/033_v4_08s5_s6_security_provider_pipeline.sql statements=56
PASS migrate1 pass1 db/migrations/033c_v4_08s5_s6_hardening.sql statements=43
PASS migrate1 pass2 db/migrations/033c_v4_08s5_s6_hardening.sql statements=43
PASS migrate1 pass1 db/migrations/033b_v4_08h2_standby_callouts_hardening.sql statements=18
PASS migrate1 pass2 db/migrations/033b_v4_08h2_standby_callouts_hardening.sql statements=18
PASS migrate1 pass1 db/migrations/033d_v4_08h2_and_cookie_hardening.sql statements=8
PASS migrate1 pass2 db/migrations/033d_v4_08h2_and_cookie_hardening.sql statements=8
PASS migrate1 pass1 db/migrations/033e_v4_fk_indexes.sql statements=3
PASS migrate1 pass2 db/migrations/033e_v4_fk_indexes.sql statements=3
PASS migrate1 pass1 db/migrations/033f_v4_remaining_fk_indexes.sql statements=3
PASS migrate1 pass2 db/migrations/033f_v4_remaining_fk_indexes.sql statements=3
PASS migrate1 pass1 db/migrations/033g_v4_08h2_standby_lock_and_capacity.sql statements=5
PASS migrate1 pass2 db/migrations/033g_v4_08h2_standby_lock_and_capacity.sql statements=5
PASS migrate1 pass1 db/migrations/033i_gm25_tables_and_rls.sql statements=34
PASS migrate1 pass2 db/migrations/033i_gm25_tables_and_rls.sql statements=34
PASS migrate1 pass1 db/migrations/033j_gm25_tenant_unique_and_ledger_guards.sql statements=20
PASS migrate1 pass2 db/migrations/033j_gm25_tenant_unique_and_ledger_guards.sql statements=20
PASS migrate1 pass1 db/migrations/033k_gm25_historical_utrs.sql statements=18
PASS migrate1 pass2 db/migrations/033k_gm25_historical_utrs.sql statements=18
PASS migrate1 pass1 db/migrations/033l_gm25_runtime_repository_tables.sql statements=16
PASS migrate1 pass2 db/migrations/033l_gm25_runtime_repository_tables.sql statements=16
PASS migrate1 pass1 db/migrations/033m_wave_c_e2e_tables.sql statements=25
PASS migrate1 pass2 db/migrations/033m_wave_c_e2e_tables.sql statements=25
PASS migrate1 pass1 db/migrations/033n_wave_c_batch2_tables.sql statements=32
PASS migrate1 pass2 db/migrations/033n_wave_c_batch2_tables.sql statements=32
PASS migrate1 pass1 db/migrations/033o_wave_c_batch3_tables.sql statements=40
PASS migrate1 pass2 db/migrations/033o_wave_c_batch3_tables.sql statements=40
PASS migrate1 pass1 db/migrations/033p_session_pair_revocation.sql statements=11
PASS migrate1 pass2 db/migrations/033p_session_pair_revocation.sql statements=11
PASS migrate1 pass1 db/migrations/033q_booking_quota_and_mask.sql statements=9
PASS migrate1 pass2 db/migrations/033q_booking_quota_and_mask.sql statements=9
PASS migrate1 pass1 db/migrations/033r_wave_c_fk_indexes_and_user_control.sql statements=50
PASS migrate1 pass2 db/migrations/033r_wave_c_fk_indexes_and_user_control.sql statements=50
PASS migrate1 pass1 db/migrations/033s_symmetric_session_revocation.sql statements=28
PASS migrate1 pass2 db/migrations/033s_symmetric_session_revocation.sql statements=28
PASS migrate1 pass1 db/migrations/033u_stub_gap_pack_a.sql statements=36
PASS migrate1 pass2 db/migrations/033u_stub_gap_pack_a.sql statements=36
PASS migrate1 pass1 db/migrations/033v_stub_gap_pack_b.sql statements=58
PASS migrate1 pass2 db/migrations/033v_stub_gap_pack_b.sql statements=58
PASS migrate1 pass1 db/migrations/034_v4_08h3_settings_governance.sql statements=33
PASS migrate1 pass2 db/migrations/034_v4_08h3_settings_governance.sql statements=33
PASS migrate1 pass1 db/migration-slices/035_v4_09a_finance_gst_tally.sql statements=83
PASS migrate1 pass2 db/migration-slices/035_v4_09a_finance_gst_tally.sql statements=83
PASS migrate1 pass1 db/migration-slices/035c_v4_09a_closing_guards.sql statements=8
PASS migrate1 pass2 db/migration-slices/035c_v4_09a_closing_guards.sql statements=8
PASS migrate1 pass1 db/migration-slices/036_v4_09b_reports_exports.sql statements=61
PASS migrate1 pass2 db/migration-slices/036_v4_09b_reports_exports.sql statements=61
PASS migrate1 pass1 db/migration-slices/037_batch1.sql statements=47
PASS migrate1 pass2 db/migration-slices/037_batch1.sql statements=47
PASS migrate1 pass1 db/migration-slices/037_batch2.sql statements=16
PASS migrate1 pass2 db/migration-slices/037_batch2.sql statements=16
PASS migrate1 pass1 db/migration-slices/037_batch3.sql statements=60
PASS migrate1 pass2 db/migration-slices/037_batch3.sql statements=60
PASS migrate1 pass1 db/migration-slices/038_v4_09_ext_remaining.sql statements=54
PASS migrate1 pass2 db/migration-slices/038_v4_09_ext_remaining.sql statements=54
PASS migrate1 pass1 db/migrations/033w_canonical_effects_a.sql statements=57
PASS migrate1 pass2 db/migrations/033w_canonical_effects_a.sql statements=57
PASS migrate1 pass1 db/migrations/033x_canonical_effects_b.sql statements=42
PASS migrate1 pass2 db/migrations/033x_canonical_effects_b.sql statements=42
PASS migrate1 pass1 db/migrations/033y_canonical_effects_a_hardening.sql statements=32
PASS migrate1 pass2 db/migrations/033y_canonical_effects_a_hardening.sql statements=32
PASS migrate1 pass1 db/migrations/033z_webhook_egress_guard.sql statements=23
PASS migrate1 pass2 db/migrations/033z_webhook_egress_guard.sql statements=23
PASS migrate1 pass1 db/migrations/033e_v4_fk_indexes.sql statements=3
PASS migrate1 pass2 db/migrations/033e_v4_fk_indexes.sql statements=3
PASS migrate1 pass1 db/migrations/033h_ext035_038_fk_indexes.sql statements=4
PASS migrate1 pass2 db/migrations/033h_ext035_038_fk_indexes.sql statements=4
PASS migrate1 CI runtime role grants (exact first CI grant block)
PASS rollback db/rollback.sql statements=71
MIGRATION ORDER ["db/migrations/001_atithi_v14.sql","db/migrations/002_v14_25_upgrade.sql","db/migrations/003_v14_26_reversals.sql","db/migrations/004_v14_29_product_v1.sql","db/migrations/005_v14_51_pilot_ops.sql","db/migrations/006_v14_52_wave_b.sql","db/migrations/007_v14_53_wave_c.sql","db/migrations/008_v14_54_wave_d.sql","db/migrations/009_v14_55_wave_e.sql","db/migrations/010_v14_56_wave_f.sql","db/migrations/010b_v14_56_policy_proposals.sql","db/migrations/011_v14_57_wave_g_hardening.sql","db/migrations/012_v14_58_wave_h_ops_records.sql","db/migrations/013_v14_60_wave_i_disputes.sql","db/migrations/014_v14_66_wave_o_onboarding.sql","db/migrations/015_v14_67_wave_p_core_loop.sql","db/migrations/016_v14_68_wave_q_day_one.sql","db/migrations/017_v14_69_wave_r_shell_auth.sql","db/migrations/018_v14_70_wave_s_final_six.sql","db/migrations/019_v14_71_wave_t_hardening.sql","db/migrations/020_v14_71_wave_t4_financial_integrity.sql","db/migrations/021_v14_72_wave_u_admin_controls.sql","db/migrations/022_v14_76_wave_x_team_leads.sql","db/migrations/023_v14_83_wave_v4_08a1_cookie_sessions.sql","db/migrations/024_v4_08a3_mfa_step_up.sql","db/migrations/025_v4_08s4_compliance_reviews.sql","db/migrations/026_v4_08e1_scheduling.sql","db/migrations/027_v4_08e2_attendance_coverage.sql","db/migrations/028_v4_08e3_standby_replacements.sql","db/migrations/029_v4_08e_hardening.sql","db/migrations/030_v4_08f1_unified_approvals.sql","db/migrations/031_v4_08h1_safety_sos_incidents.sql","db/migrations/032_v4_08h2_standby_callouts.sql","db/migrations/033_v4_08s5_s6_security_provider_pipeline.sql","db/migrations/033c_v4_08s5_s6_hardening.sql","db/migrations/033b_v4_08h2_standby_callouts_hardening.sql","db/migrations/033d_v4_08h2_and_cookie_hardening.sql","db/migrations/033e_v4_fk_indexes.sql","db/migrations/033f_v4_remaining_fk_indexes.sql","db/migrations/033g_v4_08h2_standby_lock_and_capacity.sql","db/migrations/033i_gm25_tables_and_rls.sql","db/migrations/033j_gm25_tenant_unique_and_ledger_guards.sql","db/migrations/033k_gm25_historical_utrs.sql","db/migrations/033l_gm25_runtime_repository_tables.sql","db/migrations/033m_wave_c_e2e_tables.sql","db/migrations/033n_wave_c_batch2_tables.sql","db/migrations/033o_wave_c_batch3_tables.sql","db/migrations/033p_session_pair_revocation.sql","db/migrations/033q_booking_quota_and_mask.sql","db/migrations/033r_wave_c_fk_indexes_and_user_control.sql","db/migrations/033s_symmetric_session_revocation.sql","db/migrations/033u_stub_gap_pack_a.sql","db/migrations/033v_stub_gap_pack_b.sql","db/migrations/034_v4_08h3_settings_governance.sql","db/migration-slices/035_v4_09a_finance_gst_tally.sql","db/migration-slices/035c_v4_09a_closing_guards.sql","db/migration-slices/036_v4_09b_reports_exports.sql","db/migration-slices/037_batch1.sql","db/migration-slices/037_batch2.sql","db/migration-slices/037_batch3.sql","db/migration-slices/038_v4_09_ext_remaining.sql","db/migrations/033w_canonical_effects_a.sql","db/migrations/033x_canonical_effects_b.sql","db/migrations/033y_canonical_effects_a_hardening.sql","db/migrations/033z_webhook_egress_guard.sql","db/migrations/033e_v4_fk_indexes.sql","db/migrations/033h_ext035_038_fk_indexes.sql"]
PASS migrate2 pass1 db/migrations/001_atithi_v14.sql statements=108
PASS migrate2 pass1 db/migrations/002_v14_25_upgrade.sql statements=6
PASS migrate2 pass2 db/migrations/002_v14_25_upgrade.sql statements=6
PASS migrate2 pass1 db/migrations/003_v14_26_reversals.sql statements=16
PASS migrate2 pass2 db/migrations/003_v14_26_reversals.sql statements=16
PASS migrate2 pass1 db/migrations/004_v14_29_product_v1.sql statements=34
PASS migrate2 pass2 db/migrations/004_v14_29_product_v1.sql statements=34
PASS migrate2 pass1 db/migrations/005_v14_51_pilot_ops.sql statements=26
PASS migrate2 pass2 db/migrations/005_v14_51_pilot_ops.sql statements=26
PASS migrate2 pass1 db/migrations/006_v14_52_wave_b.sql statements=15
PASS migrate2 pass2 db/migrations/006_v14_52_wave_b.sql statements=15
PASS migrate2 pass1 db/migrations/007_v14_53_wave_c.sql statements=25
PASS migrate2 pass2 db/migrations/007_v14_53_wave_c.sql statements=25
PASS migrate2 pass1 db/migrations/008_v14_54_wave_d.sql statements=31
PASS migrate2 pass2 db/migrations/008_v14_54_wave_d.sql statements=31
PASS migrate2 pass1 db/migrations/009_v14_55_wave_e.sql statements=38
PASS migrate2 pass2 db/migrations/009_v14_55_wave_e.sql statements=38
PASS migrate2 pass1 db/migrations/010_v14_56_wave_f.sql statements=27
PASS migrate2 pass2 db/migrations/010_v14_56_wave_f.sql statements=27
PASS migrate2 pass1 db/migrations/010b_v14_56_policy_proposals.sql statements=15
PASS migrate2 pass2 db/migrations/010b_v14_56_policy_proposals.sql statements=15
PASS migrate2 pass1 db/migrations/011_v14_57_wave_g_hardening.sql statements=5
PASS migrate2 pass2 db/migrations/011_v14_57_wave_g_hardening.sql statements=5
PASS migrate2 pass1 db/migrations/012_v14_58_wave_h_ops_records.sql statements=14
PASS migrate2 pass2 db/migrations/012_v14_58_wave_h_ops_records.sql statements=14
PASS migrate2 pass1 db/migrations/013_v14_60_wave_i_disputes.sql statements=18
PASS migrate2 pass2 db/migrations/013_v14_60_wave_i_disputes.sql statements=18
PASS migrate2 pass1 db/migrations/014_v14_66_wave_o_onboarding.sql statements=14
PASS migrate2 pass2 db/migrations/014_v14_66_wave_o_onboarding.sql statements=14
PASS migrate2 pass1 db/migrations/015_v14_67_wave_p_core_loop.sql statements=24
PASS migrate2 pass2 db/migrations/015_v14_67_wave_p_core_loop.sql statements=24
PASS migrate2 pass1 db/migrations/016_v14_68_wave_q_day_one.sql statements=23
PASS migrate2 pass2 db/migrations/016_v14_68_wave_q_day_one.sql statements=23
PASS migrate2 pass1 db/migrations/017_v14_69_wave_r_shell_auth.sql statements=18
PASS migrate2 pass2 db/migrations/017_v14_69_wave_r_shell_auth.sql statements=18
PASS migrate2 pass1 db/migrations/018_v14_70_wave_s_final_six.sql statements=20
PASS migrate2 pass2 db/migrations/018_v14_70_wave_s_final_six.sql statements=20
PASS migrate2 pass1 db/migrations/019_v14_71_wave_t_hardening.sql statements=6
PASS migrate2 pass2 db/migrations/019_v14_71_wave_t_hardening.sql statements=6
PASS migrate2 pass1 db/migrations/020_v14_71_wave_t4_financial_integrity.sql statements=5
PASS migrate2 pass2 db/migrations/020_v14_71_wave_t4_financial_integrity.sql statements=5
PASS migrate2 pass1 db/migrations/021_v14_72_wave_u_admin_controls.sql statements=23
PASS migrate2 pass2 db/migrations/021_v14_72_wave_u_admin_controls.sql statements=23
PASS migrate2 pass1 db/migrations/022_v14_76_wave_x_team_leads.sql statements=21
PASS migrate2 pass2 db/migrations/022_v14_76_wave_x_team_leads.sql statements=21
PASS migrate2 pass1 db/migrations/023_v14_83_wave_v4_08a1_cookie_sessions.sql statements=14
PASS migrate2 pass2 db/migrations/023_v14_83_wave_v4_08a1_cookie_sessions.sql statements=14
PASS migrate2 pass1 db/migrations/024_v4_08a3_mfa_step_up.sql statements=27
PASS migrate2 pass2 db/migrations/024_v4_08a3_mfa_step_up.sql statements=27
PASS migrate2 pass1 db/migrations/025_v4_08s4_compliance_reviews.sql statements=16
PASS migrate2 pass2 db/migrations/025_v4_08s4_compliance_reviews.sql statements=16
PASS migrate2 pass1 db/migrations/026_v4_08e1_scheduling.sql statements=21
PASS migrate2 pass2 db/migrations/026_v4_08e1_scheduling.sql statements=21
PASS migrate2 pass1 db/migrations/027_v4_08e2_attendance_coverage.sql statements=14
PASS migrate2 pass2 db/migrations/027_v4_08e2_attendance_coverage.sql statements=14
PASS migrate2 pass1 db/migrations/028_v4_08e3_standby_replacements.sql statements=23
PASS migrate2 pass2 db/migrations/028_v4_08e3_standby_replacements.sql statements=23
PASS migrate2 pass1 db/migrations/029_v4_08e_hardening.sql statements=11
PASS migrate2 pass2 db/migrations/029_v4_08e_hardening.sql statements=11
PASS migrate2 pass1 db/migrations/030_v4_08f1_unified_approvals.sql statements=22
PASS migrate2 pass2 db/migrations/030_v4_08f1_unified_approvals.sql statements=22
PASS migrate2 pass1 db/migrations/031_v4_08h1_safety_sos_incidents.sql statements=28
PASS migrate2 pass2 db/migrations/031_v4_08h1_safety_sos_incidents.sql statements=28
PASS migrate2 pass1 db/migrations/032_v4_08h2_standby_callouts.sql statements=51
PASS migrate2 pass2 db/migrations/032_v4_08h2_standby_callouts.sql statements=51
PASS migrate2 pass1 db/migrations/033_v4_08s5_s6_security_provider_pipeline.sql statements=56
PASS migrate2 pass2 db/migrations/033_v4_08s5_s6_security_provider_pipeline.sql statements=56
PASS migrate2 pass1 db/migrations/033c_v4_08s5_s6_hardening.sql statements=43
PASS migrate2 pass2 db/migrations/033c_v4_08s5_s6_hardening.sql statements=43
PASS migrate2 pass1 db/migrations/033b_v4_08h2_standby_callouts_hardening.sql statements=18
PASS migrate2 pass2 db/migrations/033b_v4_08h2_standby_callouts_hardening.sql statements=18
PASS migrate2 pass1 db/migrations/033d_v4_08h2_and_cookie_hardening.sql statements=8
PASS migrate2 pass2 db/migrations/033d_v4_08h2_and_cookie_hardening.sql statements=8
PASS migrate2 pass1 db/migrations/033e_v4_fk_indexes.sql statements=3
PASS migrate2 pass2 db/migrations/033e_v4_fk_indexes.sql statements=3
PASS migrate2 pass1 db/migrations/033f_v4_remaining_fk_indexes.sql statements=3
PASS migrate2 pass2 db/migrations/033f_v4_remaining_fk_indexes.sql statements=3
PASS migrate2 pass1 db/migrations/033g_v4_08h2_standby_lock_and_capacity.sql statements=5
PASS migrate2 pass2 db/migrations/033g_v4_08h2_standby_lock_and_capacity.sql statements=5
PASS migrate2 pass1 db/migrations/033i_gm25_tables_and_rls.sql statements=34
PASS migrate2 pass2 db/migrations/033i_gm25_tables_and_rls.sql statements=34
PASS migrate2 pass1 db/migrations/033j_gm25_tenant_unique_and_ledger_guards.sql statements=20
PASS migrate2 pass2 db/migrations/033j_gm25_tenant_unique_and_ledger_guards.sql statements=20
PASS migrate2 pass1 db/migrations/033k_gm25_historical_utrs.sql statements=18
PASS migrate2 pass2 db/migrations/033k_gm25_historical_utrs.sql statements=18
PASS migrate2 pass1 db/migrations/033l_gm25_runtime_repository_tables.sql statements=16
PASS migrate2 pass2 db/migrations/033l_gm25_runtime_repository_tables.sql statements=16
PASS migrate2 pass1 db/migrations/033m_wave_c_e2e_tables.sql statements=25
PASS migrate2 pass2 db/migrations/033m_wave_c_e2e_tables.sql statements=25
PASS migrate2 pass1 db/migrations/033n_wave_c_batch2_tables.sql statements=32
PASS migrate2 pass2 db/migrations/033n_wave_c_batch2_tables.sql statements=32
PASS migrate2 pass1 db/migrations/033o_wave_c_batch3_tables.sql statements=40
PASS migrate2 pass2 db/migrations/033o_wave_c_batch3_tables.sql statements=40
PASS migrate2 pass1 db/migrations/033p_session_pair_revocation.sql statements=11
PASS migrate2 pass2 db/migrations/033p_session_pair_revocation.sql statements=11
PASS migrate2 pass1 db/migrations/033q_booking_quota_and_mask.sql statements=9
PASS migrate2 pass2 db/migrations/033q_booking_quota_and_mask.sql statements=9
PASS migrate2 pass1 db/migrations/033r_wave_c_fk_indexes_and_user_control.sql statements=50
PASS migrate2 pass2 db/migrations/033r_wave_c_fk_indexes_and_user_control.sql statements=50
PASS migrate2 pass1 db/migrations/033s_symmetric_session_revocation.sql statements=28
PASS migrate2 pass2 db/migrations/033s_symmetric_session_revocation.sql statements=28
PASS migrate2 pass1 db/migrations/033u_stub_gap_pack_a.sql statements=36
PASS migrate2 pass2 db/migrations/033u_stub_gap_pack_a.sql statements=36
PASS migrate2 pass1 db/migrations/033v_stub_gap_pack_b.sql statements=58
PASS migrate2 pass2 db/migrations/033v_stub_gap_pack_b.sql statements=58
PASS migrate2 pass1 db/migrations/034_v4_08h3_settings_governance.sql statements=33
PASS migrate2 pass2 db/migrations/034_v4_08h3_settings_governance.sql statements=33
PASS migrate2 pass1 db/migration-slices/035_v4_09a_finance_gst_tally.sql statements=83
PASS migrate2 pass2 db/migration-slices/035_v4_09a_finance_gst_tally.sql statements=83
PASS migrate2 pass1 db/migration-slices/035c_v4_09a_closing_guards.sql statements=8
PASS migrate2 pass2 db/migration-slices/035c_v4_09a_closing_guards.sql statements=8
PASS migrate2 pass1 db/migration-slices/036_v4_09b_reports_exports.sql statements=61
PASS migrate2 pass2 db/migration-slices/036_v4_09b_reports_exports.sql statements=61
PASS migrate2 pass1 db/migration-slices/037_batch1.sql statements=47
PASS migrate2 pass2 db/migration-slices/037_batch1.sql statements=47
PASS migrate2 pass1 db/migration-slices/037_batch2.sql statements=16
PASS migrate2 pass2 db/migration-slices/037_batch2.sql statements=16
PASS migrate2 pass1 db/migration-slices/037_batch3.sql statements=60
PASS migrate2 pass2 db/migration-slices/037_batch3.sql statements=60
PASS migrate2 pass1 db/migration-slices/038_v4_09_ext_remaining.sql statements=54
PASS migrate2 pass2 db/migration-slices/038_v4_09_ext_remaining.sql statements=54
PASS migrate2 pass1 db/migrations/033w_canonical_effects_a.sql statements=57
PASS migrate2 pass2 db/migrations/033w_canonical_effects_a.sql statements=57
PASS migrate2 pass1 db/migrations/033x_canonical_effects_b.sql statements=42
PASS migrate2 pass2 db/migrations/033x_canonical_effects_b.sql statements=42
PASS migrate2 pass1 db/migrations/033y_canonical_effects_a_hardening.sql statements=32
PASS migrate2 pass2 db/migrations/033y_canonical_effects_a_hardening.sql statements=32
PASS migrate2 pass1 db/migrations/033z_webhook_egress_guard.sql statements=23
PASS migrate2 pass2 db/migrations/033z_webhook_egress_guard.sql statements=23
PASS migrate2 pass1 db/migrations/033e_v4_fk_indexes.sql statements=3
PASS migrate2 pass2 db/migrations/033e_v4_fk_indexes.sql statements=3
PASS migrate2 pass1 db/migrations/033h_ext035_038_fk_indexes.sql statements=4
PASS migrate2 pass2 db/migrations/033h_ext035_038_fk_indexes.sql statements=4
PASS migrate2 CI runtime role grants (exact first CI grant block)
PASS seed db/seed.sql statements=7
PENDING QUERY TABLE RLS+GRANTS [{"relname":"agency_compliance_doc_reviews","relrowsecurity":true,"relforcerowsecurity":true,"can_select":true},{"relname":"agency_compliance_docs","relrowsecurity":true,"relforcerowsecurity":true,"can_select":true},{"relname":"assignments","relrowsecurity":true,"relforcerowsecurity":true,"can_select":true},{"relname":"attendance_events","relrowsecurity":true,"relforcerowsecurity":true,"can_select":true},{"relname":"bookings","relrowsecurity":true,"relforcerowsecurity":true,"can_select":true},{"relname":"finance_shift_closes","relrowsecurity":true,"relforcerowsecurity":true,"can_select":true},{"relname":"gst_adjustment_notes","relrowsecurity":true,"relforcerowsecurity":true,"can_select":true},{"relname":"gst_invoices","relrowsecurity":true,"relforcerowsecurity":true,"can_select":true},{"relname":"shift_execution_events","relrowsecurity":true,"relforcerowsecurity":true,"can_select":true},{"relname":"shift_quotes","relrowsecurity":true,"relforcerowsecurity":true,"can_select":true},{"relname":"support_ticket_events","relrowsecurity":true,"relforcerowsecurity":true,"can_select":true},{"relname":"users","relrowsecurity":true,"relforcerowsecurity":true,"can_select":true},{"relname":"worker_payout_trackers","relrowsecurity":true,"relforcerowsecurity":true,"can_select":true},{"relname":"workers","relrowsecurity":true,"relforcerowsecurity":true,"can_select":true}]
ROLE [{"rolname":"app_runtime","rolsuper":false,"rolbypassrls":false}]
COMPLETE atithi_ci cycle
```

### Detached baseline global matrix proof
`node --import tsx --test server/v4IntegrationPendingMatrix.test.ts server/v4PendingBuyerApi.test.ts server/v4PendingWorkerApi.test.ts`: base 17 pass / 1 fail. The original assertion is identical (22 != 0).
```text
# tests 18
# suites 1
# pass 17
# fail 1
# cancelled 0
# skipped 0
# todo 0
# duration_ms 1847.699493
```

### Protected files and Git hygiene
Exact git-native reference checked by git ls-remote and clone. `git diff --quiet 5557b86..HEAD -- <all protected pathspecs>`: exit 0.
`git rev-parse 5557b86:src/domain/waveCClient.ts HEAD:src/domain/waveCClient.ts`:
```text
4e1ee6b35adf261ab21852ce15a8318a440c3813
4e1ee6b35adf261ab21852ce15a8318a440c3813
```

`git diff --check 5557b86..HEAD`: exit 0, no output.
Touched implementation files only:
```text
.github/workflows/ci.yml
openapi.product.v1.yaml
server/index.ts
server/v4IntegrationPendingMatrix.test.ts
server/v4PendingBuyerApi.test.ts
server/v4PendingBuyerApi.ts
server/v4PendingBuyerWorker.pg16.test.ts
server/v4PendingReadSafety.ts
server/v4PendingWorkerApi.test.ts
server/v4PendingWorkerApi.ts
```

Report file is the only additional commit. No generated dist, SQL migration, package-lock or protected file is included.

## Appendix A. All final offline failures

- [PACK-B3-02] BUYER MFA verify/step-up allowed with role/action allowlist, tenant-owned target, <=300s single-use grant, and AGENCY 403
- stub-gap pack B: venues, GST/analytics artifacts, appeal responses, emergency contacts + SOS (real PG16)
- 033s symmetric pair revocation, users guard, and quota tenant-move (real PG16)
- [W64-03] ADMIN RBAC matrix, non-canonical role rejection, cross-tenant user isolation, CSRF guard & session scope narrowing
- 05. Real .github/workflows/ci.yml passes structural, job, path, and secret checks and reports unwired disk coverage honestly
- 06. CLI entrypoint scripts/check-ci-workflow-integrity.mjs --json succeeds and emits valid JSON report
- [PACK-W49-03] Full repository discovery includes all v4 suites and runs cleanly with 0 fail, 0 skip, 0 todo
- [BRIDGE-04] Every mapped serverSourceFile & httpPath segment exists verbatim in server/
- V4 Integration Pending & Reachability Matrix: honest audit with zero fake green
- [MIG-GUARD-08] Real workspace db/migrations/*.sql and db/rollback.sql pass all idempotency, FORCE RLS, and rollback order invariants
- [PACK-W60-03] server/v4* and server/keyset.ts enforce bounded query/loop limits with zero unbounded SELECT *
- [PACK-W60-04] Core shell, navigation, and server/v4* enforce Light Mode only, 4 roles only, and pan-India copy
- 05. Real repository audit checks db/migrations/ prefixes, 033* RLS, and zero Number(*paise) casts cleanly
- 06. Real repository audit reports EVERY missing 033i..033x migration & CI wiring honestly (ZERO fake green)
- 07. CLI entrypoint scripts/check-pre-ci-readiness.mjs --json exits non-zero (1) on blocked repo and returns parseable JSON
- [V4-PROMO-01] Reconciles exact 288/288 manifest totals with zero fake WIRED promotions on live workspace
- [V4-PROMO-02] CLI outputs single valid JSON object and respects --strict exit semantics
- 05. Real db/rollback.sql scan verifies atithi_v14 hygiene and honestly surfaces cross-schema FK blocker & uncovered schemas
- 03. Real repository triage reports snapshot gap honestly and categorizes all non-frozen server/ findings by P0/P1/P2, owner, and fixCommand
- runs against real server/ and src/ trees cleanly with zero self-findings and honest reporting
- real PG16 app_runtime/FORCE RLS and anonymous denial for mounted candidate reads
- Wave C real PG16 local records, candidate routes, RBAC, CSRF, idempotency, CAS and RLS

## Appendix B. All final offline skipped tests (including expected PG-only skip)

- Live PG16: migration 027 FKs/uniques/CHECKs, FORCE RLS, attendance reconciliation & M3 venue coverage # SKIP
- [V4-09A-PG16-01] Migration 035 live PG16 double-apply idempotency, FORCE RLS, and app_runtime SELECT+INSERT only # SKIP DATABASE_URL not set
- [FULLCHAIN-PG16-01] Apply 033_ + double-apply idempotency for 033d_ and 033e_ via MIGRATION_DATABASE_URL || DATABASE_URL # SKIP DATABASE_URL not set (requires live PG16 + MIGRATION_DATABASE_URL || DATABASE_URL)
- [FULLCHAIN-PG16-02] Verify all 033e_ FK indexes exist in pg_indexes and FORCE RLS holds across 033d_ tables # SKIP DATABASE_URL not set (requires live PG16 + MIGRATION_DATABASE_URL || DATABASE_URL)
- [FULLCHAIN-PG16-03] Enforces COOKIE_SESSION_ROLE_MISMATCH, STANDBY_ACCEPTED negative-weight check, and OFFER_ACCEPTED after CLAIM_PROMOTED block under app_runtime # SKIP DATABASE_URL not set (requires live PG16 + MIGRATION_DATABASE_URL || DATABASE_URL)
- [V4-08H.3-PG16-01] Migration 034 live PG16 idempotency, FORCE RLS isolation, Maker!=Checker trigger & ADMIN MFA lock # SKIP DATABASE_URL not set (runs in CI PostgreSQL 16 job)
- [V14.58] Wave H PG16: CRUD lifecycle, microsecond keyset pagination, optimistic lock, owner isolation, cross-tenant RLS & append-only audit # SKIP
- [PACK-B3-04] Live PG16 033d double-apply idempotency & runtime constraint/trigger verification # SKIP DATABASE_URL not set (runs in CI PostgreSQL 16 job)
- [PG-01] checkPgHealth succeeds against live PostgreSQL 16 # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [PG-02] Tenant isolation via RLS: Tenant A cannot read Tenant B rows # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [PG-03] redeemQrTokenAtomic succeeds once and returns REPLAY_DETECTED on replay # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [PG-04] claimNextPayoutBatch uses FOR UPDATE SKIP LOCKED with zero double-claims # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [PG-05] appendShiftMessage redacts raw phone/email server-side with leak_blocked=true # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [PG-06] reserveSponsorBudget idempotent retry does not double-debit sponsor_budget_wallets # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [PG-07] Stage 4A Gate 01: pool max=1 alternates Tenant A/B for 100 txns with forced rollbacks and 0 leakage # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [PG-08] P1-01: QR replay inside active withTenantTx does not abort enclosing transaction # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [PG-09] V14.25.1 Stage 4B: Live HTTP -> PG16 routes enforce RBAC, unified QR replay, shift/wallet auth, forced auth.sub, bounds, and payout lease reclaim # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [PG-10] V14.26 Stage 4C: fenced payout worker cycle, stale worker rejection, webhook replay/tamper guard, and GET /api/payouts/reconcile # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [PG-11] V14.26.2 Stage 4C-3: reclaimed lookup-before-redispatch, AMBIGUOUS_OUTCOME double-payout prevention, and payout_reversals durability with 2000-char last_error # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [PG-12] V14.29: atithi_product_v1 RLS, durable sessions revocation, audience isolation, QR sequence, self-approval/resolution guards # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [V14.57] Vizag Pilot end-to-end golden path (Waves A-G) as restricted app_runtime # SKIP
- [V14.51.2] Pilot Ops PG16: real PG sessions, authoritative shift-alert authz, user-scoped DPDP GET, owner_agency_id FK, and positive alias allowlist # SKIP
- [EXT038-PG16-01] Live PG16 double-apply idempotency, FORCE RLS, and app_runtime least-privilege verification # SKIP DATABASE_URL not set
- live PG16: migration 031 Maker!=Checker, immutability, FORCE RLS, immediate SOS ack & MFA step-up under app_runtime # SKIP
- Live PG16: migration 026 GiST exclusion, 4-role calendar isolation, cookie+CSRF flow, and 23P01 -> 409 SCHEDULE_OVERLAP # SKIP
- [V4-08H.2-PG16-01] Live PG16 033b integration suite (requires DATABASE_URL) # SKIP DATABASE_URL not set
- live PG16: migration 028 constraints, two-party swap race, 23P01 GiST overlap & hardened quotes under app_runtime # SKIP
- [SGA-PG16-01] Live: 033u double-apply is idempotent; FORCE RLS on 7 tables; app_runtime has no DELETE/TRUNCATE # SKIP DATABASE_URL not set
- [SGA-PG16-02] Live: cross-tenant reads/writes are invisible (RLS), CAS rejects stale versions, append-only logs refuse UPDATE/DELETE # SKIP DATABASE_URL not set
- [SGA-PG16-03] Live: export runner is a real state machine (QUEUED→SUCCEEDED), checksum matches deterministic CSV, second run claims nothing # SKIP DATABASE_URL not set
- [SGA-PG16-04] Live: webhook cycle signs, retries with backoff, and dead-letters when the attempt budget is spent # SKIP DATABASE_URL not set
- live PG16: migration 030 Maker!=Checker, immutability, FORCE RLS, and end-to-end MFA step-up under app_runtime # SKIP
- [W70-PG16-3B] concurrent MAX()+1 revisions: 30 parallel writers -> 0 23505, dense 1..30 # SKIP DATABASE_URL not set (runs in CI PostgreSQL 16 job)
- [W70-PG16-3C] concurrent preference versions per worker: 30 parallel writers -> 0 23505, dense 1..30 # SKIP DATABASE_URL not set (runs in CI PostgreSQL 16 job)
- [W70-PG16-3A] headcount cap: cap=5, 30 parallel assignments -> exactly 5 succeed, 0 over-allocation, 0 23505 # SKIP DATABASE_URL not set (runs in CI PostgreSQL 16 job)
- [W94-PG16] waveE commercial: cookie GET 200, Bearer GET 200, missing/invalid 401, cookie mutation CSRF/Origin enforced # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [W94-PG16] waveE commercial: revoked Bearer session -> 401 and WORKER still denied (no role widening) # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [W94-PG16] waveE commercial: cross-tenant isolation (tenant-B ADMIN cannot read tenant-A list rows) # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [W94-PG16] waveF governance: cookie GET 200, Bearer GET 200, missing/invalid 401, cookie mutation CSRF/Origin enforced # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [W94-PG16] waveF governance: revoked Bearer session -> 401 and WORKER still denied (no role widening) # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [W94-PG16] waveF governance: cross-tenant isolation (tenant-B ADMIN cannot read tenant-A list rows) # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [W94-PG16] waveD trust: cookie GET 200, Bearer GET 200, missing/invalid 401, cookie mutation CSRF/Origin enforced # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [W94-PG16] waveD trust: revoked Bearer session -> 401 and WORKER still denied (no role widening) # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [W94-PG16] waveD trust: cross-tenant isolation (tenant-B ADMIN cannot read tenant-A list rows) # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [W94-PG16] waveF cross-tenant: a template seeded by tenant A is invisible to tenant B # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [W96-PG16] waveJ finance-reports: cookie GET 200, Bearer GET 200, no credentials 401, invalid Bearer 401 # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [W96-PG16] waveL ops-views: cookie GET 200, Bearer GET 200, no credentials 401, invalid Bearer 401 # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [W96-PG16] waveM readiness-views: cookie GET 200, Bearer GET 200, no credentials 401, invalid Bearer 401 # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [W96-PG16] waveN final-views: cookie GET 200, Bearer GET 200, no credentials 401, invalid Bearer 401 # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [W96-PG16] waveO onboarding: cookie GET 200, Bearer GET 200, no credentials 401, invalid Bearer 401 # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [W96-PG16] waveP core-ops: cookie GET 200, Bearer GET 200, no credentials 401, invalid Bearer 401 # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [W96-PG16] waveR shell auth: cookie GET 200, Bearer GET 200, no credentials 401, invalid Bearer 401 # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [W96-PG16] waveX team-lead opt-in: cookie GET 200, Bearer GET 200, no credentials 401, invalid Bearer 401 # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [W96-PG16] waveX role allowlist still enforced after migration (cookie GET opt-in by WORKER allowed, unknown cookie 401) # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [W96-PG16] waveR OTP routes stay pre-auth reachable (no 401 without a session) # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [W96-PG16] pilot-ops worker-kyc accepts a valid idempotencyKey and rejects a PII-bearing one # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [V4-09C-PG16-01] Migration 037_batch2.sql live PG16 idempotency & FORCE RLS verification # SKIP DATABASE_URL not set (runs in CI PostgreSQL 16 job)
- [W80-M-08] real PG16: authenticated WORKER on /api/v1/final-ops/worker/overview is router-owned (mount closed the 404 catch) # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [W80-M-09] real PG16: authenticated ADMIN summary is mounted and returns live response # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [PACK-W154-L0] live target really is PostgreSQL 16.x (server_version_num target guard) # SKIP DATABASE_URL not set
- [PACK-W154-L1] live 033i_ + 033j_ double-apply replay succeeds with 0 errors # SKIP DATABASE_URL not set
- [PACK-W154-L2] live FORCE ROW LEVEL SECURITY blocks Tenant A from reading / updating Tenant B # SKIP DATABASE_URL not set
- [PACK-W154-L3] live worker_fee_paise = 0 CHECK rejects every non-zero fee insert # SKIP DATABASE_URL not set
- [PACK-W154-L4] live append-only ledger trigger rejects UPDATE and DELETE on gm25_event_ledger_chain # SKIP DATABASE_URL not set
- [PACK-W154-L5] live composite tenant-scoped UNIQUE constraints are enforced and tenant-scoped # SKIP DATABASE_URL not set
- [PACK-W154-L6] live rollback-only harness leaves zero residue after the run # SKIP DATABASE_URL not set
- [PENDING-PG16] 14 mounted read endpoints: durable auth, PG16/RLS, populated 401/403/200, privacy, precision and keyset isolation # SKIP DATABASE_URL not set (requires live PG16)
- [V4-09B-PG16-01] Real PG16: rejects cohort_size=3 & denominator<5 & numerator>denominator CHECKs, denies UPDATE/DELETE/TRUNCATE for app_runtime, and blocks cross-tenant FORCE RLS reads # SKIP DATABASE_URL not set (runs in CI PostgreSQL 16 job)
- [W56-MHC-04] Real PG16: standby_callout_batches CHECK (requested_headcount BETWEEN 1 AND 500) & trigger contract # SKIP DATABASE_URL not set (runs in CI PostgreSQL 16 job)
- [V14.52] Wave B PG16: real PG sessions, cross-tenant RLS, RBAC, agency FINANCE_APPROVED block, append-only enforcement, summary + shift-close # SKIP
- [V14.53] Wave C PG16: compliance gating, GiST cross-agency overlap, concurrent standby claim, keyset pagination, RLS, append-only audit log # SKIP
- [WCC-A-PG-01] 033w structure: FORCE RLS, append-only triggers, CHECKs, exactly-once, grants # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [WCC-A-PG-02] 033w is double-apply safe # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [WCC-A-PG-03] real single-transaction submit -> decide commits CAS + audit chain + one effect # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [WCC-A-PG-04] FORCE RLS isolates tenants and cross-tenant loads return no row # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [WCC-A-PG-05] append-only ledgers reject UPDATE/DELETE even inside a tenant transaction # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [WCC-A-PG-06] DB-level Maker != Checker and paise domain CHECKs fire with 23514 # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [WCC-A-PG-07] idempotency ledger binds (tenant, actor, operation, key) exactly once # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [WCC-A-PG-08] RLS is enforced with a missing app.tenant_id (fail-closed 42501) # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [WCC-A-PG-09] hardening migrations ship intact and are syntax-stable # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [WCC-A-PG-10] 033y installs the HMAC chain columns and the request guards # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [WCC-A-PG-11] a direct INSERT cannot mint an APPROVED request # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [WCC-A-PG-12] a plain UPDATE cannot forge APPROVED (no audit, no MFA, frozen material) # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [WCC-A-PG-13] audit rows require an out-of-DB keyed HMAC; effects require an APPROVED entry # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [WCC-A-PG-14] 033z webhook SSRF guard rejects internal targets at the SQL layer # SKIP DATABASE_URL not set (runs in CI postgres16 job)
- [CEB-PG16-01] Live: 033x double-apply is idempotent; FORCE RLS on 7 tables; FK indexes; app_runtime has only SELECT,INSERT # SKIP DATABASE_URL not set
- [CEB-PG16-02] Live: all 6 workflows execute atomic canonical mutations, exact paise and replay-safe journal # SKIP DATABASE_URL not set
- [CEB-PG16-03] Live: 401/403/404/409/422 probes and append-only effect guards # SKIP DATABASE_URL not set
- [CEB-API-PG16] Live HTTP: 200 apply, 200 replay, 409 IDEMPOTENCY_CONFLICT, 23502 -> 422 # SKIP DATABASE_URL not set (requires live PG16)
- [V14.54] Wave D PG16: grievances optimistic lock, idempotent incidents/SOS, agency scoping, PoSH hash, passport, payout status mirror, RLS, append-only # SKIP
- [V14.55] Wave E PG16: atomic Rule 46 serials, immutable invoices/notes, non-cash credit race & replay, ad slots, referrals, RLS, append-only # SKIP
- [V14.56] Wave F PG16: DPDP legal hold & retention gates, consent-gated outbox, concurrent SKIP LOCKED claim, default-deny city, maker-checker, RLS & append-only # SKIP DATABASE_URL not set (runs in CI PostgreSQL 16 job)
- Live PG16 Wave I: full lifecycle, ₹0 worker fee DB CHECK, append-only events, appeals & RLS isolation # SKIP
- Live PG16 Wave J: exact paise reconciliation across all 6 endpoints & cross-tenant RLS isolation # SKIP
- Live PG16 Wave K: all 8 portal read-views, worker 404 isolation & cross-tenant RLS isolation # SKIP
- Live PG16 Wave L: exact counts, quote total math & cross-tenant RLS isolation across all 6 endpoints # SKIP
- Live PG16 Wave M: exact counts, agency own-only isolation, IST expiry, keyset cursors & cross-tenant RLS # SKIP
- Live PG16 Wave N: manifest counts, C7 agency isolation, integer paise math, all 5 three-way match states & cross-tenant RLS # SKIP
- Live PG16 Wave O: profile optimistic lock & ADMIN verify, venue PATCH 409, licence IST expiry, W-00 locale round-trip & cross-tenant RLS # SKIP
- Live PG16 Wave P: B2 booking, B7 OT conflicts, B8 maker-checker, A-02 roster CSV import, B-03/C9 scoping & cross-tenant RLS # SKIP
- [T-WAVE-Q-PG16-01] Wave Q live PG16: atomic swap + GiST rollback, notifications scoping, ratings, Tally export, append-only & RLS # SKIP
- [T-WAVE-R-PG16-01] Wave R PG16: FORCE RLS, append-only error reports, masked SHA-256 OTP, cooldown, lockout, context switcher & session meta # SKIP
- [T-WAVE-S-PG16-01] live PG16 FORCE RLS, ₹0 CHECK, C10 atomic blast, M2 gate, M3 k-anonymity, L2 dry-run & I2 append-only # SKIP DATABASE_URL not set; live PG16 Wave S tests run in CI postgres16 job
- [T-WAVE-T-GOLDEN-01] Wave T PG16 unbroken golden journey: A1 full-dest cooldown, AGENCY correction AuthZ, atomic finance->payout continuity, W-06, and I3 Tally CSV # SKIP DATABASE_URL not set (runs in CI PostgreSQL 16 job)
- [T-WAVE-U-PG16-01] Wave U PG16: FORCE RLS, O-01 tenant lifecycle, maker-checker feature flags, and append-only audit log # SKIP
- [T-WAVE-X-PG16-01] Wave X PG16: FORCE RLS, opt-in, cold-start rotation, veto backup promotion, zero-gaming booster, append-only attestations, and bonus with zero worker fee # SKIP
- [T-WAVE-Y-FULL-E2E-01] Unbroken cross-wave PG16 E2E: login -> B2 booking -> quote/accept -> opt-in -> nominate -> no-show-sweep -> gate QR clock -> shift-close -> bonus -> W-06 tracker -> I3 invoice export -> O-01 bootstrap # SKIP DATABASE_URL not set (runs in CI PostgreSQL 16 job)

## Appendix C. All broad mixed PG16 failures

- [V4-08A.1-08] createAtithiOpsServer end-to-end cookie login, session probe, and CSRF-protected booking creation
- [PACK-B3-02] BUYER MFA verify/step-up allowed with role/action allowlist, tenant-owned target, <=300s single-use grant, and AGENCY 403
- [PG-02] Tenant isolation via RLS: Tenant A cannot read Tenant B rows
- [PG-03] redeemQrTokenAtomic succeeds once and returns REPLAY_DETECTED on replay
- [PG-04] claimNextPayoutBatch uses FOR UPDATE SKIP LOCKED with zero double-claims
- [PG-05] appendShiftMessage redacts raw phone/email server-side with leak_blocked=true
- [PG-06] reserveSponsorBudget idempotent retry does not double-debit sponsor_budget_wallets
- [PG-07] Stage 4A Gate 01: pool max=1 alternates Tenant A/B for 100 txns with forced rollbacks and 0 leakage
- [PG-08] P1-01: QR replay inside active withTenantTx does not abort enclosing transaction
- [PG-09] V14.25.1 Stage 4B: Live HTTP -> PG16 routes enforce RBAC, unified QR replay, shift/wallet auth, forced auth.sub, bounds, and payout lease reclaim
- [PG-10] V14.26 Stage 4C: fenced payout worker cycle, stale worker rejection, webhook replay/tamper guard, and GET /api/payouts/reconcile
- [PG-11] V14.26.2 Stage 4C-3: reclaimed lookup-before-redispatch, AMBIGUOUS_OUTCOME double-payout prevention, and payout_reversals durability with 2000-char last_error
- [S-01] GET /api/health returns ok, security headers, and never leaks secret values
- [S-03] POST /api/webhooks/razorpay rejects forged HMAC (401) and fails closed (503 WEBHOOK_STORE_UNAVAILABLE) without PG pool
- [S-19] V14.29: All 15 /api/v1 routes (P0-01..P0-03, P1-01..P1-08, P1-12, P2-04)
- [SGA-PG16-04] Live: webhook cycle signs, retries with backoff, and dead-letters when the attempt budget is spent
- [W64-03] ADMIN RBAC matrix, non-canonical role rejection, cross-tenant user isolation, CSRF guard & session scope narrowing
- 05. Real .github/workflows/ci.yml passes structural, job, path, and secret checks and reports unwired disk coverage honestly
- 06. CLI entrypoint scripts/check-ci-workflow-integrity.mjs --json succeeds and emits valid JSON report
- [W70-PG16-3B] concurrent MAX()+1 revisions: 30 parallel writers -> 0 23505, dense 1..30
- [W70-PG16-3C] concurrent preference versions per worker: 30 parallel writers -> 0 23505, dense 1..30
- [W70-PG16-3A] headcount cap: cap=5, 30 parallel assignments -> exactly 5 succeed, 0 over-allocation, 0 23505
- [PACK-W58-02] Recovery idempotency: duplicate keys, bounded retry-budget backoff caps, and fail-closed 503 guards
- [PACK-W49-03] Full repository discovery includes all v4 suites and runs cleanly with 0 fail, 0 skip, 0 todo
- [PACK-W154-L1] live 033i_ + 033j_ double-apply replay succeeds with 0 errors
- [PACK-W154-L2] live FORCE ROW LEVEL SECURITY blocks Tenant A from reading / updating Tenant B
- [PACK-W154-L3] live worker_fee_paise = 0 CHECK rejects every non-zero fee insert
- [PACK-W154-L4] live append-only ledger trigger rejects UPDATE and DELETE on gm25_event_ledger_chain
- [PACK-W154-L5] live composite tenant-scoped UNIQUE constraints are enforced and tenant-scoped
- [PACK-W154-L6] live rollback-only harness leaves zero residue after the run
- [BRIDGE-04] Every mapped serverSourceFile & httpPath segment exists verbatim in server/
- V4 Integration Pending & Reachability Matrix: honest audit with zero fake green
- [MIG-GUARD-08] Real workspace db/migrations/*.sql and db/rollback.sql pass all idempotency, FORCE RLS, and rollback order invariants
- [PACK-W60-03] server/v4* and server/keyset.ts enforce bounded query/loop limits with zero unbounded SELECT *
- [PACK-W60-04] Core shell, navigation, and server/v4* enforce Light Mode only, 4 roles only, and pan-India copy
- 05. Real repository audit checks db/migrations/ prefixes, 033* RLS, and zero Number(*paise) casts cleanly
- 06. Real repository audit reports EVERY missing 033i..033x migration & CI wiring honestly (ZERO fake green)
- 07. CLI entrypoint scripts/check-pre-ci-readiness.mjs --json exits non-zero (1) on blocked repo and returns parseable JSON
- [V4-PROMO-01] Reconciles exact 288/288 manifest totals with zero fake WIRED promotions on live workspace
- [V4-PROMO-02] CLI outputs single valid JSON object and respects --strict exit semantics
- 05. Real db/rollback.sql scan verifies atithi_v14 hygiene and honestly surfaces cross-schema FK blocker & uncovered schemas
- 03. Real repository triage reports snapshot gap honestly and categorizes all non-frozen server/ findings by P0/P1/P2, owner, and fixCommand
- runs against real server/ and src/ trees cleanly with zero self-findings and honest reporting

## Appendix D. All broad mixed PG16 skipped tests

- [W80-M-08] real PG16: authenticated WORKER on /api/v1/final-ops/worker/overview is router-owned (mount closed the 404 catch) # SKIP seed requires a privileged DATABASE_URL (got: Missing app.tenant_id session setting for tenant isolation)
- [W80-M-09] real PG16: authenticated ADMIN summary is mounted and returns live response # SKIP seed requires a privileged DATABASE_URL (got: Missing app.tenant_id session setting for tenant isolation)

## Operator handoff

Apply the patch from repository root at exact base after the other account's work is safely resolved. First `git apply --check chatgpt2-pending-buyer-worker-mount.patch`; then `git apply chatgpt2-pending-buyer-worker-mount.patch` only if check passes. Do not force-push, do not auto-merge a failing global gate, do not replace protected files or change navigation statuses. Rerun the exact new named CI test against a disposable PG16 DB with canonical slices including 037_batch3. Re-evaluate existing global failures independently before any production release.
