/**
 * AtithiOps V4 — Hardened Read-Only Public Overview Catalog API (`/api/v1/public/catalog*`)
 *
 * Serves structured JSON metadata for the 9 public overview destinations:
 *   1. public.overview.home
 *   2. public.overview.cities
 *   3. public.overview.zero-fee
 *   4. public.hotels.overview
 *   5. public.hotels.demo
 *   6. public.agencies.overview
 *   7. public.security.architecture
 *   8. public.security.audit
 *   9. public.pricing.overview
 *
 * Security & Correctness Invariants:
 *   - Zero external dependencies beyond `node:http`.
 *   - Strict GET-only (`405 METHOD_NOT_ALLOWED` + `Allow: GET` on all other methods).
 *   - Strict allowlist Map lookup (`404 CATALOG_SLUG_NOT_FOUND` on unknown, traversal, or prototype keys).
 *   - Pan-India multi-corridor coverage (North, West, South, East, Multi-City) with zero single-city lock.
 *   - Permanent ₹0 worker fee guarantee across worker-facing & pricing commitments.
 *   - Zero PII (no phones, emails, Aadhaar, PAN) and zero secret strings.
 *   - Security headers (`Cache-Control`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`).
 */

import type { IncomingMessage, ServerResponse } from 'node:http';

const CATALOG_INDEX_PATH = '/api/v1/public/catalog';
const CATALOG_ITEM_PREFIX = '/api/v1/public/catalog/';
const SAFE_SLUG_PATTERN = /^[a-z0-9.-]{3,64}$/;

export const PUBLIC_CATALOG_SLUGS = [
  'public.overview.home',
  'public.overview.cities',
  'public.overview.zero-fee',
  'public.hotels.overview',
  'public.hotels.demo',
  'public.agencies.overview',
  'public.security.architecture',
  'public.security.audit',
  'public.pricing.overview',
] as const;

export type PublicCatalogSlug = (typeof PUBLIC_CATALOG_SLUGS)[number];

export type IndiaCorridor = 'NORTH' | 'WEST' | 'SOUTH' | 'EAST' | 'MULTI_REGION';

export interface PanIndiaCityEntry {
  readonly code: string;
  readonly label: string;
  readonly stateCode: string;
  readonly corridor: IndiaCorridor;
  readonly operationalStatus: 'ACTIVE_CORRIDOR';
}

export interface WorkerZeroFeeGuarantee {
  readonly amountInr: 0;
  readonly amountPaise: '0';
  readonly currency: 'INR';
  readonly permanentGuarantee: true;
  readonly pledge: string;
  readonly prohibitions: readonly string[];
}

export interface PricingTierSummary {
  readonly code: 'STARTER_15' | 'GROWTH_40' | 'ENTERPRISE';
  readonly label: string;
  readonly annualPriceExGstPaise: string;
  readonly setupFeeExGstPaise: string;
  readonly includedEventsPerMonth: number;
  readonly overagePerEventPaise: string;
}

export interface PublicCatalogDestination {
  readonly slug: PublicCatalogSlug;
  readonly section: 'overview' | 'hotels' | 'agencies' | 'security' | 'pricing';
  readonly title: string;
  readonly summary: string;
  readonly audience: readonly ('PUBLIC' | 'HOTEL_BUYER' | 'AGENCY_PARTNER' | 'AUDITOR')[];
  readonly panIndiaCoverage: true;
  readonly singleCityLocked: false;
  readonly workerFeeGuarantee: WorkerZeroFeeGuarantee;
  readonly highlights: readonly string[];
  readonly metadata: Readonly<Record<string, unknown>>;
}

/**
 * The single source of truth for the anonymous public intake contracts this server actually answers.
 *
 * Both destinations are POSTs guarded by CSRF whose token is minted by GET /api/v1/public/csrf (a Host-only
 * cookie plus a JSON csrfToken; the intake handler compares the token against that cookie, and also honours
 * an `atithi_csrf` double-submit cookie when one is present). They are kept in one table so the two
 * destinations cannot drift apart, and so the catalogue entry and any consumer read the same values.
 * Cardinality is deliberately NOT changed here: PUBLIC_CATALOG_SLUGS is a separately reconciled count
 * (CPO #016), so public.access.support is exposed through `intakeContracts` on the index payload instead of
 * being smuggled in as a new catalogue slug.
 */
export const PUBLIC_INTAKE_CONTRACTS = Object.freeze({
  'public.hotels.demo': Object.freeze({
    intakeRoute: '/api/v1/public/demo-requests',
    intakeMethod: 'POST' as const,
    csrfBootstrapRoute: '/api/v1/public/csrf',
    requiresCsrf: true as const,
    csrfHeader: 'X-CSRF-Token' as const,
    csrfCookie: '__Host-ao_public_csrf' as const,
  }),
  'public.access.support': Object.freeze({
    intakeRoute: '/api/v1/public/support-tickets',
    intakeMethod: 'POST' as const,
    csrfBootstrapRoute: '/api/v1/public/csrf',
    requiresCsrf: true as const,
    csrfHeader: 'X-CSRF-Token' as const,
    csrfCookie: '__Host-ao_public_csrf' as const,
  }),
} as const);

export type PublicIntakeDestinationId = keyof typeof PUBLIC_INTAKE_CONTRACTS;

export const WORKER_ZERO_FEE_GUARANTEE: WorkerZeroFeeGuarantee = Object.freeze({
  amountInr: 0,
  amountPaise: '0',
  currency: 'INR',
  permanentGuarantee: true,
  pledge: '₹0 worker fee forever — zero registration charges, zero shift commissions, zero payout deductions.',
  prohibitions: Object.freeze([
    'NO_WORKER_WALLET_OR_DEPOSIT',
    'NO_ONBOARDING_OR_KYC_FEE_CHARGED_TO_WORKERS',
    'NO_PERCENTAGE_CUT_FROM_STATUTORY_WAGES',
    'DIRECT_STATUTORY_MINIMUM_WAGE_PARITY',
  ]),
});

export const PAN_INDIA_CITY_LIST: readonly PanIndiaCityEntry[] = Object.freeze([
  { code: 'DELHI_NCR', label: 'Delhi NCR', stateCode: '07', corridor: 'NORTH', operationalStatus: 'ACTIVE_CORRIDOR' },
  { code: 'JAIPUR', label: 'Jaipur', stateCode: '08', corridor: 'NORTH', operationalStatus: 'ACTIVE_CORRIDOR' },
  { code: 'CHANDIGARH', label: 'Chandigarh', stateCode: '04', corridor: 'NORTH', operationalStatus: 'ACTIVE_CORRIDOR' },
  { code: 'LUCKNOW', label: 'Lucknow', stateCode: '09', corridor: 'NORTH', operationalStatus: 'ACTIVE_CORRIDOR' },
  { code: 'MUMBAI', label: 'Mumbai', stateCode: '27', corridor: 'WEST', operationalStatus: 'ACTIVE_CORRIDOR' },
  { code: 'PUNE', label: 'Pune', stateCode: '27', corridor: 'WEST', operationalStatus: 'ACTIVE_CORRIDOR' },
  { code: 'AHMEDABAD', label: 'Ahmedabad', stateCode: '24', corridor: 'WEST', operationalStatus: 'ACTIVE_CORRIDOR' },
  { code: 'GOA', label: 'Goa', stateCode: '30', corridor: 'WEST', operationalStatus: 'ACTIVE_CORRIDOR' },
  { code: 'BENGALURU', label: 'Bengaluru', stateCode: '29', corridor: 'SOUTH', operationalStatus: 'ACTIVE_CORRIDOR' },
  { code: 'HYDERABAD', label: 'Hyderabad', stateCode: '36', corridor: 'SOUTH', operationalStatus: 'ACTIVE_CORRIDOR' },
  { code: 'CHENNAI', label: 'Chennai', stateCode: '33', corridor: 'SOUTH', operationalStatus: 'ACTIVE_CORRIDOR' },
  { code: 'KOCHI', label: 'Kochi', stateCode: '32', corridor: 'SOUTH', operationalStatus: 'ACTIVE_CORRIDOR' },
  { code: 'VISAKHAPATNAM', label: 'Visakhapatnam', stateCode: '37', corridor: 'SOUTH', operationalStatus: 'ACTIVE_CORRIDOR' },
  { code: 'KOLKATA', label: 'Kolkata', stateCode: '19', corridor: 'EAST', operationalStatus: 'ACTIVE_CORRIDOR' },
  { code: 'BHUBANESWAR', label: 'Bhubaneswar', stateCode: '21', corridor: 'EAST', operationalStatus: 'ACTIVE_CORRIDOR' },
  { code: 'GUWAHATI', label: 'Guwahati', stateCode: '18', corridor: 'EAST', operationalStatus: 'ACTIVE_CORRIDOR' },
  { code: 'MULTI_CITY_PAN_INDIA', label: 'Multi-City Pan-India Group', stateCode: '99', corridor: 'MULTI_REGION', operationalStatus: 'ACTIVE_CORRIDOR' },
]);

export const PRICING_TIER_SUMMARY: readonly PricingTierSummary[] = Object.freeze([
  {
    code: 'STARTER_15',
    label: 'Starter (<=15 banquets/mo)',
    annualPriceExGstPaise: '5999000',
    setupFeeExGstPaise: '999900',
    includedEventsPerMonth: 15,
    overagePerEventPaise: '29900',
  },
  {
    code: 'GROWTH_40',
    label: 'Growth (<=40 banquets/mo)',
    annualPriceExGstPaise: '8607000',
    setupFeeExGstPaise: '999900',
    includedEventsPerMonth: 40,
    overagePerEventPaise: '24900',
  },
  {
    code: 'ENTERPRISE',
    label: 'Enterprise / Multi-Hall (>40 banquets/mo)',
    annualPriceExGstPaise: '9792000',
    setupFeeExGstPaise: '1999900',
    includedEventsPerMonth: 100,
    overagePerEventPaise: '19900',
  },
]);

const CATALOG_ENTRIES: readonly PublicCatalogDestination[] = Object.freeze([
  {
    slug: 'public.overview.home',
    section: 'overview',
    title: 'Hospitality Staffing Operations Built for Verified Shifts',
    summary: 'End-to-end event staffing infrastructure connecting hotels, verified staffing agencies, and workers across India with zero worker fees.',
    audience: ['PUBLIC', 'HOTEL_BUYER', 'AGENCY_PARTNER'],
    panIndiaCoverage: true,
    singleCityLocked: false,
    workerFeeGuarantee: WORKER_ZERO_FEE_GUARANTEE,
    highlights: [
      'Pan-India deployment across North, West, South, and East corridors',
      'Single-use cryptographic gate QR check-in and check-out verification',
      'GST Rule 46 sequential invoicing and statutory wage compliance',
    ],
    metadata: {
      corridorCount: 4,
      cityCount: PAN_INDIA_CITY_LIST.length,
      workerFeeInr: 0,
      primaryWorkflow: ['BOOKING_CREATE', 'AGENCY_DISPATCH', 'GATE_QR_CHECK', 'FINANCE_SHIFT_CLOSE'],
    },
  },
  {
    slug: 'public.overview.cities',
    section: 'overview',
    title: 'Pan-India Operating Cities & Hospitality Corridors',
    summary: 'Active metropolitan and resort hospitality coverage across 16 Indian cities plus unified Multi-City Pan-India hotel groups.',
    audience: ['PUBLIC', 'HOTEL_BUYER', 'AGENCY_PARTNER'],
    panIndiaCoverage: true,
    singleCityLocked: false,
    workerFeeGuarantee: WORKER_ZERO_FEE_GUARANTEE,
    highlights: [
      'North: Delhi NCR, Jaipur, Chandigarh, Lucknow',
      'West: Mumbai, Pune, Ahmedabad, Goa',
      'South & East: Bengaluru, Hyderabad, Chennai, Kochi, Visakhapatnam, Kolkata, Bhubaneswar, Guwahati',
    ],
    metadata: {
      cities: PAN_INDIA_CITY_LIST,
      corridors: ['NORTH', 'WEST', 'SOUTH', 'EAST', 'MULTI_REGION'],
    },
  },
  {
    slug: 'public.overview.zero-fee',
    section: 'overview',
    title: '₹0 Worker Fee Pledge & Wage Protection Standard',
    summary: 'Permanent contractual and technical prohibition against charging fees, commissions, or onboarding charges to hospitality workers.',
    audience: ['PUBLIC', 'WORKER' as never].filter((x): x is 'PUBLIC' => x === 'PUBLIC'),
    panIndiaCoverage: true,
    singleCityLocked: false,
    workerFeeGuarantee: WORKER_ZERO_FEE_GUARANTEE,
    highlights: [
      '₹0 worker registration, KYC, and shift placement fees',
      'Floor-enforced daily minimum wage parity verification before settlement release',
      'Append-only wage & payout audit ledger with zero hidden deductions',
    ],
    metadata: {
      workerFeeInr: 0,
      workerFeePaise: '0',
      helplineChannel: 'WORKER_ZERO_FEE_HELPLINE',
      workerWalletDisabled: true,
    },
  },
  {
    slug: 'public.hotels.overview',
    section: 'hotels',
    title: 'For Hotels & Banquet Venues: Verified Turnout Without Leakage',
    summary: 'Replace manual paper registers and unverified vendor headcounts with cryptographic gate attendance, geofence checks, and reconciled closes.',
    audience: ['PUBLIC', 'HOTEL_BUYER'],
    panIndiaCoverage: true,
    singleCityLocked: false,
    workerFeeGuarantee: WORKER_ZERO_FEE_GUARANTEE,
    highlights: [
      'BEO vs gate-pass vs verified checkout three-way reconciliation',
      'Property-isolated buyer and floor supervisor views',
      'Maker-checker sign-off on headcount adjustments and finance closes',
    ],
    metadata: {
      supportedCities: PAN_INDIA_CITY_LIST.map((c) => c.code),
      verificationControls: ['BOUND_QR_TOKEN', 'GEOFENCE_ZONE_MATCH', 'HEADCOUNT_RECONCILIATION'],
    },
  },
  {
    slug: 'public.hotels.demo',
    section: 'hotels',
    title: 'Book a Pan-India Property Walkthrough & Live Operations Demo',
    summary: 'Guided onboarding for single properties and multi-city hotel chains across North, West, South, and East India.',
    audience: ['PUBLIC', 'HOTEL_BUYER'],
    panIndiaCoverage: true,
    singleCityLocked: false,
    workerFeeGuarantee: WORKER_ZERO_FEE_GUARANTEE,
    highlights: [
      'Multi-property group deployment support across all Indian GST state codes',
      'CSRF-protected intake workflow with zero raw PII leakage in telemetry',
      'Rapid pilot launch with sandbox QR gate and muster close verification',
    ],
    metadata: {
      // Honest live destination. The previously advertised `/intake/demo` path never existed on this
      // server, so consumers of this catalogue were pointed at a dead route while the real anonymous
      // intake stayed unadvertised. What the server actually answers (server/gm25/gm25PublicIntakeRoutes.ts
      // GM25_PUBLIC_DEMO_ROUTE, mounted by server/index.ts) is a POST guarded by CSRF whose token is
      // minted by GET /api/v1/public/csrf as a __Host- Cookie plus a JSON csrfToken; the intake handler
      // also compares an `atithi_csrf` double-submit cookie when one is present. This is exactly the
      // sequence src/components/gm25/Gm25PublicRoute.tsx performs. Pinned live by
      // server/v4PendingPublicIntakeWiring.test.ts, which boots the server and calls the advertised route,
      // so this metadata cannot rot back to a dead path or a fictional cookie name.
      ...PUBLIC_INTAKE_CONTRACTS['public.hotels.demo'],
      availableCities: PAN_INDIA_CITY_LIST,
    },
  },
  {
    slug: 'public.agencies.overview',
    section: 'agencies',
    title: 'For Staffing Agencies: Compliance Readiness & Faster Shift Close',
    summary: 'Manage worker standby pools, FSSAI/labour/GST compliance expiries, and dispute-free verified shift closes.',
    audience: ['PUBLIC', 'AGENCY_PARTNER'],
    panIndiaCoverage: true,
    singleCityLocked: false,
    workerFeeGuarantee: WORKER_ZERO_FEE_GUARANTEE,
    highlights: [
      'Overlap-free worker scheduling backed by PostgreSQL GiST exclusion constraints',
      'Atomic standby replacement claims preventing double-dispatch collisions',
      'Masked statutory references (`[A-Z]{2,4}-[0-9A-F]{4,8}`) with zero raw PII exposure',
    ],
    metadata: {
      complianceDocTypes: ['FSSAI', 'LABOUR_LICENSE', 'GST_REG', 'POLICE_VERIFICATION', 'INSURANCE'],
      payoutModel: 'AGENCY_SETTLEMENT_ZERO_WORKER_CUT',
    },
  },
  {
    slug: 'public.security.architecture',
    section: 'security',
    title: 'Security Architecture: Forced RLS, Fail-Closed Auth & Cryptographic Integrity',
    summary: 'Defense-in-depth platform design combining PostgreSQL FORCE ROW LEVEL SECURITY, HMAC webhook verification, and fail-closed startup checks.',
    audience: ['PUBLIC', 'AUDITOR', 'HOTEL_BUYER'],
    panIndiaCoverage: true,
    singleCityLocked: false,
    workerFeeGuarantee: WORKER_ZERO_FEE_GUARANTEE,
    highlights: [
      'PostgreSQL ENABLE + FORCE ROW LEVEL SECURITY bound to `app.tenant_id`',
      'Least-privilege `app_runtime` DB role verified against superuser/BYPASSRLS flags',
      'Immutable append-only triggers blocking UPDATE/DELETE/TRUNCATE on financial & audit ledgers',
    ],
    metadata: {
      controls: [
        'FORCE_ROW_LEVEL_SECURITY',
        'LEAST_PRIVILEGE_APP_RUNTIME_ROLE',
        'HMAC_SHA256_TIMING_SAFE_SIGNATURES',
        'BIGINT_ONLY_PAISE_SERIALIZATION',
        'STRICT_KEYSET_PAGINATION',
      ],
    },
  },
  {
    slug: 'public.security.audit',
    section: 'security',
    title: 'Security Audit & Evidence Assurance Matrix',
    summary: 'Continuous verification across static security gates, hash-chained audit logs, DPDP retention holds, and fail-closed RBAC tests.',
    audience: ['PUBLIC', 'AUDITOR'],
    panIndiaCoverage: true,
    singleCityLocked: false,
    workerFeeGuarantee: WORKER_ZERO_FEE_GUARANTEE,
    highlights: [
      'Hash-chained audit log verification detecting insertion, tampering, or sequence gaps',
      'Parameterized SQL (`$1..$n`) enforcement with zero dynamic SQL interpolation',
      'Automated fail-closed checks on CSRF, CORS origins, CIDR admin lockout, and secrets',
    ],
    metadata: {
      auditSuites: [
        'RLS_CROSS_TENANT_ISOLATION',
        'HASH_CHAIN_INTEGRITY',
        'MAKER_CHECKER_SELF_APPROVAL_BLOCK',
        'DPDP_PII_SCRUBBING',
      ],
      immutableLedgerTriggers: true,
    },
  },
  {
    slug: 'public.pricing.overview',
    section: 'pricing',
    title: 'Transparent Hotel-First SaaS Tiers & ₹0 Worker Fee Pricing',
    summary: 'Volume-aligned annual plans and pay-per-event options billed to hotel organizations in INR ex-GST, while workers always pay ₹0.',
    audience: ['PUBLIC', 'HOTEL_BUYER'],
    panIndiaCoverage: true,
    singleCityLocked: false,
    workerFeeGuarantee: WORKER_ZERO_FEE_GUARANTEE,
    highlights: [
      'Starter, Growth, and Enterprise tiers scaled to monthly banquet volume',
      'Pay-per-verified-banquet option (₹499/event ex-GST) and capped free on-ramp',
      'GST SAC 998519 Rule 46 compliant tax invoicing with immutable credit/debit notes',
    ],
    metadata: {
      currency: 'INR',
      gstSacCode: '998519',
      tiers: PRICING_TIER_SUMMARY,
      payPerEventExGstPaise: '49900',
      minAnnualArrFloorPaise: '5400000',
      freeOnrampMaxEvents: 5,
      workerFeePaise: '0',
    },
  },
]);

const CATALOG_BY_SLUG: ReadonlyMap<PublicCatalogSlug, PublicCatalogDestination> = new Map(
  CATALOG_ENTRIES.map((entry) => [entry.slug, entry])
);

function sendJson(
  res: ServerResponse,
  status: number,
  payload: unknown,
  cacheControl: string,
  extraHeaders?: Readonly<Record<string, string>>
): void {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': cacheControl,
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Content-Length': body.length,
    ...(extraHeaders ?? {}),
  });
  res.end(body);
}

function sendMethodNotAllowed(res: ServerResponse): void {
  sendJson(
    res,
    405,
    { ok: false, code: 'METHOD_NOT_ALLOWED', error: 'Only GET is allowed for public catalog routes' },
    'no-store',
    { Allow: 'GET' }
  );
}

function parseCatalogSlug(rawSegment: string): PublicCatalogSlug | null {
  if (!rawSegment || rawSegment.includes('/') || rawSegment.includes('\\')) {
    return null;
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawSegment);
  } catch {
    return null;
  }
  if (!SAFE_SLUG_PATTERN.test(decoded) || decoded.includes('..')) {
    return null;
  }
  if (!CATALOG_BY_SLUG.has(decoded as PublicCatalogSlug)) {
    return null;
  }
  return decoded as PublicCatalogSlug;
}

export function getPublicCatalogIndexPayload() {
  return {
    catalogVersion: 'v4-public-1',
    totalDestinations: CATALOG_ENTRIES.length,
    panIndiaCoverage: true as const,
    singleCityLocked: false as const,
    workerFeeGuarantee: WORKER_ZERO_FEE_GUARANTEE,
    panIndiaCities: PAN_INDIA_CITY_LIST,
    slugs: PUBLIC_CATALOG_SLUGS,
    destinations: CATALOG_ENTRIES,
    // Parity surface for every public intake destination, including the ones that are not marketing
    // catalogue slugs (public.access.support). Counts above are unchanged.
    intakeContracts: PUBLIC_INTAKE_CONTRACTS,
  };
}

export function handlePendingPublicRequest(
  req: IncomingMessage,
  res: ServerResponse
): boolean {
  let urlObj: URL;
  try {
    urlObj = new URL(req.url ?? '/', 'http://localhost');
  } catch {
    // Fail closed: a malformed request URL must never throw an unhandled
    // exception from an unauthenticated public endpoint.
    sendJson(
      res,
      400,
      { ok: false, code: 'BAD_REQUEST', error: 'Malformed request URL' },
      'no-store'
    );
    return true;
  }
  const pathname = urlObj.pathname;

  const isIndex = pathname === CATALOG_INDEX_PATH || pathname === `${CATALOG_INDEX_PATH}/`;
  const isItemPrefix = pathname.startsWith(CATALOG_ITEM_PREFIX);

  if (!isIndex && !isItemPrefix) {
    return false;
  }

  if (req.method !== 'GET') {
    sendMethodNotAllowed(res);
    return true;
  }

  if (isIndex) {
    sendJson(
      res,
      200,
      { ok: true, data: getPublicCatalogIndexPayload() },
      'public, max-age=300, stale-while-revalidate=60'
    );
    return true;
  }

  const rawSegment = pathname.slice(CATALOG_ITEM_PREFIX.length);
  const slug = parseCatalogSlug(rawSegment);
  if (!slug) {
    sendJson(
      res,
      404,
      { ok: false, code: 'CATALOG_SLUG_NOT_FOUND', error: 'Requested public catalog destination does not exist' },
      'no-store'
    );
    return true;
  }

  const entry = CATALOG_BY_SLUG.get(slug);
  if (!entry) {
    sendJson(
      res,
      404,
      { ok: false, code: 'CATALOG_SLUG_NOT_FOUND', error: 'Requested public catalog destination does not exist' },
      'no-store'
    );
    return true;
  }

  sendJson(
    res,
    200,
    { ok: true, data: entry },
    'public, max-age=300, stale-while-revalidate=60'
  );
  return true;
}
