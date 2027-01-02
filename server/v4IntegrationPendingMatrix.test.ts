/**
 * Wave V4 Honest Contract & Reachability Audit Matrix
 *
 * Audits:
 *   1. Every destination in `src/navigation/manifest.ts` with `deliveryStatus === 'INTEGRATION_PENDING'`
 *      (and refuses a "fake green" 0-item pass if `INTEGRATION_PENDING` count is 0).
 *   2. Every `WIRED` destination (including all `UNVERIFIED` wired destinations) against live
 *      mounted routes in `server/index.ts` + real `createAtithiOpsServer` HTTP probes for:
 *        - Reachability (must NOT 404 or fall back to HTML)
 *        - Fail-closed Authentication (`401` unauthenticated)
 *        - Explicit RBAC (`403` for unauthorized role)
 *        - Explicit Zod schema validation (`zod` / `zod/mini` in handler module + `400`/`422` on malformed write)
 *   3. Honest reconciliation of `NOT_AVAILABLE` (`PLANNED_BACKEND`) entries in
 *      `engineering/blueprints/pendingBlueprints.ts` against mounted backend routes.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import crypto from 'node:crypto';
import { NAVIGATION_MANIFEST } from '../src/navigation/manifest';
import { PENDING_BLUEPRINTS } from '../engineering/blueprints/pendingBlueprints';
import type { AppSurface, NavDestination } from '../src/navigation/types';
import { createAtithiOpsServer } from './index';
import type { QueryablePool } from './db';
import {
  createInMemoryProductRepository,
  hashPassword,
  hashToken,
  PRODUCT_TOKEN_AUDIENCE,
  PRODUCT_TOKEN_TYPE,
  signProductSessionToken,
  type ProductRole,
} from './productApi';

const ROOT = process.cwd();
const TENANT_A = '11111111-1111-4111-8111-111111111111';
const PROP_A = '33333333-3333-4333-8333-333333333331';
const TEST_PRODUCT_SECRET = 'matrix-audit-product-secret-32-chars!!';
const TEST_SESSION_SECRET = 'matrix-audit-session-secret-32-chars!!';
const TEST_MFA_KEY = Buffer.alloc(32, 0x3a).toString('base64');

interface RouteSpec {
  readonly handlerFile: string;
  readonly mountToken: string;
  readonly probeMethod: 'GET' | 'POST';
  readonly probePath: string;
  readonly allowedRoles: readonly ProductRole[];
  readonly deniedRoles: readonly ProductRole[];
  readonly expectedSuccessStatus?: 200;
  readonly expectsZodWriteOrQuery?: boolean;
  readonly badWritePath?: string;
  readonly badWriteBody?: unknown;
  /**
   * PUBLIC routes (catalog GETs, public intake POSTs) have a different contract:
   * no 401 (they are reachable by design), no RBAC, and the response shape is
   * `{ ok: true, data: { slug } }` for catalog GETs. This flag tells auditSpec
   * to apply the correct public-route contract instead of the auth/RBAC contract.
   */
  readonly publicRoute?: boolean;
}

/**
 * Authoritative mapping from manifest `legacyTabId` (and upcoming V4 destination IDs)
 * to mounted backend route contracts.
 */
const LEGACY_TAB_ROUTE_MATRIX: Readonly<Record<string, RouteSpec>> = {
  'command-centre': {
    handlerFile: 'server/waveKApi.ts',
    mountToken: '/api/v1/portals/',
    probeMethod: 'GET',
    probePath: '/api/v1/portals/buyer/banquets',
    allowedRoles: ['ADMIN', 'BUYER'],
    deniedRoles: ['WORKER'],
  },
  bookings: {
    handlerFile: 'server/productApi.ts',
    mountToken: '/api/v1/',
    probeMethod: 'GET',
    probePath: '/api/v1/bookings',
    allowedRoles: ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'],
    deniedRoles: [],
    expectsZodWriteOrQuery: true,
    badWritePath: '/api/v1/bookings',
    badWriteBody: { title: '' },
  },
  create: {
    handlerFile: 'server/productApi.ts',
    mountToken: '/api/v1/',
    probeMethod: 'POST',
    probePath: '/api/v1/bookings',
    allowedRoles: ['ADMIN', 'BUYER'],
    deniedRoles: ['AGENCY', 'WORKER'],
    expectsZodWriteOrQuery: true,
    badWritePath: '/api/v1/bookings',
    badWriteBody: { headcount: -5 },
  },
  detail: {
    handlerFile: 'server/productApi.ts',
    mountToken: '/api/v1/',
    probeMethod: 'GET',
    probePath: '/api/v1/bookings/11111111-1111-4111-8111-111111111119',
    allowedRoles: ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'],
    deniedRoles: [],
  },
  'live-muster': {
    handlerFile: 'server/attendanceCoverageApi.ts',
    mountToken: '/api/v1/venues/coverage',
    probeMethod: 'GET',
    probePath: '/api/v1/venues/coverage',
    allowedRoles: ['ADMIN', 'BUYER'],
    deniedRoles: ['WORKER'],
    expectsZodWriteOrQuery: true,
  },
  'standby-replacements': {
    handlerFile: 'server/standbyReplacementApi.ts',
    mountToken: '/api/v1/swap-requests',
    probeMethod: 'GET',
    probePath: '/api/v1/swap-requests',
    allowedRoles: ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'],
    deniedRoles: [],
    expectsZodWriteOrQuery: true,
    badWritePath: '/api/v1/swap-requests',
    badWriteBody: { originalAssignmentId: 'not-a-uuid' },
  },
  'schedule-calendar': {
    handlerFile: 'server/schedulingApi.ts',
    mountToken: '/api/v1/schedule/calendar',
    probeMethod: 'GET',
    probePath: '/api/v1/schedule/calendar?from=2027-01-01&to=2027-01-07',
    allowedRoles: ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'],
    deniedRoles: [],
    expectsZodWriteOrQuery: true,
  },
  approvals: {
    handlerFile: 'server/wavePApi.ts',
    mountToken: '/api/v1/core-ops/',
    probeMethod: 'GET',
    probePath: '/api/v1/core-ops/overtime',
    allowedRoles: ['ADMIN', 'BUYER', 'AGENCY'],
    deniedRoles: ['WORKER'],
    expectsZodWriteOrQuery: true,
  },
  'unified-approvals': {
    handlerFile: 'server/unifiedApprovalsApi.ts',
    mountToken: '/api/v1/approvals/queue',
    probeMethod: 'GET',
    probePath: '/api/v1/approvals/queue',
    allowedRoles: ['ADMIN', 'BUYER', 'AGENCY'],
    deniedRoles: ['WORKER'],
    expectsZodWriteOrQuery: true,
    badWritePath: '/api/v1/approvals/BOOKING_CORRECTION/not-a-uuid/decide',
    badWriteBody: { decision: 'INVALID' },
  },
  'approval-history': {
    handlerFile: 'server/unifiedApprovalsApi.ts',
    mountToken: '/api/v1/approvals/queue',
    probeMethod: 'GET',
    probePath: '/api/v1/approvals/queue?status=HISTORY',
    allowedRoles: ['ADMIN', 'BUYER', 'AGENCY'],
    deniedRoles: ['WORKER'],
    expectsZodWriteOrQuery: true,
  },
  'finance-gst': {
    handlerFile: 'server/waveJApi.ts',
    mountToken: '/api/v1/finance-reports/',
    probeMethod: 'GET',
    probePath: '/api/v1/finance-reports/trial-balance',
    allowedRoles: ['ADMIN'],
    deniedRoles: ['BUYER', 'AGENCY', 'WORKER'],
  },
  'invoices-gst': {
    handlerFile: 'server/waveJApi.ts',
    mountToken: '/api/v1/finance-reports/',
    probeMethod: 'GET',
    probePath: '/api/v1/finance-reports/trial-balance',
    allowedRoles: ['ADMIN'],
    deniedRoles: ['BUYER', 'AGENCY', 'WORKER'],
  },
  reports: {
    handlerFile: 'server/wavePApi.ts',
    mountToken: '/api/v1/core-ops/',
    probeMethod: 'GET',
    probePath: '/api/v1/core-ops/corrections',
    allowedRoles: ['ADMIN', 'BUYER', 'AGENCY'],
    deniedRoles: ['WORKER'],
  },
  'team-leads': {
    handlerFile: 'server/waveXApi.ts',
    mountToken: '/api/wave-x/',
    probeMethod: 'GET',
    probePath: '/api/wave-x/team-leads',
    allowedRoles: ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'],
    deniedRoles: [],
    expectsZodWriteOrQuery: true,
  },
  'disputes-trust': {
    handlerFile: 'server/waveIApi.ts',
    mountToken: '/api/v1/disputes/cases',
    probeMethod: 'GET',
    probePath: '/api/v1/disputes/cases',
    allowedRoles: ['ADMIN', 'BUYER', 'AGENCY'],
    deniedRoles: ['WORKER'],
    expectsZodWriteOrQuery: true,
  },
  disputes: {
    handlerFile: 'server/waveIApi.ts',
    mountToken: '/api/v1/disputes/cases',
    probeMethod: 'GET',
    probePath: '/api/v1/disputes/cases',
    allowedRoles: ['ADMIN', 'BUYER', 'AGENCY'],
    deniedRoles: ['WORKER'],
    expectsZodWriteOrQuery: true,
  },
  'compliance-dpdp': {
    handlerFile: 'server/waveMApi.ts',
    mountToken: '/api/v1/readiness-views/',
    probeMethod: 'GET',
    probePath: '/api/v1/readiness-views/admin/eco-compliance',
    allowedRoles: ['ADMIN'],
    deniedRoles: ['BUYER', 'AGENCY', 'WORKER'],
  },
  'compliance-vault': {
    handlerFile: 'server/waveMApi.ts',
    mountToken: '/api/v1/readiness-views/',
    probeMethod: 'GET',
    probePath: '/api/v1/readiness-views/agency/compliance-vault',
    allowedRoles: ['AGENCY', 'ADMIN'],
    deniedRoles: ['WORKER'],
  },
  'governance-ops': {
    handlerFile: 'server/waveFApi.ts',
    mountToken: '/api/v1/governance/',
    probeMethod: 'GET',
    probePath: '/api/v1/governance/policy-approvals',
    allowedRoles: ['ADMIN'],
    deniedRoles: ['BUYER', 'AGENCY', 'WORKER'],
    expectsZodWriteOrQuery: true,
  },
  'adapters-final': {
    handlerFile: 'server/waveNApi.ts',
    mountToken: '/api/v1/final-views/',
    probeMethod: 'GET',
    probePath: '/api/v1/final-views/admin/handover-manifest',
    allowedRoles: ['ADMIN'],
    deniedRoles: ['BUYER', 'AGENCY', 'WORKER'],
  },
  'tenants-flags': {
    handlerFile: 'server/waveUApi.ts',
    mountToken: '/api/wave-u/',
    probeMethod: 'GET',
    probePath: '/api/wave-u/admin/tenants',
    allowedRoles: ['ADMIN'],
    deniedRoles: ['BUYER', 'AGENCY', 'WORKER'],
    expectsZodWriteOrQuery: true,
    badWritePath: '/api/wave-u/admin/tenants',
    badWriteBody: { tenantCode: 'bad!' },
  },
  'user-directory': {
    handlerFile: 'server/productApi.ts',
    mountToken: '/api/v1/',
    probeMethod: 'GET',
    probePath: '/api/v1/admin/users',
    allowedRoles: ['ADMIN'],
    deniedRoles: ['BUYER', 'AGENCY', 'WORKER'],
    expectsZodWriteOrQuery: true,
  },
  'active-sessions': {
    handlerFile: 'server/productApi.ts',
    mountToken: '/api/v1/',
    probeMethod: 'GET',
    probePath: '/api/v1/auth/sessions',
    allowedRoles: ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'],
    deniedRoles: [],
  },
  'hotel-command': {
    handlerFile: 'server/waveKApi.ts',
    mountToken: '/api/v1/portals/',
    probeMethod: 'GET',
    probePath: '/api/v1/portals/buyer/banquets',
    allowedRoles: ['BUYER', 'ADMIN'],
    deniedRoles: ['WORKER'],
  },
  'ot-corrections': {
    handlerFile: 'server/wavePApi.ts',
    mountToken: '/api/v1/core-ops/',
    probeMethod: 'GET',
    probePath: '/api/v1/core-ops/overtime',
    allowedRoles: ['BUYER', 'ADMIN'],
    deniedRoles: ['WORKER'],
    expectsZodWriteOrQuery: true,
  },
  'venue-onboarding': {
    handlerFile: 'server/waveOApi.ts',
    mountToken: '/api/v1/onboarding/',
    probeMethod: 'GET',
    probePath: '/api/v1/onboarding/venues',
    allowedRoles: ['BUYER', 'ADMIN'],
    deniedRoles: ['WORKER'],
    expectsZodWriteOrQuery: true,
  },
  'agency-command': {
    handlerFile: 'server/waveKApi.ts',
    mountToken: '/api/v1/portals/',
    probeMethod: 'GET',
    probePath: '/api/v1/portals/agency/bookings',
    allowedRoles: ['AGENCY', 'ADMIN'],
    deniedRoles: ['WORKER'],
  },
  'quote-builder': {
    handlerFile: 'server/standbyReplacementApi.ts',
    mountToken: '/api/v1/quotes',
    probeMethod: 'POST',
    probePath: '/api/v1/quotes',
    allowedRoles: ['AGENCY', 'ADMIN'],
    deniedRoles: ['WORKER'],
    expectsZodWriteOrQuery: true,
    badWritePath: '/api/v1/quotes',
    badWriteBody: { quotedRatePaise: -1 },
  },
  'csv-import': {
    handlerFile: 'server/waveCApi.ts',
    mountToken: '/api/v1/marketplace/',
    probeMethod: 'GET',
    probePath: '/api/v1/marketplace/quotes',
    allowedRoles: ['AGENCY', 'BUYER', 'ADMIN'],
    deniedRoles: ['WORKER'],
    expectsZodWriteOrQuery: true,
  },
  onboarding: {
    handlerFile: 'server/waveOApi.ts',
    mountToken: '/api/v1/onboarding/',
    probeMethod: 'GET',
    probePath: '/api/v1/onboarding/profile',
    allowedRoles: ['AGENCY', 'BUYER', 'ADMIN'],
    deniedRoles: [],
    expectsZodWriteOrQuery: true,
  },
  'standby-pool': {
    handlerFile: 'server/pilotOpsApi.ts',
    mountToken: '/api/v1/pilot-ops/',
    probeMethod: 'GET',
    probePath: '/api/v1/pilot-ops/standby-pool',
    allowedRoles: ['AGENCY', 'ADMIN'],
    deniedRoles: ['WORKER'],
    expectsZodWriteOrQuery: true,
  },
  'my-shift': {
    handlerFile: 'server/waveKApi.ts',
    mountToken: '/api/v1/portals/',
    probeMethod: 'GET',
    probePath: '/api/v1/portals/worker/shifts',
    allowedRoles: ['WORKER', 'ADMIN'],
    deniedRoles: ['BUYER'],
  },
  'scan-qr': {
    handlerFile: 'server/productApi.ts',
    mountToken: '/api/v1/',
    probeMethod: 'POST',
    probePath: '/api/v1/assignments/11111111-1111-4111-8111-111111111119/clock',
    allowedRoles: ['WORKER', 'AGENCY', 'ADMIN'],
    deniedRoles: ['BUYER'],
    expectsZodWriteOrQuery: true,
    badWritePath: '/api/v1/assignments/11111111-1111-4111-8111-111111111119/clock',
    badWriteBody: {},
  },
  earnings: {
    handlerFile: 'server/waveDApi.ts',
    mountToken: '/api/v1/trust/',
    probeMethod: 'GET',
    probePath: '/api/v1/trust/payout-status',
    allowedRoles: ['WORKER', 'ADMIN'],
    deniedRoles: [],
  },
  'trust-kyc': {
    handlerFile: 'server/pilotOpsApi.ts',
    mountToken: '/api/v1/pilot-ops/',
    probeMethod: 'GET',
    probePath: '/api/v1/pilot-ops/worker-kyc',
    allowedRoles: ['WORKER', 'ADMIN'],
    deniedRoles: [],
    expectsZodWriteOrQuery: true,
  },
};

/**
 * Known destination-level backend routes (for `INTEGRATION_PENDING` or `V4-08H.1` backend-ready entries).
 */
/**
 * GM25_CATALOG public rows served from in-repo static copy (PUBLIC_CATALOG_SLUGS in
 * server/v4PendingPublicApi.ts: typed constants, catalogVersion 'v4-public-1', zero SQL). They are
 * STATIC_LOCAL, not INTEGRATION_PENDING and never WIRED + API_READY while the payload stays a static copy.
 */
const GM25_STATIC_COPY_IDS = new Set([
  'public.overview.home',
  'public.overview.cities',
  'public.overview.zero-fee',
  'public.hotels.overview',
  'public.hotels.demo',
  'public.agencies.overview',
  'public.security.architecture',
  'public.security.audit',
  'public.pricing.overview',
]);

const DESTINATION_ID_ROUTE_MATRIX: Readonly<Record<string, RouteSpec>> = {
  // Batch 1: real read endpoints (mock-pool reachability/RBAC only; PG16 proof is separate).
  'admin.disputes.arbitration': { handlerFile: 'server/v4FinalAdminOpsApi.ts', mountToken: '/api/v1/final-ops/admin/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/admin/disputes?limit=25&destinationId=admin.disputes.arbitration', allowedRoles: ['ADMIN'], deniedRoles: ['BUYER', 'AGENCY', 'WORKER'] },
  'admin.disputes.evidence-hashes': { handlerFile: 'server/v4FinalAdminOpsApi.ts', mountToken: '/api/v1/final-ops/admin/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/admin/disputes?limit=25&destinationId=admin.disputes.evidence-hashes', allowedRoles: ['ADMIN'], deniedRoles: ['BUYER', 'AGENCY', 'WORKER'] },
  'admin.disputes.recovery-ledger': { handlerFile: 'server/v4FinalAdminOpsApi.ts', mountToken: '/api/v1/final-ops/admin/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/admin/disputes?limit=25&destinationId=admin.disputes.recovery-ledger', allowedRoles: ['ADMIN'], deniedRoles: ['BUYER', 'AGENCY', 'WORKER'] },
  'admin.team-leads.escalations': { handlerFile: 'server/remainingOps038Api.ts', mountToken: '/api/v1/ext-038/', probeMethod: 'GET',
    probePath: '/api/v1/ext-038/records?domainKey=ADMIN_WORKFORCE&destinationId=admin.team-leads.escalations', allowedRoles: ['ADMIN'], deniedRoles: ['BUYER', 'AGENCY', 'WORKER'] },
  'admin.tenants.provisioning': { handlerFile: 'server/remainingOps038Api.ts', mountToken: '/api/v1/ext-038/', probeMethod: 'GET',
    probePath: '/api/v1/ext-038/records?domainKey=ADMIN_PLATFORM&destinationId=admin.tenants.provisioning', allowedRoles: ['ADMIN'], deniedRoles: ['BUYER', 'AGENCY', 'WORKER'] },
  'admin.tenants.quotas': { handlerFile: 'server/remainingOps038Api.ts', mountToken: '/api/v1/ext-038/', probeMethod: 'GET',
    probePath: '/api/v1/ext-038/records?domainKey=ADMIN_PLATFORM&destinationId=admin.tenants.quotas', allowedRoles: ['ADMIN'], deniedRoles: ['BUYER', 'AGENCY', 'WORKER'] },
  'admin.tenants.rollouts': { handlerFile: 'server/remainingOps038Api.ts', mountToken: '/api/v1/ext-038/', probeMethod: 'GET',
    probePath: '/api/v1/ext-038/records?domainKey=ADMIN_PLATFORM&destinationId=admin.tenants.rollouts', allowedRoles: ['ADMIN'], deniedRoles: ['BUYER', 'AGENCY', 'WORKER'] },
  'agency.disputes.appeals': { handlerFile: 'server/remainingOps038Api.ts', mountToken: '/api/v1/ext-038/', probeMethod: 'GET',
    probePath: '/api/v1/ext-038/records?domainKey=AGENCY_RELIABILITY&destinationId=agency.disputes.appeals', allowedRoles: ['AGENCY', 'ADMIN'], deniedRoles: ['BUYER', 'WORKER'] },
  'agency.disputes.evidence': { handlerFile: 'server/v4FinalAgencyOpsApi.ts', mountToken: '/api/v1/final-ops/agency/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/agency/settings?limit=25', allowedRoles: ['AGENCY', 'ADMIN'], deniedRoles: ['BUYER', 'WORKER'] },
  'agency.disputes.history': { handlerFile: 'server/v4FinalAgencyOpsApi.ts', mountToken: '/api/v1/final-ops/agency/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/agency/settings?limit=25', allowedRoles: ['AGENCY', 'ADMIN'], deniedRoles: ['BUYER', 'WORKER'] },
  'agency.disputes.sla': { handlerFile: 'server/v4FinalAgencyOpsApi.ts', mountToken: '/api/v1/final-ops/agency/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/agency/settings?limit=25', allowedRoles: ['AGENCY', 'ADMIN'], deniedRoles: ['BUYER', 'WORKER'] },
  'agency.disputes.splits': { handlerFile: 'server/v4FinalAgencyOpsApi.ts', mountToken: '/api/v1/final-ops/agency/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/agency/settings?limit=25', allowedRoles: ['AGENCY', 'ADMIN'], deniedRoles: ['BUYER', 'WORKER'] },
  'agency.onboarding.service-cities': { handlerFile: 'server/v4FinalAgencyOpsApi.ts', mountToken: '/api/v1/final-ops/agency/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/agency/onboarding?limit=25', allowedRoles: ['AGENCY', 'ADMIN'], deniedRoles: ['BUYER', 'WORKER'] },
  'agency.settings.notifications': { handlerFile: 'server/v4FinalAgencyOpsApi.ts', mountToken: '/api/v1/final-ops/agency/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/agency/settings?limit=25', allowedRoles: ['AGENCY', 'ADMIN'], deniedRoles: ['BUYER', 'WORKER'] },
  'agency.settings.profile': { handlerFile: 'server/v4FinalAgencyOpsApi.ts', mountToken: '/api/v1/final-ops/agency/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/agency/settings?limit=25', allowedRoles: ['AGENCY', 'ADMIN'], deniedRoles: ['BUYER', 'WORKER'] },
  'agency.settings.team': { handlerFile: 'server/v4FinalAgencyOpsApi.ts', mountToken: '/api/v1/final-ops/agency/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/agency/settings?limit=25', allowedRoles: ['AGENCY', 'ADMIN'], deniedRoles: ['BUYER', 'WORKER'] },
  'agency.settings.templates': { handlerFile: 'server/v4FinalAgencyOpsApi.ts', mountToken: '/api/v1/final-ops/agency/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/agency/settings?limit=25', allowedRoles: ['AGENCY', 'ADMIN'], deniedRoles: ['BUYER', 'WORKER'] },
  'buyer.agencies.preferences': { handlerFile: 'server/remainingOps038Api.ts', mountToken: '/api/v1/ext-038/', probeMethod: 'GET',
    probePath: '/api/v1/ext-038/records?domainKey=BUYER_RELATIONS&destinationId=buyer.agencies.preferences', allowedRoles: ['BUYER', 'ADMIN'], deniedRoles: ['AGENCY', 'WORKER'] },
  'buyer.agencies.restrictions': { handlerFile: 'server/remainingOps038Api.ts', mountToken: '/api/v1/ext-038/', probeMethod: 'GET',
    probePath: '/api/v1/ext-038/records?domainKey=BUYER_RELATIONS&destinationId=buyer.agencies.restrictions', allowedRoles: ['BUYER', 'ADMIN'], deniedRoles: ['AGENCY', 'WORKER'] },
  'buyer.settings.approvals': { handlerFile: 'server/v4FinalBuyerOpsApi.ts', mountToken: '/api/v1/final-ops/buyer/', probeMethod: 'GET',
    probePath: `/api/v1/final-ops/buyer/settings?limit=25&destinationId=buyer.settings.approvals&kind=rules&propertyId=${PROP_A}`, allowedRoles: ['BUYER', 'ADMIN'], deniedRoles: ['AGENCY', 'WORKER'] },
  'buyer.settings.notifications': { handlerFile: 'server/v4FinalBuyerOpsApi.ts', mountToken: '/api/v1/final-ops/buyer/', probeMethod: 'GET',
    probePath: `/api/v1/final-ops/buyer/settings?limit=25&destinationId=buyer.settings.notifications&kind=rules&propertyId=${PROP_A}`, allowedRoles: ['BUYER', 'ADMIN'], deniedRoles: ['AGENCY', 'WORKER'] },
  'buyer.settings.profile': { handlerFile: 'server/v4FinalBuyerOpsApi.ts', mountToken: '/api/v1/final-ops/buyer/', probeMethod: 'GET',
    probePath: `/api/v1/final-ops/buyer/settings?limit=25&destinationId=buyer.settings.profile&kind=rules&propertyId=${PROP_A}`, allowedRoles: ['BUYER', 'ADMIN'], deniedRoles: ['AGENCY', 'WORKER'] },
  'buyer.settings.team': { handlerFile: 'server/v4FinalBuyerOpsApi.ts', mountToken: '/api/v1/final-ops/buyer/', probeMethod: 'GET',
    probePath: `/api/v1/final-ops/buyer/settings?limit=25&destinationId=buyer.settings.team&kind=access&propertyId=${PROP_A}`, allowedRoles: ['BUYER', 'ADMIN'], deniedRoles: ['AGENCY', 'WORKER'] },
  'buyer.venues.assets': { handlerFile: 'server/v4FinalBuyerOpsApi.ts', mountToken: '/api/v1/final-ops/buyer/', probeMethod: 'GET',
    probePath: `/api/v1/final-ops/buyer/venues?limit=25&destinationId=buyer.venues.assets&kind=access&propertyId=${PROP_A}`, allowedRoles: ['BUYER', 'ADMIN'], deniedRoles: ['AGENCY', 'WORKER'] },
  'buyer.venues.check-in-rules': { handlerFile: 'server/v4FinalBuyerOpsApi.ts', mountToken: '/api/v1/final-ops/buyer/', probeMethod: 'GET',
    probePath: `/api/v1/final-ops/buyer/venues?limit=25&destinationId=buyer.venues.check-in-rules&kind=rules&propertyId=${PROP_A}`, allowedRoles: ['BUYER', 'ADMIN'], deniedRoles: ['AGENCY', 'WORKER'] },
  'buyer.venues.map': { handlerFile: 'server/v4FinalBuyerOpsApi.ts', mountToken: '/api/v1/final-ops/buyer/', probeMethod: 'GET',
    probePath: `/api/v1/final-ops/buyer/venues?limit=25&destinationId=buyer.venues.map&kind=access&propertyId=${PROP_A}`, allowedRoles: ['BUYER', 'ADMIN'], deniedRoles: ['AGENCY', 'WORKER'] },
  'buyer.venues.multi-property': { handlerFile: 'server/v4FinalBuyerOpsApi.ts', mountToken: '/api/v1/final-ops/buyer/', probeMethod: 'GET',
    probePath: `/api/v1/final-ops/buyer/venues?limit=25&destinationId=buyer.venues.multi-property&kind=access&propertyId=${PROP_A}`, allowedRoles: ['BUYER', 'ADMIN'], deniedRoles: ['AGENCY', 'WORKER'] },
  'buyer.venues.walkthrough': { handlerFile: 'server/v4FinalBuyerOpsApi.ts', mountToken: '/api/v1/final-ops/buyer/', probeMethod: 'GET',
    probePath: `/api/v1/final-ops/buyer/venues?limit=25&destinationId=buyer.venues.walkthrough&kind=access&propertyId=${PROP_A}`, allowedRoles: ['BUYER', 'ADMIN'], deniedRoles: ['AGENCY', 'WORKER'] },
  'buyer.venues.zones': { handlerFile: 'server/v4FinalBuyerOpsApi.ts', mountToken: '/api/v1/final-ops/buyer/', probeMethod: 'GET',
    probePath: `/api/v1/final-ops/buyer/venues?limit=25&destinationId=buyer.venues.zones&kind=rules&propertyId=${PROP_A}`, allowedRoles: ['BUYER', 'ADMIN'], deniedRoles: ['AGENCY', 'WORKER'] },
  'worker.appeals.evidence': { handlerFile: 'server/remainingOps038Api.ts', mountToken: '/api/v1/ext-038/', probeMethod: 'GET',
    probePath: '/api/v1/ext-038/records?domainKey=WORKER_RIGHTS&destinationId=worker.appeals.evidence', allowedRoles: ['WORKER', 'ADMIN'], deniedRoles: ['BUYER', 'AGENCY'] },
  'worker.appeals.resolved': { handlerFile: 'server/remainingOps038Api.ts', mountToken: '/api/v1/ext-038/', probeMethod: 'GET',
    probePath: '/api/v1/ext-038/records?domainKey=WORKER_RIGHTS&destinationId=worker.appeals.resolved', allowedRoles: ['WORKER', 'ADMIN'], deniedRoles: ['BUYER', 'AGENCY'] },
  'worker.appeals.sla': { handlerFile: 'server/remainingOps038Api.ts', mountToken: '/api/v1/ext-038/', probeMethod: 'GET',
    probePath: '/api/v1/ext-038/records?domainKey=WORKER_RIGHTS&destinationId=worker.appeals.sla', allowedRoles: ['WORKER', 'ADMIN'], deniedRoles: ['BUYER', 'AGENCY'] },
  'buyer.home.today-shifts': {
    handlerFile: 'server/v4PendingBuyerApi.ts',
    mountToken: '/api/v1/pending/buyer/',
    probeMethod: 'GET',
    probePath: '/api/v1/pending/buyer/today-shifts',
    allowedRoles: ['BUYER', 'ADMIN'],
    deniedRoles: ['WORKER', 'AGENCY'],
    expectedSuccessStatus: 200,
  },
  'buyer.home.shift-feed': {
    handlerFile: 'server/v4PendingBuyerApi.ts',
    mountToken: '/api/v1/pending/buyer/',
    probeMethod: 'GET',
    probePath: '/api/v1/pending/buyer/shift-feed',
    allowedRoles: ['BUYER', 'ADMIN'],
    deniedRoles: ['WORKER', 'AGENCY'],
    expectedSuccessStatus: 200,
  },
  'buyer.gate.checkouts': {
    handlerFile: 'server/v4PendingBuyerApi.ts',
    mountToken: '/api/v1/pending/buyer/',
    probeMethod: 'GET',
    probePath: '/api/v1/pending/buyer/gate/checkouts',
    allowedRoles: ['BUYER', 'ADMIN'],
    deniedRoles: ['WORKER', 'AGENCY'],
    expectedSuccessStatus: 200,
  },
  'buyer.gate.supervisor-pad': {
    handlerFile: 'server/v4PendingBuyerApi.ts',
    mountToken: '/api/v1/pending/buyer/',
    probeMethod: 'GET',
    probePath: '/api/v1/pending/buyer/gate/supervisor-pad',
    allowedRoles: ['BUYER', 'ADMIN'],
    deniedRoles: ['WORKER', 'AGENCY'],
    expectedSuccessStatus: 200,
  },
  'buyer.invoices.payment-status': {
    handlerFile: 'server/v4PendingBuyerApi.ts',
    mountToken: '/api/v1/pending/buyer/',
    probeMethod: 'GET',
    probePath: '/api/v1/pending/buyer/invoices/payment-status',
    allowedRoles: ['BUYER', 'ADMIN'],
    deniedRoles: ['WORKER', 'AGENCY'],
    expectedSuccessStatus: 200,
  },
  'buyer.compliance.records': {
    handlerFile: 'server/v4PendingBuyerApi.ts',
    mountToken: '/api/v1/pending/buyer/',
    probeMethod: 'GET',
    probePath: '/api/v1/pending/buyer/compliance/records',
    allowedRoles: ['BUYER', 'ADMIN'],
    deniedRoles: ['WORKER', 'AGENCY'],
    expectedSuccessStatus: 200,
  },
  'buyer.compliance.muster-archive': {
    handlerFile: 'server/v4PendingBuyerApi.ts',
    mountToken: '/api/v1/pending/buyer/',
    probeMethod: 'GET',
    probePath: '/api/v1/pending/buyer/compliance/muster-archive',
    allowedRoles: ['BUYER', 'ADMIN'],
    deniedRoles: ['WORKER', 'AGENCY'],
    expectedSuccessStatus: 200,
  },
  'worker.scan.offline-queue': {
    handlerFile: 'server/v4PendingWorkerApi.ts',
    mountToken: '/api/v1/pending/worker/',
    probeMethod: 'GET',
    probePath: '/api/v1/pending/worker/scan/offline-queue',
    allowedRoles: ['WORKER'],
    deniedRoles: ['ADMIN', 'BUYER', 'AGENCY'],
    expectedSuccessStatus: 200,
  },
  'worker.scan.receipts': {
    handlerFile: 'server/v4PendingWorkerApi.ts',
    mountToken: '/api/v1/pending/worker/',
    probeMethod: 'GET',
    probePath: '/api/v1/pending/worker/scan/receipts',
    allowedRoles: ['WORKER'],
    deniedRoles: ['ADMIN', 'BUYER', 'AGENCY'],
    expectedSuccessStatus: 200,
  },
  'worker.scan.fallback': {
    handlerFile: 'server/v4PendingWorkerApi.ts',
    mountToken: '/api/v1/pending/worker/',
    probeMethod: 'GET',
    probePath: '/api/v1/pending/worker/scan/fallback',
    allowedRoles: ['WORKER'],
    deniedRoles: ['ADMIN', 'BUYER', 'AGENCY'],
    expectedSuccessStatus: 200,
  },
  'worker.scan.history': {
    handlerFile: 'server/v4PendingWorkerApi.ts',
    mountToken: '/api/v1/pending/worker/',
    probeMethod: 'GET',
    probePath: '/api/v1/pending/worker/scan/history',
    allowedRoles: ['WORKER'],
    deniedRoles: ['ADMIN', 'BUYER', 'AGENCY'],
    expectedSuccessStatus: 200,
  },
  'worker.earnings.statements': {
    handlerFile: 'server/v4PendingWorkerApi.ts',
    mountToken: '/api/v1/pending/worker/',
    probeMethod: 'GET',
    probePath: '/api/v1/pending/worker/earnings/statements',
    allowedRoles: ['WORKER'],
    deniedRoles: ['ADMIN', 'BUYER', 'AGENCY'],
    expectedSuccessStatus: 200,
  },
  'worker.earnings.zero-fee': {
    handlerFile: 'server/v4PendingWorkerApi.ts',
    mountToken: '/api/v1/pending/worker/',
    probeMethod: 'GET',
    probePath: '/api/v1/pending/worker/earnings/zero-fee',
    allowedRoles: ['WORKER'],
    deniedRoles: ['ADMIN', 'BUYER', 'AGENCY'],
    expectedSuccessStatus: 200,
  },
  'worker.earnings.status': {
    handlerFile: 'server/v4PendingWorkerApi.ts',
    mountToken: '/api/v1/pending/worker/',
    probeMethod: 'GET',
    probePath: '/api/v1/pending/worker/earnings/status',
    allowedRoles: ['WORKER'],
    deniedRoles: ['ADMIN', 'BUYER', 'AGENCY'],
    expectedSuccessStatus: 200,
  },

  // Verified in docs/INTEGRATION_PENDING_ROUTE_AUDIT.md: GET /api/v1/standby-callouts/offers/mine
  // (standbyCalloutsApi.ts:1100, WORKER-only 403 for other roles; mounted in server/index.ts).
  'worker.schedule.offers': {
    handlerFile: 'server/standbyCalloutsApi.ts',
    mountToken: '/api/v1/standby-callouts/',
    probeMethod: 'GET',
    probePath: '/api/v1/standby-callouts/offers/mine',
    allowedRoles: ['WORKER'],
    deniedRoles: ['ADMIN', 'BUYER', 'AGENCY'],
  },
  // Verified in docs/INTEGRATION_PENDING_ROUTE_AUDIT.md: GET /api/v1/approvals/queue
  // (unifiedApprovalsApi.ts:728; WORKER 403 at :718; kind filter covers BOOKING_CORRECTION,
  // WORKER_SWAP, SHIFT_QUOTE for the buyer pending-review destination).
  'agency.dispatch.board': {
    handlerFile: 'server/v4PendingAgencyApi.ts',
    mountToken: '/api/v1/pending/agency/',
    probeMethod: 'GET',
    probePath: '/api/v1/pending/agency/dispatch/board',
    allowedRoles: ['AGENCY', 'ADMIN'],
    deniedRoles: ['BUYER', 'WORKER'],
    expectedSuccessStatus: 200,
  },
  'agency.dispatch.transport': {
    handlerFile: 'server/v4PendingAgencyApi.ts',
    mountToken: '/api/v1/pending/agency/',
    probeMethod: 'GET',
    probePath: '/api/v1/pending/agency/dispatch/transport',
    allowedRoles: ['AGENCY', 'ADMIN'],
    deniedRoles: ['BUYER', 'WORKER'],
    expectedSuccessStatus: 200,
  },
  'agency.dispatch.reports': {
    handlerFile: 'server/v4PendingAgencyApi.ts',
    mountToken: '/api/v1/pending/agency/',
    probeMethod: 'GET',
    probePath: '/api/v1/pending/agency/dispatch/reports',
    allowedRoles: ['AGENCY', 'ADMIN'],
    deniedRoles: ['BUYER', 'WORKER'],
    expectedSuccessStatus: 200,
  },
  'agency.vault.pf-esic': {
    handlerFile: 'server/v4PendingAgencyApi.ts',
    mountToken: '/api/v1/pending/agency/',
    probeMethod: 'GET',
    probePath: '/api/v1/pending/agency/vault/pf-esic',
    allowedRoles: ['AGENCY', 'ADMIN'],
    deniedRoles: ['BUYER', 'WORKER'],
    expectedSuccessStatus: 200,
  },
  'agency.vault.licences': {
    handlerFile: 'server/v4PendingAgencyApi.ts',
    mountToken: '/api/v1/pending/agency/',
    probeMethod: 'GET',
    probePath: '/api/v1/pending/agency/vault/licences',
    allowedRoles: ['AGENCY', 'ADMIN'],
    deniedRoles: ['BUYER', 'WORKER'],
    expectedSuccessStatus: 200,
  },
  'agency.vault.insurance': {
    handlerFile: 'server/v4PendingAgencyApi.ts',
    mountToken: '/api/v1/pending/agency/',
    probeMethod: 'GET',
    probePath: '/api/v1/pending/agency/vault/insurance',
    allowedRoles: ['AGENCY', 'ADMIN'],
    deniedRoles: ['BUYER', 'WORKER'],
    expectedSuccessStatus: 200,
  },
  'agency.settlements.summary': {
    handlerFile: 'server/v4PendingAgencyApi.ts',
    mountToken: '/api/v1/pending/agency/',
    probeMethod: 'GET',
    probePath: '/api/v1/pending/agency/settlements/summary',
    allowedRoles: ['AGENCY', 'ADMIN'],
    deniedRoles: ['BUYER', 'WORKER'],
    expectedSuccessStatus: 200,
  },
  'admin.compliance.vendor-docs': {
    handlerFile: 'server/v4PendingAgencyApi.ts',
    mountToken: '/api/v1/pending/admin/compliance/',
    probeMethod: 'GET',
    probePath: '/api/v1/pending/admin/compliance/vendor-docs',
    allowedRoles: ['ADMIN'],
    deniedRoles: ['BUYER', 'WORKER', 'AGENCY'],
    expectedSuccessStatus: 200,
  },
  'buyer.approvals.pending-reports': {
    handlerFile: 'server/unifiedApprovalsApi.ts',
    mountToken: '/api/v1/approvals/',
    probeMethod: 'GET',
    probePath: '/api/v1/approvals/queue',
    allowedRoles: ['BUYER', 'ADMIN', 'AGENCY'],
    deniedRoles: ['WORKER'],
  },
  // PARTIAL: same queue. Covers TENANT_FEATURE_FLAG and DISPUTE_RESOLUTION; has no report or OT kind.
  'admin.approvals.inbox': {
    handlerFile: 'server/unifiedApprovalsApi.ts',
    mountToken: '/api/v1/approvals/',
    probeMethod: 'GET',
    probePath: '/api/v1/approvals/queue',
    allowedRoles: ['ADMIN', 'BUYER', 'AGENCY'],
    deniedRoles: ['WORKER'],
  },
  'worker.safety.report': {
    handlerFile: 'server/safetySosApi.ts',
    mountToken: '/api/v1/safety/',
    probeMethod: 'GET',
    probePath: '/api/v1/safety/incidents',
    allowedRoles: ['WORKER', 'BUYER', 'AGENCY', 'ADMIN'],
    deniedRoles: [],
    expectsZodWriteOrQuery: true,
    badWritePath: '/api/v1/safety/incidents',
    badWriteBody: { title: '' },
  },
  'worker.appeals.submit': {
    handlerFile: 'server/safetySosApi.ts',
    mountToken: '/api/v1/safety/',
    probeMethod: 'GET',
    probePath: '/api/v1/safety/appeals',
    allowedRoles: ['WORKER', 'ADMIN'],
    deniedRoles: ['BUYER', 'AGENCY'],
    expectsZodWriteOrQuery: true,
    badWritePath: '/api/v1/safety/appeals',
    badWriteBody: { reason: '' },
  },
  'admin.disputes.worker-appeals': {
    handlerFile: 'server/safetySosApi.ts',
    mountToken: '/api/v1/safety/',
    probeMethod: 'GET',
    probePath: '/api/v1/safety/appeals',
    allowedRoles: ['ADMIN'],
    deniedRoles: ['BUYER', 'AGENCY'],
    expectsZodWriteOrQuery: true,
  },
  'admin.compliance.dsar-queue': {
    handlerFile: 'server/safetySosApi.ts',
    mountToken: '/api/v1/safety/',
    probeMethod: 'GET',
    probePath: '/api/v1/safety/dpdp',
    allowedRoles: ['ADMIN', 'WORKER', 'BUYER', 'AGENCY'],
    deniedRoles: [],
    expectsZodWriteOrQuery: true,
  },
  'buyer.compliance.incidents': {
    handlerFile: 'server/safetySosApi.ts',
    mountToken: '/api/v1/safety/',
    probeMethod: 'GET',
    probePath: '/api/v1/safety/incidents',
    allowedRoles: ['BUYER', 'ADMIN'],
    deniedRoles: [],
    expectsZodWriteOrQuery: true,
  },
  'admin.team-leads.roster': {
    handlerFile: 'server/teamReliabilityApi.ts',
    mountToken: '/api/v1/standby-callouts/',
    probeMethod: 'GET',
    probePath: '/api/v1/standby-callouts/reliability?view=captains',
    allowedRoles: ['ADMIN', 'BUYER', 'AGENCY'],
    deniedRoles: ['WORKER'],
  },
  'admin.team-leads.ratings': {
    handlerFile: 'server/teamReliabilityApi.ts',
    mountToken: '/api/v1/standby-callouts/',
    probeMethod: 'GET',
    probePath: '/api/v1/standby-callouts/reliability?view=tier',
    allowedRoles: ['ADMIN', 'AGENCY'],
    deniedRoles: ['BUYER', 'WORKER'],
  },
  'admin.team-leads.coverage': {
    handlerFile: 'server/teamReliabilityApi.ts',
    mountToken: '/api/v1/standby-callouts/',
    probeMethod: 'GET',
    probePath: '/api/v1/standby-callouts/reliability?view=coverage',
    allowedRoles: ['ADMIN', 'BUYER', 'AGENCY'],
    deniedRoles: ['WORKER'],
  },
  'buyer.leads.preferred': {
    handlerFile: 'server/teamReliabilityApi.ts',
    mountToken: '/api/v1/standby-callouts/',
    probeMethod: 'GET',
    probePath: '/api/v1/standby-callouts/reliability?view=captains',
    allowedRoles: ['BUYER', 'ADMIN', 'AGENCY'],
    deniedRoles: ['WORKER'],
  },
  'buyer.leads.feedback': {
    handlerFile: 'server/teamReliabilityApi.ts',
    mountToken: '/api/v1/standby-callouts/',
    probeMethod: 'GET',
    probePath: '/api/v1/standby-callouts/reliability?view=feedback',
    allowedRoles: ['BUYER', 'ADMIN', 'AGENCY'],
    deniedRoles: ['WORKER'],
  },
  'buyer.agencies.directory': {
    handlerFile: 'server/teamReliabilityApi.ts',
    mountToken: '/api/v1/standby-callouts/',
    probeMethod: 'GET',
    probePath: '/api/v1/standby-callouts/reliability?view=partners',
    allowedRoles: ['BUYER', 'ADMIN'],
    deniedRoles: ['AGENCY', 'WORKER'],
  },
  'agency.home.sla-health': {
    handlerFile: 'server/teamReliabilityApi.ts',
    mountToken: '/api/v1/standby-callouts/',
    probeMethod: 'GET',
    probePath: '/api/v1/standby-callouts/reliability?view=sla',
    allowedRoles: ['AGENCY', 'ADMIN'],
    deniedRoles: ['BUYER', 'WORKER'],
  },
  'agency.dispatch.no-show': {
    handlerFile: 'server/teamReliabilityApi.ts',
    mountToken: '/api/v1/standby-callouts/',
    probeMethod: 'GET',
    probePath: '/api/v1/standby-callouts/reliability?view=captains',
    allowedRoles: ['AGENCY', 'ADMIN', 'BUYER'],
    deniedRoles: ['WORKER'],
  },
  'agency.leads.assignments': {
    handlerFile: 'server/teamReliabilityApi.ts',
    mountToken: '/api/v1/standby-callouts/',
    probeMethod: 'GET',
    probePath: '/api/v1/standby-callouts/reliability?view=captains',
    allowedRoles: ['AGENCY', 'ADMIN', 'BUYER'],
    deniedRoles: ['WORKER'],
  },
  'agency.leads.performance': {
    handlerFile: 'server/teamReliabilityApi.ts',
    mountToken: '/api/v1/standby-callouts/',
    probeMethod: 'GET',
    probePath: '/api/v1/standby-callouts/reliability?view=coverage',
    allowedRoles: ['AGENCY', 'ADMIN', 'BUYER'],
    deniedRoles: ['WORKER'],
  },
  'agency.reliability.hotels': {
    handlerFile: 'server/teamReliabilityApi.ts',
    mountToken: '/api/v1/standby-callouts/',
    probeMethod: 'GET',
    probePath: '/api/v1/standby-callouts/reliability?view=feedback',
    allowedRoles: ['AGENCY', 'ADMIN', 'BUYER'],
    deniedRoles: ['WORKER'],
  },
  'agency.reliability.tier': {
    handlerFile: 'server/teamReliabilityApi.ts',
    mountToken: '/api/v1/standby-callouts/',
    probeMethod: 'GET',
    probePath: '/api/v1/standby-callouts/reliability?view=tier',
    allowedRoles: ['AGENCY', 'ADMIN'],
    deniedRoles: ['BUYER', 'WORKER'],
  },
  'agency.standby.callouts': {
    handlerFile: 'server/standbyCalloutsApi.ts',
    mountToken: '/api/v1/standby-callouts/',
    probeMethod: 'GET',
    probePath: '/api/v1/standby-callouts/batches',
    allowedRoles: ['AGENCY', 'ADMIN', 'BUYER'],
    deniedRoles: ['WORKER'],
  },
  'agency.standby.confirmations': {
    handlerFile: 'server/standbyCalloutsApi.ts',
    mountToken: '/api/v1/standby-callouts/',
    probeMethod: 'GET',
    probePath: '/api/v1/standby-callouts/batches',
    allowedRoles: ['AGENCY', 'ADMIN', 'BUYER'],
    deniedRoles: ['WORKER'],
  },
  'agency.standby.history': {
    handlerFile: 'server/standbyCalloutsApi.ts',
    mountToken: '/api/v1/standby-callouts/',
    probeMethod: 'GET',
    probePath: '/api/v1/standby-callouts/batches',
    allowedRoles: ['AGENCY', 'ADMIN', 'BUYER'],
    deniedRoles: ['WORKER'],
  },
  'agency.standby.zones': {
    handlerFile: 'server/standbyCalloutsApi.ts',
    mountToken: '/api/v1/standby-callouts/',
    probeMethod: 'GET',
    probePath: '/api/v1/standby-callouts/zones',
    allowedRoles: ['AGENCY', 'ADMIN', 'BUYER'],
    deniedRoles: ['WORKER'],
  },
  'admin.command.incidents': {
    handlerFile: 'server/safetySosApi.ts',
    mountToken: '/api/v1/safety/',
    probeMethod: 'GET',
    probePath: '/api/v1/safety/incidents',
    allowedRoles: ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'],
    deniedRoles: [],
  },
  'buyer.leads.incidents': {
    handlerFile: 'server/safetySosApi.ts',
    mountToken: '/api/v1/safety/',
    probeMethod: 'GET',
    probePath: '/api/v1/safety/incidents',
    allowedRoles: ['BUYER', 'ADMIN', 'AGENCY', 'WORKER'],
    deniedRoles: [],
  },
  'agency.leads.escalations': {
    handlerFile: 'server/safetySosApi.ts',
    mountToken: '/api/v1/safety/',
    probeMethod: 'GET',
    probePath: '/api/v1/safety/incidents',
    allowedRoles: ['AGENCY', 'ADMIN', 'BUYER', 'WORKER'],
    deniedRoles: [],
  },
  'buyer.compliance.dpdp': {
    handlerFile: 'server/safetySosApi.ts',
    mountToken: '/api/v1/safety/',
    probeMethod: 'GET',
    probePath: '/api/v1/safety/dpdp',
    allowedRoles: ['BUYER', 'ADMIN', 'AGENCY', 'WORKER'],
    deniedRoles: [],
  },
  'worker.trust.consent': {
    handlerFile: 'server/safetySosApi.ts',
    mountToken: '/api/v1/safety/',
    probeMethod: 'GET',
    probePath: '/api/v1/safety/dpdp',
    allowedRoles: ['WORKER', 'ADMIN', 'BUYER', 'AGENCY'],
    deniedRoles: [],
  },
  'worker.appeals.open': {
    handlerFile: 'server/safetySosApi.ts',
    mountToken: '/api/v1/safety/',
    probeMethod: 'GET',
    probePath: '/api/v1/safety/appeals',
    allowedRoles: ['WORKER', 'ADMIN'],
    deniedRoles: ['BUYER', 'AGENCY'],
  },
  // ---- PUBLIC catalog + intake routes (GM25 INTEGRATION_PENDING, public contract) ----
  'public.overview.home': {
    handlerFile: 'server/v4PendingPublicApi.ts',
    mountToken: '/api/v1/public/catalog',
    probeMethod: 'GET',
    probePath: '/api/v1/public/catalog/public.overview.home',
    allowedRoles: [],
    deniedRoles: [],
    expectedSuccessStatus: 200,
    publicRoute: true,
  },
  'public.overview.cities': {
    handlerFile: 'server/v4PendingPublicApi.ts',
    mountToken: '/api/v1/public/catalog',
    probeMethod: 'GET',
    probePath: '/api/v1/public/catalog/public.overview.cities',
    allowedRoles: [],
    deniedRoles: [],
    expectedSuccessStatus: 200,
    publicRoute: true,
  },
  'public.overview.zero-fee': {
    handlerFile: 'server/v4PendingPublicApi.ts',
    mountToken: '/api/v1/public/catalog',
    probeMethod: 'GET',
    probePath: '/api/v1/public/catalog/public.overview.zero-fee',
    allowedRoles: [],
    deniedRoles: [],
    expectedSuccessStatus: 200,
    publicRoute: true,
  },
  'public.hotels.overview': {
    handlerFile: 'server/v4PendingPublicApi.ts',
    mountToken: '/api/v1/public/catalog',
    probeMethod: 'GET',
    probePath: '/api/v1/public/catalog/public.hotels.overview',
    allowedRoles: [],
    deniedRoles: [],
    expectedSuccessStatus: 200,
    publicRoute: true,
  },
  'public.hotels.demo': {
    handlerFile: 'server/v4PendingPublicApi.ts',
    mountToken: '/api/v1/public/catalog',
    probeMethod: 'GET',
    probePath: '/api/v1/public/catalog/public.hotels.demo',
    allowedRoles: [],
    deniedRoles: [],
    expectedSuccessStatus: 200,
    publicRoute: true,
  },
  'public.agencies.overview': {
    handlerFile: 'server/v4PendingPublicApi.ts',
    mountToken: '/api/v1/public/catalog',
    probeMethod: 'GET',
    probePath: '/api/v1/public/catalog/public.agencies.overview',
    allowedRoles: [],
    deniedRoles: [],
    expectedSuccessStatus: 200,
    publicRoute: true,
  },
  'public.security.architecture': {
    handlerFile: 'server/v4PendingPublicApi.ts',
    mountToken: '/api/v1/public/catalog',
    probeMethod: 'GET',
    probePath: '/api/v1/public/catalog/public.security.architecture',
    allowedRoles: [],
    deniedRoles: [],
    expectedSuccessStatus: 200,
    publicRoute: true,
  },
  'public.security.audit': {
    handlerFile: 'server/v4PendingPublicApi.ts',
    mountToken: '/api/v1/public/catalog',
    probeMethod: 'GET',
    probePath: '/api/v1/public/catalog/public.security.audit',
    allowedRoles: [],
    deniedRoles: [],
    expectedSuccessStatus: 200,
    publicRoute: true,
  },
  'public.pricing.overview': {
    handlerFile: 'server/v4PendingPublicApi.ts',
    mountToken: '/api/v1/public/catalog',
    probeMethod: 'GET',
    probePath: '/api/v1/public/catalog/public.pricing.overview',
    allowedRoles: [],
    deniedRoles: [],
    expectedSuccessStatus: 200,
    publicRoute: true,
  },
  'public.access.support': {
    handlerFile: 'server/v4PublicSupportTicketGuard.ts',
    mountToken: '/api/v1/public/support-tickets',
    probeMethod: 'POST',
    probePath: '/api/v1/public/support-tickets',
    allowedRoles: [],
    deniedRoles: [],
    publicRoute: true,
  },
};

// Batch 2 live routes are distinct from the existing GM25 compatibility probes.
const BATCH2_WIRED_ROUTE_MATRIX: Readonly<Record<string, RouteSpec>> = {
  'admin.command.broadcasts': { handlerFile: 'server/v4FinalAdminOpsApi.ts', mountToken: '/api/v1/final-ops/admin/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/admin/command?destinationId=admin.command.broadcasts', allowedRoles: ['ADMIN'], deniedRoles: ['BUYER', 'AGENCY', 'WORKER'] },
  'admin.command.city-board': { handlerFile: 'server/v4FinalAdminOpsApi.ts', mountToken: '/api/v1/final-ops/admin/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/admin/command?destinationId=admin.command.city-board', allowedRoles: ['ADMIN'], deniedRoles: ['BUYER', 'AGENCY', 'WORKER'] },
  'admin.command.handover': { handlerFile: 'server/v4FinalAdminOpsApi.ts', mountToken: '/api/v1/final-ops/admin/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/admin/command?destinationId=admin.command.handover', allowedRoles: ['ADMIN'], deniedRoles: ['BUYER', 'AGENCY', 'WORKER'] },
  'admin.command.sla-timers': { handlerFile: 'server/v4FinalAdminOpsApi.ts', mountToken: '/api/v1/final-ops/admin/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/admin/command?destinationId=admin.command.sla-timers', allowedRoles: ['ADMIN'], deniedRoles: ['BUYER', 'AGENCY', 'WORKER'] },
  'agency.home.check-in-live': { handlerFile: 'server/v4FinalAgencyOpsApi.ts', mountToken: '/api/v1/final-ops/agency/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/agency/home', allowedRoles: ['AGENCY', 'ADMIN'], deniedRoles: ['BUYER', 'WORKER'] },
  'agency.home.handover': { handlerFile: 'server/v4FinalAgencyOpsApi.ts', mountToken: '/api/v1/final-ops/agency/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/agency/home', allowedRoles: ['AGENCY', 'ADMIN'], deniedRoles: ['BUYER', 'WORKER'] },
  'agency.home.notifications': { handlerFile: 'server/v4FinalAgencyOpsApi.ts', mountToken: '/api/v1/final-ops/agency/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/agency/home', allowedRoles: ['AGENCY', 'ADMIN'], deniedRoles: ['BUYER', 'WORKER'] },
  'agency.home.urgent-fill': { handlerFile: 'server/v4FinalAgencyOpsApi.ts', mountToken: '/api/v1/final-ops/agency/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/agency/home', allowedRoles: ['AGENCY', 'ADMIN'], deniedRoles: ['BUYER', 'WORKER'] },
  'buyer.approvals.history': { handlerFile: 'server/remainingOps038Api.ts', mountToken: '/api/v1/ext-038/', probeMethod: 'GET',
    probePath: '/api/v1/ext-038/records?domainKey=BUYER_APPROVALS&destinationId=buyer.approvals.history', allowedRoles: ['BUYER', 'ADMIN'], deniedRoles: ['AGENCY', 'WORKER'] },
  'buyer.approvals.pending-reports': { handlerFile: 'server/remainingOps038Api.ts', mountToken: '/api/v1/ext-038/', probeMethod: 'GET',
    probePath: '/api/v1/ext-038/records?domainKey=BUYER_APPROVALS&destinationId=buyer.approvals.pending-reports', allowedRoles: ['BUYER', 'ADMIN'], deniedRoles: ['AGENCY', 'WORKER'] },
  'buyer.home.alerts': { handlerFile: 'server/v4FinalBuyerOpsApi.ts', mountToken: '/api/v1/final-ops/buyer/', probeMethod: 'GET',
    probePath: `/api/v1/final-ops/buyer/home?destinationId=buyer.home.alerts&propertyId=${PROP_A}`, allowedRoles: ['BUYER', 'ADMIN'], deniedRoles: ['AGENCY', 'WORKER'] },
  'buyer.home.contacts': { handlerFile: 'server/v4FinalBuyerOpsApi.ts', mountToken: '/api/v1/final-ops/buyer/', probeMethod: 'GET',
    probePath: `/api/v1/final-ops/buyer/home?destinationId=buyer.home.contacts&propertyId=${PROP_A}`, allowedRoles: ['BUYER', 'ADMIN'], deniedRoles: ['AGENCY', 'WORKER'] },
  'buyer.home.shift-feed': { handlerFile: 'server/v4FinalBuyerOpsApi.ts', mountToken: '/api/v1/final-ops/buyer/', probeMethod: 'GET',
    probePath: `/api/v1/final-ops/buyer/home?destinationId=buyer.home.shift-feed&propertyId=${PROP_A}`, allowedRoles: ['BUYER', 'ADMIN'], deniedRoles: ['AGENCY', 'WORKER'] },
  'buyer.home.today-shifts': { handlerFile: 'server/v4FinalBuyerOpsApi.ts', mountToken: '/api/v1/final-ops/buyer/', probeMethod: 'GET',
    probePath: `/api/v1/final-ops/buyer/home?destinationId=buyer.home.today-shifts&propertyId=${PROP_A}`, allowedRoles: ['BUYER', 'ADMIN'], deniedRoles: ['AGENCY', 'WORKER'] },
};

// Batch 3 exact proven live route probes (legacy compatibility probes remain separate).
const BATCH3_WIRED_ROUTE_MATRIX: Readonly<Record<string, RouteSpec>> = {
  'admin.approvals.credit-limits': { handlerFile: 'server/remainingOps038Api.ts', mountToken: '/api/v1/ext-038/', probeMethod: 'GET',
    probePath: '/api/v1/ext-038/records?domainKey=ADMIN_APPROVALS&destinationId=admin.approvals.credit-limits', allowedRoles: ['ADMIN'], deniedRoles: ['BUYER', 'AGENCY', 'WORKER'] },
  'admin.approvals.rate-cards': { handlerFile: 'server/remainingOps038Api.ts', mountToken: '/api/v1/ext-038/', probeMethod: 'GET',
    probePath: '/api/v1/ext-038/records?domainKey=ADMIN_APPROVALS&destinationId=admin.approvals.rate-cards', allowedRoles: ['ADMIN'], deniedRoles: ['BUYER', 'AGENCY', 'WORKER'] },
  'admin.approvals.waivers': { handlerFile: 'server/remainingOps038Api.ts', mountToken: '/api/v1/ext-038/', probeMethod: 'GET',
    probePath: '/api/v1/ext-038/records?domainKey=ADMIN_APPROVALS&destinationId=admin.approvals.waivers', allowedRoles: ['ADMIN'], deniedRoles: ['BUYER', 'AGENCY', 'WORKER'] },
  'admin.compliance.certifications': { handlerFile: 'server/remainingOps038Api.ts', mountToken: '/api/v1/ext-038/', probeMethod: 'GET',
    probePath: '/api/v1/ext-038/records?domainKey=ADMIN_COMPLIANCE&destinationId=admin.compliance.certifications', allowedRoles: ['ADMIN'], deniedRoles: ['BUYER', 'AGENCY', 'WORKER'] },
  'admin.compliance.grievance-log': { handlerFile: 'server/remainingOps038Api.ts', mountToken: '/api/v1/ext-038/', probeMethod: 'GET',
    probePath: '/api/v1/ext-038/records?domainKey=ADMIN_COMPLIANCE&destinationId=admin.compliance.grievance-log', allowedRoles: ['ADMIN'], deniedRoles: ['BUYER', 'AGENCY', 'WORKER'] },
  'admin.team-leads.briefings': { handlerFile: 'server/remainingOps038Api.ts', mountToken: '/api/v1/ext-038/', probeMethod: 'GET',
    probePath: '/api/v1/ext-038/records?domainKey=ADMIN_WORKFORCE&destinationId=admin.team-leads.briefings', allowedRoles: ['ADMIN'], deniedRoles: ['BUYER', 'AGENCY', 'WORKER'] },
  'agency.crew.attendance-log': { handlerFile: 'server/v4FinalAgencyOpsApi.ts', mountToken: '/api/v1/final-ops/agency/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/agency/crew', allowedRoles: ['AGENCY', 'ADMIN'], deniedRoles: ['BUYER', 'WORKER'] },
  'agency.crew.availability': { handlerFile: 'server/v4FinalAgencyOpsApi.ts', mountToken: '/api/v1/final-ops/agency/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/agency/crew', allowedRoles: ['AGENCY', 'ADMIN'], deniedRoles: ['BUYER', 'WORKER'] },
  'agency.crew.directory': { handlerFile: 'server/v4FinalAgencyOpsApi.ts', mountToken: '/api/v1/final-ops/agency/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/agency/crew', allowedRoles: ['AGENCY', 'ADMIN'], deniedRoles: ['BUYER', 'WORKER'] },
  'agency.crew.skills': { handlerFile: 'server/v4FinalAgencyOpsApi.ts', mountToken: '/api/v1/final-ops/agency/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/agency/crew', allowedRoles: ['AGENCY', 'ADMIN'], deniedRoles: ['BUYER', 'WORKER'] },
  'agency.crew.training': { handlerFile: 'server/v4FinalAgencyOpsApi.ts', mountToken: '/api/v1/final-ops/agency/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/agency/crew', allowedRoles: ['AGENCY', 'ADMIN'], deniedRoles: ['BUYER', 'WORKER'] },
  'agency.dispatch.board': { handlerFile: 'server/v4FinalAgencyOpsApi.ts', mountToken: '/api/v1/final-ops/agency/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/agency/dispatch', allowedRoles: ['AGENCY', 'ADMIN'], deniedRoles: ['BUYER', 'WORKER'] },
  'agency.dispatch.reports': { handlerFile: 'server/v4FinalAgencyOpsApi.ts', mountToken: '/api/v1/final-ops/agency/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/agency/dispatch', allowedRoles: ['AGENCY', 'ADMIN'], deniedRoles: ['BUYER', 'WORKER'] },
  'agency.dispatch.transport': { handlerFile: 'server/v4FinalAgencyOpsApi.ts', mountToken: '/api/v1/final-ops/agency/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/agency/dispatch', allowedRoles: ['AGENCY', 'ADMIN'], deniedRoles: ['BUYER', 'WORKER'] },
  'agency.jobs.history': { handlerFile: 'server/v4FinalAgencyOpsApi.ts', mountToken: '/api/v1/final-ops/agency/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/agency/jobs', allowedRoles: ['AGENCY', 'ADMIN'], deniedRoles: ['BUYER', 'WORKER'] },
  'agency.jobs.open-bids': { handlerFile: 'server/v4FinalAgencyOpsApi.ts', mountToken: '/api/v1/final-ops/agency/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/agency/jobs', allowedRoles: ['AGENCY', 'ADMIN'], deniedRoles: ['BUYER', 'WORKER'] },
  'agency.leads.checklists': { handlerFile: 'server/v4FinalAgencyOpsApi.ts', mountToken: '/api/v1/final-ops/agency/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/agency/captain', allowedRoles: ['AGENCY', 'ADMIN'], deniedRoles: ['BUYER', 'WORKER'] },
  'agency.leads.communications': { handlerFile: 'server/v4FinalAgencyOpsApi.ts', mountToken: '/api/v1/final-ops/agency/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/agency/captain', allowedRoles: ['AGENCY', 'ADMIN'], deniedRoles: ['BUYER', 'WORKER'] },
  'agency.onboarding.agreements': { handlerFile: 'server/v4FinalAgencyOpsApi.ts', mountToken: '/api/v1/final-ops/agency/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/agency/onboarding', allowedRoles: ['AGENCY', 'ADMIN'], deniedRoles: ['BUYER', 'WORKER'] },
  'agency.onboarding.kyb': { handlerFile: 'server/remainingOps038Api.ts', mountToken: '/api/v1/ext-038/', probeMethod: 'GET',
    probePath: '/api/v1/ext-038/records?domainKey=AGENCY_COMPLIANCE&destinationId=agency.onboarding.kyb', allowedRoles: ['AGENCY', 'ADMIN'], deniedRoles: ['BUYER', 'WORKER'] },
  'agency.settings.privacy': { handlerFile: 'server/v4FinalAgencyOpsApi.ts', mountToken: '/api/v1/final-ops/agency/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/agency/settings', allowedRoles: ['AGENCY', 'ADMIN'], deniedRoles: ['BUYER', 'WORKER'] },
  'agency.vault.audits': { handlerFile: 'server/v4FinalAgencyOpsApi.ts', mountToken: '/api/v1/final-ops/agency/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/agency/onboarding', allowedRoles: ['AGENCY', 'ADMIN'], deniedRoles: ['BUYER', 'WORKER'] },
  'agency.vault.gst': { handlerFile: 'server/remainingOps038Api.ts', mountToken: '/api/v1/ext-038/', probeMethod: 'GET',
    probePath: '/api/v1/ext-038/records?domainKey=AGENCY_COMPLIANCE&destinationId=agency.vault.gst', allowedRoles: ['AGENCY', 'ADMIN'], deniedRoles: ['BUYER', 'WORKER'] },
  'buyer.agencies.agreements': { handlerFile: 'server/remainingOps038Api.ts', mountToken: '/api/v1/ext-038/', probeMethod: 'GET',
    probePath: '/api/v1/ext-038/records?domainKey=BUYER_RELATIONS&destinationId=buyer.agencies.agreements', allowedRoles: ['BUYER', 'ADMIN'], deniedRoles: ['AGENCY', 'WORKER'] },
  'buyer.approvals.break-rules': { handlerFile: 'server/remainingOps038Api.ts', mountToken: '/api/v1/ext-038/', probeMethod: 'GET',
    probePath: '/api/v1/ext-038/records?domainKey=BUYER_APPROVALS&destinationId=buyer.approvals.break-rules', allowedRoles: ['BUYER', 'ADMIN'], deniedRoles: ['AGENCY', 'WORKER'] },
  'buyer.approvals.early-release': { handlerFile: 'server/remainingOps038Api.ts', mountToken: '/api/v1/ext-038/', probeMethod: 'GET',
    probePath: '/api/v1/ext-038/records?domainKey=BUYER_APPROVALS&destinationId=buyer.approvals.early-release', allowedRoles: ['BUYER', 'ADMIN'], deniedRoles: ['AGENCY', 'WORKER'] },
  'buyer.approvals.headcount-edits': { handlerFile: 'server/remainingOps038Api.ts', mountToken: '/api/v1/ext-038/', probeMethod: 'GET',
    probePath: '/api/v1/ext-038/records?domainKey=BUYER_APPROVALS&destinationId=buyer.approvals.headcount-edits', allowedRoles: ['BUYER', 'ADMIN'], deniedRoles: ['AGENCY', 'WORKER'] },
  'buyer.bookings.drafts': { handlerFile: 'server/v4FinalBuyerOpsApi.ts', mountToken: '/api/v1/final-ops/buyer/', probeMethod: 'GET',
    probePath: `/api/v1/final-ops/buyer/bookings?destinationId=buyer.bookings.drafts&propertyId=${PROP_A}`, allowedRoles: ['BUYER', 'ADMIN'], deniedRoles: ['AGENCY', 'WORKER'] },
  'buyer.bookings.quotes': { handlerFile: 'server/v4FinalBuyerOpsApi.ts', mountToken: '/api/v1/final-ops/buyer/', probeMethod: 'GET',
    probePath: `/api/v1/final-ops/buyer/bookings?destinationId=buyer.bookings.quotes&propertyId=${PROP_A}`, allowedRoles: ['BUYER', 'ADMIN'], deniedRoles: ['AGENCY', 'WORKER'] },
  'buyer.bookings.templates': { handlerFile: 'server/v4FinalBuyerOpsApi.ts', mountToken: '/api/v1/final-ops/buyer/', probeMethod: 'GET',
    probePath: `/api/v1/final-ops/buyer/bookings?destinationId=buyer.bookings.templates&propertyId=${PROP_A}`, allowedRoles: ['BUYER', 'ADMIN'], deniedRoles: ['AGENCY', 'WORKER'] },
  'buyer.gate.checkouts': { handlerFile: 'server/remainingOps038Api.ts', mountToken: '/api/v1/ext-038/', probeMethod: 'GET',
    probePath: '/api/v1/ext-038/records?domainKey=BUYER_GATE&destinationId=buyer.gate.checkouts', allowedRoles: ['BUYER', 'ADMIN'], deniedRoles: ['AGENCY', 'WORKER'] },
  'buyer.gate.supervisor-pad': { handlerFile: 'server/remainingOps038Api.ts', mountToken: '/api/v1/ext-038/', probeMethod: 'GET',
    probePath: '/api/v1/ext-038/records?domainKey=BUYER_GATE&destinationId=buyer.gate.supervisor-pad', allowedRoles: ['BUYER', 'ADMIN'], deniedRoles: ['AGENCY', 'WORKER'] },
  'buyer.gate.uniform-check': { handlerFile: 'server/remainingOps038Api.ts', mountToken: '/api/v1/ext-038/', probeMethod: 'GET',
    probePath: '/api/v1/ext-038/records?domainKey=BUYER_GATE&destinationId=buyer.gate.uniform-check', allowedRoles: ['BUYER', 'ADMIN'], deniedRoles: ['AGENCY', 'WORKER'] },
  'buyer.home.quick-rebook': { handlerFile: 'server/v4FinalBuyerOpsApi.ts', mountToken: '/api/v1/final-ops/buyer/', probeMethod: 'GET',
    probePath: `/api/v1/final-ops/buyer/home?destinationId=buyer.home.quick-rebook&propertyId=${PROP_A}`, allowedRoles: ['BUYER', 'ADMIN'], deniedRoles: ['AGENCY', 'WORKER'] },
  'buyer.leads.briefing-notes': { handlerFile: 'server/remainingOps038Api.ts', mountToken: '/api/v1/ext-038/', probeMethod: 'GET',
    probePath: '/api/v1/ext-038/records?domainKey=BUYER_RELATIONS&destinationId=buyer.leads.briefing-notes', allowedRoles: ['BUYER', 'ADMIN'], deniedRoles: ['AGENCY', 'WORKER'] },
};

/** Batch 6: 6 destinations proven on live PG16 through the real product writers (buyer venue-rules, worker shift-ops / support-tickets). */
const BATCH6_WIRED_ROUTE_MATRIX: Readonly<Record<string, RouteSpec>> = {
  'buyer.compliance.records': { handlerFile: 'server/v4FinalBuyerOpsApi.ts', mountToken: '/api/v1/final-ops/buyer/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/buyer/compliance?destinationId=buyer.compliance.records', allowedRoles: ['BUYER', 'ADMIN'], deniedRoles: ['AGENCY', 'WORKER'] },
  'buyer.compliance.muster-archive': { handlerFile: 'server/v4FinalBuyerOpsApi.ts', mountToken: '/api/v1/final-ops/buyer/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/buyer/compliance?destinationId=buyer.compliance.muster-archive', allowedRoles: ['BUYER', 'ADMIN'], deniedRoles: ['AGENCY', 'WORKER'] },
  'worker.scan.offline-queue': { handlerFile: 'server/v4FinalWorkerOpsApi.ts', mountToken: '/api/v1/final-ops/worker/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/worker/shift-ops?limit=100', allowedRoles: ['WORKER', 'ADMIN'], deniedRoles: ['BUYER', 'AGENCY'] },
  'worker.scan.receipts': { handlerFile: 'server/v4FinalWorkerOpsApi.ts', mountToken: '/api/v1/final-ops/worker/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/worker/shift-ops?limit=100', allowedRoles: ['WORKER', 'ADMIN'], deniedRoles: ['BUYER', 'AGENCY'] },
  'worker.scan.history': { handlerFile: 'server/v4FinalWorkerOpsApi.ts', mountToken: '/api/v1/final-ops/worker/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/worker/shift-ops?limit=100', allowedRoles: ['WORKER', 'ADMIN'], deniedRoles: ['BUYER', 'AGENCY'] },
  'worker.scan.fallback': { handlerFile: 'server/v4FinalWorkerOpsApi.ts', mountToken: '/api/v1/final-ops/worker/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/worker/support-tickets?limit=100', allowedRoles: ['WORKER', 'ADMIN'], deniedRoles: ['BUYER', 'AGENCY'] },
};
/** Batch 7: 5 NOT_AVAILABLE destinations proven on live PG16 (reports-exports analytics/jobs; worker shift-ops / availability). */
const BATCH7_WIRED_ROUTE_MATRIX: Readonly<Record<string, RouteSpec>> = {
  'buyer.disputes.patterns': { handlerFile: 'server/v4ReportsExportsApi.ts', mountToken: '/api/v1/reports-exports/', probeMethod: 'GET',
    probePath: '/api/v1/reports-exports/analytics?reportKey=buyer.disputes.patterns&windowDays=30', allowedRoles: ['BUYER', 'ADMIN'], deniedRoles: ['AGENCY', 'WORKER'] },
  'agency.reliability.metrics': { handlerFile: 'server/v4ReportsExportsApi.ts', mountToken: '/api/v1/reports-exports/', probeMethod: 'GET',
    probePath: '/api/v1/reports-exports/analytics?reportKey=agency.reliability.metrics&windowDays=30', allowedRoles: ['AGENCY', 'ADMIN'], deniedRoles: ['BUYER', 'WORKER'] },
  'agency.reliability.variance': { handlerFile: 'server/v4ReportsExportsApi.ts', mountToken: '/api/v1/reports-exports/', probeMethod: 'GET',
    probePath: '/api/v1/reports-exports/analytics?reportKey=agency.reliability.variance&windowDays=30', allowedRoles: ['AGENCY', 'ADMIN'], deniedRoles: ['BUYER', 'WORKER'] },
  'worker.shift.summary': { handlerFile: 'server/v4FinalWorkerOpsApi.ts', mountToken: '/api/v1/final-ops/worker/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/worker/shift-ops?limit=100', allowedRoles: ['WORKER', 'ADMIN'], deniedRoles: ['BUYER', 'AGENCY'] },
  'worker.schedule.reminders': { handlerFile: 'server/v4FinalWorkerOpsApi.ts', mountToken: '/api/v1/final-ops/worker/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/worker/availability?limit=100', allowedRoles: ['WORKER', 'ADMIN'], deniedRoles: ['BUYER', 'AGENCY'] },
};
/** Batch 8: 9 gate-free destinations proven on live PG16 (shift-ops / availability writers; ADMIN-granted qualification). */
const BATCH9_WIRED_ROUTE_MATRIX: Readonly<Record<string, RouteSpec>> = {
  'buyer.settings.sessions': { handlerFile: 'server/productApi.ts', mountToken: '/api/v1/auth/sessions', probeMethod: 'GET',
    probePath: '/api/v1/auth/sessions', allowedRoles: ['BUYER', 'ADMIN'], deniedRoles: [] },
  'agency.settings.sessions': { handlerFile: 'server/productApi.ts', mountToken: '/api/v1/auth/sessions', probeMethod: 'GET',
    probePath: '/api/v1/auth/sessions', allowedRoles: ['AGENCY', 'ADMIN'], deniedRoles: [] },
  'worker.account.devices': { handlerFile: 'server/productApi.ts', mountToken: '/api/v1/auth/sessions', probeMethod: 'GET',
    probePath: '/api/v1/auth/sessions', allowedRoles: ['WORKER', 'ADMIN'], deniedRoles: [] },
};
const BATCH13_WIRED_ROUTE_MATRIX: Readonly<Record<string, RouteSpec>> = {
  'worker.trust.conduct': { handlerFile: 'server/remainingOps038Api.ts', mountToken: '/api/v1/ext-038/', probeMethod: 'GET',
    probePath: '/api/v1/ext-038/records?destinationId=worker.trust.conduct', allowedRoles: ['WORKER', 'ADMIN'], deniedRoles: ['BUYER', 'AGENCY'] },
  'worker.appeals.rights': { handlerFile: 'server/remainingOps038Api.ts', mountToken: '/api/v1/ext-038/', probeMethod: 'GET',
    probePath: '/api/v1/ext-038/records?destinationId=worker.appeals.rights', allowedRoles: ['WORKER', 'ADMIN'], deniedRoles: ['BUYER', 'AGENCY'] },
};
const BATCH12_WIRED_ROUTE_MATRIX: Readonly<Record<string, RouteSpec>> = {
  'admin.tenants.maintenance': { handlerFile: 'server/waveCE2eApi.ts', mountToken: '/api/v1/wave-c-bindings/', probeMethod: 'GET',
    probePath: '/api/v1/wave-c-bindings/admin/tenants/maintenance', allowedRoles: ['ADMIN'], deniedRoles: ['BUYER', 'AGENCY', 'WORKER'] },
  'buyer.settings.integrations': { handlerFile: 'server/waveCE2eApi.ts', mountToken: '/api/v1/wave-c-bindings/', probeMethod: 'GET',
    probePath: '/api/v1/wave-c-bindings/buyer/settings/integrations', allowedRoles: ['BUYER'], deniedRoles: ['ADMIN', 'AGENCY', 'WORKER'] },
  'agency.crew.csv-import': { handlerFile: 'server/waveCE2eApi.ts', mountToken: '/api/v1/wave-c-bindings/', probeMethod: 'POST',
    probePath: '/api/v1/wave-c-bindings/agency/crew/csv-import', allowedRoles: ['AGENCY'], deniedRoles: ['BUYER', 'ADMIN', 'WORKER'] },
};
const BATCH11_WIRED_ROUTE_MATRIX: Readonly<Record<string, RouteSpec>> = {
  'admin.approvals.inbox': { handlerFile: 'server/unifiedApprovalsApi.ts', mountToken: '/api/v1/approvals/', probeMethod: 'GET',
    probePath: '/api/v1/approvals/queue?limit=25', allowedRoles: ['ADMIN', 'BUYER', 'AGENCY'], deniedRoles: ['WORKER'] },
  'admin.approvals.history': { handlerFile: 'server/unifiedApprovalsApi.ts', mountToken: '/api/v1/approvals/', probeMethod: 'GET',
    probePath: '/api/v1/approvals/history?limit=25', allowedRoles: ['ADMIN'], deniedRoles: ['BUYER', 'AGENCY', 'WORKER'] },
  'worker.schedule.offers': { handlerFile: 'server/standbyCalloutsApi.ts', mountToken: '/api/v1/standby-callouts/', probeMethod: 'GET',
    probePath: '/api/v1/standby-callouts/offers/mine?limit=25', allowedRoles: ['WORKER'], deniedRoles: ['ADMIN', 'BUYER', 'AGENCY'] },
};
const BATCH10_WIRED_ROUTE_MATRIX: Readonly<Record<string, RouteSpec>> = {
  'worker.schedule.past': { handlerFile: 'server/v4FinalWorkerOpsApi.ts', mountToken: '/api/v1/final-ops/worker/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/worker/past-shifts?limit=25', allowedRoles: ['WORKER', 'ADMIN'], deniedRoles: ['BUYER', 'AGENCY'] },
};
const BATCH8_WIRED_ROUTE_MATRIX: Readonly<Record<string, RouteSpec>> = {
  'worker.shift.captain': { handlerFile: 'server/v4FinalWorkerOpsApi.ts', mountToken: '/api/v1/final-ops/worker/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/worker/shift-ops?limit=100', allowedRoles: ['WORKER', 'ADMIN'], deniedRoles: ['BUYER', 'AGENCY'] },
  'worker.shift.checklist': { handlerFile: 'server/v4FinalWorkerOpsApi.ts', mountToken: '/api/v1/final-ops/worker/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/worker/shift-ops?limit=100', allowedRoles: ['WORKER', 'ADMIN'], deniedRoles: ['BUYER', 'AGENCY'] },
  'worker.shift.break-timer': { handlerFile: 'server/v4FinalWorkerOpsApi.ts', mountToken: '/api/v1/final-ops/worker/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/worker/shift-ops?limit=100', allowedRoles: ['WORKER', 'ADMIN'], deniedRoles: ['BUYER', 'AGENCY'] },
  'worker.schedule.availability': { handlerFile: 'server/v4FinalWorkerOpsApi.ts', mountToken: '/api/v1/final-ops/worker/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/worker/availability?limit=100', allowedRoles: ['WORKER', 'ADMIN'], deniedRoles: ['BUYER', 'AGENCY'] },
  'worker.schedule.cancellation': { handlerFile: 'server/v4FinalWorkerOpsApi.ts', mountToken: '/api/v1/final-ops/worker/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/worker/availability?limit=100', allowedRoles: ['WORKER', 'ADMIN'], deniedRoles: ['BUYER', 'AGENCY'] },
  'worker.trust.badges': { handlerFile: 'server/v4FinalWorkerOpsApi.ts', mountToken: '/api/v1/final-ops/worker/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/worker/qualifications?limit=100', allowedRoles: ['WORKER', 'ADMIN'], deniedRoles: ['BUYER', 'AGENCY'] },
  'worker.account.language': { handlerFile: 'server/v4FinalWorkerOpsApi.ts', mountToken: '/api/v1/final-ops/worker/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/worker/preferences?limit=100', allowedRoles: ['WORKER', 'ADMIN'], deniedRoles: ['BUYER', 'AGENCY'] },
  'worker.account.profile': { handlerFile: 'server/v4FinalWorkerOpsApi.ts', mountToken: '/api/v1/final-ops/worker/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/worker/preferences?limit=100', allowedRoles: ['WORKER', 'ADMIN'], deniedRoles: ['BUYER', 'AGENCY'] },
  'worker.account.notifications': { handlerFile: 'server/v4FinalWorkerOpsApi.ts', mountToken: '/api/v1/final-ops/worker/', probeMethod: 'GET',
    probePath: '/api/v1/final-ops/worker/preferences?limit=100', allowedRoles: ['WORKER', 'ADMIN'], deniedRoles: ['BUYER', 'AGENCY'] },
};
/** Batch 4 (PG16-proven finance & governance). Routes and RBAC are taken from the live proof in
 *  engineering/blueprints/batch4-finance-gov-proof.json and the handler guards in financeControlsApi.ts /
 *  governanceSettingsApi.ts. Allowed roles: ADMIN-only panels, TDS (ADMIN | AGENCY own-scope), exports (ADMIN | BUYER | AGENCY). */
/** Batch 5: 11 Chunk C reports/analytics destinations. Role split mirrors assertSurfacePermission: ADMIN sees all surfaces; BUYER sees its own. */
const BATCH5_WIRED_ROUTE_MATRIX: Readonly<Record<string, RouteSpec>> = {
  'admin.reports.fill-rate': { handlerFile: 'server/v4ReportsExportsApi.ts', mountToken: '/api/v1/reports-exports/', probeMethod: 'GET',
    probePath: '/api/v1/reports-exports/analytics?reportKey=admin.reports.fill-rate&windowDays=30', allowedRoles: ['ADMIN'], deniedRoles: ['BUYER', 'AGENCY', 'WORKER'] },
  'admin.reports.attendance-sla': { handlerFile: 'server/v4ReportsExportsApi.ts', mountToken: '/api/v1/reports-exports/', probeMethod: 'GET',
    probePath: '/api/v1/reports-exports/analytics?reportKey=admin.reports.attendance-sla&windowDays=30', allowedRoles: ['ADMIN'], deniedRoles: ['BUYER', 'AGENCY', 'WORKER'] },
  'admin.reports.dispute-ratios': { handlerFile: 'server/v4ReportsExportsApi.ts', mountToken: '/api/v1/reports-exports/', probeMethod: 'GET',
    probePath: '/api/v1/reports-exports/analytics?reportKey=admin.reports.dispute-ratios&windowDays=30', allowedRoles: ['ADMIN'], deniedRoles: ['BUYER', 'AGENCY', 'WORKER'] },
  'admin.reports.scheduled-exports': { handlerFile: 'server/v4ReportsExportsApi.ts', mountToken: '/api/v1/reports-exports/', probeMethod: 'GET',
    probePath: '/api/v1/reports-exports/analytics?reportKey=admin.reports.scheduled-exports&windowDays=30', allowedRoles: ['ADMIN'], deniedRoles: ['BUYER', 'AGENCY', 'WORKER'] },
  'admin.reports.board-pack': { handlerFile: 'server/v4ReportsExportsApi.ts', mountToken: '/api/v1/reports-exports/', probeMethod: 'GET',
    probePath: '/api/v1/reports-exports/analytics?reportKey=admin.reports.board-pack&windowDays=30', allowedRoles: ['ADMIN'], deniedRoles: ['BUYER', 'AGENCY', 'WORKER'] },
  'buyer.analytics.spend': { handlerFile: 'server/v4ReportsExportsApi.ts', mountToken: '/api/v1/reports-exports/', probeMethod: 'GET',
    probePath: '/api/v1/reports-exports/analytics?reportKey=buyer.analytics.spend&windowDays=30', allowedRoles: ['BUYER', 'ADMIN'], deniedRoles: ['AGENCY', 'WORKER'] },
  'buyer.analytics.role-mix': { handlerFile: 'server/v4ReportsExportsApi.ts', mountToken: '/api/v1/reports-exports/', probeMethod: 'GET',
    probePath: '/api/v1/reports-exports/analytics?reportKey=buyer.analytics.role-mix&windowDays=30', allowedRoles: ['BUYER', 'ADMIN'], deniedRoles: ['AGENCY', 'WORKER'] },
  'buyer.analytics.overtime': { handlerFile: 'server/v4ReportsExportsApi.ts', mountToken: '/api/v1/reports-exports/', probeMethod: 'GET',
    probePath: '/api/v1/reports-exports/analytics?reportKey=buyer.analytics.overtime&windowDays=30', allowedRoles: ['BUYER', 'ADMIN'], deniedRoles: ['AGENCY', 'WORKER'] },
  'buyer.analytics.fill-speed': { handlerFile: 'server/v4ReportsExportsApi.ts', mountToken: '/api/v1/reports-exports/', probeMethod: 'GET',
    probePath: '/api/v1/reports-exports/analytics?reportKey=buyer.analytics.fill-speed&windowDays=30', allowedRoles: ['BUYER', 'ADMIN'], deniedRoles: ['AGENCY', 'WORKER'] },
  'buyer.analytics.exports': { handlerFile: 'server/v4ReportsExportsApi.ts', mountToken: '/api/v1/reports-exports/', probeMethod: 'GET',
    probePath: '/api/v1/reports-exports/analytics?reportKey=buyer.analytics.exports&windowDays=30', allowedRoles: ['BUYER', 'ADMIN'], deniedRoles: ['AGENCY', 'WORKER'] },
  'buyer.agencies.scorecards': { handlerFile: 'server/v4ReportsExportsApi.ts', mountToken: '/api/v1/reports-exports/', probeMethod: 'GET',
    probePath: '/api/v1/reports-exports/analytics?reportKey=buyer.agencies.scorecards&windowDays=30', allowedRoles: ['BUYER', 'ADMIN'], deniedRoles: ['AGENCY', 'WORKER'] },
};

const BATCH4_WIRED_ROUTE_MATRIX: Readonly<Record<string, RouteSpec>> = {
  'admin.finance.tds-register': { handlerFile: 'server/financeControlsApi.ts', mountToken: '/api/v1/finance-controls/', probeMethod: 'GET',
    probePath: '/api/v1/finance-controls/tds', allowedRoles: ['ADMIN', 'AGENCY'], deniedRoles: ['BUYER', 'WORKER'] },
  'agency.settlements.tds': { handlerFile: 'server/financeControlsApi.ts', mountToken: '/api/v1/finance-controls/', probeMethod: 'GET',
    probePath: '/api/v1/finance-controls/tds', allowedRoles: ['AGENCY', 'ADMIN'], deniedRoles: ['BUYER', 'WORKER'] },
  'admin.finance.month-close': { handlerFile: 'server/financeControlsApi.ts', mountToken: '/api/v1/finance-controls/', probeMethod: 'GET',
    probePath: '/api/v1/finance-controls/periods', allowedRoles: ['ADMIN'], deniedRoles: ['BUYER', 'AGENCY', 'WORKER'] },
  'agency.settlements.exports': { handlerFile: 'server/financeControlsApi.ts', mountToken: '/api/v1/finance-controls/', probeMethod: 'POST',
    probePath: '/api/v1/finance-controls/exports/generate', allowedRoles: ['AGENCY', 'ADMIN', 'BUYER'], deniedRoles: ['WORKER'],
    expectsZodWriteOrQuery: true, badWritePath: '/api/v1/finance-controls/exports/generate', badWriteBody: {} },
  'admin.governance.change-log': { handlerFile: 'server/governanceSettingsApi.ts', mountToken: '/api/v1/governance-settings/', probeMethod: 'GET',
    probePath: '/api/v1/governance-settings/audit', allowedRoles: ['ADMIN'], deniedRoles: ['BUYER', 'AGENCY', 'WORKER'] },
  'admin.governance.board-evidence': { handlerFile: 'server/governanceSettingsApi.ts', mountToken: '/api/v1/governance-settings/', probeMethod: 'GET',
    probePath: '/api/v1/governance-settings/evidence', allowedRoles: ['ADMIN'], deniedRoles: ['BUYER', 'AGENCY', 'WORKER'] },
};

function createSafeMockPool(): QueryablePool {
  const client = {
    async query(sql: string, values?: unknown[]) {
      const normalized = sql.trim();
      if (/FROM pg_roles/i.test(normalized)) {
        return { rows: [{ rolsuper: false, rolbypassrls: false }], rowCount: 1 };
      }
      // Offline reachability only; live PG16 evidence lives in v4PendingBuyerWorker.pg16.test.ts.
      if (/SELECT property_id, active, role\s+FROM atithi_product_v1\.users/i.test(normalized)) {
        return { rows: values?.[0] === TENANT_A && values?.[1] === 'aaaaaaaa-0000-4000-8000-000000000002'
          ? [{ property_id: PROP_A, active: true, role: 'BUYER' }] : [], rowCount: 1 };
      }
      if (/SELECT to_regclass/i.test(normalized)) {
        return { rows: [{ tbl: 'ok' }], rowCount: 1 };
      }
      if (/COUNT\(\*\)::int AS cnt/i.test(normalized)) {
        return { rows: [{ cnt: 0 }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    release() {},
  };
  return {
    async query(sql: string) {
      return client.query(sql);
    },
    async connect() {
      return client;
    },
  } as unknown as QueryablePool;
}

function hasZodValidation(handlerSource: string): boolean {
  return (
    /from\s+['"]zod(?:\/mini)?['"]/.test(handlerSource) &&
    /(z\.object|z\.enum|z\.string|\.safeParse|\.parse\()/.test(handlerSource)
  );
}

// Maps a pending handler module to the exact call expression server/index.ts must dispatch to.
function pendingMountCallFor(handlerFile: string): string {
  if (handlerFile.includes('Buyer')) return 'await handlePendingBuyerRequest(req, res, deps)';
  if (handlerFile.includes('Worker')) return 'await handlePendingWorkerRequest(req, res, deps)';
  if (handlerFile.includes('Agency')) return 'await handlePendingAgencyRequest(req, res, deps)';
  return '__UNMAPPED_PENDING_HANDLER__';
}

function hasRbacGuard(handlerSource: string): boolean {
  return (
    /(authenticateProductRequest|verifyProductSessionToken|requireRoles)/.test(handlerSource) &&
    /(principal\.role|claims\.role|auth\.role|ensureRole|requireRoles)/.test(handlerSource)
  );
}

interface DestinationAuditFinding {
  readonly destinationId: string;
  readonly surface: AppSurface;
  readonly deliveryStatus: NavDestination['deliveryStatus'];
  readonly verificationStatus: NavDestination['verificationStatus'];
  readonly mappedRoute: string | null;
  readonly handlerFile: string | null;
  readonly routeMounted: boolean;
  readonly reachabilityOk: boolean;
  readonly auth401Ok: boolean;
  readonly rbac403Ok: boolean | 'NOT_APPLICABLE_ALL_ROLES';
  readonly hasZodInHandler: boolean;
  readonly gaps: readonly string[];
}

async function setupAuditServer() {
  const pwHash = hashPassword('MatrixAudit#2027!');
  const users: Array<{ key: ProductRole; id: string; email: string; propertyId: string | null }> = [
    { key: 'ADMIN', id: 'aaaaaaaa-0000-4000-8000-000000000001', email: 'admin@audit.test', propertyId: null },
    { key: 'BUYER', id: 'aaaaaaaa-0000-4000-8000-000000000002', email: 'buyer@audit.test', propertyId: PROP_A },
    { key: 'AGENCY', id: 'aaaaaaaa-0000-4000-8000-000000000003', email: 'agency@audit.test', propertyId: null },
    { key: 'WORKER', id: 'aaaaaaaa-0000-4000-8000-000000000004', email: 'worker@audit.test', propertyId: null },
  ];

  const repo = createInMemoryProductRepository({
    seedUsers: users.map((u) => ({
      id: u.id,
      tenantId: TENANT_A,
      role: u.key,
      email: u.email,
      displayName: u.key,
      propertyId: u.propertyId,
      passwordHash: pwHash,
    })),
  });

  const nowSec = Math.floor(Date.now() / 1000);
  const tokens = {} as Record<ProductRole, string>;

  for (const u of users) {
    const jti = crypto.randomUUID();
    const token = signProductSessionToken(
      {
        typ: PRODUCT_TOKEN_TYPE,
        aud: PRODUCT_TOKEN_AUDIENCE,
        sub: u.id,
        tenantId: TENANT_A,
        role: u.key,
        jti,
        iat: nowSec,
        exp: nowSec + 3600,
      },
      TEST_PRODUCT_SECRET
    );
    await repo.createSession({
      tenantId: TENANT_A,
      jti,
      userId: u.id,
      tokenHash: hashToken(token),
      audience: PRODUCT_TOKEN_AUDIENCE,
      expiresAt: new Date((nowSec + 3600) * 1000).toISOString(),
      revokedAt: null,
      createdAt: new Date(nowSec * 1000).toISOString(),
    });
    tokens[u.key] = token;
  }

  await repo.createBooking({
    tenantId: TENANT_A,
    actorId: users[1].id,
    idempotencyKey: 'audit-seed-bk-1',
    requestFingerprint: 'a'.repeat(64),
    booking: {
      id: '11111111-1111-4111-8111-111111111119',
      tenantId: TENANT_A,
      buyerUserId: users[1].id,
      agencyTenantId: null,
      propertyId: PROP_A,
      title: 'Audit Booking',
      roleCode: 'STEWARD',
      headcount: 10,
      startsAt: new Date((nowSec + 3600) * 1000).toISOString(),
      endsAt: new Date((nowSec + 18000) * 1000).toISOString(),
      status: 'OPEN',
      rowVersion: 1,
      createdAt: new Date(nowSec * 1000).toISOString(),
    },
  });

  const server = createAtithiOpsServer({
    pgPool: createSafeMockPool(),
    productRepository: repo,
    productSessionSecret: TEST_PRODUCT_SECRET,
    sessionSecret: TEST_SESSION_SECRET,
    qrSigningSecret: 'matrix-audit-qr-signing-secret-32chars!',
    adminMfaEncKey: TEST_MFA_KEY,
    nodeEnv: 'test',
    logLevel: 'silent',
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    baseUrl,
    tokens,
    async close() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

async function auditSpec(
  dest: NavDestination,
  spec: RouteSpec | undefined,
  serverIndexSrc: string,
  handlerSrcCache: Map<string, string>,
  baseUrl: string,
  tokens: Record<ProductRole, string>
): Promise<DestinationAuditFinding> {
  if (!spec) {
    return {
      destinationId: dest.id,
      surface: dest.surface,
      deliveryStatus: dest.deliveryStatus,
      verificationStatus: dest.verificationStatus,
      mappedRoute: null,
      handlerFile: null,
      routeMounted: false,
      reachabilityOk: false,
      auth401Ok: false,
      rbac403Ok: false,
      hasZodInHandler: false,
      gaps: ['MISSING_ROUTE_MAPPING'],
    };
  }

  const gaps: string[] = [];
  const routeMounted = serverIndexSrc.includes(spec.mountToken);
  if (!routeMounted) gaps.push('MISSING_MOUNT_IN_SERVER_INDEX');

  let handlerSrc = handlerSrcCache.get(spec.handlerFile);
  if (handlerSrc === undefined) {
    const abs = path.join(ROOT, spec.handlerFile);
    handlerSrc = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : '';
    handlerSrcCache.set(spec.handlerFile, handlerSrc);
  }

  const hasPendingInjectedGuard = spec.expectedSuccessStatus === 200 &&
    /deps\.authenticate\(req\)/.test(handlerSrc) &&
    /(?:rawSession|principal)\.role\s*!==/.test(handlerSrc) &&
    /await authenticateProductRequest\(request, productApiCtx\)/.test(serverIndexSrc) &&
    serverIndexSrc.includes("txRole: 'app_runtime' as const") &&
    serverIndexSrc.includes('pool: activePgPool, authenticate') &&
    serverIndexSrc.includes(pendingMountCallFor(spec.handlerFile));

  // PUBLIC routes: no RBAC guard, no Zod write requirement, no 401 contract.
  // The public-route contract is: reachable (not 404/HTML), no fake 401, and
  // for catalog GETs the response must be `{ ok: true, data: { slug } }`.
  if (spec.publicRoute) {
    if (!routeMounted) gaps.push('MISSING_MOUNT_IN_SERVER_INDEX');

    const hasZodPublic = hasZodValidation(handlerSrc);
    if (spec.expectsZodWriteOrQuery && !hasZodPublic) {
      gaps.push('MISSING_ZOD_SCHEMA');
    }

    // Probe 1: PUBLIC route must NOT return 401 (it is reachable by design)
    const unauthRes = await fetch(`${baseUrl}${spec.probePath}`, {
      method: spec.probeMethod,
      ...(spec.probeMethod === 'POST'
        ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}) }
        : {}),
    });
    const ctUnauth = unauthRes.headers.get('content-type') ?? '';
    const reachabilityOkPublic = unauthRes.status !== 404 && !ctUnauth.includes('text/html');
    if (!reachabilityOkPublic) {
      gaps.push(`PUBLIC_ROUTE_UNREACHABLE_STATUS_${unauthRes.status}`);
    }
    if (unauthRes.status === 401) {
      gaps.push('PUBLIC_ROUTE_FAKE_401');
    }

    // For catalog GETs (expectedSuccessStatus === 200): verify JSON contract
    if (spec.expectedSuccessStatus === 200) {
      if (unauthRes.status === 200 && unauthRes.headers.get('content-type')?.includes('application/json')) {
        const body = await unauthRes.json() as { ok?: boolean; data?: { slug?: string } };
        if (body.ok !== true || body.data?.slug !== dest.id) {
          gaps.push('PUBLIC_CATALOG_INVALID_RESPONSE_CONTRACT');
        }
      } else if (unauthRes.status !== 200) {
        gaps.push(`PUBLIC_CATALOG_EXPECTED_200_GOT_${unauthRes.status}`);
      }
    }

    // For public intake POST (support-tickets): must NOT 401; 400/403/422 is acceptable
    // (validation/CSRF/origin guards), but NOT 404 (route must be mounted).
    if (spec.probeMethod === 'POST' && unauthRes.status !== 401 && unauthRes.status !== 404) {
      // OK: route is mounted and fail-closed validation is active
    }

    return {
      destinationId: dest.id,
      surface: dest.surface,
      deliveryStatus: dest.deliveryStatus,
      verificationStatus: dest.verificationStatus,
      mappedRoute: spec.probePath,
      handlerFile: spec.handlerFile,
      routeMounted,
      reachabilityOk: reachabilityOkPublic,
      auth401Ok: unauthRes.status !== 401,
      rbac403Ok: 'NOT_APPLICABLE_ALL_ROLES',
      hasZodInHandler: hasZodValidation(handlerSrc),
      gaps,
    };
  }

  if (!hasRbacGuard(handlerSrc) && !hasPendingInjectedGuard) {
    gaps.push('MISSING_STATIC_RBAC_GUARD');
  }

  const hasZod = hasZodValidation(handlerSrc);
  if (spec.expectsZodWriteOrQuery && !hasZod) {
    gaps.push('MISSING_ZOD_SCHEMA');
  }

  // Probe 1: Unauthenticated request MUST return 401
  const unauthRes = await fetch(`${baseUrl}${spec.probePath}`, {
    method: spec.probeMethod,
    ...(spec.probeMethod === 'POST'
      ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}) }
      : {}),
  });
  const auth401Ok = unauthRes.status === 401;
  if (!auth401Ok) {
    gaps.push(`UNAUTH_EXPECTED_401_GOT_${unauthRes.status}`);
  }

  // Probe 2: Allowed role request must NOT return 404 or HTML fallback
  const primaryRole = spec.allowedRoles[0];
  const allowedRes = await fetch(`${baseUrl}${spec.probePath}`, {
    method: spec.probeMethod,
    headers: {
      Authorization: `Bearer ${tokens[primaryRole]}`,
      ...(spec.probeMethod === 'POST' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(spec.probeMethod === 'POST' ? { body: JSON.stringify(spec.badWriteBody ?? {}) } : {}),
  });
  const ct = allowedRes.headers.get('content-type') ?? '';
  const reachabilityOk = allowedRes.status !== 404 && !ct.includes('text/html');
  if (!reachabilityOk) {
    gaps.push(`ROUTE_UNREACHABLE_STATUS_${allowedRes.status}`);
  }

  // New pending GETs require actual HTTP 200 JSON for every authorized role;
  // existing global audit checks remain unchanged.
  if (spec.expectedSuccessStatus === 200) {
    for (const allowedRole of spec.allowedRoles) {
      const response = allowedRole === primaryRole ? allowedRes : await fetch(`${baseUrl}${spec.probePath}`, {
        headers: { Authorization: `Bearer ${tokens[allowedRole]}` },
      });
      if (response.status !== 200 || !response.headers.get('content-type')?.includes('application/json')) {
        gaps.push(`ALLOWED_${allowedRole}_EXPECTED_200_GOT_${response.status}`);
      } else {
        const body = await response.json() as { ok?: boolean; data?: { screenKey?: string; destinationId?: string; items?: unknown[] } };
        if (body.ok !== true || (body.data?.screenKey ?? body.data?.destinationId) !== dest.id || !Array.isArray(body.data?.items)) {
          gaps.push(`ALLOWED_${allowedRole}_INVALID_RESPONSE_CONTRACT`);
        }
      }
    }
  }

  // Probe 3: Denied roles MUST return 403
  let rbac403Ok: boolean | 'NOT_APPLICABLE_ALL_ROLES' =
    spec.deniedRoles.length === 0 ? 'NOT_APPLICABLE_ALL_ROLES' : true;
  for (const deniedRole of spec.deniedRoles) {
    const deniedRes = await fetch(`${baseUrl}${spec.probePath}`, {
      method: spec.probeMethod,
      headers: {
        Authorization: `Bearer ${tokens[deniedRole]}`,
        ...(spec.probeMethod === 'POST' ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(spec.probeMethod === 'POST' ? { body: JSON.stringify({}) } : {}),
    });
    if (deniedRes.status !== 403) {
      rbac403Ok = false;
      gaps.push(`RBAC_${deniedRole}_EXPECTED_403_GOT_${deniedRes.status}`);
    }
  }

  // Probe 4: Malformed write payload MUST fail closed (400/422) rather than 2xx or 500
  if (spec.badWritePath) {
    const badWriteRes = await fetch(`${baseUrl}${spec.badWritePath}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokens[primaryRole]}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(spec.badWriteBody ?? {}),
    });
    if (badWriteRes.status >= 200 && badWriteRes.status < 300) {
      gaps.push(`WRITE_ACCEPTED_INVALID_PAYLOAD_${badWriteRes.status}`);
    } else if (badWriteRes.status >= 500) {
      gaps.push(`WRITE_INVALID_PAYLOAD_CAUSED_${badWriteRes.status}`);
    }
  }

  return {
    destinationId: dest.id,
    surface: dest.surface,
    deliveryStatus: dest.deliveryStatus,
    verificationStatus: dest.verificationStatus,
    mappedRoute: spec.probePath,
    handlerFile: spec.handlerFile,
    routeMounted,
    reachabilityOk,
    auth401Ok,
    rbac403Ok,
    hasZodInHandler: hasZod,
    gaps,
  };
}

test('V4 Integration Pending & Reachability Matrix: honest audit with zero fake green', async () => {
  const serverIndexSrc = fs.readFileSync(path.join(ROOT, 'server/index.ts'), 'utf8');
  const handlerSrcCache = new Map<string, string>();
  const allDests = NAVIGATION_MANIFEST.flatMap((m) => m.destinations);

  const integrationPendingDests = allDests.filter((d) => d.deliveryStatus === 'INTEGRATION_PENDING');
  const wiredDests = allDests.filter((d) => d.deliveryStatus === 'WIRED');
  const unverifiedWiredDests = wiredDests.filter((d) => d.verificationStatus !== 'VERIFIED');
  const plannedDests = allDests.filter((d) => d.deliveryStatus === 'NOT_AVAILABLE');

  assert.equal(wiredDests.length, 204);
  assert.equal(unverifiedWiredDests.length, 204);
  assert.equal(plannedDests.length, 43);
  const batch2Candidates = JSON.parse(fs.readFileSync(path.join(ROOT, 'engineering/blueprints/batch2-candidates.json'), 'utf8')).candidates as Array<{destinationId: string}>;
  assert.equal(batch2Candidates.length, 14);
  assert.deepEqual(Object.keys(BATCH2_WIRED_ROUTE_MATRIX).sort(), batch2Candidates.map((row) => row.destinationId).sort());
  for (const row of batch2Candidates) assert.ok(wiredDests.some((d) => d.id === row.destinationId), row.destinationId);
  const batch3Candidates = JSON.parse(fs.readFileSync(path.join(ROOT, 'engineering/blueprints/batch3-candidates.json'), 'utf8')).candidates as Array<{destinationId: string}>;
  assert.equal(batch3Candidates.length, 35);
  assert.deepEqual(Object.keys(BATCH3_WIRED_ROUTE_MATRIX).sort(), batch3Candidates.map((row) => row.destinationId).sort());
  for (const row of batch3Candidates) assert.ok(wiredDests.some((d) => d.id === row.destinationId), row.destinationId);
  const batch4Proof = JSON.parse(fs.readFileSync(path.join(ROOT, 'engineering/blueprints/batch4-finance-gov-proof.json'), 'utf8')).proven.results as Array<{destinationId: string; verdict: string}>;
  const batch4Ids = batch4Proof.filter((r) => r.verdict === 'PASS').map((r) => r.destinationId).sort();
  assert.equal(batch4Ids.length, 6);
  assert.deepEqual(Object.keys(BATCH4_WIRED_ROUTE_MATRIX).sort(), batch4Ids);
  for (const id of batch4Ids) assert.ok(wiredDests.some((d) => d.id === id), id);
  const batch5Proof = JSON.parse(fs.readFileSync(path.join(ROOT, 'engineering/blueprints/batch5-reports-proof.json'), 'utf8')).results as Array<{destinationId: string; verdict: string}>;
  const batch5Ids = batch5Proof.filter((r) => r.verdict === 'PASS').map((r) => r.destinationId).sort();
  assert.equal(batch5Ids.length, 11);
  assert.deepEqual(Object.keys(BATCH5_WIRED_ROUTE_MATRIX).sort(), batch5Ids);
  for (const id of batch5Ids) assert.ok(wiredDests.some((d) => d.id === id), id);
  const batch6Proof = JSON.parse(fs.readFileSync(path.join(ROOT, 'engineering/blueprints/batch6-scan-compliance-proof.json'), 'utf8')).results as Array<{destinationId: string; verdict: string}>;
  const batch6Ids = batch6Proof.filter((r) => r.verdict === 'PASS').map((r) => r.destinationId).sort();
  assert.equal(batch6Ids.length, 6);
  assert.deepEqual(Object.keys(BATCH6_WIRED_ROUTE_MATRIX).sort(), batch6Ids);
  for (const id of batch6Ids) assert.ok(wiredDests.some((d) => d.id === id), id);

  const batch7Proof = [
    ...JSON.parse(fs.readFileSync(path.join(ROOT, 'engineering/blueprints/batch7-reports-proof.json'), 'utf8')).results,
    ...JSON.parse(fs.readFileSync(path.join(ROOT, 'engineering/blueprints/batch7-worker-proof.json'), 'utf8')).results,
  ] as Array<{destinationId: string; verdict: string}>;
  const batch7Ids = batch7Proof.filter((r) => r.verdict === 'PASS').map((r) => r.destinationId).sort();
  assert.equal(batch7Ids.length, 5);
  assert.deepEqual(Object.keys(BATCH7_WIRED_ROUTE_MATRIX).sort(), batch7Ids);
  for (const id of batch7Ids) assert.ok(wiredDests.some((d) => d.id === id), id);

  const batch8Ids = (JSON.parse(fs.readFileSync(path.join(ROOT, 'engineering/blueprints/batch8-worker-proof.json'), 'utf8')).results as Array<{destinationId: string; verdict: string}>)
    .filter((r) => r.verdict === 'PASS').map((r) => r.destinationId).sort();
  assert.equal(batch8Ids.length, 9);
  assert.deepEqual(Object.keys(BATCH8_WIRED_ROUTE_MATRIX).sort(), batch8Ids);
  for (const id of batch8Ids) assert.ok(wiredDests.some((d) => d.id === id), id);
  const batch9Ids = (JSON.parse(fs.readFileSync(path.join(ROOT, 'engineering/blueprints/batch9-sessions-proof.json'), 'utf8')).results as Array<{destinationId: string; verdict: string}>)
    .filter((r) => r.verdict === 'PASS').map((r) => r.destinationId).sort();
  assert.equal(batch9Ids.length, 3);
  assert.deepEqual(Object.keys(BATCH9_WIRED_ROUTE_MATRIX).sort(), batch9Ids);
  for (const id of batch9Ids) assert.ok(wiredDests.some((d) => d.id === id), id);
  const batch10Ids = (JSON.parse(fs.readFileSync(path.join(ROOT, 'engineering/blueprints/batch10-past-proof.json'), 'utf8')).results as Array<{destinationId: string; verdict: string}>)
    .filter((r) => r.verdict === 'PASS').map((r) => r.destinationId).sort();
  assert.equal(batch10Ids.length, 1);
  assert.deepEqual(Object.keys(BATCH10_WIRED_ROUTE_MATRIX).sort(), batch10Ids);
  const batch11Ids = (JSON.parse(fs.readFileSync(path.join(ROOT, 'engineering/blueprints/batch11-proof.json'), 'utf8')).results as Array<{destinationId: string; verdict: string}>)
    .filter((r) => r.verdict === 'PASS').map((r) => r.destinationId).sort();
  assert.equal(batch11Ids.length, 3);
  assert.deepEqual(Object.keys(BATCH11_WIRED_ROUTE_MATRIX).sort(), batch11Ids);
  for (const id of batch11Ids) assert.ok(wiredDests.some((d) => d.id === id), id);
  const batch12Ids = (JSON.parse(fs.readFileSync(path.join(ROOT, 'engineering/blueprints/batch12-proof.json'), 'utf8')).results as Array<{destinationId: string; verdict: string}>)
    .filter((r) => r.verdict === 'PASS').map((r) => r.destinationId).sort();
  assert.equal(batch12Ids.length, 3);
  assert.deepEqual(Object.keys(BATCH12_WIRED_ROUTE_MATRIX).sort(), batch12Ids);
  for (const id of batch12Ids) assert.ok(wiredDests.some((d) => d.id === id), id);
  const batch13Ids = (JSON.parse(fs.readFileSync(path.join(ROOT, 'engineering/blueprints/batch13-proof.json'), 'utf8')).results as Array<{destinationId: string; verdict: string}>)
    .filter((r) => r.verdict === 'PASS').map((r) => r.destinationId).sort();
  assert.equal(batch13Ids.length, 2);
  assert.deepEqual(Object.keys(BATCH13_WIRED_ROUTE_MATRIX).sort(), batch13Ids);
  for (const id of batch13Ids) assert.ok(wiredDests.some((d) => d.id === id), id);
  for (const id of batch10Ids) assert.ok(wiredDests.some((d) => d.id === id), id);

  const srv = await setupAuditServer();
  const pendingFindings: DestinationAuditFinding[] = [];
  const wiredFindings: DestinationAuditFinding[] = [];

  try {
    // 1. Audit EVERY real INTEGRATION_PENDING destination in manifest.ts
    for (const dest of integrationPendingDests) {
      const spec =
        DESTINATION_ID_ROUTE_MATRIX[dest.id] ??
        (dest.legacyTabId ? LEGACY_TAB_ROUTE_MATRIX[dest.legacyTabId] : undefined);
      pendingFindings.push(
        await auditSpec(dest, spec, serverIndexSrc, handlerSrcCache, srv.baseUrl, srv.tokens)
      );
    }

    // 2. Audit EVERY WIRED destination, without treating offline reachability as verification.
    for (const dest of wiredDests) {
      const spec =
        BATCH4_WIRED_ROUTE_MATRIX[dest.id] ??
        BATCH13_WIRED_ROUTE_MATRIX[dest.id] ??
        BATCH12_WIRED_ROUTE_MATRIX[dest.id] ??
        BATCH11_WIRED_ROUTE_MATRIX[dest.id] ??
        BATCH10_WIRED_ROUTE_MATRIX[dest.id] ??
        BATCH9_WIRED_ROUTE_MATRIX[dest.id] ??
        BATCH8_WIRED_ROUTE_MATRIX[dest.id] ??
        BATCH7_WIRED_ROUTE_MATRIX[dest.id] ??
        BATCH6_WIRED_ROUTE_MATRIX[dest.id] ??
        BATCH5_WIRED_ROUTE_MATRIX[dest.id] ??
        BATCH3_WIRED_ROUTE_MATRIX[dest.id] ??
        BATCH2_WIRED_ROUTE_MATRIX[dest.id] ??
        DESTINATION_ID_ROUTE_MATRIX[dest.id] ??
        (dest.legacyTabId ? LEGACY_TAB_ROUTE_MATRIX[dest.legacyTabId] : undefined);
      wiredFindings.push(
        await auditSpec(dest, spec, serverIndexSrc, handlerSrcCache, srv.baseUrl, srv.tokens)
      );
    }
  } finally {
    await srv.close();
  }

  // 3. Audit PLANNED_BACKEND / NOT_AVAILABLE entries against PENDING_BLUEPRINTS + mounted /api/v1/safety/*
  const plannedWithMountedBackend: string[] = [];
  const plannedMissingBackend: string[] = [];
  for (const dest of plannedDests) {
    const bp = PENDING_BLUEPRINTS[dest.id as keyof typeof PENDING_BLUEPRINTS];
    assert.ok(bp, `Missing blueprint entry for NOT_AVAILABLE destination: ${dest.id}`);
    const knownMountedSpec = DESTINATION_ID_ROUTE_MATRIX[dest.id];
    if (knownMountedSpec && serverIndexSrc.includes(knownMountedSpec.mountToken)) {
      plannedWithMountedBackend.push(dest.id);
    } else {
      plannedMissingBackend.push(dest.id);
    }
  }

  const wiredWithGaps = wiredFindings.filter((f) => f.gaps.length > 0);
  const pendingWithGaps = pendingFindings.filter((f) => f.gaps.length > 0);

  const report = {
    manifestTotals: {
      totalDestinations: allDests.length,
      wired: wiredDests.length,
      wiredUnverified: unverifiedWiredDests.length,
      integrationPending: integrationPendingDests.length,
      notAvailable: plannedDests.length,
    },
    plannedBackendReconciliation: {
      notAvailableWithMountedApi: plannedWithMountedBackend,
      notAvailableMissingMountedApiCount: plannedMissingBackend.length,
    },
    integrationPendingGaps: pendingWithGaps.map((f) => ({
      destinationId: f.destinationId,
      gaps: f.gaps,
      handlerFile: f.handlerFile,
    })),
    wiredRouteGaps: wiredWithGaps.map((f) => ({
      destinationId: f.destinationId,
      verificationStatus: f.verificationStatus,
      handlerFile: f.handlerFile,
      mappedRoute: f.mappedRoute,
      gaps: f.gaps,
    })),
  };

  console.info('[V4_INTEGRATION_MATRIX_AUDIT]', JSON.stringify(report, null, 2));

  // First assert real runtime properties that MUST hold cleanly:
  assert.equal(
    wiredFindings.filter((f) => !f.routeMounted || !f.reachabilityOk || !f.auth401Ok).length,
    0,
    'Every WIRED destination must resolve to a mounted, 401-protected backend route'
  );

  // Honest audit enforcement (NO FAKE GREEN!):
  const honestBlockers: string[] = [];
  if (integrationPendingDests.length === 0) {
    honestBlockers.push(
      `ZERO_INTEGRATION_PENDING_ENTRIES: src/navigation/manifest.ts declares 0 INTEGRATION_PENDING destinations ` +
        `(${wiredDests.length} WIRED [${unverifiedWiredDests.length} UNVERIFIED], ${plannedDests.length} NOT_AVAILABLE).`
    );
  }
  // 19 -> 10 -> 8: Batch 14 promoted worker.earnings.{statements,zero-fee} (live payout-tracker / shifts /
  // earnings-summary rows), leaving 8 INTEGRATION_PENDING. Before that, 19 -> 10: the 9 GM25_CATALOG public rows served as in-repo static copy by
  // server/v4PendingPublicApi.ts are now classified STATIC_LOCAL (see GM25_STATIC_COPY_IDS in
  // src/navigation/manifest.ts). Their routes stay in the audit matrices below and are still probed -
  // reclassification removes a false INTEGRATION_PENDING label, it does not remove coverage.
  assert.equal(integrationPendingDests.length, 8);
  for (const pf of pendingWithGaps) {
    honestBlockers.push(`PENDING[${pf.destinationId}] -> ${pf.gaps.join(', ')}`);
  }
  for (const wf of wiredWithGaps) {
    honestBlockers.push(`WIRED[${wf.destinationId}] (${wf.handlerFile}) -> ${wf.gaps.join(', ')}`);
  }

  assert.equal(
    honestBlockers.length,
    0,
    `HONEST AUDIT FLAGGED ${honestBlockers.length} REAL GAP(S) (no fake green):\n- ${honestBlockers.join('\n- ')}`
  );
});

test('14 pending Buyer/Worker contracts + Agency/Admin/Public catalog: all 31 legacy contracts: strict mounted HTTP reachability (offline reachability only)', async () => {
  const specs = Object.entries(DESTINATION_ID_ROUTE_MATRIX).filter(([, spec]) => spec.expectedSuccessStatus === 200);
  assert.equal(specs.length, 31);
  const promotedLegacy = new Set(['worker.earnings.statements', 'worker.earnings.zero-fee', 'buyer.home.today-shifts', 'buyer.home.shift-feed', 'agency.dispatch.board', 'agency.dispatch.reports', 'agency.dispatch.transport', 'buyer.gate.checkouts', 'buyer.gate.supervisor-pad', 'buyer.compliance.records', 'buyer.compliance.muster-archive', 'worker.scan.offline-queue', 'worker.scan.receipts', 'worker.scan.history', 'worker.scan.fallback']);
  assert.equal(specs.filter(([id]) => promotedLegacy.has(id)).length, 15);
  const allDests = NAVIGATION_MANIFEST.flatMap((m) => m.destinations);
  const indexSrc = fs.readFileSync(path.join(ROOT, 'server/index.ts'), 'utf8');
  const srv = await setupAuditServer();
  try {
    for (const [id, spec] of specs) {
      const dest = allDests.find((d) => d.id === id);
      assert.ok(dest, id);
      assert.equal(
        dest.deliveryStatus,
        promotedLegacy.has(id) ? 'WIRED' : GM25_STATIC_COPY_IDS.has(id) ? 'STATIC_LOCAL' : 'INTEGRATION_PENDING'
      );
      const finding = await auditSpec(dest, spec, indexSrc, new Map(), srv.baseUrl, srv.tokens);
      assert.deepEqual(finding.gaps, [], id);
    }
  } finally {
    await srv.close();
  }
});
