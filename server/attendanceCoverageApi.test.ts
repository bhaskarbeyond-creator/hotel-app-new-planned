/**
 * AtithiOps V14.97 — Wave V4-08E.2 (1/2): Live Attendance Aggregates & Venue Coverage Tests
 *
 * Offline unit + HTTP contract tests (always run in `verify`):
 *   - Pure funnel/shortfall + M3 k>=5 coverage band helpers
 *   - Cookie session (`__Host-ao_session` + `Origin`) & Bearer auth, 401/403/404/405/503 guards
 *   - GET /api/v1/bookings/:id/attendance-summary 4-role RBAC (ADMIN, BUYER, AGENCY own, WORKER own-only + 403 ?scope=booking)
 *   - Cryptographic financeClose.evidenceVerified reconciliation (true only on complete matching fingerprint)
 *   - GET /api/v1/venues/coverage (WORKER 403, 31-day range, limit 50/max 100, keyset pagination, NULL unmapped zones, M3 k>=5 band privacy)
 *
 * Live PG16 tests (run in `postgres16` CI job when `DATABASE_URL` is set):
 *   - Migration 027 constraints (`fk_attendance_assignment_booking`, `uq_active_venue_zone`, `fk_booking_venue_config`,
 *     joint evidence & `approved_headcount <= verified_completed_count` CHECKs) as `app_runtime`
 *   - End-to-end attendance summary reconciliation (`evidenceVerified: true`) and M3 k>=5 venue coverage with FORCE RLS
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type pg from 'pg';
import type { PoolClient } from 'pg';
import { createAtithiOpsServer } from './index';
import {
  SESSION_COOKIE_NAME,
  buildNewCookieSession,
} from './cookieSession';
import { createPgPool, withTenantTx, type QueryablePool } from './db';
import {
  PRODUCT_TOKEN_AUDIENCE,
  PRODUCT_TOKEN_TYPE,
  computeEvidenceFingerprint,
  createInMemoryProductRepository,
  hashPassword,
  hashToken,
  signProductSessionToken,
  type DevSeedUserSpec,
  type ProductRole,
} from './productApi';
import { createPgProductRepository } from './productPgRepository';
import {
  clearAttendanceCoverageRestrictedDbRoleCacheForPool,
  computeRoleAggregateCounts,
  deriveVenueCoverageBand,
} from './attendanceCoverageApi';

const TEST_SESSION_SECRET = 'att-cov-test-session-secret-0123456789abcdef';
const TEST_PRODUCT_SECRET = 'att-cov-test-product-secret-fedcba9876543210';

const TENANT_A = 'e1000000-0000-4000-8000-0000000000a1';
const TENANT_B = 'e1000000-0000-4000-8000-0000000000b2';
const ADMIN_A = 'e1000000-0000-4000-8000-000000000001';
const BUYER_A1 = 'e1000000-0000-4000-8000-000000000002';
const BUYER_A2 = 'e1000000-0000-4000-8000-000000000003';
const BUYER_A1_PEER = 'e1000000-0000-4000-8000-000000000009';
const AGENCY_A1 = 'e1000000-0000-4000-8000-000000000004';
const AGENCY_A2 = 'e1000000-0000-4000-8000-000000000005';
const WORKER_A1 = 'e1000000-0000-4000-8000-000000000006';
const WORKER_A2 = 'e1000000-0000-4000-8000-000000000007';
const BUYER_B = 'e1000000-0000-4000-8000-000000000008';

const PROP_A1 = 'e2000000-0000-4000-8000-000000000001';
const PROP_A2 = 'e2000000-0000-4000-8000-000000000002';
const PROP_B1 = 'e2000000-0000-4000-8000-000000000003';

const VENUE_A1 = 'e3000000-0000-4000-8000-000000000001';

const BOOKING_A1 = 'e4000000-0000-4000-8000-000000000001';
const BOOKING_A2 = 'e4000000-0000-4000-8000-000000000002';
const BOOKING_A3 = 'e4000000-0000-4000-8000-000000000003';
const BOOKING_B1 = 'e4000000-0000-4000-8000-000000000004';

const ASG_1 = 'e5000000-0000-4000-8000-000000000001';
const ASG_2 = 'e5000000-0000-4000-8000-000000000002';
const ASG_3 = 'e5000000-0000-4000-8000-000000000003';
const ASG_4 = 'e5000000-0000-4000-8000-000000000004';
const ASG_5 = 'e5000000-0000-4000-8000-000000000005';
const ASG_6 = 'e5000000-0000-4000-8000-000000000006';

const EV_1_IN = 'e6000000-0000-4000-8000-000000000001';
const EV_1_OUT = 'e6000000-0000-4000-8000-000000000002';
const EV_2_IN = 'e6000000-0000-4000-8000-000000000003';

interface MockBooking {
  id: string;
  tenant_id: string;
  buyer_user_id: string;
  agency_tenant_id: string | null;
  property_id: string;
  venue_config_id: string | null;
  title: string;
  role_code: string;
  headcount: number;
  starts_at: string;
  ends_at: string;
  status: string;
  row_version: number;
  created_at: string;
}

interface MockVenue {
  id: string;
  tenant_id: string;
  property_id: string | null;
  venue_label: string;
  zone_code: string;
  radius_meters: number;
  active: boolean;
  updated_at: string;
}

interface MockAssignment {
  id: string;
  tenant_id: string;
  booking_id: string;
  status: 'OFFERED' | 'ACCEPTED' | 'DECLINED' | 'REPLACED';
  schedule_blocks: boolean;
  worker_user_id: string | null;
  worker_agency_id: string | null;
  created_at: string;
}

interface MockAttendanceEvent {
  id: string;
  tenant_id: string;
  booking_id: string;
  assignment_id: string;
  event_type: 'CHECK_IN' | 'CHECK_OUT';
  recorded_at: string;
}

interface MockFinanceClose {
  id: string;
  tenant_id: string;
  booking_id: string;
  closed_by_user_id: string;
  status: 'SUBMITTED' | 'FINANCE_APPROVED' | 'DISPUTED';
  approved_headcount: number;
  verified_completed_count: number | null;
  attendance_as_of: string | null;
  attendance_evidence_fingerprint: string | null;
  created_at: string;
}

function createMockAttendancePool(options?: {
  unsafeDbRole?: boolean;
  simulateDbDown?: boolean;
  tamperFingerprint?: boolean;
}): QueryablePool {
  const usersById = new Map<string, { tenantId: string; propertyId: string | null; active: boolean }>([
    [ADMIN_A, { tenantId: TENANT_A, propertyId: null, active: true }],
    [BUYER_A1, { tenantId: TENANT_A, propertyId: PROP_A1, active: true }],
    [BUYER_A1_PEER, { tenantId: TENANT_A, propertyId: PROP_A1, active: true }],
    [BUYER_A2, { tenantId: TENANT_A, propertyId: PROP_A2, active: true }],
    [AGENCY_A1, { tenantId: TENANT_A, propertyId: null, active: true }],
    [AGENCY_A2, { tenantId: TENANT_A, propertyId: null, active: true }],
    [WORKER_A1, { tenantId: TENANT_A, propertyId: null, active: true }],
    [WORKER_A2, { tenantId: TENANT_A, propertyId: null, active: true }],
    [BUYER_B, { tenantId: TENANT_B, propertyId: PROP_B1, active: true }],
  ]);

  const venues: MockVenue[] = [
    {
      id: VENUE_A1,
      tenant_id: TENANT_A,
      property_id: PROP_A1,
      venue_label: 'Grand Ballroom Main',
      zone_code: 'BALLROOM_A',
      radius_meters: 150,
      active: true,
      updated_at: '2026-12-20T10:00:00.000Z',
    },
  ];

  const bookings: MockBooking[] = [
    {
      id: BOOKING_A1,
      tenant_id: TENANT_A,
      buyer_user_id: BUYER_A1,
      agency_tenant_id: TENANT_A,
      property_id: PROP_A1,
      venue_config_id: VENUE_A1,
      title: 'Ballroom Gala Dinner',
      role_code: 'BANQUET_SERVER',
      headcount: 4,
      starts_at: '2026-12-30T12:00:00.000Z',
      ends_at: '2026-12-30T18:00:00.000Z',
      status: 'IN_PROGRESS',
      row_version: 2,
      created_at: '2026-12-29T08:00:00.000Z',
    },
    {
      id: BOOKING_A2,
      tenant_id: TENANT_A,
      buyer_user_id: BUYER_A2,
      agency_tenant_id: TENANT_A,
      property_id: PROP_A2,
      venue_config_id: null, // Unmapped venue -> MUST remain NULL (Unknown is not zero)
      title: 'Terrace Cocktail Unmapped',
      role_code: 'BARTENDER',
      headcount: 8,
      starts_at: '2026-12-30T14:00:00.000Z',
      ends_at: '2026-12-30T20:00:00.000Z',
      status: 'ALLOCATED',
      row_version: 1,
      created_at: '2026-12-29T09:00:00.000Z',
    },
    {
      id: BOOKING_A3,
      tenant_id: TENANT_A,
      buyer_user_id: BUYER_A1,
      agency_tenant_id: TENANT_A,
      property_id: PROP_A1,
      venue_config_id: VENUE_A1,
      title: 'Conference Hall Large Crew',
      role_code: 'BANQUET_SERVER',
      headcount: 8,
      starts_at: '2026-12-31T08:00:00.000Z',
      ends_at: '2026-12-31T16:00:00.000Z',
      status: 'IN_PROGRESS',
      row_version: 1,
      created_at: '2026-12-29T10:00:00.000Z',
    },
    {
      id: BOOKING_B1,
      tenant_id: TENANT_B,
      buyer_user_id: BUYER_B,
      agency_tenant_id: TENANT_B,
      property_id: PROP_B1,
      venue_config_id: null,
      title: 'Tenant B Banquet',
      role_code: 'STEWARD',
      headcount: 2,
      starts_at: '2026-12-30T12:00:00.000Z',
      ends_at: '2026-12-30T18:00:00.000Z',
      status: 'ALLOCATED',
      row_version: 1,
      created_at: '2026-12-29T10:00:00.000Z',
    },
  ];

  // BOOKING_A1 has 3 active assignments:
  //   ASG_1 (AGENCY_A1, WORKER_A1, ACCEPTED, CHECK_IN + CHECK_OUT -> completed)
  //   ASG_2 (AGENCY_A1, WORKER_A2, ACCEPTED, CHECK_IN only -> present)
  //   ASG_3 (AGENCY_A2, null, OFFERED, no events -> offered only)
  // BOOKING_A3 has 6 active assignments with 6 CHECK_INs (tests M3 k>=5 band '5-9')
  const assignments: MockAssignment[] = [
    {
      id: ASG_1,
      tenant_id: TENANT_A,
      booking_id: BOOKING_A1,
      status: 'ACCEPTED',
      schedule_blocks: true,
      worker_user_id: WORKER_A1,
      worker_agency_id: AGENCY_A1,
      created_at: '2026-12-29T11:00:00.000Z',
    },
    {
      id: ASG_2,
      tenant_id: TENANT_A,
      booking_id: BOOKING_A1,
      status: 'ACCEPTED',
      schedule_blocks: true,
      worker_user_id: WORKER_A2,
      worker_agency_id: AGENCY_A1,
      created_at: '2026-12-29T11:05:00.000Z',
    },
    {
      id: ASG_3,
      tenant_id: TENANT_A,
      booking_id: BOOKING_A1,
      status: 'OFFERED',
      schedule_blocks: true,
      worker_user_id: null,
      worker_agency_id: AGENCY_A2,
      created_at: '2026-12-29T11:10:00.000Z',
    },
    ...[0, 1, 2, 3, 4, 5].map((i) => ({
      id: `e5000000-0000-4000-8000-00000000010${i}`,
      tenant_id: TENANT_A,
      booking_id: BOOKING_A3,
      status: 'ACCEPTED' as const,
      schedule_blocks: true,
      worker_user_id: i === 0 ? WORKER_A1 : null,
      worker_agency_id: AGENCY_A1,
      created_at: '2026-12-29T11:20:00.000Z',
    })),
    {
      id: ASG_4,
      tenant_id: TENANT_A,
      booking_id: BOOKING_A2,
      status: 'ACCEPTED',
      schedule_blocks: true,
      worker_user_id: WORKER_A1,
      worker_agency_id: AGENCY_A1,
      created_at: '2026-12-29T11:25:00.000Z',
    },
    {
      id: ASG_5,
      tenant_id: TENANT_B,
      booking_id: BOOKING_B1,
      status: 'ACCEPTED',
      schedule_blocks: true,
      worker_user_id: null,
      worker_agency_id: null,
      created_at: '2026-12-29T11:30:00.000Z',
    },
    {
      id: ASG_6,
      tenant_id: TENANT_A,
      booking_id: BOOKING_A1,
      status: 'REPLACED',
      schedule_blocks: false,
      worker_user_id: null,
      worker_agency_id: AGENCY_A1,
      created_at: '2026-12-29T10:30:00.000Z',
    },
  ];

  const attendanceEvents: MockAttendanceEvent[] = [
    {
      id: EV_1_IN,
      tenant_id: TENANT_A,
      booking_id: BOOKING_A1,
      assignment_id: ASG_1,
      event_type: 'CHECK_IN',
      recorded_at: '2026-12-30T11:55:00.000Z',
    },
    {
      id: EV_1_OUT,
      tenant_id: TENANT_A,
      booking_id: BOOKING_A1,
      assignment_id: ASG_1,
      event_type: 'CHECK_OUT',
      recorded_at: '2026-12-30T18:02:00.000Z',
    },
    {
      id: EV_2_IN,
      tenant_id: TENANT_A,
      booking_id: BOOKING_A1,
      assignment_id: ASG_2,
      event_type: 'CHECK_IN',
      recorded_at: '2026-12-30T11:58:00.000Z',
    },
    ...[0, 1, 2, 3, 4, 5].map((i) => ({
      id: `e6000000-0000-4000-8000-00000000010${i}`,
      tenant_id: TENANT_A,
      booking_id: BOOKING_A3,
      assignment_id: `e5000000-0000-4000-8000-00000000010${i}`,
      event_type: 'CHECK_IN' as const,
      recorded_at: '2026-12-31T08:00:00.000Z',
    })),
  ];

  const a1Fingerprint = computeEvidenceFingerprint(
    assignments.filter((a) => a.booking_id === BOOKING_A1 && (a.status === 'OFFERED' || a.status === 'ACCEPTED')),
    attendanceEvents
      .filter((e) => e.booking_id === BOOKING_A1)
      .map((e) => ({ id: e.id, eventType: e.event_type }))
  );

  const financeCloses: MockFinanceClose[] = [
    {
      id: 'e7000000-0000-4000-8000-000000000001',
      tenant_id: TENANT_A,
      booking_id: BOOKING_A1,
      closed_by_user_id: ADMIN_A,
      status: 'FINANCE_APPROVED',
      approved_headcount: 1,
      verified_completed_count: 1,
      attendance_as_of: '2026-12-30T18:05:00.000Z',
      attendance_evidence_fingerprint: options?.tamperFingerprint
        ? '0'.repeat(64)
        : a1Fingerprint,
      created_at: '2026-12-30T18:06:00.000Z',
    },
    {
      id: 'e7000000-0000-4000-8000-000000000002',
      tenant_id: TENANT_A,
      booking_id: BOOKING_A3,
      closed_by_user_id: ADMIN_A,
      status: 'SUBMITTED',
      approved_headcount: 0,
      verified_completed_count: null,
      attendance_as_of: null,
      attendance_evidence_fingerprint: null,
      created_at: '2026-12-31T09:00:00.000Z',
    },
  ];

  const quotes = [
    { tenant_id: TENANT_A, booking_id: BOOKING_A1, agency_user_id: AGENCY_A1, headcount: 2, status: 'ACCEPTED' },
    { tenant_id: TENANT_A, booking_id: BOOKING_A1, agency_user_id: AGENCY_A2, headcount: 2, status: 'ACCEPTED' },
  ];

  const shiftAlerts = [
    { tenant_id: TENANT_A, shift_ref: BOOKING_A1, status: 'OPEN', eta_minutes: 15, created_at: '2026-12-30T12:10:00.000Z' },
  ];

  let activeTenantId = '';

  const runQuery = async (sql: string, values: unknown[] = []): Promise<pg.QueryResult> => {
    if (options?.simulateDbDown) {
      const err = new Error('connect ECONNREFUSED') as Error & { code?: string };
      err.code = 'ECONNREFUSED';
      throw err;
    }
    const q = sql.trim().replace(/\s+/g, ' ');

    if (q === 'BEGIN' || q === 'COMMIT' || q === 'ROLLBACK' || q.startsWith('SET LOCAL ROLE')) {
      return { command: q, rowCount: 0, oid: 0, fields: [], rows: [] };
    }
    if (q.startsWith("SELECT set_config('app.tenant_id'")) {
      activeTenantId = String(values[0] ?? '').toLowerCase();
      return { command: 'SELECT', rowCount: 1, oid: 0, fields: [], rows: [{ set_config: activeTenantId }] };
    }
    if (q.includes('FROM pg_roles WHERE rolname = current_user')) {
      return {
        command: 'SELECT',
        rowCount: 1,
        oid: 0,
        fields: [],
        rows: [{ rolsuper: Boolean(options?.unsafeDbRole), rolbypassrls: Boolean(options?.unsafeDbRole) }],
      };
    }
    if (q.includes('FROM atithi_product_v1.users WHERE tenant_id = $1 AND id = $2')) {
      const tenantId = String(values[0] ?? '').toLowerCase();
      const userId = String(values[1] ?? '').toLowerCase();
      const u = usersById.get(userId);
      const rows = u && u.tenantId === tenantId ? [{ property_id: u.propertyId, active: u.active }] : [];
      return { command: 'SELECT', rowCount: rows.length, oid: 0, fields: [], rows };
    }

    // ── Booking attendance summary queries ──
    if (q.includes('FROM atithi_product_v1.bookings WHERE tenant_id = $1 AND id = $2')) {
      const tenantId = String(values[0] ?? '').toLowerCase();
      const bookingId = String(values[1] ?? '').toLowerCase();
      const found = bookings.find((b) => b.tenant_id === tenantId && b.id === bookingId);
      const rows = found
        ? [
            {
              ...found,
              created_at_text: found.created_at,
            },
          ]
        : [];
      return { command: 'SELECT', rowCount: rows.length, oid: 0, fields: [], rows };
    }

    if (q.includes('FROM atithi_product_v1.bookings b WHERE b.tenant_id = $1 AND b.id = $2')) {
      const tenantId = String(values[0] ?? '').toLowerCase();
      const bookingId = String(values[1] ?? '').toLowerCase();
      const agencyId = String(values[2] ?? '').toLowerCase();
      const ok =
        assignments.some(
          (a) =>
            a.tenant_id === tenantId &&
            a.booking_id === bookingId &&
            (a.status === 'OFFERED' || a.status === 'ACCEPTED') &&
            a.worker_agency_id === agencyId
        ) ||
        quotes.some(
          (sq) =>
            sq.tenant_id === tenantId &&
            sq.booking_id === bookingId &&
            sq.agency_user_id === agencyId &&
            sq.status === 'ACCEPTED'
        );
      return { command: 'SELECT', rowCount: ok ? 1 : 0, oid: 0, fields: [], rows: ok ? [{ '?column?': 1 }] : [] };
    }

    if (q.includes('AND w.user_id = $3::uuid LIMIT 1')) {
      const tenantId = String(values[0] ?? '').toLowerCase();
      const bookingId = String(values[1] ?? '').toLowerCase();
      const workerUserId = String(values[2] ?? '').toLowerCase();
      const ok = assignments.some(
        (a) =>
          a.tenant_id === tenantId &&
          a.booking_id === bookingId &&
          (a.status === 'OFFERED' || a.status === 'ACCEPTED') &&
          a.worker_user_id === workerUserId
      );
      return { command: 'SELECT', rowCount: ok ? 1 : 0, oid: 0, fields: [], rows: ok ? [{ '?column?': 1 }] : [] };
    }

    if (
      q.includes('FROM atithi_product_v1.assignments a JOIN atithi_product_v1.workers w') &&
      !q.includes('FROM atithi_product_v1.venue_geofence_configs vc')
    ) {
      const tenantId = String(values[0] ?? '').toLowerCase();
      const bookingId = String(values[1] ?? '').toLowerCase();
      const rows = assignments
        .filter(
          (a) =>
            a.tenant_id === tenantId &&
            a.booking_id === bookingId &&
            (a.status === 'OFFERED' || a.status === 'ACCEPTED' || a.status === 'REPLACED')
        )
        .map((a) => ({
          id: a.id,
          status: a.status,
          worker_user_id: a.worker_user_id,
          worker_agency_id: a.worker_agency_id,
          created_at_text: a.created_at,
        }));
      return { command: 'SELECT', rowCount: rows.length, oid: 0, fields: [], rows };
    }

    if (q.includes('FROM atithi_product_v1.attendance_events WHERE tenant_id = $1 AND booking_id = $2')) {
      const tenantId = String(values[0] ?? '').toLowerCase();
      const bookingId = String(values[1] ?? '').toLowerCase();
      const rows = attendanceEvents
        .filter((e) => e.tenant_id === tenantId && e.booking_id === bookingId)
        .map((e) => ({
          id: e.id,
          assignment_id: e.assignment_id,
          event_type: e.event_type,
          recorded_at_text: e.recorded_at,
        }));
      return { command: 'SELECT', rowCount: rows.length, oid: 0, fields: [], rows };
    }

    if (q.includes('FROM atithi_product_v1.shift_quotes WHERE tenant_id = $1')) {
      const tenantId = String(values[0] ?? '').toLowerCase();
      const bookingId = String(values[1] ?? '').toLowerCase();
      const agencyId = String(values[2] ?? '').toLowerCase();
      const sum = quotes
        .filter(
          (sq) =>
            sq.tenant_id === tenantId &&
            sq.booking_id === bookingId &&
            sq.agency_user_id === agencyId &&
            sq.status === 'ACCEPTED'
        )
        .reduce((acc, sq) => acc + sq.headcount, 0);
      return { command: 'SELECT', rowCount: 1, oid: 0, fields: [], rows: [{ quoted_headcount: sum }] };
    }

    if (q.includes('FROM atithi_product_v1.shift_alerts WHERE tenant_id = $1')) {
      const tenantId = String(values[0] ?? '').toLowerCase();
      const shiftRef = String(values[1] ?? '').toLowerCase();
      const matches = shiftAlerts
        .filter(
          (al) =>
            al.tenant_id === tenantId &&
            al.shift_ref === shiftRef &&
            (al.status === 'OPEN' || al.status === 'ACKNOWLEDGED') &&
            al.eta_minutes !== null
        )
        .sort((a, b) => a.eta_minutes - b.eta_minutes);
      const rows = matches.length > 0 ? [{ eta_minutes: matches[0].eta_minutes }] : [];
      return { command: 'SELECT', rowCount: rows.length, oid: 0, fields: [], rows };
    }

    if (q.includes('FROM atithi_product_v1.finance_shift_closes WHERE tenant_id = $1 AND booking_id = $2')) {
      const tenantId = String(values[0] ?? '').toLowerCase();
      const bookingId = String(values[1] ?? '').toLowerCase();
      const matches = financeCloses
        .filter((fc) => fc.tenant_id === tenantId && fc.booking_id === bookingId)
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
      const rows =
        matches.length > 0
          ? [
              {
                status: matches[0].status,
                closed_by_user_id: matches[0].closed_by_user_id,
                approved_headcount: matches[0].approved_headcount,
                verified_completed_count: matches[0].verified_completed_count,
                attendance_as_of_text: matches[0].attendance_as_of,
                attendance_evidence_fingerprint: matches[0].attendance_evidence_fingerprint,
                created_at_text: matches[0].created_at,
              },
            ]
          : [];
      return { command: 'SELECT', rowCount: rows.length, oid: 0, fields: [], rows };
    }

    // ── Venue coverage query ──
    if (q.includes('FROM atithi_product_v1.venue_geofence_configs vc')) {
      const tenantId = String(values[0] ?? '').toLowerCase();
      const fromMs = Date.parse(String(values[1]));
      const toMs = Date.parse(String(values[2]));
      const limit = Number(values[values.length - 1] ?? 51);

      let propertyFilter: string | null = null;
      let buyerFilter: { userId: string; propertyId: string | null } | null = null;
      let agencyFilter: string | null = null;
      let cursor: { startsAtMs: number; id: string } | null = null;

      let idx = 3;
      if (q.includes('b.property_id = $4::uuid')) {
        propertyFilter = String(values[idx] ?? '').toLowerCase();
        idx += 1;
      }
      if (q.includes('b.buyer_user_id =')) {
        const buyerUserId = String(values[idx] ?? '').toLowerCase();
        idx += 1;
        let buyerProp: string | null = null;
        if (q.includes('b.buyer_user_id = $') && q.includes('AND b.property_id = $')) {
          buyerProp = String(values[idx] ?? '').toLowerCase();
          idx += 1;
        }
        buyerFilter = { userId: buyerUserId, propertyId: buyerProp };
      } else if (q.includes('w.agency_id =')) {
        agencyFilter = String(values[idx] ?? '').toLowerCase();
        idx += 1;
      }

      if (q.includes('(b.starts_at, b.id) >')) {
        cursor = {
          startsAtMs: Date.parse(String(values[idx])),
          id: String(values[idx + 1] ?? '').toLowerCase(),
        };
      }

      const filtered = bookings
        .filter((b) => b.tenant_id === tenantId)
        .filter((b) => Date.parse(b.ends_at) > fromMs && Date.parse(b.starts_at) < toMs)
        .filter((b) => !propertyFilter || b.property_id === propertyFilter)
        .filter((b) => {
          if (!buyerFilter) return true;
          return (
            b.buyer_user_id === buyerFilter.userId &&
            (buyerFilter.propertyId === null || b.property_id === buyerFilter.propertyId)
          );
        })
        .filter((b) => {
          if (!agencyFilter) return true;
          return (
            assignments.some(
              (a) =>
                a.tenant_id === tenantId &&
                a.booking_id === b.id &&
                (a.status === 'OFFERED' || a.status === 'ACCEPTED') &&
                a.worker_agency_id === agencyFilter
            ) ||
            quotes.some(
              (sq) =>
                sq.tenant_id === tenantId &&
                sq.booking_id === b.id &&
                sq.agency_user_id === agencyFilter &&
                sq.status === 'ACCEPTED'
            )
          );
        })
        .sort((a, b) => {
          const diff = Date.parse(a.starts_at) - Date.parse(b.starts_at);
          return diff !== 0 ? diff : a.id.localeCompare(b.id);
        })
        .filter((b) => {
          if (!cursor) return true;
          const ms = Date.parse(b.starts_at);
          return ms > cursor.startsAtMs || (ms === cursor.startsAtMs && b.id > cursor.id);
        })
        .slice(0, limit);

      const rows = filtered.map((b) => {
        const venue =
          (b.venue_config_id
            ? venues.find((v) => v.tenant_id === tenantId && v.id === b.venue_config_id)
            : venues.find((v) => v.tenant_id === tenantId && v.property_id === b.property_id && v.active)) ??
          null;

        const scopedAsgAll = assignments.filter(
          (a) =>
            a.tenant_id === tenantId &&
            a.booking_id === b.id &&
            (a.status === 'OFFERED' || a.status === 'ACCEPTED' || a.status === 'REPLACED') &&
            (!agencyFilter || a.worker_agency_id === agencyFilter)
        );
        const blockingAsgCount = scopedAsgAll.filter(
          (a) =>
            (a.status === 'OFFERED' || a.status === 'ACCEPTED') &&
            (b.status === 'CANCELLED' || a.schedule_blocks)
        ).length;
        const scopedEv = attendanceEvents.filter(
          (e) =>
            e.tenant_id === tenantId &&
            e.booking_id === b.id &&
            scopedAsgAll.some((a) => a.id === e.assignment_id)
        );
        const counts = computeRoleAggregateCounts({
          committed: agencyFilter
            ? Math.max(
                quotes
                  .filter(
                    (sq) =>
                      sq.tenant_id === tenantId &&
                      sq.booking_id === b.id &&
                      sq.agency_user_id === agencyFilter &&
                      sq.status === 'ACCEPTED'
                  )
                  .reduce((s, sq) => s + sq.headcount, 0),
                scopedAsgAll.filter((a) => a.status === 'OFFERED' || a.status === 'ACCEPTED').length
              )
            : b.headcount,
          bookingStatus: b.status,
          assignments: scopedAsgAll,
          events: scopedEv.map((e) => ({ assignmentId: e.assignment_id, eventType: e.event_type })),
        });

        return {
          id: b.id,
          property_id: b.property_id,
          title: b.title,
          role_code: b.role_code,
          status: b.status,
          starts_at_text: b.starts_at,
          ends_at_text: b.ends_at,
          venue_config_id: venue?.id ?? null,
          venue_label: venue?.venue_label ?? null,
          zone_code: venue?.zone_code ?? null,
          radius_meters: venue?.radius_meters ?? null,
          committed_headcount: counts.committed,
          assigned_count: blockingAsgCount,
          arrived_count: counts.arrived,
          present_count: counts.present,
          completed_count: counts.completed,
        };
      });

      return { command: 'SELECT', rowCount: rows.length, oid: 0, fields: [], rows };
    }

    // Global admin-request guards in server/index.ts: no IP rule and no maintenance window configured.
    if (/atithi_product_v1\.wave_c_ip_versions/.test(q) || /atithi_product_v1\.wave_c_maintenance_versions/.test(q)) {
      return { command: 'SELECT', rowCount: 0, oid: 0, fields: [], rows: [] };
    }

    throw new Error(`Unhandled mock query: ${q}`);
  };

  const client = {
    query: runQuery,
    release: () => {},
  } as unknown as PoolClient;

  return {
    connect: async () => client,
    query: runQuery as QueryablePool['query'],
    end: async () => {},
  };
}

async function createHarness(options?: {
  pool?: QueryablePool | null;
}) {
  const pwHash = hashPassword('AttCovTestPass!1');
  const seedUsers: DevSeedUserSpec[] = [
    { id: ADMIN_A, tenantId: TENANT_A, email: 'admin-a@t.local', role: 'ADMIN', displayName: 'Admin A', propertyId: null, passwordHash: pwHash },
    { id: BUYER_A1, tenantId: TENANT_A, email: 'buyer-a1@t.local', role: 'BUYER', displayName: 'Buyer A1', propertyId: PROP_A1, passwordHash: pwHash },
    { id: BUYER_A1_PEER, tenantId: TENANT_A, email: 'buyer-a1-peer@t.local', role: 'BUYER', displayName: 'Buyer A1 Peer', propertyId: PROP_A1, passwordHash: pwHash },
    { id: BUYER_A2, tenantId: TENANT_A, email: 'buyer-a2@t.local', role: 'BUYER', displayName: 'Buyer A2', propertyId: PROP_A2, passwordHash: pwHash },
    { id: AGENCY_A1, tenantId: TENANT_A, email: 'agency-a1@t.local', role: 'AGENCY', displayName: 'Agency A1', propertyId: null, passwordHash: pwHash },
    { id: AGENCY_A2, tenantId: TENANT_A, email: 'agency-a2@t.local', role: 'AGENCY', displayName: 'Agency A2', propertyId: null, passwordHash: pwHash },
    { id: WORKER_A1, tenantId: TENANT_A, email: 'worker-a1@t.local', role: 'WORKER', displayName: 'Worker A1', propertyId: null, passwordHash: pwHash },
    { id: WORKER_A2, tenantId: TENANT_A, email: 'worker-a2@t.local', role: 'WORKER', displayName: 'Worker A2', propertyId: null, passwordHash: pwHash },
    { id: BUYER_B, tenantId: TENANT_B, email: 'buyer-b@t.local', role: 'BUYER', displayName: 'Buyer B', propertyId: PROP_B1, passwordHash: pwHash },
  ];
  const repo = createInMemoryProductRepository({ seedUsers });
  const server = createAtithiOpsServer({
    pgPool: options?.pool ?? undefined,
    productRepository: repo,
    productSessionSecret: TEST_PRODUCT_SECRET,
    sessionSecret: TEST_SESSION_SECRET,
    nodeEnv: 'test',
    logLevel: 'silent',
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const mintBearer = async (userId: string, tenantId: string, role: ProductRole) => {
    const jti = crypto.randomUUID();
    const nowSec = Math.floor(Date.now() / 1000);
    const token = signProductSessionToken(
      {
        sub: userId,
        tenantId,
        role,
        jti,
        aud: PRODUCT_TOKEN_AUDIENCE,
        typ: PRODUCT_TOKEN_TYPE,
        iat: nowSec,
        exp: nowSec + 3600,
      },
      TEST_PRODUCT_SECRET
    );
    await repo.createSession({
      tenantId,
      jti,
      userId,
      tokenHash: hashToken(token),
      audience: PRODUCT_TOKEN_AUDIENCE,
      expiresAt: new Date((nowSec + 3600) * 1000).toISOString(),
      revokedAt: null,
      createdAt: new Date(nowSec * 1000).toISOString(),
    });
    return token;
  };

  return {
    baseUrl,
    repo,
    mintBearer,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function httpJson(
  baseUrl: string,
  path: string,
  opts: {
    method?: string;
    token?: string;
    cookie?: string;
    origin?: string;
    csrf?: string;
    body?: unknown;
  } = {}
): Promise<{ status: number; json: Record<string, unknown>; headers: http.IncomingHttpHeaders }> {
  const headers: Record<string, string> = {};
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts.cookie) headers.Cookie = opts.cookie;
  if (opts.origin) headers.Origin = opts.origin;
  if (opts.csrf) headers['X-CSRF-Token'] = opts.csrf;
  let payload: string | undefined;
  if (opts.body !== undefined) {
    payload = JSON.stringify(opts.body);
    headers['Content-Type'] = 'application/json';
  }
  const url = new URL(path, baseUrl);
  return new Promise((resolve, reject) => {
    const req = http.request(
      url,
      { method: opts.method ?? 'GET', headers },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json: Record<string, unknown> = {};
          try {
            json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
          } catch {
            json = { raw: text };
          }
          resolve({ status: res.statusCode ?? 0, json, headers: res.headers });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

// ---------------------------------------------------------------------------
// 1. Pure domain calculation tests
// ---------------------------------------------------------------------------
test('computeRoleAggregateCounts accurately partitions offered/accepted/arrived/present/completed/shortfall', () => {
  const counts = computeRoleAggregateCounts({
    committed: 5,
    bookingStatus: 'IN_PROGRESS',
    assignments: [
      { id: ASG_1, status: 'ACCEPTED' },
      { id: ASG_2, status: 'ACCEPTED' },
      { id: ASG_3, status: 'OFFERED' },
      { id: ASG_6, status: 'REPLACED' },
    ],
    events: [
      { assignmentId: ASG_1, eventType: 'CHECK_IN' },
      { assignmentId: ASG_1, eventType: 'CHECK_OUT' },
      { assignmentId: ASG_2, eventType: 'CHECK_IN' },
      { assignmentId: ASG_6, eventType: 'CHECK_IN' }, // Post-swap historical CHECK_IN retained in arrived/present
    ],
  });
  assert.deepEqual(counts, {
    committed: 5,
    offered: 3,
    accepted: 2,
    arrived: 3,
    present: 2,
    completed: 1,
    shortfall: 2,
  });

  const cancelled = computeRoleAggregateCounts({
    committed: 5,
    bookingStatus: 'CANCELLED',
    assignments: [],
    events: [],
  });
  assert.equal(cancelled.shortfall, 0);
});

test('deriveVenueCoverageBand enforces Unknown-is-not-zero, zoneCode presence, and M3 k>=5 suppression', () => {
  assert.deepEqual(
    deriveVenueCoverageBand({
      venueMapped: false,
      zoneCode: null,
      bookingStatus: 'ALLOCATED',
      committedHeadcount: 8,
      arrivedCount: 2,
    }),
    { coverageBand: 'UNKNOWN', suppressed: false }
  );
  assert.deepEqual(
    deriveVenueCoverageBand({
      venueMapped: true,
      zoneCode: null,
      bookingStatus: 'IN_PROGRESS',
      committedHeadcount: 8,
      arrivedCount: 3,
    }),
    { coverageBand: 'UNKNOWN', suppressed: false }
  );
  assert.deepEqual(
    deriveVenueCoverageBand({
      venueMapped: true,
      zoneCode: 'BALLROOM_A',
      bookingStatus: 'IN_PROGRESS',
      committedHeadcount: 8,
      arrivedCount: 4,
    }),
    { coverageBand: 'SUPPRESSED', suppressed: true }
  );
  assert.deepEqual(
    deriveVenueCoverageBand({
      venueMapped: true,
      zoneCode: 'BALLROOM_A',
      bookingStatus: 'IN_PROGRESS',
      committedHeadcount: 8,
      arrivedCount: 6,
    }),
    { coverageBand: 'PARTIAL', suppressed: false }
  );
  assert.deepEqual(
    deriveVenueCoverageBand({
      venueMapped: true,
      zoneCode: 'BALLROOM_A',
      bookingStatus: 'IN_PROGRESS',
      committedHeadcount: 8,
      arrivedCount: 7,
    }),
    { coverageBand: 'HIGH', suppressed: false }
  );
  assert.deepEqual(
    deriveVenueCoverageBand({
      venueMapped: true,
      zoneCode: 'BALLROOM_A',
      bookingStatus: 'IN_PROGRESS',
      committedHeadcount: 8,
      arrivedCount: 8,
    }),
    { coverageBand: 'FULL', suppressed: false }
  );
});

// ---------------------------------------------------------------------------
// 2. Auth, Method, Validation & DB Safety Guards
// ---------------------------------------------------------------------------
test('attendance-summary & venues/coverage enforce auth, Origin, 405, validation & 503 DB safety guards', async () => {
  const pool = createMockAttendancePool();
  const h = await createHarness({ pool });
  try {
    const adminTok = await h.mintBearer(ADMIN_A, TENANT_A, 'ADMIN');

    // Unauthenticated
    const unauth = await httpJson(h.baseUrl, `/api/v1/bookings/${BOOKING_A1}/attendance-summary`);
    assert.equal(unauth.status, 401);

    // Cookie session auth + invalid Origin check
    const cookieSess = buildNewCookieSession({
      userId: ADMIN_A,
      tenantId: TENANT_A,
      role: 'ADMIN',
      secret: TEST_PRODUCT_SECRET,
      nowMs: Date.now(),
    });
    await h.repo.createCookieSession(cookieSess.record);
    const cookieHeader = `${SESSION_COOKIE_NAME}=${encodeURIComponent(cookieSess.rawToken)}`;

    const badCookie = await httpJson(h.baseUrl, `/api/v1/bookings/${BOOKING_A1}/attendance-summary`, {
      cookie: `${SESSION_COOKIE_NAME}=tampered.cookie.value`,
      origin: 'http://127.0.0.1:3000',
    });
    assert.equal(badCookie.status, 401);

    const okCookie = await httpJson(h.baseUrl, `/api/v1/bookings/${BOOKING_A1}/attendance-summary`, {
      cookie: cookieHeader,
      origin: 'http://127.0.0.1:3000',
    });
    assert.equal(okCookie.status, 200);
    assert.equal(okCookie.json.source, 'PG16_LIVE');

    // 405 method guards
    const postSummary = await httpJson(h.baseUrl, `/api/v1/bookings/${BOOKING_A1}/attendance-summary`, {
      method: 'POST',
      token: adminTok,
      body: {},
    });
    assert.equal(postSummary.status, 405);
    assert.equal(postSummary.json.code, 'METHOD_NOT_ALLOWED');

    const patchCov = await httpJson(h.baseUrl, '/api/v1/venues/coverage', {
      method: 'PATCH',
      token: adminTok,
      body: {},
    });
    assert.equal(patchCov.status, 405);

    // Parameter validation
    const badId = await httpJson(h.baseUrl, '/api/v1/bookings/not-a-uuid/attendance-summary', {
      token: adminTok,
    });
    assert.equal(badId.status, 400);
    assert.equal(badId.json.code, 'INVALID_ID');

    const badRange = await httpJson(
      h.baseUrl,
      '/api/v1/venues/coverage?from=2026-12-30T10:00:00Z&to=2026-12-30T10:00:00Z',
      { token: adminTok }
    );
    assert.equal(badRange.status, 400);
    assert.equal(badRange.json.code, 'INVALID_DATE_RANGE');

    const over31Days = await httpJson(
      h.baseUrl,
      '/api/v1/venues/coverage?from=2026-12-01T00:00:00Z&to=2027-01-05T00:00:00Z',
      { token: adminTok }
    );
    assert.equal(over31Days.status, 400);
    assert.equal(over31Days.json.code, 'DATE_RANGE_TOO_LARGE');

    const badProp = await httpJson(
      h.baseUrl,
      '/api/v1/venues/coverage?from=2026-12-29T00:00:00Z&to=2027-01-02T00:00:00Z&propertyId=bad',
      { token: adminTok }
    );
    assert.equal(badProp.status, 400);
    assert.equal(badProp.json.code, 'INVALID_PROPERTY_ID');
  } finally {
    await h.close();
  }

  // 503 DB_UNAVAILABLE when pool is null
  const prevDatabaseUrl = process.env.DATABASE_URL;
  delete process.env.DATABASE_URL;
  let hNoDb: Awaited<ReturnType<typeof createHarness>> | undefined;
  try {
    hNoDb = await createHarness({ pool: null });
    const adminTok = await hNoDb.mintBearer(ADMIN_A, TENANT_A, 'ADMIN');
    const r = await httpJson(hNoDb.baseUrl, `/api/v1/bookings/${BOOKING_A1}/attendance-summary`, {
      token: adminTok,
    });
    assert.equal(r.status, 503);
    assert.equal(r.json.code, 'DB_UNAVAILABLE');
  } finally {
    if (hNoDb) {
      await hNoDb.close();
    }
    if (prevDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevDatabaseUrl;
  }

  // 503 DB_ROLE_UNSAFE when DB role is superuser / bypassrls
  const unsafePool = createMockAttendancePool({ unsafeDbRole: true });
  clearAttendanceCoverageRestrictedDbRoleCacheForPool(unsafePool);
  const hUnsafe = await createHarness({ pool: unsafePool });
  try {
    const adminTok = await hUnsafe.mintBearer(ADMIN_A, TENANT_A, 'ADMIN');
    const r = await httpJson(
      hUnsafe.baseUrl,
      '/api/v1/venues/coverage?from=2026-12-29T00:00:00Z&to=2027-01-02T00:00:00Z',
      { token: adminTok }
    );
    assert.equal(r.status, 503);
    assert.equal(r.json.code, 'DB_ROLE_UNSAFE');
  } finally {
    await hUnsafe.close();
  }
});

// ---------------------------------------------------------------------------
// 3. 4-Role RBAC + Finance Reconciliation Evidence Verification
// ---------------------------------------------------------------------------
test('GET /api/v1/bookings/:id/attendance-summary enforces strict 4-role RBAC & evidenceVerified', async () => {
  const pool = createMockAttendancePool();
  const h = await createHarness({ pool });
  try {
    const [adminTok, buyer1Tok, buyer2Tok, agency1Tok, worker1Tok, worker2Tok, buyerBTok] =
      await Promise.all([
        h.mintBearer(ADMIN_A, TENANT_A, 'ADMIN'),
        h.mintBearer(BUYER_A1, TENANT_A, 'BUYER'),
        h.mintBearer(BUYER_A2, TENANT_A, 'BUYER'),
        h.mintBearer(AGENCY_A1, TENANT_A, 'AGENCY'),
        h.mintBearer(WORKER_A1, TENANT_A, 'WORKER'),
        h.mintBearer(WORKER_A2, TENANT_A, 'WORKER'),
        h.mintBearer(BUYER_B, TENANT_B, 'BUYER'),
      ]);

    // ADMIN sees full booking + cryptographic evidenceVerified: true
    const adminRes = await httpJson(h.baseUrl, `/api/v1/bookings/${BOOKING_A1}/attendance-summary`, {
      token: adminTok,
    });
    assert.equal(adminRes.status, 200);
    assert.equal(adminRes.json.source, 'PG16_LIVE');
    assert.equal(adminRes.json.bookingId, BOOKING_A1);
    assert.equal(adminRes.json.bookingVersion, 2);
    const adminRows = adminRes.json.rows as Array<Record<string, unknown>>;
    assert.equal(adminRows.length, 1);
    assert.equal(adminRows[0].roleCode, 'BANQUET_SERVER');
    assert.equal(adminRows[0].committed, 4);
    assert.equal(adminRows[0].offered, 3);
    assert.equal(adminRows[0].accepted, 2);
    assert.equal(adminRows[0].arrived, 2);
    assert.equal(adminRows[0].present, 1);
    assert.equal(adminRows[0].completed, 1);
    assert.equal(adminRows[0].shortfall, 2);
    assert.equal(adminRows[0].replacementEta, '15 min');
    assert.deepEqual(adminRes.json.financeClose, {
      status: 'FINANCE_APPROVED',
      approvedHeadcount: 1,
      evidenceVerified: true,
    });

    // Legacy NULL evidence finance_shift_closes -> evidenceVerified: false
    const a3Res = await httpJson(h.baseUrl, `/api/v1/bookings/${BOOKING_A3}/attendance-summary`, {
      token: adminTok,
    });
    assert.equal(a3Res.status, 200);
    assert.deepEqual(a3Res.json.financeClose, {
      status: 'SUBMITTED',
      approvedHeadcount: 0,
      evidenceVerified: false,
    });

    // BUYER own property -> 200; foreign buyer -> 404; cross-tenant buyer -> 404
    const buyerOwn = await httpJson(h.baseUrl, `/api/v1/bookings/${BOOKING_A1}/attendance-summary`, {
      token: buyer1Tok,
    });
    assert.equal(buyerOwn.status, 200);

    const buyerForeign = await httpJson(h.baseUrl, `/api/v1/bookings/${BOOKING_A1}/attendance-summary`, {
      token: buyer2Tok,
    });
    assert.equal(buyerForeign.status, 404);

    const crossTenant = await httpJson(h.baseUrl, `/api/v1/bookings/${BOOKING_A1}/attendance-summary`, {
      token: buyerBTok,
    });
    assert.equal(crossTenant.status, 404);

    // AGENCY sees ONLY its own agency's workers (ASG_1 + ASG_2, NOT ASG_3 from AGENCY_A2)
    const agRes = await httpJson(h.baseUrl, `/api/v1/bookings/${BOOKING_A1}/attendance-summary`, {
      token: agency1Tok,
    });
    assert.equal(agRes.status, 200);
    const agRow = (agRes.json.rows as Array<Record<string, unknown>>)[0];
    assert.equal(agRow.committed, 2);
    assert.equal(agRow.offered, 2);
    assert.equal(agRow.accepted, 2);
    assert.equal(agRow.arrived, 2);
    assert.equal(agRow.present, 1);
    assert.equal(agRow.completed, 1);
    assert.equal(agRow.shortfall, 0);

    const agUnassigned = await httpJson(h.baseUrl, `/api/v1/bookings/${BOOKING_A2}/attendance-summary`, {
      token: agency1Tok,
    });
    assert.equal(agUnassigned.status, 200); // AGENCY_A1 has ASG_4 on BOOKING_A2

    // WORKER sees strictly own assignment (1), never booking aggregate, and financeClose is null
    const w1Res = await httpJson(h.baseUrl, `/api/v1/bookings/${BOOKING_A1}/attendance-summary`, {
      token: worker1Tok,
    });
    assert.equal(w1Res.status, 200);
    const w1Row = (w1Res.json.rows as Array<Record<string, unknown>>)[0];
    assert.equal(w1Row.committed, 1);
    assert.equal(w1Row.offered, 1);
    assert.equal(w1Row.accepted, 1);
    assert.equal(w1Row.arrived, 1);
    assert.equal(w1Row.present, 0);
    assert.equal(w1Row.completed, 1);
    assert.equal(w1Row.shortfall, 0);
    assert.equal(w1Row.replacementEta, null);
    assert.equal(w1Res.json.financeClose, null);

    // WORKER asking ?scope=booking -> 403 FORBIDDEN
    const w1ForbiddenScope = await httpJson(
      h.baseUrl,
      `/api/v1/bookings/${BOOKING_A1}/attendance-summary?scope=booking`,
      { token: worker1Tok }
    );
    assert.equal(w1ForbiddenScope.status, 403);

    // Unassigned WORKER_A2 on BOOKING_A3 -> 404 NOT_FOUND
    const w2Foreign = await httpJson(h.baseUrl, `/api/v1/bookings/${BOOKING_A3}/attendance-summary`, {
      token: worker2Tok,
    });
    assert.equal(w2Foreign.status, 404);
  } finally {
    await h.close();
  }

  // Tampered fingerprint -> evidenceVerified: false
  const tamperedPool = createMockAttendancePool({ tamperFingerprint: true });
  const hTampered = await createHarness({ pool: tamperedPool });
  try {
    const adminTok = await hTampered.mintBearer(ADMIN_A, TENANT_A, 'ADMIN');
    const r = await httpJson(hTampered.baseUrl, `/api/v1/bookings/${BOOKING_A1}/attendance-summary`, {
      token: adminTok,
    });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.financeClose, {
      status: 'FINANCE_APPROVED',
      approvedHeadcount: 1,
      evidenceVerified: false,
    });
  } finally {
    await hTampered.close();
  }
});

// ---------------------------------------------------------------------------
// 4. GET /api/v1/venues/coverage: M3 k>=5, NULL unmapped zones, keyset pagination, 4-role RBAC
// ---------------------------------------------------------------------------
test('GET /api/v1/venues/coverage enforces WORKER 403, M3 k>=5 bands, NULL zones & keyset pagination', async () => {
  const pool = createMockAttendancePool();
  const h = await createHarness({ pool });
  try {
    const [adminTok, buyer1Tok, buyer1PeerTok, buyer2Tok, agency2Tok, worker1Tok] = await Promise.all([
      h.mintBearer(ADMIN_A, TENANT_A, 'ADMIN'),
      h.mintBearer(BUYER_A1, TENANT_A, 'BUYER'),
      h.mintBearer(BUYER_A1_PEER, TENANT_A, 'BUYER'),
      h.mintBearer(BUYER_A2, TENANT_A, 'BUYER'),
      h.mintBearer(AGENCY_A2, TENANT_A, 'AGENCY'),
      h.mintBearer(WORKER_A1, TENANT_A, 'WORKER'),
    ]);

    const q = 'from=2026-12-29T00:00:00Z&to=2027-01-02T00:00:00Z';

    // WORKER -> 403 FORBIDDEN
    const workerForbidden = await httpJson(h.baseUrl, `/api/v1/venues/coverage?${q}`, {
      token: worker1Tok,
    });
    assert.equal(workerForbidden.status, 403);

    // Keyset pagination limit=2 -> page1 has 2 items + nextCursor, page2 has 1 item + null
    const page1 = await httpJson(h.baseUrl, `/api/v1/venues/coverage?${q}&limit=2`, {
      token: adminTok,
    });
    assert.equal(page1.status, 200);
    assert.equal(page1.json.source, 'PG16_LIVE');
    const items1 = page1.json.items as Array<Record<string, unknown>>;
    assert.equal(items1.length, 2);
    assert.ok(typeof page1.json.nextCursor === 'string' && page1.json.nextCursor.length > 10);

    // Item 0: BOOKING_A1 (mapped to BALLROOM_A, arrived=2 < 5 -> SUPPRESSED, M3 '<5' band, committedHeadcount: null)
    assert.equal(items1[0].bookingId, BOOKING_A1);
    assert.equal(items1[0].venueMapped, true);
    assert.equal(items1[0].zoneCode, 'BALLROOM_A');
    assert.equal(items1[0].radiusMeters, 150);
    assert.equal(items1[0].coverageBand, 'SUPPRESSED');
    assert.equal(items1[0].suppressed, true);
    assert.equal(items1[0].committedHeadcount, null);
    assert.equal('arrivedCount' in items1[0], false);
    assert.equal('assignedCount' in items1[0], false);
    assert.deepEqual((items1[0].workerCounts as Record<string, unknown>).arrived, {
      band: '<5',
      suppressed: true,
    });

    // Item 1: BOOKING_A2 (unmapped -> NULL zoneCode/radiusMeters, coverageBand: 'UNKNOWN', suppressed: false)
    assert.equal(items1[1].bookingId, BOOKING_A2);
    assert.equal(items1[1].venueMapped, false);
    assert.equal(items1[1].venueConfigId, null);
    assert.equal(items1[1].venueLabel, null);
    assert.equal(items1[1].zoneCode, null);
    assert.equal(items1[1].radiusMeters, null);
    assert.equal(items1[1].coverageBand, 'UNKNOWN');
    assert.equal(items1[1].suppressed, false);

    // Page 2: BOOKING_A3 (6 arrived >= 5 -> band '5-9', suppressed: false, coverageBand: 'PARTIAL')
    const page2 = await httpJson(
      h.baseUrl,
      `/api/v1/venues/coverage?${q}&limit=2&cursor=${encodeURIComponent(String(page1.json.nextCursor))}`,
      { token: adminTok }
    );
    assert.equal(page2.status, 200);
    const items2 = page2.json.items as Array<Record<string, unknown>>;
    assert.equal(items2.length, 1);
    assert.equal(page2.json.nextCursor, null);
    assert.equal(items2[0].bookingId, BOOKING_A3);
    assert.equal(items2[0].coverageBand, 'PARTIAL');
    assert.equal(items2[0].suppressed, false);
    assert.equal(items2[0].committedHeadcount, 8);
    assert.deepEqual((items2[0].workerCounts as Record<string, unknown>).arrived, {
      band: '5-9',
      suppressed: false,
    });

    // BUYER_A1 sees own PROP_A1 bookings; BUYER_A1_PEER on same PROP_A1 MUST see 0 bookings (cross-buyer clamp)
    const b1Res = await httpJson(h.baseUrl, `/api/v1/venues/coverage?${q}`, { token: buyer1Tok });
    assert.equal(b1Res.status, 200);
    assert.deepEqual(
      (b1Res.json.items as Array<{ bookingId: string }>).map((i) => i.bookingId),
      [BOOKING_A1, BOOKING_A3]
    );

    const b1PeerCov = await httpJson(h.baseUrl, `/api/v1/venues/coverage?${q}`, { token: buyer1PeerTok });
    assert.equal(b1PeerCov.status, 200);
    assert.deepEqual(b1PeerCov.json.items, []);

    const b1PeerSummary = await httpJson(
      h.baseUrl,
      `/api/v1/bookings/${BOOKING_A1}/attendance-summary`,
      { token: buyer1PeerTok }
    );
    assert.equal(b1PeerSummary.status, 404);

    // BUYER_A2 sees only BOOKING_A2
    const b2Res = await httpJson(h.baseUrl, `/api/v1/venues/coverage?${q}`, { token: buyer2Tok });
    assert.equal(b2Res.status, 200);
    assert.deepEqual(
      (b2Res.json.items as Array<{ bookingId: string }>).map((i) => i.bookingId),
      [BOOKING_A2]
    );

    // AGENCY_A2 sees only BOOKING_A1
    const ag2Res = await httpJson(h.baseUrl, `/api/v1/venues/coverage?${q}`, { token: agency2Tok });
    assert.equal(ag2Res.status, 200);
    assert.deepEqual(
      (ag2Res.json.items as Array<{ bookingId: string }>).map((i) => i.bookingId),
      [BOOKING_A1]
    );
  } finally {
    await h.close();
  }
});

// ---------------------------------------------------------------------------
// 5. Live PG16 Integration Test (runs in CI postgres16 job when DATABASE_URL is set)
// ---------------------------------------------------------------------------
const liveDbUrl = process.env.DATABASE_URL;

test(
  'Live PG16: migration 027 FKs/uniques/CHECKs, FORCE RLS, attendance reconciliation & M3 venue coverage',
  { skip: !liveDbUrl },
  async () => {
    const pool = createPgPool({ connectionString: liveDbUrl! });
    const runTag = crypto.randomUUID().slice(0, 8);
    const tA = crypto.randomUUID();
    const tB = crypto.randomUUID();
    const propA1 = crypto.randomUUID();
    const propA2 = crypto.randomUUID();
    const propB1 = crypto.randomUUID();
    const adminId = crypto.randomUUID();
    const buyer1Id = crypto.randomUUID();
    const buyer2Id = crypto.randomUUID();
    const buyerBId = crypto.randomUUID();
    const agency1Id = crypto.randomUUID();
    const agency2Id = crypto.randomUUID();
    const workerIds = Array.from({ length: 6 }, () => crypto.randomUUID());
    const rosterIds = Array.from({ length: 6 }, () => crypto.randomUUID());
    const venueA1Id = crypto.randomUUID();
    const booking1Id = crypto.randomUUID();
    const booking2Id = crypto.randomUUID();
    const booking3Id = crypto.randomUUID();
    const bookingBId = crypto.randomUUID();
    const asgB1Id = crypto.randomUUID();
    const asgB3Ids = Array.from({ length: 5 }, () => crypto.randomUUID());
    const pw = `AttCovPg!${runTag}`;
    const pwHash = hashPassword(pw);

    const b1Start = '2027-03-10T08:00:00.000Z';
    const b1End = '2027-03-10T14:00:00.000Z';
    const b2Start = '2027-03-10T15:00:00.000Z';
    const b2End = '2027-03-10T20:00:00.000Z';
    const b3Start = '2027-03-11T08:00:00.000Z';
    const b3End = '2027-03-11T16:00:00.000Z';

    await withTenantTx(pool, { tenantId: tA, role: 'app_runtime' }, async (client) => {
      const users = [
        [adminId, `att-admin-${runTag}@t.local`, 'ADMIN', 'Att Admin', null],
        [buyer1Id, `att-buyer1-${runTag}@t.local`, 'BUYER', 'Att Buyer1', propA1],
        [buyer2Id, `att-buyer2-${runTag}@t.local`, 'BUYER', 'Att Buyer2', propA2],
        [agency1Id, `att-agency1-${runTag}@t.local`, 'AGENCY', 'Att Agency1', null],
        [agency2Id, `att-agency2-${runTag}@t.local`, 'AGENCY', 'Att Agency2', null],
        ...workerIds.map(
          (wId, idx) =>
            [wId, `att-worker${idx}-${runTag}@t.local`, 'WORKER', `Att Worker ${idx}`, null] as const
        ),
      ] as const;

      for (const [id, email, role, name, prop] of users) {
        await client.query(
          `INSERT INTO atithi_product_v1.users (tenant_id, id, email, role, display_name, property_id, password_hash)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [tA, id, email, role, name, prop, pwHash]
        );
      }

      // Venue config mapped ONLY for propA1 (propA2 stays unmapped NULL)
      await client.query(
        `INSERT INTO atithi_product_v1.venue_geofence_configs
           (id, tenant_id, buyer_user_id, property_id, venue_label, zone_code, radius_meters, active)
         VALUES ($1, $2, $3, $4, 'Grand Banquet Zone', 'GRAND_A1', 150, true)`,
        [venueA1Id, tA, buyer1Id, propA1]
      );

      // uq_active_venue_zone MUST block duplicate active (tenant_id, property_id, zone_code)
      await client.query('SAVEPOINT sp_dup_zone');
      await assert.rejects(
        () =>
          client.query(
            `INSERT INTO atithi_product_v1.venue_geofence_configs
               (id, tenant_id, buyer_user_id, property_id, venue_label, zone_code, radius_meters, active)
             VALUES ($1, $2, $3, $4, 'Duplicate Zone', 'GRAND_A1', 200, true)`,
            [crypto.randomUUID(), tA, buyer1Id, propA1]
          ),
        (err: unknown) => {
          const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code) : '';
          return code === '23505';
        }
      );
      await client.query('ROLLBACK TO SAVEPOINT sp_dup_zone');
      await client.query('RELEASE SAVEPOINT sp_dup_zone');

      // Migration 029: uq_active_venue_zone_tenant_default MUST block duplicate active tenant-default zones (property_id IS NULL)
      await client.query('SAVEPOINT sp_dup_default_zone');
      await client.query(
        `INSERT INTO atithi_product_v1.venue_geofence_configs
           (id, tenant_id, buyer_user_id, property_id, venue_label, zone_code, radius_meters, active)
         VALUES ($1, $2, $3, NULL, 'Tenant Default Zone', 'DEFAULT_ZONE_A', 150, true)`,
        [crypto.randomUUID(), tA, buyer1Id]
      );
      await assert.rejects(
        () =>
          client.query(
            `INSERT INTO atithi_product_v1.venue_geofence_configs
               (id, tenant_id, buyer_user_id, property_id, venue_label, zone_code, radius_meters, active)
             VALUES ($1, $2, $3, NULL, 'Duplicate Tenant Default', 'DEFAULT_ZONE_A', 200, true)`,
            [crypto.randomUUID(), tA, buyer1Id]
          ),
        (err: unknown) => {
          const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code) : '';
          return code === '23505';
        }
      );
      await client.query('ROLLBACK TO SAVEPOINT sp_dup_default_zone');
      await client.query('RELEASE SAVEPOINT sp_dup_default_zone');

      await client.query(
        `INSERT INTO atithi_product_v1.bookings
           (tenant_id, id, buyer_user_id, agency_tenant_id, property_id, venue_config_id, title, role_code, headcount, starts_at, ends_at, status, row_version)
         VALUES ($1, $2, $3, $1, $4, $5, 'PG Att Booking 1', 'BANQUET_SERVER', 3, $6::timestamptz, $7::timestamptz, 'IN_PROGRESS', 1),
                ($1, $8, $9, $1, $10, NULL, 'PG Att Booking 2 Unmapped', 'BARTENDER', 4, $11::timestamptz, $12::timestamptz, 'ALLOCATED', 1),
                ($1, $13, $3, $1, $4, $5, 'PG Att Booking 3 K5+', 'BANQUET_SERVER', 6, $14::timestamptz, $15::timestamptz, 'IN_PROGRESS', 1)`,
        [
          tA,
          booking1Id,
          buyer1Id,
          propA1,
          venueA1Id,
          b1Start,
          b1End,
          booking2Id,
          buyer2Id,
          propA2,
          b2Start,
          b2End,
          booking3Id,
          b3Start,
          b3End,
        ]
      );

      for (let i = 0; i < workerIds.length; i += 1) {
        const ph = crypto.createHash('sha256').update(`att-ph-${i}-${runTag}`).digest('hex');
        const agencyId = i === 5 ? agency2Id : agency1Id;
        await client.query(
          `INSERT INTO atithi_product_v1.workers (tenant_id, id, user_id, agency_id, display_name, phone_hash, verified, active)
           VALUES ($1, $2, $3, $4, $5, $6, true, true)`,
          [tA, rosterIds[i], workerIds[i], agencyId, `PG Worker ${i}`, ph]
        );
      }

      // Assign worker0 to booking1 (asgB1Id) and worker5 to booking1 (agency2Id), plus workers 0..4 to booking3
      const asgB1Ag2Id = crypto.randomUUID();
      await client.query(
        `INSERT INTO atithi_product_v1.assignments (tenant_id, id, booking_id, seat_no, worker_id, status, row_version)
         VALUES ($1, $2, $3, 1, $4, 'ACCEPTED', 1),
                ($1, $5, $3, 2, $6, 'OFFERED', 1)`,
        [tA, asgB1Id, booking1Id, rosterIds[0], asgB1Ag2Id, rosterIds[5]]
      );

      for (let i = 0; i < 5; i += 1) {
        await client.query(
          `INSERT INTO atithi_product_v1.assignments (tenant_id, id, booking_id, seat_no, worker_id, status, row_version)
           VALUES ($1, $2, $3, $4, $5, 'ACCEPTED', 1)`,
          [tA, asgB3Ids[i], booking3Id, i + 1, rosterIds[i]]
        );
      }

      // Create QR grants + CHECK_IN/CHECK_OUT for asgB1Id on booking1, and CHECK_IN for all 5 on booking3
      const jtiIn1 = crypto.randomUUID();
      const jtiOut1 = crypto.randomUUID();
      const evIn1 = crypto.randomUUID();
      const evOut1 = crypto.randomUUID();

      await client.query(
        `INSERT INTO atithi_product_v1.qr_grants (tenant_id, jti, assignment_id, purpose, expires_at, consumed_at, created_by)
         VALUES ($1, $2, $3, 'CHECK_IN', $4::timestamptz, now(), $5),
                ($1, $6, $3, 'CHECK_OUT', $4::timestamptz, now(), $5)`,
        [tA, jtiIn1, asgB1Id, '2027-03-12T00:00:00.000Z', buyer1Id, jtiOut1]
      );

      await client.query(
        `INSERT INTO atithi_product_v1.attendance_events (tenant_id, id, assignment_id, booking_id, event_type, qr_jti, actor_id)
         VALUES ($1, $2, $3, $4, 'CHECK_IN', $5, $6),
                ($1, $7, $3, $4, 'CHECK_OUT', $8, $6)`,
        [tA, evIn1, asgB1Id, booking1Id, jtiIn1, buyer1Id, evOut1, jtiOut1]
      );

      // fk_attendance_assignment_booking MUST reject cross-booking attendance spoofing (23503)
      const spoofJti = crypto.randomUUID();
      await client.query(
        `INSERT INTO atithi_product_v1.qr_grants (tenant_id, jti, assignment_id, purpose, expires_at, consumed_at, created_by)
         VALUES ($1, $2, $3, 'CHECK_IN', $4::timestamptz, now(), $5)`,
        [tA, spoofJti, asgB3Ids[0], '2027-03-12T00:00:00.000Z', buyer1Id]
      );
      await client.query('SAVEPOINT sp_cross_booking_att');
      await assert.rejects(
        () =>
          client.query(
            `INSERT INTO atithi_product_v1.attendance_events (tenant_id, id, assignment_id, booking_id, event_type, qr_jti, actor_id)
             VALUES ($1, $2, $3, $4, 'CHECK_IN', $5, $6)`,
            [tA, crypto.randomUUID(), asgB3Ids[0], booking2Id, spoofJti, buyer1Id]
          ),
        (err: unknown) => {
          const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code) : '';
          return code === '23503';
        }
      );
      await client.query('ROLLBACK TO SAVEPOINT sp_cross_booking_att');
      await client.query('RELEASE SAVEPOINT sp_cross_booking_att');

      // Check-in 5 workers on booking3 for M3 '5-9' band
      for (let i = 0; i < 5; i += 1) {
        const jti = crypto.randomUUID();
        await client.query(
          `INSERT INTO atithi_product_v1.qr_grants (tenant_id, jti, assignment_id, purpose, expires_at, consumed_at, created_by)
           VALUES ($1, $2, $3, 'CHECK_IN', $4::timestamptz, now(), $5)`,
          [tA, jti, asgB3Ids[i], '2027-03-12T00:00:00.000Z', buyer1Id]
        );
        await client.query(
          `INSERT INTO atithi_product_v1.attendance_events (tenant_id, id, assignment_id, booking_id, event_type, qr_jti, actor_id)
           VALUES ($1, $2, $3, $4, 'CHECK_IN', $5, $6)`,
          [tA, crypto.randomUUID(), asgB3Ids[i], booking3Id, jti, buyer1Id]
        );
      }

      // finance_shift_closes partial evidence MUST fail CHECK (23514)
      await client.query('SAVEPOINT sp_partial_evidence');
      await assert.rejects(
        () =>
          client.query(
            `INSERT INTO atithi_product_v1.finance_shift_closes
               (id, tenant_id, booking_id, closed_by_user_id, actor_role, approved_headcount, status, verified_completed_count)
             VALUES ($1, $2, $3, $4, 'ADMIN', 1, 'FINANCE_APPROVED', 1)`,
            [crypto.randomUUID(), tA, booking1Id, adminId]
          ),
        (err: unknown) => {
          const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code) : '';
          return code === '23514';
        }
      );
      await client.query('ROLLBACK TO SAVEPOINT sp_partial_evidence');
      await client.query('RELEASE SAVEPOINT sp_partial_evidence');

      // finance_shift_closes FINANCE_APPROVED with approved_headcount > verified_completed_count MUST fail CHECK (23514)
      const validFp = computeEvidenceFingerprint(
        [
          { id: asgB1Id, status: 'ACCEPTED' },
          { id: asgB1Ag2Id, status: 'OFFERED' },
        ],
        [
          { id: evIn1, eventType: 'CHECK_IN' },
          { id: evOut1, eventType: 'CHECK_OUT' },
        ]
      );
      await client.query('SAVEPOINT sp_over_approved');
      await assert.rejects(
        () =>
          client.query(
            `INSERT INTO atithi_product_v1.finance_shift_closes
               (id, tenant_id, booking_id, closed_by_user_id, actor_role, approved_headcount, status,
                verified_completed_count, attendance_as_of, attendance_evidence_fingerprint)
             VALUES ($1, $2, $3, $4, 'ADMIN', 2, 'FINANCE_APPROVED', 1, now(), $5)`,
            [crypto.randomUUID(), tA, booking1Id, adminId, validFp]
          ),
        (err: unknown) => {
          const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code) : '';
          return code === '23514';
        }
      );
      await client.query('ROLLBACK TO SAVEPOINT sp_over_approved');
      await client.query('RELEASE SAVEPOINT sp_over_approved');

      // Valid reconciled finance_shift_closes row succeeds!
      await client.query(
        `INSERT INTO atithi_product_v1.finance_shift_closes
           (id, tenant_id, booking_id, closed_by_user_id, actor_role, approved_headcount, status,
            verified_completed_count, attendance_as_of, attendance_evidence_fingerprint)
         VALUES ($1, $2, $3, $4, 'ADMIN', 1, 'FINANCE_APPROVED', 1, now(), $5)`,
        [crypto.randomUUID(), tA, booking1Id, adminId, validFp]
      );
    });

    // Tenant B setup + cross-tenant FK isolation test
    await withTenantTx(pool, { tenantId: tB, role: 'app_runtime' }, async (client) => {
      await client.query(
        `INSERT INTO atithi_product_v1.users (tenant_id, id, email, role, display_name, property_id, password_hash)
         VALUES ($1, $2, $3, 'BUYER', 'Att Buyer B', $4, $5)`,
        [tB, buyerBId, `att-buyerb-${runTag}@t.local`, propB1, pwHash]
      );

      // Cross-tenant venue_config_id MUST fail fk_booking_venue_config (23503) under FORCE RLS
      await client.query('SAVEPOINT sp_cross_tenant_venue');
      await assert.rejects(
        () =>
          client.query(
            `INSERT INTO atithi_product_v1.bookings
               (tenant_id, id, buyer_user_id, agency_tenant_id, property_id, venue_config_id, title, role_code, headcount, starts_at, ends_at, status, row_version)
             VALUES ($1, $2, $3, $1, $4, $5, 'Cross Tenant Venue', 'STEWARD', 1, $6::timestamptz, $7::timestamptz, 'OPEN', 1)`,
            [tB, bookingBId, buyerBId, propB1, venueA1Id, b1Start, b1End]
          ),
        (err: unknown) => {
          const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code) : '';
          return code === '23503';
        }
      );
      await client.query('ROLLBACK TO SAVEPOINT sp_cross_tenant_venue');
      await client.query('RELEASE SAVEPOINT sp_cross_tenant_venue');

      await client.query(
        `INSERT INTO atithi_product_v1.bookings
           (tenant_id, id, buyer_user_id, agency_tenant_id, property_id, title, role_code, headcount, starts_at, ends_at, status, row_version)
         VALUES ($1, $2, $3, $1, $4, 'Tenant B Booking', 'STEWARD', 1, $5::timestamptz, $6::timestamptz, 'OPEN', 1)`,
        [tB, bookingBId, buyerBId, propB1, b1Start, b1End]
      );
    });

    const repo = createPgProductRepository(pool, { role: 'app_runtime' });
    const server = createAtithiOpsServer({
      pgPool: pool,
      productRepository: repo,
      productSessionSecret: TEST_PRODUCT_SECRET,
      sessionSecret: TEST_SESSION_SECRET,
      nodeEnv: 'test',
      logLevel: 'silent',
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const loginCookie = async (email: string) => {
        const r = await httpJson(baseUrl, '/api/v1/auth/login', {
          method: 'POST',
          origin: baseUrl,
          body: { email, password: pw },
        });
        assert.equal(r.status, 200);
        const setCookie = r.headers['set-cookie'];
        assert.ok(Array.isArray(setCookie) && setCookie.length > 0);
        const sessionCookie = setCookie.find((c) => c.startsWith(`${SESSION_COOKIE_NAME}=`));
        assert.ok(sessionCookie);
        return sessionCookie.split(';')[0];
      };

      const [adminCookie, buyer1Cookie, agency1Cookie, worker0Cookie, buyerBCookie] =
        await Promise.all([
          loginCookie(`att-admin-${runTag}@t.local`),
          loginCookie(`att-buyer1-${runTag}@t.local`),
          loginCookie(`att-agency1-${runTag}@t.local`),
          loginCookie(`att-worker0-${runTag}@t.local`),
          loginCookie(`att-buyerb-${runTag}@t.local`),
        ]);

      const hPath = (id: string) => `/api/v1/bookings/${id}/attendance-summary`;

      // Admin sees reconciled booking1 with evidenceVerified: true
      const a1 = await httpJson(baseUrl, hPath(booking1Id), {
        cookie: adminCookie,
        origin: baseUrl,
      });
      assert.equal(a1.status, 200);
      assert.equal(a1.json.source, 'PG16_LIVE');
      const a1Row = (a1.json.rows as Array<Record<string, unknown>>)[0];
      assert.equal(a1Row.committed, 3);
      assert.equal(a1Row.offered, 2);
      assert.equal(a1Row.accepted, 1);
      assert.equal(a1Row.arrived, 1);
      assert.equal(a1Row.present, 0);
      assert.equal(a1Row.completed, 1);
      assert.equal(a1Row.shortfall, 2);
      assert.deepEqual(a1.json.financeClose, {
        status: 'FINANCE_APPROVED',
        approvedHeadcount: 1,
        evidenceVerified: true,
      });

      // Agency1 sees ONLY its 1 worker (not agency2's worker)
      const ag1 = await httpJson(baseUrl, hPath(booking1Id), {
        cookie: agency1Cookie,
        origin: baseUrl,
      });
      assert.equal(ag1.status, 200);
      assert.equal((ag1.json.rows as Array<Record<string, unknown>>)[0].offered, 1);

      // Worker0 sees own attendance ONLY, 403 on ?scope=booking, 403 on /venues/coverage
      const w0 = await httpJson(baseUrl, hPath(booking1Id), {
        cookie: worker0Cookie,
        origin: baseUrl,
      });
      assert.equal(w0.status, 200);
      assert.equal(w0.json.financeClose, null);
      assert.equal((w0.json.rows as Array<Record<string, unknown>>)[0].completed, 1);

      const w0Scope = await httpJson(baseUrl, `${hPath(booking1Id)}?scope=booking`, {
        cookie: worker0Cookie,
        origin: baseUrl,
      });
      assert.equal(w0Scope.status, 403);

      const w0Cov = await httpJson(
        baseUrl,
        '/api/v1/venues/coverage?from=2027-03-09T00:00:00Z&to=2027-03-13T00:00:00Z',
        { cookie: worker0Cookie, origin: baseUrl }
      );
      assert.equal(w0Cov.status, 403);

      // Cross-tenant buyerB gets 404 on tenantA booking1
      const cross = await httpJson(baseUrl, hPath(booking1Id), {
        cookie: buyerBCookie,
        origin: baseUrl,
      });
      assert.equal(cross.status, 404);

      // Admin venue coverage: keyset pagination + M3 k>=5 ('<5' suppressed vs '5-9' unsuppressed) + unmapped NULL
      const covRes = await httpJson(
        baseUrl,
        '/api/v1/venues/coverage?from=2027-03-09T00:00:00Z&to=2027-03-13T00:00:00Z&limit=50',
        { cookie: adminCookie, origin: baseUrl }
      );
      assert.equal(covRes.status, 200);
      const covItems = covRes.json.items as Array<Record<string, unknown>>;
      assert.equal(covItems.length, 3);
      assert.equal(covItems[0].zoneCode, 'GRAND_A1');
      assert.equal(covItems[0].coverageBand, 'SUPPRESSED');
      assert.equal(covItems[0].suppressed, true);
      assert.equal(covItems[0].committedHeadcount, null);
      assert.equal(covItems[1].zoneCode, null);
      assert.equal(covItems[1].venueMapped, false);
      assert.equal(covItems[1].coverageBand, 'UNKNOWN');
      assert.equal(covItems[2].zoneCode, 'GRAND_A1');
      assert.equal(covItems[2].coverageBand, 'HIGH');
      assert.equal(covItems[2].committedHeadcount, 6);
      assert.deepEqual((covItems[2].workerCounts as Record<string, unknown>).arrived, {
        band: '5-9',
        suppressed: false,
      });

      // Buyer1 sees only propA1 bookings (booking1, booking3)
      const b1Cov = await httpJson(
        baseUrl,
        '/api/v1/venues/coverage?from=2027-03-09T00:00:00Z&to=2027-03-13T00:00:00Z',
        { cookie: buyer1Cookie, origin: baseUrl }
      );
      assert.equal(b1Cov.status, 200);
      assert.deepEqual(
        (b1Cov.json.items as Array<{ bookingId: string }>).map((i) => i.bookingId),
        [booking1Id, booking3Id]
      );
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await pool.end();
    }
  }
);
