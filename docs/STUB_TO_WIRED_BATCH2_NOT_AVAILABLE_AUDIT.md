> **⚠️ STALE BASELINE CAVEAT (origin/main `5e29188`):** Generated read-only from Google AI Studio `/apps/`, which reads stale `origin/main` (`5e29188`), NOT active integration branch `audit/v4-isolated-slices`. Verify exact paths, routes, and DB tables against `audit/v4-isolated-slices` before editing code. Target promotion state is `WIRED` (NEVER `VERIFIED`).

# AtithiOps V4 — Batch 2 `NOT_AVAILABLE` / `INTEGRATION_PENDING` Promotion Audit (`ADMIN` & `AGENCY`)

> **BRANCH CAVEAT**: This read-only audit inspects stale **`origin/main` (`5e29188`)**, **NOT** `audit/v4-isolated-slices` (`1f3e5a9`). No application source files were modified and no runtime execution is claimed; every classification, route, component symbol, migration, and environment variable below is verified statically from files present in this workspace snapshot.

---

## 1. Executive Summary & Manifest Inventory

On `origin/main` (`5e29188`), `src/navigation/manifest.ts` defines **288** total destinations across 5 surfaces (`55 WIRED`, `233 NOT_AVAILABLE`, `0 INTEGRATION_PENDING`). Within the audited **`ADMIN`** and **`AGENCY`** surfaces:

| Surface | Total Modules | Total Destinations | `WIRED` | `INTEGRATION_PENDING` | `NOT_AVAILABLE` (Audit Target) | Group (a): Ready `INTEGRATION_PENDING -> WIRED` | Group (b): Missing Depth / Generic Shell Only | Group (c): Strictly `EXTERNAL_CREDENTIAL_GATED` |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **ADMIN** | 12 | 70 | 20 | 0 | **50** | **7** | **33** | **10** |
| **AGENCY** | 12 | 69 | 12 | 0 | **57** | **6** | **42** | **9** |
| **Combined Target** | **24** | **139** | **32** | **0** | **107** | **13** | **75** | **19** |

### Parity Check
- `ADMIN`: `7 (a) + 33 (b) + 10 (c) = 50 NOT_AVAILABLE` (`+ 20 WIRED = 70`)
- `AGENCY`: `6 (a) + 42 (b) + 9 (c) = 57 NOT_AVAILABLE` (`+ 12 WIRED = 69`)
- **Combined**: `13 (a) + 75 (b) + 19 (c) = 107` (100% of `ADMIN` + `AGENCY` non-wired destinations accounted for, zero duplicates, zero omitted IDs).

---

## 2. Snapshot & Structural Findings Blocking Promotion

1. **Zero `INTEGRATION_PENDING` Entries & Missing `Wave C` Artifacts (`MISSING_IN_SNAPSHOT`)**:
   - `src/navigation/manifest.ts` has `0` entries in `INTEGRATION_PENDING`; all `107` non-wired `ADMIN`/`AGENCY` entries are `PLANNED_BACKEND` / `NOT_AVAILABLE`.
   - `src/navigation/waveC/`, `server/waveCE2eApi.ts`, `server/waveCBatch2Api.ts`, and `server/waveCBatch3Api.ts` (referenced in `scripts/check-not-available-promotion-ready.mjs:7-8`) do **not** exist in this snapshot (`origin/main` `5e29188`).
   - Future migrations referenced by `engineering/blueprints/pendingBlueprints.ts` (`034_external_payment_rails.sql` through `040_v4_09d_public_intake.sql`) do **not** exist in `db/migrations/` (which stops at `033_v4_08s5_s6_security_provider_pipeline.sql`).
   - `db/migrations/032_v4_08h2_standby_callouts.sql` exists as a **DDL prerequisite only** (`standby_callout_batches`, `standby_callout_offers`, `standby_callout_events`, `reliability_signal_events`) with zero backend router or frontend UI built against it yet.

2. **Hidden Empty Sidebar Modules (`src/navigation/selectors.ts`)**:
   - `getVisibleRailModules` omits modules with `0` `WIRED` destinations: **`admin-approvals`**, **`agency-crew`**, **`agency-settlements`**, **`agency-reliability`**, **`agency-standby`**, and **`agency-settings`**. Promoting Group (a) items in `admin-approvals`, `agency-crew`, `agency-standby`, and `agency-settings` unlocks 4 currently hidden modules.

3. **`V4_HUB_UNIFIED_REGISTRY` Split-Brain & Misbindings (`src/navigation/v4HubUnifiedRegistry.ts:156-229`)**:
   - `v4WiredChunkA`, `v4WiredChunkC`, and `remaining038Bindings` contain **0** `ADMIN` or `AGENCY` bindings.
   - Only `v4Finance09aBindings` binds **8** destinations (`5 ADMIN` + `3 AGENCY`), all 8 pointed at `FinanceReportsPanel.tsx` (`legacyTabId: 'finance-reports'`):
     - **Cross-role 403 bug**: `agency.settlements.summary`, `agency.settlements.invoices`, and `agency.settlements.tds` bind to `FinanceReportsPanel.tsx`, whose line `69` (`const isAdmin = authUser?.role === 'ADMIN'`) disables all fetches for non-ADMIN, and whose backend `server/waveJApi.ts:299-302` returns `403 FORBIDDEN` for `AGENCY`.
     - **Wrong-panel bug**: `admin.finance.credit-notes` is bound to read-only `FinanceReportsPanel.tsx`, whereas live interactive GST CN/DN issuance & register already reside in `CommercialOpsPanel.tsx` (`notes` tab -> `GET/POST /api/v1/commercial/adjustment-notes` in `server/waveEApi.ts`).

4. **Existing Full-Stack Panels Locked by `ProductShellView.tsx` Conditionals**:
   - **`UnifiedApprovalsPanel.tsx` (`ADMIN` locked out)**: `src/views/ProductShellView.tsx:3308-3323` restricts `effectiveNavId === 'unified-approvals'` to `user.role === 'AGENCY'`, even though `UnifiedApprovalsPanel.tsx` + `server/unifiedApprovalsApi.ts` already implement full `ADMIN` Maker!=Checker workflows (incl. 5-min inline TOTP step-up `X-MFA-Step-Up` for `TENANT_FEATURE_FLAG`, `AGENCY_COMPLIANCE_DOC`, `DISPUTE_RESOLUTION`).
   - **`CoreOpsPanel.tsx` (`AGENCY` locked out)**: `src/views/ProductShellView.tsx:3488-3489` restricts `LazyCoreOpsPanel` to `effectiveNavId === 'ot-corrections' && user.role === 'BUYER'`, blocking `AGENCY` from three already-implemented `wavePApi.ts` + `CoreOpsPanel.tsx` workflows (`roster-imports`, `agency-permissions`, `overtime`/`corrections`). Meanwhile `src/components/AgencyCsvImportPanel.tsx` is a local-only CSV preview with zero DB writes.
   - **`AdminMfaPanel.tsx` bundled inside `active-sessions`**: `src/views/ProductShellView.tsx:3231-3250` renders `LazyAdminMfaPanel` above `LazyActiveSessionsPanel` under `admin.access.sessions`, leaving `admin.access.mfa-policy` as `NOT_AVAILABLE`.

5. **Counterparty & Intentional Access Restrictions (`server/waveIApi.ts` & `src/navigation/manifest.test.ts`)**:
   - `server/waveIApi.ts:931` blocks `AGENCY` on `/api/v1/disputes/appeals` (`403 FORBIDDEN`) and `src/navigation/manifest.test.ts:909-917` explicitly enforces that **`agency.disputes.appeals`** stays `NOT_AVAILABLE` (`resolveLegacyTabToDestinationId('AGENCY', 'worker-appeals') === null`).
   - `server/waveIApi.ts:526-529, 854-857, 893-895` restricts non-`ADMIN` queries on `/api/v1/disputes/cases`, `/events`, and `/split` strictly to `opened_by_user_id = principal.userId`, denying `AGENCY` visibility into disputes opened *against* them by `BUYER` or `ADMIN`.

---

## 3. Group (a) — Ready / Near-Ready for `INTEGRATION_PENDING -> WIRED` with Existing API + UI (13 Destinations)

These **13** destinations (`7 ADMIN` + `6 AGENCY`) already have PG16 tenant-isolated backend routes and interactive React panels in this snapshot, without missing third-party provider credentials. Promoting them requires only navigation/prop wiring (`ProductShellView.tsx`, `manifest.ts`, optional `initialTab` props, and fixing the `v4Finance09aBindings` credit-notes pointer).

### 3.1 ADMIN Group (a) — 7 Destinations

| Manifest ID | Module | Label | Existing Backend API | Existing UI Component | Exact Wiring Delta |
| --- | --- | --- | --- | --- | --- | 
| `admin.approvals.inbox` | `admin-approvals` | Approvals | `server/unifiedApprovalsApi.ts` (`GET /api/v1/approvals/queue`, `POST /api/v1/approvals/:kind/:id/decide` — all 6 kinds incl. MFA step-up) | `src/components/UnifiedApprovalsPanel.tsx` (supports `ADMIN` + inline TOTP step-up) | Expand `ProductShellView.tsx:3310` (`user.role === 'AGENCY'`) to also allow `ADMIN`; add `unified-approvals` to `ADMIN` nav items; promote in `manifest.ts`. |
| `admin.finance.credit-notes` | `admin-finance` | Credit & Debit Notes | `server/waveEApi.ts` (`GET/POST /api/v1/commercial/adjustment-notes` — Rule 46 sequential `CN`/`DN`, `Idempotency-Key`, forced RLS) | `src/components/CommercialOpsPanel.tsx` (`notes` tab — currently inside `finance-gst` at `ProductShellView.tsx:3363`) | Fix `v4HubUnifiedRegistry.ts:170-174` misbinding (`FinanceReportsPanel` -> `CommercialOpsPanel`); add `initialTab="notes"` prop; wire nav item & retain `CA_SAC_TDS_SIGN_OFF` notice banner. |
| `admin.disputes.arbitration` | `admin-disputes` | Arbitration Queue | `server/waveIApi.ts` (`GET /api/v1/disputes/cases?status=ARBITRATION`, `PATCH /api/v1/disputes/cases/:id` ADMIN-only escalation) | `src/components/DisputesOpsPanel.tsx` (`cases` tab w/ `ARBITRATION` status filter + update controls at `disputes-trust`) | Add `initialTab` / `initialStatusFilter="ARBITRATION"` prop to `DisputesOpsPanel.tsx`; add sub-nav route in `ProductShellView.tsx`; promote in `manifest.ts`. |
| `admin.disputes.evidence-hashes` | `admin-disputes` | Evidence Hash Log | `server/waveIApi.ts` (`GET /api/v1/disputes/cases`, `GET /api/v1/disputes/cases/:id/events`, `evidenceSha256` immutability) | `src/components/DisputesOpsPanel.tsx` (`cases` table `evidenceSha256` + append-only event log drawer) | Add `initialTab` focus support on `DisputesOpsPanel.tsx`; expose sub-nav target from `ProductShellView.tsx:3422`; promote in `manifest.ts`. |
| `admin.disputes.recovery-ledger` | `admin-disputes` | Recovery Split Ledger | `server/waveIApi.ts` (`GET /api/v1/disputes/cases/:id/split` — 55/45 split, `workerFeeDeductionPaise: 0`) + `server/waveJApi.ts` (`/event-profitability`) | `src/components/DisputesOpsPanel.tsx` (`split` tab) + `src/components/FinanceReportsPanel.tsx` (`profitability` tab) | Add `initialTab="split"` prop to `DisputesOpsPanel.tsx`; wire dedicated nav route in `ProductShellView.tsx`; promote in `manifest.ts`. |
| `admin.tenants.provisioning` | `admin-tenants` | Tenant Onboarding | `server/waveUApi.ts` (`GET/POST /api/wave-u/admin/tenants`, `PATCH /api/wave-u/admin/tenants/:id/status` — `PROVISIONED/ACTIVE/SUSPENDED/ARCHIVED`) | `src/components/AdminControlsPanel.tsx` (`initialTab="tenants"` supported at line 38; bundled at `tenants-flags`) | Mount standalone `tenants-provisioning` nav route passing `initialTab="tenants"` in `ProductShellView.tsx`; promote in `manifest.ts`. |
| `admin.access.mfa-policy` | `admin-access` | MFA Enforcement | `server/productApi.ts` (`/api/v1/auth/mfa/status`, `/enroll`, `/confirm`, `/verify`, `/recover`, `/step-up`; migration `024`) | `src/components/AdminMfaPanel.tsx` (currently mounted inline on `active-sessions` at `ProductShellView.tsx:3234`) | Split `LazyAdminMfaPanel` to its own `mfa-policy` nav route in `ProductShellView.tsx`; promote in `manifest.ts`. *(Note: handles self-TOTP & step-up grants; org-wide toggle is incremental).* |

### 3.2 AGENCY Group (a) — 6 Destinations

| Manifest ID | Module | Label | Existing Backend API | Existing UI Component | Exact Wiring Delta |
| --- | --- | --- | --- | --- | --- |
| `agency.dispatch.reports` | `agency-dispatch` | Submit Shift Report | `server/wavePApi.ts` (`GET/POST /api/v1/core-ops/overtime` & `/corrections`, explicitly allows `['BUYER', 'AGENCY', 'ADMIN']`) | `src/components/CoreOpsPanel.tsx` (`overtime` & `corrections` tabs already configure `AGENCY` at lines 73-74) | Unblock `LazyCoreOpsPanel` from `user.role === 'BUYER'` at `ProductShellView.tsx:3488`; add `initialTab="corrections"` prop & `AGENCY` nav item; promote in `manifest.ts`. |
| `agency.crew.csv-import` | `agency-crew` | CSV Import | `server/wavePApi.ts` (`GET/POST /api/v1/core-ops/roster-imports`, allows `['AGENCY', 'ADMIN']` masked `A-02` batches) | `src/components/CoreOpsPanel.tsx` (`roster-imports` tab — real PG16 `papaparse` import; do **not** use local-only `AgencyCsvImportPanel.tsx`) | Unblock `LazyCoreOpsPanel` for `AGENCY` at `ProductShellView.tsx:3488`; pass `initialTab="roster-imports"`; add nav item (unhides `agency-crew`); promote in `manifest.ts`. |
| `agency.vault.licences` | `agency-vault` | Labour Licences | `server/waveOApi.ts` (`GET/POST /api/v1/onboarding/specialist-licences` IST status) + `server/waveCApi.ts` (`/api/v1/marketplace/compliance-docs` `LABOUR_LICENSE`) | `src/components/MarketplaceOpsPanel.tsx` (`compliance` tab) + `src/components/OnboardingOpsPanel.tsx` (`agency-licences` tab) | Add `initialTab` prop to `MarketplaceOpsPanel.tsx` / `OnboardingOpsPanel.tsx`; wire dedicated `vault-licences` nav item in `ProductShellView.tsx`; promote in `manifest.ts`. |
| `agency.standby.pool` | `agency-standby` | Standby Pool | `server/waveMApi.ts` (`GET /api/v1/readiness-views/agency/standby-bench`) + `server/standbyReplacementApi.ts` (`/api/v1/swap-requests`) | `src/components/StandbyReplacementsPanel.tsx` (`initialTab="standby"` supported at line 44) + `src/components/ReadinessViewsPanel.tsx` (`standby-bench`) | Expose dedicated `standby-pool` nav target mounting `LazyStandbyReplacementsPanel` (`initialTab="standby"`) + bench view in `ProductShellView.tsx` (unhides `agency-standby`); promote in `manifest.ts`. |
| `agency.settings.team` | `agency-settings` | Dispatcher Access | `server/wavePApi.ts` (`GET/POST/PATCH /api/v1/core-ops/agency-permissions`, allows `['AGENCY', 'ADMIN']` `C9` staff scopes) | `src/components/CoreOpsPanel.tsx` (`agency-permissions` "Staff Scopes" tab at line 77) | Unblock `LazyCoreOpsPanel` for `AGENCY` at `ProductShellView.tsx:3488`; pass `initialTab="agency-permissions"`; add nav item; promote in `manifest.ts`. |
| `agency.settings.sessions` | `agency-settings` | My Active Sessions | `server/productApi.ts` (`GET /api/v1/auth/sessions?scope=self`, `POST /api/v1/auth/sessions/revoke`) | `src/components/ActiveSessionsPanel.tsx` (`allowTenantScope={false}`, currently only in topbar drawer) | Expose `my-sessions` nav item rendering `<LazyActiveSessionsPanel allowTenantScope={false} />` in `ProductShellView.tsx`; promote in `manifest.ts`. |

---

## 4. Group (b) — Missing Depth: Generic Shell / Read-Only Summary / Manual Register / Intentionally Restricted (75 Destinations)

On `origin/main` (`5e29188`), **75** destinations (`33 ADMIN` + `42 AGENCY`) cannot be wired because they currently resolve only to `PendingDestinationBlueprint`, a static mock evaluator (`CityReadinessPanel.tsx`), a generic `OpsEnginePanel` metadata register (`server/opsEngineConfig.ts`), a partial/mis-scoped read-only summary (`FinanceReportsPanel`, `OpsViewsPanel`, `ReadinessViewsPanel`, `FinalViewsPanel`, `PortalReadViewsPanel`), an incomplete backend authorization model (`waveIApi.ts` missing counterparty scope), or an intentional security demotion (`agency.disputes.appeals`, `admin.approvals.history`).

### 4.1 ADMIN Group (b) — 33 Destinations

| Manifest ID | Module | Current State / Shell in Snapshot | Exact Missing Depth (API / DB / UI) |
| --- | --- | --- | --- |
| `admin.command.city-board` | `admin-command` | `PendingDestinationBlueprint`; static `CityReadinessPanel.tsx`; `waveSApi` `supply-density` (`M3` worker count band only); `waveFApi` `cities` | Missing live PG16 aggregation of active venues, booked demand, and shift fill rate % grouped by city (`030_v4_08f1_command_ops.sql` absent). |
| `admin.command.sla-timers` | `admin-command` | `PendingDestinationBlueprint` only | Missing open-shift dispatch/check-in cutoff countdown computation API & live alert escalation UI. |
| `admin.command.broadcasts` | `admin-command` | `PendingDestinationBlueprint` only | Missing targeted hotel/agency status notice composer, audience scope, and delivery/read tracking table (`audit_events` / broadcast API absent). |
| `admin.command.handover` | `admin-command` | `PendingDestinationBlueprint`; `waveNApi` `handover-manifest` returns aggregate row counts only (`O-09`) | Missing operator desk shift handover log CRUD (incoming/outgoing shift notes, open blockers, acknowledgment timestamp). |
| `admin.approvals.rate-cards` | `admin-approvals` | `PendingDestinationBlueprint` only | Missing hospitality role rate-card table, versioned diff, and Maker!=Checker dual-approval endpoint/UI (`033_v4_08g1` absent; secondary `CA_SAC_TDS_SIGN_OFF` note). |
| `admin.approvals.credit-limits` | `admin-approvals` | `PendingDestinationBlueprint` only | Missing hotel credit ceiling & payment-term request schema, approval API, and UI. |
| `admin.approvals.waivers` | `admin-approvals` | `PendingDestinationBlueprint` only | Missing commercial fee-waiver request & dual-approval ledger API/UI. |
| `admin.approvals.history` | `admin-approvals` | **Intentionally demoted (`V4-08F.1-01`, `manifest.test.ts:840`)**; `UnifiedApprovalsPanel.tsx` accepts `initialViewMode="history"` prop | `server/unifiedApprovalsApi.ts` exposes `GET /api/v1/approvals/queue` (pending only) and writes `unified_approval_decisions`, but exposes **NO** `GET` endpoint for decided approval history. |
| `admin.finance.month-close` | `admin-finance` | Misbound in `v4Finance09aBindings` (`v4HubUnifiedRegistry.ts:182`) to `FinanceReportsPanel.tsx`; `waveMApi` `monthly-close` is summary counts only (`E-10`) | Missing interactive month-close sign-off checklist, period lock state machine, and audit export pack (`033_v4_08g1` absent; secondary `CA_SAC_TDS_SIGN_OFF` dependency). |
| `admin.reports.fill-rate` | `admin-reports` | `PendingDestinationBlueprint` only (`ProductShellView.tsx:3413` notes trend analytics require backend API) | Missing time-series agency/city fill-rate aggregation endpoint (`AT TIME ZONE 'Asia/Kolkata'`, max 90-day window) & lazy trend chart UI. |
| `admin.reports.attendance-sla` | `admin-reports` | `PendingDestinationBlueprint` only | Missing check-in punctuality & verified hours breakdown aggregation API/UI. |
| `admin.reports.dispute-ratios` | `admin-reports` | `PendingDestinationBlueprint` only | Missing venue/agency root-cause dispute volume & ratio analytics API/UI. |
| `admin.reports.scheduled-exports` | `admin-reports` | `PendingDestinationBlueprint`; `DayOneOpsPanel` `tally-export` is manual on-demand CSV only | Missing scheduled export cadence config, job runner, and signed artifact/audit log API/UI. |
| `admin.reports.board-pack` | `admin-reports` | `PendingDestinationBlueprint`; `OpsEngine` `G5` (`board-evidence-snapshots`) is manual note metadata | Missing automated monthly executive KPI snapshot builder & formula-safe pack export. |
| `admin.team-leads.roster` | `admin-workforce` | `PendingDestinationBlueprint`; `TeamLeadOpsPanel` / `waveXApi` manages per-booking leads only | Missing cross-booking verified shift captain directory with home hub & coverage zone filters. |
| `admin.team-leads.briefings` | `admin-workforce` | `PendingDestinationBlueprint` only | Missing pre-shift uniform, grooming, and safety briefing checklist schema, API & UI (`031_v4_08f2` absent). |
| `admin.team-leads.escalations` | `admin-workforce` | `PendingDestinationBlueprint`; `SafetySosIncidentsPanel` covers general incidents only | Missing captain-raised field escalation ticket triage & dispatch resolution queue. |
| `admin.team-leads.ratings` | `admin-workforce` | `PendingDestinationBlueprint`; `032_v4_08h2_standby_callouts.sql` creates `reliability_signal_events` DDL only | Missing backend API & UI computing evidence-backed captain reliability scores from `reliability_signal_events`. |
| `admin.team-leads.coverage` | `admin-workforce` | `PendingDestinationBlueprint` only | Missing venue cluster captain assignment balance & gap heatmap API/UI (`036_v4_08h2` absent). |
| `admin.disputes.preventive-actions` | `admin-disputes` | `PendingDestinationBlueprint` only | Missing post-dispute corrective/remediation plan CRUD linked to closed `dispute_cases` (`035_v4_08h1` absent). |
| `admin.compliance.retention` | `admin-compliance` | `PendingDestinationBlueprint`; `waveFApi` DPDP stores `statutory_retention_until` & `waveSApi` offers dry-run only | Missing policy-level retention schedule table, expiry countdown rules, and purge-eligibility engine (`038_v4_09c` absent). |
| `admin.compliance.certifications` | `admin-compliance` | Generic read-only/OpsEngine shell (`ReadinessViewsPanel` `marketplace-gates` + `OpsEnginePanel` `O-08` `pilot-readiness-checklist`) | Missing structured security/legal certification workflow, control owner sign-offs, and evidence expiry tracking. |
| `admin.governance.rbac-matrix` | `admin-governance` | Generic `OpsEnginePanel` manual register (`G1` `rbac-matrix-register` in `opsEngineConfig.ts:142`) | `opsEngineConfig.ts:4` explicitly scopes this to static `CRUD_ONLY` notes (`waveUApi` bans runtime RBAC editing); lacks real route/role permission matrix inspector & review attestation. |
| `admin.governance.rls-register` | `admin-governance` | Generic `OpsEnginePanel` manual register (`G2` `rls-audit-register` in `opsEngineConfig.ts:151`) | Manual checklist only; lacks live PG16 `pg_class`/`pg_policies` forced-RLS introspection endpoint. |
| `admin.governance.change-log` | `admin-governance` | Partial (`waveUApi` `/control-audit` logs tenant/flag changes; `waveFApi` `/policy-approvals` covers policy keys) | Lacks unified chronological signed configuration & threshold change audit ledger across all admin domains. |
| `admin.governance.risk-register` | `admin-governance` | `PendingDestinationBlueprint` (only `O-03` Red-Flag Playbook in `OpsEnginePanel`) | Missing structured risk register (severity, likelihood, mitigation owner, SLA review dates) API & UI. |
| `admin.governance.board-evidence` | `admin-governance` | Generic `OpsEnginePanel` manual register (`G5` `board-evidence-snapshots` in `opsEngineConfig.ts:160`) | Manual JSON blob entries only; lacks curated board evidence indexer & immutable digest pack. |
| `admin.tenants.rollouts` | `admin-tenants` | `AdminControlsPanel` `flags` tab (`/api/wave-u/admin/feature-flags`) | Supports tenant-level boolean `enabled` flag proposals only; lacks percentage rollout, ring/cohort allocation, or allowlist rule engine. |
| `admin.tenants.quotas` | `admin-tenants` | `PendingDestinationBlueprint` only | Missing per-tenant API, CSV import, and export rate/quota config table, enforcement reader, and UI (`037_v4_09b` absent). |
| `admin.tenants.maintenance` | `admin-tenants` | `PendingDestinationBlueprint`; `waveRApi.ts:249` reads static `MAINTENANCE_MODE` env var only | Missing scheduled maintenance window table, read-only banner controls, and API/UI. |
| `admin.access.invitations` | `admin-access` | `PendingDestinationBlueprint` only | Missing invite-only onboarding token issuance, masked recipient tracking, expiry, and revocation API/UI (`040_v4_09d` / `037_v4_09b` absent). |
| `admin.access.audit-stream` | `admin-access` | Partial (`AdminControlsPanel` `audit` tab calls `/api/wave-u/admin/control-audit`) | `waveUApi.ts:67` logs **only** `TENANT_LIFECYCLE` and `FEATURE_FLAG` events — completely missing `productApi.ts` user suspensions, role changes, MFA resets, and session revocations. |
| `admin.access.ip-rules` | `admin-access` | `PendingDestinationBlueprint` only | Missing tenant/admin CIDR allowlist schema, request enforcement middleware, MFA step-up policy, and UI (`038_v4_09c` absent). |

### 4.2 AGENCY Group (b) — 42 Destinations

| Manifest ID | Module | Current State / Shell in Snapshot | Exact Missing Depth (API / DB / UI) |
| --- | --- | --- | --- |
| `agency.home.urgent-fill` | `agency-home` | `PendingDestinationBlueprint`; `PortalReadViewsPanel` C1 (`agency-bookings`) shows unfiltered bookings | Missing `<24h` urgent open-seat demand filter, shortfall alerts, and fast-dispatch action workflow (`030_v4_08f1` absent). |
| `agency.home.check-in-live` | `agency-home` | `PendingDestinationBlueprint`; `OpsViewsPanel` `live-roster` is ADMIN-only (`403` for AGENCY) | Missing agency-scoped real-time arrival/check-in pulse per active property venue. |
| `agency.home.sla-health` | `agency-home` | `PendingDestinationBlueprint`; `032_v4_08h2` `reliability_signal_events` DDL only | Missing agency punctuality & replacement-speed SLA scorecard aggregation endpoint & UI. |
| `agency.home.notifications` | `agency-home` | Partial (`DayOneOpsPanel` `notifications` mounted in `agency-command` + `waveLApi` `agency/attendance-alerts` unmounted) | Lacks unified chronological feed of hotel booking mutations, headcount edits, and client approval status changes. |
| `agency.home.handover` | `agency-home` | `PendingDestinationBlueprint` only | Missing day/night dispatcher shift handover note CRUD & acknowledgment log. |
| `agency.jobs.open-bids` | `agency-jobs` | `PendingDestinationBlueprint`; `FinalSixOpsPanel` `M2` is read-only bidding discovery | Missing incoming open hotel staffing demand board with agency bid/interest submission API/UI (`031_v4_08f2` absent). |
| `agency.jobs.history` | `agency-jobs` | `PendingDestinationBlueprint`; `waveKApi` `agency/bookings` lists active bookings | Missing closed-booking archive displaying verified QR muster counts & shift-close sign-off status. |
| `agency.dispatch.board` | `agency-dispatch` | `PendingDestinationBlueprint`; `detail` inspects one booking at a time | Missing cross-booking seat-by-seat dispatch board with worker confirmation tags. |
| `agency.dispatch.no-show` | `agency-dispatch` | `PendingDestinationBlueprint` only | Missing live unverified-arrival / no-show flagging workflow coupled with standby promotion. |
| `agency.dispatch.transport` | `agency-dispatch` | `PendingDestinationBlueprint` only | Missing reporting time instructions, gate entry notes, and uniform-readiness checklist per shift. |
| `agency.crew.directory` | `agency-crew` | `PendingDestinationBlueprint`; `UserDirectoryPanel` is ADMIN-only (`403`) | Missing agency-scoped masked worker directory searchable by hospitality trade role (note `CoreOpsPanel` `roster-imports` stores batch summaries, not worker directory profiles). |
| `agency.crew.skills` | `agency-crew` | `PendingDestinationBlueprint`; `OpsEngine` `B3` catalog is static role metadata | Missing per-worker hospitality skill tags CRUD & assignment (`BANQUET`, `STEWARD`, `KITCHEN`, `HOUSEKEEPING`). |
| `agency.crew.availability` | `agency-crew` | `PendingDestinationBlueprint` only | Missing weekly crew availability & statutory rest-window grid (`032_v4_08f3_crew_schedules.sql` absent). |
| `agency.crew.attendance-log` | `agency-crew` | `PendingDestinationBlueprint` only | Missing agency-scoped per-worker verified shift completion count & attendance history table. |
| `agency.crew.training` | `agency-crew` | `PendingDestinationBlueprint` only | Missing orientation, grooming, and food-safety training completion log API/UI. |
| `agency.leads.assignments` | `agency-leads` | `PendingDestinationBlueprint`; `TeamLeadOpsPanel` assigns single shift lead | Missing multi-venue, multi-shift captain allocation planner & conflict check. |
| `agency.leads.checklists` | `agency-leads` | `PendingDestinationBlueprint` only | Missing captain pre-shift reporting, uniform, and gate-briefing confirmation checklist (`031_v4_08f2` absent). |
| `agency.leads.performance` | `agency-leads` | `PendingDestinationBlueprint`; `032_v4_08h2` `reliability_signal_events` DDL only | Missing captain-level punctuality and muster accuracy scorecard endpoint & UI. |
| `agency.leads.communications` | `agency-leads` | `PendingDestinationBlueprint` only | Missing targeted gate/timing briefing notice push & read acknowledgment API/UI. |
| `agency.vault.insurance` | `agency-vault` | `PendingDestinationBlueprint`; `waveCApi` `compliance-docs` supports `INSURANCE` enum only | Lacks group accident / venue liability policy coverage metadata, worker-cap validation, and certificate renewal workflow. |
| `agency.vault.audits` | `agency-vault` | `PendingDestinationBlueprint` (`OpsEngine` `O-07` `audit-evidence-register` is ADMIN-only) | Missing agency-facing compliance audit finding & remediation action tracker. |
| `agency.onboarding.agreements` | `agency-onboarding` | `PendingDestinationBlueprint`; `OnboardingOpsPanel` stores `planTier`/`taxRefMasked`; `DpdpConsentPanel` is DPDP privacy consent only | Missing commercial SLA, permanent `Rs. 0` worker-fee pledge, and agency code-of-conduct e-acceptance record (`audit_events` + legal copy). |
| `agency.onboarding.service-cities` | `agency-onboarding` | `PendingDestinationBlueprint`; `waveOApi` `/venues` returns `403` for `AGENCY` | Missing agency operating-city & banquet-hub zone registration API & UI (`037_v4_09b` absent). |
| `agency.disputes.evidence` | `agency-disputes` | Partial shell (`DisputesOpsPanel` mounted at `disputes`) | **Counterparty gap**: `server/waveIApi.ts:526-529, 732-735` limits non-`ADMIN` to `opened_by_user_id = principal.userId`, blocking agencies from attaching SHA-256 evidence digests to disputes opened *against* them by `BUYER`/`ADMIN`. |
| `agency.disputes.appeals` | `agency-disputes` | **Intentionally restricted (`V4-08H.1-01`, `manifest.test.ts:909-917`)** | `server/waveIApi.ts:931` returns `403 FORBIDDEN` for `AGENCY`; manifest test suite enforces `agency.disputes.appeals` stays `NOT_AVAILABLE` (`resolveLegacyTabToDestinationId('AGENCY', 'worker-appeals') === null`). |
| `agency.disputes.sla` | `agency-disputes` | `PendingDestinationBlueprint` only | Missing agency response-timer countdown board & default-ruling risk tracker across all counterparty disputes. |
| `agency.disputes.splits` | `agency-disputes` | Partial shell (`DisputesOpsPanel` `split` tab) | **Counterparty gap**: `server/waveIApi.ts:893-895` limits `/api/v1/disputes/cases/:id/split` to `opened_by_user_id = principal.userId`, hiding finalized 55/45 recovery allocations on hotel-opened cases. |
| `agency.disputes.history` | `agency-disputes` | Partial shell (`DisputesOpsPanel` `cases` tab) | **Counterparty gap**: `server/waveIApi.ts:526-529` excludes closed cases opened by `BUYER`/`ADMIN` against the agency. |
| `agency.settlements.exports` | `agency-settlements` | `PendingDestinationBlueprint` (`waveQApi` `TALLY_EXPORT_NOTE` endpoint is `ADMIN`-only `403` for AGENCY) | Missing agency-scoped formula-safe settlement ledger CSV export endpoint & UI (`CA_SAC_TDS_SIGN_OFF` secondary copy gate). |
| `agency.reliability.metrics` | `agency-reliability` | `PendingDestinationBlueprint` (`PortalReadViewsPanel` C8 covers repeat property counts only; `032_v4_08h2` DDL only) | Missing fill-rate %, on-time check-in %, and verified shift-completion KPI API & UI. |
| `agency.reliability.variance` | `agency-reliability` | `PendingDestinationBlueprint` only | Missing booked vs verified QR headcount variance breakdown endpoint & UI. |
| `agency.reliability.hotels` | `agency-reliability` | `PendingDestinationBlueprint` (`DayOneOpsPanel` `ratings` has raw shift scores only) | Missing `k>=5` privacy-preserving aggregated hotel quality feedback & rating distribution API/UI. |
| `agency.reliability.tier` | `agency-reliability` | `PendingDestinationBlueprint` only | Missing agency reliability/compliance tier qualification rules & threshold status API/UI. |
| `agency.reliability.actions` | `agency-reliability` | `PendingDestinationBlueprint` only | Missing tracked dispatch reliability improvement targets & milestone acknowledgment UI. |
| `agency.standby.callouts` | `agency-standby` | **DDL Prerequisite Only (`db/migrations/032_v4_08h2_standby_callouts.sql`)** | Tables `standby_callout_batches` & `standby_callout_offers` exist in SQL; zero Express/HTTP API routes or React UI exist to dispatch callout waves. |
| `agency.standby.confirmations` | `agency-standby` | **DDL Prerequisite Only (`db/migrations/032_v4_08h2_standby_callouts.sql`)** | Tables `standby_callout_offers` & `standby_callout_events` exist in SQL; zero live confirmation-queue API or UI exists. |
| `agency.standby.zones` | `agency-standby` | `PendingDestinationBlueprint` (`waveSApi` `supply-density` is coarse k>=5 zone density only) | Missing standby bench depth breakdown by city cluster, trade role, and shift window. |
| `agency.standby.history` | `agency-standby` | `PendingDestinationBlueprint` (`StandbyReplacementsPanel` logs swaps only) | Missing standby callout fill-time SLA & historical outcome analytics report. |
| `agency.settings.profile` | `agency-settings` | Partial (`OnboardingOpsPanel` `agency-profile` edits onboarding tier/orgLabel/taxRefMasked only) | Missing steady-state agency settings form for registered legal name, masked GSTIN/CIN display, and primary operations contacts without onboarding status transitions. |
| `agency.settings.notifications` | `agency-settings` | `PendingDestinationBlueprint` only | Missing agency alert routing preferences (urgent gap threshold, dispute escalation alerts, channel opt-in). |
| `agency.settings.templates` | `agency-settings` | `PendingDestinationBlueprint` (`OpsEngine` `B12` `repeat-event-templates` is `BUYER | ADMIN`-only `403` for AGENCY) | Missing agency-owned recurring crew mix template CRUD for fast seat pre-assignment (`037_v4_09b` absent). |
| `agency.settings.privacy` | `agency-settings` | `PendingDestinationBlueprint` (`DpdpConsentPanel` manages individual user consent only) | Missing agency data-handling & zero-raw-PII export policy compliance summary UI/API. |

---

## 5. Group (c) — Strictly `EXTERNAL_CREDENTIAL_GATED` (19 Destinations)

All **19** destinations (`10 ADMIN` + `9 AGENCY`) below are structurally blocked on missing live third-party API credentials, webhook HMAC secrets, and/or external statutory sign-offs verified in `server/v4ExternalProviderGate.ts:107-235`, `server/waveSApi.ts:1231-1240`, and `engineering/blueprints/pendingBlueprints.ts`.

### 5.1 Master External Credential & Vendor Gate Inventory

| Rail Key (`v4ExternalProviderGate.ts`) | External Vendor / Statutory Rail | Exact Missing Environment Variables (`server/v4ExternalProviderGate.ts` & `server/waveSApi.ts`) | Blueprint External Gates (`pendingBlueprints.ts`) |
| --- | --- | --- | --- |
| **`RAZORPAYX_DBT`** | **RazorpayX DBT Payouts, Razorpay PG & NPCI Escrow Bank** | `RAZORPAYX_KEY_ID` (`^rzp_live_...`), `RAZORPAYX_KEY_SECRET`, `RAZORPAYX_ACCOUNT_NUMBER`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_PAYMENTS_WEBHOOK_SECRET` | `RAZORPAY_NPCI_DBT_GATE`, `CA_ESCROW_RECONCILIATION_SIGN_OFF` |
| **`SMS_WHATSAPP_OTP`** | **Meta WhatsApp Cloud API & TRAI DLT SMS Gateway** | `SMS_PROVIDER_API_KEY`, `SMS_SENDER_ID`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN`, `OTP_HMAC_SECRET` | `DLT_TEMPLATE_APPROVAL`, `EXTERNAL_PEN_TEST_SIGN_OFF` |
| **`GST_TALLY`** | **GSP / GSTN E-Invoicing Portal & Tally Prime Connector (+ CA Sign-Off)** | `GST_FILING_API_KEY`, `GST_FILING_CLIENT_ID`, `GST_FILING_CLIENT_SECRET` | `CA_SAC_TDS_SIGN_OFF` |
| **`EPFO_ESIC_TRRN`** | **EPFO Unified Portal (TRRN) & ESIC Employer Portal** | `EPFO_TRRN_API_KEY`, `EPFO_ESTABLISHMENT_CODE`, `ESIC_EMPLOYER_CODE` | `PILOT_ENTITY_INCORPORATION_GATE` |
| **`EKYC`** | **Licensed Tokenized eKYC / PAN-KYB Provider (+ DPDP Grievance Legal Entity)** | `EKYC_PROVIDER_API_KEY`, `EKYC_PROVIDER_SECRET`, `SERVER_KYC_PEPPER` | `DPDP_LEGAL_SIGN_OFF`, `PILOT_ENTITY_INCORPORATION_GATE` |

### 5.2 ADMIN Group (c) — 10 Destinations

| Manifest ID | Label | Primary Gate Rail | Exact Missing Env Vars & Vendor | Snapshot Read-Only / Sandbox Scaffold Status |
| --- | --- | --- | --- | --- |
| `admin.approvals.payout-releases` | Payout Hold Releases | `RAZORPAYX_DBT` | `RAZORPAYX_KEY_ID`, `RAZORPAYX_KEY_SECRET`, `RAZORPAYX_ACCOUNT_NUMBER` (RazorpayX DBT / NPCI Escrow) | `PendingDestinationBlueprint` (`PAYOUT_RAILS_GATED_SPEC`); `RAZORPAY_NPCI_DBT_GATE`, `CA_ESCROW_RECONCILIATION_SIGN_OFF`. |
| `admin.finance.payout-batches` | Payout Batch Monitor | `RAZORPAYX_DBT` | `RAZORPAYX_KEY_ID`, `RAZORPAYX_KEY_SECRET`, `RAZORPAYX_ACCOUNT_NUMBER`, `RAZORPAY_WEBHOOK_SECRET` (RazorpayX DBT / Payout Outbox) | Misbound in `v4Finance09aBindings` to read-only `FinanceReportsPanel` (`cashflow` tab); live batch dispatch & UTR polling blocked (`034_external_payment_rails.sql` absent). |
| `admin.finance.dead-letter` | Dead-Letter Review | `RAZORPAYX_DBT` | `RAZORPAYX_KEY_ID`, `RAZORPAYX_KEY_SECRET`, `RAZORPAYX_ACCOUNT_NUMBER`, `RAZORPAY_WEBHOOK_SECRET` (RazorpayX DBT Retry Rail) | Read-only queue viewer exists in `FinanceReportsPanel` (`dead-letter` tab -> `waveJApi.ts` `/dead-letter-review`), explicitly stamped `DEAD_LETTER_PAYOUT_NOTE` pending live RazorpayX retry execution. |
| `admin.adapters.payments` | Payment Rail Health | `RAZORPAYX_DBT` | `RAZORPAYX_KEY_ID`, `RAZORPAYX_KEY_SECRET`, `RAZORPAYX_ACCOUNT_NUMBER`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_PAYMENTS_WEBHOOK_SECRET` (Razorpay PG & RazorpayX) | `FinalSixOpsPanel` (`I2`) reads `/api/wave-s/integrations/razorpay-sandbox` returning booleans only (`mode: 'SANDBOX_READ_ONLY'`, `liveSettlementEnabled: false`). |
| `admin.adapters.webhooks` | Webhook Delivery Log | `SMS_WHATSAPP_OTP` + `RAZORPAYX_DBT` | `WHATSAPP_APP_SECRET`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN`, `RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_PAYMENTS_WEBHOOK_SECRET` (Meta WhatsApp Cloud & Razorpay Webhooks) | `FinalSixOpsPanel` (`I2`) reads `/api/wave-s/integrations/webhook-events` metadata only; outbound signed webhook delivery engine & `EXTERNAL_PEN_TEST_SIGN_OFF` gated. |
| `admin.adapters.messaging` | Messaging Templates | `SMS_WHATSAPP_OTP` | `SMS_PROVIDER_API_KEY`, `SMS_SENDER_ID`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`, `OTP_HMAC_SECRET` (TRAI DLT SMS & Meta WhatsApp Cloud) | `GovernanceOpsPanel` (`templates`/`outbox` tabs) explicitly marks queue `live WhatsApp dispatch pending`; requires `DLT_TEMPLATE_APPROVAL`. |
| `admin.adapters.api-clients` | API Client Registry | `SMS_WHATSAPP_OTP` / Partner Auth | External partner API secret vault & pen-test sign-off (`DLT_TEMPLATE_APPROVAL`, `EXTERNAL_PEN_TEST_SIGN_OFF`, partner aggregator keys) | `PendingDestinationBlueprint` (`ADAPTER_MESSAGING_EXTERNAL_SPEC`); no client key rotation ledger (`039_external_adapters.sql` absent). |
| `admin.finance.tds-register` | TDS Summary Register | `GST_TALLY` | `GST_FILING_API_KEY`, `GST_FILING_CLIENT_ID`, `GST_FILING_CLIENT_SECRET` (GSP / GSTN & TRACES/CA Tax Filing) | Misbound in `v4Finance09aBindings` to `FinanceReportsPanel` (`tax-breakdown` GST-only view); §194C/§194J TDS register blocked on `CA_SAC_TDS_SIGN_OFF`. |
| `admin.compliance.vendor-docs` | Agency Statutory Docs | `EPFO_ESIC_TRRN` | `EPFO_TRRN_API_KEY`, `EPFO_ESTABLISHMENT_CODE`, `ESIC_EMPLOYER_CODE` (EPFO Unified Portal & ESIC Employer Portal) | Manual `compliance-docs` table exists (`waveCApi.ts`); automated EPFO TRRN / ESIC statutory verification & reminders blocked on `PILOT_ENTITY_INCORPORATION_GATE`. |
| `admin.compliance.grievance-log` | Grievance Officer Log | `EKYC` (+ Legal Entity) | `EKYC_PROVIDER_API_KEY`, `EKYC_PROVIDER_SECRET`, `SERVER_KYC_PEPPER` (DPDP Grievance Officer Legal Appointment & KYB/eKYC Identity) | Blocked by `DPDP_LEGAL_SIGN_OFF` + `PILOT_ENTITY_INCORPORATION_GATE` (`CityReadinessPanel.tsx:54` surfaces `dpdpGrievanceOfficerRef` `PENDING_COUNSEL` blocker). |

### 5.3 AGENCY Group (c) — 9 Destinations

| Manifest ID | Label | Primary Gate Rail | Exact Missing Env Vars & Vendor | Snapshot Read-Only / Sandbox Scaffold Status |
| --- | --- | --- | --- | --- |
| `agency.onboarding.bank` | Settlement Account | `RAZORPAYX_DBT` | `RAZORPAYX_KEY_ID`, `RAZORPAYX_KEY_SECRET`, `RAZORPAYX_ACCOUNT_NUMBER` (RazorpayX Fund Account / Penny-Drop Verification) | `PendingDestinationBlueprint` (`PAYOUT_RAILS_GATED_SPEC`); beneficiary bank verification & change-request workflow blocked. |
| `agency.settlements.summary` | Settlement Tracker | `RAZORPAYX_DBT` | `RAZORPAYX_KEY_ID`, `RAZORPAYX_KEY_SECRET`, `RAZORPAYX_ACCOUNT_NUMBER`, `RAZORPAY_WEBHOOK_SECRET` (RazorpayX DBT Direct Settlement) | Misbound in `v4Finance09aBindings` to ADMIN-only `FinanceReportsPanel` (`403`); `FinalViewsPanel` (`payout-ledger`) is pre-settlement quote estimate only. |
| `agency.settlements.holds` | Held Adjustments | `RAZORPAYX_DBT` | `RAZORPAYX_KEY_ID`, `RAZORPAYX_KEY_SECRET`, `RAZORPAYX_ACCOUNT_NUMBER` (RazorpayX Escrow & Hold Reconciliation) | `PendingDestinationBlueprint` (`PAYOUT_RAILS_GATED_SPEC`); `RAZORPAY_NPCI_DBT_GATE`, `CA_ESCROW_RECONCILIATION_SIGN_OFF`. |
| `agency.settlements.invoices` | Agency Invoices | `GST_TALLY` | `GST_FILING_API_KEY`, `GST_FILING_CLIENT_ID`, `GST_FILING_CLIENT_SECRET` (GSP / GSTN E-Invoicing IRN & Tally Prime) | Misbound in `v4Finance09aBindings` to ADMIN-only `FinanceReportsPanel` (`403`); `waveEApi` GST invoice endpoints are `ADMIN`-only; requires `CA_SAC_TDS_SIGN_OFF`. |
| `agency.settlements.tds` | TDS Statements | `GST_TALLY` | `GST_FILING_API_KEY`, `GST_FILING_CLIENT_ID`, `GST_FILING_CLIENT_SECRET` (GSP / TRACES Form 16A & §194C/§194J Filing) | Misbound in `v4Finance09aBindings` to ADMIN-only `FinanceReportsPanel` (`403`); quarterly Form 16A withholding statements blocked on `CA_SAC_TDS_SIGN_OFF`. |
| `agency.vault.gst` | GST Compliance | `GST_TALLY` | `GST_FILING_API_KEY`, `GST_FILING_CLIENT_ID`, `GST_FILING_CLIENT_SECRET` (GSP / GSTN Return Status API) | `PendingDestinationBlueprint`; live GSTR-1/GSTR-3B return status & invoice alignment blocked. |
| `agency.vault.pf-esic` | PF & ESIC Proof | `EPFO_ESIC_TRRN` | `EPFO_TRRN_API_KEY`, `EPFO_ESTABLISHMENT_CODE`, `ESIC_EMPLOYER_CODE` (EPFO TRRN & ESIC Challan Verification) | `PendingDestinationBlueprint`; automated monthly deposit proof verification blocked on `EPFO_ESIC_TRRN` + `PILOT_ENTITY_INCORPORATION_GATE`. |
| `agency.onboarding.kyb` | Business Verification | `EKYC` | `EKYC_PROVIDER_API_KEY`, `EKYC_PROVIDER_SECRET`, `SERVER_KYC_PEPPER` (Licensed eKYC / PAN-GSTIN-MCA Verification Provider) | `OnboardingOpsPanel` (`agency-profile` `/api/v1/onboarding/profile`) stores self-declared `orgLabel`/`taxRefMasked` only; live signatory/PAN/GSTIN verification blocked. |
| `agency.onboarding.go-live` | Go-Live Checklist | `EKYC` + `RAZORPAYX_DBT` + `EPFO_ESIC_TRRN` | `EKYC_PROVIDER_*`, `SERVER_KYC_PEPPER`, `RAZORPAYX_*`, `EPFO_*`, `ESIC_*` (Entity Incorporation, eKYC & DBT Rail Readiness) | `PendingDestinationBlueprint`; final bidding activation gate requires `DPDP_LEGAL_SIGN_OFF` + `PILOT_ENTITY_INCORPORATION_GATE` + payout verification. |

---

## 6. Complete 107-Destination Parity Index

### 6.1 ADMIN (50 `NOT_AVAILABLE` -> `7 (a) + 33 (b) + 10 (c)`)
- **Group (a) [7]**: `admin.approvals.inbox`, `admin.finance.credit-notes`, `admin.disputes.arbitration`, `admin.disputes.evidence-hashes`, `admin.disputes.recovery-ledger`, `admin.tenants.provisioning`, `admin.access.mfa-policy`
- **Group (b) [33]**: `admin.command.city-board`, `admin.command.sla-timers`, `admin.command.broadcasts`, `admin.command.handover`, `admin.approvals.rate-cards`, `admin.approvals.credit-limits`, `admin.approvals.waivers`, `admin.approvals.history`, `admin.finance.month-close`, `admin.reports.fill-rate`, `admin.reports.attendance-sla`, `admin.reports.dispute-ratios`, `admin.reports.scheduled-exports`, `admin.reports.board-pack`, `admin.team-leads.roster`, `admin.team-leads.briefings`, `admin.team-leads.escalations`, `admin.team-leads.ratings`, `admin.team-leads.coverage`, `admin.disputes.preventive-actions`, `admin.compliance.retention`, `admin.compliance.certifications`, `admin.governance.rbac-matrix`, `admin.governance.rls-register`, `admin.governance.change-log`, `admin.governance.risk-register`, `admin.governance.board-evidence`, `admin.tenants.rollouts`, `admin.tenants.quotas`, `admin.tenants.maintenance`, `admin.access.invitations`, `admin.access.audit-stream`, `admin.access.ip-rules`
- **Group (c) [10]**: `admin.approvals.payout-releases`, `admin.finance.payout-batches`, `admin.finance.dead-letter`, `admin.finance.tds-register`, `admin.compliance.vendor-docs`, `admin.compliance.grievance-log`, `admin.adapters.webhooks`, `admin.adapters.messaging`, `admin.adapters.payments`, `admin.adapters.api-clients`

### 6.2 AGENCY (57 `NOT_AVAILABLE` -> `6 (a) + 42 (b) + 9 (c)`)
- **Group (a) [6]**: `agency.dispatch.reports`, `agency.crew.csv-import`, `agency.vault.licences`, `agency.standby.pool`, `agency.settings.team`, `agency.settings.sessions`
- **Group (b) [42]**: `agency.home.urgent-fill`, `agency.home.check-in-live`, `agency.home.sla-health`, `agency.home.notifications`, `agency.home.handover`, `agency.jobs.open-bids`, `agency.jobs.history`, `agency.dispatch.board`, `agency.dispatch.no-show`, `agency.dispatch.transport`, `agency.crew.directory`, `agency.crew.skills`, `agency.crew.availability`, `agency.crew.attendance-log`, `agency.crew.training`, `agency.leads.assignments`, `agency.leads.checklists`, `agency.leads.performance`, `agency.leads.communications`, `agency.vault.insurance`, `agency.vault.audits`, `agency.onboarding.agreements`, `agency.onboarding.service-cities`, `agency.disputes.evidence`, `agency.disputes.appeals`, `agency.disputes.sla`, `agency.disputes.splits`, `agency.disputes.history`, `agency.settlements.exports`, `agency.reliability.metrics`, `agency.reliability.variance`, `agency.reliability.hotels`, `agency.reliability.tier`, `agency.reliability.actions`, `agency.standby.callouts`, `agency.standby.confirmations`, `agency.standby.zones`, `agency.standby.history`, `agency.settings.profile`, `agency.settings.notifications`, `agency.settings.templates`, `agency.settings.privacy`
- **Group (c) [9]**: `agency.vault.pf-esic`, `agency.vault.gst`, `agency.onboarding.kyb`, `agency.onboarding.bank`, `agency.onboarding.go-live`, `agency.settlements.summary`, `agency.settlements.invoices`, `agency.settlements.holds`, `agency.settlements.tds`
