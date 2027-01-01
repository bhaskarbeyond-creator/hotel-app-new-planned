# INTEGRATION_PENDING Route Audit

Scope: the 35 destinations in `src/navigation/manifest.ts` with `deliveryStatus: 'INTEGRATION_PENDING'`.
Audit date: 2027-01-01. Base: `origin/audit/v4-isolated-slices` @ `f3598c6`.

Method: every candidate route was checked against the real router chain in `server/index.ts`
(`url === ...` / `url.startsWith(...)` guards that dispatch before the `/api/v1/` fallback) and against the
handler source (role gates, method gates, path parsing). The adapter map `server/v4IntegrationPendingAdapterMap.ts`
was treated as unverified input only. A destination is wired into `server/v4IntegrationPendingMatrix.test.ts`
only when its route is mounted, its role gates are read from code, and the matrix probes pass.

## Summary

| Bucket | Count |
|---|---|
| Total `INTEGRATION_PENDING` destinations | 35 |
| Verified and wired into the matrix (probes pass, no gaps) | 3 |
| Not wired: candidate found but semantic mismatch, or not verified | 32 |

Surface split: ADMIN 2, BUYER 8, AGENCY 7, WORKER 8, PUBLIC 10.

## Count reconciliation

- The brief's "22 `MISSING_ROUTE_MAPPING`" is not a pending count. It is the number of **WIRED** destinations
  that have no `RouteSpec`. The matrix's first assertion, `Every WIRED destination must resolve to a mounted,
  401-protected backend route`, reports `22 !== 0` for them. Those WIRED entries are outside this task and are
  listed under "Remaining blockers" below.
- The pending count was 35 before this change, and all 35 reported `MISSING_ROUTE_MAPPING`. It is 32 after wiring 3.
- The earlier note "BUYER 10" was a miscount. The correct BUYER count is 8.

## Verified and wired (3)

| Destination | Route (method path) | Handler | Mount | Role gates (from code) | Verdict |
|---|---|---|---|---|---|
| `worker.schedule.offers` | `GET /api/v1/standby-callouts/offers/mine` | `server/standbyCalloutsApi.ts:1100` (`isOffersMine && method === 'GET'`), 403 for non-WORKER at :1102 | `server/index.ts:1170` (`startsWith('/api/v1/standby-callouts/')`) | allowed WORKER; denied ADMIN, BUYER, AGENCY | VERIFIED |
| `buyer.approvals.pending-reports` | `GET /api/v1/approvals/queue` | `server/unifiedApprovalsApi.ts:728` (queue route), WORKER 403 at :718 | `server/index.ts:1038` (`url === '/api/v1/approvals/queue'`) | allowed BUYER, ADMIN, AGENCY; denied WORKER. Buyer results are property-scoped. | VERIFIED. The kind filter covers BOOKING_CORRECTION, WORKER_SWAP, SHIFT_QUOTE, which matches "corrections, swaps, and quotes". |
| `admin.approvals.inbox` | `GET /api/v1/approvals/queue` | same as above | same as above | allowed ADMIN, BUYER, AGENCY; denied WORKER | **PARTIAL**. The queue has kinds BOOKING_CORRECTION, TENANT_FEATURE_FLAG, AGENCY_COMPLIANCE_DOC, DISPUTE_RESOLUTION, WORKER_SWAP, SHIFT_QUOTE. It has no report or OT kind, so "reports" and "OT" from the manifest description are not covered. |

Approval kinds are read from `APPROVAL_KINDS` in `server/unifiedApprovalsApi.ts:59-66`.

## Not wired (32)

Nothing below is wired. Either a candidate was checked and does not match, or no verified route was found.
Where the adapter map names a candidate, it is listed as an unverified claim. "No verified route" means this audit
did not locate a mounted handler that matches. It does not claim that no such route exists anywhere in the codebase.

### Checked and rejected

| Destination | Candidate | Reason not wired |
|---|---|---|
| `admin.compliance.vendor-docs` | `GET /api/v1/readiness-views/agency/compliance-vault` (`server/waveMApi.ts:268`, `isComplianceVault` at :357) | It is a generic `doc_type` vault. No PF, ESIC, or licence-specific logic is in the handler. The destination claims PF/ESIC/licence validity tracking, which is not verified. |
| `agency.vault.pf-esic` | same compliance-vault route | same reason |
| `agency.settlements.summary` | `GET /api/v1/final-views/agency/payout-ledger` (`server/waveNApi.ts:278`) | It lists ACCEPTED shift quotes with shift-close status. It is not a settlement-batch view. Adapter claim: EXTERNAL_503. |
| `buyer.home.today-shifts` | adapter claim `GET /api/v1/portals/buyer/banquets` (`waveKApi.ts`) | Banquet listing, not a live shift roster. Adapter tag PATH_MISMATCH. |
| `worker.scan.offline-queue` | `GET /api/wave-r/offline-queue-status` (`server/waveRApi.ts:596`) | Public, with no 401 possible. It returns CLOCK_QR allowlist metadata, not a queue. |

### Public (10). No authenticated route verified.

All 10 are public marketing or static content, or a public intake. The matrix requires a 401 for an unauthenticated
probe, so none can pass the invariant as written.

- `public.overview.home`, `public.overview.cities`, `public.overview.zero-fee`, `public.hotels.overview`,
  `public.hotels.demo`, `public.agencies.overview`, `public.security.architecture`, `public.security.audit`,
  `public.pricing.overview`
- `public.access.support`. Candidate `POST /api/v1/public/support-tickets` is mounted (`server/index.ts:713`, `isPublicIntake`).
  It is a public intake, so it cannot satisfy the 401 invariant. Not wired.

Adapter-map claims for the public overview pages point at `/api/wave-r/...`, `/api/wave-s/...`, and other `/api/v1`
routes. They were not verified as matches.

### No verified route in this audit pass

| Surface | Destination | Adapter-map claim (unverified) |
|---|---|---|
| BUYER | `buyer.home.shift-feed` | `GET /api/v1/day-one/notifications` (PATH_MISMATCH) |
| BUYER | `buyer.gate.checkouts` | none |
| BUYER | `buyer.gate.supervisor-pad` | `GET /api/v1/pilot-ops/shift-closes` (PATH_MISMATCH) |
| BUYER | `buyer.invoices.payment-status` | none |
| BUYER | `buyer.compliance.records` | none |
| BUYER | `buyer.compliance.muster-archive` | `GET /api/v1/bookings/:id/attendance-summary` (PATH_MISMATCH) |
| AGENCY | `agency.dispatch.board` | `GET /api/v1/portals/agency/bookings` (PATH_MISMATCH) |
| AGENCY | `agency.dispatch.transport` | `GET /api/v1/pilot-ops/shift-alerts` (MISSING_DTO) |
| AGENCY | `agency.dispatch.reports` | `GET /api/v1/bookings/:id/reports` (MOUNTED_MATCHED) |
| AGENCY | `agency.vault.licences` | none |
| AGENCY | `agency.vault.insurance` | none |
| WORKER | `worker.scan.receipts` | none |
| WORKER | `worker.scan.fallback` | none |
| WORKER | `worker.scan.history` | none |
| WORKER | `worker.earnings.statements` | none |
| WORKER | `worker.earnings.zero-fee` | none |
| WORKER | `worker.earnings.status` | none |
| ADMIN | `admin.approvals.inbox` | (wired as PARTIAL, see above) |

Adapter-map rows that are already marked `MOUNTED_MATCHED` in the map are still unverified claims here.
They were not copied into the matrix.

## Remaining blockers

The matrix test still fails (0 pass, 1 fail). The failure is not caused by the 32 pending destinations alone.

| Source | Count | Gap |
|---|---|---|
| `integrationPendingGaps` | 32 | `MISSING_ROUTE_MAPPING` |
| `wiredRouteGaps` (WIRED, pre-existing) | 22 | `MISSING_ROUTE_MAPPING` (no `RouteSpec`; fails the first assertion `22 !== 0`) |
| `wiredRouteGaps` (WIRED, pre-existing) | 9 | `MISSING_ZOD_SCHEMA` |
| `wiredRouteGaps` (WIRED, pre-existing) | 3 | `RBAC_*_EXPECTED_403_GOT_200` on `admin.governance.overview` (`waveFApi.ts`, `/api/v1/governance/policy-approvals`) |

Passing the matrix would require wiring or downgrading the 22 WIRED destinations without a route (a manifest
change). That is outside this task, and the user's rules forbid changing WIRED status without verification.
It would also require resolving the 32 pending gaps above. The test is not weakened, and no assertion was changed.

## Files changed by this audit

- `server/v4IntegrationPendingMatrix.test.ts`: three `DESTINATION_ID_ROUTE_MATRIX` entries added (`worker.schedule.offers`,
  `buyer.approvals.pending-reports`, `admin.approvals.inbox`). No assertion or existing entry was changed.
- `docs/INTEGRATION_PENDING_ROUTE_AUDIT.md`: this file.

Not changed: `src/domain/waveCClient.ts`, `package-lock.json`, `ui-kit/tokens/web.css`, `scripts/ui-rollout-baseline.json`,
and `src/navigation/manifest.ts`.
