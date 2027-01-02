# Batch 2 Shell-Mount Spec

Status: Batch 2 backend proof complete. Shell mounting is NOT verified (see Section 4).
Target was 145+ of 288 WIRED (from 104). **Batch 2 adds 14, not 41.** Batch 1 (32) plus Batch 2 (14) gives 46 candidates proven. The strict pool is exhausted at 14.

## 1. Selection (engineering/blueprints/regen-batch2-candidates.ts)

Considered: 158 destinations (INTEGRATION_PENDING or NOT_AVAILABLE, not in batch1-candidates.json).
Accepted: 14. Rejected: 144.

Gates:
- (a) every bound table exists with FORCE ROW LEVEL SECURITY in the live catalog;
- (b) the endpoint is dispatched by a url.startsWith or url === route in server/index.ts;
- (c) the panel resolves to a non-stub .tsx that exports the panel symbol;
- (d) no external-credential dependency and disjoint from Batch 1.

Rejections by reason (overlapping): NO_DECLARED_ENDPOINT 65, NO_DECLARED_PANEL 28, NOT_LIVE_FORCE_RLS 118, EXTERNAL_CREDENTIAL_DEPENDENCY 13, PANEL_EXPORT_MISSING 11.

Screen correction: the external-credential screen first flagged 21 destinations. Their blueprints contained `securityTaint` prohibitions such as "zero raw phone/Aadhaar/PAN echoes". Those are not dependencies, so the screen now skips `securityTaint` keys, and 14 destinations pass. 7 stay excluded as real external gates: 6 payout, finance, and settlement destinations blocked behind "external Razorpay/NPCI & legal entity KYC sign-off" (admin.approvals.payout-releases, admin.finance.payout-batches, admin.finance.dead-letter, agency.onboarding.bank, agency.settlements.summary, agency.settlements.holds), plus buyer.settings.integrations (manual third-party integration exclusion).

## 2. Accepted candidates (14)

| Rank | Destination | Delivery status | Endpoint | Panel file | Panel export | Tables |
|---|---|---|---|---|---|---|
| 1 | `buyer.approvals.pending-reports` | INTEGRATION_PENDING | `/api/v1/ext-038/records` | `src/components/V4ExtBuyerApprovalsPanel.tsx` | `V4ExtBuyerApprovalsPanel` | 3 |
| 2 | `buyer.home.shift-feed` | INTEGRATION_PENDING | `/api/v1/final-ops/buyer/home` | `src/components/V4BuyerHomeOpsPanel.tsx` | `V4BuyerHomeOpsPanel` | 3 |
| 3 | `buyer.home.today-shifts` | INTEGRATION_PENDING | `/api/v1/final-ops/buyer/home` | `src/components/V4BuyerHomeOpsPanel.tsx` | `V4BuyerHomeOpsPanel` | 3 |
| 4 | `admin.command.broadcasts` | NOT_AVAILABLE | `/api/v1/final-ops/admin/command` | `src/components/V4AdminCommandPanel.tsx` | `V4AdminCommandPanel` | 3 |
| 5 | `admin.command.city-board` | NOT_AVAILABLE | `/api/v1/final-ops/admin/command` | `src/components/V4AdminCommandPanel.tsx` | `V4AdminCommandPanel` | 3 |
| 6 | `admin.command.handover` | NOT_AVAILABLE | `/api/v1/final-ops/admin/command` | `src/components/V4AdminCommandPanel.tsx` | `V4AdminCommandPanel` | 3 |
| 7 | `admin.command.sla-timers` | NOT_AVAILABLE | `/api/v1/final-ops/admin/command` | `src/components/V4AdminCommandPanel.tsx` | `V4AdminCommandPanel` | 3 |
| 8 | `agency.home.check-in-live` | NOT_AVAILABLE | `/api/v1/final-ops/agency/home` | `src/components/V4AgencyHomeOpsPanel.tsx` | `V4AgencyHomeOpsPanel` | 3 |
| 9 | `agency.home.handover` | NOT_AVAILABLE | `/api/v1/final-ops/agency/home` | `src/components/V4AgencyHomeOpsPanel.tsx` | `V4AgencyHomeOpsPanel` | 3 |
| 10 | `agency.home.notifications` | NOT_AVAILABLE | `/api/v1/final-ops/agency/home` | `src/components/V4AgencyHomeOpsPanel.tsx` | `V4AgencyHomeOpsPanel` | 3 |
| 11 | `agency.home.urgent-fill` | NOT_AVAILABLE | `/api/v1/final-ops/agency/home` | `src/components/V4AgencyHomeOpsPanel.tsx` | `V4AgencyHomeOpsPanel` | 3 |
| 12 | `buyer.approvals.history` | NOT_AVAILABLE | `/api/v1/ext-038/records` | `src/components/V4ExtBuyerApprovalsPanel.tsx` | `V4ExtBuyerApprovalsPanel` | 3 |
| 13 | `buyer.home.alerts` | NOT_AVAILABLE | `/api/v1/final-ops/buyer/home` | `src/components/V4BuyerHomeOpsPanel.tsx` | `V4BuyerHomeOpsPanel` | 3 |
| 14 | `buyer.home.contacts` | NOT_AVAILABLE | `/api/v1/final-ops/buyer/home` | `src/components/V4BuyerHomeOpsPanel.tsx` | `V4BuyerHomeOpsPanel` | 3 |

All 14 panel files exist on disk. Every named export exists. All 14 panel files contain the destination id string.

## 3. Proof

server/v4Batch2WiredProof.pg16.test.ts runs against PostgreSQL 16.16 as app_runtime (NOBYPASSRLS, non-superuser), through createAtithiOpsServer over HTTP, with no skips. Results are in engineering/blueprints/batch2-proof-results.json.

Per candidate: C1 401, C2 wrong role 403, C3 missing CSRF 403, C4 own-tenant marker read back, C5 tenant B reads own marker with zero tenant-A leaks, C6 no secret or PII keys, C7 worker fee zero (N/A for these surfaces, none are WORKER).
Write contracts: 4 POST routes (ext-038/records, buyer/access-events, admin/command/events, agency/events). Each has a happy write plus readback, wrong-role 403, missing-CSRF 403, invalid payload 400, and the Rs.0 fee 422 where enforced.
Mutation checks: leak-detector sensitivity, and RLS with the app tenant predicate removed on ext038_ops_records and property_access_events.

## 4. Shell-mount work (NOT DONE, needs owner)

Panels are bound only in navigation modules: src/navigation/remaining038Bindings.ts, v4FinalBatch1.ts, v4FinalBatch2.ts, v4WiredChunkA.ts. They are not referenced under src/views/. The shell (src/views/ProductShellView.tsx) was off-limits this turn, so whether each destination renders in the live shell is unverified for all 14. Owner action: confirm that the shell mounts each destination id to its panel, and add any missing mounts.

## 5. Not included

- Razorpay, MSG91, DigiLocker, and payout or settlement destinations (external vendor credentials): excluded by policy.
- The 118 NOT_LIVE_FORCE_RLS destinations. Most depend on tables that do not exist live (for example atithi_product_v1.shift_closes). Those need migrations, which are off-limits (db/migrations/).
- The 65 NO_DECLARED_ENDPOINT and 28 NO_DECLARED_PANEL destinations need new declarations or panels. Those are product work, not proof work.
