/**
 * AtithiOps V15.04 — Wave V4-08H.1 (1/2): Safety, SOS, Incidents, Worker Appeals & DPDP Tests
 *
 * Offline unit + HTTP contract tests (always run in `verify`):
 *   - Pure M3 k>=5 zone density helper (`summarizeSafetyZoneBand`) & PII/GPS NFKC guard (`validateSafeSafetyText`)
 *   - Auth, CSRF/Origin, and restricted DB role guards (401/403/503)
 *   - 4-role visibility isolation (`WORKER`, `BUYER`, `AGENCY`, `ADMIN`), zero raw PII, zero exact GPS, Rs. 0 fee
 *   - Booking ownership enforcement across both `/api/v1/safety/*` and `/api/v1/trust/*` (`waveDApi`)
 *   - Immediate SOS ack (`POST /api/v1/safety/sos/:id/ack`) succeeding WITHOUT MFA & never mutating `sos_events`
 *   - Maker != Checker, `expectedRowVersion` CAS, and 5-min single-use action-bound MFA step-up on ADMIN terminal
 *     incident/appeal/DPDP decisions
 *   - DPDP `legal_hold` & `statutory_retention_until` blocks on `ERASURE` completion
 *   - Keep-alive HTTP socket reuse after `413 PAYLOAD_TOO_LARGE` in `unifiedApprovalsApi` and `safetySosApi`
 *
 * Live PG16 tests (run in `postgres16` CI job when `DATABASE_URL` is set):
 *   - Migration 031 indexes, `safety_case_events` Maker!=Checker & proposal guard, append-only immutability,
 *     FORCE RLS cross-tenant isolation under `app_runtime`, and full end-to-end PG MFA step-up workflows
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { PoolClient } from 'pg';
import { createAtithiOpsServer } from './index';
import {
  base32Decode,
  buildStepUpIntentDigest,
  createInMemoryAdminMfaService,
  createPgAdminMfaService,
  generateTotpCode,
  hashOpaqueToken,
  resolveAdminMfaKeyMaterial,
} from './adminMfa';
import { SESSION_COOKIE_NAME } from './cookieSession';
import { createPgPool, withTenantTx, type QueryablePool } from './db';
import {
  createInMemoryProductRepository,
  hashPassword,
  hashToken,
  signProductSessionToken,
  PRODUCT_TOKEN_AUDIENCE,
  PRODUCT_TOKEN_TYPE,
  type DevSeedUserSpec,
  type ProductRole,
} from './productApi';
import { createPgProductRepository } from './productPgRepository';
import {
  SAFETY_STEP_UP_ACTION,
  SAFETY_STEP_UP_TTL_SEC,
  clearSafetyRestrictedDbRoleCacheForPool,
  summarizeSafetyZoneBand,
  validateSafeSafetyText,
} from './safetySosApi';
import { clearWaveDRestrictedDbRoleCacheForPool } from './waveDApi';

const TEST_SESSION_SECRET = 'safety-sos-session-secret-0123456789abcdef';
const TEST_PRODUCT_SECRET = 'safety-sos-product-secret-fedcba9876543210';
const TEST_ADMIN_MFA_ENC_KEY = 'b'.repeat(64);

const TENANT_A = 'e1000000-0000-4000-8000-0000000000a1';
const TENANT_B = 'e1000000-0000-4000-8000-0000000000b2';

const ADMIN_A1 = 'e1000000-0000-4000-8000-000000000001';
const ADMIN_A2 = 'e1000000-0000-4000-8000-000000000002';
const BUYER_A1 = 'e1000000-0000-4000-8000-000000000003';
const BUYER_A2 = 'e1000000-0000-4000-8000-000000000004';
const AGENCY_A1 = 'e1000000-0000-4000-8000-000000000005';
const AGENCY_A2 = 'e1000000-0000-4000-8000-000000000006';
const WORKER_A1 = 'e1000000-0000-4000-8000-000000000007';
const WORKER_A2 = 'e1000000-0000-4000-8000-000000000008';
const BUYER_B1 = 'e1000000-0000-4000-8000-000000000009';
const WORKER_A3 = 'e1000000-0000-4000-8000-000000000010';

const PROP_A1 = 'e2000000-0000-4000-8000-000000000001';
const PROP_A2 = 'e2000000-0000-4000-8000-000000000002';
const PROP_B1 = 'e2000000-0000-4000-8000-000000000003';

const BOOKING_A1 = 'e3000000-0000-4000-8000-000000000001';
const BOOKING_A2 = 'e3000000-0000-4000-8000-000000000002';
const BOOKING_A3 = 'e3000000-0000-4000-8000-000000000003';

interface IncidentRec {
  id: string;
  tenant_id: string;
  booking_id: string | null;
  reporter_user_id: string;
  ref_masked: string;
  category: string;
  status: string;
  summary: string;
  idempotency_key: string;
  row_version: number;
  created_at: string;
  updated_at: string;
}

interface SosRec {
  id: string;
  tenant_id: string;
  worker_user_id: string;
  booking_id: string | null;
  coarse_zone: string;
  status: string;
  idempotency_key: string;
  created_at: string;
}

interface AppealRec {
  id: string;
  tenant_id: string;
  worker_user_id: string;
  booking_id: string | null;
  appeal_kind: string;
  status: string;
  reason: string;
  resolution_note: string | null;
  row_version: number;
  created_at: string;
  updated_at: string;
}

type DpdpConsentRec = {
  id: string;
  tenant_id: string;
  user_id: string;
  purpose: string;
  granted: boolean;
  request_type: string;
  locale: string;
  policy_version: string;
  created_at: string;
};

interface DpdpReqRec {
  id: string;
  tenant_id: string;
  requester_user_id: string;
  request_kind: string;
  status: string;
  legal_hold: boolean;
  statutory_retention_until_text: string | null;
  reason_note: string;
  row_version: number;
  created_at: string;
  updated_at: string;
}

interface SafetyEventRec {
  tenant_id: string;
  id: string;
  incident_id: string | null;
  sos_id: string | null;
  appeal_id: string | null;
  proposal_event_id: string | null;
  proposer_user_id: string | null;
  actor_user_id: string;
  event_kind: string;
  reason: string;
  mfa_grant_id: string | null;
  created_at: string;
}

function createMockSafetyPool() {
  const role = { rolsuper: false, rolbypassrls: false };
  const users = new Map<string, { id: string; tenant_id: string; property_id: string | null; active: boolean }>([
    [ADMIN_A1, { id: ADMIN_A1, tenant_id: TENANT_A, property_id: null, active: true }],
    [ADMIN_A2, { id: ADMIN_A2, tenant_id: TENANT_A, property_id: null, active: true }],
    [BUYER_A1, { id: BUYER_A1, tenant_id: TENANT_A, property_id: PROP_A1, active: true }],
    [BUYER_A2, { id: BUYER_A2, tenant_id: TENANT_A, property_id: PROP_A2, active: true }],
    [AGENCY_A1, { id: AGENCY_A1, tenant_id: TENANT_A, property_id: null, active: true }],
    [AGENCY_A2, { id: AGENCY_A2, tenant_id: TENANT_A, property_id: null, active: true }],
    [WORKER_A1, { id: WORKER_A1, tenant_id: TENANT_A, property_id: null, active: true }],
    [WORKER_A2, { id: WORKER_A2, tenant_id: TENANT_A, property_id: null, active: true }],
    [WORKER_A3, { id: WORKER_A3, tenant_id: TENANT_A, property_id: null, active: true }],
    [BUYER_B1, { id: BUYER_B1, tenant_id: TENANT_B, property_id: PROP_B1, active: true }],
  ]);

  const bookings = new Map<string, { id: string; tenant_id: string; buyer_user_id: string; property_id: string }>([
    [BOOKING_A1, { id: BOOKING_A1, tenant_id: TENANT_A, buyer_user_id: BUYER_A1, property_id: PROP_A1 }],
    [BOOKING_A2, { id: BOOKING_A2, tenant_id: TENANT_A, buyer_user_id: BUYER_A2, property_id: PROP_A2 }],
    [BOOKING_A3, { id: BOOKING_A3, tenant_id: TENANT_A, buyer_user_id: BUYER_A2, property_id: PROP_A2 }],
  ]);

  const shiftAssignments: Array<{
    tenant_id: string;
    booking_id: string;
    worker_user_id: string;
    agency_user_id: string;
    status: string;
  }> = [
    { tenant_id: TENANT_A, booking_id: BOOKING_A1, worker_user_id: WORKER_A1, agency_user_id: AGENCY_A1, status: 'CONFIRMED' },
    { tenant_id: TENANT_A, booking_id: BOOKING_A1, worker_user_id: WORKER_A3, agency_user_id: AGENCY_A2, status: 'ACTIVE' },
    { tenant_id: TENANT_A, booking_id: BOOKING_A2, worker_user_id: WORKER_A2, agency_user_id: AGENCY_A2, status: 'CONFIRMED' },
    { tenant_id: TENANT_A, booking_id: BOOKING_A3, worker_user_id: WORKER_A1, agency_user_id: AGENCY_A1, status: 'RELEASED' },
  ];

  const zoneDefs = new Map<string, { buyerUserId: string; propertyId: string; count: number }>([
    ['VIZAG-BEACH-CORRIDOR', { buyerUserId: BUYER_A1, propertyId: PROP_A1, count: 3 }], // <5 suppressed
    ['HYD-BANJARA-HILLS', { buyerUserId: BUYER_A1, propertyId: PROP_A1, count: 16 }], // 15+
    ['VIZAG-PORT-ZONE', { buyerUserId: BUYER_A2, propertyId: PROP_A2, count: 7 }], // 5-9
    ['VIZAG-ZERO-ZONE', { buyerUserId: BUYER_A2, propertyId: PROP_A2, count: 0 }], // 0 -> UNKNOWN
  ]);

  const incidents = new Map<string, IncidentRec>();
  const sosEvents = new Map<string, SosRec>();
  const appeals = new Map<string, AppealRec>();
  const dpdpConsents: DpdpConsentRec[] = [];
  const dpdpRequests = new Map<string, DpdpReqRec>();
  const dpdpOutcomes: Array<{ id: string; tenant_id: string; request_id: string; actor_user_id: string; outcome_status: string; summary: string }> = [];
  const safetyEvents: SafetyEventRec[] = [];
  const poshWorkerUsers = new Set<string>([WORKER_A1]);

  let seq = 1;
  const nextIso = () => new Date(Date.UTC(2026, 11, 1, 10, 0, seq++)).toISOString();

  let activeTenant = TENANT_A;
  let txChain = Promise.resolve();
  let releaseTxLock: (() => void) | null = null;
  let snapshot: {
    incidents: Map<string, IncidentRec>;
    sosEvents: Map<string, SosRec>;
    appeals: Map<string, AppealRec>;
    dpdpConsents: DpdpConsentRec[];
    dpdpRequests: Map<string, DpdpReqRec>;
    dpdpOutcomes: typeof dpdpOutcomes;
    safetyEvents: SafetyEventRec[];
  } | null = null;

  const cloneState = () => ({
    incidents: new Map([...incidents].map(([k, v]) => [k, { ...v }])),
    sosEvents: new Map([...sosEvents].map(([k, v]) => [k, { ...v }])),
    appeals: new Map([...appeals].map(([k, v]) => [k, { ...v }])),
    dpdpConsents: dpdpConsents.map((c) => ({ ...c })),
    dpdpRequests: new Map([...dpdpRequests].map(([k, v]) => [k, { ...v }])),
    dpdpOutcomes: dpdpOutcomes.map((o) => ({ ...o })),
    safetyEvents: safetyEvents.map((e) => ({ ...e })),
  });

  const restoreState = () => {
    if (!snapshot) return;
    incidents.clear();
    snapshot.incidents.forEach((v, k) => incidents.set(k, v));
    sosEvents.clear();
    snapshot.sosEvents.forEach((v, k) => sosEvents.set(k, v));
    appeals.clear();
    snapshot.appeals.forEach((v, k) => appeals.set(k, v));
    dpdpConsents.splice(0, dpdpConsents.length, ...snapshot.dpdpConsents);
    dpdpRequests.clear();
    snapshot.dpdpRequests.forEach((v, k) => dpdpRequests.set(k, v));
    dpdpOutcomes.splice(0, dpdpOutcomes.length, ...snapshot.dpdpOutcomes);
    safetyEvents.splice(0, safetyEvents.length, ...snapshot.safetyEvents);
    snapshot = null;
  };

  const canBuyerSeeBooking = (tenantId: string, buyerId: string, propId: string | null, bookingId: string | null) => {
    if (!bookingId) return false;
    const b = bookings.get(bookingId.toLowerCase());
    if (!b || b.tenant_id !== tenantId) return false;
    return b.buyer_user_id === buyerId || (propId !== null && b.property_id === propId);
  };

  const canAgencySeeWorkerOnBooking = (
    tenantId: string,
    agencyId: string,
    bookingId: string | null,
    workerId: string | null
  ) => {
    if (!bookingId || !workerId) return false;
    return shiftAssignments.some(
      (a) =>
        a.tenant_id === tenantId &&
        a.booking_id === bookingId.toLowerCase() &&
        a.agency_user_id === agencyId &&
        a.worker_user_id === workerId.toLowerCase() &&
        ['ACTIVE', 'CONFIRMED'].includes(a.status)
    );
  };

  const parseCaseRv = (tag: string | null | undefined): number => {
    const m = typeof tag === 'string' ? /^case_rv:(\d{1,12})$/.exec(tag) : null;
    return m ? Number(m[1]) : 0;
  };

  const enrichIncident = (inc: IncidentRec) => {
    const evs = safetyEvents
      .filter((e) => e.tenant_id === inc.tenant_id && e.incident_id === inc.id)
      .sort((a, b) => parseCaseRv(a.mfa_grant_id) - parseCaseRv(b.mfa_grant_id) || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
    const latestProp = [...evs]
      .reverse()
      .find(
        (e) =>
          e.event_kind === 'PROPOSAL_SUBMITTED' &&
          (!e.mfa_grant_id || parseCaseRv(e.mfa_grant_id) === inc.row_version)
      );
    const lastEv = evs[evs.length - 1];
    return {
      ...inc,
      created_at_cursor: inc.created_at,
      pending_proposal_event_id: latestProp ? latestProp.id : null,
      pending_proposer_user_id: latestProp ? latestProp.actor_user_id : null,
      last_event_kind: lastEv ? lastEv.event_kind : null,
    };
  };

  const enrichSos = (s: SosRec) => {
    const acks = safetyEvents
      .filter((e) => e.tenant_id === s.tenant_id && e.sos_id === s.id && e.event_kind === 'SOS_ACKED')
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
    const lastAck = acks[acks.length - 1];
    return {
      ...s,
      created_at_cursor: s.created_at,
      ack_count: acks.length,
      acked_at: lastAck ? lastAck.created_at : null,
      ack_reason: lastAck ? lastAck.reason : null,
    };
  };

  const enrichAppeal = (ap: AppealRec) => {
    const evs = safetyEvents
      .filter((e) => e.tenant_id === ap.tenant_id && e.appeal_id === ap.id && e.event_kind === 'PROPOSAL_SUBMITTED')
      .sort((a, b) => parseCaseRv(a.mfa_grant_id) - parseCaseRv(b.mfa_grant_id) || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
    const latestProp = [...evs]
      .reverse()
      .find((e) => !e.mfa_grant_id || parseCaseRv(e.mfa_grant_id) === ap.row_version);
    return {
      ...ap,
      created_at_cursor: ap.created_at,
      pending_proposal_event_id: latestProp ? latestProp.id : null,
      pending_proposer_user_id: latestProp ? latestProp.actor_user_id : null,
    };
  };

  const runSql = async (
    sql: string,
    values: unknown[] = []
  ): Promise<{ rows: Record<string, unknown>[]; rowCount: number }> => {
    const s = sql.trim();

    if (/^BEGIN$/i.test(s)) {
      const prev = txChain;
      let rel!: () => void;
      txChain = new Promise<void>((resolve) => {
        rel = resolve;
      });
      await prev;
      releaseTxLock = rel;
      snapshot = cloneState();
      return { rows: [], rowCount: 0 };
    }
    if (/^COMMIT$/i.test(s)) {
      snapshot = null;
      const done = releaseTxLock;
      releaseTxLock = null;
      done?.();
      return { rows: [], rowCount: 0 };
    }
    if (/^ROLLBACK$/i.test(s)) {
      restoreState();
      const done = releaseTxLock;
      releaseTxLock = null;
      done?.();
      return { rows: [], rowCount: 0 };
    }
    if (/set_config\('app\.tenant_id'/i.test(s)) {
      activeTenant = String(values[0] ?? TENANT_A).toLowerCase();
      return { rows: [{ set_config: activeTenant }], rowCount: 1 };
    }
    if (/^SET LOCAL/i.test(s) || /pg_advisory_xact_lock/i.test(s)) {
      return { rows: [], rowCount: 0 };
    }
    if (/FROM pg_roles WHERE rolname = current_user/i.test(s)) {
      return { rows: [{ ...role }], rowCount: 1 };
    }
    if (/SELECT property_id, active\s+FROM atithi_product_v1\.users/i.test(s)) {
      const tid = String(values[0]).toLowerCase();
      const uid = String(values[1]).toLowerCase();
      const u = users.get(uid);
      if (!u || u.tenant_id !== tid) return { rows: [], rowCount: 0 };
      return { rows: [{ property_id: u.property_id, active: u.active }], rowCount: 1 };
    }
    if (/SELECT id, buyer_user_id, property_id\s+FROM atithi_product_v1\.bookings/i.test(s)) {
      const b = bookings.get(String(values[1]).toLowerCase());
      if (!b || b.tenant_id !== String(values[0]).toLowerCase()) return { rows: [], rowCount: 0 };
      return { rows: [{ ...b }], rowCount: 1 };
    }
    if (/FROM atithi_product_v1\.worker_shift_assignments/i.test(s) && /UNION ALL/i.test(s)) {
      const tid = String(values[0]).toLowerCase();
      const bid = String(values[1]).toLowerCase();
      if (/agency_user_id = \$3\s+AND worker_user_id = \$4/i.test(s)) {
        const aid = String(values[2]).toLowerCase();
        const wid = String(values[3]).toLowerCase();
        const matched = shiftAssignments.some(
          (a) =>
            a.tenant_id === tid &&
            a.booking_id === bid &&
            a.agency_user_id === aid &&
            a.worker_user_id === wid &&
            ['ACTIVE', 'CONFIRMED'].includes(a.status)
        );
        return matched ? { rows: [{ '?column?': 1 }], rowCount: 1 } : { rows: [], rowCount: 0 };
      }
      const actorId = String(values[2]).toLowerCase();
      const isWorkerCheck = /worker_user_id = \$3/i.test(s);
      const matched = shiftAssignments.some(
        (a) =>
          a.tenant_id === tid &&
          a.booking_id === bid &&
          ['ACTIVE', 'CONFIRMED'].includes(a.status) &&
          (isWorkerCheck ? a.worker_user_id === actorId : a.agency_user_id === actorId)
      );
      return matched ? { rows: [{ '?column?': 1 }], rowCount: 1 } : { rows: [], rowCount: 0 };
    }

    // Summary stats queries
    if (/COUNT\(\*\) FILTER \(WHERE i\.status = 'OPEN'\)/i.test(s)) {
      const tid = String(values[0]).toLowerCase();
      let list = [...incidents.values()].filter((i) => i.tenant_id === tid);
      if (/i\.reporter_user_id = \$2/i.test(s)) {
        list = list.filter((i) => i.reporter_user_id === String(values[1]).toLowerCase());
      } else if (/b\.buyer_user_id = \$2/i.test(s)) {
        const bid = String(values[1]).toLowerCase();
        const pid = values[2] ? String(values[2]).toLowerCase() : null;
        list = list.filter((i) => canBuyerSeeBooking(tid, bid, pid, i.booking_id));
      } else if (/a\.agency_user_id = \$2/i.test(s)) {
        const aid = String(values[1]).toLowerCase();
        list = list.filter((i) => canAgencySeeWorkerOnBooking(tid, aid, i.booking_id, i.reporter_user_id));
      }
      return {
        rows: [
          {
            open_cnt: list.filter((i) => i.status === 'OPEN').length,
            review_cnt: list.filter((i) => i.status === 'UNDER_REVIEW').length,
            closed_cnt: list.filter((i) => i.status === 'CLOSED').length,
          },
        ],
        rowCount: 1,
      };
    }

    if (/FROM atithi_product_v1\.sos_events s\s+WHERE s\.tenant_id = \$1/i.test(s) && /acked_cnt/i.test(s)) {
      const tid = String(values[0]).toLowerCase();
      let list = [...sosEvents.values()].filter((x) => x.tenant_id === tid);
      if (/s\.worker_user_id = \$2/i.test(s)) {
        list = list.filter((x) => x.worker_user_id === String(values[1]).toLowerCase());
      } else if (/b\.buyer_user_id = \$2/i.test(s)) {
        const bid = String(values[1]).toLowerCase();
        const pid = values[2] ? String(values[2]).toLowerCase() : null;
        list = list.filter((x) => canBuyerSeeBooking(tid, bid, pid, x.booking_id));
      } else if (/a\.agency_user_id = \$2/i.test(s)) {
        const aid = String(values[1]).toLowerCase();
        list = list.filter((x) => canAgencySeeWorkerOnBooking(tid, aid, x.booking_id, x.worker_user_id));
      }
      const acked = list.filter((x) =>
        safetyEvents.some((e) => e.tenant_id === tid && e.sos_id === x.id && e.event_kind === 'SOS_ACKED')
      ).length;
      return { rows: [{ total_cnt: list.length, acked_cnt: acked }], rowCount: 1 };
    }

    if (/FROM atithi_product_v1\.worker_appeals\s+WHERE tenant_id = \$1/i.test(s) && /open_cnt/i.test(s)) {
      const tid = String(values[0]).toLowerCase();
      const workerId = values[1] ? String(values[1]).toLowerCase() : null;
      const openCnt = [...appeals.values()].filter(
        (a) =>
          a.tenant_id === tid &&
          (!workerId || a.worker_user_id === workerId) &&
          ['SUBMITTED', 'UNDER_REVIEW'].includes(a.status)
      ).length;
      return { rows: [{ open_cnt: openCnt }], rowCount: 1 };
    }

    if (/FROM atithi_product_v1\.posh_acknowledgements/i.test(s)) {
      const has = poshWorkerUsers.has(String(values[1]).toLowerCase());
      return has ? { rows: [{ '?column?': 1 }], rowCount: 1 } : { rows: [], rowCount: 0 };
    }

    if (/FROM atithi_product_v1\.dpdp_requests\s+WHERE tenant_id = \$1/i.test(s) && /pending_cnt/i.test(s)) {
      const tid = String(values[0]).toLowerCase();
      const reqId = values[1] ? String(values[1]).toLowerCase() : null;
      const pending = [...dpdpRequests.values()].filter(
        (r) => r.tenant_id === tid && (!reqId || r.requester_user_id === reqId) && ['REQUESTED', 'VERIFIED'].includes(r.status)
      ).length;
      return { rows: [{ pending_cnt: pending }], rowCount: 1 };
    }

    if (/FROM atithi_product_v1\.venue_geofence_configs vgc/i.test(s)) {
      const tid = String(values[0]).toLowerCase();
      if (tid !== TENANT_A) return { rows: [], rowCount: 0 };
      let entries = [...zoneDefs.entries()];
      if (/COALESCE\(vgc\.property_id, vu\.property_id\)/i.test(s)) {
        const buyerId = String(values[1]).toLowerCase();
        const propId = values[2] ? String(values[2]).toLowerCase() : null;
        entries = entries.filter(([, z]) =>
          propId !== null ? z.propertyId === propId : z.buyerUserId === buyerId
        );
      } else if (/wsa\.agency_user_id = \$2/i.test(s)) {
        const agencyId = String(values[1]).toLowerCase();
        const activePropertyIds = new Set(
          shiftAssignments
            .filter((a) => a.tenant_id === tid && a.agency_user_id === agencyId && ['ACTIVE', 'CONFIRMED'].includes(a.status))
            .map((a) => bookings.get(a.booking_id)?.property_id)
            .filter((x): x is string => Boolean(x))
        );
        entries = entries.filter(([, z]) => z.count > 0 && activePropertyIds.has(z.propertyId));
      }
      const rows = entries
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([zone_code, z]) => ({ zone_code, raw_worker_count: z.count }));
      return { rows, rowCount: rows.length };
    }

    // Incident endpoints + waveDApi incidents
    if (/FROM atithi_product_v1\.incident_reports\s+WHERE tenant_id = \$1\s+AND idempotency_key = \$2/i.test(s)) {
      const tid = String(values[0]).toLowerCase();
      const key = String(values[1]);
      const found = [...incidents.values()].find((i) => i.tenant_id === tid && i.idempotency_key === key);
      return found ? { rows: [{ ...found }], rowCount: 1 } : { rows: [], rowCount: 0 };
    }
    if (/INSERT INTO atithi_product_v1\.incident_reports/i.test(s)) {
      const [id, tid, bid, repId, refMasked, cat, summary, idemKey] = values as [
        string,
        string,
        string | null,
        string,
        string,
        string,
        string,
        string,
      ];
      const dup = [...incidents.values()].find((i) => i.tenant_id === tid.toLowerCase() && i.idempotency_key === idemKey);
      if (dup) {
        return { rows: [], rowCount: 0 };
      }
      const ts = nextIso();
      const rec: IncidentRec = {
        id: id.toLowerCase(),
        tenant_id: tid.toLowerCase(),
        booking_id: bid ? bid.toLowerCase() : null,
        reporter_user_id: repId.toLowerCase(),
        ref_masked: refMasked,
        category: cat,
        status: 'OPEN',
        summary,
        idempotency_key: idemKey,
        row_version: 1,
        created_at: ts,
        updated_at: ts,
      };
      incidents.set(rec.id, rec);
      return { rows: [{ ...rec }], rowCount: 1 };
    }
    if (/FROM atithi_product_v1\.incident_reports i\s+WHERE i\.tenant_id = \$1/i.test(s)) {
      const tid = String(values[0]).toLowerCase();
      let list = [...incidents.values()].filter((i) => i.tenant_id === tid);
      if (/i\.reporter_user_id = \$2/i.test(s)) {
        list = list.filter((i) => i.reporter_user_id === String(values[1]).toLowerCase());
      } else if (/b\.buyer_user_id = \$2/i.test(s)) {
        const bid = String(values[1]).toLowerCase();
        const pid = values[2] ? String(values[2]).toLowerCase() : null;
        list = list.filter((i) => canBuyerSeeBooking(tid, bid, pid, i.booking_id));
      } else if (/a\.agency_user_id = \$2/i.test(s)) {
        const aid = String(values[1]).toLowerCase();
        list = list.filter((i) => canAgencySeeWorkerOnBooking(tid, aid, i.booking_id, i.reporter_user_id));
      }
      list.sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));
      const limit = Number(values[values.length - 1] ?? 26);
      return { rows: list.slice(0, limit).map(enrichIncident), rowCount: Math.min(list.length, limit) };
    }
    if (/SELECT id, status, row_version FROM atithi_product_v1\.incident_reports\s+WHERE tenant_id = \$1 AND id = \$2 FOR UPDATE/i.test(s)) {
      const rec = incidents.get(String(values[1]).toLowerCase());
      if (!rec || rec.tenant_id !== String(values[0]).toLowerCase()) return { rows: [], rowCount: 0 };
      return { rows: [{ id: rec.id, status: rec.status, row_version: rec.row_version }], rowCount: 1 };
    }
    if (/UPDATE atithi_product_v1\.incident_reports\s+SET status = 'UNDER_REVIEW'/i.test(s)) {
      const [tid, id, expVer] = [String(values[0]).toLowerCase(), String(values[1]).toLowerCase(), Number(values[2])];
      const rec = incidents.get(id);
      if (!rec || rec.tenant_id !== tid || rec.row_version !== expVer) return { rows: [], rowCount: 0 };
      rec.status = 'UNDER_REVIEW';
      rec.row_version += 1;
      rec.updated_at = nextIso();
      return { rows: [{ ...rec }], rowCount: 1 };
    }
    if (/UPDATE atithi_product_v1\.incident_reports\s+SET status = 'CLOSED'/i.test(s)) {
      const [tid, id, expVer] = [String(values[0]).toLowerCase(), String(values[1]).toLowerCase(), Number(values[2])];
      const rec = incidents.get(id);
      if (!rec || rec.tenant_id !== tid || rec.row_version !== expVer) return { rows: [], rowCount: 0 };
      rec.status = 'CLOSED';
      rec.row_version += 1;
      rec.updated_at = nextIso();
      return { rows: [{ ...rec }], rowCount: 1 };
    }

    // SOS endpoints + waveDApi sos
    if (/FROM atithi_product_v1\.sos_events\s+WHERE tenant_id = \$1\s+AND idempotency_key = \$2/i.test(s)) {
      const tid = String(values[0]).toLowerCase();
      const key = String(values[1]);
      const found = [...sosEvents.values()].find((x) => x.tenant_id === tid && x.idempotency_key === key);
      return found ? { rows: [{ ...found }], rowCount: 1 } : { rows: [], rowCount: 0 };
    }
    if (/INSERT INTO atithi_product_v1\.sos_events/i.test(s)) {
      const [id, tid, workerId, bid, zone, idemKey] = values as [string, string, string, string | null, string, string];
      const dup = [...sosEvents.values()].find((x) => x.tenant_id === tid.toLowerCase() && x.idempotency_key === idemKey);
      if (dup) {
        return { rows: [], rowCount: 0 };
      }
      const rec: SosRec = {
        id: id.toLowerCase(),
        tenant_id: tid.toLowerCase(),
        worker_user_id: workerId.toLowerCase(),
        booking_id: bid ? bid.toLowerCase() : null,
        coarse_zone: zone,
        status: 'TRIGGERED',
        idempotency_key: idemKey,
        created_at: nextIso(),
      };
      sosEvents.set(rec.id, rec);
      return { rows: [{ ...rec }], rowCount: 1 };
    }
    if (/FROM atithi_product_v1\.sos_events s\s+WHERE s\.tenant_id = \$1/i.test(s)) {
      const tid = String(values[0]).toLowerCase();
      let list = [...sosEvents.values()].filter((x) => x.tenant_id === tid);
      if (/s\.worker_user_id = \$2/i.test(s)) {
        list = list.filter((x) => x.worker_user_id === String(values[1]).toLowerCase());
      } else if (/b\.buyer_user_id = \$2/i.test(s)) {
        const bid = String(values[1]).toLowerCase();
        const pid = values[2] ? String(values[2]).toLowerCase() : null;
        list = list.filter((x) => canBuyerSeeBooking(tid, bid, pid, x.booking_id));
      } else if (/a\.agency_user_id = \$2/i.test(s)) {
        const aid = String(values[1]).toLowerCase();
        list = list.filter((x) => canAgencySeeWorkerOnBooking(tid, aid, x.booking_id, x.worker_user_id));
      }
      list.sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));
      const limit = Number(values[values.length - 1] ?? 26);
      return { rows: list.slice(0, limit).map(enrichSos), rowCount: Math.min(list.length, limit) };
    }
    if (/FROM atithi_product_v1\.sos_events\s+WHERE tenant_id = \$1 AND id = \$2/i.test(s)) {
      const rec = sosEvents.get(String(values[1]).toLowerCase());
      if (!rec || rec.tenant_id !== String(values[0]).toLowerCase()) return { rows: [], rowCount: 0 };
      return { rows: [{ ...rec }], rowCount: 1 };
    }

    // Safety case events (shared across incidents, SOS, appeals)
    if (/SELECT id, actor_user_id(?:, mfa_grant_id)? FROM atithi_product_v1\.safety_case_events/i.test(s)) {
      const tid = String(values[0]).toLowerCase();
      const targetId = String(values[1]).toLowerCase();
      const isAppeal = /appeal_id = \$2/i.test(s);
      const matching = safetyEvents
        .filter(
          (e) =>
            e.tenant_id === tid &&
            e.event_kind === 'PROPOSAL_SUBMITTED' &&
            (isAppeal ? e.appeal_id === targetId : e.incident_id === targetId)
        )
        .sort(
          (a, b) =>
            parseCaseRv(b.mfa_grant_id) - parseCaseRv(a.mfa_grant_id) ||
            b.created_at.localeCompare(a.created_at) ||
            b.id.localeCompare(a.id)
        );
      const latest = matching[0];
      return latest
        ? { rows: [{ id: latest.id, actor_user_id: latest.actor_user_id, mfa_grant_id: latest.mfa_grant_id }], rowCount: 1 }
        : { rows: [], rowCount: 0 };
    }
    if (/SELECT id FROM atithi_product_v1\.safety_case_events/i.test(s)) {
      const tid = String(values[0]).toLowerCase();
      const evId = String(values[1]).toLowerCase();
      const targetId = String(values[2]).toLowerCase();
      const isAppeal = /appeal_id = \$3/i.test(s);
      const found = safetyEvents.find(
        (e) =>
          e.tenant_id === tid &&
          e.id === evId &&
          e.event_kind === 'PROPOSAL_SUBMITTED' &&
          (isAppeal ? e.appeal_id === targetId : e.incident_id === targetId)
      );
      return found ? { rows: [{ id: found.id }], rowCount: 1 } : { rows: [], rowCount: 0 };
    }
    if (/INSERT INTO atithi_product_v1\.safety_case_events/i.test(s)) {
      const ts = nextIso();
      if (/sos_id, actor_user_id, event_kind, reason/i.test(s)) {
        const [tid, id, sosId, actorId, reason] = values as [string, string, string, string, string];
        safetyEvents.push({
          tenant_id: tid.toLowerCase(),
          id: id.toLowerCase(),
          incident_id: null,
          sos_id: sosId.toLowerCase(),
          appeal_id: null,
          proposal_event_id: null,
          proposer_user_id: null,
          actor_user_id: actorId.toLowerCase(),
          event_kind: 'SOS_ACKED',
          reason,
          mfa_grant_id: null,
          created_at: ts,
        });
        return { rows: [{ id: id.toLowerCase(), created_at: ts }], rowCount: 1 };
      }
      if (/proposal_event_id, proposer_user_id, actor_user_id, event_kind, reason, mfa_grant_id/i.test(s)) {
        const isAppeal = /appeal_id/i.test(s);
        const [tid, id, targetId, propId, proposerId, actorId, reason, mfaGrantId] = values as [
          string,
          string,
          string,
          string,
          string,
          string,
          string,
          string | null,
        ];
        safetyEvents.push({
          tenant_id: tid.toLowerCase(),
          id: id.toLowerCase(),
          incident_id: isAppeal ? null : targetId.toLowerCase(),
          sos_id: null,
          appeal_id: isAppeal ? targetId.toLowerCase() : null,
          proposal_event_id: propId.toLowerCase(),
          proposer_user_id: proposerId.toLowerCase(),
          actor_user_id: actorId.toLowerCase(),
          event_kind: 'DECISION_COMMITTED',
          reason,
          mfa_grant_id: mfaGrantId,
          created_at: ts,
        });
        return { rows: [], rowCount: 1 };
      }
      const isAppeal = /appeal_id/i.test(s);
      const isProposal = /PROPOSAL_SUBMITTED/.test(s);
      const [tid, id, targetId, actorId, reason, propTag] = values as [
        string,
        string,
        string,
        string,
        string,
        string | undefined,
      ];
      safetyEvents.push({
        tenant_id: tid.toLowerCase(),
        id: id.toLowerCase(),
        incident_id: isAppeal ? null : targetId.toLowerCase(),
        sos_id: null,
        appeal_id: isAppeal ? targetId.toLowerCase() : null,
        proposal_event_id: null,
        proposer_user_id: null,
        actor_user_id: actorId.toLowerCase(),
        event_kind: isProposal ? 'PROPOSAL_SUBMITTED' : 'REPORTED',
        reason,
        mfa_grant_id: isProposal ? (propTag ?? null) : null,
        created_at: ts,
      });
      return { rows: [], rowCount: 1 };
    }

    // Worker appeals
    if (/FROM atithi_product_v1\.worker_appeals wa\s+WHERE wa\.tenant_id = \$1/i.test(s)) {
      const tid = String(values[0]).toLowerCase();
      let list = [...appeals.values()].filter((a) => a.tenant_id === tid);
      if (/wa\.worker_user_id = \$2/i.test(s)) {
        list = list.filter((a) => a.worker_user_id === String(values[1]).toLowerCase());
      }
      list.sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));
      const limit = Number(values[values.length - 1] ?? 26);
      return { rows: list.slice(0, limit).map(enrichAppeal), rowCount: Math.min(list.length, limit) };
    }
    if (/INSERT INTO atithi_product_v1\.worker_appeals/i.test(s)) {
      const [id, tid, wid, bid, kind, reason] = values as [string, string, string, string | null, string, string];
      const ts = nextIso();
      const rec: AppealRec = {
        id: id.toLowerCase(),
        tenant_id: tid.toLowerCase(),
        worker_user_id: wid.toLowerCase(),
        booking_id: bid ? bid.toLowerCase() : null,
        appeal_kind: kind,
        status: 'SUBMITTED',
        reason,
        resolution_note: null,
        row_version: 1,
        created_at: ts,
        updated_at: ts,
      };
      appeals.set(rec.id, rec);
      return { rows: [{ ...rec }], rowCount: 1 };
    }
    if (/SELECT id, status, row_version FROM atithi_product_v1\.worker_appeals\s+WHERE tenant_id = \$1 AND id = \$2 FOR UPDATE/i.test(s)) {
      const rec = appeals.get(String(values[1]).toLowerCase());
      if (!rec || rec.tenant_id !== String(values[0]).toLowerCase()) return { rows: [], rowCount: 0 };
      return { rows: [{ id: rec.id, status: rec.status, row_version: rec.row_version }], rowCount: 1 };
    }
    if (/UPDATE atithi_product_v1\.worker_appeals\s+SET status = 'UNDER_REVIEW'/i.test(s)) {
      const [tid, id, expVer] = [String(values[0]).toLowerCase(), String(values[1]).toLowerCase(), Number(values[2])];
      const rec = appeals.get(id);
      if (!rec || rec.tenant_id !== tid || rec.row_version !== expVer) return { rows: [], rowCount: 0 };
      rec.status = 'UNDER_REVIEW';
      rec.row_version += 1;
      rec.updated_at = nextIso();
      return { rows: [{ ...rec }], rowCount: 1 };
    }
    if (/UPDATE atithi_product_v1\.worker_appeals\s+SET status = \$3/i.test(s)) {
      const [tid, id, status, note, expVer] = [
        String(values[0]).toLowerCase(),
        String(values[1]).toLowerCase(),
        String(values[2]),
        String(values[3]),
        Number(values[4]),
      ];
      const rec = appeals.get(id);
      if (!rec || rec.tenant_id !== tid || rec.row_version !== expVer) return { rows: [], rowCount: 0 };
      rec.status = status;
      rec.resolution_note = note;
      rec.row_version += 1;
      rec.updated_at = nextIso();
      return { rows: [{ ...rec }], rowCount: 1 };
    }

    // DPDP consents & requests
    if (/FROM atithi_product_v1\.dpdp_consents/i.test(s)) {
      const tid = String(values[0]).toLowerCase();
      const uid = values[1] ? String(values[1]).toLowerCase() : null;
      const rows = dpdpConsents.filter((c) => c.tenant_id === tid && (!uid || c.user_id === uid));
      return { rows, rowCount: rows.length };
    }
    if (/INSERT INTO atithi_product_v1\.dpdp_consents/i.test(s)) {
      const [tid, id, uid, purpose, granted, reqType, locale, policyVer] = values as [
        string,
        string,
        string,
        string,
        boolean,
        string,
        string,
        string,
      ];
      const rec: DpdpConsentRec = {
        id: id.toLowerCase(),
        tenant_id: tid.toLowerCase(),
        user_id: uid.toLowerCase(),
        purpose,
        granted,
        request_type: reqType,
        locale,
        policy_version: policyVer,
        created_at: nextIso(),
      };
      dpdpConsents.push(rec);
      return { rows: [{ ...rec }], rowCount: 1 };
    }
    if (/FROM atithi_product_v1\.dpdp_requests\s+WHERE tenant_id = \$1\s+AND /i.test(s) && !/FOR UPDATE/i.test(s)) {
      const tid = String(values[0]).toLowerCase();
      const uid = /requester_user_id = \$2/i.test(s) ? String(values[1]).toLowerCase() : null;
      const list = [...dpdpRequests.values()]
        .filter((r) => r.tenant_id === tid && (!uid || r.requester_user_id === uid))
        .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id))
        .map((r) => ({ ...r, created_at_cursor: r.created_at }));
      return { rows: list, rowCount: list.length };
    }
    if (/INSERT INTO atithi_product_v1\.dpdp_requests/i.test(s)) {
      const [id, tid, uid, kind, hold, ret, reason] = values as [
        string,
        string,
        string,
        string,
        boolean,
        string | null,
        string,
      ];
      const ts = nextIso();
      const rec: DpdpReqRec = {
        id: id.toLowerCase(),
        tenant_id: tid.toLowerCase(),
        requester_user_id: uid.toLowerCase(),
        request_kind: kind,
        status: 'REQUESTED',
        legal_hold: Boolean(hold),
        statutory_retention_until_text: ret,
        reason_note: reason,
        row_version: 1,
        created_at: ts,
        updated_at: ts,
      };
      dpdpRequests.set(rec.id, rec);
      return { rows: [{ ...rec }], rowCount: 1 };
    }
    if (/INSERT INTO atithi_product_v1\.dpdp_request_outcomes/i.test(s)) {
      const [id, tid, reqId, actorId, outcomeStatus, summary] = values as [string, string, string, string, string, string];
      dpdpOutcomes.push({
        id: id.toLowerCase(),
        tenant_id: tid.toLowerCase(),
        request_id: reqId.toLowerCase(),
        actor_user_id: actorId.toLowerCase(),
        outcome_status: outcomeStatus,
        summary,
      });
      return { rows: [], rowCount: 1 };
    }
    if (/FROM atithi_product_v1\.dpdp_requests\s+WHERE tenant_id = \$1 AND id = \$2 FOR UPDATE/i.test(s)) {
      const rec = dpdpRequests.get(String(values[1]).toLowerCase());
      if (!rec || rec.tenant_id !== String(values[0]).toLowerCase()) return { rows: [], rowCount: 0 };
      return { rows: [{ ...rec }], rowCount: 1 };
    }
    if (/UPDATE atithi_product_v1\.dpdp_requests/i.test(s)) {
      const [tid, id, status, hold, ret, expVer] = [
        String(values[0]).toLowerCase(),
        String(values[1]).toLowerCase(),
        String(values[2]),
        Boolean(values[3]),
        values[4] ? String(values[4]) : null,
        Number(values[5]),
      ];
      const rec = dpdpRequests.get(id);
      if (!rec || rec.tenant_id !== tid || rec.row_version !== expVer) return { rows: [], rowCount: 0 };
      rec.status = status;
      rec.legal_hold = hold;
      rec.statutory_retention_until_text = ret;
      rec.row_version += 1;
      rec.updated_at = nextIso();
      return { rows: [{ ...rec }], rowCount: 1 };
    }

    return { rows: [], rowCount: 0 };
  };

  const pool = {
    query: (sql: string, values?: unknown[]) => runSql(sql, values ?? []),
    connect: async () => ({
      query: (sql: string, values?: unknown[]) => runSql(sql, values ?? []),
      release: () => undefined,
    }),
    end: async () => undefined,
  } as unknown as QueryablePool;

  return {
    pool,
    role,
    incidents,
    sosEvents,
    appeals,
    dpdpConsents,
    dpdpRequests,
    dpdpOutcomes,
    safetyEvents,
  };
}

async function httpRequest(
  baseUrl: string,
  path: string,
  opts: {
    method?: string;
    token?: string;
    cookie?: string;
    csrf?: string;
    origin?: string;
    stepUpToken?: string;
    body?: unknown;
    rawBody?: string;
    agent?: http.Agent;
  } = {}
): Promise<{ status: number; json: Record<string, unknown>; text: string; headers: http.IncomingHttpHeaders }> {
  const url = new URL(path, baseUrl);
  const bodyStr =
    opts.rawBody !== undefined
      ? opts.rawBody
      : opts.body !== undefined
        ? JSON.stringify(opts.body)
        : undefined;
  const headers: Record<string, string> = {};
  if (bodyStr !== undefined) {
    headers['Content-Type'] = 'application/json';
    headers['Content-Length'] = String(Buffer.byteLength(bodyStr, 'utf8'));
  }
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts.cookie) headers.Cookie = opts.cookie;
  if (opts.csrf) headers['X-CSRF-Token'] = opts.csrf;
  if (opts.origin) headers.Origin = opts.origin;
  if (opts.stepUpToken) headers['X-MFA-Step-Up'] = opts.stepUpToken;

  return await new Promise((resolve, reject) => {
    const req = http.request(
      url,
      {
        method: opts.method ?? 'GET',
        headers,
        agent: opts.agent,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json: Record<string, unknown> = {};
          try {
            json = JSON.parse(text) as Record<string, unknown>;
          } catch {
            // non-JSON
          }
          resolve({ status: res.statusCode ?? 0, json, text, headers: res.headers });
        });
      }
    );
    req.on('error', reject);
    if (bodyStr !== undefined) req.write(bodyStr);
    req.end();
  });
}

async function seedTokens(repo: ReturnType<typeof createInMemoryProductRepository>, nowMs: number) {
  const nowSec = Math.floor(nowMs / 1000);
  const mint = async (userId: string, tenantId: string, role: ProductRole) => {
    const jti = crypto.randomUUID();
    const token = signProductSessionToken(
      {
        sub: userId,
        tenantId,
        role,
        jti,
        exp: nowSec + 3600,
        iat: nowSec,
        aud: PRODUCT_TOKEN_AUDIENCE,
        typ: PRODUCT_TOKEN_TYPE,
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
      createdAt: new Date(nowMs).toISOString(),
    });
    return { token, tokenHash: hashToken(token) };
  };

  return {
    admin1: await mint(ADMIN_A1, TENANT_A, 'ADMIN'),
    admin2: await mint(ADMIN_A2, TENANT_A, 'ADMIN'),
    buyer1: await mint(BUYER_A1, TENANT_A, 'BUYER'),
    buyer2: await mint(BUYER_A2, TENANT_A, 'BUYER'),
    agency1: await mint(AGENCY_A1, TENANT_A, 'AGENCY'),
    agency2: await mint(AGENCY_A2, TENANT_A, 'AGENCY'),
    worker1: await mint(WORKER_A1, TENANT_A, 'WORKER'),
    worker2: await mint(WORKER_A2, TENANT_A, 'WORKER'),
    worker3: await mint(WORKER_A3, TENANT_A, 'WORKER'),
    buyerB: await mint(BUYER_B1, TENANT_B, 'BUYER'),
  };
}

// ---------------------------------------------------------------------------
// 1. Pure Unit Checks: M3 k>=5 Banding & NFKC PII/GPS Guard
// ---------------------------------------------------------------------------
test('pure helpers: M3 k>=5 zone density bands and NFKC PII/GPS sanitization', () => {
  assert.equal(SAFETY_STEP_UP_TTL_SEC, 300);

  assert.deepEqual(summarizeSafetyZoneBand(null), { band: 'UNKNOWN', suppressed: true });
  assert.deepEqual(summarizeSafetyZoneBand(-1), { band: 'UNKNOWN', suppressed: true });
  assert.deepEqual(summarizeSafetyZoneBand(0), { band: '<5', suppressed: true });
  assert.deepEqual(summarizeSafetyZoneBand(4), { band: '<5', suppressed: true });
  assert.deepEqual(summarizeSafetyZoneBand(5), { band: '5-9', suppressed: false });
  assert.deepEqual(summarizeSafetyZoneBand(12), { band: '10-14', suppressed: false });
  assert.deepEqual(summarizeSafetyZoneBand(22), { band: '15+', suppressed: false });

  // Raw PII and exact GPS (including Telugu/Devanagari digits & Unicode minus) rejected
  const blockedSamples = [
    'Call 9876543210 at pantry gate',
    'Aadhaar 1234 5678 9012 attached',
    'Contact steward@hotel.example for check-in',
    'Coords 17.6868, 83.2185 near harbor',
    'Coords ౧౭.౬౮౬౮, ౮౩.౨౧౮౫ leaked',
    'Coords १७.६८६८, \u221283.2185 leaked',
    'Contains C1 control \u0085 char',
  ];
  for (const sample of blockedSamples) {
    const r = validateSafeSafetyText(sample, 3, 300);
    assert.equal(r.ok, false, `Expected rejection for: ${sample}`);
  }

  // Safe operational & Indic copy accepted
  const benignEn = validateSafeSafetyText('Wet floor near banquet service corridor', 3, 300);
  assert.equal(benignEn.ok, true);
  const benignTe = validateSafeSafetyText('విశాఖపట్నం బ్యాంక్వెట్ గేటు వద్ద సహాయం అవసరం', 3, 300);
  assert.equal(benignTe.ok, true);
});

// ---------------------------------------------------------------------------
// 2. End-to-End HTTP Safety, SOS, Appeals, DPDP, Wave D Ownership & 413 Drain
// ---------------------------------------------------------------------------
test('safetySosApi HTTP: auth, role visibility, immediate SOS ack, Maker!=Checker MFA step-up, DPDP & 413 drain', async () => {
  const prevAllowed = process.env.ALLOWED_ORIGINS;
  process.env.ALLOWED_ORIGINS = 'https://app.atithiops.demo';

  let nowMs = Date.now();
  const mock = createMockSafetyPool();
  const pwHash = hashPassword('SafetyPass#2026!');
  const seedUsers: DevSeedUserSpec[] = [
    { id: ADMIN_A1, tenantId: TENANT_A, email: 'safety-admin1@t.local', role: 'ADMIN', displayName: 'Safety Admin 1', propertyId: null, passwordHash: pwHash },
    { id: ADMIN_A2, tenantId: TENANT_A, email: 'safety-admin2@t.local', role: 'ADMIN', displayName: 'Safety Admin 2', propertyId: null, passwordHash: pwHash },
    { id: BUYER_A1, tenantId: TENANT_A, email: 'safety-buyer1@t.local', role: 'BUYER', displayName: 'Safety Buyer 1', propertyId: PROP_A1, passwordHash: pwHash },
    { id: BUYER_A2, tenantId: TENANT_A, email: 'safety-buyer2@t.local', role: 'BUYER', displayName: 'Safety Buyer 2', propertyId: PROP_A2, passwordHash: pwHash },
    { id: AGENCY_A1, tenantId: TENANT_A, email: 'safety-ag1@t.local', role: 'AGENCY', displayName: 'Safety Agency 1', propertyId: null, passwordHash: pwHash },
    { id: AGENCY_A2, tenantId: TENANT_A, email: 'safety-ag2@t.local', role: 'AGENCY', displayName: 'Safety Agency 2', propertyId: null, passwordHash: pwHash },
    { id: WORKER_A1, tenantId: TENANT_A, email: 'safety-w1@t.local', role: 'WORKER', displayName: 'Safety Worker 1', propertyId: null, passwordHash: pwHash },
    { id: WORKER_A2, tenantId: TENANT_A, email: 'safety-w2@t.local', role: 'WORKER', displayName: 'Safety Worker 2', propertyId: null, passwordHash: pwHash },
    { id: WORKER_A3, tenantId: TENANT_A, email: 'safety-w3@t.local', role: 'WORKER', displayName: 'Safety Worker 3', propertyId: null, passwordHash: pwHash },
    { id: BUYER_B1, tenantId: TENANT_B, email: 'safety-buyerb@t.local', role: 'BUYER', displayName: 'Safety Buyer B', propertyId: PROP_B1, passwordHash: pwHash },
  ];
  const repo = createInMemoryProductRepository({ seedUsers });
  const tokens = await seedTokens(repo, nowMs);
  const mfaService = createInMemoryAdminMfaService({
    keyMaterial: resolveAdminMfaKeyMaterial({ encKey: TEST_ADMIN_MFA_ENC_KEY, nodeEnv: 'test' }),
  });

  const enroll = await mfaService.beginEnrollment({
    tenantId: TENANT_A,
    userId: ADMIN_A2,
    issuer: 'AtithiOps',
    accountLabel: 'safety-admin2@t.local',
    nowMs,
  });
  const admin2Seed = base32Decode(enroll.secretBase32);
  await mfaService.confirmEnrollment({
    tenantId: TENANT_A,
    userId: ADMIN_A2,
    enrollmentToken: enroll.enrollmentToken,
    code: generateTotpCode(admin2Seed, nowMs),
    sessionDigest: tokens.admin2.tokenHash,
    sessionExpiresAt: new Date(nowMs + 3600_000).toISOString(),
    nowMs,
  });

  clearSafetyRestrictedDbRoleCacheForPool(mock.pool);
  clearWaveDRestrictedDbRoleCacheForPool(mock.pool);

  const server = createAtithiOpsServer({
    pgPool: mock.pool,
    productRepository: repo,
    productSessionSecret: TEST_PRODUCT_SECRET,
    sessionSecret: TEST_SESSION_SECRET,
    adminMfaService: mfaService,
    enforceAdminMfaStepUp: true,
    nodeEnv: 'test',
    nowMs: () => nowMs,
    logLevel: 'silent',
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    // 1. Fail-closed unauthenticated & unsafe DB role
    const unauth = await httpRequest(baseUrl, '/api/v1/safety/summary');
    assert.equal(unauth.status, 401);

    mock.role.rolsuper = true;
    clearSafetyRestrictedDbRoleCacheForPool(mock.pool);
    const unsafeDb = await httpRequest(baseUrl, '/api/v1/safety/summary', {
      token: tokens.admin1.token,
    });
    assert.equal(unsafeDb.status, 503);
    assert.equal(unsafeDb.json.code, 'DB_ROLE_UNSAFE');
    mock.role.rolsuper = false;
    clearSafetyRestrictedDbRoleCacheForPool(mock.pool);

    // 2. Booking ownership enforced across /api/v1/safety/* AND /api/v1/trust/* (Wave D P2 fix)
    const missingBookingInc = await httpRequest(baseUrl, '/api/v1/safety/incidents', {
      method: 'POST',
      token: tokens.worker1.token,
      body: {
        bookingId: crypto.randomUUID(),
        refMasked: 'INC-1111AA',
        category: 'INJURY',
        summary: 'Missing booking must return 404',
        idempotencyKey: 'inc-missing-bk-1',
      },
    });
    assert.equal(missingBookingInc.status, 404);
    assert.equal(missingBookingInc.json.code, 'BOOKING_NOT_FOUND');

    const unownedSafetySos = await httpRequest(baseUrl, '/api/v1/safety/sos', {
      method: 'POST',
      token: tokens.worker1.token,
      body: {
        bookingId: BOOKING_A2,
        coarseZone: 'Vizag Harbor Zone 1',
        idempotencyKey: 'sos-unowned-safety-1',
      },
    });
    assert.equal(unownedSafetySos.status, 403);

    const unownedTrustInc = await httpRequest(baseUrl, '/api/v1/trust/incidents', {
      method: 'POST',
      token: tokens.worker1.token,
      body: {
        bookingId: BOOKING_A2,
        refMasked: 'INC-2222BB',
        category: 'INJURY',
        summary: 'Unauthorized booking incident via Wave D blocked',
        idempotencyKey: 'trust-inc-unowned-1',
      },
    });
    assert.equal(unownedTrustInc.status, 403);

    const unownedTrustSos = await httpRequest(baseUrl, '/api/v1/trust/sos', {
      method: 'POST',
      token: tokens.worker1.token,
      body: {
        bookingId: BOOKING_A2,
        coarseZone: 'Vizag Port Zone',
        idempotencyKey: 'trust-sos-unowned-1',
      },
    });
    assert.equal(unownedTrustSos.status, 403);

    // P1-04: RELEASED worker_shift_assignment does NOT grant booking access on either router
    const releasedSafetyInc = await httpRequest(baseUrl, '/api/v1/safety/incidents', {
      method: 'POST',
      token: tokens.worker1.token,
      body: {
        bookingId: BOOKING_A3,
        refMasked: 'INC-3333CC',
        category: 'INJURY',
        summary: 'RELEASED booking assignment must be blocked',
        idempotencyKey: 'inc-released-bk-1',
      },
    });
    assert.equal(releasedSafetyInc.status, 403);

    const releasedTrustInc = await httpRequest(baseUrl, '/api/v1/trust/incidents', {
      method: 'POST',
      token: tokens.worker1.token,
      body: {
        bookingId: BOOKING_A3,
        refMasked: 'INC-3334CC',
        category: 'INJURY',
        summary: 'RELEASED booking assignment blocked on Wave D',
        idempotencyKey: 'trust-inc-released-1',
      },
    });
    assert.equal(releasedTrustInc.status, 403);

    // 3. WORKER_A1 reports an incident and triggers an SOS on owned BOOKING_A1
    const incCreate = await httpRequest(baseUrl, '/api/v1/safety/incidents', {
      method: 'POST',
      token: tokens.worker1.token,
      body: {
        bookingId: BOOKING_A1,
        refMasked: 'INC-1A2B3C',
        category: 'INJURY',
        summary: 'Slippery ramp near banquet kitchen exit',
        idempotencyKey: 'safety-inc-1',
      },
    });
    assert.equal(incCreate.status, 201, incCreate.text);
    const incObj = incCreate.json.incident as { id: string; status: string; rowVersion: number };
    assert.equal(incObj.status, 'OPEN');
    assert.equal(incObj.rowVersion, 1);

    // Replay returns 200 replayed:true; cross-user key reuse returns 409 IDEMPOTENCY_CONFLICT
    const incReplay = await httpRequest(baseUrl, '/api/v1/safety/incidents', {
      method: 'POST',
      token: tokens.worker1.token,
      body: {
        bookingId: BOOKING_A1,
        refMasked: 'INC-1A2B3C',
        category: 'INJURY',
        summary: 'Slippery ramp near banquet kitchen exit',
        idempotencyKey: 'safety-inc-1',
      },
    });
    assert.equal(incReplay.status, 200);
    assert.equal(incReplay.json.replayed, true);

    const incConflict = await httpRequest(baseUrl, '/api/v1/safety/incidents', {
      method: 'POST',
      token: tokens.worker2.token,
      body: {
        bookingId: BOOKING_A2,
        refMasked: 'INC-9A8B7C',
        category: 'OTHER',
        summary: 'Cross-user key collision check',
        idempotencyKey: 'safety-inc-1',
      },
    });
    assert.equal(incConflict.status, 409);
    assert.equal(incConflict.json.code, 'IDEMPOTENCY_CONFLICT');

    const sosCreate = await httpRequest(baseUrl, '/api/v1/safety/sos', {
      method: 'POST',
      token: tokens.worker1.token,
      body: {
        bookingId: BOOKING_A1,
        coarseZone: 'Vizag Harbor Zone 2',
        idempotencyKey: 'safety-sos-1',
      },
    });
    assert.equal(sosCreate.status, 201);
    const sosObj = sosCreate.json.sos as { id: string; acknowledged: boolean };
    assert.equal(sosObj.acknowledged, false);

    // Rival agency's worker (WORKER_A3 under AGENCY_A2) also reports incident + SOS on SAME booking (BOOKING_A1)
    const incW3Create = await httpRequest(baseUrl, '/api/v1/safety/incidents', {
      method: 'POST',
      token: tokens.worker3.token,
      body: {
        bookingId: BOOKING_A1,
        refMasked: 'INC-3A4B5C',
        category: 'OTHER',
        summary: 'Rival agency worker hazard report on shared venue booking',
        idempotencyKey: 'safety-inc-w3',
      },
    });
    assert.equal(incW3Create.status, 201, incW3Create.text);
    const incW3Obj = incW3Create.json.incident as { id: string };

    const sosW3Create = await httpRequest(baseUrl, '/api/v1/safety/sos', {
      method: 'POST',
      token: tokens.worker3.token,
      body: {
        bookingId: BOOKING_A1,
        coarseZone: 'Vizag Harbor Zone 2',
        idempotencyKey: 'safety-sos-w3',
      },
    });
    assert.equal(sosW3Create.status, 201, sosW3Create.text);
    const sosW3Obj = sosW3Create.json.sos as { id: string };

    // 4. 4-role visibility + M3 k>=5 role-scoped band-only summary (ADMIN full + UNKNOWN, BUYER own, AGENCY own workers)
    const adminSummary = await httpRequest(baseUrl, '/api/v1/safety/summary', { token: tokens.admin1.token });
    assert.equal(adminSummary.status, 200);
    const aSum = adminSummary.json.summary as {
      zoneSupplyBands: Array<{ zoneCode: string; band: string; suppressed: boolean }>;
    };
    assert.deepEqual(
      aSum.zoneSupplyBands.map((z) => [z.zoneCode, z.band, z.suppressed]),
      [
        ['HYD-BANJARA-HILLS', '15+', false],
        ['VIZAG-BEACH-CORRIDOR', '<5', true],
        ['VIZAG-PORT-ZONE', '5-9', false],
        ['VIZAG-ZERO-ZONE', 'UNKNOWN', true],
      ]
    );

    const buyerSummary = await httpRequest(baseUrl, '/api/v1/safety/summary', { token: tokens.buyer1.token });
    assert.equal(buyerSummary.status, 200);
    const bSum = buyerSummary.json.summary as {
      exactGpsExposed: boolean;
      rawPiiExposed: boolean;
      zeroWorkerFee: boolean;
      minK: number;
      openIncidents: number | null;
      cohortBands: { openIncidents: { band: string; suppressed: boolean } };
      zoneSupplyBands: Array<{ zoneCode: string; band: string; suppressed: boolean }>;
    };
    assert.equal(bSum.exactGpsExposed, false);
    assert.equal(bSum.rawPiiExposed, false);
    assert.equal(bSum.zeroWorkerFee, true);
    assert.equal(bSum.minK, 5);
    assert.equal(bSum.openIncidents, null);
    assert.deepEqual(bSum.cohortBands.openIncidents, { band: '<5', suppressed: true });
    assert.deepEqual(
      bSum.zoneSupplyBands.map((z) => [z.zoneCode, z.band, z.suppressed]),
      [
        ['HYD-BANJARA-HILLS', '15+', false],
        ['VIZAG-BEACH-CORRIDOR', '<5', true],
      ]
    );

    const buyer2List = await httpRequest(baseUrl, '/api/v1/safety/incidents', { token: tokens.buyer2.token });
    assert.equal(buyer2List.status, 200);
    assert.equal((buyer2List.json.items as unknown[]).length, 0);

    const buyer1List = await httpRequest(baseUrl, '/api/v1/safety/incidents', { token: tokens.buyer1.token });
    assert.equal((buyer1List.json.items as Array<Record<string, unknown>>)[0].reporterUserId, null);

    // P1-03: AGENCY_A1 sees ONLY WORKER_A1 (not WORKER_A3 under AGENCY_A2 on SAME BOOKING_A1), and vice versa
    const agency1Summary = await httpRequest(baseUrl, '/api/v1/safety/summary', { token: tokens.agency1.token });
    assert.equal(agency1Summary.status, 200);
    const ag1Sum = agency1Summary.json.summary as {
      openIncidents: number | null;
      totalSos: number | null;
      cohortBands: {
        openIncidents: { band: string; suppressed: boolean };
        totalSos: { band: string; suppressed: boolean };
      };
      zoneSupplyBands: Array<{ zoneCode: string; band: string; suppressed: boolean }>;
    };
    assert.equal(ag1Sum.openIncidents, null);
    assert.equal(ag1Sum.totalSos, null);
    assert.deepEqual(ag1Sum.cohortBands.openIncidents, { band: '<5', suppressed: true });
    assert.deepEqual(ag1Sum.cohortBands.totalSos, { band: '<5', suppressed: true });
    assert.deepEqual(
      ag1Sum.zoneSupplyBands.map((z) => [z.zoneCode, z.band, z.suppressed]),
      [
        ['HYD-BANJARA-HILLS', '15+', false],
        ['VIZAG-BEACH-CORRIDOR', '<5', true],
      ]
    );

    const agency2Inc = await httpRequest(baseUrl, '/api/v1/safety/incidents', { token: tokens.agency2.token });
    const ag2IncItems = agency2Inc.json.items as Array<{ id: string }>;
    assert.equal(ag2IncItems.length, 1);
    assert.equal(ag2IncItems[0].id, incW3Obj.id);

    const agency2Sos = await httpRequest(baseUrl, '/api/v1/safety/sos', { token: tokens.agency2.token });
    const ag2SosItems = agency2Sos.json.items as Array<{ id: string }>;
    assert.equal(ag2SosItems.length, 1);
    assert.equal(ag2SosItems[0].id, sosW3Obj.id);

    const agency1Sos = await httpRequest(baseUrl, '/api/v1/safety/sos', { token: tokens.agency1.token });
    const ag1SosItems = agency1Sos.json.items as Array<Record<string, unknown>>;
    assert.equal(ag1SosItems.length, 1);
    assert.equal(ag1SosItems[0].id, sosObj.id);
    assert.equal(ag1SosItems[0].workerUserId, null);

    const workerSummary = await httpRequest(baseUrl, '/api/v1/safety/summary', { token: tokens.worker1.token });
    assert.equal(workerSummary.status, 200);
    assert.equal((workerSummary.json.summary as { poshAcknowledged: boolean }).poshAcknowledged, true);
    assert.equal((workerSummary.json.summary as { zoneSupplyBands: unknown[] }).zoneSupplyBands.length, 0);

    // 5. Immediate SOS acknowledgement NEVER waits for MFA, blocks WORKER, unauthorized BUYER, and rival AGENCY on same booking
    const workerAckDenied = await httpRequest(baseUrl, `/api/v1/safety/sos/${sosObj.id}/ack`, {
      method: 'POST',
      token: tokens.worker1.token,
      body: { reason: 'Worker cannot ack own SOS' },
    });
    assert.equal(workerAckDenied.status, 403);

    const buyer2AckDenied = await httpRequest(baseUrl, `/api/v1/safety/sos/${sosObj.id}/ack`, {
      method: 'POST',
      token: tokens.buyer2.token,
      body: { reason: 'Other venue buyer cannot ack' },
    });
    assert.equal(buyer2AckDenied.status, 403);

    const rivalAgencyAckDenied = await httpRequest(baseUrl, `/api/v1/safety/sos/${sosObj.id}/ack`, {
      method: 'POST',
      token: tokens.agency2.token,
      body: { reason: 'Rival agency on same booking cannot ack other agency worker SOS' },
    });
    assert.equal(rivalAgencyAckDenied.status, 403);

    const sosBeforeAck = { ...mock.sosEvents.get(sosObj.id)! };
    const agency1AckOk = await httpRequest(baseUrl, `/api/v1/safety/sos/${sosObj.id}/ack`, {
      method: 'POST',
      token: tokens.agency1.token,
      body: { reason: 'Assigned agency supervisor verified worker on floor' },
    });
    assert.equal(agency1AckOk.status, 200, agency1AckOk.text);
    assert.equal(agency1AckOk.json.acknowledged, true);
    assert.equal(agency1AckOk.json.mfaRequired, false);

    const buyerAckOk = await httpRequest(baseUrl, `/api/v1/safety/sos/${sosObj.id}/ack`, {
      method: 'POST',
      token: tokens.buyer1.token,
      body: { reason: 'Floor duty manager dispatched security escort to ramp' },
    });
    assert.equal(buyerAckOk.status, 200, buyerAckOk.text);
    assert.equal(buyerAckOk.json.acknowledged, true);
    assert.equal(buyerAckOk.json.mfaRequired, false);
    // sos_events row was NEVER mutated
    assert.deepEqual(mock.sosEvents.get(sosObj.id), sosBeforeAck);

    const adminAckNoMfa = await httpRequest(baseUrl, `/api/v1/safety/sos/${sosObj.id}/ack`, {
      method: 'POST',
      token: tokens.admin1.token,
      body: { reason: 'Ops command confirmed on-site response active' },
    });
    assert.equal(adminAckNoMfa.status, 200);
    assert.equal(adminAckNoMfa.json.mfaRequired, false);

    // 6. Incidents Maker!=Checker + row_version CAS + 5-min MFA step-up
    const propIncRes = await httpRequest(baseUrl, `/api/v1/safety/incidents/${incObj.id}/propose`, {
      method: 'POST',
      token: tokens.admin1.token,
      body: {
        expectedRowVersion: 1,
        reason: 'Maintenance logged hazard mat installation at ramp',
      },
    });
    assert.equal(propIncRes.status, 200, propIncRes.text);
    const incPropId = String(propIncRes.json.proposalEventId);
    assert.equal((propIncRes.json.incident as { status: string; rowVersion: number }).rowVersion, 2);

    const incDecidePath = `/api/v1/safety/incidents/${incObj.id}/decide`;
    const incDecideBody = {
      decision: 'CLOSED',
      expectedRowVersion: 2,
      proposalEventId: incPropId,
      reason: 'Second admin verified ramp mat and closed safety case',
    };

    // Maker self-approval blocked
    const selfDecide = await httpRequest(baseUrl, incDecidePath, {
      method: 'POST',
      token: tokens.admin1.token,
      body: incDecideBody,
    });
    assert.equal(selfDecide.status, 403);
    assert.equal(selfDecide.json.code, 'SELF_APPROVAL_FORBIDDEN');

    // Missing MFA blocked
    const missingMfa = await httpRequest(baseUrl, incDecidePath, {
      method: 'POST',
      token: tokens.admin2.token,
      body: incDecideBody,
    });
    assert.equal(missingMfa.status, 403);
    assert.equal(missingMfa.json.code, 'MFA_STEP_UP_REQUIRED');

    // Issue valid step-up token for ADMIN2
    const incStepUp = await mfaService.issueActionStepUp({
      tenantId: TENANT_A,
      userId: ADMIN_A2,
      sessionDigest: tokens.admin2.tokenHash,
      intentDigest: buildStepUpIntentDigest({
        tenantId: TENANT_A,
        userId: ADMIN_A2,
        action: SAFETY_STEP_UP_ACTION,
        method: 'POST',
        path: incDecidePath,
        targetId: incObj.id,
        body: incDecideBody,
      }),
      nowMs,
    });

    // Tampered body -> STEP_UP_INTENT_MISMATCH
    const tamperedMfa = await httpRequest(baseUrl, incDecidePath, {
      method: 'POST',
      token: tokens.admin2.token,
      stepUpToken: incStepUp.stepUpToken,
      body: { ...incDecideBody, reason: 'Tampered reason bypass attempt' },
    });
    assert.equal(tamperedMfa.status, 403);
    assert.equal(tamperedMfa.json.code, 'STEP_UP_INTENT_MISMATCH');

    // Stale row version -> 409 VERSION_CONFLICT without consuming valid token
    const staleIncVer = await httpRequest(baseUrl, incDecidePath, {
      method: 'POST',
      token: tokens.admin2.token,
      stepUpToken: incStepUp.stepUpToken,
      body: { ...incDecideBody, expectedRowVersion: 1 },
    });
    assert.equal(staleIncVer.status, 409);
    assert.equal(staleIncVer.json.code, 'VERSION_CONFLICT');

    // Valid step-up -> 200 CLOSED
    const incClosedOk = await httpRequest(baseUrl, incDecidePath, {
      method: 'POST',
      token: tokens.admin2.token,
      stepUpToken: incStepUp.stepUpToken,
      body: incDecideBody,
    });
    assert.equal(incClosedOk.status, 200, incClosedOk.text);
    assert.ok(incClosedOk.json.mfaGrantId);
    assert.equal((incClosedOk.json.incident as { status: string; rowVersion: number }).status, 'CLOSED');
    assert.equal((incClosedOk.json.incident as { status: string; rowVersion: number }).rowVersion, 3);

    // P1-05: Superseded proposal CANNOT bypass Maker!=Checker using older proposalEventId
    const w3Prop1 = await httpRequest(baseUrl, `/api/v1/safety/incidents/${incW3Obj.id}/propose`, {
      method: 'POST',
      token: tokens.admin1.token,
      body: { expectedRowVersion: 1, reason: 'Admin 1 first incident closure proposal' },
    });
    assert.equal(w3Prop1.status, 200);
    const w3Prop1Id = String(w3Prop1.json.proposalEventId);

    const w3Prop2 = await httpRequest(baseUrl, `/api/v1/safety/incidents/${incW3Obj.id}/propose`, {
      method: 'POST',
      token: tokens.admin2.token,
      body: { expectedRowVersion: 2, reason: 'Admin 2 superseding closure proposal' },
    });
    assert.equal(w3Prop2.status, 200);

    const supersededTry = await httpRequest(baseUrl, `/api/v1/safety/incidents/${incW3Obj.id}/decide`, {
      method: 'POST',
      token: tokens.admin2.token,
      body: {
        decision: 'CLOSED',
        expectedRowVersion: 3,
        proposalEventId: w3Prop1Id,
        reason: 'Attempting to decide superseded first proposal by same admin',
      },
    });
    assert.equal(supersededTry.status, 409);
    assert.equal(supersededTry.json.code, 'PROPOSAL_SUPERSEDED');

    // 7. Worker Appeals: WORKER submits, ADMIN1 proposes, ADMIN2 checks expiry + replay + valid step-up
    const appealCreate = await httpRequest(baseUrl, '/api/v1/safety/appeals', {
      method: 'POST',
      token: tokens.worker1.token,
      body: {
        bookingId: BOOKING_A1,
        appealKind: 'PUNCTUALITY',
        reason: 'Banquet gate entry queue delayed QR scan by 6 minutes',
      },
    });
    assert.equal(appealCreate.status, 201, appealCreate.text);
    const apObj = appealCreate.json.appeal as { id: string; status: string; rowVersion: number };

    const apProp = await httpRequest(baseUrl, `/api/v1/safety/appeals/${apObj.id}/propose`, {
      method: 'POST',
      token: tokens.admin1.token,
      body: { expectedRowVersion: 1, reason: 'Gate queue telemetry confirms worker arrived on time' },
    });
    assert.equal(apProp.status, 200);
    const apPropId = String(apProp.json.proposalEventId);

    const apDecidePath = `/api/v1/safety/appeals/${apObj.id}/decide`;
    const apDecideBody = {
      decision: 'UPHELD',
      expectedRowVersion: 2,
      proposalEventId: apPropId,
      reason: 'Second admin upheld punctuality fairness appeal',
    };
    const apIntentDigest = buildStepUpIntentDigest({
      tenantId: TENANT_A,
      userId: ADMIN_A2,
      action: SAFETY_STEP_UP_ACTION,
      method: 'POST',
      path: apDecidePath,
      targetId: apObj.id,
      body: apDecideBody,
    });

    // Expired > 300s step-up rejected
    const expiredStepUp = await mfaService.issueActionStepUp({
      tenantId: TENANT_A,
      userId: ADMIN_A2,
      sessionDigest: tokens.admin2.tokenHash,
      intentDigest: apIntentDigest,
      nowMs,
    });
    nowMs += 305_000;
    const expiredRes = await httpRequest(baseUrl, apDecidePath, {
      method: 'POST',
      token: tokens.admin2.token,
      stepUpToken: expiredStepUp.stepUpToken,
      body: apDecideBody,
    });
    assert.equal(expiredRes.status, 403);
    assert.equal(expiredRes.json.code, 'STEP_UP_EXPIRED');

    // Fresh token consumed cleanly + single-use replay rejected
    const freshApStepUp = await mfaService.issueActionStepUp({
      tenantId: TENANT_A,
      userId: ADMIN_A2,
      sessionDigest: tokens.admin2.tokenHash,
      intentDigest: apIntentDigest,
      nowMs,
    });
    // P1-05: Tampered decision bound to MFA step-up intent -> 403 STEP_UP_INTENT_MISMATCH
    const tamperedAppealDecision = await httpRequest(baseUrl, apDecidePath, {
      method: 'POST',
      token: tokens.admin2.token,
      stepUpToken: freshApStepUp.stepUpToken,
      body: { ...apDecideBody, decision: 'DISMISSED' },
    });
    assert.equal(tamperedAppealDecision.status, 403);
    assert.equal(tamperedAppealDecision.json.code, 'STEP_UP_INTENT_MISMATCH');

    const apOk = await httpRequest(baseUrl, apDecidePath, {
      method: 'POST',
      token: tokens.admin2.token,
      stepUpToken: freshApStepUp.stepUpToken,
      body: apDecideBody,
    });
    assert.equal(apOk.status, 200);
    assert.equal((apOk.json.appeal as { status: string }).status, 'UPHELD');

    // Force status back to UNDER_REVIEW in mock just to assert single-use token replay denial
    mock.appeals.get(apObj.id)!.status = 'UNDER_REVIEW';
    mock.appeals.get(apObj.id)!.row_version = 2;
    const apReplay = await httpRequest(baseUrl, apDecidePath, {
      method: 'POST',
      token: tokens.admin2.token,
      stepUpToken: freshApStepUp.stepUpToken,
      body: apDecideBody,
    });
    assert.equal(apReplay.status, 403);
    assert.equal(apReplay.json.code, 'STEP_UP_ALREADY_CONSUMED');

    // P0-02: Legacy appeal PATCH route rejects terminal UPHELD/DISMISSED transitions
    const legacyAppealPatch = await httpRequest(baseUrl, `/api/v1/disputes/appeals/${apObj.id}`, {
      method: 'PATCH',
      token: tokens.admin2.token,
      body: { rowVersion: 2, status: 'DISMISSED', resolutionNote: 'Legacy bypass attempt' },
    });
    assert.equal(legacyAppealPatch.status, 409);
    assert.equal(legacyAppealPatch.json.code, 'USE_AUTHORITATIVE_SAFETY_ROUTE');

    // 8. DPDP Consents, Erasure legal hold & statutory retention blocks, and ADMIN2 MFA completion
    const consentOk = await httpRequest(baseUrl, '/api/v1/safety/dpdp/consents', {
      method: 'POST',
      token: tokens.worker1.token,
      body: {
        purpose: 'SHIFT_SAFETY_AND_ATTENDANCE_V1',
        granted: true,
        requestType: 'CONSENT',
        locale: 'te',
        policyVersion: '2026.1',
      },
    });
    assert.equal(consentOk.status, 201);

    const dpdpReqRes = await httpRequest(baseUrl, '/api/v1/safety/dpdp/requests', {
      method: 'POST',
      token: tokens.worker1.token,
      body: {
        requestKind: 'ERASURE',
        reasonNote: 'Worker requested post-season erasure audit review',
        legalHold: true,
        statutoryRetentionUntil: '2029-12-31',
      },
    });
    assert.equal(dpdpReqRes.status, 201);
    const dpdpObj = dpdpReqRes.json.request as { id: string; rowVersion: number };

    // Legal hold blocks ERASURE COMPLETED
    const legalHoldBlocked = await httpRequest(baseUrl, `/api/v1/safety/dpdp/requests/${dpdpObj.id}/decide`, {
      method: 'POST',
      token: tokens.admin2.token,
      body: {
        expectedRowVersion: 1,
        status: 'COMPLETED',
        summary: 'Attempting erasure while legal hold active',
      },
    });
    assert.equal(legalHoldBlocked.status, 409);
    assert.equal(legalHoldBlocked.json.code, 'LEGAL_HOLD_ACTIVE');

    // P0-01: Legacy governance DPDP PATCH rejects terminal COMPLETED/REJECTED
    const legacyDpdpPatch = await httpRequest(baseUrl, `/api/v1/governance/dpdp-requests/${dpdpObj.id}`, {
      method: 'PATCH',
      token: tokens.admin2.token,
      body: { rowVersion: 1, status: 'COMPLETED', summary: 'Legacy DPDP bypass attempt' },
    });
    assert.equal(legacyDpdpPatch.status, 409);
    assert.equal(legacyDpdpPatch.json.code, 'USE_AUTHORITATIVE_SAFETY_ROUTE');

    // P1-01: Cannot mix legalHold:false with terminal COMPLETED in one payload
    const mixedHoldRelease = await httpRequest(baseUrl, `/api/v1/safety/dpdp/requests/${dpdpObj.id}/decide`, {
      method: 'POST',
      token: tokens.admin2.token,
      body: {
        expectedRowVersion: 1,
        status: 'COMPLETED',
        legalHold: false,
        summary: 'Attempted one-shot hold clear and erasure completion',
      },
    });
    assert.equal(mixedHoldRelease.status, 409);
    assert.equal(mixedHoldRelease.json.code, 'MIXED_HOLD_RELEASE_FORBIDDEN');

    // Lift legal hold first in non-terminal BLOCKED_RETENTION step
    const liftHoldStep = await httpRequest(baseUrl, `/api/v1/safety/dpdp/requests/${dpdpObj.id}/decide`, {
      method: 'POST',
      token: tokens.admin2.token,
      body: {
        expectedRowVersion: 1,
        status: 'BLOCKED_RETENTION',
        legalHold: false,
        summary: 'Lifted legal hold; statutory retention remains active',
      },
    });
    assert.equal(liftHoldStep.status, 200);
    assert.equal((liftHoldStep.json.request as { status: string; rowVersion: number }).status, 'BLOCKED_RETENTION');
    assert.equal((liftHoldStep.json.request as { rowVersion: number }).rowVersion, 2);

    // P1-01: Cannot mix shortened retention deadline with terminal COMPLETED
    const mixedRetClear = await httpRequest(baseUrl, `/api/v1/safety/dpdp/requests/${dpdpObj.id}/decide`, {
      method: 'POST',
      token: tokens.admin2.token,
      body: {
        expectedRowVersion: 2,
        status: 'COMPLETED',
        statutoryRetentionUntil: '2025-01-01',
        summary: 'Attempted retention shorten during COMPLETED',
      },
    });
    assert.equal(mixedRetClear.status, 409);
    assert.equal(mixedRetClear.json.code, 'MIXED_HOLD_RELEASE_FORBIDDEN');

    // Active statutory retention still blocks COMPLETED -> 409 STATUTORY_RETENTION_ACTIVE
    const retentionBlocked = await httpRequest(baseUrl, `/api/v1/safety/dpdp/requests/${dpdpObj.id}/decide`, {
      method: 'POST',
      token: tokens.admin2.token,
      body: {
        expectedRowVersion: 2,
        status: 'COMPLETED',
        summary: 'Attempting erasure before statutory retention expires',
      },
    });
    assert.equal(retentionBlocked.status, 409);
    assert.equal(retentionBlocked.json.code, 'STATUTORY_RETENTION_ACTIVE');

    // Update retention deadline in non-terminal VERIFIED step -> 200
    const clearRetentionStep = await httpRequest(baseUrl, `/api/v1/safety/dpdp/requests/${dpdpObj.id}/decide`, {
      method: 'POST',
      token: tokens.admin2.token,
      body: {
        expectedRowVersion: 2,
        status: 'VERIFIED',
        statutoryRetentionUntil: '2025-01-01',
        summary: 'Retention elapsed and documented before erasure',
      },
    });
    assert.equal(clearRetentionStep.status, 200);
    assert.equal((clearRetentionStep.json.request as { rowVersion: number }).rowVersion, 3);

    // P1-01 (V4-08H.1d): Newly imposed legalHold=true or future statutoryRetentionUntil CANNOT accompany COMPLETED
    const newHoldWithComplete = await httpRequest(baseUrl, `/api/v1/safety/dpdp/requests/${dpdpObj.id}/decide`, {
      method: 'POST',
      token: tokens.admin2.token,
      body: {
        expectedRowVersion: 3,
        status: 'COMPLETED',
        legalHold: true,
        summary: 'Attempted COMPLETED while simultaneously imposing legal hold',
      },
    });
    assert.equal(newHoldWithComplete.status, 409);
    assert.equal(newHoldWithComplete.json.code, 'LEGAL_HOLD_ACTIVE');

    const newFutureRetWithComplete = await httpRequest(baseUrl, `/api/v1/safety/dpdp/requests/${dpdpObj.id}/decide`, {
      method: 'POST',
      token: tokens.admin2.token,
      body: {
        expectedRowVersion: 3,
        status: 'COMPLETED',
        statutoryRetentionUntil: '2099-01-01',
        summary: 'Attempted COMPLETED while simultaneously setting future retention',
      },
    });
    assert.equal(newFutureRetWithComplete.status, 409);
    assert.equal(newFutureRetWithComplete.json.code, 'STATUTORY_RETENTION_ACTIVE');

    // ADMIN2 completes ERASURE cleanly with MFA step-up
    const dpdpDonePath = `/api/v1/safety/dpdp/requests/${dpdpObj.id}/decide`;
    const dpdpDoneBody = {
      expectedRowVersion: 3,
      status: 'COMPLETED',
      summary: 'Retention elapsed and hold lifted; erasure completed',
    };
    const dpdpStepUp = await mfaService.issueActionStepUp({
      tenantId: TENANT_A,
      userId: ADMIN_A2,
      sessionDigest: tokens.admin2.tokenHash,
      intentDigest: buildStepUpIntentDigest({
        tenantId: TENANT_A,
        userId: ADMIN_A2,
        action: SAFETY_STEP_UP_ACTION,
        method: 'POST',
        path: dpdpDonePath,
        targetId: dpdpObj.id,
        body: dpdpDoneBody,
      }),
      nowMs,
    });
    const dpdpDoneOk = await httpRequest(baseUrl, dpdpDonePath, {
      method: 'POST',
      token: tokens.admin2.token,
      stepUpToken: dpdpStepUp.stepUpToken,
      body: dpdpDoneBody,
    });
    assert.equal(dpdpDoneOk.status, 200, dpdpDoneOk.text);
    assert.equal((dpdpDoneOk.json.request as { status: string }).status, 'COMPLETED');
    assert.ok(dpdpDoneOk.json.mfaGrantId);

    // 9. P2 Fix: HTTP Keep-Alive socket reuse after 413 PAYLOAD_TOO_LARGE in both unifiedApprovalsApi & safetySosApi
    const keepAliveAgent = new http.Agent({ keepAlive: true, maxSockets: 1 });
    try {
      const largeApprovalsPayload = JSON.stringify({
        decision: 'APPROVED',
        expectedRowVersion: 1,
        reason: 'x'.repeat(70_000),
      });
      const approvals413 = await httpRequest(
        baseUrl,
        `/api/v1/approvals/BOOKING_CORRECTION/${crypto.randomUUID()}/decide`,
        {
          method: 'POST',
          token: tokens.buyer1.token,
          rawBody: largeApprovalsPayload,
          agent: keepAliveAgent,
        }
      );
      assert.equal(approvals413.status, 413);
      assert.equal(approvals413.json.code, 'PAYLOAD_TOO_LARGE');

      // Same keep-alive socket MUST immediately serve next request cleanly without wedging
      const healthAfterApprovals413 = await httpRequest(baseUrl, '/api/health', { agent: keepAliveAgent });
      assert.equal(healthAfterApprovals413.status, 200);

      const largeSafetyPayload = JSON.stringify({
        refMasked: 'INC-1A2B3C',
        category: 'OTHER',
        summary: 'y'.repeat(35_000),
        idempotencyKey: 'large-413-key',
      });
      const safety413 = await httpRequest(baseUrl, '/api/v1/safety/incidents', {
        method: 'POST',
        token: tokens.worker1.token,
        rawBody: largeSafetyPayload,
        agent: keepAliveAgent,
      });
      assert.equal(safety413.status, 413);
      assert.equal(safety413.json.code, 'PAYLOAD_TOO_LARGE');

      const healthAfterSafety413 = await httpRequest(baseUrl, '/api/health', { agent: keepAliveAgent });
      assert.equal(healthAfterSafety413.status, 200);
    } finally {
      keepAliveAgent.destroy();
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (prevAllowed === undefined) delete process.env.ALLOWED_ORIGINS;
    else process.env.ALLOWED_ORIGINS = prevAllowed;
  }
});

test('P1-02: PG adminMfa consumeActionStepUp executes separate clock_timestamp() after FOR UPDATE locks and rejects expired grant', async () => {
  const issuedAtMs = Date.UTC(2026, 11, 15, 10, 0, 0);
  const expiresAtIso = new Date(issuedAtMs + 300_000).toISOString();
  const dbNowFutureIso = new Date(issuedAtMs + 350_000).toISOString();
  const rawStepUp = 'db-clock-stepup-secret-token';
  const sessionDigest = hashOpaqueToken('db-clock-session');
  const intentDigest = buildStepUpIntentDigest({
    tenantId: TENANT_A,
    userId: ADMIN_A2,
    action: SAFETY_STEP_UP_ACTION,
    method: 'POST',
    path: '/api/v1/safety/incidents/inc-1/decide',
    targetId: 'inc-1',
    body: { decision: 'CLOSED', expectedRowVersion: 2, proposalEventId: 'prop-1', reason: 'Clock test' },
  });

  const enabledAtIso = new Date(issuedAtMs - 60_000).toISOString();
  const verifiedAtIso = new Date(issuedAtMs - 30_000).toISOString();
  const tokenDigest = hashOpaqueToken(rawStepUp);

  const queryOrder: string[] = [];
  let lockSelectsHadClock = false;
  const txClient = {
    async query(sql: string) {
      if (/FOR UPDATE/i.test(sql) && /clock_timestamp/i.test(sql)) {
        lockSelectsHadClock = true;
      }
      if (/FROM atithi_product_v1\.admin_mfa\s+/i.test(sql)) {
        queryOrder.push('lock_mfa');
        return {
          rows: [
            {
              tenant_id: TENANT_A,
              user_id: ADMIN_A2,
              encrypted_seed: '00'.repeat(40),
              key_version: 1,
              enabled_at: enabledAtIso,
              last_step: 1,
              failed_attempts: 0,
              locked_until: null,
              epoch: 1,
            },
          ],
          rowCount: 1,
        };
      }
      if (/FROM atithi_product_v1\.admin_mfa_sessions/i.test(sql)) {
        queryOrder.push('lock_session');
        return {
          rows: [
            {
              tenant_id: TENANT_A,
              user_id: ADMIN_A2,
              session_digest: sessionDigest,
              epoch: 1,
              state: 'VERIFIED',
              verified_at: verifiedAtIso,
              expires_at: new Date(issuedAtMs + 3_600_000).toISOString(),
            },
          ],
          rowCount: 1,
        };
      }
      if (/FROM atithi_product_v1\.admin_step_up_grants/i.test(sql)) {
        queryOrder.push('lock_grant');
        return {
          rows: [
            {
              id: 'grant-db-clock-1',
              tenant_id: TENANT_A,
              token_digest: tokenDigest,
              user_id: ADMIN_A2,
              action: SAFETY_STEP_UP_ACTION,
              session_digest: sessionDigest,
              intent_digest: intentDigest,
              issued_at: new Date(issuedAtMs).toISOString(),
              expires_at: expiresAtIso,
              consumed_at: null,
            },
          ],
          rowCount: 1,
        };
      }
      if (/SELECT\s+clock_timestamp\(\)\s+AS\s+server_now/i.test(sql)) {
        queryOrder.push('server_now');
        return { rows: [{ server_now: dbNowFutureIso }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
  };

  const pgMfa = createPgAdminMfaService({
    pool: {
      query: async () => ({ rows: [], rowCount: 0 }),
      connect: async () => ({
        query: async () => ({ rows: [], rowCount: 0 }),
        release: () => undefined,
      }),
    } as unknown as QueryablePool,
    keyMaterial: resolveAdminMfaKeyMaterial({ encKey: TEST_ADMIN_MFA_ENC_KEY, nodeEnv: 'production' }),
  });

  await assert.rejects(
    () =>
      pgMfa.consumeActionStepUp({
        tenantId: TENANT_A,
        userId: ADMIN_A2,
        sessionDigest,
        intentDigest,
        stepUpToken: rawStepUp,
        nowMs: issuedAtMs + 5_000,
        txClient,
      }),
    (err: unknown) => err instanceof Error && 'code' in err && (err as { code?: string }).code === 'STEP_UP_EXPIRED'
  );
  assert.equal(lockSelectsHadClock, false, 'clock_timestamp() must NEVER run inside LockRows FOR UPDATE queries');
  assert.deepEqual(queryOrder, ['lock_mfa', 'lock_session', 'lock_grant', 'server_now']);
});

test('P1-05 & P1-06 (V4-08H.1d): proposal ordering uses monotonic case row_version (never transaction-start created_at) and zone supply joins bookings by property_id', async () => {
  const nowMs = Date.UTC(2026, 11, 29, 10, 0, 0);
  const pwHash = hashPassword('SafetyPass#2026!');
  const repo = createInMemoryProductRepository({
    seedUsers: [
      { id: ADMIN_A1, tenantId: TENANT_A, email: 'p105-admin1@t.local', role: 'ADMIN', displayName: 'Admin 1', propertyId: null, passwordHash: pwHash },
      { id: ADMIN_A2, tenantId: TENANT_A, email: 'p105-admin2@t.local', role: 'ADMIN', displayName: 'Admin 2', propertyId: null, passwordHash: pwHash },
      { id: BUYER_A1, tenantId: TENANT_A, email: 'p105-buyer1@t.local', role: 'BUYER', displayName: 'Buyer 1', propertyId: PROP_A1, passwordHash: pwHash },
    ],
  });
  const tokens = await seedTokens(repo, nowMs);
  const incId = 'e4000000-0000-4000-8000-000000000091';
  const apId = 'e4000000-0000-4000-8000-000000000092';
  const propOldInc = 'e5000000-0000-4000-8000-000000000001';
  const propNewInc = 'e5000000-0000-4000-8000-000000000002';
  const propOldAp = 'e5000000-0000-4000-8000-000000000003';
  const propNewAp = 'e5000000-0000-4000-8000-000000000004';
  const capturedSummarySql: string[] = [];

  const mockPool = {
    async query() {
      return { rows: [{ rolsuper: false, rolbypassrls: false }], rowCount: 1 };
    },
    async connect() {
      return {
        release() {},
        async query(sql: string, values: unknown[] = []) {
          const s = sql.trim();
          if (/pg_roles/i.test(s)) return { rows: [{ rolsuper: false, rolbypassrls: false }], rowCount: 1 };
          if (/FROM atithi_product_v1\.users\s+WHERE tenant_id = \$1 AND id = \$2/i.test(s)) {
            return { rows: [{ property_id: PROP_A1, active: true }], rowCount: 1 };
          }
          if (/FROM atithi_product_v1\.incident_reports\s+WHERE tenant_id = \$1 AND id = \$2 FOR UPDATE/i.test(s)) {
            return { rows: [{ id: incId, status: 'UNDER_REVIEW', row_version: 3 }], rowCount: 1 };
          }
          if (/FROM atithi_product_v1\.worker_appeals\s+WHERE tenant_id = \$1 AND id = \$2 FOR UPDATE/i.test(s)) {
            return { rows: [{ id: apId, status: 'UNDER_REVIEW', row_version: 3 }], rowCount: 1 };
          }
          if (/SELECT id, actor_user_id, mfa_grant_id FROM atithi_product_v1\.safety_case_events/i.test(s)) {
            // Confirm SQL orders by monotonic case_rv tag extracted from mfa_grant_id BEFORE created_at
            assert.match(s, /case_rv:/);
            assert.match(s, /substring\(mfa_grant_id FROM 9\)::bigint/i);
            const isAppeal = /appeal_id = \$2/i.test(s);
            // Simulate out-of-order created_at: v2 has LATER created_at than v3, yet v3 MUST sort first
            const simulated = isAppeal
              ? [
                  { id: propOldAp, actor_user_id: ADMIN_A1, mfa_grant_id: 'case_rv:0000000002', created_at: '2026-12-29T10:00:09.000Z' },
                  { id: propNewAp, actor_user_id: ADMIN_A1, mfa_grant_id: 'case_rv:0000000003', created_at: '2026-12-29T10:00:01.000Z' },
                ]
              : [
                  { id: propOldInc, actor_user_id: ADMIN_A1, mfa_grant_id: 'case_rv:0000000002', created_at: '2026-12-29T10:00:09.000Z' },
                  { id: propNewInc, actor_user_id: ADMIN_A1, mfa_grant_id: 'case_rv:0000000003', created_at: '2026-12-29T10:00:01.000Z' },
                ];
            simulated.sort((a, b) => Number(b.mfa_grant_id.slice(8)) - Number(a.mfa_grant_id.slice(8)));
            return { rows: [simulated[0]], rowCount: 1 };
          }
          if (/SELECT id FROM atithi_product_v1\.safety_case_events/i.test(s)) {
            return { rows: [{ id: String(values[1]) }], rowCount: 1 };
          }
          if (/FROM atithi_product_v1\.venue_geofence_configs vgc/i.test(s)) {
            capturedSummarySql.push(s);
            // Same BUYER_A1 owns BOTH PROP_A1 (2 workers) and PROP_A2 (12 workers): PROP_A1 must NOT absorb PROP_A2
            return { rows: [{ zone_code: 'PROP-A1-ONLY', raw_worker_count: 2 }], rowCount: 1 };
          }
          if (/incident_reports/i.test(s) && /open_cnt/i.test(s)) {
            return { rows: [{ open_cnt: 0, review_cnt: 0, closed_cnt: 0 }], rowCount: 1 };
          }
          if (/sos_events/i.test(s) && /total_cnt/i.test(s)) {
            return { rows: [{ total_cnt: 0, acked_cnt: 0 }], rowCount: 1 };
          }
          if (/dpdp_requests/i.test(s) && /pending_cnt/i.test(s)) {
            return { rows: [{ pending_cnt: 0 }], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        },
      };
    },
  } as unknown as QueryablePool;

  const mfaService = createInMemoryAdminMfaService({
    keyMaterial: resolveAdminMfaKeyMaterial({ encKey: TEST_ADMIN_MFA_ENC_KEY, nodeEnv: 'test' }),
  });
  const enrolled = await mfaService.beginEnrollment({
    tenantId: TENANT_A,
    userId: ADMIN_A2,
    issuer: 'AtithiOps',
    accountLabel: 'admin2@test',
    nowMs,
  });
  const seed = base32Decode(enrolled.secretBase32);
  await mfaService.confirmEnrollment({
    tenantId: TENANT_A,
    userId: ADMIN_A2,
    enrollmentToken: enrolled.enrollmentToken,
    code: generateTotpCode(seed, nowMs),
    sessionDigest: tokens.admin2.tokenHash,
    sessionExpiresAt: new Date(nowMs + 3_600_000).toISOString(),
    nowMs,
  });

  clearSafetyRestrictedDbRoleCacheForPool(mockPool);
  const prevAllowed = process.env.ALLOWED_ORIGINS;
  process.env.ALLOWED_ORIGINS = 'https://app.atithiops.demo';
  const server = createAtithiOpsServer({
    pgPool: mockPool,
    productRepository: repo,
    productSessionSecret: TEST_PRODUCT_SECRET,
    sessionSecret: TEST_SESSION_SECRET,
    adminMfaEncKey: TEST_ADMIN_MFA_ENC_KEY,
    adminMfaService: mfaService,
    enforceAdminMfaStepUp: true,
    nodeEnv: 'test',
    nowMs: () => nowMs,
    logLevel: 'silent',
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    // P1-05: Stale v2 incident proposal (even with newer created_at) MUST be rejected as PROPOSAL_SUPERSEDED
    const incPath = `/api/v1/safety/incidents/${incId}/decide`;
    const incBody = { decision: 'CLOSED', expectedRowVersion: 3, proposalEventId: propOldInc, reason: 'Stale v2 proposal' };
    const incStepUp = await mfaService.issueActionStepUp({
      tenantId: TENANT_A,
      userId: ADMIN_A2,
      sessionDigest: tokens.admin2.tokenHash,
      intentDigest: buildStepUpIntentDigest({
        tenantId: TENANT_A,
        userId: ADMIN_A2,
        action: SAFETY_STEP_UP_ACTION,
        method: 'POST',
        path: incPath,
        targetId: incId,
        body: incBody,
      }),
      nowMs,
    });
    const staleInc = await httpRequest(baseUrl, incPath, {
      method: 'POST',
      token: tokens.admin2.token,
      stepUpToken: incStepUp.stepUpToken,
      body: incBody,
    });
    assert.equal(staleInc.status, 409, staleInc.text);
    assert.equal(staleInc.json.code, 'PROPOSAL_SUPERSEDED');

    // P1-05: Stale v2 appeal proposal MUST also be rejected as PROPOSAL_SUPERSEDED
    const apPath = `/api/v1/safety/appeals/${apId}/decide`;
    const apBody = { decision: 'UPHELD', expectedRowVersion: 3, proposalEventId: propOldAp, reason: 'Stale v2 appeal' };
    const apStepUp = await mfaService.issueActionStepUp({
      tenantId: TENANT_A,
      userId: ADMIN_A2,
      sessionDigest: tokens.admin2.tokenHash,
      intentDigest: buildStepUpIntentDigest({
        tenantId: TENANT_A,
        userId: ADMIN_A2,
        action: SAFETY_STEP_UP_ACTION,
        method: 'POST',
        path: apPath,
        targetId: apId,
        body: apBody,
      }),
      nowMs,
    });
    const staleAp = await httpRequest(baseUrl, apPath, {
      method: 'POST',
      token: tokens.admin2.token,
      stepUpToken: apStepUp.stepUpToken,
      body: apBody,
    });
    assert.equal(staleAp.status, 409, staleAp.text);
    assert.equal(staleAp.json.code, 'PROPOSAL_SUPERSEDED');

    // P1-06: BUYER zone summary SQL joins bookings via authoritative venue_geofence_configs.property_id & venue_config_id
    const buyerSum = await httpRequest(baseUrl, '/api/v1/safety/summary', { token: tokens.buyer1.token });
    assert.equal(buyerSum.status, 200, buyerSum.text);
    assert.equal(capturedSummarySql.length, 1);
    assert.match(capturedSummarySql[0], /vgc\.property_id IS NOT NULL AND b\.property_id = vgc\.property_id/i);
    assert.match(capturedSummarySql[0], /b\.venue_config_id = vgc\.id/i);
    assert.match(capturedSummarySql[0], /COALESCE\(vgc\.property_id, vu\.property_id\)\s*=\s*\$3::uuid/i);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (prevAllowed === undefined) delete process.env.ALLOWED_ORIGINS;
    else process.env.ALLOWED_ORIGINS = prevAllowed;
  }
});

// ---------------------------------------------------------------------------
// 3. Live PG16 Integration Suite (Migration 031 + FORCE RLS + app_runtime + MFA)
// ---------------------------------------------------------------------------
const liveDbUrl = process.env.DATABASE_URL;

test(
  'live PG16: migration 031 Maker!=Checker, immutability, FORCE RLS, immediate SOS ack & MFA step-up under app_runtime',
  { skip: !liveDbUrl },
  async () => {
    const pool = createPgPool({ connectionString: liveDbUrl! });
    const runTag = crypto.randomUUID().slice(0, 8);
    const tA = crypto.randomUUID();
    const tB = crypto.randomUUID();

    const admin1Id = crypto.randomUUID();
    const admin2Id = crypto.randomUUID();
    const buyer1Id = crypto.randomUUID();
    const agency1Id = crypto.randomUUID();
    const worker1Id = crypto.randomUUID();
    const buyerBId = crypto.randomUUID();

    const propA = crypto.randomUUID();
    const propB = crypto.randomUUID();
    const bookingId = crypto.randomUUID();

    const pw = 'SafetyPg#2027!';
    const pwHash = hashPassword(pw);

    await withTenantTx(pool, { tenantId: tA, role: 'app_runtime' }, async (client: PoolClient) => {
      await client.query(
        `INSERT INTO atithi_product_v1.users (tenant_id, id, email, role, display_name, property_id, password_hash) VALUES
           ($1, $2, $3, 'ADMIN', 'PG Safety Admin1', NULL, $12),
           ($1, $4, $5, 'ADMIN', 'PG Safety Admin2', NULL, $12),
           ($1, $6, $7, 'BUYER', 'PG Safety Buyer1', $13, $12),
           ($1, $8, $9, 'AGENCY', 'PG Safety Agency1', NULL, $12),
           ($1, $10, $11, 'WORKER', 'PG Safety Worker1', NULL, $12)`,
        [
          tA,
          admin1Id,
          `h1-admin1-${runTag}@t.local`,
          admin2Id,
          `h1-admin2-${runTag}@t.local`,
          buyer1Id,
          `h1-buyer1-${runTag}@t.local`,
          agency1Id,
          `h1-ag1-${runTag}@t.local`,
          worker1Id,
          `h1-worker1-${runTag}@t.local`,
          pwHash,
          propA,
        ]
      );

      await client.query(
        `INSERT INTO atithi_product_v1.bookings
           (tenant_id, id, buyer_user_id, agency_tenant_id, property_id, title, role_code, headcount, starts_at, ends_at, status, row_version)
         VALUES
           ($1, $2, $3, $1, $4, 'Vizag Port Banquet', 'STEWARD', 4, '2027-06-15T10:00:00Z'::timestamptz, '2027-06-15T18:00:00Z'::timestamptz, 'OPEN', 1)`,
        [tA, bookingId, buyer1Id, propA]
      );

      await client.query(
        `INSERT INTO atithi_product_v1.worker_shift_assignments
           (id, tenant_id, booking_id, worker_user_id, agency_user_id, shift_start, shift_end, status)
         VALUES
           ($1, $2, $3, $4, $5, '2027-06-15T10:00:00Z'::timestamptz, '2027-06-15T18:00:00Z'::timestamptz, 'CONFIRMED')`,
        [crypto.randomUUID(), tA, bookingId, worker1Id, agency1Id]
      );

      // Seed safety_case_events trigger & constraint verification
      const seedIncId = crypto.randomUUID();
      await client.query(
        `INSERT INTO atithi_product_v1.incident_reports
           (id, tenant_id, booking_id, reporter_user_id, ref_masked, category, status, summary, idempotency_key, row_version)
         VALUES
           ($1, $2, $3, $4, 'INC-A00001', 'OTHER', 'OPEN', 'Seed incident for migration 031 constraint tests', $5, 1)`,
        [seedIncId, tA, bookingId, worker1Id, `pg-seed-inc-${runTag}`]
      );

      const propEvId = crypto.randomUUID();
      await client.query(
        `INSERT INTO atithi_product_v1.safety_case_events
           (tenant_id, id, incident_id, actor_user_id, event_kind, reason)
         VALUES ($1, $2, $3, $4, 'PROPOSAL_SUBMITTED', 'Seed proposal for maker-checker verification')`,
        [tA, propEvId, seedIncId, admin1Id]
      );

      // Maker == Checker blocked by CHECK constraint (23514)
      await client.query('SAVEPOINT sp_safety_no_self');
      await assert.rejects(
        () =>
          client.query(
            `INSERT INTO atithi_product_v1.safety_case_events
               (tenant_id, id, incident_id, proposal_event_id, proposer_user_id, actor_user_id, event_kind, reason)
             VALUES ($1, $2, $3, $4, $5, $5, 'DECISION_COMMITTED', 'Self decision blocked by DB')`,
            [tA, crypto.randomUUID(), seedIncId, propEvId, admin1Id]
          ),
        (err: unknown) => (err as { code?: string }).code === '23514'
      );
      await client.query('ROLLBACK TO SAVEPOINT sp_safety_no_self');
      await client.query('RELEASE SAVEPOINT sp_safety_no_self');

      // Append-only UPDATE / DELETE / TRUNCATE blocked on safety_case_events
      await client.query('SAVEPOINT sp_safety_no_upd');
      await assert.rejects(
        () =>
          client.query(
            `UPDATE atithi_product_v1.safety_case_events SET reason = 'Tampered' WHERE id = $1`,
            [propEvId]
          ),
        (err: unknown) => {
          const code = (err as { code?: string }).code;
          return code === '42501' || code === 'P0001';
        }
      );
      await client.query('ROLLBACK TO SAVEPOINT sp_safety_no_upd');
      await client.query('RELEASE SAVEPOINT sp_safety_no_upd');

      await client.query('SAVEPOINT sp_safety_no_del');
      await assert.rejects(
        () =>
          client.query(
            `DELETE FROM atithi_product_v1.safety_case_events WHERE id = $1`,
            [propEvId]
          ),
        (err: unknown) => {
          const code = (err as { code?: string }).code;
          return code === '42501' || code === 'P0001';
        }
      );
      await client.query('ROLLBACK TO SAVEPOINT sp_safety_no_del');
      await client.query('RELEASE SAVEPOINT sp_safety_no_del');

      await client.query('SAVEPOINT sp_safety_no_trunc');
      await assert.rejects(
        () => client.query(`TRUNCATE TABLE atithi_product_v1.safety_case_events`),
        (err: unknown) => {
          const code = (err as { code?: string }).code;
          return code === '42501' || code === 'P0001';
        }
      );
      await client.query('ROLLBACK TO SAVEPOINT sp_safety_no_trunc');
      await client.query('RELEASE SAVEPOINT sp_safety_no_trunc');
    });

    await withTenantTx(pool, { tenantId: tB, role: 'app_runtime' }, async (client: PoolClient) => {
      await client.query(
        `INSERT INTO atithi_product_v1.users (tenant_id, id, email, role, display_name, property_id, password_hash)
         VALUES ($1, $2, $3, 'BUYER', 'PG Safety BuyerB', $4, $5)`,
        [tB, buyerBId, `h1-buyerb-${runTag}@t.local`, propB, pwHash]
      );
      const cntRes = await client.query(
        `SELECT COUNT(*)::int AS cnt FROM atithi_product_v1.safety_case_events`
      );
      assert.equal(cntRes.rows[0].cnt, 0);
    });

    clearSafetyRestrictedDbRoleCacheForPool(pool);
    clearWaveDRestrictedDbRoleCacheForPool(pool);

    const repo = createPgProductRepository(pool, { role: 'app_runtime' });
    const prevAllowed = process.env.ALLOWED_ORIGINS;
    process.env.ALLOWED_ORIGINS = 'https://app.atithiops.demo';
    let server: ReturnType<typeof createAtithiOpsServer> | undefined;

    try {
      server = createAtithiOpsServer({
        pgPool: pool,
        productRepository: repo,
        productSessionSecret: TEST_PRODUCT_SECRET,
        sessionSecret: TEST_SESSION_SECRET,
        adminMfaEncKey: TEST_ADMIN_MFA_ENC_KEY,
        enforceAdminMfaStepUp: true,
        nodeEnv: 'production',
        logLevel: 'silent',
      });
      await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
      const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

      const loginAs = async (email: string) => {
        const res = await httpRequest(baseUrl, '/api/v1/auth/login', {
          method: 'POST',
          origin: 'https://app.atithiops.demo',
          body: { email, password: pw },
        });
        assert.equal(res.status, 200, res.text);
        const cookies = res.headers['set-cookie'] ?? [];
        const sessionCookie = cookies
          .map((c) => c.split(';')[0])
          .find((c) => c.startsWith(`${SESSION_COOKIE_NAME}=`));
        assert.ok(sessionCookie);
        return {
          token: String(res.json.token),
          cookie: sessionCookie,
          csrf: String(res.json.csrfToken),
          sessionDigest: hashOpaqueToken(sessionCookie.slice(SESSION_COOKIE_NAME.length + 1)),
        };
      };

      const admin1Auth = await loginAs(`h1-admin1-${runTag}@t.local`);
      const admin2Auth = await loginAs(`h1-admin2-${runTag}@t.local`);
      const buyerAuth = await loginAs(`h1-buyer1-${runTag}@t.local`);
      const workerAuth = await loginAs(`h1-worker1-${runTag}@t.local`);

      // Enroll PG MFA for admin2
      const pgMfa = createPgAdminMfaService({
        pool,
        keyMaterial: resolveAdminMfaKeyMaterial({ encKey: TEST_ADMIN_MFA_ENC_KEY, nodeEnv: 'production' }),
        txRole: 'app_runtime',
      });
      const enroll = await pgMfa.beginEnrollment({
        tenantId: tA,
        userId: admin2Id,
        issuer: 'AtithiOps',
        accountLabel: `h1-admin2-${runTag}@t.local`,
      });
      const seed = base32Decode(enroll.secretBase32);
      await pgMfa.confirmEnrollment({
        tenantId: tA,
        userId: admin2Id,
        enrollmentToken: enroll.enrollmentToken,
        code: generateTotpCode(seed, Date.now()),
        sessionDigest: admin2Auth.sessionDigest,
        sessionExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
      });

      // Worker creates incident + SOS; Buyer acks SOS immediately without MFA
      const incPost = await httpRequest(baseUrl, '/api/v1/safety/incidents', {
        method: 'POST',
        token: workerAuth.token,
        body: {
          bookingId,
          refMasked: 'INC-A10001',
          category: 'INJURY',
          summary: 'PG16 pantry ramp safety alert',
          idempotencyKey: `pg-inc-${runTag}`,
        },
      });
      assert.equal(incPost.status, 201, incPost.text);
      const pgIncId = String((incPost.json.incident as { id: string }).id);

      const sosPost = await httpRequest(baseUrl, '/api/v1/safety/sos', {
        method: 'POST',
        token: workerAuth.token,
        body: {
          bookingId,
          coarseZone: 'Vizag Harbor Zone 4',
          idempotencyKey: `pg-sos-${runTag}`,
        },
      });
      assert.equal(sosPost.status, 201, sosPost.text);
      const pgSosId = String((sosPost.json.sos as { id: string }).id);

      const sosAck = await httpRequest(baseUrl, `/api/v1/safety/sos/${pgSosId}/ack`, {
        method: 'POST',
        token: buyerAuth.token,
        body: { reason: 'PG16 immediate security escort confirmed' },
      });
      assert.equal(sosAck.status, 200, sosAck.text);
      assert.equal(sosAck.json.mfaRequired, false);

      // Admin1 proposes incident closure; Admin2 closes with PG MFA step-up
      const propRes = await httpRequest(baseUrl, `/api/v1/safety/incidents/${pgIncId}/propose`, {
        method: 'POST',
        token: admin1Auth.token,
        body: { expectedRowVersion: 1, reason: 'Hazard rectified during live PG16 test' },
      });
      assert.equal(propRes.status, 200, propRes.text);
      const propEventId = String(propRes.json.proposalEventId);

      const decidePath = `/api/v1/safety/incidents/${pgIncId}/decide`;
      const decideBody = {
        decision: 'CLOSED',
        expectedRowVersion: 2,
        proposalEventId: propEventId,
        reason: 'Live PG16 checker verified closure',
      };
      const stepUp = await pgMfa.issueActionStepUp({
        tenantId: tA,
        userId: admin2Id,
        sessionDigest: admin2Auth.sessionDigest,
        intentDigest: buildStepUpIntentDigest({
          tenantId: tA,
          userId: admin2Id,
          action: SAFETY_STEP_UP_ACTION,
          method: 'POST',
          path: decidePath,
          targetId: pgIncId,
          body: decideBody,
        }),
      });
      const decideRes = await httpRequest(baseUrl, decidePath, {
        method: 'POST',
        cookie: admin2Auth.cookie,
        origin: 'https://app.atithiops.demo',
        csrf: admin2Auth.csrf,
        stepUpToken: stepUp.stepUpToken,
        body: decideBody,
      });
      assert.equal(decideRes.status, 200, decideRes.text);
      assert.equal((decideRes.json.incident as { status: string }).status, 'CLOSED');
    } finally {
      if (prevAllowed === undefined) delete process.env.ALLOWED_ORIGINS;
      else process.env.ALLOWED_ORIGINS = prevAllowed;
      if (server) {
        await new Promise<void>((resolve) => server!.close(() => resolve()));
      }
      await pool.end?.();
    }
  }
);

// [V4-WIRE-T16] Equivalence: `applyComplementarySuppressionGroup` now delegates to the v4 contract
// (`suppressSosIncidentBands`). The previous in-file implementation is kept verbatim below as an oracle
// and must agree on every input, so the public `cohortBands` labels and counts are unchanged.
import { applyComplementarySuppressionGroup } from './safetySosApi';
import { applyKAnonymityBucket as legacyBucket } from './waveSApi';

function legacyApplyComplementarySuppressionGroup(rawCounts: readonly number[], minK = 5) {
  const cells = rawCounts.map((raw) => {
    const safeRaw = Number.isFinite(raw) && raw >= 0 ? Math.trunc(raw) : 0;
    return {
      count: safeRaw >= minK ? (safeRaw as number | null) : (null as number | null),
      band: legacyBucket(safeRaw, minK) as { band: string; suppressed: boolean },
    };
  });
  const suppressed: number[] = [];
  const visible: number[] = [];
  for (let i = 0; i < cells.length; i += 1) (cells[i].count === null ? suppressed : visible).push(i);
  if (suppressed.length === 1 && visible.length >= 1) {
    let victim = visible[0];
    for (const idx of visible.slice(1)) if (cells[idx].count! < cells[victim].count!) victim = idx;
    cells[victim] = { count: null, band: { band: 'UNKNOWN', suppressed: true } };
  }
  return cells;
}

function seededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

test('[V4-WIRE-T16-R1] SOS complementary suppression delegating to v4 matches the legacy oracle on edge vectors', () => {
  const vectors: number[][] = [
    [], [0], [4], [5], [9], [10], [14], [15], [4, 7], [4, 4], [0, 0, 0], [2, 10, 30],
    [-1, Number.NaN, 5.9], [1_000_000, 3], [5, 5], [4, 5, 6], [3, 3, 3], [12, 4, 9, 2],
    [Number.POSITIVE_INFINITY, 6], [7, 0, 0], [0, 5, 14, 15],
  ];
  for (const v of vectors) {
    assert.deepEqual(applyComplementarySuppressionGroup(v, 5), legacyApplyComplementarySuppressionGroup(v, 5), JSON.stringify(v));
  }
});

test('[V4-WIRE-T16-R2] randomized equivalence over 20000 seeded arrays (incl. fractions, negatives, NaN)', () => {
  const rng = seededRng(20260102);
  for (let iter = 0; iter < 20000; iter += 1) {
    const len = 1 + Math.floor(rng() * 6);
    const arr: number[] = [];
    for (let i = 0; i < len; i += 1) {
      const r = rng();
      arr.push(r < 0.03 ? Number.NaN : r < 0.06 ? -Math.floor(rng() * 5) - 1 : r < 0.1 ? rng() * 20 : Math.floor(rng() * 32));
    }
    assert.deepEqual(applyComplementarySuppressionGroup(arr, 5), legacyApplyComplementarySuppressionGroup(arr, 5), JSON.stringify(arr));
  }
});

test('[V4-WIRE-T16-R3] suppressed cells never expose a raw count; at most one complementary cell per group; k must equal 5', () => {
  const rng = seededRng(7);
  for (let iter = 0; iter < 2000; iter += 1) {
    const arr = Array.from({ length: 1 + Math.floor(rng() * 5) }, () => Math.floor(rng() * 20));
    const cells = applyComplementarySuppressionGroup(arr, 5);
    for (const c of cells) {
      if (c.band.suppressed) assert.equal(c.count, null);
      else assert.ok(c.count !== null && c.count >= 5);
    }
    const primary = arr.filter((n) => n < 5).length;
    const complementary = cells.filter((c) => c.band.band === 'UNKNOWN').length;
    assert.equal(complementary, primary === 1 && arr.length > 1 ? 1 : 0, JSON.stringify(arr));
  }
  assert.throws(() => applyComplementarySuppressionGroup([1, 2], 10), /SOS_SUPPRESSION_K_MUST_MATCH_CONTRACT/);
});
