# Batch 14-15 Remaining 86 Stub Triage Spec

BATCH14_15_REMAINING_86_STUB_TRIAGE_SPEC.md)

Target Branch Baseline (Provided Metrics): 75a6d31 — 202 / 288 = 70.14% WIRED, 0 / 288 VERIFIED, 86 STUB (19 INTEGRATION_PENDING + 24 STATIC_LOCAL + 43 NOT_AVAILABLE), 9 / 9 router slices MOUNTED_V1, 202 / 202 mobile <1024px reachable, initialCssGzBytes = 8,889 B (below 9,724 B CI ceiling; 835 B remaining CSS headroom).
Workspace Audit Caveat (origin/main 5e29188): This specification was compiled against the read-only origin/main (5e29188) workspace snapshot, where node scripts/print-hub-truth.mjs reports 55 / 288 WIRED, 233 NOT_AVAILABLE, 5 / 9 MOUNTED_V1, and initialCssGzBytes = 9,724 B. Because the Batches 1–13 deltas on 75a6d31 (202 WIRED, the exact 19 INTEGRATION_PENDING / 24 STATIC_LOCAL / 43 NOT_AVAILABLE assignments, remainingOps038Api, financeControlsApi, v4ReportsExportsApi, and script definitions GATE-A / GATE-B / W161) are not present in origin/main, target-branch-only items are explicitly flagged UNVERIFIED_ON_75A6D31_DELTA or UNVERIFIED_IN_ORIGIN_MAIN. Every manifest ID, blueprint spec, external rail variable, migration (001–033), and CI ratchet cited below is verified directly on disk.

1. Baseline Reconciliation (288 / 288 Manifest Parity)
Surface	Total Destinations (manifest.ts)	WIRED (75a6d31)	STUB (75a6d31)	WIRED (origin/main)	Operational Priority for Batches 14–15
ADMIN	70	52	18	20	Reconcile external/compliance gates (RAZORPAYX_DBT, GST_TALLY, SMS_WHATSAPP_OTP, EKYC, EPFO_ESIC_TRRN) + remaining ops gaps
BUYER	68	58	10	14	Wire non-gated property/gate/dispute workflows + isolate payment-rail status stubs
AGENCY	69	60	9	12	Fix counterparty dispute scope (waveIApi.ts), isolate RazorpayX/GST/EPFO/KYB vendor gates
WORKER	48	32	16	9	Finish non-gated shift/offline/safety/language workflows; keep bottom dock strictly 4 WIRED tabs (0 stubs on dock)
PUBLIC	33	0	33	0	Separate static marketing (21) vs legal-gated (6) vs rate-limited intake/auth (6) in Batch 15
Total	288	202 (70.14%)	86 (29.86%)	55	Zero fake WIRED; zero unbacked VERIFIED
Stub Bucket Distribution (75a6d31 Aggregate)

19 INTEGRATION_PENDING: Destinations where UI shell or backend capability exists partially/behind a feature flag or split route, requiring final API/UI contract completion + PG16 proof before switching deliveryStatus -> 'WIRED'.

24 STATIC_LOCAL: Read-only local informational/guide/marketing surfaces with zero DB mutation and zero external API dependency (must never pretend to perform live server persistence).

43 NOT_AVAILABLE: Destinations blocked either by (b) missing PG16 tables/endpoints (034–040 / unbuilt routers) or (c) mandatory external vendor credentials, TRAI DLT, CA tax/escrow sign-off, or DPDP legal entity incorporation.

2. Four-Way Operational Triage of the Remaining 86 Stubs

Strict Honesty Rule: Until 75a6d31's exact 86 ID list is diffed directly against src/navigation/manifest.ts on branch 75a6d31, individual candidate IDs below are mapped from engineering/blueprints/pendingBlueprints.ts, src/navigation/v4HubUnifiedRegistry.ts, server/v4ExternalProviderGate.ts, and db/migrations/001–033. Run the 75a6d31 branch audit command in Section 6 before locking Batch 14 scope.

Bucket (a): Immediately Wireable with Existing PG16 Tables + HTTP Routes (Batch 14 Candidate Core)

Destinations whose underlying PG16 tables (001–033), withTenantTx forced-RLS queries, and HTTP routers already exist on origin/main (or are exposed on 9/9 MOUNTED_V1 in 75a6d31), needing only UI sub-route wiring, initialTab focus, or surgical authorization fixes (zero new vendor credentials, zero new external contracts):

Domain / Candidate Destination IDs	Backing PG16 / API Already Verified in Codebase	Exact Missing Work (Why Still Stub / IP)
ADMIN Approvals / MFA / Tenants / Disputes
admin.approvals.inbox, admin.access.mfa-policy, admin.tenants.provisioning, admin.disputes.{arbitration,evidence-hashes,recovery-ledger}, admin.finance.credit-notes	server/unifiedApprovalsApi.ts (030), server/productApi.ts MFA routes (024), server/waveUApi.ts, server/waveIApi.ts, server/waveEApi.ts (009)	If still in the 18 ADMIN stubs on 75a6d31: finish standalone tab bindings (ProductShellView.tsx, UnifiedApprovalsPanel, AdminMfaPanel, CommercialOpsPanel), verify Maker != Checker + 5-min MFA step-up.
AGENCY Core Ops & Sessions
agency.dispatch.reports, agency.crew.csv-import, agency.vault.licences, agency.standby.pool, agency.settings.{team,sessions}	server/wavePApi.ts, server/waveOApi.ts, server/waveCApi.ts, server/waveMApi.ts, server/standbyReplacementApi.ts, server/productApi.ts (/auth/sessions)	Remove any remaining BUYER-only UI conditionals (CoreOpsPanel) or wire standalone initialTab mounts + ActiveSessionsPanel allowTenantScope={false}.
AGENCY Counterparty Disputes (Partial API Fix)
agency.disputes.{evidence,splits,history}	server/waveIApi.ts (disputes/cases, /:id/split, /:id/events)	Relax waveIApi.ts:526-529, 732-735, 893-895 (opened_by_user_id = principal.userId only) so AGENCY assigned to the booking can view/submit SHA-256 evidence on BUYER/ADMIN-opened cases (keep agency.disputes.appeals permanently restricted per manifest.test.ts:909-917).
AGENCY Standby Callouts & Confirmations (DDL Ready)
agency.standby.{callouts,confirmations}	db/migrations/032_v4_08h2_standby_callouts.sql (standby_callout_batches, standby_callout_offers, standby_callout_events, reliability_signal_events already deployed in PG16)	Wire thin HTTP endpoints over 032 tables (PG app_runtime, zero raw worker PII, monotonic lock order) + StandbyReplacementsPanel sub-tabs.
WORKER Offline / Safety / Appeals / Preferences
worker.account.language, worker.safety.{emergency,check-in}, worker.appeals.{resolved,evidence,rights}	server/safetySosApi.ts (031), src/i18n/* (en/te/hi, plus ta/kn if landed on 75a6d31), waveSApi / pilotOpsApi	Complete localized mobile <1024px (375px) flows with >=44px tap targets, persistent tel:112 SOS fallback, and offline queue clear-on-logout; never place unverified/stub items in the 4-tab WORKER bottom dock.
BUYER Venue / Gate / Bookings Sub-Views
buyer.venues.{zones,check-in-rules}, buyer.gate.checkouts, buyer.settings.sessions	atithi_product_v1.venue_geofence_configs, server/attendanceCoverageApi.ts (027), server/productApi.ts (clock, sessions)	Expose property-scoped config UI (PROPERTY_FORBIDDEN guard verified) and self-session revocation without new tables.
Bucket (b): Requires New Backend Endpoints and/or New PG16 Migrations (Batch 14/15 Selective)

Destinations blocked on internal engineering work (no external vendor dependency), requiring new SQL DDL (035–040 range — UNVERIFIED_IN_ORIGIN_MAIN), new /api/v1/* handlers, and strict FORCE RLS + app_runtime proof:

Surface	Representative Destinations (pendingBlueprints.ts)	Missing Internal DB / Backend Scope	Batch Recommendation
ADMIN (No External Gate)	admin.approvals.history, admin.command.{sla-timers,broadcasts,handover}, admin.disputes.preventive-actions, admin.access.{audit-stream,invitations,ip-rules}, admin.tenants.{quotas,maintenance}, admin.reports.{fill-rate,attendance-sla,dispute-ratios,scheduled-exports,board-pack}, admin.governance.{rbac-matrix,rls-register,risk-register}	Decided-approvals GET endpoint (unifiedApprovalsApi.ts currently pending-only); expanded control-audit covering user suspend/role/MFA/session events; 90-day AT TIME ZONE 'Asia/Kolkata' analytics (k>=5); migrations 035/037/038 semantics (UNVERIFIED_IN_ORIGIN_MAIN); CIDR allowlist enforcement.	Batch 14 (High-Value Ops): approvals.history, audit-stream parity, sla-timers, preventive-actions. Defer to Batch 15: ip-rules, quotas, scheduled-exports.
BUYER	buyer.bookings.drafts, buyer.approvals.{early-release,break-rules,headcount-edits}, buyer.gate.uniform-check, buyer.disputes.patterns, buyer.analytics.{role-mix,overtime,fill-speed}, buyer.settings.approvals	Draft booking state & conversion endpoints; shift break/early-release rule engine (031 semantics); buyer analytics bounded-window rollups (k>=5, never show numeric 0 for suppressed cells).	Batch 14: pending-reports / headcount-edits / break-rules if needed for hotel gate ops. Batch 15: drafts, analytics.*.
AGENCY	agency.jobs.{open-bids,history}, agency.dispatch.{board,no-show,transport}, agency.crew.{directory,skills,availability,attendance-log,training}, agency.leads.{assignments,checklists,performance,communications}, agency.reliability.{variance,tier,actions}, agency.settings.{profile,notifications,templates}	Weekly crew availability & rest-window DDL (032_v4_08f3_crew_schedules semantics), skill tags, open-bid submission table, agency-scoped masked directory (phone_hash only), captain checklists (031 semantics).	Batch 14: dispatch.no-show, crew.availability, leads.checklists. Batch 15: reliability.tier, templates, training.
WORKER	worker.shift.{reporting,captain,checklist,break-timer,summary}, worker.scan.{offline-queue,receipts,fallback,history,tips}, worker.schedule.{availability,past,reminders,cancellation}, worker.earnings.{overtime,history}, worker.account.{profile,notifications,devices}	Offline scan IndexedDB queue synced deterministically to /api/v1/assignments/:id/clock (clears on logout/session revocation); break-timer state; availability toggle; shift receipts (using masked refs only). Note: worker.scan.tips MUST never implement cash pooling/escrow (waveXApi prohibits tip collection/pooling).	Batch 14: scan.offline-queue, scan.receipts, scan.fallback, shift.checklist, account.devices. Batch 15: schedule.availability, shift.break-timer.
PUBLIC (Intake)	public.hotels.demo, public.agencies.apply, public.access.invite, public.access.sign-in, public.access.support, public.access.status	Rate-limited IP/email-hash anti-abuse intake (040_v4_09d_public_intake.sql semantics), single-use invite token redemption (no tenant enumeration), live /readyz public status summary.	Batch 15 only (zero impact on authenticated Day-1 pilot if invite/onboarding runs via Admin provisioning).
Bucket (c): Hard-Blocked by External Vendors / Legal / CA / DPDP / RazorpayX / Field QA (Cannot Be Promoted to WIRED Live Rail)

Verified against server/v4ExternalProviderGate.ts (all 5 external rails fail closed with 503 PROVIDER_UNAVAILABLE when credentials are missing/placeholder) and engineering/blueprints/pendingBlueprints.ts (externalGates). Promoting any live execution path here without real credentials + signed off gates is a P0 compliance violation:

Gate Rail (v4ExternalProviderGate.ts)	External Blocker & Sign-Off (pendingBlueprints.ts)	Exact Missing Credentials / Approvals	Blocked Destinations (ADMIN, AGENCY, BUYER, WORKER, PUBLIC)
RAZORPAYX_DBT	RazorpayX Live DBT + NPCI Escrow + CA Escrow Recon (RAZORPAY_NPCI_DBT_GATE, CA_ESCROW_RECONCILIATION_SIGN_OFF)	RAZORPAYX_KEY_ID (^rzp_live_), RAZORPAYX_KEY_SECRET, RAZORPAYX_ACCOUNT_NUMBER, RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET, RAZORPAY_PAYMENTS_WEBHOOK_SECRET	ADMIN: admin.approvals.payout-releases, admin.finance.payout-batches, admin.finance.dead-letter, admin.adapters.payments
AGENCY: agency.onboarding.bank, agency.settlements.summary, agency.settlements.holds
BUYER: buyer.invoices.payment-status
WORKER: worker.earnings.status (live UTR/bank polling; read-only sandbox tracker stays explicitly labeled non-live)
GST_TALLY	GSP/GSTN E-Invoice + CA SAC/TDS Sign-Off (CA_SAC_TDS_SIGN_OFF)	GST_FILING_API_KEY, GST_FILING_CLIENT_ID, GST_FILING_CLIENT_SECRET + formal CA sign-off on SAC (banned 998434) & §194C/§194J TDS rates	ADMIN: admin.finance.tds-register, admin.finance.month-close, admin.approvals.{rate-cards,credit-limits,waivers}
AGENCY: agency.settlements.{invoices,tds,exports}, agency.vault.gst
BUYER: buyer.invoices.{fy-schedule,gst-downloads,purchase-orders,credit-notes}, buyer.agencies.agreements, buyer.bookings.quotes
WORKER: worker.earnings.{statements,overtime,history} (if tax/CA wording locked)
PUBLIC: public.pricing.gst
SMS_WHATSAPP_OTP	TRAI DLT SMS + Meta WhatsApp + External Pen Test (DLT_TEMPLATE_APPROVAL, EXTERNAL_PEN_TEST_SIGN_OFF)	SMS_PROVIDER_API_KEY, SMS_SENDER_ID, WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_APP_SECRET, WHATSAPP_WEBHOOK_VERIFY_TOKEN, OTP_HMAC_SECRET	ADMIN: admin.adapters.webhooks, admin.adapters.messaging, admin.adapters.api-clients (plus partner aggregator pen-test)
EPFO_ESIC_TRRN	Legal Entity Incorporation + EPFO/ESIC Portals (PILOT_ENTITY_INCORPORATION_GATE)	EPFO_TRRN_API_KEY, EPFO_ESTABLISHMENT_CODE, ESIC_EMPLOYER_CODE, active corporate PF/ESIC registrations	ADMIN: admin.compliance.vendor-docs
AGENCY: agency.vault.pf-esic, agency.onboarding.go-live
EKYC + DPDP Legal	Licensed eKYC Provider + DPDP Grievance Legal Counsel (DPDP_LEGAL_SIGN_OFF, LEGAL_DPDP_PRIVACY_SIGN_OFF)	EKYC_PROVIDER_API_KEY, EKYC_PROVIDER_SECRET, SERVER_KYC_PEPPER, named DPDP Grievance Officer + signed Terms/Privacy Notice	ADMIN: admin.compliance.{grievance-log,retention}
AGENCY: agency.onboarding.{kyb,agreements,go-live}, agency.settings.privacy
PUBLIC: public.security.{architecture,dpdp,audit,disclosures,terms}
Native Field QA (te/hi/ta/kn)	Native Speaker & Device Sign-Off (STATUS: PENDING_NATIVE_QA_SIGN_OFF)	Verified native human sign-off on te, hi, ta, kn (ta/kn dictionaries UNVERIFIED_IN_ORIGIN_MAIN) + 375px banquet gate usability	Blocks transitioning VERIFIED (0/288 -> >0/288) on all localized worker/buyer/agency surfaces until docs/NATIVE_LOCALE_TE_HI_TA_KN_QA_MATRIX.md signs off.
Bucket (d): Intentional Static / Public Marketing & Zero-Persistence Informational Surfaces (24 STATIC_LOCAL Core)

Read-only editorial, educational, safety-rights, and marketing routes that intentionally require no backend state or database writes. Keep strictly static/lazy-split, Light Mode only, zero /dev or /admin links, and never inflate /login or entryJsGzBytes:

PUBLIC Static Marketing & Informational Guides (~21–24 destinations):

public.overview.{home,how-it-works,cities,roles,zero-fee}

public.hotels.{overview,qr-gate,reconciliation,chains}

public.agencies.{overview,csv,replacements,settlements}

public.workers.{overview,safety,appeals,privacy,guides}

public.pricing.{overview,enterprise,faq}

WORKER / AGENCY / BUYER Zero-Fee & Conduct Reference Guides (Static Informational Candidates):

worker.earnings.zero-fee (₹0 worker fee pledge charter), worker.appeals.rights, worker.safety.{guidelines,respect,training} (when rendered as static policy/safety cards rather than DB ack forms).

Rule for STATIC_LOCAL Promotion: May only move from STATIC_LOCAL to WIRED (never fake VERIFIED) as static informational routes if manifest.ts and UI explicitly reflect read-only informational scope and scripts/check-pending-blueprints.mjs parity is updated atomically. If legal review is required (e.g., public.security.terms, public.security.dpdp, public.security.disclosures, public.pricing.gst), those stay gated under Bucket (c) (LEGAL_DPDP_PRIVACY_SIGN_OFF / CA_SAC_TDS_SIGN_OFF).

3. Zero-Fake-WIRED & Zero-Fake-VERIFIED Promotion Criteria

Every destination promoted in Batches 14–15 MUST pass all criteria below — failing even one criterion keeps the destination in INTEGRATION_PENDING, STATIC_LOCAL, or NOT_AVAILABLE:

3.1 Strict WIRED Requirements (No Synthetic / Mock Fallbacks)

End-to-End Persistence: Clicking/navigating in ProductShellView.tsx mounts a real lazy panel (() => import(...)) backed by a mounted /api/v1/* route (9/9 MOUNTED_V1, zero 503 SLICE_NOT_MOUNTED, zero in-memory mock data or fake 200 fallbacks).

External-Gated Honesty: Destinations touching RAZORPAYX_DBT, GST_TALLY, SMS_WHATSAPP_OTP, EKYC, or EPFO_ESIC_TRRN MUST fail closed (503 PROVIDER_UNAVAILABLE) when credentials are missing/placeholder and display honest non-live sandbox banners when in sandbox/read-only mode (enforced by scripts/verify-release-readiness.mjs).

Manifest & Registry Parity: scripts/check-pending-blueprints.mjs (BP-01..BP-07) and v4HubUnifiedRegistry.ts precedence rules pass with zero duplicate/stale bindings and zero NOT_AVAILABLE items on the WORKER mobile bottom dock.

3.2 Strict VERIFIED (CTL-09) + C1–C7 PG16 Proof Requirements

No destination may set verificationStatus: 'VERIFIED' unless src/navigation/manifest.ts (isPassingVerificationEvidence) validates a cryptographic VerificationEvidence object (status: 'PASS', ref: 'sha256:<64-hex>', commitSha, UTC verifiedAt) backed by all C1–C7 live PostgreSQL 16 + E2E checks:

Control	Verification Gate (PG16 + Security + Financial Invariants)	Automated / Audit Proof Required
C1 — Restricted Runtime Role	Runtime pool executes inside withTenantTx under app_runtime with rolsuper = false and rolbypassrls = false (503 DB_ROLE_UNSAFE guard active; 60s TTL cache).	SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'app_runtime' both false; negative role test triggers 503 DB_ROLE_UNSAFE.
C2 — Forced RLS & Zero Leak	Every table in atithi_v14 & atithi_product_v1 has relrowsecurity = true AND relforcerowsecurity = true; cross-tenant read/write returns 404/empty (0 cross-tenant rows).	PG16 pg_class audit query + multi-tenant cross-read fuzz/contract test under app_runtime.
C3 — Structural Non-Destruction (0 CASCADE)	0 ON DELETE CASCADE foreign keys and 0 DROP ... CASCADE across all db/migrations/*.sql; app_runtime holds 0 DELETE/TRUNCATE grants on financial/audit tables.	Migration lint check + pg_constraint (confdeltype != 'c') + information_schema.role_table_grants check.
C4 — ₹0 Worker Fee & Direct DBT Only	workerFeePaise === 0 (CHECK (worker_fee_paise = 0)), channels restricted to `UPI	IMPS
C5 — Cross-Org Maker ≠ Checker & Auth/MFA	Terminal admin/finance/safety decisions (ADMIN step-up) enforce proposer_user_id != actor_user_id (403 SELF_APPROVAL_FORBIDDEN, DB check constraint), 5-min single-use X-MFA-Step-Up, __Host-ao_session cookie + strict Origin + CSRF + CAS row_version (409).	Live PG16 Maker==Checker rejection (403) + expired/replayed step-up rejection (403) + concurrent CAS race test (409).
C6 — Zero Raw PII / Formula Safety / k>=5	Zero raw Aadhaar, PAN, phone, email, OTP, token, or exact GPS in API payloads, logs (redactDeep), notes (containsTrustPiiOrExactGps), or CSVs (escapeFormulae: true); k>=5 band suppression (<5, 5-9, 10-14, 15+, UNKNOWN).	v4PrivacyPiiShield / v4CsvSafeExporter / attendanceCoverageApi M3 suppression tests.
C7 — Built-dist/ Chromium E2E + Budget	Built production dist/ tested in real headless Chromium (375x812 & 1280x800), 0 console/page/5xx errors, >=44px tap targets, 0 horizontal overflow, Light Mode only (0 dark:*), initialCssGzBytes <= 9,724 B.	Playwright built-dist/ E2E artifacts + node scripts/check-ui-rollout-gates.mjs (exit 0).
4. Prioritized Execution Order: Batch 14 & Batch 15
4.1 Batch 14 — High-Impact Operational Wiring & Integration Closure (Target: 19 IP + Core NA Ops)

Objective: Clear all non-vendor-blocked 19 INTEGRATION_PENDING and high-priority ADMIN/AGENCY/BUYER/WORKER Day-1 operational destinations without breaching the 9,724 B CSS ceiling.

Wave	Scope	Estimated Effort	Exact Target Deliverables & Invariant Guards
14.1 — IP -> WIRED Quick Wins (Bucket a)	Clear immediately wireable INTEGRATION_PENDING items backed by existing 001–033 tables	2–3 eng-days	Wire remaining UI tabs/props (ProductShellView.tsx, v4HubUnifiedRegistry.ts), patch waveIApi.ts counterparty AGENCY dispute visibility (keep agency.disputes.appeals 403/NOT_AVAILABLE), verify 0 novel Tailwind utilities.
14.2 — 032 Standby Callouts & Agency Live Dispatch	agency.standby.{callouts,confirmations}, agency.dispatch.no-show, admin.approvals.history, admin.access.audit-stream parity	3–4 eng-days	Add /api/v1/* handlers over existing 032_v4_08h2_standby_callouts.sql + pending-history GET in unifiedApprovalsApi.ts + security event logging in waveUApi.ts; full app_runtime PG16 contract tests.
14.3 — Worker Offline Queue & Shift Readiness	worker.scan.{offline-queue,receipts,fallback}, worker.shift.checklist, worker.account.{language,devices}, buyer.gate.checkouts, buyer.venues.zones	3–4 eng-days	IndexedDB scan queue synced to /api/v1/assignments/:id/clock (wipes deterministically on logout/session revoke), 375px mobile >=44px tap check, tel:112 + ₹0 fee shield preserved.
14.4 — Chromium Built-dist/ E2E & First VERIFIED Cohort	Promote Batch 14 + core Golden Path destinations from UNVERIFIED -> VERIFIED (CTL-09)	2–3 eng-days	Run live PG16 C1–C7 proofs + Playwright built-dist/ suite across all 4 roles (375px + 1280px), compute SHA-256 VerificationEvidence refs.
4.2 Batch 15 — Public Web (33), Deferred Analytics/Crew Depth (b), & Conditional Vendor Unlocks (c)

Objective: Promote safe static/public informational destinations (24 STATIC_LOCAL), remaining internal depth, and unlock vendor-gated screens only as signed legal/CA/vendor credentials land.

Wave	Scope	Estimated Effort	Exact Target Deliverables & Blocking Dependencies
15.1 — Static Marketing & Zero-Persistence Shell (24 SL)	public.overview.*, public.hotels.{overview,qr-gate,reconciliation,chains}, public.agencies.{overview,csv,replacements,settlements}, public.workers.*, public.pricing.{overview,enterprise,faq}	2–3 eng-days	Lazy-split public router (0 bloat to /login or entryJsGzBytes; reuse existing --ao-* & Tailwind classes to stay <= 9,724 B CSS); 0 /dev or /admin links; ₹0 worker fee pledge verbatim.
15.2 — Public Intake + Deferred Analytics/Crews (b)	public.hotels.demo, public.agencies.apply, public.access.{invite,support,status}, admin.reports.*, buyer.analytics.*, agency.crew.{availability,skills}, worker.schedule.availability	5–7 eng-days	Additive migrations (035–040 range — 0 CASCADE, FORCE RLS, app_runtime), IP/email-hash rate limiters, k>=5 analytics (AT TIME ZONE 'Asia/Kolkata'), isolated recharts chunk excluded from SW precache (<= 124,732 B).
15.3 — Legal / CA / External Rail Unlocks (c)	Conditional activation only (public.security.*, public.pricing.gst, admin.adapters.*, admin.finance.*, agency.settlements.*, agency.vault.{gst,pf-esic}, agency.onboarding.{kyb,bank,go-live})	External-driven (1–3 days integration per unlocked rail)	Strictly conditional on receiving signed DPDP_LEGAL_SIGN_OFF, PILOT_ENTITY_INCORPORATION_GATE, CA_SAC_TDS_SIGN_OFF, CA_ESCROW_RECONCILIATION_SIGN_OFF, DLT_TEMPLATE_APPROVAL, EXTERNAL_PEN_TEST_SIGN_OFF, and live non-placeholder env vars (v4ExternalProviderGate.ts).
5. Exact Test Gates & Verification Commands

Snapshot Distinction (75a6d31 vs origin/main 5e29188): GATE-A, GATE-B, and W161 gate labels/runners referenced from branch 75a6d31 do not exist in origin/main (5e29188) (UNVERIFIED_IN_ORIGIN_MAIN). The exact command matrix below pairs the 75a6d31 target gates with the verified executable commands present in this repository.

Gate	Target Branch (75a6d31) Scope	Verified Equivalent Command(s) on Disk (origin/main 5e29188)	Pass Criteria
GATE-A (Static, Hygiene, Manifest & Budget)	UNVERIFIED_IN_ORIGIN_MAIN — Manifest parity, blueprint hygiene, zero dark:*, CSS/JS bundle ratchet (<= 9,724 B CSS gz)	npm run lint && npm run build && node scripts/check-pending-blueprints.mjs && node scripts/verify-release-readiness.mjs && node scripts/check-ui-rollout-gates.mjs && node scripts/print-hub-truth.mjs	0 TS errors; initialCssGzBytes <= 9,724 B (never raise scripts/ui-rollout-baseline.json); 0 bg-white/text-slate-*/dark:*/min-h-[32|36|40px]; exact 288/288 parity.
GATE-B (Backend, Security & Live PG16 Contracts)	UNVERIFIED_IN_ORIGIN_MAIN — Full V4 security, app_runtime, FORCE RLS, ₹0 fee, webhooks & wave contracts	npm test && node scripts/run-all-v4-contract-tests.mjs (plus live PG16 suites with DATABASE_URL)	0 failures, 0 cancelled, 0 todos, 0 unallowlisted skips; valid summarySha256; C1–C6 invariants verified against PG16 16.16.
W161 (End-of-Batch Regression / Release Pack)	UNVERIFIED_IN_ORIGIN_MAIN — End-to-batch consolidated promotion & mobile/shell audit	node scripts/check-not-available-promotion-ready.mjs --strict-reconcile && npx vitest/node --test src/navigation/manifest.test.ts (plus W161 branch suite on 75a6d31)	exact288Reconciliation === true; WORKER dock 0 stubs; 0 fake WIRED or unbacked VERIFIED.
Chromium Built-dist/ E2E	Full UI journeys against production build (vite build + vite preview / Node server, not dev-only mocks)	npm run build && npm run test:e2e (e2e/smoke.spec.ts, e2e/mobile.spec.ts, e2e/stress.spec.ts)	375px mobile + 1280px desktop pass; >=44px tap targets; 0 horizontal overflow; @axe-core/playwright zero critical violations; 0 console/5xx errors.
Pre-Batch-14 Reconciliation Command (Run First on 75a6d31)
code
Bash
download
content_copy
expand_less
node scripts/print-hub-truth.mjs && node scripts/check-not-available-promotion-ready.mjs --strict-reconcile
6. Explicit Go / No-Go Release Constraints

NO-GO — Fake WIRED or Unbacked VERIFIED: Any PR promoting a stub without real PG16 + mounted API persistence (WIRED) or setting verificationStatus: 'VERIFIED' without CTL-09 SHA-256 VerificationEvidence (status: 'PASS') + live C1–C7 PG16 & Chromium built-dist/ proof is an automatic No-Go.

NO-GO — External Credential Bypass: Any live payment/DBT, GST filing, eKYC, or SMS/WhatsApp route that fails open (200) when credentials are absent/placeholder instead of returning 503 PROVIDER_UNAVAILABLE is a No-Go. Live money settlement stays blocked until RAZORPAY_NPCI_DBT_GATE and CA_ESCROW_RECONCILIATION_SIGN_OFF are formally signed.

NO-GO — CSS / Entry JS Ratchet Regression: Any Batch 14 or 15 UI change pushing initialCssGzBytes > 9,724 B (from 75a6d31's 8,889 B current baseline — 835 B total remaining budget) or modifying scripts/ui-rollout-baseline.json in CI is an automatic No-Go. Ban novel Tailwind utilities and inline <style>/arbitrary [...px] classes across new lazy panels.

NO-GO — Financial & Privacy Invariant Drift: Any violation of workerFeePaise === 0, direct bank DBT only (zero worker wallets), 0 ON DELETE CASCADE, app_runtime NOBYPASSRLS, FORCE RLS, Maker != Checker, or raw PII/exact GPS exposure is a P0 Stop-the-Line.

NO-GO — Unverified Non-English Locales: Native Telugu (te), Hindi (hi), Tamil (ta), and Kannada (kn) destinations MUST NOT claim VERIFIED until human native-QA sign-off (docs/NATIVE_LOCALE_TE_HI_TA_KN_QA_MATRIX.md) passes at 375px with zero clipping or ₹0-fee wording defects.
