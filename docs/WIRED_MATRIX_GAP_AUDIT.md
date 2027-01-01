# WIRED Matrix Gap Audit

Source of truth: `server/v4IntegrationPendingMatrix.test.ts` (`DESTINATION_ID_ROUTE_MATRIX`), run against `src/navigation/manifest.ts`.

## Manifest totals (288 destinations)

| Status | Count |
|---|---|
| WIRED | 72 |
| WIRED-UNVERIFIED | 72 |
| INTEGRATION_PENDING | 35 |
| NOT_AVAILABLE | 155 |

## WIRED route gaps: 22 before, 0 after

Before this change the matrix reported 22 WIRED destinations with `MISSING_ROUTE_MAPPING`. Each one now has a `DESTINATION_ID_ROUTE_MATRIX` entry that points at a mounted endpoint already used by the UI panel for its legacy tab. Roles come from the handler's real gates. No entry was invented and no expectation was relaxed.

| Destination | Legacy tab | Mounted endpoint | Allowed roles | Denied roles |
|---|---|---|---|---|
| admin.team-leads.roster | captain-roster | `/api/v1/standby-callouts/reliability?view=captains` | ADMIN, BUYER, AGENCY | WORKER |
| admin.team-leads.ratings | captain-reliability | `…/reliability?view=tier` | ADMIN, AGENCY | BUYER, WORKER |
| admin.team-leads.coverage | zone-coverage | `…/reliability?view=coverage` | ADMIN, BUYER, AGENCY | WORKER |
| buyer.leads.preferred | preferred-captains | `…/reliability?view=captains` | BUYER, ADMIN, AGENCY | WORKER |
| buyer.leads.feedback | captain-feedback | `…/reliability?view=feedback` | BUYER, ADMIN, AGENCY | WORKER |
| buyer.agencies.directory | approved-agencies | `…/reliability?view=partners` | BUYER, ADMIN | AGENCY, WORKER |
| agency.home.sla-health | agency-sla | `…/reliability?view=sla` | AGENCY, ADMIN | BUYER, WORKER |
| agency.dispatch.no-show | no-show-desk | `…/reliability?view=captains` | AGENCY, ADMIN, BUYER | WORKER |
| agency.leads.assignments | captain-assignments | `…/reliability?view=captains` | AGENCY, ADMIN, BUYER | WORKER |
| agency.leads.performance | captain-performance | `…/reliability?view=coverage` | AGENCY, ADMIN, BUYER | WORKER |
| agency.reliability.hotels | hotel-feedback | `…/reliability?view=feedback` | AGENCY, ADMIN, BUYER | WORKER |
| agency.reliability.tier | standing-tier | `…/reliability?view=tier` | AGENCY, ADMIN | BUYER, WORKER |
| agency.standby.callouts | rapid-callouts | `/api/v1/standby-callouts/batches` | AGENCY, ADMIN, BUYER | WORKER |
| agency.standby.confirmations | confirmation-queue | `/api/v1/standby-callouts/batches` | AGENCY, ADMIN, BUYER | WORKER |
| agency.standby.history | standby-history | `/api/v1/standby-callouts/batches` | AGENCY, ADMIN, BUYER | WORKER |
| agency.standby.zones | standby-zones | `/api/v1/standby-callouts/zones` | AGENCY, ADMIN, BUYER | WORKER |
| admin.command.incidents | safety-incidents | `/api/v1/safety/incidents` | ADMIN, BUYER, AGENCY, WORKER (row-scoped) | none |
| buyer.leads.incidents | safety-incidents | `/api/v1/safety/incidents` | BUYER, ADMIN, AGENCY, WORKER (row-scoped) | none |
| agency.leads.escalations | safety-incidents | `/api/v1/safety/incidents` | AGENCY, ADMIN, BUYER, WORKER (row-scoped) | none |
| buyer.compliance.dpdp | dpdp-privacy | `/api/v1/safety/dpdp` | all four roles (row-scoped) | none |
| worker.trust.consent | dpdp-privacy | `/api/v1/safety/dpdp` | all four roles (row-scoped) | none |
| worker.appeals.open | worker-appeals-open | `/api/v1/safety/appeals` | WORKER, ADMIN | BUYER, AGENCY |

Gate sources:
- Reliability views: `isViewAllowedForRole` in `server/teamReliabilityApi.ts`. The view for each legacy tab comes from `initialView` in `src/views/ProductShellView.tsx`. Tabs without an explicit view default to `captains`.
- Batches and zones: `server/standbyCalloutsApi.ts`. WORKER is denied (403). Other roles are scoped by tenant.
- Safety incidents and DPDP: `server/safetySosApi.ts`. Each role is row-scoped. An inactive caller gets a 403, but no role is denied outright.
- Appeals: `server/safetySosApi.ts`, `requireRole` WORKER or ADMIN, otherwise 403.

## Verification scope

Checked by the matrix for each entry:
- The mount token appears in `server/index.ts`.
- The handler has a static role guard.
- Unauthenticated requests return 401.
- The primary allowed role does not get 404 or an HTML fallback.
- Every denied role returns 403.

Not checked by the matrix, and so not claimed:
- The 200 JSON contract. `expectedSuccessStatus` is not set, because these responses do not have the `screenKey`/`destinationId` plus `items` shape that the pending contract requires.
- Reachability for every allowed role. Only the primary allowed role is probed for 404.
- Live PostgreSQL behavior. The audit uses an offline mock pool. Live coverage lives in the existing PG16 suites.

## INTEGRATION_PENDING gaps still open: 10 (all public)

The matrix still fails on these 10 ids, all with `MISSING_ROUTE_MAPPING`:

public.overview.home, public.overview.cities, public.overview.zero-fee, public.hotels.overview, public.hotels.demo, public.agencies.overview, public.security.architecture, public.security.audit, public.pricing.overview, public.access.support.

The public catalog is served at `/api/v1/public/catalog/` (`server/v4PendingPublicApi.ts`) and is unauthenticated by design. The audit requires a 401 for unauthenticated probes, so these entries cannot pass without relaxing that rule. Relaxing it would weaken the audit, so these stay unmapped. `public.access.support` is not in the public catalog at all.
