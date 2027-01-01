/**
 * AtithiOps V4 — Integration Pending Adapter Map (35 Destinations)
 *
 * Pure, zero-dependency TypeScript registry mapping all 35 Pan-India / GM25
 * bridge destinations (25 GM25 operational + 10 Public portal) to:
 *   - real mounted HTTP path in `server/`
 *   - HTTP method (`GET` | `POST` | `PUT` | `PATCH` | `DELETE`)
 *   - strictly scoped operational roles (`ADMIN` | `BUYER` | `AGENCY` | `WORKER` — ZERO `SYSTEM`)
 *   - client Zod schema reference in `src/domain/*Client.ts` (or `null` when missing)
 *   - honest gap tag (`MOUNTED_MATCHED` | `PATH_MISMATCH` | `MISSING_DTO` | `EXTERNAL_503`)
 *
 * Snapshot note:
 *   `server/v4IntegrationPendingMatrix.test.ts` is not present in this workspace snapshot
 *   (current `src/navigation/manifest.ts` counts: 63 WIRED / 0 INTEGRATION_PENDING / 225 NOT_AVAILABLE).
 *   This module bridges the canonical 35-destination catalog (`ALL_PAN_INDIA_DESTINATION_IDS`:
 *   25 `GM25_DESTINATION_IDS` + 10 `PUBLIC_DESTINATION_IDS`) against the live `server/` routers
 *   and `src/domain/*Client.ts` Zod schemas.
 */

export type AllowedOperationalRole = 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER';
export type AdapterHttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export type AdapterGapTag = 'MOUNTED_MATCHED' | 'PATH_MISMATCH' | 'MISSING_DTO' | 'EXTERNAL_503';
export type DestinationGroup = 'GM25_OPERATIONAL' | 'PUBLIC_PORTAL';

export interface IntegrationPendingAdapterEntry {
  readonly destinationId: string;
  readonly group: DestinationGroup;
  readonly httpPath: string;
  readonly httpMethod: AdapterHttpMethod;
  readonly allowedRoles: readonly AllowedOperationalRole[];
  readonly zodSchemaRef: string | null;
  readonly gapTag: AdapterGapTag;
  readonly serverSourceFile: string;
  readonly notes: string;
}

export const EXPECTED_BRIDGE_DESTINATION_COUNT = 35 as const;

export const ALLOWED_OPERATIONAL_ROLES: readonly AllowedOperationalRole[] = Object.freeze([
  'ADMIN',
  'BUYER',
  'AGENCY',
  'WORKER',
]);

const ALLOWED_ROLE_SET: ReadonlySet<string> = new Set<AllowedOperationalRole>(ALLOWED_OPERATIONAL_ROLES);
const ALLOWED_METHOD_SET: ReadonlySet<string> = new Set<AdapterHttpMethod>([
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
]);
const ALLOWED_GAP_TAG_SET: ReadonlySet<string> = new Set<AdapterGapTag>([
  'MOUNTED_MATCHED',
  'PATH_MISMATCH',
  'MISSING_DTO',
  'EXTERNAL_503',
]);

function freezeEntry(entry: IntegrationPendingAdapterEntry): IntegrationPendingAdapterEntry {
  return Object.freeze({
    ...entry,
    allowedRoles: Object.freeze([...entry.allowedRoles]),
  });
}

export const INTEGRATION_PENDING_ADAPTER_MAP: readonly IntegrationPendingAdapterEntry[] = Object.freeze([
  // -------------------------------------------------------------------------
  // 25 GM25 Operational Destinations
  // -------------------------------------------------------------------------
  freezeEntry({
    destinationId: 'buyer.home.today-shifts',
    group: 'GM25_OPERATIONAL',
    httpPath: '/api/v1/portals/buyer/banquets',
    httpMethod: 'GET',
    allowedRoles: ['BUYER', 'ADMIN'],
    zodSchemaRef: 'src/domain/waveKClient.ts#buyerBanquetsResponseSchema',
    gapTag: 'PATH_MISMATCH',
    serverSourceFile: 'server/waveKApi.ts',
    notes: 'Mounted banquets view returns booking summary; dedicated per-hall checked-in/standby today-shifts endpoint not yet mounted.',
  }),
  freezeEntry({
    destinationId: 'buyer.home.shift-feed',
    group: 'GM25_OPERATIONAL',
    httpPath: '/api/v1/day-one/notifications',
    httpMethod: 'GET',
    allowedRoles: ['BUYER', 'ADMIN'],
    zodSchemaRef: 'src/domain/waveQClient.ts#notificationsResponseSchema',
    gapTag: 'PATH_MISMATCH',
    serverSourceFile: 'server/waveQApi.ts',
    notes: 'Caller-scoped notification feed exists; specialized chronological gate & shift confirmation timeline path is not mounted.',
  }),
  freezeEntry({
    destinationId: 'agency.dispatch.board',
    group: 'GM25_OPERATIONAL',
    httpPath: '/api/v1/portals/agency/bookings',
    httpMethod: 'GET',
    allowedRoles: ['AGENCY', 'ADMIN'],
    zodSchemaRef: 'src/domain/waveKClient.ts#agencyBookingsResponseSchema',
    gapTag: 'PATH_MISMATCH',
    serverSourceFile: 'server/waveKApi.ts',
    notes: 'Agency bookings list exists; seat-by-seat dispatch board projection needs a dedicated roster-board route.',
  }),
  freezeEntry({
    destinationId: 'agency.dispatch.transport',
    group: 'GM25_OPERATIONAL',
    httpPath: '/api/v1/pilot-ops/shift-alerts',
    httpMethod: 'GET',
    allowedRoles: ['AGENCY', 'ADMIN'],
    zodSchemaRef: null,
    gapTag: 'MISSING_DTO',
    serverSourceFile: 'server/pilotOpsApi.ts',
    notes: 'Shift alerts track arrival status, but reporting logistics/transport ETA and uniform check DTO schema is missing.',
  }),
  freezeEntry({
    destinationId: 'worker.schedule.offers',
    group: 'GM25_OPERATIONAL',
    httpPath: '/api/v1/swap-requests',
    httpMethod: 'GET',
    allowedRoles: ['WORKER', 'ADMIN'],
    zodSchemaRef: null,
    gapTag: 'MISSING_DTO',
    serverSourceFile: 'server/standbyReplacementApi.ts',
    notes: 'Swap requests endpoint is mounted, but no typed response Zod schema is exported in src/domain/*Client.ts.',
  }),
  freezeEntry({
    destinationId: 'buyer.gate.supervisor-pad',
    group: 'GM25_OPERATIONAL',
    httpPath: '/api/v1/pilot-ops/shift-closes',
    httpMethod: 'POST',
    allowedRoles: ['BUYER', 'ADMIN'],
    zodSchemaRef: 'src/domain/waveBClient.ts#financeShiftCloseRecordSchema',
    gapTag: 'PATH_MISMATCH',
    serverSourceFile: 'server/waveBApi.ts',
    notes: 'Shift close POST restricts FINANCE_APPROVED to ADMIN; buyer digital duty-manager muster pad route is unmounted.',
  }),
  freezeEntry({
    destinationId: 'buyer.approvals.pending-reports',
    group: 'GM25_OPERATIONAL',
    httpPath: '/api/v1/approvals/queue',
    httpMethod: 'GET',
    allowedRoles: ['BUYER', 'ADMIN'],
    zodSchemaRef: null,
    gapTag: 'MISSING_DTO',
    serverSourceFile: 'server/unifiedApprovalsApi.ts',
    notes: 'Unified approvals queue is mounted with BUYER scoping, but no browser Zod response schema exists in src/domain/*Client.ts.',
  }),
  freezeEntry({
    destinationId: 'agency.dispatch.reports',
    group: 'GM25_OPERATIONAL',
    httpPath: '/api/v1/bookings/:id/reports',
    httpMethod: 'POST',
    allowedRoles: ['AGENCY', 'ADMIN'],
    zodSchemaRef: 'src/domain/productApiClient.ts#reportMutationResponseSchema',
    gapTag: 'MOUNTED_MATCHED',
    serverSourceFile: 'server/productApi.ts',
    notes: 'Mounted shift report submission endpoint with server-computed verifiedHeadcount and reportMutationResponseSchema.',
  }),
  freezeEntry({
    destinationId: 'admin.approvals.inbox',
    group: 'GM25_OPERATIONAL',
    httpPath: '/api/v1/approvals/queue',
    httpMethod: 'GET',
    allowedRoles: ['ADMIN'],
    zodSchemaRef: null,
    gapTag: 'MISSING_DTO',
    serverSourceFile: 'server/unifiedApprovalsApi.ts',
    notes: 'Admin unified approvals inbox endpoint is mounted, missing exported Zod queue schema in src/domain/*Client.ts.',
  }),
  freezeEntry({
    destinationId: 'buyer.compliance.muster-archive',
    group: 'GM25_OPERATIONAL',
    httpPath: '/api/v1/bookings/:id/attendance-summary',
    httpMethod: 'GET',
    allowedRoles: ['BUYER', 'ADMIN'],
    zodSchemaRef: 'src/domain/productApiClient.ts#bookingAttendanceSummaryResponseSchema',
    gapTag: 'PATH_MISMATCH',
    serverSourceFile: 'server/attendanceCoverageApi.ts',
    notes: 'Single-booking attendance summary is mounted; cross-event historical muster archive search endpoint is not mounted.',
  }),
  freezeEntry({
    destinationId: 'buyer.home.quick-rebook',
    group: 'GM25_OPERATIONAL',
    httpPath: '/api/v1/core-ops/bookings',
    httpMethod: 'POST',
    allowedRoles: ['BUYER', 'ADMIN'],
    zodSchemaRef: 'src/domain/wavePClient.ts#createBookingResponseSchema',
    gapTag: 'PATH_MISMATCH',
    serverSourceFile: 'server/wavePApi.ts',
    notes: 'Core booking creation exists; clone-prior-event quick-rebook route is not yet mounted for v4BuyerRebookContract.',
  }),
  freezeEntry({
    destinationId: 'buyer.bookings.quotes',
    group: 'GM25_OPERATIONAL',
    httpPath: '/api/v1/ops-views/buyer/event-quotes',
    httpMethod: 'GET',
    allowedRoles: ['BUYER', 'ADMIN'],
    zodSchemaRef: 'src/domain/waveLClient.ts#eventQuotesResponseSchema',
    gapTag: 'MOUNTED_MATCHED',
    serverSourceFile: 'server/waveLApi.ts',
    notes: 'Mounted read-only quote comparison endpoint scoped to BUYER property / ADMIN.',
  }),
  freezeEntry({
    destinationId: 'buyer.gate.detail',
    group: 'GM25_OPERATIONAL',
    httpPath: '/api/v1/bookings/:id',
    httpMethod: 'GET',
    allowedRoles: ['BUYER', 'ADMIN'],
    zodSchemaRef: 'src/domain/productApiClient.ts#bookingDetailResponseSchema',
    gapTag: 'MOUNTED_MATCHED',
    serverSourceFile: 'server/productApi.ts',
    notes: 'Mounted booking detail, seat roster, reports, and gate token workspace.',
  }),
  freezeEntry({
    destinationId: 'buyer.gate.replacements',
    group: 'GM25_OPERATIONAL',
    httpPath: '/api/v1/swap-requests',
    httpMethod: 'GET',
    allowedRoles: ['BUYER', 'ADMIN'],
    zodSchemaRef: null,
    gapTag: 'MISSING_DTO',
    serverSourceFile: 'server/standbyReplacementApi.ts',
    notes: 'Swap requests collection is mounted for BUYER/ADMIN, but lacks a dedicated exported Zod response schema.',
  }),
  freezeEntry({
    destinationId: 'buyer.agencies.scorecards',
    group: 'GM25_OPERATIONAL',
    httpPath: '/api/v1/portals/buyer/agency-reliability',
    httpMethod: 'GET',
    allowedRoles: ['BUYER', 'ADMIN'],
    zodSchemaRef: 'src/domain/waveKClient.ts#agencyReliabilityResponseSchema',
    gapTag: 'MOUNTED_MATCHED',
    serverSourceFile: 'server/waveKApi.ts',
    notes: 'Mounted agency reliability scorecard read-view for BUYER and ADMIN.',
  }),
  freezeEntry({
    destinationId: 'buyer.invoices.overview',
    group: 'GM25_OPERATIONAL',
    httpPath: '/api/v1/commercial/invoices',
    httpMethod: 'GET',
    allowedRoles: ['BUYER', 'ADMIN'],
    zodSchemaRef: 'src/domain/waveEClient.ts#gstInvoicePageSchema',
    gapTag: 'MOUNTED_MATCHED',
    serverSourceFile: 'server/waveEApi.ts',
    notes: 'Mounted Rule 46 GST invoice ledger endpoint with keyset pagination.',
  }),
  freezeEntry({
    destinationId: 'agency.dispatch.detail',
    group: 'GM25_OPERATIONAL',
    httpPath: '/api/v1/bookings/:id/assignments',
    httpMethod: 'PUT',
    allowedRoles: ['AGENCY', 'ADMIN'],
    zodSchemaRef: 'src/domain/productApiClient.ts#assignmentsMutationResponseSchema',
    gapTag: 'MOUNTED_MATCHED',
    serverSourceFile: 'server/productApi.ts',
    notes: 'Mounted atomic non-destructive seat roster assignment endpoint.',
  }),
  freezeEntry({
    destinationId: 'agency.dispatch.no-show',
    group: 'GM25_OPERATIONAL',
    httpPath: '/api/v1/ops-views/agency/attendance-alerts',
    httpMethod: 'GET',
    allowedRoles: ['AGENCY', 'ADMIN'],
    zodSchemaRef: 'src/domain/waveLClient.ts#agencyAlertsResponseSchema',
    gapTag: 'PATH_MISMATCH',
    serverSourceFile: 'server/waveLApi.ts',
    notes: 'Attendance alerts endpoint surfaces late arrivals; no-show standby replacement requires separate /api/v1/swap-requests flow.',
  }),
  freezeEntry({
    destinationId: 'agency.crew.csv-import',
    group: 'GM25_OPERATIONAL',
    httpPath: '/api/v1/core-ops/roster-imports',
    httpMethod: 'POST',
    allowedRoles: ['AGENCY', 'ADMIN'],
    zodSchemaRef: 'src/domain/wavePClient.ts#rosterBatchSingleResponseSchema',
    gapTag: 'MOUNTED_MATCHED',
    serverSourceFile: 'server/wavePApi.ts',
    notes: 'Mounted bulk crew CSV roster import endpoint with masked PII validation.',
  }),
  freezeEntry({
    destinationId: 'agency.vault.pf-esic',
    group: 'GM25_OPERATIONAL',
    httpPath: '/api/v1/readiness-views/agency/compliance-vault',
    httpMethod: 'GET',
    allowedRoles: ['AGENCY', 'ADMIN'],
    zodSchemaRef: 'src/domain/waveMClient.ts#complianceVaultResponseSchema',
    gapTag: 'EXTERNAL_503',
    serverSourceFile: 'server/gm25/gm25EpfoEsicAdapter.ts',
    notes: 'Compliance vault read-view exists, while live EPFO TRRN / ESIC statutory verification fails closed with 503 PROVIDER_UNCONFIGURED when external credentials are absent.',
  }),
  freezeEntry({
    destinationId: 'agency.settlements.summary',
    group: 'GM25_OPERATIONAL',
    httpPath: '/api/v1/final-views/agency/payout-ledger',
    httpMethod: 'GET',
    allowedRoles: ['AGENCY', 'ADMIN'],
    zodSchemaRef: 'src/domain/waveNClient.ts#agencyPayoutLedgerResponseSchema',
    gapTag: 'EXTERNAL_503',
    serverSourceFile: 'server/gm25/gm25AtomicSettlementService.ts',
    notes: 'Agency payout ledger read-view exists, while live bank settlement / RazorpayX webhook clearing fails closed with 503 / PENDING_EXTERNAL_RAZORPAYX without gateway secrets.',
  }),
  freezeEntry({
    destinationId: 'worker.shift.current',
    group: 'GM25_OPERATIONAL',
    httpPath: '/api/v1/portals/worker/shifts',
    httpMethod: 'GET',
    allowedRoles: ['WORKER', 'ADMIN'],
    zodSchemaRef: 'src/domain/waveKClient.ts#workerShiftsResponseSchema',
    gapTag: 'MOUNTED_MATCHED',
    serverSourceFile: 'server/waveKApi.ts',
    notes: 'Mounted caller-scoped worker shift roster endpoint.',
  }),
  freezeEntry({
    destinationId: 'worker.scan.gate',
    group: 'GM25_OPERATIONAL',
    httpPath: '/api/v1/assignments/:id/clock',
    httpMethod: 'POST',
    allowedRoles: ['WORKER', 'AGENCY', 'ADMIN'],
    zodSchemaRef: 'src/domain/productApiClient.ts#clockResponseSchema',
    gapTag: 'MOUNTED_MATCHED',
    serverSourceFile: 'server/productApi.ts',
    notes: 'Mounted single-use purpose-bound gate QR CHECK_IN / CHECK_OUT endpoint.',
  }),
  freezeEntry({
    destinationId: 'worker.earnings.overview',
    group: 'GM25_OPERATIONAL',
    httpPath: '/api/v1/portals/worker/earnings-summary',
    httpMethod: 'GET',
    allowedRoles: ['WORKER', 'ADMIN'],
    zodSchemaRef: 'src/domain/waveKClient.ts#workerEarningsSummarySchema',
    gapTag: 'MOUNTED_MATCHED',
    serverSourceFile: 'server/waveKApi.ts',
    notes: 'Mounted read-only worker earnings summary enforcing ₹0 worker fee forever.',
  }),
  freezeEntry({
    destinationId: 'worker.appeals.submit',
    group: 'GM25_OPERATIONAL',
    httpPath: '/api/v1/disputes/appeals',
    httpMethod: 'POST',
    allowedRoles: ['WORKER', 'ADMIN'],
    zodSchemaRef: 'src/domain/waveIClient.ts#workerAppealSchema',
    gapTag: 'MOUNTED_MATCHED',
    serverSourceFile: 'server/waveIApi.ts',
    notes: 'Mounted zero-fee worker fairness appeal intake endpoint.',
  }),

  // -------------------------------------------------------------------------
  // 10 Public Portal Destinations (no SYSTEM role; mapped to real endpoints)
  // -------------------------------------------------------------------------
  freezeEntry({
    destinationId: 'public.overview.home',
    group: 'PUBLIC_PORTAL',
    httpPath: '/api/wave-r/health-gate',
    httpMethod: 'GET',
    allowedRoles: ['BUYER', 'AGENCY', 'WORKER', 'ADMIN'],
    zodSchemaRef: 'src/domain/waveRClient.ts#healthGateSchema',
    gapTag: 'PATH_MISMATCH',
    serverSourceFile: 'server/waveRApi.ts',
    notes: 'Health-gate returns runtime readiness only; public home portal copy is static L10n with no /api/v1/public/home route.',
  }),
  freezeEntry({
    destinationId: 'public.overview.how-it-works',
    group: 'PUBLIC_PORTAL',
    httpPath: '/api/wave-r/offline-queue-status',
    httpMethod: 'GET',
    allowedRoles: ['BUYER', 'AGENCY', 'WORKER', 'ADMIN'],
    zodSchemaRef: null,
    gapTag: 'MISSING_DTO',
    serverSourceFile: 'server/waveRApi.ts',
    notes: 'Offline queue policy metadata is public, while public how-it-works workflow overview lacks a dedicated content DTO.',
  }),
  freezeEntry({
    destinationId: 'public.overview.cities',
    group: 'PUBLIC_PORTAL',
    httpPath: '/api/wave-s/marketplace/bidding-discovery',
    httpMethod: 'GET',
    allowedRoles: ['BUYER', 'AGENCY', 'ADMIN'],
    zodSchemaRef: 'src/domain/waveSClient.ts#biddingDiscoverySchema',
    gapTag: 'PATH_MISMATCH',
    serverSourceFile: 'server/waveSApi.ts',
    notes: 'City launch discovery endpoint requires an authenticated session; anonymous public cities directory endpoint is not mounted.',
  }),
  freezeEntry({
    destinationId: 'public.overview.zero-fee',
    group: 'PUBLIC_PORTAL',
    httpPath: '/api/v1/portals/worker/earnings-summary',
    httpMethod: 'GET',
    allowedRoles: ['WORKER', 'BUYER', 'AGENCY', 'ADMIN'],
    zodSchemaRef: null,
    gapTag: 'MISSING_DTO',
    serverSourceFile: 'server/waveKApi.ts',
    notes: 'Zero-fee invariant is enforced on payout & earnings APIs, but no dedicated public pledge DTO exists.',
  }),
  freezeEntry({
    destinationId: 'public.hotels.overview',
    group: 'PUBLIC_PORTAL',
    httpPath: '/api/v1/onboarding/profile',
    httpMethod: 'GET',
    allowedRoles: ['BUYER', 'ADMIN'],
    zodSchemaRef: 'src/domain/waveOClient.ts#onboardingProfileGetResponseSchema',
    gapTag: 'PATH_MISMATCH',
    serverSourceFile: 'server/waveOApi.ts',
    notes: 'Hotel onboarding profile endpoint requires BUYER/ADMIN session; public hotels overview page has no unauthenticated route.',
  }),
  freezeEntry({
    destinationId: 'public.agencies.overview',
    group: 'PUBLIC_PORTAL',
    httpPath: '/api/v1/readiness-views/agency/compliance-vault',
    httpMethod: 'GET',
    allowedRoles: ['AGENCY', 'ADMIN'],
    zodSchemaRef: 'src/domain/waveMClient.ts#complianceVaultResponseSchema',
    gapTag: 'PATH_MISMATCH',
    serverSourceFile: 'server/waveMApi.ts',
    notes: 'Agency readiness view requires AGENCY/ADMIN session; public agencies overview has no anonymous backend route.',
  }),
  freezeEntry({
    destinationId: 'public.workers.overview',
    group: 'PUBLIC_PORTAL',
    httpPath: '/api/wave-s/worker/payout-tracker',
    httpMethod: 'GET',
    allowedRoles: ['WORKER', 'ADMIN'],
    zodSchemaRef: 'src/domain/waveSClient.ts#payoutTrackerListSchema',
    gapTag: 'PATH_MISMATCH',
    serverSourceFile: 'server/waveSApi.ts',
    notes: 'Worker payout tracker requires WORKER/ADMIN session; public worker overview has no anonymous backend route.',
  }),
  freezeEntry({
    destinationId: 'public.security.dpdp',
    group: 'PUBLIC_PORTAL',
    httpPath: '/api/v1/pilot-ops/dpdp-consents',
    httpMethod: 'GET',
    allowedRoles: ['BUYER', 'AGENCY', 'WORKER', 'ADMIN'],
    zodSchemaRef: 'src/domain/pilotOpsClient.ts#dpdpConsentRecordSchema',
    gapTag: 'PATH_MISMATCH',
    serverSourceFile: 'server/pilotOpsApi.ts',
    notes: 'DPDP consent endpoint is session-scoped; public DPDP notice renders static statutory copy with no anonymous API.',
  }),
  freezeEntry({
    destinationId: 'public.pricing.overview',
    group: 'PUBLIC_PORTAL',
    httpPath: '/api/v1/final-views/admin/commercial-solver',
    httpMethod: 'GET',
    allowedRoles: ['BUYER', 'AGENCY', 'ADMIN'],
    zodSchemaRef: null,
    gapTag: 'MISSING_DTO',
    serverSourceFile: 'server/waveNApi.ts',
    notes: 'Commercial solver is ADMIN-only aggregate totals; public B2B pricing tier schedule DTO is not mounted.',
  }),
  freezeEntry({
    destinationId: 'public.access.sign-in',
    group: 'PUBLIC_PORTAL',
    httpPath: '/api/v1/auth/login',
    httpMethod: 'POST',
    allowedRoles: ['BUYER', 'AGENCY', 'WORKER', 'ADMIN'],
    zodSchemaRef: 'src/domain/productApiClient.ts#loginResponseSchema',
    gapTag: 'MOUNTED_MATCHED',
    serverSourceFile: 'server/productApi.ts',
    notes: 'Mounted product login endpoint issuing HttpOnly __Host-ao_session cookies for all 4 operational roles.',
  }),
]);

export const INTEGRATION_PENDING_ADAPTER_INDEX: ReadonlyMap<
  string,
  IntegrationPendingAdapterEntry
> = new Map(INTEGRATION_PENDING_ADAPTER_MAP.map((entry) => [entry.destinationId, entry] as const));

export function getAdapterEntry(destinationId: string): IntegrationPendingAdapterEntry | null {
  return INTEGRATION_PENDING_ADAPTER_INDEX.get(destinationId) ?? null;
}

export function getAdapterEntriesByRole(
  role: AllowedOperationalRole
): readonly IntegrationPendingAdapterEntry[] {
  return INTEGRATION_PENDING_ADAPTER_MAP.filter((entry) => entry.allowedRoles.includes(role));
}

export function getAdapterEntriesByGapTag(
  gapTag: AdapterGapTag
): readonly IntegrationPendingAdapterEntry[] {
  return INTEGRATION_PENDING_ADAPTER_MAP.filter((entry) => entry.gapTag === gapTag);
}

export function summarizeAdapterGapCounts(): Readonly<Record<AdapterGapTag, number>> & {
  readonly total: number;
} {
  const counts: Record<AdapterGapTag, number> = {
    MOUNTED_MATCHED: 0,
    PATH_MISMATCH: 0,
    MISSING_DTO: 0,
    EXTERNAL_503: 0,
  };
  for (const entry of INTEGRATION_PENDING_ADAPTER_MAP) {
    counts[entry.gapTag] += 1;
  }
  return Object.freeze({
    ...counts,
    total: INTEGRATION_PENDING_ADAPTER_MAP.length,
  });
}

export function validateIntegrationPendingAdapterMap(
  entries: readonly IntegrationPendingAdapterEntry[] = INTEGRATION_PENDING_ADAPTER_MAP
): { readonly ok: boolean; readonly errors: readonly string[] } {
  const errors: string[] = [];

  if (entries.length !== EXPECTED_BRIDGE_DESTINATION_COUNT) {
    errors.push(
      `Expected exact ${EXPECTED_BRIDGE_DESTINATION_COUNT} destinations, got ${entries.length}`
    );
  }

  const seenIds = new Set<string>();
  for (const entry of entries) {
    if (!entry.destinationId || typeof entry.destinationId !== 'string') {
      errors.push('Missing destinationId');
      continue;
    }
    if (seenIds.has(entry.destinationId)) {
      errors.push(`Duplicate destinationId: ${entry.destinationId}`);
    }
    seenIds.add(entry.destinationId);

    if (!entry.httpPath.startsWith('/api/')) {
      errors.push(`${entry.destinationId}: httpPath must start with /api/`);
    }
    if (!ALLOWED_METHOD_SET.has(entry.httpMethod)) {
      errors.push(`${entry.destinationId}: invalid httpMethod ${String(entry.httpMethod)}`);
    }
    if (!ALLOWED_GAP_TAG_SET.has(entry.gapTag)) {
      errors.push(`${entry.destinationId}: invalid gapTag ${String(entry.gapTag)}`);
    }
    if (!Array.isArray(entry.allowedRoles) || entry.allowedRoles.length === 0) {
      errors.push(`${entry.destinationId}: allowedRoles must be non-empty`);
    } else {
      for (const role of entry.allowedRoles) {
        if ((role as string) === 'SYSTEM' || !ALLOWED_ROLE_SET.has(role)) {
          errors.push(`${entry.destinationId}: forbidden or unknown role ${String(role)}`);
        }
      }
    }

    if (entry.gapTag === 'MOUNTED_MATCHED' && !entry.zodSchemaRef) {
      errors.push(`${entry.destinationId}: MOUNTED_MATCHED requires a non-null zodSchemaRef`);
    }
    if (entry.gapTag === 'MISSING_DTO' && entry.zodSchemaRef !== null) {
      errors.push(`${entry.destinationId}: MISSING_DTO must set zodSchemaRef to null`);
    }
    if (!entry.serverSourceFile.startsWith('server/')) {
      errors.push(`${entry.destinationId}: serverSourceFile must point under server/`);
    }
  }

  return Object.freeze({
    ok: errors.length === 0,
    errors: Object.freeze(errors),
  });
}
