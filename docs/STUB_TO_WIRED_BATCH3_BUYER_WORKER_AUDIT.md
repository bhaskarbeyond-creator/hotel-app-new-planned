> **⚠️ STALE BASELINE CAVEAT (origin/main `5e29188`):** Generated read-only from Google AI Studio `/apps/`, which reads stale `origin/main` (`5e29188`), NOT active integration branch `audit/v4-isolated-slices`. Verify exact paths, routes, and DB tables against `audit/v4-isolated-slices` before editing code. Target promotion state is `WIRED` (NEVER `VERIFIED`).

# Batch 3 Stub-to-Wired Destination Audit: BUYER & WORKER (`origin/main`)

> **IMPORTANT BRANCH CAVEAT:** This read-only audit inspects **`origin/main` (`5e29188`)**, **NOT** `audit/v4-isolated-slices` (`1f3e5a9`). Any features or manifest promotions landed solely on `audit/v4-isolated-slices` are absent from this snapshot. Zero app source files were modified, and no runtime execution was performed.

---

## 1. Executive Summary & Manifest Baseline

Source of truth: `src/navigation/manifest.ts` (`L254-434` for `BUYER`, `L619-743` for `WORKER`), `src/navigation/pendingPublicCopy.ts` (`L535-591` and `L652-694`), `src/views/ProductShellView.tsx`, `src/components/*.tsx`, `server/*Api.ts`, and `.env.example`.

| Surface | Total Destinations | `WIRED` (`API_READY`) | `INTEGRATION_PENDING` | `NOT_AVAILABLE` (`PLANNED_BACKEND`) | Pending Copy Split (`COMING_SOON` / `APPROVAL_REQUIRED`) |
|---|---:|---:|---:|---:|---|
| **BUYER** | 68 | 12 | **0** | **56** | 31 `COMING_SOON` / 25 `APPROVAL_REQUIRED` |
| **WORKER** | 48 | 6 | **0** | **42** | 36 `COMING_SOON` / 6 `APPROVAL_REQUIRED` |
| **Total Scope** | **116** | **18** | **0** | **98** | **67 `COMING_SOON` / 31 `APPROVAL_REQUIRED`** |

### Key Architectural Finding: Zero `INTEGRATION_PENDING` Entries in `manifest.ts`
- `src/navigation/manifest.ts` currently classifies **0** `BUYER` or `WORKER` destinations as `INTEGRATION_PENDING`. Every non-wired destination uses `planned(...)` (`capabilityStatus: 'PLANNED_BACKEND'`, `deliveryStatus: 'NOT_AVAILABLE'`) and renders `PendingDestinationBlueprint` (`src/components/PendingDestinationBlueprint.tsx`).
- Despite being marked `NOT_AVAILABLE`, **26 destinations (13 `BUYER` + 13 `WORKER`)** already have real PG16 backend endpoints and dedicated React UI panels/tabs on disk — they only lack standalone `navId` / `initialTab` routing or shell mounts in `ProductShellView.tsx` to promote to `INTEGRATION_PENDING -> WIRED`.

### Grouping Totals Across All 98 `NOT_AVAILABLE` Destinations

| Audit Group | BUYER (56) | WORKER (42) | Total (98) | Definition |
|---|---:|---:|---:|---|
| **(a) Ready for `INTEGRATION_PENDING -> WIRED`** | **13** | **13** | **26** | Existing PG16 API + dedicated React UI component/tab ready to alias/mount |
| **(b) Missing Depth** | **40** | **27** | **67** | Generic Wave C/H shells, `ADMIN`-only APIs, missing UI mount, or UI-only/client-local stubs |
| **(c) Strictly `EXTERNAL_CREDENTIAL_GATED`** | **3** | **2** | **5** | Hard-blocked on external vendor keys, webhooks, or statutory CA sign-off |

### Already `WIRED` Baseline (Excluded from `NOT_AVAILABLE` Scope)
- **BUYER (12):** `buyer.home.overview` (`hotel-command`), `buyer.bookings.list` (`bookings`), `buyer.bookings.create` (`create`), `buyer.bookings.calendar` (`schedule-calendar`), `buyer.gate.detail` (`detail`), `buyer.gate.live-muster` (`live-muster`), `buyer.gate.replacements` (`standby-replacements`), `buyer.approvals.ot` (`ot-corrections`), `buyer.venues.map` (`venue-onboarding`), `buyer.leads.overview` (`team-leads`), `buyer.invoices.overview` (`invoices-gst`), `buyer.disputes.overview` (`disputes`).
- **WORKER (6):** `worker.shift.current` (`my-shift`), `worker.scan.gate` (`scan-qr`), `worker.earnings.overview` (`earnings`), `worker.trust.overview` (`trust-kyc`), `worker.schedule.offers` (`standby-replacements`), `worker.schedule.upcoming` (`schedule-calendar`).

---

## 2. BUYER Surface Audit (56 `NOT_AVAILABLE` Destinations)

### Group (a) — BUYER Ready for `INTEGRATION_PENDING -> WIRED` (Existing API + UI) — 13 Destinations

| Destination ID | Manifest Ref | Existing Backend API | Existing UI Component / Mount | Exact Wiring Gap to `WIRED` |
|---|---|---|---|---|
| `buyer.home.today-shifts` | `src/navigation/manifest.ts:266` | `GET /api/v1/portals/buyer/banquets` (`B1`), `fill-status` (`B4`, `server/waveKApi.ts:325-326`), `GET /api/v1/venues/coverage` (`server/attendanceCoverageApi.ts`) | `PortalReadViewsPanel.tsx` (`buyer-banquets`, `buyer-fill`) + `BuyerMusterPanel.tsx` on `hotel-command` (`ProductShellView.tsx:3495-3516`) | Promote sub-destination `navId` / anchor into `hotel-command` with `lockedRole="BUYER"` tab selection |
| `buyer.bookings.quotes` | `src/navigation/manifest.ts:284` | `GET /api/v1/ops-views/buyer/event-quotes` (`B9`, `server/waveLApi.ts`), `GET /api/v1/quotes` (`server/standbyReplacementApi.ts:1028`), `GET/POST /api/v1/marketplace/quotes` (`server/waveCApi.ts:637,773`) | `OpsViewsPanel.tsx` (`event-quotes` tab `B9`, mounted on `invoices-gst` at `ProductShellView.tsx:3565`) | Give `OpsViewsPanel` (`allowedTabs={['event-quotes']}`) a standalone `event-quotes` `navId` under Bookings |
| `buyer.approvals.pending-reports` | `src/navigation/manifest.ts:311` | `GET/POST /api/v1/pilot-ops/shift-closes` (`server/waveBApi.ts:587-623`) + `POST /api/v1/bookings/:id/reports/:reportId/review` (`server/productApi.ts`) | `BuyerMusterPanel.tsx` (`createFinanceShiftClose` / `listFinanceShiftCloses`, `L36-37`) + booking `detail` review controls | Expose a dedicated `BUYER` shift-close / report-review `navId` (currently ADMIN `approvals` sub-tab `L3353` is `ADMIN`-only) |
| `buyer.approvals.headcount-edits` | `src/navigation/manifest.ts:314` | `GET/POST /api/v1/core-ops/corrections` (`B8`, `server/wavePApi.ts:907+`, `HEADCOUNT`) + `GET /api/v1/approvals/queue` (`server/unifiedApprovalsApi.ts:17`) | `CoreOpsPanel.tsx` (`corrections` tab, `L74, 121-125`), mounted on `ot-corrections` (`ProductShellView.tsx:3518`) | Add `initialTab="corrections"` prop on `CoreOpsPanel` and wire `headcount-edits` `navId` |
| `buyer.venues.zones` | `src/navigation/manifest.ts:326` | `GET/POST /api/v1/onboarding/venues`, `PATCH /api/v1/onboarding/venues/:id` (`B-01`, `server/waveOApi.ts:808-981`) | `OnboardingOpsPanel.tsx` (`buyer-venues` tab `B-01`, `L58`), mounted on `venue-onboarding` (`ProductShellView.tsx:3557`) | Add `initialTab="buyer-venues"` routing from `manifest.ts` to `OnboardingOpsPanel` |
| `buyer.invoices.credit-notes` | `src/navigation/manifest.ts:358` | `GET /api/v1/commercial/notes` (`CN | DN`, `server/waveEApi.ts:780+`, `BUYER` read-only) | `CommercialOpsPanel.tsx` (`notes` tab `L54`), mounted on `invoices-gst` (`ProductShellView.tsx:3564`) | Add `initialTab="notes"` prop on `CommercialOpsPanel` and wire `navId` |
| `buyer.disputes.new-case` | `src/navigation/manifest.ts:370` | `POST /api/v1/disputes/cases` (`server/waveIApi.ts`, `BUYER`/`AGENCY`/`ADMIN`) | `DisputesOpsPanel.tsx` (`cases` create form, enabled `!isWorker` at `L88`), mounted on `disputes` (`ProductShellView.tsx:3452`) | Expose deep-link `navId` / focus state to open dispute form directly |
| `buyer.disputes.outcomes` | `src/navigation/manifest.ts:372` | `GET /api/v1/disputes/cases?status=CLOSED` + `GET /api/v1/disputes/split` (`55/45`, `server/waveIApi.ts:75,495`) | `DisputesOpsPanel.tsx` (`cases` + `split` tabs + `MakerCheckerDiffCard`), mounted on `disputes` (`ProductShellView.tsx:3452`) | Add `initialTab="split"` / closed-outcomes filter routing in `DisputesOpsPanel` |
| `buyer.disputes.appeals` | `src/navigation/manifest.ts:373` | `PATCH /api/v1/disputes/cases/:id` + `GET /api/v1/disputes/cases/:id/events` (`EVIDENCE_ATTACHED`, `server/waveIApi.ts`) | `DisputesOpsPanel.tsx` (55/45 case detail & add-evidence-note flow), mounted on `disputes` (`ProductShellView.tsx:3452`) | Wire `dispute-appeals` sub-route directly into `DisputesOpsPanel` evidence panel |
| `buyer.agencies.scorecards` | `src/navigation/manifest.ts:399` | `GET /api/v1/portals/buyer/agency-reliability` (`B11`, `server/waveKApi.ts:547+`) | `PortalReadViewsPanel.tsx` (`buyer-reliability` tab `B11`, `L70`), mounted on `hotel-command` (`ProductShellView.tsx:3512`) | Wire standalone `navId` to `PortalReadViewsPanel` with `initialTab="buyer-reliability"` *(note `APPROVAL_REQUIRED` governance copy in `pendingPublicCopy.ts:577`)* |
| `buyer.settings.profile` | `src/navigation/manifest.ts:426` | `GET/PUT /api/v1/onboarding/profile` (`B-00` & `B-04`, `server/waveOApi.ts:470-660`, masked `taxRefMasked`) | `OnboardingOpsPanel.tsx` (`buyer-profile` & `buyer-billing` tabs, `L57,59`), mounted on `venue-onboarding` (`ProductShellView.tsx:3557`) | Wire `property-profile` `navId` to `OnboardingOpsPanel`; *full legal GSTIN verification remains CA-gated* |
| `buyer.settings.team` | `src/navigation/manifest.ts:427` | `GET/POST/PATCH /api/v1/core-ops/buyer-delegations` (`B-03`, `server/wavePApi.ts:1372-1495`, `BUYER`/`ADMIN`) | `CoreOpsPanel.tsx` (`buyer-delegations` tab `L76`), mounted on `ot-corrections` (`ProductShellView.tsx:3518`) | Add `initialTab="buyer-delegations"` routing for Property Settings -> Team Access |
| `buyer.settings.sessions` | `src/navigation/manifest.ts:431` | `GET /api/v1/auth/sessions`, `POST .../revoke-others`, `POST .../:ref/revoke` (`server/productApi.ts:3424-3480+`) | `ActiveSessionsPanel.tsx`, already mounted globally in topbar drawer (`ProductShellView.tsx:4819`) | Promote drawer panel to standalone `active-sessions` sidebar `navId` for `BUYER` (currently `ADMIN`-only at `ProductShellView.tsx:3153`) |

---

### Group (b) — BUYER Missing Depth (Generic Shells, `ADMIN`-Only APIs, UI-Only/Local Stubs, or Missing Backend) — 40 Destinations

#### b.1 Client-Local / UI-Only Stubs (1)
- **`buyer.gate.supervisor-pad`** (`manifest.ts:298`): `src/components/SupervisorSignOffPad.tsx` is already mounted inline on booking `detail` (`ProductShellView.tsx:4063-4097`) and computes a client-side SHA-256 hex for `DRAWN_CANVAS` / `TYPED_ATTESTATION`, **but** `onCapture` (`L4090-4093`) stores `lastSignOff` strictly in React local state (`'Captured locally (SHA-256 computed)'`) with zero PG16 persistence endpoint.

#### b.2 Generic Wave H / Wave C Shells Unmounted or Lacking Domain Depth (3)
- **`buyer.bookings.templates`** (`manifest.ts:282`): `server/opsEngineConfig.ts:70-77` defines `repeat-event-templates` (`B12`, `BUYER` + `ADMIN`), **but** `OpsEnginePanel.tsx` is a generic raw-JSON metadata CRUD shell (`OpsEnginePanel.tsx:64,90`), mounted only for `ADMIN` (`ProductShellView.tsx:3466`), with no staffing-mix-to-booking clone workflow.
- **`buyer.venues.walkthrough`** (`manifest.ts:328`): `server/opsEngineConfig.ts:124-131` defines `buyer-walkthrough-checklist` (`B-05`, `BUYER` + `ADMIN`), **but** `OpsEnginePanel.tsx` is unmounted for `BUYER` and lacks structured venue safety walkthrough steps.
- **`buyer.compliance.records`** (`manifest.ts:412`): `GET /api/v1/marketplace/compliance-docs` (`server/waveCApi.ts:885-989`) permits `BUYER` read access, **but** `MarketplaceOpsPanel.tsx` (generic Wave C multi-role shell) is unmounted for `BUYER` (`ProductShellView.tsx:3458,3584`) and returns tenant-wide docs rather than shift-deployed compliance packs.

#### b.3 Partial Backend Exists, `BUYER` UI Unmounted or Missing Key Workflow (7)
- **`buyer.home.alerts`** (`manifest.ts:267`): `GET /api/v1/day-one/notifications` (`server/waveQApi.ts:5`) and `GET /api/v1/pilot-ops/shift-alerts` (`server/pilotOpsApi.ts:1063`) exist, **but** `DayOneOpsPanel.tsx` is unmounted for `BUYER` and lacks automated shortfall/sign-off reminder rules.
- **`buyer.home.contacts`** (`manifest.ts:270`): `buyer-delegations` (`server/wavePApi.ts:1372`) stores permission labels only, not shift-bound duty manager contact schedules or masked escalation bridges.
- **`buyer.approvals.history`** (`manifest.ts:315`): `GET /api/v1/approvals/decisions` (`server/unifiedApprovalsApi.ts:6,17`) supports `BUYER`, **but** the `approvals` view is locked to `user.role === 'ADMIN'` at `ProductShellView.tsx:3303` with no `BUYER` decision-history UI component mounted.
- **`buyer.leads.feedback`** (`manifest.ts:343`): `GET/POST /api/v1/day-one/ratings` (`server/waveQApi.ts:7`) + `DayOneOpsPanel.tsx` (`ratings` tab, `L59`) support `BUYER`, **but** `DayOneOpsPanel` is unmounted on the `BUYER` shell and lacks multi-criteria hospitality quality rubrics.
- **`buyer.leads.incidents`** (`manifest.ts:344`): `GET/POST /api/v1/trust/incidents` (`server/waveDApi.ts:911-1060`) and `team_lead_attestations` (`INCIDENT`, `waveXApi.ts:63`) exist on the backend, **but** `WorkerTrustPanel` (`incidents` tab) is unmounted for `BUYER` and read-only.
- **`buyer.compliance.incidents`** (`manifest.ts:416`): Same backend gap as `buyer.leads.incidents` — `/api/v1/trust/incidents` allows `BUYER`, but no `BUYER` HSE Incident Register create/follow-up UI is mounted in `ProductShellView.tsx`.
- **`buyer.disputes.sla-status`** (`manifest.ts:371`): `server/waveIApi.ts:41` records a 72-hour SLA deadline, **but** `DisputesOpsPanel.tsx` lacks SLA countdown timers, breach filters, or turnaround analytics.

#### b.4 `ADMIN`-Only Backend API Blocking `BUYER` Self-Service (7)
- **`buyer.invoices.fy-schedule`** (`manifest.ts:355`): `/api/v1/finance-reports/monthly-gst` (`server/waveJApi.ts:9`) is strictly `ADMIN`-only (`403` for `BUYER`); `CommercialOpsPanel.tsx` lists individual invoices without monthly FY spend aggregation.
- **`buyer.analytics.spend`** (`manifest.ts:384`): Financial aggregations in `server/waveJApi.ts` (`FinanceReportsPanel.tsx`) are `ADMIN`-only; zero buyer budget-vs-actual spend endpoint exists.
- **`buyer.analytics.role-mix`** (`manifest.ts:385`): `attendanceCoverageApi.ts` only computes per-booking role headcount, not historical multi-event role-hours analytics.
- **`buyer.analytics.overtime`** (`manifest.ts:386`): `GET /api/v1/core-ops/overtime` (`wavePApi.ts:663`) returns flat records without avoidable-OT trend aggregation.
- **`buyer.analytics.fill-speed`** (`manifest.ts:387`): `B4` `fill-status` (`waveKApi.ts`) reports current open/filled counts only, no lead-time fill-speed trends.
- **`buyer.analytics.exports`** (`manifest.ts:388`): Formula-safe `GET /api/v1/day-one/accounting-export/invoices` (`server/waveQApi.ts:8`, `DayOneOpsPanel.tsx:60`) is strictly `ADMIN`-only (`403` for `BUYER`).
- **`buyer.settings.integrations`** (`manifest.ts:430`): No ERP/PMS reference mapping fields on `bookings` or `onboarding_profiles`, and Tally CSV export (`waveQApi.ts:8`) is `ADMIN`-only.

#### b.5 Zero Dedicated Backend Schema / Feature Logic Implemented (22)
- **`buyer.home.quick-rebook`** (`manifest.ts:268`): No 1-click clone-booking endpoint from prior shifts.
- **`buyer.home.shift-feed`** (`manifest.ts:269`): No chronological shift + gate event activity stream for `BUYER` (`marketplace_audit_log` at `waveCApi.ts:1693` is `ADMIN`-only).
- **`buyer.bookings.drafts`** (`manifest.ts:283`): `POST /api/v1/core-ops/bookings` (`wavePApi.ts:630`) inserts directly as `OPEN`; no `DRAFT` booking state or resume flow exists.
- **`buyer.gate.checkouts`** (`manifest.ts:297`): No dedicated per-worker checkout verification & sign-out overtime queue endpoint (only aggregate counts in `BuyerMusterPanel.tsx`).
- **`buyer.gate.uniform-check`** (`manifest.ts:300`): Zero uniform/hygiene readiness checklist schema or UI.
- **`buyer.approvals.early-release`** (`manifest.ts:312`): No early-checkout release authorization or proration workflow.
- **`buyer.approvals.break-rules`** (`manifest.ts:313`): Only an advisory `breakMinutes` input exists on `/core-ops/overtime` (`CoreOpsPanel.tsx:118`); no meal-break exception rules engine.
- **`buyer.venues.check-in-rules`** (`manifest.ts:327`): `venue_geofence_configs` (`waveOApi.ts:837`) stores `venue_label`, `zone_code`, `radius_meters` only — no parking/gate/dress arrival instructions.
- **`buyer.venues.multi-property`** (`manifest.ts:329`): `wavePApi.ts:617-624` hard-locks non-`ADMIN` buyers to one `users.property_id` (`403 PROPERTY_MISMATCH`); `waveRApi.ts` `A3` switches role contexts, not hotel properties.
- **`buyer.venues.assets`** (`manifest.ts:330`): No temporary physical access badge / pass protocol tables or UI.
- **`buyer.leads.preferred`** (`manifest.ts:341`): `waveXApi.ts` uses algorithmic Model 4 nomination + veto, not a buyer-curated preferred captains list.
- **`buyer.leads.briefing-notes`** (`manifest.ts:342`): `team_lead_attestations` (`waveXApi.ts:60-65`) are post/mid-shift witness notes, not pre-event VIP/dietary service briefings.
- **`buyer.invoices.purchase-orders`** (`manifest.ts:357`): No PO number or banquet cost-centre tables/fields in `bookings` or `gst_invoices`.
- **`buyer.disputes.patterns`** (`manifest.ts:374`): No recurring dispute root-cause aggregation endpoint or chart.
- **`buyer.agencies.directory`** (`manifest.ts:398`): No buyer-browsable approved agency partner directory with onboarding/city status.
- **`buyer.agencies.preferences`** (`manifest.ts:400`): No event-category partner routing ranking table or UI.
- **`buyer.agencies.agreements`** (`manifest.ts:401`): Only per-shift `shift_quotes` exist (`waveCApi.ts`), no multi-month rate-sheet agreements.
- **`buyer.agencies.restrictions`** (`manifest.ts:402`): No documented partner quality hold / blocklist workflow.
- **`buyer.compliance.safety`** (`manifest.ts:413`): No venue safety protocol completion tracker for buyers (`posh_acknowledgements` in `waveDApi.ts` is worker-only).
- **`buyer.compliance.muster-archive`** (`manifest.ts:414`): `/api/v1/venues/coverage` caps queries at `MAX_COVERAGE_RANGE_MS = 31 days` (`attendanceCoverageApi.ts:36`); no long-term immutable audit muster archive export exists.
- **`buyer.compliance.dpdp`** (`manifest.ts:415`): `DpdpConsentPanel` is mounted for `ADMIN` and `WORKER` only (`ProductShellView.tsx:3457,3683`); no property-level privacy consent summary exists for `BUYER`.
- **`buyer.settings.approvals`** (`manifest.ts:428`): `buyer-delegations` (`wavePApi.ts:1372`) assigns capability scopes only, with zero rupee/headcount approval threshold limits.

---

### Group (c) — BUYER Strictly `EXTERNAL_CREDENTIAL_GATED` — 3 Destinations

| Destination ID | Manifest Ref | Repo Gate / Evidence | Missing External Vendors, Sign-Offs & Exact `process.env.*` Vars |
|---|---|---|---|
| `buyer.invoices.gst-downloads` | `src/navigation/manifest.ts:356` | `server/invoicePdf.ts:7-8,17,56` (`caApproved: true` gate + `DRAFT_TAX_BANNER`); `server/waveLApi.ts:37` (`EXTERNAL_GATES_PENDING: CA_LEGAL_OPINION`); `server/waveJApi.ts:34-35`; no `BUYER` PDF download HTTP endpoint exposed in `waveEApi.ts` | **CA Tax & Legal Sign-Off:** Rule 46 invoice numbering approval, GST 18% / SAC classification confirmation, supplier GSTIN & registered address configuration (`caApproved`, `supplierGstin`, `supplierAddress` inputs to `invoicePdf.ts`) |
| `buyer.invoices.payment-status` | `src/navigation/manifest.ts:359` | `server/razorpayPayments.ts:5-16`, `server/index.ts:434-444`, `server/waveSApi.ts:518` (`liveSettlementEnabled: false`), `server/waveJApi.ts:37` | **Razorpay Live Merchant KYC & Bank Recon:** `PAYMENT_PROVIDER=RAZORPAY_LIVE`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_PAYMENTS_WEBHOOK_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_WEBHOOK_TENANT_ID`, `RAZORPAY_WEBHOOK_TENANT_MAP` (`.env.example:30-39`) |
| `buyer.settings.notifications` | `src/navigation/manifest.ts:429` | `server/whatsappClient.ts:5`, `server/index.ts:416-432`, `server/waveFApi.ts:14` (`NO live WhatsApp dispatch`), `server/waveLApi.ts:39-40` (`WHATSAPP_COEXISTENCE`, `TRAI_DLT`) | **Meta WhatsApp Cloud API + TRAI DLT + SMS/SMTP:** `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_API_VERSION`, `WHATSAPP_APP_SECRET`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_WABA_ID`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN`, `WHATSAPP_SANDBOX_MODE=false`, `WHATSAPP_PRODUCTION_ENABLED=true`, `WHATSAPP_SANDBOX_ALLOWLIST` (`.env.example:46-55`) |

---

## 3. WORKER Surface Audit (42 `NOT_AVAILABLE` Destinations)

### Group (a) — WORKER Ready for `INTEGRATION_PENDING -> WIRED` (Existing API + UI) — 13 Destinations

| Destination ID | Manifest Ref | Existing Backend API | Existing UI Component / Mount | Exact Wiring Gap to `WIRED` |
|---|---|---|---|---|
| `worker.earnings.zero-fee` | `src/navigation/manifest.ts:663` | `GET /api/v1/portals/worker/earnings-summary` (`W-08`, `server/waveKApi.ts:899-935`), `GET /api/wave-s/worker/payout-tracker` (`W-06`), `GET /api/v1/trust/payout-status` (`waveDApi.ts:577`) | `ZeroFeeTrustShield` + `worker-earnings-zero-fee-banner` (`ProductShellView.tsx:3617-3629`), `FinalSixOpsPanel.tsx` (`W-06`), `WorkerTrustPanel.tsx` (`payout`) | Add direct `zero-fee` anchor/sub-destination in `manifest.ts` + optionally mount `PortalReadViewsPanel` `W-08` |
| `worker.trust.badges` | `src/navigation/manifest.ts:676` | `GET /api/v1/trust/passport` (`server/waveDApi.ts:511-576`, `WORKER`-only — returns `verifiedShiftsCount`, `trustTier`, `reliabilityBand`) | `WorkerTrustPanel.tsx` (`passport` tab, `L45,69`), mounted on `trust-kyc` (`ProductShellView.tsx:3681`) | Wire `trust-badges` `navId` / `initialTab="passport"` on `WorkerTrustPanel` |
| `worker.trust.conduct` | `src/navigation/manifest.ts:677` | `GET/POST /api/v1/trust/posh-ack` + `GET /api/v1/trust/passport` (`server/waveDApi.ts`) | `WorkerTrustPanel.tsx` (`posh` tab with `SignaturePad` SHA-256 hash), mounted on `trust-kyc` (`ProductShellView.tsx:3681`) | Wire `trust-conduct` `navId` / `initialTab="posh"` on `WorkerTrustPanel` |
| `worker.trust.consent` | `src/navigation/manifest.ts:678` | `GET/POST /api/v1/pilot-ops/dpdp-consents` (`server/pilotOpsApi.ts`, append-only `CONSENT | WITHDRAW`) | `DpdpConsentPanel.tsx`, already mounted on `trust-kyc` (`ProductShellView.tsx:3683`) | Promote `dpdp-consent` sub-route / anchor in `manifest.ts` |
| `worker.trust.documents` | `src/navigation/manifest.ts:679` | `GET/POST /api/v1/pilot-ops/worker-kyc` (`server/pilotOpsApi.ts`, masked last-4 pass/fail only) | `WorkerKycPanel.tsx` (`W-05`), already mounted on `trust-kyc` (`ProductShellView.tsx:3680`) | Promote `worker-kyc` anchor/tab in `manifest.ts` *(external DigiLocker/CKYC API would be separate gate)* |
| `worker.trust.support` | `src/navigation/manifest.ts:680` | `GET/POST /api/v1/trust/grievances` (`server/waveDApi.ts:680-791`, `WORKER`-scoped) | `WorkerTrustPanel.tsx` (`grievances` tab `L482-552`), mounted on `trust-kyc` (`ProductShellView.tsx:3681`) | Wire `initialTab="grievances"` to `WorkerTrustPanel` *(in-app grievance ticket desk works; live telephony/WA desk does not)* |
| `worker.schedule.past` | `src/navigation/manifest.ts:693` | `GET /api/v1/portals/worker/shifts` (`W-01`, `server/waveKApi.ts:765-841`, keyset paginated shift history) | `PortalReadViewsPanel.tsx` (`worker-shifts` tab + `lockedRole="WORKER"`, `L52,77,517-539`) | **Mount** `<PortalReadViewsPanel lockedRole="WORKER" />` in `ProductShellView.tsx` for `WORKER` and wire `past-shifts` `navId` |
| `worker.appeals.submit` | `src/navigation/manifest.ts:705` | `POST /api/v1/disputes/appeals` (`server/waveIApi.ts:998+`, `WORKER`) | `DisputesOpsPanel.tsx` (`appeals` tab auto-locked for `WORKER` at `L89-95`) | **Mount** `<DisputesOpsPanel />` in `ProductShellView.tsx` for `WORKER` (`appeals` `navId`) *(note `APPROVAL_REQUIRED` tag in `pendingPublicCopy.ts:677`)* |
| `worker.appeals.open` | `src/navigation/manifest.ts:706` | `GET /api/v1/disputes/appeals` (`server/waveIApi.ts:931-980`, `SUBMITTED | UNDER_REVIEW`) | `DisputesOpsPanel.tsx` (`appeals` tab `DataTableShell`) | Same `WORKER` `DisputesOpsPanel` mount + status filter |
| `worker.appeals.resolved` | `src/navigation/manifest.ts:707` | `GET /api/v1/disputes/appeals` (`server/waveIApi.ts:931-980`, `UPHELD | DISMISSED`) | `DisputesOpsPanel.tsx` (`appeals` tab outcome columns) | Same `WORKER` `DisputesOpsPanel` mount + closed-status filter |
| `worker.safety.report` | `src/navigation/manifest.ts:720` | `POST /api/v1/trust/grievances` (`SAFETY`), `POST /api/v1/trust/sos`, `POST /api/v1/trust/incidents` (`server/waveDApi.ts:741,991`), `POST /api/v1/pilot-ops/shift-alerts` (`SOS_SWAP`) | `WorkerTrustPanel.tsx` (`grievances` & `sos` forms on `trust-kyc`, `ProductShellView.tsx:3681`) + `WorkerMyShiftPanel.tsx` SOS drawer (`my-shift`) | Wire `safety-report` `navId` to `WorkerTrustPanel` (`initialTab="sos"`/`"grievances"`); *note `incidents` tab `L554` is read-only table pending a create form* |
| `worker.safety.respect` | `src/navigation/manifest.ts:723` | `GET/POST /api/v1/trust/posh-ack` (`server/waveDApi.ts`) | `WorkerTrustPanel.tsx` (`posh` tab `'PoSH Ack'`, mounted on `trust-kyc` at `ProductShellView.tsx:3681`) | Wire `dignity-charter` / `posh` `navId` to `WorkerTrustPanel` `posh` tab |
| `worker.account.devices` | `src/navigation/manifest.ts:739` | `GET /api/v1/auth/sessions`, `POST .../revoke-others`, `POST .../:ref/revoke` (`server/productApi.ts:3424+`) | `ActiveSessionsPanel.tsx`, already mounted globally in topbar drawer (`ProductShellView.tsx:4819`) | Promote drawer panel to standalone `active-sessions` `navId` for `WORKER` |

---

### Group (b) — WORKER Missing Depth (UI-Only/Client-Local Stubs, Role Blocks, or Partial/Unmounted Views) — 27 Destinations

#### b.1 UI-Only / Client-Local / Static Content Only (9)
- **`worker.shift.reporting`** (`manifest.ts:631`): `WorkerMyShiftPanel.tsx:38,40,62,64` renders prop/default strings (`reportingTime`, `dressCode`), and `W-02` (`waveKApi.ts:886`) returns static `'Coarse venue briefing only'`. No persisted reporting-gate or uniform checklist API exists.
- **`worker.shift.checklist`** (`manifest.ts:633`): Pure UI concept; zero persisted pre-shift safety/arrival checklist table or API.
- **`worker.shift.break-timer`** (`manifest.ts:634`): Pure UI concept; no break start/end timestamp table or route exists in `attendance_events`.
- **`worker.shift.summary`** (`manifest.ts:635`): **UI-only props** in `WorkerMyShiftPanel.tsx` / unmounted `PortalReadViewsPanel.tsx` (`W-02`). Zero dedicated post-shift verified attendance confirmation receipt endpoint (`W-08` returns lifetime aggregate counts only at `waveKApi.ts:899-935`).
- **`worker.scan.offline-queue`** (`manifest.ts:646`): Client IndexedDB `defaultOfflineActionQueue` (`ProductShellView.tsx:2897`) + `WorkerMyShiftPanel.tsx:46` `pendingOfflineCount` badge only. `GET /api/wave-r/offline-queue-status` (`waveRApi.ts:8`, `ShellAuthOpsPanel.tsx` `X-04`) returns static policy constants and is unmounted for `WORKER`; no interactive retry-queue inspection UI exists on worker shell.
- **`worker.scan.tips`** (`manifest.ts:650`): Static guidance copy only; no backend dependency or dedicated interactive guide.
- **`worker.schedule.reminders`** (`manifest.ts:694`): **UI-only concept**; zero pre-shift reminder preference table or route exists across `db/migrations/` or `server/*Api.ts`.
- **`worker.appeals.rights`** (`manifest.ts:710`): Static fairness policy copy via `PendingDestinationBlueprint.tsx` only.
- **`worker.account.help`** (`manifest.ts:740`): `ProductShellView.tsx:3685-3711` renders `<details data-testid="worker-account-help-roadmap">` listing upcoming planned features; no searchable FAQ knowledge base or interactive help workflow exists.

#### b.2 Partial Backend or Role Permission Block Requiring Additional Endpoint / Depth (18)
- **`worker.shift.captain`** (`manifest.ts:632`): `TeamLeadOpsPanel.tsx` (`trust-kyc`, `ProductShellView.tsx:3682`) lists masked `workerAlias` via `GET /api/wave-x/team-leads`, and `WorkerMyShiftPanel.tsx:39` has an unpopulated `supervisorContact` prop; no masked captain contact escalation relay exists.
- **`worker.scan.receipts`** (`manifest.ts:647`): Check-in/out writes `attendance_events`, but no standalone cryptographic scan-receipt list endpoint or UI view exists.
- **`worker.scan.fallback`** (`manifest.ts:648`): `QrCameraScannerPanel.tsx:51` allows pasting a signed token manually, and `team_lead_attestations` (`CHECK_IN_WITNESS`) is strictly advisory (never writes `attendance_events` per `waveXApi.ts:19-20`); no worker-initiated manual captain verification request flow exists.
- **`worker.scan.history`** (`manifest.ts:649`): No paginated `WORKER` scan history endpoint (`GET /api/v1/attendance/history`) or table exists.
- **`worker.earnings.statements`** (`manifest.ts:661`): `GET /api/wave-s/worker/payout-tracker` (`W-06`, `waveSApi.ts:432`) lists coarse payout tracker rows (`grossAmountPaise`, `bonusPaise`, `status`), not itemized per-shift hours/rate/OT pay statements (`waveKApi.ts:34-35`).
- **`worker.earnings.overtime`** (`manifest.ts:662`): `GET /api/v1/core-ops/overtime` (`server/wavePApi.ts:664-667`) strictly rejects `WORKER` with `403 FORBIDDEN`; workers cannot read approved OT hours.
- **`worker.earnings.history`** (`manifest.ts:665`): `ScheduleCalendarPanel` + `W-08` lifetime counts exist, but no monthly completed-shift earnings calendar aggregator exists.
- **`worker.schedule.availability`** (`manifest.ts:692`): Only `GET/POST /api/wave-x/opt-in` (`leadOptIn` boolean, `waveXApi.ts:4-5`) exists; no worker day/window/zone availability preferences API exists.
- **`worker.schedule.cancellation`** (`manifest.ts:695`): `standbyReplacementApi.ts` supports swap consent, not worker shift-cancellation notice submission or SLA display.
- **`worker.appeals.evidence`** (`manifest.ts:708`): `PATCH /api/v1/disputes/appeals/:id` (`server/waveIApi.ts:1058`) is strictly `ADMIN`-only (`403` for `WORKER`), preventing workers from attaching follow-up evidence notes to open appeals.
- **`worker.appeals.sla`** (`manifest.ts:709`): No appeal SLA milestone timeline tracker exists in `waveIApi.ts` or `DisputesOpsPanel.tsx`.
- **`worker.safety.emergency`** (`manifest.ts:721`): `POST /api/v1/trust/sos` (`waveDApi.ts`) logs an SOS trigger, but no per-venue security contact directory or live escalation bridge exists.
- **`worker.safety.guidelines`** (`manifest.ts:722`): No persisted venue safety rule records per property.
- **`worker.safety.check-in`** (`manifest.ts:724`): No post-shift "Safe Arrival Home" check-in endpoint or UI (`attendance_events` ends at shift `CHECK_OUT`).
- **`worker.safety.training`** (`manifest.ts:725`): No mobile safety refresher / quiz completion schema or API.
- **`worker.account.language`** (`manifest.ts:735`): `GET/PUT /api/v1/onboarding/locale` (`waveOApi.ts:1159-1242`) and `waveFApi.ts:58` only accept `['en', 'te', 'hi']` — missing Tamil (`ta`) and Kannada (`kn`) — and `OnboardingOpsPanel` (`W-00`) is not mounted for `WORKER` (`LanguageSelectorPill` at `ProductShellView.tsx:3652` updates client state/i18n only).
- **`worker.account.profile`** (`manifest.ts:736`): `GET /api/v1/onboarding/profile` (`waveOApi.ts:471`) strictly rejects `WORKER` with `403 FORBIDDEN`; `GET /api/v1/trust/passport` is read-only derived metrics with no editable display name, preferred roles, or operating city fields.
- **`worker.account.data-copy`** (`manifest.ts:738`): `POST /api/v1/governance/dpdp-requests` (`waveFApi.ts:566`) and `GET /api/wave-s/dpdp/requests/:id/export-bundle` (`waveSApi.ts:1061-1134`) allow caller-scoped requests, **but** neither `GovernanceOpsPanel` nor `FinalSixOpsPanel` (`L2`) is mounted for `WORKER`, and `export-bundle` returns scrubbed table record counts with `automatedExportPending: true` (`waveSApi.ts:1130`) rather than a readable work-records summary.

---

### Group (c) — WORKER Strictly `EXTERNAL_CREDENTIAL_GATED` — 2 Destinations

| Destination ID | Manifest Ref | Repo Gate / Evidence | Missing External Vendors, Sign-Offs & Exact `process.env.*` Vars |
|---|---|---|---|
| `worker.earnings.status` | `src/navigation/manifest.ts:664` | `server/payoutWorker.ts:51-79` (`RazorpayXSandboxAdapter` fail-closed `isDispatchEnabled() => false`); `server/waveSApi.ts:518` (`liveSettlementEnabled: false`); `server/waveKApi.ts:34-35` (`'Disbursement amounts & FY TDS threshold tracking pending live RazorpayX/CA'`); `server/waveJApi.ts:37`; `server/waveLApi.ts:37-38` | **RazorpayX Live DBT + Bank/UPI Penny-Drop KYC + CA Sign-Off:** `RAZORPAYX_KEY_ID`, `RAZORPAYX_KEY_SECRET`, `RAZORPAYX_ACCOUNT_NUMBER` (`.env.example:41-44`), penny-drop beneficiary verification, plus `CA_LEGAL_OPINION` (`₹0` worker fee / zero wallet / §393 TDS threshold compliance). *Note: PG16 sandbox tracker `W-06` is already live via `earnings`.* |
| `worker.account.notifications` | `src/navigation/manifest.ts:737` | `server/whatsappClient.ts:5`, `server/index.ts:416-432`, `server/waveFApi.ts:14` (`NO live WhatsApp dispatch`), `server/waveRApi.ts:112-117,677` (`sandboxMode: true` OTP), `server/waveLApi.ts:39-40` (`WHATSAPP_COEXISTENCE`, `TRAI_DLT`) | **Meta WhatsApp Cloud API + TRAI DLT + SMS/Push Gateway:** `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_API_VERSION`, `WHATSAPP_APP_SECRET`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_WABA_ID`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN`, `WHATSAPP_SANDBOX_MODE=false`, `WHATSAPP_PRODUCTION_ENABLED=true`, `WHATSAPP_SANDBOX_ALLOWLIST` (`.env.example:46-55`), `OTP_HMAC_SECRET` (`.env.example:28`) + live SMS/push provider. *In-app bell (`DayOneOpsPanel` `notifications`) is also unmounted for `WORKER`.* |

---

## 4. Recommended Next-Wave Sequencing (Read-Only Engineering Guidance)

1. **Immediate Quick-Wins (Group (a) — 26 destinations, zero new migrations):**
   - Add `initialTab` props to `CoreOpsPanel`, `OnboardingOpsPanel`, `CommercialOpsPanel`, `DisputesOpsPanel`, `WorkerTrustPanel`, and `PortalReadViewsPanel`.
   - Mount `<PortalReadViewsPanel lockedRole="WORKER" />` and `<DisputesOpsPanel />` inside `ProductShellView.tsx` for `WORKER`.
   - Promote `active-sessions` sidebar `navId` from `ADMIN`-only to `BUYER` and `WORKER`.
2. **Targeted Depth Closing (Group (b) — High-Value `BUYER`/`WORKER` Items):**
   - Persist `SupervisorSignOffPad` captures via a dedicated `POST /api/v1/bookings/:id/supervisor-signoff` endpoint (`buyer.gate.supervisor-pad`).
   - Expose `GET /api/v1/core-ops/overtime` read-only own-shift projection for `WORKER` (`worker.earnings.overtime`), allow `WORKER` evidence notes on `PATCH /api/v1/disputes/appeals/:id` (`worker.appeals.evidence`), expand `SUPPORTED_LOCALES` to include `ta` & `kn` (`worker.account.language`), and add a `POST` incident form inside `WorkerTrustPanel` (`worker.safety.report`).
3. **External Vendor & Sign-Off Gates (Group (c) — 5 destinations):**
   - Keep `liveSettlementEnabled: false`, `caApproved: false` draft tax banners, and `WHATSAPP_SANDBOX_MODE=true` until Razorpay Route/RazorpayX live KYC, Meta WABA + TRAI DLT, and CA/DPDP legal sign-offs are completed.
