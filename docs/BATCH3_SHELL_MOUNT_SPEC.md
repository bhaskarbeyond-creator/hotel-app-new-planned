# Batch 3 Shell-Mount Spec

Status: Batch 3 backend proof complete: 35/35 PASS, 0 FAIL, 0 vacuous. Shell mounting is NOT verified (Section 5).

Totals. Batch 1: 32 (batch1-candidates.json). Batch 2: 14 (batch2-candidates.json). Batch 3: 35. **Grand total proven: 81.**

## 1. Selection (engineering/blueprints/regen-batch3-candidates.ts)

Considered: 144 destinations (INTEGRATION_PENDING or NOT_AVAILABLE, not in Batch 1 or Batch 2). Accepted: 35. Rejected: 109.

The source of truth is the live PostgreSQL 16.16 catalog (FORCE RLS per bound table), cross-checked against engineering/blueprints/pg16-not-available-binding-evidence.json (149 of 155 NOT_AVAILABLE destinations provenLive). Of the 35 accepted, 30 are in that evidence file with provenLive=true. The other 5 are INTEGRATION_PENDING destinations outside the 155-destination evidence file. They are proven by the live catalog only.

Gates:
- (a) every bound table exists with FORCE ROW LEVEL SECURITY in the live catalog;
- (b) the endpoint is dispatched in server/index.ts;
- (c) the panel resolves to a non-stub .tsx that exports the panel symbol;
- (d) no external-credential dependency, disjoint from Batch 1 and Batch 2;
- (e) evidence cross-check: where the evidence file covers the destination, its provenLive must be true;
- (f) a real write route accepts the destination, and the candidate read endpoint belongs to that route family (seedRouteFor). Without this, the marker cannot be seeded over HTTP and read back.

Rejections by reason (overlapping): NO_DECLARED_ENDPOINT 65, NO_DECLARED_PANEL 28, NO_REAL_SEED_WRITE_ROUTE 98, EXTERNAL_CREDENTIAL_DEPENDENCY 13, PANEL_EXPORT_MISSING 11, NOT_LIVE_FORCE_RLS 14, EVIDENCE_NOT_PROVEN_LIVE 6.

Gate (f) rejected 15 candidates that pass gates (a) to (e). They are finance and governance reads: `admin.finance.credit-notes`, `admin.finance.tds-register`, `admin.finance.month-close`, `admin.governance.change-log`, `admin.governance.board-evidence`, `buyer.invoices.fy-schedule`, `buyer.invoices.gst-downloads`, `buyer.invoices.credit-notes`, `agency.settlements.invoices`, `agency.settlements.tds`, `agency.settlements.exports`, `worker.earnings.statements`, `worker.earnings.overtime`, `worker.earnings.zero-fee`, `worker.earnings.history`.
Why: their read endpoints (finance-controls credit-notes, tds, invoices, holds, periods, worker-statements, exports/generate; governance-settings audit, evidence) have no destination binding. Their only write paths are maker-checker proposals or MFA-gated period advances, and none writes a row that the candidate endpoint returns by destination. A marker seeded through those paths would not be a truthful proof of the candidate, so these are excluded, not faked. Worker earnings (worker.earnings.*) are in this group. No WORKER-surface candidate was proven in Batch 3, so C7 fee-zero is N/A for all 35.

External-credential exclusions (gate d): `admin.approvals.payout-releases`, `admin.finance.payout-batches`, `admin.finance.dead-letter`, `admin.adapters.webhooks`, `admin.adapters.messaging`, `admin.adapters.payments`, `admin.adapters.api-clients`, `buyer.invoices.payment-status`, `buyer.settings.integrations`, `agency.onboarding.bank`, `agency.settlements.summary`, `agency.settlements.holds`, `worker.earnings.status`. Razorpay payout, DLT messaging, and manual third-party integration settings. Excluded by policy.

## 2. Accepted candidates (35)

| Rank | Destination | Delivery status | Seed write route | Read endpoint | Panel file | Panel export | In evidence file (provenLive) |
|---|---|---|---|---|---|---|---|
| 1 | `agency.dispatch.board` | INTEGRATION_PENDING | final-ops/agency/events | `final-ops/agency/dispatch` | `src/components/V4AgencyDispatchOpsPanel.tsx` | `V4AgencyDispatchOpsPanel` | live catalog only |
| 2 | `agency.dispatch.reports` | INTEGRATION_PENDING | final-ops/agency/events | `final-ops/agency/dispatch` | `src/components/V4AgencyDispatchOpsPanel.tsx` | `V4AgencyDispatchOpsPanel` | live catalog only |
| 3 | `agency.dispatch.transport` | INTEGRATION_PENDING | final-ops/agency/events | `final-ops/agency/dispatch` | `src/components/V4AgencyDispatchOpsPanel.tsx` | `V4AgencyDispatchOpsPanel` | live catalog only |
| 4 | `buyer.gate.checkouts` | INTEGRATION_PENDING | ext-038/records | `ext-038/records` | `src/components/V4ExtBuyerGatePanel.tsx` | `V4ExtBuyerGatePanel` | live catalog only |
| 5 | `buyer.gate.supervisor-pad` | INTEGRATION_PENDING | ext-038/records | `ext-038/records` | `src/components/V4ExtBuyerGatePanel.tsx` | `V4ExtBuyerGatePanel` | live catalog only |
| 6 | `admin.team-leads.briefings` | NOT_AVAILABLE | ext-038/records | `ext-038/records` | `src/components/V4ExtAdminWorkforcePanel.tsx` | `V4ExtAdminWorkforcePanel` | yes |
| 7 | `agency.jobs.open-bids` | NOT_AVAILABLE | final-ops/agency/events | `final-ops/agency/jobs` | `src/components/V4AgencyJobsOpsPanel.tsx` | `V4AgencyJobsOpsPanel` | yes |
| 8 | `agency.leads.checklists` | NOT_AVAILABLE | final-ops/agency/events | `final-ops/agency/captain` | `src/components/V4AgencyCaptainOpsPanel.tsx` | `V4AgencyCaptainOpsPanel` | yes |
| 9 | `agency.leads.communications` | NOT_AVAILABLE | final-ops/agency/events | `final-ops/agency/captain` | `src/components/V4AgencyCaptainOpsPanel.tsx` | `V4AgencyCaptainOpsPanel` | yes |
| 10 | `buyer.approvals.break-rules` | NOT_AVAILABLE | ext-038/records | `ext-038/records` | `src/components/V4ExtBuyerApprovalsPanel.tsx` | `V4ExtBuyerApprovalsPanel` | yes |
| 11 | `buyer.approvals.early-release` | NOT_AVAILABLE | ext-038/records | `ext-038/records` | `src/components/V4ExtBuyerApprovalsPanel.tsx` | `V4ExtBuyerApprovalsPanel` | yes |
| 12 | `buyer.approvals.headcount-edits` | NOT_AVAILABLE | ext-038/records | `ext-038/records` | `src/components/V4ExtBuyerApprovalsPanel.tsx` | `V4ExtBuyerApprovalsPanel` | yes |
| 13 | `buyer.bookings.drafts` | NOT_AVAILABLE | final-ops/buyer/commercial-terms | `final-ops/buyer/bookings` | `src/components/V4BuyerBookingOpsPanel.tsx` | `V4BuyerBookingOpsPanel` | yes |
| 14 | `buyer.bookings.templates` | NOT_AVAILABLE | final-ops/buyer/commercial-terms | `final-ops/buyer/bookings` | `src/components/V4BuyerBookingOpsPanel.tsx` | `V4BuyerBookingOpsPanel` | yes |
| 15 | `buyer.gate.uniform-check` | NOT_AVAILABLE | ext-038/records | `ext-038/records` | `src/components/V4ExtBuyerGatePanel.tsx` | `V4ExtBuyerGatePanel` | yes |
| 16 | `buyer.home.quick-rebook` | NOT_AVAILABLE | final-ops/buyer/access-events | `final-ops/buyer/home` | `src/components/V4BuyerHomeOpsPanel.tsx` | `V4BuyerHomeOpsPanel` | yes |
| 17 | `buyer.leads.briefing-notes` | NOT_AVAILABLE | ext-038/records | `ext-038/records` | `src/components/V4ExtBuyerRelationsPanel.tsx` | `V4ExtBuyerRelationsPanel` | yes |
| 18 | `admin.approvals.credit-limits` | NOT_AVAILABLE | ext-038/records | `ext-038/records` | `src/components/V4ExtAdminApprovalsPanel.tsx` | `V4ExtAdminApprovalsPanel` | yes |
| 19 | `admin.approvals.rate-cards` | NOT_AVAILABLE | ext-038/records | `ext-038/records` | `src/components/V4ExtAdminApprovalsPanel.tsx` | `V4ExtAdminApprovalsPanel` | yes |
| 20 | `admin.approvals.waivers` | NOT_AVAILABLE | ext-038/records | `ext-038/records` | `src/components/V4ExtAdminApprovalsPanel.tsx` | `V4ExtAdminApprovalsPanel` | yes |
| 21 | `agency.vault.gst` | NOT_AVAILABLE | ext-038/records | `ext-038/records` | `src/components/V4ExtAgencyCompliancePanel.tsx` | `V4ExtAgencyCompliancePanel` | yes |
| 22 | `buyer.agencies.agreements` | NOT_AVAILABLE | ext-038/records | `ext-038/records` | `src/components/V4ExtBuyerRelationsPanel.tsx` | `V4ExtBuyerRelationsPanel` | yes |
| 23 | `buyer.bookings.quotes` | NOT_AVAILABLE | final-ops/buyer/commercial-terms | `final-ops/buyer/bookings` | `src/components/V4BuyerBookingOpsPanel.tsx` | `V4BuyerBookingOpsPanel` | yes |
| 24 | `agency.crew.attendance-log` | NOT_AVAILABLE | final-ops/agency/events | `final-ops/agency/crew` | `src/components/V4AgencyCrewOpsPanel.tsx` | `V4AgencyCrewOpsPanel` | yes |
| 25 | `agency.crew.availability` | NOT_AVAILABLE | final-ops/agency/events | `final-ops/agency/crew` | `src/components/V4AgencyCrewOpsPanel.tsx` | `V4AgencyCrewOpsPanel` | yes |
| 26 | `agency.crew.directory` | NOT_AVAILABLE | final-ops/agency/events | `final-ops/agency/crew` | `src/components/V4AgencyCrewOpsPanel.tsx` | `V4AgencyCrewOpsPanel` | yes |
| 27 | `agency.crew.skills` | NOT_AVAILABLE | final-ops/agency/events | `final-ops/agency/crew` | `src/components/V4AgencyCrewOpsPanel.tsx` | `V4AgencyCrewOpsPanel` | yes |
| 28 | `agency.crew.training` | NOT_AVAILABLE | final-ops/agency/events | `final-ops/agency/crew` | `src/components/V4AgencyCrewOpsPanel.tsx` | `V4AgencyCrewOpsPanel` | yes |
| 29 | `agency.jobs.history` | NOT_AVAILABLE | final-ops/agency/events | `final-ops/agency/jobs` | `src/components/V4AgencyJobsOpsPanel.tsx` | `V4AgencyJobsOpsPanel` | yes |
| 30 | `agency.settings.privacy` | NOT_AVAILABLE | final-ops/agency/events | `final-ops/agency/settings` | `src/components/V4AgencySettingsOpsPanel.tsx` | `V4AgencySettingsOpsPanel` | yes |
| 31 | `admin.compliance.certifications` | NOT_AVAILABLE | ext-038/records | `ext-038/records` | `src/components/V4ExtAdminCompliancePanel.tsx` | `V4ExtAdminCompliancePanel` | yes |
| 32 | `agency.onboarding.agreements` | NOT_AVAILABLE | final-ops/agency/events | `final-ops/agency/onboarding` | `src/components/V4AgencyOnboardingOpsPanel.tsx` | `V4AgencyOnboardingOpsPanel` | yes |
| 33 | `agency.onboarding.kyb` | NOT_AVAILABLE | ext-038/records | `ext-038/records` | `src/components/V4ExtAgencyCompliancePanel.tsx` | `V4ExtAgencyCompliancePanel` | yes |
| 34 | `agency.vault.audits` | NOT_AVAILABLE | final-ops/agency/events | `final-ops/agency/onboarding` | `src/components/V4AgencyOnboardingOpsPanel.tsx` | `V4AgencyOnboardingOpsPanel` | yes |
| 35 | `admin.compliance.grievance-log` | NOT_AVAILABLE | ext-038/records | `ext-038/records` | `src/components/V4ExtAdminCompliancePanel.tsx` | `V4ExtAdminCompliancePanel` | yes |

Panel check (run from disk): 35 of 35 panel files exist, and every declared export exists. All 35 panel files contain their destination id string.

## 3. Proof

server/v4Batch3WiredProof.pg16.test.ts runs against PostgreSQL 16.16 as app_runtime (NOBYPASSRLS, non-superuser), through createAtithiOpsServer over HTTP, with no skips. Results: engineering/blueprints/batch3-proof-results.json (run b30b85).

Per candidate: C1 401, C2 wrong role 403, C3 missing CSRF 403, C4 own-tenant marker read back, C5 tenant B reads its own marker with zero tenant-A leaks, C6 no secret or PII keys, C7 worker fee zero (N/A, no WORKER surface), D1 unfiltered read (informational, where applicable).

Write contracts: four POST routes (ext-038/records, agency/events, buyer/commercial-terms, buyer/access-events). Each has happy write plus readback, wrong-role 403, missing-CSRF 403, invalid payload 400, and the Rs.0 fee 422 where enforced. The fee probe uses a computed key, so the money ratchet stays at 179.

Mutation checks: leak-detector sensitivity, plus RLS with the tenant predicate removed on ext038_ops_records, commercial_term_events, agency_scope_events, and property_access_events.

## 4. Bugs found

One test-side defect, fixed. buyer.home.quick-rebook had no eventKind mapping, so the seed sent undefined and the schema returned 400. The route was correct. No 500, 42P18, 42501, RBAC, or RLS defect was found in the Batch 3 routes.

## 5. Shell-mount work (NOT DONE, needs owner)

The panels are bound only in navigation modules (src/navigation/*). They are not referenced under src/views/. ProductShellView.tsx was off-limits, so whether each destination renders in the live shell is unverified for all 35. Owner action: confirm the shell mounts each destination id to its panel, and add any missing mounts.

## 6. Not included

- The 15 seed-gate exclusions in Section 1 (finance-controls and governance). Fixing them needs a destination-bound read or a real single-step write path, which is product work.
- The 13 external-credential exclusions in Section 1.
- The 65 NO_DECLARED_ENDPOINT and 28 NO_DECLARED_PANEL destinations need new declarations. The 11 PANEL_EXPORT_MISSING destinations need a panel export. Both are product work.
