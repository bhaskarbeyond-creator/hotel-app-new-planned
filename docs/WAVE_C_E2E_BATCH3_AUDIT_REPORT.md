# AtithiOps V4 — Wave C Batch 3 candidate audit

**Binding coverage milestone: 155/155 (100.00%) explicit mounted PG16-backed local bindings. Production verdict: HOLD / VETO. NOT_AVAILABLE closure in the authoritative manifest is not achieved.**  
Date: 1 January 2027 (IST). Pinned branch and HEAD: `audit/v4-isolated-slices @ 6b216cfd205e443aeea2e93ad6a21c281e808f2a`. Local worktree only, no commit, push, merge, or main changes.

## 1. Gaps, qualifications and release blockers FIRST

- **17/17 new explicit destination bindings, 138 → 155 total.** All 155 have concrete local SQL-backed read or write paths, not unavailable-only pages. This measures implementation of binding routes and local scope, NOT complete business semantics or per-destination production acceptance. All 17 new destinations were exercised by grouped real PostgreSQL and Chromium scenarios, not 17 independently exhaustive acceptance matrices.
- **0 new WIRED, 0 VERIFIED, 155 still authoritative NOT_AVAILABLE.** No fabricated evidenceRef. The full product lifecycle, per-ID adversarial tests, independently reproducible SHA-bound remote CI evidence, and where applicable legal/provider evidence are not established. No blanket status promotions. Prior 72 WIRED remain unverified; 35 INTEGRATION_PENDING and 26 STATIC_LOCAL remain separate.
- Batch 3's precise internal/local scope and outstanding functional limits are in §3. In particular, invitations cannot be delivered without an implemented/configured provider adapter; test redemption uses a hash-only fixture representing a previously delivered code, not a simulated provider success. Quota/maintenance/IP rules are enforced in the described Wave C namespace, not across every legacy route; multi-property selection does not change legacy active auth identity. Retention setting is not a retention purge scheduler. Payout batch creation is not settlement or maker/checker payout execution.
- Prior 138 bindings retain Batch 2 limitations: local approval decisions do not generally execute canonical rate, credit, fee, funds, arbitration, close-period, commercial, or governance ledger effects; local preventive action is a plan. Property protocols/venue rules and buyer review decisions are not universally enforced by legacy scheduling. Governance RBAC/RLS reports read evidence, not a complete live matrix/scanner. Onboarding records are not go-live or signed agreement activation. Venue maps expose coarse zone/status, not interactive maps or exact GPS. Worker cancellation is acknowledgement/request; SOS is a local signal, not emergency dispatch; training ack is not certification. DPDP receipt is not completed subject export/deletion. Directory, templates, alerts and checklists are limited local projections/workflows rather than complete case-management engines. Report windows and export/scheduler/filter support remain narrow, some reads only have endpoint/empty-fixture coverage.
- External dispatch guards do not prove vendor connectivity. No live RazorpayX/bank UTR, EPFO/ESIC TRRN, SMS/WhatsApp/email/OTP, eKYC or GST/Tally credentials were provisioned or verified. Legal sign-off for 26 STATIC_LOCAL pages and executed agreements is absent. Vendor or legal gates are not an excuse for the internal limitations above.
- No full-project remote CI, production deployment, external security audit, complete dependency audit or full competitor workflow benchmark (Prestix, VoltSky Jobs, QuickEventStaff, Urban Company, Deputy, Harri). No certification of all legacy PII/token sinks or all legacy role bypasses. Existing Wave X legacy alias remains. The 24 declared overlap rules include one not exercised as a collision in the current content (23 actual resolved); no missing slices, uncovered IDs or unexpected winners.
- Five Wave C dictionaries remain lazy/isolated; localized heading/field layout and sampled shell WCAG 2.1 AA axe checks pass at both requested viewports. Some domain codes and legacy chrome remain untranslated. Not a whole-app WCAG or zero-mixed-language certificate.
- Original ~45-file ceiling exceeded: 60 changed from pinned base (36 added, 24 modified, including prior batches), 4 protected files unchanged. Prior ProductShellView deep-link/auth-retention change exceeds the original single-boundary-only request. No dependency/lockfile/tokens/budget change.

## 2. Exact local-binding count and authoritative hub truth

|Surface|Batch 2 bound|Batch 3 added|Final bound|Unbound local routes|
|---|---:|---:|---:|---:|
|ADMIN|38|7|45/45|0|
|BUYER|39|4|43/43|0|
|AGENCY|34|5|39/39|0|
|WORKER|25|0|25/25|0|
|PUBLIC|2|1|3/3|0|
|TOTAL|138|17|155/155|0|

C1 15/15, C2 23/23, residual 117/117. Shell bindings: 63 table, 28 intake, 27 preference, 20 metric, 17 queue. 26 separate STATIC_LOCAL content routes, not counted in the dynamic 155.

Exact `print-hub-truth.mjs` before Batch 3 vs after Batch 3 (outputs identical):

|Surface|Total|WIRED before → after|INTEGRATION_PENDING|STATIC_LOCAL|NOT_AVAILABLE|VERIFIED|
|---|---:|---:|---:|---:|---:|---:|
|TOTAL|288|72 → 72|35 → 35|26 → 26|155 → 155|0 → 0|
|ADMIN|70|23 → 23|2 → 2|0 → 0|45 → 45|0 → 0|
|BUYER|68|17 → 17|8 → 8|0 → 0|43 → 43|0 → 0|
|AGENCY|69|23 → 23|7 → 7|0 → 0|39 → 39|0 → 0|
|WORKER|48|9 → 9|8 → 8|6 → 6|25 → 25|0 → 0|
|PUBLIC|33|0 → 0|10 → 10|20 → 20|3 → 3|0 → 0|

Original exact-base baseline: 72 WIRED, 35 integration pending, 181 NOT_AVAILABLE, 0 VERIFIED; 26 were moved to STATIC_LOCAL in earlier Wave C work. Router truth: 9/9 existing slices mounted V1, 0 missing, 0 legacy-only, Wave X legacy alias present. Selector reports stub=216, unifiedLazyBound=33, externalGated=0; those inherited status metrics do not mean providers are available. Exact JSON appended in §8.

## 3. Final 17 specific workflows and remaining limits

|Destination|Real implemented local behavior|Outstanding before full destination promotion|
|---|---|---|
|admin.finance.payout-batches|Append-only batch and 1–6 eligible FAILED/SCHEDULED_SANDBOX worker payout tracker items, source ownership checks, distinct tracker uniqueness, exact BigInt sum verified by deferred DB trigger, keyset listing, idempotent receipt, dispatch 503.|No actual live RazorpayX/bank execution, UTR, reconciliation, production settlement lifecycle or independent payout batch execution approval.|
|admin.adapters.messaging|Versioned SMS/WhatsApp message template, safe text validation, durable CAS record, dispatch 503.|No credential provisioning, actual recipient delivery, provider callback or full provider configuration UI.|
|admin.adapters.api-clients|Versioned client registration, canonical 43-character base64url secret hash only, rotate/revoke; constant-time secret check on explicit read-only machine status/report endpoints, scope enforced and reporting banded.|User generates secret; server cannot prove entropy. No full management roster UI (GET most recent record), no complete production rate limits, secret issuance service, or external client certification.|
|admin.tenants.quotas|Persisted versioned booking/headcount limits, checked at Wave C rebook, draft creation/submission under scoped lock.|Not enforced by all legacy booking endpoints or all resource kinds.|
|admin.tenants.maintenance|Versioned NORMAL/MAINTENANCE record with expiry; non-ADMIN Wave C mutations guarded.|Not globally enforced, no future scheduled start or maintenance orchestration.|
|admin.access.invitations|Versioned issue/revoke for existing active BUYER/AGENCY; tenant/property/agency from real scope. 256-bit code generated and hash stored, raw code never returned, delivery 503.|No new-account provisioning, no provider to securely deliver/rotate code, no UI-issued invite redeemable until delivery implemented.|
|admin.access.ip-rules|Strict PostgreSQL CIDR parse, host bits invalid, guard against blocking own peer, trusted proxy rules, Wave C ADMIN source guard.|Legacy/admin endpoints outside Wave C not governed; no independently accessible recovery control.|
|buyer.venues.multi-property|Read primary and accepted invite properties; authorized versioned property selection and read-back.|Legacy active property/auth identity not switched, downstream booking/finance scope remains legacy primary.|
|buyer.analytics.fill-speed|SQL cumulative accepted quote headcount and staffing target, 30-day time-to-fill, k≥5 bands and complementary cell suppression, no exact count leak or false zero.|Quote updated_at is a proxy, not immutable fulfilment event; historical completeness and filters unverified.|
|buyer.settings.team|Versioned scoped membership against existing active user and accepted invitation in same property.|No universal integration with legacy permission checks or comprehensive team administration.|
|buyer.settings.approvals|CAS property thresholds; enforced for Wave C PO/headcount proposals.|Does not cover legacy/non-Wave-C financial and operational approval routes.|
|agency.onboarding.agreements|Owned onboarding-profile version and supplied SHA256 document digest, independent active agency checker, action-intent TOTP MFA ≤300s, decision/audit persistence.|Digest not independently verified legal contract/signature; no legal countersignature/go-live gate.|
|agency.disputes.appeals|Owned closed-dispute source, versioned request and typed UPHOLD/DISMISS/REMAND review; independent agency checker and intent-bound MFA.|Local decision not canonical case reopening/transition or SLA enforcement.|
|agency.settlements.holds|Owned GST invoice amount, typed hold request/release-request CAS state, local receipt and dispatch 503.|No canonical bank hold/release or actual payment reconciliation.|
|agency.settings.team|Versioned accepted-invite membership; checker authorization uses active agency team membership.|Legacy permission system not completely integrated; no external onboarding.|
|agency.settings.privacy|Versioned retentionDays and exportAllowed; exportAllowed checked on Wave C settlement export.|No retention purge scheduler or whole-app policy enforcement.|
|public.access.invite|Signed public cookie, Origin/CSRF, hashed single-use expiring code, DB checks latest enabled invite and valid actor/role, replay scoped to visitor, append-only public receipt chain, no plaintext token echo.|Provider delivery absent; test uses hash-only seed and original test code, not delivered email. No automatic auth or OTP/eKYC proof; 10-minute receipt-cookie scope; no production invalid-invite abuse/rate cap.|

No unbound local route IDs remain. Provider dispatch is explicitly fail-closed for payout batch, agency hold, messaging and invitations in this batch. Earlier KYB/bank request and approved payout review dispatch also have 503 guards. Other vendor rails must still be implemented/provisioned; no claim that their eventual dispatch is accepted.

## 4. Implementation/security scope and changed files

- Added `db/migrations/033o_wave_c_batch3_tables.sql` (18 tables, 43 total from Wave C 033m/033n/033o); PostgreSQL 16.16 double apply passed. Tenant composite keys, FORCE RLS, least-privilege app_runtime SELECT/INSERT, immutable row UPDATE/DELETE/TRUNCATE guards, versioned CAS and advisory locks, explicit nonnegative BIGINT paise, inherited actor/idempotency/digest receipt, append-only hash chain. No new worker-fee, wallet or stored-balance fields.
- Added `server/waveCBatch3Api.ts` and `src/navigation/waveC/batch3Contracts.ts`; routed through `server/waveCE2eApi.ts`, mounted under /api/v1/wave-c-bindings. Existing real auth and server-derived tenant/role, Origin/CSRF, bounded schemas, exact decimal-string money contracts, safe masked projections. No generic audit/events substitute for workflows.
- New machine status/report endpoint authenticates with scoped hash-only credential and constant-time digest comparison; locator alone does not grant authorization. No fifth human role. New independent public invite-chain records do not invent SYSTEM actor.
- Agency MFA action is narrowly scoped to agency decision workflow; active separate checker, target/path/body-bound TOTP grant and source version checks. Authenticated mutation audit uses inherited chain; public invite consumption has its own chain.
- Extended existing client, catalogs, five dictionaries, form/preference/table/queue shells, CI migration order, exact 155-ID static check and narrow frozen path allowance. CSS unchanged byte-for-byte, no new emitted classes. Legacy client unchanged.
- Additional inherited auth race fixed: concurrent or delayed cookie-touch timestamps cannot move last_seen_at or idle expiry backwards; PostgreSQL guard and in-memory implementation monotonic, existing absolute expiry cap retained. PG regression explicitly demonstrates stale timestamp no rollback.
- Final full delta: 36 added, 24 modified, 12,736 insertions, 115 deletions; legacy files and frozen allowed paths are disclosed by patch. No changes on main.

## 5. Actual executed local verification

|Test/gate|Result|
|---|---|
|npx tsc --noEmit|PASS exit 0|
|npm run build|PASS exit 0|
|Real PG16.16 Wave C suites: server/waveCE2e.pg16.test.ts, server/waveCBindings.pg16.test.ts, server/waveC.test.ts|28 passed, 0 failed, 0 skipped (Node includes nested parent)|
|Native Chromium Playwright GM25 + Wave C static + Wave C PG16 E2E|37 passed, 0 failed, 0 skipped; 2.7m, 8 added Batch3 role/viewport scenarios|
|Existing cookieSession.test.ts and adminMfa.test.ts|40 passed, 0 failed, 0 skipped|
|server/v4Gm25ApiAdapters.test.ts|17 passed, 0 failed, 0 skipped|
|scripts/check-isolated-hardening.test.mjs|4 passed, 0 failed, 0 skipped; one assertion deliberately validates no-DB explicit SKIPPED output, not a skipped test|
|Wave C catalog/unit tests|3 passed, 0 failed, 0 skipped|
|**Total reported test cases across these invocations**|**129 passed, 0 failed, 0 skipped** (not every repo test; nested test parent included)|
|check-wave-c-contracts.mjs|PASS; static contract only, operational acceptance not established by script|
|check-pending-blueprints.mjs|PASS BP01–BP07, 216 pending parity, SW clean|
|check-verification-evidence.mjs|PASS 288 checked, 0 VERIFIED|
|check-all-slices-reconciliation.mjs --strict|PASS 288/288, 0 uncovered/collisions/unexpected winners/missing slices; 23 resolved overlaps|
|check-ui-rollout-gates.mjs|PASS exact base, frozen paths, no budget weakening, no dark mode|
|check-secrets.mjs --require-dist|PASS 0 findings, 0 sinks, 0 blueprint leaks; 1,001 scanned tracked files, 115 dist files, SW scanned|
|033o migration applied twice|PASS 2/2 applications on real PG16.16|
|Protected-file comparison|PASS 4/4 blobs and SHA256 match|
|Clean full patch validation|PASS git apply --cached --check using a temporary index populated from exact base|
|ZIP integrity|PASS CRC, 1,012 source entries, excludes .git, node_modules, dist and local DB credentials/state|

Negative probes exercised across route families: unauthenticated/revoked 401, wrong human role and CSRF 403, scoped cross-tenant ownership 404, self-approval denial 403, stale CAS and conflicting replay 409, concurrent durable operation, invalid amount/input/CIDR 422, provider dispatch 503, persisted read-back and hash audit; actual PG role/force-RLS and immutable grants. Invite expiry, single use, private receipt, machine scoped auth, independent agency MFA and fill-speed k≥5 bands also tested. **Not** a 17 × every probe Cartesian matrix. Browser test groups cover ADMIN 7, BUYER 4, AGENCY 5, PUBLIC 1 at 375×812 and 1280×812; inherited tests cover WORKER and static content. Five locale layout checks and scoped axe, modal focus/escape/return scenarios included. Some tests assert family-wide contracts, not independent positive fixture writes for all inherited 138.
 
Earlier failed iterations were real and repaired: mobile detail selector matched hidden desktop row, agreement queue selector matched older proposal; corrected locator scope/unique proposal. A subsequent concurrent run found session timestamp regression (fixed actual repository/in-memory monotonic update). Supplementary auth suite first exposed a literal SQL signature expectation, preserved existing LEAST cap while fixing semantics; assertions not weakened. Earlier month-close fixture set explicit chronological created_at (same-transaction now() tie made test nondeterministic). Final repeated PG, auth and Chromium runs green. No test intentionally weakened; no full GitHub CI evidence or remote run ID.

## 6. Build & protected files

|Metric|Batch 2|Batch 3|Owner cap|Result|
|---|---:|---:|---:|---|
|Initial CSS gzip|9,118 B|9,118 B|9,724 B|PASS, +0 B, 606 B headroom|
|Entry JS gzip|25,394 B|25,390 B|28,015 B|PASS, −4 B, 2,625 B headroom|
|Largest lazy gzip|not used as owner target|64,909 B|124,732 B ratchet|PASS|
|Raw emitted CSS|47,125 B pinned baseline|47,125 B|byte-identical|PASS|

127 SW precache entries (2,024.53 KiB); Wave C-exclusive lazy chunks excluded, gate passed. No new dependency, zero new emitted utilities, zero dark mode violations, no new budget weakening. UI rollout script's frozen legacy entry threshold is 28,016 B; the stricter owner 28,015 B is met too.

Protected-file exact comparison:

|File|Base and candidate Git blob|SHA256 (candidate, equal bytes)|
|---|---|---|
|src/domain/waveCClient.ts|4e1ee6b35adf261ab21852ce15a8318a440c3813|0e7c80706f5934c3df93a1afdc46e53d99fae5061ead1e9c8df59e3e6b4e3a6b|
|package-lock.json|299cef7a346d29589875cd37ccae7b1d6d519011|9d6d6bd9e2fbfd58d97db91a2b917f86c9f36f1d15925ae016ee5f5e3dff9f71|
|ui-kit/tokens/web.css|75f08a7211f3647abae2f70aed6a4ba5083abb57|1d568de858a2972eb0df0f87cc425c923a62194e4036b289edfe591e145afbed|
|scripts/ui-rollout-baseline.json|48d83c7998f3498edb82b940acac1712070e5c13|1cc5a21d3c8cfdf4e64262049f94a99cd09ec1959b3ffeba5a09e3dd866d1898|

## 7. All 155 dynamic destination binding ledger

All rows remain authoritative NOT_AVAILABLE. B3 = newly persisted local implementation and grouped tests; B1/B2 = previously implemented local binding, not independently reaccepted this turn. No unbound local routes. Exact per-destination API paths shown; read/write methods vary by shell.

|Destination|Shell|Phase|Batch|Path|
|---|---|---|---|---|
|admin.command.city-board|metric|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/admin/command/city-board|
|admin.command.sla-timers|metric|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/admin/command/sla-timers|
|admin.command.broadcasts|intake|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/admin/command/broadcasts|
|admin.command.handover|intake|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/admin/command/handover|
|admin.approvals.rate-cards|queue|C2|B1/B2|/api/v1/wave-c-bindings/admin/approvals/rate-cards|
|admin.approvals.credit-limits|queue|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/admin/approvals/credit-limits|
|admin.approvals.payout-releases|queue|C2|B1/B2|/api/v1/wave-c-bindings/admin/approvals/payout-releases|
|admin.approvals.waivers|queue|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/admin/approvals/waivers|
|admin.approvals.history|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/admin/approvals/history|
|admin.finance.payout-batches|table|RESIDUAL|B3|/api/v1/wave-c-bindings/admin/finance/payout-batches|
|admin.finance.dead-letter|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/admin/finance/dead-letter|
|admin.finance.credit-notes|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/admin/finance/credit-notes|
|admin.finance.tds-register|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/admin/finance/tds-register|
|admin.finance.month-close|queue|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/admin/finance/month-close|
|admin.reports.fill-rate|metric|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/admin/reports/fill-rate|
|admin.reports.attendance-sla|metric|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/admin/reports/attendance-sla|
|admin.reports.dispute-ratios|metric|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/admin/reports/dispute-ratios|
|admin.reports.scheduled-exports|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/admin/reports/scheduled-exports|
|admin.reports.board-pack|metric|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/admin/reports/board-pack|
|admin.team-leads.briefings|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/admin/team-leads/briefings|
|admin.team-leads.escalations|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/admin/team-leads/escalations|
|admin.disputes.arbitration|queue|C2|B1/B2|/api/v1/wave-c-bindings/admin/disputes/arbitration|
|admin.disputes.evidence-hashes|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/admin/disputes/evidence-hashes|
|admin.disputes.recovery-ledger|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/admin/disputes/recovery-ledger|
|admin.disputes.preventive-actions|queue|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/admin/disputes/preventive-actions|
|admin.compliance.retention|queue|C2|B1/B2|/api/v1/wave-c-bindings/admin/compliance/retention|
|admin.compliance.grievance-log|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/admin/compliance/grievance-log|
|admin.compliance.certifications|queue|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/admin/compliance/certifications|
|admin.governance.rbac-matrix|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/admin/governance/rbac-matrix|
|admin.governance.rls-register|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/admin/governance/rls-register|
|admin.governance.change-log|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/admin/governance/change-log|
|admin.governance.risk-register|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/admin/governance/risk-register|
|admin.governance.board-evidence|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/admin/governance/board-evidence|
|admin.adapters.webhooks|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/admin/adapters/webhooks|
|admin.adapters.messaging|preference|RESIDUAL|B3|/api/v1/wave-c-bindings/admin/adapters/messaging|
|admin.adapters.payments|metric|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/admin/adapters/payments|
|admin.adapters.api-clients|preference|RESIDUAL|B3|/api/v1/wave-c-bindings/admin/adapters/api-clients|
|admin.tenants.provisioning|queue|C2|B1/B2|/api/v1/wave-c-bindings/admin/tenants/provisioning|
|admin.tenants.rollouts|queue|C2|B1/B2|/api/v1/wave-c-bindings/admin/tenants/rollouts|
|admin.tenants.quotas|preference|RESIDUAL|B3|/api/v1/wave-c-bindings/admin/tenants/quotas|
|admin.tenants.maintenance|preference|RESIDUAL|B3|/api/v1/wave-c-bindings/admin/tenants/maintenance|
|admin.access.invitations|preference|RESIDUAL|B3|/api/v1/wave-c-bindings/admin/access/invitations|
|admin.access.audit-stream|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/admin/access/audit-stream|
|admin.access.mfa-policy|queue|C2|B1/B2|/api/v1/wave-c-bindings/admin/access/mfa-policy|
|admin.access.ip-rules|preference|RESIDUAL|B3|/api/v1/wave-c-bindings/admin/access/ip-rules|
|buyer.home.alerts|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/buyer/home/alerts|
|buyer.home.quick-rebook|intake|C2|B1/B2|/api/v1/wave-c-bindings/buyer/home/quick-rebook|
|buyer.home.contacts|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/buyer/home/contacts|
|buyer.bookings.templates|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/buyer/bookings/templates|
|buyer.bookings.drafts|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/buyer/bookings/drafts|
|buyer.bookings.quotes|table|C1|B1/B2|/api/v1/wave-c-bindings/buyer/bookings/quotes|
|buyer.gate.uniform-check|intake|C2|B1/B2|/api/v1/wave-c-bindings/buyer/gate/uniform-check|
|buyer.approvals.early-release|queue|C2|B1/B2|/api/v1/wave-c-bindings/buyer/approvals/early-release|
|buyer.approvals.break-rules|queue|C2|B1/B2|/api/v1/wave-c-bindings/buyer/approvals/break-rules|
|buyer.approvals.headcount-edits|queue|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/buyer/approvals/headcount-edits|
|buyer.approvals.history|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/buyer/approvals/history|
|buyer.venues.map|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/buyer/venues/map|
|buyer.venues.zones|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/buyer/venues/zones|
|buyer.venues.check-in-rules|preference|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/buyer/venues/check-in-rules|
|buyer.venues.walkthrough|preference|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/buyer/venues/walkthrough|
|buyer.venues.multi-property|table|RESIDUAL|B3|/api/v1/wave-c-bindings/buyer/venues/multi-property|
|buyer.venues.assets|preference|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/buyer/venues/assets|
|buyer.leads.briefing-notes|intake|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/buyer/leads/briefing-notes|
|buyer.invoices.fy-schedule|table|C1|B1/B2|/api/v1/wave-c-bindings/buyer/invoices/fy-schedule|
|buyer.invoices.gst-downloads|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/buyer/invoices/gst-downloads|
|buyer.invoices.purchase-orders|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/buyer/invoices/purchase-orders|
|buyer.invoices.credit-notes|table|C1|B1/B2|/api/v1/wave-c-bindings/buyer/invoices/credit-notes|
|buyer.disputes.new-case|intake|C2|B1/B2|/api/v1/wave-c-bindings/buyer/disputes/new-case|
|buyer.disputes.sla-status|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/buyer/disputes/sla-status|
|buyer.disputes.outcomes|table|C1|B1/B2|/api/v1/wave-c-bindings/buyer/disputes/outcomes|
|buyer.disputes.appeals|intake|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/buyer/disputes/appeals|
|buyer.disputes.patterns|metric|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/buyer/disputes/patterns|
|buyer.analytics.spend|metric|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/buyer/analytics/spend|
|buyer.analytics.role-mix|metric|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/buyer/analytics/role-mix|
|buyer.analytics.overtime|metric|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/buyer/analytics/overtime|
|buyer.analytics.fill-speed|metric|RESIDUAL|B3|/api/v1/wave-c-bindings/buyer/analytics/fill-speed|
|buyer.analytics.exports|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/buyer/analytics/exports|
|buyer.agencies.scorecards|metric|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/buyer/agencies/scorecards|
|buyer.agencies.preferences|preference|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/buyer/agencies/preferences|
|buyer.agencies.agreements|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/buyer/agencies/agreements|
|buyer.agencies.restrictions|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/buyer/agencies/restrictions|
|buyer.compliance.safety|intake|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/buyer/compliance/safety|
|buyer.settings.profile|preference|C2|B1/B2|/api/v1/wave-c-bindings/buyer/settings/profile|
|buyer.settings.team|preference|RESIDUAL|B3|/api/v1/wave-c-bindings/buyer/settings/team|
|buyer.settings.approvals|preference|RESIDUAL|B3|/api/v1/wave-c-bindings/buyer/settings/approvals|
|buyer.settings.notifications|preference|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/buyer/settings/notifications|
|buyer.settings.integrations|preference|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/buyer/settings/integrations|
|buyer.settings.sessions|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/buyer/settings/sessions|
|agency.home.urgent-fill|metric|C1|B1/B2|/api/v1/wave-c-bindings/agency/home/urgent-fill|
|agency.home.check-in-live|metric|C1|B1/B2|/api/v1/wave-c-bindings/agency/home/check-in-live|
|agency.home.notifications|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/agency/home/notifications|
|agency.home.handover|intake|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/agency/home/handover|
|agency.jobs.open-bids|table|C1|B1/B2|/api/v1/wave-c-bindings/agency/jobs/open-bids|
|agency.jobs.history|table|C1|B1/B2|/api/v1/wave-c-bindings/agency/jobs/history|
|agency.crew.csv-import|intake|C2|B1/B2|/api/v1/wave-c-bindings/agency/crew/csv-import|
|agency.crew.directory|table|C1|B1/B2|/api/v1/wave-c-bindings/agency/crew/directory|
|agency.crew.skills|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/agency/crew/skills|
|agency.crew.availability|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/agency/crew/availability|
|agency.crew.attendance-log|table|C1|B1/B2|/api/v1/wave-c-bindings/agency/crew/attendance-log|
|agency.crew.training|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/agency/crew/training|
|agency.leads.checklists|intake|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/agency/leads/checklists|
|agency.leads.communications|intake|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/agency/leads/communications|
|agency.vault.gst|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/agency/vault/gst|
|agency.vault.audits|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/agency/vault/audits|
|agency.onboarding.kyb|intake|C2|B1/B2|/api/v1/wave-c-bindings/agency/onboarding/kyb|
|agency.onboarding.bank|intake|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/agency/onboarding/bank|
|agency.onboarding.agreements|queue|RESIDUAL|B3|/api/v1/wave-c-bindings/agency/onboarding/agreements|
|agency.onboarding.service-cities|preference|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/agency/onboarding/service-cities|
|agency.onboarding.go-live|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/agency/onboarding/go-live|
|agency.disputes.evidence|intake|C2|B1/B2|/api/v1/wave-c-bindings/agency/disputes/evidence|
|agency.disputes.appeals|queue|RESIDUAL|B3|/api/v1/wave-c-bindings/agency/disputes/appeals|
|agency.disputes.sla|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/agency/disputes/sla|
|agency.disputes.splits|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/agency/disputes/splits|
|agency.disputes.history|table|C1|B1/B2|/api/v1/wave-c-bindings/agency/disputes/history|
|agency.settlements.invoices|table|C1|B1/B2|/api/v1/wave-c-bindings/agency/settlements/invoices|
|agency.settlements.holds|table|RESIDUAL|B3|/api/v1/wave-c-bindings/agency/settlements/holds|
|agency.settlements.tds|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/agency/settlements/tds|
|agency.settlements.exports|intake|C2|B1/B2|/api/v1/wave-c-bindings/agency/settlements/exports|
|agency.reliability.metrics|metric|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/agency/reliability/metrics|
|agency.reliability.variance|metric|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/agency/reliability/variance|
|agency.reliability.actions|preference|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/agency/reliability/actions|
|agency.settings.profile|preference|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/agency/settings/profile|
|agency.settings.team|preference|RESIDUAL|B3|/api/v1/wave-c-bindings/agency/settings/team|
|agency.settings.notifications|preference|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/agency/settings/notifications|
|agency.settings.templates|preference|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/agency/settings/templates|
|agency.settings.privacy|preference|RESIDUAL|B3|/api/v1/wave-c-bindings/agency/settings/privacy|
|agency.settings.sessions|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/agency/settings/sessions|
|worker.shift.captain|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/worker/shift/captain|
|worker.shift.checklist|intake|C2|B1/B2|/api/v1/wave-c-bindings/worker/shift/checklist|
|worker.shift.break-timer|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/worker/shift/break-timer|
|worker.shift.summary|metric|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/worker/shift/summary|
|worker.earnings.overtime|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/worker/earnings/overtime|
|worker.earnings.history|metric|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/worker/earnings/history|
|worker.trust.badges|table|C1|B1/B2|/api/v1/wave-c-bindings/worker/trust/badges|
|worker.trust.documents|table|C1|B1/B2|/api/v1/wave-c-bindings/worker/trust/documents|
|worker.trust.support|intake|C2|B1/B2|/api/v1/wave-c-bindings/worker/trust/support|
|worker.schedule.availability|preference|C2|B1/B2|/api/v1/wave-c-bindings/worker/schedule/availability|
|worker.schedule.past|table|C1|B1/B2|/api/v1/wave-c-bindings/worker/schedule/past|
|worker.schedule.reminders|preference|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/worker/schedule/reminders|
|worker.schedule.cancellation|intake|C2|B1/B2|/api/v1/wave-c-bindings/worker/schedule/cancellation|
|worker.appeals.resolved|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/worker/appeals/resolved|
|worker.appeals.evidence|intake|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/worker/appeals/evidence|
|worker.appeals.sla|intake|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/worker/appeals/sla|
|worker.safety.emergency|intake|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/worker/safety/emergency|
|worker.safety.check-in|intake|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/worker/safety/check-in|
|worker.safety.training|intake|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/worker/safety/training|
|worker.account.language|preference|C2|B1/B2|/api/v1/wave-c-bindings/worker/account/language|
|worker.account.profile|preference|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/worker/account/profile|
|worker.account.notifications|preference|C2|B1/B2|/api/v1/wave-c-bindings/worker/account/notifications|
|worker.account.data-copy|intake|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/worker/account/data-copy|
|worker.account.devices|table|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/worker/account/devices|
|worker.account.help|intake|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/worker/account/help|
|public.agencies.apply|intake|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/public/agencies/apply|
|public.access.invite|intake|RESIDUAL|B3|/api/v1/wave-c-bindings/public/access/invite|
|public.access.status|metric|RESIDUAL|B1/B2|/api/v1/wave-c-bindings/public/access/status|

## 8. Exact final print-hub-truth output (same as Batch 2)

```json
{
  "total": 288,
  "wired": 72,
  "verified": 0,
  "stub": 216,
  "externalGated": 0,
  "unifiedLazyBound": 33,
  "integrationPending": 35,
  "staticLocal": 26,
  "notAvailable": 155,
  "byRole": {
    "ADMIN": {
      "total": 70,
      "wired": 23,
      "verified": 0,
      "stub": 47,
      "externalGated": 0,
      "unifiedLazyBound": 5,
      "integrationPending": 2,
      "staticLocal": 0,
      "notAvailable": 45
    },
    "BUYER": {
      "total": 68,
      "wired": 17,
      "verified": 0,
      "stub": 51,
      "externalGated": 0,
      "unifiedLazyBound": 19,
      "integrationPending": 8,
      "staticLocal": 0,
      "notAvailable": 43
    },
    "AGENCY": {
      "total": 69,
      "wired": 23,
      "verified": 0,
      "stub": 46,
      "externalGated": 0,
      "unifiedLazyBound": 3,
      "integrationPending": 7,
      "staticLocal": 0,
      "notAvailable": 39
    },
    "WORKER": {
      "total": 48,
      "wired": 9,
      "verified": 0,
      "stub": 39,
      "externalGated": 0,
      "unifiedLazyBound": 6,
      "integrationPending": 8,
      "staticLocal": 6,
      "notAvailable": 25
    },
    "PUBLIC": {
      "total": 33,
      "wired": 0,
      "verified": 0,
      "stub": 33,
      "externalGated": 0,
      "unifiedLazyBound": 0,
      "integrationPending": 10,
      "staticLocal": 20,
      "notAvailable": 3
    }
  },
  "routerStatus": {
    "totalSlices": 9,
    "mountedV1": 9,
    "legacyMountedOnly": 0,
    "missingFromServer": 0,
    "slices": {
      "financeControlsApi": {
        "filePresent": true,
        "mountedV1": true,
        "legacyPrefixMounted": false,
        "status": "MOUNTED_V1"
      },
      "v4ReportsExportsApi": {
        "filePresent": true,
        "mountedV1": true,
        "legacyPrefixMounted": false,
        "status": "MOUNTED_V1"
      },
      "remainingOps038Api": {
        "filePresent": true,
        "mountedV1": true,
        "legacyPrefixMounted": false,
        "status": "MOUNTED_V1"
      },
      "waveBApi": {
        "filePresent": true,
        "mountedV1": true,
        "legacyPrefixMounted": false,
        "status": "MOUNTED_V1"
      },
      "waveXApi": {
        "filePresent": true,
        "mountedV1": true,
        "legacyPrefixMounted": true,
        "v1AliasHelperPresent": true,
        "status": "MOUNTED_V1"
      },
      "waveEApi": {
        "filePresent": true,
        "mountedV1": true,
        "legacyPrefixMounted": false,
        "status": "MOUNTED_V1"
      },
      "waveQApi": {
        "filePresent": true,
        "mountedV1": true,
        "legacyPrefixMounted": false,
        "status": "MOUNTED_V1"
      },
      "attendanceCoverageApi": {
        "filePresent": true,
        "mountedV1": true,
        "legacyPrefixMounted": false,
        "status": "MOUNTED_V1"
      },
      "safetySosApi": {
        "filePresent": true,
        "mountedV1": true,
        "legacyPrefixMounted": false,
        "status": "MOUNTED_V1"
      }
    }
  }
}
```

## 9. Artifact integrity

- `AtithiOps-V4-WaveC-E2E-Batch3-155of155-Candidate.zip`: 14,464,743 bytes; SHA256 `a9a579121afdc602f81afce72908ddf5684b4bcf4624b7b7933c025fd0fe7528`.
- `wave-c-e2e-batch3-delta-from-6b216cf.patch`: 944,605 bytes; SHA256 `2b929dc28c50bfd20e26183884ba66f4174e8bde6ad332881f4770c33338fa00`.

**Final decision: binding implementation coverage GO (155/155 local bindings); release HOLD / VETO.** Do not equate binding existence with WIRED or VERIFIED. Next step is complete source-domain effects and per-destination proof for all 155 before status promotion, then the 35 pending and full verification.
