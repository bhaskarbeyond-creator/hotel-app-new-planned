# AtithiOps V4 — R1–R5 remediation and independent audit report

**Exact base**: `f0fb0280a670f99c747dc25bc9c3d9fff28d26d0`, `audit/v4-isolated-slices`. **Target**: isolated development branch `audit/v4-remediation-10of10`. No changes to main. **Verdict: UNANIMOUS VETO on paid pilot/production; partial, real engineering remediation.** Do not mark further destinations VERIFIED or claim 10/10. Baseline report was read from checkout before edits.

## Independent scores

| Independent reviewer | Baseline | Delta re-audit | Release verdict |
|---|---:|---:|---|
| Security | 4.8 | 6.5 | VETO |
| Runtime QA | 4.5 | 6.1 | VETO |
| Architecture/competitor/UX | 4.0 | 4.4 | VETO |
| Mean (unweighted) | 4.43 | 5.67 | VETO |

These are three independent adversarial source-and-test reviewer judgments, not percentages or a fabricated formal certification. Intermediate re-audit mean was 5.13; reviewers independently rechecked final local logs, six new browser tests, PG regressions and migrations before the final re-score. Security rubric (five categories /2): paired sessions 1.9, canonical policy 1.0, money 1.6, privacy 1.3, authorization/effects and verification 0.7. Runtime rubric (/2): build/reconciliation 1.6, security regressions 1.5, business fidelity 0.8, visible feature closure 1.0, accessibility/UX 1.2. Architecture original five-category rubric (/2): core engineering 1.7, policy/domain 0.8, finance 0.5, staffing/safety 0.9, enterprise reporting/onboarding 0.5. No simulated external platform consensus.

## Base CI reality (verified GitHub)
[CI #468, run 53024459599](https://github.com/bhaskarbeyond-creator/hotel-app-new-planned/actions/runs/53024459599) at exact SHA: **failure**. Verify job failed `T-V14511-01` at `src/domain/domain.test.ts:6335` because invalid fixture token failed before schema validation. PG16 job failed `PACK-B4-03` at `server/fkIndexes033e.test.ts:489` for 46 uncovered FK indexes in 033m..033o. Playwright job cancelled. This is distinct from baseline report's local evidence.
- Domain test now tests invalid token rejection independently, then tests malformed response via supported cookie transport; KYC now asserts exact schema error. No weakened assertions. Full domain 155/155.
- 033r adds exactly 47 full leading-column indexes (46 preexisting, 1 new paired session FK). Unchanged dynamic static FK suite 4/4. Migration also supplies column-only UPDATE(active,role) for existing canonical user-control repository, not table-wide update; CI creation path matches. This permission is required by the actual SELECT FOR UPDATE and subsequent writes. The current app-level last-admin/self-lockout guard remains; direct app_runtime SQL can change active/role within RLS without a DB-level last-admin invariant, no HTTP bypass demonstrated. This remains a security hardening requirement; do not grant this role to humans or external clients.

## R1 — security and precision

- **Paired revocation:** `server/productApi.ts`, `server/productPgRepository.ts`, `db/migrations/033p_session_pair_revocation.sql`. Each login atomically writes linked cookie and bearer records; pair FK constrains tenant and user, one cookie per bearer, trigger revokes paired bearer on cookie revocation in same transaction. Reverse logout uses cookie-first order, independent device remains valid. Existing bearer credentials without a historical pairing cannot be linked safely: deployment explicitly revokes them once; users must reauthenticate. Keep release notice and deployment order. New direct PG regression and offline browser rotation tests. Administrative revocation audit counts were initially underreported by trigger order: now lock cookie rows, update/count bearers, then cookies; new PG regression exercises two paired sessions. Do not equate with complete race-proof formal verification.
- **Policy enforcement:** common authenticated product gate in `server/index.ts:507–524,711–744` verifies peer through trusted proxies and tenant RLS, blocks Admin login/access on IP denial, blocks non-emergency mutations during maintenance; session exit remains reachable. Existing separate auth engines and all route exemptions require exhaustive inventory. `033q_booking_quota_and_mask.sql` adds a tenant advisory lock + DB trigger for canonical booking inserts/reactivation/headcount increase, quota policy versions serialize, and Wave C idempotency lookup precedes quota mutation guard (`waveCE2eApi.ts:109–137`). PG regression: replay success at quota, new canonical booking 409, legacy maintenance 503, spoofed admin IP 403, denied login sets no cookie. Current guard still blocks otherwise valid replay after maintenance (not quota) and buyer approval cap applies only selected Wave C paths; app-wide cap and concurrency tests remain open.
- **Precision:** shared exact safe numeric projection `server/legacyMoney.ts`; Wave E/S, governance, final Admin/Buyer/Agency, reports selected paths replaced unchecked conversions. Legacy response remains number inside safe range, fails typed on overflow, no rounding; new Wave C decimal strings retained. Tested exact boundaries and masks. Wider sweep remains open (not all DB constraints bound BIGINT; examples `standbyReplacementApi.ts:618`, `waveXApi.ts:370–371,887–888`). Verify each caller's error mapping and end-to-end signed provider/invoice/reversal calculations before certification. No change to package lock or frozen original Wave C client.
- **M3/privacy:** `waveCBatch2Api.ts:52–53` groups by worker, not observation rows, bool_and per subject. Payout test inserts 10 rows from one worker, expects suppression. `033q` masks future UPI writes strictly; existing nonconforming rows are hidden on changed projections; no destructive historical rewrite, constraint is NOT VALID pending repair/validation. NFKC/trim and labeled sensitive free text guard improved; cannot guarantee all unlabelled identifiers are rejected. Remaining band intervals (`waveCBatch2Api.ts:65`, `contracts.ts`) conflict with 5–9/10–14/15+ rubric; other cohort semantics and retention review outstanding.

## R2 — canonical approvals and tenant context

`waveCBatch2Api.ts:136–170` now executes actual headcount review and feature rollout in same transaction as proposal decision, source-version CAS, maker/checker and existing grant/audit receipt. Headcount only open bookings, disallows active obligations; checks cap, changes canonical headcount+row version, rejects stale. Rollout writes canonical tenant feature flag and version. Direct PG assertions inspect resulting canonical rows. Shared Wave C append-only chain remains; canonical admin audit projection omits rollout event (`waveUApi.ts:1014–1026`) — reconcile with shared canonical audit action service. Other 12/14 Batch 2 approval destinations and Batch 3 agency review queues still persist decisions instead of implementing business effects. No false closure. `waveCBatch3Api.ts:111` stores property selection but `productPgRepository.ts` canonical path still checks primary property; app-wide property context, membership revocation and target ownership remain P0. Lock-order/deadlock and concurrent competing obligation changes still require tests.
- Modal now accepts optional fresh TOTP and requests intent-bound grant; sensitive input cleared, server errors in dialog, Cancel/Escape disabled during committing. Initial enrollment for non-admin roles remains absent; browser existing enrollment tests do not prove new-user setup UI. Grant must be single-use and same intent; no weakening of existing guard.

## R3 — 12 missing primary workflows

| Destination | State after delta | Exact remaining action |
|---|---|---|
| admin.command.sla-timers | OPEN | Dispatch and check-in timers, not late dispute count (`waveCE2eApi.ts:128`) |
| admin.reports.scheduled-exports | OPEN | Persisted queue scheduler and frozen artifact download (`:57`) |
| admin.adapters.webhooks | OPEN | Outbound queue/backoff/dead-letter, not inbound signature list (`:59`) |
| buyer.venues.map | OPEN | Permission-scoped gate visualization with no exact GPS leaks (`waveCBatch2Api.ts:34`) |
| buyer.venues.zones | OPEN | Actual scoped zone CRUD via canonical geofence repository (`:35`) |
| buyer.invoices.gst-downloads | OPEN | Authorized GST PDF generation/download, not issued rows (`waveCE2eApi.ts:46`) |
| buyer.analytics.exports | OPEN | Real export create/frozen artifact/download (`:58`) |
| buyer.settings.sessions | IMPLEMENTED (UNVERIFIED by manifest) | Canonical own session list/selective revoke, no fake projection; fresh acceptance below |
| agency.disputes.appeals | OPEN | Genuine worker fairness appeal response (not generic agency dispute review; `waveCBatch3Api.ts:131–149`) |
| agency.settings.sessions | IMPLEMENTED (UNVERIFIED by manifest) | Same canonical session panel |
| worker.safety.emergency | OPEN | Emergency directory and monitored SOS closed-loop, not local record only (`waveCBatch2Api.ts:244–247`) |
| worker.account.devices | IMPLEMENTED (UNVERIFIED by manifest) | Same canonical session panel |

`ProductShellView.tsx:3195` routes the three session/device IDs into existing `ActiveSessionsPanel` under Wave C route boundary. New browser tests check other context cookie and bearer immediately 401 after selective revoke, current context still 200, across 375/1280. Manifest does not automatically gain VERIFIED state. Still need first-use/non-admin localized controls, cross-user/tenant negative UI, self revoke and full role sweeping. Nine primary functions remain open. Runtime reviewer estimates 33/155 directly browser-tested destination IDs; 122 not directly browser-covered.

## R4 — UX
`docs/UI_UX_CSS_JS_MANDATE.md` documents token-only Light Mode, evidence-diff, semantic status, mobile and keyboard/axe rules, exact money, scoped lazy CSS, and owner-authorized performance budgets. Six shells share `wavec-executive.css`. Scoped palette and actual 44px touch controls; before/requested evidence, status chips, responsive layout, reduced motion and Indic fallback. The first actual browser run detected contrast transients during foreground/background transitions; these transitions were removed rather than weakening axe. Added diagnostic node detail to same empty-violation assertion. No runtime dependency additions. Route stylesheet excluded from service worker precache. General legacy ratchet not increased. `check-ui-rollout-gates.mjs` adds exact content-hash exceptions for the explicitly authorized new migration/legacy fixes/mandate, no blanket path or protected-token waiver; subsequent edits fail until reviewed.
- 134 shallow wrappers not all deepened, no whole-app locale parity (legacy sessions English and application-wide only EN/TE/HI), no claim of competitive superiority. Ten UX dimensions remain unscored globally; browser data covers tested Wave C surfaces, not every destination. Full external 4-platform review not conducted.

## R5 — verification on disposable local PG16.16

| Gate | Actual result |
|---|---|
| TypeScript noEmit / Vite build | PASS / PASS |
| Domain suite | 155/155 PASS (no skips) |
| Core suites (node --import tsx direct equivalent; tsx CLI IPC blocked by sandbox) | 256 pass / 3 explicit skips / 0 fail of 259 |
| Offline cookie/auth + precision | 58 pass / 21 PG-only skips / 0 fail of 79 |
| Wave C live PG16.16 | 24/24 PASS (23 subtests + parent); no skips; app_runtime |
| 033p/q/r migrations ×2 | PASS; 47 indexes; active/role update true, password_hash update false |
| Fresh-schema complete migrations and slices | PASS (double apply except initial); 0 unindexed FKs after 033h; forced RLS and cross-tenant test PASS |
| FK dynamic regression | 4/4 PASS unchanged assertions |
| GM25 integration/static harness | 29/29 PASS with migration-owner connection, rollback-only harness. Earlier attempt as app_runtime failed DDL permissions; not a runtime-role failure proof. Separate fresh schema/RLS proof PASS. Deterministic domain receipt six steps + five chaos scenarios PASS; no claim exact unlocated 17/17 gate. |
| Browser Wave C + WaveCE2e | 40/40 PASS, 375/1280, five locales and axe, Chromium 158 temporarily installed outside repo. Previous missing-system-Chromium attempt never executed pages; first actual run 30/40 with ten contrast failures corrected by removal of color interpolation. |
| Isolated + CI hardening | 4/4 + 1/1 PASS |
| Static strict reconciliation | 288/288 PASS |
| Wave C static contract / UI rollout | PASS; initial CSS 9,118 B, entry JS 25,395 B, lazy Wave C CSS 1,363 B, lazy Wave C JS 21,538 B gzip. No Wave C route/locale precache. |
| Source + dist secrets | PASS: 1,011 tracked files, 116 dist files, SW scanned, zero secrets / first-party sinks / blueprint leaks |

Version limitations: local Node 24.24 instead of CI Node 22; local browser package is isolated and not added to lockfile. Initial combined auth+PG test mixed in an offline fixture and failed; separately scoped offline and live Wave C suites above prove the targeted behavior. Full CI suite not reproduced, including remote workflow jobs and all PG legacy tests.

Remote 3/3 on this delta not established. External payments, SMS, legal/CA checks, paid pilot and unanimous approval not established. Strict reconciliation is architectural coverage, **not** 288 completed destinations. No exact GPS/secret output in runtime test evidence. Do not use production credentials in smoke runs.
Protected originals: `src/domain/waveCClient.ts` blob 4e1ee6b35adf261ab21852ce15a8318a440c3813; lockfile SHA256 9d6d6bd9e2fbfd58d97db91a2b917f86c9f36f1d15925ae016ee5f5e3dff9f71; frozen tokens blob 75f08a7211f3647abae2f70aed6a4ba5083abb57; rollout baseline 48d83c7998f3498edb82b940acac1712070e5c13.

## Next exact order / release stop
1. **P0** one canonical multi-property membership resolver and shared approval cap service across route inventory; ensure fail-closed property/team revocation, no write without tenant/property scope.
2. **P0** canonical mutations for remaining review-only actions, real canonical audit visibility, rollback/receipt replay and MFA challenge+first enrollment in all eligible roles. Approval can never imply successful external provider dispatch.
3. **P0** exact BigInt money pipeline through remaining unbounded legacy fields and deliberate legacy overflow responses, reconciliation/export safety. Concurrent policy/booking lock-order suite and historical session rollout verification.
4. **P1** close nine missing operation surfaces in R3 table (rank: safety, SLA/backup fulfillment, zone/gate, controlled GST/exports, outbound provider retry, appeal responses); real PG16 + separate role/tenant/negative browser tests; retain provider-unavailable 503 when keys absent.
5. **P1** correct M3 band/subject coverage, historical mask sanitation, first-use MFA, source audit, localized domain statuses and remaining shallow workflows.
6. Re-run complete Node22 verify, PG16.16, browser/axe on SHA, no unexplained skips; independent three reviewer re-score, competitor evidence and external verification. Require all explicit production gates (including real adapter keys and qualified sign-offs) before promotion.
