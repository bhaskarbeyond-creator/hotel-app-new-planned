# CPO 202-214 PROMOTION EVIDENCE PACK (read-only)

Scope: evidence pack for the 12 code-blocked INTEGRATION_PENDING destination IDs named in
CPO Directive #001. This change adds only this document plus its exact-blob pin in
scripts/audit-inherited-exact-blobs.json. Zero edits under src/, server/, manifest.ts, or
any frozen blob.

Base commit  : 917e5f88a4d38ed2e05fe5924b7d7eb25beb5c1f (origin/audit/v4-isolated-slices, fetched tip)
Branch       : arena/3171e3d4-hotel-app-new-planned
Ground truth : src/navigation/manifest.ts (NAVIGATION_MANIFEST, 288 destinations)

## 1. Census and scope

Manifest census at base (src/navigation/manifest.ts): WIRED 202 | NOT_AVAILABLE 43 |
INTEGRATION_PENDING 19 | STATIC_LOCAL 24.

The 19 INTEGRATION_PENDING IDs are: admin.compliance.vendor-docs, buyer.invoices.payment-status,
agency.vault.licences, agency.vault.pf-esic, agency.vault.insurance, agency.settlements.summary,
worker.earnings.status, and the 12 in this pack. In scope = 10 PUBLIC + 2 WORKER.
Out of scope pending = 7 (named above).

## 2. Status rule

READY   = a mounted backend route exists for the ID, a real PG16 or static suite covers it,
          and negative-role / tenant / failure evidence exists. Promotion then needs a
          manifest plus verification-evidence change, not new backend code.
BLOCKER = the only route is in the /api/v1/pending/* read-model family, which
          server/index.ts:1390 marks "Backend-only pending read models. Do not promote
          manifest/UI verification status", or no mounted route exists.
          A route that exists and is fully covered is still a BLOCKER when the serving
          module carries the "Do not promote manifest/UI verification status" instruction:
          1390:      // Backend-only pending read models. Do not promote manifest/UI verification status.

## 3. Evidence table (12 IDs)

| ID | Surface | Real API route (mount evidence) | Test suite | Negative-role / tenant / failure ref | UI panel path | Status |
|---|---|---|---|---|---|---|
| worker.earnings.statements | WORKER | GET /api/v1/pending/worker/earnings/statements (mount server/index.ts:1393, dispatch :1405; probe server/v4IntegrationPendingMatrix.test.ts:558-560). Promoted sibling GET /api/v1/finance-controls/worker-statements (server/financeControlsApi.ts:2416-2417, WORKER own-scope + ADMIN, keyset, Rs.0 fee) | PG16 server/v4PendingBuyerWorker.pg16.test.ts:257 (own-scope payout id rows); static server/v4WorkerEarningsZeroFee.test.ts, server/v4Batch7WorkerProof.pg16.test.ts | matrix RBAC row :558-560; tenant fixture TENANT_A :39; server/v4TenantRbacMatrix.test.ts; server/v4TenantIsolationFuzz.test.ts | src/navigation/gm25Registry.ts:23 to src/components/gm25/payments/WorkerEarningsStatementsPanel.tsx (data-testid gm25-worker-earnings-statements) | BLOCKER |
| worker.earnings.zero-fee | WORKER | GET /api/v1/pending/worker/earnings/zero-fee (mount server/index.ts:1393, dispatch :1405; probe server/v4IntegrationPendingMatrix.test.ts:567-569). Zero-fee invariant is inherited from payout/earnings APIs (server/v4IntegrationPendingAdapterMap.ts:387-393), with no dedicated pledge DTO | PG16 server/v4PendingBuyerWorker.pg16.test.ts:258 (zero-fee row ids); static server/v4WorkerEarningsZeroFee.test.ts; server/v4PayoutOutboxZeroFee.test.ts | matrix RBAC row :567-569; tenant fixture :39; server/v4TenantRbacMatrix.test.ts | src/navigation/gm25Registry.ts:24 to src/components/gm25/payments/WorkerEarningsZeroFeePanel.tsx (data-testid gm25-worker-earnings-zero-fee) | BLOCKER |
| public.overview.home | PUBLIC | GET /api/v1/public/catalog/public.overview.home and GET /api/v1/public/catalog (public catalog surface; server/index.ts:1388:      if (url.startsWith('/api/v1/public/catalog') && handlePendingPublicRequest(req, res)) return;  server/v4DeploymentSmokeCheck.ts:9: *   2. `GET /api/v1/public/catalog`   -> HTTP `200`, valid non-empty JSON catalog,) | static server/v4PendingPublicApi.test.ts:31-33 (PP-01 all 9 destinations); server/v4Gm25Public10.test.ts:29 (destination list) | public contract = no 401/RBAC by design (matrix :58-60); security headers :120; server/v4SecurityHeadersGuard.test.ts, server/v4OneShotSecurity.test.ts | src/navigation/gm25Registry.ts:31 to src/components/gm25/public/PublicHomeLandingPanel.tsx (data-testid public-home-landing-panel) | BLOCKER |
| public.overview.cities | PUBLIC | GET /api/v1/public/catalog/public.overview.cities (catalog surface) | static server/v4PendingPublicApi.test.ts:136 (cities payload); server/v4Gm25Public10.test.ts:78 | failure slugs :95-102 (unknown.slug, __proto__, constructor, toString, %2e%2e%2fsecret, extra segment, %ZZinvalid, %00); security headers :120 | src/navigation/gm25Registry.ts:38 to src/components/gm25/public/PublicCitiesCoveragePanel.tsx (data-testid public-cities-coverage-panel) | BLOCKER |
| public.overview.zero-fee | PUBLIC | GET /api/v1/public/catalog/public.overview.zero-fee (catalog surface, pledge copy) | static server/v4PendingPublicApi.test.ts:31-33 (Rs.0 worker pledge asserted); server/v4Gm25Public10.test.ts:57 | failure slugs :95-102; security headers :120; server/v4SecurityHeadersGuard.test.ts | src/navigation/gm25Registry.ts:35 to src/components/gm25/public/PublicWorkersZeroFeePanel.tsx (data-testid public-workers-zero-fee-panel) | BLOCKER |
| public.hotels.overview | PUBLIC | GET /api/v1/public/catalog/public.hotels.overview (catalog surface) | static server/v4PendingPublicApi.test.ts:65-68 (PP-02 allowlisted slugs); server/v4Gm25Public10.test.ts:43 | failure slugs :95-102; security headers :120; server/v4OneShotSecurity.test.ts | src/navigation/gm25Registry.ts:33 to src/components/gm25/public/PublicHotelsSolutionsPanel.tsx (data-testid public-hotels-solutions-panel) | BLOCKER |
| public.hotels.demo | PUBLIC | POST /api/v1/public/demo-requests (server/index.ts:925 isPublicIntake; same-origin CSRF gate server/index.ts:928) | PG16 server/publicIntakePg16.test.ts:447 (D1-D10 demo-requests); static server/v4Gm25Public10.test.ts:36 | CSRF/same-origin rejection server/index.ts:928; D-series invalid payload cases server/publicIntakePg16.test.ts; server/v4SecurityHeadersGuard.test.ts | src/navigation/gm25Registry.ts:32 to src/components/gm25/public/PublicHotelsDemoPanel.tsx (data-testid public-hotels-demo-panel; still renders public-demo-unwired-note) | READY |
| public.agencies.overview | PUBLIC | GET /api/v1/public/catalog/public.agencies.overview (catalog surface) | static server/v4PendingPublicApi.test.ts:65-68; server/v4Gm25Public10.test.ts:50 | failure slugs :95-102; security headers :120 | src/navigation/gm25Registry.ts:34 to src/components/gm25/public/PublicAgenciesOverviewPanel.tsx (data-testid public-agencies-overview-panel) | BLOCKER |
| public.security.architecture | PUBLIC | GET /api/v1/public/catalog/public.security.architecture (catalog surface) | static server/v4PendingPublicApi.test.ts:65-68; server/v4Gm25Public10.test.ts:71 | failure slugs :95-102; server/v4StaticSecurityAudit.test.ts; server/v4SecurityHeadersGuard.test.ts | src/navigation/gm25Registry.ts:37 to src/components/gm25/public/PublicTrustSecurityPanel.tsx (data-testid public-trust-security-panel) | BLOCKER |
| public.security.audit | PUBLIC | GET /api/v1/public/catalog/public.security.audit (catalog surface) | static server/v4PendingPublicApi.test.ts:65-68; server/v4Gm25Public10.test.ts:64 | failure slugs :95-102; server/v4Gm25SecurityAudit.test.ts; server/v4StaticSecurityAudit.test.ts | src/navigation/gm25Registry.ts:36 to src/components/gm25/public/PublicTrustCompliancePanel.tsx (data-testid public-trust-compliance-panel) | BLOCKER |
| public.pricing.overview | PUBLIC | GET /api/v1/public/catalog/public.pricing.overview (catalog surface) | static server/v4PendingPublicApi.test.ts:65-68; server/v4Gm25Public10.test.ts:92 | failure slugs :95-102; security headers :120 | src/navigation/gm25Registry.ts:40 to src/components/gm25/public/PublicPricingOverviewPanel.tsx (data-testid public-pricing-overview-panel) | BLOCKER |
| public.access.support | PUBLIC | POST /api/v1/public/support-tickets (server/index.ts:925 isPublicIntake; CSRF server/index.ts:928; matrix row server/v4IntegrationPendingMatrix.test.ts:1004-1006) | static server/v4PublicSupportTicketGuard.test.ts; server/v4Gm25Public10.test.ts:85 | matrix public-route row :1004-1006 (no 401/RBAC by design, :58-60); CSRF rejection server/index.ts:928 | src/navigation/gm25Registry.ts:39 to src/components/gm25/public/PublicContactSupportPanel.tsx (data-testid public-contact-support-panel) | READY |

## 4. Blockers

- The 8 public catalog surfaces (public.overview.home, public.overview.cities, public.overview.zero-fee, public.hotels.overview, public.agencies.overview, public.security.architecture, public.security.audit, public.pricing.overview): the catalog route is
  mounted (server/index.ts:1388) and covered by server/v4PendingPublicApi.test.ts, but it is
  served by the pending-public read model, whose module carries the "Do not promote
  manifest/UI verification status" instruction (1390:      // Backend-only pending read models. Do not promote manifest/UI verification status.). Remediation: re-home the
  public catalog out of the pending family, or have the owner lift the instruction for
  the public surface. No new backend code is needed, the route and tests already exist.

- worker.earnings.statements: the only earnings-statements route for this ID is
  GET /api/v1/pending/worker/earnings/statements, inside the family that server/index.ts:1390
  forbids promoting from. Remediation: re-point the panel at the promoted route
  GET /api/v1/finance-controls/worker-statements (server/financeControlsApi.ts:2416), which
  already has WORKER own-scope RBAC and PG16 payout-row coverage. No manifest change until then.
- worker.earnings.zero-fee: no dedicated zero-fee pledge route or DTO exists (adapter map
  :387-393 records the invariant but no DTO). Remediation: add a pledge read model on the
  same pending-worker read path, or serve the pledge from the promoted earnings-summary
  route /api/v1/portals/worker/earnings-summary. Until then the ID stays INTEGRATION_PENDING.

## 5. No double-count reconciliation

The 4 WORKER STATIC_LOCAL routes are a different bucket and are NOT part of the 12:
worker.shift.reporting, worker.scan.tips, worker.safety.guidelines, worker.safety.respect
(WORKER rows with deliveryStatus STATIC_LOCAL, count = 4 in src/navigation/manifest.ts;
docs/FINAL_86_STUB_DISPOSITION_MATRIX.md:234 classifies them as C0 static copy held on
PENDING_LEGAL_COPY_REVIEW). They are not code-blocked and are not among the 19
INTEGRATION_PENDING IDs, so they are excluded from the 12 and from every count below.
No ID appears in both buckets.

Pack totals: 12 = 2 READY + 10 BLOCKER. STATIC_LOCAL rows counted in this pack: 0.
Other INTEGRATION_PENDING rows counted here: 0 (the 7 out-of-scope IDs are named, not counted).

## 6. Reproduce and scope

  grep -rn "public/catalog" server/ | head
  grep -n "earnings" server/v4PendingBuyerWorker.pg16.test.ts
  grep -n "pending/worker" server/index.ts
  ls src/components/gm25/public src/components/gm25/payments
  node scripts/check-secrets.mjs

Scope statement: this commit changes exactly two paths, this document and
scripts/audit-inherited-exact-blobs.json (one added pin entry, count 1048 to 1049).
Zero edits under src/, server/, db/, ui-kit/; src/navigation/manifest.ts is read-only here.
