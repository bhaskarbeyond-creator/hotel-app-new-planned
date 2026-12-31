# AtithiOps V4 — Read-only forensic 3-auditor and competitor report

**Decision: VETO for a paid hotel pilot and production release.**

Audit date: 1 January 2027 (IST). Branch audit/v4-isolated-slices @ 6b216cfd205e443aeea2e93ad6a21c281e808f2a plus exact delivered Batch 3 worktree. All 1,012 source ZIP entries match byte-for-byte. Full delta SHA256: 2b929dc28c50bfd20e26183884ba66f4174e8bde6ad332881f4770c33338fa00. No code/test/manifest/migration/budget edit, live exploit, DB mutation or push. Three separate internal auditors independently inspected source and existing test logs without sharing interim findings or browsing; primary reviewer researched competitors and consolidated. They shared the same read-only snapshot, not separately provisioned databases; not external audit certification.

## Executive blockers — read first

1. **P0 legacy session revocation:** login independently creates cookie and bearer credentials; cookie logout does not revoke bearer. Legacy auth accepts bearer mode. Source control-flow defect, not an observed production-account compromise.
2. **P0 control-plane bypass:** Wave C IP, maintenance, quota and approval controls do not govern canonical/legacy booking and other legacy admin routes. Selected property context is not consumed by canonical booking.
3. **P0 monetary precision:** mounted legacy BIGINT GST and payout totals converted with Number without adequate DB safe-integer bounds on some columns. Possible precision loss, not observed monetary corruption.
4. **P0 business closure:** many APPROVED reviews only insert a decision, without actual rate, credit, waiver, hold, arbitration, period close, rollout, retention or staffing mutation.
5. **P0 coverage:** 155 GET paths exist, but 125/155 (80.65%) lack a direct browser scenario. All-ID loop mainly verifies HTTP status. Static-content test visits one public link, not all 26 pages.
6. **P1 privacy:** repeated events can inflate k-safe cells; masked UPI constraints do not guarantee masking; free-text regex cannot prove absence of all secrets. Retention not executed and old exports remain downloadable after disable.
7. **P1 staffing and resilience:** masked CSV import does not link worker IDs required for automatic callout eligibility; long basement outage requires supervised recovery; no proved live dispatch. SOS row not proof of monitored emergency response, cancellation ACK not actual cancellation.
8. **P1 external rails:** 503 guards are real but some are hard-coded even if keys are provided. Invite issue discards code; tests seed hashes, not actual delivered invitation. Credentials alone will NOT fix all blockers.
9. **P1 UX:** generic UUID forms and projections omit advertised actions; fresh MFA challenge not integrated; valid legacy codes can cause 503; saved language not applied. Untranslated domain codes and legacy chrome remain.
10. No remote SHA-bound CI, actual vendor receipt, legal sign-off, full device/security coverage or production deployment. Prior 129/129 is genuine local test evidence for invoked suites, not all workflows and not rerun in this read-only audit.

## Part 1 — actual code and exact reconciliation

### Classification standard

One bucket per dynamic ID, judged against manifest's advertised scope rather than successful HTTP status or SQL table name.

- REAL_E2E: specifically demonstrated narrow advertised UI operation, mounted PG16 route, meaningful actual business validation/persistence and positive test. Not certified safe for production; broader P0 security defects still apply.
- LOCAL_503_EXTERNAL: real local persistence/request/review plus explicit provider dispatch 503. Separately identify internal limitations; NOT a claim that credentials alone resolve it.
- SHALLOW_WRAPPER: related DB round trip exists but thin data, incomplete state-effects/UX or inadequate per-ID positive acceptance. Untested does not mean fake.
- STUB_OR_GAP: principal advertised operation absent or wrong domain substituted; ancillary DB read may exist. E.g., GST PDF download promised but no download action. This bucket does NOT mean source routes are unbound.

|Surface|REAL_E2E|LOCAL_503_EXTERNAL|SHALLOW_WRAPPER|STUB_OR_GAP|Total|
|---|---:|---:|---:|---:|---:|
|ADMIN|0|4|38|3|45|
|BUYER|1|0|37|5|43|
|AGENCY|0|3|34|2|39|
|WORKER|0|0|23|2|25|
|PUBLIC|1|0|2|0|3|
|**TOTAL**|**2**|**7**|**134**|**12**|**155**|
|Percent|1.29%|4.52%|86.45%|7.74%|100.00%|

The two narrow REAL_E2E actions: buyer.bookings.templates (bounded scoped reusable staffing template create/read and real draft consumption); public.agencies.apply (application submission, not conversion/approval). These are not released or VERIFIED. A stricter production-proof criterion including all P0s and exhaustive per-ID negative tests yields zero release-qualified IDs.

Seven LOCAL_503_EXTERNAL: admin.finance.payout-batches, admin.adapters.messaging, admin.access.invitations, admin.approvals.payout-releases, agency.onboarding.bank, agency.onboarding.kyb, agency.settlements.holds. Payout review targets failed tracker, not full held-batch release; messaging lacks approval; original issued invitation token is discarded, and provider delivery not implemented. Public acceptance is separate and shallow, not a dispatch endpoint.

**Twelve material STUB_OR_GAP IDs (all have ancillary local API code):**

|ID|Missing primary behavior|
|---|---|
|admin.command.sla-timers|Counts overdue disputes instead of dispatch/check-in SLA.|
|admin.reports.scheduled-exports|Revision reads only, no automated cadence or delivery controls.|
|admin.adapters.webhooks|Inbound signature evidence, NOT outbound signed delivery retries.|
|buyer.venues.map|No map/gate visualization or config.|
|buyer.venues.zones|No zone configuration; read projection.|
|buyer.invoices.gst-downloads|No GST PDF download action.|
|buyer.analytics.exports|No export creation/download.|
|buyer.settings.sessions|No sign-out action.|
|agency.disputes.appeals|Agency closed-dispute review, NOT worker fairness appeal response.|
|agency.settings.sessions|No sign-out action.|
|worker.safety.emergency|Local SOS insertion instead of promised emergency contacts and monitored response.|
|worker.account.devices|No device/session sign-out.|

All 134 shallow IDs and all 155 classified individually with source evidence in Appendix A.

### Exact whole-hub accounting

|Partition|Count|Disposition|
|---|---:|---|
|NOT_AVAILABLE, REAL_E2E narrow|2|No status promotion|
|NOT_AVAILABLE, LOCAL_503_EXTERNAL|7|Local guard, not live|
|NOT_AVAILABLE, SHALLOW_WRAPPER|134|Thin/incomplete/unproven|
|NOT_AVAILABLE, STUB_OR_GAP|12|Missing/wrong primary action|
|WIRED / UNVERIFIED|72|Mapped existing tab/route, no blanket E2E proof|
|INTEGRATION_PENDING|35|GM25 catalog entries; partial UI/adapters/provider gaps, not 35 all-stubs|
|STATIC_LOCAL|26|Real signed candidate content, explicitly legal/copy pending, not PG workflow by design|
|**TOTAL**|**288**|**0 VERIFIED**|

Four workflow buckets apply to the 155 dynamic Wave C as requested; other 133 are separately accounted for by authoritative status rather than pretending static pages are PG workflows or all legacy WIRED are fully accepted. Appendix B enumerates every remaining ID with legacy/GM25/hub linkage or static content approval. Strict reconciliation read-only rerun: 288/288 PASS, 0 uncovered/unresolved/unexpected winners, 23 actual overlaps resolved and 24 declared winner rules. No status changes.

|Surface|Total|WIRED|INTEGRATION_PENDING|STATIC_LOCAL|NOT_AVAILABLE|VERIFIED|
|---|---:|---:|---:|---:|---:|---:|
|ADMIN|70|23|2|0|45|0|
|BUYER|68|17|8|0|43|0|
|AGENCY|69|23|7|0|39|0|
|WORKER|48|9|8|6|25|0|
|PUBLIC|33|0|10|20|3|0|
|TOTAL|288|72|35|26|155|0|

### Real source provenance

- Manifest src/navigation/manifest.ts:961–969; selectors.ts:18–38,111–140 keep WIRED rail separate. ProductShellView.tsx:3187–3225 mounts Wave C for NOT_AVAILABLE/STATIC_LOCAL, GM25/unified hub for matching pending routes, otherwise PendingDestinationBlueprint; LandingPage.tsx:78–98 handles public lazy routes. 155 actual route definitions reconcile exact shell sets: table 63, queue 17, intake 28, metric 20, preference 27; no missing/extra route IDs. QA independently matched actual reads maps, batch3 table list, metric functions, queue targets, preference and intake branches rather than just repeating catalog counts.
- server/waveCE2eApi.ts:71–118,132–189 authenticates, obtains tenant transaction, checks app_runtime role/non-superuser/non-BYPASSRLS and PG16, dispatches through actual SQL in itself and waveCBatch2Api.ts, waveCBatch3Api.ts. waveCBindingsClient.ts:161–196 real network, closed projection and decimal-string money. Actual scope checks, persistence, explicit errors; no generic events/audit substitute in new Wave C.
- 033m:82–93, 033n:212–223, 033o:191–202 ENABLE/FORCE RLS and SELECT/INSERT least privilege on new tables, append-only triggers, versions and audit chain. 43 new Wave C tables; PG checks at server/waveCE2e.pg16.test.ts:235–242. Local role checks not legacy global policy certification.
- Six actual shells and lazy router; responsive mobile cards/details, persistent preferences/intake, queue confirmation/focus, server metric privacy bands. ContentPolicyPageShell.tsx:2–3 intentionally prints draft + paragraphs; integrity signatures are not legal approval (registry key comment and approvalRef:PENDING_LEGAL_COPY_REVIEW).
- No unbound source-route IDs among 155. Nonempty schema risk: agency.crew.skills uses q.code as status (waveCBatch2Api.ts:41); migration-slices/037_batch3.sql:175 permits dotted/colon and up to 64 chars, but contracts.ts:13 restricts initial capital and max 49/alphanum/_/-. Valid code FOOD.HYGIENE can produce full-page 503 INVALID_STORED_DATA in waveCE2eApi.ts:118. buyer.venues.zones numeric-leading code allowed in 014 migration:43 but invalid status schema.

### Runtime anti-stub scan — exact regex hits (manually qualified)

473 git-listed .ts/.tsx/.js/.mjs/.sql files under src/server/db excluding test/spec paths, fixture/mock folders and .d.ts. Counts are matching source lines and files, not distinct proven defects; broad patterns include comments/dev code. No source edits.

|Pattern|Lines / files|Evidence and qualification|
|---|---:|---|
|TODO/FIXME case-insensitive|6 / 6|All six placeholder-secret rejection strings in adapter/env guards, not unfinished TODO implementations.|
|NOT_IMPLEMENTED/NOT_SUPPORTED/NOT_CONFIGURED|118 / 24|Mostly explicit external/unknown-route fail-closed guards, including disabled provider operations. Not evidence of usable vendor functionality.|
|Literal return []|13 / 11|GM25 repo truly returns empty only if DB rows absent (gm25PgRepositories.ts:1495–1499); others filter/missing cookie/session; v4ExternalAdapters.ts:284–285 unknown provider requirements array needs key guard context. No fake new Wave C empty GET found.|
|Empty .catch(() => {})|3 / 2|server/db.ts:142 late race rejection; productPgRepository.ts:285,464 rollback cleanup. Not fake persistence but observability concern. ProductShellView.tsx:5009–5019 suppresses fire-and-forget logout failure before UI clear.|
|localStorage|16 / 9|Locale storage and historical/spec prose; no new Wave C fake DB persistence.|
|Number(...paise) broad regex|37 / 13|Includes actual legacy monetary Number conversions and z.number lines; some unchecked legacy BIGINT unsafe. Protected waveCApi.ts:463–472 cap is safe.|
|/events or /audit-log literal|20 / 16|Legacy final-ops generic events and real audit/dispute event resources. New Wave C not substituting generic endpoints.|
|mock / fixture / demo / sample|426 / 77|Historical/test runner/comment/dev workbench/sample UI hits. App.tsx:18–23,48,170 restrict dev workbench, paymentProvider.ts:300 and CommercialView.tsx:393 mock simulation; AgencyCsvImportPanel.tsx:288–293 explicit sample roster not auto-persisted. No fabricated runtime array established in new Wave C.|

Legacy v4FinalAdminOpsApi.ts:697 and v4FinalAgencyOpsApi.ts:1331 + V4Agency{Captain,Crew,Dispatch,Home}OpsPanel generic event forms are real persisted events, not proof of underlying business effects. waveCApi.ts:1751 actual audit log; waveIApi.ts:842 case-specific events are legitimate. Separate real state-machine routes exist (waveQApi, standbyCalloutsApi, attendanceCoverageApi); scope/semantics still need proof. New Wave C targeted regex for TODO/FIXME, literal empty return, empty catch, localStorage, generic event/audit paths and Number(...paise) returned zero matching lines in three API files, shells/router, client and 033m/n/o. **Zero anti-pattern matches in a narrow scan is not zero gaps.**

### Test fidelity

- Stored Batch 3 logs: actual PG16.16 28 reported pass (nested Node parent counted), 40 auth/MFA, 17 GM25, 4 hardening, 3 catalog, 37 Playwright, total 129, 0 failed/skip. Previous failures repaired. Not rerun in this read-only audit; no assertions edited. Read-only print-hub-truth, contract check and strict reconciliation rerun pass. Contract script itself says operational acceptance NOT established.
- server/waveCE2e.pg16.test.ts:19–21 all-ID loop asserts authorized GET statuses, missing auth/wrong role; no full populated parser/business effect matrix. Public agency/invite expected 403 without visitor CSRF. Representative real PG negative tests across families; not 155 × every probe.
- 37 browser passes = 32 dynamic cases (16 grouped scenarios × 2 widths), 2 static tests (same first public link), 3 GM25 (one explicitly deterministic domain contract, not browser settlement). **30 distinct dynamic destinations directly visited, 125 absent.** e2e/waveCE2e.pg16.spec.ts:9 selects five languages, checks document scroll width and axe scoped to main[lang], not full app clipping/overflow, all locales/all IDs, or whole chrome. MFA pre-enrolled via APIs at :23,57,134. Public invite direct hash fixture :139–141; not actual issued invite delivery. 
- Guard before receipt lookup (waveCE2eApi.ts:109,133–136) means identical replay can conflict after booking meets cap (waveCBatch3Api.ts:78–85). Source-defined behavior, no new concurrent exploit run.
- Build metrics retained from saved final build: CSS 9,118 gzip, entry JS 25,390 gzip; rerun static gate sees same bytes. Four protected blobs: waveCClient 4e1ee6b35adf261ab21852ce15a8318a440c3813; lockfile 299cef7a346d29589875cd37ccae7b1d6d519011; web.css 75f08a7211f3647abae2f70aed6a4ba5083abb57; baseline 48d83c7998f3498edb82b940acac1712070e5c13.

## Part 2 — three distinct competitor clusters, six real competitors

Method: current first-party public product/help/investor pages checked this turn. Marketing claims are capability benchmarks, not independently verified success rates, private source, price or legal guarantees. Owner-specific omitted features below are hospitality-domain needs, NOT claims competitors have every listed edge case. Specific Indian statutory coverage, exact worker fee parity, basement offline implementation and internal cryptography are not evidenced for these vendors.

### 2.1 Awign / Taskmo — distributed Indian on-demand staffing

External benchmark: Awign promotes flexible shift/task staffing, screening, training, attendance, payroll and quality checks [A]. Quess and Taskmo describe managed vetted on-demand deployment and trained workforce execution across India [B,C]. Neither proves specific agency-to-agency banquet cascades or a particular statutory/offline mechanism.

**Match/credible differentiation:** actual booking, quote, assignment, standby ranking and scoped claim, QR attendance, worker verification flags, GST notes/invoices and ₹0 worker fee/direct-bank contract architecture. standbyCalloutsApi.ts:599–675 real ready-pool ranking; waveQApi.ts:683–769 transactional swap; gm25SyncEngine.ts:333,499–515,567–661 bounded QR retry/supervised recovery. Five lazy language dictionaries, privacy bands and masked roster validation. No proof of superior measured operational results or vendor fee parity.

**Brutal weakness:** managed fulfillment vs local record capture. CSV import waveCBatch2Api.ts:205–213 creates masked rows without worker_id; standbyCalloutsApi.ts:655–666 requires linked workers for automatic callout. Roster blast waveSApi.ts:700–729,743–755 is QUEUED_SANDBOX/liveDispatchEnabled:false. Actual replacement/swap exists but full cross-agency live cascade and paid backup is unproven. financeControlsApi.ts:2843–2858 disabled even with configured RazorpayX; no real payout and statutory completion. Local early release/break approval does not adjust actual attendance/pay.

|Surface|Actual strength|Accidentally omitted module / edge cases|
|---|---|---|
|ADMIN|Real booking/standby and safety records, audit and local financial controls.|Mass mobilization by slot/skill, offer expiry and timed cross-agency escalation, exhausted pool, duplicate claim & competing events, live dispatch outbox ACK and retries; provider settlement UTR, statutory filing and reconciliation, partial batch failure/reversal.|
|BUYER|Templates/drafts, rebook, quotes/muster and existing replacements/OT tabs.|Banquet function/role demand and overlapping events, guest-count change applied to assigned crew, partial-shift pay/early-release and break recalculation; guaranteed backup/paid send-home workflow, actual PDF invoices and hotel cost-centre approval.|
|AGENCY|Scoped roster and real standby/swap; masked CSV validation.|Link real worker IDs with skill/availability/duplicate preflight, partial imports and error remediation, crew transport coordination, inter-agency offers and consent, claims overlap/travel/rest, actual go-live and dispatcher communications.|
|WORKER|Shift/QR/earnings/appeals, availability/safety local records.|All-screen vernacular onboarding/low literacy, offer accept/reject and channel delivery; basement device reboot/duplicate QR and supervised >15m recovery acceptance, partial shift + break/OT rupee receipt and DBT confirmation, no coercive agency fees.|
|PUBLIC|Draft fee/DPDP/safety copy, real application intake.|Visible verified city/role supply and contractual scope; identity verification, real application conversion and delivered invite/OTP, approved provider and incident status.|

**Would a 5-star hotel GM sign a paid pilot tomorrow solely on code? NO.** Hotel needs assured staff at the gate and lawful settlement afterward, provider credentials plus actual execution, safety/dispatch operator process and contractual pilot controls. Supervised technical demo only.

### 2.2 Harri / Deputy — enterprise hospitality and hotel chains

External benchmark: Harri's hospitality-specific hiring, scheduling, forecasting, attendance, compliance and role-aware multi-unit insights/report scheduling [D,E]. Deputy's POS demand planning, cross-site open shifts, cost guardrails, time/break tracking and scheduling rest/maximum-hours configuration [F,G,H]. Deputy explicitly depends on customer configuration; no guarantee of statutory compliance. Not evidence of India-specific payouts.

**Match:** real individual booking/assignment, actual replacement and swap, least-privilege intent and audited actor-bound review, scoped privacy/M3 approach, decimal-string new paise, property membership/selection and local threshold persistence; SQL fill-speed bands. These are solid engineering substrate.

**Brutal weakness:** selection record is not site operating context; Wave C-only policies (waveCBatch3Api.ts:74–88,111) not consumed by productApi.ts:4114–4200 and productPgRepository.ts:1224–1297. Approval inserts decision only, no fatigue/actual headcount mutation. Board pack three bands, budget UNKNOWN (waveCBatch2Api.ts:72–76); export schedule read only. Fill-speed quote updated_at proxy (waveCBatch3Api.ts:123–127); no immutable fulfillment event, POS/PMS demand model or proved optimizer.

|Surface|Actual strength|Accidentally omitted module / edge cases|
|---|---|---|
|ADMIN|Governance tables, separate actor review/audit, scoped controls.|Tenant/group/property hierarchy and per-site least privilege and revocation; versioned rest/fatigue/overtime law rule engine with effective dates and conflict simulation; canonical close pack, signed export scheduler, cross-site alerts and escalation owners.|
|BUYER|Local multi-property selection, limits, real schedule/drafts.|True cross-property context on every route, site budgets/PO routing and temporary manager delegation; PMS/POS/BEO demand by pax/daypart/role; live arrival pulse, cross-site staff swap conflict, break/release and wage changes, real month-end finance export.|
|AGENCY|Scoped jobs/crew and actual swaps/standby; city preferences.|Resource optimizer across sites with travel buffer, rest/overtime and certification expiry, concurrent demand, manager escalation tree and duty windows, site/headcount evidence and variance actions.|
|WORKER|Current shifts, schedule, availability and safety.|End-to-end shift trade accept/reject feedback, overlap and rest constraints across entry points, immutable start/break/end/pay timeline, fatigue alerts, multi-site travel and notification/reminder settings actually applied.|
|PUBLIC|Hospitality chain, status and trust draft pages.|Procurement-ready approved evidence and service scope, actual health incident/maintenance page instead of DB ping, genuine group invitations and onboarding.|

**5-star paid pilot tomorrow? NO.** Single-site demo is more defensible than enterprise rollout but canonical tenancy/policy and attendance-to-pay/month-close are unresolved. No claim of parity with Harri/Deputy operational breadth.

### 2.3 Urban Company / Instawork — trust, quality, marketplace reliability

External benchmark: Urban Company's investor pages describe partner skilling/certifications, safety support and training [I]; adjacent service marketplace, not a hotel labor-law model. Instawork publicly describes event staffing, vetted matching, preferred rosters, rebooking templates, gap filling and explicit paid backups with activation/send-home workflow [J–M]. Not proof of no-worker-fee policy, Indian statutory compliance or exact privacy/arbitration implementation.

**Match / credible differentiation:** ₹0 worker fee guard and no new worker wallet fields; direct-bank architecture, scoped appeals and support, DPDP and hashed evidence, privacy-safe SOS coarse zone, real worker assignment/standby/rebook, audit and independent review. No claim competitor privacy is technically inferior or that actual AtithiOps settlement has succeeded.

**Brutal weakness:** no closed-loop trust operations. Booking-level uniform PASS/FAIL isn't worker-specific or admission gate. SOS local row isn't monitored emergency service; existing safetySosApi.ts:1821–1829 ACK endpoint real but no tested on-call SLA. waveCBatch2Api.ts:220–232 logs SOS/training acknowledgment/DPDP receipt, not fulfillment. Agency's appeal targets closed agency dispute rather than worker fairness response. Scorecard fill-only; legal/hotel insurance and worker payout proof missing. Legacy taint/dual credential logout threatens trust.

|Surface|Actual strength|Accidentally omitted module / edge cases|
|---|---|---|
|ADMIN|Case management foundation, preventive review, SOS and hash chain.|Monitored incident owner/on-call rota/ACK/escalation/failover; worker dignity anti-retaliation, neutral worker fairness adjudication and canonical remedy; verified training expiry/insurance; fraud dedupe, actual data subject export/deletion, no-PII evidence.|
|BUYER|Uniform note, rebook, evidence and scorecard.|Worker-specific privacy-safe grooming/pass verification, gate exception with fair override; individually preferred crew/backup paid send-home policy; quality issue action and SLA/outcome, on-site emergency contacts.|
|AGENCY|Verified crew data, genuine standby and scoped review.|Safety/training certification expiry/assessment, linked vetted worker roster, consented paid backup activation, no retaliation for declining, correct worker appeal response and verified corrective action.|
|WORKER|₹0 policy, safe return note/SOS, own documents and support tickets.|Emergency contact offline, monitored ACK plus fallback and worker late-night safety, accessible non-retaliation complaints, verified pay/partial shift/backup receipts, readable DPDP export and lawful erasure, session sign-out, active language choice.|
|PUBLIC|Draft policy pages and local application submission.|Approved zero-fee pledge, real support contacts and grievance escalation, published privacy and vetted partner standards, safe invitation/identity flow and actual incident availability.|

**5-star paid pilot tomorrow? NO.** Trust is a measured response/fair pay/outcome under pressure. Technical demonstration is legitimate, paid service commitments are not.

### External source register (first-party pages retrieved during this turn)

- [A] Awign Gig Staffing: https://www.business.awign.com/solutions/gig-staffing
- [B] Quess Taskmo: https://www.quesscorp.com/gig-workforce-platform/
- [C] Taskmo B2B: https://taskmo.com/b2b-services and https://taskmo.com/
- [D] Harri hospitality platform: https://live.harri.com/
- [E] Harri IQ analytics: https://live.harri.com/insights-analytics/
- [F] Deputy multi-location: https://www.deputy.com/business-size/multi-location
- [G] Deputy auto-scheduling: https://www.deputy.com/features/auto-scheduling
- [H] Deputy multi-site forecasting: https://www.deputy.com/blog/multi-site-labor-forecasting-staff-to-location-demand
- [I] Urban Company service professional enablement: https://investorrelations.urbancompany.com/announcements-and-highlights/service-professional-enablement
- [J] Instawork event staffing: https://www.instawork.com/categories/stadiums-conventions-events
- [K] Instawork backups: https://help.instawork.com/en/articles/5520023-what-are-backup-professionals
- [L] Instawork rebook templates: https://help.instawork.com/en/articles/6703088-save-rebook-shifts-with-templates
- [M] Instawork posting: https://help.instawork.com/en/articles/4819315-how-do-i-post-a-shift

## Part 3 — three independent auditors: separate verdicts and top five

Scores are judgment-based, out of ten, against enterprise production/paid-pilot bar, not percentage of route bindings or tests. No averaging into fake pass. Independent reports received separately from Security, QA and Architecture. 

|Auditor|Score|Verdict|
|---|---:|---|
|1. Security / crypto / authorization / privacy|4.8/10|VETO|
|2. Runtime QA / fidelity / mobile|4.5/10|VETO|
|3. Architecture / hospitality / enterprise readiness|4.0/10|VETO|
|Mean (descriptive only)|4.43/10|Unanimous VETO|

### Auditor 1 — Security, cryptographic taint, FORCE RLS, BigInt, Auth, Privacy. 4.8/10

|Severity|Top five findings|Source evidence and qualification|
|---|---|---|
|P0|Dual-session logout gap|server/productApi.ts:3112–3126 bearer branch, :3386–3412 bearer session issuance, :3414–3437 cookie issuance, :3439–3458 JWT returned, :3474–3503 logout only cookie path; productPgRepository.ts:366–405 bearer session checks. Static control-flow: retained bearer from same login can remain valid until independent idle/absolute expiry. Wave C cookie-only is not directly affected. Current test waveCE2e.pg16.test.ts:368 only revokes cookie.|
|P0|Global policy bypass|waveCBatch3Api.ts:74–88 called only waveCE2eApi.ts:109. productApi.ts:4114–4200 and index.ts:769+ legacy routes don't consume controls; existing role/property validation remains real. IP allowlist bypass through other ADMIN paths, maintenance/quota/cap aren't canonical.|
|P0|Legacy BigInt fidelity|waveEApi.ts:499–538,654–684 and waveSApi.ts:523–535 convert BIGINT values to Number; migrations 009:22–31,70,102 and 018:93 do not ensure safe-integer range. Pure read-only JS check demonstrates 9007199254740993n cannot roundtrip losslessly via Number. No observed real corruption. New paise capped strings correct, protected quote cap correct.|
|P1|Masking and crypto-taint gaps|Migration 018_v14_70_wave_s_final_six.sql:92 masked UPI field validates length, not mask form; waveSApi.ts:532, governanceSettingsApi.ts:1354 return stored value; FinalSixOpsPanel.tsx:482–484 displays it. Synthetic opaque secret-like and unlabeled OTP-like input passes generic safe-text and trust scanner; no real customer leak asserted. Login response includes raw bearer; DOM/storage/log exposure of actual token not established.|
|P1|M3 subject-size mismatch|waveCBatch2Api.ts:52–53 distinct-worker cohort but numerator/denominator use repeated records, :64,89–93 threshold row counts; waveCE2eApi.ts:126–128 assignment/shift counters. Repeated observations from one worker can inflate positive/complementary k counts; some unknown/zero suppression distinctions inconsistent.|

Additional auditor-specific findings:
- MFA DB boundary: 033m:97–113, 033n:30–62, 033o:158–180 decision triggers compare supplied intent digest to grant without independently recomputing actual decision intent, UNIQUE scoped to each table. HTTP grant consumption is genuinely target/path/body/session-bound (waveCE2eApi.ts:141–154). Direct app_runtime insert boundary weaker; no successful HTTP bypass or live exploit asserted.
- Public visitor cookie opaque nonce rather than independently signed token (index.ts:513–524,684,763–766), server calculates MAC for syntactically valid nonce. Signed Origin/CSRF flow real; no claimed victim compromise. Invite probe lacks production invalid-code rate cap; tenant-wide locking, code discarded (waveCBatch3Api.ts:64,121,151–158).
- Export policy check POST only (waveCBatch3Api.ts:77), old export download in waveCE2eApi.ts:111 remains accessible to owner after disable; retentionDays stored not enforced.
- Legacy sponsor wallet table db/migrations/001:795–805 and service-credit ledger 009:98+; waveEApi.ts:993–1007 business credit balance, disabled mutation :1130–1139. Not worker wallets, but broader no-wallet/C2B-add-on mandate requires explicit retirement or policy ruling. Earlier 55/45 recovery event legacy residue also needs owner review, not claim that new code bills worker fees.
- Positive: genuine cookie-only Wave C, 4-role checks, real scoped tenant transactions, new FORCE RLS and append-only grants, CAS/idempotency/hash-chain, bounded paise strings, independent tested MFA; IP and quota controls exist locally. These do not compensate for legacy P0s.

### Auditor 2 — Runtime QA, real-code fidelity, PG16/Playwright and mobile. 4.5/10

|Severity|Top five findings|Source evidence and qualification|
|---|---|---|
|P0|Acceptance coverage materially incomplete|server/waveCE2e.pg16.test.ts:19–21 status loop; e2e/waveCE2e.pg16.spec.ts covers 30/155 direct IDs; 125 absent. check-wave-c-contracts.mjs:12–26 set equality, :32–42 gate sources not all server runtime. Catalog set 155/155 genuine but status is not complete proof.|
|P1|MFA queue UX incomplete|DualControlQueueShell.tsx:20 calls issuePreventionGrant, waveCBindingsClient.ts:189–191. adminMfa.ts:2199–2228 denies unenrolled/unverified actor, UI no inline challenge/enrollment/verification. Tests pre-enroll via API lines 23,57,134. Separate ADMIN panel exists ProductShellView.tsx:3279–3288, no linked flow across buyer/agency.|
|P1|Approved decisions do not execute advertised source effects|waveCBatch2Api.ts:136–146 local decision insertion; waveCBatch3Api.ts:145–149 local agency decisions; closed agency dispute review is not worker fairness appeal.|
|P1|Retry can fail after success|waveCE2eApi.ts:109 guard before :133–136 receipt lookup; waveCBatch3Api.ts:78–85 cap check. Exact same-key replay after cap reached can return 409 QUOTA_EXCEEDED, not receipt; maintenance transitions similar. No rerun of destructive test.|
|P1|Visible feature omissions|waveCE2eApi.ts:46,58 status lists no GST PDF/export actions; waveCBatch2Api.ts:37–39 session metadata, ScopedDataTableShell.tsx:43 no session revocation; waveCE2eApi.ts:68,166 language saved but WaveCDestinationRoute.tsx:14–16,27 local language derives independently.|

Additional independent observations: crew skill/zone projections valid legacy codes rejected (evidence in Part 1); public.access.status only DB ping; approval statuses not actual domain effects; 7 precise guarded external IDs. No Wave C fake localStorage or catch empty, dev/test mock paths gated, legacy Number conversions remain. 30 direct browser IDs and scoped axe/layout evidence are genuine; 125 not covered, static page browser coverage 1/26. 63/17/28/20/27 actual source sets exact. 

### Auditor 3 — Macro architecture, hospitality domain and production readiness. 4.0/10

|Severity|Top five findings|Source evidence and qualification|
|---|---|---|
|P0|Reviewed proposal does not execute actual business state|waveCBatch2Api.ts:100–115,120–147 review data/typed decisions not canonical rates, credit, waiver, close, arbitration, DPDP, tenant/feature or booking operation.|
|P0|Control/selection not canonical|waveCBatch3Api.ts:74–88,111; productApi.ts:4114–4200; productPgRepository.ts:1224–1297 writes legacy buyer property/booking independently; new selection not used.|
|P0|Local batch/hold not settlement|waveCBatch3Api.ts:100–121 pending batch/hold request plus unconditional 503, no execution approval/UTR/reconciliation. financeControlsApi.ts:2843–2858 explicitly disables live payout even configured.|
|P1|Unconnected workforce and safety lifecycle|waveCBatch2Api.ts:170–175 uniform booking note, :191–195 cancellation ACK, :205–213 masked CSV without worker_id, :220–232 SOS/training/DPDP local; standbyCalloutsApi.ts:655–666 needs linked candidates. safetySosApi.ts:1821–1829 ACK exists, no proof monitored response.|
|P1|Onboarding, reporting/privacy unfinished|waveCBatch3Api.ts:64,119–127,151–158 invitation token discarded + 503, fill proxy; waveCBatch2Api.ts:72–76 board bands/budget UNKNOWN, :230–232 DPDP request not fulfilled.|

Additional architecture evidence: real ready pool ranking and atomic swap; existing QR retry bounded at 15 minutes requiring supervised recovery; local financial controls and secure state evidence legitimate. No provider delivery or automatic full bulk mobilization; waveSApi.ts:700–729,743–755 sandbox outbox. Scheduled export destination read revision (waveCE2eApi.ts:57), existing v4ReportsExportsApi.ts:1214–1235 writes schedule revision but no proved scheduled execution. No interactive map intentionally avoids exact GPS but coarse zone configuration UX missing. 4.0 score components, each /2: core local engineering 1.5, policy/domain enforcement 0.6, finance/payments 0.5, staffing/safety 0.9, enterprise reporting/onboarding 0.5.

## Release closure gates — prioritized, not another status or route-count exercise

1. **P0** Unified credential/session revocation across modes, canonical auth policy enforcement all route prefixes, restrict public rate/CSRF and DB MFA intent; independently prove wrong-role/tenant/revocation for every affected route. Remove/retire unsafe legacy token patterns; explicit legacy-to-versioned monetary migration with contract compatibility, bound old numeric values before conversion. Taint/UPI schema and output masking; subject-distinct M3 privacy.
2. **P0** One canonical business service per action with transaction, source CAS, actual side effects and idempotency response before mutating guards (auth still first). Canonical permission/property and maintenance/IP/quota enforcement, atomic booking transitions, no review-only APPROVED masquerade. Exact role/tenant/source-state effects and append-only audits.
3. **P0** Live DBT and statutory/gateway execution after controls, actual provider receipts, reconciliation and maker/checker, no worker wallet/no fee/no fake success; fail-closed until real adapter/provisioned certification. Credentials alone insufficient. Retire disallowed sponsor/service credit artifacts under owner's broad policy.
4. **P0/P1** Real roster worker linking, durable dispatch (with recovery, retries, ACKs, paid backup and fair cancellation), individual grooming/arrival/partial shift/OT/rest and offline recovery acceptance; monitored safety, worker help/appeal and no-retaliation. No real paid pilot until safety, personnel coverage and bank lifecycle prove viable.
5. **P1** Replace the 12 missing-primary-function gaps, then 134 thin wrappers with advertised feature semantics and custom UX; resolve seven external local workflows and internal gaps. End-to-end per destination: real positive read/write fixtures, native business effect, 10 relevant negative probes, real UI permissions, fresh MFA user, 375 and desktop, all five languages and axe keyboard/failure cases; never hide failures or substitute mocks.
6. Re-test 72 WIRED legacy paths and 35 pending, separately review 26 legal drafts. Full remote three-job CI SHA-bound evidence, test case inventory and run refs, domain-specific SLO/operational drills and recovery. Promote individually only after evidence; do NOT jump to VERIFIED. Current authoritative 0 VERIFIED.

**Bottom line:** paid 5-star pilot based solely on this codebase? Three independent NO votes. Technical sandbox demo and focused engineering development only. 100% route binding is a real milestone, not 100% product completion. The literal zero-stub/zero-gap and production-ready claims fail the requested brutal forensic bar.

## Appendix A — complete 155-destination mutually exclusive classification ledger

Source references below refer to exact current Batch 3 files (server/ prefix for API filenames). Each row has a directly identified SQL/branch or common fallback source line; references are anchors, not evidence that every edge passes. Direct UI = a specific ID visited somewhere in the saved dynamic Chromium tests; does not certify complete acceptance. N = no specific browser route in that suite; all 155 were mapped and in PG GET loop. Bucket definitions in Part 1. Order is by surface. 

### ADMIN

|ID|Shell|Bucket|Direct UI|Actual implementation / limitation|Source anchor|
|---|---|---|---|---|---|
|admin.command.city-board|metric|SHALLOW_WRAPPER|N|SQL latest report-source bucket per city; no drilldown, true live venue staffing or comprehensive coverage.|waveCBatch2Api.ts:62,68|
|admin.command.sla-timers|metric|STUB_OR_GAP|N|Counts overdue disputes, NOT open shifts nearing dispatch/check-in cutoff; advertised SLA watchlist absent.|waveCE2eApi.ts:128|
|admin.command.broadcasts|intake|SHALLOW_WRAPPER|N|Persistent role-targeted notice; only agency read path confirmed, no delivery/ACK/escalation or buyer broadcast feed.|waveCBatch2Api.ts:150,162|
|admin.command.handover|intake|SHALLOW_WRAPPER|N|Booking-linked generic note/receipt, not full operator desk handover with shift owner and pending follow-ups.|waveCE2eApi.ts:173|
|admin.approvals.rate-cards|queue|SHALLOW_WRAPPER|N|Review quote snapshot and amount but APPROVED does not apply canonical rate.|waveCBatch2Api.ts:101|
|admin.approvals.credit-limits|queue|SHALLOW_WRAPPER|Y|Real independent review; no credit limit or payment-term mutation; browser proves decision only.|waveCBatch2Api.ts:102|
|admin.approvals.payout-releases|queue|LOCAL_503_EXTERNAL|N|Failed payout tracker review and approved dispatch guard; not canonical held-batch release.|waveCE2eApi.ts:74,112; waveCBatch2Api.ts:103,131|
|admin.approvals.waivers|queue|SHALLOW_WRAPPER|N|Review trail against invoice, capped amount; no canonical waiver posting or full independently tested UX.|waveCBatch2Api.ts:104,130|
|admin.approvals.history|table|SHALLOW_WRAPPER|N|Wave C proposal decisions only, excludes other approval systems and complete maker-checker audit.|waveCBatch2Api.ts:44|
|admin.finance.payout-batches|table|LOCAL_503_EXTERNAL|Y|Persisted eligible tracker batch and exact sum; dispatch unconditionally 503, no real bank execution.|waveCBatch3Api.ts:22,24,93,100|
|admin.finance.dead-letter|table|SHALLOW_WRAPPER|N|Failed tracker projection; no exception assignment, retry/reconciliation or resolution functions.|waveCBatch2Api.ts:29|
|admin.finance.credit-notes|table|SHALLOW_WRAPPER|N|Actual GST note type/amount/time register, limited metadata and no independent populated browser acceptance.|waveCE2eApi.ts:45|
|admin.finance.tds-register|table|SHALLOW_WRAPPER|N|Actual TDS rows, no period aggregation or filing/reconciliation workflow.|waveCE2eApi.ts:55|
|admin.finance.month-close|queue|SHALLOW_WRAPPER|N|Local decision about reconciled period does not write finance close event or seal ledger.|waveCBatch2Api.ts:105|
|admin.reports.fill-rate|metric|SHALLOW_WRAPPER|N|30-day closed bookings and accepted headcount ratio, not actual arrival or agency/city temporal drilldowns.|waveCBatch2Api.ts:55,73|
|admin.reports.attendance-sla|metric|SHALLOW_WRAPPER|N|Banded on-time check-ins, repeat-event privacy issue, no verified hours breakdown.|waveCBatch2Api.ts:52,73|
|admin.reports.dispute-ratios|metric|SHALLOW_WRAPPER|N|30-day booking dispute ratio only; no root-cause or venue/agency decomposition.|waveCBatch2Api.ts:57,73|
|admin.reports.scheduled-exports|table|STUB_OR_GAP|N|Reads existing schedule revisions; no cadence editor, scheduler execution, PDF/CSV job dispatch.|waveCE2eApi.ts:57|
|admin.reports.board-pack|metric|SHALLOW_WRAPPER|N|Three aggregate band snapshots, no monthly executive close pack artifact, reconciliation or source evidence.|waveCBatch2Api.ts:62,72|
|admin.team-leads.briefings|table|SHALLOW_WRAPPER|N|Attestation type and timestamp list; no captain-specific pre-shift briefing or interactive completion.|waveCBatch2Api.ts:33|
|admin.team-leads.escalations|table|SHALLOW_WRAPPER|N|CAPTAIN_PING projection; no ticket owner, ACK, escalation timer or resolution workflow.|waveCBatch2Api.ts:20|
|admin.disputes.arbitration|queue|SHALLOW_WRAPPER|N|Local review of case state; no neutral adjudication outcome or canonical case transition.|waveCBatch2Api.ts:107|
|admin.disputes.evidence-hashes|table|SHALLOW_WRAPPER|N|Only HASH_RECORDED metadata; no actual hash shown, verification against evidence bytes or chain.|waveCE2eApi.ts:49|
|admin.disputes.recovery-ledger|table|SHALLOW_WRAPPER|N|Commercial recovery event status projection; no amounts or 55/45 calculation/check, historical policy needs review.|waveCBatch2Api.ts:30|
|admin.disputes.preventive-actions|queue|SHALLOW_WRAPPER|Y|Real closed-case plan and independent MFA decision; no remediation execution, assignment or verification.|waveCE2eApi.ts:74|
|admin.compliance.retention|queue|SHALLOW_WRAPPER|N|Review on DPDP case; no actual retention/purge scheduling or deletion.|waveCBatch2Api.ts:108|
|admin.compliance.grievance-log|table|SHALLOW_WRAPPER|N|Real status and overdue projection; no statutory response details, deadline, escalation or closure UX.|waveCBatch2Api.ts:31|
|admin.compliance.certifications|queue|SHALLOW_WRAPPER|N|Local digest evidence review; no actual certification, legal evidence pack or certificate lifecycle.|waveCBatch2Api.ts:106|
|admin.governance.rbac-matrix|table|SHALLOW_WRAPPER|N|Governance event labels are not computed role-resource-action permission matrix.|waveCBatch2Api.ts:16|
|admin.governance.rls-register|table|SHALLOW_WRAPPER|N|RLS evidence labels, not current table-by-table RLS/tenant isolation verification.|waveCBatch2Api.ts:17|
|admin.governance.change-log|table|SHALLOW_WRAPPER|N|Selected proposal event kinds only; no complete signed policy diff or threshold history.|waveCE2eApi.ts:60|
|admin.governance.risk-register|table|SHALLOW_WRAPPER|N|Risk-flagged event domain only; no risk owner, severity, mitigation or effectiveness checks.|waveCBatch2Api.ts:18|
|admin.governance.board-evidence|table|SHALLOW_WRAPPER|N|Evidence-attested labels, not curated artifact retrieval or board-ready dossier.|waveCBatch2Api.ts:19|
|admin.adapters.webhooks|table|STUB_OR_GAP|N|Inbound signature status list; no signed outbound delivery or retry controls advertised.|waveCE2eApi.ts:59|
|admin.adapters.messaging|preference|LOCAL_503_EXTERNAL|Y|CAS local template record, dispatch 503; no approval lifecycle, actual delivery or callback.|waveCBatch3Api.ts:21,24,26,52|
|admin.adapters.payments|metric|SHALLOW_WRAPPER|N|Banded paid tracker ratio, not bank/gateway readiness or reconciliation health.|waveCBatch2Api.ts:53|
|admin.adapters.api-clients|preference|SHALLOW_WRAPPER|Y|Hashed scoped secret, machine read endpoints and rotation/revoke; last record only, limited scopes and no rate limits.|waveCBatch3Api.ts:21,27,45,53|
|admin.tenants.provisioning|queue|SHALLOW_WRAPPER|N|Reviews existing provisioned record; does not provision a tenant.|waveCBatch2Api.ts:109|
|admin.tenants.rollouts|queue|SHALLOW_WRAPPER|N|Reviews flag value, no canonical update or percentage/allowlist enforcement.|waveCBatch2Api.ts:110|
|admin.tenants.quotas|preference|SHALLOW_WRAPPER|Y|Wave C booking/headcount cap instead of API/import/export quota policy; legacy bypass.|waveCBatch3Api.ts:21,28,61|
|admin.tenants.maintenance|preference|SHALLOW_WRAPPER|Y|Wave C read-only guard plus expiry, no whole-app enforcement or future-window announcement.|waveCBatch3Api.ts:21,29,62|
|admin.access.invitations|preference|LOCAL_503_EXTERNAL|Y|Real issue/revoke/version/hash; dispatch 503, token discarded and recipient must be existing active user.|waveCBatch3Api.ts:21,24,30,64|
|admin.access.audit-stream|table|SHALLOW_WRAPPER|N|Admin audit action metadata only, not complete identity change details/filter/audit evidence.|waveCBatch2Api.ts:32|
|admin.access.mfa-policy|queue|SHALLOW_WRAPPER|N|Review of active user/role; no enforcement or recovery lifecycle changes.|waveCBatch2Api.ts:111|
|admin.access.ip-rules|preference|SHALLOW_WRAPPER|Y|CIDR validation/self-lockout guard only Wave C admin; not all admin consoles, no recovery control.|waveCBatch3Api.ts:21,31,63|

### BUYER

|ID|Shell|Bucket|Direct UI|Actual implementation / limitation|Source anchor|
|---|---|---|---|---|---|
|buyer.home.alerts|table|SHALLOW_WRAPPER|N|Staffing shortfall only; no late check-in, sign-off reminders or resolved alert state.|waveCBatch2Api.ts:25|
|buyer.home.quick-rebook|intake|SHALLOW_WRAPPER|N|Real clone of owned booking to new OPEN booking in IST; no worker/price copy, no direct UI acceptance or full rebooking lifecycle.|waveCBatch2Api.ts:150,165; waveCBatch3Api.ts:78,83|
|buyer.home.contacts|table|SHALLOW_WRAPPER|N|Active booking lead IDs/status only; no actionable escalation channel or on-duty contact detail.|waveCBatch2Api.ts:21|
|buyer.bookings.templates|table|REAL_E2E|Y|Narrow reusable staffing mix implemented; persisted scoped create/list, validation and actual template-to-draft UI/PG evidence.|waveCE2eApi.ts:132; waveCBatch2Api.ts:26,294|
|buyer.bookings.drafts|table|SHALLOW_WRAPPER|Y|Valid draft creation/edit/CAS/OPEN submission tested; no expiry re-check on submit; maintenance/quota retry defect and legacy policy integration.|waveCE2eApi.ts:74,132; waveCBatch2Api.ts:27,285,295; waveCBatch3Api.ts:78|
|buyer.bookings.quotes|table|SHALLOW_WRAPPER|N|Real quote rate/headcount/status list; no guarantee comparison or action integration.|waveCE2eApi.ts:33|
|buyer.gate.uniform-check|intake|SHALLOW_WRAPPER|N|Booking-level pass/fail note, no worker-level grooming verification or gate admission enforcement.|waveCBatch2Api.ts:150,170,171|
|buyer.approvals.early-release|queue|SHALLOW_WRAPPER|N|Review requested minutes; no actual checkout/booking term change.|waveCBatch2Api.ts:112|
|buyer.approvals.break-rules|queue|SHALLOW_WRAPPER|N|Review record; no shift-break compliance enforcement or pay deduction application.|waveCBatch2Api.ts:113|
|buyer.approvals.headcount-edits|queue|SHALLOW_WRAPPER|N|Review record without canonical headcount changes, partial slot release or crew reallocation.|waveCBatch2Api.ts:114; waveCBatch3Api.ts:87|
|buyer.approvals.history|table|SHALLOW_WRAPPER|N|Property-scoped Wave C review decisions only, not all approvals/maker-checker histories.|waveCBatch2Api.ts:45|
|buyer.venues.map|table|STUB_OR_GAP|N|Read ACTIVE/INACTIVE geofence rows only; no map, property gate/zone visualization or configuration.|waveCBatch2Api.ts:34|
|buyer.venues.zones|table|STUB_OR_GAP|N|Read zone codes only; no configure control, valid DB status codes can fail client projection.|waveCBatch2Api.ts:35|
|buyer.venues.check-in-rules|preference|SHALLOW_WRAPPER|Y|Versioned one-string instruction tested; no canonical check-in, parking/dress compliance or role-targeted delivery.|waveCBatch2Api.ts:154,155|
|buyer.venues.walkthrough|preference|SHALLOW_WRAPPER|N|One persisted instruction, not structured safety walkthrough checklist, actor/timestamp completion history.|waveCBatch2Api.ts:154,155|
|buyer.venues.multi-property|table|SHALLOW_WRAPPER|Y|Accepted member properties and selection record; legacy active property unaffected.|waveCE2eApi.ts:138; waveCBatch3Api.ts:22,111|
|buyer.venues.assets|preference|SHALLOW_WRAPPER|N|Single entry-pass instruction, not issued/revoked temporary pass inventory or check-in enforcement.|waveCBatch2Api.ts:154,155|
|buyer.leads.briefing-notes|intake|SHALLOW_WRAPPER|Y|Real owned booking note and receipt tested, but no recipient consumption, VIP/dietary/safe-specific structure.|waveCE2eApi.ts:173|
|buyer.invoices.fy-schedule|table|SHALLOW_WRAPPER|N|Invoice list instead of month-by-month FY aggregation, no FY grouping/filter UX.|waveCE2eApi.ts:34|
|buyer.invoices.gst-downloads|table|STUB_OR_GAP|N|Lists issued invoice status and total; no PDF or download action.|waveCE2eApi.ts:46|
|buyer.invoices.purchase-orders|table|SHALLOW_WRAPPER|N|Real scoped PO and cost centre record; no full PO/invoice matching, reversal or broad approval enforcement.|waveCE2eApi.ts:132; waveCBatch2Api.ts:28,300; waveCBatch3Api.ts:88|
|buyer.invoices.credit-notes|table|SHALLOW_WRAPPER|N|Real scoped CN amounts/time, not applied recovery detail or independently populated UI acceptance.|waveCE2eApi.ts:36|
|buyer.disputes.new-case|intake|SHALLOW_WRAPPER|N|Real scoped case creation with reason/claim; no evidence hash field on intake, no integrated arbitration lifecycle.|waveCE2eApi.ts:171|
|buyer.disputes.sla-status|table|SHALLOW_WRAPPER|N|Case states and overdue boolean; no due timestamp/countdown or manager escalation.|waveCE2eApi.ts:47|
|buyer.disputes.outcomes|table|SHALLOW_WRAPPER|N|Closed case type/status/time, no ruling narrative or approved split values.|waveCE2eApi.ts:37|
|buyer.disputes.appeals|intake|SHALLOW_WRAPPER|N|Evidence digest and note appended to open/in-review case; not independent appeal FSM or file verification.|waveCBatch2Api.ts:151,176|
|buyer.disputes.patterns|metric|SHALLOW_WRAPPER|N|Unique disputed-booking count band not repeat-cause analysis by role/venue.|waveCBatch2Api.ts:56|
|buyer.analytics.spend|metric|SHALLOW_WRAPPER|N|Actual invoices banded, budget always UNKNOWN, no budget-versus-actual workflow.|waveCBatch2Api.ts:62,74|
|buyer.analytics.role-mix|metric|SHALLOW_WRAPPER|N|Banded scheduled hours, not verified labor mix and no comparative trends.|waveCBatch2Api.ts:62,77|
|buyer.analytics.overtime|metric|SHALLOW_WRAPPER|N|Bookings with approved overtime count band, not overtime hours or causal breakdown.|waveCBatch2Api.ts:59|
|buyer.analytics.fill-speed|metric|SHALLOW_WRAPPER|Y|Real bands from cumulative accepted quote headcount; updated_at proxy not immutable fill event.|waveCE2eApi.ts:117|
|buyer.analytics.exports|table|STUB_OR_GAP|N|Existing export-job list; no safe reconciliation export creation/download UI.|waveCE2eApi.ts:58|
|buyer.agencies.scorecards|metric|SHALLOW_WRAPPER|N|Per-agency accepted-headcount band, no punctuality or disputes dimensions.|waveCBatch2Api.ts:62,80|
|buyer.agencies.preferences|preference|SHALLOW_WRAPPER|N|Versioned latest rank entry; no full partner rank grid or canonical dispatch ranking consumption.|waveCBatch2Api.ts:154,245,267|
|buyer.agencies.agreements|table|SHALLOW_WRAPPER|N|Accepted quotes projected as agreements, no signed legal rate sheets or validity.|waveCBatch2Api.ts:36|
|buyer.agencies.restrictions|table|SHALLOW_WRAPPER|N|Restriction event labels/scope, no duration/reason/quality decision controls.|waveCBatch2Api.ts:22|
|buyer.compliance.safety|intake|SHALLOW_WRAPPER|N|Booking-level pass/fail + note, not itemized protocol completion/gate.|waveCBatch2Api.ts:150,170,171|
|buyer.settings.profile|preference|SHALLOW_WRAPPER|N|Draft org label/masked tax change; no complete venue/entity onboarding verification.|waveCBatch2Api.ts:154,243,259|
|buyer.settings.team|preference|SHALLOW_WRAPPER|Y|Accepted-invite membership versions, not universally enforced team permissions.|waveCBatch3Api.ts:21,32,65|
|buyer.settings.approvals|preference|SHALLOW_WRAPPER|Y|PO/headcount thresholds only in Wave C, not all OT/booking approvals.|waveCBatch3Api.ts:21,33,66|
|buyer.settings.notifications|preference|SHALLOW_WRAPPER|N|Persisted ON/OFF value, no channel-specific delivery or corresponding outbox policy.|waveCE2eApi.ts:68,161–166|
|buyer.settings.integrations|preference|SHALLOW_WRAPPER|N|Versioned masked booking/external system link, no actual PMS/POS sync.|waveCBatch2Api.ts:154,248,272|
|buyer.settings.sessions|table|STUB_OR_GAP|N|Session metadata status list; advertised sign-out control missing.|waveCBatch2Api.ts:37|

### AGENCY

|ID|Shell|Bucket|Direct UI|Actual implementation / limitation|Source anchor|
|---|---|---|---|---|---|
|agency.home.urgent-fill|metric|SHALLOW_WRAPPER|N|Shortfall band in next 24h, no shift drilldown or auto-dispatch action; privacy denominator limitations.|waveCE2eApi.ts:126|
|agency.home.check-in-live|metric|SHALLOW_WRAPPER|N|Distinct recent check-ins band, not live per-venue arrival pulse or worker status.|waveCE2eApi.ts:127|
|agency.home.notifications|table|SHALLOW_WRAPPER|N|Outbox/broadcast metadata, no delivery, read/ack/retry actions.|waveCBatch2Api.ts:40|
|agency.home.handover|intake|SHALLOW_WRAPPER|N|Booking-owned handover note/receipt, no dispatcher handoff transaction or receiver.|waveCE2eApi.ts:173|
|agency.jobs.open-bids|table|SHALLOW_WRAPPER|N|Open scoped booking list, no response/quote controls in this destination.|waveCE2eApi.ts:38|
|agency.jobs.history|table|SHALLOW_WRAPPER|N|Past booking status/time/headcount; no verified muster counts.|waveCE2eApi.ts:39|
|agency.crew.csv-import|intake|SHALLOW_WRAPPER|Y|Validated masked rows, no linked worker_id, excluded by auto-callout selection; not actual roster onboarding.|waveCBatch2Api.ts:152,205|
|agency.crew.directory|table|SHALLOW_WRAPPER|Y|Worker ID, verified/active and completed count, no skill filter or full vetted profile.|waveCE2eApi.ts:40|
|agency.crew.skills|table|SHALLOW_WRAPPER|N|Training codes as status, no skill grid; valid dotted/colon code can make whole page fail schema.|waveCBatch2Api.ts:41|
|agency.crew.availability|table|SHALLOW_WRAPPER|N|Latest future availability flag/status list, no weekly rest or worker-linked availability calendar.|waveCE2eApi.ts:61|
|agency.crew.attendance-log|table|SHALLOW_WRAPPER|N|Event type/time only, no worker identity linkage or per-worker verified completion counts.|waveCE2eApi.ts:41|
|agency.crew.training|table|SHALLOW_WRAPPER|N|Training event status, no named course/worker expiry or certification.|waveCE2eApi.ts:51|
|agency.leads.checklists|intake|SHALLOW_WRAPPER|N|Booking-level briefing PASS/FAIL summary, not per-worker reporting/uniform/gate checklist.|waveCBatch2Api.ts:150,170|
|agency.leads.communications|intake|SHALLOW_WRAPPER|N|Booking-linked handover note, no actual push to leads.|waveCBatch2Api.ts:152,215|
|agency.vault.gst|table|SHALLOW_WRAPPER|N|GST registration document status only, not return filing and invoice alignment.|waveCE2eApi.ts:50|
|agency.vault.audits|table|SHALLOW_WRAPPER|N|Document review decisions only, no remediation items, due dates or completion lifecycle.|waveCBatch2Api.ts:23|
|agency.onboarding.kyb|intake|LOCAL_503_EXTERNAL|N|Owned GST reference local verification request and explicit 503 retry, no external entity/signatory verification.|waveCE2eApi.ts:74,170|
|agency.onboarding.bank|intake|LOCAL_503_EXTERNAL|N|Owned profile, masked bank change request and explicit 503 retry, not provider verification.|waveCE2eApi.ts:74,112; waveCBatch2Api.ts:151,186|
|agency.onboarding.agreements|queue|SHALLOW_WRAPPER|Y|Actual independent MFA agreement digest review, no executed SLA contract/countersignature or go-live gate.|waveCBatch3Api.ts:23,130,132,140|
|agency.onboarding.service-cities|preference|SHALLOW_WRAPPER|N|One validated launch city version, not complete multi-zone service coverage or dispatch policy.|waveCBatch2Api.ts:154,249,273|
|agency.onboarding.go-live|table|SHALLOW_WRAPPER|N|Profile/GST status read, no full go-live checklist, canonical bidding activation or signed agreements gating.|waveCBatch2Api.ts:24|
|agency.disputes.evidence|intake|SHALLOW_WRAPPER|N|Owned disputed-case digest metadata, no actual upload/hash verification or retrieval proof.|waveCBatch2Api.ts:151,176|
|agency.disputes.appeals|queue|STUB_OR_GAP|Y|Local appeal targets agency-owned CLOSED dispute, NOT worker fairness appeal/response; core workflow missing.|waveCBatch3Api.ts:23|
|agency.disputes.sla|table|SHALLOW_WRAPPER|N|Status/overdue projection only; no deadlines or escalation controls.|waveCE2eApi.ts:48|
|agency.disputes.splits|table|SHALLOW_WRAPPER|N|Recovery ledger event status only, no finalized amount allocation breakdown.|waveCBatch2Api.ts:42|
|agency.disputes.history|table|SHALLOW_WRAPPER|N|Own closed cases type/status/time, no verdict details, reason or learnings.|waveCE2eApi.ts:37|
|agency.settlements.invoices|table|SHALLOW_WRAPPER|N|Scoped GST invoices with BigInt values, no monthly reconciliation and full UI acceptance.|waveCE2eApi.ts:35|
|agency.settlements.holds|table|LOCAL_503_EXTERNAL|Y|Invoice-linked local request/release-request FSM; dispatch 503, no actual canonical payment hold.|waveCE2eApi.ts:74; waveCBatch3Api.ts:22,24,94|
|agency.settlements.tds|table|SHALLOW_WRAPPER|N|TDS rows and challan status, no quarter certificates/download.|waveCE2eApi.ts:56|
|agency.settlements.exports|intake|SHALLOW_WRAPPER|Y|Real persisted/downloadable invoice CSV tested, lacks full ledger and post-disable export authorization.|waveCE2eApi.ts:74; waveCBatch2Api.ts:152,197; waveCBatch3Api.ts:77|
|agency.reliability.metrics|metric|SHALLOW_WRAPPER|N|Banded fill ratio only, not across all punctuality/completion KPIs.|waveCBatch2Api.ts:58|
|agency.reliability.variance|metric|SHALLOW_WRAPPER|N|Banded mismatch ratio of bookings, not per-shift headcount variance drilldowns.|waveCBatch2Api.ts:54|
|agency.reliability.actions|preference|SHALLOW_WRAPPER|N|Target and due date version, no monitored action/owner/effectiveness workflow.|waveCBatch2Api.ts:154,247,271|
|agency.settings.profile|preference|SHALLOW_WRAPPER|N|Draft org label and masked GST ref only; missing legal/contact verification.|waveCBatch2Api.ts:154,243,259|
|agency.settings.team|preference|SHALLOW_WRAPPER|Y|Active member versions and agency review checker scope, not broad legacy RBAC.|waveCBatch3Api.ts:21,34,67|
|agency.settings.notifications|preference|SHALLOW_WRAPPER|N|ON/OFF record, no urgent/dispute channel enforcement or delivery.|waveCE2eApi.ts:68,161–166|
|agency.settings.templates|preference|SHALLOW_WRAPPER|N|Latest crew mix version only, not library/fast assignment of actual workers.|waveCBatch2Api.ts:154,246,270|
|agency.settings.privacy|preference|SHALLOW_WRAPPER|Y|ExportAllowed checked on POST only; old downloads remain accessible, retention not executed.|waveCBatch3Api.ts:21,35,68|
|agency.settings.sessions|table|STUB_OR_GAP|N|Metadata status list; advertised sign-out missing.|waveCBatch2Api.ts:38|

### WORKER

|ID|Shell|Bucket|Direct UI|Actual implementation / limitation|Source anchor|
|---|---|---|---|---|---|
|worker.shift.captain|table|SHALLOW_WRAPPER|N|Active captain assignment ID and status, no actual escalation instructions/contact path.|waveCBatch2Api.ts:43|
|worker.shift.checklist|intake|SHALLOW_WRAPPER|N|Owned accepted assignment and arbitrary checklist code logged, no itemized required safety/arrival checks.|waveCE2eApi.ts:169|
|worker.shift.break-timer|table|SHALLOW_WRAPPER|N|Reads break-start/end events only; shift start/end and break compliance incomplete.|waveCE2eApi.ts:54|
|worker.shift.summary|metric|SHALLOW_WRAPPER|N|Count band of closed accepted assignments, not post-shift verified attendance receipt.|waveCE2eApi.ts:173|
|worker.earnings.overtime|table|SHALLOW_WRAPPER|N|Approved overtime pay terms list, no per-shift actual extra minute breakdown.|waveCE2eApi.ts:52|
|worker.earnings.history|metric|SHALLOW_WRAPPER|N|All-time completed booking count band, no calendar or monthly earnings/attendance summary.|waveCBatch2Api.ts:60|
|worker.trust.badges|table|SHALLOW_WRAPPER|N|Own badge qualification rows, no complete role milestones or independent nonempty browser test.|waveCE2eApi.ts:42|
|worker.trust.documents|table|SHALLOW_WRAPPER|N|Own document type/status/time metadata, no independent populated browser acceptance.|waveCE2eApi.ts:43|
|worker.trust.support|intake|SHALLOW_WRAPPER|N|Support ticket opened and receipt; no real contact pathways, case tracking or SLA.|waveCE2eApi.ts:172|
|worker.schedule.availability|preference|SHALLOW_WRAPPER|N|Own slot events with CAS, no full multi-day calendar or canonical availability integration proof.|waveCE2eApi.ts:66,164|
|worker.schedule.past|table|SHALLOW_WRAPPER|N|Accepted past assignments with booking times, not verified hours/attendance.|waveCE2eApi.ts:44|
|worker.schedule.reminders|preference|SHALLOW_WRAPPER|N|ON/OFF persisted, no actual reminders sent/controlled.|waveCE2eApi.ts:68,161–166|
|worker.schedule.cancellation|intake|SHALLOW_WRAPPER|N|CANCELLATION_ACK only; no assignment cancel, reason/notice policy or replacement cascade.|waveCBatch2Api.ts:152,191,192,193|
|worker.appeals.resolved|table|SHALLOW_WRAPPER|N|Own resolved appeal status/time, no written outcome.|waveCE2eApi.ts:53|
|worker.appeals.evidence|intake|SHALLOW_WRAPPER|N|Own appeal digest metadata, no actual upload/witness material verification or end-to-end review.|waveCBatch2Api.ts:151,176|
|worker.appeals.sla|intake|SHALLOW_WRAPPER|N|Read-only appeal status and timestamps, no due date/timeline milestones or escalation.|waveCE2eApi.ts:119,131|
|worker.safety.emergency|intake|STUB_OR_GAP|N|Creates local SOS signal, but promised venue security/emergency contact directory and monitored response missing.|waveCBatch2Api.ts:152,220|
|worker.safety.check-in|intake|SHALLOW_WRAPPER|N|Safe return note on accepted booking, no buddy/late-night safety escalation or acknowledgement.|waveCBatch2Api.ts:152,191|
|worker.safety.training|intake|SHALLOW_WRAPPER|N|Short guide and self-ack recorded, not competence assessment, certificate or expiry.|waveCBatch2Api.ts:152,225|
|worker.account.language|preference|SHALLOW_WRAPPER|Y|Locale record roundtrip tested but saved locale not consumed by route/app language initialization.|waveCE2eApi.ts:166|
|worker.account.profile|preference|SHALLOW_WRAPPER|N|City and role preference version, no actual display-name editing or all profile data.|waveCBatch2Api.ts:154,244,256,263|
|worker.account.notifications|preference|SHALLOW_WRAPPER|N|Actual preference record, no dispatch enforcement proof across channels; only en/te/hi.|waveCE2eApi.ts:67,162,165|
|worker.account.data-copy|intake|SHALLOW_WRAPPER|Y|DPDP EXPORT request and REQUESTED outcome; no readable exported data fulfillment.|waveCBatch2Api.ts:152,230|
|worker.account.devices|table|STUB_OR_GAP|N|Session status list, no advertised sign-out control or device detail.|waveCBatch2Api.ts:39|
|worker.account.help|intake|SHALLOW_WRAPPER|N|Ticket intake only; no actual searchable/interactive QR and check-in help answers.|waveCBatch2Api.ts:152,234|

### PUBLIC

|ID|Shell|Bucket|Direct UI|Actual implementation / limitation|Source anchor|
|---|---|---|---|---|---|
|public.agencies.apply|intake|REAL_E2E|Y|Actual bounded, deployed-tenant, CSRF, replay/rate-guarded application submission and private persisted receipt tested; no downstream conversion.|waveCE2eApi.ts:78|
|public.access.invite|intake|SHALLOW_WRAPPER|Y|Real hash-only acceptance test seeded code directly; issued code discarded, no delivery or identity activation.|waveCE2eApi.ts:78,85|
|public.access.status|metric|SHALLOW_WRAPPER|Y|SELECT 1 returns AVAILABLE, not operational health/tenant maintenance status or incident notices.|waveCE2eApi.ts:77|

## Appendix B — other 133 destinations (72 WIRED + 35 INTEGRATION_PENDING + 26 STATIC_LOCAL)

Source: exact manifest, legacy tab, unified hub registry and GM25 catalog. All legacy WIRED are UNVERIFIED; shared tab code is evidence of mapping, not individual acceptance. All 35 pending have GM25 presentation entries, five additionally in unified hub; no blanket production statement. Static candidate content has real five-locale integrity record; legal/copy pending. This is a status accounting and surface source check, not per-ID acceptance for the 133 (those statuses requested summarized).

|ID|Authoritative status|Known mapping / evidence|
|---|---|---|
|admin.command.overview|WIRED|ProductShell legacy tab: command-centre; UNVERIFIED|
|admin.command.incidents|WIRED|ProductShell legacy tab: safety-incidents; UNVERIFIED|
|admin.bookings.list|WIRED|ProductShell legacy tab: bookings; UNVERIFIED|
|admin.bookings.create|WIRED|ProductShell legacy tab: create; UNVERIFIED|
|admin.bookings.detail|WIRED|ProductShell legacy tab: detail; UNVERIFIED|
|admin.bookings.shortfall-alerts|WIRED|ProductShell legacy tab: live-muster; UNVERIFIED|
|admin.bookings.no-show-queue|WIRED|ProductShell legacy tab: standby-replacements; UNVERIFIED|
|admin.bookings.bulk-calendar|WIRED|ProductShell legacy tab: schedule-calendar; UNVERIFIED|
|admin.approvals.inbox|INTEGRATION_PENDING|GM25 muster; planned backend/acceptance not established|
|admin.finance.overview|WIRED|ProductShell legacy tab: finance-gst; UNVERIFIED|
|admin.reports.overview|WIRED|ProductShell legacy tab: reports; UNVERIFIED|
|admin.team-leads.overview|WIRED|ProductShell legacy tab: team-leads; UNVERIFIED|
|admin.team-leads.roster|WIRED|ProductShell legacy tab: captain-roster; UNVERIFIED|
|admin.team-leads.ratings|WIRED|ProductShell legacy tab: captain-reliability; UNVERIFIED|
|admin.team-leads.coverage|WIRED|ProductShell legacy tab: zone-coverage; UNVERIFIED|
|admin.disputes.overview|WIRED|ProductShell legacy tab: disputes-trust; UNVERIFIED|
|admin.disputes.worker-appeals|WIRED|ProductShell legacy tab: worker-appeals; UNVERIFIED|
|admin.compliance.overview|WIRED|ProductShell legacy tab: compliance-dpdp; UNVERIFIED|
|admin.compliance.dsar-queue|WIRED|ProductShell legacy tab: dpdp-privacy; UNVERIFIED|
|admin.compliance.vendor-docs|INTEGRATION_PENDING|GM25 compliance; planned backend/acceptance not established|
|admin.governance.overview|WIRED|ProductShell legacy tab: governance-ops; UNVERIFIED|
|admin.adapters.overview|WIRED|ProductShell legacy tab: adapters-final; UNVERIFIED|
|admin.tenants.overview|WIRED|ProductShell legacy tab: tenants-flags; UNVERIFIED|
|admin.access.users|WIRED|ProductShell legacy tab: user-directory; UNVERIFIED|
|admin.access.sessions|WIRED|ProductShell legacy tab: active-sessions; UNVERIFIED|
|buyer.home.overview|WIRED|ProductShell legacy tab: hotel-command; UNVERIFIED|
|buyer.home.today-shifts|INTEGRATION_PENDING|GM25 dispatch / unified hub: ops-views; planned backend/acceptance not established|
|buyer.home.shift-feed|INTEGRATION_PENDING|GM25 dispatch; planned backend/acceptance not established|
|buyer.bookings.list|WIRED|ProductShell legacy tab: bookings; UNVERIFIED|
|buyer.bookings.create|WIRED|ProductShell legacy tab: create; UNVERIFIED|
|buyer.bookings.calendar|WIRED|ProductShell legacy tab: schedule-calendar; UNVERIFIED|
|buyer.gate.detail|WIRED|ProductShell legacy tab: detail; UNVERIFIED|
|buyer.gate.live-muster|WIRED|ProductShell legacy tab: live-muster; UNVERIFIED|
|buyer.gate.checkouts|INTEGRATION_PENDING|GM25 offline; planned backend/acceptance not established|
|buyer.gate.supervisor-pad|INTEGRATION_PENDING|GM25 muster / unified hub: ops-engine; planned backend/acceptance not established|
|buyer.gate.replacements|WIRED|ProductShell legacy tab: standby-replacements; UNVERIFIED|
|buyer.approvals.ot|WIRED|ProductShell legacy tab: ot-corrections; UNVERIFIED|
|buyer.approvals.pending-reports|INTEGRATION_PENDING|GM25 muster / unified hub: unified-approvals; planned backend/acceptance not established|
|buyer.leads.overview|WIRED|ProductShell legacy tab: team-leads; UNVERIFIED|
|buyer.leads.preferred|WIRED|ProductShell legacy tab: preferred-captains; UNVERIFIED|
|buyer.leads.feedback|WIRED|ProductShell legacy tab: captain-feedback; UNVERIFIED|
|buyer.leads.incidents|WIRED|ProductShell legacy tab: safety-incidents; UNVERIFIED|
|buyer.invoices.overview|WIRED|ProductShell legacy tab: invoices-gst; UNVERIFIED|
|buyer.invoices.payment-status|INTEGRATION_PENDING|GM25 payments; planned backend/acceptance not established|
|buyer.disputes.overview|WIRED|ProductShell legacy tab: disputes; UNVERIFIED|
|buyer.agencies.directory|WIRED|ProductShell legacy tab: approved-agencies; UNVERIFIED|
|buyer.compliance.records|INTEGRATION_PENDING|GM25 compliance; planned backend/acceptance not established|
|buyer.compliance.muster-archive|INTEGRATION_PENDING|GM25 muster; planned backend/acceptance not established|
|buyer.compliance.dpdp|WIRED|ProductShell legacy tab: dpdp-privacy; UNVERIFIED|
|buyer.compliance.incidents|WIRED|ProductShell legacy tab: safety-sos; UNVERIFIED|
|agency.home.overview|WIRED|ProductShell legacy tab: agency-command; UNVERIFIED|
|agency.home.sla-health|WIRED|ProductShell legacy tab: agency-sla; UNVERIFIED|
|agency.jobs.list|WIRED|ProductShell legacy tab: bookings; UNVERIFIED|
|agency.jobs.confirmed|WIRED|ProductShell legacy tab: schedule-calendar; UNVERIFIED|
|agency.jobs.quotes|WIRED|ProductShell legacy tab: quote-builder; UNVERIFIED|
|agency.jobs.amendments|WIRED|ProductShell legacy tab: unified-approvals; UNVERIFIED|
|agency.dispatch.detail|WIRED|ProductShell legacy tab: detail; UNVERIFIED|
|agency.dispatch.board|INTEGRATION_PENDING|GM25 dispatch; planned backend/acceptance not established|
|agency.dispatch.replacements|WIRED|ProductShell legacy tab: standby-replacements; UNVERIFIED|
|agency.dispatch.no-show|WIRED|ProductShell legacy tab: no-show-desk; UNVERIFIED|
|agency.dispatch.transport|INTEGRATION_PENDING|GM25 dispatch; planned backend/acceptance not established|
|agency.dispatch.reports|INTEGRATION_PENDING|GM25 muster; planned backend/acceptance not established|
|agency.leads.overview|WIRED|ProductShell legacy tab: team-leads; UNVERIFIED|
|agency.leads.assignments|WIRED|ProductShell legacy tab: captain-assignments; UNVERIFIED|
|agency.leads.escalations|WIRED|ProductShell legacy tab: safety-incidents; UNVERIFIED|
|agency.leads.performance|WIRED|ProductShell legacy tab: captain-performance; UNVERIFIED|
|agency.vault.overview|WIRED|ProductShell legacy tab: compliance-vault; UNVERIFIED|
|agency.vault.licences|INTEGRATION_PENDING|GM25 compliance; planned backend/acceptance not established|
|agency.vault.pf-esic|INTEGRATION_PENDING|GM25 compliance; planned backend/acceptance not established|
|agency.vault.insurance|INTEGRATION_PENDING|GM25 compliance; planned backend/acceptance not established|
|agency.onboarding.overview|WIRED|ProductShell legacy tab: onboarding; UNVERIFIED|
|agency.disputes.overview|WIRED|ProductShell legacy tab: disputes; UNVERIFIED|
|agency.settlements.summary|INTEGRATION_PENDING|GM25 payments / unified hub: finance-reports; planned backend/acceptance not established|
|agency.reliability.hotels|WIRED|ProductShell legacy tab: hotel-feedback; UNVERIFIED|
|agency.reliability.tier|WIRED|ProductShell legacy tab: standing-tier; UNVERIFIED|
|agency.standby.pool|WIRED|ProductShell legacy tab: standby-pool; UNVERIFIED|
|agency.standby.callouts|WIRED|ProductShell legacy tab: rapid-callouts; UNVERIFIED|
|agency.standby.confirmations|WIRED|ProductShell legacy tab: confirmation-queue; UNVERIFIED|
|agency.standby.zones|WIRED|ProductShell legacy tab: standby-zones; UNVERIFIED|
|agency.standby.history|WIRED|ProductShell legacy tab: standby-history; UNVERIFIED|
|worker.shift.current|WIRED|ProductShell legacy tab: my-shift; UNVERIFIED|
|worker.shift.reporting|STATIC_LOCAL|ContentPolicyPageShell; PENDING_LEGAL_COPY_REVIEW; hash 4ed8c4867109…|
|worker.scan.gate|WIRED|ProductShell legacy tab: scan-qr; UNVERIFIED|
|worker.scan.offline-queue|INTEGRATION_PENDING|GM25 offline; planned backend/acceptance not established|
|worker.scan.receipts|INTEGRATION_PENDING|GM25 offline; planned backend/acceptance not established|
|worker.scan.fallback|INTEGRATION_PENDING|GM25 offline; planned backend/acceptance not established|
|worker.scan.history|INTEGRATION_PENDING|GM25 offline; planned backend/acceptance not established|
|worker.scan.tips|STATIC_LOCAL|ContentPolicyPageShell; PENDING_LEGAL_COPY_REVIEW; hash ca3beb0f2c28…|
|worker.earnings.overview|WIRED|ProductShell legacy tab: earnings; UNVERIFIED|
|worker.earnings.statements|INTEGRATION_PENDING|GM25 payments; planned backend/acceptance not established|
|worker.earnings.zero-fee|INTEGRATION_PENDING|GM25 payments; planned backend/acceptance not established|
|worker.earnings.status|INTEGRATION_PENDING|GM25 payments; planned backend/acceptance not established|
|worker.trust.overview|WIRED|ProductShell legacy tab: trust-kyc; UNVERIFIED|
|worker.trust.conduct|STATIC_LOCAL|ContentPolicyPageShell; PENDING_LEGAL_COPY_REVIEW; hash 6254ca62096d…|
|worker.trust.consent|WIRED|ProductShell legacy tab: dpdp-privacy; UNVERIFIED|
|worker.schedule.offers|INTEGRATION_PENDING|GM25 dispatch / unified hub: schedule-calendar; planned backend/acceptance not established|
|worker.schedule.upcoming|WIRED|ProductShell legacy tab: schedule-calendar; UNVERIFIED|
|worker.appeals.submit|WIRED|ProductShell legacy tab: worker-appeals; UNVERIFIED|
|worker.appeals.open|WIRED|ProductShell legacy tab: worker-appeals-open; UNVERIFIED|
|worker.appeals.rights|STATIC_LOCAL|ContentPolicyPageShell; PENDING_LEGAL_COPY_REVIEW; hash c3cb80500be7…|
|worker.safety.report|WIRED|ProductShell legacy tab: safety-incidents; UNVERIFIED|
|worker.safety.guidelines|STATIC_LOCAL|ContentPolicyPageShell; PENDING_LEGAL_COPY_REVIEW; hash f482400040c0…|
|worker.safety.respect|STATIC_LOCAL|ContentPolicyPageShell; PENDING_LEGAL_COPY_REVIEW; hash 296a89bbccc0…|
|public.overview.home|INTEGRATION_PENDING|GM25 public; planned backend/acceptance not established|
|public.overview.how-it-works|STATIC_LOCAL|ContentPolicyPageShell; PENDING_LEGAL_COPY_REVIEW; hash 3baa3beca65e…|
|public.overview.cities|INTEGRATION_PENDING|GM25 public; planned backend/acceptance not established|
|public.overview.roles|STATIC_LOCAL|ContentPolicyPageShell; PENDING_LEGAL_COPY_REVIEW; hash 122e3fbfa722…|
|public.overview.zero-fee|INTEGRATION_PENDING|GM25 public; planned backend/acceptance not established|
|public.hotels.overview|INTEGRATION_PENDING|GM25 public; planned backend/acceptance not established|
|public.hotels.qr-gate|STATIC_LOCAL|ContentPolicyPageShell; PENDING_LEGAL_COPY_REVIEW; hash 7c67239a1bc5…|
|public.hotels.reconciliation|STATIC_LOCAL|ContentPolicyPageShell; PENDING_LEGAL_COPY_REVIEW; hash 64451b8f060a…|
|public.hotels.chains|STATIC_LOCAL|ContentPolicyPageShell; PENDING_LEGAL_COPY_REVIEW; hash c054e221bc22…|
|public.hotels.demo|INTEGRATION_PENDING|GM25 public; planned backend/acceptance not established|
|public.agencies.overview|INTEGRATION_PENDING|GM25 public; planned backend/acceptance not established|
|public.agencies.csv|STATIC_LOCAL|ContentPolicyPageShell; PENDING_LEGAL_COPY_REVIEW; hash 114e05f5e602…|
|public.agencies.replacements|STATIC_LOCAL|ContentPolicyPageShell; PENDING_LEGAL_COPY_REVIEW; hash 18016d9def3e…|
|public.agencies.settlements|STATIC_LOCAL|ContentPolicyPageShell; PENDING_LEGAL_COPY_REVIEW; hash 41c00177d978…|
|public.workers.overview|STATIC_LOCAL|ContentPolicyPageShell; PENDING_LEGAL_COPY_REVIEW; hash 46e1a833a902…|
|public.workers.safety|STATIC_LOCAL|ContentPolicyPageShell; PENDING_LEGAL_COPY_REVIEW; hash fb9c1950789c…|
|public.workers.appeals|STATIC_LOCAL|ContentPolicyPageShell; PENDING_LEGAL_COPY_REVIEW; hash 7f51cebb62a7…|
|public.workers.privacy|STATIC_LOCAL|ContentPolicyPageShell; PENDING_LEGAL_COPY_REVIEW; hash d858a8ab3942…|
|public.workers.guides|STATIC_LOCAL|ContentPolicyPageShell; PENDING_LEGAL_COPY_REVIEW; hash 4354b97f34e5…|
|public.security.architecture|INTEGRATION_PENDING|GM25 public; planned backend/acceptance not established|
|public.security.dpdp|STATIC_LOCAL|ContentPolicyPageShell; PENDING_LEGAL_COPY_REVIEW; hash babf14b8a8ea…|
|public.security.audit|INTEGRATION_PENDING|GM25 public; planned backend/acceptance not established|
|public.security.disclosures|STATIC_LOCAL|ContentPolicyPageShell; PENDING_LEGAL_COPY_REVIEW; hash 6d2f19d1adef…|
|public.security.terms|STATIC_LOCAL|ContentPolicyPageShell; PENDING_LEGAL_COPY_REVIEW; hash 03e96d2b69e9…|
|public.pricing.overview|INTEGRATION_PENDING|GM25 public; planned backend/acceptance not established|
|public.pricing.gst|STATIC_LOCAL|ContentPolicyPageShell; PENDING_LEGAL_COPY_REVIEW; hash 303e68816855…|
|public.pricing.enterprise|STATIC_LOCAL|ContentPolicyPageShell; PENDING_LEGAL_COPY_REVIEW; hash 573154524c28…|
|public.pricing.faq|STATIC_LOCAL|ContentPolicyPageShell; PENDING_LEGAL_COPY_REVIEW; hash ee56e0975319…|
|public.access.sign-in|STATIC_LOCAL|ContentPolicyPageShell; PENDING_LEGAL_COPY_REVIEW; hash 86bd3e4e710e…|
|public.access.support|INTEGRATION_PENDING|GM25 public; planned backend/acceptance not established|

## Appendix C — read-only audit evidence and exact status output

Exact print-hub-truth: identical to Batch 3.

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

Strict reconciliation header:

```text
=== 288-DESTINATION CROSS-SLICE RECONCILIATION (manifest=288) ===
  - Base        [PRESENT] raw=55 unique=55 effectiveUniqueCount=55 (won=0, lost=0) sources=(src/navigation/manifest.ts)
  - H.2         [PRESENT] raw=17 unique=17 effectiveUniqueCount=17 (won=3, lost=0) sources=(src/navigation/v4StandbyH2MountedBindings.ts, db/migrations/032_v4_08h2_standby_callouts.sql, server/standbyCalloutsApi.ts, server/index.ts, src/views/ProductShellView.tsx, src/components/TeamReliabilityPanel.tsx, src/components/StandbyCalloutsPanel.tsx)
  - 034_        [PRESENT] raw=5 unique=5 effectiveUniqueCount=5 (won=0, lost=0) sources=(src/navigation/v4Governance034MountedBindings.ts, db/migrations/034_v4_08h3_settings_governance.sql, server/governanceSettingsApi.ts, server/index.ts, src/components/AccessGovernancePanel.tsx, src/components/GovernanceEvidencePanel.tsx)
  - 035_        [PRESENT] raw=14 unique=14 effectiveUniqueCount=14 (won=0, lost=0) sources=(src/navigation/v4Finance09aBindings.ts)
  - 036_        [PRESENT] raw=47 unique=47 effectiveUniqueCount=47 (won=11, lost=0) sources=(src/i18n/v4PublicCopy.ts, server/v4ReportsExportsApi.ts)
  - 037_batch1  [PRESENT] raw=49 unique=49 effectiveUniqueCount=28 (won=0, lost=21) sources=(src/navigation/v4FinalBatch1.ts)
  - 037_batch2  [PRESENT] raw=32 unique=32 effectiveUniqueCount=32 (won=0, lost=0) sources=(src/navigation/v4FinalBatch2.ts)
  - 037_batch3  [PRESENT] raw=27 unique=27 effectiveUniqueCount=25 (won=0, lost=2) sources=(src/navigation/v4FinalBatch3.ts)
  - 038_        [PRESENT] raw=37 unique=37 effectiveUniqueCount=37 (won=9, lost=0) sources=(src/navigation/remaining038Bindings.ts)
  - GM25-catalog [PRESENT] raw=4 unique=4 effectiveUniqueCount=4 (won=0, lost=0) sources=(src/navigation/gm25Catalog.ts)
  - WaveC-catalog [PRESENT] raw=24 unique=24 effectiveUniqueCount=24 (won=0, lost=0) sources=(src/navigation/waveC/registry.ts)
Raw Slice Unique Sum:   311
effectiveUniqueCount:   288 / 288
Covered Unique IDs:     288 / 288
Uncovered IDs:          0
Resolved Overlaps:      23 (Hub winner rules: 24; Base/H.2=4, 036_=11, 038_=9)
Unresolved Collisions:  0
Unexpected Winners:     0
Missing From Manifest:  0
Missing Slices:         none
```

Static contract result: Wave C static contract gate PASS; operational acceptance NOT established. css=9118 js=25390

Read-only source check passes: exact original branch/HEAD, full patch SHA and every archive entry unchanged; no fresh PG or browser mutation test was run.
