/**
 * AtithiOps V4 — GM25 Final-Ops, Standby Callouts & Governance Typed HTTP Adapters
 * (Pure TypeScript · Strict Runtime Validation · Zero Float Money Math · Fail-Closed)
 *
 * Route Families Covered:
 *   - /api/v1/final-ops/admin/*
 *   - /api/v1/final-ops/buyer/*
 *   - /api/v1/final-ops/agency/*
 *   - /api/v1/final-ops/worker/*
 *   - /api/v1/standby-callouts/*
 *   - /api/v1/governance-settings/*
 */

import {
  gm25RequestJson,
  parseDecimalBigIntPaise,
  serializeDecimalBigIntPaise,
  type Gm25AdapterRequestContext,
  type Gm25ApiResult,
} from './gm25HttpCore';

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function asNonEmptyStr(val: unknown): string | null {
  return typeof val === 'string' && val.trim().length > 0 ? val : null;
}

function asNonNegInt(val: unknown): number | null {
  return typeof val === 'number' && Number.isSafeInteger(val) && val >= 0 ? val : null;
}

// ---------------------------------------------------------------------------
// 1. /api/v1/final-ops/admin/*
// ---------------------------------------------------------------------------
export interface AdminOpsApprovalQueueItem {
  approvalId: string;
  actionType: string;
  status: 'PENDING_CHECKER' | 'APPROVED' | 'REJECTED';
  makerId: string;
  amountImpactPaise: bigint;
  createdAt: string;
}

export interface AdminOpsDecisionInput {
  approvalId: string;
  decision: 'APPROVE' | 'REJECT';
  reason: string;
}

export interface AdminOpsDecisionResponse {
  approvalId: string;
  status: 'APPROVED' | 'REJECTED';
  decidedBy: string;
  decidedAt: string;
}

export function fetchAdminOpsApprovals(
  context: Gm25AdapterRequestContext
): Promise<Gm25ApiResult<AdminOpsApprovalQueueItem[]>> {
  return gm25RequestJson({
    method: 'GET',
    path: '/api/v1/final-ops/admin/approvals',
    context,
    validateResponse(raw) {
      if (!isRecord(raw) || !Array.isArray(raw.items)) {
        return { ok: false, code: 'INVALID_RESPONSE', message: 'Expected items array from admin approvals.' };
      }
      const items: AdminOpsApprovalQueueItem[] = [];
      for (let i = 0; i < raw.items.length; i += 1) {
        const row = raw.items[i];
        if (!isRecord(row)) {
          return { ok: false, code: 'INVALID_RESPONSE', message: `Malformed admin row[${i}].` };
        }
        const approvalId = asNonEmptyStr(row.approvalId);
        const actionType = asNonEmptyStr(row.actionType);
        const makerId = asNonEmptyStr(row.makerId);
        const createdAt = asNonEmptyStr(row.createdAt);
        const status = row.status;
        if (
          !approvalId ||
          !actionType ||
          !makerId ||
          !createdAt ||
          (status !== 'PENDING_CHECKER' && status !== 'APPROVED' && status !== 'REJECTED')
        ) {
          return { ok: false, code: 'INVALID_RESPONSE', message: `Invalid fields in admin row[${i}].` };
        }
        const parsedPaise = parseDecimalBigIntPaise(row.amountImpactPaise, `items[${i}].amountImpactPaise`);
        if (!parsedPaise.ok) {
          return { ok: false, code: 'INVALID_RESPONSE', message: parsedPaise.error };
        }
        items.push({
          approvalId,
          actionType,
          status,
          makerId,
          amountImpactPaise: parsedPaise.value,
          createdAt,
        });
      }
      return { ok: true, data: items };
    },
  });
}

export function submitAdminOpsDecision(
  context: Gm25AdapterRequestContext,
  input: AdminOpsDecisionInput
): Promise<Gm25ApiResult<AdminOpsDecisionResponse>> {
  return gm25RequestJson({
    method: 'POST',
    path: `/api/v1/final-ops/admin/approvals/${encodeURIComponent(input.approvalId)}/decide`,
    context,
    body: { decision: input.decision, reason: input.reason },
    validateResponse(raw) {
      if (!isRecord(raw)) {
        return { ok: false, code: 'INVALID_RESPONSE', message: 'Expected decision object.' };
      }
      const approvalId = asNonEmptyStr(raw.approvalId);
      const decidedBy = asNonEmptyStr(raw.decidedBy);
      const decidedAt = asNonEmptyStr(raw.decidedAt);
      if (!approvalId || !decidedBy || !decidedAt || (raw.status !== 'APPROVED' && raw.status !== 'REJECTED')) {
        return { ok: false, code: 'INVALID_RESPONSE', message: 'Invalid admin decision response.' };
      }
      return { ok: true, data: { approvalId, status: raw.status, decidedBy, decidedAt } };
    },
  });
}

// ---------------------------------------------------------------------------
// 2. /api/v1/final-ops/buyer/*
// ---------------------------------------------------------------------------
export interface BuyerGateCheckoutSummary {
  checkoutId: string;
  bookingId: string;
  zoneCode: string;
  workerMaskedAlias: string;
  status: 'PENDING_APPROVAL' | 'VERIFIED' | 'OVERTIME_FLAGGED' | 'FALLBACK_ESCALATED';
  earnedWagePaise: bigint;
  workerFeePaise: 0n;
}

export interface BuyerQuickRebookWireInput {
  sourceBookingId: string;
  quoteId: string;
  headcount: number;
  grandTotalPayablePaise: bigint;
  workerFeePaise: 0n;
}

export interface BuyerQuickRebookReceipt {
  bookingId: string;
  quoteId: string;
  grandTotalPayablePaise: bigint;
  workerFeePaise: 0n;
  createdAt: string;
}

export function fetchBuyerGateCheckouts(
  context: Gm25AdapterRequestContext,
  bookingId: string
): Promise<Gm25ApiResult<BuyerGateCheckoutSummary[]>> {
  return gm25RequestJson({
    method: 'GET',
    path: `/api/v1/final-ops/buyer/bookings/${encodeURIComponent(bookingId)}/gate-checkouts`,
    context,
    validateResponse(raw) {
      if (!isRecord(raw) || !Array.isArray(raw.items)) {
        return { ok: false, code: 'INVALID_RESPONSE', message: 'Expected gate-checkouts items array.' };
      }
      const items: BuyerGateCheckoutSummary[] = [];
      for (let i = 0; i < raw.items.length; i += 1) {
        const row = raw.items[i];
        if (!isRecord(row)) {
          return { ok: false, code: 'INVALID_RESPONSE', message: `Malformed buyer row[${i}].` };
        }
        const checkoutId = asNonEmptyStr(row.checkoutId);
        const rowBookingId = asNonEmptyStr(row.bookingId);
        const zoneCode = asNonEmptyStr(row.zoneCode);
        const workerMaskedAlias = asNonEmptyStr(row.workerMaskedAlias);
        const status = row.status;
        if (
          !checkoutId ||
          !rowBookingId ||
          !zoneCode ||
          !workerMaskedAlias ||
          (status !== 'PENDING_APPROVAL' &&
            status !== 'VERIFIED' &&
            status !== 'OVERTIME_FLAGGED' &&
            status !== 'FALLBACK_ESCALATED')
        ) {
          return { ok: false, code: 'INVALID_RESPONSE', message: `Invalid fields in buyer row[${i}].` };
        }
        const wage = parseDecimalBigIntPaise(row.earnedWagePaise, `items[${i}].earnedWagePaise`);
        if (!wage.ok) return { ok: false, code: 'INVALID_RESPONSE', message: wage.error };
        const fee = parseDecimalBigIntPaise(row.workerFeePaise, `items[${i}].workerFeePaise`);
        if (!fee.ok) return { ok: false, code: 'INVALID_RESPONSE', message: fee.error };
        if (fee.value !== 0n) {
          return { ok: false, code: 'NON_ZERO_WORKER_FEE_REJECTED', message: 'workerFeePaise must equal 0n.' };
        }
        items.push({
          checkoutId,
          bookingId: rowBookingId,
          zoneCode,
          workerMaskedAlias,
          status,
          earnedWagePaise: wage.value,
          workerFeePaise: 0n,
        });
      }
      return { ok: true, data: items };
    },
  });
}

export function submitBuyerQuickRebook(
  context: Gm25AdapterRequestContext,
  input: BuyerQuickRebookWireInput
): Promise<Gm25ApiResult<BuyerQuickRebookReceipt>> {
  return gm25RequestJson({
    method: 'POST',
    path: `/api/v1/final-ops/buyer/bookings/${encodeURIComponent(input.sourceBookingId)}/quick-rebook`,
    context,
    body: {
      quoteId: input.quoteId,
      headcount: input.headcount,
      grandTotalPayablePaise: serializeDecimalBigIntPaise(
        input.grandTotalPayablePaise,
        'grandTotalPayablePaise'
      ),
      workerFeePaise: serializeDecimalBigIntPaise(input.workerFeePaise, 'workerFeePaise'),
    },
    validateResponse(raw) {
      if (!isRecord(raw)) {
        return { ok: false, code: 'INVALID_RESPONSE', message: 'Expected quick-rebook receipt.' };
      }
      const bookingId = asNonEmptyStr(raw.bookingId);
      const quoteId = asNonEmptyStr(raw.quoteId);
      const createdAt = asNonEmptyStr(raw.createdAt);
      if (!bookingId || !quoteId || !createdAt) {
        return { ok: false, code: 'INVALID_RESPONSE', message: 'Missing fields in quick-rebook receipt.' };
      }
      const total = parseDecimalBigIntPaise(raw.grandTotalPayablePaise, 'grandTotalPayablePaise');
      if (!total.ok) return { ok: false, code: 'INVALID_RESPONSE', message: total.error };
      const fee = parseDecimalBigIntPaise(raw.workerFeePaise, 'workerFeePaise');
      if (!fee.ok) return { ok: false, code: 'INVALID_RESPONSE', message: fee.error };
      if (fee.value !== 0n) {
        return { ok: false, code: 'NON_ZERO_WORKER_FEE_REJECTED', message: 'workerFeePaise must be 0.' };
      }
      return {
        ok: true,
        data: {
          bookingId,
          quoteId,
          grandTotalPayablePaise: total.value,
          workerFeePaise: 0n,
          createdAt,
        },
      };
    },
  });
}

// ---------------------------------------------------------------------------
// 3. /api/v1/final-ops/agency/*
// ---------------------------------------------------------------------------
export interface AgencyMidEventSwapCommitInput {
  seatId: string;
  expectedSeatVersion: number;
  incomingWorkerId: string;
  preservedEarnedWagePaise: bigint;
}

export interface AgencyMidEventSwapCommitResult {
  swapId: string;
  seatId: string;
  newSeatVersion: number;
  preservedEarnedWagePaise: bigint;
}

export function commitAgencyMidEventSwap(
  context: Gm25AdapterRequestContext,
  input: AgencyMidEventSwapCommitInput
): Promise<Gm25ApiResult<AgencyMidEventSwapCommitResult>> {
  return gm25RequestJson({
    method: 'POST',
    path: `/api/v1/final-ops/agency/seats/${encodeURIComponent(input.seatId)}/swap`,
    context,
    body: {
      expectedSeatVersion: input.expectedSeatVersion,
      incomingWorkerId: input.incomingWorkerId,
      preservedEarnedWagePaise: serializeDecimalBigIntPaise(
        input.preservedEarnedWagePaise,
        'preservedEarnedWagePaise'
      ),
    },
    validateResponse(raw) {
      if (!isRecord(raw)) {
        return { ok: false, code: 'INVALID_RESPONSE', message: 'Expected swap response object.' };
      }
      const swapId = asNonEmptyStr(raw.swapId);
      const seatId = asNonEmptyStr(raw.seatId);
      const newSeatVersion = asNonNegInt(raw.newSeatVersion);
      if (!swapId || !seatId || newSeatVersion === null) {
        return { ok: false, code: 'INVALID_RESPONSE', message: 'Malformed swap commit fields.' };
      }
      const preserved = parseDecimalBigIntPaise(
        raw.preservedEarnedWagePaise,
        'preservedEarnedWagePaise'
      );
      if (!preserved.ok) return { ok: false, code: 'INVALID_RESPONSE', message: preserved.error };
      return {
        ok: true,
        data: { swapId, seatId, newSeatVersion, preservedEarnedWagePaise: preserved.value },
      };
    },
  });
}

// ---------------------------------------------------------------------------
// 4. /api/v1/final-ops/worker/*
// ---------------------------------------------------------------------------
export interface WorkerOfflineScanSubmitInput {
  shiftId: string;
  purpose: 'CHECK_IN' | 'CHECK_OUT';
  zoneCode: string;
  qrToken: string;
  capturedAtIso: string;
}

export interface WorkerOfflineScanServerReceipt {
  receiptId: string;
  receiptCode: string;
  serverVerifiedAt: string;
  verificationSource: 'GATE_QR' | 'SUPERVISOR_MANUAL_FALLBACK';
}

export function syncWorkerOfflineScan(
  context: Gm25AdapterRequestContext,
  input: WorkerOfflineScanSubmitInput
): Promise<Gm25ApiResult<WorkerOfflineScanServerReceipt>> {
  return gm25RequestJson({
    method: 'POST',
    path: '/api/v1/final-ops/worker/scans/offline-sync',
    context,
    body: input,
    validateResponse(raw) {
      if (!isRecord(raw)) {
        return { ok: false, code: 'INVALID_RESPONSE', message: 'Expected scan sync receipt.' };
      }
      const receiptId = asNonEmptyStr(raw.receiptId);
      const receiptCode = asNonEmptyStr(raw.receiptCode);
      const serverVerifiedAt = asNonEmptyStr(raw.serverVerifiedAt);
      const verificationSource = raw.verificationSource;
      if (
        !receiptId ||
        !receiptCode ||
        !serverVerifiedAt ||
        (verificationSource !== 'GATE_QR' && verificationSource !== 'SUPERVISOR_MANUAL_FALLBACK')
      ) {
        return { ok: false, code: 'INVALID_RESPONSE', message: 'Incomplete worker scan receipt.' };
      }
      return {
        ok: true,
        data: { receiptId, receiptCode, serverVerifiedAt, verificationSource },
      };
    },
  });
}

// ---------------------------------------------------------------------------
// 5. /api/v1/standby-callouts/*
// ---------------------------------------------------------------------------
export interface StandbyCalloutBatchSummary {
  batchId: string;
  bookingId: string;
  zoneCode: string | null;
  status: 'OPEN' | 'DISPATCHED' | 'FILLED' | 'EXHAUSTED' | 'TIMED_OUT' | 'CANCELLED';
  headcountNeeded: number;
}

export function fetchStandbyCallouts(
  context: Gm25AdapterRequestContext,
  bookingId: string
): Promise<Gm25ApiResult<StandbyCalloutBatchSummary[]>> {
  return gm25RequestJson({
    method: 'GET',
    path: `/api/v1/standby-callouts/batches?bookingId=${encodeURIComponent(bookingId)}`,
    context,
    validateResponse(raw) {
      if (!isRecord(raw) || !Array.isArray(raw.items)) {
        return { ok: false, code: 'INVALID_RESPONSE', message: 'Expected standby-callouts items array.' };
      }
      const items: StandbyCalloutBatchSummary[] = [];
      for (let i = 0; i < raw.items.length; i += 1) {
        const row = raw.items[i];
        if (!isRecord(row)) {
          return { ok: false, code: 'INVALID_RESPONSE', message: `Malformed callout row[${i}].` };
        }
        const batchId = asNonEmptyStr(row.id ?? row.batchId);
        const rowBookingId = asNonEmptyStr(row.bookingId);
        const zoneCode = asNonEmptyStr(row.zoneCode);
        const headcountNeeded = asNonNegInt(row.requestedHeadcount ?? row.headcountNeeded);
        const status = row.status;
        if (
          !batchId ||
          !rowBookingId ||
          headcountNeeded === null ||
          (status !== 'OPEN' && status !== 'DISPATCHED' && status !== 'FILLED' && status !== 'EXHAUSTED' && status !== 'TIMED_OUT' && status !== 'CANCELLED')
        ) {
          return { ok: false, code: 'INVALID_RESPONSE', message: `Invalid callout row[${i}].` };
        }
        items.push({ batchId, bookingId: rowBookingId, zoneCode, status, headcountNeeded });
      }
      return { ok: true, data: items };
    },
  });
}

// ---------------------------------------------------------------------------
// 6. /api/v1/governance-settings/*
// ---------------------------------------------------------------------------
export interface GovernanceSettingsSnapshot {
  tenantId: string;
  offlineQrTtlMinutes: 15;
  makerCheckerMandatory: true;
  updatedAt: string;
}

export function fetchGovernanceSettings(
  context: Gm25AdapterRequestContext
): Promise<Gm25ApiResult<GovernanceSettingsSnapshot>> {
  return gm25RequestJson({
    method: 'GET',
    path: '/api/v1/governance-settings/current',
    context,
    validateResponse(raw) {
      if (!isRecord(raw)) {
        return { ok: false, code: 'INVALID_RESPONSE', message: 'Expected governance settings object.' };
      }
      const tenantId = asNonEmptyStr(raw.tenantId);
      const updatedAt = asNonEmptyStr(raw.updatedAt);
      if (
        !tenantId ||
        !updatedAt ||
        raw.offlineQrTtlMinutes !== 15 ||
        raw.makerCheckerMandatory !== true
      ) {
        return {
          ok: false,
          code: 'INVALID_RESPONSE',
          message: 'Governance invariant violation: offlineQrTtlMinutes must be 15 and makerCheckerMandatory true.',
        };
      }
      return {
        ok: true,
        data: {
          tenantId,
          offlineQrTtlMinutes: 15,
          makerCheckerMandatory: true,
          updatedAt,
        },
      };
    },
  });
}

export function updateGovernanceSettings(
  context: Gm25AdapterRequestContext,
  patch: { emergencyMaintenanceMode: boolean; reason: string }
): Promise<Gm25ApiResult<GovernanceSettingsSnapshot>> {
  return gm25RequestJson({
    method: 'PATCH',
    path: '/api/v1/governance-settings/current',
    context,
    body: patch,
    validateResponse(raw) {
      if (!isRecord(raw)) {
        return { ok: false, code: 'INVALID_RESPONSE', message: 'Expected updated governance snapshot.' };
      }
      const tenantId = asNonEmptyStr(raw.tenantId);
      const updatedAt = asNonEmptyStr(raw.updatedAt);
      if (
        !tenantId ||
        !updatedAt ||
        raw.offlineQrTtlMinutes !== 15 ||
        raw.makerCheckerMandatory !== true
      ) {
        return {
          ok: false,
          code: 'INVALID_RESPONSE',
          message: 'Updated governance snapshot violates immutable TTL/maker-checker invariants.',
        };
      }
      return {
        ok: true,
        data: {
          tenantId,
          offlineQrTtlMinutes: 15,
          makerCheckerMandatory: true,
          updatedAt,
        },
      };
    },
  });
}
