/**
 * AtithiOps V15.03 — Wave V4-08F.1 (1/2): Unified Approval Queue & Maker!=Checker + 5-Min MFA Step-Up Tests
 *
 * Offline unit + HTTP contract tests (always run in `verify`):
 *   - Pure helper validation (`isValidApprovalKind`, `isHighRiskApprovalKindForRole`, `canRoleDecideApprovalKind`)
 *   - Auth, Origin/CSRF, Worker role denial, & restricted-DB-role fail-closed guards (401/403/503)
 *   - `GET /api/v1/approvals/queue` 4-role visibility isolation, `?kind=` filtering, keyset pagination, zero raw PII
 *   - `POST /api/v1/approvals/:kind/:id/decide` across all 6 kinds:
 *       * `Maker != Checker` (`403 SELF_APPROVAL_FORBIDDEN`)
 *       * Mandatory `expectedRowVersion` CAS (`409 VERSION_CONFLICT` without consuming step-up token)
 *       * Mandatory 5-min single-use action-bound MFA step-up (`server/adminMfa.ts`) for `ADMIN` high-risk kinds
 *         (`TENANT_FEATURE_FLAG`, `AGENCY_COMPLIANCE_DOC`, `DISPUTE_RESOLUTION`): missing -> 403, body/target tamper ->
 *         `STEP_UP_INTENT_MISMATCH`, >300s clock advance -> `STEP_UP_EXPIRED`, valid -> 200 + `mfaGrantId`, replay ->
 *         `STEP_UP_ALREADY_CONSUMED`
 *       * Non-high-risk approvals (`BOOKING_CORRECTION`, `WORKER_SWAP`, `SHIFT_QUOTE`) atomic state + unified ledger
 *
 * Live PG16 tests (run in `postgres16` CI job when `DATABASE_URL` is set):
 *   - Migration 030 indexes, Maker!=Checker CHECK constraint, immutability triggers (`UPDATE`/`DELETE`/`TRUNCATE`),
 *     & FORCE RLS cross-tenant isolation under `app_runtime`
 *   - End-to-end HTTP unified queue + cookie-session real PG16 MFA step-up + atomic decision commits under `app_runtime`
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
  UNIFIED_APPROVAL_STEP_UP_ACTION,
  UNIFIED_APPROVAL_STEP_UP_TTL_SEC,
  canRoleDecideApprovalKind,
  clearUnifiedApprovalsRestrictedDbRoleCacheForPool,
  isHighRiskApprovalKindForRole,
  isValidApprovalKind,
  type ApprovalKind,
} from './unifiedApprovalsApi';

const TEST_SESSION_SECRET = 'unified-approvals-session-secret-0123456789abcdef';
const TEST_PRODUCT_SECRET = 'unified-approvals-product-secret-fedcba9876543210';
const TEST_ADMIN_MFA_ENC_KEY = 'a'.repeat(64);

const TENANT_A = 'd1000000-0000-4000-8000-0000000000a1';
const TENANT_B = 'd1000000-0000-4000-8000-0000000000b2';
const ADMIN_A1 = 'd1000000-0000-4000-8000-000000000001';
const ADMIN_A2 = 'd1000000-0000-4000-8000-000000000002';
const BUYER_A1 = 'd1000000-0000-4000-8000-000000000003';
const BUYER_A_OTHER = 'd1000000-0000-4000-8000-000000000004';
const AGENCY_A1 = 'd1000000-0000-4000-8000-000000000005';
const AGENCY_A2 = 'd1000000-0000-4000-8000-000000000006';
const WORKER_A1_USER = 'd1000000-0000-4000-8000-000000000007';
const BUYER_B1 = 'd1000000-0000-4000-8000-000000000008';

const PROP_A1 = 'd2000000-0000-4000-8000-000000000001';
const PROP_A2 = 'd2000000-0000-4000-8000-000000000002';
const PROP_B1 = 'd2000000-0000-4000-8000-000000000003';

const WKR_A1 = 'd3000000-0000-4000-8000-000000000001';
const WKR_A2 = 'd3000000-0000-4000-8000-000000000002';

const BOOKING_A1 = 'd4000000-0000-4000-8000-000000000001';
const BOOKING_A2 = 'd4000000-0000-4000-8000-000000000002';

const ASG_A1 = 'd5000000-0000-4000-8000-000000000001';
const POOL_A2 = 'd6000000-0000-4000-8000-000000000001';
const CLAIM_A2 = 'd6100000-0000-4000-8000-000000000001';
const QR_ORIG_JTI = 'd7000000-0000-4000-8000-000000000001';

const ITEM_CORR_1 = 'd8000000-0000-4000-8000-000000000001';
const ITEM_FLAG_1 = 'd8000000-0000-4000-8000-000000000002';
const ITEM_DOC_1 = 'd8000000-0000-4000-8000-000000000003';
const ITEM_DISP_1 = 'd8000000-0000-4000-8000-000000000004';
const ITEM_SWAP_1 = 'd8000000-0000-4000-8000-000000000005';
const ITEM_QUOTE_1 = 'd8000000-0000-4000-8000-000000000006';
const ITEM_SWAP_UNCONSENTED = 'd8000000-0000-4000-8000-000000000007';

interface MockState {
  role: { rolsuper: boolean; rolbypassrls: boolean };
  users: Map<string, { id: string; tenant_id: string; property_id: string | null; active: boolean }>;
  bookings: Map<
    string,
    {
      id: string;
      tenant_id: string;
      buyer_user_id: string;
      property_id: string;
      title: string;
      starts_at: string;
      ends_at: string;
      status: string;
      row_version: number;
    }
  >;
  assignments: Map<
    string,
    {
      id: string;
      tenant_id: string;
      booking_id: string;
      seat_no: number;
      worker_id: string;
      status: string;
      replaces_id: string | null;
      row_version: number;
      has_attendance?: boolean;
    }
  >;
  workers: Map<string, { id: string; tenant_id: string; agency_id: string | null; verified: boolean; active: boolean }>;
  qrGrants: Map<string, { jti: string; tenant_id: string; assignment_id: string; expires_at: string; consumed_at: string | null }>;
  standbyClaims: Map<string, { id: string; tenant_id: string; standby_pool_id: string; status: string; row_version: number }>;
  standbyPool: Map<string, { id: string; tenant_id: string; availability_status: string }>;
  bookingCorrections: Map<
    string,
    {
      id: string;
      tenant_id: string;
      booking_id: string;
      requested_by_user_id: string;
      decided_by_user_id: string | null;
      field_name: string;
      proposed_value: string;
      proposed_start_at: string | null;
      proposed_end_at: string | null;
      expected_booking_version: number | null;
      reason: string;
      status: string;
      row_version: number;
      created_at: string;
      updated_at: string;
    }
  >;
  featureFlags: Map<
    string,
    {
      id: string;
      tenant_id: string;
      flag_key: string;
      enabled: boolean;
      pending_enabled: boolean | null;
      change_status: string;
      requested_by: string | null;
      approved_by: string | null;
      reason: string;
      row_version: number;
      updated_at: string;
    }
  >;
  complianceDocs: Map<
    string,
    {
      id: string;
      tenant_id: string;
      agency_user_id: string;
      submitted_by_user_id: string | null;
      doc_type: string;
      ref_masked: string;
      status: string;
      expiry_date: string;
      created_at: string;
    }
  >;
  complianceReviews: Array<{
    id: string;
    tenant_id: string;
    doc_id: string;
    decision: string;
    reviewer_user_id: string;
    review_note: string;
  }>;
  disputeCases: Map<
    string,
    {
      id: string;
      tenant_id: string;
      booking_id: string | null;
      opened_by_user_id: string;
      dispute_kind: string;
      status: string;
      claimed_paise: number;
      summary: string;
      sla_due_at: string;
      row_version: number;
      created_at: string;
      updated_at: string;
    }
  >;
  disputeEvents: Array<Record<string, unknown>>;
  swapRequests: Map<
    string,
    {
      id: string;
      tenant_id: string;
      booking_id: string;
      original_assignment_id: string;
      standby_claim_id: string | null;
      replacement_worker_id: string;
      replacement_assignment_id: string | null;
      requested_by_user_id: string;
      decided_by_user_id: string | null;
      consented_at: string | null;
      reason: string;
      status: string;
      expected_booking_version: number;
      expected_assignment_version: number;
      row_version: number;
      expires_at: string;
      created_at: string;
      updated_at: string;
    }
  >;
  shiftQuotes: Map<
    string,
    {
      id: string;
      tenant_id: string;
      booking_id: string;
      agency_user_id: string;
      quoted_rate_paise: number;
      headcount: number;
      status: string;
      valid_until: string | null;
      notes: string | null;
      row_version: number;
      created_at: string;
      updated_at: string;
    }
  >;
  adminControlAuditLog: Array<Record<string, unknown>>;
  marketplaceAuditLog: Array<Record<string, unknown>>;
  unifiedDecisions: Array<{
    id: string;
    tenant_id: string;
    kind: string;
    target_id: string;
    target_version: number;
    maker_user_id: string;
    checker_user_id: string;
    decision: string;
    reason: string;
    mfa_grant_id: string | null;
    created_at_text: string;
  }>;
  pool: QueryablePool;
}

function createMockApprovalsPool(options?: {
  rolsuper?: boolean;
  rolbypassrls?: boolean;
}): MockState {
  const role = {
    rolsuper: Boolean(options?.rolsuper),
    rolbypassrls: Boolean(options?.rolbypassrls),
  };

  const users = new Map([
    [ADMIN_A1, { id: ADMIN_A1, tenant_id: TENANT_A, property_id: null, active: true }],
    [ADMIN_A2, { id: ADMIN_A2, tenant_id: TENANT_A, property_id: null, active: true }],
    [BUYER_A1, { id: BUYER_A1, tenant_id: TENANT_A, property_id: PROP_A1, active: true }],
    [BUYER_A_OTHER, { id: BUYER_A_OTHER, tenant_id: TENANT_A, property_id: PROP_A2, active: true }],
    [AGENCY_A1, { id: AGENCY_A1, tenant_id: TENANT_A, property_id: null, active: true }],
    [AGENCY_A2, { id: AGENCY_A2, tenant_id: TENANT_A, property_id: null, active: true }],
    [WORKER_A1_USER, { id: WORKER_A1_USER, tenant_id: TENANT_A, property_id: null, active: true }],
    [BUYER_B1, { id: BUYER_B1, tenant_id: TENANT_B, property_id: PROP_B1, active: true }],
  ]);

  const bookings = new Map([
    [
      BOOKING_A1,
      {
        id: BOOKING_A1,
        tenant_id: TENANT_A,
        buyer_user_id: BUYER_A1,
        property_id: PROP_A1,
        title: 'Vizag Grand Hall Shift',
        starts_at: '2027-05-01T10:00:00.000Z',
        ends_at: '2027-05-01T18:00:00.000Z',
        status: 'ALLOCATED',
        row_version: 2,
      },
    ],
    [
      BOOKING_A2,
      {
        id: BOOKING_A2,
        tenant_id: TENANT_A,
        buyer_user_id: BUYER_A_OTHER,
        property_id: PROP_A2,
        title: 'Beachfront Lawn Banquet',
        starts_at: '2027-05-02T10:00:00.000Z',
        ends_at: '2027-05-02T18:00:00.000Z',
        status: 'OPEN',
        row_version: 1,
      },
    ],
  ]);

  const workers = new Map([
    [WKR_A1, { id: WKR_A1, tenant_id: TENANT_A, agency_id: AGENCY_A1, verified: true, active: true }],
    [WKR_A2, { id: WKR_A2, tenant_id: TENANT_A, agency_id: AGENCY_A1, verified: true, active: true }],
  ]);

  const assignments: MockState['assignments'] = new Map([
    [
      ASG_A1,
      {
        id: ASG_A1,
        tenant_id: TENANT_A,
        booking_id: BOOKING_A1,
        seat_no: 1,
        worker_id: WKR_A1,
        status: 'ACCEPTED',
        replaces_id: null,
        row_version: 1,
        has_attendance: false,
      },
    ],
  ]);

  const qrGrants: MockState['qrGrants'] = new Map([
    [
      QR_ORIG_JTI,
      {
        jti: QR_ORIG_JTI,
        tenant_id: TENANT_A,
        assignment_id: ASG_A1,
        expires_at: '2027-05-01T19:00:00.000Z',
        consumed_at: null,
      },
    ],
  ]);

  const standbyPool = new Map([
    [POOL_A2, { id: POOL_A2, tenant_id: TENANT_A, availability_status: 'READY' }],
  ]);
  const standbyClaims = new Map([
    [
      CLAIM_A2,
      {
        id: CLAIM_A2,
        tenant_id: TENANT_A,
        standby_pool_id: POOL_A2,
        status: 'CLAIMED',
        row_version: 1,
      },
    ],
  ]);

  const bookingCorrections: MockState['bookingCorrections'] = new Map([
    [
      ITEM_CORR_1,
      {
        id: ITEM_CORR_1,
        tenant_id: TENANT_A,
        booking_id: BOOKING_A1,
        requested_by_user_id: AGENCY_A1,
        decided_by_user_id: null,
        field_name: 'SHIFT_TIME',
        proposed_value: '2027-05-01 11:00-19:00',
        proposed_start_at: '2027-05-01T11:00:00.000Z',
        proposed_end_at: '2027-05-01T19:00:00.000Z',
        expected_booking_version: 2,
        reason: 'Venue extended evening dinner service window',
        status: 'SUBMITTED',
        row_version: 1,
        created_at: '2027-04-20T06:00:00.000Z',
        updated_at: '2027-04-20T06:00:00.000Z',
      },
    ],
  ]);

  const featureFlags: MockState['featureFlags'] = new Map([
    [
      ITEM_FLAG_1,
      {
        id: ITEM_FLAG_1,
        tenant_id: TENANT_A,
        flag_key: 'strict_biometric_gate',
        enabled: false,
        pending_enabled: true,
        change_status: 'PENDING_APPROVAL',
        requested_by: ADMIN_A1,
        approved_by: null,
        reason: 'Enable gate verification for Vizag pilot venue',
        row_version: 1,
        updated_at: '2027-04-20T05:00:00.000Z',
      },
    ],
  ]);

  const complianceDocs = new Map([
    [
      ITEM_DOC_1,
      {
        id: ITEM_DOC_1,
        tenant_id: TENANT_A,
        agency_user_id: AGENCY_A1,
        submitted_by_user_id: ADMIN_A1,
        doc_type: 'FSSAI',
        ref_masked: 'FS-1A2B3C',
        status: 'PENDING',
        expiry_date: '2028-04-20',
        created_at: '2027-04-20T04:00:00.000Z',
      },
    ],
  ]);

  const complianceReviews: MockState['complianceReviews'] = [];

  const disputeCases = new Map([
    [
      ITEM_DISP_1,
      {
        id: ITEM_DISP_1,
        tenant_id: TENANT_A,
        booking_id: BOOKING_A1,
        opened_by_user_id: BUYER_A1,
        dispute_kind: 'SHORTFALL',
        status: 'UNDER_REVIEW',
        claimed_paise: 120000,
        summary: 'Two stewards arrived after shift start window',
        sla_due_at: '2027-04-22T03:00:00.000Z',
        row_version: 1,
        created_at: '2027-04-20T03:00:00.000Z',
        updated_at: '2027-04-20T03:00:00.000Z',
      },
    ],
  ]);

  const swapRequests: MockState['swapRequests'] = new Map([
    [
      ITEM_SWAP_1,
      {
        id: ITEM_SWAP_1,
        tenant_id: TENANT_A,
        booking_id: BOOKING_A1,
        original_assignment_id: ASG_A1,
        standby_claim_id: CLAIM_A2,
        replacement_worker_id: WKR_A2,
        replacement_assignment_id: null,
        requested_by_user_id: AGENCY_A1,
        decided_by_user_id: null,
        consented_at: '2027-04-20T02:15:00.000Z',
        reason: 'Replacement steward consented for seat swap',
        status: 'CONSENTED',
        expected_booking_version: 2,
        expected_assignment_version: 1,
        row_version: 2,
        expires_at: '2099-01-01T00:00:00.000Z',
        created_at: '2027-04-20T02:00:00.000Z',
        updated_at: '2027-04-20T02:15:00.000Z',
      },
    ],
    [
      ITEM_SWAP_UNCONSENTED,
      {
        id: ITEM_SWAP_UNCONSENTED,
        tenant_id: TENANT_A,
        booking_id: BOOKING_A2,
        original_assignment_id: ASG_A1,
        standby_claim_id: null,
        replacement_worker_id: WKR_A2,
        replacement_assignment_id: null,
        requested_by_user_id: BUYER_A_OTHER,
        decided_by_user_id: null,
        consented_at: null,
        reason: 'Awaiting worker consent before dispatch',
        status: 'REQUESTED',
        expected_booking_version: 1,
        expected_assignment_version: 1,
        row_version: 1,
        expires_at: '2099-01-01T00:00:00.000Z',
        created_at: '2027-04-20T01:30:00.000Z',
        updated_at: '2027-04-20T01:30:00.000Z',
      },
    ],
  ]);

  const shiftQuotes = new Map([
    [
      ITEM_QUOTE_1,
      {
        id: ITEM_QUOTE_1,
        tenant_id: TENANT_A,
        booking_id: BOOKING_A1,
        agency_user_id: AGENCY_A1,
        quoted_rate_paise: 85000,
        headcount: 4,
        status: 'SENT',
        valid_until: '2099-01-01T00:00:00.000Z',
        notes: 'Standard banquet crew quote',
        row_version: 1,
        created_at: '2027-04-20T01:00:00.000Z',
        updated_at: '2027-04-20T01:00:00.000Z',
      },
    ],
  ]);

  const adminControlAuditLog: Array<Record<string, unknown>> = [];
  const marketplaceAuditLog: Array<Record<string, unknown>> = [];
  const disputeEvents: Array<Record<string, unknown>> = [];
  const unifiedDecisions: MockState['unifiedDecisions'] = [];

  let activeTenant = TENANT_A;

  const cloneAll = () => ({
    bookings: new Map(Array.from(bookings.entries()).map(([k, v]) => [k, { ...v }])),
    assignments: new Map(Array.from(assignments.entries()).map(([k, v]) => [k, { ...v }])),
    qrGrants: new Map(Array.from(qrGrants.entries()).map(([k, v]) => [k, { ...v }])),
    standbyClaims: new Map(Array.from(standbyClaims.entries()).map(([k, v]) => [k, { ...v }])),
    standbyPool: new Map(Array.from(standbyPool.entries()).map(([k, v]) => [k, { ...v }])),
    bookingCorrections: new Map(Array.from(bookingCorrections.entries()).map(([k, v]) => [k, { ...v }])),
    featureFlags: new Map(Array.from(featureFlags.entries()).map(([k, v]) => [k, { ...v }])),
    complianceDocs: new Map(Array.from(complianceDocs.entries()).map(([k, v]) => [k, { ...v }])),
    complianceReviews: complianceReviews.map((x) => ({ ...x })),
    disputeCases: new Map(Array.from(disputeCases.entries()).map(([k, v]) => [k, { ...v }])),
    disputeEvents: disputeEvents.map((x) => ({ ...x })),
    swapRequests: new Map(Array.from(swapRequests.entries()).map(([k, v]) => [k, { ...v }])),
    shiftQuotes: new Map(Array.from(shiftQuotes.entries()).map(([k, v]) => [k, { ...v }])),
    adminControlAuditLog: [...adminControlAuditLog],
    marketplaceAuditLog: [...marketplaceAuditLog],
    unifiedDecisions: unifiedDecisions.map((x) => ({ ...x })),
  });

  let txSnapshot: ReturnType<typeof cloneAll> | null = null;

  const restoreSnapshot = () => {
    if (!txSnapshot) return;
    bookings.clear();
    txSnapshot.bookings.forEach((v, k) => bookings.set(k, v));
    assignments.clear();
    txSnapshot.assignments.forEach((v, k) => assignments.set(k, v));
    qrGrants.clear();
    txSnapshot.qrGrants.forEach((v, k) => qrGrants.set(k, v));
    standbyClaims.clear();
    txSnapshot.standbyClaims.forEach((v, k) => standbyClaims.set(k, v));
    standbyPool.clear();
    txSnapshot.standbyPool.forEach((v, k) => standbyPool.set(k, v));
    bookingCorrections.clear();
    txSnapshot.bookingCorrections.forEach((v, k) => bookingCorrections.set(k, v));
    featureFlags.clear();
    txSnapshot.featureFlags.forEach((v, k) => featureFlags.set(k, v));
    complianceDocs.clear();
    txSnapshot.complianceDocs.forEach((v, k) => complianceDocs.set(k, v));
    complianceReviews.splice(0, complianceReviews.length, ...txSnapshot.complianceReviews);
    disputeCases.clear();
    txSnapshot.disputeCases.forEach((v, k) => disputeCases.set(k, v));
    disputeEvents.splice(0, disputeEvents.length, ...txSnapshot.disputeEvents);
    swapRequests.clear();
    txSnapshot.swapRequests.forEach((v, k) => swapRequests.set(k, v));
    shiftQuotes.clear();
    txSnapshot.shiftQuotes.forEach((v, k) => shiftQuotes.set(k, v));
    adminControlAuditLog.splice(0, adminControlAuditLog.length, ...txSnapshot.adminControlAuditLog);
    marketplaceAuditLog.splice(0, marketplaceAuditLog.length, ...txSnapshot.marketplaceAuditLog);
    unifiedDecisions.splice(0, unifiedDecisions.length, ...txSnapshot.unifiedDecisions);
    txSnapshot = null;
  };

  const runSql = async (
    sql: string,
    values: unknown[] = []
  ): Promise<{ rows: Record<string, unknown>[]; rowCount: number }> => {
    const trimmed = sql.trim();

    if (/^BEGIN$/i.test(trimmed)) {
      txSnapshot = cloneAll();
      return { rows: [], rowCount: 0 };
    }
    if (/^COMMIT$/i.test(trimmed)) {
      txSnapshot = null;
      return { rows: [], rowCount: 0 };
    }
    if (/^ROLLBACK$/i.test(trimmed)) {
      restoreSnapshot();
      return { rows: [], rowCount: 0 };
    }
    if (/set_config\('app\.tenant_id'/i.test(trimmed)) {
      activeTenant = String(values[0] ?? TENANT_A).toLowerCase();
      return { rows: [{ set_config: activeTenant }], rowCount: 1 };
    }
    if (/^SET LOCAL/i.test(trimmed) || /pg_advisory_xact_lock/i.test(trimmed)) {
      return { rows: [], rowCount: 0 };
    }
    if (/FROM pg_roles WHERE rolname = current_user/i.test(trimmed)) {
      return { rows: [{ ...role }], rowCount: 1 };
    }
    if (/SELECT property_id, active\s+FROM atithi_product_v1\.users/i.test(trimmed)) {
      const u = users.get(String(values[1]).toLowerCase());
      if (!u || u.tenant_id !== String(values[0]).toLowerCase()) return { rows: [], rowCount: 0 };
      return { rows: [{ property_id: u.property_id, active: u.active }], rowCount: 1 };
    }

    // Unified queue query
    if (/WITH unified AS \(/i.test(trimmed)) {
      const tenantId = String(values[0]).toLowerCase();
      const actorRole = String(values[1]);
      const actorUserId = String(values[2]).toLowerCase();
      const buyerPropId = values[3] ? String(values[3]).toLowerCase() : null;
      const kindFilter = values[4] ? String(values[4]) : null;
      const limit = Number(values[values.length - 1] ?? 26);

      // Extract optional keyset cursor params if present (values[5]=sortTs, values[6]=id)
      const hasCursor = values.length >= 8;
      const cursorTs = hasCursor ? Date.parse(String(values[5])) : null;
      const cursorId = hasCursor ? String(values[6]).toLowerCase() : null;

      const unified: Array<{
        id: string;
        tenant_id: string;
        kind: ApprovalKind;
        status: string;
        maker_user_id: string;
        row_version: number;
        summary: string;
        reason: string;
        booking_id: string | null;
        property_id: string | null;
        sort_at_text: string;
        expires_at_text: string | null;
      }> = [];

      for (const bc of bookingCorrections.values()) {
        if (bc.tenant_id !== tenantId || bc.status !== 'SUBMITTED') continue;
        if (!['ADMIN', 'BUYER'].includes(actorRole)) continue;
        const b = bookings.get(bc.booking_id);
        if (!b) continue;
        if (
          actorRole === 'BUYER' &&
          b.buyer_user_id !== actorUserId &&
          (!buyerPropId || b.property_id !== buyerPropId)
        ) {
          continue;
        }
        unified.push({
          id: bc.id,
          tenant_id: bc.tenant_id,
          kind: 'BOOKING_CORRECTION',
          status: bc.status,
          maker_user_id: bc.requested_by_user_id,
          row_version: bc.row_version,
          summary: `Booking correction (${bc.field_name}): ${bc.proposed_value}`,
          reason: bc.reason,
          booking_id: bc.booking_id,
          property_id: b.property_id,
          sort_at_text: bc.created_at,
          expires_at_text: null,
        });
      }

      for (const tf of featureFlags.values()) {
        if (
          tf.tenant_id !== tenantId ||
          tf.change_status !== 'PENDING_APPROVAL' ||
          tf.pending_enabled === null ||
          tf.requested_by === null ||
          actorRole !== 'ADMIN'
        ) {
          continue;
        }
        unified.push({
          id: tf.id,
          tenant_id: tf.tenant_id,
          kind: 'TENANT_FEATURE_FLAG',
          status: tf.change_status,
          maker_user_id: tf.requested_by,
          row_version: tf.row_version,
          summary: `Feature flag ${tf.flag_key} -> ${tf.pending_enabled ? 'ENABLED' : 'DISABLED'}`,
          reason: tf.reason,
          booking_id: null,
          property_id: null,
          sort_at_text: tf.updated_at,
          expires_at_text: null,
        });
      }

      for (const doc of complianceDocs.values()) {
        if (doc.tenant_id !== tenantId || doc.status !== 'PENDING' || actorRole !== 'ADMIN') continue;
        const reviewed = complianceReviews.some(
          (rev) => rev.tenant_id === doc.tenant_id && rev.doc_id === doc.id
        );
        if (reviewed) continue;
        unified.push({
          id: doc.id,
          tenant_id: doc.tenant_id,
          kind: 'AGENCY_COMPLIANCE_DOC',
          status: doc.status,
          maker_user_id: doc.submitted_by_user_id ?? doc.agency_user_id,
          row_version: 1,
          summary: `Compliance ${doc.doc_type} (${doc.ref_masked})`,
          reason: 'Pending compliance document verification',
          booking_id: null,
          property_id: null,
          sort_at_text: doc.created_at,
          expires_at_text: `${doc.expiry_date}T00:00:00.000Z`,
        });
      }

      for (const dc of disputeCases.values()) {
        if (
          dc.tenant_id !== tenantId ||
          !['OPEN', 'UNDER_REVIEW', 'ARBITRATION'].includes(dc.status) ||
          actorRole !== 'ADMIN'
        ) {
          continue;
        }
        const b = dc.booking_id ? bookings.get(dc.booking_id) : undefined;
        unified.push({
          id: dc.id,
          tenant_id: dc.tenant_id,
          kind: 'DISPUTE_RESOLUTION',
          status: dc.status,
          maker_user_id: dc.opened_by_user_id,
          row_version: dc.row_version,
          summary: `Dispute (${dc.dispute_kind}): ${dc.claimed_paise} paise`,
          reason: dc.summary,
          booking_id: dc.booking_id,
          property_id: b ? b.property_id : null,
          sort_at_text: dc.created_at,
          expires_at_text: dc.sla_due_at,
        });
      }

      for (const wsr of swapRequests.values()) {
        if (
          wsr.tenant_id !== tenantId ||
          !['REQUESTED', 'OFFERED', 'CONSENTED'].includes(wsr.status) ||
          !['ADMIN', 'BUYER', 'AGENCY'].includes(actorRole)
        ) {
          continue;
        }
        const b = bookings.get(wsr.booking_id);
        if (!b) continue;
        if (
          actorRole === 'BUYER' &&
          b.buyer_user_id !== actorUserId &&
          (!buyerPropId || b.property_id !== buyerPropId)
        ) {
          continue;
        }
        if (actorRole === 'AGENCY') {
          const origAsg = assignments.get(wsr.original_assignment_id);
          const origW = origAsg ? workers.get(origAsg.worker_id) : undefined;
          const repW = workers.get(wsr.replacement_worker_id);
          const owns =
            wsr.requested_by_user_id === actorUserId ||
            origW?.agency_id === actorUserId ||
            repW?.agency_id === actorUserId;
          if (!owns) continue;
        }
        unified.push({
          id: wsr.id,
          tenant_id: wsr.tenant_id,
          kind: 'WORKER_SWAP',
          status: wsr.status,
          maker_user_id: wsr.requested_by_user_id,
          row_version: wsr.row_version,
          summary: `Worker swap on ${b.title} (${wsr.status})`,
          reason: wsr.reason,
          booking_id: wsr.booking_id,
          property_id: b.property_id,
          sort_at_text: wsr.created_at,
          expires_at_text: wsr.expires_at,
        });
      }

      for (const sq of shiftQuotes.values()) {
        if (
          sq.tenant_id !== tenantId ||
          !['DRAFT', 'SENT'].includes(sq.status) ||
          !['ADMIN', 'BUYER', 'AGENCY'].includes(actorRole)
        ) {
          continue;
        }
        const b = bookings.get(sq.booking_id);
        if (!b) continue;
        if (
          actorRole === 'BUYER' &&
          b.buyer_user_id !== actorUserId &&
          (!buyerPropId || b.property_id !== buyerPropId)
        ) {
          continue;
        }
        if (actorRole === 'AGENCY' && sq.agency_user_id !== actorUserId) continue;
        unified.push({
          id: sq.id,
          tenant_id: sq.tenant_id,
          kind: 'SHIFT_QUOTE',
          status: sq.status,
          maker_user_id: sq.agency_user_id,
          row_version: sq.row_version,
          summary: `Shift quote (${sq.headcount} crew @ ${sq.quoted_rate_paise} paise)`,
          reason: sq.notes?.trim() || 'Agency quote awaiting decision',
          booking_id: sq.booking_id,
          property_id: b.property_id,
          sort_at_text: sq.created_at,
          expires_at_text: sq.valid_until,
        });
      }

      const filtered = unified
        .filter((item) => (!kindFilter || item.kind === kindFilter))
        .sort((a, b) => {
          const dt = Date.parse(b.sort_at_text) - Date.parse(a.sort_at_text);
          if (dt !== 0) return dt;
          return b.id.localeCompare(a.id);
        })
        .filter((item) => {
          if (cursorTs === null || !cursorId) return true;
          const it = Date.parse(item.sort_at_text);
          if (it < cursorTs) return true;
          if (it > cursorTs) return false;
          return item.id < cursorId;
        })
        .slice(0, limit);

      return { rows: filtered, rowCount: filtered.length };
    }

    // appendUnifiedDecision
    if (/INSERT INTO atithi_product_v1\.unified_approval_decisions/i.test(trimmed)) {
      const rec = {
        tenant_id: String(values[0]).toLowerCase(),
        id: String(values[1]).toLowerCase(),
        kind: String(values[2]),
        target_id: String(values[3]).toLowerCase(),
        target_version: Number(values[4]),
        maker_user_id: String(values[5]).toLowerCase(),
        checker_user_id: String(values[6]).toLowerCase(),
        decision: String(values[7]),
        reason: String(values[8]),
        mfa_grant_id: values[9] ? String(values[9]) : null,
        created_at_text: new Date().toISOString(),
      };
      unifiedDecisions.push(rec);
      return { rows: [rec], rowCount: 1 };
    }

    // A. BOOKING_CORRECTION
    if (/FROM atithi_product_v1\.booking_corrections bc/i.test(trimmed)) {
      const tId = String(values[0]).toLowerCase();
      const id = String(values[1]).toLowerCase();
      const bc = bookingCorrections.get(id);
      if (!bc || bc.tenant_id !== tId) return { rows: [], rowCount: 0 };
      const b = bookings.get(bc.booking_id);
      if (!b) return { rows: [], rowCount: 0 };
      return {
        rows: [
          {
            ...bc,
            proposed_start_at_text: bc.proposed_start_at,
            proposed_end_at_text: bc.proposed_end_at,
            buyer_user_id: b.buyer_user_id,
            property_id: b.property_id,
            booking_status: b.status,
            booking_row_version: b.row_version,
          },
        ],
        rowCount: 1,
      };
    }
    if (/UPDATE atithi_product_v1\.bookings\s+SET starts_at/i.test(trimmed)) {
      const tId = String(values[0]).toLowerCase();
      const id = String(values[1]).toLowerCase();
      const b = bookings.get(id);
      if (!b || b.tenant_id !== tId) return { rows: [], rowCount: 0 };
      b.starts_at = String(values[2]);
      b.ends_at = String(values[3]);
      b.row_version += 1;
      return { rows: [], rowCount: 1 };
    }
    if (/UPDATE atithi_product_v1\.booking_corrections/i.test(trimmed)) {
      const tId = String(values[0]).toLowerCase();
      const id = String(values[1]).toLowerCase();
      const bc = bookingCorrections.get(id);
      if (!bc || bc.tenant_id !== tId || bc.status !== 'SUBMITTED' || bc.row_version !== Number(values[5])) {
        return { rows: [], rowCount: 0 };
      }
      bc.status = String(values[2]);
      bc.decided_by_user_id = String(values[3]).toLowerCase();
      bc.row_version += 1;
      bc.updated_at = String(values[4]);
      return {
        rows: [
          {
            id: bc.id,
            booking_id: bc.booking_id,
            status: bc.status,
            row_version: bc.row_version,
            decided_by_user_id: bc.decided_by_user_id,
            updated_at_text: bc.updated_at,
          },
        ],
        rowCount: 1,
      };
    }

    // B. TENANT_FEATURE_FLAG
    if (/FROM atithi_product_v1\.tenant_feature_flags/i.test(trimmed)) {
      const tId = String(values[0]).toLowerCase();
      const id = String(values[1]).toLowerCase();
      const tf = featureFlags.get(id);
      if (!tf || tf.tenant_id !== tId) return { rows: [], rowCount: 0 };
      return { rows: [{ ...tf, updated_at_text: tf.updated_at }], rowCount: 1 };
    }
    if (/UPDATE atithi_product_v1\.tenant_feature_flags/i.test(trimmed)) {
      const tId = String(values[0]).toLowerCase();
      const id = String(values[1]).toLowerCase();
      const tf = featureFlags.get(id);
      if (
        !tf ||
        tf.tenant_id !== tId ||
        tf.change_status !== 'PENDING_APPROVAL' ||
        tf.row_version !== Number(values[6])
      ) {
        return { rows: [], rowCount: 0 };
      }
      tf.enabled = Boolean(values[2]);
      tf.pending_enabled = null;
      tf.change_status = 'STABLE';
      tf.approved_by = String(values[3]).toLowerCase();
      tf.reason = String(values[4]);
      tf.updated_at = String(values[5]);
      tf.row_version += 1;
      return { rows: [{ ...tf, updated_at_text: tf.updated_at }], rowCount: 1 };
    }
    if (/INSERT INTO atithi_product_v1\.admin_control_audit_log/i.test(trimmed)) {
      adminControlAuditLog.push({ values });
      return { rows: [], rowCount: 1 };
    }

    // C. AGENCY_COMPLIANCE_DOC
    if (/FROM atithi_product_v1\.agency_compliance_docs d/i.test(trimmed)) {
      const tId = String(values[0]).toLowerCase();
      const id = String(values[1]).toLowerCase();
      const doc = complianceDocs.get(id);
      if (!doc || doc.tenant_id !== tId) return { rows: [], rowCount: 0 };
      const hasReview = complianceReviews.some(
        (rev) => rev.tenant_id === doc.tenant_id && rev.doc_id === doc.id
      );
      return { rows: [{ ...doc, has_review: hasReview }], rowCount: 1 };
    }
    if (/INSERT INTO atithi_product_v1\.agency_compliance_doc_reviews/i.test(trimmed)) {
      complianceReviews.push({
        id: String(values[0]).toLowerCase(),
        tenant_id: String(values[1]).toLowerCase(),
        doc_id: String(values[2]).toLowerCase(),
        decision: String(values[3]),
        reviewer_user_id: String(values[4]).toLowerCase(),
        review_note: String(values[5]),
      });
      return { rows: [], rowCount: 1 };
    }
    if (/INSERT INTO atithi_product_v1\.marketplace_audit_log/i.test(trimmed)) {
      marketplaceAuditLog.push({ values });
      return { rows: [], rowCount: 1 };
    }

    // D. DISPUTE_RESOLUTION
    if (/FROM atithi_product_v1\.dispute_cases/i.test(trimmed)) {
      const tId = String(values[0]).toLowerCase();
      const id = String(values[1]).toLowerCase();
      const dc = disputeCases.get(id);
      if (!dc || dc.tenant_id !== tId) return { rows: [], rowCount: 0 };
      return { rows: [{ ...dc }], rowCount: 1 };
    }
    if (/UPDATE atithi_product_v1\.dispute_cases/i.test(trimmed)) {
      const tId = String(values[0]).toLowerCase();
      const id = String(values[1]).toLowerCase();
      const dc = disputeCases.get(id);
      if (!dc || dc.tenant_id !== tId || dc.status === 'CLOSED' || dc.row_version !== Number(values[3])) {
        return { rows: [], rowCount: 0 };
      }
      dc.status = 'CLOSED';
      dc.updated_at = String(values[2]);
      dc.row_version += 1;
      return {
        rows: [{ id: dc.id, status: dc.status, row_version: dc.row_version, updated_at_text: dc.updated_at }],
        rowCount: 1,
      };
    }
    if (/INSERT INTO atithi_product_v1\.dispute_events/i.test(trimmed)) {
      disputeEvents.push({ values });
      return { rows: [], rowCount: 1 };
    }

    // E. WORKER_SWAP
    if (/SELECT booking_id, original_assignment_id, replacement_worker_id, standby_claim_id\s+FROM atithi_product_v1\.worker_swap_requests/i.test(trimmed)) {
      const tId = String(values[0]).toLowerCase();
      const id = String(values[1]).toLowerCase();
      const wsr = swapRequests.get(id);
      if (!wsr || wsr.tenant_id !== tId) return { rows: [], rowCount: 0 };
      return { rows: [{ ...wsr }], rowCount: 1 };
    }
    if (/FROM atithi_product_v1\.bookings\s+WHERE tenant_id = \$1 AND id = \$2::uuid/i.test(trimmed)) {
      const b = bookings.get(String(values[1]).toLowerCase());
      if (!b || b.tenant_id !== String(values[0]).toLowerCase()) return { rows: [], rowCount: 0 };
      return { rows: [{ ...b }], rowCount: 1 };
    }
    if (/FROM atithi_product_v1\.assignments a/i.test(trimmed)) {
      const tId = String(values[0]).toLowerCase();
      const bId = String(values[1]).toLowerCase();
      const rows = Array.from(assignments.values())
        .filter((a) => a.tenant_id === tId && a.booking_id === bId)
        .map((a) => ({ ...a, has_attendance: Boolean(a.has_attendance) }));
      return { rows, rowCount: rows.length };
    }
    if (/FROM atithi_product_v1\.workers\s+WHERE tenant_id = \$1 AND id = ANY/i.test(trimmed)) {
      const tId = String(values[0]).toLowerCase();
      const ids = (values[1] as string[]).map((x) => x.toLowerCase());
      const rows = Array.from(workers.values()).filter((w) => w.tenant_id === tId && ids.includes(w.id));
      return { rows, rowCount: rows.length };
    }
    if (/FROM atithi_product_v1\.standby_claims\s+WHERE tenant_id = \$1 AND id = \$2/i.test(trimmed)) {
      const sc = standbyClaims.get(String(values[1]).toLowerCase());
      if (!sc || sc.tenant_id !== String(values[0]).toLowerCase()) return { rows: [], rowCount: 0 };
      return { rows: [{ ...sc }], rowCount: 1 };
    }
    if (/FROM atithi_product_v1\.agency_standby_pool\s+WHERE tenant_id = \$1 AND id = \$2/i.test(trimmed)) {
      const sp = standbyPool.get(String(values[1]).toLowerCase());
      if (!sp || sp.tenant_id !== String(values[0]).toLowerCase()) return { rows: [], rowCount: 0 };
      return { rows: [{ id: sp.id }], rowCount: 1 };
    }
    if (/SELECT id, requested_by_user_id, decided_by_user_id, status, row_version,\s+expected_booking_version/i.test(trimmed)) {
      const wsr = swapRequests.get(String(values[1]).toLowerCase());
      if (!wsr || wsr.tenant_id !== String(values[0]).toLowerCase()) return { rows: [], rowCount: 0 };
      return { rows: [{ ...wsr }], rowCount: 1 };
    }
    if (/UPDATE atithi_product_v1\.assignments\s+SET status = 'REPLACED'/i.test(trimmed)) {
      const a = assignments.get(String(values[1]).toLowerCase());
      if (a && a.tenant_id === String(values[0]).toLowerCase()) {
        a.status = 'REPLACED';
        a.row_version += 1;
      }
      return { rows: [], rowCount: a ? 1 : 0 };
    }
    if (/UPDATE atithi_product_v1\.qr_grants/i.test(trimmed)) {
      const tId = String(values[0]).toLowerCase();
      const asgId = String(values[1]).toLowerCase();
      for (const qg of qrGrants.values()) {
        if (qg.tenant_id === tId && qg.assignment_id === asgId && qg.consumed_at === null) {
          qg.expires_at = String(values[2]);
        }
      }
      return { rows: [], rowCount: 1 };
    }
    if (/INSERT INTO atithi_product_v1\.assignments/i.test(trimmed)) {
      const newAsg = {
        id: String(values[1]).toLowerCase(),
        tenant_id: String(values[0]).toLowerCase(),
        booking_id: String(values[2]).toLowerCase(),
        seat_no: Number(values[3]),
        worker_id: String(values[4]).toLowerCase(),
        status: 'OFFERED',
        replaces_id: String(values[5]).toLowerCase(),
        row_version: 1,
        has_attendance: false,
      };
      assignments.set(newAsg.id, newAsg);
      return { rows: [], rowCount: 1 };
    }
    if (/UPDATE atithi_product_v1\.standby_claims\s+SET status = 'RELEASED'/i.test(trimmed)) {
      const sc = standbyClaims.get(String(values[1]).toLowerCase());
      if (sc) {
        sc.status = 'RELEASED';
        sc.row_version += 1;
      }
      return { rows: [], rowCount: sc ? 1 : 0 };
    }
    if (/UPDATE atithi_product_v1\.agency_standby_pool\s+SET availability_status = 'ASSIGNED'/i.test(trimmed)) {
      const sp = standbyPool.get(String(values[1]).toLowerCase());
      if (sp) sp.availability_status = 'ASSIGNED';
      return { rows: [], rowCount: sp ? 1 : 0 };
    }
    if (/UPDATE atithi_product_v1\.worker_swap_requests\s+SET status = 'APPLIED'/i.test(trimmed)) {
      const wsr = swapRequests.get(String(values[1]).toLowerCase());
      if (!wsr || wsr.tenant_id !== String(values[0]).toLowerCase() || wsr.status !== 'CONSENTED' || wsr.row_version !== Number(values[5])) {
        return { rows: [], rowCount: 0 };
      }
      wsr.status = 'APPLIED';
      wsr.replacement_assignment_id = String(values[2]).toLowerCase();
      wsr.decided_by_user_id = String(values[3]).toLowerCase();
      wsr.updated_at = String(values[4]);
      wsr.row_version += 1;
      return {
        rows: [
          {
            id: wsr.id,
            status: wsr.status,
            replacement_assignment_id: wsr.replacement_assignment_id,
            row_version: wsr.row_version,
            updated_at_text: wsr.updated_at,
          },
        ],
        rowCount: 1,
      };
    }
    if (/UPDATE atithi_product_v1\.worker_swap_requests\s+SET status = 'REJECTED'/i.test(trimmed)) {
      const wsr = swapRequests.get(String(values[1]).toLowerCase());
      if (
        !wsr ||
        wsr.tenant_id !== String(values[0]).toLowerCase() ||
        !['REQUESTED', 'OFFERED', 'CONSENTED'].includes(wsr.status) ||
        wsr.row_version !== Number(values[4])
      ) {
        return { rows: [], rowCount: 0 };
      }
      wsr.status = 'REJECTED';
      wsr.decided_by_user_id = String(values[2]).toLowerCase();
      wsr.updated_at = String(values[3]);
      wsr.row_version += 1;
      return {
        rows: [{ id: wsr.id, status: wsr.status, row_version: wsr.row_version, updated_at_text: wsr.updated_at }],
        rowCount: 1,
      };
    }

    // F. SHIFT_QUOTE
    if (/FROM atithi_product_v1\.shift_quotes sq/i.test(trimmed)) {
      const tId = String(values[0]).toLowerCase();
      const id = String(values[1]).toLowerCase();
      const sq = shiftQuotes.get(id);
      if (!sq || sq.tenant_id !== tId) return { rows: [], rowCount: 0 };
      const b = bookings.get(sq.booking_id);
      if (!b) return { rows: [], rowCount: 0 };
      return {
        rows: [
          {
            ...sq,
            valid_until_text: sq.valid_until,
            buyer_user_id: b.buyer_user_id,
            property_id: b.property_id,
          },
        ],
        rowCount: 1,
      };
    }
    if (/UPDATE atithi_product_v1\.shift_quotes/i.test(trimmed)) {
      const tId = String(values[0]).toLowerCase();
      const id = String(values[1]).toLowerCase();
      const sq = shiftQuotes.get(id);
      if (!sq || sq.tenant_id !== tId || !['DRAFT', 'SENT'].includes(sq.status) || sq.row_version !== Number(values[4])) {
        return { rows: [], rowCount: 0 };
      }
      sq.status = String(values[2]);
      sq.updated_at = String(values[3]);
      sq.row_version += 1;
      return {
        rows: [
          {
            id: sq.id,
            booking_id: sq.booking_id,
            status: sq.status,
            row_version: sq.row_version,
            updated_at_text: sq.updated_at,
          },
        ],
        rowCount: 1,
      };
    }

    throw new Error(`Unhandled mock SQL query: ${trimmed}`);
  };

  const pool = {
    query: (text: string, values?: unknown[]) => runSql(text, values),
    connect: async () => ({
      query: (text: string, values?: unknown[]) => runSql(text, values),
      release: () => undefined,
    }),
  } as unknown as QueryablePool;

  return {
    role,
    users,
    bookings,
    assignments,
    workers,
    qrGrants,
    standbyClaims,
    standbyPool,
    bookingCorrections,
    featureFlags,
    complianceDocs,
    complianceReviews,
    disputeCases,
    disputeEvents,
    swapRequests,
    shiftQuotes,
    adminControlAuditLog,
    marketplaceAuditLog,
    unifiedDecisions,
    pool,
  };
}

function buildSeedUsers(pwHash: string): DevSeedUserSpec[] {
  return [
    { id: ADMIN_A1, tenantId: TENANT_A, role: 'ADMIN', email: 'admin1@approvals.local', displayName: 'Admin One', propertyId: null, passwordHash: pwHash },
    { id: ADMIN_A2, tenantId: TENANT_A, role: 'ADMIN', email: 'admin2@approvals.local', displayName: 'Admin Two', propertyId: null, passwordHash: pwHash },
    { id: BUYER_A1, tenantId: TENANT_A, role: 'BUYER', email: 'buyer1@approvals.local', displayName: 'Buyer One', propertyId: PROP_A1, passwordHash: pwHash },
    { id: BUYER_A_OTHER, tenantId: TENANT_A, role: 'BUYER', email: 'buyer2@approvals.local', displayName: 'Buyer Two', propertyId: PROP_A2, passwordHash: pwHash },
    { id: AGENCY_A1, tenantId: TENANT_A, role: 'AGENCY', email: 'agency1@approvals.local', displayName: 'Agency One', propertyId: null, passwordHash: pwHash },
    { id: AGENCY_A2, tenantId: TENANT_A, role: 'AGENCY', email: 'agency2@approvals.local', displayName: 'Agency Two', propertyId: null, passwordHash: pwHash },
    { id: WORKER_A1_USER, tenantId: TENANT_A, role: 'WORKER', email: 'worker1@approvals.local', displayName: 'Worker One', propertyId: null, passwordHash: pwHash },
    { id: BUYER_B1, tenantId: TENANT_B, role: 'BUYER', email: 'buyerb@approvals.local', displayName: 'Buyer B', propertyId: PROP_B1, passwordHash: pwHash },
  ];
}

async function mintToken(
  repo: ReturnType<typeof createInMemoryProductRepository>,
  userId: string,
  tenantId: string,
  role: ProductRole
): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const jti = crypto.randomUUID();
  const token = signProductSessionToken(
    {
      typ: PRODUCT_TOKEN_TYPE,
      aud: PRODUCT_TOKEN_AUDIENCE,
      sub: userId,
      tenantId,
      role,
      jti,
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
}

async function httpRequest(
  baseUrl: string,
  urlPath: string,
  options?: {
    method?: string;
    token?: string;
    cookie?: string;
    origin?: string;
    csrf?: string;
    stepUpToken?: string;
    body?: unknown;
  }
): Promise<{ status: number; headers: http.IncomingHttpHeaders; json: Record<string, unknown> }> {
  const url = new URL(urlPath, baseUrl);
  const bodyStr = options?.body !== undefined ? JSON.stringify(options.body) : undefined;
  const headers: Record<string, string> = {};
  if (options?.token) headers.Authorization = `Bearer ${options.token}`;
  if (options?.cookie) headers.Cookie = options.cookie;
  if (options?.origin) headers.Origin = options.origin;
  if (options?.csrf) headers['X-CSRF-Token'] = options.csrf;
  if (options?.stepUpToken) headers['X-MFA-Step-Up'] = options.stepUpToken;
  if (bodyStr !== undefined) {
    headers['Content-Type'] = 'application/json';
    headers['Content-Length'] = String(Buffer.byteLength(bodyStr));
  }

  return await new Promise((resolve, reject) => {
    const req = http.request(
      url,
      { method: options?.method ?? 'GET', headers },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json: Record<string, unknown> = {};
          try {
            json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
          } catch {
            json = { raw: text };
          }
          resolve({ status: res.statusCode ?? 0, headers: res.headers, json });
        });
      }
    );
    req.on('error', reject);
    if (bodyStr !== undefined) req.write(bodyStr);
    req.end();
  });
}

// ---------------------------------------------------------------------------
// 1. Offline Pure Logic Tests
// ---------------------------------------------------------------------------
test('offline: pure approval kind, high-risk MFA matrix & role permission helpers', () => {
  assert.equal(UNIFIED_APPROVAL_STEP_UP_ACTION, 'UNIFIED_APPROVAL_DECIDE');
  assert.equal(UNIFIED_APPROVAL_STEP_UP_TTL_SEC, 300);

  assert.equal(isValidApprovalKind('BOOKING_CORRECTION'), true);
  assert.equal(isValidApprovalKind('TENANT_FEATURE_FLAG'), true);
  assert.equal(isValidApprovalKind('AGENCY_COMPLIANCE_DOC'), true);
  assert.equal(isValidApprovalKind('DISPUTE_RESOLUTION'), true);
  assert.equal(isValidApprovalKind('WORKER_SWAP'), true);
  assert.equal(isValidApprovalKind('SHIFT_QUOTE'), true);
  assert.equal(isValidApprovalKind('POLICY_APPROVAL'), false);
  assert.equal(isValidApprovalKind('UNKNOWN'), false);

  assert.equal(isHighRiskApprovalKindForRole('TENANT_FEATURE_FLAG', 'ADMIN'), true);
  assert.equal(isHighRiskApprovalKindForRole('AGENCY_COMPLIANCE_DOC', 'ADMIN'), true);
  assert.equal(isHighRiskApprovalKindForRole('DISPUTE_RESOLUTION', 'ADMIN'), true);
  assert.equal(isHighRiskApprovalKindForRole('BOOKING_CORRECTION', 'ADMIN'), false);
  assert.equal(isHighRiskApprovalKindForRole('BOOKING_CORRECTION', 'BUYER'), false);

  assert.equal(canRoleDecideApprovalKind('TENANT_FEATURE_FLAG', 'ADMIN'), true);
  assert.equal(canRoleDecideApprovalKind('TENANT_FEATURE_FLAG', 'BUYER'), false);
  assert.equal(canRoleDecideApprovalKind('BOOKING_CORRECTION', 'BUYER'), true);
  assert.equal(canRoleDecideApprovalKind('WORKER_SWAP', 'BUYER'), true);
  assert.equal(canRoleDecideApprovalKind('SHIFT_QUOTE', 'BUYER'), true);
  assert.equal(canRoleDecideApprovalKind('WORKER_SWAP', 'AGENCY'), true);
  assert.equal(canRoleDecideApprovalKind('SHIFT_QUOTE', 'AGENCY'), false);
  assert.equal(canRoleDecideApprovalKind('BOOKING_CORRECTION', 'WORKER'), false);
});

// ---------------------------------------------------------------------------
// 2. Offline Auth, CSRF, Worker Role, DB Fail-Closed & Queue Scoping Tests
// ---------------------------------------------------------------------------
test('offline: auth, Origin/CSRF, WORKER 403, DB_UNAVAILABLE 503, and DB_ROLE_UNSAFE 503 guards', async () => {
  const pwHash = hashPassword('Approvals#2027!');
  const repo = createInMemoryProductRepository({ seedUsers: buildSeedUsers(pwHash) });
  const prevAllowed = process.env.ALLOWED_ORIGINS;
  const prevDbUrl = process.env.DATABASE_URL;
  process.env.ALLOWED_ORIGINS = 'https://app.atithiops.demo';
  delete process.env.DATABASE_URL;

  const noDbServer = createAtithiOpsServer({
    pgPool: undefined,
    productRepository: repo,
    productSessionSecret: TEST_PRODUCT_SECRET,
    sessionSecret: TEST_SESSION_SECRET,
    nodeEnv: 'test',
    logLevel: 'silent',
  });
  await new Promise<void>((resolve) => noDbServer.listen(0, '127.0.0.1', resolve));
  const noDbUrl = `http://127.0.0.1:${(noDbServer.address() as AddressInfo).port}`;

  try {
    const adminTok = await mintToken(repo, ADMIN_A2, TENANT_A, 'ADMIN');
    const workerTok = await mintToken(repo, WORKER_A1_USER, TENANT_A, 'WORKER');

    const unauth = await httpRequest(noDbUrl, '/api/v1/approvals/queue');
    assert.equal(unauth.status, 401);

    const workerDenied = await httpRequest(noDbUrl, '/api/v1/approvals/queue', { token: workerTok });
    assert.equal(workerDenied.status, 403);
    assert.equal(workerDenied.json.code, 'FORBIDDEN');

    const dbUnavail = await httpRequest(noDbUrl, '/api/v1/approvals/queue', { token: adminTok });
    assert.equal(dbUnavail.status, 503);
    assert.equal(dbUnavail.json.code, 'DB_UNAVAILABLE');
  } finally {
    await new Promise<void>((resolve) => noDbServer.close(() => resolve()));
    if (prevDbUrl !== undefined) process.env.DATABASE_URL = prevDbUrl;
  }

  // Test unsafe DB role (rolsuper = true) and CSRF origin enforcement
  const unsafeMock = createMockApprovalsPool({ rolsuper: true, rolbypassrls: false });
  clearUnifiedApprovalsRestrictedDbRoleCacheForPool(unsafeMock.pool);
  const unsafeServer = createAtithiOpsServer({
    pgPool: unsafeMock.pool,
    productRepository: repo,
    productSessionSecret: TEST_PRODUCT_SECRET,
    sessionSecret: TEST_SESSION_SECRET,
    nodeEnv: 'test',
    logLevel: 'silent',
  });
  await new Promise<void>((resolve) => unsafeServer.listen(0, '127.0.0.1', resolve));
  const unsafeUrl = `http://127.0.0.1:${(unsafeServer.address() as AddressInfo).port}`;

  try {
    const adminTok = await mintToken(repo, ADMIN_A2, TENANT_A, 'ADMIN');
    const unsafeRes = await httpRequest(unsafeUrl, '/api/v1/approvals/queue', { token: adminTok });
    assert.equal(unsafeRes.status, 503);
    assert.equal(unsafeRes.json.code, 'DB_ROLE_UNSAFE');

    // Cookie login + Origin + CSRF check
    const loginRes = await httpRequest(unsafeUrl, '/api/v1/auth/login', {
      method: 'POST',
      origin: 'https://app.atithiops.demo',
      body: { email: 'admin2@approvals.local', password: 'Approvals#2027!' },
    });
    assert.equal(loginRes.status, 200);
    const setCookies = loginRes.headers['set-cookie'] ?? [];
    const cookiePair = setCookies
      .map((c) => c.split(';')[0])
      .find((p) => p.startsWith(`${SESSION_COOKIE_NAME}=`));
    assert.ok(cookiePair);

    const badOrigin = await httpRequest(
      unsafeUrl,
      `/api/v1/approvals/BOOKING_CORRECTION/${ITEM_CORR_1}/decide`,
      {
        method: 'POST',
        cookie: cookiePair,
        origin: 'https://evil.example',
        csrf: String(loginRes.json.csrfToken),
        body: { decision: 'APPROVED', expectedRowVersion: 1, reason: 'Cross origin blocked' },
      }
    );
    assert.equal(badOrigin.status, 403);
    assert.equal(badOrigin.json.code, 'ORIGIN_FORBIDDEN');

    const badCsrf = await httpRequest(
      unsafeUrl,
      `/api/v1/approvals/BOOKING_CORRECTION/${ITEM_CORR_1}/decide`,
      {
        method: 'POST',
        cookie: cookiePair,
        origin: 'https://app.atithiops.demo',
        csrf: 'invalid-csrf-token',
        body: { decision: 'APPROVED', expectedRowVersion: 1, reason: 'CSRF blocked' },
      }
    );
    assert.equal(badCsrf.status, 403);
    assert.equal(badCsrf.json.code, 'CSRF_INVALID');
  } finally {
    await new Promise<void>((resolve) => unsafeServer.close(() => resolve()));
    if (prevAllowed === undefined) delete process.env.ALLOWED_ORIGINS;
    else process.env.ALLOWED_ORIGINS = prevAllowed;
  }
});

// ---------------------------------------------------------------------------
// 3. Offline Queue Role Scoping, Pagination, Maker!=Checker, CAS & 5-Min MFA Step-Up
// ---------------------------------------------------------------------------
test('offline: queue role isolation, keyset pagination, Maker!=Checker, CAS non-burning, & 5-min MFA step-up', async () => {
  const mock = createMockApprovalsPool();
  clearUnifiedApprovalsRestrictedDbRoleCacheForPool(mock.pool);
  const pw = 'Approvals#2027!';
  const pwHash = hashPassword(pw);
  const repo = createInMemoryProductRepository({ seedUsers: buildSeedUsers(pwHash) });

  let virtualNowMs = Date.now();
  const mfaKeyMaterial = resolveAdminMfaKeyMaterial({
    encKey: TEST_ADMIN_MFA_ENC_KEY,
    nodeEnv: 'production',
  });
  const mfaService = createInMemoryAdminMfaService({ keyMaterial: mfaKeyMaterial });

  const prevAllowed = process.env.ALLOWED_ORIGINS;
  process.env.ALLOWED_ORIGINS = 'https://app.atithiops.demo';

  const server = createAtithiOpsServer({
    pgPool: mock.pool,
    productRepository: repo,
    productSessionSecret: TEST_PRODUCT_SECRET,
    sessionSecret: TEST_SESSION_SECRET,
    adminMfaService: mfaService,
    adminMfaEncKey: TEST_ADMIN_MFA_ENC_KEY,
    enforceAdminMfaStepUp: true,
    nowMs: () => virtualNowMs,
    nodeEnv: 'test',
    logLevel: 'silent',
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    const admin1Tok = await mintToken(repo, ADMIN_A1, TENANT_A, 'ADMIN');
    const admin2Tok = await mintToken(repo, ADMIN_A2, TENANT_A, 'ADMIN');
    const buyer1Tok = await mintToken(repo, BUYER_A1, TENANT_A, 'BUYER');
    const agency1Tok = await mintToken(repo, AGENCY_A1, TENANT_A, 'AGENCY');
    const agency2Tok = await mintToken(repo, AGENCY_A2, TENANT_A, 'AGENCY');
    const buyerBTok = await mintToken(repo, BUYER_B1, TENANT_B, 'BUYER');

    // Enroll + verify ADMIN_A2 TOTP for step-up issuance
    const admin2SessionDigest = hashToken(admin2Tok);
    const enroll = await mfaService.beginEnrollment({
      tenantId: TENANT_A,
      userId: ADMIN_A2,
      issuer: 'AtithiOps',
      accountLabel: 'admin2@approvals.local',
      nowMs: virtualNowMs,
    });
    const admin2Seed = base32Decode(enroll.secretBase32);
    await mfaService.confirmEnrollment({
      tenantId: TENANT_A,
      userId: ADMIN_A2,
      enrollmentToken: enroll.enrollmentToken,
      code: generateTotpCode(admin2Seed, virtualNowMs),
      sessionDigest: admin2SessionDigest,
      sessionExpiresAt: new Date(virtualNowMs + 3600_000).toISOString(),
      nowMs: virtualNowMs,
    });

    // A. Role-scoped queue visibility
    const qAdmin = await httpRequest(baseUrl, '/api/v1/approvals/queue?limit=20', { token: admin2Tok });
    assert.equal(qAdmin.status, 200);
    const adminItems = qAdmin.json.items as Array<Record<string, unknown>>;
    assert.equal(adminItems.length, 7);
    assert.ok(adminItems.some((i) => i.kind === 'TENANT_FEATURE_FLAG' && i.requiresMfaStepUp === true));
    assert.ok(adminItems.some((i) => i.kind === 'BOOKING_CORRECTION' && i.requiresMfaStepUp === false));

    const qBuyer1 = await httpRequest(baseUrl, '/api/v1/approvals/queue', { token: buyer1Tok });
    assert.equal(qBuyer1.status, 200);
    const buyer1Items = qBuyer1.json.items as Array<Record<string, unknown>>;
    // Sees PROP_A1 BOOKING_CORRECTION, WORKER_SWAP, SHIFT_QUOTE (3 items), NOT PROP_A2 ITEM_SWAP_UNCONSENTED or ADMIN items
    assert.deepEqual(
      buyer1Items.map((i) => i.id).sort(),
      [ITEM_CORR_1, ITEM_SWAP_1, ITEM_QUOTE_1].sort()
    );

    const qAgency1 = await httpRequest(baseUrl, '/api/v1/approvals/queue', { token: agency1Tok });
    assert.equal(qAgency1.status, 200);
    const agency1Items = qAgency1.json.items as Array<Record<string, unknown>>;
    assert.ok(agency1Items.every((i) => i.kind === 'WORKER_SWAP' || i.kind === 'SHIFT_QUOTE'));
    assert.equal(agency1Items.find((i) => i.id === ITEM_SWAP_1)?.canDecide, false);
    assert.equal(agency1Items.find((i) => i.id === ITEM_QUOTE_1)?.canDecide, false);
    assert.equal(agency1Items.find((i) => i.id === ITEM_SWAP_UNCONSENTED)?.canDecide, true);

    const qAgency2 = await httpRequest(baseUrl, '/api/v1/approvals/queue', { token: agency2Tok });
    assert.equal(qAgency2.status, 200);
    assert.equal((qAgency2.json.items as unknown[]).length, 0);

    const qTenantB = await httpRequest(baseUrl, '/api/v1/approvals/queue', { token: buyerBTok });
    assert.equal(qTenantB.status, 200);
    assert.equal((qTenantB.json.items as unknown[]).length, 0);

    // Keyset pagination check
    const page1 = await httpRequest(baseUrl, '/api/v1/approvals/queue?limit=3', { token: admin2Tok });
    assert.equal(page1.status, 200);
    assert.equal((page1.json.items as unknown[]).length, 3);
    assert.ok(typeof page1.json.nextCursor === 'string' && page1.json.nextCursor.length > 0);
    const page2 = await httpRequest(
      baseUrl,
      `/api/v1/approvals/queue?limit=3&cursor=${encodeURIComponent(String(page1.json.nextCursor))}`,
      { token: admin2Tok }
    );
    assert.equal(page2.status, 200);
    assert.equal((page2.json.items as unknown[]).length, 3);

    const badCursor = await httpRequest(baseUrl, '/api/v1/approvals/queue?cursor=bad!!', { token: admin2Tok });
    assert.equal(badCursor.status, 400);
    assert.equal(badCursor.json.code, 'INVALID_CURSOR');

    const badKind = await httpRequest(baseUrl, '/api/v1/approvals/queue?kind=BOGUS', { token: admin2Tok });
    assert.equal(badKind.status, 400);
    assert.equal(badKind.json.code, 'INVALID_APPROVAL_KIND');

    // B. Input validation (raw PII / GPS rejected)
    const piiReason = await httpRequest(
      baseUrl,
      `/api/v1/approvals/BOOKING_CORRECTION/${ITEM_CORR_1}/decide`,
      {
        method: 'POST',
        token: buyer1Tok,
        body: { decision: 'APPROVED', expectedRowVersion: 1, reason: 'Call 9876543210 before entry' },
      }
    );
    assert.equal(piiReason.status, 400);

    // C. Maker != Checker enforcement across non-high-risk & high-risk kinds
    const selfFlag = await httpRequest(
      baseUrl,
      `/api/v1/approvals/TENANT_FEATURE_FLAG/${ITEM_FLAG_1}/decide`,
      {
        method: 'POST',
        token: admin1Tok,
        body: { decision: 'APPROVED', expectedRowVersion: 1, reason: 'Attempt self approve flag' },
      }
    );
    assert.equal(selfFlag.status, 403);
    assert.equal(selfFlag.json.code, 'SELF_APPROVAL_FORBIDDEN');

    const selfQuote = await httpRequest(
      baseUrl,
      `/api/v1/approvals/SHIFT_QUOTE/${ITEM_QUOTE_1}/decide`,
      {
        method: 'POST',
        token: agency1Tok,
        body: { decision: 'APPROVED', expectedRowVersion: 1, reason: 'Agency cannot decide quote' },
      }
    );
    assert.equal(selfQuote.status, 403);
    assert.equal(selfQuote.json.code, 'FORBIDDEN');

    // D. High-risk ADMIN MFA step-up lifecycle (TENANT_FEATURE_FLAG)
    const flagBody = {
      decision: 'APPROVED',
      expectedRowVersion: 1,
      reason: 'Approved dual-control rollout for gate check',
    };
    const flagPath = `/api/v1/approvals/TENANT_FEATURE_FLAG/${ITEM_FLAG_1}/decide`;

    // D1. Missing step-up header -> 403 MFA_STEP_UP_REQUIRED
    const missingMfa = await httpRequest(baseUrl, flagPath, {
      method: 'POST',
      token: admin2Tok,
      body: flagBody,
    });
    assert.equal(missingMfa.status, 403);
    assert.equal(missingMfa.json.code, 'MFA_STEP_UP_REQUIRED');

    // Mint valid action-bound step-up grant for flagBody
    const issueStepUp = async (path: string, targetId: string, body: Record<string, unknown>) => {
      const intentDigest = buildStepUpIntentDigest({
        tenantId: TENANT_A,
        userId: ADMIN_A2,
        action: UNIFIED_APPROVAL_STEP_UP_ACTION,
        method: 'POST',
        path,
        targetId,
        body,
      });
      const res = await mfaService.issueActionStepUp({
        tenantId: TENANT_A,
        userId: ADMIN_A2,
        sessionDigest: admin2SessionDigest,
        intentDigest,
        nowMs: virtualNowMs,
      });
      return res.stepUpToken;
    };

    const flagStepUpTok = await issueStepUp(flagPath, ITEM_FLAG_1, flagBody);

    // D2. CAS conflict checked BEFORE consuming MFA token -> step-up token stays valid!
    const staleCasBody = { ...flagBody, expectedRowVersion: 99 };
    const staleCas = await httpRequest(baseUrl, flagPath, {
      method: 'POST',
      token: admin2Tok,
      stepUpToken: flagStepUpTok,
      body: staleCasBody,
    });
    assert.equal(staleCas.status, 409);
    assert.equal(staleCas.json.code, 'VERSION_CONFLICT');

    // D3. Tampered reason mismatches bound intentDigest -> 403 STEP_UP_INTENT_MISMATCH
    const tampered = await httpRequest(baseUrl, flagPath, {
      method: 'POST',
      token: admin2Tok,
      stepUpToken: flagStepUpTok,
      body: { ...flagBody, reason: 'Different tampered reason text' },
    });
    assert.equal(tampered.status, 403);
    assert.equal(tampered.json.code, 'STEP_UP_INTENT_MISMATCH');

    // D4. Expiry after 301s -> 403 STEP_UP_EXPIRED
    virtualNowMs += 301_000;
    const expired = await httpRequest(baseUrl, flagPath, {
      method: 'POST',
      token: admin2Tok,
      stepUpToken: flagStepUpTok,
      body: flagBody,
    });
    assert.equal(expired.status, 403);
    assert.equal(expired.json.code, 'STEP_UP_EXPIRED');

    // D5. Fresh step-up grant -> 200 OK with mfaGrantId, and replay -> 409 ALREADY_DECIDED or 403 STEP_UP_ALREADY_CONSUMED
    const freshStepUpTok = await issueStepUp(flagPath, ITEM_FLAG_1, flagBody);
    const approvedFlag = await httpRequest(baseUrl, flagPath, {
      method: 'POST',
      token: admin2Tok,
      stepUpToken: freshStepUpTok,
      body: flagBody,
    });
    assert.equal(approvedFlag.status, 200);
    const flagDecision = approvedFlag.json.decision as Record<string, unknown>;
    assert.equal(flagDecision.kind, 'TENANT_FEATURE_FLAG');
    assert.equal(flagDecision.makerUserId, ADMIN_A1);
    assert.equal(flagDecision.checkerUserId, ADMIN_A2);
    assert.equal(flagDecision.mfaGrantId, hashOpaqueToken(freshStepUpTok));
    assert.equal((approvedFlag.json.target as Record<string, unknown>).enabled, true);

    // Check high-risk AGENCY_COMPLIANCE_DOC & DISPUTE_RESOLUTION step-up consumption + replay rejection
    const docPath = `/api/v1/approvals/AGENCY_COMPLIANCE_DOC/${ITEM_DOC_1}/decide`;
    const docBody = { decision: 'APPROVED', expectedRowVersion: 1, reason: 'Verified FSSAI document mask' };
    const docStepUp = await issueStepUp(docPath, ITEM_DOC_1, docBody);
    const docOk = await httpRequest(baseUrl, docPath, {
      method: 'POST',
      token: admin2Tok,
      stepUpToken: docStepUp,
      body: docBody,
    });
    assert.equal(docOk.status, 200);
    assert.equal((docOk.json.target as Record<string, unknown>).status, 'VERIFIED');
    assert.equal(mock.complianceReviews.length, 1);

    // Replay same consumed step-up token on DISPUTE_RESOLUTION (fails intent mismatch) & check fresh step-up on DISPUTE_RESOLUTION
    const dispPath = `/api/v1/approvals/DISPUTE_RESOLUTION/${ITEM_DISP_1}/decide`;
    const dispBody = { decision: 'REJECTED', expectedRowVersion: 1, reason: 'Evidence shows stewards signed in on time' };
    const dispStepUp = await issueStepUp(dispPath, ITEM_DISP_1, dispBody);
    const dispOk = await httpRequest(baseUrl, dispPath, {
      method: 'POST',
      token: admin2Tok,
      stepUpToken: dispStepUp,
      body: dispBody,
    });
    assert.equal(dispOk.status, 200);
    assert.equal((dispOk.json.target as Record<string, unknown>).status, 'CLOSED');
    assert.equal(mock.disputeEvents.length, 1);

    // Replay of consumed step-up token on another un-decided dispute would fail STEP_UP_ALREADY_CONSUMED;
    // verify directly with consumeActionStepUp against another path with same intentDigest or re-open status:
    mock.disputeCases.get(ITEM_DISP_1)!.status = 'UNDER_REVIEW';
    mock.disputeCases.get(ITEM_DISP_1)!.row_version = 1;
    const dispReplay = await httpRequest(baseUrl, dispPath, {
      method: 'POST',
      token: admin2Tok,
      stepUpToken: dispStepUp,
      body: dispBody,
    });
    assert.equal(dispReplay.status, 403);
    assert.equal(dispReplay.json.code, 'STEP_UP_ALREADY_CONSUMED');
    mock.disputeCases.get(ITEM_DISP_1)!.status = 'CLOSED';

    // E. Non-high-risk BUYER approvals (no MFA step-up required)
    // Unconsented WORKER_SWAP APPROVE -> 409 WORKER_CONSENT_REQUIRED
    const swapUnconsentedApprove = await httpRequest(
      baseUrl,
      `/api/v1/approvals/WORKER_SWAP/${ITEM_SWAP_UNCONSENTED}/decide`,
      {
        method: 'POST',
        token: admin2Tok,
        body: { decision: 'APPROVED', expectedRowVersion: 1, reason: 'Cannot apply without worker consent' },
      }
    );
    assert.equal(swapUnconsentedApprove.status, 409);
    assert.equal(swapUnconsentedApprove.json.code, 'WORKER_CONSENT_REQUIRED');

    // Consented WORKER_SWAP APPROVE by BUYER_A1 -> 200 + Rs. 0 worker fee + assignment replaced
    const swapOk = await httpRequest(
      baseUrl,
      `/api/v1/approvals/WORKER_SWAP/${ITEM_SWAP_1}/decide`,
      {
        method: 'POST',
        token: buyer1Tok,
        body: { decision: 'APPROVED', expectedRowVersion: 2, reason: 'Buyer approved replacement steward' },
      }
    );
    assert.equal(swapOk.status, 200);
    const swapTarget = swapOk.json.target as Record<string, unknown>;
    assert.equal(swapTarget.status, 'APPLIED');
    assert.equal(swapTarget.workerFeePaise, 0);
    assert.equal(mock.standbyPool.get(POOL_A2)?.availability_status, 'ASSIGNED');

    // BOOKING_CORRECTION APPROVE by BUYER_A1 -> shifts booking window + increments booking row_version
    const corrOk = await httpRequest(
      baseUrl,
      `/api/v1/approvals/BOOKING_CORRECTION/${ITEM_CORR_1}/decide`,
      {
        method: 'POST',
        token: buyer1Tok,
        body: { decision: 'APPROVED', expectedRowVersion: 1, reason: 'Buyer confirmed dinner extension' },
      }
    );
    assert.equal(corrOk.status, 200);
    assert.equal((corrOk.json.decision as Record<string, unknown>).mfaGrantId, null);
    assert.equal(mock.bookings.get(BOOKING_A1)?.starts_at, '2027-05-01T11:00:00.000Z');

    // SHIFT_QUOTE APPROVE by BUYER_A1 -> ACCEPTED
    const quoteOk = await httpRequest(
      baseUrl,
      `/api/v1/approvals/SHIFT_QUOTE/${ITEM_QUOTE_1}/decide`,
      {
        method: 'POST',
        token: buyer1Tok,
        body: { decision: 'APPROVED', expectedRowVersion: 1, reason: 'Buyer accepted banquet steward quote' },
      }
    );
    assert.equal(quoteOk.status, 200);
    assert.equal((quoteOk.json.target as Record<string, unknown>).status, 'ACCEPTED');

    // Queue is now empty except unconsented swap
    const finalQueue = await httpRequest(baseUrl, '/api/v1/approvals/queue', { token: admin2Tok });
    assert.equal(finalQueue.status, 200);
    assert.deepEqual(
      (finalQueue.json.items as Array<Record<string, unknown>>).map((i) => i.id),
      [ITEM_SWAP_UNCONSENTED]
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (prevAllowed === undefined) delete process.env.ALLOWED_ORIGINS;
    else process.env.ALLOWED_ORIGINS = prevAllowed;
  }
});

// ---------------------------------------------------------------------------
// 4. Live PG16 Integration Suite (Migration 030 + FORCE RLS + app_runtime + MFA)
// ---------------------------------------------------------------------------
const liveDbUrl = process.env.DATABASE_URL;

test(
  'live PG16: migration 030 Maker!=Checker, immutability, FORCE RLS, and end-to-end MFA step-up under app_runtime',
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
    const buyerBId = crypto.randomUUID();

    const propA = crypto.randomUUID();
    const propB = crypto.randomUUID();
    const bookingId = crypto.randomUUID();
    const flagId = crypto.randomUUID();
    const docId = crypto.randomUUID();
    const dispId = crypto.randomUUID();
    const corrId = crypto.randomUUID();
    const quoteId = crypto.randomUUID();

    const pw = 'ApprovalsPg#2027!';
    const pwHash = hashPassword(pw);

    await withTenantTx(pool, { tenantId: tA, role: 'app_runtime' }, async (client: PoolClient) => {
      await client.query(
        `INSERT INTO atithi_product_v1.users (tenant_id, id, email, role, display_name, property_id, password_hash) VALUES
           ($1, $2, $3, 'ADMIN', 'PG Admin1', NULL, $10),
           ($1, $4, $5, 'ADMIN', 'PG Admin2', NULL, $10),
           ($1, $6, $7, 'BUYER', 'PG Buyer1', $11, $10),
           ($1, $8, $9, 'AGENCY', 'PG Agency1', NULL, $10)`,
        [
          tA,
          admin1Id,
          `f1-admin1-${runTag}@t.local`,
          admin2Id,
          `f1-admin2-${runTag}@t.local`,
          buyer1Id,
          `f1-buyer1-${runTag}@t.local`,
          agency1Id,
          `f1-ag1-${runTag}@t.local`,
          pwHash,
          propA,
        ]
      );

      await client.query(
        `INSERT INTO atithi_product_v1.bookings
           (tenant_id, id, buyer_user_id, agency_tenant_id, property_id, title, role_code, headcount, starts_at, ends_at, status, row_version)
         VALUES
           ($1, $2, $3, $1, $4, 'Vizag Harbor Gala', 'STEWARD', 4, '2027-05-15T10:00:00Z'::timestamptz, '2027-05-15T18:00:00Z'::timestamptz, 'OPEN', 1)`,
        [tA, bookingId, buyer1Id, propA]
      );

      await client.query(
        `INSERT INTO atithi_product_v1.booking_corrections
           (id, tenant_id, booking_id, requested_by_user_id, field_name, proposed_value, reason, status, row_version)
         VALUES
           ($1, $2, $3, $4, 'TITLE', 'Vizag Harbor Gala Night', 'Align shift title with hall roster', 'SUBMITTED', 1)`,
        [corrId, tA, bookingId, agency1Id]
      );

      await client.query(
        `INSERT INTO atithi_product_v1.tenant_feature_flags
           (id, tenant_id, flag_key, enabled, pending_enabled, change_status, requested_by, reason, row_version)
         VALUES
           ($1, $2, $3, false, true, 'PENDING_APPROVAL', $4, 'Enable unified check-in gate in Vizag', 1)`,
        [flagId, tA, `vizag_gate_${runTag}`, admin1Id]
      );

      await client.query(
        `INSERT INTO atithi_product_v1.agency_compliance_docs
           (id, tenant_id, agency_user_id, submitted_by_user_id, doc_type, ref_masked, expiry_date, status)
         VALUES
           ($1, $2, $3, $4, 'FSSAI', 'FS-9A8B7C', '2028-12-31'::date, 'PENDING')`,
        [docId, tA, agency1Id, admin1Id]
      );

      await client.query(
        `INSERT INTO atithi_product_v1.dispute_cases
           (id, tenant_id, booking_id, opened_by_user_id, dispute_kind, status, claimed_paise, summary, sla_due_at, row_version)
         VALUES
           ($1, $2, $3, $4, 'SHORTFALL', 'OPEN', 50000, 'Crew count verification dispute', '2027-05-18T10:00:00Z'::timestamptz, 1)`,
        [dispId, tA, bookingId, buyer1Id]
      );

      await client.query(
        `INSERT INTO atithi_product_v1.shift_quotes
           (id, tenant_id, booking_id, agency_user_id, quoted_rate_paise, headcount, status, valid_until, notes, row_version)
         VALUES
           ($1, $2, $3, $4, 75000, 4, 'SENT', '2028-01-01T00:00:00Z'::timestamptz, 'Banquet quote ready for review', 1)`,
        [quoteId, tA, bookingId, agency1Id]
      );

      // Verify Maker != Checker CHECK constraint on unified_approval_decisions (23514)
      await client.query('SAVEPOINT sp_no_self');
      await assert.rejects(
        () =>
          client.query(
            `INSERT INTO atithi_product_v1.unified_approval_decisions
               (tenant_id, id, kind, target_id, target_version, maker_user_id, checker_user_id, decision, reason)
             VALUES ($1, $2, 'TENANT_FEATURE_FLAG', $3, 1, $4, $4, 'APPROVED', 'Self approval blocked at DB')`,
            [tA, crypto.randomUUID(), flagId, admin1Id]
          ),
        (err: unknown) => (err as { code?: string }).code === '23514'
      );
      await client.query('ROLLBACK TO SAVEPOINT sp_no_self');
      await client.query('RELEASE SAVEPOINT sp_no_self');

      // Verify append-only immutability on unified_approval_decisions (UPDATE/DELETE/TRUNCATE -> 42501 / P0001)
      const seedDecisionId = crypto.randomUUID();
      await client.query(
        `INSERT INTO atithi_product_v1.unified_approval_decisions
           (tenant_id, id, kind, target_id, target_version, maker_user_id, checker_user_id, decision, reason)
         VALUES ($1, $2, 'POLICY_APPROVAL', $3, 1, $4, $5, 'APPROVED', 'Seed audit immutability row')`,
        [tA, seedDecisionId, crypto.randomUUID(), admin1Id, admin2Id]
      );

      await client.query('SAVEPOINT sp_no_upd');
      await assert.rejects(
        () =>
          client.query(
            `UPDATE atithi_product_v1.unified_approval_decisions SET reason = 'Tampered' WHERE id = $1`,
            [seedDecisionId]
          ),
        (err: unknown) => {
          const code = (err as { code?: string }).code;
          return code === '42501' || code === 'P0001';
        }
      );
      await client.query('ROLLBACK TO SAVEPOINT sp_no_upd');
      await client.query('RELEASE SAVEPOINT sp_no_upd');

      await client.query('SAVEPOINT sp_no_del');
      await assert.rejects(
        () =>
          client.query(
            `DELETE FROM atithi_product_v1.unified_approval_decisions WHERE id = $1`,
            [seedDecisionId]
          ),
        (err: unknown) => {
          const code = (err as { code?: string }).code;
          return code === '42501' || code === 'P0001';
        }
      );
      await client.query('ROLLBACK TO SAVEPOINT sp_no_del');
      await client.query('RELEASE SAVEPOINT sp_no_del');

      await client.query('SAVEPOINT sp_no_trunc');
      await assert.rejects(
        () => client.query(`TRUNCATE TABLE atithi_product_v1.unified_approval_decisions`),
        (err: unknown) => {
          const code = (err as { code?: string }).code;
          return code === '42501' || code === 'P0001';
        }
      );
      await client.query('ROLLBACK TO SAVEPOINT sp_no_trunc');
      await client.query('RELEASE SAVEPOINT sp_no_trunc');
    });

    await withTenantTx(pool, { tenantId: tB, role: 'app_runtime' }, async (client: PoolClient) => {
      await client.query(
        `INSERT INTO atithi_product_v1.users (tenant_id, id, email, role, display_name, property_id, password_hash)
         VALUES ($1, $2, $3, 'BUYER', 'PG BuyerB', $4, $5)`,
        [tB, buyerBId, `f1-buyerb-${runTag}@t.local`, propB, pwHash]
      );
      // FORCE RLS isolates Tenant A's unified_approval_decisions from Tenant B
      const bRows = await client.query(
        `SELECT COUNT(*)::int AS cnt FROM atithi_product_v1.unified_approval_decisions`
      );
      assert.equal(bRows.rows[0].cnt, 0);
    });

    clearUnifiedApprovalsRestrictedDbRoleCacheForPool(pool);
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

      // Cookie login for ADMIN2 (required for PG admin_step_up_grants FK to cookie_sessions)
      const admin2Login = await httpRequest(baseUrl, '/api/v1/auth/login', {
        method: 'POST',
        origin: 'https://app.atithiops.demo',
        body: { email: `f1-admin2-${runTag}@t.local`, password: pw },
      });
      assert.equal(admin2Login.status, 200);
      const admin2Cookies = admin2Login.headers['set-cookie'] ?? [];
      const admin2Cookie = admin2Cookies
        .map((c) => c.split(';')[0])
        .find((c) => c.startsWith(`${SESSION_COOKIE_NAME}=`));
      assert.ok(admin2Cookie);
      const rawSessionSecret = admin2Cookie.slice(SESSION_COOKIE_NAME.length + 1);
      const sessionDigest = hashOpaqueToken(rawSessionSecret);
      const admin2Csrf = String(admin2Login.json.csrfToken);

      const buyerLogin = await httpRequest(baseUrl, '/api/v1/auth/login', {
        method: 'POST',
        origin: 'https://app.atithiops.demo',
        body: { email: `f1-buyer1-${runTag}@t.local`, password: pw },
      });
      assert.equal(buyerLogin.status, 200);
      const buyerTok = String(buyerLogin.json.token);

      const buyerBLogin = await httpRequest(baseUrl, '/api/v1/auth/login', {
        method: 'POST',
        origin: 'https://app.atithiops.demo',
        body: { email: `f1-buyerb-${runTag}@t.local`, password: pw },
      });
      assert.equal(buyerBLogin.status, 200);
      const buyerBTok = String(buyerBLogin.json.token);

      // Enroll PG AdminMfaService for ADMIN2
      const pgMfa = createPgAdminMfaService({
        pool,
        keyMaterial: resolveAdminMfaKeyMaterial({
          encKey: TEST_ADMIN_MFA_ENC_KEY,
          nodeEnv: 'production',
        }),
      });
      const enroll = await pgMfa.beginEnrollment({
        tenantId: tA,
        userId: admin2Id,
        issuer: 'AtithiOps',
        accountLabel: `f1-admin2-${runTag}@t.local`,
      });
      const seed = base32Decode(enroll.secretBase32);
      await pgMfa.confirmEnrollment({
        tenantId: tA,
        userId: admin2Id,
        enrollmentToken: enroll.enrollmentToken,
        code: generateTotpCode(seed, Date.now()),
        sessionDigest,
        sessionExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
      });

      // Queue visibility check
      const qAdmin = await httpRequest(baseUrl, '/api/v1/approvals/queue', {
        cookie: admin2Cookie,
        origin: 'https://app.atithiops.demo',
      });
      assert.equal(qAdmin.status, 200);
      assert.equal((qAdmin.json.items as unknown[]).length, 5);

      // Tenant B sees 0 items
      const qB = await httpRequest(baseUrl, '/api/v1/approvals/queue', { token: buyerBTok });
      assert.equal(qB.status, 200);
      assert.equal((qB.json.items as unknown[]).length, 0);

      // Issue real PG step-up grant and decide TENANT_FEATURE_FLAG + AGENCY_COMPLIANCE_DOC
      const flagPath = `/api/v1/approvals/TENANT_FEATURE_FLAG/${flagId}/decide`;
      const flagBody = {
        decision: 'APPROVED',
        expectedRowVersion: 1,
        reason: 'Live PG16 dual control flag enablement',
      };
      const flagStepUp = await pgMfa.issueActionStepUp({
        tenantId: tA,
        userId: admin2Id,
        sessionDigest,
        intentDigest: buildStepUpIntentDigest({
          tenantId: tA,
          userId: admin2Id,
          action: UNIFIED_APPROVAL_STEP_UP_ACTION,
          method: 'POST',
          path: flagPath,
          targetId: flagId,
          body: flagBody,
        }),
      });
      const flagRes = await httpRequest(baseUrl, flagPath, {
        method: 'POST',
        cookie: admin2Cookie,
        origin: 'https://app.atithiops.demo',
        csrf: admin2Csrf,
        stepUpToken: flagStepUp.stepUpToken,
        body: flagBody,
      });
      assert.equal(flagRes.status, 200);
      assert.equal((flagRes.json.target as Record<string, unknown>).enabled, true);

      const docPath = `/api/v1/approvals/AGENCY_COMPLIANCE_DOC/${docId}/decide`;
      const docBody = {
        decision: 'APPROVED',
        expectedRowVersion: 1,
        reason: 'Live PG16 compliance review passed',
      };
      const docStepUp = await pgMfa.issueActionStepUp({
        tenantId: tA,
        userId: admin2Id,
        sessionDigest,
        intentDigest: buildStepUpIntentDigest({
          tenantId: tA,
          userId: admin2Id,
          action: UNIFIED_APPROVAL_STEP_UP_ACTION,
          method: 'POST',
          path: docPath,
          targetId: docId,
          body: docBody,
        }),
      });
      const docRes = await httpRequest(baseUrl, docPath, {
        method: 'POST',
        cookie: admin2Cookie,
        origin: 'https://app.atithiops.demo',
        csrf: admin2Csrf,
        stepUpToken: docStepUp.stepUpToken,
        body: docBody,
      });
      assert.equal(docRes.status, 200);
      assert.equal((docRes.json.target as Record<string, unknown>).status, 'VERIFIED');

      // Re-deciding compliance doc under app_runtime returns 409 ALREADY_DECIDED
      const docRetry = await httpRequest(baseUrl, docPath, {
        method: 'POST',
        cookie: admin2Cookie,
        origin: 'https://app.atithiops.demo',
        csrf: admin2Csrf,
        stepUpToken: docStepUp.stepUpToken,
        body: docBody,
      });
      assert.equal(docRetry.status, 409);
      assert.equal(docRetry.json.code, 'ALREADY_DECIDED');

      // BUYER decides BOOKING_CORRECTION and SHIFT_QUOTE
      const corrRes = await httpRequest(
        baseUrl,
        `/api/v1/approvals/BOOKING_CORRECTION/${corrId}/decide`,
        {
          method: 'POST',
          token: buyerTok,
          body: { decision: 'APPROVED', expectedRowVersion: 1, reason: 'Buyer confirmed title edit' },
        }
      );
      assert.equal(corrRes.status, 200);

      const quoteRes = await httpRequest(
        baseUrl,
        `/api/v1/approvals/SHIFT_QUOTE/${quoteId}/decide`,
        {
          method: 'POST',
          token: buyerTok,
          body: { decision: 'APPROVED', expectedRowVersion: 1, reason: 'Buyer confirmed agency quote' },
        }
      );
      assert.equal(quoteRes.status, 200);
      assert.equal((quoteRes.json.target as Record<string, unknown>).status, 'ACCEPTED');

      // Verify all unified_approval_decisions persisted under tenant A
      await withTenantTx(pool, { tenantId: tA, role: 'app_runtime' }, async (client: PoolClient) => {
        const resCount = await client.query(
          `SELECT COUNT(*)::int AS cnt FROM atithi_product_v1.unified_approval_decisions`
        );
        // 1 seeded POLICY_APPROVAL + 4 decided items (flag, doc, corr, quote)
        assert.equal(resCount.rows[0].cnt, 5);
      });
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
